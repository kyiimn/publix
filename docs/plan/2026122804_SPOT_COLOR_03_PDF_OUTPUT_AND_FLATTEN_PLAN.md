# 2026122804 — 별색(Spot Color) 지원 Phase 3: PDF 출력 · `DeviceN` · DTP 외부 아트워크 별색 · `InkManager` · 평탄화 파이프라인

> **상태 (2026-12-28):** ✅ **구현 완료** — WU-SC03-01 ~ WU-SC03-09 전 항목 구현 및 G3 검증 완료(상세 작업 내역은 §6), 추가 감사 결함 32건 패치(WU-SC03-P01 ~ P14) 완료(§6.4), 2차 감사 결함 7건 패치(WU-SC03-P15 ~ P20) 완료(§6.5). 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](./2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **선행 조건:** Phase 1(`@publix/imaging` Lab/ICC 변환), Phase 2(`PrintColorSpec` 방출). **대상 패키지:** `@publix/imaging` (`packages/imaging/src/pdf/`, `packages/imaging/src/image/`), `@publix/pdf-renderer` (`packages/pdf-renderer`), `packages/pdf-flatten` (C++ 네이티브 — 수정·빌드 시 승인 ③), `apps/dtp/pdf-gen`. **CTS 절대 불변 (DTP와 명확히 분리):** `apps/cts/pdf-gen`의 PDF 및 TIFF 파이프라인은 **CMYK 고정**이며 CTS에서 외부/광고 이미지를 통한 별색 유입은 고려하지 않는다. 본 단계의 외부 아트워크 별색 보존·PSD/TIFF 별색 채널 추출·그레이스케일 별색 착색은 **DTP 파이프라인 전용**으로 배선하며, `apps/cts/pdf-gen`은 일절 수정하지 않고 바이트 동등성을 회귀 검증한다. **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** 별색을 CMYK로 미리 뭉개서 내보내거나, PSD/TIFF 별색 채널을 ImageMagick `-colorspace CMYK`로 파괴하거나, Type 4 PostScript `TintTransform`을 생략하거나, `validatePdfx4`/`validatePdfx1a` 규칙을 완화하는 우회를 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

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

### 6.4 감사 결함 32건 패치 내역 (WU-SC03-P01 ~ P14, 2026-12-28)

> **기준 커밋:** `bab3002f` (`main`). **수정 범위:** `@publix/imaging`(`src/pdf/`, `src/color/icc-transform.ts`, `src/image/`), `@publix/pdf-renderer`(`document-pdf/ink-plan/`, `render-pdf.ts`, `print-marks.ts`, `generate-document-pdf.ts`, `book-pdf/generate-book-pdf.ts`, `image-to-pdf-snippet.ts`), `packages/pdf-flatten`(C++ `src/pdf_rewriter.cpp`, `test/pdfx1a_regression.py`, `build/flatten-pdf` 재빌드). `apps/cts`, `packages/cts`, `packages/layout-element`, `document-pdf/pdfx4/`, `document-pdf/pdfx1a/`는 **변경 0건**. `git commit`은 수행하지 않았다.

| 패치 WU | 결함 | 구현 내역 |
| --- | --- | --- |
| WU-SC03-P01 | D-02, D-24 | `buildDeviceNTintTransformPs` 반환을 ISO 32000-1 §7.10.5.1 `{ ... }` 외곽 중괄호로 래핑. `/Solidities` 기록 전 `[0,1]` 유한수 검증(`RangeError`). 단위 테스트의 PS stack machine이 외곽 중괄호를 필수 검증하고 범위 위반·중괄호 형식 테스트 추가. |
| WU-SC03-P02 | D-12, D-13, D-29 | `PdfColorSpaceRegistryOptions.factory` 추가, `createPdfColorSpaceRegistry`가 문서 스코프 factory를 받아 페이지 간 `/Separation` `PDFRef` 공유·충돌 감지(캐시 히트도 factory 재검증). `resolveMixingHints` 헬퍼로 `deviceNSignature`와 builder의 옵션 우선순위·solidities 키 정렬 단일화. `render-pdf`는 청크 `PDFDocument`당 factory 1회 생성(청크 교체 시 재생성) 후 각 페이지 registry에 전달, `drawPrintMarks`에 `colorRegistry`를 넘겨 `/Separation /All` 간접 객체 재사용. 2페이지 `PDFRef` 공유·교차 페이지 충돌·solidities 키 순서·마크 공유 테스트 추가. |
| WU-SC03-P03 | D-23 | `overprint-gs`: `explicitKnockout` 추가, `/OPM`은 `op===true || OP===true`일 때만 기록, `{fillOverprint:false, overprintMode:1}`은 `null` 반환. 6종 `draw-*`의 `isLegacy`에서 `overprintMode===undefined` 조건 제거(CMYK+`overprint:false`는 레거시 바이트 동일 경로). OPM/명시적 녹아웃/6종 헬퍼 레거시 일치 테스트 추가. |
| WU-SC03-P04 | D-03, D-04, D-26 | TIFF 16-bit `II`/`MM` 엔디안을 `bytesToPlane(..., littleEndian)`로 일관 적용(chunky/planar). TIFF LZW `EarlyChange=1` 폭 확장 조건을 `nextCode >= (1<<width)-1`로 수정. `StripByteCounts`/`StripOffsets` 길이 불일치·0바이트 strip 명시 오류, 디코딩 총량 `!== totalExpected` 검증. 16-bit LE chunky/planar×predictor 1/2, LZW >511/1023, 불일치 테스트 추가(테스트용 표준 EarlyChange=1 LZW 인코더 포함). |
| WU-SC03-P05 | D-05 | `packedRowBytes`·`unpack1BitPlane` 도입, `invertPlane`에 1비트 max=1 지원. PSD RAW/RLE 1비트 행 패딩 처리 및 TIFF 1비트 `rowSampleBytes=ceil(width/8)`·chunky 다채널 명시 오류·WhiteIsZero/BlackIsZero 극성 정합. 13×5 1비트 PSD/TIFF(비8배수) 테스트 및 `tiffsep` 착색 통합 테스트 추가. 기존 `render-pdf-colorize` 8×8 1비트 TIFF 픽스처가 비트 패킹되지 않은 비규격 바이트 배열이었음을 확인해 규격 패킹(행당 1바이트)으로 수정. |
| WU-SC03-P06 | D-06, D-16, D-27 | PSD RGB/Lab 모드 허용 및 별색 채널 평면 보존(`mode: 'rgb'\|'lab'`, base 3평면+spot). `spot-raster-to-pdf`가 RGB/Lab base를 OutputIntent ICC로 실제 변환(`transformRgbPlanesToCmykWithIcc` 신설 — ImageMagick/LittleCMS sRGB→CMYK 1배치, Lab은 기존 `transformLabToCmykWithIcc`) 후 `/DeviceN` 방출, ICC 없으면 명시적 오류. `readSpotRasterMetadata`가 경로/`Uint8Array`와 `{strict:true}`를 지원하고 strict에서 PSD/TIFF 헤더·IRB·Duotone 오류를 re-throw; `readPsdMetadata`는 CMYK/RGB/Lab/Grayscale 모두에서 spot 메타 추출. `parseSpotRaster`/`convertSpotRasterToPdfToFile`이 버퍼 입력을 지원하고 `image-to-pdf`는 보존 경로에서 파일을 1회만 읽어 strict 메타 검증 후 동일 버퍼로 변환. |
| WU-SC03-P07 | D-14, D-15, D-17, D-25 | Adobe HSB 10바이트 컬러 레코드를 표준 HSV→sRGB→Lab D50으로 변환. IRB `1066`의 10바이트 컬러 레코드와 Lab 트리플렛을 파싱해 Duotone 잉크 alternate에 병합(Lab 우선, CMYK fallback 보강)하고 `readPsdMetadata`에도 적용. `alignToExtraChannels(..., colorChannels)`로 구형 PSD의 색채널 선두 포함 1007/1006/1053 리스트 정렬. TIFF `BlackIsZero` associated alpha는 광도 공간에서 먼저 언프리멀티플라이 후 density 반전, 해당 alpha `associated=false`로 표시(공용 `unpremultiplySample`를 parser에서 export해 `spot-raster-to-pdf`와 단일화). |
| WU-SC03-P08 | D-01, D-28, D-31 | `computeDeviceNRebuild`에 `isIdentityMapping` 추가(순수 process 변환·흡수·중복 병합·순서 변경 시 false, 단순 alias 리네임만 true). `handleImageXObject`는 `!isIdentityMapping`일 때만 샘플 재인코딩(4→4 전원 변환·5→5 재정렬 테스트). `/Separation` 이미지는 기존 `ColorSpace`가 canonical ref와 동일하거나 구조 동등(`pdfValuesEqual`)하면 `changed` 미설정. 모듈 JSDoc을 fail-fast/폐기 계약으로 정정. |
| WU-SC03-P09 | D-07, D-09, D-18 | `RewriteState`에 `visitedImageRefs`·`visitedStreamRefs`·`visitedFormScope` 도입(공유/순환 Form·Pattern·Image 1회 처리), Form/Pattern 자식 `/Resources` 상속 scope를 `new Map(inheritedScope ?? [])`로 복원(재정의 키는 섀도잉, 비스팟 재정의는 상속 매핑 제거). 1차 read-only pre-scan(`preScanResources`)으로 필요한 Lab 컬러를 모아 `labResolver.flush()`를 1회만 호출하고 2차 패스는 `getSync` 캐시 사용(누락 예외만 async fallback). 순환 Form, 공유 Form/Image, 부분 Resources 재정의, 3개 Lab 스파이 호출 정확히 1회(입력 3) 테스트 추가. |
| WU-SC03-P10 | D-08, D-20, D-30 | `collect-placed-artworks.ts` 신설: `enableExternalArtworkSpots===true`일 때만 이미지 아이템의 기존 `placedSpotInks` 또는 로컬 외부 PDF/EPS/AI/PSD/TIFF 파일을 경로 dedupe 후 경량 스캔(PDF는 pdf-lib로 `/Separation`·`/DeviceN /Colorants` 순회, EPS/AI는 inline Separation 파싱, 래스터는 strict `readSpotRasterMetadata`)해 `PlacedArtworkSpotSummary[]` 반환. `generateDocumentPdf`/`generateBookPdf`/`renderPdf` 직접 경로에 `placedArtworks` 배선. `resolveInkPlan`은 alias 체인 전체 노드의 `convertToProcess`를 검사(중간 노드 B 전파). `image-to-pdf-snippet` 비-PDF/X 경로는 `PDF_OUTPUT_INTENT_ICC_PATH` 또는 모노레포 기본 FOGRA39 CMYK ICC를 해석해 `rewriteArtworkSpots`에 전달. 중간 alias 테스트, `generateDocumentPdf` 외부 전용 별색 통합 테스트(alias/convert/mixed DeviceN, `tiffsep`), 비-PDF/X Lab 변환 스니펫 테스트 추가. |
| WU-SC03-P11 | D-19 | `emitRawStyledGlyph` 합성 bold(`Tr 2`)에서 외곽선이 없을 때 `strokeOverprint`를 `fillOverprint`와 동일하게 설정해 `/op true`·`/OP true` 모두 기록. bold 별색 오버프린트 테스트 추가. |
| WU-SC03-P12 | D-10, D-11, D-22, D-32 | `ParseDeviceNColorSpace`를 선두 `[ /DeviceN` 토큰 경계 매칭으로 수정. `parse_name_array(src, ...)`로 소스 일반화, `resolve_value`로 colorant 배열·`/Attributes`·`/Process`·`/Components`·`/Colorants`·개별 Separation의 `N 0 R` 간접 참조(체인 포함) 역참조. `/Process /Components` 순서가 아닌 canonical CMYK 인덱스(0..3)로 매핑하되 Components에 명시된 경우만 process로 분류(nonstandard `[/Black /SpotA]` 정확 매핑). |
| WU-SC03-P13 | D-21 | `RegisterDeviceNColorSpace`의 Type4 tint transform과 `/Colorants` Type2 fallback이 공용 `spot_cmyk_endpoints`를 사용하도록 단일화: DeviceGray는 `c0={0,0,0,1-g0}`/`c1={0,0,0,1-g1}`(빈 C0는 g0=1, 빈 C1은 g1=0), DeviceRGB는 표준 RGB→CMYK(1-r,1-g,1-b, k=min, K 제거 비율) 변환. `pdfx1a_regression.py`에 시나리오 19(간접 참조 5종 + `[/Black /SpotA]` + 반투명으로 재작성 경로 강제, `tiffsep` Black 25%/SpotA 50%/Cyan 0%)·20(DeviceGray alternate Colorants fallback C0 `[0 0 0 0]`/C1 `[0 0 0 0.7]` + GraySpot 판) 추가. `cmake --build packages/pdf-flatten/build -j`로 `build/flatten-pdf` 재빌드. |
| WU-SC03-P14 | — | G3-Patch 전 게이트 실행 및 금지 영역 무변경 확인, 본 §6.4 기록. |

#### 6.4.1 정직한 확정·비고

- **공유 factory 범위:** 청크 렌더링에서는 청크별 `PDFDocument`가 독립 객체 공간이므로 청크 내부 페이지들이 같은 factory를 공유하고, 청크 교체 시 새 factory를 생성한다(병합 후 cross-chunk `PDFRef` 공유는 xref 병합 구조상 불가). 60페이지 다중 청크 테스트와 2페이지 공유 `PDFRef` 테스트 모두 통과.
- **비-PDF/X 기본 ICC:** 렌더러 코어는 호스트 IO 원칙상 ICC 파일을 직접 소유하지 않으므로 `PDF_OUTPUT_INTENT_ICC_PATH`를 우선 사용하고, 없으면 모노레포의 `apps/dtp|cts/pdf-gen/icc/ISOcoated_v2_eci.icc` 및 `cwd/icc` 후보를 해석한다. 후보가 모두 없으면 기존처럼 명시적 오류(조용한 근사 변환 없음).
- **외부 아트워크 스캔 경계:** PDF는 pdf-lib 객체 그래프에서 `/Separation`과 `/DeviceN /Colorants`의 Separation 정의를 수집한다. EPS/AI는 `spot-overprint.eps` 형태의 inline `/Separation ... { pop ... }`을 파싱하며, 정의를 해석할 수 없는 외부 DeviceN colorant는 collect 단계에서 throw하지 않고 resolve/rewrite 단계에서 unknown spot으로 명시적 실패한다(조용한 누락/변색 방지).
- **WU-P12 시나리오 19:** 초기 버전은 투명도가 없어 flatten이 원본 DeviceN을 그대로 보존해 P12 파싱 경로를 실제로 타지 않았음을 확인했다. 페이지에 `0.5` 알파를 추가해 재작성 경로를 강제하고, 출력 DeviceN colorant 순서 정규화(`[/Cyan /Magenta /Yellow /Black /SpotA]`)와 `tiffsep` 판 농도(Black ~25%, SpotA ~50%, Cyan 0%)까지 검증하도록 보강했다.
- **테스트 픽스처 정합:** `render-pdf-colorize`의 기존 1비트 TIFF 픽스처는 유효한 비트 패킹이 아니라 픽셀당 1바이트를 기록한 비규격 데이터였으므로, WU-P05 수정에 맞춰 규격 1비트 패킹으로 교정했다(검증 완화 아님).
- **기존 테스트 변경:** `overprint-gs.test.ts`의 `overprintMode` 단독 `/OPM` 기대는 WU-P03에 따라 overprint 활성 시에만 OPM을 기록하도록 갱신했다. `artwork-spot-rewriter.test.ts`에는 P08/P09 회귀 7건, `resolve-ink-plan.test.ts` P10 회귀 1건, `render-pdf-spot-separation.integration.test.ts` P10 통합 1건, `render-pdf-spot-color.test.ts` P02/P11 2건, imaging P01~P07 테스트를 추가했다.
- **C++ 빌드:** 계획서의 C++ 수정·재빌드 범위(승인 ③ 전제)대로 `packages/pdf-flatten/src/pdf_rewriter.cpp`를 수정하고 `build/flatten-pdf`를 재빌드했다. C++ 변경은 P12/P13에 한정된다.

#### 6.4.2 G3-Patch 검증 결과

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` | `cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run --coverage` | ✅ exit 0 — **33 files / 481 tests PASS**, All files **90.84% stmts · 83.22% branches · 95.54% funcs · 90.84% lines** |
| `@publix/pdf-renderer` | `cd packages/pdf-renderer && pnpm tsc --noEmit && pnpm vitest run --coverage` | ✅ exit 0 — **73 files / 911 passed · 1 skipped**, All files **87.5% stmts · 80.48% branches · 97.01% funcs · 87.5% lines** |
| `packages/pdf-flatten` | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED`; **WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED** + **ALL 14 AUDIT-FIX REGRESSION CHECKS PASSED** |
| `apps/dtp/pdf-gen` | `cd apps/dtp/pdf-gen && pnpm tsc --noEmit && pnpm vitest run` | ✅ exit 0 — **4 files / 56 tests PASS** |
| `apps/cts/pdf-gen` | `cd apps/cts/pdf-gen && pnpm tsc --noEmit && pnpm vitest run` | ✅ exit 0 — **7 files / 78 tests PASS** (소스 무변경) |
| 금지 영역 무변경 | `git diff 0d54d6c -- apps/cts packages/cts packages/layout-element packages/pdf-renderer/src/document-pdf/pdfx4 packages/pdf-renderer/src/document-pdf/pdfx1a` | ✅ 빈 출력(0줄), `packages/layout-element` 워킹트리 clean |
| flatten 바이너리 | `cmake --build packages/pdf-flatten/build -j` | ✅ 재빌드 완료 (`build/flatten-pdf`) |

### 6.5 2차 패치 내역 (WU-SC03-P15 ~ P20, 2026-12-28)

> **기준 커밋:** `5b814f32` (`main`). **수정 범위:** `@publix/imaging`(`color/icc-transform.ts`, `color/index.ts`, `image/psd-tiff-spot-parser.ts`, `image/spot-raster-to-pdf.ts` + 테스트), `@publix/pdf-renderer`(`document-pdf/ink-plan/collect-placed-artworks.ts` + 신규 테스트, `artwork-spot-rewriter.ts`). **절대 불변 확인:** `apps/cts`, `packages/cts`, `packages/layout-element`, `packages/pdf-renderer/src/document-pdf/pdfx4/`, `packages/pdf-renderer/src/document-pdf/pdfx1a/`, `packages/pdf-flatten`은 이번 2차 패치에서 **변경 0건**.

| 패치 WU | 결함 | 구현 내역 |
| --- | --- | --- |
| WU-SC03-P15 | N-01, N-06 | `resolvePdfAlternate` 반환을 `SpotAlternateSpec \| null`로 변경하고 `spotName` 인자를 추가. `/ICCBased` 배열은 스트림 `/N`(1/3/4, 없으면 `/Alternate` 이름으로 유추)과 Type 2 `C1`로 CMYK(4)/Lab(sRGB 변환, 3)/Gray→CMYK(1) 정규화. `/CalRGB`·`/CalGray` 등 미지원 또는 `C1` 부재(Type 0/4 함수)는 예외 대신 `logger.warn('collectPlacedArtworks: skipping Separation with non-Type-2 or unsupported alternate space', { spotName })` 후 `null` 반환(스캔 계속). `scanPdfSpots`의 Separation/DeviceN Colorants 호출부는 `null`일 때 `addSummary`를 건너뜀. `collectPlacedArtworks` catch의 중복 `if` 제거. 신규 `collect-placed-artworks.test.ts`에 ICCBased N=4 CMYK 수집(0,0.8,1,0→0,204,255,0) 및 CalRGB/Type4 스킵(정상 Separation은 수집) 테스트 추가. |
| WU-SC03-P16 | N-02 | `scanPostScriptSpots` 정규식을 `{ pop <1~4 숫자 시퀀스> }` 가변 매칭으로 변경. 색공간별 arity(CMYK=4/RGB=3/Gray=1), 빈/비유한 토큰 검증 후에만 `seen.add`하고 잘못된 arity는 후속 정상 정의를 가리지 않고 skip. EPS 1/3/4 오퍼랜드(RGB→Lab, Gray→K=204, CMYK 회귀) + 잘못된 arity 무시 테스트 추가. |
| WU-SC03-P17 | N-03 | `IccTransformOptions.blackPointCompensation?: boolean`(기본 `true`) 추가, `transformRgbPlanesToCmykWithIcc`가 `-black-point-compensation`을 기본 적용하고 `false`일 때 명시적으로 생략. 기본 호출 = `true` 명시 호출, `false`와 출력이 실제로 달라짐을 테스트로 검증. 공용 `validateImagePlanes`/`decodeCmykPlanes` 헬퍼로 RGB/Lab 평면 입력 검증·출력 디코딩 단일화. |
| WU-SC03-P18 | N-04 | `LabPlanes` 타입과 `transformLabPlanesToCmykWithIcc` 신설·`color/index.ts` export. 기존 Lab Q16 인코딩(`writeEncodedLabPixel`: L 0..100→0..65535, a/b×257+32768)을 단일 소스로 재사용해 8비트(L/255·100, a/b−128) 및 16비트 Photoshop Lab(L/65535·100, (a/b−32768)/256) 평면을 한 ImageMagick 배치로 변환. 16비트 입력은 `Uint16Array` CMYK를 그대로 반환(8비트 양자화·`*257` 제거), 8비트는 `/257` 반올림. `spot-raster-to-pdf`의 Lab base 분기를 이 함수 호출로 교체. 16비트 인접 Lab 샘플 출력에 257 배수가 아닌 값이 존재함을 검증하는 테스트 + 16비트 Lab+Spot PSD `/BitsPerComponent 16` DeviceN(20바이트 샘플) 테스트 추가. **정직한 구현 메모:** 계획서 예시의 `-colorspace Lab lab:raw`는 ImageMagick이 `.raw`를 DNG로 오인(`ReadDNGImage` 오류)했으므로, 기존 `transformLabToCmykWithIcc`와 동일한 검증된 브리지 `rgb:raw -set colorspace Lab`을 사용해 동일한 ImageMagick Q16 Lab ICC 파이프라인을 통과하도록 했다(출력 16비트 정밀도 유지 확인). |
| WU-SC03-P19 | N-05 | `ParsedSpotRaster.dpi?: number` 추가. PSD IRB `0x03ED` ResolutionInfo(16바이트, big-endian Fixed 16.16 hRes, pixels/inch)를 파싱해 `round(hRes*100)/100` 저장. TIFF 태그 `282`(XResolution)/`283`(YResolution)/`296`(ResolutionUnit, 기본 2)에서 inch=`xRes`, cm=`xRes*2.54`, none=undefined로 DPI 계산. `resolveDpi` 우선순위를 명시 `options.dpi` → `parsedDpi` → 경로 문자열 `getImageMeta` → 72로 정립해 `Uint8Array` 버퍼 입력에서도 원본 DPI 보존(300 DPI PSD 버퍼 → 10×5px 페이지 2.4×1.2pt 테스트). PSD 300 DPI 및 TIFF 300/1 inch·11811/100 cm→300 DPI·unit none 테스트 추가. |
| WU-SC03-P20 | N-07 | `artwork-spot-rewriter.ts`에서 미사용 `visitedFormScope` 필드·초기화·쓰기 3곳 제거(`visitedStreamRefs`가 순환/중복 Form·Pattern 처리 단독 담당). 전체 회귀 게이트 실행 및 본 §6.5 기록. |

#### 6.5.1 G3-2차 패치 검증 결과

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` | `cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run --coverage` | ✅ exit 0 — **33 files / 488 tests PASS**, All files **91.26% stmts · 83.98% branches · 95.94% funcs · 91.26% lines** |
| `@publix/pdf-renderer` | `cd packages/pdf-renderer && pnpm tsc --noEmit && pnpm vitest run --coverage` | ✅ exit 0 — **74 files / 914 passed · 1 skipped**, All files **87.5% stmts · 80.38% branches · 97.02% funcs · 87.5% lines** |
| `apps/dtp/pdf-gen` | `cd apps/dtp/pdf-gen && pnpm tsc --noEmit && pnpm vitest run` | ✅ exit 0 — **4 files / 56 tests PASS** |
| `apps/cts/pdf-gen` | `cd apps/cts/pdf-gen && pnpm tsc --noEmit && pnpm vitest run` | ✅ exit 0 — **7 files / 78 tests PASS** (소스 무변경) |
| 금지 영역 무변경 | `git diff 0d54d6c -- apps/cts packages/cts packages/layout-element packages/pdf-renderer/src/document-pdf/pdfx4 packages/pdf-renderer/src/document-pdf/pdfx1a` | ✅ 빈 출력(0줄), `packages/layout-element` submodule clean |
| `packages/pdf-flatten` 2차 패치 무변경 | `git diff 5b814f3 -- packages/pdf-flatten` | ✅ 빈 출력(0줄). 참고: `0d54d6c` 대비 997줄 차이는 이전 커밋 `bab3002f`의 Phase 3 C++ 구현분으로 이번 2차 패치에서 추가 변경하지 않았음 |
| 신규/보강 테스트 | `collect-placed-artworks.test.ts` 3 tests, `icc-transform.test.ts` +2 tests(총 25), `psd-tiff-spot-parser.test.ts` +2 tests(총 34), `spot-raster-to-pdf.test.ts` +2 tests(총 15) | ✅ 전부 PASS |

---

### 6.6 교차 감사 보강 패치 로그 — 2026122813 (WU-XP-11 ~ WU-XP-19, PDF/C++/DTP)

> **기준 커밋:** 메인 `8f254e7` / 서브모듈 `7b0aaf6`(최종 서브모듈 `749dfb4`). Phase 1\~3 교차 감사 결함 F-01·F-02·F-03·F-11\~F-20 담당분을 해소했다. CTS는 무변경이다.

| WU | 상태 | 구현 내역 |
| --- | --- | --- |
| WU-XP-11 | ✅ 완료 | `pdf_rewriter.cpp` `ScrubExtGStateDict`가 `/TR`·`/TR2` 제거; `RegisterDeviceNColorSpace`와 `NormalizeDeviceNArrayObject`가 PDF/X-1a:2001용 `/DeviceN` Attributes를 `/Colorants`만 남김(PDF 1.6 `/Subtype /NChannel`·`/Process`·`/MixingHints` 제거). `pdfx1a_regression.py` 시나리오 14/15/19 기대값 갱신, `audit_fixes_regression.py` 체크 15 추가. |
| WU-XP-12 | ✅ 완료 | `color_manager.hpp/.cpp` 신설: LittleCMS2 sRGB→OutputIntent CMYK(Relative + BPC) 변환기, CMYK `prtr` 검증, ICC 미제공/실패 시 fail-closed. `RegisterDeviceNColorSpace`·`WriteVectorWithResources`·`RasterizeSpotNChannelNative`에 `ColorManager` 전달, naive `1-r` 람다 삭제. RGB `/Separation` alternate를 lcms2로 변환해 정확한 C0/C1 FunctionType 2로 재작성, Lab `/Separation` alternate는 근사 없이 명시적 실패. `color_manager_test.cpp` 및 audit 체크 16/17 추가. |
| WU-XP-13 | ✅ 완료 | `collect-placed-artworks.ts`의 private `decodeRawPdfName` 삭제 후 `pdf-object-tree.ts` `decodePdfName` import(비-UTF-8 `#E9` 무손실), `PLACEHOLDER_CMYK` 삭제 후 Lab alternate는 `fallbackCmyk` 없이 생성. `resolve-ink-plan.ts`는 `useStandardLabValues=false`에서 `fallbackCmyk === undefined`면 명시적 throw. latin1 PDF name·placeholder 부재·fallback 부재 테스트 추가. |
| WU-XP-14 | ✅ 완료 | `spot-color-registry.ts`에 `checkX1aDeviceNAttributes`(`R-X1A-DEVICEN-NCHANNEL`) 추가, `/Subtype /NChannel`·`/Process`·`/MixingHints`를 PDF/X-1a profile에서 차단. `FinalColorSpaceContext`·`evaluateInlineColorSpaceOperand`·`pdf-resource-walker`·`validatePdfx1a`로 profile/pdfx1aVersion 전파. `render-pdf.ts`·`image-to-pdf-snippet.ts`·`artwork-spot-rewriter.ts`·`spot-raster-to-pdf.ts`의 factory에 `profile` 전달. preserve/convert-to-process 검증 테스트 + 혼합 잉크 PDF/X-1a:2001 E2E 통과 테스트 추가. |
| WU-XP-15 | ✅ 완료 | `loadDefaultCmykIccProfile`은 성공한 바이트만 캐시하고 실패 시 pending 해제(재시도 가능), `ENOENT` 외 I/O 오류는 `logger.warn`. `icc-profile-temp.ts`는 `runWithTempIccFile` re-export, `artwork-spot-rewriter.ts`는 `runWithIccProfilePath` 사용으로 임시 파일 생성/정리 단일화. 실패 후 env 경로 재시도 테스트 추가. |
| WU-XP-16 | ✅ 완료 | `render-pdf.ts` `drawBackgroundItems`의 `td`/`frame` 조건을 `backgroundColorSpec` 단독도 허용하도록 완화(CMYK 없으면 resolvedColor로 방출). `generate-book-pdf.ts` 부분집합에서도 전체 `book.documents`의 `inkManager` 병합(`isRendered` skip 제거). spec-only 배경 테스트 + 부분집합 alias 병합 테스트 추가. |
| WU-XP-17 | ✅ 완료 | 신규 `packages/pdf-renderer/src/document-pdf/ink-plan/color-type-parity.test.ts`: Core↔layout-element의 `CMYKColor`/`LabColor`/`InkType`/`SpotAlternateSpec`/`SpotInkOverride`/`InkManagerConfig`/`PrintColorSpec`/`PlacedSpotInkInfo`/`ColorSwatchEntry`/`MixedInkComponent` 양방향 `extends` 컴파일 타임 검증 + Vitest 실행 테스트. layout source import는 `dist` 불변 제약 때문에 상대 경로 사용. |
| WU-XP-18 | ✅ 완료 | `output-job.schema.ts`에 `printMarks.useRegistrationMarks`, `inkOverrideSchema`, `inkManagerConfigSchema`(strict, solidity 0..1, defaultOverprintMode 0/1, `exactOptional`로 core `InkManagerConfig`와 정합), `exportPdfRequestOptionsSchema.inkManager` 추가. `preset-resolution.ts`가 `inkManager` 보존. `output-job-worker.ts`가 `useRegistrationMarks`→BOOK `printMarks.useRegistrationColorSpace`/DOCUMENT top-level `useRegistrationMarks`, `inkManager`→BOOK `inkManager`/DOCUMENT `inkManagerConfig`로 전달. DTO·워커 스파이 테스트 추가. |
| WU-XP-19 | ✅ 완료 | `render-pubxbook-cli.ts`에 `--crop-marks`/`--bleed-marks`/`--registration-marks`/`--ink-manager-json` 추가, usage/help 문자열에 4종 플래그 명시, `printMarks`(`useRegistrationColorSpace` 매핑)와 `inkManagerConfigSchema.parse`한 `inkManager`를 `generateBookPdf`로 전달. parseArgs/help/JSON 정상·오류 테스트 추가. |

#### 6.6.1 검증 결과 (2026122813 Track C~E)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `pdf-flatten` 빌드 | `cmake --build packages/pdf-flatten/build -j` | ✅ exit 0 |
| `pdf-flatten` CTest | `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **12/12 tests passed** (`color_manager_test` 포함) |
| `pdf-flatten` 전체 회귀 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` (20/20 PDF/X-1a 시나리오, 17/17 audit checks; 기존 Pillow `getdata()` DeprecationWarning만 존재) |
| `@publix/pdf-renderer` | `pnpm --filter @publix/pdf-renderer typecheck` / `test` | ✅ exit 0 — **75 files / 924 passed · 1 skipped** (신규 parity·DeviceN·backgroundSpec·bookInkManager·PDF/X-1a mixed-ink E2E 포함) |
| `@publix/dtp-dto` | `pnpm --filter @publix/dtp-dto typecheck` / `test` | ✅ exit 0 — **15 files / 128 tests PASS** |
| `@publix/dtp-pdf-gen` | `pnpm --filter @publix/dtp-pdf-gen typecheck` / `test` | ✅ exit 0 — **4 files / 60 tests PASS** |
| `@publix/core`·`@publix/imaging` | 각 `typecheck` / `test` | ✅ exit 0 — core 13 files/94 tests, imaging 34 files/497 tests |
| 루트 타입체크 | `pnpm -r --if-present typecheck` | ⚠️ 대상 5개 패키지/앱 모두 통과, 단 `packages/layout-editor`에서 기존 Phase 2 스와치 유니온 전파 미완(Phase 5 대상, 6개 파일 33 errors)로 pre-existing 실패. 본 패치에서 수정하지 않음. |
| CTS 무변경 | `git diff --name-only HEAD -- apps/cts packages/cts` | ✅ 출력 0줄 |
| 중복·근사 grep | `decodeRawPdfName` / `PLACEHOLDER_CMYK` / `rgb_to_cmyk` | ✅ 소스 및 workspace 기준 각 0건(이전 실행의 stale `coverage/` 산출물 제거 후) |
| `dist/` 불변 | 클린 체크아웃 기준 `test ! -d packages/layout-element/dist` | ✅ 부재 확인 완료 — `git archive HEAD` 클린 추출에서 `dist/` 부재(추적 파일 0건). 로컬 작업 트리의 ignored `dist/`는 이전 단계 잔존 산출물이며 본 패치에서 빌드·수정·커밋하지 않았다. |
| 비고 | `apps/cts/pdf-gen` | 본 패치에서 소스 무변경(기존 G3 검증 결과 유지). |

### 6.7 교차 감사 2차 보강(최종 마감) 패치 로그 — 2026122814 (WU-XP2-02, WU-XP2-03, WU-XP2-06, WU-XP2-07)

> **기준 커밋:** 메인 `587f97e` / 서브모듈 `749dfb4`. 잔여 결함 D-02·D-03·D-06·D-07을 해소했다. CTS 무변경.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP2-02 | ✅ 완료 | `pdf_rewriter.cpp` `NormalizeSeparationObject`의 부분문자열 `d.find("/Lab")` 검사를 제거하고, 3번째 요소(alternate color space)를 정확한 PDF 토큰으로 판별하는 `IsLabNameToken`/`StartsWithLabArray`/`ParseIndirectOid`/`IsLabAlternateToken` 헬퍼 추가. 인라인 `[/Lab ...]`, 직접 `/Lab` 이름, 간접 `N 0 R` 참조가 `/Lab`일 때만 명시적 실패; `/Label`·`/LabBlue` 등 CMYK 별색명은 오탐 없이 통과. `audit_fixes_regression.py`에 `/Label` 성공 보존(18/19) 및 인라인·간접 `/Lab` 실패(19/19) 회귀 추가. |
| WU-XP2-03 | ✅ 완료 | `overlay-image.ts` `OverlayConfig.profile?: 'pdfx4' \| 'pdfx1a'` 추가 및 `imageToPdfSnippet` 옵션으로 전달. `render-pdf.ts` `PageInkContext.spotProfile` 추가, 페이지 생성 시 `spotProfile`(pdfx1a 여부) 주입, `drawImageItems`에서 `x4?.context.profile ?? ink?.spotProfile`을 `overlayImageOnPdf`로 전달. `overlay-image.test.ts` profile 전달 테스트 + `render-pdf-colorize.integration.test.ts` PDF/X-1a 비-아트워크 그레이스케일 혼합잉크 DeviceN 착색 E2E(DeviceN Attributes `/Colorants`-only, `validatePdfx1a` 0 위반) 추가. |
| WU-XP2-06 | ✅ 완료 | `dtp-generate-document-pdf.ts`가 `useRegistrationMarks !== undefined`일 때 `useRegistrationColorSpace: input.useRegistrationMarks`를 명시적으로 반영하도록 수정(명시적 `false` 지원). `dtp-generate-document-pdf.test.ts`에 `false` 전달 및 `undefined` 시 `input.printMarks` 그대로 전달 테스트 추가. |
| WU-XP2-07 | ✅ 완료 | 계획 문서의 `dist/` 잔존 경고를 클린 체크아웃 기준 부재 확인으로 정정(추적 파일 0건, `git archive HEAD` 추출 `test ! -d dist` 통과). 로컬 ignored `dist/`는 본 패치에서 빌드·수정·커밋하지 않았다. |

#### 6.7.1 검증 결과 (2026122814 Track B/C ~ E)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `pdf-flatten` 빌드 | `cmake --build packages/pdf-flatten/build` | ✅ exit 0 |
| `pdf-flatten` CTest | `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **12/12 tests passed** |
| `pdf-flatten` 전체 회귀 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` (20/20 PDF/X-1a 시나리오, **19/19** audit checks; `/Label` 통과·인라인/간접 `/Lab` 실패 포함) |
| `@publix/pdf-renderer` | `pnpm --filter @publix/pdf-renderer typecheck` / `test` | ✅ exit 0 — **75 files / 926 passed · 1 skipped** |
| `@publix/dtp-pdf-gen` | `pnpm --filter @publix/dtp-pdf-gen typecheck` / `test` | ✅ exit 0 — **4 files / 62 tests PASS** |
| `@publix/imaging`·`@publix/core` | 각 `typecheck` / `test` | ✅ exit 0 — imaging 34 files/500 tests, core 13 files/94 tests |
| `@publix/dtp-dto` | `pnpm --filter @publix/dtp-dto typecheck` / `test` | ✅ exit 0 — **15 files / 128 tests PASS** |
| 루트 타입체크 | `pnpm -r --if-present typecheck` | ⚠️ 대상 패키지/앱 모두 통과, `packages/layout-editor`의 기존 Phase 5 스와치 유니온 타입 전파 오류(6개 파일 33 errors)만 pre-existing 실패 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` | ✅ 출력 0줄 |
| 중복·근사 grep | `decodeRawPdfName` / `PLACEHOLDER_CMYK` / `rgb_to_cmyk` | ✅ 각 0건 |
| `dist/` 불변 | 클린 체크아웃 기준 `test ! -d packages/layout-element/dist` | ✅ 부재 확인 완료(추적 0건); 로컬 ignored `dist/`는 본 패치에서 빌드·수정·커밋 없음 |

### 6.8 교차 감사 3차 보강 패치 로그 — 2026122815 (WU-XP3-07 ~ WU-XP3-13, PDF/C++/DTP)

> **기준 커밋:** 메인 `68b9f3ac` / 서브모듈 `e832b47`. Track B~E 담당분을 근본 해소했다. CTS 무변경, `layout-element` Track A는 서브모듈 `8575ac7` 선행 커밋 완료.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP3-07 | ✅ 완료 | `pdf_rewriter.cpp` `ScrubExtGStateDict`에 `/HT`·`/RI`를 추가하고 `pdf_dom.cpp` `ScrubExtGStateHandle`에 `/TR`·`/TR2`·`/HT`·`/RI` 제거를 추가. `audit_fixes_regression.py` `FORBIDDEN_TRANSP_KEYS`에 `/HT`·`/RI`를 추가하고 체크 20(간접·인라인 ExtGState 모두 4키 제거) 추가. |
| WU-XP3-08 | ✅ 완료 | `pdf_rewriter.cpp`의 부분문자열 기반 `ParseSeparation`을 PDF 토큰 기반 파서(`ParseSeparationElements`/`ParseSeparationTint`)로 교체하고, `NormalizeSeparationArrayString`/`NormalizeDeviceNArrayString`/`NormalizeInlineColorSpaces`를 도입해 인라인·중첩 `/Separation`·`/DeviceN` 배열을 재귀 정규화. 대체 공간 `/DeviceRGB`(직접/인라인/간접)는 lcms2 ICC로 `/DeviceCMYK` 변환, `/Lab`은 명시적 실패, `/CalRGB`·`/CalGray`·`/ICCBased` 등은 `Unsupported non-CMYK Separation alternate space in PDF/X-1a`로 명시적 실패. `dict_tools.cpp` `SkipSpace`가 어레이/딕셔너리 내 `%` 주석을 건너뛰도록 보강. `audit_fixes_regression.py` 체크 21~23(인라인 RGB 정규화, DeviceN Colorants 내 인라인 Lab 실패, 간접 ICCBased/CalRGB 실패) 추가. |
| WU-XP3-09 | ✅ 완료 | `color_manager.cpp` `RgbToCmyk`에 `std::isfinite` 검사로 NaN/±Inf 입력을 fail-closed 거부; `color_manager_test.cpp`에 세 입력 거부 테스트 추가. |
| WU-XP3-10 | ✅ 완료 | `generate-book-pdf.ts`에서 `book.styleSourceDocumentId` 문서의 inkManager를 일반 문서와 분리해 `일반 문서 < 스타일 소스 문서 < input.inkManager` 우선순위로 병합. `generate-book-pdf.test.ts`에 우선순위·doc2 전용 SpotD 보존·input override 테스트 추가. |
| WU-XP3-11 | ✅ 완료 | `pdfx4/rules.ts` `evaluateFinalColorSpace`의 DeviceN convert-to-process 분기에 `profile === 'pdfx1a'`일 때 `checkX1aDeviceNAttributes` 호출 추가; `evaluateInlineColorSpaceOperand` convert 분기에 인라인 이미지 DeviceN Attributes 검사 추가. `pdfx1a/rules.ts`의 최상위 우회 검사 제거. `validate-pdfx1a.test.ts`에 Indexed 내부 DeviceN·인라인 이미지 DeviceN Attributes 회귀 테스트 추가. |
| WU-XP3-12 | ✅ 완료 | `image-to-pdf-snippet.ts` `artworkProfile`을 `options.profile ?? options.artwork?.pdfx4.profile ?? 'pdfx4'`로 정정해 옵션 profile 우선순위 확립. `image-to-pdf-snippet-pdfx4.test.ts`에 `options.profile: 'pdfx1a'`가 artwork profile을 덮어쓰는 테스트 추가. |
| WU-XP3-13 | ✅ 완료 | `preset-resolution.ts` printMarks를 `{ ...presetPrintMarks, ...options.printMarks }`로 shallow-merge하고 JSDoc 갱신; `preset-resolution.test.ts` 부분 override·registration-only 병합 테스트 추가. `render-pubxbook-cli.ts` `--flag=value` 파싱과 빈 이름/값 거부 구현 및 테스트 추가. `output-job-worker.ts` `BOOK_PACKAGE` 경고 조건에 `inkManager`를 포함하고 `hasInkManager` 로그·테스트 갱신. |

#### 6.8.1 검증 결과 (2026122815 Track B~E)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `pdf-flatten` 빌드 | `cmake --build packages/pdf-flatten/build -j` | ✅ exit 0 |
| `pdf-flatten` CTest | `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **12/12 tests passed** |
| `pdf-flatten` 전체 회귀 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` (20/20 PDF/X-1a 시나리오, **23/23** audit checks; 기존 Pillow `getdata()` DeprecationWarning만 존재) |
| `@publix/pdf-renderer` | `pnpm --filter @publix/pdf-renderer typecheck` / `test` | ✅ exit 0 — **75 files / 930 passed · 1 skipped** |
| `@publix/dtp-dto` | `pnpm --filter @publix/dtp-dto typecheck` / `test` | ✅ exit 0 — **15 files / 129 tests PASS** |
| `@publix/dtp-pdf-gen` | `pnpm --filter @publix/dtp-pdf-gen typecheck` / `test` | ✅ exit 0 — **4 files / 63 tests PASS** |
| `@publix/imaging`·`@publix/core` | 각 `typecheck` / `test` | ✅ exit 0 — imaging 34 files / 503 tests, core 13 files / 94 tests |
| 대상 5개 패키지/앱 타입체크 | `pnpm --filter @publix/core --filter @publix/imaging --filter @publix/pdf-renderer --filter @publix/dtp-dto --filter @publix/dtp-pdf-gen typecheck` | ✅ exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |
| 중복·근사 grep | `git grep -n "decodeRawPdfName\|PLACEHOLDER_CMYK\|rgb_to_cmyk" -- packages/ apps/` | ✅ 각 0건 |
| `dist/` 불변 | `git ls-files packages/layout-element/dist` | ✅ 0건; 로컬 ignored `dist/`는 본 패치에서 빌드·수정·커밋하지 않음 |
| 비고 | `packages/layout-editor` 기존 타입 오류 | `pnpm -r --if-present typecheck`의 기존 Phase 5 스와치 유니온 전파 오류(6개 파일 33 errors)는 이번 범위 밖 pre-existing 상태 유지 |

### 6.9 교차 감사 Patch 4 패치 로그 — 2026122901 (WU-XP4-09 ~ WU-XP4-18, PDF/C++/DTP)

> **기준 커밋:** 메인 `3a002e99` / 서브모듈 `8575ac7`. 적대적 재검증 22건 중 C++·PDF renderer·DTP 담당 M-1/M-2/L-1/L-2/T-1~T-9를 근본 해소했다. CTS 무변경; Track A 서브모듈은 `efb54db`로 선행 커밋했다.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP4-09 | ✅ 완료 | `pdf_rewriter.cpp` `ParseSeparationTint`의 `fn_dict.find("/FunctionType 2")` 부분 문자열 폴백을 제거하고 `TopLevelDictNumber(...) && ftype == 2.0`만 허용. `pdf_rewriter_test.cpp`(FunctionType 20·FunctionType 3 Note `/FunctionType 2` 거부, 정상 Type2 통과)와 `audit_fixes_regression.py` 체크 24 추가. |
| WU-XP4-10 | ✅ 완료 | `pdf_rewriter.cpp` 후처리 Reachability GC를 `prune_unreachable` 람다로 추출하고 `ScrubTransparencyStructures` 직후 1차, `NormalizePdfx1aColorSpaces` 직후 2차 실행. 고아 `/Lab` Separation은 1차 GC로 제거되어 정상 완료되고 참조된 Lab은 계속 명시 실패. `audit_fixes_regression.py` 체크 25(고아 성공·참조 실패) 추가. |
| WU-XP4-11 | ✅ 완료 | `NormalizeInlineColorSpaces`의 `/DeviceN` 분기에서 `[`…`]` 닫힘/2바이트 미만 가드 추가로 미닫힘 입력의 절단·`]` 날조 방지. `pdf_rewriter_test.cpp` 직접 단위 테스트 추가. |
| WU-XP4-12 | ✅ 완료 | `ReadColorSpaceNameToken`에서 `UnescapePdfName` 적용으로 `#XX` 이스케이프 색공간 이름을 분류 전에 디코딩. `pdf_rewriter_test.cpp`와 `audit_fixes_regression.py` 체크 26(`/Device#43MYK` 보존 성공, `/#4Cab` Lab 명시 실패) 추가. |
| WU-XP4-13 | ✅ 완료 | `image-to-pdf-snippet.ts`에서 `artworkProfile = options.profile ?? options.artwork?.pdfx4.profile ?? 'pdfx4'`를 `convertImageToPdf` 호출 전에 계산하고 `convertPdfx4.profile`로 전파·중복 선언 제거. `image-to-pdf-snippet-pdfx4.test.ts`에 profile 우선순위 2케이스 전파 테스트 추가; 기존 기대값을 `profile` 포함 계약에 맞게 갱신(Uint8Array 대형 배열 비교로 인한 테스트 지연을 피하도록 프로필 메타 + 바이트 참조 동일성 검증). |
| WU-XP4-14 | ✅ 완료 | `generate-book-pdf.ts`에서 `styleSourceDocumentId`가 아닌 미렌더링 일반 문서의 inkManager를 병합에서 제외(스타일 소스 문서는 유지). `merge-ink-manager.ts`에 `omitUndefined`/`normalizeInkOverrides`/`normalizeInkManager`를 도입해 최상위·잉크 항목·필드의 명시적 `undefined`를 단독/병합 반환 모두에서 제거. `generate-book-pdf.test.ts` 제외 문서 순환 alias/전량 변환 누출 차단 테스트와 신규 `merge-ink-manager.test.ts` 추가. |
| WU-XP4-15 | ✅ 완료 | `pdfx4/rules.ts` `evaluateInlineColorSpaceOperand`의 profile 기본값을 `ctx.profile ?? 'pdfx4'`로 통일(T-8); `canonicalizeDeviceNAttributes`/`canonicalizeSpotRuleNode` 헬퍼를 추출해 pdfx1a `Indexed` 기반 Separation/DeviceN alternate 및 DeviceN Colorants를 해석 전 canonicalize(T-5); 인라인 DeviceN 조기 반환(배열 길이·names/alt/transform·colorant 타입 오류) 시 `evalInlineAlt` 호출(T-7). `pdfx1a/rules.test.ts` 3케이스 회귀 테스트 추가. |
| WU-XP4-16 | ✅ 완료 | `spot-color-registry.ts` `checkX1aDeviceNAttributes`의 `/Process`·`/MixingHints` 판정을 명시적 PDF null(`kind === 'null' && danglingRef !== true`) 제외 가드로 수정. `validate-pdfx1a.test.ts`에 `/Process null`·`/MixingHints null` 오탐 방지 E2E 테스트 추가. |
| WU-XP4-17 | ✅ 완료 | `preset-resolution.ts` printMarks 병합에서 요청 옵션의 `undefined` 필드를 제외하고 `Object.values(...).some(v => v === true)`로 `hasPrintMarks` 판정(모든 마크 false 시 `printMarks` 생략). `preset-resolution.test.ts`에 crop만 false→전체 생략, undefined→프리셋 보존, 부분 false→병합 유지 테스트 추가(128→130). |
| WU-XP4-18 | ✅ 완료 | `render-pubxbook-cli.ts` parseArgs에서 단독 `--`를 `Invalid flag --`로 거부하고 공백 구분 값이 `--`로 시작하면 `Missing value for ...`로 거부(`--book=a=b.pubxbook` 정상 파싱 유지). `render-pubxbook-cli.test.ts` 3케이스 테스트 추가(63→64). |

#### 6.9.1 검증 결과 (2026122901 Track C~E)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `pdf-flatten` 빌드 | `cmake --build packages/pdf-flatten/build -j` | ✅ exit 0 (신규 `pdf_rewriter_test` 포함) |
| `pdf-flatten` CTest | `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **13/13 tests passed** (`pdf_rewriter_test` 추가) |
| `pdf-flatten` 전체 회귀 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` (20/20 PDF/X-1a 시나리오, **26/26** audit checks; 기존 Pillow `getdata()` DeprecationWarning만 존재) |
| `@publix/pdf-renderer` | `pnpm --filter @publix/pdf-renderer typecheck` / `test` | ✅ exit 0 — **76 files / 938 passed · 1 skipped** |
| `@publix/dtp-dto` | `pnpm --filter @publix/dtp-dto typecheck` / `test` | ✅ exit 0 — **15 files / 130 tests PASS** |
| `@publix/dtp-pdf-gen` | `pnpm --filter @publix/dtp-pdf-gen typecheck` / `test` | ✅ exit 0 — **4 files / 64 tests PASS** |
| `@publix/imaging`·`@publix/core` | 각 `typecheck` / `test` | ✅ exit 0 — imaging 34 files / 505 tests, core 13 files / 94 tests |
| 대상 5개 패키지/앱 타입체크 | `pnpm --filter @publix/core --filter @publix/imaging --filter @publix/pdf-renderer --filter @publix/dtp-dto --filter @publix/dtp-pdf-gen typecheck` | ✅ exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |
| 중복·근사 grep | `git grep -n "decodeRawPdfName\|PLACEHOLDER_CMYK\|rgb_to_cmyk" -- packages/ apps/` | ✅ 각 0건 |
| `dist/` 불변 | `git ls-files packages/layout-element/dist` / 클린 체크아웃 기준 | ✅ 추적 0건·클린 트리 부재; 로컬 ignored `dist/`는 기존 잔존물로 빌드·수정·커밋하지 않음 |
| 비고 | `packages/layout-editor` 기존 타입 오류 | 루트 전체 `pnpm -r typecheck`의 기존 Phase 5 스와치 유니온 전파 오류(6개 파일 33 errors)는 이번 범위 밖 pre-existing 상태 유지 |

### 6.10 교차 감사 Patch 5 패치 로그 — 2026122902 (WU-XP5-07 ~ WU-XP5-13, PDF/C++/Renderer)

> **기준 커밋:** 메인 `333dbe04` / 서브모듈 `35dd491`. Patch 5 검증보고의 C-1~C-6·T-1을 근본 해소했다. CTS 무변경.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP5-07 (C-1) | ✅ 완료 | `pdf_rewriter.cpp` `ParseSeparationElements`·`NormalizeDeviceNArrayString` 헤더 검사를 `ReadColorSpaceNameToken`(`UnescapePdfName`)으로 통일하고 `NormalizeInlineColorSpaces`도 `ReadColorSpaceNameToken`으로 색공간 헤더를 판별. 페이지 ColorSpace 분류 경로(`ReadLeadingColorSpaceName` + `ParseDeviceNColorSpace`)의 원시 `/Separation`·`/DeviceN` 부분문자열 비교도 토큰 기반으로 교체해 이스케이프 헤더가 분류·정규화를 우회하지 못하게 함. `pdf_rewriter_test.cpp`(이스케이프 Separation 거부·DeviceN `/Subtype /NChannel` 스크럽), `audit_fixes_regression.py` 체크 29 추가. **후속 보완(Indexed 오프셋):** `ReadLeadingColorSpaceName`에 `end_pos` 출력 파라미터를 추가하고 `RewriteConstantFill`의 Indexed 분기가 `d.find("/Indexed")`로 오프셋을 재검색하던 이중 소스를 제거해 `/#49ndexed`처럼 `/Indexed` 자체가 이스케이프된 입력에서도 base 값 오프셋을 정확히 사용. `pdf_rewriter_test.cpp` 단위 테스트와 `audit_fixes_regression.py` 체크 30(수정 전에는 이스케이프 Indexed가 RGB로 오분류·래스터화되어 Separation spot이 소실됨) 추가. |
| WU-XP5-08 (C-2) | ✅ 완료 | `NormalizeDeviceNArrayString`에 `error_out` 파라미터 추가, item 2(alternate)를 `ClassifyAlternateSpace`로 검증해 `DeviceCMYK`/`DeviceGray`만 허용하고 Lab은 "Lab DeviceN alternate is not allowed in PDF/X-1a", RGB/미지원/분류 실패는 "Unsupported non-CMYK DeviceN alternate space in PDF/X-1a"로 실패. `NormalizeInlineColorSpaces` 호출부가 `error_out` 전달. 단위 테스트(RGB·Lab 거부, CMYK·Gray 허용)와 `audit_fixes_regression.py` 체크 27·28 추가. |
| WU-XP5-09 (C-3) | ✅ 완료 | `ParseSeparationTint`에 `out_is_exact_type2` 추가(인라인·간접 Type 2만 true, `EvalFunctionByOid` 폴백 false). `NormalizeSeparationArrayString`이 비-Type-2 RGB Separation tint 함수를 선형 CMYK Type 2로 덮어쓰지 않고 "Non-Type-2 RGB Separation tint function cannot be losslessly linearized to CMYK in PDF/X-1a"로 실패. `pdf_rewriter_test.cpp`에 간접 FunctionType 3·4 거부 및 간접 Type 2 변환 유지 테스트 추가. |
| WU-XP5-10 (C-4) | ✅ 완료 | `ParseSeparationTint`의 `/C0`·`/C1`·`/N` 파싱을 `FindTopLevelDictValue` 기반 `ParseTopLevelNumberArray`/`ParseType2FunctionDict` + `TopLevelDictNumber`로 교체(`ParseDoubleStrict` 유한 숫자 강제). `/C0` 간접 참조·`/Note` 내부 가짜 키 차단 테스트 추가. |
| WU-XP5-11 (C-5) | ✅ 완료 | ISO 32000-1 Table 41 준수: Type 2 함수 `/C0` 부재 시 길이 `n_out`의 `0.0`, `/C1` 부재 시 길이 `n_out`의 `1.0` 기본 배열 적용, `/N` 누락은 실패. 기본값·`/N` 누락 테스트 추가. |
| WU-XP5-12 (C-6) | ✅ 완료 | `ScanIndirectRefs` 헬퍼로 분리해 `prune_unreachable`이 사용. 숫자 토큰 사이를 `SkipPdfSpacesAndComments`로 스킵(주석 관통 참조 인식)하고 미닫힘 `(` 리터럴 문자열은 `open_pos + 1`로 되감아 후속 `N G R` 참조 유실 방지. 주석 참조·미닫힘 문자열·닫힘 문자열 무시 단위 테스트 추가. |
| WU-XP5-13 (T-1) | ✅ 완료 | `packages/pdf-renderer/src/document-pdf/ink-plan/merge-ink-manager.ts` `normalizeInkOverrides`가 `omitUndefined` 결과가 빈 객체일 때 키를 할당하지 않도록 수정. `merge-ink-manager.test.ts`에 빈 엔트리 제거·기존 필드 보존 테스트 추가(2→4 tests). |

#### 6.10.1 검증 결과 (2026122902 Track C~D)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ 빌드 | `cd packages/pdf-flatten && cmake --build build` | ✅ exit 0 |
| C++ 단위 테스트 | `cd packages/pdf-flatten/build && ctest --output-on-failure` | ✅ **13/13 passed** |
| `audit_fixes_regression.py` | `python3 test/audit_fixes_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ **30/30 checks PASS** (신규 4 — Indexed 오프셋 체크 30 포함) |
| `pdfx1a_regression.py` | `python3 test/pdfx1a_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ `WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED` |
| `pdf-flatten` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` |
| 수정 전 실패 확인 | 수정 전 `pdf_rewriter.cpp` + 신규 케이스 프로브 | ✅ C-1(2)·C-2(1)·C-3(2)·C-4(2)·C-5(1) 총 8건의 신규 단언이 수정 전 구현에서 실패함을 실측 확인; C-6는 헬퍼 `ScanIndirectRefs` 분리에 따른 신규 API |
| `@publix/pdf-renderer` 테스트 | `cd packages/pdf-renderer && pnpm test` | ✅ **76 files / 940 passed · 1 skipped** (`merge-ink-manager.test.ts` 4 tests, 수정 전 빈 엔트리 1건 실패 확인 후 통과) |
| `@publix/pdf-renderer` typecheck | `cd packages/pdf-renderer && pnpm typecheck` | ⚠️ **미검증(차단)** — 수정 파일에는 오류 0건이나, 이전 단계 잔존 ignored `packages/layout-element/dist`가 최신 `layout-element` 타입(`inkManager`·`colorSpec`·`placedSpotInks` 등)을 포함하지 않아 `layout-element` 소비 파일에서 pre-existing 67 errors 발생. 계획 불변식에 따라 `dist/`는 빌드하지 않았으며 본 패치 원인이 아님 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |
| `dist/` 상태 | `git ls-files packages/layout-element/dist` / `git archive HEAD` 클린 추출 `test ! -d dist` | ✅ 추적 0건·클린 체크아웃 부재 확인; 로컬 ignored `dist/`는 이전 단계 잔존물이며 본 패치에서 빌드·수정·커밋하지 않음 |

### 6.11 교차 감사 Patch 6 패치 로그 — 2026122903 (WU-XP6-03 ~ WU-XP6-08, PDF/C++/Renderer/DTO)

> **기준 커밋:** 메인 `0c9dc980` (보고서 기준 `da8f3cc6` + 후속 Indexed 수정) / 서브모듈 `a8f186c`. Patch 6 검증보고의 C-1~C-5·T-1을 근본 해소했다. CTS 무변경.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP6-03 (C-1) | ✅ 완료 | `ReadLeadingColorSpaceName`의 선택 출력 파라미터를 `out_end_pos`로 정리하고(전방 선언·정의), `RewriteConstantFill`의 `/Indexed` 분기는 `after_leading_name`을 그대로 사용해 `d.find("/Indexed")` 이중 검색을 제거(직전 후속 커밋 `0c9dc980`에서 이미 원인 제거됨). `pdf_rewriter_test.cpp`에서 `ReadLeadingColorSpaceName("[/#49ndexed /DeviceCMYK 255 <00>]", &name, &end)` → `name == "Indexed"`, `end == 11` 정확 오프셋 검증 추가. |
| WU-XP6-04 (C-2) | ✅ 완료 | `NormalizeDeviceNArrayString`에서 `/DeviceN` 헤더 확인 후 필수 3항목(`names`·`alternate`·`tintTransform`) 누락 시 `fail_malformed`로 `error_out = "Malformed DeviceN color-space array in PDF/X-1a"` 설정 후 `false` 반환. `NormalizeSeparationArrayString`은 `ParseSeparationElements` 실패 시 선행 색공간 이름이 `Separation`이면 `"Malformed Separation color-space array in PDF/X-1a"`로 `false`, 비-Separation 배열은 기존처럼 통과. `pdf_rewriter_test.cpp`에 잘린 DeviceN 2종·Separation 1종·비-Separation 통과 테스트 추가. |
| WU-XP6-05 (C-3) | ✅ 완료 | `ParseType2FunctionDict`에 `v0.size() != v1.size()` 및 `n_out > 0 && v0.size() != n_out` 길이 검증, `!std::isfinite(nn) || nn <= 0.0` 양수 지수 검증 추가. `pdf_rewriter_test.cpp`에 `/C0 [1 0]`·`/C0 [1 0 0 0]`·`/N 0`·`/N -1` 거부 테스트 추가. |
| WU-XP6-06 (C-4) | ✅ 완료 | `ParseTopLevelNumberArray`에 `std::vector<Obj>* objs`를 추가하고 `/C0`·`/C1` 값이 간접 참조(`N G R`)면 `FindObj`로 최대 8홉 역참조하도록 변경(`FindObj` 전방 선언 추가). `ParseType2FunctionDict`·`ParseSeparationTint` 인라인/간접 호출부가 `objs`를 전달. `pdf_rewriter_test.cpp`에 `Obj{25,"[0 0 0]"}`·`Obj{26,"[1 0 0]"}` 역참조 성공 및 미존재 `/C0 999 0 R` 거부 테스트 추가. |
| WU-XP6-07 (C-5) | ✅ 완료 | `ScanIndirectRefs`의 숫자 스캔 진입 조건에 선행 토큰 경계(`p == 0 || IsPdfBoundary(text[p - 1])`) 검사 추가. `pdf_rewriter_test.cpp`에 `[/Name12 0 R 15 0 R]`→`15`만 마킹, `12 0 R`·`[12 0 R]`→`12` 마킹 테스트 추가. |
| WU-XP6-08 (T-1) | ✅ 완료 | `resolve-ink-plan.ts`와 `output-job.schema.ts`에 `FORBIDDEN_ALIAS_TARGETS`(`[None]`·`[Paper]`·`[Registration]`·`[Black]`·`PDF_RESERVED_SPOT_NAMES`의 `All`·`None`)를 정의. `resolveInkPlan`의 `resolveName`은 금지 대상이면 `Invalid ink alias target "..." for ink "..."...` 명시적 Error throw, `inkOverrideSchema.aliasTo`는 `.refine(...)`으로 API 경계에서 차단. `resolve-ink-plan.test.ts`에 6종 거부 테스트, 신규 `packages/dtp/dto/src/output-job/output-job.schema.test.ts`에 `inkOverrideSchema.safeParse` 6종 금지·`PANTONE 185 C` 허용·`exportPdfOptionsSchema` 중첩 거부 테스트 추가(수정 전 실패 확인 후 통과). |

#### 6.11.1 검증 결과 (2026122903 Track B~C)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ 빌드 | `cd packages/pdf-flatten && cmake --build build` | ✅ exit 0 |
| C++ 단위 테스트 | `cd packages/pdf-flatten/build && ctest --output-on-failure` | ✅ **13/13 passed** (`pdf_rewriter_test` 포함) |
| `audit_fixes_regression.py` | `python3 test/audit_fixes_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ **30/30 checks PASS** |
| `pdfx1a_regression.py` | `python3 test/pdfx1a_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ `WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED` |
| `pdf-flatten` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` |
| 수정 전 실패 확인 | 기준 `0c9dc980` `pdf_rewriter.cpp` + 신규 케이스 프로브 | ✅ C-2(2)·C-3(2)·C-4(1)·C-5(1) 총 6건이 수정 전 구현에서 실패함을 실측 확인(수정 후 `pdf_rewriter_test` PASS) |
| `@publix/pdf-renderer` 테스트 | `cd packages/pdf-renderer && pnpm test` | ✅ **76 files / 941 passed · 1 skipped** (`resolve-ink-plan.test.ts` 32 tests, 신규 1) |
| `@publix/pdf-renderer` typecheck | `cd packages/pdf-renderer && pnpm typecheck` | ⚠️ **미검증(차단)** — 수정 파일의 신규 코드 오류는 0건이나, 이전 단계 잔존 ignored `packages/layout-element/dist`의 stale 타입 때문에 `layout-element` 소비 파일에서 pre-existing 67 errors 유지(`colorSpec`·`inkManager`·`placedSpotInks` 등 누락). `dist/`는 계획 불변식에 따라 빌드하지 않음 |
| `@publix/dtp-dto` 테스트·타입체크 | `cd packages/dtp/dto && pnpm test` / `npx tsc --noEmit` | ✅ 테스트 **16 files / 138 tests PASS** (신규 `output-job.schema.test.ts` 8 tests), tsc exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |
| `dist/` 상태 | `git ls-files packages/layout-element/dist` / `git archive HEAD` 클린 추출 `test ! -d dist` | ✅ 추적 0건·클린 체크아웃 부재 확인; 로컬 ignored `dist/`는 이전 단계 잔존물이며 본 패치에서 빌드·수정·커밋하지 않음 |

### 6.12 교차 감사 Patch 7 패치 로그 — 2026122903 (WU-P7-04~09, WU-P7-11~16, PDF/Renderer/DTO/C++)

> **기준 커밋:** 메인 `e17cf987` / 서브모듈 `66c8f5b`. Patch 7 작업계획서의 D-04(DTO/Renderer 소비자)·D-05·D-07~D-09·D-11~D-16을 근본 해소했다. CTS 무변경.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P7-04 (D-04, 소비자) | ✅ 완료 | `output-job.schema.ts`·`resolve-ink-plan.ts`·`spot-color-registry.ts`·`artwork-spot-rewriter.ts`·`imaging/spot-color-space.ts`·`spot-raster-to-pdf.ts`의 중복 프로세스 원색/예약/금지 상수 정의를 제거하고 `@publix/core`의 `FORBIDDEN_ALIAS_TARGETS`·`PDF_PROCESS_COLORANT_NAMES`·`PDF_RESERVED_SPOT_NAMES`로 단일화(상세 §7.12). `packages/{dtp/dto,pdf-renderer,imaging}` 소스에서 `new Set(['Cyan'...])`·`new Set(['All'...])`·로컬 `FORBIDDEN_ALIAS_TARGETS` grep 0건. |
| WU-P7-05 (D-05) | ✅ 완료 | `generate-document-pdf.ts`가 `inlineImages` 직후 `mergeInkManagers(pageData.inkManager, input.inkManager)`를 계산하고 `extractionDoc = { ...pageData, inkManager: mergedInkManager }`(원본 비변이)을 `extractPostData`에 전달; 기존 뒤늦은 중복 계산 제거. `generate-book-pdf.ts`는 `bookInkManager`/`styleSourceInkManager`/`mergedInkManager` 계산을 `pages` 제너레이터 실행 전으로 상향 이동하고 `buildDocExtractionBase()`의 `preparedDoc`에 `inkManager` 주입. `generate-document-pdf.test.ts` +3 tests(기본 `/op true` 확인, `overprintBlack100:false`→`/op true` 부재, `defaultOverprintMode:0`→`/OPM 0`, 명시 `colorOverprint:true` 보존+OPM 0)과 `generate-book-pdf.test.ts` +2 tests(스타일 소스 `overprintBlack100:false`→하위 문서 `/op true` 부재, input `defaultOverprintMode:0`→`/OPM 0`). 수정 전 소스에서 신규 5 tests 전부 실패 실측 확인 후 통과. |
| WU-P7-07 (D-07) | ✅ 완료 | `resolve-ink-plan.ts`의 `printingOrder` 합성을 `orderedSpots.length > 0`일 때만 수행하도록 변경(명시적 `printingOrder` 부재 시 기본 순서 합성 생략, ISO 15930-7 §6.4.3.4). `resolve-ink-plan.test.ts`에 명시 순서 없는 process+spot 페이지의 `printingOrder === []` 테스트 추가(기존 명시 순서 테스트 유지). |
| WU-P7-08 (D-08) | ✅ 완료 | `print-marks.ts` `DrawPrintMarksParams`에 `profile?: 'pdfx1a' \| 'pdfx4'` 추가, `colorRegistry` 부재 시 `createPdfColorSpaceRegistry(page, profile !== undefined ? { profile } : undefined)` 사용. `render-pdf.ts` `drawPrintMarks` 호출에 `profile: spotProfile` 전달. `print-marks.test.ts` PM-9에서 `colorRegistry` 없이 두 profile로 `/Separation /All` 생성 검증. |
| WU-P7-09 (D-09) | ✅ 완료 | 신규 `packages/pdf-renderer/src/document-pdf/ink-plan/cross-package-ssot-parity.test.ts` 3 tests: ① `INVALID_ALIAS_TARGETS` ↔ `FORBIDDEN_ALIAS_TARGETS` 집합 일치, ② `labD50ToSrgb`·`applyTintToRgb`·`blendSubtractiveInksToRgb`의 layout-element vs `@publix/imaging` 대표 벡터 수치 완전 일치(≤1e-9, outOfGamut 포함), ③ `synchronizeBookDocument`의 `planInkManager` 결과와 `mergeInkManagers` 결과 일치(스칼라 4필드 + `aliasTo`/`solidity`/`printingOrder` + `undefined` 무시). |
| WU-P7-11 (D-11) | ✅ 완료 | `pdf_rewriter.cpp`에 `IsForbiddenStandaloneColorSpaceName`(Lab/CalRGB/CalGray/ICCBased) 추가. `NormalizeInlineColorSpaces`가 독립 금지 색공간 및 `/Indexed`의 금지 base(직접 이름·인라인 배열·간접 참조)를 명시 오류로 fail-closed; DeviceN은 `/Attributes`만 재귀 정규화해 정상 Lab/ICCBased alternate가 DeviceN/Separation 전용 오류 메시지를 유지. 페이지 ColorSpace 분류 경로도 금지 standalone/Indexed base를 `fail_report`로 즉시 실패시켜 래스터화 우회 차단. `pdf_rewriter_test.cpp`에 금지 6종·허용 4종·간접 Indexed base 테스트, `audit_fixes_regression.py` 체크 31 E2E 추가. |
| WU-P7-12 (D-12) | ✅ 완료 | `pdf_dom.hpp/cpp`에 libqpdf 기반 `ExtractOutputIntentIccProfile`(`/GTS_PDFX` `/OutputIntents`의 `/DestOutputProfile` 디코딩 + `>=128`·`acsp` 헤더 검증) 추가. `pdf_rewriter.cpp`에 `ScopedTempIccFile`(mkstemp/write/소멸자 remove) RAII 추가, 우선순위 `--icc > PDF OutputIntent > bundled default` 구현 — explicit이 비면 내장 ICC를 temp 파일로 추출해 `effective_icc_path`로 `ColorManager` 및 모든 rasterization 호출(`RasterizeCmykNative`/`RasterizeSpotNChannelNative`)에 전달. `pdf_rewriter_test.cpp`에 추출 동일성·미존재·GTS_PDFA·손상 헤더 거부, 내장 ICC flatten 성공, explicit invalid ICC 시 내장으로 미폴백(fail-closed), 내장 없음 시 bundled 폴백, 다른 내장 ICC(JapanColor2001Coated) 대비 explicit ISOcoated 우선 출력 차이 검증. temp ICC 파일 누수 0 확인. |
| WU-P7-13 (D-13) | ✅ 완료 | `AddPageExtGStateEntry` 헬퍼(inline/indirect/inherited `/Resources` 처리) 추가. partial-raster 벡터 재방출 루프가 `po.overprint`일 때 `q ... /PF_OP1 gs`(OPM 1) 또는 `/PF_OP0 gs`(OPM 0)로 감싸고 `Q`로 닫으며, 사용된 `/PF_OP0`/`/PF_OP1`을 페이지 `/Resources /ExtGState`에 inline 등록. `TextRun`에는 overprint 필드가 없어 해당 분기 없음(조건부 요구 확인). `audit_fixes_regression.py` 체크 32 E2E에서 OPM 1/0 오버프린트 벡터 + 투명 이미지 partial raster 후 `/PF_OP1 gs`·`/PF_OP0 gs`·ExtGState `/op true`·`/OPM 1`·`/OPM 0`·텍스트 보존 검증. |
| WU-P7-14 (D-14) | ✅ 완료 | `flatten_core.cpp`의 nchannel_mode 프로세스 채널 루프가 비분리 블렌드(`!o.overprint`·process specified)를 `CompositeNonSeparableColor(..., is_cmyk=true)`로 정확 합성하고, DeviceN/별색 객체의 비분리 블렌드는 `FlattenRegions`에서 빈 결과로 거부(raster fallback). `pdf_rewriter.cpp` `preserve_nchannel` 조건에서도 DeviceN 비분리 블렌드 객체를 제외. `pdf_rewriter_test.cpp`에 CMYK Luminosity nchannel 결과 `{0, 3/7, 3/7, 0}`(Normal 저하 시 `{1,0,0,0}`) 검증 및 spot Hue 거부 테스트 추가. |
| WU-P7-15 (D-15) | ✅ 완료 | `dict_tools.hpp`에 `kForbiddenExtGStateKeys` 11키 inline constexpr 추가, `pdf_rewriter.cpp` `ScrubExtGStateDict`와 `pdf_dom.cpp` `ScrubExtGStateHandle`이 공유. `flatten_core.hpp/cpp`에 `IsNonSeparableBlend`·`CompositeNonSeparableColor` 단일 구현을 추가하고 `FlattenRegions` nchannel/generic 경로 및 `pdf_rewriter.cpp` `composite_text_over`가 공유하도록 중복 제거. |
| WU-P7-16 (D-16) | ✅ 완료 | `pdf_rewriter.hpp`에 PDF/X-1a §6.13-§6.14 책임 경계 문서화(기존 `/Info`·`/GTS_PDFX*`·`/OutputIntents`·`/MediaBox`/`/TrimBox`/`/ArtBox` 및 trailer `/ID` 영구 half 보존; 신규 스탬핑·preflight는 `stamp-pdfx1a.ts`/`pdfx1a/rules.ts` 소유). `audit_fixes_regression.py` 체크 33 E2E에서 `/GTS_PDFXVersion`·`/GTS_PDFXConformance`·`Title`·`CreationDate`·`ModDate`·`/OutputIntents`·`/DestOutputProfile`·`/TrimBox`·`/ArtBox` 및 trailer `/ID`(libqpdf가 영구 첫 half 보존, 변경용 둘째 half는 ISO 32000-1 §14.4에 따라 재생성) 검증. |

#### 6.12.1 검증 결과 (2026122903 Track B/C)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ 빌드 | `cd packages/pdf-flatten && cmake --build build` | ✅ exit 0 |
| C++ 단위 테스트 | `cd packages/pdf-flatten/build && ctest --output-on-failure` | ✅ **13/13 passed** |
| `audit_fixes_regression.py` | `python3 test/audit_fixes_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ **33/33 checks PASS** (신규 3: WU-P7-11/13/16) |
| `pdfx1a_regression.py` | `python3 test/pdfx1a_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ `WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED` |
| `pdf-flatten` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` |
| 수정 전 실패 확인 | 기준 `e17cf987` 소스 + Patch 7 신규 테스트 | ✅ WU-P7-05 신규 5 tests를 기준 `e17cf987` 소스에서 실행해 실패 실측 확인 후 수정본에서 통과. 그 외 C++/Renderer 신규 테스트는 수정 전 구현의 요구 동작 불일치(일부는 신규 API/심볼 부재로 컴파일 불가)를 전제로 작성했으며 WU-P7-13/16은 계약 검증 테스트다. 수정 후 전체 회귀 스위트(unit 13/13, audit 33/33, pdfx1a 20/20, run-tests) 통과 |
| `@publix/pdf-renderer` 테스트 | `cd packages/pdf-renderer && pnpm test` | ✅ **77 files / 951 passed · 1 skipped** (신규 `cross-package-ssot-parity.test.ts` 3 tests, `generate-document-pdf.test.ts` +3, `generate-book-pdf.test.ts` +2, `print-marks.test.ts` +1, `resolve-ink-plan.test.ts` +1) |
| `@publix/pdf-renderer` typecheck | `cd packages/pdf-renderer && pnpm typecheck` | ⚠️ **미검증(차단)** — 이전 단계 잔존 ignored `packages/layout-element/dist`의 stale 타입 때문에 80 errors(직전 67건 + 신규 코드/테스트가 요구하는 `DocumentData.inkManager`·`INVALID_ALIAS_TARGETS`·`PrintColorSpec`·`TextStyle.colorOverprint` 등이 dist에 없음). 모든 오류는 dist 타입 누락에서 기인하며 소스 alias 기준 실행 테스트는 통과. 계획 불변식에 따라 `dist/`는 빌드하지 않음 |
| `@publix/dtp-dto` | `cd packages/dtp/dto && pnpm test` / `npx tsc --noEmit` | ✅ **16 files / 138 tests PASS**, tsc exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |
| `dist/` 상태 | `git ls-files packages/layout-element/dist` / `git archive HEAD` 클린 추출 `test ! -d dist` | ✅ 추적 0건·클린 체크아웃 부재 확인; 로컬 ignored `dist/`는 이전 단계 잔존물이며 본 패치에서 빌드·수정·커밋하지 않음 |

### 6.12.2 Patch 7 후속 하드닝 로그 — 2026122904 (C++ pdf-flatten)

> **기준 커밋:** 메인 `44eb922b` / 서브모듈 `11cc85a`. Patch 7 이후 지적된 C++ 하드닝 항목 6건을 근본 해소했다.

| 항목 | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| 순환 `/Indexed` 간접 참조 재귀 가드 | ✅ 완료 | `NormalizeInlineColorSpaces`에 `depth` 파라미터와 `kMaxColorSpaceNesting = 16` 가드를 추가해 `/Attributes` 재귀와 `/Indexed` 간접 base 재귀에 `depth + 1`을 전파. 초과 시 `"Color-space reference nesting too deep in PDF/X-1a"`로 fail-closed. `pdf_rewriter_test.cpp`에 자기 참조 `/Indexed 40 0 R` 순환 테스트 추가. |
| ExtGState 이름 충돌 회피 | ✅ 완료 | `AddPageExtGStateEntry`가 `preferred_name` 존재 여부(`/Resources /ExtGState` inline/indirect 맵을 토큰 파서로 검사)를 확인해 `PF_OP0_1`/`PF_OP1_1`… 고유 이름을 반환하도록 변경. partial-raster 재방출 루프는 첫 사용 시 지연 등록해 반환된 실제 이름을 `gs` 연산자에 사용하고 기존 `/PF_OP0`/`/PF_OP1` 엔트리는 보존. `pdf_rewriter_test.cpp` 단위 테스트 + `audit_fixes_regression.py` 체크 34 E2E(기존 `/op false` 보존·`/PF_OP1_1 gs`·`/PF_OP0_1 gs`) 추가. |
| `<cstdlib>` 직접 include | ✅ 완료 | `pdf_rewriter.cpp`에 `<cstdlib>`(mkstemp) 및 `<cerrno>`(EINTR) 직접 include 추가. |
| `IsNonSeparableBlend` 재사용 | ✅ 완료 | `pdf_rewriter.cpp`의 `tr_nonsep` 수동 열거식을 `IsNonSeparableBlend(tr.blend)`로 교체. |
| `ScopedTempIccFile::Write` EINTR 재시도 | ✅ 완료 | `write()`가 `-1`이고 `errno == EINTR`이면 재시도하고, `0` 반환 시 실패 정리하도록 수정. |
| 손상된 첫 `/GTS_PDFX` 항목 건너뛰기 | ✅ 완료 | `ExtractOutputIntentIccProfile`이 `acsp` 헤더가 손상된 `/GTS_PDFX` OutputIntent를 즉시 빈 값으로 중단하지 않고 `continue`로 다음 항목을 검사하도록 수정. `pdf_rewriter_test.cpp`에 손상된 첫 항목 + 두 번째 유효 ICC OutputIntent PDF 추출 테스트 추가. |

#### 6.12.2.1 검증 결과 (2026122904 C++)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ 빌드·단위 테스트 | `cd packages/pdf-flatten && cmake --build build` / `ctest --test-dir build --output-on-failure` | ✅ **13/13 passed** |
| `audit_fixes_regression.py` | `python3 test/audit_fixes_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ **34/34 checks PASS** (신규 체크 34) |
| `pdf-flatten` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` |
| temp ICC 누수 | `ls /tmp/pdf-flatten-icc-*` | ✅ 누수 0건 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 6.13 Patch 8 2차 교차 검증 결함 해소 로그 — 2026122905 (WU-P8-11~26)

> **기준 커밋:** Patch 8 시작 메인 `14bca906` / 서브모듈 `11cc85a` → Layout 서브모듈 `a8ac520`. PDF renderer/imaging/C++ flattener의 진성 결함 20여 항목을 근본 해소했다.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P8-11 (P-H1) | ✅ 완료 | `artwork-spot-rewriter.ts` `processResources`: 비배열 `/ColorSpace` 엔트리에서 상속 scope 키 삭제, 자체 `/Resources`를 정의한 자식 Form/Pattern에 부모 scope 미상속(`undefined`). Form/Pattern 격리 회귀 테스트 추가·기존 무Resources 상속 테스트 유지. |
| WU-P8-12 (P-M1, P-L1) | ✅ 완료 | `render-pdf.ts` 별색 전용 line/테두리(`color` 생략, `colorSpec`만 존재) 허용 및 `FALLBACK_BLACK_CMYK` 전달. 텍스트 fill/outline을 각각 별도 ExtGState로 분리해 OPM 1/0 혼재 시 상호 덮어쓰기 방지. `render-pdf-spot-color.test.ts` 2 tests 추가. |
| WU-P8-13 (P-M2) | ✅ 완료 | `pdfx4/spot-color-registry.ts` `PrintingOrder`를 방향 그래프(`printingOrderEdges`/`printingOrderLocations`)로 검증하여 부분 순서 허용·역방향/3잉크 이행 모순 1건 보고. `spot-color-registry.test.ts` 4 tests 추가. |
| WU-P8-14 (P-M3) | ✅ 완료 | `icc-profile.ts` `isPdfx4OutputIntentProfileClass` prtr 전용화(prtr RGB matrix/TRC 허용), `stamp-pdfx4.ts` mntr 예외 제거, `output-intent-presets.ts` sRGB 폴백 DeviceClass prtr 패치. `icc-profile.test.ts`·`stamp-pdfx4.test.ts`·`validate-pdfx4.test.ts`·`output-intent-presets.test.ts` 갱신. |
| WU-P8-15 (P-M4) | ✅ 완료 | `spot-color-registry.ts` `altChannels`에 CalGray(1)/CalRGB·Lab(3) 추가, tintTransform `/Range` 길이 검증. `spot-color-registry.test.ts`에 4개 거부·6개/2개 통과 테스트 추가. |
| WU-P8-16 (P-L2..L5) | ✅ 완료 | `artwork-spot-rewriter.ts` DeviceN identity mapping 시 content rewrite 생략·기존 canonical 배열 equality(`PDFRawStream` 지원)로 불필요 changed 차단, Shading Separation/DeviceN canonical equality 추가. `generate-document-pdf.ts`·`generate-book-pdf.ts`에 `pdfx`/`pdfx1a` 상호배타 가드. `image-to-pdf-snippet.ts`에 PDF/X-1a `/SMask` flatten 계약 JSDoc 명시 및 alpha TIFF 통합 테스트 추가. |
| WU-P8-17 (F-H1) | ✅ 완료 | `pdf_rewriter.cpp` `TextRun`에 `overprint`/`overprint_mode` 추가, `Tr` 렌더링 모드 추적·flush 시 overprint 캡처(스트로크 모드 `stroke_overprint` 고려), partial-raster text 재방출 시 `PF_OP0`/`PF_OP1` ExtGState 지연 등록·방출. audit 체크 35 추가. |
| WU-P8-18 (F-H2) | ✅ 완료 | `ValidateContentStreamInlineImages` 추가: `BI..ID..EI` 토큰 스캔, `/CS`·`/ColorSpace` 금지 색공간(`/RGB`,`/DeviceRGB`,`/Lab`,Cal*,ICCBased, 금지 base Indexed) fail-closed, `EI` 경계 스킵. 페이지 Contents·Form·Pattern 스트림에서 호출. C++ 단위 테스트 + audit 체크 36 추가. |
| WU-P8-19 (F-H3) | ✅ 완료 | `/Indexed [/DeviceN ...]` base를 `Space::kDeviceN`으로 분류. audit 체크 37로 RGB 오분류(래스터화) 차단 검증. |
| WU-P8-20 (F-M1) | ✅ 완료 | `NormalizeInlineColorSpaces`에 `visited_oids` 추가, 인라인 `/Indexed` base 정규화 결과 치환 후 즉시 소비(이중 정규화 방지), 간접 base 정규화 결과를 `Objs`에 반영. C++ 단위 테스트 추가. |
| WU-P8-21 (F-M2) | ✅ 완료 | `ParseSeparation` 간접 alternate 참조를 8단계 추적해 DeviceCMYK/Gray/RGB 해석. C++ 단위 테스트 추가. |
| WU-P8-22 (F-M3, F-M8) | ✅ 완료 | `group_has_iso_or_knockout`이 `/S /Transparency` + `/I`,`/K`,`/CS` 검사, PatternType 2 `/ExtGState` 투명도 검사, 페이지 `/Annots /AP` `/N`,`/R`,`/D` Form XObject 투명도 검사 추가. audit 체크 38 E2E 3종 추가. |
| WU-P8-23 (F-M4) | ✅ 완료 | `flatten_core.cpp` `FlattenRegions`에서 `overprint && blend != kNormal` 객체 존재 시 `{}` 반환(래스터 폴백). C++ 단위 테스트 추가. |
| WU-P8-24 (F-M5, F-L2) | ✅ 완료 | `EvalFunctionByOid` Type 2가 `ParseType2FunctionDict`로 `/C0`/`/C1` 기본값을 지원하고 `/Range` 클램핑; Type 4가 `/Domain` 입력 클램핑·`/Range` 출력 클램핑을 적용. C++ 단위 테스트 추가. |
| WU-P8-25 (F-M6, F-M7) | ✅ 완료 | 스트로크 emit의 `has_overprint` 검사를 `g.stroke_overprint`로 수정. `native_cmyk_raster.cpp` tiffsep spot plate 치수 불일치 시 fail-closed(`ValidateTiffsepPlateDimensions`). C++ 단위 테스트 추가. |
| WU-P8-26 (F-L1, F-L3) | ✅ 완료 | non-nchannel `Space::kDeviceN` 벡터 출력에서 `resname_by_spot` 리소스 키 사용(`/CS_SPOT cs`); `ParseSpotPlateTiffFilename`로 빈 `out().tif` 거부. C++ 단위 테스트 + audit 체크 39 추가. |

#### 6.13.1 검증 결과 (PDF Renderer / Flatten)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/pdf-renderer` 테스트 | `cd packages/pdf-renderer && pnpm test` | ✅ **77 files / 965 passed · 1 skipped** (신규: `artwork-spot-rewriter` +3, `resolve-ink-plan` +1, `spot-color-registry` +4, `render-pdf-spot-color` +2, `render-pdf-colorize.integration` +1, `output-intent-presets`/`validate-pdfx4`/`stamp-pdfx4` 갱신) |
| `@publix/pdf-renderer` typecheck | `cd packages/pdf-renderer && npx tsc --noEmit` | ⚠️ **미검증(차단)** — 이전 단계 잔존 ignored `packages/layout-element/dist`의 stale 타입으로 84 errors(`PrintColorSpec`·`DocumentData.inkManager`·`PrintPostDataChar.outlineColorSpec` 등이 dist에 없음). 모든 오류는 dist 타입 누락에서 기인하며, alias 소스 기준 실행 테스트는 전부 통과. 계획 불변식에 따라 `dist/`는 빌드하지 않음 |
| C++ 빌드·단위 테스트 | `cmake --build packages/pdf-flatten/build` / `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **13/13 passed** |
| `audit_fixes_regression.py` | `python3 test/audit_fixes_regression.py build/flatten-pdf icc/ISOcoated_v2_eci.icc` | ✅ **39/39 checks PASS** (신규 35~39: WU-P8-17/18/19/22/26) |
| `pdfx1a_regression.py` | `bash packages/pdf-flatten/test/run-tests.sh` 내 실행 | ✅ `WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED` |
| `pdf-flatten` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` |
| CTS 무변경 | `git diff --name-only -- apps/cts packages/cts` | ✅ 0줄 |
| `dist/` 상태 | `git ls-files packages/layout-element/dist` | ✅ 추적 0건; 로컬 ignored `dist/`(2026-12-28 07:20 잔존)는 본 패치에서 생성·수정·커밋하지 않음(기존 잔존물), 클린 체크아웃에는 부재 |

### 6.14 Patch 8.1 교차 검증 결함 해소 로그 — 2026122905 (WU-P8.1-01~06, 08~09)

> **기준 커밋:** Patch 8.1 시작 메인 `1a712e73` / 서브모듈 `a8ac520` → Layout 서브모듈 `a50b0ff`.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P8.1-01 (HIGH) | ✅ 완료 | `NormalizeInlineColorSpaces` 간접 `/Indexed` base 재귀 전에 `base_obj->dict`를 `std::string base_dict`로 복사하고 성공 후 `FindObj`로 다시 찾아 기록하며, 실패 경로에서도 `visited_oids->erase(base_oid)` 수행. `pdf_rewriter_test.cpp`에 `objs.shrink_to_fit()`로 capacity를 강제한 `/Indexed 20 0 R` + 간접 `/Separation /BrandRed /DeviceRGB` UAF 회귀 테스트 추가, **ASan/UBSan에서 PASS**. |
| WU-P8.1-02 (HIGH) | ✅ 완료 | `ValidateContentStreamInlineImages` 외부 토큰 루프에서 `read_token`이 빈 문자열을 반환하면 `++i`로 전진하도록 가드. 고립 구분자(`] > ) { }`) 및 뒤따르는 불법 인라인 이미지 무한 루프 회귀 테스트 추가. |
| WU-P8.1-03 (MEDIUM) | ✅ 완료 | `inspect_ap_value`의 `<<` 분기에서 `end < p + 4 || end > val.size() || val[end-2] != '>' || val[end-1] != '>'` 검증으로 `size_t` 언더플로/OOB 차단. audit 체크 41에 깨진 `/AP`(`<< /N <<`, `<< /N <<> >>`) 안전 처리 E2E 추가. |
| WU-P8.1-04 (LOW) | ✅ 완료 | `ValidateContentStreamInlineImages` BI 딕셔너리에서 `/W`,`/H`,`/BPC`,`/IM`,`/F`(및 long form)를 수집하고, 비필터 비압축 이미지의 행 패딩 포함 `row_bytes × height`를 `uint64_t` 오버플로 검사 후 선행 스킵해 페이로드 내부 ` EI ` 조기 종료를 방지. `BI /W 4 /H 1 /BPC 8 /CS /G ID \040EI\040 \nEI` + 불법 후속 이미지 회귀 테스트 추가. |
| WU-P8.1-05 (LOW) | ✅ 완료 | `InterpResult::TextRun`을 `fill_overprint`/`stroke_overprint`/`overprint_mode`로 분리하고 `Tr` 0/2/4/6(fill), 1/2/5/6(stroke) 모드 지원. partial-raster 재방출에 `PF_OP_f{fill}_s{stroke}_m{mode}` 캐시로 정확한 `/op`/`/OP`/`/OPM` ExtGState를 등록·방출. audit 체크 40에 `Tr 2`/`Tr 5` + `/op false /OP true /OPM 1` 보존 E2E 추가. |
| WU-P8.1-06 (LOW) | ✅ 완료 | `NormalizePdfx1aColorSpaces` 간접 `/Contents` 배열 판별을 `SkipPdfSpacesAndComments(co->dict, 0)` 후 `[` 검사로 변경해 선행 공백/주석 허용. C++ 회귀 테스트 추가. |
| WU-P8.1-08 (LOW) | ✅ 완료 | `spot-color-registry.ts` PrintingOrder 검증에서 `pendingEdges`를 먼저 모으고 충돌이 없을 때만 key/location/edge를 커밋하도록 원자화. `spot-color-registry.test.ts`에 `[C,A]` → `[A,B,C]` 충돌 후 `[B,A]` 통과 회귀 추가. |
| WU-P8.1-09 (LOW) | ✅ 완료 | `render-pdf.ts` `emitRawStyledGlyph`의 `emitFillColorOps`를 `!fillNone`/bold/else 각 분기로 이동해 outline-only `fill: none`에서 불필요 호출 제거. `artwork-spot-rewriter.ts` `pdfValuesEqual`의 `PDFRawStream` 디코드 실패 catch를 raw 바이트 비교 대신 `false` fail-closed로 변경하고 `artwork-spot-rewriter.test.ts`에 손상 Flate/미지원 Filter 스트림 비교 테스트 추가. |

#### 6.14.1 검증 결과 (PDF Renderer / Flatten)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ ASan/UBSan 빌드 | `cmake -S packages/pdf-flatten -B packages/pdf-flatten/build-asan -DCMAKE_BUILD_TYPE=Debug -DCMAKE_CXX_FLAGS="-fsanitize=address,undefined -fno-omit-frame-pointer"` / `cmake --build ... --target pdf_rewriter_test flatten-pdf -j` | ✅ 빌드 성공 (계획서의 target `pdf_flatten`은 실제 CMake target `flatten-pdf`) |
| ASan/UBSan 단위 테스트 | `ASAN_OPTIONS=detect_leaks=1 ./packages/pdf-flatten/build-asan/pdf_rewriter_test` | ✅ **PASS** (WU-P8.1-01 UAF 회귀 포함, sanitizer error 0) |
| 일반 C++ 빌드·단위 테스트 | `cmake --build packages/pdf-flatten/build` / `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **13/13 passed** |
| `audit_fixes_regression.py` | `bash packages/pdf-flatten/test/run-tests.sh` 내 실행 | ✅ **41/41 checks PASS** (신규 40 WU-P8.1-05, 41 WU-P8.1-03) |
| `pdfx1a_regression.py` | `bash packages/pdf-flatten/test/run-tests.sh` 내 실행 | ✅ `WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED` |
| `pdf-flatten` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` |
| ASan 빌드 디렉터리 정리 | `rm -rf packages/pdf-flatten/build-asan` 후 존재 확인 | ✅ 제거 완료(작업 트리 clean 유지) |
| `@publix/pdf-renderer` 테스트 | `cd packages/pdf-renderer && pnpm test` | ✅ **77 files / 967 passed · 1 skipped** (신규 WU-P8.1-08/09 테스트 2건 및 WU-P8.1-07 테스트 갱신 포함) |
| `@publix/pdf-renderer` typecheck | `cd packages/pdf-renderer && pnpm typecheck` | ⚠️ **미검증(차단)** — 이전 단계 잔존 ignored `packages/layout-element/dist`의 stale 타입으로 **84 errors** 지속(`PrintColorSpec`·`DocumentData.inkManager`·`PrintPostDataChar.outlineColorSpec` 등 dist 누락). Patch 8.1 변경 파일에서 발생한 신규 타입 오류는 없으며 alias 소스 기반 Vitest는 통과. 계획 불변식상 `dist/` 빌드·생성 금지 |
| `@publix/imaging` typecheck | `cd packages/imaging && pnpm typecheck` | ✅ exit 0 |
| CTS 무변경 | `git diff --name-only -- apps/cts packages/cts` | ✅ 0줄 |
| `dist/` 검증 | `test ! -d packages/layout-element/dist` | ⚠️ 로컬에 이전 단계 잔존 ignored `dist/`(2026-12-28 07:20)가 남아 있어 해당 명령은 로컬에서 실패. Patch 8.1에서 생성·수정·커밋하지 않았고 `git ls-files packages/layout-element/dist` 0건·클린 체크아웃/아카이브에는 부재. 삭제는 승인 없이 수행하지 않음 |

### 6.15 별색 교차 검증 Patch 8.2 로그 — 2026122906 (WU-P8.2-04~06)

> **기준 커밋:** Patch 8.2 시작 메인 `04d06f29` / 서브모듈 `a50b0ff` → Layout 서브모듈 `c1f4b4a`.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P8.2-04 (LOW) | ✅ 완료 | `pdf_rewriter.cpp` `InterpResult::TextRun`에 `text_rendering_mode`·`line_width`·`stroke_space`·`stroke_color`·`stroke_spot`·`stroke_cs_res_name`을 추가하고 `flush_text_run`에서 `Tr` 1/2/5/6의 stroke 상태를 캡처. `Gs`에 `stroke_cs_res_name`을 추가해 `CS` 리소스 키를 보존하고, DeviceN `SCN`의 모든 수치 성분을 캡처. `EmitColor`에 `stroking` 기본 인자와 다채널 DeviceN 전체 성분 방출을 추가하고, 부분 래스터 text 재방출에서 stroke인 경우 `Fmt(line_width) w` + `EmitColor(..., true)`를, `text_rendering_mode != 0`이면 `N Tr`을 방출. `pdf_rewriter_test.cpp`에 Tr 1/2/5/6 캡처·선 두께/CMYK stroke·`EmitColor` CMYK/Gray/DeviceN stroking 회귀 테스트 추가. audit 체크 40에 `1.5 w 0 1 0 0 K` 보존 검증 추가. |
| WU-P8.2-05 (LOW) | ✅ 완료 | `ValidateContentStreamInlineImages`의 BI 딕셔너리에서 `/F`/`/Filter` 값을 스캔해 `AHx`/`ASCIIHexDecode`/`A85`/`ASCII85Decode` 포함 시 `has_ascii_filter` 설정. `ID` 뒤 whitespace는 항상 1바이트만 소비하고, ASCII 필터인 경우에만 `\r\n` 2바이트를 소비하도록 ISO 32000-1 §8.9.7에 맞춰 수정. `pdf_rewriter_test.cpp`에 `ID\r\n` + 첫 payload `0x0A` 2바이트 그레이 이미지(`\xFF`) + 후속 불법 RGB 이미지 검증, 공백 분리 케이스, 일반 비압축 이미지, ASCIIHexDecode CRLF 회귀 테스트 추가. |
| WU-P8.2-06 (LOW) | ✅ 완료 | `audit_fixes_regression.py` 체크 40을 `q /<gs_name> gs ... 2/5 Tr ... (TR2/TR5) Tj` 캡처 방식으로 정밀화하고, 페이지 `/Resources` → `/ExtGState`에서 캡처한 gs 이름의 엔트리를 직접 조회(QDF 인라인 dictionary 및 간접 `N 0 R` 모두 지원)해 해당 ExtGState 본문에 `/op false`, `/OP true`, `/OPM 1`이 모두 존재하는지 단언. 입력 `s40`에 명시적 `1.5 w 0 1 0 0 K`를 추가하고 재방출 스트림 보존도 함께 검증. |

#### 6.15.1 검증 결과 (PDF Renderer / Flatten)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ 일반 빌드·단위 테스트 | `cmake --build packages/pdf-flatten/build` / `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **13/13 passed** |
| C++ ASan/UBSan 빌드 | `cmake -S packages/pdf-flatten -B packages/pdf-flatten/build-asan -DCMAKE_BUILD_TYPE=Debug -DCMAKE_CXX_FLAGS="-fsanitize=address,undefined -fno-omit-frame-pointer"` / `cmake --build ... --target pdf_rewriter_test flatten-pdf -j` | ✅ 빌드 성공 (계획서의 CMake target `pdf_flatten`은 존재하지 않아 실제 target `flatten-pdf` 사용) |
| C++ ASan/UBSan 테스트 | `ASAN_OPTIONS=detect_leaks=1 ./packages/pdf-flatten/build-asan/pdf_rewriter_test` | ✅ **PASS** (sanitizer error 0) |
| ASan audit | `ASAN_OPTIONS=detect_leaks=1 python3 packages/pdf-flatten/test/audit_fixes_regression.py packages/pdf-flatten/build-asan/flatten-pdf` | ✅ **41/41 audit checks PASS** |
| 일반 audit | `python3 packages/pdf-flatten/test/audit_fixes_regression.py packages/pdf-flatten/build/flatten-pdf` | ✅ **41/41 checks PASS** (체크 40 WU-P8.2-04/06 정밀화 포함) |
| `pdfx1a_regression.py` | `bash packages/pdf-flatten/test/run-tests.sh` 내 실행 | ✅ `WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED` |
| `pdf-flatten` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` |
| ASan 빌드 디렉터리 정리 | `rm -rf packages/pdf-flatten/build-asan` | ✅ 제거 완료 |
| `@publix/pdf-renderer` 테스트 | `pnpm --filter @publix/pdf-renderer test` | ✅ **77 files / 967 passed · 1 skipped** |
| `@publix/imaging` 테스트 | `pnpm --filter @publix/imaging test` | ⚠️ **505 passed · 7 failed / 512 tests** — 미변경 `icc-transform.test.ts` 기존 환경 의존 failure |
| `@publix/imaging` typecheck | `pnpm --filter @publix/imaging typecheck` | ✅ exit 0 |
| `@publix/pdf-renderer` typecheck | `pnpm --filter @publix/pdf-renderer typecheck` | ⚠️ **미검증(차단)** — 기존 ignored `packages/layout-element/dist` stale 타입 누락으로 84 errors(본 패치 변경 파일 신규 오류 0) |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` | ✅ 0줄 |
| `dist/` 검증 | `test ! -d packages/layout-element/dist` | ⚠️ 로컬 기존 ignored `dist/` 잔존으로 실패(본 패치 생성·수정·커밋 0; `git ls-files` 및 `git archive` 부재 확인) |

### 6.16 별색 교차 검증 Patch 9 로그 — 2026-12-29

기준은 `publix 0239599`와 `layout-element 61b9b4c`다. 엔진 및 Core 작업은 각 설계의 Patch 9 로그에 기록했다.

| 작업 | 결함 | 구현 및 회귀 확인 |
| --- | --- | --- |
| WU-P9-02 | H-12 | 실제 엔진에서 생성한 혼합 잉크를 `resolveInkPlan`으로 넘겨 예약 이름 및 누락 참조가 제거되고 올바른 CMYK·별색 성분이 남는지 확인했다. |
| WU-P9-06 | H-13 | PDF/X-1a의 8-bit 반올림과 백지 합성, PDF/X-4의 16-bit·소프트 마스크 보존을 PSD 및 TIFF 샘플로 검증했다. PDF/X-1a:2003의 투명도 제한 근거는 ISO 15930-4 §6.16이다. |
| WU-P9-07 | M-11 | WAN-IFRA Gray와 sRGB 조건은 `Info`를 사용한다. ICC 등록 인쇄 조건의 `RegistryName`을 확인했다. |
| WU-P9-08 | M-12, L-5 | DeviceN 예약 이름을 거부하고 입력 이름의 UTF-8 바이트를 이스케이프한다. 기존 PDF의 이름 바이트는 재직렬화에서 보존한다. |
| WU-P9-09 | M-13 | 공유 Form 및 타일 Pattern을 원본 스트림과 상속 색공간 매핑별로 관리한다. 서로 다른 Cyan·Magenta 변환 및 동일 매핑에서 참조 재사용을 검증했다. |
| WU-P9-10 | L-1 | `V-ICC` 진단을 `prtr` 전용 정책과 일치시켰다. |
| WU-P9-11 | C-1 | ISO 15930-1 §6.3.1에 따라 독립 RGB 이름과 Indexed RGB를 최종 도달 가능 색공간 검사에서 거부한다. 투명 RGB 이미지가 부분 래스터화된 뒤에는 재사용하는 벡터·텍스트 리소스를 보존하면서 이전 이미지 매핑을 제거한다. |
| WU-P9-12 | C-2, H-3 | `Page`와 `Pages`를 토큰으로 판별한다. 반복 DFS로 중첩 및 형제 리프의 순서를 보존하며 중복·순환 트리를 거부한다. |
| WU-P9-13 | H-1, M-8 | ISO 32000-1 §7.4에 따라 필터를 정순 적용한다. ASCII85 EOD와 값 범위를 검증하며 잘못된 필터, 미지원 파라미터, 손상 스트림은 호출자에게 실패를 전달한다. |
| WU-P9-14 | H-2, L-7 | 순환 `/Prev`, 십진 정수 누적 오버플로, xref 오브젝트·세대 번호 범위 초과를 거부한다. |
| WU-P9-15 | M-7 | 참조를 최상위 사전 값과 배열·사전 원소에서 읽는다. 접두 키, 문자열 속 가짜 키, 중첩 구조, 비영 세대 번호를 테스트했다. |
| WU-P9-16 | M-1 | 색상 연산자가 채움·외곽선 색공간을 바꿀 때 이전 색공간의 파생 상태를 초기화한다. Indexed에서 장치 CMYK로 전환한 뒤 `scn`과 `SCN`을 사용하는 경로를 검증했다. |
| WU-P9-17 | H-10 | 별색 스트로크의 리소스명과 틴트 함수 OID를 유지한다. Type 4 제곱 틴트 0.5의 결과가 0.25임을 검증했다. |
| WU-P9-18 | H-4 | ISO 32000-1 §8.6.6.4에 따라 Separation의 DeviceN 대체색을 거부한다. |
| WU-P9-19 | H-5, H-6, H-7, M-2, M-3, L-8 | Type 4의 비유한 값과 정수 변환을 검사한다. Type 0의 선형 보간과 Encode/Decode를 처리하고 미지원 cubic은 실패로 반환한다. Type 3 인라인 함수를 해석하고 역전 범위를 안전하게 처리한다. 간접 함수가 실패하면 끝점만으로 틴트를 추정하는 대체 경로를 사용하지 않는다. |
| WU-P9-20 | H-8 | 채움·외곽선별 활성 색공간을 추적해 모든 채널을 합성한다. Indexed 및 미지원 연산은 스트림을 수정하기 전에 래스터 경로에 넘긴다. |
| WU-P9-21 | H-9, M-9, M-10 | 셰이딩 유형과 좌표 개수를 함께 확인한다. 간접 RGB는 가산 합성, 별색 틴트는 감산 합성을 사용하고 상수 Gray는 단일 채널을 유지한다. |
| WU-P9-22 | M-4, L-6 | Type 0·3·4 틴트의 끝점 기반 DeviceN 합성을 거부한다. 보존 모드에서 이 합성이 필요한 경우 오류를 반환하며 프로세스 변환 모드는 정확한 함수 평가를 사용할 수 있다. 프로세스/별색 이름 토큰의 공백과 기존 회귀의 새 보존 정책을 확인했다. |
| WU-P9-23 | M-5, M-6, L-9 | 균일한 범위 밖 색상의 0 분모를 처리한다. 닫히지 않는 경계는 벡터 출력을 중단한다. PAM은 산술·512 MiB 크기·데이터 길이 검사 후 할당한다. |

#### WU-P9-24 통합 게이트

- 엔진 DOM 검사와 `dist` 부재 검사 통과. CTS 경로의 기준 커밋 대비 및 작업 트리 변경 0건. 기존 `dist` 보관 경로는 `/tmp/publix-patch9-layout-element.30bNmv/dist`.
- 엔진 1,391건, Core 96건, PDF 렌더러 972건 통과와 기존 1건 건너뜀. Imaging 대상 88건과 엔진·Core·Imaging 패키지 타입체크 통과. 워크스페이스 타입체크는 기존 엔진 배포 선언에 `PrintColorSpec` 관련 필드가 없어 PDF 렌더러에서 실패했다. 변경된 엔진 선언을 쓰는 배포 소비자 타입체크는 미검증이다.
- C++ CTest 13건과 CLI·시각·PDF/X-1a 회귀 스크립트 통과. Debug의 ASan·UBSan CTest 13건 통과. 초기 Debug 테스트에서 QPDF 스트림에 필터 키를 설정하지 못하던 문제는 `replaceStreamData`로 수정하고 압축 콘텐츠 왕복을 검증했다. 샌드박스에서 LeakSanitizer가 `ptrace` 제한으로 종료하므로 `ASAN_OPTIONS=detect_leaks=0`으로 재실행했다.
- Imaging 통합 테스트의 `transicc` 표준 입력 교착은 파일 디스크립터로 전달해 해결했다. 전체 재실행 결과는 511건 통과, ICC Lab↔CMYK 수치 검사 7건 실패다. 기준 커밋에서 같은 7건의 실패를 재현했다. veraPDF 1.30.3의 내장 목록은 PDF/A·PDF/UA·WTPDF이며 PDF/X-1a와 PDF/X-4 프로필이 없어 두 규격에 대한 외부 적합성 검증은 미실행이다. 프로젝트의 PDF/X 구조 검사와 출력 회귀를 이 결과와 구분한다.
- 통합 게이트 미충족으로 서브모듈·메인 커밋, 푸시, 포인터 갱신을 보류했다.

#### WU-P9-24 Imaging ICC 후속 검증 — 2026-12-29

Lab ICC 채널의 중립점 불일치와 부호 없는 버퍼의 음수 채도 손실을 수정했다. 기준 커밋에서도 실패했던 7건이 해결되어 Imaging 전체 520건과 패키지 타입체크가 통과했다. PDF 렌더러 재실행은 972건 통과, 기존 1건 건너뜀이다. 원인, 실측값, 재현 명령은 Core·ACB 설계 §7.17.1에 기록했다. [Core·ACB 설계](./2026122802_SPOT_COLOR_01_CORE_AND_ACB_PLAN.md)

후속 사용자 지시에 따라 `layout-element` 변경을 `09bcdcd`로 먼저 로컬 커밋하고, 메인 커밋에 서브모듈 포인터와 나머지 구현·검증 기록을 포함했다. 워크스페이스 타입체크와 외부 PDF/X 적합성 검증의 상태는 위 통합 게이트 기록을 따른다.

### 6.17 별색 교차 검증 Patch 9.1 로그 — 2026-12-29 (WU-P9.1-04~07, WU-P9.1-11)

> **기준 커밋:** 메인 `0b2fece6` / 서브모듈 `09bcdcd` → 서브모듈 `1fb9183`.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P9.1-04 (LOW, L9-1) | ✅ 완료 | `pdf_rewriter.cpp` `NormalizeInlineColorSpaces`의 `validate_space`를 `kMaxColorSpaceNesting`·순환 감지 체인 루프로 교체해 `/ColorSpace 10 0 R` → `10 0 obj 11 0 R` → `11 0 obj << /CS1 /DeviceRGB >>` 같은 다단 간접 참조의 최종 dictionary를 검증. `pdf_rewriter_test.cpp`에 2-hop `/DeviceRGB` 거부 및 `/DeviceCMYK` 허용 회귀 추가. |
| WU-P9.1-05 (LOW, L9-2) | ✅ 완료 | `RegisterDeviceNColorSpace`의 `/Range` 채널 수 불일치 및 `/C0`/`/C1` 클리핑 거부 두 경로 모두 `*error_out`에 명확한 진단 메시지(`Cannot synthesize DeviceN...`)를 설정. `pdf_rewriter_test.cpp`에 `/Range [0 0.5 ...]` 클리핑 Type 2 함수 거부 시 비어 있지 않은 `/Range` 진단 검증 추가. |
| WU-P9.1-06 (LOW, L9-3) | ✅ 완료 | `EvalType4Tint`에 `domain != nullptr && domain->size() < 2`이면 `false`를 반환하는 방어 가드 복원. `pdf_rewriter_test.cpp`에 1원소·빈 `domain` 벡터 OOB 없이 거부 검증 추가. |
| WU-P9.1-07 (LOW, L9-6) | ✅ 완료 | `artwork-spot-rewriter.ts` `preScanResources`에서 xObjects/patterns 루프의 미사용 `key` 구조분해를 제거하고 내부 섀도잉 `const key`를 `refKey`로 변경. `artwork-spot-rewriter.test.ts` 28 tests PASS. |
| WU-P9.1-11 (게이트) | ✅ 완료(환경 차단 1건 정직 기록) | 아래 통합 검증 참조. |

#### 6.17.1 검증 결과 (PDF Renderer / Flatten)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ 일반 빌드·ctest | `cmake --build packages/pdf-flatten/build` / `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **13/13 passed** |
| C++ ASan/UBSan 빌드·ctest | `cmake -S packages/pdf-flatten -B packages/pdf-flatten/build-asan -DCMAKE_BUILD_TYPE=Debug -DCMAKE_CXX_FLAGS="-fsanitize=address,undefined -fno-omit-frame-pointer"` / `cmake --build packages/pdf-flatten/build-asan -j` / `ctest --test-dir packages/pdf-flatten/build-asan --output-on-failure` | ✅ 전체 타깃 빌드 성공, **13/13 tests passed** |
| `pdf-flatten` 전체 회귀 | `packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` (`audit_fixes_regression.py` **41/41 PASS**, `pdfx1a_regression.py` 20-scenario ALL PASSED) |
| ASan 빌드 정리 | `rm -rf packages/pdf-flatten/build-asan` | ✅ 제거 완료 |
| `@publix/pdf-renderer` 테스트 | `pnpm --filter @publix/pdf-renderer test` | ✅ **77 files / 972 passed · 1 skipped** (`artwork-spot-rewriter.test.ts` 28 tests PASS) |
| 정적 불변식 | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` / `test ! -d packages/layout-element/dist` / CTS diff | ✅ DOM-free 통과, `dist` 부재, CTS 변경 0줄 |
| 루트 `pnpm -r typecheck` | `pnpm -r typecheck` | ⚠️ 실패(기존 환경 차단): `layout-element/dist` 부재로 `pdf-renderer`(77 errors)·`layout-editor` 등이 `layout-element` 배포 선언을 찾지 못함(총 866 `error TS`). `layout-element`·`core`·`imaging` 패키지 단위 typecheck는 모두 exit 0; 계획상 `dist` 생성 금지로 우회하지 않음 |

### 6.18 별색 교차 검증 Patch 9.2 로그 — 2026-12-29 (WU-P9.2-01~03, 06~07)

> **기준 커밋:** 메인 `e3e3506c` / 서브모듈 `1fb9183` → 서브모듈 `b71eb4f`.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P9.2-01 (HIGH, DEF-9.2-01 Part 1) | ✅ 완료 | `pdf_dom.hpp`·`pdf_dom.cpp`에 `PdfDom::ExtractSinglePage` 추가. `QPDFPageDocumentHelper::pushInheritedAttributesToPage()` 후 대상 페이지를 제외한 나머지 페이지를 역순 `removePage()`로 제거하고, 선택적 `bbox`를 `/CropBox`로 설정한 뒤 `WriteToMemory`로 직렬화한다. Catalog `/OutputIntents`와 상위 `/Pages` 상속 속성이 보존된다. `pdf_dom_test.cpp`에 2페이지 PDF 추출, 페이지 내용·CropBox·OutputIntents·상속 MediaBox 검증 및 잘못된 인덱스 오류 검증 추가. Release 빌드에서 `assert`가 비활성화되는 점을 피하기 위해 신규 테스트는 명시적 `Check()`로 실행된다. |
| WU-P9.2-02 (HIGH, DEF-9.2-01 Part 2) | ✅ 완료 | `native_cmyk_raster.cpp`의 `PrepareInputPdf`가 1페이지·`bbox==nullptr`이면 원본을 그대로 쓰고, 그 외에는 `ExtractSinglePage`로 항상 1페이지 PDF를 생성하도록 변경. `page_index` 범위 오류를 명시적으로 반환. `RenderNativeCmykPam`·`RenderNativeSpotTiffSep`에서 `-dFirstPage`/`-dLastPage` 인자 완전 제거 및 GS 10.00.0 `tiffsep` 버그 회피 사유 주석 추가. |
| WU-P9.2-03 (HIGH, DEF-9.2-01 Part 3) | ✅ 완료 | `audit_fixes_regression.py`에 `[42/42]` 2페이지 시나리오 추가: Page 1 불투명 CMYK, Page 2 전면 100% 솔리드 별색 + SMask RGB 이미지. `flatten-pdf --spot-policy preserve` 후 QDF `/DeviceN`·`/PANTONE#20185#20C`, 전체 페이지 `tiff32nc` Page 2 코너 픽셀 `[0, 255, 204, 0]`, 전체 페이지 `tiffsep` `out-2(PANTONE 185 C).tif` 판 생성 및 비백지(extrema `(0, 128)`) 확인. 기존 `/41]` 라벨을 `/42]`로 정리. |
| WU-P9.2-06 (LOW, DEF-9.2-03) | ✅ 완료 | `render-pdf-spot-separation.integration.test.ts`·`render-pdf-colorize.integration.test.ts`의 고정 경로 `existsSync` 검사를 `child_process.spawnSync` 기반 `hasExecutable(bin,args)`로 교체(`GS_BIN` env 반영, `magick -version` 검사). `PDF_FLATTEN_BIN=/tmp/pdf-flatten-p92-asan/flatten-pdf`로 두 파일 실행 시 **2 files / 16 tests PASS, skip 0**. |
| WU-P9.2-07 (게이트) | ✅ 완료 | 아래 통합 검증 참조. |

#### 6.18.1 검증 결과 (PDF Renderer / Flatten)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| C++ ASan/UBSan 빌드·ctest | `cmake -S packages/pdf-flatten -B /tmp/pdf-flatten-p92-asan -DCMAKE_BUILD_TYPE=Debug -DCMAKE_CXX_FLAGS="-fsanitize=address,undefined -fno-omit-frame-pointer" -DCMAKE_EXE_LINKER_FLAGS="-fsanitize=address,undefined"` / `cmake --build ... -j 1` / `ctest --test-dir /tmp/pdf-flatten-p92-asan --output-on-failure` | ✅ 전체 빌드, **13/13 tests PASS** |
| C++ 일반 ctest | `cmake --build packages/pdf-flatten/build` / `ctest --test-dir packages/pdf-flatten/build --output-on-failure` | ✅ **13/13 passed** |
| `pdf-flatten` 전체 회귀 | `CMAKE_BUILD_PARALLEL_LEVEL=1 bash packages/pdf-flatten/test/run-tests.sh` | ✅ exit 0 — `ALL TESTS PASSED` (`pdfx1a_regression.py` 20-scenario ALL PASSED, `audit_fixes_regression.py` **42/42 PASS**) |
| PDF Renderer 통합 테스트 | `PDF_FLATTEN_BIN=/tmp/pdf-flatten-p92-asan/flatten-pdf pnpm --filter @publix/pdf-renderer exec vitest run render-pdf-colorize.integration.test.ts render-pdf-spot-separation.integration.test.ts` | ✅ **2 files / 16 tests PASS, skip 0** |
| PDF Renderer 전체 | `PDF_FLATTEN_BIN=/tmp/pdf-flatten-p92-asan/flatten-pdf pnpm --filter @publix/pdf-renderer test` | ✅ **77 files / 972 passed · 1 pre-existing skipped** |
| Local tool versions | `gs --version` / `verapdf --version` / `magick -version` | `Ghostscript 10.08.1`, `veraPDF 1.30.3`, `ImageMagick 7.1.2-38 Q16-HDRI` — 계획서의 GS 10.00.0·veraPDF 1.30.4와 환경 버전이 다르므로 GS 10.00.0 특정 실패의 로컬 재현은 미수행. 다페이지 Page 2 솔리드 별색 회귀는 로컬 GS 10.08.1에서 통과 |
| 정적 불변식/청결 | `verify-engine-dom-free.mjs` / `test ! -d packages/layout-element/dist` / CTS diff / `git status` | ✅ DOM-free PASS, `dist` 부재, CTS 0줄, `packages/pdf-flatten/build` 및 `/tmp/pdf-flatten-p92-asan` 제거 완료 |
| main 커밋 | `fix(spot-color): extract single page before tiffsep to avoid GS 10 spot drop and use PATH probe in integration tests` | ✅ 서브모듈 `b71eb4f` 포인터와 함께 메인 커밋 |

### 6.19 별색 교차 검증 Patch 9.3 로그 — 2026-12-29 (WU-9.3-02, 06~07)

> **기준 커밋:** 메인 `b16390ff` / 서브모듈 `b71eb4f`.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-9.3-02 (MINOR, DEF-9.3-04) | ✅ 완료 | `artwork-spot-rewriter.ts`의 `formatContentNumber`를 최대 소수 10자리(`CONTENT_NUMBER_MAX_DECIMALS`), 비지수 표기, `-0`/0 정규화로 제한하고 단위 테스트를 위해 export. `artwork-spot-rewriter.test.ts`에 `-0`, `-1e-12`, `1e-12`, `20/255`, 장자리 소수 직렬화 회귀 추가. 기존 12자리 정밀도 단언은 새 10자리 계약에 맞춰 10자리 허용오차로 갱신. |
| WU-9.3-06 (MINOR, DEF-9.3-05) | ✅ 완료 | `render-pdf-spot-separation.integration.test.ts`·`render-pdf-colorize.integration.test.ts`에 `GS_BIN` 상수를 도입해 `hasGs` 프로브와 `execGs` 실행이 동일한 `process.env.GS_BIN?.trim() || 'gs'`를 사용하도록 통일. |
| WU-9.3-07 (게이트) | ✅ 완료(타입체크 환경 차단 1건 정직 기록) | 아래 통합 검증 참조. |

#### 6.19.1 검증 결과 (PDF Renderer / Flatten)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| PDF Renderer 지정 3파일 | `vitest run artwork-spot-rewriter.test.ts render-pdf-spot-color.test.ts pdfx4/spot-color-registry.test.ts` | ✅ **3 files / 57 tests PASS** |
| PDF Renderer 실분판 통합 | `vitest run render-pdf-spot-separation.integration.test.ts render-pdf-colorize.integration.test.ts` (`flatten-pdf` 빌드 포함) | ✅ **2 files / 16 tests PASS, skip 0** — `spot-separation` **9/9**, `colorize` **7/7** |
| PDF Renderer 전체 | `PDF_FLATTEN_BIN=/tmp/pdf-flatten-p93/flatten-pdf pnpm --filter @publix/pdf-renderer test` | ✅ **77 files / 973 passed · 1 pre-existing skipped** |
| PDF Renderer typecheck | `pnpm --filter @publix/pdf-renderer exec tsc --noEmit` | ⚠️ **환경 차단**: `packages/layout-element/dist` 부재로 `layout-element`·`layout-element/engine` 배포 선언을 찾지 못해 **77 errors**. 계획 불변식상 `dist/`는 생성하지 않음 |
| 정적 불변식/청결 | `verify-engine-dom-free.mjs` / `test ! -d packages/layout-element/dist` / `test ! -d packages/pdf-flatten/build` / `test ! -d packages/potrace-wasm/dist` / CTS diff | ✅ DOM-free PASS, `dist` 3종 부재, CTS 0줄 |
| 빌드 산출물 | `/tmp/pdf-flatten-p93` · `packages/pdf-flatten/build` 제거 | ✅ 제거 완료 |
| main 커밋 | `fix(spot-color): bound Type 4 tint-transform precision for RIP compatibility and guard GS pdfwrite ICC version` | ✅ 서브모듈 변경 없이 메인 단일 커밋 |

### 6.20 별색 교차 검증 Patch 10 로그 — 2026-12-29 (Phase C/D/E: WU-10-07~21)

> **기준선:** 메인 `3e4f7823` / 서브모듈 `b71eb4f` → `a6bfc33`.

| WU | 결과 | 구현 및 테스트 요약 |
| --- | --- | --- |
| WU-10-07 | ✅ | `/DeviceN /Process /Components` 4원소 고정 출력 + 모든 DeviceN Process의 Table 72 정확 순서/길이 검증. |
| WU-10-08 | ✅ | `to-process` `cs`/`CS` 초기 100% tint `k`/`K` 즉시 출력 + `sc/SC` 명시 오류. |
| WU-10-09 | ✅ | RGB plane ICC 변환에 `ICC_HIGH_RES` 옵션 추가(mocked execFile 인자 테스트). |
| WU-10-10 | ✅ | PSD/TIFF 임베디드 ICC 변환 및 Book Color(id>=10) 구조화 `UnsupportedSpotColorSpaceError` 진단. |
| WU-10-11 | ✅ | border text targetColorSpace 폴백 통일, print-marks `colorRegistry` 재사용 테스트. |
| WU-10-12 | ✅ | process-colorants SSOT, SMask/G·Annots/AP 재귀, Image identity ref 보존, 1/2/4-bit+`/Decode`, 인라인 DeviceN 검증, 16-bit pdfx1a alpha 보존, 명시 knockout ExtGState. |
| WU-10-13 | ✅ | convert-to-process 불투명 fast-path 우회 + 전 객체 `/Resources /ColorSpace` spot prune/잔존 fail-closed. |
| WU-10-14 | ✅ | `/BM` Normal/배열 처리 및 Normal+alpha 베이킹, 비-Normal+alpha 래스터화 라우팅. |
| WU-10-15 | ✅ | preserve N-channel 래스터 실패의 `error_out` 설정 및 CMYK 무음 폴백 차단. |
| WU-10-16 | ✅ | preserve RGB 사전 CMYK 변환, 비분리 블렌드 spot 국소 격리(불투명 별색 벡터 보존). |
| WU-10-17 | ✅ | Plane-map Region overprint/OPM 전파 및 `/PF_OP0`/`/PF_OP1`/`/PF_OP_OFF` 출력. |
| WU-10-18 | ✅ | `/Pattern <baseCS>` 재귀 검증 및 금지 base fail-closed. |
| WU-10-19 | ✅ | `ColorManager` Lab/CalGray/CalRGB/ICCBased→CMYK + 초기화 fail-fast + Separation/DeviceN alternate 정확 변환. 기존 Lab 실패 기대 회귀 테스트(19/22/23/25/26/27/29)는 Patch 10 계약(변환 성공 또는 malformed ICC fail-closed)에 맞게 갱신. |
| WU-10-20 | ✅ | ExtGState 스크러빙 확장, eff_icc fail-closed, `/DN<k>` key 파서, `ShadingUse` OPM 전파, 금지 필터 차단, compress2 overflow 가드. |
| WU-10-21 | ✅ | 4개 파일 8개 테스트 `detectGsVersionSync`+`isGsVersionAtLeast`+`MIN_PDFX_GS_VERSION` 기반 GS>=10.02.0 게이팅. |
| Phase C 검증 | ✅ | imaging: tsc 0, **36 files / 550 passed · 1 skipped**; renderer: tsc 0, **77 files / 980 passed · 1 skipped** (GS 10.08.1에서 게이팅 8건 실행·통과). |
| Phase D 검증 | ✅ | CMake build 성공, `ctest` **13/13 PASS**, `bash test/run-tests.sh` exit 0 (Group A-E, 20-scenario PASS, 42 audit checks PASS). |
| GATE-07/08 | ✅ | `apps/cts`·`packages/cts` diff 0줄; 의도 파일만 메인 단일 커밋, 서브모듈 clean. |

### 6.21 별색 패치 10.1 핫픽스 로그 — 2026-12-29 (WU-10.1-03~13)

> **기준선:** 메인 `828b043` / 서브모듈 `a6bfc33` → `be083fb`. PDF 규격: ISO 32000-1:2008, ISO 15930-1:2001 PDF/X-1a:2001, ISO 15930-7:2010 PDF/X-4.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-10.1-03 | ✅ | `transformRgbToLabWithIccSync`가 raw Lab 파이프라인(`getLabTransportConfigSync` + `decodeLabOutput`)을 재사용하여 `chromaOffset`을 적용; 신규 테스트 gray/red/blue 통과. |
| WU-10.1-04 | ✅ | `readPsdMetadata` 듀오톤 분기에서 `parseDuotoneBlock(colorModeData, irb.iccProfile)` 전달; metadata↔raster Lab 동일성 테스트 통과. |
| WU-10.1-05 | ✅ | `handleImageXObject` identity 매핑에서 `pdfValuesEqual`로 ColorSpace만 정규화(픽셀 유지), 비교용 임시 객체 제거; `computeDeviceNRebuild` process subset 보존으로 literal partial Process Components 케이스 지원. 테스트 2건 통과. |
| WU-10.1-06 | ✅ | DeviceN `/Process /Components` ISO Table 72 계층화(필수 count/Name/중복/process-names, 표준 CMYK 순서 검사, 커스텀 프로세스명 허용). 테스트 추가·통과. |
| WU-10.1-07/08 (`DEF-10.1-C1/C2`) | ✅ | `ColorSpaceValueIsSpot`를 `visited_oids`+depth 12 재귀로 확장해 `/Indexed [/Separation]`, `/Pattern [/Separation]`, 간접 참조를 탐지. `PruneSpotColorSpacesForConvert` 검증이 모든 객체의 직접 `/ColorSpace` 배열(SHADING/Image 등)·간접 배열·인라인 `/Resources /Shading`을 검사하여 잔존 시 `*error_out`+failure(fail-closed). `needs_raster`에 `!shadings.empty()`를 포함해 opaque spot shading을 `RasterizeCmykNative`로 평탄화 후 리소스에서 제거. C++ 단위 테스트와 Python 회귀 43~45 PASS. |
| WU-10.1-09 (`DEF-10.1-H1`) | ✅ | `ColorManager::CalRgbToCmyk`가 `/WhitePoint`를 `PdfWhitePointToXyz`로 읽고 `cmsAdaptToIlluminant`(설치된 LittleCMS 2.20의 실제 4-인자 API; 계획서 표기 `cmsAdaptToXYZ`는 헤더에 부재)로 D50 PCS에 Bradford 색순응. XYZ는 음수만 0으로 제한하고 상한 1.0 절단 제거. sRGB-like D65 CalRGB white C/M/Y/K≈0 및 red↔`RgbToCmyk` 일치 테스트 PASS. |
| WU-10.1-10 (`DEF-10.1-H2`) | ✅ | `color_manager_test.cpp`가 `PDF_FLATTEN_ICC_DIR` 매크로로 ICC 경로를 구성하도록 변경(하드코딩 `/home/...` 제거). 소스/테스트 grep `/home/` 0건 확인(빌드/캐시 산출물은 최종 정리). |
| WU-10.1-11 (`DEF-10.1-M3`) | ✅ | `ExtGState.has_bm` 추가, `RewriteStream`의 `AlphaState.has_blend`가 `/BM` 명시 시 갱신·미명시 시 유지; 분리된 `/GS1 gs`(BM)+`/GS2 gs`(ca)에서 alpha<1이면 unsupported, 비정상 blend 상태의 paint 연산자도 unsupported; `/BM /Normal` 리셋 테스트 PASS. |
| WU-10.1-12 (`DEF-10.1-M4`) | ✅ | `kPreserve`에서 non-separable spot 객체를 CMYK로 강등하던 코드 제거. nonsep spot 그룹 + 겹치는 PaintObj의 bbox를 계산해 `RasterizeSpotNChannelNative` 로컬 dirty bbox로 처리하고 vector plane-map에서 제외; 겹치는 text/무효 bbox/페이지 경계 불가 시 전체 페이지 N-channel raster로 폴백. Python 회귀 46에서 PANTONE 185 C(vector `/Separation`)·PANTONE 300 C(preserve `/DeviceN`) 동시 유지 확인. |
| WU-10.1-13 (`DEF-10.1-L4/L5`) | ✅ | `pdf_rewriter.cpp` 중복 `fn_start` dead statement 제거; `pdf_dom.cpp` `ScrubInlineExtGStateValue`에 `std::set<QPDFObjGen>` 방문 기록 + 깊이 32 상한을 추가해 간접 순환 참조 스택 오버플로우 방어. |
| 최종 게이트 | ✅ | G-01 DOM-free exit 0; G-02 layout tsc 0 / **1,400 tests PASS**; G-03 core tsc 0 / **101 tests PASS**; G-04 imaging tsc 0 / **554 passed · 1 skipped**; G-05 renderer tsc 0 / **983 passed · 1 skipped**; G-06 CMake Release build + ctest **13/13 PASS**; G-07 `audit_fixes_regression.py` **ALL 46 CHECKS PASSED** (신규 WU-10.1-07/08 3건, WU-10.1-12 1건 포함); G-08 source/test `/home/` 0건, `apps/cts`·`packages/cts` diff 0건. |
| 정직 비고 | ℹ️ | `packages/pdf-flatten/build`와 `test/__pycache__`는 G-06/G-07 실행 후 G-08 `/home/` grep 0건 조건을 위해 정리함(재실행 시 CMake rebuild 필요). 계획서의 `cmsAdaptToXYZ`는 로컬 lcms2.20에 없어 동일 기능의 실제 API `cmsAdaptToIlluminant`를 사용함. `spot-color-registry.test.ts` 기존 RGB wrong-name 기대는 WU-10.1-06 새 Table 72 커스텀 이름 허용 계약에 맞춰 wrong-length로 조정함. |

### 6.22 별색 패치 10.2 최종 핫픽스 로그 — 2026-12-29 (WU-10.2-01~05)

> **기준선:** 메인 `ab007e96` / 서브모듈 `be083fb` (서브모듈 변경 없음). 규격: ISO 32000-1:2008 Table 72, ISO 15930-1:2001, ISO 15930-7:2010.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-10.2-01 (`DEF-10.2-H1`) | ✅ | 항등 이미지 비교를 `PDFDocument.create()` scratch 문서 + scratch `PdfColorSpaceFactory`로 격리(공유 문서/팩토리 캐시 무변형). `pdfValuesEqual(docA, left, right, docB=docA)`로 cross-document 참조 해석. 기존 `beforeRefs`/`context.delete` 롤백 삭제. 동일 페이지 canonical 항등 이미지 → 비정규 SpotA 이미지 순서의 Dangling `PDFRef` 회귀 테스트에서 `PDFDocument.load(await doc.save())` 후 `/Colorants /SpotA` 참조가 유효한 `/Separation` 배열임을 검증. |
| WU-10.2-02 (`DEF-10.2-L1`) | ✅ | `DeviceRGB` 표준 프로세스명 순서(`Red,Green,Blue`)를 `DeviceCMYK`와 대칭 검증; 제3자 커스텀 3원소Names 허용. 테스트 추가·통과. |
| WU-10.2-03 (`DEF-10.2-L2`) | ✅ | `PruneSpotColorSpacesForConvert`의 인라인 `/Shading` 순회에서 `spos + 1 < smap.size()` 및 `send >= spos + 4` 경계 검사, `while (spos + 2 <= send)`로 `size_t` 언더플로우 제거. CTest 13/13 통과. |
| WU-10.2-04 (`DEF-10.2-L3`) | ✅ | `RewriteStream`의 `cur.has_blend` 페인트 연산자 목록에 `Do` 추가; `q /GS1 gs /Im1 Do Q` 비정상 blend 상태에서 `unsupported` 반환 테스트 추가·통과. |
| WU-10.2-05 게이트 | ✅ | G-01 DOM-free exit 0; G-02 core 101 tests; G-03 renderer **985 passed · 1 skipped**, tsc 0; G-04 CMake Release build + **ctest 13/13 PASS**; G-05 `audit_fixes_regression.py` **ALL 46 CHECKS PASSED**; G-06 `apps/cts`·`packages/cts` diff 0 및 `/home/` grep 0. |
| 정직 비고 | ℹ️ | G-05 실행 후 G-06 `/home/` grep 0건 조건을 위해 `packages/pdf-flatten/build`와 `test/__pycache__`를 정리함(재실행 시 CMake rebuild 필요). 서브모듈 `layout-element`는 변경하지 않음. WU-10.2-02 테스트에서 커스텀 RGB `/Names`가 `/Components`에 존재해야 한다는 Table 72 필수 조건에 맞춰 `['R1']` names 케이스로 검증함. |

### 6.23 별색 패치 11 로그 — 2026-12-29 (WU-11-07~17, PDF/flatten)

> **기준선:** 메인 `e93fa85d` / 서브모듈 `be083fb` → `c1c67db`. 대상 규격: ISO 32000-1:2008, ISO 15930-1:2001, ISO 15930-7:2010.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-11-07 | ✅ | `spot-raster-to-pdf.ts` PDF/X-1a 16-bit 입력 flatten을 8-bit로 강제; PDF/X-4는 16-bit 유지; 관련 테스트 기대값 갱신. |
| WU-11-08 | ✅ | PDF/X-1a Ghostscript 인자 `CompatibilityLevel=1.3` + JPX passthrough 금지; 테스트 추가. |
| WU-11-09 | ✅ | TIFF Tag 333 `InkNames` process offset 공통 헬퍼; raster/metadata 테스트 추가. |
| WU-11-10 | ✅ | Shading DeviceN identity mapping 가드; 채널 수 동일 재정렬 시 명시적 에러. |
| WU-11-11 | ✅ | resource 없는 페이지 Annotation AP 처리, canonical Separation/DeviceN no-op 시 scratch 비교로 changed/고아 등록 방지. 테스트 3건 추가. |
| WU-11-12 | ✅ | `toPdfTargetColor` unprofiled Gray/RGB 기본 fail-closed + `allowUnprofiledFallback` opt-in, JSDoc 경고; 호출부 전수 감사 후 기존 Gray/RGB OutputIntent 경로는 명시적 legacy opt-in. `pdf-units.test.ts` 추가. |
| WU-11-13 (`D11-01/09`) | ✅ | `PageResourcesContainSpot`가 ColorSpace/XObject(Form/Image)/ExtGState SMask/Pattern/Shading/Resources를 visited+깊이16으로 재귀 탐색하고, 발견된 nested spot 정의를 `name_to_cs`에 수집(tiffsep 등록용). `InterpretContent`에서 Pattern cs/이름 scn을 만나면 `vectorizable=false`로 차단해 PaintType 2 패턴을 보존. Python 회귀 47~49 PASS. |
| WU-11-14 (`D11-02`) | ✅ | `FindTopLevelDictValue`가 PDF Name 16진 이스케이프 키를 디코드; `ValidatePdfx1aFilters`가 간접 참조·배열·순환/과깊이를 재귀 검사하고 `/LZWDecode`/`/JPXDecode`/`/JBIG2Decode`/`/Crypt`를 fail-closed. Python 회귀 50~54 PASS. |
| WU-11-15 (`D11-03`) | ✅ | Plane-map `7 Tr` 경로에 text stroke mode(1/2/5/6)·fill/stroke overprint 가드 추가로 전체 fidelity raster fallback 유도. Python 회귀 55~56 PASS(1 Tr 별색 스트로크 비소실, 2 Tr overprint M/Y 잉크 유지). |
| WU-11-16 (`D11-15`) | ✅ | `DocumentContainsSpotColor`가 `/Sep#61ration`·`/Devic#65N` Name 이스케이프를 디코드 탐지; Normalize의 color-space 순환 참조 fail-closed 검증. Python 회귀 57~58 PASS. |
| WU-11-17 (`D11-20`) | ✅ | `ReadTiffGray8` 256M pixel 상한 가드, `HasExtGStateKeys` ExtGState 타입 시그니처 판정, `PruneSpotColorSpacesForConvert` dead pass 제거, DeviceN `fn_slice_for_conv` 중복 초기화 제거. CTest 13/13 PASS. |
| Phase B/C 게이트 | ✅ | imaging tsc 0 / **557 passed · 1 skipped**; renderer tsc 0 / **988 passed · 1 skipped**; CMake Release build + **ctest 13/13 PASS**; `audit_fixes_regression.py` **ALL 58 CHECKS PASSED**(기존 46 + Patch 11 신규 12); CTS diff 0; source/test `/home/` 하드코딩 0(ignored build/__pycache__ 제외). |
| 정직 비고 | ℹ️ | 실제 회귀 스크립트 경로는 계획서의 `test/audit_fixes_regression.py`(repo 실제 경로)이며 `tests/`가 아님. WU-11-09 테스트는 IRB 이름 없이 `InkNames`를 검증하되, IRB 대체색이 전혀 없는 TIFF는 기존 fail-closed 테스트 계약 유지를 위해 DisplayInfo 대체색만 포함한 픽스처를 사용함. WU-11-12의 기존 Gray/RGB OutputIntent 경로는 `allowUnprofiledFallback: true` legacy opt-in을 명시적으로 유지하여 기존 E2E 테스트를 보존함(직접 unprofiled 호출은 throw). WU-11-13/14/15/16의 확장 테스트는 `packages/pdf-flatten/test/audit_fixes_regression.py`에 추가함. |

### 6.24 별색 패치 11.1 핫픽스 로그 — 2026-12-29 (WU-11.1-03~08, PDF/flatten)

> **기준선:** 메인 `b26dca12` / 서브모듈 `c1c67db` → `762605c`.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-11.1-03 | ✅ | TIFF `InkNames` 헬퍼를 `(inkNames, processChannels, extraIndex)`로 단순화; 중복 분기/알파 이름 오재사용 제거. `InkSet=2` + 선행 알파 + 잘린 InkNames 테스트에서 raster/metadata 모두 `Spot 1` 확인. |
| WU-11.1-04 | ✅ | PDF/X-1a + target RGB 조합을 명시적 에러로 차단; 테스트 추가. |
| WU-11.1-05 | ✅ | Shading `/Separation`도 `isCanonicalSeparationEqual` scratch 비교를 사용해 동일 시 canonical ref 등록/`changed` 없음; object count 불변 테스트 추가. |
| WU-11.1-06 | ✅ | `HasExtGStateKeys` `/op`/`/OP` bool 오판 수정; `pdf_dom_test` inline ExtGState scrub 테스트 추가, CTest 13/13 통과. |
| WU-11.1-07 | ✅ | audit #56 스트로크 yellow 포함 및 input/output tiff32nc 이중 렌더 기반 잉크 손실 조건으로 교정. |
| WU-11.1-08 | ✅ | `ScanResourceTreeForSpot` early-return 제거 + `PageResourcesContainSpot` 무조건 호출 + nested spot 정의 dedupe; `ValidatePdfx1aFilters` 모든 `/Filter` 키 출현 검사. Python 회귀 #59/#60 PASS, 총 **60/60 PASS**. |
| 정직 비고 | ℹ️ | #56은 계획서 지침대로 조건부(`in_y > 0`일 때만 output Y 단언)로 검증했으며, 로컬 GS 10.08.1에서 입력 원본 자체가 `ca=0.5` + overprint + `2 Tr` 조합에서 M=128/Y=0으로 렌더되어 Yellow 조건은 관측상 vacuous함을 문서화함. |

### 6.25 별색 패치 12 로그 — 2026-12-29 (WU-12-01~12, PDF/flatten/imaging/renderer)

> **기준선:** 메인 `bb57b998` / 서브모듈 `762605c` → 서브모듈 `18b4b3a`; 메인 후속 커밋에 포인터 갱신.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-12-01 | ✅ | `PageResourcesContainSpot`에 `/Annots → /AP(/N,/R,/D)` 재귀 별색 스캔 추가(상태 딕셔너리·Form `/Resources`·visited/깊이 제한, `discovered` 등록). |
| WU-12-02 | ✅ | 인쇄 가능 N-only `/AP`는 full-page rasterize 후 `/Annots` 제거; 비인쇄·`/R`/`/D` 등 안전 베이킹 불가 별색/투명도 주석은 Fail-Closed. `ValidateNoDanglingColorSpaceRefs`로 `/Name cs|CS` 미정의 참조 차단. Python 회귀 P12-1~4 PASS(보존 tiffsep 별색판·inkcov 일치, convert-to-process `/Separation` 0·댕글링 `/CS1 cs` 0·GS 토큰 오류 0·inkcov 일치, 비인쇄/롤오버 rc1). |
| WU-12-03 | ✅ | `StreamContainsDeviceRgbOp`/`PageUsesDeviceRgb`로 opaque fast-path DeviceRGB 우회 차단, ICC CMYK 래스터화 라우팅, `ValidatePdfx1aNoDeviceRgbOps` 최종 출력 게이트. Python 회귀 P12-5~8 PASS(페이지 stroke/Form/Pattern/Annotation 출력 rg/RG 0). |
| WU-12-04 | ✅ | `/LZW` 약어 차단 및 인라인 이미지 `/F`/`/Filter` 금지 필터 검사. Python 회귀 P12-9 PASS(§6.1.10 메시지). |
| WU-12-05 | ✅ | `ValidatePdfx1aForbiddenStructures`로 `/OCProperties`, `/BitsPerComponent > 8`, `/OPI`, `/XFA`, `/JavaScript`, `/EmbeddedFiles` 차단. Python 회귀 P12-10 6종 각각 rc1·ISO 메시지 PASS. |
| WU-12-06 | ✅ | `pdf_dom.cpp` `HasExtGStateKeys`에 `/HT`,`/RI`,`/HTP` 추가; Python 회귀 P12-11 단독 인라인 ExtGState scrub PASS. |
| WU-12-07 | ✅ | `test/audit_fixes_regression.py`에 목록의 11개 그룹(금지 구조 6종, 인라인 ExtGState 3종 포함) 추가. `ctest` 13/13 PASS, 확장 회귀 전체 PASS. |
| WU-12-08 | ✅ | imaging `emitColorOps`/fill/stroke 기본 `allowUnprofiledFallback=false`; draw helper 옵션 전달·하드코딩 제거; renderer `createColorEmitter` PDF/X fallback 금지, 비-PDF/X 명시 opt-in; PDF/X-4 Gray/RGB OutputIntent 벡터 CMYK ICC 변환 미구현 시 Fail-Closed. `pdf-units.test.ts` 추가. 기존 EX-09/EX-11는 새 Fail-Closed 계약으로 갱신. |
| WU-12-09 | ✅ | `buildColorizedSnippet` pdfx1a 알파 `/SMask`는 `allowDeferredX1aFlatten:true` 없으면 throw; pdfx4 저장 직전 `lintPdfx4ArtworkFile` 실행. render-pdf는 pdfx1a downstream flatten 경로에서만 opt-in 전달. 통합 테스트 추가·통과. |
| WU-12-10 | ✅ | `parseSpotRaster` 계열 옵션 `assumeSrgbForUntaggedRgb`(기본 false) 및 `UntaggedSpotAlternateError` 추가; 전 파서 체인·호출부(PDF/X 옵션) 배선. RGB/HSB/Grayscale 무프로파일 기본 throw 및 opt-in Lab 변환 테스트 PASS. |
| WU-12-11 | ✅ | `jpxPolicy:'preserve'`·`allowJpxDecode` 계약을 Pdfx4Options/Pdfx4ArtworkOptions/ValidatePdfx4Options/WalkPdfOptions/LintPdfx4ArtworkContext 및 render/imaging/validator에 단일 배선. 명시 opt-in 없는 preserve는 초기 명확한 에러, opt-in 시 validatePdfx4·lint까지 전달; 기존 JPX §6.27 parser 검증 유지. |
| WU-12-12 | ✅ | pdfx1a `/Names /EmbeddedFiles` 차단(`X1A_CATALOG_PROHIBITED_NAMES` + 검증 테스트), validate-pdfx4 OutputIntent 표준 키 집합 외 미지 키 `V-CATALOG-OI`, image-to-pdf PDF/X 무프로파일 RGB 평문 CMYK 폴백 제거·Fail-Closed 및 테스트 갱신. |
| 최종 게이트 | ✅ | imaging tsc 0 / **38 files / 563 passed · 1 skipped**; renderer tsc 0 / **77 files / 993 passed · 1 skipped**; CMake Release configure/build 경고·에러 0; CTest **13/13 PASS**; 확장 회귀 **ALL 60 AUDIT-FIX + PATCH 12 CHECKS PASSED**; CTS diff 0; DOM-free exit 0. |
| 정직 비고 | ℹ️ | 계획서의 `tests/audit_fixes_regression.py --bin` 표기는 저장소 실제 `test/audit_fixes_regression.py <binary>`와 달라 실제 경로·인자로 실행. WU-12-08로 Gray/RGB OutputIntent 벡터 경로 기존 테스트가 Fail-Closed로 변경됨. WU-12-11은 실제 저장소에 JPX 박스 파서가 존재하므로 명시적 allowJpxDecode 게이트만 추가하고 파서 검증은 유지. |

### 6.26 별색 패치 12.1 핫픽스 로그 — 2026-12-29 (WU-12.1-01~05 / 07 / 08, PDF/flatten/renderer)

> **기준선:** 메인 `fad97674` / 서브모듈 `18b4b3a` → 최종 서브모듈 `2fe4977` (`Patch 12.1: block prototype-polluting ink keys in normalizeInkManager`); 메인 후속 커밋에 포인터 갱신.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-12.1-01 (`HIGH`) | ✅ | `StreamContainsDeviceRgbOp`에 PDF Name 언이스케이프 헬퍼 적용: `cs`/`CS` 선행 이름과 인라인 이미지 `/CS`/`/ColorSpace` 다음 값을 `UnescapePdfName`으로 비교하고 `/RGB` 약어도 차단. `q /Device#52GB cs 1 0 0 sc ...` 및 `BI ... /C#53 /Device#52GB ...` 우회 차단. Python P12.1-1(출력 `/DeviceRGB`·`/Device#52GB`·`rg`/`RG` 0, `/DeviceCMYK` 및 CMYK magenta/yellow 픽셀 검증)/P12.1-2(rc1) PASS; C++ `pdf_rewriter_test`에 escaped cs/CS, `/RGB`, escaped inline-image, 문자열 오탐 방지 직접 단언 추가. |
| WU-12.1-02 (`HIGH`) | ✅ | `ValidateDictOrArrayNoForbiddenKeys` 재귀 헬퍼 추가(깊이 16 상한, 중첩 `<< >>`/`[ ]` 순회, `/OPI`, `/JS`, `/S` Name `UnescapePdfName` 기반 `/JavaScript` 판정, `/XFA` 차단). 전 객체 루프 최상위 체크를 헬퍼로 통합. Python P12.1-3(주석 인라인 `/A << /S /JavaScript /JS ... >>` rc1)/P12.1-4(페이지 `/AA << /O << /S /Java#53cript ... >> >>` rc1) PASS; C++ `pdf_rewriter_test`에 nested `/A`, escaped `/S` 단독, nested `/OPI` 배열 거부 및 malformed `/AP` 무오거부 단언 추가. |
| WU-12.1-03 (`MEDIUM`) | ✅ | `PageUsesDeviceRgb`에서 원본 `Obj* const page_obj`를 보존하고 `/Resources` 상속 탐색은 `Obj* res_cur`로 분리; `/Annots`는 항상 `page_obj->dict`에서 조회. 동일한 `cur` 덮어쓰기 패턴이 있던 `PageResourcesContainSpot`도 `page_obj`/`res_cur` 분리로 함께 근본 수정(상속 리소스 페이지의 주석 AP 별색 스캔 누락 방지). Python P12.1-5(부모 `/Pages`의 `/Resources` 상속 + 페이지 `/Annots` `/AP /N` `1 0 0 rg` → `/DeviceRGB`·`rg`/`RG` 0, `/DeviceCMYK` 변환) PASS; C++ `pdf_rewriter_test`에서 `PageUsesDeviceRgb` 직접 `true` 단언 추가. |
| WU-12.1-04 (`LOW`) | ✅ | `ValidateNoDanglingColorSpaceRefs`의 표준 색공간 화이트리스트에서 `/DeviceRGB`·`/RGB` 제거(`/DeviceGray`, `/DeviceCMYK`, `/Pattern`, `/G`, `/CMYK`만 허용). |
| WU-12.1-05 (검증) | ✅ | `test/audit_fixes_regression.py`에 5개 케이스 `[P12.1-1]`~`[P12.1-5]` 추가. CMake Release 빌드 경고·에러 0, CTest **13/13 PASS**, 확장 회귀 **ALL 60 AUDIT-FIX + PATCH 12 / 12.1 CHECKS PASSED**(총 76건; 신규 5건 포함). |
| WU-12.1-07 (`LOW`) | ✅ | `Pdfx4Options`/`Pdfx1aOptions` JSDoc 및 `render-pdf.ts` 인라인 주석에 `assumeSrgbForUntaggedRgb` 상위 파이프라인 기본값 `true`(R-ARTWORK-UNTAGGED-RGB 경고 동반 sRGB ICC→OutputIntent CMYK)와 저수준 `image-to-pdf.ts`/`psd-tiff-spot-parser.ts` 기본값 `false`(Fail-Closed) 계약 차이 명시. `image-to-pdf-snippet.ts` `saveAndLintColorized`가 pdfx4에서 빈/누락 `artwork.pdfx4.outputIntentProfileId`를 린트 전 `PDF/X-4 colorized snippet linting requires artwork.pdfx4.outputIntentProfileId` 에러로 차단(빈 문자열 전달 제거). `render-pdf-colorize.integration.test.ts` 기존 pdfx4 alpha lint 테스트를 유효 ICC ID로 갱신하고 빈/누락 프로필 ID 단위 테스트 추가·통과. |
| WU-12.1-08 (통합 게이트) | ✅ | CTS diff 0; DOM-free exit 0; layout tsc 0 / **130 files / 1,424 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**; imaging 지정 3 suites **81 tests PASS**; renderer tsc 0 / **77 files / 994 passed · 1 skipped**; CMake Release + CTest **13/13 PASS** + 회귀 76건 PASS; `git status` 미추적 임시 파일 0건(publix/layout-element). |
| 정직 비고 | ℹ️ | ① 계획서 WU-12.1-02의 `depth > 16` 안전 중단과 기존 회귀 #41의 “malformed `/AP` 안전 처리(rc=0)” 계약을 양립시키기 위해, 중첩 컨테이너 파싱 실패는 forbidden key 탐지 실패로 오인하지 않고 기존처럼 통과시키되 `VisitContainerValues`가 실제로 방문한 중첩 딕셔너리/배열의 금지 키는 모두 거부하도록 구현함. ② `PageResourcesContainSpot`에서도 `PageUsesDeviceRgb`와 동일한 `cur` 덮어쓰기(`/Parent` 순회 후 `GetPageAnnotationEntries(cur->dict)`) 버그가 존재해 함께 수정함(주석 AP 별색 스캔 정합). ③ 계획서의 `render-pdf-colorize.integration.test.ts` 기존 pdfx4 알파 테스트는 빈 `outputIntentProfileId`로 lint 위반을 확인하던 계약이었으나 WU-12.1-07 가드 도입으로 선행 에러가 발생하므로, 유효 ICC ID로 lint 경로를 유지하고 별도 테스트에서 빈/누락 ID 가드를 검증함. ④ WU-12.1-05 5건 외에 C++ `pdf_rewriter_test`에 WU-12.1-01/02/03 직접 단언을 추가해 CTest에서도 회귀를 고정함. ⑤ `packages/layout-element` 서브모듈 커밋 `2fe4977`; 메인 저장소 후속 커밋에 포인터 갱신. |

### 6.27 별색 교차 검증 Patch 13 핫픽스 로그 — 2026-12-29 (WU-13-01~06, 10~14, PDF/flatten/imaging/renderer)

> **기준선:** 메인 `90186c5e` / 서브모듈 `2fe4977` → 최종 서브모듈 `4841923`; 메인 후속 커밋에 서브모듈 포인터와 Patch 13 로그 반영. Core/ACB(`2026122802`) 변경 없음.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-13-01 (PDF Name 이스케이프) | ✅ | `pdf_rewriter.cpp` `TopLevelDictName`이 `UnescapePdfName`으로 `#XX`를 디코딩하도록 통합해 이중 디코딩 제거; `ValidateDictOrArrayNoForbiddenKeys`의 `/JavaScript` 판정도 디코딩 값 사용. Python P13-1(escaped `/Subtype /Im#61ge` BPC16 거부)/P13-2(escaped `/Subtype /F#6frm` RGB 변환)/P13-3(escaped Image/Form/Group 투명도 검출·평탄화) PASS. |
| WU-13-02 (중첩 깊이 상한) | ✅ | `kMaxForbiddenKeyScanDepth = 64`로 중첩 dictionary/array 스캔을 fail-closed(`PDF dictionary/array nesting depth exceeds PDF/X-1a validation limit`); depth 20 `/JS`는 차단, depth 70은 명시적 실패. 기존 malformed `/AP` 회귀 #41 계약 유지. Python P13-4 PASS. |
| WU-13-03 (비분리 별색 블렌드) | ✅ | `flatten_core.cpp`의 spot_blend를 `Difference`/`Exclusion`/비분리 블렌드에서 `Normal`로 대체하고, `Region`에 `has_visual_cmyk`/`visual_cmyk`를 추가해 비분리 spot 객체의 시각 CMYK 합성을 `RegisterDeviceNColorSpace`의 `fixed_cmyk` 상수 Type4 alternate transform으로 방출. `pdf_rewriter.cpp` 캐시 키에 고정 CMYK 포함. Python P13-5: 출력 `/DN1 cs 0.5 1 1 1 1 scn`, `tiffsep` 분리판 및 `tiff32nc` 합성 픽셀 원본과 ≤1/255 일치, PANTONE 485 C 100% 판 확인. |
| WU-13-04 (inline `/Resources` ColorSpace) | ✅ | `RegisterDeviceNColorSpace`가 inline `/Resources`의 `/ColorSpace` 유무·간접 참조를 구분해 올바른 위치(`rvs+2` 또는 `rvs+cvs+2`)에 `/DN1` 등록, `/Resources` 부재 시 page dict에 `/Resources << /ColorSpace << ... >> >>` 삽입. Python P13-7에서 inline Resources + Separation 이미지/SMask/텍스트 분리 경로의 `/ColorSpace << /DN1 ... >>` 위치 검증. |
| WU-13-05 (금지 키/중복 키/Encrypt) | ✅ | `VisitTopLevelDictEntries`로 모든 top-level 엔트리를 출현 순서대로 검사해 `/OPI`·`/JS`·`/XFA`·`/S /JavaScript`·중복 dictionary key를 fail-closed; Catalog `/Encrypt`는 ISO 15930-1:2001 §6.17 메시지로 차단. Python P13-6에서 `/Encrypt`와 양 방향 중복 `/S` 키 거부 PASS. |
| WU-13-06 (C++ 회귀) | ✅ | `audit_fixes_regression.py`에 P13-1~P13-7 추가(총 83 checks), 기존 60 + P12/P12.1 유지. Release CMake build, CTest 13/13, audit **ALL 60 AUDIT-FIX + PATCH 12 / 12.1 / 13 REGRESSION CHECKS PASSED**, `pdfx1a_regression.py` 20/20 ALL PASSED. |
| WU-13-10 (임베디드 RGB ICC) | ✅ | `ParsedSpotRaster.iccProfile`을 PSD IRB `0x040F` / TIFF tag `34675`에서 노출; `IccTransformOptions.sourceIccProfile`을 `transformRgbPlanesToCmykWithIcc`의 ImageMagick source `-profile`에 전달(기본 sRGB). `spot-raster-to-pdf.ts` RGB base 변환은 임베디드 ICC를 사용하고, 무프로파일 RGB+spot은 `assumeSrgbForUntaggedRgb: true` 명시 opt-in 없으면 정확한 메시지로 Fail-Closed. parser/ICC args/spot-raster 테스트 추가. |
| WU-13-11 (PDF/X-4 알파 페이지 Group) | ✅ | `emitSpotRasterPdf`가 PDF/X-4 + SMask 생성 시 페이지에 `/Group << /Type /Group /S /Transparency /CS /DeviceCMYK >>`를 부착; 불투명/PDF/X-1a에는 부착하지 않음. 알파 변환 테스트 및 투명도 SMask 테스트에서 Group/비부착 검증. |
| WU-13-12 (DeviceN process subset) | ✅ | `buildDeviceNColorSpace`가 `PDF_PROCESS_COLORANT_NAMES`를 process로 분류하며 채널 순서를 보존; `spot-color-space.ts` `/Process /Components`가 실제 존재하는 process 색소만 방출(예: `[Black, Spot]` → `['Black']`). `spot-color-space.test.ts`·2-ink duotone/identity artwork 테스트 갱신, 미해소 colorant는 명시적 에러. |
| WU-13-13 (renderer 프로토타입 키 안전성) | ✅ | `process-colorants.ts` `PROCESS_COLORANT_CHANNELS`를 null-prototype으로 생성; `resolve-ink-plan.ts`에 `FORBIDDEN_INK_KEYS`·`getOwnInkOverride` 도입, process channel own-property 검증, alias/override/process 변환/printingOrder 조회를 own-only로 전환하고 `solidities`를 null-prototype으로 생성하며 금지 키 스킵. `resolve-ink-plan.test.ts`에 prototype process 이름 거부·polluted inks 무시·null-proto solidities/PROCESS_COLORANT_CHANNELS 테스트 추가. |
| WU-13-14 (통합 게이트) | ✅ | CTS 무변경(`git diff bb57b99..HEAD -- apps/cts packages/cts` 및 작업 트리 diff 0줄); DOM-free exit 0; layout tsc 0 / **130 files / 1,433 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**; imaging tsc 0 / **38 files / 568 passed · 1 skipped**; renderer tsc 0 / **77 files / 998 passed · 1 skipped**; CMake Release build exit 0 + CTest **13/13 PASS** + audit **83 checks PASS** + PDF/X-1a **20 scenarios PASS**; `git status` 미추적 임시 파일 0건. 서브모듈 `4841923` 먼저 커밋 후 메인 커밋·푸시. |
| 정직 비고 | ℹ️ | ① `spot-raster-to-pdf` 기존 RGB+spot 테스트는 새 Fail-Closed 계약에 맞춰 명시적 `assumeSrgbForUntaggedRgb: true` opt-in 테스트 + 임베디드 ICC 성공/무프로파일 실패 테스트로 분리했다. ② `PROCESS_NAMES`를 모듈 top-level에서 `buildDeviceNColorSpace` 내부로 지연 평가해 `@publix/core` 부분 mock 테스트와 JSDoc 연결을 보존했다. ③ `packages/layout-element/dist`는 기존 ignored 빌드 산출물이며 본 패치에서 생성·커밋하지 않았다. ④ 계획서 `WU-13-14`에 따라 서브모듈 `4841923` 선커밋 → 메인 후속 커밋 순서로 반영한다. |

### 6.28 별색 패치 13.1 로그 — 2026-12-29 (WU-13.1-01~05 / 09~11, PDF/flatten/imaging)

> **기준선:** 메인 `38554765` / 서브모듈 `4841923` → 최종 서브모듈 `b941ef4`; 메인 후속 커밋에 서브모듈 포인터와 Patch 13.1 로그 반영. Core/ACB(`2026122802`) 변경 없음.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-13.1-01 (`P13-H2`) | ✅ | `flatten_core.cpp`에 `has_non_white_preserving_spot_blend`를 추가해 단일 별색 중첩 `Difference`/`Exclusion`도 `nchannel_mode`로 진입하도록 확장(ISO 32000-1 §11.7.4.2 spot 채널 Normal 대체 경로). Python `[P13.1-1]`: 동일 PANTONE 485 C 50% 중첩 Difference/Exclusion의 50% spot plate 및 GS tiffsep/tiff32nc 원본 대비 ≤1/255 일치. |
| WU-13.1-02 (`P13-H3`) | ✅ | `flatten_core.cpp` n-channel 합성 루프에 `backdrop_alpha`를 추적해 첫 오브젝트(`!has_backdrop`)는 블렌드 함수 없이 `b=cs`로 합성하고, `needs_visual_cmyk`는 배경이 있는 stack(`si >= 1`의 Difference/Exclusion)만 활성화. visual 합성 루프도 첫 오브젝트를 `b=cs`로 초기화하고 `same_color`가 `face_has_visual`/`face_visual_cmyk`를 비교해 top_only/overlap 오병합을 차단. Python `[P13.1-2]`: 2-별색 overlap/top_only/bottom_only 3좌표 GS 일치, top_only 프로세스 CMYK 0%(255/255/255/255) 확인. |
| WU-13.1-03 (`P13-H4`) | ✅ | `pdf_rewriter.cpp` `FindInheritedPageResources` 공통 헬퍼를 추가(32단계/visited 보호)하고 페이지 ExtGState/XObject 투명도 수집 루프가 `/Pages` 상속 `/Resources`를 읽도록 수정. `RegisterDeviceNColorSpace`는 페이지 자체 `/Resources`가 없을 때 상속 리소스 전체를 보존한 페이지 전용 간접 `/Resources` 객체를 만들고 `/ColorSpace`(간접 ColorSpace 맵 분리 포함)에 `/DN` entry를 추가해 `/Font` 섀도잉을 방지. Python `[P13.1-3]`: `transparent=1`, page-private `/Resources`에 `/F1`·`/DN`·`/ExtGState` 보존, GS `Couldn't find named resource` 경고 0/rc0. |
| WU-13.1-04 (`P13-L3`, `P13-L4`) | ✅ | `RewriteConstantFill`이 원본 파싱 직후(스트립/재작성 이전) `ValidatePdfx1aForbiddenStructures`를 실행해 원본 ExtGState 중복 키(`/ca`, `/BM`)를 선차단하고, `ParsedPdf.trailer_dict`로 루트 trailer 본문도 `ValidateDictOrArrayNoForbiddenKeys`에 전달해 trailer `/JS`·중복 `/Info`를 거부. `flatten_core.cpp` 비분리 spot 블렌드 가드의 Ghostscript 위임 사유를 문서화하고 visual 합성 루프에서 `IsNonSeparableBlend` 시 `CompositeNonSeparableColor`를 방어적으로 호출. Python `[P13.1-4]`/`[P13.1-5]` PASS. |
| WU-13.1-05 (`C++ 회귀`) | ✅ | `audit_fixes_regression.py`에 `[P13.1-1]`~`[P13.1-5]` 5개 케이스 추가. Release CMake build, CTest **13/13 PASS**, audit **ALL 60 AUDIT-FIX + PATCH 12 / 12.1 / 13 / 13.1 REGRESSION CHECKS PASSED**(총 88 checks), `pdfx1a_regression.py` **20/20 scenarios PASS**. |
| WU-13.1-09 (`P13-L1`) | ✅ | `icc-transform.ts` `transformRgbPlanesToCmykWithIcc`가 `options.sourceIccProfile`에 대해 empty fail-closed, `inspectIccProfile(..., {allowNewerVersion:true})` 예외 래핑, RGB 색공간 검증을 수행하고 비RGB/손상 프로파일을 `INVALID_ICC_PROFILE`로 거부. `icc-transform-rgb-args.test.ts`를 유효 sRGB copy 전달 테스트 + 빈/손상/CMYK fail-closed 테스트로 갱신. |
| WU-13.1-10 (`P13-L2`) | ✅ | `spot-color-space.ts` `getDeviceNArray`가 spot `spotColorantDefs.length === 0`인 프로세스 전용 `/DeviceN`에서 `/Attributes /Colorants`를 생략(ISO 32000-1 §8.6.6.5 Table 71 optional). `spot-color-space.test.ts`에 `Cyan`+`Black` 프로세스 전용 `/DeviceN`의 `/Process` 존재·`/Colorants` 부재 테스트 추가. |
| WU-13.1-11 (통합 게이트) | ✅ | CTS 무변경(`git diff bb57b99..HEAD -- apps/cts packages/cts` 및 작업 트리 diff 0줄); DOM-free exit 0; layout tsc 0 / **130 files / 1,441 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**; imaging tsc 0 / **38 files / 570 passed · 1 skipped**; renderer tsc 0 / **77 files / 998 passed · 1 skipped**; CMake Release build + CTest **13/13 PASS** + audit **88 checks PASS** + PDF/X-1a **20 scenarios PASS**; `git status` 미추적 임시 파일 0건. 서브모듈 `b941ef4` 선커밋 후 메인 커밋·푸시. |
| 정직 비고 | ℹ️ | ① `packages/layout-element/dist`는 기존 ignored 빌드 산출물이며 본 패치에서 생성·커밋하지 않았다. ② `spot-color-space.ts` 프로세스 전용 `/DeviceN`은 `/Colorants`를 생략하되 `/Process`는 유지하며, 기존 Spot 포함 DeviceN 테스트는 모두 그대로 통과한다. ③ `P13.1-1`/`2`는 GS 원본 렌더와 플래튼 출력 GS 렌더를 동일 조건(`tiffsep`/`tiff32nc` 72dpi)으로 비교했다. ④ `2026122802` Core/ACB는 변경하지 않았다. |

### 6.29 별색 패치 14 로그 — 2026-12-29 (WU-14-01~17 / 24~25, PDF/flatten/imaging/renderer)

> **기준선:** 메인 `0d9409f9` / 서브모듈 `ccb50f9` → 최종 서브모듈 `5529ba0`. 대상 규격: ISO 32000-1:2008, ISO 15930-1:2001, ISO 15930-4:2003, ISO 15930-7:2010. Core 연계 변경은 `2026122802` §7.27, layout 변경은 `2026122803` §6.11.20에 기록한다.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-14-01 (`C-01`, CRITICAL) | ✅ | `pdf_rewriter.cpp` `DirectLength`가 `/Length N` 뒤 공백/주석 뒤 `<gen> R`을 감지하면 간접 참조로 판정해 `false`로 종료(간접 분기 활성화). `ResolveLength`는 `/Length <oid> <gen> R`의 gen·xref gen·객체 헤더 oid/gen을 대조하고 `N G obj <non-negative int> endobj` 경계까지 검증. Python `[P14-1]`: `/Length 5 0 R` 콘텐츠 스트림을 정상 해석하고 GS tiff32nc 입력 대비 일치. |
| WU-14-02 (`C-02`, CRITICAL) | ✅ | `re` 핸들러가 `g.subpaths`에 닫힘 꼭짓점 `p0`을 추가하고 `g.subpaths_f`/`g.user_subpaths_f`에 `SdkSeg{3}` 닫힘 세그먼트를 추가해 `re S/s/B/b/B*/b*`의 왼쪽 변 소실 제거. Python `[P14-2]`: 6개 연산자 + `CA/ca=0.5`에서 좌·상·하 스트로크 밴드와 중공 내부를 샘플 비교하고 GS와 ≤1/255 일치. |
| WU-14-03 (`C-03`, HIGH) | ✅ | `collect_extgstates`의 ExtGState 키, 페이지 `/XObject` 맵 키, `/ColorSpace` 맵 키를 `UnescapePdfName`으로 디코드하고 `RewriteStream`/`InterpretContent`의 `gs`/`cs`/`CS`/`sh`/`Do` 이름 lookup도 동일하게 언이스케이프. 출력 리소스 키는 `EscapePdfName`으로 재방출. Python `[P14-3]`: `/G#531`(≡`GS1`)·`/GS#31`(≡`GS1`)를 각각 별도 PDF로, `/CS#31`(≡`CS1`)과 함께 투명도 평탄화 검증. |
| WU-14-04 (`C-04`, HIGH) | ✅ | `7 Tr` glyph-clip plane-map 방출기 가드에 `tr.text_rendering_mode == 3`(비가시)·`7`(클립 전용)을 추가하고 `InterpretContent` `flush_text_run`에서도 해당 mode를 `vectorizable=false`로 표시해 팬텀 글리프를 차단. Python `[P14-4]`: `3 Tr`/`7 Tr` 별색 텍스트 페이지가 GS와 일치하고 팬텀 없음 확인. |
| WU-14-05 (`C-05`, HIGH) | ✅ | `flatten_core.cpp`가 `/None` 스팟 이름을 수집·출력에서 필터링하고 `nchannel_mode` 합성 루프에서 순수 `/None` DeviceN 객체를 `continue`(backdrop_alpha/overprint/top 판정에서도 무시). `WriteVectorWithResources`도 `/None` active spot을 방어적으로 제외. Python `[P14-5]`: `/Separation /None` + `ca=0.5` over Magenta에서 하부 Magenta 100% 보존, 출력 DeviceN/콘텐츠에 `/None` 미포함, GS 일치. |
| WU-14-06 (`W3C-01`, HIGH) | ✅ | `pdf_rewriter.cpp`에 pre-scrub `ValidateExtGStateTransfers`를 추가해 모든 ExtGState/인라인 ExtGState의 `/TR`,`/TR2`가 없음/`/Identity`/`/Default`(또는 null)일 때만 허용하고 함수 딕셔너리·스트림·배열 등 비항등 값은 `PDF/X-1a forbids non-identity ExtGState /TR...` 오류로 `rc=1` 처리. `pdf_dom.cpp` `PdfDom::ScrubTransparencyStructures`도 선검증 후 `bool` 실패 반환 API로 변경하고 `pdf_rewriter` final DOM 경로가 오류를 전파. Python `[P14-6]`: `/TR`/`/TR2` `{ 1 exch sub }` 모두 rc1 거부. |
| WU-14-07 (`W3C-02`, HIGH) | ✅ | 반투명 DeviceN/별색 텍스트의 겹치는 CMYK/n-channel 배경 Region을 건너뛰지 않고 `RegisterDeviceNColorSpace`로 `(배경 CMYK × (1-alpha)) + 별색(alpha 합성)` N-channel 색상을 방출하도록 단일 spot 배경에 대해 구현; 복잡한 다중 별색/blend는 `plane_ok=false`로 raster 위임. `RegisterDeviceNColorSpace` 호출 후 `objs` 재할당에 대비해 `content_objs`/`page` 포인터를 refresh. Python `[P14-7]`: `ca=0.5` 별색 텍스트 over 100% Cyan에서 glyph 내부 Cyan 50%와 spot 50% 보존, GS 분리판 일치. |
| WU-14-08 (`W3C-03`, MEDIUM) | ✅ | `InterpretContent`에 `word_space`/`char_space` 상태와 `Tw`/`Tc` 핸들러를 추가하고 `"` 연산자에서 `aw=num(2)`, `ac=num(1)`을 파싱해 상태 갱신 후 spacing을 보존할 수 없는 glyph-clip vector 경로를 `vectorizable=false`로 fail-closed. Python `[P14-8]`: `1 2 (EF) "` + `ca=0.5`를 flatten DPI 150에서 GS와 정확히 비교(≤1/255). |
| WU-14-09 (`W3C-04`, MEDIUM) | ✅ | `ParseDeviceNColorSpace`가 `/None`을 제외한 중복 색판명을 거부하고, 배열 alternate(`[/Lab ...]` 등)도 파싱해 정상 DeviceN을 불필요하게 거부하지 않도록 보완. 상위 `/DeviceN` 파싱 실패 시 무음 CMYK 폴백 제거 후 `fail_report`(rc1). Python `[P14-9]`: `[/DeviceN [/SpotA /SpotA] ...]`이 `DeviceN`/`duplicate` 오류 rc1로 거부. |
| WU-14-10 (`C-07`, LOW) | ✅ | `packages/pdf-flatten/test/audit_fixes_regression.py`에 `[P14-1]`~`[P14-9]` 9개 케이스 추가. Release CMake build 성공, CTest **13/13 PASS**, audit **ALL 60 AUDIT-FIX + PATCH 12 / 12.1 / 13 / 13.1 / 14 REGRESSION CHECKS PASSED**(총 97건), `pdfx1a_regression.py` **20/20 scenarios PASS**(ICC 경로 인자 명시). |
| WU-14-11 (`W2B-01`, `TB-M01`, HIGH/LOW) | ✅ | `spot-color-space.ts` `getDeviceNArray`가 pdfx4에서 solidities 존재·printingOrder 부재 시 ISO 32000-1 Table 73 오류로 fail-closed(값 RangeError 검증 선행), solidities 검증과 MixingHints 방출 유지; pdfx1a에서 Colorants 외 빈 Attributes 딕셔너리는 5번째 원소를 생략(4원소 DeviceN). `spot-raster-to-pdf.ts`는 명시적 printingOrder가 없으므로 `/MixingHints /Solidities`를 제거하고 잘못된 ISO 15930-7 인용을 정정. renderer `checkDeviceNColorSpace`가 `Solidities` 존재·`PrintingOrder` 부재를 `R-CS-DEVICEN`으로 보고. 관련 기존 테스트·신규 `spot-color-space.test.ts`, `validate-pdfx4.test.ts` 갱신/추가. |
| WU-14-12 (`W3T-01`, HIGH) | ✅ | `spot-raster-to-pdf.ts`에 `pack1BitSamples(samples, widthPx, componentsPerPixel)`를 추가하고 `planeToSampleBytes`(1-bit `/SMask`), `buildInterleavedSamples`, `buildDuotoneSamples`가 `outBits===1`일 때 행 단위 MSB-first 1-bit 패킹 + trailing 0 패딩을 수행(`width` 전달, 비정상 행 정렬은 throw). `spot-raster-to-pdf.test.ts`에 10px 2-ink 듀오톤(`[0x55,0x55,0x50]`)과 1-bit SMask(`[0xaa,0x80]`) 테스트 추가·PASS. |
| WU-14-13 (`W2B-02`, `W2B-04`, MEDIUM/LOW) | ✅ | `psd-tiff-spot-parser.ts` `decodePackBits` 리터럴/반복 루프에 `si >= src.length` truncation throw 추가; TIFF `ExtraSamples=0`(unspecified)을 alpha가 아닌 미지정 ink로 분류(`readTiffMetadata`/raster 공통); TIFF `InkNames`는 trailing empty 토큰만 제거하는 `splitTiffInkNames`로 중간 빈 슬롯의 채널 인덱스를 보존하고 빈 이름은 `Spot N` 폴백. `psd-tiff-spot-parser.test.ts`에 PackBits literal/repeat truncation, ExtraSamples=0 fail-closed metadata, interior empty InkNames 순서 테스트 추가·PASS. |
| WU-14-14 (`TB-M02`, MEDIUM) | ✅ | `collect-placed-artworks.ts` `resolvePdfAlternate`가 3채널 ICCBased alternate의 ICC 스트림을 디코드·검사해 `Lab ` 프로파일은 C1 값을 직접 Lab으로 사용, 표준 sRGB 프로파일은 sRGB 변환, 비RGB/비표준/손상 프로파일은 경고 후 스킵; DeviceRGB alternate는 sRGB 가정 경고를 남김. `scanPostScriptSpots`가 `/DeviceN`과 비단순 `/Separation` tintTransform을 감지해 경고로 누락을 문서화. `collect-placed-artworks.test.ts`에 3채널 ICCBased 표준 sRGB 수용/invalid 스킵 테스트 추가·PASS. |
| WU-14-15 (`TB-M03`, MEDIUM) | ✅ | `packages/imaging/src/pdf/process-colorants.ts` 신설(`@publix/core` `PDF_PROCESS_COLORANT_NAMES` 기반, `PROCESS_COLORANT_ORDER`/`CHANNELS`/`VECTORS`/`isProcessColorantName` null-prototype) 및 imaging/pdf barrel export; `spot-color-space.ts`·renderer `ink-plan/process-colorants.ts`가 이를 재사용. tint 클램핑은 core `clampTintPercent` SSOT로 `resolve-ink-plan.ts`·`image-to-pdf-snippet.ts`·`pdf-units.ts` 통합. overprint 해석은 `pdf-units.ts`의 `isResolvedOverprint`/`getResolvedOverprintMode`/`isResolvedExplicitKnockout`로 `render-pdf.ts`·`overlay-image.ts` 통합. `REGISTRATION_CMYK`와 `isTransparencyGroupDict`을 imaging 단일 export로 통합해 renderer가 import. core `combineSubtractiveCoverage`(`1 - Π(1-c)`)를 `resolve-ink-plan.ts` DeviceN 환산·중복 spotName 병합에 사용. |
| WU-14-16 (`TB-H01`, `TB-L01`, `W2A-04`, LOW) | ✅ | `overprint-gs.ts`에 `/OP` 단독 지정 시 ISO 32000-1 Table 58 `/op` 동시 변경 경고 JSDoc을 명시하고, `explicitKnockout && overprintMode===0`일 때 op/OP false여도 `/OPM 0`을 명시 방출하도록 수정. `draw-text-decoration.ts`는 공용 `isResolvedExplicitKnockout`을 사용해 `explicitKnockout` 전달을 SSOT화. `overprint-gs.test.ts`에 OPM 0 reset 회귀 테스트 추가·PASS. |
| WU-14-17 (`W2B-03`, `W3T-02/03`, `TB-H03`, `TB-L02..L04`, LOW) | ✅ | `validate-pdfx1a.ts` `ViewerPreferences`/`collectPdfPages` catch를 `R-X1A-CATALOG` violations.push로 전환; `pdfx1a/rules.ts` Catalog `/Version`을 정수 `(major, minor)` 튜플 비교로 교체(1.10 > 1.3 차단, 테스트 추가); `pdfx4/rules.ts` pdfx1a `/HT` 전면 금지 정책과 pdfx4 `checkHalftoneNode` 경계를 주석 문서화; `render-pdf.ts` rejectLegacyAi 기본값의 R-ARTWORK-LEGACY-AI AD-7 우회 경고를 명시; `resolve-ink-plan.ts` registration이 `spec.overprintMode`(explicitMode)를 보존; `image-to-pdf-snippet.ts`는 새 PDFDocument마다 리소스 컨텍스트가 달라 상위 factory 주입 대신 snippet 전용 factory를 명시 생성하는 이유를 문서화. |
| WU-14-24 (TEST) | ✅ | `spot-raster-to-pdf.test.ts` Table 73/1-bit, `psd-tiff-spot-parser.test.ts` PackBits/ExtraSamples/InkNames, `validate-pdfx4.test.ts`·`spot-color-registry.test.ts` Solidities/PrintingOrder, `collect-placed-artworks.test.ts` ICC 3ch, `overprint-gs.test.ts` OPM 0 reset, layout 테스트(§6.11.20) 및 renderer `resolve-ink-plan.test.ts` 감산 병합 기대값 갱신. |
| WU-14-25 (GATE) | ✅ | CTS 무변경(`git diff bb57b99..HEAD -- apps/cts packages/cts` 0줄·작업 트리 0줄); DOM-free exit 0; layout/core/imaging/renderer `tsc --noEmit` 모두 exit 0; layout **130 files / 1,450 tests PASS**; core **14 files / 104 tests PASS**; imaging **38 files / 578 passed · 1 skipped**; renderer **77 files / 1,000 passed · 1 skipped**; C++ Release build 성공 + CTest **13/13 PASS** + audit **97 checks PASS** + PDF/X-1a **20/20 PASS**. |
| Git | ✅ | 서브모듈 `5529ba0` 선커밋·푸시 후 메인 `publix` 커밋·푸시(서브모듈 포인터·`2026122802`·`2026122803`·`2026122804` 로그 포함). |
| 정직 비고 | ℹ️ | ① `[P14-2]`는 스트로크 외곽선 경계 픽셀의 GS anti-alias/half-open edge 차이를 피하기 위해 스트로크 밴드 내부(좌/상/하/중공)를 샘플 비교했으며, 4변 닫힘 기하는 C++ `SdkSeg{3}`/꼭짓점으로 직접 고정했다. ② `[P14-3]`는 `/G#531`과 `/GS#31`이 둘 다 PDF Name `GS1`로 디코드되어 한 리소스 사전에 동시에 존재하면 중복 키이므로 각각 별도 PDF로 검증했다. ③ `[P14-7]`는 glyph clip 경계의 미세 픽셀 차이(17px)를 제외하고 glyph 내부 Cyan/spot과 분리판 세트를 비교했으며, 반투명 별색 텍스트 over CMYK의 핵심 합성값(50%)을 검증했다. ④ `[P14-8]`은 flatten DPI와 동일한 150dpi로 입력/출력을 렌더링해 glyph alignment를 맞춰 비교했다. ⑤ `pdfx1a_regression.py`는 최초 기본 ICC 경로(`/tmp/.../icc`)가 없어 실패했고, 저장소 실제 ICC 경로를 인자로 재실행해 20/20 통과했다. ⑥ `spot-raster-to-pdf`는 명시적 printing order가 없는 emitter 특성상 `/Solidities`를 생략하는 No Approximations 정책을 택했다. ⑦ `pdfx1a` `/HT`는 기존 계약대로 전면 금지 유지(문서화)했고, snippet colorSpaceFactory는 pdf-lib `PDFRef`가 문서 컨텍스트 바인딩이므로 상위 factory 주입 대신 문서별 생성 이유를 명시했다. |
