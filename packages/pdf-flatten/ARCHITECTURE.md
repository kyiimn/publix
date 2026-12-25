# pdf-flatten — 아키텍처 (구현 기준)

> **이 문서는 실제 구현(`src/`)을 기준으로 쓴다.** 역분석 근거는 `docs/REVERSE_ENGINEERING.md`, 연구·공수 판단은 `docs/FLATTENING_RESEARCH.md`, 초기 설계·결정 기록은 `DESIGN.md`를 따른다. 문서가 코드와 어긋나면 코드가 정답이다.

---

## 1. 개요

`@publix/pdf-flatten`은 PDF 투명도를 평탄화(flatten)하는 **C++ 네이티브 CLI + Node 래퍼**다. callas pdfToolbox SDK(=Adobe Acrobat Transparency Flattener)를 역분석해 그 파이프라인을 재현한다.

**동작 계약(평탄화의 정의):**
- 투명도가 있는 페이지를 **불투명 PDF**로 재작성한다(투명도 연산자·상수 알파 제거).
- **불투명 벡터 콘텐츠는 벡터로 보존**하고, 투명도가 실제로 상호작용하는 영역만 합성·래스터화한다.
- **색 모델을 보존**한다: CMYK/특수색 페이지는 DeviceCMYK로, RGB 페이지는 DeviceRGB로 출력한다. (래스터 영역을 pdfium의 DeviceRGB-only 렌더로 바꾸는 것은 이 모듈이 회피한 핵심 결함 — §6.34, §8.9.3.)

**기반:** pdfium 162.0.8230.0(vendored, BSD) — 파싱·렌더·래스터. lcms2 — RGB→CMYK ICC 변환.

---

## 2. 모듈 지도

| 파일 | 역할 | 상태 |
|---|---|---|
| `src/main.cpp` | CLI 진입점. 하위명령 분기 + `flatten`의 원본 바이트 직접 저장 | ✅ 활성 |
| `src/pdf_rewriter.{hpp,cpp}` | **주 파이프라인.** 콘텐츠 인터프리터 + 재작성기. `RewriteConstantFill` | ✅ 활성 (2,136줄) |
| `src/flatten_core.{hpp,cpp}` | **평면 맵(원자 영역 분해) + 합성.** `FlattenRegions`·`BlendChannel`·`PointInRegion` | ✅ 활성 |
| `src/grid_heuristic.{hpp,cpp}` | **AVHash2D 격자 휴리스틱.** `GridHash2D` — 복잡/단순 영역 판정 | ✅ 활성 (신규) |
| `src/cmyk.{hpp,cpp}` | lcms2 RGB→CMYK(BGRA8→CMYK8), 출력 의도 ICC | ✅ 활성 |
| `src/transparency.{hpp,cpp}` | pdfium 객체 단위 투명도 탐지(`DetectPageTransparency`) | ✅ 활성 (diagnostic) |
| `src/composite.{hpp,cpp}` | pdfium 렌더 + 영역 크롭(`CompositeRegion`) | ⚠️ v1 진단용 |
| `src/region.{hpp,cpp}` | `Rect`·`GetObjectBounds`·`DecomposeRegions`(v1 경계 셀) | ⚠️ v1 진단용 |
| `src/region_growing.{hpp,cpp}` | 구 격자(`DecomposeAdaptiveRegions`, "겹침 수" 셀) | ❌ 죽은 코드 — `grid_heuristic`으로 대체 |
| `src/flatten.{hpp,cpp}` | 구 v1 `FlattenPage`(페이지 통째 래스터) | ❌ 죽은 코드 — `RewriteConstantFill`로 대체 |
| `src/index.ts` | Node 래퍼 `flattenPdf`/`resolveFlattenPdfBin`(execFile) | ✅ 활성 |

> `region_growing`·`flatten`은 구 v1/R3 경로로, `main.cpp`의 진단 하위명령(`regions`/`composite`/`tiles`)에서만 참조된다. **프로덕션 `flatten` 경로는 `RewriteConstantFill`만 사용한다.** `region.{hpp,cpp}`의 `Rect`는 여전히 `grid_heuristic`·`region_growing`·`composite`·`flatten`이 공유하므로 남아 있다.

---

## 3. 빌드·런타임

```
bash scripts/setup-pdfium.sh          # vendor/ 에 pdfium 헤더·lib 배치 (1회)
cmake -S . -B build -G Ninja          # C++20, Release
cmake --build build                   # → build/flatten-pdf
bash test/run-tests.sh                # 회귀 스위트 (빌드+실행)
```

- 링크: `pdfium`(공유)·`z`(zlib)·`lcms2`.
- 런타임: `BUILD_RPATH`/`INSTALL_RPATH`가 `vendor/lib`의 `libpdfium.so`를 찾게 한다.
- TS: `tsc` → `dist/index.js`(랩퍼만; C++ 빌드가 선행).

**의존하는 ICC 프로파일**은 이 패키지 안이 아니라 `apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc`다. `cmyk.cpp`는 이 경로를 기본 출력 의도로 쓰고, 페이지 `/OutputIntent`의 ICC 스트림이 있으면 그것을 우선한다(`ExtractIccProfile`).

---

## 4. 파이프라인 — `RewriteConstantFill` 데이터 흐름

진입점은 `RewriteConstantFill(pdf_bytes, render_doc)`다. `render_doc`은 같은 바이트로 로드한 pdfium 문서(래스터용)이고, 없으면 래스터 없이 벡터/재작성만 한다.

```
1. ParseObjects            원본 바이트 → Obj(oid·dict·raw_stream) 목록
2. Catalog→Pages          /Type/Catalog → /Pages 트리 순회 → page_oids
3. 리소스 파싱(페이지마다)
   ├─ /ExtGState   → name→ExtGState{/ca,/CA,/BM,/op}
   └─ /ColorSpace  → name→ColorSpaceInfo{Space,spot_name}
4. InterpretContent        콘텐츠 스트림 → PaintObj·TextRun·ShadingUse·vectorizable
   (rg/g/k/cs/scn/gs/re/m/l/c/v/y/f/sh/Do/BT/Tf/Td/Tj/ET/… 토큰 해석)
5. TryBakeShading          축·방사 셰이딩의 함수 C0/C1에 알파 합성(벡터 셰이딩 보존)
6. GridHash2D (복잡도 판정, §6.3·§6.9-4)
   투명 채움 → 코드 1, 스무드 셰이딩 → 코드 100. GetNumComplexCells()>0 → 복잡
7. 분기 (영역별 방법 선택, §6.12)
   ├─ vectorizable && objects && !complex  → 8. 평면 맵 (벡터 보존)
   ├─ has_shading_image || has_path_fill   → 9. 래스터 (색 모델 보존)
   └─ 그 외                                  → 10. RewriteStream (흰 배경 /ca 베이크)
11. xref 재구성          객체 직렬화 + xref/트레일러 재작성 → 불투명 PDF 바이트
```

`main.cpp`의 `flatten` 명령은 이 결과 바이트를 **직접 파일로 쓴다.** pdfium의 `FPDF_SaveAsCopy` 재직렬화가 DeviceCMYK 이미지·색공간을 망가뜨리므로 재저장을 거치지 않는다.

### 4.1 3번 — ExtGState / ColorSpace 파싱

- `ExtGState`: `/ca`(채움 알파)·`/CA`(획 알파)·`/BM`(블렌드 모드 이름)·`/op true`(오버프린트).
- `ColorSpaceInfo`: `/Separation`(특수색, `spot_name` + `kDeviceN`)·`/DeviceCMYK`(kCMYK)·그 외(kRGB).

### 4.2 4번 — `InterpretContent`

그래픽 상태 스택(`q`/`Q`)과 CTM(`cm`)을 유지하며 토큰을 해석한다. `apply(x,y)`가 CTM을 적용해 페이지 좌표로 바꾼다.

- `re/m/l/h` → 현재 경로(서브패스). `f/F/B` 계열 → `emit()`(PaintObj 기록).
- `c/v/y`(베지어) → `FlattenBezier`(재귀 세분화, 평탄 허용오차 0.5)로 다각선 평탄화해 경로에 포함.
- `rg/g/k/cs/scn` → 채움 색·색공간·특수색. `gs` → 알파·블렌드·오버프린트.
- `sh` → `ShadingUse{name, alpha}` 기록(호출자가 `TryBakeShading`).
- `Do`(이미지)·`S`(획)·`W`(클립)·비분리 블렌드(Hue/Saturation/Color/Luminosity)·`RG/G/K` → `vectorizable=false`.

결과: `PaintObj{subpaths,color,alpha,blend,space,overprint,spot_name}` 목록 + `TextRun{font_name,font_size,tx,ty,glyphs,space,color,alpha}` 목록 + `shadings` + `vectorizable`.

### 4.3 6번 — `GridHash2D` (복잡도 판정)

`grid_heuristic.{hpp,cpp}`. `Rect page_bounds`(MediaBox) 위에 셀 크기 `72/2.0 = 36pt` 격자를 깔고, 투명 채움(`alpha<1` 또는 블렌드≠Normal)에 코드 1, 스무드 셰이딩에 코드 100을 표시한다. 임계값(`kComplexityThreshold = 0xFFFF`)을 넘는 셀이 있으면 "복잡"으로 보고 래스터 경로로 보낸다.

> **품질 매핑(§6.20):** callas 고해상도 프리셋은 품질 100 → 복잡 영역 **꺼짐**이다. 따라서 기본(`flatten`)에서는 임계값이 최대(0xFFFF)라 어떤 셀도 복잡으로 분류되지 않고, 모든 벡터화 가능 영역이 벡터로 남는다. 임계값을 낮추면(`SetThreshold`) 복잡 영역이 생겨 래스터화되는 비율이 커진다 — SDK의 `transparencyQuality`(%)→임계값 램프와 대응.

### 4.4 8번 — 평면 맵 (벡터 보존, §6.25·§6.26)

`FlattenRegions(all_objects)` — `flatten_core.{hpp,cpp}`:

1. 모든 객체 경로(다각선)를 하나의 평면 맵에 더하고, 선분 교차를 계산한다(전 쌍 교차, Bentley–Ottmann 스윕과 동일 결과).
2. **반쪽 모서리(half-edge)** 면 추적 + **귀 자르기(ear clipping)** 내부점으로 오목·임의 다각형의 면을 정확히 구한다.
3. 각 면의 페인트 스택(non-zero winding + z순서)을 그 색공간에서 합성해 **불투명 원자 영역 색**을 얻는다(§6.26 "평평한 색 = 스택 합성을 흰 배경에 내린 값").
4. `BlendChannel(cb,cs,mode)`이 ISO 32000-1 표 136의 분리 가능 12개 모드를 계산한다. 감산 CMYK는 잉크 값(백드롭 0)으로 합성한다.

`WriteVector(regions)`가 각 `Region`을 색공간별 벡터 채움(`rg`/`k`/`scn`)으로 직렬화한다.

### 4.5 8번 부속 — 텍스트 클립 (§6.12 `flattenTextRegion`)

`has_path_fill && !text_runs.empty()`(비흰 배경 위 텍스트)이면, 텍스트를 **외곽선으로 바꾸지 않고** 글리프 클립으로 보존한다:

1. 텍스트 원점 `(tx,ty)`를 포함하는 배경 원자 영역을 `PointInRegion`으로 찾아 그 합성 색을 구한다.
2. `final = (1−α)·backdrop + α·BlendChannel(backdrop, text_color)` 로 텍스트 위에 텍스트 색을 합성한다.
3. `WriteTextClip`이 다음 콘텐츠 조각을 낸다:

```pdf
q BT /F1 72 Tf 7 Tr 150 250 Td (PDF) Tj ET   % 글리프 모양을 클립(Tr 7)으로
0.5 0 0.5 rg                                  % 합성된 불투명 색
150 178 216 144 re f                           % 글리프 bbox를 클립에 채움
Q
```

결과: 텍스트는 **텍스트로 남고**(`Tj`, Tr 7), 외곽선도 래스터도 아니다. (실측: `text_over_color.pdf` → `type=text`·`type=image` 없음·`has_transparency=no`.)

흰 배경 위 단독 텍스트·획은 평면 맵 경로가 아니라 **10번 `RewriteStream`** 이 `/ca`·`/CA`를 채움·획 색에 직접 베이크해 처리한다.

### 4.6 9번 — 래스터 (색 모델 보존)

벡터화 불가(이미지 `Do`·자유형 메시·비분리 블렌드·획·클립 등) 페이지는 pdfium으로 렌더해 이미지로 바꾼다:

- 페이지가 CMYK/특수색이면 `RasterizeCmyk` — pdfium BGRA8 렌더를 `cmyk.cpp`의 `ConvertBgraToCmyk`(lcms2, 출력 의도 ICC 또는 ISO Coated v2)로 DeviceCMYK8로 변환해 `/ColorSpace /DeviceCMYK` 이미지로 내보낸다.
- RGB면 `RasterizeRgb` — DeviceRGB 이미지.
- 이미지(`Do`) 단독은 그 CTM 경계(`has_bounds`)로 **영역만 잘라** 래스터화해 나머지 벡터를 보존한다.

### 4.7 10번 — `RewriteStream` (흰 배경 /ca 베이크)

상수 채움·텍스트·획만 있고 셰이딩/이미지가 없는 페이지의 고속 경로다. 알파를 색에 합성한다:

- `rg/g`(RGB): `c' = c·α + 1·(1−α)` (흰 배경).
- `k`(CMYK): `c' = c·α` (흰 배경 = 잉크 0).
- `scn`(특수색 tint): `t' = t·α`.
- `RoundsToOpaque(α)=α·255≥254.5`면 알파만 벗기고 색은 그대로(근-불투명 → 불투명, §6.8).

알파를 베이크한 ExtGState는 `/ca`·`/CA`를 `StripDictNumber`로 제거한다.

---

## 5. SDK ↔ 구현 매핑

`docs/REVERSE_ENGINEERING.md` §3의 상용 파이프라인 각 단계가 어느 모듈에 대응하는지:

| 상용 구성요소 | 역할 | 구현 |
|---|---|---|
| `AVArtTree` + 비지터 | 콘텐츠 → 디스플레이 트리 | `ParseObjects` + `InterpretContent` (Obj/PaintObj/TextRun) |
| `AVHash2D` 격자 | 알파/복잡 영역 탐색(셀 코드 1/25/100) | `grid_heuristic.cpp` `GridHash2D` |
| `getNextTile` / `determineAdaptiveTileBoundaries` | 타일 열거 | `GridHash2D::GetNextTile` / `DetermineAdaptiveTileBoundaries` |
| `AVPMManager` + `TPlnrMap` | 원자 영역(평면 세분화, §6.25) | `flatten_core.cpp` `FlattenRegions` |
| `AVAGMColorCompositor` | 영역 합성(블렌드·오버프린트·그룹) | `flatten_core.cpp` `BlendChannel` + 면별 스택 합성 |
| `AVFlattener::flatten` | 영역별 방법 선택(§6.12) | `RewriteConstantFill` 7번 분기 |
| `flattenConstRegion` | 상수 영역 벡터 보존(§6.24) | 평면 맵 + `WriteVector` |
| `flattenSmoothShadedRegion` | 셰이딩 벡터 보존(§6.26) | `TryBakeShading` |
| `flattenTextRegion` | 글자 클립 보존(§6.12) | `WriteTextClip` (Tr 7) |
| `flattenRasterRegion` | 복잡 영역 래스터(§6.15) | `RasterizeCmyk`/`RasterizeRgb` |
| `BlendRow*` 템플릿 | 픽셀 블렌드 커널(§6.16/§6.27) | `BlendChannel` (표 136 12개 모드) |
| 색 변환 하위시스템 | RGB/특수색→CMYK(§6.30) | `cmyk.cpp` lcms2 |

**의도적으로 다르거나 생략한 것:**
- 상용은 "글자 외곽선(useTextOutlines)"과 "글자 클립"을 설정으로 고른다. 이 구현은 **글자 클립이 기본**이며(`WriteTextClip`), 흰 배경 단독 텍스트는 `/ca` 베이크로 처리한다.
- 임베디드용 타일 매니저(`AVAlphaFlattenPortManager` 옵션 2, §6.10/§6.11)는 구현하지 않았다 — 일반 경로(`RemoveTransparency`, §6.20)가 한 번의 `ShowPage`로 처리하듯, 이 구현도 한 번의 재작성으로 처리한다.

---

## 6. CLI 인터페이스

```
flatten-pdf <subcommand> <input.pdf> [output] [dpi]
```

| 하위명령 | 동작 | 비고 |
|---|---|---|
| `flatten <in> <out> <dpi>` | **프로덕션.** `RewriteConstantFill` + 바이트 직접 저장 | `dpi` 기본 150 |
| `rewrite <in> <out>` | `RewriteConstantFill` 단독(래스터용 `render_doc` 없음) | 진단 |
| `render <in> [out.bmp]` | 페이지 0을 BMP로 렌더(스모크) | 진단 |
| `detect <in>` | 투명도 탐지 출력 | 진단 |
| `regions` / `composite` / `tiles` | v1 원자 셀·크롭 합성·구 격자 타일 | 진단(구 코드 경로) |

---

## 7. TS 래퍼와 pdf-gen 연동

**랩퍼가 두 곳에 있다 — 용도가 다르다.**

1. `src/index.ts`(이 패키지) — `@publix/pdf-flatten`의 `flattenPdf(input,output,{dpi,binaryPath})` + `resolveFlattenPdfBin()`. 이진 위치만 해석하고 `execFile('flatten …')`를 호출하는 최소 래퍼. `PDF_FLATTEN_BIN` 환경변수 우선, 기본은 `../build/flatten-pdf`.

2. `packages/pdf-renderer/src/document-pdf/flatten-pdf.ts` — `@publix/pdf-renderer`의 `flattenPdf`. 입력 존재·경로 상이(심링크/하드링크 포함)·stderr 표출·출력 검증을 추가로 수행하고 `@publix/core` 로거를 쓴다. (동일한 `execFile` 패턴이지만 검증·로깅 계층이 더 두껍다.)

**pdf-gen과의 관계(배선 예정, 아직 배선 안 함).** 위 래퍼들이 곧 **pdf-gen이 PDF/X-1 투명도 해소 단계에서 호출할 수 있는 "배선 가능한 구조"**다. 요구사항은 "배선될 수 있는 구조"이지 "배선"이 아니므로, `apps/cts/pdf-gen`의 생성 파이프라인(`cts-generate-document-pdf.ts`)에는 아직 아무 호출도 넣지 않았다. PDF/X-1a를 실제로 지원할 때 `flattenPdf`를 생성 직후 호출해 투명도를 해소하면 된다. PDF/X-1a의 카탈로그·XMP·OutputIntent 스탬핑도 이 모듈 범위 밖이다.

---

## 8. 테스트·검증

`bash test/run-tests.sh`가 빌드 후 8개 검사를 수행한다.

| # | 검사 | 근거 |
|---|---|---|
| 1 | transparent.pdf → 투명도 잔존 없음 | — |
| 2/2b/2c | 상수 채움·축 셰이딩·CMYK 셰이딩 벡터 보존(이미지 없음·`/ColorSpace /DeviceCMYK`) | §6.24/§6.26/§6.31 |
| 3/3b/3c/3d | 불투명 통과·근-불투명·텍스트 /ca 베이크·비흰 배경 텍스트 클립(이미지 없음) | §6.8/§6.12 |
| 4 | overlap.pdf → 7개 원자 셀 | §6.25 |
| 5/7 | separated/transparent → 적응 타일 분할 | 구 `region_growing`(진단) |
| 6 | 원본 vs 평탄본 픽셀 비교(차이 <5000) | pdfium 렌더 대조 |
| 8 | **스펙-직역 오라클** + 부정 통제 | `test/reference_model.py`(§6.33) |

**3방향 렌더 하네스**(`test/render_harness.py` + `verify_print_quality.py`)는 pdfium·gs·스펙 모델을 함께 돌려 인쇄 RIP에서만 보이는 실패(가는 선 소실·특수색/오버프린트 소실)를 잡는다(§6.34).

---

## 9. 한계·미해결

- **상용 SDK 실행 대조(R1·R5)** 는 미수행 — SDK가 `No License`(0x1009)라 샘플 실행이 차단된다. 스펙-직역 오라클(§6.33)이 그 공백을 부분 대체한다.
- **셀 값 코드(1/25/100)의 내부 의미**는 정적 분석 한계로 완전히 확정되지 않았다(§7.4). 이 구현은 알파 영역=1, 스무드 셰이딩=100으로 매핑했고, 품질 100(복잡 영역 꺼짐)에서 임계값 0xFFFF로 모든 영역을 "단순"으로 보낸다.
- **텍스트 CTM**: `InterpretContent`는 텍스트 위치(`tx`,`ty`)에 CTM을 적용하지 않는다. 회전/축척된 텍스트가 비흰 배경 위에 있으면 글리프 클립 위치가 어긋날 수 있다(단순 `Td`만 정확). 픽스처에는 회전 텍스트가 없다.
- **중첩 투명도 그룹·SMask의 전체 조합(R4 행렬)** 은 픽스처 일부로만 검증했다 — 수십~수백 조합의 곱집합 전수 검증은 미완.
- `region_growing`·`flatten`·`composite`·`region`의 v1 코드는 진단 하위명령에만 쓰이므로 정리 대상이다.

---

## 10. 관련 문서

| 문서 | 내용 |
|---|---|
| `docs/REVERSE_ENGINEERING.md` | SDK 역분석 상세(단일 소스) — §1~§7 |
| `docs/FLATTENING_RESEARCH.md` | 연구·공수·로드맵 |
| `DESIGN.md` | 초기 설계·결정·마일스톤 |
| `test/planar_map.py` | 평면 맵 알고리즘의 Python 원본(§6.25 이식의 출처) |
| `test/reference_model.py` | 스펙-직역 참조 모델(§6.33) |
