# 펼침면 슬롯 단일 소스 설계서 (Spread Slot Single-Source Design)

> **작성일:** 2026-12-20
> **상태:** 확정 — **구현 완료(2026-12-20)**. 본문이 구현의 단일 소스이며, 구현 중 발견한 추가 소비처·보정은 §13에 기록한다.
> **준수 규칙:** 루트 `RULES.md`·`AGENTS.md`, `packages/layout-element/RULES.md`(엔진 DOM-free), DTP 계획 §1.6 CTS 무회귀 계약
> **독자:** 본 설계를 구현하는 에이전트. 본문만 읽고 추가 질문 없이 구현·검증을 완료할 수 있어야 한다.
> **대상 패키지:** `packages/layout-element`(공유 엔진 — 사용자 승인 대상), `packages/pdf-renderer`, `packages/layout-editor`, `apps/cts/layout`(참조 정리), `apps/dtp/pdf-gen`(간접)

---

## 0. 요약

문서 페이지의 펼침면 좌/우 슬롯을 결정하는 입력을 `pageStart: 'left' | 'right'`(별도 필드)에서 **페이지 번호 홀짝**(홀수=우/recto, 짝수=좌/verso — 인디자인과 동일)로 단일 소스화한다. 마스터 편집 뷰가 `pageStart: 'left'`를 "슬롯 인덱스=위치" 정렬으로 유용하게 쓰고 있었으므로, 이 용도를 **`slotMode: 'positional'`** 로 명시적 분리한다. 북 PDF는 문서별 지역 번호가 아니라 **북 전역 유효 번호**로 슬롯을 정하기 위해 `generateBookPdf`가 전역 번호를 문서 페이지에 주입한다(인디자인 북 재페이지네이션과 동일). `pageStart` 필드는 직렬화 round-trip 보존을 위해 타입에 남기되 **어떤 슬롯 계산도 읽지 않는다**(@deprecated·미판독 보장).

---

## 1. 배경과 문제

### 1.1 현재 모델

`DocumentData.pageStart?: 'left' | 'right'`가 펼침면 첫 슬롯 방향을 별도 입력으로 갖는다.

- `'right'`(기본값): `lead = spread - 1` → 1페이지가 첫 행 **우측 끝**(recto).
- `'left'`: `lead = 0` → 1페이지가 **첫 슬롯**(verso).

슬롯 공식(`pageSpreadRowOf`, `cross-page-geometry.ts`):

```ts
const lead = (pageStart ?? "right") === "left" ? 0 : sp - 1;
const shifted = lead + pageNumber - 1;
return { row: Math.floor(shifted / sp), pos: shifted % sp };
```

이 공식의 `lead` 계산이 **3곳에 중복**돼 있다(단일 소스 위반):
1. `engine/cross-page-geometry.ts` — `pageSpreadRowOf`(엔진 기하의 공식 원점)
2. `engine/spread-facing.ts` — `resolveInsertedPageSlotPos` 내 `lead` 계산
3. `components/layout/document.element.ts` — `_layoutPageOrder` 내 `lead` 계산

### 1.2 인디자인 참 동작 (조사 근거)

- **좌/우는 별도 필드가 아니라 페이지 번호 홀짝에서 유도된다.** Adobe Helpx(공식): "Odd-numbered pages always appear on the right; if you change the first page number to an even number, the first page becomes a verso (left) page." 좌우 시작 선택 토글은 존재하지 않고 "Start Page Numbering At"(숫자)만 있다.
- **중간 번호 지정은 섹션**(문서 내 어느 페이지서든 새 섹션 시작·재시작·건너뜀 가능) — publix 엔진의 `PageData.pageNumber`(명시 번호, 비감소 규칙 내)이 이미 대응한다.
- **북은 문서 시작 번호를 자동 계산**한다(Continue From Previous + Insert Blank Page). 즉 북 문서의 유효 번호 = 전역 연속 번호이며, 슬롯도 그 홀짝을 따른다.
- 출처: Adobe Helpx "Create book files"·"Document numbering options"·"Numbering pages, chapters, and sections", CreativePro(David Blatner) "Can't Delete Last Page of a Document", InDesign CS2 How-Tos #86. (2026-12-20 열람)

### 1.3 발견된 과적재 — `pageStart: 'left'`의 이중 용도

`pageStart: 'left'`는 두 가지 **서로 다른 의미**로 쓰이고 있었다:

| 용도 | 위치 | 의미 |
| --- | --- | --- |
| (a) 문서 verso 시작 | `document-spec-dialog` UI, 사용자 선택 | "이 문서는 왼면에서 시작" |
| (b) 마스터 프리뷰 위치 정렬 | `master-ops.ts` `buildMasterEditViewData` | 마스터 슬롯 `[좌, 우]`를 배열 순서대로 위치에 1:1 배치 |

(b)의 정체: 마스터(parent page) 슬롯은 **위치 객체**다(슬롯0=좌, 슬롯1=우). 이 배열을 문서 렌더링 파이프라인에 태우기 위해 `pageStart: 'left'`(lead=0 → 1번째가 첫 슬롯)를 빌려 썼다. 인디자인 홀짝 규칙(홀수=우)과는 **정반대** 순서다. `pageStart`를 홀짝 단일 소스로 바꾸면 (b)가 깨진다 — 이것이 "그냥 제거"가 불가능했던 이유다.

### 1.4 왜 문제인가

1. **단일 소스 위반**: 좌/우가 페이지 번호와 `pageStart` 두 소스에서 나온다. 어긋나면 화면·PDF·북이 서로 다른 면을 가리킨다.
2. **북 전역 패리티 불일치**: `buildRowTable`은 문서의 **지역** 번호(1,2,3…)로 슬롯을 정한다. 북에서 전역 시작 번호가 짝수인 문서(verso 시작)는 지역 번호 홀짝과 반대가 되어 인디자인 연속 흐름과 어긋난다.
3. **공식 3중복**: `lead` 계산이 3곳에 흩어져 있다.

---

## 2. 설계 원칙과 목표 모델

### 2.1 단일 소스 정의

> 각 객체의 슬롯은 **정확히 하나의 소스**에서 유도된다.

| 객체 | 슬롯 단일 소스 | 공식 |
| --- | --- | --- |
| 문서 페이지(및 북 문서) | **페이지 유효 번호의 홀짝** | `shifted = (sp-1) + (n-1)`, `row = ⌊shifted/sp⌋`, `pos = shifted % sp` |
| 마스터 슬롯(및 위치 투영) | **배열 인덱스(0-based)** | `row = ⌊i/sp⌋`, `pos = i % sp` |

두 공식 모두 `cross-page-geometry.ts`에 순수 함수로 두고, 모든 소비처(엔진·DOM·pdf-renderer)는 이 함수만 호출한다(3중복 제거).

### 2.2 목표 모델

```ts
/** DocumentData (types/layout/document.type.ts) */
slotMode?: 'page-number' | 'positional'; // omit-when-default('page-number'). 렌더 전용 마킹.
/** @deprecated */ pageStart?: 'left' | 'right'; // round-trip 보존. 이 변경 후 어떤 코드도 읽지 않는다.
```

- `slotMode: 'page-number'`(기본, 생략): 문서·북 — 홀짝 슬롯. 인디자인과 동일.
- `slotMode: 'positional'`: 마스터 편집 뷰 투영·위치 테스트 픽스처 — 인덱스 슬롯.
- `pageStart`: 폐기. 정규화·round-trip은 유지(byte-identity), 판독 0건을 정적으로 보장(§6).

### 2.3 동작 호환성 요약

| 대상 | 변경 전 | 변경 후 | 호환 |
| --- | --- | --- | --- |
| `pageStart` 미지정·`'right'` 문서 | lead=sp-1(홀짝) | 홀짝 | **동일** |
| `pageStart: 'left'` 저장 문서 | lead=0 | 홀짝(무시) | **변경** — 저장 문서 중 `'left'`는 CTS 본 흐름에 없다(§8), dev 픽스처는 `positional`로 전환(§7) |
| 마스터 편집 뷰 | `'left'` 빌림 | `positional` | **동일**(positional ≡ 구 'left'의 위치 매핑, 순차 번호 전제 §4.3) |
| 북 문서(전역 짝수 시작) | 지역 홀짝 | **전역 홀짝**(주입) | **변경** — 인디자인 일치가 목적(§5) |

---

## 3. 엔진 상세 설계 (`packages/layout-element`)

### 3.1 순수 함수 (`engine/cross-page-geometry.ts`)

```ts
/**
 * 페이지 번호 → 스프레드 행/슬롯. 문서·북의 단일 공식(인디자인 대조:
 * 홀수=우/recto, 짝수=좌/verso, 1페이지=첫 행 우측 끝). DOM-free.
 */
export function pageSpreadRowOf(pageNumber: number, spread: number): { row: number; pos: number } {
  const sp = Math.max(1, Math.floor(spread));
  const shifted = sp - 1 + Math.max(1, Math.floor(pageNumber)) - 1;
  return { row: Math.floor(shifted / sp), pos: shifted % sp };
}

/**
 * 배열 인덱스(0-based) → 스프레드 행/슬롯. 마스터 슬롯·위치 투영의 단일 공식
 * (슬롯0=첫 위치=좌, …). 구 'left' 시작의 위치 매핑과 동일하다(순차 번호 전제).
 */
export function positionalRowOf(index: number, spread: number): { row: number; pos: number } {
  const sp = Math.max(1, Math.floor(spread));
  const i = Math.max(0, Math.floor(index));
  return { row: Math.floor(i / sp), pos: i % sp };
}
```

- `pageSpreadRowOf`에서 `pageStart` 파라미터 **제거**(구 'right' 경로와 byte 동일).
- 신규 `positionalRowOf`는 구 'left'의 `lead=0` 경로와, 페이지 번호가 `i+1`인 순차 배열에서 동일 결과(§4.3 증명).

### 3.2 `RowTableDocMeta`·`buildRowTable` (`cross-page-geometry.ts`)

```ts
export type RowTableDocMeta = {
  width: number;
  height: number;
  spread?: number;
  /** 기본 'page-number'(홀짝). 'positional'은 배열 인덱스 기반(마스터 투영). */
  slotMode?: 'page-number' | 'positional';
  paragraphStyle?: ParagraphStyle;
  textStyle?: TextStyle;
  // pageStart 제거
};
```

`buildRowTable` 내 슬롯 부여 분기:

```ts
// 현재: const point = pageSpreadRowOf(num, spread, docMeta.pageStart);
// 변경:
const point = docMeta.slotMode === 'positional'
  ? positionalRowOf(pageIndex, spread)   // 배열 인덱스 = 위치
  : pageSpreadRowOf(num, spread);        // 유효 번호 홀짝
```

`pageIndex`는 슬롯 부여 시점의 `slots.map((pageData, pageIndex) => …)` 인덱스(이미 존재하는 변수)를 쓴다. 나머지(피치·거터·행 박스)는 불변.

### 3.3 타입 (`types/layout/document.type.ts`)

- `slotMode?: 'page-number' | 'positional'` 추가. JSDoc: "펼침면 슬롯 단일 소스 선택. 기본 'page-number'(페이지 번호 홀짝 — 인디자인). 'positional'은 배열 인덱스=위치(마스터 편집 뷰 투영 전용). omit-when-default. 저장 문서에는 'positional'이 기록되지 않는다."
- `pageStart`에 `@deprecated` JSDoc 교체: "폐기 — 좌/우는 `slotMode`(번호 홀짝)로 유도. 직렬화 호환을 위해 round-trip만 보존되며 어떤 계산도 읽지 않는다."

### 3.4 소비처 전수 명세 (엔진·DOM)

| # | 파일 | 변경 |
| --- | --- | --- |
| 1 | `engine/cross-page-geometry.ts` | §3.1·§3.2 그대로 |
| 2 | `engine/note-numbering.ts` (L203) | `pageSpreadRowOf(effectiveNumbers[i] ?? i + 1, spreadPages, doc.pageStart).row` → `pageSpreadRowOf(effectiveNumbers[i] ?? i + 1, spreadPages).row`. 각주 spread 재시작 그룹은 문서 흐름(홀짝) 기준 — 마스터 투영은 각주 재시작 흐름을 소유하지 않는다(가정 A-1, §9 검증) |
| 3 | `engine/spread-facing.ts` `resolveInsertedPageSlotPos` (L203-253) | 파라미터 `pageStart` 제거. `lead` 계산 → `const slotPos = pageSpreadRowOf(effectivePageNumber, spread).pos;`(`pageSpreadRowOf` import 추가). 일반 문서 삽입은 항상 홀짝(마스터 투영에서 페이지 삽입 없음 — 가정 A-2) |
| 4 | `engine/spread-facing.ts` `syncDocumentSpreadMargins` (L317-321) | `prevStart`/`nextStart` 제거, `docLayoutChanged = prevSpread !== nextSpread \|\| prevDoc.slotMode !== nextDoc.slotMode` 로 교체(폐기 필드 비교 제거 + 모드 전환 시 마진 재동기화 보장). 주석: 폐기 필드는 레이아웃 변경 판정에서도 제외 |
| 5 | `engine/master-resolver.ts` `resolvePageSlotPosMap` (L351-370) | docMeta에서 `pageStart: doc.pageStart ?? "right"` 제거 → `slotMode: doc.slotMode` 전달(마스터 투영의 마진 동기화가 위치 슬롯을 따르게) |
| 6 | `engine/document-engine.ts` (L1236·L1324·L1437·L1992 근처, docMeta 4곳) | `pageStart: this._data.pageStart(?? 'right')` 라인 제거. `slotMode: this._data.slotMode` 추가 |
| 7 | `engine/align-distribute.ts` (L1484) | docMeta `pageStart: doc.pageStart` 제거 → `slotMode: doc.slotMode` |
| 8 | `engine/master-ops.ts` `buildMasterEditViewData` (L1552-1560) | `pageStart: 'left'` **제거** → `slotMode: 'positional'` 로 교체. JSDoc 갱신("마스터 슬롯은 위치 객체 — 인덱스=위치") |
| 9 | `engine/layout-document.ts` (L423) | 레거시 단일 페이지 문서 빌더의 `pageStart: "right"` 라인 제거(spreadPages:1이라 어느 모드든 무영향 — 죽은 값 기록 중단) |
| 10 | `engine/document-normalize.ts` (L466·L475) | **변경 없음** — `pageStart: raw.pageStart ?? 'right'` round-trip 유지(§6). `slotMode`는 `raw.slotMode === 'positional'`일 때만 보존(`...(raw.slotMode === 'positional' && { slotMode: 'positional' })` — omit-when-default) |
| 11 | `edit/edit-manager.ts` (L10361) | docMeta `pageStart: doc.pageStart` 제거 → `slotMode: doc.slotMode` |
| 12 | `edit/span-edit-context.ts` (L15-27·L89-99) | `SpanDocEngine.data`의 `pageStart?: 'left' | 'right'` → `slotMode?: 'page-number' | 'positional'` 로 교체(덕타입 표면). `spanRowDocMeta`의 `pageStart: meta.pageStart` → `slotMode: meta.slotMode` |
| 13 | `components/layout/frame.element.ts` (L3360) | docMeta `pageStart: engine.data.pageStart` → `slotMode: engine.data.slotMode` |
| 14 | `components/layout/document.element.ts` — **핵심 DOM 변경** | (a) 신규 private `_slotMode: 'page-number' | 'positional' = 'page-number'`. (b) data setter(L1916 근처): `this._slotMode = data.slotMode ?? 'page-number'` 추가(`_pageStart` 세팅은 round-trip용으로 **유지**). (c) `_layoutPageOrder`(L1045-1051): `lead` 3중복 제거 → `slotMode === 'positional'` 이면 `positionalRowOf(정렬 후 슬롯 배열 인덱스, spread)`, 아니면 `pageSpreadRowOf(s.slot(유효 번호), spread)` 를 `rowOfSlot`/`posOfSlot`로 사용(`pageSpreadRowOf`·`positionalRowOf` import). positional의 인덱스는 `indexed.sort(...)` 후 배열 위치(마스터 투영은 순차 번호라 정렬이 원 순서와 동일 — §4.3). (d) `extractData`(L427 근처)·`_rawData`(L2129 근처): `pageStart: this._pageStart` **유지**(round-trip) + `...(this._slotMode === 'positional' && { slotMode: 'positional' })` 추가(omit-when-default — 'page-number'는 방출 금지). (e) `pageStart` getter(L2322)는 유지(호환 표면) |
| 15 | `types/layout/document.type.ts` | §3.3 |

### 3.5 검증 (WU-SS1·SS2 공통)

```bash
pnpm --filter layout-element exec tsc --noEmit
pnpm --filter layout-element run verify:engine-dom-free
pnpm --filter layout-element exec vitest run          # 기대값 갱신 포함(§9)
pnpm --filter layout-element build                   # dist 게이트 — 이후 하위 패키지 타입체크 전 필수
```

---

## 4. 마스터 편집 뷰 투영 (positional)

### 4.1 라이프사이클 (변경 없음 — 근거 확보)

`layout-editor.tsx` `projectDocumentForElement`(L847-856): `buildMasterEditViewData(fullDoc, masterId)` 투영을 `LayoutDocumentElement`에 **렌더 주입**하고, 원본 전체 문서는 ref/state의 진실로 유지한다. 편집 커밋은 마스터 슬롯 역방향 ops(`master-ops.ts`)로 원본에 적용된다. 즉 **투영 문서(=slotMode 소유자)는 저장 직렬화에 절대 들어가지 않는다.**

### 4.2 변경

`buildMasterEditViewData`가 `pageStart: 'left'` 대신 `slotMode: 'positional'`을 마킹한다(§3.4 #8). 결과: 마스터 슬롯 `[좌, 우]`가 `positionalRowOf(인덱스)` 로 0=좌·1=우 그대로 렌더 — 현재 동작 보존.

### 4.3 동치 증명 (구 'left' ≡ positional)

구 'left': `shifted = 0 + (번호) - 1 = 번호-1`, `pos = (번호-1) % sp`.
positional: `pos = 인덱스 % sp`.
페이지 번호가 명시 없는 순차(=인덱스+1)이면 `번호-1 = 인덱스` → **동일**. 마스터 슬롯 투영·`cross-page-view-gutter.test` 픽스처(§9)는 모두 순차 번호다. 명시 번호가 섞인 문서는 원래부터 `pageStart`가 문서 기준값이라 마스터 투영과 무관하다.

---

## 5. 북 PDF 전역 번호 주입 (인디자인 연속 흐름)

### 5.1 문제

`generateBookPdf`는 문서별 `extractPostData`를 호출하고, `buildRowTable`은 문서의 **지역** 유효 번호(1,2,3…)로 슬롯을 정한다. 북에서 전역 시작 번호가 **짝수**(verso 시작)인 문서는 지역 1(홀수→우)과 전역(짝수→좌)이 반대가 된다. 인디자인은 북이 문서를 재페이지네이션(전역 번호 부여)하므로 슬롯이 항상 전역 홀짝을 따른다.

### 5.2 설계

`generate-book-pdf.ts`의 문서 순환에서, `extractPostData`에 넘기기 전 **작업 사본**의 각 페이지에 북 전역 유효 번호를 주입한다:

```ts
// result = numbering.documents[i], sourceDoc = docsById.get(entry.id)
// RULES.md#code-standards — 명시적 undefined 할당 금지, 조건부 스프레드.
const pages = (sourceDoc.pages ?? []).map((page, pageIndex) => {
  const globalNumber = result.effectivePageNumbers[pageIndex];
  return globalNumber !== undefined ? { ...page, pageNumber: globalNumber } : page;
});
const doc: DocumentData = {
  ...sourceDoc,
  pages,
  ...(input.outputMode !== undefined && { outputMode: input.outputMode }),
};
```

- 주입값은 `resolveBookNumbering`의 `effectivePageNumbers`(전역·문서 start-at 재시작·명시 번호를 이미 반영한 결과) — 사용자 명시 번호가 있던 문서는 결과가 동일해 **멱등**이다.
- `resolvePageEffectiveNumbers`(비감소 규칙)는 전역 번호가 비감소(각 문서 내에서 항상 성립 — 재시작은 문서 경계에서만)라 그대로 존중한다.
- 북이 아닌 경로(CTS 단일 문서, `generateDocumentPdf`)는 **주입 없음** → 무영향.

### 5.3 파급 분석

| 항목 | 영향 | 근거 |
| --- | --- | --- |
| 페이지 번호 **텍스트** 변수 | 없음 | `{{pageNumber}}` 등은 `bookContext.formattedPageNumbers`(전역 포맷 문자열)에서 주입 — `PageData.pageNumber` 무관 |
| 스프레드 슬롯(spreads 모드) | **전역 홀짝으로 정정(목적)** | `buildRowTable` → `pageSpreadRowOf(전역 번호)` |
| pages 모드 레코드 수 | 없음 | pages 모드는 면 단위 레코드 — 번호는 메타데이터 |
| 링크·아웃라인 | 없음 | `remapBookPdf*`는 페이지 **인덱스**+오프셋 테이블 기준 — 번호 아님 |
| 각주 spread 재시작(`restartEvery:'spread'`) | 전역 행 기준으로 변경 = **정확화** | 인디자인 연속 흐름에서 각주 그룹도 전역 스프레드 행을 따름 |
| #9 빈 페이지 병합 | **정합 강화** | 빈 페이지(전역 짝수→좌)는 다음 문서 첫 행 좌측에 병합되는데, 그 문서 첫 페이지가 전역 홀수→우측 — 주입된 전역 번호와 정확히 대칭(§5.4) |
| 직렬화 | 없음 | 주입은 `generateBookPdf` 내부 작업 사본 한정 — 저장·CTS 무관 |

### 5.4 기대값 변화 (구현·테스트 갱신 기준)

기존 `generate-book-pdf.test.ts` #9 스프레드 테스트 기준:

**next-odd(3면+3면, 빈 페이지 1)**: docA=[1,2,3], 빈=4, docB=[5,6,7].
- docB 주입 전(지역 [1,2,3]): 행 `[_|1],[2|3]` = 2행.
- 주입 후([5,6,7]): 5→우,6→좌,7→우 → `[_|5],[6|7]` = **2행(동일)**. 빈4(좌)가 `[_|blank4|5]` 에 병합.
- **기대: 4행 — 변화 없음. 기존 단언 유지.**

**next-even(4면+4면, 빈 페이지 1)**: docA=[1,2,3,4], 빈=5(우측), docB=[6,7,8,9].
- docB 주입 전(지역 [1,2,3,4]): `[_|1],[2|3],[4|_]` = 3행 → 총 6행(현 테스트).
- 주입 후([6,7,8,9]): 6→좌,7→우,8→좌,9→우 → `[6|7],[8|9]` = **2행**.
- **기대: 3(docA)+2(docB) = 5행 — 현 테스트 기대값 6 → 5로 갱신.** 이것이 인디자인 동작(전역 verso 시작 문서는 좌측부터 행을 채운다).

---

## 6. 직렬화·byte-identity

1. `pageStart` — **round-trip 완전 보존**: 타입 유지(@deprecated), `document-normalize`(`raw.pageStart ?? 'right'`) 유지, DOM `extractData`/`_rawData`의 `pageStart: this._pageStart` 유지, DOM `_pageStart` setter 유지. 기존 저장 문서(planner의 `pageStart:'right'` 포함)의 직렬화 바이트 불변 → **long-doc-byte-identity·CTS 골든 무영향**.
2. `slotMode` — omit-when-default: `'page-number'`(기본)은 절대 방출하지 않는다(normalize·extractData·_rawData 모두 조건부 스프레드). `'positional'`은 마스터 편집 뷰 투영(렌더 전용, 저장 대상 아님 §4.1)과 dev 픽스처만 소유 → 저장 직렬화에 등장하지 않는다.
3. **미판독 정적 보장**: 구현 완료 후 `grep -rn "pageStart" packages/layout-element/src apps/cts packages/pdf-renderer/src packages/layout-editor/src | grep -v deprecated | grep -v round-trip 대상` 수행 — 슬롯/lead/모드 판정에 읽는 곳 0건이어야 한다(허용 잔여: normalize·extractData·_rawData·getter·@deprecated JSDoc·§3.4 #10 명세 라인). 이 검색을 WU-SS5 완료 기준에 포함한다.

---

## 7. UI·호스트 변경

| 위치 | 변경 |
| --- | --- |
| `packages/layout-editor/src/components/dialog/document-spec-dialog.tsx` | `pageStartItems`(L275-280)·좌/우 `SelectValue` UI 제거. `handleConfirm` 제출물에서 `pageStart` 제거(인디자인처럼 시작 면은 번호로 표현 — 문서 첫 페이지 명시 `pageNumber`·북 `start-at`). 상태 `pageStart`·`initialPageStart` 등 관련 변수 전부 정리 |
| `packages/layout-editor/src/components/dialog/page-add-dialog.tsx` | `pageStart?: 'left' \| 'right'` 타입 참조(L135) 제거 |
| `apps/cts/layout/src/routes/planner/header/$uid.tsx` | `pageStart: 'right'`(L271) 라인 제거 — spreadPages:1이라 어느 모드든 무영향(§2.3) |
| `apps/cts/layout/src/routes/dev-playground.tsx` | 가상화 샘플 `pageStart: 'right'`(L148) 제거(기본과 동일). `FRAME_TREE_SAMPLE` `pageStart: 'left'`(L195) → `slotMode: 'positional'` 로 교체 — 현재 좌시작 레이아웃 보존 + positional의 비-마스터 테스트 표면 확보 |
| `apps/dtp/api/src/modules/mcp/layout-skill.content.ts` | `pageStart 'right'` 문구(L42) → "chapters start on recto (odd page numbers)" 로 교체(스킬 지시문 정합) |

---

## 8. CTS 무회귀 분석 (§1.6 게이트 전제)

1. **본 신문 흐름**: `planner/header` `spreadPages: 1`. 공식상 `sp=1`이면 두 모드 모두 `pos=0`(`lead = 0 = sp-1`) — **픽셀·직렬화·렌더 무변경**. `field-propagation.test.ts`(`outputMode:'spreads'` 보존 회귀)는 pageStart/slotMode 미검출이라 통과 유지.
2. **dev-playground**: `'right'` 샘플은 무변경. `'left'` 샘플은 `positional` 전환으로 **현재 레이아웃 유지**(§4.3 동치). e2e(49/49)는 planner 기반 — dev-playground 비포함. tsc만 컴파일 게이트.
3. **직렬화**: §6 — round-trip 보존, 골든 무영향.
4. **게이트**: `@publix/cts-pdf-gen` 9/9 · `@publix/cts-api`/`@publix/cts-layout`/`@publix/cts-system` tsc · `pnpm test:e2e` 49/49 · `@publix/cts-dto` tsc.

---

## 9. 테스트 계획

### 9.1 기존 테스트 — 기대값 유지/갱신 표

| 테스트 | 조치 | 근거 |
| --- | --- | --- |
| `cross-page-view-gutter.test.ts`(L58·104·182·216·275·412 `pageStart:'left'`) | `slotMode: 'positional'` 로 교체, **기대값 무변경** | §4.3 동치 — 픽스처 페이지가 순차 번호(1,2)라 인덱스=번호-1 |
| `__tests__/spread-facing.test.ts`(L282 `pageStart:"right"`) | 파라미터에서 `pageStart` 제거, **기대값 무변경** | `'right'`=기본=홀짝 경로 |
| `master-edit.test.ts`·마스터 프리뷰 관련 | **기대값 무변경** 예상; 실패 시 투영 마킹·`resolvePageSlotPosMap` slotMode 전달 누락 점검 | §4.2·§3.4 #5 |
| `generate-book-pdf.test.ts` next-odd(#9) | **4행 유지** | §5.4 |
| `generate-book-pdf.test.ts` next-even(#9) | **6행 → 5행 갱신** | §5.4 — 전역 주입의 의도된 동작 변경 |
| `long-doc-byte-identity`·CTS 골든 | 무변경 | §6 |
| `field-propagation.test.ts`(cts-api) | 무변경 | §8.1 |

### 9.2 신규 테스트 (반드시 추가)

1. **`cross-page-geometry` 단위**: `pageSpreadRowOf` 홀짝 표(홀수→pos=sp-1, 짝수→pos=0, spread 2·3), `positionalRowOf`(인덱스→행/슬롯, 경계: 0·음수·spread 초과).
2. **`buildRowTable` slotMode 분기**: 동일 pages로 `page-number`(전역 번호 홀짝) vs `positional`(인덱스) 슬롯 대조 단언.
3. **`buildMasterEditViewData`**: 결과 문서에 `slotMode: 'positional'` 마킹·`pageStart` 미기록 단언.
4. **북 전역 홀짝 슬롯**(pdf-renderer, generate-book-pdf): `continue-from-previous` 북에서 docB가 전역 **짝수**(verso)로 시작할 때 첫 행이 `[짝수|홀수]` 로 완전히 차는지(1행에 2면) 단언 — 지역 번호였다면 `[_|1]` 로 빈 슬롯이 생기는 케이스. 이것이 §5의 핵심 회귀 방어.
5. **마스터 프리뷰 슬롯 순서**(layout-element): 2슬롯 마스터 투영 렌더 시 슬롯0=좌·슬롯1=우(현행 유지) 단언 — `positional` 전환의 회귀 방어.

### 9.3 설계 가정 검증 (A-1·A-2)

| 가정 | 내용 | 검증 방법 |
| --- | --- | --- |
| A-1 | 마스터 편집 뷰 투영은 각주 spread 재시작 흐름을 소유하지 않는다 | `master-edit.test.ts`·각주 재시작 테스트(`note-*`) 전량 통과로 확인 — positional 경로에서 각주 행 그룹이 홀짝 기준으로 계산되어도 투영 렌더에 각주 재시작 표면이 없음을 기존 기대값이 방어 |
| A-2 | 마스터 편집 뷰에서는 페이지 삽입이 발생하지 않는다(마스터 슬롯 수는 마스터 정의로 고정) | 편집기 페이지 추가 진입점이 `editingContext.kind === 'document'`에서만 노출되는지 WU-SS4에서 확인(`insertPage`·페이지 추가 UI 게이트 점검). 만약 마스터 컨텍스트 삽입 경로가 존재하면 `resolveInsertedPageSlotPos`에 `slotMode` 파라미터를 추가하는 확장을 본 문서 §3.4 #3에 기록 후 재검토 |

### 9.4 기대값 갱신이 필요한 기존 단언 탐색 명령 (WU-SS1·SS3에서 수행)

```bash
pnpm --filter layout-element exec vitest run      # RED 목록 → §9.1 표에 따라 갱신(표에 없는 RED는 본 문서 갱신 후 처리)
pnpm --filter @publix/pdf-renderer exec vitest run src/book-pdf/generate-book-pdf.test.ts
```

---

## 10. 구현 WU 분해

> 순서대로만 진행한다. 각 WU의 게이트가 GREEN이어야 다음 WU. 게이트 실패 시 해당 WU 내에서만 수정(이미 GREEN인 상위 WU를 되돌리지 않는다).

### WU-SS1 — 엔진 코어 (layout-element, 사용자 승인 완료 전제)

- **대상:** §3.1·§3.2·§3.3 + §3.4 #1~#9(engine 파일 전부. DOM #14 제외).
- **순서:** 타입(#15) → 공식(#1) → 소비처(#2~#9).
- **검증:** `tsc --noEmit` + `verify:engine-dom-free` + `vitest run`(§9.1 기대값 갱신 동반).
- **완료 기준:** 전 테스트 GREEN. `pageSpreadRowOf` 3-arg 호출 잔여 0건(`grep -rn "pageSpreadRowOf(" src | grep -c ","` 참고로 2-arg만 남는지 확인).

### WU-SS2 — DOM 요소·dist 게이트

- **대상:** §3.4 #14(document.element.ts)·#12·#13(edit/frame 소비처).
- **검증:** WU-SS1 게이트 + `pnpm --filter layout-element build`(dist 스탬프 갱신).
- **완료 기준:** `layout-element` 전체 게이트 GREEN + dist 빌드 성공. 이 게이트 통과 전 WU-SS3 금지(§1.2 토폴로지).

### WU-SS3 — pdf-renderer (북 전역 주입)

- **대상:** `extract-post-data.ts`(createSpreadStream L222·rowTable L544 docMeta: `pageStart` 제거 → `slotMode: doc.slotMode`), `book-pdf-offsets.ts`(L38 동일 + §5.2 주입용 `computeSpreadLayout`은 주입 후 문서 기준이므로 로직 불변), `generate-book-pdf.ts`(§5.2 주입 + 기존 #9 병합 로직 불변).
- **검증:** `pnpm --filter @publix/pdf-renderer exec tsc --noEmit` + `vitest run`(§5.4 next-even 6→5 갱신 + §9.2.4 신규).
- **완료 기준:** pdf-renderer 전 GREEN.

### WU-SS4 — layout-editor UI + CTS 참조 정리

- **대상:** §7 표 전부.
- **검증:** `layout-editor`·`cts-layout`·`cts-api`·`cts-system` tsc + `layout-editor vitest run` + `cts-layout vitest run` + `cts-api vitest run`.
- **완료 기준:** 전 GREEN.

### WU-SS5 — 종결 게이트 + 문서

- **검증(전부 GREEN 필수):**
  ```bash
  pnpm --filter @publix/cts-pdf-gen exec vitest run        # 9/9
  pnpm --filter @publix/cts-api exec tsc --noEmit
  pnpm --filter @publix/cts-layout exec tsc --noEmit
  pnpm test:e2e                                           # 49/49
  pnpm -r test                                            # 전 워크스페이스
  # §6.3 미판독 보장 grep
  ```
- **문서 갱신:** §11 표. `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md` §「Phase D 후속 보완 기록」에 본 설계 이행 기록 추가.
- **완료 기준:** 게이트 전량 GREEN + 문서 갱신 + `pageStart` 미판독 grep 0건.

---

## 11. 문서 갱신 대상

| 문서 | 갱신 |
| --- | --- |
| `packages/layout-element/docs/ENGINE.md` | 신설 절 「펼침면 슬롯 단일 소스」: `pageSpreadRowOf`/`positionalRowOf` 공식, `slotMode`, `pageStart` 폐기와 round-trip 보존, 마스터 투영 positional, 북 전역 주입. 기존 `pageStart` 서술 절은 본 절로 대체(§3.4와 동일 정보) |
| `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md` | Phase D 후속 보완 기록에 본 설계 이행 항목 추가(§5.4 기대값 변화 표기) |
| `docs/plan/2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §3.7 | 스프레드 주의 문구에 "슬롯=전역 번호 홀짝(generateBookPdf 전역 주입)" 명시 |
| `packages/layout-editor` dialog 문서 | document-spec-dialog 명세에서 좌/우 선택기 제거 반영 |
| 루트 `AGENTS.md` | `pageStart` 관련 FILE REFERENCES 행이 있다면 본 설계서로 갱신 |

---

## 12. 리스크·롤백

| 리스크 | 완화 |
| --- | --- |
| 마스터 프리뷰 슬롯 반전(positional 누락) | §9.2.5 신규 단언 + `master-edit.test` 기존 기대값(변경 없음이 정상) |
| DOM `_layoutPageOrder` positional 인덱스·정렬 어긋남 | 마스터 투영은 순차 번호(§4.3) — `page-order`·`master-edit` 기존 테스트가 방어. WU-SS2에서 RED 발생 시 정렬 후 인덱스 사용 확인 |
| 각주 spread 재시작 그룹 변화(전역 기준) | 북에서는 정확화(§5.3), 단일 문서는 주입 없음. 각주 restart 테스트 기대값 RED 시 §9.1 표에 없으면 본 문서에 케이스 추가 후 갱신 |
| byte-identity 골든 붕괴 | §6 round-trip 완전 보존 설계. 골든 RED 발생 시 §6 위반(방출 조건부 스프레드 누락 등) — 방출부만 수정 |
| CTS e2e 붕괴 | §8.1 spreadPages:1 무영향 증명. RED 시 CTS 문서 픽스처의 `pageStart:'left'` 잔여 여부 확인(§7 정리 누락) |

**롤백 기준점:** 각 WU는 독립 커밋 단위로 작업한다(커밋 승인 전까지 워킹트리). WU 게이트가 3회 연속 RED면 해당 WU 시작점으로 되돌리고 본 문서에 실패 원인을 기록한 뒤 재계획.

---

## 13. 구현 이력 및 보정 (2026-12-20)

> 구현 중 본문 소비처 목록에 없던 지점이 발견되어 §3.4를 보완한다(설계 규칙: 본문과 어긋나는 사실은 본문을 먼저 갱신).

### 13.1 추가 소비처 (layout-editor — §3.4에 누락됐던 lead 중복·pageStart 배선)

| 위치 | 변경 |
| --- | --- |
| `layout-editor/src/components/page/page-focus.ts` | `buildPageStripRows`·`buildPageSpreadGroups`·`collectCrossPageInvolvedPageIds`·`collectCrossPageSpanGroupForPage`의 `pageStart` 파라미터 제거 + 자체 `lead` 계산(3중복) → 엔진 `pageSpreadRowOf` 사용 |
| `layout-editor/src/components/pane/page-pane.tsx` | `PagePaneProps.pageStart` 제거, `buildPageStripRows(pages, spreadPages)` |
| `layout-editor/src/components/dialog/page-add-dialog.tsx` | `PageAddDialogProps.pageStart` 제거, `resolveInsertedPageSlotPos` 호출 정리 |
| `layout-editor/src/components/dialog/page-add-preview.tsx` | 미리보기 `pageStart: 'left'` 제거(`spreadPages: 1`) |
| `layout-editor/src/components/dialog/document-spec-dialog.tsx` | `DocumentSpec.pageStart`·props·상태·UI 선택기 제거(§7) |
| `layout-editor/src/components/layout-editor.tsx` | 위 함수·프롭 호출 정리 + `documentSpecPageStart` 상태 제거 + `handleDocumentSpecConfirm`의 `pageStart` 제거 |
| `layout-editor/src/components/pane/frame-tree-model.ts`·`src/lib/preflight/preflight-context.ts` | `buildRowTable` docMeta `pageStart` → 조건부 `slotMode` |
| `layout-editor/src/hooks/use-page-mount-manager.ts` | `buildPageSpreadGroups(pages, spreadPages)` + 구조 시그니처 키 `pageStart` → `slotMode` |
| `layout-editor/src/lib/editor-commands.ts` | **유지**(deprecated 패스스루) — `PageSetPropsOp.pageStart`는 공유 DTO `@publix/dto`(Tier 1, 기존 export 수정 금지) 필드라 삭제 불가. 엔진이 pageStart를 읽지 않으므로 슬롯 영향은 없다 |

### 13.2 테스트 보정 (§9.1 표에 없던 RED/픽스처)

- layout-element: `cross-page-view-gutter.test`의 "비인접 슬롯" 픽스처는 명시 번호 1·3(비순차)이라 positional 전환 시 인접이 된다 → **page-number 모드 + 명시 번호 2·4**(row 1의 pos 0·2)로 재구성. `text-frame-ellipse.test`·`vertical-justify.test`·`z-order-engine.test`·`edit/*` 픽스처 `pageStart:'left'` → `slotMode:'positional'`. `spread-facing.test`·`master-page.test`의 `'right'`/`'left'` 픽스처 전환(§9.1).
- layout-editor: `page-focus.test`·`use-page-focus.test`는 `pageStart` 인자 제거 + 홀짝 슬롯 기준으로 행-내 배치를 재구성(예: spread 3의 같은 행은 p2·p3·p4). `dialog-preview-sync.test`·`page-add-dialog.test`의 `pageStart` 프롭·"시작 면" 노출 단언 제거. `page-pane.test`·`place-gun-master.test`·기타 픽스처 정리.
- pdf-renderer: `generate-book-pdf.test` next-even 6→5행(§5.4) + 신규 전역 짝수 시작 문서 1행 채움 테스트(§9.2.4). 문서 PDF 테스트 픽스처 `pageStart:'left'` → `slotMode:'positional'`.
- CTS: `planner/header` `pageStart:'right'` 제거(무영향), `dev-playground` `'right'` 제거·`'left'` → `slotMode:'positional'`.
- 신규: `layout-element/src/engine/spread-slot.test.ts`(13 tests — §9.2.1·.2·.3·.5·normalize omit-when-default).

### 13.3 검증 결과 (전부 GREEN)

- `layout-element`: tsc · verify:engine-dom-free · vitest **1232** · build(dist stamp 갱신)
- `pdf-renderer`: tsc · vitest **104** — `layout-editor`: tsc · vitest **872**
- `dtp-api` 91 · `dtp-pdf-gen` 11 · `dtp-layout` 8 · `dto` 38 · `dtp-dto` 45 · `dtp-storage` 6
- **CTS 무회귀**: `cts-pdf-gen` **9/9** · `cts-layout` 109 · `cts-api` 119 · `cts-api`/`cts-layout`/`cts-system`/`cts-dto` tsc · `pnpm test:e2e` **49/49**
- §6.3 미판독 grep: 잔존 `pageStart`는 round-trip 구현(normalize·document.element) · `@deprecated` 타입 · 문서 주석 · 테스트 픽스처 · 공유 DTO 패스스루뿐 — 슬롯/lead/모드 판독 0건.
- **하네스 스크립트(§13.4)**: `scripts/verify-row-table.mjs` ALL PASS(spread 1/2/4 × page-number · spread 2 × positional, DOM↔`buildRowTable` 일치) · `scripts/verify-cross-page-geometry.mjs` **128/128** PASS.

### 13.4 하네스 스크립트(`scripts/verify-*.mjs`) 정리

- 32개 스크립트의 `pageStart: 'left'` 픽스처 → `slotMode: 'positional'`, `pageStart: 'right'` 제거(기본 홀짝 동일).
- `verify-row-table.mjs` 시나리오 매트릭스 `[spread, pageStart]` → `[spread, slotMode]`(page-number/positional). `verify-cross-page-geometry.mjs` fuzz·`verify-cross-page-multipage-edit-browser.mjs`·`verify-page-model.mjs`의 모드 파라미터를 `slotMode`로 전환, `verify-page-model.mjs`의 기본값 단언은 `slotMode` 미방출(omit-when-default) 확인 포함. `scripts/README.md` 갱신.

### 13.5 spreadPages >= 2(팜플릿) 일반화 — 북 spreads 행 병합·인덱스 매핑 (2026-12-20 후속)

`pageSpreadRowOf(pageNumber, spread)`는 임의 `spreadPages >= 1`에서 동작하지만, 전역 번호 주입 이후 `generateBookPdf`의 #9 빈 페이지 병합이 2-up 하드코딩(`originXMm: 0`/`doc.width`, `lastEffective % 2`)이었고, 문서 경계가 같은 전역 행을 공유하는 경우와 `book-pdf-offsets`의 인덱스 모델이 정합하지 않았다. 이를 전역 행 기준으로 일반화했다:

| 위치 | 변경 |
| --- | --- |
| `pdf-renderer/src/book-pdf/spread-row-plan.ts` (신규) | `applyGlobalPageNumbers`(전역 번호 주입 단일 소스), `normalizeSpreadRecordBleed`(내부 경계 0 클램프·바깥 bleed 재계산), `mergeSpreadRecords`(같은 전역 행 레코드 병합), `appendBlankPageToSpreadRecord`/`createBlankSpreadRecord`(빈 슬롯 배치), `resolveBookBlankBleed` |
| `pdf-renderer/src/book-pdf/generate-book-pdf.ts` | 2-up `prevRecord`/`pendingBlankLeft`/`blankIsLeft` 제거 → 전역 행 `carry` 병합. 문서 경계 연속성(`expectedNextNumber`)으로 공유 행 여부 판정(번호 재시작 `start-at` 경계는 병합 금지). 빈 페이지는 `pageSpreadRowOf(lastEffective + 1, spread)`의 `row/pos`로 `originXMm = pos × width` 배치(2+이면 인접 행에 병합, sp=1이면 독립 행). 레코드 병합 시 bleed·width·height·snippet·pageNumbers 재계산 |
| `pdf-renderer/src/document-pdf/extract-post-data.ts` | spreads 링크·아웃라인의 로컬 인덱스를 `entry.row`(전역 행 번호)가 아닌 **방출 순서 0-based 로컬 행 인덱스**로 변환(번호 공백·전역 오프셋 대응). 북 목차 아웃라인 중 타 문서 항목(`documentId !== source`)은 대상 문서 로컬 페이지 인덱스 유지 |
| `pdf-renderer/src/book-pdf/book-pdf-offsets.ts` | 전역 번호 주입 + 같은 병합 규칙 시뮬레이션으로 `rowToPdfIndex`(로컬 행→글로벌 레코드)·`pageToPdfIndex`(로컬 페이지→글로벌 레코드) 산출. `remapBookPdfLinkAnnotations`/`remapBookPdfOutlines`가 동일 문서는 행, 타 문서 링크 타깃·아웃라인은 대상 문서 페이지 인덱스로 매핑(공유 행·독립 빈 행 포함) |

- **신규 테스트:** `spread-row-plan.test.ts`(8), `book-pdf-offsets.test.ts`(7), `generate-book-pdf.test.ts` +6(sp=2 문서 경계 공유 행, sp=3 빈 페이지 경계 행 브리지, sp=4 4면 폭 유지, sp=1 독립 빈 행, start-at 재시작 경계, 스프레드 북 TOC·상호참조 링크·아웃라인 매핑).
- **검증:** pdf-renderer tsc + vitest **125** GREEN · dtp/pdf-gen tsc + vitest **11** · cts/pdf-gen tsc + vitest **9** · layout-element **1232** GREEN + `verify-row-table.mjs` ALL PASS(spread 1/2/4) · layout-editor **874** GREEN.

### 13.6 2차 독립 재검증 보정 — 병합 커서 단일화·아웃라인 기준 통일 (2026-12-20)

| 위치 | 변경 |
| --- | --- |
| `pdf-renderer/src/book-pdf/spread-row-plan.ts` | `generateBookPdf`와 `book-pdf-offsets`에 중복됐던 spreads 병합 상태 머신 판정을 `SpreadRowCursor`·`createSpreadRowCursor`·`shouldFlushCarryBeforeDocument`·`canMergeIntoOpenRow`·`advanceExpectedNextNumber`·`resetOpenSpreadRow`로 단일화. 동일 페이지 폭(`openPageWidthMm === pageWidthMm`) 가드 추가(서로 다른 폭 문서 경계 겹침/간극 방지). `applyGlobalPageNumbers`에서 `slotMode` 제거(북 문서는 항상 전역 `page-number` 홀짝 강제). `DEFAULT_BLEED` export |
| `pdf-renderer/src/book-pdf/book-pdf-offsets.ts` · `generate-book-pdf.ts` | 위 공용 커서 판정 함수 재사용으로 두 경로 간 드리프트 제거. `generate-book-pdf.ts`가 `resolveDocumentRecordMode`·`resolveBookBlankBleed`·`DEFAULT_BLEED` 재사용 |
| `pdf-renderer/src/document-pdf/extract-post-data.ts` | spreads 아웃라인 `sameDocument` 비교 기준을 `doc.id` → `options.bookContext?.documentId ?? doc.id`로 통일(`book-pdf-offsets.ts`의 `sourceDocumentId`와 일치시켜 자기 문서 목차 아웃라인의 잘못된 행/페이지 매핑 방지) |
| `layout-editor/src/lib/editor-commands.ts` | deprecated `pageStart` 단독 패치 시 `syncDocumentSpreadMargins` 재실행 제거(경고 기록만). `pageStart`·`spreadPages` 동시 패치 시 `readPageDataFlushed`/`deps.element.data` 1회로 병합 |
| `layout-editor/src/components/page/page-focus.ts` | `collectCrossPageInvolvedPageIds` 내 중복 `row` 계산을 `rowByIndex`로 캐싱 |
| `packages/dto/src/agent/tool-catalog.ts` | `layout.page.setProps` 설명에 `pageStart (deprecated, ignored for slot layout)` 명시 |

- **검증:** pdf-renderer tsc + vitest **125/125** GREEN · layout-editor tsc + vitest **874/874** GREEN · `dto` tsc + vitest **38/38** · CTS(`cts-api`·`cts-layout`) tsc 0 에러. 2차 재검증에서 `pages↔spreads` 전환·누락 문서·`start-at` 재시작·`sp=1/2/3/4` 빈 페이지·폭/spread 불일치 모두 `generateBookPdf` ↔ `book-pdf-offsets` 100% 일치 확인.

### 13.7 3차 전수 재검증 보정 — 엔진·스프레드 행 계획·빌드 게이트 완료 (2026-12-20)

| 위치 | 변경 |
| --- | --- |
| `layout-element/src/components/layout/document.element.ts` | `_pageStart = data.pageStart ?? 'right'` 리셋 보정, `_layoutPageOrder`의 `positionalRowOf`에 `s.originalIndex` 전달 |
| `layout-element/src/engine/master-ops.ts` | `buildMasterEditViewData`에서 `pageStart` 제거(`pageStart: _ignoredPageStart`) — 회귀 테스트 `spread-slot.test.ts`(`'pageStart' in view === false`) 추가 |
| `layout-element/src/engine/align-distribute.ts` | 스프레드 정렬 시 `RowPageEntry`를 `entry.pageIndex === ownerPageIndex`로 조회하고 `entry.pageNumber` 사용 |
| `layout-element/src/engine/cross-page-span.ts` | 불필요 후행 공백 diff 제거(HEAD 대비 0 diff 복원) |
| `pdf-renderer/src/book-pdf/spread-row-plan.ts` | `openUniformWidth`·`docHasUniformWidth` 추가, `cloneDocumentForExtraction`(`structuredClone`) 도입, 0페이지 문서 + `trailingBlankPages > 0` 시 `advanceExpectedNextNumber` 폴백, `normalizeSpreadRecordBleed(record, unitPageWidthMm?)`가 `sp >= 3` 중간 빈 슬롯을 사이에 둔 내부 bleed 보존, `createBlankSpreadRecord`가 `spread` 인자를 받아 전체 스프레드 폭(`spread * docWidth`) 생성 |
| `pdf-renderer/src/book-pdf/generate-book-pdf.ts` · `book-pdf-offsets.ts` | `totalDocs === 0` 시 `reportProgress()` 호출, 누락 문서 시 커서 리셋, `cloneDocumentForExtraction`으로 원본(`docsById`/`crossRefEntries`) 보호, `spreads` 모드 0페이지 문서 `trailingBlankPages === 1` 대칭 처리, `createBlankSpreadRecord` `spread` 전달, 균일 폭 검사 연동. `book-pdf-offsets.ts` `mapLocalIndexToPdf` 폴백 경고 로깅 |
| `pdf-renderer/src/document-pdf/extract-post-data.ts` | `spreads` 모드 `buildRowTable` 1회 계산 후 `createSpreadStream`(`Map<number, RowPageEntry>`)에 주입 |
| `pdf-renderer/src/book-pdf/spread-row-plan.test.ts` · `generate-book-pdf.test.ts` | `spread` 빈 행 폭, `sp >= 3` 희소 bleed, `cloneDocumentForExtraction`/`applyGlobalPageNumbers` 테스트 추가, `@publix/core` `resolveSafeRelativePath` import 통일 및 중복 import 1건 제거 |
| 빌드 게이트 (`layout-element` · `apps/cts/api`) | `packages/layout-element` `dist` 재빌드(스탬프 `08368424eff2…`, 355 파일) 및 stale `apps/cts/api/dist/app.js` 재빌드 완료(§6.3 `pageStart` 미참조 보장 해소) |

- **검증(재빌드 후 GREEN):** `layout-element` tsc 0 · `verify:engine-dom-free` PASS · **114/114 파일(1238/1238)** · `build` SUCCESS · `pdf-renderer` tsc 0 · **26/26 파일(128/128)** · `layout-editor` tsc 0 · **95/95 파일(874/874)** · `dtp-pdf-gen` tsc 0 · **2/2 파일(12/12)**(`outputMode: "spreads"` 2면→1면 병합 포함) · `cts-pdf-gen` **3/3 파일(9/9)** · `cts-layout` **17/17 파일(109/109)** · `cts-api` tsc 0 · `build` SUCCESS.
- **문서 오탈자 정리:** 본 문서 내 오탈자 4건(`홀짇`→`홀짝`, `포기`→`표기`, `수저`→`수정`, `홀징`→`홀짝`) 정정.

### 13.8 4차 병렬 검증 보정 (2026-12-20)

- `layout-element/src/engine/cross-page-geometry.ts`: `pageSpreadRowOf` · `positionalRowOf`에 `Number.isFinite` 가드를 추가해 `NaN` 입력 시 기본값(`spread=1`, `pageNumber=1`, `index=0`)으로 정규화.
- **검증:** `layout-element` `build` SUCCESS(스탬프 `cbdbe31113bf…`, 355 파일) · `verify:engine-dom-free` PASS · `spread-slot.test.ts` 포함 북/슬롯 집중 5파일 **39/39** GREEN.

### 13.9 5차 병렬 검증 보정 (2026-12-20)

- `layout-element/src/engine/cross-page-geometry.ts`: `normalizeSpread`(`Number.isFinite`) 헬퍼 추출로 `pageSpreadRowOf` · `positionalRowOf` · `buildRowTable` 통일, `effectiveNumbers[pageIndex]!` 제거.
- `layout-element/src/engine/spread-slot.test.ts`: `NaN` · `Infinity` 정규화 단언 추가 및 `buildMasterEditViewData` 비-null 단언(`!`) 제거.
- `layout-element/src/components/layout/document.element.ts` · `engine/spread-facing.ts` · `layout-editor/src/components/page/page-focus.ts` · `pdf-renderer/src/book-pdf/spread-row-plan.ts`: `Number.isFinite` / `Math.floor` 일관화.
- `document.element.ts` `get pageStart()` JSDoc `@deprecated` 갱신, `ENGINE.md` `+ lead` → `+ (spread − 1)` 교정, `packages/dto/src/agent/layout-op.schema.ts` `pageStart` `.describe("Deprecated: ...")` 추가.
- **검증:** `layout-element` `tsc --noEmit` · `verify:engine-dom-free` · `build`(스탬프 `d6ba3995d8e4…`, 356 파일) · `spread-slot.test.ts` **14/14**, `layout-editor` `page-focus.test.ts` **15/15**, `pdf-renderer` `src/book-pdf/` **31/31**.
