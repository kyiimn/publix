# `@publix/pdf-flatten` RIP 스티칭 튜닝 옵션화 추가 작업 명세서 (`--clip-bleed-pt`)

> **전제 기준선:** v3.0(`FU-01`\~`FU-11`) 구현 완료 상태 **목적:** `FU-09` 원자 영역 클립(`W n`) 부분 래스터 마스킹에서 하드코딩된 클립 팽창 폭(`0.5pt`)을 **CLI·래퍼·렌더러·환경변수 전 구간 옵션화**하여, 실제 인쇄소 RIP 현장 테스트 시 재빌드·재배포 없이 스티칭(hairline) 방지 폭을 즉시 튜닝할 수 있게 한다. **하위 호환 불변식:** 옵션을 생략하면 기존 동작과 100% 동일한 **`0.5pt`** 기본값을 사용한다.

---

## 1. 옵션 계약 (Single Source of Truth)

| 계층 | 이름 | 타입 | 기본값 | 허용 범위 | 비고 |
| :--- | :--- | :--- | :---: | :---: | :--- |
| C++ `FlattenOptions` | `clip_bleed_pt` | `double` | `0.5` | `[0.0, 5.0]` (finite) | `0.0` = 팽창 없음(순수 원자 경계) |
| C++ CLI | `--clip-bleed-pt <pt>` / `--clip-bleed-pt=<pt>` | string→double | 미지정 시 `0.5` | `0.0 <= v <= 5.0` | 비숫자·음수·`> 5.0`·`NaN`/`Inf`·빈 값은 `exit 2` |
| `flatten-pdf.ts` | `FlattenPdfOptions.clipBleedPt` | `number \| undefined` | `undefined` (생략) | `0 <= v <= 5` (finite) | 지정 시에만 `--clip-bleed-pt <v>` 인자 추가 |
| `pdfx1a/types.ts` | `Pdfx1aOptions.flatten.clipBleedPt` | `number \| undefined` | `undefined` | `0 <= v <= 5` (finite) | — |
| 환경변수 | `PDFX1A_FLATTEN_CLIP_BLEED_PT` | string | 미설정 | `0 <= v <= 5` (finite) | 우선순위: `options.flatten.clipBleedPt` > 환경변수 > C++ 기본값(`0.5`) |

---

## 2. 파일별 수정 명세 및 패치 코드

### 2.1 `packages/pdf-flatten/src/pdf_rewriter.hpp`

`FlattenOptions`에 `clip_bleed_pt` 필드를 추가한다.

```cpp
struct FlattenOptions {
  float dpi = 150.0f;
  double transparency_quality = 100.0;
  TilingOptions tiling = {};
  std::string icc_path;
  bool scrub_transparency = false;
  SpotPolicy spot_policy = SpotPolicy::kConvertToProcess;
  /// Clip-mask outward bleed (in PDF points) applied around partial raster
  /// dirty polygons to prevent 1px anti-aliasing stitching hairlines on RIPs.
  /// Valid range: [0.0, 5.0]. Default 0.5 matches existing FU-09 behavior.
  double clip_bleed_pt = 0.5;
};
```

---

### 2.2 `packages/pdf-flatten/src/main.cpp`

전역 옵션 파싱 루프에 `--clip-bleed-pt` 및 `--clip-bleed-pt=` 파싱과 엄격한 수치 검증을 추가하고, `FlattenOptions`에 전달한다.

```cpp
// main.cpp — strict double parser helper
bool ParseClipBleedPt(const std::string& raw, double* out) {
  if (raw.empty()) return false;
  char* end = nullptr;
  const double v = std::strtod(raw.c_str(), &end);
  if (end == raw.c_str() || *end != '\0') return false;
  if (!std::isfinite(v) || v < 0.0 || v > 5.0) return false;
  *out = v;
  return true;
}

// main() 전역 옵션 루프 내부
double clip_bleed_pt = 0.5;
// ...
} else if (arg == "--clip-bleed-pt") {
  if (i + 1 >= argc || !ParseClipBleedPt(argv[i + 1], &clip_bleed_pt)) {
    std::fprintf(stderr,
                 "error: --clip-bleed-pt requires a finite number in 0..5\n");
    return 2;
  }
  ++i;
} else if (arg.rfind("--clip-bleed-pt=", 0) == 0) {
  if (!ParseClipBleedPt(arg.substr(16), &clip_bleed_pt)) {
    std::fprintf(stderr,
                 "error: --clip-bleed-pt requires a finite number in 0..5\n");
    return 2;
  }
}
```

* `usage:` 문자열에도 `[--clip-bleed-pt <0..5>]` 추가.
* `options.clip_bleed_pt = clip_bleed_pt;`로 `RewriteConstantFill` 호출부에 전달.

---

### 2.3 `packages/pdf-flatten/src/pdf_rewriter.cpp`

`FU-09` 부분 래스터 클립 마스킹 경로에서 하드코딩된 `0.5` 상수를 `options.clip_bleed_pt`로 교체한다.

```cpp
// 방어적 클램프 (라이브러리 직접 호출 대비)
const double bleed_pt =
    (std::isfinite(options.clip_bleed_pt) && options.clip_bleed_pt >= 0.0 &&
     options.clip_bleed_pt <= 5.0)
        ? options.clip_bleed_pt
        : 0.5;

// 1) 더티 클립 폴리곤 외곽 팽창 (0.0이면 순수 원자 경계 그대로 사용)
const auto clip_polys =
    (bleed_pt > 0.0)
        ? InflatePolygonsMiterLimited(dirty_clip_polys, bleed_pt)
        : dirty_clip_polys;

// 2) 래스터 /CropBox 마진을 bleed_pt와 동기화하여 클립이 래스터 밖으로
//    벗어나지 않도록 보장
const double crop_bbox[4] = {
    std::max(page_bounds.left,   std::floor(dirty_box.left   - bleed_pt)),
    std::max(page_bounds.bottom, std::floor(dirty_box.bottom - bleed_pt)),
    std::min(page_bounds.right,  std::ceil(dirty_box.right   + bleed_pt)),
    std::min(page_bounds.top,    std::ceil(dirty_box.top     + bleed_pt)),
};
```

---

### 2.4 `packages/pdf-renderer/src/document-pdf/flatten-pdf.ts`

`FlattenPdfOptions`에 `clipBleedPt?: number`를 추가하고, 검증 및 CLI 인자 전달을 연결한다.

```ts
/** Minimum/maximum allowed clip-bleed margin (points) for partial raster masks. */
export const MIN_FLATTEN_CLIP_BLEED_PT = 0;
export const MAX_FLATTEN_CLIP_BLEED_PT = 5;

export type FlattenPdfOptions = {
  // ... 기존 필드 유지
  /**
   * Outward clip-mask bleed in PDF points (0..5) for RIP anti-aliasing
   * stitching control. Omitted = CLI default (0.5pt).
   */
  clipBleedPt?: number;
};
```

`flattenPdf()` 내부 검증 및 인자 구성:

```ts
if (
  options.clipBleedPt !== undefined
  && (!Number.isFinite(options.clipBleedPt)
      || options.clipBleedPt < MIN_FLATTEN_CLIP_BLEED_PT
      || options.clipBleedPt > MAX_FLATTEN_CLIP_BLEED_PT)
) {
  throw new Error(
    `flattenPdf: clipBleedPt must be a finite number in ${MIN_FLATTEN_CLIP_BLEED_PT}..${MAX_FLATTEN_CLIP_BLEED_PT}: ${options.clipBleedPt}`,
  );
}

// args 구성부
if (options.clipBleedPt !== undefined) {
  args.push('--clip-bleed-pt', String(options.clipBleedPt));
}
```

* `logger.debug('Running flatten-pdf', { ..., clipBleedPt: options.clipBleedPt })`에도 기록.

---

### 2.5 `packages/pdf-renderer/src/document-pdf/pdfx1a/types.ts` & `render-pdf.ts`

1. `pdfx1a/types.ts`: `Pdfx1aOptions['flatten']`에 선택 필드 추가:

   ```ts
   flatten: {
     dpi: number;
     quality: number;
     /** Optional RIP stitching clip bleed in points (0..5; default 0.5). */
     clipBleedPt?: number;
   };
   ```
2. `render-pdf.ts`: 환경변수 파서 및 `flattenPdf` 전달:

   ```ts
   const parseOptionalClipBleedEnv = (raw: string | undefined): number | undefined => {
     if (raw === undefined || raw.trim() === '') return undefined;
     const v = Number(raw.trim());
     if (!Number.isFinite(v) || v < MIN_FLATTEN_CLIP_BLEED_PT || v > MAX_FLATTEN_CLIP_BLEED_PT) {
       throw new Error(
         `Pdfx1a: PDFX1A_FLATTEN_CLIP_BLEED_PT must be a finite number in ${MIN_FLATTEN_CLIP_BLEED_PT}..${MAX_FLATTEN_CLIP_BLEED_PT}: "${raw}"`,
       );
     }
     return v;
   };
   
   // renderPdf 내부 X-1a 옵션 검증부
   const resolvedClipBleedPt =
     pdfx1a.flatten.clipBleedPt ?? parseOptionalClipBleedEnv(process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT);
   if (
     resolvedClipBleedPt !== undefined
     && (!Number.isFinite(resolvedClipBleedPt)
         || resolvedClipBleedPt < MIN_FLATTEN_CLIP_BLEED_PT
         || resolvedClipBleedPt > MAX_FLATTEN_CLIP_BLEED_PT)
   ) {
     throw new Error(
       `Pdfx1a: flatten.clipBleedPt must be a finite number in ${MIN_FLATTEN_CLIP_BLEED_PT}..${MAX_FLATTEN_CLIP_BLEED_PT}: ${resolvedClipBleedPt}`,
     );
   }
   
   // flattenPdf 호출부
   await flattenPdf(outputPath, flatPath, {
     dpi: pdfx1a.flatten.dpi,
     quality: pdfx1a.flatten.quality,
     iccProfile: x4ctx.outputIntentIccProfile,
     scrubTransparency: true,
     spotColorPolicy: x4ctx.spotColorPolicy,
     ...(resolvedClipBleedPt !== undefined && { clipBleedPt: resolvedClipBleedPt }),
     timeoutMs: PDFX1A_FLATTEN_TIMEOUT_MS,
   });
   ```
3. `apps/cts/pdf-gen/.env.example` & `apps/dtp/pdf-gen/.env.example`:

   ```dotenv
   # Optional: partial-raster clip bleed in points (0..5, default 0.5) for RIP stitching tuning
   # PDFX1A_FLATTEN_CLIP_BLEED_PT=0.5
   ```

---

## 3. 검증 체크리스트 (DoD)

1. **C++ CLI 단위/회귀 (`packages/pdf-flatten/test/run-tests.sh`):**
   * `--clip-bleed-pt` 생략 결과와 `--clip-bleed-pt 0.5` 결과가 바이트 단위로 동일함 확인.
   * `--clip-bleed-pt 0` 실행 시 출력 콘텐츠 스트림의 클립 폴리곤 좌표가 팽창 없이 순수 원자 경계와 일치함 확인.
   * `--clip-bleed-pt -0.1`, `--clip-bleed-pt 5.1`, `--clip-bleed-pt=abc`, `--clip-bleed-pt=` 모두 `exit 2` 반환 확인.
2. **TypeScript 단위 테스트 (`flatten-pdf.test.ts`, `render-pdf-pdfx1a.test.ts`):**
   * `clipBleedPt` 생략 시 `--clip-bleed-pt` 인자가 전달되지 않음 확인.
   * `clipBleedPt: 0.25` 지정 시 `['--clip-bleed-pt', '0.25']` 전달 확인.
   * 우선순위(`options.flatten.clipBleedPt` > `PDFX1A_FLATTEN_CLIP_BLEED_PT` > 생략) 및 범위 초과/비숫자 입력 시 예외 발생 확인.
3. **전체 타입 및 테스트 통과:**

   ```bash
   cmake --build packages/pdf-flatten/build
   bash packages/pdf-flatten/test/run-tests.sh
   pnpm -r typecheck
   pnpm --filter @publix/pdf-renderer test -- flatten-pdf render-pdf-pdfx1a
   ```