# 2026122804 — 별색(Spot Color) 지원 Phase 3: PDF 출력 · `DeviceN` · `InkManager` · 평탄화 파이프라인

> **상태 (2026-12-28):** 계획. 구현 전. 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](https://www.google.com/search?q=.%2F2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **선행 조건:** Phase 1(`@publix/imaging` Lab/ICC 변환), Phase 2(`PrintColorSpec` 방출). **대상 패키지:** `@publix/imaging` (`packages/imaging/src/pdf/`), `@publix/pdf-renderer` (`packages/pdf-renderer`), `packages/pdf-flatten` (C++ 네이티브 — 수정·빌드 시 승인 ③), `apps/dtp/pdf-gen`. **CTS 절대 불변:** `apps/cts/pdf-gen`의 PDF 및 TIFF 파이프라인은 **CMYK 고정**이며 본 단계에서 일절 수정하지 않는다. 기존 고정 입력 산출물의 바이트 동등성을 회귀 검증한다. **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** 별색을 CMYK로 미리 뭉개서 내보내거나, Type 4 PostScript `TintTransform`을 생략하거나, `validatePdfx4`/`validatePdfx1a` 규칙을 완화하는 우회를 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

---

## 1. 배경 — 현재 상태 및 재사용 자산

* `packages/pdf-renderer/src/document-pdf/render-pdf.ts` (2,085줄): `pdf-lib` 1.17.1로 청크 단위(`chunkPages`) 렌더링 후 `mergePdfs` 결합 → PDF/X-4(`deduplicateIccStreams → stampPdfx4 → validatePdfx4`) 또는 PDF/X-1a(`flattenPdf → stampPdfx1a → validatePdfx1a`).
* `packages/pdf-renderer/src/document-pdf/pdfx4/spot-color-registry.ts`: ISO 15930-7 §6.4.3.4 기준 `/Separation`·`/DeviceN`·`/NChannel` 문서 전역 일관성 검증기 이미 완성.
* `packages/imaging/src/pdf/`: `draw-background.ts`, `draw-border.ts`, `draw-line.ts`, `draw-table-border.ts`, `draw-diagonal.ts`, `draw-text-decoration.ts`, `draw-column-rules.ts`, `opacity-gs.ts`, `pdf-units.ts`.
* `packages/pdf-flatten/src/`: `flatten_core.cpp`, `pdf_rewriter.cpp`에 `Space::kDeviceN`, `preserve_spots`, `spot_tints`, `overprint`, `/OPM == 1` 구현 존재.

---

## 2. 목표 및 완료 조건 (게이트 G3)

1. `PDF/X-4` + `spotColorPolicy: 'preserve'` 출력에서 `/Separation`, `/Separation /All`, `/DeviceN`·`/NChannel`(Type 4 `TintTransform`, `/Colorants`, `/Process`, `/MixingHints`), `/ExtGState`(`/OP`/`/op`/`/OPM 1`)가 생성되고 기존 `validatePdfx4(..., { spotColorPolicy: 'preserve' })`를 통과한다.
2. `PDF/X-1a:2001` + `spotColorPolicy: 'preserve'` 출력에서 Lab 기반 별색의 `AlternateSpace`가 OutputIntent ICC를 통해 **DeviceCMYK**로 변환되고(ISO 15930-1 §6.3.3), `flatten-pdf --scrub-transparency`를 통과한 뒤 `validatePdfx1a`를 통과한다.
3. 다중 청크 렌더링(`chunkPages`) + `mergePdfs` 후에도 동일 `spotName`의 `/Separation` 정의가 문서 전체에서 \*\*바이트 단위 동일(I5)\*\*하다.
4. `Ghostscript -sDEVICE=tiffsep` 실분판 검증에서 CMYK 4판 + 각 별색판이 독립 분리되고, Ink Aliasing 시 두 이름이 **단일 판**으로 통합된다.
5. `apps/cts/pdf-gen` 및 순수 CMYK 문서의 출력이 기존 기준선과 바이트 단위로 동일하다.

---

## 3. 세분화된 작업 단위 (Work Units)

### WU-SC03-01: `InkManager` 단일 해석 계층 (`resolve-ink-plan.ts`)

* **신규 파일**:
  * `packages/pdf-renderer/src/document-pdf/ink-plan/resolve-ink-plan.ts`
  * `packages/pdf-renderer/src/document-pdf/ink-plan/resolve-ink-plan.test.ts`
* **정확한 구현 계약**:
  * 입력: `{ pages: PrintPostData[][], inkManager?: InkManagerConfig, spotColorPolicy: 'preserve' | 'convert-to-process', pdfStandard: 'NONE' | 'PDFX4' | 'PDFX1A', outputIntentIccPath?: string }`.
  * 출력: `ResolvedInkPlan`:
    * `canonicalSeparations: Map<string, CanonicalSeparationDef>` — 문서 전체에서 공유되는 정규화된 별색 정의(동일 `spotName`은 1회만 정의; 충돌하는 정의가 감지되면 명시적 `SpotColorConflictError` throw).
    * `printingOrder: string[]` — `/MixingHints /PrintingOrder`용 문서 전역 단일 순서.
    * `solidities: Record<string, number>` — `/MixingHints /Solidities`용 문서 전역 밀도 맵.
    * `resolveSpec(spec: PrintColorSpec): ResolvedPdfColor` — 각 요소의 `PrintColorSpec`을 최종 PDF 방출 형태(`none` | `cmyk` | `registration` | `separation` | `devicen`)로 변환하는 순수 함수.
  * 해석 규칙:
    1. **Aliasing 체인 해소**: `A → B → C`를 최종 `C`로 귀결. 사이클(`A → B → A`) 발견 시 즉시 `InkAliasCycleError` throw.
    2. **Process 분해 판정**: `spotColorPolicy === 'convert-to-process'`, `inkManager.allSpotsToProcess === true`, 또는 `inkManager.inks[canonicalName]?.convertToProcess === true`이면 Process 분해.
    3. **Lab → CMYK ICC 변환**: Process 분해 대상이거나 `pdfStandard === 'PDFX1A'`일 때, `alternate.model === 'lab'`이면 `transformLabToCmykWithIcc`(WU-SC01-04)를 **일괄 배치 호출**해 정확한 CMYK 값을 확보한다. (`useStandardLabValues === false`이고 `fallbackCmyk`가 명시된 경우만 `fallbackCmyk` 사용.)
    4. **Mixed Ink 축약**:
       * Aliasing으로 같은 판 이름이 된 성분들은 `tint = Math.min(100, t1 + t2)`로 병합.
       * Process로 강제 변환된 별색 성분은 감산 혼합식으로 C/M/Y/K 성분에 흡수.
       * 남은 spot 성분이 0개면 순수 `cmyk`로 축약; spot 1개이고 Process 성분이 0개면 단일 `separation`으로 축약; 그 외 `devicen` 유지.
* **필수 테스트 (`resolve-ink-plan.test.ts`)**:
  * Aliasing 체인·사이클 거부, `allSpotsToProcess`, 개별 `convertToProcess`, `PDFX1A` Lab→CMYK 강제 변환, Mixed Ink 내 일부 별색 Process 변환 시 축약 결과 수치 검증.

### WU-SC03-02: PDF `/Separation` · `/DeviceN` · Type 2/4 `TintTransform` · `/ExtGState` 빌더 (`@publix/imaging`)

* **신규 파일**:
  * `packages/imaging/src/pdf/spot-color-space.ts`
  * `packages/imaging/src/pdf/spot-color-space.test.ts`
  * `packages/imaging/src/pdf/overprint-gs.ts`
  * `packages/imaging/src/pdf/overprint-gs.test.ts`
* **수정 파일**:
  * `packages/imaging/src/pdf/opacity-gs.ts` (`overprint-gs.ts`와 단일 `/ExtGState` 캐시 공유 — 중복 `gs` 금지)
  * `packages/imaging/src/pdf/index.ts`
* **정확한 PDF 객체 구조**:
  1. **PDF Name 인코딩 (`encodePdfSpotName`)**:
     * PDF 1.7 §7.3.5 준수: UTF-8 바이트 중 `0x21..0x7E` 외 문자 및 구분자(`#`, `(`, `)`, `<`, `>`, `[`, `]`, `{`, `}`, `/`, `%`, 공백)를 `#XX` 대문자 hex로 인코딩. `pdf-resource-walker.ts`의 디코더와 100% 대칭 검증.
  2. **단일 별색 `/Separation`**:
     * `[/Separation /<name> /DeviceCMYK << /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [c m y k] >>]`
     * 또는 Lab Alternate (PDF/X-4 전용): `[/Separation /<name> [/Lab << /WhitePoint [0.96422 1 0.82521] /Range [-128 127 -128 127] >>] << /FunctionType 2 /Domain [0 1] /N 1 /C0 [100 0 0] /C1 [L a b] >>]`
     * `[Registration]`: `[/Separation /All /DeviceCMYK << /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [1 1 1 1] >>]`
  3. **혼합 잉크 `/DeviceN` · `/NChannel`**:
     * 배열: `[/DeviceN [<names...>] /DeviceCMYK <Type4StreamRef> <AttributesDict>]`
     * `<AttributesDict>`:
       * `/Subtype /NChannel` (Process 성분 포함 시) 또는 `/DeviceN`
       * `/Colorants << /SpotA <sepRef> ... >>` (각 non-process 성분의 Separation 정의는 `registerSeparation`과 **동일한 객체/바이트** 재사용)
       * `/Process << /ColorSpace /DeviceCMYK /Components [/Cyan /Magenta /Yellow /Black] >>` (Process 성분 포함 시)
       * `/MixingHints << /PrintingOrder [...] /Solidities << ... >> >>` (**주의: `/DotGain` 절대 포함 금지**)
     * **Type 4 PostScript `TintTransform` 생성기 (`buildDeviceNTintTransformPs`)**:
       * 입력 스택: `t_0 t_1 ... t_{N-1}` (N개, 각 `0..1`).
       * 출력 스택: `c m y k` (4개, 각 `0..1`).
       * 각 출력 채널 $k \in \{0,1,2,3\}$에 대해 $1 - \prod_{i=0}^{N-1} (1 - t_i \cdot w_{i,k})$를 PostScript 스택 연산자(`index`, `mul`, `sub`, `roll`, `pop`)만으로 정확히 계산.
       * 스트림 딕셔너리: `/FunctionType 4 /Domain [0 1 ... 0 1] /Range [0 1 0 1 0 1 0 1]`.
  4. **통합 `/ExtGState` (`overprint-gs.ts`)**:
     * 키: `ca`, `CA`, `op`, `OP`, `OPM` 조합으로 페이지 내 중복 제거.
     * `fillOverprint === true` → `/op true`, `strokeOverprint === true` → `/OP true`, `overprintMode` → `/OPM 1` (또는 `0`).
     * `ca`/`CA`가 1 미만이면 동일 딕셔너리에 함께 기록.
* **필수 테스트**:
  * Type 4 PostScript 스택 머신 인터프리터(테스트 유틸)로 2\~6채널 조합의 `(0,0)`, `(1,0)`, `(0,1)`, `(0.5,0.5)`, `(1,1)` 출력값이 수학적 감산 공식과 `|Δ| < 1e-6` 이내로 일치하는지 검증.
  * `encodePdfSpotName` 한글·공백·괄호·`#` 왕복 테스트.

### WU-SC03-03: `imaging/src/pdf` 7종 헬퍼 & `render-pdf.ts` 원시 오퍼레이터 전환

* **수정 파일**:
  * `packages/imaging/src/pdf/pdf-units.ts` (`emitFillColorOps`, `emitStrokeColorOps` 단일 헬퍼 신설)
  * `packages/imaging/src/pdf/draw-background.ts`
  * `packages/imaging/src/pdf/draw-border.ts`
  * `packages/imaging/src/pdf/draw-line.ts`
  * `packages/imaging/src/pdf/draw-table-border.ts`
  * `packages/imaging/src/pdf/draw-diagonal.ts`
  * `packages/imaging/src/pdf/draw-text-decoration.ts`
  * `packages/imaging/src/pdf/draw-column-rules.ts`
  * `packages/pdf-renderer/src/document-pdf/render-pdf.ts` (`createColorEmitter`, `drawTextFrameChars`, `drawBackgroundItems`, `drawBorderTextItems`)
* **핵심 규칙**:
  * `emitFillColorOps(page, color, registry)` / `emitStrokeColorOps(page, color, registry)`:
    * `none` → 그리기 생략 신호 반환.
    * `paper` → `0 0 0 0 k` (불투명 백지 녹아웃).
    * `cmyk` → 기존 `setFillingColor(toPdfTargetColor(...))` (기존 CMYK 경로 byte-identity).
    * `separation` / `registration` → `PDFOperator.of('cs'/'CS', [PDFName.of(csKey)])` + `PDFOperator.of('scn'/'SCN', [PDFNumber.of(tint / 100)])`.
    * `devicen` → `PDFOperator.of('cs'/'CS', [PDFName.of(csKey)])` + `PDFOperator.of('scn'/'SCN', tints.map(t => PDFNumber.of(t / 100)))`.
  * 모든 `draw-*` 헬퍼에서 `overprint: true` 또는 `opacity < 1`이 있으면 `q` → `gs` → 색 오퍼레이터 → 경로 → 채움/선 → `Q` 순서로 감싼다.
  * `draw-background.ts` 등에서 `spot`/`devicen`/`overprint`일 때는 `page.drawRectangle()` 대신 원시 `re f` 오퍼레이터를 사용해 `pdf-lib`이 DeviceCMYK로 색공간을 덮어쓰는 것을 원천 차단한다.
* **필수 테스트**:
  * 7종 헬퍼 + `render-pdf.ts` 텍스트 채움/외곽선 각각에 대해 생성된 PDF 콘텐츠 스트림에 `cs`/`scn`/`CS`/`SCN`/`gs` 오퍼레이터와 `/Separation`·`/DeviceN` 리소스가 정확히 존재하는지 검증.
  * 순수 CMYK + `overprint: false` 기존 테스트 전수 통과 및 바이트 동등성 확인.

### WU-SC03-04: 인쇄 마크(`/Separation /All`) 및 DTP 출력 배선

* **수정 파일**:
  * `packages/pdf-renderer/src/document-pdf/print-marks.ts` (`useRegistrationColorSpace?: boolean` → `true` 시 `/Separation /All` + `1 SCN`)
  * `packages/pdf-renderer/src/document-pdf/generate-document-pdf.ts` (`inkManager?: InkManagerConfig` 병합 → `resolveInkPlan` 실행 → `renderPdf` 전달)
  * `packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts` (책 전체 문서에 단일 `inkPlan` 공유)
  * `apps/dtp/pdf-gen/src/document-pdf/dtp-generate-document-pdf.ts` (`OutputPreset.spotColorPolicy`, `inkManagerConfig`, `useRegistrationMarks` 전달)
* **필수 테스트**:
  * `generateDocumentPdf` 60페이지 다중 청크(`chunkPages: 10`)에서 별색+Mixed Ink+오버프린트+Registration 마크 출력 후 `validatePdfx4(..., { spotColorPolicy: 'preserve' })` 위반 0건.

### WU-SC03-05: `packages/pdf-flatten` 별색·`DeviceN`·`Overprint` 정합 검증 및 보강

* **승인 필수:** C++ 코드 수정 및 `build/flatten-pdf` 재빌드 전 승인 ③ 확보.
* **대상 파일**:
  * `packages/pdf-flatten/src/pdf_rewriter.cpp`, `src/flatten_core.cpp`
  * `packages/pdf-flatten/test/pdfx1a_regression.py`, `test/run-tests.sh`
* **상세 검증 항목**:
  * `renderPdf`가 출력한 ① 단일 별색(`/Separation` Type 2), ② 혼합 잉크(`/DeviceN`·`/NChannel` Type 4), ③ Overprint(`/OP`/`/op`/`/OPM 1`), ④ 반투명 도형 아래 별색 텍스트 중첩 페이지를 `flatten-pdf --scrub-transparency --icc <icc>`로 통과시킨 뒤:
    * 불투명 별색/DeviceN 벡터 무손상 보존 확인.
    * 투명도 평탄화 후 잔여 PDF 1.4 키(`BM`, `SMask`, `Group`, `ca`, `CA`) 0건 확인.
    * `validatePdfx1a` 0건 위반 통과 확인.
  * 결함 발견 시 `pdf-flatten` C++ 코어에서 근본 수정하고 회귀 픽스처를 추가한다.

### WU-SC03-06: Ghostscript 실분판(`tiffsep`) 종단 간 검증

* **신규 파일**:
  * `packages/pdf-renderer/src/document-pdf/render-pdf-spot-separation.integration.test.ts`
* **검증 내용**:
  * `gs -dSAFER -dBATCH -dNOPAUSE -sDEVICE=tiffsep -r72`로 생성된 PDF(PDF/X-4 및 PDF/X-1a 각각)를 실제 분판:
    1. `Cyan`, `Magenta`, `Yellow`, `Black` + `(PANTONE 185 C).tif` + `(SpotGold).tif` 생성 확인.
    2. 별색 30% Tint 영역의 별색판 픽셀 농도가 약 30%(±2%)이고, CMYK 4판은 0%(녹아웃 확인)인지 검증.
    3. Overprint 설정된 별색이 하단 CMYK 배경을 녹아웃시키지 않고 CMYK판 픽셀을 보존하는지 검증.
    4. Ink Aliasing(`SpotA → SpotB`) 설정 시 `(SpotA).tif`가 생성되지 않고 `(SpotB).tif`에 통합되는지 검증.
    5. `spotColorPolicy: 'convert-to-process'` 시 별색판이 0개 생성되고 CMYK 4판에만 분해되는지 검증.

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

1. `apps/cts/pdf-gen`의 PDF 또는 TIFF 출력 로직을 수정하지 않는다.
2. `pdf-lib`의 `drawRectangle({ color })` 경로로 별색을 그리려 시도하지 않는다(원시 오퍼레이터 필수).
3. `/DeviceN /MixingHints`에 `/DotGain`을 넣지 않는다(`spot-color-registry.ts` 위반).
4. PDF/X-1a 출력에 `Lab` `AlternateSpace`를 남기지 않는다(ISO 15930-1 §6.3.3 위반).
5. `validatePdfx4` 또는 `validatePdfx1a`의 별색 일관성/규격 규칙을 완화해 테스트를 통과시키지 않는다.