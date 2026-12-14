# 장문 문서 출판 기능 통합 구현 계획 및 완료·검증 보고서

> **문서 성격:** 구현 계획 + 완료/검증 보고 통합본
> **통합 작성일:** 2026-12-12 (Asia/Seoul) · 각주/미주 정리 반영 2026-12-14
> **원본 문서:** 2개
> **구현 순서:** Part I → Part II
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`, `apps/cts/layout`
> **용도:** 구현 이력 보존, 완료/검증 보고, 독립 검증 에이전트의 재검증 기준점 제공

---

## 0. 통합 문서 개요

### 0.1 정리 내역 (2026-12-14)

각주/미주(Footnotes/Endnotes) 기능은 구현·검증이 완료되어 안정화되었다. 이에 따라 각주/미주 전용 구현 계획 문서 8개와 본 보고서의 각주/미주 Part(Part III~X)·부록(Appendix A~E)을 제거했다. 남은 범위는 **상호 참조(Cross-Reference)·자동 목차(TOC)·색인(Index)** 로, 아직 실증(검증)이 필요한 기능이다.

| 구간 | 내용 |
|---|---|
| Part I | 장문 기반 기능(목차·색인·상호 참조) 구현 계획 — 각주/미주 Phase 제거 |
| Part II | 장문 op의 에이전트 보상 역연산 구현 계획 — 각주/미주 역연산 제거 |

### 0.2 원문 보존 원칙

- 각 Part의 본문은 원본 문서의 문장·표·코드 블록을 그대로 옮긴다.
- 원문의 상대 링크는 원문 위치 기준이며, 저장소 루트를 기준으로 읽는다.

### 0.3 추가 구현 내역 (2026-12-14)

상호 참조 편집 가이드(비인쇄 하이라이트)와 라인 재사용 캐시의 마커 유실 근본 원인 수정이 추가로 구현·검증되었다. 두 변경 모두 §0.1에서 "실증 필요"로 남겨둔 상호 참조 범위의 실증 구현이며, 인쇄/PDF 출력은 1바이트도 변경하지 않는다.

#### 0.3.1 상호 참조 편집 가이드 (비인쇄 하이라이트)

**목적:** 상호 참조 필드가 본문에서 일반 텍스트와 구분되지 않는 문제를 해소한다. 인디자인(InDesign) 편집 UX와 동일하게 편집 화면(`visibleGuide === true`)에서만 배경 틴트 + 점선 밑줄로 상호 참조 런을 표시하고, 인쇄/PDF 출력에는 노출하지 않는다.

**동작:**

- `TextInlineData.crossReferenceId` 런을 스팬 가이드로 표시 — 동적 변수(`variableRects`)와 동일 계열이며, 색인 마커(`^`)·텍스트 앵커(`⚓`)의 0폭 마커와 구분된다.
- 색상: 앰버(`CROSS_REFERENCE_GUIDE_*`) — 변수(인디고)·색인(파랑)·앵커(초록)와 구분.
- `visibleGuide === true`일 때만 표시 (인덱스 마커·텍스트 앵커와 동일 게이트).
- `paragraph-print.ts` 미수정 → `PrintPostData`에 `crossReferenceRects` 미포함 (byte-identity 유지).

**파일:**

| 파일 | 변경 |
|---|---|
| `packages/layout-element/src/types/layout/text/text-line.type.ts` | `TextCrossReferenceRect` 타입 + `TextPartData.crossReferenceRects` 필드 |
| `packages/layout-element/src/constants/defaults.ts` | `CROSS_REFERENCE_GUIDE_BG_COLOR` / `CROSS_REFERENCE_GUIDE_BORDER_COLOR` |
| `packages/layout-element/src/engine/text-frame-engine.ts` | `_computeVariableRects()` / `_clearAllVariableRects()`에서 상호 참조 스팬 rect 산출·정리 |
| `packages/layout-element/src/components/layout/column.element.ts` | DOM 가이드 렌더 (`_syncSpanGuideRects` 공용화) |
| `packages/layout-element/src/engine/paragraph-canvas.ts` | `DrawCommand` 종류 + `drawList.crossReferences` + `lineEquals`/`LineSpan`/라인 재사용 반영 |
| `packages/layout-element/src/components/layout/canvas.element.ts` | `_paintSpanGuide` 공용 페인트 (변수·상호 참조) |

**검증:** `packages/layout-element/src/engine/cross-reference-guide.test.ts` — rect 산출·라인 재사용 보존·인쇄 미노출·초기화.

#### 0.3.2 라인 재사용 캐시 마커 유실 근본 원인 수정

**근본 원인:** 레이아웃/프리픽스 캐시 키(`textContentSegs` / `computePrefixHashKey`)가 인라인 원자 토큰 필드(`variable`·`footnoteId`·`endnoteId`·`crossReferenceId`·`indexMarkerIds`·`textAnchorId`)를 직렬화에 포함하지 않았다. 색인 마커 → 텍스트 앵커로 종류만 변경하면(동일 `\uFFFC` 센티널 content) 해시가 동일 → 레이아웃 캐시 히트 → `_refreshInlineStylesOnly`가 공유 `_columnContents`를 제자리 변이 → 이전 drawList의 `lineSpans[].lineData`(live 참조)가 오염 → `lineEquals`가 구/신 마커를 구분하지 못한다.

**수정:**

| 파일 | 변경 |
|---|---|
| `packages/layout-element/src/engine/paragraph-hash.ts` | `pushAtomicTokenSeg` 추가 — 원자 토큰 필드를 조건부 해시 포함(필드 존재 시에만, byte-identity 유지) |
| `packages/layout-element/src/engine/paragraph-canvas.ts` | 마커 1급 추적 — `LineSpan.markerStart`/`markerEnd`, `lineEquals`의 `markerRects` 비교, 재사용 복사 |

**검증:** `packages/layout-element/src/engine/paragraph-canvas-marker-reuse.test.ts` — 재사용 보존 + 종류 변경(index→anchor) 시 재사용 무효화.

---

## Part I. 장문 문서 기반 기능 구현 계획

> **원본:** `docs/LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md` (2026-12-07)
> **성격:** 자동 목차(TOC)·색인(Index)·상호 참조(Cross-Reference) 기반 구현 계획. 각주/미주 Phase는 안정화에 따라 제거되었다.
> **원문 보존:** 아래는 원문에서 각주/미주 내용을 제거한 나머지 전체다.

# 긴 문서 출판 기능 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-07  
> **대상 기능:** 자동 목차(TOC) · 색인(Index) · 상호 참조(Cross-Reference)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`  
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §5.1 · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md)  
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign 표준**을 최우선 기준으로 따른다. 구현 중 의문점이 발생하면 임의로 추측하거나 축약하지 말고 반드시 InDesign의 실제 동작을 기준으로 결정한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

그린필드 상태의 구현 에이전트는 작업 착수 전 아래 수칙을 **예외 없이** 숙지하고 준수해야 한다.

### 0.1 품질 및 설계 수칙
1. **근사 구현(Approximation) 절대 금지**:
   - 정규식 문자열 치환으로 목차/상호참조를 대충 조립하거나, 프레임 첫 페이지 번호로 스레드 내부 제목의 페이지 번호를 대체하는 등 **실제 조판 수학·동적 계산을 생략한 근사 구현을 금지**한다.
2. **최소 수정 덮어쓰기(Patch-over / Workaround) 금지**:
   - 기존 코드의 구조적 한계를 피하기 위해 임시 플래그, 예외 분기, 하드코딩을 덧붙여 덮어쓰지 않는다. 책임이 맞지 않으면 기존 코드를 정직하게 리팩터링한 뒤 기능을 얹는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)**:
   - 번호 변환(로마/알파벳): `packages/layout-element/src/engine/list-numbering.ts`의 `ROMAN_PAIRS`, `toBijectiveAlpha` 로직을 공통 모듈(`number-formatting.ts`)로 추출해 재사용한다.
   - 인라인 런 조작: `packages/layout-element/src/edit/run-map.ts`의 `inlineToPlain`, `plainToInline`, `runMapFromContent`, `mergeAdjacentSameStyle`을 그대로 사용한다.
   - 스타일 해석: `packages/layout-element/src/engine/style-resolver.ts`를 사용한다.
   - 오버랩 판정: `packages/layout-element/src/engine/paragraph-overlap.ts`의 `computeFreeRegions`를 사용한다.
   - 페이지 번호/섹션 해석: `resolvePageEffectiveNumbers()`, `resolvePageEffectiveSections()` (`page-engine.ts` / `master-resolver.ts`)를 사용한다.
4. **리팩터링 수칙**:
   - `text-frame-engine.ts`나 `edit-manager.ts`에 거대한 로직을 직접 추가하지 않는다. 순수 계산/레이아웃 로직은 반드시 독립 모듈(`toc-engine.ts`, `index-engine.ts`, `cross-ref-engine.ts`, `document-cleanup.ts`)로 분리하고 클래스는 위임만 수행한다.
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
   - 따라서 모든 영속 데이터(목차 스타일·인스턴스, 색인 토픽·마커·옵션, 상호참조·형식·텍스트 앵커)는 React 로컬 `useState`가 아니라 **`DocumentData` 내부**에 저장해야 한다.
   - 복합 작업(예: 본문 마커 삭제 + 고아 엔트리 제거, 목차/색인 생성·갱신, 전체 상호참조 일괄 갱신)은 **반드시 1회의 `EditManager` 커밋 = 1회의 Undo 스냅샷**으로 원자적 실행한다.
2. **오버랩(텍스트 회피) 정합성**:
   - 목차·색인 프레임은 표준 `TextFrameData`/`StoryData`를 사용하므로 기존 오버랩·스레딩·마스터 규칙을 그대로 따른다.

---

## 1. Phase 0 — 공통 기반 인프라 (선행 필수)

> **목표:** 3대 기능이 공유하는 인라인 원자 토큰(`RunMap`), 0폭 센티넬, 원자적 고아 정리, 피처 게이팅을 한 번에 정직하게 구축한다.

### WU-0.1: 공통 숫자 포맷터 추출 (`number-formatting.ts`)
- **목적:** `list-numbering.ts`에 있는 로마 숫자·알파벳 변환 로직을 중복 구현 없이 공통 모듈로 추출해 재사용한다.
- **파일:**
  - [NEW] `packages/layout-element/src/engine/number-formatting.ts`
  - [MODIFY] `packages/layout-element/src/engine/list-numbering.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **구현 상세:**
  - `toRoman(n: number, upper: boolean): string`
  - `toBijectiveAlpha(n: number, upper: boolean): string`
  - `toKoreanHangul(n: number): string` (`가, 나, 다, ..., 하, 거, 너, ...` — InDesign 한글 자모/음절 순환 표준)
- **검증:** `packages/layout-element/src/engine/number-formatting.test.ts` (`n = 1, 6, 7, 13, 27, 1999` 등 경계값 검증) + 기존 `list-numbering.test.ts` 통과.

### WU-0.2: `TextInlineData` & `RunMap` 통합 인라인 마커/필드 확장
- **목적:** 본문 텍스트 흐름 내에 상호참조/색인마커/텍스트앵커를 원자적 런으로 삽입·편집·직렬화한다.
- **파일:**
  - [MODIFY] `packages/layout-element/src/constants/defaults.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/text/text-inline.type.ts`
  - [MODIFY] `packages/layout-element/src/edit/run-map.ts`
  - [MODIFY] `packages/layout-element/src/engine/text-frame-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/paragraph-print.ts`
  - [MODIFY] `packages/layout-element/src/edit/find-replace.ts`
- **타입 정의 (`text-inline.type.ts`):**
  ```typescript
  export type TextInlineData = {
    content: string;
    characterStyleName?: string;
    textInlineStyle?: TextInlineStyle;
    variable?: TextVariableKind;
    /** 상호 참조 필드 ID (`DocumentData.crossReferences[].id`). omit-when-undefined */
    crossReferenceId?: string;
    /** 색인 마커 ID 목록 (`DocumentData.indexMarkers[].id`). omit-when-empty */
    indexMarkerIds?: string[];
    /** 텍스트 앵커 ID (`DocumentData.textAnchors[].id`). omit-when-undefined */
    textAnchorId?: string;
  };
  ```
- **구현 상세:**
  1. `defaults.ts`에 `export const INLINE_MARKER_SENTINEL = '\uFFFC';` 추가.
  2. `run-map.ts`:
     - `RunEntry`에 위 3개 옵셔널 필드 추가.
     - `isAtomicTokenRun(entry: RunEntry): boolean` 헬퍼 작성: `variable !== undefined || crossReferenceId !== undefined || (indexMarkerIds !== undefined && indexMarkerIds.length > 0) || textAnchorId !== undefined`.
     - `mergeAdjacentSameStyle()`: 양쪽 중 하나라도 `isAtomicTokenRun`이 `true`면 절대 병합하지 않는다.
     - `plainToInline()` / `inlineToPlain()` / `runMapFromContent()`: 위 3개 필드를 무손실 왕복 직렬화(`omit-when-undefined` / `omit-when-empty`).
     - `deleteRangeFromRunMap()` / `spliceRunMap()`: 삭제 범위 `[delStart, delEnd)`가 원자 토큰 `[entry.start, entry.end)`와 1글자라도 겹치면 해당 원자 토큰 전체를 삭제하고, 삭제된 `RunEntry[]` 목록을 반환하는 `spliceRunMapWithRemovedTokens()`를 추가한다.
  3. **0폭 센티넬 처리 (`text-frame-engine.ts`, `paragraph-print.ts`)**:
     - `indexMarkerIds` 또는 `textAnchorId`만 가진 런(`content === '\uFFFC'`)은 조판 시 `charWidth = 0 mm`로 처리하여 줄바꿈·자간·행간에 0의 영향만 준다.
     - `paragraph-print.ts`: `\uFFFC` 문자는 `PrintPostDataChar`에 포함하지 않는다(비인쇄).
     - `visibleGuide === true`일 때 DOM 캔버스 오버레이에서 색인 마커(`^`) / 텍스트 앵커(`⚓` 또는 세로 틸드) 인디케이터를 `TextVariableRect`와 유사한 `markerRects`로 그린다.
  4. **찾기/바꾸기 (`find-replace.ts`)**:
     - `\uFFFC` 0폭 마커가 문자열 매칭을 방해하지 않도록 매칭 전 평문 매핑에서 0폭 마커 오프셋 테이블을 유지한다.
- **검증:** `packages/layout-element/src/edit/run-map-tokens.test.ts` (병합 차단, 원자 삭제, `omit-when-*` 직렬화 byte-identity, `\uFFFC` 0폭 조판·PDF 비출력 검증).

### WU-0.3: 고아 레지스트리 원자적 정리 및 Undo 배선 (`document-cleanup.ts`)
- **목적:** 본문에서 마커/참조 토큰이 삭제(Backspace, Delete, Cut, 프레임 삭제, 페이지 삭제)될 때 `DocumentData`의 고아 엔트리를 같은 커밋에서 정리하고 Undo로 완벽 복원한다.
- **파일:**
  - [NEW] `packages/layout-element/src/engine/document-cleanup.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
  - [MODIFY] `packages/layout-element/src/edit/text-edit-controller.ts`
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts`
- **구현 상세:**
  - `collectReferencedInlineIds(doc: DocumentData): { indexMarkerIds: Set<string>; textAnchorIds: Set<string>; crossReferenceIds: Set<string> }`
  - `pruneOrphanedLongDocEntries(doc: DocumentData): DocumentData`:
    - `indexMarkers`: 본문에서 참조되지 않는 항목 제거.
    - `textAnchors`: 본문에서 참조되지 않는 항목 제거 (**단, 이를 가리키던 `crossReferences`는 삭제하지 않고 유지**하여 InDesign 표준대로 `unresolved` 상태가 되게 한다).
    - `crossReferences`: 본문에서 `crossReferenceId` 토큰이 지워진 항목만 제거.
    - 모든 배열이 비면 `undefined`로 정리(`omit-when-empty`).
  - `EditManager`는 텍스트 삭제/프레임 삭제/페이지 삭제 커밋 시 `pruneOrphanedLongDocEntries()`를 호출해 **1 커밋 = 1 Undo 스냅샷**에 포함시킨다.
- **검증:** `packages/layout-element/src/engine/document-cleanup.test.ts`.

### WU-0.4: 피처 게이팅 및 패널 레지스트리 (`@publix/layout-editor`)
- **파일:**
  - [MODIFY] `packages/layout-editor/src/components/features/features.ts`
  - [MODIFY] `packages/layout-editor/src/components/panel/panel-registry.ts`
- **구현 상세:**
  - `LayoutEditorFeatures`에 `toc?: boolean`, `index?: boolean`, `crossReferences?: boolean` 추가.
  - `NEWSPAPER_PROFILE`: 3개 모두 `false`. `DTP_PROFILE` / `DEFAULT_FEATURES`: 3개 모두 `true`.
  - `BUILTIN_PANELS`에 `'index'`(색인), `'cross-references'`(상호 참조) 등록 추가(게이트 OFF 시 `EditorSidebar`에서 조건부 렌더링으로 제외).
- **검증:** `features.test.ts`, `panel-registry.test.ts` 업데이트 및 통과.

---

## 2. Phase 1 — 상호 참조 (Cross-Reference)

> **선행 구현 이유:** 상호 참조의 **텍스트 앵커(`TextAnchorData`)**와 **단락 대상 조회** 인프라를 먼저 완성하면, Phase 2(자동 목차)의 `createTextAnchors` 및 PDF 링크/북마크가 중복 없이 이를 그대로 재사용할 수 있다.

### WU-XREF-1: 데이터 모델 및 정규화
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/cross-reference.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
- **정확한 타입 정의:**
  ```typescript
  export type TextAnchorData = {
    id: string;
    name: string;
  };

  export type CrossReferenceBuildingBlock =
    | { type: 'text'; value: string; characterStyleName?: string }
    | { type: 'fullPara'; characterStyleName?: string }
    | { type: 'paraText'; characterStyleName?: string }
    | { type: 'paraNum'; characterStyleName?: string }
    | { type: 'pageNum'; characterStyleName?: string }
    | { type: 'sectionName'; characterStyleName?: string }
    | { type: 'partialPara'; delimiter: string; includeDelimiter?: boolean; characterStyleName?: string };

  export type CrossReferenceFormatData = {
    id: string;
    name: string;
    buildingBlocks: CrossReferenceBuildingBlock[];
  };

  export type CrossReferenceDestinationType = 'paragraph' | 'textAnchor';

  export type CrossReferenceData = {
    id: string;
    destinationType: CrossReferenceDestinationType;
    /** destinationType === 'paragraph' 일 때 대상 프레임 또는 스토리 ID */
    targetFrameId?: string;
    targetStoryId?: string;
    /** 대상 스토리/프레임 내 0-기반 문단 블록 인덱스 */
    targetParagraphIndex?: number;
    /** destinationType === 'textAnchor' 일 때 대상 TextAnchorData.id */
    targetAnchorId?: string;
    /** 적용된 CrossReferenceFormatData.id */
    formatId: string;
    /** 전체 상호 참조 필드에 적용할 문자 스타일. omit-when-undefined */
    characterStyleName?: string;
    /** 마지막 갱신 시 산출된 평문 문자열 (outOfDate 판별 기준) */
    lastResolvedText: string;
    /** 마지막 갱신 시 산출된 대상 페이지 번호 */
    lastResolvedPage?: string;
  };
  ```
- **`DocumentData` 추가 필드 (`omit-when-empty`):**
  - `textAnchors?: TextAnchorData[]`
  - `crossReferenceFormats?: CrossReferenceFormatData[]`
  - `crossReferences?: CrossReferenceData[]`
- **기본 내장 형식 프리셋 상수 (`DEFAULT_CROSS_REF_FORMATS`):**
  1. `"전체 단락 및 페이지 번호"` (`<fullPara /> (<pageNum />쪽)`)
  2. `"전체 단락"` (`<fullPara />`)
  3. `"단락 텍스트 및 페이지 번호"` (`"<paraText />" (<pageNum />쪽)`)
  4. `"단락 텍스트"` (`<paraText />`)
  5. `"단락 번호"` (`<paraNum />`)
  6. `"페이지 번호"` (`<pageNum />쪽`)

### WU-XREF-2: 순수 상호 참조 평가·갱신 엔진 (`cross-ref-engine.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/engine/cross-ref-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **핵심 함수 및 알고리즘:**
  1. `resolveParagraphLocationInDocument(doc, engine?, frameId?, storyId?, paragraphIndex)`:
     - `DocumentEngine`이 주어진 경우 `TextFrameEngine.columnContents`의 실제 라인 매핑으로 **해당 문단 블록 첫 글자가 실제로 배치된 페이지 인덱스**를 산출한다(스레딩 중간 페이지 정확 귀속).
     - `resolvePageEffectiveNumbers(doc.pages)`와 `resolvePageEffectiveSections(doc.pages)`로 최종 페이지 번호 문자열과 섹션명 산출.
  2. `resolveTextAnchorLocationInDocument(doc, engine?, anchorId)`:
     - 본문 내 `textAnchorId === anchorId` 런이 속한 문단 블록 및 실제 배치 페이지 인덱스 산출.
  3. `evaluateCrossReference(doc, xref, engine?)`:
     - 대상이 없으면 `{ status: 'unresolved', text: xref.lastResolvedText, runs: [] }` 반환.
     - 대상이 존재하면 `CrossReferenceFormatData.buildingBlocks`를 순회:
       - `paraNum`: `list-numbering.ts`의 `computeBlockListMarkers()` 결과를 재사용해 해당 문단의 실제 목록 번호(예: `1.2`) 추출.
       - `paraText`: 목록 번호가 인라인이 아닌 블록 속성이므로 문단 순수 텍스트 추출 (`\uFFFC` 0폭 마커 제외, `variable`/`crossRef`는 해석된 문자열 사용).
       - `fullPara`: `paraNum` + `paraText`.
       - `partialPara`: `paraText`에서 `delimiter` 이전 문자열 추출.
       - `pageNum` / `sectionName`: 대상 페이지의 유효 번호/섹션명.
     - 생성된 `TextInlineData[]`의 평문과 `xref.lastResolvedText` 및 대상 페이지 번호를 비교해 `'ok' | 'outOfDate'` 판정.
  4. `updateAllCrossReferences(doc, engine?)`:
     - 모든 `crossReferences`를 재평가해 본문 내 `{ crossReferenceId === xref.id }` 런의 `content`를 갱신하고 `lastResolvedText`/`lastResolvedPage`를 업데이트한 새 `DocumentData`를 반환.
- **검증:** `packages/layout-element/src/engine/cross-ref-engine.test.ts` (스레드 2페이지 문단 참조, 목록 번호 `paraNum`, `partialPara`, `outOfDate` / `unresolved` 전이, `updateAllCrossReferences` 후 `ok` 복귀).

### WU-XREF-3: 편집기 명령 · UI 패널/다이얼로그 · Preflight · PDF 링크 · Agent Ops
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`insertTextAnchor`, `insertCrossReference`, `updateCrossReferences`, `upsertCrossReferenceFormat`, `deleteCrossReferenceFormat`)
  - [NEW] `packages/layout-editor/src/components/pane/cross-references-pane.tsx` + `index.ts`
  - [NEW] `packages/layout-editor/src/components/dialog/cross-ref-insert-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/cross-ref-format-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/cross-ref-status.rule.ts` (`unresolved` → `error`, `outOfDate` → `warning`)
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`anchor.insert`, `xref.insert`, `xref.updateAll`)
  - [MODIFY] `apps/pdf-gen/src/document-pdf/render-pdf.ts` (상호 참조 소스 rect → 대상 페이지 `/GoTo` PDF Link Annotation 생성)
- **Undo/Redo 검증:** 삽입·갱신·형식 삭제 모두 1 Undo 스냅샷으로 복원 확인.

---

## 3. Phase 2 — 자동 목차 (TOC — Table of Contents)

### WU-TOC-1: 데이터 모델 및 정규화
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/toc.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/thread.type.ts` (`StoryData.role?: 'body' | 'toc' | 'index'`)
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
    createTextAnchors?: boolean;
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
     - `createTextAnchors === true`면 원본 제목 문단 시작에 `textAnchorId`를 부여(이미 있으면 재사용)하고 엔트리에 `targetAnchorId` 연결.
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
- **Undo/Redo 검증:** 목차 생성·제자리 갱신·텍스트 앵커 자동 삽입 모두 1 Undo 스냅샷으로 원자 복원.

---

## 4. Phase 3 — 색인 (Index)

### WU-IDX-1: 데이터 모델 및 정렬기 (`index-collator.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/index-entry.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [NEW] `packages/layout-element/src/engine/index-collator.ts`
- **정확한 타입 정의:**
  ```typescript
  export type IndexPageRangeType =
    | 'currentPage'
    | 'toNextStyleChange'
    | 'toNextUseOfStyle'
    | 'toEndOfStory'
    | 'toEndOfDocument'
    | 'forNextParagraphs'
    | 'forNextPages'
    | 'suppressPageNumber';

  export type IndexCrossRefType = 'see' | 'seeAlso' | 'seeHerein' | 'seeAlsoHerein';

  export type IndexTopicCrossRef = {
    type: IndexCrossRefType;
    targetTopicId: string;
  };

  export type IndexTopicData = {
    id: string;
    /** 최대 4단계 계층 토픽 (Level 1은 필수) */
    levels: [string, string?, string?, string?];
    /** 각 레벨별 정렬 기준 문자열. 생략 시 levels[i] 사용 */
    sortBy?: [string?, string?, string?, string?];
    crossRefs?: IndexTopicCrossRef[];
  };

  export type IndexMarkerData = {
    id: string;
    topicId: string;
    pageRangeType: IndexPageRangeType;
    /** pageRangeType === 'toNextUseOfStyle'일 때 대상 문단 스타일 이름 */
    pageRangeStyleName?: string;
    /** pageRangeType === 'forNextParagraphs' | 'forNextPages'일 때 카운트 */
    pageRangeCount?: number;
    /** 페이지 번호 문자 스타일 오버라이드 */
    numberStyleOverride?: string;
  };

  export type IndexGenerateOptions = {
    title: string;
    titleStyleName?: string;
    format: 'nested' | 'run-in';
    includeSectionHeadings: boolean;
    includeEmptySections?: boolean;
    sectionHeadingStyleName?: string;
    levelStyleNames?: [string?, string?, string?, string?];
    pageNumberStyleName?: string;
    crossRefStyleName?: string;
    crossRefTopicStyleName?: string;
    separators?: {
      followingTopic?: string;      // 기본 ', '
      betweenPageNumbers?: string;  // 기본 ', '
      betweenEntries?: string;      // 기본 '; ' (Run-in)
      pageRange?: string;           // 기본 '–'
      beforeCrossRef?: string;      // 기본 '. '
      entryEnd?: string;            // 기본 ''
    };
  };
  ```
- **정렬기 (`index-collator.ts`):**
  - 한글 초성 섹션(`ㄱ, ㄴ, ㄷ, ㄹ, ㅁ, ㅂ, ㅅ, ㅇ, ㅈ, ㅊ, ㅋ, ㅌ, ㅍ, ㅎ`), 영문 알파벳 섹션(`A..Z`), 기호/숫자 섹션(`기호` / `숫자`) 판별 및 `sortBy ?? levels[i]` 우선 비교기 구현.

### WU-IDX-2: 색인 수집·페이지 범위 계산·생성 엔진 (`index-engine.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/engine/index-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **핵심 알고리즘:**
  1. 모든 `indexMarkerIds`를 본문 순회하며 `(markerId, startPageIdx, frameId, storyId, blockIdx)` 수집.
  2. `pageRangeType`에 따른 `endPageIdx` 산출:
     - `currentPage`: `endPageIdx = startPageIdx`
     - `toNextStyleChange`: 동일 스토리/프레임에서 `blockIdx + 1`부터 스캔해 유효 `styleName`이 달라지는 직전 문단의 마지막 페이지 인덱스.
     - `toNextUseOfStyle`: `pageRangeStyleName`과 일치하는 다음 문단 직전까지의 페이지.
     - `forNextParagraphs`: `blockIdx + pageRangeCount` 문단 끝 페이지.
     - `forNextPages`: `Math.min(lastPageIdx, startPageIdx + pageRangeCount)`.
     - `toEndOfStory` / `toEndOfDocument`: 스토리 끝 / 문서 끝 페이지.
  3. **연속 페이지 병합 (`mergePageRanges`)**: 동일 토픽 내 페이지 번호 집합 `[10, 11, 12, 15, 16, 16]` → 중복 제거 후 연속 구간 병합 → `10–12, 15–16` (유효 번호 오름차순, `numberStyleOverride`가 다르면 스타일 보존).
  4. `Nested`(계층별 독립 문단) vs `Run-in`(Level 1 문단 뒤에 `;`로 하위 레벨 연결) 조립.
- **검증:** `packages/layout-element/src/engine/index-engine.test.ts` (8종 페이지 범위 유형, 연속 병합, `Nested`/`Run-in`, `See`/`See also`, `Suppress Page Number`).

### WU-IDX-3: 색인 패널 · 다이얼로그 · Preflight · Agent Ops
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`insertIndexMarker`, `updateIndexMarker`, `deleteIndexMarker`, `upsertIndexTopic`, `generateIndex`)
  - [NEW] `packages/layout-editor/src/components/pane/index-pane.tsx` + `index.ts`
  - [NEW] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/index-generate-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/index-out-of-date.rule.ts`
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`index.addMarker`, `index.generate`)
- **Undo/Redo 검증:** 마커 삽입/삭제/토픽 편집/색인 생성 모두 1 Undo 스냅샷.

---

## 6. 단계별 완료 검증 체크리스트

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
4. **Byte-Identity 검증**: 3대 기능을 전혀 사용하지 않은 기존 CTS 문서 fixture의 `JSON.stringify(normalizeDocumentData(doc))` 및 `extractPostData` 결과가 변경 전과 1바이트도 다르지 않음을 테스트로 고정.

---

## Part II. 장문 기능 에이전트 보상 역연산(op) 구현 계획

> **원본:** `docs/LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md` (2026-12-08)
> **성격:** 장문 op의 op 표현 가능 역연산 구현 계획. 각주/미주 역연산은 안정화에 따라 제거되었다.
> **원문 보존:** 아래는 원문에서 각주/미주 내용을 제거한 나머지 전체다.

# 장문 기능 에이전트 보상 역연산(op) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 장문(목차/색인/상호 참조/텍스트 앵커) op의 **op 표현 가능 역연산** — 에이전트가 `ApplyResult.inverseOps`를 그대로 배치 재제출하여 op 수준으로 되돌릴 수 있게 한다
> **대상 패키지:** `packages/layout-element`(EditManager), `packages/dto`(op 스키마·tool-catalog), `packages/layout-editor`(editor-commands·테스트)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) · [`packages/dto/src/agent/layout-op.response.ts`](../packages/dto/src/agent/layout-op.response.ts) · [`RULES.md`](../RULES.md)
> **상태:** 2026-12-08 검증 시 확인된 제3 한계(장문 명령 역연산 미표현)의 해소 계획

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **D-17 계약 불변**: `ApplyResult.inverseOps` 복원의 **정식 경로는 여전히 클라이언트 히스토리 롤백**이다. 이 계획은 역연산이 "기록 전용"에서 **실행 가능**이 되게 할 뿐, 스냅샷 undo(`use-editor-history.ts`, `historyId` 소유권 판정)를 대체하지 않는다. `layout-op.response.ts`의 `inverseOps` 주석을 "audit/trace only" → "executable compensation batch (agent may re-submit); client history rollback remains authoritative (D-17)"로 갱신한다.
2. **근사 구현 금지**: "삭제는 prune에 맡긴다"는 식의 우회 금지. 각 remove op는 **본문 토큰 + 레지스트리를 같은 커밋(1 Undo 스냅샷)에서 함께 제거**한다. `EditManager._commitDocumentMutation` 순수 변이 패턴을 그대로 따른다.
3. **중복 구현 금지**: 토큰 제거는 기존 `_mapInlineItemsInDocument`(edit-manager.ts)를 재사용하고, 필요 시 `pruneOrphanedLongDocEntries` 순서를 유지한다. 새 순회를 작성 금지.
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
- **EditManager에 이미 존재**(`src/edit/edit-manager.ts`): `deleteCrossReference(xrefId)` · `deleteIndexMarker(markerId)` · `deleteIndexMarkersForTopic(topicId)` · `deleteTocStyle(id)` · `deleteCrossReferenceFormat(id)` · `upsertIndexTopicAndInsertMarker` · `_mapInlineItemsInDocument` · `_dropIndexMarkerTokensInDocument`.
- **EditManager에 없음**(이 계획에서 추가): `deleteTextAnchor`.
- `layout-op.schema.ts` 행 964: `DESTRUCTIVE_OPS = ["frame.delete", "press", "copy", "requestSave"]`. 제거 계열 신규 op는 여기에 추가해 인간 승인(D-8)을 유지한다.
- `tool-catalog.test.ts` 행 13: `expect(EDITOR_TOOL_SPECS).toHaveLength(53)` — 신규 op 추가 시 갱신.
- `layoutOpTargetIds`(layout-op.schema.ts) — 신규 remove op는 대상 프레임이 없으므로 `[]`.

---

## 2. 역연산 표현 가능성 매트릭스 (이 계획의 산출 범위)

| 원 op | 역연산 | 실행 주체 | 비고 |
|---|---|---|---|
| `anchor.insert` | **`anchor.remove`** (신규) | `EditManager.deleteTextAnchor` (신규) | 크로스 참조가 앵커를 가리키면 `deleteTextAnchor`는 **토큰만 제거하고 레지스트리 남김? NO — 레지스트리에서도 제거**하며, `pruneOrphanedLongDocEntries`와 동일하게 이를 가리키던 `crossReferences`는 유지(unresolved, InDesign 표준) |
| `xref.insert` | **`xref.remove`** (신규) | `EditManager.deleteCrossReference` (기존) | 본문 토큰(stories·페이지·표 셀·tableStories 제거 포함) + 레지스트리 |
| `index.addMarker` | **`index.removeMarker`** (신규) | `deleteIndexMarker` (기존) | 마커만 제거. `levels` 제공으로 생성된 토픽은 남는다(색인 토픽은 InDesign에서도 독립 엔티티) — 경고 1행 남김 |
| `toc.setStyle` | `toc.setStyle(이전 정의)` 또는 **`toc.deleteStyle`** (신규) | `upsertTocStyle`/`deleteTocStyle` (기존) | 이전 정의 존재 여부로 분기 |
| `xref.deleteFormat` (신규, 선택) | **`xref.deleteFormat` → `xref.deleteFormat`으로 복원 불가** — `xref.upsertFormat` (신규) 필요 | | 부분 양방향화: 이 문서 범위에서는 `xref.deleteFormat` 자체가 신규이므로 `upsertCrossReferenceFormat(format)`을 op로도 추가하고 deleteFormat의 역연산은 이전 정의 재업서트로 처리 |
| `toc.generate` / `toc.update` / `index.generate` | 역연산 **미표현 (유지)** | — | 다중 엔티티(스토리+인스턴스+앵커+자동 프레임). 클라이언트 히스토리 롤백 경고 유지 |

역연산이 필요한 원 op가 **동일 배치 내 여러 개**면 `unshift` 규칙(적용 역순)이 자연히 처리한다.

---

## 3. WU-1 — EditManager 신규 매서드 (`packages/layout-element`)

**파일:**
- [MODIFY] `packages/layout-element/src/edit/edit-manager.ts`

### 3.1 `deleteTextAnchor(anchorId)`

```ts
deleteTextAnchor(anchorId: string): boolean {
  return this._commitDocumentMutation((doc) => {
    const existing = doc.textAnchors;
    if (!existing) return null;
    const nextAnchors = existing.filter((a) => a.id !== anchorId);
    if (nextAnchors.length === existing.length) return null;
    const next = this._mapInlineItemsInDocument(doc, (item) =>
      typeof item === "string" || item.textAnchorId !== anchorId ? item : false,
    );
    if (nextAnchors.length > 0) next.textAnchors = nextAnchors;
    else delete next.textAnchors;
    // InDesign 표준: 앵커 삭제 시 이를 가리키던 crossReferences는 유지(unresolved).
    // pruneOrphanedLongDocEntries와 동일 계약이므로 추가 정리 금지.
    return next;
  });
}
```

### 3.4 검증

- [NEW] `packages/layout-element/src/edit/long-doc-remove.test.ts`:
  1. `insertCrossReference → deleteCrossReference(created.id)` 후 본문 토큰·레지스트리 소멸(1 커밋 — `documentMutation` 이벤트 1회 단언).
  2. `insertTextAnchor → deleteTextAnchor` 후 `textAnchors` 소멸, 이 앵커를 가리키던 `crossReferences`는 **유지**.
  - 테스트 호스트 구성은 기존 edit-layer 테스트의 문서 마운트 패턴(`src/edit/thread-empty-frame-focus.test.ts` 상단 참조)으로 `LayoutDocumentElement` 마운트 + `EditManager` 접근.
  - Undo 단일 스냅샷: 각 작업 후 `host.data`와 복원 전 `structuredClone` 비교 불필요 — `documentMutation` 리스너 카운트(1회)로 충분.

---

## 4. WU-2 — DTO 신규 op (`packages/dto`)

**파일:**
- [MODIFY] `packages/dto/src/agent/layout-op.schema.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.ts`
- [MODIFY] `packages/dto/src/agent/layout-op.response.ts` (`inverseOps` 주석 갱신)
- [MODIFY] `packages/dto/src/agent/layout-op.schema.test.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.test.ts`

### 4.1 스키마 정의 (정확 코드)

```ts
export const AnchorRemoveOpSchema = z.object({
  op: z.literal("anchor.remove"),
  anchorId: z.string().min(1),
});

export const XrefRemoveOpSchema = z.object({
  op: z.literal("xref.remove"),
  xrefId: z.string().min(1),
});

export const IndexRemoveMarkerOpSchema = z.object({
  op: z.literal("index.removeMarker"),
  markerId: z.string().min(1),
});

export const TocDeleteStyleOpSchema = z.object({
  op: z.literal("toc.deleteStyle"),
  tocStyleId: z.string().min(1),
});

export const XrefDeleteFormatOpSchema = z.object({
  op: z.literal("xref.deleteFormat"),
  formatId: z.string().min(1),
});
```

- `LayoutOpSchema` discriminatedUnion에 5개 추가. `layoutOpTargetIds`: 전부 `[]`.
- **Params 스키마**(`tool-catalog.ts`): `export const AnchorRemoveParamsSchema = AnchorRemoveOpSchema.omit({ op: true });` … 5개 동일 패턴.
- **EDITOR_TOOL_SPECS** 추가(이름/게이트):

| tool name | op | paramsSchema | featureGate |
|---|---|---|---|
| `layout.anchor.remove` | `anchor.remove` | AnchorRemoveParamsSchema | crossReferences |
| `layout.xref.remove` | `xref.remove` | XrefRemoveParamsSchema | crossReferences |
| `layout.index.removeMarker` | `index.removeMarker` | IndexRemoveMarkerParamsSchema | index |
| `layout.toc.deleteStyle` | `toc.deleteStyle` | TocDeleteStyleParamsSchema | toc |
| `layout.xref.deleteFormat` | `xref.deleteFormat` | XrefDeleteFormatParamsSchema | crossReferences |

- **DESTRUCTIVE_OPS**: `"anchor.remove", "xref.remove", "index.removeMarker", "toc.deleteStyle", "xref.deleteFormat"` 추가(`frame.delete` 선례 — 콘텐츠 파괴 = D-8 인간 승인).
- **타입 내보내기**: 각 스키마에 `z.infer` 타입 + JSDoc 1행(기존 형식 `/** Parsed \`anchor.remove\` op. */`).
- `layout-op.response.ts` `inverseOps` 주석 갱신(§0.1).

### 4.2 검증

- `layout-op.schema.test.ts`: 각 신규 op의 parse 성공 + id 공백/누락 실패.
- `tool-catalog.test.ts`: 카운트 `53 → 58`(신규 5), 고유 이름 검증, `featureGate` 검증(스펙의 featureGate가 EditorFeatureFlag 유니언에 존재).

---

## 5. WU-3 — editor-commands 역연산 배선 (`packages/layout-editor`)

**파일:**
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.ts`
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`

### 5.1 Preflight(검증) 분기

신규 op 5개의 `PlannedOp` 유니언 추가:

```ts
| { kind: "anchorRemove"; op: AnchorRemoveOp }
| { kind: "xrefRemove"; op: XrefRemoveOp }
| { kind: "indexRemoveMarker"; op: IndexRemoveMarkerOp }
| { kind: "tocDeleteStyle"; op: TocDeleteStyleOp }
| { kind: "xrefDeleteFormat"; op: XrefDeleteFormatOp }
```

preflight 스위치(기존 `case "anchor.insert"` 위치)에 추가 — **대상 존재 검증**:

- `anchorRemove`: `(deps.element.data.textAnchors ?? []).some(a => a.id === op.anchorId)` 아니면 `fail(OP_INVALID, "Unknown text anchor")`.
- `xrefRemove`: `(doc.crossReferences ?? [])` 검증.
- `indexRemoveMarker`: `(doc.indexMarkers ?? [])`.
- `tocDeleteStyle`: `(doc.tocStyles ?? [])`.
- `xrefDeleteFormat`: `(doc.crossReferenceFormats ?? [])`.

### 5.2 Execute 분기 (정확 코드)

기존 장문 브랜치의 warning 제거와 병행한다. **캡처 규칙**: execute에서 문서 직접 읽기는 `readElementDataSafe`/`readPageDataFlushed(deps.element)` 사용(기존 `xref.insert`의 `deps.element.data` 사용 패턴과 동일 — 배치 시작 직후 상태).

```ts
case "anchorRemove": {
  const ok = deps.manager.deleteTextAnchor(item.op.anchorId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown text anchor: ${item.op.anchorId}`); break; }
  break;
}
case "xrefRemove": {
  const ok = deps.manager.deleteCrossReference(item.op.xrefId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown cross-reference: ${item.op.xrefId}`); break; }
  break;
}
case "indexRemoveMarker": {
  const ok = deps.manager.deleteIndexMarker(item.op.markerId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown index marker: ${item.op.markerId}`); break; }
  break;
}
case "tocDeleteStyle": {
  const ok = deps.manager.deleteTocStyle(item.op.tocStyleId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown TOC style: ${item.op.tocStyleId}`); break; }
  break;
}
case "xrefDeleteFormat": {
  const ok = deps.manager.deleteCrossReferenceFormat(item.op.formatId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown cross-reference format: ${item.op.formatId}`); break; }
  break;
}
```

`deleteCrossReference` 등의 반환값은 `boolean` — 현재 몇몇 기존 메서드가 `boolean`을 반환하므로 그대로 사용. `void` 반환인 경우(확인 후) 구현에서 boolean을 반환하도록 EditManager 서명을 통일한다(계획이 요구하는 규약: 삭제 계열은 모두 `boolean`).

### 5.3 원 op 측 역연산 기록 (기존 브랜치 수정)

`createdIds`에 id를 push한 **직후** 역연산을 `inverseOps.unshift(...)`로 기록한다. warning은 표현 가능해졌으므로 **삭제**:

| 기존 execute 브랜치 | 추가 코드 (manager 호출 직후) |
|---|---|
| `anchorInsert` | `inverseOps.unshift({ op: "anchor.remove", anchorId: created.id });` (`created.textAnchorId` 아니라 `anchor.id`) — `insertTextAnchor` 반환 `TextAnchorData` |
| `xrefInsert` | `inverseOps.unshift({ op: "xref.remove", xrefId: xref.id });` (createdIds에 push된 것과 동일 id) |
| `indexAddMarker` | `inverseOps.unshift({ op: "index.removeMarker", markerId: marker.id });` + **경고 1행 유지**: `"index.addMarker inverse removes only the marker; a topic supplied via levels remains"` (원자적 경로 `upsertIndexTopicAndInsertMarker` 사용 중 — 마커 id 반환 동일) |

주의: `createdIds`에 이미 push된 id와 역연산의 id는 동일해야 한다. `anchorInsert`의 현재 실행부가 `createdIds.push(anchor.id)`인지 확인(`insertTextAnchor` 반환값의 `id`).

### 5.4 toc.setStyle 역연산 (이전값 캡처)

execute에서 **적용 직전** 문서를 읽어 이전 정의를 구성한다:

- `tocSetStyle`: prev = `docs.tocStyles.find(s => s.id === op.id)` → 존재하면 `inverseOps.unshift({ op: "toc.setStyle", ...prev })`(prev 객체에 `deleteTocStyle`의 delete 경로는 필요 없음 — setStyle이 존재하지 않으면 생성이므로 prev 존재 시 setStyle-prev로 충분), **prev 부재 시** `inverseOps.unshift({ op: "toc.deleteStyle", tocStyleId: item.op.id })`.
- `xrefDeleteFormat`/`tocDeleteStyle`/`indexRemoveMarker`/각 remove 원 op의 역연산: 원 op가 새 op이므로 여기서는 배선 불필요(에이전트는 `createdIds` 없이 id를 알고 재제출 가능 — insert의 inverse로 충분).
- **유지되는 경고**(기존 그대로): `tocGenerate`, `tocUpdate`, `indexGenerate` — "inverse is not expressible as ops; client history owns rollback".

### 5.5 검증

- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`:
  1. **xref 삽입→역연산 배치**: `applyLayoutOps([{ op: "xref.insert", ... }])`의 `result.inverseOps[0]`가 `{ op: "xref.remove", xrefId: created.id }` — 이를 두 번째 `applyLayoutOps`에 재제출하면 본문 토큰·레지스트리 소멸 + `deletedIds` 비어도 문장 수 0이 아니라는 등 문서 단언은 `deps.element.data` 기준.
  2. **anchor 삽입→remove**: crossReference가 앵커를 가리키면 unresolved 유지.
  3. **toc.setStyle 신규 → toc.deleteStyle 역연산**.
  4. **DESTRUCTIVE_OPS 승인 흐름**: agent 모드에서 `xref.remove`가 D-8 승인 요구 — 기존 destructive 테스트 패턴 참조(`layout-session-policy.test.ts` 또는 destructive 관련 기존 케이스).
- 기존 테스트 수정: "inverse is not expressible" 경고를 단언한 케이스가 있다면 expressible로 갱신(경고 제거분).

---

## 6. 완료 체크리스트 (전 단계 통과 시에만 완료 선언)

1. [ ] `packages/dto`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(카운트 갱신 포함)
2. [ ] `packages/layout-element`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과, `long-doc-remove.test.ts` 신규 PASS — **dist 재빌드는 승인 후**
3. [ ] `packages/layout-editor`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(editor-commands 신규 케이스 PASS)
4. [ ] `apps/pdf-gen`·`apps/cts/layout`: `pnpm tsc --noEmit` 0 에러(dist 재빌드 후)
5. [ ] byte-identity: 피처 미사용 문서에서 신규 op가 아무 키도 추가하지 않음 — 기존 `long-doc-byte-identity.test.ts` 통과 유지
6. [ ] `ApplyResult.inverseOps` 문서 주석 갱신 완료
7. [ ] 커밋: 사용자 명시 요청 시에만, Conventional Commits(`feat(long-doc): add agent compensating inverse ops`)

## 7. 금지 사항

- `toc.generate`/`toc.update`/`index.generate`를 억지로 op-역연산화 금지(다중 엔티티 — 클라이언트 히스토리 경고 유지).
- 역연산 배치 적용 시 새 스냅샷 push를 억제하거나 히스토리를 조작하는 금지(D-17 계약) — 보상 배치도 정상 커밋(1 스냅샷)이다. 라벨은 `AI: Undo (compensation)` 권장(`applyLayoutOps`의 `intent` 인자로 에이전트가 넘기므로, `applyOpsFromInverse` 헬퍼를 둘 필요 없음 — 클라이언트가 intent를 직접 넘긴다).
- EditManager에 `EditManagerEventType` 변화 없음(신규 이벤트 없음) — `_commitDocumentMutation` 재사용.
