# 2026122808 — 별색(Spot Color) 지원 Phase 7 (옵션): 상용 DTP 그라디언트 (Gradient) 신규 개발

> **상태 (2026-12-28):** 계획 (옵션). **사용자 별도 지시가 있을 때 착수한다.** 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](https://www.google.com/search?q=.%2F2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **선행 조건:** Phase 1\~5 완료 + **사용자 별도 실행 지시** (+ `packages/layout-element/` 수정 승인, `packages/dtp/db` Prisma 마이그레이션 승인, `packages/pdf-flatten` 재빌드 승인). **대상 패키지:** `@publix/core`, `packages/layout-element` (서브모듈), `@publix/imaging`, `@publix/pdf-renderer`, `packages/pdf-flatten`, `@publix/dtp-db`, `@publix/dtp-dto`, `apps/dtp/api`, `apps/dtp/pdf-gen`, `@publix/ui`, `@publix/layout-editor`, `apps/dtp/layout`. **CTS 절대 불변:** CTS(`NEWSPAPER_PROFILE`, `apps/cts/*`)는 `gradientEditing: false`로 격리하며, 기존 CMYK 전용 출력 및 UI는 바이트 단위로 무변경 보존한다. **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** PDF 그라디언트를 래스터 비트맵으로 뭉개서 내보내거나(근사 금지), 중간점(Midpoint) 비선형 보간을 단순 선형 보간으로 타협하거나, 별색↔별색/별색↔CMYK 그라디언트를 강제로 CMYK로 분해하거나, 엔진을 우회해 DOM에서만 CSS `linear-gradient` 문자열을 조립하는 행위를 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · **엔진 우선 원칙**(`packages/layout-element/docs/ENGINE.md`) · 단일소스.

---

## 1. 배경 — 상용 DTP (Adobe InDesign) 그라디언트 규격 범위

현재 `layout-element` 및 `pdf-renderer`에는 그라디언트 채움/스트로크 기능 자체가 없다. 상용 DTP(InDesign)에서 그라디언트는 단순 CSS 장식이 아니라 \*\*인쇄판(CMYK + 별색) 레벨의 벡터 셰이딩(`/ShadingType 2` Axial, `/ShadingType 3` Radial)\*\*이다. 본 옵션 단계는 InDesign의 그라디언트 전 기능을 1차부터 완벽 구현한다:

1. **유형**: 선형(`linear`) 및 방사형(`radial`, 중심점·초점 오프셋·반경·타원 종횡비 포함).
2. **스톱(Color Stops)**: 2개 이상(무제한), 각 스톱 위치 `0..100%`, 스톱 색상 = **Process CMYK, 단일 별색(Spot), Tint(0–100%), Mixed Ink, `[Paper]`, `[Black]` 모두 허용**, 인접 스톱 간 **중간점(Midpoint, `13% ~ 87%`, 기본 `50%`) 비선형 지수 보간**.
3. **스와치 저장 & 로컬 오버라이드**: 이름 있는 그라디언트 스와치(`GradientSwatch`)를 회사/타이틀/문서 단위로 정의·공유하고, 개별 오브젝트에서는 각도(`angleDeg`), 시작/끝 좌표(mm 또는 정규화), 반전(`reverse`), 오버프린트(`overprint`)를 로컬 오버라이드 가능.
4. **적용 대상**: 프레임 배경(`backgroundGradient`), 프레임 테두리(`borderGradient`), 직선(`lineStyle.strokeGradient`), 텍스트 채움/외곽선(`textGradient`, `textStrokeGradient`), 표 셀 배경(`cellBackgroundGradient`).
5. **PDF 네이티브 벡터 출력**:
   - 동일 단일 별색 스톱 간(예: PANTONE 185 C 100% → 10% 또는 `[Paper]`): **`/Separation` 색공간 `/Shading`** 방출.
   - 서로 다른 별색 간 또는 별색↔CMYK 간(예: PANTONE 185 C → PANTONE 286 C, PANTONE 185 C → CMYK Black): **`/DeviceN` (`/NChannel` + `/Colorants` + `/Process` + `/MixingHints`) 색공간 `/Shading`** 방출.
   - 순수 CMYK 스톱 간: **`/DeviceCMYK` `/Shading`** 방출.
   - 다중 스톱 + 비선형 Midpoint: PDF **`/FunctionType 3` (Stitching Function)** + 구간별 **`/FunctionType 2` (Exponential Interpolation, $N = \ln(0.5) / \ln(m)$)** 정확 방출 (래스터 근사 금지).

---

## 2. 목표 및 완료 조건 (게이트 G7)

1. `@publix/core`와 `packages/layout-element`가 `GradientSwatch`, `GradientFillSpec`, `PrintGradientSpec`, 비선형 Midpoint 보간 수학을 **단일 소스**로 제공한다.
2. 브라우저 DOM, Canvas, Node 엔진(`printPostData`), PDF 출력 4개 경로가 **동일 엔진 기하 계산(`resolveGradientGeometry`)과 동일 보간 수학**을 공유한다.
3. PDF/X-4(`preserve`), PDF/X-1a(`preserve`), `convert-to-process`에서 선형·방사형·다중 스톱·비선형 Midpoint·별색↔별색·별색↔CMYK 그라디언트가 \*\*네이티브 PDF `/ShadingType 2`/`3`\*\*으로 출력되고 `validatePdfx4`, `validatePdfx1a`, `pdf-flatten`, Ghostscript `tiffsep` 실분판 검증을 모두 통과한다.
4. DTP DB/DTO/API/관리자 UI에서 그라디언트 스와치를 생성·수정·삭제·타이틀 오버라이드할 수 있다.
5. `layout-editor`에서 `GradientPanel` + 캔버스 위 \*\*Gradient Swatch Tool (`G`)\*\*로 스톱/중간점/각도/시작·끝점을 직관적으로 편집할 수 있으며, `NEWSPAPER_PROFILE`(`gradientEditing: false`)에서는 0건 노출된다.
6. Phase 6(분판 미리보기) 활성 시 `/DeviceN` 그라디언트가 각 판(CMYK + 별색판)에 정확한 농도 경사로 분리 표시된다.

---

## 3. 확정 데이터 계약 (Phase 0 `PrintColorSpec` 재사용)

### 3.1 코어 그라디언트 타입 (`@publix/core` 단일 정의)

```ts
export type GradientType = "linear" | "radial";

export type GradientStop = {
  /** 고유 스톱 ID (UI 드래그·Undo 추적용) */
  id: string;
  /** 0 ~ 100 (%) */
  position: number;
  /** ColorSwatchEntry 키 (Process/Spot/Tint/MixedInk/[Paper]/[Black] 허용; [None]/[Registration] 금지) */
  colorName: string;
  /** 로컬 Tint (0 ~ 100%, 기본 100, omit-when-default) */
  tint?: number;
  /**
   * 다음 스톱까지의 중간점 위치 (13 ~ 87%, 기본 50, omit-when-default).
   * 마지막 스톱에서는 생략.
   */
  midpoint?: number;
};

export type GradientSwatch = {
  kind: "gradient";
  type: GradientType;
  /** position 오름차순 정렬, 최소 2개 */
  stops: GradientStop[];
  description?: string;
};

export type GradientGeometryOverride = {
  /** 선형 각도 (deg, -180 ~ 180, 기본 0 = 좌→우) */
  angleDeg?: number;
  /** 시작점(선형) 또는 중심점(방사형) — 오브젝트 바운딩박스 정규화 좌표 (0~1, 기본 선형 auto / 방사형 0.5, 0.5) */
  startX?: number;
  startY?: number;
  /** 끝점(선형) 또는 외곽 원주점(방사형) — 정규화 좌표 */
  endX?: number;
  endY?: number;
  /** 방사형 초점 오프셋 정규화 좌표 (기본 = startX, startY) */
  focalX?: number;
  focalY?: number;
  /** 방사형 타원 종횡비 (0.1 ~ 10, 기본 1.0 = 정원) */
  aspectRatio?: number;
  /** 방향 반전 (기본 false) */
  reverse?: boolean;
};

export type GradientFillRef = {
  /** DocumentData.gradients 키 (이름 있는 스와치 참조) 또는 인라인 정의 */
  gradientName?: string;
  inline?: GradientSwatch;
  geometry?: GradientGeometryOverride;
  overprint?: boolean;
};

export type PrintGradientStop = {
  /** 0.0 ~ 1.0 */
  position: number;
  /** Phase 0 확정 PrintColorSpec 재사용 (중복 정의 금지) */
  colorSpec: PrintColorSpec;
  /** 0.13 ~ 0.87 (기본 0.5) */
  midpoint: number;
};

export type PrintGradientSpec = {
  type: GradientType;
  stops: PrintGradientStop[];
  /** 엔진이 오브젝트 바운딩박스(mm) 기준으로 해석한 절대 mm 벡터 */
  coordsMm:
    | { kind: "linear"; x0: number; y0: number; x1: number; y1: number }
    | {
        kind: "radial";
        x0: number;
        y0: number;
        r0: number;
        x1: number;
        y1: number;
        r1: number;
        aspectRatio: number;
        angleDeg: number;
      };
  overprint?: boolean;
  overprintMode?: 0 | 1;
};
```

---

## 4. 세분화된 작업 단위 (Work Units)

### WU-SC07-01: 코어 그라디언트 타입 · Midpoint 지수 보간 수학 · 검증기 (`@publix/core`)

- **신규 파일**:
  - `packages/core/src/lib/gradient-types.ts`
  - `packages/core/src/lib/gradient-math.ts`
  - `packages/core/src/lib/gradient-math.test.ts`
  - `packages/core/src/lib/gradient-validator.ts`
  - `packages/core/src/lib/gradient-validator.test.ts`
- **정확한 수학 계약 (`gradient-math.ts`)**:
  - **Midpoint 지수 $N$ 계산**:

    $$
    N(m) = \frac{\ln(0.5)}{\ln(m)}, \quad m \in [0.13, 0.87]
    $$

    (`m === 0.5`이면 정확히 `N = 1.0` 반환.)

  - **구간 보간 파라미터**: 스톱 $i$($p_i$)와 스톱 $i+1$($p_{i+1}$) 사이 위치 $t \in [p_i, p_{i+1}]$에 대해 정규화 $u = (t - p_i) / (p_{i+1} - p_i)$를 구하고, 비선형 가중치 $w = u^{N(m_i)}$로 잉크 채널 농도를 보간한다:

    $$
    \text{channel}(t) = (1 - w) \cdot c_i + w \cdot c_{i+1}
    $$

  - **화면 미리보기용 샘플링 (`sampleGradientToRgbStops`)**:
    - 비선형 Midpoint와 별색 감산 혼합(Subtractive Ink Mixing)을 CSS/Canvas가 단일 선형 구간으로 표현할 수 없으므로, 엔진이 각 스톱 구간을 \*\*적응형 고밀도 샘플링(최소 16분할, 색차 ΔE > 0.5 시 재귀 분할)\*\*하여 각 샘플 지점의 잉크 채널을 `blendSubtractiveInksToRgb`로 합성한 RGB 스톱 배열을 반환한다(단순 RGB 2점 선형 보간 금지 — 예: Cyan 100% → Yellow 100% 중간이 탁한 회색이 아니라 선명한 Green으로 정확히 표현되어야 함).

- **검증기 (`gradient-validator.ts`)**:
  - 스톱 ≥ 2개, `0 <= position <= 100`, `13 <= midpoint <= 87`, `[None]`/`[Registration]` 스톱 금지, 모든 `colorName`이 유효한 스와치 키인지 검증.

### WU-SC07-02: `packages/layout-element` 그라디언트 엔진 · 기하 해석 · 렌더링 · 참조 재기록

- **승인 필수:** `packages/layout-element/` 수정 전 승인 확보.
- **신규 파일**:
  - `packages/layout-element/src/types/style/gradient.type.ts`
  - `packages/layout-element/src/engine/gradient-registry-engine.ts`
  - `packages/layout-element/src/engine/gradient-geometry.ts` (단일 기하 해석기 — 선형 각도→바운딩박스 교점 투영, 방사형 초점·반경 계산, 회전/크로스페이지 스팬 일관 좌표 계산)
  - `packages/layout-element/src/engine/gradient-engine.test.ts`
- **수정 파일**:
  - `packages/layout-element/src/types/layout/document.type.ts` (`gradients?: Record<string, GradientSwatch>`, `omit-when-empty`)
  - `packages/layout-element/src/types/layout/frame.type.ts` (`backgroundGradient?: GradientFillRef`, `borderGradient?: GradientFillRef`, `FrameLineStyle.strokeGradient?: GradientFillRef`)
  - `packages/layout-element/src/types/style/text-style.type.ts` & `text-inline-style.type.ts` (`textGradient?: GradientFillRef`, `textStrokeGradient?: GradientFillRef`)
  - `packages/layout-element/src/types/layout/table.type.ts` (`TableCellData.backgroundGradient?: GradientFillRef`)
  - `packages/layout-element/src/types/print/post-data.type.ts` (`backgroundGradientSpec?: PrintGradientSpec`, `strokeGradientSpec?: PrintGradientSpec`, `textGradientSpec?: PrintGradientSpec`)
  - `packages/layout-element/src/engine/color-references.ts` (스와치 `rename`/`replace`/`merge`/`findUnusedSwatches`/`countSwatchReferences`에 **그라디언트 스톱 참조 경로 2곳 추가**: `DocumentData.gradients[*].stops[].colorName` 및 오브젝트 인라인 그라디언트 스톱)
  - `packages/layout-element/src/engine/frame-engine.ts`, `text-frame-engine.ts`, `table-engine.ts`, `paragraph-canvas.ts`, `paragraph-print.ts`
  - `packages/layout-element/src/components/layout/frame.element.ts`, `text-frame.element.ts`, `table.element.ts`, `document.element.ts`
- **엔진 우선 원칙**:
  - DOM/Canvas 요소는 `gradientRegistry.resolveCssGradient(fillRef, widthMm, heightMm)` 및 `gradientRegistry.resolveCanvasGradient(ctx, fillRef, rectPx)`만 호출하며, 두 메서드는 모두 `sampleGradientToRgbStops`와 `resolveGradientGeometry` 단일 엔진 함수를 소비한다.
  - 텍스트 그라디언트: Canvas 렌더링에서는 `ctx.createLinearGradient`/`createRadialGradient`를 텍스트 프레임(또는 글리프 런) 바운딩박스에 적용; DOM에서는 `background-clip: text`가 아닌 엔진 Canvas 경로로 100% 패리티 유지(`verify-canvas-parity.mjs` 통과).

### WU-SC07-03: PDF 네이티브 `/ShadingType 2` (Axial) · `/ShadingType 3` (Radial) 빌더 (`@publix/imaging`)

- **신규 파일**:
  - `packages/imaging/src/pdf/gradient-shading.ts`
  - `packages/imaging/src/pdf/gradient-shading.test.ts`
- **정확한 PDF 1.7 (§8.7.4) 객체 구조**:
  1. **셰이딩 색공간 결정 (`resolveShadingColorSpace`)**:
     - 모든 스톱을 `ResolvedInkPlan.resolveSpec()`으로 먼저 해소(Ink Aliasing·`convertToProcess`·`PDFX1A` Lab→CMYK 반영 완료).
     - **Case A (순수 Process CMYK)**: 색공간 `/DeviceCMYK`, 각 스톱 벡터 `[c, m, y, k]` (4채널).
     - **Case B (동일 단일 별색 1종 + `[Paper]`)**: 색공간 `[/Separation /<spotName> ...]`, 각 스톱 벡터 `[tint]` (1채널, `[Paper]`는 `[0]`).
     - **Case C (서로 다른 별색 2종 이상, 또는 별색 + CMYK/Mixed Ink 혼합)**: 색공간 `[/DeviceN [<unionColorants...>] /DeviceCMYK <Type4TintTransform> <NChannelAttributes>]`, 각 스톱 벡터는 합집합 채널 순서대로 `[t_0, t_1, ..., t_{K-1}]` (없는 채널은 `0`).
     - **중요**: 문서 내 `/Separation` 정의는 WU-SC03-02의 `SpotColorSpaceRegistry`와 **100% 동일 객체/바이트**를 재사용해 `R-CS-SPOT-CONSISTENCY`를 보장한다.
  2. **보간 함수 (`/Function`) 생성**:
     - 스톱이 2개이고 `p0 === 0 && p1 === 1`이면 단일 `/FunctionType 2` 딕셔너리: `<< /FunctionType 2 /Domain [0 1] /C0 [v0...] /C1 [v1...] /N <ln(0.5)/ln(m0)> >>`
     - 스톱이 3개 이상이거나 양 끝 스톱이 `0`/`1` 안쪽에 있으면 `/FunctionType 3` (Stitching Function):
       - `/Domain [0 1]`
       - `/Bounds [p_1, p_2, ..., p_{M-2}]` (필요 시 `p_0 > 0` 구간은 상수 `C0=C1=v_0`, `p_{M-1} < 1` 구간은 상수 `C0=C1=v_{M-1}` 포함)
       - `/Encode [0 1 0 1 ...]`
       - `/Functions [f_0, f_1, ...]` (각 구간 `f_i`는 `/FunctionType 2` + `/N <ln(0.5)/ln(m_i)>`)
  3. **셰이딩 딕셔너리**:
     - **Linear (`/ShadingType 2`)**: `<< /ShadingType 2 /ColorSpace <csRef> /Coords [x0Pt y0Pt x1Pt y1Pt] /Function <fnRef> /Extend [true true] >>`
     - **Radial (`/ShadingType 3`)**: `<< /ShadingType 3 /ColorSpace <csRef> /Coords [fxPt fyPt r0Pt cxPt cyPt r1Pt] /Function <fnRef> /Extend [true true] >>` (`aspectRatio !== 1`인 타원형 방사형 그라디언트는 `q ... cm /ShN sh Q` 변환 행렬로 정확히 표현)
  4. **오퍼레이터 방출**:
     - **배경 채움**: `q` → (오버프린트/투명도 `gs`) → 클리핑 경로(`re` 또는 둥근모서리/타원 경로) → `W n` → (필요 시 타원 `cm`) → `/ShN sh` → `Q`.
     - **테두리 / 직선 스트로크**: 스트로크 외곽선을 기하 경로(또는 패턴 `/PatternType 2` Shading Pattern + `SCN S`)로 방출 (`PatternType 2 << /Type /Pattern /PatternType 2 /Shading <shRef> /Matrix [...] >>` 사용 시 PDF 1.3\~1.7 및 PDF/X-1a/X-4에서 `CS /Pattern`, `/PatN SCN`, `S`로 모든 선 굵기·점선·캡·화살표를 완벽 지원!).
     - **텍스트 채움/외곽선**: `BT` 내 `Tr = 7`(클리핑 텍스트) 또는 `/PatternType 2` Shading Pattern(`cs /Pattern /PatN scn`)으로 글리프 벡터 무손실 유지.
- **필수 테스트 (`gradient-shading.test.ts`)**:
  - 3-스톱 별색↔CMYK 비선형 Midpoint(`m = 0.25`, `0.75`) PDF 객체 트리 검증(`/ShadingType 2·3`, `/FunctionType 3`, `/N` 값 오차 `< 1e-6`, `/DeviceN /NChannel` 속성 일치).

### WU-SC07-04: `render-pdf.ts` 통합 · `pdf-flatten` 평탄화 · `tiffsep` 실분판 검증

- **수정 파일**:
  - `packages/imaging/src/pdf/draw-background.ts`, `draw-border.ts`, `draw-line.ts`, `draw-table-border.ts`
  - `packages/pdf-renderer/src/document-pdf/render-pdf.ts`
  - `packages/pdf-renderer/src/document-pdf/pdfx4/spot-color-registry.ts` (이미 `/Resources /Shading` 및 `/Pattern` 스캔 지원 여부 확인·보강)
  - `packages/pdf-flatten/src/` (승인 후: `/ShadingType 2·3` + `/DeviceN`이 투명 오브젝트와 교차할 때 PDF/X-1a 평탄화 정확성 검증 및 필요 시 보강)
- **신규 통합 테스트**:
  - `packages/pdf-renderer/src/document-pdf/render-pdf-gradient-spot.integration.test.ts`:
    - ① 단일 별색 100%→0% 선형 그라디언트 → `validatePdfx4(preserve)` + `tiffsep`에서 별색판만 100%→0% 경사, CMYK 0%.
    - ② PANTONE 185 C → PANTONE 286 C 방사형 그라디언트 → `tiffsep`에서 두 별색판이 상호 보완 경사(중심 185C 100%/286C 0% → 외곽 185C 0%/286C 100%), CMYK 0%.
    - ③ PANTONE 185 C → CMYK Black (Midpoint 30%) → `tiffsep`에서 30% 위치의 양 판 농도가 각각 50%(±3%)인지 픽셀 검증.
    - ④ `spotColorPolicy: 'convert-to-process'` 및 `PDF/X-1a` 평탄화 통과 검증.

### WU-SC07-05: DTP DB · DTO · API · 관리자 그라디언트 스와치 CRUD (`@publix/dtp-*`, `apps/dtp/*`)

- **승인 필수:** Prisma 마이그레이션 승인 후 착수.
- **수정/신규 파일**:
  - `packages/dtp/db/prisma/schema.prisma`: `GradientSwatch` (`dtp_gradient_swatch`: `uid`, `companyUid`, `name`, `type` `LINEAR|RADIAL`, `stops Json`, `isUse`, `@@unique([companyUid, name])`) 및 `TitleGradientItem` (`dtp_title_gradient_item`: `OVERRIDE|EXTEND|HIDE`) 추가.
  - `packages/dtp/db/src/lib/resolve-effective-resources.ts`: `EffectiveGradient`, `applyGradientOverride` 추가.
  - `packages/dtp/dto/src/resource/gradient.schema.ts` & `gradient.response.ts`.
  - `apps/dtp/api/src/modules/admin/resource/gradient/`: `gradient.route.ts`, `gradient.controller.ts`, `gradient.service.ts` (`companyUid` 격리).
  - `apps/dtp/layout/src/components/gradient/gradient-dialog.tsx` 및 `/admin/color` 탭(색상 / 그라디언트 / 컬러북) 연동.

### WU-SC07-06: `@publix/ui` 그라디언트 램프 프리미티브 & `layout-editor` Gradient Panel / Tool / Preflight

- **신규 파일 (`@publix/ui`)**:
  - `packages/ui/src/components/ui/gradient-ramp-editor.tsx` — 인터랙티브 그라디언트 바: 클릭으로 스톱 추가, 드래그로 스톱 위치 이동, 아래로 드래그해 스톱 삭제, 상단 다이아몬드 핸들로 Midpoint(13–87%) 조절, 스톱 선택 시 `SwatchBadge` 표시.
- **수정/신규 파일 (`@publix/layout-editor`)**:
  - `packages/layout-editor/src/components/features/features.ts`: `gradientEditing?: boolean` (`NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`, `DEFAULT_FEATURES: false`).
  - `packages/layout-editor/src/components/gradient/gradient-panel.tsx`: 선형/방사형 전환, 각도 입력, 반전, `GradientRampEditor`, 선택 스톱의 스와치 선택기 + `TintSlider`, Overprint 체크박스, "스와치로 저장" 버튼.
  - `packages/layout-editor/src/components/canvas/gradient-swatch-tool.ts`: 캔버스 위 **Gradient Swatch Tool (`G`)** — 마우스 드래그로 시작점→끝점 벡터(각도·길이·중심점) 실시간 조작, Shift 누르면 45° 스냅, 드래그 종료 시 단일 Undo 스냅샷 커밋.
  - `packages/layout-editor/src/lib/preflight/rules/gradient-rules.ts`:
    - `gradient-spot-tac-exceeded` (`warning`, `dtp`): 별색/CMYK 혼합 그라디언트의 중간 구간 합산 잉크량이 TAC 임계치 초과 시 검출.
    - `gradient-missing-stop-swatch` (`error`, `dtp`): 그라디언트 스톱이 삭제/미정의 스와치를 참조할 때 검출.
    - `gradient-band-length-warning` (`info`, `dtp`): 좁은 농도 변화(예: 10% 차이)가 150mm 이상 길게 펼쳐져 밴딩 위험이 있을 때 안내.

### WU-SC07-07: Phase 6 (분판 미리보기) 호환성 검증

- Phase 6(분판 미리보기)가 활성화된 환경에서 `/Separation` 및 `/DeviceN` 그라디언트가 Ghostscript `tiffsep` 분판 파이프라인을 통해 각 잉크판별 농도 경사·오버프린트·TAC 히트맵으로 정확히 렌더링되는지 회귀 테스트 추가.

---

## 5. 검증 게이트 (G7)

```bash
cd packages/core && pnpm tsc --noEmit && pnpm vitest run src/lib/gradient-math.test.ts src/lib/gradient-validator.test.ts
cd packages/layout-element && pnpm tsc --noEmit && pnpm vitest run src/engine/gradient-engine.test.ts && node scripts/verify-engine-dom-free.mjs && node scripts/verify-canvas-parity.mjs
cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run src/pdf/gradient-shading.test.ts
cd packages/pdf-renderer && pnpm tsc --noEmit && pnpm vitest run src/document-pdf/render-pdf-gradient-spot.integration.test.ts
bash packages/pdf-flatten/test/run-tests.sh
cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run src/lib/preflight/rules/gradient-rules.test.ts
cd apps/cts/pdf-gen && pnpm tsc --noEmit && pnpm vitest run
```

---

## 6. 금지 사항 (DO NOT)

1. 사용자 별도 실행 지시 없이 Phase 7 구현에 선제 착수하지 않는다.
2. PDF 출력 시 그라디언트를 래스터 PNG/TIFF 이미지로 구워서 임베딩하지 않는다(네이티브 `/ShadingType 2`·`3` 필수).
3. Midpoint가 `50%`가 아닌 그라디언트를 단순 선형(`/N 1`)으로 근사하지 않는다.
4. 서로 다른 별색 간 그라디언트를 강제로 CMYK로 분해하지 않는다(`/DeviceN` `/Shading` 필수).
5. `NEWSPAPER_PROFILE` (`gradientEditing: false`)에서 그라디언트 패널·도구(`G`)·스와치 탭이 노출되게 하지 않는다.
