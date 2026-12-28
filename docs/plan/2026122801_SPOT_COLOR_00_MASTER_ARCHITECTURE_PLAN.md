# 2026122801 — 별색(Spot Color) 지원 Phase 0: 마스터 아키텍처 및 계약 설계

> **상태 (2026-12-28):** 계획. 구현 전. 이 문서는 `docs/plan/2026122801~2026122807_SPOT_COLOR_*.md` 7부작 구현 계획서의 **단일 마스터 계약서**다. 이 문서는 설계·구현 지침이며 코드 변경을 포함하지 않는다. **사용자 결정 (2026-12-28):** ① 상용 DTP를 목표로 하며 **InDesign 업계 표준 범위를 1차부터 완벽 지원**한다(단일 별색 `/Separation`, 혼합 잉크 `/DeviceN`·`/NChannel` + Mixed Ink Group, Tint Swatch + 로컬 Tint 0–100%, Overprint Fill/Stroke + `[Black]` 100% 자동 오버프린트 + `/OPM 1`, Ink Manager + Ink Aliasing + `PrintingOrder`/`Solidities`, 시스템 예약 스와치 `[None]`/`[Paper]`/`[Black]`/`[Registration]`, 스와치 삭제 치환·병합·미사용 정리). ② **CTS의 PDF·TIFF는 CMYK 고정**이며 지원 대상이 아니다. ③ **CTS에서 외부/광고 이미지를 통한 별색 유입은 사고**로 간주하며 본 계획에서 고려하지 않는다. ④ \*\*분판 미리보기(Separation Preview)는 옵션(Phase 6)\*\*으로 계획에 포함하되 별도 지시가 있을 때 실행한다. ⑤ DTP 관리자(`/admin/color`, `TitleColorOverride`, `OutputPreset`)와 `layout-editor` 양쪽 모두 색상 구성 편집 항목이 존재하므로 동시 설계·연동한다. ⑥ **ACB(Adobe Color Book, `.acb`) 파일의 업체 단위 Import / Export**를 필수 지원한다. **작업 기간 및 리소스 무제한 원칙 (필독):** **본 작업에는 작업 기간과 리소스가 얼마든지 제공 가능하다.** 구현을 수행하는 그린필드 에이전트는 작업량·파일 수·기간 부담을 이유로 **임의로 기능을 축소하거나, MVP/부분 구현으로 타협하거나, 근사 구현(approximation)·중복 구현·덮어쓰기식 구현·임시 우회(shim/fallback)를 선택해서는 절대 안 된다.** 상용 DTP 규격 정합성과 장기 유지보수성만이 유일한 기준이다. **승인 대기 (§8):** ① `packages/layout-element/` 서브모듈 수정 승인(`AGENTS.md` 규정) ② `packages/dtp/db` Prisma 스키마 변경 및 마이그레이션 ③ `packages/pdf-flatten` C++ 네이티브 바이너리(`build/flatten-pdf`) 재빌드·배치 ④ Phase 3 완료 후 대표 지면의 실제 인쇄소 RIP 분판 시험 출력 및 외부 상용 Preflight 1회. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · **엔진 우선 원칙**(`packages/layout-element/docs/ENGINE.md`) · **단일 소스 원칙**.

---

## 1. 시리즈 문서 맵 및 실행 순서

| 단계 | 파일명 | 대상 패키지 / 앱 | 선행 단계 | 검증 게이트 |
| --- | --- | --- | --- | --- |
| Phase 0 | `2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md` | 전체 계약(본 문서) | — | G0 |
| Phase 1 | `2026122802_SPOT_COLOR_01_CORE_AND_ACB_PLAN.md` | `@publix/core`, `@publix/imaging` | Phase 0 | G1 |
| Phase 2 | `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` | `packages/layout-element` (서브모듈) | Phase 1 + 승인 ① | G2 |
| Phase 3 | `2026122804_SPOT_COLOR_03_PDF_OUTPUT_AND_FLATTEN_PLAN.md` | `@publix/imaging`, `@publix/pdf-renderer`, `packages/pdf-flatten`, `apps/dtp/pdf-gen` | Phase 1, 2 + 승인 ③ | G3 |
| Phase 4 | `2026122805_SPOT_COLOR_04_DTP_BACKEND_ADMIN_COLORBOOK_PLAN.md` | `@publix/dtp-db`, `@publix/dtp-dto`, `@publix/dtp-storage`, `apps/dtp/api`, `apps/dtp/layout` | Phase 1 + 승인 ② | G4 |
| Phase 5 | `2026122806_SPOT_COLOR_05_LAYOUT_EDITOR_UI_AND_PREFLIGHT_PLAN.md` | `@publix/ui`, `@publix/layout-editor`, `@publix/dto` | Phase 2, 4 | G5 |
| Phase 6 (옵션) | `2026122807_SPOT_COLOR_06_SEPARATION_PREVIEW_OPTION_PLAN.md` | `apps/dtp/pdf-gen`, `apps/dtp/api`, `@publix/layout-editor` | Phase 3, 5 + 별도 지시 | G6 |

---

## 2. 배경 — 현재 코드베이스 실측 상태 (2026-12-28)

### 2.1 반드시 재사용해야 하는 기존 자산 (중복 구현 금지)

| 자산 | 위치 | 재사용 역할 |
| --- | --- | --- |
| PDF/X-4 별색·DeviceN 검증기 | `packages/pdf-renderer/src/document-pdf/pdfx4/spot-color-registry.ts` | ISO 15930-7 §6.4.3.4 `/Separation`·`/DeviceN`·`/NChannel` 일관성(`R-CS-SPOT-CONSISTENCY`), `All`/`None`, `DISCOURAGED_SPOT_NAMES`, `/Colorants`, `/Process`, `/MixingHints` 검증 |
| PDF/X-1a 투명도 평탄화기 | `packages/pdf-flatten/src/flatten_core.cpp`, `pdf_rewriter.cpp` | `Space::kDeviceN`, `preserve_spots`, `spot_tints`, `overprint`, `/OPM == 1`, `--scrub-transparency` |
| 출력 프리셋 별색 정책 | `packages/dtp/db/prisma/schema.prisma` (`OutputPreset.spotColorPolicy`) | `preserve` / `convert-to-process` 정책 전달 |
| CMYK 퍼센트↔바이트 유틸 | `packages/core/src/lib/cmyk-percent.ts` | `cmykPercentToByte`, `cmykByteToPercent` 단일 소스 |
| CMYK→RGB 승산식 | `packages/layout-element/src/engine/color-conversion.ts` | `cmykToRgb`, `rgbToHex`, `opacityToHex` |
| ICC 헤더 검사기 | `packages/imaging/src/color/icc-profile.ts` | `inspectIccProfile`, `getIccProfileId`, `getIccColorSpaceChannelCount` |
| PDF 도면·투명도 헬퍼 | `packages/imaging/src/pdf/draw-*.ts`, `opacity-gs.ts`, `pdf-units.ts` | 7종 도면 연산 및 `ExtGState` 리소스 관리 |
| 문서 단일 소스 컨텍스트 | `packages/layout-editor/src/contexts/document-resources-context.tsx` | `document-wins` 모델 (`STYLE_AND_COLOR_EDITING.md`) |
| 피처 플래그 단일 병합점 | `packages/layout-editor/src/components/features/features.ts` | `NEWSPAPER_PROFILE` vs `DTP_PROFILE` CTS 격리 |
| DTP 유효 리소스 해석기 | `packages/dtp/db/src/lib/resolve-effective-resources.ts` | `applyColorOverride`, `resolveEffectiveResources` |

### 2.2 현재 코드베이스의 근본적 제약

1. **엔진 색상 모델**: `packages/layout-element/src/types/style/color.type.ts`가 `CMYKColor = { c, m, y, k }`와 `CMYKColorSet = { [name: string]: CMYKColor }`만 정의한다. Process/Spot 구분, Lab 대체 색공간, Tint(농도), Overprint(중복인쇄), Mixed Ink, 시스템 스와치 4종이 없다.
2. **Tint와 Opacity 미분리**: `FrameData.backgroundOpacity`·`opacity`, `TableCellData.backgroundOpacity`만 존재한다. InDesign에서 별색 30%는 \*\*불투명 30% 망점(Knockout, `0.3 scn`, 평탄화 불필요)\*\*이지 알파 0.3(`/ca 0.3`)이 아니다.
3. **`pdf-lib` 고수준 API 의존**: `packages/pdf-renderer/src/document-pdf/render-pdf.ts`의 `createColorEmitter`와 `packages/imaging/src/pdf/draw-*.ts` 7종이 `pdf-lib`의 `cmyk()`/`setFillingColor()`/`drawRectangle()`/`drawText()`에 의존한다. `pdf-lib` 1.17.1은 `/Separation`·`/DeviceN` 고수준 API가 없으므로 원시 오퍼레이터(`cs`/`CS`/`scn`/`SCN` + `/ColorSpace` + `/ExtGState`) 방출 계층이 필요하다.
4. **DTP DB/API/관리자**: `dtp_color` 및 `dtp_title_color_item`이 CMYK 4개 `Int` 컬럼만 가지며, 업체 단위 `.acb` 컬러북 저장·검색·Import/Export 구조가 없다.
5. **편집기 UI**: `packages/layout-editor` 내 색상 소비처가 약 40개 파일에 분산되어 있으며 모두 CMYK 전용으로 작성되어 있다.

---

## 3. 목표 및 비목표

### 3.1 목표 (완료 조건)

1. InDesign 업계 표준 별색 기능 전 영역(Process/Spot, CMYK/Lab, Tint Swatch + 로컬 Tint, Mixed Ink Swatch + Mixed Ink Group, Overprint Fill/Stroke + `[Black]` 100% 자동 오버프린트, Ink Manager + Ink Aliasing + `PrintingOrder`/`Solidities`, 시스템 스와치 4종, 스와치 삭제 치환·병합·미사용 정리, 업체 단위 `.acb` Import/Export)이 1차에서 누락 없이 완성된다.
2. 브라우저 DOM, Canvas, Node 엔진(`printPostData`), PDF 출력 4개 경로가 **단일 색상 해석 엔진**을 공유하며 불일치가 0건이다.
3. 생성된 `PDF/X-4`(`preserve`), `PDF/X-1a`(`preserve`), `convert-to-process` 파일이 모두 자체 검증기(`validatePdfx4`, `validatePdfx1a`), `pdf-flatten` 회귀, Ghostscript `tiffsep` 실분판 검증을 통과한다.
4. CTS(`NEWSPAPER_PROFILE`, `apps/cts/pdf-gen`, `apps/cts/layout`)의 기존 동작과 출력 산출물이 바이트 단위로 동일하게 보존된다.

### 3.2 목표가 아닌 것 (명시적 경계)

* **CTS PDF·TIFF 별색 지원**: CTS는 CMYK 고정.
* **CTS/DTP 외부·광고 이미지(EPS/PDF/TIFF/PSD)를 통한 별색 유입 처리**: 사용자 결정에 따라 본 계획 범위 밖(기존 `image-to-pdf-snippet.ts`의 `spotColorPolicy` 동작만 유지).
* **그라디언트 기능 자체 신규 개발**: 현재 `layout-element`에 그라디언트 도형/채움 기능이 없다. 단, `PrintColorSpec`은 추후 그라디언트 스톱 배열이 그대로 재사용할 수 있는 구조로 설계한다.
* **Phase 6(분판 미리보기) 즉시 구현**: 설계와 인터페이스는 확정하되, 코드 구현은 사용자의 별도 지시 시 착수한다.

---

## 4. 핵심 설계 결정 (SC-D1 \~ SC-D12)

* **SC-D1 (레거시 100% 하위 호환 & Byte-Identity)**: `ColorSwatchEntry`는 기존 순수 `CMYKColor` (`{ c, m, y, k }`)를 그대로 수용한다. 직렬화 시 `colorType === 'process' && colorModel === 'cmyk'`이며 추가 메타(`systemRole`/`inkType`/`solidity`/`bookRef`/`description`)가 없는 스와치는 레거시 `{ c, m, y, k }` 형태로 저장한다. `tint === 100`, `overprint === false` 등 기본값 필드는 키 자체를 생략(`omit-when-default`)한다.
* **SC-D2 (엔진 우선 & 단일 소스)**: 색상 해석(DAG 추적, Tint 곱셈 결합, Mixed Ink 채널 계산, Lab→sRGB, `[Black]` 자동 오버프린트 판정)은 순수 TypeScript 엔진 모듈에서만 수행한다. DOM 요소, React UI, PDF 렌더러는 해석 결과를 소비만 하며 공식을 중복 작성하지 않는다.
* **SC-D3 (Tint vs Opacity 직교 분리)**: `tint`(0–100%)는 불투명 망점 농도다. 화면에서는 백지`(255,255,255)` 기준 선형 반사율 보간(알파 금지), PDF에서는 `/Separation`·`/DeviceN`의 `scn`/`SCN` 값(`tint / 100`)으로 방출한다. `opacity`(0–1)는 기존 `/ca`·`/CA` 경로를 그대로 유지한다.
* **SC-D4 (CIE Lab D50 정식 색관리)**: `.acb` 및 Lab 스와치는 ICC 표준 **D50** 백색점(`0.96422, 1.0, 0.82521`)을 기준으로 한다. 화면 표시용 sRGB는 Bradford 색순응(D50→D65) + IEC 61966-2-1 감마 인코딩으로 변환한다. PDF/X-1a 및 Process 분해용 CMYK는 반드시 OutputIntent ICC 프로파일을 통해 변환하며 간이 수식 폴백을 두지 않는다.
* **SC-D5 (2계층 업체 컬러북 구조)**: 업체 단위 `.acb` 파일(수천 색)은 `dtp_color_book` + `dtp_color_book_entry` 테이블에 저장하고, `dtp_color`(회사 기본 스와치) 및 `DocumentData.colors`(문서 스와치)에는 사용자가 선택한 별색만 편입한다. 컬러북 삭제 시 이미 편입된 스와치는 `colorBookUid = null`로 독립 보존한다.
* **SC-D6 (시스템 예약 스와치 4종)**: `[None]`, `[Paper]`, `[Black]`, `[Registration]`은 삭제·이름변경 불가. `[None]`은 그리기 연산 생략, `[Paper]`는 백지(인쇄판 0% 녹아웃), `[Black]`은 `K=100` Process + `overprintBlack100` 대상, `[Registration]`은 PDF `/Separation /All`로 방출한다.
* **SC-D7 (스와치 DAG 무결성)**: `TintColorSwatch`는 `BaseColorSwatch`만 부모로 허용(다단계 Tint 중첩 금지, InDesign 동일), `MixedInkColorSwatch`는 최소 1개 이상의 `spot` 성분 포함·최대 16채널·중복 성분 금지. 부모 삭제 시 반드시 `replaceColorInDocumentData`로 대체 스와치 치환을 강제한다.
* **SC-D8 (Ink Manager 단일 해석 지점)**: Ink Aliasing(`aliasTo`), 개별/전체 Process 변환(`convertToProcess`, `allSpotsToProcess`), `useStandardLabValues`, `PrintingOrder`, `Solidities`는 `renderPdf` 진입 전 `resolveInkPlan` 1곳에서만 해석한다.
* **SC-D9 (문서 전역 Separation/DeviceN 바이트 일관성)**: 다중 청크 렌더링(`chunkPages`)에서도 동일 `spotName`은 문서 전체에서 바이트 단위 동일한 `AlternateSpace`와 `TintTransform`을 생성한다(`spot-color-registry.ts` `R-CS-SPOT-CONSISTENCY` 100% 통과).
* **SC-D10 (DeviceN Type 4 PostScript `TintTransform`)**: 다중 채널 혼합 잉크는 감산 혼합식 $1 - \prod_{i=1}^{N}(1 - t_i \cdot w_{i,k})$을 PDF 1.3\~1.7 호환 Type 4 PostScript Calculator 함수로 생성한다.
* **SC-D11 (PDF/X-1a vs PDF/X-4 AlternateSpace 규격 분기)**: `PDF/X-4` + `preserve`는 Lab 또는 DeviceCMYK `AlternateSpace`를 허용한다. `PDF/X-1a` + `preserve`는 ISO 15930-1 §6.3.3에 따라 반드시 `DeviceCMYK`(OutputIntent ICC 변환) `AlternateSpace`만 방출한다.
* **SC-D12 (CTS 완전 격리)**: `LayoutEditorFeatures.spotColorEditing` (`NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`). `apps/cts/*`는 코드·DB·출력 모두 무변경.

---

## 5. 확정 공통 데이터 계약 (Single Source of Truth)

### 5.1 스와치 타입 (`@publix/core` 단일 정의 → 전 패키지 import)

```ts
export type LabColor = {
  /** 0 ~ 100 */
  l: number;
  /** -128 ~ 127 */
  a: number;
  /** -128 ~ 127 */
  b: number;
};

export type CMYKColor = {
  /** 0 ~ 255 바이트 스케일 */
  c: number;
  m: number;
  y: number;
  k: number;
};

export type ColorBookRef = {
  bookId: string;
  bookName: string;
  code: string;
  acbVersion?: number;
};

export type InkType = 'normal' | 'opaque' | 'opaque-ignore' | 'transparent';

export type SystemSwatchRole = 'none' | 'paper' | 'black' | 'registration';

export type BaseColorSwatch = {
  kind: 'base';
  colorType: 'process' | 'spot';
  colorModel: 'cmyk' | 'lab';
  /** 0~255. colorModel==='cmyk'일 때 원본, 'lab'일 때 ICC 변환 캐시/폴백 */
  cmyk: CMYKColor;
  /** D50 Lab. colorModel==='lab'일 때 원본 */
  lab?: LabColor;
  /** PDF `/Separation` 판 이름. colorType==='spot'일 때 필수(미지정 시 스와치 키) */
  spotName?: string;
  systemRole?: SystemSwatchRole;
  inkType?: InkType;
  /** 0.0 ~ 1.0 (PDF /MixingHints /Solidities) */
  solidity?: number;
  bookRef?: ColorBookRef;
  description?: string;
};

export type TintColorSwatch = {
  kind: 'tint';
  /** BaseColorSwatch 키만 허용 (사이클 금지) */
  parentName: string;
  /** 0 ~ 100 (%) */
  tint: number;
  description?: string;
};

export type MixedInkComponent = {
  /** 'Cyan'|'Magenta'|'Yellow'|'Black' 또는 별색 BaseColorSwatch 키 */
  name: string;
  type: 'process' | 'spot';
  /** 0 ~ 100 (%) */
  tint: number;
};

export type MixedInkColorSwatch = {
  kind: 'mixed-ink';
  /** 최소 1개 spot 포함, 1~16개 채널, 이름 중복 금지 */
  components: MixedInkComponent[];
  groupId?: string;
  description?: string;
};

export type MixedInkGroupDef = {
  id: string;
  name: string;
  inks: Array<{
    name: string;
    type: 'process' | 'spot';
    initialPct: number;
    repeat: number;
    incrementPct: number;
  }>;
};

export type ColorSwatchEntry =
  | CMYKColor
  | BaseColorSwatch
  | TintColorSwatch
  | MixedInkColorSwatch;

export type CMYKColorSet = Record<string, ColorSwatchEntry>;
```

### 5.2 출력용 해석 색상 (`PrintColorSpec`)

```ts
export type SpotAlternateSpec =
  | { model: 'cmyk'; cmyk: CMYKColor }
  | { model: 'lab'; lab: LabColor; fallbackCmyk: CMYKColor };

export type PrintColorSpec =
  | { kind: 'none' }
  | { kind: 'paper' }
  | {
      kind: 'process';
      cmyk: CMYKColor;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    }
  | {
      kind: 'registration';
      tint: number; // 0~100
      overprint?: boolean;
    }
  | {
      kind: 'spot';
      spotName: string;
      tint: number; // 0~100
      alternate: SpotAlternateSpec;
      inkType?: InkType;
      solidity?: number;
      overprint?: boolean;
    }
  | {
      kind: 'devicen';
      colorants: Array<{
        name: string; // 'Cyan'|'Magenta'|'Yellow'|'Black' 또는 spotName
        type: 'process' | 'spot';
        tint: number; // 0~100
        alternate?: SpotAlternateSpec;
        solidity?: number;
      }>;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    };
```

### 5.3 잉크 관리자 설정 (`InkManagerConfig`)

```ts
export type SpotInkOverride = {
  convertToProcess?: boolean;
  aliasTo?: string;
  printingOrder?: number;
  inkType?: InkType;
  solidity?: number;
};

export type InkManagerConfig = {
  allSpotsToProcess?: boolean;
  useStandardLabValues?: boolean;
  inks?: Record<string, SpotInkOverride>;
  /** [Black] 100% 자동 오버프린트 (기본 true) */
  overprintBlack100?: boolean;
  /** 기본 Overprint Mode (기본 1 = non-zero overprint mode) */
  defaultOverprintMode?: 0 | 1;
};
```

---

## 6. 패키지 의존성 토폴로지 (Topology Preflight)

```text
@publix/core (TS source)
  └─ @publix/imaging (TS source; Lab/ICC, ACB v1, PDF Spot/DeviceN/Overprint ops)
       ├─ packages/layout-element (submodule — dist/ 빌드 소비처 확인 필수, 수정 전 승인 ①)
       │    └─ @publix/pdf-renderer (TS source; InkPlan, renderPdf, X-4/X-1a)
       │         ├─ apps/dtp/pdf-gen
       │         └─ apps/cts/pdf-gen (무변경 회귀 보장)
       ├─ @publix/dtp-db (Prisma — 수정 전 승인 ②)
       │    └─ @publix/dtp-dto (Zod)
       │         └─ apps/dtp/api
       ├─ @publix/ui (SwatchBadge, LabColorInputs, TintSlider)
       │    └─ @publix/layout-editor (TS source)
       │         ├─ apps/dtp/layout
       │         └─ apps/cts/layout (spotColorEditing: false)
packages/pdf-flatten (C++ CLI `build/flatten-pdf` — 재빌드 시 승인 ③)
```

---

## 7. 전역 검증 게이트 (G0 \~ G6)

| 게이트 | 통과 기준 (모두 충족 시 완료) |
| --- | --- |
| G0 | 7개 계획서 간 타입·DB·API·PDF 오퍼레이터 계약 불일치 0건 |
| G1 | `packages/core`·`packages/imaging` `tsc --noEmit` + 신규 테스트 전부 PASS + 커버리지 ≥ 80% |
| G2 | `packages/layout-element` `tsc --noEmit` + Vitest + `verify-engine-dom-free.mjs` + `verify-canvas-parity.mjs` + 기존 CMYK 문서 byte-identity PASS |
| G3 | `packages/pdf-renderer`·`apps/dtp/pdf-gen` `tsc --noEmit` + `validatePdfx4(preserve)` + `validatePdfx1a(preserve)` + `pdf-flatten/test/run-tests.sh` + Ghostscript `tiffsep` 실분판 + `apps/cts/pdf-gen` byte-identity PASS |
| G4 | `@publix/dtp-db` 마이그레이션 + `@publix/dtp-dto` + `apps/dtp/api` 통합 테스트(2,500색 ACB 왕복·`companyUid` 격리) + `apps/dtp/layout` `tsc --noEmit` PASS |
| G5 | `@publix/ui`·`@publix/layout-editor` `tsc --noEmit` + Vitest + `NEWSPAPER_PROFILE` 비노출 회귀 + DTP E2E(컬러북→Tint/Overprint→Mixed Ink Group→Ink Manager→Undo/Redo) PASS |
| G6 (옵션) | *(별도 지시 시)* Ghostscript `tiffsep` 분판 미리보기 API + 오버프린트/TAC 합성 픽셀 검증 PASS |

---

## 8. 승인 필요 항목

1. `packages/layout-element/` 서브모듈 수정 및 `dist/` 재빌드 (`AGENTS.md` 규정).
2. `packages/dtp/db/prisma/schema.prisma` 변경 및 마이그레이션 적용.
3. `packages/pdf-flatten` C++ 수정 및 `build/flatten-pdf` 재빌드·배포.
4. Phase 3 완료 후 대표 지면의 실제 인쇄소 RIP 분판 출력 및 외부 Preflight(Acrobat Output Preview / callas pdfToolbox) 1회 검증.

---

## 9. 참고 문서

* `AGENTS.md`, `RULES.md`, `DESIGNS.md`
* `packages/layout-element/docs/ENGINE.md`, `packages/layout-element/docs/RESOURCE.md`, `packages/layout-element/docs/NAMED_STYLE.md`
* `packages/layout-editor/docs/STYLE_AND_COLOR_EDITING.md`, `packages/layout-editor/docs/FEATURES.md`
* `docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md`, `docs/plan/2026122701_PDFX1A_IMPLEMENTATION_PLAN.md`