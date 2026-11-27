# 모서리 둥글기 (Corner Radius) 상세 구현 계획서

- **관련 갭 분석 항목**: [`docs/DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §3.3 모서리 둥글기 (Corner Radius)
- **적용 대상 패키지**:
  1. `@publix/layout-element` (`packages/layout-element`) — 데이터 스키마, 기하 엔진, 텍스트 라인 인셋 엔진, DOM/Canvas/PrintPostData 렌더링
  2. `@publix/imaging` (`packages/imaging`) — PDF 둥근 사각형 벡터 경로(Cubic Bézier), 배경 채움(`drawBackground`), 테두리 스트로크(`drawBorder`)
  3. `@publix/pdf-gen` (`apps/pdf-gen`) — PDF 이미지 XObject 둥근 모서리 클리핑(`overlayImageOnPdf`, `renderPdf`)
  4. `@publix/dto` (`packages/dto`) — 에이전트 오퍼레이션 Zod 스키마(`FrameSetPropsOpSchema`, `FrameCreateOpSchema`) 및 도구 카탈로그
  5. `@publix/layout-editor` (`packages/layout-editor`) — 에디터 커맨드(Undo/Redo), 프레임 스타일 다이얼로그(일괄/4모서리 개별 입력), 리본 빠른 입력 UI

> [!IMPORTANT]
> **`packages/layout-element` 수정 승인 규칙**: `AGENTS.md`에 따라 `packages/layout-element/` 내 코드·타입·문서 변경은 착수 전 사용자 승인이 필요합니다. 구현 에이전트는 본 계획서에 대한 사용자 구현 착수 지시를 확인한 뒤 المرحلة 1부터 순서대로 진행합니다.

---

## 1. 핵심 요구사항 및 불변 계약 (Core Contracts)

### 1.1 프레임 전용 속성 (`FrameData.borderRadius`)
- 모서리 둥글기(`borderRadius`)는 **오직 프레임(`FrameData` / `FrameEngine` / `<x-layout-frame>`)에만 존재하는 속성**이다 (`TextFrameData`, `ImageData`에 중복 저장하지 않음).
- 단위는 조판 좌표계 표준인 **`mm`**를 사용한다.
- **일괄(scalar) 및 4모서리 개별(object) 형태**를 모두 지원한다:
  ```ts
  export type FrameBorderRadius =
    | number
    | {
        tl?: number;
        tr?: number;
        br?: number;
        bl?: number;
      };
  ```
- **직렬화 바이트 동일성 (`omit-when-zero`) 계약**:
  - 4모서리 반경이 모두 `0`이거나 `undefined`이면 직렬화 시 `borderRadius` 키 자체를 생략(`delete data.borderRadius`)하여 기존 CTS 문서 JSON 및 스냅샷과 100% 바이트 동일성을 유지한다.
  - 4모서리 반경이 모두 동일하고 `> 0`인 경우(예: `{ tl: 3, tr: 3, br: 3, bl: 3 }`) 단일 숫자 `3`으로 정규화한다.
  - 4모서리 반경이 서로 다른 경우 `> 0`인 모서리 키만 포함하는 객체(예: `{ tl: 5, tr: 5 }`)로 정규화한다 (`exactOptionalPropertyTypes` 준수).

### 1.2 내부 이미지 클리핑 계약 (Image Clipping Contract)
- 프레임 내부에 이미지(`ImageData` / `ImageEngine` / `<x-layout-image>`)가 있을 때, 이미지는 프레임의 둥근 모서리 경계에 의해 잘려서(clipped) 표시되어야 한다.
- **프레임 안쪽 여백(`paddingTop/Right/Bottom/Left`)과의 결합**:
  - 이미지는 프레임의 콘텐츠 영역(`FrameEngine.contentAbsRect`, 즉 프레임 외곽에서 `padding`만큼 안쪽으로 들어간 영역)에 배치된다.
  - 외곽 모서리 반경이 $r_k$ ($k \in \{\text{tl}, \text{tr}, \text{br}, \text{bl}\}$)이고 인접한 가로·세로 패딩이 $(P_x, P_y)$일 때, 이미지 뷰포트의 유효 클리핑 반경은 동심 내측 반경 $\max(0, r_k - \min(P_x, P_y))$를 따른다 (`padding = 0`인 일반 케이스에서는 프레임 외곽 반경 $r_k$와 동일).
- **DOM과 PDF 1:1 출력 일치**:
  - 브라우저 DOM(`<x-layout-image>` 및 `<x-layout-frame>`)과 PDF 출력(`apps/pdf-gen`의 `overlayImageOnPdf`) 모두 동일한 유효 클리핑 반경으로 이미지를 마스킹한다.
  - 프레임이 회전(`rotation !== 0`)되었거나 이미지 자체에 EPS 클리핑 패스(`clipSvgPaths`)가 있는 경우에도 둥근 모서리 클리핑이 중첩 적용되어야 한다.

### 1.3 내부 텍스트 배치 계약 (Text Layout Inset Contract)
- 프레임 내부에 텍스트(`TextFrameData` / `TextFrameEngine` / `<x-layout-text-frame>`)가 있을 때, 텍스트 줄(line)은 **프레임의 안쪽 여백(`paddingTop/Right/Bottom/Left`)과 둥근 모서리 원호(arc) 기하를 동시에 반영**하여 원호 안쪽 영역에만 배치되어야 한다.
- 단순 CSS `overflow: hidden`으로 글자를 잘라내는 것이 아니라, **조판 엔진(`TextFrameEngine._createLineWithParts`)이 각 줄의 세로 위치($Y$ 밴드)에 따라 줄의 시작 X 오프셋(`part.left`)과 가용 폭(`part.width`)을 줄여서 줄바꿈(line wrapping)**해야 한다.
- **하위 파이프라인 자동 정합성**:
  - `TextFrameEngine`이 생성하는 `ParagraphLinePartData`의 `left`와 `width`에 모서리 인셋이 반영되면, 이를 소비하는 **DOM 렌더링(`LayoutColumnElement`), Canvas 렌더링(`buildTextFrameDrawList`), PDF 출력(`buildTextFramePrintPostData`), 커서 좌표(`getCharRect`), 드래그 선택 영역(`getSelectionRects`), 마우스 클릭 히트 테스트(`getOffsetFromPoint`), 넘침(overflow) 판정 및 스레드 텍스트 리플로우**가 추가 좌표 변환 없이 100% 일치한다.

### 1.4 외부 텍스트 감싸기(오버랩 회피, Text Wrap / Overlap) 계약
`borderRadius`가 설정된 프레임(`el: FrameEngine`)이 하위 $z$-순서(z-index가 더 낮은) 다른 텍스트 프레임과 겹칠 때(`overlayElements`), 아래의 텍스트는 둥근 모서리에서 잘려나간 빈 코너 영역까지 자연스럽게 채워지도록 오버랩 회피 판정(`overlap-engine.ts`, `paragraph-overlap.ts`)에 둥근 모서리 기하가 반영되어야 한다.
- **기하학적 오버랩 (`textWrapMode: 'frame'` 및 일반/텍스트/테이블 프레임)**:
  - 기존에는 오버레이 프레임의 직사각형 AABB(`[r2.left - padLeft, r2.right + padRight]`) 전체를 차단 구간으로 반환했으나, 오버레이 프레임에 `borderRadius`가 있을 때는 현재 텍스트 줄의 세로 밴드 `[r1.top, r1.bottom]`과 둥근 사각형(오버랩 여백 `textWrapOffset`만큼 외곽으로 확장된 둥근 사각형: 코너 반경 $R_k + \text{pad}$)의 **실제 수평 교차 현(chord) 구간 `[chordLeft, chordRight]`**만 차단 구간(`TextWrapParts`)으로 반환한다.
  - 줄의 세로 밴드가 외곽 확장 둥근 코너의 상단/하단 여백 바깥에 있어 현이 형성되지 않으면 `NONE`을 반환한다.
- **이미지 윤곽선 픽셀 오버랩 (`textWrapMode: 'contour'` + `rgbaData`)**:
  - 이미지가 프레임의 둥근 모서리(`contentCornerRadii`)에 의해 잘려서 표시되므로, 잘려나간 네 모서리 바깥의 픽셀은 화면과 PDF에서 보이지 않는다.
  - 따라서 `computeSimplePixelTextWrap`, `computeEllipseTextWrap`, `rotatedPixelTextWrap`에서 불투명 픽셀(`alpha > 0`)을 스캔할 때 **소유 프레임의 내측 둥근 사각형(`contentAbsRect` + `contentCornerRadii`) 바깥에 위치한 픽셀은 투명(클리핑됨)으로 간주하여 스킵**한다 (`isPointInsideRoundedRect` 판정).
- **오버레이 캐시 해시(`overlayHashKey`) 및 실시간 재조판**:
  - `paragraph-overlap.ts`의 `overlayHashKey(el, ...)`에 오버레이 프레임의 유효 모서리 반경 키(`toCornerRadiusHashKey(el.effectiveCornerRadii)`)를 포함하여, 상위 프레임의 `borderRadius` 변경 시 하위 텍스트 프레임의 라인 캐시(`_layoutCache`, `_prefixCache`)가 즉시 무효화되고 `scheduleRerenderAffectedTextFrames()`를 통해 재조판되도록 한다 (`borderRadius`가 0일 때는 기존 해시 문자열과 100% 바이트 동일).

---

## 2. 현재 소스 코드 구조 및 수정 지점 인벤토리

| 계층 | 파일 경로 | 현재 역할 및 수정 요약 |
| :--- | :--- | :--- |
| **타입 정의** | `packages/layout-element/src/types/layout/frame.type.ts` | `FrameBorderRadius`, `ResolvedCornerRadii` 타입 추가 및 `FrameData.borderRadius?: FrameBorderRadius` 필드 추가 |
| **타입 정의** | `packages/layout-element/src/types/print/post-data.type.ts` | `PrintPostData`에 선택적 `clipBorderRadius?: ResolvedCornerRadii` 추가 (이미지 클리핑 전달용, 0일 때 생략) |
| **기하 엔진 (신규)** | `packages/layout-element/src/engine/corner-radius.ts` | 정규화, CSS Level 3 코너 중첩 축소($f$), 패딩 반영 내측 반경, 좌우/상하 반전, 내부 텍스트 라인 세로 밴드별 좌/우 현(chord) 인셋 계산, 외부 오버랩용 둥근 사각형 수평 교차 현 계산(`computeRoundedRectHorizontalSpanMm`) 및 점 내부 판정(`isPointInsideRoundedRectMm`) 순수 함수 모듈 |
| **기하 엔진 배럴** | `packages/layout-element/src/engine/index.ts` | `corner-radius.ts` 주요 타입 및 헬퍼 re-export |
| **프레임 엔진** | `packages/layout-element/src/engine/frame-engine.ts` | `_normalizeOptionalFields` 정규화, `borderRadius` getter/setter, `effectiveCornerRadii` / `contentCornerRadii` 계산, `flipLayout` 시 코너 스왑, `printPostData`에서 자식 `ImageEngine`에 `clipBorderRadius` 전달 |
| **이미지 엔진** | `packages/layout-element/src/engine/image-engine.ts` | `buildPrintPostData(rect, clipBorderRadius?)` 시그니처 확장, `computeTextWrap`에서 부모/소유 프레임의 `contentCornerRadii`를 `TextWrapInput`에 전달 |
| **오버랩 판정 엔진** | `packages/layout-element/src/engine/overlap-engine.ts`<br>`packages/layout-element/src/engine/paragraph-overlap.ts`<br>`packages/layout-element/src/engine/types.ts` | `TextWrapInput` 및 `ImageEngineRef`에 선택적 `cornerRadii` / `contentCornerRadii` 추가; `'frame'` 모드에서 둥근 사각형 현(chord) 폭만큼만 오버랩 차단; `'contour'` 픽셀 스캔에서 둥근 모서리 클리핑 영역 밖 픽셀 제외; `overlayHashKey`에 오버레이 프레임의 `borderRadius` 반영 |
| **텍스트 엔진** | `packages/layout-element/src/engine/text-frame-engine.ts` | `_createLineWithParts`에서 부모 프레임의 `borderRadius` + `padding` 기하를 바탕으로 현재 줄의 `[yInkTop, yInkBottom]` 구간에 대한 좌/우 코너 인셋 산출 후 `freeRegions` 축소; `_layoutTextIntoColumns`에서 `verticalAlign !== 'top'`일 때 부모 코너 반경이 있으면 2차 패스 실행; `_computeLayoutInputHash`에 코너 반경 해시 반영 |
| **텍스트 캐시 해시** | `packages/layout-element/src/engine/paragraph-hash.ts` | `PrefixHashParams` 및 `computePrefixHashKey`에 선택적 `cornerRadiusKey?: string` 추가 (반경 변경 시 프리픽스 라인 캐시 무효화) |
| **프레임 웹 컴포넌트** | `packages/layout-element/src/components/layout/frame.element.ts` | `borderRadius` 프로퍼티 getter/setter, `:host`의 `border-radius` 스타일 적용, `_renderBorder()`에서 `borderRadius > 0`일 때 `.rounded-border-overlay` 렌더링 (리사이즈 핸들 `-4px` 및 스레드 포트 `-5px`가 잘리지 않도록 `:host`는 `overflow: visible` 유지), 값 변경 시 내부/교차 텍스트 프레임 재조판 및 스레드 리플로우 트리거 |
| **이미지 웹 컴포넌트** | `packages/layout-element/src/components/layout/image.element.ts` | 부모 프레임의 `contentCornerRadii`를 읽어 `:host`에 `border-radius` 및 `overflow: hidden` 적용 |
| **PDF 경로 헬퍼 (신규)** | `packages/imaging/src/pdf/rounded-rect-path.ts` | `pdf-lib` `PDFOperator` 기반 둥근 사각형 Cubic Bézier($\kappa \approx 0.5522847498$) 경로 생성 헬퍼 |
| **PDF 배경 렌더링** | `packages/imaging/src/pdf/draw-background.ts` | `DrawBackgroundConfig.borderRadius?: ResolvedCornerRadii` 지원 (비회전·회전·투명도 포함) |
| **PDF 테두리 렌더링** | `packages/imaging/src/pdf/draw-border.ts` | `DrawBorderConfig.borderRadius?: ResolvedCornerRadii` 지원 (균일 두께 스트로크 및 비균일 두께 처리, `solid`/`dashed`/`dotted`, 회전 포함) |
| **PDF 이미지 클리핑** | `apps/pdf-gen/src/lib/overlay-image.ts` | `OverlayImageConfig.clipBorderRadius?: ResolvedCornerRadii` 추가, `pushGraphicsState` → 둥근 사각형 클리핑 패스 → `clip()` → `endPath()` → `drawPage` → `popGraphicsState` 적용 |
| **PDF 렌더 파이프라인** | `apps/pdf-gen/src/document-pdf/render-pdf.ts` | `FrameData.borderRadius`를 `resolveEffectiveCornerRadii`로 해석해 `drawBackground`/`drawBorder`에 전달하고, `ImageData` 항목의 `postItem.clipBorderRadius`를 `overlayImageOnPdf`에 전달 |
| **DTO & 에이전트 스키마** | `packages/dto/src/agent/layout-op.schema.ts` | `BorderRadiusSchema` 정의, `FrameSetPropsOpSchema` 및 `FrameCreateOpSchema`에 `borderRadius` 추가 |
| **에이전트 도구 카탈로그** | `packages/dto/src/agent/tool-catalog.ts` | `layout.frame.setProps` 설명에 `borderRadius` 명시 |
| **에디터 커맨드** | `packages/layout-editor/src/lib/editor-commands.ts` | `frame.setProps` 실행 및 `inverseOps`(Undo) 기록에 `borderRadius` 추가 |
| **편집기 UI** | `packages/layout-editor/src/components/dialog/frame-style-dialog.tsx`<br>`packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx`<br>`packages/layout-editor/src/components/util/layout-editor-utils.ts` | `FrameStyle`에 `borderRadius` 통합, 다이얼로그 내 일괄/4모서리 개별 편집 UI, 리본 테두리 그룹 내 모서리 둥글기 빠른 입력 UI |

---

## 3. 수학적 기하 모델 및 알고리즘 명세

### 3.1 유효 모서리 반경 클램핑 (CSS Backgrounds & Borders Level 3 호환)
프레임의 외곽 폭이 $W\text{ (mm)}$, 높이가 $H\text{ (mm)}$이고 입력된 4모서리 반경이 $(r_{\text{tl}}, r_{\text{tr}}, r_{\text{br}}, r_{\text{bl}})$일 때, 인접한 두 모서리의 반경 합이 변의 길이($W$ 또는 $H$)를 초과하면 모든 반경을 동일한 비율 $f$로 축소하여 원호가 서로 겹치지 않게 한다:

$$f = \min\left(1,\; \frac{W}{r_{\text{tl}} + r_{\text{tr}}},\; \frac{W}{r_{\text{bl}} + r_{\text{br}}},\; \frac{H}{r_{\text{tl}} + r_{\text{bl}}},\; \frac{H}{r_{\text{tr}} + r_{\text{br}}}\right)$$

(분모가 $0$인 항은 제외하며, $W \le 0$ 또는 $H \le 0$이면 모든 유효 반경은 $0$).
유효 외곽 반경은 다음과 같다:

$$(R_{\text{tl}}, R_{\text{tr}}, R_{\text{br}}, R_{\text{bl}}) = (f \cdot r_{\text{tl}},\; f \cdot r_{\text{tr}},\; f \cdot r_{\text{br}},\; f \cdot r_{\text{bl}})$$

### 3.2 패딩(`padding`)과 결합된 내측 모서리 기하 (Euclidean Parallel Offset Curve)
프레임 외곽 박스 $[0, W] \times [0, H]$에 안쪽 여백 $(P_T, P_R, P_B, P_L)$이 설정되어 있을 때, 콘텐츠 박스(`contentAbsRect`)는 프레임 로컬 좌표계에서 $[P_L, W - P_R] \times [P_T, H - P_B]$ 영역을 차지한다.

각 모서리 $k \in \{\text{tl}, \text{tr}, \text{br}, \text{bl}\}$에 대해 외곽 원호의 중심과 내측 유효 반경을 다음과 같이 정의한다:

1. **좌상단 (`tl`)**:
   - 외곽 원호의 중심은 $(x_c, y_c) = (R_{\text{tl}}, R_{\text{tl}})$이고 반경은 $R_{\text{tl}}$이다 ($0 \le x < R_{\text{tl}},\; 0 \le y < R_{\text{tl}}$).
   - 외곽 원호로부터 최소 유클리드 거리 $p_{\text{tl}} = \min(P_L, P_T)$만큼의 여백을 유지하는 동심 내측 원호의 반경은 다음과 같다:
     $$R_{\text{in,tl}} = \max\left(0,\; R_{\text{tl}} - \min(P_L, P_T)\right)$$
   - 프레임 로컬 세로 좌표 $y \in [0, R_{\text{tl}})$에서 텍스트/콘텐츠가 배치될 수 있는 최소 가로 좌표 $x_{\min,\text{tl}}(y)$는:
     $$\Delta y_{\text{tl}} = R_{\text{tl}} - y$$
     $$x_{\min,\text{tl}}(y) = \begin{cases} P_L & \text{if } R_{\text{in,tl}} \le 0 \text{ or } \Delta y_{\text{tl}} \le 0 \\ \max(P_L,\; R_{\text{tl}}) & \text{if } \Delta y_{\text{tl}} \ge R_{\text{in,tl}} \\ \max\left(P_L,\; R_{\text{tl}} - \sqrt{R_{\text{in,tl}}^2 - \Delta y_{\text{tl}}^2}\right) & \text{if } 0 < \Delta y_{\text{tl}} < R_{\text{in,tl}} \end{cases}$$

2. **우상단 (`tr`)**:
   - 외곽 원호의 중심은 $(W - R_{\text{tr}}, R_{\text{tr}})$, 내측 반경은 $R_{\text{in,tr}} = \max(0, R_{\text{tr}} - \min(P_R, P_T))$.
   - $\Delta y_{\text{tr}} = R_{\text{tr}} - y$에 대해 최대 가로 좌표 $x_{\max,\text{tr}}(y)$는:
     $$x_{\max,\text{tr}}(y) = \begin{cases} W - P_R & \text{if } R_{\text{in,tr}} \le 0 \text{ or } \Delta y_{\text{tr}} \le 0 \\ \min(W - P_R,\; W - R_{\text{tr}}) & \text{if } \Delta y_{\text{tr}} \ge R_{\text{in,tr}} \\ \min\left(W - P_R,\; (W - R_{\text{tr}}) + \sqrt{R_{\text{in,tr}}^2 - \Delta y_{\text{tr}}^2}\right) & \text{if } 0 < \Delta y_{\text{tr}} < R_{\text{in,tr}} \end{cases}$$

3. **좌하단 (`bl`)**:
   - 외곽 원호의 중심은 $(R_{\text{bl}}, H - R_{\text{bl}})$, 내측 반경은 $R_{\text{in,bl}} = \max(0, R_{\text{bl}} - \min(P_L, P_B))$.
   - $\Delta y_{\text{bl}} = y - (H - R_{\text{bl}})$에 대해 최소 가로 좌표 $x_{\min,\text{bl}}(y)$는:
     $$x_{\min,\text{bl}}(y) = \begin{cases} P_L & \text{if } R_{\text{in,bl}} \le 0 \text{ or } \Delta y_{\text{bl}} \le 0 \\ \max(P_L,\; R_{\text{bl}}) & \text{if } \Delta y_{\text{bl}} \ge R_{\text{in,bl}} \\ \max\left(P_L,\; R_{\text{bl}} - \sqrt{R_{\text{in,bl}}^2 - \Delta y_{\text{bl}}^2}\right) & \text{if } 0 < \Delta y_{\text{bl}} < R_{\text{in,bl}} \end{cases}$$

4. **우하단 (`br`)**:
   - 외곽 원호의 중심은 $(W - R_{\text{br}}, H - R_{\text{br}})$, 내측 반경은 $R_{\text{in,br}} = \max(0, R_{\text{br}} - \min(P_R, P_B))$.
   - $\Delta y_{\text{br}} = y - (H - R_{\text{br}})$에 대해 최대 가로 좌표 $x_{\max,\text{br}}(y)$는:
     $$x_{\max,\text{br}}(y) = \begin{cases} W - P_R & \text{if } R_{\text{in,br}} \le 0 \text{ or } \Delta y_{\text{br}} \le 0 \\ \min(W - P_R,\; W - R_{\text{br}}) & \text{if } \Delta y_{\text{br}} \ge R_{\text{in,br}} \\ \min\left(W - P_R,\; (W - R_{\text{br}}) + \sqrt{R_{\text{in,br}}^2 - \Delta y_{\text{br}}^2}\right) & \text{if } 0 < \Delta y_{\text{br}} < R_{\text{in,br}} \end{cases}$$

> [!NOTE]
> **기하학적 성질 검증**:
> - **대칭 패딩 ($P_L = P_T = P < R_{\text{tl}}$)**: 내측 원호 $R_{\text{in}} = R_{\text{tl}} - P$ 위의 모든 점은 외곽 원호와 정확히 거리 $P$를 유지한다.
> - **패딩이 반경 이상인 경우 ($P_L \ge R_{\text{tl}}$ 또는 $P_T \ge R_{\text{tl}}$)**: 콘텐츠 영역 $[P_L, W-P_R] \times [P_T, H-P_B]$가 이미 코너 사분면 바깥에 위치하거나 중심을 지나므로 추가 코너 인셋은 자동으로 `0`이 된다.
> - **비대칭 패딩 ($P_T = 5\text{mm}, P_L = 0\text{mm}, R_{\text{tl}} = 10\text{mm}$)**: 첫 줄이 이미 $y = 5\text{mm}$에서 시작하고 좌측 패딩이 $0$이므로 $y = 5\text{mm}$에서의 외곽 원호 현(chord) 위치인 $x = 10 - \sqrt{10^2 - 5^2} \approx 1.34\text{mm}$만큼만 정확히 들여쓰기된다.

### 3.3 텍스트 줄(Line) 세로 잉크 밴드 $[y_{\text{inkTop}}, y_{\text{inkBottom}}]$와 다단(Multi-Column) 매핑
`TextFrameEngine`에서 한 줄의 텍스트는 텍스트 프레임 로컬 $Y$ 오프셋 `lineRelTopMm = alignOffsetMm + cumulativeTopMm + spaceBeforeMm`에 배치된다.
- `TextFrameEngine`은 줄 간격(`lineHeight`) 중 실제 글자 잉크가 차지하는 높이를 `pendingMaxFontSizeMm`(기본 `this.fontSize`)으로 계산하며, 마지막 줄의 바닥 판정(`effectiveColumnHeight = parentHeight + (lineHeight - fontSize)`) 역시 글자 잉크 바닥을 기준으로 동작한다.
- 따라서 한 줄의 글자 박스가 둥근 모서리 밖으로 삐져나가지 않도록 보장하는 프레임 로컬 세로 잉크 밴드는 다음과 같다:
  $$y_{\text{inkTop}} = P_T + \text{lineRelTopMm}, \quad y_{\text{inkBottom}} = y_{\text{inkTop}} + \text{glyphHeightMm}$$
  (여기서 $\text{glyphHeightMm} = \min(\text{lineHeightMm},\; \max(\text{fontSizeMm}, \text{pendingMaxFontSizeMm}))$).
- 상단 모서리(`tl`, `tr`)에서는 $y$가 작을수록 가용 폭이 좁아지므로 밴드 상단 $y = y_{\text{inkTop}}$에서 평가하고, 하단 모서리(`bl`, `br`)에서는 $y$가 클수록 가용 폭이 좁아지므로 밴드 하단 $y = y_{\text{inkBottom}}$에서 평가한다:
  - 프레임 전체 기준 유효 가로 구간 $[x_{\text{frameMin}}, x_{\text{frameMax}}]$:
    $$x_{\text{frameMin}} = \max\left(P_L,\; x_{\min,\text{tl}}(y_{\text{inkTop}}),\; x_{\min,\text{bl}}(y_{\text{inkBottom}})\right)$$
    $$x_{\text{frameMax}} = \min\left(W - P_R,\; x_{\max,\text{tr}}(y_{\text{inkTop}}),\; x_{\max,\text{br}}(y_{\text{inkBottom}})\right)$$
- **다단(Multi-Column) 컬럼 로컬 좌표 변환**:
  - `columnIndex`번째 단(column)의 프레임 로컬 가로 범위는:
    $$x_{\text{colLeft}} = P_L + \text{columnLeftOffset}(\text{columnIndex}), \quad x_{\text{colRight}} = x_{\text{colLeft}} + \text{lineWidthMm}$$
  - 해당 단 내부에서의 좌/우 코너 인셋(`mm`)은:
    $$\text{cornerLeftInsetMm} = \text{clamp}\left(x_{\text{frameMin}} - x_{\text{colLeft}},\; 0,\; \text{lineWidthMm}\right)$$
    $$\text{cornerRightInsetMm} = \text{clamp}\left(x_{\text{colRight}} - x_{\text{frameMax}},\; 0,\; \text{lineWidthMm}\right)$$
  - 만약 반경이 매우 커서(예: 원형 프레임의 최상단 줄) 가용 폭 `lineWidthMm - cornerLeftInsetMm - cornerRightInsetMm`이 최소 글자 폭(`minCharWidthMm`)보다 작으면, `_createLineWithParts`의 `usableRegions`가 빈 배열(`[]`)이 되어 `cover: true`를 반환한다.
  - `TextFrameEngine._layoutColumnsPass`는 이미 `result.cover === true`일 때 빈 줄을 추가하고 `cumulativeTopMm`을 다음 줄로 전진시켜 재시도하는 루프를 갖추고 있으므로, **원형이나 캡슐형 프레임에서도 상단 좁은 영역을 자동으로 건너뛰고 폭이 충분한 첫 줄부터 텍스트가 자연스럽게 조판**된다.

---

## 4. 패키지별 상세 구현 명세

### 4.1 Phase 1: `@publix/layout-element` 타입 및 기하 모듈

#### 4.1.1 `packages/layout-element/src/types/layout/frame.type.ts`
`FrameData` 인터페이스 상단에 `FrameBorderRadius`, `ResolvedCornerRadii` 타입을 추가하고 `FrameData`에 `borderRadius?: FrameBorderRadius;`를 추가한다.

```ts
/**
 * 프레임 모서리 둥글기 (단위: mm).
 * - 단일 숫자: 네 모서리에 동일한 반경 적용
 * - 객체: 각 모서리(tl: 좌상, tr: 우상, br: 우하, bl: 좌하)에 개별 반경 적용
 */
export type FrameBorderRadius =
  | number
  | {
      tl?: number;
      tr?: number;
      br?: number;
      bl?: number;
    };

/** 네 모서리가 모두 숫자로 해석된 모서리 반경 (단위: mm) */
export type ResolvedCornerRadii = {
  tl: number;
  tr: number;
  br: number;
  bl: number;
};
```

`FrameData` 내부 (`borderColor?: string;` 아래):
```ts
  /**
   * 프레임 모서리 둥글기 (단위: mm, 기본값: undefined = 직각).
   * 0 또는 모든 모서리가 0인 경우 직렬화에서 생략된다 (omit-when-zero).
   */
  borderRadius?: FrameBorderRadius;
```

`packages/layout-element/src/types/layout/index.ts` 및 `packages/layout-element/src/types/index.ts`에서 `FrameBorderRadius`, `ResolvedCornerRadii`가 외부로 re-export되는지 확인한다 (`export * from './frame.type'` 구조이므로 자동 노출됨).

#### 4.1.2 `packages/layout-element/src/types/print/post-data.type.ts`
`PrintPostData` 타입에 부모 프레임의 콘텐츠 클리핑 반경을 전달하기 위한 선택적 필드 `clipBorderRadius`를 추가한다:

```ts
import type { ResolvedCornerRadii } from '../layout/frame.type';

export type PrintPostData<T = PrintComponentData> = {
  type: LayoutType;
  rect: Rect;
  data: T;
  rotation?: number;
  /** 회전 중심점 (페이지 절대 좌표, mm). rotation이 있을 때만 유효 */
  rotationCenter?: { x: number; y: number };
  /**
   * 부모 프레임의 둥근 모서리에 의한 콘텐츠 클리핑 반경 (단위: mm).
   * 이미지 등 자식 요소를 PDF에 출력할 때 둥근 사각형 클리핑 마스크로 사용된다.
   * 모든 모서리가 0이면 생략된다 (omit-when-zero).
   */
  clipBorderRadius?: ResolvedCornerRadii;
};
```

#### 4.1.3 신규 파일: `packages/layout-element/src/engine/corner-radius.ts`
모든 모서리 둥글기 정규화 및 기하 연산을 담당하는 순수 함수 모듈을 작성한다.

```ts
import type { FrameBorderRadius, ResolvedCornerRadii } from '../types/layout/frame.type';

export const ZERO_CORNER_RADII: ResolvedCornerRadii = Object.freeze({
  tl: 0,
  tr: 0,
  br: 0,
  bl: 0,
});

const sanitizeCornerValue = (v: number | undefined): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * 1000) / 1000;
};

/**
 * 입력된 FrameBorderRadius를 4모서리 숫자 객체로 풀어서 반환한다 (클램핑 전 원시 값).
 */
export const unpackBorderRadius = (
  borderRadius: FrameBorderRadius | undefined,
): ResolvedCornerRadii => {
  if (borderRadius === undefined) return ZERO_CORNER_RADII;
  if (typeof borderRadius === 'number') {
    const r = sanitizeCornerValue(borderRadius);
    if (r === 0) return ZERO_CORNER_RADII;
    return { tl: r, tr: r, br: r, bl: r };
  }
  const tl = sanitizeCornerValue(borderRadius.tl);
  const tr = sanitizeCornerValue(borderRadius.tr);
  const br = sanitizeCornerValue(borderRadius.br);
  const bl = sanitizeCornerValue(borderRadius.bl);
  if (tl === 0 && tr === 0 && br === 0 && bl === 0) return ZERO_CORNER_RADII;
  return { tl, tr, br, bl };
};

/**
 * 직렬화 바이트 동일성(omit-when-zero)을 보장하도록 FrameBorderRadius를 정규화한다.
 * - 4모서리가 모두 0이면 undefined 반환
 * - 4모서리가 모두 동일한 양수이면 단일 number 반환
 * - 그 외에는 0보다 큰 모서리 키만 가진 객체 반환
 */
export const normalizeBorderRadius = (
  borderRadius: FrameBorderRadius | undefined,
): FrameBorderRadius | undefined => {
  const { tl, tr, br, bl } = unpackBorderRadius(borderRadius);
  if (tl === 0 && tr === 0 && br === 0 && bl === 0) return undefined;
  if (tl === tr && tr === br && br === bl) return tl;
  return {
    ...(tl > 0 && { tl }),
    ...(tr > 0 && { tr }),
    ...(br > 0 && { br }),
    ...(bl > 0 && { bl }),
  };
};

/**
 * ResolvedCornerRadii에 0보다 큰 반경이 하나라도 있는지 확인한다.
 */
export const hasNonZeroCornerRadius = (radii: ResolvedCornerRadii | undefined): boolean => {
  if (!radii) return false;
  return radii.tl > 0 || radii.tr > 0 || radii.br > 0 || radii.bl > 0;
};

/**
 * CSS Backgrounds & Borders Level 3 규격에 따라 프레임 크기(widthMm, heightMm)에 맞게
 * 인접 코너 반경의 합이 변의 길이를 넘지 않도록 비례 축소된 유효 반경을 반환한다.
 */
export const resolveEffectiveCornerRadii = (
  borderRadius: FrameBorderRadius | undefined,
  widthMm: number,
  heightMm: number,
): ResolvedCornerRadii => {
  const raw = unpackBorderRadius(borderRadius);
  if (!hasNonZeroCornerRadius(raw)) return ZERO_CORNER_RADII;
  if (!(widthMm > 0) || !(heightMm > 0)) return ZERO_CORNER_RADII;

  let f = 1;
  const topSum = raw.tl + raw.tr;
  if (topSum > widthMm) f = Math.min(f, widthMm / topSum);

  const bottomSum = raw.bl + raw.br;
  if (bottomSum > widthMm) f = Math.min(f, widthMm / bottomSum);

  const leftSum = raw.tl + raw.bl;
  if (leftSum > heightMm) f = Math.min(f, heightMm / leftSum);

  const rightSum = raw.tr + raw.br;
  if (rightSum > heightMm) f = Math.min(f, heightMm / rightSum);

  if (f >= 1) return raw;
  return {
    tl: Math.round(raw.tl * f * 1000) / 1000,
    tr: Math.round(raw.tr * f * 1000) / 1000,
    br: Math.round(raw.br * f * 1000) / 1000,
    bl: Math.round(raw.bl * f * 1000) / 1000,
  };
};

export type FramePaddingMm = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

/**
 * 프레임의 유효 외곽 반경과 안쪽 여백(padding)으로부터
 * 콘텐츠 영역(contentAbsRect)에 적용될 동심 내측 모서리 반경을 계산한다.
 */
export const resolveContentCornerRadii = (
  effectiveOuterRadii: ResolvedCornerRadii,
  padding: FramePaddingMm,
): ResolvedCornerRadii => {
  if (!hasNonZeroCornerRadius(effectiveOuterRadii)) return ZERO_CORNER_RADII;
  const pTop = Math.max(0, padding.top || 0);
  const pRight = Math.max(0, padding.right || 0);
  const pBottom = Math.max(0, padding.bottom || 0);
  const pLeft = Math.max(0, padding.left || 0);

  const tl = Math.max(0, effectiveOuterRadii.tl - Math.min(pLeft, pTop));
  const tr = Math.max(0, effectiveOuterRadii.tr - Math.min(pRight, pTop));
  const br = Math.max(0, effectiveOuterRadii.br - Math.min(pRight, pBottom));
  const bl = Math.max(0, effectiveOuterRadii.bl - Math.min(pLeft, pBottom));

  if (tl === 0 && tr === 0 && br === 0 && bl === 0) return ZERO_CORNER_RADII;
  return { tl, tr, br, bl };
};

/**
 * 프레임 반전(flipLayout) 시 모서리 반경을 대칭 이동하여 정규화된 값으로 반환한다.
 */
export const flipBorderRadius = (
  borderRadius: FrameBorderRadius | undefined,
  axis: 'horizontal' | 'vertical' | 'both',
): FrameBorderRadius | undefined => {
  const raw = unpackBorderRadius(borderRadius);
  if (!hasNonZeroCornerRadius(raw)) return undefined;

  let { tl, tr, br, bl } = raw;
  if (axis === 'horizontal' || axis === 'both') {
    [tl, tr] = [tr, tl];
    [bl, br] = [br, bl];
  }
  if (axis === 'vertical' || axis === 'both') {
    [tl, bl] = [bl, tl];
    [tr, br] = [br, tr];
  }
  return normalizeBorderRadius({ tl, tr, br, bl });
};

/**
 * CSS border-radius 문자열 생성 ("tlMm trMm brMm blMm" 또는 전부 0이면 "").
 */
export const toCssBorderRadiusMm = (radii: ResolvedCornerRadii): string => {
  if (!hasNonZeroCornerRadius(radii)) return '';
  return `${radii.tl}mm ${radii.tr}mm ${radii.br}mm ${radii.bl}mm`;
};

/**
 * 캐시 해시 키 생성용 문자열 (전부 0이면 빈 문자열 반환).
 */
export const toCornerRadiusHashKey = (radii: ResolvedCornerRadii | undefined): string => {
  if (!radii || !hasNonZeroCornerRadius(radii)) return '';
  return `${radii.tl},${radii.tr},${radii.br},${radii.bl}`;
};

export type CornerLineInsetParams = {
  /** 프레임 외곽 폭 (mm) */
  frameWidthMm: number;
  /** 프레임 외곽 높이 (mm) */
  frameHeightMm: number;
  /** 클램핑된 프레임 외곽 모서리 반경 (mm) */
  effectiveRadii: ResolvedCornerRadii;
  /** 프레임 안쪽 여백 (mm) */
  padding: FramePaddingMm;
  /** 텍스트 프레임(콘텐츠 영역) 로컬 기준 현재 단(column)의 시작 X 오프셋 (mm) */
  columnLeftOffsetMm: number;
  /** 현재 단(column)의 폭 (mm) */
  columnWidthMm: number;
  /** 텍스트 프레임(콘텐츠 영역) 로컬 기준 현재 줄의 상단 Y 오프셋 (mm) */
  lineRelTopMm: number;
  /** 현재 줄의 글자 잉크 높이 (mm, 일반적으로 min(lineHeightMm, maxFontSizeMm)) */
  glyphHeightMm: number;
};

export type CornerLineInsetsMm = {
  /** 해당 단(column)의 왼쪽 끝에서 둥근 모서리에 의해 가려지는 폭 (mm) */
  leftInsetMm: number;
  /** 해당 단(column)의 오른쪽 끝에서 둥근 모서리에 의해 가려지는 폭 (mm) */
  rightInsetMm: number;
};

/**
 * 텍스트 줄의 세로 잉크 밴드 [yInkTop, yInkBottom]이 프레임의 4모서리 원호와 교차할 때,
 * 현재 단(column) 내부에서 들여쓰기해야 하는 좌/우 인셋(mm)을 계산한다.
 */
export const computeCornerLineInsetsMm = (
  params: CornerLineInsetParams,
): CornerLineInsetsMm => {
  const {
    frameWidthMm: W,
    frameHeightMm: H,
    effectiveRadii: R,
    padding,
    columnLeftOffsetMm,
    columnWidthMm,
    lineRelTopMm,
    glyphHeightMm,
  } = params;

  if (!hasNonZeroCornerRadius(R) || !(W > 0) || !(H > 0) || !(columnWidthMm > 0)) {
    return { leftInsetMm: 0, rightInsetMm: 0 };
  }

  const pTop = Math.max(0, padding.top || 0);
  const pRight = Math.max(0, padding.right || 0);
  const pBottom = Math.max(0, padding.bottom || 0);
  const pLeft = Math.max(0, padding.left || 0);

  // 프레임 로컬 세로 잉크 밴드 [yInkTop, yInkBottom]
  const yInkTop = Math.max(pTop, pTop + lineRelTopMm);
  const yInkBottom = Math.min(H - pBottom, yInkTop + Math.max(0, glyphHeightMm));

  let xFrameMin = pLeft;
  let xFrameMax = W - pRight;

  // 1. 좌상단 (tl): 상단 모서리는 y가 작을수록(yInkTop) 원호가 가장 많이 안쪽으로 들어온다.
  if (R.tl > 0 && yInkTop < R.tl) {
    const rInTl = Math.max(0, R.tl - Math.min(pLeft, pTop));
    if (rInTl > 0) {
      const dy = R.tl - yInkTop;
      const xTl = dy >= rInTl ? R.tl : R.tl - Math.sqrt(rInTl * rInTl - dy * dy);
      if (xTl > xFrameMin) xFrameMin = xTl;
    }
  }

  // 2. 우상단 (tr): yInkTop에서 평가
  if (R.tr > 0 && yInkTop < R.tr) {
    const rInTr = Math.max(0, R.tr - Math.min(pRight, pTop));
    if (rInTr > 0) {
      const dy = R.tr - yInkTop;
      const xTr =
        dy >= rInTr ? W - R.tr : W - R.tr + Math.sqrt(rInTr * rInTr - dy * dy);
      if (xTr < xFrameMax) xFrameMax = xTr;
    }
  }

  // 3. 좌하단 (bl): 하단 모서리는 y가 클수록(yInkBottom) 원호가 가장 많이 안쪽으로 들어온다.
  if (R.bl > 0 && yInkBottom > H - R.bl) {
    const rInBl = Math.max(0, R.bl - Math.min(pLeft, pBottom));
    if (rInBl > 0) {
      const dy = yInkBottom - (H - R.bl);
      const xBl = dy >= rInBl ? R.bl : R.bl - Math.sqrt(rInBl * rInBl - dy * dy);
      if (xBl > xFrameMin) xFrameMin = xBl;
    }
  }

  // 4. 우하단 (br): yInkBottom에서 평가
  if (R.br > 0 && yInkBottom > H - R.br) {
    const rInBr = Math.max(0, R.br - Math.min(pRight, pBottom));
    if (rInBr > 0) {
      const dy = yInkBottom - (H - R.br);
      const xBr =
        dy >= rInBr ? W - R.br : W - R.br + Math.sqrt(rInBr * rInBr - dy * dy);
      if (xBr < xFrameMax) xFrameMax = xBr;
    }
  }

  // 현재 단(column)의 프레임 로컬 가로 범위 [xColLeft, xColRight]로 투영
  const xColLeft = pLeft + columnLeftOffsetMm;
  const xColRight = xColLeft + columnWidthMm;

  const leftInsetMm = Math.min(
    columnWidthMm,
    Math.max(0, xFrameMin - xColLeft),
  );
  const rightInsetMm = Math.min(
    columnWidthMm,
    Math.max(0, xColRight - xFrameMax),
  );

  return { leftInsetMm, rightInsetMm };
};

export type RoundedRectOverlayBandParams = {
  /** 오버레이 프레임의 외곽 사각형 (절대 좌표 mm) */
  rect: { left: number; top: number; right: number; bottom: number };
  /** 클램핑된 오버레이 프레임의 유효 외곽 반경 (mm) */
  radii: ResolvedCornerRadii;
  /** 오버랩 간격 (textWrapOffset, mm) — 외곽 둥근 사각형을 바깥쪽으로 확장 */
  pad?: { top: number; right: number; bottom: number; left: number };
  /** 텍스트 라인의 세로 밴드 [bandTop, bandBottom] (절대 좌표 mm) */
  bandTop: number;
  bandBottom: number;
};

/**
 * 외부 텍스트 오버랩 회피('frame' 모드 및 비이미지 프레임)용:
 * 둥근 사각형(오버랩 여백 pad 포함)과 텍스트 줄의 세로 밴드 [bandTop, bandBottom]이
 * 교차하는 수평 차단 구간 [minX, maxX] (절대 좌표 mm)를 계산한다.
 *
 * - 텍스트 줄이 둥근 모서리의 잘려나간 빈 공간만 지나는 경우 null을 반환한다.
 * - 세로 밴드 [bandTop, bandBottom]가 둥근 사각형의 직선 몸통 구간
 *   [topCornerBottom, bottomCornerTop]과 조금이라도 겹치면 전체 폭 [expLeft, expRight]를 반환한다.
 * - 상단 코너 영역에만 걸치면 y = min(bandBottom, topCornerBottom)에서의 현(chord) 폭을,
 *   하단 코너 영역에만 걸치면 y = max(bandTop, bottomCornerTop)에서의 현 폭을 반환한다.
 */
export const computeRoundedRectOverlaySpanMm = (
  params: RoundedRectOverlayBandParams,
): { minX: number; maxX: number } | null => {
  const { rect, radii, pad, bandTop, bandBottom } = params;
  const pTop = Math.max(0, pad?.top ?? 0);
  const pRight = Math.max(0, pad?.right ?? 0);
  const pBottom = Math.max(0, pad?.bottom ?? 0);
  const pLeft = Math.max(0, pad?.left ?? 0);

  const expLeft = rect.left - pLeft;
  const expRight = rect.right + pRight;
  const expTop = rect.top - pTop;
  const expBottom = rect.bottom + pBottom;

  if (bandBottom <= expTop || bandTop >= expBottom || expRight <= expLeft) {
    return null;
  }

  if (!hasNonZeroCornerRadius(radii)) {
    return { minX: expLeft, maxX: expRight };
  }

  // 외곽 확장된 각 코너의 타원 반경 (가로 rx = r + padX, 세로 ry = r + padY)
  const tlRx = radii.tl > 0 ? radii.tl + pLeft : 0;
  const tlRy = radii.tl > 0 ? radii.tl + pTop : 0;
  const trRx = radii.tr > 0 ? radii.tr + pRight : 0;
  const trRy = radii.tr > 0 ? radii.tr + pTop : 0;
  const blRx = radii.bl > 0 ? radii.bl + pLeft : 0;
  const blRy = radii.bl > 0 ? radii.bl + pBottom : 0;
  const brRx = radii.br > 0 ? radii.br + pRight : 0;
  const brRy = radii.br > 0 ? radii.br + pBottom : 0;

  // 좌측 경계 minX 계산 (밴드 내에서 가장 왼쪽으로 많이 튀어나온 점 = 가장 넓은 차단 폭)
  let minX = expLeft;
  const leftStraightTop = expTop + tlRy;
  const leftStraightBottom = expBottom - blRy;
  if (bandBottom <= leftStraightTop && tlRx > 0 && tlRy > 0) {
    // 밴드가 좌상단 코너 영역 [expTop, leftStraightTop] 안에만 존재: y = bandBottom에서 가장 넓음
    const y = Math.max(expTop, bandBottom);
    const dy = (leftStraightTop - y) / tlRy;
    minX = expLeft + tlRx * (1 - Math.sqrt(Math.max(0, 1 - dy * dy)));
  } else if (bandTop >= leftStraightBottom && blRx > 0 && blRy > 0) {
    // 밴드가 좌하단 코너 영역 [leftStraightBottom, expBottom] 안에만 존재: y = bandTop에서 가장 넓음
    const y = Math.min(expBottom, bandTop);
    const dy = (y - leftStraightBottom) / blRy;
    minX = expLeft + blRx * (1 - Math.sqrt(Math.max(0, 1 - dy * dy)));
  }

  // 우측 경계 maxX 계산 (밴드 내에서 가장 오른쪽으로 많이 튀어나온 점)
  let maxX = expRight;
  const rightStraightTop = expTop + trRy;
  const rightStraightBottom = expBottom - brRy;
  if (bandBottom <= rightStraightTop && trRx > 0 && trRy > 0) {
    const y = Math.max(expTop, bandBottom);
    const dy = (rightStraightTop - y) / trRy;
    maxX = expRight - trRx * (1 - Math.sqrt(Math.max(0, 1 - dy * dy)));
  } else if (bandTop >= rightStraightBottom && brRx > 0 && brRy > 0) {
    const y = Math.min(expBottom, bandTop);
    const dy = (y - rightStraightBottom) / brRy;
    maxX = expRight - brRx * (1 - Math.sqrt(Math.max(0, 1 - dy * dy)));
  }

  if (maxX <= minX) return null;
  return { minX, maxX };
};

/**
 * 이미지 'contour' 픽셀 오버랩 판정용:
 * 점 (x, y) (절대 좌표 mm)가 둥근 사각형 영역(contentAbsRect + contentCornerRadii) 내부에 있는지 판정한다.
 * 프레임의 둥근 모서리에 의해 잘려나간 코너 바깥의 픽셀을 오버랩 판정에서 제외할 때 사용한다.
 */
export const isPointInsideRoundedRectMm = (
  x: number,
  y: number,
  rect: { left: number; top: number; right: number; bottom: number },
  radii: ResolvedCornerRadii | undefined,
): boolean => {
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
    return false;
  }
  if (!radii || !hasNonZeroCornerRadius(radii)) return true;

  // 좌상단 (tl)
  if (radii.tl > 0 && x < rect.left + radii.tl && y < rect.top + radii.tl) {
    const dx = rect.left + radii.tl - x;
    const dy = rect.top + radii.tl - y;
    if (dx * dx + dy * dy > radii.tl * radii.tl) return false;
  }
  // 우상단 (tr)
  if (radii.tr > 0 && x > rect.right - radii.tr && y < rect.top + radii.tr) {
    const dx = x - (rect.right - radii.tr);
    const dy = rect.top + radii.tr - y;
    if (dx * dx + dy * dy > radii.tr * radii.tr) return false;
  }
  // 우하단 (br)
  if (radii.br > 0 && x > rect.right - radii.br && y > rect.bottom - radii.br) {
    const dx = x - (rect.right - radii.br);
    const dy = y - (rect.bottom - radii.br);
    if (dx * dx + dy * dy > radii.br * radii.br) return false;
  }
  // 좌하단 (bl)
  if (radii.bl > 0 && x < rect.left + radii.bl && y > rect.bottom - radii.bl) {
    const dx = rect.left + radii.bl - x;
    const dy = y - (rect.bottom - radii.bl);
    if (dx * dx + dy * dy > radii.bl * radii.bl) return false;
  }
  return true;
};
```

`packages/layout-element/src/engine/index.ts`에 `export * from './corner-radius';`를 추가한다.

---

### 4.2 Phase 2: `@publix/layout-element` 엔진 계층 (`FrameEngine`, `ImageEngine`, `TextFrameEngine`)

#### 4.2.1 `packages/layout-element/src/engine/frame-engine.ts`
1. **Import 추가**:
   ```ts
   import type { FrameBorderRadius, ResolvedCornerRadii } from '../types/layout/frame.type';
   import {
     flipBorderRadius,
     hasNonZeroCornerRadius,
     normalizeBorderRadius,
     resolveContentCornerRadii,
     resolveEffectiveCornerRadii,
   } from './corner-radius';
   ```
2. **`_normalizeOptionalFields(data: FrameData)` (L285 부근)**:
   기존 `rotation`, `bleed`, `visible` 정규화 아래에 `borderRadius` 정규화를 추가한다:
   ```ts
   // borderRadius: 0 또는 모든 코너가 0이면 키를 제거하여 바이트 동일성 유지
   const normalizedRadius = normalizeBorderRadius(data.borderRadius);
   if (normalizedRadius === undefined) {
     delete data.borderRadius;
   } else {
     data.borderRadius = normalizedRadius;
   }
   ```
3. **`borderRadius`, `effectiveCornerRadii`, `contentCornerRadii` Getter / Setter 추가 (`borderColor` getter/setter L968 아래)**:
   ```ts
   public get borderRadius(): FrameBorderRadius | undefined {
     return this._data.data.borderRadius;
   }

   public set borderRadius(v: FrameBorderRadius | undefined) {
     const normalized = normalizeBorderRadius(v);
     const prev = this._data.data.borderRadius;
     if (JSON.stringify(prev) === JSON.stringify(normalized)) return;
     if (normalized === undefined) {
       delete this._data.data.borderRadius;
     } else {
       this._data.data.borderRadius = normalized;
     }
     this._generation++;
     // 내부 텍스트 프레임이 있으면 레이아웃을 재계산하도록 유도
     if (this._textFrameEngine) {
       this._textFrameEngine.layout();
     }
   }

   /** 프레임의 현재 폭·높이에 맞게 클램핑된 유효 외곽 4모서리 반경 (mm) */
   public get effectiveCornerRadii(): ResolvedCornerRadii {
     return resolveEffectiveCornerRadii(
       this._data.data.borderRadius,
       this.absWidth,
       this.absHeight,
     );
   }

   /** 프레임의 안쪽 여백(padding)이 반영된 콘텐츠 영역의 유효 내측 4모서리 반경 (mm) */
   public get contentCornerRadii(): ResolvedCornerRadii {
     return resolveContentCornerRadii(this.effectiveCornerRadii, {
       top: this.paddingTop,
       right: this.paddingRight,
       bottom: this.paddingBottom,
       left: this.paddingLeft,
     });
   }
   ```
4. **`flipLayout(axis)` (L2200 부근)**:
   좌우/상하 반전 시 프레임 자신의 `borderRadius`도 함께 대칭 스왑한다:
   ```ts
   if (this._data.data.borderRadius !== undefined) {
     const flipped = flipBorderRadius(this._data.data.borderRadius, axis);
     if (flipped === undefined) {
       delete this._data.data.borderRadius;
     } else {
       this._data.data.borderRadius = flipped;
     }
   }
   ```
5. **`printPostData` Getter (L1404–1445)**:
   자식 `ImageEngine`의 `buildPrintPostData` 호출 시 부모 프레임의 `contentCornerRadii`를 전달한다:
   ```ts
   const contentRadii = this.contentCornerRadii;
   const clipBorderRadius = hasNonZeroCornerRadius(contentRadii)
     ? contentRadii
     : undefined;

   for (const child of this._items) {
     if (child instanceof FrameEngine) {
       data.push(...child.printPostData);
     } else if (child instanceof TextFrameEngine) {
       data.push(...child.buildPrintPostData(this.contentAbsRect));
     } else if (child instanceof ImageEngine) {
       data.push(...child.buildPrintPostData(this.contentAbsRect, clipBorderRadius));
     }
   }
   ```

#### 4.2.2 `packages/layout-element/src/engine/image-engine.ts`
`buildPrintPostData` 메서드(L464–508)에 선택적 두 번째 인자 `clipBorderRadius?: ResolvedCornerRadii`를 추가하고, 값이 존재할 때만 `PrintPostData<ImageData>`에 포함시킨다 (`omit-when-zero`):

```ts
import type { ResolvedCornerRadii } from '../types/layout/frame.type';
import { hasNonZeroCornerRadius } from './corner-radius';

public buildPrintPostData(
  rect: Rect,
  clipBorderRadius?: ResolvedCornerRadii,
): PrintPostData<ImageData>[] {
  // ... 기존 rect 및 rotationEntry 계산 유지 ...
  const clipEntry =
    clipBorderRadius && hasNonZeroCornerRadius(clipBorderRadius)
      ? { clipBorderRadius }
      : {};

  return [
    {
      type: 'image',
      rect: {
        left: roundTo2(rect.left),
        top: roundTo2(rect.top),
        width: roundTo2(rect.width),
        height: roundTo2(rect.height),
      },
      data: {
        ...this._data.data,
        // ... 기존 필드 ...
      },
      ...rotationEntry,
      ...clipEntry,
    },
  ];
}
```

#### 4.2.3 `packages/layout-element/src/engine/paragraph-hash.ts`
`PrefixHashParams`(L34–59) 및 `computePrefixHashKey`(L70–120)에 부모 프레임의 모서리 둥글기 상태를 반영하는 선택적 `cornerRadiusKey?: string`을 추가한다:

```ts
export type PrefixHashParams = {
  // ... 기존 필드 ...
  /** 부모 프레임의 모서리 둥글기+패딩 해시 키 (모서리 반경이 있을 때만 비어있지 않은 문자열) */
  cornerRadiusKey?: string;
};
```

`computePrefixHashKey` 내부 (`let raw = [` 배열 뒤, `if (params.overlayFingerprints.length > 0)` 앞):
```ts
  if (params.cornerRadiusKey) {
    raw += `\x00cr:${params.cornerRadiusKey}`;
  }
```
> [!NOTE]
> `cornerRadiusKey`가 빈 문자열이거나 `undefined`일 때는 `raw`에 아무것도 추가하지 않으므로, `borderRadius`가 없는 기존 문서의 해시 값은 이전과 100% 동일하다.

#### 4.2.4 `packages/layout-element/src/engine/text-frame-engine.ts`
`TextFrameEngine`에서 부모 `FrameEngine`의 모서리 둥글기와 패딩을 읽어 각 텍스트 줄의 가용 영역(`freeRegions`)에 반영한다.

1. **부모 프레임 모서리 기하 조회 헬퍼 추가**:
   `TextFrameEngine`에는 이미 `_data.parentEngine` (`FrameEngine | undefined`) 참조가 존재한다 (`text-frame-engine.ts` L1381–1388 참조).
   다음 private 헬퍼를 `TextFrameEngine`에 추가한다:
   ```ts
   /**
    * 부모 FrameEngine의 유효 모서리 반경과 외곽 크기·패딩 정보를 반환한다.
    * 부모 프레임이 없거나 모든 모서리 반경이 0이면 null을 반환한다.
    */
   private _getParentCornerGeometry(): {
     frameWidthMm: number;
     frameHeightMm: number;
     effectiveRadii: ResolvedCornerRadii;
     padding: FramePaddingMm;
   } | null {
     const parent = this._data.parentEngine;
     if (!parent) return null;
     const effectiveRadii = parent.effectiveCornerRadii;
     if (!hasNonZeroCornerRadius(effectiveRadii)) return null;
     return {
       frameWidthMm: parent.absWidth,
       frameHeightMm: parent.absHeight,
       effectiveRadii,
       padding: {
         top: parent.paddingTop,
         right: parent.paddingRight,
         bottom: parent.paddingBottom,
         left: parent.paddingLeft,
       },
     };
   }
   ```
   > [!IMPORTANT]
   > **웹 컴포넌트(`LayoutTextFrameElement`) 경로에서의 `parentEngine` 연결 확인**:
   > `FrameEngine._buildTextFrameEngine`(`frame-engine.ts` L2275)은 `parentEngine: this`를 전달한다.
   > `LayoutTextFrameElement._layoutStructure`(`text-frame.element.ts` L207–225)에서도 `parentFrame = this.parentFrame`이 존재할 때 `parentFrame.engine`을 `parentEngine`으로 전달하고 있는지 확인하고, 누락되어 있다면 `...(parentFrame?.engine && { parentEngine: parentFrame.engine })`를 함께 전달하도록 보강한다.

2. **`_createLineWithParts`에서 모서리 현(chord) 인셋 적용 (`text-frame-engine.ts` L1511–1605)**:
   - L1547 `const freeRegions = this._computeFreeRegions(lineWidthMm, textWrapParts);` 직후, 부모 프레임의 모서리 인셋을 계산하여 `[minX, maxX]`에 합산한다:
   ```ts
   const cornerGeo = this._getParentCornerGeometry();
   const glyphHeightMm = Math.min(
     lineHeightMm,
     Math.max(this.fontSize, pendingMaxFontSizeMm),
   );
   const { leftInsetMm: cornerLeftInsetMm, rightInsetMm: cornerRightInsetMm } =
     cornerGeo
       ? computeCornerLineInsetsMm({
           frameWidthMm: cornerGeo.frameWidthMm,
           frameHeightMm: cornerGeo.frameHeightMm,
           effectiveRadii: cornerGeo.effectiveRadii,
           padding: cornerGeo.padding,
           columnLeftOffsetMm: columnLeftMm,
           columnWidthMm: lineWidthMm,
           lineRelTopMm,
           glyphHeightMm,
         })
       : { leftInsetMm: 0, rightInsetMm: 0 };

   // 단락 여백(leftIndent, rightIndent) 및 첫 줄 들여쓰기(firstLineIndent)를
   // 코너 인셋(cornerLeftInsetMm, cornerRightInsetMm)과 결합하여 가용 영역을 축소
   const totalLeftInsetMm =
     cornerLeftInsetMm + leftIndentMm + (isFirstLine ? firstLineIndentMm : 0);
   const effectiveRightBoundMm =
     lineWidthMm - cornerRightInsetMm - rightIndentMm;
   const maxX = Math.max(0, effectiveRightBoundMm);
   const minX = Math.min(Math.max(0, totalLeftInsetMm), maxX);

   let appliedFirstRegion = false;
   const indentedRegions: FreeRegion[] = [];
   for (const r of freeRegions) {
     const rStart = !appliedFirstRegion
       ? Math.max(r.start, minX)
       : Math.max(r.start, cornerLeftInsetMm + leftIndentMm);
     const rEnd = Math.min(r.end, maxX);
     appliedFirstRegion = true;
     if (rEnd > rStart) {
       indentedRegions.push({ start: rStart, end: rEnd });
     }
   }
   ```
   - 만약 `effectiveRightBoundMm <= totalLeftInsetMm`이거나 남은 폭이 `minCharWidthMm`보다 작으면 `usableRegions`가 빈 배열(`[]`)이 되어 L1586에서 `{ cover: true, overflow: isOverflow, partWidths: [], lineData }`를 반환한다.
   - 단, **무한 루프 방지 가드**:
     프레임의 전체 높이에서조차 코너 반경이나 패딩 때문에 단 한 글자도 들어갈 수 없는 극단적인 경우(예: `columnWidthMm < minCharWidthMm`), `_layoutColumnsPass`는 이미 `result.overflow`가 `true`(`lineBottomMm > effectiveColumnHeight`)가 되는 순간 루프를 종료하고 다음 단(column)이나 `overflowText`로 넘기므로 무한 루프가 발생하지 않는다.

3. **`_layoutTextIntoColumns`의 `verticalAlign !== 'top'` 2차 패스 조건 확장 (`text-frame-engine.ts` L2808–2835)**:
   현재 `verticalAlign`이 `'center'` 또는 `'bottom'`일 때 2차 패스(`_layoutColumnsPass(alignOffsetsMm)`)를 재실행하는 조건을 확인한다.
   만약 `this._data.overlayEngines.length > 0`일 때만 2차 패스를 돌고 있다면, 부모 프레임에 모서리 반경이 있을 때(`this._getParentCornerGeometry() !== null`)도 반드시 2차 패스를 실행하도록 조건을 확장한다.
   - 이유: 1차 패스(`alignOffset = 0`)에서는 텍스트가 프레임 상단 둥근 모서리에 걸려 줄 폭이 좁게 계산되지만, `verticalAlign: 'center'`로 중앙 이동한 뒤에는 직선 구간에 놓여 줄 폭이 넓어지거나, `verticalAlign: 'bottom'`으로 하단 이동한 뒤에는 하단 둥근 모서리(`bl`, `br`)의 영향을 받아야 하기 때문이다.

4. **레이아웃 캐시 해시(`_computeLayoutInputHash` 및 `_buildPrefixHashParams`) 반영**:
   - `_getParentCornerRadiusHashKey(): string` 헬퍼를 추가한다:
     ```ts
     private _getParentCornerRadiusHashKey(): string {
       const geo = this._getParentCornerGeometry();
       if (!geo) return '';
       const rKey = toCornerRadiusHashKey(geo.effectiveRadii);
       const { top, right, bottom, left } = geo.padding;
       return `${rKey}|${top},${right},${bottom},${left}|${geo.frameWidthMm}x${geo.frameHeightMm}`;
     }
     ```
   - `_computeLayoutInputHash()` 내부에서 `const crKey = this._getParentCornerRadiusHashKey();`가 비어있지 않을 때 해시 입력 문자열에 `\x00cr:${crKey}`를 추가한다.
   - `computePrefixHashKey` 호출 시에도 `...(crKey && { cornerRadiusKey: crKey })`를 전달한다.

#### 4.2.5 외부 텍스트 오버랩 회피 연동 (`types.ts`, `overlap-engine.ts`, `paragraph-overlap.ts`, `image-engine.ts`)
둥근 모서리가 적용된 프레임이 하위 텍스트 프레임과 겹칠 때(`overlayElements`), 둥근 코너 바깥의 빈 영역까지 하위 텍스트가 자연스럽게 채워지도록 오버랩 판정 파이프라인을 확장한다.

1. **`packages/layout-element/src/engine/types.ts`**:
   - `TextWrapInput` 인터페이스에 선택적 `cornerRadii?: ResolvedCornerRadii;` (오버레이 프레임의 유효 외곽 반경)를 추가한다.
   - `ImageEngineRef` 인터페이스에 선택적 `contentCornerRadii?: ResolvedCornerRadii;` (이미지 소유 프레임의 콘텐츠 영역 내측 반경)를 추가한다.

2. **`packages/layout-element/src/engine/overlap-engine.ts`**:
   - **`computeTextWrapSizeMm(lineRectMm, overlay)` (L105–162)**:
     - `'frame'` 모드(또는 비이미지 프레임/RGBA 미로드 폴백) 분기에서 `overlay.cornerRadii && hasNonZeroCornerRadius(overlay.cornerRadii)`인 경우:
       `computeRoundedRectOverlaySpanMm({ rect: r2, radii: overlay.cornerRadii, pad: { top: padTop, right: padRight, bottom: padBottom, left: padLeft }, bandTop: r1.top, bandBottom: r1.bottom })`를 호출한다.
       - 반환값이 `null`이면(텍스트 줄이 둥근 모서리 바깥 빈 공간을 지남) `{ direction: 'NONE', parts: [] }`를 반환한다.
       - 반환된 `[span.minX, span.maxX]`와 라인 `[r1.left, r1.right]`의 교차 구간 `[intersectionStart, intersectionEnd]`를 구한다:
         - `intersectionEnd <= intersectionStart`이면 `{ direction: 'NONE', parts: [] }`.
         - `span.minX <= r1.left && span.maxX >= r1.right`이면 `{ direction: 'COVERS', parts: [{ x1: 0, x2: r1.width }] }`.
         - 그 외에는 `{ direction: 'PART', parts: [{ x1: intersectionStart - r1.left, x2: intersectionEnd - r1.left }] }`.
   - **`computeSimplePixelTextWrap` & `computeEllipseTextWrap` (`'contour'` 픽셀 오버랩)**:
     - `image.contentCornerRadii && hasNonZeroCornerRadius(image.contentCornerRadii)`일 때, 픽셀 `(x, y)`의 절대 좌표 `(pixelMmX, pixelMmY)`가 `isPointInsideRoundedRectMm(pixelMmX, pixelMmY, imgMmRect, image.contentCornerRadii)`를 만족하지 않으면(둥근 모서리에 의해 잘려나간 코너 바깥 픽셀이면) 투명 픽셀과 동일하게 `continue`로 건너뛴다.
     - 주의: `image.contentCornerRadii`가 0이 아닌 경우, 행 전체 비트맵(`opaqueRowBitmap`)을 그대로 쓰면 코너 밖 픽셀이 포함될 수 있으므로, 코너 세로 구간(`pixelMmY < imgMmRect.top + max(tl, tr)` 또는 `pixelMmY > imgMmRect.bottom - max(bl, br)`)에 걸친 행에서는 각 픽셀의 `(pixelMmX, pixelMmY)`에 대해 `isPointInsideRoundedRectMm` 필터를 함께 적용한다.

3. **`packages/layout-element/src/engine/image-engine.ts`**:
   - `ImageEngine`에 부모 프레임의 `contentCornerRadii`를 주입받거나 참조할 수 있도록 `contentCornerRadii?: ResolvedCornerRadii` 프로퍼티(또는 `FrameEngine`이 `ImageEngine` 레이아웃/갱신 시 `imageEngine.contentCornerRadii = this.contentCornerRadii`로 동기화)를 둔다.
   - `computeTextWrap(lineRectMm)` (L282–308)에서:
     ```ts
     return computeTextWrapSizeMm(lineRectMm, {
       absRect: clampedAbsRect,
       textWrapMode,
       textWrapOffset: this._data.textWrapOffset,
       ...(this._contentCornerRadii &&
         hasNonZeroCornerRadius(this._contentCornerRadii) && {
           cornerRadii: this._contentCornerRadii,
         }),
       image: this._rgbaData
         ? {
             rgbaData: this._rgbaData,
             textWrapMode,
             textWrapOffset: this._data.textWrapOffset,
             opaqueRowBitmap: this._opaqueRowBitmap,
             displayRect,
             contentAbsRect: this._contentAbsRect,
             ...(this._contentCornerRadii &&
               hasNonZeroCornerRadius(this._contentCornerRadii) && {
                 contentCornerRadii: this._contentCornerRadii,
               }),
           }
         : null,
       contentType: 'image',
     });
     ```

4. **`packages/layout-element/src/engine/paragraph-overlap.ts`**:
   - `detectTextWrapWithCache` (L275–283):
     비이미지 프레임(`text-frame`, `table`, 빈 `frame`)의 `computeTextWrapSizeMm` 호출 시 오버레이 프레임 `el.effectiveCornerRadii`를 전달한다:
     ```ts
     const effRadii = el.effectiveCornerRadii;
     type = computeTextWrapSizeMm(lineRectMm, {
       absRect: el.absRect,
       textWrapMode: mode,
       textWrapOffset: padding,
       image: null,
       contentType: contentType ?? 'text-frame',
       ...(hasNonZeroCornerRadius(effRadii) && { cornerRadii: effRadii }),
     });
     ```
   - `rotatedPixelTextWrap` (L520–528):
     회전된 이미지 프레임의 `'contour'` 픽셀 스캔 루프에서도 `el.contentCornerRadii`가 존재할 때 이미지 프레임 로컬(클램프된 `clamp` 사각형) 좌표 `(displayRect.absLeft + px / scaleX, displayRect.absTop + py / scaleY)`가 `isPointInsideRoundedRectMm(..., clampRect, el.contentCornerRadii)` 바깥이면 `continue`로 제외한다.
   - **`overlayHashKey(el, pAbsLeft, pAbsTop)` (L584–633)**:
     오버레이 프레임 `el`에 모서리 반경이 있을 때 해시 키 말미에 `,cr:${toCornerRadiusHashKey(el.effectiveCornerRadii)}`를 추가한다 (`borderRadius`가 0일 때는 빈 문자열이므로 기존 해시와 100% 바이트 동일):
     ```ts
     const crKey = toCornerRadiusHashKey(el.effectiveCornerRadii);
     const cornerRadiusHashPart = crKey ? `,cr:${crKey}` : '';
     return (
       'o:' +
       relLeft +
       ',' +
       relTop +
       ',' +
       rect.absWidth +
       ',' +
       rect.absHeight +
       ',' +
       mode +
       ',' +
       (hasRgba ? '1:' + rgbaVersion : 0) +
       ',' +
       paddingKey +
       ',' +
       displayRectKey +
       relAngleKey +
       cornerRadiusHashPart
     );
     ```

---

### 4.3 Phase 3: `@publix/layout-element` 웹 컴포넌트(DOM) 계층

#### 4.3.1 `packages/layout-element/src/components/layout/frame.element.ts`
1. **필드 및 프로퍼티 추가**:
   - `private _borderRadius: FrameBorderRadius | undefined = undefined;`
   - `borderRadius` getter / setter:
     ```ts
     public get borderRadius(): FrameBorderRadius | undefined {
       return this._borderRadius;
     }

     public set borderRadius(v: FrameBorderRadius | undefined) {
       const normalized = normalizeBorderRadius(v);
       if (JSON.stringify(this._borderRadius) === JSON.stringify(normalized)) return;
       this._borderRadius = normalized;
       if (this._engine) {
         this._engine.borderRadius = normalized;
       }
       this._applyStyle();
       // 자식 이미지 클리핑 반경 및 내부 텍스트 프레임 재조판 갱신
       for (const item of this.items) {
         if (item instanceof LayoutImageElement) {
           item.refreshParentCornerClip();
         } else if (item instanceof LayoutTextFrameElement) {
           item.layout();
         }
       }
       // 이 프레임과 겹치는 하위 텍스트 프레임(오버랩 대상)들도 재조판 스케줄링
       this.scheduleRerenderAffectedTextFrames();
       this._RequestThreadRelayoutOnCapacityChange();
       this._firePropertyChange();
     }
     ```
2. **`data` getter / setter 및 `_syncFromEngine` 연동**:
   - `set data(data: FrameData)`: `this._borderRadius = normalizeBorderRadius(data.borderRadius);`
   - `get data(): FrameData`:
     ```ts
     ...(this._borderRadius !== undefined && { borderRadius: this._borderRadius }),
     ```
   - `_syncFromEngine()`: `this._borderRadius = this._engine.borderRadius;`
3. **`:host` 스타일 및 둥근 테두리 렌더링 (`_applyStyle` & `_renderBorder`)**:
   - **중요 제약**: `LayoutFrameElement`의 `_shadowRoot` 내부에는 `:host` 바깥(`-4px`, `-5px`)으로 돌출되는 `.resize-handle`과 `.thread-port`가 존재한다 (`frame.element.ts` L523–580). 따라서 **`:host`에 `overflow: hidden`을 설정하면 선택 핸들과 스레드 포트가 잘린다!**
   - `:host`에는 `this.style.borderRadius = toCssBorderRadiusMm(effectiveRadii);`만 설정하여 `:host`의 배경색(`backgroundColor`)과 `outline`이 둥근 모서리를 따르도록 한다 (`overflow`는 건드리지 않음).
   - **`_renderBorder()` (L859–961)**:
     - `effectiveRadii`의 모든 모서리가 `0`일 때: 기존 4개 `<div border="top|bottom|left|right">` 렌더링 로직을 그대로 유지한다.
     - `hasNonZeroCornerRadius(effectiveRadii)`가 `true`일 때:
       기존 4개 직선 border div는 제거하고, `_shadowRoot` 내 단일 `<div class="rounded-border-overlay">`(또는 `border="rounded"`) 요소를 사용하여 CSS `border-radius` + `border-top/right/bottom/left-width`로 둥근 테두리를 렌더링한다:
       ```ts
       Object.assign(roundedBorderEl.style, {
         position: 'absolute',
         inset: '0',
         pointerEvents: 'none',
         boxSizing: 'border-box',
         zIndex: Z_INDEX_FRAME_BORDER,
         borderRadius: toCssBorderRadiusMm(effectiveRadii),
         borderStyle: this._borderStyle,
         borderColor: cssColor,
         borderTopWidth: `${this._borderTopWidth * ppm}px`,
         borderRightWidth: `${this._borderRightWidth * ppm}px`,
         borderBottomWidth: `${this._borderBottomWidth * ppm}px`,
         borderLeftWidth: `${this._borderLeftWidth * ppm}px`,
       });
       ```
       이 방식은 균일 테두리와 방향별 서로 다른 두께의 테두리, 그리고 `solid`/`dashed`/`dotted` 스타일을 모두 브라우저 네이티브 벡터 곡선으로 정확히 표현하며, `zIndex: Z_INDEX_FRAME_BORDER`를 통해 자식 이미지 위에 테두리가 선명하게 그려진다.
4. **프레임 리사이즈(`width`, `height`, `padding*`) 시 자식 이미지 클리핑 갱신**:
   - 프레임의 `width`, `height`, `paddingTop/Right/Bottom/Left`가 변경될 때 `effectiveCornerRadii` 및 `contentCornerRadii`가 달라질 수 있으므로, `_applyStyle()` 말미에서 `this._borderRadius !== undefined`이면 자식 `LayoutImageElement.refreshParentCornerClip()`을 호출한다.

#### 4.3.2 `packages/layout-element/src/components/layout/image.element.ts`
`LayoutImageElement`가 부모 `LayoutFrameElement`의 `contentCornerRadii`에 맞춰 클리핑되도록 `refreshParentCornerClip()` 메서드를 추가하고 `_applyStyle()`에서 호출한다:

```ts
public refreshParentCornerClip(): void {
  const parentFrame = this.parentFrame;
  if (!parentFrame || !parentFrame.engine) {
    this.style.borderRadius = '';
    this.style.overflow = '';
    return;
  }
  const contentRadii = parentFrame.engine.contentCornerRadii;
  const cssRadius = toCssBorderRadiusMm(contentRadii);
  this.style.borderRadius = cssRadius;
  this.style.overflow = cssRadius ? 'hidden' : '';
}
```
`_applyStyle()`(`image.element.ts` L402 부근) 마지막에 `this.refreshParentCornerClip();`을 호출한다.
- `<x-layout-image>`의 `:host`는 이미 `position: absolute; left: ${relLeft}mm; top: ${relTop}mm; width: ${absWidth}mm; height: ${absHeight}mm`로 프레임의 콘텐츠 영역(`contentAbsRect`)에 정확히 일치하며, 내부에 `<canvas>`만 포함하고 핸들은 부모 `<x-layout-frame>`에 있으므로 `<x-layout-image>` `:host`에 `border-radius`와 `overflow: hidden`을 적용하면 이미지가 둥근 모서리로 완벽하게 잘려 표시된다.

#### 4.3.3 `packages/layout-element/src/components/layout/text-frame.element.ts`
`_layoutStructure()`(`text-frame.element.ts` L207–235)에서 `TextFrameEngine`을 생성할 때 `parentFrame?.engine`을 `parentEngine`으로 전달하도록 보장한다:

```ts
this._engine = new TextFrameEngine({
  data: this.data,
  inheritStyle: newInheritStyle,
  parentAbsRect: newParentAbsRect,
  overlayEngines: this._overlayEngines,
  ...(parentFrame?.engine && { parentEngine: parentFrame.engine }),
});
```
이렇게 하면 DOM 컴포넌트를 통해 조판할 때와 헤드리스 `FrameEngine`(`extract-post-data.ts`)을 통해 조판할 때 모두 `TextFrameEngine`이 `this._data.parentEngine.effectiveCornerRadii`에 동일하게 접근할 수 있다.

---

### 4.4 Phase 4: `@publix/imaging` 및 `apps/pdf-gen` PDF 출력 파이프라인

#### 4.4.1 신규 파일: `packages/imaging/src/pdf/rounded-rect-path.ts`
PDF 좌표계(좌하단 원점, Y축 위쪽 방향, 단위 `pt`)에서 둥근 사각형 닫힌 경로를 생성하는 `PDFOperator[]` 빌더를 작성한다.

```ts
import {
  closePath,
  lineTo,
  moveTo,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
} from 'pdf-lib';

/** 원호(90도)를 3차 베지어 곡선으로 근사할 때의 제어점 비율: 4 * (sqrt(2) - 1) / 3 */
export const BEZIER_ARC_KAPPA = 0.5522847498307936;

export type PdfCornerRadiiPt = {
  tl: number;
  tr: number;
  br: number;
  bl: number;
};

const cubicBezierTo = (
  cp1x: number,
  cp1y: number,
  cp2x: number,
  cp2y: number,
  x: number,
  y: number,
): PDFOperator =>
  PDFOperator.of(PDFOperatorNames.AppendBezierCurve, [
    PDFNumber.of(cp1x),
    PDFNumber.of(cp1y),
    PDFNumber.of(cp2x),
    PDFNumber.of(cp2y),
    PDFNumber.of(x),
    PDFNumber.of(y),
  ]);

/**
 * PDF 좌표계에서 [x, x + width] × [y, y + height] 영역에 대한
 * 둥근 사각형 닫힌 서브패스(moveTo / lineTo / AppendBezierCurve / closePath) 오퍼레이터를 생성한다.
 *
 * 주의: PDF 좌표계에서 y는 하단(bottom)이고 y + height가 상단(top)이다.
 * - 좌상단(tl): (x, y + height) 코너
 * - 우상단(tr): (x + width, y + height) 코너
 * - 우하단(br): (x + width, y) 코너
 * - 좌하단(bl): (x, y) 코너
 */
export const buildRoundedRectPdfPathOps = (
  x: number,
  y: number,
  width: number,
  height: number,
  radiiPt: PdfCornerRadiiPt,
): PDFOperator[] => {
  const k = 1 - BEZIER_ARC_KAPPA;
  const { tl, tr, br, bl } = radiiPt;
  const right = x + width;
  const top = y + height;

  const ops: PDFOperator[] = [];

  // 상단 직선 시작점: 좌상단 원호 끝점 (x + tl, top)
  ops.push(moveTo(x + tl, top));

  // 상단 직선 -> 우상단 코너 시작점 (right - tr, top)
  ops.push(lineTo(right - tr, top));
  if (tr > 0) {
    ops.push(
      cubicBezierTo(
        right - tr * k,
        top,
        right,
        top - tr * k,
        right,
        top - tr,
      ),
    );
  }

  // 우측 직선 -> 우하단 코너 시작점 (right, y + br)
  ops.push(lineTo(right, y + br));
  if (br > 0) {
    ops.push(
      cubicBezierTo(
        right,
        y + br * k,
        right - br * k,
        y,
        right - br,
        y,
      ),
    );
  }

  // 하단 직선 -> 좌하단 코너 시작점 (x + bl, y)
  ops.push(lineTo(x + bl, y));
  if (bl > 0) {
    ops.push(
      cubicBezierTo(
        x + bl * k,
        y,
        x,
        y + bl * k,
        x,
        y + bl,
      ),
    );
  }

  // 좌측 직선 -> 좌상단 코너 시작점 (x, top - tl)
  ops.push(lineTo(x, top - tl));
  if (tl > 0) {
    ops.push(
      cubicBezierTo(
        x,
        top - tl * k,
        x + tl * k,
        top,
        x + tl,
        top,
      ),
    );
  }

  ops.push(closePath());
  return ops;
};
```

#### 4.4.2 `packages/imaging/src/pdf/draw-background.ts`
1. `DrawBackgroundConfig`에 선택적 `borderRadius?: { tl: number; tr: number; br: number; bl: number }` (단위: `mm`, 유효 클램핑된 값) 필드를 추가한다.
2. `borderRadius`가 없거나 4모서리가 모두 `0`일 때는 기존 `page.drawRectangle(...)` 코드를 그대로 실행한다.
3. `borderRadius` 중 하나라도 `> 0`일 때:
   - 반경을 `mmToPt`로 변환한 `radiiPt`를 만든다.
   - `pushGraphicsState()`, 회전이 있으면 회전 변환(`concatTransformationMatrix`) 적용, CMYK 채움 색상(`setFillingCmykColor`) 설정, `buildRoundedRectPdfPathOps(..., radiiPt)` 푸시, `fill()`, `popGraphicsState()`로 채운다 (투명도 `opacity < 1`이 있는 경우 `page.node.setExtGState` 또는 SVG path `page.drawSvgPath`의 `opacity` 옵션을 활용).

#### 4.4.3 `packages/imaging/src/pdf/draw-border.ts`
1. `DrawBorderConfig`에 선택적 `borderRadius?: { tl: number; tr: number; br: number; bl: number }` (단위: `mm`) 필드를 추가한다.
2. `borderRadius`가 없거나 4모서리가 모두 `0`일 때는 기존 4직선 스트로크 로직을 그대로 실행한다.
3. `borderRadius` 중 하나라도 `> 0`일 때:
   - 스트로크 중심선이 외곽 박스 `[0, W] × [0, H]` 안쪽으로 절반 두께만큼 들어오도록:
     - 4변의 두께가 동일한 경우($t = t_T = t_R = t_B = t_L > 0$):
       `inset = t / 2`만큼 안쪽으로 들어간 박스 `[x + inset, y + inset, width - t, height - t]`와 내측 중심선 반경 `max(0, rPt - inset)`으로 `buildRoundedRectPdfPathOps`를 생성하고, `setLineWidth(t)`, `setDashPattern`(solid/dashed/dotted), `setStrokingCmykColor`, `stroke()`를 실행한다.
     - 변마다 두께가 다른 경우(예: 상단만 있거나 두께가 비대칭인 경우):
       평균 또는 각 변의 두께를 반영하여 외곽 둥근 사각형 경로와 내측 둥근 사각형 경로(`[x + leftPt, y + bottomPt, width - leftPt - rightPt, height - topPt - bottomPt]`, 반경 `max(0, rPt - min(adjPt1, adjPt2))`) 사이의 링(Even-Odd Fill `f*`) 또는 활성 변+코너 서브패스 스트로크로 렌더링한다.

#### 4.4.4 `apps/pdf-gen/src/lib/overlay-image.ts`
1. `OverlayImageConfig`에 선택적 `clipBorderRadius?: { tl: number; tr: number; br: number; bl: number }` (단위: `mm`) 필드를 추가한다.
2. `overlayImageOnPdf` 내부에서 `hasClipRadius = clipBorderRadius && (clipBorderRadius.tl > 0 || clipBorderRadius.tr > 0 || clipBorderRadius.br > 0 || clipBorderRadius.bl > 0)`일 때:
   - `radiiPt = { tl: mmToPt(clipBorderRadius.tl), tr: mmToPt(clipBorderRadius.tr), br: mmToPt(clipBorderRadius.br), bl: mmToPt(clipBorderRadius.bl) }`.
   - **비회전 및 회전 모두 동일하게**:
     `pushGraphicsState()` 블록 안에서 이미지를 그리기(`page.drawPage(embeddedPage, ...)`) 직전에, 이미지가 그려질 로컬/페이지 좌표 사각형에 대해 `buildRoundedRectPdfPathOps(..., radiiPt)`와 `clip()`, `endPath()` 오퍼레이터를 `page.pushOperators(...)`로 먼저 발행한다:
     ```ts
     import { clip, endPath, pushGraphicsState, popGraphicsState, concatTransformationMatrix } from 'pdf-lib';
     import { buildRoundedRectPdfPathOps } from '@publix/imaging';
     ```
     - **비회전(`!rotation`) + `hasClipRadius`인 경우**:
       ```ts
       page.pushOperators(
         pushGraphicsState(),
         ...buildRoundedRectPdfPathOps(x, y, width, height, radiiPt),
         clip(),
         endPath(),
       );
       page.drawPage(embeddedPage, { x, y, width, height });
       page.pushOperators(popGraphicsState());
       ```
     - **회전(`rotation !== 0`) + `hasClipRadius`인 경우**:
       이미 `pushGraphicsState()`와 `concatTransformationMatrix(...)`가 적용된 로컬 좌표계 `[-width / 2, -height / 2, width, height]` 안에서:
       ```ts
       page.pushOperators(
         ...buildRoundedRectPdfPathOps(-width / 2, -height / 2, width, height, radiiPt),
         clip(),
         endPath(),
       );
       page.drawPage(embeddedPage, {
         x: -width / 2,
         y: -height / 2,
         width,
         height,
       });
       ```
       이후 기존 `popGraphicsState()`로 닫는다.

#### 4.4.5 `apps/pdf-gen/src/document-pdf/render-pdf.ts`
- `case 'frame':` (L199–256):
  `frameData.borderRadius`가 존재하면 `resolveEffectiveCornerRadii(frameData.borderRadius, item.rect.width, item.rect.height)`를 계산하여 `drawBackground` 및 `drawBorder` 설정 객체에 `...(hasNonZeroCornerRadius(effectiveRadii) && { borderRadius: effectiveRadii })`를 전달한다.
- `case 'image':` (L341–384):
  `postItem.clipBorderRadius`가 존재하면 `overlayImageOnPdf` 호출 시 `...(postItem.clipBorderRadius && { clipBorderRadius: postItem.clipBorderRadius })`를 전달한다.

---

### 4.5 Phase 5: `@publix/dto` 및 `@publix/layout-editor` (에이전트 스키마 · 커맨드 · UI)

#### 4.5.1 `packages/dto/src/agent/layout-op.schema.ts` 및 `tool-catalog.ts`
1. `layout-op.schema.ts`:
   ```ts
   export const FrameBorderRadiusSchema = z.union([
     z.number().nonnegative(),
     z
       .object({
         tl: z.number().nonnegative().optional(),
         tr: z.number().nonnegative().optional(),
         br: z.number().nonnegative().optional(),
         bl: z.number().nonnegative().optional(),
       })
       .strict(),
   ]);
   ```
   - `FrameSetPropsOpSchema` 및 `FrameCreateOpSchema`에 `borderRadius: FrameBorderRadiusSchema.optional(),`을 추가한다.
2. `tool-catalog.ts`:
   - `layout.frame.setProps`의 `description`을 `'프레임의 위치·크기·패딩·배경·테두리·모서리 둥글기(borderRadius)·회전·재단선 스냅·표시 여부(visible) 등 속성을 변경합니다.'`로 업데이트한다.

#### 4.5.2 `packages/layout-editor/src/lib/editor-commands.ts`
`case 'frame.setProps':` (L1680–1736):
- Undo 기록 (`prevProps`):
  ```ts
  if (op.borderRadius !== undefined) prevProps['borderRadius'] = frame.borderRadius;
  ```
  (단, 이전 값이 `undefined`일 때도 Undo 시 직각(`0`)으로 복원될 수 있도록 `prevProps['borderRadius'] = frame.borderRadius ?? 0;`으로 저장한다.)
- 속성 반영:
  ```ts
  if (op.borderRadius !== undefined) frame.borderRadius = op.borderRadius;
  ```
`case 'frame.create':`에서도 `op.borderRadius !== undefined`이면 생성된 프레임 데이터에 `borderRadius: op.borderRadius`를 포함한다.

#### 4.5.3 `packages/layout-editor/src/components/dialog/frame-style-dialog.tsx`
1. `FrameStyle` 타입 확장:
   ```ts
   import type { FrameBorderRadius } from '@publix/layout-element';
   ```
   `FrameStyle`에 `borderRadius?: FrameBorderRadius;`를 추가한다.
2. `FrameStyleDialog` UI:
   - 테두리 섹션과 여백(패딩) 섹션 사이에 **"모서리 둥글기"** 섹션을 추가한다.
   - **일괄 / 개별 전환 토글 버튼** (예: `Link2` / `Unlink2` 아이콘 또는 `일괄` 체크박스):
     - **일괄 모드**: 단일 `UnitInput` (`모서리 반경`, 단위 `mm`, `min={0}`, `step={0.5}`)으로 네 모서리를 동시에 조절한다.
     - **개별 모드**: 2×2 그리드로 `좌상(TL)`, `우상(TR)`, `좌하(BL)`, `우하(BR)` 4개의 `UnitInput`을 표시하여 모서리별 반경을 개별 조절한다.
   - `buildPatch()`에서 초기 열림 시점의 `borderRadius`와 비교하여 변경되었을 때만 `patch.borderRadius = normalizedValue ?? 0`(0으로 초기화 시 `0`을 전달해 `applyPopoverFrameStyle`이 `frame.borderRadius = undefined`로 정규화하도록 함)을 포함한다.

#### 4.5.4 `packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx` 및 `layout-editor-utils.ts`
1. `layout-editor-utils.ts`:
   - `computeSelectionFrameStyle`:
     - 단일 프레임 선택 또는 다중 프레임 선택에서 `first.borderRadius`를 읽고, 다중 선택 시 `JSON.stringify(f.borderRadius) === JSON.stringify(first.borderRadius)`이면 해당 값을, 다르면 `undefined`를 설정한다.
   - `applyPopoverFrameStyle`:
     - `'borderRadius' in style`일 때 `frame.borderRadius = style.borderRadius;`를 적용한다 (`LayoutFrameElement.borderRadius` setter가 `0`을 자동으로 `undefined`로 정규화함).
2. `frame-ribbon-group.tsx`:
   - 리본의 **"테두리"** 그룹(`frame-ribbon-group.tsx` L432–526) 하단 행에 모서리 둥글기 빠른 입력 컨트롤(`RibbonUnitInput`, 아이콘 또는 라벨 `"둥글기"`, `min={0}`, `step={0.5}`, `suffix="mm"`)을 배치하여 다이얼로그를 열지 않고도 리본에서 즉시 모서리 반경을 조절할 수 있게 한다.

---

## 5. 단계별 구현 순서 및 검증 계획 (Verification Plan)

구현 에이전트는 아래 순서대로 작업을 진행하고 각 단계마다 타입 체크(`pnpm tsc --noEmit`) 및 단위 테스트(`pnpm vitest run {path}`)를 실행한다.

### Step 1: `@publix/layout-element` 기하 모듈 및 엔진 구현
1. `packages/layout-element/src/types/layout/frame.type.ts`, `post-data.type.ts` 수정
2. `packages/layout-element/src/engine/corner-radius.ts` 작성 및 `engine/index.ts` export 추가
3. `frame-engine.ts`, `image-engine.ts`, `paragraph-hash.ts`, `text-frame-engine.ts` 수정
4. `frame.element.ts`, `image.element.ts`, `text-frame.element.ts` 수정
5. **단위 테스트 작성 및 실행**:
   - `packages/layout-element/test/corner-radius.test.ts` (신규):
     - `normalizeBorderRadius`: `0`, `{ tl: 0, tr: 0 }` → `undefined` (`omit-when-zero` 검증)
     - `normalizeBorderRadius`: `{ tl: 5, tr: 5, br: 5, bl: 5 }` → `5` (스칼라 축약 검증)
     - `resolveEffectiveCornerRadii`: $W=20, H=10, r=10$일 때 $f = 0.5$로 모든 반경이 $5\text{mm}$로 비례 축소되는지 검증
     - `flipBorderRadius`: `horizontal`, `vertical`, `both` 반전 시 4모서리 스왑 검증
     - `computeCornerLineInsetsMm`:
       - 패딩 `0`, 반경 `10mm`에서 $y=0$, $y=5$, $y=10$ 줄의 좌/우 인셋 수치 검증
       - 대칭 패딩(`padding = 2mm`, 반경 `10mm`)에서 내측 반경 $8\text{mm}$ 원호를 따라 인셋이 계산되는지 검증
       - 패딩이 반경 이상일 때(`padding = 5mm`, 반경 `4mm`) 추가 코너 인셋이 `0`인지 검증
       - 2단(`column: 2`) 텍스트 프레임에서 좌측 단은 `tl`/`bl`만, 우측 단은 `tr`/`br`만 인셋되는지 검증
   - `packages/layout-element/test/text-frame-corner-radius.test.ts` (신규):
     - `FrameEngine`에 `borderRadius: 10`과 `TextFrameData`를 넣고 조판했을 때 상단 첫 줄의 `part.left > 0` 및 `part.width < columnWidth`인지 검증
     - 원형 프레임($W=40, H=40, r=20$)에서 최상단 가용 폭이 좁은 줄이 `cover: true`로 건너뛰어지고 다음 줄부터 텍스트가 배치되는지 검증
     - `verticalAlign: 'center'` 및 `'bottom'`에서 모서리 반경에 맞춰 줄 폭이 재조판되는지 검증
     - `frameEngine.borderRadius`를 동적으로 변경했을 때 캐시가 무효화되고 텍스트 라인이 즉시 재계산되는지 검증
     - **외부 오버랩 회피 검증**:
       - 상위 프레임(`zIndex: 2`, `borderRadius: 15`)이 하위 텍스트 프레임(`zIndex: 1`)과 겹칠 때, 상/하단 둥근 코너 구간에 걸친 하위 텍스트 줄이 직사각형 AABB 전체가 아닌 둥근 코너의 실제 현(chord) 구간만 회피하여 빈 모서리 공간까지 글자가 배치되는지 검증
       - 이미지 프레임(`textWrapMode: 'contour'`, `borderRadius: 15`)이 하위 텍스트 프레임과 겹칠 때, 둥근 모서리에 의해 잘려나간 코너 바깥의 불투명 픽셀이 오버랩 판정에서 제외되는지 검증
       - 오버레이 프레임의 `borderRadius` 변경 시 `overlayHashKey`가 변경되어 하위 텍스트 프레임의 캐시가 즉시 무효화되고 재조판되는지 검증
     - `frameEngine.printPostData`에서 자식 이미지의 `PrintPostData`에 `clipBorderRadius`가 포함되고, `borderRadius`가 없을 때는 `clipBorderRadius` 키가 생략되는지 검증
   - 실행 명령:
     ```bash
     pnpm --filter @publix/layout-element tsc --noEmit
     pnpm --filter @publix/layout-element vitest run test/corner-radius.test.ts test/text-frame-corner-radius.test.ts
     ```

### Step 2: `@publix/imaging` 및 `apps/pdf-gen` PDF 렌더링 구현
1. `packages/imaging/src/pdf/rounded-rect-path.ts` 작성 및 `packages/imaging/src/index.ts` export 추가
2. `packages/imaging/src/pdf/draw-background.ts`, `draw-border.ts` 수정
3. `apps/pdf-gen/src/lib/overlay-image.ts`, `apps/pdf-gen/src/document-pdf/render-pdf.ts` 수정
4. **단위 테스트 작성 및 실행**:
   - `packages/imaging/src/pdf/__tests__/draw-border.test.ts` 및 `draw-background.test.ts`:
     - `borderRadius`가 주어졌을 때 Cubic Bézier 오퍼레이터(`c`)가 생성되는지 검증
     - `borderRadius`가 없을 때 기존 출력과 100% 동일한 오퍼레이터가 생성되는지 회귀 검증
   - `apps/pdf-gen/src/document-pdf/__tests__/render-pdf.test.ts`:
     - 둥근 모서리 프레임 + 내부 이미지 + 내부 텍스트가 포함된 문서의 PDF 생성 시 에러 없이 유효한 PDF 바이트가 생성되고 클리핑 오퍼레이터(`W`, `n`)가 포함되는지 검증
   - 실행 명령:
     ```bash
     pnpm --filter @publix/imaging tsc --noEmit
     pnpm --filter @publix/imaging vitest run
     pnpm --filter @publix/pdf-gen tsc --noEmit
     pnpm --filter @publix/pdf-gen vitest run
     ```

### Step 3: `@publix/dto` 및 `@publix/layout-editor` UI/커맨드 구현
1. `packages/dto/src/agent/layout-op.schema.ts`, `tool-catalog.ts` 수정
2. `packages/layout-editor/src/lib/editor-commands.ts` 수정
3. `packages/layout-editor/src/components/util/layout-editor-utils.ts`, `frame-style-dialog.tsx`, `frame-ribbon-group.tsx` 수정
4. **단위 테스트 및 타입 체크 실행**:
   ```bash
   pnpm --filter @publix/dto tsc --noEmit
   pnpm --filter @publix/dto vitest run
   pnpm --filter @publix/layout-editor tsc --noEmit
   pnpm --filter @publix/layout-editor vitest run
   ```
