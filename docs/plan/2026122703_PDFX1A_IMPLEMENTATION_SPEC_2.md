# `@publix/pdf-flatten` 후속 작업계획서 (v3.0 — 근사 제거 및 상용 RIP급 아키텍처 완결)

> **선행 기준선 (Baseline):** v2.0(`WU-01`\~`WU-13`) 구현 완료 상태 (로컬 미커밋 포함) **작업 목표 (불변):** `apps/cts/pdf-gen`(및 `dtp/pdf-gen`) 전용 PDF/X-1a:2001 투명도 평탄화 엔진에서 **모든 근사 구현과 구조적 한계를 근본적으로 제거**하여 상용 솔루션(callas pdfToolbox / Adobe Acrobat Flattener) 동등 수준의 품질을 달성한다. **해소 대상 5대 구조적 한계:**
>
> 1. `WriteTextClip` 원점 1점(`tx, ty`) 백드롭 샘플링 근사 → **글리프 클립 내 다중 원자 영역 개별 채움 (`FU-01`)**
> 2. 평면 맵의 `f*`(even-odd)·`W`/`W*` 클립·`FunctionType 3`·`Indexed` 미지원 및 고아 객체 잔존 → **네이티브 벡터 지원 + Reachability GC (`FU-02`\~`FU-04`)**
> 3. 문자열 스캔 기반 PDF 파서·직렬화기(`/XRef`·`/ObjStm`·다단계 간접 참조 취약) → **`libqpdf` 정식 PDF DOM 전환 (`FU-05`\~`FU-06`)**
> 4. PDFium RGB-only 왕복 래스터화(더티 영역 내 K100 → 4도 리치블랙 변질, 별색 판 증발) → **네이티브 CMYK(`pamcmyk32`) & N-채널 별색(`tiffsep` → `/DeviceN` Image) 래스터 백엔드 교체 (`FU-07`\~`FU-08`)**
> 5. 부분 래스터의 AABB 사각 크롭 근사 → **원자 영역 클립(`W n`) 정밀 마스킹 (`FU-09`)**

---

## 0. 후속 작업 의존성 그래프 (DAG) 및 단계별 로드맵

```text
Phase A — 현행 C++ 엔진 내 근사 0 완결 (아키텍처 교체 없이 즉시 착수 가능)
  [FU-01] WriteTextClip 다중 배경 원자 영역(Multi-Region) 교차 채움
  [FU-02] 평면 맵 Even-Odd(f*/B*/b*) 및 ClipLayer(W/W*) 네이티브 벡터 합성
  [FU-03] ParseSeparation FunctionType 3 (Stitching) 및 Indexed 색공간 지원
  [FU-04] 도달 가능성 기반 고아 객체 GC (Reachability GC)

Phase B — 정식 PDF 객체 모델(DOM) 전환 (문자열 파서 한계 영구 제거)
  [FU-05] libqpdf 기반 PdfDom 어댑터 계층 구축 (src/pdf_dom.{hpp,cpp})
  [FU-06] RewriteConstantFill·ScrubTransparencyStructures의 PdfDom 전면 전환 (의존: FU-04, FU-05)

Phase C — 네이티브 CMYK + 별색 N-채널 래스터 백엔드 (PDFium RGB 왕복 완전 제거)
  [FU-07] 네이티브 CMYK 래스터 백엔드 (Ghostscript pamcmyk32 — K100 순수 블랙 보존) (의존: FU-05)
  [FU-08] N-채널 별색 분판 래스터 백엔드 (Ghostscript tiffsep → /DeviceN Image XObject) (의존: FU-07)
  [FU-09] 원자 영역 클립(W n) 기반 정밀 부분 래스터 마스킹 (의존: FU-02, FU-07, FU-08)

Phase D — 의존성 정리 및 상용 RIP 출하 검증 게이트
  [FU-10] 프로덕션 flatten 경로 PDFium 의존 격리 + RAII/대용량 메모리 가드 (의존: FU-06~FU-09)
  [FU-11] 0-Approximation 상용급 6대 검증 게이트 (K100 순수도, 별색 분판, XRef/ObjStm, veraPDF) (의존: FU-01~FU-10)
```

---

## 1. Phase A — 현행 C++ 엔진 내 근사 0 완결 (`FU-01` \~ `FU-04`)

---

### FU-01. `WriteTextClip` 다중 배경 원자 영역(Multi-Region) 교차 채움

* **제거 대상 근사:** v2.0 `pdf_rewriter.cpp`의 `PointInRegion(r, Pt{tr.tx, tr.ty})` 1점 샘플링. 한 줄 텍스트가 서로 다른 배경색(예: 흰 바탕 + 컬러 박스)에 걸치면 시작점 색 하나로 문장 전체가 잘못 합성됨.
* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (`WriteTextClip` 및 `RewriteConstantFill`의 텍스트 클립 루프)
* **근본 설계:**
  1. `tr.tm`으로 로컬 텍스트 박스 `(dx0, -asc) ~ (dx1, +asc)`의 4꼭짓점을 페이지 좌표로 변환해 텍스트 AABB `Rect tr_box`를 계산한다.
  2. 글리프 클립 그룹을 1회 연다: `q BT /Font size Tf 7 Tr a b c d e f Tm <glyphs> Tj/TJ ET`.
  3. **흰 배경(어떤 `Region`에도 속하지 않는 여백) 기본 채움:** 먼저 `tr_box` 전체를 `(1 - tr.alpha) * White + tr.alpha * tr.color`로 채운다.
  4. **교차하는 모든 `Region` 개별 채움:** `regions` 중 AABB가 `tr_box`와 교차하는 모든 `Region r`에 대해:
     * `r.color`를 백드롭으로 사용하여 텍스트 색 `tr.color`를 `tr.alpha`, `tr.blend`, `tr.overprint`/`tr.overprint_mode`로 정확히 합성한 `comp_color`를 계산한다(감산 CMYK/DeviceN 보수 변환 포함 — `WU-06`의 공용 `CompositeColor` 헬퍼 재사용).
     * `comp_color`를 설정하고 `r.subpaths`(외곽 + 홀)를 그대로 경로로 출력한 뒤 `f`로 채운다.
  5. `Q`로 클립 그룹을 닫는다.
  6. **수학적 정확성:** 글리프 클립(`7 Tr`)과 각 `Region` 폴리곤의 교집합이 RIP에서 픽셀 단위로 정확히 클리핑되므로, 텍스트가 2개든 10개든 서로 다른 배경색 경계 위를 지나가도 **근사 0**으로 정확한 벡터 텍스트 클립이 출력된다.

```cpp
// packages/pdf-flatten/src/pdf_rewriter.cpp — WriteTextClipMultiRegion 구현 예시
std::string WriteTextClipMultiRegion(
    const InterpResult::TextRun& tr,
    const std::vector<Region>& regions,
    const std::function<std::vector<double>(const std::vector<double>&,
                                            const InterpResult::TextRun&)>& composite_fn) {
  const double asc = tr.font_size;
  double dx0 = 0.0, dx1 = tr.font_size;
  EstimateTextRunXSpan(tr, &dx0, &dx1);

  // Transform 4 corners of local text box by tr.tm to compute page AABB.
  auto xform = [&](double lx, double ly) -> Pt {
    return {tr.tm[0] * lx + tr.tm[2] * ly + tr.tm[4],
            tr.tm[1] * lx + tr.tm[3] * ly + tr.tm[5]};
  };
  const Pt c[4] = {xform(dx0, -asc), xform(dx1, -asc),
                   xform(dx1, asc),  xform(dx0, asc)};
  double x0 = c[0].x, x1 = c[0].x, y0 = c[0].y, y1 = c[0].y;
  for (int i = 1; i < 4; ++i) {
    x0 = std::min(x0, c[i].x); x1 = std::max(x1, c[i].x);
    y0 = std::min(y0, c[i].y); y1 = std::max(y1, c[i].y);
  }

  std::string out = "q BT /" + tr.font_name + " " + Fmt(tr.font_size) +
                    " Tf 7 Tr " + Fmt(tr.tm[0]) + " " + Fmt(tr.tm[1]) + " " +
                    Fmt(tr.tm[2]) + " " + Fmt(tr.tm[3]) + " " +
                    Fmt(tr.tm[4]) + " " + Fmt(tr.tm[5]) + " Tm ";
  if (!tr.raw_show.empty()) {
    out += tr.raw_show + " TJ";
  } else if (tr.hex_glyphs) {
    out += GlyphHexString(tr.glyphs) + " Tj";
  } else {
    out += GlyphString(tr.glyphs) + " Tj";
  }
  out += " ET\n";

  // 1) Base fill over white backdrop for parts of the text outside any Region.
  const std::vector<double> white_bg = WhiteForSpace(tr.space);
  out += EmitColor(tr.space, composite_fn(white_bg, tr), tr.spot_name) + "\n";
  out += Fmt(x0) + " " + Fmt(y0) + " " + Fmt(x1 - x0) + " " + Fmt(y1 - y0) +
         " re f\n";

  // 2) Exact fill for every atomic Region whose AABB overlaps the text box.
  for (const Region& r : regions) {
    if (r.space != tr.space) continue;
    Rect rb = ComputeSubpathsBounds(r.subpaths);
    if (rb.right < x0 || rb.left > x1 || rb.top < y0 || rb.bottom > y1) {
      continue;
    }
    const std::vector<double> comp = composite_fn(r.color, tr);
    out += EmitColor(tr.space, comp, tr.spot_name) + "\n";
    out += EmitSubpaths(r.subpaths) + " f\n";
  }
  out += "Q\n";
  return out;
}
```

* **검증 및 DoD:**
  * 좌반부 흰색 + 우반부 C=100% 배경 경계를 가로지르는 50% 반투명 K100 한글 텍스트 픽스처에서, 좌측 글자는 K50, 우측 글자는 `(C100, K50)`으로 경계선 오차 0px로 합성됨을 Ghostscript `tiff32nc`로 확인.

---

### FU-02. 평면 맵 Even-Odd(`f*`/`B*`/`b*`) 및 `ClipLayer`(`W`/`W*`) 네이티브 벡터 지원

* **제거 대상 근사:** `pdf_rewriter.cpp`에서 `f*`/`B*`/`b*` 및 `W`/`W*`가 무조건 `r.vectorizable = false`를 설정해 래스터 폴백되는 문제.
* **대상 파일:** `packages/pdf-flatten/src/flatten_core.hpp`, `packages/pdf-flatten/src/flatten_core.cpp`, `packages/pdf-flatten/src/pdf_rewriter.cpp`
* **수정 명세:**
  1. `flatten_core.hpp`: `PaintObj`에 `bool even_odd = false;` 추가. `ClipLayer`에 평탄화된 폴리곤 `std::vector<std::vector<Pt>> subpaths_poly;` 추가(베지어 곡선은 `FlattenCurveSdk`로 평탄화).
  2. `flatten_core.cpp`:
     * `PointInPolyEvenOdd(const Pt& p, const std::vector<std::vector<Pt>>& subpaths)`: 수평 레이캐스팅 교차 횟수 홀짝(`crossings & 1`) 판정 구현.
     * `PointInPaintObj(const Pt& p, const PaintObj& o)`:
       1. `o.even_odd ? PointInPolyEvenOdd(p, o.subpaths) : PointInPoly(p, o.subpaths)`가 거짓이면 `false`.
       2. `o.clips`의 모든 `ClipLayer`에 대해 `layer.even_odd ? PointInPolyEvenOdd(p, layer.subpaths_poly) : PointInPoly(p, layer.subpaths_poly)`가 모두 참이어야 `true`.
     * `BuildArrangement(objects, ...)`: `PaintObj`의 `o.subpaths`뿐 아니라 `o.clips`의 모든 `layer.subpaths_poly` 선분도 평면 배열(arrangement)에 포함시켜 클립 경계에서 정확히 면을 분할한다!
  3. `pdf_rewriter.cpp`:
     * `f*`/`B*`/`b*`: `r.vectorizable = false` 제거하고 `emit(/*even_odd=*/true)` 호출(`B*`/`b*`는 `emit_stroke` 병행).
     * `W`/`W*`: `r.vectorizable = false` 제거하고 `g.pending_clip_poly = g.subpaths`를 함께 저장해 `apply_pending_clip()`에서 `ClipLayer`에 기록.
* **검증 및 DoD:**
  * 별(5-point star) `f*` 투명 도형 및 원형 클립(`W n`) 안의 반투명 사각형이 \*\*이미지 0건(100% 벡터)\*\*으로 평탄화되고, Ghostscript `tiff32nc` 픽셀 비교 Δ ≤ 2/255 통과.

---

### FU-03. `ParseSeparation` `FunctionType 3` (Stitching) 및 `Indexed` 색공간 지원

* **제거 대상 근사:** Illustrator/InDesign이 빈번히 생성하는 `/FunctionType 3` 틴트 변환 및 `[/Indexed base hival lookup]` 색공간을 해석하지 못해 래스터 폴백되거나 색이 누락되는 문제.
* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (또는 신규 `src/pdf_function.{hpp,cpp}`로 분리 권장)
* **수정 명세:**
  1. 독립 모듈 `src/pdf_function.{hpp,cpp}` 신설:

     ```cpp
     struct PdfFunction {
       int type = -1;  // 0 (Sampled), 2 (Exponential), 3 (Stitching), 4 (PostScript)
       std::vector<double> domain;
       std::vector<double> range;
       // Type 0: size, bps, encode, decode, samples
       // Type 2: c0, c1, n
       // Type 3: sub_functions, bounds, encode
       // Type 4: ps_tokens
       bool Eval(const std::vector<double>& in, std::vector<double>* out) const;
     };
     ```
  2. `Type 3 (Stitching)` 평가기 (ISO 32000-1 §7.10.4):
     * 입력 $x$를 `Domain[0]..Domain[1]`로 클램프 → `Bounds` 배열에서 속하는 구간 $i$ 탐색 → `Encode[2i]..Encode[2i+1]`로 선형 매핑 → `sub_functions[i].Eval(...)` 재귀 호출(최대 재귀 깊이 8 가드).
  3. `Indexed` 색공간 (ISO 32000-1 §8.6.6.3):
     * `[/Indexed base hival lookup]` 파싱: `base`가 `DeviceCMYK` / `DeviceGray` / `Separation` / `DeviceN`인 경우(PDF/X-1a 허용) `lookup` 스트림 또는 hex/literal 문자열에서 인덱스 `i` (`0..hival`)에 해당하는 `base` 색 성분을 조회해 `PaintObj`의 실제 `base` 색공간 값으로 해석한다.
     * `base`가 `DeviceRGB`이고 `--scrub-transparency`이면 안전하게 CMYK 래스터/ICC 변환 경로로 라우팅.
* **검증 및 DoD:**
  * `FunctionType 3` 틴트 변환을 가진 `/Separation` 별색과 `/Indexed [/DeviceCMYK 255 <...>]` 벡터 도형이 정확한 CMYK/별색 값으로 평탄화되는 단위 테스트 추가.

---

### FU-04. 도달 가능성 기반 고아 객체 GC (Reachability Garbage Collector)

* **제거 대상 한계:** `ScrubTransparencyStructures`가 `/SMask`, `/Group`, ExtGState 키를 제거한 뒤, 더 이상 어느 페이지에서도 참조되지 않는 고아 SMask Image 스트림·Form XObject·ExtGState 객체가 출력 PDF에 그대로 남아 파일 크기를 부풀리고 외부 preflight에서 미참조 객체 경고를 유발할 수 있음.
* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (이후 `FU-06`에서 `QPDFWriter::setPreserveUnreferencedObjects(false)`와 통합)
* **수정 명세:**
  1. `CollectReachableOids(objs, catalog_oid, info_oid)`:
     * 큐에 `catalog_oid`와(있으면) `info_oid`를 넣고 BFS 수행.
     * 각 객체의 `dict`(토큰 스캐너 `SkipPdfValue`로 모든 간접 참조 `N G R` 추출 — 문자열/주석 내부 오탐 방지)에서 발견된 모든 `oid`를 방문 집합에 추가.
  2. `scrub_transparency == true`일 때 직렬화 직전 `objs`에서 `reachable`에 없는 객체를 제거하고, 번호가 비어 있는 슬롯은 기존 `SerializePdf`의 free-entry 로직으로 처리(또는 `FU-05`/`FU-06`의 `QPDFWriter`로 자동 리넘버링).
* **검증 및 DoD:**
  * 투명 PNG(`/SMask 15 0 R`) 평탄화 후 출력 PDF에 15번 SMask 스트림 객체가 0건(완전 제거)이고 `qpdf --check` 무오류 통과.

---

## 2. Phase B — 정식 PDF 객체 모델(DOM) 전환 (`FU-05` \~ `FU-06`)

---

### FU-05. `libqpdf` 기반 `PdfDom` 어댑터 계층 구축

* **제거 대상 한계:** 문자열 스캔 기반 `ParsePdf`·`ParseXrefSection`·`ReadObjectBody`·`SerializePdf`의 구조적 취약성(`/XRef` 스트림, `/ObjStm` 압축 객체, 다단계 간접 참조, 비정형 필터 파이프라인).
* **대상 파일:**
  * `packages/pdf-flatten/CMakeLists.txt`
  * 신규 `packages/pdf-flatten/src/pdf_dom.hpp`
  * 신규 `packages/pdf-flatten/src/pdf_dom.cpp`
  * 신규 `packages/pdf-flatten/test/pdf_dom_test.cpp`
* **의존성 설정 (`CMakeLists.txt`):**

  ```cmake
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(QPDF REQUIRED IMPORTED_TARGET libqpdf>=11.0)
  target_link_libraries(flatten-pdf PRIVATE PkgConfig::QPDF z lcms2)
  ```

  *(운영 서버에 `libqpdf-dev`가 없으면 `scripts/setup-qpdf.sh`로 `vendor/`에 정적/공유 빌드 배치 가능; 라이선스: Apache-2.0, 상용 제품 무제약)*
* **`PdfDom` 인터페이스 계약 (`src/pdf_dom.hpp`):**

  ```cpp
  namespace pdf_flatten {
  class PdfDom {
   public:
    bool LoadFromMemory(const std::vector<uint8_t>& bytes, std::string* err);
    bool IsEncrypted() const;
    int PageCount() const;
    QPDFObjectHandle PageAt(int index);
    QPDFObjectHandle GetRoot();
    QPDFObjectHandle GetTrailer();
  
    // Inherited /Resources & /MediaBox resolution via QPDFPageObjectHelper.
    QPDFObjectHandle ResolvePageResources(int page_index);
    bool ResolvePageMediaBox(int page_index, Rect* out);
  
    // Decoded content stream(s) concatenation & single-stream replacement.
    std::string ReadPageContent(int page_index);
    void ReplacePageContent(int page_index, const std::string& content_ops,
                            bool compress = true);
  
    // Add new Flate-compressed Image XObject (CMYK or DeviceN) to page /Resources.
    std::string AddImageXObject(int page_index, QPDFObjectHandle img_stream,
                                const std::string& name_prefix = "ImFlat");
  
    // Strip PDF 1.4 transparency keys across all reachable objects via DOM.
    void ScrubTransparencyStructures();
  
    // Serialize classic xref (no object streams), unreferenced objects pruned.
    bool WriteToMemory(std::vector<uint8_t>* out,
                       const std::string& pdf_version = "1.4",
                       std::string* err);
   private:
    std::unique_ptr<QPDF> qpdf_;
  };
  }  // namespace pdf_flatten
  ```
* **핵심 `QPDFWriter` 설정 (`WriteToMemory`):**

  ```cpp
  QPDFWriter w(*qpdf_);
  w.setOutputMemory();
  w.setObjectStreamMode(qpdf_o_disable);           // 클래식 xref 강제 (PDF/X-1a 필수)
  w.setStreamDataMode(qpdf_s_preserve);            // 기존 압축 스트림 무손실 유지
  w.setPreserveUnreferencedObjects(false);         // 고아 객체 자동 GC (FU-04 통합)
  w.setForcePDFVersion(pdf_version);               // X-1a: "1.3", 기본: "1.4"
  w.write();
  ```
* **검증 및 DoD:**
  * `pdf_dom_test`: PDF 1.5 `/XRef` + `/ObjStm` 압축 PDF, 증분 업데이트(`/Prev`) PDF, 다단계 간접 `/Resources`/`/ColorSpace`/`/Length` PDF를 로드 → `WriteToMemory("1.3")` → `qpdf --check` 통과 및 고아 객체 0건 확인.

---

### FU-06. `RewriteConstantFill`의 `PdfDom` 전면 전환

* **선행 조건:** `FU-04`, `FU-05`
* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp`, `packages/pdf-flatten/src/dict_tools.{hpp,cpp}`
* **수정 명세:**
  1. `RewriteConstantFill`의 문서 로드(`ParsePdf`)·페이지 순회(`/Pages`)·리소스 파싱(`/ExtGState`, `/ColorSpace`, `/Shading`, `/XObject`, `/Pattern`)·스트림 디코드/인코드·투명도 스크럽(`ScrubTransparencyStructures`)·직렬화(`SerializePdf`)를 모두 `PdfDom` + `QPDFObjectHandle` API로 교체한다.
  2. `QPDFObjectHandle::getKey(...)`는 간접 참조(`N 0 R`)를 자동 역참조하므로, 문자열 `FindTopLevelDictValue`/`ParseRefToken`/`StripDictEntry`의 다단계 간접 참조 누락이 구조적으로 사라진다.
  3. `ScrubTransparencyStructures()` 내부에서:
     * `QPDF::getAllObjects()` 대신 `catalog` 기준 도달 가능 객체 순회(또는 전체 객체 스크럽 + `setPreserveUnreferencedObjects(false)`).
     * ExtGState(직접/인라인 포함): `removeKey("/ca")`, `removeKey("/CA")`, `removeKey("/BM")`, `removeKey("/SMask")`, `removeKey("/HTP")`, `removeKey("/AIS")`.
     * Page / Form / Image / Pattern: `removeKey("/Group")`.
     * Image: `removeKey("/SMask")`, `removeKey("/Matte")`, `removeKey("/SMaskInData")`.
  4. `dict_tools.{hpp,cpp}`는 기존 `dict_tools_test` 하위 호환 또는 deprecated 정리 후 제거 여부 결정.
* **검증 및 DoD:**
  * 기존 `run-tests.sh` 전체(24+ 항목) 100% 통과.
  * 외부 Illustrator/InDesign에서 생성된 PDF 1.5+ (`/XRef` + `/ObjStm`) 입력 파일이 에러 없이 평탄화되어 클래식 xref PDF 1.3으로 출력됨을 확인.

---

## 3. Phase C — 네이티브 CMYK + 별색 N-채널 래스터 백엔드 (`FU-07` \~ `FU-09`)

---

### FU-07. 네이티브 CMYK 래스터 백엔드 (Ghostscript `pamcmyk32` — PDFium RGB 왕복 완전 제거)

* **선행 조건:** `FU-05`
* **제거 대상 근사:** PDFium이 페이지를 `BGRA8` sRGB로 렌더한 뒤 lcms2로 CMYK 역변환하던 구조. 이로 인해 더티 영역 내부의 \*\*K100 텍스트(`0 0 0 1 k`)가 4도 리치 블랙(C+M+Y+K)\*\*으로 깨지고, CMYK 원색이 RGB 색역 클리핑을 겪던 치명적 인쇄 품질 결함을 근본 제거한다.
* **대상 파일:**
  * 신규 `packages/pdf-flatten/src/native_cmyk_raster.hpp`
  * 신규 `packages/pdf-flatten/src/native_cmyk_raster.cpp`
  * `packages/pdf-flatten/src/pdf_rewriter.cpp` (`RasterizeCmyk` 호출부 교체)
  * `packages/pdf-flatten/CMakeLists.txt`
* **기술 선택 근거:**
  * `apps/cts/pdf-gen`과 `packages/imaging`의 프로덕션 환경에 이미 **Ghostscript 10.08.1**이 필수 런타임으로 설치·검증되어 있음(신규 무거운 네이티브 빌드 의존 없음).
  * Ghostscript `pamcmyk32` 디바이스는 **네이티브 DeviceCMYK 파이프라인**으로 PDF 투명도(ISO 32000-1 §11.3.5 감산 블렌딩, Isolation/Knockout Group, Soft Mask, Overprint `/op`/`/OP`/`/OPM`)를 직접 합성해 **비압축 8bit CMYK PAM(P7) 픽셀 버퍼**를 출력한다.
  * **핵심 이점:**
    * `0 0 0 1 k` 텍스트/벡터는 **RGB를 전혀 거치지 않고 `(C=0, M=0, Y=0, K=255)` 순수 K100**으로 유지!
    * 중첩 Form XObject 이중 알파 버그(PDFium 고유 결함) 자체가 원천 소멸(`collect_nested_form_patches` 우회 코드 불필요!).
    * Overprint 시뮬레이션(`-dSimulateOverprint=true`)을 네이티브 지원!
* **구현 명세 (`src/native_cmyk_raster.cpp`):**
  1. 단일 페이지(또는 `bbox`로 `/CropBox`가 설정된 임시 단일 페이지 PDF)를 RAII 임시 파일(`/tmp/pdf-flatten-gs-XXXXXX.pdf`)에 기록한다.
  2. `posix_spawn` / `fork+execvp`로 셸 없이 직접 `gs` 실행 (커맨드 인젝션 원천 차단):

     ```cpp
     // Ghostscript 네이티브 CMYK 렌더 인자 (RGB 왕복 0%)
     std::vector<std::string> args = {
         gs_bin,                         // env GS_BIN 또는 "gs"
         "-dSAFER", "-dNOPAUSE", "-dBATCH", "-dQUIET",
         "-sDEVICE=pamcmyk32",
         "-r" + FmtDpi(dpi),
         "-dUseCropBox",
         "-dFirstPage=" + std::to_string(page_index + 1),
         "-dLastPage=" + std::to_string(page_index + 1),
         "-dSimulateOverprint=true",
         "-dOverrideICC=false",          // 내장 ICC 프로파일 존중
         "-sDefaultCMYKProfile=" + icc_path,
         "-sOutputICCProfile=" + icc_path,
         "-dRenderIntent=1",             // Relative Colorimetric
         "-dBlackPtComp=1",              // Black Point Compensation
         "-dTextAlphaBits=1",            // 텍스트 안티앨리어싱 경계 K100 번짐 방지 (또는 4)
         "-sOutputFile=" + out_pam_path,
         in_pdf_path,
     };
     ```
  3. PAM(P7) 헤더(`WIDTH`, `HEIGHT`, `DEPTH 4`, `MAXVAL 255`, `TUPLTYPE CMYK`, `ENDHDR\n`) 파싱 후 raw CMYK8 바이트를 zlib(`ZlibDeflate`) 압축해 PDF `/ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /FlateDecode` Image XObject로 임베드한다.
  4. `bbox` 부분 렌더 시: 임시 1페이지 PDF의 `/CropBox`를 `[bx0 by0 bx1 by1]`(픽셀 격자 정렬 `floor`/`ceil`)로 설정해 해당 영역만 정확히 렌더한다(메모리 및 속도 대폭 절감).
* **검증 및 DoD:**
  * **K100 순수도 테스트:** `0 0 0 1 k` 한글 텍스트가 반투명 배경 위에 겹쳐 래스터화된 픽셀에서 텍스트 내부 코어 픽셀이 정확히 `C=0, M=0, Y=0, K=255`(4도 리치블랙 0%)인지 픽셀 단위 assertion.
  * **CMYK 패치 정확도:** `(C=100%, M=0%, Y=0%, K=0%)` 불투명 패치가 래스터 영역 안에 있어도 `(255, 0, 0, 0)` Δ=0 유지.

---

### FU-08. N-채널 별색 분판 래스터 백엔드 (Ghostscript `tiffsep` → `/DeviceN` Image XObject)

* **선행 조건:** `FU-07`, `WU-11` (`--spot-policy preserve`)
* **제거 대상 근사:** `--spot-policy preserve` 모드에서 별색(`Separation`/`DeviceN`) 객체가 투명 PNG(`/SMask`)·셰이딩·비분리 블렌드와 겹쳐 래스터 경로로 빠질 때 별색 판이 CMYK 프로세스로 뭉개져 사라지는 문제.
* **대상 파일:**
  * `packages/pdf-flatten/src/native_cmyk_raster.{hpp,cpp}`
  * `packages/pdf-flatten/src/pdf_rewriter.cpp`
* **근본 설계:**
  1. 페이지에 활성 별색이 존재하고 `spot_policy == SpotPolicy::kPreserve`인 경우, `pamcmyk32` 대신 Ghostscript **`-sDEVICE=tiffsep`**(또는 `psdcmyk`)를 실행한다.
  2. `tiffsep` 출력 파일 수집:
     * `out.Cyan.tif`, `out.Magenta.tif`, `out.Yellow.tif`, `out.Black.tif` (4개 프로세스 판, 각 8bit Grayscale)
     * `out.s0.tif`, `out.s1.tif`, ... (또는 `tiffsep`의 각 별색 판 파일 `out(<SpotName>).tif`, 각 8bit Grayscale — `libtiff` 또는 최소 TIFF 스트립 디코더로 8bit 평면 추출).
  3. **N-채널 인터리빙 및 `/DeviceN` Image XObject 생성:**
     * 실제 잉크(비-0 픽셀)가 존재하는 별색 판 $S_1, \dots, S_k$만 선별.
     * $k == 0$이면 일반 `/DeviceCMYK` 4채널 이미지로 임베드.
     * $k \ge 1$이면 $4 + k$ 채널을 픽셀 인터리브(`[C, M, Y, K, S1, ..., Sk, ...]`)하여 Flate 압축 스트림을 만들고, 아래 `/DeviceN` 색공간을 부여한다:

       ```pdf
       /ColorSpace [/DeviceN [/Cyan /Magenta /Yellow /Black /PANTONE#20186#20C] /DeviceCMYK <tint_fn> 0 R]
       /BitsPerComponent 8
       ```
     * `<tint_fn>`은 원본 PDF의 각 별색 `/Separation` 대체 CMYK 값을 감산 합성하는 PostScript Calculator (`/FunctionType 4`) 함수로 자동 생성한다(ISO 15930-1:2001 §6.3.3 완전 준수!).
* **검증 및 DoD:**
  * PANTONE 별색 사각형 위에 50% 반투명 PNG(`/SMask`)가 겹친 페이지를 `--spot-policy preserve --scrub-transparency`로 평탄화 → 출력 PDF에 `/DeviceN` Image XObject 생성, `validatePdfx1a` 위반 0건, 최종 출력 PDF를 다시 `gs -sDEVICE=tiffsep`로 분판 시 별색 판에 PNG 투명도가 반영된 그라데이션이 정확히 살아 있음 확인.

---

### FU-09. 원자 영역 클립(`W n`) 기반 정밀 부분 래스터 마스킹

* **선행 조건:** `FU-02`, `FU-07`, `FU-08`
* **제거 대상 근사:** `WU-09`의 AABB 사각 크롭은 더티 영역 바깥의 인접 벡터와 경계가 사각형으로만 나뉘어, 비정형 투명 영역(원형/대각선 투명 도형) 옆의 벡터 텍스트가 불필요하게 래스터 박스에 포함되거나 경계 심(seam)이 발생할 수 있음.
* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp`
* **수정 명세:**
  1. 더티 클러스터 내부의 투명 객체 외곽(또는 팽창 0.5pt 클립 폴리곤) `dirty_clip_polys`를 평면 배열에서 추출한다.
  2. 부분 래스터 출력 시 단순 직사각형 배치 대신 **정확한 클립 마스크**로 감싼다:

     ```pdf
     q
       <dirty_clip_polys> W n
       <bbox_w> 0 0 <bbox_h> <bx0> <by0> cm
       /ImFlat0 Do
     Q
     ```
  3. 더티 클립 바깥에 있는 벡터/텍스트는 `FU-07`의 네이티브 CMYK와 동일한 `DeviceCMYK` 색공간이므로 경계 색 단차가 0이다.
* **검증 및 DoD:**
  * 대각선 투명 리본 바로 옆(2pt 간격)에 배치된 K100 한글 본문 텍스트가 리본의 AABB 안에는 들어가지만 실제 클립 영역 바깥이므로 **벡터 텍스트로 100% 보존**됨을 `pdftotext` 및 콘텐츠 스트림 검사로 확인.

---

## 4. Phase D — 의존성 정리 및 상용 RIP 출하 검증 게이트 (`FU-10` \~ `FU-11`)

---

### FU-10. 프로덕션 `flatten` 경로 PDFium 의존 격리 및 대용량 메모리/RAII 가드

* **선행 조건:** `FU-06` \~ `FU-09`
* **대상 파일:** `packages/pdf-flatten/src/main.cpp`, `packages/pdf-flatten/src/pdf_rewriter.{hpp,cpp}`, `packages/pdf-flatten/CMakeLists.txt`
* **수정 명세:**
  1. `main.cpp`의 `flatten` 하위명령이 더 이상 `FPDF_InitLibrary()` / `FPDF_LoadMemDocument()`를 호출하지 않도록 분리한다(`FPDF_DOCUMENT`는 구 진단 명령 `render`/`detect`/`composite`에서만 옵션으로 유지하거나 CMake 옵션 `-DPDF_FLATTEN_WITH_PDFIUM=OFF`로 프로덕션 빌드에서 PDFium 의존 자체를 제거할 수 있게 구성).
  2. `native_cmyk_raster.cpp`의 모든 임시 파일(`/tmp/pdf-flatten-gs-*`)을 RAII `ScopedTempDir`로 관리하여 예외·타임아웃·SIGTERM 시에도 잔여 파일 0건 보장.
  3. 대형 신문 지면(타블로이드/대판 300dpi)에서 단일 래스터 버퍼 메모리 상한(예: 512MB 초과 시 자동 타일 분할 `TileManager` + 부분 `CropBox` 순차 렌더) 가드 적용.

---

### FU-11. 0-Approximation 상용급 6대 출하 검증 게이트

* **선행 조건:** `FU-01` \~ `FU-10`
* **대상 파일:** `packages/pdf-flatten/test/run-tests.sh`, `packages/pdf-renderer/src/document-pdf/render-pdf-pdfx1a.integration.test.ts`
* **6대 필수 통과 게이트 (모두 자동화, 0 failures):**

| 게이트 | 테스트 시나리오 | 통과 기준 (Pass Criteria) |
| :---: | :--- | :--- |
| **G-A1** | 다색 배경(흰색+C100+M100) 경계를 가로지르는 반투명 한글 텍스트 (`FU-01`) | `pdftotext` 100% 일치 + 각 배경 구간별 CMYK 픽셀 Δ ≤ 1/255 |
| **G-A2** | `f*` even-odd 별 + `W`/`W*` 원형 클립 반투명 도형 (`FU-02`) | 출력 PDF 내 Image XObject 0건(100% 벡터) + 픽셀 Δ ≤ 2/255 |
| **G-A3** | `FunctionType 3` 별색 + `Indexed` CMYK 색공간 (`FU-03`) | `validatePdfx1a` 통과 + `tiff32nc` Δ ≤ 2/255 |
| **G-B1** | PDF 1.5 `/XRef` + `/ObjStm` + 다단계 간접 리소스 입력 (`FU-05`\~`FU-06`, `FU-04`) | `%PDF-1.3` 클래식 xref 출력 + `qpdf --check` 0 errors + 고아 SMask/Group 객체 0건 |
| **G-C1** | 더티 투명 영역 내부 K100 한글 텍스트 + CMYK 원색 패치 (`FU-07`, `FU-09`) | **텍스트 코어 픽셀 `C=0, M=0, Y=0, K=255` (4도 리치블랙 0%)**, 원색 패치 Δ=0 |
| **G-C2** | 별색(PANTONE) + 투명 PNG(`/SMask`) 겹침 `--spot-policy preserve` (`FU-08`) | `/DeviceN` Image XObject 출력 + `gs -sDEVICE=tiffsep` 별색 판 분리 일치 + `validatePdfx1a` & veraPDF 0 violations |

---

## 5. 그린필드 구현 에이전트 주의사항

1. **v2.0 기준선 보존:** `WU-01`\~`WU-13`에서 구현된 테스트와 인터페이스는 깨뜨리지 않고, Phase A → B → C → D 순서로 각 `FU`마다 `cmake --build` + `run-tests.sh` + `render-pdf-pdfx1a.integration.test.ts`를 통과시킨 뒤 다음 단위로 진행한다.
2. **Ghostscript 실행 보안:** `native_cmyk_raster.cpp`에서 절대 `std::system()`이나 `popen()`을 사용하지 말고 `posix_spawn`/`execvp` 인자 배열로만 실행하며 `-dSAFER`를 항상 첫 번째 인자로 고정한다.
3. **CMYK/별색 불변식:** Phase C 완료 후에는 어떤 투명도 패턴(이미지 SMask, 비분리 블렌드, Isolation/Knockout Group, 클립)이 들어와도 **RGB 색공간을 경유하는 코드 경로가 프로덕션 `flatten` 경로에 단 한 줄도 남아 있지 않아야 한다.**