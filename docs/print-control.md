# 공정모니터링 (Print Control) 매커니즘

## 개요

공정모니터링 화면은 지면편집과 광고편집에서 강판(PRESS) 처리된 지면을 조회하고, 각 지면에 전송대상(OutputInfo)을 지정하여 PDF/PS 파일 생성을 위한 출력 데이터를 관리하는 기능입니다.

---

## 데이터 모델

### PrintControl (Prisma)

```prisma
model PrintControl {
  uid         String      @id @default(uuid())
  version     Int         @default(1)
  publishUid  String
  planUid     String
  editionUid  String
  adRegionUid String?
  outputUid   String?
  status      PrintStatus @default(INIT)
  pressedAt   DateTime
  pdfAt       DateTime?
  psAt        DateTime?
  createdAt   DateTime    @default(now())
  updatedAt   DateTime    @updatedAt

  publish Publish     @relation(...)
  edition EditionInfo  @relation(...)
  plan    PagePlan     @relation(...)
  output  OutputInfo?  @relation(..., onDelete: SetNull)

  @@unique([publishUid, planUid, editionUid, adRegionUid])
}
```

| 필드 | 설명 |
|------|------|
| `version` | 전송대상 지정 시 +1 증가. 출력 횟수를 의미 |
| `outputUid` | 지정된 전송대상(OutputInfo) uid. null이면 미지정 |
| `status` | `INIT` → `MERGE` → `PDF` → `TIFF` → `COMPLETE` 라이프사이클 |
| `pressedAt` | 전송대상 지정 시각. highlight 판정에 사용 |
| `pdfAt` / `psAt` | PDF/PS 파일 생성 완료 시각. 목록에서 표시 |

### OutputInfo (전송대상)

관리자가 `/admin/output`에서 등록한 송출 대상 설정. PDF, 인쇄용 PDF, TIFF 세 가지 출력 포맷을 지원하며 각 포맷별로 LOCAL 또는 FTP 전송 설정을 가짐.

---

## API 엔드포인트

### `GET /print-control/sender/page-layout`

공정모니터링 목록을 조회한다.

**Query**: `mediaUid`, `pubDate` (YYYYMMDD), `editionUid`

**응답**: `PrintControlListResponse` — `PrintControlRow[]`

#### getList 처리 순서 (9 Steps)

| Step | 처리 |
|------|------|
| 1 | `mediaUid` + `pubDate`로 `Publish` 조회 (companyUid 스코프) |
| 2 | `editionUid`로 `EditionInfo` 조회 → `inputEditionId` 확보 |
| 3 | `publishUid`로 모든 `PagePlan` 조회 (섹션, 지역, 광고정보 등 포함) |
| 4 | `adInfoUid`가 있는 PagePlan의 `PageLayoutAd`를 배치 조회 → `adRegionUid` 확보. 각 PagePlan을 adRegionUid 단위로 확장 (광고가 있으면 지역별로 분리) |
| 5 | 확장된 항목들의 `planUid`로 `PageLayout` 배치 조회 → `planUid`별 그룹화 |
| 6 | `adRegionUid`가 있는 항목의 `PageLayoutAd` 배치 조회 → `planUid + adRegionUid`별 그룹화 |
| 7-8 | 각 항목에 대해 `edition.id <= inputEditionId`를 만족하는 가장 높은 edition의 PageLayout/PageLayoutAd를 매칭. `matchedLayout.editionUid === editionUid` 또는 `matchedAd.editionUid === editionUid`인 경우에만 target으로 포함 |
| 9 | `PrintControl` 테이블에서 `outputUid`, `version`, `pressedAt`, `pdfAt`, `psAt`를 배치 조회하여 각 항목에 머지 |

### `GET /print-control/sender/preview`

미리보기용 PageData(JSON)를 서버에서 실시간 생성하여 반환한다.

**Query**: `publishUid`, `planUid`, `editionUid`, `adRegionUid`(nullable)

**처리 순서**:

1. `resolvePrintTarget()` 호출 — 실시간으로 PageLayout/PageLayoutAd를 재조회하여 강판 상태 검증
2. `InitialLayoutBuilder.buildPreview()` 호출 — 페이지 지면 JSON + 광고 지면 JSON을 결합
3. 결합된 PageData 반환

#### 강판 상태에 따른 미리보기 구성

| 지면 강판 | 광고 강판 | 미리보기 내용 |
|-----------|-----------|---------------|
| O | O | 페이지 지면 + 광고 프레임 결합 |
| O | X | 페이지 지면만 (광고 프레임 제거) |
| X | O | 광고 지면 JSON 그대로 |
| X | X | `NOT_PRINTABLE` 에러 ("강판된 항목이 없습니다.") |

### `POST /print-control/sender/assign-output`

전송대상을 지정(또는 해제)한다. PrintControl 레코드를 upsert하고, 결합된 지면 데이터를 storage에 저장한다.

**Body**: `publishUid`, `planUid`, `editionUid`, `adRegionUid`(nullable), `outputInfoUid`(nullable)

**처리 순서**:

1. `outputInfoUid`가 null이 아니면 OutputInfo 소유권 검증 (companyUid)
2. `resolvePrintTarget()` 호출 — **모두 강판(printable) 상태인지 검증**. 아니면 `NOT_PRINTABLE` 에러 ("출력 가능한 상태가 아닙니다.")
3. PagePlan에서 `pubDate` 조회
4. 기존 PrintControl 조회 (`publishUid + planUid + editionUid + adRegionUid`)
5. PrintControl upsert:
   - **기존 있음**: `version + 1`, `status = INIT`, `pressedAt = now`, `pdfAt = null`, `psAt = null`, `outputUid` 업데이트
   - **신규**: `version = 1`, `status = INIT`, `pressedAt = now`로 생성
6. `InitialLayoutBuilder.buildPreview()`로 결합된 지면 데이터 생성
7. `storage.writeRaw()`로 `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json` 저장

---

## 핵심 유틸리티: `resolvePrintTarget`

`publishUid`, `planUid`, `editionUid`, `adRegionUid`로부터 실시간으로 PageLayout과 PageLayoutAd를 재조회하여 출력 대상을 해석한다. `getList`의 Step 5-8 매칭 로직과 동일한 규칙을 단일 행에 적용한다.

### 반환값: `ResolvedPrintTarget`

```typescript
{
  pageLayoutUid: string;      // 매칭된 PageLayout uid
  pageLayoutAdUid: string | null; // 매칭된 PageLayoutAd uid (광고가 없으면 null)
  pageStatus: string;          // PageLayout status
  adStatus: string | null;     // PageLayoutAd status
  pagePressed: boolean;        // PageLayout이 PRESS인지
  adPressed: boolean;         // PageLayoutAd가 PRESS인지
  printable: boolean;          // page/ad 모두 PRESS인지 (전송대상 지정 가능 여부)
}
```

### 검증 규칙

| 조건 | 결과 |
|------|------|
| PagePlan 없음 | 404 "지면 계획을 찾을 수 없습니다." |
| EditionInfo 없음 | 404 "판을 찾을 수 없습니다." |
| adInfoUid가 있는데 adRegionUid 없음 | 409 NOT_PRINTABLE "광고 지역을 찾을 수 없습니다." |
| target이 아님 (edition 불일치) | 409 NOT_PRINTABLE "출력 가능한 상태가 아닙니다." |
| 강판된 항목이 하나도 없음 | 409 NOT_PRINTABLE "강판된 항목이 없습니다." |

### 미리보기 vs 전송대상 지정

| | 미리보기 (getPreview) | 전송대상 지정 (assignOutput) |
|---|---|---|
| 검증 | `anyPressed` (일부만 강판도 허용) | `printable` (모두 강판 필요) |
| 실패 메시지 | "강판된 항목이 없습니다." | "출력 가능한 상태가 아닙니다." |

---

## 미리보기 JSON 생성: `InitialLayoutBuilder.buildPreview`

페이지 지면 JSON과 광고 지면 JSON을 로드하여 결합한 미리보기 데이터를 생성한다.

### 파라미터

```typescript
buildPreview(
  pageLayoutUid: string,
  pageLayoutAdUid: string | null,
  includePage = true,   // 페이지 지면 포함 여부
  includeAd = true,     // 광고 지면 포함 여부
): Promise<Record<string, unknown>>
```

### 처리 로직

1. **`includePage = false`이고 `includeAd = true`** → 광고 지면 JSON을 그대로 반환 (`_loadAdLayoutAsDocument`)
2. **`includePage = true`** → 페이지 지면 JSON 로드:
   - storage에서 `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json` 읽기
   - 기존 `role="ad"` 프레임를 `removeAdFramees()`로 제거
3. **`includeAd = true`이고 `pageLayoutAdUid !== null`** → 광고 지면 JSON 로드:
   - storage에서 `ad-layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json` 읽기
   - `extractAdFramees()`로 `role="ad"` 프레임만 추출
   - 페이지 지면 children 끝에 추가
4. 결합된 PageData 반환

### Storage 경로

```
layout:       layout/{companyUid}/{yyyy}/{MM}/{dd}/{pageLayoutUid}.{version}.json
ad-layout:    ad-layout/{companyUid}/{yyyy}/{MM}/{dd}/{pageLayoutAdUid}.json
print-control: print-control/{companyUid}/{yyyy}/{MM}/{dd}/{printControlUid}.{version}.json
```

---

## layout-sync-helpers.ts 헬퍼 함수

| 함수 | 설명 |
|------|------|
| `extractHeaderFramees(children)` | `role="header"` 프레임만 추출 |
| `removeHeaderFramees(children)` | `role="header"` 프레임를 제거한 나머지 반환 |
| `extractAdFramees(children)` | `role="ad"` 프레임만 추출 |
| `removeAdFramees(children)` | `role="ad"` 프레임를 제거한 나머지 반환 |
| `buildAdFrame(...)` | 광고 프레임 생성 (absolute position, role=ad) |
| `applyTextReplacements(...)` | 헤더 프레임 내 플레이스홀더($PG$, $SEC$ 등) 치환 |

---

## 프론트엔드 구조

### 파일 구성

```
apps/cts/layout/src/
├── routes/print-control/
│   ├── index.tsx                    # 메인 페이지 (좌측 목록 + 우측 미리보기)
│   └── print-control.tsx            # 라우트 가드 (isPrintControl 권한)
├── components/print-control/
│   ├── columns.tsx                  # DataTable 컬럼 정의
│   ├── output-select-dialog.tsx     # 전송대상 지정 다이얼로그
│   └── panel-resizer.tsx           # 좌측/우측 패널 리사이저
```

### 페이지 레이아웃

```
┌─────────────────────────┬──┬──────────────────────────┐
│  [판 선택] [↻ 새로고침]  │  │  섹션N면 · 컬러 · 지역    │
├─────────────────────────┤  ├──────────────────────────┤
│  DataTable (목록)        │↕│  LayoutEditor (미리보기)   │
│  - 면/색상/섹션/지역      │  │  (viewer 모드)            │
│  - 광고규격/광고지역      │  │                          │
│  - 면명/담당자            │  │                          │
│  - 지면(횟수)/강판시간    │  │                          │
│  - 광고(횟수)/광고시간    │  │                          │
│  - PDF시간/PS시간         │  │                          │
│  - 출력(버전)/전송대상    │  │                          │
│  (highlight: 보라색 배경) │  │                          │
└─────────────────────────┘  └──────────────────────────┘
                        ↑
                 [OutputSelectDialog]
                 (전송대상 radio 선택)
```

### 사용자 인터랙션

| 액션 | 동작 |
|------|------|
| 행 클릭 | 미리보기 로드 (`GET /preview`) |
| 행 더블클릭 (`printable` 행만) | 전송대상 지정 다이얼로그 열기 |
| 다이얼로그에서 전송대상 선택 → 지정 | `POST /assign-output` → 목록 새로고침 |
| 판 선택 변경 | 목록 새로고침 |
| 새로고침 버튼 | 목록 새로고침 |

### 컬럼 구성

| 컬럼 | 필드 | 설명 |
|------|------|------|
| 면 | `page` | 페이지 번호 |
| 색상 | `colorType` | CMYK→컬러, GRAY→흑백, RGB→RGB |
| 섹션 | `sectionName` | 섹션명 + 섹션면 |
| 지역 | `regionName` | 지역명 |
| 광고규격 | `adInfoName` | AdInfo 이름 (없으면 -) |
| 광고지역 | `adRegionName` | AdRegion 이름 (없으면 -) |
| 면명 | `pageName` | 페이지 이름 (없으면 -) |
| 담당자 | `workerUserName` | 작업자 이름 (없으면 -) |
| 지면 | `pagePressedCount` | 지면 강판 횟수 (0이면 -) |
| 강판시간 | `pagePressedAt` | 지면 강판 시간 (PRESS 상태일 때만 표시) |
| 광고 | `adPressedCount` | 광고 강판 횟수 (0이면 -) |
| 광고시간 | `adPressedAt` | 광고 강판 시간 (PRESS 상태일 때만 표시) |
| PDF시간 | `pdfAt` | PrintControl.pdfAt (PDF 생성 시각) |
| PS시간 | `psAt` | PrintControl.psAt (PS 생성 시각) |
| 출력 | `printControlVersion` | PrintControl version (출력 횟수, 없으면 -) |
| 전송대상 | `outputInfoName` | 지정된 OutputInfo 이름 (없으면 -) |

### highlight 판정 로직

목록 행의 하이라이트(보라색 배경)는 다음 조건을 모두 만족할 때 `true`:

1. `printable === true` (지면+광고 모두 PRESS)
2. PrintControl이 없거나, PrintControl.pressedAt <= latestPressedMs

**의미**: 전송대상 지정 이후에 강판이 이루어졌으면 highlight = true (전송대상 지정이 최신 강판을 반영하고 있지 않으므로 사용자에게 "재지정 필요"를 시각적으로 알림).

**반대**: PrintControl.pressedAt > latestPressedMs이면 highlight = false (전송대상 지정이 최신 강판 이후에 이루어졌으므로 최신 상태).

---

## 권한

- **API**: `authenticate` → `requireCompanyScope` (`requirePrintControl`는 `/sender` 하위 라우트에만 적용)
  - `/print-control/monitor/**` — 모든 인증된 사용자 접근 가능
  - `/print-control/sender/**` — `isPrintControl` 또는 `isAdmin` 권한 필요
- **프론트엔드 라우트 가드**:
  - `/print-control` (base) — 모든 인증된 사용자 접근 가능
  - `/print-control/sender` — `isPrintControl` 또는 `isAdmin` 권한 필요
- **사이드바**: 모든 인증된 사용자에게 "공정모니터링" 메뉴 표시, "전송" 하위 메뉴는 권한이 있을 때만 표시

---

## PrintControl 라이프사이클

```
INIT (전송대상 지정)
  ↓
MERGE (지면+광고 결합)
  ↓
PDF (PDF 생성)
  ↓
TIFF (TIFF 생성)
  ↓
COMPLETE (완료)
```

전송대상을 지정할 때마다 `version + 1`, `status = INIT`으로 리셋된다. 이후 출력 파이프라인이 `INIT → MERGE → PDF → TIFF → COMPLETE` 순으로 진행되며, 각 단계에서 `pdfAt`, `psAt`이 갱신된다.