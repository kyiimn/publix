# PDF/X-4 artwork verification (B4/B5)

- **실행일:** 2026-12-25 (`2026-12-25T10:28:34Z`)
- **명령:** `pnpm --dir apps/cts/pdf-gen vite-node scripts/verify-pdfx4-artwork.ts`
- **Ghostscript:** 10.08.1
- **ImageMagick:** 7.1.2-38 Q16-HDRI
- **LittleCMS (`transicc`):** 2.20
- **ICC:** `apps/cts/pdf-gen/icc/`
  - `JapanColor2001Coated.icc` (`JC200103`, Profile ID `4cb167869183b59bbad20fb90ccf3e0c`)
  - `ISOcoated_v2_eci.icc` (`FOGRA39`, Profile ID `e798cc1d9f659a6155ac35ad9ac383bb`)
  - `WAN-IFRAnewspaper26v5.icc` (Profile ID `32359b033c207fdda891709ea3b9ccc8`)
- **결과:** **25/25 체크 통과** (`/tmp/pdfx4-verify-abadc8df-e9b0-4aa5-9c5b-624d9d90a86b/summary.md`) — 변환·병합 대상 픽스처 및 CLI `extraPath` 검증은 운영 진입점 `imageToPdfSnippet` (또는 다중 청크 `renderPdf`)을 경유하고, 사전 색공간 차단/비오탐 프로브(`calrgb.pdf`·`rgb-spot.pdf`는 `inspectArtworkFileRgb`, `lab-spot.pdf`·`lab-shape.pdf`·`lab-icc-probe.pdf`는 `findRgbInArtworkFile`)는 해당 검사 함수를 직접 호출한다. 연산자 검사는 `@publix/pdf-renderer`의 `readContentOperations`를 재사용한다.

## 도구 인자 (실측)

Ghostscript probe:

```
gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -dEPSCrop -dCompatibilityLevel=1.6 \
   -sColorConversionStrategy=LeaveColorUnchanged -dWriteObjStms=false -dWriteXRefStm=false \
   -sOutputFile=<out> -f <in>
```

Ghostscript PDF/X-4 정규화 (`.pdf` 입력은 `-dFirstPage=1 -dLastPage=1` 포함):

```
gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -dEPSCrop [-dFirstPage=1 -dLastPage=1] -dCompatibilityLevel=1.6 \
   -sColorConversionStrategy=CMYK -dProcessColorModel=/DeviceCMYK \
   --permit-file-read=<icc> -sOutputICCProfile=<icc> -sDefaultCMYKProfile=<icc> \
   -dEmbedAllFonts=true -dSubsetFonts=true -dEmbedSubstituteFonts=true \
   -dDownsampleColorImages=false -dDownsampleGrayImages=false -dDownsampleMonoImages=false \
   -dAutoFilterColorImages=false -dAutoFilterGrayImages=false \
   -dColorImageFilter=/FlateEncode -dGrayImageFilter=/FlateEncode -dMonoImageFilter=/CCITTFaxEncode \
   -dPassThroughJPEGImages=false -dPassThroughJPXImages=false -dCompressPages=true \
   -dPreserveOverprintSettings=true -dPreserveHalftoneInfo=false -dTransferFunctionInfo=/Remove \
   -dPreserveOPIComments=false -dWriteObjStms=false -dWriteXRefStm=false \
   -dPreserveSeparation=false -dPreserveDeviceN=false \
   -sOutputFile=<out> -c "<</NeverEmbed [ ]>> setdistillerparams" -f <in>
```

- Ghostscript SAFER가 `-sOutputICCProfile` 파일 읽기를 거부하므로 `--permit-file-read=<icc>`를 함께 전달한다. SAFER는 유지된다.
- `-sDefaultCMYKProfile=<icc>`를 함께 전달해야 Ghostscript가 `/Separation` 대체 `DeviceCMYK` 색을 내장 기본 CMYK 프로파일로 재변환하지 않는다.
- Ghostscript 10.08.1 `pdfwrite`는 입력 PDF 페이지 `/Group`의 `/I false`를 `/I true`로 덮어쓰고 `/K false`를 제거하는 동작이 실측되었다. `image-to-pdf-snippet.ts`에서 원본 `.pdf` 페이지의 `/Group` `/I`·`/K` 값을 임베디드 Form `/Group`에 복원해 부모 페이지 비백색 CMYK 배경 위 투명도 합성 오차를 `92/255`(I=false,K=false)·`77/255`(I=false,K=true)에서 **`1/255`(`cellsOver1=0`)** 로 복원했다.
- `-c "<</NeverEmbed [ ]>> setdistillerparams" -f`에서 Helvetica가 임베드됨을 `pdffonts` 출력의 우측 고정 컬럼 정규식(`PDFFONTS_ROW_TAIL_RE`) 파싱으로 확인했다.

## 검증 결과

| 검사 | 결과 | 실측 요약 |
| --- | --- | --- |
| RGB EPS 3종 (`rgb-rect`, `rgb-image`, `rgb-spot`) | PASS | 모두 `R-RGB-SOURCE`로 실패 |
| CMYK EPS 정규화 + Helvetica 임베드 | PASS | 린트 위반 0, 디코딩된 콘텐츠 스트림에 `rg`/`RG` 없음, `pdffonts` `emb` 컬럼 `yes` |
| Type3 EPS 정규화 | PASS | 린트 위반 0, `pdf-lib` 구조 검사에서 `Type3` 폰트 존재 확인(`hasType3Font=true`) |
| CMYK 대체색 특별색 EPS (`0.5 0.5 0.5 0.5`) | PASS | `pdf-lib` 구조 검사 `/Separation`·`/DeviceN` 제거, `0.498 0.498 0.498 0.498 k` (`maxDelta255=0.51`, 기준 `<= 2/255`) |
| CMYK 대체색 특별색 PDF (`0 0 0 0.5`, 순수 K50) | PASS | `pdf-lib` 구조 검사 `/Separation`·`/DeviceN` 제거, `0.000 0.000 0.000 0.498` (`maxDelta255=0.51`, 기준 `<= 2/255`) |
| `spotColorPolicy: 'preserve'` — CMYK Separation | PASS | 실 Ghostscript + 다중 청크 `renderPdf` + `validatePdfx4(..., { spotColorPolicy: 'preserve' })` 통과 (`hasSep=true`, `violations=none`) |
| `spotColorPolicy: 'preserve'` — DeviceN (`Attributes/Colorants` 포함) | PASS | 실 Ghostscript + `renderPdf` + `validatePdfx4(..., { spotColorPolicy: 'preserve' })` 통과 (`hasSep=true`, `hasDeviceN=true`, `violations=none`) |
| `spotColorPolicy: 'preserve'` — 동일 이름 불일치 별색 거부 | PASS | 서로 다른 `C1`의 `SpotDup` 2건을 다중 청크 `renderPdf`로 렌더 시 `R-CS-SPOT-CONSISTENCY` 거부 |
| CalRGB PDF / RGB spot PDF (`inspectArtworkFileRgb`) | PASS | 둘 다 strict `instanceof ArtworkRgbError`(`R-RGB-SOURCE`)로 실패 (`CalRGB`, `Separation "SpotRGB" (DeviceRGB)`) |
| Lab 대체색 특별색 PDF | PASS | 유효한 3출력 `/Lab` `tintTransform`(tint 0.5 → `[75, 5, -10]`, `transicc` 기대 CMYK `[0.300 0.287 0.109 0.000]`): RGB 차단 없음(`rgbFindings=0`), GS 10.08.1 `convert-to-process` 정규화 뒤 `/Separation "SpotLab"`가 남아 계획 AD-8·§3.10.1대로 `R-CS-SPOT`으로 정직하게 거부됨 |
| Lab 도형 + 서로 다른 OutputIntent 2종 + `DeviceCMYK` 보존 | PASS | `JC200103`: `[0.580 0.569 0.227 0.000]` vs `transicc -t 1 -b` `[0.584 0.569 0.229 0.000]` (**Δ 1.06/255**); `FOGRA39`: `[0.553 0.525 0.157 0.114]` vs `transicc -t 1 -b` `[0.554 0.528 0.159 0.115]` (**Δ 0.72/255**); `DeviceCMYK` `[0.100 0.200 0.300 0.400]` 보존 |
| Lab ICC probe 회귀 (합성 헤더) | PASS | 실제 CMYK ICC의 헤더 바이트 16..19만 `'Lab '`로 패치한 합성 픽스처로 `/ICCBased` Lab(`/N 3`) 비오탐 확인 |
| 같은 Profile ID CMYK TIFF | PASS | `pdf-lib` Image XObject 검사: `imageCS=DeviceCMYK`, `iccBased=false`, 린트 통과 |
| 다른 Profile ID CMYK TIFF | PASS | AD-9 단일 `-profile` 색관리 변환·프로파일 제거(`+profile icc,icm`, `imageCS=DeviceCMYK`, `iccBased=false`) + `gs tiff32nc` 렌더 픽셀 `[0.000 0.765 0.000 0.000]` vs `transicc -t 1 -b` (Relative Colorimetric + BPC) `[0.000 0.765 0.000 0.000]` (**Δ 0.00/255**) |
| ICC 없는 TIFF | PASS | `pdf-lib` Image XObject 검사: `imageCS=DeviceCMYK`, `iccBased=false`, 린트 통과 |
| 투명 PNG | PASS | `pdf-lib` 검사 `/SMask` 유지(`smask=true`), 린트 통과 |
| B5 투명도 그룹 + SMask 다중 청크 `renderPdf` (4조합 전수) | PASS | 부모 페이지 비백색 CMYK 배경 `[0.6 0.2 0.1 0.1]` + `chunkPages: 1` `renderPdf` + 간접 `/CS` + `/SMask`: `(I=true,K=false)` **1/255**, `(I=true,K=true)` **1/255**, `(I=false,K=false)` **1/255**, `(I=false,K=true)` **1/255**, 모두 `cellsOver1=0` |
| 오버프린트 보존 vs 녹아웃 (`gs -sDEVICE=tiffsep` 분판) | PASS | 시안 배경 위 마젠타 오버프린트(`OP/op=true, OPM=1`) **`(C=255, M=255)`**, 녹아웃(`OP/op=false`) **`(C=0, M=255)`** |

## 한계·비고

- PostScript CalRGB는 Ghostscript 10.08.1에서 `setcolorspace` 오류가 나므로 EPS 대신 CalRGB PDF로 검증한다.
- `lab-icc-probe.pdf`는 유효한 ICC 프로파일의 헤더 바이트 16..19를 `'Lab '`로 치환한 합성 회귀 픽스처이며 실제 Lab ICC 프로파일 변환 검증은 `lab-shape.pdf`(vs `transicc`)가 담당한다.
- `scripts/verify-pdfx4-artwork.ts [파일]` 형식으로 실제 아트워크 1건을 추가 검증할 수 있다.
- B4 계획의 “다른 ICC TIFF → `/ICCBased`” 기대는 AD-9(`/DeviceCMYK` + 프로파일 제거)와 상충했다. 현재 구현과 실측은 AD-9를 따른다.
- 오버프린트 판별 분판 비교(`tiffsep`, 시안 배경 위 마젠타 오버프린트/녹아웃)는 `verify-pdfx4-artwork.ts`에 정식 추가되어 통과했다. 별색(`Separation`) 오버프린트 조합은 필요 시 보강한다.
