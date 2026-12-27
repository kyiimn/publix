# `pdf-flatten` 잔여 결함 패치 작업계획서 (PF-01 \~ PF-06)

* **기준 커밋**: `74b0d2e` (`feat: support exact Separation tint function evaluation and fix TIFF photometric handling`)
* **대상 패키지**: `packages/pdf-flatten`
* **작업 원칙**: 근사·우회 없이 PDF 1.7(ISO 32000-1) 및 PDF/X-1a(ISO 15930-1 / 15930-4) 규격에 맞춰 근본 수정하고, 모든 수정 단위를 자동 회귀 테스트로 고정한다.

## 1. 작업 단위 요약

| ID | 심각도 | 대상 파일 | 핵심 목표 |
| :--- | :--- | :--- | :--- |
| **PF-01** | Medium | `packages/pdf-flatten/src/pdf_rewriter.cpp` | WU-09 및 FU-01 벡터·텍스트 재방출 시 `ClipLayer`(`W` / `W* n`) 완전 복원 |
| **PF-02** | Low | `packages/pdf-flatten/src/pdf_rewriter.cpp` | WU-09 재방출을 `z_order` 병합 순회로 전환해 원문 페인트 순서 보존 |
| **PF-03** | Low | `packages/pdf-flatten/src/pdf_rewriter.cpp` | FU-01 `composite_text_over`에 ISO 32000-1 Table 137 비분리 블렌드 구현 |
| **PF-04** | Low | `packages/pdf-flatten/src/pdf_rewriter.cpp` | `--spot-policy convert-to-process` 시 별색 `TextRun` 정확한 함수 평가 변환 |
| **PF-05** | Low | `packages/pdf-flatten/src/pdf_rewriter.cpp` | `EmitRasterImage` 간접 `/Resources` 삽입 오프셋 `find("<<")` 및 `npos` 가드 |
| **PF-06** | Low | `packages/pdf-flatten/test/run-tests.sh`, `packages/pdf-flatten/test/audit_fixes_regression.py` | 기존 8종 회귀 테스트 CI 연결 및 PF-01\~PF-05 검증 케이스 5종 추가 |

## 2. 작업 단위별 상세 구현 명세

### PF-01. WU-09·FU-01 클립 경로(`clips`) 완전 복원

#### 원인

커밋 `74b0d2e`에서 WU-09가 `dirty_bbox` 바깥의 불투명 `PaintObj`를 직접 재방출하도록 확장되었으나(`pdf_rewriter.cpp:6418-6432`), `EmitColor` + `po.subpaths` + `f`/`f*`만 기록하고 `po.clips`를 출력하지 않는다. 또한 `InterpResult::TextRun`(`pdf_rewriter.cpp:2053-2068`)은 `clips`를 저장하지 않아, `render-pdf.ts`의 프레임/표 셀 클립(`withItemClip`)이나 재단 여백(`BleedBox`) 클립이 걸린 벡터·텍스트가 경계 밖으로 삐져나올 수 있다.

#### 구현 지침

`ClipLayer`(`flatten_core.hpp:68-72`)에는 이미 페이지 공간으로 평탄화된 폴리곤(`subpaths_poly`)과 채움 규칙(`even_odd`)이 존재하므로, 클립이 있는 객체를 건너뛰지 않고 원문 클립 스택 전체를 재방출한다.

1. **공통 클립 방출 헬퍼 추가 (`pdf_rewriter.cpp`)**:

   ```cpp
   std::string EmitClipLayers(const std::vector<ClipLayer>& clips) {
     std::string out;
     for (const ClipLayer& layer : clips) {
       bool emitted = false;
       for (const auto& poly : layer.subpaths_poly) {
         if (poly.size() < 3) continue;
         out += Fmt(poly[0].x) + " " + Fmt(poly[0].y) + " m\n";
         for (size_t i = 1; i < poly.size(); ++i) {
           out += Fmt(poly[i].x) + " " + Fmt(poly[i].y) + " l\n";
         }
         out += "h\n";
         emitted = true;
       }
       if (emitted) {
         out += layer.even_odd ? "W* n\n" : "W n\n";
       }
     }
     return out;
   }
   ```
2. **`TextRun`에 클립 보존 (`pdf_rewriter.cpp:2053-2068, 2336-2360`)**:
   * `InterpResult::TextRun`에 `std::vector<ClipLayer> clips;` 필드를 추가한다.
   * `InterpretContent` 내 `TextRun` 생성부(`2336-2360`)에서 `tr.clips = g.clips;`를 복사한다.
3. **WU-09 `PaintObj` 재방출 (`pdf_rewriter.cpp:6418-6432`)**:
   * `!po.clips.empty()`이면 `out_stream += "q\n" + EmitClipLayers(po.clips);`로 그래픽 상태를 열고, `f`/`f*` 출력 직후 `out_stream += "Q\n";`으로 닫는다.
4. **WU-09 `TextRun` 재방출 (`pdf_rewriter.cpp:6433-6449`)**:
   * 이미 `q ... Q`로 감싸져 있으므로, `q ` 직후 `!tr.clips.empty()`이면 `EmitClipLayers(tr.clips)`를 삽입한다.
5. **FU-01 `WriteTextClip` (`pdf_rewriter.cpp:6099`)**:
   * `q ` 직후, `BT ... 7 Tr ... ET` 이전에 `!tr.clips.empty()`이면 `EmitClipLayers(tr.clips)`를 삽입해 외부 프레임/셀 클립과 글리프 클립의 교집합이 유지되도록 한다.

---

### PF-02. WU-09 `z_order` 병합 재방출

#### 원인

WU-09 재방출부(`pdf_rewriter.cpp:6418-6449`)가 `all_objects`를 모두 출력한 뒤 `text_runs`를 일괄 출력하므로, `po.z_order > tr.z_order`이면서 텍스트와 겹치는 불투명 도형(예: 텍스트 위 덮개 박스, 취소선, 하이라이트 마스크)이 텍스트 아래로 역전된다.

#### 구현 지침

`all_objects`와 `text_runs`는 모두 `InterpretContent`에서 동일한 단조 증가 카운터(`next_z++`)를 기록하므로, 2-패스 루프를 투-포인터 `z_order` 오름차순 병합 루프로 교체한다.

* `size_t oi = 0, ti = 0;`으로 순회하며:
  * `oi < all_objects.size() && (ti >= text_runs.size() || all_objects[oi].z_order <= text_runs[ti].z_order)`이면 `all_objects[oi++]`를 방출한다.
  * 그렇지 않으면 `text_runs[ti++]`를 방출한다.
* 이 방식으로 원문 콘텐츠 스트림의 페인트 순서를 100% 보존하며 Z-order 역전을 구조적으로 차단한다.

---

### PF-03. FU-01 비분리 텍스트 블렌드 모드 규격 합성

#### 원인

`pdf_rewriter.cpp:6041-6058`의 `composite_text_over`는 모든 `Blend` 값에 채널별 `BlendChannel`을 호출한다. `Blend::kHue`, `kSaturation`, `kColor`, `kLuminosity`는 ISO 32000-1 Table 137의 비분리(non-separable) 3채널 블렌드 모드이므로 `BlendChannel`으로는 올바른 결과가 나오지 않는다.

#### 구현 지침

`flatten_core.cpp:872-897`과 동일한 규격 로직을 `composite_text_over`에 적용한다.

1. `composite_text_over` 내부에 비분리 판별을 추가한다:

   ```cpp
   const bool nonsep =
       (blend == Blend::kHue || blend == Blend::kSaturation ||
        blend == Blend::kColor || blend == Blend::kLuminosity);
   ```
2. `nonsep && res.size() >= 3`일 때:
   * `eff_space == Space::kCMYK`이면 상위 3채널(`C, M, Y`)을 보수 변환(`1.0 - c`) → `BlendColor(cb3, cs3, blend)` → 재반전(`1.0 - b3`)한 뒤, `res[i] = (1.0 - alpha) * bg[i] + alpha * b3[i]` (`i = 0..2`)를 적용한다. `blend == Blend::kLuminosity && res.size() >= 4`이면 K 채널은 `res[3] = (1.0 - alpha) * bg[3] + alpha * (fg.size() > 3 ? fg[3] : 0.0)`으로 합성한다.
   * `eff_space == Space::kRGB`이면 `BlendColor(cb3, cs3, blend)` 결과를 동일하게 alpha 합성한다.
3. **단일 채널 비분리 블렌드 안전 폴백**:
   * `eff_space`가 1채널(`Space::kGray`이면서 CMYK 승격 대상이 아닌 경우, 또는 `Space::kDeviceN`)인데 `tr.blend`가 비분리 모드이면 Table 137 3채널 연산이 정의되지 않는다. FU-01 진입 직전의 `plane_ok` 검사 구간에서 해당 조건을 감지해 `plane_ok = false`로 내려 네이티브 래스터화로 안전 폴백한다.

---

### PF-04. `TextRun` 별색의 프로세스 변환 일관화

#### 원인

`pdf_rewriter.cpp:5695-5699`에서 `--spot-policy convert-to-process`가 활성화된 경우 `ConvertMixedSpots(&all_objects, &objs, /*force_all=*/true)`는 `PaintObj`만 변환하고 `text_runs`는 변환하지 않는다. 따라서 WU-09 경로에 진입한 불투명 별색 텍스트가 `/DeviceCMYK` 프로세스 색으로 변환되지 않은 채 남을 수 있다.

#### 구현 지침

1. **공통 별색→프로세스 평가 헬퍼 추출 (`pdf_rewriter.cpp:1885-1930`)**:
   * `EvalSpotToProcess(int sep_fn_oid, Space alt_space, const std::vector<double>& tint_c0, const std::vector<double>& tint_c1, double tint_n, double t, std::vector<Obj>* objs, std::vector<double>* out)`를 분리한다.
   * `objs != nullptr && sep_fn_oid > 0`일 때 `EvalFunctionByOid`로 Type 0/2/3/4 함수를 정확히 평가하고, 실패 시 `c0 + (c1 - c0) * pow(t, tint_n)`으로 폴백한다. `ConvertMixedSpots`도 이 헬퍼를 호출하도록 정리한다.
2. **`TextRun` 필드 확장 (`pdf_rewriter.cpp:2053-2068, 2336-2360`)**:
   * `Space alt_space = Space::kCMYK;`, `std::vector<double> tint_c0;`, `std::vector<double> tint_c1;`, `double tint_n = 1.0;`, `int sep_fn_oid = -1;`을 추가하고 `InterpretContent`에서 `g.*` 값을 복사한다.
3. **`ConvertSpotTextRuns` 실행 (`pdf_rewriter.cpp:5695-5699`)**:
   * `spot_policy == SpotPolicy::kConvertToProcess && scrub_transparency`일 때 `ConvertMixedSpots` 직후 `text_runs`를 순회해 `tr.space == Space::kDeviceN`이고 변환 정보가 있으면 `EvalSpotToProcess`로 `tr.space = tr.alt_space`, `tr.color = proc`, `tr.spot_name.clear()`, `tr.cs_res_name.clear()`로 갱신한다.
4. **WU-09 안전 가드 (`pdf_rewriter.cpp:6311-6320`)**:
   * `spot_policy == SpotPolicy::kConvertToProcess && scrub_transparency` 상태에서 변환되지 못한 `tr.space == Space::kDeviceN` 텍스트가 남아 있으면 `all_text_clean = false`로 내려 네이티브 CMYK 래스터화로 폴백한다.

---

### PF-05. `EmitRasterImage` 간접 `/Resources` 오프셋 가드

#### 원인

`pdf_rewriter.cpp:3399-3403`에서 `/Resources` 안에 `/XObject`가 없을 때 `const size_t ins_pos = (target_res == page ? res_vs : 0) + 2;`로 삽입 위치를 계산한다. 간접 `/Resources` 객체의 `dict` 앞에 공백이나 개행이 있으면 인덱스 `0 + 2`가 `<<` 직후가 아니어서 딕셔너리가 깨질 수 있다.

#### 구현 지침

`pdf_rewriter.cpp:3399-3403`의 `else` 분기를 아래와 같이 수정한다.

```cpp
} else {
  const size_t open =
      target_res->dict.find("<<", target_res == page ? res_vs : 0);
  if (open == std::string::npos) {
    return "";
  }
  target_res->dict.insert(open + 2, " /XObject << " + xo_entry + " >> ");
}
```

---

### PF-06. 테스트 연결 및 신규 회귀 테스트 5종 추가

#### 1. `packages/pdf-flatten/test/run-tests.sh` 연결

* `# 26` 블록 직후(`937`행 뒤)에 `# 27` 항목을 추가한다:

  ```bash
  # 27. Audit fixes regression suite (tiffsep photometric, DeviceN indirect CS,
  #     indirect/inherited Resources, mixed clip dirty XObject, scrub tiling,
  #     FU-01 n-channel/nonsep text, WU-09 clips/z-order/spot-text).
  if ! python3 "$ROOT/test/audit_fixes_regression.py" "$BIN" "$ROOT/icc/ISOcoated_v2_eci.icc"; then
    echo "FAIL: audit_fixes_regression.py"
    fail=1
  fi
  ```

#### 2. `packages/pdf-flatten/test/audit_fixes_regression.py`에 Check 9\~13 추가

| Check | 대상 | 테스트 시나리오 및 검증 기준 |
| :--- | :--- | :--- |
| **Check 9** | PF-01 | WU-09 대상 페이지에 클립(`W n`, `W* n`)이 걸린 불투명 도형과 클립된 텍스트를 배치 → 출력 콘텐츠 스트림에 `W n`/`W* n` 보존 및 렌더 픽셀 검사로 클립 바깥 영역이 배경색 그대로 유지됨을 확인 |
| **Check 10** | PF-02 | WU-09 대상 페이지에서 텍스트 출력 후 그 위에 불투명 사각형(`po.z_order > tr.z_order`)을 덮어 그림 → 렌더 픽셀 검사로 사각형 영역이 텍스트를 정상적으로 가림을 확인 |
| **Check 11** | PF-03 | CMYK 및 RGB 배경 위 `/BM /Hue`, `/BM /Luminosity` 반투명 텍스트 → FU-01 평탄화 후 글리프 영역 픽셀이 ISO 32000-1 Table 137 기대값과 허용 오차 내에서 일치함을 확인 |
| **Check 12** | PF-04 | `--spot-policy convert-to-process --scrub-transparency`로 Type 0/4 Separation 별색 텍스트가 포함된 WU-09 페이지 평탄화 → 텍스트가 벡터로 유지되면서 정확한 `/DeviceCMYK` 값으로 변환되고 `/Separation` 잔존 없음을 확인 |
| **Check 13** | PF-05 | 선행 공백·개행이 포함된 간접 `/Resources` 객체(`"  \n<< /Font ... >>"`)를 가진 투명 페이지 평탄화 → `EmitRasterImage`가 `/XObject`를 정상 삽입하고 `qpdf --check` 및 렌더링이 통과함을 확인 |

## 3. 완료 검증 체크리스트

* \[ \] `packages/pdf-flatten` 빌드 경고·오류 없음 (`cmake --build`)
* \[ \] `bash packages/pdf-flatten/test/run-tests.sh` 전체 통과 (Check 1\~27, `audit_fixes_regression.py` Check 1\~13 포함)
* \[ \] `packages/pdf-renderer` 테스트 스위트 통과
* \[ \] `--scrub-transparency` 출력 전 케이스에서 금지 키(`/BM`, `/SMask`, `/Group`, `/ca`, `/CA`, `/AIS`) 및 `rg`/`RG` 미잔존 확인
* \[ \] `qpdf --check` 구조 무결성 통과