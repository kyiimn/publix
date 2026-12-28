# 2026122804 — 별색(Spot Color) 지원 Phase 3: PDF 출력 · `DeviceN` · DTP 외부 아트워크 별색 · `InkManager` · 평탄화 파이프라인

> **상태 (2026-12-28):** ✅ **구현 완료** — WU-SC03-01 ~ WU-SC03-09 전 항목 구현 및 G3 검증 완료(상세 작업 내역은 §6). 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](./2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **선행 조건:** Phase 1(`@publix/imaging` Lab/ICC 변환), Phase 2(`PrintColorSpec` 방출). **대상 패키지:** `@publix/imaging` (`packages/imaging/src/pdf/`, `packages/imaging/src/image/`), `@publix/pdf-renderer` (`packages/pdf-renderer`), `packages/pdf-flatten` (C++ 네이티브 — 수정·빌드 시 승인 ③), `apps/dtp/pdf-gen`. **CTS 절대 불변 (DTP와 명확히 분리):** `apps/cts/pdf-gen`의 PDF 및 TIFF 파이프라인은 **CMYK 고정**이며 CTS에서 외부/광고 이미지를 통한 별색 유입은 고려하지 않는다. 본 단계의 외부 아트워크 별색 보존·PSD/TIFF 별색 채널 추출·그레이스케일 별색 착색은 **DTP 파이프라인 전용**으로 배선하며, `apps/cts/pdf-gen`은 일절 수정하지 않고 바이트 동등성을 회귀 검증한다. **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** 별색을 CMYK로 미리 뭉개서 내보내거나, PSD/TIFF 별색 채널을 ImageMagick `-colorspace CMYK`로 파괴하거나, Type 4 PostScript `TintTransform`을 생략하거나, `validatePdfx4`/`validatePdfx1a` 규칙을 완화하는 우회를 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

---

## 1. 배경 — 현재 상태 및 재사용 자산

- `packages/pdf-renderer/src/document-pdf/render-pdf.ts` (2,085줄): `pdf-lib` 1.17.1로 청크 단위(`chunkPages`) 렌더링 후 `mergePdfs` 결합 → PDF/X-4(`deduplicateIccStreams → stampPdfx4 → validatePdfx4`) 또는 PDF/X-1a(`flattenPdf → stampPdfx1a → validatePdfx1a`).
- `packages/pdf-renderer/src/document-pdf/pdfx4/spot-color-registry.ts`: ISO 15930-7 §6.4.3.4 기준 `/Separation`·`/DeviceN`·`/NChannel` 문서 전역 일관성 검증기 이미 완성.
- `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts` & `packages/imaging/src/image/image-to-pdf.ts`: EPS/PDF/PDF 호환 AI는 Ghostscript(`spotColorPolicy`)로 변환되나, **PSD/TIFF는 ImageMagick `-colorspace CMYK`를 타면서 별색 채널·듀오톤이 유실**된다. 또한 배치 PDF/EPS에 대한 Ink Manager 별칭·개별 원색 변환·문서 스와치와의 `R-CS-SPOT-CONSISTENCY` 정합 계층이 없다.
- `packages/imaging/src/pdf/`: `draw-background.ts`, `draw-border.ts`, `draw-line.ts`, `draw-table-border.ts`, `draw-diagonal.ts`, `draw-text-decoration.ts`, `draw-column-rules.ts`, `opacity-gs.ts`, `pdf-units.ts`.
- `packages/pdf-flatten/src/`: `flatten_core.cpp`, `pdf_rewriter.cpp`에 `Space::kDeviceN`, `preserve_spots`, `spot_tints`, `overprint`, `/OPM == 1` 구현 존재.

---

## 2. 목표 및 완료 조건 (게이트 G3)

1. `PDF/X-4` + `spotColorPolicy: 'preserve'` 출력에서 `/Separation`, `/Separation /All`, `/DeviceN`·`/NChannel`(Type 4 `TintTransform`, `/Colorants`, `/Process`, `/MixingHints`), `/ExtGState`(`/OP`/`/op`/`/OPM 1`)가 생성되고 기존 `validatePdfx4(..., { spotColorPolicy: 'preserve' })`를 통과한다.
2. `PDF/X-1a:2001` + `spotColorPolicy: 'preserve'` 출력에서 Lab 기반 별색의 `AlternateSpace`가 OutputIntent ICC를 통해 **DeviceCMYK**로 변환되고(ISO 15930-1 §6.3.3), `flatten-pdf --scrub-transparency`를 통과한 뒤 `validatePdfx1a`를 통과한다.
3. **DTP 외부 배치 이미지·아트워크 별색 완전 처리**:
   - 배치된 PDF/EPS/PDF 호환 AI의 `/Separation`·`/DeviceN`이 보존되며, 문서 스와치와 이름이 같은 별색은 `R-CS-SPOT-CONSISTENCY`에 맞춰 **단일 정규 정의로 정합**되고, Ink Manager의 `aliasTo` 및 개별 `convertToProcess`가 배치 아트워크 내부 스트림·리소스에도 정확히 적용된다.
   - 배치된 \*\*PSD/TIFF 별색 채널(Spot Channel) 및 듀오톤(Duotone/Monotone/Tritone/Quadtone)\*\*이 ImageMagick에 의해 뭉개지지 않고 네이티브 PDF `/DeviceN` 또는 `/Separation` Image XObject로 임베딩된다.
   - 배치된 **그레이스케일·1비트 비트맵 이미지**에 별색 착색(`colorizeColorSpec`)이 적용되면 `/Separation` Image XObject + `/Decode` 매핑 + Overprint로 출력된다.
4. 다중 청크 렌더링(`chunkPages`) + `mergePdfs` 후에도 동일 `spotName`의 `/Separation` 정의가 문서 전체(네이티브 오브젝트 + 배치 아트워크)에서 \*\*바이트 단위 동일(I5)\*\*하다.
5. `Ghostscript -sDEVICE=tiffsep` 실분판 검증에서 CMYK 4판 + 각 별색판(네이티브 오브젝트 + 외부 배치 PDF/EPS/PSD/TIFF 포함)이 독립 분리되고, Ink Aliasing 시 두 이름이 **단일 판**으로 통합된다.
6. `apps/cts/pdf-gen` 및 순수 CMYK 문서의 출력이 기존 기준선과 바이트 단위로 동일하다.

---

## 3. 세분화된 작업 단위 (Work Units)

### WU-SC03-01: `InkManager` 단일 해석 계층 (`resolve-ink-plan.ts`)

- **신규 파일**:
  - `packages/pdf-renderer/src/document-pdf/ink-plan/resolve-ink-plan.ts`
  - `packages/pdf-renderer/src/document-pdf/ink-plan/resolve-ink-plan.test.ts`
- **정확한 구현 계약**:
  - 입력: `{ pages: PrintPostData[][], placedArtworks?: PlacedArtworkSpotSummary[], inkManager?: InkManagerConfig, spotColorPolicy: 'preserve' | 'convert-to-process', pdfStandard: 'NONE' | 'PDFX4' | 'PDFX1A', outputIntentIccPath?: string }`.
  - 출력: `ResolvedInkPlan`:
    - `canonicalSeparations: Map<string, CanonicalSeparationDef>` — 문서 전체(네이티브 오브젝트 + DTP 배치 아트워크)에서 공유되는 정규화된 별색 정의(문서 스와치 정의 우선, 문서에 없는 외부 전용 별색은 최초 배치 아트워크 정의를 채택하여 전역 통일).
    - `aliasMap: Map<string, string>` — 해소된 최종 별칭 맵(`oldSpotName → canonicalSpotName`).
    - `processConvertedSpots: Set<string>` — 개별 `convertToProcess` 또는 `allSpotsToProcess`에 의해 CMYK로 분해해야 하는 별색 판 이름 집합.
    - `printingOrder: string[]` — `/MixingHints /PrintingOrder`용 문서 전역 단일 순서.
    - `solidities: Record<string, number>` — `/MixingHints /Solidities`용 문서 전역 밀도 맵.
    - `resolveSpec(spec: PrintColorSpec): ResolvedPdfColor` — 각 요소의 `PrintColorSpec`을 최종 PDF 방출 형태(`none` | `cmyk` | `registration` | `separation` | `devicen`)로 변환하는 순수 함수.
  - 해석 규칙:
    1. **Aliasing 체인 해소**: `A → B → C`를 최종 `C`로 귀결. 사이클(`A → B → A`) 발견 시 즉시 `InkAliasCycleError` throw.
    2. **Process 분해 판정**: `spotColorPolicy === 'convert-to-process'`, `inkManager.allSpotsToProcess === true`, 또는 `inkManager.inks[canonicalName]?.convertToProcess === true`이면 Process 분해.
    3. **Lab → CMYK ICC 변환**: Process 분해 대상이거나 `pdfStandard === 'PDFX1A'`일 때, `alternate.model === 'lab'`이면 `transformLabToCmykWithIcc`(WU-SC01-04)를 **일괄 배치 호출**해 정확한 CMYK 값을 확보한다. (`useStandardLabValues === false`이고 `fallbackCmyk`가 명시된 경우만 `fallbackCmyk` 사용.)
    4. **Mixed Ink 축약**:
       - Aliasing으로 같은 판 이름이 된 성분들은 `tint = Math.min(100, t1 + t2)`로 병합.
       - Process로 강제 변환된 별색 성분은 감산 혼합식으로 C/M/Y/K 성분에 흡수.
       - 남은 spot 성분이 0개면 순수 `cmyk`로 축약; spot 1개이고 Process 성분이 0개면 단일 `separation`으로 축약; 그 외 `devicen` 유지.
- **필수 테스트 (`resolve-ink-plan.test.ts`)**:
  - Aliasing 체인·사이클 거부, `allSpotsToProcess`, 개별 `convertToProcess`, `PDFX1A` Lab→CMYK 강제 변환, Mixed Ink 내 일부 별색 Process 변환 시 축약 결과 수치 검증, 문서 스와치 vs 외부 아트워크 별색 충돌 시 정합 규칙 검증.

### WU-SC03-02: PDF `/Separation` · `/DeviceN` · Type 2/4 `TintTransform` · `/ExtGState` 빌더 (`@publix/imaging`)

- **신규 파일**:
  - `packages/imaging/src/pdf/spot-color-space.ts`
  - `packages/imaging/src/pdf/spot-color-space.test.ts`
  - `packages/imaging/src/pdf/overprint-gs.ts`
  - `packages/imaging/src/pdf/overprint-gs.test.ts`
- **수정 파일**:
  - `packages/imaging/src/pdf/opacity-gs.ts` (`overprint-gs.ts`와 단일 `/ExtGState` 캐시 공유 — 중복 `gs` 금지)
  - `packages/imaging/src/pdf/index.ts`
- **정확한 PDF 객체 구조**:
  1. **PDF Name 인코딩 (`encodePdfSpotName`)**:
     - PDF 1.7 §7.3.5 준수: UTF-8 바이트 중 `0x21..0x7E` 외 문자 및 구분자(`#`, `(`, `)`, `<`, `>`, `[`, `]`, `{`, `}`, `/`, `%`, 공백)를 `#XX` 대문자 hex로 인코딩. `pdf-resource-walker.ts`의 디코더와 100% 대칭 검증.
  2. **단일 별색 `/Separation`**:
     - `[/Separation /<name> /DeviceCMYK << /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [c m y k] >>]`
     - 또는 Lab Alternate (PDF/X-4 전용): `[/Separation /<name> [/Lab << /WhitePoint [0.96422 1 0.82521] /Range [-128 127 -128 127] >>] << /FunctionType 2 /Domain [0 1] /N 1 /C0 [100 0 0] /C1 [L a b] >>]`
     - `[Registration]`: `[/Separation /All /DeviceCMYK << /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [1 1 1 1] >>]`
  3. **혼합 잉크 `/DeviceN` · `/NChannel`**:
     - 배열: `[/DeviceN [<names...>] /DeviceCMYK <Type4StreamRef> <AttributesDict>]`
     - `<AttributesDict>`:
       - `/Subtype /NChannel` (Process 성분 포함 시) 또는 `/DeviceN`
       - `/Colorants << /SpotA <sepRef> ... >>` (각 non-process 성분의 Separation 정의는 `registerSeparation`과 **동일한 객체/바이트** 재사용)
       - `/Process << /ColorSpace /DeviceCMYK /Components [/Cyan /Magenta /Yellow /Black] >>` (Process 성분 포함 시)
       - `/MixingHints << /PrintingOrder [...] /Solidities << ... >> >>` (**주의: `/DotGain` 절대 포함 금지**)
     - **Type 4 PostScript `TintTransform` 생성기 (`buildDeviceNTintTransformPs`)**:
       - 입력 스택: `t_0 t_1 ... t_{N-1}` (N개, 각 `0..1`).
       - 출력 스택: `c m y k` (4개, 각 `0..1`).
       - 각 출력 채널 $k \in \{0,1,2,3\}$에 대해 $1 - \prod_{i=0}^{N-1} (1 - t_i \cdot w_{i,k})$를 PostScript 스택 연산자(`index`, `mul`, `sub`, `roll`, `pop`)만으로 정확히 계산.
       - 스트림 딕셔너리: `/FunctionType 4 /Domain [0 1 ... 0 1] /Range [0 1 0 1 0 1 0 1]`.
  4. **통합 `/ExtGState` (`overprint-gs.ts`)**:
     - 키: `ca`, `CA`, `op`, `OP`, `OPM` 조합으로 페이지 내 중복 제거.
     - `fillOverprint === true` → `/op true`, `strokeOverprint === true` → `/OP true`, `overprintMode` → `/OPM 1` (또는 `0`).
     - `ca`/`CA`가 1 미만이면 동일 딕셔너리에 함께 기록.
- **필수 테스트**:
  - Type 4 PostScript 스택 머신 인터프리터(테스트 유틸)로 2\~6채널 조합의 `(0,0)`, `(1,0)`, `(0,1)`, `(0.5,0.5)`, `(1,1)` 출력값이 수학적 감산 공식과 `|Δ| < 1e-6` 이내로 일치하는지 검증.
  - `encodePdfSpotName` 한글·공백·괄호·`#` 왕복 테스트.

### WU-SC03-03: `imaging/src/pdf` 7종 헬퍼 & `render-pdf.ts` 원시 오퍼레이터 전환

- **수정 파일**:
  - `packages/imaging/src/pdf/pdf-units.ts` (`emitFillColorOps`, `emitStrokeColorOps` 단일 헬퍼 신설)
  - `packages/imaging/src/pdf/draw-background.ts`
  - `packages/imaging/src/pdf/draw-border.ts`
  - `packages/imaging/src/pdf/draw-line.ts`
  - `packages/imaging/src/pdf/draw-table-border.ts`
  - `packages/imaging/src/pdf/draw-diagonal.ts`
  - `packages/imaging/src/pdf/draw-text-decoration.ts`
  - `packages/imaging/src/pdf/draw-column-rules.ts`
  - `packages/pdf-renderer/src/document-pdf/render-pdf.ts` (`createColorEmitter`, `drawTextFrameChars`, `drawBackgroundItems`, `drawBorderTextItems`)
- **핵심 규칙**:
  - `emitFillColorOps(page, color, registry)` / `emitStrokeColorOps(page, color, registry)`:
    - `none` → 그리기 생략 신호 반환.
    - `paper` → `0 0 0 0 k` (불투명 백지 녹아웃).
    - `cmyk` → 기존 `setFillingColor(toPdfTargetColor(...))` (기존 CMYK 경로 byte-identity).
    - `separation` / `registration` → `PDFOperator.of('cs'/'CS', [PDFName.of(csKey)])` + `PDFOperator.of('scn'/'SCN', [PDFNumber.of(tint / 100)])`.
    - `devicen` → `PDFOperator.of('cs'/'CS', [PDFName.of(csKey)])` + `PDFOperator.of('scn'/'SCN', tints.map(t => PDFNumber.of(t / 100)))`.
  - 모든 `draw-*` 헬퍼에서 `overprint: true` 또는 `opacity < 1`이 있으면 `q` → `gs` → 색 오퍼레이터 → 경로 → 채움/선 → `Q` 순서로 감싼다.
  - `draw-background.ts` 등에서 `spot`/`devicen`/`overprint`일 때는 `page.drawRectangle()` 대신 원시 `re f` 오퍼레이터를 사용해 `pdf-lib`이 DeviceCMYK로 색공간을 덮어쓰는 것을 원천 차단한다.
- **필수 테스트**:
  - 7종 헬퍼 + `render-pdf.ts` 텍스트 채움/외곽선 각각에 대해 생성된 PDF 콘텐츠 스트림에 `cs`/`scn`/`CS`/`SCN`/`gs` 오퍼레이터와 `/Separation`·`/DeviceN` 리소스가 정확히 존재하는지 검증.
  - 순수 CMYK + `overprint: false` 기존 테스트 전수 통과 및 바이트 동등성 확인.

### WU-SC03-04: 인쇄 마크(`/Separation /All`) 및 DTP 출력 배선

- **수정 파일**:
  - `packages/pdf-renderer/src/document-pdf/print-marks.ts` (`useRegistrationColorSpace?: boolean` → `true` 시 `/Separation /All` + `1 SCN`)
  - `packages/pdf-renderer/src/document-pdf/generate-document-pdf.ts` (`inkManager?: InkManagerConfig` 병합 → `resolveInkPlan` 실행 → `renderPdf` 및 DTP 외부 아트워크 파이프라인에 동일 `inkPlan` 전달)
  - `packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts` (책 전체 문서에 단일 `inkPlan` 공유)
  - `apps/dtp/pdf-gen/src/document-pdf/dtp-generate-document-pdf.ts` (`OutputPreset.spotColorPolicy`, `inkManagerConfig`, `useRegistrationMarks`, `enableExternalArtworkSpots: true` 전달)
- **필수 테스트**:
  - `generateDocumentPdf` 60페이지 다중 청크(`chunkPages: 10`)에서 별색+Mixed Ink+오버프린트+Registration 마크 출력 후 `validatePdfx4(..., { spotColorPolicy: 'preserve' })` 위반 0건.

### WU-SC03-05: `packages/pdf-flatten` 별색·`DeviceN`·`Overprint` 정합 검증 및 보강

- **승인 필수:** C++ 코드 수정 및 `build/flatten-pdf` 재빌드 전 승인 ③ 확보.
- **대상 파일**:
  - `packages/pdf-flatten/src/pdf_rewriter.cpp`, `src/flatten_core.cpp`
  - `packages/pdf-flatten/test/pdfx1a_regression.py`, `test/run-tests.sh`
- **상세 검증 항목**:
  - `renderPdf`가 출력한 ① 단일 별색(`/Separation` Type 2), ② 혼합 잉크(`/DeviceN`·`/NChannel` Type 4), ③ Overprint(`/OP`/`/op`/`/OPM 1`), ④ 반투명 도형 아래 별색 텍스트 중첩, ⑤ 배치된 외부 PDF/PSD 별색 아트워크가 포함된 페이지를 `flatten-pdf --scrub-transparency --icc <icc>`로 통과시킨 뒤:
    - 불투명 별색/DeviceN 벡터 및 Image XObject 무손상 보존 확인.
    - 투명도 평탄화 후 잔여 PDF 1.4 키(`BM`, `SMask`, `Group`, `ca`, `CA`) 0건 확인.
    - `validatePdfx1a` 0건 위반 통과 확인.
  - 결함 발견 시 `pdf-flatten` C++ 코어에서 근본 수정하고 회귀 픽스처를 추가한다.

### WU-SC03-06: DTP 외부 배치 PDF / EPS / AI 별색 정합 · Ink Manager 별칭/원색 변환 재기록기

- **신규 파일**:
  - `packages/pdf-renderer/src/document-pdf/ink-plan/artwork-spot-rewriter.ts`
  - `packages/pdf-renderer/src/document-pdf/ink-plan/artwork-spot-rewriter.test.ts`
- **수정 파일**:
  - `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts` (`inkPlan?: ResolvedInkPlan` 수용 — DTP 전용, 미전달 시 기존 동작 100% 유지)
- **정확한 구현 계약**:
  - 배치된 PDF / EPS / PDF 호환 `.ai` 스니펫 내부의 모든 `/Resources /ColorSpace` (페이지, 중첩 Form XObject, Shading, Pattern, Image XObject 포함)를 `pdf-resource-walker.ts`로 순회하여 다음 3가지를 원자적으로 수행한다:
    1. **`R-CS-SPOT-CONSISTENCY` 정합**: 스니펫 내 `/Separation /<name>`이 `inkPlan.canonicalSeparations`에 존재하면, `AlternateSpace`와 `TintTransform`을 문서의 정규 정의로 교체해 문서 전체 바이트 일관성을 보장한다.
    2. **Ink Aliasing 재매핑**: `inkPlan.aliasMap.get(name)`이 존재하면 `/Separation /<oldName>`의 색판 이름을 `/<canonicalName>`으로 교체하고, `/DeviceN` 배열의 colorant 이름 및 `/Attributes /Colorants`·`/MixingHints /PrintingOrder`·`/Solidities`를 재기록한다. 만약 `/DeviceN` 내부에서 Aliasing 결과 동일 판 이름이 중복되면 해당 두 채널을 병합하는 Type 4 `TintTransform` 또는 재인코딩을 수행한다.
    3. **개별 별색 Process 변환 (`processConvertedSpots`)**: 특정 별색만 `convertToProcess: true`인 경우, Ghostscript 전체 `-sColorConversionStrategy=CMYK`로 다른 별색까지 파괴하지 않고 대상 `/Separation`의 색공간과 콘텐츠 스트림 오퍼레이터(또는 Ghostscript `-sPostRenderProfile` + `/DeviceCMYK` 매핑)를 정확히 CMYK로 변환한다.
- **필수 테스트 (`artwork-spot-rewriter.test.ts`)**:
  - `packages/imaging/src/image/__fixtures__/spot-overprint.eps`, `devicen-overprint.eps` 및 합성 PDF 픽스처로 ① 문서 스와치와 동일 이름·다른 CMYK 대체색 충돌 해소 → `validatePdfx4` `R-CS-SPOT-CONSISTENCY` 0건 위반 ② `SpotA → SpotB` Aliasing 재매핑 ③ 2개 별색 중 1개만 `convertToProcess` 변환 검증.

### WU-SC03-07: DTP 배치 PSD / TIFF 별색 채널(Spot Channel) 및 듀오톤(Duotone) 파서 · 네이티브 `/DeviceN` Image XObject 방출

- **신규 파일**:
  - `packages/imaging/src/image/psd-tiff-spot-parser.ts`
  - `packages/imaging/src/image/psd-tiff-spot-parser.test.ts`
  - `packages/imaging/src/image/spot-raster-to-pdf.ts`
  - `packages/imaging/src/image/spot-raster-to-pdf.test.ts`
- **수정 파일**:
  - `packages/imaging/src/image/image-meta-extended.ts` (`spotChannels?: PlacedSpotInkInfo[]`, `isDuotone?: boolean`, `isGrayscaleOrBitmap?: boolean` 반환 확장)
  - `packages/imaging/src/image/image-to-pdf.ts` (DTP `spotColorPolicy === 'preserve'`에서 `.psd`/`.psb`/`.tif`/`.tiff`에 별색 채널 또는 듀오톤이 감지되면 ImageMagick `-colorspace CMYK` 대신 `spot-raster-to-pdf.ts`로 라우팅)
- **정확한 바이너리 파싱 및 PDF 방출 스펙**:
  1. **Photoshop `.psd`/`.psb` 파서**:
     - 헤더(Width, Height, Channels, Depth 8/16, ColorMode: `1=Grayscale`, `4=CMYK`, `8=Duotone`, `9=Lab`).
     - **Duotone (`mode === 8`)**: Color Mode Data 블록 파싱 → 각 잉크의 이름, CMYK/Lab 색값, 13포인트 톤 커브(Transfer Curve) 추출.
     - **Spot Channels (Extra Channels)**: Image Resource Blocks(`8BIM`) 중 `0x03EE`(AlphaChannelNames), `0x0415`(UnicodeAlphaNames), `0x03EF`(DisplayInfo v1), `0x0435`(DisplayInfo v2 — `kind === 2`가 Spot Channel, `colorSpace`, `colorData[4]`, `opacity` = Solidity 0–100) 파싱.
     - Image Data 섹션(Raw `0` 또는 PackBits RLE `1`)에서 CMYK 4채널(또는 Grayscale 1채널) + N개 별색 채널 평면을 무손실 추출(16bit 입력은 8bit/16bit PDF `/BitsPerComponent` 유지).
  2. **TIFF `.tif`/`.tiff` 파서**:
     - IFD 태그 `262`(PhotometricInterpretation `5=Separated`), `277`(SamplesPerPixel), `332`(InkSet `2=not CMYK`), `333`(InkNames NUL-구분 목록), `334`(NumberOfInks), `338`(ExtraSamples), `34377`(Photoshop IRB — PSD와 동일 `8BIM` 파서 재사용), `37724`(ImageSourceData) 파싱.
     - 각 채널 평면 픽셀 추출(Uncompressed, PackBits, Deflate/Flate, LZW 지원).
  3. **네이티브 PDF Image XObject 방출 (`spot-raster-to-pdf.ts`)**:
     - **CMYK + N Spot Channels**: 인터리브된 `(4 + N)`-채널 픽셀 스트림(`/Filter /FlateDecode`)을 생성하고 `/ColorSpace [/DeviceN [/Cyan /Magenta /Yellow /Black /Spot1 ...] /DeviceCMYK <Type4TintTransform> <NChannelAttributes>]` Image XObject로 직접 임베딩한다.
     - **Duotone / Tritone / Quadtone**: 단일 그레이스케일 픽셀 데이터 + 각 잉크별 톤 커브를 반영한 `/DeviceN` (또는 Monotone은 `/Separation`) Image XObject로 방출한다.
     - **Alpha/Transparency 마스크가 함께 있는 PSD/TIFF**: 알파 채널은 별도 `/SMask` Grayscale Image XObject로 분리해 PDF/X-4 보존(PDF/X-1a에서는 `pdf-flatten`이 평탄화).
- **필수 테스트**:
  - 합성 바이너리 픽스처(CMYK + 1 Spot PSD, CMYK + 2 Spot TIFF, 2-ink Duotone PSD)로 파싱 → PDF 임베딩 → `validatePdfx4(preserve)` + `tiffsep` 실분판에서 별색판 픽셀 농도가 원본 채널 값과 ±1% 이내 일치 검증.

### WU-SC03-08: DTP 그레이스케일 · 1비트 비트맵 이미지의 별색 착색 (Spot Colorization)

- **수정 파일**:
  - `packages/pdf-renderer/src/document-pdf/overlay-image.ts`
  - `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts`
  - `packages/pdf-renderer/src/document-pdf/render-pdf.ts` (이미지 아이템의 `colorizeColorSpec` 전달)
- **정확한 구현 계약**:
  - DTP 이미지 프레임에 `colorizeColorSpec`이 지정되고 원본이 Grayscale(8-bit) 또는 1-bit Bitmap(Monochrome)인 경우:
    - 원본의 그레이스케일/1비트 샘플을 `/DeviceGray` 대신 `inkPlan.resolveSpec(colorizeColorSpec)`에 따른 `/Separation /<spotName>` (또는 Mixed Ink `/DeviceN`) Image XObject로 방출한다.
    - PDF `/Decode [1 0]` (검정 픽셀 0 → 별색 농도 100%, 흰색 픽셀 1 → 0%)을 적용하고, 로컬 `tint < 100`이면 `/Decode [tint/100 0]`으로 정확히 스케일링한다.
    - `colorizeOverprint === true`이면 이미지 배치 전 통합 `/ExtGState`(`/op true /OPM 1`)를 적용한다.
    - 원본이 컬러(CMYK/RGB) 이미지인 경우 별색 착색은 적용하지 않고(InDesign 동일 동작) 경고 로그를 남긴다.
- **필수 테스트**:
  - 8-bit 그레이스케일 TIFF 및 1-bit 흑백 TIFF에 PANTONE 185 C (60% Tint, Overprint) 착색 적용 → `validatePdfx4(preserve)` + `tiffsep`에서 별색판 60% 농도 및 하단 CMYK 보존 검증.

### WU-SC03-09: Ghostscript 실분판(`tiffsep`) 종단 간 검증

- **신규 파일**:
  - `packages/pdf-renderer/src/document-pdf/render-pdf-spot-separation.integration.test.ts`
- **검증 내용**:
  - `gs -dSAFER -dBATCH -dNOPAUSE -sDEVICE=tiffsep -r72`로 생성된 PDF(PDF/X-4 및 PDF/X-1a 각각)를 실제 분판:
    1. `Cyan`, `Magenta`, `Yellow`, `Black` + `(PANTONE 185 C).tif` + `(SpotGold).tif` 생성 확인.
    2. 별색 30% Tint 영역의 별색판 픽셀 농도가 약 30%(±2%)이고, CMYK 4판은 0%(녹아웃 확인)인지 검증.
    3. Overprint 설정된 별색이 하단 CMYK 배경을 녹아웃시키지 않고 CMYK판 픽셀을 보존하는지 검증.
    4. Ink Aliasing(`SpotA → SpotB`) 설정 시 네이티브 오브젝트와 **배치된 외부 PDF/EPS** 모두 `(SpotA).tif`가 생성되지 않고 `(SpotB).tif`에 통합되는지 검증.
    5. 배치된 PSD 별색 채널 및 그레이스케일 별색 착색 이미지가 해당 별색판 `.tif`에 정확히 출력되는지 검증.
    6. `spotColorPolicy: 'convert-to-process'` 시 별색판이 0개 생성되고 CMYK 4판에만 분해되는지 검증.

---

## 4. 검증 게이트 (G3)

```bash
cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run --coverage
cd packages/pdf-renderer && pnpm tsc --noEmit && pnpm vitest run --coverage
bash packages/pdf-flatten/test/run-tests.sh
cd apps/dtp/pdf-gen && pnpm tsc --noEmit && pnpm vitest run
cd apps/cts/pdf-gen && pnpm tsc --noEmit && pnpm vitest run
```

---

## 5. 금지 사항 (DO NOT)

1. `apps/cts/pdf-gen`의 PDF 또는 TIFF 출력 로직을 수정하거나 CTS에 외부 이미지 별색 보존 경로를 연결하지 않는다(CTS는 CMYK 고정).
2. DTP 배치 PSD/TIFF에 별색 채널이나 듀오톤이 존재할 때 ImageMagick `-colorspace CMYK`로 통과시켜 별색 채널을 파괴하지 않는다.
3. `pdf-lib`의 `drawRectangle({ color })` 경로로 별색을 그리려 시도하지 않는다(원시 오퍼레이터 필수).
4. `/DeviceN /MixingHints`에 `/DotGain`을 넣지 않는다(`spot-color-registry.ts` 위반).
5. PDF/X-1a 출력에 `Lab` `AlternateSpace`를 남기지 않는다(ISO 15930-1 §6.3.3 위반).
6. `validatePdfx4` 또는 `validatePdfx1a`의 별색 일관성/규격 규칙을 완화해 테스트를 통과시키지 않는다.

---

## 6. 작업 내역 (2026-12-28 구현 완료 기록)

> **기준 커밋:** `0d54d6c2` (`main`, `packages/layout-element` 서브모듈 HEAD `7b0aaf6`). 변경은 워크트리에만 반영했고 `git commit`은 수행하지 않았다. **변경 범위:** `@publix/imaging`, `@publix/pdf-renderer`, `packages/pdf-flatten`(C++ + `build/flatten-pdf` 재빌드), `apps/dtp/pdf-gen`(문서 래퍼·북 출력 콜사이트), 계획 문서. `apps/cts/pdf-gen`·`packages/cts`·`packages/layout-element`는 수정하지 않았다(무변경 확인). **산출물:** 신규 19파일(소스 12 · 테스트 7) + 수정 32파일(계획 문서 별도).

### 6.1 WU별 구현 내역

| WU | 상태 | 구현 내용 |
| --- | --- | --- |
| WU-SC03-01 | ✅ 완료 | `packages/pdf-renderer/src/document-pdf/ink-plan/resolve-ink-plan.ts` 신규. `ResolvedInkPlan`(`canonicalSeparations`, `aliasMap`, `processConvertedSpots`, `printingOrder`, `solidities`, 동기 순수 `resolveSpec`) + `InkAliasCycleError` 구현. 모든 `PrintPostData` 색상 경로(`colorSpec`/`backgroundColorSpec`/`colorizeColorSpec`/`chars.colorSpec`·`outlineColorSpec`/decorations/columnRules/footnoteRules/borderEdges/diagonals + `placedSpotInks`) 스캔, 문서 스와치 우선 정규 정의 수집, `aliasTo` 체인 해소·사이클 거부, `allSpotsToProcess`/개별 `convertToProcess`/정책 판정, Lab→CMYK는 `transformLabToCmykWithIcc` 일괄 배치(또는 `useStandardLabValues === false` 시 `fallbackCmyk`), DeviceN Alias 병합(`min(100, t1+t2)`)·Process 흡수 감산 혼합·`cmyk`/`separation`/`devicen` 축약, 전역 `printingOrder`/`solidities`, overprintMode 기본값(`defaultOverprintMode ?? 1`). |
| WU-SC03-02 | ✅ 완료 | `@publix/imaging`에 `src/pdf/spot-color-space.ts`(PDF 1.7 §7.3.5 `encodePdfSpotName` `#XX` 대문자 인코딩, `/Separation` Type 2 CMYK/Lab·`/Separation /All`, `/DeviceN`·`/NChannel` + Type 4 `TintTransform`(감산식 $1-\prod(1-t_i w_{ik})$, `index`/`mul`/`sub`/`roll`/`pop`만 사용), `/Colorants` 동일 Separation ref 재사용, `/Process`, `/MixingHints`(`PrintingOrder`/`Solidities`, `/DotGain` 금지), 문서 스코프 factory + 페이지 로컬 registry) 및 `src/pdf/overprint-gs.ts`(페이지별 단일 `/ExtGState` 캐시, `ca`/`CA`/`op`/`OP`/`OPM` 조합) 구현. `opacity-gs.ts`가 동일 캐시로 위임. |
| WU-SC03-03 | ✅ 완료 | `pdf-units.ts`에 `emitFillColorOps`/`emitStrokeColorOps` 신설(none 스킵, paper `0 0 0 0 k`, cmyk 기존 경로, registration `/All`+`scn/SCN`, separation/devicen). 7종 `draw-*` 헬퍼 전부에 `resolvedColor`/`colorRegistry` 옵션과 원시 `q → gs → 색 오퍼레이터 → 경로 → 채움/선 → Q` 경로 추가(순수 CMYK 불투명은 기존 `drawRectangle`/`drawLine` 경로 바이트 동일). `render-pdf.ts`에서 페이지별 registry·`inkPlan.resolveSpec`을 사용해 배경/테두리/직선/표 테두리/대각선/장식선/단 구분선/각주 구분선 및 텍스트 채움·외곽선(`cs`/`scn`/`CS`/`SCN`, 2-pass `Tr 1/0`, bold `Tr 2`, overprint `gs`)을 원시 오퍼레이터로 방출. `PrintPostData`에 `colorSpec`이 없는 legacy 호출과 순수 CMYK `colorSpec`은 동일 콘텐츠 스트림(바이트 동등성 테스트). |
| WU-SC03-04 | ✅ 완료 | `print-marks.ts`에 `useRegistrationColorSpace` 추가(마크 선을 `/Separation /All` + `1 SCN`으로; false/미지정 기존 CMYK/Gray/RGB 경로 유지). `generate-document-pdf.ts`에 `inkManager` 병합(`mergeInkManagers`)·`enableExternalArtworkSpots` 추가, 페이지 버퍼링 후 문서 단일 `inkPlan`을 `resolveInkPlan`으로 선계산해 `renderPdf`에 전달. `generate-book-pdf.ts`는 전 문서 페이지(스프레드/스니펫 포함)와 문서별 `inkManager`를 병합해 책 전체 단일 `inkPlan` 공유. `apps/dtp/pdf-gen`의 `dtp-generate-document-pdf.ts`가 `spotColorPolicy`·`inkManagerConfig`·`useRegistrationMarks`·`enableExternalArtworkSpots: true`를 전달하고, DTP 북 출력 콜사이트(`output-job-worker.ts`, `render-pubxbook-cli.ts`)도 `enableExternalArtworkSpots: true`를 전달. 60페이지×`chunkPages: 10` 별색+Mixed Ink+오버프린트+등록색 마크 `validatePdfx4(preserve)` 0건 테스트 추가. |
| WU-SC03-05 | ✅ 완료 | `pdf-flatten` C++ 근본 수정: ① 입력 `/Resources /ColorSpace`의 `/DeviceN`/`/NChannel` 파싱 전무 → `ParseDeviceNColorSpace`로 colorant 이름 배열·순서·`/Attributes /Colorants`·`/Process /Components`·`/Subtype`·Type 4 tint transform 파싱, `ColorSpaceInfo` N-channel 모델 확장, `scn`/`SCN` N개 tint를 process CMYK + `spot_tints`로 매핑(0-process spot-only DeviceN 포함). ② 출력 `RegisterDeviceNColorSpace`의 `/Attributes` 누락 → `/Subtype`(`/NChannel`/`/DeviceN`), `/Process`, 각 spot의 `/Colorants` Separation(원본 separation function object 재사용으로 `R-CS-SPOT-CONSISTENCY` 보장) 방출. ③ spot 텍스트 `has_spot` 미설정 수정, `flatten_core` `has_process` 및 N-channel 합성 처리 보강(convert-to-process 불가 DeviceN은 래스터라이저로 안전 라우팅). `test/pdfx1a_regression.py`에 시나리오 14~18 추가(DeviceN/NChannel process+spot Type 4, spot-only DeviceN, overprint `op/OP/OPM 1`, canonical inline Separation, 반투명 아래 spot 텍스트). `build/flatten-pdf` 재빌드. |
| WU-SC03-06 | ✅ 완료 | `artwork-spot-rewriter.ts` 신규: 페이지/중첩 Form/Pattern/Shading/Image XObject의 `/Resources /ColorSpace` 및 `/DeviceN /Colorants` 순회 — ① `canonicalSeparations` 기반 `R-CS-SPOT-CONSISTENCY` 정합(동일 factory로 바이트 동일 정의), ② `aliasMap` 재매핑·DeviceN 중복 판 병합(`min(1, Σ tint)` 재작성 Type 4)·Colorants/PrintingOrder/Solidities 전역 통일·DotGain 제거, ③ `processConvertedSpots` 개별 변환(Separation resource → `/DeviceCMYK`, 콘텐츠 `cs/scn`→`k/K` 정확 계산, 8/16bit Image XObject 1→4채널 재인코딩·SMask 보존), 충실한 콘텐츠 직렬화기(무변경 스트림 바이트 보존), 지연 Lab→CMYK ICC 일괄 변환. `image-to-pdf-snippet.ts`가 `inkPlan` 수용 후 lint/임베딩 전에 재기록(미전달 시 기존 동작 불변), `overlay-image.ts`가 `inkPlan` 전달. EPS 픽스처(`spot-overprint.eps`·`devicen-overprint.eps`) 통합 테스트 포함 13 tests. |
| WU-SC03-07 | ✅ 완료 | `psd-tiff-spot-parser.ts`(2,200줄): PSD/PSB 헤더·Color Mode Data(Duotone 524바이트 잉크 색/이름/13포인트 커브·톤커브 평가), 8BIM IRB(`1006` Pascal/`1045` Unicode 알파명, `1077`/`1007` DisplayInfo kind=2 spot·opacity solidity, `1053` alpha ID, `1066`/`1067` 대체 색), Layer&Mask 음수 layer count 기반 투명도 채널, Raw/PackBits RLE 이미지 평면 무손실 추출(8/16bit) 및 PDF 극성 정규화. TIFF 파서: classic II/MM IFD, 태그 256/257/258/259/262/273/277/278/279/284/317/332/333/334/338/34377/37724, Uncompressed/PackBits/Deflate/LZW + Predictor 2, chunky/planar, CMYK+Spot/Spot-only/Grayscale/1bit. `spot-raster-to-pdf.ts`: CMYK+N Spot → 네이티브 `/DeviceN`/`NChannel` Image XObject(인터리브 Flate, Type 4, Attributes/Colorants/Process/MixingHints), Duotone 2~4잉크 → `/DeviceN`(Monotone → `/Separation`), 1~4잉크 톤커브 적용, Alpha `/SMask`(associated alpha 언프리멀티플라이), PDF/X-1a Lab→CMYK 강제·PDF/X-4 Lab alternate 유지(ICC 일괄). `image-to-pdf.ts`가 `spotColorPolicy === 'preserve'`에서 별색/듀오톤 PSD/TIFF를 ImageMagick CMYK 대신 네이티브 방출로 라우팅, `image-meta-extended.ts`가 `spotChannels`/`isDuotone`/`isGrayscaleOrBitmap` 반환. |
| WU-SC03-08 | ✅ 완료 | `image-to-pdf-snippet.ts`에 `colorizeColorSpec` 분기: PSD/TIFF는 `parseSpotRaster`로 8-bit grayscale/1-bit bitmap 정확 검출·원본 샘플 사용, 기타 grayscale은 ImageMagick gray 샘플, 컬러/듀오톤은 경고 후 미적용. `inkPlan.resolveSpec` 결과에 따라 `/Separation`·`/Separation /All`·Mixed Ink `/DeviceN`(성분별 `/Decode` 스케일)·process-converted `/DeviceCMYK` Image XObject + `/Decode [tint/100 0]` + `/SMask` + 원시 `cm/Do` 드로잉(회전/뒤집기 기하 유지). `overlay-image.ts`가 `colorizeColorSpec` 전달·`overprint === true` 시 통합 ExtGState(`/op true /OPM 1` + opacity 병합) 적용. `render-pdf.ts` `drawImageItems`가 `inkPlan`(외부 아트워크 플래그 또는 착색 시)·`colorizeColorSpec`을 전달, `drawSpreadContent`까지 ink 컨텍스트 전파, raw text `none` 처리(외곽선만/채움만/생략) 수정. 8-bit/1-bit TIFF PANTONE 185 C 60% Overprint → `validatePdfx4`+`tiffsep` 60%/0% 및 CMYK 보존, Mixed Ink `/DeviceN` `Decode [1 0 0.5 0]`, 컬러 이미지 미적용 테스트. |
| WU-SC03-09 | ✅ 완료 | `render-pdf-spot-separation.integration.test.ts` 신규(8 tests): Ghostscript `tiffsep -r72`로 PDF/X-4·PDF/X-1a 각각 실분판 — ① CMYK 4판 + `(PANTONE 185 C)` + `(SpotGold)` 생성, ② 30% 별색판 ±2%·CMYK 0% 녹아웃, ③ 오버프린트 시 하단 CMYK 보존, ④ `SpotA → SpotB`/`PANTONE_123_C → SpotB` Ink Aliasing 시 네이티브+외부 PDF+EPS 모두 `(SpotB)` 단일 판(원 이름 판 미생성), ⑤ 배치 PSD 별색 채널(60%)·그레이스케일 별색 착색(60%) 판 출력, ⑥ `convert-to-process` 시 별색 판 0개·CMYK 4판만 생성. 추가로 WU-SC03-07 계약의 CMYK+2Spot TIFF(60%/20% ±1%)와 2잉크 Duotone PSD(`evaluateDuotoneCurve` 기대값 ±1%) `validatePdfx4(preserve)`+`tiffsep` 검증. |

### 6.2 구현 중 정직하게 확정·발견한 사항

- **문서 전역 Ink Plan 선계산:** `resolveInkPlan` 계약(`pages: PrintPostData[][]`)에 맞춰 `generateDocumentPdf`/`generateBookPdf`는 페이지를 1회 버퍼링해 문서 전체 스펙을 스캔한다. `renderPdf`는 `inkPlan`이 전달되면 기존 청크 스트리밍을 유지하고, 직접 호출 시에만 페이지를 materialize해 계획을 자동 해석한다. Lab→CMYK/DeviceN ICC 경로는 OutputIntent ICC 바이트를 임시 `.icc` 파일로 기록해 실제 `transformLabToCmykWithIcc` 배치로 변환하고 `finally`에서 정리한다.
- **PDF/X-1a Lab alternate 금지:** `resolveInkPlan`이 `pdfStandard === 'PDFX1A'`인 모든 Lab 별색과 process 변환 대상을 ICC로 CMYK 변환해 `alternate` 자체를 DeviceCMYK로 치환한다. `artwork-spot-rewriter`와 `spot-raster-to-pdf`도 PDF/X-1a profile에서 Lab alternate를 남기지 않는다.
- **legacy byte-identity 및 타입 정합:** `PrintPostData`에 `colorSpec`이 없거나 순수 CMYK(`overprint` 없음)인 경우 기존 `drawRectangle`/`drawLine`/`setFillingColor` 경로와 동일한 콘텐츠 스트림을 생성함을 테스트로 고정했다. `pdf-renderer`의 `exactOptionalPropertyTypes`에서 `@publix/imaging` 소스까지 검사되므로 `OverprintGraphicsStateOptions`/`PdfColorEmitOptions`와 파서 선택 필드의 조건부 스프레드를 정합했다. Phase 2에서 `CMYKColorSet`이 스와치 유니온으로 확장됨에 따라 `pdf-renderer`의 `ColorSet` 별칭을 단일 소스 `CMYKColorSet`으로 넓혔다.
- **기존 골든·테스트 2건 조정 (은폐 아님):** ① `long-doc-byte-identity.test.ts`의 골든은 Phase 2 엔진이 기존 CMYK 문서에도 `colorSpec`/`backgroundColorSpec`/`outlineColorSpec`을 정당하게 방출하면서 89,306 → 140,807자로 증가한 상태였다(Phase 3는 `extractPostData`를 수정하지 않음). 롱독 패스 무변경·장문 전용 키 부재 검증을 유지한 채 골든 길이·SHA-256을 갱신하고 사유를 주석에 기록했다. ② `frame-opacity.test.ts`는 Phase 2의 `[Black]` 자동 오버프린트가 `[Black]` 텍스트에 `/op` ExtGState를 방출하므로, `opacity`(`/ca`·`/CA`) 유무를 구분해 검증하도록 보강했다(불투명 문서의 opacity ExtGState 부재·반투명 문서의 `/GS-... gs`+`/ca`/`/CA` 존재 검증은 유지).
- **`artwork-spot-rewriter` 경계:** canonical 정합·alias/중복 병합·개별 process 변환·Image XObject 재인코딩은 지원한다. 임의 PostScript 함수의 출력 채널 수를 바꿔야 하는 Shading process 변환과 콘텐츠 스트림 내 inline `/Separation`/`/DeviceN` 배열처럼 안전한 재작성이 불가한 경우는 무음 손상 대신 명시적 Error로 중단한다(all-or-nothing).
- **TIFF Spot 극성·DisplayInfo 우선:** PSD CMYK/spot 평면은 0=full ink → 반전, TIFF Separated CMYK는 표준(0=no ink) 유지, TIFF Photoshop spot extra sample은 반전으로 처리한다. TIFF extra channel 분류는 `ExtraSamples`보다 IRB DisplayInfo `kind===2`를 우선해 Photoshop이 ExtraSamples를 함께 기록한 경우에도 spot을 alpha로 오분류하지 않는다.
- **DTP 북 출력:** `generateBookPdf` 계약에 `enableExternalArtworkSpots`를 추가하고 DTP 데몬·CLI 북 렌더 경로에서도 `true`를 전달해 단건/북 출력 모두 동일한 외부 아트워크 별색 처리를 적용했다.
- **범위 밖 선행 이슈:** 루트 전체 `pnpm -r --if-present typecheck`는 `packages/layout-editor`에서 Phase 2 스와치 유니온 타입 전파 미완(Phase 5 대상)으로 실패한다(G3 대상 패키지/앱 5개는 전부 통과). Ghostscript `tiffsep`은 별색 텍스트 자체를 별색 판으로 분리하지 않는 GS 측 한계가 있어, 반투명 아래 spot 텍스트는 flatten 출력의 콘텐츠/리소스 수준에서 보존을 검증한다.

### 6.3 검증 결과 (G3)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` | `cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run --coverage` | ✅ exit 0 — **33 files / 461 tests PASS**, All files **90.38% lines · 81.34% branches · 93.97% funcs** |
| `@publix/pdf-renderer` | `cd packages/pdf-renderer && pnpm tsc --noEmit && pnpm vitest run --coverage` | ✅ exit 0 — **73 files / 898 passed · 1 skipped**, All files **87.5% lines · 80.48% branches · 97.05% funcs** |
| `packages/pdf-flatten` | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` (Groups A–E, 기존 13 + 신규 5 = **18 tiffsep/PDFX1a 시나리오**, **14 audit checks**) |
| `apps/dtp/pdf-gen` | `cd apps/dtp/pdf-gen && pnpm tsc --noEmit && pnpm vitest run` | ✅ exit 0 — **4 files / 56 tests PASS** |
| `apps/cts/pdf-gen` | `cd apps/cts/pdf-gen && pnpm tsc --noEmit && pnpm vitest run` | ✅ exit 0 — **7 files / 78 tests PASS** (소스 무변경) |
| CTS/공유 무변경 | `git diff apps/cts packages/cts packages/layout-element`, submodule status | ✅ 변경 0건 (`packages/layout-element` 워킹트리 clean) |
| 신규 핵심 테스트 | `resolve-ink-plan.test` 29, `spot-color-space/overprint-gs/spot-color-draw` 포함 imaging PDF 114, `spot-raster-to-pdf` 10, `artwork-spot-rewriter` 13, `render-pdf-spot-color` 5, `render-pdf-colorize` 3, `render-pdf-spot-separation` 8 | ✅ 전부 PASS |
| flatten 바이너리 | `packages/pdf-flatten/build/flatten-pdf` | ✅ C++ 수정 후 CMake 재빌드 완료 |
