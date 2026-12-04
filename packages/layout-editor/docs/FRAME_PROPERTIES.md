# @publix/layout-editor — 프레임 속성 편집 (Frame Style)

**상태:** 구현 완료 (2026-12-03)
**관련:** `layout-element` [`ENGINE.md`](../../layout-element/docs/ENGINE.md) §22(도형)·§23(직선) · [`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md) (`'frame-props'` 패널) · [`STYLE_AND_COLOR_EDITING.md`](./STYLE_AND_COLOR_EDITING.md) (공용 `ColorOption`·CMYK 스와치)

프레임/객체의 **위치·크기·안쪽 여백·테두리·모양·선·배경·투명도·역할·겹침순서·마스터 레이어** 속성을 InDesign 표준의 **계층형 카테고리 UI + 사이드바 상시 인스펙터 패널 + 원자 섹션 컴포넌트** 체계로 편집한다. 구 `FrameStyleDialog`(1,028 LOC 평탄화 모달)·`FrameRibbonGroup`(729 LOC)의 분산·중복을 단일 공용 기반으로 통합했다.

> 구 `docs/FRAME_PROPERTIES_INDESIGN_UI_PLAN.md`(설계·작업 계획)와 `STYLE_AND_COLOR_EDITING.md` §12(도형)·§13(직선)은 구현·검증 완료 후 본 문서로 흡수·제거되었다.

---

## 1. 범위 및 전제

- **`packages/layout-element/` 수정 없음**: 프레임 속성(`padding*`·`border*`·`borderRadius`·`shape`·`line*`·`backgroundColor`·`backgroundOpacity`·`opacity`·`position`·`zIndex`·`role`·`priority`·`rotation`·`masterLayer`·`allowMasterOverride`·`primaryFlow`)과 위치·크기(`FrameDimensions`: `x`·`y`·`w`·`h`)는 엔진과 `computeSelectionFrameStyle`/`applyPopoverFrameStyle`/`computeFrameDimensions`에서 이미 지원된다.
- **명명 객체 스타일(`ObjectStyle`)은 범위 밖** — 엔진 확장 없이 즉시 착수된 개편이다.
- **프레임 트리 패널과의 구분**: `BUILTIN_PANELS`의 `key: 'frame'`(라벨 `프레임`)은 레이어 계층 트리([`FRAME_TREE_PANEL.md`](./FRAME_TREE_PANEL.md))이고, 본 기능의 상시 인스펙터는 `key: 'frame-props'`(라벨 `속성`)로 별도 등록되어 공존한다.

---

## 2. 파일 맵

| 영역 | 파일 |
| --- | --- |
| 공용 타입·상수·유틸 | `src/components/frame/frame-style.ts` (`FrameStyle`/`PartialFrameStyle`/`FrameStyleCategoryId`/`BOX_BORDER_STYLE_OPTIONS`/`STYLE_ICON_MAP`/`PADDING_SIDES`/`BORDER_SIDES`/`CORNER_RADIUS_FIELDS`/`FRAME_STYLE_CATEGORY_FIELDS`/`setCornerRadius`/`toBulkRadius`/`getUniformSideValue`/`countFrameCategoryChanges`/`buildCategoryResetPatch`/`clampZIndex`) |
| 모달 버퍼 상태 훅 | `src/components/frame/use-frame-draft-state.ts` |
| 원자 섹션 6종 | `src/components/frame/sections/` (`frame-transform-section`·`frame-padding-section`·`frame-border-section`·`frame-line-section`·`frame-fill-opacity-section`·`frame-meta-section` + `index.ts` 배럴) |
| 카테고리 편집기 | `src/components/frame/frame-style-category-editor.tsx` |
| 상시 인스펙터 패널 | `src/components/pane/frame-style-inspector-pane.tsx` |
| 컨텍스트 메뉴 모달 | `src/components/dialog/frame-style-dialog.tsx` |
| 리본 | `src/components/ribbon/frame-ribbon-group.tsx` |

공용 기반은 `frame-style.ts`가 단일 소유하며, 다이얼로그·리본·훅은 `../frame` 배럴에서 import한다(pass-through re-export 금지 — `RULES.md#barrels`). `ColorOption`은 `../text-style/text-style`에서 재사용한다.

---

## 3. 공용 원자 섹션 6종 (`sections/`)

모든 섹션은 `layout?: 'form' | 'compact'`(기본 `'form'`), `disabled?`, `allowUnset?`(다중 선택 혼합 상태 표현·해제 허용)를 지원한다.

### 3.1 `FrameTransformSection` — 변형·배치

- **위치·크기(`X`·`Y`·`W`·`H`)**: `frameDimensions?: FrameDimensions` + `onFrameDimensionChange?: (field, value) => void`.
  - `position === 'static'`이면 `X`/`W`는 `단`, `Y`/`H`는 `라인`(정수 스텝 `1`), `absolute`이면 모두 `mm`(스텝 `0.1`).
  - `frameDimensions.mixedPosition === true`면 위치/크기 입력 비활성화 + `"위치 기준 혼합"` 안내.
  - `shape === 'line'`이면 `H` 입력 숨김.
  - `frameDimensions` 미전달 시 위치·크기 블록을 숨기고 `rotation`·`position`만 렌더.
- **회전(`rotation`)**: `-360° ~ 360°`(`UnitInput`, `unit="°"`, `step={1}`).
- **위치 기준(`position`)**: `@publix/ui` `ToggleGroup`(`정적`/`절대`), 다중 선택 혼합 시 미선택 표시.

### 3.2 `FramePaddingSection` — 안쪽 여백

- **4면 링크 토글(`Link2`/`Unlink2`)**: 네 면(`paddingTop`/`paddingRight`/`paddingBottom`/`paddingLeft`)이 동일하면 일괄 입력 1개, 다르면 개별 4면 모드로 시작하며 버튼으로 전환.
- 일괄 변경은 4면 동일값을 한 번에 emit한다.
- `shape === 'line'`일 때는 카테고리/아코디언 자체를 숨긴다.

### 3.3 `FrameBorderSection` — 테두리·모양

- **프레임 모양(`shape`)**: `rect`(`사각형`)/`ellipse`(`타원`) 아이콘 토글(`aria-label="모양"` 유지).
- **테두리 두께**: 4면 링크 토글 + `borderTopWidth`/`borderRightWidth`/`borderBottomWidth`/`borderLeftWidth`(`UnitInput`, `mm`, `min=0`, `step=0.1`).
- **선 종류·색상**: `borderStyle`(`solid`/`dotted`/`dashed` — `undefined` 시 `"선택안함"`), `borderColor`(CMYK `ColorSwatchLabel` — `"없음"` + `colorOptions`).
- **모서리 둥글기(`borderRadius`)**: 일괄/개별(`좌상`/`우상`/`좌하`/`우하`, `id="corner-radius-{corner}"`) 토글 + `toBulkRadius`/`setCornerRadius`. `ellipse`일 때는 비활성화 + `"타원에서는 모서리 둥글기가 무시됩니다"` 안내.

### 3.4 `FrameLineSection` — 선 스타일·화살표

구 `dialog/line-style-section.tsx`를 `frame/sections/`로 이전하고 `layout?: 'form' | 'compact'`를 추가했다. 실시간 SVG 미리보기(`computeArrowheadGeometry`·`computeDoubleLineMetrics`·`computeLineDashArray`·`computeTrimmedLineSegmentMm`)와 `lineStrokeWidth`·`lineStrokeColor`·`lineStrokeStyle`·`lineCap`·`lineStartArrow`·`lineEndArrow`·`lineArrowScale`를 편집한다. §9를 참조.

### 3.5 `FrameFillOpacitySection` — 배경·투명도

- **배경색(`backgroundColor`)**: `shape === 'line'`이면 숨김. CMYK `ColorSwatchLabel`(`없음` + `colorOptions`).
- **배경 투명도(`backgroundOpacity`)**: `line`이면 숨김. `Slider`(0~100%) + 수치 표시(`undefined` 혼합 시 `"혼합"` 또는 `--%`).
- **전체 투명도(`opacity`)**: 모든 모양 노출. `Slider` + 수치 표시.

### 3.6 `FrameMetaSection` — 속성·레이어

- **역할(`role`)**: `getRoleOptions(contentType, editorRole)` 기반 Select.
- **겹침순서(`zIndex`)**: `UnitInput`(`0 ~ Z_INDEX_MAX_LAYOUT`, `step={1}`).
- **우선순위(`priority`)**: `editorRole === 'template'`일 때만 노출.
- **마스터 전용(`isMasterEditing === true`일 때만)**: `masterLayer`(`underlay` 바탕/`overlay` 전면) · `allowMasterOverride`(`primaryFlow !== undefined`이면 `허용(기본 흐름 고정)`으로 비활성화) · `primaryFlow`(`frameCount === 1 && (text-frame|image)`일 때만, 선택 시 `allowMasterOverride: true` 자동 동반).

---

## 4. 공용 기반 (`frame-style.ts` · `use-frame-draft-state.ts`)

### 4.1 `frame-style.ts` — 타입·상수·유틸 단일화

구 `dialog/frame-style-dialog.tsx`의 `FrameStyle`·`PartialFrameStyle`·`BOX_BORDER_STYLE_OPTIONS`·`STYLE_ICON_MAP`·`toBulkRadius`·`setCornerRadius`·`PADDING_SIDES`·`BORDER_SIDES`·`CORNER_RADIUS_FIELDS`를 이곳으로 단일화하고, 카테고리 단위 필드 맵(`FRAME_STYLE_CATEGORY_FIELDS`)·변경 수 집계(`countFrameCategoryChanges`)·초기화 패치(`buildCategoryResetPatch`)·z 클램프(`clampZIndex`)를 추가했다.

### 4.2 `use-frame-draft-state.ts` — 모달 버퍼 상태

`{ draft, setDraft, patchFrameStyle, resetCategory, buildConfirmPatch }`를 제공한다. `open`/`selectionKey`/`frameStyleProp` 변경 시 자동 시드 동기화, 확인 시 `frameStyleProp` 대비 변경된 필드만 최소 `PartialFrameStyle` 델타로 산출(`normalizeBorderRadius` 비교, `zIndex` 클램프, `isMasterEditing` 가드 포함).

---

## 5. `FrameStyleCategoryEditor` — 모달·다이얼로그 공용 (InDesign *Style Options* 패턴)

- **레이아웃**: 좌측 고정 사이드 내비게이션(`w-36 shrink-0 border-r`) + 우측 단일 카테고리 편집 영역(`flex-1 min-w-0`) — `TextStyleCategoryEditor`와 동일 구조.
- **모양(`shape`)에 따른 동적 카테고리 필터링**:
  - `shape !== 'line'`: `transform`(변형·배치) · `padding`(안쪽 여백) · `border`(테두리·모양) · `fill`(배경·투명도) · `meta`(속성·레이어)
  - `shape === 'line'`: `transform`(변형·배치) · `line`(선·화살표) · `fill`(투명도) · `meta`(속성·레이어)
- **속성 수 배지 & 영역 초기화**: 각 카테고리 버튼 우측에 기본값과 다른 속성 수 배지(예: `테두리·모양 · 2`), 카테고리 상단 `"이 영역 초기화"` 버튼.
  - `padding` → 4면 `0`, `border` → 두께 `0`·`borderColor: undefined`·`borderRadius: 0`, `fill` → `backgroundColor: undefined`·`backgroundOpacity: 1`·`opacity: 1`, `transform` → `rotation: 0`(위치/크기는 안전상 제외).
- **Props**: `frameStyle`/`onFrameStyleChange`/`colorOptions`/`contentType`/`editorRole`/`frameCount`/`frameDimensions?`/`onFrameDimensionChange?`/`disabled?`/`allowUnset?`/`isMasterEditing?`/`initialCategory?`/`onResetCategory?`.

---

## 6. `FrameStyleInspectorPane` — 사이드바 `'속성'` 상시 인스펙터

`BUILTIN_PANELS`에 `{ key: 'frame-props', label: '속성' }`으로 등록(`['page', 'frame', 'frame-props', 'style', 'preflight']`). 폭 320~560px 1열 스크롤 최적화, `TextStyleInspectorPane`과 동일 톤.

1. **고정 상단 선택 요약 카드**: 선택 대상 배지(`사각형 프레임`·`타원 프레임`·`직선`·`2개 선택됨`) + `lockupSelected` 시 `"묶음 구성 요소는 개별 프레임 속성을 편집할 수 없습니다"` 안내 배너 + 빠른 모양 전환/위치 기준 토글.
2. **접이식 아코디언(`Collapsible`, 상태는 `useEditorPanelState('frame-props')`로 지속화)**:
   - `변형·배치`(기본 펼침) — `FrameTransformSection(compact)`
   - `테두리·모양`(`shape !== 'line'`, 기본 펼침) 또는 `선·화살표`(`shape === 'line'`) — `FrameBorderSection(compact)` / `FrameLineSection(compact)`
   - `안쪽 여백`(`shape !== 'line'`, 여백 > 0이면 기본 펼침) — `FramePaddingSection(compact)`
   - `배경·투명도`(기본 펼침) — `FrameFillOpacitySection(compact)`
   - `속성·레이어`(기본 접힘) — `FrameMetaSection(compact)`
- **선택 없음 상태**: `"프레임을 선택하면 위치·테두리·배경·레이어 속성이 표시됩니다."`
- 선택 즉시 `handlePopoverFrameStyleChange`/`handleFrameDimensionChange`로 캔버스에 실시간 반영한다(모달 버퍼 없음).

호스트(`apps/cts/layout`)의 `buildEditorPanels('ad')`는 `['page', 'ad']`만 허용하므로 광고 편집기 영향 없음; 일반 편집기(`layout`/`template`/`header`)에서는 `BUILTIN_PANELS` 확장에 따라 `'속성'` 탭이 자동 노출된다.

---

## 7. `FrameStyleDialog` — 컨텍스트 메뉴 모달

- 구 1,028 LOC 수동 섹션 JSX·`FrameTypingState`·`localFrameStyle`·`EditorResourceRegistry.loadColors()` 보일러플레이트를 제거하고 `useFrameDraftState` + `FrameStyleCategoryEditor` 조합(≈140 LOC)으로 재작성.
- `DialogContent` 폭 `sm:max-w-2xl`(좌측 `w-36` 카테고리 + 우측 단일 카테고리 폼).
- 선택적 `frameDimensions?: FrameDimensions` / `onFrameDimensionChange?` 추가(기존 호출부와 하위 호환). 컨텍스트 메뉴 스냅샷(`ContextMenuDialogSnapshot.frameDimensions`)은 `computeFrameDimensions(frameLayouts)`로 캡처한다.
- 확인 시 `buildConfirmPatch`가 변경된 필드만 최소 델타로 방출한다.

---

## 8. 리본 연동

`frame-ribbon-group.tsx`는 `../dialog`에서 가져오던 `PartialFrameStyle`·`FrameStyle`·`toBulkRadius`를 `../frame/frame-style`로 변경하고, `onOpenFrameInspector?: () => void`(`editor-ribbon` pass-through → `LayoutEditor`에서 사이드바 열기 + `'frame-props'` 탭 전환)로 상시 패널 진입 버튼을 제공한다. 리본의 위치/크기/회전/테두리/배경/투명도/여백/정렬/조작 그룹은 유지된다.

---

## 9. 도형(`shape`)·직선(`shape: 'line'`) 행동 계약

### 9.1 도형(`rect`/`ellipse`)

- 옵션: `사각형`(`'rect'`) / `타원`(`'ellipse'`). 기본 `사각형`.
- 패치 방출: `'rect'`/`'ellipse'` 센티널을 그대로 실어 보낸다 — 명시적 `undefined` 할당 없음(`applyPopoverFrameStyle`의 `case 'shape'`가 `'rect'`를 `undefined`로 변환, 엔진/DOM 정규화가 키 소거로 수렴).
- **상호 배타**: 타원 선택 시 4모서리 반경 입력이 비활성화된다(값은 보존 — 사각형 복귀 시 복원). 타원에서는 `borderRadius`가 소비되지 않는다(shape 우선).
- 리본에도 사각형↔타원 토글 버튼이 있다.

### 9.2 직선(`shape: 'line'`)

`shape === 'line'` 프레임 편집 시 테두리(4면)·배경·모서리 둥글기·안쪽 여백 섹션을 숨기고 **선 스타일 + 화살표** 섹션을 표시한다.

- **선 스타일 7개 평탄화 필드**: 선 굵기(`strokeWidth`, 0.05~50mm) · 선 색상(`strokeColor`, CMYK) · 선 모양(`strokeStyle` — 실선/점선/파선/일점쇄선/이중선) · 선 끝(`lineCap` — 평평/둥글게/사각) · 시작·끝 화살표(`startArrow`/`endArrow`, 8종) · 화살표 크기(`arrowScale`, 50~300%).
- **리본**: 선택이 모두 `shape === 'line'`일 때 `테두리`/`배경`/`안쪽 여백` 대신 `line-ribbon-controls.tsx`를 렌더링한다. 위치/크기/회전은 `X`·`Y`·`길이(W)`·`각도(rotation)` 노출하되 `H`는 `strokeWidth`에 종속되므로 숨긴다. 양끝 반전 버튼이 `startArrow ↔ endArrow`를 스왑한다.
- **적용**: `applyPopoverFrameStyle`가 `frame.lineStyle = { ...frame.lineStyle, ...patch }`로 부분 병합, 중심선 고정 보정은 `lineStyle` setter가 자동 처리.
- **다중 선택**: `computeSelectionFrameStyle`이 `resolveLineStyle(frame.lineStyle)`에서 7개 필드를 평탄화 추출해 불일치(indeterminate) 상태를 표현한다.

기하·직렬화·화살표 수학 계약은 `packages/layout-element/docs/ENGINE.md` §22·§23을 참조한다.

---

## 10. 금지 사항 (DO NOT)

1. `packages/layout-element/`의 프레임 속성 타입·엔진을 수정하지 않는다(승인 영역).
2. `toBulkRadius`·`setCornerRadius`·`normalizeBorderRadius`·`unpackBorderRadius`·`getRoleOptions`·`computeArrowheadGeometry`·`computeDoubleLineMetrics`·`computeLineDashArray`·`computeTrimmedLineSegmentMm`를 재구현하지 않는다 — 기존 export를 재사용한다.
3. 기존 테스트 계약(`title="모서리별 편집"`·`title="일괄 편집"`·`id="corner-radius-{tl|tr|bl|br}"`·`aria-label="모양"`·버튼명 `'확인'`/`'취소'`)을 깨지 않는다.
4. 다중 선택(`allowUnset`)에서 `borderStyle`을 임의로 `'solid'`로, `backgroundOpacity`/`opacity`를 `100%`로 폴백해 혼합 상태를 지우지 않는다 — `undefined`는 `'선택안함'`/`'혼합'`으로 표현한다.
5. `zIndex`는 `clampZIndex`(`0 ~ Z_INDEX_MAX_LAYOUT`)를 통과시킨다(`RULES.md#z-index`).

---

## 11. 검증

`pnpm vitest run` (패키지) — `src/components/frame/use-frame-draft-state.test.ts` · `src/components/frame/sections/frame-sections.test.tsx` · `src/components/frame/frame-style-category-editor.test.tsx` · `src/components/pane/frame-style-inspector-pane.test.tsx` · `src/components/dialog/frame-style-dialog.test.tsx` · `src/components/panel/panel-registry.test.ts`(BUILTIN_PANELS 순서·라벨).
