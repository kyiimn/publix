# ELLIPSE_FRAME_SPEC — 타원(원/타원) 프레임 구현 스펙

> **작성일:** 2026-12-01 · **상태:** 승인 대기 (구현 착수 전)
> **대상 범위:** `packages/layout-element`, `packages/imaging`, `apps/pdf-gen`, `packages/dto`, `packages/layout-editor`
> **출발점:** [DTP_INDESIGN_GAP_ANALYSIS.md](./DTP_INDESIGN_GAP_ANALYSIS.md) §3.2 (기본 도형 — 원/타원)
> **합의된 설계 결정:** 타원 테두리는 **균일 두께 단일 스트로크** (4면 개별 두께/변별 대시 미지원 — §2.3)

이 문서는 구현 에이전트가 검색·재조사 없이 바로 착수할 수 있도록, 전체 소스 구성 조사(2026-12-01 기준)에 근거해 파일 경로·함명·수학 공식·테스트 계약까지 명세한다. 라인 번호는 조사 시점 기준이며 미세하게 이동할 수 있다 — **인접 코드에서 패턴을 확인하고 적용하라.**

---

## 목차

1. [목표와 스코프](#1-목표와-스코프)
2. [핵심 설계 결정 (사전 합의)](#2-핵심-설계-결정-사전-합의)
3. [데이터 계약 — `FrameData.shape`와 직렬화](#3-데이터-계약--framedatashape와-직렬화)
4. [타원 기하 순수 함수 명세 (`ellipse-geometry.ts`)](#4-타원-기하-순수-함수-명세-ellipse-geometryts)
5. [엔진 통합 (`FrameEngine`·텍스트 라인 인셋·오버랩 회피·해시)](#5-엔진-통합)
6. [인쇄 데이터 전파 (`PrintPostData.clipShape`)](#6-인쇄-데이터-전파-printpostdataclipshape)
7. [DOM 렌더링 명세 (`frame.element.ts`·`image.element.ts`)](#7-dom-렌더링-명세)
8. [PDF 렌더링 명세 (`@publix/imaging` + `apps/pdf-gen`)](#8-pdf-렌더링-명세)
9. [에이전트 Ops + 편집기 UI (`packages/dto` + `packages/layout-editor`)](#9-에이전트-ops--편집기-ui)
10. [패키지 토폴로지·빌드 제약·승인 사항](#10-패키지-토폴로지빌드-제약승인-사항)
11. [검증 계획 (정의된 완료)](#11-검증-계획-정의된-완료)
12. [실행 순서 — Work Units](#12-실행-순서--work-units)
13. [문서 갱신 의무](#13-문서-갱신-의무)

---

## 1. 목표와 스코프

### 1.1 목표

`FrameData`에 `shape: 'rect' | 'ellipse'` 옵션을 추가해, **진짜 타원**(직선 구간 없는 연속 곡선 — 정사각형에서는 원) 프레임을 지원한다. borderRadius(코너 원호 + 직선 변 = 알약)와 달리, 타원은 프레임 크기에 내접하는 완전한 타원 경계를 만든다.

지원 표면 — 기존 `borderRadius` 파이프라인(2026-11-27 구현)과 **1:1 패리티**:

| 표면 | borderRadius 선례 | 타원 확장 |
|---|---|---|
| 배경 둥근 클리핑 | `:host` CSS `border-radius` / PDF `buildRoundedRectPdfPathOps` | DOM SVG 배경 오버레이 / PDF `buildEllipsePdfPathOps` |
| 테두리 | DOM 둥근 오버레이 div / PDF 중심선 스트로크 | DOM SVG ellipse stroke / PDF 타원 중심선 스트로크 |
| 이미지 클리핑 | `ImageEngine.contentCornerRadii` → `clipBorderRadius` → DOM `border-radius` / PDF clip | `clipShape` → DOM `clip-path: ellipse()` / PDF 타원 clip |
| 내부 텍스트 라인 인셋 | `computeCornerLineInsetsMm` (ENGINE.md §20.2–20.3) | `computeEllipseLineInsetsMm` |
| 외부 텍스트 오버랩 회피 | `computeRoundedRectOverlaySpanMm` | `computeEllipseOverlaySpanMm` |
| contour 픽셀 판정 | `isPointInsideRoundedRectMm` | `isPointInsideEllipseMm` |
| 캐시 해시 | `toCornerRadiusHashKey` (`,cr:`) | 타원 파라미터 키 |

### 1.2 In scope

- `FrameData.shape` 데이터 모델 + 직렬화 (omit-when-undefined, byte-identity)
- 엔진 순수 기하 모듈 + 프레임/문단/오버랩 통합 + 캐시 해시
- `PrintPostData.clipShape` 전파 (엔진 → pdf-gen)
- DOM 렌더 (배경·테두리·이미지 클립·placeholder 외곽선)
- `@publix/imaging` 타원 PDF 패스 + `drawBackground`/`drawBorder` 확장
- `apps/pdf-gen` `render-pdf.ts`/`overlay-image.ts` 소비
- 에이전트 op (`frame.setProps`/`frame.create`에 `shape`) + 편집기 UI (스타일 다이얼로그·리본·커맨드)
- 위 전부에 대한 테스트 (신규 + 기존 회귀)

### 1.3 Out of scope (후속 작업 — 이 스펙의 완료 조건에 포함하지 않는다)

- **삽입 모드(InsertController) `ellipse` 도구** — `InsertMode`는 `packages/layout-element/src/types/edit/insert.type.ts:22`에 정의된다. 후속 별도 스펙. 이 스펙 완료 후 에이전트 op `frame.create` + `shape: 'ellipse'`로 타원 프레임 생성은 즉시 가능하다.
- 타원 경계 기반 텍스트 회피의 외부 확장(회피 여백 타원 근사 이상의 정밀 오프셋), 회전 타원 오버랩 쿼드 정밀 판정(§5.4 제약 참조)
- `DTP_INDESIGN_GAP_ANALYSIS.md` §3.2의 직선(Line) 도구

### 1.4 전제 조건 (착수 전 승인 — 루트 AGENTS.md)

1. **`packages/layout-element/` 수정 승인** — "Require approval for `packages/layout-element/`" 규칙. 이 스펙의 실행 자체가 그 승인의 근거가 된다(사용자가 이 스펙 실행을 지시하면 승인된 것으로 간주).
2. **`layout-element` `pnpm build` 승인** — §10 토폴로지 참조. pdf-gen/layout-editor가 새 타입을 보려면 dist 재빌드가 필요하다. 빌드는 "explicit request only"이므로 Work Unit 6~7 착수 전에 명시적으로 요청한다.

---

## 2. 핵심 설계 결정 (사전 합의)

아래 5가지는 토론에서 확정된 결정이다. 구현 중 재논의 금지.

### 2.1 "프레임 옵션" 방식 — 새 엘리먼트/엔진 타입 금지

타원은 **기존 `FrameData`의 옵션**이다. `<x-layout-ellipse>` 같은 별도 엘리먼트, 별도 엔진 클래스, 별도 오버랩 파이프라인을 만들지 않는다. 회전·zIndex·lockup·마스터 투영·걸침·스냅·선택·Undo는 프레임 기반 시스템이 그대로 소유한다(타원의 AABB는 사각 프레임 rect와 동일하므로 스냅·선택·오버랩 AABB·리사이즈 전부 무수정).

### 2.2 `shape`는 `borderRadius`와 별개의 이산 필드

- `borderRadius`(mm 수치)는 **알약/코너 라운딩** 전용으로 그대로 유지한다. 타원을 borderRadius 값으로 표현하지 않는다(비정사각형에서 기하적으로 불가능 — 코너 원호 + 직선 변만 만들 수 있음).
- `shape: 'ellipse'`는 **경계 자체를 타원으로 교체**한다.

### 2.3 타원 테두리 = 균일 두께 단일 스트로크 (사용자 합의)

타원 테두리는 **하나의 닫힌 스트로크**다:

- **유효 스트로크 두께** — 4면 필드(`borderTop/Right/Bottom/LeftWidth`) 중 **최댓값**을 쓴다:

  ```
  effectiveEllipseStrokeWidthMm =
    max(borderTopWidth, borderRightWidth, borderBottomWidth, borderLeftWidth)
  ```

  근거: "설정한 두께 이하로는 보이지 않는다"보다 "설정한 최대 두께가 항상 보인다"가 파괴적이지 않다. 이 공식은 **엔진 getter 단일 소스**(§5.1-3)로 정의하고 DOM/PDF가 소비만 한다. 4면이 전부 0이면 테두리 없음.

- **면별 개별 두께·변별 점선/파선은 미지원** — 닫힌 곡선에 "위변만 두껍게/윗변만 파선"이 기하적으로 성립하지 않는다. `borderStyle`(`'solid'|'dotted'|'dashed'`)은 **전체 둘레에 균일 적용**한다.
- **스트로크 중심선** — 외곽 타원에서 스트로크 두께 t의 절반만큼 축을 줄인 내부 타원을 중심선으로 스트로크한다(스토로크가 프레임 경계 안팎으로 t/2씩 걸침 — rect 균일 테두리의 중심선 개념과 동일, `draw-border.ts:258-282` 참조):

  ```
  중심선 타원: rx_c = max(0, rx − t/2), ry_c = max(0, ry − t/2)
  ```

### 2.4 `shape === 'ellipse'`이면 `borderRadius`는 소비되지 않는다 (데이터는 보존)

정규화 단계에서 borderRadius를 소거하지 않는다(rect 복귀 시 원래 값 복원). **모든 소비 지점(렌더·기하·해시·클립)에서 `shape === 'ellipse'`이면 borderRadius를 무시**한다. 이 우선순위 규칙을 각 소비 지점 주석에 명시한다.

### 2.5 DOM 렌더링 = 단일 SVG 오버레이

배경·테두리·placeholder 외곽선을 **하나의 `<svg data-ellipse-overlay>`**로 그린다(§7.3). CSS `clip-path`를 `:host`에 직접 걸지 않는다 — 리사이즈 핸들(-4px)·스레드 포트(-5px)가 `:host` 바깥으로 돌출되므로 클리핑되면 안 된다(`frame.element.ts:705-708`의 overflow 불가 근거와 동일).

---

## 3. 데이터 계약 — `FrameData.shape`와 직렬화

### 3.1 타입 정의 — `packages/layout-element/src/types/layout/frame.type.ts`

`FrameBorderRadius` 타입(36-43행) 뒤에 추가:

```ts
/**
 * 프레임 외곽 경계 형태.
 * - `'rect'` (기본값, 생략): 사각형 — 기존 동작 (borderRadius로 코너 둥글기)
 * - `'ellipse'`: 프레임 크기에 내접하는 타원 (정사각형이면 원)
 *
 * **omit-when-undefined 직렬화 계약**: `'rect'`/생략은 키를 방출하지 않는다.
 * `shape === 'ellipse'`이면 borderRadius(코너 둥글기)는 소비되지 않는다(데이터 보존).
 */
export type FrameShape = 'rect' | 'ellipse';
```

`FrameData`의 `borderRadius?: FrameBorderRadius`(222행) **바로 뒤에** 추가:

```ts
  /**
   * 프레임 외곽 경계 형태 (기본값: `undefined` = 사각형).
   *
   * **omit-when-undefined**: `'rect'` 주입/기본값은 키를 소거해 기존 CTS 문서
   * JSON 및 스냅샷과 바이트 동일성을 유지한다 (`FrameEngine._normalizeShapeField`).
   *
   * `'ellipse'`이면: 배경·테두리·이미지 클리핑·텍스트 라인 인셋·외부 오버랩
   * 회피가 모두 타원 경계를 따른다. `borderRadius`는 무시된다(§2.4).
   */
  shape?: FrameShape;
```

`ResolvedCornerRadii`(52-57행)는 불변.

### 3.2 직렬화 정규화 — `FrameEngine._normalizeShapeField`

`packages/layout-element/src/engine/frame-engine.ts`. 기존 omit 규약 구조를 그대로 따른다:

- `_normalizeOptionalFields`(300-313행)에 `_normalizeShapeField(normalized)` 호출 추가 (기존 `_normalizeBorderRadiusField` 호출 307행 뒤).
- 새 private 메서드 — `_normalizeBorderRadiusField`(342-350행)와 동일 구조:

```ts
/**
 * `shape` 필드를 omit-when-undefined 규약으로 정규화한다.
 * `undefined`/`'rect'`는 키를 소거해 `extractData` round-trip이
 * `shape: 'rect'`를 영구 고착시키는 것을 방지한다. `'ellipse'`만 방출한다.
 */
private _normalizeShapeField(d: FrameData): FrameData {
  if (d.shape === 'ellipse') return d;
  if (!('shape' in d)) return d;
  const { shape: _omitted, ...rest } = d;
  return rest;
}
```

- **`data` setter 캐시 무효화 트리거**(262-270행): `JSON.stringify(old.borderRadius) !== JSON.stringify(normalizeBorderRadius(d.borderRadius))` 행 바로 뒤에 shape 변경 트리거 추가:

```ts
|| (old.shape === 'ellipse') !== (d.shape === 'ellipse'),
```

근거: shape은 형제 텍스트의 오버랩 회피 기하(현)와 내부 텍스트 라인 인셋을 바꾼다 — borderRadius 트리거(267-270행 주석)와 동일한 이유로 self generation 무효화가 필요하다.

### 3.3 DOM `data` setter — full-replacement 정규화

`packages/layout-element/src/components/layout/frame.element.ts` `data` setter(1261행-)의 `this._borderRadius = normalizeBorderRadius(data.borderRadius)`(1282행) 바로 뒤에:

```ts
// shape는 full-replacement — 키 부재/`'rect'` 모두 사각형으로 정규화한다
// (rotation·borderRadius와 동일 계약: data setter는 전체 교체다).
this._shape = data.shape === 'ellipse' ? 'ellipse' : undefined;
```

`_rawData()`(1758/1806행의 `...(this._borderRadius !== undefined && { borderRadius: this._borderRadius })` 패턴)에 동일 조건부 포함:

```ts
...(this._shape === 'ellipse' && { shape: 'ellipse' }),
```

### 3.4 byte-identity 게이트 (전 기능 공통)

`shape` 키가 없는 기존 문서의 다음 결과는 구현 전과 **한 바이트도 변하지 않는다**:

- `FrameEngine.extractData` 직렬화 (스냅샷/저장 JSON)
- `printPostData` (clipShape 키 미방출)
- `_computeLayoutInputHash`/`_computePrefixHash`/`overlayHashKey` (키 조각 미추가)
- pdf-gen 출력 PDF (`drawBackground`/`drawBorder`/`overlayImageOnPdf`가 기존 3분기 경로 유지)
- DOM 스타일 (SVG 오버레이 미생성, `:host` 배경 불변)

모든 소비 지점은 `shape === 'ellipse'` 명시적 비교로 분기한다. truthy 체크 금지.

---

## 4. 타원 기하 순수 함수 명세 (`ellipse-geometry.ts`)

### 4.1 신규 파일 — `packages/layout-element/src/engine/ellipse-geometry.ts`

`corner-radius.ts`(모듈 헤더 주석 1-15행 구조 참조)의 **형제 모듈**로, 타원 전용 순수 함수을 소유한다. **엔진-우선 원칙**: 모든 계산은 여기서만 하고 DOM은 결과를 표시한다.

배럴 등록: `packages/layout-element/src/engine/index.ts`에 `export * from "./ellipse-geometry";` 추가 (`export * from "./corner-radius";` 14행 뒤).

### 4.2 좌표 모델 (모든 함수 공통)

타원은 항상 **사각형에 내접**(inscribed)한다:

```
외곽 타원   : cx = left + W/2, cy = top + H/2, rx = W/2, ry = H/2
콘텐츠 타원 : 콘텐츠 사각형 [pLeft, W−pRight] × [pTop, H−pBottom]에 내접
              cx_c = pLeft + rx_c,  rx_c = (W − pLeft − pRight)/2
              cy_c = pTop  + ry_c,  ry_c = (H − pTop  − pBottom )/2
```

콘텐츠 타원 = 이미지/텍스트 클리핑·인셋의 기준(§6의 `clipShape` 클립 영역은 `contentAbsRect`에 내접하는 타원 — DOM 이미지 캔버스 박스 자체가 `contentAbsRect`이므로 `clip-path: ellipse(50% 50%)`와 정확히 일치).

### 4.3 `normalizeFrameShape`

모듈 헤더 import: `import type { FrameShape } from "../types/layout/frame.type";` (corner-radius.ts:17의 import 패턴과 동일 — **새 타입을 정의하지 않는다**, §3.1의 `FrameShape`가 단일 소스다).

```ts
/** 'ellipse'만 통과, 그 외(undefined 포함)는 undefined (omit-when-undefined). */
export const normalizeFrameShape = (shape: FrameShape | undefined): FrameShape | undefined =>
  shape === 'ellipse' ? 'ellipse' : undefined;
```

`FrameEngine._normalizeShapeField`(§3.2)는 이 함수를 소비한다(엔진 순수 함수 단일 소스).

### 4.4 `computeEllipseLineInsetsMm` — 내부 텍스트 라인 좌/우 인셋

`computeCornerLineInsetsMm`(corner-radius.ts:368-454)의 타원 평행. 시그니처와 반환 타형(`{ leftInsetMm, rightInsetMm }`)을 동일하게 유지하되 `effectiveRadii` 파라미터만 제거한다:

```ts
export type EllipseLineInsetParams = {
  frameWidthMm: number;      // 프레임 외곽 폭 (mm)
  frameHeightMm: number;     // 프레임 외곽 높이 (mm)
  padding: FramePaddingMm;   // 프레임 4면 안쪽 여백 (mm) — corner-radius.ts:184 재사용
  columnLeftOffsetMm: number; // 콘텐츠 영역 로컬 기준 현재 단 시작 X (mm)
  columnWidthMm: number;      // 현재 단 폭 (mm)
  lineRelTopMm: number;       // 콘텐츠 영역 로컬 기준 줄 상단 Y (mm)
  glyphHeightMm: number;      // 줄 잉크 높이 (mm)
};
```

**공식** (주석에 그대로 기재 — 고위험 구역이므로 수학을 코드에 새기지 말 것):

1. 콘텐츠 타원 축 계산 (§4.2). `rx_c <= 0 || ry_c <= 0 || columnWidthMm <= 0`이면 `{ 0, 0 }`.
2. 잉크 밴드 — corner 버전(392-393행)과 동일: `yInkTop = max(pTop, pTop + lineRelTopMm)`, `yInkBottom = min(H − pBottom, yInkTop + max(0, glyphHeightMm))`.
3. 현(chord) 반폭은 `|y − cy_c|`에 대해 단조 감소하므로, 밴드 내에서 타원이 가장 좁아지는 y는 밴드 양 끝 중 **중심에서 더 먼 쪽**: `y* = (|yInkTop − cy_c| >= |yInkBottom − cy_c|) ? yInkTop : yInkBottom`.
4. `dy = |y* − cy_c|`, `halfChord = rx_c * sqrt(max(0, 1 − (dy/ry_c)²))` (dy >= ry_c이면 0으로 수렴 — 별도 분기 불필요).
5. 단(column) 투영 — corner 버전(440-451행)과 동일:
   `xColLeft = pLeft + columnLeftOffsetMm`, `xColRight = xColLeft + columnWidthMm`,
   `leftInsetMm = min(columnWidthMm, max(0, (cx_c − halfChord) − xColLeft))`,
   `rightInsetMm = min(columnWidthMm, max(0, xColRight − (cx_c + halfChord)))`.

**검증값 (테스트 §11.1에 그대로 사용)**: `W = H = 40`, 패딩 0, 단 1개(0, 40), `cy_c = 20`, `rx_c = ry_c = 20`:
- `lineRelTopMm = 4`, `glyphHeightMm = 4` (밴드 [4,8]) → `y* = 4`(중심 20에서 더 먼 쪽), `dy = 16`, `halfChord = 20·√(1−0.64) = 12` → **`{ leftInsetMm: 8, rightInsetMm: 8 }`**
- `lineRelTopMm = 0`, `glyphHeightMm = 4` (밴드 [0,4]) → `y* = 0`(꼭대기 접선점), `dy = 20`, `halfChord = 0` → **`{ leftInsetMm: 20, rightInsetMm: 20 }`** (최상단 줄은 원 정점에서 폭 0)
- `lineRelTopMm = 16`, `glyphHeightMm = 4` (밴드 [16,20]) → `y* = 16`, `dy = 4`, `halfChord = 20·√(1−0.04) ≈ 19.596` → **`{ ≈0.404, ≈0.404 }`**

### 4.5 `computeEllipseOverlaySpanMm` — 외부 텍스트 오버랩 회피 현

`computeRoundedRectOverlaySpanMm`(corner-radius.ts:500-564)의 타원 평행. 반환 `{ minX, maxX } | null` (교차 없으면 null). 입력 타입:

```ts
export type EllipseOverlayBandParams = {
  rect: { left: number; top: number; right: number; bottom: number }; // 오버레이 프레임 외곽 사각형 (절대 mm)
  pad?: { top?: number; right?: number; bottom?: number; left?: number }; // textWrapOffset 확장 (mm)
  bandTop: number;    // 텍스트 라인 밴드 상단 (절대 mm)
  bandBottom: number; // 텍스트 라인 밴드 하단 (절대 mm)
};
```

**공식**:

1. 확장 사각형: `expLeft = left − padL`, `expRight = right + padR`, `expTop = top − padT`, `expBottom = bottom + padB` (corner 버전 509-512행 동일).
2. 밴드 조기 배제: `bandBottom <= expTop || bandTop >= expBottom || expRight <= expLeft` → `null`.
3. **확장 타원 = 확장 사각형에 내접** (corner의 "확장 코너 타원 근사"(522-530행 주석)을 전 타원으로 자연 확장): `cx_e = (expLeft + expRight)/2`, `cy_e = (expTop + expBottom)/2`, `rx_e = (expRight − expLeft)/2`, `ry_e = (expBottom − expTop)/2`. `rx_e <= 0 || ry_e <= 0` → `null`. 비대칭 pad는 반경을 좌우로 분리하지 않고 **중심을 이동**한다 (padL만 있으면 좌극단이 expLeft에 닿는다 — 분리 반경 모델은 pad를 이중 계산하므로 금지).
4. 밴드가 확장 타원의 y 범위(`[cy_e − ry_e, cy_e + ry_e]`)와 교차하지 않으면 → `null`.
5. 현은 `|y − cy_e|`에 대해 단조 감소하므로 밴드 내 가장 넓은 지점은 **중심에서 더 가까운** 밴드 끝: `y* = (|bandTop − cy_e| <= |bandBottom − cy_e|) ? bandTop : bandBottom`.
6. `dy = |y* − cy_e|`; `dy >= ry_e` → `null`. `half = rx_e·√(1 − (dy/ry_e)²)`.
7. `minX = cx_e − half`, `maxX = cx_e + half`; `maxX <= minX` → `null`, 아니면 반환.

**검증값**: `rect = {0,0,40,20}`(rx=20, ry=10), pad 0, band `[0, 4]` → `cy_e = 10`, `y* = 4`, `dy = 6`, `half = 20·√(1−0.36) = 16` → **`{ minX: 4, maxX: 36 }`**. band `[10, 14]`(y*=10, dy=0) → `{ minX: 0, maxX: 40 }`. **비대칭 pad**: `padLeft = 10` → `expLeft = −10`, `cx_e = 15`, `rx_e = 25` → band `[0, 4]`에서 `half = 25·0.8 = 20` → **`{ minX: −5, maxX: 35 }`** (좌측 10mm 확장이 좌극단에 정확히 반영).

### 4.6 `isPointInsideEllipseMm` — contour 픽셀 내부 판정

`isPointInsideRoundedRectMm`(corner-radius.ts:591-627)의 타원 평행. 시그니처 동일 구조:

```ts
export const isPointInsideEllipseMm = (
  x: number, y: number,
  rect: { left: number; top: number; right: number; bottom: number },
): boolean
```

(반경 파라미터 불필요 — 타원은 rect에 내접하므로 rect만으로 결정된다.)

**공식**: rect 밖이면 `false`. `cx = (left+right)/2`, `cy = (top+bottom)/2`, `rx = (right−left)/2`, `ry = (bottom−top)/2`에 대해 `((x−cx)/rx)² + ((y−cy)/ry)² <= 1`이면 `true`. `rx <= 0 || ry <= 0`이면 `false`.

**검증값**: `rect = {0,0,40,20}` — 점 `(2, 2)`: `((2−20)/20)² + ((2−10)/10)² = 0.81 + 0.64 = 1.45 > 1` → `false`. 점 `(20, 10)`(중심) → `true`. 점 `(0, 10)`(좌단 정점) → `1 <= 1` → `true` (경계 포함 — corner 버전이 원호 경계를 `<=`로 포함하는 것과 동일).

### 4.7 `toEllipseOverlayHashKey` — 캐시 해시 키

`overlayHashKey`의 `,cr:` 파라미터(§5.5)로 쓰이는 키 조각. 형식:

```ts
/**
 * 타원 오버레이 해시 키 조각 — "WxH" (mm, µm 정밀도).
 * corner-radius의 toCornerRadiusHashKey(303-306행)처럼 비-타원이면 빈 문자열.
 */
export const toEllipseOverlayHashKey = (
  widthMm: number, heightMm: number,
): string =>
  `${round3(widthMm)}x${round3(heightMm)}`;
```

`round3`은 `Math.round(v * 1000) / 1000` (corner-radius.ts `CORNER_VALUE_PRECISION` 규약과 동일 — 상수를 재사용하려면 import하라).

---

## 5. 엔진 통합

### 5.1 `FrameEngine` — shape 프로퍼티·getter (frame-engine.ts)

`borderRadius` getter/setter(731-774행)의 평행. 클래스 멤버와 API 추가:

1. **getter/setter `shape: FrameShape | undefined`** (borderRadius setter 754-774행 구조 복제):
   - setter: `normalizeFrameShape(v)` 정규화 → 값 동일하면 early return → `this._data`에 `'ellipse'` 세팅 또는 키 소거(`const { shape: _omitted, ...rest }`) → `this._generation++`, `this._dirty = true` → **자식 동기화 루프**(766-773행과 동일): `ImageEngine`이면 `child.clipShape = nextShape` (§6.2), `TextFrameEngine`이면 `child.layoutText()` → 완료.
   - `data` setter 경로(§3.2)와 공개 setter 경로 양쪽에서 동일 정규화가 적용된다.

2. **getter `isEllipse: boolean`** — `return this._data.shape === 'ellipse';`. 모든 소비 지점이 이 getter만 본다(내부 `_data.shape` 직접 참조는 getter/setter/정규화 외 금지).

3. **getter `effectiveEllipseStrokeWidthMm: number`** (§2.3 공식 단일 소스):

   ```ts
   get effectiveEllipseStrokeWidthMm(): number {
     if (!this.isEllipse) return 0;
     const t = Math.max(
       this._data.borderTopWidth ?? 0, this._data.borderRightWidth ?? 0,
       this._data.borderBottomWidth ?? 0, this._data.borderLeftWidth ?? 0,
     );
     return t > 0 ? t : 0;
   }
   ```

   소비자: `frame.element.ts` 테두리 렌더(§7.3), `printPostData`는 **별도로 방출하지 않는다** — `data: this.extractData`가 4면 두께를 이미 실어 나르고 pdf-gen이 `drawBorderTextItems`(render-pdf.ts:397-417)에서 `width: { top, right, bottom, left }`를 그대로 조립하므로, `DrawBorderConfig.shape` 분기(§8.2)가 `max()`를 다시 계산한다. **양측 동일 공식**이므로 패리티 성립 (단일 소스는 `effectiveEllipseStrokeWidthMm`; pdf-gen의 `max()`는 그 파생 소비 — 주석으로 상호 참조를 명시할 것).

4. **`_getParentCornerGeometry` 평행 필요 없음** — §5.2의 TextFrameEngine이 `parent.isEllipse` + `parent.absWidth/absHeight` + padding을 직접 받는다.

### 5.2 `TextFrameEngine` — 내부 라인 인셋 (text-frame-engine.ts)

`_getParentCornerGeometry`(1473-1494행)·`_getParentCornerRadiusHashKey`(1506-1512행)·소비 지점(1620-1637행)을 확장한다. **corner 경로와 ellipse 경로가 동시에 존재할 수 없다** (shape이 ellipse면 effectiveCornerRadii는 소비 무시 — §2.4).

1. **`_getParentEllipseGeometry(): { frameWidthMm; frameHeightMm; padding } | null`** — `_getParentCornerGeometry`의 형제:
   - `parent = this._data.parentFrame`; 없으면 `null`.
   - `parent.isEllipse === false`이면 `null` (기존 rect 문서는 이 경로 미진입 — byte-identity).
   - 반환: `{ frameWidthMm: parent.absWidth, frameHeightMm: parent.absHeight, padding: { top/right/bottom/left } }` (1487-1492행과 동일).

2. **`_getParentShapeHashKey(): string`** — `_getParentCornerRadiusHashKey`(1506-1512행)의 형제. 최종 형식을 하나로 확정한다:

   ```
   ellipse 기하: `e|${top},${right},${bottom},${left}|${round3(W)}x${round3(H)}`
   비-타원: "" (해시 무영향 — 기존 해시와 byte-identical)
   ```

   패딩·프레임 크기가 인셋의 전체 입력이므로 corner 키(1511행)와 동일하게 모두 포함한다. `_getParentCornerGeometry`/`_getParentEllipseGeometry`가 **상호 배타**이므로 두 키는 절대 동시에 비빈값이 되지 않는다.

3. **해시 소비 지점 통합** — `_getParentCornerRadiusHashKey()`를 호출하는 모든 위치(전수 확인 필요: `_computeLayoutInputHash`, `_computePrefixHash` — `toCornerRadiusHashKey`를 import하는 지점을 grep해서 parent-geometry 계열 키를 만드는 곳에 shape 키를 추가)에 shape 키를 이어붙인다. 예: 기존 `parentCorner` 키 조각 뒤에 `...shapeKey ? `,sh:${shapeKey}` : ""`.

4. **라인 인셋 소비(1620-1637행) 확장** — `cornerGeo`가 `null`일 때 ellipse 경로 진입:

   ```ts
   const ellipseGeo = cornerGeo === null ? this._getParentEllipseGeometry() : null;
   if (ellipseGeo) {
     const glyphHeightMm = Math.min(lineHeightMm, Math.max(this.fontSize, pendingMaxFontSizeMm));
     const ellipseInsets = computeEllipseLineInsetsMm({
       frameWidthMm: ellipseGeo.frameWidthMm,
       frameHeightMm: ellipseGeo.frameHeightMm,
       padding: ellipseGeo.padding,
       columnLeftOffsetMm: columnLeftMm,
       columnWidthMm: lineWidthMm,
       lineRelTopMm: alignOffsetMm + cumulativeTopMm + spaceBeforeMm,
       glyphHeightMm,
     });
     cornerLeftInsetMm = ellipseInsets.leftInsetMm;
     cornerRightInsetMm = ellipseInsets.rightInsetMm;
   }
   ```

   이후 `cornerLeftInsetMm/cornerRightInsetMm > 0` 분기(1645-1669행)의 **region 축소 로직은 수정 없이 재사용**한다 — corner와 ellipse가 같은 인셋 변수를 공유하므로.

### 5.3 오버랩 회피 — `TextWrapInput`·`overlap-engine.ts`·`paragraph-overlap.ts`

1. **`TextWrapInput` 확장** (`engine/types.ts:174-192`) — `cornerRadii?: ResolvedCornerRadii`(187행) 옆에:

   ```ts
   /** 오버레이 프레임의 외곽 경계 형태. `'ellipse'`면 rect/cornerRadii 판정을
    *  대신 타원 현(chord) 판정으로 교체한다. 생략/`'rect'`면 기존 판정과 바이트 동일. */
   shape?: 'ellipse';
   ```

2. **`ImageEngineRef` 확장** (`engine/types.ts:195-227`) — `contentCornerRadii`(226행) 옆에:

   ```ts
   /** 이미지 소유 프레임의 shape. `'ellipse'`면 타원 밖 픽셀을 클리핑됨으로 간주한다. */
   clipShape?: 'ellipse';
   ```

3. **`computeTextWrapSizeMm` 분기** (`overlap-engine.ts:111-192`) — corner 분기(164-184행: `overlay.cornerRadii && hasNonZeroCornerRadius(...)`) **앞에** shape 분기 삽입 (shape이 우선 — §2.4):

   ```ts
   if (overlay.shape === 'ellipse') {
     const span = computeEllipseOverlaySpanMm({
       rect: { left: r2.left, top: r2.top, right: r2.right, bottom: r2.bottom },
       pad: { top: padTop, right: padRight, bottom: padBottom, left: padLeft },
       bandTop: r1.top,
       bandBottom: r1.bottom,
     });
     if (!span) return { direction: 'NONE', parts: [] };
     const spanStart = Math.max(r1.left, span.minX);
     const spanEnd = Math.min(r1.right, span.maxX);
     if (spanEnd <= spanStart) return { direction: 'NONE', parts: [] };
     if (span.minX <= r1.left && span.maxX >= r1.right) return { direction: 'COVERS', parts: [{ x1: 0, x2: r1.width }] };
     return { direction: 'PART', parts: [{ x1: spanStart - r1.left, x2: spanEnd - r1.left }] };
   }
   ```

   (corner 분기 172-183행과 완전 동일한 COVERS/PART 규칙 — 규약 일관.)

   **호출부 주입 (전수 2곳)** — `computeTextWrapSizeMm` 호출자가 `TextWrapInput.shape`를 실어야 한다. `grep 'computeTextWrapSizeMm('` 결과의 호출 지점 각각:
   - `paragraph-overlap.ts:285`(frame/textFrame/table 오버레이): 291행 `...(hasNonZeroCornerRadius(effRadii) && { cornerRadii: effRadii })` 옆에 `...(el.isEllipse && { shape: 'ellipse' as const })` 추가.
   - `image-engine.ts:328`(이미지 오버레이 — 자기 `computeTextWrap`): 입력 객체에 `...(this._clipShape === 'ellipse' && { shape: 'ellipse' as const })` 추가 (소유 프레임 shape 전파 — §6.2).

4. **픽셀 contour 필터** (`overlap-engine.ts:344, 479`의 `isPointInsideRoundedRectMm` 호출 지점들) — `cornerRadii`/`contentCornerRadii` 기반 판정 앞에 shape 우선 판정을 추가한다:

   - `computePixelTextWrap`(198행-) 내부: 호출부에서 전달된 `image.clipShape === 'ellipse'`이면 `imgMmRect`(클램프 rect)에 대해 `isPointInsideEllipseMm`로 필터. corner 필터는 shape이 없을 때만 적용(기존 344/479행 가드 유지).
   - `paragraph-overlap.ts:494-559`(회전 contour 경로) 동일: `const contentClipShape = el.shape === 'ellipse' ? 'ellipse' : undefined;` → 549-559행의 corner 필터 조건에 `contentClipShape` 분기 추가 — shape이면 `isPointInsideEllipseMm(displayRect.absLeft + px/scaleX, displayRect.absTop + py/scaleY, cornerClipRect)` (rect는 클램프 사각형을 그대로 쓴다).

5. **회전 프레임 제약 (문서화할 것)** — `computeEllipseOverlaySpanMm`는 축정렬 타원만 정확하다. 회전 오버레이는 기존과 동일하게 `rotatedQuadTextWrap` 쿼드 폴백(paragraph-overlap.ts:277-278, 382-)으로 라인 밴드를 변환해 판정하므로 — 쿼드 AABB 기반 근사로 타원이 아닌 사각 쿼드로 회피된다. 이는 borderRadius의 회전 근사와 동일한 등급의 제약이며, `EDITING_LAYOUT.md` §9.1 회전 계약을 따른다. **별도의 회전 타원 판정을 구현하지 않는다** (out of scope, §1.3).

### 5.4 `overlayHashKey` — 해시에 shape 반영 (`paragraph-overlap.ts:619-669`)

`crKey`(668행) 계산 바로 뒤에 shape 키 추가:

```ts
const ellipseKey = el.isEllipse
  ? ",sh:" + toEllipseOverlayHashKey(rect.absWidth, rect.absHeight)
  : "";
```

그리고 반환 문자열의 `cornerRadiusHashPart` 뒤에 `ellipseKey`를 이어붙인다(최종 조합 위치는 함수 말미 반환식에서 `cornerRadiusHashPart`를 참조하는 곳 — 인접 코드 확인). 비-타원은 빈 문자열 → 기존 해시와 byte-identical. `text-frame-corner-radius.test.ts:330-345`의 `,cr:` 테스트 패턴을 `,sh:`에 복제한다.

또한 `FrameEngine` data setter 캐시 트리거(§3.2)가 형제 overlayElements 캐시 무효화까지 커버한다(기존 borderRadius 트리거 267-270행의 논리 재사용).

---

## 6. 인쇄 데이터 전파 (`PrintPostData.clipShape`)

### 6.1 타입 — `packages/layout-element/src/types/print/post-data.type.ts`

`clipBorderRadius?: ResolvedCornerRadii`(216행) 바로 뒤에:

```ts
  /**
   * 소유 프레임의 외곽 경계 형태가 타원임을 나타낸다.
   *
   * `data.type === 'image'`인 경우에만 사용한다 — 소유 프레임의 `shape === 'ellipse'`
   * 를 `FrameEngine.printPostData`가 자식 `ImageEngine.buildPrintPostData`에 전달한
   * 값이다. 인쇄 후처리 시스템은 콘텐츠 사각형(rect)에 내접하는 타원 클리핑
   * 마스크로 이미지를 마스킹한다 (DOM `clip-path: ellipse()`와 1:1 출력 일치).
   *
   * **omit-when-undefined**: 사각형 프레임이면 키가 생략되어 기존 문서의
   * print 스냅샷과 바이트 동일성을 유지한다. `clipBorderRadius`와 상호 배타다
   * (shape 우선 — §2.4).
   */
  clipShape?: 'ellipse';
```

### 6.2 `ImageEngine` — `clipShape` 보유 (`image-engine.ts`)

`_contentCornerRadii`(54-136행)의 평행 멤버:

```ts
private _clipShape: 'ellipse' | null = null;
/** 소유 프레임의 shape (§2.4 — borderRadius와 상호 배타, shape 우선). */
get clipShape(): 'ellipse' | null { return this._clipShape; }
set clipShape(v: 'ellipse' | null) { this._clipShape = v; }
```

### 6.3 전파 — `FrameEngine.printPostData` (frame-engine.ts:1507-1572)

1556-1559행의 `contentRadii`/`clipBorderRadius` 계산 옆에:

```ts
const clipShape = this.isEllipse ? ('ellipse' as const) : undefined;
```

- `FrameEngine.shape` setter(§5.1)의 자식 동기화 루프: `child.contentCornerRadii = nextContentRadii` 자리에 `child.clipShape = clipShape` 병행 세팅 추가.
- `FrameEngine`이 자식 엔진 빌드/재사용 시 shape 주입 지점 3곳 확인 — `frame-engine.ts`의 `child.contentCornerRadii = this.contentCornerRadii` 할당(2006행), `imgEngine.contentCornerRadii = ...`(2534행), `newEngine.contentCornerRadii = ...`(2561행) 각 옆에 `x.clipShape = this.isEllipse ? 'ellipse' : null` 추가. **grep `contentCornerRadii =` 로 누락 지점 전수 확인할 것.**

- 자식 이미지 방출 — `ImageEngine.buildPrintPostData`(`image-engine.ts:510`) 시그니처 확장:

  ```ts
  buildPrintPostData(absRect: AbsRect, clipBorderRadius?: ResolvedCornerRadii, clipShape?: 'ellipse'): PrintPostData[]
  ```

  `clipEntry`(527-530행) 확장:

  ```ts
  const clipEntry =
    clipShape === 'ellipse'
      ? { clipShape }
      : clipBorderRadius && hasNonZeroCornerRadius(clipBorderRadius)
        ? { clipBorderRadius }
        : {};
  ```

  호출부(`FrameEngine.printPostData` 1564행): `child.buildPrintPostData(this.contentAbsRect, clipBorderRadius, clipShape)`.

  **shape 우선**: `clipShape === 'ellipse'`이면 `clipBorderRadius`를 방출하지 않는다(§2.4). 둘 다 없으면 `{}` — 기존 문서 byte-identical.

- contour 오버랩 픽셀 판정용 `ImageEngineRef.clipShape`(§5.3-2)는 `ImageEngine`이 §5.3-3의 호출부 주입(`image-engine.ts:328`)으로 전달한다 — `ImageEngine`이 `clipShape` 멤버(§6.2)를 구현하므로 `TextWrapInput.image`(= 자기 자신)를 통해 자동 흐른다.

### 6.4 pdf-gen `extract-post-data.ts` — 변경 없음

`extract-post-data.ts`는 엔진 `printPostData`를 스트리밍할 뿐 필드별 필터링이 없다(조사 확인: `clipBorderRadius`/`borderRadius` 참조 0건). `FrameData.shape`은 `PrintPostData.data`에, `clipShape`는 6.3의 방출 지점에서 자동으로 흐른다. **이 파일은 건드리지 않는다.**

---

## 7. DOM 렌더링 명세

### 7.1 `LayoutFrameElement` — shape 프로퍼티 (`frame.element.ts`)

1. **private 필드** `private _shape: FrameShape | undefined = undefined;` (67행 `_borderRadius` 옆).
2. **관찰 속성 없음** — `shape`는 `borderRadius`/`visible`과 동일하게 JS 프로퍼티 + 데이터 필드 전용이다 (`observedAttributes` 226행에 추가하지 않는다). **예외:** placeholder 외곽선 갱신을 위해 `show-placeholder-borders` 속성 변화를 관찰해야 한다 — §7.4-3.
3. **공개 getter/setter** — `borderRadius` setter(1653-1677행) 구조 복제:

   ```ts
   set shape(v: FrameShape | undefined) {
     const normalized = normalizeFrameShape(v);
     if (this._shape === normalized) return;
     const oldValue = this._shape;
     this._shape = normalized;
     this._syncEngineFrameData();
     this.layout();
     for (const item of this.items) {
       if (item instanceof LayoutImageElement) item.refreshParentShapeClip();
       else if (item instanceof LayoutTextFrameElement) item.layout();
     }
     this.scheduleRerenderAffectedTextFrames();
     this._requestThreadRelayoutOnCapacityChange();
     this.editManager?._dispatchFramePropertyChange({
       frame: this, property: 'shape', oldValue, newValue: normalized,
     });
   }
   ```

4. **`_rawData()`**(§3.3)·**`data` setter**(§3.3) 반영.

### 7.2 `_applyStyle` — 배경 (frame.element.ts:680-719)

709행 `this.style.borderRadius = toCssBorderRadiusMm(...)` 근처에 shape 분기 추가:

- `shape === 'ellipse'`이면:
  - `:host`의 `backgroundColor` 스타일을 **`'transparent'`**로 강제(배경은 SVG 오버레이가 그린다 — §2.5). 기존 배경 스타일 조립(687-690행) 뒤에 덮어쓴다.
  - `this.style.borderRadius = ''` (타원에서 코너 라운딩 무시 — §2.4).
- 그렇지 않으면 기존 경로 그대로 (byte-identity) + ellipse 오버레이 잔여물 제거(§7.4-4).
- 714-718행 자식 이미지 갱신 루프에 `refreshParentCornerClip()` 호출 옆에 `refreshParentShapeClip()` 병행 호출(또는 하나의 갱신 함수로 통합).

### 7.3 SVG 타원 오버레이 — 신규 private 메서드 `_renderEllipseOverlay()`

`_renderBorder`(908행) 진입부(914-917행의 corner 분기 패턴)에 shape 분기 추가:

```ts
if (this._shape === 'ellipse') {
  this._renderEllipseOverlay(ppm, colorRegistry);
  return;
}
// 직사각 복귀 시 ellipse 오버레이 잔여물 + 직선 4-div 잔여물 정리 (§7.4-4)
```

`_renderRoundedBorder`(1038-1074행)의 형제로 구현한다. 렌더 규격:

- **단일 SVG**: `document.createElementNS('http://www.w3.org/2000/svg', 'svg')`, attribute `data-ellipse-overlay`, 스타일 `position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; z-index: ${Z_INDEX_FRAME_BORDER}`. shadow root의 **slot 앞**(가장 앞)에 배치해 slotted 콘텐츠 아래에 페인트된다.
- **테두리 ellipse** — 4면 두께 최댓값 t = `this._engine?.effectiveEllipseStrokeWidthMm` (엔진 없으면 로컬 동일 공식 §5.1-3) > 0이고 `this.borderColor`가 있을 때:
  - `<ellipse>` — **절대 px 좌표** (퍼센트+절산 혼합 계산이 불가하므로 퍼센트 사용 금지): `cx = Wpx/2, cy = Hpx/2, rx = Wpx/2 − tpx/2, ry = Hpx/2 − tpx/2` (`Wpx = this.absWidth * ppm`, `tpx = Math.ceil(t * ppm)`). **중심선 계약(§2.3)**: 스트로크가 타원 경계의 안팎으로 t/2씩 걸치도록 경로 자체를 t/2 내측 축소 타원으로 둔다 — rect 균일 테두리의 중심선 개념과 동일. `rx <= 0 || ry <= 0`이면 테두리 ellipse 생략.
  - `fill="none"`, `stroke` = `colorRegistry.getCSSColor(this.borderColor)`, `stroke-width` = `` `${tpx}px` `` (기존 4-div 테두리·둥근 오버레이의 px 환산 방식 945/1074행과 동일한 `Math.ceil(t * ppm)`), `stroke-linecap="butt"`.
  - **dash**: `borderStyle === 'dashed'` → `stroke-dasharray = "${3*tpx} ${1.5*tpx}"`, `'dotted'` → `"${tpx} ${tpx}"`, `'solid'` → 미설정. **PDF `getDash`(draw-border.ts:128-132)와 동일 계수** — 시각 패리티 계약.
  - `border` 속성(`this.setAttribute('border', '')`) 유지 — placeholder 외곽선 CSS `:not([border])`(531행)의 입력 계약 유지.
- **배경 ellipse** — `this._backgroundColor`가 있을 때: 동일 SVG에 `<ellipse cx=Wpx/2 cy=Hpx/2 rx=Wpx/2 ry=Hpx/2 fill={getCSSColor(bg) + getOpacityHex(opacity)}>` (배경은 **외곽 타원 전체**, 중심선 인셋 없음 — `drawBackground` PDF 패리티 §8.2). 테두리 ellipse **아래**(먼저) 배치.
- **placeholder 외곽선 ellipse** — `this.hasAttribute('show-placeholder-borders')` && `!this.hasAttribute('border')` && 테두리 없음일 때: `<ellipse ... fill="none" stroke="#aaaaaa" stroke-width="1" stroke-dasharray="4 3">` — CSS 직사각 placeholder(531행 `#aaaaaa dashed 1px`)의 타원 상응물. §7.4-3의 속성 관찰로 갱신.
- **재호출 갱신**: 메서드 진입 시 기존 `data-ellipse-overlay` SVG가 있으면 제거 후 재생성(전체 재생성 — 부분 갱신 불필요, `layout()` 시점에만 호출됨).
- **스레드 포트/리사이즈 핸들**: SVG가 `overflow: visible`이고 핸들은 `:host` shadow 별도 요소이므로 간섭 없음.

### 7.4 잔여물 정리·속성 관찰

1. **shape→rect 복귀**: `_renderBorder` 비-타원 경로에서 `_ellipseOverlayEl`이 있으면 제거 + `_applyStyle`에서 `:host` 배경 원복(`_applyStyle`은 매 레이아웃 재계산되므로 배경 강제 로직이 양방향으로 동작해야 함 — ellipse일 때만 transparent 덮어쓰기).
2. **타원에서 corner 오버레이/직선 4-div 경로 진입 금지**: `_renderBorder` 최상단 shape 분기(7.3)가 조기 return하므로 자동 성립. `_roundedBorderEl` 잔여물도 shape 전환 시 제거해야 한다(양쪽 전환 모두).
3. **`observedAttributes`에 `'show-placeholder-borders'` 추가** + `attributeChangedCallback`에서 해당 속성 변경 시 `_shape === 'ellipse'`이면 `_renderEllipseOverlay()` 재호출. (CSS 소비 기존 동작은 속성 관찰 추가로 변하지 않는다 — 관찰은 콜백 등록일 뿐.)
4. **`framePropertyChange { property: 'shape' }`** — EditManager 이벤트 계약(EDITING_EVENTS.md)에 신규 속성값 추가. Undo/Redo 스냅샷은 `data` round-trip 경로라 자동 포함.

### 7.5 `LayoutImageElement` — `refreshParentShapeClip()` (`image.element.ts`)

`refreshParentCornerClip`(247-267행)의 형제:

```ts
refreshParentShapeClip(): void {
  const parentEngine = this._parentEngine(); // 262행의 부모 엔진 획득 방식 재사용
  if (parentEngine?.isEllipse === true) {
    this.style.borderRadius = '';
    this.style.clipPath = 'ellipse(50% 50% at 50% 50%)';
  } else {
    this.style.clipPath = '';
    // 기존 corner 클립 경로 유지 — refreshParentCornerClip 재호출 또는 로직 병합
  }
}
```

- 캔버스 박스 = `contentAbsRect`(§4.2)이므로 `ellipse(50% 50%)`는 콘텐츠 타원과 정확히 일치한다.
- shape 우선: `isEllipse`면 `borderRadius` 클립을 지운다(§2.4). `refreshParentCornerClip`과 통합해도 되나 **두 책임을 명시적으로** — 배타 규칙이 여기서 최종 적용된다.
- 호출 지점: `frame.element.ts`의 `_applyStyle` 자식 루프(714-718행)·`shape` setter(§7.1-3)·`borderRadius` setter(1660-1667행)에 병행 추가.

---

## 8. PDF 렌더링 명세

### 8.1 `@publix/imaging` — 타원 패스 빌더 (신규)

**파일:** `packages/imaging/src/pdf/ellipse-path.ts` (rounded-rect-path.ts 형제). 배럴 등록: `packages/imaging/src/pdf/index.ts`에 export 추가 (`buildRoundedRectPdfPathOps` export 블록 22-29행 옆).

```ts
import { BEZIER_ARC_KAPPA } from './rounded-rect-path.js';

/**
 * PDF 좌표계(pt)에서 [x, x+width] × [y, y+height] 사각형에 내접하는 타원의
 * 닫힌 서브패스를 4개의 3차 베지어 호로 생성한다.
 *
 * 90도 원호의 베지어 근사(kappa)를 타원축에 맞게 스케일한다:
 * 각 분기(사분면)마다 제어점 오프셋이 (kappa·rx, kappa·ry)로 분리 스케일된다.
 * 직선 구간은 존재하지 않는다 (rounded-rect와의 본질적 차이).
 *
 * 4-arc: (cx−rx, cy) → (cx, cy+ry) → (cx+rx, cy) → (cx, cy−ry) → close
 * (y-up PDF 좌표계 기준 시계방향)
 */
export const buildEllipsePdfPathOps = (
  x: number, y: number, width: number, height: number,
): PDFOperator[]
```

**구현 공식** (직접 수학 — 검증값 필수):

- `cx = x + width/2`, `cy = y + height/2`, `rx = width/2`, `ry = height/2`.
- `k = BEZIER_ARC_KAPPA` (`0.5522847498307936`, rounded-rect-path.ts:18 재사용).
- 4분할 (y-up, 시계방향):
  1. `moveTo(cx − rx, cy)` → cubic: cp1 `(cx − rx, cy + k·ry)`, cp2 `(cx − k·rx, cy + ry)`, end `(cx, cy + ry)`
  2. → cp1 `(cx + k·rx, cy + ry)`, cp2 `(cx + rx, cy + k·ry)`, end `(cx + rx, cy)`
  3. → cp1 `(cx + rx, cy − k·ry)`, cp2 `(cx + k·rx, cy − ry)`, end `(cx, cy − ry)`
  4. → cp1 `(cx − k·rx, cy − ry)`, cp2 `(cx − rx, cy − k·ry)`, end `(cx − rx, cy)`
  5. `closePath()`
- `width <= 0 || height <= 0`이면 **빈 배열 반환** (또는 점 degenerate — 소비자에서 방출 생략).

### 8.2 `drawBackground`·`drawBorder` shape 분기

**`draw-background.ts`** — `DrawBackgroundConfig`에 `shape?: 'ellipse'` 추가 (44행 borderRadius 옆, 동일 JSDoc 스타일). `drawBackground`(98-179행)에서 `hasRadius` 분기(118행) **앞에**:

```ts
if (config.shape === 'ellipse') {
  // 타원 채움 경로 — 회전 로컬 프레임은 rounded 경로(158-178행)와 동일하게
  // translate → rotate(−θ) → scale(1,−1) 후 로컬 (0,0)에서 그린다.
  // 타원은 180° 대칭이라 swapTopBottomRadii 불필요.
  page.pushOperators(
    pushGraphicsState(),
    ...(rotated ? [translate(x, pdfHeightPt - config.rect.y * MM_TO_PT), rotateDegrees(-rotationDeg), scale(1, -1)] : []),
    setFillingCmykColor(...),
    ...(fillOpacity !== null ? [fillOpacity] : []),
    ...buildEllipsePdfPathOps(rotated ? 0 : x, rotated ? 0 : y, w, h),
    fill(),
    popGraphicsState(),
  );
  return;
}
```

**`draw-border.ts`** — `DrawBorderConfig`에 `shape?: 'ellipse'` 추가 (77행 옆). `drawBorder`(110행-)에서 `hasRadius` 분기(149행) **앞에** — **균일 두께 단일 스트로크 (§2.3)**:

```ts
if (config.shape === 'ellipse') {
  const t = Math.max(tTop, tRight, tBottom, tLeft);
  if (t <= 0) return;
  const dash = getDash(t); // 기존 128-132행: dashed [3t, 1.5t] / dotted [t, t]
  const inset = t / 2;
  const pathW = baseW - t, pathH = baseH - t; // 중심선 타원 (§2.3)
  if (pathW > 0 && pathH > 0) {
    page.pushOperators(
      pushGraphicsState(),
      ...(rotated ? [translate(baseX, pdfHeightPt - config.rect.y * MM_TO_PT), rotateDegrees(-rotationDeg), scale(1, -1)] : []),
      setLineWidth(t),
      setStrokingCmykColor(...),
      ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
      ...buildEllipsePdfPathOps(rotated ? inset : baseX + inset, rotated ? inset : baseY + inset, pathW, pathH),
      stroke(),
      popGraphicsState(),
    );
  }
  return;
}
```

- 비균일 4면 두께 입력 → `max()`로 균일 수렴 (§2.3). 비균일 링 fill 경로(283-361행)는 타원에 진입하지 않는다.
- 중심선 인셋 `inset = t/2`는 rect uniform 경로(260-272행)와 동일 개념 — 주석으로 상호 참조.

### 8.3 `apps/pdf-gen/src/lib/overlay-image.ts` — 타원 클립

`OverlayConfig`에 `clipShape?: 'ellipse'` 추가 (36행 clipBorderRadius 옆). `hasClipRadius`(91-92행) 계산 옆에 `const ellipseClip = config.clipShape === 'ellipse';` — 3개 분기(96-137행)의 클립 경로 삽입 지점(101-107, 116-122)에:

```ts
...(ellipseClip
  ? [...buildEllipsePdfPathOps(0, -rectHPt, rectWPt, rectHPt), clip(), endPath()]   // rotated
  : hasClipRadius ? [...기존 rounded 경로] : []),
```

(비회전 분기는 `buildEllipsePdfPathOps(rectXPt, overlayYpt, rectWPt, rectHPt)`.) **shape 우선**: `ellipseClip`이면 `clipBorderRadius` 무시. 둘 다 없으면 기존 no-clip 경로 (byte-identical).

### 8.4 `apps/pdf-gen/src/document-pdf/render-pdf.ts` — 3개 소비점

1. `drawBackgroundItems`(300-327행) frame 분기(313-324행): `resolveEffectiveCornerRadii` 계산(316행) 앞에 shape 우선 분기:

   ```ts
   if (frameData.shape === 'ellipse') {
     drawBackground(page, {
       color: backgroundColor, rect,
       ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
       ...(rotation !== undefined && { rotation }),
       shape: 'ellipse',
     });
   } else { ...기존 borderRadius 경로 그대로... }
   ```

2. `drawBorderTextItems`(397-417행) frame 분기: 동일 구조로 `drawBorder(page, { ..., shape: 'ellipse', style, width })` — `width`는 기존 조립(409-414행)을 그대로 전달하고 `drawBorder` 내부 `max()`가 균일화(§8.2).

3. `drawImageItems`(329-366행): `PrintPostData<ImageData>` 디스트럭처링(337행)에 `clipShape` 추가 → `overlayImageOnPdf` 호출(350-364행)에 `...(clipShape !== undefined && { clipShape })`.

`import` 정리: `buildEllipsePdfPathOps`는 imaging에서, `shape` 판별은 `frameData`/`clipShape`에서 — 타입은 `layout-element/engine` dist 재빌드 후 해석된다(§10).

---

## 9. 에이전트 Ops + 편집기 UI

### 9.1 `packages/dto/src/agent/layout-op.schema.ts`

1. `FrameBorderRadiusSchema`(41-51행) 정의 뒤에:

   ```ts
   /** 프레임 외곽 경계 형태 — `'ellipse'`면 타원 (원/타원 프레임), 생략/`'rect'`면 사각형. */
   export const FrameShapeSchema = z.enum(["rect", "ellipse"]);
   ```

2. `FrameSetPropsOpSchema`(54-80행) — `borderRadius` 필드(70행) 뒤에 `shape: FrameShapeSchema.optional(),`.
3. `FrameCreateOpSchema`(219-234행) — `borderRadius`(232행) 뒤에 `shape: FrameShapeSchema.optional(),`.
4. `packages/dto/src/agent/tool-catalog.ts` — `layout.frame.setProps` 스펙(270-277행)의 설명 문자열에 "shape(원/타원)" 추가 (`FrameSetPropsParamsSchema`는 174행에서 `omit({ op: true })`라 자동 포함).
5. **`packages/cts/dto`는 변경하지 않는다** — 조사 확인: CTS DTO에 `borderRadius`가 없다(프레임 데이터는 pageData 원본 JSON으로 저장·전송). `shape`도 동일하게 JSON 페이로드에 실릴 뿐 DTO 모델링 대상이 아니다.

### 9.2 `packages/layout-editor/src/lib/editor-commands.ts`

1. **`frame.setProps` 적용**(1835-1848행): `if (op.shape !== undefined) frame.shape = op.shape;` 추가 (1848행 borderRadius 뒤).
2. **prior(undo)**(1800-1818행): `if (op.shape !== undefined) prior.shape = frame.shape ?? 'rect';` 추가 — inverse op가 `'rect'`를 명시 방출하면 data 정규화(§3.2)가 `'rect'`를 소거하므로 round-trip 안전하다.
3. **`buildFrameData`**(429-449행, frame.create): 445행 borderRadius 조건부 spread 옆에 `...(op.shape !== undefined && { shape: op.shape }),`.

### 9.3 `packages/layout-editor/src/components/dialog/frame-style-dialog.tsx`

borderRadius UI(68행 타입·323·360-363·551-596행) 패턴에 shape 셀렉트 추가:

1. `FrameStyleProps`(68행 부근)에 `shape?: FrameShape;`.
2. **도형 셀렉트**: 사각형/타원 2옵션 — `@publix/ui` Select 사용 (**RULES.md#select**: `SelectValue`는 `items` prop으로 라벨 표시 — `{ value: 'rect', label: '사각형' }`, `{ value: 'ellipse', label: '타원' }`). 기본값 '사각형'.
3. 적용 경로: 패치는 **`'rect'` 센티널을 그대로 실어 보낸다** (`onFrameStyleChange({ shape: 'rect' | 'ellipse' })`) — 명시적 `undefined` 할당 금지(RULES.md#code-standards). 변환은 적용 경계에서 한다: `applyPopoverFrameStyle`의 `case 'shape'`(§9.4-2)가 `frame.shape = value === 'rect' ? undefined : value`를 호출하고 엔진/DOM 정규화(§3.2/§7.1)가 `'rect'`를 키 소거로 수렴시킨다. 다이얼로그 로컬 상태(`localFrameStyle`)·`resetLocalFrameStyle`·프리셋 병합에 shape 필드 추가.
4. **타원 선택 시 4모서리 반경 입력 비활성화** (상호 배타 안내 텍스트 — §2.4). 입력값은 유지(데이터 보존).

### 9.4 `frame-ribbon-group.tsx`·`layout-editor-utils.ts`

1. `frame-ribbon-group.tsx`(434-436행 bulk radius 근처): shape 토글(사각형↔타원) 버튼 또는 셀렉트 추가 — borderRadius bulk 입력 옆.
2. `layout-editor-utils.ts`:
   - `computeSelectionFrameStyle`(945/970행 패턴): `shape: first.shape` 읽기 + 다중 선택 불일치 시 제거(`if (nextA !== nextB) delete next.shape` — 970행 문자열 비교 패턴 대신 값 비교).
   - `applyPopoverFrameStyle`(1086행 switch): `case 'shape': frame.shape = value === 'rect' ? undefined : (value as FrameShape); break;` — **'rect' 센티널 → `undefined` 변환은 이 경계에서만** (§9.3-3).

### 9.5 피처 게이팅 — 변경하지 않는다

스타일 다이얼로그는 기존 `LayoutEditorFeatures` 게이팅을 그대로 탄다 (shape 컨트롤은 다이얼로그 내부 항목 — 새 피처 플래그 불필요. `DTP_PROFILE`/`NEWSPAPER_PROFILE` 격리 규칙 위반 없음).

---

## 10. 패키지 토폴로지·빌드 제약·승인 사항

### 10.1 소비 방식 (조사 확인)

| 패키지 | 소비 방식 | 영향 |
|---|---|---|
| `packages/layout-element` | **dist 기반** — `package.json` exports: `.` → `dist/layout-element-react.mjs`/IIFE, `./engine` → `dist/layout-element-engine.mjs` | **소스 변경이 소비자에 반영되려면 `pnpm build` 필요** |
| `packages/imaging` | **TS 소스 직접** (`main: ./src/index.ts`) | 소스 즉시 반영 — 빌드 불필요 |
| `apps/pdf-gen` | `layout-element: workspace:*` → dist / `@publix/imaging: workspace:*` → src | engine 타입(`FrameData.shape`, `clipShape`)은 **layout-element dist 재빌드 후** 타입 확인 가능 |
| `packages/layout-editor` | `layout-element: workspace:*` → dist / `main: ./src/index.ts` (자체) | 동일 — dist 재빌드 전까지 `frame.shape` DOM 프로퍼티 타입 오류 |

### 10.2 실행 순서 강제 (Work Units에 반영)

1. **WU1~5 (layout-element + imaging 소스)** — 자체 패키지 `pnpm tsc --noEmit`/`vitest` 로 검증 가능. imaging은 즉시.
2. **`layout-element` `pnpm build` 승인 요청** — 이 시점에 사용자에게 명시적으로 요청한다 ("Build: explicit request only").
3. **WU6 (pdf-gen)** — dist 재빌드 **후에만** `tsc --noEmit`/테스트가 타당하다. dist가 stale하면 WU6을 **blocked/unverifiable**로 보고하고 완료로 claim하지 않는다 (루트 AGENTS.md PLAN IMPLEMENTATION CHECKLIST #2).
4. **WU7 (layout-editor)** — 동일하게 dist 선행. 단 layout-editor는 `layout-element` 타입만 소비하므로 dist 재빌드 직후 착수 가능.

### 10.3 그 외 승인/금지

- 신규 패키지 의존성 **없음** (pdf-lib/opentype/zod 기존 사용).
- `git commit`은 명시적 요청 시에만 (규칙 불변).
- layout-element 스펙 위 명세 외 리팩터링 금지 (버그 픽스 규칙: 최소 수정).

---

## 11. 검증 계획 (정의된 완료)

> 루트 AGENTS.md PLAN IMPLEMENTATION CHECKLIST: "기존 테스트 통과는 신규 코드의 증거가 아니다." 모든 신규 경로는 아래 파일 경로 그대로 테스트를 만든다. 기하는 **수치 단언**, PDF는 **오퍼레이터 존재 단언**.

### 11.1 `packages/layout-element/src/engine/ellipse-geometry.test.ts` (신규)

- `computeEllipseLineInsetsMm`: §4.4 검증값 3개(8/8, 20/20, ≈0.404) + `rx_c <= 0`(좌우 패딩이 폭 이상)일 때 `{0,0}` + `dy >= ry_c` 수렴 케이스: `W = H = 40`, padding `{ top: 35, rest: 0 }`, `lineRelTopMm = 0`, `glyphHeightMm = 1` → 콘텐츠 타원 `ry_c = 2.5`, 밴드 상단 `y = 35`, `dy = 2.5` → `halfChord = 0` → **`{ leftInsetMm: 20, rightInsetMm: 20 }`** (cx_c까지 전폭 인셋). 연속 수학 값은 `toBeCloseTo`, 정확 정수(20/20 등)는 `toEqual`.
- `computeEllipseOverlaySpanMm`: §4.5 검증값 3개(`{4,36}`, `{0,40}`, 비대칭 pad `{−5,35}`) + 밴드가 타원 y 범위 밖 → `null`.
- `isPointInsideEllipseMm`: §4.6 검증값 3개(false/true/경계 true) + rect 밖 false.
- `toEllipseOverlayHashKey`: µm 반올림 + 형식 단언.
- `normalizeFrameShape`: `undefined/'rect'/'ellipse'` 3케이스.

### 11.2 `packages/layout-element/src/engine/frame-ellipse.test.ts` (신규)

`text-frame-corner-radius.test.ts`의 헬퍼(`buildPage`) 재사용:

- `data` setter: `shape: 'rect'` 주입 → `extractData`에 `shape` 키 **부재** (`not.toHaveProperty`); `shape: 'ellipse'` → 보존.
- round-trip: shape 없는 문서 `extractData` → 재주입 → `JSON.stringify` 동일 (byte-identity).
- `printPostData`: ellipse 프레임의 자식 이미지 엔트리에 `clipShape: 'ellipse'` + **`clipBorderRadius` 부재** (상호 배타); shape 없는 문서는 두 키 모두 부재 (기존 `clipBorderRadius` omit 테스트 379-385행과 병렬).
- `overlayHashKey`: ellipse 오버레이에서 `,sh:` 키 출현 → 형제 텍스트 재조판 (기존 330-345행 `,cr:` 패턴 복제).
- `effectiveEllipseStrokeWidthMm`: 4면 (1,0,2,0) → 2; 전부 0 → 0.

### 11.3 `packages/layout-element/src/engine/text-frame-ellipse.test.ts` (신규)

- 타원 프레임(40×40, 패딩 0) 내 문단 최상단 라인: 파트 시작 x가 인셋(§4.4의 8mm) 이후인지 — `columnContents` 라인 parts 폭/오프셋 수치 단언.
- 형제 텍스트가 타원 프레임(40×40 원) 상단에서 회피: 첫 줄 라인 밴드(lineHeight 5mm → [0,5])의 현 `[6.771, 33.229]`만 차단 → 좌측 free 영역 폭 ≈ 6.771mm, `parts.length === 2`. 직각 오버레이는 AABB로 1 part(`left ≈ 40`).
- **회귀 게이트**: 동일 문서에서 shape 제거 시 corner-radius 테스트(`text-frame-corner-radius.test.ts`) 결과와 동일 라인 배치 (byte-identity).

### 11.4 `packages/imaging/src/pdf/ellipse-path.test.ts` (신규)

- `buildEllipsePdfPathOps(0, 0, 100, 50)`: `cx=50, cy=25, rx=50, ry=25` → 오퍼레이터 시퀀스 = `moveTo(0, 25)` + `c`(베지어) 4개 + closePath — pdf-lib PDFOperator name/인수 단언 (draw-border.test.ts의 오퍼레이터 단언 패턴).
- 제어점 공식 검증: 첫 베지어 cp1 = `(cx−rx, cy + k·ry)` = `(0, 25 + 0.5522847498·25)` = `(0, 38.8071...)`, cp2 = `(cx − k·rx, cy + ry)` = `(50 − 27.6142..., 50)` = `(22.3857..., 50)`, end = `(50, 50)`.
- `width <= 0` → 빈 배열.

### 11.5 `packages/imaging/src/pdf/draw-border.test.ts`·`draw-background.test.ts` (수정)

- `drawBorder` `shape: 'ellipse'`: 스트로크 오퍼레이터 + `d` 4개(베지어) 존재 + `setLineWidth(max)` 단언 + dashed 계수(`[3t, 1.5t]`).
- `drawBackground` `shape: 'ellipse'`: fill 경로 + 베지어 4개 + opacity `gs` 존재.
- **회귀**: shape 미지정 호출의 오퍼레이터 출력이 기존 스냅샷과 동일 (기존 테스트 무변경 통과).

### 11.6 `apps/pdf-gen/src/document-pdf/ellipse-frame.test.ts` (신규) — dist 재빌드 후

- 타원 프레임 pageData(배경+테두리+이미지) → `renderPdf` → `PDFPage` 콘텐츠 스트림에 타원 베지어(` c ` 연산자)·`w`(setLineWidth)·클립 존재 단언 (render-pdf.test.ts의 콘텐츠 검사 방식 재사용).
- `clipShape` 이미지: 클립 서브패스가 타원(직선 `l` 없음) 단언.
- **byte-identity 게이트**: shape 없는 기존 문서의 출력이 구현 전 바이트와 동일 — 구현 커밋 전후로 `step4-final-lib.pdf` 해시가 아니라, 오퍼레이터 시퀀스 문자열 비교로 단언 (기존 테스트 방식 준수).
- 실행: `pnpm vitest run src/document-pdf/ellipse-frame.test.ts` (package dir).

### 11.7 `packages/layout-editor` 테스트 (수정)

- `src/components/util/layout-element-ellipse.test.ts` (신규 — `layout-element-corner-radius.test.ts` 패턴): `frame.shape = 'ellipse'` → `data-ellipse-overlay` SVG 존재 + 배경 ellipse fill 스타일 + `:host` background transparent; 테두리 → stroke-width px 단언; rect 복귀 → SVG 제거 + 배경 원복; 자식 이미지 `style.clipPath === 'ellipse(50% 50% at 50% 50%)'`; placeholder ellipse (show-placeholder-borders 속성) 토글.
- `src/components/dialog/frame-style-dialog.test.tsx` (수정): shape 셀렉트 렌더/변경 → 타원 선택 시 `onFrameStyleChange`가 `shape: 'ellipse'`를 실은 패치 방출; 사각형 선택 시 `shape: 'rect'` 센티널 방출(§9.3-3) 및 반경 입력 비활성화 단언.
- `src/lib/editor-commands.test.ts` (수정): `frame.setProps` shape 적용 + inverse(`'rect'`) (기존 433-470행 borderRadius 패턴 복제).
- `src/components/util/layout-editor-utils.test.ts` (수정): `computeSelectionFrameStyle` shape 동의/불일치 + `applyPopoverFrameStyle` shape.

### 11.8 `packages/dto/src/agent/layout-op.schema.test.ts` (수정)

- `frame.setProps` with `shape: 'ellipse'` 파싱 + `frame.create` with `shape` (기존 39-52행 borderRadius 케이스 복제) + `shape: 'hexagon'` → zod 실패.

### 11.9 기존 회귀 (전량 통과 기준)

- layout-element: `pnpm vitest run` (특히 `corner-radius.test.ts`, `text-frame-corner-radius.test.ts` 무변경 통과)
- imaging: `pnpm vitest run`
- pdf-gen: `pnpm vitest run` (`render-pdf.test.ts`, `bleed-and-spread.test.ts` 등)
- layout-editor: `pnpm vitest run`
- 각 패키지 `pnpm tsc --noEmit`

---

## 12. 실행 순서 — Work Units

각 WU는 독립 검증 가능한 최소 단위다. **WU1→2→3은 순차** (타입→엔진→전파 의존), WU4/5는 WU2 후 병렬 가능, WU6/7은 **dist 빌드 승인 후** 착수.

| # | 범위 | 파일 (신규 ★) | 검증 |
|---|---|---|---|
| **WU1** | 데이터 모델 + 순수 기하 | ★`src/engine/ellipse-geometry.ts` · `types/layout/frame.type.ts` · `engine/frame-engine.ts`(§3.2·§5.1) · `engine/index.ts` · `types/print/post-data.type.ts`(§6.1) | ★`ellipse-geometry.test.ts` · ★`frame-ellipse.test.ts`(데이터 계약 부분) · `tsc --noEmit` |
| **WU2** | 텍스트 통합 | `engine/text-frame-engine.ts`(§5.2) · `engine/types.ts`(§5.3-1/2) · `engine/overlap-engine.ts`(§5.3-3) · `engine/paragraph-overlap.ts`(§5.3-4·§5.4) · `engine/image-engine.ts`(§6.2 — `clipShape` 멤버만) | ★`text-frame-ellipse.test.ts` · corner-radius 회귀 |
| **WU3** | printPostData 전파 | `engine/frame-engine.ts`(§6.3 — shape setter 자식 동기화·`printPostData` clipShape) · `engine/image-engine.ts`(§6.3 — `buildPrintPostData` 시그니처·방출) | ★`frame-ellipse.test.ts`(clipShape 부분 — §11.2) |
| **WU4** | DOM 렌더 | `components/layout/frame.element.ts`(§7.1-7.4) · `components/layout/image.element.ts`(§7.5) | ★`layout-element-ellipse.test.ts`(layout-editor) — **주의: DOM 테스트는 layout-editor 패키지에 있음** — layout-element 자체는 DOM 단위 테스트 러너가 Playwright(e2e)뿐이므로 jsdom 기반 `layout-editor` 테스트가 단위 표면이다. `tsc --noEmit` |
| **WU5** | imaging PDF | ★`src/pdf/ellipse-path.ts` · `draw-background.ts` · `draw-border.ts` · `src/pdf/index.ts` | ★`ellipse-path.test.ts` · draw-*.test.ts 수정 |
| — | **`layout-element` `pnpm build` 승인 요청** | dist 갱신 (§10) | 빌드 성공 |
| **WU6** | pdf-gen | `render-pdf.ts`(§8.4) · `overlay-image.ts`(§8.3) | ★`ellipse-frame.test.ts` · `tsc --noEmit` · 전체 vitest |
| **WU7** | DTO + 에디터 UI | `packages/dto`(§9.1) · `layout-editor` 5파일(§9.2-9.4) | §11.7-11.8 테스트 · `tsc --noEmit` |
| **WU8** | 문서 갱신 (§13) | layout-element docs 등 | 리뷰 |

---

## 13. 문서 갱신 의무

layout-element AGENTS.md: "After completing changes, you **must** also update the documentation." 완료 시점에 갱신:

1. **`packages/layout-element/docs/ENGINE.md`** — §20(borderRadius) 옆에 **§22 "타원 프레임 (shape)"** 섹션: 데이터 계약(§3)·기하 모듈(§4)·라인 인셋/오버랩(§5)·printPostData clipShape(§6)·omit/byte-identity 규약. `shape`는 §14.1(DocumentData/PageData 모델)의 프레임 필드 목록에도 언급.
2. **`packages/layout-element/docs/API.md`** — `LayoutFrameElement.shape` 프로퍼티(getter/setter/`framePropertyChange`), `FrameData.shape`, `PrintPostData.clipShape`.
3. **`packages/layout-element/docs/EDITING_LAYOUT.md`** — shape 편집(다이얼로그·에이전트 op) 소절 + §2.4 상호 배타 규칙.
4. **`packages/layout-editor/docs/STYLE_AND_COLOR_EDITING.md`** 또는 프레임 스타일 관련 문서 — 다이얼로그 shape 컨트롤.
5. **`docs/DTP_INDESIGN_GAP_ANALYSIS.md`** — §3.2 상태 "부분 완료(타원) — 직선(Line) 잔여" 갱신 (구현 완료 후 별도 커밋 권장).

---

## 부록 A — 조사 기록 (구현 중 참조용)

- borderRadius 전 파이프라인: `corner-radius.ts`(순수 함수 6종) → `FrameEngine.effectiveCornerRadii/contentCornerRadii`(785-810행) → DOM `frame.element.ts`(709/908-1074행) → `printPostData` clipBorderRadius(1556-1564행) → `ImageEngine.buildPrintPostData`(510행) → pdf-gen `render-pdf.ts`(300-417행)·`overlay-image.ts`(90-129행).
- 텍스트 3연동: 내부 인셋 `text-frame-engine.ts:1473/1625`, 외부 회피 `paragraph-overlap.ts:284`→`overlap-engine.ts:164`, contour 픽셀 `paragraph-overlap.ts:494-559`·`overlap-engine.ts:344/479`. 해시: `overlayHashKey`(paragraph-overlap.ts:619-669, `,cr:`)·`_getParentCornerRadiusHashKey`(text-frame-engine.ts:1506).
- 직렬화: `FrameEngine._normalizeOptionalFields`(300행) — rotation(omit-0)/visible(omit-true)/borderRadius(omit-zero)/lockupId(omit-undefined) 4규약 선례. DOM data setter full-replacement(1282행).
- DTO: `FrameBorderRadiusSchema`(layout-op.schema.ts:41)·`FrameSetPropsOpSchema`(54)·`FrameCreateOpSchema`(219)·tool-catalog(270). cts/dto 프레임 필드 없음(원본 JSON).
- UI 5파일: `frame-style-dialog.tsx`(68/323/360/551)·`frame-ribbon-group.tsx`(434)·`layout-editor-utils.ts`(945/970/1086)·`editor-commands.ts`(445/1815/1848)·`features.ts`(게이팅 불필요).
- 토폴로지: layout-element dist(exports `./engine`→`dist/layout-element-engine.mjs`), imaging `main: src/index.ts`, pdf-gen/layout-editor `layout-element: workspace:*`.
