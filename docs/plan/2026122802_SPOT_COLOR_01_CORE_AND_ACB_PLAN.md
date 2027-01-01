# 2026122802 — 별색(Spot Color) 지원 Phase 1: 코어 스와치 모델 · Lab/ICC 변환 · ACB v1 파서/시리얼라이저

> **상태 (2026-12-28):** ✅ **구현 완료** — WU-SC01-01 ~ WU-SC01-06 전 항목 구현 및 G1 검증 완료(상세 작업 내역은 §7). 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](./2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **선행 조건:** Phase 0 계약 확정. **대상 패키지:** `@publix/core` (`packages/core`), `@publix/imaging` (`packages/imaging`). **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** D50/D65 색순응을 생략한 Lab 근사식, ICC 없는 간이 Lab→CMYK 수식, `.acb` 스페이서/트레일러 생략, 예외 삼키기 폴백을 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

---

## 1. 배경 — 현재 상태 및 재사용 심볼

- `packages/core/src/lib/cmyk-percent.ts`: `cmykPercentToByte(percent)`, `cmykByteToPercent(byte)` 존재. **반드시 재사용한다.**
- `packages/imaging/src/color/icc-profile.ts`: `inspectIccProfile(bytes)`, `getIccProfileId(bytes)`, `getIccColorSpaceChannelCount(space)` 존재. **반드시 재사용한다.**
- `packages/imaging/vitest.config.ts`: 커버리지 임계값 `lines/functions/branches >= 80%`.
- 저장소 내 검증용 ICC 프로파일: `apps/dtp/pdf-gen/icc/ISOcoated_v2_eci.icc`, `JapanColor2001Coated.icc`, `WAN-IFRAnewspaper26v5.icc`.

---

## 2. 목표 및 완료 조건 (게이트 G1)

1. `@publix/core`가 모든 스와치 타입, 시스템 예약 스와치 상수, 정규화·직렬화(byte-identity)·DAG 무결성 검증의 **단일 소스**가 된다.
2. `@publix/imaging`이 **CIE Lab(D50) ↔ XYZ(D50) ↔ Bradford ↔ XYZ(D65) ↔ sRGB**, **CIEDE2000(`deltaE2000`)**, **감산 잉크 화면 합성(`blendSubtractiveInksToRgb`)**, **ICC 프로파일 기반 Lab↔CMYK 배치 변환**을 제공한다.
3. `@publix/imaging`이 **Adobe Color Book (`.acb`) v1** 바이너리 파서 및 시리얼라이저(RGB/CMYK/Lab 3종, UTF-16BE, 스페이서 보존, `spfl` 트레일러)를 제공한다.
4. `packages/core`·`packages/imaging` 모두 `pnpm tsc --noEmit` 통과 및 모든 신규 테스트 파일 PASS, 커버리지 ≥ 80%.

---

## 3. 세분화된 작업 단위 (Work Units)

### WU-SC01-01: 스와치 타입 · 예약 상수 · 직렬화 정규화 (`packages/core`)

- **신규 파일**:
  - `packages/core/src/lib/color-swatch.ts`
  - `packages/core/src/lib/color-swatch.test.ts`
- **수정 파일**:
  - `packages/core/src/index.ts` (re-export)
- **정확한 구현 계약**:
  - Phase 0 §5.1\~§5.3의 타입 전체 정의(`LabColor`, `CMYKColor`, `ColorBookRef`, `InkType`, `SystemSwatchRole`, `BaseColorSwatch`, `TintColorSwatch`, `MixedInkComponent`, `MixedInkColorSwatch`, `MixedInkGroupDef`, `ColorSwatchEntry`, `CMYKColorSet`, `SpotAlternateSpec`, `PrintColorSpec`, `SpotInkOverride`, `InkManagerConfig`).
  - 상수:
    - `SYSTEM_SWATCH_NONE = '[None]'`
    - `SYSTEM_SWATCH_PAPER = '[Paper]'`
    - `SYSTEM_SWATCH_BLACK = '[Black]'`
    - `SYSTEM_SWATCH_REGISTRATION = '[Registration]'`
    - `SYSTEM_SWATCH_NAMES = new Set([SYSTEM_SWATCH_NONE, SYSTEM_SWATCH_PAPER, SYSTEM_SWATCH_BLACK, SYSTEM_SWATCH_REGISTRATION])`
    - `PDF_RESERVED_SPOT_NAMES = new Set(['All', 'None'])`
    - `PDF_PROCESS_COLORANT_NAMES = new Set(['Cyan', 'Magenta', 'Yellow', 'Black'])`
    - `MAX_DEVICEN_CHANNELS = 16`
  - 순수 함수 시그니처:
    - `isLegacyCmykColor(entry: ColorSwatchEntry): entry is CMYKColor`
    - `normalizeSwatchEntry(entry: ColorSwatchEntry): BaseColorSwatch | TintColorSwatch | MixedInkColorSwatch`
    - `sanitizeSwatchForSerialization(entry: ColorSwatchEntry): ColorSwatchEntry`
      - 규칙: `BaseColorSwatch`이고 `colorType === 'process' && colorModel === 'cmyk'`이며 `lab === undefined && spotName === undefined && systemRole === undefined && (inkType === undefined || inkType === 'normal') && solidity === undefined && bookRef === undefined && description === undefined`이면 순수 `{ c, m, y, k }` 객체로 축약 반환(기존 문서 byte-identity I1).
    - `isSystemSwatchName(name: string): boolean`
    - `createDefaultSystemSwatches(): Record<string, BaseColorSwatch>` (`[None]`, `[Paper]`, `[Black]`, `[Registration]` 4종).
- **필수 테스트 (`color-swatch.test.ts`)**:
  - 레거시 `{ c: 0, m: 255, y: 255, k: 0 }` → `normalizeSwatchEntry` → `sanitizeSwatchForSerialization` 결과가 `JSON.stringify` 바이트 동일.
  - `colorType: 'spot'` 또는 `lab` 포함 스와치는 절대 레거시 객체로 축약되지 않음.
  - `inkType: 'normal'`만 있을 때 불필요한 기본값 키 생략 확인.

### WU-SC01-02: 스와치 DAG 검증기 및 의존성 추적기 (`packages/core`)

- **신규 파일**:
  - `packages/core/src/lib/color-swatch-graph.ts`
  - `packages/core/src/lib/color-swatch-graph.test.ts`
- **수정 파일**:
  - `packages/core/src/index.ts`
- **정확한 구현 계약**:
  - `SwatchGraphIssueCode` (21종): `'forbidden-swatch-key' | 'invalid-swatch-entry' | 'reserved-name-default' | 'system-swatch-mutation' | 'missing-parent' | 'tint-parent-not-base' | 'cycle' | 'invalid-tint' | 'invalid-cmyk-range' | 'invalid-lab-range' | 'missing-lab' | 'invalid-channel-count' | 'duplicate-component' | 'duplicate-mixed-ink-spot-name' | 'duplicate-spot-plate-name' | 'missing-spot-in-mixed-ink' | 'invalid-mixed-component-ref' | 'invalid-mixed-ink-group' | 'reserved-spot-name' | 'invalid-solidity' | 'invalid-spot-name'`.
  - `validateSwatchGraph(set: CMYKColorSet): SwatchGraphIssue[]`:
    - `'default'` 키 거부.
    - `TintColorSwatch`: `parentName`이 존재해야 하며, 부모는 반드시 `kind === 'base'`(또는 레거시 CMYK)여야 한다(Tint→Tint 중첩 거부, InDesign 표준). `tint`는 `0 <= tint <= 100` 유한수.
    - `MixedInkColorSwatch`: `1 <= components.length <= 16`, 성분 이름 중복 불가, `type === 'process'`면 `PDF_PROCESS_COLORANT_NAMES` 소속 필수, `type === 'spot'`면 `set`에 존재하는 `colorType === 'spot'`인 `BaseColorSwatch` 필수, 최소 1개 `spot` 성분 필수.
    - `BaseColorSwatch`: `colorModel === 'lab'`이면 `lab` 필수(`0 <= l <= 100`, `-128 <= a <= 127`, `-128 <= b <= 127`), `cmyk` 각 채널 `0 <= v <= 255`, `solidity` 존재 시 `0 <= solidity <= 1`. `colorType === 'spot'`이고 `systemRole !== 'registration'`일 때 `spotName`이 `'All'` 또는 `'None'`이면 거부.
    - `systemRole`이 있는 예약 스와치 4종에 대한 변조(예: `[Registration]`을 `process`로 바꾸기) 검출.
  - `collectSwatchDependents(targetName: string, set: CMYKColorSet): string[]`: `targetName`을 참조하는 모든 `TintColorSwatch` 및 `MixedInkColorSwatch` 키 반환.
  - `isSpotSwatch(name: string, set: CMYKColorSet): boolean`: base spot, spot 부모를 가진 tint, spot 성분을 포함한 mixed-ink에 대해 `true`.
- **필수 테스트 (`color-swatch-graph.test.ts`)**:
  - 위 21개 `SwatchGraphIssueCode` 각각을 유발하는 잘못된 입력이 정확히 해당 코드를 반환하는지 전수 검증.

### WU-SC01-03: CIE Lab(D50) ↔ Bradford ↔ sRGB · CIEDE2000 · 화면 감산 합성 (`packages/imaging`)

- **신규 파일**:
  - `packages/imaging/src/color/lab-conversion.ts`
  - `packages/imaging/src/color/lab-conversion.test.ts`
- **정확한 수학 스펙 (근사 금지)**:
  - **D50 백색점**: `D50 = [0.96422, 1.00000, 0.82521]`.
  - **D65 백색점**: `D65 = [0.95047, 1.00000, 1.08883]`.
  - **Bradford D50→D65 행렬** $M_{D50 \to D65}$ (ICC.1:2010 Annex E):
    - `[ 0.9555766, -0.0230393,  0.0631636]`
    - `[-0.0282895,  1.0099416,  0.0210077]`
    - `[ 0.0122982, -0.0204830,  1.3299098]`
  - **Bradford D65→D50 역행렬** $M_{D65 \to D50}$:
    - `[ 1.0478112,  0.0228866, -0.0501270]`
    - `[ 0.0295424,  0.9904844, -0.0170491]`
    - `[-0.0092345,  0.0150436,  0.7521316]`
  - **XYZ(D65) → linear sRGB 행렬** (IEC 61966-2-1):
    - `[ 3.2404542, -1.5371385, -0.4985314]`
    - `[-0.9692660,  1.8760108,  0.0415560]`
    - `[ 0.0556434, -0.2040259,  1.0572252]`
  - **함수 목록**:
    - `labD50ToSrgb(lab: LabColor): { r: number; g: number; b: number; outOfGamut: boolean }`
    - `srgbToLabD50(rgb: { r: number; g: number; b: number }): LabColor`
    - `deltaE2000(a: LabColor, b: LabColor): number` (Sharma, Wu, Dalal 2005 표준식 — $k_L = k_C = k_H = 1$)
    - `applyTintToRgb(rgb: { r: number; g: number; b: number }, tintPct: number): { r: number; g: number; b: number }` — 백지 `(255, 255, 255)` 기준 선형 보간: `Math.round(255 - (255 - ch) * (tintPct / 100))`.
    - `blendSubtractiveInksToRgb(inks: Array<{ rgb: { r: number; g: number; b: number }; tintPct: number }>): { r: number; g: number; b: number }` — 각 잉크 $i$의 반사율 $R_i(c) = 1 - (1 - c_i/255) \cdot (t_i/100)$을 곱하여 $R_{total}(c) = \prod_i R_i(c)$로 합성(Mixed Ink 화면 미리보기 단일 소스).
- **필수 테스트 (`lab-conversion.test.ts`)**:
  - `Lab(100,0,0) → (255,255,255)`, `Lab(0,0,0) → (0,0,0)`, `Lab(50,0,0) → ~(119,119,119)`.
  - Sharma et al. (2005) Table 1 공식 CIEDE2000 테스트 쌍 최소 5개에 대해 `|calc - expected| < 1e-4` 검증.
  - 광색역 Lab(예: `Lab(50, 120, 100)`)에서 `outOfGamut === true`.
  - `blendSubtractiveInksToRgb`: Cyan 100% + Yellow 100% → Green `(0, 255, 0)` 확인, 0% tint → 백지 `(255, 255, 255)` 확인.

### WU-SC01-04: ICC 프로파일 기반 Lab ↔ CMYK 배치 변환 (`packages/imaging`)

- **신규 파일**:
  - `packages/imaging/src/color/icc-transform.ts`
  - `packages/imaging/src/color/icc-transform.test.ts`
- **수정 파일**:
  - `packages/imaging/src/color/index.ts`
- **정확한 구현 계약**:
  - **절대 간이 수식 폴백 금지**: 반드시 실제 ICC 프로파일을 통해 변환한다.
  - 함수 시그니처:
    - `transformLabToCmykWithIcc(labs: readonly LabColor[], iccProfilePath: string, options?: { intent?: 'relative' | 'perceptual' | 'absolute' | 'saturation' }): Promise<CMYKColor[]>`
    - `transformCmykToLabWithIcc(cmyks: readonly CMYKColor[], iccProfilePath: string, options?: { intent?: 'relative' | 'perceptual' | 'absolute' | 'saturation' }): Promise<LabColor[]>`
  - 구현 방식:
    - `inspectIccProfile`로 대상 ICC 프로파일이 유효한 CMYK `prtr` 프로파일인지 사전 검증.
    - 입력 배열(`N`개 색상)을 `N × 1` 16-bit raw Lab(또는 MIFF/TIFF) 임시 버퍼로 구성해 `magick` (`-colorspace Lab -profile <icc> -intent Relative ... -depth 16 cmyk:-`) 1회 실행으로 일괄 변환(2,500색 기준 1회 프로세스 호출로 수백 ms 이내 완료).
    - `(profileId, intent, L*100, a*100, b*100)` 키 기반 인메모리 캐시(상한 10,000 엔트리).
    - `magick` 실패·미설치·잘못된 ICC 시 명시적 `IccTransformError` throw.
- **필수 테스트 (`icc-transform.test.ts`)**:
  - `apps/dtp/pdf-gen/icc/ISOcoated_v2_eci.icc`로 `Lab(0,0,0)`, `Lab(100,0,0)`, `Lab(53, 80, 67)`(Pantone Red 근사) 변환 시 합리적 CMYK 범위 검증.
  - 단건 10회 호출 vs 10건 배치 호출 결과 바이트 동등성 검증.
  - 존재하지 않는 ICC 경로 및 비-CMYK ICC(`WAN-IFRAnewspaper26v5_gr.icc`) 전달 시 throw 검증.

### WU-SC01-05: Adobe Color Book (`.acb`) v1 바이너리 파서 (`packages/imaging`)

- **신규 파일**:
  - `packages/imaging/src/acb/acb-types.ts`
  - `packages/imaging/src/acb/acb-parser.ts`
  - `packages/imaging/src/acb/acb-parser.test.ts`
- **정확한 바이너리 레이아웃 (Big-Endian, Adobe Color Book v1)**:
  1.  `0..3`: ASCII `'8BCB'` (불일치 → `AcbError('INVALID_SIGNATURE')`)
  2.  `4..5`: `uint16` version (`1`만 허용, 불일치 → `AcbError('UNSUPPORTED_VERSION')`)
  3.  `6..7`: `uint16` `bookId`
  4.  `title`: `uint32 charCount` + `charCount * 2` bytes UTF-16BE (`rawTitle` 원문 보존 + `$$$/...=` 로컬라이즈 키 제거한 `title` 추출)
  5.  `prefix`: Unicode string
  6.  `suffix`: Unicode string
  7.  `description`: Unicode string
  8.  `uint16 colorCount`
  9.  `uint16 pageSize`
  10. `uint16 pageSelectorOffset`
  11. `uint16 colorSpace`: `0 = 'RGB'` (3B), `2 = 'CMYK'` (4B), `7 = 'LAB'` (3B). 그 외 → `AcbError('UNSUPPORTED_COLOR_SPACE')`.
  12. `colorCount`개 레코드 반복:
      - `name`: Unicode string (빈 문자열이면 `isSpacer: true`)
      - `code`: 6 bytes ASCII/Latin-1 (trim된 값 + 원본 6바이트 보존)
      - `channels`:
        - `RGB`: `r = b0`, `g = b1`, `b = b2` (`0..255`)
        - `CMYK`: **반전 인코딩 주의!** `c = ((255 - b0) / 255) * 100`, `m = ((255 - b1) / 255) * 100`, `y = ((255 - b2) / 255) * 100`, `k = ((255 - b3) / 255) * 100` (0\~100% 실수 정밀도 보존)
        - `LAB`: `l = (b0 / 255) * 100`, `a = b1 - 128`, `b = b2 - 128`
  13. 선택적 트레일러(잔여 바이트 ≥ 8):
      - `'spfl'` (4B) + `'spot'` (`isSpot = true`) 또는 `'proc'` (`isSpot = false`). 트레일러 없으면 기본 `isSpot = true`.
  - **보안/방어 제한**: 최대 입력 크기 20MB, `charCount`가 남은 버퍼를 초과하면 즉시 `AcbError('TRUNCATED_FILE')`.
- **필수 테스트 (`acb-parser.test.ts`)**:
  - CMYK 반전 경계값(`0 → 100%`, `255 → 0%`, `128 → 49.80%`).
  - Lab 경계값(`0/128/255`).
  - UTF-16BE 한글/기호, `$$$/...=` 로컬라이즈 문자열 정리, 스페이서 보존, `spflspot`/`spflproc`/무트레일러, 잘린 파일·잘못된 매직·미지원 색공간 에러 코드 전수 검증.

### WU-SC01-06: Adobe Color Book (`.acb`) v1 바이너리 시리얼라이저 (`packages/imaging`)

- **신규 파일**:
  - `packages/imaging/src/acb/acb-writer.ts`
  - `packages/imaging/src/acb/acb-writer.test.ts`
  - `packages/imaging/src/acb/index.ts`
- **수정 파일**:
  - `packages/imaging/src/index.ts` (export 추가)
- **정확한 구현 계약**:
  - `serializeAcb(book: AcbColorBook): Uint8Array`
  - 문자열은 모두 UTF-16BE (`uint32` length + big-endian code units).
  - `code`는 ASCII 6바이트 고정(우측 공백 `0x20` 패딩; 비-ASCII 또는 6바이트 초과 시 명시적 `AcbError('INVALID_COLOR_CODE')`).
  - CMYK 인코딩: `clamp(Math.round(255 - (pct / 100) * 255), 0, 255)`.
  - Lab 인코딩: `b0 = clamp(Math.round((l / 100) * 255), 0, 255)`, `b1 = clamp(Math.round(a + 128), 0, 255)`, `b2 = clamp(Math.round(b + 128), 0, 255)`.
  - 항상 `'spfl'` + (`book.isSpot ? 'spot' : 'proc'`) 트레일러 기록.
- **필수 테스트 (`acb-writer.test.ts`)**:
  - RGB / CMYK / Lab 각각 `serializeAcb → parseAcb` 왕복 검증(스페이서 포함, 채널 오차 ≤ 0.5).
  - 2,500색 컬러북 왕복 성능(< 150ms) 및 전체 레코드 수·순서·코드 일치 검증.

---

## 4. 검증 게이트 (G1)

```bash
cd packages/core && pnpm tsc --noEmit && pnpm vitest run src/lib/color-swatch.test.ts src/lib/color-swatch-graph.test.ts
cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run --coverage --coverage.all=false src/color/lab-conversion.test.ts src/color/icc-transform.test.ts src/acb/acb-parser.test.ts src/acb/acb-writer.test.ts
```

---

## 5. 파일 변경 목록

| 구분 | 파일 경로                                                                                                                         |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- |
| 신규 | `packages/core/src/lib/color-swatch.ts`, `packages/core/src/lib/color-swatch.test.ts`                                             |
| 신규 | `packages/core/src/lib/color-swatch-graph.ts`, `packages/core/src/lib/color-swatch-graph.test.ts`                                 |
| 수정 | `packages/core/src/index.ts`                                                                                                      |
| 신규 | `packages/imaging/src/color/lab-conversion.ts`, `packages/imaging/src/color/lab-conversion.test.ts`                               |
| 신규 | `packages/imaging/src/color/icc-transform.ts`, `packages/imaging/src/color/icc-transform.test.ts`                                 |
| 수정 | `packages/imaging/src/color/index.ts`                                                                                             |
| 신규 | `packages/imaging/src/acb/acb-types.ts`, `acb-parser.ts`, `acb-parser.test.ts`, `acb-writer.ts`, `acb-writer.test.ts`, `index.ts` |
| 수정 | `packages/imaging/src/index.ts`                                                                                                   |

---

## 6. 금지 사항 (DO NOT)

1. `cmykPercentToByte`/`cmykByteToPercent`를 `imaging`이나 다른 패키지에 중복 구현하지 않는다.
2. Lab→sRGB에서 Bradford D50→D65 색순응을 생략하지 않는다.
3. `transformLabToCmykWithIcc` 실패 시 간이 수식으로 조용히 폴백하지 않는다.
4. `.acb` CMYK 채널의 반전 인코딩(`255 - value`)을 놓치거나 스페이서 레코드를 버리지 않는다.

---

## 7. 작업 내역 (2026-12-28 구현 완료 기록)

> **기준 커밋:** `427039d3b105f181ef108016fa64a52adcc7e1ea` (`main`). 구현 변경은 워크트리에만 반영했으며 `git commit`은 수행하지 않았다. `packages/layout-element`·DTP/CTS 앱·DB 스키마는 수정하지 않았다.
> **구현 파일:** 계획 §5 산출물(수정 3 + 신규 14)에 더해, G1 커버리지·다운스트림 타입체크의 근본 원인 해소를 위한 공용 Magick CLI 유틸 분리(`packages/imaging/src/lib/magick-cli.ts` 신규, `image-to-pdf.ts` 등 import 정리)와 `packages/imaging/vitest.config.ts` `coverage.all: false`를 반영했다. `packages/dtp/db` 생성 클라이언트는 gitignore 대상으로 `pnpm -F @publix/dtp-db db:generate`로 재생성했다(스키마·마이그레이션 변경 없음). 최종 워크트리 변경: 계획 문서 외 수정 23파일(소스/설정 15 + 기존 테스트 8) + 신규 15파일(소스 9 + 테스트 6). 신규 테스트 6파일 · 총 129 테스트 추가(코어 44, 이미징 85).

### 7.1 WU별 구현 내역

| WU | 상태 | 구현 내용 |
| --- | --- | --- |
| WU-SC01-01 | ✅ 완료 | `packages/core/src/lib/color-swatch.ts`에 Phase 0 §5.1\~§5.3 타입 전체(`PlacedSpotInkInfo` 포함)·예약 상수 8종·`isLegacyCmykColor`·`normalizeSwatchEntry`·`sanitizeSwatchForSerialization`·`isSystemSwatchName`·`createDefaultSystemSwatches` 구현. 레거시 `{c,m,y,k}` byte-identity(I1), spot/Lab 비축약, `inkType:'normal'` 기본값 키 생략 검증. |
| WU-SC01-02 | ✅ 완료 | `packages/core/src/lib/color-swatch-graph.ts`에 15개 `SwatchGraphIssueCode` 전부, `validateSwatchGraph`(예약 `default` 키·시스템 스와치 4종 변조·CMYK/Lab/solidity 범위·Tint 부모/사이클/농도·Mixed Ink 1\~16채널/중복/공정·별색 참조/스팟 필수·예약 PDF 스팟명), `collectSwatchDependents`, `isSpotSwatch` 구현. 15개 코드 각각을 유발하는 입력을 전수 테스트. |
| WU-SC01-03 | ✅ 완료 | `packages/imaging/src/color/lab-conversion.ts`에 D50 Lab↔XYZ↔Bradford↔XYZ(D65)↔sRGB, `deltaE2000`(Sharma·Wu·Dalal 2005, kL=kC=kH=1), `applyTintToRgb`, `blendSubtractiveInksToRgb` 구현. 계획 지정 Bradford D50↔D65 역/정행렬과 IEC 61966-2-1 XYZ(D65)↔linear sRGB 행렬(IEC 표준 forward/inverse 쌍, D65 백색점 정확 일치) 및 CIE Lab 정확 유리상수(216/24389, 24389/27) 사용. Sharma Table 1 23쌍 `|calc-expected|<1e-4` 검증. |
| WU-SC01-04 | ✅ 완료 | `packages/imaging/src/color/icc-transform.ts`에 `transformLabToCmykWithIcc`·`transformCmykToLabWithIcc`·`IccTransformError`·`clearIccTransformCache` 구현. `inspectIccProfile`로 CMYK `prtr` 사전 검증, N×1 16-bit raw 배치 1회 `magick` 호출, 16-bit 양자↔8-bit 변환에 `@publix/core`의 `cmykPercentToByte` 재사용, `(profileId,intent,L*100,a*100,b*100)` 및 CMYK 역방향 10,000 엔트리 FIFO 캐시, 실패 시 간이 수식 폴백 없이 명시적 throw. |
| WU-SC01-05 | ✅ 완료 | `packages/imaging/src/acb/acb-types.ts`·`acb-parser.ts`에 Big-Endian ACB v1 파서 구현: `8BCB`/version/bookId, 4개 UTF-16BE 문자열(4096단위 청크), `colorCount`/`pageSize`/`pageSelectorOffset`/`colorSpace`(0/2/7), name·6바이트 code(trim+`rawCode` 보존), RGB/반전 CMYK(실수 % 정밀도)/Lab 디코딩, 스페이서 보존, `$$$/...=` 로컬라이즈 title 추출(`rawTitle` 보존), `spflspot`/`spflproc`/무트레일러, 20MB 제한·모든 잘림/시그니처/버전/색공간/트레일러 에러 코드. |
| WU-SC01-06 | ✅ 완료 | `packages/imaging/src/acb/acb-writer.ts`·`acb/index.ts`에 UTF-16BE 직렬화, ASCII 6바이트 코드 우측 공백 패딩/`INVALID_COLOR_CODE`, CMYK `clamp(Math.round(255-(pct/100)*255),0,255)`·Lab `l/100*255`·`a+128`·`b+128` 반올림/클램프, `spfl` 트레일러 항상 기록 구현. RGB/CMYK/Lab 스페이서 포함 왕복(오차 ≤0.5), 표준 바이트 재직렬화 byte-identity, 2,500색 왕복 `<150ms` 검증. |

### 7.2 구현 중 정직하게 확정한 사항

- **ICC `magick` 파이프라인 (WU-SC01-04):** `magick ... -set colorspace Lab -profile <target.icc>`만으로는 ImageMagick이 프로파일을 **변환 없이 첨부**하고, `-profile` 뒤의 `-intent`는 무시된다는 사실을 실측했다. 따라서 실제 LittleCMS 변환을 위해 ① `-intent`를 `-profile`들 **앞**에 배치하고, ② 표준 D50 Lab identity ICC 프로파일(LittleCMS `cmsCreateLab4Profile` 출력 428바이트, MIT 라이선스 출력)을 임베드해 매 배치의 임시 파일로 전달한 뒤 ③ `-profile <lab.icc> -profile <target.icc>` 순서로 호출한다. 결과는 시스템 LittleCMS `transicc` 기준값과 일치함을 확인했다(예: relative intent Lab(0,0,0) → CMYK 95.0942/95.0957/44.9409/94.8928%, Lab(53,80,67) → 0/92.3934/100/0%). 임시 파일은 `finally`에서 `quietUnlinkAsync`로 정리한다.
- **sRGB→Lab(D50) 역행렬:** 계획에 명시된 XYZ(D65)→linear sRGB 행렬의 IEC 61966-2-1 표준 역행렬 `[0.4124564, 0.3575761, 0.1804375; 0.2126729, 0.7151522, 0.0721750; 0.0193339, 0.1191920, 0.9503041]`을 사용했다. 두 행렬 곱은 항등행렬(오차 ≤1.3e-7)이며 흰색 행합은 D65 백색점과 정확히 일치한다.
- **`sanitizeSwatchForSerialization`:** 계획의 축약 조건에 더해 `linkedExternal`이 정의된 경우(특히 `true`)에는 외부 링크 별색 메타 손실을 막기 위해 레거시 객체로 축약하지 않는다.
- **ACB 공개 타입:** `parseAcb`는 `AcbRgbColorBook | AcbCmykColorBook | AcbLabColorBook` 판별 유니온을 반환하며 레코드는 `entries: Acb*ColorEntry[]`, 채널은 `channels`(`r/g/b`·`c/m/y/k`·`l/a/b`), 원본 코드는 `rawCode: Uint8Array`로 보존한다.
- **공용 Magick CLI 유틸 단일 소스:** `IMAGING_EXEC_OPTIONS`·timeout/maxBuffer 상수·`assertSafeCliPath`·`normalizeMagickPath`를 `src/lib/magick-cli.ts`로 이동해 `lib/index.ts`와 패키지 루트 공개 API를 그대로 유지하고, 모든 내부 소비처(`color`/`eps`/`image`/`tiff` 및 테스트)가 단일 구현을 재사용하도록 정리했다. `icc-transform.ts`가 무거운 `image-to-pdf.ts`/`srgb-profile.ts`를 끌어오지 않게 되어 G1 필터 실행에서도 로드된 소스만 정직하게 측정된다.

### 7.3 검증 결과 (G1)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/core` 타입체크 | `pnpm tsc --noEmit` | ✅ 통과 (오류 0) |
| `@publix/core` G1 신규 테스트 | `pnpm vitest run src/lib/color-swatch.test.ts src/lib/color-swatch-graph.test.ts` | ✅ **2 files / 48 tests** (15 + 33) |
| `@publix/core` 전체 커버리지 | `pnpm vitest run --coverage` | ✅ **13 files / 94 tests**, All files 85.26% lines · 90.11% branch · 80.82% funcs. 신규: `color-swatch.ts` 100/100/100/100, `color-swatch-graph.ts` 96.62/88/100/96.62 |
| `@publix/imaging` 타입체크 | `pnpm tsc --noEmit` | ✅ 통과 (오류 0) |
| `@publix/imaging` G1 신규 테스트 | `pnpm vitest run src/color/lab-conversion.test.ts src/color/icc-transform.test.ts src/acb/acb-parser.test.ts src/acb/acb-writer.test.ts` | ✅ **4 files / 98 tests** (40 + 22 + 19 + 17) |
| `@publix/imaging` 전체 커버리지 | `pnpm vitest run --coverage` (`all: true` 기본값) | ✅ **28 files / 349 tests**, All files **95.08% lines · 88.15% branch · 97.19% funcs**. 신규: `lab-conversion.ts` 100/100/100/100, `icc-transform.ts` 88.12/87.5/100/88.12, `acb-parser.ts` 100/87.5/100/100, `acb-types.ts` 100/100/100/100, `acb-writer.ts` 100/98.93/100/100, `magick-cli.ts` 100/100/100/100 |
| G1 §4 필터+커버리지 명령 | `pnpm vitest run --coverage --coverage.all=false src/color/lab-conversion.test.ts src/color/icc-transform.test.ts src/acb/acb-parser.test.ts src/acb/acb-writer.test.ts` | ✅ **통과 (exit 0)** — 4 files / 98 tests, All files **88.58% lines · 84.55% branch · 97.77% funcs** |

#### 다운스트림 컴파일 확인 (`pnpm tsc --noEmit`)

| 패키지/앱 | 결과 |
| --- | --- |
| `packages/pdf-renderer` | ✅ 통과 |
| `packages/layout-editor` | ✅ 통과 |
| `apps/dtp/pdf-gen` | ✅ 통과 |
| `apps/cts/pdf-gen` | ✅ 통과 |
| `apps/dtp/layout` | ✅ 통과 |
| `apps/cts/layout` | ✅ 통과 |
| `apps/cts/api` | ✅ 통과 |
| `packages/dtp/db` | ✅ 통과 |
| `apps/dtp/api` | ✅ 통과 (`pnpm -F @publix/dtp-db db:generate`로 생성 클라이언트 재생성 후; `output-preset.service.test.ts` 24 tests PASS) |

### 7.4 근본 원인 해소 (G1 필터 커버리지 · DTP API 타입체크)

1. **G1 §4 필터 커버리지 실패의 근본 원인과 해소**
   - 원인: Vitest 3.2.6의 `coverage.all` 기본값이 `true`라 특정 테스트 파일만 실행해도 패키지 전 소스 파일이 0% 모집단으로 포함되었고, `icc-transform.ts`가 `IMAGING_EXEC_OPTIONS`·`normalizeMagickPath`를 `../image/image-to-pdf.js`에서 deep import해 무거운 `image-to-pdf.ts`·`srgb-profile.ts`까지 로드되었다.
   - 해소: 공용 Magick CLI 상수·경로 가드를 `packages/imaging/src/lib/magick-cli.ts`로 옮겨 `lib/index.ts`·패키지 루트 공개 export를 유지하고 모든 소비처/테스트 import를 `../lib/index.js`로 전환(중복 구현 0, 공개 API 보존). 이후 2026122809 패치 P04에서 전역 `coverage.all: false`는 원복(Vitest 기본값 `all: true`)하고, 필터 명령에 `--coverage.all=false` CLI 플래그를 명시하는 방식으로 최종 정리했다(§7.5).
   - 결과: G1 §4 필터 명령이 exit 0으로 통과(98 tests, 88.58% lines/84.55% branch/97.77% funcs), 전체 `pnpm vitest run --coverage`도 349 tests, 95.08%/88.15%/97.19%로 통과.
2. **`apps/dtp/api` 타입체크 실패의 근본 원인과 해소**
   - 원인: `packages/dtp/db/src/generated/`는 `.gitignore` 대상이며, 기존 스키마·마이그레이션(`20261228000000_pdfx1a_version_output_preset`)에 이미 있는 `OutputPreset.pdfx1aVersion`보다 오래된 Prisma 생성 클라이언트가 로컬에 남아 있었다.
   - 해소: `pnpm -F @publix/dtp-db db:generate` 실행으로 Prisma Client 7.8.0을 재생성(`OutputPreset.pdfx1aVersion: string | null` 포함). 스키마/마이그레이션 변경 없음. 생성 클라이언트는 gitignore 대상이므로 추적 diff는 없다.
   - 결과: `packages/dtp/db`·`apps/dtp/api` `tsc --noEmit` 통과, `output-preset.service.test.ts` 24 tests PASS. 추가로 루트 `pnpm -r --if-present typecheck` 전체 패키지/앱 통과(exit 0).

- `@publix/core`·`@publix/imaging`에서 `pnpm vitest run --coverage` 전체 실행 시 기존 테스트 포함 전부 PASS.
- 계획 §6 금지사항 전면 준수 확인: `cmykPercentToByte`/`cmykByteToPercent` 중복 구현 없음(`icc-transform.ts`에서 core 함수 재사용), Bradford D50→D65 색순응 포함, ICC 실패 시 근사 폴백 없음, ACB CMYK 반전 인코딩·스페이서 보존.

### 7.5 패치 작업 로그 — 2026122809 (WU-SC01-P01 ~ P08, 2026-12-28)

> **기준 커밋:** `e6c9a5bc63b28d3b3610c1862b43348923662028`. 패치 변경은 워크트리에 반영했고 커밋하지 않았다. 비대상(`packages/layout-element/`, `packages/dtp/db/`, `apps/cts/*`, `apps/dtp/*`)은 수정하지 않았다.

| WU | 상태 | 구현 및 실측 결과 |
| --- | --- | --- |
| WU-SC01-P01 | ✅ 완료 (실측으로 스케일 확정) | **계획의 256 전제를 실측으로 검증한 결과, 이 파이프라인(ImageMagick 내부 Q16 Lab raw 버퍼)에서는 257 스케일이 LittleCMS `transicc`와 정확히 일치하여 257을 유지했다.** ① ImageMagick 내부 Lab Q16 매핑 실측(`magick ... -set colorspace Lab txt:-`): q=0 → -127.5, q=32704 → -0.247082, q=65280 → 126.508, q=65535 → +127.5로 `(q - 32768) / 257` 스케일임을 확인. ② 전방 Lab→CMYK `transicc -i '*Lab' -o ISOcoated_v2_eci.icc -t 1` 비교: `Lab(50,40,30)` 기준 `transicc` 13.7148/73.7911/71.0552/17.7066%에 대해 257 인코딩은 13.715/73.791/71.055/17.707%(Δ≤0.002%), 256 인코딩은 13.831/73.680/70.930/17.763%(최대 Δ0.227%). 무작위 유채색 400색 8-bit CMYK 바이트 비교에서 256은 184색 불일치, 257은 6색 불일치. ③ 역방향 CMYK→Lab: 257 디코딩은 `transicc` 대비 최대 Δ0.004 Lab, 256은 Δ0.156 Lab. ④ 따라서 `CMYK_BYTE_TO_QUANTUM_SCALE = 257`(CMYK 8-bit)과 `IMAGEMAGICK_LAB_AB_QUANTUM_SCALE = 257`(ImageMagick 내부 Lab raw)을 분리하고 ICC `TYPE_Lab_16`의 256과 왜 다른지 주석에 명시했다. ⑤ 테스트 추가: `Lab(75.2901,-44.6983,11.424)`→CMYK 바이트 (161,0,130,0), `Lab(50,40,30)`→(35,188,181,45) `transicc` 일치 검증, `CMYK(0,255,255,0)`→Lab(49.8131,71.0623,50.8638) 검증, 경계 `a/b=-128/127` 무예외·유효 바이트 검증, 유채색 왕복 검증. `(45,20,-40)`은 ISOcoated_v2_eci relative 색역에서 `transicc`도 CMYK(69.4286,68.9876,0,0)→Lab(44.0594,18.2031,-36.5195)(Δb 3.48)로 클리핑됨을 확인해, 4색 왕복은 perceptual intent로 <1.5 검증하고 relative는 색역 내 3색 + 클리핑 CMYK(177,176,0,0) 일관성으로 분리 검증했다. |
| WU-SC01-P02 | ✅ 완료 | `validateMixedInkSwatch`의 spot 성분 참조에서 `target.systemRole !== undefined` 차단. `[Registration]`(`/All`)·시스템 예약 스와치 참조 시 `invalid-mixed-component-ref`만 보고(`missing-spot-in-mixed-ink` 중복 없음). `createDefaultSystemSwatches` 포함 세트 테스트 추가. |
| WU-SC01-P03 | ✅ 완료 | `collectSwatchDependents`를 `component.type === 'spot'` 한정으로 수정해 Process 원색명(`Cyan`/`Yellow`) 오탐 제거(기존 테스트 교체 + 사용자 스와치 `Yellow`/`Tint Yellow` 공존 테스트). `isSpotEntry`/`isSpotSwatch`에서 `[Registration]` 제외(`systemRole !== 'registration'`) 및 4종 시스템 스와치 모두 `false` 검증. `validateTintSwatch`에서 `[None]`/`[Paper]` 부모를 `tint-parent-not-base`로 차단하고 `[Black]`/`[Registration]` 허용 테스트 추가. 기존 15종 `SwatchGraphIssueCode` 유니온 유지. |
| WU-SC01-P04 | ✅ 완료 | `packages/imaging/vitest.config.ts`에서 전역 `all: false` 및 주석 제거(기본값 `all: true` 복원). `docs/plan/2026122802...` §4 필터 명령에 `--coverage.all=false` CLI 플래그 명시(§7.3 표 갱신). |
| WU-SC01-P05 | ✅ 완료 | `AcbColorBookBase`에 `rawPrefix`/`rawSuffix`/`rawDescription` 선택 필드 추가. `extractAcbTitle`을 `extractLocalizedAcbString`으로 일반화해 `title`·`prefix`·`suffix`·`description` 모두 `$$$/...=` 키를 제거하고 원문을 raw 필드에 보존. 한글/기호·로컬라이즈 4필드·일반 문자열 테스트 추가. |
| WU-SC01-P06 | ✅ 완료 | `resolveLocalizedWriteText` 도입: 파싱 후 미수정 재직렬화는 `$$$/...=` 원문을 byte-identity로 보존하고, 표시 필드(`title`/`prefix`/`suffix`/`description`) 수정 시 수정된 표시값을 기록. `resolveEntryName`으로 `isSpacer: true` + 비어있지 않은 name을 `INVALID_BOOK_FIELD`로 거부하고 길이 계산/채널 writer 모두 동일 헬퍼 사용. 로컬라이즈 편집·일반 문자열 편집·스페이서 일관성 테스트 추가. |
| WU-SC01-P07 | ✅ 완료 | `transformLabToCmykWithIcc`·`transformCmykToLabWithIcc` 모두 배치 내 미캐시 중복 키를 `missByKey`로 그룹화해 고유 색상만 1회 `magick`에 전달하고 모든 인덱스에 독립 객체 클론을 채우며 캐시는 1회 저장. 20개 중복 + 1개 고유 색상 21건 배열에서 결과 정확성·서로 다른 객체 참조·외부 변이 격리·캐시 불변성 테스트(양방향) 추가. |
| WU-SC01-P08 | ✅ 완료 | 아래 최종 검증 게이트 전부 exit 0. |

#### P08 최종 검증 결과 (전부 exit 0)

| 명령 | 결과 |
| --- | --- |
| `cd packages/core && pnpm tsc --noEmit && pnpm vitest run --coverage` | ✅ 13 files / **94 tests**, All files **85.26% lines · 90.11% branch · 80.82% funcs** |
| `cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run --coverage --coverage.all=false src/color/lab-conversion.test.ts src/color/icc-transform.test.ts src/acb/acb-parser.test.ts src/acb/acb-writer.test.ts` | ✅ 4 files / **98 tests**, All files **88.58% lines · 84.55% branch · 97.77% funcs** |
| `cd packages/imaging && pnpm vitest run --coverage` (`all: true` 복원 상태) | ✅ 28 files / **349 tests**, All files **95.08% lines · 88.15% branch · 97.19% funcs** |
| `cd ../.. && pnpm -r --if-present typecheck` | ✅ 전체 패키지/앱 통과 (오류 0) |

- `icc-transform.ts` 88.12/87.5/100/88.12, `acb-parser.ts` 100/87.5/100/100, `acb-types.ts` 100/100/100/100, `acb-writer.ts` 100/98.93/100/100, `lab-conversion.ts` 100/100/100/100, `magick-cli.ts` 100/100/100/100, `color-swatch.ts` 100/100/100/100, `color-swatch-graph.ts` 96.62/88/100/96.62.
- 변경 파일: `packages/core/src/lib/color-swatch-graph.ts`·`.test.ts`, `packages/imaging/src/color/icc-transform.ts`·`.test.ts`, `packages/imaging/src/acb/acb-types.ts`·`acb-parser.ts`·`acb-parser.test.ts`·`acb-writer.ts`·`acb-writer.test.ts`, `packages/imaging/vitest.config.ts`, `docs/plan/2026122802_SPOT_COLOR_01_CORE_AND_ACB_PLAN.md`.

### 7.6 교차 감사 보강 패치 로그 — 2026122813 (WU-XP-06 ~ WU-XP-10, Core/Imaging)

> **기준 커밋:** 메인 `8f254e7` / 서브모듈 `7b0aaf6`. 본 패치는 Phase 1\~3 교차 감사 결함 F-01·F-04·F-07·F-09·F-14·F-17·F-19·F-20의 Core/Imaging 담당분을 해소했다. CTS는 무변경이며 `layout-element/dist`는 빌드·수정하지 않았다.

| WU | 상태 | 구현 내역 |
| --- | --- | --- |
| WU-XP-06 | ✅ 완료 | `lab-conversion.ts`에 `D50_WHITE_POINT = [0.96422, 1, 0.82521]` 단일소스 export, `spot-color-space.ts`가 이를 import. `PdfSpotProfile = 'pdfx4' \| 'pdfx1a'` 및 `PdfMixingHintOptions.profile` 추가, `createPdfColorSpaceFactory`가 기본 profile을 저장. `profile === 'pdfx1a'`면 `/DeviceN` Attributes에 `/Colorants`만 방출(PDF 1.3 호환), Lab `/Separation` alternate는 명시적 throw. |
| WU-XP-07 | ✅ 완료 | `icc-transform.ts`에 `resolveBpcFlag` 단일 헬퍼 도입(단색 변환 기본 false, 평면 변환 기본 true), `transformLabToCmykWithIcc`·`transformCmykToLabWithIcc`가 `-black-point-compensation`/`+black-point-compensation`을 실제 ImageMagick 인자로 전달, Lab/CMYK 캐시 키에 `bpc1`/`bpc0` 포함. BPC on/off 캐시 격리 테스트 추가. |
| WU-XP-08 | ✅ 완료 | `acb-writer.ts`가 `entry.rawCode` 6바이트를 무손실 그대로 기록(길이 오류 `INVALID_COLOR_CODE`), CMYK 0\~100·RGB 0\~255·Lab L 0\~100 / a,b -128\~127 범위 초과 입력을 `INVALID_CHANNEL_VALUE`로 거부(무음 클램핑 제거). rawCode 왕복·범위 초과 테스트 추가. |
| WU-XP-09 | ✅ 완료 | `psd-tiff-spot-parser.ts`의 `PLACEHOLDER_CMYK` 제거, Lab/RGB/Gray 대체 색공간은 `fallbackCmyk` 없이 `{ model: 'lab', lab }` 생성(`@publix/core`·layout `SpotAlternateSpec` 모두 `fallbackCmyk?`). 신규 `packages/imaging/src/color/icc-temp-file.ts`의 `runWithTempIccFile`을 `color/index.ts`에서 export하고 `spot-raster-to-pdf.ts`·pdf-renderer `icc-profile-temp.ts`·`artwork-spot-rewriter.ts`가 단일소스 재사용. `icc-temp-file.test.ts` 성공/예외 정리 검증 추가. |
| WU-XP-10 | ✅ 완료 | `draw-diagonal.ts`에 `rotation?: number` 추가. 다른 draw 헬퍼와 동일한 `translate → rotateDegrees(-θ) → scale(1,-1)` 프레임에서 `(0,0) → local delta`로 그리고, `rotation` 미지정/0은 기존 출력과 바이트 동일. `render-pdf.ts`가 `rotation` 전달, layout-element `table-engine.ts`가 로컬 델타 규약으로 좌표 정합. 회전/비회전 테스트 추가. |
| WU-XP-14 (imaging 부분) | ✅ 완료 | `spot-raster-to-pdf.ts`에 `profile?: 'pdfx4' \| 'pdfx1a'` 옵션 추가, `createPdfColorSpaceFactory(doc, { profile })`·`forceCmykAlternate`에 반영. |

#### 7.6.1 검증 결과 (2026122813 Core/Imaging)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/core` | `pnpm --filter @publix/core typecheck` / `test` | ✅ exit 0 — **13 files / 94 tests PASS** |
| `@publix/imaging` | `pnpm --filter @publix/imaging typecheck` / `test` | ✅ exit 0 — **34 files / 497 tests PASS** |
| 신규/보강 테스트 | `acb-writer.test.ts`, `icc-transform.test.ts`, `lab-conversion.test.ts`, `psd-tiff-spot-parser.test.ts`, `spot-raster-to-pdf.test.ts`, `spot-color-space.test.ts`, `draw-diagonal.test.ts`, `icc-temp-file.test.ts` | ✅ 전부 PASS |
| 중복·근사 잔존 grep | `grep -rn "PLACEHOLDER_CMYK" packages/ apps/` / `grep -rn "rgb_to_cmyk" packages/pdf-flatten/src/` | ✅ 각 0건(소스 기준; stale coverage 산출물 정리 후 exact grep 0) |

### 7.7 교차 감사 2차 보강(최종 마감) 패치 로그 — 2026122814 (WU-XP2-04, WU-XP2-05)

> **기준 커밋:** 메인 `587f97e` / 서브모듈 `749dfb4`. 잔여 결함 D-04·D-05를 근본 해소했다. CTS 무변경.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP2-04 | ✅ 완료 | `spot-color-space.ts` `createPdfColorSpaceRegistry` 진입부에서 공유 `factory`의 `defaultOptions.profile ?? 'pdfx4'`와 `options.profile`이 다르면 `PdfColorSpaceRegistry profile "..." does not match shared factory profile "..."`로 fail-fast. 계약에 따라 `registerDeviceN`의 `effectiveOptions.profile`이 팩토리 profile과 구조적으로 일치하게 됨. `spot-color-space.test.ts`에 pdfx4 factory + pdfx1a registry 불일치 throw 테스트, 일치하는 pdfx1a factory + registry의 `/Colorants`-only DeviceN 방출 테스트 추가. |
| WU-XP2-05 | ✅ 완료 | `icc-transform.ts`의 `IccTransformOptions.blackPointCompensation` 기본값을 모든 단색·평면 변환에서 `true`(LittleCMS2 / Adobe DTP 표준)로 통일하고 `resolveBpcFlag(options)` 단일 헬퍼로 정리. `formatMagickBpcArg(useBpc)`를 단색 Lab↔CMYK 2개 및 RGB/Lab 평면 2개 변환 4곳에 모두 적용해 `false`일 때도 `+black-point-compensation`을 명시적으로 전달. `transicc` 기준값에 의존하는 기존 테스트는 명시적 `{ blackPointCompensation: false }`로 호출하도록 정정하고, 기본값/true/false 및 단색↔8비트 Lab 평면 동일 입력 결과 일치 패리티 테스트 추가. |

#### 7.7.1 검증 결과 (2026122814 Core/Imaging)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` | `pnpm --filter @publix/imaging typecheck` / `test` | ✅ exit 0 — **34 files / 500 tests PASS** (`icc-transform.test.ts` 28 tests, `spot-color-space.test.ts` 26 tests 포함) |
| `@publix/core` | `pnpm --filter @publix/core typecheck` / `test` | ✅ exit 0 — **13 files / 94 tests PASS** |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 7.8 교차 감사 3차 보강 패치 로그 — 2026122815 (WU-XP3-05, WU-XP3-06, Core/Imaging)

> **기준 커밋:** 메인 `68b9f3ac` / 서브모듈 `e832b47`. Phase 1\~3 3차 감사 잔여 결함 중 Imaging 담당 2건을 근본 해소했다. CTS 무변경, `layout-element` 서브모듈은 Track A 커밋 `8575ac7`로 선행 커밋했다.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP3-05 | ✅ 완료 | `packages/imaging/src/pdf/spot-color-space.ts` `resolveMixingHints` 우선순위를 definition > defaults로 정정(`printingOrder`/`solidities` 명시 정의가 공장 기본값을 덮어씀). `spot-color-space.test.ts`의 기존 우선순위 기대값을 정의 우선으로 갱신하고 정의/레지스트리/팩토리 기본값 3단 우선순위 테스트 추가. |
| WU-XP3-06 | ✅ 완료 | `createPdfColorSpaceFactory.defaultOptions`와 중첩 `printingOrder`/`solidities`를 `Object.freeze`로 불변화하고 `getDeviceNArray`가 frozen 기본값을 사용하도록 정리. `registerDeviceN`이 `printingOrder`/`solidities`를 `def ?? registry options ?? factory.defaultOptions`로 해석해 정규화된 `normalizedDef`를 캐시 시그니처와 배열 생성에 동일 적용; pdfx1a Lab colorant는 resolved CMYK alternate를 사용. frozen 기본값 불변성·레지스트리/정의 override 캐시 시그니처·pdfx1a Lab+resolved-cmyk DeviceN Colorants 테스트 추가. |

#### 7.8.1 검증 결과 (2026122815 Core/Imaging)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` | `pnpm --filter @publix/imaging typecheck` / `test` | ✅ exit 0 — **34 files / 503 tests PASS** (`spot-color-space.test.ts` 27 tests 포함) |
| `@publix/core` | `pnpm --filter @publix/core typecheck` / `test` | ✅ exit 0 — **13 files / 94 tests PASS** |
| 대상 5개 패키지/앱 타입체크 | `pnpm --filter @publix/core --filter @publix/imaging --filter @publix/pdf-renderer --filter @publix/dtp-dto --filter @publix/dtp-pdf-gen typecheck` | ✅ exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 7.9 교차 감사 Patch 4 패치 로그 — 2026122901 (WU-XP4-08, Core/Imaging)

> **기준 커밋:** 메인 `3a002e99` / 서브모듈 `8575ac7`. 적대적 재검증 22건 중 Imaging 담당 T-10을 근본 해소했다. CTS·`layout-element/dist` 무변경. Track A 서브모듈은 `efb54db`로 선행 커밋했다.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP4-08 | ✅ 완료 | `packages/imaging/src/pdf/spot-color-space.ts`에 `canonicalizeCmykTuple`/`canonicalizeAlternateTuple`을 추가해 `cmyk`·`alternate`(CMYK/Lab 및 Lab `fallbackCmyk`) 객체 키 순서에 무관한 결정적 시그니처로 정규화. `deviceNSignature`에 `profile` 파라미터를 추가하고 `pdfx1a` 모드에서는 출력에 없는 `printingOrder`/`solidities`를 `null`로 고정해 `getDeviceNArray` 실제 출력과 1:1 일치시킴. `registerDeviceN`이 공유 factory/registry의 `registryProfile`을 전달. `spot-color-space.test.ts`에 CMYK/alternate 키 순서 캐시 히트 및 pdfx1a 서로 다른 MixingHints 캐시 재사용 테스트 추가(기존 테스트 26→29, 전체 503→505). |

#### 7.9.1 검증 결과 (2026122901 Core/Imaging)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` | `pnpm --filter @publix/imaging typecheck` / `test` | ✅ exit 0 — **34 files / 505 tests PASS** (`spot-color-space.test.ts` 29 tests) |
| `@publix/core` | `pnpm --filter @publix/core typecheck` / `test` | ✅ exit 0 — **13 files / 94 tests PASS** |
| 대상 5개 패키지/앱 타입체크 | `pnpm --filter @publix/core --filter @publix/imaging --filter @publix/pdf-renderer --filter @publix/dtp-dto --filter @publix/dtp-pdf-gen typecheck` | ✅ exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 7.10 교차 감사 Patch 5 패치 로그 — 2026122902 (WU-XP5-06, Core/Imaging)

> **기준 커밋:** 메인 `333dbe04` / 서브모듈 `35dd491` (Track A 선행 커밋). Patch 5 검증보고(`2026122902_SPOT_COLOR_CROSS_PHASE_PATCH5_PLAN`)의 Imaging 담당 T-2·T-3을 근본 해소했다. CTS·`layout-element/dist` 무변경.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-XP5-06 (T-2) | ✅ 완료 | `packages/imaging/src/pdf/spot-color-space.ts` `separationSignature(def, profile)`가 `pdfx1a` 모드에서 PDF에 출력되지 않는 `solidity`/`inkType`을 시그니처에서 제외하고 `getSeparationRef`가 `profile`을 전달. `getDeviceNArray`의 `spotColorantDefs`는 `profile !== 'pdfx1a'`일 때만 `solidity`/`inkType`을 포함. `deviceNSignature`의 colorant 튜플은 `pdfx1a`에서 `solidity`/`inkType`을 `null`로 고정하고 spot colorant는 `resolveSpotColorant(c).cmyk`의 `canonicalizeCmykTuple`만 사용(유효하지 않은 입력이면 기존 `canonicalizeAlternateTuple` 폴백). `spot-color-space.test.ts`에 동일 SpotA의 `solidity`·`inkType` 차이 캐시 재사용, pdfx4 충돌 예외 유지 테스트 추가. |
| WU-XP5-06 (T-3) | ✅ 완료 | `deviceNSignature`의 `solidities`를 `undefined` 또는 빈 객체 `{}`일 때 `null`로 정규화해 캐시 키를 통일. pdfx1a에서 동일 CMYK의 Lab vs CMYK alternate 모델 등록이 동일 캐시 키로 재사용됨을 테스트로 검증. `spot-color-space.test.ts` 29→33 tests. |

#### 7.10.1 검증 결과 (2026122902 Core/Imaging)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `spot-color-space.test.ts` | `cd packages/imaging && pnpm vitest run src/pdf/spot-color-space.test.ts` | ✅ **33 tests PASS** (신규 4, 수정 전 실패 확인 후 통과) |
| `@publix/imaging` typecheck | `cd packages/imaging && pnpm typecheck` | ✅ exit 0 |
| `@publix/imaging` 전체 테스트 | `cd packages/imaging && pnpm test` | ⚠️ **34 files / 509 tests: 502 passed · 7 failed** — 실패 7건 전부 이번 패치에서 수정하지 않은 `src/color/icc-transform.test.ts`의 ImageMagick ICC 외부 변환 기대값(환경 의존 pre-existing failure). `spot-color-space.test.ts`를 포함한 나머지 33 files PASS |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 7.11 교차 감사 Patch 6 패치 로그 — 2026122903 (Core/Imaging 변경 없음)

> **기준 커밋:** 메인 `0c9dc980` (보고서 기준 `da8f3cc6` + 후속 Indexed 수정) / 서브모듈 `a8f186c`. Patch 6(`2026122903_SPOT_COLOR_CROSS_PHASE_PATCH6_PLAN`)의 Core/Imaging 담당 Work Unit은 없다. Track A는 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` §6.10, Track B~C는 `2026122804_SPOT_COLOR_03_PDF_OUTPUT_AND_FLATTEN_PLAN.md` §6.11에 기록했다.

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| Core/Imaging 코드 변경 | `git diff --name-only -- packages/core packages/imaging` | ✅ 출력 0줄 (Patch 6 범위 외, 기존 `icc-transform.test.ts` 환경 의존 7건 외 신규 회귀 없음) |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 7.12 교차 감사 Patch 7 패치 로그 — 2026122903 (WU-P7-04, WU-P7-06, WU-P7-10, Core/Imaging/UI)

> **기준 커밋:** 메인 `e17cf987` / 서브모듈 `66c8f5b`. Patch 7 작업계획서의 결함 D-04(Core/Imaging 소비자)·D-06·D-10을 근본 해소했다. CTS 무변경, `packages/layout-element/dist` 미빌드.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P7-04 (D-04) | ✅ 완료 | `packages/core/src/lib/color-swatch.ts`에 `FORBIDDEN_ALIAS_TARGETS`(시스템 스와치 4종 + `PDF_RESERVED_SPOT_NAMES`)를 추가해 core 공개 표면으로 export. `packages/dtp/dto/src/output-job/output-job.schema.ts`·`packages/pdf-renderer/src/document-pdf/ink-plan/resolve-ink-plan.ts`의 로컬 `FORBIDDEN_ALIAS_TARGETS` 제거 후 core 상수 import, `resolve-ink-plan.ts`/`imaging/src/pdf/spot-color-space.ts`의 로컬 `PROCESS_COLORANT_NAMES` 제거, `pdfx4/spot-color-registry.ts`는 core `PDF_PROCESS_COLORANT_NAMES`/`PDF_RESERVED_SPOT_NAMES`로, `artwork-spot-rewriter.ts`·`spot-raster-to-pdf.ts`도 core 프로세스 원색 상수로 통합(중복 Set/배열 0건 grep 확인). |
| WU-P7-06 (D-06) | ✅ 완료 | `packages/imaging/src/pdf/spot-color-space.ts` `getDeviceNArray`가 `hasProcess || hasOrder || hasSolidities`일 때 `/Subtype /NChannel`을 방출하도록 수정(별색 전용 + MixingHints도 NChannel, `/Process`는 process colorant 존재 시에만). `pdfx1a`는 기존대로 `/Subtype`·`/Process`·`/MixingHints` 모두 생략. `spot-color-space.test.ts`에 별색 2종 + solidities/printingOrder → NChannel·MixingHints·Process 부재, 힌트 없음 → DeviceN·MixingHints 부재 회귀 테스트 추가. `spot-color-registry.ts`는 기존부터 spot-only NChannel의 `/Process` 생략을 허용함을 확인. |
| WU-P7-10 (D-10) | ✅ 완료 | `packages/ui/src/lib/cmyk-to-rgb.ts` 헤더 JSDoc에 "화면 CSS 미리보기 전용, 인쇄 출력 색변환 미사용, `layout-element/src/engine/color-conversion.ts`와 동일 계약" 명시. `cmykToRgb` 채널을 0–255 양방향 클램프해 layout 계약과 일치. 신규 `cmyk-to-rgb.test.ts`에 CMYK 경계·범위 초과/음수 클램핑·RGB 경계·`cmykToHex` 4 tests 추가. |

#### 7.12.1 검증 결과 (2026122903 Core/Imaging/UI)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/core` | `cd packages/core && pnpm test` / `npx tsc --noEmit` | ✅ **13 files / 94 tests PASS**, tsc exit 0 |
| `@publix/imaging` | `cd packages/imaging && pnpm test` / `npx tsc --noEmit` | ✅ tsc exit 0, `spot-color-space.test.ts` **34 tests PASS**; 전체 34 files / 510 tests 중 **503 passed · 7 failed** — 실패 7건 전부 미변경 `src/color/icc-transform.test.ts`의 ImageMagick ICC 환경 의존 pre-existing failure |
| `@publix/ui` | `cd packages/ui && pnpm test` / `npx tsc --noEmit` | ✅ **3 files / 15 tests PASS** (신규 `cmyk-to-rgb.test.ts` 4), tsc exit 0 |
| `@publix/dtp-dto` (WU-P7-04 소비자) | `cd packages/dtp/dto && pnpm test` / `npx tsc --noEmit` | ✅ **16 files / 138 tests PASS**, tsc exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 7.13 Patch 7 후속 하드닝 로그 — 2026122904 (WU-P7-07/10 follow-up, Imaging/UI)

> **기준 커밋:** 메인 `44eb922b` / 서브모듈 `11cc85a`. Patch 7 이후 적대적 하드닝 검증에서 지적된 Imaging/UI 잔여 항목을 근본 해소했다.

| 항목 | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P7-07 후속 (spot-raster-to-pdf.ts:519) | ✅ 완료 | `packages/imaging/src/image/spot-raster-to-pdf.ts`의 `buildDeviceNColorSpace`에서 DeviceN 채널 순서(`colorantOrder`: 프로세스+별색)와 `/MixingHints /PrintingOrder`를 분리. 래스터 경로는 명시적 printing order 입력이 없으므로 factory에 `printingOrder`를 전달하지 않고 `/Solidities`만 알려진 경우 방출(ISO 15930-7 §6.4.3.4 기본값 합성 금지). `spot-raster-to-pdf.test.ts`에 MixingHints에 `/Solidities`는 있고 `/PrintingOrder`는 없음을 검증 추가. |
| WU-P7-10 후속 (rgbToCmyk 클램핑) | ✅ 완료 | `packages/ui/src/lib/cmyk-to-rgb.ts` `rgbToCmyk`가 입력 R/G/B를 0–255로 양방향 클램프해 `cmykToRgb` 계약과 일치. `cmyk-to-rgb.test.ts`에 범위 초과/음수 RGB 입력 클램핑 테스트 추가(15→16 tests). |

#### 7.13.1 검증 결과 (2026122904 Imaging/UI)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` 대상 테스트 | `cd packages/imaging && npx vitest run src/image/spot-raster-to-pdf.test.ts src/pdf/spot-color-space.test.ts` | ✅ **2 files / 49 tests PASS** (`spot-raster-to-pdf` 15, `spot-color-space` 34) |
| `@publix/imaging` 전체·타입체크 | `pnpm test` / `npx tsc --noEmit` | ⚠️ tsc exit 0; 전체 34 files / 510 tests 중 **503 passed · 7 failed** — 미변경 `icc-transform.test.ts`의 ImageMagick ICC 환경 의존 pre-existing failure 유지 |
| `@publix/ui` | `cd packages/ui && pnpm test` / `npx tsc --noEmit` | ✅ **3 files / 16 tests PASS**, tsc exit 0 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` / `git diff --name-only -- apps/cts packages/cts` | ✅ 출력 0줄 |

### 7.14 Patch 8 2차 교차 검증 결함 해소 로그 — 2026122905 (WU-P8-01~10, 14)

> **기준 커밋:** Patch 8 시작 메인 `14bca906` / 서브모듈 `11cc85a` → Layout 서브모듈 `a8ac520`. 37건 진성 결함 중 Core/Imaging/UI/Layout 관련 항목을 근본 해소했다.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P8-01 (E-H1) | ✅ 완료 | `color-references.ts`의 `collectAffectedMixedInkKeys`·`collectSwatchInternalReferences`·`normalizeColorSetEntries`에서 `entry === undefined` 스와치 엔트리를 skip해 `replaceColorInDocumentData`/`mergeColorsInDocumentData` 크래시 차단. `color-references.test.ts` undefined 엔트리 회귀 추가. |
| WU-P8-02 (E-H2) | ✅ 완료 | `color-resolver.ts` `get()`/`getCSSColor()`를 `_resolveCmyk`/`_resolveRgb` 재귀 해석으로 추출해 다단계 Tint 체인(예: 50%→50%=25%)·Tint of Mixed Ink·순환 tint를 해석. `color-resolver.test.ts`에 25% CMYK/HEX·MixedInk Tint·순환 종료 테스트 추가. |
| WU-P8-03 (E-M1, E-L5) | ✅ 완료 | `color-references.ts` `NON_SPOT_INK_KEYS`·`isProtectedSwatchName`에 `PDF_RESERVED_SPOT_NAMES`(All/None) 포함. `color-references.test.ts` 예약명 보호 및 inkManager 이관 차단 테스트 추가. |
| WU-P8-04 (E-M2) | ✅ 완료 | `cleanupMixedInkGroupsAfterReplacement` 추가: 프로세스 원색 치환 시 `type:"spot"`→`"process"` 재분류·동일 이름 중복 병합, 복합 CMYK 프로세스 스와치 치환 시 spot 잉크 제거, 유효 spot가 없는 `mixedInkGroup` 제거. `color-references.test.ts` 회귀 추가 및 기존 단일 spot 그룹 제거 기대값 갱신. |
| WU-P8-05 (E-M3) | ✅ 완료 | `_resolveEntry`가 명시적 `undefined` 스와치 항목을 시스템 스와치 폴백으로 통과시켜 `[Black]`/`[Registration]` 가림 해소. `color-resolver.test.ts` 테스트 추가. |
| WU-P8-06 (E-M4) | ✅ 완료 | `_resolveSpotBaseAndTint` 추가로 Mixed Ink의 Tint 체인 spot 성분도 최종 Base의 `spotName`·`alternate`·`solidity`·누적 tint를 보존. `color-resolver.test.ts` 테스트 추가. |
| WU-P8-07 (E-M5, E-L2) | ✅ 완료 | `document-normalize.ts` `normalizeInkManager`가 금지/자기 alias를 제외하고 `breakInkAliasCycles` 후 빈 엔트리를 제거. `overprint`/`strokeOverprint` 비불리언 값을 스타일·columnRule·border·lineStyle·note rule에서 정리. 신규 `document-normalize-ink.test.ts` 3 tests 추가. |
| WU-P8-08 (E-M6, E-M7) | ✅ 완료 | `paragraph-print.ts`·`text-frame-engine.ts`(+ 동일 폴백을 쓰는 `canvas.element.ts`·`column.element.ts`·`text-edit-controller.ts`·`note-text-controller.ts`)에서 명시적 outline/underline/breakline 색상이 있으면 본문 `colorTint`/`colorOverprint` 폴백을 차단하고 `effectiveTextStyle.outlineColor`를 화면 CSS/캐시 키에 복구. `firstFinite`/`firstDefinedBoolean`을 `paragraph-text-utils.ts` 공유 헬퍼로 통합. `spot-color-engine.test.ts`에 명시 색상/상속 회귀 추가. |
| WU-P8-09 (E-L1, E-L3) | ✅ 완료 | `image-engine.ts` 빈 `colorizeColor`를 `colorizeColorSpec` 미생성으로 가드. `PrintColorSpec` spot 변형(core·layout 양쪽)에 `overprintMode?: 0 \| 1` 추가, `color-resolver.ts`가 `overprint === true`일 때 `inkManager.defaultOverprintMode ?? 1`을 방출, `resolve-ink-plan.ts` spot 분기가 `spec.overprintMode`를 전달. 테스트 추가 및 기존 spot overprint 기대값 갱신. |
| WU-P8-10 (E-L4) | ✅ 완료 | `book-sync.ts` `buildValidColorNames`가 `INVALID_ALIAS_TARGETS` 색상 키를 제외하고, `planInkManager`는 `mergedInks` 키 존재 여부와 무관하게 금지 aliasTo를 제거하도록 가드 순서 수정(외부 placedSpotInks 보존 목적 주석 명시). `book-sync.test.ts` 2 tests 추가. |
| WU-P8-14 (P-M3) | ✅ 완료 | `imaging/src/color/icc-profile.ts`의 PDF/X-4 OutputIntent class를 `prtr` 전용으로 강화(prtr RGB matrix/TRC 허용)하고 `stamp-pdfx4.ts`의 `mntr` 예외 제거. sRGB 프리셋 파일 부재 폴백은 표준 sRGB matrix/TRC 바이트의 Device Class만 `prtr`로 패치해 ISO 15930-7 §6.4.2.1 준수를 유지. `icc-profile.test.ts`·`stamp-pdfx4.test.ts`·`validate-pdfx4.test.ts`·`output-intent-presets.test.ts` 갱신 및 mntr/spac 거부 테스트 추가. |

#### 7.14.1 검증 결과 (Core/Imaging/DTP DTO)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/core` | `cd packages/core && npx tsc --noEmit` / `pnpm test` | ✅ **13 files / 94 tests PASS**, tsc exit 0 |
| `@publix/imaging` | `cd packages/imaging && npx tsc --noEmit` / `pnpm test` | ✅ tsc exit 0; `icc-profile.test.ts` **42 tests PASS**; 전체 34 files / 511 tests 중 **504 passed · 7 failed** — 실패 7건 전부 미변경 `icc-transform.test.ts`의 기존 ImageMagick ICC 환경 의존 failure |
| `@publix/dtp-dto` | `cd packages/dtp/dto && npx tsc --noEmit` / `pnpm test` | ✅ **16 files / 138 tests PASS**, tsc exit 0 |
| CTS 무변경 | `git diff --name-only -- apps/cts packages/cts` | ✅ 0줄 |
| `layout-element/dist` | `git ls-files packages/layout-element/dist` / 로컬 ignored `dist/` | ✅ 추적 0건; 로컬 ignored `dist/`(2026-12-28 07:20 잔존)는 Patch 8에서 생성·수정·커밋하지 않음(기존 잔존물). 클린 체크아웃/아카이브에는 부재 |

### 7.15 Patch 8.1 교차 검증 결함 해소 로그 — 2026122905 (WU-P8.1-07, ICC/OutputIntent)

> **기준 커밋:** Patch 8.1 시작 메인 `1a712e73` / 서브모듈 `a8ac520` → Layout 서브모듈 `a50b0ff`.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P8.1-07 (MEDIUM) | ✅ 완료 | `packages/imaging/src/color/icc-profile.ts`에서 `prtr`/`RGB` matrix/TRC 예외를 제거해 ICC.1 §8.5의 `prtr` LUT 태그(`A2B*`/`B2A*`) 요구를 복원. `output-intent-presets.ts`에서 `fallbackToStandardSrgb`와 `mntr`→`prtr` 헤더 바이트 변조를 삭제해 `sRGB_IEC61966-2-1.icc` 부재 시 `PDF/X-4 output intent ICC file is missing for preset "srgb-iec61966-2-1"`로 fail-closed. `stamp-pdfx4.ts`의 OutputIntent 오류 라벨을 `prtr/<색공간>`으로 통일(`prtr/CMYK`, `prtr/RGB`, `prtr/Gray`). `icc-profile.test.ts`에 prtr/RGB matrix-only 거부 테스트 추가, `output-intent-presets.test.ts`를 누락 fail-closed + 유효 prtr/RGB LUT 픽스처 로드 검증으로 갱신, `stamp-pdfx4.test.ts`에 `prtr/RGB` 오류 문구 검증 추가, `render-pdf-pdfx4.test.ts`는 유효 prtr/RGB LUT 픽스처를 임시 ICC 디렉터리에 제공하도록 갱신. |

#### 7.15.1 검증 결과 (Core/Imaging/UI)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` | `cd packages/imaging && pnpm typecheck` / `pnpm test` | ✅ typecheck exit 0; `icc-profile.test.ts` **43 tests PASS**; 전체 34 files / 512 tests 중 **505 passed · 7 failed** — 실패 7건 전부 미변경 `src/color/icc-transform.test.ts`의 기존 ImageMagick ICC 환경 의존 failure |
| `@publix/core` | `cd packages/core && pnpm test` | ✅ **13 files / 94 tests PASS** |
| `@publix/ui` | `cd packages/ui && pnpm test` | ✅ **3 files / 16 tests PASS** |
| CTS 무변경 | `git diff --name-only -- apps/cts packages/cts` | ✅ 0줄 |

### 7.16 별색 교차 검증 Patch 8.2 로그 — 2026122906 (WU-P8.2-07 별도 PR 분리)

> **기준 커밋:** Patch 8.2 시작 메인 `04d06f29` / 서브모듈 `a50b0ff` → Layout 서브모듈 `c1f4b4a`. Core/ACB/Imaging 코드 변경은 없다.

| WU | 상태 | 구현/처리 내역 |
| --- | --- | --- |
| WU-P8.2-07 (LOW) | ⏭ **별도 PR 분리 (본 패치 미수정)** | `apps/cts`·`packages/cts` 무변경 원칙에 따라 `apps/cts/pdf-gen/docs/press-pdf-generation.md:1913`, `:2081`의 구 `srgb-iec61966-2-1` 폴백 설명은 본 코드 커밋에서 수정하지 않는다. 별도 문서 PR에서 `icc/sRGB_IEC61966-2-1.icc`(유효한 `prtr` RGB LUT) 필수 및 파일 부재 시 fail-closed 정책으로 동기화한다. 본 패치 CTS 변경 0줄 확인. |

#### 7.16.1 검증 결과 (Core/ACB/Imaging/CTS)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/imaging` typecheck | `pnpm --filter @publix/imaging typecheck` | ✅ exit 0 |
| `@publix/imaging` 테스트 | `pnpm --filter @publix/imaging test` | ⚠️ 전체 34 files / 512 tests 중 **505 passed · 7 failed** — 실패 7건 전부 미변경 `src/color/icc-transform.test.ts`의 기존 ImageMagick ICC 환경 의존 pre-existing failure |
| `@publix/pdf-renderer` 테스트 | `pnpm --filter @publix/pdf-renderer test` | ✅ **77 files / 967 passed · 1 skipped** |
| `@publix/pdf-renderer` typecheck | `pnpm --filter @publix/pdf-renderer typecheck` | ⚠️ **미검증(차단)** — 이전 단계 잔존 ignored `packages/layout-element/dist`의 stale 타입 누락으로 **84 errors** 지속(본 패치 신규 오류 0; Vitest alias 소스 실행은 통과). 계획 불변식상 `dist/` 생성 금지 |
| CTS 무변경 | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts` | ✅ 0줄 |

### 7.17 별색 교차 검증 Patch 9 로그 — 2026-12-29

기준은 `publix 0239599`와 `layout-element 61b9b4c`다.

| 작업 | 결함 | 구현 및 회귀 확인 |
| --- | --- | --- |
| WU-P9-05 | M-15, L-2, L-3 | 시스템 스와치의 잉크 유형, 솔리디티, Lab, 외부 연결 속성을 정규 정의와 비교한다. 혼합 잉크는 확인된 별색 참조만 유효 성분으로 센다. 별색 분류는 예약 이름을 제외하고 참조 그래프를 순환 가드와 함께 탐색한다. `color-swatch-graph.test.ts` 35건 통과. |
| WU-P9-06 | H-13 | PDF/X-1a 별색 래스터의 출력 채널을 8-bit로 반올림하고 알파를 백지 위 잉크량에 반영한다. PSD와 associated-alpha TIFF의 실제 이미지 스트림에서 샘플과 `/SMask` 부재를 확인했다. PDF/X-4의 16-bit 원본 샘플과 마스크도 확인했다. |
| WU-P9-08 | M-12, L-5 | DeviceN의 `/All`과 `/None`을 거부한다. 공용 PDF 이름 이스케이퍼는 새 문자열에 UTF-8을 사용하고, 스탬퍼가 기존 카탈로그에서 읽은 이름 바이트는 그대로 이스케이프한다. 예약어와 한글 이름의 정확한 바이트를 테스트했다. |

`@publix/core` 전체 96건, Imaging 대상 88건 및 두 패키지 타입체크가 통과했다. Imaging 전체 실행은 511건 통과, `icc-transform.test.ts`의 Lab↔CMYK 수치 검사 7건 실패였다. 기준 커밋의 동일 테스트를 별도 경로에서 실행해 같은 7건의 실패를 재현했다. 최종 게이트의 상태는 [PDF 출력·평탄화 설계](./2026122804_SPOT_COLOR_03_PDF_OUTPUT_AND_FLATTEN_PLAN.md)에 기록했다.

#### 7.17.1 ICC Lab 채널 인코딩 후속 수정 — 2026-12-29

ImageMagick 7.1.2-38 Q16-HDRI의 LittleCMS ICC 경로는 Lab 채도를 정규화한 부호 있는 값으로 교환한다. 기존 구현은 중립점이 항상 양자 범위의 중앙이라고 가정하고 부호 없는 16비트 RGB 버퍼를 Lab으로 재해석했다. 입력에서 중립점이 틀어졌고, 출력에선 음수 채도가 잘리고 약 127.5의 편차가 생겼다. 예를 들어 CMYK 빨강의 `a*`는 기준 71.0623에 대해 기존 −56.4397, 수정 후 약 71.0625였다. [ImageMagick ICC Lab 표현 논의](https://github.com/ImageMagick/ImageMagick/issues/7724)

`icc-transform.ts`는 알려진 sRGB 백색과 시안을 D50 Lab으로 변환해 현재 ICC 브리지의 채도 중립점과 음수 보존을 처음 한 번 확인한다. Lab 입출력에 32-bit 부동소수점을 사용하고, 단색과 래스터 평면이 같은 인코딩과 배치 변환을 사용한다. 출력 CMYK의 16-bit 샘플과 렌더링 인텐트, 흑점 보정은 기존 계약을 따른다. 알 수 없는 채널 형식은 명시적으로 실패한다.

LittleCMS 기준으로 음수 채도와 16-bit 유채색 Lab 평면 회귀를 추가했다. ICC 30건, Imaging 전체 520건과 타입체크, PDF 렌더러 972건이 통과했다. PDF 렌더러에는 기존 건너뜀 1건이 있다.

검증 명령은 저장소 루트에서 실행했다.

```sh
pnpm --dir packages/imaging exec vitest run src/color/icc-transform.test.ts
pnpm --dir packages/imaging test
pnpm --dir packages/imaging typecheck
pnpm --dir packages/pdf-renderer test
```

### 7.18 별색 교차 검증 Patch 9.1 로그 — 2026-12-29 (WU-P9.1-01~03, 08)

> **기준 커밋:** 메인 `0b2fece6` / 서브모듈 `09bcdcd` → 서브모듈 `1fb9183`. 로컬 ImageMagick: `7.1.2-38 Q16-HDRI x86_64` (`Features: ... HDRI ...`).

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-P9.1-01 (MEDIUM, M9-1 Part 1) | ✅ 완료 | `packages/imaging/src/color/icc-transform.ts`에 `MagickLabTransportMode`·`MagickBuildInfo`·`parseMagickVersionInfo()`·`detectMagickBuildInfo()` 추가. `execMagick(['-version'])` 결과를 모듈 스코프 promise에 1회 캐시하고 실패 시 `magickBuildInfoPromise`를 reset; 감지 결과를 `logger.debug`로 1회 기록. `icc-transform.test.ts`에 HDRI Q16, non-HDRI Q16(Features HDRI 없음), Features HDRI, ImageMagick 6.9 Q16 4종 파서 테스트 추가. |
| WU-P9.1-02 (MEDIUM/LOW, M9-1 Part 2, L9-4) | ✅ 완료 | `LAB_FLOAT_PIXEL_BYTES=12` / `LAB_Q16_PIXEL_BYTES=6`·`LAB_FLOAT_RAW_ARGS`·`LAB_Q16_RAW_ARGS` 분리, `LabTransportConfig` 기반 `getLabTransportConfig`로 프로브 일원화. HDRI는 기존 32-bit float 경로 유지, non-HDRI `q16-integer`는 16-bit big-endian 정수 경로(`encodeLabInput`·`decodeLabOutput`·`runLabToCmykBatch`·`transformCmykToLabWithIcc`·`transformLabPlanesToCmykWithIcc` 모두 config 분기)로 전환. q16 인코딩에서 `clamp(..., 0, 1)`로 `lab.a=-128`의 `-0.00196` 언더플로우를 차단. HDRI float 및 Q16 integer 라운드트립(경계 `a=-128, b=127`) 테스트 추가. 실제 로컬 실행은 HDRI 경로로 검증했고 non-HDRI 실기 바이너리는 없어 Q16 런타임은 순수 파서/인코딩·디코딩 라운드트립으로 검증했다(정직한 한계). |
| WU-P9.1-03 (LOW, L9-5) | ✅ 완료 | `packages/imaging/src/image/spot-raster-to-pdf.ts`의 pdfx1a RGB/Lab associated alpha 무조건 throw 제거. RGB/Lab+associated alpha일 때 베이스 3평면과 spot 평면을 straight 복사본으로 복원(RGB/Lab `alpha=0`은 paper/neutral, Lab chroma는 `mid + (v-mid)*max/a` 클램프) 후 ICC CMYK 변환, 변환된 CMYK·spot 평면 전체에 `buildInterleavedSamples(..., unpremultiply=false, flattenToPaper)`를 일관 적용해 백지 합성. `spot-raster-to-pdf.test.ts`에 PDF/X-1a `rgb`/`lab` associated-alpha 테스트 추가(alpha=0 → 전 채널 0, alpha=0.5 → 8-bit 백지 합성, `/SMask` 부재 확인). 테스트 경로를 위해 internal `emitSpotRasterPdf` export 추가. |
| WU-P9.1-08 (LOW, L9-7) | ✅ 완료 | `packages/core/src/lib/color-swatch-graph.ts` `matchesSystemSwatch`가 `description`과 `bookRef`의 실제 필드(`bookId`·`bookName`·`code`·`acbVersion`)를 비교하도록 보강. `color-swatch-graph.test.ts`에 `[Black]`의 `description: 'hacked'` 및 `bookRef` 주입 시 `system-swatch-mutation` 검증 추가. |

#### 7.18.1 검증 결과 (Core / Imaging)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| ImageMagick 확인 | `magick -version` | ✅ `Version: ImageMagick 7.1.2-38 Q16-HDRI x86_64`, Features `Cipher DPC HDRI Modules OpenCL OpenMP(5.2)` |
| `@publix/core` | `pnpm --filter @publix/core typecheck` / `pnpm --filter @publix/core test` | ✅ typecheck exit 0, **13 files / 96 tests PASS** |
| `@publix/imaging` 대상 | `pnpm --filter @publix/imaging exec vitest run src/color/icc-transform.test.ts src/image/spot-raster-to-pdf.test.ts` | ✅ ICC **35 tests PASS**, spot-raster **21 tests PASS** |
| `@publix/imaging` 전체/typecheck | `pnpm --filter @publix/imaging test` / `pnpm --filter @publix/imaging typecheck` | ✅ **34 files / 527 tests PASS**, typecheck exit 0 |
| `@publix/pdf-renderer` 테스트 | `pnpm --filter @publix/pdf-renderer test` | ✅ **77 files / 972 passed · 1 skipped** |
| 루트 타입체크 | `pnpm -r typecheck` | ⚠️ **실패(기존 환경 차단)** — `packages/layout-element/dist` 부재로 `pdf-renderer`/`layout-editor`가 `layout-element`·`layout-element/engine`·`layout-element/react` 배포 선언을 찾지 못해 866개 `error TS` 발생. `layout-element`/`core`/`imaging` 패키지 단위 typecheck는 모두 exit 0이며 `dist/`는 계획 불변식에 따라 생성하지 않음 |
| CTS 무변경 | `git diff --name-only 0b2fece..HEAD -- apps/cts packages/cts` (커밋 후) | ✅ 0줄 |

### 7.19 별색 교차 검증 Patch 9.2 로그 — 2026-12-29 (Core/ACB/Imaging 변경 없음)

> **기준 커밋:** 메인 `e3e3506c` / 서브모듈 `1fb9183` → 서브모듈 `b71eb4f`. Patch 9.2는 `pdf-flatten`(DEF-9.2-01), Layout(DEF-9.2-02), PDF Renderer 통합 테스트(DEF-9.2-03)만 변경했고 Core/ACB/Imaging 코드는 변경하지 않았다.

| 항목 | 상태 | 검증 결과 |
| --- | --- | --- |
| Core/ACB/Imaging 코드 | 변경 없음 | Core·Imaging 회귀를 전체 재실행해 통과 확인 |
| `@publix/core` | ✅ | `vitest` **13 files / 96 tests PASS**, `tsc --noEmit` PASS |
| `@publix/imaging` | ✅ | `vitest` **34 files / 527 tests PASS** (대상 `icc-transform.test.ts` + `spot-raster-to-pdf.test.ts` **56/56 PASS**), `tsc --noEmit` PASS |
| ImageMagick | ⚠️ 환경 한계 | 로컬 `magick -version`: `ImageMagick 7.1.2-38 Q16-HDRI`; non-HDRI Q16 바이너리는 설치되어 있지 않아 non-HDRI 실기 56건 교차 실행은 재수행하지 못함(HDRI 56/56 및 Q16 pure parser/encode/decode 테스트는 통과) |
| CTS 무변경 | ✅ | `git diff --name-only 0b2fece..HEAD -- apps/cts packages/cts` 0줄 |
| 전체 게이트 | 상세 | [PDF 출력·평탄화 설계](./2026122804_SPOT_COLOR_03_PDF_OUTPUT_AND_FLATTEN_PLAN.md) §6.18 및 [Layout 설계](./2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md) §6.11.8 참조 |

### 7.20 별색 교차 검증 Patch 9.3 로그 — 2026-12-29 (WU-9.3-01, 03~05, Imaging/Core)

> **기준 커밋:** 메인 `b16390ff` / 서브모듈 `b71eb4f`. Core/ACB 코드 변경 없음. 로컬 도구: Ghostscript `10.08.1`, ImageMagick `7.1.2-38 Q16-HDRI`, veraPDF `1.30.3`.

| WU | 상태 | 구현 내역 및 테스트 |
| --- | --- | --- |
| WU-9.3-01 (HIGH, DEF-9.3-01) | ✅ 완료 | `packages/imaging/src/pdf/spot-color-space.ts`에 `PS_DECIMAL_PLACES = 8`을 도입하고 `formatPsNumber`를 최대 소수 8자리·비지수 표기·`-0` → `0` 정규화로 교체해 Ghostscript `pdfi`/ISO 32000-1 Annex C.2 Type 4 실수 리터럴 호환성 확보. `spot-color-space.test.ts`에 8자리 상한·토큰 길이 ≤11 및 `-0`/sub-1e-8 정규화 회귀 테스트 추가. (계획서의 `program.not.toMatch(/[eE]/)`는 PostScript 키워드 `index`의 `e`를 오탐하므로 숫자 토큰에만 적용하도록 정직하게 보정.) |
| WU-9.3-03 (HIGH, DEF-9.3-02 공용) | ✅ 완료 | 신규 `packages/imaging/src/lib/gs-runtime.ts`: `resolveGsBin`(`GS_BIN` 지원), `parseGsVersion`, `isGsVersionAtLeast`, `MIN_PDFX_GS_VERSION 10.02.0`, `GS_VERSION_UNSUPPORTED_CODE = R-ARTWORK-GS-VERSION-UNSUPPORTED`, `detectGsVersion` (바이너리별 promise 캐시·실패 시 cache 삭제), `resetGsVersionCache`, `assertSupportedPdfxGsVersion` 구현. `lib/index.ts`에서 re-export. 신규 `gs-runtime.test.ts`로 파싱·버전 비교·`GS_BIN`·구버전/파싱불가 fail-fast·캐시·실패 후 재시도 검증. |
| WU-9.3-04 (HIGH, DEF-9.3-02 적용) | ✅ 완료 | `image-to-pdf.ts`가 하드코딩 `'gs'` 대신 `resolveGsBin()`을 사용하고, `pdfx4 !== undefined`인 EPS/PDF/legacy-AI Ghostscript 경로에서 임시 ICC 생성 전에 `assertSupportedPdfxGsVersion(gsBin)`을 호출해 GS < 10.02.0을 `R-ARTWORK-GS-VERSION-UNSUPPORTED`로 fail-fast. `image-to-pdf.test.ts` mock이 `--version` 프로브를 별도 처리(`gsVersionOutput` 기본 `10.08.1\n`, `mocks.calls` 미포함)하도록 갱신하고, GS 10.00.0 거부 + pdfwrite 0회 호출 및 `GS_BIN` 일관 사용 단위 테스트 2건 추가. |
| WU-9.3-05 (MEDIUM/HIGH, DEF-9.3-02/03) | ✅ 완료 | `image-to-pdf.integration.test.ts`가 `resolveGsBin()`·`parseGsVersion`·`isGsVersionAtLeast`로 GS 버전을 판정하고, GS >= 10.02.0에서 6개 PDF/X ICC 정규화 테스트를 실행(GS < 10.02.0에서는 정직하게 skip)한다. GS < 10.02.0 전용 fail-fast 실증 블록 추가. 인라인 이미지 색공간 단언은 ISO 32000-1 §8.9.7 Table 94 표준 약어 `/CMYK`와 `/DeviceCMYK`를 모두 허용. 로컬 GS 10.08.1에서 **6 passed · 1 skipped (구버전 가드)**. |

#### 7.20.1 검증 결과 (Core / Imaging)

| 항목 | 명령/범위 | 결과 |
| --- | --- | --- |
| `@publix/core` | `tsc --noEmit` / `vitest run` | ✅ exit 0, **13 files / 96 tests PASS** |
| `@publix/imaging` 타입 | `tsc --noEmit` | ✅ exit 0 |
| `@publix/imaging` 지정 6파일 | `vitest run gs-runtime.test.ts spot-color-space.test.ts image-to-pdf.test.ts spot-raster-to-pdf.test.ts psd-tiff-spot-parser.test.ts icc-transform.test.ts` | ✅ **6 files / 179 tests PASS** |
| `@publix/imaging` 전체 | `vitest run` | ✅ **35 files / 547 passed · 1 skipped** |
| `image-to-pdf` 통합 | `vitest run src/image/image-to-pdf.integration.test.ts` | ✅ **6 passed · 1 skipped** (로컬 GS 10.08.1 >= 10.02.0; 구버전 가드 실증은 skip) |
| 환경 정직성 | `gs --version` / `magick -version` | Ghostscript `10.08.1` (계획서의 10.00.0과 상이해 구버전 실기 실행은 불가; mock 단위 테스트로 fail-fast 검증), ImageMagick `7.1.2-38 Q16-HDRI`만 설치되어 non-HDRI 실기 재검증은 미수행 |
| CTS 무변경 | `git diff --name-only 0b2fece..HEAD -- apps/cts packages/cts` | ✅ 0줄 |

### 7.21 별색 교차 검증 Patch 10 로그 — 2026-12-29 (WU-10-01~22, Phase A/B/C/D/E)

> **기준선:** 메인 `3e4f7823` / 서브모듈 `packages/layout-element` `b71eb4f`. 최종 서브모듈 `a6bfc33` (2 commits: `497d125`, `a6bfc33`). 로컬 도구: Ghostscript `10.08.1`, ImageMagick `7.1.2-38 Q16-HDRI`, veraPDF `1.30.3`.

#### Phase A — `packages/layout-element` 서브모듈
| WU | 결과 | 구현/검증 |
| --- | --- | --- |
| WU-10-01 | ✅ | `paragraph-print.ts` `buildFootnotePrintParts`가 `[ist, fnEffText, fallbackTextStyle, fallbackInheritStyle]` 4단계로 외곽선 색/틴트/오프프린트/두께를 상속하고 `resolveTextRunPaintColor`·`resolveTextOutlineOverprint`(4번째 fallback 파라미터 확장)를 재사용. `paragraph-print.spot.test.ts` 추가. |
| WU-10-02 | ✅ | `firstNonEmptyColorName`(trim) 도입, 각주/본문 장식선 및 각주 규칙/컬럼 규칙의 빈 `colorName`이 K100으로 오염되지 않고 유효 텍스트 색/Tint/Overprint를 상속하도록 단일화. 장식선 명시 색상 시 상위 Overprint 누수 방지. |
| WU-10-03 | ✅ | `ColorResolver._isSpotInternal`을 `core`와 동일하게 `systemRole === undefined` + PDF 예약/프로세스 이름 차단으로 정합. `color-resolver.test.ts`에 systemRole 4종·예약 프로세스 회귀 추가. |
| WU-10-04 | ✅ | 신규 `engine/tint.ts` `clampTintPercent`/`clampUnitTint` (omit→100/1, 명시적 NaN/±Inf→0, finite clamp) 및 `image-engine.ts`·`color-resolver.ts`·`text-color-inheritance.ts` 적용. `clampUnitTint`가 unit 입력을 잘못 /100 하던 초기 구현을 core 테스트가 포착해 수정. |
| WU-10-05 | ✅ | `resource/color-registry.ts` 인라인 hex 파싱을 기존 `hexToRgb`로 교체; `paragraph-print.ts`·`table-engine.ts` 하드코딩 K100을 `DEFAULT_COLOR_CMYK`로 통합; `color-references.ts` `NON_SPOT_INK_KEYS` 중복 제거(실제 소유 파일은 core가 아닌 layout-element), `document-normalize.ts` `master.textStyle` 정리 경로 추가. |
| Phase A 게이트 | ✅ | DOM-free exit 0, `layout-element` tsc 0, 전체 **126 files / 1,398 tests PASS**. 서브모듈 커밋 `497d125`, `a6bfc33`. |

#### Phase B — `packages/core`
| WU | 결과 | 구현/검증 |
| --- | --- | --- |
| WU-10-03 (core) | ✅ | `color-swatch-graph.ts` `isSpotEntry`에 `systemRole === undefined` 및 PDF 예약/프로세스 이름 차단을 정합. |
| WU-10-04 (core) | ✅ | `cmyk-percent.ts`에 `clampTintPercent`/`clampUnitTint` SSOT 공개 + JSDoc 3규칙 명시; `cmyk-percent.test.ts` 및 `cross-package-ssot-parity.test.ts` 추가. (계획서의 core `color-conversion.ts`/`lab-conversion.ts`/`color-references.ts`/`document-normalize.ts`는 실제 저장소에 layout-element 경로만 존재해 해당 실파일에 적용함.) |
| WU-10-06 | ✅ | `validateSwatchGraph`가 `Cyan/Magenta/Yellow/Black` 프로세스 예약어를 별색 이름으로 거부(`reserved-spot-name`), 6개 예약어·systemRole·비유한 tint 파리티 테스트 추가. `color-references.ts`/`document-normalize.ts` 중복·순회는 Phase A에서 실제 파일에 반영. |
| Phase B 게이트 | ✅ | core tsc 0, **14 files / 101 tests PASS**. |

#### Phase C — `packages/imaging` / `packages/pdf-renderer` (WU-10-04 renderer 포함)
| WU | 결과 | 구현/검증 |
| --- | --- | --- |
| WU-10-04 (renderer) | ✅ | `resolve-ink-plan.ts` `clampTint`를 `@publix/core` `clampTintPercent` 재사용으로 교체. |
| WU-10-07 | ✅ | `spot-color-space.ts` `/Process /Components`를 항상 `[/Cyan /Magenta /Yellow /Black]` 4원소로 출력. `spot-color-registry.ts`는 모든 `/DeviceN /Process`에서 Components를 검증하고 DeviceCMYK/DeviceGray/DeviceRGB/CMYK-ICCBased별 길이·정확한 순서를 ISO 32000-1 §8.6.6.5 Table 72 오류로 보고. `spot-color-space.test.ts`·`spot-color-registry.test.ts` 회귀 및 규격 위반 테스트 추가. |
| WU-10-08 | ✅ | `artwork-spot-rewriter.ts` `to-process` `cs`/`CS`에서 100% tint 초기 `k`/`K`를 즉시 출력(Table 74); 활성 리라이트 상태에서 `sc`/`SC`는 명시적 오류. 테스트 2건 추가. |
| WU-10-09 | ✅ | `icc-transform.ts` `transformRgbPlanesToCmykWithIcc`에 `-define profile:highres-transform=true` 추가; `icc-transform-rgb-args.test.ts`의 `execFile` mock으로 인자 검증. |
| WU-10-10 | ✅ | PSD IRB `0x040F`, TIFF tag `34675` 임베디드 ICC 파싱 및 RGB/Gray 별색 대체색을 `transformRgbToLabWithIccSync`(ImageMagick/LCMS, fail-closed)로 변환. Book Color(id>=10)는 `UnsupportedSpotColorSpaceError` + 구조화 `diagnostic { code:'unsupported-color-space-id', unsupportedColorSpaceId, channelName }`로 표면화. 테스트 추가. |
| WU-10-11 | ✅ | `render-pdf.ts` `drawBorderTextItems` targetColorSpace를 `x4?.context.outputIntentColorSpace ?? ink?.targetColorSpace`로 통일; `print-marks.ts` 문서 `colorRegistry` 재사용 테스트(PM-10) 추가. |
| WU-10-12 | ✅ | 신규 `ink-plan/process-colorants.ts` SSOT; Rewriter가 ExtGState `/SMask /G`와 페이지 `/Annots /AP /N|/R|/D`(상태 dict 포함) 재귀 리라이트; Image XObject identity mapping 시 기존 ColorSpace 유지; 1/2/4-bit packed row 및 `/Decode` 선형 디코드 지원; 인라인 이미지 DeviceN은 기존 `checkDeviceNColorSpace` 전체 경로 유지; `spot-raster-to-pdf.ts` PDF/X-1a 16-bit alpha flatten 출력을 16-bit로 보존(관련 기대값 갱신); 7개 draw helper와 텍스트/이미지 경로에 `explicitKnockout`(`/op false /OP false`) 추가. |
| Phase C 게이트 | ✅ | imaging tsc 0, **36 files / 550 passed · 1 skipped**; renderer tsc 0 (`layout-element/dist` 빌드 산출물 필요), **77 files / 980 passed · 1 skipped**. (이전 WU-10-19 변경으로 구 Lab 실패 테스트 기대값을 변환 성공으로 갱신한 항목은 Phase D 로그 참조.) |

#### Phase D — `packages/pdf-flatten` C++
| WU | 결과 | 구현/검증 |
| --- | --- | --- |
| WU-10-19 | ✅ | `ColorManager`에 `LabToCmyk`/`CalGrayToCmyk`/`CalRgbToCmyk`(XYZ 경로)/`IccBytesToCmyk`(1/3/4ch, CMYK double 0..100 입력·출력 보정) 추가, 생성자 Lab transform 실패 시 `ok()==false`, `RewriteConstantFill` 즉시 fail-fast. `NormalizeSeparationArrayString`/`NormalizeDeviceNArrayString`가 Lab/CalGray/CalRGB/ICCBased Type-2 대체색공간을 DeviceCMYK로 변환. `color_manager_test` Lab/CalGray/CalRGB/ICCBased 및 `pdf_rewriter_test` Lab Separation 변환 테스트 추가(통과). 기존 audit의 Lab 실패 기대 테스트들은 Patch 10 변환 계약에 맞게 갱신. |
| WU-10-13 | ✅ | `DocumentContainsSpotColor` 기반 `must_convert_spots`로 불투명 페이지 fast-path 우회; convert-to-process에서 모든 오브젝트 `/Resources /ColorSpace`의 미사용/잔존 Separation·DeviceN 엔트리 prune 및 잔존 시 fail-closed. opaque spot fixture와 미사용 spot 리소스 테스트에서 출력 `/Separation`·`/DeviceN` 0건 확인. |
| WU-10-14 | ✅ | `/BM` 단일/배열 처리, `Normal`/`Compatible`를 기본 블렌드로 인식; `Normal + ca/CA<1`은 알파 베이킹, 비-Normal + ca/CA<1은 `RewriteStream.unsupported=true`로 래스터화. 단위 테스트 추가. |
| WU-10-15 | ✅ | `RasterizeSpotNChannelNative`의 Render/Zlib/DeviceN 생성 실패에 구체적 `error_out` 설정; preserve 모드에서 `RasterizeCmykNative` 무음 폴백 제거(defense-in-depth). 전체 페이지에서 tiffsep spot plate 0개는 fail-closed, 부분 dirty-bbox에서만 spot 잉크가 없는 경우 CMYK 부분 래스터 허용(기존 partial-raster 회귀 유지). |
| WU-10-16 | ✅ | preserve 모드에서만 RGB PaintObj/TextRun을 OutputIntent ICC로 CMYK 사전 변환해 `preserve_nchannel` 전역 강등 방지; 비분리 블렌드 DeviceN 객체만 국소적으로 process 변환해 무관한 불투명 별색 벡터 보존. preserve RGB+spot 테스트에서 `/KeepSpot` 보존 확인. (비-preserve RGB는 기존처럼 래스터화해 shading 회귀 방지.) |
| WU-10-17 | ✅ | `Region`에 `overprint`/`overprint_mode` 추가, `FlattenRegions`가 불투명·비합성 최상위 객체에서 전파하고 동일색 병합 키에 포함; `WriteVectorWithResources`/`WriteVector`가 `/PF_OP1`·`/PF_OP0`/`/PF_OP_OFF gs`를 등록·출력(말미 overprint 상태도 OFF로 종료). 단위 테스트 통과. |
| WU-10-18 | ✅ | `NormalizeInlineColorSpaces`에 `/Pattern` 분기 추가: `[/Pattern]` 통과, `[/Pattern <base>]` 재귀 검증·정규화, DeviceRGB/Lab/CalRGB/CalGray/ICCBased base 거부, `[/Pattern /DeviceCMYK]` 보존. 테스트 추가. |
| WU-10-20 | ✅ | `pdf_dom.cpp`가 Shading/Pattern을 포함한 모든 ExtGState 유사 dict(및 `/ExtGState`)를 스크러빙; `native_cmyk_raster.cpp` `eff_icc` 빈값 fail-closed; `/DN<k>` 충돌을 실제 top-level key 파서로 검사; `ShadingUse` `overprint_mode` 캡처·상수 shading 승격 전파; PDF/X-1a 금지 필터 `/JPXDecode`/`/JBIG2Decode`/`/Crypt` fail-closed; `compress2` `uLong` 오버플로우 가드. |
| Phase D 게이트 | ✅ | `cmake --build` 성공, `ctest` **13/13 PASS**, `bash test/run-tests.sh` exit 0 (Group A-E, WU-13 20-scenario PASS, ALL 42 AUDIT-FIX REGRESSION CHECKS PASSED). |

#### Phase E — WU-10-21 / WU-10-22
| WU/GATE | 결과 | 내역 |
| --- | --- | --- |
| WU-10-21 | ✅ | `@publix/imaging` `detectGsVersionSync` 추가(동일 `resolveGsBin`/`parseGsVersion`/`isGsVersionAtLeast`/`MIN_PDFX_GS_VERSION` 재사용). 4개 파일 8개 테스트(`artwork-spot-rewriter` 2, `render-pdf-spot-separation.integration` 2, `render-pdf-pdfx4` 1, `render-pdf-pdfx1a.integration` 3)를 `it.skipIf(!gsSupportsPdfxIcc)`로 정식 게이팅. 로컬 GS 10.08.1에서 8건 모두 실행·통과. |
| GATE-01 | ✅ | DOM-free exit 0 |
| GATE-02 | ✅ | layout tsc 0 / 1,398 tests PASS |
| GATE-03 | ✅ | core tsc 0 / 101 tests PASS |
| GATE-04 | ✅ | imaging tsc 0 / 550 passed · 1 skipped (GS 10.08.1에서 구버전 가드 통합 1건 명시적 skip) |
| GATE-05 | ✅ | renderer tsc 0 / 980 passed · 1 pre-existing skipped (`layout-element/dist` 빌드 산출물로 typecheck 수행; ignored/untracked) |
| GATE-06 | ✅ | pdf-flatten CMake build + ctest 13/13 + run-tests.sh exit 0 |
| GATE-07 | ✅ | `git diff --stat apps/cts packages/cts` 0줄 |
| GATE-08 | ✅ | 서브모듈 `layout-element` clean(`a6bfc33`), 메인 의도 파일만 변경 후 단일 커밋. 빌드 산출물(`layout-element/dist`, `pdf-flatten/build`, 복원된 ignored `potrace-wasm/dist`)은 git에 추적되지 않음. |

### 7.22 별색 패치 10.1 핫픽스 로그 — 2026-12-29 (WU-10.1-01~14)

> **기준선:** 메인 `828b043` / 서브모듈 `a6bfc33`. 최종 서브모듈 `be083fb` (`4998c64`, `be083fb`), 메인 후속 커밋에 포인터 갱신.

#### Phase A/B — 교차 SSOT 및 columnRule paint
| WU | 결과 | 구현/검증 |
| --- | --- | --- |
| WU-10.1-01 (`DEF-10.1-L3`) | ✅ | `layout-element/src/engine/paragraph-print.ts`의 `columnRules`가 `explicitRuleColor = firstNonEmptyColorName(seg.color)`로 명시 색상 여부를 먼저 판정하고, 명시 색상이 있으면 `seg.tint`/`seg.overprint` 미지정 시 100/undefined를 유지하도록 수정. `paragraph-print.spot.test.ts`에 (a) color 미지정/빈 문자열이면 본문 tint 40/overprint true 상속, (b) 본문과 같은 색상명을 명시하면 tint 100/overprint undefined 유지 테스트 추가. DOM-free PASS, layout tsc 0, **126 files / 1,400 tests PASS**. 서브모듈 커밋 `4998c64`. |
| WU-10.1-02 (`DEF-10.1-M1`) | ✅ | `core/src/lib/cross-package-ssot-parity.test.ts`가 `@layout-engine/color-resolver.js`·`@layout-engine/tint.js`를 **실제 layout-element 소스**로 import하도록 승격 (`core/vitest.config.ts`의 `@layout-engine`/`@` alias, `core/tsconfig.json`은 NodeNext 유지, `layout-engine-parity.d.ts`는 테스트 호출 타입 계약만 선언). 6종 예약어/프로세스명, systemRole 4종, tint percent/unit 입력 전체를 core ↔ layout 실제 반환값으로 교차 대조. 교차 테스트가 layout `_resolveBasePrintSpec`/`_resolveSpotBaseAndTint`가 `systemRole: "black"`을 별색으로 처리하는 실제 드리프트를 발견해 `systemRole !== undefined`로 수정하고 서브모듈 커밋 `be083fb`로 분리. core tsc 0, **14 files / 101 tests PASS**. |
| Phase A/B 게이트 | ✅ | G-01 DOM-free exit 0; G-02 layout 1,400 tests PASS; G-03 core 101 tests PASS; `apps/cts`·`packages/cts` diff 0. |

#### Phase C — imaging/pdf-renderer
| WU | 결과 | 구현/검증 |
| --- | --- | --- |
| WU-10.1-03 (`DEF-10.1-C3`) | ✅ | `transformRgbToLabWithIccSync`를 `%[fx:...]` 텍스트 파싱에서 **기존 async Lab raw 파이프라인의 동기 미러(`getLabTransportConfigSync`) + `decodeLabOutput` SSOT**로 교체. raw big-endian 16-bit/HDRI float Lab 출력의 `chromaOffset` 감산이 적용되어 중립 회색/빨강/파랑의 Lab 크로마 바이어스 제거. 신규 `icc-transform-rgb-lab.test.ts`: 중립 gray(128) `|a|,|b|<1.5`, red `a≈80,b≈67`, blue `b<-80` 실 ImageMagick 테스트 PASS. |
| WU-10.1-04 (`DEF-10.1-M2`) | ✅ | `readPsdMetadata`의 듀오톤 분기에서 `parseDuotoneBlock(colorModeData, irb.iccProfile)`로 IRB 0x040F 임베디드 ICC 전달. RGB 대체색 + embedded ICC 듀오톤 PSD에서 `readSpotRasterMetadata`와 `parsePsdSpotRasterBytes`의 Lab 대체색이 정확히 동일하며 unprofiled `srgbToLabD50` 폴백과 다름을 검증. |
| WU-10.1-05 (`DEF-10.1-L1`) | ✅ | `handleImageXObject` identity 분기에서 `getDeviceNArray` 정규 배열과 `pdfValuesEqual` 비교 후 비정규 `/Process /Components`/`Colorants`만 교체하고 픽셀은 재인코딩하지 않음. 비교 빌드 중 임시 등록된 Separation/tint 객체는 `context.delete`로 제거해 unchanged 시 객체 수 불변. 또한 `computeDeviceNRebuild`가 process subset을 보존(`hasConvert`일 때만 4채널 확장)하고 `newChannels = rebuild.colorants.length`로 정합해 literal `[/DeviceN [/Cyan /SpotA]]` identity image가 pixel 재인코딩 없이 4원소 Process Components로 교체되도록 함. 테스트 2건 추가. |
| WU-10.1-06 (`DEF-10.1-L2`) | ✅ | `spot-color-registry.ts` `/Process /Components` 검증을 ISO 32000-1 Table 72 계층으로 정교화: 필수 count(DeviceCMYK=4/RGB=3/Gray=1/ICCBased `/N`), PDF Name/중복 금지, DeviceN `names`의 process colorant 존재 검사. 표준 CMYK 4원소가 모두 있으면서 순서가 뒤바뀐 경우만 순서 오류로 차단하고 커스텀 4원소 프로세스명은 허용. `Process`에 선언된 커스텀 이름을 process colorant로 분류. `spot-color-registry.test.ts`에 custom 4원소 PASS/부분 count FAIL/표준 순서 뒤바뀜 FAIL/missing process FAIL 테스트 추가; 기존 RGB wrong-name 테스트는 새 계약에 맞게 wrong-length 케이스로 조정. |
| Phase C 게이트 | ✅ | G-04 imaging tsc 0 / **37 files / 554 passed · 1 skipped**; G-05 renderer tsc 0 / **77 files / 983 passed · 1 skipped**; GS 10.08.1에서 게이팅 8건 실행·통과. |

### 7.23 별색 패치 10.2 최종 핫픽스 로그 — 2026-12-29 (WU-10.2-01~05)

> **기준선:** 메인 `ab007e96` / 서브모듈 `be083fb` (본 패치 10.2 서브모듈 변경 없음).

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-10.2-01 (`DEF-10.2-H1`) | ✅ | `artwork-spot-rewriter.ts`의 `RewriteState`에 `factoryOptions` (`printingOrder`/`solidities`/`profile`)를 보관. `pdfValuesEqual`에 선택적 4번째 인자 `docB = docA`를 추가하고 `deref(docA, …)`/`deref(docB, …)` 및 모든 PDFArray/PDFDict/PDFRawStream 재귀 호출에 양쪽 문서를 전달하도록 수정. `handleImageXObject` identity 비교에서 `beforeRefs`·`context.delete` 롤백을 완전히 제거하고, `PDFDocument.create()` scratch 문서 + `createPdfColorSpaceFactory(scratchDoc, state.factoryOptions)`로 무부수효과 비교 수행. 동일 문서에서 기존 정규 이미지 비교 후 두 번째 SpotA 이미지를 처리하는 회귀 테스트(`keeps the separation cache valid...`) 추가 및 reload 검증 통과. |
| WU-10.2-02 (`DEF-10.2-L1`) | ✅ | `spot-color-registry.ts` `/Process /Components` 표준 순서 검증을 공통 `standardOrder` 테이블로 대칭화: `DeviceCMYK` `[Cyan/Magenta/Yellow/Black]` + `DeviceRGB` `[Red/Green/Blue]`; 두 공간 모두 커스텀 프로세스명은 허용하되 DeviceN `/Names`의 프로세스 이름은 `/Components`에 존재해야 함. `DeviceRGB` 순서 위반/정상/커스텀 테스트 추가. |
| WU-10.2-05 게이트 | ✅ | G-01 DOM-free exit 0; G-02 core tsc 0 / **14 files / 101 tests PASS**; G-03 renderer tsc 0 / **77 files / 985 passed · 1 skipped**; G-04 CMake Release build + ctest **13/13 PASS**; G-05 Python 회귀 **46/46 PASS**; G-06 CTS diff 0 및 `/home/` grep 0. |
| Git | ✅ | 서브모듈 변경 없음(`be083fb` 유지), 메인 후속 커밋에 패치 반영. |

### 7.24 별색 패치 11 로그 — 2026-12-29 (WU-11-01~17 교차 패키지 핫픽스)

> **기준선:** 메인 `e93fa85d` / 서브모듈 `be083fb`. 최종 서브모듈 `c1c67db`, 메인 후속 커밋에 포인터 갱신.

#### Phase A/B — layout-element / core / imaging / pdf-renderer
| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-11-01 (`D11-04`) | ✅ | `colorizeGrayscalePixels`가 `clampTintPercent(tintPct)/100`을 사용하도록 수정(기존 `clampUnitTint`가 0–100 입력을 1%로 잘라 100% 고정 렌더). `image-engine.test.ts`에 50%/0%/100%/NaN/-10/150 케이스 추가. |
| WU-11-02 (`D11-10`) | ✅ | `mergeFrameLayoutFromMaster`에 `borderTint`/`borderOverprint`/`backgroundTint`/`backgroundOverprint`/`lineStyle` 동기화 추가; `lineStyle`은 얕은 참조 공유를 피해 복제하고 undefined 시 삭제. `master-ops.test.ts` 추가. |
| WU-11-03 (`D11-11`) | ✅ | 각주 글리프 채움을 `resolveTextRunPaintColor` SSOT로 통합; 외곽선 색상 미지정 시 `effectiveOlColorName = chOlColorName || chColName`로 `outlineColor`/`outlineColorSpec`이 동일 별색을 참조. `paragraph-print.spot.test.ts`에 별색 각주 외곽선 폴백/명시 색상 테스트 2건 추가. |
| WU-11-04 (`D11-12`) | ✅ | 순환 tint 체인 fallback이 `_resolveProcessSpec`을 호출해 overprint/overprintMode를 보존. `isValidMixedInkSpotComponent` 헬퍼를 layout(`color-resolver.ts` export → `isSpot`/`color-references`)과 core(`color-swatch-graph.ts` export → `isSpotSwatch`)에 동일 계약으로 구현해 중첩 mixed-ink를 비허용(SSOT parity). layout/core 테스트 추가. |
| WU-11-05 (`D11-13`) | ✅ | `tint.ts`에 `normalizeOptionalTint` 추가(undefined→undefined, non-finite→0, 100/>100→undefined, [0,100)→값). `utils/normalize-tint.ts`, `frame-engine.ts`, `image-engine.ts`, `document-normalize.ts`의 style/columnRule/image/table/cell/frame/lineStyle/note tint 경로를 헬퍼로 통일. explicit 100 override 보존이 필요한 style 레이어는 `stripDefaultTint` 옵션으로 기존 계약 유지. DOM 비유한 테스트 기대값 갱신 및 tint/document-normalize/frame/image 테스트 추가. |
| WU-11-06 (`D11-16/17`) | ✅ | `firstTint`를 `paragraph-text-utils.ts`로 승격해 `text-frame-engine.ts`의 underline/breakline `firstFinite([...tint])` 8곳을 교체. `cleanupMixedInksAfterReplacement`가 `isValidMixedInkSpotComponent`를 사용하고, `collectAffectedMixedInkKeys`를 전이적 의존성까지 확장해 중첩 mixed-ink 정리. 중복 상수는 layout 독립 배포(서브모듈) 경계 때문에 런타임 의존을 만들지 않고 기존 parity 테스트로 1:1 계약 검증. |
| WU-11-07 (`D11-05`) | ✅ | `spot-raster-to-pdf.ts` PDF/X-1a flatten 샘플을 항상 8-bit로 양자화(`outBits/outBpc = 8`, 16-bit는 PDF/X-4에서만 유지). 테스트 기대값을 8-bit 샘플로 갱신. |
| WU-11-08 (`D11-06`) | ✅ | `buildGhostscriptPdfx4Args`: `profile==='pdfx1a'`이면 `-dCompatibilityLevel=1.3`, `preserveJpx=false` 강제. `image-to-pdf.test.ts`에 1.3/JPX false 테스트 추가 및 profile pdfx1a 비교 기대값 조정. |
| WU-11-09 (`D11-08`) | ✅ | TIFF Tag 333 `InkNames`의 프로세스 채널 오프셋을 `resolveTiffExtraInkName` 공통 헬퍼로 교정(spot/alpha 이름 모두 적용). CMYK+1 spot(IRB 이름 없이 DisplayInfo 대체색만 제공) 테스트에서 raster/metadata 모두 `PANTONE 185 C` 추출 확인. (IRB 대체색 자체가 없는 TIFF는 기존 fail-closed 계약 유지.) |
| WU-11-10 (`D11-07`) | ✅ | `handleShadingColorSpace` DeviceN에 `!rebuild.isIdentityMapping` fail-closed 가드 추가; 채널 수가 같아도 순서/틴트 재매핑이면 명시적 에러. 테스트 추가. |
| WU-11-11 (`D11-14/18`) | ✅ | 페이지 자원이 없어도 Annotation `/AP`를 빈 fallback scope로 처리; 정규 Separation/DeviceN 비교를 scratch 문서/팩토리로 수행해 불필요한 `changed`와 고아 tint/Separation 등록 방지. 두 회귀 테스트 추가. |
| WU-11-12 (`D11-19`) | ✅ | 저장소 전체 `toPdfTargetColor` 호출부 감사; JSDoc에 Gray/RGB 산술 변환이 비인쇄 화면/디버그 전용임을 명시하고 `allowUnprofiledFallback` 옵션 가드 추가(직접 호출 시 기본 fail-closed, 명시적 opt-in만 허용). 기존 Gray/RGB OutputIntent 계약을 유지하기 위해 draw helper/render emitter가 명시적으로 opt-in하도록 수정함(정직 비고 참조). 테스트 추가. |
| G-04/G-05 | ✅ | imaging tsc 0 / **38 files / 557 passed · 1 skipped**; renderer tsc 0 / **77 files / 988 passed · 1 skipped**. |
| 정직 비고 | ℹ️ | WU-11-12는 계획서의 “PDF/X 출력은 ICC 변환” 이상과 기존 Gray/RGB OutputIntent E2E 계약이 충돌하여, 직접 unprofiled 호출은 기본 차단하되 기존 draw/render 경로는 `allowUnprofiledFallback: true`를 명시적으로 넘겨 기존 테스트/동작을 보존함. 향후 ICC 동기 변환 경로가 생기면 이 opt-in을 제거해야 함. |

### 7.25 별색 패치 11.1 핫픽스 로그 — 2026-12-29 (WU-11.1-01~08)

> **기준선:** 메인 `b26dca12` / 서브모듈 `c1c67db`. 최종 서브모듈 `762605c`, 메인 후속 커밋에 포인터 갱신.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-11.1-01 (`P11.1-01`, MEDIUM) | ✅ | `text-frame-engine.ts` `normalizeColumnRule`이 `normalizeOptionalTint`를 사용하도록 교체(NaN/±Infinity → 0, 100/>100/undefined → 생략). 신규 `text-frame-column-rule.test.ts` 추가. |
| WU-11.1-02 (`P11.1-02`, LOW) | ✅ | `document-normalize.ts` `cleanStyleColorDefaults`의 상속 레이어(`stripDefaultTint: false`)에서 명시적 finite `>=100` tint를 `100`으로 보존(clamp된 명시 override). `document-normalize-ink.test.ts`에 colorTint 150 → 100 테스트 추가. |
| WU-11.1-03 (`P11.1-03`, LOW) | ✅ | `resolveTiffExtraInkName(inkNames, processChannels, extraIndex)`로 단순화하고 중복 분기/`InkSet=2`에서의 `inkNames[spotOrdinal]` 오폴백 제거; 3개 호출부 정리. `InkSet=2` + 선행 알파 + 잘린 InkNames에서 별색이 `Spot 1`로 폴백됨을 raster/metadata 양쪽에서 검증. |
| WU-11.1-04 (`P11.1-04`, LOW) | ✅ | `buildGhostscriptPdfx4Args`에서 `profile==='pdfx1a' && targetColorSpace==='RGB'`를 fail-closed throw. `image-to-pdf.test.ts` 회귀 추가. |
| WU-11.1-05 (`P11.1-05`, LOW) | ✅ | `isCanonicalSeparationEqual` 헬퍼를 추출해 `handleColorSpaceArray`와 `handleShadingColorSpace`의 `/Separation` 비교가 공유하도록 통합. Shading `/Separation`은 scratch 문서에서 비교 후 동일하면 `canonicalSeparationRef`/등록을 하지 않아 고아 객체와 불필요한 `changed` 제거. 기존 canonical Shading 테스트에 indirect object count 불변 검증 추가. |
| WU-11.1-06 (`P11.1-06`, MEDIUM) | ✅ | `pdf_dom.cpp` `HasExtGStateKeys`에서 `/op`/`/OP`를 boolean으로 판정하도록 수정(기존 number 오판으로 inline ExtGState scrub 누락되던 회귀 해결). `pdf_dom_test.cpp`에 inline `/Type /ExtGState /op true /OP true /ca 0.5 /BM /Multiply` scrub 테스트 추가(`/ca`/`/BM` 제거, `/op true`/`/OP true` 보존). |
| WU-11.1-07 (`P11.1-07`, TEST) | ✅ | `audit_fixes_regression.py` #56 스트로크 색상을 `0 1 1 0 K`로 변경해 Yellow 포함; 원본 입력 PDF와 평탄화 결과를 모두 `gs -sDEVICE=tiff32nc -r72`로 렌더링해 `7 Tr` 부재 및 원본 대비 M/Y 잉크 손실 조건(`in_m>0 ⇒ out_m>0`, `in_y>0 ⇒ out_y>0`)을 검증. 로컬 GS 10.08.1에서 입력 자체가 M=128/Y=0으로 렌더되어 Y 조건은 관측상 vacuous했으며 M 잉크 보존은 실측 확인함을 기록. |
| WU-11.1-08 (`P11.1-08`, LOW) | ✅ | `ScanResourceTreeForSpot`의 섹션별 조기 `return true`를 제거하고 `any_found` 누적으로 ColorSpace/XObject/ExtGState SMask/Shading/Pattern 전체를 순회; 페이지 처리에서 `PageResourcesContainSpot`를 short-circuit 없이 항상 호출. 중첩 spot 정의는 기존 페이지 리소스 키/정의를 덮어쓰지 않도록 dedupe. `ValidatePdfx1aFilters`는 스트림 딕셔너리의 모든 `/Filter` 키 출현(중복 키 포함)을 검사해 하나라도 금지 필터면 fail-closed. Python 회귀 #59(중복 /Filter) 및 #60(페이지 직속 SpotA + Form 중첩 SpotB 모두 보존) 추가·통과. |
| 최종 게이트 | ✅ | CTS diff 0; DOM-free exit 0; layout tsc 0 / **130 files / 1,418 tests PASS**; core tsc 0 / **14 files / 102 tests PASS**; imaging tsc 0 / **38 files / 558 passed · 1 skipped**; renderer tsc 0 / **77 files / 988 passed · 1 skipped**; CMake Release build + **ctest 13/13 PASS**; `audit_fixes_regression.py` **ALL 60 CHECKS PASSED**. |

### 7.26 별색 패치 12 로그 — 2026-12-29 (WU-12-01~17, 3차 교차·적대적 검증 후속)

> **기준선:** 메인 `bb57b998` / 서브모듈 `762605c`. 최종 서브모듈 `18b4b3a`; 메인 저장소 후속 커밋에 포인터 갱신.

| WU | 결과 | 구현 및 검증 요약 |
| --- | --- | --- |
| WU-12-01 (CRITICAL) | ✅ | `PageResourcesContainSpot`에 `/Annots → /AP(/N,/R,/D)` 재귀 스캔 `ScanAnnotAppearanceValueForSpot`을 추가. 상태 딕셔너리와 Form `/Resources`의 `/Separation`/`/DeviceN`을 visited+깊이 제한으로 탐색하고 `discovered`에 등록. |
| WU-12-02 (CRITICAL) | ✅ | 인쇄 가능한 N-only `/AP`(F print bit, Hidden/NoView/Invisible 아님)는 full-page rasterization으로 베이킹 후 `/Annots` 엔트리를 제거. 비인쇄·`/R`/`/D` 등 안전 베이킹 불가 주석(별색/투명도)은 명시적 에러로 Fail-Closed. `PruneSpotColorSpacesForConvert` 이후 `ValidateNoDanglingColorSpaceRefs`로 잔존 Page/Form/Pattern/AP 콘텐츠의 `/Name cs|CS`가 리소스에 정의됐는지 검증. |
| WU-12-03 (CRITICAL) | ✅ | `StreamContainsDeviceRgbOp`(rg/RG, `/DeviceRGB cs/CS`, inline image `/CS /DeviceRGB|/RGB`) 및 `PageUsesDeviceRgb`(Contents/Form/PaintType 1 Pattern/Annot AP 재귀) 추가. 불투명 빠른 경로에서 DeviceRGB 페이지를 배제하고 ICC CMYK 래스터화로 라우팅. `ValidatePdfx1aNoDeviceRgbOps` 최종 출력 게이트 추가. |
| WU-12-04 (HIGH) | ✅ | `CheckPdfx1aFilterValue`에 약어 `"/LZW"` 차단 추가. 인라인 이미지 `/F`/`/Filter`도 `/LZWDecode`,`/LZW`,`/JPXDecode`,`/JBIG2Decode`,`/Crypt`를 fail-closed 검사. |
| WU-12-05 (HIGH) | ✅ | `ValidatePdfx1aForbiddenStructures` 추가: Catalog `/OCProperties`, `/AcroForm /XFA`, Catalog `/Names /JavaScript|/EmbeddedFiles`, 전 객체 `/OPI`, `/JS`·`/S /JavaScript`, Image `/BitsPerComponent > 8`(간접 참조 포함) 차단. |
| WU-12-06 (MEDIUM) | ✅ | `pdf_dom.cpp` `HasExtGStateKeys`에 `/HT`(Name/Dict/Stream), `/RI`(Name), `/HTP`(Array) 타입 시그니처와 dict 허용 추가. 인라인 ExtGState 단독 키 scrub 회귀 통과. |
| WU-12-07 (검증) | ✅ | `packages/pdf-flatten/test/audit_fixes_regression.py`에 Patch 12 회귀 그룹(목록의 11개 그룹: 금지 구조 6종·인라인 ExtGState 3종 포함) 추가. `gs tiffsep` 별색판 + `inkcov` 비교, `tiff32nc` 렌더, Fail-Closed 검증. CTest 13/13 + 확장 회귀 전체 PASS. |
| WU-12-08 (HIGH) | ✅ | `pdf-units.ts` `emitColorOps`/`emitFillColorOps`/`emitStrokeColorOps`의 `allowUnprofiledFallback` 기본값을 `false`로 전환. draw-* 7개 파일(계획서 6개 + draw-line)은 설정 옵션을 그대로 전달하고 하드코딩 `true` 제거. `render-pdf.ts` `createColorEmitter`는 PDF/X 모드에서 fallback을 금지하고 비-PDF/X 경로만 명시적 opt-in. PDF/X-4 Gray/RGB OutputIntent는 벡터 CMYK ICC 변환 미구현 상태에서 명확한 Fail-Closed 에러를 발생(무프로파일 산술 근사 차단). |
| WU-12-09 (MEDIUM) | ✅ | `buildColorizedSnippet`에 `allowDeferredX1aFlatten=false` 추가(pdfx1a 알파 `/SMask`는 downstream flatten 명시 opt-in 없으면 throw). `pdfx4` 컬러라이즈 스니펫은 저장 직전 `lintPdfx4ArtworkFile`을 실행하고 위반 시 반환하지 않음. render 파이프라인은 pdfx1a flatten 경로에서만 `allowDeferredX1aFlatten: true` 전달. |
| WU-12-10 (MEDIUM) | ✅ | TIFF/PSD 파서 옵션 `assumeSrgbForUntaggedRgb`(기본 false) 추가 및 전 파서 체인 전파. 무프로파일 RGB/HSB/Grayscale 별색 대체색은 `UntaggedSpotAlternateError`로 Fail-Closed; 명시적 opt-in에서만 `srgbToLabD50` 사용. `image-to-pdf-snippet`·`spot-raster-to-pdf`·`image-to-pdf` 호출부에 PDF/X 옵션 배선. |
| WU-12-11 (MEDIUM) | ✅ | `jpxPolicy: 'preserve'`와 `allowJpxDecode` 계약을 `Pdfx4Options`/`Pdfx4ArtworkOptions`/`ValidatePdfx4Options`/`WalkPdfOptions`/`LintPdfx4ArtworkContext`에 명시적으로 배선. `renderPdf`·`convertImageToPdf`·`buildGhostscriptPdfx4Args`에서 preserve + allowJpxDecode != true는 초기 단계에서 정확한 에러로 차단. `evaluateStreamRules`는 `allowJpxDecode:true`가 있을 때만 이미지 JPXDecode를 허용하며 기존 §6.27 JPX 파서 검증은 그대로 수행. |
| WU-12-12 (MEDIUM/LOW) | ✅ | `pdfx1a/rules.ts` `X1A_CATALOG_PROHIBITED_NAMES`에 `EmbeddedFiles` 추가(검증 테스트 포함). `validate-pdfx4.ts`에 OutputIntent 표준 키 집합 검사(미지 키 `V-CATALOG-OI`) 추가. `image-to-pdf.ts`는 PDF/X 모드에서 무프로파일 RGB 래스터를 `assumeSrgbForUntaggedRgb:true` 없으면 평문 `-colorspace CMYK` 대신 명시적 에러로 Fail-Closed. |
| WU-12-13 (MEDIUM) | ✅ | `ColorResolver._resolveCmyk`/`_resolveRgb`의 누락·무효 spot 성분을 `_resolveMixedInkPrintSpec`과 동일하게 skip하도록 통일(유령 K100 제거; 유효 성분 0개 시 CMYK 0/0/0/0, RGB white, Print `none`). 3자 일치 테스트 추가. |
| WU-12-14 (MEDIUM) | ✅ | `validateMixedInkSwatch`가 `isValidMixedInkSpotComponent`를 SSOT로 호출해 틴트 참조 별색 성분 허용; 프로세스 틴트·순환 틴트는 계속 거부. core 테스트 추가. |
| WU-12-15 (LOW) | ✅ | `normalizeInkManager`가 boolean 플래그, `defaultOverprintMode 0|1`, `convertToProcess`, 양의 정수 `printingOrder`, enum `inkType`, 유한 `solidity` clamp([0,1])를 엄격 검증·정규화. 비정상 입력 테스트 추가. |
| WU-12-16 (LOW) | ✅ | `cmykToRgb` finite guard 추가(NaN/Infinity→0). `color-references.ts` inkManager Pass 2를 source key 사전순 정렬해 다중 remap 충돌 시 알파벳 첫 항목이 결정론적으로 승리(생존 키 우선)하도록 JSDoc·테스트 추가. `MasterPageData.textStyle?: Partial<TextStyle>`정식 선언으로 양쪽의 `as unknown as` 캐스트 제거 및 정규화 보존. |
| WU-12-17 (통합 게이트) | ✅ | CTS diff 0; DOM-free exit 0; layout tsc 0 / **130 files / 1,423 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**; imaging tsc 0 / **38 files / 563 passed · 1 skipped**; renderer tsc 0 / **77 files / 993 passed · 1 skipped**; CMake Release configure/build 경고·에러 0 + **ctest 13/13 PASS**; 확장 회귀 **ALL 60 AUDIT-FIX + PATCH 12 CHECKS PASSED**; `/tmp` 외 임시 산출물·미추적 찌꺼기 없음(git status clean). |
| 정직 비고 | ℹ️ | ① 계획서의 회귀 경로는 `tests/`·`--bin`으로 표기됐으나 실제 저장소는 `test/audit_fixes_regression.py` 위치 인자 방식이어서 실제 경로로 실행·검증함. ② WU-12-08로 기존 Gray/RGB OutputIntent E2E 테스트(EX-09/EX-11)는 무프로파일 벡터 근사를 제거하고 Fail-Closed 계약으로 갱신함(벡터 CMYK→Gray/RGB ICC 변환 미구현). ③ WU-12-09 pdfx4 알파 컬러라이즈 스니펫은 standalone PDF/X-4 `/Group /CS`가 없어 lint가 정직하게 거부하며, 불투명 착색 스니펫은 통과함. ④ WU-12-11은 계획서의 “JPX 박스 검증기 미구현” 전제와 달리 저장소에 §6.27 JPX 파서가 이미 존재하므로 명시적 `allowJpxDecode` opt-in 게이트를 추가하되 기존 JPX 파서 검증을 제거하지 않음. ⑤ WU-12-10 기존 HSB 테스트와 WU-12-13 기존 mixed-ink fallback 테스트는 새 Fail-Closed/SSOT 계약에 맞게 명시적 opt-in·기대값으로 갱신함. |

### 7.27 별색 패치 14 로그 — 2026-12-29 (WU-14-15/17/23 core SSOT 연계)

> **기준선:** 메인 `0d9409f9` / 서브모듈 `5529ba0`(layout-element Patch 14). Core/ACB 단독 기능 변경은 없으며 Patch 14의 SSOT 통합과 타입 계약 보강만 반영한다.

| WU/항목 | 결과 | 상세 |
| --- | --- | --- |
| WU-14-15 (SSOT 혼색 헬퍼) | ✅ | `cmyk-percent.ts`에 `combineSubtractiveCoverage(coverages)`(`1 - Π(1 - c_i)`, 각 `c_i` finite clamp [0,1], 비유한 0)를 추가해 renderer `resolve-ink-plan.ts`의 DeviceN process 감산 환산과 중복 spotName 병합이 단일 수식 SSOT를 사용하도록 통합. |
| WU-14-17 (등록색 explicitMode 타입) | ✅ | `color-swatch.ts` `PrintColorSpec`의 `registration` 변형에 선택적 `overprintMode?: 0 | 1`을 추가해 renderer `resolve-ink-plan.ts`가 `spec.overprintMode`를 보존할 수 있도록 계약 보강(layout `color.type.ts` 대칭). |
| WU-14-23 (`A-07` 패리티) | ✅ | Core ↔ layout 예약어/시스템 스와치/tint 패리티 계약 유지; `cross-package-ssot-parity.test.ts` 3 tests PASS. |
| 검증 | ✅ | core `tsc --noEmit` exit 0; **14 files / 104 tests PASS**; imaging `tsc --noEmit` exit 0; renderer `tsc --noEmit` exit 0. |

### 7.28 별색 패치 14.1 로그 — 2026-12-29 (WU-14.1-03 교차 패키지 감산 합성 패리티)

> **기준선:** 메인 `19a9559` / 서브모듈 `5529ba0`(layout-element). Core 제품 코드 변경 없이 교차 패키지 동등성 계약 테스트(`cross-package-ssot-parity.test.ts`, `layout-engine-parity.d.ts`)만 보강했다.

| WU/항목 | 결과 | 상세 |
| --- | --- | --- |
| WU-14.1-03 (`combineSubtractiveTintPercent` ↔ `combineSubtractiveCoverage`) | ✅ | `packages/core/src/lib/layout-engine-parity.d.ts`에 `combineSubtractiveTintPercent` 선언을 추가하고, `packages/core/src/lib/cross-package-ssot-parity.test.ts`에 `(0,0)`, `(60,60)`, `(100,30)`, `(NaN,50)`, `(150,-10)` 동등성 검증 케이스를 추가. |
| 검증 | ✅ | core `tsc --noEmit` exit 0; **14 files / 105 tests PASS**. |
| Git | ℹ️ | 사용자 명시 지시가 없어 자동 커밋·푸시는 수행하지 않음. |

---

## Patch 15 검증/패치 로그 (2026-12-29)

* **기준 커밋**: `publix` `80f3643f` / `packages/layout-element` `965655f` (미커밋 — 사용자 명시 지시 시 커밋)
* **CTS 무변경**: `git diff --stat -- apps/cts packages/cts` 출력 0줄 확인
* **오탐 보존**: `packages/imaging/src/color/icc-transform.ts:436-474, 574-586` Q16/HDRI 설계 미변경

### 적용 내역 (`@publix/core`, `@publix/imaging`, `@publix/ui`, `@publix/layout-editor`, `apps/dtp/api`)
* `WU-P15-06` (`P1-L1`, `P1-L2`): `packages/core/src/lib/color-swatch.ts` — `isLegacyCmykColor` `Number.isFinite` 검증, `sanitizeSwatchForSerialization` 전 분기 참조 분리(클론)·`cmyk: null` 방어·`ALLOWED_BASE_SWATCH_KEYS` 화이트리스트 정규화.
* `WU-P15-07` (`P1-H2`, `P1-M2`): `packages/core/src/lib/color-swatch-graph.ts` — `validateBaseSwatch`/`isValidMixedInkSpotComponent` 빈 문자열·공백 전용·앞뒤 공백 `spotName` 거부(`invalid-spot-name`) 및 대소문자 무시 트림 예약어(`All`/`None`/프로세스 원판명) 거부.
* `WU-P15-08` (`P1-M3`, `P1-M4`, `P1-L5`): `validateSwatchGraph` 금지 프로토타입 키(`__proto__`, `constructor`, `prototype`) 차단(`forbidden-swatch-key`), `validateMixedInkSwatch` 해석된 `spotName` 중복 검출(`duplicate-mixed-ink-spot-name`), `isValidMixedInkSpotComponent` 직접 `BaseColorSwatch(colorType === 'spot')` 전용 정책(P1-L5) 확정.
* `WU-P15-09` (`P1-L3`, `P1-L4`): `collectSwatchDependents(targetName, set)` null 가드 및 사이클 안전 BFS 전이 의존성 탐색, `matchesSystemSwatch` `inkType: 'normal'` 정규화 및 extra 키 차단.
* `WU-P15-10` (`P1-L6`): `validateMixedInkGroups` 신설 및 export.
* `WU-P15-13`, `WU-P15-14` (`P1-M5`, `P1-M6`, `P1-L8`, `P1-L9`, `P1-L10`, `P1-L11`): `packages/imaging/src/color/icc-transform.ts` — `transformRgbToLabWithIccSync` BPC 플래그·`ENOENT → MAGICK_NOT_FOUND`·`mkdtempSync`/`writeFileSync` `TEMP_FILE_FAILED` 래핑·데드 브랜치 제거, `safeNormalizeMagickPath`(`INVALID_INPUT`), `q16ToByte` 헬퍼 추출, `buildLabCacheKey` 고정 소수점 정수화 및 `-0` 정규화.
* `WU-P15-15` (`P1-M7`): `packages/imaging/src/color/lab-conversion.ts` — `labD50ToSrgb` 비유한 입력 `RangeError`.
* `WU-P15-16` (`P1-L12`, `P1-L13`): `icc-temp-file.ts` `writeFile`을 `try/finally` 내부로 이동, `icc-profile.ts` `getIccProfileId` 128바이트 최소 길이 및 `acsp` 시그니처 검증.
* `WU-P15-17`, `WU-P15-18`, `WU-P15-19` (`P1-M8`, `P1-M9`, `P1-L15`, `P1-L16`): `acb-parser.ts` 트레일러 잔여 바이트 거부·`pageSize`/`pageSelectorOffset` 경계·`readAcbCode` ASCII 공백/NUL 전용 트림; `acb-writer.ts` `encodeColorCode` 수정 반영 우선·`pageSize`/`pageSelectorOffset`·sparse 배열/비불리언 `isSpot`·`ACB_MAX_FILE_BYTES` 상한·`resolveLocalizedWriteText` 단순화; `acb-types.ts` `formatAcbBookId`/`parseAcbBookId` 헬퍼 추가.
* `WU-P15-21` (`P1-L14`): `packages/ui/src/lib/cmyk-to-rgb.ts` `clampChannel` 비유한 입력 방어.
* `WU-P15-22`, `WU-P15-23`, `WU-P15-24`, `WU-P15-25`, `WU-P15-26` (`P1-C1`, `P1-C2`, `P1-H1`, `P1-H4`, `P1-H5`, `P1-M1`): `@publix/core` 단일 소스 `cmykPercentToByte`/`cmykByteToPercent` 재사용, `resolveSwatchPreviewCmyk`/`mergeAdminColorOptionsIntoCmykColorSet`, `renameColorInDocumentData` 연쇄 갱신(`doc.colors`, `doc.mixedInkGroups`), `CmykSwatchDialog` `isPlainEqual`·보호 스와치·의존성 삭제 차단·어드민 병합·`validateSwatchGraph`, `color-rules.ts` `computeSwatchTacPct`/`isRichBlackSwatch`, `apps/dtp/api/src/modules/title/title.service.ts` `validateSwatchGraph` 연결(`HIDE` 제외).

### 검증 결과
* `@publix/core`: `tsc --noEmit` PASS, `vitest` (`color-swatch`, `color-swatch-graph`, `cross-package-ssot-parity`) **65/65 PASS**
* `@publix/imaging`: `tsc --noEmit` PASS, `vitest` (`spot-color-space`, `lab-conversion`, `icc-temp-file`, `icc-profile`, `acb-parser`, `acb-writer`) **178/178 PASS**
* `@publix/ui`: `tsc --noEmit` PASS
* `@publix/layout-editor`: `layout-editor-utils.test.ts` **54/54 PASS**, `color-rules.test.ts` **13/13 PASS** (참고: `style-and-color-editing.test.tsx` 1건 및 `tsc` 기존 6건 오류는 Patch 15 이전부터 존재)
* `apps/dtp/api`: `tsc --noEmit` PASS

---

## Patch 16 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `b407e797` / `packages/layout-element` `aeb325c` (미커밋 — 사용자 명시 지시 시 커밋)
* **CTS 무변경**: `git diff --stat -- apps/cts packages/cts` 출력 0줄 확인

### 적용 내역 (`@publix/core`, `@publix/imaging` ACB/Lab/ICC, `@publix/layout-editor`, `apps/dtp/api`)
* `WU-P16-07` (`T1-H3`, `T1-M3`): `packages/core/src/lib/color-swatch-graph.ts` — `INVALID_SPOT_NAME_CHAR_RE`로 제어문자(`\x00`–`\x1F`, `\x7F`)·PDF 구분자(`/`, `#`) 차단, `validateMixedInkGroups` `group.id` 앞뒤 공백 거부.
* `WU-P16-08` (`T1-M4`): `packages/core/src/lib/color-swatch.ts` — `sanitizeSwatchForSerialization` 전 타입(`tint`/`mixed-ink`/`component`/`lab`/`bookRef`) 화이트리스팅(`ColorBookRef` 키: `bookId`, `bookName`, `code`, `acbVersion`), 배열 거부, 비유한 CMYK 채널 `RangeError` fail-closed.
* `WU-P16-09` (`T1-L1`, `T1-L2`, `T3-L1`): `FORBIDDEN_SWATCH_KEYS`/`VALID_INK_TYPES` export, `Base`/`cmyk`/`lab`/`Tint`/`MixedInk`/`component` extra-key 차단(`invalid-swatch-entry`), `collectSwatchDependents` `FORBIDDEN_SWATCH_KEYS` 필터링.
* `WU-P16-13` (`T2-M3`, `T2-M4`, `T2-L3`): `packages/imaging/src/color/icc-transform.ts` — `transformRgbToLabWithIccSync` `GRAY` 프로필 `grayValue` 필수(fail-closed) 및 `intent` 옵션 노출, `interpretLabProbeOutput` 추출로 동기/비동기 프로브 중복 제거.
* `WU-P16-14` (`T2-L1`, `T2-L2`): `packages/imaging/src/color/lab-conversion.ts` (`sL` `Math.hypot` 오버플로 방지), `packages/imaging/src/acb/acb-writer.ts` (`isSpot === undefined` → `true` 일관화).
* `WU-P16-15`, `WU-P16-16`, `WU-P16-17`, `WU-P16-18` (`T3-H1`, `T3-H2`, `T3-M1`, `T3-M2`, `T3-M3`, `T3-L1`, `T3-L2`, `T3-L3`):
  * `layout-editor-utils.ts`: 무프로필 `Lab→sRGB→rgbToCmyk` 근사 제거, `mixed-ink` `ColorResolver` 위임, `SwatchColorOption` `colorModel`/`lab`/`spotName`/`previewCss` 보존, `mergeAdminColorOptionsIntoCmykColorSet` 참조 중인 레거시 부모 보존.
  * `cmyk-swatch-dialog.tsx`: `Lab` 배지·`previewResolver` 칩 표시, 연쇄 리네임 경로 압축, `mixedInkGroups` 삭제 가드, `@publix/core` `FORBIDDEN_SWATCH_KEYS` 재사용.
  * `preflight-context.ts`: 기본 시스템 스와치 시드.
  * `color-rules.ts`: `hasRegisteredSwatches` 사용자 스와치 기준 유지, `mixed-ink` 리치블랙 판정을 `Black>=50%`+보조판`>=10%` 또는 `C/M/Y>=70%`로 정밀화.
  * `title.service.ts`: `@publix/core` `FORBIDDEN_SWATCH_KEYS` 재사용(`default` 별도 차단).

### 검증 결과
* `@publix/core`: `tsc --noEmit` PASS, `vitest` (`color-swatch`, `color-swatch-graph`, `cross-package-ssot-parity`) **76/76 PASS**
* `@publix/imaging`: `tsc --noEmit` PASS, `vitest` (`lab-conversion`, `icc-profile`, `acb-parser`, `acb-writer`) **130/130 PASS**
* `@publix/layout-editor`: `vitest` (`color-rules` **15/15**, `layout-editor-utils` **55/55**) **70/70 PASS**
* `apps/dtp/api`: `tsc --noEmit` PASS

---

## Patch 17 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `b2b8fb6e` / `packages/layout-element` `7482750` (미커밋 — 사용자 명시 지시 시 커밋)
* **제외 구간 무변경**: `git diff --stat -- apps/cts packages/cts packages/layout-editor` 출력 0줄 확인

### 적용 내역 (`@publix/core`)
* `WU-P17-04` (`W2-M1`, `W2-L1`, `W2-L2`):
  * `packages/core/src/lib/color-swatch-graph.ts`: `isValidMixedInkSpotComponent`에 금지 키(`__proto__`, `constructor`, `prototype`) 및 앞뒤 공백 `componentName` 차단 추가, `INVALID_SPOT_NAME_CHAR_RE`에 ISO 32000-1 Table 2 나머지 구분자/`#XX` 이스케이프 경계 주석 명시.
  * `packages/core/src/lib/color-swatch.ts`: `sanitizeSwatchForSerialization` JSDoc `@throws {RangeError}` 교정.

### 검증 결과
* `@publix/core`: `tsc --noEmit` PASS, `vitest` (`color-swatch`, `color-swatch-graph`, `cross-package-ssot-parity`) **77/77 PASS**

---

## Patch 18 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `55b8bd0d` / `packages/layout-element` `b8ec283` (서브모듈 커밋·푸시 완료)
* **제외 구간 무변경**: `git diff --stat -- apps/cts packages/cts packages/layout-editor` 출력 0줄 확인

### 적용 내역 (`@publix/core`, `@publix/dtp-dto`)
* `WU-P18-04` (`W3-M2`, `W3-L2`, `W3-L3`):
  * `packages/core/src/lib/color-swatch-graph.ts`: `INVALID_SPOT_NAME_CHAR_RE` 및 `isValidSpotPlateName` 공용 export 추가, `isValidMixedInkSpotComponent`에 `'default'` 차단 추가.
  * `packages/core/src/lib/color-swatch.ts`: `sanitizeSwatchForSerialization`에서 `kind: 'base'`의 `cmyk !== undefined && !hasValidCmyk(entry.cmyk)` 또는 `colorModel !== 'lab' && cmyk === undefined` 시 `RangeError` throw.
* `WU-P18-05` (`W3-M1`, `W3-M2`):
  * `packages/dtp/dto/src/output-job/output-job.schema.ts`: `printingOrder` `.min(1)` 통일, `aliasTo` 및 `inkManager.inks` 키에 `isValidSpotPlateName` 적용, `aliasTo === inkName` 자기참조 차단.

### 검증 결과
* `@publix/core`: `tsc --noEmit` PASS, `vitest` **127/127 PASS**
* `@publix/dtp-dto`: `tsc --noEmit` PASS, `output-job.schema.test.ts` **9/9 PASS**

---

## Patch 19 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `d7dc5f27` / `packages/layout-element` `60841e4` (서브모듈 커밋·푸시 완료)
* **제외 구간 무변경**: `git diff --stat -- apps/cts packages/cts packages/layout-editor packages/pdf-flatten` 출력 0줄 확인

### 적용 내역 (`@publix/core`, `@publix/dtp-dto`)
* `WU-P19-04` (`W4-H2`, `W4-M2`, `W4-M3`, `W4-L2`):
  * `packages/core/src/lib/color-swatch-graph.ts`: `validateBaseSwatch`에서 `colorModel === 'lab' && cmyk === undefined` 허용 정합.
  * `packages/core/src/lib/color-swatch.ts`: `sanitizeSwatchForSerialization`에서 `tint`·`mixed-ink` 비유한 `tint`에 `RangeError` 적용.
  * `packages/core/src/lib/cross-package-ssot-parity.test.ts` (+ `layout-engine-parity.d.ts`): `isValidSpotPlateName` ↔ `normalizeSpotColorantName` 및 `sanitizeSwatchForSerialization` 1:1 패리티 확장.
* `WU-P19-05` (`W4-L1`):
  * `packages/dtp/dto/src/output-job/output-job.schema.ts`: `inkManagerConfigSchema.superRefine`에 2-노드 이상 별칭 순환 검출 추가.

### 검증 결과
* `@publix/core`: `tsc --noEmit` PASS, `vitest` **128/128 PASS**
* `@publix/dtp-dto`: `tsc --noEmit` PASS, `output-job.schema.test.ts` **10/10 PASS**

---

## Patch 20 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `a2eb678d`
* **대상**: `@publix/core` (`color-swatch-graph.ts`, `color-swatch.ts`), `@publix/imaging` (`icc-transform.ts`, `spot-color-space.ts`, `acb-writer.ts`), 교차 패리티 테스트

### 적용 내역 (`P20-T01` ~ `P20-T16`)
* **Phase A (`@publix/core`)**:
  * `P20-T01` (`H-2`): `MAX_PDF_NAME_ENCODED_BYTES = 127` 및 `TextEncoder` 기반 `getEncodedPdfNameByteLength` SSOT 추가·export.
  * `P20-T02` (`H-1`, `H-2`): `isValidSpotPlateName` 127바이트 적용 및 `validateBaseSwatch`/`isValidMixedInkSpotComponent`/`isSpotEntry` SSOT 통합.
  * `P20-T03` (`H-3`): `validateSwatchGraph` Base 별색 스와치 간 중복 `spotName` 충돌 탐지(`duplicate-spot-plate-name`).
  * `P20-T04` (`H-4`): `isSpotEntry` Tint 분기 비재귀화(직접 Base 부모만 허용).
  * `P20-T05` (`M-3`): 비별색 키 공백/패딩, `process+spotName` 모순, `description`/`linkedExternal`/`groupId` 타입, `validateMixedInkGroups` `id`/`name` 금지 키·패딩 검증 추가.
  * `P20-T06` (`M-1`): `sanitizeSwatchForSerialization` 비유한/범위 외 `lab`·`solidity` 및 Lab 누락 `RangeError` 차단.
  * `P20-T07` (`M-2`): `normalizeSwatchEntry` 비정상 레거시/비객체 `RangeError` 차단.
* **Phase B (`icc-transform.ts`)**: `P20-T08` (`H-5`) `VALID_SOURCE_ICC_DEVICE_CLASSES` 화이트리스트 검증, `P20-T09` (`M-4`) `toMagickIccArg` `icc:` 접두어 일관화, `P20-T10` (`M-5`) null/비객체 입력 `INVALID_INPUT` 가드.
* **Phase C (`spot-color-space.ts`)**: `P20-T11` (`H-6`) `alternate.cmyk` vs `colorant.cmyk` 불일치 차단, `P20-T12` (`H-7`) `separationSignature` 메타데이터 분리 및 `recordedSolidities`/`colorant.solidity`/`def.solidities` 일관 검증·병합, `P20-T13` (`M-6`) `deviceNSignature` 비유한/`undefined` solidity 고유 직렬화.
* **Phase D (`acb-writer.ts`)**: `P20-T14` (`M-7`) `isSpacer !== true` 빈 이름 차단, `P20-T15` (`L-1`) `serializeAcb` 최상위 null/비객체 가드.
* **Phase E (`P20-T16`)**: `packages/pdf-renderer/src/document-pdf/ink-plan/cross-package-ssot-parity.test.ts`에 `getEncodedPdfNameByteLength`·`isValidSpotPlateName` 전수 패리티 테스트 확장.

---

## Patch 21 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `92b0c780`, `packages/layout-element` `60841e4a`
* **대상**: `packages/layout-element` (`color-resolver.ts`), `@publix/core` (`color-swatch.ts`, `color-swatch-graph.ts`, `cross-package-ssot-parity.test.ts`), `@publix/imaging` (`spot-color-space.ts`, `icc-transform-rgb-args.test.ts`, `icc-transform-rgb-lab.test.ts`)

### 적용 내역 (`P21-T01` ~ `P21-T09`)
* `P21-T01` (`N-1a`): `packages/layout-element/src/engine/color-resolver.ts` — `MAX_PDF_NAME_ENCODED_BYTES = 127` 및 `getEncodedPdfNameByteLength` 추가, `normalizeSpotColorantName`에 ISO 32000-1 Annex C.2 127바이트 제한 동기화.
* `P21-T02` (`N-1b`): `packages/layout-element/src/engine/color-resolver.ts` — `ColorResolver.isSpot` Tint 분기 비재귀화(직접 `base` 부모만 허용), `color-resolver.test.ts`의 중첩 틴트 단언 정정(`Tint2 === false`, `TintOfMix === false`).
* `P21-T03` (`N-1c`, `N-5`): `packages/layout-element/src/engine/color-resolver.ts` — `sanitizeSwatchForSerialization`에 최상위 `null`/비객체/배열·미지 `kind`·`tint` `0–100` 범위·`lab` 누락/유한성/범위·`solidity` 유한성/범위(`0–1`) `RangeError` 검증 동기화 (`swatch-core-parity.test.ts`의 배열 `lab` 테스트도 `RangeError` 기대값으로 갱신).
* `P21-T04` (`N-5`): `packages/core/src/lib/color-swatch.ts` — `sanitizeSwatchForSerialization`에 최상위 `null`/비객체/배열·미지 `kind`·`tint`/`mixed-ink` 컴포넌트 `tint` `0–100` 범위 `RangeError` 가드 추가.
* `P21-T05` (`N-6`): `packages/core/src/lib/color-swatch-graph.ts` — `validateMixedInkSwatch`의 `entry.groupId`에 `FORBIDDEN_SWATCH_KEYS` 차단 추가.
* `P21-T06` (`N-1d`): `packages/core/src/lib/cross-package-ssot-parity.test.ts` — 127바이트 PDF Name 경계, 비재귀 Tint `isSpot`, `sanitizeSwatchForSerialization` 전수 예외 패리티 테스트 확장. (`bf6cee1a`에서 `packages/layout-element` 서브모듈 포인터 `1db686bb`로 반영 완료.)
* `P21-T07` (`N-2`): `packages/imaging/src/pdf/spot-color-space.ts` — `serializeSignatureNumber` 헬퍼를 `canonicalizeCmykTuple`, `canonicalizeAlternateTuple`, `deviceNSignature`(`solidities` 및 `colorantTuple`의 `c.solidity`) 4곳에 적용해 비유한 수 캐시 충돌 차단.
* `P21-T08` (`N-3`): `packages/imaging/src/pdf/spot-color-space.ts` — `getDeviceNArray`에서 `hasExplicitKey` 분리로 `solidities[name] = undefined`가 `colorant.solidity`로 덮어써지는 회귀 수정(`RangeError` 발생).
* `P21-T09` (`N-4`): `icc-transform-rgb-args.test.ts` (`P20-T08` `deviceClass` 거부, `P20-T09` `icc:` 접두어 단언), `icc-transform-rgb-lab.test.ts` (`P20-T08` `deviceClass` 거부, `P20-T10` `null` 입력 `INVALID_INPUT` 단언) 테스트 추가.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` PASS, `vitest` **131/131 files (1473/1473 tests) PASS**
* `@publix/core`: `tsc --noEmit` PASS, `vitest` **14/14 files (134/134 tests) PASS** (교차 패리티 `cross-package-ssot-parity.test.ts` 6/6 PASS)
* `@publix/dtp-dto`: `tsc --noEmit` PASS, `vitest` **16/16 files (140/140 tests) PASS**
* `@publix/imaging`: `tsc --noEmit` PASS, `vitest` **37/38 files (617/619 tests PASS, 1 skipped, 1 pre-existing fail)**:
  * Patch 21 대상 테스트 파일(`spot-color-space.test.ts`, `icc-transform-rgb-args.test.ts`, `icc-transform-rgb-lab.test.ts`, `icc-transform.test.ts`) 전부 **PASS**.
  * 기존 실패(범위 외): `src/image/spot-raster-to-pdf.test.ts:560` (`expected ['Cyan', 'Magenta', 'Yellow', 'Black'] to deeply equal ['Black']`).
* `@publix/pdf-renderer`: `tsc --noEmit` PASS, `vitest` **75/77 files (1009/1013 tests PASS, 1 skipped, 3 pre-existing fail + 1 mock error)**:
  * 기존 실패(범위 외): `output-intent-presets.test.ts` (`@publix/core` mock 누락 `MAX_DEVICEN_CHANNELS`), `artwork-spot-rewriter.test.ts` 3건 (`DeviceN MixingHints /PrintingOrder` 완전성 검증).
* `@publix/dtp-api`: **6/33 files (46 passed, 78 failed, 99 skipped)** — 샌드박스 환경에서 DB(Prisma `prisma.company.create()` 등) 연결 불가로 발생한 환경 실패.

---

## Patch 22 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `bf6cee1a` (`packages/layout-element` 서브모듈 `1db686bb`)
* **대상**: `packages/imaging` (`spot-color-space.ts`, `icc-profile.ts`, `lab-conversion.ts`, `acb-types.ts`, `acb-parser.ts`, `icc-transform.ts` 및 대응 테스트), `docs/plan/*.md`

### 적용 내역 (`P22-T01` ~ `P22-T07`)
* `P22-T01` (`D-1`, High): `packages/imaging/src/pdf/spot-color-space.ts` — `isValidOptionalSolidity`, `isValidOptionalInkType`, `isValidLabTuple` 판별 헬퍼 추가 및 PDF/X-1a `deviceNSignature`에서 잘못된 `solidity`·`inkType`·`alternate.lab`을 `__invalid_*` 태그로 고유 직렬화해 캐시 히트 검증 우회 차단(정상 입력 캐시 중복 제거는 100% 유지).
* `P22-T02` (`D-2`, Medium): `packages/imaging/src/color/icc-profile.ts` — ISO 15076-1 §8.3.2/§8.4.2 준수, RGB `mntr`/`scnr` Matrix/TRC 허용 조건에 `pcs === 'XYZ '` 필수화.
* `P22-T03` (`D-3`, Medium): `packages/imaging/src/color/icc-profile.ts` — `getIccColorSpaceChannelCount`에 `Object.prototype.hasOwnProperty.call` 가드 추가.
* `P22-T04` (`D-4`, Low): `packages/imaging/src/color/lab-conversion.ts` — `labD50ToSrgb`, `srgbToLabD50`, `deltaE2000`, `applyTintToRgb`, `blendSubtractiveInksToRgb`에 `null`/비객체 `RangeError` 가드 추가 및 JSDoc `@throws` 정정.
* `P22-T05` (`D-5`, Low): `packages/imaging/src/acb/acb-types.ts` `AcbErrorCode`에 `'INVALID_INPUT'` 추가 및 `packages/imaging/src/acb/acb-parser.ts` `parseAcb`에 `!(bytes instanceof Uint8Array)` 가드 추가.
* `P22-T06` (`D-6`, Low): `packages/imaging/src/color/icc-transform.ts` — `transformRgbPlanesToCmykWithIcc`/`transformLabPlanesToCmykWithIcc`의 `planes` `null`/비객체 및 `validateImagePlanes`의 비-`Uint8Array`/`Uint16Array` 입력 `IccTransformError('INVALID_INPUT')` 거부.
* `P22-T07` (`I-1`, Info): Patch 21 로그의 서브모듈 포인터 보류 문구를 실제 상태(`bf6cee1a` / `1db686bb`)로 정정.

### 검증 결과 (`P22-T08`)
* `@publix/imaging`: `tsc --noEmit` PASS, 대상 8개 테스트 파일 **8/8 files (249/249 tests) PASS**.
* `@publix/core`: `tsc --noEmit` PASS, **14/14 files (134/134 tests) PASS**.
* `@publix/imaging` 전체: **37/38 files (623 passed, 1 skipped, 1 pre-existing fail — `src/image/spot-raster-to-pdf.test.ts:560`, 범위 외)**.

---

## Patch 23 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `335fe6bc`, `packages/layout-element` 서브모듈 `1db686bb`
* **대상**: `@publix/core` (`color-swatch.ts`, `layout-engine-parity.d.ts`, `cross-package-ssot-parity.test.ts`), `packages/layout-element` (`color-resolver.ts`), `@publix/imaging` (`spot-color-space.ts`)

### 적용 내역 (`P23-T01` ~ `P23-T05`)
* `P23-T01` (`L-1`, `L-2`): `packages/core/src/lib/color-swatch.ts` — `isLegacyCmykColor`에 `!Array.isArray(entry)`만 추가(`validateSwatchGraph` `invalid-cmyk-range` 동작 보존), `hasValidCmyk`에 `isValidCmykByte` (`0–255`) 및 `!Array.isArray` 검증 추가, `sanitizeSwatchForSerialization` 레거시/Base CMYK `0–255` 범위 위반 시 `RangeError` 차단(에러 메시지에 `in 0–255` 명시).
* `P23-T02` (`L-1`, `L-2`): `packages/layout-element/src/engine/color-resolver.ts` — `isLegacyCmykColor`, `hasValidCmyk`, `sanitizeSwatchForSerialization`을 `@publix/core`와 1:1 동일 규칙으로 동기화.
* `P23-T03` (`L-1`, `L-2`): `packages/core/src/lib/cross-package-ssot-parity.test.ts` (+ `layout-engine-parity.d.ts`) — 배열형 레거시 CMYK 및 범위 밖 CMYK(`-1`, `256`, `300`) 교차 패리티 테스트 추가.
* `P23-T04` (`L-3`): `packages/imaging/src/pdf/spot-color-space.ts` — `validateAlternateCmyk`, `validateAlternateLab`, `separationSignature`, `canonicalizeCmykTuple`, `canonicalizeAlternateTuple`에 `null`/비객체 가드 추가(raw `TypeError` 대신 도메인 `Error` 및 안전한 서명 직렬화).

### 검증 결과 (`P23-T06`)
* `@publix/core`: `tsc --noEmit` PASS, **14/14 files (136/136 tests) PASS** (`cross-package-ssot-parity.test.ts` 7/7 PASS).
* `@publix/imaging`: `tsc --noEmit` PASS, `spot-color-space.test.ts` **64/64 PASS**, 전체 **37/38 files (624 passed, 1 skipped, 1 pre-existing fail — `src/image/spot-raster-to-pdf.test.ts:560`, 범위 외)**.
* `packages/layout-element`: `tsc --noEmit` PASS, **131/131 files (1474/1474 tests) PASS**.

---

## Patch 24 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `8a178779`, `packages/layout-element` 서브모듈 `40debcb`
* **대상**: `@publix/core`, `@publix/imaging`, `@publix/pdf-renderer`, `docs/plan/*.md`

### 적용 내역 (`P24-T01` ~ `P24-T17`)
* **Phase A (`@publix/core`)**:
  * `P24-T01` (`H-01`): `color-swatch-graph.ts` — `isPlainObjectRecord` 공용 헬퍼 추가 및 `getOwnSwatch`/`hasOwnSwatch`/`validateSwatchGraph`/`collectSwatchDependents`/`validateMixedInkGroups`/`isSpotSwatch` 진입부 `null`/비객체/비배열 가드 추가.
  * `P24-T02` (`H-02` Core): `color-swatch-graph.ts` — 전 객체 검증 분기(8개 그룹, `bookRef` 포함)를 `isPlainObjectRecord`로 통일해 배열형 객체 차단.
  * `P24-T03` (`H-03`): `color-swatch.ts` — `sanitizeSwatchForSerialization`에 `tint`/`mixed-ink`/`base` 전 필드 타입·열거형(`VALID_*`)·`bookRef` fail-closed `RangeError` 검증 강화(`.filter` 침묵 삭제 및 `[]` 침묵 치환 제거).
  * `P24-T04` (`H-04`): `color-swatch-graph.ts` — `seenSpotPlates` 키를 `.trim().toLowerCase()`로 통일(`color-swatch-graph.test.ts`의 구 `P20-T03` case-sensitive 단언도 `duplicate-spot-plate-name`으로 정합 갱신).
  * `P24-T05` (`M-01`, `M-04`): `color-swatch.ts` — `normalizeSwatchEntry`에 `!Array.isArray(entry)` 및 레거시 CMYK `0–255` `RangeError` 가드 추가. `CMYKColor` JSDoc에 연속 유한 `0–255` 스케일(통상 정수 바이트) 명시.
  * `P24-T06` (`M-02`): `color-swatch.ts` — `BaseColorSwatch`를 `colorModel` 판별 유니온(`cmyk` 시 필수, `lab` 시 선택)으로 분리하고 `2026122801` §5.1–§5.2 동기화.
  * `P24-T07` (`L-01`, `L-02`): `color-swatch-graph.ts` — `undefined` own key `invalid-swatch-entry` 보고, `validateTintSwatch` 금지 `parentName` 차단, 부분 레거시 CMYK 추가 키 검사 추가 및 본 문서 WU-SC01-02 21개 코드 목록 동기화.
  * `P24-T08` (`L-03`): `cmyk-percent.ts`, `color-swatch.ts` — `normalizeZero`로 `-0` → `+0` 정규화.
* **Phase B (`@publix/core` ↔ `@publix/imaging` ↔ `@publix/pdf-renderer`)**:
  * `P24-T09` (`M-03`): `PDF_PROCESS_COLORANT_ORDER`, `MAX_PDF_NAME_ENCODED_BYTES`, `PDF_NAME_DELIMITER_BYTES`를 `@publix/core` `color-swatch.ts` SSOT로 통합하고 `spot-color-space.ts`/`spot-color-registry.ts`가 직접 import하도록 정리. `[Registration]` UI(K=100%) vs PDF `/Separation /All`(CMYK 100%) 의도 주석 명시.
* **Phase C (`@publix/imaging` PDF)**:
  * `P24-T10` (`H-05`): `spot-color-space.ts` — `clonePdfDictShallow` 도입 및 `getOrCreateLocalResources`/`getColorSpaceDict`에서 상속 `/ColorSpace` 복제·인스턴스 캐시로 형제 페이지 오염 차단.
  * `P24-T11` (`H-02` PDF, `L-08`, `L-09`): `validateAlternateCmyk`/`validateAlternateLab` 배열 가드, `assertValidAlternateModel` 추가(`separationSignature`/`buildSeparationArray` 적용), `/None` 금지 정책 JSDoc 명시.
* **Phase D (`@publix/imaging` ICC / Lab)**:
  * `P24-T12` (`M-06`): `icc-profile.ts` — `mAB `/`mBA ` 서브 오프셋·정렬·`matrix`/`clut`, `mluc` 레코드 테이블/문자열 범위, `mft1`/`mft2` 페이로드 경계 검증 추가.
  * `P24-T13` (`M-05`, `L-04`): `icc-transform.ts` — `decodeCmykPlanes`를 `@publix/core` `cmykPercentToByte` SSOT로 통일.
  * `P24-T14` (`L-05`): `icc-transform.ts` — `buildCmykCacheKey` 16-bit 양자화, `setCachedValue` `!cache.has` 가드, `interpretLabProbeOutput` HDRI `1e-4` 허용오차, `runMagickBatch` `inputExtension`('.icc'), Node 전용 `getTempDirSync`, JSDoc 정합화. (브라우저 번들 안전을 위해 `@publix/core/src/lib/temp-dir.ts`에는 정적 `node:os` import를 추가하지 않음.)
  * `P24-T15` (`L-06`): `lab-conversion.ts` 비유한 클램핑 정책 JSDoc 명시 및 본 문서 §2 `blendSubtractiveInksToRgb` 정정.
* **Phase E (`@publix/imaging` ACB)**:
  * `P24-T16` (`M-07`): `acb-writer.ts` — `assertValidRawCodeBytes`로 `rawCode` 제어문자(`0x01..0x1F`, `0x7F`)·내부 NUL 차단(`P1-M9` 라틴-1 왕복 보존 유지).
  * `P24-T17` (`L-07`): `acb-writer.ts` 미사용 `ASCII_MAX` 제거, `serializeAcb` 사전 계산으로 중복 인코딩 제거, `acb-parser.ts` 스페이서/UTF-16 JSDoc 명시.

### 검증 결과 (`P24-T18`)
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (142/142 tests) PASS** (`cross-package-ssot-parity.test.ts` 7/7 PASS).
* `@publix/imaging`: `tsc --noEmit` **PASS**, Patch 24 대상 10개 테스트 파일 **10/10 files (267/267 tests) PASS** (ICC 번들 프로파일 3종 + `P1-M9` + `P24-T10/T11/T12/T16` 모두 PASS).
* `@publix/dto`: `tsc --noEmit` **PASS**.
* `@publix/dtp-api`: `tsc --noEmit` **PASS**.
* **블로커(빌드 승인 필요)**: `@publix/pdf-renderer` (5 TS errors) 및 `@publix/layout-editor` (21 TS errors)는 `P24-T06`(`BaseColorSwatch` 판별 유니온) 도입에 따라 `packages/layout-element/dist/types/style/color.type.d.ts`의 구형 `BaseColorSwatch` 타입과 불일치하여 발생. `packages/layout-element` 타입 동기화 + `dist/` 리빌드 승인 후 해소 필요(`AGENTS.md` 규칙상 미수행).

---

## Patch 24.1 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `93c2bb64`, `packages/layout-element` 서브모듈 `40debcb`
* **대상**: `packages/layout-element` 서브모듈(`src/types/style/color.type.ts`, `src/engine/color-references.ts`, `src/engine/color-resolver.ts`, `dist/` 리빌드), `@publix/core`, `@publix/imaging`, `@publix/pdf-renderer`, `@publix/layout-editor`

### 적용 내역 (`P24.1-T01` ~ `P24.1-T08`)
* `P24.1-T01` (High): `packages/imaging/src/pdf/spot-color-space.ts` — `PDFRef` 값 import 전환, `getOrCreateLocalResources`에서 간접 `PDFRef` `/Resources` 페이지 로컬 복제, `getColorSpaceDict` `localColorSpaceDict` 캐시 제거로 동일 페이지 다중 레지스트리 `/ColorSpace` 고아화 차단.
* `P24.1-T02` (High): `spot-color-space.ts` — `assertSeparationCompatible` 진입부에 `assertValidAlternateModel` 적용(`pdfx1a` 에러 메시지 기존 정규식 호환 유지).
* `P24.1-T03` (Medium): `packages/imaging/src/color/icc-profile.ts` — `mAB `/`mBA ` CLUT 데이터 본체 크기, `mluc` 레코드-문자열 겹침(`strOffset >= recordsEnd`), `mft1`/`mft2` 채널/gridPoints(`>=2`) 검증 추가. `icc-profile.test.ts` `buildSyntheticIcc` 정합 갱신 및 실제 번들 프로파일 4종(`WAN-IFRAnewspaper26v5.icc` 포함) 검증 추가.
* `P24.1-T04` (Medium/Low): `packages/imaging/src/color/icc-transform.ts` — `getTempDirSync` 자체 JSDoc 분리 복구, `transformLabToCmykWithIcc`/`transformLabPlanesToCmykWithIcc` Q16/16-bit Lab 클램핑 한계 JSDoc 명시.
* `P24.1-T05` (Medium): `packages/imaging/src/color/icc-transform.test.ts` — `@internal` export `buildCmykCacheKey`/`setCachedValue` 기반 양자화 캐시 키 동등성 및 FIFO 포화 덮어쓰기 회귀 테스트 추가.
* `P24.1-T06` (Medium): `packages/core/src/lib/cross-package-ssot-parity.test.ts` — `MAX_PDF_NAME_ENCODED_BYTES`, `PDF_NAME_DELIMITER_BYTES`, `PDF_PROCESS_COLORANT_NAMES`, `PDF_PROCESS_COLORANT_ORDER` 패리티 단언 추가.
* `P24.1-T07` (Critical): `packages/layout-element`의 `BaseColorSwatch`를 `colorModel` 판별 유니온으로 동기화, `color-references.ts`/`color-resolver.ts` 가드 보강, `dist/` 리빌드 및 `dist stamp` 갱신 완료. `packages/layout-editor` 스와치 테스트 2곳 타입 내로잉 보강.

### 검증 결과 (`P24.1-T08`)
* `packages/layout-element`: `tsc --noEmit` **PASS**, `build` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (143/143 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, Patch 24.1 대상 10개 테스트 파일 **10/10 files (269/269 tests) PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS** (기존 5 TS errors 전부 해소).
* `@publix/dto`: `tsc --noEmit` **PASS**.
* `@publix/dtp-api`: `tsc --noEmit` **PASS**.
* `@publix/layout-editor`: 스와치 관련 20개 TS errors 전부 해소. 기존 범위 외 오류 1건(`src/components/text-style/text-style.ts:94` `DEFAULT_TEXT_STYLE_SETTING` 필드 누락)만 잔존.

---

## Patch 25 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `451d9d0a`, `packages/layout-element` 서브모듈 `c949b01`
* **대상**: `@publix/core`, `@publix/imaging`, `packages/layout-element`, `docs/plan/*.md`

### 적용 내역 (`P25-T01` ~ `P25-T13`)
* **Phase A (`@publix/core`)**:
  * `P25-T01` (`H-1`): `color-swatch-graph.ts` — `hasTintCycle`·`validateTintSwatch` `isPlainObjectRecord` 가드 추가로 `null`/배열 부모 크래시 차단.
  * `P25-T02` (`M-2`): `color-swatch-graph.ts` — `isAllowedSpotLookupKey` 공용 헬퍼 추출 및 `isSpotSwatch`/`isSpotEntry`(`tint`)/`isValidMixedInkSpotComponent` 통일(`default`/금지키/앞뒤 공백 차단).
  * `P25-T03` (`M-4`): `color-swatch.ts` — `normalizeZero` 상단 이동, `normalizeSwatchEntry` 레거시 CMYK `-0` 정규화(`toBe` 참조 동일성 유지), `sanitizeSwatchForSerialization` `bookRef` 공백 문자열 거부.
  * `P25-T04` (`L-3a`): `color-swatch.ts` 미사용 `ALLOWED_MIXED_INK_COMPONENT_KEYS` 제거.
* **Phase B (`@publix/imaging` PDF)**:
  * `P25-T05` (`H-2`): `spot-color-space.ts` — `resolveSpotColorant`에서 `colorant.alternate !== undefined` 명시 체크(`null` 폴백 차단) 및 `assertValidAlternateModel` 호출, `canonicalizeAlternateTuple` `model` 분기 명시, `pdfx1a` `deviceNSignature` `invalidAlternateTag` 추가로 캐시 우회 차단(정상 중복 제거 유지).
  * `P25-T06` (`H-3`): `getDeviceNArray` 비-plain 컬러런트 가드 및 `colorant.type !== 'spot'` 명시 거부.
  * `P25-T07` (`M-1`): `encodePdfSpotName(Uint8Array)` `TextDecoder('utf-8', { fatal: true })` RFC 3629 검증 추가.
  * `P25-T08` (`M-3`): `createPdfColorSpaceFactory`/`Registry` `options.profile` (`pdfx4`/`pdfx1a`) 화이트리스트 검증 추가.
* **Phase C (`@publix/imaging` ACB / ICC)**:
  * `P25-T09` (`H-4a`): `acb-writer.ts` `ACB_COLOR_SPACE_CODES` `hasOwnProperty` 가드 추가.
  * `P25-T10` (`H-4b`, `L-2`, `L-3b`): `icc-transform.ts` `resolveIntent` `hasOwnProperty` 가드, `sourceIccProfile`/`iccProfileBytes` `instanceof Uint8Array` 가드, `toMagickIccArg` 일관 적용, 미사용 `q16ToByte` 제거.
  * `P25-T11` (`L-1`): `icc-profile.ts` `curv`/`para` 페이로드 길이 및 `functionType` (`0–4`) 검증 추가.
* **Phase D (`layout-element` 패리티 및 문서 정합화)**:
  * `P25-T12` (`M-2`, `M-4` 패리티): `packages/layout-element/src/engine/color-resolver.ts` `bookRef` 공백 문자열 거부 및 `ColorResolver.isSpot` 앞뒤 공백/금지키/Tint `parentName` 가드 동기화, `cross-package-ssot-parity.test.ts` 패리티 테스트 확장.
  * `P25-T13` (`L-4`): 본 문서 65행 `SwatchGraphIssueCode` 목록의 `'invalid-ink-type'` → `'invalid-spot-name'` 정정.

### 검증 결과 (`P25-T14`)
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (146/146 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, Patch 25 대상 8개 테스트 파일 **8/8 files (262/262 tests) PASS** (`spot-color-space.test.ts` 68/68 포함).
* `packages/layout-element`: `tsc --noEmit` **PASS**, `build` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.
* `@publix/pdf-renderer`, `@publix/dto`, `@publix/dtp-api`: `tsc --noEmit` **PASS**.

---

## Patch 25.1 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `60cef178` (`packages/layout-element` 서브모듈 `7310b87`, 변경 없음)
* **대상**: `packages/core/src/lib/color-swatch-graph.ts`, `packages/core/src/lib/color-swatch.ts`, `packages/imaging/src/pdf/spot-color-space.ts`, `packages/imaging/src/pdf/spot-color-space.test.ts`

### 적용 내역 (`P25.1-T01` ~ `P25.1-T05`)
* `P25.1-T01`: `color-swatch-graph.ts` — `isAllowedSpotLookupKey`를 `hasTintCycle` JSDoc 위로 이동해 JSDoc 연결 복구.
* `P25.1-T02`: `color-swatch.ts` — `normalizeZero`를 `normalizeSwatchEntry` JSDoc 위로 이동 및 `-0` 정규화·참조 동일성 계약 명시.
* `P25.1-T03`: `spot-color-space.ts` — `UTF8_FATAL_DECODER`를 `encodePdfSpotName` JSDoc 위로 이동하고 `@throws`를 NUL/비유효 UTF-8 동작에 맞게 정정.
* `P25.1-T04`: `spot-color-space.ts` — `isValidLabTuple`·`canonicalizeCmykTuple` `!Array.isArray(...)` 가드, `deviceNSignature`의 `colorantTuple` 비객체/배열 및 `def.colorants` 비배열 가드, `getDeviceNArray` `!Array.isArray(def.colorants)` 가드 추가 + `spot-color-space.test.ts` 회귀 테스트 추가.

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (146/146 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, `spot-color-space.test.ts` **69/69 PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS**.

---

## Patch 26 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `2a8dbaf7` (`packages/layout-element` 서브모듈 `7310b87`, 변경 없음)
* **대상**: `packages/imaging/src/color/icc-profile.ts` (+ `.test.ts`), `packages/core/src/lib/color-swatch-graph.ts` (+ `.test.ts`), `packages/core/src/lib/color-swatch.ts` (+ `.test.ts`), `packages/imaging/src/pdf/spot-color-space.ts` (+ `.test.ts`), `packages/imaging/src/color/icc-transform.ts` (+ `.test.ts`), `packages/imaging/src/color/lab-conversion.ts`, `packages/imaging/src/acb/acb-writer.ts`

### 적용 내역 (`WU-P26-01` ~ `WU-P26-12`)
* `WU-P26-01` (H-1): `icc-profile.ts` — `PARA_PARAM_COUNTS` 및 `validateCurveElementBytes` 공통 헬퍼 도입. `mAB `/`mBA `에서 `inCh`/`outCh` (1–16), `bCurveOffset !== 0`, `matrixOffset !== 0 => mCurveOffset !== 0 && matrixCh === 3` (`mAB `: `outCh`, `mBA `: `inCh`), `bCurve`/`mCurve`/`aCurve` 커브 시퀀스(`curv`/`para`, 4바이트 패딩) 검증 추가. 단독 `curv`/`para`도 동일 헬퍼 재사용. `icc-profile.test.ts` `buildSyntheticIcc`·`badClutMab` 픽스처 정합화 및 `P26-T01`~`P26-T05` 추가.
* `WU-P26-02` (H-1): `icc-profile.ts` — `desc` (`ICC_DESC_MIN_BYTES + asciiCount <= tag.length`) 및 `ncl2` (`numDeviceCoords <= 15`, `ICC_NCL2_MIN_BYTES + count * (38 + numDeviceCoords * 2) <= tag.length`) 검증 추가 + `P26-T06`~`P26-T07`.
* `WU-P26-03` (M-3): `icc-profile.ts` — `hasIccTag`에 헤더 오프셋 36 `'acsp'` 시그니처 검증 추가. `icc-profile.test.ts` `makeProfile` 픽스처 보정 + `P26-T08`.
* `WU-P26-04` (H-2): `color-swatch-graph.ts` — `isSpotEntry` (`base`, `tint`)의 `??`를 `!== undefined`로 교체해 명시적 `spotName: null` 거부(`undefined` 폴백 유지) + `P26-T09`~`P26-T11`.
* `WU-P26-05` (M-1): `color-swatch.ts` — `sanitizeSwatchForSerialization`에서 `process` 스와치 `spotName` 거부 및 `mixed-ink` `components` 희소 배열(`!(i in arr)`) 검출 추가. `color-swatch.test.ts` 기존 `{ ...baseProcess, spotName: 'Foo' }` 제거 및 `P26-T12`~`P26-T14` 추가.
* `WU-P26-06` (L-1): `color-swatch-graph.ts` — `validateMixedInkGroups`에 `ALLOWED_MIXED_INK_GROUP_KEYS`·`ALLOWED_MIXED_INK_GROUP_INK_KEYS` 검사, `inkName` 단독 중복 판정, 부동소수점 램프 허용 오차(`MIXED_INK_RAMP_EPSILON = 1e-9`) 적용 + `P26-T15`~`P26-T17`.
* `WU-P26-07` (M-2): `spot-color-space.ts` — `isPlainRecord` 헬퍼 추가, `resolveMixingHints` 및 `registerDeviceN`의 `??`를 `!== undefined`로 교체해 명시적 `null` 보존, `deviceNSignature` 비배열 `printingOrder`/비plain `solidities` 센티널 직렬화(무예외), `getDeviceNArray` `RangeError` 차단 + `P26-T18`~`P26-T19`.
* `WU-P26-08` (M-2): `spot-color-space.ts` — `hasLoneUtf16Surrogate`(Node 18 호환 루프) 추가, `encodePdfSpotName` 문자열 경로에서 단독 UTF-16 서로게이트 거부(정상 페어 유지) + `P26-T20`~`P26-T21`.
* `WU-P26-09` (M-4): `icc-transform.ts` — `runMagickBatch`의 `rawPath`에서 `{ forbidPercent: true }` 제거, `transformLabToCmykWithIcc`·`transformCmykToLabWithIcc` 진입부에 `Array.isArray` 가드(`INVALID_INPUT`) 추가 + `P26-T22`~`P26-T23`.
* `WU-P26-10` (L-2): `@publix/core` (`color-swatch.ts`, `color-swatch-graph.ts`) 분리된 JSDoc 재부착 (런타임 변경 0).
* `WU-P26-11` (L-2): `@publix/imaging` (`lab-conversion.ts`, `icc-transform.ts`, `spot-color-space.ts`, `acb-writer.ts`) 분리된 JSDoc 재부착 (런타임 변경 0).
* `WU-P26-12` (L-3): 본 문서 75행 `위 15개 SwatchGraphIssueCode` → `위 21개 SwatchGraphIssueCode` 정정 및 Patch 26 로그 기록.

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (149/149 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 대상 6개 테스트 파일(`icc-profile`, `icc-transform`, `lab-conversion`, `spot-color-space`, `acb-writer`, `acb-parser`) **6/6 files (256/256 tests) PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS**. 전체 `vitest run`은 **66/77 files (988/1013 tests) PASS**; 11개 실패 파일(24 tests)은 범위 외 기존 부채(`output-intent-presets.test.ts`, `artwork-spot-rewriter.test.ts`, `validate-pdfx4.test.ts` 합성 ICC `mft1` `gridPoints: 0` 등).

---

## Patch 26.1 검증/패치 로그 (2026-12-30)

* **기준**: Patch 26 직후 회귀 감사 및 ISO 15076-1 미검증 경계 전수 보강
* **대상**: `packages/core/src/lib/color-swatch-graph.ts`, `packages/imaging/src/color/icc-profile.ts`, `packages/imaging/src/color/icc-profile.test.ts`

### 발견 및 수정된 버그
1. **신규 JSDoc 분리 회귀 (`color-swatch-graph.ts`)**: `WU-P26-06`에서 추가한 `ALLOWED_MIXED_INK_GROUP_KEYS` · `ALLOWED_MIXED_INK_GROUP_INK_KEYS` · `MIXED_INK_RAMP_EPSILON`이 `validateMixedInkGroups`의 JSDoc과 선언 사이에 삽입되어 있던 문제를 상수들을 JSDoc 위로 이동시켜 해결.
2. **`mAB `/`mBA ` 서브 섹션 페어링 미검증 (ISO 15076-1 §10.10 / §10.11, `icc-profile.ts`)**: `mCurveOffset !== 0 && matrixOffset === 0` 및 `(clutOffset !== 0) !== (aCurveOffset !== 0)` 조합이 통과하던 문제를 거부하도록 수정.
3. **`mAB `/`mBA ` 서브 섹션 상호 중첩(overlap) 미검증 (ISO 15076-1 §10.10 / §10.11, `icc-profile.ts`)**: `bCurve`/`mCurve`/`aCurve`/`matrix`/`clut` 각 섹션의 `[start, end)` 범위를 수집해 상호 중첩 시 예외를 발생시키도록 추가 (`badClutMab` 픽스처에 `aCurveOffset` 정합화).
4. **`desc` 태그 Unicode/ScriptCode 섹션 길이 미검증 (ICC.1:2001-12 §6.5.17, `icc-profile.ts`)**: ASCII 섹션 이후 `unicodeCount * 2` 및 `scriptCount`(`<= 67` 및 잔여 바이트 범위) 경계 검증 추가.

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (149/149 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, `icc-profile.test.ts` **52/52 PASS** (번들 실물 ICC 4종 통과 포함).

---

## Patch 26.2 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `4fe068db` (`packages/layout-element` 서브모듈 `7310b87`, 변경 없음)
* **대상**: `packages/imaging/src/color/icc-profile.ts` (+ `.test.ts`), `packages/imaging/src/pdf/spot-color-space.ts` (+ `.test.ts`), `packages/imaging/src/color/icc-transform.ts` (+ `.test.ts`), `packages/core/src/lib/color-swatch-graph.ts` (+ `.test.ts`)

### 적용 내역 (`WU-P26.2-01` ~ `WU-P26.2-06`)
* `WU-P26.2-01` (High, Patch 26.1 신규 회귀): `icc-profile.ts` — `ICC_MAB_CURVE_SECTIONS` 상수 추가, `mAB `/`mBA ` 중첩 검사에서 커브 섹션(`bCurve`/`mCurve`/`aCurve`) 간 **동일 `[start, end)` 공유 허용**, 부분 중첩 및 `matrix`/`clut` 중첩은 계속 거부. `icc-profile.test.ts` `P26.2-T01`, `P26.2-T02` 분리·갱신.
* `WU-P26.2-02` (Medium): `spot-color-space.ts` — `isPlainRecord`에 프로토타입 검사(`Object.prototype || null`) 추가(`Map`/`Set`/`Date`/`Uint8Array` 거부, `Object.create(null)` 허용), `createPdfColorSpaceFactory` 및 `createPdfColorSpaceRegistry` 진입부에 `options.printingOrder`/`options.solidities` `RangeError` 가드 추가. `spot-color-space.test.ts` `P26.2-T03`, `P26.2-T04` 추가.
* `WU-P26.2-03` (Medium): `icc-transform.test.ts` — `PUBLIX_TEMP_DIR`에 `%` 문자(`icc-temp%50dir`)를 포함한 임시 디렉터리 회귀 테스트(`P26.2-T05`) 추가 (`try/finally` 원복 및 삭제).
* `WU-P26.2-04` (Low): `icc-transform.ts` — `interpretLabProbeOutput` 위에 분리되어 있던 `getLabTransportConfigSync` JSDoc을 해당 함수 선언 바로 위로 이동 (런타임 변경 0).
* `WU-P26.2-05` (Low): `color-swatch-graph.ts` — `validateMixedInkGroups` 중복 검사에 `inkName.length > 0` 가드 추가(빈 `name`의 `duplicate-component` 오탐 제거). `color-swatch-graph.test.ts` `P26.2-T06` 추가.
* `WU-P26.2-06`: 본 문서 및 `2026122803`, `2026122804`에 Patch 26.2 검증/패치 로그 기록.

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (150/150 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 대상 6개 테스트 파일(`icc-profile`, `icc-transform`, `lab-conversion`, `spot-color-space`, `acb-parser`, `acb-writer`) **6/6 files (259/259 tests) PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS**.
* `pnpm lint`: 루트 `package.json`에 `lint` 스크립트 미정의(`Command "lint" not found`).

---

## Patch 26.3 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `3e095ddc` (`packages/layout-element` 서브모듈 `7310b87`, 변경 없음)
* **대상**: `packages/imaging/src/pdf/spot-color-space.ts` (+ `.test.ts`), `packages/imaging/src/color/icc-transform.ts`

### 적용 내역 (`WU-P26.3-01` ~ `WU-P26.3-03`)
* `WU-P26.3-01` (L-1): `spot-color-space.ts` — `validateSpotColorantName`에서 `context === 'DeviceN Solidities' && rawName === 'Default'` 차단(ISO 15930-7 §6.4.3.4). `Separation`/`DeviceN`/`DeviceN PrintingOrder` 미적용, 대소문자 다른 `'default'` 허용(ISO 32000-1 §7.3.5). `spot-color-space.test.ts` `P26.3-T01`, `P26.3-T02` 추가(실패 후 상태 무오염 검증 포함).
* `WU-P26.3-02` (L-2): `icc-transform.ts` — 분리되어 있던 `getLabTransportConfig` JSDoc을 해당 함수 선언 바로 위로 이동 (런타임 변경 0).
* `WU-P26.3-03`: 본 문서 및 `2026122803`, `2026122804`에 Patch 26.3 검증/패치 로그 기록.

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (150/150 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 대상 6개 테스트 파일(`icc-profile`, `icc-transform`, `lab-conversion`, `spot-color-space`, `acb-parser`, `acb-writer`) **6/6 files (260/260 tests) PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS**.

---

## Patch 27 검증/패치 로그 — Core & ACB 확정 결함 (F-01 ~ F-07, 2026-12-30)

* **기준 커밋**: `publix` `c4312ccf`, `packages/layout-element` 서브모듈 `7310b87` (소스 동기화 완료, `dist/` 미생성)
* **대상**: `@publix/core`, `packages/layout-element`, `@publix/imaging`, `@publix/pdf-renderer`

### 적용 내역 (`WU-01` ~ `WU-10`)
* `WU-01` (`F-01`, `F-02`): `color-swatch.ts` — `MAX_PDF_NAME_BYTES = 127` 정식 추가(`MAX_PDF_NAME_ENCODED_BYTES`는 `@deprecated` alias 유지), `FORBIDDEN_SWATCH_KEYS` 단일소스 이동·export. `color-swatch-graph.ts` — `hasLoneUtf16Surrogate`, `getPdfNameInternalByteLength` SSOT 헬퍼 추가·export.
* `WU-02` (`F-01`, `F-02`): `color-swatch-graph.ts` — `isValidSpotPlateName` 및 `validateBaseSwatch`의 127바이트 한도 판정을 내부 UTF-8 바이트 길이(`getPdfNameInternalByteLength <= MAX_PDF_NAME_BYTES`)로 정정(한글 15~42자 허용, 43자 거부) 및 단독 UTF-16 서로게이트 차단.
* `WU-03` (`F-06`): `color-swatch-graph.ts` — `isPlainObjectRecord`에 프로토타입 검사(`Object.prototype || null`) 추가(`Date`/`Map`/`Set`/`RegExp` 거부).
* `WU-04` (`F-07`): `color-swatch.ts` — `sanitizeSwatchForSerialization`의 `tint.parentName`, `mixed-ink.groupId`, `base.spotName`에 `isValidIdentifierString`(빈 문자열·공백 패딩·`FORBIDDEN_SWATCH_KEYS` 거부) 적용.
* `WU-05` (`F-01`, `F-02`, `F-07`): `packages/layout-element/src/engine/color-resolver.ts` — `normalizeSpotColorantName`(내부 UTF-8 127B, 단독 서로게이트 거부) 및 `sanitizeSwatchForSerialization`(식별자 검증) 1:1 SSOT 패리티 동기화 (`dist/` 미빌드).
* `WU-06` (`F-01`, `F-02`): `spot-color-space.ts` — `@publix/core`에서 `MAX_PDF_NAME_BYTES`, `getPdfNameInternalByteLength`, `hasLoneUtf16Surrogate` import 사용(로컬 중복 제거).
* `WU-07` (`F-03`, `F-05`): `spot-color-space.ts` — `createPdfColorSpaceRegistry`에서 `printingOrder`/`solidities` 방어적 복제·동결, 공개 진입점 6곳(`createPdfColorSpaceFactory`, `createPdfColorSpaceRegistry`, `assertSeparationCompatible`, `getDeviceNArray`, `registerSeparation`, `registerDeviceN`)에 `isPlainRecord` 최상위 가드 추가.
* `WU-08` (`F-04`): `icc-transform.ts` — `getLabTransportConfigSync`를 1) `magick -version`, 2) 임시 디렉터리/파일 생성(`TEMP_FILE_FAILED`), 3) `magick` 프로브 실행으로 분리 + `@internal resetLabTransportConfigForTesting` 추가.
* `WU-09`: `color-swatch-graph.test.ts`, `color-swatch.test.ts`, `cross-package-ssot-parity.test.ts` (`@publix/core` & `@publix/pdf-renderer`), `color-resolver.test.ts` (`layout-element`), `spot-color-space.test.ts`, `icc-transform.test.ts` 갱신 및 회귀 테스트 추가.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.

---

## Patch 28 검증/패치 로그 — Core & Imaging 확정 결함 (F-01 ~ F-09, 2026-12-30)

* **기준 커밋**: `publix` `3cd293f4`, `packages/layout-element` 서브모듈 `5f546fe` (소스 동기화 완료, `dist/` 미생성)
* **대상**: `@publix/core`, `packages/layout-element`, `@publix/imaging`, `@publix/pdf-renderer`

### 적용 내역 (`WU-P28-01` ~ `WU-P28-11`)
* `WU-P28-01` (`F-01`, `F-02`): `color-swatch.ts` — `isPlainObjectRecord` (`Object.prototype || null`) 단일 정의·export, `isLegacyCmykColor`·`normalizeSwatchEntry`·`hasValidCmyk`·`pickAllowedPlainObject`에 적용.
* `WU-P28-02` (`F-01`, `F-04`, `F-06`): `color-swatch.ts` — `sanitizeSwatchForSerialization` 진입 최상위 `!isPlainObjectRecord(entry)` 가드, `mixed-ink` `components.length` 1–`MAX_DEVICEN_CHANNELS(16)` 검증, `comp` plain-object 및 `comp.name` `isValidIdentifierString` 검증 추가.
* `WU-P28-03` (`F-02`): `color-swatch-graph.ts` — `isPlainObjectRecord`를 `color-swatch.ts`에서 import(중복 제거), `validateSwatchGraph`에서 `!isPlainObjectRecord(entry)`를 `isLegacyCmykColor(entry)` 앞으로 이동.
* `WU-P28-04` (`F-05`, `F-07`): `color-swatch-graph.ts` — `matchesSystemSwatch`의 `??` 제거(`spotName`/`description`/`inkType: null` 변조 시 `system-swatch-mutation` 보고), `validateMixedInkSwatch` 중복 검사에 `name.length > 0` 가드 추가.
* `WU-P28-05`: `packages/layout-element/src/engine/color-resolver.ts` — `isPlainObjectRecord`, `mixed-ink` `components` 1–16 및 `comp.name` 식별자 검증 1:1 SSOT 패리티 동기화 (`dist/` 미빌드).
* `WU-P28-06` (`F-03`): `spot-color-space.ts` — PDF/X-4 `deviceNSignature`에서 `c.inkType ?? null`을 `undefined`/`isValidOptionalInkType`/센티널 분리로 수정해 `inkType: null` 캐시 충돌 해소.
* `WU-P28-07` (`F-09`): `spot-color-space.ts` — `validateAlternateCmyk`/`validateAlternateLab`/`isValidLabTuple`/`canonicalizeCmykTuple`/`canonicalizeAlternateTuple`/`deviceNSignature`/`getDeviceNArray`에 `isPlainRecord` 통일 적용.
* `WU-P28-08` (`F-08`): `icc-transform.ts` — `resolveBpcFlag(options, profilePath)`에 런타임 `typeof === 'boolean'` 검증(`INVALID_INPUT`) 추가 및 호출부 5곳 갱신.
* `WU-P28-10`: 신규 회귀 테스트 `P28-T01`~`P28-T15` 추가 (`color-swatch.test.ts`, `color-swatch-graph.test.ts`, `cross-package-ssot-parity.test.ts`, `spot-color-space.test.ts`, `icc-transform.test.ts`).

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.

---

## Patch 28.1 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `publix` `5d93995d` (`packages/layout-element` 서브모듈 `9ff187e`, 변경 없음)
* **수정 파일**: `packages/imaging/src/pdf/spot-color-space.ts`, `packages/imaging/src/pdf/spot-color-space.test.ts`, `packages/core/src/lib/color-swatch.ts`
* **적용 내역**:
  * `[Low]` `spot-color-space.ts` — `separationSignature`(3곳) 및 `assertValidAlternateModel`(1곳)의 `typeof/null/Array` 검사를 `!isPlainRecord(...)`로 통일해 `deviceNSignature`와 캐시 시그니처·런타임 검증 비대칭 해소 (`spot-color-space.test.ts`에 `Object.create`/`Date` 래퍼 `alternate` 거부 단언 추가).
  * `[Nit]` `color-swatch.ts` — `isPlainObjectRecord`를 `isLegacyCmykColor` JSDoc 위로 이동해 IDE 호버 문서 연결 복구.
* **검증 결과**: `@publix/imaging` `tsc --noEmit` **PASS**, `spot-color-space.test.ts` **74/74 PASS**; `@publix/core` `tsc --noEmit` **PASS**, `color-swatch.test.ts` **26/26 PASS**.

---

## Patch 29 검증/패치 로그 — Core · Imaging · ACB 확정 결함 (F-01 ~ F-09, 2026-12-30)

* **기준 커밋**: `publix` `bf2e0555` (`packages/layout-element` 서브모듈 `9ff187e`, 변경 없음)
* **대상**: `packages/imaging/src/pdf/spot-color-space.ts` (+ `.test.ts`), `packages/imaging/src/color/icc-transform.ts` (+ `.test.ts`), `packages/imaging/src/color/icc-profile.ts` (+ `.test.ts`), `packages/imaging/src/acb/acb-parser.ts`, `packages/core/src/lib/color-swatch-graph.ts` (+ `.test.ts`), `packages/pdf-renderer/src/document-pdf/__test__/icc-fixture.ts`

### 적용 내역 (`WU-P29-01` ~ `WU-P29-11`)
* `WU-P29-01` (`F-02`): `assertValidAlternateModel` `isPlainRecord` 적용 — Patch 28.1(`bf2e0555`)에서 선반영 완료 확인.
* `WU-P29-02` (`F-01`, High): `spot-color-space.ts` — `serializeSignatureNumber`를 `isPlainRecord` 직후로 이동, `separationSignature`에서 비-숫자/비-유한 채널을 `serializeSignatureNumber`로 직렬화, `assertSeparationCompatible`에 `validateAlternateCmyk`/`validateAlternateLab` 선행 검증 추가 (`P29-T01`~`P29-T06`).
* `WU-P29-03` (`F-03`): `icc-transform.ts` — `resolveBpcFlag`에서 `options == null` 안전 처리(`{ blackPointCompensation: null }`은 계속 `INVALID_INPUT`, `P29-T07`~`P29-T08`).
* `WU-P29-04` (`F-04`): `icc-transform.ts` — `runMagickBatch`의 `await getTempDir()`를 `TEMP_FILE_FAILED` `try/catch` 내부로 이동.
* `WU-P29-05` (`F-09`): `icc-transform.ts` — `transformRgbToLabWithIccSync`에서 `rgb`/`grayValue` 검증 및 `input` 버퍼 조립을 `mkdtempSync`/`writeFileSync` 이전으로 이동 (`P29-T10`~`P29-T11`).
* `WU-P29-06` (`F-05a`): `icc-profile.ts` — `desc` 태그 ASCII 이후 부분 절단된 Unicode(1–7B)/ScriptCode(1–2B) 헤더 차단. 합성 픽스처 2곳(`icc-profile.test.ts` `defaultTagLength`/L688, `icc-fixture.ts` L20) `desc` 길이를 `12`로 정합화 (`P29-T12`~`P29-T14`).
* `WU-P29-07` (`F-05b`): `icc-profile.ts` — `inspectIccProfile`, `hasIccTag`, `getIccProfileId` 진입부에 `instanceof Uint8Array`(및 `typeof tag === 'string'`) 가드 추가 (`P29-T15`~`P29-T17`).
* `WU-P29-08` (`F-06`): `color-swatch-graph.ts` — `collectSwatchDependents`·`isSpotEntry`에 `isPlainObjectRecord` 통일 적용 (`P29-T18`~`P29-T19`).
* `WU-P29-09` (`F-07`): `color-swatch.ts` `isLegacyCmykColor` JSDoc 정렬 — Patch 28.1(`bf2e0555`)에서 선반영 완료 확인.
* `WU-P29-10` (`F-08`): `acb-parser.ts` — `parseAcb` JSDoc `@throws`에 `INVALID_BOOK_FIELD` 추가.

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (154/154 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 대상 8개 테스트 파일(`icc-profile`, `icc-transform`, `icc-transform-rgb-args`, `icc-transform-rgb-lab`, `lab-conversion`, `spot-color-space`, `acb-parser`, `acb-writer`) **8/8 files (279/279 tests) PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS**, `cross-package-ssot-parity.test.ts` **4/4 PASS**.
* `@publix/dtp-dto`: `tsc --noEmit` **PASS**.
* 정적 불변식: `apps/cts`·`packages/cts` 무변경, `packages/layout-element/dist` 미추적.

---

## Patch 30 검증/패치 로그 — Core · Layout-Element SSOT · PDF · ICC · ACB (M-01~M-06, L-01~L-11, 2026-12-30)

* **기준 커밋**: `publix` `0ccf4981` (`packages/layout-element` 서브모듈 `9ff187e` 기준 소스 동기화, `dist/` 미빌드)
* **대상**: `packages/core/src/lib/color-swatch.ts`, `color-swatch-graph.ts`, `packages/layout-element/src/engine/color-resolver.ts`, `packages/imaging/src/pdf/spot-color-space.ts`, `packages/imaging/src/lib/magick-cli.ts`, `packages/imaging/src/color/icc-transform.ts`, `packages/imaging/src/acb/{acb-types,acb-parser,acb-writer}.ts` 및 테스트 파일(`P30-T01`~`P30-T34`)

### 적용 내역 (`WU-P30-01` ~ `WU-P30-14`)
* `WU-P30-01` (`M-03`): `color-swatch.ts`에 `isValidSpotPlateName` 및 관련 PDF Name SSOT 헬퍼 이전·단일 정의(`color-swatch-graph.ts`에서 import/re-export), `sanitizeSwatchForSerialization`의 `base.spotName` 검증 추가(`[Registration]` `'All'` 예외 허용, `P30-T01`~`P30-T04`).
* `WU-P30-02` (`M-04`, `L-04`): `ALLOWED_LEGACY_CMYK_KEYS`/`hasOnlyAllowedLegacyKeys` 도입으로 extra 키 레거시 CMYK 차단, partial-legacy 분기 `isValidCmyk` 검사(`F1-L2`/`P24-T07` 계약 유지), `normalizeSwatchEntry` JSDoc 정렬 및 참조 동일성 유지 (`P30-T05`~`P30-T07`).
* `WU-P30-03` (`L-05`, `L-06`): `isValidBookRefText`로 `bookRef` 공백 패딩·제어문자 차단, `sanitizeSwatchForSerialization` 단일 패스 스냅샷(getter TOCTOU 방지) 및 `-0` → `+0` 정규화 (`P30-T08`~`P30-T09`).
* `WU-P30-04` (`L-07`, `L-08`): `validateBaseSwatch`의 `cmyk`/`lab` extra 키 검사에 `isPlainObjectRecord` 적용, `collectSwatchDependents` 반환 순서를 스와치 삽입 순서로 정합화 (`P30-T10`~`P30-T13`).
* `WU-P30-05` (SSOT Parity): `packages/layout-element/src/engine/color-resolver.ts`에 `hasOnlyAllowedLegacyKeys`, `isValidBookRefText`, `base.spotName` 검증, 단일 패스 스냅샷, `-0` 정규화 동기화 및 미사용 `ALLOWED_*` 상수 3개 제거 (`P30-T14`~`P30-T15`).
* `WU-P30-06` (`M-01`): `spot-color-space.ts` — `cloneSoliditiesRecord`(null-prototype) 도입으로 `solidities` `__proto__` 오염 차단 (`P30-T16`~`P30-T17`).
* `WU-P30-07` (`M-02`): `spot-color-space.ts` — `process` 컬러런트 `solidity`/`inkType` 검증 및 `pdfx1a` 캐시 서명 우회 차단 (`P30-T18`~`P30-T20`, `P30-T24`~`P30-T25`).
* `WU-P30-08` (`L-01`, `L-02`): `encodePdfSpotName` 내부 UTF-8 `bytes.length > 127` 검사 추가(`pdf-renderer` `cross-package-ssot-parity.test.ts` `'A'.repeat(128)` 및 `'가'.repeat(42/43)` 갱신), `validateMixingHintDefaults`로 factory/registry 진입부 `'Default'` 키 거부 (`P30-T21`~`P30-T23`).
* `WU-P30-09` (`L-03`): `buildDeviceNTintTransformPs` 행 튜플 검증 추가.
* `WU-P30-10` (`M-05`): `magick-cli.ts` — `assertSafeCliPath` 비문자열/빈/공백 경로 거부 (`packages/imaging/src/lib/magick-cli.test.ts`, `P30-T26`).
* `WU-P30-11` (`L-09`, `L-10`, `L-11a`): `icc-transform.ts` — `assertValidOptionsObject`(`undefined`/`null` 허용, 비-plain 객체 `INVALID_INPUT` 거부), `safeNormalizeMagickPath` 기본 오류 코드 `TEMP_FILE_FAILED`, 비동기 4개 함수에서 `resolveIntent`/`resolveBpcFlag`를 `loadCmykProfile` 이전으로 이동, `transformRgbToLabWithIccSync`에서 `getLabTransportConfigSync`를 `mkdtempSync` 이전으로 이동·`stderr` 포함·`rmSync` `try/catch` (`P30-T27`~`P30-T31`).
* `WU-P30-12` (`M-06`, `L-11b`): `assertValidRawCodeBytes`를 `acb-types.ts` 단일소스로 이전하고 `acb-parser.ts` `readAcbCode` 및 `acb-writer.ts`에서 재사용, `parseAcb` JSDoc에 `INVALID_COLOR_CODE` 추가, `serializeAcb` 조기 `ACB_MAX_FILE_BYTES` 검사 추가 (`P30-T32`~`P30-T34`).

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.

---

## Patch 31 검증/패치 로그 — Core · PDF MixingHints · ICC Header/LUT · CLI (M-01~M-07, L-01~L-11, 2026-12-30)

* **기준 커밋**: `publix` `23ba0ccf` (`packages/layout-element` 서브모듈 `5e327da`, 변경 없음)
* **대상**: `packages/core/src/lib/{color-swatch,color-swatch-graph}.ts`, `packages/imaging/src/pdf/spot-color-space.ts`, `packages/imaging/src/color/{icc-profile,icc-transform,lab-conversion}.ts`, `packages/imaging/src/lib/magick-cli.ts`, 합성 ICC 픽스처(`icc-profile.test.ts`, `pdf-renderer/.../icc-fixture.ts`) 및 회귀 테스트(`P31-T01`~`P31-T36`)

### 적용 내역 (`WU-P31-01` ~ `WU-P31-16`)
* `WU-P31-01` (`M-01`, `L-04`): `color-swatch.ts` — `hasOnlyAllowedLegacyKeys` export 및 스냅샷 인자 지원, `isLegacyCmykColor` `kind` 단일 읽기(single-pass화); `color-swatch-graph.ts` — line 929/961에서 `hasOnlyAllowedLegacyKeys` 공유 (`P31-T01`~`P31-T03`).
* `WU-P31-02` (`L-01`, `L-03`): `color-swatch.ts` — `isValidBookRefText`에 `!hasLoneUtf16Surrogate(value)` 추가, 미사용 `ALLOWED_TINT_SWATCH_KEYS`/`ALLOWED_MIXED_INK_SWATCH_KEYS` 제거 (`P31-T04`~`P31-T05`).
* `WU-P31-03` (`M-04`): `color-swatch-graph.ts` — `MAX_MIXED_INK_GROUP_COMBINATIONS = 4096` 추가 및 데카르트 곱 오버플로 안전 상한 검사 (`packages/core/src/index.ts`의 `export *` 통해 자동 re-export, `P31-T06`~`P31-T08`).
* `WU-P31-04` (`L-02`): `color-swatch-graph.ts` — `normalizeSpotPlateKey`(`.normalize('NFC').trim().toLowerCase()`) 헬퍼 도입 및 3개 충돌 검사 지점 통일 (`P31-T09`~`P31-T11`).
* `WU-P31-05` (`M-02`): `spot-color-space.ts` — `process` colorant `solidity`를 `printingOrder` 유무와 무관하게 전역 충돌 검증·원자적 기록 (`P31-T12`~`P31-T14`).
* `WU-P31-06` (`M-03`): `spot-color-space.ts` — `validateMixingHintDefaults(options, profile)` 분기(`pdfx1a`에서 `Default` 허용, `pdfx4`는 유지 및 스펙 권고 문구 정확화, `P31-T15`~`P31-T17`).
* `WU-P31-07` (`L-05`): `spot-color-space.ts` — `buildDeviceNTintTransformPs` `Array.isArray(weights)` 가드 (`P31-T18`~`P31-T19`).
* `WU-P31-08` (`L-06`, `L-07`): `spot-color-space.ts` — `deviceNSignature`에서 `process` 미사용 메타 제외(invalid 태그 보존) 및 `printingOrder: []` → `null` 정규화 (`P31-T20`~`P31-T22`).
* `WU-P31-09` (`M-05a`): `icc-profile.ts` — `renderingIntent(0..3)`, PCS D50 illuminant, reserved(100–127) 헤더 검증 추가 및 합성 픽스처 2곳(`icc-profile.test.ts`, `icc-fixture.ts`) D50 동기화 (`P31-T23`~`P31-T26`).
* `WU-P31-10` (`M-05b`, `M-05c`): `icc-profile.ts` — `mAB `/`mBA ` CLUT `gridPoints < 2` 통일 및 `mluc` 홀수 `strLen` 거부 (`P31-T27`~`P31-T28`).
* `WU-P31-11` (`L-10`): `icc-profile.ts` — `hasIccTag` 중복 태그 서명 전수 검사 (`P31-T29`).
* `WU-P31-12` (`M-06`): `icc-transform.ts` — `loadCmykProfile`에서 `normalizeMagickPath`를 `fs.readFile` 이전으로 이동 (`P31-T30`~`P31-T31`).
* `WU-P31-13` (`M-07`): `icc-transform.ts` — `transformRgbPlanesToCmykWithIcc`에서 `sourceIccProfile` 검증을 `loadCmykProfile` 이전으로 이동 (`P31-T32`).
* `WU-P31-14` (`L-08`, `L-09`): `icc-transform.ts` — `formatSyncExecErrorDetail`로 `getLabTransportConfigSync` 오류에 `stderr` 포함, `encodeLabInput`에 `assertFiniteLab` 검증 추가 (`P31-T33`~`P31-T34`).
* `WU-P31-15` (`L-11`): `lab-conversion.ts` — `deltaE2000` 비유한 오버플로 `RangeError` 가드(`Number.MAX_VALUE` 좌표); `magick-cli.ts` — `assertSafeCliPath` C0/DEL 제어문자(`0x00`–`0x1F`, `0x7F`) 전수 차단 (`P31-T35`~`P31-T36`).

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (159/159 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 대상 9개 파일 **9/9 files (291/291 tests) PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS**, `cross-package-ssot-parity.test.ts` **4/4 PASS** (`validate-pdfx4.test.ts`는 기존 Patch 24.1 `mft1` `gridPoints: 0` 합성 픽스처 부채 6건 외 신규 회귀 0건, D50 illuminant 통과 확인).
* `packages/layout-element` · `@publix/dtp-dto`: `tsc --noEmit` **PASS**.
* 비목표/불변식: `apps/cts`·`packages/cts`·`packages/imaging/src/acb/`·`overprint-gs.ts`·`packages/layout-element/dist` 무변경.

---

## Patch 32 검증/패치 로그 — Core Legacy-Key · sRGB `wtpt` · Overprint GS · ICC · ACB Opt-In (M-01~M-04, L-01~L-08, 2026-12-30)

* **기준 커밋**: `publix` `3890615e` (`packages/layout-element` 서브모듈 `5e327da`, 변경 없음)
* **대상**: `packages/core/src/lib/{color-swatch,color-swatch-graph}.ts`, `packages/imaging/src/icc/srgb-profile.ts`, `packages/imaging/src/pdf/{overprint-gs,index}.ts`, `packages/imaging/src/color/{icc-profile,icc-transform,icc-temp-file}.ts`, `packages/imaging/src/acb/{acb-types,acb-parser}.ts` 및 회귀 테스트(`P32-T01`~`P32-T24`)

### 적용 내역 (`WU-P32-01` ~ `WU-P32-11`)
* `WU-P32-01` (`M-01`, `L-01`): `color-swatch.ts` — `hasOnlyAllowedLegacyKeys`에서 non-enumerable `kind` 및 명시적 스냅샷 우선 검사; `sanitizeSwatchForSerialization`·`validateSwatchGraph`에 스냅샷 전달 통일 (`P32-T01`~`P32-T04`).
* `WU-P32-02` (`M-02`): `srgb-profile.ts` — 내장 sRGB v2.1 `wtpt` 태그를 D65(`[62290, 65536, 71358]`)로 수정(헤더 illuminant D50 유지, `P32-T05`~`P32-T06`).
* `WU-P32-03` (`M-03`): `overprint-gs.ts` — 공유/상속 `/Resources`·`/ExtGState`를 페이지 로컬 `PDFDict`로 복제한 뒤 `/GS-*` 등록 (`P32-T07`~`P32-T08`).
* `WU-P32-04` (`M-04`): `overprint-gs.ts` — `strokeOverprint === true && fillOverprint === false` 시 `explicitKnockout` 없이도 `/op false` 자동 방출(`ISO 32000-1 Table 58`, 단독 `{ strokeOverprint: true }` / `{ fillOverprint: false }` 계약 유지, `P32-T09`~`P32-T11`).
* `WU-P32-05` (`L-02`): `pdf/index.ts` — `type PdfSpotProfile`, `type PdfMixingHintOptions` 배럴 export 추가 (`P32-T12`).
* `WU-P32-06` (`L-03`): `icc-profile.ts` — `XYZ ` 태그 길이 `(tag.length - 8) % 12 === 0` 검증 추가 (`P32-T13`~`P32-T14`).
* `WU-P32-07` (`L-04`): `icc-profile.ts` — `ncl2` 태그 존재 시 비-`nmcl` 프로파일에서도 구조 검증 수행 (`P32-T15`).
* `WU-P32-08` (`L-05`): `icc-profile.ts` — `mluc` `strLen > 0` 시 `strOffset % 2 === 0` 정렬 검증 추가 (`P32-T16`~`P32-T17`).
* `WU-P32-09` (`L-06`, `L-07`): `icc-transform.ts` — `transformRgbToLabWithIccSync`에서 `formatSyncExecErrorDetail` 재사용; `icc-temp-file.ts` — `{ flag: 'wx', mode: 0o600 }` 적용 (`P32-T18`~`P32-T20`).
* `WU-P32-10` (`L-08`): `acb-types.ts`, `acb-parser.ts` — `parseAcb(bytes, options?: ParseAcbOptions)`에 opt-in `allowNonStandardPageSelector?: boolean`(기본 `false`) 추가 (`acb/index.ts` `export *`로 자동 re-export, `serializeAcb` 엄격 검증 유지, `P32-T21`~`P32-T24`).

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (161/161 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 대상 10개 파일 **10/10 files (308/308 tests) PASS**.
* `@publix/pdf-renderer`: `tsc --noEmit` **PASS**, `cross-package-ssot-parity.test.ts` **4/4 PASS**.
* `packages/layout-element` · `@publix/dtp-dto`: `tsc --noEmit` **PASS**.

---

## Patch 33 검증/패치 로그 — Core · Imaging · Submodule SSOT 패리티 (H-01~H-02, M-01~M-04, L-01~L-06, 2026-12-30)

* **기준 커밋**: `publix` `dcbc54a6` (`packages/layout-element` 서브모듈 `5e327da`)
* **대상**: `packages/core/src/lib/{color-swatch,color-swatch-graph}.ts`, `layout-engine-parity.d.ts`, `packages/imaging/src/color/{icc-profile,icc-transform}.ts`, `packages/imaging/src/image/spot-raster-to-pdf.{ts,test.ts}`, `packages/layout-element/src/engine/{color-resolver,color-conversion}.ts`, `packages/layout-element/src/types/style/color.type.ts`

### 적용 내역 (`WU-P33-01` ~ `WU-P33-13`)
* `WU-P33-01` (`H-01`): `spot-raster-to-pdf.test.ts:560` — ISO 32000-1 Table 72 준수 기대치 `['Cyan', 'Magenta', 'Yellow', 'Black']`로 교정 (`spot-color-space.ts` 출력 유지).
* `WU-P33-02` (`M-01`): `color-swatch.ts` — `sanitizeSwatchForSerialization` base 스냅샷을 `{ kind: rawKind }`로 시드하고 루프에서 `key === 'kind'` 제외(TOCTOU 및 non-enumerable `kind` 누락 방지, `P33-T01`~`P33-T02`).
* `WU-P33-03` (`M-03`): `color-swatch-graph.ts` — `validateSwatchGraph` 엔트리당 `entryKind` 1회 스냅샷 고정(`P33-T03`).
* `WU-P33-04` (`L-03`): `color-swatch.ts` — `isValidIdentifierString`에 `value !== 'default'` 및 `!hasLoneUtf16Surrogate(value)` 추가(`P33-T04`~`P33-T05`).
* `WU-P33-05` (`M-02`): `icc-transform.ts` — `runMagickBatch`/`getLabTransportConfigSync`/`transformRgbToLabWithIccSync` 임시 파일 생성에 `{ flag: 'wx', mode: 0o600 }` 적용.
* `WU-P33-06` (`L-01`): `icc-profile.ts` — `chad` 태그 존재 시 `sf32` / 정확히 44바이트 검증 추가(`P33-T07`~`P33-T08`).
* `WU-P33-07` (`L-02`): `icc-transform.ts` — `getLabTransportConfig` ↔ `getLabTransportConfigSync` 캐시 공유(`P33-T09`).
* `WU-P33-08` (`L-04`): `spot-raster-to-pdf.ts` — `PDF_PROCESS_COLORANT_ORDER` 명시적 사용.
* `WU-P33-09` (`H-02`): `layout-element/src/engine/color-resolver.ts` — `isValidBookRefText`에 `!hasLoneUtf16Surrogate(value)` 추가(`P33-T10`).
* `WU-P33-10` (`M-01(sub)`, `L-05`): `layout-element` `color-resolver.ts` — `hasOnlyAllowedLegacyKeys` 스냅샷, `isValidIdentifierString`, base `{ kind: rawKind }` 시드 동기화; `color.type.ts` — `PDF_PROCESS_COLORANT_ORDER`, `PDF_NAME_DELIMITER_BYTES`, `FORBIDDEN_ALIAS_TARGETS` 추가.
* `WU-P33-11` (`M-04`): `layout-element` `color-resolver.ts` — `normalizeSwatchEntry` 검증·`-0` 정규화 패리티 동기화 (`layout-engine-parity.d.ts` 보강, `P33-T11`).
* `WU-P33-12` (`L-06`): `layout-element` `color-conversion.ts` — `labD50ToSrgb`/`applyTintToRgb`/`blendSubtractiveInksToRgb` `null`/비배열 `RangeError` 가드 동기화(`clampPercent`/`clampByte` NaN 클램프 계약 보존).

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (164/164 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **39/39 files (674 passed, 1 skipped, 0 failed) PASS**.
* `packages/layout-element`: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.

---

## Patch 34 검증/패치 로그 — 단일 스냅샷 `normalizeSwatchEntry` · `wx`/`0o600` 스파이 · 교차 패리티 (2026-12-30)

* **기준 커밋**: `publix` `8f9c7c37` (`packages/layout-element` 서브모듈 `646da0d`)
* **대상**: `packages/core/src/lib/{color-swatch,color-swatch.test,layout-engine-parity.d,cross-package-ssot-parity.test}.ts`, `packages/imaging/src/color/icc-transform.test.ts`, `packages/layout-element/src/engine/{color-resolver,color-conversion}.ts`

### 적용 내역 (`WU-P34-01` ~ `WU-P34-05`)
* `WU-P34-01`: `icc-transform.test.ts` — `node:fs` (`promises.writeFile`, `writeFileSync`) 래핑 스파이로 `getLabTransportConfigSync`, `transformRgbToLabWithIccSync`, `runMagickBatch`의 `{ flag: 'wx', mode: 0o600 }` 옵션 직접 단언 (`P34-T01`).
* `WU-P34-02`: `color-swatch.ts` — `normalizeSwatchEntry`에서 `kind` 및 `c/m/y/k`를 단일 스냅샷으로 읽도록 통합(기존 `RangeError` 메시지·참조 동일성 유지, `P34-T02`~`P34-T03`).
* `WU-P34-03`: `packages/layout-element/src/engine/color-resolver.ts` — `normalizeSwatchEntry`를 `WU-P34-02`와 동일 단일 스냅샷 로직으로 SSOT 동기화.
* `WU-P34-04`: `packages/layout-element/src/engine/color-conversion.ts` — `applyTintToRgb`·`blendSubtractiveInksToRgb`의 stale `@throws 없음` JSDoc을 실제 `RangeError` 계약에 맞게 정정.
* `WU-P34-05`: `layout-engine-parity.d.ts` — `@layout-engine/color-conversion.js` 타입 선언 추가; `cross-package-ssot-parity.test.ts` — 단일 읽기 패리티(`P34-T04`) 및 `color-conversion` `RangeError` 가드 실측 테스트(`P34-T05`) 추가.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (168/168 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 전체 **39/39 files (675 passed, 1 skipped, 0 failed)** (`icc-transform.test.ts` **52/52 PASS**).

---

## Patch 35 검증/패치 로그 — Submodule SSOT · PSD/TIFF · MixingHints · ICC 겹침 · PDF/X 헤더 (H-01~H-03, M-01~M-04, L-01~L-05, 2026-12-30)

* **기준 커밋**: `publix` `5965b212` (`packages/layout-element` 서브모듈 `e090e4f`)
* **대상**: `packages/layout-element/src/engine/{color-resolver,color-conversion}.ts`, `packages/core/src/lib/{color-swatch-graph,layout-engine-parity.d,cross-package-ssot-parity.test}.ts`, `packages/imaging/src/image/{psd-tiff-spot-parser,spot-raster-to-pdf}.ts`, `packages/imaging/src/pdf/{spot-color-space,overprint-gs}.ts`, `packages/imaging/src/color/icc-profile.ts`

### 적용 내역 (`WU-P35-01` ~ `WU-P35-12`)
* `WU-P35-01` (`H-01`): `layout-element` `color-resolver.ts` — `resolveEffectiveSpotName` 헬퍼 도입, 7개 지점에서 `spotName: null` 폴백 제거(`core` SSOT 정합, `P35-T01`).
* `WU-P35-02` (`H-02`): `layout-element` `color-resolver.ts` — `normalizeSpotPlateKey`(`.normalize('NFC').trim().toLowerCase()`) 도입 및 Mixed Ink 병합 키 2곳 동기화(`P35-T02`).
* `WU-P35-03` (`M-01`): `layout-element` `color-resolver.ts` — `tryNormalizeSwatchEntry` 안전 래퍼로 `isValidMixedInkSpotComponent`·`_resolveEntry` 비던짐 계약 복원(`P35-T03`).
* `WU-P35-04` (`L-02`): `layout-element` `color-conversion.ts` — `opacityToHex` 비유한 입력(`NaN`/`±Infinity`) `'00'` 가드(`P35-T04`).
* `WU-P35-05` (`L-01`): `color-swatch-graph.ts` — `snapshotEntryRecord` 및 `snapshottedSet` 도입으로 `validateSwatchGraph` 엔트리·맵 getter TOCTOU 제거(`P35-T05`).
* `WU-P35-06`: `layout-engine-parity.d.ts`, `cross-package-ssot-parity.test.ts`, `color-swatch-graph.test.ts` — `P35-T01`~`P35-T05` 추가.
* `WU-P35-07` (`H-03`): `psd-tiff-spot-parser.ts` — TIFF `PhotometricInterpretation` 명시 허용(`SEPARATED`/`WHITE_IS_ZERO`/`BLACK_IS_ZERO`, 그 외 예외, `P35-T06`~`P35-T07`).
* `WU-P35-08` (`M-02`): `spot-color-space.ts` — `hasOrder || hasExplicitSolidities`일 때만 `processSolidityDefs` 검증·기록(`P35-T08`; `P31-T12`/`P31-T13` 기대치 현행 계약으로 갱신).
* `WU-P35-09` (`M-03`): `psd-tiff-spot-parser.ts` — IRB `0x042B`(1067) Lab alternate 허용(`P35-T09`).
* `WU-P35-10` (`M-04`, `L-04`): `psd-tiff-spot-parser.ts` — PSD 0×0 크기 거부, 1-bit CMYK `invertPlane(..., depth)` 수정, TIFF strip 파일 크기 상한 검증(`P35-T10`~`P35-T12`).
* `WU-P35-11` (`L-03`): `icc-profile.ts` — 태그 페이로드 부분 겹침 거부(완전 동일 공유 범위 허용, `P35-T13`~`P35-T14`).
* `WU-P35-12` (`L-05`): `overprint-gs.ts` — `profile: 'pdfx1a'` 투명도(`ca`/`CA < 1`) `RangeError` 가드(`P35-T15`); `spot-raster-to-pdf.ts` — `useObjectStreams: profile !== 'pdfx1a'` 및 `%PDF-1.3`/`%PDF-1.6` 헤더 정렬(`P35-T16`).

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (170/170 tests) PASS**.
* `@publix/imaging`: `tsc --noEmit` **PASS**, 전체 **39/39 files (680 passed, 1 skipped, 0 failed)**.

---

## Patch 36 검증/패치 로그 — Core 심층 스냅샷 · Submodule Lab/None/MixedInk · ICC O(N log N)/v4 mluc/wtpt/desc · ACB C1 · PSD/TIFF 패리티 · Overprint (H-01~H-05, M-01~M-10, L-01~L-07, 2026-12-30)

* **기준 커밋**: `publix` `2abd6369` (`packages/layout-element` 서브모듈 `612dcd1`)
* **대상**: `packages/core/src/lib/{color-swatch-graph,layout-engine-parity.d,cross-package-ssot-parity.test,color-swatch-graph.test}.ts`, `packages/layout-element/src/engine/{color-resolver,color-conversion}.ts`, `packages/imaging/src/color/{icc-profile,icc-profile.test}.ts`, `packages/imaging/src/acb/{acb-types,acb-parser.test,acb-writer.test}.ts`, `packages/imaging/src/image/{psd-tiff-spot-parser,psd-tiff-spot-parser.test}.ts`, `packages/imaging/src/pdf/{overprint-gs,overprint-gs.test}.ts`

### 적용 내역 (`WU-P36-01` ~ `WU-P36-22`)
* `WU-P36-01` (`H-01`): `color-swatch-graph.ts` — `validateMixedInkGroups`에서 `swatches` 스냅샷 생성 및 `ink.type === 'spot'` 분기 `target` 단일 조회·방어 가드(`P36-T01`).
* `WU-P36-02` (`M-01`): `color-swatch-graph.ts` — `snapshotPlainObject` 도입 및 `snapshotEntryRecord`의 `cmyk`/`lab`/`bookRef`/`components` 1단계 심층 스냅샷(`P36-T02`).
* `WU-P36-03` (`L-01`): `color-swatch-graph.ts` — `isSpotEntry`의 `entry.kind` 단일 조회화(`P36-T03`).
* `WU-P36-04` (`H-02`): `layout-element` `color-resolver.ts` — `_collectMergedMixedInkComponents`에 `comp.type !== 'spot' || typeof comp.name !== 'string'` 가드(`P36-T04`).
* `WU-P36-05` (`H-03`): `layout-element` `color-resolver.ts` — `hasValidLab` 도입 및 `buildAlternateSpec`·`_resolveBaseRgb`의 Lab/CMYK 명시 키 복사 정규화(`P36-T05`).
* `WU-P36-06` (`M-02`): `layout-element` `color-resolver.ts` — `_resolvesToNone` 헬퍼 추가로 `getCSSColor`에서 `[None]` 참조 tint 체인 `'transparent'` 반환 및 순환 방어(`P36-T06`, `getCSSColor` JSDoc 연결 유지).
* `WU-P36-07` (`M-03`): `layout-element` `color-resolver.ts` — mixed-ink 컴포넌트 검사 3개 지점을 `isPlainObjectRecord(comp)`로 통일(`P36-T07`).
* `WU-P36-08` (`L-02`): `layout-element` `color-conversion.ts` — `labD50ToSrgb` `@throws {RangeError}` JSDoc 동기화.
* `WU-P36-09` (`H-04`): `icc-profile.ts` — 동일 `[offset, end)` 중복 제거 + O(N log N) 정렬·선형 스위프 겹침 검출(`P36-T09`, 20,000태그 테스트 < 15 ms).
* `WU-P36-10` (`M-04`): `icc-profile.ts` — ICC v4(`major === 4`)에서 `desc`·`cprt`를 `mluc` 전용으로 강제(`P36-T10`; 기존 `허용된 ICC v4 마이너 버전을 통과시킨다` 테스트 픽스처를 유효 v4 `mluc`로 정정).
* `WU-P36-11` (`M-05`): `icc-profile.ts` — `wtpt` 태그 존재 시 정확히 20바이트(1 XYZ 트리플) 강제(`P36-T11`; 기존 `validTwoXyz` 픽스처를 `rXYZ` 32바이트로 정정).
* `WU-P36-12` (`L-04`): `icc-profile.ts` — ICC v2 `desc` 파서에서 `unicodeOffset`/`scriptOffset` 이후 1~3바이트 `0x00` 정렬 패딩 허용(`P36-T12`; 기존 `truncScript` 픽스처에 비-0 트레일링 바이트 지정).
* `WU-P36-13` (`L-03`): `acb-types.ts` — `assertValidRawCodeBytes`에서 Latin-1 C1 제어 바이트(`0x80..0x9F`) 차단 및 JSDoc 갱신(`P36-T13`; 기존 `P30-T32`/`P1-M9` 픽스처를 인쇄 가능 Latin-1 `0xC0`/`0xE9`로 정정).
* `WU-P36-14` (`H-05`): `psd-tiff-spot-parser.ts` — `detectPsdTransparency`에 `layerInfoLen < 2n || layerInfoLen > totalSectionLen - lenFieldBytes` 가드(`P36-T14`).
* `WU-P36-15` (`L-06`): `psd-tiff-spot-parser.ts` — `readPsdLayerTransparency` 헬퍼로 헤더 6/10바이트만 peek 후 `r.skip` 처리(전체 섹션 힙 복사 제거, `P36-T15`).
* `WU-P36-16` (`M-06`): `psd-tiff-spot-parser.ts` — TIFF `Predictor` tag 317에서 `1`/`2` 외 값 명시적 예외(`P36-T16`).
* `WU-P36-17` (`M-07`): `psd-tiff-spot-parser.ts` — TIFF `PlanarConfiguration` tag 284에서 `1`/`2` 외 값 명시적 예외(`P36-T17`).
* `WU-P36-18` (`M-08`): `psd-tiff-spot-parser.ts` — `readTiffMetadata`에 `PhotometricInterpretation` 허용 목록(`0`/`1`/`5`) 검증 패리티(`P36-T18`).
* `WU-P36-19` (`M-09`): `psd-tiff-spot-parser.ts` — `readPsdMetadata`에 `width === 0 || height === 0` 검증 패리티(`P36-T19`).
* `WU-P36-20` (`M-10`, `L-05`): `psd-tiff-spot-parser.ts` — `readPsdMetadata` Grayscale+Spot 거부 및 절단 Layer 섹션 예외 패리티(`P36-T20`).
* `WU-P36-21` (`L-07`): `overprint-gs.ts` — `profile: 'pdfx1a'`에서 `normalizeOpacity` 전 비유한 `fillOpacity`/`strokeOpacity` 조기 `RangeError` 가드(`P36-T21`).

### 검증 결과 (`WU-P36-22`)
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (174/174 tests) PASS**.
* `packages/layout-element`: `tsc --noEmit` **PASS** (서브모듈 `dist/` 미빌드).
* `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **39/39 files (683 passed, 1 skipped, 0 failed)**.

---

## Patch 37 검증/패치 로그 — 구조적 7대 원인 근본 개선 (H-01~H-02, M-01~M-08, L-01~L-08, 2026-12-30)

* **기준 커밋**: `publix` `78b84489` (`packages/layout-element` 서브모듈 `a374b63`)
* **대상**: `packages/core/src/lib/{color-swatch-graph,color-swatch-graph.test,layout-engine-parity.d,cross-package-ssot-parity.test}.ts`, `packages/layout-element/src/engine/{document-normalize,color-resolver,color-conversion}.ts`, `packages/imaging/src/color/{icc-profile,icc-profile.test}.ts`, `packages/imaging/src/acb/{acb-types,acb-parser,acb-writer,acb-parser.test,acb-writer.test}.ts`, `packages/imaging/src/image/{psd-tiff-spot-parser,psd-tiff-spot-parser.test}.ts`, `packages/imaging/src/pdf/{draw-text-decoration,spot-color-draw.test,overprint-gs,overprint-gs.test}.ts`

### 적용 내역 (`WU-P37-01` ~ `WU-P37-18`)
* `WU-P37-01` (`H-01`): `color-swatch-graph.ts` — `validateMixedInkGroups`에서 `groups`(`Array.from`), `group`, `group.inks`, `ink` 필드 일괄 스냅샷(단일 조회, `P37-T01`).
* `WU-P37-02` (`H-02`): `layout-element` `document-normalize.ts` — `color-resolver.ts`의 `normalizeSpotPlateKey`(NFC) 및 `isPlainObjectRecord` 재사용으로 중복 제거(`P37-T02`).
* `WU-P37-03` (`M-02`, `M-03`): `document-normalize.ts` — `MIXED_INK_RAMP_EPSILON = 1e-9`, `MAX_MIXED_INK_GROUP_COMBINATIONS = 4096`, `id`/`name` 앞뒤 공백·금지키·`isPlainObjectRecord` 패리티(`P37-T03`).
* `WU-P37-04` (`L-01`): `document-normalize.ts` — `normalizeInkManager` 키/`aliasTo` 공백·`'default'`·제어문자·구분자 검증(프로세스 잉크 `aliasTo` 허용 유지, `P37-T04`).
* `WU-P37-05` (`M-01`): `color-resolver.ts` — `_resolvesToNone`을 빈/무효 `mixed-ink`(및 그 `tint`)까지 확장해 `'transparent'` 반환(`P37-T05`; `P36-T04` 기대치 현행 계약으로 갱신).
* `WU-P37-06` (`L-02`): `color-resolver.ts` `isSpot` 및 `color-conversion.ts` `hexToRgb` 비문자열 런타임 가드(`P37-T06`).
* `WU-P37-07` (`L-03`): `color-conversion.ts` `rgbToHex` 채널 클램프·반올림·`-0`/`NaN`/`Infinity`·비객체 방어(`P37-T07`).
* `WU-P37-08` (`M-04`): `icc-profile.ts` — `mluc` 검증 강화(`recordCount >= 1`, `recordSize === 12`, 중복 로캘·문자열 부분 겹침·`strOffset < recordsEnd`, `P37-T08`).
* `WU-P37-09` (`M-05`): `icc-profile.ts` — 헤더 `dateTime`(§7.2.7, all-zero 허용) 및 예약 플래그 비트 2~15(`0x0000fffc`, §7.2.11) 검증(`P37-T09`).
* `WU-P37-10` (`M-06`): `icc-profile.ts` — ICC v2(`major === 2`) `desc`/`cprt`에서 v4 전용 `mluc` 차단(`P37-T10`; 기존 합성 `mluc` 테스트 픽스처 5건 v4로 정정).
* `WU-P37-11` (`L-04`): `icc-profile.ts` — ICC v2 `desc` `isZeroAlignmentPad`에 `tag.length % 4 === 0` 경계 조건 추가(`P37-T11`).
* `WU-P37-12` (`L-05`): `acb-types.ts` `assertValidUtf16String` 도입 및 `acb-parser.ts`/`acb-writer.ts` 단독 서로게이트 차단(`P37-T12`).
* `WU-P37-13` (`L-06`): `acb-writer.ts` `serializeAcb(book, { allowNonStandardPageSelector?: boolean })` 추가(파서 라운드트립 대칭, `P37-T13`).
* `WU-P37-14` (`M-07`): `psd-tiff-spot-parser.ts` — 공용 `validatePsdHeaderFields` 추출 및 `parsePsdSpotRasterBytes`·`readPsdMetadata` 통합(`P37-T14`).
* `WU-P37-15` (`M-08`): `psd-tiff-spot-parser.ts` — 공용 `validateTiffHeaderFields` 추출 및 `parseTiffSpotRasterBytes`·`readTiffMetadata` 통합(`P37-T15`).
* `WU-P37-16` (`L-07`): `draw-text-decoration.ts` — fill 전용 `strokeOpacity: 1` 통일(`P37-T16`; `spot-color-draw.test.ts` 기대치 `{ ca: 0.5 }`로 정정).
* `WU-P37-17` (`L-08`): `overprint-gs.ts` — `fillOverprint === true && strokeOverprint === false` 시 `/OP false` 대칭 방출(`P37-T17`).

### 검증 결과 (`WU-P37-18`)
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (176/176 tests) PASS**.
* `packages/layout-element`: `tsc --noEmit` **PASS** (서브모듈 `dist/` 미빌드).
* `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **39/39 files (688 passed, 1 skipped, 0 failed)**.

---

## Patch 38 검증/패치 로그 — 5대 구조 축 통합 (CORE-01~07, ACBIC-01~02, IMG-01, PDF-01, 2026-12-30)

* **기준 커밋**: `publix` `bab6be6c` (`packages/layout-element` 서브모듈 `2fd6e58`)
* **대상**: `packages/core/src/lib/{color-swatch,color-swatch-graph,color-swatch-graph.test,layout-engine-parity.d,cross-package-ssot-parity.test}.ts`, `packages/layout-element/src/engine/{color-resolver,document-normalize,color-references}.ts`, `packages/imaging/src/color/{icc-profile,icc-profile.test}.ts`, `packages/imaging/src/image/{spot-raster-to-pdf,spot-raster-to-pdf.test}.ts`, `packages/imaging/src/pdf/{spot-color-space,opacity-gs,draw-*,overprint-gs.test,spot-color-draw.test}.ts`

### 적용 내역 (`WU-P38-01` ~ `WU-P38-14`)
* `WU-P38-01` (`CORE-07`): `color-swatch.ts` `isValidIdentifierString` export 및 `color-swatch-graph.ts` `groupId`/`MixedInkGroupDef.id`/`name` 검증 통일(`'default'`·단독 서로게이트 거부, `P38-T07`).
* `WU-P38-02` (`CORE-02`, `CORE-06`, `CORE-07`): `layout-element` `color-resolver.ts` — `isValidIdentifierString`, `isReservedSpotColorantName`, `tryNormalizeSwatchEntry` export.
* `WU-P38-03` (`CORE-01`, `CORE-04`, `CORE-07`): `document-normalize.ts` — `normalizeInkManager` `isPlainObjectRecord` 가드(`inks: null` 크래시 방지, `P38-T01`), `ink.name` 잘못된 `normalizeSpotColorantName` 체크 제거(`'Brand/Red'` 키 + 유효 `spotName` 허용, `P38-T04`), `id`/`name`/`ink.name` `isValidIdentifierString` 통일(`P38-T07`).
* `WU-P38-04` (`CORE-02`, `CORE-06`): `color-references.ts` — `isProtectedSwatchName`에 대소문자 무시 `isReservedSpotColorantName` 적용(`P38-T06`), `normalizeSwatchEntry` 7곳을 비예외 `tryNormalizeSwatchEntry`로 전환(`P38-T02`).
* `WU-P38-05` (`CORE-05`): `color-references.ts` — `resolveMixedSpotPlateKey` 및 `mergeMixedComponents` `(type, NFC plate)` 키 분리, 무효 spot 성분 필터링(`P38-T05`).
* `WU-P38-06` (`CORE-03`): `color-references.ts` — `cleanupMixedInkGroupsAfterReplacement` 무조건 실행 및 중복/무효 spot 제거(`P38-T03`).
* `WU-P38-07` (`ACBIC-01`): `icc-profile.ts` — `mAB `/`mBA ` `clutOffset === 0 && inCh !== outCh` 거부(`P38-T08`; 기존 `badB2A` `A2B0` `mft1` 및 `sharedCurve` `CLUT`+`aCurve` 정합화).
* `WU-P38-08` (`ACBIC-02`): `icc-profile.ts` — 헤더 `dateTimeNumber` `dtYear >= 1` 및 월별 일수(윤년 포함) 검증(`P38-T09`, all-zero 허용 유지).
* `WU-P38-09` (`IMG-01`): `spot-raster-to-pdf.ts` — 비태그 RGB 스팟 래스터에 `pdfx4.srgbIccProfile` 전달 복원(`P38-T10`).
* `WU-P38-10` (`PDF-01`): `spot-color-space.ts` `PdfColorSpaceRegistry.profile` 노출, `opacity-gs.ts` `buildOpacityGraphicsStateOperator` 4번째 인자 `profile` 추가.
* `WU-P38-11` (`PDF-01`): `draw-background`, `draw-border`, `draw-column-rules`, `draw-diagonal`, `draw-line`, `draw-table-border`, `draw-text-decoration` 7개 헬퍼에 `profile?: PdfSpotProfile` 및 `effectiveProfile = config.profile ?? config.colorRegistry?.profile` 전파(`P38-T11`).

### 검증 결과 (`WU-P38-14`)
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (178/178 tests) PASS**.
* `packages/layout-element`: `tsc --noEmit` **PASS** (서브모듈 `dist/` 미빌드).
* `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **39/39 files (692 passed, 1 skipped, 0 failed)**.

---

## Patch 39 검증/패치 로그 — IRB `1006` · Ink Alias SSOT · `color-references` 방어 · `'default'` 격리 · ICC `pseq`/`XYZ`/`gamt` (IMG-01, CORE-01~06, ICC-01~03, 2026-12-30)

* **기준 커밋**: `publix` `ff5d94b7` (`packages/layout-element` 서브모듈 `03b975f`)
* **대상**: `packages/imaging/src/image/{psd-tiff-spot-parser,psd-tiff-spot-parser.test}.ts`, `packages/imaging/src/color/{icc-profile,icc-profile.test}.ts`, `packages/layout-element/src/engine/{ink-alias,document-normalize,book-sync,color-references,color-resolver}.ts`, `packages/core/src/lib/{layout-engine-parity.d,cross-package-ssot-parity.test}.ts`

### 적용 내역 (`WU-P39-01` ~ `WU-P39-12`)
* `WU-P39-01` ~ `WU-P39-02` (`IMG-01`): `psd-tiff-spot-parser.ts` `parsePascalNameSeries` — IRB `1006` 무패딩 Pascal 규격 복원(항목 간 짝수 패딩 스킵 제거) 및 `while (r.available() > 0)`으로 마지막 빈 이름(`0x00`) 보존(`P39-T02`, 4건).
* `WU-P39-03` (`CORE-04`, `CORE-06`): `ink-alias.ts` — `FORBIDDEN_INK_KEYS`, `isSameInkPlate`, `isValidInkManagerKey`, `isValidInkAliasTargetName` SSOT 정의 및 `breakInkAliasCycles` NFC/대소문자 정규화(`P39-T03`).
* `WU-P39-04` (`CORE-04`, `CORE-06`): `document-normalize.ts` — `normalizeInkManager`가 `ink-alias.ts` SSOT를 직접 사용하도록 통합(프로세스 원색 키 허용 유지, 미사용 `normalizeSpotColorantName` import 제거, `FORBIDDEN_INK_KEYS` re-export, `P39-T04`).
* `WU-P39-05` (`CORE-01`): `book-sync.ts` — `omitUndefinedFields`·`buildValidColorNames`·`assertNoColorSwatchCycle`·`planInkManager`에 `isPlainObjectRecord`·`tryNormalizeSwatchEntry`·`ink-alias.ts` SSOT 전면 적용(`P39-T05`).
* `WU-P39-06` (`CORE-02`, `CORE-03`): `color-references.ts` — `isInvalidAliasTarget` SSOT 강화, `inkManager.inks`/`mixedInkGroups`/`mixed-ink.components` 오염 값 방어, `rename`/`replace`/`merge` 대상명 `'default'`·`FORBIDDEN_INK_KEYS` 차단(`P39-T06`).
* `WU-P39-07` (`CORE-05`): `color-resolver.ts` — `has()`/`keys()`에서 `'default'` 및 `FORBIDDEN_SWATCH_KEYS` 격리(`P39-T07`).
* `WU-P39-08`: `layout-engine-parity.d.ts` 및 `cross-package-ssot-parity.test.ts` — Patch 39 `ink-alias`·`book-sync`·`color-references`·`ColorResolver` 회귀 테스트 추가.
* `WU-P39-09` (`ICC-01`): `icc-profile.ts` — `link` 프로파일 필수 태그 `pseq`(타입 `'pseq'`, 최소 12바이트) 검증 추가(`P39-T09`, 기존 `link` 합성 픽스처 6건 `pseq` 보강).
* `WU-P39-10` (`ICC-02`): `icc-profile.ts` — `*XYZ`/`*TRC` 접미사 휴리스틱을 표준 태그 화이트리스트(`wtpt`/`bkpt`/`lumi`/`rXYZ`/`gXYZ`/`bXYZ`, `rTRC`/`gTRC`/`bTRC`/`kTRC`)로 교체하고 단일 XYZ 20바이트 정확 길이 강제(`P39-T10`, `validTwoXyz` 갱신 및 `cXYZ`/`xTRC` 프라이빗 태그 허용 검증).
* `WU-P39-11` ~ `WU-P39-12` (`ICC-03`): `icc-profile.ts` — `gamt` 상시 검증(`ALLOWED_B2A_LUT_TYPES`, `pcs -> 1`) 및 `strictOutputTags?: boolean` 옵션 추가(`P39-T11`, `P39-T12`, 번들 CMYK 프로파일 3종 `strictOutputTags: true` 통과 확인).

### 검증 결과
* `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (179/179 tests) PASS**.
* `packages/layout-element`: `tsc --noEmit` **PASS** (서브모듈 `dist/` 미빌드).
* `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **39/39 files (694 passed, 1 skipped, 0 failed)**.

---

## Patch 40 검증/패치 로그 — TIFF PackBits/MacRoman · PDF opacity 유한성 · ICC pseq/v2-v4 · 각주 외곽선 상속 · Core/layout-element SSOT (2026-12-30)

* **기준**: 메인 `7a7ec2c7` / 서브모듈 `packages/layout-element` `0f41bc3`
* **작업 단위 (`WU-P40-01` ~ `WU-P40-13`, 결함 12건: High 1 · Medium 3 · Low 8)**
  * `WU-P40-01` (`IMG-01`, High): `packages/imaging/src/image/psd-tiff-spot-parser.ts` — TIFF PackBits 다중 행 루프 `srcOffset = decoded.consumed` → `srcOffset += decoded.consumed` 누적 버그 수정 (`P40-T01`: 8-bit/16-bit 다중 행 literal/repeat/no-op 테스트 통과).
  * `WU-P40-02` (`IMG-02`, Medium): `packages/imaging/src/image/psd-tiff-spot-parser.ts` — 공식 128항목 `MAC_ROMAN_HIGH_TABLE` 및 `decodeMacRoman` 도입, `parsePascalNameSeries` IRB `1006` 디코딩을 MacRoman으로 전환 (`P40-T02`: `0xA8`→`®`, `0xAA`→`™`, `0x8E`→`é`).
  * `WU-P40-03` (`PDF-01`, Low): `draw-background.ts`, `draw-border.ts`, `draw-column-rules.ts`, `draw-diagonal.ts`, `draw-table-border.ts`, `draw-text-decoration.ts` 6개 파일의 `isLegacy` opacity 판정을 `Number.isFinite(config.opacity) && config.opacity >= 1`로 통일 (`P40-T03`: `opacity: Infinity` + `profile: 'pdfx1a'` → `RangeError`).
  * `WU-P40-04` (`ICC-02`, Low): `packages/imaging/src/color/icc-profile.ts` — `STANDARD_SINGLE_XYZ_TAGS`와 중복되는 단독 `wtpt` 검사 제거.
  * `WU-P40-05` (`ICC-01`, Medium): `packages/imaging/src/color/icc-profile.ts` — `validatePseqTag` 추가 (`count === 0` 최소 12B 허용, `count > Math.floor((length - 12) / 20)` O(1) 상한 검사, 내장 v4 `mluc`/v2 `desc` 쌍 검증) (`P40-T05`).
  * `WU-P40-06` ~ `WU-P40-07` (`ICC-03`, Low): `packages/imaging/src/color/icc-profile.ts` — `ALLOWED_LUT_TYPES_V2`/`V4` 및 `ALLOWED_TRC_TYPES_V2`/`V4` 분리(`STANDARD_TRC_TAGS`, `A2B_TAGS`, `B2A_TAGS`, `gamt`), `icc-profile.test.ts` 합성 v2 픽스처 8건을 v4+`mluc`로 정합화 (`P40-T06`).
  * `WU-P40-08` (`LAYOUT-01`, Medium): `packages/layout-element/src/engine/paragraph-print.ts` — `buildFootnotePrintParts`에서 `outlineColor` 생략 시 채움 `chTint`/`chOverprint` 상속(`inheritsFillForOutline`).
  * `WU-P40-09` (`CORE-01`, Low): `packages/layout-element/src/engine/document-normalize.ts` — `normalizeMixedInkGroups`의 `seenInkKeys`를 `${ink.type}:${ink.name}` → `ink.name`으로 통일 (`P40-T09`).
  * `WU-P40-10` (`CORE-02`, Low): `packages/layout-element/src/engine/book-sync.ts`, `color-references.ts` — 사용자 정의 `colorType: 'process'` 스와치를 `aliasTo` 대상에서 거부(`PDF_PROCESS_COLORANT_NAMES`는 유지, `P40-T10`).
  * `WU-P40-11` (`CORE-03`, Low): `packages/layout-element/src/engine/book-sync.ts` — `planMixedInkGroups`에 비배열/null/비객체 방어 가드 추가 (`P40-T11`).
  * `WU-P40-12` (`CORE-04`, `CORE-05`, Low): `document-normalize.ts`, `color-references.ts`, `color-resolver.ts` — `'default'`, `FORBIDDEN_INK_KEYS`/`FORBIDDEN_SWATCH_KEYS`, 비유효 식별자 차단 통일 (`P40-T12`).
* **검증 결과 (`WU-P40-13`)**:
  * `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (180/180 tests) PASS**.
  * `packages/layout-element`: `tsc --noEmit` **PASS**.
  * `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **39/39 files (697 passed, 1 skipped, 0 failed) PASS**.

---

## Patch 41 검증/패치 로그 — IRB 1045 청크 · TIFF 6.0 타입 · 회전 유한성 · `validateMlucElement`/`pseq` SSOT · Alias/키/정규화 강화 (2026-12-30)

* **기준**: 메인 `de7cc062` / 서브모듈 `packages/layout-element` `48f607a`
* **작업 단위 (`WU-P41-01` ~ `WU-P41-12`, 확정 결함 12건: Medium 4 · Low 8)**
  * `WU-P41-01` (`IMG-A1`, Medium): `packages/imaging/src/image/psd-tiff-spot-parser.ts` — `UNICODE_DECODE_CHUNK_SIZE = 4096` + `decodeUtf16Units` 청크 디코딩 도입으로 IRB `1045` 200,000 코드 유닛 스택 오버플로 해소.
  * `WU-P41-02` (`IMG-A2`, Medium): `packages/imaging/src/image/psd-tiff-spot-parser.ts` — TIFF 6.0 표준 부호/부동소수점(`6/8/9/10/11/12`) 및 `IFD(13)` 지원, 미지원 확장 타입(`unitSize === 0`) 안전 스킵, 단일 `dataReader.bytes(size)` 경계 검증.
  * `WU-P41-03` (`PDF-A1`, Low): `draw-line.ts` 및 나머지 6개 `draw-*.ts` 헬퍼의 회전 가드를 `Number.isFinite(...) && Math.abs(...) >= 1e-9`로 일괄 통일.
  * `WU-P41-04` (`ICC-A1`, `ICC-A2`, Medium/Low): `packages/imaging/src/color/icc-profile.ts` — 공용 `validateMlucElement` 추출(최상위 `desc`/`cprt` 및 `pseq` 내장 `mluc` SSOT 공유) 및 v4 `pseq` 2B/4B 정렬 호환 커서 전진.
  * `WU-P41-05` (`ICC-A3`, `ICC-A4`, Low/Low): `packages/imaging/src/color/icc-profile.ts` — v2 `pseq` `desc` `scriptCount <= 67` 검사 및 `deviceClass === 'link'`의 `pseq count === 0` 거부(비-`link` 선택 태그는 유지).
  * `WU-P41-06` (`BOOK-A1`, `REF-A1`, Medium/Low): 서브모듈 `ink-alias.ts` `isValidCustomSpotAliasSwatch` SSOT 추가, `book-sync.ts` `planInkManager`에 `definedColors` 전달해 문서 `colors` 명시 키(process/tint/mixed-ink/손상)는 외부 별색 폴백에서 제외, `color-references.ts` `isInvalidAliasTarget` 통합.
  * `WU-P41-07` (`INK-A1`, Low): `ink-alias.ts` `isValidInkManagerKey` — 제어문자(`0x00–0x1F`, `0x7F`), `#`, UTF-8 127B 초과 거부(`P38-T04` 슬래시 키 `"Brand/Red"` 유지).
  * `WU-P41-08` (`NORM-A1`, Low): `document-normalize.ts` `normalizeColorSet` — `isPlainObjectRecord(raw)` 및 `isPlainObjectRecord(entry)` 적용.
  * `WU-P41-09` (`LAYOUT-A1`, Low): `paragraph-print.ts` — 도달 불가 `inheritsFillForOutline` 분기 제거(정정: 패치 40 `LAYOUT-01` 시점에 `resolveTextRunPaint(..., "outline", ...)`가 이미 fill color/tint/overprint를 상속하고 있었음을 정직하게 기록).
* **검증 결과 (`WU-P41-10` ~ `WU-P41-12`)**:
  * `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (181/181 tests) PASS**.
  * `packages/layout-element`: `tsc --noEmit` **PASS**.
  * `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **39/39 files (701 passed, 1 skipped, 0 failed) PASS**.

---

## Patch 42 검증/패치 로그 — 드리프트·정규화 SSOT · DOM 페인트 정합성 · `pseq`/`mluc` · `getTempDirSync` · PDF 경로 가드 (2026-12-30)

* **기준**: 메인 `04adac1e` / 서브모듈 `packages/layout-element` `dbc360c`
* **작업 단위 (`WU-P42-01` ~ `WU-P42-15`, 확정 결함 15건: High 1 · Medium 7 · Low 7)**
  * `WU-P42-01` (`LAYOUT-B1`, High): `book-sync.ts` `planDocumentSyncEvents` — `planInkManager` 5번째 인자 `colorsOutcome.next` 전달(`detectBookSyncDrift` ↔ `synchronizeBookDocument` 대칭 확보).
  * `WU-P42-02` (`LAYOUT-B2`, Medium): `ink-alias.ts` `isValidCustomSpotAliasSwatch` — 초입에 `if (!isValidInkManagerKey(name)) return false;` 추가(`P38-T04` 슬래시 키 `"Brand/Red"` 유지).
  * `WU-P42-03` (`LAYOUT-B3`, `LAYOUT-B5`, Medium/Low): `color-references.ts` `isNonSpotInkTarget`에 `isPlainObjectRecord(doc.colors)` 및 `normalized.systemRole !== undefined` 검사 통일, `doc.colors` 순회부에 `isPlainObjectRecord(entry)` 가드 통일.
  * `WU-P42-04` (`LAYOUT-B4`, Medium): `document-normalize.ts` `normalizeInkManager`에 `normalizedColors` 전달해 문서 `colors` 명시 비별색(`process`/`tint`/`mixed-ink`/`systemRole`)으로의 `aliasTo` 제거(외부 배치 별색 보존).
  * `WU-P42-05` (`LAYOUT-B6`, Medium): `text-frame.element.ts` — 상위 `textStyle.color`가 존재할 때 하위 `foldedInherit`의 `colorTint`/`colorOverprint` 상속 차단.
  * `WU-P42-06` (`LAYOUT-B7`, Low): `frame.element.ts` `data` setter — `backgroundColor`/`borderColor`와 `tint`/`overprint` 조건부 교체 계약 일치.
  * `WU-P42-07` (`LAYOUT-B8`, Low): `frame.element.ts`, `td.element.ts` — `getCSSColor` 반환이 `'transparent'`일 때 opacity hex 결합(`transparentFF`) 방지 및 타원 배경 판정 통일.
  * `WU-P42-08` (`ICC-B1`, `ICC-B2`, Medium/Low): `packages/imaging/src/color/icc-profile.ts` — `pseq` 엔트리 간 비-제로 2B 패딩 거부(`cursor = unpadded`), 비-`link` `count === 0` 잔여 바이트 거부, `nextKind === 'end'` 비-제로 패딩 거부, 루프 종료 후 `cursor !== end` 거부.
  * `WU-P42-09` (`ICC-B3`, Low): `icc-profile.ts` `validateMlucElement` — `strLen === 0` 빈 레코드의 `strOffset = 0` 오거부 해소(`if (strLen > 0 && strOffset < recordsEnd)`), `P37-T08` 픽스처 `len: 2, off: 0`으로 교정.
  * `WU-P42-10` (`ICC-B4`, Low): `packages/imaging/src/color/icc-transform.ts` `getTempDirSync` — `mkdirSync(resolved, { recursive: true, mode: 0o700 })` 보장.
  * `WU-P42-11` (`PDF-B1`, Medium): `packages/imaging/src/pdf/svg-to-pdf-ops.ts` — `case 'A'`에서 `curX`/`curY` 갱신 및 `lastWasCubic`/`lastWasQuad` 초기화.
  * `WU-P42-12` (`PDF-B2`, Medium): `packages/imaging/src/pdf/ellipse-path.ts` — `x, y, width, height` 유한성 가드 추가.
  * `WU-P42-13` (`PDF-B3`, Low): `packages/imaging/src/pdf/rounded-rect-path.ts` — 좌표/치수 유한성, 음수/비유한 반지름 클램핑 및 인접 변 비례 축소 가드 추가(두 경로 함수 모두 반영).
* **검증 결과 (`WU-P42-14` ~ `WU-P42-15`)**:
  * `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (182/182 tests) PASS**.
  * `packages/layout-element`: `tsc --noEmit` **PASS**.
  * `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **40/40 files (707 passed, 1 skipped, 0 failed) PASS**.

---

## Patch 43 검증/패치 로그 — ACB `Buffer` 복사 격리 및 제어문자/고립 서로게이트 가드 (2026-12-30)

* **기준**: 메인 `4fbbb665` / 서브모듈 `packages/layout-element` `badceb3`
* **작업 단위 (`WU-P43-01` ~ `WU-P43-05`, 확정 결함 3건: Medium 1 · Low 2)**
  * `WU-P43-01` (`ACB-01`, Medium): `packages/imaging/src/acb/acb-parser.ts` `readBytes` — `state.bytes.slice(...)`를 `new Uint8Array(state.bytes.subarray(...))`로 교체해 Node.js `Buffer` 입력 시 zero-copy 메모리 공유로 인한 `rawCode` 오염 차단.
  * `WU-P43-02` (`CORE-01`, Low): `packages/core/src/lib/color-swatch.ts` — `hasControlChar` export 전환 및 `isValidIdentifierString`에 `!hasControlChar(value)` 추가.
  * `WU-P43-03` (`CORE-01` SSOT 미러, Low): `packages/layout-element/src/engine/color-resolver.ts` — `hasControlChar`를 `isValidIdentifierString` 상단으로 이동(TDZ 방지)하고 `!hasControlChar(value)` 동기화.
  * `WU-P43-04` (`CORE-02`, Low): `packages/core/src/lib/color-swatch-graph.ts` — `hasControlChar` import/재내보내기 및 `validateSwatchGraph` 최상위 키에 `hasControlChar(swatchName) || hasLoneUtf16Surrogate(swatchName)` 차단 추가(`invalid-swatch-entry`).
  * `WU-P43-05`: `acb-parser.test.ts`, `color-swatch.test.ts`, `color-swatch-graph.test.ts`, `cross-package-ssot-parity.test.ts` 회귀/패리티 테스트 추가.

---

## Patch 44 검증/패치 로그 — ICC 정규 MD5·`desc`/`mluc` 규격, `ColorResolver` 캐시/채널 상한, ACB TOCTOU 제거 (2026-12-30)

* **기준**: 메인 `c1506979` / 서브모듈 `packages/layout-element` `11b40e1`
* **작업 단위 (`WU-P44-01` ~ `WU-P44-08`, 확정 결함 9건: High 1 · Medium 2 · Low 6)**
  * `WU-P44-01` (`ICC-01`, High): `packages/imaging/src/color/icc-profile.ts` `getIccProfileId` — 헤더 `84..99` 저장값 맹신 분기를 제거하고 항상 `ISO 15076-1 §7.2.18` 정규 MD5(바이트 `44..47`, `64..67`, `84..99` 제로 마스킹)를 계산하도록 일원화.
  * `WU-P44-02` (`ICC-02`, Low): `icc-profile.ts` — v2 `desc` 태그 `asciiCount < 1` 거부 가드 추가(`ICC.1:2001-12 §6.5.17`).
  * `WU-P44-03` (`ICC-03`, Low): `icc-profile.ts` `validateMlucElement` — 예약 바이트 `4..7 !== 0` 거부 가드 추가(`ISO 15076-1 §10.13`).
  * `WU-P44-04` (`CORE-LE-01`, Medium): `packages/layout-element/src/engine/color-resolver.ts` — `_collectMergedMixedInkComponents` 및 `_resolveMixedInkPrintSpec` 병합 후 `MAX_DEVICEN_CHANNELS(16)` 상한 적용.
  * `WU-P44-05` (`CORE-LE-02`, Medium): `color-resolver.ts` `getSwatch` — 깊은 복제 반환으로 내부 `_normalizedCache` 오염 차단.
  * `WU-P44-06` (`CORE-LE-03`, `CORE-LE-04`, Low): `color-resolver.ts` — `init(colorSet)` 비-plain 객체 `{}` 폴백, `_resolveBaseRgb` 무효 Lab 별색(`All` 등) K100/`cmyk` 폴백 통일.
  * `WU-P44-07` (`ACB-01`, `ACB-02`, Low): `packages/imaging/src/acb/acb-writer.ts` — `encodeColorCode`·`serializeAcb` 프로퍼티 단일 스냅샷 및 pass 1 `encodeEntryChannels` 사전 인코딩으로 TOCTOU 제거.
  * `WU-P44-08`: `icc-profile.test.ts`, `icc-transform.test.ts`, `acb-writer.test.ts`, `color-resolver.test.ts`, `cross-package-ssot-parity.test.ts` 회귀 테스트 추가 및 합성 ICC 픽스처(`icc-profile.test.ts`, `icc-fixture.ts`) `desc`/`mft1` 규격 정합.

---

## Patch 45 검증/패치 로그 — 금지/비문자열 키 가드, `getSwatch` 안전 클론, 16채널 `isSpot`, ACB TOCTOU, ICC 예약/NUL/후행/중첩 가드 (2026-12-30)

* **기준**: 메인 `9410cd19` / 서브모듈 `packages/layout-element` `a456861`
* **작업 단위 (`WU-P45-01` ~ `WU-P45-09`, 확정 결함 13건: High 1 · Medium 5 · Low 7)**
  * `WU-P45-01` (`CORE-LE-01`, `CORE-LE-04`, High/Low): `packages/layout-element/src/engine/color-resolver.ts` — `_resolveEntry`·`has`·`rawEntry`에 `typeof name !== 'string'` 및 `FORBIDDEN_SWATCH_KEYS` 가드 일원화.
  * `WU-P45-02` (`CORE-LE-02`, Medium): `color-resolver.ts` — `_snapshotNormalizedSwatch`로 `getSwatch` 중첩 필드 안전 클론(`components`/`cmyk`/`lab`/`bookRef` 비정상 값 `{}` 오염·`TypeError` 방지).
  * `WU-P45-03` (`CORE-LE-03`, Medium): `color-resolver.ts` `isSpot` 및 `packages/core/src/lib/color-swatch-graph.ts` `isSpotEntry` — 병합 고유 채널 수 기준 `MAX_DEVICEN_CHANNELS(16)` 상한 1:1 SSOT 정합.
  * `WU-P45-04` (`CORE-LE-05`, Low): `color-resolver.ts` — `_resolveMixedInkPrintSpec` O(N) `Map` 전환 및 `_resolveEntry` 단일 스냅샷 캐싱.
  * `WU-P45-05` (`CORE-01`, Low): `packages/core/src/lib/color-swatch.ts` 및 `color-resolver.ts` — `isLegacyCmykColor`에 기존 `isValidCmykByte`(`0..255`) 범위 검증 적용.
  * `WU-P45-06` (`ACB-01`~`03`, Medium/Low): `packages/imaging/src/acb/acb-writer.ts` — Pass 1 `i < colorCount` 고정, `raw*` 4필드 단일 읽기(`readOptionalRawString`), `resolveEntryName` `isSpacer` 단일 읽기.
  * `WU-P45-07` (`ICC-01`, `ICC-02`, Medium): `packages/imaging/src/color/icc-profile.ts` — 전 태그 `4..7 === 0` 및 `para`/`mft1`/`mft2`/`mAB `/`mBA `/CLUT 예약 바이트 검증, 최상위/내장 `desc` 및 `text`(`cprt`, 최소 9B) NUL 종단 검증, `pseq` 내장 `desc` `asciiCount >= 1` 검증.
  * `WU-P45-08` (`ICC-03`, `ICC-04`, Low): `icc-profile.ts` — 최상위 `curv`/`para` 후행 가비지 거부(4B 미만 제로 패딩만 허용), `hasIccTag` 부분 중첩 거부(동일 `(offset, length)` 공유 허용).
  * `WU-P45-09`: `color-swatch.test.ts`, `cross-package-ssot-parity.test.ts`, `color-resolver.test.ts`, `acb-writer.test.ts`, `icc-profile.test.ts` 회귀 테스트 추가 및 합성 v2 `pseq`(216B)/`curv`(12B) 픽스처 정합.

---

## Patch 46 검증/패치 로그 — 단일 엔트리 불변식, `isSpotEntry` fail-closed, `abst` 공간, async 스냅샷·방어적 복사, ACB 사전 UTF-16 검증, IM6 진단 (2026-12-30)

* **기준**: 메인 `9da6e0a5` / 서브모듈 `packages/layout-element` `5afb4b9` (서브모듈 변경 없음)
* **작업 단위 (`WU-P46-01` ~ `WU-P46-08`, 확정 결함 6건: Medium 4 · Low 2)**
  * `WU-P46-01` (결함 #1 Part A, Medium): `packages/core/src/lib/color-swatch.ts` `sanitizeSwatchForSerialization` — `base` `systemRole` 단일 엔트리 불변식 강제(`registration` → `colorType === 'spot' && spotName === 'All'`, `none/paper/black` → `colorType === 'process'`).
  * `WU-P46-02` (결함 #1 Part B, Medium): `packages/core/src/lib/color-swatch.ts` — `mixed-ink` 단일 엔트리 불변식 강제(`process`는 `PDF_PROCESS_COLORANT_NAMES`, `spot`은 `SYSTEM_SWATCH_NAMES` 제외·슬래시 스와치 키 허용, 중복 성분명 차단, 최소 1개 `spot` 필수). `color-swatch.test.ts` `P21-T04` 픽스처를 유효한 `spot` 포함 형태로 정정.
  * `WU-P46-03` (결함 #2, Medium): `packages/core/src/lib/color-swatch-graph.ts` `isSpotEntry` (`mixed-ink`) — `validateMixedInkSwatch`와 1:1 fail-closed 정합(길이 `1..MAX_DEVICEN_CHANNELS`, 희소 배열/비객체/비문자열/무효 틴트/중복 이름/중복 해석 별색판명/무효 process·spot 참조 시 `false`). `cross-package-ssot-parity.test.ts`의 `Mix17To16` 코어 단언을 fail-closed(`false`)로 갱신(서브모듈 `resolver.isSpot`은 범위 외 유지).
  * `WU-P46-04` (결함 #4, Medium): `packages/imaging/src/color/icc-profile.ts` — `deviceClass === 'abst'`일 때 데이터 색공간을 `ALLOWED_PCS` (`'XYZ '` | `'Lab '`)로 강제(ISO 15076-1 §8.6).
  * `WU-P46-05` (결함 #3 Part A, Medium): `packages/imaging/src/color/icc-transform.ts` — `snapshotAndValidateLab`/`snapshotAndValidateCmyk` 단일 패스 스냅샷(`-0` 정규화) 도입 및 `await loadCmykProfile` 이전 전량 스냅샷, `encodeLabInput`도 동일 헬퍼 사용.
  * `WU-P46-06` (결함 #3 Part B, Medium): `packages/imaging/src/color/icc-transform.ts` — `transformRgbPlanesToCmykWithIcc`에서 `options?.sourceIccProfile` 단일 읽기 및 검증 전 `new Uint8Array(...)` 방어적 복사, `transformRgbToLabWithIccSync`에서 `iccProfileBytes` 검증 전 방어적 복사 적용.
  * `WU-P46-07` (결함 #5, Low): `packages/imaging/src/acb/acb-writer.ts` — Pass 1에서 `titleText`/`prefixText`/`suffixText`/`descriptionText` 및 `resolveEntryName`의 UTF-16 고립 서로게이트를 버퍼 할당 전 검증하고 `writeUnicodeString` JSDoc `@throws` 정정.
  * `WU-P46-08` (결함 #6, Low): `packages/imaging/src/color/icc-transform.ts` — `parseMagickVersionInfo` 순수 파서 호환성 보존, `assertSupportedLabMagickBuild` export 추가 및 `getLabTransportConfigSync`/`getLabTransportConfig` 프로브 전 IM6 non-HDRI 명시적 `IccTransformError('MAGICK_FAILED')` 진단.
* **검증 결과**:
  * `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (190/190 tests) PASS**.
  * `@publix/imaging`: `tsc --noEmit` **PASS**, `vitest run` **40/40 files (719 passed, 1 skipped, 0 failed) PASS**.

---

## Patch 47 검증/패치 로그 — 횡적 스윕(SSOT `isCustomSpotBase`, 단일 스냅샷, 희소/비열거형 가드, UTF-16BE/ASCII 무결성, 위협 모델 명문화) (2026-12-30)

* **기준**: 메인 `11179cda` (Patch 46 + 희소 배열 후속 패치 완료) / 서브모듈 `packages/layout-element` `5afb4b9` (변경 없음)
* **작업 단위 (`WU-P47-01` ~ `WU-P47-15`)**:
  * `WU-P47-01` (`M-04`, `L-03`): `packages/core/src/lib/color-swatch-graph.ts` — `isCustomSpotBase` 공통 헬퍼 도입으로 `validateBaseSwatch`, `validateSwatchGraph`, `isValidMixedInkSpotComponent`, `isSpotEntry`(`base`/`tint`) 5곳의 `systemRole === undefined` 판정 통일.
  * `WU-P47-02` (`L-01`): `packages/core/src/lib/color-swatch.ts` — `mixed-ink` 분기 `components.length` 단일 스냅샷(`componentCount`) 및 `Object.prototype.hasOwnProperty.call` 전환.
  * `WU-P47-03` (`L-02`): `packages/core/src/lib/color-swatch.ts` — `hasOnlyAllowedLegacyKeys`에서 `Object.getOwnPropertyNames` 및 `propertyIsEnumerable` 검사로 비열거형 own key/`extra` 차단.
  * `WU-P47-04` (`L-04`): `packages/core/src/lib/color-swatch-graph.ts` — `isSpotEntry`(`base`/`mixed-ink`/`tint`) 및 `collectSwatchDependents` 단일 패스 스냅샷 + `hasOwnProperty` 전환.
  * `WU-P47-05` (스윕 추가): `packages/core/src/lib/color-swatch-graph.ts` — `snapshotEntryRecord`(`components` 구멍 보존 인덱스 루프) 및 `validateMixedInkGroups`(`rawInkCount` 단일 스냅샷 + `Array.from` 인덱스 순회).
  * `WU-P47-06` (`M-02`): `packages/imaging/src/color/icc-transform.ts` — `resolveBpcFlag`의 `options.blackPointCompensation` 단일 스냅샷.
  * `WU-P47-07` (`M-01`): `packages/imaging/src/color/icc-transform.ts` — `transformRgbPlanesToCmykWithIcc` & `transformLabPlanesToCmykWithIcc` `planes` 채널 로컬 스냅샷(`planeR/G/B`, `planeL/A/B`).
  * `WU-P47-08` (`L-05`): `packages/imaging/src/color/icc-transform.ts` — `transformRgbToLabWithIccSync` `rgb.r/g/b` 단일 스냅샷.
  * `WU-P47-09` (스윕 추가): `packages/imaging/src/color/icc-transform.ts` — `encodeCmykInput` 희소 배열 안전 인덱스 루프 및 `snapshotAndValidateLab` JSDoc `@returns` 정정.
  * `WU-P47-10` (`M-03`): `packages/imaging/src/color/icc-profile.ts` — `assertValidUtf16BeRange` 도입으로 `mluc` 및 v2 `desc` Unicode UTF-16BE 고립 서로게이트 차단.
  * `WU-P47-11` (`L-06`): `packages/imaging/src/color/icc-profile.ts` — 최상위 `mluc` `maxEnd` 잔여 가비지 차단, `desc` ScriptCode 잔여 가비지 차단(실물 `WAN-IFRAnewspaper26v5.icc`의 1~3B `0x00` 패딩 허용), `desc`/`text` 7-bit ASCII(`<= 0x7f`) 엄격 검증. 합성 `mluc` 픽스처(`P32`/`P37`/`P47`) 길이·4B 정렬 정합.
  * `WU-P47-12` (`L-07`, `L-08`): `packages/imaging/src/pdf/spot-color-space.ts` — `encodePdfSpotName` 런타임 `Uint8Array` 타입 가드(`TypeError`) 및 디코딩 전 `MAX_PDF_NAME_BYTES` 사전 차단.
  * `WU-P47-13` (`L-09`): `packages/imaging/src/acb/acb-writer.ts` — `encodeColorCode` `rawCode` 선 복사(`rawCopy`) 후 검증으로 TOCTOU 차단.
  * `WU-P47-14` (`L-10`): `packages/imaging/src/acb/acb-writer.ts` — `resolveEntryName` `isSpacer` boolean 타입 검증 및 `serializeAcb` `Object.prototype.hasOwnProperty.call` 전환.
  * `WU-P47-15` (문서 마감): 아래 **위협 모델 / 비대상(Non-Goals)** 명문화 완료.
* **검증 결과**:
  * `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (192/192 tests) PASS**.
  * `@publix/imaging`: `tsc --noEmit` **PASS**, 대상 5개 테스트 파일(`icc-profile`, `acb-writer`, `acb-parser`, `spot-color-space`, `icc-transform`) **5/5 files (268/268 tests) PASS** (ImageMagick 7 CLI 통합 테스트 포함).

### 위협 모델(Threat Model) 및 비대상(Non-Goals)

* **검증 대상 (In-Scope)**:
  * 외부 바이너리(`.acb`, `.icc`), JSON 역직렬화 데이터, 공개 API 경계의 비정상·경계값 입력
  * `await` 경계 및 다중 참조 경로의 가변 입력 단일 패스 스냅샷/방어적 복사
  * PDF/X-1a·PDF/X-4·ICC.1·ACB 포맷 규격 위반 차단
* **비대상 (Non-Goals / 범위 외)**:
  * 신뢰된 동일 프로세스 내 `Array.prototype`/`Object.prototype` 글로벌 오염 방어
  * 의도적 악성 `Proxy` 트랩에 대한 무한 방어
  * 멀티스레드 `SharedArrayBuffer` 적대적 동시 변조에 대한 추가 방어(현재 적용된 기본 스냅샷·복사 수준으로 종결)

---

## Patch 48 검증/패치 로그 — 최종 구조 통합 및 `SPOT_COLOR_01` 동결(Freeze) (2026-12-30)

* **기준**: 메인 `7458584c` (Patch 47 완료 상태)
* **상태**: **`SPOT_COLOR_01` FROZEN** (Critical / High / Medium / Low 전량 0건 — 이후 작업은 `SPOT_COLOR_02` / `packages/layout-element`에서 진행)
* **작업 단위 (`WU-P48-01` ~ `WU-P48-08`)**:
  * `WU-P48-01` (`L-01`): `packages/imaging/src/color/icc-profile.ts` — `validateDescElement(bytes, view, offset, end, label, mode)` 공용 헬퍼 추출로 최상위 `desc`(`'top-level'`)와 `pseq` 임베디드 `desc`(`'embedded-pseq'`)의 ASCII/UTF-16BE 검증 일원화.
  * `WU-P48-02` (`L-02`): `packages/core/src/lib/color-swatch-graph.ts` — `readOwnEnumerableProp`/`defineSnapshotProp` 도입, `snapshotPlainObject`/`snapshotEntryRecord` 비열거형 프로퍼티 보존, `hasOnlyAllowedKeys`/`matchesSystemSwatch`/`hasOwnSwatch`를 own-enumerable 정책으로 통일(`validateSwatchGraph`의 비열거형 금지 키 검사 `Object.getOwnPropertyNames(set)` 유지).
  * `WU-P48-03` (`L-03`): `packages/core/src/lib/color-swatch-graph.ts` — `collectSwatchDependents`, `isValidMixedInkSpotComponent`, `isSpotEntry`(`base`/`mixed-ink`/`tint`)의 필드 읽기를 모두 `readOwnEnumerableProp`으로 통일.
  * `WU-P48-04`: `packages/imaging/src/color/icc-transform.ts` — `snapshotDenseArray` 공용 헬퍼 추출 및 `encodeLabInput`/`encodeCmykInput`/`transformLabToCmykWithIcc`/`transformCmykToLabWithIcc` 4개 배열 소비 지점 통합.
  * `WU-P48-05`: `packages/imaging/src/color/icc-profile.test.ts` — 최상위 `desc` vs `pseq` 임베디드 `desc` 공통 계약 테스트 행렬(7 케이스) 추가.
  * `WU-P48-06`: `packages/core/src/lib/color-swatch-graph.test.ts` — `validateSwatchGraph` / `isSpotSwatch` / `collectSwatchDependents` 공통 계약 테스트 행렬(7 케이스) 추가.
  * `WU-P48-07`: `packages/imaging/src/color/icc-transform.test.ts` — `encodeLabInput` / `transformLabToCmykWithIcc` / `transformCmykToLabWithIcc` 희소/비정상 배열 및 단일 읽기 게터 계약 테스트 행렬 추가.
  * `WU-P48-08`: 본 섹션 기록 및 `SPOT_COLOR_01` 동결 선언.
* **검증 결과**:
  * `@publix/core`: `tsc --noEmit` **PASS**, `vitest run` **14/14 files (199/199 tests) PASS**.
  * `@publix/imaging`: `tsc --noEmit` **PASS**, Spot Color 01 대상 6개 테스트 파일(`icc-profile`, `acb-writer`, `acb-parser`, `spot-color-space`, `lab-conversion`, `icc-transform`) **6/6 files (336/336 tests) PASS**.

---

## Patch 51 동반 패치 로그 — `P1A-06` `normalizeSpotPlateKey` SSOT 통합 및 `sanitizeSwatchForSerialization` 중복 별색판 차단 (2026-12-31)

* **배경**: Patch 51 (`WU-P51-05`)에서 `packages/layout-element/src/engine/color-resolver.ts`에 추가된 `normalizeSpotPlateKey` 중복 별색판 차단을 `@publix/core`와 1:1 SSOT 정합(사용자 명시 승인).
* **수정 내용**:
  * `packages/core/src/lib/color-swatch.ts`: `normalizeSpotPlateKey` export 추가(NFC + trim + lowercase 단일 소스) 및 `sanitizeSwatchForSerialization` `mixed-ink` 루프에 `seenSpotPlateKeys` 검사 추가(대소문자·NFC/NFD 동일 별색판 `RangeError` 차단).
  * `packages/core/src/lib/color-swatch-graph.ts`: 로컬 중복 `normalizeSpotPlateKey` 제거 및 `color-swatch.ts`에서 import.
  * `packages/core/src/lib/cross-package-ssot-parity.test.ts`: `type ColorSwatchEntry` import 보완(기존 TS2304 해소) 및 `P51 (P1A-06)` 대소문자/NFC·NFD 중복 별색판 양 패키지 1:1 거부 테스트 추가.
* **검증 결과**:
  * `@publix/core`: `tsc --noEmit` **PASS (0 errors)**, `vitest run` **14/14 files (201/201 tests) PASS**.
  * `cross-package-ssot-parity.test.ts`: **25/25 tests PASS**.

---

## Patch 51.1 연동 검증 로그 — `packages/core` 무변경 동결 유지 · 교차 패리티 재확인 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 **무변경**.
* **연동 사항**: `packages/layout-element` Patch 51.1(`WU-P51.1-02`)에서 `ColorResolver.isSpot`에 `hasOwnProperty` + `readOwnEnumerableProp`을 도입하여 `packages/core/src/lib/color-swatch-graph.ts`와 1:1 패리티 완성.
* **검증 결과**: `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts` → **PASS** (14/14 files, 201/201 tests; `cross-package-ssot-parity` 25/25). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 51.1 로그 참조.

---

## Patch 52 연동 검증 로그 — `packages/core` 동결 유지 · `C-14` 슬래시 스와치 키 계약 충돌 기록 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 **무변경**.
* **충돌 확인 (`C-14` / `WU-P52-02`)**: `cross-package-ssot-parity.test.ts:1219,1267`이 `'Brand/Red'` 스와치 키 허용(Patch 38/41/42)을 고정하고 있어, `packages/layout-element` `ink-alias.ts`의 `/` 차단은 원복하고 `#`·제어문자·127B 차단을 유지함.
* **검증 결과**: `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts` → **PASS** (14/14 files, 201/201 tests; `cross-package-ssot-parity` 25/25). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 52 로그 참조.

---

## Patch 52.1 연동 검증 로그 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 **무변경**(`C-14` 슬래시 키 허용 계약 유지).
* **검증 결과**: `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts` → **PASS** (14/14 files, 201/201 tests; `cross-package-ssot-parity` 25/25). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 52.1 로그 참조.

---

## Patch 53 연동 검증 로그 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 **무변경**(`C-14` 슬래시 키 허용 계약 유지).
* **검증 결과**: `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts` → **PASS** (14/14 files, 201/201 tests; `cross-package-ssot-parity` 25/25). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 53 로그 참조.

---

## Patch 53.1 연동 검증 로그 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 **무변경**.
* **검증 결과**: `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts` → **PASS** (14/14 files, 201/201 tests; `cross-package-ssot-parity` 25/25). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 53.1 로그 참조.

---

## Patch 54 연동 검증 로그 — `C-14` 슬래시 키 차단 SSOT 정렬 (테스트 2줄 동기화, 제품 코드 무변경) (2026-12-31)

* **변경 여부**: `packages/core` 제품 코드(`src/lib/*.ts` 비테스트) **무변경**(`git diff --stat` 0줄). `src/lib/cross-package-ssot-parity.test.ts:1219,1267` 구 기대값 2줄만 `true` → `false`로 동기화(`P38-T04` `938-948`행 문서 스와치/혼합 잉크 그룹 슬래시 키 테스트는 무변경 보존).
* **검증 결과**: `pnpm --filter @publix/core test` → **PASS (14/14 files, 201/201 tests; parity 25/25)**. 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 54 로그 참조.

---

## Patch 55 연동 검증 로그 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 및 테스트 **무변경**.
* **검증 결과**: `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts` → **PASS (14/14 files, 201/201 tests; parity 25/25)**. 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 55 로그 참조.

---

## Patch 55.1 연동 검증 로그 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 및 테스트 **무변경**.
* **검증 결과**: `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts` → **PASS (25/25)**. `isValidInkManagerKey`가 `color-resolver.ts` SSOT로 이동되고 `ink-alias.ts`가 re-export함에도 교차 패리티 100% 유지 확인. 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 55.1 로그 참조.

---

## Patch 56 연동 검증 로그 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 및 테스트 **무변경**(`git status --short packages/core` 출력 0줄).
* **검증 결과**: `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts` → **PASS (25/25)**. `sanitizeSwatchForSerialization`의 `mixed-ink` spot 키 검증을 `SYSTEM_SWATCH_NAMES.has(name)`만 검사하는 `core` 계약과 1:1 복원(`P2A-01`). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 56 로그 참조.

---

## Patch 56.1 연동 검증 로그 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 제품 코드 및 테스트 **무변경**(`git diff --stat -- packages/core` 출력 0줄).
* **검증 결과**: `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts` → **PASS (25/25)**. 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 56.1 로그 참조.

---

## Patch 56.2 연동 요약 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: `packages/core` 무변경(동결 유지). `packages/layout-element` Patch 56.2(`R56.1-01` `remapInkManagerByNfcMap` 금지키·null 프로토타입 가드, `public-contract-matrix` 90/90 PASS) 기록 동기화. 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 56.2 로그 참조.

---

## Patch 57 연동 요약 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 및 `packages/imaging` **무변경**(`git diff --stat -- packages/core` 출력 0줄).
* **검증 결과**: `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts` → **PASS (25/25)**. `packages/layout-element` Patch 57(확정 19건, `public-contract-matrix` 98/98, `spot-color-dom` 40/40 PASS) 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 57 로그 참조.

---

## Patch 57.1 연동 요약 — `packages/core` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core` 및 `packages/imaging` **무변경**(`git diff --stat -- packages/core` 출력 0줄).
* **검증 결과**: `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts` → **PASS (25/25)**. `packages/layout-element` Patch 57.1(`R57-01`~`R57-04` Low 4건 해소, `public-contract-matrix` 100/100, `spot-color-dom` 42/42 PASS) 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 57.1 로그 참조.

---

## Patch 58 연동 요약 — `packages/core`·`packages/imaging`·`packages/pdf-renderer` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core`, `packages/imaging`, `packages/pdf-renderer` **무변경**(`git diff --stat` 출력 0줄).
* **검증 결과**: `packages/layout-element` Patch 58(확정 15건: High 1 · Medium 4 · Low 10, `public-contract-matrix` 106/106, `spot-color-dom` 44/44, `color-resolver` 46/46 PASS) 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 58 로그 참조.

---

## Patch 59 연동 요약 — `packages/core`·`packages/imaging`·`packages/pdf-renderer` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core`, `packages/imaging`, `packages/pdf-renderer` **무변경**(`git diff --stat` 출력 0줄).
* **검증 결과**: `packages/layout-element` Patch 59(확정 12건: Medium 6 · Low 6, `public-contract-matrix` 112/112, `spot-color-dom` 45/45, `color-resolver` 46/46, `color-references` 40/40, `document-normalize-ink` 11/11, `book-sync-drift` 6/6 — **260/260 PASS**) 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 59 로그 참조.

---

## Patch 60 연동 요약 — `packages/core`·`packages/imaging`·`packages/pdf-renderer` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core`, `packages/imaging`, `packages/pdf-renderer` **무변경**(`git diff --stat` 출력 0줄).
* **검증 결과**: `packages/layout-element` Patch 60(확정 11건: Medium 4 · Low 7 + `column.element.ts` `outlineCss === undefined` 오탐 차단 보완 1건, 10개 스위트 **280/280 PASS**, DOM-free **0 violations**, `tsc` **0 errors**) 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 60 로그 참조.

---

## Patch 62 연동 요약 — `packages/core`·`packages/imaging`·`packages/pdf-renderer` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core`, `packages/imaging`, `packages/pdf-renderer` **무변경**(`git diff --stat` 출력 0줄).
* **검증 결과**:
  * `packages/layout-element` Patch 62(확정 12건: High 1 · Medium 2 · Low 9, 10개 스위트 **304/304 PASS**, DOM-free **0 violations**, `tsc` **0 errors**). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 62 로그 참조.
  * `packages/core` `src/lib/cross-package-ssot-parity.test.ts`: **24/25 PASS** (`P34-T04:490` `.toBe()` 참조 동일성 단언 1건은 Patch 58 `A-10` 클론 반환 정책 기인 사전 기존 실패, 동결로 미수정).

---

## Patch 62.1 연동 요약 — `packages/core`·`packages/imaging`·`packages/pdf-renderer` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core`, `packages/imaging`, `packages/pdf-renderer` **무변경**(`git diff --stat` 출력 0줄).
* **검증 결과**: `packages/layout-element` Patch 62.1(`resolveShapePaintCssColor`·`resolveOptionalPrintColorSpec` SSOT 통합, 10개 스위트 **307/307 PASS**, DOM-free **0 violations**, `tsc` **0 errors**). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 62.1 로그 참조.

---

## Patch 63 연동 요약 — `packages/core`·`packages/imaging`·`packages/pdf-renderer` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core`, `packages/imaging`, `packages/pdf-renderer` **무변경**(`git diff --stat` 출력 0줄).
* **검증 결과**: `packages/layout-element` Patch 63(확정 11건: Medium 8 · Low 3 + `resolveCssColorName` 미초기화 시스템 스와치 폴백 보완 1건, 8개 스위트 **311/311 PASS**, DOM-free **0 violations**, `verify-engine-dom-free.test.mjs` **PASS**, `tsc` **0 errors**). 상세 내역은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 63 로그 참조.

---

## Patch 63.1 연동 요약 — `packages/core`·`packages/imaging`·`packages/pdf-renderer` 동결 유지 (2026-12-31)

* **변경 여부**: 동결 정책에 따라 `packages/core`, `packages/imaging`, `packages/pdf-renderer` **무변경**(`git diff --stat` 출력 0줄).
* **검증 결과**: `packages/layout-element` Patch 63.1(`visitDocumentColorSlots` `scope`, `compareSpotPlateKeys`, `aliasTo` 공백/비문자열 제거, `verify-engine-dom-free.mjs` TS AST 전환; 직접 대상 **193/193 PASS**, DOM-free **0 violations** / 테스트 **10 blocked, 5 allowed**, `tsc` **0 errors**). 상세 내역 및 `src/engine/` 전수 스윕에서 발견된 사전 기존 실패 2개 파일(`book-sync.test.ts`, `spot-color-engine.test.ts`)은 `2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md` Patch 63.1 로그 참조.


---

## Patch 64 연동 요약 (2026-12-31)

* Phase 2 (`packages/layout-element`) **Patch 64**(`WU-P64-01`~`09`, `breakPlateAliasCycles` · `solidity` 정본 우선 · `normalizeReservedLookupName` · `collectSwatchInternalReferences` 방어 통일 · AST 상수 폴딩/별칭 추적 · 계약 행렬 A–E)가 완료되어 `331/331 PASS` 및 정적 게이트 `38 blocked, 13 allowed`를 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 64 완료 로그** 참조.


---

## Patch 65 연동 요약 (2026-12-31)

* Phase 2 (`packages/layout-element`) **Patch 65**(`WU-P65-01`~`10`, 확정 결함 10건: High 2 · Medium 2 · Low 6)가 완료되어 `341/341 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `51 blocked, 19 allowed`를 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 65 완료 로그** 참조.


---

## Patch 66 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 66**(`WU-P66-01`~`06`, 잔여 결함 8건: Medium 2 · Low 6)이 완료되어 `FORBIDDEN_INK_KEYS.has` **0건**, `345/345 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `59 blocked, 23 allowed`를 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 66 완료 로그** 참조.


---

## Patch 67 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 67**(`WU-P67-01`~`07`)이 완료되어 `colorRegistry.get(` SSOT 외 **0건**, `351/351 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `68 blocked, 28 allowed`를 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 67 완료 로그** 참조.


---

## Patch 68 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 68**(`WU-P68-01`~`09`, 23개 지점 전수 통합)이 완료되어 `359/359 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `79 blocked, 30 allowed`, `colorRegistry.get(` SSOT 외 0건, `c.tint <= 0` 중복 0건을 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 68 완료 로그** 참조.


---

## Patch 69 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 69**(`WU-P69-01`~`10`)가 완료되어 `369/369 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `87 blocked, 33 allowed`, `colorRegistry.get(` SSOT 외 0건, `a.index - b.index` 0건을 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 69 완료 로그** 참조.


---

## Patch 69.1 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 69.1**(`WU-P69.1-01`~`06`)이 완료되어 `374/374 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `0 violations` (`93 blocked, 36 allowed`)를 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 69.1 완료 로그** 참조.


---

## Patch 69.2 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 69.2**(`WU-P69.2-01`~`04`)가 완료되어 `433/433 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `0 violations` (`104 blocked, 40 allowed`)를 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 69.2 완료 로그** 참조.


---

## Patch 70 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 70**(`WU-P70-01`~`12`)이 완료되어 `439/439 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `0 violations` (`118 blocked, 45 allowed`), `placedSpotInks.length` 비테스트 잔여 0건을 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역 및 `SPOT_COLOR_02` 위협 모델은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 70 완료 로그** 참조.


---

## Patch 70.1 연동 요약 (2027-01-01)

* Phase 2 (`packages/layout-element`) **Patch 70.1**(`WU-P70.1-01`~`05`)이 완료되어 `440/440 PASS`, `tsc --noEmit` 0 errors, AST 정적 게이트 `0 violations` (`118 blocked, 45 allowed`), `placedSpotInks.length` 비테스트 잔여 0건을 통과했다.
* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 70.1 완료 로그** 참조.

---

### Patch 71 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 Family A~F 수평 통합(`P71-M-A..I`, 447/447 PASS, AST 게이트 130 blocked / 46 allowed PASS, `tsc --noEmit` 0 errors)을 완료했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 71 완료 로그** 참조.

---

### Patch 71.1 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 Patch 71 포렌식(`F-07a`~`F-07e`) Class 1~5 전수 해소(`P71.1-M-A..F`, `P71.1-M-I`, Vitest 453/453 PASS, AST 게이트 155 blocked / 46 allowed PASS, `tsc --noEmit` 0 errors)를 완료했다. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 71.1 완료 로그 및 포렌식 기록** 참조.

---

### Patch 71.2 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 Patch 71.1 포렌식(`F-08a`~`F-08e`) 전수 해소와 Patch 71.2 구조 보강(`P71.2-M-A..D`, `P71.2-M-I`, AST 게이트 `179 blocked / 47 allowed`, Vitest 11개 스위트 **457/457 PASS**, `tsc --noEmit` 0 errors)을 완료했다. 반영 서브모듈 `packages/layout-element@18bc32e`. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 71.2 완료 로그 및 누적 포렌식 기록** 참조.

---

### Patch 71.2.1 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 Patch 71.2 포렌식(`F-09a`~`F-09d`) 전수 해소와 Patch 71.2.1 최종 마감(`P71.2.1-M-A..D`, `P71.2.1-M-I`, AST 게이트 **0 violations** / `186 blocked / 48 allowed`, Vitest 11개 스위트 **461/461 PASS**, `tsc --noEmit` 0 errors)을 완료했다. 반영 서브모듈 `packages/layout-element@e532447`. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 71.2.1 완료 로그 및 포렌식 기록** 참조.

---

### Patch 71.2.2 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 Patch 71.2.2 포렌식(`F-10a`~`F-10c`)을 전수 해소하고 AST `buildObjectLiteralPropMap` 표현식 SSOT·`safeHasOwn` 공식 SSOT·`ink-alias` 단일 읽기 패스를 완료했다(`P71.2.2-M-A..C`, `P71.2.2-M-I`, AST 게이트 **0 violations** / `191 blocked / 51 allowed`, Vitest 11개 스위트 **464/464 PASS**, `tsc --noEmit` 0 errors). 반영 서브모듈 `packages/layout-element@a906041`. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 71.2.2 완료 로그 및 포렌식 기록** 참조.

---

### Patch 71.3 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 Patch 71.3 포렌식(`F-11a`~`F-11e`)을 전수 해소하고 `resolveDomOverprintOptions` 27개 호출부 연결·`isEffectiveOpacityVisible`·`computePositivePxFromMm`·AST 게이트 확장/오탐 제거를 완료했다(`P71.3-M-A..E`, `P71.3-M-I`, AST 게이트 **0 violations** / `201 blocked / 55 allowed`, Vitest 11개 스위트 **469/469 PASS**, `tsc --noEmit` 0 errors). 반영 서브모듈 `packages/layout-element@0720110`. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 71.3 완료 로그 및 포렌식 기록** 참조.

---

### Patch 71.3.1 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 Patch 71.3.1 포렌식(`F-12a`~`F-12b`)을 전수 해소하고 `ARRAY_HOF` 3-구간 스코프 격리·`frame` 호스트 보더 오버플로우 SSOT·`td` `_resolveDiagonalGeometry` 공용화 및 재발 방지 규칙 `R-1`·`R-2`를 기록했다(`P71.3.1-M-A..B`, `P71.3.1-M-I`, AST 게이트 **0 violations** / `203 blocked / 56 allowed`, Vitest 11개 스위트 **471/471 PASS**, `tsc --noEmit` 0 errors). 반영 서브모듈 `packages/layout-element@d5cc48c`. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Patch 71.3.1 완료 로그 및 포렌식 기록** 참조.

---

### Common Spot Color Engine 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 공통 별색 엔진(`src/engine/spot-color/`) 도입·8개 DOM/Edit 표면 전환·`verify-spot-color-ssot.mjs` 정적 게이트(S-1~S-3) 신설 및 영구 규칙 `R-3` 기록을 완료했다(`CE-M-A..E`, AST 게이트 **0 violations** / `203 blocked / 56 allowed`, SSOT 게이트 **0 violations** / `6 blocked / 6 allowed`, Vitest 11개 스위트 **476/476 PASS**, `tsc --noEmit` 0 errors). 반영 서브모듈 `packages/layout-element@81f61be`. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Common Spot Color Engine 완료 로그** 참조.

---

### Common Spot Color Engine Dedup 연동 로그 (2027-01-01)

* 본 Phase 1 범위(`packages/core`, `packages/imaging`, `packages/pdf-renderer`)는 **동결 유지 (0 diff)**이며, `packages/layout-element/dist/` 또한 미빌드 상태를 유지했다. `packages/layout-element`에서 공통 별색 엔진 잔여 중복 3개 패밀리(오버프린트·0-ink 판정, CSS 색상·미초기화 폴백, 암묵 `[Black]` 폴백 삼항)를 전수 해소하고 `resolveImplicitBlackColorName`·`resolveCssColorWithBackend`·`evaluateSwatchOverprintAllowed` SSOT 및 `DOM_COLOR_BACKEND` 단일 정의, `S-4` 정적 게이트를 추가했다(`CED-M-A..B`, AST 게이트 **0 violations** / `203 blocked / 56 allowed`, SSOT 게이트 **0 violations** / `8 blocked / 8 allowed` (S-1~S-4), Vitest 11개 스위트 **478/478 PASS**, `tsc --noEmit` 0 errors). 반영 서브모듈 `packages/layout-element@ecee42c`. 상세 내역은 `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`의 **Common Spot Color Engine Dedup 완료 로그** 참조.

* **Patch 72 / 72.1 연동 요약 (2027-01-01)**: `packages/layout-element` 확정 결함 27건 근본 해소 및 `mixed-ink-rules.ts` SSOT 승격·스타일 리소스 `revision` 캐시 무효화 완료. `packages/core`는 `publix@404eb0ef`에서 Patch 58 `A-10`/`P34-T04` 딥클론 교차 패리티 정렬을 위해 `src/lib/color-swatch.ts`·`src/lib/color-swatch.test.ts`·`src/lib/cross-package-ssot-parity.test.ts` 3개 파일이 이미 동반 수정되었고, Patch 72.1에서 `src/lib/color-swatch.ts` 배열 요소 읽기 `try/catch`(`VC-08`)를 추가 보강했다 — `color-swatch.test.ts` **37/37 PASS**, `cross-package-ssot-parity.test.ts` **25/25 PASS** (`P34-T04` 사전 기존 실패는 해소됨). `packages/imaging`·`packages/pdf-renderer`만 **0 diff 동결 유지**이며, `packages/layout-element/dist/`는 빌드하지 않았다(기존 산출물 무변경).
