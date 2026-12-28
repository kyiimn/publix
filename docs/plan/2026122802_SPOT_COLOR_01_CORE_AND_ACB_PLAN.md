# 2026122802 — 별색(Spot Color) 지원 Phase 1: 코어 스와치 모델 · Lab/ICC 변환 · ACB v1 파서/시리얼라이저

> **상태 (2026-12-28):** 계획. 구현 전. 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](./2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **선행 조건:** Phase 0 계약 확정. **대상 패키지:** `@publix/core` (`packages/core`), `@publix/imaging` (`packages/imaging`). **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** D50/D65 색순응을 생략한 Lab 근사식, ICC 없는 간이 Lab→CMYK 수식, `.acb` 스페이서/트레일러 생략, 예외 삼키기 폴백을 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

---

## 1. 배경 — 현재 상태 및 재사용 심볼

- `packages/core/src/lib/cmyk-percent.ts`: `cmykPercentToByte(percent)`, `cmykByteToPercent(byte)` 존재. **반드시 재사용한다.**
- `packages/imaging/src/color/icc-profile.ts`: `inspectIccProfile(bytes)`, `getIccProfileId(bytes)`, `getIccColorSpaceChannelCount(space)` 존재. **반드시 재사용한다.**
- `packages/imaging/vitest.config.ts`: 커버리지 임계값 `lines/functions/branches >= 80%`.
- 저장소 내 검증용 ICC 프로파일: `apps/dtp/pdf-gen/icc/ISOcoated_v2_eci.icc`, `JapanColor2001Coated.icc`, `WAN-IFRAnewspaper26v5.icc`.

---

## 2. 목표 및 완료 조건 (게이트 G1)

1. `@publix/core`가 모든 스와치 타입, 시스템 예약 스와치 상수, 정규화·직렬화(byte-identity)·DAG 무결성 검증의 **단일 소스**가 된다.
2. `@publix/imaging`이 **CIE Lab(D50) ↔ XYZ(D50) ↔ Bradford ↔ XYZ(D65) ↔ sRGB**, **CIEDE2000(`deltaE2000`)**, **감산 잉크 화면 합성(`blendPrintColorsToRgb`)**, **ICC 프로파일 기반 Lab↔CMYK 배치 변환**을 제공한다.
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
  - `SwatchGraphIssueCode`: `'reserved-name-default' | 'system-swatch-mutation' | 'missing-parent' | 'tint-parent-not-base' | 'cycle' | 'invalid-tint' | 'invalid-cmyk-range' | 'invalid-lab-range' | 'missing-lab' | 'invalid-channel-count' | 'duplicate-component' | 'missing-spot-in-mixed-ink' | 'invalid-mixed-component-ref' | 'reserved-spot-name' | 'invalid-solidity'`.
  - `validateSwatchGraph(set: CMYKColorSet): SwatchGraphIssue[]`:
    - `'default'` 키 거부.
    - `TintColorSwatch`: `parentName`이 존재해야 하며, 부모는 반드시 `kind === 'base'`(또는 레거시 CMYK)여야 한다(Tint→Tint 중첩 거부, InDesign 표준). `tint`는 `0 <= tint <= 100` 유한수.
    - `MixedInkColorSwatch`: `1 <= components.length <= 16`, 성분 이름 중복 불가, `type === 'process'`면 `PDF_PROCESS_COLORANT_NAMES` 소속 필수, `type === 'spot'`면 `set`에 존재하는 `colorType === 'spot'`인 `BaseColorSwatch` 필수, 최소 1개 `spot` 성분 필수.
    - `BaseColorSwatch`: `colorModel === 'lab'`이면 `lab` 필수(`0 <= l <= 100`, `-128 <= a <= 127`, `-128 <= b <= 127`), `cmyk` 각 채널 `0 <= v <= 255`, `solidity` 존재 시 `0 <= solidity <= 1`. `colorType === 'spot'`이고 `systemRole !== 'registration'`일 때 `spotName`이 `'All'` 또는 `'None'`이면 거부.
    - `systemRole`이 있는 예약 스와치 4종에 대한 변조(예: `[Registration]`을 `process`로 바꾸기) 검출.
  - `collectSwatchDependents(targetName: string, set: CMYKColorSet): string[]`: `targetName`을 참조하는 모든 `TintColorSwatch` 및 `MixedInkColorSwatch` 키 반환.
  - `isSpotSwatch(name: string, set: CMYKColorSet): boolean`: base spot, spot 부모를 가진 tint, spot 성분을 포함한 mixed-ink에 대해 `true`.
- **필수 테스트 (`color-swatch-graph.test.ts`)**:
  - 위 15개 `SwatchGraphIssueCode` 각각을 유발하는 잘못된 입력이 정확히 해당 코드를 반환하는지 전수 검증.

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
cd packages/imaging && pnpm tsc --noEmit && pnpm vitest run --coverage src/color/lab-conversion.test.ts src/color/icc-transform.test.ts src/acb/acb-parser.test.ts src/acb/acb-writer.test.ts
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
