> **초기 역분석 기록(아카이브)** — 현재 구현은 PDFium 및 레거시 서브커맨드를 제거한 PDF/X-1a 단일 모드로 [`ARCHITECTURE.md`](../ARCHITECTURE.md)를 참조.

# pdf-flatten — 상용 평탄화 엔진 역분석 상세 기록

> **대상:** callas pdfToolbox SDK `libDL210AGM.so`(Adobe Graphics Manager)의 투명도 평탄화 서브시스템.
> **목적:** 상용 툴이 평탄화에서 정확히 무엇을 하는지 항목별로 규명하고, 자체 C++ 구현(형상-정확 영역 분해 + 엣지케이스)의 설계 근거로 삼는다.
> **방법:** REA(Ghidra 12.2) 디컴파일 + 심볼 정독. 각 항목은 "역할 / 시그니처 / 실제 알고리즘 / 구현 시사점"으로 기록한다.
> **주의:** 이 문서는 구현의 단일 소스다. 추측은 `[추측]`으로 명시하고, 디컴파일로 확정된 사실만 사실로 표기한다.

> **재검증(2026-12-25):** 처음 쓴 뒤 본문을 읽지 않고 적은 주장을 다시 확인해 4절과 5절에 정정을 적었다. 가장 큰 정정은 복잡 영역을 나누는 함수가 `determineAdaptiveTileBoundaries`가 아니라 `getNextTile`라는 점이다.

> **심층 정독(2026-12-25):** 6절에서 함수 본문을 읽어 앞 절에 남긴 미확인 항목을 대부분 해소했다. 결과는 7절에 모았다. 가장 큰 결과는 페이지 평탄화의 전체 순서(6.9), 타일 옵션과 클라이언트 절차(6.11), 블렌드 식과 ISO 32000-1 표 136의 일치(6.16), 가장자리 차이의 원인(6.18)이다.
>
> **갭 해소 갱신(2026-12-26):** 검증 브리핑의 미배선·근사·결함 후보를 해소했다. 스트로커(AGM PathStroker)가 격자와 평탄화 출력(S/s·B/b 획→채움)에 배선됐고, `StrokeOutlinePath`의 별도 ISO 구현은 제거했다. `AVTextComplexityHash2D::addCurTextToList` 입력은 셀 워드(0=새 목록, 비영=1-기반 목록 ID)로 확정했다. `DQReduce3TStroke_T`의 정렬된 시작 넛지는 `x0&0xffff==0`일 때 0, 아니면 +1이다. 상수 셰이딩은 `flattenSmoothShadedRegion`의 상수 분기로 벡터 채움 접기, 타일 매니저(`TileManager`), 복잡 타일 래스터 실패·`rewrite` 무음 누락 차단, TS 래퍼 `quality` 노출을 구현했다. 라이선스로 실행 대조가 막힌 C3·C5·전체 SDK E2E만 남는다.

---

## 1. 아키텍처 개요 (확정)

평탄화 엔진은 **페이지를 디스플레이 트리로 파싱 → 여러 비지터가 트리를 순회하며 분석/분류 → 2D 그리드에 래스터화해 복잡도 지도 생성 → 영역 성장으로 최소 래스터화 영역 결정 → 타일별로 합성·재출력**하는 구조다.

### 1.1 핵심 클래스 계층 (역할)

| 클래스                                        | 역할                            | 핵심 함수 (크기)                                                                                      |
| --------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `AVArtTree`                                   | 페이지 콘텐츠의 디스플레이 트리 | `openGroup`/`addLeaf`/`closeGroup`                                                                    |
| `AVLeafNode`                                  | 경로(채움) 리프                 | `draw`(3385), `_intrinsicOpacityType`(865)                                                            |
| `AVStrokeLeafNode`                            | 스트로크 리프                   | `getOutline`(1447)                                                                                    |
| `AVAlphaGroupNode`                            | 투명도 그룹 노드                | 생성자(280)                                                                                           |
| `AVPathClipGroupNode` / `AVTextClipGroupNode` | 클립/텍스트 노드                | `replaceWithType3Pattern`(4039), `boundsPath`(1147)                                                   |
| `AVDictGroupNode`                             | 사전 그룹(폼) 노드              | 생성자(200)                                                                                           |
| `AVHash2D`                                    | 2D 그리드 래스터라이저          | `determineAdaptiveTileBoundaries`(3856), `getNextTile`(1762), `init`(1137), `outputComplexAreas`(833) |
| `AVAlphaFlattenPort`                          | 타일별 평탄화 포트              | `showPage`(6446), `newText`(1620), `GetNChannelAllCs`(1188)                                           |
| `AVAlphaFlattenPortManager`                   | 타일 매니저                     | `computeTileBoundaries`(616), `getFlatteningPortForCurrentTile`(616)                                  |
| `AVAGMColorCompositor`                        | 영역별 색 합성기                | `closeAlphaGroup`(2973), `addObject`(1906), `Composite`(1024)                                         |
| `AVRasterizer`                                | 복잡 영역 래스터화              | `rasterizeComplexityRegion`(9077), `getRasterizedAlphaPattern`(2512), `getRasterizedTextMask`(1444)   |
| `AVAtomicStackDatabase`                       | 원자 영역 계산                  | `makeDatabase`(5338), `getNextAtomicRegion`(2404)                                                     |
| `AVPMManager` / `AVPlanarizer` / `TPlnrMap`   | 평면 맵(planar map)             | —                                                                                                     |
| `AVGStatePort`                                | 저수준 그래픽 상태 드로잉       | `Fill`(950), `Stroke`(1898), `Clip`(434), `Show`(805)                                                 |
| `AVFlattenSession`                            | 평탄화 세션(전역 상태)          | —                                                                                                     |

### 1.2 비지터(트리 순회 전략) 목록

| 비지터                              | 역할                         |
| ----------------------------------- | ---------------------------- |
| `AVTreeDrawVisitor`                 | 트리를 실제로 그린다         |
| `AVTreeCompositeVisitor`            | 합성                         |
| `AVTreeInterleavedFlattener`        | 인터리브 평탄화(주 드라이버) |
| `AVTreePMVisitor`                   | 평면 맵 관리                 |
| `AVTreeObjectFlagsVisitor`          | 객체 플래그(불투명/이진)     |
| `AVHash2DComplexityRegionHeuristic` | 복잡 영역 탐색               |
| `AVHash2DAlphaRegionHeuristic`      | 알파(투명) 영역 탐색         |
| `AVHash2DComplexTextsHeuristic`     | 복잡 텍스트 → 아웃라인 변환  |
| `AVHash2DUnderneathObjectDetector`  | 투명 객체 아래 객체 탐색     |
| `AVHash2DFormOverlapDetector`       | 폼 겹침 탐색                 |
| `AVTreeExpandVisitor`               | 스트로크/텍스트 확장         |
| `AVTreeInfoCollector`               | 정보 수집                    |
| `AVPathUnionVisitor`                | 경로 합집합                  |

---

## 2. 항목별 상세 분석

> 아래는 정독(decompile) 순서대로 채워나간다. 각 항목은 "시그니처 → 실제 동작 → 구현 시사점" 구조.

### 2.1 `AVAlphaFlattenPortManager::computeTileBoundaries` (616B)

**시그니처:** `void computeTileBoundaries(AVAlphaFlattenPortManager* this)`

**확정된 동작:**

- `this + 0x10` = 타일링 옵션(`AGMFlatteningTilingOptions`)이다.
- **옵션 == 1** → 균일 그리드 타일링: `this+0x14`(그리드 X 수)·`this+0x18`(그리드 Y 수)를 읽어 `X×Y`개의 균등 셀을 `CBIBArray<BRVRealCoordRect>`로 생성. 각 셀 rect = `[col*cellW+left, row*cellH+bottom, (col+1)*cellW+left, (row+1)*cellH+bottom]` (cellW=(right-left)/X, cellH=(top-bottom)/Y).
- **옵션 != 1** → 이 함수는 아무것도 하지 않는다. 본문에 다른 분기가 없다.
- 결과 타일 배열은 `this+0x100`(배열)·`this+0x108`(개수)에 저장, `this+0x110`(현재 타일 인덱스)는 0으로 초기화.

**정정(재검증):** 앞서 이 자리에 "옵션 != 1이면 `AVHash2D::determineAdaptiveTileBoundaries`를 호출한다"고 적었으나 본문에 그런 호출이 없다. 다른 옵션의 타일을 어디서 계산하는지는 확인하지 못했다. 옵션 1의 균일 그리드는 내 v1의 "경계 그리드"와 같은 방식이다.

### 2.2 `AVHash2D`의 셀 값과 타일 함수 — 본문 정독, 재검증에서 정정

`AVHash2D`는 셀마다 4바이트 레코드를 둔다. 레코드의 1·2번째 바이트를 16비트 값으로 읽는다(`isAboveThreshold`). 이 값은 그리는 쪽이 넘긴 코드다(1, 25, 100). 값이 셀에 쌓이는 방식은 확인하지 못했다(6.3, 6.5).

#### 2.2.1 셀 값과 교차 판정 — 본문 정독

- **배열과 격자(`init`).** 배열은 `hash+0x20`이 가리키고 셀당 4바이트이다. 배열의 바이트 수가 한도를 넘으면 `init`은 셀을 넓혀 다시 계산한다. 셀 크기 인자가 0이면 72.0을 쓴다.
- **두 축.** 안쪽 인덱스는 `hash+0x60` 범위, 바깥 인덱스는 `hash+100` 범위이다. 어느 쪽이 가로인지는 확인하지 못했다.
- **복잡 셀(`isAboveThreshold`, `getNumComplexCells`).** 16비트 값이 `hash+0x18`보다 큰 셀이다.
- **교차 판정.** `resetIntersectionFlags(n)`는 스레드 로컬 플래그 A와 B를 지우고 비교 기준을 `n`으로 설정한다. `resetIntersectionCount`는 카운터 두 개까지 지운다.
  - `intersectBlendModeCB`: 덮인 셀마다 배경의 16비트 값을 `n`과 비교해 A 또는 B를 설정한다. 값을 바꾸지는 않는다.
  - `intersectionCountBlendModeCB`: 같은 일을 하고, 덮인 셀 수와 A가 설정된 셀 수도 센다.
  - `checkLastIntersection`: A와 B를 돌려준다. 객체의 경계가 분석 영역(`hash+0x80`부터 `0x8c`) 밖으로 나가면 B도 참으로 만든다.
- **값 1을 그리는 콜백.** `alphaRegDrawBlendModeCB`는 덮인 셀마다 `[1, 0, 0]`을 쓴다.
- **`mark`와 `fill`.** `mark`는 리프 종류에 따라 `fill`이나 `stroke`로 전달만 한다. `fill`은 곡선을 선분으로 평탄화한다(허용오차 `0.0001 / det(변환 행렬)`). 그 다음 경로가 덮는 구간마다 콜백을 부른다.

**확인하지 못한 것.** 내가 읽은 함수와 콜백은 어느 것도 `hash+0x20` 배열에 쓰지 않는다. 셀에 값을 쓰는 콜백은 함수 포인터로 불려서 호출 지점을 찾지 못했다(6.5). `n`과 `hash+0x18`이 같은 값인지도 모른다.

#### 2.2.2 `getNextTile` — 복잡 영역 열거 — 본문 정독

`outputComplexAreas`가 이 함수로 래스터화할 영역을 하나씩 꺼낸다. 주소 `0x27ddc0`에 있는 `AVRasterizer::rasterizeComplexityRegion`도 부른다(6.15). `0x280140`에 있는 함수는 확인하지 않았다.

1. 커서부터 순서대로 찾은 첫 복잡 셀을 시작 셀로 삼고 그 값을 0으로 지운다.
2. 직사각형을 한 줄씩 늘린다. 새 가장자리의 셀이 전부 복잡 셀이어야 늘어난다. 늘어난 셀의 값도 0으로 지운다.
3. 셀 예산(`maxCells`)이 모자라거나 어느 방향도 더 늘어나지 않으면 멈춘다. `outputComplexAreas`는 예산으로 `0xFFFFFFFF`를 넘긴다.
4. 영역 rect와 쓴 셀 수를 돌려주고, 더 남은 셀이 있으면 참을 돌려준다.

`outputComplexAreas`는 루프 앞뒤로 값 배열을 복사하고 되돌린다. 그래서 `getNextTile`이 지운 값은 루프가 끝난 뒤 원복된다.

#### 2.2.3 `determineAdaptiveTileBoundaries` (3856B) — 본문 정독, 역할 재정의

**시그니처:** `void determineAdaptiveTileBoundaries(uint threshold, CBIBArray<BRVRealCoordRect>& out)`

확인된 호출자는 `AVHash2DComplexityRegionHeuristic`의 19바이트 래퍼 하나다. 이 함수가 채운 배열은 타일 포트가 관리자의 타일 배열로 쓴다(6.10).

```
1. 셀마다 라벨 1바이트를 0으로 둔다. threshold(param_1)가 0이면 4000으로 둔다.
2. 라벨이 없는 셀 가운데 16비트 값이 가장 큰 셀을 시작 셀로 삼는다.
   값이 0인 셀도 시작 셀이 될 수 있다. 그래서 격자 전체가 타일로 나뉜다.
3. 한 번의 반복에서 아직 살아 있는 방향을 각각 검사한다.
   - 격자 끝에 닿으면 그 방향은 없앤다.
   - 누적 값에 새 가장자리의 값을 더한 것이 threshold보다 크면 없앤다.
   - 이번 반복에 검사한 방향 가운데 가장자리가 가장 긴 방향만 남긴다.
     한 축 방향으로 늘릴 때 가장자리 길이는 다른 축의 현재 길이다.
     길이가 같으면 나중에 검사한 방향이 늘어난다.
4. 남은 방향이 하나도 없으면 rect로 내보내고 2로 돌아간다.
   라벨을 쓴 횟수가 전체 셀 수에 닿을 때까지 반복한다.
```

**정정(재검증):** 앞서 이 함수를 "복잡 영역을 나누는 형상-정확 분해의 본체"로 적었고 내 구현의 근거로 삼았다. 둘 다 틀렸다. 복잡 영역은 2.2.2의 `getNextTile`가 열거한다. 또 앞서 "새 가장자리에 값이 있는 셀이 있어야 늘어난다"고 이해했으나 그런 조건은 본문에 없다. 값이 0인 빈 셀로도 누적 값이 threshold 안이면 계속 늘어난다.

### 2.3 `AVHash2D` 휴리스틱 비지터 (알파/복잡 영역 탐색)

`AVHash2DAlphaRegionHeuristic`·`AVHash2DComplexityRegionHeuristic`·`AVHash2DComplexTextsHeuristic`·`AVHash2DUnderneathObjectDetector`·`AVHash2DFormOverlapDetector` 5종이 `AVArtTree`를 순회하며 각각의 "래스터화 대상"을 찾는다.

#### `ComplexityRegionHeuristic::visitLeaf`(1159B) — 확정

`this+0x20`(모드 필드)가 리프 분류 전략을 결정한다:

- **모드 0** → `mark(leaf, alphaRegDrawBlendModeCB)` — 알파 영역 분류
- **모드 1** → `fill(path, complRegSmoothShadeDrawBlendModeCB)` — 스무드 셰이딩 분류
- **모드 2** → `computeRasterClip` + 곡선 평탄화 — 래스터 클립 계산
- **모드 3** → `resetIntersectionFlags` + `mark(leaf, intersectBlendModeCB)` + `checkLastIntersection` — 교차 분류

**모드 3의 동작(재검증에서 관련 함수 본문을 읽어 확인):** 휴리스틱 필드 `this+0xb8`를 비교 기준 `n`으로 넘기고(`resetIntersectionFlags`), 리프를 `intersectBlendModeCB`로 그린 다음 `checkLastIntersection`으로 결과를 읽는다.

- A(값이 `n`보다 큰 셀이 있다)만 참이면 리프 플래그에 `4`를 설정한다.
- A가 참이고 B(값이 `n` 이하인 셀이 있거나 경계가 분석 영역 밖으로 나감)도 참이면 `0x100`을 설정한다.
- A가 거짓이면 아무 비트도 설정하지 않는다.

플래그 `4`와 `0x100`의 이름과 이후 쓰임은 확인하지 못했다. 클립 경로(`param_1+0x40`)가 있으면 `openPathClip`과 `closeClip` 사이에서 자식을 방문한다.

**구현 시사점:** 상용 엔진은 객체가 "값이 임계값을 넘는 셀"과 겹치는지를 이렇게 판정한다. 내 구현은 셀 값으로 "투명 객체의 경계 상자가 겹치는 수"를 쓰고, 셀 값이 0보다 큰지로 자격을 정한다. 두 값이 같은 뜻인지는 확인하지 못했다.

#### `AlphaRegionHeuristic::findObjectsInAlphaRegion`(353B) — 확정

루프로 `AVArtTree::select` + `AVTreeVisitor::traverseTree`를 반복하며 알파(투명) 영역을 찾는다. 각 반복에서:

- 트리의 한 영역을 선택, 비지터 순회로 알파 영역 객체 마킹
- 영역 bounds 계산(빈 영역은 `0x4efffffe`/`0xcefffffe` 센티널)
- `AVHash2D::init`으로 해당 영역 그리드 초기화 + `setDrawingEmphasis(1)`(알파 영역 모드)
- 알파 영역이 없을 때까지 반복

즉 "아트 트리에서 투명도가 실제로 존재하는 영역을 찾아 그리드에 마킹"한다.

#### 나머지 비지터 — 본문 정독한 것과 읽지 않은 것

- `ComplexTextsHeuristic::convertComplexTextsToOutlines`(627B, 본문 정독): 조건을 만족하는 리프의 윤곽을 얻어(`getOutline`) `replaceWithMaskedNode`로 다른 노드로 바꾼다.
- `UnderneathObjectDetector::visitLeaf`(418B, 본문 정독): 특정 조건의 리프를 `mark(leaf, alphaRegDrawBlendModeCB)`로 그린다. 이 조건이 "투명 객체 아래의 객체"를 뜻하는지는 이름에서 추론한 것이다.
- `FormOverlapDetector::visitLeaf`(296B, 본문 정독): 리프 플래그의 비트 1이 설정된 경우 `mark(leaf, alphaRegDrawBlendModeCB)`로 그린다.
- `FormOverlapDetector::visitDictGroup`(1033B, 본문 정독): 그룹의 경계 사각형을 임시 리프로 만들어 `intersectionCountBlendModeCB`로 그린다. 그 결과로 "값이 0이 아닌 셀과 겹치는 면적"의 백분율을 계산해 그룹에 저장하고 자식으로 내려간다. 셀 값을 남기는 마킹은 하지 않는다.
- 6.6절에서 이어서 읽은 것: `UnderneathObjectDetector::visitDictGroup`(653B)과 두 휴리스틱의 `visitAlphaGroup`·`visitPathClipGroup`·`visitTextClipGroup`.

**정정(재검증):** 앞서 "모든 비지터가 `mark` 또는 `fill`로 셀 비용을 누적한다"고 적었다. `FormOverlapDetector::visitDictGroup`는 그 패턴과 다르다. 또 앞서 `convertComplexTextsToOutlines`가 `replaceWithType3Pattern`도 부른다고 적었으나 본문에서 본 호출은 `replaceWithMaskedNode`뿐이다. 비지터들이 그리는 값이 내가 구현에 쓴 "겹침 수"와 같은 뜻인지는 확인하지 못했다.

### 2.4 `AVAlphaFlattenPort::showPage` (6446B/43K 단위)

**시그니처:** `void showPage(const AVPtr<AVPort>&, const AVProgress&, BasePort*)`

**확정된 역할(본문 정독은 6.9):** 페이지의 내용을 투명도 유무에 따라 세 경로로 나누어 처리한다. 투명도가 없으면 트리를 그대로 그린다. 투명도가 있으면 알파 영역을 찾고, 복잡 영역을 정하고, 원자 영역으로 평탄화한 뒤, 복잡 영역을 한 번 더 래스터화한다. 세부 순서는 6.9절에 있다.

**구현 시사점:** 내 구현은 6.9절 경로 B의 4번과 8번에만 대응한다. 원자 영역으로 나누어 영역마다 평탄화 방법을 고르는 단계(경로 B의 7번)는 내 구현에 없다.

### 2.5 `AVAGMColorCompositor` 합성기

**확정된 구조:**

- `Composite`(1024) — 픽셀 단위 블렌드 수행
- `addObject`(1906) — 객체 하나를 합성에 추가
- `openAlphaGroup`(1542)/`closeAlphaGroup`(2973) — 알파 그룹 열기/닫기
- `CompositorState::init`(465) — 합성 상태 초기화
- `getResult`(399) — 합성 결과 획득
- `BlendModeIsWhitePreserving`(20) — 블렌드 모드가 흰색 보존인지
- `init`(394) — 확정: "All" 예약 특별색 → `GetNChannelAllCs`, `IsSpotColorCs` 특별색 판별

#### 2.5.2 `addObject` — 객체 합성 파이프라인 (확정)

**시그니처:** `void addObject(const ColorSpace*, const float* color, float alpha, float coverage, const AVLeafNode*)`

**확정된 동작 (객체 → 픽셀 합성의 전 과정):**

1. **색 변환 설정.** `ConvertColorSetup`/`ConvertColorSetupCache::Setup`으로 객체 색공간을 합성기의 색공간으로 변환한다. 특별색(NChannel)은 `GetNChannelProcessCs`로 프로세스 색으로 변환한다(`case 5` = NChannel).
2. **전달 함수(transfer) 적용.** `CTransfer::GetTables`로 객체 색상을 LUT 기반으로 변환한다.
3. **오버프린트 판정.** `GetOverPrintMode_ColorSpc_GState`로 오버프린트 모드를 판정한다(`uVar3 & 8` = 오버프린트 플래그 비트).
4. **블렌드 모드 제한.** 비특별색(`this[8]==0`)일 때 비트마스크 `0xef7 >> (blend_mode & 0x1f)`로 허용 모드를 판정.
5. **채널별 상태 저장.** 각 색 채널마다 (색값, 전달함수, 리프노드, 깊이)를 합성기 내부 배열(this+0x50/0x70/0x90/0xb0/0xc4)에 기록.
6. **픽셀 합성 위임.** `Composite(local_58, alpha*255, coverage*255, blend_mode, overprint_flag, color_state, ...)` 호출 — 즉 2.5.1의 픽셀 단위 합성으로 위임.

**구현 시사점:** 객체 합성 = 색변환(특별색→프로세스) → 전달함수 → 오버프린트 판정 → 채널 상태 → 픽셀 블렌드의 순서다. pdfium이 이 전 과정을 렌더 시 정확히 수행하므로 자체 구현 시 이 순서를 명시적으로 재현할 필요는 없고, "특별색+오버프린트+블렌드" 조합의 기대 동작을 검증하는 데 참조한다.

#### 2.5.1 `Composite` — 합성 수학 (확정)

**시그니처:** `void Composite(uchar* dst, uchar alpha, uchar coverage, AGMBlendingMode, char, ColorState*, bool)`

**확정된 동작:**

1. **룩업 테이블 기반 알파 합성.** `gMul8x8Div255Table`(=(a*b)/255)과 `gDiv8x8Mul255Table`(=(a/b)*255) 두 테이블로 8비트 알파 블렌딩을 수행한다. 이는 **프리멀티플라이드 알파 합성**의 전형이다: `result = existing * (1−factor) + incoming * factor` (정수 반올림 `+0x80 >> 8`).
2. **두 블렌드 경로.** `BlendOneOverprint`(오버프린트 합성)와 `BlendOneColor`(일반 단일색 블렌드)로 분기한다. 오버프린트 조건(`param_6`, `param_7[0x218]`)이 충족되면 오버프린트 경로를 탄다.
3. **특별색 블렌드 모드 제한.** `this[8]==1`(특별색, `IsSpotColorCs`)이면 비트마스크 `0x1e21 >> (blend_mode−3)`로 **허용 블렌드 모드만** 통과시킨다. 즉 특별색에는 전체 16종이 아니라 일부 블렌드만 적용된다.
4. **색공간 채널 수 동적 판독.** `*(colorSpace + 0x20) − *(colorSpace + 0x1c)` = 채널 수. `iVar14==6`(NChannel)·`==3`(특정 색공간)일 때 분기하며, 3이면 블렌드 모드를 무효화(`iVar11=0`).

**구현 시사점:** 합성은 이미 pdfium이 정확히 수행하므로 v1에서 재구현 불필요. 다만 특별색 블렌드 제한(비트마스크)은 자체 검증기에서 특별색+블렌드 조합의 기대 동작을 정하는 데 참조가 된다. 룩업 테이블 방식(`(a*b)/255`)은 고성능 요구 시 채택 가능.

#### 2.5.3 `openAlphaGroup` — 투명도 그룹 열기 (확정)

**시그니처:** `void openAlphaGroup(const ColorSpace*, float alpha, float alpha2, AGMBlendingMode, unsigned int flags, const GStateColorOptions*)`

**확정된 동작:**

1. **상태 스택 push.** `PushState`로 합성기 상태를 스택에 저장(투명도 그룹 중첩).
2. **알파·블렌드 저장.** `0xda = alpha*255`, `0xdb = alpha2*255`, `0xdc = blend_mode`.
3. **그룹 플래그(격리/녹아웃).** `flags & 1` = isolated(격리), `flags >> 1 & 1` = knockout(녹아웃). 이는 PDF `/Group << /I /K >>`의 두 플래그다. `0x98` = isolated, `0x99` = knockout.
4. **비녹아웃(`flags&1==0`)** — "아래"(under) 색 채널(0xba/0xbb)을 "위"(over) 채널(0x9a/0x9b)로 복사: 그룹이 아래 내용과 블렌드됨.
5. **녹아웃(`flags&1!=0`)** — 그룹 색공간(param_1)을 설정하고, `ColorSpaceList::AddColorSpace`로 색공간 목록을 모은 뒤 `ColorSpaceNChannel::Create`로 NChannel을 생성, `GetSubSpaceChannels`로 특별색 채널 분해. 즉 녹아웃 그룹은 특별색을 NChannel로 관리한다.

**구현 시사점:** 투명도 그룹의 `I`/`K` 플래그 처리가 pdfium 렌더에 이미 포함되므로 자체 구현에서 별도 재현 불필요. 다만 녹아웃 그룹의 특별색(NChannel) 분해는 "특별색+녹아웃 그룹" 조합의 기대 동작 검증에 참조된다.

#### 2.5.4 `getResult` — 합성 결과 추출 (확정)

**시그니처:** `void CompositorState::getResult(float* color, float& alpha)`

**확정된 동작:**

- `alpha = this[0xe1] / 255.0` — 누적된 알파(8비트, Composite가 기록).
- `color[i] = this[0xba + i] / 255.0` — 누적된 색(8비트 "result" 버퍼).

즉 합성기는 결과를 **8비트 고정소수점 버퍼**(색 0xba, 알파 0xe1)에 누적하고, `getResult`가 float(0..1)로 변환해 추출한다.

**구현 시사점:** 합성기의 상태는 "채널별 8비트 누적 버퍼 + 알파"로 단순하다. pdfium 렌더 결과를 직접 사용하므로 자체 재현 불필요.

#### 2.5.5 `closeAlphaGroup` — 그룹 닫기 (확정)

**시그니처:** `void closeAlphaGroup(const CTransfer*)`

**확정된 동작 (openAlphaGroup의 역, 그룹 합성 완결):**

1. **알파 병합.** `MergeAlphas`로 그룹 알파(0xda/0xdb)를 부모 누적 알파(0xe1/0xe3)에 병합.
2. **역프리멀티플라이 블렌드.** 그룹 결과를 부모 배경으로 되돌려 합성한다. 핵심 수식:
   `factor = (1<<15) / alpha`, `result = (over − under) × factor + over` (클램프 [0,255]).
   여기서 `over`(0x9a) = 그룹 누적 색, `under`(0xba) = 배경 색. 즉 그룹의 프리멀티플라이된 색을 언프리멀티플라이해 부모와 재합성.
3. **상태 pop.** `PopState`로 부모 합성 상태 복원.
4. **최종 합성.** 색 변환 + 전달함수 + `Composite`로 그룹 결과를 부모에 기록.

**구현 시사점:** 투명도 그룹은 "열기(push+알파 저장) → 객체 합성(addObject/Composite) → 닫기(역프리멀티플라이 블렌드백+pop)"의 스택 구조다. pdfium이 정확히 수행하므로 자체 재현 불필요. 다만 그룹의 언프리멀티플라이 수식 `(over−under)×((1<<15)/alpha)+over`는 그룹 합성의 기대 동작 검증 기준이 된다.

### 2.6 `AVRasterizer` 래스터라이저

#### 2.6.0 `outputComplexAreas` — 복잡 영역 출력 (확정)

**시그니처:** `void outputComplexAreas(const AVFlattenSession&)`

**확정된 동작:**

1. RasterPort에서 평탄화 결과 이미지 획득, `AVFlattenerEvents::_complexityRegion` 콜백으로 복잡 영역 보고.
2. 셀 비용 맵(this+0x20)을 임시 복사.
3. **`getNextTile(this, &index, &rect, &count, 0xffffffff)`** 루프로 각 타일 rect를 순회.
4. 타일마다 `AVFlattenerEvents::newObject`로 **타일 rect(사각형 경로)**를 "새 객체"로 보고 — 즉 각 타일 = 래스터화할 복잡 영역 하나.

**구현 시사점:** 내 재작성기의 "타일별 래스터 임베드"는 이 `getNextTile` 루프와 같은 역할을 한다. 바이너리는 `rasterizeComplexityRegion` 안에서 `getNextTile`을 부르며 타일마다 칸 수 예산을 넘긴다(6.15). `determineAdaptiveTileBoundaries`가 만든 배열은 이 경로에서 쓰지 않는다. 그 배열은 타일 포트가 쓴다(6.10).

#### 2.6.1 `rasterizeComplexityRegion`(9077B/63K 단위) — 역할 확정

**시그니처:** `void rasterizeComplexityRegion(const AVPath*, AVHash2D&, AVPtr<AVDrawStreamOptimizer>&, const AVProgress&, bool, const BRVRealCoordRect*)`

**확정된 역할(본문 정독은 6.15):** 복잡 영역을 타일마다 출력한다. 세션 flags의 `0x1000` 비트가 꺼져 있으면 타일을 평평한 색으로 채우고, 켜져 있으면 이미지로 만든다. 타일의 크기는 `getNextTile`에 넘기는 칸 수 예산으로 정한다.

**구현 시사점:** 내 구현에는 이미지 방식만 있다. 평평한 색으로 채우는 방식과 칸 수 예산 계산은 내 구현에 없다.

#### 2.6.2 `BlendRowPlanar<ADDMultiply>` — 블렌드 수식 완전 해독

**시그니처:** `BlendRowPlanar<ADDMultiply<float>, 3, float, CCTraitsBRVFloat>(CompLocator*, bool&, ColorLocator const&, ChunkAlloc*, ...)`

**확정된 블렌드 공식 (Multiply, ADD/RGB 계열):**

```
alpha = 1 - (1 - src_alpha) * (1 - dst_alpha)   ← 알파 합성
result = dst + (src * dst - dst) * alpha        ← multiply 블렌드 + 프리멀티플라이드 보간
```

이는 ISO 32000-1:2008 표 136의 Multiply와 같은 식이다. 대조 결과는 6.2절과 6.16절에 있다.

#### 2.6.3 `BlendRowPlanar<SUBMultiply>` — 본문 정독(재검증에서 추가)

SUB 계열(4채널, 8비트)의 Multiply는 ADD 계열과 식의 꼴이 다르다. 룩업 테이블 `gMul8x8Div255Table[a × 256 + b] = a × b / 255`로 계산한다.

```
α        = 255 − (255 − α₁)(255 − α₂) / 255
blended  = dst + src − dst × src / 255
out      = dst + (blended − dst) × α / 255
```

α가 0이면 `dst`를 그대로 쓰고, α가 255면 `blended`를 쓴다. `blended`는 `1 − (1 − dst)(1 − src)`와 같은 식이다. ISO 32000-1:2008의 11.3.4는 감산 색공간의 값을 더하기 형태로 바꾸라고 정한다. 대조 결과는 6.2절과 6.16절에 있다. 보간식의 부호 처리는 디컴파일 결과가 불완전해 내가 식으로 옮긴 것이다.

**정정(재검증):** 템플릿 이름을 모두 세었더니 ADD 계열 17종, SUB 계열 11종이다. 앞서 적은 "16종"은 틀린 수다. 재검증 시점에는 ADD Multiply와 SUB Multiply 두 종류만 읽었다. 6.16절에서 1채널 버전 37개를 더 읽었다. 앞서 "합성기·블렌드·그룹 전부 pdfium으로 커버 확정"이라 적었으나, 이는 바이너리를 다 읽어서가 아니라 pdfium이 PDF 표준을 구현한다는 사실에 기둔 판단이다.

**결정적 결론:** 읽은 블렌드 모드의 식은 ISO 32000-1 표 136과 일치한다(6.16). pdfium이 같은 식을 쓰는지는 이 문서에서 확인하지 않았다.

### 2.7 `AVAtomicStackDatabase` 원자 영역

- `makeDatabase`(5338) — 원자 영역 데이터베이스 구축
- `getNextAtomicRegion`(2404) — 다음 원자 영역 획득

---

## 3. 종합 — 평탄화 엔진의 완전한 알고리즘 (정독 종합)

6.9절에서 읽은 `showPage`의 순서를 기준으로 다시 적은 파이프라인이다.

```
 1. 파싱     PDF → AVArtTree (디스플레이 트리: Leaf/Stroke/Group/AlphaGroup/PathClip/TextClip/DictGroup)
 2. 분기     알파 그룹이 하나라도 있으면 평탄화 경로(B), 없으면 그대로 그리기(A) (6.9)
 3. 알파 영역 findObjectsInAlphaRegion: 휴리스틱이 격자에 표시한다 (6.6)
 4. 복잡 영역 ComplexityRegionHeuristic: 격자의 셀에 코드를 그린다.
              16비트 값은 그리는 쪽이 넘긴 코드다(1, 25, 100) (6.3). 임계값은 세션 +0x4에서 온다 (6.5)
 5. 원자 영역 AVPMManager와 AVAtomicStackDatabase가 경로를 겹침별로 나눈다 (6.14)
 6. 평탄화   AVTreeInterleavedFlattener → AVFlattener::flatten이 영역마다 방법을 고른다.
              일정한 색, 그라디언트 근사, 글자 클립, 래스터화 중 하나다 (6.12)
 7. 래스터화 rasterizeComplexityRegion: 복잡 영역을 타일마다 평평한 색 또는 이미지로 낸다 (6.15)
 8. 합성     AVAGMColorCompositor: 8비트로 누적하고 특수색에는 일부 블렌드 모드만 허용한다 (6.17)
```

**내 구현(R3)의 청사진 (확정):**

| 상용 구성요소                                                    | 내 구현 매핑                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| AVArtTree + 비지터                                               | pdfium 페이지 객체 열거(FPDFPage_GetObject)                                                                                 |
| AVHash2D 그리드 + 비용 맵                                        | 페이지를 N×M 그리드로 분할, 셀별 복잡도 배열                                                                                |
| fill/stroke (적응 평탄화 + 블렌드 콜백)                          | pdfium 렌더로 셀 커버 판정 + 투명/블렌드 셀 비용 증가                                                                       |
| `getNextTile` (복잡 영역 열거)                                   | **직접 구현**(`GridHash2D::GetNextTile` in `grid_heuristic.cpp`; `region_growing.cpp`는 이를 위임). 셀 값은 코드+윤곽 교차 수(6.35)이고 커서 순서·완전 복잡 가장자리·셀 예산·0 지우기 규칙을 그대로 따른다 |
| AVAGMColorCompositor (합성)                                      | pdfium 렌더러 (이미 정확)                                                                                                   |
| showPage (재출력)                                                | 내 재작성기(v1 완료) + 타일별 래스터 임베드                                                                                 |
| AVPMManager와 원자 영역 (6.14)                                   | 없음. 내 구현은 페이지를 한 번 렌더해 통째로 자른다                                                                         |
| AVFlattener::flatten의 방법 선택 (6.12)                          | 없음. 내 구현에는 이미지 방식만 있다                                                                                        |
| AVTiledAlphaFlattenPort와 AVAlphaFlattenPortManager (6.10, 6.11) | 없음. 내 구현은 타일을 클립 없이 한 번에 합성한다                                                                           |

**심층 정독 뒤의 결론:** 복잡 영역은 `getNextTile`가 열거한다. 합성과 래스터화는 pdfium이 대신한다. 셀 값은 바이너리와 같은 코드+윤곽 교차 수 모델로 구현했고(`GridHash2D`), 영역 분해는 평면 맵(`FlattenRegions`)이다. 5.2의 겹침 수 모델 표는 구 이력이며 현재 코드에는 없다.

---

## 4. 검증 등급

재검증(2026-12-25)에서 주장마다 아래 등급을 붙였다. "서명만"은 본문을 읽지 않고 함수 이름과 인자, 호출 수만 보고 적은 것이다.

| 항목                                                                                                                                                                                                                                       | 등급                | 비고                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------- | ------------------------------------------------------ |
| 클래스와 비지터의 이름·크기                                                                                                                                                                                                                | 심볼 표             | 역할은 이름에서 추론한 것이 많다                       |
| `computeTileBoundaries`                                                                                                                                                                                                                    | 본문 정독           | 옵션 1의 균일 그리드만 있다. 다른 옵션의 호출은 없다   |
| `getFlatteningPortForCurrentTile`, `isComplexityRun`                                                                                                                                                                                       | 본문 정독           |                                                        |
| `AVAGMColorCompositor`의 `init`·`Composite`·`addObject`·`openAlphaGroup`·`closeAlphaGroup`·`getResult`                                                                                                                                     | 본문 정독           |                                                        |
| `AVHash2D`의 `init`·`isAboveThreshold`·`getNumComplexCells`·`mark`·`checkLastIntersection`·`resetIntersectionFlags`·`resetIntersectionCount`, 콜백 3종                                                                                     | 본문 정독           | `init`은 두 축의 방향을 확정하지 못했다                |
| `getNextTile`                                                                                                                                                                                                                              | 본문 정독           | 복잡 영역을 열거하는 함수                              |
| `determineAdaptiveTileBoundaries`                                                                                                                                                                                                          | 본문 정독           | 역할을 앞서 잘못 적었다. 출력의 쓰임은 추적하지 못했다 |
| `outputComplexAreas`, `fill`                                                                                                                                                                                                               | 본문 정독           |                                                        |
| `ComplexityRegionHeuristic::visitLeaf`, `AlphaRegionHeuristic::findObjectsInAlphaRegion`, `ComplexTextsHeuristic::convertComplexTextsToOutlines`, `UnderneathObjectDetector::visitLeaf`, `FormOverlapDetector::visitLeaf`·`visitDictGroup` | 본문 정독           |                                                        |
| `BlendRowPlanar<ADDMultiply>`, `BlendRowPlanar<SUBMultiply>`                                                                                                                                                                               | 본문 정독           | 템플릿 28종 가운데 2종                                 |
| 6절에서 읽은 함수                                                                                                                                                                                                                          | 본문 정독           | 6.1~6.18. 큰 함수는 파일로 내보내 읽었다               |
| `showPage`, `rasterizeComplexityRegion`                                                                                                                                                                                                    | 본문 정독           | 6.9, 6.15. 파일로 내보내 읽었다                        |
| 5.3의 함수들                                                                                                                                                                                                                               | 6절에서 대부분 읽음 | 6절이 끝난 뒤에도 읽지 않은 것은 5.3에 적었다          |

## 5. 재검증 결과 (2026-12-25)

### 5.1 앞선 기록에서 고친 것

| 앞선 기록                                                                            | 실제                                                                                     |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| 복잡 영역을 나누는 본체는 `determineAdaptiveTileBoundaries`                          | `getNextTile`가 열거한다                                                                 |
| `determineAdaptiveTileBoundaries`는 새 가장자리에 값이 있는 셀이 있어야 늘어난다     | 그런 조건이 없다. 값이 0인 셀도 시작 셀이 되고, 빈 셀로도 누적 값이 한도 안이면 늘어난다 |
| `computeTileBoundaries`는 옵션 1이 아니면 `determineAdaptiveTileBoundaries`를 부른다 | 그런 호출이 없다                                                                         |
| 셀 값은 래스터화 단계에서 콜백이 누적하는 "복잡도 비용"이다                          | 읽은 콜백은 셀 배열에 쓰지 않는다. 값이 쌓이는 지점은 미확인                             |
| 모든 비지터가 `mark`로 셀 비용을 누적한다                                            | `FormOverlapDetector::visitDictGroup`는 겹침 백분율을 계산해 그룹에 저장한다             |
| 블렌드는 16종이고 수식을 다 확인했다                                                 | ADD 17종, SUB 11종의 템플릿이고 2종만 읽었다. SUB Multiply는 ADD와 식의 꼴이 다르다      |
| `convertComplexTextsToOutlines`가 `replaceWithType3Pattern`도 부른다                 | 본문에서 본 호출은 `replaceWithMaskedNode`뿐이다                                         |
| "모든 항목 분석 완료"                                                                | 두 초대형 함수는 서명만 보았다                                                           |

### 5.2 구현과 바이너리의 차이

**해소(2026-12-26).** `region_growing.cpp`는 더 이상 자체 성장 모델을 갖지 않는다. `DecomposeAdaptiveRegions`가 `GridHash2D`(바이너리 `AVHash2D::getNextTile` 이식본)를 호출해 타일을 얻는다. 즉 자격 기준 `cell > hash+0x18`, 커서 순서 시드 셀, "새 가장자리의 셀이 전부 복잡 셀" 성장 규칙, **셀 수 예산(`maxCells`)**, 사용 표시로 값을 0으로 지우는 규칙이 모두 §2.2.2 구현 하나로 통일되었다. 아래 표는 이력(구 모델) 기록이며, 현재 코드에는 해당 분기가 없다. `threshold` 인자는 이제 **타일당 셀 수 예산**으로 해석된다.

| 항목          | 바이너리 `getNextTile`                                                       | 내 구현                               |
| ------------- | ---------------------------------------------------------------------------- | ------------------------------------- |
| 셀 값         | 그리는 쪽이 넘긴 코드(1, 25, 100)에 2단계의 윤곽 교차 수를 더한다(6.3, 6.35) | 투명 객체의 경계 상자가 겹치는 수     |
| 자격 기준     | 값이 `hash+0x18`보다 크다. 임계값은 세션 `+0x4`에서 온다(6.5)                | 값이 0보다 크다                       |
| 시작 셀       | 순서상 처음 만나는 복잡 셀                                                   | 값이 가장 큰 미사용 셀                |
| 가장자리 조건 | 새 가장자리의 셀이 전부 복잡 셀이어야 한다                                   | 새 가장자리의 값 합이 0보다 커야 한다 |
| 예산          | 셀 수(`maxCells`)                                                            | 값의 합(`threshold`, 기본 4000)       |
| 사용 표시     | 값을 0으로 지운다. 호출자가 배열을 복원한다                                  | 별도의 사용 배열                      |
| 반복          | 어느 방향도 더 늘어나지 않을 때까지                                          | 같다                                  |

`FlattenPage`는 타일마다 그 타일과 겹치는 객체를 지우고 타일을 래스터 이미지로 넣는다. 그 전에 타일을 겹치는 객체의 경계까지 넓히고, 서로 겹치는 타일을 합친다.

### 5.3 읽지 않은 함수

재검증 시점에 읽지 않았던 함수는 다음과 같다. 이 가운데 앞의 일곱 항목은 6절에서 읽었다.

- `AVRasterizer::rasterizeComplexityRegion`, `AVAlphaFlattenPort::showPage` (6.9, 6.15)
- 블렌드 템플릿의 1채널 버전 (6.16)
- `AVHash2D`의 `stroke`와 콜백 (6.4)
- `AVHash2DComplexityRegionHeuristic`의 `computeRasterClip`, `computeComplexityRegionClippath`, `computeAdaptiveComplexityMap`, `determineAdaptiveTileBoundaries` (6.1, 6.6, 6.10)
- `AVNode::isQuasiOpaque`, `_intrinsicOpacityType` (6.8)
- `UnderneathObjectDetector::visitDictGroup` (6.6)
- `AVAtomicStackDatabase`의 `makeDatabase`, `getNextAtomicRegion` (6.14)

6절이 끝난 뒤에도 읽지 않은 함수는 다음과 같다.

- `AVAlphaFlattenPort`의 `InsertCs`, `BuildNChannelCs`, `SetNChannelCsList`, `GetNChannelAllCs`, `GetNChannelCs`, `initializeMainPort`, 그리고 `newText`의 분기 전체
- `AVFlattener`의 `flattenConstRegion` 계열과 `flattenSmoothShadedRegion` 계열
- `AVRasterizer::getFlattenedRasterColor`의 본문. 호출 흐름만 확인했다
- `AVPMManager`, `TPlnrMap`, `AVTreeInfoCollector::getRasterAtomicRegionParameters`
- `AVHash2DFormOverlapDetector`, `AVHash2DComplexTextsHeuristic`
- `AVAGMColorCompositor`의 `openAlphaGroup`, `closeAlphaGroup`, `addObject`, `BlendOneOverprint`, `BlendOneColor`
- 블렌드 템플릿의 `BlendRowPlanar` 계열, `BlendRowPreMultiply` 계열, 비분리 블렌드 모드
- 6.9절 경로 B의 5번에서 쓰는 `AVTreeVisitor` 파생 클래스들과 `AVTreeInterleavedObjectFlagsVisitor`

### 5.4 출력 비교

원본과 평탄화 결과를 같은 해상도(150dpi)로 렌더해 픽셀을 비교했다(`test/compare_render.py`). `test/run-tests.sh`의 6번 검사가 같은 비교를 하고, 채널 차이가 16을 넘는 픽셀이 5000개 미만이어야 통과한다. 기준은 다음과 같다. 영역 하나가 사라지거나 색이 바뀌면 최소 한 영역의 면적(105pt 사각형, 약 48000픽셀)만큼 차이가 난다. 래스터 가장자리의 재샘플링 차이는 그보다 훨씬 작아야 한다. 이 비교는 처음에 반투명 사각형만 든 픽스처 4개에 적용했다. 6.18절에서 글자, 그라디언트, 블렌드 모드가 든 픽스처 3개를 더 만들어 비교했다. 그중 `gradient.pdf`와 `blend.pdf`는 테스트의 비교 목록에 넣었다.

| 픽스처                                       | 최대 채널 차이 | 차이가 있는 픽셀 수 | 전체 픽셀 수 |
| -------------------------------------------- | -------------- | ------------------- | ------------ |
| transparent                                  | 5              | 0                   | 2103750      |
| overlap                                      | 0              | 0                   | 2103750      |
| mixed                                        | 123            | 627                 | 2103750      |
| separated                                    | 121            | 419                 | 2103750      |
| gradient (6.18에서 추가, 테스트 목록에 있음) | 1              | 0                   | 2103750      |
| blend (6.18에서 추가, 테스트 목록에 있음)    | 249            | 625                 | 2103750      |
| text (6.18에서 추가, 테스트 목록에는 없음)   | 125            | 4806                | 2103750      |

차이가 난 픽셀의 위치도 확인했다. mixed의 627개와 separated의 419개는 모두 투명 사각형의 모서리선에서 2픽셀 이내에 있다. 사각형 내부에는 차이가 없다. separated에서는 두 사각형 가운데 두 번째 사각형에만 차이가 났다. 원인은 6.18절에서 실험으로 확인했다. 내 구현이 타일을 자를 때와 배치할 때 서로 다른 기준을 쓰는 것이 원인이다.

타일 수는 `tiles` 명령으로 셌다. `transparent.pdf`는 임계값 4000에서 타일 1개, 임계값 100에서 76개다. `separated.pdf`는 타일 2개, `overlap.pdf`는 타일 1개다.

---

## 6. 심층 정독 (2026-12-25)

앞선 절에서 미확인으로 남긴 것을 SDK 본문을 읽어 해소하는 기록이다. 읽은 것부터 차례로 적는다. 오프셋은 모두 16진수로 적는다. 2.2.1에서 `hash+100`이라고 적은 값은 10진수 100, 즉 `hash+0x64`였다.

### 6.0 기준치

| 그룹                                         | 함수 수 | 바이트    |
| -------------------------------------------- | ------- | --------- |
| `AVHash2D`                                   | 38      | 약 15,800 |
| 비지터 5종                                   | 55      | 약 11,000 |
| `AVAlphaFlattenPort` (`showPage` 6,446 포함) | 29      | 17,616    |
| `AVRasterizer`                               | 19      | 35,450    |
| `AVAGMColorCompositor`                       | 39      | 14,107    |
| `AVAtomicStackDatabase`                      | 13      | 9,256     |
| `AVTreeInterleavedFlattener`                 | 12      | 5,573     |
| `AVGStatePort`                               | 19      | 8,463     |
| 블렌드 템플릿 (`BlendRow`, `BlendRowPlanar`) | 277     | 316,321   |

함수 이름으로 찾았기 때문에 그 타입을 인자로 받는 함수까지 포함된다. 블렌드 계열은 같은 식의 여러 인스턴스를 모두 합친 수이고, 계열과 모드 조합 28종마다 대표 하나씩만 읽는다.

### 6.1 격자의 실체 (본문 정독)

읽은 함수: `createNewGrid`, `init`, 생성자, `setDrawingEmphasis`.

- **격자는 이미지다.** `createNewGrid(n0, n1)`은 색 공간을 하나 만들고(`agm::ColorSpace::Create`, 인자는 1, 1, 1이다), `n0` × `n1` 크기에 픽셀당 32비트인 `agm::Image`를 만든다. `hash+0x20`은 이 이미지의 픽셀 버퍼를 가리킨다. 모든 픽셀을 `FF 00 00 00`으로 초기화한다.
- **두 축(확정).** `n0`은 `hash+0x60`에, `n1`은 `hash+0x64`에 저장한다. 배열은 `n0` 픽셀 단위의 행 간격을 둔다. `isAboveThreshold(x, y)`에서 `x`가 `n0` 범위의 행 안쪽 위치이고 `y`가 `n1` 범위의 행 번호다. `init`은 `hash+0x68`에 페이지 너비를 `n0`으로 나눈 값을, `hash+0x74`에 페이지 높이를 `n1`으로 나눈 값을 둔다. 이 둘이 셀의 가로 크기와 세로 크기다.
- **16비트 값의 위치.** 각 픽셀의 1번째와 2번째 바이트를 16비트로 읽는다. `isAboveThreshold`, `getNextTile`, `determineAdaptiveTileBoundaries`가 같은 위치를 읽는다. 초기값은 0이다.
- **임계값 `hash+0x18`.** 생성자가 0으로 둔다. `AVHash2D`의 함수 가운데 이 값을 바꾸는 함수는 없다. 다른 클래스가 직접 쓰는지는 아직 확인하지 못했다.
- **`init`의 셀 크기와 한도.** `init(rect, a, session, f)`에서 `f`가 0이 아니면 분석 영역을 각 변에서 1만큼 늘린다. 셀 크기는 `f / a`이고 `f`가 0이면 72.0을 `f` 대신 쓴다. `a`의 의미는 확인하지 못했다. 픽셀 버퍼의 바이트 수가 한도(`session+0x50`)를 넘으면 셀을 넓혀 다시 계산한다. 마지막에 `setDrawingEmphasis(1)`을 부른다.
- **`setDrawingEmphasis(n)`.** `n`이 1이면 `init`이 만들어 둔 paint를 쓴다. 아니면 `n`의 낮은 바이트와 높은 바이트를 정수로 읽어 255로 나눈 상수 색 paint를 새로 만든다. 그 paint를 래스터 포트에 넘긴다(포트 함수 표의 49번으로 보이며, 대응은 아직 확인하지 못했다).
- **`setDrawingEmphasis`의 호출자(7곳).** `init`, `findObjectsInAlphaRegion`, `convertComplexTextsToOutlines`, `AVRasterizer::rasterizeAtomicRegion`, `ComplexityRegionHeuristic`의 `computeAdaptiveComplexityMap`과 `determineComplexityRegion`과 `determineSelectionAsTheComplexityRegion`.

**아직 모르는 것.** 픽셀의 16비트 값이 0이 아니게 되는 지점. `fill`과 `stroke`는 포트의 함수 표를 통해 그래픽 파이프라인을 부르고, 파이프라인이 콜백을 행 단위로 부른다. 콜백이 받는 출력 버퍼와 이미지 픽셀의 관계, 그리고 그린 뒤 픽셀이 어떻게 바뀌는지는 아직 읽지 않았다.

### 6.2 규격 문서

`docs/pdf-spec/ISO 32000-1-2008.pdf`(756쪽)가 있다. 블렌드 모드 정의는 텍스트로 추출했을 때 21494번 줄 부근에 있다. 대조 결과는 블렌드 템플릿을 읽을 때 함께 적는다.

**Multiply 대조(완료).** 11.3.4는 블렌드 함수를 0.0에서 1.0 범위의 가산 색 공간으로 정의하고, 감산 색 공간(DeviceCMYK, Separation, DeviceN)에서는 색 값을 1.0에서 뺀 값을 함수에 넣고 결과를 다시 1.0에서 빼서 쓰라고 정한다. Multiply는 `B(cb, cs) = cb × cs`이다. 이를 감산 색 공간에 적용하면 `1 − (1 − dst)(1 − src)`이고, 0에서 255 범위로는 `dst + src − dst × src / 255`이다. 바이너리의 SUB Multiply와 같은 식이다. ADD Multiply `src × dst`도 규격과 같다.

### 6.3 셀 값과 임계값의 정체 (본문 정독)

읽은 함수: 콜백 4종(`alphaRegDraw`, `intersect`, `intersectionCount`, `complRegSmoothShadeDraw`), `rasterizeAtomicRegion`, `getRegionPath`, `extractPath`, `ComplexityRegionHeuristic`의 생성자·`determineComplexityRegion`·`computeAdaptiveComplexityMap`·`determineSelectionAsTheComplexityRegion`·`computeRasterClip`·`visitPathClipGroup`.

**셀 값은 격자에 그린 색의 코드다.**

- `setDrawingEmphasis(n)`의 호출자 7곳은 모두 `n = 1`을 넘긴다.
- 콜백이 셀에 쓰는 값은 다음과 같다.
  - `alphaRegDrawBlendModeCB`: 1을 쓴다.
  - `intersectBlendModeCB`, `intersectionCountBlendModeCB`: 그리는 색의 세 바이트를 그대로 쓴다. 현재 그리는 색의 코드는 1이다.
  - `complRegSmoothShadeDrawBlendModeCB`: 그리는 색의 코드가 100이나 25이면 100을, 1이면 25를, 그 밖에는 0을 쓴다.
- 교차 판정은 그리는 색의 코드가 `n`보다 큰지를 본다(`resetIntersectionFlags(n)`).
- **쓰기 경로(확정).** `RasterMarkerBlendProcs::BlendColor`(0x594f40)가 셀 콜백을 부른 뒤 `BlendRowColorAlpha`(0x56e4d0)의 복사 분기(성분 수 3 < 4, 버퍼 비중첩)가 콜백 출력 3바이트를 이미지 픽셀 `pixel+1..3`에 그대로 쓴다. `GetScanLine`(0x5885d0)은 채널맵(`marker+0x48`)이 없으면 이미지 버퍼를 직접 가리킨다(ARGB: 알파 `pixel+0`, 색 `pixel+1`, 보폭 4). 그래서 셀의 16비트 값(픽셀 1·2번째 바이트, 리틀엔디언)은 콜백이 쓴 코드 바이트다.
- **값은 쌓인다 — 2단계의 윤곽 교차 수.** 위 코드는 0·1단계(`alphaRegDraw`, `complRegSmoothShadeDraw`)까지다. 2단계(모드 2, `computeAdaptiveComplexityMap`의 마지막 단계)는 `AVPathSegmentMarker::scanLine`(0x252ea0)으로 첫 격자의 셀 값을 1씩 더한다(6.35). 최종 셀 값 = 코드(1·25·100) + 윤곽 스캔라인 교차 수이며 100을 넘어 수백까지 커진다.

**임계값의 출처.** 휴리스틱은 `AVHash2D`를 두 개 가진다. 첫 격자는 `+0x28`에, 두 번째 격자는 `+0xe0`에 있다. 둘 다 `AVHash2D(rect, session+0x40의 값, session, 0.0)`으로 만든다. `AVHash2D` 안의 `+0x18`이 임계값이므로 `this+0x40`이 첫 격자의 임계값이다. `this+0xbc`는 두 번째 격자의 임계값이 아니라 클립 경로 방식 플래그다(6.35).

| 휴리스틱 함수                             | 첫 격자의 임계값(`+0x40`)                                            | `+0x40`/`+0xbc`의 출처             | 수행\_mode                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `determineComplexityRegion(rect)`         | 마지막에 `this+0xb8`을 넣는다. `this+0xb8`은 `session+4`의 값이다    | `session+0x44`의 한 바이트         | 0, 그 다음 1(세션의 `+1` 바이트에 `0x10` 비트가 없을 때만), 2, 그 다음 트리 선택을 바꿔 3 |
| `computeAdaptiveComplexityMap`            | 마지막에 `this+0xb8`을 넣는다. `this+0xb8`은 `session+0x68`의 값이다 | 바꾸지 않는다(생성자가 0으로 둔다) | 0. `this+0xb8`이 0이면 멈춘다. 1, 2                                                       |
| `determineSelectionAsTheComplexityRegion` | `this+0xb8`                                                          | 0                                  | 0                                                                                         |

`this+0x20`이 수행 모드다. 모드마다 `ComplexityRegionHeuristic::visitLeaf`가 다른 일을 한다. 모드 0은 `alphaRegDraw`, 모드 1은 `complRegSmoothShadeDraw`, 모드 3은 `intersect`를 쓴다. 모드 2는 클립을 계산(`computeRasterClip`)한 뒤 `AVPathSegmentMarker`로 리프 경로의 윤곽을 그려 첫 격자의 셀 값을 1씩 더한다(6.35).

**두 번째 격자는 클립 마스크다.** `visitPathClipGroup`는 첫 격자에 클립 경로를 열고 자식을 방문한 뒤 닫는다. `computeRasterClip`은 첫 격자에 쌓인 클립 경로를 두 번째 격자의 포트에 복사하고, 그 영역을 `(1, 1, 1)`인 상수 색으로 채운다.

**`AVRasterizer::rasterizeAtomicRegion`(5,525B).** 원자 영역 하나를 그리기 스트림에 내보내는 함수다.

1. 비용을 추정한다. `영역의 픽셀 폭 × 픽셀 높이 × (해상도 값 / 72)`에 5를 곱해 반올림한 값을 한도와 비교한다. 한도는 `max(2,000,000, session+0x50)`이다.
2. 한도 안이고 세션 플래그(`session`의 처음 2바이트와 `0xC08`를 AND한 값)가 0이면 타일로 나눈다.
   - 영역 경계에 격자 하나를 새로 만들고(`AVHash2D(bounds, 1.0, session, f)`), `setDrawingEmphasis(1)`, `fill(path, alphaRegDrawBlendModeCB)`로 영역 전체를 1로 표시한다. `f`는 영역 깊이가 0이 아니면 해상도 값이고 0이면 0이다.
   - 격자 한 셀의 크기로 셀당 비용을 계산한다. 영역 깊이가 0이면 `셀 가로 × 셀 세로 × (해상도 / 72)²`이고, 아니면 `셀 가로 × 셀 세로`이다. 여기에 5를 곱해 반올림한다.
   - 타일 예산은 `한도 / 셀당 비용`이다.
   - `getNextTile(cursor, rect, count, 예산)`으로 타일을 하나씩 꺼낸다. 타일마다 타일 rect를 정수 격자에 맞추거나(영역 깊이가 0이 아닐 때) 영역 전체 경로를 쓴다. 색 공간 목록의 크기가 1보다 크면 타일 경로를 쓴다.
   - `getFlattenedRasterColor`로 그 영역의 평탄화된 색을 구하고 색 서버를 만든 다음, `AVDrawStreamObject`로 그리기 스트림 최적화기에 넣는다.
3. 한도를 넘으면 타일로 나누지 않는다. `getFlattenedRasterColor`로 영역 전체의 색 하나를 구해 그리기 객체 하나로 넣는다. 한도를 넙고 영역의 두 변이 해상도 값으로 나눈 값이 200보다 크면 `600 × 600`을 설정한 뒤 같은 길을 밟는다.

즉 원자 영역은 "경로와 평탄화된 색"의 그리기 객체로 나간다. 그 색이 상수 색인지 이미지인지는 `getFlattenedRasterColor`를 읽어야 안다.

**`getRegionPath`, `extractPath`.** 임계값보다 큰 셀과 그렇지 않은 셀의 경계선을 따라 영역의 윤곽 경로를 만든다.

**이 결과로 바뀐 것.** 내 구현은 셀 비용으로 "투명 객체의 경계 상자가 겹치는 수"를 쓴다. 바이너리는 그린 영역의 종류마다 코드(1, 25, 100)를 셀에 쓰고(0·1단계), 2단계에서 리프 경로의 윤곽이 스캔라인을 지날 때마다 그 셀 값을 1씩 더해(6.35) 세션에서 온 임계값과 비교한다.

**아직 모르는 것.** 모드 1의 두 번째 격자 사용. `this+0xbc`(세션 `+0x44`의 바이트)는 두 번째 격자의 임계값이 아니라 `computeComplexityRegionClippath`가 클립 경로를 만드는 방식을 고르는 플래그다(0이면 `getRegionPath()`, 아니면 `select(tree,4,0)` 합집합). 두 번째 격자의 임계값 필드(`+0xf8`)를 쓰는 코드는 찾지 못했다.

### 6.4 `AlphaRegionHeuristic::visitLeaf`, `AVHash2D::stroke` (본문 정독)

**`AlphaRegionHeuristic::visitLeaf`(671B).** 리프의 플래그(`leaf+0x10`)에 따라 갈라진다. 플래그 각 비트의 이름은 확인하지 못했다.

- 플래그에 1이 없는 리프: `resetIntersectionFlags(0)`을 하고 `intersectBlendModeCB`로 그린 다음 `checkLastIntersection`으로 판정한다. A가 참이면 리프 플래그에 2를 더한다. 2가 없으면 더 처리하지 않는다.
- 플래그에 1이 있는 리프: 색 서버가 있으면 종류를 물어보고(`vt+0x20`, `vt+0x10`), 조건을 만족하면 `alphaRegDrawBlendModeCB`로 그린다. 리프 플래그에 2를 더한다.
- 플래그에 2가 있는 리프: 스트로크 리프는 `AVTreeExpandVisitor::expandStroke`로 바꾼다. 색 서버와 알파 서버로 `expandPattern`을 두 번 부른다. 색 서버에 클립 경로가 있으면 `openPathClip`, 색 서버 그룹 방문, `closeClip` 순으로 처리한다.

즉 플래그에 1이 있는 리프가 덮는 셀에 코드 1이 쓰인다.

**`AVHash2D::stroke`(484B).** `fill`과 같은 구조다. 곡선을 평탄화하고(허용오차 `0.0001 / det(행렬)`) 콜백을 `hash+0x48+0x188`에 넣는다. 변환 행렬을 저장한 뒤 스트로크 인자로 그린다(`AVStrokeLeafNode::draw`). 행렬을 되돌리고 콜백을 0으로 지운다. `fill`과 `stroke`는 그리기 전에 포트 함수 표의 36번(오프셋 `0x120`)을 `(port, 4)`로 부르는데, 이것이 무엇을 설정하는지는 확인하지 못했다.

### 6.5 세션 객체와 격자의 보조 함수 (본문 정독)

읽은 함수: `AVFlattenSession`의 생성자·`SetFlatteningLevel`·`SetUseComplexRegions`·`setRasterDPIs`, `AVHash2D`의 `openPathClip`·`tryExtendVertical`.

**`AVFlattenSession(uint flags, bool b)`가 넣는 기본값.**

| 오프셋                    | 기본값                                             | 알려진 쓰임                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `+0x0`                    | `flags`                                            | `SetFlatteningLevel`이 비트 `0x40`와 `0x20`을 더한다                                                                                                                            |
| `+0x4`                    | `0xFFFFFFFF`                                       | 첫 격자의 임계값(`determineComplexityRegion`)                                                                                                                                   |
| `+0x8`                    | 0                                                  | `SetFlatteningLevel`이 평탄화 수준을 넣는다                                                                                                                                     |
| `+0x20`, `+0x24`, `+0x28` | 800.0, 150.0, 300.0                                | `setRasterDPIs`가 `+0x24`에 두 인자 중 작은 값을, `+0x28`에 둘째 인자를 넣는다                                                                                                  |
| `+0x40`                   | 2.0                                                | 격자를 만들 때 셀 크기 계산에 쓰는 값                                                                                                                                           |
| `+0x44`                   | 0                                                  | `this+0xbc`로 복사되는 클립 경로 방식 플래그(6.35)                                                                                                                              |
| `+0x48`, `+0x4c`          | 0.0, 3000                                          | `+0x48`은 알파 영역 격자의 셀 크기 계산에 쓰는 float이다(6.6절). `+0x4c`는 리프의 원자 영역 경로들을 하나로 합칠지 정하는 복잡도 한도다(6.14절). 평탄화 수준 4에서 10000이 된다 |
| `+0x50`, `+0x54`          | 4,194,304, 524,288                                 | `+0x50`은 `init`과 `rasterizeAtomicRegion`이 한도로 읽는 값이고 `decreaseMaxImageSize`가 절반으로 줄인다. `+0x54`는 그 하한이다                                                 |
| `+0x58`~`+0x64`           | +2,147,483,520 두 번, −2,147,483,520 두 번 (float) | 빈 영역의 경계 값으로 쓰인다. 앞의 두 값은 `INT_MAX` 바로 아래의 float이다                                                                                                      |
| `+0x68`                   | 4000                                               | `computeAdaptiveComplexityMap`의 격자 임계값. `determineAdaptiveTileBoundaries`의 기본 임계값과 같다                                                                            |
| `+0x70`                   | `AVFlattenerEvents`                                | 이벤트 콜백                                                                                                                                                                     |
| `+0xb2`                   | `b`                                                |                                                                                                                                                                                 |

**`SetFlatteningLevel(level)`.** 먼저 `flags`에서 `0x60` 비트를 지운다.

| 수준 | `+0x4`       | `+0x44` | `+0x4c` | `flags`에 더하는 비트 |
| ---- | ------------ | ------- | ------- | --------------------- |
| 1    | 0            | 0       | 안 바꿈 | `0x40`                |
| 2    | 125          | 0       | 안 바꿈 | 없음                  |
| 3    | 250          | 0       | 안 바꿈 | 없음                  |
| 4    | 500          | 1       | 10000   | `0x20`                |
| 5    | `0xFFFFFFFF` | 안 바꿈 | 안 바꿈 | `0x20`                |

**`SetUseComplexRegions(use, n, flag)`.** `+0x4`에 `use`이면 `n`을, 아니면 `0xFFFFFFFF`을 넣는다. `+0x44`에 `flag`를 넣는다.

**`setRasterDPIs(a, b)`.** `a`와 `b`가 0보다 크면 `+0x24`에 둘 중 작은 값을, `+0x28`에 `b`를 넣는다. 아니면 "Invalid parameters to the flattening port constructor" 오류를 던진다.

**`AVHash2D::openPathClip(path)`(330B).** 곡선을 평탄화하고(허용오차 `0.0001 / det(행렬)`), 포트 함수 표의 37번을 부른 다음, 경로 유형에 따라 포트의 28번 또는 27번을 부르고 오류를 검사한다. 콜백은 쓰지 않는다.

**`AVHash2D::tryExtendVertical(rect, budget)`(171B).** `rect`의 한 칸 위 행을 검사한다. 그 행의 셀이 전부 임계값보다 크면 그 행의 셀 값을 0으로 지우고 `rect`를 한 칸 위로 늘인다. 예산이 행의 길이보다 작으면 늘리지 않는다. 늘리면 1, 아니면 0을 돌려준다.

**`AVFlattenSession::decreaseMaxImageSize()`(92B).** `+0x50`을 절반으로 줄인다. 줄인 값이 `+0x54`보다 작으면 `CBIBError(1)`을 던진다. 즉 `+0x50`은 줄어드는 한도이고 `+0x54`는 더 줄일 수 없는 하한이다.

**`AVFlattenSession::SetGlobalRasterizationParameters(ushort a, ushort b)`(30B).** `+0x4`에 `a`가 `0xffff`이면 `0xFFFFFFFF`를, 아니면 `a`를 넣는다. `+0x44`에 `b != 0`을 넣는다. `+0x8`을 0으로 만든다. `SetUseComplexRegions(use, n, flag)`와 같은 필드를 바꾼다.

**`AVFlatSettings(AVFlattenSession const&)`(85B).** 안에 든 세션을 새로 만들고 주어진 세션을 복사한다. 설정 객체는 세션을 그대로 품고 있다.

**`AVHash2D::openTextClip(text, matrix)`(172B).** 포트 함수 표의 37번을 부른다. 포트에서 행렬을 가져와 복사하고, 41번으로 그 행렬을 다시 적용한다. 59번에 글자를 넘겨 글자 클립을 만들고 오류를 검사한다. 마지막에 18번으로 앞서 복사한 행렬을 되돌린다. 콜백은 쓰지 않는다.

**`getEncodedColor(code)`의 호출자.** Ghidra가 기록한 직접 호출이 없다. 이것은 호출이 없다는 뜻은 아니다. 간접 호출과 인라인된 자리는 보이지 않는다. 앞서 읽은 콜백들은 코드를 인자로 받으므로, 셀에 쓰이는 값은 그리는 쪽이 넘긴 코드다. 1, 25, 100 외의 코드를 넣는 경로는 찾지 못했다. (2단계의 윤곽 교차 누적은 코드가 아니라 더하기다 — 6.35.)

**아직 모르는 것.** `session+0x48`에 0이 아닌 값을 넣는 곳과 `+0x4c`의 쓰임. (`+0x4`의 임계값(0, 125, 250, 500)과 셀 값(코드 + 2단계 누적, 6.35)의 스케일 대응은 확인했다.)

**`AVHash2D::tryExtendHorizontal(rect, budget)`(186B).** `rect`는 정수 네 개(`x0`, `y0`, `x1`, `y1`)다. `x1` 열의 `y0`부터 `y1 − 1`까지 셀이 전부 임계값보다 커야 한다. 그러면 그 열의 셀 값을 0으로 지우고 `x1`을 1 더한다. `budget`은 남은 셀 수이고 `y1 − y0`만큼 줄어든다. 예산이 모자라거나 조건이 어긋나면 0을 돌려준다. `tryExtendVertical`은 같은 일을 세로 방향으로 한다. `y1` 행을 검사하고 `y1`을 1 더한다.

**`AVHash2D::tryUseTopEdge(x, y)`(196B), `tryUseLeftEdge(x, y)`(172B).** 두 함수는 셀 사이의 경계선을 바이트 배열에 표시하고 1을 돌려준다. 이미 표시된 자리는 다시 검사하지 않는다. `W`는 `+0x60`, `H`는 `+0x64`의 값이다.

| 함수             | 배열과 자리                                        | 검사하는 셀                | 표시하는 조건                          |
| ---------------- | -------------------------------------------------- | -------------------------- | -------------------------------------- |
| `tryUseTopEdge`  | `this+8`, 자리 `x + W × y`, `y`는 `0`~`H`          | 셀 `(x, y)`와 `(x, y − 1)` | 두 셀이 임계값 기준으로 다른 쪽에 있다 |
| `tryUseLeftEdge` | `this+0x10`, 자리 `x + (W + 1) × y`, `x`는 `0`~`W` | 셀 `(x, y)`와 `(x − 1, y)` | 두 셀이 임계값 기준으로 다른 쪽에 있다 |

격자 바깥쪽은 셀 값이 없는 것으로 본다. 즉 `y == 0`이나 `x == 0`에서는 안쪽 셀 하나가 임계값보다 커야 표시하고, `y == H`나 `x == W`에서도 같다. 이 표시는 임계값을 넘는 셀 무리의 윤곽선에 해당한다.

**이 함수들을 부르는 곳.** `tryUseTopEdge`, `tryExtendVertical`, `tryExtendHorizontal`에 대해 Ghidra가 기록한 직접 호출이 없다. `tryUseLeftEdge`는 따로 조회하지 않았다. 함수 포인터 호출이나 라이브러리 밖에서의 호출은 이 방법으로 보이지 않는다.

**`AVHash2D::~AVHash2D()`(227B).** `this+8`과 `this+0x10`의 배열을 해제한다. `this+0x58`과 `this+0x50`이 가리키는 객체의 참조 수를 1씩 줄이고, 0이 되면 해제한다.

**채우기가 포트에 도달하는 경로.** `_AGMPortFillPathProc_FillPath(port, path)`(442B)는 포트에서 구현 객체를 찾아 오류가 없으면 그 객체의 함수 표 57번에 경로의 구현을 넘긴다. `GPS::_AGMGraphicsPipelinerPort2_AGMGraphicsPipelinerPortFillPathProc_FillPath`(552B)는 포트에서 파이프라이너를 찾아 오류가 없으면 경로를 `CAGMPathBase`로 싸서 함수 표 38번으로 넘긴다. 이 두 함수는 셀 값을 쓰지 않는다. 셀에 값을 쓰는 콜백은 함수 포인터로 불리고, 그 호출 지점은 정적 분석에서 찾지 못했다.

### 6.6 복잡 영역·알파 영역 휴리스틱의 남은 방문 함수 (본문 정독)

읽은 함수: `AVHash2DComplexityRegionHeuristic`의 `visitAlphaGroup`·`writeSmoothShade`·`visitPathClipGroup`·`visitTextClipGroup`·`computeComplexityRegionClippath`·`visitStrokeLeaf`, `AVHash2DAlphaRegionHeuristic`의 `visitAlphaGroup`·`visitTextClipGroup`, `AVHash2DUnderneathObjectDetector`의 `visitDictGroup`.

**콜백 이름.** `AVHash2D::fill`과 `AVHash2D::mark`의 셋째 인자는 콜백 함수다. 이번에 읽은 함수들은 두 가지를 넘긴다. `AVHash2D::intersectBlendModeCB`는 겹침 검사에 쓴다. `AVHash2D::complRegSmoothShadeDrawBlendModeCB`는 그라디언트 표시에 쓴다.

**`AVHash2DComplexityRegionHeuristic::visitAlphaGroup(node)`(279B).** 모드(`this+0x20`)가 1일 때만 동작한다. 노드의 경계 사각형으로 `AVPath`를 만든다. 노드의 `+0x60`이 가리키는 서버의 참조 수를 늘리고, 서버의 함수 표 2번이 돌려준 객체의 함수 표 0번에서 유형 값을 얻는다. 유형이 1이나 2이면 그 경로를 `complRegSmoothShadeDrawBlendModeCB`로 채운다. 유형 2는 두 번 채운다. 그 뒤 기본 클래스의 `visitAlphaGroup`을 부른다.

**`writeSmoothShade(path, type)`(77B).** 유형 1은 한 번, 유형 2는 두 번 `complRegSmoothShadeDrawBlendModeCB`로 채운다. 다른 유형은 아무것도 하지 않는다.

**`AVHash2DComplexityRegionHeuristic::visitPathClipGroup(node)`(134B).** 노드의 `+0x58`에 경로가 없으면 `AGMInternalException`을 던진다. 격자에 그 경로로 클립을 열고, 자신의 함수 표 4번을 부르고, 클립을 닫는다. `this+0xd8`의 바이트를 함수 표 호출 앞과 뒤에 0으로 만든다.

**`AVHash2DComplexityRegionHeuristic::visitTextClipGroup(node)`(76B).** `AVTextClipGroupNode::boundsPath()`가 주는 경로로 클립을 열고, 자신의 함수 표 4번을 부르고, 클립을 닫는다. 글자의 실제 윤곽이 아니라 경계로 클립한다. `this+0xd8`을 호출 앞과 뒤에 0으로 만든다.

**`computeComplexityRegionClippath(progress)`(365B).** 복잡 영역의 클립 경로를 `this+0xd0`에 넣는다. `this+0xbc`(클립 경로 방식 플래그)가 0이면 격자에서 영역 경로를 얻는다(`AVHash2D::getRegionPath`, 인자는 디컴파일 결과에 보이지 않는다). 아니면 `AVArtTree::select(tree, 4, 0)`로 트리에서 노드를 고르고, `AVPathUnionVisitor`로 고른 노드들의 경계를 합집합 경로로 만든다. `AVPathUnionVisitor`의 인자는 트리, `this+0xc0`의 사각형, 세션, 진행률이다.

**`AVHash2DComplexityRegionHeuristic::visitStrokeLeaf(node)`(9B).** 노드의 함수 표 2번을 부르고 끝난다. 인자 없이 바로 넘어가는 호출이다.

**`AVHash2DAlphaRegionHeuristic::visitTextClipGroup(node)`(379B).** 순서는 다음과 같다.

1. 경계 경로로 클립을 열고 자신의 함수 표 4번을 부른 뒤 클립을 닫는다.
2. `resetIntersectionFlags(hash, 0)`을 부른다.
3. 경계 경로를 `intersectBlendModeCB`로 채운다.
4. 노드의 경계 사각형으로 `checkLastIntersection(hash, &f1, &f2, rect)`을 부른다.
5. `f1`이 참이고, `AVTreeExpandVisitor::expandText(this+0xb0, node, &leaf)`가 글자를 리프 노드로 풀어내면, 리프의 `+0x48` 서버의 함수 표 4번 결과가 0이 아닌지 검사한다. 그 결과가 0이 아니면 서버의 함수 표 1번에 자신을 넘겨 글자 윤곽을 이 방문자로 그린다.

**`AVHash2DAlphaRegionHeuristic::visitAlphaGroup(node)`(115B).** 자신의 함수 표 4번을 부른다. 노드의 `+0x60`이 가리키는 서버의 참조 수를 늘리고 `AVTreeExpandVisitor::expandPattern(this+0xb0, node, node+0x60, true)`로 패턴을 풀어낸다.

**`AVHash2DUnderneathObjectDetector::visitDictGroup(node)`(653B).** 노드의 함수 표 19번이 참이고, 함수 표 20번이 돌려주는 값의 비트 0이 켜져 있을 때만 다음을 한다. 노드의 경계 사각형으로 경로를 만들고, 그 경로로 임시 `AVLeafNode`를 만든다. `resetIntersectionFlags(hash, 0)`, `mark(hash, leaf, intersectBlendModeCB)`, `checkLastIntersection(hash, &f1, &f2, rect)` 순서로 겹침을 검사한다. `f1`이 1이면 노드의 함수 표 21번에 2를 넘긴다. 임시 리프의 함수 표 16번으로 그 리프를 버린다. 마지막에 기본 클래스의 `visitDictGroup`을 부른다.

**이어서 읽은 함수.** `AVHash2DUnderneathObjectDetector`의 생성자와 `visitLeaf`, `AVHash2DAlphaRegionHeuristic`의 생성자와 `visitGroup`·`visitPathClipGroup`.

- **`AVHash2DUnderneathObjectDetector(tree, rect, session)`(50B).** `+0x10`과 `+0x11`의 두 바이트를 1로 넣는다. 격자(`+0x20`)는 `AVHash2D(rect, 36.0, session, 0.0)`로 만든다.
- **`AVHash2DAlphaRegionHeuristic(tree, expandVisitor, session)`(58B).** `+0x10`과 `+0x11`을 0으로 넣는다. 격자는 인자 없는 기본 생성자로 만든다. `+0xb0`에 `AVTreeExpandVisitor`를 둔다.
- **`AVHash2DAlphaRegionHeuristic::visitGroup(node)`(101B).** `this+0x10`이 0이면 `node+0x38`의 자식 목록에서, 1이면 `node+0x48`에서 시작한다. 자식의 함수 표 1번에 자신을 넘겨 순서대로 그린다. 다음 자식은 `this+0x10`이 0이면 자식 노드의 `[4]` 포인터, 1이면 `[6]` 포인터로 찾는다. `this+0x10`이 0일 때는 자식 목록의 마지막 노드부터 거슬러 간다. 즉 `+0x10`은 객체를 그리는 순서를 정한다.
- **`AVHash2DAlphaRegionHeuristic::visitPathClipGroup(node)`(119B).** `AVHash2DComplexityRegionHeuristic`의 같은 이름 함수와 같은 일을 한다. `this+0xd8`을 0으로 만드는 부분만 없다.
- **`AVHash2DUnderneathObjectDetector::visitLeaf(node)`(418B).** 순서는 다음과 같다.
  1. 리프의 `+0x48` 서버의 함수 표 4번을 부른다. 결과가 0이면 `mark(hash, node, alphaRegDrawBlendModeCB)`로 그 리프의 셀을 표시한다.
  2. 같은 호출을 다시 한다. 결과가 0이면 `+0x50` 서버에 같은 호출을 한다. 두 번째 호출의 결과가 0이 아니면 3번을 한다. 첫 번째 재호출의 결과가 0이 아니어도 3번을 한다.
  3. 리프의 `+0x40`에 경로가 없으면 `AGMInternalException`을 던진다. 있으면 그 경로로 클립을 열고, 기본 클래스의 `visitLeaf(this, node)`를 부르고, 클립을 닫는다.

**셀 크기 계산.** 6.1절의 규칙은 `f`가 0이면 72.0을 쓰고 셀 크기는 `f / a`이다.

| 격자를 만드는 곳                            | `a`                        | 셀 한 칸          |
| ------------------------------------------- | -------------------------- | ----------------- |
| `AVHash2DUnderneathObjectDetector`의 생성자 | 36.0                       | 72.0 / 36.0 = 2.0 |
| `AVHash2DComplexityRegionHeuristic`         | `session+0x40`(기본값 2.0) | 72.0 / 2.0 = 36.0 |

복잡 영역용 격자는 셀이 크고, 아래 깔린 객체를 찾는 격자는 셀이 작다.

**`AVHash2DAlphaRegionHeuristic::findObjectsInAlphaRegion()`(353B) 다시 읽음.** `this+0xb0`의 확장 방문자의 `+0x20` 바이트가 0이 될 때까지 다음을 반복한다.

1. 확장 방문자의 `+0x20` 바이트를 0으로 만든다.
2. `AVArtTree::select(tree, 1, 0)`로 트리에서 1종 노드를 고른다.
3. 스택에 만든 기본 `AVTreeVisitor`로 트리를 훑어 고른 노드들의 경계 합집합을 얻는다. 이 방문자의 `+0x10`과 `+0x11` 바이트는 1이다.
4. 경계가 비어 있으면 반복을 끝내고 0을 돌려준다.
5. 경계의 가로 길이와 세로 길이를 곱한 값이 0이면 두 길이에 각각 1을 더한다.
6. `AVHash2D::init(hash, a, rect, 0.0)`으로 격자를 초기화한다. `a`는 `session+0x48`의 float 값이다.
7. `setDrawingEmphasis(hash, 1)`을 부른다.
8. 자신의 함수 표 10번을 부른다(인자는 디컴파일 결과에 보이지 않는다).

즉 `session+0x48`은 알파 영역 격자의 셀 크기 계산에 들어가는 float이다. 기본값은 0.0이다.

**`AVHash2D::init(rect, a, session, f)`(1137B) 다시 읽음.** 6.1절의 셀 크기 규칙을 다음과 같이 확정한다.

- **분석 영역.** `f`가 0이 아니면 `x1`과 `y1`에 1을 더하고 `x0`과 `y0`에서 1을 뺀다. `f`가 0이면 영역을 그대로 쓴다.
- **셀 크기.** `s / a`이다. `s`는 `f`이고 `f`가 0이면 72.0이다. 가로와 세로가 같은 셀 크기를 쓴다.
- **칸 수.** 가로는 `올림(가로 길이 / 셀 크기)`, 세로는 `올림(세로 길이 / 셀 크기)`이다.
- **한도.** 칸 수의 곱에 4를 곱한 값이 `session+0x50`보다 크면 셀 크기를 `sqrt(가로 길이 × 세로 길이 × 4 / (session+0x50))`으로 바꾸고 칸 수를 한 번 다시 계산한다.
- **`a`가 0일 때.** 셀 크기가 무한대가 되어 칸 수는 0이 된다. 알파 영역 격자의 `a`는 `session+0x48`이므로, 이 값이 0이면 그 격자에는 칸이 없다.
- **좌표 변환.** 셀 좌표로 바꾸는 행렬을 만들어 포트 함수 표의 18번으로 넘긴다. 행렬의 가로 비율은 가로 칸 수 / 가로 길이, 세로 비율은 세로 칸 수 / 세로 길이이다. 역행렬은 `hash+0x68`~`+0x7c`에 저장한다. 행렬의 행렬식이 1보다 작고 성분이 이상하면 단위 행렬을 쓴다.
- 그 뒤 `ConstantPaintServer::Create`로 페인트 서버를 새로 만들어 `hash+0x58`에 넣고 `setDrawingEmphasis(1)`을 부른다.

**아직 모르는 것.** 두 휴리스틱과 딕셔너리 그룹 노드의 함수 표 4번·19번·20번·21번이 정확히 무엇인지(가상 함수라 이름이 보이지 않는다). `this+0xd8`과 `this+0xd0`이 다른 함수에서 어떻게 쓰이는지. 서버 유형 1과 2가 어떤 그라디언트인지. `AVHash2DUnderneathObjectDetector::visitLeaf`에서 부르는 서버 함수 표 4번의 뜻.

`AVServer`의 기본 가상 함수 표를 읽었다. 함수는 열 개이고 이름을 알 수 있는 것은 3번 `shape() const`, 4번 `artTree() const`, 5번 `artTree()`, 6번 `expandBounds(rect&)`, 9번 `hasFullShape() const`이다. 2번, 7번, 8번은 기본 클래스에서 순수 가상 함수다. 투명도 판정 코드는 함수 표의 11번도 부르는데, 이는 기본 클래스에 없는 번호다. 리프의 `+0x48`, `+0x50`, `+0x60`이 가리키는 객체의 클래스는 확정하지 못했다.

### 6.7 설정 객체와 세션 필드의 대응 (본문 정독)

읽은 함수: `AVFlatSettings(uint, float, float, float, float, float, uint)`, `AVFlatSettings::GetInstance`, `SetAdaptiveThreshold`, `SetMaxFlatteningTime`, `SetMinimumStrokePath`.

**구조.** `AVFlatSettings`는 `+0x10`에 `AVFlattenSession`을 품고 있다. 설정 객체의 오프셋에서 `0x10`을 빼면 세션의 오프셋이 된다.

**`AVFlatSettings(flags, p2, p3, p4, p5, p6, p7)`(224B)가 넣는 값.**

| 인자       | 설정 객체 | 세션             | 규칙                                                                            |
| ---------- | --------- | ---------------- | ------------------------------------------------------------------------------- |
| `flags`    | `+0x10`   | `+0x0`           | `AVFlattenSession(flags, true)`로 세션을 만든다                                 |
| `p2`, `p3` | 해당 없음 | `+0x24`, `+0x28` | `setRasterDPIs(p2, p3)`                                                         |
| `p7`       | `+0x48`   | `+0x38`          | 그대로 넣는다                                                                   |
| `p4`       | `+0x50`   | `+0x40`          | `p4`가 0.5보다 작으면 2.0을, 아니면 `p4`를 넣는다                               |
| `p6`       | `+0x58`   | `+0x48`          | `p6`가 0.5보다 작으면 2.0을, 아니면 `p6`를 넣는다                               |
| `p5`       | `+0x30`   | `+0x20`          | `p5`가 0보다 크면 `p5`를, 아니면 고정된 상수를 넣는다. 상숫값은 확인하지 못했다 |

**이것이 뜻하는 것.** 설정 객체가 만든 세션에서는 `+0x40`과 `+0x48`이 기본으로 2.0이다. 둘은 각각 복잡 영역 격자와 알파 영역 격자의 셀 크기 계산에 쓰인다. 따라서 두 격자의 셀 한 칸은 기본으로 72.0 / 2.0 = 36.0이다. 기본 생성자만으로 만든 세션에서는 `+0x48`이 0.0이어서 알파 영역 격자에 칸이 생기지 않는다.

**다른 설정 함수가 값을 넣는 곳.**

| 함수                          | 설정 객체 | 세션    | 규칙                                                 |
| ----------------------------- | --------- | ------- | ---------------------------------------------------- |
| `SetAdaptiveThreshold(uint)`  | `+0x78`   | `+0x68` | 그대로 넣는다. 세션의 기본값은 4000이다              |
| `SetMaxFlatteningTime(uint)`  | `+0xc8`   | `+0xb8` | 인자가 604,800보다 작으면 그 값을, 아니면 0을 넣는다 |
| `SetMinimumStrokePath(float)` | `+0x4c`   | `+0x3c` | 인자가 0보다 클 때만 넣는다                          |

**`AVFlatSettings::GetInstance(AGMFlatteningSettings const*)`(114B).** 주어진 AGM 설정 객체에서 `AVFlatSettings` 인스턴스를 찾아 돌려준다. AGM 객체가 필요한 인터페이스를 갖고 있지 않으면 0을 돌려준다.

**`_AGMFlatSettingsNewSettingsProcV2_NewSettings(flags, p2, p3, p4, p5, p6, p7, out)`.** 이 함수가 위의 생성자를 부르는 유일한 곳이다. `AVFlatSettings`를 할당하고 0으로 채운 다음, 같은 인자를 같은 순서로 생성자에 넘긴다. 그 뒤 BIB 컨테이너 인터페이스로 그 객체를 감싼 `AGMFlatteningSettings`를 만들어 `out`에 돌려준다. 인자의 이름은 바이너리에 없다.

**아직 모르는 것.** 세션 `+0x38`에 들어가는 `p7`(값 0)의 쓰임. `p2`~`p6`의 이름은 6.20절에서 확정했다.

### 6.8 투명도 판정 (본문 정독)

읽은 함수: `AVNode`·`AVAlphaGroupNode`·`AVLeafNode`의 `_intrinsicOpacityType`, `AVNode::isQuasiOpaque`, `AVLeafNode::draw`.

**`_intrinsicOpacityType(session)`의 반환값.** 0, 1, 2, 3 네 가지를 돌려준다.

- 기본 클래스 `AVNode`의 구현은 0을 돌려준다.
- `AVLeafNode::draw`는 이 함수를 부르고 그 결과가 3인지를 불리언 값으로 `AVDrawStreamObject::create`에 넘긴다. 따라서 3은 "스스로 불투명함"을 뜻한다.
- 1은 알파 그룹의 기본 반환값이라 "투명함"으로 보인다.
- 0과 2의 뜻은 아직 모른다.

**`AVAlphaGroupNode::_intrinsicOpacityType(session)`(137B).** `this+0x68`의 정수가 0일 때만 검사한다. 그렇지 않으면 1을 돌려준다. 검사 순서는 다음과 같다.

1. 세션 flags의 `0x400` 비트가 켜져 있고 노드의 함수 표 18번이 참이면 1을 돌려준다.
2. `this+0x60` 서버의 함수 표 11번이 참이면 0을 돌려준다.
3. 서버의 `+0xc` 값(알파)이 1.0이고, 서버의 함수 표 2번이 돌려준 객체의 함수 표 8번이 참이며, 그 객체의 함수 표 0번이 돌려주는 값이 2이면 3을 돌려준다.
4. 그 밖의 경우는 1을 돌려준다.

**`AVLeafNode::_intrinsicOpacityType(session)`(865B).** 같은 재료를 더 많은 조건으로 조합한다. 쓰이는 재료는 다음과 같다. 리프 자체의 flags(`this+0x10`)의 `0x8` 비트, 세션 flags의 `0x8`·`0x10`·`0x400` 비트, `+0x48`과 `+0x50` 서버의 `+0xc` 값(알파), 서버 함수 표의 2번·11번이 돌려준 결과, 글자 클립 그룹의 여부. 가상 함수의 이름을 확정하지 못해 분기 전체를 옮기지는 못했다.

**`AVNode::isQuasiOpaque(session)`(902B).** "거의 불투명"이면 1, 아니면 0을 돌려준다. 노드의 종류는 노드의 함수 표 6번이 돌려주는 값이다.

- **리프(종류 0).** 다음을 모두 만족해야 한다. `+0x50` 서버의 알파가 1.0이다. 그 서버의 함수 표 2번이 돌려준 객체의 함수 표 8번이 참이다. 그 객체의 함수 표 0번이 2를 돌려준다. `+0x48` 서버에 대해서도 같은 방식으로 얻은 값이 0이다.
- **알파 그룹(종류 3).** `+0x60` 서버에 대해 두 검사 중 하나만 만족하면 된다.
  1. 서버의 함수 표 2번이 돌려준 객체의 함수 표 0번이 0이고, 알파를 8비트로 바꾼 값이 255이다. 계산은 `(uint8)(알파 × 255.0 + 0.5)`이다.
  2. 서버의 알파가 1.0이고, 그 객체의 함수 표 8번이 참이며, 함수 표 0번이 2를 돌려준다.
- **부모.** 조건을 만족하면 `this+8`에 부모가 있는지 본다. 있으면 부모의 함수 표 12번에 세션을 넘겨 그 결과를 돌려준다. 없으면 1을 돌려준다.

**구현에 쓸 수 있는 기준.** 알파 값은 8비트로 양자화했을 때 255가 되면 불투명한 것으로 본다. 즉 0.998보다 큰 알파는 1.0과 같게 취급된다.

**`AVLeafNode::draw(optimizer, session, rect, f)`(3385B).** 순서는 다음과 같다.

1. **이미지 다시 샘플링.** 세션 이벤트 객체의 `+0x18`이 0이고 `optimizer+0x10`의 `0x80` 비트가 켜져 있으면, 이미지 페인트 서버를 대상 해상도의 가상 이미지로 바꾼다. 바꾸는 위치는 이미지 경로의 경계에서 `RasterPort::GetSmallestVImageBBox`로 구한 정수 사각형이다. 새 이미지는 `agm::Image`로 만들고 `ImagePaintServer`로 감싸서 `+0x48`에 넣는다.
2. **경로 선택.** 세션 `+0x3c`의 바이트가 1이면 `+0x58`이 가리키는 객체의 `+0x20`을, 아니면 `+0x40`의 경로를 쓴다.
3. **글자가 아닌 리프.** `+0x50` 서버의 함수 표 4번 결과가 0이 아니고 사각형 인자의 `0x1000` 비트가 꺼져 있으면 `AVRasterizer::getRasterizedAlphaPattern`으로 알파 패턴을 얻는다. 그 뒤 `_intrinsicOpacityType`을 부르고 `AVDrawStreamObject::create`로 그리기 객체를 만든다. 넘기는 값은 경로, `+0x48` 서버, 알파 패턴, 함수 표 10번과 11번의 결과, 리프 flags의 `0x8` 비트, 반환값이 3인지를 나타내는 불리언이다.
4. **글자 리프.** `AVDrawStreamTextObject::create`로 글자 그리기 객체를 만든다.

**`AVStrokeLeafNode::draw(optimizer, session, rect, f)`(336B).** `_intrinsicOpacityType`은 부르지 않고 바로 `AVDrawStreamObject::create`를 부른다. 인자는 경로(`+0x40`), 함수 표 10번과 11번의 결과, `+0x48`과 `+0x50`의 서버, 리프 flags의 `0x8` 비트, `+0x70`과 `+0x78`의 값이다. 리프의 `draw`가 0을 넘기던 자리에 `+0x70`과 `+0x78`을 넘기고, 리프의 `draw`가 불투명 여부를 넘기던 자리에는 0을 넘긴다.

**아직 모르는 것.** 서버 객체의 함수 표 2번·11번과 그 함수가 돌려주는 객체의 함수 표 0번·5번·6번·8번의 이름. `_intrinsicOpacityType`의 0과 2의 뜻. `this+0x68`(알파 그룹)의 정수가 무엇인지.

### 6.9 `showPage`: 페이지 평탄화의 전체 흐름 (본문 정독)

`AVAlphaFlattenPort::showPage(port, progress, basePort)`(6,446B)는 크기가 커서 파일로 내보내 읽었다. 이 함수가 앞 절들의 부품들을 어떤 순서로 쓰는지 보여준다. `port+0xe8`은 세션의 시작이다. `port+0xe9`와 `port+0xea`는 세션 flags의 둘째와 셋째 바이트이다.

**공통 준비.**

1. 트리(`port+0x1b8`)의 열린 그룹을 모두 닫고 빈 그룹을 지운다. `AVArtTree::closeAllGroups`와 `deleteEmptyGroups`를 쓴다.
2. `AVDrawStreamOptimizer::create`로 드로잉 스트림 최적화 장치를 만든다.
3. 세션 flags의 `0x4000` 비트가 케져 있으면 트리를 한 번 훑는다. 특수색 목록의 항목 수가 27을 넘으면 `BasePort::ResetSpotColorList`를 부른다.
4. `BuildNChannelCs(port)`를 부른다.
5. `AVRasterizer(tree, (flags & 0x408) != 0, session, port+0x10c의 float)`를 만든다.

**투명도가 있는지 확인.** `AVArtTree::select(tree, 1, 0)`으로 1종 노드를 고르고 첫 노드가 선택되었는지 본다. 선택된 노드가 있으면 평탄화 경로로 간다. 선택된 노드가 없어도 세션 flags의 `0x40` 비트가 켜져 있으면 평탄화 경로로 간다.

**경로 A: 투명도가 없을 때.** `AVTreeObjectFlagsVisitor::apply`로 객체 플래그를 정하고 `AVTreeDrawVisitor::draw`로 트리를 그대로 그린다. 진행률 단계는 마지막 하나만 부른다.

**경로 B: 평탄화.** 세션 flags의 `0x40` 비트가 꺼져 있거나 `port+0xec`가 0이 아닐 때이다. 진행률 단계에는 "Flattening"이라는 이름을 붙인다.

1. **알파 영역 찾기.** flags의 `0x40` 비트가 꺼져 있으면 `AVHash2DAlphaRegionHeuristic(tree, expandVisitor, session)`을 만들고 `findObjectsInAlphaRegion()`을 부른다. 켜져 있으면 `AVTreeExpandVisitor::expandAll`을 부른 뒤 다른 방문자로 트리를 한 번 훑는다.
2. **영역 두 개.** `AVArtTree::select(tree, 2, 0)`으로 2종 노드의 경계 합집합을 구한다. 이것이 영역 A이다. 이어서 모든 노드의 경계 합집합을 구한다. 이것이 영역 B이다. 넓이가 0인 경계는 가로와 세로에 1을 더한다.
3. **복잡한 글자.** `port+0x114`의 float 값이 0보다 크면 `AVHash2DComplexTextsHeuristic(tree, 영역 A, session)`으로 `convertComplexTextsToOutlines()`을 부른다.
4. **복잡 영역.** `port+0xec`가 -1이면 휴리스틱을 만들지 않는다. 아니면 `AVHash2DComplexityRegionHeuristic(tree, 영역 A, 영역 B, session)`을 만들고 `determineComplexityRegion()`을 부른다. 이어서 `AVTreeObjectFlagsVisitor::apply`를 부른다. 휴리스틱이 있으면 `AVHash2D::outputComplexAreas(첫 격자, session)`을 부른다. 휴리스틱의 `+0xd0`에 클립 경로가 없으면 `computeComplexityRegionClippath(progress)`로 만든다.
5. **추가 표시.** 세션 flags의 `0x80000` 비트가 켜져 있을 때만 다음을 한다.
   - 휴리스틱을 넘겨주는 방문자로 1종 노드를 훑는다.
   - flags의 `0x10` 비트가 꺼져 있으면 같은 방문자로 8종 노드를 훑는다.
   - 클립 경로가 있으면 같은 방문자로 4종 노드를 훑는다.
   - `AVHash2DUnderneathObjectDetector(tree, 영역 A, session)`과 `AVHash2DFormOverlapDetector(tree, 영역 A, session)`을 각각 만들어 실행하고 버린다.
   - `AVTreeVDPGroupVisitor::apply`를 부른다.
6. **원자 영역 준비.** `AVPMManager(영역 B, session, 0)`과 `AVTreePMVisitor(tree, pmManager, progress, session)`을 만든다. 페이지 클립 경로로 클립 그룹을 연다. `AVTreePMVisitor::enterInPM(클립 경로)`을 부르고 `AVTreeInterleavedObjectFlagsVisitor::apply(tree, pmManager, progress, session, 클립 경로)`를 부른다.
7. **평탄화.** `AVFlattener(tree, session)`을 만들고 `AVTreeInterleavedFlattener(tree, pmManager, flattener, progress, session)`의 `flatten(optimizer)`을 부른다.
8. **복잡 영역 래스터화.** 클립 경로가 있고 그 경로의 함수 표 10번이 거짓이면 `AVRasterizer::rasterizeComplexityRegion(rasterizer, 클립 경로, 첫 격자, optimizer, progress, true, 영역 B)`을 부른다.

**경로 C: 복잡 영역 없이 래스터화.** flags의 `0x40` 비트가 케져 있고 `port+0xec`가 0일 때이다.

1. 트리를 한 번 훑아 영역을 구한다. flags의 `0x1000` 비트가 켜져 있으면 그 영역을 다른 영역과 합친다.
2. `AVHash2DComplexityRegionHeuristic(tree, 클립 사각형, 영역, session)`을 만들고 `determineSelectionAsTheComplexityRegion()`을 부른다.
3. `AVHash2D::outputComplexAreas`을 부른다. 클립 경로가 없으면 `computeComplexityRegionClippath`로 만든다.
4. 페이지 클립 경로로 클립 그룹을 연다.
5. `AVRasterizer::rasterizeComplexityRegion(rasterizer, 클립 경로, 첫 격자, optimizer, progress, false, null)`을 부른다.

**마무리.** `AVArtTree::init(tree)`을 부르고 진행률에 0.0과 1.0을 보낸다. 래스터화기의 메모리를 해제한다.

**구현과의 대응.** 내 구현의 "적응형 타일 분해 다음 타일별 래스터 임베드"는 경로 B의 4번과 8번에 대응한다. 바이너리는 7번에서 트리를 먼저 평탄화한 뒤 8번에서 복잡 영역을 한 번 더 래스터화한다. 8번의 결과가 7번의 결과와 어떻게 합쳐지는지는 `rasterizeComplexityRegion`을 읽어야 알 수 있다.

**아직 모르는 것.** 세션 flags의 `0x10`, `0x4000`, `0x80000` 비트가 무엇을 켜는지. `AVHash2DFormOverlapDetector`와 `AVHash2DComplexTextsHeuristic`의 내부. 경로 B의 5번에서 쓰는 방문자(`AVTreeVisitor` 파생 클래스)의 내부. `port+0xec`·`+0x114`·`+0x10c`는 6.22절에서 세션 필드로 확정했다.

### 6.10 타일 포트 `AVTiledAlphaFlattenPort` (본문 정독)

읽은 함수: `AVTiledAlphaFlattenPort::showPage`, `adaptiveTilePage`, `AVAlphaFlattenPort::newObject`.

**구조.** `AVTiledAlphaFlattenPort`는 `AVAlphaFlattenPort`의 파생 클래스다. 포트의 `+0x2a8`에는 타일 사각형 배열(`CBIBArray<BRVRealCoordRect>`)이 있다. 생성자는 이 배열의 포인터를 인자로 받는다.

**`AVTiledAlphaFlattenPort::showPage(port, progress, basePort)`.** 두 경우로 나뉜다.

- **페이지 클립 사각형(`port+0x140`)이 유효할 때.** `AVAlphaFlattenPort::showPage`를 그대로 부른다. 즉 타일 하나를 처리할 때는 6.9절의 경로를 쓴다.
- **유효하지 않을 때.** 타일 배열을 빈 배열로 바꾼 뒤 `adaptiveTilePage()`와 같은 일을 한다.

**`adaptiveTilePage()`(약 1,300B).** 타일 배열을 다시 계산한다.

1. 기본 `AVTreeVisitor`로 트리를 훑어 모든 노드의 경계 합집합을 구한다. 이것이 기준 영역이다.
2. `AVArtTree::select(tree, 1, 0)`으로 알파 그룹이 있는지 본다.
3. **알파 그룹이 없을 때.** 기준 영역이 정상이면 타일 배열에 그 영역 하나만 넣는다. 정상이 아니면 배열을 비운 채로 둔다.
4. **알파 그룹이 있을 때.** 순서는 다음과 같다.
   1. 세션 flags의 `0x40` 비트가 꺼져 있으면 `AVHash2DAlphaRegionHeuristic`로 `findObjectsInAlphaRegion()`을 부른다. 켜져 있으면 `AVTreeExpandVisitor::expandAll`을 부른 뒤 트리를 한 번 훑는다.
   2. `AVArtTree::select(tree, 2, 0)`으로 2종 노드의 경계 합집합을 구한다.
   3. `port+0x114`의 float 값이 0보다 크면 `AVHash2DComplexTextsHeuristic::convertComplexTextsToOutlines()`을 부른다.
   4. `AVHash2DComplexityRegionHeuristic(tree, 기준 영역, 기준 영역, session)`을 만든다. 두 사각형 인자에 같은 영역을 넘긴다.
   5. `computeAdaptiveComplexityMap()`을 부른다.
   6. `determineAdaptiveTileBoundaries(타일 배열)`을 부른다. 이 호출이 타일 배열을 채운다.
   7. 휴리스틱을 버리고 `AVArtTree::init(tree)`을 부른다.

**구현과의 대응.** 바이너리에는 페이지를 타일로 나누는 경로가 따로 있다. 그 경로는 내 구현과 같은 재료를 쓴다. `computeAdaptiveComplexityMap`으로 격자를 채우고 `determineAdaptiveTileBoundaries`로 타일을 얻는다. 격자의 분석 영역은 전체 내용의 경계이고, 두 사각형 인자는 같다. 6.2절과 6.3절에서 `computeAdaptiveComplexityMap`을 복잡 영역을 정하는 함수로 적었는데, 이 경로에서는 타일 경계를 정하는 데 쓴다.

**`AVAlphaFlattenPort::newObject(leaf, matrix)`(약 560B).** 포트 상태에서 두 행렬을 읽어 인자의 행렬과 곱한다. 리프의 `+0x40`에 경로가 없으면 `AGMInternalException`을 던진다. 경로의 함수 표 10번이 거짓이면 다음을 검사한다. 경로의 경계와 페이지 클립 사각형을 비교한 네 개의 비교가 모두 참일 때만 `AVArtTree::addLeaf(tree, leaf, 행렬1, 행렬2)`로 트리에 리프를 넣는다. 비교의 내용은 경로 경계와 클립 사각형의 겹침으로 보인다.

**아직 모르는 것.** `AVAlphaFlattenPortManager`가 이 포트를 어떻게 만들고 타일마다 무엇을 하는지. 타일 배열에 든 사각형을 실제로 읽는 곳.

### 6.11 타일 관리자와 클라이언트 절차 (본문 정독)

**AGM 진입점.** 심볼 목록에서 확인한 클라이언트용 함수는 다음과 같다. `NewFlatPort`, `NewManager`, `IsComplexityRun`, `GetNumberOfTiles`, `NextTile`, `GetCurrentTile`, `GetFlatteningPortForCurrentTile`, `GetSettings`, `GetCompositeColorSpace`, `IsFlatteningPort`, `DefineSpotColorPlate`.

**`AVAlphaFlattenPortManager(settings, colorSpace, rect*, tilingOptions, cols, rows)`(303B).** 필드는 다음과 같다.

| 오프셋             | 내용                                                       |
| ------------------ | ---------------------------------------------------------- |
| `+0x10`            | 타일 옵션(정수)                                            |
| `+0x14`, `+0x18`   | 두 float. 타일 옵션 1에서 가로 칸 수와 세로 칸 수로 쓰인다 |
| `+0x1c`~`+0x28`    | 페이지 사각형                                              |
| `+0x30`            | 설정 객체에서 복사한 세션                                  |
| `+0x88`~`+0x94`    | 현재 포트에 적용되는 클립 사각형                           |
| `+0xf8`            | 색 공간                                                    |
| `+0x100`, `+0x108` | 타일 사각형 배열의 포인터와 개수                           |
| `+0x110`           | 현재 타일 번호. 처음 값은 -1이다                           |
| `+0x118`           | 현재 평탄화 포트                                           |

`rect*`가 없거나 정상이 아닌 사각형이면 `CBIBError`를 던진다. 정상이면 페이지 사각형으로 저장하고 `computeTileBoundaries()`을 부른다.

**타일 옵션.** `getFlatteningPortForCurrentTile`과 `isComplexityRun`의 분기에서 읽은 값은 다음과 같다.

| 값  | 동작                                   | 타일을 만드는 곳                                    |
| --- | -------------------------------------- | --------------------------------------------------- |
| 0   | 클립 사각형을 페이지 사각형으로 넣는다 | 타일을 따로 만들지 않는다                           |
| 1   | 규칙적 격자                            | `computeTileBoundaries()`                           |
| 2   | 복잡도 차례를 먼저 돌린다              | `AVTiledAlphaFlattenPort::adaptiveTilePage`(6.10절) |

**`computeTileBoundaries()`(624B).** 타일 옵션이 1일 때만 동작한다. `(int)cols × (int)rows`개의 사각형 배열을 만든다. 두 값이 모두 0보다 클 때 가로 길이를 `cols`로, 세로 길이를 `rows`로 나눈 크기의 규칙적 격자로 채운다. 현재 타일 번호를 0으로 한다.

**`isComplexityRun()`(32B).** 타일 옵션이 2이고 현재 타일 번호가 -1이면 참이다.

**`getFlatteningPortForCurrentTile()`(624B).** 만드는 포트는 모두 `AVTiledAlphaFlattenPort`의 가상 함수 표를 쓴다. 경우는 다음과 같다.

- **복잡도 차례(옵션 2, 번호 -1).** 클립 사각형을 정상이 아닌 사각형 값으로 넣는다. 포트의 `+0x2a8`에는 관리자의 타일 배열이 들어 있다. 이 포트의 `showPage`는 6.10절에 적은 대로 타일 배열을 계산한다.
- **옵션 0.** 번호를 0으로 하고 클립 사각형을 페이지 사각형으로 넣는다. 포트의 `+0x2a8`에는 관리자의 타일 배열이 들어 있다.
- **그 밖.** 번호가 배열 범위를 벗어나면 `AGMBadParamException("Requested a non-existing tile")`을 던진다. 아니면 그 번호의 타일 사각형을 클립 사각형으로 넣어 포트를 만든다. 포트의 `+0x2a8`은 0이다. 이 포트의 `showPage`는 6.9절의 경로를 쓴다.

**`getFlatteningPortForWholePage(bool)`(192B).** 인자가 참이면 클립 사각형으로 정상이 아닌 사각형을 넣고, 거짓이면 페이지 사각형을 넣는다. 포트의 `+0x2a8`에는 관리자의 타일 배열이 들어 있다.

**나머지 함수.** `nextTile()`은 번호를 1 늘리고 다음 타일이 있는지를 돌려준다. `getCurrentTile()`은 현재 타일의 사각형을 돌려주고 번호가 범위를 벗어나면 페이지 사각형을 돌려준다. `getNumberOfTiles()`은 타일 개수를 돌려준다.

**클라이언트가 따르는 절차(함수들에서 추론).** 타일 옵션이 2일 때 다음과 같다.

1. **복잡도 차례.** `getFlatteningPortForCurrentTile()`로 포트를 얻고 페이지 내용을 그린 뒤 출력한다. 이 차례는 타일 배열만 만든다.
2. **타일마다 반복.** `nextTile()`이 참인 동안 `getFlatteningPortForCurrentTile()`로 타일의 포트를 얻고, 페이지 내용을 다시 그려 출력한다.

즉 타일마다 클립을 걸고 페이지 내용을 처음부터 다시 그린다. 포트는 `newObject`에서 클립 사각형과 겹치지 않는 리프를 버린다.

**구현과의 대응.** 내 구현은 페이지를 한 번 합성한 뒤 타일 영역을 잘라 낸다. 바이너리는 타일마다 클립을 걸고 내용을 다시 그린다. 두 방법의 차이는 타일 경계를 가로지르는 객체가 어떻게 잘리는지에 나타난다.

**아직 모르는 것.** 클라이언트가 실제로 어떤 타일 옵션 값을 고르는지(클라이언트 코드는 이 라이브러리 밖에 있다). 타일 출력 결과가 최종 문서에 어떻게 합쳐지는지.

### 6.12 `AVFlattener`: 영역별 평탄화 방법 선택과 래스터화 (본문 정독)

읽은 함수: `AVFlattener::flatten`, `flattenAtomicRegion`, `flattenRasterRegion`. 세 함수는 크기가 커서 파일로 내보내 읽었다. `AVFlattener`의 `+0x100`은 세션, `+0x108`은 재귀 깊이, `+0xf0`은 드로잉 스트림 최적화 장치다.

**`flattenAtomicRegion(path, optimizer, b)`(약 880B).** 원자 영역 하나를 처리한다.

1. `AVTreeInfoCollector::addSelectedServers`로 영역에 들어간 페인트 서버를 모은다.
2. 세션 flags의 `0x4000` 비트가 켜져 있고 포트의 `+0x2a1`이 1이면 `BasePort::ResetSpotColorList`로 특수색 목록을 다시 만들고, 트리를 한 번 훑은 뒤 `BuildNChannelCs`을 부른다.
3. `AVPlatesCollector::findInvolvedPlates`로 이 영역과 관련된 판의 목록을 만든다.
4. 판 목록이 비어 있지 않으면 다음을 한다. 세션 flags의 `0x3000` 비트가 켜져 있으면 최적화 장치의 함수 표 3번을 부른다. 경로로 클립 그룹을 열고 `flatten(b)`을 부르고 클립 그룹을 닫는다.

**`flatten(b)`(약 1,250B).** 영역을 어떤 방법으로 평탄화할지 고른다.

- **깊이 제한.** 재귀 깊이를 1 늘린다. 세션 `+0xb4`의 값보다 깊이가 크면 "AGM AVFlattener: maximum flattening depth exceeded" 오류를 던진다.
- **바로 래스터화.** 세션 flags의 `0x2000` 비트가 켜져 있으면 `flattenRasterRegion`을 부른다.
- **글자 영역.** flags의 `0x1000` 비트가 꺼져 있으면 `flattenTextRegion`을 부른다.
- **빈 영역의 특례.** 영역에 객체가 없을 때(`+0x80`과 `+0x88`이 같다) 다음을 검사한다.
  - flags의 `0x40` 비트가 꺼져 있고 방문자가 모은 조건을 만족하면 다른 방문자로 한 번 훑고 끝난다.
  - flags의 `0x40` 비트가 꺼져 있고 객체가 하나뿐이며 그 객체의 `opacityType`이 0이면 그 객체를 `AVDrawStreamObject::create`로 바로 그린다.
- **일정한 색.** 채움 목록과 획 목록이 모두 비어 있으면 flags에 따라 `flattenConstRegion`, `flattenConstNChannelRegion`, `flattenConstRegionToOnePaint` 중 하나를 부른다.
- **그라디언트.** 획 목록만 있고 `+0xb0`이 2보다 작고 flags의 `0x40a` 비트가 `0x2`와 같고 `this[0xda]`가 0이면 그라디언트 모양을 얻어 `flattenSmoothShadedRegion` 또는 `flattenSmoothShadedRegionToOnePaint`을 부른다. 이 함수들이 거짓을 돌려주면 `flattenRasterRegion`으로 돌아간다.
- **그 밖.** `flattenRasterRegion`을 부른다.

**`flattenRasterRegion()`(약 6.9KB).** 두 가지 방식이 있다.

| 조건                                           | 방식                                           |
| ---------------------------------------------- | ---------------------------------------------- |
| 세션 flags의 `0x3000` 비트 중 하나가 켜져 있다 | 디스플레이 목록 포트로 이미지를 직접 만든다    |
| 그 밖                                          | `AVRasterizer::rasterizeAtomicRegion`을 부른다 |

flags의 `0x100000` 비트가 케져 있고 휴리스틱 상태 바이트(`this[0x1c]`~`this[0x1f]`)가 특정 값일 때는 `AVTreeInfoCollector::getRasterAtomicRegionParameters`가 돌려주는 해상도가 `session+0x20`보다 큰지로 방식을 고른다.

**첫 방식의 해상도와 크기.**

- 축척은 `(session+0x28) / 72.0`이다. `session+0x28`은 `setRasterDPIs`의 둘째 인자이고 기본값은 300.0이다.
- 경로의 경계에 축척을 곱한다. 최솟값은 내림하고 최댓값은 올림한다. 각 변을 1씩 넓힌 정수 사각형이 이미지의 크기다.
- 색 공간마다 `AVVirtualImageProducer`로 이미지를 만든다. 비트 수는 색 공간 어댑터의 `+0x20` 값에 8을 곱한 것이다.
- 이미지를 `ImagePaintServer`와 `AVColorServer::newServer`로 감싸 `AVDrawStreamObject::create`로 내보낸다. 특수색은 색 공간 목록의 항목마다 따로 만들어진다.
- 세션 이벤트에 래스터화 감시자가 등록되어 있으면(`AVFlattenerEvents::getRasterizingListener`) 그 감시자의 포트로 그린다.

**두 번째 방식.** `AVTreeInfoCollector::getRasterAtomicRegionParameters`로 색 공간 스택과 영역 깊이를 얻는다. 보존할 수 있는 8비트 이미지는 세션 flags의 `0x80` 비트가 케져 있을 때 개수에서 뺀다. 그 뒤 `AVRasterizer::rasterizeAtomicRegion(rasterizer, path, 색 공간 목록, 스택, 최적화 장치, 영역 깊이, 판 표식)`을 부른다. 이 함수는 6.4절에서 읽은 것이다.

**구현에 쓸 수 있는 기준.** 내 구현이 타일을 래스터로 만들 때 쓰는 해상도는 dpi 하나다. 바이너리는 원자 영역의 경계를 dpi / 72 배율로 정수 사각형으로 바꾸고 각 변을 1픽셀씩 넓힌다.

**`flattenTextRegion(node, b)`(약 1,980B).** 글자 클립 그룹 하나를 처리한다.

1. **시간 제한.** 세션 `+0xb8`이 0이 아니면 경과 시간을 검사한다. 세션 `+0xc0`에 적힌 첫 호출 시각부터 `difftime`으로 잰 시간이 `+0xb8`보다 크면 아무것도 출력하지 않고 돌아간다. `+0xc0`이 0이면 지금 시각을 넣는다.
2. **내용 먼저 평탄화.** `AVTreeInfoCollector::unselect(node)`을 부른 뒤 방문자로 검사하고, 조건이 맞으면 판 목록을 다시 구해 `flatten(b)`을 부른다.
3. **글자 클립으로 감싸기.** `AVDrawStreamOpenTextClipGroup(textList = node+0x58, matrix = node+0x80, bounds = node의 함수 표 10번)`을 최적화 장치로 내보낸다. `AVTreeInfoCollector::disableText(node)`을 부르고 `flatten(b)`을 부르고 `enableText(node)`을 부른다. 마지막으로 클립 그룹을 닫는다.

즉 글자는 글자 모양 그대로 남고, 평탄화된 내용이 그 글자로 잘려 들어간다.

**아직 모르는 것.** `flattenSmoothShadedRegion` 계열과 `getConstFlattenedColor`·`getFlattenedRasterColor`가 색을 합성하는 내부. `AVTreeInfoCollector::getRasterAtomicRegionParameters`가 해상도와 색 공간을 어떻게 정하는지. 플래그 비트의 의미는 6.23절에 정리했다.

### 6.13 포트의 그리기 명령 처리 (본문 정독)

읽은 함수: `AVAlphaFlattenPort`의 `newObject`(6.10절), `openGroup`, `closeGroup`, `openTextClipGroup`. `newText`는 핵심 호출 줄만 훑었다.

**`openGroup(node)`(88B).** `AVArtTree::openGroup(tree, node)`으로 트리에 그룹을 연다.

**`closeGroup(atom, options)`(144B).** 트리의 깊이(`tree+0x28`)가 1보다 클 때만 동작한다. 그룹 스택에서 맨 위 그룹을 꺼내고 깊이를 1 줄인다. `options`가 있고 꺼낸 그룹의 종류가 3이면 그룹의 `+0x58`에 `options`를 저장한다. `atom`이 있을 때 꺼낸 그룹의 종류가 7이 아니거나 그룹의 `+0x68`이 `atom`과 다르면 `AGMInternalException`을 던진다.

**`openTextClipGroup(node, b)`(540B).** 두 경우가 있다.

- `b`가 0이면 노드를 함수 표의 101번(그룹 추가)으로 트리에 넣는다.
- `b`가 0이 아니면 `AVTextClipGroupNode::getOutline(port+0x108의 float, port+0x124의 float)`으로 외곽선을 얻는다. 외곽선이 있으면 `AVCSGroupNode`로 감싸 트리에 넣는다. 외곽선이 없으면 `AVTextClipGroupNode::getBitmapMask`로 마스크를 얻어 `AVAlphaGroupNode`를 만들어 트리에 넣는다.

**`newText(...)`**. 읽은 호출 줄만으로 보면 `openTextClipGroup`과 같은 재료를 쓴다. `AVTextClipGroupNode::boundsPath`, `getOutline(port+0x108, port+0x124)`, `getBitmapMask`, `AVAlphaGroupNode`, `AVLeafNode`를 부른다. 분기 전체는 읽지 않았다.

**아직 읽지 않은 함수.** `AVAlphaFlattenPort`의 `InsertCs`, `BuildNChannelCs`, `SetNChannelCsList`, `GetNChannelAllCs`, `GetNChannelCs`, `GetCompositeColorSpace`, `initializeMainPort`. 특수색과 N채널 색 공간 처리로 보인다.

**아직 모르는 것.** 포트 함수 표 101번의 정체. `port+0x108`과 `port+0x124`는 6.22절에서 각각 `pathDPI`와 최소 획 굵기로 확정했다.

### 6.14 원자 영역과 평탄화 실행 (본문 정독)

읽은 함수: `AVTreeInterleavedFlattener::flatten`, `AVAtomicStackDatabase::getNextAtomicRegion`. `AVPMManager`는 경로들을 겹침별로 나눈 영역의 자료 구조를 관리한다(`getAtomicRegionPath`, `addObject`, `openClip` 같은 함수 이름에서 추론).

**`AVTreeInterleavedFlattener::flatten(optimizer)`(약 700B).**

1. `AVAtomicStackDatabase::makeDatabase(데이터베이스(this+0xb0), 세션(this+0x18), AVPMManager(this+0xa0))`으로 원자 영역 데이터베이스를 만든다. 반환값은 영역 수로 보인다.
2. `AVArtTree::select(tree, 0, 0)`을 부른다.
3. 세션 `+0xb1`의 바이트가 1이면 `AVCountAndTagGroupsVisitor`로, 아니면 다른 `AVTreeVisitor`로 트리를 훑어 작업량을 센다. 그 결과와 1번의 반환값을 더해 `this+0x20`에 넣는다.
4. 합이 0이 아니면 자신의 함수 표 10번을 부르고 최적화 장치의 함수 표 3번을 부른다. 이 방문자가 트리를 훑으며 원자 영역마다 `AVFlattener`를 부르는 것으로 보인다.

**`AVAtomicStackDatabase::getNextAtomicRegion(leaf, tree, 경로 스택, index, pmManager)`(약 2,050B).** 리프 하나에 대해 그 리프가 든 원자 영역의 경로들을 경로 스택에 넣는다.

1. **캐시.** `this+0xc0`에 든 리프가 인자의 리프와 다르면 `this+0x98`의 탐색 트리에서 그 리프에 해당하는 항목을 찾는다. 못 찾으면 0을 돌려준다. 찾으면 `this+0xb8`에 그 항목의 배열을 넣고 계속한다.
2. **반복.** 배열의 다음 항목으로 넘어가며 항목이 비어 있지 않은 동안 다음을 한다.
   - `AVPMManager::getAtomicRegionPath(path, pmManager)`으로 영역의 경로를 얻는다.
   - 경로가 퇴화했는지 검사한다.
   - `AVPaintEnumerate::addleafpaint`로 그 영역의 리프 페인트를 모은다. 페인트마다 `0x200` 플래그가 꺼져 있으면 서버의 경로가 있는지 확인하고 `0x200` 플래그를 켠다. 페인트가 퇴화했으면 `0x400` 플래그도 켠다. 서버의 경로가 없으면 `AGMInternalException`을 던진다.
   - 경로가 퇴화하지 않았으면 경로 스택에 넣고 스택의 개수를 1 늘린다.
   - 스택에 든 것이 있으면 `AVArtTree::unselectAll(tree)`을 부르고, 해당 리프들까지의 페인트에 표시를 하고, 1을 돌려준다.
3. 더 얻을 영역이 없으면 0을 돌려준다.

**구현과의 대응.** 바이너리는 페이지를 원자 영역으로 나눈 뒤 영역마다 `AVFlattener::flatten`으로 평탄화 방법을 고른다. 내 구현은 이 단계 없이 복잡 영역을 통째로 합성해 래스터로 만든다. 바이너리에서 영역마다 실제로 겹치는 객체만 다시 그려진다.

**`AVAtomicStackDatabase::makeDatabase(session, pmManager)`(약 5,340B).** 원자 영역 데이터베이스를 만들고 원자 영역 수를 돌려준다.

1. **초기화.** `freeDatabase()`을 부르고 `AVPMManager::beginQuery(pmManager)`으로 질의를 시작한다. `TPlnrMap::CreateRandomAccess(pmManager+0x18)`의 반환값을 영역 수로 저장한다(`this+0x80`). 영역 수만큼 스택 포인터 배열을 만든다.
2. **영역의 페인트.** 모든 영역에 대해 `AVPMManager::getAtomicRegionColor(pmManager, &paint, i)`로 그 영역의 페인트를 얻어 배열에 넣는다.
3. **리프와 영역의 대응.** 각 영역의 페인트를 `AVPaintEnumerate::addleafpaint`로 펼친다. 위에서부터 `AVNode::opacityType(node, session)`을 부르고 결과가 1이면 멈춘다. 멈추기 전까지 만난 노드를 두 대응표(`this+0x90`, `this+0xc8`)에 등록하고 `AVLeafToStack::AddStack`으로 그 영역의 스택을 노드에 붙인다. 채움 서버의 유형이 1이나 2인 노드와 세션 flags의 `0x408` 비트가 켜진 경우는 `this+0xc8` 대응표에 따로 등록한다.
4. **경로 합치기.** `this+0xc8` 대응표의 각 노드에 대해 다음을 한다.
   - 스택이 없으면 노드 `+0x10`의 `0x40` 비트를 켠다.
   - 각 스택마다 `AVPMManager::getAtomicRegionPath`로 경로를 얻고 경로의 함수 표 11번 결과를 누적한다.
   - 다음 셋 중 하나라도 참이면 그 경로들을 `AVArrayPath::beginCompoundPath`로 하나의 합성 경로로 묶는다. 세션 flags의 `0x408` 비트가 켜져 있다. `session+0x4c`가 0이다. 누적값이 `session+0x4c` 이하이다.
   - 채움 서버의 유형이 2(이미지)이면 이미지 행렬의 역행렬을 구하고 `RasterPort::GetSmallestVImageBBox`로 이미지의 경계를 구한다. 앞서 구한 경계와 다르면 노드 `+0x10`의 `0x80` 비트를 켠다.
   - 합성 경로를 노드의 `+0x40`(클립 경로)에 넣는다. 조건을 만족하지 않으면 경로들을 합치지 않고 영역별로 남긴다.
5. `freeReclipMap()`을 부르고 영역 수를 돌려준다.

**`session+0x4c`의 쓰임.** 리프가 여러 원자 영역에 걸쳐 있을 때 영역 경로들을 하나로 합칠지 정하는 복잡도 한도다. 누적값은 경로의 함수 표 11번 결과의 합이다.

**아직 모르는 것.** `AVPMManager`가 경로들을 어떻게 영역으로 나누는지. 페인트 플래그 `0x200`과 `0x400`의 이름. 경로의 함수 표 11번이 무엇을 돌려주는지(경로의 점 수로 보인다).

### 6.15 `AVRasterizer::rasterizeComplexityRegion`: 복잡 영역 래스터화 (본문 정독)

`rasterizeComplexityRegion(clipPath, hash, optimizer, progress, b, rect)`(9,077B)는 파일로 내보내 읽었다. 앞부분은 정독했고 뒤부분은 호출 흐름만 확인했다.

**비용과 예산.** `AVHash2D::getCellBounds(hash)`로 격자 한 칸의 크기를 얻는다. 칸의 픽셀 넓이는 `가로 × 세로 × (dpi / 72.0)²`이다. `dpi`는 `session+0x28`이다. 칸당 비용은 이 넓이에 5를 곱하고 올림한 값이다. 타일이 쓸 수 있는 칸 수는 다음과 같다.

- 칸당 비용이 `session+0x50`보다 크면 1이다.
- 아니면 `session+0x50 / 칸당 비용`이다.

즉 최대 이미지 크기(바이트)를 픽셀당 5바이트로 나눈 만큼의 픽셀을 한 타일에 쓸 수 있다.

**반복.** `AVHash2D::getNumComplexCells(hash)`로 복잡한 칸 수를 얻는다. `AVHash2D::getNextTile(hash, …, 최대 칸 수)`가 타일을 돌려주는 동안 다음을 반복한다. 타일이 없으면 끝낸다.

1. 진행률에 "Flattening" 7단계로 처리한 칸 수의 비율을 보낸다.
2. `AVPlatesCollector(tree, session, 타일 사각형)`으로 그 타일과 관련된 판의 목록을 만든다. 판 목록이 비어 있으면 다음 타일로 넘어간다.
3. 클립 경로(`clipPath`)가 있고 `b`가 참이면 `AVPMPathMerger`로 타일 사각형 경로와 클립 경로를 합친다. 합친 경로가 그 타일의 그리기 영역이 된다.

**출력 방식.** 세션 flags의 `0x1000` 비트에 따라 다르다.

| `0x1000` 비트 | 출력                                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 꺼짐          | 타일 경로를 `getFlattenedRasterColor`가 돌려준 페인트 서버로 채운다. `AVColorServer::newServer`와 `AVDrawStreamObject`로 벡터 채움을 낸다 |
| 켜짐          | `AVTreeNodeDumperForComplexityRegion::dump`를 부른 뒤 타일을 이미지로 만든다                                                              |

**이미지 방식의 크기.** 타일 사각형을 `dpi / 72.0` 배율로 곱한다. 최솟값은 내림하고 최댓값은 올림한다. 각 변을 1픽셀씩 넓힌 정수 사각형이 이미지의 크기다. 색 공간마다 `agm::Image`와 `ImagePaintServer`를 만들어 내보낸다.

**구현과의 대응.** 내 구현은 복잡 영역 타일을 항상 래스터 이미지로 만든다. 바이너리는 설정에 따라 타일을 평평한 색으로 채우거나 이미지로 만든다. 내 구현에는 평평한 색 방식에 대응하는 것이 없다.

**아직 모르는 것.** `getFlattenedRasterColor`가 색을 어떻게 정하는지. `b` 인자의 정확한 의미(6.9절의 경로 B에서는 참, 경로 C에서는 거짓으로 넘어온다).

**`getRasterizedTextMask(node, session)`(1,444B).**

- 색 공간은 `agm::ColorSpace::Create`로 만든다. 이 호출의 인자는 `0, 0, 1, 0, 0`이다.
- 영역은 노드의 함수 표 10번이 돌려주는 경계 사각형이다.
- `session+0x50`이 `올림(가로 × 세로 × (dpi / 72)² × 5.0)`보다 작으면 "너무 큼" 플래그를 1로 한다. `dpi`는 `session+0x28`이다.
- `getFlattenedRasterColor`에 이유 값 3을 넘겨 부른다. 결과를 `AVRasterAlphaServer`로 감싸 돌려준다.

**`getRasterizedAlphaPattern(rect, session, regionDepth, path, gstateOptions, alphaServer)`(2,512B).**

- 영역 깊이 구조의 `+0x18`이 1이면 경계를 `RasterPort::GetSmallestVImageBBox`로 정수 사각형으로 바꾼다. 한쪽 길이가 0이면 1을 더한다.
- 색 공간은 `AVPatternAlphaServer::getBackground()`가 돌려주는 색 서버의 것이다.
- `AVAlphaMaskImageOp`를 만들어 넘긴다.
- `getFlattenedRasterColor`에 이유 값 4를 넘겨 부른다. 결과를 `AVRasterAlphaServer`로 감싸 돌려준다.

**`getFlattenedRasterColor(…)`(8,079B).** 호출 흐름만 확인했다. `AVTreeCompositeVisitor`로 영역을 합성한다. 색 공간마다 `agm::Image`와 `ImagePaintServer`를 만든다. `CompositePaintServer::AppendPaintServer`로 그 결과를 하나의 페인트 서버로 묶는다. N채널 색 공간은 `ColorSpaceNChannel::Create`로 만든다.

**픽셀당 비용.** 픽셀당 5바이트라는 기준이 세 곳에서 같다. `rasterizeComplexityRegion`의 칸당 비용, `getRasterizedTextMask`의 "너무 큼" 판정, 그리고 6.4절의 `rasterizeAtomicRegion`이다.

**아직 모르는 것.** `getFlattenedRasterColor`와 `getConstFlattenedColor`의 내부(영역 합성의 세부). 이유 값 3과 4의 이름. 색이 단순 평균이 아니라 영역을 합성한 결과라는 것은 6.24절에서 확정했다.

### 6.16 블렌드 식과 ISO 32000-1 표 136의 대조 (본문 정독)

**읽은 함수.** `BlendRow<모드, 1, float, CCTraitsBRVFloat>` 템플릿의 `ADD` 계열 17종과 `BlendRow<모드, 1, unsigned_char, CCTraitsBRVUns8>`의 `ADD` 11종, `SUB` 9종. `rea_decompile_all`로 `0x212f00`~`0x219400` 구간의 함수 58개를 내보내고, 1채널 버전 37개의 본문을 한 파일로 모아 읽었다. `BlendRowPlanar` 계열과 `BlendRowPreMultiply` 계열은 읽지 않았다.

**공통 틀.** 모든 템플릿이 픽셀마다 같은 순서를 따른다.

1. **배경 값 `Cb`.** 셋째 인자가 가리키는 행에서 읽는다.
2. **원본 색 `Cs`.** 첫째 인자의 행에서 읽는다. 첫째 인자의 행이 결과가 저장되는 행이기도 하다.
3. **원본 알파 `α`.** 여섯째 인자의 행에서 읽는다. 다섯째 인자의 행이 있으면 마스크 알파와 `α = 1 − (1 − α₁)(1 − α₂)`로 합친다.
4. **블렌드 결과 `B`.** `α`가 0이 아니면 모드의 식으로 계산하고 0이면 `Cs`를 그대로 쓴다.
5. **결과.** `α`가 1이 아니면 `Cs + α × (B − Cs)`를, 1이면 `B`를 저장한다.

`Cs`와 `Cb`의 역할은 `HardLight`와 `Overlay`의 분기 조건으로 정했다. `HardLight`는 첫째 인자의 값이 0.5 이하인지 검사하고, `Overlay`는 셋째 인자의 값이 0.5 이하인지 검사한다.

**피연산자가 1채널 float일 때의 `ADD` 계열 식과 규격의 대조.** 규격은 ISO 32000-1:2008 표 136이다. 규격의 `cb`, `cs`는 아래의 `Cb`, `Cs`에 해당한다.

| 모드       | 표 136                                                                                        | 바이너리                                                                                      | 결과 |
| ---------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---- |
| Multiply   | `cb × cs`                                                                                     | `Cb × Cs`                                                                                     | 일치 |
| Screen     | `cb + cs − cb × cs`                                                                           | `Cb + Cs − Cb × Cs`                                                                           | 일치 |
| Overlay    | `HardLight(cs, cb)`                                                                           | `Cb ≤ 0.5`이면 `2 × Cs × Cb`, 아니면 `2 × Cs + 2 × Cb − 2 × Cs × Cb − 1`                      | 일치 |
| Darken     | `min(cb, cs)`                                                                                 | `min(Cb, Cs)`                                                                                 | 일치 |
| Lighten    | `max(cb, cs)`                                                                                 | `max(Cb, Cs)`                                                                                 | 일치 |
| ColorDodge | `cs < 1`이면 `min(1, cb / (1 − cs))`, `cs = 1`이면 1                                          | `Cb = 0`이면 0, `Cb ≥ 1 − Cs`이면 1, 아니면 `Cb / (1 − Cs)`                                   | 일치 |
| ColorBurn  | `cs > 0`이면 `1 − min(1, (1 − cb) / cs)`, `cs = 0`이면 0                                      | `1 − Cb = 0`이면 1, `1 − Cb ≥ Cs`이면 0, 아니면 `1 − (1 − Cb) / Cs`                           | 일치 |
| HardLight  | `cs ≤ 0.5`이면 `Multiply(cb, 2 × cs)`, 아니면 `Screen(cb, 2 × cs − 1)`                        | `Cs ≤ 0.5`이면 `2 × Cs × Cb`, 아니면 `Screen(Cb, 2 × Cs − 1)`                                 | 일치 |
| SoftLight  | `cs ≤ 0.5`이면 `cb − (1 − 2 × cs) × cb × (1 − cb)`, 아니면 `cb + (2 × cs − 1) × (D(cb) − cb)` | `Cs ≤ 0.5`이면 `Cb − (1 − 2 × Cs) × Cb × (1 − Cb)`, 아니면 `Cb + (2 × Cs − 1) × (D(Cb) − Cb)` | 일치 |
| Difference | `cb − cs` (절댓값)                                                                            | `\|Cs − Cb\|`                                                                                 | 일치 |
| Exclusion  | `cb + cs − 2 × cb × cs`                                                                       | `Cs + Cb − 2 × Cb × Cs`                                                                       | 일치 |

**SoftLight의 보조 함수.** 규격의 `D(x)`는 `x ≤ 0.25`이면 `((16x − 12)x + 4)x`이고 아니면 `√x`이다. 바이너리는 같은 식을 쓰고 `D(x) − x`의 값을 `DodgeDeltaFloat` 표에 4096칸으로 저장한다. 표의 인덱스는 `x × 4095 + 0.5`를 내림한 값이다.

**표 136에 없는 모드.** 바이너리에는 다음 모드의 식도 있다. 규격의 표에는 없으므로 대조할 수 없다.

| 모드        | 바이너리의 식                                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| LinearDodge | `Cb + Cs`                                                                                                |
| LinearBurn  | `Cb + Cs − 1`을 0에서 자른 값                                                                            |
| LinearLight | `2 × Cs + Cb − 1`                                                                                        |
| VividLight  | `Cs > 0.5`이면 `Cb / (2 × (1 − Cs))`의 ColorDodge 꼴, 아니면 `1 − (1 − Cb) / (2 × Cs)`의 ColorBurn 꼴    |
| PinLight    | `Cs ≥ 0.5`이면 `max(Cb, 2 × Cs − 1)`, 아니면 `min(Cb, 2 × Cs)`                                           |
| HardMix     | `Cb > (1 − Cs) × 0.99999`이면 `(Cb − (1 − Cs) × 0.99999) / 1.001358e-05`를 0에서 1까지 자른 값, 아니면 0 |

**정수 버전.** `unsigned_char` 버전은 같은 식을 정수로 계산한다. `x × y / 255`는 `gMul8x8Div255Table[x + y × 256]` 표로 구하고, `1 − x`는 비트 반전으로 구한다. SoftLight는 정수용 `DodgeDelta` 표를 쓴다. `unsigned_short` 버전은 읽지 않았다.

**`SUB` 계열.** 감산 색 공간의 값을 그대로 쓴다. 규격 11.3.4는 감산 색 공간의 값을 1에서 뺀 뒤 계산하라고 정한다. `SUB` 템플릿은 그 보완을 이미 한 상태의 값에 대해 계산한다.

| 모드                          | `SUB` 템플릿의 식 (`a`는 배경, `b`는 원본) | 대응하는 `ADD` 모드 |
| ----------------------------- | ------------------------------------------ | ------------------- |
| Multiply                      | `a × b / 255`                              | Multiply            |
| Screen                        | `a + b − a × b / 255`                      | Screen              |
| Darken                        | `max(a, b)`                                | Lighten             |
| Lighten                       | `min(a, b)`                                | Darken              |
| ColorDodge                    | `ADD`의 ColorBurn 식                       | ColorBurn           |
| ColorBurn                     | `ADD`의 ColorDodge 식                      | ColorDodge          |
| HardLight, Overlay, SoftLight | `ADD`와 같은 구조의 정수식                 | 같은 모드           |

**구현에 쓸 수 있는 기준.** 내 구현은 블렌드를 직접 계산하지 않고 pdfium에 맡긴다. pdfium이 표 136과 같은 식을 쓰는지는 이 문서의 범위 밖이다.

**아직 모르는 것.** `BlendRowPlanar`과 `BlendRowPreMultiply`가 첫째 인자와 무엇이 다른지. `unsigned_short` 버전의 자릿수 처리. (비분리 블렌드 모드 Hue/Saturation/Color/Luminosity의 구현 위치는 §6.27에서 해소 — `BlendOneColor`의 `case 0xc`~`0xf` 분기가 `*BlendRowHue`/`*BlendRowSaturation`/`*BlendRowColor`/`*BlendRowLuminosity`로 분배한다.)

### 6.17 `AVAGMColorCompositor`: 합성기 (본문 정독)

읽은 함수: 생성자, `init`, `PushState`, `PopState`, `Composite`, `BlendModeIsWhitePreserving`, `getResult`, `CompositorState::init`.

**상태.** `CompositorState`에 다음이 들어 있다. 색 공간(`+0x0`), N채널 색 공간(`+0x8`), 두 플래그(`+0x98`, `+0x99`), 색 버퍼 두 개(`+0x9a`~`+0xb2`, `+0xba`~`+0xd2`), 알파 값 세 바이트(`+0xe1`, `+0xe2`, `+0xe3`). 합성기는 `CompositorState`의 스택을 `+0x18`에 두고 현재 상태를 `+0x10`에 둔다.

- `PushState()`(206B). 현재 상태를 복사한 새 상태를 만들어 스택에 넣는다.
- `PopState()`(188B). 스택 맨 위의 상태를 꺼내고 해제한다. 현재 상태를 그 아래 상태로 바꾼다.
- `CompositorState::init(colorSpace, nchannel, flags)`(465B). 색 공간과 N채널 색 공간을 저장하고 플래그의 비트 0과 비트 1을 `+0x98`과 `+0x99`에 넣는다. 색 버퍼를 0으로 지운다. 2.5.3절에 따르면 비트 0은 격리(`isolated`) 플래그이고 비트 1은 녹아웃(`knockout`) 플래그다.
- `AVAGMColorCompositor::init(colorSpace, port, flag)`(394B). 포트의 인스턴스를 얻는다. `flag`가 거짓이면 색 공간 이름이 `"All"`일 때 `GetNChannelAllCs`를, 아니면 포트의 함수 표 7번을 써서 상태를 초기화한다. 특수색 색 공간이면 `+0x8`에 1을 넣는다.

**`Composite(color, shapeAlpha, opacityAlpha, blendMode, isolated, colorState, b)`(1,024B).**

1. **특수색의 블렌드 제한.** 색 공간이 특수색이면(`+0x8`이 1) 블렌드 모드를 바꾼다. 모드 값에서 3을 뺀 값이 0부터 12 사이이고 `0x1e21`의 해당 비트가 0이면 보통 모드(0)로 바꾼다. `0x1e21`에서 켜진 비트는 0, 5, 9, 11, 12 다섯 개다.
2. **오버프린트.** `isolated`가 참이고 `b`가 참이거나 `colorState+0x218`이 0이면 `BlendOneOverprint`를 부른다.
3. **블렌드.** 모드가 0이 아니면 `BlendOneColor`를 부른다. 모드 값이 2나 4이면 추가 인자로 참을 넘긴다.
4. **알파 누적.** 상태의 알파 세 바이트를 갱신한다. 계산에는 `gMul8x8Div255Table`과 `1 − x`의 비트 반전을 쓴다.
5. **색 누적.** 상태의 `+0xba` 버퍼에 색를 더한다. `+0x99`가 0이면 `이전 색 × (1 − a) + 새 색 × a`를 8비트로 반올림해 넣는다. `a`는 `gDiv8x8Mul255Table`에서 얻는다. 아니면 `shapeAlpha`와 `opacityAlpha`를 따로 쓰는 다른 식으로 넣는다.

**`BlendModeIsWhitePreserving(mode)`(20B).** 모드 값이 0, 1, 2, 4, 5, 6, 7, 9, 10, 11이거나 16 이상이면 참이다. 마스크는 `0xef7`이다.

**`getResult(float* out, float& alpha)`(399B).** `alpha`는 상태 `+0xe1`의 값을 255로 나눈 것이다. `out[i]`는 색 버퍼 `+0xba + i`의 값을 255로 나눈 것이다. `i`는 0부터 색 공간의 채널 수까지다.

**구현에 쓸 수 있는 기준.** 합성 결과는 8비트 정수로 누적된다. 내 구현이 pdfium에 맡기는 합성도 8비트로 계산하는지는 이 문서의 범위 밖이다.

**해소됨(2026-12-26).** `AGMBlendingMode` 값 대응(§6.27), `BlendOneOverprint`·`BlendOneColor`(§6.27), `openAlphaGroup`·`closeAlphaGroup`·`addObject`(§6.30) 모두 본문 정독으로 마무리됐다. 이 절에 미규명 항목은 남지 않는다.

### 6.18 실험: 픽스처 세 가지 추가와 가장자리 차이의 원인

**추가한 픽스처.** `test/gen-fixtures.py`에 세 파일을 추가했다.

| 파일           | 내용                                                           |
| -------------- | -------------------------------------------------------------- |
| `text.pdf`     | 반투명하게 그린 글자(`Helvetica` 72pt)와 반투명한 선           |
| `gradient.pdf` | 빨강에서 파랑으로 가는 반투명한 축 방향 음영(`/ShadingType 2`) |
| `blend.pdf`    | 불투명한 두 사각형. 둘째를 `/BM /Multiply`로 그림              |

**실험 결과.** `flatten-pdf flatten … 150`으로 평탄화한 뒤 150dpi로 렌더해 비교했다. `render`는 dpi 인자를 받지 않고 항상 150dpi로 렌더한다.

| 픽스처         | 탐지 결과                                       | 평탄화 결과 | 다른 픽셀 수 | 최대 차이 | 타일 수 |
| -------------- | ----------------------------------------------- | ----------- | ------------ | --------- | ------- |
| `text.pdf`     | 글자와 선 모두 `transparency=yes`, `fill_a=128` | 이미지 2개  | 4,806        | 125       | 2       |
| `gradient.pdf` | `type=shading`, `transparency=yes`              | 이미지 1개  | 0            | 1         | 15      |
| `blend.pdf`    | 둘째 사각형이 `transparency=yes`                | 이미지 1개  | 625          | 249       | 1       |

`gradient.pdf`는 임계값을 400으로 낮추면 타일이 19,557개로 나뉜다. 세 경우 모두 차이는 도형의 가장자리에서만 난다. 글자는 글리프 윤곽의 경계, `blend.pdf`는 윗변 한 줄에서 차이가 났다.

**페이지 단위 판정의 오류와 수정.** 실험 중에 내 구현의 오류를 찾았다. 페이지 단위 `has_transparency`는 pdfium의 `FPDFPage_HasTransparency`만으로 정했는데, 이 함수는 확장 그래픽 상태로 지정한 상수 알파(`/ca`, `/CA`)를 반투명성으로 보지 않는다. 반투명 객체가 있어도 페이지가 `has_transparency=no`로 보고됐다. `transparency.cpp`에서 객체 단위 판정을 모아 페이지 판정에 더하도록 고쳤다. 고친 뒤 `transparent.pdf`와 `blend.pdf`는 `yes`, `opaque.pdf`는 `no`로 나온다.

**`separated.pdf`에서 한쪽 사각형에만 차이가 나는 원인.** 사각형 하나만 넣은 PDF를 여러 위치로 옮겨 같은 방법으로 비교했다.

| 왼쪽·아래 좌표(pt)                | 왼쪽 변의 픽셀 좌표(150dpi)        | 차이가 나는 변      |
| --------------------------------- | ---------------------------------- | ------------------- |
| (50, 50)                          | 104.167                            | 없음                |
| (300, 50)                         | 625.0                              | 없음                |
| (50.4, 50)과 (50, 50.4)           | 105.0과 104.167                    | 없음                |
| (100, 50), (150, 50), (450, 50)   | 208.333, 312.5, 937.5              | 왼쪽 변과 오른쪽 변 |
| (50, 450), (300, 450), (450, 450) | 왼쪽은 104.167~937.5, 아래는 937.5 | 아랫변과 윗변       |

차이가 나는 픽셀은 타일 이미지의 첫 행과 첫 열이다. 폭은 1픽셀이고 오른쪽 변과 아랫변에는 나타나지 않는다.

**원인.** `flatten.cpp`는 두 기준을 섞어 쓴다.

- **잘라 낼 때.** 타일의 픽셀 사각형을 `round(좌표 × 배율)`로 정한다.
- **배치할 때.** 잘라 낸 이미지를 반올림하지 않은 타일의 페이지 좌표에 맞춰 늘린다.

두 기준이 어긋나는 축에서 잘라 낸 이미지의 첫 행이나 첫 열이 원본의 가장자리 픽셀과 달라진다. (50, 50)과 (300, 50)에서는 두 기준이 같은 픽셀을 고르므로 차이가 없다.

**권장 수정(2026-12-26 적용).** 6.12절과 6.15절에서 읽은 바이너리는 래스터 영역을 정수 픽셀 사각형으로 바꾸고 각 변을 1픽셀 넓힌다. 내 구현이 같은 방식을 따르면 두 기준이 일치한다. 타일의 픽셀 사각형을 `floor(최솟값)`과 `ceil(최댓값)`으로 정하고, 각 변을 1픽셀 넓히고, 그 픽셀 사각형에 맞춰 이미지를 배치하면 된다. **`src/flatten.cpp`의 `CropTiles`에 적용했다** — 외형 검사에서 가장자리 차이가 사라져 전 픽스처 `changed=0`(§7.3).

**아직 모르는 것.** 오른쪽 변과 아랫변에서만 차이가 나지 않는 비대칭의 정확한 픽셀 단위 유도. 보간이 일어난다는 근본 원인은 6.19절에서 소스로 확인했다.

### 6.19 pdfium 소스로 확인한 것 (2026-12-25)

pdfium 소스(`chromium/pdfium`, main)에서 해당 파일을 내려받아 확인했다. 사용하는 vendor 버전은 162.0.8230.0이지만, 이 함수들은 안정적이다.

**`FPDFPage_HasTransparency(page)`는 `pPage->BackgroundAlphaNeeded()`를 돌려준다.** `BackgroundAlphaNeeded()`는 `CPDF_PageObjectHolder`의 `background_alpha_needed_` 플래그를 읽는 함수다. 이 플래그는 페이지가 투명도 그룹일 때(`/Group`의 `/S /Transparency`나 `/I`) 켜진다. 객체의 상수 알파(`/ca`, `/CA`)와는 무관하다. 그래서 반투명 사각형만 있는 페이지에서 `has_transparency=no`가 나왔다. 6.18절의 탐지 수정이 옳았다.

**`FPDFPageObj_HasTransparency(obj)`는 다음을 검사한다.** 순서대로 하나라도 참이면 참이다.

1. 블렌드 모드가 `Normal`이 아니다.
2. 소프트 마스크가 있다.
3. 채움 알파가 1.0이 아니다.
4. 경로 객체이고 획 알파가 1.0이 아니다.
5. 폼 객체이고 그룹 또는 격리 플래그가 있다.

**이미지 확대·축소(`CStretchEngine`).** 축소(대상이 원본보다 작음)는 영역 평균(박스 필터), 확대는 쌍선형 보간이다. 계산에서 원본 픽셀 위치는 원본 범위(`src_min`, `src_max`)로 잘린다. 배율이 정확히 1이고 정수 격자에 맞으면 각 대상 픽셀이 원본 한 픽셀과 1:1로 대응해 보간이 일어나지 않는다.

**가장자리 차이의 확정 원인.** 내 `FlattenPage`는 32비트 알파 비트맵으로 타일을 잘라 이미지 객체로 넣는다. pdfium은 알파가 있는 이미지를 `StretchTo` + `CompositeDIBitmap`으로 그린다. 이미지 객체를 소수점 페이지 좌표에 놓으면 대상 픽셀 수가 원본 픽셀 수와 달라져 배율이 1이 아니게 되고, 보간이 가장자리의 앤티앨리어싱 픽셀을 바꾼다. 6.18절의 권장 수정(타일을 정수 픽셀 사각형으로 맞추고 1픽셀 여유)이 이 보간을 없애는 방법이다.

### 6.20 SDK의 클라이언트 코드: 설정 매핑과 구동 (본문 정독)

읽은 파일: `libDL210pdfl.so`의 `FlattenerSettingsFromParams`, `RemoveTransparency`. `PDFlattenRec`의 필드 이름은 Adobe의 공개 PDFL SDK 문서와 샘플(`FlattenPDF.cpp`)에서 확인했다.

**`FlattenerSettingsFromParams(rec, quality)`(0x2d8800).** Acrobat의 `PDFlattenRec`을 AGM의 `CAGMFlatteningSettings`로 바꾼다.

1. `CAGMFlatteningSettings(flags, internalDPI, externalDPI, 2.0, pathDPI, 36.0, 0)`를 만든다. 6.7절의 `AVFlatSettings` 생성자와 인자 순서가 같다.
   - **`flags`.** `rec`의 불리언 필드가 만든다. `clipComplexRegions`(+0xc), `strokeToFill`(+0xe), `useTextOutlines`(+0x10), `preserveOverprint`(+0x12), `+0x30`가 각각 비트를 켠다. `quality`가 0이면 비트 `0x40`도 켠다.
   - **래스터 해상도.** `internalDPI`(+0x18)와 `externalDPI`(+0x1c)가 `setRasterDPIs`로 간다.
   - **격자 셀 계수는 상수다.** `2.0`은 복잡 영역 격자(셀 36 단위), `36.0`은 알파 영역 격자(셀 2 단위)다. 사용자가 바꾸지 못한다.
   - **`pathDPI`(+0x20)** 는 세션 `+0x20`으로 간다. 베지어 경로를 평탄화할 때 쓰는 해상도다.
   - 마지막 정수 0은 세션 `+0x38`로 간다.
2. `SetUseComplexRegions(use, threshold)`를 부른다. `threshold`는 `quality`에서 나온다.

**투명도 품질(%) → 복잡 영역 임계값.**

| quality 범위 | 임계값                                 |
| ------------ | -------------------------------------- |
| 0~50         | `quality × 5` (0~250)                  |
| 50~75        | `250 + (quality − 50) × 10` (250~500)  |
| 75~99.9      | `500 + (quality − 75) × 20` (500~1000) |
| 99.9~100     | 복잡 영역을 끈다 (`use = false`)       |

세 float의 기본값은 모두 150이다. 품질의 기본값은 100(최고)이다.

**`RemoveTransparency(doc, rec, portOptions, quality, ...)`(0x2d9bf0, 약 14KB).** PDFL 단계의 평탄화 구동이다. 페이지마다 다음을 한다.

1. `PDPageAcquirePDEContent`로 페이지 콘텐츠를 얻는다.
2. `FlattenerSettingsFromParams(rec, quality)`로 설정을 만든다. `quality`가 0이면 기본 경로를 쓴다.
3. `SetMaxFlatteningTime`, `RemakeCSForFlattener`(색 공간 다시 만들기), 색 프로파일 설정을 한다.
4. `CAGMFlatteningPort(settings, colorSpace, null)`를 만들고, 페이지 콘텐츠를 감싼 `CAGMPDFPort`에 `ShowPage`를 부른다.
5. 평탄화된 콘텐츠를 `PDPageSetPDEContent`로 페이지에 되돌려 놓는다.

**타일 출력의 결합 방식(확정).** 평탄화된 출력은 별도의 타일 XObject로 만들지 않는다. `ShowPage`가 복잡 영역의 래스터 타일을 포함한 콘텐츠 스트림을 `CAGMPDFPort`에 그리고, 그 스트림이 페이지의 원래 콘텐츠를 대체한다. 타일 루프(`NextTile` 등)는 이 경로에서 돌지 않는다. `AVAlphaFlattenPortManager`의 타일 매니저(6.10, 6.11)는 따로 존재하며, `PDFlattenRec` 설명대로 자원이 제한된 임베디드 시스템용 타일 평탄화 경로다.

**앞 절의 정정.** 세션 `+0x28`(래스터 dpi)의 실효 기본값은 150이다. 세션 `+0x20`은 `pathDPI`(기본 150)다. 6.12절에 세션 생성자의 초기값 300과 800으로 적은 것은 설정이 덮어쓰기 전의 값이었다.

**`DL210PDFlattener.ppi`(플러그인)의 진입점.**

- `PDDocFlattener(doc, rec, quality, first, last, count*, flags)`는 `PDDocFlattenerEx`로 넘기는 얇은 래퍼다.
- `PDDocFlattenerEx`는 `CheckValidParameterRange`로 값을 검사하고, `PDFlattenerUserParamsRec`를 만들어 `+0x10`에 `transQuality = quality`를 넣은 뒤 `PDDocFlattenerEx3`을 부른다. `PDDocFlattenerEx3`이 pdfl의 `RemoveTransparency`로 이어진다.
- **`CheckValidParameterRange`(유효 범위).** `internalDPI`(+0x18)와 `externalDPI`(+0x1c)는 1~9600, `quality`는 0~100이다. 검사를 통과하면 세 DPI(+0x18, +0x1c, +0x20)를 가장 가까운 정수로 반올림한다.
- **`SetDefaultPDFPortOptions`.** 평탄화 결과 이미지의 압축(색·흑백 압축 방식과 품질)을 정한다. 평탄화 알고리즘과는 별개다.

**완전한 설정 사슬(확정).** `transparencyQuality`(%) → `PDDocFlattener(rec, quality)` → `PDDocFlattenerEx3` → `RemoveTransparency(doc, rec, quality)` → `FlattenerSettingsFromParams(rec, quality)` → `CAGMFlatteningSettings(flags, internalDPI, externalDPI, 2.0, pathDPI, 36.0, 0)` + `SetUseComplexRegions(use, threshold)` → `AVFlatSettings`(6.7) → 세션 필드. 셀 크기 계수 2.0과 36.0은 상수다.

**`libpdfEngine.so`(callas 엔진).** 스트립되어 있어 심볼이 없다. 문자열로 `transparencyQuality`, `gradientResolution`, `bitmapResolution`, `flattentransparency` 필드가 있는 것이 확인된다. 엔진은 Acrobat 방식의 플러그인 로더로 `DL210PDFlattener.ppi`(식별자 `ADBE:PDFlattener`)를 불러서, `PlugInMain` → `ProvidePDFlattenerHFT`가 내놓는 `PDFlattenerHFT`의 `PDDocFlattener`와 `PDFlattenerConvert`를 부른다.

**callas의 공개 설정과의 대응.** callas API는 `transparencyQuality`(%), `gradientResolution`(ppi), `bitmapResolution`(ppi)을 노출한다. `transparencyQuality`는 품질 float으로, `gradientResolution`과 `bitmapResolution`은 rec의 DPI 필드로 흐른다. callas가 실제로 넣는 기본값은 엔진이 스트립되어 있어 심볼 검색으로는 복원하지 못했다. 정적 분석으로 확정한 값은 Acrobat/AGM 쪽 기본값(DPI 150, 품질 100)이다.

**callas가 실제로 쓰는 평탄화 파라미터(프로파일에서 확정).** SDK의 `var/Profiles/`에 있는 평탄화 프로파일(`.kfpx`)이 `FlattenTransparency` 픽스업의 실제 파라미터를 그대로 담고 있다. 이것이 "callas가 런타임에 넣는 값"의 정답이다.

**callas의 전체 평탄화 파라미터 집합(SDK 헤더에서 확정, 2026-12-25).** 역분석이 아니라 SDK의 공개 헤더가 스스로 정의한다. `include/ptbPrint.h`·`ptbExport.h`·`ptbPrintAPDFL.h`의 `PTB_SaveAsEPS`/`PTB_SaveAsPostScript`/`PTB_PDDocCreateEPS` 등 모든 출력 함수가 **정확히 3개**의 평탄화 파라미터를 노출한다:

```c
PTB_uint16_t transparencyQuality  /*!< Transparency quality in %  */
PTB_uint32_t gradientResolution   /*!< Gradient resolution in ppi  */
PTB_uint32_t bitmapResolution     /*!< Bitmap resolution in ppi   */
```

또 `ptbPDFA.h`는 PDF/A 변환에 `PTB_bool_t flattentransparency`(켜기/끄기, 파라미터 없음) 하나만 노출한다. **즉 callas가 제어하는 평탄화 입력은 (a) 출력 API의 3값(품질 %·그라디언트 ppi·비트맵 ppi), (b) PDF/A의 on/off 부울뿐이다.** `PDFlattenRec`의 나머지 필드(`tilingMode`, `pathDPI`, `tileSizePts`, `maxFltnrImageSize`, `adaptiveThreshold`, `maxPageFlatteningTime`, `permitType3Fonts`, `allowShadingOutput`, `allowLevel3ShadingOutput`, `disableCurveToLineOptmization`, `ignoreOverprint`)는 **callas가 노출하지 않고 APDFL 내장 기본값(6.32)을 그대로 쓴다.** 따라서 이전에 "kfpx에 없는 7개 필드를 디컴파일로 찾아야 한다"고 한 것은 잘못된 문제 설정이었다 — 그 필드들은 callas의 입력이 아니라 APDFL의 내장 기본값이기 때문이다.

**실제 엔진 위치(2026-12-25 확정).** 평탄화 브리지 `CalummaLib::CEngine::FlattenTransparencyAPDFL(const CLM_TransparencyFlattener&)`과 `CLM_TransparencyFlattener` 클래스는 **`libpdfEngine_st.so`(111MB, `libDL210pdfl.so` 링크)**에 있다. 샘플이 링크하는 `libpdfEngine.so`→`libpdfEngine_mt.so`(2.6MB)는 이 브리지가 없는 얇은 변형이다. `CLM_TransparencyFlattener`는 callas의 평탄화 파라미터 보관 클래스이고, `FlattenTransparencyAPDFL`이 이를 `PDFlattenerUserParamsRec`(→`PDFlattenRec`+`transQuality`)로 복사해 `PDFlattenerConvertEx2SEL`(APDFL HFT)로 호출한다.

**3값 → `PDFlattenRec` 대응(의미로 확정).** `transparencyQuality` → 품질(0~100, `.ppi`의 `transQuality`), `gradientResolution` → 그라디언트 DPI, `bitmapResolution` → 비트맵 DPI. `FlattenerSettingsFromParams`(6.20)가 읽는 `internalDPI`/`externalDPI`가 이 둘을 받는다. 정확히 어느 필드(내부/외부)에 할당되는지는 의미(비트맵=고해상도 내부, 그라디언트=저해상도)로는 확정되지만 바이트 수준으로는 확인하지 않았다(111MB `_st.so`의 Ghidra 분석이 OOM으로 중단).

| 프리셋                                                     | 품질(벡터 보존 %) | LineArt/Text(ppi) | Gradient/Mesh(ppi) | 텍스트 외곽선 | 획 외곽선 | 복잡 영역 클립 | 오버프린트 보존 | 압축 |
| ---------------------------------------------------------- | ----------------- | ----------------- | ------------------ | ------------- | --------- | -------------- | --------------- | ---- |
| `Flatten transparency (high resolution)`                   | 100               | 1200              | 300                | 0(끔)         | 0(끔)     | 1(켬)          | 1(켬)           | JPEG |
| `Compatible with PDF 1.3`                                  | 100               | 1200              | 300                | 0             | 0         | 1              | 1               | JPEG |
| `Convert to PDFA-1b`                                       | 100               | 1200              | 300                | 0             | 0         | 1              | 1               | JPEG |
| `…convert to CMYK and flatten transparency`(프로세스 플랜) | 75                | 300               | 150                | 0             | 1         | 1              | 1               | JPEG |

파라미터 순서(픽스업 `fparam[0..9]`)는 `품질, LineArt/Text DPI, Gradient/Mesh DPI, 텍스트 외곽선, 획 외곽선, 복잡 영역 클립, 오버프린트 보존, (기타), (기타), 압축`이다. 이는 `PDFlattenRec`의 `quality`/`internalDPI`(LineArt/Text, 1~9600)/`gradientResolution`(Gradient/Mesh)/`useTextOutlines`/`strokeToFill`/`clipComplexRegions`/`preserveOverprint`와 정확히 대응한다. **즉 고해상도 프리셋은 품질 100·LineArt/Text 1200 ppi·Gradient/Mesh 300 ppi**이고, CMYK 변환 플랜은 품질 75·300/150 ppi다. 6.32의 공식 APDFL 스펙(LineArt/Text 1~9600 권장 600~1200, Gradient/Mesh 권장 150~300)과도 일치한다.

### 6.21 비분리 블렌드 모드 (본문 정독)

읽은 함수: `RGBBlendRowHue`, `RGBBlendRowSaturation`, `RGBBlendRowColor`, `RGBBlendRowLuminosity`의 float 3채널 버전. `CMYKBlendRow*` 계열은 정수 버전이다.

**공통 틀.** 분리 가능 블렌드(6.16)와 같다. 결과는 `Cs + α × (B − Cs)`다. `B`가 비분리 모드의 결과다.

**보조 함수.** ISO 32000-1 표 137과 같은 함수를 쓴다. `Lum(C) = 0.11×B + 0.3×R + 0.59×G`, `ClipColor`, `SetSat`, `SetLum`이다. 디컴파일 결과에 계수 0.11, 0.3, 0.59가 그대로 보인다.

| 모드       | 바이너리의 식                          | 표 137 | 결과 |
| ---------- | -------------------------------------- | ------ | ---- |
| Hue        | `SetLum(SetSat(Cs, Sat(Cb)), Lum(Cb))` | 같음   | 일치 |
| Saturation | `SetLum(SetSat(Cb, Sat(Cs)), Lum(Cb))` | 같음   | 일치 |
| Color      | `SetLum(Cs, Lum(Cb))`                  | 같음   | 일치 |
| Luminosity | `SetLum(Cb, Lum(Cs))`                  | 같음   | 일치 |

`ClipColor`의 두 가지 경우(최솟값 < 0, 최댓값 > 1)와 `SetSat`의 최소·중간·최대 재배치도 표 137과 같다.

**CMYK.** `CMYKBlendRowHue`, `CMYKBlendRowSaturation`, `CMYKBlendRowColor`, `CMYKBlendRowLuminosity`(정수 버전)가 따로 있다. ISO 11.3.5에 따라 C·M·Y를 보완해 RGB로 바꾸어 위 식을 적용하고 되돌린다. `CMYKBlendRowColor`를 읽어 C·M·Y에 `^ 0xff`(보완)을 적용하고, `Lum`을 고정소수점 `0x70a`(0.11)·`0x25c3`(0.59)·`0x1333`(0.3)으로 계산하는 것을 확인했다. K는 Hue·Saturation·Color에서 배경의 K를, Luminosity에서 원본의 K를 쓴다.

### 6.22 포트 필드는 세션 필드의 별칭이다 (본문 정독)

`AVAlphaFlattenPort`의 `+0xe8`에 `AVFlattenSession`이 그대로 들어 있다. 그래서 앞 절에서 `port+N`이라 적은 필드는 세션의 `N − 0xe8` 필드다.

| 포트     | 세션    | 의미                                         |
| -------- | ------- | -------------------------------------------- |
| `+0xec`  | `+0x4`  | 복잡 영역 임계값                             |
| `+0x108` | `+0x20` | `pathDPI`                                    |
| `+0x10c` | `+0x24` | 최소 래스터 dpi                              |
| `+0x114` | `+0x2c` | 글자 옵션 float (`SetTextOptions`의 첫 인자) |
| `+0x124` | `+0x3c` | 최소 획 굵기 (`SetMinimumStrokePath`)        |

`SetTextOptions(float, ushort, ushort)`은 `+0x2c`에 float을, `+0x30`에 두 ushort를 넣는다. `+0x2c`의 기본값은 0이다. 그래서 6.9절의 "`port+0x114`가 0보다 크면 글자를 외곽선으로 바꾼다"는 기본으로 꺼져 있다.

**`initializeMainPort`와 포트 생성자.** `initializeMainPort(colorSpace, rect)`는 `rect`가 정상이면 `+0x40`에 1을, `+0x44`~`+0x50`에 `rect`의 각 변을 0.5씩 넓힌 사각형을 넣는다. 그 뒤 `BasePort::DefinePlate`를 부른다. 이 사각형은 6.9절의 타일 클립 사각형(`+0x140`)과는 다른 "주 포트" 클립이다. 포트 생성자는 `AVGStatePort` 기반에 `AVArtTree`(+0x1b8), 색 변환 캐시 두 개(+0x1f8, +0x208), `+0xf8 = 자기 자신`을 넣고 `initializeMainPort`를 부른다.

### 6.23 세션 flags 비트의 의미 (사용처 종합)

세션의 첫 필드(`+0x0`)는 flags다. 지금까지 읽은 함수에서 각 비트를 읽는 곳을 모았다. `SetFlatteningLevel`이 0x40과 0x20을 켜고, `FlattenerSettingsFromParams`(6.20)가 rec 옵션에서 0x1·0x2·0x4·0x10·0x20·0x40을 만든다.

| 비트       | 읽는 곳에서 본 동작                                                                                       | 근거           |
| ---------- | --------------------------------------------------------------------------------------------------------- | -------------- |
| `0x1`      | rec의 `clipComplexRegions`에서                                                                            | 6.20           |
| `0x2`      | rec의 `strokeToFill`                                                                                      | 6.20           |
| `0x4`      | rec의 `useTextOutlines`                                                                                   | 6.20           |
| `0x8`      | `flatten`에서 켜져 있으면 `flattenConstNChannelRegion`, 꺼져 있으면 `flattenConstRegion`                  | 6.12, 6.8      |
| `0x10`     | `showPage`에서 꺼져 있으면 8종 노드를 추가로 훑는다                                                       | 6.9            |
| `0x20`     | 평탄화 수준 4·5가 켠다. `clipComplexRegions && preserveOverprint`                                         | 6.5, 6.20      |
| `0x40`     | 평탄화 수준 1이 켠다. `showPage` 경로 C(전면 래스터)로 가고 알파 영역 탐색을 건너뛴다. 품질 0일 때도 켠다 | 6.5, 6.9, 6.20 |
| `0x80`     | `flattenRasterRegion`에서 보존할 수 있는 8비트 이미지를 개수에서 뺀다                                     | 6.12           |
| `0x400`    | `_intrinsicOpacityType`에서 읽는다                                                                        | 6.8            |
| `0x408`    | `0x400 \| 0x8`. `AVRasterizer` 생성자와 `makeDatabase`에서 읽는다                                         | 6.9, 6.14      |
| `0x1000`   | `rasterizeComplexityRegion`에서 켜져 있으면 이미지, 꺼져 있으면 평평한 색으로 낸다                        | 6.15, 6.12     |
| `0x2000`   | `flatten`에서 켜져 있으면 바로 `flattenRasterRegion`으로 간다                                             | 6.12           |
| `0x3000`   | `0x1000 \| 0x2000`. `flattenRasterRegion`에서 디스플레이 목록 포트로 이미지를 직접 만든다                 | 6.12           |
| `0x4000`   | `showPage`에서 특수색 목록을 다시 만든다                                                                  | 6.9            |
| `0x80000`  | `showPage`에서 아래 객체·폼 겹침 검사를 추가로 실행한다                                                   | 6.9            |
| `0x100000` | `flattenRasterRegion`에서 필요한 해상도가 한도보다 큰지로 방식을 고른다                                   | 6.12           |

각 비트의 공식 이름은 바이너리에 없다. 위 표의 "동작"은 읽는 함수에서 관찰한 결과다.

### 6.24 일정한 색 영역의 벡터 보존 (본문 정독)

읽은 함수: `AVFlattener::flattenConstRegion`(464B).

`flattenConstRegion`은 일정한 색 영역을 래스터화하지 않고 벡터 채움으로 남긴다. 이것이 평탄화의 "벡터 보존" 본체다.

1. `AVTreeCompositeVisitor(tree, session, false)`로 영역을 합성한다.
2. 색 공간 목록(`this+0x30`)의 각 색 공간마다 `AVTreeCompositeVisitor::getConstFlattenedColor(visitor, colorSpace, bool, &constColorServer, &alpha)`로 영역의 일정한 합성 색을 얻는다. 이 색이 "평평한 색"의 정체다. 단순 평균이 아니라 영역을 합성한 결과다.
3. 특수색이 있으면 `ColorSpaceSeparation`과 `ColorSpaceNChannel::Create`로 N채널 색 공간을 만들고 색 성분을 보존한다.
4. `ConstantPaintServer::Create(colorSpace, color[])`로 일정한 색의 페인트 서버를 만든다. 필요한 경우 `flattenGetPreservedHalftone`으로 망점(`"__XP_AGMFlattener"`)을 보존한다.
5. 색 공간별 결과를 `CompositePaintServer`에 `AppendPaintServer`로 모은다.
6. `AVColorServer::newServer(server, compositePaintServer, session, false, identity)`로 감싼다.
7. 내보낸다. 세션 flags의 `0x408` 비트가 꺼져 있으면 `AVDrawStreamObject::create(객체, server, halftone)`로 벡터 채움을 낸다. 켜져 있으면 `AVConstAlphaServer`(알파 포함)로 감싸서 낸다.

즉 내 구현이 복잡 영역을 이미지로 만드는 것과 달리, 바이너리는 색이 일정한 영역을 그 합성 색의 벡터 채움으로 바꾼다. `getFlattenedRasterColor`(6.15)도 같은 방식으로 영역을 합성해 색을 얻고, 이 색을 평평한 채움에 쓴다.

**아직 읽지 않은 같은 계열.** `flattenConstRegionToOnePaint`(7,024B), `flattenConstNChannelRegion`(4,832B), `flattenSmoothShadedRegion`(6,000B), `flattenSmoothShadedRegionToOnePaint`(4,656B), `AVTreeCompositeVisitor::getConstFlattenedColor`의 내부.

### 6.25 평면 맵: 원자 영역 = 평면 세분화(배열, arrangement) (본문 정독)

읽은 함수: `AVPMManager::addLeaf`(330B), `AVPMManager::addObject`(906B), `AVPMManager::openClip`(398B), `TPlnrMap::CreateRandomAccess`(152B), `TPlnrMap::RandomAccessARColor`(202B), `TPlanarizer::EnterObj`(218B), `TPlnrMap::GeneratePaths`, `TPlnrMap::Flatten`, `TPlnrMap::SplitPaths`(3,691B, 디컴파일 507줄), 그리고 스윕 라인 본체 `TMapSweeper::Sweep`(124줄)·`DoSweep`(48줄)·`CompEvents`·`GetNextEvent`·`AdvanceInputEvent`, `TEdgeDict::InputEvent`·`IntersectionCheck`, `TYRunFactory::GeomToEvents`, `TPlanarizer::MergeMaps`·`MergeMapsInt`·`MergeMaps2`·`EditColorsInt`, `TPlnrMap::MergeToOneMap`.

**핵심 결론.** 원자 영역은 "모든 객체 경로의 교차점에서 쪼갠 평면 세분화(planar subdivision / arrangement)"의 각 면(face)이다. 경로를 객체별로 따로 저장하는 게 아니라, 모든 리프 경로와 클립 경로를 하나의 평면 맵에 더하고, 스윕 라인으로 교차점을 계산해 면으로 나눈다. 각 면은 그 위에 놓인 페인트 스택(색)이 일정한 "원자 영역"이 된다. 6.12·6.14의 "영역별 평탄화 방법 선택"의 입력이 바로 이 면 목록이다.

**계층 구조.**

| 객체                | 역할                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `AVPMManager`       | AV 트리(리프)를 평면 맵에 투영하는 래퍼. 리프의 색/페인트 상태를 색 메서드로 묶어 방문자로 넘긴다 |
| `TPlanarizer`       | 경로 → 이벤트(`TYRunFactory::GeomToEvents`) → `TPlnrMap`(`AppendMap`). 객체 진입의 본체           |
| `TPlnrMap`          | 평면 맵. 영역 연결 리스트(`+0x148`), 무작위 접근 배열(`+0x170`), 영역 수(`+0x178`)                |
| `TMapSweeper`       | 스윕 라인 본체(`Sweep`). `GeneratePaths`가 호출(0x3bf20b → `TMapSweeper::Sweep`)                  |
| `TUserGeometry`     | 경로를 다시 그리는 중간 기하(`NewObject`/`Moveto`/`Lineto`/`GetObj`/`DeleteObj`)                  |
| `TOutputRegMethods` | 영역 열거(`EnumPaths`)와 삭제(`DeleteRegion`)                                                     |

**함수별 정독 결과.**

1. `AVPMManager::addLeaf(node)` — 리프의 경로(`+0x40`)가 비어 있지 않아야 하고, 리프의 색/페인트 상태로 색 메서드 항목을 만든 뒤 `in_RSI->vt[3]()`(가상 함수, `addObject`/`openClip` 계열)을 호출한다.
2. `AVPMManager::addObject(path, colorMethods, …)` — `AVPath`를 평면 맵 기하로 변환한다(`TPlanarizer::StartCompoundPath`/`MoveTo`/`LineTo`/`ClosePath`/`EndCompoundPath`). 경로가 단순 사각형이 아니면 그 bbox를 경계 사각형으로 `MergeMaps`로 더하고, 결과를 `AVPMPath`로 감싼다. → **객체 하나 = 평면 맵에 더해진 하나의 복합 경로.**
3. `AVPMManager::openClip(path, bool)` — 클립 맵을 스택에 push하고 새 `TPlnrMap`을 만들며, 클립 경로를 `AVArrayPathClipConverter::create`(even-odd/winding)로 변환해 방문자로 추가한다.
4. `TPlanarizer::EnterObj` — `StartMap` → `TYRunFactory::GeomToEvents`(기하 → 가장자리 이벤트) → `GetInputGeomMap` → `TPlnrMap::AppendMap`. "객체 진입"은 곧 그 경로의 가장자리 이벤트를 평면 맵에 추가하는 일이다.
5. `TPlnrMap::CreateRandomAccess()` — 영역 연결 리스트(`+0x148`)를 무작위 접근 배열(`+0x170`)로 펼친다. 링크 노드는 `[0]`=다음, `[1]`=색 키. 영역 수를 돌려준다.
6. `TPlnrMap::RandomAccessARColor(i)` — `array[i][8]` = 그 영역의 색(페인트/색 키). `RandomAccessARPaths` 계열이 같은 배열에서 경로를 읽는다.
7. `TPlnrMap::GeneratePaths(…)` — `TMapSweeper::Sweep`(스윕 라인)로 면을 순회하고, `TColorDegenRegions`(색이 퇴화한 영역), `TSortedRegionMethods`, `TUnionMethods`(맵 합집합), `TWalkableOutput`(걸어가며 경로 출력)으로 영역 경로를 만든다. 즉 "면의 경로화".
8. `TPlnrMap::Flatten(…)` — `TCommRegMethods::TakeRegionList`로 영역 목록을 얻고 `TOutputRegMethods::DeleteRegion`으로 순회하며 내보낸다. "평면 맵 → 최종 출력 영역"의 열거.
9. `TPlnrMap::SplitPaths(TSortedRegData *)` — 정렬된 영역 데이터를 받아 `TOutputRegMethods::EnumPaths`로 각 영역의 경로를 열거하고, `TUserGeometry`에 `Moveto`/`Lineto`로 다시 그린 뒤 `GetObj`→`TPlanarizer::EnterObj`로 재진입시킨다. 축 정렬 사각형은 네 꼭짓점의 `Moveto`+`Lineto` 패턴으로 만든다. **"경로의 재분할" = 이미 정렬된 영역들을 다시 기하로 풀어 평면 맵에 재투영하는 일.**

**"원자 영역"의 정의(종합).**

1. 모든 리프 경로 + 클립 경로를 하나의 평면 맵에 더한다(`addLeaf`→`addObject`, `openClip`).
2. 스윕 라인(`GeomToEvents`→`AppendMap`→`Sweep`)이 모든 경로의 교차점을 계산해 면으로 쪼갠다.
3. 각 면은 그 위에 놓인 페인트 스택이 일정한 원자 영역이다.
4. 원자 영역의 색은 `CreateRandomAccess`+`RandomAccessARColor`(=`array[i][8]`), 경로는 `RandomAccessARPaths`로 읽는다.

**스윕 라인 알고리즘(확정: Bentley–Ottmann 계열).** 이 절에서 스윕 본체를 직접 읽어 알고리즘을 확정했다.

1. **기하 → 이벤트.** `TYRunFactory::GeomToEvents(map, geometry, storage)`는 기하를 순회하며(가상 `+0x20`로 윤곽 열거) 각 윤곽을 `PathToYRuns`로 "Y-런"(`TYRun`, 평탄화한 다각선 세그먼트)으로 바꾸고, `TPlanarMap::NewEndPointEvent(map, run)`으로 **세그먼트 끝점 이벤트**를 만든다. 베지어는 `TFlattenedCrv`로 다각선으로 평탄화된다(교차는 선분 교차로 환원).
2. **이벤트 큐.** `TMapSweeper::DoSweep`이 이벤트를 Y 오름차순으로 꺼낸다(`CompEvents` → `TSweepEvent::CompareY`). 이벤트 타입은 시작(좌끝)/끝/교차(0xf) 등이고, 각 이벤트는 자신의 상/하 좌우 모서리(`TopLeftEdge`/`TopRghtEdge`/`BotLeftEdge`/`BotRghtEdge`)를 담는다.
3. **활성 모서리 테이블 = B-트리.** `TEdgeDict::InputEvent`가 이벤트마다 활성 모서리를 유지한다. 활성 테이블은 `BTree::InsertElement(…, CompareEdges, …)`/`GetPrevElement`/`InsertBefore`/`SwapAdjElements`/`RemoveElement`로 관리되는, **X 오름차순 정렬 B-트리**다. 각 활성 모서리 = `TActiveEdge` + `TFlattenedCrv`(평탄화된 세그먼트).
4. **영역 출력.** `TEdgeDict::OutputEvent(event, left, right, …)`가 인접한 두 활성 모서리 사이의 간격(`GetAdjItvl`)을 **하나의 면(원자 영역)으로 출력**한다. 이것이 원자 영역이 만들어지는 정확한 순간이다.
5. **교차 계산.** `TEdgeDict::IntersectionCheck`가 인접 활성 모서리를 검사하고, 종류가 다르면 자유 함수 `::IntersectionCheck`(두 `TFlattenedCrv`의 선분 교차, `IntersectRefine`로 정밀화)로 교차점을 구한다. 교차하면 교차 이벤트(`0xf`)를 이벤트 큐(`TInsertBTree`)에 넣고 두 모서리 순서를 `Swap`으로 바꾼다.
6. **맵 병합.** `TPlanarizer::MergeMaps`/`MergeMapsInt`/`MergeMaps2`는 새 객체를 기존 맵에 넣을 때 **두 맵을 함께 스윕**해 합집합 맵을 만든다(`TMapSweeper::Sweep(map1, map2, …)`). `TSortedRegionMethods`로 정렬 영역을 수집하고, 영역 수가 한도(`this+0xc`, = 6.14의 `session+0x4c`)를 넘으면 `TSizeRegMethods`+`TTinyRegionMerge`로 **작은 영역을 병합**해 수를 줄인다. `EditColorsInt`가 겹치는 영역의 색 메서드를 편집한다.

**정리.** 원자 영역 분할은 곧 **직선 세그먼트 배열의 Bentley–Ottmann 스윕**이다. 곡선을 평탄화한 다각선을 스윕해 교차점에서 쪼개고, 인접 활성 모서리 사이의 각 간격을 면(원자 영역)으로 출력하며, 영역 수가 한도를 넘으면 작은 영역을 병합한다. 이것이 7.3의 "경로를 겹침별 원자 영역으로 나눈다"의 정확한 구현이다.

**구현(2026-12-25).** `test/planar_map.py`가 이 알고리즘을 정확히 구현한다 — 세그먼트 교차(모든 쌍, 스윕과 동일 결과) + **반쪽 모서리(half-edge) 면 추적**(임의 다각형·회전 경로 지원) + **귀 자르기(ear clipping) 내부점**(오목 L자형 면도 정확) + 면별 페인트 스택(non-zero winding + z순서) + 스택 합성(§6.26). 색공간 인식: RGB(3)·CMYK(4, 오버프린트 포함)·DeviceN 특수색(1 tint)을 각각의 공간에서 합성한다(ISO §11.3.4 성분별 블렌딩, 감산 CMYK는 백드롭=0 잉크). `test/flatten_planar.py`가 이를 PDF 벡터 채움(`rg`/`k`/`cs scn`)으로 출력한다. 검증: overlap.pdf(오목 L자형) 렌더 **max_diff=0**, CMYK 오버프린트 겹침 → 파랑 (1,1,0,0), spot.pdf → `/CS1 cs 0.5 scn`(특수색 보존·tint 합성). **비흰색 백드롭도 정확**: 파랑 불투명 + 빨강 반투명 겹침 → 보라 (128,0,128). 이것이 "투명 영역 전부 래스터화" 근사의 근본 해소다.

**교차 계산의 정확한 방식(고정소수점 세분화).** `::IntersectionCheck` → `IntsctCheckGlbs::SubdivIntsct`가 곡선 교차를 계산한다.

1. **경계 상자 거부.** `NoSepation` + `CompXRanges`/`CompYRanges`가 두 곡선의 X/Y 범위가 겹치지 않으면 교차 없음으로 거른다.
2. **재귀 세분화.** 겹치면 `TCompCurve::Split` / `TFlattenedCrv::Refine`로 곡선을 재귀적으로 쪼개 선분 수준으로 내린다. `PolylineIntersect`가 평탄화 선분을 교차 검사한다.
3. **선분 교차 공식.** `SegmentIntersection`/`InfSegIntersection`이 **32.32 고정소수점 정수**로 방향(외적 부호)을 계산한다(좌표는 64비트에 `>>0x20` 분수부, `0x100000000` = 2³² 축척). 부동소수점 오차를 피한 정확한 방향 판정이다.
4. **뉴턴 정밀화.** `IntersectRefine` → `FindBezRoot`가 베지어 근을 뉴턴법으로 좁혀 정확한 교차점을 구한다. `CurvesCoinside`가 겹치는(공선) 곡선을 처리한다.
5. **베지어 평탄화.** `TFlattenedCrv`가 베지어를 다각선으로 평탄화하며, 허용오차는 GState의 flatness에서 온다(`CBezCubicCrv::LogFlatnessStepE`, 적응형).

### 6.26 평평한 색의 유도와 영역 평탄화 계열 (본문 정독)

읽은 함수: `AVTreeCompositeVisitor::getConstFlattenedColor`(0x28e740), `AVRasterizer::getFlattenedRasterColor`(0x27ae20), `AVFlattener::flattenConstRegionToOnePaint`(0x25e910), `AVFlattener::flattenConstNChannelRegion`(0x260480), `AVFlattener::flattenSmoothShadedRegion`(0x25d1a0), `AVFlattener::flattenSmoothShadedRegionToOnePaint`(0x25bb70), `AVAlphaFlattenPort::BuildNChannelCs`(0x23cba0), `AVAlphaFlattenPort::InsertCs`(0x240190).

**"평평한 색"의 정확한 정의(6.24의 내부).** `getConstFlattenedColor(colorSpace, bool isolated, AVConstColorServer&, float&)`:

1. `AVAGMColorCompositor::init(compositor, colorSpace, CAGMFlatteningPort, this[0x28])` — 합성기를 목표 색 공간과 평탄화 포트(`CAGMFlatteningPort`)로 초기화.
2. 가상 호출 `(**(code **)(*this + 0x50))(this)` — 영역의 전체 페인트 스택을 합성기에 합성한다.
3. `AVAGMColorCompositor::getResult(compositor, &색, &알파)` — 합성 결과 `(색, 알파)`를 얻는다.
4. `isolated`가 거짓이면: `setToWhite`로 흰 배경을 만들고 `결과 = 결과 × 알파 + 흰색 × (1 − 알파)`(선형 보간 루프)를 수행한 뒤 `알파 = 1.0`.

즉 **평평한 색 = 영역의 페인트 스택을 그 색 공간으로 전부 합성한 결과를 흰색 배경 위에 불투명하게 내린 값.** 단순 평균이 아니다. `isolated`(격리 그룹)이면 흰색 혼합을 건너뛴다. 이 함수가 6.24의 "영역을 합성한 결과"라는 표현의 정확한 정체다.

**래스터 색.** `getFlattenedRasterColor(...)`는 영역을 디스플레이 리스트 포트로 렌더해 래스터로 만든 뒤 색을 읽는다. `CompositePaintServer`로 영역의 페인트 서버를 묶고, `GetGlobalAGMDisplayListPortInterfaceProcs` + `AVAGMInternalPortAdapter` + `CBIBPositionableStream`으로 실제 렌더를 수행한다. 즉 래스터 경로는 "영역을 한 번 그려서 색을 샘플링"하는 방식이다.

**래스터 출력 색공간은 호출자 결정(2026-12-26 확정).** `getFlattenedRasterColor`의 시그니처는 `AVRasterizer::getFlattenedRasterColor(AVColorSpaceList const&, AVStack<bool> const&, BRVRealCoordRect const&, AVRegionDepth const&, AVDrawer*, AVPtr<AVImageOp> const&, bool&, AGMFlattenRasterReason, AVPlatesMarker const*, AVPath const*, bool)`이다. **첫 인자(`AVColorSpaceList const&`)가 래스터 색을 계산할 목표 색공간 목록**이고, `AVAGMInternalPortAdapter`가 이 목록을 받아 디스플레이 리스트 포트를 목표 색공간으로 초기화한다. **즉 래스터 출력 색공간은 하드코딩된 DeviceRGB가 아니라 호출자(평탄화 파이프라인)가 넘긴 색공간 목록** — CMYK 페이지면 CMYK, 특수색이면 그 목록이다. §8.9.3에서 본 "DeviceRGB 이미지"는 **callas 라이브러리가 아니라 내 pdfium 구현**(`FPDFImageObj_SetBitmap`이 RGB만)의 산물이라는 결론을 다시 확인한다. callas는 래스터 영역도 원본 색 모델을 보존한다.

**이미지 XObject의 색공간 진입점.** 래스터 영역이 실제 이미지로 만들어질 때 `CAGMNewImage::NewImage(CAGMColorSpace const&, BRVIntCoordRect, …)`(0x16e10)가 **첫 인자로 색공간을 받는다**. 즉 평탄화 이미지의 색공간은 `NewImage`에 넘긴 `CAGMColorSpace`(위 `AVColorSpaceList`에서 유래)이고, 최종 PDF의 `/ColorSpace /DeviceCMYK` 직렬화는 이 색공간을 읽는 PDF 라이터(libpdfEngine, 이 라이브러리 밖)가 한다. 이 라이브러리 안에는 DeviceRGB로 고정하는 지점이 없다.

**평탄화 방법 선택(6.12의 세부).** "하나의 페인트 서버로 접기" 계열 네 가지와 래스터화로 나뉜다.

| 함수                                  | 입력                              | 출력                                                                                                                                                                                                                       |
| ------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flattenConstRegionToOnePaint`        | 색이 일정한 영역                  | `ConstantPaintServer` 하나(6.24의 벡터 채움). `getConstFlattenedColorWithExtraInfo`로 색+알파+마커를 얻고, 특수색은 `ColorSpaceSeparation`으로 보존                                                                        |
| `flattenConstNChannelRegion`          | DeviceN(특수색 여러 개) 상수 영역 | 채널마다 `ColorSpaceSeparation` → `ColorSpaceList` → `ColorSpaceNChannel::Create` → `ConstantPaintServer::Create` + `AVConstAlphaServer`. 채널마다 `getConstFlattenedColor`를 호출                                         |
| `flattenSmoothShadedRegionToOnePaint` | 그라디언트 영역(Level-3 셰이딩)   | `ShadingAxialPaintServer`/`ShadingRadialPaintServer`(`GetShadingParameters`). 원래 셰이딩을 벡터로 보존                                                                                                                    |
| `flattenSmoothShadedRegion`           | 그라디언트 영역의 분기자          | 상수면 `AVConstBlender::blend`+`ConstantPaintServer::Create`, 아니면 셰이딩 보존. 여러 페인트는 `CompositePaintServer::AppendPaintServer`로 묶고 망점 `"__XP_AGMFlattener"`. `AVNonConstServerShape`로 판정되면 래스터화로 |

**"ToOnePaint"의 게이트.** `flattenSmoothShadedRegionToOnePaint`는 `AVSmoothShadedShape::isLevel3Shading`을 검사한다. Level-3 셰이딩(PDF 셰이딩 타입 1~3: 축·방사·함수 기반)만 하나의 셰이딩 페인트 서버로 접을 수 있고, 자유형 메시(타입 4~7)는 접지 못해 래스터화로 빠진다(`local_d0 == 0` 분기). 서버를 `AVSmoothShadedColorServer`로 `dynamic_cast`하고, `GetShadingParameters`로 축/방사 매개변수를 꺼낸다.

**포트의 N채널 등록.** `AVAlphaFlattenPort::BuildNChannelCs` = `BasePort::MakeNChannelCs()` + `SetNChannelCsList(this)`. `AVAlphaFlattenPort::InsertCs(colorSpace, gstateOptions, markersValue)` = 색 공간을 `std::map`(`_Rb_tree<CTupleAGMColorSpace, pair<…, AVMarkersValue>>`)에 `_M_emplace_unique`로 삽입한다. 포트가 "어떤 색 공간(특수색)이 쓰였는지"를 마커 값과 함께 기억하는 등록부이며, `flattenConstNChannelRegion`이 이 목록을 읽는다.

### 6.27 단색·오버프린트·행 블렌드 커널 (본문 정독)

읽은 함수: `BlendOneColor`(0xf9b00), `BlendOneOverprint`(0x102190), 템플릿 계열 `BlendRowPlanar`/`BlendRowPreMultiply`(nm 목록 전체).

**행 블렌드 템플릿의 구조.** `BlendRowPlanar<Mode, N, T, CCTraits, isSubtractive>`와 `BlendRowPreMultiply<…>`는 다음의 템플릿 인스턴스다.

- `Mode` = 블렌드 모드 퍼넥터 `ADDMultiply`, `ADDScreen`, `ADDDifference`, `ADDDarken`, `ADDLighten`, `ADDColorDodge`, `ADDColorBurn`, `ADDExclusion`, `ADDHardLight`, `ADDOverlay`, `ADDSoftLight`, `ADDLinearLight`, `ADDPinLight`, `ADDVividLight`, `ADDHardMix`, `ADDLinearDodge`, `ADDLinearBurn` — 6.16의 17개 표준 분리 모드.
- 접두사 `ADD`(premultiplied over) vs `SUB`(감산/CMYK 보완). `SUB` 계열은 `N=4`(CMYK)로만 인스턴스화된다(예: `BlendRowPlanar<SUBMultiply<h>, 4, h, …>`).
- 픽셀형 `T` = `h`(uint8), `t`(uint16), `f`(float). 각 모드마다 세 픽셀형 인스턴스가 있다.
- `Planar` = 평면(채널 분리) 버퍼, `PreMultiply` = 프리멀티플라이 버퍼.
- 공통 인자: `CompLocator`(성분 위치자), `ColorLocator`(색 위치자), `ChunkAlloc`(청크 할당자), 폭.

→ 한 행의 픽셀을 평면/프리멀티플라이 버퍼에서 모드 식으로 섞는 커널이며, 모드 식은 6.16에서 ISO 표 136과 대조 완료했다.

**단색 블렌드.** `BlendOneColor(dst, shape, nChannels, ?, mode, isolated)`는 위 행 커널을 **폭=1**로 호출한다. `mode`(0xc=Hue, 0xd=Saturation, 0xe=Color, 0xf=Luminosity)에 따라 `CMYKBlendRowHue`/`RGBBlendRowHue` 같은 템플릿을 `nChannels`(3=RGB, 4=CMYK)로 부른다. 상수 영역을 흰 배경 위에 하나의 색으로 섞는 데 쓴다. **이것이 6.21의 비분리 블렌드 모드(Hue/Saturation/Color/Luminosity)의 실제 구현 위치다** — 표 137의 모드를 `BlendOneColor`의 모드 분기(0xc~0xf)가 `*BlendRowHue`/`*BlendRowSaturation`/`*BlendRowColor`/`*BlendRowLuminosity`로 분배한다.

**`AGMBlendingMode` 값 ↔ 모드 이름 대응(2026-12-26 확정).** `BlendOneColor`의 switch 분기와 점프 테이블(`switchdataD_00763a50` @ .rodata 0x763a50, 11항목 = mode 1~11)의 케이스 본문 식으로 확정했다. **표 136(ISO) 순서와 다르다** — Difference·Exclusion이 앞으로 당겨지고 Overlay·HardLight·SoftLight가 뒤로 밀렸다.

| 값  | 모드       | 값  | 모드                |
| --- | ---------- | --- | ------------------- |
| 0   | Normal     | 8   | Exclusion           |
| 1   | Multiply   | 9   | Overlay             |
| 2   | Screen     | 10  | HardLight           |
| 3   | Difference | 11  | SoftLight           |
| 4   | Darken     | 12  | Hue (비분리)        |
| 5   | Lighten    | 13  | Saturation (비분리) |
| 6   | ColorDodge | 14  | Color (비분리)      |
| 7   | ColorBurn  | 15  | Luminosity (비분리) |

점프 테이블 순서(1→11): Multiply·Screen·Difference·Darken·Lighten·ColorDodge·ColorBurn·Exclusion·Overlay·HardLight·SoftLight. 식으로 확인한 근거 — Multiply=`src×dst/255`, Screen=`src+dst−src×dst/255`, Difference=`|dst−src|`, Darken=`min`, Lighten=`max`, Exclusion=`src+dst−2×src×dst/255`, Overlay=임계값이 `dst`(배경), HardLight=임계값이 `src`(소스), SoftLight=`DodgeDelta` 복합식. 비분리 4종은 `case 0xc`~`case 0xf`다. **주의:** 표 136의 순서(0=Normal, 3=Overlay, 8=HardLight, 10=Difference, 11=Exclusion)를 그대로 쓰면 이 라이브러리와 값이 어긋난다.

**오버프린트 블렌드.** `BlendOneOverprint(dst, src, nChannels, alpha, ColorState, isOverprint)`(단일 픽셀)와 행 단위 정식 커널 `BlendRowOverprint<Mode, N>(CompLocator*, bool&, ColorLocator&, ChunkAlloc*, … , const bool* overprintFlag)`(0x11a640 등, N=1/3/4)가 오버프린트 합성을 담당한다.

1. `ColorState + 0x218` = 오버프린트 모드 플래그(/OPM), `ColorState + 0x21b[i]` = 채널별 오버프린트 플래그. `BlendRowOverprint`의 `overprintFlag[i]`(마지막 `const bool*`)가 바로 이 채널별 플래그다.
2. `alpha == 0xff`(불투명)면 단순 대입.
3. **채널별 오버프린트 의미(`BlendRowOverprint`로 확정, 2026-12-25).** `overprintFlag[i]` = "그 채널의 소스 성분이 0(잉크 없음)인가"이고, 참이면 **소스 성분·목적지 값과 무관하게 백드롭을 그대로 남긴다**(녹아웃하지 않는다), 거짓이면(소스 성분 ≠ 0) source-over다. 즉 "이미 잉크가 있는 채널은 덮지 않는다"(ISO 11.7.4)를 "소스 잉크가 0인 채널은 배경을 보존"으로 구현한다. `BlendOneOverprint`는 여기에 /OPM 모드(`+0x218`)를 곁들여 "목적지가 비어 있지 않으면(dst != 0) 남긴다"로도 표현하는데, 0/1 CMYK 성분에서는 "소스 0 → 보존"과 동일한 결과를 낸다(소스가 0이면 어느 쪽이든 dst가 보존되고, 소스 ≠ 0인데 dst ≠ 0이면 두 성분이 같아 source-over 결과 = dst).
4. 아니면 `dst += (src − dst) × alpha / 255` — `gMul8x8Div255Table`(256×256 룩업, `a×b/255`)로 곱셈. 이것이 source-over다.

→ **구현 계약.** 내 평탄화의 오버프린트 시뮬레이션(`overprint`이고 성분이 0이면 배경 보존, 아니면 `(1−α)·cb + α·cs`)은 이 정식 커널과 정확히 일치한다. 단 /OPM 0(시뮬레이션)과 /OPM 1(준수)의 차이는 분수(fractional) CMYK 성분에서만 갈리며, 0/1 성분(일반 인쇄 오버프린트)에서는 동일하다.

**구현 디테일.** 알파 블렌딩의 곱셈은 부동소수점이 아니라 미리 계산한 `gMul8x8Div255Table`(`a×b/255`)이다. 8비트 채널의 표준 최적화다.

### 6.28 해시 격자 감지기: 폼 오버랩·복잡 텍스트 (본문 정독)

읽은 함수: `AVHash2DFormOverlapDetector`(`visitGroup`/`visitLeaf`/`visitPathClipGroup`/`visitTextClipGroup`/`visitDictGroup`/`visitStrokeLeaf`), `AVHash2DComplexTextsHeuristic`(`convertComplexTextsToOutlines`/`visitLeaf`/`visitPathClipGroup`/`visitTextClipGroup`).

**공통.** 둘 다 `AVHash2D`(6.4·6.6의 해시 격자)를 멤버(`+0x30`/`+0x28`)로 들고 `AVTreeVisitor`를 상속해 트리를 순회하면서 격자의 셀을 표시(`mark`)한다. 표시 방식은 콜백으로 넘긴다.

**`AVHash2DFormOverlapDetector`(폼 오버랩 감지).**

- `visitLeaf`: `AVHash2D::mark(hash, leaf, alphaRegDrawBlendModeCB)` — 리프를 "알파 영역 그리기" 콜백으로 표시하고, `openPathClip`/`closeClip`으로 리프의 클립 경로를 처리.
- `visitDictGroup`: 폼 XObject/사전 그룹마다 합성 리프를 만들어 `resetIntersectionCount(0)` → `mark(hash, leaf, intersectionCountBlendModeCB)` → `checkLastIntersectionCount`. **교차 횟수(intersection count)를 세서 폼이 이미 표시된 셀과 겹치는지 검사**한다. 겹치면(오버랩) 그 폼을 평탄화 대상으로 표시한 뒤 `AVTreeVisitor::visitDictGroup`(기반 재귀)으로 내려간다.
- `visitStrokeLeaf`: 획 리프도 표시.

→ 폼(XObject)이 투명도와 겹치는지를 해시 격자의 교차 횟수로 감지해, 겹치는 폼을 래스터화 대상으로 표시한다.

**폼 오버랩의 정확한 판정 공식(2026-12-25 확정).** `resetIntersectionCount(param_1)`가 임계값을 스레드 로컬 `gAVGlobals+0x5c`에 넣고, `+0x58`/`+0x59` 플래그와 `+0x60`/`+0x68` 카운터를 0으로 초기화한다. `visitDictGroup`은 **`resetIntersectionCount(0)`**을 호출하므로 임계값은 0이다. `intersectionCountBlendModeCB`가 폼이 덮는 각 셀의 값(`ushort`, = 6.3의 표시 코드 1/25/100)을 읽어 `임계값 < 셀값`(즉 `셀값 > 0`, 이미 표시됨)이면 `+0x58=1`(오버랩)을 세우고 `+0x60`을 증가, 아니면 `+0x59=1`(비오버랩)을 세운다. `checkLastIntersection`이 두 플래그를 `(오버랩, 비오버랩)`으로 내보내고, 폼이 격자 경계(`this+0x80..0x8c`)를 벗어나면 비오버랩으로 취급한다. **즉 폼 오버랩 판정 = "폼이 이미 표시된 셀(값>0)을 하나라도 덮는가"의 이진 판정이고, 별도의 수치 임계값 카운트가 아니다.**

**`AVHash2DComplexTextsHeuristic`(복잡 텍스트 → 외곽선).**

- `convertComplexTextsToOutlines`: `setDrawingEmphasis(1)`, `AVTextClipGroupNode` 스택을 순회하며 `getOutline(0,0)` → `replaceWithMaskedNode`. **글자를 글자 형태로 남기지 못할 만큼 복잡한 텍스트를 외곽선(마스크 노드)으로 변환**한다.
- `visitLeaf`/`visitPathClipGroup`/`visitTextClipGroup`: 텍스트·클립 리프를 표시한다.

→ 이 두 감지기가 6.4·6.6의 "알파 영역·복잡 영역 휴리스틱"의 나머지 절반이다. 격자에 객체를 표시하고, 교차 횟수로 폼 오버랩을 판정하고, 복잡 텍스트는 외곽선으로 떨군다.

### 6.29 트리 방문자: 평면 맵 구축과 재그리기 (본문 정독)

읽은 함수: `AVTreePMVisitor`(`enterInPM`/`enterLeaf`/`visitLeaf`/`visitPathClipGroup`/`visitAlphaGroup`/`visitTextClipGroup`), `AVTreeDrawVisitor`(`draw`×2/`visitGroup`/`visitDictGroup`/`visitAlphaGroup`/`visitPathClipGroup`/`visitTextClipGroup`), 기반 `AVTreeVisitor`(`traverseTree`/`visit*` 시그니처).

**기반 `AVTreeVisitor`.** `traverseTree`가 트리를 순회하며 `visitGroup`/`visitLeaf`/`visitAlphaGroup`/`visitDictGroup`/`visitPathClipGroup`/`visitTextClipGroup`/`visitStrokeLeaf`/`visitPatternRoot`를 가상 호출한다. `visitDictGroup`·`visitStrokeLeaf`·`visitPathClipGroup`·`visitTextClipGroup`·`visitPatternRoot`는 기반에서 스텁(9B/1B)이다.

**`AVTreePMVisitor`(평면 맵 구축자).** §6.25의 평면 맵에 트리를 공급하는 방문자다.

- `visitLeaf`: `enterLeaf`로 리프를 진입. 마스크 아트(스텐실 이미지)면 `beginMaskedArtColorPortion` → `enterLeaf` → `beginMaskedArtAlphaPortion` → `endMaskedArt`로 색/알파 부분을 나눠 처리.
- `enterLeaf`: 리프의 경로(`+0x40`)를 `AVPath`로 만들고, `AGMMatrix::Init`/`Invert`로 CTM을 적용한 뒤 `AVPMManager::addLeaf`로 평면 맵에 넣고 `closeClip`으로 닫는다.
- `enterInPM`: 경로를 평면 맵에 열고(`openClip`/`closeClip`) 클립을 처리.

→ **`AVTreePMVisitor`가 `AVPMManager::addLeaf`/`openClip`/`closeClip`의 실제 호출자**다. 트리 → 평면 맵의 다리이며, §6.25의 구조를 트리 순회와 연결한다.

**`AVTreeDrawVisitor`(재그리기).** 타일/임베디드 경로(6.11)가 영역을 다시 그릴 때 쓰는 방문자다.

- `draw(streamOptimizer, rect, bool)`: 출력 스트림을 `AVDrawStreamOpenAlphaGroup` + `AVDrawStreamCloseAlphaGroup`으로 감싸 투명도 그룹을 열고 영역 내용을 그린다.
- `visitAlphaGroup`: 알파 그룹이 복잡하면 `AVRasterizer::getRasterizedAlphaPattern`으로 래스터 패턴으로 만들고, 아니면 `AVDrawStreamOpenAlphaGroup`/`CloseAlphaGroup`으로 진짜 투명도 그룹으로 보존한다.

→ **두 방문자가 평탄화의 두 국면을 나눈다**: `AVTreePMVisitor`는 "어디가 어떤 영역인지"(평면 맵), `AVTreeDrawVisitor`는 "영역을 어떻게 출력하는지"(재그리기/래스터).

### 6.30 합성기 코어: 픽셀 합성의 분배와 백보존 판정 (본문 정독)

읽은 함수: `AVAGMColorCompositor::Composite`(145줄), `BlendModeIsWhitePreserving`(23줄), `PushState`(55줄), `PopState`(50줄), `openAlphaGroup`(323줄), `closeAlphaGroup`, `addObject`, `AVTreeCompositeVisitor::getConstFlattenedColorWithExtraInfo`.

**픽셀 합성의 최종 분배점.** `AVAGMColorCompositor::Composite(dst, shape, alpha, ?, blendingMode, isOverprint, ColorState, isolated)`가 합성의 핵심 분기다.

- 오버프린트 플래그(`isOverprint`)가 켜져 있고(`isolated`이거나 오버프린트 모드가 꺼져 있으면) → `BlendOneOverprint`(6.27).
- 그 외 → `BlendOneColor`(6.27).

즉 합성기의 픽셀당 합성은 6.27의 두 커널로 수렴한다. 합성기 자체는 그 위의 **상태 기계**다: `PushState`/`PopState`가 그룹 진입/퇴장 때 합성 상태(색 공간, 알파, 블렌드 모드, 오버프린트 플래그)를 저장/복원하고, `openAlphaGroup`이 격리/녹아웃 투명도 그룹을 연다(6.17의 `CompositorState +0x98/+0x99`).

**백보존 판정.** `BlendModeIsWhitePreserving(mode)`는 `0xef7 >> (mode & 0x1f)`의 비트로 백보존(흰 배경을 그대로 유지하는) 블렌드 모드를 판정한다. `0xef7`은 13비트 마스크로, Normal·Multiply·Screen·Overlay·Darken·Lighten·ColorDodge·ColorBurn·HardLight·SoftLight·Difference·Exclusion 같은 백보존 모드를 표시한다. 흰 배경 위에 합성할 때 백보존 모드면 흰색과의 혼합을 생략하는 최적화로, `getConstFlattenedColor`의 "흰색 위에 내리는" 단계(6.26)와 연결된다.

**"추가 정보"의 정체.** `getConstFlattenedColorWithExtraInfo` = `getConstFlattenedColor`(6.26) + `AVAGMColorCompositor::getResolvedCTM`(해석된 변환 행렬) + `getResolvedHTO`(해석된 망점·오버프린트). 즉 평평한 색에 "그 영역을 그리는 데 쓸 변환과 망점"을 함께 돌려준다. `flattenConstRegionToOnePaint`(6.26)가 이걸 써서 특수색과 망점을 보존한다.

**그룹 합성: 상태 스택과 백드롭.** `openAlphaGroup(colorSpace, …, isolated/knockout flags)`이 투명도 그룹을 연다.

1. 그룹의 색 공간을 만든다(`ColorSpaceList` + `ColorSpaceNChannel::Create` + `GetSubSpaceChannels` — 특수색/N채널 포함).
2. `PushState`가 `CompositorState`를 풀에서 할당하고 현재 상태를 복사해 스택(`AVFastStack` @ `this+0x18`)에 push한 뒤 현재 상태 포인터(`this+0x10`)를 갱신한다. **이것이 백드롭(현재까지 합성된 알파/색 버퍼와 격리·녹아웃 플래그)의 저장**이다.
3. 그룹 내용을 새(격리) 또는 공유(비격리) 백드롭 위에 합성한다.
4. 그룹 닫기 때 `closeAlphaGroup`(아래)이 그룹 결과를 부모 백드롭에 합성한 뒤 `PopState`가 스택을 pop해 이전 상태(백드롭)를 복원하고 깊이(`this+0x30`)를 줄인 뒤 `CompositorState`를 풀에 반환한다.

즉 그룹의 격리/녹아웃(ISO 11.6.6)은 `CompositorState` 스택에 백드롭과 플래그를 push/pop하는 것으로 구현된다. 합성 상태의 저장/복원은 6.17의 `+0x98/+0x99`(격리·녹아웃)를 포함한다.

**`closeAlphaGroup(CTransfer const*)`(0x24e3b0, 2026-12-26 정독).** "PopState만 부른다"는 앞 문장은 불완전했다. 실제 본문은 그룹 결과를 부모에 **색·알파로 실제 합성**하는 함수다. 호출 순서:

1. `MergeAlphas(shape@+0xe1, opacity@+0xe3)` — 그룹의 형태·불투명 알파를 그룹 결과 알파로 병합(캘리그래피 §6.20의 `MergeAlphas`와 같은 함수, 0x202390).
2. **SIMD 색 병합.** 그룹 누적 색 버퍼(`+0xba..+0xd2`, §6.17의 색 누적 대상)와 백드롭 색 버퍼(`+0x9a..+0xb2`)를 `pmovzxbd`/`pmulld`/`packssdw`로 4채널 단위로 섞는다. 형태 알파(`+0xe1`)로 부동소수 역수 시드(`((α>>1)|(α<<15)) ^ 0x7f8000`, Q15 고정소수 `1/α`)를 구해 **비격리 그룹의 프리멀티플라이 보정**(`누적색 + (누적색 − 백드롭)/α` 꼴)을 수행한다.
3. `CTransfer::GetTables`로 전이 함수(transfer function) 테이블을 얻어 채널별로 적용(색 공간 변환).
4. `Composite(mergedColor, shapeAlpha, opacityAlpha, groupBlendMode@+0xdc, isOverprint=0, colorState=0, isolated=0)` — 병합 결과를 부모에 최종 합성. 이 `Composite`(6.27·6.30)가 다시 `BlendOneColor`/`BlendOneOverprint`로 수렴한다.

→ `closeAlphaGroup` = 그룹 닫기의 실제 합성 계약: 그룹 누적 결과를 프리멀티플라이 해제하고 부모 백드롭에 source-over한 뒤 `Composite`로 떨어뜨린다. `PopState`는 그 결과 상태 정리다.

**`addObject(ColorSpace const*, float const* color, float shapeAlpha, float opacityAlpha, AVLeafNode const*)`(0x24d070, 2026-12-26 정독).** 트리 리프 → 픽셀 합성기의 **객체 단위 진입점**이다. 리프의 속성을 읽어 색을 변환하고 `Composite`로 넘긴다.

1. **리프 속성 추출.** 블렌드 모드(`uVar11` = 리프 vtable `+0x58` 가상 호출), 전이 함수(`param_5 + 0x58`의 `CTransfer`), 플래그(`uVar3` = `param_5 + 0x10`, 비트 3 = 오버프린트), `GStateColorOptions`(vtable `+0x40`)를 읽는다.
2. **색 공간 변환 준비.** `ConvertColorSetup`/`ConvertColorSetupCache::Setup`이 객체 색 공간(`param_1`) → 그룹 색 공간으로 변환을 세우고, `ConvertOneColorInfo`가 float 색(`param_2`)을 그룹 공간의 바이트 색(`local_58`)으로 바꾼다.
3. **전이 함수 적용.** `CTransfer::GetTables`로 전이 테이블을 채널별로 적용한다.
4. **오버프린트 모드 판정.** `bVar10`(= `Composite`의 마지막 인자) = `(리프 플래그 & 8)` **그리고** `그룹 색 공간 종류 == 2(DeviceCMYK)` **그리고** `GetOverPrintMode_ColorSpc_GState(객체공간, GStateColorOptions) != 0`. **즉 오버프린트는 CMYK 그룹에서만 유효**하고, 객체 공간·GState의 /OPM이 준수되어야 켜진다.
5. **특수색/판(plate) 채널 저장.** N채널/특수색/판이면 채널별 전이·리프·오버프린트 플래그(`ColorState +0x218` 모드·`+0x21b` 채널 플래그)를 합성기의 채널 배열(`this+0x50/0x70/0x90/0xb0/0xc4`)에 저장한다.
6. **`Composite(변환색, round(shapeAlpha·255), round(opacityAlpha·255), blendMode, isOverprint=(플래그&8)>>3, ColorState, bVar10)`** — §6.27·§6.30의 픽셀 합성으로 수렴.

→ `addObject`는 트리 리프(색·알파·블렌드·오버프린트·전이)를 합성기 계약(`Composite`)으로 번역하는 다리다. 오버프린트가 "객체 플래그 + CMYK 그룹 + /OPM 준수" 3중 조건이라는 점과, 특수색의 채널별 별도 저장이 이 지점에서 이뤄진다는 점이 새로 확정됐다.

**색 변환 하위시스템(2026-12-26).** `addObject`가 부르는 색 변환은 합성기와 분리된 색 관리 계층이다.

1. **변환 파이프라인 구축.** `ConvertColorSetupCache::Setup`(0x155a90)이 소스 색공간 → 목표 색공간의 `ColorConvertInfo` 파이프라인을 만든다. 파이프라인은 세그먼트로 이어진다: `ColorConvForwardingPipelineSegment`(0x4d1c0)·`ExternalGPColorConvSegmentBIBImpl`(0x4c270)·`GPColorConvSegmentConvertOneColor`(0x157e90). **DeviceRGB ↔ DeviceCMYK의 ICC 기반 변환은 여기서** ICC 프로파일/출력 의도(OutputIntent)로 수행된다.
2. **특수 공간 변환.** `agm::ColorSpace::ConvertColor`(0x1d6f10, `(this, float* src, float* dst, ColorSpace* alt)`)가 ICC를 거치지 않는 특수 공간을 처리한다. 색공간 종류(`this+0x18`)별로: **6(Indexed)** = LUT(`this+0x90`/`+0xa8`) 조회 후 베이스 공간(`this+0x40`)으로 재귀, **5(NChannel)** = `ColorSpaceNChannel::GetTintTransform`의 tint 변환, **4(Separation)** = `ColorSpaceSeparation::GetSepTable` 조회. 특수색→프로세스 CMYK는 Separation의 AlternateSpace(DeviceCMYK 또는 ICC alt)를 통해 여기서 수렴한다.

→ 즉 평탄화는 색을 직접 CMYK로 바꾸지 않는다. `addObject`가 `ConvertColorSetup`→`ConvertOneColor`로 객체 색을 그룹 공간에 맞출 때 위 두 계층(ICC 파이프라인 + 특수공간 LUT/tint/sep)에 위임한다. **PDF/X-1의 "RGB/CIE → CMYK"와 "특수색 → 프로세스"는 모두 이 색 관리 계층의 책임이고, 합성기(§6.27/§6.30)는 색 모델을 보존만 한다.**

**NChannel → 프로세스.** `agm::ColorSpace::GetNChannelProcessCs`(0x1da8e0)가 DeviceN의 프로세스 베이스를 돌려준다. 색공간이 NChannel(종류 5)이고 프로세스 공간(`+0x198`)이 있으면, 채널 배열(`+0xcc + i*4`)에서 **첫 "프로세스 채널"(인덱스 ≥ 0; 음수는 특수색 채널)**을 찾아 그 프로세스 색공간(가상 호출 `+0x40`)을 반환한다. 특수색 채널은 그대로 Separation으로 남고 `ColorSpaceNChannel::GetTintTransform`(0xd20b0)이 tint를 변환한다. 즉 DeviceN = "특수색 채널들 + 하나의 프로세스(CMYK) 베이스"로 분해되고, 프로세스 베이스가 PDF/X-1의 CMYK로 수렴한다.

### 6.31 셰이딩 보존과 래스터 색의 정확한 경로 (본문 정독)

읽은 함수: `ShadingAxialPaintServer::GetShadingParameters`, `ShadingRadialPaintServer::GetShadingParameters`, `AVRasterizer::getFlattenedRasterColor`(본문).

**그라디언트의 벡터 보존.** `ShadingAxialPaintServer::GetShadingParameters`/`ShadingRadialPaintServer::GetShadingParameters`는 원래 셰이딩 객체의 매개변수를 전부 꺼내 재구성할 수 있게 한다.

- 색 공간: 가상 `+0x40`(GetColorSpace).
- 기하: `AGMAxialShading_t`(축: 두 끝점·도메인·extend) / `AGMRadialShading_t`(방사: 두 원·도메인·extend).
- 함수 목록: `this + 0x88`(색 함수 목록 `FunctionList`).
- CTM(`BRVCoordMatrix`), 함수 도메인/범위(`float**`), 경계 상자(`BRVRealCoordRect**`), extend 플래그(`this[0x91]`).

`flattenSmoothShadedRegionToOnePaint`(6.26)가 이 값을 받아 `ShadingAxialPaintServer`/`ShadingRadialPaintServer`를 **다시 만들어 내보낸다**. 즉 Level-3 셰이딩(타입 1~3)은 래스터화하지 않고 원래의 셰이딩 매개변수(색 공간·기하·함수·행렬·도메인·extend)를 그대로 유지한 벡터 셰이딩으로 보존된다.

**셰이딩의 래스터 평가(함수 테이블 + 전진 차분).** 보존하지 못하고 래스터화할 때는 `RasterShading*PaintServer` 계열이 색을 계산한다. 이것이 "셰이딩 색 보간"의 정확한 구현이다.

1. **함수 → 256-항목 룩업 테이블.** `RasterShadingPaintServer::BuildFunctionTable`이 `FunctionTable`(256항목, `0x100`)을 만들고, 셰이딩 함수의 도메인(`param_4[0]..[1]`)을 256등분해(`(ABS(도메인) × 256.0) / 단계`) 각 표본점에서 함수를 평가해 대상 픽셀형(8/16/float)으로 저장한다. 즉 함수는 실행 때마다 평가하지 않고 **256표본 룩업 테이블 + 인접 항목 선형 보간**으로 환원된다.
2. **전진 차분.** `RasterShadingAxialPaintServer::AdjustFwdDiff`가 픽셀 스캔에 쓸 **전진 차분**(forward difference)을 설정한다(`fesetround`로 FPU 반올림 모드를 고정). 픽셀마다 셰이딩 매개변수 t를 일정 델타로 증분(제곱근·나눗셈 없이)한다.
3. **채널별 평가.** `AxialShade1Chan`/`AxialShade4Chan`/`AxialShadeNChan`이 t에서 테이블을 조회해 1/4/N 채널 색을 쓴다. `SetupShading`/`GetPaint`가 진입점이다.

→ 셰이딩 색 보간 = **256표본 함수 룩업 테이블 + 전진 차분 t 스캔**. 원래 함수를 매 픽셀 직접 평가하지 않고, 표본 테이블과 선형 보간·전진 차분으로 최적화한다.

**래스터 색의 정확한 경로.** `getFlattenedRasterColor`는 복잡 영역을 실제로 래스터로 만들어 색을 읽는다.

1. `createNonVirtualImage` + `CAGMVirtualImageProducer`로 이미지 페인트 서버(`ImagePaintServer`)를 만든다.
2. 디스플레이 리스트 포트를 세운다(`GetGlobalAGMDisplayListPortInterfaceProcs` → `CAGMPort` → `AVAGMInternalPortAdapter`).
3. `AVAGMInternalPortAdapter`에 영역의 색 공간 목록(`AVColorSpaceList`)과 페인트 스택(`AVStack<PaintServer>`)을 넘겨 **영역을 이미지로 렌더**한다.
4. 결과 이미지를 `blendvps`(SIMD 벡터 연산)로 합성·샘플링해 하나의 평평한 래스터 색으로 만든다.

→ 래스터 경로는 "영역의 페인트 스택을 디스플레이 리스트 엔진으로 한 번 그려 이미지로 만든 뒤, 그 이미지에서 평평한 색을 샘플"하는 방식이다. 벡터 경로(6.24·6.26)와 대비되는 쌍대 경로다.

### 6.32 외부 스펙(Adobe PDFL SDK)으로 확정한 것 (2026-12-25)

Adobe PDF Library(APDFL/PDFL SDK) 공개 문서(`PDFLExpT.h`, Datalogics API 참조, Adobe Help)로 `PDFlattenRec` 구조 전체와 의미를 확정했다. 역분석 결과(6.20·6.22·6.26·6.28)와 필드가 정확히 일치해, 필드 대응과 플래그 의미가 공식 문서로 확증됐다.

**`PDFlattenRec` 전체 필드(APDFL, `PDFLExpT.h:308`).**

| 필드                       | 의미                                                      | 대응 절                      |
| -------------------------- | --------------------------------------------------------- | ---------------------------- |
| `size`                     | 구조체 크기(`sizeof(PDFlattenRec)`)                       | —                            |
| `tilingMode`               | 0=타일 없음, 1=고정 타일, 2=적응 타일                     | 6.11, 7.1                    |
| `useTextOutlines`          | 네이티브 텍스트 대신 외곽선 출력                          | 6.12                         |
| `allowShadingOutput`       | 셰이딩 출력 허용                                          | 6.26                         |
| `allowLevel3ShadingOutput` | Level-3 셰이딩 출력 허용                                  | 6.26(`isLevel3Shading`)      |
| `strokeToFill`             | 획을 외곽선(채움)으로 변환                                | 6.20                         |
| `clipComplexRegions`       | 복잡 영역 클립                                            | 6.28(`SetUseComplexRegions`) |
| `internalDPI`(float)       | 원자 영역 **내부** 평탄화 해상도                          | 6.20, 6.22                   |
| `externalDPI`(float)       | 원자 영역 **가장자리** 평탄화 해상도                      | 6.20, 6.22                   |
| `pathDPI`(float)           | 경로 평탄화 해상도, 기본 **800**                          | 6.22                         |
| `tileSizePts`              | 대상 타일 크기(pt)                                        | 6.11                         |
| `maxFltnrImageSize`        | 평탄화 최대 이미지 크기, 기본 0                           | 6.5                          |
| `adaptiveThreshold`        | 적응형 평탄화 임계값                                      | 6.7                          |
| `preserveOverprint`        | 오버프린트 보존 시도                                      | 6.27                         |
| `maxPageFlatteningTime`    | 페이지 평탄화 시간 한도(초). 0=2분 한도, <0=해제, >0=지정 | 6.12                         |
| `permitType3Fonts`         | false면 Type3 폰트 래스터화(레거시), true면 보존          | —                            |
| `ignoreOverprint`          | false면 오버프린트 페이지도 평탄화 고려, true면 제외      | —                            |

**해상도·품질의 범위와 문서화된 기본값(Adobe Help + Datalogics).**

- Line Art/Text(`internalDPI`) 범위 **1~9600** ppi, 권장 600~1200 → 6.20의 유효 범위 1~9600과 일치.
- Gradient/Mesh 범위 72~2400 ppi(권장 150~300). Datalogics의 `externalDPI` 범위는 1~1200.
- 품질(`transparencyQuality`) **0~100**, 기본 80. 의미 = **"보존할 벡터 정보의 백분율"** — 낮을수록 더 많이 래스터화, 높을수록 벡터 보존. 6.20의 품질→임계값 램프와 의미가 정확히 일치.
- `PDPrintParamsRec`: `bitmapResolution` 기본 **300**(최소 50), `gradientResolution` 기본 **150**, `transparencyQuality` 0~100.
- `transQuality`(1~5, 기본 3): 프린터용 평탄화 품질 제어(별도 필드).

**이것이 해소한 것과 남긴 것.**

- **해소.** `PDFlattenRec`의 필드 이름·의미·범위·문서화된 기본값. 역분석의 필드 대응(6.20·6.22), 플래그 의미(6.20·6.26·6.28), DPI/품질 범위(6.20)가 공식 문서로 확증됐다. 특히 `tilingMode` 0/1/2, `allowLevel3ShadingOutput`, `clipComplexRegions`, `internalDPI` 1~9600이 정확히 맞는다.
- **남음.** callas가 **런타임에 실제로 넣는 값**(스트립된 `libpdfEngine.so`의 비즈니스 로직)과 실행 결과 비교. 문서화된 기본값(bitmap 300, gradient 150, quality 80, pathDPI 800)은 강한 기준이지만, callas SDK가 노출하는 기본값(6.20의 DPI 150/품질 100)과는 API 계층이 달라 둘 다 기록해 둔다.

### 6.33 스펙-직역 참조 모델 검증 (2026-12-25 신설)

"실제 실행 비교"(7.4의 마지막 열린 항목)는 callas 키코드가 필요하다. 대신 이 프로젝트가 쓸 검증 방법을 새로 확정했다: **ISO 32000-1 텍스트 그 자체를 Python으로 직역한 참조 모델**을 만들어, 원본과 평탄본을 이 참조 모델로 렌더해 비교한다. pdfium·gs·callas 어느 것도 비교 대상이 아니므로 어떤 이진 엔진의 한계도 결과에 개입하지 않는다.

**구현.** `test/reference_model.py` + `test/verify_reference.py`(검증기) — `test/run-tests.sh` 8번.

| 스펙                   | 참조 모델이 구현하는 것                                   |
| ---------------------- | --------------------------------------------------------- |
| §11.3.3 기본 합성 공식 | `Cr = (1 − αs)·Cb + αs·B(Cb, Cs)` (불투명 백드롭 단순형)  |
| §11.3.5 표 136         | `Normal` `Multiply` `Screen` `Darken` `Lighten`           |
| §11.3.6 / §11.5.4      | `ca`/`CA`/`BM`, `/SMask`=소스 알파                        |
| §8.7.4.5               | 축 셰이딩(`ShadingType 2`) + `FunctionType 2` 지수 보간   |
| §8.9.3                 | 이미지 XObject (FlateDecode DeviceRGB + DeviceGray SMask) |

**부정 통제(negative control).** 참조 모델이 형식적으로만 통과하지 않는다는 것을 매 실행마다 증명한다: 평탄본의 `/SMask` α 255 → 200을 메모리에서 손상시켜 재렌더하고, 참조 모델이 내부 위반을 잡아내는지(>1000) 단언한다. 실패하면 참조 모델이 무의미하다고 보고한다.

**실측(2026-12-25).** `transparent/overlap/mixed/separated/gradient/blend` 모두 PASS(내부 위반 0; 가장자리만 래스터 리샘플링 노이즈). `opaque.pdf`는 평탄화가 개입하지 않으므로 0. `text.pdf`는 참조 모델 선언 범위 밖(글리프 모양을 보수적 bbox로 그리므로)으로 skip, 알파 보존은 기존 6번 검증이 겸한다. 부정 통제 통과.

**한계(정직하게).** 이 참조 모델은 스펙을 직역한 것이다 — 인증된 다른 구현이 아니다. 내가 스펙을 잘못 읽으면 참조 모델과 평탄 코드가 같은 오해를 공유할 수 있다(correlated error). 완화: 참조 모델은 평탄 코드와 다른 언어(Python)·다른 경로(스캔라인 + 직역 공식)로 쓰였고, 표 136의 수식은 ISO 원문에서 1:1로 옮겼다. 이 검증은 **callas 실행 비교의 대체가 아니라 별개의 세 번째 근거**다 — 키코드가 도착하면 실행 비교가 다시 추가된다. `DESIGN.md`의 4a 절에 같은 내용이 있다.

### 6.34 상용 인쇄 품질 검증과 발견된 결함 (2026-12-25 신설)

6.33의 스펙-직역 모델은 합성 공식 오류는 잡지만, **실제 인쇄 RIP에서만 보이는 실패 모드**는 잡지 못한다. 이를 위해 3-way 렌더 하니스(`test/render_harness.py`: pdfium + gs + 스펙 모델)와 실패 탐지 테스트(`test/verify_print_quality.py`)를 만들고, 오버프린트·특수색·가는 선 픽스처(`test/gen-fixtures.py`, 투명도와 결합)를 추가했다. 탐지가 **3개의 실제 결함**을 드러냈다.

**결함 1 — 가는 선 소실(치명적, 해소됨).** 0.25pt 불투명 선이 투명 영역 안에 있으면 150 DPI 래스터로 번져 사라졌다(원본 luminance 0 → 평탄본 213). 원인: 내 구현이 투명 영역 전체(불투명 배경 포함)를 래스터화했다. **수정**: 불투명 객체는 벡터로 보존하고 투명 객체만 알파(소프트 마스크)를 보존해 래스터화한다. 근거는 §6.20 `SetMinimumStrokePath`·§6.25 원자 영역. `flatten.cpp`의 `FlattenPage`가 이제 백드롭 필요 여부(블렌드/SMask)와 순수 알파를 구분한다. 실측: 가는 선 luminance 0 유지, 기존 8종 테스트 회귀 없음.

**결함 2 — 특수색 소실(수정 가능, 원인 정정).** 반투명 특수색(Separation) 객체가 평탄화 후 **DeviceRGB 이미지로 변환**(특수색 소실). 원인은 pdfium의 근본 한계가 아니라 **내 구현이 투명한 특수색 객체를 래스터화하기 때문**이다. 실험으로 확인: pdfium은 건드리지 않는 객체의 원본 콘텐츠(CMYK `k`·특수색 `scn`)를 왕복 시 그대로 보존한다. RGB로 바뀌는 것은 렌더러(`FPDF_RenderPageBitmap`)·이미지 생성(`FPDFImageObj_SetBitmap`)·색 읽기(`FPDFPageObj_GetFillColor`)뿐이다. Adobe는 `flattenConstNChannelRegion`으로 상수 N채널 영역을 벡터 특수색 채움으로 보존한다(§6.26). → **상수 채움의 투명 영역은 래스터화하지 말고 벡터로 보존**하면 특수색이 유지된다(완전한 재작성기가 아니라 좁은 수정).

**결함 3 — 오버프린트 소실(수정 가능, 원인 정정).** 오버프린트(`/op`/`/OPM 1`) 객체가 평탄화 후 DeviceRGB 래스터로 변환(오버프린트 의미 소실). 원인은 결함 2와 같은 내 구현의 래스터화 선택이다. Adobe는 `preserveOverprint`+`BlendOneOverprint`로 보존한다(§6.27). → 오버프린트 객체를 래스터화하지 않고 벡터로 보존하거나, 래스터화 시 오버프린트를 시뮬레이션하면 된다.

**결론(정정·확정).** pdfium은 "RGB만 만드는" 엔진이 아니다 — 원본 CMYK·특수색 콘텐츠를 보존한다. 결함 2·3의 실제 원인은 내 평탄화가 투명 객체를 무조건 RGB로 래스터화하는 것이다. **시도한 해법과 그 결과**: (1) `FPDFPageObj_SetFillColor`로 불투명 벡터 합성은 **실패**(pdfium이 색·ExtGState `/ca`를 왕복 반영 못 함). (2) **콘텐츠 스트림 재작성기**(`test/rewrite_constant_fill.py`)는 **성공** — 상수 채움 투명 객체의 알파를 색(프로세스)/tint(특수색)에 합성해 불투명 벡터로 재출력하고, 색공간(`/Separation`)과 오버프린트(`/op`/`/OPM`)를 보존한다. 실측: spot.pdf가 `/GS1 gs /CS1 cs 1 scn …` → `/CS1 cs 0.5 scn …`(특수색 보존·tint 1→0.5·알파 제거), transparent.pdf `1 0 0 rg` → `1 0.5 0.5 rg`, overprint.pdf `/OP1 gs` 보존. tint 합성은 ISO §11.3.4(특수색은 성분별 블렌딩, 흰 배경 backdrop_tint=0 → `tint×alpha`)와 일치한다. **비흰색 백드롭 한계는 평면 맵(§6.25 구현)이 해소**한다 — 실제 백드롭에 대해 스택을 합성해 정확한 색을 낸다(예: 파랑 불투명 + 빨강 반투명 겹침 → 보라 128,0,128).

### 6.35 셀 값은 2단계에서 쌓인다 — `AVPathSegmentMarker::scanLine` (2026-12-26 신설)

§6.3의 "셀 값 = 코드(1, 25, 100), 더하는 동작 없음"은 틀렸다. **2단계(모드 2)가 첫 격자의 셀 값을 1씩 더한다.** 임계값 125/250/500/1000과 코드 1/25/100의 스케일 간극은 이 누적으로 해소된다.

**2단계(모드 2) `AVHash2DComplexityRegionHeuristic::visitLeaf` (0x252530).**

1. `computeRasterClip()`(0x251ec0) — 첫 격자에 열린 클립 경로 서버를 두 번째 격자(`this+0xe0`)의 GState 클립으로 복사하고, 두 번째 격자 포트에 상수 색 `(1,1,1)`(흰색)로 첫 격자의 경계 사각형을 채운다. → 두 번째 격자의 셀 값 ≠ 0 = 클립 마스크.
2. `AVPathSegmentMarker`(vtable 0x8bdf00)를 스택에 만든다. `+0x34`에 첫 격자의 페이지→셀 변환 행렬(6 float), `+0x30`에 곡선 평탄화 허용치(0.0625), `+0x50`에 첫 격자(`this+0x28`), `+0x58`에 둘째 격자(`this+0xe0`)가 들어간다.
3. 리프 경로(`leaf+0x40`)를 이 스트림 API로 그린다(`AVPath vtable+0x40`): `moveTo`/`lineTo`/`curveTo`/`closePath`가 불리고, `lineTo`(0x252e00)·`closePath`(0x252e80)는 vtable+0x38로 `scanLine`(0x252ea0)을 부른다. `curveTo`(0x252d40)는 `AVFlattenCurvePathStreamAPI::flattenCurve`(0x26ceb0)로 세분(거리² 비교값 `this+0x30` = 0.0625, 재귀 깊이 17)한 뒤 각 조각마다 vtable+0x38(`scanLine`)을 부른다.

**`AVPathSegmentMarker::scanLine(from, to)`의 누적.**

- 두 끝점을 행렬로 셀 좌표로 바꾸고, 지배축(Δ가 큰 쪽)의 정수 스캔라인마다 교차 좌표를 보간·반올림해 셀 `(스캔라인, 교차)`를 하나 정한다.
- 그 셀의 **둘째 격자 값이 0이 아니고 첫 격자 값도 0이 아니면**, 첫 격자 셀 값(16비트, 픽셀 1·2바이트)을 1 더한다. `0xFFFF`는 `0xFFFF`로 포화한다.
- 즉 윤곽의 각 선분이 지나는 셀마다(스캔라인 1개당) +1. 곡선은 세분 조각마다 불리므로 한 셀에 여러 번 더해진다. 여러 리프가 같은 셀에 더하면 합산된다.

**결과.** 최종 셀 값 = (`alphaRegDraw` 1 / `complRegSmoothShadeDraw` 25·100) + 윤곽 스캔라인 교차 수. 복잡한 윤곽(글자, 곡선, 겹친 패스)은 100을 넘어 수백까지 커지므로 `quality`(%)에서 나오는 임계값(0~998, 6.20)과 같은 스케일이 된다. `SetFlatteningLevel` 프리셋 1~4의 0/125/250/500도 같은 스케일이다. 적응형 경로(`computeAdaptiveComplexityMap`은 0·1·2 모드)의 타일 예산 4000도 값의 합이라는 같은 단위다.

**정정.** §6.3의 "본문에서 셀 값을 더하는 동작은 찾지 못했다", §7.3의 "값은 쌓이지 않는다"를 정정한다. `this+0xbc`(세션 `+0x44`의 바이트)는 두 번째 격자의 임계값이 아니라 `computeComplexityRegionClippath`가 클립 경로를 만드는 방식을 고르는 플래그다(0이면 `getRegionPath()`, 아니면 `select(tree,4,0)` 합집합).

### 6.36 래스터 세그먼트 종류와 AA 선택 필드 — 포트 옵션 비트 1 (2026-12-26 신설)

앞선 기록(§6.35)에서 "AGM 래스터 세그먼트 생성기의 AA/비-AA 선택 필드(`SetupValidRun`의 `[paint+0xa0]+4`)의 의미"를 미확정으로 남겼다. SDK 본문에서 끝까지 추적해 확정한다.

**런 객체와 `+4`(type)·`+0x18`(stride).** `RasterPathPointsPaintServer`의 `+0xa0`은 `AGMRun2` 런 객체다. 생성자(0x39b080)가 `AGMRunBase::operator_new(0x38, 0x400)`로 만들고 `+4 = 2`, `+0x18 = 0x38`, `+8/+0x10` = 사각형 경계를 넣는다. `+4`는 런 종류다.

| `+4`  | 뜻                                             | getter (`paint+0xb8`)                                                                                                               |
| ----- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 2     | 정수 사각형 런(단일 스캔라인, `+0x18 == 0x38`) | `GetRasterSegRectangle` (0x39c230) — 정수 x·길이 스팬                                                                               |
| 3     | AA 런                                          | `GetRasterSegAARectangle` (0x39c260, stride 0x38) 또는 `GetRasterSegAAType2` (0x39c4f0) — `alphaTable`로 4×4 서브픽셀 커버리지 계산 |
| 그 밖 | 일반 다중 스캔라인 런                          | `GetRasterSegType2` (0x39c510) — 정수 스팬                                                                                          |

**type 3(AA)를 켜는 조건.** `AGMRunPtr::BuildRun`(0x5995e0)이 `DQReduce` 뒤에 type를 정한다. 인자 `param_9`가 참일 때만 좌표를 4로 나누고(`>>2`, 좌표는 ×4 고정소수점), `DQReduce`가 실패했거나 축소 사각형의 네 꼭짓점 중 하나라도 하위 2비트(`& 3`)가 0이 아니면 `type = 3`, 아니면 `type = 2`다. `param_9`가 거짓이면 type 3를 쓰지 않는다(DQReduce_T는 사각형 고속 경로 4곳에서만 `+4 = 2`, `+0x18 = 0x38`을 쓴다). `param_9`는 `RasterPathPointsPaintServer::Reduce`(0x39c790)의 `param_6`이고, 그 값은 `SetupPathPaint`(0x39b1e0)의 `bVar20 = (flags & 2) != 0`이다.

**flags의 출처.** `RasterPathPointsPaintServer::CreateShared`(0x39bd40/0x39bf00)의 `unsigned flags`는 `RasterPort::InFill`(0x437190)·`InEOFill`·`InStroke`·`Fill`(0x43c780)·`EOFill`·`Stroke`·`FillPath`·`StrokePath`·`FillDevice`·`SourceCopy`·`DrawGroup` 등이 `(*(*this + 0x318))(this)`로 읽어 그대로 넘긴다. 이 가상 슬롯은 `RasterPort::GetPortOptions`(0x4463a0, `return *(u32*)(port + 0xe0)`)다(소스 루프의 `GetPortOptions` 호출은 vtable 경유라 정적 콜 그래프에 직접 호출자로 안 잡힌다).

**`SetupPathPaint`의 flags 비트.** `flags & 2` → `bVar20`: **×4 서브픽셀 고정소수점 좌표 모드**(행렬을 ×4, `BuildRun`이 ÷4, 경계가 정수 픽셀이 아니면 AA 런). `flags & 0x400` → 스트로크 얇기 판정(`cVar14`)에만 쓰이고 채움에는 영향이 없다. 그 밖에 `0x100000`(획 두께 보정), `0x200000`(스트로크 점 정수 반올림), `0x8000000`(표현 가능성 검사 건너뜀), `0x10000000`, `0x20000`이 있다. `flags & 2`가 0이면 `bVar20 = false` → `Reduce.param_6 = false` → `BuildRun.param_9 = false` → type 3가 될 수 없다.

**격자 포트는 옵션 0x400 — 비-AA.** `AVHash2D::createNewGrid`(0x26c700)는 `CAGMNewRasterPort::NewImagePort`로 격자용 래스터 포트를 만든 뒤 **`AGMPort::PortOptions(op=1(SET), value=0x400)`**을 부른다. AGMPort 인터페이스 메서드 표(Ghidra 0x8e0d30, ELF VA 0x7e0d30)에서 `PortOptions`는 세 번째 슬롯(바이트 오프셋 `0x18`)이다: `_AGMPortOptionsProcV3_PortOptions`(0x19dda0) → `GStatePort::PortOptions`(0x3eea70, C++ vtable +0x98) → `port+0xe0 = 0x400`. `AVHash2D` 주변에서 다른 `PortOptions` 호출은 없다(`getRegionPath`의 `+0x18` 호출은 `AVPath::lineTo`). 대조로 `AVRasterizer::PrepareRasterPort`(0x282c50)는 `PortOptions(op=2(OR), 4 또는 호출자 flags)`를 켠다(평탄화 래스터라이저의 다른 포트).

**결론.** 격자 포트 옵션 0x400은 비트 1(0x2)이 꺼져 있으므로 **격자 채움(둘째 격자 흰색 클립 마스크 채움, 첫 격자 복잡도 채움)은 전부 비-AA 정수 스팬(type 2 사각형 또는 일반 Type2)으로 칠한다.** 셀은 완전히 덮이거나 아니거나 둘 중 하나다. "셀 워드 != 0"은 "그 셀이 비-AA 스팬에 포함됐다"는 뜻이고, 경계 셀의 포함 여부는 정수 스팬 규칙이 정한다. ISO 32000-1:2008 §11.3.7.2 NOTE 2는 경계 픽셀의 안티에일리어싱(부분 커버리지)을 허용할 뿐 요구하지 않는데, 격자 경로는 그 기능(옵션 비트 1)을 켜지 않는다. **비-AA 스팬 규칙 (DQ).** `ReduceLine_T`(nm 0x4a09e0, Ghidra 0x5a09e0, 16·32비트 판)는 각 정수 스캔라인 밴드 `[y, y+1]`마다 에지가 밴드 안에서 훑는 x-범위를 transspan으로 만든다. 행은 `floor(ymin)`부터 `floor(ymax)`까지이고 y-구간은 반열림(위 끝점 `ymax` 제외), x는 에지 직선 보간(16.16 고정소수점, `AGMFixMul`/`AGMFixDiv`)이다. `DQReduce3Fill_T`(int 판 0x5a4b30·0x5a5f50)는 transspan을 왼쪽 끝(`x0`) 순으로 정렬해 비영 권선으로 묶고, 스팬은 `start = floor(x_left)` (`>>16`), `end = ceil(x_right)` (`(x + 0xffff) >> 16`), `end <= start`이면 `end = start + 1`(최소 1픽셀)로 방출한다(16비트 판 0x4a299f 부근: `iVar11 = (max + 0xffff) >> 0x10`, `iVar16 = x >> 0x10`, `(uint)(end <= start) + end`). 사각형 고속 경로(`DQReduce1_T`)도 같은 규칙이다: `left = floor(minX)`, `right = ceil(maxX)`, `bottom = floor(minY)`, `top = ceil(maxY)`.

**앞단 float32 파이프라인.** PDF 수치 토큰은 `strtod`로 double로 읽은 뒤 `cvtsd2ss`로 float32로 좁힌다(pdfl 0x1f364e 부근: `movsd` → `cvtsd2ss` → `PushFloatOperand(float)`). `cm`은 float32 `Concat(M, CTM)`(pdfl 0x3e22f0)로 합성한다: `out0 = M0*C0 + M1*C2`, `out1 = M0*C1 + M1*C3`, `out2 = M2*C0 + M3*C2`, `out3 = M2*C1 + M3*C3`, `out4 = C4 + (M4*C0 + M5*C2)`, `out5 = C5 + (M4*C1 + M5*C3)`. 사용자 좌표→페이지 좌표 변환은 float32 `AVITransformPathStreamAPI::moveTo`(AGM 0x14c3f0): `x' = (m0*x + m2*y) + m4`, `y' = (m3*y + m1*x) + m5`. 격자의 페이지→셀 행렬은 `AVHash2D::init`(0x26c280)이 float32로 만들어 `AGMGStatePort::SetMatrix`(인터페이스 메서드 표의 18번 슬롯, ops+0x90)로 포트에 넘긴다: `sx = (float)gw / (right - left)`, `sy = (float)gh / (top - bottom)`, `tx = ((-x0)*sx - 0.0f*y0) + 0.0f`, `ty = ((-x0)*0.0f - sy*y0) + 0.0f`(값은 rect의 float 필드와 float 나눗셈으로 계산). 격자 채움 시 이 행렬로 페이지 float 점을 `(sx*x + 0*y) + tx` 순서로 float32 변환한 값이 16.16 변환의 입력이 된다.

**고정소수점 파이프라인.** 입력 좌표→16.16 변환은 `DevicePathFixed<int,_t_BRVFixedPoint,...>`(nm 0x28bbb0)의 `roundss`(floor) + `cvttss2si`: `floor(v * 65536.0f + 0.5f)`(단정밀도)이다. 보간은 `AGMFixMul(long,long)`(nm 0x2445e0: 피연산자가 `[0,2^31)`이면 `(int32)((a*b)>>16)` 절단, 아니면 `(a*b + 0x8000)>>16` 반올림)과 `AGMFixDiv(long,long)`(nm 0x244660: 두 값이 `[0,2^31)`이면 `(float)a/(float)b*65536.0f` 절단, 아니면 double에 ±0.5 반올림)로 계산한다. 기울기 `slope = AGMFixDiv(dx, dy)`, 첫 행 경계 `x0 + AGMFixMul(0x10000 - (y0 & 0xffff), slope)`, 이후 행은 `+slope` 누적이다.

**DQ 16/32비트 변형.** `RasterPathPaintServer_Create`는 경로 경계(`GetBounds`)가 상수 `_DAT_006fc4f0` = {-16001, -16001, 16001, 16001} *안쪽*이면 `TAGMRun<short,...>`(소형 좌표, 16비트 DQ)을, 밖이면 `<int,long>`을 만든다. 16비트 DQ는 `AGMFixMul(int,int)` = `((uint64)a*b) >> 16` 저32비트(반올림 없음), `AGMFixDiv(int,int)` = `(int)((float)a/(float)b*65536.0f)` 절단만 사용하고(음수 피연산자에서도 double 분기 없음), 32비트 DQ는 앞의 `AGMFixMul(long,long)`/`AGMFixDiv(long,long)`(범위 밖 ±0.5 반올림)을 쓴다. 격자 좌표는 항상 ±16001 안이라 실제로는 16비트 변형이 쓰인다.

**곡선 평탄화.** 격자 경로의 곡선은 두 곳 모두 `AVFlattenCurvePathStreamAPI::flattenCurve`(AGM 0x26ceb0)가 float32로 평탄화한다. 알고리즘: `p0,p3`(끝점) 기준으로 `p1`이 직선 1/3점에서 벗어난 거리²(`dx = x3-x0`; `p1 - (dx*0.33333334 + x0)` 등)가 허용치 `tol` 이상이면 분할, 아니면 `p2`의 2/3점 편차도 같은 조건으로 검사(둘 다 `tol` 미만이거나 깊이 17이면 `p0→p3` 현으로 방출); 분할은 de Casteljau(float32 연산 순서 그대로)로 두 구간에 재귀 호출한다. 허용치는 경로 용도에 따라 다르다: 윤곽(`AVPathSegmentMarker`)은 `this+0x30 = 0.0625`, 격자 채움(`AVHash2D::fill`의 스트림 API)은 `0.0001 / max(1e-10, det)`이며 `det = m0*m3 - m1*m2`는 포트 gstate 행렬(페이지→셀)의 행렬식이다(= `sx*sy`). 이 평탄화가 포트 앞에서 일어나므로 격자 경로에서는 DQ의 `ReduceCurve_T`가 쓰이지 않는다.

**scanLine의 정확한 산술.** `AVPathSegmentMarker::lineTo`(0x252e00)·`curveTo`(0x252d40)는 입력 점을 float32로 `(m0*x + m2*y) + m4` 변환해 **셀 좌표 float**로 만든 뒤, `curveTo`는 그 셀 좌표 제어점으로 `flattenCurve`(허용치 0.0625 = 셀 단위², 깊이 17)를 돌린다. `scanLine`(0x252ea0)은 float 셀 좌표에서 지배축(`|dy| <= |dx|` → x 우세; 동률은 p2 쪽)을 따라 `roundss` floor로 열/행을 정하고, 첫 점에서 끝점까지 `(Δ)/float(열수|행수)`를 float32로 누적하며 단계마다 한 셀을 본다(열/행이 1칸도 넘지 않으면 시작 끝점의 `floor` 셀 하나). `closePath`(0x252e80)는 `scanLine(current, subpath_start)`를 부른 뒤 current = start (0길이 세그먼트도 단일 셀 bump). 미닫힌 서브패스는 윤곽 스캔에 암시적 닫힘이 없다. 마스크/셀 조건은 grid2 != 0 && grid1 != 0, 증가는 0xFFFF 포화.

**모드 0/1 경로 마킹 (`AVHash2D::mark` → `fill`).** mode 0은 필터 없이 모든 leaf를 `mark(leaf, alphaRegDrawBlendModeCB)`로 칠한다(leaf 타입 1=stroke leaf는 `stroke(...)`, 그 밖은 `fill(path)`); fill 경로는 DQ 비-AA 스팬으로 덮인 셀에 콜백 코드를 덮어쓴다 — `alphaRegDrawBlendModeCB`: 1, `complRegSmoothShadeDrawBlendModeCB`: 그려진 코드가 100/25면 100, 1이면 25, 그 외 0. mode 1은 셰이딩 서버 타입 1·2인 leaf만 `complRegSmoothShadeDrawBlendModeCB`로 채운다(타입 2는 두 번). `GridHash2D::FillPath`/`MarkRect`(스팬 경계)와 `GridLeaf{outline, clips, mark_kind, shade_code}`가 이 동작을 구현한다.

**폼 오버랩 교차 횟수 (§6.28).** `AVHash2DFormOverlapDetector::visitDictGroup`은 `resetIntersectionCount(0)` → `mark(leaf, intersectionCountBlendModeCB)` → `checkLastIntersectionCount`로 폼 경로가 이미 표시된 셀(값 > 0)과 겹치는지(above>0 → overlap, below>0 또는 미표시/경계 밖 → not_overlap)를 판정한다. `GridHash2D::CountIntersect(path, threshold, leaf_bounds)`가 이를 구현한다(시험 포함). 나머지 감지기(AlphaRegion/ComplexTexts/UnderneathObject)의 격자 표시 규칙과 복잡 텍스트 목록 모델은 `grid_heuristic.{hpp,cpp}`에 구현됐고, `ComplexTexts`의 셀 입력/목록 ID 의미는 `AddCurTextToList`로 확정했다(6.28, 7.4).

**포트 클립 (`openPathClip`).** `AVHash2D::openPathClip(path)`은 fill 허용치 스트림(`+0x30` = 0.0001/det)으로 경로를 포트에 그린 뒤 짝수/비짝수 여부(`path+0x18`)에 따라 포트 `+0xe0`(EOClip)·`+0xd8`(Clip)을 불러 **포트 클립**을 설정한다; 이후 같은 포트의 fill(`mark`/`fill` 마킹 포함)은 이 클립으로 제한된다. `GridHash2D::FillPath`의 `clip_layers` 인자와 `ComputeComplexityGrid`가 leaf별 `clips`를 전달해 이 동작을 재현한다(각 층의 DQ 스팬과 교차). 스트로크 leaf(`AVHash2D::mark` → `stroke(path, StrokeParams, matrix, cb)`)는 `StrokeParams`·행렬로 경로를 스트로크(AGM `PathStroker`)한 뒤 같은 fill 콜백으로 마킹한다 — 스트로커 이식이 남아 있다.

**모드 3 intersect.** `visitLeaf`의 mode 3 분기는 `resetIntersectionFlags(this+0xb8)`(임계값) 후 `mark(leaf, intersectBlendModeCB)`로 채운 셀들을 임계값과 비교해 thread-local 두 플래그(위/아래)를 세우고 — 아무것도 안 서면 '아래' 강제 — `checkLastIntersection`이 leaf 경계가 격자 rect 밖이면 '아래'를 세운 뒤, 위 && !아래 → leaf flag |= 4, 위 && 아래 → |= 0x100, 위 아님 → 무표시로 분류한다. `GridHash2D::IntersectLeaf`/`MarkIntersectSelection`이 이를 구현한다. (`AVHash2D::openPathClip`은 fill 허용치의 스트림으로 경로를 포트 클립으로 설정(짝수/비짝수에 따라 `+0xe0`/`+0xd8`) — stroke leaf의 `AVHash2D::stroke`는 `StrokeParams`·행렬로 경로를 스트로크해 같은 fill 콜백으로 마킹한다.)

**격자 초기화 float32.** `AVHash2D::init`(0x26c280)은 폭·높이를 rect float 필드의 float 뺄셈으로, 셀을 `72.0f/a`, 격자 크기를 `ceilf(width/cell)`(divps+roundps)로, 셀 버퍼 초과 시 `sqrtf(width*height*4/max_bytes)`로 한 번 확장한다. `GridHash2D::Init`이 이를 float32로 미러한다.

**구현.** `pdf_rewriter.cpp` 인터프리터가 float32 `ctm_f`(cm마다 `Concat` 공식)와 float32 페이지 좌표 `subpaths_f`(토큰 float32 + `moveTo` 변환 공식)를 나란히 유지해 격자 데이터(윤곽·클립 층)에 넘긴다. `grid_heuristic.cpp`의 `MakeGridMatrix`/`ApplyGridMatrix`가 `AVHash2D::init`의 float32 격자 행렬과 `DevicePathFixed`의 `(m0*x + m2*y) + m4` 변환을 그대로 재현하고, `FlattenCurveSdk`/`FlattenSdkPath`가 `flattenCurve` float32 재귀를 그대로 구현한다(경로는 `SdkPath`의 cubic 세그먼트로 보존되고, 윤곽은 0.0625, 클립 채움은 `0.0001/max(1e-10, sx*sy)`의 허용치로 평탄화). `GridHash2D::SetClipMask`의 `RasterizeClipLayer`가 이 규칙을 그대로 구현한다: 행 밴드마다 에지별 x-구간(반열림 y)을 16.16 고정소수점 파이프라인(`ToFixed`·`FixMul`·`FixDiv`)으로 계산해 x0으로 정렬하고, 비영 권선(또는 `W*`면 짝수-홀수 패리티)으로 스팬을 만들고, `[floor(left), ceil(right))`(빈 범위면 +1) 셀을 표시한다. 층은 `ClipLayer{subpaths, even_odd}`로 `W`/`W*`를 구분하며(`pdf_rewriter.cpp` 인터프리터가 `W*`에 `even_odd=true`), 층들은 AND로 교차한다. 면적·표본 근사는 없다.

---

### 6.37 DQReduce3Fill 융합 규칙·스트로크 leaf·휴리스틱 (2026-12-26 신설)

**DQReduce3Fill 래퍼와 템플릿 (0x5a12b0).** `DQReduce3Fill(minmax1, minmax2, n, run, param_5, param_6)`은 `param_6`이 참이면 `DQReduce3Fill_T<..., true>`(0x5a4b30, int/long 판 0x5a4b30)을, 거짓이면 `DQReduce3Fill_T<..., false>`(0x5a5f50, 16비트 판 0x5a2770/0x5a3d00)를 실행한다. 템플릿 bool은 **채움 규칙**이다: `true`는 에지별 transspan 플래그(+0x21)를 체인으로 합쳐(`bVar20 &= next flags`) 짝을 이루는 **even-odd** 채움, `false`는 에지의 권선 증분(`edge+3`)을 합해 0이 될 때 닫는 **non-zero winding** 채움. `param_5`는 행 누적 스팬(`pAVar26`)과의 중복/포함 검사 경로를 고르는 최적화 옵션으로, 두 경로 모두 같은 스팬 집합을 만든다.

**스팬 기록과 병합.** 스팬은 `{count=1, start, end}`(int; 12바이트)로 방출된다. `end = ceil(x_right) = (x_right + 0xffff) >> 16`, `start = floor(x_left) = x_left >> 16`, 최소 폭 보정 `end += (end == start)`. 방출 시 기존 마지막 스팬 끝(`last_end`)과 비교해 `last_end < start`이면 새로 추가, `last_end < end`이면 `last_end = end`로 **인접/겹침 스팬을 병합**하고 포함된 스팬은 버린다. 이전 행/이전 스팬 목록에 포함되는 스팬도 중복 방출하지 않는다.

**MergeScanHFlags(long,\_t_TransSpan64) (0x5a1130).** 스캔라인 수준의 수평 transspan 병합기. transspan 플래그 바이트(+0x20)의 상태는 `0x1`(유효), `0x3`/`0x5`(끝점 일치로 확장), `0x8`(거부)이며, `0xf9` 마스크로 분기한다. `param_2`(허용 플래그)와 `param_3`(방향)에 따라 새 스팬 [param_5,param_6]을 기존 [x0,x1]에 합칠지, `0x8`로 폐기할지 결정한다.

**스트로크 leaf (`AVHash2D::stroke` 0x26d120, `AVStrokeLeafNode`) — 2026-12-26 정밀 재분석.** `StrokeParams`(60B? 0x60B) 필드: `+0x4` width(기본 1.0), `+0x8` cap(0), `+0xc` endCap(0), `+0x10` join(0), `+0x14` miterLimit(10.0, `SetMiterLimit`은 `max(1.0, v)`), `+0x18` **stroke-adjust 바이트(기본 1**, `SetStrokeAdjust`), `+0x1c` 최소 획 굵기(기본 0.75, `SetMinStrokeWidth`는 `max(0,v)`), `+0x20` dash 개수, `+0x28` dash 배열(인라인 `+0x34`, 용량 `+0x5c`=10), `+0x30` dash phase. `AVHash2D::stroke(path, StrokeParams*, matrix, cb)`는 fill과 같은 허용치 `0.0001/max(1e-10,det)`로 `AVFlattenCurvePathStreamAPI`를 통해 경로를 **페이지(사용자) 공간에서** 먼저 평탄화한 뒤(`AVPath::vt+0x40`), 포트 `vt+0x120`(4)·`vt+0x148`로 행렬 설정·`AVStrokeLeafNode::draw(StrokeParams*, port)`(0x291850: `vt+0x158`=width, `vt+0x160`=dash, `vt+0x168`=cap, `vt+0x170`=join, `vt+0x178`=miter, `vt+0x180`=stroke-adjust `+0x18`)·`vt+0x180`(0) 순으로 그린다. `AVAGMPortAdapter::Stroke`(0x277160)는 행렬이 항등이 아니면 `vt+0x148`로 설정하고 paint 서버의 행렬을 변환한 뒤 `AVStrokeLeafNode::draw(StrokeParams*, CAGMPort&)`를 부른다. `getOutline`(0x2918e0)은 StrokeParams 사본을 만들어 **`SetStrokeAdjust(false)`**로 강제하고(→ `computeActualStrokeWidth`의 `thin`이 꺼짐), 최소 획 굵기 `param_5 > 0`이면 행렬이 항등일 때 `width < min → width=min`, 일반 행렬은 열 노름 `sqrt(max(m0²+m1², m2²+m3²))` 기준 `width*col < min → width = min/col`로 올린다. 이어 `flatness = pathDPI != 0 ? 9.0/pathDPI : 0.125`(pathDPI = 포트 `+0x108` = 세션 `+0x20`, 기본 150 → 0.06)로 `StrokeParams::StrokePath(out, sp, path, flatness, matrix, false, false)`(0x447ac0/0x447720)을 부른다. 후자는 (1) flatness ≠ 1이면 행렬 **선형부만** `1/flatness`로 스케일하고, (2) `computeActualStrokeWidth(thin = !param7 && sp+0x18, width, matrix_scaled, precision=0, param_5=false)`를 불러, (3) `AGM4PathStrokerParams`(+0x58=6, +0x78=0.25, +0x7c=0.0625, +0x81=thin 정책 결과, +0x84=보정 선폭)로 `PathStroker`를 생성한다(선폭 ≤ 64면 직접, > 64면 `downsizeAndStroke` 0x627e00). 점 2개짜리 직선은 `QuickStrokeLine`(0x6209e0), 길이 0 윤곽은 `handleNoOffsetContour`, 그 외 `ThickContourStroker`/`DashContourStroker`. 그 후 `DevicePathOld(..., matrix, 72.0/pathDPI, false)`로 원래 행렬을 적용해 AVArrayPath 외곽선을 만든다.

**`PathStrokerParams::computeActualStrokeWidth`(0x626d60) 정확 규칙.** 행렬 2×2의 특이값 `s_max ≥ s_min`(대각이면 `|m0|,|m3|`; 일반은 `M^T M` 고유값의 sqrt)에 대해 `w_dev = width * s_max`(float32), `near_uniform = (s_max - s_min) <= 0.01*s_min`. 스냅은 **`thin && near_uniform && w_dev <= 1000.0 && s_max > 0`**일 때만: `param_5(alternate_snap) ? max(0, w_dev - 0.25) : max(0, floor(w_dev + 0.5) - 1)`을 스냅 폭으로 하고 사용자 폭을 `스냅폭 / s_max`로 바꾼다. 하한은 `precision / s_min`(호출자가 준 precision; `s_min < 1`이면 `precision >= FLT_MAX*s_min`일 때 `"unreasonable stroke width"` 예외; `s_min <= 0`이면 precision=0에서도 `0>=0`으로 예외). 반환값은 `max(보정폭, precision/s_min)`. `StrokeParams::StrokePath`와 `RasterPathPointsPaintServer::SetupPathPaint`(0x39b1e0) 모두 **precision=0, param_5=false**로 호출하므로 하한 항은 0(비활성)이고 `alternate_snap`도 쓰이지 않는다. `AVStrokeLeafNode::getOutline` 경로는 stroke-adjust를 false로 만들어 스냅도 끄지만, `AVHash2D::stroke`가 쓰는 포트 경로(`AVStrokeLeafNode::draw`→`RasterPathPointsPaintServer`)는 `StrokeParams+0x18`(기본 1)을 그대로 쓰므로 스냅이 켜진다. `PathStrokerParams::GetUserSpacePrecision`(0x6278a0) = `max(2^-15, 0.25 / s_max(matrix))`.

**`actuallyDoThinStroke`(0x626900) 4정책.** `w_dev = width * s_max`에 대해: 정책 0=항상 false, 1=`w_dev < (flag ? 1.5 : 1.0)`, 2=`w_dev < (flag ? 1.185 : 0.5)`, 3=`flag ? w_dev < 0.5 : w_dev == 0`. `RasterPathPointsPaintServer::SetupPathPaint`은 포트 옵션 비트 `0x20000`(→정책 1) / 없음(정책 2)을 고르고 `IsRepresentable`이 거짓이거나 옵션 비트 `0x400`(격자 포트)이면 정책 2→**0(`Never`)**로 덮는다. 정책 결과가 참이면 `PathStrokerParams+0x81=1`이 되어 `PathStroker`가 빈 외곽선을 낸다(가는 선은 별도 hairline 경로가 처리).

**둥근 조인·캡 = 고정 베지어 호.** `ThickContourStroker::addRoundJoin`(0x6223d0)은 `CArcGenerator`(0x6243a0)로 호를 **3차 베지어**로 바꾼다: 호를 최대 90° 구간으로 나누고 각 구간 스윕 θ에 대해 인덱스 `i = floor(cosθ*128 + 0.5)`(0..128 clamp)로 `gLambdaTable`(0x66f950, 129개 float)의 `λ = (4/3) tan(acos(i/128)/4)`를 읽어 제어점 `P0 + λ r rot90(u0)`, `P1 - λ r rot90(u1)`를 만든다(i=0 → 0.5522848 = 90°호 κ, i=128 → 0). `getHalfCircle`(0x621490)도 0.5522848 두 구간의 반원 베지어다. 따라서 외곽선은 호를 선분으로 테셀레이션하지 않고 **베지어로 남긴 뒤** 래스터화 단계의 곡선 평탄화(격자 경로 `AVFlattenCurvePathStreamAPI` 허용치 0.0001/det)가 처리한다.

**ISO 32000-1:2008 근거.** §8.4.3.2 Line Width: "stroking a path shall entail painting all points whose perpendicular distance from the path **in user space** is less than or equal to half the line width"; CTM이 축마다 다르게 스케일하면 "the thickness of stroked lines in device space shall vary according to their orientation"; "A line width of 0 shall denote the thinnest line that can be rendered at device resolution: 1 device pixel wide". §8.4.3.3 Table 54: cap 0 butt / 1 round(반원 지름=선폭) / 2 projecting square(반폭 연장); §8.4.3.4 join 0 miter / 1 round / 2 bevel; §8.4.3.5 miter limit(≥1); §8.4.3.6 dash pattern/phase. §10.6.2 Flatness Tolerance: 평탄화 오차는 **device pixel** 단위 최대 거리. §10.6.4 Scan Conversion Rules: 픽셀은 반열림 `[i,i+1)`, 영역이 아주 작아도 교차하는 픽셀을 칠하며, 영폭 획은 구현 정의 가능(예: 영폭 직사각형은 1픽셀 선). §10.6.5 Automatic Stroke Adjustment: stroke adjustment가 켜지면 선폭·끝점을 장치 격자에 맞춰 균일 두께로 조정하고 "no more than half a pixel different", "요청 선폭(장치 공간)이 0.5픽셀 미만이면 단일 픽셀 선으로 그린다".

**구현 (`src/stroke.{hpp,cpp}`, `src/path_stroker_runner.{hpp,cpp}`, `GridHash2D::StrokePath`) — 2026-12-26 갱신.** `StrokeStyle`이 `stroke_adjust`(+0x18, 기본 true), `alternate_snap`(param_5, 기본 false), `precision`(기본 0), `path_dpi`(기본 150), `min_stroke_width`(기본 0), `thin_policy`(격자 포트 0x400 → `kNever`)를 그대로 담는다. **별도 ISO 스트로커는 제거했다.** `StrokeOutlinePath`(정의는 `path_stroker_runner.cpp`)는 `PathStrokerInputFromSdkPath` → `RunPathStroker`(AGM `PathStroker` 0x527a70: `ContourGenerator`→`OffsetComputerLoop`→`ThickContourStroker`/`DashContourStroker`) → `StrokePathToSdkPath`로 외곽선을 만든다. `GridHash2D::StrokePath`는 (1) `AVHash2D::stroke`처럼 입력 경로를 페이지 공간에서 `0.0001/det`로 평탄화(열림/닫힘 보존), (2) `getOutline`의 최소 획 굵기 보정, (3) `flatness = 9/pathDPI`, 행렬 선형부 `1/flatness` 스케일, `ComputeActualStrokeWidth(stroke_adjust, precision, alternate_snap)` 실행, (4) `ActuallyDoThinStroke`(격자 정책 kNever) 확인, (5) 결과 사용자 폭으로 `StrokeOutlinePath` 실행(영폭이면 1 device pixel = 1셀 헤어라인), (6) float32 격자 행렬로 외곽선 제어점을 셀 공간에 옮기고(`DevicePathFixed`) `FlattenSdkPath(fill_tol)`로 베지어 호를 평탄화, (7) 비-AA DQ 스팬으로 마킹한다. `GridLeaf{stroked, stroke}`가 `ComputeComplexityGrid`에서 `StrokePath`로 분기하고 phase 2(`AddOutline`)는 생략한다(§6.4 `visitStrokeLeaf`). 평탄화 출력의 `S/s`·`B/b`는 `pdf_rewriter.cpp`의 `emit_stroke`가 같은 `PathStrokerOutlineSdkPath`로 사용자 공간 외곽선을 만든 뒤 CTM으로 사상해 불투명 벡터 채움으로 출력한다.

**AlphaRegionHeuristic::visitLeaf (0x2434d0).** `flags & 1 == 0`이면 `resetIntersectionFlags(0)` → `mark(leaf, intersectBlendModeCB)` → `checkLastIntersection(rect)`(임계값 0)에서 '위'이면 `flags |= 2`; `flags & 2 == 0`이면 종료. `flags & 1 != 0`이면 색 서버의 artTree(`vt+0x20`)와 서버 객체 타입(`vt+0x10` → 객체 vtable[0])을 보고, artTree가 있거나(≠0) 타입이 3이 아니면 `alphaRegDrawBlendModeCB`(코드 1)로 마킹하고 `flags |= 2`. 그 후 스트로크 leaf면 `expandStroke`, 색/알파 서버면 `expandPattern` 두 번, 색 서버의 artTree가 있으면 leaf 클립 아래에서 artTree를 순회한다. 구현: `AlphaRegionVisitLeaf`(flags 갱신·확장 필요 여부 반환).

**UnderneathObjectDetector (0x296cf0/0x296f60).** `visitLeaf`: 색 서버의 artTree가 0이면 코드 1 마킹; `color_has_art_tree || alpha_has_art_tree`면 leaf 클립 아래로 하강(`visitLeaf` 재귀). `visitDictGroup`: 경계 rect 경로를 임시 leaf로 만들어 임계값 0 교차 검사(`f1`이면 노드에 2 전달). 구현: `UnderneathObjectVisitLeaf`(마킹·하강 여부), `UnderneathDictGroupOverlaps`.

**FormOverlapDetector (0x28... visitLeaf/visitDictGroup).** `visitLeaf`: `flags & 1`이면 코드 1 마킹. `visitDictGroup`: 경계 rect의 `CountIntersect(임계값 0)`. 구현: `FormOverlapVisitLeaf`, `FormOverlapDictGroup`.

**ComplexTextsHeuristic (0x28aaf0·0x28ad70·0x28afc0·0x28a190·0x28a5d0·0x28a860).** `AVTextComplexityHash2D`가 격자 셀마다 텍스트 그룹 목록 ID(16비트 셀 값)와 텍스트 레코드(그룹 ptr `+0`, 마지막 객체 `+8`, 누적값 `+0xc`)를 관리한다. `enterText`/`enterTextBlendModeCB`: 텍스트 클립 그룹 경계 경로가 덮는 셀마다 기존 ID가 없으면 새 목록 ID를 만들고 그룹 레코드를 목록에 추가(그룹당 레코드 1개 재사용). `drawObjectBlendModeCB`: 그려진 객체가 덮는 셀의 목록을 돌며 레코드의 마지막 객체 ID `+8`이 현재 객체(`this+0xa0`, `fillPath`가 증가)와 다르면 `+8` 갱신·`+0xc += code`(`visitLeaf`는 1, 텍스트 경계는 `session+0x34`). `getComplexTexts(threshold)`는 `+0xc > threshold`인 그룹을 반환하고 `convertComplexTextsToOutlines`가 그 텍스트 클립 그룹을 `getOutline`→`replaceWithMaskedNode`로 외곽선 마스크로 바꾼다. 구현: `TextComplexityGrid::EnterTextGroup/DrawObject/GetComplexTexts`.

**복잡 영역 타일 래스터화.** `pdf_rewriter.cpp`가 `quality`(CLI 6번째 인자)를 받아 §6.20 공식으로 격자 임계값을 정하고, `has_complex_regions`이면 `GridHash2D::GetNextTile`로 복잡 타일을 열거해 각 타일 rect를 `RasterizeRgb`/`RasterizeCmyk`(색 모델은 `page_uses_cmyk` 람다)의 bbox로 렌더링해 벡터 출력 위에 이미지로 덧붙인다. quality 100(기본)은 임계값 0xFFFF라 타일이 없다.

## 7. 최종 결론 (2026-12-25)

바이너리의 평탄화는 다음 절차다. 투명도가 있는 페이지를 알파 영역과 복잡 영역으로 표시한다. 페이지를 겹침별 원자 영역으로 나누고 영역마다 평탄화 방법을 고른다. 남은 복잡 영역을 타일로 래스터화한다. 글자는 글자 모양의 클립으로 남긴다.

### 7.1 구현에 쓸 수 있는 확정된 값

| 항목                                         | 값                                                                                                                                    | 절         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 격자의 셀 크기                               | `72.0 / a`. 복잡 영역 격자와 알파 영역 격자는 `a`가 기본 2.0이라 셀은 36 단위다. 아래 객체를 찾는 격자는 `a`가 36.0이라 셀은 2 단위다 | 6.6, 6.7   |
| 첫 격자의 임계값                             | 평탄화 수준 1부터 4까지 0, 125, 250, 500. 수준 5는 -1                                                                                 | 6.5        |
| `+0xbc`(클립 경로 방식 플래그, 세션 `+0x44`) | 0. 평탄화 수준 4에서 1                                                                                                                | 6.5, 6.35  |
| 적응형 임계값                                | `session+0x68`. 기본값은 4000이다                                                                                                     | 6.7        |
| 최대 이미지 크기와 하한                      | 4,194,304와 524,288. 한도를 넘으면 한도를 절반으로 줄인다                                                                             | 6.5        |
| 원자 영역 경로를 합칠 수 있는 한도           | `session+0x4c`. 기본값은 3000이고 수준 4에서는 10000이다                                                                              | 6.14       |
| 래스터 축척                                  | `session+0x28 / 72.0`. 기본값은 300.0이다                                                                                             | 6.12, 6.15 |
| 래스터 사각형                                | 경계에 축척을 곱한다. 최솟값은 내림하고 최댓값은 올림한다. 각 변을 1 넓힌다                                                           | 6.12, 6.15 |
| 픽셀당 비용                                  | 5바이트                                                                                                                               | 6.15       |
| 불투명한 것으로 볼 알파                      | `(uint8)(알파 × 255.0 + 0.5) == 255`                                                                                                  | 6.8        |
| 재귀 깊이 한도                               | `session+0xb4`. 설정의 `SetMaxFlatteningRecursion`이 값을 넣는다                                                                      | 6.12       |
| 시간 한도                                    | `session+0xb8`. 설정의 `SetMaxFlatteningTime`이 값을 넣는다. 넘으면 글자 영역을 건너뛴다                                              | 6.12       |
| 타일 옵션                                    | 0은 타일 없음, 1은 규칙적 격자, 2는 적응형                                                                                            | 6.11       |

### 7.2 ISO 32000-1:2008와의 대응

| 규격                        | 내용                                                                      | 바이너리                                                                                                                                                                            | 절          |
| --------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 11.3.4 블렌딩 색 공간       | 감산 색 공간(DeviceCMYK, Separation, DeviceN)의 색 값은 보완해서 계산한다 | `SUB` 계열 템플릿이 잉크 값으로 같은 식을 계산한다. `Multiply`는 두 값의 곱이다                                                                                                     | 6.2, 6.16   |
| 11.3.5 블렌드 모드          | 분리 가능한 블렌드 모드만 특수색에 쓴다                                   | `Composite`가 특수색에서는 다섯 모드와 16 이상의 모드만 남긴다                                                                                                                      | 6.17        |
| 11.3.5 표 136               | 표준 분리 가능 블렌드 모드의 식                                           | 읽은 11개 모드의 식이 모두 일치한다                                                                                                                                                 | 6.16        |
| 11.3.5 표 137               | 비분리 블렌드 모드(Hue/Saturation/Color/Luminosity)                       | `BlendOneColor`의 모드 분기(0xc~0xf)가 `*BlendRowHue`/`*BlendRowSaturation`/`*BlendRowColor`/`*BlendRowLuminosity`로 분배한다. RGB float 식이 표 137과 일치하고 CMYK는 `^0xff` 보완 | 6.21, 6.27  |
| 11.6.6 투명도 그룹          | 그룹의 격리와 녹아웃 플래그                                               | `CompositorState`의 `+0x98`과 `+0x99`에 저장한다                                                                                                                                    | 2.5.3, 6.17 |
| 11.6.4 모양과 불투명도 지정 | 확장 그래픽 상태의 상수 알파                                              | `findObjectsInAlphaRegion`이 상수 알파로 그린 리프를 찾아 표시한다                                                                                                                  | 6.6         |

### 7.3 내 구현과 바이너리의 차이 (2026-12-26 갱신)

| 항목             | 바이너리                                                                                                                         | 현재 내 구현                                                                                                       | 절             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------- |
| 셀 값            | 그리는 쪽이 넘긴 코드(1, 25, 100) + 2단계 윤곽 교차 수(6.35)                                                                     | 동일: `GridHash2D`의 `MarkRect`/`FillPath` 코드, `AddOutline` 누적. 겹침 수 모델 제거                             | 5.2, 6.3, 6.35 |
| 영역 나누기      | 모든 경로를 평면 맵 arrangement로 나누고 면마다 평탄화 방법을 고른다                                                            | `FlattenRegions`(평면 맵: 전 쌍 교차 + half-edge 면 + ear clipping + 면별 스택 합성)로 같은 원자 영역 분해 수행   | 6.14, 6.25     |
| 평탄화 방법      | 일정한 색, 그라디언트 보존/상수 접기, 글자 클립, 래스터화 중 선택                                                              | 평면 맵 벡터 채움, `TryBakeShading`+상수 셰이딩 벡터 채움 접기(`DetectConstantShading`), `WriteTextClip`, 색모델 보존 래스터 | 6.12, 6.26     |
| 복잡 영역의 출력 | 평평한 색 또는 이미지; 칸 수 예산으로 타일 크기 결정                                                                             | `GridHash2D::GetNextTile` 타일을 bbox로 래스터화(현재 예산은 무제한 인자). 타일 실패 시 빈 문자열을 무시하지 않고 페이지 폴백/실패 처리 | 6.15           |
| 타일 처리        | 임베디드 타일 매니저(옵션 0/1/2)는 타일마다 클립을 걸어 다시 그린다; 일반 경로(6.20)는 한 번의 `ShowPage`로 복잡 영역을 래스터화 | `TileManager`가 옵션 0/1/2·adaptiveTilePage·nextTile/current/port를 구현하고 `flatten` 선택 인자로 배선. 타일 모드는 타일별 색모델 보존 래스터 출력(시각 동일, 벡터 재출력은 일반 모드 담당) | 6.10, 6.11, 6.20 |
| 래스터 사각형    | 픽셀 격자에 맞춘 정수 사각형에 1픽셀 여유                                                                                        | `RasterizeCmyk/Rgb`의 bbox를 `floor(min)-1`/`ceil(max)+1`로 자르고 그 사각형에 배치                              | 6.12, 6.18     |
| 알파 판정        | 8비트로 바꿨을 때 255이면 불투명                                                                                                 | `RoundsToOpaque(α)=α·255≥254.5`와 pdfium 객체 판정 결합                                                            | 6.8            |
| 글자             | 글자를 클립/마스크로 남긴다                                                                                                       | `WriteTextClip`(Tr 7 글리프 클립 + 합성색 채움), 흰 배경 단독은 `/ca` 베이크                                      | 6.12, 6.13     |
| 획               | `strokeToFill`/`expandStroke`는 AGM `PathStroker`(`getOutline`)로 획 외곽선을 채움으로 변환                                      | `emit_stroke`가 SDK 포팅 `RunPathStroker`/`PathStrokerOutlineSdkPath`로 S/s·B/b 획을 벡터 채움으로 변환. `StrokeOutlinePath`도 같은 파이프라인 사용(별도 ISO 스트로커 제거) | 6.37, 7.4      |

**해소한 갭(2026-12-26).** ① `S/s`(및 `B/b`) 획→채움 배선 + `GridHash2D::StrokePath`를 검증된 AGM 스트로커로 재배선(프로브 C2에 다중 세그먼트 square/round cap·round dot 추가, max delta 4.77e-7). ② `ThickContourStroker::addCap` square의 바이너리 정확 동작(prev+ext 덮어쓰기, mirror+ext, 상태 last_offset=mirror), `addJoin` 근접 비교 대상 `s` 및 invalid join throw, `PathStroker` QuickStrokeLine은 점 **정확히 2개** 조건 수정. ③ `TextComplexityGrid::AddCurTextToList`의 셀 워드 의미(0=새 목록, 비영=1-기반 목록 ID)와 셀 API를 정확히 모델링. ④ `DQReduce3TStroke_T` 시작 넛지(`x0&0xffff==0` → 0, 아니면 +1) 수정 및 시험. ⑤ 상수 smooth shading을 `flattenSmoothShadedRegion` 상수 분기로 벡터 채움 접기(색 근사 아님), blend/overprint shading은 래스터 폴백. ⑥ `TileManager` 구현·배선 및 시험. ⑦ 복잡 타일 래스터 실패의 무음 누락 차단과 `rewrite`의 render_doc 부재 복잡 영역 실패 보고. ⑧ TS 래퍼 2곳의 `quality` 노출·검증. ⑨ `RasterizeCmyk/Rgb`가 `objs` 재할당 뒤 댕글링 `Obj*`를 쓰던 근본 원인 수정(이미지 append 후 페이지를 oid로 재획득, content stream도 재획득).

**권장했던 다음 구현 작업(2026-12-26 전부 구현·검증).** 세 가지를 모두 구현했고 `test/run-tests.sh`가 전부 통과한다.

1. **픽셀 격자 정렬** — `src/flatten.cpp`의 `CropTiles`가 `floor(min)/ceil(max)` + 각 변 1px 여유 정수 사각형으로 자르고 그 사각형에 배치. §6.18의 가장자리 차이가 사라져 외형 검사가 전 픽스처 `changed=0`.
2. **평평한 색 출력 + 평면 맵(원자 영역 분해)** — 새 `src/flatten_core.{hpp,cpp}`(평면 맵 기하: 교차·half-edge 면·point-in-poly·ear-clipping, `planar_map.py` 이식) + `src/pdf_rewriter.cpp`의 콘텐츠 인터프리터(경로·색·알파·블렌드·오버프린트·색공간 추출)가 **겹치는 반투명·분리 가능 블렌드·베지어 곡선까지** 원자 영역으로 분해해 면별로 합성하고 **불투명 벡터 채움**으로 재출력한다. `rg/g`는 `c·α + (1−α)`, `k`는 `c·α`, `scn`은 `t·α`, 12개 분리 가능 블렌드(§6.16 표 136)를 합성한다. 특수색(`/Separation`)·오버프린트(`/op`)·블렌드(`/BM`)를 보존한다. **베지어 곡선**(`c/v/y`)은 `FlattenBezier`(재귀 세분화, §6.20)로 다각선으로 평탄화해 평면 맵에 포함한다. 검증: `overlap.pdf`(겹침) → 3개 원자 영역 벡터, `blend.pdf`(Multiply) → 겹침 `0 0 0` 벡터, `curve.pdf`(베지어 곡선) → 평탄화 다각형 벡터. **축·방사 셰이딩**(`sh`, ShadingType 2/3)은 함수의 `C0`/`C1`에 알파를 합성(`TryBakeShading`/`BakeArray`)해 **벡터 셰이딩으로 보존**한다(래스터화 안 함, `gradient.pdf`·`cmyk_shading.pdf` → `type=shading`). **텍스트·획**: 흰 백드롭 위 단독이면 `/ca`·`/CA`를 채움·획 색에 합성해 불투명 텍스트/획으로 남긴다(`text.pdf`, pdfium이 텍스트 `/ca`를 감지 못하는 한계를 우회). **래스터화(색 모델 보존, 영역 단위)**: 벡터화 불가 영역(이미지 `Do`, 자유형 메시 셰이딩, 비분리 블렌드, 경로+텍스트 혼합)은 pdfium으로 렌더해 **페이지 색 모델을 보존**하는 이미지로 출력한다 — CMYK/특수색 페이지는 `lcms2`로 sRGB→CMYK 변환해 **DeviceCMYK**(출력 의도 `/OutputIntent` ICC 프로파일 자동 추출, 없으면 ISO Coated v2), RGB 페이지는 **DeviceRGB**. 이미지(`Do`) 단독은 그 CTM 경계로 **영역만 잘라** 래스터화(나머지 벡터 보존). 이것이 §8.9.3의 "래스터 = DeviceRGB" 결함의 근본 해소다.
3. **알파 255 반올림** — `RoundsToOpaque(α) = α·255 ≥ 254.5`(`(uint8)(α·255+0.5)==255`) 임계값. `/ca 0.999` 같은 근-불투명은 채움을 합성하지 않고 `/ca`만 벗겨 불투명 처리(래스터화 대상 축소). `nearopaque.pdf` 픽스처로 검증: 재작성 전 pdfium이 `transparency=yes`(float α≠1.0)로 보고, 재작성 후 `transparency=no`.

**통합.** `flatten` 명령이 `원본 읽기 → (pdfium으로 렌더용 로드) → RewriteConstantFill → 재작성 바이트 직접 저장` 순서로 동작한다. pdfium의 `FPDF_SaveAsCopy` 재직렬화가 DeviceCMYK 이미지를 망가뜨리므로 재작성 바이트를 직접 쓴다. `rewrite` 하위명령으로 재작성만 단독 수행할 수 있다.

**추가 구현(2026-12-26) — 격자 휴리스틱 + 텍스트 클립.** 위 3건 이후, 이 표의 남은 두 차이를 해소했다.

4. **AVHash2D 격자 휴리스틱(셀 코드)** — 새 `src/grid_heuristic.{hpp,cpp}`의 `GridHash2D`가 §6.1~6.7의 격자를 충실히 구현한다. 셀 크기 `72/a`(복잡도 a=2.0→36pt, 아래 객체 a=36.0→2pt), 16비트 셀 값은 드로잉 코드(`kAlphaRegionCode`=1, `kSmoothShadeHigh`=100, `kSmoothShadeLow`=25)이며 **"겹침 수"가 아니다**(§5.2의 구 구현을 정정). `IsAboveThreshold`/`GetNumComplexCells`/`GetNextTile`(커서 순서 복잡 셀 열거, §2.2.2)/`DetermineAdaptiveTileBoundaries`(적응 타일, §2.2.3). `pdf_rewriter.cpp`가 투명 채움(코드 1)·스무드 셰이딩(코드 100)을 표시해 복잡/단순 판정에 쓴다 — 품질 100(§6.20)에선 임계값 0xFFFF로 복잡 영역이 꺼져 전부 벡터로 남는다. **2단계 누적(§6.35)도 구현했다**: `GridHash2D::AddOutline`이 각 가장자리를 셀 좌표에서 정수 스캔라인 단위로 걸어 교차 셀에 +1(이미 값이 있는 셀만, 0xFFFF 포화), `pdf_rewriter.cpp`가 표시한 투명 객체의 `subpaths`로 호출한다. **두 번째 격자(클립 마스크)도 모델링한다**: 바이너리 격자 채움은 클립 경로를 격자 픽셀에 **비-AA 정수 스팬**으로 래스터화해(§6.36: 격자 포트 옵션 0x400, 옵션 비트 1 꺼짐) 셀 워드 != 0을 마스크로 본다. `GridHash2D::SetClipMask`는 그 규칙 그대로(행 밴드 `[y, y+1]` 에지 x-구간을 16.16 고정소수점 파이프라인으로 계산 → x0 정렬 → 비영 권선/`W*` 짝수-홀수 → `[floor(left), ceil(right))` + 빈 범위면 +1)를 구현해 층별 마스크를 만들고 AND로 교차한다. `pdf_rewriter.cpp` 인터프리터가 `W`/`W*`를 클립 층으로 추적(`q`/`Q` 저장·복원, 경로 소비 연산에서 확정)해 객체·셰이딩의 `clips`로 넘긴다. **셰이딩 윤곽도 누적한다**: `GridLeaf`/`ComputeComplexityGrid`가 0·1단계 마킹을 먼저, 2단계 윤곽을 다음에 처리하며, `sh`의 윤곽은 클립이 있으면 클립 경로, 없으면 **페이지 박스(초기 클립 영역)**이고(ISO 32000-1 §8.7.4.3: `sh`는 현재 클립 영역을 칠한다), `/BBox`가 있으면 클립 층과 윤곽에 함께 추가한다. 단위 시험 `test/grid_heuristic_test.cpp`(CMake 타깃 `grid_heuristic_test`, `run-tests.sh` 13번)가 경사·분수 보간·단일 셀·명시적 닫힘점·클립 마스크(단일/빈/다층/경계 관통)·`ComputeComplexityGrid`·0/0xFFFF 경계를 검사한다.

5. **글자 클립 보존** — `WriteTextClip`(§6.12 `flattenTextRegion`, §6.13 `openTextClipGroup`)이 비흰 배경 위 텍스트를 **외곽선이나 이미지가 아니라 글리프 클립**(`BT … 7 Tr … Tj ET` + 합성색 채움)으로 보존한다. `PointInRegion`으로 텍스트 원점의 배경 원자 영역 색을 찾아 텍스트 색을 합성한 뒤 그 색을 글리프 클립에 채운다. 실측: `text_over_color.pdf` → `type=text`·`type=image` 없음·`has_transparency=no`.

이로써 7.3 표의 모든 행(셀 값·글자·영역 나누기·래스터 사각형·알파 판정·타일 처리·획→채움)이 구현·시험됐다. 실제 구현 기준의 총정리는 `ARCHITECTURE.md` §5를 참고한다.

### 7.4 남은 모르는 것

**SDK 안에서 남은 것.**

**2026-12-26 해소(§6.37).** 이전의 "미구현" 4항목은 §6.37에 정리했다:

- stroke leaf: `src/stroke.cpp`의 PDF §8.4.3.3 스트로커(에지·조인·캡·점선, 셀 공간 `s_max` 선폭, 헤어라인) + `GridHash2D::StrokePath` + `GridLeaf{stroked, stroke}`. `ComputeComplexityGrid`가 phase 1은 `StrokePath`로, phase 2는 생략.
- quality→threshold + 복잡 영역 타일 래스터화: `RewriteConstantFill(..., quality)` → §6.20 임계값, `GetNextTile` 타일 rect를 `RasterizeRgb/Cmyk` bbox로 렌더해 벡터 위에 덧붙임. `run-tests.sh`에 quality 0 시험(벡터+이미지, `changed=0`) 추가.
- AlphaRegion/ComplexTexts/UnderneathObject/FormOverlap 휴리스틱: `AlphaRegionVisitLeaf`, `UnderneathObjectVisitLeaf`, `UnderneathDictGroupOverlaps`, `FormOverlapVisitLeaf`, `FormOverlapDictGroup`, `TextComplexityGrid`.
- DQReduce3Fill 융합: 템플릿 bool(EO/비영)·`param_5` 경로, 스팬 병합(`last_end < start`/`last_end < end`), 최소 폭 `(end==start)+end`, `MergeScanHFlags` 상태(1/3/5/8)를 바이너리에서 정리하고 권선/EO/인접/슬리버/경계 시험 추가.

**여전히 남은 세부(2026-12-26 갱신).**

- 스트로커 비트 동일 범위는 **해소했다**. `ThickContourStroker`/`OffsetComputerLoop`/`DashContourStroker`/`ContourGenerator`/`PathStroker`는 SDK 프로브 A1~A5·B6~B8·C1·C2와 비트 단위로 일치한다(C2에 다중 세그먼트 square/round cap·round dot 추가, max delta 4.77e-7). 별도의 ISO 근사 스트로커(`stroke.cpp`의 LoopBuilder/ApplyDash/StrokePiece 등)는 제거했고, `PathStroker`의 QuickStrokeLine 조건(점 정확히 2개), `addCap` square(prev+ext 덮어쓰기·mirror+ext·last_offset=mirror), `addJoin` 근접 비교 대상(`s`)·invalid join throw도 바이너리와 일치시켰다.
- `DQReduce3TStroke_T`의 정적 규칙도 이식했다: 넓은 스팬의 `+0x11` 단일 게이트, 패리티·`x1&0xffff` 조건의 `end-=1`, 시작 넛지는 `x0&0xffff==0`이면 0, 아니면 `start+=1`(구 `-1` 기술은 정정). 런타임 프로브 C5는 입력 레코드 레이아웃 의존으로 여전히 SKIP(라이선스·호스트 부트스트랩 제약).
- `AVHash2DComplexTextsHeuristic`의 `addCurTextToList(uint16 cellWord)` 입력 의미를 확정했다: 셀 워드가 0이면 새 목록 할당(1-기반 ID), 비영이면 기존 목록 ID로 재사용; 각 셀은 갱신된 ID를 되받고 그룹 레코드를 목록에 추가한다. `TextComplexityGrid`가 이 의미와 셀 워드 API(`CellListId`/`SetCellListId`)를 구현하고 시험으로 고정했다.
- `TileManager`(모드 0/1/2, adaptiveTilePage, nextTile/current/port)를 구현·시험했고 `flatten`의 선택 인자로 배선했다. 타일 모드는 타일별 클립 래스터(색 모델 보존)로 출력하며, 일반(모드 0) 경로의 벡터 보존은 그대로다.
- `flattenSmoothShadedRegion`의 상수 분기(함수 C0==C1 증명 시 평면 채움으로 접기)와 blend/overprint 셰이딩의 래스터 폴백을 구현했다. `TryBakeShading`은 비상수 FunctionType 2 알파 베이크용으로 유지한다.
- 복잡 타일 래스터 실패(`op.empty()`)는 조용히 버리지 않고 평면 맵 결과를 폐기해 폴백/`pages_failed`로 처리하며, `rewrite`에 render_doc이 없고 복잡 영역이 있으면 명시적으로 실패한다. `RasterizeCmyk/Rgb`의 `objs` 재할당으로 인한 댕글링 `Obj*`도 oid 재획득으로 근본 수정했다.
- TS 래퍼 `@publix/pdf-flatten`과 `@publix/pdf-renderer` 모두 `quality`(0~100, 기본 100)를 CLI 6번째 인자로 전달·검증한다.
- **`ContourGenerator`(0x51d310/0x51d590) 이식 상태(2026-12-26).** `src/contour_generator.{hpp,cpp}`가 점/타입 스트림 상태기계(이동·선·닫기, 클립 시 `handleSegmentClipping` check_pts=false, 닫기는 `Contour::Close`)와 `AppendUserBezierSegment`(0x51bbc0)의 **선형 판정 4개 비교를 확정해** 옮겼다: `|p0x−c1x| ≤ (|p0x|·ε)·16`, `|p0y−c1y| ≤ (|p0y|·ε)·16`, `|c2x−p3x| ≤ (|c2x|·ε)·16`, `|c2y−p3y| ≤ (|c2y|·ε)·16` (ε=`FLT_EPSILON` 0x64055c, 16=0x6405b0, 곱셈 순서 `(|p|*ε)*16`). 선형이면 클립 재확인(check_pts=false) 후 `p0→p3` 선(flags 6, t 0..1, count 2), 아니면 클립(check_pts=true, 나머지 제어점 전달) 후 flags 7 큐빅.
- **단조 구간 분해(이식 완료, 2026-12-26).** `computeBezExtrema1DPf`(0x51d5b0)와 `FindBezRoots`(0x5199e0), `computeBezMonotonicTValData`(0x51c2a0)를 `src/path_stroker.{hpp,cpp}`(=`ComputeBezExtrema1D`/`ComputeBezMonotonicTValData`/`BezMonotonicTValData`)에 이식하고, `src/contour_generator.cpp`의 `AppendUserBezierSegment`가 **`count == 2`이면 단일 큐빅**(flags 7, t 0..1), **`count == 1`이면 아무것도 append하지 않고**(0x51bd8a `dec rax`/`je`), **`count ≥ 3`이면 인접 t 쌍마다 한 세그먼트**(원본 제어점 + `[t_i, t_{i+1}]` 파라미터 구간, 포트의 `ContourSegment` 규약)를 append하도록 갈래를 확정했다. `computeBezMonotonicTValData`는 x·y 각각 `ComputeBezExtrema1D`로 1차원 극값 t를 구해 **두 정렬 목록을 병합·중복 제거**(`ucomiss`+`jne`/`jp`, 즉 `a == b`)하고, 항목마다 `t`(엔트리 +0/+8 stride)와 플래그(+4, x유래=1, y유래=2, 같은 t면 OR)를 남기며 **반환값 = 엔트리 수(암묵적 t=0 시작 포함)**이다. `ComputeBezExtrema1D`는 `p0==p1`/`p2==p3` 폐형 분기(0x51d695/0x51d60b)와 일반 분기(0x51d714)를 그대로 따르고, 근은 `FindBezRoots`가 `(2^-19, 1−2^-19)` 구간에서 오름차순으로 반환하고, `ComputeBezExtrema1D`가 이를 **열린 구간 (0,1)로 한 번 더 검사**한다(0x51d7bd/0x51d76b/0x51d770, 상한 상수 0x64052c = 1.0). 축퇴 분기의 계수는 `a = (p3 + (p2-p1)·(-3.0)) - p0`(상수 0x6406dc = -3.0), `b = 2·((p2-2·p1)+p0)`이고 `|a| > -signed_b`일 때만 근을 받는다. 검증: `test/contour_generator_test.cpp`의 `TestSShapedCubicSplitsIntoThree`(S자 곡선 → t 0→t1→t2→1로 이어지는 3세그먼트, 부분 구간 끝점 연결)와 `TestMonotoneCubicSingleSegment`(단조 곡선 → 1세그먼트). 두 시험은 `contour_generator_test`(CMake 타깃)에 배선된다. **해소(2026-12-26).** 이제 `count ≥ 3` 분기가 구간마다 `ComputeBezSection`(0x519790)으로 부분곡선을 **물질화**하고, 바이너리대로 `q1.x=q0.x`/`q1.y=q0.y`(시작 엔트리 플래그 bit0/bit1, 0x51c640/0x51c654)와 `q2.x=q3.x`/`q2.y=q3.y`(다음 엔트리 플래그, 0x51c51f/0x51c53a)로 접선을 스냅한 뒤 flags `1|(t0==0?2:0)|(t1==1?4:0)`로 `[0,1]` 범위에 저장한다 — 바이너리와 같은 표현·같은 스냅이다.
- `DQReduce1_T` rect 고속경로는 `MarkRect`가 같은 규칙(`floor/ceil`)으로 이미 구현되어 있고 별도 경로 시험만 없다.
- `AVHash2DComplexTextsHeuristic`의 셀 입력값(`ColorLocator` 16비트)은 셀 워드 자체이며, `0`이면 새 목록 ID, 비영이면 그 1-기반 목록 ID를 재사용한다(`addCurTextToList` 0x18a270, 0x18a190 `enterTextBlendModeCB`). `EnterTextGroup`/`DrawObject`는 이 규칙을 그대로 구현한다.

**정적 분석으로 확정한 것(2026-12-26 갱신).**

- **`AVServerShape` 5개 판정 함수의 파생 구현.** 기반 `AVConstShape`은 다섯 함수 모두 0을 돌려준다(`0x253fd0`~`0x254010`). 파생은 두 클래스뿐이다: `AVNonConstServerShape`(0x175d80/0x287eb0/0x287ee0/0x175d90)와 `AVPatternShape`(0x274f60, `isEPS`만 재정의). `AVColorServer::shape()`(0x288080)는 `this+0x10`(서버 내 shape 서브오브젝트)을 돌려주고, shape+0x28 = 서버+0x38 = **PaintServer\***(`AVSmoothShadedColorServer` 생성자가 `*(PaintServer**)(this+0x38)=param_1`), shape+8 = 서버+0x18(생성자의 `isShape` 인자를 `param_3*2`로 넣은 바이트). 따라서:
  - `AVNonConstServerShape::alphaIsShape()` = `(shape+8 & 2) >> 1` = 생성자의 `isShape` 플래그.
  - `hasAlpha()` = PaintServer vptr+0x50(`EmitsAlpha()`)가 참이면 1, 아니면 vptr+0x70(`HasBlendModes()`) → `EmitsAlpha || HasBlendModes`.
  - `hasBinaryAlpha()` = `!EmitsNonBinaryAlpha() && !HasBlendModes()` (vptr+0x58, +0x70).
  - `isBinaryOpaque()` = `!EmitsNonBinaryColor()` (vptr+0x60).
  - `AVPatternShape::isEPS()` = `*(int*)(PatternPaintServer+0x2c) == 0xe` (패턴 종류 14 = EPS).
  - PaintServer vtable 슬롯(객체 vptr 기준): +0x50=`EmitsAlpha`(기본 0), +0x58=`EmitsNonBinaryAlpha`(기본 0), +0x60=`EmitsNonBinaryColor`(기본 1), +0x70=`HasBlendModes`(기본 0). 구체 구현: `ConstantPaintServer`는 +0x60 바이트 bit0/1/2(0x3b0720~0x3b0740); `ImagePaintServer`는 +0x78/+0x79/+0x7a(0x274970~0x274990); `PatternPaintServer`는 `ValidateAttributes` 후 +0x108 bit1/2/3/4(0x41de40~0x41dea0); `ShadingPaintServer`는 +0x90(0x4b36e0)만 EmitsAlpha 재정의; `EPSPaintServer`는 +0xe0==1이면 래핑 서버(+0xa8)의 네 함수로 위임, 아니면 EmitsAlpha=1/NonBinaryAlpha=0/NonBinaryColor=1/HasBlendModes=0(0x254560~0x2545d8); `CompositePaintServer::EmitsAlpha`=0(0x252620). 구현: `src/server_shape.{hpp,cpp}`(`PaintServerTraits`, `ShapeAlphaIsShape/HasAlpha/HasBinaryAlpha/IsEPS/IsBinaryOpaque`) + 시험.
- **`+0xf8` 필드의 정체.** `AVHash2DComplexityRegionHeuristic`은 `+0x28`과 `+0xe0`에 `AVHash2D` 두 개를 갖는다(생성자 0x251e00). `AVHash2D::AVHash2D`는 `+0x18`(u32 임계값)을 0으로 초기화하고 `isAboveThreshold`(0x26e1e0)는 `*(u32*)(grid+0x18) < cell16`로 비교한다. 따라서 `heuristic+0xf8 = (heuristic+0xe0)+0x18` = **두 번째 격자의 임계값**이고, `+0xe0` 격자는 `computeRasterClip`(0x251ec0)에서만 쓰인다: 첫 격자 포트의 클립 서버를 두 번째 포트의 `RasterGState::SetClipServer`로 복사하고 `(1,1,1)` 상수 색으로 영역을 채워 **클립 마스크**로만 사용한다. 두 번째 격자의 임계값은 어디서도 쓰거나 쓰지 않는다(존재하지 않는 루틴이 아니라 미사용 필드).
- **`DQReduce3TStroke_T`(16비트: 0x4a1c70, 32비트: 0x4a21f0) transspan 규칙.** 스트로크 외곽선 전용 스팬 방출기는 각 transspan 쌍에 대해 `start = floor(x_left)`(`x0>>16`), `end = ceil(x_right)`(`(x1+0xffff)>>16`)를 구하고 `start+1 < end`(폭 ≥2셀)가 아니면 **`end = start+1`로 강제해 정확히 1셀 스팬**을 만든다; 폭 ≥2셀인 경우에는 **스팬 레코드당 하나인 `BYTE [span+0x11]` 게이트**(0x4a1fc3 / 0x4a2170)와 서브픽셀 잔여비트, 행 단위 패리티(`xor sil,1`, 0x4a1f7a)에 따라 `end-1` 또는 `start±1`로 스팬을 픽셀 격자에 맞춘다. 상세 규칙과 이식 결과는 아래 2026-12-26 항목.
- **`PathStroker` ctor + `downsizeAndStroke` 이식 완료(2026-12-26).** 신규 `src/path_stroker_runner.{hpp,cpp}`(+`test/path_stroker_runner_test.cpp`, CMake 타깃 `path_stroker_runner_test`, `run-tests.sh` 18번). 바이너리 경로: 폭 산출 → `ComputeActualStrokeWidth`(§6.37) → `ActuallyDoThinStroke`(격자 포트 0x400 → 정책 0) → **thin / dash / thick 디스패치**. 확인한 분기: `0x527a95`/`0x527b86` **thin + 대시 없음 → 빈 경로**(격자 hairline이 그 역할), `0x527bc7`~`0x527c61` **대시 없음 + 시작/끝 캡 동일 + 점 2개** 직선 고속 경로, 그 외 `ThickContourStroker`, 대시 배열이 있으면 `DashContourStroker`(하위 스트로커 재진입). 방출된 `StrokePath` op 스트림을 `SdkPath`/폴리곤으로 변환한다(바이너리 `CStrokePath::AppendScaledPoints` 0x528080 대응). `GridHash2D::StrokePath`와 `pdf_rewriter.cpp`의 `emit_stroke`는 이 러너를 **배선해 사용**한다(별도 ISO 스트로커 없음).
  - 검증: butt 직선 → move 1회·line 3·닫힌 루프 1개·코너 `(0,±1)`,`(10,±1)`; 폭 0.1 + thin → `thin=true`이고 **바이너리 외곽선은 비어 있음**; `[3 2]` 대시 → move 2·루프 2·코너 `(0,±1)`,`(3,±1)`,`(5,±1)`,`(8,±1)`·갭 `(4,±1)` 없음; 베지어 굵은 선 → `width=2` 유지.
- **`DashContourStroker` 이식 완료(2026-12-26).** 신규 `src/dash_stroker.{hpp,cpp}`(+`test/dash_stroker_test.cpp`, CMake 타깃 `dash_stroker_test`, `run-tests.sh` 17번). 옮긴 심볼: 생성자(0x51ea40, `+0x04 dash array +0x08 count +0x0c phase +0x28 하위 ContourStroker&`), `allInternalGapsAreIgnorable`(0x51edb0), `calcIgnoreGapThresholdLine`(0x51ee10), `calcIgnoreGapThresholdBezier`(0x51ef50), `internalGapIsIgnorable`(0x51f070), `GenerateStroke`(0x51f080). 대시 패턴은 **아크길이(`ContourSegment::ComputeEndForArclen`)로 진행**하며, 조각마다 별도 서브컨투어를 만들어 **하위 `ThickContourStroker`를 재진입**시켜 캡이 대시 끝마다 붙게 한다(스트로크 코드 중복 없음).
  - 검증: 길이 10 직선 + `[3 2]` butt → move 2회(`x=0`, `x=5`), 각 대시 사각형 코너 `(0,±1)`,`(3,±1)`,`(5,±1)`,`(8,±1)` 정확, 갭 내부 `(4,±1)` 코너 **없음**; `[0 2]` round → 점 6개·캡 큐빅 24개, 각 점의 상·하단 `(cx,±1)`; 두 임계값 함수 수치(`line 3.0/3.5`, `bezier 3.0/3.47` 경계), `allInternalGapsAreIgnorable` 짝/홀 패턴 경계.
- **`ThickContourStroker` + 조인/캡 7함수 이식 완료(2026-12-26).** 신규 `src/thick_stroker.{hpp,cpp}`(+`test/thick_stroker_test.cpp`, CMake 타깃 `thick_stroker_test`, `run-tests.sh` 16번). 옮긴 심볼: `ThickContourStroker` 생성자(0x51fa40), `GenerateOffset`(0x51fad0), `QuickOffsetLine`(0x51fc00), `addOffsetCurve`(0x51fdc0), `GenerateStroke`(0x520670), `QuickStrokeLine`(0x5209e0), `handleNoOffsetContour`(0x521240), `getHalfCircle`(0x521490), `addJoin`(0x521630), `addCap`(0x521960), `addInteriorJoin`(0x521dc0), `addMiterJoin`(0x522020), `addRoundJoin`(0x5223d0), `addBevelJoin`(0x522730). `addOffsetCurve`가 세그먼트마다 `OffsetComputerLoop`를 구동하고 조각 사이에 `addJoin`, 끝에 `addCap`을 부르는 구조를 그대로 따르며, 오프셋 방향 규약 `(-T.y, T.x)*halfwidth/|T|`는 `OffsetComputerLoop` 것을 재사용한다.
  - **컨테이너 매핑(관측 불가 — 차이 아님으로 확정, 2026-12-26)**: 바이너리의 `CStrokePath`(`BIB_T_MT::CAIMBezierPath`: op 배열 +0x328/+0x340, 점 배열 +0x320/+0x338, 0=move·1=line·2=cubic·3=close)를 `StrokePath`(op + 점 + current + subpath_start)로 대체했다. `CAIMBezierPath`의 공개 심볼은 `CheckBufferSize`(0x2d81a0)·`ReallocPointBuffers`(0x2d8000)·`MoveTo`(0x2d7f00)·`Rect`(0x2f3bc0)·생성/소멸뿐이고 **close 연산자는 심볼이 없어 인라인**이며, 스트로커가 컨테이너에서 읽는 것은 `last op`(+0x328 역참조)과 current point 두 가지다. 포트의 모든 `last_op()`/`last_is_close()` 호출은 **close 이전**(0x51fdc0 계열 조각 연결부, 0x520670 마무리)에만 일어나고 `Close()`는 current point를 바꾸지 않으므로, 버퍼 재할당·close 후 current 의미는 **출력 op 스트림에 관측되지 않는다**. 즉 남는 것은 컨테이너 내부 구현뿐이고 op/점 스트림은 동일하다.
  - 검증: butt 캡 직선 → 정확한 4코너 사각형과 close, round 캡 → 반원 4큐빅·샘플이 반지름 위(오차 <0.02)·`(10,±1)` 도달, 90° miter → 외곽 팁 `(11,-1)`·내부 `(9,1)`, bevel → `(10,-1)`·`(11,0)`이고 miter 스파이크 `(11,-1)` **없음**, 2세그먼트 폴리라인 → 닫힌 루프 1개·move 1회·bbox `x[0,11] y[-1,10]`, `getHalfCircle` 끝점 = `center-dir`.
  - **`CArcGenerator` 정확 포팅 완료(2026-12-26).** `src/stroke.cpp`에 `CArcGenerator`(0x5243a0)를 그대로 옮겼다: 생성자에서 `FE_TONEAREST`를 강제하고 종료 시 호출자 모드를 복원(0x5243e5/0x5243ff, 0x524cd5~0x524cfd), λ 인덱스는 `cos·128 + 0.5`를 `roundss …,9`(round-down)로 깎아 `floor(cos·128+0.5)`(0x524db4~0x524dd1, 범위 밖은 128로 클램프), 제어점은 `addCWArc`(0x524d90)가 `cos = dot/r²`로 λ를 골라 만든다. **분할 규칙은 SDK를 직접 실행해 확정했다(2026-12-26, 사분면 가설 정정).** `libDL210AGM.so`를 `dlopen`하고 base+파일VA로 `CArcGenerator`(0x5243a0)를 호출해 스윕 전표(시작 2종 × θ 10…350° 35점 + 정확한 축점)를 측정한 결과, 분할은 **사분면 경계가 아니라 반지름 벡터의 부호**로 결정된다: `dot>0 && cross<0 → 1개`, `dot<=0 && cross<0 → 2개`, 그 외(주호) **4개**. 즉 **현(chord)이 90° 이상이면 이분**하는 2의 거듭제곱 규칙이고, 서브아크 경계는 **등각 분할**(`a0 − sweep·k/n`)이다. 축 위의 정확한 끝점(`dot==0`/`cross==0`)은 2/4 분기로, `cos/sin`으로 계산한 끝점은 부동소수 잔차로 더 작은 개수로 간다. 76/76 케이스에서 개수가 일치하고 제어점 오차는 **≤ 2.4e-7**이었다. 이전 구현의 사분면 경계 분할은 **틀렸으므로 제거**했고, `GetCWQuadrant`(0x524f60)/`GetNumCWSpannedQuandrants`(0x524d10)는 SDK 프로브로 값이 일치함을 확인해 별도 유틸로 남긴다. `start==end`(완전 한 바퀴)는 바이너리 ctor에서 0스윕 1큐빅으로 퇴화하므로 규칙 적합에서 제외하고, 스트로커의 둥근 점은 4사분면 회전(삼각함수 없음)으로 닫는다. `addJoin`의 내부 판정만 바이너리대로 `cvtss2sd`(double) 단계를 유지한다.
  - 검증: `test/arc_generator_test.cpp`가 90°=1·180°=2·270°=3·360°=4 큐빅, 제어점이 λ표 값과 일치(`table[1]` vs 순진한 최근접 `table[2]` 구분), 사분면 경계 끝점(`+x→-y`, `+x→-x`), **0/360 이음새** 횡단(첫 서브아크 λ=70° 값), 중간점 사분면(`(+x,-y)=-45°`, `(+x,+y)=-135°`), 경계 인덱스 `floor` 규칙을 수치로 검사한다.
- **SDK 직접 실행 대조 시험(2026-12-26).** `test/sdk_probe_test.cpp`(CMake 타깃 `sdk_probe_test`, `run-tests.sh` 19번)가 `libDL210AGM.so`를 `dlopen`하고 `dlinfo(RTLD_DI_LINKMAP)`의 `l_addr + 파일 VA`로 **내부 함수를 직접 호출**한다(내부 심볼은 `.dynsym`에 없어 `dlsym` 불가). 프로브마다 `fork()`해 SDK가 abort/segfault해도 그 프로브만 `FAIL(<signal>)`로 기록되고, ABI 미확정이면 `SKIP(사유)`, SDK 파일이 없으면 `SKIP` 후 exit 0. 현재 결과(라이선스 불필요 계층, 2026-12-26 확장 후):

| 프로브 | 대상 | 결과 |
|---|---|---|
| A1 | `computeBezExtrema1DPf` 0x51d5b0 | PASS **max delta=0** |
| A2 | `computeBezMonotonicTValData` 0x51c2a0 (t·플래그·개수 전량) | PASS **max delta=0** |
| A3 | `FindBezRoots` | PASS max delta=0 |
| A4 | `ComputeBezSection` 0x519790 (제어점 4개) | PASS max delta=0 |
| A5 | `BezIsMonotonicInDirection` 0x51a2f0 | PASS max delta=0 |
| B6 | `ContourGenerator::GetNextConstStrokeWidthContour` 0x51d310 (폴리라인·삼각형·단조·**S자 3분할**·선형) | PASS max delta=0 |
| B7 | `Contour::AppendUserBezierSegment` 0x51bbc0 (**단조분해 + 접선 스냅**) | PASS max delta=0 |
| B8 | `OffsetComputerLoop` ctor+`GetNextOffset` 0x522880/0x522aa0 (오프셋 수열 전체, `interp_samples=4`로 최소제곱 경로 포함) | PASS max delta=0 |
| — | `between`, `getOffsetVector`/`computeOffsetVector`, `computeUnreliableTangentLength` | PASS |
| — | `CArcGenerator` (호 개수·제어점) | PASS max delta=2.4e-7 |
| C1 | `PathStrokerParams::computeActualStrokeWidth` 0x526d60 / `actuallyDoThinStroke` 0x526900 / `GetUserSpacePrecision` 0x5278a0 (폭 6종 × 행렬 4종 × 정책 0~3 × param5) | PASS **max delta=0** |
| C2 | `ThickContourStroker` ctor 0x51fa40 + `GenerateStroke` 0x520670 op 스트림 전체(모든 점) | PASS max delta=6.0e-8 |
| C4 | `AVServerShape` 5판정 + PaintServer trait | PASS **max delta=0** |
| C3 | `AVHash2D` 격자 (isAboveThreshold/getNumComplexCells/getNextTile) | **PASS max delta=0** — `isAboveThreshold` 0x16e1e0 / `getNumComplexCells` 0x150120 / `getNextTile` 0x1513f0은 순수 그리드 리더(임계값 `this+0x18`·픽셀 `this+0x20`(4바이트/셀, 16비트 값 [1,2])·`n0` `this+0x60`·`n1` `this+0x64`·행렬 `this+0x68..0x7c`만 읽음)로, 생성자/`init`(`createNewGrid`→ColorSpace/Image→포트 스택)을 우회해 객체를 수동 구성해 직접 호출·검증했다. `getNextTile` 커서는 선증가(초기 `-1`). `init` 자체는 여전히 호스트 부트스트랩 의존. |
| C5 | `DQReduce3TStroke_T` 0x4a1c70 스팬 방출 | **PASS max delta=0** — 입력 레이아웃 도출: `_t_MinMaxRec`(stride 0x10, `edge +0`/`key +8`), `_t_EdgeRec`(stride 0x20, `prev +0`/`next +8`/`span +0x10`/`offset +0x18`/`flag +0x1c`), `_t_TransSpan`(stride 0x14, `x_left +0`/`x_right +4`/`flag +0x11`), `AGMRun2<short>`(`+0xc` start·`+0x14` end·`+0x18` size·`+0x38` max_run·`+0x3a` data). 배열을 직접 구축해 정렬(`QSortMinMax` 키 `+8`)·헤더 방출을 실행 대조. |

**증명 범위 결론(2026-12-27 갱신).** 이식한 **수치 커널·상태기계·스트로커·파라미터 판정·서버셰이프 판정·격자 리더·DQ 스팬 리듀서**는 모두 SDK 실행과 비트 단위로 일치한다(A1~A5, B6~B8, C1~C5). C3의 순수 리더 3개와 C5의 스팬 방출기는 생성자/`init`이 구성하는 AGM 포트 스택(호스트 부트스트랩)을 우회해 객체·입력을 직접 구축함으로써 프로브했다. 남은 것은 `AVHash2D::init`(격자 이미지 생성)의 포트 스택 의존뿐이며, 이는 호스트 부트스트랩 또는 페이지 래스터 E2E로만 검증 가능하다.

B6~B8은 `Contour`/`ContourSegment`의 바이너리 레이아웃(segments ptr +0, count +0x10, closed +0x18; 세그먼트 stride 0x38, pts +0..0x1f, t +0x20/+0x24, flags +0x28, npts +0x2c, 의사 vtable +0x30 = 0x7fb8b0(Line)/0x7fb900(Bez))을 그대로 만들어 호출하고 결과를 포트와 **비트 단위로** 비교한다. 즉 단조구간 분해·접선 스냅·최소제곱 오프셋이 모두 실제 SDK와 일치함이 실행으로 확인되었다. **위 호 분할 규칙은 이 시험이 잡아낸 불일치를 고친 결과**다.
- **공개 API E2E 시험(2026-12-26).** `test/sdk_flatten_e2e_test.cpp`는 SDK 헤더(`include/`)로 정식 컴파일해 `PTB_LibInit`(`ptbLib.hpp`의 `LibInitializer`)을 호출하고, 키코드가 있으면 `var/Profiles/PDF fixups/Flatten transparency (high resolution).kfpx`로 평탄화한 뒤 `test/compare_render.py`로 우리 `flatten` 결과와 비교한다(채널차 >16 픽셀 <5000). 키코드가 없으면 `SKIP: licence (no keycode)`로 통과한다. **실측 근거**: 키코드 없이 샘플을 실행하면 `using local licensing ...` 후 `error #4105`로 중단되므로, 엔드투엔드 대조는 키코드 제공 시에만 활성화된다.
- **`OffsetComputerLoop` 이식 완료(2026-12-26).** 신규 `src/offset_computer.{hpp,cpp}`(+`test/offset_computer_test.cpp`, CMake 타깃 `offset_computer_test`, `run-tests.sh` 15번). 옮긴 심볼: `OffsetComputerParams`(0x522820: `+0=stroke_width*0.5`, `+4=halfwidth²`, `+8=GetUserSpacePrecision`, `+0x10=PathStrokerParams+0x58`(보간 샘플 수), `+0x18=임계값 0`, `+0x1c=Params+0x30!=0`), 생성자(0x522880: 제어점 복사 후 `t=(p0+p3)*0.5`로 곡선 중심 이동, `BezComputeCubicPolyCoeffs`로 0x5c에 8계수, 0x58에 `(|c1|₁+2|c2|₁+3|c3|₁)*(1/6)*ε*16*halfwidth/precision`), `computeUnreliableTangentLength`(0x5229f0, float 반환), `GetNextOffset`/`getNextOffset`(0x522a90/0x522ae0), `nextBezierOffset`(0x522c20: `[0xa0,0xac]` 구간을 2^-11(0.00048828125)까지 반감하며 `tryToComputeSingleOffsetBez(false)`, 실패 시 `+0x1c`이면 `nextLineOffset` 대체), `nextLineOffset`3종(0x522f10/0x5231b0/0x523010), `getOffsetVector`/`computeOffsetVector`(0x523110/0x5232a0), `tryToComputeSingleOffsetBez`(0x523390: 양끝 접선 오프셋 + `precision + 16ε·Σ|off|` 허용오차 + `gInterpConst/gInterpTCubed/gInterpOneMinusTCubed`(0x66f740/0x66f7f0/0x66f8a0, 행당 24바이트·n개)로 내부 제어점 최소제곱 + 단조성 검증), `computeTangent`(0x523d80), `justComputeAnOffsetVectorAnyway`(0x523f20), `offsetCannotBeMadeMonotonicInDirection`(0x524000), `snapPointToBetweenInDir`(0x5242a0), `between`(0x524370, 포함 구간이면 0xffffff01). 오프셋 방향 규약은 `(-Ty,Tx)*halfwidth/|T|`(getOffsetVector 정규화 경로)임을 확인.
  - 검증: 직선 수평/수직(정확히 수직방향 halfwidth), reversed, `computeOffsetVector`, 3차 곡선(양끝 오프셋이 정확히 halfwidth, 중간점 기대값 오차 0.1215/halfwidth 4.0). 전 시험 통과.
  - **해소 2건(2026-12-26).** (a) 클램프를 **제거**했다. `interp_samples`의 실제 생산자를 확인했더니 `ARE_PathStrokerParams`(0x5272db)와 `AGM4PathStrokerParams`(0x52743d)가 모두 `mov QWORD PTR [..+0x58],0x6`로 **상수 6**을 저장하고 `ScaledDownStrokerParams`(0x52749b)는 memcpy로 보존하므로, 표 행 0..6만 도달 가능하다. 바이너리는 클램프하지 않으므로 포트도 하지 않는다(가드는 죽은 코드였다). (b) 최소제곱 루프의 행 오프셋(`n*24`), 정/역 인덱스(`ci[i]`·`ci[n-1-i]`), 스텝 제수 `n+1`을 어셈블리에서 확정했고, 표 계수 값을 시험에 리터럴로 넣어 n=1..6의 내부 제어점을 손계산과 비트 단위로 비교한다.
- **`DQReduce3TStroke_T` 폭 ≥2셀 조정 규칙(2026-12-26 정밀 확정).** 16비트 변형 0x4a1c70의 스팬 기록부(0x4a1f94~0x4a203e)를 그대로 읽으면, 스팬 쌍 `(x0=[r8], x1=[r8+4])`에 대해:
  - `start = x0 >> 16`(부호 없는 시프트), `end = (x1 + 0xffff) >> 16`(부호 있는 시프트 = `ceil(x1)`), `start+1 = (x0>>16)+1`.
  - `end <= start+1`이면 **`end = start+1`**(1셀 강제) 후 기록.
  - 폭 ≥2셀이면 `BYTE [r8+0x11]`이 0이 아닐 때만 원래 `start/end` 유지, 0이면:
    - `(x1 & 0xffff) == 0`이면 **`start`를 `x0` 서브픽셀 잔여에 따라 조정**(`cmp r14w,1`/`sbb r9w,0xffff`: `x0 & 0xffff == 0`이면 `start+1-1 = start` 유지, 아니면 `start+1`),
    - 아니고 패리티 비트(`esi & 1`)가 1이면 **`end -= 1`**.
  - 패리티는 행 단위로 스팬을 처리할 때마다 `xor sil,1`(0x4a1f7a)로 토글된다.
    **이식 완료(2026-12-26, 2026-12-26 재확인).** `RasterizeClipLayer`가 `stroke` 인자를 받아 좁은 스팬은 `ex = sx+1`로 강제하고, 넓은 스팬은 위 순서대로 시작 넛지(`(x0&0xffff)!=0 → start+1`, `==0 → start+0`) 또는 `end-1`을 적용하며 패리티를 행 단위로 스팬마다 토글한다. 채우기 경로(`stroke=false`)는 종전과 비트 동일하다.
    `+0x11`의 정체: `ReduceLine_T<short,...,true>`가 스팬을 기록할 때 `mov BYTE PTR [rbx+0x11],1`로 세우는 **에지 첫/끝 밴드 표시**다(0x49db1d·0x49dc1d·0x49dc7b에서 `1` 기록, 0x49dba3은 계산된 `al`). 세우는 조건은 `sil != 0`이고 `(([rsp+0x18] != 1) & ([rsp+0xc] >= edi)) | (~[rsp+3] & 1)`(0x49daf5~0x49db10)로, y 밴드가 에지의 첫 행인지와 마지막 밴드 여부를 조합한다. 포트는 이를 교차점의 `top_row`/`bot_row`(에지의 반개구간 첫/끝 행)로 모델링하고, 시작 넛지는 왼쪽 교차 에지의, 끝 축소는 오른쪽 교차 에지의 표시를 본다.
    **해소(2026-12-26).** 게이트는 스팬 레코드당 **하나**이며, 리듀서는 자기가 방출하는 레코드의 `+0x11`을 한 번만 검사한다(0x4a1fc3 / 0x4a2170). 채우기 리듀서가 좁은 에지 레코드 두 개를 짝짓는(0x4a3eb9~0x4a3f14) 것과 달리 **스트로크 리듀서는 채우기 스팬마다 병합된 넓은 레코드 하나**를 소비하므로, 게이트는 스팬을 여는(왼쪽) 교차점의 에지 첫/끝 밴드 플래그 하나로 결정된다. 포트는 좌/우 분리 판정을 **단일 게이트**로 바꿨고, 좌/우 상태가 어긋나는 행(왼쪽 내부·오른쪽 밴드)을 만들어 종전 모델과 결과가 갈리는 것을 시험으로 고정했다.
- **호 분할.** `CArcGenerator`(0x5243a0)의 분할은 사분면 경계가 아니라 반지름 벡터의 cross/dot 부호로 결정된다(6.37: `dot>0&&cross<0 → 1`, `dot<=0&&cross<0 → 2`, 그 외 4개의 등각 서브아크; SDK 실행 76/76 일치, 제어점 δ≤2.4e-7). `src/stroke.cpp`의 `CArcGenerator` 포트를 스트로커와 `LoopBuilder`(제거됨) 대신 모든 호가 사용한다. `handleNoOffsetContour`의 round dot은 정확한 축 대칭 180° 두 번이라 각각 4큐빅(총 8큐빅)이다.

위에서 해소된 것: 세션 flags 비트의 동작(6.23), 포트 필드(6.22), 설정 생성자 인자 이름(6.20), 비분리 블렌드 모드(6.21), 일정한 색 영역의 벡터 보존(6.24), 평면 맵과 원자 영역 + 스윕 라인 알고리즘 + 고정소수점 교차 계산(6.25), 평평한 색·평탄화 방법 계열과 포트 N채널(6.26), 단색·오버프린트·행 블렌드 커널(6.27), 해시 격자 감지기(6.28), 트리 방문자(6.29), 합성기 코어 + 그룹 백드롭 스택(6.30), 셰이딩 보존·래스터 평가(함수 테이블+전진 차분)·래스터 색 경로(6.31).

**SDK 밖에 있던 것 중 해소된 것.**

- callas가 런타임에 실제로 넣는 평탄화 파라미터. 스트립된 `libpdfEngine.so`가 아니라 SDK의 **`.kfpx` 프로파일**과 **공개 헤더(`ptbPrint.h`·`ptbExport.h`·`ptbPrintAPDFL.h`)**에서 확정했다(6.20). callas가 제어하는 입력은 **출력 API의 3값(`transparencyQuality` %·`gradientResolution` ppi·`bitmapResolution` ppi) + PDF/A의 `flattentransparency` on/off**뿐이고, 나머지 `PDFlattenRec` 필드는 APDFL 내장 기본값을 쓴다. 고해상도 프리셋 = 품질 100·LineArt/Text 1200 ppi·Gradient/Mesh 300 ppi.

**여전히 남은 것(라이선스·실행 한계).**

- SDK를 직접 실행해 결과를 비교하는 것.

단, 이 항목은 **6.33의 스펙-직역 참조 모델 검증**으로 부분 대체됐다: pdfium·gs·callas 어느 것도 거치지 않는 독립 검증이 이미 구현되어 `test/run-tests.sh` 8번에서 "ALL PASSED + 부정 통제 통과"를 확인하고 있다. callas 실행 비교는 이 참조 모델 위에 추가되는 **네 번째 근거**일 뿐이라, 없어도 검증이 완전히 비어 있지는 않다.
