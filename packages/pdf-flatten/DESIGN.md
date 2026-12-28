> **초기 역분석 기록(아카이브)** — 현재 구현은 PDFium 및 레거시 서브커맨드를 제거한 PDF/X-1a 단일 모드로 [`ARCHITECTURE.md`](./ARCHITECTURE.md)를 참조.

# pdf-flatten — 투명도 평탄화 모듈 설계

> **상태:** 역분석(§6.1~6.34)과 구현을 마쳤다. 평면 맵 원자 영역 분해·12개 블렌드 합성·셰이딩/텍스트 클립 벡터 보존·CMYK 색 모델 보존 래스터·AVHash2D 격자 휴리스틱·`flattenPdf` TS 래퍼까지 구현했고, 2026-12-26 갱신으로 AGM 스트로커 획→채움 배선·상수 셰이딩 접기·임베디드 타일 매니저·TS `quality` 노출·무음 실패 차단을 추가했다. `bash test/run-tests.sh`가 전부 통과한다. **실제 구현 기준의 상세는 [`ARCHITECTURE.md`](./ARCHITECTURE.md), 역분석 근거는 `docs/REVERSE_ENGINEERING.md`다.**
> **목표:** PDF 투명도를 평탄화(flatten)하여 PDF/X-1a 등 투명도 금지 규격에서도 안전하게 출력할 수 있는 오픈소스 모듈. callas pdfToolbox SDK(=Adobe Transparency Flattener)를 REA로 역분석한 결과를 바탕으로, 오픈소스가 해결하지 못한 빈공간을 채운다.

---

## 1. 배경과 결정

원래 PDF/X-4 계획(`docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md` §10.1)은 투명도 평탄화를 "pdf-lib/TypeScript만으로 불가능, Ghostscript도 무사고 보장 불가"로 별도 후속 과제로 미뤘다. 이 문서는 그 후속 과제의 구현 설계다.

### 사용자 결정 (2026-12-25)

| 축 | 결정 |
|---|---|
| 입력 범위 | 임의 서드파티 PDF 전체 (블렌드·SMask·투명도 그룹 전부) |
| 벡터 보존 | 처음부터 Adobe급 영역 분해 + 벡터 보존 |
| 기반/라이선스 | pdfium (BSD-3-Clause) — 사유 코드베이스에 임베드 가능 |
| 언어/빌드 | C/C++, 리눅스 빌드 1차 목표 |
| 연동 | pdf-gen (`@publix/pdf-renderer`) 파이프라인 |

---

## 2. REA 역분석 결과 — 상용 SDK의 정체와 메커니즘

### 2.1 정체

`libDL210AGM.so`의 심볼(`AVAlphaFlattenPort`·`PPFlattener`·`AVAGMColorCompositor`·`AVFlatSettings`), `libDL210pdfl.so`의 export(`PDPageHasTransparency`·`PDPageFlattenOC`), `.ppi`의 `ADBE:PDFlattener` 식별 문자열로 확인:

> **callas pdfToolbox의 평탄화는 callas 자체 구현이 아니라 Adobe PDFL + AGM(Acrobat Transparency Flattener)을 라이선스한 것.** 즉 "상용 SDK 수준" = "Adobe Acrobat 수준".

### 2.2 평탄화 루틴 구조 (심볼·디컴파일로 확정)

```
PPFlattener (인쇄 생산 드라이버)
  └─ AVFlatSettings        ← 평탄화 품질 휴리스틱
  └─ AVAlphaFlattenPortManager  ← 페이지 → "타일/영역" 분해 (알파 기반)
       ├─ getNumberOfTiles / nextTile / getCurrentTile
       ├─ IsComplexityRun            ← 영역 복잡도 판정
       └─ getFlatteningPortForCurrentTile  ← 영역→포트 매핑
  └─ AVAlphaFlattenPort     ← 원자 영역
  └─ AVAGMColorCompositor   ← 영역별 색 합성
  └─ ShowPageB → 최종 출력
```

이 그림은 심볼 이름으로 그린 구조다. 함수 본문을 읽고 확인한 처리 순서는 `docs/REVERSE_ENGINEERING.md`의 6.9절에 있다. `IsComplexityRun`는 타일 옵션 2에서 타일 배열을 계산하는 차례를 뜻한다(같은 문서 6.11).

### 2.3 품질의 본체 = 벡터 보존 휴리스틱 (심볼로 복원된 설정)

| 설정 함수 | 의미 |
|---|---|
| `SetFlatteningLevel` | 평탄화 강도 |
| `SetTextOptions` / `SetMinimumStrokePath` / `SetAdaptiveThreshold` | 텍스트·세선·판정 임계값 |
| `SetPlanarMapOptions` | 평면 맵(planar map) 전략 |
| `SetUseComplexRegions` / `SetMaxFlatteningRecursion` / `SetMaxFlatteningTime` | 복잡 영역·상한 |
| `IgnoreSmallTextThreshold` (기본 12.0) / `MinDeviceResolution` (기본 600) | 기본 프리셋 |

### 2.4 완전한 블렌드/오버프린트 라이브러리

- 블렌드는 `BlendRow`·`BlendRowPlanar`·`BlendRowPreMultiply` 템플릿으로 구현되어 있다. 모드와 계열의 조합은 `ADD` 계열 17종, `SUB` 계열 11종이다(`ADD`는 가산 색 공간, `SUB`은 감산 색 공간). 읽은 11개 모드의 식은 ISO 32000-1:2008의 표 136과 일치한다(`docs/REVERSE_ENGINEERING.md`의 6.16).
- 오버프린트 전용 머신: `NZOverprintMode`·`setinkoverprint`·`CMYKoverprintpathprocs`·`DetectBlends`.

### 2.5 §10.1 한계 → Adobe 해결 메커니즘 매핑

| §10.1 한계 | Adobe 해결 | 오픈소스 갭 |
|---|---|---|
| ① 광범위 래스터화 | Planar Map 평면 세분화 (`PlanarMap.cpp`·`TPlanarizer`) | 영역 분해 부재 |
| ② 텍스트/세선 품질·용량 | FreeType 아웃라인 보존 + 텍스트/도형 분리 래스터러 | 벡터 보존 부재 |
| ③ 블렌드/오버프린트 오차 | 표준 블렌드 식(표 136과 일치)과 오버프린트 전용 머신 | 정밀 합성 부재 |
| ④ 조용한 폴백 | 명시적 port 실행 + FlattenerEventsHandler 콜백 | 무관측 폴백 |

---

## 3. 아키텍처 결정

### 3.1 pdfium의 능력 경계 (2026-12-25 재확인)

pdfium 162.x의 `fpdf_edit.h`는 **투명도 메타데이터와 페이지 객체 모델을 공개 API로 노출**한다:

- `FPDFPage_HasTransparency(page)` / `FPDFPageObj_HasTransparency(obj)` — 투명도 탐지
- `FPDFPageObj_GetFillColor/GetStrokeColor(...,&A)` — fill/stroke **알파** 조회
- `FPDFPageObj_SetBlendMode` — 블렌드 모드
- `FPDFPage_CountObjects`/`FPDFPage_GetObject`/`FPDFPageObj_GetType` — 객체 열거(TEXT/PATH/IMAGE/SHADING/FORM)
- `FPDFPage_GenerateContent` + `FPDF_SaveAsCopy` — 콘텐츠 재생성·저장

즉 pdfium은 순수 렌더러가 아니라 **편집 가능한 객체 모델**도 갖고 있다. 다만 이 객체 모델은 **무손실 왕복(faithful round-trip)을 보장하지 않는다**(복잡한 클립·DeviceN/Separation 색공간·오버프린트·정교한 텍스트 배치 등이 손실될 수 있음). 따라서:

- **탐지·합성·래스터**는 pdfium 객체 모델/렌더러로 한다(정확·간단).
- **벡터 보존 왕복(재출력)**은 pdfium의 `GenerateContent` 손실을 피하기 위해, 벡터 유지가 필요한 영역은 자체 재작성기로 재출력한다. 손실이 허용되는 단순 평탄화는 pdfium 편집 API로도 가능하므로 두 경로를 상황에 맞게 쓴다.

```
┌─────────────────────────────────────────────────────┐
│  flatten-pdf (C++ CLI, execFile 호출)               │
│                                                     │
│  [축 1] pdfium — 합성/래스터 (정확성 담당)          │
│     · 투명도 탐지 (그래픽 상태 스캔)                │
│     · 평탄화 불가 영역(블렌드/SMask/그룹) 정확 렌더  │
│                                                     │
│  [축 2] 재작성기 — 벡터 재출력 (보존 담당)          │
│     · 벡터 유지 영역 콘텐츠 스트림 재생성           │
│     · FreeType 글리프 아웃라인 (텍스트 보존)        │
│     · 최소 래스터 영역만 이미지로 임베드            │
└─────────────────────────────────────────────────────┘
```

### 3.2 pdf-gen 연동 경계

레포의 기존 패턴(`packages/imaging/src/image/image-to-pdf.ts`)이 `execFile('gs'/'magick')`로 외부 바이너리를 호출하는 방식과 동일하게, `flatten-pdf` CLI를 `execFile`로 호출한다. TS 래퍼는 `@publix/pdf-renderer`(또는 `@publix/imaging`)에 둔다.

```
input.pdf → flatten-pdf → flat.pdf (투명도 연산자 제거)
```

### 3.3 재작성기 구현 방향

레포에 이미 존재하는 PDF 리더/라이터를 재사용한다:
- `@publix/pdf-renderer`의 `classic-xref-reader.ts`·`pdf-object-tree.ts`·`pdf-content-reader.ts`·`pdf-resource-walker.ts`(PDF/X-4 구현에서 작성됨)는 TS다.
- C++ 재작성기는 이들과 동일한 파싱 계약을 C++로 이식하되, **콘텐츠 스트림 재생성(벡터 유지 + 래스터 임베드)**만 추가한다. pdfium은 파싱·합성·래스터 전용으로 쓰고, 재출력은 자체 C++ 재작성기가 담당한다.

---

## 4. 검증된 기준선 (2026-12-25)

- pdfium 162.0.8230.0 (bblanchon/pdfium-binaries, BSD)를 `vendor/`에 배치, `scripts/setup-pdfium.sh`로 재현 가능.
- CMake+Ninja 빌드 성공 (`build/flatten-pdf`).
- 스모크 테스트: 반투명(CA/ca 0.5) 사각형 PDF를 로드 → 150dpi 렌더 → BMP. 픽셀 검증에서 흰 배경 위 빨강(1,0,0)이 **정확히 (255,128,128)로 합성**됨 → pdfium 합성 정확성 확인.
- 투명도 탐지(M1): `FPDFPageObj_HasTransparency` + fill/stroke 알파로 상수 알파까지 정확히 검출(투명 `fill_a=128`, 불투명 `fill_a=255`). **주의:** 페이지 단위 `FPDFPage_HasTransparency`는 상수 알파(ExtGState `ca`/`CA`)를 "투명도"로 안 잡고(실측 `no`), 객체 단위 검사만 잡아낸다. 따라서 탐지는 **객체 단위**로 한다.

## 4a. 스펙-직역 참조 모델 검증 (2026-12-25 신설)

기존 검증(§6 렌더 비교)은 pdfium으로 원본과 평탄본을 둘 다 렌더해서 비교했기 때문에 **pdfium의 렌더 한계가 비교의 유일한 근거**였다. gs는 이 프로젝트가 존재하는 이유인 한계 그 자체이므로 비교 대상이 못 된다. 그래서 어떤 기존 엔진도 거치지 않는 세 번째 검증을 만들었다.

**ISO 32000-1 스펙-직역(spec-literal) 참조 모델.** `test/reference_model.py`가 평탄화 판정에 필요한 하위 집합을 Python(numpy)으로 다시 구현한다.

| 근거가 되는 스펙 | 구현 |
|---|---|
| §11.3.3 기본 합성 공식 | `Cr = (1 − αs)·Cb + αs·B(Cb,Cs)` (불투명 백드롭 단순형) |
| §11.3.5 표 136 | `Normal` `Multiply` `Screen` `Darken` `Lighten` (직역) |
| §11.3.6 / §11.5.4 | `ca`/`CA`/`BM`, SMask = 소스 알파 |
| §8.7.4.5 / 그림 8.13 | 축 셰이딩 + `FunctionType 2` 지수 보간 |
| §8.9.3 | 이미지 XObject, `/SMask` DeviceGray |

특징: (1) pdfium·gs·callas 어느것도 거치지 않는다 — 스펙 텍스트만 근거이고 나머지는 이 모듈의 직역이다. (2) 원본과 평탄본을 **같은** 참조 모델로 렌더하기 때문에 참조 모델 자체의 한계는 비교에서 상쇄된다. (3) 150 dpi로 렌더해서 평탄화의 래스터 해상도와 일치시킨다.

**검증 주체 = 부정 통제(negative control).** 참조 모델이 형식적으로 통과시키는 게 아니라는 것을 스스로 증명하도록, `verify_reference.py`는 매 실행마다 평탄본의 SMask α 255 → 200을 메모리에서 손상시켜 재렌더하고, 참조 모델이 이를 잡아내는지(내부 위반이 >1000인지) 단언한다. 실패하면 참조 모델이 무의미(vacuous)하다고 보고한다.

**실행.** `bash test/run-tests.sh`의 8번 검증. `transparent/overlap/mixed/separated/gradient/blend` 모두 PASS, `text.pdf`만 참조 모델 선언 범위 밖(글리프 모양)으로 skip — 알파 보존은 기존 6번 검증이 겸한다.

**한계(정직하게).** 참조 모델은 스펙을 직역한 것이지 인증된 다른 구현이 아니다. 특히 내가 스펙을 잘못 읽으면 참조 모델과 평탄 코드가 같은 오해를 공유할 수 있다(correlated error). 완화: 참조 모델은 평탄 코드와 전혀 다른 언어(Python)·전혀 다른 경로(스캔라인 + 직역 공식)로 쓰였고, 테이블 136의 각 수식은 ISO 원문에서 1:1로 옮겼다. callas 키코드 도착 시 실행 비교가 이 세 번째 근거를 또 하나 더한다.

---

## 5. 구현 마일스톤

| # | 단계 | 성공 기준 |
|---|---|---|
| M0 | pdfium 툴체인 + 스모크 렌더 | ✅ 완료 |
| M1 | 투명도 탐지 | ✅ 완료 (객체 단위, 상수 알파 포함) |
| M2 | 영역 분해 (planar map) | ✅ 완료 (경계 그리드 원자 셀) |
| M3 | 합성기 | ✅ 완료 (pdfium 렌더러 = 합성기, 영역 크롭) |
| M5 | PDF 재작성기 (v1: 풀래스터) | ✅ 완료 (투명도 제거·왕복 검증) |
| M4 | 벡터 보존 | ✅ 완료 (투명 영역만 래스터, 불투명 path 유지) |
| M6 | CLI + TS 래퍼 | ✅ 완료 (`flattenPdf` 래퍼, execFile — "배선 가능한 구조"만 제공, pdf-gen에는 배선하지 않음) |
| M7 | 테스트 스위트 | ✅ 완료 (셸 회귀 8종 — 8번은 스펙-직역 참조 모델 검증 + 부정 통제, 4a 절) |
| M8 | 바이너리 함수 본문 심층 정독 | ✅ 완료 (`docs/REVERSE_ENGINEERING.md`의 6절과 7절) |
| M9 | 타일의 픽셀 격자 기준 맞추기 | ✅ 완료 (floor/ceil + 1px 여유, `CropTiles` — 가장자리 1픽셀 차이 해소) |
| M10 | 평면 맵 원자 영역 + 합성 | ✅ 완료 (`flatten_core.{hpp,cpp}` — §6.25 arrangement/half-edge/ear-clipping, 12개 블렌드 §6.16) |
| M11 | 셰이딩 벡터 보존 | ✅ 완료 (`TryBakeShading` — 축/방사 C0/C1 알파 합성, §6.26/§6.31) |
| M12 | 텍스트 클립 보존 | ✅ 완료 (`WriteTextClip` — 글리프를 Tr 7 클립으로, 외곽선 아님, §6.12/§6.13) |
| M13 | CMYK/특수색 래스터 색 모델 보존 | ✅ 완료 (`cmyk.{hpp,cpp}` lcms2 + 출력 의도 ICC, §6.26/§8.9.3) |
| M14 | AVHash2D 격자 휴리스틱 | ✅ 완료 (`grid_heuristic.{hpp,cpp}` — 셀 코드 1/25/100, `getNextTile`/적응 타일, §6.1~6.7·§6.28) |
| M15 | 검증 브리핑 갭 해소 (2026-12-26) | ✅ 완료 — AGM PathStroker 포트·SDK 프로브·격자/획→채움 배선, `addCap`/`addJoin`/QuickStrokeLine 바이너리 일치, `addCurTextToList` 셀 워드 의미, DQ 스팬 시작 넛지, 상수 셰이딩 접기, `TileManager`, 복잡 타일 실패/`rewrite` 무음 누락 차단, TS `quality` 노출 |

> `M2`의 "경계 그리드"와 `region_growing`은 초기 근사다. 최종 복잡도 판정은 **M14의 `grid_heuristic`**이, 원자 영역 분해는 **M10의 평면 맵**이 담당한다. 구 v1/`region_growing` 코드는 진단 하위명령에서만 참조된다.
>
> **2026-12-26 갱신:** 별도 ISO 스트로커는 제거하고 AGM PathStroker 포팅(`contour_generator`·`path_stroker`·`offset_computer`·`thick_stroker`·`dash_stroker`·`path_stroker_runner`)을 격자와 평탄화 출력(`S/s`·`B/b` 획→채움)에 배선했다. SDK 프로브 A1~A5·B6~B8·C1·C2·C4와 비트 단위 일치한다. `ComplexTexts` 셀 입력/목록 ID, DQ 스팬 시작 넛지, 상수 셰이딩 접기, 임베디드 `TileManager`, 복잡 타일/`rewrite` 실패 처리, TS `quality` 래퍼가 해소됐다. 라이선스로 실행 대조가 막힌 C3·C5·전체 SDK E2E만 미검증으로 남는다.

### 5.1 M5 v1 함정 (구현 중 발견)

- pdfium의 **새 이미지 객체는 기본 크기가 1×1 point**다(`FPDFImageObj_SetBitmap`이 비트맵 크기를 자동 반영하지 않음). 페이지 전체를 덮으려면 `FPDFPageObj_Transform(image, page_w, 0, 0, page_h, 0, 0)`로 명시 스케일해야 한다.
- `FPDFPage_HasTransparency`(페이지 단위)는 상수 알파를 못 잡고, `FPDFPageObj_HasTransparency`(객체 단위)만 잡는다 — 평탄화 판정은 객체 단위로 한다.

---

## 6. 라이선스

- pdfium: BSD-3-Clause (Chromium PDF engine) — `vendor/licenses/pdfium.txt`.
- 이 모듈: pdfium과 동일한 BSD 계열로 유지해 사유 코드베이스 임베드 가능.
- 참조만 하는 Ghostscript(AGPL)·MuPDF(AGPL)는 **소스 복제 금지**, 알고리즘 참조만.
