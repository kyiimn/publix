# 지면 플로우 Document 전환 — 작업 기록

> **목적**: 이 문서는 지면(면) 데이터 플로우를 단일 `PageData` 기반에서
> `DocumentData`(다중 페이지 대응) 기반으로 전환한 작업의 **완전한 기록**이다.
> 다른 세션이 이 마이그레이션을 이해하고, 문제가 발생했을 때 디버깅할 수 있도록
> 변경 원인·구조·결정·함정·검증 방법을 상세히 기술한다.

- **작업 일자**: 2026-11-02
- **범위**: `packages/layout-element`(서브모듈) + `apps/api` + `apps/layout-ui` + `apps/pdf-gen`
- **상태**: 타입체크·빌드·테스트 통과 (미커밋)

---

## 1. 배경과 목표

### 1.1 기존 구조 (Page 기반)

변경 전 지면(면) 데이터는 **단일 `PageData`** 였다:

```jsonc
// PageData (지면 하나 = 파일 하나)
{
  "width": 350, "height": 540,
  "columns": [70, 70, 70, 70, 70], "gap": 3,
  "paragraphStyle": { ... }, "textStyle": { ... },
  "children": [ /* FrameData[] — 지면의 프레임들 */ ]
}
```

- API의 `PageLayout`/`PageLayoutAd` 파일 1개 = `PageData` 1개.
- layout-ui 편집기는 `<LayoutPage data={pageData}>`로 렌더링.
- pdf-gen은 `PageEngine.create(pageData)`로 단일 페이지 PDF 생성.

### 1.2 목표 (Document 기반)

`layout-element`에 이미 **`DocumentData`/`DocumentEngine`(다중 페이지 + 텍스트 스레딩)이
구현 완료**되어 있었다. 이번 작업의 목표는 **지면 플로우 전체(생성·저장·편집·인쇄)를
`DocumentData` 기반으로 전환**하는 것:

- 지금은 **단일 페이지**(`pages` 배열 원소 1개)지만, **다중 페이지는 `pages`에 요소를
  추가하는 것만으로 활성화**되도록 준비.
- `columns`/`gap`/`width`/`height`/`flipLayout`은 **페이지(면) 단위** 속성. 문서 레벨의
  동명 필드는 "새 페이지 추가 시 기본값"일 뿐 실제 면 값이 아니다.
- "문서 설정" 다이얼로그는 실제로 **면 설정**이어야 한다(`pages[0]` 편집).
  → **완료** (§16): `DocumentSettingDialog` → `PageSettingDialog`, 라벨 `면 설정`.
- pdf-gen은 다중 페이지일 때 **단일 PDF 파일 안에 페이지 여러 장**을 생성해야 한다.

---

## 2. 새 아키텍처

### 2.1 타입 계층

```ts
// layout-element (packages/layout-element/src/types/layout/*)
DocumentData {
  pages?: PageData[];          // ← 실제 면(페이지) 배열 (단일 소스)
  stories?: StoryData[];       // 크로스 페이지 텍스트 스레딩 (선택)
  paragraphStyle, textStyle;   // 문서 전역 기본값 (문서→페이지 상속)
  width, height, columns, gap, padding*;  // "새 페이지 기본값" (면 값 아님)
  pageStart?, spreadPages?;    // 제본 방향 / 펼침면
  children?: FrameData[];      // ⚠️ deprecated (레거시 0.x 단일 캔버스)
}
PageData {
  width, height, columns, gap, padding*;  // ← 실제 면 geometry
  paragraphStyle, textStyle;   // ← 실제 면 스타일
  children?: FrameData[];      // ← 면의 프레임들
  stories?: StoryData[];       // ⚠️ deprecated (DocumentData.stories로 이동)
}
```

### 2.2 핵심 정규화: `normalizeDocumentData`

`layout-element/src/types/layout/document.type.ts`의 순수 함수. DOM `data` setter와
`DocumentEngine` 양쪽이 공유한다. **레거시 단일 PageData(children 루트)를 자동으로
`pages` 배열로 래핑**하므로, 기존 저장 파일의 **마이그레이션이 불필요**하다.

```ts
// pages 있으면 그대로, children(레거시)만 있으면 1원소 pages로 래핑
normalizeDocumentData({ width, height, columns, gap, children: [...] })
// → { ..., pages: [{ width, height, columns, gap, ..., children: [...] }] }
```

이 함수가 이번 전환의 **하위호환 핵심**이다. 레거시 파일을 읽는 모든 경로(api
`buildPreview`/`_syncLayoutFiles`, pdf-gen `inlineImages`/`extractPostData`,
layout-ui `LayoutDocumentElement` 내부)가 이 함수를 거친다.

### 2.3 엔진 트리와 페이지 편집

```
<x-layout-document>   ← DocumentEngine 소유 (+ EditManager)
  <x-layout-page>      ← PageEngine 소유 (items[0]로 접근 가능)
    <x-layout-frame> ... (프레임 트리)
```

**핵심 동기화 메커니즘**: `LayoutDocumentElement.layout()`이
`DocumentEngine.adoptPageEngines([...items].map(e => e.engine))`로
**자식 `<x-layout-page>` 엘리먼트의 `PageEngine`을 문서 엔진에 편입**한다.
따라서 `element.items[0]`(자식 페이지 엘리먼트)를 직접 편집해도
`element.data`(`DocumentEngine.extractData`)에 반영된다.

### 2.4 printPostData의 함정

`DocumentEngine.printPostData`는 **평탄 배열**이다:

```ts
get printPostData(): PrintPostData[] {
  const out: PrintPostData[] = [];
  for (const pageEngine of this._pageEngines) out.push(...pageEngine.printPostData);
  return out;  // ← 페이지 경계 정보가 소실됨
}
```

따라서 다중 페이지 PDF를 만들려면 평탄 배열을 쓸 수 없고, **페이지별로 `PageEngine`을
순회**해 각 페이지의 `printPostData` + 치수를 얻어야 한다 (아래 §5.4 참조).

---

## 3. layout-element 변경 (서브모듈 `kyiimn/layout-element`)

> **주의**: `packages/layout-element`는 **git 서브모듈**이다. 변경 커밋은 서브모듈
> 저장소에서 별도로, 부모 저장소는 서브모듈 포인터만 기록한다.

### 3.1 `src/engine/layout-document.ts` (신규 + 수정)

지면 문서 구조 조작을 담당하는 **DOM-free 순수 헬퍼 모듈**. `apps/api`가 공유하던
프레임 조작 로직을 이곳으로 이관했다.

**프레임 헬퍼** (`FrameData`/`FrameRole` 타입 직접 참조 → 단일 소스):
- `extractFramesByRole(children, role)` / `removeFramesByRole(children, role)`
- `extractHeaderFrames` / `removeHeaderFrames` / `extractAdFrames` / `removeAdFrames`
- `applyTextReplacements(frames, replacements)` — `content` 필드의 플레이스홀더(`$PG$`, `$SEC$` …) 치환 (in-place)
- `lockAllChildren(children)` — 재귀 `lock: true` 설정
- `buildAdFrame(adWidth, adHeight, sectionPage, structData)` — 섹션면 홀짝에 따라 좌/우 배치된 광고 프레임 생성

**타입**:
- `PageStructData` — `PageStructInfo.data` 구조 (width/height/padding/columns/gap/textStyle/paragraphStyle)
- `PageSkeleton` = `Omit<PageData, "paragraphStyle"|"textStyle"> & { paragraphStyle?; textStyle? }`
- `DocumentSkeleton` = `Omit<DocumentData, "paragraphStyle"|"textStyle"|"pages"> & { paragraphStyle?; textStyle?; pages?: PageSkeleton[] }`

> **왜 스타일을 선택으로 두는가**: 지면 구조(`PageStructInfo.data`)에 스타일이 없을 수
> 있으므로, 스켈레톤 생성 시점에는 `paragraphStyle`/`textStyle`이 생략될 수 있다.

**스켈레톤/조립 헬퍼**:
- `createPageSkeleton(structData): PageSkeleton` — 단일 페이지 스켈레톤
- `createDocumentSkeleton(structData): DocumentSkeleton` — 단일 페이지를 `pages: [page]`로 감싼 문서 스켈레톤 (문서 레벨 geometry/스타일 동일 주입, `pageStart:'right'`/`spreadPages:2`)
- `setChildren(page, children)` / `appendFrames(page, frames)` — Page 레벨 children 조립
- `setDocumentChildren(doc, children)` / `appendDocumentFrames(doc, frames)` — Document 레벨 (`pages[0]` 대상, `pages` 비면 `TypeError` throw)

### 3.2 `src/engine/types.ts`

`DocumentData` 타입과 `normalizeDocumentData`/`isLegacyDocumentData` 값이
`layout-element/engine` 서브패스에서 **기존에 export되지 않았던** 것을 보완했다:

```ts
export type { DocumentData, FrameData, PageData, ... } from "@/types";
export { normalizeDocumentData, isLegacyDocumentData } from "@/types";
```

> **중요**: `layout-element`는 다른 `@publix/*` 패키지와 달리 **빌드 산출물**(`dist/`)
> 로만 소비된다. `package.json`의 `exports`에 `./engine` → `dist/layout-element-engine.mjs`
> + `dist/engine/*.d.ts`. 따라서 소스 변경 후 **반드시 `pnpm build`를 다시 실행**해야
> api/pdf-gen이 새 export를 해석한다.

### 3.3 `src/engine/index.ts`

`export * from "./layout-document";` 추가.

---

## 4. apps/api 변경

지면 문서를 **서버에서 생성/로드/병합**하는 로직이 `DocumentData`(단일 페이지)를
생성하도록 전환. 저장(pass-through) 경로는 불변.

### 4.1 `modules/editor/page-layout/layout-doc-loader.ts`

| 함수             | 변경 전 (Page)                    | 변경 후 (Document)                                  |
| ---------------- | --------------------------------- | --------------------------------------------------- |
| `buildSkeleton`  | 로컬 `PageStructData` 타입 + 수동 스켈레톤 객체 | `createDocumentSkeleton(pageStruct.data)` → `DocumentSkeleton` |
| `loadHeaderPage` | `setChildren(page, headerFrames)`  | `setDocumentChildren(doc, headerFrames)` → `DocumentSkeleton` |
| `loadTemplatePage`| `appendFrames(page, nonHeader)`    | `appendDocumentFrames(doc, nonHeader)` → `DocumentSkeleton` |

- `readStorageDoc`(헤더/템플릿 storage 파일 읽기)는 그대로 `Record<string, unknown>` 유지 —
  헤더/템플릿 파일은 여전히 단일 페이지(children 루트) 형태이며, 여기서 `.children`을
  추출해 조립된 **결과만** `DocumentData`가 된다.
- 헤더/템플릿 파일 자체의 형식 전환은 이번 범위 아님 (별도 후속 가능).

### 4.2 `modules/editor/page-layout/initial-layout-builder.ts`

- `build()`: `let pageData: DocumentSkeleton`, placeholder 치환은 `doc.pages?.[0]?.children`,
  광고 프레임은 `appendDocumentFrames(doc, [adFrame])`.
- `buildPreview()`: 저장 파일 읽기를 `normalizeDocumentData(JSON.parse(...))`로 정규화해
  **레거시(PageData)·신형(DocumentData) 모두 처리**. 병합은 `setDocumentChildren`으로.
- 빈 미리보기 반환도 `normalizeDocumentData({ width:0, height:0, columns:1, gap:0, ... })`.

### 4.3 `modules/planner/daily-plan/daily-plan.service.ts` (`_syncLayoutFiles`)

- `loadHeaderPage` 결과의 헤더 프레임 추출: `extractHeaderFrames(headerPage.pages?.[0]?.children ?? [])`.
- 저장 파일 읽기: `normalizeDocumentData(JSON.parse(...))`.
- 헤더/광고 프레임 재적용 후 `setDocumentChildren(doc, nextChildren)`.

### 4.4 변경하지 않은 곳

`page-layout.service.ts` / `ad-editor/ad-layout/ad-layout.service.ts`의
`save`/`press`/`unpress`/`proof` 경로는 **불투명 pass-through**(`pageData: Record<string, unknown>`)
를 유지한다. 클라이언트가 보내는 `DocumentData`를 그대로 저장/읽기만 하므로 형식 변화가 없다.

---

## 5. apps/pdf-gen 변경 (인쇄 파이프라인)

### 5.1 `document-pdf/extract-post-data.ts`

```ts
// 변경 전: PageEngine 단일 페이지
const engine = PageEngine.create(pageData, ...); engine.layout();
return { postData: engine.printPostData };

// 변경 후: normalize → 페이지별 PageEngine 순회
const pages = normalizeDocumentData(documentData).pages ?? [];
for (const page of pages) {
  const engine = PageEngine.create(page, ...);
  engine.childrenData = page.children ?? [];
  await engine.prepareImageDecoder();
  engine.layout();
  result.push({ widthMm: page.width, heightMm: page.height, postData: engine.printPostData });
}
return { pages: result };  // PagePostData[] = { widthMm, heightMm, postData }[]
```

> **왜 `DocumentEngine`이 아니라 페이지별 `PageEngine`인가**: `DocumentEngine.printPostData`가
> 평탄 배열(§2.4)이므로 페이지 경계를 잃는다. 페이지별 `PageEngine`을 순회해야
> 각 페이지의 치수(widthMm/heightMm)와 printPostData를 대응시킬 수 있다. 스레딩(stories)이
> 실제로 활성화되면 이 부분을 `DocumentEngine`+`adoptPageEngines`로 확장할 여지가 있다.

### 5.2 `document-pdf/render-pdf.ts`

- `RenderPdfOptions`가 `{ pages: PagePostData[], fonts, realImages, outputDir }`로 변경.
- `renderPdf`가 `pages`를 순회하며 **페이지마다 `pdfDoc.addPage([w*MM_TO_PT, h*MM_TO_PT])`** 후
  해당 페이지의 postData 3단계(배경 → 이미지 오버레이 → 테두리/텍스트)를 렌더링.
- 단일 페이지는 기존과 동일한 1장 PDF, 다중 페이지는 N장이 들어간 단일 PDF 파일.

### 5.3 `lib/overlay-image.ts`

- `OverlayConfig`에 `pageIndex?: number`(기본 0) 추가.
- `getPages()[0]` → `getPages()[config.pageIndex ?? 0]` — 이미지 오버레이 대상을 페이지별로 지정.

### 5.4 `document-pdf/inline-images.ts`

- `inlineImages(pageData: DocumentData)`: `normalizeDocumentData(pageData).pages`를 순회해
  각 `page.children`의 `ImageData`에 `base64Data`를 인라인.
- **중요 버그 수정**: 변경 전 `pageData.pages ?? []`만 순회해 **레거시(children 루트) 문서의
  이미지가 인라인되지 않았다**. `normalizeDocumentData`를 먼저 거쳐야 레거시도 처리된다.

### 5.5 `document-pdf/generate-document-pdf.ts`

- `DocumentPdfInput.pageData`/`DocumentPdfResult.pageData` → `DocumentData`.
- `extractPostData({ documentData })` → `{ pages }` → `renderPdf({ pages, ... })`.

### 5.6 `lib/print-control.ts` / `proof/proof.ts`

- `readPrintControlFile`/proof 스냅샷 파싱 타입 `PageData` → `DocumentData` (단순 캐스트.
  실제 정규화는 하류 `inlineImages`/`extractPostData`의 `normalizeDocumentData`가 담당).

---

## 6. apps/layout-ui 변경 (편집기)

### 6.1 `lib/read-page-data.ts`

- `readPageDataFlushed(element: LayoutDocumentElement): DocumentData`.
- `element.engine`(DocumentEngine).`ensureCommitted()` → `element.querySelectorAll('x-layout-text-frame')` flush → `element.data` 반환.
- 함수 이름은 유지(호출부 다수), 시그니처만 Document로 변경.

### 6.2 `components/editor/layout-editor-utils.ts`

| 함수                                   | 변경                                                                 |
| -------------------------------------- | -------------------------------------------------------------------- |
| `ensureIdsDeep`                          | `DocumentData` 입출력, `pages[].children` 순회(페이지 id + 프레임 id 발번) |
| `applyRoleToPageData` → `applyRoleToDocumentData` | `pages[0].children` 대상(role별 lock/filter)                          |
| `resolveEditableRootId`                  | `pages[0].children`에서 역할 프레임 id 탐색                            |
| `extractColumnSetting`/`extractTextStyleSetting`/`extractParagraphStyleSetting` | 파라미터 타입만 `DocumentData \| null` (문서 레벨 동명 필드 그대로 읽음) |

### 6.3 `components/editor/layout-editor.tsx` (핵심)

- `LayoutPage`→`LayoutDocument`, `LayoutPageElement`→`LayoutDocumentElement`, `PageData`→`DocumentData`.
- **`pageData` 상태 변수명은 유지**(타입만 `DocumentData`). 문서 레벨 `width/height/padding/columns/gap`
  은 동명 필드라 기존 읽기가 그대로 동작.
- **면(페이지) 편집은 `element.items[0]` 경유** — 아래 2곳이 핵심 변경:

```ts
// handleDocumentSettingConfirm (문서 설정 = 면 설정)
const element = layoutPageRef.current;   // LayoutDocumentElement
if (!element) return;
const page = element.items[0] ?? null;   // 자식 LayoutPageElement (면)
if (!page) return;
page.columns = ...; page.gap = ...; page.paragraphStyle = ...; page.textStyle = ...;

// handleFlipLayoutConfirm (페이지 flip)
const page = element?.items[0] ?? null;
page.flipLayout({ axis: 'horizontal', ... });
```

- `getPageData`(핸들 메서드): 전 페이지를 그대로 반환한다. 사용자 잠금(`lock`)은
  문서 상태이므로 유지하고, 역할이 강제한 잠금만 저장 경계에서 제거한다
  (`packages/layout-element/docs/EDITING_LAYOUT.md` §2.4.2).

### 6.4 훅 (6개) / 라우트 (8개) / 다이얼로그·패널 (5개)

기계적 타입 전환 (`PageData`→`DocumentData`, `LayoutPageElement`→`LayoutDocumentElement`,
`LayoutPage`→`LayoutDocument`). **식별자 이름은 보존**:

- `initialPageData`, `getPageData`, `syncPageDataFromElement`, `readPageDataFlushed` 등은
  "PageData"를 포함하지만 **변수/함수 이름일 뿐**이므로 그대로 두고 타입만 바꿨다.
  (`\bPageData\b` 경계 치환으로 식별자는 보존, 타입 토큰만 `DocumentData`로 치환)

**의미 수정이 필요했던 곳**:
- `routes/planner/header/$uid.tsx`: `merged`/`data` 문서 구성을 `children`(루트) → `pages: [{...geometry, children}]`로 수정.
- `routes/planner/template/index.tsx` 등도 동일 패턴 확인.

### 6.5 미리보기/샘플 데이터 정규화

레거시 `children`(루트) 형태로 문서를 임시 구성하던 곳을 모두 `normalizeDocumentData`로
래핑해 `pages` 구조로 통일:

- `popover/document-setting-dialog.tsx` (`columnPreviewData`/`textPreviewData`)
- `pattern-preview.tsx` (`STYLE_PREVIEW_DOCUMENT`/`EMPTY_PREVIEW_DOCUMENT`에서 `children` 제거 + `previewData` 3분기 래핑)
- `page-struct/page-struct-dialog.tsx` (`previewPageData`)
- `routes/dev-playground.tsx` (`SAMPLE_PAGE`)

---

## 7. 발견·수정한 런타임 버그 (디버깅 참고)

타입만 바꿔서는 안 잡히는 **구조 의미(semantic) 버그** 4건을 발견·수정했다. 디버깅 시
동일 패턴을 의심하라.

| # | 위치                                   | 버그                                                            | 수정                                   |
| - | -------------------------------------- | --------------------------------------------------------------- | -------------------------------------- |
| 1 | `hooks/editor/use-editor-history.ts` `pageDataEqual` | `DocumentData.children`(deprecated) 접근 → 항상 `[]`             | `a.pages?.[0]?.children` 비교           |
| 2 | `layout-editor.tsx` `getPageData`      | `currentData.children`(루트) 접근                                | `pages[0].children`                    |
| 3 | `routes/planner/header/$uid.tsx`       | `merged`/`data`를 `children`(루트)로 구성 → `pages`(기존)와 충돌 | `pages: [{...geometry, children}]`      |
| 4 | `pdf-gen` `inlineImages`               | `pageData.pages ?? []`만 순회 → 레거시 이미지 미인라인           | `normalizeDocumentData(...).pages` 순회 |

**공통 패턴**: `DocumentData.children`(deprecated)를 직접 읽는 코드가 남아 있으면
런타임에 빈 배열/undefined가 된다. **항상 `pages[0].children` 또는 `normalizeDocumentData`를
거쳐야 한다.**

---

## 8. 구현 시 마주친 함정 (Gotchas)

1. **`replaceAll` 미지원**: `layout-element`의 tsconfig lib이 ES2020 이하라
   `String.prototype.replaceAll`이 없다. `split(key).join(value)`로 대체
   (문자열 리터럴 키에 대해 동일 동작).

2. **`noUncheckedIndexedAccess`**: 배열 인덱스 접근(`children[i]`, `replacedHeaders[hi]`)이
   `T | undefined`가 되어 `.role` 접근/할당 오류. 루프 불변식이 보장되는 곳은 non-null
   assertion(`!`)으로 처리.

3. **`DocumentData`/`normalizeDocumentData`가 `/engine`에 미export**: Node 소비처(api/pdf-gen)가
   `layout-element/engine` 서브패스에서 쓰려면 `src/engine/types.ts`에 명시적 재수출이 필요했다.

4. **`LayoutDocumentElement`의 편집 표면이 `LayoutPageElement`와 다름**: `columns`/`gap`/`width`/
   `height` setter가 없고(읽기 전용 getter), `flipLayout`이 없다. **페이지 단위 편집은
   `element.items[0]`(자식 `LayoutPageElement`)로 우회**해야 한다. `adoptPageEngines`가
   엔진 동기화를 보장한다(§2.3).

5. **`pageData` 변수명 유지**: 전역 치환 시 `initialPageData`/`getPageData`/
   `syncPageDataFromElement`/`readPageDataFlushed` 같은 **식별자 내부의 "PageData"까지
   오치환**되는 실수를 피하려면 `\bPageData\b`(단어 경계)로 타입 토큰만 치환해야 한다.

6. **서브모듈 빌드 필수**: `layout-element` 소스 변경 후 `pnpm build`를 안 하면
   `dist/layout-element-engine.mjs`/`dist/engine/*.d.ts`가 갱신되지 않아 api/pdf-gen이
   새 export를 못 본다.

---

## 9. 검증 방법 (다른 세션용)

### 9.1 정적 검증

```bash
# api
cd apps/api && pnpm typecheck            # tsc --noEmit

# layout-ui
cd apps/layout-ui && pnpm tsc --noEmit

# pdf-gen
cd apps/pdf-gen && pnpm tsc --noEmit && pnpm vitest run

# layout-element (서브모듈) — 빌드가 곧 타입체크(vite-plugin-dts가 tsc 수행)
cd packages/layout-element && pnpm build
```

### 9.2 런타임 스모크 테스트 (권장)

1. api dev 서버 + layout-ui dev 서버 기동.
2. **단일 지면 round-trip**: 지면 생성 → 저장 → 로드. 저장된 JSON이
   `{ pages: [{ width, height, columns, gap, children: [...] }], ... }` 형태인지 확인.
3. **레거시 호환**: 기존(children 루트) JSON 파일을 열어 정상 렌더링되는지 확인 —
   `normalizeDocumentData`가 자동 래핑해야 한다.
4. **인쇄 동일성**: 단일 지면 PDF 생성 결과가 전환 전과 동일(1장, 동일 치수)한지 확인.
5. **면 설정**: 문서 설정 다이얼로그에서 columns/gap 변경, 좌우반전(flipLayout)이
   `items[0]`에 적용되고 저장 시 반영되는지 확인.

### 9.3 핵심 심볼 (디버깅 진입점)

| 관심사            | 파일/심볼                                                                  |
| ----------------- | ------------------------------------------------------------------------- |
| 문서 정규화        | `packages/layout-element/src/types/layout/document.type.ts` → `normalizeDocumentData` |
| 스켈레톤/조립      | `packages/layout-element/src/engine/layout-document.ts`                    |
| 페이지 편집 동기화  | `packages/layout-element/src/components/layout/document.element.ts` → `layout()`의 `adoptPageEngines` |
| API 생성/병합      | `apps/api/src/modules/editor/page-layout/{layout-doc-loader,initial-layout-builder}.ts` |
| 편집기 면 편집      | `apps/layout-ui/src/components/editor/layout-editor.tsx` → `handleDocumentSettingConfirm`/`handleFlipLayoutConfirm` |
| 인쇄(페이지별)      | `apps/pdf-gen/src/document-pdf/{extract-post-data,render-pdf}.ts`          |

---

## 10. 알려진 잔여 항목 / 후속 작업

1. **~~헤더/템플릿 storage 파일~~** — **처리 완료**. `layout-doc-loader.ts`의
   `loadHeaderPage`/`loadTemplatePage`가 저장 파일을 `normalizeDocumentData`로
   읽도록 수정했다. 이제 레거시(children 루트)와 신형(pages) 헤더/템플릿 파일을
   모두 정상 로드한다. 편집기 저장(`getPageData`)은 이미 `DocumentData`(pages)를
   반환하므로 신규 저장 파일은 자동으로 DocumentData 형식이 된다.
2. **스레딩(stories) 활성화 시 pdf-gen**: 현재 pdf-gen은 페이지별 `PageEngine` 순회라서
   크로스 페이지 텍스트 스레딩을 반영하지 못한다. stories가 실제로 쓰이게 되면
   `DocumentEngine`+`adoptPageEngines` 기반으로 확장 필요(§5.1 주석).
3. **다중 페이지 편집 UI**: 이번 범위 아님. 데이터 모델(`pages[]`)은 준비됐지만,
   layout-ui에 페이지 추가/삭제/이동 UI는 없다. 다중 페이지 도입 시
   `LayoutDocument`의 `appendChildData`/`removeChildData`를 활용할 수 있다.
4. **런타임 스모크 테스트** 미실시: 타입체크·테스트는 통과했지만 dev 서버 기반
   end-to-end 검증(§9.2)은 아직 하지 않았다.

---

## 11. 후속 세션에서 발견·수정한 버그 (로딩 실패)

초기 마이그레이션에서 **타입만 바꿔서는 잡히지 않는 5번째 런타임 버그**가 있었다:
**편집기 진입점(`ensureIdsDeep`)이 레거시 데이터를 정규화하지 않아 프레임이 전부
유실**되는 문제. 이로 인해 마이그레이션 **이전에 생성된 지면**(예: PageLayout
`children` 루트 형식)이 layout-ui 지면편집에서 **빈 지면으로** 열렸다.

### 원인

`LayoutEditor`는 `initialPageData`를 받아
`applyRoleToDocumentData(ensureIdsDeep(initialPageData), role)`로 변환하는데,
`ensureIdsDeep`이 `data.pages ?? []`만 순회하고 레거시 루트 `children`을 무시했다:

```
ensureIdsDeep(legacy { children: [frames] })  // pages undefined
→ { ...legacy, pages: [] }                    // children은 루트에 남지만 pages 비어 있음
→ applyRoleToDocumentData → pages[0] 없음 → children=[]
→ element.data = { pages: [] }                // normalizeDocumentData는 pages가 이미
                                             // "정의됨"이므로 래핑하지 않음 → 빈 지면
```

핵심 함정: `LayoutDocumentElement.data` setter가 내부에서 `normalizeDocumentData`를
호출하지만, 그 **이전에** `ensureIdsDeep`이 레거시 `children`을 이미 버렸기 때문에
정규화가 "너무 늦었다".

### 수정

| 위치 | 수정 |
| ---- | ---- |
| `apps/layout-ui/src/components/editor/layout-editor-utils.ts` `ensureIdsDeep` | 첫 줄에서 `normalizeDocumentData(data)`로 정규화 후 `pages` 순회 (지면·면머리·템플릿 편집기/미리보기 전 경로 공통 수정) |
| `apps/api/src/modules/editor/page-layout/layout-doc-loader.ts` `loadHeaderPage`/`loadTemplatePage` | `stored.children` 직접 접근 → `normalizeDocumentData(stored).pages?.[0]?.children` (헤더/템플릿 → 지면 빌드 경로 수정, 잔여#1) |

이 수정으로 레거시 파일은 읽기 시 자동 래핑되어 하위호환이 유지된다. 저장 경로는
이미 `DocumentData`(pages)를 반환하므로 별도 마이그레이션 스크립트는 불필요하다.

---

## 12. 후속 세션 2 — 편집 계층 전수조사·수정 (layout-element)

초기 마이그레이션은 **데이터 플로우**만 전환하고 **편집 컨트롤러 계층**은
문서-호스트 대응이 누락되어, 지면 편집기에서 드래그 삽입(프레임 그리기) 등이
전면 불능이었다. 편집 계층 전수조사 후 수정했다.

### 다중 페이지 편집 의미론 (확정 계약)

- **삽입(insert)**: 마우스가 **처음 눌린(press) 페이지가 편집 페이지**다.
  그 드래그의 삽입 컨테이너·후보 탐색 스코프가 된다.
- **place-gun**: 클릭 지점의 페이지가 주입 컨테이너다 (미리보기도 동일).
- **move/reparent**: **페이지 간 이동이 가능**하다 — 일반 move 드래그 중 커서가
  타 페이지 위로 넘어가면 reparent 시각화(자유 이동+하이라이트)로 전환하고
  드롭 시 그 페이지로 reparent된다. reparent 모드는 처음부터 페이지 무관.

### 전수조사 결과 — 문서-호스트 호환성

**깨져 있던 지점 (수정)**:

| 위치 | 문제 | 수정 |
| ---- | ---- | ---- |
| `edit/insert-controller.ts` | `_getRootContainer` 문서-호스트 throw, `_findTargetContainer` 양 분기 null → 삽입 불능 | press 지점 편집 페이지(`_dragPage`) 해석 + 후보 탐색 스코핑 |
| `edit/place-gun-controller.ts` | `_findPatternContainer` 폴백 null(페이지 히트 폐기), `_updatePreview` 미리보기 숨김 | 히트 스택에서 페이지 캡처, 커서 지점 페이지 해석 |
| `edit/layout-edit-controller.ts` | move 모드 페이지 간 이동 불가 | cross-page 시각화 전환 + 드롭 시 `_tryReparent` |

**문서-호스트에서 이미 정상이던 지점 (검증 완료)**: 선택(click/marquee/우클릭 —
`composedPath` 기반), 이동/리사이즈 클램핑(`parentModel`/`closest` 프레임 기준),
alt-드래그 복제, 텍스트/이미지 편집(프레임 기준), `editableRootId`(문서 id가
parentElement 체인에서 발견 — `_isWithinEditableRoot`), `visibleGuide`/`ppm`/
`storyEngine`(EditManagerHost 계약 구현), `editManager` 해석 체인(frame→page→document 위임).

### 구현 핵심

- `EditManager.resolvePageAtPoint(clientX, clientY)` — 편집 페이지 해석의 단일 경로.
  독립 페이지 호스트(레거시)면 호스트 자신, 문서 호스트면 `elementsFromPoint` 스택의 페이지
  + **rect containment 폴백**(드래그 frame이 지점을 가릴 때).
- `_tryReparent`의 좌표 변환은 화면 rect 기반이라 **페이지 간 오프셋이 자동 반영** —
  컨테이너가 어떤 페이지든 정확히 환산된다.
- move↔cross-page 시각화 전환 시 잔여 `transform`/`reparentOutside` 정리
  (세션 내 왕복 전환 대응).
- `editableRootId` 편집기(면머리/광고)는 root frame 필터가 페이지 간 이동을 자동 차단한다.

### 재검증(후속 세션 3)에서 발견·수정한 결함

실제 브라우저 검증 스크립트(`scripts/verify-document-edit.mjs` — 2페이지 문서에서
신뢰 마우스 이벤트로 insert/move/reparent 전 시나리오 검증)를 작성해 돌린 결과
3건의 실결함을 발견·수정했다:

| # | 결함 | 수정 |
| - | ---- | ---- |
| 1 | **다중 선택 reparent 무효** — `dragMoved` 플래그가 활성 frame에만 설정되어 대상의 reparent 조건이 원래부터 항상 거짓 (rAF 시각 팔로우와 드롭 결과 불일치) | 임계값 통과 시 모든 드래그 대상에 `dragMoved` 전파 |
| 2 | **히트 테스트 가림** — 부모 밖으로 나온 드래그 frame(transform)이 드롭 지점을 가려 `elementsFromPoint` 스택에 타 페이지가 없음 → 크로스페이지 move·reparent 전면 실패 (rAF follow/스냅백 오실레이션 포함) | 부모 밖 진입 시점에만 `pointer-events: none` 지연 억제(가림 무력화) + `resolvePageAtPoint` rect 폴백 + `_findReparentContainer` 최종 폴백의 커서 페이지 우선 |
| 3 | **억제 시점 회귀** — 드래그 시작부터 억제하면 mouseup/click의 브라우저 히트 타깃이 페이지로 리타깃되어 **더블클릭 편집 진입(이미지/텍스트 모드)이 사멸** (verify-image-edit-mode 64항목 중 1 실패로 실측 검출) | 억제를 부모 밖 진입 시점으로 지연 — 단순 클릭/더블클릭 히트 타깃 불변 |

검증 (전 항목 통과): 서브모듈 `pnpm build` ✅ · `verify-document-edit.mjs` 31항목 ✅
(신규 — insert press-페이지/배경 no-op/같은 페이지 회귀/크로스페이지 move·다중선택·reparent/data round-trip)
· `verify-image-edit-mode.mjs` 64항목 ✅ (회귀 복원) · `verify-text-click-focus` · `verify-dom-diff`
· `verify-engine-node` 25항목 ✅ · layout-ui `tsc` · api typecheck · pdf-gen tsc+vitest(6) ✅.
문서: `EDITING_LAYOUT.md` §4.5.1, `EDITING_INSERT.md` §5.4, 서브모듈 `AGENTS.md` 스크립트 목록 갱신.

---

## 13. 후속 세션 4 — 레거시 정규화 padding 유실 (우측 전용 여백)

사용자 보고: 지면 `e7bacb38-…`을 열면 **여백이 우측에만** 보인다.
저장 파일 검사 결과 **데이터는 정상** — 4면 padding 10mm + 6단×57.67mm + gap 5
(컬럼+간격 합 371mm = 391 − 10 − 10, 그리드 정합). 원인은
`normalizeDocumentData`의 레거시 래핑이 **padding 4면을 pages[0]에 복사하지
않은 것**: 페이지 padding이 0으로 유실되면 그리드가 좌측 0부터 시작해
컬럼 폭 합계(371mm)보다 남은 폭이 전부 우측에 쌓인다. pdf-gen도 같은
정규화를 거치므로 **레거시 파일의 인쇄 좌표도 함께 어긋나는** 결함이었다.

수정: `types/layout/document.type.ts` — 레거시 래핑에 `paddingTop/Right/Bottom/Left`
복사 (문서 레벨 "새 페이지 기본값"은 기존대로 유지).

검증: 실제 저장 파일로 정규화 단위 검증(4면 10mm 보존 + 그리드 정합) ✅ ·
`verify-document-edit.mjs`에 레거시 정규화 4항목 영구 추가(총 35항목) ✅ ·
회귀(engine-node 25 / image-edit 64) ✅ · 앱 타입체크·테스트 ✅.

---

## 14. 후속 세션 5 — 지면 1쪽씩 표시 (기본 spreadPages 2 → 1)

사용자 보고: "지면을 열면 한번에 2쪽씩 보여주는 것 같다".

원인: `spreadPages`(펼침면 구성 페이지 수) 기본값이 **2(양면 펼침)**이었다.
지면 1개 + `pageStart: 'right'`(국배판)인 상태에서 `_layoutPageOrder`는
문서를 **2페이지 폭(펼침면)으로 호스팅**하고 유일한 지면을 **우측 슬롯**
에 배치한다 — 좌측 절반이 빈 채 "2쪽씩 보이는" 화면이 된다.
(실측: e7bacb38-… 문서의 호스트가 391mm가 아니라 782mm로 생성됨.)

변경 (기본값 전수, 5곳):

| 위치 | 변경 |
|---|---|
| `types/layout/document.type.ts` — `normalizeDocumentData` | 신형·레거시 양 경로 `spreadPages ?? 2` → `?? 1` |
| `types/layout/document.type.ts` — `DocumentData.spreadPages` JSDoc | 기본값 2(양면) → 1(단면, 한쪽씩) |
| `components/layout/document.element.ts` | `_spreadPages` 필드 기본값 2 → 1 |
| `engine/layout-document.ts` — `createDocumentSkeleton` | `spreadPages: 2` → `1` (API 지면 파일 생성 경로) |
| `apps/layout-ui/src/routes/planner/header/$uid.tsx` | 헤더 편집기 문서 조립 `spreadPages: 2` → `1` |

저장 파일에는 `spreadPages`가 없으므로(§13 확인 — 전부 레거시 형식) 전부
정규화 기본값을 탄다 — 기존 지면 전부 1쪽씩 표시로 전환된다.

검증: 브라우저 실측 — e7bacb38-… 데이터(391×545 + padding 10 + 6단)로
`LayoutDocumentElement` 생성 시 **호스트 폭 391mm(한 지면)**, 지면 left
0mm, 그리드 시작 10mm(padding 반영) ✅ · `verify-document-edit.mjs` 35항목 ✅
· `verify-image-edit-mode` 64항목 ✅ · `verify-engine-node` 25항목 ✅ ·
layout-ui tsc · api typecheck · pdf-gen tsc+테스트(6) ✅.

---

## 15. 후속 세션 6 — 지면추가 시 면 번호를 지면데이터에 반영

사용자 요청: "지면계획에서 일일지면계획이나 지면추가, 아니면 지면열기에서
지면추가를 통해 지면을 추가하면 해당 페이지번호가 지면데이터에 반영되어야
한다."

### 배경

지면추가는 3개 경로가 있고, 전부 `InitialLayoutBuilder.build()`로 초기 지면
문서를 조립한다:

1. 일일지면계획(daily-plan) → `_syncLayoutFiles` → `createInitialPageLayout`
2. 지면계획 > 지면추가 → POST `/editor/page-layout/new` → `createNewPage`
3. 지면열기 > 지면추가 → POST `/editor/page-layout`(INIT 상태 판) → `create`

이 지면 파일은 단일 페이지(`pages: [PageData]`)이므로, `pages[0].pageNumber`
에 `PagePlan.page`(면 번호)를 넣는 것이 요청의 요지다. pageNumber는 문서
레벨·페이지 레벨 양쪽에 존재하는 "1-based, 문서 순서"의 페이지 식별자다.

### 변경 1 — API: `InitialLayoutBuilder.build()`에서 면 번호 주입

`apps/api/src/modules/editor/page-layout/initial-layout-builder.ts`:

```ts
// 4. 지면 페이지 번호(면 번호)를 지면 데이터(pages[0].pageNumber)에 반영한다.
const pages = doc.pages ?? [];
if (pages[0]) {
  pages[0] = { ...pages[0], pageNumber: plan.page };
}
```

`build()` 내에서 `plan.page`(면 번호)를 `pages[0].pageNumber`에 넣는다.
`loadHeaderPage`/`loadTemplatePage`/`buildSkeleton`이 모두 `pages[0]`을
보장하므로(§3.1), 3개 경로 전부 커버된다. `createAdLayoutWithFile`(광고
지면)도 `build()`를 경유하므로 함께 반영된다.

### 변경 2 — 렌더링: `_layoutPageOrder` 선행 빈 행 소비 버그 수정

면 번호가 `pageNumber`로 들어가면(예: 3면 → `pageNumber: 3`),
`LayoutDocumentElement._layoutPageOrder`가 **pageNumber를 슬롯 번호로
해석**해 `rowOfSlot(3) = 2`에 배치한다. 그런데 JSDoc은 "선행 빈 행은
소비하지 않는다"고 명시하는데 **코드는 선행 갭도 소비**하고 있었다 —
`lastRow = -1`에서 시작해 `skipped = row - (lastRow + 1) = 2`를 그대로
`cursorTop += skipped * docHeight`로 소진. 결과: 3면 지면이 2페이지
아래(1090mm)로 밀려 렌더가 깨진다.

```ts
// 수정 전 — 선행 갭도 소비 (JSDoc 위반, 렌더 깨짐)
const skipped = row - (lastRow + 1);

// 수정 후 — 첫 행은 선행 갭을 소비하지 않는다 (문서 상단 0에 고정)
const skipped = lastRow === -1 ? 0 : row - (lastRow + 1);
```

기존 동작 회귀: `pageNumber` 없는 문서(= 기존 저장 파일 전부)는
`rowOfSlot(1) = 0` → 첫 행 → top 0 — **변경 없음**.

### 검증

| 검증 | 결과 |
|---|---|
| 단일 지면 pageNumber=3(3면): 페이지 top 0mm, 호스트 높이 1페이지(545mm) | ✅ |
| pageNumber 왕복(빌드 후 `doc.data`로 재추출) | 3 보존 ✅ |
| `verify-document-edit.mjs` 35항목 | ✅ |
| `verify-image-edit-mode` 64항목 | ✅ |
| `verify-engine-node` 25항목 | ✅ |
| api typecheck · layout-ui tsc · pdf-gen tsc+테스트(6) | ✅ |

---

## 16. 후속 세션 7 — "문서설정" → "면설정"

라벨과 식별자를 함께 바꿨다.

| 항목 | 변경 |
|---|---|
| 파일명 | `popover/document-setting-dialog.tsx` → `popover/page-setting-dialog.tsx` |
| 컴포넌트 | `DocumentSettingDialog` → `PageSettingDialog` |
| 타입 | `DocumentSettingDialogProps` → `PageSettingDialogProps` |
| DialogTitle | `문서 설정` → `면 설정` |
| aria-label | `문서설정` → `면설정` |
| 세로쓰기 라벨 | `문서설정` → `면설정` |
| TooltipContent | `문서설정` → `면설정` |

주석 언급(`column-setting-panel`, `text-style`, `text-style-panel`)도
`document-setting-dialog` → `page-setting-dialog`로 갱신했다.
`PageSettingDialog`는 `popover/index.ts` → `editor/index.ts` 이중 re-export를
거쳐 `layout-editor.tsx`로 소비된다.

검증: `layout-ui tsc --noEmit` ✅ · 잔여 `문서설정`/`DocumentSetting` 문자열
0 (grep) ✅ · `api typecheck` ✅.
