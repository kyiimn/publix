# pdf-flatten — 아키텍처 (구현 기준)

> **이 문서는 실제 구현(`src/`)을 기준으로 쓴다.** 역분석 근거는 `docs/REVERSE_ENGINEERING.md`, 연구·공수 판단은 `docs/FLATTENING_RESEARCH.md`, 초기 설계·결정 기록은 `DESIGN.md`를 따른다. 문서가 코드와 어긋나면 코드가 정답이다.

---

## 1. 개요

`@publix/pdf-flatten`은 PDF 투명도를 평탄화(flatten)하는 **C++ 네이티브 CLI + Node 래퍼**다. callas pdfToolbox SDK(=Adobe Acrobat Transparency Flattener)를 역분석해 그 파이프라인을 재현한다.

**동작 계약(평탄화의 정의):**

- 투명도가 있는 페이지를 **PDF/X-1a 안전 불투명 PDF**로 재작성한다(투명도 연산자·상수 알파 제거).
- **불투명 벡터 콘텐츠는 벡터로 보존**하고, 투명도가 실제로 상호작용하는 영역만 합성·래스터화한다.
- **단일 PDF/X-1a 계약(항상 켜짐):** 모든 페이지를 DeviceCMYK(또는 `--spot-policy preserve` 시 Separation/DeviceN)로 처리한다. DeviceRGB(`rg`/`RG`) 벡터 출력은 항상 차단하고 Ghostscript 네이티브 CMYK 래스터(`pamcmyk32` / `tiffsep`)로 변환한다. 평탄화 후 투명도 구조 제거(`ScrubTransparencyStructures`) + 도달성 GC + `libqpdf` DOM 마무리(PDF 1.3 + classic xref + 미참조 객체 GC)를 **항상** 실행한다.

**기반:** `libqpdf >= 11.0`(파싱·DOM·PDF 1.3 직렬화·GC), `libtiff-4`(tiffsep), `zlib`. 런타임 Ghostscript(`gs`, `pamcmyk32` / `tiffsep`).

---

## 2. 모듈 지도

| 파일                                | 역할                                                                                                                                   | 상태                                        |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `src/main.cpp`                      | CLI 진입점. 단일 `flatten` 서브커맨드 + 결과 바이트 직접 저장                                                                         | ✅ 활성                                     |
| `src/pdf_rewriter.{hpp,cpp}`        | **주 파이프라인.** 콘텐츠 인터프리터 + PDF/X-1a 평탄화기. `RewriteConstantFill`                                                        | ✅ 활성                                     |
| `src/flatten_core.{hpp,cpp}`        | **평면 맵(원자 영역 분해) + 합성.** `FlattenRegions`·`BlendChannel`·`PointInRegion`                                                    | ✅ 활성                                     |
| `src/grid_heuristic.{hpp,cpp}`      | **AVHash2D 격자 휴리스틱.** `GridHash2D` — 복잡/단순 영역 판정, `getNextTile`/적응 타일, 클립 마스크, DQ 스팬, TextComplexityGrid      | ✅ 활성                                     |
| `src/stroke.{hpp,cpp}`              | `CArcGenerator`·`ComputeActualStrokeWidth`/`ActuallyDoThinStroke`/`GetUserSpacePrecision`·`StrokeOutlinePath` 선언·`PolygonsToSdkPath` | ✅ 활성                                     |
| `src/contour_generator.{hpp,cpp}`   | AGM `ContourGenerator`(점/타입 → `Contour`, 단조 분해·접선 스냅) 포트                                                                  | ✅ 활성                                     |
| `src/path_stroker.{hpp,cpp}`        | `Contour`/`ContourSegment`(아크길이·클립·부분곡선·단조 극값) 포트                                                                      | ✅ 활성                                     |
| `src/offset_computer.{hpp,cpp}`     | `OffsetComputerLoop`(직선/베지어 오프셋, 최소제곱, 단조성) 포트                                                                        | ✅ 활성                                     |
| `src/thick_stroker.{hpp,cpp}`       | `ThickContourStroker`(조인·캡·오프셋 곡선·fast path) 포트                                                                              | ✅ 활성                                     |
| `src/dash_stroker.{hpp,cpp}`        | `DashContourStroker`(아크길이 대시·갭 임계값·하위 스트로커 재진입) 포트                                                                | ✅ 활성                                     |
| `src/path_stroker_runner.{hpp,cpp}` | AGM `PathStroker`(thin/dash/thick 디스패치, downsize) + `StrokeOutlinePath` 단일 구현                                                  | ✅ 활성                                     |
| `src/server_shape.{hpp,cpp}`        | `AVServerShape` 판정·PaintServer traits 포트                                                                                           | ✅ 활성                                     |
| `src/tile_manager.{hpp,cpp}`        | 임베디드 `AVAlphaFlattenPortManager` 타일 모드 0/1/2·adaptiveTilePage·클립 포트                                                        | ✅ 활성                                     |
| `src/cmyk.{hpp,cpp}`                | 기본 CMYK ICC 프로파일 경로 해석(ISO Coated v2)                                                                                        | ✅ 활성                                     |
| `src/rect.hpp`                      | 공용 `Rect`(페이지 좌표 사각형)                                                                                                        | ✅ 활성                                     |
| `src/pdf_dom.{hpp,cpp}`             | libqpdf DOM 어댑터(PDF 1.5+ 정규화, 투명도 스크럽, PDF 1.3 직렬화, 미참조 객체 GC)                                                      | ✅ 활성                                     |
| `src/native_cmyk_raster.{hpp,cpp}`  | Ghostscript 네이티브 `pamcmyk32` / `tiffsep` 래스터                                                                                    | ✅ 활성                                     |
| `src/dict_tools.{hpp,cpp}`          | 사전 값 토크나이저·투명도 키 스크럽 헬퍼                                                                                               | ✅ 활성                                     |
| `src/index.ts`                      | Node 래퍼 `flattenPdf`/`resolveFlattenPdfBin`(execFile)                                                                                | ✅ 활성                                     |

---

## 3. 빌드·런타임

```
cmake -S . -B build -G Ninja          # C++20, Release
cmake --build build                   # → build/flatten-pdf
bash test/run-tests.sh                # 회귀 스위트 (빌드+실행)
```

- 링크: `libqpdf >= 11.0`(`PkgConfig::QPDF`)·`libtiff-4`(`PkgConfig::TIFF`)·`z`(zlib).
- 런타임: Ghostscript `gs`(`pamcmyk32` CMYK 래스터, `tiffsep` DeviceN/특수색 래스터).
- TS: `tsc` → `dist/index.js`(랩퍼만; C++ 빌드가 선행).

**기본 CMYK ICC 프로파일**은 이 패키지의 `icc/ISOcoated_v2_eci.icc`(ISO Coated v2)다. `cmyk.cpp`의 `DefaultCmykProfilePath()`가 `PDF_FLATTEN_ICC_CMYK` > 실행 파일 상대 경로 > 컴파일 타임 경로 순으로 해석하고, CLI `--icc`는 네이티브 래스터에서 최우선으로 사용된다. 페이지 `/OutputIntent`의 ICC 스트림도 네이티브 래스터가 우선 인식한다.

---

## 4. 파이프라인 — `RewriteConstantFill` 데이터 흐름

진입점은 `RewriteConstantFill(pdf_bytes, options)`다. 별도 플래그 없이 항상 PDF/X-1a 모드로 동작한다.

```
1. ParseObjects            원본 바이트 → Obj(oid·dict·raw_stream) 목록
2. Catalog→Pages          /Type/Catalog → /Pages 트리 순회 → page_oids
3. 리소스 파싱(페이지마다)
   ├─ /ExtGState   → name→ExtGState{/ca,/CA,/BM,/op}
   └─ /ColorSpace  → name→ColorSpaceInfo{Space,spot_name}
4. InterpretContent        콘텐츠 스트림 → PaintObj·TextRun·ShadingUse·vectorizable
   (rg/g/k/cs/scn/gs/re/m/l/c/v/y/f/sh/Do/BT/Tf/Td/Tj/ET/… 토큰 해석)
5. TryBakeShading          축·방사 셰이딩의 함수 C0/C1에 알파 합성(CMYK 셰이딩만 벡터 보존)
6. GridHash2D (복잡도 판정, §6.3·§6.9-4)
   투명 채움 → 코드 1, 스무드 셰이딩 → 코드 100. GetNumComplexCells()>0 → 복잡
7. 분기 (영역별 방법 선택, §6.12)
   ├─ vectorizable && CMYK/Spot && !complex → 8. 평면 맵 (벡터 보존)
   ├─ has_shading_image || has_path_fill    → 9. 네이티브 CMYK 래스터
   └─ 그 외                                   → 10. RewriteStream (흰 배경 /ca 베이크)
11. 투명도 제거·GC      ScrubTransparencyStructures + 도달성 GC
12. libqpdf DOM 마무리   PDF 1.3 + classic xref 직렬화 → 불투명 PDF/X-1a 바이트
```

`main.cpp`의 `flatten` 명령은 이 결과 바이트를 **직접 파일로 쓴다.** 별도 래스터 엔진의 재저장 없이 `libqpdf` DOM이 PDF 1.3으로 직렬화한다.

### 4.1 3번 — ExtGState / ColorSpace 파싱

- `ExtGState`: `/ca`(채움 알파)·`/CA`(획 알파)·`/BM`(블렌드 모드 이름)·`/op true`(오버프린트).
- `ColorSpaceInfo`: `/Separation`(특수색, `spot_name` + `kDeviceN`)·`/DeviceCMYK`(kCMYK)·그 외(kRGB).

**인라인(직접 객체) ExtGState.** pdf-lib는 ExtGState를 간접 참조가 아니라 페이지 `/ExtGState << /GS1 << ... >> >>` 안의 중첩 사전으로 낼 수 있다. 리소스 파싱은 이 인라인 ExtGState 사전도 읽어 `/ca`·`/CA`·`/BM`·`/op` 사실을 기록하므로, `gs`가 더 이상 "모르는 ExtGState"로 래스터화를 강제하지 않는다. 재작성 뒤 `StripInlineExtGState`가 인라인 사전에서 베이크된 상수 알파를 제거하고, 항상 실행되는 `ScrubTransparencyStructures`가 투명도 키 전부를 지운다.

### 4.2 4번 — `InterpretContent`

그래픽 상태 스택(`q`/`Q`)과 CTM(`cm`)을 유지하며 토큰을 해석한다. `apply(x,y)`가 CTM을 적용해 페이지 좌표로 바꾼다.

- `re/m/l/h` → 현재 경로(서브패스). `f/F/B` 계열 → `emit()`(PaintObj 기록).
- `c/v/y`(베지어) → `FlattenBezier`(재귀 세분화, 평탄 허용오차 0.5)로 다각선 평탄화해 경로에 포함.
- `rg/g/k/cs/scn` → 채움 색·색공간·특수색. `gs` → 알파·블렌드·오버프린트.
- `sh` → `ShadingUse{name, alpha}` 기록(호출자가 `TryBakeShading`).
- **텍스트(pdf-lib 보존)**: `Tj`·`TJ`·`TL`·`TD`·`T*`·`'`·`"`를 해석하고, `Tj`의 리터럴·**hex 문자열**(`<...>`)을 둘 다 글리프로 디코드한다(재출력 시 안전한 hex 문자열로 인코딩). 텍스트 원점 이동 연산자(`Td`·`TD`·`T*`·`'`·`"`, `cm`)에서 다중 라인 런을 `flush_text_run`으로 끊어 원점이 달라져도 각 런이 올바른 위치에 유지된다. 텍스트는 외곽선·래스터가 아니라 글리프 클립(§4.5, Tr 7)으로 보존된다.
- **획 상태/연산자**(`w/J/j/M/d`·`RG/G/K`·`CS/SC/SCN`·`q/Q`): 스트로크 색·알파·굵기·캡·조인·마이터·대시를 별도 그래픽 상태로 추적한다. `S`/`s`(및 `B`/`b`의 획 부분)는 `emit_stroke`가 SDK 포팅 `RunPathStroker`/`PathStrokerOutlineSdkPath`로 사용자 공간 외곽선을 만든 뒤 CTM으로 사상해 **불투명 벡터 채움**(`PaintObj`)으로 평면 맵에 넣는다. `StrokeStyle`은 `getOutline`처럼 stroke-adjust=false·thin 정책 kNever를 쓰며 0폭은 1 device pixel 헤어라인으로 처리한다.
- `f*`(짝수-홀수) · `B*`/`b*` · `Do`(이미지) · `W`/`W*`(클립) · 비분리 블렌드(Hue/Saturation/Color/Luminosity) → `vectorizable=false`(래스터 폴백).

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

### 4.4a 셰이딩 경로 (§6.12·§6.26·§6.31)

- **상수 셰이딩:** `DetectConstantShading`이 FunctionType 2의 C0==C1을 증명하면 `flattenSmoothShadedRegion`의 상수 분기(상수 색 + 평면 맵 합성)로 페이지/BBOX 영역을 **불투명 벡터 채움**으로 접는다(색 근사 아님; 알파·블렌드는 평면 맵이 정확히 합성). 블렌드/오버프린트 셰이딩은 래스터 폴백한다.
- **비상수 Level-3 셰이딩:** `TryBakeShading`이 FunctionType 2의 C0/C1에 상수 알파를 베이크해 `/Sh` 벡터 셰이딩을 보존한다(흰 배경·Normal 전제; 실패/다중 알파는 래스터 폴백). Freeform/복잡 함수·셰이딩+경로 겹침은 페이지 래스터 폴백.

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

### 4.6 9번 — 네이티브 CMYK 래스터

벡터화 불가(이미지 `Do`·자유형 메시·비분리 블렌드·클립·RGB 벡터/텍스트·RGB 셰이딩 등) 페이지는 Ghostscript 네이티브 래스터로 이미지로 바꾼다:

- 기본은 `RasterizeCmykNative` — Ghostscript `pamcmyk32`로 DeviceCMYK8 래스터를 만들어 `/ColorSpace /DeviceCMYK` 이미지로 내보낸다(ICC 프로파일: `--icc` > `PDF_FLATTEN_ICC_CMYK` > 기본 ISO Coated v2).
- `--spot-policy preserve` 페이지는 `RasterizeSpotNChannelNative` — Ghostscript `tiffsep`로 CMYK + 특수색 플레이트를 만들어 `/DeviceN` 이미지로 내보낸다.
- 이미지(`Do`) 단독은 그 CTM 경계(`has_bounds`)로 **영역만 잘라** 래스터화해 나머지 벡터를 보존한다.
- 전면/타일 래스터로 페이지 콘텐츠를 교체하면 `ResetPageResourcesToRasterImages`가 페이지 `/Resources`를 새 이미지 엔트리만 남겨, 도달 불가능한 원본 RGB 리소스가 GC되게 한다.

### 4.6a 임베디드 타일 매니저 경로 (§6.10·§6.11)

`TileManager`는 모드 0(타일 없음, 페이지 클립)·1(`cols×rows` 균일 격자)·2(adaptiveTilePage: 알파 그룹 없으면 content bounds 1타일, 있으면 `determineAdaptiveTileBoundaries`)를 구현한다. `nextTile`/`getCurrentTile`/`getFlatteningPortForCurrentTile`/`getFlatteningPortForWholePage`는 §6.10·§6.11의 반환 규약(복잡도 차례 current=-1·공유 타일 배열·범위 밖 페이지 rect)을 따른다. `flatten`의 선택 인자(`tiling_mode cols rows`)로 배선되면 타일별 bbox를 동일한 네이티브 CMYK 래스터로 렌더해 **타일 이미지**로 출력한다(일반 모드 0은 기존 벡터 보존 경로).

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

| 상용 구성요소                                     | 역할                                        | 구현                                                           |
| ------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------- |
| `AVArtTree` + 비지터                              | 콘텐츠 → 디스플레이 트리                    | `ParseObjects` + `InterpretContent` (Obj/PaintObj/TextRun)     |
| `AVHash2D` 격자                                   | 알파/복잡 영역 탐색(셀 코드 1/25/100)       | `grid_heuristic.cpp` `GridHash2D`                              |
| `getNextTile` / `determineAdaptiveTileBoundaries` | 타일 열거                                   | `GridHash2D::GetNextTile` / `DetermineAdaptiveTileBoundaries`  |
| `AVPMManager` + `TPlnrMap`                        | 원자 영역(평면 세분화, §6.25)               | `flatten_core.cpp` `FlattenRegions`                            |
| `AVAGMColorCompositor`                            | 영역 합성(블렌드·오버프린트·그룹)           | `flatten_core.cpp` `BlendChannel` + 면별 스택 합성             |
| `AVFlattener::flatten`                            | 영역별 방법 선택(§6.12)                     | `RewriteConstantFill` 7번 분기                                 |
| `flattenConstRegion`                              | 상수 영역 벡터 보존(§6.24)                  | 평면 맵 + `WriteVector`                                        |
| `flattenSmoothShadedRegion`                       | 셰이딩 벡터 보존(§6.26)                     | `TryBakeShading`                                               |
| `flattenTextRegion`                               | 글자 클립 보존(§6.12)                       | `WriteTextClip` (Tr 7)                                         |
| `flattenRasterRegion`                             | 복잡 영역 래스터(§6.15)                     | `RasterizeCmykNative`/`RasterizeSpotNChannelNative`(Ghostscript) |
| `flattenSmoothShadedRegion`                       | 상수 셰이딩 접기 / 비상수 벡터 보존 (§6.26) | `DetectConstantShading` + 평면 맵 / `TryBakeShading`           |
| `expandStroke`/`getOutline`                       | 획→채움(§6.37)                              | `emit_stroke` + `PathStrokerOutlineSdkPath`(AGM 스트로커)      |
| `AVAlphaFlattenPortManager`                       | 임베디드 타일 매니저(§6.10·6.11)            | `tile_manager.cpp` `TileManager` + CLI `tiling_mode cols rows` |
| `BlendRow*` 템플릿                                | 픽셀 블렌드 커널(§6.16/§6.27)               | `BlendChannel` (표 136 12개 모드)                              |
| 색 변환 하위시스템                                | RGB/특수색→CMYK(§6.30)                      | Ghostscript ICC 래스터 + `cmyk.cpp` 프로파일 경로 해석          |

**의도적으로 다르거나 생략한 것:**

- 상용은 "글자 외곽선(useTextOutlines)"과 "글자 클립"을 설정으로 고른다. 이 구현은 **글자 클립이 기본**이며(`WriteTextClip`), 흰 배경 단독 텍스트는 `/ca` 베이크로 처리한다.
- 임베디드 타일 매니저는 `TileManager`로 구현·배선했지만, 타일 모드 출력은 타일별 클립 래스터(색 모델 보존)로 단순화했다. 일반 경로(모드 0, §6.20)는 한 번의 재작성으로 벡터를 보존한다.
- 단일 `flatten` 경로만 제공하며, 항상 투명도 구조 스크럽·도달성 GC·`libqpdf` PDF 1.3 마무리를 수행한다.

---

## 6. CLI 인터페이스

```
flatten-pdf flatten <input.pdf> [output] [dpi] [quality] [tiling_mode cols rows]
            [--icc <path>] [--spot-policy <convert-to-process|preserve>]
            [--clip-bleed-pt <0..5>]
```

| 인자                                    | 기본값 | 설명                                                                                              |
| --------------------------------------- | ------ | ------------------------------------------------------------------------------------------------- |
| `<input.pdf>`                           | —      | 입력 PDF 경로                                                                                     |
| `[output]`                              | `flat.pdf` | 출력 PDF 경로                                                                                 |
| `[dpi]`                                 | `150`  | 래스터 해상도                                                                                     |
| `[quality]`                             | `100`  | 투명도 품질(0~100); 100은 복잡 영역 비활성(최대 벡터 보존)                                       |
| `[tiling_mode cols rows]`              | `0`    | 임베디드 타일 모드(0 없음, 1 균일 격자, 2 적응형)                                                 |
| `--icc <path>`                          | 내장 ISO Coated v2 | CMYK 래스터 ICC 프로파일 오버라이드(최우선)                                           |
| `--spot-policy <...>`                   | `convert-to-process` | `convert-to-process`: 별색을 공정 CMYK로 변환 / `preserve`: Separation·DeviceN 유지          |
| `--clip-bleed-pt <0..5>`                | `0.5`  | 부분 래스터 dirty polygon 외곽 블리드(포인트)                                                     |

`flatten`만 존재하는 단일 서브커맨드다. 알 수 없는 서브커맨드·옵션은 stderr에 오류를 출력하고 exit code `2`로 종료한다. 평탄화는 **항상 PDF/X-1a 모드**이며, 투명도 구조 제거(`ScrubTransparencyStructures`)·도달성 GC·`libqpdf` PDF 1.3 마무리가 항상 수행된다.

---

## 7. TS 래퍼와 pdf-gen 연동

**랩퍼가 두 곳에 있다 — 용도가 다르다.**

1. `src/index.ts`(이 패키지) — `@publix/pdf-flatten`의 `flattenPdf(input,output,{dpi,quality,binaryPath})` + `resolveFlattenPdfBin()`. 이진 위치만 해석하고 `execFile('flatten … dpi quality')`를 호출하는 **최소 참조 래퍼**. `PDF_FLATTEN_BIN` 환경변수 우선, 기본은 `../build/flatten-pdf`. `quality`는 0~100(기본 100)으로 검증한다. 프로덕션 경로는 이 래퍼가 아니라 아래 2번이다.

2. `packages/pdf-renderer/src/document-pdf/flatten-pdf.ts` — `@publix/pdf-renderer`의 **프로덕션 `flattenPdf`**. 입력 존재·경로 상이(심링크/하드링크 포함)·stderr 표출·출력 검증·`quality`(0~100, 기본 100) 검증/전달을 추가로 수행하고 `@publix/core` 로거를 쓴다. `FlattenPdfOptions`의 `iccProfile`(임시 `.icc`로 `--icc` 전달 후 정리)·`timeoutMs`·`spotColorPolicy`·`clipBleedPt`를 CLI에 전달한다. CLI가 항상 PDF/X-1a 모드로 평탄화·투명도 구조 제거를 수행하므로 별도 플래그는 없다.

**배선(완료).** `apps/cts/pdf-gen`과 `apps/dtp/pdf-gen`은 PDF/X-1a:2001 모드에서 `@publix/pdf-renderer`의 `renderPdf`가 호출하는 `flattenPdf`(위 2번)를 통해 평탄화한다. 완성 단계는 `render → flatten → stampPdfx1a → validatePdfx1a` 순이고, `flatten`이 투명도 구조를 제거하고 PDF 1.3으로 마무리한 뒤 X-1a 스탬프가 `%PDF-1.3`·Info·OutputIntent·트레일러 `/ID`를 쓴다. 카탈로그·XMP·OutputIntent 스탬핑은 이 모듈 범위 밖이며 `pdfx1a/stamp-pdfx1a.ts`가 담당한다.

---

## 8. 테스트·검증

`bash test/run-tests.sh`가 빌드 후 5개 그룹으로 검사한다.

| 그룹 | 검사 내용 |
| ---- | --------- |
| A | CLI 계약·오류 처리: 알 수 없는 서브커맨드/옵션 exit 2, 존재하지 않는 `--icc` 거부, 암호화 PDF 거부 |
| B | C++ 단위 테스트 11종(`pdf_dom_test`, `dict_tools_test`, `grid_heuristic_test`, `tile_manager_test`, `icc_test`, `contour_generator_test`, `offset_computer_test`, `thick_stroker_test`, `arc_generator_test`, `dash_stroker_test`, `path_stroker_runner_test`) |
| C | 26개 픽스처 + 타일링/저품질/`--icc` E2E: `qpdf --check`, PDF 1.4 투명도 금지 키 0건, `rg`/`RG`·`/DeviceRGB` 0건, `%PDF-1.3` 헤더, 대표 픽스처 Ghostscript `pamcmyk32` 시각 대조 |
| D | 인라인 감사 회귀(스트림 재작성, TJ/문자열/ExtGState/중첩 Form/트레일러/CMYK 래스터 등) + `--clip-bleed-pt` 계약 |
| E | Python PDF/X-1a 종합 회귀: `test/pdfx1a_regression.py`(13 시나리오), `test/audit_fixes_regression.py`(14 검증) |

---

## 9. 한계·미해결

- **상용 SDK 실행 대조(R1·R5)** 는 미수행 — SDK가 `No License`(0x1009)라 공개 API 평탄화 실행이 차단된다. 라이선스 불요 내부 함수 프로브는 초기 역분석 단계에서 수행했고, 현재 회귀 스위트는 `qpdf` + Ghostscript CMYK 대조로 검증한다.
- **셀 값 코드(1/25/100)의 내부 의미**는 정적 분석으로 확정했고(§6.3·§6.35), 품질 100에서 임계값 0xFFFF로 복잡 영역이 꺼진다.
- **텍스트 CTM**: `InterpretContent`는 텍스트 위치(`tx`,`ty`)에 CTM을 적용하지 않는다. 회전/축척된 텍스트가 비흰 배경 위에 있으면 글리프 클립 위치가 어긋날 수 있다(단순 `Td`만 정확). 픽스처에는 회전 텍스트가 없다.
- **이미지 + 투명도**: 이미지(`Do`)나 경로 채움이 있는 투명 지면은 여전히 면(또는 영역) 단위 래스터로 보낼 수 있다(§4.6). 벡터 보존은 투명 벡터 콘텐츠와 텍스트에 한정된다.
- **중첩 투명도 그룹·SMask의 전체 조합(R4 행렬)** 은 픽스처 일부로만 검증했다 — 수십~수백 조합의 곱집합 전수 검증은 미완.
- **임베디드 타일 모드**는 타일별 클립 래스터로 구현해 시각·색 모델은 보존하지만, 타일 내부 벡터 재출력은 일반 모드(0)가 담당한다.
- PDFium·`lcms2`·레거시 서브커맨드(`render`/`detect`/`regions`/`composite`/`tiles`/`rewrite`)와 관련 진단 코드는 제거됐다.

**실측(F0):** pdf-lib가 만든 50% 투명 사각형 + 텍스트 면은 초기 구현에서 ~18KB 면 단위 래스터 이미지로 나왔다. 인라인 ExtGState 파싱과 CMYK 벡터 보존 뒤에는 작은 벡터 텍스트/경로 출력으로 나온다(텍스트는 글리프 클립 `Tj`로 유지).

## 10. 관련 문서

| 문서                          | 내용                                              |
| ----------------------------- | ------------------------------------------------- |
| `docs/REVERSE_ENGINEERING.md` | SDK 역분석 상세(단일 소스) — §1~§7                |
| `docs/FLATTENING_RESEARCH.md` | 연구·공수·로드맵                                  |
| `DESIGN.md`                   | 초기 설계·결정·마일스톤(아카이브)                 |
