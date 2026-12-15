# 장문 문서 출판 기능 통합 구현 계획 및 완료·검증 보고서

> **문서 성격:** 구현 계획 + 완료/검증 보고 통합본
> **통합 작성일:** 2026-12-12 (Asia/Seoul) · 각주/미주·상호참조·색인 정리 반영 2026-12-15
> **원본 문서:** 2개
> **구현 순서:** Part I → Part II
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`, `apps/cts/layout`
> **용도:** 구현 이력 보존, 완료/검증 보고, 독립 검증 에이전트의 재검증 기준점 제공

---

## 0. 통합 문서 개요

### 0.1 정리 내역 (2026-12-15)

각주/미주(Footnotes/Endnotes)·상호 참조(Cross-Reference)·색인(Index) 기능은 구현·검증이 완료되어 안정화되었다. 이에 따라 세 기능의 전용 구현 계획 문서와 본 보고서의 해당 Part를 제거했다. 남은 범위는 **자동 목차(TOC)** 로, 아직 실증(검증)이 필요한 기능이다.

| 구간 | 내용 |
|---|---|
| Part I | 장문 기반 기능(목차) 구현 계획 — 각주/미주·상호참조·색인 Phase 제거 |
| Part II | 장문 op의 에이전트 보상 역연산 구현 계획 — 각주/미주·상호참조·색인 역연산 제거 |

### 0.2 원문 보존 원칙

- 각 Part의 본문은 원본 문서의 문장·표·코드 블록을 그대로 옮긴다.
- 원문의 상대 링크는 원문 위치 기준이며, 저장소 루트를 기준으로 읽는다.

---

## Part I. 장문 문서 기반 기능 구현 계획

> **원본:** `docs/LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md` (2026-12-07)
> **성격:** 자동 목차(TOC) 기반 구현 계획. 각주/미주·상호참조·색인 Phase는 안정화에 따라 제거되었다.
> **원문 보존:** 아래는 원문에서 각주/미주·상호참조·색인 내용을 제거한 나머지 전체다.

# 긴 문서 출판 기능 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-07  
> **대상 기능:** 자동 목차(TOC)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`  
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §5.1 · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md)  
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign 표준**을 최우선 기준으로 따른다. 구현 중 의문점이 발생하면 임의로 추측하거나 축약하지 말고 반드시 InDesign의 실제 동작을 기준으로 결정한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

그린필드 상태의 구현 에이전트는 작업 착수 전 아래 수칙을 **예외 없이** 숙지하고 준수해야 한다.

### 0.1 품질 및 설계 수칙
1. **근사 구현(Approximation) 절대 금지**:
   - 정규식 문자열 치환으로 목차를 대충 조립하거나, 프레임 첫 페이지 번호로 스레드 내부 제목의 페이지 번호를 대체하는 등 **실제 조판 수학·동적 계산을 생략한 근사 구현을 금지**한다.
2. **최소 수정 덮어쓰기(Patch-over / Workaround) 금지**:
   - 기존 코드의 구조적 한계를 피하기 위해 임시 플래그, 예외 분기, 하드코딩을 덧붙여 덮어쓰지 않는다. 책임이 맞지 않으면 기존 코드를 정직하게 리팩터링한 뒤 기능을 얹는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)**:
   - 번호 변환(로마/알파벳): `packages/layout-element/src/engine/list-numbering.ts`의 `ROMAN_PAIRS`, `toBijectiveAlpha` 로직을 재사용한다.
   - 인라인 런 조작: `packages/layout-element/src/edit/run-map.ts`의 `inlineToPlain`, `plainToInline`, `runMapFromContent`, `mergeAdjacentSameStyle`을 그대로 사용한다.
   - 스타일 해석: `packages/layout-element/src/engine/style-resolver.ts`를 사용한다.
   - 오버랩 판정: `packages/layout-element/src/engine/paragraph-overlap.ts`의 `computeFreeRegions`를 사용한다.
   - 페이지 번호/섹션 해석: `resolvePageEffectiveNumbers()`, `resolvePageEffectiveSections()` (`page-engine.ts` / `master-resolver.ts`)를 사용한다.
4. **리팩터링 수칙**:
   - `text-frame-engine.ts`나 `edit-manager.ts`에 거대한 로직을 직접 추가하지 않는다. 순수 계산/레이아웃 로직은 반드시 독립 모듈(`toc-engine.ts`)로 분리하고 클래스는 위임만 수행한다.
5. **엔진-우선 & DOM–Node(`apps/pdf-gen`) 100% 패리티**:
   - 브라우저 DOM/Canvas 측정에 의존하는 로직을 금지한다. 모든 좌표·줄바꿈·마커 해석은 `packages/layout-element/src/engine/`(DOM-free)에서 계산하고 `apps/pdf-gen`이 동일 `PrintPostData`를 소비한다.

### 0.2 `RULES.md` / `AGENTS.md` 코드 규약
- **TypeScript**: `strict: true`, **`any` 전면 금지** (`unknown` + 타입 가드), 명시적 반환 타입, `!` 최소화.
- **`exactOptionalPropertyTypes`**: 옵셔널 필드에 `undefined`를 직접 대입하지 않고 조건부 스프레드 `{ ...(v !== undefined && { key: v }) }`를 사용한다.
- **선언 스타일**: `type-first` (`interface`는 확장 시에만), `arrow-first` (호이스팅이 필요한 최상위 export 함수 제외), `createLogger('ContextName')` 사용(`console.log` 금지), 매직 넘버/문자열 상수화.
- **배럴(`index.ts`) 규약**: 디렉터리 내 모듈은 `index.ts`로만 집계한다. 일반 파일에서 타 모듈 심볼을 `export { X } from '...'` 형태로 패스스루 재수출하지 않는다 (`RULES.md#barrels`).
- **직렬화 Byte-Identity (`omit-when-*`)**: 신규 필드가 비어 있거나 기본값이면 직렬화 키를 생략(`omit-when-empty` / `omit-when-undefined`)해 기존 CTS/DTP 문서의 JSON·렌더·PDF 출력이 **단 1바이트도 변하지 않게** 유지한다.
- **UI 소유권 (`RULES.md#ui`, `#select`)**: 모든 shadcn/ui 프리미티브는 `packages/ui` (`@publix/ui`)에만 추가하고, `SelectValue`는 반드시 `items` prop 또는 children 함수로 라벨을 표시한다.
- **단위·z-index (`RULES.md#units`, `#z-index`)**: Q/H(`× 0.25 mm`), Em(`× fontSize`), U(`× fontSize / 32`), pt↔Q(`1.411`). z-index는 `0 ~ Z_INDEX_MAX_LAYOUT(90000)`.
- **패키지 변경 승인 및 검증**: `packages/layout-element/` 수정은 사용자 승인 후 착수하며, 각 Phase 완료 시 대상 패키지 및 소비 패키지에서 `pnpm tsc --noEmit` + 관련 `pnpm vitest run`을 실행해 0 에러를 확인한다. (`git commit`은 사용자 명시 요청 시에만 실행)

### 0.3 Undo / Redo · 오버랩 · PDF-Gen 불변식
1. **Undo / Redo 단일 스냅샷 배선**:
   - `packages/layout-editor/src/hooks/use-editor-history.ts`의 `EditorSnapshot`은 `pageData: DocumentData` 전체를 저장하고 `pageDataEqual()`로 변경을 감지한다.
   - 따라서 모든 영속 데이터(목차 스타일·인스턴스)는 React 로컬 `useState`가 아니라 **`DocumentData` 내부**에 저장해야 한다.
   - 복합 작업(예: 목차 생성·갱신)은 **반드시 1회의 `EditManager` 커밋 = 1회의 Undo 스냅샷**으로 원자적 실행한다.
2. **오버랩(텍스트 회피) 정합성**:
   - 목차 프레임은 표준 `TextFrameData`/`StoryData`를 사용하므로 기존 오버랩·스레딩·마스터 규칙을 그대로 따른다.

---

## 1. 자동 목차 (TOC — Table of Contents)

### WU-TOC-1: 데이터 모델 및 정규화
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/toc.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/thread.type.ts` (`StoryData.role?: 'body' | 'toc'`)
- **정확한 타입 정의:**
  ```typescript
  export type TocPageNumberPosition = 'after' | 'before' | 'none';

  export type TocEntryMapping = {
    /** 수집 대상 문단 스타일 이름 */
    sourceStyleName: string;
    /** 목차 계층 레벨 (1..9) */
    level: number;
    /** 생성된 목차 항목에 적용할 문단 스타일 이름 */
    entryStyleName?: string;
    /** 페이지 번호 위치. 기본 'after' */
    pageNumberPosition?: TocPageNumberPosition;
    /** 페이지 번호 문자 스타일 이름 */
    pageNumberStyleName?: string;
    /** 항목과 번호 사이 구분 문자열. 기본 '\t' */
    betweenEntryAndNumber?: string;
    /** 구분 문자열에 적용할 문자 스타일 이름 */
    betweenStyleName?: string;
    /** 동일 레벨 내 가나다/알파벳 정렬 여부 */
    sortAlphabetically?: boolean;
  };

  export type TocStyleDefinition = {
    id: string;
    name: string;
    title: string;
    titleStyleName?: string;
    entries: TocEntryMapping[];
    replaceExisting?: boolean;
    includeHidden?: boolean;
    includeListNumbering?: boolean;
    createPdfBookmarks?: boolean;
  };

  export type TocInstanceData = {
    id: string;
    tocStyleId: string;
    storyId: string;
    sourceHash: string;
  };
  ```

### WU-TOC-2: 순수 목차 수집·생성·갱신 엔진 (`toc-engine.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/engine/toc-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **구현 상세:**
  1. `collectTocEntries(doc, tocStyle, documentEngine?)`:
     - `doc.pages`를 페이지 인덱스 순으로 순회. 각 페이지 내 프레임은 읽기 순서(y/x 또는 `children` 순서; 스레드 스토리는 head 프레임 방문 시 스토리 전체를 1회만 순회하고, 각 문단 블록이 실제 배치된 페이지 인덱스를 `TextFrameEngine` 라인 위치에서 추출).
     - `frame.visible === false`는 `tocStyle.includeHidden === true`일 때만 포함.
     - 문단 블록의 유효 `styleName` (`ParagraphBlockStyle.styleName ?? TextFrameData.styleName ?? PageData.styleName ?? DocumentData.styleName`)이 `tocStyle.entries`에 매핑되어 있으면 엔트리 수집.
     - `includeListNumbering !== false`면 `list-numbering.ts`로 산출된 목록 번호를 항목 텍스트 앞에 결합.
     - 동일 레벨에서 `sortAlphabetically === true`인 연속 블록은 `Intl.Collator('ko-KR')`로 정렬.
  2. `buildTocStoryPayload(doc, tocStyle, documentEngine?)`:
     - `title` 문단(`titleStyleName`) + 각 엔트리의 `(string | TextInlineData)[]` 및 `ParagraphBlockStyle[]` 생성.
      - `sourceHash` 계산(엔트리 텍스트 + 페이지 번호 + 스타일 매핑 기반 결정론적 해시).
  3. `generateOrUpdateToc(doc, tocStyleId, targetStoryOrFrameId?, documentEngine?)`:
     - `replaceExisting === true`이고 `doc.tocInstances`에 동일 `tocStyleId` 인스턴스가 있으면 해당 `StoryData.content`/`paragraphs`를 제자리 교체.
     - 없으면 새 `StoryData` (`role: 'toc'`)를 반환해 Place Gun 또는 지정 프레임에 배치.
- **검증:** `packages/layout-element/src/engine/toc-engine.test.ts` (스레드 중간 페이지 제목 페이지 번호 정확도, `before`/`after`/`none`, `betweenEntryAndNumber: '\t'`, 가나다 정렬, `isTocOutOfDate`).

### WU-TOC-3: 목차 UI · Preflight · PDF 북마크 · Agent Ops
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`generateToc`, `updateToc`, `upsertTocStyle`, `deleteTocStyle`)
  - [NEW] `packages/layout-editor/src/components/dialog/toc-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/toc-style-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/toc-out-of-date.rule.ts`
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`toc.generate`, `toc.update`, `toc.setStyle`)
  - [MODIFY] `apps/pdf-gen/src/document-pdf/render-pdf.ts` (`tocInstances` + `createPdfBookmarks` 활성 시 `pdf-lib` PDF Outlines/Bookmarks 계층 트리 기록).
- **Undo/Redo 검증:** 목차 생성·제자리 갱신 모두 1 Undo 스냅샷으로 원자 복원.

---

## 2. 단계별 완료 검증 체크리스트

각 Phase 종료 시 그린필드 에이전트는 아래 명령을 **직접 실행**하고 모든 항목이 0 에러로 통과함을 확인한 뒤 다음 Phase로 넘어간다.

1. **엔진 순수성 검증**: `packages/layout-element/src/engine/` 내 신규 파일에 `window`, `document`, `HTMLElement` 참조가 0건인지 확인.
2. **타입 체크**:
   - `packages/layout-element`: `pnpm tsc --noEmit`
   - `packages/dto`: `pnpm tsc --noEmit`
   - `packages/layout-editor`: `pnpm tsc --noEmit`
   - `apps/pdf-gen`: `pnpm tsc --noEmit`
   - `apps/cts/layout`: `pnpm tsc --noEmit`
3. **단위·통합 테스트**:
   - 각 WU에 명시된 신규 테스트 파일 전부 존재 및 `pnpm vitest run {path}` PASS
   - 기존 전체 테스트 `pnpm vitest run` 회귀 0건 확인.
4. **Byte-Identity 검증**: 목차 기능을 전혀 사용하지 않은 기존 CTS 문서 fixture의 `JSON.stringify(normalizeDocumentData(doc))` 및 `extractPostData` 결과가 변경 전과 1바이트도 다르지 않음을 테스트로 고정.

---

## Part II. 장문 기능 에이전트 보상 역연산(op) 구현 계획

> **원본:** `docs/LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md` (2026-12-08)
> **성격:** 장문 op의 op 표현 가능 역연산 구현 계획. 각주/미주·상호참조·색인 역연산은 안정화에 따라 제거되었다.
> **원문 보존:** 아래는 원문에서 각주/미주·상호참조·색인 내용을 제거한 나머지 전체다.

# 장문 기능 에이전트 보상 역연산(op) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 장문(목차) op의 **op 표현 가능 역연산** — 에이전트가 `ApplyResult.inverseOps`를 그대로 배치 재제출하여 op 수준으로 되돌릴 수 있게 한다
> **대상 패키지:** `packages/layout-element`(EditManager), `packages/dto`(op 스키마·tool-catalog), `packages/layout-editor`(editor-commands·테스트)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) · [`packages/dto/src/agent/layout-op.response.ts`](../packages/dto/src/agent/layout-op.response.ts) · [`RULES.md`](../RULES.md)
> **상태:** 2026-12-08 검증 시 확인된 제3 한계(장문 명령 역연산 미표현)의 해소 계획

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **D-17 계약 불변**: `ApplyResult.inverseOps` 복원의 **정식 경로는 여전히 클라이언트 히스토리 롤백**이다. 이 계획은 역연산이 "기록 전용"에서 **실행 가능**이 되게 할 뿐, 스냅샷 undo(`use-editor-history.ts`, `historyId` 소유권 판정)를 대체하지 않는다. `layout-op.response.ts`의 `inverseOps` 주석을 "audit/trace only" → "executable compensation batch (agent may re-submit); client history rollback remains authoritative (D-17)"로 갱신한다.
2. **근사 구현 금지**: "삭제는 prune에 맡긴다"는 식의 우회 금지. 각 remove op는 **레지스트리를 같은 커밋(1 Undo 스냅샷)에서 제거**한다. `EditManager._commitDocumentMutation` 순수 변이 패턴을 그대로 따른다.
3. **중복 구현 금지**: 기존 EditManager 메서드를 재사용한다. 새 순회를 작성 금지.
4. **RULES.md 준수**: type-first·arrow-first, `exactOptionalPropertyTypes` 조건부 스프레드, `"any"` 금지, `createLogger` 사용, 배럴 규약(새 op는 `layout-op.schema.ts`에만 정의하고 배럴/카탈로그로 노출).
5. **검증 명령** (각 단계 종료 시 수행, 0 에러 확인):
   - `packages/dto`: `pnpm tsc --noEmit` + `pnpm vitest run`
   - `packages/layout-element`: `pnpm tsc --noEmit` + `pnpm vitest run` + `pnpm build` (dist 재빌드 — **사전 승인 필요**, 승인 없으면 layout-editor/pdf-gen 검증은 미완료로 보고)
   - `packages/layout-editor`: `pnpm tsc --noEmit` + `pnpm vitest run`
6. **커밋 금지**: 사용자 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- `packages/layout-editor/src/lib/editor-commands.ts` — 장문 op의 execute 브랜치(행 2899~3054)는 전부 `warnings.push("... inverse is not expressible as ops; client history owns rollback")`만 수행. `inverseOps` 배열(행 1981)은 `frame.move` 등에서만 채워지며 `ApplyResult.inverseOps`로 반환된다(역적용 순서: `unshift` — 배열[0]이 가장 먼저 되돌릴 op).
- `packages/dto/src/agent/layout-op.response.ts` — `ApplyResult = { revision, historyId, appliedOps, inverseOps, warnings, createdIds, deletedIds }`.
- **EditManager에 이미 존재**(`src/edit/edit-manager.ts`): `deleteTocStyle(id)`.
- `layout-op.schema.ts` 행 964: `DESTRUCTIVE_OPS = ["frame.delete", "press", "copy", "requestSave"]`. 제거 계열 신규 op는 여기에 추가해 인간 승인(D-8)을 유지한다.
- `tool-catalog.test.ts` 행 13: `expect(EDITOR_TOOL_SPECS).toHaveLength(53)` — 신규 op 추가 시 갱신.
- `layoutOpTargetIds`(layout-op.schema.ts) — 신규 remove op는 대상 프레임이 없으므로 `[]`.

---

## 2. 역연산 표현 가능성 매트릭스 (이 계획의 산출 범위)

| 원 op | 역연산 | 실행 주체 | 비고 |
|---|---|---|---|
| `toc.setStyle` | `toc.setStyle(이전 정의)` 또는 **`toc.deleteStyle`** (신규) | `upsertTocStyle`/`deleteTocStyle` (기존) | 이전 정의 존재 여부로 분기 |
| `toc.generate` / `toc.update` | 역연산 **미표현 (유지)** | — | 다중 엔티티(스토리+인스턴스+자동 프레임). 클라이언트 히스토리 롤백 경고 유지 |

역연산이 필요한 원 op가 **동일 배치 내 여러 개**면 `unshift` 규칙(적용 역순)이 자연히 처리한다.

---

## 3. WU-1 — DTO 신규 op (`packages/dto`)

**파일:**
- [MODIFY] `packages/dto/src/agent/layout-op.schema.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.ts`
- [MODIFY] `packages/dto/src/agent/layout-op.response.ts` (`inverseOps` 주석 갱신)
- [MODIFY] `packages/dto/src/agent/layout-op.schema.test.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.test.ts`

### 3.1 스키마 정의 (정확 코드)

```ts
export const TocDeleteStyleOpSchema = z.object({
  op: z.literal("toc.deleteStyle"),
  tocStyleId: z.string().min(1),
});
```

- `LayoutOpSchema` discriminatedUnion에 1개 추가. `layoutOpTargetIds`: 전부 `[]`.
- **Params 스키마**(`tool-catalog.ts`): `export const TocDeleteStyleParamsSchema = TocDeleteStyleOpSchema.omit({ op: true });` … 1개 동일 패턴.
- **EDITOR_TOOL_SPECS** 추가(이름/게이트):

| tool name | op | paramsSchema | featureGate |
|---|---|---|---|
| `layout.toc.deleteStyle` | `toc.deleteStyle` | TocDeleteStyleParamsSchema | toc |

- **DESTRUCTIVE_OPS**: `"toc.deleteStyle"` 추가(`frame.delete` 선례 — 콘텐츠 파괴 = D-8 인간 승인).
- **타입 내보내기**: 각 스키마에 `z.infer` 타입 + JSDoc 1행(기존 형식 `/** Parsed \`toc.deleteStyle\` op. */`).
- `layout-op.response.ts` `inverseOps` 주석 갱신(§0.1).

### 3.2 검증

- `layout-op.schema.test.ts`: 각 신규 op의 parse 성공 + id 공백/누락 실패.
- `tool-catalog.test.ts`: 카운트 `53 → 54`(신규 1), 고유 이름 검증, `featureGate` 검증(스펙의 featureGate가 EditorFeatureFlag 유니언에 존재).

---

## 4. WU-2 — editor-commands 역연산 배선 (`packages/layout-editor`)

**파일:**
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.ts`
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`

### 4.1 Preflight(검증) 분기

신규 op 1개의 `PlannedOp` 유니언 추가:

```ts
| { kind: "tocDeleteStyle"; op: TocDeleteStyleOp }
```

preflight 스위치에 추가 — **대상 존재 검증**:

- `tocDeleteStyle`: `(doc.tocStyles ?? [])`.

### 4.2 Execute 분기 (정확 코드)

기존 장문 브랜치의 warning 제거와 병행한다. **캡처 규칙**: execute에서 문서 직접 읽기는 `readElementDataSafe`/`readPageDataFlushed(deps.element)` 사용(배치 시작 직후 상태).

```ts
case "tocDeleteStyle": {
  const ok = deps.manager.deleteTocStyle(item.op.tocStyleId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown TOC style: ${item.op.tocStyleId}`); break; }
  break;
}
```

`deleteTocStyle` 등의 반환값은 `boolean` — 현재 몇몇 기존 메서드가 `boolean`을 반환하므로 그대로 사용. `void` 반환인 경우(확인 후) 구현에서 boolean을 반환하도록 EditManager 서명을 통일한다(계획이 요구하는 규약: 삭제 계열은 모두 `boolean`).

### 4.3 toc.setStyle 역연산 (이전값 캡처)

execute에서 **적용 직전** 문서를 읽어 이전 정의를 구성한다:

- `tocSetStyle`: prev = `docs.tocStyles.find(s => s.id === op.id)` → 존재하면 `inverseOps.unshift({ op: "toc.setStyle", ...prev })`(prev 객체에 `deleteTocStyle`의 delete 경로는 필요 없음 — setStyle이 존재하지 않으면 생성이므로 prev 존재 시 setStyle-prev로 충분), **prev 부재 시** `inverseOps.unshift({ op: "toc.deleteStyle", tocStyleId: item.op.id })`.
- `tocDeleteStyle`/각 remove 원 op의 역연산: 원 op가 새 op이므로 여기서는 배선 불필요(에이전트는 `createdIds` 없이 id를 알고 재제출 가능 — insert의 inverse로 충분).
- **유지되는 경고**(기존 그대로): `tocGenerate`, `tocUpdate` — "inverse is not expressible as ops; client history owns rollback".

### 4.4 검증

- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`:
  1. **toc.setStyle 신규 → toc.deleteStyle 역연산**.
  2. **DESTRUCTIVE_OPS 승인 흐름**: agent 모드에서 `toc.deleteStyle`가 D-8 승인 요구 — 기존 destructive 테스트 패턴 참조(`layout-session-policy.test.ts` 또는 destructive 관련 기존 케이스).
- 기존 테스트 수정: "inverse is not expressible" 경고를 단언한 케이스가 있다면 expressible로 갱신(경고 제거분).

---

## 5. 완료 체크리스트 (전 단계 통과 시에만 완료 선언)

1. [ ] `packages/dto`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(카운트 갱신 포함)
2. [ ] `packages/layout-element`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과, `long-doc-remove.test.ts` 신규 PASS — **dist 재빌드는 승인 후**
3. [ ] `packages/layout-editor`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(editor-commands 신규 케이스 PASS)
4. [ ] `apps/pdf-gen`·`apps/cts/layout`: `pnpm tsc --noEmit` 0 에러(dist 재빌드 후)
5. [ ] byte-identity: 피처 미사용 문서에서 신규 op가 아무 키도 추가하지 않음 — 기존 `long-doc-byte-identity.test.ts` 통과 유지
6. [ ] `ApplyResult.inverseOps` 문서 주석 갱신 완료
7. [ ] 커밋: 사용자 명시 요청 시에만, Conventional Commits(`feat(long-doc): add agent compensating inverse ops`)

## 6. 금지 사항

- `toc.generate`/`toc.update`를 억지로 op-역연산화 금지(다중 엔티티 — 클라이언트 히스토리 경고 유지).
- 역연산 배치 적용 시 새 스냅샷 push를 억제하거나 히스토리를 조작하는 금지(D-17 계약) — 보상 배치도 정상 커밋(1 스냅샷)이다. 라벨은 `AI: Undo (compensation)` 권장(`applyLayoutOps`의 `intent` 인자로 에이전트가 넘기므로, `applyOpsFromInverse` 헬퍼를 둘 필요 없음 — 클라이언트가 intent를 직접 넘긴다).
- EditManager에 `EditManagerEventType` 변화 없음(신규 이벤트 없음) — `_commitDocumentMutation` 재사용.
