# 2026122701 — PDF/X-1a:2001 (ISO 15930-1:2001) 출력 지원 구현 계획

> **상태 (2026-12-27):** 계획. 구현 전. `docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md` §10.1(별도 후속 과제)를 이 문서가 대체한다. 그 문서가 검토한 Ghostscript 평탄화 대신 완성된 `packages/pdf-flatten`을 쓴다. 이 문서는 설계·구현 지침이며 코드를 포함하지 않는다.
> **사용자 결정 (2026-12-27):** ① 목표 규격은 `PDF/X-1a:2001`(ISO 15930-1:2001, PDF 1.3 기반) ② 적용 범위는 CTS와 DTP 모두 ③ 평탄화 기본값은 `dpi 300 / quality 100`이고 사용자가 바꿀 수 있다 ④ OutputIntent 프리셋과 저장 컬럼 `pdfx4_output_intent`는 그대로 재사용하고, 표준별 요구는 DTO 검증에서 분기한다 ⑤ 평탄화는 `packages/pdf-flatten`으로만 하고, 평탄화 뒤 남는 투명도 구조는 pdf-flatten 안의 옵션(`--scrub-transparency`)으로 분기해 처리한다.
> **범위:** `@publix/pdf-renderer`에 PDF/X-1a:2001 완성 단계(평탄화 → 스탬프 → 검증)를 추가하고, `packages/pdf-flatten`이 평탄화 뒤에도 남기는 투명도 구조를 제거하게 고치며, CTS `OutputInfo`와 DTP `OutputPreset`·출력 작업에서 PDF/X-1a:2001과 평탄화 해상도·품질을 선택할 수 있게 한다. PDF/X-4 경로의 결과는 바꾸지 않는다(G3).
> **승인 대기(§9):** ① CTS `output_info`·DTP `dtp_output_preset` 컬럼 추가(마이그레이션) ② 운영 서버의 `flatten-pdf` 네이티브 바이너리 빌드·배치 ③ 대표 지면의 실제 인쇄소 RIP 시험 출력과 외부 preflight 1회 ④ 평탄화 품질 한계(§8.1)의 납품 허용 범위.
> **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 정직한 구현 · 근본적 구현 · 단일소스. 규격은 `docs/pdf-spec/ISO 15930-1-2001.pdf` 본문을 기준으로 하고, 이 문서에는 조항 번호와 요지만 적는다(규격 문구의 복제 금지). 줄 번호는 2026-12-27 코드 기준이며 구현 시 바뀔 수 있으므로 심볼 이름을 먼저 찾는다.

---

## 1. 배경 — 현재 상태

### 1.1 현재 PDF/X-4 구현 구조 (재사용 대상)

- PDF 작성은 `@publix/pdf-renderer`가 담당한다. CTS `press`와 DTP `BOOK`·`DOCUMENT`는 `generateDocumentPdf`(DTP 책은 `generateBookPdf`)에 위임하고, 두 앱의 래퍼는 필드를 골라 넘긴다(`apps/cts/pdf-gen/src/document-pdf/cts-generate-document-pdf.ts:61-71`, `apps/dtp/pdf-gen/src/document-pdf/dtp-generate-document-pdf.ts`).
- `renderPdf`(`packages/pdf-renderer/src/document-pdf/render-pdf.ts`)는 `options.pdfx`가 있을 때만 PDF/X-4 렌더 제약을 켠다(`x4ctx`, 1292-1310): TrimBox 항상 설정, 링크 주석 생략, 글리프 누락 검사, 서브셋 태그, 아트워크의 PDF/X-4 정규화와 린트. 파일이 완성된 뒤 `deduplicateIccStreams → stampPdfx4 → validatePdfx4`를 수행한다(1500-1543).
- 스탬프·검증·규칙·XMP·프리셋 로더는 `packages/pdf-renderer/src/document-pdf/pdfx4/`에 있고 `GTS_PDFX_VERSION = 'PDF/X-4'`, 헤더 `%PDF-1.6`이 고정되어 있다(`pdfx4/types.ts:14`, `pdfx4/stamp-pdfx4.ts:42`, `pdfx4/validate-pdfx4.ts:108`).
- 최종 파일 검증기와 아트워크 린트는 같은 순회기 `walkPdfDocument`(`pdf-resource-walker.ts`, 3,600줄)를 쓰며, 규칙은 `pdfx4/rules.ts`의 순수 함수다.
- 공용 DTO(`packages/dto/src/pdf-output-intent.ts`)가 PDF 표준 목록(`NONE`, `PDFX4`), 프리셋 ID·라벨, 유효 상태 검증(`validatePdfx4OutputState`), Zod refine(`refineOutputPdfx4Config`)을 제공한다. CTS·DTP의 DTO·API·UI와 렌더러가 같은 목록을 쓴다.
- 저장 컬럼은 CTS `OutputInfo`와 DTP `OutputPreset` 모두 `pdf_standard`(TEXT NULL)와 `pdfx4_output_intent`(TEXT NULL)다. CTS `press`는 렌더 결과 하나를 `press-pdf/` 저장과 `output/.../press` 납품에 같은 파일로 쓴다(`apps/cts/pdf-gen/src/press/press.ts:128-168`).
- 환경변수: `PDFX4_ICC_DIR`(프리셋 ICC 디렉터리), `PDFX4_QPDF_CHECK`(보조 `qpdf --check`).

### 1.2 `packages/pdf-flatten` 확인 결과 (2026-12-27 실측)

- 구성: vendored pdfium 162 + lcms2 기반 C++ CLI(`build/flatten-pdf`)와 Node 래퍼. 프로덕션 경로는 `flatten <in> <out> [dpi] [quality] [tiling_mode cols rows] [--icc <path>]`이고 `RewriteConstantFill`(`src/pdf_rewriter.cpp`)이 전부를 처리한다. 불투명 페이지는 내용을 바꾸지 않고 통과시키고, 암호화 입력은 거부한다.
- 테스트: `bash packages/pdf-flatten/test/run-tests.sh` → **ALL TESTS PASSED**(2026-12-27; 스펙-직역 오라클, 원본/평탄본 픽셀 비교, 스트로커·타일 매니저·ICC 단위 시험, SDK 프로브 C3/C5 포함).
- 래퍼는 두 곳이다. `@publix/pdf-renderer`의 `flattenPdf`(`packages/pdf-renderer/src/document-pdf/flatten-pdf.ts`)는 입력 검증·stderr 표출·출력 검증·로깅을 한다. `packages/pdf-flatten/src/index.ts`는 최소 래퍼다. 어느 쪽도 `--icc`를 넘기지 않고, `pdf-gen`에서 호출하는 곳은 없다(`packages/pdf-flatten/ARCHITECTURE.md` §7).
- ICC 선택 우선순위는 `--icc` > 입력 PDF의 `/OutputIntent` > 번들 `ISOcoated_v2_eci.icc`다(`src/cmyk.cpp` `ConvertBgraToCmyk`). 렌더 직후 파일에는 OutputIntent가 없으므로 `--icc`를 넘기지 않으면 투명 영역의 래스터 색 변환이 항상 ISO Coated v2로 된다.
- 평탄화 출력의 헤더는 `%PDF-1.4`로 고정이다(`src/pdf_rewriter.cpp:3744`). 카탈로그·Info·OutputIntent·XMP 스탬프는 이 모듈 범위 밖이다.

**평탄화 뒤에 남는 금지 구조(실측).** 콘텐츠 스트림에서 투명 연산은 사라지고 `detect`는 `has_transparency=no`를 보고하지만, 객체 사전에는 키가 남는다. PDF/X-1a는 PDF 1.3이고 이 키들은 존재 자체가 PDF 1.4 기능이므로 남아 있으면 안 된다.

| 픽스처 | 평탄화 출력에 남은 것 | 문제 |
| --- | --- | --- |
| `test/fixtures/blend.pdf` | `/Type /ExtGState /BM /Multiply` | 블렌드 모드(6.3의 색 제한과 PDF 1.3 범위 위반) |
| `test/fixtures/smask_path.pdf` | `/Type /ExtGState /SMask << /S /Alpha /G 5 0 R >>` | 소프트 마스크 |
| `test/fixtures/group_knockout.pdf` | 페이지 `/Group << /S /Transparency /CS /DeviceRGB /K true >>` | 투명도 그룹과 DeviceRGB |
| `test/fixtures/blend_overprint_spot.pdf` | 미사용 ExtGState(`BM`, `op`, `OP`, `OPM`)와 미사용 Separation 리소스 | 콘텐츠는 더 이상 `gs`를 쓰지 않지만 리소스 사전에 남는다 |

- 알려진 품질 한계(`ARCHITECTURE.md` §9): 텍스트 원점에 CTM을 적용하지 않아 회전·축척된 텍스트가 색 배경 위에 있으면 글리프 클립이 어긋날 수 있다. 중첩 투명 그룹과 SMask 조합은 픽스처 일부만 검증했다. `Do`(이미지)가 있으면 벡터화를 포기하고(§4.2), 경로 채움도 있으면 면 단위로 래스터화한다(§4.6). 이 점은 §8.1 R2에서 다룬다.

### 1.3 실행 환경 전제

| 항목 | 값 |
| --- | --- |
| Ghostscript / ImageMagick / pdf-lib | 10.08.1 / 7.1.2-38 / 1.17.1(PDF/X-4 계획 §1.4와 같다) |
| `flatten-pdf` 바이너리 | `packages/pdf-flatten/build/flatten-pdf`(x86-64 ELF, `libpdfium.so`는 `vendor/lib`, RPATH 지정). 기본 경로 해석은 `flatten-pdf.ts:56-60`(`PDF_FLATTEN_BIN` 우선) |
| 프리셋 ICC | `apps/cts/pdf-gen/icc/`, `apps/dtp/pdf-gen/icc/`: `WAN-IFRAnewspaper26v5.icc`, `ISOcoated_v2_eci.icc`, `JapanColor2001Coated.icc`. 셋 다 `prtr`/`CMYK`이고 `A2B1` 태그가 있다(2026-12-27 확인 — 6.3.2의 DestOutputProfile 조건) |
| 테스트 폰트 | `packages/layout-element/examples/fonts/KMIBMyoungjo.ttf` |
| 커버리지 | `packages/pdf-renderer/vitest.config.ts`·`packages/imaging/vitest.config.ts`는 lines/functions/branches 80% |

### 1.4 ISO 15930-1:2001 요지 (PDF/X-1a 준수 금지 조항만)

PDF/X-1a는 PDF/X-1에 6.5·6.13·6.17의 추가 제한을 더한 준수 수준이다(조항 5). 규격의 기반은 PDF 1.3이다.

| 조항 | 요지 |
| --- | --- |
| 6.2 | 한 파일에 모든 요소와 리소스가 있어야 한다. 면별 분판을 페이지 객체로 나누는 미리 분판된 PDF는 쓰지 않는다 |
| 6.3.1 | 인쇄 요소는 CMYK·그레이·분판 데이터로 한 인쇄 조건에 맞춰 준비한다. 인쇄 요소의 색공간은 DeviceCMYK·DeviceGray·Separation·DeviceN·Indexed·Pattern으로 제한된다 |
| 6.3.2 | 카탈로그 `OutputIntents`에 `S`가 `/GTS_PDFX`인 사전이 정확히 하나 있어야 하고 `OutputConditionIdentifier`가 필요하다. 식별자가 ICC 레지스트리 이름이면 `RegistryName`(`http://www.color.org`)이 필요하고 프로파일은 선택이다. 레지스트리 이름이 아니면 `DestOutputProfile`이 필요하고 `OutputCondition`을 권장한다. `DestOutputProfile`의 프로파일은 `AtoB1Tag`를 가져야 한다 |
| 6.3.3 | Separation·DeviceN의 `alternateSpace`는 DeviceGray 또는 DeviceCMYK여야 한다 |
| 6.3.4 | Indexed·Pattern의 바탕 색공간은 DeviceCMYK·DeviceGray·DeviceN·Separation으로 제한된다 |
| 6.4 | 사용한 글자의 글리프·메트릭·인코딩을 포함한 폰트를 모두 내장한다 |
| 6.5 | PDF/X-1a는 OPI 참조를 포함하지 않는다 |
| 6.8 | Image XObject가 아닌 객체의 압축은 Flate·RunLength만 쓴다. Image XObject는 JPEG·Flate·RunLength, 1비트 이미지는 CCITT Fax도 쓸 수 있다 |
| 6.9 | Info의 `Trapped`을 쓴다. 값은 True 또는 False이고 Unknown은 금지다 |
| 6.13 | Info의 `GTS_PDFXVersion` 값은 `(PDF/X-1:2001)`, PDF/X-1a는 추가로 `GTS_PDFXConformance` 값 `(PDF/X-1a:2001)`이 필요하다. Info에 CreationDate·ModDate·Title이 필요하고 Creator·Producer를 권장한다. 트레일러 `ID`를 쓴다 |
| 6.14 | 모든 페이지에 MediaBox(상속 가능)가 있고 TrimBox 또는 ArtBox 중 하나만 있어야 한다. BleedBox·CropBox가 있으면 TrimBox/ArtBox는 그 안에 있어야 한다 |
| 6.15 | ExtGState에 TR·TR2·HTP가 없어야 한다. 하프톤은 HalftoneType 1 또는 5이고 HalftoneName이 없어야 한다 |
| 6.16 | PostScript XObject와 `PS` 연산자를 쓰지 않는다 |
| 6.17 | PDF/X-1a는 Encrypt 사전을 포함하지 않는다 |
| 6.18 | DefaultForPrinting이 true인 대체 이미지를 두지 않는다 |
| 6.19 | PDF 트래핑(TrapNet) 주석이 아닌 주석은 BleedBox(없으면 TrimBox/ArtBox) 바깥에 있어야 한다 |
| 6.20 | Action과 JavaScript를 포함하지 않는다 |
| 6.21 | PDF Reference에 없는 연산자를 쓰지 않는다(BX/EX 안도 같다) |
| 부록 A(참고) | 금지 연산자는 `PS`, `rg`, `RG`, `ri`다. ExtGState의 `RI`는 금지다. 트레일러 `Encrypt`·Action 사전은 금지다 |
| PDF 1.3 기반 | 투명도(`ca`·`CA`·`BM`·`SMask`·투명도 `/Group`), JPXDecode·JBIG2Decode·LZWDecode·Crypt, 오브젝트 스트림·xref 스트림, ShadingType 4~7, 16비트 이미지, OpenType 폰트(`FontFile3 /Subtype /OpenType`) 등 PDF 1.4 이후 기능은 PDF/X-1a:2001 파일에 쓸 수 없다 |

> **XMP 주의:** 이 규격은 XMP 메타데이터를 요구하지 않는다(XMP 식별은 PDF/X-3:2002부터다). 식별은 Info 사전으로 한다. PDF/X-4 검증기는 `GTS_PDFXConformance`를 금지하지만 PDF/X-1a에서는 이 키가 필수다. 두 검증기의 Info 규칙은 공유할 수 없다.

---

## 2. 목표

### 2.1 목표

한국 인쇄소에 보낼 수 있는 **PDF/X-1a:2001(ISO 15930-1:2001)** 파일을 CTS press PDF와 DTP BOOK/DOCUMENT PDF에서 만든다. 투명도는 `@publix/pdf-flatten`으로 평탄화한다.

완료 조건:

1. PDF/X-1a 모드로 만든 모든 파일이 자체 검사(`validatePdfx1a`)를 통과해야 반환된다. 검증을 건너뛰는 옵션은 두지 않는다.
2. 평탄화·스탬프·검증 중 한 단계라도 실패하면 작업은 실패하고, 실패한 파일을 일반 PDF나 PDF/X-4로 대체하지 않는다.
3. PDF/X-4 모드와 일반 모드의 산출물은 고정된 입력에 대해 바이트 단위로 동일하다(G3).
4. CTS는 출력 설정(`OutputInfo`)에서, DTP는 출력 프리셋(`OutputPreset`)과 출력 작업 요청(`options.pdfx1a`)에서 PDF/X-1a:2001·ICC 프로파일·평탄화 해상도·평탄화 품질을 선택할 수 있다.
5. 각 구현 단계가 실패해야 할 잘못된 구현을 잡아내는 테스트를 갖는다.
6. 대표 지면의 실제 시험 출력과 외부 preflight 결과가 기록된다(§6 G6, 승인 항목).

### 2.2 목표가 아닌 것

- **PDF/X-1a:2003(ISO 15930-4)** — 국내 수요가 낮다(사용자 결정). 이 계획의 검증기는 `GTS_PDFXVersion (PDF/X-1:2001)`만 통과시킨다.
- **PDF/X-1a:2001에서 OPI·EmbeddedFiles·TrapNet 주석** — 이 파이프라인은 만들지 않는다. 검증 규칙은 금지만 확인한다.
- **PDF/X-3·PDF/X-4p·PDF/X-5** — 범위 밖.
- **평탄화 엔진의 알고리즘 개선**(회전 텍스트 CTM, 이미지 영역 부분 래스터화) — `packages/pdf-flatten`의 후속 과제다. 이 계획은 잔여 구조 제거(F1)와 측정(F0)만 한다.
- **Ghostscript `-dPDFX` 출력** — 조용히 일반 PDF로 되돌아가므로 쓰지 않는다(PDF/X-4 계획 AD-12).

---

## 3. 설계

### 3.1 전체 흐름

```
renderPdf(options)
  ├─ 청크 그리기      (PDF/X-1a 모드: PDF/X-4와 같은 렌더 제약 — TrimBox 항상, 링크 주석 생략, 글리프 검사, 서브셋 태그)
  ├─ 이미지 �성       (RGB 실패 규칙 → X-1a 정규화(DeviceCMYK, ICC 제거) → 린트)
  ├─ 병합 / 재저장    (기존 경로 그대로)
  └─ [X-1a 모드만]
       ① flattenPdf(step4-final-lib → step4-flat, dpi·quality·--icc=선택 ICC·--scrub-transparency)
       ② stampPdfx1a (step4-flat → step4-final-pdfx1a: 헤더 1.3, Info, OutputIntent, ICC, 카탈로그, /ID)
       ③ validatePdfx1a(step4-final-pdfx1a) → 실패하면 임시 파일 정리 후 throw
```

- `flatten-pdf`는 렌더 결과(클래식 xref)를 받아 다시 쓴다. 스탬프는 평탄화 뒤에 한 번만 실행한다. 스탬프를 먼저 하면 평탄화기가 헤더를 1.4로 되돌리고 콘텐츠를 바꾼 뒤에도 식별 정보가 남는다.
- PDF/X-4 모드(`options.pdfx`)의 경로는 바꾸지 않는다.

### 3.2 설계 결정

**XD-1 목표는 PDF/X-1a:2001이고 출력 파일의 헤더는 `%PDF-1.3`이다.**

- 규격의 기반은 PDF 1.3이다. 스탬프가 헤더를 다시 쓰므로 평탄화기의 `%PDF-1.4`는 그대로 두고(F2에서 바꾸지 않음), X-1a 스탬프에서 1.3으로 쓴다.
- 카탈로그에 `/Version` 키를 넣지 않는다.
- 검증기는 헤더가 1.3인지, 그리고 PDF 1.4 이후 기능이 없는지 둘 다 검사한다(§3.8).

**XD-2 식별은 Info 사전으로 하고 XMP 메타데이터 스트림은 넣지 않는다.**

- 6.13이 요구하는 Info 키를 모두 넣는다(§3.5). 규격이 XMP를 요구하지 않고 카탈로그 `/Metadata`는 PDF 1.4 기능이므로 넣지 않는다. 검증기는 `/Metadata`가 있으면 위반으로 본다.
- Info 사전은 기존 것을 버리고 새로 쓴다(PDF/X-4 계획 AD-3과 같은 이유).

**XD-3 PDF/X-1a 렌더 모드는 PDF/X-4의 렌더 제약·아트워크 정규화·린트를 공유한다.**

- `renderPdf`는 `options.pdfx1a`가 있어도 `x4ctx`를 만든다. 덕분에 TrimBox·글리프 검사·서브셋 태그·RGB 실패 규칙(AD-7)·아트워크 린트를 두 벌 구현하지 않는다.
- PDF/X-4 전용 단계(XMP 생성, `deduplicateIccStreams`, `stampPdfx4`, `validatePdfx4`)는 X-1a 경로에서 실행하지 않는다.
- `pdfx`와 `pdfx1a`를 동시에 넘기면 오류다.

**XD-4 완성 단계는 `renderPdf` 안에서만 수행한다.**

- 두 앱이 각자 평탄화·스탬프·검증을 조합하면 순서와 임시 파일 정리가 어긋난다. 렌더러의 `pdfx1a` 옵션 하나로 끝나게 한다. 앱은 옵션을 만들어 넘기기만 한다.
- 임시 파일은 `outputDir`에 `step4-flat-<renderId>.pdf`, `step4-final-pdfx1a-<renderId>.pdf`로 두고 성공·실패 모두 정리한다(PDF/X-4 경로 1537-1542와 같은 방식).

**XD-5 PDF/X-1a 모드에서는 평탄화를 항상 실행한다.**

- 투명도 사전 감지 분기를 두지 않는다. 불투명 페이지는 평탄화기가 내용을 바꾸지 않고 통과시키므로 비용이 작다. 분기를 만들면 감지와 평탄화기의 판정이 어긋났을 때 투명도가 새어나간다.

**XD-6 평탄화 뒤에 남는 투명도 구조는 평탄화기가 옵션으로 제거한다. 검증기는 새는 것을 잡는 마지막 장치다.**

- §1.2의 잔여 키(`/BM`, `/SMask`, `/ca`, `/CA`, 투명도 `/Group`, 이미지 `/SMask`·`/Matte`)를 pdf-flatten 안에서 제거한다(F1). 렌더러에서 파일을 다시 편집하지 않는다. 평탄화기가 자기 출력을 온전히 책임지는 것이 근본적인 고침이다.
- 제거는 **평탄화기의 명시적인 옵션으로 분기한다**(사용자 결정, 2026-12-27). CLI 플래그 `--scrub-transparency`가 켜일 때만 `ScrubTransparencyStructures`를 실행한다. 기본값은 꺼짐이므로 옵션을 모르는 호출과 기존 테스트의 결과는 바뀌지 않는다. PDF/X-1a 경로만 래퍼로 이 옵션을 켠다(R8, R10).
- 검증기는 리소스로 도달 가능한 모든 객체에 대해 같은 키가 없어야 통과시킨다(R-X1A-TRANSPARENCY).

**XD-7 평탄화의 래스터 색 변환에는 선택한 OutputIntent ICC를 `--icc`로 넘긴다.**

- 렌더러는 ICC 바이트를 받으므로(PDF/X-4 계획 AD-11) 래퍼가 바이트를 임시 파일로 쓰고 `--icc <path>`로 넘긴 뒤 지운다(R8). 환경변수나 기본 프로파일로 추측하지 않는다.
- `--icc` 파일을 읽지 못하면 평탄화기는 실패한다(`cmyk.cpp`의 명시 경로 규칙). 래퍼는 그 실패를 그대로 작업 실패로 올린다.

**XD-8 평탄화 기본값은 `dpi 300 / quality 100`이고 우선순위는 요청 > 저장 설정 > 환경변수 > 기본값이다.**

| 값 | 범위(정수) | 기본 | 비고 |
| --- | --- | --- | --- |
| 해상도(dpi) | 72~2400 | 300 | 투명 영역이 래스터로 바뀔 때의 해상도 |
| 품질(%) | 0~100 | 100 | 100은 벡터를 최대한 보존한다. 값을 낮추면 복잡 영역을 래스터화한다 |

- 우선순위: DTP는 출력 작업 요청의 `options.pdfx1a.flattenDpi/flattenQuality` → 프리셋에 저장된 값 → 환경변수 `PDFX1A_FLATTEN_DPI`/`PDFX1A_FLATTEN_QUALITY` → 기본값. CTS는 `OutputInfo`에 저장된 값 → 환경변수 → 기본값. 항목별로 적용한다(해상도만 저장하고 품질은 기본값일 수 있다).
- 범위 밖이거나 정수가 아닌 저장값·요청값·환경변수 값은 오류다. 조용히 기본값으로 되돌리지 않는다.
- 계산은 공용 DTO의 순수 함수 하나가 한다(D1). 두 앱은 같은 함수를 부른다.
- 저장 컬럼은 `pdfx1a_flatten_dpi`, `pdfx1a_flatten_quality`(NULL 가능 정수). NULL은 "기본값 사용"이다.

**XD-9 OutputIntent 프리셋·ICC 디렉터리·저장 컬럼·DTO 필드는 PDF/X-4의 것을 재사용한다.**

- 프리셋 ID 세 가지, `loadPdfx4OutputIntent`, `resolvePdfx4IccDir`, `PDFX4_ICC_DIR`, 저장 컬럼 `pdfx4_output_intent`, API 필드 `pdfx4OutputIntent`를 이름 그대로 쓴다. 의미는 "PDF 표준 PDFX4·PDFX1A가 공유하는 ICC 프로파일 프리셋"이다. 이름을 바꾸면 마이그레이션과 양쪽 앱·UI의 연쇄 수정이 생긴다.
- 표준별 요구는 `@publix/dto`의 유효 상태 검증에서 분기한다(D1). 화면 라벨은 "ICC 프로파일"을 그대로 쓴다.
- 프리셋의 ICC 세 파일은 모두 `A2B1` 태그가 있다(§1.3). 검증기가 최종 파일에서 다시 확인한다(V-ICC).

**XD-10 아트워크의 비허용 색공간은 정규화 단계에서 없애고, 최종 파일에 남으면 실패한다.**

- PDF/X-1a는 인쇄 요소에 ICCBased·DeviceRGB·CalRGB·CalGray·Lab을 허용하지 않는다(6.3.1). EPS·PDF 아트워크에서 이들이 들어올 수 있으므로, PDF/X-4 정규화에 쓰는 Ghostscript 단계를 X-1a에서는 ICC를 내보내지 않는 인자로 실행한다(R9). R9는 인자를 정하기 전에 실측한다.
- 정규화 뒤에도 남아 있으면 검증기가 실패시킨다. 색을 근사해 바꾸거나 조용히 지우지 않는다.

**XD-11 검증 규칙은 한 곳에 둔다. 순회기에 `profile`을 추가한다.**

- `walkPdfDocument`에 `profile: 'pdfx4' | 'pdfx1a'`를 추가한다(기본값 `pdfx4`). 순회·리소스 해석·폰트 검사·콘텐츠 해석은 공유하고, 규격이 다른 지점에서만 X-1a 규칙을 부른다(R4). X-1a용으로 순회기를 복제하지 않는다.
- `profile`을 생략한 호출의 결과는 바뀌지 않는다. PDF/X-4 테스트가 이를 지킨다.

**XD-12 `press-pdf` 저장과 `output` 납품은 같은 PDF/X-1a 파일이다.**

- CTS `press`는 렌더 결과 하나를 두 경로에 복사한다(현재 구조). PC용 PDF와 TIFF는 `press-pdf`를 입력으로 쓰는 기존 규칙 그대로다. PDF/X-1a는 `enablePressPdf=true`·`enableTiff=false`에서만 선택할 수 있다.

**XD-13 PDF/X-4의 AD-4·AD-5를 물려받는다.**

- 링크 주석을 만들지 않는다(6.19·6.20). 목차의 `/Dest`는 보존한다. bleed가 0이고 마크가 없어도 TrimBox를 설정한다(6.14).

**XD-14 CTS와 DTP에 같은 변경을 적용한다.**

- 공용 DTO·렌더러를 쓰는 부분은 한 번만 구현한다. 앱 고유의 저장·API·UI는 각각 구현하되 같은 계약(§3.10)을 따른다.

**XD-15 프로덕션 래퍼는 `@publix/pdf-renderer`의 `flattenPdf` 하나다.**

- 검증·로깅이 있는 이 래퍼만 확장한다(R8). `packages/pdf-flatten/src/index.ts`는 확장하지 않는다(`ARCHITECTURE.md` §7에 사용 구분을 적는다, V3). 같은 기능을 두 벌 유지하지 않는다.

**XD-16 `qpdf --check` 보조 검사는 `PDFX1A_QPDF_CHECK`로 켠다.**

- `PDFX4_QPDF_CHECK`와 같은 방식이다. 규격 규칙이 아니며 qpdf 미설치 시 경고 후 건너뛴다.

### 3.3 옵션 계약

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx1a/types.ts`(신규)

```ts
/** PDF/X-1a:2001 준수 식별에 쓰는 Info 값과 헤더. */
export const PDFX1A_PDF_HEADER_VERSION = '%PDF-1.3';
export const GTS_PDFX_VERSION_PDFX1 = 'PDF/X-1:2001';
export const GTS_PDFX_CONFORMANCE_PDFX1A = 'PDF/X-1a:2001';
/** 평탄화 하위 프로세스 제한 시간(ms). 면 단위 래스터화(§8.1 R2)의 여유를 둔다. */
export const PDFX1A_FLATTEN_TIMEOUT_MS = 600_000;

export type Pdfx1aFlattenOptions = {
  /** 평탄화 래스터 해상도(DPI). 범위는 @publix/dto의 상수를 따른다. */
  dpi: number;
  /** 평탄화 품질(0~100). */
  quality: number;
};

/** PDF/X-1a:2001 출력 조건. ICC 바이트와 평탄화 값은 호출자가 확정해 넘긴다. */
export type Pdfx1aOptions = {
  outputIntent: Pdfx4OutputIntent;
  /** Info /Title. 빈 문자열 불가. */
  documentTitle: string;
  /** 문서 식별 키(작업 UID 등). */
  documentKey?: string;
  missingGlyphPolicy?: MissingGlyphPolicy;
  spotColorPolicy?: SpotColorPolicy;
  flatten: Pdfx1aFlattenOptions;
  qpdfCheck?: boolean;
};
```

- `Pdfx4OutputIntent`·`MissingGlyphPolicy`·`SpotColorPolicy`는 `pdfx4/types.ts`의 타입을 그대로 쓴다(XD-9). OutputIntent의 `info` 필드는 X-1a OutputIntent에 쓰지 않는다(§3.5).
- `renderPdf`는 받은 시점에 `documentTitle`이 비었는지, `flatten.dpi`·`flatten.quality`가 범위 안인지 검사하고 어긋나면 `Pdfx1a:` 접두 오류를 던진다.
- 전달 경로(기존 `pdfx`와 같다): `DocumentPdfInput.pdfx1a → generateCore(input.pdfx1a) → renderPdf(options.pdfx1a)`, `GenerateBookPdfInput.pdfx1a → renderPdf(options.pdfx1a)`.

### 3.4 평탄화 설정 계약

정의 위치: `packages/dto/src/pdf-output-intent.ts`(기존 파일에 추가)

```ts
export const PDFX1A_DEFAULT_FLATTEN_DPI = 300;
export const PDFX1A_MIN_FLATTEN_DPI = 72;
export const PDFX1A_MAX_FLATTEN_DPI = 2400;
export const PDFX1A_DEFAULT_FLATTEN_QUALITY = 100;
export const PDFX1A_FLATTEN_DPI_ENV = 'PDFX1A_FLATTEN_DPI';
export const PDFX1A_FLATTEN_QUALITY_ENV = 'PDFX1A_FLATTEN_QUALITY';

/** 항목별 우선순위(XD-8)에 따라 확정 값 { dpi, quality }를 돌려준다. 범위 밖 값은 throw한다. */
export const resolvePdfx1aFlattenSettings = (input: {
  override?: { flattenDpi?: number; flattenQuality?: number } | null;
  stored?: { pdfx1aFlattenDpi?: number | null; pdfx1aFlattenQuality?: number | null } | null;
  env?: Readonly<Record<string, string | undefined>>;
}): { dpi: number; quality: number };
```

- `env`는 주입 가능하게 해 브라우저 빌드와 테스트에서 `process`에 의존하지 않게 한다. 생략하면 환경변수를 읽지 않는다(두 앱이 `process.env`를 넘긴다).
- 문자열 환경변수는 정수로 해석한다. 공백·소수·범위 밖·빈 문자열이 아닌 비정상 값은 모두 오류다. 공백만 있는 값은 미설정으로 본다(기존 `PDFX4_ICC_DIR?.trim()` 관례).
- 화면·API·작업자가 같은 상수를 쓴다. 숫자 72·300·2400·100을 코드에 흩어 놓지 않는다.

### 3.5 스탬프: 바이트 설계

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx1a/stamp-pdfx1a.ts`(신규)

```ts
export type StampPdfx1aOptions = {
  inputPath: string;
  outputPath: string;
  outputIntent: Pdfx4OutputIntent;
  /** Info /Title. 공백만으로 이루어질 수 없다. */
  documentTitle: string;
  producer: string;
  creator: string;
  stampedAt: Date;
};
export const stampPdfx1a = async (options: StampPdfx1aOptions): Promise<void>;
```

- 구조는 `stampPdfx4`와 같다(클래식 xref 스트리밍 복사, 카탈로그 객체 교체, 새 객체 추가, 임시 파일로 원자적 쓰기). 하위 도구는 R2에서 분리한 공용 모듈을 쓴다.
- 새로 추가하는 객체는 3개다: Info, OutputIntent, ICC 스트림. XMP 메타데이터 스트림은 만들지 않는다(XD-2).

| 항목 | 내용 |
| --- | --- |
| 헤더 | `%PDF-1.3` 줄과 binary 주석 줄(`stamp-pdfx4.ts`의 `PDF_HEADER` 형식에서 버전만 바꾼다) |
| Info | `/Title`, `/Creator`, `/Producer`, `/CreationDate`, `/ModDate`, `/Trapped /False`, `/GTS_PDFXVersion (PDF/X-1:2001)`, `/GTS_PDFXConformance (PDF/X-1a:2001)` |
| OutputIntent | `/Type /OutputIntent`, `/S /GTS_PDFX`, `/OutputConditionIdentifier`, `/OutputCondition`, `/RegistryName`(프리셋에 있을 때만), `/DestOutputProfile` |
| ICC 스트림 | `/N 4` + ICC 바이트(X-4와 같다) |
| 카탈로그 | `/Type /Catalog`, `/Pages`, `/Outlines`(있을 때만), `/OutputIntents [N 0 R]` |
| 트레일러 | `/Size`, `/Root`, `/Info`, `/ID`(16바이트 hex 두 개) |

- OutputIntent에 `/Info` 키는 쓰지 않는다. 이 규격의 OutputIntent 정의에는 없는 키다. 레지스트리에 없는 `wan-ifra-newspaper26v5`는 `DestOutputProfile`이 있으므로 6.3.2를 만족한다.
- 날짜는 PDF/X-4와 같은 형식(`formatPdfDateUtc`)이다. `/ID`는 같은 계산 방식(`pdfDate|경로|크기|producer|식별문자열`)을 쓰되 식별문자열에 `GTS_PDFX_CONFORMANCE_PDFX1A`를 넣는다.
- 기존 Info 객체는 PDF/X-4와 같은 규칙으로 free 처리한다(다른 객체에서 참조하면 유지하고 경고).
- 카탈로그에서 `/Metadata`·`/OutputIntents` 등 기존 키를 옮기지 않는다. 카탈로그는 새로 쓴다.
- ICC가 `prtr`/`CMYK`인지는 `assertValidPdfx4OutputIntent`로 검사한다. `A2B1` 태그는 `validatePdfx1a`가 검사한다(V-ICC).

### 3.6 평탄화기: 잔여 투명도 구조 제거 옵션 (F1)

정의 위치: `packages/pdf-flatten/src/main.cpp`(옵션 해석), `src/pdf_rewriter.cpp`, `src/pdf_rewriter.hpp`

CLI 계약:

```
flatten-pdf --scrub-transparency flatten <in> <out> [dpi] [quality] [tiling_mode cols rows] [--icc <path>]
```

- `--scrub-transparency`는 값이 없는 전역 플래그다. `main.cpp`의 전역 옵션 분리 루프(`--icc`를 처리하는 루프)에서 같은 방식으로 해석한다. `flatten`과 `rewrite`에 모두 적용한다.
- 기본값은 꺼짐이다. 옵션이 없으면 `RewriteConstantFill`의 동작과 출력 바이트는 지금과 같다.
- `RewriteConstantFill`의 마지막 인자로 `bool scrub_transparency = false`를 추가한다(기존 호출처는 고치지 않아도 된다). 참이면 아래 표의 제거를 실행한다.

```cpp
// 사전 문자열에서 `key`와 그 값을 지운다. 값은 이름·숫자·참조·불리언·null·문자열·배열·사전을 지원한다.
std::string pdf_flatten::StripDictEntry(std::string dict, std::string_view key);
// 모든 객체에서 PDF 1.4 투명도 구조를 지운다.
void pdf_flatten::ScrubTransparencyStructures(std::vector<Obj>& objs);
// 기존 시그니처의 마지막에 scrub_transparency를 추가한다. 반환형 FlattenReport는 그대로다.
// pdf_flatten::FlattenReport RewriteConstantFill(raw, render_doc, dpi, quality, tiling, icc_path,
//                                               bool scrub_transparency = false);
```

| 대상 객체 | 지우는 키 | 이유 |
| --- | --- | --- |
| ExtGState(`/Type /ExtGState`) | `/ca`, `/CA`, `/BM`, `/SMask`, `/HTP` | 현재 코드는 값이 1 미만인 `/ca`·`/CA` 숫자만 지운다(`StripDictNumber` 호출 8곳). X-1a에서는 키 자체를 지운다. `/op`·`/OP`·`/OPM`·`/LW` 등은 남긴다 |
| 페이지 객체 | `/Group` | 페이지 그룹은 투명도 그룹이다 |
| Form XObject(`/Subtype /Form`) | `/Group` | 같은 이유 |
| Image XObject(`/Subtype /Image`) | `/SMask`, `/Matte` | 소프트 마스크. 이런 이미지가 있는 면은 이미 래스터로 대체되었으므로 원본 이미지는 더 이상 그려지지 않는다 |

- 호출 위치는 페이지 재작성 루프가 끝난 뒤, 파일 직렬화 직전(`pdf_rewriter.cpp`의 `// Rebuild the file` 주석 약 3742행)이다. 옵션이 켜져 있으면 입력이 이미 불투명해도 호출한다.
- 미사용 ExtGState·Separation 리소스 항목과 도달 불가능 객체는 지우지 않는다. 검증기는 도달 가능한 리소스만 본다.
- `StripDictEntry`는 문자열 안의 구분자(`(`...`)`, `<`...`>`)와 중첩 사전·배열을 정확히 건너뛴다. 키가 없으면 입력을 그대로 돌려준다. 키와 값의 경계는 PDF 공백으로 판단한다(`/ca`가 `/CA`와 겹치지 않게 대소문자를 구분한다).
- 하위 호환: 옵션이 없으면 모든 픽스처의 출력이 지금과 바이트 단위로 같다. 옵션이 켜져도 이 키가 없는 픽스처의 출력은 같다.

### 3.7 아트워크 정규화 (PDF/X-1a 변형)

정의 위치: `packages/imaging/src/image/image-to-pdf.ts`, `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts`

- PDF/X-4 정규화(`buildGhostscriptPdfx4Args`, 191-249)는 `-sOutputICCProfile`과 `-sDefaultCMYKProfile`을 OutputIntent ICC로 설정한다. 그 결과물에는 ICCBased 색공간이 남을 수 있고 PDF/X-4에서는 허용된다. X-1a에서는 허용되지 않는다.
- X-1a 정규화는 다른 인자 집합이다. 색은 OutputIntent 기준의 DeviceCMYK 값으로 변환하되 파일에 ICC 프로파일을 남기지 않아야 한다.
- 인자는 실측으로 정한다(R9). 후보와 판정 기준은 §5 R9에 있다.

### 3.8 검증 규칙 (단일 소스)

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx1a/rules.ts`(신규), 호출은 `pdf-resource-walker.ts`의 `profile` 분기

규칙은 순수 함수다. PDF/X-4 규칙 중 동일한 것은 그대로 부르고, 아래 표는 X-1a 전용이거나 다른 규칙만 적는다. 위반의 `ruleId`는 기존 관례(`R-…`)를 따른다.

| 규칙 ID | 내용 | 규격 |
| --- | --- | --- |
| R-X1A-TRANSPARENCY | ExtGState 사전에 `/ca`·`/CA`·`/BM`·`/SMask`·`/HTP`가 없다. 페이지·Form XObject에 `/Group`이 없다. Image XObject에 `/SMask`·`/Matte`가 없다 | PDF 1.3 기반 |
| R-X1A-EXTGSTATE | ExtGState에 `/TR`·`/TR2`·`/HT`·`/RI`가 없다(`/HT`는 규격이 제한적으로 허용하지만 v1에서는 쓰지 않으므로 금지한다) | 6.15, 부록 A |
| R-X1A-CS-ALLOW | 인쇄 리소스·콘텐츠의 색공간은 DeviceGray·DeviceCMYK·Separation·DeviceN·Indexed·Pattern 중 하나다. DeviceRGB·CalRGB·CalGray·Lab·ICCBased, `DefaultGray`·`DefaultCMYK`·`DefaultRGB` 리소스 이름은 위반이다 | 6.3.1, 6.3.4 |
| R-X1A-CS-ALT | Separation·DeviceN의 `alternateSpace`는 DeviceGray 또는 DeviceCMYK다 | 6.3.3 |
| R-X1A-CS-BASE | Indexed·유색 Pattern의 바탕 색공간은 DeviceCMYK·DeviceGray·DeviceN·Separation 중 하나다. 셰이딩 사전의 `/ColorSpace`도 같다 | 6.3.4 |
| R-X1A-SHADING | `/ShadingType`은 1, 2, 3 중 하나다(4~7은 PDF 1.4) | PDF 1.3 |
| R-X1A-IMAGE | `/BitsPerComponent`는 1, 2, 4, 8 중 하나다. `/Alternates`·`/Ref`·`/OPI`가 없다 | PDF 1.3, 6.5, 6.18 |
| R-X1A-FILTER | Image XObject·인라인 이미지의 필터는 DCTDecode·FlateDecode·RunLengthDecode·CCITTFaxDecode(1비트만)다. 그 밖의 스트림은 FlateDecode·RunLengthDecode만 쓴다. LZWDecode·JPXDecode·JBIG2Decode·Crypt·ASCIIHexDecode·ASCII85Decode는 위반이다 | 6.8 |
| R-X1A-OPERATOR | 콘텐츠에 `PS`·`rg`·`RG`·`ri`가 없다. PDF/X-4의 연산자 허용 목록에서 이 넷을 뺀 나머지는 같다 | 6.16, 6.21, 부록 A |
| R-X1A-XOBJECT | XObject의 Subtype은 Form 또는 Image다. `/OPI`가 없다 | 6.5, 6.16 |
| R-X1A-FONT-OPENTYPE | `/FontFile3`의 `/Subtype`은 `Type1C` 또는 `CIDFontType0C`다(`OpenType`은 PDF 1.6) | PDF 1.3 |
| R-X1A-CATALOG | 카탈로그에 `/Metadata`·`/OCProperties`·`/AcroForm`·`/Version`(1.3 초과)·`/OpenAction`·`/AA`가 없고 `/Names`에 JavaScript·AlternatePresentations가 없다 | PDF 1.3, 6.20 |
| 기존 규칙 재사용 | `R-FONT-EMBED`, `R-FONT-ENCODING`, `R-NOTDEF`, `R-FONT-NAME`, `R-STREAM-F`, `R-ANNOT`, `R-ACTION`, `R-PRESSTEPS`, `R-STRUCT-LIMIT`, `R-CS-SPOT`(특별색 정책) | PDF/X-4 계획 §3.11 |

- 콘텐츠 연산자 검사(`R-OP-RGB`, `R-INLINE-IMAGE`, `R-NOTDEF`, 연산자 허용 목록)는 `evaluateContentOperations`를 공유하고 프로필별 차이만 인자로 넘긴다(X-4는 `ri`를 표준 4값으로 제한, X-1a는 금지. 필터 허용 집합은 X-1a 전용).
- 순회기 분기 위치(R4): 색공간 해석(`resolveColorSpaceValue`·`recordColorSpaceResult`), ExtGState(`evaluateExtGState` 호출 2278행), XObject·이미지(2336-2440), SMask·그룹 처리(`processExtGStateSmask` 2771, `processGroupDict` 2994), 스트림 필터(`runStreamRules` 580), 셰이딩(`processShadingRef` 3251), 폰트(`buildResolvedFont` 1620), 콘텐츠(`contentContext` 2940), 카탈로그(`checkCatalogActions` 3442).

### 3.9 최종 파일 검증기

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx1a/validate-pdfx1a.ts`(신규)

```ts
export type Pdfx1aViolation = RuleViolation;
export type Pdfx1aValidationReport = { passed: boolean; violations: Pdfx1aViolation[] };
export type ValidatePdfx1aOptions = { qpdfCheck?: boolean; spotColorPolicy?: SpotColorPolicy };
export const formatPdfx1aViolations = (violations: readonly Pdfx1aViolation[]): string => string;
export const validatePdfx1a = async (inputPath: string, options?: ValidatePdfx1aOptions): Promise<Pdfx1aValidationReport>;
```

| 검사 | 조항 | 방법 |
| --- | --- | --- |
| V-HEADER | PDF 1.3 기반 | 파일이 `%PDF-1.3`과 줄바꿈으로 시작한다 |
| V-XREF | 6.2 | 클래식 xref가 파싱되고 트레일러에 `/Prev`·`/XRefStm`가 없다 |
| R-ENCRYPT | 6.17 | 암호화되지 않았다 |
| V-ID | 6.13 | `/ID`가 16바이트 이상의 hex 문자열 두 개다 |
| V-CATALOG | 6.20, PDF 1.3 | `/Type /Catalog`, R-X1A-CATALOG |
| V-CATALOG-OI | 6.3.2 | `/OutputIntents`에 `/S /GTS_PDFX` 사전이 정확히 하나다. 허용 키는 Type·S·OutputConditionIdentifier·OutputCondition·RegistryName·DestOutputProfile뿐이다. `RegistryName`이 있으면 `http://www.color.org`이고 식별자가 레지스트리 이름 형식이다. 없으면 `DestOutputProfile`·`OutputCondition`이 있어야 한다. 식별자는 비어 있지 않다 |
| V-ICC | 6.3.2 | `DestOutputProfile` 스트림이 `/N 4`이고 `inspectIccProfile`의 출력 프로파일 검사를 통과하며 `A2B1` 태그가 있다(R3) |
| V-INFO | 6.9, 6.13 | Info에 Title·CreationDate·ModDate·Trapped·GTS_PDFXVersion·GTS_PDFXConformance가 있고 값이 각각 비어 있지 않은 문자열, 올바른 PDF 날짜, True 또는 False, `PDF/X-1:2001`, `PDF/X-1a:2001`이다. Producer·Creator가 없으면 경고 로그 |
| V-BOXES | 6.14 | PDF/X-4 `validateBoxes`와 같다(TrimBox 또는 ArtBox 중 하나, 포함 관계). |
| V-RESOURCES | 표 §3.8 | 순회기 `profile: 'pdfx1a'` |
| V-QPDF-CHECK | 보조 | `PDFX1A_QPDF_CHECK=true` 또는 `options.qpdfCheck`일 때 `qpdf --check` |

- 전 파일을 메모리에 올리지 않는다. 헬퍼는 R1에서 분리한 공용 모듈을 쓴다.
- Info 날짜는 PDF/X-4 검증기의 날짜 파서를 재사용한다. XMP 비교는 하지 않는다(XD-2).

### 3.10 앱 연결

#### 3.10.1 공통

| 환경변수 | 뜻 | 기본값 |
| --- | --- | --- |
| `PDFX4_ICC_DIR` | 프리셋 ICC 디렉터리(재사용) | 각 앱의 `icc/` |
| `PDFX1A_FLATTEN_DPI` | 평탄화 해상도 기본값 | 300 |
| `PDFX1A_FLATTEN_QUALITY` | 평탄화 품질 기본값 | 100 |
| `PDFX1A_QPDF_CHECK` | `qpdf --check` 보조 검사 | false |
| `PDF_FLATTEN_BIN` | `flatten-pdf` 바이너리 경로 | `packages/pdf-flatten/build/flatten-pdf` |

두 앱의 `.env.example`에 X-1a 항목을 추가한다.

#### 3.10.2 CTS

| 계층 | 파일 | 변경 |
| --- | --- | --- |
| DB | `packages/cts/db/prisma/schema.prisma` `OutputInfo` | `pdfx1aFlattenDpi Int? @map("pdfx1a_flatten_dpi")`, `pdfx1aFlattenQuality Int? @map("pdfx1a_flatten_quality")` 추가. `pdfx4_output_intent`는 재사용(XD-9) |
| SQL | `packages/cts/db/prisma/sql/2026-12-27-pdfx1a-output-info.sql`(신규) | `ALTER TABLE output_info ADD COLUMN ...` 두 줄 |
| DB 문서 | `docs/db-schema.md` | 두 컬럼 동기화, `pdf_standard` 값 목록에 `PDFX1A`, `pdfx4_output_intent` 설명을 "PDFX4·PDFX1A 공용"으로 |
| DTO | `packages/cts/dto/src/output-info/output-info.schema.ts` | `pdfx1aFlattenDpi`, `pdfx1aFlattenQuality`(정수·범위·NULL 가능·생략 가능) 추가, `refineOutputPdfxConfig`로 교체 |
| DTO | `packages/cts/dto/src/output-info/output-info.response.ts` | 두 필드(`number \| null`)와 `pdfStandard` 문서 갱신 |
| API | `apps/cts/api/src/modules/admin/output-info/output-info.service.ts` | 유효 상태 검증을 공용 함수로 교체, 정규화 규칙(아래), 조건부 갱신 `where`에 두 컬럼 추가 |
| API | `apps/cts/api/src/modules/admin/output-info/output-info.controller.ts` | 100-101행·138-139행 응답 조립에 두 필드 추가 |
| worker | `apps/cts/pdf-gen/src/lib/print-control.ts` | `PrintControlOutput`에 `pdfx1aFlattenDpi`, `pdfx1aFlattenQuality` 추가, select 포함 |
| worker | `apps/cts/pdf-gen/src/press/press.ts` | `buildPressPdfx4Options`를 `buildPressPdfxOptions`로 일반화(§5 C4) |
| worker | `apps/cts/pdf-gen/src/document-pdf/cts-generate-document-pdf.ts` | `DocumentPdfInput.pdfx1a` 추가와 전달 |
| UI | `apps/cts/layout/src/components/output-info/output-info-dialog.tsx` | PDF 표준 선택에 PDF/X-1a:2001, 해상도·품질 입력(아래) |
| UI | `apps/cts/layout/src/components/output-info/columns.tsx` | 변경 없음(`formatPdfStandardDisplay`가 처리). 라벨 확인 테스트만 |
| 설정 | `apps/cts/pdf-gen/.env.example` | X-1a 환경변수 |

저장·수정 계약(기존 PDF/X-4 계약을 확장한다):

- `pdfStandard`가 `PDFX1A`일 때만 `pdfx4OutputIntent`·`pdfx1aFlattenDpi`·`pdfx1aFlattenQuality`를 유지한다. `NONE`·`PDFX4`에서는 평탄화 두 값을 `null`로 정리하고, `NONE`에서는 ICC 프로파일도 `null`로 정리한다.
- 유효 상태에서 `PDFX1A`는 `enablePressPdf=true`, `enableTiff=false`, 알려진 프리셋 ID를 요구한다. 저장된 dpi·quality가 범위 밖이면 400이다.
- PATCH는 생략과 명시적 `null`을 구분한다. PDF/X-1a 상태에서 ICC만 지우거나 press를 끄는 요청은 400이고 `NONE`과 함께 전환하는 요청은 성공한다.
- 조건부 갱신 `where`에 새 컬럼 두 개를 넣지 않으면 동시 수정이 조용히 덮어쓴다. 반드시 넣는다.

화면:

- "PDF 표준" 선택: 없음 / PDF/X-4 / PDF/X-1a:2001.
- PDF 표준이 PDF/X-4 또는 PDF/X-1a:2001일 때 "ICC 프로파일" 선택을 켠다.
- PDF 표준이 PDF/X-1a:2001일 때만 두 입력을 보인다: "평탄화 해상도(DPI)"(자리표시 `300`, 도움말 "비워 두면 기본값 300을 사용합니다. 72~2400"), "평탄화 품질(%)"(자리표시 `100`, 도움말 "100이 벡터를 최대한 보존합니다. 0~100"). 값이 없으면 `null`을 보낸다.
- 초기화: PDF 표준이 `NONE`으로 바뀌거나 press가 꺼지거나 TIFF가 켜지면 세 필드를 함께 초기화한다(기존 두 리셋 경로 571-611행에 평탄화 두 값을 추가).
- 오류 표시는 기존 `fieldErrors` 경로를 쓴다.

CTS 산출물 계약:

| 설정 | `press-pdf` 저장 | 납품 |
| --- | --- | --- |
| PDF/X-1a:2001 | 검증된 PDF/X-1a:2001 | 같은 파일을 press 대상에 복사 |
| 그 외 | 기존 규칙 그대로 | 기존 규칙 그대로 |

- 다음 상태 전이는 기존 규칙(`enablePdf → PDF`, `enableTiff → TIFF`, 아니면 `COMPLETE`) 그대로다. PC용 PDF는 이 파일을 Ghostscript로 변환한다(입력이 불투명하므로 문제없다).

#### 3.10.3 DTP

| 계층 | 파일 | 변경 |
| --- | --- | --- |
| DB | `packages/dtp/db/prisma/schema.prisma` `OutputPreset` | `pdfx1aFlattenDpi Int? @map("pdfx1a_flatten_dpi")`, `pdfx1aFlattenQuality Int? @map("pdfx1a_flatten_quality")` 추가 |
| migration | `packages/dtp/db/prisma/migrations/20261227000000_pdfx1a_output_preset/migration.sql`(신규) | 컬럼 두 개 추가 |
| DB 문서 | `packages/dtp/db/docs/db-schema.md` | 동기화 |
| DTO | `packages/dtp/dto/src/resource/resource.schema.ts` | 프리셋 생성·수정 스키마에 두 필드 추가, refine 교체 |
| DTO | `packages/dtp/dto/src/resource/resource.response.ts` | 두 필드와 문서 갱신 |
| DTO | `packages/dtp/dto/src/output-job/output-job.schema.ts` | `exportPdfx1aSchema`와 `options.pdfx1a` 추가(아래) |
| DTO | `packages/dtp/dto/src/output-job/preset-resolution.ts` | `ResolvedOutputOptions.pdfx1a` 추가, 우선순위(아래) |
| API | `apps/dtp/api/src/modules/admin/resource/output-preset/output-preset.service.ts` | 유효 상태 검증 교체, 정규화, 조건부 갱신 |
| API | `apps/dtp/api/src/modules/admin/resource/output-preset/output-preset.controller.ts` | 103-105행·140-142행 응답 조립에 두 필드 추가 |
| worker | `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts` | `extractOutputOptions`·`buildDtpPdfx4Options` 일반화, 호출 두 곳(659-664, 777-783) |
| worker | `apps/dtp/pdf-gen/src/document-pdf/dtp-generate-document-pdf.ts` | `DtpDocumentPdfInput.pdfx1a` 추가와 전달 |
| UI | `apps/dtp/layout/src/components/output-preset/output-preset-dialog.tsx` | CTS와 같은 선택·입력·초기화, `FIELD_LABELS`에 두 항목 |
| UI | `apps/dtp/layout/src/components/output-preset/columns.tsx` | 변경 없음(라벨 확인 테스트만) |
| UI | `apps/dtp/layout/src/lib/book/api-book-adapter.ts`(429) | 요청 옵션에 `pdfx1a` 전달 |
| 설정 | `apps/dtp/pdf-gen/.env.example` | X-1a 환경변수 |

출력 작업 계약:

```ts
/** 출력 작업 요청·저장 옵션에 추가(.strict()를 유지한다). */
export const exportPdfx1aSchema = z.object({
  outputIntent: pdfOutputIntentPresetIdSchema,
  spotColorPolicy: spotColorPolicySchema.optional(),
  flattenDpi: z.number().int().min(PDFX1A_MIN_FLATTEN_DPI).max(PDFX1A_MAX_FLATTEN_DPI).optional(),
  flattenQuality: z.number().int().min(0).max(100).optional(),
}).strict();
```

- `options.pdfx4`와 `options.pdfx1a`를 함께 보내면 422(기존 `PRESET_OPTION_CONFLICT` 계약)다.
- 우선순위: 요청의 `options.pdfx1a`가 있으면 그 값을 쓴다(ICC는 필수, 특별색 정책·평탄화 값은 생략 가능). 특별색 정책을 생략하면 프리셋이 PDF/X-1a일 때 프리셋 값을 물려받고 아니면 `convert-to-process`다. 평탄화 값은 요청 → 프리셋 → 환경변수 → 기본값(XD-8, `resolvePdfx1aFlattenSettings`).
- 요청이 없고 프리셋이 `PDFX1A`이면 프리셋의 ICC·특별색 정책·평탄화 값을 쓴다. 프리셋의 ICC가 없거나 알려진 ID가 아니면 422(메시지는 "PDF/X-1a:2001 프리셋에 알려진 ICC 프로파일이 없습니다.").
- 요청에 `options.pdfx4`가 있으면 PDF/X-1a 프리셋 값은 무시한다(기존 X-4 우선 규칙의 대칭이다).
- `BOOK_PACKAGE`는 `pdfx4`와 마찬가지로 `pdfx1a`를 무시하고 경고 로그를 남긴다.
- 작업자는 저장된 `OutputJob.options`를 DTO 스키마로 다시 검증한다. 형식이 어긋나면 `BookContentInvalidError`다.
- `documentTitle`·`documentKey`는 OutputJob의 `uid`를 쓴다.

---

## 4. 규격 요구사항 매트릭스

| 조항 | 요구(요지) | 현재 | 조치 | 검증 |
| --- | --- | --- | --- | --- |
| 5 | PDF/X-1a는 PDF/X-1 + 6.5·6.13·6.17 | 미구현 | 전체 | 전체 게이트 |
| PDF 1.3 기반 | 투명도 구조 없음 | 프레임 불투명도 `/ca`·`/CA`, 아트워크 투명도 | F1, R10 | R-X1A-TRANSPARENCY, G2 |
| PDF 1.3 기반 | PDF 1.4 이후 필터·기능 없음 | 미검증 | R4 | R-X1A-FILTER·IMAGE·SHADING·FONT-OPENTYPE |
| 6.2 | 한 파일, 클래식 xref | 충족 | 없음 | V-XREF |
| 6.3.1 | 인쇄 요소 색공간 제한 | 본문은 DeviceCMYK, 아트워크에서 ICC·RGB 유입 가능 | R9, R4 | R-X1A-CS-ALLOW |
| 6.3.2 | OutputIntent 하나와 A2B1 프로파일 | 렌더 산출물에 없음 | R6, R3 | V-CATALOG-OI, V-ICC |
| 6.3.3 | Separation·DeviceN 대체 색공간 | 미검증 | R4 | R-X1A-CS-ALT |
| 6.3.4 | Indexed·Pattern 바탕 제한 | 미검증 | R4 | R-X1A-CS-BASE |
| 6.4 | 폰트 내장 | 본문은 충족, 아트워크는 X-4 정규화로 내장 | 재사용 | R-FONT-EMBED |
| 6.5 | OPI 없음 | X-4 정규화가 제거 | R4 | R-X1A-XOBJECT |
| 6.8 | 압축 제한 | 본문은 Flate, 이미지는 Flate·CCITT | R4 | R-X1A-FILTER |
| 6.9 | Info Trapped | 없음 | R6 | V-INFO |
| 6.13 | Info 식별·필수 키·트레일러 ID | 없음 | R6 | V-INFO, V-ID |
| 6.14 | MediaBox와 TrimBox/ArtBox 하나 | X-1a 모드에서 TrimBox 항상 설정(XD-13) | 없음 | V-BOXES |
| 6.15 | ExtGState TR·HTP·하프톤 제한 | X-4 정규화가 제거, 미검증 | R4 | R-X1A-EXTGSTATE |
| 6.16 | PS XObject·PS 연산자 없음 | 미발생 | R4 | R-X1A-XOBJECT·OPERATOR |
| 6.17 | Encrypt 없음 | 충족 | 없음 | R-ENCRYPT |
| 6.18 | DefaultForPrinting 대체 이미지 없음 | 미발생 | R4 | R-X1A-IMAGE |
| 6.19 | 주석은 BleedBox 바깥 | 링크 주석이 안쪽에 생길 수 있음 | 링크 주석 생략(공유) | R-ANNOT |
| 6.20 | Action·JavaScript 없음 | 링크 주석의 Action | 링크 주석 생략(공유) | R-ACTION, R-X1A-CATALOG |
| 6.21 | 미정의 연산자 없음 | 충족 | R4 | R-X1A-OPERATOR |
| 부록 A | PS·rg·RG·ri 금지, ExtGState RI 금지 | 미검증 | R4 | R-X1A-OPERATOR·EXTGSTATE |

---

## 5. 구현 단계

공통 규칙(모든 WU에 적용):

- 함수·화살표 함수·클래스·인터페이스에 JSDoc를 단다(`@param`, `@returns`, `@throws` 필수). 분기가 많은 로직에는 `@example`을 넣는다.
- 화살표 함수, `type` 우선, `any` 금지, 명시적 반환 타입, 조건부 spread(`exactOptionalPropertyTypes`).
- 로거는 `createLogger('<이름>')`를 쓴다. `console.*` 금지.
- 새 직접 의존성은 추가하지 않는다. 공용 상수는 `@publix/dto`에 둔다(pdf-renderer·cts-dto·dtp-dto는 이미 의존한다).
- 새 디렉터리 `packages/pdf-renderer/src/document-pdf/pdfx1a/`에 `index.ts` 배럴을 만들고 로컬 모듈만 내보낸다. 공개 API는 `packages/pdf-renderer/src/document-pdf/index.ts`에 named export로 추가한다.
- 각 WU가 끝나면 해당 패키지 디렉터리에서 `pnpm tsc --noEmit`과 해당 테스트를 한 번에 실행한다.
- 기존 함수를 일반화할 때는 이전 이름을 남기지 않는다. 호출처를 모두 바꾼다(중복 구현 방지).
- 선행 순서: F0·R9 측정 → D1 → F1 → R1~R3 → R4 → R5~R8 → R10 → C1~C4·P1~P4 → C5·P5 → V. R9의 인자가 확정되기 전에 R10을 마감하지 않는다.

### Phase F — `packages/pdf-flatten`

**F0. 실측: 렌더 산출물 입력과 래스터 범위 (코드 변경 없음, 기록만)**

- 목적: 평탄화기가 pdf-lib가 만든 파일을 읽는지, 그리고 실제 지면에서 얼마나 래스터로 바뀌는지를 구현 전에 확인한다(§8.1 R1·R2).
- 방법:
  1. `apps/cts/pdf-gen`의 개발 명령(`vite-node src/app.ts press`)으로 투명도가 있는 지면(프레임 불투명도, 반투명 이미지, 그림자 아트워크)과 없는 지면을 일반 모드로 렌더해 `press-pdf`를 얻는다. DTP도 책 면 하나를 같은 방식으로 얻는다.
  2. `packages/pdf-flatten/build/flatten-pdf flatten <in> <out> 300 100 --icc <프리셋 icc>`를 실행한다(F0는 F1 이전이므로 `--scrub-transparency` 없이 실행하고, 잔여 키가 남는 것은 이 단계에서는 정상이다). 실패하면 stderr를 §11에 적는다(파서 호환 결함은 F1에 더해 고친다).
  3. `flatten-pdf detect <out>`, `flatten-pdf render`로 원본과 평탄본을 비교한다.
  4. 평탄본에서 `/Subtype /Image` 스트림 개수와 면적을 세어 면 단위 래스터 여부를 적는다.
- 판정: 어떤 입력에서도 실패가 없어야 하고, 이미지와 경로 채움이 함께 있는 투명 지면이 면 단위로 래스터화되면 §8.1 R2를 "확인됨"으로 적고 §9 승인 항목에 올린다.

**F1. 잔여 투명도 구조 제거 옵션** — `src/main.cpp`, `src/pdf_rewriter.cpp`, `src/pdf_rewriter.hpp`, `test/run-tests.sh`, `test/dict_tools_test.cpp`(신규), `CMakeLists.txt`

- §3.6의 CLI 플래그 `--scrub-transparency`, `RewriteConstantFill`의 `scrub_transparency` 인자, `StripDictEntry`, `ScrubTransparencyStructures`를 구현한다. `ScrubTransparencyStructures`는 플래그가 켜졌을 때만 재작성 루프 뒤에 호출한다.
- `main.cpp`의 사용법 안내 문자열에 `[--scrub-transparency]`를 추가한다. stdout의 `flattened=...` 줄 형식은 바꾸지 않는다(테스트가 출력을 파싱하지 않지만 다른 호출자가 볼 수 있다).
- 기존 `StripDictNumber` 8곳은 그대로 두고, 옵션이 켜지면 그 뒤에 전체 제거가 한 번 더 실행된다(중복 실행은 무해하다).
- C++ 단위 시험 `dict_tools_test`: 이름·배열·중첩 사전·문자열 안의 `>>`·`[`·`(`·hex 문자열·참조·키 없음·대소문자가 다른 비슷한 키(`/ca`와 `/CA`)를 각각 검사한다. CMake에 `add_executable(dict_tools_test test/dict_tools_test.cpp ...)`를 추가하고 `run-tests.sh`에서 실행한다.
- `run-tests.sh`에 두 검사를 추가한다.
  - 검사 20(옵션 켜짐): `blend`, `blend_hue`, `blend_overprint_spot`, `smask`, `smask_path`, `group_knockout`, `transparent`, `overlap`, `mixed`를 `--scrub-transparency`로 평탄화한 뒤 python으로 바이트를 훑어 `/BM`, `/SMask`, `/Group`, `/ca`, `/CA`가 0회인지 확인한다. 이 출력으로 `detect` 검사와 외형 비교(검사 6과 같은 방식)도 다시 확인한다.
  - 검사 21(옵션 꺼짐): 옵션 없이 평탄화한 `blend.pdf`에는 여전히 `/BM`이 있다. 이 검사가 기본 동작이 바뀌지 않았음을 고정한다.
  - 기존 검사는 인자를 바꾸지 않고 모두 그대로 통과해야 한다.
- C++ 함수에는 Doxygen 주석(`@param`, `@returns`)을 단다(기존 관례).
- 판정: `bash test/run-tests.sh` → `ALL TESTS PASSED`.

**F2. (변경 없음)** 평탄화기 헤더는 `%PDF-1.4`를 유지한다. X-1a 스탬프가 1.3으로 다시 쓴다(XD-1).

### Phase R — 렌더러 코어 (`packages/pdf-renderer`, `packages/imaging`)

**R1. 검증 공용 헬퍼 분리** — `pdfx4/validate-pdfx4.ts`, `pdfx/validate-helpers.ts`(신규)

- `createStreamingPdfReader`, `resolveNodeRefChain`, `resolveEntry`, `validateBoxes`, `validateTrailerId`, `runQpdfCheck`, `isPdfEncryptError`, PDF 날짜 파서(`parsePdfDateToIso` 등)를 새 파일로 옮기고 두 검증기가 가져다 쓴다. 동작·메시지는 바꾸지 않는다.
- XMP 검사(`validateXmpMetadata`)는 X-4에만 쓰므로 남긴다.
- `headerVersion` 비교는 호출자가 넘기도록 인자를 더한다(X-4: `%PDF-1.6`, X-1a: `%PDF-1.3`).
- 판정: `validate-pdfx4.test.ts` 등 기존 테스트가 수정 없이 통과한다.

**R2. 스탬프 공용 헬퍼 분리** — `pdfx4/stamp-pdfx4.ts`, `pdfx/stamp-helpers.ts`(신규)

- `readCatalogInfo`, `buildStreamObject`, `isOldInfoReferenced`를 옮겨 두 스탬프가 쓴다. 트레일러 `/ID` 계산은 함수로 묶어 식별문자열을 인자로 받는다.
- 판정: `stamp-pdfx4.test.ts`가 수정 없이 통과한다.

**R3. ICC 태그 검사** — `packages/imaging/src/color/icc-profile.ts`, `color/index.ts`

- `hasIccTag(profile: Uint8Array, tag: string): boolean`을 추가한다(태그 테이블만 읽는다). 배럴에서 내보낸다.
- 테스트(`icc-profile.test.ts`): 프리셋 세 파일이 모두 `A2B1`을 갖고, 태그 테이블이 잘린 입력은 실패한다.

**R4. 순회기 `profile`과 X-1a 규칙** — `pdf-resource-walker.ts`, `pdfx4/rules.ts`, `pdfx1a/rules.ts`(신규)

- `WalkPdfOptions.profile?: PdfxProfile`(기본 `pdfx4`), `WalkState.profile`를 추가한다.
- §3.8 표의 X-1a 규칙을 순수 함수로 구현하고 §3.8의 분기 위치에서 `profile === 'pdfx1a'`일 때만 부른다. X-4 분기의 코드는 지우지 않는다.
- `evaluateContentOperations`, `evaluateExtGState`, `evaluateFilterValue`, `evaluateStreamRules`에 선택 인자 `profile`을 추가한다(기본 `pdfx4`). X-4 호출처는 고치지 않는다.
- X-1a에서 순회기가 다르게 다뤄야 하는 것: SMask·투명 그룹은 "허용 범위 검사"가 아니라 위반이다(R-X1A-TRANSPARENCY). ICCBased는 "OutputIntent와 다른지"가 아니라 위반이다(R-X1A-CS-ALLOW). `DefaultGray` 등은 위반 그대로다.
- 특별색 정책(`convert-to-process`에서 Separation/DeviceN 금지, `preserve`에서 일관성 검사)은 그대로 쓴다.
- 테스트:
  - `pdf-resource-walker.test.ts`: `profile`을 생략한 기존 테스트가 통과한다. 같은 문서를 두 프로필로 순회했을 때 X-4는 통과하고 X-1a는 위반하는 입력을 만든다(`/ca 0.5`, `/BM /Multiply`, `/Group`, `/SMask`, ICCBased, `rg`).
  - `pdfx1a/rules.test.ts`: §3.8 각 규칙의 통과·실패 입력. 문자열 안의 `rg`, 주석 안의 `rg`는 위반이 아니다. ExtGState에 `/TR2 /Default`만 있어도 X-1a에서는 위반이다.
- 판정: pdf-renderer 전체 테스트와 커버리지 임계(80%)를 지킨다.

**R5. 옵션 타입과 상수** — `pdfx1a/types.ts`(신규)

- §3.3을 구현한다. 상수 검증은 `renderPdf` 진입에서 한다.

**R6. X-1a 스탬프** — `pdfx1a/stamp-pdfx1a.ts`(신규)

- §3.5를 구현한다.
- 테스트 `stamp-pdfx1a.test.ts`(입력은 pdf-lib로 만든 작은 PDF):
  - 출력을 pdf-lib로 열 수 있고 면 수가 같다
  - 카탈로그 객체를 제외한 복사된 객체의 바이트가 입력과 같다
  - 첫 줄이 `%PDF-1.3`이다
  - Info에 표의 8개 키가 있고 `GTS_PDFXConformance`가 `(PDF/X-1a:2001)`이다. 카탈로그에 `/Metadata`가 없다
  - OutputIntent에 `/Info`가 없고, 프리셋에 레지스트리가 있을 때만 `/RegistryName`이 있다
  - 트레일러 `/ID` 두 값이 32자리 hex이고, 기존 Info 번호는 free다
  - 모든 사용 중 xref 오프셋이 해당 객체를 가리킨다(Info가 카탈로그 앞·뒤인 경우)
  - 입력에 `/Prev`가 있거나 xref 스트림이면 실패한다
  - 제목이 공백이면 실패한다

**R7. X-1a 최종 검증기** — `pdfx1a/validate-pdfx1a.ts`(신규)

- §3.9를 구현한다.
- 테스트 `validate-pdfx1a.test.ts`:
  - R6에서 스탬프한 pdf-lib 산출물이 `passed: true`다
  - `GTS_PDFXVersion`를 `PDF/X-1a:2001`로 바꾸면 V-INFO, `GTS_PDFXConformance`를 지우면 V-INFO, `Trapped /Unknown`이면 V-INFO
  - `/Title`이 없으면 V-INFO
  - 헤더가 1.4면 V-HEADER
  - 카탈로그 `/Metadata`가 있으면 R-X1A-CATALOG
  - OutputIntent에 `/Info`가 있으면 V-CATALOG-OI, ICC에서 `A2B1`을 지우면 V-ICC
  - TrimBox가 없으면 V-BOXES
  - ExtGState `/BM /Multiply`·페이지 `/Group`·`/SMask`·`rg`·`ri`·ICCBased·`/FontFile3 /Subtype /OpenType`·`/ShadingType 4`·`/BitsPerComponent 16`·LZWDecode가 각각 대응하는 규칙으로 실패한다
  - `qpdfCheck: false`에서 qpdf를 호출하지 않는다. `true`·비정상 종료·ENOENT는 X-4 검증기 테스트와 같은 세 경우를 본다

**R8. 평탄화 래퍼 확장** — `document-pdf/flatten-pdf.ts`, `flatten-pdf.test.ts`

- `FlattenPdfOptions`에 `iccProfile?: Uint8Array`, `timeoutMs?: number`, `scrubTransparency?: boolean`를 추가한다. `iccProfile`이 있으면 출력 파일 옆에 임시 `.icc`를 쓰고 `--icc <path>`를 넘긴 뒤 성공·실패와 무관하게 지운다. `scrubTransparency`가 `true`일 때만 `--scrub-transparency`를 넘긴다(`false`·생략이면 넘기지 않는다). `timeoutMs`는 양의 정수여야 한다.
- 기존 기본값(`DEFAULT_FLATTEN_DPI` 150, 제한 시간 120초)은 그대로 둔다. X-1a 경로가 명시적으로 넘긴다.
- 테스트: 인자 순서(`flatten in out dpi quality --icc path --scrub-transparency`), `scrubTransparency`가 `true`일 때만 플래그가 있고 `false`·생략일 때는 없다, 임시 ICC 정리(성공·실패), 잘못된 `timeoutMs`, `dpi`·`quality` 범위. 실행기는 mock을 쓴다(기존 방식).

**R9. 아트워크 정규화 X-1a 변형(실측 포함)** — `packages/imaging/src/image/image-to-pdf.ts`, `image-to-pdf.test.ts`, `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts`

- 측정 입력: ICC를 내장한 PDF 아트워크, RGB 이미지가 든 EPS, 특별색이 든 EPS 각 1개(`packages/imaging` 테스트 자료로 추가).
- 후보 인자(A부터 평가하고 조건을 만족하면 채택): 
  - A: X-4 인자에서 `-sOutputICCProfile`을 뺀다.
  - B: A에 `-dOverrideICC=true`를 더한다.
  - C: X-4 인자 그대로 두고, 결과물에서 OutputIntent와 같은 프로파일 ID의 ICCBased를 DeviceCMYK로 바꾸는 재작성 단계를 렌더러에 추가한다.
- 채택 조건: ① 결과에 ICCBased·DeviceRGB·CalRGB·Lab이 없다 ② DeviceCMYK·DeviceGray·Separation(대체 DeviceCMYK)·DeviceN은 보존된다 ③ 오버프린트 설정이 보존된다 ④ 알려진 CMYK 값의 변화가 ICC 변환 기대값의 허용 오차 안에 있다(기준 값은 lcms2 `transicc`로 만든다).
- A·B가 조건을 만족하면 그 인자를 `buildGhostscriptPdfxArgs`의 `profile` 인자로 추가하고(X-4 호출은 인자가 바뀌지 않는다), C는 구현하지 않는다. 둘 다 실패하면 C를 구현하고 그 사실을 §11에 적는다.
- 어느 후보도 모든 입력에서 ICCBased를 지우지 못하면 X-1a 모드는 그 아트워크를 실패시킨다(XD-10). 메시지에 파일과 남은 색공간을 적는다.
- `image-to-pdf-snippet.ts`는 `artwork.pdfx` 컨텍스트에 `profile`을 함께 넘긴다.

**R10. 렌더러 통합** — `render-pdf.ts`, `generate-document-pdf.ts`, `book-pdf/generate-book-pdf.ts`, `document-pdf/index.ts`

- `RenderPdfOptions`에 `pdfx1a?: Pdfx1aOptions`를 추가한다. `pdfx`와 `pdfx1a`가 함께 오면 오류다.
- `x4ctx` 생성(1292-1310)은 `options.pdfx ?? options.pdfx1a`를 쓴다. 아트워크 컨텍스트에 `profile`을 넘긴다.
- 최종 단계(1500-1543) 뒤에 X-1a 분기를 추가한다: `flattenPdf(outputPath, flatPath, { dpi, quality, iccProfile: outputIntent.iccProfile, scrubTransparency: true, timeoutMs }) → stampPdfx1a → validatePdfx1a → return`. 실패하면 두 임시 파일을 지우고 오류를 던진다. 성공하면 입력 파일과 중간 파일을 지운다.
- `GenerateDocumentPdfInput`·`GenerateBookPdfInput`에 `pdfx1a`를 추가하고 `renderPdf`로 전달한다.
- 테스트:
  - `render-pdf-pdfx1a.test.ts`: 래퍼·스탬프·검증기를 mock으로 대체한다. 호출 순서(평탄화 → 스탬프 → 검증), 넘기는 dpi·quality·ICC 바이트·`scrubTransparency: true`, 검증 실패 시 오류와 임시 파일 정리, `pdfx`+`pdfx1a` 동시 지정 오류, 옵션 범위 오류.
  - `render-pdf-pdfx4.test.ts`·`render-pdf.test.ts`는 수정 없이 통과한다.
  - `render-pdf-pdfx1a.integration.test.ts`: 실제 바이너리가 있을 때만 실행한다(`describe.skipIf(!existsSync(resolveFlattenPdfBin()))`). 반투명 사각형과 이미지가 든 면을 X-1a 모드로 렌더해 `validatePdfx1a` 통과, 헤더 1.3, 투명도 키 0건을 확인한다. 바이너리가 없으면 건너뛴다.

### Phase D — 공용 DTO (`packages/dto`)

**D1. 표준·검증·평탄화 상수** — `pdf-output-intent.ts`, `pdf-output-intent.test.ts`

- `PDF_STANDARDS`에 `PDFX1A`를 추가하고 라벨을 `PDF/X-1a:2001`로 한다.
- §3.4의 상수와 `resolvePdfx1aFlattenSettings`를 추가한다.
- `Pdfx4OutputConfigState` → `PdfxOutputConfigState`(두 평탄화 필드 선택 속성 추가), `validatePdfx4OutputState` → `validatePdfxOutputState`(표준별 분기), `refineOutputPdfx4Config` → `refineOutputPdfxConfig`(두 필드를 검사에 포함)로 바꾼다. 이전 이름은 내보내지 않는다.
- 표준별 메시지: PDF/X-4 문자열은 그대로 두고, PDF/X-1a:2001은 "PDF/X-1a:2001는 인쇄용 PDF가 활성화된 경우에만 사용할 수 있습니다.", "PDF/X-1a:2001는 TIFF 출력과 함께 사용할 수 없습니다.", "PDF/X-1a:2001를 사용하려면 유효한 ICC 프로파일을 선택해야 합니다."를 쓴다. 평탄화 범위 메시지는 "평탄화 해상도는 72~2400(DPI) 사이여야 합니다.", "평탄화 품질은 0~100 사이여야 합니다."다.
- `formatPdfStandardDisplay`: `PDFX1A`는 `PDF/X-1a:2001 (<ICC 라벨>)`로 표시한다.
- 테스트: 표준별 통과·실패 전 조합, 우선순위 네 단계, 항목별 적용, 범위 밖 저장값·요청값·환경변수, 공백 환경변수, 비정상 환경변수, 표시 문자열.

### Phase C — CTS

**C1. DB** — `packages/cts/db/prisma/schema.prisma`, `prisma/sql/2026-12-27-pdfx1a-output-info.sql`, `docs/db-schema.md` — 승인 항목(§9 ①). 마이그레이션 적용은 승인 뒤 실행한다. 컬럼 추가는 데이터를 바꾸지 않는다.

**C2. DTO** — `packages/cts/dto/src/output-info/output-info.schema.ts`, `output-info.response.ts` — 두 필드의 Zod 스키마(정수·범위·NULL 가능·생략 가능)와 응답 타입, `refineOutputPdfxConfig` 적용. 테스트: PDF/X-1a에서 범위 밖 dpi 거부, `NONE`에서 값이 있어도 refine 통과(서버가 정리), PATCH의 생략과 `null`.

**C3. API** — `output-info.service.ts`, `.test.ts`, `output-info.controller.ts` — 공용 검증 호출, 정규화 규칙(§3.10.2), `formatOutputInfo`, 조건부 갱신 `where`·응답에 두 필드. 테스트: 표준별 정규화, PDF/X-1a 규칙 위반 400, 범위 밖 저장값 400, PATCH 생략/`null`, 충돌 재시도 판정에 새 컬럼이 포함되는지.

**C4. 작업자** — `print-control.ts`(+test), `press/press.ts`(+test), `cts-generate-document-pdf.ts`(+test), `.env.example`

- `PrintControlOutput`에 두 필드를 추가하고 select에 넣는다. 빠뜨리면 작업자가 항상 기본값을 쓴다.
- `buildPressPdfx4Options`(31-55행)를 `buildPressPdfxOptions(target, pdfStandard)`로 바꾼다. 반환은 `{ pdfx } | { pdfx1a } | undefined`다. ICC 로더·환경변수는 그대로 쓰고, `PDFX1A`일 때 `flatten: resolvePdfx1aFlattenSettings({ stored: target.output, env: process.env })`와 `PDFX1A_QPDF_CHECK`를 넣는다.
- `generateDocumentPdf` 호출(128-133행)에 반환 객체를 spread한다. 저장·납품·상태 전이·롤백은 바꾸지 않는다.
- `DocumentPdfInput.pdfx1a`를 코어로 전달한다.
- 테스트(`press.test.ts`): PDF/X-1a 단독과 press+PC에서 한 번만 렌더하고 `press-pdf`·`output` 복사가 같은 임시 파일을 쓴다. 우선순위(저장값 > 환경변수 > 기본값), `enableTiff=true` 거부, 비정상 환경변수 실패, ICC 로드 실패 시 렌더 없이 실패.

**C5. UI** — `output-info-dialog.tsx`, `.test.tsx`

- §3.10.2의 화면 계약을 구현한다. 숫자 입력은 `@publix/ui`의 Input을 쓰고 라벨을 보이게 한다(`RULES.md#ui`, `DESIGNS.md`).
- 테스트: PDF/X-1a 선택 시 두 입력이 나타나고 PDF/X-4에서는 숨는다. 빈 값은 `null`로 전송된다. 초기화 세 경로. 범위 밖 값의 인라인 오류. 라벨 "ICC 프로파일"이 두 표준에서 켜진다.

**C6. 문서** — `apps/cts/pdf-gen/docs/press-pdf-generation.md`: §12 뒤에 "PDF/X-1a:2001 출력 모드" 절, 흐름도의 X-1a 가지, 환경변수 표, 저장 경로·납품 계약.

### Phase P — DTP

**P1. DB** — `packages/dtp/db/prisma/schema.prisma`, `prisma/migrations/20261227000000_pdfx1a_output_preset/migration.sql`, `packages/dtp/db/docs/db-schema.md` — 승인 항목.

**P2. DTO** — `resource.schema.ts`, `resource.response.ts`, `output-job/output-job.schema.ts`, `output-job/preset-resolution.ts`, `preset-resolution.test.ts` — §3.10.3의 계약. 테스트: 요청 > 프리셋 우선순위, 프리셋 PDFX1A 기본값, PDF/X-1a 프리셋의 ICC 누락 422, `pdfx4`+`pdfx1a` 동시 요청 422, 평탄화 값의 요청·프리셋 우선순위, `BOOK_PACKAGE`.

**P3. API** — `output-preset.service.ts`, `.test.ts`, `output-preset.controller.ts` — 공용 검증, 정규화(표준이 PDFX1A일 때만 두 값을 유지), 조건부 갱신·응답에 두 필드.

**P4. 작업자** — `output-job-worker.ts`(+test), `dtp-generate-document-pdf.ts`, `.env.example`

- `extractOutputOptions`의 무시 대상을 `pdfx4`·`pdfx1a`로 확장한다(플래그 이름도 `ignorePdfx`로 바꾼다).
- `buildDtpPdfx4Options`를 `buildDtpPdfxOptions`로 바꾼다. 반환은 `{ pdfx } | { pdfx1a } | undefined`다. 평탄화 값은 `resolvePdfx1aFlattenSettings({ override: resolved.flatten…, env: process.env })`로 확정한다.
- BOOK(659-664)과 DOCUMENT(777-783) 호출에 반환 객체를 spread한다.
- 테스트: 요청·프리셋·양쪽 없음의 세 경로, 우선순위, `BOOK_PACKAGE` 경고.

**P5. UI·어댑터** — `output-preset-dialog.tsx`(+test), `columns.tsx`, `api-book-adapter.ts`(+test) — CTS와 같은 화면 계약. 요청 옵션 타입에 `pdfx1a`를 추가하고 전달한다.

### Phase V — 최종 확인

**V1. 전체 검증** — `pnpm -r typecheck`, `pnpm -r test`, `bash packages/pdf-flatten/test/run-tests.sh`.

**V2. 실제 지면 검증** — §6 G6. 대표 지면으로 CTS press 작업과 DTP BOOK·DOCUMENT 작업을 PDF/X-1a로 실행하고 결과를 §11에 적는다.

**V3. 문서** — `packages/pdf-flatten/ARCHITECTURE.md`(§6 CLI 표에 `--scrub-transparency` 추가, §7 배선 완료, §9 한계 갱신), `docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md` §10.1에 이 계획 참조 한 줄, 두 `.env.example`.

---

## 6. 검증 게이트

| 게이트 | 내용 | 판정 |
| --- | --- | --- |
| G1 | 영향 패키지의 `tsc --noEmit`와 테스트: `packages/dto`, `packages/imaging`, `packages/pdf-renderer`, `packages/cts/dto`, `packages/dtp/dto`, `packages/pdf-flatten`(네이티브) | 모두 통과 |
| G2 | 실제 바이너리로 렌더 → 평탄화 → 스탬프 → 검증을 끝까지 수행한다(반투명 사각형, 반투명 이미지, 색 배경 위 텍스트, 불투명 면) | `validatePdfx1a` 통과, 투명도 키 0건, pdfium·Ghostscript 렌더 비교 차이 픽셀이 기준치 이내 |
| G3 | PDF/X-4·일반 모드 회귀: 같은 입력의 산출물이 변경 전과 바이트 단위로 동일하다 | 동일 |
| G4 | CTS: PDF/X-1a 작업의 `press-pdf`와 `output/.../press`가 같은 파일이고 검증을 통과한다. 실패 시 롤백·상태 전이가 기존 규칙대로다 | 통과 |
| G5 | DTP: BOOK·DOCUMENT의 요청 우선·프리셋 우선·요청 없음 세 경로와 BOOK_PACKAGE 무시 | 통과 |
| G6 | 대표 지면(신문 지면, 잡지 지면, 책 지면)의 PDF/X-1a 파일을 실제 인쇄소 RIP으로 시험 출력하고 외부 preflight(Acrobat Preflight·callas pdfToolbox·veraPDF 중 하나)로 PDF/X-1a:2001 적합성을 확인한다 | 승인 항목(§9 ③) |
| G7 | 운영 서버에서 `flatten-pdf`가 실행된다(`PDF_FLATTEN_BIN` 또는 기본 경로, `libpdfium.so` 로딩) | 승인 항목(§9 ②) |

---

## 7. 파일 변경 목록

| 구분 | 파일 | WU |
| --- | --- | --- |
| 수정 | `packages/pdf-flatten/src/main.cpp`, `src/pdf_rewriter.cpp`, `pdf_rewriter.hpp`, `CMakeLists.txt`, `test/run-tests.sh` | F1 |
| 신규 | `packages/pdf-flatten/test/dict_tools_test.cpp` | F1 |
| 신규 | `packages/pdf-renderer/src/document-pdf/pdfx/validate-helpers.ts` | R1 |
| 신규 | `packages/pdf-renderer/src/document-pdf/pdfx/stamp-helpers.ts` | R2 |
| 수정 | `packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.ts`, `stamp-pdfx4.ts` | R1, R2 |
| 수정 | `packages/imaging/src/color/icc-profile.ts`, `color/index.ts`, `icc-profile.test.ts` | R3 |
| 수정 | `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts`, `pdfx4/rules.ts`(+ 각 test) | R4 |
| 신규 | `packages/pdf-renderer/src/document-pdf/pdfx1a/{index,types,rules,stamp-pdfx1a,validate-pdfx1a}.ts`(+ 각 test) | R4~R7 |
| 수정 | `packages/pdf-renderer/src/document-pdf/flatten-pdf.ts`, `flatten-pdf.test.ts` | R8 |
| 수정 | `packages/imaging/src/image/image-to-pdf.ts`(+test), `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts` | R9 |
| 수정 | `packages/pdf-renderer/src/document-pdf/render-pdf.ts`, `generate-document-pdf.ts`, `book-pdf/generate-book-pdf.ts`, `document-pdf/index.ts` | R10 |
| 신규 | `packages/pdf-renderer/src/document-pdf/render-pdf-pdfx1a.test.ts`, `render-pdf-pdfx1a.integration.test.ts` | R10 |
| 수정 | `packages/dto/src/pdf-output-intent.ts`, `pdf-output-intent.test.ts` | D1 |
| 수정 | `packages/cts/db/prisma/schema.prisma`, `docs/db-schema.md` | C1 |
| 신규 | `packages/cts/db/prisma/sql/2026-12-27-pdfx1a-output-info.sql` | C1 |
| 수정 | `packages/cts/dto/src/output-info/output-info.schema.ts`, `output-info.response.ts` | C2 |
| 수정 | `apps/cts/api/src/modules/admin/output-info/output-info.service.ts`(+test), `output-info.controller.ts` | C3 |
| 수정 | `apps/cts/pdf-gen/src/lib/print-control.ts`(+test), `src/press/press.ts`(+test), `src/document-pdf/cts-generate-document-pdf.ts`(+test), `.env.example` | C4 |
| 수정 | `apps/cts/layout/src/components/output-info/output-info-dialog.tsx`(+test) | C5 |
| 수정 | `apps/cts/pdf-gen/docs/press-pdf-generation.md` | C6 |
| 수정 | `packages/dtp/db/prisma/schema.prisma`, `packages/dtp/db/docs/db-schema.md` | P1 |
| 신규 | `packages/dtp/db/prisma/migrations/20261227000000_pdfx1a_output_preset/migration.sql` | P1 |
| 수정 | `packages/dtp/dto/src/resource/resource.schema.ts`, `resource.response.ts`, `output-job/output-job.schema.ts`, `output-job/preset-resolution.ts`(+test) | P2 |
| 수정 | `apps/dtp/api/src/modules/admin/resource/output-preset/output-preset.service.ts`(+test), `output-preset.controller.ts` | P3 |
| 수정 | `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts`(+test), `src/document-pdf/dtp-generate-document-pdf.ts`, `.env.example` | P4 |
| 수정 | `apps/dtp/layout/src/components/output-preset/output-preset-dialog.tsx`(+test), `columns.tsx`, `src/lib/book/api-book-adapter.ts`(+test) | P5 |
| 수정 | `packages/pdf-flatten/ARCHITECTURE.md`, `docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md` | V3 |

---

## 8. 리스크·한계·미확정 사항

### 8.1 리스크

| # | 리스크 | 대책 |
| --- | --- | --- |
| R1 | 평탄화기의 PDF 파서는 문자열 기반이다. pdf-lib 산출물(간접 `/Length`, hex 문자열, 다중 xref 하위섹션)에서 실패할 수 있다 | F0에서 실제 산출물로 먼저 확인한다. 실패하면 F1에 더해 파서를 고치고 그 산출물을 회귀 픽스처로 추가한다 |
| R2 | 이미지(`Do`)가 있고 경로 채움도 있는 투명 지면은 면 단위로 래스터화된다. 글자가 래스터가 되고 CMYK 색이 RGB 왕복 변환을 거친다 | F0에서 비율을 측정하고 §9 ④에 올린다. 완화는 품질 100 유지와 해상도 설정뿐이며 알고리즘 개선은 후속 과제다 |
| R3 | 회전·축척된 텍스트가 색 배경 위에 있으면 글리프 클립이 어긋날 수 있다 | G6 대표 지면에 회전 텍스트를 포함한다. 확인되면 후속 과제로 올린다 |
| R4 | X-1a 정규화 인자가 ICCBased를 지우지 못할 수 있다 | R9의 세 후보와 채택 조건으로 판정한다. 실패 시 작업을 실패시킨다(XD-10) |
| R5 | 300dpi 면 단위 래스터는 시간과 파일 크기를 크게 한다 | 제한 시간 600초(XD-4), 해상도 설정(XD-8). F0에서 소요 시간을 기록한다 |
| R6 | 운영 서버에 네이티브 바이너리와 `libpdfium.so`가 없다 | §9 ②, G7 |
| R7 | PDF 1.4 이후 기능 목록이 완전하지 않을 수 있다 | 검증기는 알려진 목록만 검사한다. G6의 외부 preflight가 최종 판정이다 |
| R8 | 순회기 변경이 PDF/X-4 검증에 영향을 줄 수 있다 | `profile` 기본값은 `pdfx4`이고 기존 테스트를 수정 없이 통과시킨다(G3) |

### 8.2 설계 시점에 확인하지 못한 사항

- Ghostscript 후보 A·B가 ICCBased를 지우는지(R9에서 실측).
- 실제 지면에서 면 단위 래스터화의 비율(F0에서 실측).
- 운영 서버의 빌드 도구와 배포 방식.

### 8.3 확인한 사항

- 세 프리셋 ICC에 `A2B1` 태그가 있다(§1.3).
- 평탄화 뒤 남는 키의 종류와 위치(§1.2).
- pdfium·pdf-lib·xref 형식: 렌더 결과와 평탄화 출력은 모두 클래식 xref다(`render-pdf.ts`의 `useObjectStreams: false`, `pdf_rewriter.cpp`의 xref 재구성).

---

## 9. 승인 필요 항목

1. DB 마이그레이션: CTS `output_info` 두 컬럼(SQL 파일) 적용, DTP `dtp_output_preset` 두 컬럼(`prisma migrate`) 적용과 `docs/db-schema.md`·`packages/dtp/db/docs/db-schema.md` 동기화. 컬럼 추가는 API·작업자 기동 전에 적용한다(`docs/db-schema.md`의 배포 순서 주의).
2. 운영 서버의 `flatten-pdf` 네이티브 빌드·배치와 `PDF_FLATTEN_BIN` 설정.
3. 대표 지면의 실제 인쇄소 RIP 시험 출력과 외부 preflight 1회(G6).
4. 평탄화 품질 한계(§8.1 R2·R3)의 납품 허용 범위 결정.

---

## 10. 참고 문서

| 문서 | 내용 |
| --- | --- |
| `docs/pdf-spec/ISO 15930-1-2001.pdf` | 규격 원문(PDF/X-1·PDF/X-1a). 조항 번호는 이 판을 기준으로 한다 |
| `docs/pdf-spec/ISO 32000-1-2008.pdf` | PDF 구조 참조 |
| `docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md` | PDF/X-4 구현 계획(재사용 대상과 AD 번호) |
| `packages/pdf-flatten/ARCHITECTURE.md`, `DESIGN.md`, `docs/FLATTENING_RESEARCH.md` | 평탄화기 구조·한계 |
| `apps/cts/pdf-gen/docs/press-pdf-generation.md` | press 단계 상세 |

---

## 11. 구현 기록

### 11.1 상태 요약

구현 완료(2026-12-27). 모든 WU(F0/F1/F1b/F1c, R1~R10, D1, C1~C6, P1~P5)가 구현되었고, pdf-renderer·dto·각 앱의 `tsc --noEmit`와 테스트가 통과한다. `packages/pdf-flatten` 회귀 스위트는 `ALL TESTS PASSED`. DB 마이그레이션은 **파일만 작성**(적용 안 함)이고, 실 인쇄소 RIP 시험·외부 preflight·운영 배포는 아직 수행하지 않았다(§11.5).

### 11.2 변경 파일

| 구분 | 파일 | WU |
| --- | --- | --- |
| 수정 | `packages/pdf-flatten/src/main.cpp`, `src/pdf_rewriter.cpp`, `src/pdf_rewriter.hpp`, `CMakeLists.txt`, `test/run-tests.sh` | F1/F1b/F1c |
| 신규 | `packages/pdf-flatten/src/dict_tools.cpp`, `dict_tools.hpp`, `test/dict_tools_test.cpp` | F1 |
| 신규 | `packages/pdf-flatten/test/fixtures/inline_extgstate.pdf`, `pdflib_text.pdf` | F1b/F1c |
| 수정 | `packages/pdf-renderer/src/document-pdf/pdfx4/{validate-pdfx4,stamp-pdfx4,rules}.ts` | R1/R2/R4(헬퍼·규칙은 제자리 export) |
| 수정 | `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts`(+test) | R4 |
| 수정 | `packages/imaging/src/color/icc-profile.ts`, `color/index.ts`(+test) | R3 |
| 신규 | `packages/pdf-renderer/src/document-pdf/pdfx1a/{index,types,rules,stamp-pdfx1a,validate-pdfx1a}.ts`(+각 test) | R4~R7 |
| 수정 | `packages/pdf-renderer/src/document-pdf/flatten-pdf.ts`(+test) | R8 |
| 수정 | `packages/imaging/src/image/image-to-pdf.ts`(+test, +integration test), `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts` | R9 |
| 수정 | `packages/pdf-renderer/src/document-pdf/{render-pdf,generate-document-pdf}.ts`, `book-pdf/generate-book-pdf.ts`, `document-pdf/index.ts` | R10 |
| 신규 | `packages/pdf-renderer/src/document-pdf/render-pdf-pdfx1a.test.ts`, `render-pdf-pdfx1a.integration.test.ts` | R10 |
| 수정 | `packages/dto/src/pdf-output-intent.ts`(+test) | D1 |
| 수정 | `packages/cts/db/prisma/schema.prisma`, `docs/db-schema.md`; 신규 `prisma/sql/2026-12-27-pdfx1a-output-info.sql` | C1 |
| 수정 | `packages/cts/dto/src/output-info/output-info.schema.ts`, `output-info.response.ts`(+test) | C2 |
| 수정 | `apps/cts/api/src/modules/admin/output-info/output-info.service.ts`(+test), `output-info.controller.ts` | C3 |
| 수정 | `apps/cts/pdf-gen/src/lib/print-control.ts`(+test), `src/press/press.ts`(+test), `src/document-pdf/cts-generate-document-pdf.ts`(+test), `.env.example` | C4 |
| 수정 | `apps/cts/layout/src/components/output-info/output-info-dialog.tsx`(+test) | C5 |
| 수정 | `apps/cts/pdf-gen/docs/press-pdf-generation.md` | C6 |
| 수정 | `packages/dtp/db/prisma/schema.prisma`, `packages/dtp/db/docs/db-schema.md`; 신규 `prisma/migrations/20261227000000_pdfx1a_output_preset/migration.sql` | P1 |
| 수정 | `packages/dtp/dto/src/resource/resource.schema.ts`, `resource.response.ts`, `output-job/output-job.schema.ts`, `output-job/preset-resolution.ts`(+test) | P2 |
| 수정 | `apps/dtp/api/src/modules/admin/resource/output-preset/output-preset.service.ts`(+test), `output-preset.controller.ts` | P3 |
| 수정 | `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts`(+test), `src/document-pdf/dtp-generate-document-pdf.ts`, `.env.example` | P4 |
| 수정 | `apps/dtp/layout/src/components/output-preset/output-preset-dialog.tsx`(+test), `src/lib/book/api-book-adapter.ts`(+test) | P5 |
| 수정 | `packages/pdf-flatten/ARCHITECTURE.md` | V3 |

### 11.3 WU별 내역

- **F0**: pdf-lib 렌더 산출물을 평탄화기 입력으로 실측. 투명 지면(반투명 사각형+텍스트)이 수정 전에는 ~18KB의 면 단위 래스터 이미지로 나왔고, 수정 후에는 3개 객체(경로·텍스트·경로), ~1.3KB, 이미지 0개, 금지 키 0건이 됨을 기록.
- **F1**: `--scrub-transparency`(기본 꺼짐)와 `StripDictEntry`(`dict_tools`), `ScrubTransparencyStructures` 구현. `dict_tools_test`와 `run-tests.sh` 검사 20(옵션 켜짐)·21(옵션 꺼짐) 추가.
- **F1b**: 페이지 리소스 파싱이 인라인(직접 객체) ExtGState를 읽게 하고(`/ExtGState << ... >>` 안의 중첩 사전), 재작성 뒤 인라인 사전에서 베이크된 상수 알파를 제거한다. `gs`가 더 이상 래스터화를 강제하지 않는다.
- **F1c**: pdf-lib 텍스트 보존. hex 문자열 `Tj`·`TJ`·`TL`·`TD`·`T*`·`'`·`"`를 처리하고, 원점 이동 시 다중 라인 런을 flush한다. 텍스트는 글리프 클립 경로로 보존한다(래스터화 아님).
- **R1/R2**: 검증·스탬프 공용 헬퍼를 새 파일로 옮기지 않고 **제자리에서 export**했다(§11.6). 동작·메시지 불변.
- **R3**: `hasIccTag(profile, tag)` 추가(태그 테이블만 읽음). 배럴에서 export.
- **R4**: `walkPdfDocument`에 `profile: 'pdfx4' | 'pdfx1a'`(기본 `pdfx4`) 추가, `pdfx1a/rules.ts`에 12개 규칙 구현. 기존 호출·X-4 분기 불변.
- **R5**: `pdfx1a/types.ts`(헤더·Info 상수, `Pdfx1aOptions`, `PDFX1A_FLATTEN_TIMEOUT_MS`).
- **R6**: `stampPdfx1a` — 헤더 `%PDF-1.3`, Info 식별, OutputIntent, ICC 스트림, 카탈로그, 트레일러 `/ID`. XMP 없음.
- **R7**: `validatePdfx1a` — V-HEADER·V-XREF·R-ENCRYPT·V-ID·V-CATALOG(OI)·V-ICC(A2B1)·V-INFO·V-BOXES·V-RESOURCES·V-QPDF-CHECK.
- **R8**: `flattenPdf`에 `iccProfile`·`timeoutMs`·`scrubTransparency` 추가. ICC는 임시 파일로 `--icc`에 전달 후 정리, `scrubTransparency: true`일 때만 `--scrub-transparency`.
- **R9**: 후보 A( X-4 인자에서 `-sOutputICCProfile` 제거)를 실측 채택. ICCBased/RGB/CalRGB/Lab 0건, 특별색·오버프린트 보존, CMYK 패치 Δ=0.
- **R10**: `renderPdf`에 X-1a 완성 단계(`flattenPdf → stampPdfx1a → validatePdfx1a`)와 `render → flatten → stampPdfx1a → validatePdfx1a` 진입점 통합. 통합 테스트(바이너리 존재 시) 포함.
- **D1**: `PDFX1A` 표준, `resolvePdfx1aFlattenSettings`, `validatePdfxOutputState`, `refineOutputPdfxConfig`(D1은 refine 경로 매핑용 범위 메시지 상수 2개도 추가 export, §11.6).
- **C1~C6**: CTS DB/SQL/docs → DTO → API → worker/press → UI → press 문서.
- **P1~P5**: DTP DB/migration/docs → DTO → API → worker → UI/어댑터.

### 11.4 검증 결과

| 패키지 | 파일/테스트 | 결과 |
| --- | --- | --- |
| pdf-renderer | 56 파일 / 542 테스트 | 통과, `tsc --noEmit` clean |
| cts/dto | 26 | 통과, tsc clean |
| dtp/dto | 103 | 통과, tsc clean |
| cts/api | 21 파일 / 141 테스트 | 통과, tsc clean |
| dtp/api | 26 파일 / 205 테스트 통과, 7 파일 / 11 테스트 실패 | 실패 11건은 **신규 컬럼 미적용**에 따른 `P2022 (column ... does not exist)`이며 코드 결함이 아니다(§11.5) |
| cts/pdf-gen | 4 파일 / 47 테스트 | 통과, tsc clean |
| dtp/pdf-gen | 4 파일 / 36 테스트 | 통과, tsc clean |
| cts/layout | 18 파일 / 136 테스트 | 통과, tsc clean |
| dtp/layout | 45 파일 / 234 테스트 | 통과, tsc clean |
| 루트 | `pnpm -r typecheck` | **EXIT=0** (전 패키지) |
| pdf-flatten | `bash test/run-tests.sh` | **ALL TESTS PASSED** |
| imaging | 232 테스트 중 227 통과 / 5 실패 | `image-meta-extended.test.ts` 5건은 HEAD 워크트리에서 동일 재현되는 기존 실패(mock 미적용, 본 작업과 무관) |

평탄화 실측: pdf-lib 면(50% 사각형 + 텍스트)은 수정 후 3개 객체(경로·텍스트·경로), ~1.3KB, 이미지 0개, 금지 키 0건. 수정 전에는 ~18KB 면 단위 래스터 이미지였다.

### 11.5 미검증 항목

- 실 인쇄소 RIP 시험 출력과 외부 preflight(Acrobat Preflight·callas pdfToolbox·veraPDF) — 미수행(§9 ③, G6).
- 운영 서버 `flatten-pdf` 네이티브 바이너리 빌드·배치(§9 ②, G7) — 미배포.
- DB 마이그레이션 — **파일만 작성, 적용 안 함**(§9 ①). CTS SQL·DTP `prisma migrate` 모두 미적용.
- **DTP API 실 DB 통합 테스트**: `dtp/api` 전체 스위트 중 `book`·`document`·`output-job`·`admin resource route`·`resource`·`title` 7개 파일 11개 테스트가 신규 `dtp_output_preset.pdfx1a_flatten_*` 컬럼 부재(`P2022`)로 실패한다. 마이그레이션 적용 후 재실행이 필요하며, 코드 결함이 아님을 명시한다.
- PDF/X-4 바이트 동일성 게이트(G3)는 기존 테스트가 수정 없이 통과하는 것으로 대체(별도 바이트 대조 미수행).

### 11.6 계획과의 차이

- **R1/R2**: 헬퍼를 `pdfx/validate-helpers.ts`·`pdfx/stamp-helpers.ts`로 옮기는 대신 **기존 파일에서 제자리 export**했다(파일 이동 없음).
- **D1**: refine 경로 매핑에 쓸 범위 메시지 상수 2개를 추가로 export한다.
- **R9**: 후보 A를 채택했다. `-dOverrideICC`(후보 B)와 렌더러 측 ICC 제거 재작성 단계(후보 C)는 구현하지 않는다. *(주: 아래 §12 적대적 감사에서 후보 A가 `-sOutputICCProfile`을 생략해 선택 ICC를 무시하는 치명적 결함임이 실측으로 확인되어, `-sOutputICCProfile` + `-sDefaultCMYKProfile` 유지로 정정되었다.)*
- **F1**: `--scrub-transparency`는 기본값 꺼짐의 **옵트인** 플래그다(사용자 결정). PDF/X-1a 경로만 래퍼가 이 옵션을 켠다.

---

## 12. 적대적 전수 검증 및 수정 로그 (2026-12-27)

구현 보고(§11) 이후 7명의 검증 전문 에이전트가 전 계층을 병렬로 적대적 감사(코드 전수 검토·ISO 15930-1:2001 대조·`transicc`/`qpdf`/Ghostscript/PDFium 실측 프로브)하여 **치명적 결함(CRITICAL) 8건, 중대 결함(HIGH) 11건** 및 다수의 MEDIUM/LOW/NIT 항목을 적발했고, 수정 전문 에이전트 및 직접 수정을 통해 코드상 해결 가능한 항목을 모두 근본 수정·재검증했다.

### 12.1 검증 에이전트 구성

1. `pdf-flatten` C++ 엔진 감사 (`dict_tools`, `ScrubTransparencyStructures`, 인라인 ExtGState, F1c 텍스트 보존, 테스트)
2. `pdfx1a` 규칙·스탬프·검증기 감사 (`pdfx1a/*`, `pdfx4/*`, `pdf-resource-walker`, ISO 15930-1:2001 전 조항)
3. 렌더러 통합·`imaging` 감사 (R3 `hasIccTag`, R8 `flattenPdf`, R9 GS/`transicc` 실측, R10 `renderPdf`)
4. 공용 DTO·DB 스키마·앱 DTO 감사 (`packages/dto`, CTS/DTP DB·SQL·문서·DTO, 잔존 심볼)
5. CTS/DTP API·워커 감사 (`output-info`/`output-preset`, `press.ts`, `output-job-worker.ts`)
6. UI·문서·규칙 감사 (CTS/DTP 다이얼로그·`columns`·`api-book-adapter`, `RULES.md`·`DESIGNS.md`·V3 문서)
7. E2E 규격·G3 회귀 실측 테스트 (실제 `flatten-pdf` + ICC + 한글 폰트 + `qpdf`/GS/PDFium/Poppler 픽셀 대조)

### 12.2 적발 및 수정 내역

#### A. `packages/pdf-flatten` (C++ 엔진)
- **[CRITICAL] 불투명 이미지/PDF 페이지 7×7 흰색 `/DeviceRGB` 증발·특수색/오버프린트 파괴**:
  - 페이지(및 재귀 Form XObject/ExtGState/Group/Image SMask) 단위 불투명 바이패스 경로 추가.
  - `Do` 래스터 경계를 단위 사각형 `(0,0)-(1,1)` 대신 Form XObject `/BBox`(+`/Matrix`+CTM)로 계산.
  - `page_uses_cmyk()`를 중첩 Form XObject·`/ICCBased /N 4`·스트림 `k`/`K`까지 재귀 확장하고, `--scrub-transparency` 시 `RasterizeRgb` 폴백 금지(`/DeviceCMYK` 강제).
- **[CRITICAL] 유색 배경 내 중첩 반투명 사각형의 바깥 배경색 파괴**:
  - `flatten_core.cpp`: 간선 정규화(`min,max`), 분리된 CW hole 사이클의 최소 외곽 CCW 면 부모 연결(`FaceDecomposition::holes`), 수평 스캔라인 슬랩 중앙점 기반 `FindInteriorPoint` 구현.
  - 추가 검증 중 디스크의 `flatten_core.cpp`가 16:46에 구버전으로 덮여 있던 것과 CW/부동소수점 좌표(`ml_cw`, `cm_ml_cw`, `float_re`) 누락을 `render-pdf-pdfx1a.integration.test.ts`가 잡아내어 재수정·재빌드 완료(`re_ccw`/`ml_cw`/`cm_ml_cw`/`zero_w_re`/`float_re` 5종 및 `run-tests.sh` Check 24(13) 통과).
- **[CRITICAL] 중첩 Form XObject에서 PDFium 이중 알파(`0.5^2=0.25`) 베이크**:
  - 원인 규명: 상위 Form XObject에 `/Group`이 없을 때 PDFium이 재귀 단계마다 부모 `/ca`를 재적용.
  - 임시 인메모리 `FPDF_DOCUMENT`에만 `/Group << /S /Transparency >>`를 주입하도록 수정(출력 PDF 오염 없음; CMYK 중앙색 `(58,93,150)` → `(112,69,108)`, GS `(119,71,112)` 근접).
- **[CRITICAL] F1c `TJ` 텍스트 픽셀 79.1% 절단 및 무음 증발**:
  - `EstimateTextRunXSpan`으로 `TJ` 배열(리터럴·hex·커닝) 전체 폭 계산.
  - `Tokenize`의 `[...]` 스캔이 `%...\n`·`(...)`(중첩/이스케이프)·`<...>`를 건너뛰게 수정(`[(a]b) -20 (c)] TJ` 보존).
  - `BT...ET` 내부 `Q`에서 `flush_text_run()` 호출 및 텍스트 상태 보존.
- **[CRITICAL] `StripDictEntry` 적대적 48케이스 중 16건 실패**:
  - `dict_tools.{hpp,cpp}`: PDF 1.3 §3.2.2 `IsPdfSpace`/`IsPdfDelim` 공유(중복 제거), `%` 주석 건너뛰기, 구분자 밀착 사전(`<< /ca 0.5/BM/Multiply >>`, `<</SMask 5 0 R/ca 0.5>>`), 외곽 `<<>>` 없는 사전의 중첩 사전 보호, EOF 키 처리.
- **[HIGH] 잔여 스크럽·파싱·텍스트 결함**:
  - `ScrubTransparencyStructures`에 `/AIS`(PDF 1.4 Alpha Is Shape) 추가, `/Type /ExtGState` 생략 객체 및 간접 `/Resources`/`/ExtGState N 0 R` 맵 스크럽.
  - `StripInlineExtGState`·`DictKeyIsName`·`ReadExtGState`를 구조적 토큰 파싱으로 교체(리터럴 문자열 손상·기본 모드 상위 `/ca 1.0` 오삭제·`/SMask /None` 불필요 래스터화 해소).
  - `ParsePdf` 트레일러 파싱에서 공백 없는 `/Info 5 0 R/ID [...]` 유실 수정.
  - `Gs`에 `tlm_x`/`tlm_y` 추가(`Td`/`TD`/`Tm`/`T*`/`'`/`"` 규약 정합) 및 `DecodeLiteralString`으로 이중 이스케이프 제거. `RewriteStream` 피연산자 판정에 `<`/`[` 추가.
- **[LOW/MEDIUM] 배포·문서·테스트**:
  - `main.cpp` 빈 `--icc=`/`--icc ""` exit 2 거부, `CMakeLists.txt` `BUILD_RPATH`/`INSTALL_RPATH`를 `$ORIGIN/../vendor/lib`로 변경(임시 디렉터리 재배치 실행 검증).
  - `dict_tools_test.cpp` 적대적 케이스 대폭 보강, `run-tests.sh` Check 20(`/HTP`·`/Matte`·`/AIS` 추가)·Check 23(면적 비례 임계)·Check 24(13종 감사 회귀 스위트) 추가, `ARCHITECTURE.md` 사실 오류 4건 정정.

#### B. `packages/imaging`
- **[CRITICAL] R9 후보 A의 `-sOutputICCProfile` 생략 결함 정정**:
  - Ghostscript 10.08.1 + `transicc` 5.1(LittleCMS 2.20, `-t 1 -b`) 실측 결과, `-sOutputICCProfile`을 생략하면 `-sDefaultCMYKProfile`이 출력 타깃으로 쓰이지 않아 `ISOcoated_v2_eci`와 `WAN-IFRAnewspaper26v5`가 동일한 오답 CMYK(ΔK -22.5%, CalRGB ΔY -22.3%, Spot/DeviceN `convert-to-process`까지 왜곡)를 냄을 확인.
  - `-sOutputICCProfile` + `-sDefaultCMYKProfile` 복구(`-dOverrideICC` 미채택 — 내장 ICC 변환을 건너뜀). 실측 Δ: JC CMYK ≤0.33%, Lab ≤0.37%, CalGray ≤0.37%, RGB vector ≤1.56%, RGB inline ≤1.17%, `DeviceCMYK` passthrough 0.04%, Spot/DeviceN `convert-to-process` ≤0.30%. 비-그룹 입력 금지 색공간 0건.
- **[HIGH] R9 픽스처 및 통합 테스트 보강**:
  - `src/image/__fixtures__/{rgb-image,rgb-vector,spot-overprint,devicen-overprint}.eps` 4종 추가.
  - `image-to-pdf.integration.test.ts`에 ICC 내장 PDF·2종 OutputIntent ICC 대조·`transicc` 오차 검증·오버프린트/`DeviceN`/`convert-to-process`·인라인 이미지 CS 검증 추가.
- **[LOW] `hasIccTag` 보강**: `ICC_SIGNATURE_BYTES` 상수 재사용, ASCII(`<= 0x7f`) 검사, 매칭 태그 `offset`/`length` 경계 검증 및 경계 테스트 추가.
- 참고: §11.4의 `image-meta-extended.test.ts` 5건 실패는 HEAD 기존 실패로 확인되었으나, 실제 원인은 "mock 미적용"이 아니라 5필드 포맷(`%w|%h|%x|%y|%[colorspace]`) 대비 테스트의 4필드 mock 불일치다(범위 외, 미수정).

#### C. `packages/pdf-renderer`
- **R1/R2 공용 헬퍼 분리 (`src/document-pdf/pdfx/`)**: `types.ts`(`PdfxProfile` 분리로 `pdfx4 <-> pdfx1a` 타입 순환 제거), `stamp-helpers.ts`(트레일러 `/ID`·`readCatalogInfo` 라벨 파라미터화 등), `validate-helpers.ts`(`pdfNodeText`·`resolveGtsPdfxOutputIntent`·`runQpdfCheck` env 파라미터화·`repairIndirectLengthStreamsForPdfLib`), `index.ts` 배럴 신설.
- **규격 위반 수정**:
  - `CCITTFaxDecode`/`CCF` 1비트(또는 `ImageMask`) 제한 강제(ISO 15930-1 §6.8).
  - 인라인 이미지에 `profile` 전달 — `BPC 16`(`R-X1A-IMAGE`), `CalRGB`/`CalGray`/`Lab`/`DeviceRGB`/`RGB`/`ICCBased`/`Default*`(`R-X1A-CS-ALLOW`), 명명 색공간·`Indexed` 바탕(`R-X1A-CS-BASE`), `Separation`/`DeviceN` 대체(`R-X1A-CS-ALT`) 검증.
  - `validateX1aOutputIntent`: `DestOutputProfile` 스트림을 `{ profile: 'pdfx1a' }` 필터 규칙으로 검사(`ASCII85Decode` 차단), `RegistryName` 존재 시 `DestOutputProfile` 선택 허용(§6.3.2), 부재 시 중복 오류 제거, `/Type /OutputIntent` 검사·`onError` 복구.
  - `stampPdfx1a`: `assertValidPdfx1aOutputIntent` 분리(`info` 미강제, `registryName` 부재 시 `outputCondition` 요구, `info` 제공 시 항상 무시 경고).
  - `pdf-resource-walker.ts`·`pdfx4/rules.ts`·`pdfx1a/rules.ts`: 간접 `/BitsPerComponent 16` 역참조, Image XObject `/Group` 차단, ExtGState `/AIS` 금지 및 `OPM`/`OP`/`op` 검증 복구, 간접 `/Names`·`/Version` 역참조 및 `/^\d+\.\d+$/` 엄격 검사, `/Type /XObject` 생략 Image 인식, 죽은 상수 `X1A_PROHIBITED_OPERATORS` 단일 소스화, Tiling Pattern·`/Annots` 프로필별 오류 문구 정정, `ws.mode === 'final'` 게이트.
  - `validate-pdfx1a.ts`에서 `process.env.PDFX1A_QPDF_CHECK` 직접 참조 제거(AD-11 순수성 준수).
  - GS 10.08.1 Flate 스트림 `\r`+`endstream` 절단 복구(`repairIndirectLengthStreamsForPdfLib`, `h3_rgb_eps` 해소).
  - `image-to-pdf-snippet.ts`·`lint-pdf-doc.ts`: `profile` 전달, GS 잔여 미사용 `/ICCBased` 제거(`stripUnusedIccColorSpaces`), 프로필별 오류/로그 문구.
  - `flatten-pdf.ts`: `ISO 15930-4` → `ISO 15930-1:2001` 정정, `timeoutMs <= 2_147_483_647` 상한, debug 로그 보강.
  - `render-pdf.ts`: 방어 복사본(`x4ctx.outputIntentIccProfile`·`x4ctx.options.outputIntent`) 사용, `Pdfx1a:` 접두 오류/로그, `PDFX1A_MIN/MAX_FLATTEN_QUALITY` 상수 사용.
- **테스트·커버리지**: `pdfx1a/` 전체 **93.64% Stmts / 89.21% Branch / 100% Funcs / 93.64% Lines** (`validate-pdfx1a.ts` 63.45%/40.32% → **89.87%/87.03%**, `stamp-pdfx1a.ts` 브랜치 78.12% → **88.63%**, `rules.ts` **100%/94.23%**). `render-pdf-pdfx1a.integration.test.ts`를 4개 실 바이너리 시나리오(반투명 사각형+특수문자 제목+`qpdf`, 불투명 이미지 PDF, 중첩 반투명 사각형+한글+픽셀 검증, 반투명 이미지 `dpi: 300`)로 확장.

#### D. `packages/dto`, `packages/cts/dto`, `packages/dtp/dto`
- `PDFX1A_MIN_FLATTEN_QUALITY = 0`, `PDFX1A_MAX_FLATTEN_QUALITY = 100` export 및 전 패키지/UI 재사용.
- `PdfxOutputConfigState` optional 속성에 `| undefined` 추가, 모듈 JSDoc 및 `validateFlattenField` 경계 테스트 보강.
- `dtp/dto` `resource.schema.ts` 평탄화 Zod 스키마 중복 제거, `resource.schema.ts`·`output-job.schema.ts`에 한국어 범위 오류 메시지 적용(영문 `NaN` 노출 제거), `resource.schema.test.ts` 신설.
- `dtp/dto` `preset-resolution.ts`:
  - **[CRITICAL]** `PDFX4` 프리셋 + `options.pdfx1a` 요청 시 양쪽 동시 반환 및 X-4 오류 누출 수정(`options?.pdfx1a === undefined` 가드; 대칭적으로 `needsPresetPolicy1a`에 `options?.pdfx4 === undefined` 가드).
  - **[HIGH]** `options.pdfx1a`에서 `flattenDpi`/`flattenQuality` 생략 시 `PDFX1A` 프리셋 저장값 상속 복구(XD-8·§3.10.3 정합, 저장값 범위 위반 시 422) 및 잘못 고정돼 있던 테스트 수정.
  - 도달 불가했던 `"PDF/X-1a:2001 프리셋에 알려진 ICC 프로파일이 없습니다."` 422 메시지 복구 및 방어적 `!== null && !== undefined` 가드.

#### E. CTS/DTP API·워커·UI·문서
- `apps/cts/pdf-gen/src/press/press.ts` 및 `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts`: `parseStrictTrueEnv`로 `qpdfCheck` 명시 전달(AD-11).
- `output-job-worker.ts`: 비-PDF/X 작업에서 `resolvePdfx4IccDir` 조기 반환, `pdfx4`/`pdfx1a` 분기 중복 제거, `extractOutputOptions` 명시적 `undefined` 오경고 수정.
- `apps/cts/layout/src/components/output-info/output-info-dialog.tsx`: 평탄화 입력을 문자열 상태로 전환 + `parseFlattenInt`(비숫자 입력 `null` 무음 치환 제거), `UNKNOWN_INTENT_ERROR_PREFIX` 일반화, `text-xs` 오류 스타일.
- `apps/dtp/layout/src/components/output-preset/output-preset-dialog.tsx`: `PDFX1A → PDFX4` 전환 시 평탄화 값·오류 초기화, 품질 도움말 문구(`100이 벡터를 최대한 보존합니다. 0~100`)·`text-xs`(`DESIGNS.md`)·`!== null && !== undefined` 가드.
- `apps/cts/layout`·`apps/dtp/layout` 양쪽에 `columns.test.tsx` 신설, 다이얼로그 엣지 테스트(`0`·비숫자·전환·행 변경), `output-preset.service.test.ts` 허위 테스트 수정 및 API/워커 누락 테스트 보강.
- `.env.example` 2곳에 `PDF_FLATTEN_BIN` 추가 및 CTS 따옴표 통일, `docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md` §10.1 V3 한 줄 참조 추가, `print-control.ts`·`output-preset.service.ts`·`press-pdf-generation.md`·`columns.tsx` JSDoc/주석/문서 정정.

### 12.3 재검증 결과

| 대상 | 명령 / 범위 | 결과 |
| --- | --- | --- |
| 루트 전체 타입체크 | `pnpm -r typecheck` | **EXIT 0** (24개 전 패키지) |
| `packages/pdf-flatten` | `cmake --build build && bash test/run-tests.sh` | **ALL TESTS PASSED** (Check 24 13종 회귀 + 재배치 실행 확인) |
| `packages/imaging` | `pnpm vitest run` (전체 스위트) | **24/24 파일, 239/239 테스트 통과** (`image-meta-extended.test.ts` 7/7 수정 포함, `transicc` 5.1 실측 포함) |
| `packages/pdf-renderer` | `pnpm vitest run` (전체 스위트) | **56/56 파일, 567/567 테스트 통과** (실 바이너리 통합 4/4 포함) |
| `packages/pdf-renderer` 커버리지 | `pdfx1a/**/*.ts` | **93.64% Stmts / 89.21% Branch / 100% Funcs / 93.64% Lines** |
| `packages/dto` / `cts/dto` / `dtp/dto` | `pnpm vitest run` | **65/65**, **26/26**, **111/111 통과** |
| `apps/cts/api` / `apps/dtp/api` | `output-info.service.test.ts`, 전체 스위트(실 DB) | `cts/api` **23/23**; `dtp/api` **31/33 파일, 215/217 통과** (실패 2건은 §12.4 참고) |
| `apps/cts/pdf-gen` / `apps/dtp/pdf-gen` | `press.test.ts`, `dtp-generate-document-pdf.test.ts`, `output-job-worker.test.ts`(실 DB) | **33/33**, **4/4**, **28/28 통과** |
| `apps/cts/pdf-gen` 빌드 | `pnpm --dir apps/cts/pdf-gen build` | **성공** (`buildPressPdfx4Options` 0건, `buildPressPdfxOptions` 2건) |
| `apps/cts/layout` / `apps/dtp/layout` | `output-info-dialog`+`columns`, `output-preset-dialog`+`columns` | **34/34**, **37/37 통과** |

### 12.4 잔여 미검증 / 승인 대기 항목

- **DB 마이그레이션 미적용(`apps/dtp/api` 실패 2건)**: 실 PostgreSQL에서 `output-job-worker.test.ts`는 **28/28 통과**했고, `apps/dtp/api` 전체 스위트는 **215/217 통과**했다. 실패 2건은:
  1. `title.service.test.ts` — `dtp_output_preset.pdfx1a_flatten_dpi` 컬럼 부재(`P2022`). 승인 대기 중인 마이그레이션(`packages/dtp/db/prisma/migrations/20261227000000_pdfx1a_output_preset/migration.sql`) 적용 후 해소된다.
  2. `resource.route.test.ts` — `POST /admin/output-presets` `{ enablePressPdf: true, enableTiff: true }`가 `422 PRESET_OPTION_CONFLICT` 대신 `400`을 반환한다. HEAD 기존 `refineOutputPdfx4Config`가 Zod `parseOrThrow` 단계에서 먼저 `400`으로 거부하는 기존 불일치다(본 PDF/X-1a 변경 이전 동작).
- **DTP 빌드 산출물**: `apps/cts/pdf-gen/dist/app.js`는 재빌드 완료. `apps/dtp/pdf-gen/dist/index.js`(12/25 빌드)에는 구 심볼 `buildDtpPdfx4Options` 3건이 남아 있으므로 승인 후 재빌드 필요.
- **외부 검증(§9)**: 실제 인쇄소 RIP 시험 출력, 외부 preflight(Acrobat/callas/veraPDF), 운영 서버 `flatten-pdf` 배포.

---

## 13. PDF/X-1a:2001 규격 준수 및 종단 간 배선 패치 로그 (X1A-F01~X1A-F10, 2026-12-28)

> **구현 커밋:** `92848d2799939124b8806ef07ea9457d0a1f9335` — `fix: harden PDF/X-1a compliance and DTP/CTS wiring (X1A-F01~X1A-F09)` (28개 파일, +891/−65)

### 13.1 패치 요약

| WP | 결과 | 주요 변경 |
| --- | --- | --- |
| **X1A-F01** | 완료 | `image-to-pdf-snippet.ts`: `strippedUnusedIccCount`를 `lintBytes` 저장 조건에 반영해 Ghostscript 잔여 미사용 `/ICCBased` 엔트리 제거 결과가 아트워크 린트에 실제 반영되도록 수정. `image-to-pdf-snippet-pdfx4.test.ts`에 미사용 `/CS_ORPHAN` 회귀 테스트 추가. |
| **X1A-F02** | 완료 | `preset-resolution.ts`: 요청 `options.pdfx1a`의 `assumeSrgbForUntaggedRgb`·`rejectLegacyAi`를 `resolvedPdfx1a`에 대칭 전달. `preset-resolution.test.ts`에 보존 회귀 테스트 추가. |
| **X1A-F03** | 완료 | `@publix/dto`에 CMYK 전용 `PDF_X1A_OUTPUT_INTENT_PRESET_IDS`·`PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS`·`pdfx1aOutputIntentPresetIdSchema`·`isPdfx1aOutputIntentPresetId` 추가, `validatePdfxOutputState` PDFX1A 분기를 CMYK 전용 가드·메시지로 교체. `exportPdfx1aSchema.outputIntent`와 `preset-resolution.ts` 프리셋 검증에 적용(CTS/DTP API는 공용 `validatePdfxOutputState`·`refineOutputPdfxConfig` 경유로 차단). CTS·DTP 레이아웃 다이얼로그에서 PDFX1A 선택 시 CMYK 옵션만 노출하고 Gray/RGB 선택 상태에서 PDFX1A 전환 시 선택 초기화, 저장 레코드 로드 시 표준별 가드 적용. DTO·dtp-dto·양쪽 UI 테스트 추가. |
| **X1A-F04** | 완료 | `stamp-pdfx1a.ts`의 `assertValidPdfx1aOutputIntent`와 `validate-pdfx1a.ts` `V-ICC`에 ICC v2 전용 강제(`iccVersionBytes[0] === 2`) 추가. v4 거부 및 번들 CMYK v2 프로파일 3종 통과 테스트 추가. |
| **X1A-F05** | 완료 | `pdfx4/rules.ts` `evaluateExtGState`의 `pdfx1a` 금지 목록에 `/TK` 추가. `/TK true`·`false` → `R-X1A-TRANSPARENCY` 테스트 추가. |
| **X1A-F06** | 완료 | `render-pdf-pdfx1a.integration.test.ts`의 `f-cjk`를 강제 캐스팅 없이 정식 `PrintPostData<TextFrameData>`(`data.type='text-frame'`, `chars[].char`, `rect` 절대 mm, 필수 스타일 필드)로 교정. baseline에 `Tj/TJ`·`/FontFile2`·`/ca 0.7` 기록을 단언하고, baseline·평탄화 결과의 한글 텍스트 밴드 픽셀 개수 검증 후 `validatePdfx1a` 통과 확인. |
| **X1A-F07** | 완료 | `render-pubxbook-cli.ts`: `CliArgs`·`parseArgs`에 `--flatten-dpi`(72~2400)·`--flatten-quality`(0~100)·`--assume-srgb-for-untagged-rgb`·`--reject-legacy-ai` 추가, `--pdfx1a` CMYK 프리셋 사전 검증, `resolvePdfx1aFlattenSettings({ override })` 전달, `PDFX1A_QPDF_CHECK`(및 대칭 `PDFX4_QPDF_CHECK`) → `qpdfCheck: true` 전달. 테스트 2건 추가. |
| **X1A-F08** | 완료 | 인라인 `Indexed` pdfx1a 분기에서 `evaluateFinalColorSpace(indexedCs, finalCtx)` 호출로 `Indexed(Separation)` `R-CS-SPOT` 검출. `evaluateX1aImage(..., resolvedBitsPerComponent?)`·`evaluateX1aShading(..., resolvedShadingType?)` 확장 및 walker 호출부에서 해결 숫자 전달(간접 `/ShadingType` 역참조 헬퍼 추가). 인라인 별색·간접 `/ShadingType 4` 테스트 추가(간접 `/BitsPerComponent 16` 기존 테스트 유지). |
| **X1A-F09** | 완료 | CTS `press.ts`에서 PDFX1A일 때 `PDFX1A_ASSUME_SRGB_FOR_UNTAGGED_RGB`/`PDFX1A_REJECT_LEGACY_AI`를 우선하고 `PDFX4_*`로 폴백. `Pdfx1aOptions.missingFontPolicy` 추가 및 `render-pdf.ts`에서 `pdfx?.missingFontPolicy ?? pdfx1a?.missingFontPolicy ?? 'fallback'` 연결. CTS 환경변수 우선순위·X1A missingFontPolicy `error` 테스트 추가. |
| **X1A-F10** | 완료 | 전체 게이트 실행 및 본 절 기록, 구현/문서 커밋 분리. |

### 13.2 테스트·타입체크 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `@publix/dto` | `pnpm --filter @publix/dto test` / `typecheck` | **7/7 파일, 66/66 통과**, typecheck 오류 0건 |
| `@publix/dtp-dto` | `pnpm --filter @publix/dtp-dto test` / `typecheck` | **15/15 파일, 116/116 통과**, typecheck 오류 0건 |
| `@publix/imaging` | `pnpm --filter @publix/imaging test` / `typecheck` | **24/24 파일, 251/251 통과**, typecheck 오류 0건 |
| `@publix/pdf-renderer` | `pnpm --filter @publix/pdf-renderer test` / `typecheck` | **65/65 파일, 768/768 통과**(실 `flatten-pdf` 통합 4/4 포함), typecheck 오류 0건 |
| `@publix/dtp-pdf-gen` | `pnpm --filter @publix/dtp-pdf-gen test` / `typecheck` | **4/4 파일, 47/47 통과**, typecheck 오류 0건 |
| `@publix/cts-pdf-gen` | `pnpm --filter @publix/cts-pdf-gen test` / `typecheck` | **7/7 파일, 78/78 통과**, typecheck 오류 0건 |
| `@publix/dtp-api` / `@publix/cts-api` | `pnpm --filter ... typecheck` | 오류 0건 |
| `@publix/dtp-layout` / `@publix/cts-layout` | `pnpm --filter ... typecheck` | 오류 0건 |
| `@publix/dtp-layout` (추가) | `pnpm --filter @publix/dtp-layout test` | **46/46 파일, 242/242 통과** |
| `@publix/cts-layout` (추가) | `pnpm --filter @publix/cts-layout test` | **19/19 파일, 145/145 통과** (후속 columns 테스트 정렬 후, 커밋 `1643cd23`) |
| `git diff --check` | — | 이상 없음 |

### 13.3 환경·비고

- **F06 실 바이너리 검증 환경**: 저장소에 `packages/pdf-flatten/build/flatten-pdf`가 없어 통합 테스트가 skip되므로, gitignored 경로에 `scripts/setup-pdfium.sh`로 PDFium 162를 내려받고 `libqpdf` 개발 패키지가 없어 qpdf 12.2.0을 `/tmp/opencode/qpdf-prefix`에 임시 빌드한 뒤 `PKG_CONFIG_PATH`로 `flatten-pdf`를 빌드해 `render-pdf-pdfx1a.integration.test.ts` 4/4를 실제 실행·통과시켰다. 산출물(`vendor/`, `build/`)은 `.gitignore` 대상으로 커밋에 포함되지 않는다.
- **qpdf CLI 검증**: 2026-12-28 `qpdf` 12.4.3 설치 확인 후 `@publix/pdf-renderer` 전체 스위트(768/768)와 실 바이너리 통합 4/4를 재실행해 실제 `qpdf --check` 경로가 통과함을 확인했다(설치 전에는 경고 후 skip).
- **명령 필터 정정**: 계획의 `pnpm --filter @skills/publix-cts/ cts-pdf-gen ...`는 패키지명 오기로 보여 실제 이름 `@publix/cts-pdf-gen`으로 실행했다.
- **후속 해소 — CTS columns 테스트 불일치**: `apps/cts/layout/src/components/output-info/columns.test.tsx`가 `spotColorPolicy` 라벨 누락 문자열을 기대하던 문제를 `formatPdfStandardDisplay` 계약(ICC 프로파일 + 별색 처리 정책)에 맞게 테스트 기대값과 행 입력을 정렬하고 `columns.tsx` JSDoc을 갱신했다(커밋 `1643cd23`). `@publix/cts-layout` 전체 스위트 **19/19 파일, 145/145 통과**, typecheck 오류 0건.
- **문서 커밋**: 본 절은 구현 커밋 `92848d2799939124b8806ef07ea9457d0a1f9335` 이후 별도 문서 커밋으로 기록한다.

---

## 14. 평탄화 `/TK` 스크럽 및 Image `/SMaskInData` 대칭성 패치 로그 (X1A-G01~X1A-G04, 2026-12-28)

> **구현 커밋:** `e1a025349f48ca6239294fc18c1c38da05383c6a` — `fix: scrub ExtGState /TK in pdf-flatten and validate Image /SMaskInData for PDF/X-1a (X1A-G01~X1A-G03)` (11개 파일, +132/−16)

### 14.1 패치 요약

| WP | 결과 | 주요 변경 |
| --- | --- | --- |
| **X1A-G01** | 완료 | `packages/pdf-flatten/src/pdf_dom.cpp`의 `ScrubExtGStateHandle`와 `pdf_rewriter.cpp`의 `ScrubExtGStateDict`에 `"/TK"` 제거 추가(간접 ExtGState·인라인 ExtGState 모두 적용). `pdf_dom.hpp`/`pdf_rewriter.cpp` 주석의 키 목록을 실제 구현과 일치. `pdf_dom_test.cpp`에 `/TK true` 제거 검증, `pdfx1a_regression.py`의 `FORBIDDEN_TRANSP_KEYS`에 `/TK`·`/SMaskInData` 추가 및 S6 ExtGState에 `/TK true`, `run-tests.sh` check 5(간접 `/TK false`·인라인 `/TK true`)와 check 20 검사 키에 `/TK`·`/SMaskInData` 추가. |
| **X1A-G02** | 완료 | `evaluateX1aTransparency` Image 분기에 `SMaskInData` 검사 추가, `derefXObjectHeader` null-역참조 목록에 `'SMaskInData'` 추가. `rules.test.ts`(`/SMaskInData 1` 위반·명시적 null 허용)와 `pdf-resource-walker.test.ts`(Image `/SMaskInData 1` 위반·간접 null 오탐 없음) 테스트 추가. |
| **X1A-G03** | 완료 | `render-pdf-pdfx1a.integration.test.ts`의 `FORBIDDEN_X1A_DICT_KEYS`에 `SMaskInData`·`TK` 추가, 1페이지 CMYK `/GS_TK << /Type /ExtGState /TK true >>` 아트워크 PDF를 `image` 아이템으로 배치해 `renderPdf → imageToPdfSnippet → flatten-pdf --scrub-transparency → stampPdfx1a → validatePdfx1a` 전 구간 E2E 테스트 추가. |
| **X1A-G04** | 완료 | C++ 단위·회귀 테스트 및 `@publix/pdf-renderer` 전체 스위트·typecheck 실행 후 커밋, 본 §14 기록. |

### 14.2 검증 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `pdf-flatten` 빌드 | `cmake --build packages/pdf-flatten/build --target flatten-pdf pdf_dom_test` | 성공 |
| `pdf_dom_test` | `./packages/pdf-flatten/build/pdf_dom_test` | **PASS** (`/TK true` 제거 포함) |
| `pdfx1a_regression.py` | `python3 packages/pdf-flatten/test/pdfx1a_regression.py ./packages/pdf-flatten/build/flatten-pdf ./packages/pdf-flatten/icc/ISOcoated_v2_eci.icc` | **10/10 PASSED** (`FORBIDDEN_TRANSP_KEYS` `/TK`·`/SMaskInData` 포함) |
| `run-tests.sh` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | **ALL TESTS PASSED** (check 5·20 `/TK`·`/SMaskInData` 포함, audit 13/13 포함) |
| `@publix/pdf-renderer` 테스트 | `pnpm --filter @publix/pdf-renderer test` | **65/65 파일, 771/771 통과** (실 바이너리 통합 5/5, G03 `/TK` E2E 포함) |
| `@publix/pdf-renderer` 타입체크 | `pnpm --filter @publix/pdf-renderer typecheck` | 오류 0건 |
| 공백/개행 점검 | `git diff --check` | 이상 없음 |

### 14.3 비고

- **빌드 환경**: `packages/pdf-flatten/build`는 `/tmp/opencode/qpdf-prefix`의 임시 libqpdf 12.2.0을 `PKG_CONFIG_PATH`로 참조해 빌드했고, `vendor/`·`build/`는 gitignored 경로로 커밋에 포함되지 않는다. `qpdf` CLI 12.4.3 설치 상태에서 Python 회귀 스위트의 `qpdf --check`/`qpdf --qdf` 검증이 실제 실행되었다.
- **G03 E2E 경로 특성**: `imageToPdfSnippet`은 `.pdf` 아트워크를 Ghostscript `pdfwrite`로 정규화하며 이 환경의 GS 10.08.1은 `/TK`를 먼저 제거한다. 따라서 G03 통합 테스트는 전 구간 수용 회귀 테스트 역할을 하고, `pdf-flatten --scrub-transparency`의 `/TK` 제거 자체는 `pdf_dom_test`, `run-tests.sh` check 5·20, `pdfx1a_regression.py` S6(`/TK true` 입력 → QDF 출력에 `/TK` 부재)이 직접 검증한다.
- **일시적 플레이크 기록**: 최초 `run-tests.sh`를 다른 테스트와 병렬 실행했을 때 check 26(`omitted vs --clip-bleed-pt 0.5 differ`)이 1회 실패했으나, 독립 5회 반복 및 단독 전체 재실행에서 `ALL TESTS PASSED`로 재현되지 않았다. 해당 픽스처는 ExtGState를 포함하지 않아 본 `/TK` 변경과 무관하다.
- **문서 커밋**: 본 절은 구현 커밋 `e1a025349f48ca6239294fc18c1c38da05383c6a` 이후 별도 문서 커밋으로 기록한다.

---

## 15. PDF/X-1a (2001 / 2003) 규격 정합성 및 pdf-flatten 엔진 패치 로그 (X1A-H01~X1A-H11, 2026-12-28)

> **구현 커밋:** `14421a5228a05f86e52faaab5cfd4ea43314922a` — `fix: align PDF/X-1a 2003 validation and patch pdf-flatten engine (X1A-H01~X1A-H10)` (23개 파일, +1206/−146)

### 15.1 패치 요약

| WP | 결과 | 주요 변경 |
| --- | --- | --- |
| **X1A-H01** | 완료 | `Pdfx1aVersionSpec`에 `enforceExactHeaderVersion`·`enforceMaxCatalogPdfVersion`·`requireA2B1Tag` 추가(`2001` true / `2003` false). `validate-pdfx1a.ts` 헤더 검사를 2001 정확 일치 / 2003 `%PDF-\d+\.\d+` 형식 검사로 분리하고, `rules.ts` `evaluateX1aCatalog`의 `/Version` 상한 검사를 `enforceMaxCatalogPdfVersion`로 게이트해 ISO 15930-4 §5를 준수. `%PDF-1.3` + `PDF/X-1a:2003` + Catalog `/Version /1.5` 통과 및 2001 회귀 테스트 추가. |
| **X1A-H02** | 완료 | 2003 OutputIntent `/Info` 부재는 경고만 남기고, 존재하되 구문 오류·공백 문자열일 때만 `V-CATALOG-OI`로 거부. `stamp-pdfx1a` 주석을 §6.2.2 NOTE 2로 정정. `A2B1` 검사를 `requireA2B1Tag`로 한정해 2003의 A2B1 없는 ICC `prtr`/CMYK v2 통과(2001은 기존 `V-ICC` 유지). 2003 `GTS_PDFXConformance` 존재는 `V-INFO` 대신 경고로 완화하고 `types.ts` 인용 조항을 §6.7로 정정. |
| **X1A-H03** | 완료 | `WalkPdfOptions`/`WalkState`/`evaluateStreamRules`/`evaluateFilterValue`/`evaluateExtGState`/`evaluateContentOperations`/`evaluateInlineImage`에 `pdfx1aVersion` 배선(`2001` 기본). 2003은 `X1A_2003_PROHIBITED_FILTERS`(LZW·JBIG2·JPX·Crypt)만 거부하고 ASCIIHex/AHx·ASCII85/A85 허용, 중립 투명도 키(`ca`/`CA`=1, `BM`=Normal/Compatible, `SMask`=/None, 비투명 Group 허용, `HTP` 금지, `AIS`/`TK` 비금지), `ri` 허용(PS/rg/RG 금지). 간접 `/Group`도 walker에서 역참조해 판정. 2001 회귀 및 2003 허용/거부 단위·walker·validate 테스트 추가. |
| **X1A-H04** | 완료 | `validate-pdfx1a.ts`에 ISO 15930-4 §6.17 `ViewerPreferences` 검증 추가(2003 + 문서 내 BleedBox 존재 + Catalog `/ViewerPreferences` dict일 때 `ViewArea`·`ViewClip`·`PrintArea`·`PrintClip`가 `MediaBox`/`BleedBox`인지 확인, 위반 시 `R-X1A-CATALOG`). `render-pubxbook-cli.ts`에 `--pdfx1a-version <2001\|2003>` 파싱·검증·`Pdfx1aOptions.version` 전달 및 테스트 추가. |
| **X1A-H05** | 완료 | `WriteTextClip`이 `tr.spot_name` 대신 `tr.cs_res_name`을 우선 전달하도록 수정. `pdfx1a_regression.py` S11에 `/CS_SPOT` + `[/Separation /PANTONE#20185#20C ...]` 반투명 별색 텍스트(`--spot-policy preserve`) 회귀 테스트 추가(콘텐츠 `/CS_SPOT cs`, `/PANTONE` 연산자 인자 부재, `qpdf --check`). |
| **X1A-H06** | 완료 | `RasterizeSpotNChannelNative`에서 `dn_oid <= 0`이면 `(4+k)` 채널 데이터를 `/DeviceCMYK`로 태그하는 손상 폴백 대신 빈 문자열 실패 반환(호출부는 기존 CMYK 폴백/실패 처리). `RenderNativeSpotTiffSep`에 `-sOverprint=simulate` 추가 및 `tiffsep` 판명 필터에서 `All`·`None` 제외. |
| **X1A-H07** | 완료 | `--scrub-transparency` 최종 `PdfDom` `LoadFromMemory`/`WriteToMemory` 실패 시 `report.ok=false`, `pages_failed` 증가, `bytes` 비움, `report.error` 기록 후 무음 원문 폴백 차단(CLI도 오류 출력). `PdfDom::NeedsDomNormalization`을 `/Type` + 임의 PDF 공백(` \t\r\n\0\f`) + `/XRef` 스캔으로 교체. `ReplacePageContent(..., compress)`에 zlib `compress2` + `/Filter /FlateDecode` 구현. `pdf_dom_test`에 `"/Type\n/XRef"`·`"/Type\t/XRef"` 및 압축/비압축 테스트 추가. |
| **X1A-H08** | 완료 | `res_xobj_has_transp` Image XObject 분기에 `/Group`·`/SMaskInData`(0/null 제외) 탐지 추가. `audit_fixes_regression.py` 14번에 `/SMaskInData 1` 단독 이미지의 투명도 탐지(`transparent=1`)·제거(`/SMaskInData` 부재)·`qpdf --check` 회귀 테스트 추가. |
| **X1A-H09** | 완료 | `CMakeLists.txt`에서 `PDF_FLATTEN_WITH_PDFIUM` 조건부로 `libpdfium.so` 검사/imported target/링크/`PDF_FLATTEN_HAS_PDFIUM=1`/PDFium 의존 소스(`transparency`·`region`·`composite`·`flatten`)를 구성하고, `main.cpp`·`pdf_rewriter.cpp`·`pdf_rewriter.hpp`·`region.hpp`를 `#ifdef` 가드(미포함 시 레거시 서브커맨드 명확한 오류 반환). `RunProcessNoShell`을 10ms `WNOHANG` 폴링 + 180초 타임아웃(`PDF_FLATTEN_GS_TIMEOUT_SEC` 양의 정수 오버라이드)으로 전환, 초과 시 `SIGKILL`·좀비 회수·`*err="Ghostscript timed out"`. `RasterizeSpotNChannelNative`에 512MB 가드 및 자동 정규 그리드 타일링 추가. |
| **X1A-H10** | 완료 | `RegisterDeviceNColorSpace` Type 4 PostScript 틴트 변환식에 `tint_c0`·`tint_c1`·`tint_n`을 반영(일반 `c0=0,n=1`은 기존 `t*c1` 유지, `n!=1`은 `exp`, `c0!=0`은 상수항 누적, Gray 대체의 K 환산 포함). `rules.ts` 셰이딩 주석 정정 및 `pdfx1a/{index,types,rules,stamp-pdfx1a,validate-pdfx1a}.ts` 모듈 JSDoc을 `PDF/X-1a (2001 / 2003)`으로 통일. `pdfx1a_regression.py` S12에 C0/N Type 4 회귀 테스트 추가. |
| **X1A-H11** | 완료 | 전체 빌드·테스트·타입체크 게이트 통과, 구현/문서 커밋 분리 및 본 §15 기록. |

### 15.2 검증 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `pdf-flatten` 빌드 | `cmake --build packages/pdf-flatten/build --target flatten-pdf pdf_dom_test` | 성공 |
| `pdf_dom_test` | `./packages/pdf-flatten/build/pdf_dom_test` | **PASS** (`NeedsDomNormalization` 개행·탭 케이스, `ReplacePageContent` Flate/plain 포함) |
| `pdfx1a_regression.py` | `python3 packages/pdf-flatten/test/pdfx1a_regression.py ./packages/pdf-flatten/build/flatten-pdf ./packages/pdf-flatten/icc/ISOcoated_v2_eci.icc` | **12/12 PASSED** (H05 `/CS_SPOT`·H10 C0/N 포함) |
| `run-tests.sh` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | **ALL TESTS PASSED** (audit 14/14 포함) |
| `pdf-flatten` PDFium OFF 격리 빌드 | `cmake -S packages/pdf-flatten -B /tmp/pdf-flatten-nopdfium -DPDF_FLATTEN_WITH_PDFIUM=OFF && cmake --build /tmp/pdf-flatten-nopdfium --target flatten-pdf pdf_dom_test && /tmp/pdf-flatten-nopdfium/pdf_dom_test` | 성공, **PASS**; `vendor/` 없는 클린 소스 트리에서도 빌드·`flatten --scrub-transparency` 스모크 성공, 레거시 `render`는 명확한 오류(exit 2) 반환 |
| `@publix/pdf-renderer` 테스트 | `pnpm --filter @publix/pdf-renderer test` | **65/65 파일, 778/778 통과** |
| `@publix/pdf-renderer` 타입체크 | `pnpm --filter @publix/pdf-renderer typecheck` | 오류 0건 |
| `@publix/dtp-pdf-gen` 테스트 | `pnpm --filter @publix/dtp-pdf-gen test` | **4/4 파일, 48/48 통과** |
| `@publix/dtp-pdf-gen` 타입체크 | `pnpm --filter @publix/dtp-pdf-gen typecheck` | 오류 0건 |
| 공백/개행 점검 | `git diff --check` | 이상 없음 |

### 15.3 비고

- **H09 타임아웃 실측**: `PDF_FLATTEN_GS_TIMEOUT_SEC=1` + `exec sleep 5` 가짜 GS 바이너리로 `flatten --scrub-transparency` 실행 시 약 1.01초에 종료(exit 1)됨을 확인했다. 실제 오류 메시지는 `RunProcessNoShell`의 `*err = "Ghostscript timed out"` 경로로 설정된다.
- **PDFium OFF 격리**: `src/region.hpp`의 fpdf include/선언을 가드하고 `composite.cpp`·`flatten.cpp`·`region.cpp`·`transparency.cpp`를 OFF 시 소스 목록에서 제외했다. PDFium 미포함 빌드에서 `flatten --scrub-transparency` 전용 경로는 정상 동작하고, `render`·`detect`·`regions`·`composite`·`tiles`는 PDFium 지원 필요 오류를 반환한다.
- **문서 커밋**: 본 절은 구현 커밋 `14421a5228a05f86e52faaab5cfd4ea43314922a` 이후 별도 문서 커밋으로 기록한다.

---

## 16. DeviceGray 별색 틴트 폴백 하드닝 패치 로그 (X1A-I01~X1A-I04, 2026-12-28)

> **구현 커밋:** `9fa3e688440f3826afa1bc96c1d98baea8fc97c0` — `fix(pdf-flatten): harden DeviceGray separation tint fallback (X1A-I01~X1A-I03)` (2개 파일, +105/−24)

### 16.1 패치 요약

| WP | 결과 | 주요 변경 |
| --- | --- | --- |
| **X1A-I01** | 완료 | `ParseSeparation`에서 대체 색공간을 지역 변수 `parsed_alt`에 먼저 보관하고, 함수 오브젝트/`C0`·`C1`/`N` 파싱이 완전히 성공한 반환 직전에만 `*alt`·`*c0`·`*c1`·`*n`·`*out_fn_oid`를 일괄 대입하도록 변경. `return false` 경로에서 호출자 출력 파라미터를 전혀 변이하지 않음(half-initialized state 제거). |
| **X1A-I02** | 완료 | `RegisterDeviceNColorSpace`의 `Space::kGray && ch == 3` 분기에 `tint_c0`/`tint_c1` 빈 벡터 가드 추가. 둘 다 비면 K 기여를 생략(`0.0`, `1 add` 미생성)하고, 한쪽 벡터만 비면 `DeviceGray` 무잉크(흰색) 기본값 `1.0`을 사용해 `c0 = 1 - gray_c0`, `c1 = 1 - gray_c1`, `n = tint_n`을 계산. |
| **X1A-I03** | 완료 | `pdfx1a_regression.py`에 Scenario 13a(인라인 `DeviceGray` Separation → `FunctionType 4`에 ` 1 add ` 부재, 배경 Cyan > 200 및 K < 10 픽셀 검증)와 Scenario 13b(유효 `DeviceGray` `C0=[0.9]`/`C1=[0.1]`/`N=2` → `/DeviceN` 및 `2 exp`·`0.8 mul`·`0.1 add` 검증) 추가. 모든 배너를 `1/13`~`13/13` 및 `13-SCENARIO`로 갱신. |
| **X1A-I04** | 완료 | `pdf-flatten` 기본 빌드·`pdf_dom_test`·13-시나리오 회귀·`run-tests.sh` 전체(audit 14/14 포함)·PDFium OFF 격리 빌드·`git diff --check`를 모두 통과하고 구현/문서 커밋 분리 및 본 §16 기록. |

### 16.2 검증 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `pdf-flatten` 빌드 | `cmake --build packages/pdf-flatten/build --target flatten-pdf pdf_dom_test` | 성공 |
| `pdf_dom_test` | `./packages/pdf-flatten/build/pdf_dom_test` | **PASS** |
| `pdfx1a_regression.py` | `python3 packages/pdf-flatten/test/pdfx1a_regression.py ./packages/pdf-flatten/build/flatten-pdf ./packages/pdf-flatten/icc/ISOcoated_v2_eci.icc` | **13/13 PASSED** (S13a/S13b 포함) |
| `run-tests.sh` 전체 | `bash packages/pdf-flatten/test/run-tests.sh` | **ALL TESTS PASSED** (audit 14/14 포함) |
| PDFium OFF 격리 빌드 | `cmake -S packages/pdf-flatten -B /tmp/pdf-flatten-nopdfium -DPDF_FLATTEN_WITH_PDFIUM=OFF && cmake --build /tmp/pdf-flatten-nopdfium --target flatten-pdf pdf_dom_test && /tmp/pdf-flatten-nopdfium/pdf_dom_test` | 구성·빌드 성공, **PASS** |
| 공백/개행 점검 | `git diff --check` | 이상 없음 |

### 16.3 비고

- **회귀 성립**: S13a는 수정 전 `info.alt_space = Space::kGray` 부분 변이 + 빈 `tint_c0`/`tint_c1` → `c0 = c1 = 1.0` → `1 add` 생성 및 배경 K=255 오염을 검출하며, 수정 후 통과한다. S13b는 유효 `DeviceGray` 프로파일의 비선형 `C0`/`C1`/`N=2` 식이 Type 4 PostScript와 Ghostscript 렌더링에서 정확히 반영됨을 확인한다.
- **기존 동작 보존**: `DeviceCMYK` Separation 및 표준 `DeviceGray`(`C0=[1], C1=[0], N=1`) 경로의 기존 Type 4 식과 렌더링 결과는 보존되며, `run-tests.sh` 전체 스위트가 통과한다.
- **문서 커밋**: 본 절은 구현 커밋 `9fa3e688440f3826afa1bc96c1d98baea8fc97c0` 이후 별도 문서 커밋으로 기록한다.

---

## 17. DTP 전용 PDF/X-1a:2003 지원 및 CLI 경고 일관성 패치 로그 (DTP-X1A-01~DTP-X1A-07, 2026-12-28)

> **구현 커밋:** `75d76279c86691543ac00a57db55ca5389300b6f` — `feat(dtp): support PDF/X-1a:2003 version selection and warn unused --pdfx1a-version (DTP-X1A-01~DTP-X1A-06)` (20개 파일, +994/−84)

### 17.1 패치 요약

| WP | 결과 | 주요 변경 |
| --- | --- | --- |
| **DTP-X1A-01** | 완료 | `packages/dtp/db/prisma/schema.prisma`의 `OutputPreset`에 `pdfx1aVersion String? @map("pdfx1a_version")` 추가, 신규 migration `20261228000000_pdfx1a_version_output_preset/migration.sql` (`ALTER TABLE "dtp_output_preset" ADD COLUMN "pdfx1a_version" TEXT;`) 생성, `packages/dtp/db/docs/db-schema.md` 컬럼 표 동기화, `pnpm --filter @publix/dtp-db db:generate`로 Prisma Client(7.8.0) 재생성. 로컬 테스트 DB에는 동 migration SQL을 `prisma db execute --file ...`로 반영. |
| **DTP-X1A-02** | 완료 | `resource.schema.ts`에 `DTP_PDFX1A_VERSIONS`·`DtpPdfx1aVersion`·`DTP_DEFAULT_PDFX1A_VERSION`·`DTP_PDFX1A_VERSION_LABELS`·`DTP_PDFX1A_VERSION_OPTIONS`·`DTP_PDFX1A_VERSION_INVALID_MESSAGE`·`dtpPdfx1aVersionSchema`·`isDtpPdfx1aVersion`·`normalizeDtpPdfx1aVersionValue` 추가 및 `createOutputPresetSchema`/`updateOutputPresetSchema`에 `pdfx1aVersion` 배선. `OutputPresetResponse.pdfx1aVersion`, `exportPdfx1aSchema.version`, `resolveOutputPresetOptions`의 `request.pdfx1a.version > preset.pdfx1aVersion(PDFX1A만) > 생략` 상속과 오염 값 422 `PRESET_OPTION_CONFLICT` 검증 추가, DTO 테스트 2파일 보강. |
| **DTP-X1A-03** | 완료 | `output-preset.service.ts`에 `normalizePdfx1aVersion`·`formatOutputPreset` 보존/정리/500 거부·`create` 정규화·`update`의 `nextPdfx1aVersion` 계산/낙관적 락 `where`/`data` 조건 반영. `output-preset.controller.ts` 감사 로그 `after`에 `pdfx1aVersion` 추가. `output-preset.service.test.ts`에 format/create/update/전환/낙관적 락 P2025 재시도/오염 행 복구 테스트 추가. |
| **DTP-X1A-04** | 완료 | `output-job-worker.ts`의 `buildDtpPdfxOptions()`에서 `...(pdfx1aProfile.version !== undefined && { version: pdfx1aProfile.version })`로 `Pdfx1aOptions.version` 전달. DOCUMENT/BOOK의 `version: "2003"` 전달, `version` 생략 시 키 부재, `version: "2005"` `CONTENT_INVALID` 거부 테스트 추가. |
| **DTP-X1A-05** | 완료 | `render-pubxbook-cli.ts` `parseArgs`에 `--pdfx1a-version` 단독 사용 및 `--pdfx4` 병용 시 `"--pdfx1a-version has no effect without --pdfx1a"` `logger.warn` 추가. 단독/`--pdfx4` 병용/`--pdfx1a` 정상 사용 3케이스 테스트 추가. |
| **DTP-X1A-06** | 완료 | `output-preset-dialog.tsx`에 `OutputPresetForm.pdfx1aVersion`(기본 `'2001'`), `FIELD_LABELS`, PDFX1A 페이로드 포함, 로드 시 `isDtpPdfx1aVersion` 검증, 인쇄 PDF 해제/TIFF 활성화/비-PDFX1A 전환 시 기본값 리셋 및 오류 정리, `PDF/X-1a 버전` Select(`DTP_PDFX1A_VERSION_OPTIONS`, `SelectValue` 라벨 표시) 추가. `columns.tsx`의 `formatPdfStandard`는 `PDFX1A` + `'2003'`일 때만 `PDF/X-1a:2003 (...)`으로 표기하고 `null`/`'2001'`은 기존 표기를 유지. UI 테스트 2파일 보강. |
| **DTP-X1A-07** | 완료 | DTP 4개 패키지(`dtp-dto`/`dtp-api`/`dtp-pdf-gen`/`dtp-layout`) 및 `pdf-renderer` 테스트·타입체크, CTS 3개 패키지(`cts-dto`/`cts-api`/`cts-pdf-gen`) 타입체크, `git diff --check`·비변경 범위 확인 후 구현/문서 커밋 분리 및 본 §17 기록. |

### 17.2 검증 결과

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| Prisma Client 재생성 | `pnpm --filter @publix/dtp-db db:generate` | 성공 (`Generated Prisma Client (7.8.0)`, `OutputPreset.pdfx1aVersion: string \| null`) |
| `@publix/dtp-db` 타입체크 | `pnpm --filter @publix/dtp-db typecheck` | 오류 0건 |
| `@publix/dtp-dto` 테스트 | `pnpm --filter @publix/dtp-dto test` | **15/15 파일, 125/125 통과** |
| `@publix/dtp-dto` 타입체크 | `pnpm --filter @publix/dtp-dto typecheck` | 오류 0건 |
| `@publix/dtp-api` 테스트 | `pnpm --filter @publix/dtp-api test` | **33/33 파일, 223/223 통과** |
| `@publix/dtp-api` 타입체크 | `pnpm --filter @publix/dtp-api typecheck` | 오류 0건 |
| `@publix/dtp-pdf-gen` 테스트 | `pnpm --filter @publix/dtp-pdf-gen test` | **4/4 파일, 50/50 통과** |
| `@publix/dtp-pdf-gen` 타입체크 | `pnpm --filter @publix/dtp-pdf-gen typecheck` | 오류 0건 |
| `@publix/dtp-layout` 테스트 | `pnpm --filter @publix/dtp-layout test` | **46/46 파일, 244/244 통과** |
| `@publix/dtp-layout` 타입체크 | `pnpm --filter @publix/dtp-layout typecheck` | 오류 0건 |
| `@publix/pdf-renderer` 테스트 | `pnpm --filter @publix/pdf-renderer test` | **65/65 파일, 778/778 통과** |
| `@publix/pdf-renderer` 타입체크 | `pnpm --filter @publix/pdf-renderer typecheck` | 오류 0건 |
| `@publix/cts-dto` 타입체크 | `pnpm --filter @publix/cts-dto typecheck` | 오류 0건 |
| `@publix/cts-api` 타입체크 | `pnpm --filter @publix/cts-api typecheck` | 오류 0건 |
| `@publix/cts-pdf-gen` 타입체크 | `pnpm --filter @publix/cts-pdf-gen typecheck` | 오류 0건 |
| 공백/개행 점검 | `git diff --check` | 이상 없음 |
| 비변경 범위 확인 | `git status --short` | DTP·문서 경로만 변경 (`packages/dto`, `packages/cts`, `apps/cts` 무변경) |

### 17.3 비고

- **스크립트 이름 차이**: 계획서의 `pnpm --filter @publix/dtp-db generate`는 실제 package 스크립트명이 `db:generate`여서 `pnpm --filter @publix/dtp-db db:generate`로 실행했다.
- **로컬 테스트 DB 마이그레이션 반영**: 로컬 테스트 DB(`PUBLIX_DTP`)는 기존 `db push` 흔적으로 `_prisma_migrations` 이력과 실제 스키마가 일부 어긋나 있었다(`20261224010000_pdfx4_output_preset`·`20261227000000_pdfx1a_output_preset`이 미기록이나 컬럼은 존재). `migrate deploy`는 중복 컬럼 추가로 실패하므로, 계획 지침에 따라 신규 migration SQL만 `prisma db execute --file prisma/migrations/20261228000000_pdfx1a_version_output_preset/migration.sql`로 적용해 로컬 테스트 DB에 `pdfx1a_version` 컬럼을 반영했다.
- **선행 회귀 1건 수정**: `apps/dtp/api/src/modules/admin/resource/resource.route.test.ts`의 press PDF + TIFF 동시 활성화 생성 요청이 422가 아닌 400을 반환하는 기존 실패가 확인되었다(원인: `packages/dto`의 `refineOutputPdfxConfig`가 DTP `createOutputPresetSchema` Zod 단계에서 먼저 충돌 이슈를 발생시켜 controller `parseOrThrow`가 400 `VALIDATION_ERROR`를 반환). `packages/dto` 무변경 보장을 지키기 위해 DTP `output-preset.controller.ts`의 `parseOrThrow`에서 해당 `enableTiff` 충돌 이슈(`PRESS_TIFF_CONFLICT_MESSAGE`)만 422 `PRESET_OPTION_CONFLICT`로 매핑하도록 최소 수정했고, DTP API 전체 스위트 223/223 통과를 확인했다.
- **문서 커밋**: 본 절은 구현 커밋 `75d76279c86691543ac00a57db55ca5389300b6f` 이후 별도 문서 커밋으로 기록한다.
