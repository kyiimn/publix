# LINE_TOOL_IMPLEMENTATION_PLAN — 선 도구(Line Tool) 구현 계획

> **작성일:** 2026-12-01 · **상태:** 승인 대기 (구현 착수 전)  
> **대상 범위:** `packages/layout-element`, `packages/imaging`, `apps/pdf-gen`, `packages/dto`, `packages/layout-editor`  
> **출발점:** [DTP_INDESIGN_GAP_ANALYSIS.md](./DTP_INDESIGN_GAP_ANALYSIS.md) §3.2 (기본 도형 — 독립 직선 요소 및 선 삽입 도구)  
> **선행 참조:** [ELLIPSE_FRAME_SPEC.md](./ELLIPSE_FRAME_SPEC.md) (프레임 옵션 확장·직렬화 byte-identity·DOM/PDF 패리티 선례)

이 문서는 그린필드 구현 에이전트가 별도의 탐색·재조사 없이 즉시 구현에 착수할 수 있도록, 전체 모노레포 소스 조사(2026-12-01 기준)에 근거해 **파일 경로·타입 시그니처·좌표/화살표 수학 공식·DOM/PDF 연산자·편집기 UI·에이전트 Ops·테스트 계약·실행 순서(Work Units)**까지 완결적으로 명세한다. 라인 번호는 조사 시점 기준이며 미세하게 이동할 수 있으므로 **인접 코드 패턴을 확인해 적용하라.**

---

## 목차

1. [목표와 스코프](#1-목표와-스코프)
2. [핵심 설계 결정 (사전 확정)](#2-핵심-설계-결정-사전-확정)
3. [데이터 계약 — `FrameShape`·`FrameLineStyle`과 직렬화](#3-데이터-계약--frameshapeframelinestyle과-직렬화)
4. [선 기하·화살표 순수 함수 명세 (`line-geometry.ts`)](#4-선-기하화살표-순수-함수-명세-line-geometryts)
5. [엔진 통합 (`FrameEngine`·`overlay-filter.ts`·`PrintPostData`)](#5-엔진-통합-frameengineoverlay-filtertsprintpostdata)
6. [DOM 렌더링 & 2-엔드포인트 핸들 명세 (`frame.element.ts`)](#6-dom-렌더링--2-엔드포인트-핸들-명세-frameelementts)
7. [편집 인터랙션 명세 (`InsertController`·`LayoutEditController`·Shift 제약·스냅)](#7-편집-인터랙션-명세-insertcontrollerlayouteditcontrollershift-제약스냅)
8. [PDF 렌더링 명세 (`@publix/imaging` + `apps/pdf-gen`)](#8-pdf-렌더링-명세-publiximaging--appspdf-gen)
9. [에이전트 Ops & DTO (`packages/dto` + `packages/layout-editor`)](#9-에이전트-ops--dto-packagesdto--packageslayout-editor)
10. [편집기 UI · 피처 게이팅 · 프레임 트리 · Preflight (`packages/layout-editor`)](#10-편집기-ui--피처-게이팅--프레임-트리--preflight-packageslayout-editor)
11. [패키지 토폴로지 · 빌드 제약 · 사전 승인 사항](#11-패키지-토폴로지--빌드-제약--사전-승인-사항)
12. [검증 계획 (정의된 완료 — Binding Acceptance Contract)](#12-검증-계획-정의된-완료--binding-acceptance-contract)
13. [실행 순서 — Work Units](#13-실행-순서--work-units)
14. [문서 갱신 의무](#14-문서-갱신-의무)

---

## 1. 목표와 스코프

### 1.1 목표

Adobe InDesign의 **선 도구(Line Tool, 단축키 `L`)**와 동등한 직선 생성·편집·스타일·인쇄 기능을 `layout-element` 생태계에 도입한다. 사용자는 빈 사각 프레임에 `borderTopWidth`를 주는 편법 없이 다음 기능을 브라우저 DOM과 CMYK PDF 출력 간 **100% 패리티**로 사용할 수 있다.

| 기능 영역 | 지원 스펙 |
| :--- | :--- |
| **드래그 그리기 (`InsertController`)** | 시작점 → 끝점 SVG 직선 프리뷰, **Shift 키 수평(0°/180°)·수직(±90°)·45° 대각선(±45°/±135°) 제약**(드래그 중 Shift 누름/뗌 실시간 반영), 스마트 가이드 스냅 |
| **2-엔드포인트 편집 (`LayoutEditController`)** | 선택 시 8방향 사각 핸들 대신 **시작점(`start`)·끝점(`end`) 2개 핸들** 표시, 각 끝점 독립 드래그 + Shift 45° 제약 + 스마트 가이드 스냅 + 선 본체 이동 |
| **선 굵기 (`strokeWidth`)** | mm 단위 실수 (`0.05` ~ `50`mm, 기본 `0.3`mm), UI에서 mm/pt/Q 단위 입력, 중심선 고정 유지 |
| **선 색상 (`strokeColor`)** | `ColorRegistry` 등록 CMYK 명명 스와치 키 (기본 `'black'`), DOM HEX / PDF CMYK 100% 일치 |
| **선 모양 (`strokeStyle`)** | 5종: `solid`(실선), `dotted`(점선), `dashed`(파선), `dash-dot`(일점쇄선), `double`(이중선) |
| **선 끝 처리 (`lineCap`)** | 3종: `butt`(평평), `round`(둥글게), `square`(사각 돌출) |
| **끝 화살표 모양 (`startArrow` / `endArrow`)** | 시작·끝 독립 지정 8종: `none`, `triangle`(채운 삼각형), `triangle-open`(열린 화살표), `stealth`(스텔스), `circle`(채운 원), `circle-open`(빈 원), `diamond`(마름모), `bar`(수직 막대) + 크기 배율(`arrowScale`: `0.5` ~ `3.0`, 기본 `1.0`) + 양끝 반전 |
| **인쇄·편집기·에이전트 통합** | `apps/pdf-gen` 벡터 CMYK PDF 출력, `@publix/layout-editor` 도구바·리본·스타일 다이얼로그·프레임 트리·Preflight 연동, `@publix/dto` 에이전트 Ops (`frame.create`/`frame.setProps`) |

### 1.2 In Scope

- `FrameData.shape`에 `'line'` 추가 및 `FrameData.lineStyle?: FrameLineStyle` 데이터 모델 + `omit-when-*` 직렬화(byte-identity)
- 엔진 순수 기하·화살표 모듈 `packages/layout-element/src/engine/line-geometry.ts`
- `FrameEngine`, `overlay-filter.ts` (선 텍스트 회피 `'none'`), `PrintPostData` 색상 전파
- `LayoutFrameElement` 단일 SVG 오버레이(`<svg data-line-overlay>`), 넓은 투명 히트 영역, 2-엔드포인트 핸들(`start`/`end`)
- `InsertController` (`type: 'line'`, SVG 프리뷰, Shift 45° 제약, 스냅, 0-폭/0-높이 수평·수직선 허용)
- `LayoutEditController` & `frame-geometry-strategy.ts` (2-엔드포인트 드래그 + Shift 45° 제약 + 스냅)
- `@publix/imaging` `draw-line.ts` + `apps/pdf-gen` `render-pdf.ts` 통합
- `@publix/dto` Zod 스키마 + `tool-catalog.ts` + `@publix/layout-editor` `editor-commands.ts` · `layout-summary.ts`
- `@publix/layout-editor` 도구바(`L`), 리본 선 속성 UI, `FrameStyleDialog` 선 섹션, `FrameTree`, `Preflight`, `LayoutEditorFeatures.lineTool`
- 위 전체에 대한 단위/통합 테스트 및 기존 회귀/byte-identity 검증

### 1.3 Out of Scope (후속 작업)

- 자유 곡선 / 베지어 펜 툴 (`DTP_INDESIGN_GAP_ANALYSIS.md` §5 P2)
- 선 위 텍스트(Type on a Path, P2)
- 다각형(Polygon) / 별(Star) 도구
- 사용자 커스텀 화살표 SVG 업로드
- 선 프레임에 대한 텍스트 회피(`textWrapMode`) 활성화 옵션 (v1은 항상 `'none'`)
- 선 삽입 시 다중 면 걸침(Cross-page span) 드래그 자동 생성 (기존 프레임 이동/걸침 API를 통한 수동 걸침은 프레임 기반이므로 자동 동작)

### 1.4 전제 조건 (착수 전 승인 — 루트 `AGENTS.md`)

1. **`packages/layout-element/` 수정 승인** — 루트 `AGENTS.md`의 "Require approval for `packages/layout-element/`" 규칙 적용 대상. 사용자가 본 계획의 구현을 지시하면 승인된 것으로 간주한다.
2. **`packages/layout-element` `pnpm build` 승인** — §11 토폴로지 참조. `apps/pdf-gen` 및 `packages/layout-editor`가 새 타입·런타임(`dist/`)을 소비하려면 빌드가 필수다. `pnpm build`는 명시적 승인 요청 후 실행한다.

---

## 2. 핵심 설계 결정 (사전 확정)

아래 9가지 결정은 코드베이스 아키텍처와 InDesign 표준에 근거해 확정되었다. 구현 중 임의 변경 금지.

### D1. 프레임 옵션 모델 (`shape: 'line'` + `lineStyle`) — 새 엘리먼트 금지

타원(`ELLIPSE_FRAME_SPEC.md` §2.1)과 동일하게, 선은 **기존 `FrameData`(`type: 'frame'`)의 옵션**으로 모델링한다. `<x-layout-line>` 같은 별도 커스텀 엘리먼트나 `PageData.children` 유니온 확장을 만들지 않는다.

- **이유:** `PageEngine`, `z-order.ts`, `lockup-engine.ts`, `align-distribute.ts`, `cross-page-span.ts`, `master-ops.ts`, `LayoutSelectionController`, `reparent` 전체가 `isFrameData` (`type === 'frame'`)를 전제한다. 프레임 옵션 모델을 채택하면 z-order, 묶음(lockup), 정렬/분배, 마스터 투영/오버라이드, 숨김(`visible`), 잠금(`lock`), 다중 선택, Undo 스냅샷을 **추가 코드 없이 100% 상속**한다.

### D2. 기하 표현 — 수평 중심선 + 회전(`rotation`) 모델

임의의 두 점 $P_1 = (x_1, y_1)$ (시작점), $P_2 = (x_2, y_2)$ (끝점) (부모 로컬 mm 좌표, y-down)로 정의된 직선은 다음 공식으로 `FrameData`의 `(left, top, width, height, rotation)`에 1:1 매핑된다.

```
dx = x2 - x1
dy = y2 - y1
L  = hypot(dx, dy)                        // 선분 실제 길이 (mm), 최소 LINE_MIN_LENGTH_MM (0.5mm)
θ  = atan2(dy, dx) * (180 / π)            // 도(deg), [-180, 180) 정규화 (affine-transform.ts 규약과 일치)
H  = max(strokeWidthMm, LINE_MIN_FRAME_HEIGHT_MM)  // LINE_MIN_FRAME_HEIGHT_MM = 0.1mm
cx = (x1 + x2) / 2
cy = (y1 + y2) / 2

left     = cx - L / 2
top      = cy - H / 2
width    = L
height   = H
rotation = normalizeRotationDeg(θ)        // 0°는 omit-when-zero
```

- **좌표 부호 검증 (`affine-transform.ts:27-36`):**
  `AbsTransform`은 $x' = x\cos\theta - y\sin\theta$, $y' = x\sin\theta + y\cos\theta$ (y-down 공간에서 **시계 방향 양수**, CSS `rotate(θdeg)`와 동일)다.
  - 프레임 로컬 공간에서 선분은 항상 수평 중심선 `(0, H/2) → (W, H/2)`다.
  - 중심 $C = (\text{left} + W/2,\ \text{top} + H/2)$ 기준으로 시작점 로컬 오프셋은 $(-W/2, 0)$, 끝점은 $(+W/2, 0)$이므로 회전 후 좌표는:
    $$P_1 = \left(C_x - \frac{W}{2}\cos\theta,\ C_y - \frac{W}{2}\sin\theta\right), \qquad P_2 = \left(C_x + \frac{W}{2}\cos\theta,\ C_y + \frac{W}{2}\sin\theta\right)$$
  - **`P1`과 `P2`는 `height(H)`와 무관하다.** 따라서 `strokeWidth` 변경 시 $H$가 바뀌어도 `top += (oldH - newH) / 2`로 중심 $C$만 보존하면 양 끝점 좌표가 단 0.001mm도 흔들리지 않는다.
  - **`rotatedAabb` 정합성:** 수평선(`rotation=0`, `H=strokeWidth`)의 AABB는 `L × strokeWidth`, 수직선(`rotation=90`)의 AABB는 `strokeWidth × L`이 되어 정렬/분배(`align-distribute.ts`)가 시각적 선 외곽에 정확히 맞는다.

### D3. 배치 모드 = 삽입 시 항상 `absolute`

`InsertController`에서 `type === 'line'`은 `mode.position`이 무엇이든(CTS 기본값 `'static'` 포함) **항상 `position: 'absolute'`**로 생성한다. 컬럼/라인 단위의 `static` 그리드는 0.3mm 두께의 수직/대각선을 표현할 수 없기 때문이다.
(단, 외부 JSON에 `shape: 'line', position: 'static'`이 들어와도 `FrameEngine`은 `absRect`를 정상 계산해 수평 중심선을 그리므로 크래시하지 않는다.)

### D4. 2-엔드포인트 핸들 (`start` / `end`)

`shape === 'line'` 프레임이 선택되면 8방향 바운딩 박스 핸들 대신 **양 끝점 2개 핸들**만 생성·표시한다.
- `data-handle="start"`: 프레임 로컬 `(0, 50%)` — `P1`
- `data-handle="end"`: 프레임 로컬 `(100%, 50%)` — `P2`

한쪽 끝점을 드래그하면 반대쪽 끝점을 **고정 앵커(anchor)**로 두고, 새 `(P1, P2)`로부터 `endpointsToLineFrameRect`로 `(left, top, width, height, rotation)`을 재계산한다.

### D5. Shift 키 제약 = 45° 증분 (수평·수직·45° 대각선)

InDesign 표준에 따라 선 그리기(`InsertController`)와 끝점 드래그(`LayoutEditController`) 모두에서 **Shift 키**를 누르면 앵커에서 커서까지의 벡터를 **45° 배수(`0°, ±45°, ±90°, ±135°, 180°`)**로 스냅한다.
- 수평 그리기: `0°` 또는 `180°` (`y2 = y1`)
- 수직 그리기: `+90°` 또는 `-90°` (`x2 = x1`)
- 대각선 그리기: `±45°`, `±135°` (`|dx| = |dy|`)
- 드래그 도중 마우스를 움직이지 않고 Shift만 누르거나 떼어도 `keydown`/`keyup` 리스너가 즉시 프리뷰를 재계산한다.

### D6. 화살표 기하 & 선 본체 트리밍 (DOM ↔ PDF 100% 패리티)

1. **크기 비례식:** `unitMm = Math.max(strokeWidthMm, 0.3) * arrowScale` (`arrowScale ∈ [0.5, 3.0]`, 기본 `1.0`).
   - 0.1~0.2mm 가는 선에서도 최소 기준 `0.3mm`로 화살표 가시성을 확보하고, 굵은 선에서는 선 두께에 비례해 자연스럽게 커진다.
2. **선 본체 트리밍(Shortening):** 뾰족한 화살표(`triangle`, `triangle-open`, `stealth`, `diamond`)나 속이 빈 원(`circle-open`)에서 두꺼운 선 끝(특히 `round`/`square` cap)이 화살표 꼭짓점 밖으로 돌출되거나 빈 원 내부를 가로지르지 않도록, 선 본체 시작/끝을 각각 `trimStartMm` / `trimEndMm`만큼 안쪽으로 단축해 그린다.
   - 만약 `trimStartMm + trimEndMm >= widthMm` (선 길이가 양쪽 화살표 합보다 짧음)이면 선 본체 스트로크는 생략하고 화살표만 렌더링한다(음수 길이 역전 방지).
3. **단일 수학 정의:** §4.7의 모든 꼭짓점/반지름/트림 공식을 `packages/layout-element/src/engine/line-geometry.ts`와 `packages/imaging/src/pdf/draw-line.ts`가 정확히 동일하게 구현하며, 단위 테스트에서 좌표 패리티를 검증한다.

### D7. 텍스트 회피(Overlap) = `'none'` 고정

`packages/layout-element/src/engine/overlay-filter.ts`의 `getOverlayWrapMode()`에서 `candidate.shape === 'line'`이면 항상 `'none'`을 반환한다. 구분선이나 지시선 화살표가 문단 위/옆에 놓여도 텍스트를 밀어내지 않는다.

### D8. 선 프레임의 비소비 속성 & 자식 금지

`shape === 'line'` 프레임은 순수 벡터 선 요소다:
- `backgroundColor`, `backgroundOpacity`, `borderTop/Right/Bottom/LeftWidth`, `borderColor`, `borderStyle`, `borderRadius`, `padding*`는 소비하지 않는다(DOM/PDF 모두 미렌더).
- 자식(`children`)을 담지 않으며, `InsertController`·reparent 시 선 프레임 내부로 다른 프레임이 삽입/드롭되지 않도록 컨테이너 후보에서 제외한다.

### D9. 색상 = `ColorRegistry` 명명 CMYK 스와치 전용

`DTP_INDESIGN_GAP_ANALYSIS.md` §3.6 결정에 따라 `lineStyle.strokeColor`는 `ColorRegistry`에 등록된 CMYK 스와치 이름만 허용한다(기본값 `'black'`). 인라인 HEX/RGB 문자열을 저장하지 않는다.

---

## 3. 데이터 계약 — `FrameShape`·`FrameLineStyle`과 직렬화

### 3.1 상수 정의 — `packages/layout-element/src/constants/defaults.ts`

기존 `DEFAULT_BORDER_STYLE` 근처에 다음 상수를 추가한다 (`RULES.md#code-standards` 매직 넘버 금지):

```ts
/** 선 기본 두께 (mm) */
export const DEFAULT_LINE_STROKE_WIDTH_MM = 0.3;

/** 선 기본 색상 (ColorRegistry CMYK 키) */
export const DEFAULT_LINE_STROKE_COLOR = 'black';

/** 선 기본 모양 */
export const DEFAULT_LINE_STROKE_STYLE = 'solid' as const;

/** 선 기본 끝 처리 */
export const DEFAULT_LINE_CAP = 'butt' as const;

/** 선 기본 화살표 모양 */
export const DEFAULT_LINE_ARROWHEAD = 'none' as const;

/** 선 기본 화살표 크기 배율 */
export const DEFAULT_LINE_ARROW_SCALE = 1;

/** 선 화살표 크기 배율 최소/최대 */
export const MIN_LINE_ARROW_SCALE = 0.5;
export const MAX_LINE_ARROW_SCALE = 3;

/** 선 최소/최대 두께 (mm) */
export const MIN_LINE_STROKE_WIDTH_MM = 0.05;
export const MAX_LINE_STROKE_WIDTH_MM = 50;

/** 선 최소 길이 (mm) */
export const LINE_MIN_LENGTH_MM = 0.5;

/** 선 프레임 최소 높이 (mm) — AABB/클램프 0-높이 방지 */
export const LINE_MIN_FRAME_HEIGHT_MM = 0.1;

/** Shift 선 그리기/편집 각도 스냅 증분 (deg) */
export const LINE_SHIFT_ANGLE_STEP_DEG = 45;

/** DOM 선 클릭/드래그 투명 히트 영역 최소 두께 (px) */
export const LINE_DOM_HIT_STROKE_MIN_PX = 12;
```

### 3.2 타입 정의 — `packages/layout-element/src/types/layout/frame.type.ts`

`FrameShape` (53행) 확장 및 선 전용 타입 추가:

```ts
/**
 * 프레임 외곽 경계 형태.
 * - `'rect'` (기본값, 생략): 사각형 — 기존 동작 (borderRadius로 코너 둥글기)
 * - `'ellipse'`: 프레임 크기에 내접하는 타원 (정사각형이면 원)
 * - `'line'`: 프레임 수평 중심선 `(0, H/2) → (W, H/2)`을 따라 그리는 독립 직선 (회전으로 각도 표현)
 *
 * **omit-when-undefined 직렬화 계약**: `'rect'`/생략은 키를 방출하지 않는다.
 */
export type FrameShape = 'rect' | 'ellipse' | 'line';

/**
 * 직선 선 모양.
 * - `'solid'`: 실선 (기본값)
 * - `'dotted'`: 점선
 * - `'dashed'`: 파선
 * - `'dash-dot'`: 일점쇄선 (긴 선 - 짧은 점 교대)
 * - `'double'`: 이중선 (2개의 평행 실선)
 */
export type LineStrokeStyle = 'solid' | 'dotted' | 'dashed' | 'dash-dot' | 'double';

/**
 * 직선 끝 처리 (SVG `stroke-linecap` / PDF `LineCapStyle` 1:1 대응).
 * - `'butt'`: 선 끝에서 정확히 절단 (기본값)
 * - `'round'`: 반원 캡 (두께/2 돌출)
 * - `'square'`: 사각 캡 (두께/2 돌출)
 */
export type LineCap = 'butt' | 'round' | 'square';

/**
 * 직선 시작/끝 화살표 모양 (InDesign 표준 8종).
 * - `'none'`: 없음 (기본값)
 * - `'triangle'`: 채운 삼각형
 * - `'triangle-open'`: 열린 V형 화살표 (선 스트로크)
 * - `'stealth'`: 오목한 뒷면의 스텔스 화살표 (채움)
 * - `'circle'`: 채운 원
 * - `'circle-open'`: 빈 원 (테두리만 스트로크)
 * - `'diamond'`: 채운 마름모
 * - `'bar'`: 선에 수직인 막대
 */
export type LineArrowhead =
  | 'none'
  | 'triangle'
  | 'triangle-open'
  | 'stealth'
  | 'circle'
  | 'circle-open'
  | 'diamond'
  | 'bar';

/**
 * 직선(`shape === 'line'`) 전용 스타일 속성.
 *
 * **omit-when-undefined 직렬화 계약**:
 * - `shape !== 'line'`인 프레임에는 방출하지 않는다.
 * - 각 선택 필드는 기본값과 동일하면 정규화 시 생략될 수 있으나, `strokeWidth`와 `strokeColor`는
 *   명시 값을 유지한다(모든 필드가 기본값이면 `{}` 대신 키 생략 가능 → `resolveLineStyle`이 기본값 복원).
 */
export type FrameLineStyle = {
  /** 선 굵기 (mm, 기본값 0.3, 범위 0.05~50) */
  strokeWidth?: number;
  /** 선 색상 (`ColorRegistry` CMYK 키, 기본값 `'black'`) */
  strokeColor?: string;
  /** 선 모양 (기본값 `'solid'`) */
  strokeStyle?: LineStrokeStyle;
  /** 선 끝 처리 (기본값 `'butt'`) */
  lineCap?: LineCap;
  /** 시작점(P1) 화살표 모양 (기본값 `'none'`) */
  startArrow?: LineArrowhead;
  /** 끝점(P2) 화살표 모양 (기본값 `'none'`) */
  endArrow?: LineArrowhead;
  /** 화살표 크기 배율 (기본값 1.0, 범위 0.5~3.0) */
  arrowScale?: number;
};

/** 모든 선택 필드가 기본값으로 해석된 직선 스타일 (엔진·DOM·PDF 소비용). */
export type ResolvedLineStyle = {
  strokeWidth: number;
  strokeColor: string;
  strokeStyle: LineStrokeStyle;
  lineCap: LineCap;
  startArrow: LineArrowhead;
  endArrow: LineArrowhead;
  arrowScale: number;
};
```

`FrameData`의 `shape?: FrameShape;` 바로 뒤에 추가:

```ts
  /**
   * 직선(`shape === 'line'`) 전용 스타일.
   *
   * **omit-when-undefined**: `shape !== 'line'`이면 정규화 시 키를 소거해
   * 기존 CTS/사각/타원 문서 JSON과 바이트 동일성을 유지한다.
   */
  lineStyle?: FrameLineStyle;
```

### 3.3 `FramePropertyName` 확장 — `packages/layout-element/src/types/edit/layout.type.ts`

97행 `FramePropertyName`에 `'lineStyle'` 추가 및 `FramePropertyChangeEventDetail.oldValue` / `newValue` 유니온에 `FrameLineStyle` 추가:

```ts
export type FramePropertyName =
  | 'role' | 'contentUid' | 'groupMember' | 'priority' | 'zIndex'
  | 'visible' | 'lock' | 'styleName' | 'masterLayer' | 'allowMasterOverride'
  | 'primaryFlow' | 'borderRadius' | 'shape' | 'lineStyle';
```

### 3.4 직렬화 정규화 & Byte-Identity 게이트

1. **`normalizeFrameShape(shape)`** (`ellipse-geometry.ts` → 기존 유지 + `'line'` 통과):
   ```ts
   export const normalizeFrameShape = (shape: FrameShape | undefined): FrameShape | undefined =>
     shape === 'ellipse' || shape === 'line' ? shape : undefined;
   ```
   *(주의: 기존 `ELLIPSE_FRAME_SPEC.md`의 `ellipse-geometry.ts:normalizeFrameShape`를 확장한다. 기존 `'rect'`/undefined → `undefined` 계약은 불변.)*

2. **`normalizeLineStyle(style)`** (`line-geometry.ts`):
   - `style`이 `undefined`이면 `undefined`.
   - 각 필드를 유효 범위로 클램프/검증한 뒤 **기본값과 다른 필드만** 조건부 스프레드(`exactOptionalPropertyTypes` 준수)로 수집:
     - `strokeWidth`: 유한 양수 → `[MIN_LINE_STROKE_WIDTH_MM, MAX_LINE_STROKE_WIDTH_MM]` 클램프, 소수점 3자리 반올림. `=== DEFAULT_LINE_STROKE_WIDTH_MM`이면 생략.
     - `strokeColor`: 비어있지 않은 문자열이고 `!== DEFAULT_LINE_STROKE_COLOR`이면 포함.
     - `strokeStyle`: 유효 5종 중 하나이고 `!== 'solid'`이면 포함.
     - `lineCap`: 유효 3종 중 하나이고 `!== 'butt'`이면 포함.
     - `startArrow`: 유효 8종 중 하나이고 `!== 'none'`이면 포함.
     - `endArrow`: 유효 8종 중 하나이고 `!== 'none'`이면 포함.
     - `arrowScale`: 유한 양수 → `[MIN_LINE_ARROW_SCALE, MAX_LINE_ARROW_SCALE]` 클램프, 소수점 2자리 반올림. `=== 1`이면 생략.
   - 결과 객체의 키가 0개이면 `undefined` 반환 (omit-when-default → 기본 스타일 직선은 `{ type: 'frame', shape: 'line', position: 'absolute', left, top, width, height, ... }`만으로 최소 직렬화되며, `resolveLineStyle(undefined)`가 동일 기본값을 복원).

3. **`FrameEngine._normalizeOptionalFields(d)`** (`packages/layout-element/src/engine/frame-engine.ts`):
   - `_normalizeShapeField(d)` 이후에 `_normalizeLineStyleField(d)` 호출:
     - `d.shape !== 'line'`이면 `lineStyle` 키 강제 제거.
     - `d.shape === 'line'`이면 `normalizeLineStyle(d.lineStyle)` 결과가 `undefined`일 때 키 제거, 아니면 정규화된 객체 할당.

4. **Byte-identity 보장:** `shape`가 없거나 `'rect'`/`'ellipse'`인 기존 모든 문서의 `extractData`, `printPostData`, 캐시 해시, DOM, PDF 출력은 **한 바이트도 변하지 않는다.**

---

## 4. 선 기하·화살표 순수 함수 명세 (`line-geometry.ts`)

### 4.1 신규 파일 — `packages/layout-element/src/engine/line-geometry.ts`

DOM을 참조하지 않는 순수 엔진 모듈(`pnpm verify:engine-dom-free` 통과 필수).  
배럴 등록: `packages/layout-element/src/engine/index.ts`에 `export * from "./line-geometry";` 추가.

### 4.2 스타일 해석 및 정규화

```ts
export const resolveLineStyle = (style?: FrameLineStyle): ResolvedLineStyle => ({
  strokeWidth: clamp(
    typeof style?.strokeWidth === 'number' && Number.isFinite(style.strokeWidth)
      ? style.strokeWidth
      : DEFAULT_LINE_STROKE_WIDTH_MM,
    MIN_LINE_STROKE_WIDTH_MM,
    MAX_LINE_STROKE_WIDTH_MM,
  ),
  strokeColor:
    typeof style?.strokeColor === 'string' && style.strokeColor.length > 0
      ? style.strokeColor
      : DEFAULT_LINE_STROKE_COLOR,
  strokeStyle: isValidLineStrokeStyle(style?.strokeStyle) ? style.strokeStyle : DEFAULT_LINE_STROKE_STYLE,
  lineCap: isValidLineCap(style?.lineCap) ? style.lineCap : DEFAULT_LINE_CAP,
  startArrow: isValidLineArrowhead(style?.startArrow) ? style.startArrow : DEFAULT_LINE_ARROWHEAD,
  endArrow: isValidLineArrowhead(style?.endArrow) ? style.endArrow : DEFAULT_LINE_ARROWHEAD,
  arrowScale: clamp(
    typeof style?.arrowScale === 'number' && Number.isFinite(style.arrowScale)
      ? style.arrowScale
      : DEFAULT_LINE_ARROW_SCALE,
    MIN_LINE_ARROW_SCALE,
    MAX_LINE_ARROW_SCALE,
  ),
});
```

### 4.3 양 끝점 ↔ 프레임 기하 양방향 변환

```ts
export type LinePointMm = { x: number; y: number };

export type LineFrameRect = {
  left: number;
  top: number;
  width: number;
  height: number;
  /** 정규화된 회전각 [-180, 180) deg (0이면 0) */
  rotation: number;
};

/**
 * 시작점(start) → 끝점(end)으로부터 선 프레임 기하를 계산한다.
 * - 길이가 LINE_MIN_LENGTH_MM 미만이면 시작점 기준 수평(0°) 최소 길이로 클램프.
 * - 회전각은 `normalizeRotationDeg`([-180, 180))와 동일하게 정규화하고, 소수점 2자리 반올림.
 * - left/top/width/height는 소수점 2자리 반올림(기존 InsertController 규약 일치).
 */
export const endpointsToLineFrameRect = (
  start: LinePointMm,
  end: LinePointMm,
  strokeWidthMm: number = DEFAULT_LINE_STROKE_WIDTH_MM,
): LineFrameRect => {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const rawLen = Math.hypot(dx, dy);
  const width = Math.max(LINE_MIN_LENGTH_MM, round2(rawLen));
  const height = Math.max(LINE_MIN_FRAME_HEIGHT_MM, round3(strokeWidthMm));
  const angleDeg = rawLen < 1e-6 ? 0 : normalizeAngleDeg((Math.atan2(dy, dx) * 180) / Math.PI);
  const rotation = Math.abs(angleDeg) < 0.005 ? 0 : round2(angleDeg);
  const cx = (start.x + end.x) / 2;
  const cy = (start.y + end.y) / 2;
  return {
    left: round2(cx - width / 2),
    top: round2(cy - height / 2),
    width,
    height,
    rotation,
  };
};

/**
 * 선 프레임 기하(left, top, width, height, rotationDeg)로부터 부모 로컬 공간의
 * 시작점(start)과 끝점(end)을 복원한다.
 */
export const lineFrameRectToEndpoints = (
  rect: { left: number; top: number; width: number; height: number },
  rotationDeg: number = 0,
): { start: LinePointMm; end: LinePointMm } => {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const rad = (rotationDeg * Math.PI) / 180;
  const halfCos = (rect.width / 2) * Math.cos(rad);
  const halfSin = (rect.width / 2) * Math.sin(rad);
  return {
    start: { x: cx - halfCos, y: cy - halfSin },
    end: { x: cx + halfCos, y: cy + halfSin },
  };
};
```

> **참고:** `normalizeAngleDeg(deg)`는 기존 `affine-transform.ts`의 `normalizeRotation` 함수를 재사용한다(`AGENTS.md` #6 중복 구현 금지).

### 4.4 Shift 키 45° 각도 제약 순수 함수

```ts
export type ConstrainedLineEndpoint = {
  point: LinePointMm;
  /** 스냅된 각도 (deg, 45° 배수: -180, -135, -90, -45, 0, 45, 90, 135) */
  snappedAngleDeg: number;
  /** 스냅 축 분류 — 1D 스마트 가이드 스냅 연동에 사용 */
  axisKind: 'horizontal' | 'vertical' | 'diagonal';
};

/**
 * 앵커(anchor) 기준 커서(target)를 `stepDeg`(기본 45°) 배수 방향으로 투영한다.
 * - 투영 길이 = dot(v, u) (음수 방지를 위해 max(0, dot)).
 * - 수평(0°/±180°)이면 point.y === anchor.y (정확한 부동소수점 동치).
 * - 수직(±90°)이면 point.x === anchor.x (정확한 부동소수점 동치).
 */
export const constrainLineEndpointByAngle = (
  anchor: LinePointMm,
  target: LinePointMm,
  stepDeg: number = LINE_SHIFT_ANGLE_STEP_DEG,
): ConstrainedLineEndpoint => {
  const dx = target.x - anchor.x;
  const dy = target.y - anchor.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) {
    return { point: { x: anchor.x, y: anchor.y }, snappedAngleDeg: 0, axisKind: 'horizontal' };
  }
  const rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const snappedDeg = Math.round(rawDeg / stepDeg) * stepDeg;
  const normMod = ((snappedDeg % 180) + 180) % 180; // 0, 45, 90, 135

  if (normMod === 0) {
    // 수평: y 완전 고정
    return {
      point: { x: target.x, y: anchor.y },
      snappedAngleDeg: snappedDeg,
      axisKind: 'horizontal',
    };
  }
  if (normMod === 90) {
    // 수직: x 완전 고정
    return {
      point: { x: anchor.x, y: target.y },
      snappedAngleDeg: snappedDeg,
      axisKind: 'vertical',
    };
  }
  // 45° 대각선: 단위 벡터에 직교 투영
  const rad = (snappedDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const proj = Math.max(0, dx * ux + dy * uy);
  return {
    point: { x: anchor.x + proj * ux, y: anchor.y + proj * uy },
    snappedAngleDeg: snappedDeg,
    axisKind: 'diagonal',
  };
};
```

### 4.5 선 모양 대시 패턴 & 이중선 공식 (DOM ↔ PDF 공유)

기존 `draw-border.ts`의 대시 비율(`dashed: [3t, 1.5t]`, `dotted: [t, t]`)과 일관성을 유지한다:

```ts
/**
 * 선 모양별 대시 배열 (단위: 호출자 단위 — mm 또는 pt).
 * - 'solid' | 'double': [] (연속선)
 * - 'dashed': [3t, 1.5t]
 * - 'dotted': [t, t]  (lineCap === 'round'이면 [0.01 * t, 2 * t]로 둥근 점 표현)
 * - 'dash-dot': [4t, 1.5t, t, 1.5t]
 */
export const computeLineDashArray = (
  strokeStyle: LineStrokeStyle,
  strokeWidth: number,
  lineCap: LineCap = 'butt',
): number[] => {
  const t = Math.max(strokeWidth, 0.01);
  switch (strokeStyle) {
    case 'dashed':
      return [t * 3, t * 1.5];
    case 'dotted':
      return lineCap === 'round' ? [t * 0.01, t * 2] : [t, t];
    case 'dash-dot':
      return [t * 4, t * 1.5, t, t * 1.5];
    case 'solid':
    case 'double':
    default:
      return [];
  }
};

/**
 * 이중선(`strokeStyle === 'double'`)의 두 평행선 두께와 중심선 오프셋.
 * 전체 시각 두께 = strokeWidth: 상단선(t/3) + 간격(t/3) + 하단선(t/3).
 * 각 평행선의 중심선은 y = cy ± (t/3).
 */
export const computeDoubleLineMetrics = (
  strokeWidth: number,
): { bandWidth: number; offset: number } => {
  const bandWidth = strokeWidth / 3;
  const offset = strokeWidth / 3;
  return { bandWidth, offset };
};
```

### 4.6 끝 화살표 8종 벡터 기하 명세 (DOM ↔ PDF 단일 수학 소스)

프레임 로컬 좌표계(원점 좌상단, x→우, y→하, 중심선 $y = c_y$)에서:
- **끝점(`end`)**: 팁 위치 `tipX = width`, 진행 방향 `dir = +1` (선 본체 → 오른쪽 끝).
- **시작점(`start`)**: 팁 위치 `tipX = 0`, 진행 방향 `dir = -1` (선 본체 → 왼쪽 끝).
- **기준 스케일 단위:** $u = \max(\text{strokeWidth},\ 0.3) \times \text{arrowScale}$ (mm 단위; PDF에서는 `uPt = uMm * MM_TO_PT`).
- 방향 부호 $s = \text{dir} \in \{-1, +1\}$을 사용하면, 팁에서 선 본체 안쪽 방향은 $-s$이다.

```ts
export type ArrowheadPrimitive =
  | {
      kind: 'polygon';
      /** 닫힌 채움 다각형 꼭짓점 목록 */
      points: LinePointMm[];
      /** 선 본체 단축 거리 (mm) */
      trimMm: number;
    }
  | {
      kind: 'polyline';
      /** 열린 스트로크 폴리라인 (triangle-open / bar) */
      points: LinePointMm[];
      /** 스트로크 두께 (mm) */
      strokeWidthMm: number;
      /** 선 본체 단축 거리 (mm) */
      trimMm: number;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      r: number;
      filled: boolean;
      /** filled === false일 때 테두리 스트로크 두께 (mm) */
      strokeWidthMm: number;
      /** 선 본체 단축 거리 (mm) */
      trimMm: number;
    };
```

**8종 화살표 정밀 기하 표** ($u = \max(t, 0.3) \times \text{arrowScale}$, $t = \text{strokeWidth}$, $s = \text{dir} \in \{-1, +1\}$):

| `LineArrowhead` | 프리미티브 | 꼭짓점 / 중심·반지름 (로컬 mm) | `trimMm` (선 본체 단축) | 비고 |
| :--- | :--- | :--- | :--- | :--- |
| `'none'` | `null` | — | `0` | 화살표 없음 |
| `'triangle'` | `polygon` (채움) | 팁 `(tipX, cy)`, 좌익 `(tipX - s·3.2u, cy - 1.4u)`, 우익 `(tipX - s·3.2u, cy + 1.4u)` | `2.6u` | 팁 관통 방지, 밑변 내부 접합 |
| `'triangle-open'` | `polyline` (스트로크, 두께 `t`, `round` join/cap) | `(tipX - s·2.8u, cy - 1.5u)` → `(tipX - s·0.4t, cy)` → `(tipX - s·2.8u, cy + 1.5u)` | `0.8t` | 열린 V 화살표, 팁이 `tipX`에 정확히 닿음 |
| `'stealth'` | `polygon` (채움) | 팁 `(tipX, cy)`, 상익 `(tipX - s·3.6u, cy - 1.5u)`, 오목점 `(tipX - s·2.4u, cy)`, 하익 `(tipX - s·3.6u, cy + 1.5u)` | `2.2u` | InDesign Barbed 스타일 |
| `'circle'` | `circle` (`filled: true`) | `cx = tipX - s·1.3u`, `cy = cy`, `r = 1.3u` | `1.3u` | 원 외곽이 `tipX`에 접함 |
| `'circle-open'` | `circle` (`filled: false`, 스트로크 `t`) | `cx = tipX - s·1.3u`, `cy = cy`, `r = max(0.2, 1.3u - t/2)` | `2.6u - t/2` | 선이 원 외곽 경계에서 멈춤(내부 미관통) |
| `'diamond'` | `polygon` (채움) | 앞 `(tipX, cy)`, 상 `(tipX - s·1.8u, cy - 1.3u)`, 뒤 `(tipX - s·3.6u, cy)`, 하 `(tipX - s·1.8u, cy + 1.3u)` | `3.2u` | 팁이 `tipX`에 접함 |
| `'bar'` | `polyline` (스트로크, 두께 `t`, `butt` cap) | `(tipX - s·t/2, cy - 1.8u)` → `(tipX - s·t/2, cy + 1.8u)` | `t/2` | 수직 막대 외곽이 `tipX`에 일치 |

### 4.7 선 본체 트리밍 계산

```ts
export const computeTrimmedLineSegmentMm = (
  widthMm: number,
  startTrimMm: number,
  endTrimMm: number,
): { x1: number; x2: number } | null => {
  const x1 = startTrimMm;
  const x2 = widthMm - endTrimMm;
  if (x2 <= x1 + 1e-4) return null; // 선이 너무 짧으면 본체 스트로크 생략
  return { x1, x2 };
};
```

---

## 5. 엔진 통합 (`FrameEngine`·`overlay-filter.ts`·`PrintPostData`)

### 5.1 `packages/layout-element/src/engine/ellipse-geometry.ts`

- `normalizeFrameShape` (33행): `'line'`도 통과하도록 1줄 수정:
  ```ts
  export const normalizeFrameShape = (shape: FrameShape | undefined): FrameShape | undefined =>
    shape === 'ellipse' || shape === 'line' ? shape : undefined;
  ```

### 5.2 `packages/layout-element/src/engine/frame-engine.ts`

1. **`_normalizeOptionalFields(d)`**:
   - `_normalizeShapeField(d)` 다음 줄에 `normalized = this._normalizeLineStyleField(normalized);` 추가.
   - `_normalizeLineStyleField(d: FrameData): FrameData`:
     ```ts
     private _normalizeLineStyleField(d: FrameData): FrameData {
       if (d.shape !== 'line') {
         if (!('lineStyle' in d)) return d;
         const { lineStyle: _omitted, ...rest } = d;
         return rest;
       }
       const normalized = normalizeLineStyle(d.lineStyle);
       if (normalized === undefined) {
         if (!('lineStyle' in d)) return d;
         const { lineStyle: _omitted, ...rest } = d;
         return rest;
       }
       return { ...d, lineStyle: normalized };
     }
     ```
2. **Getter / Setter 추가**:
   - `get isLine(): boolean { return this._data.shape === 'line'; }`
   - `get lineStyle(): FrameLineStyle | undefined { return this._data.lineStyle; }`
   - `get resolvedLineStyle(): ResolvedLineStyle { return resolveLineStyle(this._data.lineStyle); }`
   - `set lineStyle(value: FrameLineStyle | undefined)`: `this._data` 갱신 + `_normalizeLineStyleField` 적용 + `_bumpSelfGeneration()`.
3. **`data` setter 캐시 무효화 트리거**:
   - shape 변경 비교를 `(old.shape ?? 'rect') !== (d.shape ?? 'rect')`로 일반화.
   - `JSON.stringify(old.lineStyle) !== JSON.stringify(normalizeLineStyle(d.lineStyle))` 추가.
4. **`printPostData` getter**:
   - `this.isLine`인 경우:
     - `const resolved = this.resolvedLineStyle;`
     - `const lineColor = this._colorRegistry.getCMYKColor(resolved.strokeColor);`
     - `PrintPostData<FrameData>`에 `color: lineColor`를 설정하고 `backgroundColor` / `backgroundOpacity`는 생략.
     - 자식은 순회하지 않음 (`shape === 'line'`은 순수 벡터 리프).
   - `this.isLine === false`인 경우 기존 경로 100% 불변 (byte-identity).

### 5.3 `packages/layout-element/src/engine/overlay-filter.ts`

1. `WrapModeCandidate` 인터페이스에 `readonly shape?: FrameShape;` 추가 (`FrameEngine`과 `TransientOverlay` 모두 `shape` 노출).
2. `getOverlayWrapMode(candidate)` 최상단에 1줄 추가:
   ```ts
   if (candidate.shape === 'line') return 'none';
   ```
3. `packages/layout-element/src/engine/transient-overlay.ts`: `TransientOverlay`에 `shape?: FrameShape` 필드가 이미 존재(타원 구현 시 추가)하므로 자동 충족되는지 확인하고, 누락 시 `shape: source.shape` 전달.

### 5.4 `packages/layout-element/src/engine/index.ts` & `src/types/index.ts`

- `src/engine/index.ts`: `export * from "./line-geometry";`
- `src/types/layout/index.ts`: `frame.type.ts`가 이미 `export *`이므로 신규 타입(`LineStrokeStyle`, `LineCap`, `LineArrowhead`, `FrameLineStyle`, `ResolvedLineStyle`) 자동 노출 확인.

---

## 6. DOM 렌더링 & 2-엔드포인트 핸들 명세 (`frame.element.ts`)

대상 파일: `packages/layout-element/src/components/layout/frame.element.ts`

### 6.1 상태·프로퍼티·직렬화

1. Private 필드:
   - `private _lineStyle: FrameLineStyle | undefined = undefined;`
   - `private _lineOverlayEl: SVGSVGElement | null = null;`
2. `data` setter (1282행 근처):
   - `this._shape = normalizeFrameShape(data.shape);`
   - `this._lineStyle = this._shape === 'line' ? normalizeLineStyle(data.lineStyle) : undefined;`
3. `_rawData()` (1758 / 1806행 근처):
   - `...(this._shape !== undefined && { shape: this._shape }),`
   - `...(this._shape === 'line' && this._lineStyle !== undefined && { lineStyle: this._lineStyle }),`
4. 공개 getter / setter:
   - `get lineStyle(): FrameLineStyle | undefined`
   - `set lineStyle(value: FrameLineStyle | undefined)`:
     - 정규화 후 `this._lineStyle` 및 `this._engine.lineStyle` 동기화.
     - **`strokeWidth` 변경 시 중심선 고정 보정 (D2):**
       - `newHeight = Math.max(LINE_MIN_FRAME_HEIGHT_MM, round3(resolved.strokeWidth))`
       - `oldHeight = this.height`
       - `if (this._shape === 'line' && this.position === 'absolute' && Math.abs(newHeight - oldHeight) > 1e-4)`:
         - `this.top = round2(this.top + (oldHeight - newHeight) / 2);`
         - `this.height = newHeight;`
     - `this.layout()` 호출 및 `EditManager`에 `'lineStyle'` `framePropertyChange` 알림.
   - `shape` setter: `this._shape` 변경 시 핸들 재생성(`_ensureResizeHandles()`) 및 오버레이 정리.

### 6.2 단일 SVG 선 오버레이 (`_renderLineOverlay`)

`_renderBorder()` 최상단(1073행 `_shape === 'ellipse'` 분기 바로 앞 또는 뒤)에 추가:

```ts
if (this._shape === 'line') {
  this._renderLineOverlay(ppm, colorRegistry);
  return;
}
if (this._lineOverlayEl) {
  this._lineOverlayEl.remove();
  this._lineOverlayEl = null;
}
```

`_renderLineOverlay(ppm, colorRegistry)` 구현 계약:
1. 기존 4-div 테두리(`_borderEls`), 둥근 오버레이(`_roundedBorderEl`), 타원 오버레이(`_ellipseOverlayEl`) 모두 제거, `:host` 배경색 투명 처리(`this.style.backgroundColor = ''`), `data-line-shape` 속성 설정(CSS에서 기본 사각 placeholder 점선 외곽선 숨김 용도).
2. `<svg data-line-overlay>`를 Shadow DOM에 생성/재사용:
   - 스타일: `position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; z-index: ${Z_INDEX_FRAME_BORDER};`
   - `viewBox="0 0 ${wMm} ${hMm}"` (mm 좌표계를 그대로 사용해 엔진 순수 함수 `computeArrowheadGeometry` 출력을 변환 없이 직접 삽입!).
   - `preserveAspectRatio="none"` 금지 — `width="${wPx}" height="${hPx}"`와 `viewBox="0 0 ${wMm} ${hMm}"`이 동일 비율(`ppm`)이므로 왜곡 없음.
3. **투명 히트 영역 `<line>`** (맨 아래):
   - `x1="0" y1="${cy}" x2="${wMm}" y2="${cy}"`
   - `stroke="transparent"`
   - `stroke-width="${Math.max(resolved.strokeWidth, LINE_DOM_HIT_STROKE_MIN_PX / ppm)}"`
   - `style="pointer-events: stroke; cursor: move;"`
   - 이로써 0.3mm(~1px) 가는 선도 마우스로 쉽게 클릭·선택·이동 가능하며 `composedPath()`에 `<x-layout-frame>`이 포함된다.
4. **화살표 기하 계산**:
   - `startPrim = computeArrowheadGeometry(resolved.startArrow, resolved.strokeWidth, resolved.arrowScale, 0, cy, -1)`
   - `endPrim = computeArrowheadGeometry(resolved.endArrow, resolved.strokeWidth, resolved.arrowScale, wMm, cy, +1)`
   - `seg = computeTrimmedLineSegmentMm(wMm, startPrim?.trimMm ?? 0, endPrim?.trimMm ?? 0)`
5. **선 본체 렌더링** (`seg !== null`일 때):
   - `cssColor = colorRegistry.getCSSColor(resolved.strokeColor)`
   - `resolved.strokeStyle === 'double'`이면:
     - `const { bandWidth, offset } = computeDoubleLineMetrics(resolved.strokeWidth);`
     - 평행 `<line>` 2개: `y = cy - offset`, `y = cy + offset`, 각각 `stroke-width="${bandWidth}"`, `stroke-linecap="${resolved.lineCap}"`.
   - 그 외(`solid`/`dotted`/`dashed`/`dash-dot`):
     - 단일 `<line>` `x1="${seg.x1}" y1="${cy}" x2="${seg.x2}" y2="${cy}"`, `stroke="${cssColor}"`, `stroke-width="${resolved.strokeWidth}"`, `stroke-linecap="${resolved.lineCap}"`.
     - `dash = computeLineDashArray(resolved.strokeStyle, resolved.strokeWidth, resolved.lineCap)` → 비어있지 않으면 `stroke-dasharray="${dash.join(' ')}"`.
6. **화살표 프리미티브 렌더링** (`startPrim`, `endPrim`):
   - `kind === 'polygon'` → `<polygon points="..." fill="${cssColor}" stroke="none" />`
   - `kind === 'polyline'` → `<polyline points="..." fill="none" stroke="${cssColor}" stroke-width="${prim.strokeWidthMm}" stroke-linecap="round" stroke-linejoin="round" />` (단, `bar`는 `stroke-linecap="butt"`)
   - `kind === 'circle'` → `<circle cx="${prim.cx}" cy="${prim.cy}" r="${prim.r}" fill="${prim.filled ? cssColor : 'none'}" stroke="${prim.filled ? 'none' : cssColor}" stroke-width="${prim.filled ? 0 : prim.strokeWidthMm}" />`
7. **선택 상태 시각 표시**:
   - `:host([selected])`일 때 사각 바운딩 박스 대신 얇은 파란 중심 가이드선(`<line data-line-selection-guide stroke="#1a73e8" stroke-width="${1 / ppm}" opacity="0.6" />`)을 표시해 선택 여부를 명확히 인지시킨다.

### 6.3 2-엔드포인트 핸들 (`_ensureResizeHandles`)

`frame.element.ts:756` `_ensureResizeHandles()`:
- `this._shape === 'line'`이면 기존 8개 핸들을 제거하고 **2개 핸들**만 생성:
  - `data-handle="start"`
  - `data-handle="end"`
- `this._shape !== 'line'`이면 기존 8개 핸들(`top`, `bottom`, `left`, `right`, `nw`, `ne`, `sw`, `se`) 유지.
- Shadow DOM CSS 추가:
  ```css
  .resize-handle[data-handle="start"] {
    left: -5px;
    top: 50%;
    transform: translateY(-50%);
    border-radius: 50%;
    cursor: crosshair;
  }
  .resize-handle[data-handle="end"] {
    right: -5px;
    top: 50%;
    transform: translateY(-50%);
    border-radius: 50%;
    cursor: crosshair;
  }
  :host([data-line-shape]) {
    border: none !important;
    outline: none !important;
  }
  ```
- `:host([selected][data-line-shape]) .resize-handle`이 `display: block`으로 표시되도록 기존 선택 핸들 CSS 규칙과 연동한다.

---

## 7. 편집 인터랙션 명세 (`InsertController`·`LayoutEditController`·Shift 제약·스냅)

### 7.1 `InsertType` 확장 — `packages/layout-element/src/types/edit/insert.type.ts`

```ts
export type InsertType = 'frame' | 'text' | 'text-frame' | 'image' | 'table' | 'line';
```

### 7.2 `InsertController` — `packages/layout-element/src/edit/insert-controller.ts`

1. **상태 추가**:
   - `private _linePreviewSvg: SVGSVGElement | null = null;`
   - `private _shiftKey = false;`
   - `private _lineStartContainerMm: LinePointMm | null = null;`
   - `private _lineEndContainerMm: LinePointMm | null = null;`
   - `private _lineContainer: LayoutPageElement | LayoutFrameElement | LayoutTableCellElement | null = null;`
   - `private _boundOnKeyUp: (event: KeyboardEvent) => void;`

2. **`startDrag(event)` (`this._mode.type === 'line'`)**:
   - 시작 컨테이너 탐색: `_resolveInsertContainer`에서 **`shape === 'line'`인 프레임은 컨테이너 후보에서 제외** (D8).
   - `this._shiftKey = event.shiftKey`.
   - `this._manager.snapEnabled`이면 `snapAbsoluteInsertStart`로 시작점 `startMm` 스냅 + 스마트 가이드 표시.
   - `this._lineContainer = startContainer`, `this._lineStartContainerMm = startMm`, `this._lineEndContainerMm = startMm`.
   - 사각 div 프리뷰 대신 고정 위치 풀-뷰포트 SVG 프리뷰(`_createLinePreview()`) 생성 (`position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: ${Z_INDEX_INSERT_PREVIEW};`).
   - `document.addEventListener('keyup', this._boundOnKeyUp)` 등록 (`_cleanup()`에서 해제).

3. **`_onMouseMove(event)` & Shift 실시간 반영 (`_onKeyDown`/`_onKeyUp`)**:
   - `_onMouseMove`: `this._shiftKey = event.shiftKey` 갱신 후 `type === 'line'`이면 `_updateLinePreview()` 호출.
   - `_onKeyDown` / `_onKeyUp`: `event.key === 'Shift'`이고 `this._isDragging && this._mode?.type === 'line'`이면 `this._shiftKey = (event.type === 'keydown')`로 갱신 후 즉시 `_updateLinePreview()` 호출.

4. **`_updateLinePreview()` (Shift + 스마트 가이드 스냅 통합)**:
   - 현재 마우스 `(_currentClientX, _currentClientY)`를 `this._lineContainer` 로컬 mm 좌표 `rawEndMm`으로 변환.
   - **Step 1 (Shift 각도 제약):**
     - `this._shiftKey === true`이면 `const constrained = constrainLineEndpointByAngle(startMm, rawEndMm, LINE_SHIFT_ANGLE_STEP_DEG);`
     - `endMm = constrained.point`, `axisKind = constrained.axisKind`.
     - `this._shiftKey === false`이면 `endMm = rawEndMm`, `axisKind = null`.
   - **Step 2 (스마트 가이드 스냅, `this._manager.snapEnabled`일 때):**
     - `const snapped = snapAbsoluteInsertStart(endMm, ctx.candidates, thresholdMm, ctx.parentOffsetInPage);`
     - `axisKind === null` (자유 각도): `endMm = { x: snapped.x, y: snapped.y }`, `guides = snapped.activeGuides`.
     - `axisKind === 'horizontal'`: `endMm = { x: snapped.x, y: startMm.y }` (수평 y 보존, x만 스냅), `guides = snapped.activeGuides.filter(g => g.axis === 'vertical')`.
     - `axisKind === 'vertical'`: `endMm = { x: startMm.x, y: snapped.y }` (수직 x 보존, y만 스냅), `guides = snapped.activeGuides.filter(g => g.axis === 'horizontal')`.
     - `axisKind === 'diagonal'`: 45° 정밀도 유지를 위해 스냅 미적용, `guides = []`.
     - `ctx.pageEl?.setSmartGuides(guides)`.
   - `this._lineEndContainerMm = endMm` 저장.
   - `startScreen = _containerMmToScreenPoint(container, startMm.x, startMm.y)`, `endScreen = _containerMmToScreenPoint(container, endMm.x, endMm.y)`로 SVG `<line>`과 양끝 원형 마커(반지름 3px, `#1a73e8`) 업데이트.

5. **`_finishInsert()` (`mode.type === 'line'`)**:
   - **중요:** 기존 206행의 `previewRect.width <= 1 || previewRect.height <= 1` 가드를 **선 모드에서는 건너뛴다** (수평선은 height=0, 수직선은 width=0이므로!). 대신 `_onMouseUp`의 유클리드 거리 `>= DRAG_THRESHOLD` 및 `Math.hypot(endMm.x - startMm.x, endMm.y - startMm.y) >= LINE_MIN_LENGTH_MM`으로 검증한다.
   - `const rect = endpointsToLineFrameRect(startMm, endMm, DEFAULT_LINE_STROKE_WIDTH_MM);`
   - `FrameData` 생성:
     ```ts
     const frameData: FrameData = {
       id: genUuid(),
       type: 'frame',
       shape: 'line',
       position: 'absolute',
       left: rect.left,
       top: rect.top,
       width: rect.width,
       height: rect.height,
       ...(rect.rotation !== 0 && { rotation: rect.rotation }),
       zIndex: this._getNextZIndex(container),
     };
     ```
   - `container.appendChildData(frameData)` 후 `'insert'` 이벤트 디스패치 (`type: 'line'`, `position: 'absolute'`, `left/top/width/height` 전달).

### 7.3 `frame-geometry-strategy.ts` — 엔드포인트 드래그 순수 함수

파일: `packages/layout-element/src/edit/frame-geometry-strategy.ts`

```ts
export type LineEndpointHandle = 'start' | 'end';

export type ResizeHandle =
  | 'top' | 'bottom' | 'left' | 'right'
  | 'nw' | 'ne' | 'sw' | 'se'
  | LineEndpointHandle;

export const isLineEndpointHandle = (handle: ResizeHandle): handle is LineEndpointHandle =>
  handle === 'start' || handle === 'end';

export type LineEndpointComputeInput = {
  handle: LineEndpointHandle;
  /** 드래그 시작 시 고정되는 반대쪽 끝점 (부모 로컬 mm) */
  anchorPoint: LinePointMm;
  /** 현재 포인터 위치 (부모 로컬 mm) */
  pointerPoint: LinePointMm;
  strokeWidthMm: number;
  shiftKey: boolean;
  snapEnabled: boolean;
  thresholdMm: number;
  snapPoint?: (
    point: LinePointMm,
    thresholdMm: number,
  ) => { x: number; y: number; guides: ActiveSmartGuide[] };
};

export type LineEndpointComputeResult = LineFrameRect & {
  guides: ActiveSmartGuide[];
};
```

`computeLineEndpointGeometry(input)`:
1. `input.shiftKey`이면 `constrainLineEndpointByAngle(anchorPoint, pointerPoint, LINE_SHIFT_ANGLE_STEP_DEG)` 적용.
2. `input.snapEnabled && input.snapPoint`이면 §7.2 Step 2와 동일한 2D/1D 축별 스냅 규칙 적용.
3. `handle === 'start'`이면 `(movedPoint, anchorPoint)`, `handle === 'end'`이면 `(anchorPoint, movedPoint)` 순서로 `endpointsToLineFrameRect(..., input.strokeWidthMm)` 호출.
4. 계산된 `{ left, top, width, height, rotation, guides }` 반환.

### 7.4 `LayoutEditController` — `packages/layout-element/src/edit/layout-edit-controller.ts`

1. `_getResizeHandle()` (5481행): `data-handle="start"` / `data-handle="end"`도 `ResizeHandle`로 인식.
2. 리사이즈 시작 시 `isLineEndpointHandle(handle) && frame.shape === 'line'`:
   - `const { start, end } = lineFrameRectToEndpoints({ left: frame.left, top: frame.top, width: frame.width, height: frame.height }, frame.rotation);`
   - `anchorPoint = handle === 'start' ? end : start;` 저장.
   - `document.addEventListener('keydown'/'keyup')`로 드래그 중 Shift 전환 즉시 반영.
3. 드래그 중(`_onResizeMove`):
   - 포인터를 부모 컨테이너 로컬 mm 좌표로 변환(`screenPointToContainerMm`).
   - `computeLineEndpointGeometry(...)` 호출 → `frame.left`, `frame.top`, `frame.width`, `frame.height`, `frame.rotation` 실시간 갱신 + `pageEl.setSmartGuides(result.guides)`.
4. 드래그 완료(`_onResizeUp`):
   - 스마트 가이드 클리어, `frame.layout()` 확정, 단일 `layoutResize` 이벤트 발행 (호스트 Undo 1스텝).
5. **Reparent 대상 제외**: `_findDropContainer` 등에서 `candidate.shape === 'line'`이면 드롭 대상 컨테이너에서 제외 (D8).

---

## 8. PDF 렌더링 명세 (`@publix/imaging` + `apps/pdf-gen`)

### 8.1 신규 파일 — `packages/imaging/src/pdf/draw-line.ts`

배럴 등록: `packages/imaging/src/pdf/index.ts`에 `export * from './draw-line.js';` 추가.

#### 타입 정의

```ts
export type PdfLineStrokeStyle = 'solid' | 'dotted' | 'dashed' | 'dash-dot' | 'double';
export type PdfLineCap = 'butt' | 'round' | 'square';
export type PdfLineArrowhead =
  | 'none'
  | 'triangle'
  | 'triangle-open'
  | 'stealth'
  | 'circle'
  | 'circle-open'
  | 'diamond'
  | 'bar';

export type DrawLineConfig = {
  /** 선 프레임 절대 mm rect (`PrintPostData.rect`) */
  rect: { x: number; y: number; width: number; height: number };
  /** 선 색상 CMYK (0~255) */
  color: CMYKColor;
  /** 선 굵기 (mm) */
  strokeWidth: number;
  /** 선 모양 */
  strokeStyle: PdfLineStrokeStyle;
  /** 선 끝 처리 */
  lineCap: PdfLineCap;
  /** 시작점(P1) 화살표 */
  startArrow: PdfLineArrowhead;
  /** 끝점(P2) 화살표 */
  endArrow: PdfLineArrowhead;
  /** 화살표 크기 배율 */
  arrowScale: number;
  /** 프레임 회전각 (deg, y-down CW+) */
  rotation?: number;
};
```

#### PDF 좌표 변환 & 연산자 규약

기존 `draw-background.ts` / `draw-border.ts`와 **100% 동일한 CTM**을 사용해 y-down 로컬 좌표 `(0..widthPt, 0..heightPt)` 안에서 그린다:

```ts
const pageHeight = page.getHeight();
const xPt = rect.x * MM_TO_PT;
const yPt = rect.y * MM_TO_PT;
const wPt = rect.width * MM_TO_PT;
const hPt = rect.height * MM_TO_PT;
const cxPt = wPt / 2;
const cyPt = hPt / 2;
const tPt = strokeWidth * MM_TO_PT;
const rot = rotation ?? 0;

// 1. 그래픽 상태 저장 + 로컬 y-down 좌표계 진입 (회전 중심 = 프레임 중심)
//    주의: draw-border.ts의 회전 CTM과 동일하게, 중심 이동 → 회전 → 역이동 → y-flip 순서로
//    로컬 (0, 0) = 좌상단, (wPt, hPt) = 우하단, (0, cyPt) → (wPt, cyPt) = 수평 중심선이 되도록 한다.
ops.push(pushGraphicsState());
ops.push(translate(xPt + cxPt, pageHeight - (yPt + cyPt)));
if (rot !== 0) {
  ops.push(rotateDegrees(-rot));
}
ops.push(scale(1, -1));
ops.push(translate(-cxPt, -cyPt));
```

> **부호 검산 (반드시 확인):**
> 로컬 점 $(x_l, y_l)$에 위 CTM을 적용하면:
> 1. `translate(-cx, -cy)` → $(x_l - c_x,\ y_l - c_y)$
> 2. `scale(1, -1)` → $(x_l - c_x,\ -(y_l - c_y))$
> 3. `rotateDegrees(-rot)` (PDF y-up에서 `-rot`는 시계 방향 회전!) → 로컬 $(+w/2, 0)$이 $(\frac{w}{2}\cos\theta,\ -\frac{w}{2}\sin\theta)$로 이동.
> 4. `translate(x + cx, H - (y + cy))` → PDF y-up 좌표:
>    - $X_{\text{pdf}} = (x + c_x) + \frac{w}{2}\cos\theta$
>    - $Y_{\text{pdf}} = H - \left((y + c_y) + \frac{w}{2}\sin\theta\right)$
> - y-down 페이지 좌표 $(X_{\text{page}}, Y_{\text{page}}) = (X_{\text{pdf}}, H - Y_{\text{pdf}})$로 환원하면:
>   $$P_2 = \left(x + c_x + \frac{w}{2}\cos\theta,\ y + c_y + \frac{w}{2}\sin\theta\right)$$
> - **§2 D2의 공식과 소수점 오차 0으로 완전히 일치한다!**

#### `LineCap` / `LineJoin` / 대시 / 화살표 PDF 연산자

- `LineCap` 매핑 (`pdf-lib` `setLineCap`):
  - `'butt'` → `LineCapStyle.Butt` (`0 J`)
  - `'round'` → `LineCapStyle.Round` (`1 J`)
  - `'square'` → `LineCapStyle.Projecting` (`2 J`)
- 색상: `toPdfCmyk(color)` → `setStrokingCmykColor` (`K`) 및 채움 화살표용 `setFillingCmykColor` (`k`).
- **선 본체** (`seg !== null`):
  - `strokeStyle === 'double'`: `bandWidth = tPt / 3`, `offset = tPt / 3`로 `y = cyPt - offset`, `y = cyPt + offset` 2개 직선 `moveTo`/`lineTo`/`stroke()`.
  - 그 외: `setLineWidth(tPt)`, `setLineCap(...)`, 대시 배열 비어있지 않으면 `setDashPattern(dashPt, 0)` (`d`), `moveTo(x1Pt, cyPt)`, `lineTo(x2Pt, cyPt)`, `stroke()` (`S`).
  - 대시 사용 후 화살표를 그리기 전에 반드시 `setDashPattern([], 0)`으로 대시를 리셋한다! (화살표 테두리가 점선으로 깨지는 버그 방지)
- **화살표 8종** (§4.6 표와 동일 공식, `uPt = Math.max(strokeWidth, 0.3) * arrowScale * MM_TO_PT`):
  - `polygon` (`triangle`, `stealth`, `diamond`): `moveTo(p0)` → `lineTo(p1..pn)` → `closePath()` (`h`) → `setFillingCmykColor` (`k`) → `fill()` (`f`).
  - `polyline` (`triangle-open`, `bar`): `setLineWidth(tPt)`, `setLineCap(Round/Butt)`, `setLineJoin(LineJoinStyle.Round)`, `moveTo` → `lineTo` → `stroke()` (`S`).
  - `circle` (`circle`, `circle-open`): `buildEllipsePdfPathOps(cx - r, cy - r, 2 * r, 2 * r)` (`ellipse-path.ts` 재사용!) → `filled ? fill() : (setLineWidth(tPt) + stroke())`.
- 마지막에 `popGraphicsState()` (`Q`).

### 8.2 `apps/pdf-gen/src/document-pdf/render-pdf.ts` 통합

1. Import 추가: `drawLine` from `@publix/imaging`, `resolveLineStyle` from `layout-element/engine`.
2. **Pass 1 (`drawBackgroundItems`)**:
   - `item.data.type === 'frame'` 분기에서 `if (frameData.shape === 'line') continue;` 추가 (선은 배경 미렌더).
3. **Pass 3 (`drawBorderTextItems`)**:
   - `item.data.type === 'frame'` 분기 최상단에 추가:
     ```ts
     if (frameData.shape === 'line') {
       if (item.color) {
         const resolved = resolveLineStyle(frameData.lineStyle);
         drawLine(page, {
           rect: item.rect,
           color: item.color,
           strokeWidth: resolved.strokeWidth,
           strokeStyle: resolved.strokeStyle,
           lineCap: resolved.lineCap,
           startArrow: resolved.startArrow,
           endArrow: resolved.endArrow,
           arrowScale: resolved.arrowScale,
           ...(item.rotation !== undefined && { rotation: item.rotation }),
         });
       }
       continue;
     }
     ```
   - 기존 `shape !== 'line'` 사각/타원 프레임 경로는 단 한 줄도 수정하지 않는다 (byte-identity).

---

## 9. 에이전트 Ops & DTO (`packages/dto` + `packages/layout-editor`)

### 9.1 `packages/dto/src/agent/layout-op.schema.ts`

1. 스키마 추가/확장:
   ```ts
   export const FrameShapeSchema = z.enum(["rect", "ellipse", "line"]);

   export const LineStrokeStyleSchema = z.enum([
     "solid", "dotted", "dashed", "dash-dot", "double",
   ]);

   export const LineCapSchema = z.enum(["butt", "round", "square"]);

   export const LineArrowheadSchema = z.enum([
     "none", "triangle", "triangle-open", "stealth",
     "circle", "circle-open", "diamond", "bar",
   ]);

   export const FrameLineStyleSchema = z.object({
     strokeWidth: z.number().min(0.05).max(50).optional(),
     strokeColor: z.string().min(1).optional(),
     strokeStyle: LineStrokeStyleSchema.optional(),
     lineCap: LineCapSchema.optional(),
     startArrow: LineArrowheadSchema.optional(),
     endArrow: LineArrowheadSchema.optional(),
     arrowScale: z.number().min(0.5).max(3).optional(),
   });
   ```
2. `FrameSetPropsOpSchema`:
   - `lineStyle: FrameLineStyleSchema.optional()` 추가.
3. `FrameCreateOpSchema`:
   - `type: z.enum(["frame", "text-frame", "image", "table", "line"]).default("frame")`
   - `lineStyle: FrameLineStyleSchema.optional()` 추가.
   - `rotation: z.number().optional()` (이미 존재 여부 확인 후 없으면 추가).
   - 선택 편의 필드 `endpoints: z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() }).optional()` 추가 — 에이전트가 직선을 `(x1, y1) → (x2, y2)`로 직접 생성할 수 있게 지원 (`endpoints` 지정 시 `endpointsToLineFrameRect`로 `rect` + `rotation` 자동 계산).

### 9.2 `packages/dto/src/agent/tool-catalog.ts`

- `layout.frame.create` / `layout.frame.setProps`의 description에 `line` 및 `lineStyle` (선 굵기·색상·모양·끝 처리·화살표) 안내 문구 추가.

### 9.3 `packages/layout-editor/src/lib/editor-commands.ts`

1. `buildFrameData(op: FrameCreateOp)`:
   - `op.type === 'line'` 또는 `op.shape === 'line'`일 때:
     - `shape: 'line'`, `position: 'absolute'` 설정.
     - `op.endpoints`가 주어지면 `endpointsToLineFrameRect({ x: x1, y: y1 }, { x: x2, y: y2 }, op.lineStyle?.strokeWidth)`로 `left/top/width/height/rotation` 계산.
     - `...(op.lineStyle && { lineStyle: op.lineStyle })`.
2. `applyLayoutOps` → `case 'frame.setProps'`:
   - `op.lineStyle !== undefined` 처리:
     - `prior.lineStyle = frame.lineStyle ? { ...frame.lineStyle } : undefined` (역연산 Undo/Rollback 지원).
     - `frame.lineStyle = { ...frame.lineStyle, ...op.lineStyle }` (부분 패치 병합).

### 9.4 `packages/layout-editor/src/lib/layout-summary.ts`

- `frameKind(frame: FrameData)`: 최상단에 `if (frame.shape === 'line') return 'line';` 추가.
- `packages/dto/src/agent/summary.response.ts`: `FrameSummary.type` 설명/유니온에 `'line'` 반영.

---

## 10. 편집기 UI · 피처 게이팅 · 프레임 트리 · Preflight (`packages/layout-editor`)

### 10.1 피처 게이팅 — `packages/layout-editor/src/components/features/features.ts`

`DTP_INDESIGN_GAP_ANALYSIS.md` §6.3 계약에 따라 기존 신문(CTS) UI에 불필요한 도구가 노출되지 않도록 격리한다:
- `LayoutEditorFeatures`에 `lineTool: boolean;` 추가.
- `NEWSPAPER_PROFILE`: `lineTool: false`
- `DTP_PROFILE`: `lineTool: true`
- `DEFAULT_FEATURES`: `lineTool: true`
- *(참고: `apps/cts/layout`은 현재 `DEFAULT_FEATURES` 기반에 `{ styleAndColorEditing: import.meta.env.DEV }`를 덮어쓰므로, CTS 신문 호스트에서 숨기려면 호스트가 `NEWSPAPER_PROFILE` 또는 `lineTool: false`를 전달하면 된다.)*

### 10.2 좌측 도구바 & 단축키

1. **`packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx`**:
   - `ToolbarMode` 유니온에 `'draw-line'` 추가.
   - `TOOLBAR_ITEMS`에 항목 추가 (`draw-table` 뒤):
     - `{ mode: 'draw-line', label: '선 그리기', shortcutKey: 'L', Icon: Slash }` (또는 대각선 아이콘, `features.lineTool`이 `false`일 때 필터링해 미노출).
2. **`packages/layout-editor/src/components/util/layout-editor-utils.ts`**:
   - `resolveEditState`: `case 'draw-line': return { insertMode: { type: 'line', position: 'absolute' }, layoutEditMode: false, textEditMode: false, imageEditMode: false };`
   - `resolveToolbarModeFromModeState`: `case 'line': return 'draw-line';`
3. **`packages/layout-editor/src/hooks/use-editor-keyboard.ts`**:
   - `modeMap`: `features.lineTool`이 활성일 때 `'KeyL': 'draw-line'` 매핑 추가.
4. **`packages/layout-editor/src/components/toolbar/editor-shortcut-data.ts`**:
   - `'도구 전환'` 카테고리에 `{ keys: ['L'], description: '선 그리기 (Shift: 수평/수직/45°)' }` 추가.
5. **`packages/layout-editor/src/hooks/use-insert-context-menu.ts`**:
   - `openForInsertedElement(element)`: `element instanceof LayoutFrameElement && element.shape === 'line'`이면 역할 선택 팝업을 열지 않고 즉시 반환 (선은 기사/제목/본문 역할이 없음).

### 10.3 선 전용 리본 & 스타일 다이얼로그 UI

1. **커스텀 SVG 아이콘 (`packages/layout-editor/src/icons/`)**:
   - 선 모양 추가 아이콘: `BorderStyleDashDotIcon`, `BorderStyleDoubleIcon` (기존 `BorderStyleSolidIcon`, `BorderStyleDottedIcon`, `BorderStyleDashedIcon`과 동일 규격).
   - 화살표 미리보기 아이콘: `LineArrowheadIcon` (`kind: LineArrowhead`, `direction: 'start' | 'end'` props — 8종 SVG 미니 아이콘, 드롭다운·트리거 공용).
   - `packages/layout-editor/src/icons/index.ts` 배럴에 등록 (`RULES.md#barrels` 준수).

2. **`FrameStyle` / `PartialFrameStyle` 확장 (`frame-style-dialog.tsx` & `layout-editor-utils.ts`)**:
   - `FrameStyle`에 `lineStyle?: FrameLineStyle` (또는 평탄화된 `lineStrokeWidth`, `lineStrokeColor`, `lineStrokeStyle`, `lineCap`, `lineStartArrow`, `lineEndArrow`, `lineArrowScale` — 기존 `FrameStyle`이 `borderColor`/`borderStyle`처럼 평탄화 패턴을 쓰므로 **평탄화 필드**가 다중 선택 혼합(indeterminate) 상태 표현에 일관적이다!):
     - `computeSelectionFrameStyle(layouts)`: 선택된 프레임이 `shape === 'line'`일 때 `resolveLineStyle(frame.lineStyle)`에서 위 7개 필드를 추출.
     - `applyPopoverFrameStyle(selectedLayouts, partial)`: 위 7개 필드 변경 시 `frame.lineStyle = { ...frame.lineStyle, ...patch }` 적용 (중심선 고정은 `frame.lineStyle` setter가 자동 처리).

3. **리본 (`packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx`)**:
   - 선택된 프레임이 모두 `shape === 'line'` (`frameStyle.shape === 'line'`)일 때, 기존 `테두리` / `배경` / `안쪽 여백` 그룹 대신 **선 전용 리본 그룹(`선` + `화살표`)**을 렌더링한다 (별도 서브 컴포넌트 `line-ribbon-controls.tsx`로 분리해 파일 비대화 방지):
     - **선 그룹:**
       - 선 굵기: `RibbonUnitInput` (mm, 범위 `0.05 ~ 50`, step `0.1`)
       - 선 색상: `RibbonColorMenuItems` (기존 CMYK 스와치 드롭다운 재사용)
       - 선 모양: `RibbonComboBox<LineStrokeStyle>` (5종: 실선/점선/파선/일점쇄선/이중선 + 아이콘)
       - 선 끝: `RibbonComboBox<LineCap>` (3종: 평평/둥글게/사각)
     - **화살표 그룹:**
       - 시작 화살표: `RibbonComboBox<LineArrowhead>` (8종 + `LineArrowheadIcon`)
       - 양끝 반전 버튼: `ArrowLeftRight` 아이콘 클릭 시 `startArrow ↔ endArrow` 스왑
       - 끝 화살표: `RibbonComboBox<LineArrowhead>` (8종 + `LineArrowheadIcon`)
       - 화살표 크기: `RibbonUnitInput` (`50% ~ 300%`, 내부 값 `0.5 ~ 3.0`)
     - **위치/크기/회전 그룹**: 기존 `X`, `Y`, `길이(W)`, `각도(rotation)` 그대로 노출 (단, `H` 입력은 `strokeWidth`에 종속되므로 숨김/비활성).
   - **Base UI Select 규칙 준수 (`RULES.md#select`)**: 모든 `Select` / `RibbonComboBox`는 반드시 `items` prop 또는 children 함수로 한글 라벨을 표시한다(raw enum 문자열 노출 금지).

4. **스타일 다이얼로그 (`packages/layout-editor/src/components/dialog/frame-style-dialog.tsx`)**:
   - `shape === 'line'` 프레임 편집 시:
     - 테두리(4면)·배경·모서리 둥글기·안쪽 여백 섹션을 숨기고 **선 스타일 + 화살표 섹션** 표시(리본과 동일 7개 컨트롤 + 실시간 SVG 미리보기 바).

### 10.4 프레임 트리 패널 (`frame-tree-model.ts` · `frame-tree-constants.ts`)

- `FrameTreeContentType`에 `'line'` 추가.
- `deriveContentType(frame: FrameData)`: 최상단에 `if (frame.shape === 'line') return 'line';` 추가.
- `CONTENT_TYPE_LABEL.line = '선'`, `CONTENT_TYPE_ICON.line = Slash` (또는 `Minus`).

### 10.5 Preflight 규칙 연동 (`packages/layout-editor/src/lib/preflight/rules/`)

1. **`color-rules.ts`**:
   - `collectFrameColorNames(entry, ctx)`: `d.shape === 'line'`이면 `resolveLineStyle(d.lineStyle).strokeColor`를 수집 목록에 추가 (`color-missing-swatch`, `color-high-tac`, `color-rgb-direct-value` 자동 적용).
   - `colorHairlineStrokeRule` (`color-hairline-stroke`): `d.shape === 'line'`이면 `resolveLineStyle(d.lineStyle).strokeWidth`가 `ctx.thresholds.minStrokeWidthMm` 미만일 때 경고 발행 (`0 < strokeWidth < minStrokeWidthMm`).
2. **`image-rules.ts`**:
   - `frameEmptyContainerRule` (`frame-empty-container`): `if (d.shape === 'line') continue;` 추가 (선 프레임이 빈 컨테이너 오탐으로 경고되지 않도록).

---

## 11. 패키지 토폴로지 · 빌드 제약 · 사전 승인 사항

```
packages/layout-element  (built dist/ — pnpm build 필요!)
   ├──▶ apps/pdf-gen          (imports layout-element/engine from dist/ + @publix/imaging TS source)
   ├──▶ packages/layout-editor (imports layout-element from dist/ + @publix/dto TS source)
   └──▶ apps/cts/layout       (imports @publix/layout-editor TS source + layout-element from dist/)

packages/imaging         (TS source — 빌드 불필요)
packages/dto             (TS source — 빌드 불필요)
packages/layout-editor   (TS source — 빌드 불필요)
```

- **빌드 게이트:** Work Unit 1~4(`packages/layout-element`) 완료 후, Work Unit 6(`apps/pdf-gen`) 및 Work Unit 8(`packages/layout-editor`)의 `tsc --noEmit`·테스트가 새 타입과 런타임을 참조하려면 **`packages/layout-element`에서 `pnpm build` 실행이 필수**다.
- `pnpm build`는 루트 `AGENTS.md`상 명시적 승인 대상이므로, WU-4 완료 시점(또는 작업 시작 전 일괄) 사용자에게 `packages/layout-element` 빌드 승인을 얻는다. 빌드 전에는 `apps/pdf-gen`/`packages/layout-editor`를 검증 완료로 보고하지 않는다(`AGENTS.md` PLAN IMPLEMENTATION CHECKLIST #2, #4).

---

## 12. 검증 계획 (정의된 완료 — Binding Acceptance Contract)

"기존 테스트가 통과한다"는 신규 코드의 증거가 될 수 없다(`AGENTS.md` #3). 아래 **신규 테스트 파일이 모두 생성·통과**하고, **모든 영향 패키지의 `tsc --noEmit` 및 `verify:engine-dom-free`가 통과**해야 완료다.

### 12.1 신규 테스트 파일 목록 및 필수 검증 항목

| # | 테스트 파일 경로 | 필수 검증 항목 |
| :-: | :--- | :--- |
| 1 | `packages/layout-element/src/engine/line-geometry.test.ts` | - `endpointsToLineFrameRect` ↔ `lineFrameRectToEndpoints` 왕복 정밀도(수평 0°/180°, 수직 ±90°, 대각선 ±45°/±135°, 임의 각도)<br>- `constrainLineEndpointByAngle`: Shift 45° 8방향 스냅, 수평 시 `y === anchor.y` 정확 동치, 수직 시 `x === anchor.x` 정확 동치<br>- `resolveLineStyle` / `normalizeLineStyle`: 기본값 생략, 범위 클램프, round-trip 멱등성<br>- `computeLineDashArray` / `computeDoubleLineMetrics` 수치 검증<br>- `computeArrowheadGeometry` 8종 전체 꼭짓점·반지름·`trimMm` 수치 검증 (`dir = -1` / `+1` 대칭성)<br>- `computeTrimmedLineSegmentMm`: 정상 트리밍 + 짧은 선(`trimStart + trimEnd >= width`) `null` 반환 |
| 2 | `packages/layout-element/src/engine/line-frame.engine.test.ts` | - `FrameEngine` `shape: 'line'` 직렬화(`omit-when-default`), `shape !== 'line'`일 때 `lineStyle` 자동 소거<br>- 기존 비-선 문서 `extractData` / `printPostData` **byte-identity** 검증<br>- `overlay-filter`: `shape === 'line'`의 `getOverlayWrapMode` === `'none'` 및 형제 문단 텍스트 회피 미발생<br>- `FrameEngine.printPostData`: `color` CMYK 해석, `backgroundColor` 미방출 |
| 3 | `packages/layout-element/src/edit/line-edit.test.ts` | - `computeLineEndpointGeometry`: `start`/`end` 각 핸들 드래그 시 반대쪽 앵커 고정 검증, Shift 45° 제약, 1D/2D 스냅 검증<br>- `InsertController`: `type: 'line'` 수평(`dy=0`)·수직(`dx=0`)·대각선 드래그 생성(0-height/0-width 미거부), Shift 누름/뗌 프리뷰 각도 스냅, `position: 'absolute'` 강제<br>- `LayoutFrameElement`: `shape === 'line'`일 때 `<svg data-line-overlay>` 렌더, 2개 핸들(`start`/`end`)만 존재, `strokeWidth` 변경 시 중심 Y 불변 |
| 4 | `packages/imaging/src/pdf/draw-line.test.ts` | - `PDFDocument` 인메모리 스트림에서 실선/점선/파선/일점쇄선/이중선 PDF 연산자(`w`, `d`, `J`, `K`, `k`, `m`, `l`, `S`, `f`, `q`, `cm`, `Q`) 검증<br>- 8종 화살표(`triangle`, `triangle-open`, `stealth`, `circle`, `circle-open`, `diamond`, `bar`) 연산자 및 대시 리셋(`[] 0 d`) 검증<br>- 회전선(`rotation: 45`, `90`, `-30`) CTM 부호 및 끝점 좌표 변환 검증 |
| 5 | `apps/pdf-gen/src/document-pdf/line-frame.test.ts` | - `extractPostData` + `renderPdf` E2E: 수평/수직/대각선 + 화살표 + 이중선 포함 문서 PDF 생성 및 inflate된 컨텐츠 스트림 연산자 검증<br>- 비-선 문서 출력 byte-identity 회귀 검증 |
| 6 | `packages/dto/src/agent/line-op.schema.test.ts` | - `FrameCreateOpSchema` (`type: 'line'`, `endpoints`, `lineStyle`), `FrameSetPropsOpSchema` (`lineStyle`), 범위 초과(`strokeWidth: 0`, `arrowScale: 10`) 거부 검증 |
| 7 | `packages/layout-editor/src/lib/line-editor.test.ts` | - `editor-commands.ts`: `frame.create` (`type: 'line'` + `endpoints`) 생성 및 `frame.setProps` (`lineStyle`) 적용 + 역연산(Undo) 복원<br>- `preflight`: `color-missing-swatch`, `color-hairline-stroke` 선 감지, `frame-empty-container` 선 오탐 미발생<br>- `frame-tree-model`: `deriveContentType` → `'line'` |

### 12.2 최종 검증 커맨드

```bash
# 1. layout-element 엔진 DOM-free 검증 + 타입체크 + 테스트
cd packages/layout-element
pnpm verify:engine-dom-free
pnpm tsc --noEmit
pnpm vitest run src/engine/line-geometry.test.ts src/engine/line-frame.engine.test.ts src/edit/line-edit.test.ts

# 2. (사용자 승인 후) layout-element dist 빌드
pnpm build

# 3. imaging 타입체크 + 테스트
cd ../../packages/imaging
pnpm tsc --noEmit
pnpm vitest run src/pdf/draw-line.test.ts

# 4. pdf-gen 타입체크 + 테스트
cd ../../apps/pdf-gen
pnpm tsc --noEmit
pnpm vitest run src/document-pdf/line-frame.test.ts

# 5. dto 타입체크 + 테스트
cd ../../packages/dto
pnpm tsc --noEmit
pnpm vitest run src/agent/line-op.schema.test.ts

# 6. layout-editor 타입체크 + 테스트
cd ../layout-editor
pnpm tsc --noEmit
pnpm vitest run src/lib/line-editor.test.ts

# 7. 호스트 앱 타입체크 (회귀 확인)
cd ../../apps/cts/layout
pnpm tsc --noEmit
```

---

## 13. 실행 순서 — Work Units

| WU | 범위 | 주요 생성/수정 파일 | 선행 의존 | 완료 게이트 |
| :-: | :--- | :--- | :---: | :--- |
| **WU-1** | 데이터 타입·상수·순수 선 기하/화살표 모듈 | `packages/layout-element/src/constants/defaults.ts`<br>`packages/layout-element/src/types/layout/frame.type.ts`<br>`packages/layout-element/src/types/edit/layout.type.ts`<br>`packages/layout-element/src/types/edit/insert.type.ts`<br>`packages/layout-element/src/engine/ellipse-geometry.ts`<br>`packages/layout-element/src/engine/line-geometry.ts` (신규)<br>`packages/layout-element/src/engine/index.ts`<br>`packages/layout-element/src/engine/line-geometry.test.ts` (신규) | 없음 | `line-geometry.test.ts` 통과 + `verify:engine-dom-free` 통과 |
| **WU-2** | 엔진 통합 (`FrameEngine` · `overlay-filter` · `PrintPostData`) | `packages/layout-element/src/engine/frame-engine.ts`<br>`packages/layout-element/src/engine/overlay-filter.ts`<br>`packages/layout-element/src/engine/line-frame.engine.test.ts` (신규) | WU-1 | `line-frame.engine.test.ts` 통과 + 기존 엔진 테스트 회귀 0 |
| **WU-3** | DOM 렌더링 & 2-엔드포인트 핸들 | `packages/layout-element/src/components/layout/frame.element.ts` | WU-2 | `tsc --noEmit` 통과 (WU-4 테스트에서 통합 검증) |
| **WU-4** | 편집 인터랙션 (`InsertController` · `LayoutEditController` · Shift · 스냅) | `packages/layout-element/src/edit/frame-geometry-strategy.ts`<br>`packages/layout-element/src/edit/insert-controller.ts`<br>`packages/layout-element/src/edit/layout-edit-controller.ts`<br>`packages/layout-element/src/edit/line-edit.test.ts` (신규) | WU-3 | `line-edit.test.ts` 통과 + `packages/layout-element` `tsc --noEmit` 통과 |
| **WU-5** | PDF 선/화살표 드로어 (`@publix/imaging`) | `packages/imaging/src/pdf/draw-line.ts` (신규)<br>`packages/imaging/src/pdf/index.ts`<br>`packages/imaging/src/pdf/draw-line.test.ts` (신규) | WU-1 *(병렬 가능)* | `draw-line.test.ts` 통과 + `packages/imaging` `tsc --noEmit` 통과 |
| **GATE** | **`layout-element` `dist/` 빌드 (사용자 승인 필수)** | `packages/layout-element/dist/*` | WU-4 | `pnpm build` 성공 |
| **WU-6** | PDF 출력 통합 (`apps/pdf-gen`) | `apps/pdf-gen/src/document-pdf/render-pdf.ts`<br>`apps/pdf-gen/src/document-pdf/line-frame.test.ts` (신규) | WU-5, GATE | `line-frame.test.ts` 통과 + `apps/pdf-gen` `tsc --noEmit` 통과 |
| **WU-7** | 에이전트 DTO 스키마 & 카탈로그 (`@publix/dto`) | `packages/dto/src/agent/layout-op.schema.ts`<br>`packages/dto/src/agent/tool-catalog.ts`<br>`packages/dto/src/agent/summary.response.ts`<br>`packages/dto/src/agent/line-op.schema.test.ts` (신규) | WU-1 *(병렬 가능)* | `line-op.schema.test.ts` 통과 + `packages/dto` `tsc --noEmit` 통과 |
| **WU-8** | 편집기 코어 연동 (커맨드·요약·피처·프레임 트리·Preflight) | `packages/layout-editor/src/components/features/features.ts`<br>`packages/layout-editor/src/lib/editor-commands.ts`<br>`packages/layout-editor/src/lib/layout-summary.ts`<br>`packages/layout-editor/src/components/pane/frame-tree-model.ts`<br>`packages/layout-editor/src/components/pane/frame-tree-constants.ts`<br>`packages/layout-editor/src/lib/preflight/rules/color-rules.ts`<br>`packages/layout-editor/src/lib/preflight/rules/image-rules.ts`<br>`packages/layout-editor/src/lib/line-editor.test.ts` (신규) | WU-7, GATE | `line-editor.test.ts` 통과 |
| **WU-9** | 편집기 UI (도구바 `L` · 리본 선/화살표 컨트롤 · 스타일 다이얼로그 · 아이콘) | `packages/layout-editor/src/icons/` (`border-style-dash-dot.icon.tsx`, `border-style-double.icon.tsx`, `line-arrowhead.icon.tsx`, `index.ts`)<br>`packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx`<br>`packages/layout-editor/src/components/toolbar/editor-shortcut-data.ts`<br>`packages/layout-editor/src/hooks/use-editor-keyboard.ts`<br>`packages/layout-editor/src/hooks/use-insert-context-menu.ts`<br>`packages/layout-editor/src/components/util/layout-editor-utils.ts`<br>`packages/layout-editor/src/components/ribbon/line-ribbon-controls.tsx` (신규)<br>`packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx`<br>`packages/layout-editor/src/components/dialog/frame-style-dialog.tsx` | WU-8 | `packages/layout-editor` & `apps/cts/layout` `tsc --noEmit` 통과 |

---

## 14. 문서 갱신 의무

구현 완료 후 다음 문서를 동기화한다:

1. [`docs/DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) — §1 매트릭스 및 §3.2 상태를 **구현 완료**로 갱신하고 본 문서 링크 추가.
2. [`packages/layout-element/docs/ENGINE.md`](../packages/layout-element/docs/ENGINE.md) — `shape: 'line'` 기하·직렬화·오버랩 `'none'` 계약 추가.
3. [`packages/layout-element/docs/EDITING_INSERT.md`](../packages/layout-element/docs/EDITING_INSERT.md) — `InsertType: 'line'`, SVG 프리뷰, Shift 45° 제약 문서화.
4. [`packages/layout-element/docs/EDITING_LAYOUT.md`](../packages/layout-element/docs/EDITING_LAYOUT.md) — 2-엔드포인트 핸들(`start`/`end`) 드래그 및 Shift 제약 문서화.
5. [`packages/layout-editor/docs/FEATURES.md`](../packages/layout-editor/docs/FEATURES.md) — `LayoutEditorFeatures.lineTool` 프로파일 표 반영.
