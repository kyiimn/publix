# 긴 문서 출판 기능 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-07  
> **대상 기능:** 자동 목차(TOC) · 각주/미주(Footnotes/Endnotes) · 색인(Index) · 상호 참조(Cross-Reference)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`  
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §5.1 · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md)  
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign 표준**을 최우선 기준으로 따른다. 구현 중 의문점이 발생하면 임의로 추측하거나 축약하지 말고 반드시 InDesign의 실제 동작을 기준으로 결정한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

그린필드 상태의 구현 에이전트는 작업 착수 전 아래 수칙을 **예외 없이** 숙지하고 준수해야 한다.

### 0.1 품질 및 설계 수칙
1. **근사 구현(Approximation) 절대 금지**:
   - CSS `margin-top`/고정 높이 예약으로 각주 영역을 흉내 내거나, 정규식 문자열 치환으로 목차/상호참조를 대충 조립하거나, 프레임 첫 페이지 번호로 스레드 내부 제목의 페이지 번호를 대체하는 등 **실제 조판 수학·동적 계산을 생략한 근사 구현을 금지**한다.
2. **최소 수정 덮어쓰기(Patch-over / Workaround) 금지**:
   - 기존 코드의 구조적 한계를 피하기 위해 임시 플래그, 예외 분기, 하드코딩을 덧붙여 덮어쓰지 않는다. 책임이 맞지 않으면 기존 코드를 정직하게 리팩터링한 뒤 기능을 얹는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)**:
   - 번호 변환(로마/알파벳): `packages/layout-element/src/engine/list-numbering.ts`의 `ROMAN_PAIRS`, `toBijectiveAlpha` 로직을 공통 모듈(`number-formatting.ts`)로 추출해 재사용한다.
   - 인라인 런 조작: `packages/layout-element/src/edit/run-map.ts`의 `inlineToPlain`, `plainToInline`, `runMapFromContent`, `mergeAdjacentSameStyle`을 그대로 사용한다.
   - 스타일 해석: `packages/layout-element/src/engine/style-resolver.ts`를 사용한다.
   - 오버랩 판정: `packages/layout-element/src/engine/paragraph-overlap.ts`의 `computeFreeRegions`를 사용한다.
   - PDF 구분선 그리기: `packages/imaging`의 `drawColumnRules` (또는 일반화된 `drawRules`)를 재사용한다.
   - 페이지 번호/섹션 해석: `resolvePageEffectiveNumbers()`, `resolvePageEffectiveSections()` (`page-engine.ts` / `master-resolver.ts`)를 사용한다.
4. **리팩터링 수칙**:
   - `text-frame-engine.ts`나 `edit-manager.ts`에 거대한 로직을 직접 추가하지 않는다. 순수 계산/레이아웃 로직은 반드시 독립 모듈(`footnote-layout.ts`, `toc-engine.ts`, `index-engine.ts`, `cross-ref-engine.ts`, `document-cleanup.ts`)로 분리하고 클래스는 위임만 수행한다.
5. **엔진-우선 & DOM–Node(`apps/pdf-gen`) 100% 패리티**:
   - 브라우저 DOM/Canvas 측정에 의존하는 로직을 금지한다. 모든 좌표·줄바꿈·구분선·마커 해석은 `packages/layout-element/src/engine/`(DOM-free)에서 계산하고 `apps/pdf-gen`이 동일 `PrintPostData`를 소비한다.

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
   - 따라서 모든 영속 데이터(각주/미주 본문·옵션, 목차 스타일·인스턴스, 색인 토픽·마커·옵션, 상호참조·형식·텍스트 앵커)는 React 로컬 `useState`가 아니라 **`DocumentData` 내부**에 저장해야 한다.
   - 복합 작업(예: 본문 각주 마커 삽입 + `footnotes[]` 추가, 본문 마커 삭제 + 고아 엔트리 제거, 목차/색인 생성·갱신, 전체 상호참조 일괄 갱신)은 **반드시 1회의 `EditManager` 커밋 = 1회의 Undo 스냅샷**으로 원자적 실행한다.
2. **오버랩(텍스트 회피) 정합성**:
   - 각주 영역은 본문 컬럼 하단을 점유하되, 페이지에 겹쳐진 이미지/도형 프레임(`_computeFreeRegions`)을 각주 텍스트 자체도 동일하게 회피해야 한다.
   - 목차·색인·미주 프레임은 표준 `TextFrameData`/`StoryData`를 사용하므로 기존 오버랩·스레딩·마스터 규칙을 그대로 따른다.
3. **PDF-Gen 패리티**:
   - `PrintPostData<TextFrameData>` (`packages/layout-element/src/types/print/post-data.type.ts`)에 `footnoteRules?: PrintPostColumnRule[]`를 추가하고 `apps/pdf-gen/src/document-pdf/render-pdf.ts`에서 `drawColumnRules`로 벡터 출력한다.

---

## 1. Phase 0 — 공통 기반 인프라 (선행 필수)

> **목표:** 4대 기능이 공유하는 인라인 원자 토큰(`RunMap`), 0폭 센티넬, 원자적 고아 정리, 피처 게이팅을 한 번에 정직하게 구축한다.

### WU-0.1: 공통 숫자 포맷터 추출 (`number-formatting.ts`)
- **목적:** `list-numbering.ts`에 있는 로마 숫자·알파벳 변환 로직을 중복 구현 없이 추출해 `list-numbering.ts`와 `note-numbering.ts`가 공유한다.
- **파일:**
  - [NEW] `packages/layout-element/src/engine/number-formatting.ts`
  - [MODIFY] `packages/layout-element/src/engine/list-numbering.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **구현 상세:**
  - `toRoman(n: number, upper: boolean): string`
  - `toBijectiveAlpha(n: number, upper: boolean): string`
  - `toKoreanHangul(n: number): string` (`가, 나, 다, ..., 하, 거, 너, ...` — InDesign 한글 자모/음절 순환 표준)
  - `toSymbolSequence(n: number): string` (`*, †, ‡, §, ¶, #` — 1~6번은 1개, 7~12번은 `**, ††, ...` 2배수 확장, InDesign 기호 각주 표준)
- **검증:** `packages/layout-element/src/engine/number-formatting.test.ts` (`n = 1, 6, 7, 13, 27, 1999` 등 경계값 검증) + 기존 `list-numbering.test.ts` 통과.

### WU-0.2: `TextInlineData` & `RunMap` 통합 인라인 마커/필드 확장
- **목적:** 본문 텍스트 흐름 내에 각주/미주/상호참조/색인마커/텍스트앵커를 원자적 런으로 삽입·편집·직렬화한다.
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
    /** 각주 참조 토큰 ID (`DocumentData.footnotes[].id`). omit-when-undefined */
    footnoteId?: string;
    /** 미주 참조 토큰 ID (`DocumentData.endnotes[].id`). omit-when-undefined */
    endnoteId?: string;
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
     - `RunEntry`에 위 5개 옵셔널 필드 추가.
     - `isAtomicTokenRun(entry: RunEntry): boolean` 헬퍼 작성: `variable !== undefined || footnoteId !== undefined || endnoteId !== undefined || crossReferenceId !== undefined || (indexMarkerIds !== undefined && indexMarkerIds.length > 0) || textAnchorId !== undefined`.
     - `mergeAdjacentSameStyle()`: 양쪽 중 하나라도 `isAtomicTokenRun`이 `true`면 절대 병합하지 않는다.
     - `plainToInline()` / `inlineToPlain()` / `runMapFromContent()`: 위 5개 필드를 무손실 왕복 직렬화(`omit-when-undefined` / `omit-when-empty`).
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
  - `collectReferencedInlineIds(doc: DocumentData): { footnoteIds: Set<string>; endnoteIds: Set<string>; indexMarkerIds: Set<string>; textAnchorIds: Set<string>; crossReferenceIds: Set<string> }`
  - `pruneOrphanedLongDocEntries(doc: DocumentData): DocumentData`:
    - `footnotes`: 본문에서 더 이상 참조되지 않는 항목 제거.
    - `endnotes`: 본문에서 더 이상 참조되지 않는 항목 제거.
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
  - `LayoutEditorFeatures`에 `toc?: boolean`, `footnotes?: boolean`, `index?: boolean`, `crossReferences?: boolean` 추가.
  - `NEWSPAPER_PROFILE`: 4개 모두 `false`. `DTP_PROFILE` / `DEFAULT_FEATURES`: 4개 모두 `true`.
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
  - [MODIFY] `packages/layout-element/src/types/layout/thread.type.ts` (`StoryData.role?: 'body' | 'endnote' | 'toc' | 'index'`)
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

## 5. Phase 4 — 각주 / 미주 (Footnotes & Endnotes)

> **가장 정밀한 조판 수학이 요구되는 영역이다.** 반드시 `footnote-layout.ts` 순수 모듈을 통해 반복 수렴 알고리즘으로 구현한다.

### WU-NOTE-1: 데이터 모델 및 번호 매김 엔진 (`note-numbering.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/note.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [NEW] `packages/layout-element/src/engine/note-numbering.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **정확한 타입 정의:**
  ```typescript
  export type NoteNumberingStyle =
    | 'arabic'
    | 'upperRoman'
    | 'lowerRoman'
    | 'upperAlpha'
    | 'lowerAlpha'
    | 'koreanHangul'
    | 'symbols';

  export type FootnoteRestartEvery = 'none' | 'page' | 'spread' | 'section';
  export type EndnoteRestartEvery = 'continuous' | 'story';
  export type NotePrefixSuffixScope = 'none' | 'reference' | 'text' | 'both';
  export type NoteReferencePosition = 'superscript' | 'normal' | 'subscript';

  export type NoteRuleOptions = {
    enabled: boolean;
    weightMm: number;
    style: FrameBorderStyle;
    color: string;
    widthMm?: number;
    leftIndentMm?: number;
    offsetMm: number;
  };

  export type FootnoteOptions = {
    numberingStyle: NoteNumberingStyle;
    startAt: number;
    restartEvery: FootnoteRestartEvery;
    prefix?: string;
    suffix?: string;
    showPrefixSuffixIn?: NotePrefixSuffixScope;
    referencePosition: NoteReferencePosition;
    referenceCharacterStyleName?: string;
    footnoteParagraphStyleName?: string;
    separator: string; // 기본 '\t'
    spanFootnotesAcrossColumns: boolean;
    minGapBeforeFirstFootnoteMm: number;
    spaceBetweenFootnotesMm: number;
    placeEndOfStoryAtBottom: boolean;
    allowSplitFootnotes: boolean;
    ruleAbove: NoteRuleOptions;
    continuationRuleAbove: NoteRuleOptions;
  };

  export type EndnoteOptions = {
    title: string;
    titleStyleName?: string;
    numberingStyle: NoteNumberingStyle;
    startAt: number;
    restartEvery: EndnoteRestartEvery;
    prefix?: string;
    suffix?: string;
    showPrefixSuffixIn?: NotePrefixSuffixScope;
    referencePosition: NoteReferencePosition;
    referenceCharacterStyleName?: string;
    endnoteParagraphStyleName?: string;
    separator: string;
    scope: 'story' | 'document';
  };

  export type NoteItemData = {
    id: string;
    content: string | (string | TextInlineData)[];
    paragraphs?: ParagraphBlockStyle[];
  };
  ```
- **번호 매김 (`note-numbering.ts`):**
  - `number-formatting.ts`를 호출해 `footnoteId → { referenceText, noteText }` 및 `endnoteId → { referenceText, noteText }` 맵을 계산한다.
  - `restartEvery === 'spread'`는 `spread-facing.ts`의 스프레드 행/그룹 계산을 재사용해 동일 스프레드 내에서 연속 번호를 매기고 다음 스프레드에서 `startAt`으로 리셋한다.
- **검증:** `packages/layout-element/src/engine/note-numbering.test.ts`.

### WU-NOTE-2: 반복 수렴 각주 조판 엔진 (`footnote-layout.ts`) & 오버랩 통합
- **파일:**
  - [NEW] `packages/layout-element/src/engine/footnote-layout.ts`
  - [MODIFY] `packages/layout-element/src/engine/text-frame-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **핵심 조판 알고리즘 (근사 금지):**
  1. **사전 참조 치환**: 본문 런 `{ footnoteId }`는 `note-numbering.ts`의 `referenceText`와 `referencePosition`(`superscript` 시 약 58.3% 크기 + 상첨자 베이스라인 오프셋 — InDesign 기본 `58.3% / +33.3%`) 및 `referenceCharacterStyleName`으로 글자 폭을 측정해 조판한다.
  2. **컬럼 단위 반복 수렴 루프 (`solveColumnWithFootnotes`)**:
     - 입력: 컬럼 높이 `H`, 본문 시작 오프셋, 이전 컬럼에서 이월된 분할 각주 잔여분(`carryOverNote?`), 오버랩 장애물(`_computeFreeRegions`).
     - **Pass 1**: 전체 높이 `H`로 본문 줄을 임시 배치한다. 배치된 본문 줄에서 `footnoteId` 목록 `F = [f1, f2, ...]`을 순서대로 수집한다.
     - **Pass 2**: `carryOverNote` + `F`의 각주 텍스트를 `TextFrameEngine` 서브-인스턴스로 조판(너비 = `spanFootnotesAcrossColumns ? frameWidth : columnWidth`, 오버랩 장애물 = 부모 프레임의 `_computeFreeRegions`를 각주 영역 좌표계로 변환해 전달).
     - 각주 총 점유 높이 `H_fn = ruleWeight + minGapBeforeFirstFootnoteMm + Σ(각주 높이) + spaceBetweenFootnotesMm × (n - 1)` 산출.
     - **Pass 3 (수렴 검사)**:
       - `effectiveBodyBottom = H - H_fn`.
       - 본문 줄 중 `bottom > effectiveBodyBottom`인 줄을 제외하고 남은 본문 줄의 `footnoteId` 집합 `F'`를 다시 수집한다.
       - 만약 `F' == F`이고 마지막 각주까지 `H_fn`이 `H - bodyUsedHeight` 안에 들어가면 **수렴 완료**.
       - 만약 어떤 각주 `f_k`의 참조 줄이 `effectiveBodyBottom` 아래로 밀렸다면: `f_k`를 `F`에서 제거하고 다시 Pass 2로 이동한다.
       - **경계 진동 방지**: "본문 줄 `L`을 넣으면 `L` 안의 각주 `f_k` 때문에 `effectiveBodyBottom`이 줄어 `L`이 넘치고, `L`을 빼면 `f_k`가 빠져 공간이 남아 `L`이 다시 들어오는" 진동 케이스가 감지되면, **`L`과 `f_k`를 함께 다음 컬럼/스레드 프레임으로 이월**하고 즉시 수렴 종료한다 (InDesign 동일 동작).
     - **분할 각주 (`allowSplitFootnotes === true`)**:
       - 단일 각주 `f_k`가 남은 공간에 통째로 들어가지 않을 때, 최소 1줄 이상이 들어가면 줄 단위로 분할해 현재 컬럼 하단에 배치하고, 나머지 줄 오프셋(`splitFromLineIdx`)을 다음 컬럼의 `carryOverNote`로 넘겨 `continuationRuleAbove`를 그린다.
  3. **다단 걸침 각주 (`spanFootnotesAcrossColumns === true`)**:
     - 프레임 내 모든 컬럼이 공유하는 하단 각주 밴드 높이를 수렴시켜 모든 컬럼의 하단을 동일하게 축소한다.
- **검증:** `packages/layout-element/src/engine/footnote-layout.test.ts`:
  - 1개/다수 각주 배치 시 본문 하단 축소 및 다음 프레임 밀림 확인
  - 경계 진동 방지(마지막 줄 각주 참조 + 각주 동시 이월) 확인
  - `allowSplitFootnotes: true` 시 다음 컬럼 `continuationRuleAbove` 및 잔여 줄 배치 확인
  - 프레임 하단에 `bounding-box` 이미지 오버랩 시 각주 텍스트가 이미지를 회피하는지 확인
  - `spanFootnotesAcrossColumns: true` 시 다단 하단 통합 배치 확인.

### WU-NOTE-3: DOM 렌더링 · 인라인 각주 편집 · 미주 동기화 · 상호 변환
- **파일:**
  - [MODIFY] `packages/layout-element/src/components/` (컬럼/프레임 렌더러에서 `footnoteArea` 구분선 + 각주 줄 렌더 및 클릭 시 각주 텍스트 편집 포커스 연결)
  - [NEW] `packages/layout-element/src/engine/endnote-sync.ts`
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`insertFootnote`, `insertEndnote`, `updateFootnoteOptions`, `updateEndnoteOptions`, `convertFootnotesToEndnotes`, `convertEndnotesToFootnotes`)
- **구현 상세:**
  - `endnote-sync.ts`: `endnotes`와 본문 참조 순서를 맞춰 `StoryData` (`role: 'endnote'`)를 자동 생성/동기화한다. `scope === 'document'`면 문서 끝 미주 스토리, `scope === 'story'`면 해당 스토리 끝 미주 스토리로 유지한다.
  - `convertFootnotesToEndnotes()` / `convertEndnotesToFootnotes()`: 본문 `footnoteId` ↔ `endnoteId` 치환 + `footnotes[]` ↔ `endnotes[]` 이전을 1 커밋으로 처리한다.
- **검증:** 통합 테스트 — 각주 삽입 → 텍스트 편집 → 미주 변환 → Undo로 각주 복원.

### WU-NOTE-4: `apps/pdf-gen` 각주 출력 100% 패리티
- **파일:**
  - [MODIFY] `packages/layout-element/src/types/print/post-data.type.ts` (`PrintPostData<TextFrameData>`에 `footnoteRules?: PrintPostColumnRule[]` 추가)
  - [MODIFY] `packages/layout-element/src/engine/paragraph-print.ts` (`buildTextFramePrintPostData`에서 각주 구분선 및 각주 줄의 `PrintPostDataChar`·`PrintPostDecoration` 방출)
  - [MODIFY] `apps/pdf-gen/src/document-pdf/render-pdf.ts` (`footnoteRules`를 `drawColumnRules`로 벡터 출력)
- **검증:** `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts` — 구분선 CMYK 스트로크 좌표·각주 텍스트 글리프 위치가 `TextFrameEngine`과 일치함을 단언.

### WU-NOTE-5: 각주/미주 옵션 다이얼로그 · Preflight · Agent Ops
- **파일:**
  - [NEW] `packages/layout-editor/src/components/dialog/footnote-options-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/endnote-options-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/footnote-overset.rule.ts` (미배치/오버셋 각주 경고)
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`footnote.insert`, `footnote.setOptions`, `endnote.insert`, `endnote.setOptions`, `note.convert`)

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
4. **Byte-Identity 검증**: 4대 기능을 전혀 사용하지 않은 기존 CTS 문서 fixture의 `JSON.stringify(normalizeDocumentData(doc))` 및 `extractPostData` 결과가 변경 전과 1바이트도 다르지 않음을 테스트로 고정.
