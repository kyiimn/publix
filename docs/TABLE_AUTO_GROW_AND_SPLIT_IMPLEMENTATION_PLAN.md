# 표(Table) 행 높이 자동 확장 및 다중 페이지 표 분할 구현 계획서

> **상태:** 계획 수립 완료 (착수 전 `packages/layout-element/` 수정 승인 필요 — `AGENTS.md` 준수)  
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §4.1 · [`ENGINE.md`](../packages/layout-element/docs/ENGINE.md) · [`EDITING_TABLE.md`](../packages/layout-element/docs/EDITING_TABLE.md) · [`RULES.md`](../RULES.md)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `apps/pdf-gen`

---

## 0. 구현 목표치 (Implementation Targets)

본 작업의 완료 기준(Definition of Done)은 아래 정량·정성 목표치를 **전부** 충족하는 것이다.

| 항목 | 목표치 | 검증 수단 |
| :--- | :--- | :--- |
| **CTS 하위호환 (Byte-Identity)** | 신규 옵션(`heightMode`, `headerRowCount`, `footerRowCount`, `tableStories` 등)을 사용하지 않은 기존 CTS 문서는 `extractData` 직렬화 및 `printPostData`가 **100% byte-identical** | 기존 스냅샷/회귀 테스트 + 신규 CTS 무영향 대조 테스트 |
| **행 높이 자동 확장 정밀도** | `heightMode: 'at-least'` 행의 계산 높이가 셀 내부 `TextFrameEngine` 실제 조판 줄 높이 합(단락 `spaceBefore`/`spaceAfter`/목록/인라인 폰트 크기/패딩 포함)과 **오차 0.001mm 이내** 일치 | 엔진 단위 테스트(텍스트 추가/삭제 시 자동 확장 및 `minHeight` 복원 검증) |
| **다중 페이지 분할 및 반복** | `TableStoryData` 체인 상의 임의 페이지/프레임 수(2페이지 이상)에 걸쳐 행 단위 분할, `headerRowCount`·`footerRowCount` 매 프레임 반복, `keepWithNext`·`rowspan` 경계 보호 동작 | 다중 페이지 `DocumentEngine` 레이아웃 + 분할/당김(push/pull-back) 테스트 |
| **편집 동기화 (Single Source of Truth)** | 분할된 2페이지 이후 조각에서 셀 텍스트/보더/구조 편집 시 마스터 테이블에 반영되고 전체 체인이 즉시 재분배됨 | `TableStoryEngine` + `EditManager` 연동 통합 테스트 |
| **DOM ↔ Node PDF 패리티** | 분할된 모든 페이지의 `printPostData` 및 `apps/pdf-gen` PDF 출력이 브라우저 DOM 렌더링 좌표·보더·배경·대각선과 **100% 일치** | Node.js 엔진 테스트 + `apps/pdf-gen` PDF 벡터/텍스트/보더 검증 테스트 |
| **타입 안전성 및 코드 품질** | 관련 패키지 전체 `pnpm tsc --noEmit` 오류 **0건**, 신규 코드 `any` **0건**, 모든 신규 테스트 통과 | `pnpm tsc --noEmit` + `pnpm vitest run` |

---

## 1. 구현 원칙 및 금지 사항 (Anti-Pattern Guardrails)

그린필드 에이전트가 구현 시 반드시 준수해야 할 절대 원칙이다.

1. **근본적·정직한 구현 (No Hacks / No Approximations)**
   - **금지**: `scrollHeight` / `getBoundingClientRect()` 등 브라우저 DOM 측정에 의존해 행 높이를 계산하는 행위. (Node.js `apps/pdf-gen`과 패리티가 100% 깨진다.)
   - **필수**: 모든 행 높이 측정과 분할 계산은 `packages/layout-element/src/engine/`의 순수 TypeScript(DOM-free) 계층에서 `TextFrameEngine`의 실제 글리프 메트릭 기반으로 산출한다.
2. **중복 구현 금지 (Zero Duplication)**
   - **금지**: 표 행 높이 측정을 위해 `TextFrameEngine`과 별도의 줄바꿈/폰트 폭/행간 계산 함수를 새로 작성하는 행위.
   - **필수**: `TextFrameEngine`이 이미 보유한 줄바꿈·단락 간격·리스트 마커·걸침표 계산 루프를 재사용(`measureContentHeightMm()`)한다.
   - **금지**: PDF 분할 보더를 그리기 위해 `apps/pdf-gen`에 별도의 보더 재계산 로직을 넣는 행위.
   - **필수**: 각 분할 조각이 자체 `TableBorderStore`를 조립하여 기존 `TableEngine.printPostData` → `drawTableBorderEdges` 파이프라인을 그대로 통과하게 한다.
3. **최소 덮어쓰기식·테스트 통과용 임시방편 금지**
   - **금지**: `TableRowData.height`를 확장된 계산 높이로 덮어쓰는 행위. (텍스트를 삭제해도 행이 원래 최소 높이로 줄어들지 않는 치명적 버그가 발생한다.)
   - **필수**: `TableRowData.height`는 사용자 설정값(고정 높이 또는 최소 높이)으로 불변 보존하고, 실제 계산된 높이는 `TableRowEngine.height` / `GridResolution.rowHeights[r]`로 분리한다.
   - **금지**: `expect`만 통과시키기 위한 하드코딩, 스킵된 assertion, 완화한 허용 오차.
4. **패키지 규칙 및 직렬화 규약 준수**
   - `RULES.md` (`#code-standards`, `#barrels`, `#dto`, `#ui`, `#logger`)를 엄격히 따른다.
   - 모든 신규 스키마 필드는 `omit-when-default` / `omit-when-empty` 직렬화 계약을 따른다.
   - `packages/layout-element/` 코드 수정 착수 전 반드시 사용자 승인을 확인한다 (`AGENTS.md`).

---

## 2. Adobe InDesign 표준 동작 분석

InDesign의 표 모델은 본 구현의 단일 기준(Reference)이다.

### 2.1 행 높이 자동 확장 (`Row Options` — `At Least` vs `Exactly`)

| 속성 | InDesign 동작 | `publix` 대응 설계 |
| :--- | :--- | :--- |
| **Row Height Mode: `At Least`** | `height`가 **최소 높이(`minHeight`)**로 동작. 셀 내 가장 높은 콘텐츠(텍스트 줄바꿈·문단 간격·패딩·중첩 요소 포함)에 맞춰 행이 아래로 자동 확장됨. 내용이 줄어들면 `minHeight`까지 다시 축소됨. | `TableRowData.heightMode = 'at-least'`, `height` = 최소 높이(mm). 계산 높이는 `max(height, maxCellRequiredHeight, MIN_TABLE_ROW_HEIGHT)`. |
| **Row Height Mode: `Exactly`** | `height`가 **고정 높이**로 동작. 내용이 넘쳐도 행이 늘어나지 않고 셀이 Overset(클리핑 + 넘침 표시) 상태가 됨. | `TableRowData.heightMode = 'exact'` (또는 `undefined` — 기본값). |
| **Maximum Row Height** | `At Least`일 때 행이 무한정 커져 프레임/페이지를 망가뜨리지 않도록 상한을 둘 수 있음(0이면 무제한). | `TableRowData.maxHeight?: number` (mm, 생략/0이면 무제한). 초과 시 셀 Overset 처리. |
| **`rowspan > 1` 병합 셀 처리** | 먼저 단일 행(`rowspan === 1`) 셀들로 각 행의 높이를 확정한 뒤, `rowspan > 1` 셀의 필요 높이가 점유 행들의 높이 합보다 크면 부족분을 **스팬의 마지막 `'at-least'` 행**에 가산함(모두 `'exact'`면 확장하지 않고 Overset). | `resolveTableGrid` 2패스(Pass 1: `rowspan === 1`, Pass 2: `rowspan > 1` 부족분 마지막 `'at-least'` 행 분배). |
| **컨테이너 프레임과의 관계** | 표의 전체 높이는 **행 높이의 총합**이며, 부모 프레임 높이에 맞춰 행이 강제로 늘어나거나 줄어들지 않음. 프레임보다 작으면 아래가 비고, 크면 **표 Overset** 또는 다음 스레드 프레임으로 넘어감. | CTS 호환을 위해 `heightMode: 'at-least'`나 `tableStories`·`naturalHeight` 미사용 시에만 기존 `normalizeWidths(..., contentHeight)` 유지. 신규 DTP 모드는 자연 높이 합산. |

### 2.2 다중 페이지 표 분할 (`Threaded Tables` & `Header/Footer Rows`)

1. **행 단위 원자적 분할 (No Mid-Row Split)**
   - InDesign은 기본적으로 **하나의 행을 페이지 경계에서 반으로 자르지 않는다**. 다음 행이 현재 프레임의 잔여 높이에 들어가지 않으면 **행 전체를 다음 스레드 프레임으로 넘긴다**.
   - 예외: 단일 행 자체가 빈 프레임(헤더+푸터 제외 가용 높이)보다 클 경우, 무한 루프를 방지하기 위해 해당 프레임에 배치(또는 Overset 경고) 후 다음으로 진행한다.
2. **머리글 행 (`Header Rows`) 및 바닥글 행 (`Footer Rows`) 반복**
   - `headerRowCount` (상위 `N`행): 표가 분할되는 **모든 후속 프레임 최상단**에 자동 반복 배치된다.
   - `footerRowCount` (하위 `M`행): 표가 분할되는 **모든 프레임 최하단**에 자동 반복 배치된다.
   - 프레임당 가용 본문 높이 = `frameContentHeight - sum(headerHeights) - sum(footerHeights)`.
3. **행 유지 옵션 (`Keep Options`)**
   - `keepWithNext?: boolean`: 해당 행과 바로 다음 행이 서로 다른 프레임으로 쪼개지지 않도록 묶는다 (예: 소제목 행 + 첫 데이터 행). 다음 행이 현재 프레임에 못 들어가면 현재 행도 함께 다음 프레임으로 이동한다 (단, 프레임 내 최소 1개 본문 행이 남아야 할 때는 무한 루프 방지 게이트 적용).
   - `breakBefore?: 'auto' | 'frame'`: 해당 행 앞에서 강제로 다음 프레임으로 넘긴다.
4. **병합 행(`rowspan > 1`) 경계 보호**
   - 프레임 경계에서 `rowspan > 1` 셀이 잘리지 않도록, 스팬 그룹 `[r .. r + spanRows - 1]`을 하나의 **분할 불가 블록(atomic row group)**으로 취급한다. 블록 전체가 잔여 높이에 맞지 않으면 블록 시작 행 `r`부터 다음 프레임으로 넘긴다.
5. **양방향 흐름 (Push-Forward & Pull-Back)**
   - 마스터 데이터(`TableStoryData.table` 또는 head 프레임)가 단일 진실 소스(Single Source of Truth)다.
   - 앞 페이지 행이 커지면 뒤 행들이 후속 프레임으로 밀려나고(Push-Forward), 앞 페이지 행이 줄어들면 후속 프레임의 행이 앞 페이지로 당겨져 온다(Pull-Back).
   - 2페이지 이후의 조각에서 셀 텍스트나 보더를 편집해도 마스터 데이터의 해당 행/셀에 역매핑되어 전체 체인이 재계산된다.

---

## 3. 현재 코드베이스 분석 (As-Is)

구현 전 확인된 현재 파일 및 제약 사항이다.

| 영역 | 현재 파일 | 현재 동작 및 갭 |
| :--- | :--- | :--- |
| **타입 정의** | [`table.type.ts`](../packages/layout-element/src/types/layout/table.type.ts) | `TableRowData`에 `height: number`만 존재(`heightMode`, `maxHeight`, `keepWithNext`, `breakBefore` 없음). `TableData`에 `headerRowCount`, `footerRowCount`, `rowSizing` 없음. |
| **문서 스레딩** | [`document.type.ts`](../packages/layout-element/src/types/layout/document.type.ts), [`thread.type.ts`](../packages/layout-element/src/types/layout/thread.type.ts) | `DocumentData.stories: StoryData[]`는 텍스트 프레임 전용(`textFrameIds`). 표 체인(`tableStories`) 모델 없음. |
| **그리드 해석** | [`table-grid-resolver.ts`](../packages/layout-element/src/engine/table-grid-resolver.ts#L212-L219) | `resolveTableGrid`가 **항상** `normalizeWidths(rawRowHeights, contentHeight, MIN_TABLE_ROW_HEIGHT)`를 호출하여 행 높이를 부모 프레임 높이에 강제 맞춤. |
| **테이블 엔진** | [`table-engine.ts`](../packages/layout-element/src/engine/table-engine.ts) | `TableEngine.layout()`이 셀 내부 `FrameEngine`/`TextFrameEngine` 생성 **이전**에 실행되므로(구축 순서는 [`frame-engine.ts`](../packages/layout-element/src/engine/frame-engine.ts#L2841-L2886)), 텍스트 내용 높이를 모르는 상태에서 그리드를 확정함. |
| **텍스트 높이 측정** | [`text-frame-engine.ts`](../packages/layout-element/src/engine/text-frame-engine.ts) | `layoutText()`가 현재 프레임 높이에 맞춰 `overflowContent`를 자르며, 전체 무제한 높이(`measureContentHeightMm`)를 직접 반환하는 공개 메서드가 없음. |
| **보더 저장소** | [`border-store.ts`](../packages/layout-element/src/engine/border-store.ts) | `TableBorderStore`는 `(rowCount+1) × colCount` 수평 면(`h`)과 `rowCount × (colCount+1)` 수직 면(`v`)을 보유. 분할 조각용 슬라이스 추출 메서드는 아직 없음. |
| **PDF 출력** | [`render-pdf.ts`](../apps/pdf-gen/src/document-pdf/render-pdf.ts#L307-L416) | `PageEngine.printPostData`의 `table` (`borderEdges`) 및 `td` (`backgroundColor`, `diagonals`) 항목을 소비해 벡터 출력. 엔진이 페이지별 분할 `TableEngine`을 채우면 PDF 측은 추가 수정 없이 동작 가능. |
| **에디터 UI / Preflight / DTO** | [`table-ribbon-group.tsx`](../packages/layout-editor/src/components/ribbon/table-ribbon-group.tsx), [`image-rules.ts`](../packages/layout-editor/src/lib/preflight/rules/image-rules.ts#L407), [`layout-op.schema.ts`](../packages/dto/src/agent/layout-op.schema.ts) | 행 높이 모드/머리글 행/분할 UI 없음. Preflight에 `table-cell-issue`만 있고 `table-overset` 규칙 없음. |

---

## 4. 상세 설계 및 아키텍처 (To-Be)

### 4.1 데이터 모델 및 직렬화 계약 (`omit-when-*` 엄수)

#### A. [`packages/layout-element/src/types/layout/table.type.ts`](../packages/layout-element/src/types/layout/table.type.ts)
```ts
export type TableRowHeightMode = 'exact' | 'at-least';
export type TableRowBreakBefore = 'auto' | 'frame';
export type TableRowSizingMode = 'fit-frame' | 'natural';

// TableData 추가 필드 (모두 optional, 기본값 시 생략)
export type TableData = {
  // ...기존 필드 (type, id, colWidths, borders, children)
  /**
   * 행 높이 결정 방식.
   * - `'fit-frame'` (기본/생략): 기존 CTS 동작 (행 높이 합을 부모 프레임 contentHeight에 정규화)
   * - `'natural'`: 각 행의 height/heightMode(at-least)에 따라 자연 높이 합산 (프레임에 강제 맞추지 않음)
   * 주의: 행 중 하나라도 `heightMode === 'at-least'`이거나 `tableStories`에 속하면 암묵적으로 `'natural'` 취급.
   */
  rowSizing?: TableRowSizingMode;
  /** 분할 시 매 프레임 상단에 반복할 머리글 행 수 (0 이상 정수, 기본 0 — omit-when-zero) */
  headerRowCount?: number;
  /** 분할 시 매 프레임 하단에 반복할 바닥글 행 수 (0 이상 정수, 기본 0 — omit-when-zero) */
  footerRowCount?: number;
};

// TableRowData 추가 필드 (모두 optional, 기본값 시 생략)
export type TableRowData = {
  // ...기존 필드 (type, id, height, children)
  /** 'exact'(기본/생략) = 고정 높이, 'at-least' = height를 최소 높이로 삼아 내용에 맞춰 자동 확장 */
  heightMode?: TableRowHeightMode;
  /** heightMode === 'at-least'일 때 최대 행 높이(mm). 생략/0이면 무제한 */
  maxHeight?: number;
  /** true이면 다음 행과 같은 프레임에 유지 (생략/false면 기본) */
  keepWithNext?: boolean;
  /** 'frame'이면 이 행 앞에서 강제 프레임 분할 ('auto'/생략이면 기본) */
  breakBefore?: TableRowBreakBefore;
};
```

#### B. [`packages/layout-element/src/types/layout/frame.type.ts`](../packages/layout-element/src/types/layout/frame.type.ts)
```ts
// FrameData 추가 필드 (optional, omit-when-false)
/** true이면 내부 TableData(natural 모드) 총 높이에 맞춰 프레임 높이를 자동 확장 */
autoHeight?: boolean;
```
> `FrameEngine._normalizeOptionalFields`에서 `autoHeight !== true`이면 키 생략.

#### C. [`packages/layout-element/src/types/layout/thread.type.ts`](../packages/layout-element/src/types/layout/thread.type.ts) & [`document.type.ts`](../packages/layout-element/src/types/layout/document.type.ts)
```ts
/**
 * 다중 페이지 표 스레딩(Table Threading) 데이터.
 * `StoryData`와 동일한 single-source-of-truth 패턴을 따른다.
 */
export type TableStoryData = {
  /** 스레드 고유 식별자 */
  id?: string;
  /** 흐름 순서대의 컨테이너 프레임 id 배열 (첫 번째가 head) */
  frameIds: string[];
  /**
   * 마스터 표 데이터(단일 소스).
   * 생략 시 head 프레임(frameIds[0])의 TableData를 소스로 사용하며,
   * 직렬화 시 마스터 상태가 여기에 또는 head에 일관되게 보존된다.
   */
  table?: TableData;
};

// DocumentData 추가 필드 (omit-when-empty)
tableStories?: TableStoryData[];
```

**Byte-Identity 규칙**:
- `TableRowData.heightMode === 'exact'` / `undefined` → 키 방출 금지.
- `TableData.headerRowCount === 0`, `footerRowCount === 0`, `rowSizing === 'fit-frame'` → 키 방출 금지.
- `DocumentData.tableStories`가 비어 있거나 없으면 키 방출 금지.

---

### 4.2 행 높이 자동 측정 및 2-Pass 그리드 레이아웃

#### A. `TextFrameEngine.measureContentHeightMm(availableWidthMm?: number)` 신설
- **위치**: `packages/layout-element/src/engine/text-frame-engine.ts`
- **핵심 요구**: 별도 텍스트 측정기 작성 금지. 기존 `layoutText()`가 사용하는 줄바꿈·단락 블록(`paragraphs[]`, `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent`, `listStyle`, `lineHeight`, `fontSize`) 계산 로직을 그대로 사용하여, **컬럼 높이 제한 없이(`Infinity`)** 모든 줄을 배치했을 때 마지막 줄의 `y + fontSize` (+ `paddingBottom` 제외 순수 콘텐츠 높이)를 반환한다.
- **다단(`column > 1`) 셀**: 셀 내부 textFrame은 [`ENGINE.md`](../packages/layout-element/docs/ENGINE.md) §2.5 계약상 항상 셀 폭에 맞춰진다. `column === 1`이면 전체 줄 누적 높이, `column > 1`이면 균형 또는 단일 컬럼과 동일하게 가장 높은 단의 높이를 산출한다.
- **캐싱**: 셀 폭(`columnWidth`)과 `textContent`/`paragraphs`/스타일 해시가 동일하면 재측정을 생략(O(1) 캐시 히트)해 키 입력 지연을 방지한다.

#### B. 셀 필요 높이 측정 함수 (`measureCellRequiredHeightMm`)
- **위치**: `packages/layout-element/src/engine/table-row-measure.ts` (신규 순수 모듈)
- 셀 `cellEngine` (`TableCellEngine`)에 대해:
  1. `cellPaddingTop + cellPaddingBottom`
  2. `cellFrame = cellEngine.frameEngine`이 존재할 때:
     - `framePadding = cellFrame.paddingTop + cellFrame.paddingBottom`
     - 자식 엔진별 콘텐츠 높이:
       - `TextFrameEngine`: `textFrameEngine.measureContentHeightMm()`
       - `ImageEngine`: `cellFrame.data.height` (명시된 프레임 높이)
       - `TableEngine` (중첩 표): 중첩 표의 `totalHeightMm` (재귀)
       - `FrameEngine[]`: `Math.max(...children.map(c => c.relTop + c.absHeight))`
     - 합산: `cellPaddingTop + cellPaddingBottom + framePadding + contentHeight`
  3. 빈 셀이면 `0`.

#### C. `resolveTableGrid` 확장 & `TableEngine.layout()` 2-Pass 흐름
- **위치**: [`table-grid-resolver.ts`](../packages/layout-element/src/engine/table-grid-resolver.ts), [`table-engine.ts`](../packages/layout-element/src/engine/table-engine.ts), [`frame-engine.ts`](../packages/layout-element/src/engine/frame-engine.ts)
- **왜 2-Pass인가?**
  - 셀 폭(`colWidths`)이 결정되어야 셀 내부 `TextFrameEngine`의 줄바꿈이 결정되고, 줄바꿈이 결정되어야 행 높이(`rowHeights`)가 결정된다.
- **정확한 2-Pass 시퀀스**:
  1. **Pass 1 (열 너비 및 초기 그리드 확정)**:
     - `colWidths` 정규화, 셀 점유(`occupied[][]`), `placements` 산출.
     - 초기 `rowHeights`는 각 행의 `r.height` (단 `fit-frame` 모드면 기존 `normalizeWidths` 그대로 실행하고 종료 → CTS 100% 동일).
     - `natural` 모드(또는 `at-least` 행 존재)일 때: 셀 프레임 엔진들을 `colWidths` 기반 너비로 구축/레이아웃한다.
  2. **Pass 2 (행 높이 자동 확장 재해석)**:
     - 각 행 `r`에 대해 `rowspan === 1`인 셀들의 `measureCellRequiredHeightMm()` 최댓값 `contentMaxH`를 구한다.
     - `heightMode === 'at-least'`인 행:
       `h = Math.max(row.height, contentMaxH, MIN_TABLE_ROW_HEIGHT)`
       (`row.maxHeight && row.maxHeight > 0`이면 `Math.min(h, row.maxHeight)`).
     - `heightMode !== 'at-least'`인 행:
       `h = Math.max(row.height, MIN_TABLE_ROW_HEIGHT)`.
     - **`rowspan > 1` 분배 패스**:
       모든 `spanRows > 1` 배치(`placements`)를 `gridRow + spanRows` 오름차순으로 순회:
       - 현재 스팬 합 `spanSum = sum(rowHeights[gridRow .. gridRow + spanRows - 1])`
       - 셀 필요 높이 `reqH = measureCellRequiredHeightMm(cell)`
       - `deficit = reqH - spanSum > 0`이면 스팬 범위 `[gridRow .. gridRow + spanRows - 1]` 중 **가장 마지막 `'at-least'` 행** `targetRow`를 찾아 `rowHeights[targetRow] += deficit` (그 행의 `maxHeight` 제한 준수). 스팬 내에 `'at-least'` 행이 하나도 없으면 확장하지 않음(Overset).
     - 확정된 `rowHeights`로 `TableRowEngine`과 `TableCellEngine` 메트릭(`y`, `height`, `gridCalculator`)을 갱신하고, 셀 내부 프레임(`cellFrameEngine`)을 최종 셀 높이에 맞춰 재레이아웃한다.
  3. **표 전체 높이 및 Overset 상태 노출**:
     - `TableEngine.totalHeightMm`: `sum(rowHeights)`
     - `TableEngine.isOverset`: `rowSizing === 'natural' && totalHeightMm > parentContentHeight + 1e-6`
     - 부모 `FrameEngine.data.autoHeight === true`인 경우: `FrameEngine`이 자신의 해석 높이를 `totalHeightMm + paddingTop + paddingBottom`으로 갱신(상위 레이아웃 반영).

---

### 4.3 다중 페이지 표 분할 엔진 (`TableStoryEngine`)

`StoryEngine`([`thread-engine.ts`](../packages/layout-element/src/engine/thread-engine.ts))과 대칭되는 순수(DOM-free) 오케스트레이터 **`TableStoryEngine`** (`packages/layout-element/src/engine/table-story-engine.ts`)을 신설한다.

#### A. 분할 알고리즘 (`partitionTableRows`) — 순수 함수
입력:
- `masterTable: TableData`
- `resolvedRowHeights: number[]` (마스터 `colWidths` 기준으로 2-Pass 측정된 전체 행 높이 배열)
- `placements: CellPlacement[]` (마스터 그리드 배치 — `rowspan` 그룹 파악용)
- `frameBudgets: number[]` (체인 내 각 프레임의 `contentHeight` mm 배열)

단계:
1. **구간 분리**:
   - `H = clamp(masterTable.headerRowCount ?? 0, 0, rowCount)`
   - `F = clamp(masterTable.footerRowCount ?? 0, 0, rowCount - H)`
   - `headerIndices = [0 .. H-1]`, `footerIndices = [rowCount - F .. rowCount - 1]`
   - `bodyIndices = [H .. rowCount - F - 1]`
   - `headerHeight = sum(resolvedRowHeights[i] for i in headerIndices)`
   - `footerHeight = sum(resolvedRowHeights[i] for i in footerIndices)`
2. **원자적 행 블록(`RowBlock`) 구성**:
   - `bodyIndices`를 순회하며 `rowspan > 1`로 연결된 행들을 하나의 `RowBlock`으로 묶는다 (예: 행 4의 셀이 `rowspan: 3`이면 행 `4, 5, 6`은 단일 `RowBlock`).
   - `keepWithNext: true`인 행도 다음 블록과 병합 여부를 판정할 수 있도록 블록 경계 메타데이터를 유지한다.
3. **프레임별 탐욕적 채우기 (Greedy Packing)**:
   - 각 프레임 `f` (`0 .. frameBudgets.length - 1`):
     - `bodyBudget = Math.max(0, frameBudgets[f] - headerHeight - footerHeight)`
     - `cursor`부터 `RowBlock`들을 순서대로 추가:
       - `block.breakBefore === 'frame'`이고 현재 프레임에 이미 1개 이상 블록이 담겼으면 여기서 중단(다음 프레임으로).
       - `usedHeight + block.height <= bodyBudget + 1e-6`이면 포함.
       - 초과 시: 현재 프레임에 아직 **단 하나의 블록도 담기지 않았다면**(단일 블록 > `bodyBudget`), 무한 루프 방지를 위해 해당 블록을 강제 배치(이 프레임은 Overset 상태 마킹) 후 중단; 이미 블록이 있으면 중단.
     - **`keepWithNext` 역추적**: 마지막으로 담긴 블록(또는 그 마지막 행)이 `keepWithNext === true`이고 아직 남은 본문 블록이 있으며, 현재 프레임에 2개 이상의 블록이 담겼다면 마지막 블록을 빼서 다음 프레임으로 미룬다.
4. **출력 (`TableFragmentSpec[]`)**:
   - 각 프레임 `f`에 대해 `{ frameId, masterRowIndices: [...headerIndices, ...assignedBodyIndices, ...footerIndices], bodyStartRow, bodyEndRow, isOverset }`.
   - 마지막 프레임 이후에도 `cursor < bodyBlocks.length`이면 `oversetAtFrameId = frameIds[last]` 및 `overflowRowCount` 반환.

#### B. 보더 슬라이싱 (`TableBorderStore.sliceByRowIndices`)
- **위치**: [`border-store.ts`](../packages/layout-element/src/engine/border-store.ts)
- 마스터 `TableBorderStore`에서 `masterRowIndices: number[]` (`length = K`)에 해당하는 조각의 `TableBorders`를 추출한다:
  - `v[localR][c] = master.getVFace(masterRowIndices[localR], c)` (`0 <= localR < K`, `0 <= c <= colCount`)
  - `h[0][c] = master.getHFace(masterRowIndices[0], c)` (조각 최상단 선)
  - `h[K][c] = master.getHFace(masterRowIndices[K - 1] + 1, c)` (조각 최하단 선)
  - 내부 수평선 `h[localL][c]` (`1 <= localL < K`):
    - 만약 `masterRowIndices[localL] === masterRowIndices[localL - 1] + 1` (연속 행)이면 `master.getHFace(masterRowIndices[localL], c)`
    - 만약 불연속 경계(예: Header 행 마지막 ↔ 본문 N번째 행, 또는 본문 마지막 ↔ Footer 첫 행)이면: 두 면의 두께가 더 큰 쪽(`maxWidth` 기준, 같으면 상단 행의 하단 면 `masterRowIndices[localL - 1] + 1`)을 선택하여 경계선이 사라지지 않게 보장한다.

#### C. `DocumentEngine` 통합 및 편집 역매핑
- **위치**: [`document-engine.ts`](../packages/layout-element/src/engine/document-engine.ts)
- `DocumentEngine.layout()` 흐름:
  1. 기존 페이지/프레임 엔진 구축 + `_layoutThreads()` (텍스트 스레딩) 실행.
  2. `_layoutTableStories()` 실행:
     - `DocumentData.tableStories` 순회.
     - 각 `tableStory`의 마스터 `TableData` 확보 (`tableStory.table ?? headFrame.tableData`).
     - 마스터 `TableData`를 head 프레임의 `contentWidth` 기준으로 2-Pass 측정 (`resolveTableGrid` + `TextFrameEngine.measureContentHeightMm`).
     - `frameIds` 각 프레임의 `contentHeight`를 수집해 `partitionTableRows` 실행.
     - 각 프레임의 `TableEngine`에 슬라이스된 `TableData` (`children`, `borders: slicedBorders`, `rowSizing: 'natural'`, `colWidths: master.colWidths`)를 주입하고 `layout()` + `buildCellFrameEngines()` 실행.
     - **중요**: 조각 내 셀의 `TextFrameEngine`/`ImageEngine` ID는 마스터 셀과 충돌하지 않도록 런타임 식별 또는 매핑 테이블(`fragmentCellMap: Map<cellFrameId, { storyId, masterRowIndex, masterColIndex }>`)로 추적한다.
- **편집 역매핑 (`commitTableStoryEdit`)**:
  - 사용자가 2페이지(또는 1페이지) 조각의 셀 내용을 수정하거나 `TableStructureEditor`로 행/열/보더를 변경하면:
    - 변경이 발생한 조각이 속한 `tableStory`를 조회.
    - 셀 내용 변경 시: 마스터 `TableData.children[masterRow][masterCol]`에 반영.
    - 구조/보더 변경 시: `masterRowIndices` 역매핑을 통해 마스터 `TableData` 및 마스터 `TableBorderStore`에 반영.
    - 즉시 `_layoutTableStories()`를 재실행하여 전체 페이지로 Push-Forward / Pull-Back 전파.

---

### 4.4 DOM 렌더링 · 인터랙션 · 편집기 UI · Preflight · 에이전트 Ops

1. **DOM 렌더링 (`packages/layout-element/src/components/layout/table.element.ts`)**
   - `TableElement._layoutStructure()`는 `TableEngine.gridResolution`을 그대로 소비한다. `rowHeights`가 `natural`로 계산되면 TR/TD 위치도 자동으로 일치한다.
   - **Overset 인디케이터**: `TableEngine.isOverset`이 `true`인 프레임(또는 `TableStory` 마지막 프레임에 미수용 행이 남은 경우)의 우하단에 텍스트 스레딩 포트와 동일한 시각 규격의 빨간 `+` 포트/오버셋 배지를 표시한다.
   - **스레딩 연결 (`ThreadLinkController` 확장)**: 표 프레임의 out-port `+`를 클릭해 다른 빈 프레임 또는 새 표 프레임을 클릭하면 `DocumentData.tableStories`에 연결(기존 텍스트 스레딩과 동일한 UX).
   - **행 높이 리사이즈 핸들**: `heightMode === 'at-least'`인 행을 사용자가 드래그로 높이를 조절하면 `height`(=`minHeight`)를 갱신한다.

2. **PDF 출력 (`apps/pdf-gen/src/document-pdf/render-pdf.ts`)**
   - `DocumentEngine.layout()` 이후 각 `PageEngine.printPostData`는 이미 해당 페이지에 속한 표 조각의 `table` (`borderEdges`)과 `td` (`backgroundColor`, `diagonals`) 및 셀 내부 `text-frame` `chars`만 방출한다.
   - **검증 포인트**: 표가 프레임 높이를 넘쳐 Overset 상태일 때(분할되지 않은 단일 `exact` 또는 초과 행), PDF에서도 프레임 경계 클리핑(`clipRect`)이 DOM(`overflow: hidden`)과 일치하는지 확인하고 필요 시 `PrintPostData`에 `clipRect`를 반영한다.

3. **`@publix/layout-editor` UI & 피처 게이팅**
   - [`table-ribbon-group.tsx`](../packages/layout-editor/src/components/ribbon/table-ribbon-group.tsx) 및 표 속성 패널/컨텍스트 메뉴에 다음 컨트롤 추가:
     - 선택 행 **높이 모드 토글** (`고정 높이(Exactly)` / `최소 높이(At Least)`) + `최소/고정 높이(mm)` 입력 + `최대 높이(mm)` 입력
     - **머리글 행 수(`headerRowCount`)** / **바닥글 행 수(`footerRowCount`)** 스핀 입력
     - **다음 행과 함께 유지(`keepWithNext`)** / **다음 프레임에서 시작(`breakBefore`)** 토글
     - **표 자동 분할(다음 페이지로 이어붙이기)** 버튼 (Overflow 발생 시 원클릭으로 다음 페이지 생성 또는 기존 프레임에 `TableStory` 연결)
   - 피처 게이팅([`FEATURES.md`](../packages/layout-editor/docs/FEATURES.md)): 필요 시 `tableAutoGrowAndSplit` 플래그로 `NEWSPAPER_PROFILE`에서 UI 진입점만 비노출할 수 있도록 선택적 게이팅(엔진 데이터 해석은 항상 유지).

4. **Preflight 규칙 (`packages/layout-editor/src/lib/preflight/rules/`)**
   - `table-overset` 규칙 신설: `TableEngine.isOverset === true`이거나 `TableStory` tail에 미배치 행이 남았을 때 `error`/`warning`으로 보고하고 해당 프레임으로 내비게이션 연결.
   - 기존 `table-cell-issue` 유지: `heightMode === 'exact'`(또는 `maxHeight` 초과) 셀의 텍스트 넘침을 정확히 보고.

5. **에이전트 Ops (`packages/dto/src/agent/layout-op.schema.ts` & `layout-agent-executor.ts`)**
   - 기존 `table.edit` 스키마에 행 옵션(`setRowOptions`: `heightMode`, `height`, `maxHeight`, `keepWithNext`, `breakBefore`), 표 옵션(`setTableOptions`: `rowSizing`, `headerRowCount`, `footerRowCount`), 및 표 스레드 연결/분할(`table.thread` / `table.split`) op 추가.

---

## 5. 단계별 구현 로드맵 (Work Breakdown Structure)

각 단계는 독립적으로 타입체크와 단위 테스트가 가능하도록 구성한다.

| Phase | 작업 단위 | 수정/생성 파일 (예정) | 선행 조건 |
| :---: | :--- | :--- | :--- |
| **1** | **타입 및 직렬화 계약 확장** | `packages/layout-element/src/types/layout/table.type.ts`<br>`packages/layout-element/src/types/layout/frame.type.ts`<br>`packages/layout-element/src/types/layout/thread.type.ts`<br>`packages/layout-element/src/types/layout/document.type.ts`<br>`packages/layout-element/src/utils/clone-layout-data.ts` | `packages/layout-element/` 수정 승인 |
| **2** | **엔진 행 높이 자동 측정 및 2-Pass 그리드** | `packages/layout-element/src/engine/text-frame-engine.ts` (`measureContentHeightMm`)<br>`packages/layout-element/src/engine/table-row-measure.ts` (신규)<br>`packages/layout-element/src/engine/table-grid-resolver.ts`<br>`packages/layout-element/src/engine/table-engine.ts`<br>`packages/layout-element/src/engine/frame-engine.ts` | Phase 1 |
| **3** | **보더 슬라이싱 및 `TableStoryEngine` 구현** | `packages/layout-element/src/engine/border-store.ts` (`sliceByRowIndices`)<br>`packages/layout-element/src/engine/table-story-engine.ts` (신규)<br>`packages/layout-element/src/engine/document-engine.ts`<br>`packages/layout-element/src/engine/index.ts` | Phase 2 |
| **4** | **DOM 요소 · 오버셋/스레딩 컨트롤러 · 구조 편집 역매핑** | `packages/layout-element/src/components/layout/table.element.ts`<br>`packages/layout-element/src/edit/table-structure-editor.ts`<br>`packages/layout-element/src/edit/thread-link-controller.ts` (또는 표 스레드 브리지)<br>`packages/layout-element/src/edit/edit-manager.ts` | Phase 3 |
| **5** | **PDF 출력 패리티 검증 및 클리핑 보완** | `apps/pdf-gen/src/document-pdf/render-pdf.ts` (필요 시 클리핑 검증)<br>`apps/pdf-gen/src/document-pdf/table-split-pdf.test.ts` (신규) | Phase 3 |
| **6** | **에디터 UI · Preflight · Agent DTO 연동** | `packages/dto/src/agent/layout-op.schema.ts`<br>`packages/layout-editor/src/lib/layout-agent-executor.ts`<br>`packages/layout-editor/src/components/ribbon/table-ribbon-group.tsx`<br>`packages/layout-editor/src/hooks/use-editor-table-actions.ts`<br>`packages/layout-editor/src/lib/preflight/rules/image-rules.ts` (`table-overset`) | Phase 4 |
| **7** | **문서화 갱신** | `packages/layout-element/docs/ENGINE.md`<br>`packages/layout-element/docs/EDITING_TABLE.md`<br>`docs/DTP_INDESIGN_GAP_ANALYSIS.md` | Phase 6 |

---

## 6. 필수 테스트 명세 (Acceptance Test Contract)

모든 신규 로직은 구현과 동시에 아래 테스트 파일을 작성·통과시켜야 한다. **"기존 테스트 통과"는 신규 코드의 증거로 인정하지 않는다.**

1. **`packages/layout-element/src/engine/table-auto-grow.test.ts` (신규)**
   - **CTS Byte-Identity**: `heightMode`/`rowSizing` 미지정 테이블이 기존과 100% 동일한 `rowHeights`·`extractData`·`printPostData`를 산출하는지 검증.
   - **At-Least 확장 및 축소**: `heightMode: 'at-least'`, `height: 8`인 행에 4줄 텍스트 삽입 시 계산 높이가 실제 줄 높이 합 + 패딩과 정확히 일치(수치 검증)하고, 텍스트 삭제 시 다시 `8mm`로 복원되며 `extractData`의 `tr.height`는 `8`로 유지되는지 검증.
   - **Exactly vs maxHeight**: `heightMode: 'exact'` 또는 `maxHeight: 20` 초과 시 행 높이가 고정/상한에 머물고 셀 `overflow > 0`이 유지되는지 검증.
   - **Rowspan 분배**: 2행 병합 셀(`rowspan: 2`)에 긴 텍스트가 들어갈 때, 단일 행 높이를 초과하는 부족분이 마지막 `'at-least'` 행에 정확히 가산되는지 검증.
   - **중첩 요소**: 셀 내부 이미지 및 중첩 테이블에 대해서도 행 높이가 확장되는지 검증.

2. **`packages/layout-element/src/engine/table-story-engine.test.ts` (신규)**
   - **단순 다중 페이지 분할**: 10행 표가 프레임 1(4행) → 프레임 2(4행) → 프레임 3(2행)으로 정확히 분할되고 `oversetAt`이 `undefined`인지 검증.
   - **Header / Footer 반복**: `headerRowCount: 1, footerRowCount: 1` 설정 시 3개 프레임 모두 상단에 머리글 1행, 하단에 바닥글 1행이 반복되고 `TableBorderStore.sliceByRowIndices`가 외곽/내부 보더를 유실 없이 복원하는지 검증.
   - **Rowspan & KeepWithNext 경계**: 프레임 끝에서 `rowspan: 2` 또는 `keepWithNext: true` 행이 걸릴 때 블록 단위로 다음 프레임에 넘겨지는지 검증. 단일 거대 행(프레임보다 큰 행)에서 무한 루프 없이 배치 + `isOverset: true`가 되는지 검증.
   - **Push-Forward & Pull-Back**: 1페이지 셀에 텍스트를 추가해 행이 확장되면 마지막 행이 2페이지로 밀리고, 텍스트를 삭제하면 2페이지 첫 행이 1페이지로 당겨오는지 검증.
   - **후속 페이지 편집 역매핑**: 2페이지 조각의 셀 수정 시 마스터 데이터가 갱신되고 전체 체인이 일관되게 재계산되는지 검증.

3. **`apps/pdf-gen/src/document-pdf/table-split-pdf.test.ts` (신규)**
   - 2페이지 분할 + `headerRowCount: 1` + `heightMode: 'at-least'` 문서를 `DocumentEngine` → `printPostData` → `pdf-lib` PDF로 생성하여, 각 페이지 PDF에 해당 조각의 텍스트 글리프·보더 스트로크·배경 사각형이 정확한 페이지에 출력되는지 검증.

4. **`packages/layout-editor/src/lib/preflight/rules/table-overset.test.ts` (신규)**
   - `natural` 모드 표의 높이 초과 및 `TableStory` tail 미수용 시 `table-overset` 이슈가 검출되고 `selectableFrameId`가 정확히 지정되는지 검증.

---

## 7. 착수 전 체크리스트

- [ ] 사용자에게 `packages/layout-element/` 수정 범위 및 본 계획서 승인 요청
- [ ] Phase 1~3 완료 시 `packages/layout-element`에서 `pnpm tsc --noEmit` 및 신규 엔진 테스트 실행
- [ ] Phase 5에서 `apps/pdf-gen` 빌드/테스트 의존성(`packages/layout-element` 소스 vs `dist/` 소비 경로) 확인 후 실행
- [ ] 최종 완료 전 루트 `pnpm tsc --noEmit` 및 관련 전체 `vitest run` 통과 확인
