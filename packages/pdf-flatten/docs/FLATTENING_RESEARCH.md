# PDF 투명도 평탄화 — 연구·구현 대형 그림

> **성격:** 연구용 실험 프로젝트. callas pdfToolbox SDK(=Adobe Transparency Flattener)를 REA로 역분석해 상용 툴의 내부 동작을 규명하고, 자체 개발에 필요한 인력·시간·자금을 판단하기 위한 근거를 만든다. **외부 유출·상용화·오픈소스화 없음.**
> **현재 상태:** 역분석(§6.1~6.36)과 자체 구현을 완료했다. 평면 맵 원자 영역 분해·12개 블렌드 합성·셰이딩/텍스트 클립 벡터 보존·CMYK 색 모델 보존 래스터·AVHash2D 격자 휴리스틱·`flattenPdf` 래퍼까지 구현했고, 2026-12-26 갱신으로 AGM 스트로커 획→채움 배선·상수 셰이딩 접기·임베디드 타일 매니저·TS `quality` 노출·무음 실패 차단을 추가했다. `bash test/run-tests.sh`가 전부 통과한다. **구현 기준의 총정리는 `ARCHITECTURE.md`, 역분석 상세는 `REVERSE_ENGINEERING.md`(6·7절)다.**

> **정정(재검증, 2026-12-25):** 이 문서 곳곳에서 `determineAdaptiveTileBoundaries`를 복잡 영역을 나누는 함수로 적었으나 틀렸다. 복잡 영역은 `getNextTile`가 열거한다. 상용 분해는 곡선 arrangement가 아니라 그리드 셀 단위이다. 자세한 내용과 내 구현과의 차이는 `REVERSE_ENGINEERING.md`의 2.2와 5절에 있다. 이 문서에서 확정이라 적은 항목 가운데 함수 이름만 보고 적은 것이 있으니, 검증 등급은 그 문서의 4절을 따른다.

> **심층 정독(2026-12-25):** 이 문서의 2.4와 3.3은 함수 이름과 일부 본문만 보고 적은 요약이다. 함수 본문을 읽은 뒤의 파이프라인은 `REVERSE_ENGINEERING.md`의 3절과 6.9절에 있다.

---

## 1. 목적과 판단 기준

이 프로젝트가 답해야 할 질문은 두 개다.

1. **상용 툴(callas/Adobe)이 평탄화에서 정확히 무엇을 하는가** — REA로 내부를 확정.
2. **자체 개발로 같은 수준을 만들려면 얼마가 드는가** — 인력·시간·자금을 정량화.

이를 위해 "상용 SDK를 참조 오라클(reference oracle)로 삼고, 자체 구현의 출력을 그것과 대조해 품질 갭을 측정"하는 것이 검증의 핵심이다(§5).

---

## 2. 상용 툴이 실제로 하는 일 (REA 확정)

### 2.1 정체

callas pdfToolbox의 평탄화는 callas 자체 구현이 아니라 **Adobe PDFL + AGM(Acrobat Transparency Flattener)을 라이선스한 것**이다. 근거: `libDL210AGM.so`의 심볼(`AVAlphaFlattenPort`·`PPFlattener`·`AVAGMColorCompositor`), `libDL210pdfl.so`의 `PDPageHasTransparency`·`PDPageFlattenOC`, `.ppi`의 `ADBE:PDFlattener` 식별 문자열.

### 2.2 아키텍처 (심볼·디컴파일로 확정)

```
PPFlattener (인쇄 생산 드라이버)
  └─ AVFlatSettings                    ← 품질 휴리스틱 (평탄화 레벨·텍스트 옵션·적응 임계값)
  └─ AVAlphaFlattenPortManager          ← 페이지 → "타일/영역" 알파 기반 분해
       ├─ getNumberOfTiles / nextTile / getCurrentTile
       ├─ IsComplexityRun               ← 영역 복잡도 판정
       └─ getFlatteningPortForCurrentTile ← 영역→포트 매핑 (핵심)
  └─ AVAlphaFlattenPort                 ← 원자 영역
  └─ AVAGMColorCompositor               ← 영역별 색 합성
  └─ ShowPageB → 최종 출력
```

### 2.3 품질의 본체 = 세 개의 정교한 레이어

| 레이어 | 구현 근거 (심볼) | 오픈소스 갭 |
|---|---|---|
| **형상-정확 영역 분해** | `PlanarMap.cpp`·`Planarizer.cpp`·`TPlnrMap`·`OffsetObjMap` | Ghostscript는 넓은 영역 통째로 래스터화 |
| **벡터 보존 휴리스틱** | `SetTextOptions`·`SetMinimumStrokePath`·`SetAdaptiveThreshold`·`IgnoreSmallTextThreshold 12.0` | 텍스트/세선을 래스터로 무너뜨림 |
| **완전 블렌드/오버프린트** | `BlendRowPlanar<ADD*/SUB*> × {HardMix·Lighten·Overlay·Multiply·PinLight·ColorBurn·Exclusion·HardLight·SoftLight}` + `NZOverprintMode`·`setinkoverprint` | 특수 블렌드·오버프린트 조합 오차 |

### 2.4 역분석으로 확정된 완전한 파이프라인 (REA 디컴파일)

`AVHash2D`의 메서드가 평탄화 엔진의 래스터라이저 전체를 노출했다. 실제 알고리즘은 다음과 같다.

```
AVAlphaFlattenPortManager
  └─ computeTileBoundaries          ← 타일 생성 진입점
       ├─ 타일링 옵션 == 1: 균일 그리드 (X×Y 등분, 단순)
       └─ 그 외: AVHash2D::getNextTile  ← 복잡 영역 열거(재검증에서 정정)   

AVHash2D (2D 공간 해시 = 평탄화 래스터라이저)
  ├─ createNewGrid(w,h)            ← 페이지를 세밀 그리드로 분할
  ├─ AVHash2DAlphaRegionHeuristic   ← 페이지 디스플레이 트리를 방문하는 비지터
  │    ├─ visitLeaf / visitStrokeLeaf / visitGroup
  │    ├─ visitAlphaGroup / visitPathClipGroup / visitTextClipGroup
  │    └─ findObjectsInAlphaRegion  ← 알파 영역 탐색
  ├─ fill / stroke / extractPath    ← 벡터 경로를 그리드에 래스터화
  ├─ *BlendModeCBE                  ← 셀 단위 블렌드 분류 콜백
  │    ├─ intersectBlendModeCBE
  │    ├─ alphaRegDrawBlendModeCBE
  │    ├─ intersectionCountBlendModeCBE
  │    └─ complRegSmoothShadeDrawBlendModeCBE
  ├─ tryExtendVertical / tryExtendHorizontal  ← 복잡 셀을 수직/수평으로 병합(영역 성장)
  ├─ tryUseTopEdge / tryUseLeftEdge           ← 엣지 병합
  ├─ isAboveThreshold              ← 적응 임계값 판정 (래스터/벡터 결정)
  ├─ outputComplexAreas            ← 래스터화할 복잡 영역 출력
  └─ getNextTile                   ← 최종 타일 순회

AVAlphaFlattenPort (696B)           ← 타일 → 원자 영역 포트
AVAGMColorCompositor                ← 영역별 색 합성
  └─ "All" 예약 특별색 → GetNChannelAllCs, IsSpotColorCs 특별색 판별

isComplexityRun = (타일 인덱스==-1 && 상태==2)   ← 분해 불가 시 전면 래스터 폴백
```

**핵심 정정(재검증):** 상용 툴의 영역 분해는 곡선 arrangement가 아니다. `AVHash2D` 격자의 셀 위에서 `getNextTile`이 직사각형을 키워 복잡 영역을 얻는다(`REVERSE_ENGINEERING.md` 2.2.2). 셀 값은 그리는 쪽이 넘긴 코드(1·25·100)에 2단계의 윤곽 교차 수를 더한 값이다(`REVERSE_ENGINEERING.md` 6.3, 6.35).

---

## 3. 핵심 알고리즘: 형상-정확 영역 분해

### 3.1 문제 정의

투명 객체가 있는 페이지에서, **투명도가 실제로 상호작용하는 최소 영역만** 래스터화하고 나머지는 벡터로 유지한다.

### 3.2 경계 상자 접근 (v1, 완료) vs 형상-정확 접근 (다음)

| | 경계 상자(v1) | 형상-정확(Adobe) |
|---|---|---|
| 래스터화 단위 | 객체의 **축 정렬 사각형** | 객체의 **실제 도형 경계** |
| 투명 원의 예 | 정사각형 전체 래스터(네 귀퉁이 불투명 배경까지) | 원 영역만 래스터 |
| 난이도 | 단순 (구현 완료) | 계산기하학: 곡선 arrangement |

### 3.3 형상-정확 영역 분해의 실제 단계 (재검증에서 정정)

`REVERSE_ENGINEERING.md` 2.2를 따른다.

1. **격자.** `AVHash2D`는 분석 영역을 격자로 나누고 셀마다 16비트 값을 둔다.
2. **자격.** 값이 `hash+0x18`보다 큰 셀을 복잡 셀로 본다.
3. **열거.** `getNextTile`은 복잡 셀에서 시작해 직사각형을 키운다. 새 가장자리의 셀이 전부 복잡 셀이어야 늘어난다.
4. **출력.** `outputComplexAreas`가 `getNextTile`로 얻은 rect를 차례로 내보낸다.

**내 v1과의 차이(2026-12-26 갱신):** v1은 투명 객체의 경계 상자를 통째로 래스터화했고, 초기 R3은 셀 값으로 겹침 수를 썼다. 현재 `GridHash2D`는 바이너리와 같은 **그리는 쪽 코드(1/25/100) + 2단계 윤곽 교차 수** 모델과 `getNextTile`(완전 복잡 가장자리·셀 예산·0 지우기) 규칙을 구현했다(`REVERSE_ENGINEERING.md` 6.3, 6.35, 7.3). 세부 영역 분해는 평면 맵(`FlattenRegions`)이며, 임베디드 타일 매니저(모드 0/1/2)도 `TileManager`로 구현했다. 완전한 SDK 픽셀 E2E 대조는 라이선스로 여전히 차단된다.

### 3.4 어려운 지점 (전부 "구현량" 문제, 미해결 수학 아님)

- 곡선-곡선 교차의 수치 안정성(베지어 클리핑, 부동소수점 오차)
- 중첩 투명도 그룹(nested groups)의 분해 순서
- 클립 경로와 투명도의 상호작용
- 셀 경계가 글리프·셰이딩·이미지의 불규칙 경계를 가로지르는 경우

---

## 4. 엣지케이스 조합 행렬

평탄화 정확성은 다음 차원의 **곱집합**에서 검증해야 한다.

### 4.1 투명도 기능 (Transparency features)

| 기능 | PDF 표현 | v1 상태 |
|---|---|---|
| 상수 알파 | ExtGState `ca`/`CA` < 1 | ✅ 검증 |
| 블렌드 모드 | ExtGState `BM` (16종) | pdfium이 정확 합성, 미검증 |
| 소프트 마스크 | ExtGState `SMask` (Alpha/Luminosity) | pdfium 합성, 미검증 |
| 투명도 그룹 | XObject `/Group` (isolated/knockout) | pdfium 합성, 미검증 |
| 오버프린트 | `OP`/`op` (모드 0/1/2), `OPM` | pdfium 합성, 미검증 |

### 4.2 콘텐츠 유형 (Content types)

텍스트 · 벡터 경로 · 이미지 · 셰이딩(축·방사·함수) · 폼 XObject(중첩)

### 4.3 색공간 (Color spaces)

DeviceRGB/CMYK/Gray · ICCBased · CalRGB/CalGray · Lab · Separation/DeviceN(특별색) · Indexed · Pattern

### 4.4 폰트·클립·의도

CJK(한글)·서브셋 폰트 · 클립 경로(`W n`) · 렌더링 의도(relative/absolute)

### 4.5 조합 규모

4.1(5) × 4.2(5) × 4.3(8) ≈ **수십~수백 조합**. 이 중 "고위험" 조합(블렌드×오버프린트×특별색, SMask×한글, 그룹×셰이딩 등)부터 우선 검증한다.

---

## 5. 검증 방법론

### 5.1 완료된 검증 (v1)

- pdfium 렌더 합성: 반투명 빨강 → 핑크(255,128,128) 픽셀 확인.
- 벡터 보존: `mixed.pdf` 평탄화 후 불투명 파랑 **path 유지** + 투명 빨강 **image 래스터화**, 3색 정확.
- 영역 분해: 겹침 2개 → 7 원자 셀 정확.
- 회귀: 4종 픽스처 `bash test/run-tests.sh` ALL PASSED.

### 5.2 참조 오라클 (핵심 전략)

자체 구현의 정확성을 판정하는 기준은 두 개다.

1. **pdfium 렌더 대조** — 원본 PDF와 평탄화된 PDF를 **둘 다 pdfium으로 렌더**해 픽셀 단위로 비교. 평탄화는 "보이는 결과 불변"이 계약이므로, 픽셀 차이가 0(또는 허용 오차 내)이어야 정확하다.
2. **상용 SDK 대조** — 같은 입력을 callas pdfToolbox로 평탄화해 참조 출력을 만들고, 우리 출력과 (a) 픽셀, (b) 래스터화 영역의 면적(벡터 보존률), (c) 파일 크기를 비교한다. 이 비교가 "상용 대비 어느 정도인가"라는 원래 질문에 직접 답한다.

### 5.3 측정 지표

| 지표 | 의미 |
|---|---|
| 픽셀 차이 | 합성 정확성 (0에 가까울수록 좋음) |
| 래스터화 면적률 | 벡터 보존 품질 (낮을수록 Adobe에 근접) |
| 파일 크기 | §10.1 한계②(용량 폭증) 해소 정도 |

---

## 6. 로드맵 (남은 작업과 공수)

| 단계 | 내용 | 예상 공수 | 판정 기준 |
|---|---|---|---|
| R1 | 상용 SDK를 실행해 참조 평탄화 출력 생성 | 수 일 | SDK 라이선스 실행 확인, 참조 출력 확보 |
| R2 | pdfium 렌더 대조 하네스 (원본 vs 평탄화 픽셀 비교) | 수 일 | 픽셀 차이 측정 자동화 |
| R3 | 형상-정확 영역 분해 (그리드 래스터화 + 블렌드 분류 + 영역 성장) | 수 주 | 비정형 투명 도형의 최소 래스터화 |

### R3 구현 상태 (2026-12-26 갱신)

- **구현:** `GridHash2D`가 §6.1~6.7·§6.35의 격자(셀 코드 1/25/100 + 윤곽 교차 수, 클립 마스크)를 구현하고, `region_growing.cpp`는 `GetNextTile`에 위임한다. 평면 맵 `FlattenRegions`가 원자 영역을 만들고, 임베디드 타일 매니저는 `TileManager`(모드 0/1/2)로 구현했다.
- **바이너리와의 차이:** `GetNextTile`의 자격·시드·완전 복잡 가장자리·예산·0 지우기 규칙을 따르며, 복잡 타일 래스터는 현재 무제한 예산 인자를 사용한다(`REVERSE_ENGINEERING.md` 7.3). 셀 값 모델의 차이는 해소했다.
- **검증:** `test/run-tests.sh`가 타일 수, 임계값 분할, 픽셀 비교, 격자·타일 매니저·스트로커 단위 시험을 검사한다. 측정값은 `REVERSE_ENGINEERING.md` 5.4·7.4에 있다.
- **실험(2026-12-25):** 글자, 그라디언트, 블렌드 모드가 든 픽스처를 추가했고 페이지 단위 투명도 판정 오류를 고쳤다(`REVERSE_ENGINEERING.md` 6.18).
- **해소(2026-12-26):** 픽셀 격자 정렬(`floor/ceil`+1px 여유) 이후 격자 자체를 `grid_heuristic`으로 대체했고, 스트로커 획→채움 배선·상수 셰이딩 접기·타일 매니저·Quality 래퍼·무음 실패 차단까지 반영했다. 라이선스로 막힌 SDK 전체 평탄화 픽셀 대조(R1/R5, C3/C5)만 미검증이다.
| R4 | 엣지케이스 행렬 검증 (블렌드/SMask/그룹/overprint/특별색) | 수 주~수 개월 | 고위험 조합 픽셀·면적 지표 통과 |
| R5 | 상용 SDK와 정량 대조 보고 | 수 일 | 3개 지표 표로 갭 산출 |

**핵심 판단:** R3(형상-정확)가 유일한 "알고리즘적" 구간이고 표준 계산기하학으로 해결된다. R4는 순수 검증·정제 폭이다. **따라서 자체 개발 비용은 "형상-정확 분해 1명 수 주" + "엣지케이스 정제 1~2명 수 개월"로 추정**되며, 이는 Adobe 수십 년 누적 대비 압축된 투자로 같은 클래스의 동작을 재현할 수 있음을 뜻한다.

---

## 7. REA 추출 계획 (남은 역분석)

| 대상 | 질문 | 상태 |
|---|---|---|
| `AVAlphaFlattenPortManager::computeTileBoundaries` (616B) | 타일 생성 진입점 | ✅ 본문 정독 — 옵션 1은 균일 그리드만 만든다. 옵션 2의 적응형 타일은 타일 포트가 만든다(`REVERSE_ENGINEERING.md` 6.11, 6.10) |
| `AVAlphaFlattenPortManager::getFlatteningPortForCurrentTile` (616B) | 타일→포트 매핑 | ✅ 확정 — 타일 테이블(16B/Rect) → 포트(696B) |
| `isComplexityRun` (20B) | 복잡도 판정 | ✅ 본문 정독 — 타일 옵션 2의 복잡도 차례(현재 타일 번호가 -1)다. 전면 래스터 폴백이 아니라 타일 배열을 계산하는 차례다(`REVERSE_ENGINEERING.md` 6.11) |
| `AVAGMColorCompositor::init` (394B) | 합성기 초기화 | ✅ 확정 — "All" 예약 특별색 NChannel 처리, 특별색 판별 |
| `AVHash2D` 메서드 셋 | 영역 분해 알고리즘 | ✅ 확정 — 그리드+블렌드분류+영역성장 (아래가 남음) |
| `AVHash2D::determineAdaptiveTileBoundaries` (21K 코드 단위) | 본문은 읽었으나 역할을 앞서 잘못 적었다(`REVERSE_ENGINEERING.md` 2.2.3) | 역할 확정 — 타일 포트가 이 배열을 관리자의 타일로 쓴다(`REVERSE_ENGINEERING.md` 6.10) |
| `AVHash2DAlphaRegionHeuristic` 비지터 | 알파 영역 탐색 상세 | ✅ 본문 정독(`REVERSE_ENGINEERING.md` 6.6) |
| `BlendRow` 템플릿 | 블렌드 수식 | ✅ 1채널 버전 37개를 읽어 ISO 32000-1 표 136과 대조했다. 읽은 11개 모드가 모두 일치한다(`REVERSE_ENGINEERING.md` 6.16) |
| `AVAlphaFlattenPort::showPage`, `AVRasterizer::rasterizeComplexityRegion` | 페이지 평탄화의 순서 | ✅ 본문 정독. 파일로 내보내 읽었다(`REVERSE_ENGINEERING.md` 6.9, 6.15) |
| `AVPMManager`, `TPlnrMap` | 경로를 원자 영역으로 나누는 방법 | ⏳ 다음 — 원자 영역 데이터베이스만 읽었다(`REVERSE_ENGINEERING.md` 6.14) |
| `.ppi` `PlugInMain` → AGM 호출 그래프 | 상용 드라이버의 실제 설정 주입 | ⏳ 다음 |
