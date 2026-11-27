# 제스처(이동·리사이즈) 오프셋·걸침·오버랩 파이프라인 통합 설계서

> **대상 패키지:** `packages/layout-element`
> **목적:** 정적(`static`) 모드와 절대(`absolute`) 모드 간 이동·리사이즈 중 걸침 프리뷰와 오버랩 미리보기 파이프라인을 단계적으로 통합하여, 한쪽 모드의 수정이 다른 쪽 모드에 구조적으로 누락되지 않도록 한다.
> **대상 독자:** 그린필드 구현 에이전트 — 이 문서와 참조된 소스 파일만 읽고 Phase 1 → Phase 2 순서로 즉시 구현·검증할 수 있도록 작성되었다.

---

## 1. 배경 및 문제 정의

### 1.1 현상
`FrameData`의 좌표 표현 단위는 두 가지다.
- **`static`:** `left`, `width` = 컬럼 인덱스/단 수(정수), `top`, `height` = 라인 인덱스/줄 수(정수)
- **`absolute`:** `left`, `top`, `width`, `height` = `mm` 실수 (부모 `paddingLeft`/`paddingTop` 오프셋 포함)

단위 변환과 스냅 규칙은 모드별로 달라야 하지만, 현재는 **제스처 오케스트레이션(rAF 루프·걸침 프리뷰 진입·오버랩 갱신·DOM 재렌더)**까지 모드별/제스처별로 파편화되어 다음 문제가 반복되었다.

1. **오버랩 갱신 경로 파편화:** 단일 면 setter(`_scheduleDragRerender`), 걸침 프리뷰(`_refreshForeignOverlayPreview`), 크로스페이지 이동(`_applyCrossPageOverlays` + `_refreshForeignOverlayDuringDrag`)이 서로 다른 헬퍼와 타이밍에 의존한다.
2. **이중 rAF 경합(`_dragRafId`):** `LayoutFrameElement`의 `left/top/width/height` setter가 내부에서 별도의 `requestAnimationFrame`(`_dragRafId`)을 예약한다. `static`은 정수 단위로 값이 변해 면 경계에서 setter가 거의 스킵되지만, `absolute`는 연속 `mm`로 매 프레임 setter가 호출되어 컨트롤러의 걸침 프리뷰 rAF와 비동기 경합/덮어쓰기가 발생한다.
3. **모드별 임의 가드 및 기준점 오염:** 커밋 인코더(`cross-page-geometry.ts`)는 `static`/`absolute`를 모두 지원하지만 프리뷰 경로가 한쪽 모드를 차단하거나, 중간 rAF에서 변이된 `frame.data`를 스팬 인코더 입력으로 재사용해 고정 반대편 끝점이 어긋나는 현상이 발생한다.

### 1.2 핵심 설계 원칙
> **"어떻게 좌표를 단/라인 또는 mm로 계산·스냅할지"만 전략으로 분리하고, "드래그/리사이즈 중 프리뷰 적용·걸침 라우팅·오버랩 갱신·스레드/눈금자 동기화"는 단일 파이프라인으로 통합한다.**

---

## 2. 불변 계약 (반드시 보존할 사항)

구현 에이전트는 어떤 단계에서도 아래 계약을 깨뜨리면 안 된다.

| 계약 | 출처 | 내용 |
| :--- | :--- | :--- |
| **C-3 (제스처 중 문서 layout 금지)** | `layout-edit-controller.ts`, `document-engine.ts` | `mousemove` rAF 내에서는 `DocumentEngine.layout()`을 0회 호출한다. `DocumentEngine.refreshForeignOverlayPreview()` + 영향 페이지 `x-layout-text-frame.renderForDrag()`만 사용한다. |
| **C-5 (프리뷰 ≡ 커밋)** | `layout-edit-controller.ts` | 프리뷰 사각형과 커밋 배치(`_applySpanResize`, `_applySpanDrop`)는 동일한 인코더(`encodeSpanResizeLeft/Right`, `encodeSpanDrop`, `encodeSpanCollapse`) 및 해석기(`resolveCrossPage`, `declaredRenderRectOf`)를 통과해야 한다. |
| **B-43 (역방향 스팬 오버레이 순서)** | `frame-engine.ts`, `document-engine.ts` | `engine.applyCrossPageSpan(override)` 직후 문서의 foreign overlay 및 물리 부모 페이지 오버레이를 갱신하고, 그 다음에 `frame.refreshCrossPageLayout()` + 자식 `tf.flushRender()`를 실행해 역방향/정방향 모두 최신 오버레이를 소비한다. |
| **호스트 번들 반영** | `packages/layout-element/package.json` | 워크스페이스 앱(`apps/cts/layout` 등)은 `packages/layout-element/dist/*`를 소비한다. 각 Phase 구현 후 반드시 `pnpm build`로 `dist/`를 재빌드한다. |
| **외부·테스트 호환성** | `image-edit-controller.ts`, `drag-escape-overlap.test.ts`, `guides-integration.test.ts` | ① `image-edit-controller.ts`의 `parentFrame.startDragTracking()` / `flushDragRerender()` 동작 유지 ② `drag-escape-overlap.test.ts`의 `frame._dragAffectedTextFrames === null` 종료 후 검증 유지 ③ `LayoutEditController._computeNewSize` 시그니처 유지(`guides-integration.test.ts` 직접 호출) |
| **코드 규약** | `RULES.md` | `strict: true`, `any` 금지, `type-first`, `arrow-first`(신규 함수), 명시적 반환 타입. `src/engine/` 내 DOM 참조 금지(`verify:engine-dom-free`). |

---

## 3. 현재 구조 vs 목표 구조

```mermaid
flowchart TD
    subgraph Before["현재 구조 (파편화된 경로)"]
        BM["Drag Move rAF"] -->|"static/absolute 분기"| BMP["_spanDragPreviewRect / reparent"]
        BMP --> BMF1["_refreshForeignOverlayPreview (일부)"]
        BM --> BMF2["_refreshForeignOverlayDuringDrag (이동 전용)"]
        BR["Resize rAF"] -->|"spanPreview"| BRF1["_refreshForeignOverlayPreview + early return"]
        BR -->|"단일 면"| BRS["frame.left/top/width/height setter"]
        BRS -->|"별도 비동기 rAF"| BRF2["frame._dragRafId -> layout() + 형제 renderForDrag"]
        BR --> BRF3["_refreshForeignOverlayDuringDrag"]
    end

    subgraph After["목표 구조 (2단계 완료 후 단일 파이프라인)"]
        AM["Drag Move / Resize rAF (컨트롤러 단일 rAF)"] --> AS["순수 전략 모듈: frame-geometry-strategy.ts<br/>(static/absolute 단위 변환·스냅만 분리)"]
        AS --> AR{"단일 면 vs 걸침 프리뷰"}
        AR -->|"단일 면"| AP1["선언값 반영 (setter rAF 억제)"]
        AR -->|"걸침 프리뷰"| AP2["applySpanInline + applyCrossPageSpan + refreshCrossPageLayout"]
        AP1 --> AO["_syncGestureOverlapPreview()<br/>(소유 면 형제 + 타 면 foreign + renderForDrag 일괄 동기화)"]
        AP2 --> AO
        AO --> AF["공통 후처리:<br/>refreshThreadConnectors + _updateDragPageSpanFromFrame"]
    end
```

---

## 4. Phase 1: 오버랩·걸침 프리뷰 파이프라인 단일화 (저위험)

### 4.1 목표
기존 `frame.element.ts`의 setter 구조와 `_computeNewPosition`/`_computeNewSize`를 건드리지 않은 상태에서, **컨트롤러 내부의 오버랩 갱신·시작 기하 복원·rAF 후처리**만 단일 경로로 통합한다.

### 4.2 수정 대상 파일
- `packages/layout-element/src/edit/layout-edit-controller.ts`
- `packages/layout-element/src/edit/drag-escape-overlap.test.ts`

---

### 4.3 세부 작업 명세

#### 작업 1-1. 오버랩 갱신 진입점 단일화 (`_syncGestureOverlapPreview`)

**현재 상태 (`layout-edit-controller.ts`):**
- `_refreshForeignOverlayPreview(frame)` (L4253): `engine.refreshForeignOverlayPreview()` + 물리 부모 페이지(`hostPageEngine`) 강제 합류 + `frame.contains(tf)` 제외 `tf.renderForDrag()`.
- `_refreshForeignOverlayDuringDrag(frame)` (L4292): `docEl` 조회 후 `_refreshForeignOverlays(docEl)` 위임.
- `_refreshForeignOverlays(docEl)` (L4336): `engine.refreshForeignOverlayPreview()` + `changedPages`의 모든 `tf.renderForDrag()`.

**통합 설계:**
위 3개 메서드를 하나의 단일 메서드 `_syncGestureOverlapPreview`로 통합하고, 호출 의도를 명시적 옵션 객체로 전달한다.

```typescript
type GestureOverlapSyncOptions = {
  /**
   * 스팬 프리뷰(applyCrossPageSpan)처럼 frame setter 경로를 타지 않을 때
   * 물리 부모(호스트) 페이지의 형제 문단 오버랩도 강제 갱신·재렌더할지 여부.
   * 기본값: false
   */
  includeHostPage?: boolean;
  /**
   * 대상 프레임 자신 하위의 x-layout-text-frame을 renderForDrag 대상에서 제외할지 여부.
   * applySpanContentPreview 직후 flushRender()가 별도로 실행되는 경우 중복 렌더 방지용.
   */
  skipFrame?: LayoutFrameElement;
  /**
   * 동일 페이지 형제 중 지정된 문단 집합도 renderForDrag로 함께 갱신할 때 전달한다.
   * (Phase 2에서 단일 면 동기화까지 흡수할 때 재사용)
   */
  extraTextFrames?: ReadonlySet<LayoutTextFrameElement>;
};
```

구현 로직:
1. `docEl`로부터 `engine = docEl?.engine`을 얻는다.
2. `const changedPages = new Set<PageEngine>(engine && engine.crossPageSpan ? engine.refreshForeignOverlayPreview() : []);`
   - 주의: `engine?.crossPageSpan`이 `false`인 문서(예: `NEWSPAPER_PROFILE`)에서도 `opts.extraTextFrames`가 있으면 4단계의 `extraTextFrames` 렌더링은 동작할 수 있도록 조기 반환 위치를 잡는다.
3. `opts?.includeHostPage`가 `true`이고 `opts.skipFrame` (또는 인자 `hostPageEl`)이 있을 때:
   - `const hostPageEngine = hostPageEl?.engine;`
   - `if (hostPageEngine && !changedPages.has(hostPageEngine)) { hostPageEngine.refreshOverlaysAfterCrossPage(); changedPages.add(hostPageEngine); }`
4. `changedPages`에 속한 각 `pageEl`을 순회하며 `x-layout-text-frame`에 `tf.renderForDrag()` 호출 (`opts?.skipFrame?.contains(tf)`면 스킵).
5. `opts?.extraTextFrames`가 있으면 아직 렌더링하지 않은 `tf`(Set으로 중복 추적)에 `tf.renderForDrag()` 호출.

**호출부 매핑 (전수):**
| 기존 호출 위치 | 변경 후 호출 |
| :--- | :--- |
| `_applySpanContentPreview(frame, override)` (L4224) | `this._syncGestureOverlapPreview(docEl, { includeHostPage: true, hostPageEl, skipFrame: frame })` |
| `_onDragMouseMove` (L1101) | `this._syncGestureOverlapPreview(docEl)` |
| `_onResizeMouseMove` 단일 면 경로 (L2790) | `this._syncGestureOverlapPreview(docEl)` |
| `_onResizeMouseUp` 단일 면 경로 (L2874) | `this._syncGestureOverlapPreview(docEl)` |
| `_onResizeKeyDown` (L2936) | `this._syncGestureOverlapPreview(docEl)` |
| `_onMouseUp` 드롭 커밋 후 (L2216) | `this._syncGestureOverlapPreview(docEl)` |
| `_onKeyDown` ESC 복원 후 (L2616, L2650) | `this._syncGestureOverlapPreview(docEl)` |

> **검증 포인트:** `docEl`은 드롭 커밋(`_applySpanPlacement` 등)으로 `frame`이 DOM에서 detach되기 **전**에 캡처한 `docEl`을 전달해야 한다 (`_onMouseUp`, `_onKeyDown`, `_onResizeKeyDown`의 기존 `docEl` 사전 캡처 규약 유지).

---

#### 작업 1-2. 리사이즈 시작 기하 스냅샷 헬퍼 단일화 (`_resolveResizeSpanSourceData`)

**현재 상태:**
`_spanResizePreview` (L4116~4129)와 `_applySpanResize` (L4398~4412)에 동일한 코드가 중복되어 있다.

**통합 설계:**
`private _resolveResizeSpanSourceData(state: FrameResizeState, rawData: FrameData): { data: FrameData; isSpan: boolean }` 헬퍼를 추출한다.
- `const isSpan = !!rawData.crossPage;`
- `isSpan`이면 `{ data: rawData, isSpan: true }` 반환.
- `!isSpan`이면 `{ data: { ...rawData, left: state.startLeft, top: state.startTop, width: state.startWidth, height: state.startHeight }, isSpan: false }` 반환.
- `_spanResizePreview`와 `_applySpanResize` 모두 이 헬퍼의 반환값만 소비한다.

---

#### 작업 1-3. `_onResizeMouseMove` rAF 후처리 경로 통합

**현재 상태 (`layout-edit-controller.ts` L2758~2795):**
`if (spanPreview)` 블록 끝(L2770)에 조기 `return`이 있어, 걸침 리사이즈 중에는 `this._manager.refreshThreadConnectors()`와 `this._updateDragPageSpanFromFrame(frame)`가 호출되지 않는다.

**통합 설계:**
```typescript
state.rafId = requestAnimationFrame(() => {
  state.rafId = null;
  const dx = state.lastClientX - state.startMouseX;
  const dy = state.lastClientY - state.startMouseY;
  const spanPreview = this._spanResizePreview(frame, state, dx, dy);
  if (spanPreview) {
    this._applySpanInline(frame, spanPreview.rect);
    this._applySpanContentPreview(frame, spanPreview.override);
  } else {
    this._clearSpanInline(frame);
    this._applySpanContentPreview(frame, state.spanStartOverride);
    const { left, top, width, height } = this._computeNewSize(frame, state, dx, dy);
    const prevLeft = frame.left;
    const prevTop = frame.top;
    const prevWidth = frame.width;
    const prevHeight = frame.height;
    if (left !== frame.left) frame.left = left;
    if (top !== frame.top) frame.top = top;
    if (width !== frame.width) frame.width = width;
    if (height !== frame.height) frame.height = height;
    const deltaLeft = frame.left - prevLeft;
    const deltaTop = frame.top - prevTop;
    const deltaWidth = frame.width - prevWidth;
    const deltaHeight = frame.height - prevHeight;
    this._applyMultiResize(frame, deltaLeft, deltaTop, deltaWidth, deltaHeight);
    this._syncGestureOverlapPreview(this._resolveDocHost(frame));
  }

  // 걸침/비걸침, static/absolute 공통 후처리
  this._manager.refreshThreadConnectors();
  this._updateDragPageSpanFromFrame(frame);
});
```
> 주의: `this._syncGestureOverlapPreview`는 `spanPreview` 분기에서는 `_applySpanContentPreview` 내부에서 `applyCrossPageSpan` 직후 호출되고(`frame.refreshCrossPageLayout()` 전), 비걸침 복귀 시에도 `applyCrossPageSpan(null)`이 `true`를 반환하면 동일하게 실행된다. 일반 단일 면 리사이즈 시에는 `else` 블록 말미에서 호출된다.

---

#### 작업 1-4. Phase 1 테스트 보강 (`drag-escape-overlap.test.ts`)

`it.each(['static', 'absolute'] as const)`를 사용하여 아래 매트릭스 테스트를 추가한다.
1. **비걸침 → 타 면 걸침 리사이즈 (우측/하단 `se` 핸들) → 단일 면 복귀 → ESC 취소:**
   - 단일 면 선행 이동 후 경계 진입 시 소유 면(`tf1`) 및 타 면(`tf2`) `foreignOverlays` + `renderForDrag()` 호출 검증
   - 드롭 전 원래 면 내부로 되돌리면 `p2.engine.foreignOverlays`가 `0`으로 복원되고 `tf2.renderForDrag()` 호출 검증
2. **비걸침 → 이전 면 걸침 리사이즈 (좌측 `left` 핸들, 소유 면 전환):**
   - 논리 소유 면(`p1`)과 물리 부모 면(`p2`) 양쪽 모두 `foreignOverlays` 및 `renderForDrag()` 갱신 검증
3. **비걸침 → 면 경계 걸침 이동 드래그 (`static` & `absolute`):**
   - 면 경계에 걸치도록 이동 중 소유 면 형제(`tf1`)와 타 면(`tf2`) 모두 오버랩이 유지·갱신되는지 검증 (특히 `absolute` 이동에서 소유 면 회피 소실 회귀 방지)

### 4.4 Phase 1 완료 기준 & 검증 명령
```bash
cd packages/layout-element
pnpm tsc --noEmit
pnpm vitest run
pnpm build
```
- 모든 기존 테스트 + 신규 매트릭스 테스트 통과, `dist/` 빌드 성공 후 Phase 1 단독 커밋.

---

## 5. Phase 2: 좌표/스냅 전략 분리 + 이중 rAF(`_dragRafId`) 제거 (중간 규모)

### 5.1 선행 조건
Phase 1이 구현·검증·커밋되어 있어야 한다.

### 5.2 목표
1. `LayoutEditController` 내부의 `static`/`absolute` 좌표·스냅 계산 로직을 **순수 함수 전략 모듈**로 분리하여, 컨트롤러는 "단위 없는 오케스트레이션"에 집중하게 한다.
2. 드래그/리사이즈 중 `LayoutFrameElement`의 setter가 별도의 `requestAnimationFrame`(`_dragRafId`)을 예약하지 않도록 차단하고, **컨트롤러의 단일 rAF 안에서 기하 반영과 오버랩 재렌더를 동기적으로 완결**한다.

### 5.3 변경 대상 파일
- **신규:** `packages/layout-element/src/edit/frame-geometry-strategy.ts`
- **신규:** `packages/layout-element/src/edit/frame-geometry-strategy.test.ts`
- **수정:** `packages/layout-element/src/edit/index.ts`
- **수정:** `packages/layout-element/src/components/layout/frame.element.ts`
- **수정:** `packages/layout-element/src/edit/layout-edit-controller.ts`
- **수정:** `packages/layout-element/src/edit/drag-escape-overlap.test.ts`
- **수정:** `packages/layout-element/scripts/verify-engine-dom-free.mjs`

---

### 5.4 세부 작업 명세

#### 작업 2-1. 순수 좌표·스냅 전략 모듈 신설 (`src/edit/frame-geometry-strategy.ts`)

`LayoutEditController`의 `_computeNewPosition`과 `_computeNewSize`에 섞여 있던 `if (position === 'absolute') ... else ...` 순수 계산 로직을 분리한다.

**모듈 설계 (DOM 직접 접근 금지, `RULES.md` 준수):**

```typescript
import { anchorDelta } from "@/engine";
import type { GridCalculatorEngine } from "@/engine";
import { mmToColumns, mmToColumnsCeil } from "@/utils";
import type { ActiveSmartGuide } from "./snap-engine";

export type FramePositionMode = "static" | "absolute";

export type ResizeHandle = "top" | "bottom" | "left" | "right" | "nw" | "ne" | "sw" | "se";

export type FrameGeometryRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/** absolute 이동 스냅 콜백 — 컨트롤러의 `_snapAbsoluteMoveForFrame`을 주입한다. `guides`는 null이면 가이드 미갱신. */
export type SnapMoveFn = (
  left: number,
  top: number,
  width: number,
  height: number,
  thresholdMm: number,
) => { left: number; top: number; guides: ActiveSmartGuide[] | null };

export type MoveComputeInput = {
  position: FramePositionMode;
  isPageChild: boolean;
  startLeft: number;
  startTop: number;
  width: number;
  height: number;
  /** 부모 로컬로 역회전 완료된 마우스 델타 (mm) */
  deltaMmX: number;
  deltaMmY: number;
  shiftKey: boolean;
  lockAxis: "x" | "y" | null;
  snapEnabled: boolean;
  thresholdMm: number;
  parentWidthMm: number;
  parentHeightMm: number;
  overhangW: number;
  overhangH: number;
  parentModel: GridCalculatorEngine | null;
  snapMove?: SnapMoveFn;
};

export type MoveComputeResult = {
  left: number;
  top: number;
  nextLockAxis: "x" | "y" | null;
  guides: ActiveSmartGuide[] | null;
  clearGuides: boolean;
};

/** absolute 리사이즈 스냅 콜백 — 컨트롤러의 `_snapAbsoluteResizeForFrame`을 주입한다. `guides`는 null이면 가이드 미갱신. */
export type SnapResizeFn = (
  handle: ResizeHandle,
  startRect: FrameGeometryRect,
  currentRect: FrameGeometryRect,
  opts: {
    aspectRatio?: number;
    minWidth: number;
    minHeight: number;
    maxLeft: number;
    maxTop: number;
    maxRight: number;
    maxBottom: number;
  },
  thresholdMm: number,
) => FrameGeometryRect & { guides: ActiveSmartGuide[] | null };

export type ResizeComputeInput = {
  position: FramePositionMode;
  handle: ResizeHandle;
  startRect: FrameGeometryRect;
  /** 자기 + 조상 회전 역변환이 적용된 로컬 델타 (mm) */
  deltaMmX: number;
  deltaMmY: number;
  rotationDeg: number;
  shiftKey: boolean;
  snapEnabled: boolean;
  thresholdMm: number;
  childMinRightMm: number;
  childMinBottomMm: number;
  parentWidthMm: number;
  parentHeightMm: number;
  overhangW: number;
  overhangH: number;
  parentModel: GridCalculatorEngine | null;
  snapResize?: SnapResizeFn;
};

export type ResizeComputeResult = FrameGeometryRect & {
  guides: ActiveSmartGuide[] | null;
  clearGuides: boolean;
};
```

공개 화살표 함수(모두 명시적 반환 타입):
1. `resolveAxisLock(deltaMmX: number, deltaMmY: number, shiftKey: boolean, lockAxis: "x" | "y" | null): { dxMm: number; dyMm: number; nextLockAxis: "x" | "y" | null }`
   - `_computeNewPosition`의 `absolute`/`static` 양쪽 분기 및 `_isLockupUnionInsideParent`에 동일하게 중복되어 있던 Shift 축 잠금 로직을 단일 함수로 추출.
2. `computeMoveGeometry(input: MoveComputeInput): MoveComputeResult`
   - `input.position === "absolute"` / `"static"` 분기 처리 (기존 `isPageChild` 자유 이동, `overhangW/H` 클램핑, `editableTextHeight` 기반 `maxTop` 공식 `100%` 동일 보존).
3. `computeResizeGeometry(input: ResizeComputeInput): ResizeComputeResult`
   - `input.position === "absolute"` / `"static"` 분기 처리 (`finalizeAbsoluteResize`의 `anchorDelta` + 재클램프, Shift 비율 유지, `effectiveMinCols/Lines`, `maxLines` 공식 `100%` 동일 보존).

**컨트롤러 어댑터 유지:**
- `LayoutEditController._computeNewPosition(...)`과 `LayoutEditController._computeNewSize(...)`는 메서드 이름과 시그니처를 그대로 유지하고, DOM/매니저에서 입력값을 모아 `computeMoveGeometry` / `computeResizeGeometry`에 위임한 뒤 가이드/축 잠금 상태만 반영한다.
- 이로써 `guides-integration.test.ts`의 `ctrl._computeNewSize(...)` 직접 호출 테스트가 수정 없이 통과한다.

---

#### 작업 2-2. `frame.element.ts` 이중 rAF(`_dragRafId`) 제거 및 영향 문단 추적·수집 단일화

**현재 상태와 주의점:**
- `LayoutFrameElement.startDragTracking()` / `flushDragRerender()`는 두 곳에서 사용된다:
  1. `LayoutEditController` (프레임 이동·리사이즈 — 단일 선택, 다중 선택, Lockup 유닛 포함)
  2. `ImageEditController` (`packages/layout-element/src/edit/image-edit-controller.ts` L188, L285, L344 — 프레임 내부의 이미지 위치/크기 조절 시 부모 프레임에 호출)
- 또한 `drag-escape-overlap.test.ts` L164가 종료 후 `frame._dragAffectedTextFrames === null`을 검증한다.
- 기존 `LayoutEditController`에는 과거 `frame.element.ts`에서 이관될 때 남은 DOM 픽셀(`getBoundingClientRect()`) 기반 `_collectAffectedTextFrames`, `_collectTextFrames`, `_renderAffectedTextFrames`, `_flushRerenderAffectedTextFrames`, `_getRectInParent`, `_aabbIntersects`, `_aabbUnion` 및 `state.affectedTextFrames`가 중복 존재했다.

**안전한 통합 설계:**
1. **`LayoutFrameElement` (`frame.element.ts`) 확장 및 영향 문단 추적 단일 소유:**
   - `startDragTracking`에 선택 옵션 추가 (기존 무인자 호출 100% 호환):
     ```typescript
     export type DragTrackingOptions = {
       /**
        * true면 컨트롤러가 자체 rAF 루프에서 오버랩 재렌더를 동기 소유한다.
        * 이 경우 left/top/width/height setter는 내부 `_dragRafId`나
        * `scheduleRerenderAffectedTextFrames` 마이크로태스크를 예약하지 않는다.
        * 기본값: false (ImageEditController 등 기존 호출부 호환)
        */
       externalRerender?: boolean;
     };
     ```
   - `private _externalDragRerender = false;` 필드 추가.
   - `startDragTracking(options?: DragTrackingOptions): void`:
     - `this._dragAffectedTextFrames = this.collectAffectedTextFrames();`
       - 드래그/리사이즈 시작 시점에 엔진 mm 기하(`checkTextWrapMm`) 기반으로 이미 겹쳐 있던 형제/자식 문단을 즉시 선제 누적한다. 단일 프레임뿐 아니라 다중 선택 동반 프레임·Lockup 전 멤버도 시작 시점 오버랩 문단을 빠짐없이 초기 추적한다.
     - `this._externalDragRerender = options?.externalRerender === true;`
   - `flushDragRerender(): void`:
     - 기존대로 `_dragRafId` 취소 + `this._externalDragRerender = false;` 초기화 + `this.layout()`.
     - `if (this._dragAffectedTextFrames)` 블록에서 최종(또는 ESC 복원) 위치의 `this.collectAffectedTextFrames()`까지 한 번 더 합집합으로 누적한 뒤 `this._renderAffectedTextFrames(this._dragAffectedTextFrames)`(`markStructureChangedAndFlushRender()`)로 최종 확정 렌더링하고 `this._dragAffectedTextFrames = null;`로 정리한다.
       - 이를 통해 마지막 `mousemove`가 rAF 실행 전에 곧바로 `mouseup`이나 `Escape`로 이어진 경우에도 최종 위치의 영향 문단이 누락 없이 갱신된다.
   - `set left / top / width / height` 및 4방향 `padding` setter (총 8곳):
     - 공통 헬퍼 `_scheduleRerenderAfterGeometryChange()`로 단일화:
     ```typescript
     private _scheduleRerenderAfterGeometryChange(): void {
       if (this._externalDragRerender) {
         // 컨트롤러 단일 rAF가 동기 재렌더를 수행하므로 중복 rAF/마이크로태스크 예약 생략
       } else if (this._dragAffectedTextFrames !== null) {
         this._scheduleDragRerender();
       } else {
         this.scheduleRerenderAffectedTextFrames();
       }
     }
     ```
   - 공개 메서드 `collectAffectedTextFrames(): Set<LayoutTextFrameElement>`, `accumulateAffectedTextFrames(frames: ReadonlySet<LayoutTextFrameElement>): void`, `get accumulatedAffectedTextFrames(): ReadonlySet<LayoutTextFrameElement> | null` 제공.

2. **`LayoutEditController` (`layout-edit-controller.ts`) 단일 rAF 동기화 및 레거시 중복 제거:**
   - **참여 대상 전수 추적 헬퍼:**
     - 드래그: `_getAllActiveDragFrames(anchorFrame)`로 활성 프레임 + 다중 선택 `dragTargets` + `_activeLockupDrag.members` + 혼합 선택 `_lockupDragUnits`의 모든 멤버를 중복 없이 수집하여 `target.startDragTracking({ externalRerender: true })`를 호출한다.
     - 리사이즈: `_getResizeTargets(frame)`로 활성 프레임 + 동일 `position`의 다중 선택 프레임을 수집하고, 각 동반 프레임의 시작 기하를 `_getOrCreateResizeState(target)`로 기록한 뒤 `target.startDragTracking({ externalRerender: true })`를 호출한다.
   - **rAF 내 동기 재렌더 (`_collectDragOverlapTextFrames`):**
     - 단일 면 이동(`_onMouseMove` 내 `nonSpanTargets`) 및 단일 면 리사이즈(`_onResizeMouseMove` `else` 분기) rAF 안에서, 기하 반영 직후 **동기적으로**:
       1. 각 대상의 `target.collectAffectedTextFrames()`를 `target.accumulateAffectedTextFrames(current)`에 누적하고, `target.accumulatedAffectedTextFrames` 전체 합집합을 `extraTextFrames`로 수집한다 (드래그 중 한 번 진입했다가 벗어난 문단도 매 rAF `renderForDrag()`로 갱신되어 회피 잔상이 남지 않음).
       2. `this._syncGestureOverlapPreview(this._resolveDocHost(frame), { extraTextFrames })`를 호출하여 **같은 페이지 형제 문단 + 타 면 foreign 문단을 단일 rAF 내에서 함께 `renderForDrag()`**한다.
   - **라이프사이클 정리 및 엣지 케이스 방어:**
     - **단순 클릭(`!state.dragMoved` in `_onMouseUp`):** 이동 임계값(3px) 미달 클릭에서도 `_getAllActiveDragFrames(frame)` 전체에 `target.flushDragRerender()`를 호출해 `_externalDragRerender` 플래그가 잔류하지 않도록 해제한다 (미해제 시 이후 인스펙터 등에서 `frame.left/width` 변경 시 재렌더가 생략되는 회귀 방지).
     - **다중 선택 리사이즈 ESC 취소(`_onResizeKeyDown`):** 활성 프레임뿐 아니라 `_getResizeTargets(frame)` 전체의 `left/top/width/height`를 각 `targetState.start*`로 원복하고 모든 타깃에 `target.flushDragRerender()`를 호출한다.
     - **제스처 강제 중단(`_cancelAllDrags`):** 편집 모드 전환이나 detach 등으로 제스처가 강제 취소될 때도 활성 드래그/리사이즈 타깃 전체에 `target.flushDragRerender()`를 호출해 상태를 확정 정리한다.
   - **컨트롤러 내 레거시 중복 코드 완전 제거:**
     - `LayoutFrameElement`가 시작·중간·종료 시점의 영향 문단 수집과 누적을 엔진 mm 기하(`checkTextWrapMm`) 기반으로 단일 소유함에 따라, 컨트롤러에 중복 존재하던 DOM 픽셀 기반 `_getRectInParent`, `_aabbIntersects`, `_aabbUnion`, `_collectAffectedTextFrames`, `_collectTextFrames`, `_renderAffectedTextFrames`, `_flushRerenderAffectedTextFrames` 및 `FrameDragState.affectedTextFrames` / `FrameResizeState.affectedTextFrames`를 완전히 제거하여 이중 수집·이중 최종 렌더를 해소한다.

---

### 5.5 Phase 2 테스트 & 검증 계획

1. **`frame-geometry-strategy.test.ts` (신규 단위 테스트 — 27개 테스트):**
   - `resolveAxisLock`: x/y 축 고정, 임계값(1mm) 미만 미결정, Shift 해제 시나리오
   - `computeMoveGeometry`: `static` 그리드 스냅/클램프/자유배치 vs `absolute` 페이지 자식 무클램프/컨테이너 클램프(`contentHeight` 포함)/스냅 후 재클램프 및 가이드 반환
   - `computeResizeGeometry`: 8방향 핸들 × `static`/`absolute` × Shift 비율 유지 × 회전 `anchorDelta` 보정 × `childMinRightMm`/`childMinBottomMm` 하한 클램프
2. **`drag-escape-overlap.test.ts` (기존 + 통합 검증 — 19개 테스트):**
   - `static` / `absolute` 매트릭스 테스트 (비걸침→타 면 `se` 리사이즈→단일 면 복귀→ESC, `left` 핸들 소유 면 전환 리사이즈, 면 경계 걸침 이동)
   - `LayoutEditController` 드래그(`static`/`absolute`)/리사이즈 rAF 중 `frame._dragRafId`가 항상 `null`임을 검증(이중 rAF 미발생 확인)
   - 단순 클릭(이동 없음), 다중 선택 리사이즈(완료 및 ESC 복원), Lockup 단위 드래그, 혼합 선택(일반 프레임 + 동반 Lockup 유닛) ESC 복원, `_cancelAllDrags()` 강제 취소 후 `_externalDragRerender === false` 및 `_dragAffectedTextFrames === null` 정리 확인
3. **전체 검증 명령:**
   ```bash
   cd packages/layout-element
   pnpm tsc --noEmit
   pnpm run verify:engine-dom-free
   pnpm vitest run
   pnpm build
   node scripts/check-dist-stamp.mjs
   ```
   - `packages/layout-editor`에서도 타입체크/테스트로 호환성 재확인:
   ```bash
   cd packages/layout-editor
   pnpm tsc --noEmit
   pnpm vitest run
   ```

---

## 6. 구현 시 주의사항 (Greenfield Agent Checklist)

- **Do:** Phase 1을 구현·테스트·빌드·커밋한 뒤 Phase 2로 넘어간다.
- **Do:** `packages/layout-element/src/edit/layout-edit-controller.ts`의 기존 JSDoc 및 `B-14`~`B-43` 설계 주석을 훼손하지 않는다.
- **Do:** `frame.element.ts`의 `startDragTracking()` 기본 동작(`externalRerender` 미지정 시 `false`)을 유지해 `image-edit-controller.ts`에 회귀가 생기지 않게 한다.
- **Don't:** 제스처 `mousemove` 경로에서 `DocumentEngine.layout()` 또는 `ctx.doc.layout()`을 호출하지 않는다(C-3 위반).
- **Don't:** `packages/layout-element/src/engine/` 파일에 DOM 타입(`HTMLElement`, `document`, `window` 등)을 추가하지 않는다.
- **Don't:** `packages/layout-element` 수정 후 `pnpm build`를 생략하지 않는다(호스트 앱은 `dist/`를 소비한다).
