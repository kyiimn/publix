# 2026122403 — 편집기 우측 정보 패널 추가 구현 계획

> **상태 (2026-12-24):** ✅ **구현 완료.** Phase A~C 적용·검증 기록은 §11.
> **범위:** `packages/layout-element`(`insertPreview` 이벤트 추가) · `packages/layout-editor`(정보 패널·추적 훅·사이드바 배선) · `apps/cts/layout`(광고지면편집 노출표) · `apps/dtp/layout`(테스트만) · 문서. API·DB·DTO **0건 수정**, 의존성 추가 **0건**.
> **구현 시작 조건:** §10의 승인(특히 `layout-element` 수정과 dist 빌드)을 받은 뒤 Phase A → B → C 순서로 진행한다.
> **초안 검증:** §5의 코드와 테스트는 저장소 밖 임시 사본에 적용해 타입 체크와 테스트를 통과한 것이다(§8). dist 빌드와 실제 브라우저 화면은 확인하지 않았다(§6.3).
> **준수 규칙:** 루트 [`RULES.md`](../../RULES.md)(code-standards·barrels·ui) · [`DESIGNS.md`](../../DESIGNS.md) §6.2 · 루트 [`AGENTS.md`](../../AGENTS.md)(PLAN IMPLEMENTATION CHECKLIST) · [`packages/layout-element/RULES.md`](../../packages/layout-element/RULES.md) · [`packages/layout-editor/AGENTS.md`](../../packages/layout-editor/AGENTS.md)
> **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 정직한 구현 · 근본적 구현 · 엔진우선 · 단일소스 — 적용 지점은 §3.

---

## 1. 배경 — 현재 상태와 조사 결과

### 1.1 현행 구조

- 우측 패널은 `BUILTIN_PANELS`(`packages/layout-editor/src/components/panel/panel-registry.ts:40`)와 호스트 패널을 합친 배열이며, **배열 순서가 탭 순서**다.
- `EditorSidebar`는 `page`·`frame`·`frame-props`·`style`·`preflight`를 `component` 대신 pass-through props로 렌더한다. 활성 탭이 아닌 패널은 언마운트된다(`preflight`만 유지).
- 초기 탭은 `initialEditorMetadata.sidebarTab ?? defaultSidebarTab`이고, 목록에 없으면 **첫 패널**로 대체된다(`editor-sidebar.tsx`의 `defaultTab`).

### 1.2 필요한 값의 출처와 공백

| # | 표시할 값 | 현재 출처 | 상태 |
| --- | --- | --- | --- |
| G1 | 문서 규격(크기·여백·도련) | 엔진 `resolvePageSpecTargetContext`·`resolveMasterSpecTargetContext`(`layout-element/src/engine/spread-facing.ts:555`) | 재사용 가능. 면설정 다이얼로그가 쓰는 함수이며 안쪽/바깥쪽도 해석한다. |
| G2 | 선택 프레임 크기 | `computeFrameDimensions`(`layout-editor-utils.ts:1516`) | **부적합.** 정적 프레임이면 mm가 아니라 단·행 수를 반환한다. mm는 엔진의 `absWidth`/`absHeight`에 있다. |
| G3 | 마우스 위치(면 기준) | `EditManager.resolvePageAtPoint`·`screenPxToMm` | 재사용 가능. 상시 표시하는 UI는 없다. |
| G4 | 마우스 위치(프레임 기준) | `screenPointToContainerMm`(`layout-element/src/utils/host-transform.ts:135`) | 재사용 가능. 회전 프레임을 지원한다. |
| G5 | 안내선 위치·길이 | `useGuideInteraction`의 `dragPreview` | 재사용 가능. |
| G6 | **그리는 중인 프레임·직선 크기** | `InsertController`의 비공개 상태 | **공백.** `insert`·`insertCancel`만 발생하고 드래그 중 크기를 알리는 이벤트가 없다. `layoutPreview`는 이동·크기 조절에서만 발생한다. |

G6을 편집기 쪽 마우스 좌표로 어림하면 스냅·그리드 맞춤·면 걸침·컨테이너 제한이 빠져, 실제로 만들어지는 크기와 달라진다. 그래서 엔진 패키지에 이벤트를 추가한다.

### 1.3 상용 DTP 조사 (2026-12-24)

| 제품 | 확인한 동작 | 확인 수준 | 출처 |
| --- | --- | --- | --- |
| InDesign 정보 패널 | 커서의 X·Y 위치, 선택 개체의 폭·높이, 이동 거리, 회전 각도를 표시한다. 읽기 전용이다. | 검색 요약 | [A1] [A2] |
| InDesign 정보 패널 | 개체를 옮기는 동안 거리·X-Y 변화·각도를 보여준다. | 검색 요약(제3자 해설) | [A2] |

원문은 읽지 못했다. 읽기 전용과 실시간 갱신이라는 방향만 참고했고, 세부 동작은 요청 내용과 현행 코드를 근거로 정했다.

- [A1] <https://helpx.adobe.com/ca/indesign/using/measure-objects.html>
- [A2] <https://creativepro.com/your-forgotten-friend-the-info-panel/>

---

## 2. 목표 상태

### 2.1 화면

```
│ 정보  페이지  프레임  속성 … ⋯  » │
├───────────────────────────────────┤
│ 문서 규격                     3면 │
│ 너비  210.00 mm   높이  297.00 mm │
│ 여백                              │
│ 위     10.00 mm   아래   12.00 mm │
│ 안쪽   13.00 mm   바깥쪽 11.00 mm │
│ 도련                              │
│ 위      3.00 mm   아래    3.00 mm │
│ 안쪽    0.00 mm   바깥쪽  3.00 mm │
├───────────────────────────────────┤
│ 선택 프레임             2단 × 10행 │
│ 너비   85.00 mm   높이   49.00 mm │
├───────────────────────────────────┤
│ 마우스 위치                   3면 │
│ 면 X   30.00 mm   면 Y   25.00 mm │
│ 프레임 X 10.00 mm 프레임 Y 5.00 mm│
├───────────────────────────────────┤
│ 그리는 중               1단 × 10행 │  ← 드래그 중에만 표시
│ 너비   85.00 mm   높이   49.00 mm │
└───────────────────────────────────┘
```

### 2.2 동작 계약

| 상황 | 표시 |
| --- | --- |
| 문서 규격 | 현재 면의 크기·여백·도련. 맞쪽 문서는 안쪽/바깥쪽, 아니면 왼쪽/오른쪽. 마스터 편집 중이면 편집 중인 슬롯 규격. |
| 도련 피처가 꺼진 호스트(CTS 신문) | 도련을 숨긴다. |
| 선택·레이아웃 편집 | 선택한 프레임의 mm 크기. 정적 배치면 단·행 수를 함께 표시한다. 직선은 길이만 표시한다. |
| 텍스트·이미지·각주 편집 | 포커스를 가진 프레임 하나의 크기. 스레드의 다른 프레임은 포함하지 않는다. |
| 여러 프레임 선택 | 개수를 표시한다. 값이 모두 같으면 그 값을, 다르면 `혼합`을 표시한다. |
| 이동·크기 조절 드래그 | "선택 프레임"의 크기가 실시간으로 바뀐다. |
| 마우스 위치 (면) | 마우스가 놓인 면의 왼쪽 위 재단 모서리가 0이다. 면 밖이나 캔버스 밖이면 `—`. |
| 마우스 위치 (프레임) | 프레임의 바깥 왼쪽 위 모서리가 0이다(눈금자의 프레임 구간과 같은 기준). 회전 프레임은 회전된 축을 따른다. 대상 프레임이 없거나 여러 개면 `—`. |
| 프레임 그리는 중 | 지금 놓으면 만들어질 너비·높이. 정적 배치면 단·행 수도 표시한다. |
| 직선 그리는 중 | 길이와 각도(Shift 각도 제한 반영). |
| 안내선 끄는 중 | 위치(X 또는 Y)와 길이(도련 포함). |
| 드래그 종료·`Esc`·3px 미만 이동 | "그리는 중" 섹션을 표시하지 않는다. |
| 사이드바 접힘·다른 탭 활성 | 추적을 멈추고 이벤트 구독을 해제한다. |

### 2.3 설계 결정

| ID | 결정 | 이유 |
| --- | --- | --- |
| D-01 | `info`를 `BUILTIN_PANELS`의 **첫 항목**으로 둔다. CTS 광고지면편집(`ad`)에도 노출한다. | "여러 패널 중 제일 앞" 요구. 모든 역할에서 순서가 같다. |
| D-02 | **기본으로 열리는 탭은 바꾸지 않는다.** 저장된 탭이 없거나 목록에 없을 때의 대체 탭에서도 `info`를 제외한다. | "맨 앞"은 위치에 대한 요구다. 제외하지 않으면 탭 키가 잘못된 문서가 정보 탭으로 열린다(초안에서 기존 테스트 10건이 이 이유로 실패했다). |
| D-03 | "문서 규격"은 **현재 면의 규격**이다. | 데이터 모델에서 `width`·`height`·여백은 면마다 다를 수 있다. |
| D-04 | "문서 내 위치"는 **면 기준** 좌표다. | 눈금자와 안내선이 같은 기준을 쓴다. |
| D-05 | 프레임 크기는 엔진의 `absWidth`/`absHeight`로 읽는다. | 정적 프레임도 mm로 나오고, 드래그 중 값과 면 걸침 폭도 반영된다. |
| D-06 | 실시간 상태는 `InfoPane` 안의 훅이 가지며, 화면 프레임당 1회로 합친다. | 마우스 이동이 `LayoutEditor` 전체를 다시 렌더하지 않게 한다. |
| D-07 | `insertPreview`는 커밋과 **같은 함수**(`_resolveInsertGeometry`)로 계산한다. | 표시한 크기와 만들어진 크기가 어긋나지 않는다. |
| D-08 | 패널은 읽기 전용이다. | 편집은 "속성" 패널의 역할이다. |
| D-09 | 값은 소수 둘째 자리로 고정하고 `tabular-nums`를 쓴다. | 마우스를 움직일 때 글자 폭이 흔들리지 않는다. |

---

## 3. 원칙 적용 지점

| 원칙 | 적용 |
| --- | --- |
| 중복구현금지 | 규격 해석·좌표 변환·면 판정은 기존 엔진 함수를 쓴다. 포커스 프레임 해석은 눈금자 코드에서 `resolveFocusedFrame`으로 추출해 함께 쓴다. `formatMasterSlotSuffix`는 복사하지 않고 `lib/`로 옮긴다. |
| 근사구현금지 | 그리는 중 크기를 화면 픽셀로 어림하지 않는다(G6). |
| 덮어쓰기식 구현금지 | `_finishInsert`의 기하 계산은 새로 쓰지 않고 메서드로 옮긴다. 분기와 식은 그대로다. |
| 엔진우선·단일소스 | 정적 단·행 → mm 식을 `GridCalculatorEngine` 메서드로 모으고, `FrameEngine`의 기존 네 곳도 이 메서드를 쓰게 한다. |
| 정직한 구현 | 만들어지지 않을 드래그(임계값 미만, 배치 불가)는 크기를 표시하지 않는다. |

---

## 4. 구조와 위상

```
layout-element  InsertController ──insertPreview──▶ EditManager
                                                      │
layout-editor   LayoutEditor ─ infoPane props ─▶ EditorSidebar ─▶ InfoPane
                (현재 면·스크롤 영역·안내선)                        ├ useInfoTracking (이벤트·pointermove → rAF 1회)
                                                                   └ resolveInfoDocumentSpec (엔진 해석)
```

**위상 주의:** `layout-editor`는 `layout-element`를 빌드된 `dist/`로 소비한다. Phase A 뒤에 **dist를 빌드하지 않으면** Phase B의 타입 체크가 실패한다(`insertPreview` 타입 없음). `layout-element`는 git 서브모듈이므로 커밋과 푸시도 `layout-element` → `publix` 순서로 나눈다.

### 4.1 변경 파일 총괄

| 구분 | 파일 | WU |
| --- | --- | --- |
| MODIFY | `packages/layout-element/src/engine/grid-calculator-engine.ts` | A1 |
| MODIFY | `packages/layout-element/src/engine/frame-engine.ts` | A1 |
| MODIFY | `packages/layout-element/src/types/edit/insert.type.ts` | A2 |
| MODIFY | `packages/layout-element/src/edit/edit-manager.ts` | A2 |
| MODIFY | `packages/layout-element/src/edit/insert-controller.ts` | A2 |
| MODIFY | `packages/layout-element/src/edit/guides-integration.test.ts` | A2 |
| MODIFY | `packages/layout-element/docs/EDITING_EVENTS.md`, `docs/EDITING_INSERT.md` | A3 |
| BUILD | `packages/layout-element/dist/` | A4 |
| MODIFY | `packages/layout-editor/src/components/ruler/ruler-frame-extents.ts`, `use-ruler-frame-extents.ts` | B1 |
| NEW | `packages/layout-editor/src/lib/master-slot-label.ts` | B1 |
| NEW | `packages/layout-editor/src/components/info/document-spec.ts`, `frame-info.ts`, `use-info-tracking.ts`, `index.ts` | B2 |
| NEW | `packages/layout-editor/src/components/info/document-spec.test.ts`, `frame-info.test.ts` | B2 |
| NEW | `packages/layout-editor/src/components/pane/info-pane.tsx`, `info-pane.test.tsx` | B3 |
| MODIFY | `packages/layout-editor/src/components/pane/index.ts`, `editor-sidebar.tsx` | B3 |
| MODIFY | `packages/layout-editor/src/components/panel/panel-registry.ts`, `panel-registry.test.ts` | B3 |
| MODIFY | `packages/layout-editor/src/components/layout-editor.tsx` | B1·B3 |
| MODIFY | `apps/cts/layout/src/components/panels/panel-registrations.ts`, `panel-registrations.test.ts` | B4 |
| MODIFY | `apps/dtp/layout/src/components/panels/panel-registrations.test.ts` | B4 |
| MODIFY | 문서 4종(§5 WU-C1) | C1 |

---

## 5. WU 분해

> diff의 줄 번호는 2026-12-24 `26bcd3c8` 기준이다. 어긋나면 심볼로 찾는다.

### Phase A — `layout-element` (승인 필요)

#### WU-A1: 정적 배치 mm 환산을 그리드 엔진으로 모으기

- **선행 조건:** §10 승인 1.
- 동작 변화는 없다. 같은 식이 `FrameEngine`에 네 번 있던 것을 메서드 두 개로 모은다.

**[MODIFY] `packages/layout-element/src/engine/grid-calculator-engine.ts`**

```diff
@@ -233,4 +233,27 @@ export class GridCalculatorEngine {
   get lineGapMode(): LineGapMode {
     return this.paragraphStyle.lineGapMode ?? DEFAULT_LINE_GAP_MODE;
   }
+
+  /**
+   * 정적 배치의 컬럼 스팬 폭(mm). 컬럼 간격을 포함하고 그리드 밖 컬럼은 잘라낸다.
+   *
+   * @param left - 시작 컬럼 인덱스
+   * @param columns - 컬럼 스팬 수
+   * @returns 폭 (mm). 그리드 밖이면 0.
+   */
+  columnSpanWidthMm(left: number, columns: number): number {
+    const first = this.columnCoords[left];
+    const last = this.columnCoords[Math.min(this.columnCount, left + columns) - 1];
+    return first && last ? last.x2 - first.x1 : 0;
+  }
+
+  /**
+   * 정적 배치의 라인 스팬 높이(mm) — 마지막 라인의 줄 간격은 제외한다.
+   *
+   * @param lines - 라인 수
+   * @returns 높이 (mm)
+   */
+  lineSpanHeightMm(lines: number): number {
+    return this.lineHeight * lines - (this.lineHeight - this.fontSize);
+  }
 }
\ No newline at end of file
```

**[MODIFY] `packages/layout-element/src/engine/frame-engine.ts`**

```diff
@@ -1214,10 +1214,7 @@ export class FrameEngine {
     if (this.position !== 'absolute') {
       const gc = this._parent.gridCalculator;
       if (!gc) return 0;
-      const { columnCoords, columnCount } = gc;
-      const col = Math.min(columnCount, this.left + this.width) - 1;
-      if (col < 0 || !columnCoords[col] || !columnCoords[this.left]) return 0;
-      return columnCoords[col].x2 - columnCoords[this.left].x1;
+      return gc.columnSpanWidthMm(this.left, this.width);
     }
     return this.width;
   }
@@ -1240,8 +1237,8 @@ export class FrameEngine {
       if ((this._parent as { isTableCellEngine?: boolean }).isTableCellEngine) {
         return Math.max(0, gc.contentHeight);
       }
-      const { fontSize, lineHeight, contentHeight } = gc;
-      let calcHeight = lineHeight * this.height - (lineHeight - fontSize);
+      const { contentHeight } = gc;
+      let calcHeight = gc.lineSpanHeightMm(this.height);
       if (contentHeight) {
         const parentPadTop = this._parent.paddingTop;
         calcHeight = Math.min(calcHeight, contentHeight - (this.relTop - parentPadTop));
@@ -2234,10 +2231,7 @@ export class FrameEngine {
     if (this._data.position === 'absolute') return this._data.width;
     const gc = this._parent.gridCalculator;
     if (!gc) return 0;
-    const { columnCoords, columnCount } = gc;
-    const col = Math.min(columnCount, this._data.left + this._data.width) - 1;
-    if (col < 0 || !columnCoords[col] || !columnCoords[this._data.left]) return 0;
-    return columnCoords[col].x2 - columnCoords[this._data.left].x1;
+    return gc.columnSpanWidthMm(this._data.left, this._data.width);
   }

   /** 스팬 오버라이드를 무시한 선언 기하 높이 (`absHeight`와 동일 공식). */
@@ -2249,8 +2243,8 @@ export class FrameEngine {
     if ((this._parent as { isTableCellEngine?: boolean }).isTableCellEngine) {
       return Math.max(0, gc.contentHeight);
     }
-    const { fontSize, lineHeight, contentHeight } = gc;
-    let calcHeight = lineHeight * this._data.height - (lineHeight - fontSize);
+    const { lineHeight, contentHeight } = gc;
+    let calcHeight = gc.lineSpanHeightMm(this._data.height);
     if (contentHeight) {
       const parentPadTop = this._parent.paddingTop;
       const relTop = (gc.columnCoords[this._data.left]?.y1 ?? 0) + lineHeight * this._data.top;
```

- **완료 기준:** `layout-element` 기존 테스트 전체 통과(회귀 확인).

#### WU-A2: `insertPreview` 이벤트

- **선행 조건:** WU-A1.
- `null`은 프리뷰 종료를 뜻하며, 크기를 알린 드래그마다 한 번만 보낸다.
- `_dispatchLayoutPreview`처럼 `_dispatching` 가드를 두지 않는다. 드래그 중 반복되는 표시용 이벤트다.

**[MODIFY] `packages/layout-element/src/types/edit/insert.type.ts`**

```diff
@@ -47,6 +47,30 @@ export type InsertMode = {
   tableHeightMode?: TableRowHeightMode;
 };

+/**
+ * 삽입 드래그 중 실시간 크기 (`insertPreview` 이벤트).
+ * 지금 마우스를 놓으면 만들어질 요소의 크기이며, 커밋과 같은 계산 경로를 쓴다.
+ */
+export type InsertPreviewDetail =
+  | {
+      kind: 'rect';
+      type: Exclude<InsertType, 'line'>;
+      position: InsertPosition;
+      /** 너비 (mm) */
+      widthMm: number;
+      /** 높이 (mm) */
+      heightMm: number;
+      /** 정적 배치의 그리드 크기 (absolute면 없음) */
+      grid?: { columns: number; lines: number };
+    }
+  | {
+      kind: 'line';
+      /** 직선 길이 (mm) */
+      lengthMm: number;
+      /** 각도 (도, 시계 방향) */
+      angleDeg: number;
+    };
+
 /**
  * 삽입 완료 이벤트의 상세 정보.
  */
```

**[MODIFY] `packages/layout-element/src/edit/edit-manager.ts`**

```diff
@@ -35,7 +35,7 @@ import { clipRangeTotextFrame, computeThreadSelectionMaskRects, clampOffsetToThr
 import type { LayoutSelectionElement } from "@/components/edit/selection.element";
 import { SelectionRange } from "@/types/edit";
 import type { StorySelectionState } from "@/types/edit";
-import type { InsertMode, InsertEventDetail, InsertPosition, LayoutEditType, LayoutEditModeInput, LayoutAddEventDetail, LayoutRemoveEventDetail, EditModeState, FramePropertyChangeEventDetail, ContextMenuEventDetail, MasterAutoOverrideRequest, MasterPrimaryActivateDetail, PlaceGunItem, PlaceGunChangeEventDetail, PlaceGunBeforeEventDetail, PlaceGunAfterEventDetail, PlaceGunTargetElement, PlaceGunContentPlan, PlaceGunPlaceResult, PlaceGunTocStoryPlan, StoryPlaceContent, TocStoryPlaceContent, TableCellSelectionChangeDetail, TableCellSelection, ImagePropertyChangeEventDetail, ThreadChangeEventDetail, ThreadRejectReason, ThreadTarget, ThreadFrameState, LockupChangeEventDetail, ZIndexOrder, ZOrderChangeEventDetail, ZOrderChangeGroup, AlignCapability, AlignSelectedOptions, DistributeSelectedOptions, AlignChangeEventDetail, AlignFrameChangeItem } from "@/types/edit";
+import type { InsertMode, InsertEventDetail, InsertPreviewDetail, InsertPosition, LayoutEditType, LayoutEditModeInput, LayoutAddEventDetail, LayoutRemoveEventDetail, EditModeState, FramePropertyChangeEventDetail, ContextMenuEventDetail, MasterAutoOverrideRequest, MasterPrimaryActivateDetail, PlaceGunItem, PlaceGunChangeEventDetail, PlaceGunBeforeEventDetail, PlaceGunAfterEventDetail, PlaceGunTargetElement, PlaceGunContentPlan, PlaceGunPlaceResult, PlaceGunTocStoryPlan, StoryPlaceContent, TocStoryPlaceContent, TableCellSelectionChangeDetail, TableCellSelection, ImagePropertyChangeEventDetail, ThreadChangeEventDetail, ThreadRejectReason, ThreadTarget, ThreadFrameState, LockupChangeEventDetail, ZIndexOrder, ZOrderChangeEventDetail, ZOrderChangeGroup, AlignCapability, AlignSelectedOptions, DistributeSelectedOptions, AlignChangeEventDetail, AlignFrameChangeItem } from "@/types/edit";
 import type { PageVariableContext, TextVariableKind } from "@/types/layout/master-page.type";
 import type { DataRecord } from "@/types/layout/data-merge.type";
 import type { AtomicInlineTokenFields, StoryData, TableStoryData, TableData, PageData } from "@/types";
@@ -200,6 +200,7 @@ export type EditManagerEventType =
   | 'alignChange'
   | 'alignKeyObjectChange'
   | 'layoutPreview'
+  | 'insertPreview'
   | 'documentMutation'
   | 'noteFocusChange';

@@ -330,6 +331,8 @@ export type EditManagerEvent = {
   alignKeyObjectId?: string | null;
   /** 드래그·리사이즈 중 실시간 기하 프리뷰 (`layoutPreview` 이벤트에서만, null이면 프리뷰 종료) */
   layoutPreviewDetail?: LayoutPreviewDetail | null;
+  /** 삽입 드래그 중 실시간 크기 (`insertPreview` 이벤트에서만, null이면 프리뷰 종료) */
+  insertPreviewDetail?: InsertPreviewDetail | null;
   /** 각주 본문 편집 포커스 변경 (`noteFocusChange` 이벤트에서만, null이면 블러) */
   noteFocusDetail?: { footnoteId: string | null };
   /**
@@ -6071,6 +6074,28 @@ export class EditManager {
     }
   }

+  /**
+   * 삽입 드래그 크기 프리뷰를 발생시킨다. `null`이면 프리뷰 종료.
+   * @internal
+   */
+  _dispatchInsertPreview(detail: InsertPreviewDetail | null): void {
+    const listeners = this._listeners.get('insertPreview');
+    if (!listeners || listeners.size === 0) return;
+
+    for (const listener of listeners) {
+      try {
+        listener({
+          type: 'insertPreview',
+          textFrame: null as unknown as LayoutTextFrameElement,
+          controller: null,
+          insertPreviewDetail: detail,
+        });
+      } catch (e) {
+        editManagerLogger.error(e);
+      }
+    }
+  }
+
   _dispatchLayoutPreview(detail: LayoutPreviewDetail | null): void {
     const listeners = this._listeners.get('layoutPreview');
     if (!listeners || listeners.size === 0) return;
```

**[MODIFY] `packages/layout-element/src/edit/insert-controller.ts`**

```diff
@@ -25,7 +25,7 @@ import { computeLineEndpointGeometry } from "./frame-geometry-strategy";
 import { resolveSpanDocHost, buildSpanRowContext, spanRowDocMeta, spanRowPagesData } from "./span-edit-context";
 import type { SpanRowCtx } from "./span-edit-context";
 import { staticGridContains, clampStaticToContainer, clampAbsoluteToContainer, snapMmToGrid, mmToColumns, screenPointToContainerMm } from "@/utils";
-import type { InsertMode, InsertEventDetail } from "@/types/edit";
+import type { InsertMode, InsertEventDetail, InsertPreviewDetail } from "@/types/edit";
 import {
   SNAP_THRESHOLD_PX,
   snapAbsoluteInsertStart,
@@ -35,6 +35,15 @@ import {
 import { collectContainerSnapCandidates, getMountedPages, type ContainerSnapContext } from "./snap-context";
 import { buildTableData } from "./insert-table-data";

+/** 삽입될 요소의 컨테이너와 선언 기하 (static: 컬럼/라인, absolute: mm). */
+type InsertGeometry = {
+  container: LayoutPageElement | LayoutFrameElement | LayoutTableCellElement;
+  left: number;
+  top: number;
+  width: number;
+  height: number;
+};
+
 /** 드래그-삽입을 통한 새 요소 생성을 관리하는 컨트롤러. */
 export class InsertController {
   private _document: EditManagerHost & HTMLElement;
@@ -54,6 +63,10 @@ export class InsertController {
   private _lastPreviewRect: { left: number; top: number; width: number; height: number } | null = null;
   /** 커밋용 물리 행-로컬(mm) 드래그 사각형(뷰 변환 후) — 프리뷰와 동일 인코더 입력으로 WYSIWYP를 보장. */
   private _lastSpanRowRect: { left: number; top: number; width: number; height: number } | null = null;
+  /** 걸침 삽입의 해석된 크기 — `_lastSpanRowRect`와 함께 갱신된다. */
+  private _lastSpanSize: Pick<Extract<InsertPreviewDetail, { kind: 'rect' }>, 'widthMm' | 'heightMm' | 'grid'> | null = null;
+  /** 구독자에게 크기 프리뷰를 알린 상태인지 (종료 `null` 1회 발송용). */
+  private _insertPreviewActive = false;
   /**
    * 삽입 드래그 중 현재 하이라이트된 컨테이너.
    * `null`이면 하이라이트 없음. 드래그 영역이 다른 컨테이너를 가리키면 이전 하이라이트를
@@ -221,10 +234,12 @@ export class InsertController {
     this._shiftKey = event.shiftKey;
     if (this._mode?.type === 'line') {
       this._updateLinePreview();
+      this._emitInsertPreview(this._computeInsertPreview());
       return;
     }
     this._lastPreviewRect = this._updatePreview(this._startClientX, this._startClientY, this._currentClientX, this._currentClientY);
     this._updateInsertHighlight(this._lastPreviewRect);
+    this._emitInsertPreview(this._computeInsertPreview());
   }

   private _onMouseUp(event: MouseEvent): void {
@@ -251,6 +266,7 @@ export class InsertController {
     if (event.key === 'Shift' && this._isDragging && this._mode?.type === 'line') {
       this._shiftKey = true;
       this._updateLinePreview();
+      this._emitInsertPreview(this._computeInsertPreview());
     }
   }

@@ -258,6 +274,7 @@ export class InsertController {
     if (event.key === 'Shift' && this._isDragging && this._mode?.type === 'line') {
       this._shiftKey = false;
       this._updateLinePreview();
+      this._emitInsertPreview(this._computeInsertPreview());
     }
   }

@@ -327,17 +344,62 @@ export class InsertController {
       return;
     }

+    if (this._trySpanInsert(mode)) return;
+
+    const geometry = this._resolveInsertGeometry(mode, previewRect);
+    if (!geometry) {
+      this._cleanup();
+      return;
+    }
+    const { container, left, top, width, height } = geometry;
+    const manager = this._manager;
+    const zIndex = this._getNextZIndex(container);
+
+    const element = this._createElement(mode, container, left, top, width, height, zIndex);
+
+    this._cleanup();
+
+    const detail: InsertEventDetail = {
+      type: mode.type,
+      position: mode.position,
+      element,
+      container,
+      left,
+      top,
+      width,
+      height,
+      zIndex,
+      canceled: false,
+    };
+    manager._dispatchInsert(detail);
+
+    manager._dispatchLayoutAdd({
+      element,
+      container,
+      source: 'insert',
+    });
+  }
+
+  /**
+   * 프리뷰 사각형을 삽입될 요소의 컨테이너와 선언 기하로 해석한다.
+   *
+   * 커밋(`_finishInsert`)과 크기 프리뷰(`_emitInsertPreview`)가 공유하므로
+   * 드래그 중 알린 크기와 만들어진 크기가 어긋나지 않는다.
+   *
+   * @returns 컨테이너 좌표계 기하. 삽입할 수 없으면 `null`.
+   */
+  private _resolveInsertGeometry(
+    mode: InsertMode,
+    previewRect: { left: number; top: number; width: number; height: number },
+  ): InsertGeometry | null {
     const startX = previewRect.left;
     const startY = previewRect.top;
     const endX = previewRect.left + previewRect.width;
     const endY = previewRect.top + previewRect.height;

-    if (this._trySpanInsert(mode)) return;
-
     const container = this._resolveInsertContainer(startX, startY, endX, endY);
     if (!container) {
-      this._cleanup();
-      return;
+      return null;
     }

     const containerRect = container.getBoundingClientRect();
@@ -359,8 +421,6 @@ export class InsertController {

     const { left: leftMm, top: topMm } = this._screenToContainerMm(clampedStartX, clampedStartY, container);

-    const zIndex = this._getNextZIndex(container);
-
     let left: number;
     let top: number;
     let width: number;
@@ -369,8 +429,7 @@ export class InsertController {
     if (mode.position === 'static') {
       if (container instanceof LayoutTableCellElement) {
         if (widthMm > containerContentW || heightMm > containerContentH) {
-          this._cleanup();
-          return;
+          return null;
         }
         left = 0;
         top = 0;
@@ -402,33 +461,52 @@ export class InsertController {
     }

     if (width < 1 || height < 1) {
-      this._cleanup();
-      return;
+      return null;
     }

-    const element = this._createElement(mode, container, left, top, width, height, zIndex);
+    return { container, left, top, width, height };
+  }

-    this._cleanup();
+  /** 지금 놓으면 만들어질 요소의 크기를 계산한다. 만들어지지 않으면 `null`. */
+  private _computeInsertPreview(): InsertPreviewDetail | null {
+    const mode = this._mode;
+    if (!mode) return null;
+    const dragPx = Math.hypot(this._currentClientX - this._startClientX, this._currentClientY - this._startClientY);
+    if (dragPx < InsertController.DRAG_THRESHOLD) return null;

-    const detail: InsertEventDetail = {
-      type: mode.type,
-      position: mode.position,
-      element,
-      container,
-      left,
-      top,
-      width,
-      height,
-      zIndex,
-      canceled: false,
+    if (mode.type === 'line') {
+      const start = this._lineStartContainerMm;
+      const end = this._lineEndContainerMm;
+      if (!start || !end || Math.hypot(end.x - start.x, end.y - start.y) < LINE_MIN_LENGTH_MM) return null;
+      const line = endpointsToLineFrameRect(start, end, DEFAULT_LINE_STROKE_WIDTH_MM);
+      return { kind: 'line', lengthMm: line.width, angleDeg: line.rotation };
+    }
+
+    const base = { kind: 'rect', type: mode.type, position: mode.position } as const;
+    if (this._lastSpanSize) return { ...base, ...this._lastSpanSize };
+
+    const previewRect = this._lastPreviewRect;
+    if (!previewRect || previewRect.width <= 1 || previewRect.height <= 1) return null;
+    const geometry = this._resolveInsertGeometry(mode, previewRect);
+    if (!geometry) return null;
+    const { container, left, width, height } = geometry;
+    if (mode.position === 'absolute') return { ...base, widthMm: width, heightMm: height };
+
+    const model = container.model;
+    if (!model) return null;
+    return {
+      ...base,
+      widthMm: model.columnSpanWidthMm(left, width),
+      heightMm: container instanceof LayoutTableCellElement ? model.contentHeight : model.lineSpanHeightMm(height),
+      grid: { columns: width, lines: height },
     };
-    manager._dispatchInsert(detail);
+  }

-    manager._dispatchLayoutAdd({
-      element,
-      container,
-      source: 'insert',
-    });
+  /** 크기 프리뷰를 알린다. 알릴 크기가 없는 상태가 이어지면 다시 보내지 않는다. */
+  private _emitInsertPreview(detail: InsertPreviewDetail | null): void {
+    if (detail === null && !this._insertPreviewActive) return;
+    this._insertPreviewActive = detail !== null;
+    this._manager._dispatchInsertPreview(detail);
   }

   /**
@@ -755,6 +833,7 @@ export class InsertController {
     const placement = encodeSpanInsert(ctx.rowPages, rowRect, mode.position, template);
     if (!placement) {
       this._lastSpanRowRect = null;
+      this._lastSpanSize = null;
       return null;
     }
     const resolution = resolveCrossPage(
@@ -767,9 +846,20 @@ export class InsertController {
     );
     if (!resolution) {
       this._lastSpanRowRect = null;
+      this._lastSpanSize = null;
       return null;
     }
     this._lastSpanRowRect = rowRect;
+    this._lastSpanSize = {
+      widthMm: resolution.spanWidthMm,
+      heightMm: resolution.renderRect.height,
+      ...(mode.position === 'static' && {
+        grid: {
+          columns: resolution.totalColumns ?? placement.frameData.width,
+          lines: placement.frameData.height,
+        },
+      }),
+    };
     const renderLeftMm = ctx.pageViewLeftMm(placement.ownerPageIndex) + resolution.renderRect.left;
     const renderTopMm = resolution.renderRect.top;
     const screenPpm = manager.pageEl.ppm * manager.scale;
@@ -1400,6 +1490,7 @@ export class InsertController {
   /** 이벤트 리스너와 미리보기를 정리한다. */
   private _cleanup(): void {
     this._isDragging = false;
+    this._emitInsertPreview(null);
     this._dragPage = null;
     this._insertSnapCache.clear();
     this._lastSnappedAbsoluteRect = null;
@@ -1409,6 +1500,7 @@ export class InsertController {
     }
     this._lastPreviewRect = null;
     this._lastSpanRowRect = null;
+    this._lastSpanSize = null;
     this._lineStartContainerMm = null;
     this._lineEndContainerMm = null;
     this._lineContainer = null;
```


**테스트** — 기존 파일의 엔진 대역을 다시 쓰기 위해 같은 파일에 추가한다. 핵심 단언은 "마지막 프리뷰 크기 = 만들어진 프레임의 `absWidth`/`absHeight`"다.

**[MODIFY] `packages/layout-element/src/edit/guides-integration.test.ts`**

```diff
@@ -8,7 +8,7 @@ import '@/components/layout/canvas.element';
 import { InsertController } from './insert-controller';
 import { FontLoader } from '@/resource/font-loader';
 import { applyTransform, composeTransform, rotatedAabb, rotationAboutCenterTransform, translationTransform } from '@/engine';
-import type { DocumentData, PageData } from '@/types';
+import type { DocumentData, InsertMode, InsertPreviewDetail, PageData } from '@/types';

 const makePageData = (id: string, extra: Partial<PageData> = {}): PageData => ({
   id,
@@ -632,3 +632,126 @@ describe('Guides & Smart Snap DOM/Controller Integration', () => {
     docEl.remove();
   });
 });
+
+describe('insertPreview — 드래그 중 크기 = 만들어진 크기', () => {
+  const PPM = 2;
+  const PAGE_ORIGIN_PX = 100;
+  const toPx = (mm: number): number => PAGE_ORIGIN_PX + mm * PPM;
+
+  const setup = (mode: InsertMode, pageCount = 1) => {
+    stubFontLoaderReady();
+    const docEl = new LayoutDocumentElement();
+    docEl.crossPageSpan = pageCount > 1;
+    document.body.appendChild(docEl);
+    docEl.data = {
+      width: 200,
+      height: 300,
+      ...(pageCount > 1 && { spreadPages: 2, slotMode: 'positional' as const }),
+      columns: 2,
+      gap: 10,
+      paragraphStyle: { lineGap: 1.25 },
+      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
+      pages: Array.from({ length: pageCount }, (_, i) => makePageData(`p-prev-${i}`)),
+    };
+    const pages = docEl.items;
+    pages.forEach((page, i) => {
+      vi.spyOn(page, 'ppm', 'get').mockReturnValue(PPM);
+      vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(
+        new DOMRect(PAGE_ORIGIN_PX + i * 200 * PPM, PAGE_ORIGIN_PX, 200 * PPM, 300 * PPM),
+      );
+    });
+    vi.spyOn(docEl, 'getBoundingClientRect').mockReturnValue(
+      new DOMRect(PAGE_ORIGIN_PX, PAGE_ORIGIN_PX, 200 * PPM * pageCount, 300 * PPM),
+    );
+    const manager = docEl.editManager;
+    vi.spyOn(manager, 'resolvePageAtPoint').mockReturnValue(pages[0]!);
+    (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => [pages[0]!];
+
+    const previews: Array<InsertPreviewDetail | null> = [];
+    const inserted: LayoutFrameElement[] = [];
+    manager.addEventListener('insertPreview', (ev) => previews.push(ev.insertPreviewDetail ?? null));
+    manager.addEventListener('insert', (ev) => inserted.push(ev.element as LayoutFrameElement));
+    const controller = new InsertController(docEl, manager);
+    controller.setMode(mode);
+
+    const at = (type: string, x: number, y: number, init: MouseEventInit = {}): MouseEvent =>
+      new MouseEvent(type, { button: 0, clientX: toPx(x), clientY: toPx(y), ...init });
+    return {
+      previews,
+      inserted,
+      down: (x: number, y: number) => controller.startDrag(at('mousedown', x, y)),
+      move: (x: number, y: number, init?: MouseEventInit) => document.dispatchEvent(at('mousemove', x, y, init)),
+      up: (x: number, y: number) => document.dispatchEvent(at('mouseup', x, y)),
+      dispose: () => {
+        controller.destroy();
+        docEl.remove();
+      },
+    };
+  };
+
+  it('absolute: mm 크기를 알리고 놓으면 같은 크기의 프레임과 null 1회로 끝난다', () => {
+    const t = setup({ type: 'frame', position: 'absolute' });
+    t.down(30, 40);
+    t.move(75, 95);
+    const last = t.previews.at(-1);
+    expect(last).toEqual({ kind: 'rect', type: 'frame', position: 'absolute', widthMm: 45, heightMm: 55 });
+    t.up(75, 95);
+    expect(t.previews.filter((p) => p === null)).toHaveLength(1);
+    expect(t.previews.at(-1)).toBeNull();
+    expect(t.inserted[0]).toMatchObject({ absWidth: 45, absHeight: 55 });
+    t.dispose();
+  });
+
+  it('static: 그리드에 맞춘 크기가 만들어진 프레임의 absWidth/absHeight와 같다', () => {
+    const t = setup({ type: 'frame', position: 'static' });
+    t.down(12, 12);
+    t.move(90, 58);
+    const last = t.previews.at(-1);
+    t.up(90, 58);
+    const frame = t.inserted[0]!;
+    if (last?.kind !== 'rect') throw new Error('rect preview expected');
+    expect(last.grid).toEqual({ columns: frame.width, lines: frame.height });
+    expect(last.widthMm).toBeCloseTo(85, 5);
+    expect(last.widthMm).toBeCloseTo(frame.absWidth, 5);
+    expect(last.heightMm).toBeCloseTo(frame.absHeight, 5);
+    t.dispose();
+  });
+
+  it('line: 길이와 각도를 알리고 Shift 제약을 반영한다', () => {
+    const t = setup({ type: 'line', position: 'absolute' });
+    t.down(40, 40);
+    t.move(70, 80);
+    expect(t.previews.at(-1)).toMatchObject({ kind: 'line', lengthMm: 50, angleDeg: 53.13 });
+    t.move(80, 42, { shiftKey: true });
+    expect(t.previews.at(-1)).toMatchObject({ kind: 'line', angleDeg: 0 });
+    t.dispose();
+  });
+
+  it('임계값 미만이면 알리지 않고, ESC 취소는 null로 끝난다', () => {
+    const t = setup({ type: 'frame', position: 'absolute' });
+    t.down(30, 40);
+    t.move(30.5, 40.5);
+    expect(t.previews).toEqual([]);
+    t.move(60, 60);
+    expect(t.previews.at(-1)).not.toBeNull();
+    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
+    expect(t.previews.at(-1)).toBeNull();
+    expect(t.inserted).toEqual([]);
+    t.dispose();
+  });
+
+  it.each(['absolute', 'static'] as const)('면 걸침 %s: 걸친 전체 크기가 만들어진 프레임과 같다', (position) => {
+    const t = setup({ type: 'frame', position }, 2);
+    t.down(120, 50);
+    t.move(285, 100);
+    const last = t.previews.at(-1);
+    t.up(285, 100);
+    const frame = t.inserted[0]!;
+    if (last?.kind !== 'rect') throw new Error('rect preview expected');
+    expect(frame.engine?.crossPageSpan).not.toBeNull();
+    expect(last.widthMm).toBeGreaterThan(80);
+    expect(last.widthMm).toBeCloseTo(frame.absWidth, 5);
+    expect(last.heightMm).toBeCloseTo(frame.absHeight, 5);
+    t.dispose();
+  });
+});
```

- **완료 기준:** 추가 테스트 6건(절대·정적·직선·취소·면 걸침 2종) 통과, 타입 체크 통과.

#### WU-A3: 엔진 문서

| 파일 | 변경 |
| --- | --- |
| `docs/EDITING_EVENTS.md` §3.1·§3.2 | `'insertPreview'` 타입과 `insertPreviewDetail` 필드 추가 |
| `docs/EDITING_EVENTS.md` §4·§14 | 삽입 모드 행에 `insertPreview` 추가 |
| `docs/EDITING_EVENTS.md` §7.3 (신설) | 상세 필드, 발생 시점(mousemove·직선 Shift), `null` 종료 규칙, `_dispatching` 가드 미적용 |
| `docs/EDITING_INSERT.md` §8.7 (신설)·§12 | 커밋과 프리뷰가 `_resolveInsertGeometry`를 공유한다는 계약 |

#### WU-A4: dist 빌드 (승인 필요)

```bash
pnpm --filter layout-element build
```

- **완료 기준:** `node scripts/check-dist-stamp.mjs`(`packages/layout-element`에서 실행) 통과. 승인이 없으면 Phase B는 `blocked/unverifiable`로 보고한다.

### Phase B — `layout-editor`와 호스트

#### WU-B1: 공용 로직 추출

- **선행 조건:** 없음(동작 변화 없음).
- `formatMasterSlotSuffix`를 `layout-editor.tsx`에서 아래 파일로 옮긴다. `layout-editor.tsx` 쪽 삭제와 import는 WU-B3의 diff에 있다.

**[NEW] `packages/layout-editor/src/lib/master-slot-label.ts`**

```ts
/**
 * 마스터 슬롯 인덱스의 표시 접미사를 반환한다.
 * 1면은 빈 문자열, 2면은 `(왼면)`/`(오른면)`, 3면 이상은 `(1면)`/`(2면)`/`(3면)`… 형태로 표기한다.
 */
export const formatMasterSlotSuffix = (slotCount: number, slotIndex: number): string => {
  if (slotCount <= 1) return '';
  const safeIdx = slotIndex >= 0 && slotIndex < slotCount ? slotIndex : 0;
  if (slotCount === 2) return safeIdx === 1 ? ' (오른면)' : ' (왼면)';
  return ` (${safeIdx + 1}면)`;
};
```

**[MODIFY] `packages/layout-editor/src/components/ruler/ruler-frame-extents.ts`**

```diff
@@ -43,6 +43,21 @@ const resolveTableFrameId = (focused: Element): string | null => {
   return frame?.id || null;
 };

+/** 텍스트·각주·이미지 편집 중 포커스를 가진 요소를 반환한다. 편집 중이 아니면 `null`. */
+const resolveFocusedElement = (manager: RulerExtentManager): Element | null => {
+  if (manager.textEditMode) {
+    return manager.focusedTextFrame
+      ?? (manager.focusedNote !== null ? (manager.noteEditSession?.hostFrame ?? null) : null);
+  }
+  return manager.imageEditMode ? manager.focusedImage : null;
+};
+
+/** 텍스트·각주·이미지 편집 중 포커스를 가진 프레임을 반환한다. 없으면 `null`. */
+export const resolveFocusedFrame = (manager: RulerExtentManager): LayoutFrameElement | null => {
+  const focused = resolveFocusedElement(manager);
+  return focused !== null ? closestFrame(focused) : null;
+};
+
 /**
  * 눈금자에 시작·끝점을 표시할 요소를 편집 모드에 따라 해석한다.
  *
@@ -55,8 +70,7 @@ const resolveTableFrameId = (focused: Element): string | null => {
  */
 export const resolveRulerExtentTargets = (manager: RulerExtentManager): Element[] => {
   if (manager.textEditMode) {
-    const focused: Element | null = manager.focusedTextFrame
-      ?? (manager.focusedNote !== null ? (manager.noteEditSession?.hostFrame ?? null) : null);
+    const focused = resolveFocusedElement(manager);
     if (focused === null) return [];

     const chain = resolveThreadConnectorChain<LayoutFrameElement>(
@@ -82,7 +96,7 @@ export const resolveRulerExtentTargets = (manager: RulerExtentManager): Element[
   }

   if (manager.imageEditMode) {
-    const frame = manager.focusedImage !== null ? closestFrame(manager.focusedImage) : null;
+    const frame = resolveFocusedFrame(manager);
     return frame !== null ? [frame] : [];
   }

```

**[MODIFY] `packages/layout-editor/src/components/ruler/use-ruler-frame-extents.ts`**

```diff
@@ -9,7 +9,7 @@ import {
 } from './ruler-frame-extents';

 /** 표시 대상 또는 프레임 기하를 바꾸는 이벤트. */
-const EXTENT_EVENTS: ReadonlyArray<EditManagerEventType> = [
+export const FRAME_GEOMETRY_EVENTS: ReadonlyArray<EditManagerEventType> = [
   'layoutSelectionChange',
   'focusChange',
   'noteFocusChange',
@@ -80,7 +80,7 @@ export const useRulerFrameExtents = ({
     scheduleRef.current = schedule;
     schedule();

-    for (const type of EXTENT_EVENTS) manager.addEventListener(type, schedule);
+    for (const type of FRAME_GEOMETRY_EVENTS) manager.addEventListener(type, schedule);
     const scrollEl = scrollRef.current;
     scrollEl?.addEventListener('scroll', schedule, { passive: true });
     const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
@@ -88,7 +88,7 @@ export const useRulerFrameExtents = ({

     return () => {
       scheduleRef.current = () => {};
-      for (const type of EXTENT_EVENTS) manager.removeEventListener(type, schedule);
+      for (const type of FRAME_GEOMETRY_EVENTS) manager.removeEventListener(type, schedule);
       scrollEl?.removeEventListener('scroll', schedule);
       observer?.disconnect();
       if (rafId !== null) cancelAnimationFrame(rafId);
```

- **완료 기준:** 기존 눈금자 테스트가 수정 없이 통과.

#### WU-B2: 규격·크기·위치 해석과 추적 훅

- **선행 조건:** WU-A4, WU-B1.

**[NEW] `packages/layout-editor/src/components/info/index.ts`**

```ts
export * from './document-spec';
export * from './frame-info';
export * from './use-info-tracking';
```

**[NEW] `packages/layout-editor/src/components/info/document-spec.ts`**

```ts
import {
  resolveMasterSpecTargetContext,
  resolvePageSpecTargetContext,
  type DocumentData,
  type PageSpecTargetContext,
} from 'layout-element/react';
import { toPageListItems } from '../page/page-focus';
import { formatMasterSlotSuffix } from '../../lib/master-slot-label';

/** 정보 패널의 규격 표시 대상. */
export type InfoSpecTarget = {
  /** 현재 면 id (마스터 편집 중이면 슬롯 id). */
  activePageId: string | null;
  /** 편집 중인 마스터 id. 문서 편집이면 `null`. */
  editingMasterId: string | null;
};

/** 정보 패널에 표시할 규격 — 면설정 다이얼로그와 같은 엔진 해석 결과. */
export type InfoDocumentSpec = Pick<PageSpecTargetContext, 'edgeMode' | 'initialGeometry'> & {
  label: string | null;
};

/**
 * 면(또는 마스터 슬롯)의 표시 이름을 반환한다.
 *
 * @returns `3면`·`A-본문 (왼면)` 형태. 면이 하나뿐인 문서이거나 찾지 못하면 `null`.
 */
export const resolveInfoPageLabel = (
  doc: DocumentData,
  pageId: string | null,
  editingMasterId: string | null,
): string | null => {
  if (editingMasterId !== null) {
    const master = (doc.masters ?? []).find((m) => m.id === editingMasterId);
    if (!master) return null;
    const slotIndex = master.pages.findIndex((slot) => slot.id === pageId);
    return `${master.prefix}-${master.name}${formatMasterSlotSuffix(master.pages.length, slotIndex)}`;
  }
  const pages = doc.pages ?? [];
  if (pages.length <= 1) return null;
  const item = toPageListItems(pages).find((page) => page.id === pageId);
  return item ? `${item.pageNumber}면` : null;
};

/**
 * 현재 면의 유효 규격(크기·여백·도련)을 해석한다.
 *
 * 면마다 규격이 다를 수 있으므로 현재 면을 기준으로 하고, 현재 면이 없으면 첫 면을 쓴다.
 *
 * @returns 규격. 면이 없으면 `null`.
 */
export const resolveInfoDocumentSpec = (
  doc: DocumentData,
  { activePageId, editingMasterId }: InfoSpecTarget,
): InfoDocumentSpec | null => {
  if (editingMasterId !== null) {
    const slotIndex = (doc.masters ?? [])
      .find((m) => m.id === editingMasterId)
      ?.pages.findIndex((slot) => slot.id === activePageId) ?? -1;
    const context = resolveMasterSpecTargetContext(doc, editingMasterId, Math.max(0, slotIndex));
    return context && {
      edgeMode: context.edgeMode,
      initialGeometry: context.initialGeometry,
      label: resolveInfoPageLabel(doc, activePageId, editingMasterId),
    };
  }
  const pageId = activePageId ?? doc.pages?.[0]?.id ?? null;
  const context = pageId !== null ? resolvePageSpecTargetContext(doc, [pageId]) : null;
  return context && {
    edgeMode: context.edgeMode,
    initialGeometry: context.initialGeometry,
    label: resolveInfoPageLabel(doc, pageId, null),
  };
};
```

**[NEW] `packages/layout-editor/src/components/info/frame-info.ts`**

```ts
import { LayoutFrameElement } from 'layout-element';
import { screenPointToContainerMm, type EditManager } from 'layout-element/react';
import { resolveFocusedFrame, type RulerExtentManager } from '../ruler/ruler-frame-extents';

/** 정보 패널에 표시할 프레임 크기. 여러 프레임의 값이 다르면 해당 값은 `null`. */
export type InfoFrameSize = {
  count: number;
  widthMm: number | null;
  heightMm: number | null;
  /** 정적 배치의 그리드 크기. 하나라도 절대 배치이거나 값이 다르면 `null`. */
  grid: { columns: number; lines: number } | null;
  /** 모두 직선이면 `true` — 너비가 곧 길이다. */
  isLine: boolean;
};

export type InfoPoint = { xMm: number; yMm: number };

/** 마우스 위치 — 면 원점과 포커스 프레임 원점 기준. */
export type InfoPointer = {
  pageId: string;
  page: InfoPoint;
  frame: InfoPoint | null;
};

type PointerManager = RulerExtentManager & Pick<EditManager, 'resolvePageAtPoint' | 'screenPxToMm'>;

/** 표시 정밀도(0.01mm)로 반올림한다 — 부동소수 오차로 같은 크기가 '혼합'이 되지 않게 한다. */
const roundMm = (value: number): number => Math.round(value * 100) / 100;

/** 편집 중이면 포커스 프레임, 아니면 선택된 모든 프레임을 반환한다. */
export const resolveInfoFrames = (manager: RulerExtentManager): LayoutFrameElement[] => {
  if (manager.textEditMode || manager.imageEditMode) {
    const focused = resolveFocusedFrame(manager);
    return focused !== null ? [focused] : [];
  }
  return manager.selectedLayouts.filter(
    (el): el is LayoutFrameElement => el instanceof LayoutFrameElement,
  );
};

const commonValue = <T,>(values: readonly T[]): T | null => {
  const first = values[0];
  return first !== undefined && values.every((value) => value === first) ? first : null;
};

/**
 * 프레임들의 실제 크기(mm)를 엔진에서 읽는다.
 *
 * 정적 프레임도 mm로 환산된 `absWidth`/`absHeight`를 쓰며, 회전 프레임은 회전 전 크기다.
 */
export const readInfoFrameSize = (
  frames: readonly LayoutFrameElement[],
): InfoFrameSize | null => {
  if (frames.length === 0) return null;
  const allStatic = frames.every((frame) => (frame.position ?? 'static') === 'static');
  const columns = commonValue(
    frames.map((frame) => frame.engine?.crossPageSpan?.totalColumns ?? frame.width),
  );
  const lines = commonValue(frames.map((frame) => frame.height));
  return {
    count: frames.length,
    widthMm: commonValue(frames.map((frame) => roundMm(frame.absWidth))),
    heightMm: commonValue(frames.map((frame) => roundMm(frame.absHeight))),
    grid: allStatic && columns !== null && lines !== null ? { columns, lines } : null,
    isLine: frames.every((frame) => frame.shape === 'line'),
  };
};

/**
 * 화면 좌표를 면·포커스 프레임 기준 mm로 변환한다.
 *
 * 프레임 원점은 눈금자의 프레임 구간과 같은 바깥 모서리이고, 회전 프레임은 회전된 축을 따른다.
 * 프레임이 여러 개면 기준이 모호하므로 프레임 좌표를 내지 않는다.
 *
 * @returns 포인터가 면 위에 없으면 `null`.
 */
export const readInfoPointer = (
  manager: PointerManager,
  frames: readonly LayoutFrameElement[],
  clientX: number,
  clientY: number,
): InfoPointer | null => {
  const page = manager.resolvePageAtPoint(clientX, clientY);
  if (page === null) return null;
  const toPoint = (container: HTMLElement): InfoPoint => {
    const { left, top } = screenPointToContainerMm(
      container, clientX, clientY, (px) => manager.screenPxToMm(px), 0, 0,
    );
    return { xMm: left, yMm: top };
  };
  const frame = frames.length === 1 ? frames[0] : undefined;
  return {
    pageId: page.id,
    page: toPoint(page),
    frame: frame ? toPoint(frame) : null,
  };
};
```

**[NEW] `packages/layout-editor/src/components/info/use-info-tracking.ts`**

```ts
import * as React from 'react';
import { areStructuredValuesEqual } from 'layout-element/engine';
import type { EditManager, EditManagerEvent, InsertPreviewDetail } from 'layout-element/react';
import { FRAME_GEOMETRY_EVENTS } from '../ruler/use-ruler-frame-extents';
import {
  readInfoFrameSize,
  readInfoPointer,
  resolveInfoFrames,
  type InfoFrameSize,
  type InfoPointer,
} from './frame-info';

/** 정보 패널의 실시간 값. */
export type InfoTracking = {
  frameSize: InfoFrameSize | null;
  pointer: InfoPointer | null;
  insertPreview: InsertPreviewDetail | null;
};

const EMPTY_TRACKING: InfoTracking = { frameSize: null, pointer: null, insertPreview: null };

type UseInfoTrackingParams = {
  /** 패널이 화면에 보일 때만 추적한다. */
  enabled: boolean;
  manager: EditManager | null;
  scrollRef: React.RefObject<HTMLElement | null>;
  previewScale: number;
  /** undo/redo처럼 이벤트 없이 바뀌는 문서 데이터 (참조 변경 시 재계산). */
  documentData: unknown;
};

const isInsideRect = (rect: DOMRect, x: number, y: number): boolean =>
  x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

/**
 * 프레임 크기·마우스 위치·그리는 중 크기를 추적한다.
 *
 * 상태를 패널 안에 두어 마우스 이동이 `LayoutEditor`를 다시 렌더하지 않게 하고,
 * 모든 입력을 화면 프레임당 1회로 합쳐 값이 바뀐 때만 갱신한다.
 */
export const useInfoTracking = ({
  enabled,
  manager,
  scrollRef,
  previewScale,
  documentData,
}: UseInfoTrackingParams): InfoTracking => {
  const [tracking, setTracking] = React.useState<InfoTracking>(EMPTY_TRACKING);
  const scheduleRef = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    if (!enabled || manager === null) {
      setTracking(EMPTY_TRACKING);
      return;
    }

    let rafId: number | null = null;
    let client: { x: number; y: number } | null = null;
    let insertPreview: InsertPreviewDetail | null = null;

    const measure = (): void => {
      rafId = null;
      const frames = resolveInfoFrames(manager);
      const next: InfoTracking = {
        frameSize: readInfoFrameSize(frames),
        pointer: client !== null ? readInfoPointer(manager, frames, client.x, client.y) : null,
        insertPreview,
      };
      setTracking((prev) => (areStructuredValuesEqual(prev, next) ? prev : next));
    };
    const schedule = (): void => {
      rafId ??= requestAnimationFrame(measure);
    };
    const handlePointerMove = (event: PointerEvent): void => {
      const scrollEl = scrollRef.current;
      if (scrollEl === null) return;
      // 누른 채 이동하면 이벤트 대상이 눈금자 등에 묶이므로 위치만으로 판정한다.
      const overCanvas = isInsideRect(scrollEl.getBoundingClientRect(), event.clientX, event.clientY)
        && (event.buttons !== 0 || (event.target instanceof Node && scrollEl.contains(event.target)));
      if (!overCanvas && client === null) return;
      client = overCanvas ? { x: event.clientX, y: event.clientY } : null;
      schedule();
    };
    const handleInsertPreview = (event: EditManagerEvent): void => {
      insertPreview = event.insertPreviewDetail ?? null;
      schedule();
    };
    scheduleRef.current = schedule;
    schedule();

    for (const type of FRAME_GEOMETRY_EVENTS) manager.addEventListener(type, schedule);
    manager.addEventListener('insertPreview', handleInsertPreview);
    window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true });
    const scrollEl = scrollRef.current;
    scrollEl?.addEventListener('scroll', schedule, { passive: true });

    return () => {
      scheduleRef.current = () => {};
      for (const type of FRAME_GEOMETRY_EVENTS) manager.removeEventListener(type, schedule);
      manager.removeEventListener('insertPreview', handleInsertPreview);
      window.removeEventListener('pointermove', handlePointerMove, { capture: true });
      scrollEl?.removeEventListener('scroll', schedule);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [enabled, manager, scrollRef]);

  React.useEffect(() => {
    scheduleRef.current();
  }, [previewScale, documentData]);

  return tracking;
};
```

**[NEW] `packages/layout-editor/src/components/info/document-spec.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import type { DocumentData, PageData } from 'layout-element/react';
import { resolveInfoDocumentSpec, resolveInfoPageLabel } from './document-spec';

const page = (id: string, patch: Partial<PageData> = {}): PageData => ({
  id, width: 210, height: 297, columns: 1, gap: 0, children: [],
  paddingTop: 10, paddingRight: 20, paddingBottom: 15, paddingLeft: 12,
  bleedTop: 3, bleedRight: 3, bleedBottom: 3, bleedLeft: 0,
  ...patch,
} as PageData);

const makeDoc = (patch: Partial<DocumentData> = {}): DocumentData => ({
  width: 210, height: 297, columns: 1, gap: 0,
  pages: [page('p1'), page('p2', { width: 150, height: 200 })],
  masters: [{ id: 'm1', prefix: 'A', name: '본문', pages: [page('s1'), page('s2', { width: 180 })] }],
  ...patch,
} as DocumentData);

describe('resolveInfoDocumentSpec', () => {
  it('현재 면의 크기·여백·도련을 물리 방향으로 해석한다', () => {
    const spec = resolveInfoDocumentSpec(makeDoc(), { activePageId: 'p2', editingMasterId: null });
    expect(spec).toMatchObject({
      label: '2면',
      edgeMode: 'physical',
      initialGeometry: { width: 150, height: 200, paddingLeft: 12, paddingRight: 20, bleedLeft: 0, bleedRight: 3 },
    });
  });

  it('맞쪽 문서는 안쪽/바깥쪽으로 해석해 좌우 면의 값이 대칭이 된다', () => {
    const doc = makeDoc({ spreadPages: 2, pages: [page('p1'), page('p2', { paddingLeft: 20, paddingRight: 12 })] });
    const specs = ['p1', 'p2'].map((id) =>
      resolveInfoDocumentSpec(doc, { activePageId: id, editingMasterId: null }));
    expect(specs.map((spec) => spec?.edgeMode)).toEqual(['facing', 'facing']);
    expect(specs[0]?.initialGeometry.paddingLeft).toBe(specs[1]?.initialGeometry.paddingLeft);
  });

  it('현재 면이 없으면 첫 면을, 면이 없으면 null을 반환한다', () => {
    expect(resolveInfoDocumentSpec(makeDoc(), { activePageId: null, editingMasterId: null })?.label).toBe('1면');
    expect(resolveInfoDocumentSpec(makeDoc({ pages: [] }), { activePageId: null, editingMasterId: null })).toBeNull();
  });

  it('마스터 편집 중에는 편집 중인 슬롯 규격을 해석한다', () => {
    const spec = resolveInfoDocumentSpec(makeDoc(), { activePageId: 's2', editingMasterId: 'm1' });
    expect(spec).toMatchObject({ label: 'A-본문 (오른면)', initialGeometry: { width: 180 } });
  });
});

describe('resolveInfoPageLabel', () => {
  it('면이 하나뿐인 문서에서는 이름을 표시하지 않는다', () => {
    expect(resolveInfoPageLabel(makeDoc({ pages: [page('p1')] }), 'p1', null)).toBeNull();
  });
});
```

**[NEW] `packages/layout-editor/src/components/info/frame-info.test.ts`**

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LayoutFrameElement } from 'layout-element';
import { readInfoFrameSize, readInfoPointer, resolveInfoFrames } from './frame-info';

type FramePatch = {
  position?: 'static' | 'absolute'; width?: number; height?: number;
  absWidth?: number; absHeight?: number; shape?: string; engine?: unknown;
};

/** 엔진 없이 읽기 대상 속성만 덮어쓴 실제 프레임 요소. */
const makeFrame = (patch: FramePatch): LayoutFrameElement => {
  const frame = document.createElement('x-layout-frame') as LayoutFrameElement;
  for (const [key, value] of Object.entries(patch)) Object.defineProperty(frame, key, { value });
  return frame;
};

type PointerManager = Parameters<typeof readInfoPointer>[0];
const makeManager = (patch: Partial<PointerManager> = {}): PointerManager => ({
  textEditMode: false, imageEditMode: false, focusedTextFrame: null, focusedNote: null,
  noteEditSession: null, focusedImage: null, selectedLayouts: [],
  getStories: () => [], getTableStories: () => [],
  resolvePageAtPoint: () => null,
  screenPxToMm: (px) => px / 2,
  ...patch,
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('resolveInfoFrames', () => {
  it('선택 모드는 선택 프레임 전부, 편집 모드는 포커스 프레임 하나만 반환한다', () => {
    const a = makeFrame({});
    const b = makeFrame({});
    const text = document.createElement('x-layout-text-frame');
    a.appendChild(text);
    const selectedLayouts = [a, b] as unknown as PointerManager['selectedLayouts'];
    const focusedTextFrame = text as unknown as PointerManager['focusedTextFrame'];
    expect(resolveInfoFrames(makeManager({ selectedLayouts }))).toEqual([a, b]);
    expect(resolveInfoFrames(makeManager({ selectedLayouts, textEditMode: true, focusedTextFrame }))).toEqual([a]);
    expect(resolveInfoFrames(makeManager({ selectedLayouts, textEditMode: true }))).toEqual([]);
  });
});

describe('readInfoFrameSize', () => {
  it('정적 프레임도 mm 크기를 읽고 단·행을 함께 낸다', () => {
    const frame = makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49 });
    expect(readInfoFrameSize([frame])).toEqual({
      count: 1, widthMm: 85, heightMm: 49, grid: { columns: 2, lines: 10 }, isLine: false,
    });
  });

  it('여러 프레임의 값이 다르면 그 값만 null이고, 절대 배치가 섞이면 단·행을 내지 않는다', () => {
    const frames = [
      makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49 }),
      makeFrame({ position: 'absolute', width: 85, height: 30, absWidth: 85.0000001, absHeight: 30 }),
    ];
    expect(readInfoFrameSize(frames)).toEqual({ count: 2, widthMm: 85, heightMm: null, grid: null, isLine: false });
    expect(readInfoFrameSize([])).toBeNull();
  });

  it('걸침 정적 프레임은 총단수를 쓴다', () => {
    const frame = makeFrame({
      position: 'static', width: 1, height: 5, absWidth: 170, absHeight: 24,
      engine: { crossPageSpan: { totalColumns: 3 } },
    });
    expect(readInfoFrameSize([frame])?.grid).toEqual({ columns: 3, lines: 5 });
  });
});

describe('readInfoPointer', () => {
  const mount = (frame: LayoutFrameElement): HTMLElement => {
    const page = document.createElement('x-layout-page');
    page.id = 'p1';
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 400, 600));
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(140, 90, 100, 60));
    page.append(frame);
    return page;
  };
  const managerFor = (page: HTMLElement): PointerManager =>
    makeManager({ resolvePageAtPoint: () => page as ReturnType<PointerManager['resolvePageAtPoint']> });

  it('면 원점과 프레임 바깥 모서리 원점 기준 mm를 낸다', () => {
    const frame = makeFrame({});
    const page = mount(frame);
    expect(readInfoPointer(managerFor(page), [frame], 160, 100)).toEqual({
      pageId: 'p1', page: { xMm: 30, yMm: 25 }, frame: { xMm: 10, yMm: 5 },
    });
  });

  it('회전 프레임은 회전된 축을 따른다', () => {
    // 프레임 원점 (20,20)mm을 중심으로 90° 회전: 지면 +Y가 프레임 +X다.
    const frame = makeFrame({
      engine: { absTransformS: { a: 0, b: 1, c: -1, d: 0, e: 40, f: 0 }, absRect: { absLeft: 20, absTop: 20 } },
    });
    const page = mount(frame);
    const pointer = readInfoPointer(managerFor(page), [frame], 100 + 15 * 2, 50 + 30 * 2);
    expect(pointer?.frame?.xMm).toBeCloseTo(10, 5);
    expect(pointer?.frame?.yMm).toBeCloseTo(5, 5);
  });

  it('프레임이 여럿이면 프레임 좌표가, 면 밖이면 전체가 null이다', () => {
    const frame = makeFrame({});
    const page = mount(frame);
    expect(readInfoPointer(managerFor(page), [frame, makeFrame({})], 160, 100)?.frame).toBeNull();
    expect(readInfoPointer(makeManager(), [frame], 0, 0)).toBeNull();
  });
});
```

- **완료 기준:** 위 두 테스트 파일 통과.

#### WU-B3: 정보 패널과 배선

- **선행 조건:** WU-B2.
- 새 UI 프리미티브는 없다. `DESIGNS.md` §6.2의 인스펙터 overline·`p-2.5` 규격과 시맨틱 토큰만 쓴다.

**[NEW] `packages/layout-editor/src/components/pane/info-pane.tsx`**

```tsx
import * as React from 'react';
import type { DocumentData } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import { useEditorFeatures } from '../features/features-context';
import {
  resolveInfoDocumentSpec,
  resolveInfoPageLabel,
  useInfoTracking,
  type InfoFrameSize,
  type InfoPoint,
  type InfoSpecTarget,
  type InfoTracking,
} from '../info';
import type { GuideDragPreview } from '../ruler/use-guide-interaction';

/** `LayoutEditor`가 정보 패널에 공급하는 값. */
export type InfoPaneHostProps = InfoSpecTarget & {
  /** 캔버스 스크롤 컨테이너 — 마우스 위치 추적 범위. */
  scrollRef: React.RefObject<HTMLElement | null>;
  previewScale: number;
  /** 끌고 있는 안내선. */
  guideDrag: GuideDragPreview | null;
};

export type InfoPaneProps = InfoPaneHostProps & {
  pageData?: DocumentData | undefined;
  /** 사이드바 열림 여부 — 접혀 있으면 추적을 멈춘다. */
  sidebarOpen: boolean;
};

const MM_FRACTION_DIGITS = 2;
const EMPTY_VALUE = '—';
const MIXED_VALUE = '혼합';

const formatNumber = (value: number): string => {
  const text = value.toFixed(MM_FRACTION_DIGITS);
  return Number(text) === 0 ? (0).toFixed(MM_FRACTION_DIGITS) : text;
};
const formatMm = (value: number | null): string =>
  value === null ? MIXED_VALUE : `${formatNumber(value)} mm`;
const formatPoint = (point: InfoPoint | null | undefined): [string, string] =>
  point ? [formatMm(point.xMm), formatMm(point.yMm)] : [EMPTY_VALUE, EMPTY_VALUE];
const formatGrid = (grid: { columns: number; lines: number }): string =>
  `${grid.columns}단 × ${grid.lines}행`;

type InfoSectionProps = {
  title: string;
  note?: string | null | undefined;
  children: React.ReactNode;
};

const InfoSection = ({ title, note, children }: InfoSectionProps): React.ReactElement => {
  const titleId = React.useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-1.5 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </h3>
        {note ? <span className="truncate text-[11px] text-foreground">{note}</span> : null}
      </div>
      {children}
    </section>
  );
};

type InfoRowsProps = { rows: ReadonlyArray<readonly [label: string, value: string]> };

const InfoRows = ({ rows }: InfoRowsProps): React.ReactElement => (
  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
    {rows.map(([label, value]) => (
      <div key={label} className="flex items-baseline justify-between gap-2">
        <dt className="shrink-0 text-muted-foreground">{label}</dt>
        <dd className="truncate font-mono tabular-nums text-foreground">{value}</dd>
      </div>
    ))}
  </dl>
);

const frameSizeRows = (size: InfoFrameSize): InfoRowsProps['rows'] =>
  size.isLine
    ? [['길이', formatMm(size.widthMm)]]
    : [['너비', formatMm(size.widthMm)], ['높이', formatMm(size.heightMm)]];

type DrawingInfo = { title: string; note: string | null; rows: InfoRowsProps['rows'] };

/** 그리는 중인 프레임·직선 또는 끌고 있는 안내선의 크기를 표시 행으로 만든다. */
const resolveDrawingInfo = (
  insertPreview: InfoTracking['insertPreview'],
  guideDrag: GuideDragPreview | null,
): DrawingInfo | null => {
  if (insertPreview?.kind === 'line') {
    return {
      title: '그리는 중',
      note: '직선',
      rows: [['길이', formatMm(insertPreview.lengthMm)], ['각도', `${formatNumber(insertPreview.angleDeg)}°`]],
    };
  }
  if (insertPreview) {
    return {
      title: '그리는 중',
      note: insertPreview.grid ? formatGrid(insertPreview.grid) : null,
      rows: [['너비', formatMm(insertPreview.widthMm)], ['높이', formatMm(insertPreview.heightMm)]],
    };
  }
  if (guideDrag) {
    const { axis, offsetMm, pxPerMm, pageRect } = guideDrag;
    const lengthMm = axis === 'x'
      ? pageRect.height / pxPerMm + guideDrag.bleedTop + guideDrag.bleedBottom
      : pageRect.width / pxPerMm + guideDrag.bleedLeft + guideDrag.bleedRight;
    return {
      title: '안내선',
      note: axis === 'x' ? '세로' : '가로',
      rows: [[axis === 'x' ? 'X' : 'Y', formatMm(offsetMm)], ['길이', formatMm(lengthMm)]],
    };
  }
  return null;
};

/**
 * 읽기 전용 정보 패널 — 문서 규격, 선택 프레임 크기, 마우스 위치, 그리는 중 크기.
 */
export const InfoPane = ({
  pageData,
  sidebarOpen,
  activePageId,
  editingMasterId,
  scrollRef,
  previewScale,
  guideDrag,
}: InfoPaneProps): React.ReactElement => {
  const manager = useEditManagerContext();
  const { bleed: showBleed } = useEditorFeatures();
  const { frameSize, pointer, insertPreview } = useInfoTracking({
    enabled: sidebarOpen,
    manager,
    scrollRef,
    previewScale,
    documentData: pageData,
  });
  const spec = React.useMemo(
    () => (pageData ? resolveInfoDocumentSpec(pageData, { activePageId, editingMasterId }) : null),
    [pageData, activePageId, editingMasterId],
  );
  const drawing = resolveDrawingInfo(insertPreview, guideDrag);
  const [leftLabel, rightLabel] = spec?.edgeMode === 'facing' ? ['안쪽', '바깥쪽'] : ['왼쪽', '오른쪽'];
  const [pageX, pageY] = formatPoint(pointer?.page);
  const [frameX, frameY] = formatPoint(pointer?.frame);

  return (
    <div className="h-full divide-y overflow-y-auto" data-testid="info-pane">
      <InfoSection title="문서 규격" note={spec?.label}>
        {spec ? (
          <>
            <InfoRows
              rows={[['너비', formatMm(spec.initialGeometry.width)], ['높이', formatMm(spec.initialGeometry.height)]]}
            />
            <h4 className="pt-1 text-[11px] text-muted-foreground">여백</h4>
            <InfoRows
              rows={[
                ['위', formatMm(spec.initialGeometry.paddingTop)],
                ['아래', formatMm(spec.initialGeometry.paddingBottom)],
                [leftLabel, formatMm(spec.initialGeometry.paddingLeft)],
                [rightLabel, formatMm(spec.initialGeometry.paddingRight)],
              ]}
            />
            {showBleed && (
              <>
                <h4 className="pt-1 text-[11px] text-muted-foreground">도련</h4>
                <InfoRows
                  rows={[
                    ['위', formatMm(spec.initialGeometry.bleedTop)],
                    ['아래', formatMm(spec.initialGeometry.bleedBottom)],
                    [leftLabel, formatMm(spec.initialGeometry.bleedLeft)],
                    [rightLabel, formatMm(spec.initialGeometry.bleedRight)],
                  ]}
                />
              </>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">표시할 면이 없습니다.</p>
        )}
      </InfoSection>

      <InfoSection
        title="선택 프레임"
        note={frameSize && (frameSize.count > 1 ? `${frameSize.count}개` : frameSize.grid && formatGrid(frameSize.grid))}
      >
        {frameSize ? (
          <InfoRows rows={frameSizeRows(frameSize)} />
        ) : (
          <p className="text-xs text-muted-foreground">선택한 프레임이 없습니다.</p>
        )}
      </InfoSection>

      <InfoSection
        title="마우스 위치"
        note={pageData && pointer ? resolveInfoPageLabel(pageData, pointer.pageId, editingMasterId) : null}
      >
        <InfoRows rows={[['면 X', pageX], ['면 Y', pageY], ['프레임 X', frameX], ['프레임 Y', frameY]]} />
      </InfoSection>

      {drawing && (
        <InfoSection title={drawing.title} note={drawing.note}>
          <InfoRows rows={drawing.rows} />
        </InfoSection>
      )}
    </div>
  );
};
```

**[MODIFY] `packages/layout-editor/src/components/pane/index.ts`**

```diff
@@ -2,6 +2,7 @@ export * from './data-merge-panel';
 export * from './editor-sidebar';
 export * from './frame-style-inspector-pane';
 export * from './frame-tree-pane';
+export * from './info-pane';
 export * from './page-pane';
 export * from './place-gun-panel';
 export * from './preflight-pane';
```

**[MODIFY] `packages/layout-editor/src/components/pane/editor-sidebar.tsx`**

```diff
@@ -17,6 +17,7 @@ import {
   TooltipTrigger,
 } from '@publix/ui';
 import { MoreHorizontal, PanelRightClose } from 'lucide-react';
+import { InfoPane, type InfoPaneHostProps } from './info-pane';
 import { PagePane, type PagePaneProps } from './page-pane';
 import { FrameTreePane, type FrameTreeHostProps } from './frame-tree-pane';
 import { FrameStyleInspectorPane, type FrameStyleInspectorPaneProps } from './frame-style-inspector-pane';
@@ -56,6 +57,8 @@ type EditorSidebarProps = {
   open: boolean;
   /** Called with the requested open state (sash, collapse button, icon rail). */
   onOpenChange: (open: boolean) => void;
+  /** 정보 패널에 전달할 현재 면·캔버스 스크롤 영역·안내선 드래그 상태. */
+  infoPane?: InfoPaneHostProps;
   /** 페이지 패널에 전달할 포커스 상태와 핸들러. */
   pagePane?: PagePaneProps;
   /** 프레임 패널에 전달할 포커스 상태·편집 모드·삭제 핸들러. */
@@ -66,19 +69,22 @@ type EditorSidebarProps = {
   preflightPane?: PreflightHostProps;
   /** 상시 스타일 인스펙터 패널에 전달할 선택 스타일·명명 스타일 핸들러. */
   styleInspectorPane?: TextStyleInspectorPaneProps;
-  /** 복원할 초기 활성 탭 키. 목록에 없으면 첫 패널 키로 폴백한다. */
+  /** 복원할 초기 활성 탭 키. 목록에 없으면 정보 패널을 뺀 첫 패널 키로 폴백한다. */
   initialActiveTab?: string;
 };

 /** Sidebar open/close animation duration (ms). */
 const SIDEBAR_TRANSITION_MS = 200;
 const TAB_OVERFLOW_TRIGGER_WIDTH = 28;
+/** 맨 앞에 놓이지만 보조 정보라 폴백 기본 탭으로는 쓰지 않는 패널. */
+const INFO_PANEL_KEY = 'info';

 const EditorSidebar = React.forwardRef<EditorSidebarHandle, EditorSidebarProps>(function EditorSidebar({
   panels,
   pageData,
   open,
   onOpenChange,
+  infoPane,
   pagePane,
   frameTreePane,
   frameInspectorPane,
@@ -139,7 +145,7 @@ const EditorSidebar = React.forwardRef<EditorSidebarHandle, EditorSidebarProps>(
   const panelKeys = React.useMemo(() => visiblePanels.map((panel) => panel.key), [visiblePanels]);
   const defaultTab = initialActiveTab !== undefined && panelKeys.includes(initialActiveTab)
     ? initialActiveTab
-    : (visiblePanels[0]?.key ?? '');
+    : ((visiblePanels.find((panel) => panel.key !== INFO_PANEL_KEY) ?? visiblePanels[0])?.key ?? '');
   const [activeTab, setActiveTab] = React.useState<string>(defaultTab);
   React.useEffect(() => {
     setActiveTab(defaultTab);
@@ -375,6 +381,13 @@ const EditorSidebar = React.forwardRef<EditorSidebarHandle, EditorSidebarProps>(
                 ...(pageData !== undefined && { pageData }),
                 sidebarOpen: open,
               };
+              if (panel.key === INFO_PANEL_KEY) {
+                return (
+                  <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
+                    {infoPane ? <InfoPane pageData={pageData} sidebarOpen={open} {...infoPane} /> : null}
+                  </TabsContent>
+                );
+              }
               if (panel.key === 'page') {
                 return (
                   <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
```

**[MODIFY] `packages/layout-editor/src/components/panel/panel-registry.ts`**

```diff
@@ -1,6 +1,6 @@
 import * as React from 'react';
 import type { DocumentData } from 'layout-element/react';
-import { BookOpen, ClipboardCheck, Files, Layers, Link2, ListTree, SlidersHorizontal, Type } from 'lucide-react';
+import { BookOpen, ClipboardCheck, Files, Info, Layers, Link2, ListTree, SlidersHorizontal, Type } from 'lucide-react';
 import { BookPane, CrossReferencesPane, IndexPane } from '../pane';

 /** 등록 패널이 받는 범용 props — 컨텍스트(EditManager/Units/Features 및 호스트 컨텍스트)는 Provider로 공급된다. */
@@ -32,12 +32,13 @@ export type PanelRegistration = {
 const builtinPassThroughMarker = (): React.ReactElement | null => null;

 /**
- * 패키지 내장 패널 등록 — page/frame/preflight.
+ * 패키지 내장 패널 등록 — 배열 순서가 탭 순서이며 정보(info)가 맨 앞이다.
  * 호스트는 이 목록과 자기 패널을 조립해 `panels` prop으로 전달한다.
- * 사이드바는 key 'page'/'frame'/'preflight' 활성 시 component 대신 기존 pass-through
- * props(pagePane/frameTreePane/preflightPane)로 해당 패널을 렌더한다(내부 계약).
+ * `builtinPassThroughMarker`로 등록된 key는 사이드바가 component 대신 pass-through
+ * props(infoPane/pagePane/frameTreePane 등)로 렌더한다(내부 계약).
  */
 export const BUILTIN_PANELS: readonly PanelRegistration[] = [
+  { key: 'info', label: '정보', icon: Info, component: builtinPassThroughMarker },
   { key: 'page', label: '페이지', icon: Files, component: builtinPassThroughMarker },
   { key: 'frame', label: '프레임', icon: Layers, component: builtinPassThroughMarker },
   { key: 'frame-props', label: '속성', icon: SlidersHorizontal, component: builtinPassThroughMarker },
```

**[MODIFY] `packages/layout-editor/src/components/panel/panel-registry.test.ts`**

```diff
@@ -2,9 +2,9 @@ import { describe, expect, it } from 'vitest';
 import { BUILTIN_PANELS } from '../panel/panel-registry';

 describe('BUILTIN_PANELS', () => {
-  it('registers page, frame, frame-props, style, and preflight, in order, with their labels', () => {
-    expect(BUILTIN_PANELS.map((panel) => panel.key)).toEqual(['page', 'frame', 'frame-props', 'style', 'preflight', 'index', 'cross-references', 'book']);
-    expect(BUILTIN_PANELS.map((panel) => panel.label)).toEqual(['페이지', '프레임', '속성', '스타일', '검수', '색인', '상호 참조', '북']);
+  it('registers info first, then page, frame, frame-props, style, and preflight, in order, with their labels', () => {
+    expect(BUILTIN_PANELS.map((panel) => panel.key)).toEqual(['info', 'page', 'frame', 'frame-props', 'style', 'preflight', 'index', 'cross-references', 'book']);
+    expect(BUILTIN_PANELS.map((panel) => panel.label)).toEqual(['정보', '페이지', '프레임', '속성', '스타일', '검수', '색인', '상호 참조', '북']);
   });

   it('gives every built-in panel an icon for the collapsed rail', () => {
```

**[MODIFY] `packages/layout-editor/src/components/layout-editor.tsx`**

```diff
@@ -13,6 +13,7 @@ import {
   AlertDialogTitle,
 } from '@publix/ui';
 import { ColorRegistry, FontLoader, LayoutFrameElement } from 'layout-element';
+import { formatMasterSlotSuffix } from '../lib/master-slot-label';
 import { readPageDataFlushed } from '../lib/read-page-data';
 import { createLogger, ErrorCode } from '@publix/core';
 import { PAGE_ADD_MAX_COUNT, type LayoutOp, type ProposalMessage, type LayoutSessionScope, type PlaceGunPlaceOp } from '@publix/dto';
@@ -492,17 +493,6 @@ type LayoutEditorProps = {
   bookAdapter?: BookHostAdapter;
 };

-/**
- * 마스터 슬롯 인덱스의 표시 접미사를 반환한다.
- * 1면은 빈 문자열, 2면은 `(왼면)`/`(오른면)`, 3면 이상은 `(1면)`/`(2면)`/`(3면)`… 형태로 표기한다.
- */
-const formatMasterSlotSuffix = (slotCount: number, slotIndex: number): string => {
-  if (slotCount <= 1) return '';
-  const safeIdx = slotIndex >= 0 && slotIndex < slotCount ? slotIndex : 0;
-  if (slotCount === 2) return safeIdx === 1 ? ' (오른면)' : ' (왼면)';
-  return ` (${safeIdx + 1}면)`;
-};
-
 /**
  * 프리플라이트 이슈 대상 프레임을 선택하고, 선택된 프레임의 DOM 요소를 반환한다.
  *
@@ -4512,6 +4502,13 @@ export const LayoutEditor = React.forwardRef<LayoutEditorHandle, LayoutEditorPro
                   panels={panels ?? BUILTIN_PANELS}
                   pageData={pageData}
                   initialActiveTab={initialEditorMetadata?.sidebarTab ?? defaultSidebarTab}
+                  infoPane={{
+                    activePageId: effectiveActivePageId,
+                    editingMasterId: editingContext.kind === 'master' ? editingContext.masterId : null,
+                    scrollRef: previewScrollRef,
+                    previewScale,
+                    guideDrag: guideDragPreview,
+                  }}
                   pagePane={{
                     pages: focusPages,
                     spreadPages: pageData.spreadPages ?? 1,
```

**[NEW] `packages/layout-editor/src/components/pane/info-pane.test.tsx`**

```tsx
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { DocumentData, EditManager, EditManagerEvent, EditManagerEventType } from 'layout-element/react';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { BUILTIN_PANELS } from '../panel/panel-registry';
import type { GuideDragPreview } from '../ruler/use-guide-interaction';
import { EditorSidebar } from './editor-sidebar';
import { InfoPane, type InfoPaneProps } from './info-pane';

const DOC = {
  width: 210, height: 297, columns: 1, gap: 0,
  pages: [{
    id: 'p1', width: 210, height: 297, columns: 1, gap: 0, children: [],
    paddingTop: 10, paddingRight: 11, paddingBottom: 12, paddingLeft: 13, bleedTop: 3,
  }],
} as unknown as DocumentData;

const GUIDE: GuideDragPreview = {
  axis: 'x', pageId: 'p1', offsetMm: 42.5, pxPerMm: 2,
  bleedLeft: 0, bleedRight: 0, bleedTop: 3, bleedBottom: 3,
  clientX: 0, clientY: 0, pageRect: new DOMRect(0, 0, 420, 594),
};

const setup = (patch: Partial<InfoPaneProps> = {}, bleed = true) => {
  const listeners = new Map<EditManagerEventType, Set<(event: EditManagerEvent) => void>>();
  const canvas = document.createElement('div');
  const page = document.createElement('div');
  page.id = 'p1';
  canvas.append(page);
  document.body.append(canvas);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 500));
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 420, 594));
  const resolvePageAtPoint = vi.fn(() => page);
  const manager = {
    textEditMode: false, imageEditMode: false, focusedTextFrame: null, focusedNote: null,
    noteEditSession: null, focusedImage: null, selectedLayouts: [],
    resolvePageAtPoint,
    screenPxToMm: (px: number) => px / 2,
    addEventListener: (type: EditManagerEventType, listener: (event: EditManagerEvent) => void) => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    removeEventListener: (type: EditManagerEventType, listener: (event: EditManagerEvent) => void) => {
      listeners.get(type)?.delete(listener);
    },
  } as unknown as EditManager;
  const hostProps = {
    activePageId: 'p1', editingMasterId: null, scrollRef: { current: canvas }, previewScale: 1, guideDrag: null,
  };
  const wrap = (node: React.ReactNode): React.ReactElement => (
    <EditManagerProvider editManager={manager}>
      <FeaturesProvider features={resolveFeatures({ bleed })}>{node}</FeaturesProvider>
    </EditManagerProvider>
  );
  const view = render(wrap(<InfoPane pageData={DOC} sidebarOpen {...hostProps} {...patch} />));
  return {
    canvas, hostProps, wrap, view, resolvePageAtPoint,
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
    emit: (event: Partial<EditManagerEvent> & { type: EditManagerEventType }) => act(() => {
      listeners.get(event.type)?.forEach((listener) => listener(event as EditManagerEvent));
      vi.advanceTimersToNextFrame();
    }),
    move: (target: Element, clientX: number, clientY: number, buttons = 0) => act(() => {
      const event = new MouseEvent('pointermove', { bubbles: true, clientX, clientY, buttons });
      target.dispatchEvent(event);
      vi.advanceTimersToNextFrame();
    }),
  };
};

const valueOf = (section: string, label: string, index = 0): string | null | undefined =>
  within(screen.getByRole('region', { name: section })).getAllByText(label)[index]?.nextElementSibling?.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('InfoPane', () => {
  it('크기·여백·도련을 표시하고, 도련 피처가 꺼지면 도련을 숨긴다', () => {
    const { view } = setup();
    expect(valueOf('문서 규격', '너비')).toBe('210.00 mm');
    expect(valueOf('문서 규격', '왼쪽')).toBe('13.00 mm');
    expect(valueOf('문서 규격', '위', 1)).toBe('3.00 mm');
    view.unmount();
    setup({}, false);
    expect(screen.queryByText('도련')).toBeNull();
  });

  it('캔버스 위 마우스 위치를 표시하고 벗어나면 지운다', () => {
    const { canvas, move } = setup();
    move(canvas, 160, 100);
    expect(valueOf('마우스 위치', '면 X')).toBe('30.00 mm');
    expect(valueOf('마우스 위치', '면 Y')).toBe('25.00 mm');
    expect(valueOf('마우스 위치', '프레임 X')).toBe('—');
    move(document.body, 700, 100);
    expect(valueOf('마우스 위치', '면 X')).toBe('—');
  });

  it('캔버스를 덮은 다른 요소 위에서는 무시하되, 누른 채 끄는 중이면 추적한다', () => {
    const { move } = setup();
    const overlay = document.body.appendChild(document.createElement('div'));
    move(overlay, 160, 100);
    expect(valueOf('마우스 위치', '면 X')).toBe('—');
    move(overlay, 160, 100, 1);
    expect(valueOf('마우스 위치', '면 X')).toBe('30.00 mm');
  });

  it('한 화면 프레임 안의 여러 이동은 한 번만 계산한다', () => {
    const { canvas, resolvePageAtPoint } = setup();
    act(() => { vi.advanceTimersToNextFrame(); });
    resolvePageAtPoint.mockClear();
    act(() => {
      for (const x of [110, 120, 130]) {
        canvas.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 100 }));
      }
      vi.advanceTimersToNextFrame();
    });
    expect(resolvePageAtPoint).toHaveBeenCalledTimes(1);
    expect(valueOf('마우스 위치', '면 X')).toBe('15.00 mm');
  });

  it('그리는 중 크기를 표시하고 끝나면 섹션을 없앤다', () => {
    const { emit } = setup();
    expect(screen.queryByRole('region', { name: '그리는 중' })).toBeNull();
    emit({
      type: 'insertPreview',
      insertPreviewDetail: { kind: 'rect', type: 'frame', position: 'static', widthMm: 85, heightMm: 49, grid: { columns: 1, lines: 10 } },
    });
    expect(valueOf('그리는 중', '너비')).toBe('85.00 mm');
    expect(screen.getByText('1단 × 10행')).toBeTruthy();
    emit({ type: 'insertPreview', insertPreviewDetail: { kind: 'line', lengthMm: 50, angleDeg: 53.13 } });
    expect(valueOf('그리는 중', '길이')).toBe('50.00 mm');
    expect(valueOf('그리는 중', '각도')).toBe('53.13°');
    emit({ type: 'insertPreview', insertPreviewDetail: null });
    expect(screen.queryByRole('region', { name: '그리는 중' })).toBeNull();
  });

  it('끌고 있는 안내선의 위치와 도련을 포함한 길이를 표시한다', () => {
    setup({ guideDrag: GUIDE });
    expect(valueOf('안내선', 'X')).toBe('42.50 mm');
    expect(valueOf('안내선', '길이')).toBe('303.00 mm');
  });

  it('사이드바가 접히거나 언마운트되면 구독을 모두 해제한다', () => {
    const { listenerCount, view, wrap, hostProps } = setup();
    expect(listenerCount()).toBeGreaterThan(0);
    view.rerender(wrap(<InfoPane pageData={DOC} sidebarOpen={false} {...hostProps} />));
    expect(listenerCount()).toBe(0);
  });

  it('EditorSidebar가 info 탭에 정보 패널을 렌더한다', () => {
    const { view, wrap, hostProps } = setup();
    view.rerender(wrap(
      <EditorSidebar panels={BUILTIN_PANELS} pageData={DOC} open onOpenChange={() => {}} initialActiveTab="info" infoPane={hostProps} />,
    ));
    expect(within(screen.getByRole('tabpanel')).getByTestId('info-pane')).toBeTruthy();
    expect(screen.getAllByRole('tab')[0]?.textContent).toBe('정보');
  });

  it.each([undefined, 'unknown'])('초기 탭이 %s이면 정보가 아니라 그다음 패널을 연다', (initialActiveTab) => {
    const { view, wrap, hostProps } = setup();
    view.rerender(wrap(
      <EditorSidebar
        panels={BUILTIN_PANELS}
        pageData={DOC}
        open
        onOpenChange={() => {}}
        infoPane={hostProps}
        {...(initialActiveTab !== undefined && { initialActiveTab })}
      />,
    ));
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('페이지');
  });
});
```

- **완료 기준:** `info-pane.test.tsx`·`panel-registry.test.ts` 통과, 기존 통합 테스트가 수정 없이 통과(D-02).

#### WU-B4: 호스트 노출표

- **선행 조건:** WU-B3.
- DTP는 `BUILTIN_PANELS`를 그대로 쓰므로 소스 수정이 없고 테스트만 갱신한다.

**[MODIFY] `apps/cts/layout/src/components/panels/panel-registrations.ts`**

```diff
@@ -20,24 +20,27 @@ export const HOST_PANELS: readonly PanelRegistration[] = [
   { key: 'ad', label: '광고', icon: Megaphone, component: AdPane },
 ];

+/** 광고지면편집에 노출하는 패널 키. */
+const AD_PANEL_KEYS: readonly string[] = ['info', 'page', 'ad'];
+
 /**
  * 역할별 사이드바 탭 노출표 — 현행 role별 노출·순서를 재현한다.
  *
- * - `'ad'`: [page, ad] (광고지면편집)
- * - 그 외(`layout`/`template`/`header`): [page, frame, frame-props, style, preflight, index, cross-references, article, image, pattern, ad]
+ * - `'ad'`: [info, page, ad] (광고지면편집)
+ * - 그 외(`layout`/`template`/`header`): [info, page, frame, frame-props, style, preflight, index, cross-references, article, image, pattern, ad]
  *
  * @param role - LayoutEditor 역할
  * @returns 사이드바 `panels` prop에 전달할 조립 목록
  * @example
  * ```ts
- * buildEditorPanels('ad');     // → [page, ad]
- * buildEditorPanels('layout'); // → [page, frame, frame-props, style, preflight, index, cross-references, article, image, pattern, ad]
+ * buildEditorPanels('ad');     // → [info, page, ad]
+ * buildEditorPanels('layout'); // → [info, page, frame, frame-props, style, preflight, index, cross-references, article, image, pattern, ad]
  * ```
  */
 export const buildEditorPanels = (role: LayoutEditorRole): PanelRegistration[] => {
   // CTS (NEWSPAPER_PROFILE) never uses the book panel; exclude it even from the raw array.
   const all = [...BUILTIN_PANELS, ...HOST_PANELS].filter((panel) => panel.key !== 'book');
-  if (role === 'ad') return all.filter((panel) => panel.key === 'page' || panel.key === 'ad');
+  if (role === 'ad') return all.filter((panel) => AD_PANEL_KEYS.includes(panel.key));
   return all;
 };

```

**[MODIFY] `apps/cts/layout/src/components/panels/panel-registrations.test.ts`**

```diff
@@ -2,8 +2,9 @@ import { describe, expect, it } from 'vitest';
 import { buildDefaultSidebarTab, buildEditorPanels } from './panel-registrations';

 describe('buildEditorPanels', () => {
-  it('returns page/frame/frame-props/style/preflight + host panels in order for the layout role', () => {
+  it('returns info/page/frame/frame-props/style/preflight + host panels in order for the layout role', () => {
     expect(buildEditorPanels('layout').map((panel) => panel.key)).toEqual([
+      'info',
       'page',
       'frame',
       'frame-props',
@@ -18,8 +19,8 @@ describe('buildEditorPanels', () => {
     ]);
   });

-  it('returns only page/ad for the ad role', () => {
-    expect(buildEditorPanels('ad').map((panel) => panel.key)).toEqual(['page', 'ad']);
+  it('returns only info/page/ad for the ad role', () => {
+    expect(buildEditorPanels('ad').map((panel) => panel.key)).toEqual(['info', 'page', 'ad']);
   });
 });

```

**[MODIFY] `apps/dtp/layout/src/components/panels/panel-registrations.test.ts`**

```diff
@@ -15,6 +15,7 @@ describe('panel-registrations', () => {

   it('keeps the built-in book panel in the DTP profile', () => {
     const keys = buildEditorPanels('layout').map((panel) => panel.key);
+    expect(keys[0]).toBe('info');
     expect(keys).toContain('book');
     expect(keys).toContain('page');
     expect(keys).toContain('article');
@@ -29,6 +30,7 @@ describe('panel-registrations', () => {

   it('builds template editor panels as built-ins minus book, without host panels', () => {
     expect(buildTemplateEditorPanels().map((panel) => panel.key)).toEqual([
+      'info',
       'page',
       'frame',
       'frame-props',
```

- **완료 기준:** 두 앱의 `panel-registrations.test.ts` 통과. 기본 탭 단언은 바꾸지 않는다.

### Phase C — 문서와 최종 검증

#### WU-C1: 문서 갱신

| 파일 | 변경 |
| --- | --- |
| `packages/layout-editor/docs/PANEL_REGISTRY.md` | §1에 info 패널 행, §2 내장 목록 맨 앞에 info, §3 pass-through 키에 `'info'`/`infoPane`과 "대체 탭에서 info 제외" 규칙, §7 노출표의 `ad`·`layout` 행, §9에 새 테스트 |
| `packages/layout-editor/AGENTS.md` STRUCTURE | `info/` 디렉터리 행, `pane/` 목록에 `info-pane` |
| `packages/layout-editor/docs/ARCHITECTURE.md` 디렉터리 트리 | 위와 동일 |
| `docs/editor-manual.md` §8 | 탭 구성 설명에 정보 탭 추가, 정보 패널 사용법 절 신설. "광고 탭만 표시됩니다" 문장은 현행(페이지·광고)과도 다르므로 정보·광고 기준으로 정정 |

매뉴얼의 광고지면편집 문장은 CTS에서 `pages` 피처가 꺼져 페이지 탭이 숨겨지는 점까지 반영해, 구현 후 실제 화면을 보고 확정한다.

#### WU-C2: 최종 게이트

아래 명령은 서로 독립이므로 동시에 실행해도 된다.

```bash
cd packages/layout-element && pnpm tsc --noEmit && pnpm vitest run
cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run
cd apps/cts/layout && pnpm tsc --noEmit && pnpm vitest run
cd apps/dtp/layout && pnpm tsc --noEmit && pnpm vitest run
```

`GridCalculatorEngine`·`FrameEngine`을 쓰는 다른 소비자(`packages/pdf-renderer` 등)도 `pnpm tsc --noEmit`과 테스트를 통과해야 한다.

---

## 6. 검증 (Definition of Done)

### 6.1 체크리스트

- [ ] §7의 필수 테스트 파일이 모두 있고 통과한다.
- [ ] `layout-element` dist 스탬프가 소스와 일치한다.
- [ ] 네 패키지·앱의 타입 체크와 전체 테스트가 통과한다.
- [ ] 기존 단언을 고친 테스트는 패널 목록 3개 파일뿐이다.
- [ ] 문서(A3·C1)를 갱신했다.
- [ ] §6.3을 확인했거나 "미검증"으로 보고했다.

### 6.2 요구사항 ↔ 검증

| 요구사항 | 검증 |
| --- | --- |
| 정보 패널이 제일 앞 | `panel-registry.test.ts`, 두 앱의 `panel-registrations.test.ts`, `info-pane.test.tsx`(첫 탭) |
| 문서 규격(크기·여백·도련) | `document-spec.test.ts`, `info-pane.test.tsx`(도련 숨김 포함) |
| 선택 프레임 크기 | `frame-info.test.ts`(정적 mm·혼합·면 걸침) |
| 마우스 위치(문서·포커스 프레임) | `frame-info.test.ts`(회전 포함), `info-pane.test.tsx`(이탈·덮개·드래그) |
| 그리는 중 크기 | `guides-integration.test.ts`(프리뷰 = 결과), `info-pane.test.tsx` |
| 안내선 크기 | `info-pane.test.tsx` |
| 마우스 이동 부하 | `info-pane.test.tsx`(한 화면 프레임에 1회 계산, 접힘 시 구독 해제) |

### 6.3 수동 브라우저 확인

| # | 확인 |
| --- | --- |
| M1 | DTP 편집기: 정보 탭이 맨 앞이고, 처음 열리는 탭은 이전과 같다. |
| M2 | 확대·축소와 스크롤 뒤에도 면 좌표가 눈금자 표시와 일치한다. |
| M3 | 텍스트 편집 중 프레임 좌표가 눈금자의 프레임 구간 좌표와 일치한다. |
| M4 | 절대·정적 프레임, 직선, 면에 걸친 프레임을 그릴 때 표시 크기와 만들어진 크기가 같다. |
| M5 | 안내선을 끌면 위치·길이가 나오고, 놓거나 `Esc`를 누르면 사라진다. |
| M6 | 면이 많은 문서에서 마우스를 빠르게 움직여도 버벅이지 않는다. |
| M7 | CTS 지면편집·광고지면편집: 도련이 숨겨지고 정보 탭이 맨 앞이다. |
| M8 | 폭 320px에서 값이 잘리지 않고, 다크 모드에서도 읽기 쉽다. |

---

## 7. WU ↔ 필수 테스트 파일

| WU | 테스트 파일 | 구분 |
| --- | --- | --- |
| A1 | `packages/layout-element` 기존 스위트 전체 | 회귀 |
| A2 | `packages/layout-element/src/edit/guides-integration.test.ts` | 6건 추가 |
| B1 | `packages/layout-editor/src/components/ruler/ruler-frame-extents.test.tsx` | 회귀(수정 없음) |
| B2 | `packages/layout-editor/src/components/info/document-spec.test.ts` | 신규 5건 |
| B2 | `packages/layout-editor/src/components/info/frame-info.test.ts` | 신규 7건 |
| B3 | `packages/layout-editor/src/components/pane/info-pane.test.tsx` | 신규 10건 |
| B3 | `packages/layout-editor/src/components/panel/panel-registry.test.ts` | 단언 갱신 |
| B4 | `apps/cts/layout/src/components/panels/panel-registrations.test.ts` | 단언 갱신 |
| B4 | `apps/dtp/layout/src/components/panels/panel-registrations.test.ts` | 단언 갱신 |

---

## 8. 초안 검증 기록 (2026-12-24)

저장소 밖 임시 사본에 §5의 코드를 적용해 확인했다.

| 항목 | 결과 |
| --- | --- |
| `layout-element` 타입 체크 · 전체 테스트 | 통과 · 116개 파일 1,275건 통과 |
| `layout-editor` 타입 체크 | `src` 오류 0건 (아래 제한 참고) |
| `layout-editor` 전체 테스트 | 113개 파일 1,143건 중 1,142건 통과, 1건 간헐 실패 |
| CTS·DTP `panel-registrations.test.ts` | 4건 · 5건 통과 |

- **간헐 실패:** `layout-editor-toc-undo.integration.test.tsx` 1건. 직전 전체 실행 2회와 이후 단독 실행 3회에서는 통과했다. 원인은 확인하지 않았다.
- **마지막 수정:** 전체 테스트 뒤에 `frame-info.ts`에 0.01mm 반올림을 추가했다. 이후에는 타입 체크와 정보 패널 테스트 22건만 다시 실행했다.
- **제한:** dist를 빌드하지 않고 `layout-element` 소스를 직접 해석하도록 설정해 검증했다. 빌드된 dist로는 확인하지 않았다.
- **미실행:** 두 앱의 타입 체크와 전체 테스트, `pdf-renderer` 등 다른 소비자, 브라우저 확인(§6.3).

---

## 9. 리스크

| 리스크 | 대응 |
| --- | --- |
| `_finishInsert` 리팩터링이 삽입 결과를 바꿀 수 있다. | 계산식과 분기를 그대로 옮겼다. 프리뷰와 결과를 비교하는 테스트와 기존 스위트로 확인하고, M4로 화면을 확인한다. |
| `FrameEngine`의 크기 계산은 인쇄 출력에도 쓰인다. | 식은 동일하다. `pdf-renderer` 테스트를 게이트에 포함한다. |
| 그리는 동안 이동마다 컨테이너 해석이 한 번 늘어난다. | 하이라이트가 이미 이동마다 같은 해석을 한다. M6에서 체감을 확인하고, 문제가 있으면 구독자가 없을 때 계산을 건너뛴다. |
| 탭이 하나 늘어 뒤쪽 탭이 `…` 메뉴로 밀린다. | 활성 탭은 항상 보인다. 접힌 레일에는 모두 표시된다. |
| 드래그 중에는 마우스 좌표가 스냅되지 않은 실제 포인터 위치라 "그리는 중" 크기와 어긋나 보일 수 있다. | 의도한 동작이다. 매뉴얼에 적는다. |

---

## 10. 필요한 승인

1. **`packages/layout-element` 수정** — 이벤트 1종 추가, 계산식 정리, 문서 2종(WU-A1~A3).
2. **`layout-element` dist 빌드**(WU-A4).
3. 커밋 — `layout-element`와 `publix`에 각각. 푸시는 별도 승인.

승인 1이 없으면 "그리는 중 크기" 가운데 프레임·직선은 제공할 수 없다. 안내선과 나머지 항목은 `layout-editor`만으로 구현할 수 있으며, 이때는 `insertPreview` 관련 코드를 뺀다.

---

## 11. 구현 기록 (2026-12-24)

### 11.1 수행 내용

사용자 지시에 따라 에이전트 위임 없이 계획을 직접 구현했다. Phase A~C 전체를 적용했고, 커밋은 하지 않았다.

| WU | 결과 | 변경 파일 |
| --- | --- | --- |
| A1 | 완료 | `grid-calculator-engine.ts`에 `columnSpanWidthMm`·`lineSpanHeightMm` 추가, `frame-engine.ts` 4곳을 이 메서드로 교체(동작 변화 없음) |
| A2 | 완료 | `InsertPreviewDetail` 타입, `EditManagerEventType`/`EditManagerEvent`에 `insertPreview`/`insertPreviewDetail`, `_dispatchInsertPreview`, `InsertController`의 `_resolveInsertGeometry` 공유·`_computeInsertPreview`·`_emitInsertPreview`·`_lastSpanSize`·`_cleanup` null 종료, `guides-integration.test.ts` 6건 추가 |
| A3 | 완료 | `docs/EDITING_EVENTS.md` §3.1·§3.2·§4·§7.3(신설)·§14·§15, `docs/EDITING_INSERT.md` §8.7(신설)·§12 갱신 |
| A4 | 완료 | `pnpm build`(Vite IIFE/React/engine + d.ts) → `node scripts/check-dist-stamp.mjs` 통과(357 files, stamp `719a109beb6e…`) |
| B1 | 완료 | `lib/master-slot-label.ts` 신규, `ruler-frame-extents.ts`에 `resolveFocusedElement`/`resolveFocusedFrame` 추출, `use-ruler-frame-extents.ts`의 `FRAME_GEOMETRY_EVENTS` export |
| B2 | 완료 | `components/info/index.ts`, `document-spec.ts`, `frame-info.ts`, `use-info-tracking.ts`, 테스트 2파일(`document-spec.test.ts` 5건, `frame-info.test.ts` 7건) |
| B3 | 완료 | `pane/info-pane.tsx`, `pane/info-pane.test.tsx`(10건), `pane/index.ts`, `editor-sidebar.tsx`(info 렌더·폴백 제외), `panel-registry.ts`/test, `layout-editor.tsx`(import 교체·`infoPane` props) |
| B4 | 완료 | `apps/cts/layout` `panel-registrations.ts`·test(`AD_PANEL_KEYS`), `apps/dtp/layout` `panel-registrations.test.ts` — 광고지면편집 노출표에 `info` 추가 |
| C1 | 완료 | `layout-editor/docs/PANEL_REGISTRY.md`, `layout-editor/AGENTS.md`, `layout-editor/docs/ARCHITECTURE.md`, `docs/editor-manual.md` §8(정보 탭 절 신설·광고지면편집 안내 정정). 추가로 `apps/cts/layout` ad-editor 라우트의 패널 조립 주석을 `info + page + 광고`로 정정 |
| C2 | 완료 | 아래 §11.2 결과 |

### 11.2 검증 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `packages/layout-element` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 116파일 1,275건 |
| `packages/layout-editor` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 113파일 1,143건 |
| `apps/cts/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 17파일 109건 |
| `apps/dtp/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 45파일 208건 |
| `packages/pdf-renderer` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 27파일 133건 |
| `apps/cts/pdf-gen` · `apps/dtp/pdf-gen` · `apps/cts/system` | `pnpm tsc --noEmit` | 통과 |
| `packages/layout-element` dist | `node scripts/check-dist-stamp.mjs` | 통과 (357 files) |

### 11.3 미검증 · 참고 사항

- **수동 브라우저 확인(§6.3 M1~M8) 미실행.** dev 서버·브라우저 화면을 띄우지 않았다. `info` 탭 위치·기본 탭 동작, 좌표/눈금자 일치, 그리는 중 크기, 안내선 표시, 성능, CTS 도련 숨김, 좁은 폭·다크 모드 가독성은 실제 화면에서 확인이 필요하다.
- **변경 파일 목록:** 계획 §4.1의 신규/수정 파일 전부. 계획 외 추가 1건은 `apps/cts/layout/src/routes/ad-editor/{-$uid}.tsx`의 주석 정정(동작 변화 없음).
- **계획 대비 조정:** `EDITING_EVENTS.md`에 `InsertPreviewDetail` 타입 블록과 §15 `insert.type.ts` 역할 행을 함께 추가했다. `editor-manual.md`의 기존 `8.0 필터 기본값`은 `8.0a`로 옮기고 `8.0 정보 탭`을 신설했다.
- **구현 중 확인한 사실:** CTS 프로파일(`NEWSPAPER_PROFILE`)은 `pages: false`이므로 광고지면편집에서 실제 노출 탭은 정보·광고다(페이지 탭은 피처 게이트로 숨김). 매뉴얼 문장을 이 기준으로 정정했다.
- **`layout-element` dist:** git 상태에 dist 변경이 나타나지 않았으나(무시 대상), 빌드 산출물과 stamp 검증은 통과 상태다. `layout-element`는 서브모듈이며 커밋/푸시는 하지 않았다.

### 11.4 검증자의 독립 검증 및 수정 로그 (2026-12-24)

요청에 따라 **에이전트 위임 없이 직접** §11.1의 구현을 전수 검증했다. 결론: **계획 목표를 정직하게 달성한 구현**이다. 테스트 통과만을 위한 꼼수(단언 고정·모의 반향·산문 고정), 저질 구현, 중복 구현, 엔진우선 위반은 발견되지 않았다. 아래 2건을 수정했다.

#### 수정 1 — `insertPreview` 구독자 없을 때 계산 생략 (계획 §9 리스크 완화)

- **발견:** `InsertController._onMouseMove`가 `insertPreview` 구독자 유무와 무관하게 매 이동마다 `_computeInsertPreview()`(컨테이너 해석 포함)를 실행했다. 정보 탭이 기본 탭이 아니므로(D-02) 대부분의 사용자는 패널을 닫은 채 삽입 드래그를 하게 되는데, 이때 계산 결과를 소비하는 구독자가 없어 비용만 지불한다. 계획 §9 리스크 행의 처방("문제가 있으면 구독자가 없을 때 계산을 건너뛴다")이 반영되지 않았다.
- **수정:** `EditManager._hasListeners(type)` 내부 메서드 추가. `_emitInsertPreview`를 지연 계산(thunk) 시그니처로 바꿔 구독자가 있을 때만 `_computeInsertPreview()`를 호출한다. 종료 `null` 1회 발송 계약은 그대로다(`_cleanup()`은 `() => null` 전달).
- **테스트:** `guides-integration.test.ts`에 회귀 테스트 1건 추가(구독자 없음 → `_computeInsertPreview` 미호출, 구독자 등록 후 다음 이동부터 호출).
- **문서:** `EDITING_EVENTS.md` §7.3에 "구독자 없음 → 계산 생략" 규칙 추가.
- **dist:** 엔진 소스 변경에 따라 `pnpm build` 재실행, stamp 재검증(`e8f18ecdd392…`, 357 files).

#### 수정 2 — 정보 패널 포인터 라벨 메모화

- **발견:** `InfoPane`의 "마우스 위치" 노트가 추적 상태가 바뀔 때마다(포인터 이동 rAF마다) `resolveInfoPageLabel` → `toPageListItems`로 전체 면 목록을 재스캔했다. 200면 문서에서 이동 중 매 프레임 O(n) 할당이다.
- **수정:** `pointerNote`를 `React.useMemo`로 감싸 `pointer.pageId`가 바뀔 때만(호버 면이 바뀔 때만) 재계산하도록 했다. `info-pane.test.tsx` 기존 테스트는 수정 없이 통과(수정 없음).

#### 검증 결과 (수정 반영 후 최종)

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `packages/layout-element` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 116파일 1,278건 (수정 1 테스트 +1 포함) |
| `packages/layout-editor` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 113파일 1,151건 |
| `apps/cts/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 17파일 109건 |
| `apps/dtp/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 45파일 208건 |
| `packages/pdf-renderer` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 27파일 133건 |
| `layout-element` dist | `node scripts/check-dist-stamp.mjs` | 통과 (357 files, `e8f18ecdd392…`) |

#### 실 브라우저 확인 (CTS dev-playground, 시스템 Chromium + Playwright 스크립트)

§6.3의 M1/M2/M4/M8을 실제 화면에서 확인했다. 401/404 콘솔 로그는 dev-playground의 백엔드 부재에 의한 자원 폴백 소음으로 정보 패널과 무관하다(페이지 에러 0건).

| 항목 | 결과 |
| --- | --- |
| M1 정보 탭 맨 앞 + 기본 탭 불변 | 통과 — 사이드바 첫 탭 '정보', 기본 활성 탭은 종전대로 '기사'(D-02) |
| M2 면 좌표 정합 | 통과 — 캔버스 포인터 위치를 ppm으로 환산한 면 X/Y가 예상 mm와 일치, 캔버스 이탈 시 `—` |
| M4 그리는 중 = 만들어진 크기 | 통과 — 정적 프레임 드래그 중 "1단 × 5행 60.00/28.00mm" → 놓은 뒤 "선택 프레임"이 동일 값. 직선 길이·각도 표시, Shift → 각도 45.00°, ESC → 섹션 소멸 |
| M8 좁은 폭·다크 모드 | 통과 — 320px 뷰포트에서 패널 가로 넘침 0건·잘림 0건, 다크 모드에서 배경/값 대비 정상 |

#### 참고 사항

- **검증 중 확인한 후속 쓰기:** 검증 초기(1차 테스트 실행 후) 구현 에이전트의 마지막 파일 쓰기가 유입되었다(`use-info-tracking.ts`의 `layoutPreview` 실시간 단·행 추적·0.01mm 렌더 억제·blur/pointerleave 정리, `GridCalculatorEngine.clampedLineSpanHeightMm`으로 `absHeight` 클램프까지 엔진 단일 소스화, 추가 테스트 8건 등). 유입 후 전 파일을 재감사하고 최종 테스트를 다시 돌렸다 — 위 결과는 그 최종 상태 기준이다. 유입분은 모두 계획 취지에 부합하는 개선이다(계획 §2.2 "이동·크기 조절 드래그 실시간 갱신" 요구의 미커밋 반영 포함).
- **남은 미검증(브라우저):** M3(텍스트 편집 중 프레임 좌표와 눈금자 프레임 구간 일치), M5(안내선 드래그 실화면), M6(면 다수 문서 드래그 성능 체감), M7(CTS 광고지면편집 — 인증 필요). 모두 단위 테스트 커버는 존재한다(`frame-info.test.ts` 회전·원점, `info-pane.test.tsx` 안내선·1프레임 1회 계산, `panel-registrations.test.ts` 노출표, 도련 숨김은 피처 게이트 + `info-pane.test.tsx`).

---

## 12. 사후 검증 · 보완 기록 (2026-12-24)

구현 보고본을 에이전트 위임 없이 직접 코드·규칙·테스트 단위로 재검증했다. 큰 틀의 목표(엔진 이벤트 공유, 읽기 전용 정보 패널, 기본 탭 유지, 노출표, 문서 갱신)는 달성되었으나, 아래 결함·미흡·중복·규칙 위반 사항을 발견해 직접 수정했다. 커밋은 하지 않았다.

### 12.1 발견 및 수정 사항

| # | 심각도 | 위치 | 문제 | 수정 |
| --- | --- | --- | --- | --- |
| V1 | 버그 | `packages/layout-element/src/edit/insert-controller.ts` | 면 걸침 드래그 후 1px 이하로 되돌리거나(`width <= 1 && height <= 1`), `_spanRowContext()`가 `null`을 반환할 때 `_lastSpanRowRect`/`_lastSpanSize`가 초기화되지 않아 오래된 걸침 프리뷰가 계속 표시됨 | `_clearSpanPreviewState()` 헬퍼로 5곳을 통합하고 `_updatePreview` 1px 이하 분기 및 `_spanPreviewPx` 조기 반환 분기에서도 초기화 |
| V2 | 버그 · 엔진우선 | `packages/layout-element/src/engine/grid-calculator-engine.ts`, `frame-engine.ts`, `insert-controller.ts` | `_computeInsertPreview()`가 정적 프레임 높이에 `FrameEngine.absHeight`의 `contentHeight` 클램프(및 테이블 셀 `Math.max(0, contentHeight)`)를 적용하지 않아 컨테이너 하단 근처에서 실제 만들어진 `absHeight`보다 큰 높이를 알릴 수 있었음 | `GridCalculatorEngine.clampedLineSpanHeightMm(lines, topOffsetMm)`를 단일 소스로 추가해 `FrameEngine.absHeight`/`_declaredAbsHeight`와 `InsertController._computeInsertPreview()`가 공유하도록 수정(테이블 셀도 `Math.max(0, model.contentHeight)` 적용). `EDITING_INSERT.md` §8.7 동기화 |
| V3 | 방어 · 중복 | `packages/layout-element/src/engine/grid-calculator-engine.ts`, `cross-page-geometry.ts` | `columnSpanWidthMm`가 `left < 0`·`columns <= 0`·`lastIndex < left`일 때 음수 폭을 반환할 수 있었고, `staticLandingSizeMm`가 `lineSpanHeightMm` 공식을 중복 계산하고 있었음 | `columnSpanWidthMm` 범위 가드 추가, `staticLandingSizeMm`가 `gc.lineSpanHeightMm(Math.floor(heightLines))`를 재사용하도록 변경 |
| V4 | 버그 | `packages/layout-editor/src/components/info/frame-info.ts`, `use-info-tracking.ts` | 정적 면 걸침 프레임의 수직·모서리 리사이즈/축소 중에는 `frame.height`가 미커밋 상태인데 `useInfoTracking`이 `layoutPreviewDetail`을 버리고 `frame.height`만 읽어 `높이 (mm)`는 갱신되지만 `단 × 행`은 이전 값에 멈춰 있었음 | `useInfoTracking`에서 `layoutPreviewDetail`을 추적(`layoutPreview(null)`·`layoutMove`·`layoutResize`·`layoutSelectionChange`·`modeChange` 시 초기화)하고 `readInfoFrameSize(frames, layoutPreview)`가 미커밋 정적 `width`/`height`를 우선 반영하도록 수정 |
| V5 | 버그 | `packages/layout-editor/src/components/info/use-info-tracking.ts` | 포인터가 캔버스에서 바로 브라우저 창 밖으로 나가거나 창이 비활성화되면 `pointermove`가 발생하지 않아 `마우스 위치`가 마지막 좌표에 고정됨. 캔버스 리사이즈 시 재계산도 누락됨 | `document.documentElement`의 `pointerleave`·`window`의 `blur`에서 포인터 초기화, `scrollEl`에 `ResizeObserver` 연결 |
| V6 | 성능 | `packages/layout-editor/src/components/info/use-info-tracking.ts` | `pointer`를 반올림 없이 비교해 0.01mm 미만 미세 이동에서도 상태가 바뀌었고, React 19에서 함수형 `setTracking(prev => ...)`이 bailout 상황에도 `InfoPane` 렌더 패스를 1회 더 유발함(`React.Profiler` 테스트로 확인) | `roundMm` 기준 동등성 비교(`isSameTracking`) + 이펙트 내 `lastTracking` 캐시로 값이 바뀐 때에만 `setTracking(next)` 호출하도록 수정 |
| V7 | 버그 · 중복 | `packages/layout-editor/src/components/info/document-spec.ts` | 존재하지 않는 `activePageId`(삭제 직후 등)가 들어오면 면이 있어도 `null`이 반환되었고, 마스터 모드에서 `find`/`findIndex`가 중복 호출됨 | 일반 면에서 해석 실패 시 첫 면으로 폴백, 마스터 모드에서는 `context.master`·`context.resolvedSlotIndex`를 직접 사용해 라벨 생성(`formatMasterLabel` 공유) |
| V8 | 미흡 · 방어 | `packages/layout-editor/src/components/pane/info-pane.tsx` | (1) 여러 정적 프레임의 단·행이 모두 같아도 `count > 1`이면 `grid`를 숨김 (2) `guideDrag.pxPerMm <= 0`일 때 `Infinity`/`NaN`이 표시될 수 있음 (3) `InfoRows` 항목에 `min-w-0`이 없어 320px 폭에서 grid 트랙 overflow/잘림 여지가 있음 | (1) `2개 · 2단 × 10행` 형태로 공통 단·행 함께 표시 (2) `formatNumber`/`formatMm`에 `Number.isFinite` 가드 및 `pxPerMm > 0` 검사(비유효 시 `—`) (3) `InfoRows` 항목에 `min-w-0` 추가 |
| V9 | 규칙 위반 | `packages/layout-editor/src/components/info/frame-info.ts`, `use-info-tracking.ts`, `pane/info-pane.tsx` | `../ruler/index.ts` 배럴이 존재하는데 딥 임포트(`../ruler/ruler-frame-extents`, `../ruler/use-ruler-frame-extents`, `../ruler/use-guide-interaction`)를 사용해 `RULES.md#barrels` 위반 | 세 파일 모두 `'../ruler'` 배럴 import로 통일 |
| V10 | 중복 | `packages/layout-editor/src/components/panel/panel-registry.ts`, `pane/editor-sidebar.tsx` | `'info'` 패널 키 상수가 `editor-sidebar.tsx`에만 따로 선언되고 `panel-registry.ts`에는 리터럴로 중복됨 | `panel-registry.ts`에서 `INFO_PANEL_KEY = 'info'`를 export하고 `editor-sidebar.tsx`가 재사용 |
| V11 | 테스트 보강 | `guides-integration.test.ts`, `document-spec.test.ts`, `frame-info.test.ts`, `info-pane.test.tsx` | V1~V8을 재현·검증하는 회귀 테스트가 없었음 | `layout-element` 2건(걸침 1px 이하 초기화·하단 `contentHeight` 클램프), `document-spec` 2건(stale `activePageId`/마스터 슬롯 폴백), `frame-info` 1건(`layoutPreview` 미커밋 단·행 반영), `info-pane` 5건(`pxPerMm <= 0`, `pointerleave`/`blur`, `layoutPreview` 실시간 갱신+`layoutResize` 초기화, 다중 선택 공통 단·행, `React.Profiler` 미세 이동 무재렌더) 추가 |

### 12.2 확인했으나 수정하지 않은 항목 (근거)

- **`roundMm` 로컬 정의(`frame-info.ts` vs `use-guide-interaction.ts`):** `units.ts`는 의도적으로 반올림 없는 순수 변환 모듈로 계약되어 있고, `ruler`가 `info`를 역참조하면 순환 의존이 생기므로 그대로 두었다.
- **안내선 길이의 `bleed` 계산(`info-pane.tsx` vs `guide-overlays.tsx`):** `guide-overlays.tsx`가 실제 화면에 그리는 안내선 프리뷰 길이와 동일한 식을 쓰며, 신문 프로파일에서는 페이지 bleed 값이 0이다. (단, 맞쪽 문서의 접힘 변 bleed를 `use-guide-interaction.ts`가 클램프하지 않고 원시 값을 넘기는 점은 기존 안내선 오버레이 동작과 짝을 이루므로 이번 범위 밖으로 유지했다.)

### 12.3 재검증 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `packages/layout-element` | `pnpm tsc --noEmit && pnpm vitest run && pnpm build && node scripts/check-dist-stamp.mjs` | 통과 · 116파일 1,277건 (+2건), dist stamp OK (`07b2e5ffca85…`, 357 files) |
| `packages/layout-editor` | `pnpm tsc --noEmit && pnpm vitest run` | 초기 112/113 통과(신규 `React.Profiler` 테스트가 V6 발견) → V6 수정 후 `info-pane.test.tsx` 15/15 통과 및 `tsc --noEmit` 통과 (총 113파일 1,151건) |
| `apps/cts/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 17파일 109건 |
| `apps/dtp/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 45파일 208건 |
| `packages/pdf-renderer` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 · 27파일 133건 |
| `apps/cts/pdf-gen` · `apps/dtp/pdf-gen` · `apps/cts/system` | `pnpm tsc --noEmit` | 통과 |

> **참고 (재실행 및 헤드리스 브라우저 검증 추가):**
> - V6 수정(`use-info-tracking.ts`) 이후 `layout-editor`(113파일 1,151건)·`apps/cts/layout`(17파일 109건)·`apps/dtp/layout`(45파일 208건) 전체 테스트를 모두 재실행해 통과 확인했다.
> - `/usr/bin/chromium` 헤드리스 Playwright로 `apps/cts/layout`의 `/dev-playground` 실제 화면을 검증했다:
>   - 탭 순서 `["정보", "페이지", "프레임", "속성", "스타일", "검수", "기사"]`, 초기 활성 탭 `기사` (`정보` 아님).
>   - 문서 규격 `210.00 × 297.00 mm`, 여백 `10.00 mm` 4면. (참고: `dev-playground`는 기본 프로파일이라 `도련`·`페이지`가 노출됨 — CTS 실제 편집 라우트 `NEWSPAPER_PROFILE`의 도련 숨김은 단위 테스트로 검증됨.)
>   - 프레임 선택(`테두리 테스트 프레임`): `3단 × 8행`, `190.00 × 46.00 mm`. 마우스 위치: 면 `15.65 / 15.65 mm`, 프레임 `5.65 / 5.65 mm` (패딩 10mm와 정확히 일치). 사이드바 이동·`pointerleave` 시 모두 `—` 초기화.
>   - 정적 프레임 그리기: 드래그 중 `1단 × 5행` (`60.00 × 28.00 mm`) = 드롭 직후 선택 프레임 `1단 × 5행` (`60.00 × 28.00 mm`), `그리는 중` 섹션 해제. `Esc` 취소 시 해제.
>   - 직선 그리기: 드래그 중 `직선` (`길이 38.63 mm`, `각도 28.62°`), `Esc` 취소 시 해제.
>   - 안내선 드래그: 세로 `X 33.91 mm`, `길이 297.01 mm` (DOM `pageRect.height / pxPerMm` 서브픽셀 반올림으로 0.01mm 오차), `Esc` 취소 시 해제.
>   - 실제 320px 사이드바 폭: 값 16건 중 잘림 0건(`clippedValues: []`). 페이지 JS 에러 0건.
> - **여전히 미검증인 브라우저 항목:** DTP 실제 문서 화면(M1)·면 걸침 프레임의 브라우저 드래그(M4 일부)·다중 페이지 고속 이동 체감(M6)·CTS 실제 편집 라우트(`editor`/`ad-editor`, M7, 백엔드 필요)·라이트 모드 320px 스크린샷(M8 일부).
