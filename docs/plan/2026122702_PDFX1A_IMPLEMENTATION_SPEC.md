# `@publix/pdf-flatten` 상용급 PDF/X-1a:2001 고도화 구현 명세서 (v2.0 — HEAD `8518807` 동기화)

> **기준 커밋(Baseline):** `8518807` (`fix(pdfx4): harden PDF/X-4 output quality, unify byte-exact PDF reader, and wire CTS spotColorPolicy`, 2026-12-27) 및 직전 `114af88` (`feat(pdfx1a): support PDF/X-1a:2001 output end to end`) **대상 레포지토리:** `https://github.com/kyiimn/publix` **대상 패키지:** `packages/pdf-flatten` (주), `packages/pdf-renderer` (연동 보강), `apps/cts/pdf-gen` (검증/정책 연동) **목표 규격:** ISO 15930-1:2001 (PDF/X-1a:2001 / PDF 1.3), ISO 32000-1:2008 (§8.4.5, §8.6.7, §11.3.5) **작업 목표(불변):** `apps/cts/pdf-gen`(및 `dtp/pdf-gen`) 실산출물에 대해 상용 솔루션급 PDF/X-1a:2001 투명도 평탄화 품질(색 정확도, K100 한글 텍스트 벡터 보존, 규격 무결성, 향후 별색 `Separation`/`DeviceN` 확장성)을 달성한다.

---

## 0. 최신 커밋(`114af88`, `8518807`) 반영 현황 및 델타 감사

직전 두 커밋에서 PDF/X-1a 엔드투엔드 파이프라인(`stampPdfx1a`, `validatePdfx1a`, `renderPdf` 통합, `flatten-pdf.ts` 옵션 확장, `dict_tools`, `--scrub-transparency`, 불투명 페이지 바이패스, 중첩 Form XObject 처리, `flatten_core` hole 토폴로지, Variable TTF `glyf` 보호, 바이트 정확 `pdf-buffer-reader`, CTS `spotColorPolicy` 배선)이 대거 구현되었다.

**그린필드 에이전트 주의:** 이미 해소된 항목을 중복 수정하지 말고, 아래 표에서 **`NEW` (신규 적발)** 및 **`OPEN` (미해소 잔여)** 항목만 `WU-01`\~`WU-13` 순서대로 구현한다.

### 0.1 해소 완료 항목 (`DONE` — 기준선에 이미 반영됨, 재구현 금지)

| 영역 | 구현 내용 | 확인 위치 (HEAD `8518807`) |
| :--- | :--- | :--- |
| PDF/X-1a 파이프라인 | `render → flattenPdf → stampPdfx1a → validatePdfx1a` 전 구간 배선, `%PDF-1.3`, Info 식별, OutputIntent(`/Info` 없음), `/ID`, 12개 X-1a 규칙 | `packages/pdf-renderer/src/document-pdf/pdfx1a/*`, `render-pdf.ts` |
| 래퍼/CLI 연동 | `flattenPdf`에 `iccProfile`(--icc), `timeoutMs`, `scrubTransparency`(--scrub-transparency) 추가, `$ORIGIN/../vendor/lib` RPATH | `packages/pdf-renderer/src/document-pdf/flatten-pdf.ts`, `packages/pdf-flatten/src/main.cpp`, `CMakeLists.txt` |
| 사전 토크나이저 & 스크럽 | `dict_tools.{hpp,cpp}` (`StripDictEntry`, `SkipPdfValue`), `ScrubTransparencyStructures` (`/ca`, `/CA`, `/BM`, `/SMask`, `/HTP`, `/AIS`, Page/Form `/Group`, Image `/SMask`/`/Matte`) | `packages/pdf-flatten/src/dict_tools.{hpp,cpp}`, `pdf_rewriter.cpp:3506-3761` |
| 인라인/간접 ExtGState | `resolve_dict`, `collect_extgstates`, `StripInlineExtGState`, `StripExtGStateMapDict` | `pdf_rewriter.cpp:3519-3620, 3895-3981` |
| Form XObject & SMask 탐지 | `Do`에서 Form `/BBox × /Matrix × CTM` 계산, `res_xobj_has_transp` 재귀 탐지, PDFium 중첩 Form 이중 알파 임시 `/Group` 우회 | `pdf_rewriter.cpp:2257-2275, 4015-4109` |
| 불투명 페이지 바이패스 | 투명도 없는 페이지의 원본 스트림·별색·오버프린트·텍스트·이미지 보존 (`!page_has_transparency`) | `pdf_rewriter.cpp:4541-4549` |
| `pdf-lib` 텍스트 보존 | `<hex> Tj`, `TJ` 배열 토크나이징 및 `EstimateTextRunXSpan`, `TL`/`TD`/`T*`/`'`/`"`, `tlm_x`/`tlm_y`, `BT..ET` 내 `Q` 텍스트 상태 유지 | `pdf_rewriter.cpp:1105-1260, 2016-2065, 3333-3407` |
| 평면 맵 중첩 홀 토폴로지 | `FaceDecomposition::holes` 및 수평 스캔라인 슬랩 중앙점 `FaceInterior` | `flatten_core.cpp:482-539, 817-830` |
| 아트워크/폰트/별색 정책(상위 계층) | Ghostscript `-sOutputICCProfile`+`-sDefaultCMYKProfile` 복구(Δ≤0.37%), Variable TTF(`fvar`) 서브셋 비활성화, `createPdfBufferDocumentReader`, CTS `spotColorPolicy` DB/DTO/API/UI/worker 연결 | `packages/imaging/src/image/image-to-pdf.ts`, `packages/pdf-renderer/src/document-pdf/{render-pdf,pdf-buffer-reader}.ts`, `apps/cts/pdf-gen/src/press/press.ts` |

### 0.2 신규 적발 결함 (`NEW`) 및 미해소 잔여 결함 (`OPEN`) 총괄표

| 우선순위 | 상태 | 결함 요약 | 정확한 위치 (HEAD `8518807`) | 담당 WU |
| :---: | :---: | :--- | :--- | :---: |
| **P0** | `NEW` | **크롭 래스터 시 페이지 내 텍스트·획·셰이딩 전량 증발**: `has_bounds && !has_path_fill` 조건이 `text_runs`/`has_stroke`/`shadings`를 확인하지 않고 `SetContentStream(first, op)`로 전체 스트림을 덮어씀 | `pdf_rewriter.cpp:4914-4932` | **WU-01** |
| **P0** | `NEW` | **`ScrubTransparencyStructures`와 `pdfx1a/rules.ts` 불일치**: Image `/Group` 및 Pattern `/Group` 미제거 + `res_xobj_has_transp`의 `/Pattern` 리소스 미탐색 | `pdf_rewriter.cpp:3743-3760, 4016-4058` | **WU-02** |
| **P0** | `OPEN` | **`ParseXrefSection` 증분 xref 역전 덮어쓰기** (`(*entries)[oid] = e`) 및 **`/Contents [...]` 배열의 gen `0`을 oid로 파싱** | `pdf_rewriter.cpp:507, 4287-4310` | **WU-03** |
| **P0** | `OPEN` | **간접 `/Resources`에서 `/ColorSpace`·`/Shading` 누락** 및 **상속 `/Resources`·`/MediaBox` 미탐색** | `pdf_rewriter.cpp:2899-2928, 4217-4280, 4319` | **WU-04** |
| **P0** | `OPEN` | **`gs` 미지정 키 초기화(ISO 32000-1 §8.4.5 위반)**, `re`의 `subpaths.clear()`(복합 경로 파괴), `v`의 `subpaths_f` 제어점 오타(`f2, f2, f3`), `RewriteStream`의 `q`/`Q` 스택 부재 | `pdf_rewriter.cpp:1315-1450, 2123-2140, 2483` | **WU-05** |
| **P0** | `OPEN` | **CMYK/DeviceN 감산 블렌드 보수 변환($1-c$) 누락(ISO 32000-1 §11.3.5 위반)**, 비분리 CMYK 블렌드 `cb3[i]` 오적용, `/OP`·`/OPM`(0 vs 1, §8.6.7) 미구분 | `flatten_core.cpp:712-743`, `pdf_rewriter.cpp:3475-3481` | **WU-06** |
| **P0** | `OPEN` | **`cmyk.cpp` 렌더링 의도 불일치**: `INTENT_PERCEPTUAL, 0` 사용 (`packages/imaging`의 `Relative Colorimetric + BPC`와 색 편차 발생) | `cmyk.cpp:139-140` | **WU-07** |
| **P0** | `NEW+OPEN` | **`DeviceGray` (`g`/`G`, `ParseSeparation`) → `Space::kRGB` 오염**: 벡터 경로에서 `rg`를 출력해 **`validatePdfx1a`(`R-X1A-OPERATOR`)가 정상 회색 페이지를 거부** | `flatten_core.hpp`, `pdf_rewriter.cpp:1548-1550, 2094-2098, 3262-3280` | **WU-08** |
| **P1** | `OPEN` | **투명 이미지/Form + 불투명 한글 텍스트 페이지의 전면 래스터화**: K100 본문 텍스트가 4도 CMYK 래스터로 깨짐 (레포 계획 §8.1 R2) | `pdf_rewriter.cpp:4906-4947` | **WU-09** |
| **P1** | `NEW+OPEN` | **`WriteTextClip`의 `Tm` 회전/축척 손실(§8.1 R3), Z-order 역전(모든 텍스트를 최상단으로 이동), 별색 `spot_name` 공백 전달** | `pdf_rewriter.cpp:3408-3431, 4813-4842` | **WU-10** |
| **P1** | `NEW` | **CTS/DTP `spotColorPolicy`가 `pdf-flatten`에 미전달**: `press.ts`가 `spotColorPolicy`를 `pdfx1a`에 넘기지만 `flatten-pdf.ts`/`main.cpp`가 무시하고 `ConvertMixedSpots` 강제 실행 | `flatten-pdf.ts`, `render-pdf.ts`, `main.cpp`, `pdf_rewriter.cpp:4553` | **WU-11** |
| **P2** | `OPEN` | **다중 별색 N-채널 합성 및 `/DeviceN` 벡터 직렬화 + `ParseSeparation` FunctionType 0/4 지원** (향후 별색 확장 기반) | `flatten_core.{hpp,cpp}`, `pdf_rewriter.cpp:1528-1635` | **WU-12** |
| **P1** | `OPEN` | **`pdf-gen` 실산출물 10종 회귀 스위트 + Ghostscript `tiff32nc`/`tiffsep` + veraPDF 게이트** | `packages/pdf-flatten/test/run-tests.sh` | **WU-13** |

---

## 1. 작업 의존성 그래프 (DAG) 및 단계별 실행 순서

```text
Phase 1 — P0 데이터 손실·규격 위반·코어 정합성 긴급 수정 (즉시 착수)
  [WU-01] 크롭 래스터 텍스트/획 증발 긴급 수정 (L4914)
  [WU-02] ScrubTransparencyStructures Image/Pattern /Group + Pattern 투명도 탐지
  [WU-03] ParseXrefSection 역전 수정 (L507) + /Contents 배열 FindRefs 전환 (L4287)
  [WU-04] 간접 /ColorSpace·/Shading 리소스 + 상속 /Resources·/MediaBox 해결
  [WU-05] gs/re/v 인터프리터 버그 + RewriteStream q/Q 스택 추가
  [WU-06] CMYK 감산 블렌드(1-c) + 비분리 cb3 버그 + /OP·/OPM 구분
  [WU-07] cmyk.cpp INTENT_RELATIVE_COLORIMETRIC + BPC 정합화
  [WU-08] Space::kGray 신설 (g/G 및 Separation DeviceGray의 RGB 오염 차단)

Phase 2 — P1 인쇄 품질 고도화 (K100 텍스트 보호 & 정밀 텍스트 클립)
  [WU-09] 더티 바운딩박스 부분 래스터화 (의존: WU-01, WU-04, WU-07, WU-08)
  [WU-10] WriteTextClip Tm 행렬·Z-order·별색 보존 (의존: WU-05, WU-08)

Phase 3 — P1/P2 별색(Spot Color) 정책 연동 및 다중 별색 확장
  [WU-11] --spot-policy (convert-to-process | preserve) CLI·래퍼·renderPdf 전 구간 배선 (의존: WU-02, WU-08)
  [WU-12] N-채널 Colorant(CMYK+spots) 합성, /DeviceN 직렬화, FunctionType 0/4 틴트 변환 (의존: WU-06, WU-11)

Phase 4 — 상용 출하 회귀 게이트
  [WU-13] pdf-gen 10종 회귀 스위트 + GS tiff32nc/tiffsep + veraPDF CI 게이트 (의존: WU-01~WU-12)
```

---

## 2. Phase 1 상세 수정 명세 (`WU-01` \~ `WU-08`)

---

### WU-01. 크롭 래스터 시 텍스트·획·셰이딩 증발 방지 (P0 — `NEW`)

* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (L4906–4947)
* **근본 원인:** `L4914`의 `if (has_bounds && !has_path_fill)` 조건은 페이지에 배경 사각형(`re f`) 없이 투명 이미지/Form(`Do`)과 한글 본문 텍스트(`BT ... Tj ET`) 또는 획(`S`)이 공존할 때 `bp`를 `Do`의 bbox로 설정한다. 직후 `L4932`에서 `SetContentStream(first, op)`로 페이지 콘텐츠 스트림 전체를 크롭된 이미지 1장으로 치환하므로, **`Do` 바깥의 모든 텍스트·획·셰이딩이 영구 삭제**된다.
* **수정 명세:**
  1. `L4914`에서 단독 `Do` 크롭 래스터를 허용하는 조건을 **페이지에 다른 드로잉 요소가 전혀 없는 경우**로 엄격히 제한한다: `!has_path_fill && text_runs.empty() && !has_text_stroke && !has_stroke && shadings.empty()`.
  2. 이 조건이 거짓이면 `bp = nullptr`로 전체 페이지 래스터 폴백한다(Phase 2 `WU-09`에서 더티 영역 부분 래스터로 고도화).
  3. **주의:** `has_shading_image`가 `false`여도 `page_has_transparency && !vectorizable`(예: `f*` 또는 `W` 클립 + 텍스트만 있는 페이지)일 때 `L4906`을 통과해 `RewriteStream`으로 떨어지는 경로가 안전하도록 `L4906` 조건에 `|| !vectorizable`을 추가한다(단, `page_has_transparency`일 때).

```cpp
// packages/pdf-flatten/src/pdf_rewriter.cpp (L4906-4920 패치)
-    if (has_shading_image || has_path_fill) {
+    if (has_shading_image || has_path_fill ||
+        (page_has_transparency && !vectorizable)) {
       // Rasterize the whole page via pdfium, preserving the page's colour
       // model: DeviceCMYK for CMYK/spot pages (and always when
       // `scrub_transparency` is set), DeviceRGB otherwise.
       if (render_doc != nullptr && !content_objs.empty()) {
         const bool page_is_cmyk = page_uses_cmyk();
         double bbox[4];
         const double* bp = nullptr;
-        if (has_bounds && !has_path_fill) {
+        // Only crop to the Do/shading bounds when there are no other page
+        // marks (text, strokes, path fills, or vector shadings) that would be
+        // wiped out by replacing the entire content stream.
+        const bool solo_bounded_xobj =
+            has_bounds && !has_path_fill && text_runs.empty() &&
+            !has_text_stroke && !has_stroke && shadings.empty();
+        if (solo_bounded_xobj) {
           bbox[0] = bx0; bbox[1] = by0; bbox[2] = bx1; bbox[3] = by1;
           bp = bbox;
         }
```

* **검증 및 DoD:**
  * 신규 테스트 픽스처(`image_smask_with_text.pdf`): 배경 사각형 없이 `(20, 20, 80, 80)` 위치의 투명 PNG(`/SMask`) + `(200, 300)` 위치의 K100 텍스트.
  * 평탄화 후 PDFium/Ghostscript 렌더에서 `(200, 300)` 텍스트 픽셀이 그대로 존재해야 하며, 원본 대비 픽셀 차이가 임계치 이내여야 한다.

---

### WU-02. `ScrubTransparencyStructures`와 `pdfx1a/rules.ts` 완전 정합 + `/Pattern` 투명도 탐지 (P0 — `NEW`)

* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (L3743–3761, L4015–4058)
* **근본 원인:**
  1. `packages/pdf-renderer/src/document-pdf/pdfx1a/rules.ts:93-100` (`evaluateX1aTransparency`)는 Image XObject의 `/Group`, Pattern의 `/Group`을 `R-X1A-TRANSPARENCY`로 명시 차단한다. 그러나 `ScrubTransparencyStructures` (`L3753-3759`)는 `is_page || is_form`에만 `/Group`을 제거하고 `is_image`와 Pattern(`/Type /Pattern` 또는 `/PatternType` 보유 객체)의 `/Group`은 남긴다.
  2. `res_xobj_has_transp` (`L4016-4058`)는 `/XObject`만 순회하고 `/Pattern` 리소스의 Tiling Pattern(내부 `/Resources`의 활성 ExtGState, `/Group`, 중첩 XObject)을 검사하지 않는다. 투명 타일링 패턴이 있는 페이지가 불투명 바이패스되면 패턴 내부 투명도가 평탄화되지 않은 채 `/Group`·`/ca`가 스크럽되어 시각 결과가 깨진다.
* **수정 명세:**
  1. `ScrubTransparencyStructures`:
     * `is_pattern` 판별 추가: `DictKeyIsName(o.dict, "/Type", "Pattern") || FindTopLevelDictValue(o.dict, "/PatternType", &pvs, &pve)`.
     * `if (is_page || is_form || is_image || is_pattern)`에서 `/Group` 제거.
     * `is_image`에서 `/SMaskInData`도 함께 제거(JPX 이미지 대비).
  2. `res_xobj_has_transp`:
     * `/XObject` 순회 이후 `/Pattern` 맵도 `resolve_dict(res_dict, "/Pattern")`로 조회해 각 Pattern 객체에 대해 `group_has_iso_or_knockout` + `/Group` 존재 여부 + Pattern 자체 `/Resources`의 활성 ExtGState 및 재귀 `res_xobj_has_transp` 검사를 수행한다.

```cpp
// packages/pdf-flatten/src/pdf_rewriter.cpp (L3743-3760 패치)
     const bool is_extgstate =
         DictKeyIsName(o.dict, "/Type", "ExtGState") ||
         extgstate_oids.count(o.oid) > 0;
     const bool is_page = DictKeyIsName(o.dict, "/Type", "Page");
     const bool is_form = DictKeyIsName(o.dict, "/Subtype", "Form");
     const bool is_image = DictKeyIsName(o.dict, "/Subtype", "Image");
+    size_t pt_vs = 0, pt_ve = 0;
+    const bool is_pattern =
+        DictKeyIsName(o.dict, "/Type", "Pattern") ||
+        FindTopLevelDictValue(o.dict, "/PatternType", &pt_vs, &pt_ve);

     if (is_extgstate) {
       o.dict = ScrubExtGStateDict(std::move(o.dict));
     }
-    if (is_page || is_form) {
+    if (is_page || is_form || is_image || is_pattern) {
       o.dict = StripDictEntry(std::move(o.dict), "/Group");
     }
     if (is_image) {
       o.dict = StripDictEntry(std::move(o.dict), "/SMask");
       o.dict = StripDictEntry(std::move(o.dict), "/Matte");
+      o.dict = StripDictEntry(std::move(o.dict), "/SMaskInData");
     }
```

```cpp
// packages/pdf-flatten/src/pdf_rewriter.cpp (L4056 직후, res_xobj_has_transp 내부 패치)
+    const std::string_view pmap = resolve_dict(res_dict, "/Pattern");
+    if (!pmap.empty()) {
+      std::set<int> pids;
+      CollectMapRefs(pmap, &pids);
+      for (const int pid : pids) {
+        if (!visited->insert(pid).second) continue;
+        Obj* po = by_oid(pid);
+        if (po == nullptr) continue;
+        if (group_has_iso_or_knockout(po->dict)) return true;
+        const std::string_view pres = resolve_resources(po->dict);
+        if (!pres.empty()) {
+          std::map<std::string, int> p_refs;
+          std::map<std::string, ExtGState> p_inls;
+          collect_extgstates(pres, &p_refs, &p_inls);
+          for (const auto& [name, gs_oid] : p_refs) {
+            (void)name;
+            if (Obj* go = by_oid(gs_oid)) {
+              if (ExtGStateIsActive(ReadExtGState(go->dict))) return true;
+            }
+          }
+          for (const auto& [name, gs] : p_inls) {
+            (void)name;
+            if (ExtGStateIsActive(gs)) return true;
+          }
+          if (res_xobj_has_transp(pres, visited)) return true;
+        }
+      }
+    }
     return false;
```

* **검증 및 DoD:**
  * Image `/Group` 및 Tiling Pattern(`/PatternType 1`, 내부 `/ca 0.5` + `/Group`) 포함 픽스처에 `--scrub-transparency` 실행 시 평탄화 수행 + `validatePdfx1a` 위반 0건.

---

### WU-03. `ParseXrefSection` 증분 업데이트 우선순위 역전 수정 및 `/Contents` 배열 파싱 교체 (P0 — `OPEN`)

* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (L502–508, L4282–4311)
* **근본 원인:**
  1. `ParsePdf` (`L674-687`)는 최신 `xref_off`부터 과거 `/Prev` 체인으로 역순 순회하는데, `ParseXrefSection` (`L507`)이 `(*entries)[oid] = e;`로 무조건 덮어써 **과거 세대 객체가 최신 객체를 덮어쓴다**(ISO 32000-1 §7.5.6 위반).
  2. `L4287-4310`은 `/Contents [10 0 R 11 0 R]` 배열에서 숫자 토큰을 전부 수집하여 generation 번호 `0`까지 `content_oids`에 넣는다. `FindRefs` (`L820`)가 이미 존재하지만 호출하지 않았다.
* **수정 명세:**

```cpp
// packages/pdf-flatten/src/pdf_rewriter.cpp (L502-509 패치)
       if (type == 'n' || type == 'f') {
         XRefEntry e;
         e.gen = static_cast<int>(gen);
         e.offset = off;
         e.in_use = (type == 'n');
-        (*entries)[static_cast<int>(start + i)] = e;
+        // ParsePdf walks newest -> oldest (/Prev); keep the first (newest) entry.
+        entries->emplace(static_cast<int>(start + i), e);
       }
```

```cpp
// packages/pdf-flatten/src/pdf_rewriter.cpp (L4282-4311 패치)
     std::vector<int> content_oids;
     const int direct = FindRef(page->dict, "/Contents");
     if (direct >= 0) {
       content_oids.push_back(direct);
     } else {
-      const size_t cpos = page->dict.find("/Contents");
-      ... // 기존 숫자 무차별 수집 루프 전체 삭제
+      // Handle both inline `/Contents [10 0 R 11 0 R]` and indirect array ref.
+      size_t c_vs = 0, c_ve = 0;
+      if (FindTopLevelDictValue(page->dict, "/Contents", &c_vs, &c_ve)) {
+        const std::string_view cval =
+            std::string_view(page->dict).substr(c_vs, c_ve - c_vs);
+        if (!cval.empty() && cval.front() == '[') {
+          content_oids = FindRefs(page->dict, "/Contents");
+        } else {
+          const int arr_oid = ParseRefToken(cval);
+          if (arr_oid >= 0) {
+            if (Obj* aobj = by_oid(arr_oid)) {
+              if (!aobj->dict.empty() && aobj->dict.front() == '[') {
+                content_oids = FindRefs("/Contents " + aobj->dict, "/Contents");
+              } else if (aobj->is_stream) {
+                content_oids.push_back(arr_oid);
+              }
+            }
+          }
+        }
+      }
     }
```

* **검증 및 DoD:**
  * 증분 업데이트(`/Prev`)로 페이지 콘텐츠 스트림을 갱신한 PDF에서 최신 스트림이 선택되는지 확인.
  * 다중 스트림 `/Contents [10 0 R 11 0 R]`(및 간접 배열)에서 `content_oids` 크기가 정확히 `2`인지 확인.

---

### WU-04. 간접 `/ColorSpace`·`/Shading` 리소스 및 상속 `/Resources`·`/MediaBox` 해결 (P0 — `OPEN`)

* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (L2899–2928, L3861–3888, L4119–4280, L4319)
* **근본 원인:**
  1. `114af88`에서 `/ExtGState`와 `/XObject`는 `resolve_resources` + `resolve_dict`로 전환됐으나, **`/ColorSpace` (`L4217`)와 `FindShadingOid` (`L2899`)는 여전히 `page->dict.find(...)`로 직접 문자열 검색**을 수행한다. 페이지 `/Resources 5 0 R`이 간접 객체이거나 `/ColorSpace 6 0 R`·`/Shading 7 0 R`이 간접 딕셔너리이면 별색·CMYK 색공간과 셰이딩을 전혀 찾지 못한다.
  2. ISO 32000-1 §7.7.3.4에 따라 `/Resources`와 `/MediaBox`는 `/Pages` 조상 노드로부터 상속될 수 있다. 현재 `page_oids` 순회 시 `/Parent`를 추적하지 않아 상속된 `/Resources`·`/MediaBox`가 누락된다.
* **수정 명세:**
  1. `/Pages` 트리 순회 시 `std::map<int, int> parent_of;`를 기록하고, 헬퍼 `resolve_inherited_dict(page_oid, "/Resources")`와 `resolve_inherited_mediabox(page_oid, &page_bounds)`를 추가한다(자신 → `/Parent` 순으로 최대 깊이 32까지 탐색).
  2. `L4217`의 `/ColorSpace` 파싱을 `resolve_dict(res, "/ColorSpace")` + `SkipPdfValue` 기반 토크나이저로 교체한다(비-영숫자 문자 포함 이름 예: `/CS-1`, `/PANTONE#20186#20C` 및 인라인 배열 `[/Separation ...]`도 지원).
  3. `FindShadingOid(const Obj* page, std::vector<Obj>* objs, const std::string& name)` 시그니처에 `objs`를 전달해 간접 `/Resources` → 간접 `/Shading` 맵을 `FindTopLevelDictValue` + `ParseRefToken`으로 해석한다(`DetectConstantShading`, `TryBakeShading`, `ShadingBounds` 호출부 동기화).

```cpp
// packages/pdf-flatten/src/pdf_rewriter.cpp (L2899-2928 교체)
int FindShadingOid(const Obj* page, std::vector<Obj>* objs,
                   const std::string& name) {
  auto resolve_sub = [&](std::string_view owner,
                         std::string_view key) -> std::string_view {
    size_t vs = 0, ve = 0;
    if (!FindTopLevelDictValue(owner, key, &vs, &ve)) return {};
    const std::string_view val = owner.substr(vs, ve - vs);
    if (val.size() >= 2 && val[0] == '<' && val[1] == '<') return val;
    const int oid = ParseRefToken(val);
    if (oid >= 0) {
      if (Obj* target = FindObj(objs, oid)) return target->dict;
    }
    return {};
  };
  const std::string_view res = resolve_sub(page->dict, "/Resources");
  if (res.empty()) return -1;
  const std::string_view smap = resolve_sub(res, "/Shading");
  if (smap.empty()) return -1;
  size_t svs = 0, sve = 0;
  if (!FindTopLevelDictValue(smap, "/" + name, &svs, &sve)) return -1;
  return ParseRefToken(smap.substr(svs, sve - svs));
}
```

* **검증 및 DoD:**
  * `/Resources 5 0 R`, `/ColorSpace 6 0 R`, `/Shading 7 0 R` 및 `/Pages` 상속 `/MediaBox`를 갖는 픽스처에서 별색·셰이딩·페이지 크기가 정상 해석되는지 확인.

---

### WU-05. `gs`·`re`·`v` 인터프리터 버그 및 `RewriteStream` `q`/`Q` 스택 수정 (P0 — `OPEN`)

* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (L1315–1450, L2116–2156, L2472–2494)
* **근본 원인:**
  1. **`gs` 미지정 키 리셋 (`L2123-2126`, `L1344-1345`)**: ISO 32000-1 §8.4.5에 따라 `gs`는 해당 ExtGState 사전에 **명시된 키만** 갱신하고 생략된 키는 기존 그래픽 상태를 유지해야 한다. 현재 코드는 `/op true`만 있는 `gs`를 호출하면 이전 `/ca 0.5`를 `1.0`으로 리셋해 투명도를 유실시킨다.
     * *주의:* 기존 `test/fixtures/gsreset.pdf`가 이전 오동작(생략 시 리셋)을 전제로 한다면, 픽스처의 두 번째 ExtGState에 `/ca 1`을 명시하거나 테스트 기대값을 ISO 32000-1 §8.4.5에 맞게 갱신한다.
  2. **`re` 복합 경로 파괴 (`L2136-2140`)**: `re` 연산자는 현재 경로에 닫힌 직사각형 서브패스를 **추가**해야 한다(ISO 32000-1 §8.5.2.1). 현재 `g.subpaths.clear(); g.subpaths_f.clear(); g.user_subpaths_f.clear();`를 호출해 같은 `f`/`f*` 안의 선행 서브패스(구멍 뚫린 프레임 등)를 전부 삭제한다.
  3. **`v` 연산자 `subpaths_f` 제어점 오타 (`L2483`)**: `v`는 첫 제어점이 현재점 `p0`인 3차 베지어다. `user_subpaths_f` (`L2486-2493`)는 `start`를 올바르게 쓰지만, `subpaths_f` (`L2483`)는 `SdkSeg{2, f2, f2, f3}`로 첫 제어점을 `f2`로 잘못 넘긴다.
  4. **`RewriteStream` `q`/`Q` 스택 부재 (`L1315-1450`)**: `q /GS50 gs 0 0 0 1 k ... Q 0 0 0 1 k ...` 패턴에서 `Q` 이후에도 `fill_alpha = 0.5`가 남아 뒤따르는 불투명 객체의 색을 50%로 바래게 만든다.
* **수정 명세:**

```cpp
// 1) InterpretContent `gs` (L2120-2130 패치)
         const ExtGState& gs = it->second;
-        // An ExtGState application resets every parameter it does not carry to
-        // its initial value (§8.4.5): absent /ca, /CA, /BM, /op all revert.
-        g.alpha = (gs.has_ca && !RoundsToOpaque(gs.ca)) ? gs.ca : 1.0;
-        g.stroke_alpha = (gs.has_CA && !RoundsToOpaque(gs.CA)) ? gs.CA : 1.0;
-        g.blend = gs.has_blend ? BlendFromName(gs.blend_name) : Blend::kNormal;
-        g.overprint = gs.overprint;
+        // ISO 32000-1 §8.4.5: ExtGState only updates keys explicitly present;
+        // omitted keys preserve the current graphics state.
+        if (gs.has_ca) {
+          g.alpha = RoundsToOpaque(gs.ca) ? 1.0 : gs.ca;
+        }
+        if (gs.has_CA) {
+          g.stroke_alpha = RoundsToOpaque(gs.CA) ? 1.0 : gs.CA;
+        }
+        if (gs.has_blend) {
+          g.blend = BlendFromName(gs.blend_name);
+        }
+        if (gs.has_op) {
+          g.overprint = gs.op;
+        } else if (gs.has_OP) {
+          g.overprint = gs.OP;
+        }
+        if (gs.has_OP) {
+          g.stroke_overprint = gs.OP;
+        }
+        if (gs.has_opm) {
+          g.overprint_mode = gs.opm;
+        }
         if (gs.has_smask) {
           r.vectorizable = false;
           r.has_transparency = true;
         }
```

```cpp
// 2) InterpretContent `re` (L2134-2142 패치)
     } else if (tok == "re" && operands.size() >= 4) {
       const double x = num(3), y = num(2), w = num(1), h = num(0);
-      g.subpaths.clear();
       g.subpaths.push_back({apply(x, y), apply(x + w, y), apply(x + w, y + h),
                             apply(x, y + h)});
-      g.subpaths_f.clear();
-      g.user_subpaths_f.clear();
```

```cpp
// 3) InterpretContent `v` (L2480-2484 패치)
       if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty()) {
+        const Pt start_f = g.subpaths_f.back().back().kind == 2
+                               ? g.subpaths_f.back().back().p2
+                               : g.subpaths_f.back().back().p0;
         const Pt f2 = apply_f(static_cast<float>(num(3)), static_cast<float>(num(2)));
         const Pt f3 = apply_f(static_cast<float>(num(1)), static_cast<float>(num(0)));
-        g.subpaths_f.back().push_back(SdkSeg{2, f2, f2, f3});
+        g.subpaths_f.back().push_back(SdkSeg{2, start_f, f2, f3});
       }
```

```cpp
// 4) RewriteStream `q`/`Q` 스택 및 `gs` 부분 갱신 (L1321-1364 패치)
+  struct AlphaState {
+    double fill_alpha = 1.0;
+    double stroke_alpha = 1.0;
+  };
+  AlphaState cur;
+  std::vector<AlphaState> gs_stack;
...
+    if (tok == "q") {
+      gs_stack.push_back(cur);
+      flush("q");
+      continue;
+    }
+    if (tok == "Q") {
+      if (!gs_stack.empty()) {
+        cur = gs_stack.back();
+        gs_stack.pop_back();
+      }
+      flush("Q");
+      continue;
+    }
     if (tok == "gs") {
       if (!operands.empty() && !operands.back().empty() &&
           operands.back()[0] == '/') {
         const std::string name = operands.back().substr(1);
         const auto it = name_to_state.find(name);
         if (it != name_to_state.end()) {
           const ExtGState& gs = it->second;
           if (!gs.has_blend && gs.has_ca) {
             cur.fill_alpha =
                 (gs.ca < 1.0 && !RoundsToOpaque(gs.ca)) ? gs.ca : 1.0;
           }
           if (!gs.has_blend && gs.has_CA) {
             cur.stroke_alpha =
                 (gs.CA < 1.0 && !RoundsToOpaque(gs.CA)) ? gs.CA : 1.0;
           }
         }
       }
       flush("gs");
       continue;
     }
     // 이하 fill_alpha / stroke_alpha 참조를 cur.fill_alpha / cur.stroke_alpha로 교체
```

* **검증 및 DoD:**
  * `q /GS50 gs 0 0 0 1 k ... Q 0 0 0 1 k ...`에서 `Q` 이후 텍스트가 `0 0 0 1 k`로 유지되는지 확인.
  * `/GS_CA50 gs /GS_OP_ONLY gs` 연속 호출 후 `/ca 0.5`가 유지되는지 확인(`gsreset.pdf` 회귀 점검 포함).
  * 두 `re`가 하나의 `f`로 묶인 복합 직사각형 경로가 누락 없이 보존되는지 확인.

---

* **대상 파일:** `packages/pdf-flatten/src/flatten_core.hpp`, `packages/pdf-flatten/src/flatten_core.cpp` (L706–744), `packages/pdf-flatten/src/pdf_rewriter.cpp` (L3462–3490, L1861–1946)
* **근본 원인:**
  1. **ISO 32000-1 §11.3.5 (Table 136) 감산 색공간 규약 위반 (`flatten_core.cpp:740`)**: `BlendChannel(cb, cs, mode)`은 가산 색공간(0=검정, 1=흰색) 공식으로 작성되어 있다. CMYK/DeviceN(0=흰색/잉크 없음, 1=최대 잉크)에 직접 대입하면 `Multiply`(`cb * cs`)가 오히려 밝아지고 `Screen`이 어두워지는 **완전 반전**이 발생한다. 스펙대로 $B_{\text{sub}}(c_b, c_s) = 1 - B_{\text{add}}(1 - c_b, 1 - c_s)$ 보수 변환이 필수다.
  2. **비분리 CMYK 블렌드 `cb3[i]` 버그 (`flatten_core.cpp:728`)**: `L718`에서 `cb3[i] = 1.0 - cb3[i]`로 가산 변환해 놓고 `L728`에서 `c[i] = (1.0 - o.alpha) * cb3[i] + o.alpha * b3[i]`로 합성하여 백드롭 `c[i]` 대신 반전된 `1 - c[i]`가 섞인다. `c[i]`를 써야 한다.
  3. **오버프린트 `/OP`·`/op`·`/OPM` 미구분 (`flatten_core.cpp:737`, `pdf_rewriter.cpp:3475-3480`)**: ISO 32000-1 §8.6.7에 따라 `/OPM 0`(기본값)에서는 `DeviceCMYK`의 `0.0` 채널도 백드롭을 녹아웃(덮어쓰기)하며, `/OPM 1`(Illustrator non-zero overprint)에서만 `cs == 0.0`일 때 백드롭을 보존한다. 또한 획(`/OP`)과 채움(`/op`)의 오버프린트 상태를 분리해야 한다.
* **수정 명세:**
  1. `ExtGState` 및 `PaintObj`에 `bool has_op, op, has_OP, OP, has_opm; int opm = 0;` (`PaintObj`에는 `bool overprint = false; int overprint_mode = 0;`) 추가.
  2. `ReadExtGState` (`L3475-3481`)에서 `/op`, `/OP`, `/OPM`을 각각 별도 파싱.
  3. `flatten_core.cpp:712-743` 교체:

```cpp
// packages/pdf-flatten/src/flatten_core.cpp (L707-744 패치)
     for (const PaintObj &o : stack) {
       const size_t n = std::min(c.size(), o.color.size());
       const bool subtractive =
           (space == Space::kCMYK || space == Space::kDeviceN);
       const bool nonsep =
           (o.blend == Blend::kHue || o.blend == Blend::kSaturation ||
            o.blend == Blend::kColor || o.blend == Blend::kLuminosity);
       if (nonsep && !o.overprint && n >= 3) {
         const bool cmyk = (space == Space::kCMYK);
         std::vector<double> cb3(c.begin(), c.begin() + 3);
         std::vector<double> cs3(o.color.begin(), o.color.begin() + 3);
         if (cmyk) {
           for (size_t i = 0; i < 3; ++i) {
             cb3[i] = 1.0 - cb3[i];
             cs3[i] = 1.0 - cs3[i];
           }
         }
         std::vector<double> b3 = BlendColor(cb3, cs3, o.blend);
         if (cmyk) {
           for (size_t i = 0; i < 3; ++i)
             b3[i] = 1.0 - b3[i];
         }
         for (size_t i = 0; i < 3; ++i) {
-          c[i] = (1.0 - o.alpha) * cb3[i] + o.alpha * b3[i];
+          c[i] = (1.0 - o.alpha) * c[i] + o.alpha * b3[i];
         }
         if (cmyk && n >= 4 && o.blend == Blend::kLuminosity) {
           c[3] = (1.0 - o.alpha) * c[3] + o.alpha * o.color[3];
         }
         continue;
       }
       for (size_t i = 0; i < n; ++i) {
         const double cs = o.color[i];
-        if (o.overprint && cs == 0.0)
-          continue;
+        // ISO 32000-1 §8.6.7: In DeviceCMYK, /op true preserves backdrop
+        // zero-ink channels ONLY when /OPM == 1 (non-zero overprint mode).
+        if (o.overprint && space == Space::kCMYK &&
+            o.overprint_mode == 1 && cs == 0.0) {
+          continue;
+        }
         const double cb = c[i];
-        const double b = o.overprint ? cs : BlendChannel(cb, cs, o.blend);
+        double b = cs;
+        if (!o.overprint) {
+          if (subtractive) {
+            // ISO 32000-1 §11.3.5: Subtractive spaces blend in additive
+            // complement (1 - c) and invert back.
+            b = 1.0 - BlendChannel(1.0 - cb, 1.0 - cs, o.blend);
+          } else {
+            b = BlendChannel(cb, cs, o.blend);
+          }
+        }
         c[i] = (1.0 - o.alpha) * cb + o.alpha * b;
       }
     }
```

* **검증 및 DoD:**
  * CMYK `Multiply` 테스트: C=0.5 M=0 Y=0 K=0 위에 C=0 M=0.5 Y=0 K=0을 `/BM /Multiply /ca 1`로 겹칠 때 결과가 `(0.5, 0.5, 0, 0)` (보수 변환 적용)인지 Ghostscript `tiff32nc` 출력과 Δ ≤ 1/255 대조 검증.
  * `/op true /OPM 0` vs `/op true /OPM 1` 비교 테스트: C=1 배경 위 M=1(C=0) 사각형이 OPM=0에서는 `(0, 1, 0, 0)`, OPM=1에서는 `(1, 1, 0, 0)`으로 합성되는지 검증.

---

### WU-07. `cmyk.cpp` 렌더링 의도를 `Relative Colorimetric + BPC`로 통일 (P0 — `OPEN`)

* **대상 파일:** `packages/pdf-flatten/src/cmyk.cpp` (L139–141)
* **근본 원인:** `packages/imaging` 및 `apps/cts/pdf-gen`은 모든 ICC 변환에서 LittleCMS `transicc -t 1 -b` (`INTENT_RELATIVE_COLORIMETRIC` + Black Point Compensation)를 사용한다. 반면 `cmyk.cpp:139`는 `INTENT_PERCEPTUAL, 0`으로 하드코딩되어 있어, 래스터화된 투명 영역과 인접한 벡터/이미지 CMYK 영역 사이에 색 경계(seam)와 블랙 포인트 붕괴가 발생한다.
* **수정 명세:**

```cpp
// packages/pdf-flatten/src/cmyk.cpp (L138-142 패치)
-  cmsHTRANSFORM xform = cmsCreateTransform(srgb_p, TYPE_BGRA_8, cmyk_p,
-                                           TYPE_CMYK_8, INTENT_PERCEPTUAL, 0);
+  cmsHTRANSFORM xform = cmsCreateTransform(
+      srgb_p, TYPE_BGRA_8, cmyk_p, TYPE_CMYK_8,
+      INTENT_RELATIVE_COLORIMETRIC, cmsFLAGS_BLACKPOINTCOMPENSATION);
```

* **검증 및 DoD:**
  * `ISOcoated_v2_eci.icc` 기준 sRGB 패치 변환 결과가 `transicc -t 1 -b -i *sRGB -o ISOcoated_v2_eci.icc`와 ±1/255 이내 일치.
  * `run-tests.sh` 전체 픽셀 대조 통과.

---

### WU-08. `Space::kGray` 신설 — `DeviceGray`의 `DeviceRGB` 오염 차단 (P0 — `NEW+OPEN`)

* **대상 파일:** `packages/pdf-flatten/src/flatten_core.hpp`, `packages/pdf-flatten/src/flatten_core.cpp`, `packages/pdf-flatten/src/pdf_rewriter.cpp` (L1548–1550, L2094–2098, L2523–2552, L3262–3285, L4270–4275, L4827–4833)

* **근본 원인:**

  1. `InterpretContent` (`L2094-2098`)에서 `g`/`G` (`DeviceGray`)를 `g.space = Space::kRGB; g.color = {v, v, v};`로 저장한다. 평면 맵을 거쳐 `WriteVector`가 실행되면 **`rg` (`DeviceRGB`) 연산자를 출력**하며, 이는 `ISO 15930-1 §6.3.3` 위반으로 **`validatePdfx1a` (`R-X1A-OPERATOR`)에서 즉시 실패**한다.
  2. `ParseSeparation` (`L1548-1550`)도 `/DeviceGray` 대체 색공간을 `Space::kRGB`로 매핑한다.

* **수정 명세:**

  1. `flatten_core.hpp`: `enum class Space { kRGB, kCMYK, kGray, kDeviceN };` 추가.
  2. `flatten_core.cpp`:
     * `White(Space::kGray)` → `{1.0}` (가산: 1.0 = 흰색, 0.0 = 검정).
     * `FlattenRegions`에서 `kGray` + `kCMYK` 혼재 시, `kGray` 객체의 `v`를 `kCMYK` `{0.0, 0.0, 0.0, 1.0 - v}`로 승격(K-only 변환)해 불필요한 래스터 폴백 없이 벡터 합성 허용!
  3. `pdf_rewriter.cpp`:
     * `g` (`L2094`): `g.space = Space::kGray; g.color = {num(0)};` (`G`도 동일하게 `g.stroke_space = Space::kGray; g.stroke_color = {num(0)};`).
     * `/ColorSpace` 파싱 (`L4270`): `/DeviceGray` → `Space::kGray`.
     * `ParseSeparation` (`L1548`): `/DeviceGray` → `Space::kGray`.
     * `EmitColor` (`L3262`) & `WriteVector` (`L2523`): `Space::kGray` → `Fmt(color[0]) + " g"`.
     * `WriteTextClip` 백드롭 기본값 (`L4828`): `Space::kGray` → `{1.0}`.
     * `scrub_transparency == true`일 때 `WriteVector` 또는 `RewriteStream`에서 `Space::kRGB` (`rg`/`RG`)가 발견되면 `vectorizable = false`로 전환해 `RasterizeCmyk`로 강제 라우팅(PDF/X-1a 출력에 `rg`/`RG` 유출 원천 봉쇄).

* **검증 및 DoD:**

  * `DeviceGray` (`0.2 g`) 반투명 사각형 + `DeviceCMYK` 사각형 겹침 페이지를 `--scrub-transparency`로 평탄화 후 `validatePdfx1a` 통과, `rg`/`RG` 0건, K-only 값 보존 확인.

---

## 3. Phase 2 상세 수정 명세 (`WU-09` \~ `WU-10`)

---

### WU-09. 더티 바운딩박스 부분 래스터화 — 불투명 K100 한글 텍스트 벡터 보존 (P1 — `OPEN`, §8.1 R2 해소)

* **선행 조건:** `WU-01`, `WU-04`, `WU-07`, `WU-08`
* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (L1757–2517, L4906–4947)
* **문제 배경:** `pdf-gen` 신문/잡지 지면은 대개 본문 전체가 K100 한글 텍스트이고, 지면 일부(10\~30% 면적)에 투명 PNG(`/SMask`) 또는 투명 효과 Form XObject(`Do`)가 배치된다. 현재는 `Do`가 하나라도 있으면 페이지 전체를 `RasterizeCmyk`로 통째 래스터화해, **투명 영역과 전혀 겹치지 않는 K100 본문 텍스트까지 300dpi 4도 CMYK 래스터로 열화**된다.
* **설계 및 구현 명세:**
  1. `InterpretContent`에서 각 최상위 드로잉 명령 단위를 `DisplayOp { int z_order; Rect bbox; bool is_transparent; bool is_text; bool is_xobj; std::string raw_tokens; }`로 기록한다(단, `q`/`Q` 그래픽 상태 스냅샷을 함께 보존하거나, 페이지 전체 스트림을 **비-겹침 안전 불투명 텍스트/벡터**와 **더티 클러스터**로 분할).
  2. **더티 클러스터 계산 (`ComputeDirtyRegions`)**:
     * 투명 소스(`alpha < 1`, `blend != Normal`, `has_smask`, `res_xobj_has_transp`가 참인 `Do`)의 `bbox`들을 수집한다.
     * 겹치거나 근접(2pt 마진)한 더티 `bbox`들을 Union-Find로 병합해 `std::vector<Rect> dirty_boxes`를 생성한다.
     * 각 `dirty_box`와 교차하는 모든 객체(투명 소스 이전/이후 Z-order 모두)를 더티 집합에 포함시키고, **어떤 `dirty_box`와도 교차하지 않고 자체도 불투명한 `TextRun`/벡터 객체**를 `clean_ops`로 분류한다.
     * 만약 `dirty_boxes` 총 면적이 페이지 면적의 75% 초과이거나 `clean_ops`가 비어 있으면 기존 전면 `RasterizeCmyk` 경로를 그대로 사용한다(오버헤드 방지).
  3. **부분 래스터 출력 조립**:
     * 페이지 백드롭을 유지하기 위해 `clean_ops` 중 Z-order가 `dirty_box`보다 아래인 항목을 먼저 출력 → 각 `dirty_box`에 대해 `RasterizeCmyk(eff_doc, page_idx, page, &objs, dirty_bbox, dpi, icc_path)`로 해당 영역만 300dpi CMYK 래스터 임베드 → Z-order가 위인 `clean_ops`(예: 더티 영역 바깥의 K100 한글 본문 텍스트)를 원본 벡터 연산자 그대로 출력한다.
     * *안전장치:* 페이지 `/Group`에 `/I true` 또는 `/K true`가 걸려 페이지 전역 합성이 필요하면 부분 래스터를 비활성화하고 전면 `RasterizeCmyk`로 안전 폴백한다.
* **검증 및 DoD:**
  * `pdf-gen` 대표 패턴(A4 페이지 상단 20% 투명 PNG + 하단 80% K100 한글 본문 텍스트) 평탄화 후:
    * `pdftotext`로 하단 한글 텍스트 100% 추출 가능(벡터 텍스트 보존).
    * 하단 텍스트 색 연산자가 `0 0 0 1 k` 유지.
    * 상단 PNG 영역만 CMYK Image XObject로 래스터화되며 `validatePdfx1a` 통과.

---

### WU-10. `WriteTextClip`의 `Tm` 회전/축척 보존, Z-order 정합, 별색 출력 (P1 — `NEW+OPEN`, §8.1 R3 해소)

* **선행 조건:** `WU-05`, `WU-08`
* **대상 파일:** `packages/pdf-flatten/src/pdf_rewriter.cpp` (L1810–2065, L3408–3431, L4807–4842)
* **근본 원인:**
  1. `InterpResult::TextRun`이 `tx, ty` 평행이동만 저장하고 `Tm`의 6요소 행렬(`[a b c d e f]`)과 `CTM`의 합성(`T_rm = Tm × CTM`)을 버려, 회전·축척된 텍스트가 색 배경 위에 있으면 글리프 클립 위치·각도가 어긋난다(§8.1 R3).
  2. `L4813`에서 모든 `text_runs`를 `WriteVector(regions)` 뒤에 일괄 출력하므로, **불투명 텍스트 위에 반투명 도형이 덮인 Z-order**가 뒤집혀 텍스트가 도형 위로 튀어나온다.
  3. `L3427`에서 `EmitColor(tr.space, color, /*spot_name=*/"")`로 별색 이름을 비워 별색 텍스트가 깨진다.
* **수정 명세:**
  1. `InterpResult::TextRun`에 `double tm[6] = {1,0,0,1,0,0};`, `int z_order = 0;`, `std::string spot_name;` 추가.
  2. `InterpretContent`에서 `Tm` 연산자를 파싱해 `g.tm[0..5]`를 갱신하고, `Td`/`TD`/`T*`는 `tlm`의 기저 벡터(`tm[0..3]`)를 곱해 이동(`e += tx*a + ty*c`, `f += tx*b + ty*d`). `flush_text_run()` 시 `tm_page = g.tm × g.ctm`을 `tr.tm`에 저장.
  3. `WriteTextClip` (`L3417`):
     * `tx ty Td` 대신 `Fmt(tr.tm[0]) ... Fmt(tr.tm[5]) + " Tm "` 출력.
     * 클립 채움 사각형은 로컬 bbox `(dx0, -asc) ~ (dx1, +asc)`의 4꼭짓점을 `tr.tm`으로 변환한 AABB를 계산해 회전·축척 시에도 글리프가 잘리지 않도록 보장.
     * `EmitColor(tr.space, color, tr.spot_name)` 전달.
  4. **Z-order 보호 (`L4813`)**: 각 `TextRun`의 `z_order`보다 큰 `PaintObj`가 `TextRun`의 AABB와 교차하면(텍스트 위에 반투명/불투명 도형이 덮임), 해당 페이지는 단순 후치 `WriteTextClip` 대신 `WU-09` 부분 래스터(또는 텍스트 위 도형을 클립 합성)로 라우팅하여 Z-order 역전을 원천 차단한다.
* **검증 및 DoD:**
  * 45도 회전 텍스트가 유색 반투명 사각형 위에 있는 픽스처에서 글리프 클립 위치·각도가 원본과 일치(픽셀 차이 < 1%).
  * 텍스트 위에 반투명 사각형이 덮인 픽스처에서 사각형 색이 텍스트 위에 정상 합성됨 확인.

---

## 4. Phase 3 상세 수정 명세 (`WU-11` \~ `WU-12`)

---

### WU-11. `--spot-policy` (`convert-to-process` | `preserve`) 전 구간 배선 (P1 — `NEW`)

* **선행 조건:** `WU-02`, `WU-08`
* **대상 파일:**
  * `packages/pdf-flatten/src/pdf_rewriter.hpp`
  * `packages/pdf-flatten/src/pdf_rewriter.cpp` (L4551–4554, L3821–3827)
  * `packages/pdf-flatten/src/main.cpp`
  * `packages/pdf-renderer/src/document-pdf/flatten-pdf.ts`
  * `packages/pdf-renderer/src/document-pdf/render-pdf.ts`
* **근본 원인:** 커밋 `8518807`에서 CTS `press.ts`가 `spotColorPolicy` (`'convert-to-process' | 'preserve'`)를 `Pdfx1aOptions`에 전달하기 시작했으나, `render-pdf.ts` → `flatten-pdf.ts` → `flatten-pdf` C++ CLI로 전달되지 않고 있다.
* **수정 명세:**
  1. `pdf_rewriter.hpp`:

     ```cpp
     enum class SpotPolicy { kConvertToProcess, kPreserve };
     struct FlattenOptions {
       float dpi = 150.0f;
       double transparency_quality = 100.0;
       TilingOptions tiling = {};
       std::string icc_path;
       bool scrub_transparency = false;
       SpotPolicy spot_policy = SpotPolicy::kConvertToProcess;
     };
     ```

     기존 `RewriteConstantFill(...)` 오버로드는 하위 호환 래퍼로 유지하고 내부에서 `FlattenOptions` 버전 호출.
  2. `main.cpp`: `--spot-policy <convert-to-process|preserve>` (및 `--spot-policy=...`) 전역 옵션 파싱 추가(잘못된 값은 exit 2).
  3. `pdf_rewriter.cpp`:
     * `SpotPolicy::kConvertToProcess`: 불투명 바이패스 조건(`L4543`)에서 `has_spot`일 때에도 `scrub_transparency` 모드에서는 별색을 대체 CMYK 프로세스로 변환(`ConvertAllSpotsToProcess`)하거나(단, `pdf-renderer`의 `image-to-pdf`가 이미 변환한 경우 no-op), 혼합 시 기존 `ConvertMixedSpots` 적용.
     * `SpotPolicy::kPreserve`: 불투명 페이지의 별색은 그대로 보존하고, 투명 별색 페이지에서는 `WU-12`의 다중 채널 `/DeviceN` 경로로 보존(단, `WU-12` 적용 전 단일 별색 투명 페이지는 기존 `Space::kDeviceN` 벡터 경로 유지, 별색+프로세스 투명 겹침 시에만 명시적 경고 로그 출력).
  4. `flatten-pdf.ts`: `FlattenPdfOptions`에 `spotColorPolicy?: SpotColorPolicy` 추가, 지정 시 `--spot-policy <value>` 전달.
  5. `render-pdf.ts`: `flattenPdf(...)` 호출부에서 `spotColorPolicy: x4ctx.spotColorPolicy` 전달.
* **검증 및 DoD:**
  * `flatten-pdf.test.ts` 및 `render-pdf-pdfx1a.test.ts`에서 `--spot-policy preserve` / `convert-to-process` 인자 전달 검증.

---

### WU-12. N-채널 Colorant 합성, `/DeviceN` 벡터 직렬화, FunctionType 0/4 틴트 변환 (P2 — `OPEN`)

* **선행 조건:** `WU-06`, `WU-11`
* **대상 파일:** `packages/pdf-flatten/src/flatten_core.hpp`, `packages/pdf-flatten/src/flatten_core.cpp`, `packages/pdf-flatten/src/pdf_rewriter.cpp` (L1528–1635, L2523–2552)
* **목표:** 향후 `pdf-gen`에서 금박/은박/별색(PANTONE) + CMYK 투명 오버프린트/겹침을 지원할 때, 별색 채널을 프로세스로 뭉개지 않고 ISO 15930-1:2001이 허용하는 `/Separation` 및 `/DeviceN` 벡터로 정확히 평탄화한다.
* **수정 명세:**
  1. **N-채널 Colorant 모델 (`flatten_core.hpp`)**:
     * `PaintObj`와 `Region`에 `std::map<std::string, double> spot_tints;` (별색명 → 0..1 틴트) 및 `std::array<double, 4> cmyk = {0,0,0,0};` 추가.
  2. **N-채널 합성 (`flatten_core.cpp`)**:
     * `Space::kCMYK`와 `Space::kDeviceN`(별색)이 혼재하고 `SpotPolicy::kPreserve`일 때, 각 면의 스택을 **공통 채널 집합 `{C, M, Y, K} ∪ {사용된 별색명...}`** 위에서 감산 보수 변환($1-c$) 및 `/OPM` 규약에 따라 합성한다.
     * 녹아웃(`/op false`) 시 비지정 채널은 `0.0`으로 덮고, 오버프린트(`/op true`) 시 비지정 채널은 백드롭을 유지한다.
  3. **`/DeviceN` 벡터 직렬화 (`pdf_rewriter.cpp`)**:
     * 합성 결과에 활성 별색이 0개이면 `k` (`DeviceCMYK`), 1개이고 CMYK가 모두 0이면 기존 `/Separation` `scn`, 1개 이상이면서 CMYK 또는 2개 이상 별색이 공존하면 페이지 `/Resources /ColorSpace`에 새 `/DeviceN [/Cyan /Magenta /Yellow /Black /Spot1 ...] /DeviceCMYK <tint_fn_oid> 0 R` 객체를 등록하고 `c m y k t1 ... scn`으로 출력한다.
     * 합성용 `/DeviceN` 틴트 변환 함수는 각 별색의 대체 CMYK 값을 선형 감산 합성하는 PostScript Calculator(`/FunctionType 4`)로 자동 생성한다.
  4. **`ParseSeparation` 확장 (`pdf_rewriter.cpp:1528-1585`)**:
     * 기존 `/FunctionType 2`(지수 보간) 외에 실제 일러스트레이터/인디자인 PDF가 빈번히 쓰는 `/FunctionType 0`(Sampled lookup table, `Decode`/`Size`/`BitsPerSample` 선형 보간) 및 `/FunctionType 4`(PostScript calculator 스택 평가기: `dup`, `mul`, `add`, `sub`, `exch`, `pop`, `index`, `roll`, `cvr` 기본 연산)를 지원한다.
* **검증 및 DoD:**
  * CMYK 배경 위 50% 반투명 PANTONE 별색 사각형을 `--spot-policy preserve --scrub-transparency`로 평탄화 → Ghostscript `tiffsep` 분판 출력 시 별색 판(plate)이 그대로 살아있고 `validatePdfx1a` 통과.

---

## 5. Phase 4 상세 수정 명세 (`WU-13`)

---

### WU-13. `pdf-gen` 실산출물 10종 회귀 스위트 및 외부 검증 게이트 (P1 — `OPEN`)

* **선행 조건:** `WU-01` \~ `WU-12`
* **대상 파일:** `packages/pdf-flatten/test/run-tests.sh`, `packages/pdf-renderer/src/document-pdf/render-pdf-pdfx1a.integration.test.ts`
* **검증 시나리오 10종 (모두 `--scrub-transparency` 적용 + `validatePdfx1a` + `qpdf --check` + Ghostscript `tiff32nc` 픽셀 비교):**
   1. **불투명 `pdf-gen` 신문/잡지 지면** (K100 한글 `<hex> Tj`, CMYK 이미지, 벡터 선) → 바이트/텍스트 100% 보존, 래스터 0건.
   2. **배경 없는 투명 PNG(`/SMask`) + K100 한글 텍스트** (`WU-01`, `WU-09`) → 텍스트 증발 0건, 하단 한글 벡터 유지(`pdftotext` 일치).
   3. **Image `/Group` + Tiling Pattern 투명도** (`WU-02`) → `R-X1A-TRANSPARENCY` 위반 0건.
   4. **증분 업데이트(`/Prev`) + 다중 `/Contents [...]` 배열** (`WU-03`) → 최신 스트림만 반영.
   5. **간접 `/Resources` + 간접 `/ColorSpace` + 간접 `/Shading` + 상속 `/MediaBox`** (`WU-04`) → 별색/셰이딩 정상 처리.
   6. **`gs` 연속 호출(생략 키 유지) + 복합 `re` 경로 + `q`/`Q` 감싼 투명 텍스트** (`WU-05`) → ISO 32000-1 §8.4.5 정합.
   7. **CMYK `Multiply`/`Screen`/`Luminosity` + `/op true /OPM 0` vs `OPM 1`** (`WU-06`) → Ghostscript `tiff32nc` 대비 Δ ≤ 2/255.
   8. **ICC 색 정확도 (`ISOcoated_v2_eci.icc`, `WAN-IFRAnewspaper26v5.icc`)** (`WU-07`) → `transicc -t 1 -b` 대비 Δ ≤ 2/255.
   9. **`DeviceGray` (`g`/`G`) 투명 도형 + CMYK 겹침** (`WU-08`) → `rg`/`RG` 0건, `validatePdfx1a` 통과.
  10. **별색 `Separation` + CMYK 투명 겹침 (`--spot-policy preserve` vs `convert-to-process`)** (`WU-11`, `WU-12`) → `tiffsep` 별색 분판 확인 + `validatePdfx1a` 통과.
* **최종 출하 게이트 커맨드:**

  ```bash
  # 1. C++ 빌드 및 전체 네이티브 회귀 테스트
  cmake -S packages/pdf-flatten -B packages/pdf-flatten/build -G Ninja
  cmake --build packages/pdf-flatten/build
  ./packages/pdf-flatten/build/dict_tools_test
  ./packages/pdf-flatten/build/tile_manager_test
  bash packages/pdf-flatten/test/run-tests.sh
  
  # 2. TypeScript 타입검사 및 PDF/X-1a·X-4 통합 테스트
  pnpm -r typecheck
  pnpm --filter @publix/pdf-renderer test -- render-pdf-pdfx1a
  pnpm --filter @publix/cts-pdf-gen test
  
  # 3. 외부 규격 검증 (설치 환경 시)
  qpdf --check <output-pdfx1a.pdf>
  gs -q -dNOPAUSE -dBATCH -sDEVICE=tiff32nc -r300 -sOutputFile=out.tif <output-pdfx1a.pdf>
  # veraPDF / callas pdfToolbox PDF/X-1a:2001 프로파일 0 violations 확인
  ```

---

## 6. 그린필드 구현 에이전트 실수 방지 규칙

1. **이미 완료된 `114af88`/`8518807` 코드를 되돌리지 말 것:** `dict_tools.{hpp,cpp}`, `ScrubTransparencyStructures`의 기존 키, `collect_nested_form_patches`, `flatten_core.cpp`의 `FaceDecomposition::holes`·`FaceInterior`, `pdfx1a/` 검증기, `pdf-buffer-reader.ts`는 모두 유지하고 본 명세의 델타 패치만 적용한다.
2. **WU별 단일 커밋·즉시 회귀 원칙:** 각 `WU` 완료 직후 `cmake --build`와 `bash packages/pdf-flatten/test/run-tests.sh`를 실행해 기존 24종 회귀 테스트가 깨지지 않았음을 확인한 뒤 다음 `WU`로 넘어간다.
3. **`gsreset.pdf` 주의(`WU-05`):** `gs` 생략 키 보존(ISO 32000-1 §8.4.5)을 적용할 때 기존 `test/fixtures/gsreset.pdf`가 실패하면, 코드가 아니라 테스트 픽스처의 기대값/정의를 규격에 맞게 갱신한다.
4. **PDF/X-1a 출력 불변식:** `--scrub-transparency` 실행 결과에는 어떤 경로(바이패스, 벡터 평면 맵, `RewriteStream`, 부분/전면 래스터)를 타더라도 `rg`/`RG`, `/ca`, `/CA`, `/BM`, `/SMask`, `/Matte`, `/HTP`, `/AIS`, `/Group`이 1건도 남아서는 안 된다.