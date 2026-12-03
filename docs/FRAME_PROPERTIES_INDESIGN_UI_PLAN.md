# 프레임 속성 UI InDesign 방식 전면 개편 — 설계 및 구현 작업 계획안

> **작성일:** 2026-12-03  
> **참고 문서:** [TEXT_STYLE_INDESIGN_UI_PLAN.md](./TEXT_STYLE_INDESIGN_UI_PLAN.md)  
> **대상 패키지/앱:** `packages/layout-editor`, `apps/cts/layout` (패널 등록 확인)  
> **목적:** 현행 `FrameStyleDialog`(1,028 LOC 모달)와 `FrameRibbonGroup`(729 LOC 리본)에 분산·중복된 프레임 속성 UI를 Adobe InDesign 표준의 **계층형 카테고리 UI + 사이드바 상시 인스펙터 패널(Inspector) + 원자 섹션 컴포넌트** 체계로 개편한다.

---

## 0. 전제 조건 및 범위 제약 (필독)

1. **`packages/layout-element/` 수정 불필요 (승인 게이트 없음)**
   - 텍스트 스타일 개편과 달리, 프레임 속성(`padding*`, `border*`, `borderRadius`, `shape`, `line*`, `backgroundColor`, `backgroundOpacity`, `opacity`, `position`, `zIndex`, `role`, `priority`, `rotation`, `masterLayer`, `allowMasterOverride`, `primaryFlow`) 및 위치·크기(`FrameDimensions`: `x`, `y`, `w`, `h`)는 이미 `packages/layout-element`와 `computeSelectionFrameStyle` / `applyPopoverFrameStyle` / `computeFrameDimensions`에서 모두 지원된다.
   - 명명된 객체 스타일(`ObjectStyle`) 엔진 확장은 **이번 개편 범위에서 제외**한다. 따라서 `packages/layout-element/` 수정 없이 즉시 착수 가능하다.
2. **기존 `frame` 탭(`FrameTreePane`)과의 구분**
   - `BUILTIN_PANELS`의 `key: 'frame'`(`라벨: '프레임'`)은 **프레임 트리/레이어 계층 패널(`FrameTreePane`)** 이다.
   - 본 계획에서 신설하는 상시 프레임 속성 인스펙터는 `key: 'frame-props'`, `label: '속성'`으로 별도 등록하여 기존 프레임 트리 패널과 공존한다.
3. **토폴로지 및 소비 방식**
   - `packages/layout-editor`는 TS 소스(`main: ./src/index.ts`)를 직접 소비하므로 별도 `dist/` 빌드 없이 `apps/cts/layout`에 즉시 반영된다.
4. **코딩 규칙 준수 (`RULES.md`)**
   - `type-first`, `arrow-first`, `exactOptionalPropertyTypes` 대응 조건부 스프레드(`...(v !== undefined && { k: v })`), 디렉터리 배럴(`index.ts`) 단일 진입점, pass-through re-export 금지(`RULES.md#barrels`), Base UI `SelectValue` 라벨 표시 필수(`RULES.md#select`), `UnitInput` 단위 변환 유지(`RULES.md#units`), UI 프리미티브는 `@publix/ui` 소유(`RULES.md#ui`).

---

## 1. 현행 구현 정밀 분석

### 1.1 복잡도·중복·불일치 현황 맵

| 영역 | 파일 | 현행 구조 및 문제점 |
| --- | --- | --- |
| 프레임 속성 모달 | `packages/layout-editor/src/components/dialog/frame-style-dialog.tsx` (1,028 LOC) | `sm:max-w-3xl` 대형 모달에 4개 섹션(`여백`, `테두리`, `배경`, `배치 및 속성`) 또는 `LineStyleSection` + `배치 및 속성`을 스크롤로 일괄 나열. 캔버스를 가리며 `확인` 클릭 전까지 실시간 결과를 볼 수 없음. |
| 직선 스타일 섹션 | `packages/layout-editor/src/components/dialog/line-style-section.tsx` (420 LOC) | `dialog/` 내부에 위치하며 `frame-style-dialog.tsx`의 `PartialFrameStyle` 타입에 의존. 폼/컴팩트 레이아웃 분기 없음. |
| 상시 편집 UI (리본) | `packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx` (729 LOC) | `위치(X/Y)`, `크기(W/H)`, `테두리`, `배경`, `투명도/회전`, `여백`, `정렬`, `조작` 등 8개 그룹이 좁은 리본에 밀집. `dialog/frame-style-dialog.tsx`에서 타입/유틸(`FrameStyle`, `PartialFrameStyle`, `toBulkRadius`)을 역참조. |
| 사이드바 상시 패널 | `packages/layout-editor/src/components/pane/editor-sidebar.tsx`, `panel/panel-registry.ts` | `페이지(page)`, `프레임(frame — 트리)`, `스타일(style — TextStyleInspectorPane)`, `검수(preflight)`만 존재. **프레임/객체 속성 상시 인스펙터 패널 부재.** |
| 상태 동기화·혼합 값 처리 | `frame-style-dialog.tsx` | `FrameTypingState` + `localFrameStyle` + `radiusBulk`/`radiusValue` + `prevOpenRef`/`prevKeyRef`/`prevFrameStyleRef`를 컴포넌트 내부에 직접 구현. 다중 선택 충돌(`undefined`) 시에도 `borderStyle`이 `'solid'`로, `backgroundOpacity`/`opacity`가 `100%`로 폴백되어 혼합 상태 구분 불가. |
| 위치·크기·회전 편집 누락 | `frame-style-dialog.tsx` vs `frame-ribbon-group.tsx` | `X/Y/W/H` 및 `rotation`은 리본에만 있고 `FrameStyleDialog`에는 누락(단, `FrameStyle.rotation` 필드는 타입에만 존재). |
| 4면 링크 토글 비대칭 | `frame-style-dialog.tsx` | `borderRadius`에만 `Link2`/`Unlink2` 일괄/개별 토글이 있고, `padding*` 및 `border*Width`에는 일괄 링크 토글이 없어 4칸을 매번 수동 입력해야 함. |

### 1.2 핵심 통합·개선 지점

1. **타입·유틸 소유권 정상화**: `FrameStyle`, `PartialFrameStyle`, `BOX_BORDER_STYLE_OPTIONS`, `STYLE_ICON_MAP`, `toBulkRadius`, `setCornerRadius`를 `dialog/frame-style-dialog.tsx`에서 분리해 `packages/layout-editor/src/components/frame/frame-style.ts`로 단일화한다.
2. **모달 버퍼 상태 훅 추출**: `FrameStyleDialog`의 `typingState` + `localFrameStyle` + `prevOpenRef`/`prevKeyRef`/`prevFrameStyleRef` + 델타 패치 계산 로직을 `useFrameDraftState` 훅으로 추출한다.
3. **공용 원자 섹션 6종 추출**: `Form`(`FrameStyleCategoryEditor`)과 `Compact`(`FrameStyleInspectorPane`) 양쪽에서 `layout?: 'form' | 'compact'` prop으로 재사용한다.
4. **사이드바 상시 인스펙터(`FrameStyleInspectorPane`) 신설**: 선택 즉시 `handlePopoverFrameStyleChange` 및 `handleFrameDimensionChange`로 캔버스에 실시간 반영하며, `TextStyleInspectorPane`과 동일한 `Collapsible` + `useEditorPanelState('frame-props')` UX를 제공한다.

---

## 2. 목표 UI/UX 아키텍처 (InDesign 표준)

### 2.1 컴포넌트 계층도

```mermaid
flowchart TB
  subgraph SharedPrimitives["공용 원자 컨트롤 (packages/layout-editor/src/components/frame/)"]
    F1["frame-style.ts<br/>(FrameStyle / PartialFrameStyle / 상수 / 유틸)"]
    F2["use-frame-draft-state.ts<br/>(모달용 버퍼 상태 + diff 패치 생성)"]
    F3["6개 카테고리 섹션 컴포넌트 (sections/)<br/>Transform / Padding / Border /<br/>Line / FillOpacity / Meta"]
  end

  subgraph Layouts["용도별 InDesign 어댑터 (2종)"]
    L1["FrameStyleCategoryEditor<br/>(좌측 카테고리 리스트 + 우측 단일 폼<br/>+ 속성 수 배지 + 영역 초기화)"]
    L2["FrameStyleInspectorPane<br/>(사이드바 상시 패널:<br/>선택 요약 헤더 + 접이식 아코디언 5종)"]
  end

  subgraph Consumers["소비처"]
    C1["FrameStyleDialog (컨텍스트 메뉴 모달)"]
    C2["EditorSidebar ('frame-props' 탭) +<br/>FrameRibbonGroup (상시 패널 바로가기)"]
  end

  SharedPrimitives --> Layouts
  L1 --> C1
  L2 --> C2
  F1 --> C1
  F1 --> C2
  F2 --> C1
```

### 2.2 InDesign 방식 UI 설계 상세

#### A. 6개 공용 원자 섹션 (`packages/layout-editor/src/components/frame/sections/`)

모든 섹션은 `layout?: 'form' | 'compact'`(기본 `'form'`), `disabled?: boolean`, `allowUnset?: boolean`(다중 선택 시 혼합 상태 표현 및 해제 허용)을 지원한다.

1. **`FrameTransformSection` (`frame-transform-section.tsx` — 변형·배치)**
   - **위치·크기 (`X`, `Y`, `W`, `H`)**: `frameDimensions?: FrameDimensions`, `onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void`를 받아 렌더링한다.
     - `position === 'static'`이면 `X`/`W`는 `단`, `Y`/`H`는 `라인`(정수 스텝 `1`), `absolute`이면 모두 `mm`(스텝 `0.1`).
     - `frameDimensions.mixedPosition === true`이면 위치/크기 입력을 비활성화하고 `"위치 기준 혼합"` 안내를 표시.
     - `shape === 'line'`이면 `H` 입력을 숨긴다(기존 `FrameRibbonGroup` 계약과 동일).
     - `frameDimensions`가 미전달된 경우(예: 기존 단위 테스트에서 `frameStyle`만 전달)에는 위치·크기 블록을 숨기고 `rotation` + `position`만 렌더링한다.
   - **회전 (`rotation`)**: `-360° ~ 360°` (`UnitInput`, `unit="°"`, `step={1}`).
   - **위치 기준 (`position`)**: `@publix/ui` `ToggleGroup` (`정적` / `절대`) 또는 다중 선택 혼합(`undefined`) 시 미선택 상태 표시.

2. **`FramePaddingSection` (`frame-padding-section.tsx` — 안쪽 여백)**
   - **4면 링크 토글 (`Link2` / `Unlink2`)**: 네 면(`paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft`)이 동일하면 기본 링크(일괄 `UnitInput` 1개), 다르면 개별(4면 `UnitInput`) 모드로 시작하며 버튼으로 전환 가능.
   - 일괄 입력 변경 시 `{ paddingTop: v, paddingRight: v, paddingBottom: v, paddingLeft: v }`를 한 번에 emit한다.
   - `shape === 'line'`일 때는 카테고리/아코디언 자체를 숨긴다.

3. **`FrameBorderSection` (`frame-border-section.tsx` — 테두리·모양)**
   - **프레임 모양 (`shape`)**: `rect` (`사각형`) / `ellipse` (`타원`) 아이콘 `ToggleGroup` (또는 `Select`, `aria-label="모양"` 유지해 기존 테스트 호환).
   - **테두리 두께**: 4면 링크 토글(`Link2` / `Unlink2`) + `borderTopWidth`/`borderRightWidth`/`borderBottomWidth`/`borderLeftWidth` (`UnitInput`, `mm`, `min={0}`, `step={0.1}`).
   - **선 종류·색상**: `borderStyle` (`solid`/`dotted`/`dashed` 아이콘 Select — `undefined` 시 `"선택안함"` 표시 지원), `borderColor` (CMYK `ColorSwatchLabel` Select — `"없음"` + `colorOptions`).
   - **모서리 둥글기 (`borderRadius`)**:
     - `shape === 'ellipse'`일 때는 모서리 둥글기 입력을 비활성화(또는 접고) `"타원에서는 모서리 둥글기가 무시됩니다"` 안내 유지 (기존 `frame-style-dialog.test.tsx`의 `getByTitle('모서리별 편집').hasAttribute('disabled')` 계약 준수).
     - 일괄/개별(`좌상`/`우상`/`좌하`/`우하`, `id="corner-radius-{corner}"`) 토글 및 `toBulkRadius`/`setCornerRadius` 로직 유지.

4. **`FrameLineSection` (`frame-line-section.tsx` — 선 스타일·화살표)**
   - 기존 `dialog/line-style-section.tsx`를 `frame/sections/`로 이전하고 `layout?: 'form' | 'compact'` 지원 추가.
   - 실시간 SVG 미리보기(`computeArrowheadGeometry`, `computeDoubleLineMetrics`, `computeLineDashArray`, `computeTrimmedLineSegmentMm`) + `lineStrokeWidth`, `lineStrokeColor`, `lineStrokeStyle`, `lineCap`, `lineStartArrow`, `lineEndArrow`, `lineArrowScale`.
   - `compact` 레이아웃에서는 컨트롤을 1열/2열 그리드로 컴팩트하게 배치한다.

5. **`FrameFillOpacitySection` (`frame-fill-opacity-section.tsx` — 배경·투명도)**
   - **배경색 (`backgroundColor`)**: `shape === 'line'`일 때는 숨김. CMYK `ColorSwatchLabel` Select (`없음` + `colorOptions`).
   - **배경 투명도 (`backgroundOpacity`)**: `shape === 'line'`일 때는 숨김. `Slider`(0~100%) + 수치 표시(`undefined` 혼합 상태일 때 `"혼합"` 또는 `--%` 표시).
   - **전체 투명도 (`opacity`)**: 모든 모양에서 노출. `Slider`(0~100%) + 수치 표시.

6. **`FrameMetaSection` (`frame-meta-section.tsx` — 속성·레이어)**
   - **역할 (`role`)**: `getRoleOptions(contentType, editorRole)` 기반 Select.
   - **겹침순서 (`zIndex`)**: `UnitInput` (`0 ~ Z_INDEX_MAX_LAYOUT`, `step={1}`).
   - **우선순위 (`priority`)**: `editorRole === 'template'`일 때만 노출.
   - **마스터 전용 속성 (`isMasterEditing === true`일 때만 노출)**:
     - `masterLayer` (`underlay` 바탕 / `overlay` 전면)
     - `allowMasterOverride` (해제 허용 — `primaryFlow !== undefined`이면 `허용 (기본 흐름 고정)`으로 비활성화)
     - `primaryFlow` (`frameCount === 1 && (contentType === 'text-frame' || contentType === 'image')`일 때만 노출; 선택 시 `allowMasterOverride: true` 자동 동반)

#### B. `FrameStyleCategoryEditor` (`packages/layout-editor/src/components/frame/frame-style-category-editor.tsx`)
- **레이아웃**: `TextStyleCategoryEditor`와 동일한 좌측 고정 사이드 내비게이션(`w-36 shrink-0 border-r`) + 우측 단일 카테고리 편집 영역(`flex-1 min-w-0`).
- **모양(`shape`)에 따른 동적 카테고리 필터링**:
  - `shape !== 'line'`:
    1. `transform` (**변형·배치**)
    2. `padding` (**안쪽 여백**)
    3. `border` (**테두리·모양**)
    4. `fill` (**배경·투명도**)
    5. `meta` (**속성·레이어**)
  - `shape === 'line'`:
    1. `transform` (**변형·배치**)
    2. `line` (**선·화살표**)
    3. `fill` (**투명도**)
    4. `meta` (**속성·레이어**)
- **속성 수 배지 & 영역 초기화**:
  - 각 카테고리 버튼 우측에 기본값과 다른(또는 정의된) 속성 수 배지 표시(예: `테두리·모양 · 2`).
  - 카테고리 상단 우측에 **"이 영역 초기화"** 버튼 제공:
    - `padding` 초기화: `{ paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 }`
    - `border` 초기화: `{ borderTopWidth: 0, borderRightWidth: 0, borderBottomWidth: 0, borderLeftWidth: 0, borderColor: undefined, borderRadius: 0 }`
    - `fill` 초기화: `{ backgroundColor: undefined, backgroundOpacity: 1, opacity: 1 }`
    - `transform` 초기화: `{ rotation: 0 }` (위치/크기는 안전상 초기화 제외)

#### C. `FrameStyleInspectorPane` (`packages/layout-editor/src/components/pane/frame-style-inspector-pane.tsx`)
- **위치**: `BUILTIN_PANELS`에 `{ key: 'frame-props', label: '속성', component: builtinPassThroughMarker }` 등록 (`['page', 'frame', 'frame-props', 'style', 'preflight']`).
- **단일 패널 내부 구성** (폭 320~560px 1열 스크롤 최적화, `TextStyleInspectorPane`과 동일 톤):
  1. **고정 상단 선택 요약 카드**:
     - 선택 대상 배지(예: `사각형 프레임`, `타원 프레임`, `직선`, `2개 선택됨`) + `lockupMemberSelected` 시 `"묶음 구성 요소는 개별 프레임 속성을 편집할 수 없습니다"` 안내 배너.
     - 빠른 모양 전환(`사각형`/`타원` — `line`이 아닐 때) 또는 위치 기준 토글(`정적`/`절대`).
  2. **접이식 아코디언 섹션 (`Collapsible` from `@publix/ui`, 상태는 `useEditorPanelState('frame-props')`로 지속화)**:
     - **`변형·배치`** (기본 펼침): `FrameTransformSection(compact)`
     - **`테두리·모양`** (기본 펼침, `shape !== 'line'`) 또는 **`선·화살표`** (기본 펼침, `shape === 'line'`): `FrameBorderSection(compact)` / `FrameLineSection(compact)`
     - **`안쪽 여백`** (`shape !== 'line'`, 여백 > 0이면 기본 펼침, 아니면 기본 접힘): `FramePaddingSection(compact)`
     - **`배경·투명도`** (기본 펼침): `FrameFillOpacitySection(compact)`
     - **`속성·레이어`** (기본 접힘): `FrameMetaSection(compact)`
- **선택 없음 상태**: `"프레임을 선택하면 위치·테두리·배경·레이어 속성이 표시됩니다."`

---

## 3. 작업 단위 분해 (Work Units)

의존성 순서대로 **Phase 1 → Phase 2 → Phase 3 → Phase 4**로 진행하며, 동일 Phase 내 병렬 가능한 트랙을 명시한다.

### Phase 1: 공용 프레임 스타일 기반·훅·원자 섹션 추출 (`packages/layout-editor`)

> `WU-1.1`의 `frame-style.ts` 정의 후 `WU-1.2`를 진행하거나, 타입 계약을 먼저 확정한 뒤 병렬 진행한다.

#### WU-1.1: `frame-style.ts` 단일화 및 `useFrameDraftState` 훅 추출
- **대상 파일**:
  - **생성**: `packages/layout-editor/src/components/frame/frame-style.ts`
    - `dialog/frame-style-dialog.tsx`에서 `FrameStyle`, `PartialFrameStyle`, `BOX_BORDER_STYLE_OPTIONS`, `STYLE_ICON_MAP`, `setCornerRadius`, `toBulkRadius`, `PADDING_SIDES`, `BORDER_SIDES`, `CORNER_RADIUS_FIELDS`를 이전하고 `ColorOption`은 `../text-style/text-style`에서 재사용(`import type { ColorOption } from '../text-style/text-style'`, pass-through re-export 금지 — `RULES.md#barrels`).
    - `FRAME_STYLE_CATEGORY_FIELDS` 상수 맵 및 `countFrameCategoryChanges(style, category)` 헬퍼 추가.
  - **생성**: `packages/layout-editor/src/components/frame/use-frame-draft-state.ts`
    - 역할: 모달용 `{ draft, setDraft, patchFrameStyle, resetCategory, buildConfirmPatch }` 제공. `open`/`selectionKey`/`frameStyleProp` 변경 시 자동 시드 동기화, 확인 시 `frameStyleProp` 대비 변경된 필드만 최소 `PartialFrameStyle` 델타로 산출(`normalizeBorderRadius` 비교, `zIndex` 클램핑, `isMasterEditing` 가드 포함).
  - **수정**: `packages/layout-editor/src/components/dialog/frame-style-dialog.tsx` (Phase 3 전까지 기존 export 호환 유지 — 단, `FrameStyle`/`PartialFrameStyle` 선언은 `../frame/frame-style`로 옮기고 `layout-editor-utils.ts`/`hooks/`가 새 경로를 바라보도록 전환 또는 Phase 3에서 일괄 전환).
  - **생성 테스트**: `packages/layout-editor/src/components/frame/use-frame-draft-state.test.ts`
    - 검증: `patchFrameStyle` 부분 병합, `borderRadius` 스칼라/객체 정규화 diff, `resetCategory` 동작, `isMasterEditing` 여부에 따른 `masterLayer`/`allowMasterOverride`/`primaryFlow` 필터링.
- **검증 명령**: `pnpm tsc --noEmit` & `pnpm vitest run src/components/frame/use-frame-draft-state.test.ts` (in `packages/layout-editor`)

#### WU-1.2: 6개 공용 원자 섹션 컴포넌트 구현
- **대상 파일(생성)**:
  - `packages/layout-editor/src/components/frame/sections/frame-transform-section.tsx`
  - `packages/layout-editor/src/components/frame/sections/frame-padding-section.tsx`
  - `packages/layout-editor/src/components/frame/sections/frame-border-section.tsx`
  - `packages/layout-editor/src/components/frame/sections/frame-line-section.tsx` (기존 `dialog/line-style-section.tsx` 기반 리팩터링 + `layout?: 'form' | 'compact'` 지원)
  - `packages/layout-editor/src/components/frame/sections/frame-fill-opacity-section.tsx`
  - `packages/layout-editor/src/components/frame/sections/frame-meta-section.tsx`
  - `packages/layout-editor/src/components/frame/sections/index.ts` (배럴)
- **상세 계약**:
  - `FramePaddingSection`과 `FrameBorderSection`의 두께 입력은 각각 4면 링크 토글(`Link2`/`Unlink2`)을 지원한다.
  - `FrameBorderSection`의 `모양` Select/토글은 `aria-label="모양"`을 유지하고, `ellipse` 선택 시 `모서리별 편집` 버튼을 `disabled` 처리한다.
  - `FrameBorderSection`의 `borderColor`/`backgroundColor` Select는 `RULES.md#select`에 따라 `<SelectValue>` 내부에 `ColorSwatchLabel` 또는 `'없음'`/`'선택안함'` 라벨을 명시 렌더링한다.
  - 다중 선택(`allowUnset = true`)으로 필드가 `undefined`일 때 `borderStyle`은 `'선택안함'`(임의로 `'solid'`로 덮어쓰지 않음), 투명도 슬라이더는 `'혼합'` 표시 후 조작 시 즉시 수치 반영.
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/frame/sections/frame-sections.test.tsx`
    - 검증: `FramePaddingSection` 링크 토글 시 4면 일괄/개별 emit, `FrameBorderSection` `ellipse` 선택 시 코너 반경 비활성화 및 `rect` 재선택 시 `shape: 'rect'` 방출, `FrameFillOpacitySection` `shape === 'line'`일 때 배경색/배경 투명도 미노출, `FrameTransformSection` `static`(`단`/`라인`) vs `absolute`(`mm`) 단위 분기 및 `line`일 때 `H` 미노출, `FrameMetaSection` `isMasterEditing`/`editorRole === 'template'` 조건부 노출.

---

### Phase 2: InDesign 카테고리 에디터 & 상시 인스펙터 패널 & 리본 연동 (`packages/layout-editor`)

#### WU-2.1: `FrameStyleCategoryEditor` 구현
- **대상 파일**:
  - **생성**: `packages/layout-editor/src/components/frame/frame-style-category-editor.tsx`
  - **생성**: `packages/layout-editor/src/components/frame/index.ts` (디렉터리 배럴 — `frame-position`, `frame-role`, `paper-size`, `column-setting`, `column-setting-panel`, `table-border-utils`, `frame-style`, `use-frame-draft-state`, `frame-style-category-editor`, `./sections` 통합)
  - **수정**: `packages/layout-editor/src/components/index.ts` (`export * from './frame';`로 정리, 개별 `./frame/*` 나열 제거 — `RULES.md#barrels` 준수)
- **Props 설계**:
  ```ts
  export type FrameStyleCategoryId =
    | 'transform'
    | 'padding'
    | 'border'
    | 'line'
    | 'fill'
    | 'meta';

  export type FrameStyleCategoryEditorProps = {
    frameStyle: PartialFrameStyle;
    onFrameStyleChange: (patch: PartialFrameStyle) => void;
    colorOptions: ColorOption[];
    contentType: 'image' | 'text-frame' | 'table' | null | undefined;
    editorRole: LayoutEditorRole | undefined;
    frameCount: number;
    frameDimensions?: FrameDimensions;
    onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
    disabled?: boolean;
    allowUnset?: boolean;
    isMasterEditing?: boolean;
    initialCategory?: FrameStyleCategoryId;
    onResetCategory?: (category: FrameStyleCategoryId) => void;
  };
  ```
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/frame/frame-style-category-editor.test.tsx`
    - 검증: `shape !== 'line'`일 때 5개 카테고리(`변형·배치`, `안쪽 여백`, `테두리·모양`, `배경·투명도`, `속성·레이어`) 렌더링 및 `선·화살표` 미노출, `shape === 'line'`일 때 `안쪽 여백`/`테두리·모양` 미노출 및 `선·화살표` 노출, 카테고리 전환 시 해당 섹션만 마운트, 카테고리 초기화 버튼 동작.

#### WU-2.2: `FrameStyleInspectorPane` 구현 및 사이드바 등록
- **대상 파일**:
  - **생성**: `packages/layout-editor/src/components/pane/frame-style-inspector-pane.tsx`
  - **수정**: `packages/layout-editor/src/components/pane/index.ts` (`export * from './frame-style-inspector-pane';` 추가)
  - **수정**: `packages/layout-editor/src/components/panel/panel-registry.ts` (`BUILTIN_PANELS`에 `{ key: 'frame-props', label: '속성', component: builtinPassThroughMarker }` 추가)
  - **수정**: `packages/layout-editor/src/components/pane/editor-sidebar.tsx` (`frameInspectorPane?: FrameStyleInspectorPaneProps` pass-through prop 추가 및 `panel.key === 'frame-props'` 렌더)
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`EditorSidebar`에 `frameInspectorPane` props 연결 — `selectionFrameStyle`, `handlePopoverFrameStyleChange`, `frameDimensions`, `handleFrameDimensionChange`, `selectedLayouts`, `lockupActions.hasLockupMember`, `editingContext.kind === 'master'`, `role`, `resourcesVersion`)
- **Props 설계**:
  ```ts
  export type FrameStyleInspectorPaneProps = {
    frameStyle: PartialFrameStyle | undefined;
    onFrameStyleChange: (patch: PartialFrameStyle) => void;
    frameDimensions?: FrameDimensions;
    onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
    contentType: 'image' | 'text-frame' | 'table' | null | undefined;
    editorRole: LayoutEditorRole | undefined;
    frameCount: number;
    lockupSelected?: boolean;
    isMasterEditing?: boolean;
    resourcesVersion?: number;
  };
  ```
- **참고(호스트 `apps/cts/layout`)**:
  - `apps/cts/layout/src/components/panels/panel-registrations.ts`의 `buildEditorPanels('ad')`는 `['page', 'ad']`만 허용하므로 광고 편집기 정책 영향 없음. 일반 편집기(`layout`/`template`/`header`)에서는 `BUILTIN_PANELS` 확장에 따라 `'속성'` 탭이 자동 노출됨.
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/pane/frame-style-inspector-pane.test.tsx`
    - 검증: 선택 없음(안내 문구), 단일 사각형 프레임 선택(아코디언 5종 및 실시간 `onFrameStyleChange`/`onFrameDimensionChange` 호출), 직선(`shape === 'line'`) 선택 시 `선·화살표` 섹션 전환 및 `안쪽 여백` 미노출, `lockupSelected === true` 시 비활성 배너 및 컨트롤 잠금, 아코디언 상태 지속성(`PanelsStateProvider`).
  - 수정 테스트: `packages/layout-editor/src/components/panel/panel-registry.test.ts` (`['page', 'frame', 'frame-props', 'style', 'preflight']` 및 라벨 반영).

#### WU-2.3: `FrameRibbonGroup` 및 `EditorRibbon` 연동
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx`
    - `../dialog`에서 가져오던 `PartialFrameStyle`, `FrameStyle`, `toBulkRadius` import를 `../frame/frame-style`로 변경.
    - 선택적 `onOpenFrameInspector?: () => void` prop 추가 및 리본 우측(또는 `조작`/`테두리` 그룹)에 **"속성 패널 열기"** 버튼 제공.
  - **수정**: `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx` (`onOpenFrameInspector?: () => void` pass-through)
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`onOpenFrameInspector={() => { setSidebarOpen(true); sidebarRef.current?.switchTab('frame-props'); }}` 전달)
- **검증**:
  - `pnpm tsc --noEmit` (in `packages/layout-editor`)

---

### Phase 3: `FrameStyleDialog` 개편 (`packages/layout-editor`)

#### WU-3.1: `FrameStyleDialog`를 `FrameStyleCategoryEditor` + `useFrameDraftState` 기반으로 교체
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/dialog/frame-style-dialog.tsx`
    - 기존 1,028 LOC의 수동 섹션 JSX·`FrameTypingState`·`localFrameStyle`·`EditorResourceRegistry.loadColors()` 보일러플레이트를 제거하고, `useFrameDraftState` + `FrameStyleCategoryEditor` 조합(~180 LOC 이하)으로 재작성.
    - `FrameStyleDialogProps`에 선택적 `frameDimensions?: FrameDimensions` 및 `onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void` 추가(기존 호출부와 100% 하위 호환).
    - `DialogContent` 폭을 `sm:max-w-2xl`로 정돈(좌측 `w-36` 카테고리 + 우측 단일 카테고리 폼).
  - **수정**: `packages/layout-editor/src/hooks/use-editor-context-menu.ts` (`ContextMenuDialogSnapshot`에 `frameDimensions?: FrameDimensions` 캡처 추가 — `computeFrameDimensions(frameLayouts)`)
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`FrameStyleDialog`에 `frameDimensions={editorContextMenu.dialogSnapshot.frameDimensions}` 및 `onFrameDimensionChange={handleFrameDimensionChange}` 전달)
  - **수정**: `packages/layout-editor/src/hooks/use-editor-dialog-handlers.ts`, `use-editor-selection-style.ts`, `use-editor-context-menu.ts` (`PartialFrameStyle` import 경로를 `../components/frame` 또는 `../components/dialog` 일관성 정리)
- **검증**:
  - 기존 + 보강 테스트: `packages/layout-editor/src/components/dialog/frame-style-dialog.test.tsx`
    - 기존 모서리 둥글기·모양(`rect`/`ellipse`) 테스트 100% 통과 확인.
    - 추가: 카테고리 전환 후 편집·확인 시 변경된 필드만 델타 패치 방출, 직선(`shape: 'line'`) 선택 시 `선 속성` 타이틀 및 `선·화살표` 카테고리 동작, 다중 선택(`frameCount > 1`) 시 혼합 상태(`undefined`) 보존.

---

### Phase 4: 정리 · 문서 동기화 · 전체 검증

#### WU-4.1: 구 파일 정리 및 패키지 문서 업데이트
- **대상 파일**:
  - **확인**: `rg "line-style-section|LineStyleSection" packages/ apps/` 검색 결과가 구 `dialog/line-style-section.tsx` 외부에 없는지 확인.
  - **삭제(승인 필요 — `AGENTS.md` 삭제 승인 규칙)**: `packages/layout-editor/src/components/dialog/line-style-section.tsx` *(주의: 파일 삭제 전 사용자에게 명시적 승인을 확인한 뒤 삭제 및 `dialog/index.ts` 정리)*.
  - **수정**: `packages/layout-editor/src/components/dialog/index.ts` (정리된 `frame-style-dialog` 반영)
  - **수정**: `packages/layout-editor/docs/PANEL_REGISTRY.md` (`BUILTIN_PANELS` 목록·pass-through 계약에 `'frame-props'` / `FrameStyleInspectorPane` 반영)

#### WU-4.2: 전수 타입체크 · 테스트 · 정적 체크
- **실행 체크리스트**:
  1. `pnpm tsc --noEmit` — `packages/layout-editor`, `apps/cts/layout` 통과
  2. `pnpm vitest run` — `packages/layout-editor` 및 루트 전체 테스트 통과:
     - 신규/보강 테스트: `use-frame-draft-state.test.ts`, `frame-sections.test.tsx`, `frame-style-category-editor.test.tsx`, `frame-style-inspector-pane.test.tsx`, `frame-style-dialog.test.tsx`, `panel-registry.test.ts` 전부 PASS
     - 기존 회귀 테스트: `layout-editor-utils.test.ts` (`computeSelectionFrameStyle`, `applyPopoverFrameStyle`, `computeFrameDimensions`), `align-ribbon-group.test.tsx`, `panels-state-context.test.tsx` 전부 PASS
  3. 정적 규칙 확인:
     - `RULES.md#barrels` 위반(pass-through re-export) 0건
     - `RULES.md#select` 위반(raw value 노출 `<SelectValue />`) 0건
     - `RULES.md#ui` 위반(`@publix/ui` 외 로컬 UI 프리미티브 생성) 0건

---

## 4. 구현 에이전트 주의사항 (체크리스트)

- **중복 구현 금지**:
  - `toBulkRadius`, `setCornerRadius`, `normalizeBorderRadius`, `unpackBorderRadius`, `getRoleOptions`, `BOX_POSITION_OPTIONS`, `computeArrowheadGeometry`, `computeDoubleLineMetrics`, `computeLineDashArray`, `computeTrimmedLineSegmentMm`는 이미 `layout-element` 또는 `packages/layout-editor`에 존재하므로 반드시 재사용한다.
- **기존 테스트 ID·접근성 라벨 계약 보존**:
  - `frame-style-dialog.test.tsx`가 의존하는 `title="모서리별 편집"`, `title="일괄 편집"`, `id="corner-radius-tl|tr|bl|br"`, `aria-label="모양"`, 버튼명 `'확인'`/`'취소'`는 `FrameBorderSection` 및 `FrameStyleDialog`에서 그대로 유지한다.
- **`FrameStyle` 하위 호환 유지**:
  - Phase 1~2 진행 중에는 `dialog/frame-style-dialog.tsx`가 기존 consumer와 테스트를 깨뜨리지 않도록 유지하고, Phase 3에서 `FrameStyleCategoryEditor`로 교체한다.
- **파일 삭제 승인**:
  - `packages/layout-editor/src/components/dialog/line-style-section.tsx` 삭제는 루트 `AGENTS.md`상 사용자 승인 대상이므로, Phase 4에서 삭제 실행 전 반드시 사용자에게 명시적 승인을 요청한다.
