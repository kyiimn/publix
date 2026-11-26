# 눈금자 · 사용자 가이드선 · 스마트 가이드 설계 및 구현 명세

> **작성일:** 2026-11-26  
> **관련 과제:** [DTP_INDESIGN_GAP_ANALYSIS.md §3.5](./DTP_INDESIGN_GAP_ANALYSIS.md#35-스마트-가이드-및-사용자-가이드선눈금자)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor` (및 호스트 프로파일 `apps/cts/layout`)  
> **승인 상태:** `packages/layout-element/` 수정 사용자 승인 완료 (단, `RULES.md` 및 본 명세의 계약 준수 필수)

---

## 0. 구현 원칙 및 절대 금지 사항 (Mandatory Engineering Rules)

본 문서는 **그린필드 에이전트가 추가 질문 없이 즉시 프로덕션 수준으로 착수**할 수 있도록 작성된 설계·구현 명세이다. 작업자는 아래 4가지 원칙을 예외 없이 준수해야 한다.

1. **근사 구현(Approximation) 금지**
   - 고정 DPI(`96dpi`), 임의 px 오프셋 보정, CSS `transform: scale()`을 무시한 좌표 역산, `screenPxToMm` 반올림 오차를 방치한 대충 맞춤을 금지한다.
   - 눈금자 틱, 가이드선 위치, 스마트 가이드 스냅 및 오버레이 선분은 반드시 실제 `LayoutPageElement.getBoundingClientRect()`, `LayoutPageElement.ppm`, `previewScale`, 그리고 엔진의 `mm` 단일 소스 좌표계에서 **1:1로 일치**해야 한다.

2. **중복 구현(Duplication) 금지**
   - `LayoutEditController`의 이동 스냅(`_snapAbsolutePosition`), 리사이즈 스냅(`_snapAbsoluteResize`), `InsertController`의 절대 그리기 스냅이 각자 후보 수집·거리 비교 로직을 중복 작성하는 것을 **엄격히 금지**한다. 반드시 단일 순수 모듈(`packages/layout-element/src/edit/snap-engine.ts`)을 공유한다.
   - 눈금자 좌표 투영/틱 계산(`ruler-geometry.ts`), 가이드선 정규화(`normalizePageGuides`), SVG 오버레이 유틸 역시 단일 헬퍼로 작성한다.

3. **테스트 통과용 땜질·우회 구현(Test-Gaming / Shallow Implementation) 금지**
   - 특정 테스트 케이스의 좌표/숫자만 맞추는 분기, 실제 DOM·엔진·스냅 파이프라인을 타지 않는 mock 전용 우회 경로, 실패 회피를 위한 assertion 완화(`toBeCloseTo` 범위 과도 확대, `it.skip`, 하드코딩)를 **엄격히 금지**한다.
   - 모든 요구사항은 실제 사용자 인터랙션(절대 그리기, 드래그 이동, 8방향 리사이즈 + `Shift` 비례 제한, 회전 프레임, 걸침 드래그, 줌 배율 변경, 스크롤, Undo/Redo, 마스터 편집 컨텍스트, 인쇄 비출력)까지 end-to-end로 동작하는 **근본적 구현**이어야 한다.

4. **기존 계약 보존**
   - **`static` 모드 무변경**: 정적(`static`) 프레임의 이동/리사이즈/그리기(`_snapPreviewToGrid`, `snapMmToGrid`)는 기존 단/라인 그리드 스냅을 그대로 유지한다. 스마트 가이드 및 사용자 가이드선 스냅은 **`absolute` 모드에 한정**한다.
   - **`omit-when-empty` & Byte-Identity**: `guides`를 사용하지 않는 기존 CTS 문서는 `normalizeDocumentData()` 및 `PageEngine.extractData` 왕복 시 `guides` 키를 절대 방출하지 않는다.
   - **Z-Index & Barrels & TypeScript Strict**: `RULES.md#code-standards`, `RULES.md#barrels`, `RULES.md#z-index`를 준수한다.

---

## 1. 핵심 정책 요약

| 항목 | 결정 사항 |
| :--- | :--- |
| **적용 모드** | **절대(`absolute`) 모드 전용** (절대 그리기, 이동, 8방향 리사이즈). `static` 모드는 기존 단/라인 그리드 스냅 유지. |
| **스냅 전역 토글** | 기존 `EditManager.snapEnabled` 연동 (`false`면 모든 스냅 비활성). |
| **눈금자 표시 범위** | **평상시**: 현재 포커스된 면(`effectiveActivePageId`)에 해당하는 구간만 눈금 표시.<br>**걸침 드래그 중**: 소유 면 + 걸침이 발생(진입)하게 되는 모든 면의 눈금을 동시 표시. |
| **눈금자 토글 UI** | 좌측 툴바([editor-mode-toolbar.tsx](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx))의 "안내선 표시"(`showPlaceholderBorders`) 토글 위치에 **"눈금자 표시"(`showRulers`)** 토글 추가 + `EditorMetadata.showRulers` 저장. |
| **가이드선 표시 연동** | 좌측 툴바 **"안내선 표시"(`showPlaceholderBorders`)** 토글과 연동 (`false`면 사용자 가이드선 숨김 + 스냅 후보에서 제외, 데이터는 보존). |
| **피처 게이팅** | `LayoutEditorFeatures.rulersAndGuides` 추가: `NEWSPAPER_PROFILE: false`(CTS 숨김), `DTP_PROFILE: true`, **`DEFAULT_FEATURES: true`**(개발 중인 현행 라우트에서 기본 노출). |

---

## 2. 데이터 모델 및 직렬화 계약 (`packages/layout-element`)

### 2.1 `PageGuide` 타입 정의
대상 파일: [page.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/page.type.ts)

```ts
/**
 * 페이지 로컬 사용자 가이드선 정의 (비인쇄 편집 보조 데이터).
 */
export type PageGuide = {
  /** 가이드선 고유 식별자 (편집·삭제·Undo 추적용) */
  id: string;
  /** 'x' = 세로 가이드선 (X 좌표 고정), 'y' = 가로 가이드선 (Y 좌표 고정) */
  axis: 'x' | 'y';
  /** 페이지 trim 좌상단 (0, 0) 기준 위치 (mm). 음수/초과값(도련·여백 영역) 허용 */
  offsetMm: number;
  /** 잠금 여부. true일 때만 방출 (omit-when-falsy) */
  locked?: boolean;
};
```

`PageData`에 다음 필드를 추가한다:
```ts
/** 사용자 가이드선 목록. 비어 있거나 미사용 시 생략 (omit-when-empty). */
guides?: PageGuide[];
```

* **좌표 원점**: 항상 페이지 trim 좌상단 `(0, 0)` 기준 `mm` 단위다. (페이지 padding이나 bleed를 더하거나 빼지 않는다 — 도련 영역 위의 가이드선은 음수 또는 `> width`/`height`가 될 수 있다.)
* **소수점 정밀도**: 저장·커밋 시 `Math.round(offsetMm * 100) / 100` (0.01mm 단위)으로 정규화한다.

### 2.2 정규화 & 추출 (`normalizeDocumentData` · `PageEngine`)
1. **[document.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/document.type.ts)**:
   - 순수 헬퍼 `normalizePageGuides(raw: unknown): PageGuide[] | undefined`를 구현한다.
     - 배열이 아니거나 유효 엔트리가 0개이면 `undefined` 반환.
     - 각 엔트리에서 `axis === 'x' || axis === 'y'`, `Number.isFinite(offsetMm)` 검증 후 통과 항목만 채택.
     - `id`가 비문자열/빈 문자열이거나 페이지 내 중복 id면 결정적/유일 id 보정.
     - `locked === true`일 때만 `locked: true` 포함 (`false`/`undefined`면 키 생략).
   - `normalizeDocumentData()`의 페이지 루프(현재 bleed/마스터 정규화 지점)와 마스터 슬롯(`masters[].pages[]`) 정규화 모두에 동일 `normalizePageGuides`를 적용한다.
   - `guides`가 `undefined`이면 페이지 객체에서 `guides` 키를 `delete`하여 기존 문서의 byte-identity를 보장한다.
2. **[page-engine.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/engine/page-engine.ts)**:
   - `set data(d: PageData)`: `guides` 변경이 `geomChanged`(그리드/generation 무효화)를 불필요하게 유발하지 않도록 유지한다.
   - `extractData`: `bleed*`, `detachedMasterFrameIds`와 동일한 방식으로 `guides`를 구조분해한 뒤 `guides && guides.length > 0`일 때만 `{ guides }`를 방출한다 (`omit-when-empty`).
3. **인쇄 경로 무영향**: `apps/pdf-gen` 및 `printPostData`는 `PageData.guides`를 소비하지 않는다.

---

## 3. 통합 스냅 엔진 및 스마트 가이드 (`packages/layout-element/src/edit/snap-engine.ts`)

### 3.1 단일 순수 모듈 설계
기존 [layout-edit-controller.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/edit/layout-edit-controller.ts#L3055-L3245)의 `_snapAbsolutePosition`·`_snapAbsoluteResize` 인라인 로직을 제거하고, 순수 함수 모듈 `snap-engine.ts`를 신설한다.

#### 3.1.1 타입 정의
```ts
export type SnapSource =
  | 'grid'          // 부모 컬럼 x1/x2, 라인 경계, contentHeight
  | 'guide'         // PageData.guides 사용자 가이드선
  | 'sibling'       // 형제 프레임 엣지/중앙선
  | 'page-center'   // 페이지 trim 정중앙 (width/2, height/2)
  | 'margin-center';// 편집 여백 박스 중앙

export type SnapLineCandidate = {
  /** 스냅 기준 좌표 (컨테이너 로컬 mm) */
  valueMm: number;
  source: SnapSource;
  /** 스마트 가이드 선분 시각화용 수직/수평 교차축 범위 (페이지 로컬 mm). grid는 보통 시각화 생략 */
  segmentStartMm?: number;
  segmentEndMm?: number;
  /** 동일 거리 tie-break 우선순위: guide(3) > sibling/center(2) > grid(1) */
  priority: number;
};

export type SnapCandidateSet = {
  x: SnapLineCandidate[];
  y: SnapLineCandidate[];
};

export type ActiveSmartGuide = {
  axis: 'x' | 'y';
  /** 페이지 로컬 mm (LayoutPageElement SVG 오버레이 렌더링 좌표) */
  posMm: number;
  /** 선분 시작~끝 (페이지 로컬 mm). 페이지 전체 관통이면 0 ~ page.height/width */
  startMm: number;
  endMm: number;
  source: Exclude<SnapSource, 'grid'>;
};
```

#### 3.1.2 스냅 후보 수집 (`collectAbsoluteSnapCandidates`)
호출 시점: 드래그/리사이즈/절대 그리기 시작 시 1회 수집하여 캐시한다 (걸침 드래그로 타깃 페이지가 바뀌면 해당 페이지 후보를 지연 캐시).

* **좌표계 통일 (중요)**:
  - `FrameData`가 **페이지 직계 자식**(`parentModel === page.model`)인 경우: 프레임의 `left`/`top`은 **콘텐츠(패딩) 기준이 아니라 페이지 로컬 좌표 기준인지 반드시 기존 엔진 좌표를 확인**할 것!
    - *주의*: [layout-edit-controller.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/edit/layout-edit-controller.ts#L2920-L2968) 및 [page-engine.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/engine/page-engine.ts) 기준으로 페이지 직계 자식의 `parentModel.columnCoords`·`left`/`top` 좌표 원점과 `PageData.guides`의 trim `(0, 0)` 원점 간의 `paddingLeft`/`paddingTop` 오프셋 차이를 정확히 확인하고 변환 함수를 단일 소스로 둘 것. (근사 금지: `PageEngine` / `FrameEngine`의 `relLeft`/`absLeft` 정의를 직접 확인하여 가이드의 trim 기준 mm와 프레임 좌표계 간 오프셋 0mm 오차를 보장해야 한다.)
  - `FrameData`가 **컨테이너 프레임 내부 자식**인 경우:
    - 부모 그리드(`columnCoords`, `lineHeight`, `contentHeight`) 후보는 부모 로컬 기준.
    - 형제 프레임 후보는 동일 부모 내 비숨김(`visible !== false`) 형제 기준.
    - 페이지 가이드선·페이지 중앙선 후보는 부모 컨테이너의 페이지 오프셋(`parentEngine.absTransform` 또는 `absLeft/absTop + padding`)을 빼서 부모 로컬 mm로 변환해 후보에 편입한다. (회전된 부모 컨테이너 내부에서는 페이지 축 정렬 가이드선 스냅이 의미 없으므로 부모 회전각 ≠ 0이면 페이지 가이드선은 제외하고 부모 그리드/형제만 사용.)

* **후보 목록**:
  1. **부모 그리드 (`source: 'grid'`, `priority: 1`)**:
     - X: `col.x1`, `col.x2` (기존 `_snapAbsolutePosition` / `_snapAbsoluteResize`와 동일)
     - Y: `baseY + lineHeight * i`, `parentModel.contentHeight` (기존과 동일)
  2. **사용자 가이드선 (`source: 'guide'`, `priority: 3`)**:
     - `guidesVisible === true` (`EditManager.showPlaceholderBorders`) AND `smartGuidesEnabled === true`일 때만 편입.
     - 페이지 전체 관통(`0 ~ page.height` / `0 ~ page.width`)으로 시각화 가능 (또는 이미 그려진 가이드선 강조).
  3. **스마트 가이드 (`smartGuidesEnabled === true`일 때만 편입, `priority: 2`)**:
     - **형제 프레임 (`source: 'sibling'`)**:
       - 대상: 동일 부모 아래 `visible !== false`인 모든 프레임(`static` + `absolute` 모두 포함, 마스터 투영 프레임 포함).
       - 제외: 드래그/리사이즈 중인 자기 자신, 다중 선택 동반 이동 프레임 전체, lockup 동반 이동 멤버 전체.
       - 좌표: 형제 프레임의 `rotation`이 0이면 `[left, left + width/2, left + width]` / `[top, top + height/2, top + height]`. 회전 프레임이면 `engine.rotatedAabbOf()`의 AABB 기준 3선(`minX, centerX, maxX` / `minY, centerY, maxY`).
       - `segmentStartMm` / `segmentEndMm`: 형제 프레임의 교차축 범위(시각화 시 대상 프레임과 형제 프레임을 잇는 union min~max 선분으로 계산).
     - **페이지 중앙 (`source: 'page-center'`)**: `page.width / 2`, `page.height / 2`.
     - **여백 박스 중앙 (`source: 'margin-center'`)**: `paddingLeft + editableWidth / 2`, `paddingTop + editableHeight / 2` (페이지 중앙과 값이 같으면 중복 제거).

#### 3.1.3 스냅 연산 3종
1. **`snapAbsoluteMove(rectMm, candidates, thresholdMm)`**:
   - 대상 X 3선: `left`, `centerX = left + width / 2`, `right = left + width`
   - 대상 Y 3선: `top`, `centerY = top + height / 2`, `bottom = top + height`
   - X축·Y축 각각 `|target - candidate.valueMm| <= thresholdMm` 인 후보 중 최소 거리(동거리 시 `priority` 높은 순) 1개 채택.
   - 크기는 절대 변경하지 않고 `left`, `top`만 보정.
   - **다중 매칭 시각화**: 스냅 보정된 최종 `rectMm`에 대해, 3선(`left/center/right`, `top/center/bottom`) 중 `|선 - candidate.valueMm| < 1e-4`로 정확히 일치하는 모든 스마트/가이드 후보를 `activeGuides`로 반환하여 동시에 여러 정렬선이 표시되게 한다 (예: 좌측 엣지와 우측 엣지가 동시에 다른 프레임들과 맞물릴 때 양쪽 다 표시).
   - **회전 프레임 이동**: 이동 중인 프레임이 회전(`rotation !== 0`)된 경우, 스켈레톤 rect가 아닌 `rotatedAabbOf()` 기준 AABB `(aabbLeft, aabbTop, aabbW, aabbH)`로 스냅을 계산한 뒤, 스냅 델타 `(snappedAabbLeft - aabbLeft, snappedAabbTop - aabbTop)`를 스켈레톤 `left/top`에 가산한다.

2. **`snapAbsoluteResize(handle, startRectMm, currentRectMm, candidates, thresholdMm, options)`**:
   - **8방향 핸들 전체 지원** (기존 코드의 `nw/ne/sw/se` 누락 보완!):
     - `'left' | 'right'`: X축 해당 엣지 1개만 스냅 (`width` 최소값 `minW` 보장, 대변 고정).
     - `'top' | 'bottom'`: Y축 해당 엣지 1개만 스냅 (`height` 최소값 `minH` 보장, 대변 고정).
     - `'nw' | 'ne' | 'sw' | 'se'`:
       - 자유 비율(`!aspectRatio`): 조작 중인 X 엣지(`left` or `right`)와 Y 엣지(`top` or `bottom`)를 각각 독립 스냅.
       - `Shift` 비율 유지(`aspectRatio > 0`): X 엣지와 Y 엣지 각각의 최소 스냅 거리(`distX`, `distY`)를 비교해 더 가까운 1개 축만 스냅하고, 다른 축은 `aspectRatio`로 재산출한 뒤 부모 클램프 범위 내에 있는지 확인한다.
   - 기존 `_finalizeAbsoluteResize`가 부모 경계 클램프를 수행하므로, 스냅 결과가 클램프된 경우 실제 확정 좌표를 반영한다.

3. **`snapAbsoluteInsert(phase, pointOrRectMm, candidates, thresholdMm)`**:
   - **`InsertController` 전용**:
     - `mousedown` 시작점 결정 시: 시작 `(x, y)`를 후보에 스냅해 정확한 출발점 확보.
     - `mousemove` 드래그 프리뷰(`_updatePreview`): 시작점(고정) 대비 끝점 `(endX, endY)`를 후보에 스냅하여 프리뷰 박스 px와 활성 스마트 가이드 선을 즉시 갱신.
     - `mouseup` 커밋(`_finishInsert`): 프리뷰에서 계산된 스냅 결과를 그대로 확정(`left/top/width/height`)해 **프리뷰 ≡ 커밋**을 100% 보장한다 (기존 `Math.round(... * 100) / 100` 반올림 시 스냅 좌표가 어긋나지 않도록 유의).

### 3.2 `LayoutEditController`의 다중 선택 및 걸침 드래그 연동
1. **다중 선택 / Lockup 드래그**:
   - 이동 중인 프레임 집합의 **union 바운딩 박스**를 기준으로 스냅 델타 1회를 계산하여 모든 동반 멤버에 동일 델타를 적용하거나, 앵커 프레임 기준으로 스냅한다. (DTP 표준: 다중 선택·lockup은 그룹 전체의 외곽/중앙선 기준 스냅이 가장 예측 가능함 — union bbox 기준 권장.)
   - 이동 중인 모든 멤버를 `excludeIds`에 넣어 자기 자신의 잔상 위치에 스냅되지 않게 한다.
2. **걸침 드래그 면 상태 추적 (`dragPageSpanChange`)**:
   - `LayoutEditController`는 이미 `_resolveCrossPageDragFromRect` / `_spanDragPreviewRect` / `_transientOverlayPage`를 통해 드래그 중 프레임이 걸치거나 진입한 타깃 면을 판정하고 있다.
   - `mousemove` 중 현재 드래그/리사이즈/절대 그리기 중인 프레임이 차지하는 페이지 ID 집합(예: 소유 면 + 걸친 모든 타깃 면)을 산출하고, 직전 집합과 달라졌을 때만 `EditManager`를 통해 `dragPageSpanChange` 이벤트를 발화한다.
   - `mouseup` / `ESC` / 취소 시에는 빈 배열 `[]`로 `dragPageSpanChange`를 발화하여 눈금자를 즉시 포커스 면 단독 표시로 복귀시킨다.
   - 걸침 드래그 중 스마트 가이드/사용자 가이드선 스냅: 커서 또는 이동 박스가 속한 각 면의 후보를 평가하며, 매칭된 스마트 가이드 선은 해당 `LayoutPageElement`의 오버레이에 렌더링한다.

---

## 4. 오버레이 렌더링 & Z-Index 규약 (`packages/layout-element`)

### 4.1 `defaults.ts` Z-Index 상수
대상 파일: [defaults.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/constants/defaults.ts)

기존 UI 오버레이 대역(`99988`~`99999`) 및 `RULES.md#z-index` 계약을 준수해 다음 상수를 추가한다:
```ts
/** 예약: 사용자 가이드선 오버레이 (페이지 로컬, 콘텐츠 위·lockup/핸들 아래) z-index */
export const Z_INDEX_USER_GUIDE = 99986;

/** 예약: 스마트 가이드 스냅 선 오버레이 (페이지 로컬, 드래그 중 가시성 확보) z-index */
export const Z_INDEX_SMART_GUIDE = 99987;
```
(`RULES.md#z-index` 문서의 예약 표에도 필요 시 동기화 기록한다.)

### 4.2 `LayoutPageElement` Shadow DOM SVG 레이어
대상 파일: [page.element.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/components/layout/page.element.ts)

기존 `_ensureThreadConnectorLayer()`([L1076-L1099](file:///home/kyiimn/Projects/publix/packages/layout-element/src/components/layout/page.element.ts#L1076-L1099)) 및 `updateLockupBoxOverlay()` 패턴을 따른다.

1. **사용자 가이드선 레이어 (`_userGuideLayerEl: SVGSVGElement | null`)**:
   - 속성: `data-user-guides`, `pointer-events: none`, `overflow: visible`, `z-index: ${Z_INDEX_USER_GUIDE}`.
   - 표시 조건: `this._visibleGuide === true` AND `this._guides.length > 0`일 때만 렌더링 (그 외에는 레이어 비움/제거).
   - 스타일: 일반 페이지 가이드선은 시안 실선(예: `#06b6d4`, `stroke-width: 1px`, `vector-effect: non-scaling-stroke` — 줌 배율과 무관하게 항상 선명한 1px 유지), 잠긴 가이드선(`locked: true`)은 구분 색상/대시(예: `#0891b2` 점선 또는 얇은 자물쇠 시각 구분), 드래그/선택 강조 중 가이드선은 진한 강조색.
   - 렌더링 범위: trim `(0, 0) ~ (width, height)` 기준, 유효 bleed가 있으면 bleed 바깥 변까지 연장(`-bleedLeft ~ width + bleedRight` 등) 또는 페이지 외곽을 약간 넘지 않고 깔끔히 trim+bleed 경계에 맞춤.

2. **스마트 가이드 레이어 (`_smartGuideLayerEl: SVGSVGElement | null`)**:
   - 속성: `data-smart-guides`, `pointer-events: none`, `overflow: visible`, `z-index: ${Z_INDEX_SMART_GUIDE}`.
   - API: `setSmartGuides(guides: ReadonlyArray<ActiveSmartGuide>): void` (빈 배열이면 즉시 자식 제거).
   - 스타일: 마젠타(예: `#ec4899`, `stroke-width: 1px`, `vector-effect: non-scaling-stroke`), `source === 'page-center' || source === 'margin-center'`는 대시(`stroke-dasharray: 4 3`), `source === 'sibling'`은 해당 형제 프레임과 대상 프레임의 union 구간(`[startMm, endMm]`)만 잇는 실선 + 양끝 작은 틱.

3. **인쇄 비출력 (`@media print`)**:
   - `_applyStyle()` ([page.element.ts L765](file:///home/kyiimn/Projects/publix/packages/layout-element/src/components/layout/page.element.ts#L765))의 `@media print` 규칙에 `[data-user-guides], [data-smart-guides]`를 추가하여 브라우저 인쇄 시 절대 출력되지 않게 한다:
     ```css
     @media print { [data-margin-guide], [data-bleed-trim], [data-bleed-box], [data-user-guides], [data-smart-guides] { display: none !important; } }
     ```

4. **중요 — Shadow DOM Stacking & Pointer-Events 분리**:
   - `LayoutPageElement._shadowRoot` 내부의 고순위 `z-index` SVG 레이어는 `<slot>` 내부 프레임의 리사이즈 핸들보다 위에서 그려진다. 따라서 위 두 SVG 레이어는 **반드시 `pointer-events: none`**을 유지해야 하며, 사용자 가이드선 마우스 조작(생성·이동·삭제)은 아래 §6의 전용 인터랙션 규칙으로 처리해 프레임 편집과 절대 충돌하지 않도록 한다.

---

## 5. `EditManager` 공개 API 및 이벤트 계약 (`packages/layout-element`)

대상 파일: [edit-manager.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/edit/edit-manager.ts)

1. **피처 플래그 연동 프로퍼티**:
   - `get smartGuidesEnabled(): boolean` / `set smartGuidesEnabled(value: boolean)` (기본값 `true`).
   - `false`일 때(예: `NEWSPAPER_PROFILE`):
     - `absolute` 스냅은 기존 부모 그리드(`grid`)만 수행하고 `sibling`/`page-center`/`margin-center`/`guide` 후보는 제외.
     - 스마트 가이드 오버레이를 생성하지 않음.

2. **이벤트 타입 확장 (`EditManagerEventType`)**:
   - `'dragPageSpanChange'`: `{ pageIds: string[] }` — 드래그/리사이즈/절대 그리기 중 관여 중인 페이지 ID 목록 (평상시 `[]`).
   - `'pageGuidesChange'`: `{ pageId: string; guides: PageGuide[] }` — `updatePageGuides()`로 페이지 가이드가 변경되었을 때 발행 (호스트 Undo 스냅샷 및 상태 동기화용).

3. **가이드선 CRUD 메서드 (`updatePageGuides`)**:
   - `updatePageGuides(pageId: string, guides: PageGuide[]): void`
   - 단일 소스 원칙: DOM `LayoutPageElement.guides` + `PageEngine.data.guides` + `DocumentEngine.data` 동기화.
   - `guides` 배열을 `normalizePageGuides` 규칙대로 정규화(`omit-when-empty`)한 뒤 해당 `LayoutPageElement`에 반영하고 `_dispatchPageGuidesChange`를 발화한다.
   - `LayoutDocumentElement.data` 추출(`readElementDataSafe`) 시 즉시 반영되어 `pushSnapshot()`으로 Undo/Redo가 완결된다.
   - **주의**: 마스터 편집 컨텍스트(`editingContext.kind === 'master'`)에서 `LayoutDocumentElement`가 마스터 슬롯을 페이지 뷰로 투영해 편집할 때도, 해당 슬롯 `LayoutPageElement`의 `id`로 동일하게 동작하고 `readMergedDocumentData()`를 통해 마스터 데이터(`masters[].pages[]`)에 보존되어야 한다. (기존 마스터 뷰 동기화 경로 [layout-editor.tsx](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/layout-editor.tsx) 확인 필수!)

4. **모든 스냅 오버레이 일괄 해제 (`clearSmartGuides`)**:
   - `LayoutDocumentElement` 내 모든 마운트된 `LayoutPageElement`의 `setSmartGuides([])`를 호출.
   - `mouseup`, `ESC`, `modeChange`, `reset()` 시 반드시 호출해 잔류 가이드선이 화면에 남지 않게 한다.

---

## 6. 눈금자 · 가이드선 UI 및 인터랙션 (`packages/layout-editor`)

### 6.1 피처 게이팅 (`features.ts`)
대상 파일: [features.ts](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/features/features.ts)

```ts
export type LayoutEditorFeatures = {
  // ...기존 필드
  /** 눈금자, 사용자 가이드선, 스마트 가이드 UI 및 스냅 기능 */
  rulersAndGuides?: boolean;
};

export const NEWSPAPER_PROFILE: LayoutEditorFeatures = {
  pages: false,
  crossPageSpan: false,
  bleed: false,
  masterPages: false,
  absoluteInsertDefault: false,
  rulersAndGuides: false,
};

export const DTP_PROFILE: LayoutEditorFeatures = {
  pages: true,
  crossPageSpan: true,
  bleed: true,
  masterPages: true,
  absoluteInsertDefault: true,
  rulersAndGuides: true,
};

export const DEFAULT_FEATURES: LayoutEditorFeatures = {
  pages: true,
  crossPageSpan: true,
  bleed: true,
  masterPages: true,
  absoluteInsertDefault: false,
  rulersAndGuides: true, // 개발 중인 현행 라우트에서 기본 노출
};
```
* `LayoutEditor`는 `editManager.smartGuidesEnabled = resolvedFeatures.rulersAndGuides`를 동기화한다.
* `resolvedFeatures.rulersAndGuides === false`이면:
  1. 좌측 툴바의 눈금자 토글 버튼을 **조건부 렌더링으로 비노출**한다 (`FEATURES.md` §4 준수 — CSS hidden 금지).
  2. `CanvasRuler` 컴포넌트를 마운트하지 않는다.
  3. 가이드선 드래그/편집 리스너를 비활성화하고 `LayoutPageElement` 가이드 표시/스냅도 억제한다.
* [features.test.ts](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/features/features.test.ts) 및 [web-mcp-bridge.test.ts](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/lib/web-mcp-bridge.test.ts) 등 프로파일 스냅샷 검증 테스트를 함께 갱신한다.

### 6.2 좌측 툴바 및 메타데이터 (`EditorModeToolbar` · `EditorMetadata`)
1. **[editor-metadata.ts](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/lib/editor-metadata.ts)**:
   - `EditorMetadata`에 `showRulers?: boolean;` 추가.
   - 사용자 가이드선 표시 여부는 별도 키를 두지 않고 기존 `showPlaceholderBorders`와 연동한다.
2. **[layout-editor.tsx](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/layout-editor.tsx)**:
   - `const [showRulers, setShowRulers] = React.useState(initialEditorMetadata?.showRulers ?? true);`
   - `getEditorMetadata()` 반환값에 `showRulers` 포함.
3. **[editor-mode-toolbar.tsx](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx)**:
   - `showPlaceholderBorders`("안내선 표시") 토글 바로 위(또는 아래)에 **`showRulers`("눈금자 표시")** 토글 버튼 추가 (`lucide-react` `Ruler` 아이콘 사용, `useEditorFeatures().rulersAndGuides`가 `true`일 때만 렌더링).
   - "안내선 표시"(`showPlaceholderBorders`) 툴팁을 현재 동작에 맞게 갱신: `"안내선 표시 (켜짐: 여백·도련·사용자 가이드선·빈 테두리 표시 / 꺼짐: 숨김)"`.

### 6.3 2×2 뷰포트 레이아웃 (`previewRef`)
대상: [layout-editor.tsx](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/layout-editor.tsx#L3141-L3168)

`previewRef` 컨테이너 내부를 `resolvedFeatures.rulersAndGuides && showRulers` 여부에 따라 2×2 CSS Grid로 구성한다 (눈금자 두께 상수 예: `RULER_THICKNESS_PX = 20`):

```text
┌──────────┬────────────────────────────────────────┐
│ Corner   │ Top Horizontal Ruler (20px height)     │
│ (20×20)  │ (overflow: hidden, pointer-interactive) │
├──────────┼────────────────────────────────────────┤
│ Left     │ previewScrollRef                       │
│ Vertical │ (overflow: auto, p-4, ZoomBar /        │
│ Ruler    │  ThreadStatusChip 기존 위치 유지)      │
│ (20px w) │                                        │
└──────────┴────────────────────────────────────────┘
```
* **중요**: `ZoomBar`와 `ThreadStatusChip`은 `previewRef` 기준 absolute 우하단/좌하단 배치이므로, 좌측 눈금자(20px)와 겹치지 않도록 `ThreadStatusChip` 또는 캔버스 오버레이 오프셋을 확인한다 (`previewRef` 안에서 눈금자 옆 캔버스 영역 래퍼를 두고 그 안에 `previewScrollRef` + `ZoomBar` + `ThreadStatusChip`을 배치하면 기존 좌표/여백이 전혀 깨지지 않는다!).
  - 즉 `grid`의 우하단 셀을 `relative` 래퍼로 두고 그 안에 `previewScrollRef`, `ZoomBar`, `ThreadStatusChip`을 넣으면 `ThreadStatusChip`(`left-6 bottom-6`)이 좌측 눈금자를 가리지 않는다.

### 6.4 눈금자 기하 및 렌더링 (`ruler-geometry.ts` · `canvas-ruler.tsx`)

#### 6.4.1 표시 대상 면 규칙 (핵심 요구사항)
1. **활성 표시 면 집합 (`visibleRulerPageIds`) 계산**:
   - `dragSpanPageIds.length > 0` (걸침 드래그 중): `dragSpanPageIds` 전체 (소유 면 + 걸침 진입 면).
   - `dragSpanPageIds.length === 0` (평상시): `effectiveActivePageId !== null ? [effectiveActivePageId] : []`.
2. **투영 좌표 계산 (`computeRulerSegments`)** — 순수 함수로 분리:
   - 입력: `visibleRulerPageIds`, 각 `LayoutPageElement`의 `getBoundingClientRect()`, `ppm`, `previewScale`, `bleed`, 그리고 눈금자 트랙 DOM의 `getBoundingClientRect()`.
   - **수평 눈금자 세그먼트 (`RulerSegment`)**:
     - 각 대상 면마다:
       - `originPx = pageRect.left - rulerRect.left` (면의 `0mm` trim 좌측 끝의 눈금자 내 화면 px 위치)
       - `pxPerMm = pageEl.ppm * previewScale` (실제 렌더 비율 — 근사 금지!)
       - `pageWidthMm = pageData.width`
       - 유효 구간 `[originPx - bleedLeft * pxPerMm, originPx + (pageWidthMm + bleedRight) * pxPerMm]`을 눈금자 뷰포트 `[0, rulerWidth]`로 클리핑.
     - 세그먼트 내부는 밝은 배경 + 눈금 + mm 숫자(`0`, `10`, `20`...)를 그리고, 세그먼트 밖(패스트보드/거터/비포커스 면 구간)은 `bg-muted` 비활성 배경으로 비워둔다.
   - **수직 눈금자 세그먼트 (겹침 병합 규칙)**:
     - 스프레드에서 좌/우 면이 동일 Y행(`Math.abs(segA.originPx - segB.originPx) < 1` && `Math.abs(segA.lengthMm - segB.lengthMm) < 0.1`)에 놓여 있으면, 좌측 세로 눈금자에서는 Y 구간이 중복되므로 **1개의 세그먼트로 병합**하여 눈금 숫자가 겹쳐 뭉개지지 않게 한다.
     - 서로 다른 Y위치(예: 세로 배치나 높이가 다른 페이지 간 걸침)인 경우에만 각 세그먼트가 겹치지 않는 범위로 클리핑해 표시한다.
3. **배율 적응형 눈금 간격 (`selectRulerStepMm(pxPerMm)`)**:
   - 메이저 눈금 간 최소 화면 간격 `MIN_MAJOR_LABEL_PX = 40` 기준으로 단계 선택:
     - `pxPerMm >= 18` → 메이저 `5mm`, 미디엄 `1mm` (서브 `0.5mm`)
     - `pxPerMm >= 8` → 메이저 `10mm`, 미디엄 `5mm`, 마이너 `1mm`
     - `pxPerMm >= 3.5` → 메이저 `20mm`, 미디엄 `10mm`, 마이너 `2mm`
     - `pxPerMm >= 1.5` → 메이저 `50mm`, 미디엄 `10mm`, 마이너 `5mm`
     - 그 미만 → 메이저 `100mm`, 마이너 `20mm`
   - `Canvas 2D`에 `window.devicePixelRatio` 스케일링(`dpr`)을 적용해 레티나/고DPI 모니터에서도 1px 라인이 흐려지지 않게 그린다.
4. **동기화 트리거**:
   - `previewScrollRef`의 `scroll` 이벤트 (`rAF` 스로틀/디바운스 없이 즉시 `requestAnimationFrame` 1회 스케줄), `ResizeObserver`, `previewScale` 변경, `effectiveActivePageId` 변경, `dragSpanPageIds` 변경, 문서 레이아웃 변경 시 눈금자를 재렌더한다.
   - 눈금자 위에는 해당 면에 등록된 **사용자 가이드선의 위치 마커/핸들(작은 삼각형/눈금 틱)**도 함께 표시한다 (`showPlaceholderBorders === true`일 때).

### 6.5 사용자 가이드선 인터랙션 (`use-guide-interaction.ts`)

1. **눈금자에서 드래그 생성**:
   - 상단 눈금자 `pointerdown` → 드래그 시작 → 커서가 캔버스 영역으로 진입하면 가로 가이드선 프리뷰(`axis: 'y'`) + 현재 `mm` 값 툴팁 배지 표시.
   - 좌측 눈금자 `pointerdown` → 세로 가이드선 프리뷰(`axis: 'x'`).
   - 드래그 중 커서 아래(또는 X/Y 매칭)의 대상 `LayoutPageElement`를 실시간 판정하고 해당 면 기준 `offsetMm` 계산. (`Shift` 누르면 현재 눈금 스텝 또는 `1mm` 단위 반올림 옵션 지원.)
   - **드롭 확정**: `pointerup` 시 커서가 캔버스 내 유효 면(trim 또는 bleed 범위 내) 위면 해당 면의 `PageData.guides`에 새 `PageGuide` 추가 → `editManager.updatePageGuides(pageId, nextGuides)` + `pushSnapshot()`. 눈금자 영역 위나 면 밖에서 놓으면 취소.
   - *안내선이 꺼진 상태(`showPlaceholderBorders === false`)에서 눈금자로부터 새 가이드선을 생성하면*: 자동으로 `setShowPlaceholderBorders(true)`를 켜서 사용자가 방금 만든 가이드선이 보이지 않는 혼란을 방지한다.

2. **기존 가이드선 이동 및 삭제 (프레임 편집과 충돌 없는 2중 경로)**:
   - **경로 A — 눈금자 바의 가이드선 마커 드래그**:
     - 눈금자 위에 그려진 각 가이드선 마커(`±5px` 히트 영역)를 잡으면 프레임 중첩과 무관하게 **항상** 해당 가이드선을 이동/우클릭/삭제할 수 있다.
   - **경로 B — 캔버스 직접 조작**:
     - 조건: `showPlaceholderBorders === true` AND `(toolbarMode === 'select' || toolbarMode === 'layout-edit')` AND `pointer`가 리사이즈 핸들/스레드 포트/텍스트 편집 영역 위가 아닐 때 AND 캔버스 위 `PageData.guides`의 unlocked 가이드선 화면 투영선으로부터 `±4px` 이내.
     - 우선순위 규칙: 커서가 프레임의 **내부 콘텐츠** 위에 있을 때는 프레임 선택/드래그를 우선할지 가이드선을 우선할지 명확히 정한다 — **빈 페이지 공간(여백/프레임 사이)이거나 `Alt`를 누르지 않아도 프레임 테두리/핸들이 아닌 상태에서 가이드선 정중앙 `±3px` 위에서 커서가 `ew-resize`/`ns-resize`로 바뀌면**, 단 `mousedown` 시점에 **프레임 위가 아닌 경우** 즉시 가이드선 드래그로 진입하고, **프레임 위인 경우**에는 프레임 드래그가 우선하되 `경로 A(눈금자 마커)` 또는 `빈 여백 구간`에서 가이드선을 잡을 수 있도록 한다. (이 규칙 덕분에 작은 프레임이나 텍스트를 움직이려다 우연히 지나가는 가이드선을 잘못 잡는 사고를 원천 차단한다!)
   - **드래그로 삭제**: 기존 가이드선을 드래그하여 눈금자 바 위로 되돌리거나 해당 면 경계(bleed 포함) 바깥으로 끌어다 놓으면 삭제(`nextGuides.filter(...)` + `pushSnapshot()`).
   - **드래그 중 스냅**: 가이드선 자체를 드래그할 때도 `snapEnabled`가 켜져 있으면 페이지 중앙/여백 경계/형제 프레임 엣지에 스냅되게 하거나 `Shift`로 `1mm` 단위 스냅.

3. **컨텍스트 메뉴 & 단축키**:
   - 가이드선(캔버스 빈 영역 `±4px` 또는 눈금자 마커) 우클릭 시 메뉴:
     - `위치 편집 (mm 입력)` (작은 인라인/팝오버 numeric input으로 정확한 mm 지정)
     - `잠금` / `잠금 해제` (`locked` 토글)
     - `가이드선 삭제`
     - `이 면의 모든 가이드선 지우기`
   - **단축키** (`use-editor-keyboard.ts` + `ShortcutHelpDialog`):
     - 브라우저 기본 단축키 `Ctrl+R`(페이지 새로고침) 충돌을 피하기 위해 기존 `Ctrl+Alt+Y`(스레드 연결선 토글) 선례를 따라 **`Ctrl/Cmd + Alt + R`** 로 **눈금자 표시 토글**을 할당한다. (안내선/가이드선 토글은 필요 시 `Ctrl/Cmd + Alt + G` 또는 `Ctrl/Cmd + ;` 중 브라우저/OS 충돌 없는 `Ctrl/Cmd + Alt + ;` 등으로 명시.)

---

## 7. 단계별 구현 로드맵 & 검증 계획

### Phase 1 — 스냅 엔진 통합 & 스마트 가이드 (`packages/layout-element`)
1. `packages/layout-element/src/constants/defaults.ts`: `Z_INDEX_USER_GUIDE`, `Z_INDEX_SMART_GUIDE` 추가.
2. `packages/layout-element/src/edit/snap-engine.ts`: 순수 후보 수집 및 이동/8방향 리사이즈/절대 그리기 스냅 구현.
3. `packages/layout-element/src/edit/layout-edit-controller.ts`: `_snapAbsolutePosition`·`_snapAbsoluteResize`를 `snap-engine.ts`로 대체, 코너 핸들(`nw/ne/sw/se` + `Shift` 비례) 스냅 연결, lockup/다중선택 union 스냅 및 `excludeIds` 적용, `dragPageSpanChange` 발행.
4. `packages/layout-element/src/edit/insert-controller.ts`: `absolute` 그리기 프리뷰 및 커밋에 `snap-engine.ts` 연결.
5. `packages/layout-element/src/components/layout/page.element.ts`: `_smartGuideLayerEl` SVG 오버레이 + `@media print` 비출력.
6. `packages/layout-element/src/edit/edit-manager.ts`: `smartGuidesEnabled`, `clearSmartGuides`, `dragPageSpanChange` 이벤트 추가.

### Phase 2 — 사용자 가이드선 데이터·렌더·스냅 (`packages/layout-element`)
1. `packages/layout-element/src/types/layout/page.type.ts`: `PageGuide`, `PageData.guides`.
2. `packages/layout-element/src/types/layout/document.type.ts`: `normalizePageGuides` (`omit-when-empty`, byte-identity).
3. `packages/layout-element/src/engine/page-engine.ts`: `extractData` `omit-when-empty` 반영.
4. `packages/layout-element/src/components/layout/page.element.ts`: `_userGuideLayerEl` (`_visibleGuide` 연동, `@media print` 비출력), `guides` getter/setter 및 `data` setter 동기화.
5. `packages/layout-element/src/edit/edit-manager.ts`: `updatePageGuides`, `pageGuidesChange` 이벤트.
6. `snap-engine.ts`: `PageData.guides` 후보 편입 (`visibleGuide && smartGuidesEnabled` 조건).

### Phase 3 — 눈금자 UI · 가이드선 인터랙션 · 피처 게이팅 (`packages/layout-editor`)
1. `features.ts` / `features.test.ts`: `rulersAndGuides` 추가 (`NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`, `DEFAULT_FEATURES: true`).
2. `editor-metadata.ts`: `showRulers` 추가.
3. `editor-mode-toolbar.tsx`: `showRulers` 토글 버튼 추가 (`rulersAndGuides` 게이팅), `showPlaceholderBorders` 툴팁 갱신.
4. `packages/layout-editor/src/components/ruler/`: `ruler-geometry.ts`, `canvas-ruler.tsx`, `use-guide-interaction.ts`, `index.ts` barrel 구현.
5. `layout-editor.tsx` & `use-editor-keyboard.ts` & `shortcut-help-dialog.tsx`: 2×2 Grid, `dragPageSpanChange` 연동, `pushSnapshot()` Undo/Redo, 단축키(`Ctrl/Cmd+Alt+R`).

### 필수 테스트 기준 (단위 + 통합 — 실제 동작 검증)
1. **Byte-Identity & `omit-when-empty`**: `guides` 미사용 문서의 `normalizeDocumentData()` + `PageEngine.extractData` 왕복 시 `guides` 키 미방출 검증.
2. **스냅 엔진 단위 테스트 (`snap-engine.test.ts`)**:
   - 형제 `left/center/right`, `top/center/bottom`, 페이지/여백 중앙, 사용자 가이드선, 부모 그리드 스냅 및 `priority` tie-break.
   - 8방향 리사이즈(`left/right/top/bottom/nw/ne/sw/se`) 및 `Shift` 비율 유지 시 스냅 일관성.
   - 회전 프레임(`rotation !== 0`)의 `rotatedAabbOf()` 기준 스냅 델타 정합.
   - `visible: false` 형제 프레임 및 동반 이동 lockup/다중 선택 멤버가 스냅 후보에서 제외되는지 검증.
   - `static` 모드 회귀 테스트: 기존 단/라인 스냅만 동작하고 스마트/사용자 가이드에 영향받지 않는지 검증.
3. **실제 DOM/컨트롤러 통합 테스트**:
   - `InsertController`의 `absolute` 그리기 프리뷰 좌표와 커밋된 `FrameData` 좌표가 스냅 후에도 일치하는지 검증.
   - `LayoutPageElement`에서 `visibleGuide = false` 설정 시 `[data-user-guides]`가 즉시 숨겨지고, `@media print` 규칙에 `[data-user-guides]`/`[data-smart-guides]`가 포함되는지 검증.
   - `dragPageSpanChange`가 걸침 드래그 진입 시 `[ownerId, ...targetIds]`를 발행하고 드롭 후 `[]`로 복귀하는지 검증.
4. **눈금자 기하 & UI 테스트 (`layout-editor`)**:
   - `computeRulerSegments`: 포커스 면 단독 표시, 걸침 드래그 시 다중 면 동시 표시(동일 Y행 수직 눈금자 병합 포함), `previewScale` 변경 시 `0mm` 원점·배율 비례 정확성 검증.
   - 눈금자 드래그 생성 → `PageData.guides` 반영 → Undo/Redo 복원 검증.
   - `NEWSPAPER_PROFILE`에서 눈금자 토글/눈금자 DOM 미렌더(조건부 렌더링) 및 `smartGuidesEnabled === false` 확인, `DEFAULT_FEATURES`에서 노출 확인.
5. **최종 검증**: `packages/layout-element` 및 `packages/layout-editor`에서 `pnpm tsc --noEmit` 및 `pnpm vitest run` 전수 통과.
