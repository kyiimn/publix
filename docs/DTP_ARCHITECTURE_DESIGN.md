# publix — 웹DTP 아키텍처·도메인 모델 설계

> **작성일:** 2026-12-16
> **독자:** 웹DTP 구축에 투입되는 그린필드 에이전트·개발자 (**본 문서만 읽고 설계 의도 전체를 이해할 수 있어야 한다.** 설계 논의에 참여하지 않은 사람을 기준으로 배경 지식과 근거를 자세히 기술했다.)
> **대상:** 도서·잡지 출판용 웹DTP 시스템 — 신문용 웹CTS와 **별개의 제품**
> **목적:** 웹CTS(신문)와 분리되는 웹DTP의 **제품 정의, 도메인 모델, 북(Book) 관리 방식, 에셋 관리, CTS↔DTP 분리·재활용 전략**과 그 **결정 근거**를 단일 결정 문서로 고정한다.

## 문서 계층 — 이 문서가 담당하는 범위

본 저장소에는 DTP 관련 설계 문서가 3개 있고, 각각 담당 계층이 다르다. 혼동하지 말 것.

| 문서 | 계층 | 질문 |
|------|------|------|
| [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) | 조판 **엔진 기능** 계층 | "InDesign 대비 엔진에 무엇이 있고 없는가?" |
| [`BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md`](./BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) | 엔진·편집기의 **Book(다문서 묶음) 확장** 명세 | "여러 문서를 하나의 책으로 묶어 번호·스타일·목차·PDF를 처리하려면 엔진·UI를 어떻게 확장하는가?" |
| **본 문서** | **응용/데이터 계층 (상위)** | "시스템이 **무엇을 어떤 구조로 저장하고, 누가 어떤 권한으로 관리하며, 무엇을 CTS에서 재사용하는가?**" |

즉, 본 문서에서 "도메인 모델"이라 하면 조판 엔진의 프레임/페이지 데이터(`packages/layout-element`의 `DocumentData` 등)가 아니라 **서비스 운영 단위인 업체·부서·사용자·제목·판·권한·자산**을 뜻한다.

---

## 목차

1. [이 문서를 읽는 법](#1-이-문서를-읽는-법)
2. [핵심 결정 요약 (D1~D6)](#2-핵심-결정-요약-d1d6)
3. [배경 지식](#3-배경-지식)
   - 3.1 publix 저장소와 웹CTS(신문)란 무엇인가
   - 3.2 신문 CTS 도메인과 도서/잡지 DTP 도메인은 어떻게 다른가
   - 3.3 웹CTS 현재 데이터베이스 스키마 개요
   - 3.4 출판 용어 정리 (제목·판·쇄·호·임프린트·ONIX·DAM)
   - 3.5 Adobe InDesign Book(`.indb`) 개념
   - 3.6 현재 구현 상태 (2026-12-16 기준)
4. [문제 정의 — 최초 제안 구조와 평가](#4-문제-정의--최초-제안-구조와-평가)
5. [업계 사례 조사 (결정의 근거)](#5-업계-사례-조사-결정의-근거)
6. [최종 도메인 모델 (확정)](#6-최종-도메인-모델-확정)
7. [북(Book) 관리 결정 — 파일 vs DB](#7-북book-관리-결정--파일-vs-db)
8. [에셋 관리 방안](#8-에셋-관리-방안)
9. [CTS ↔ DTP 분리 및 재활용 전략](#9-cts--dtp-분리-및-재활용-전략)
10. [그린필드 에이전트 준수 사항](#10-그린필드-에이전트-준수-사항)
11. [오픈 결정사항 / 다음 단계](#11-오픈-결정사항--다음-단계)

---

## 1. 이 문서를 읽는 법

- **결론만 필요하면:** §2(결정 요약) + §6(최종 도메인 모델)만 읽는다.
- **구현 착수 전 필독:** §3(배경), §4~5(문제 정의와 업계 근거), §9(재활용 매트릭스), §10(준수 사항).
- 본 문서의 결정(D1~D6)은 2026-12-16 설계 논의에서 **확정**된 것이다. 근거 없이 임의로 변경하지 않는다.
- 아직 확정되지 않은 항목은 §11(오픈 결정사항)에만 존재한다. 그 외 본문의 모든 내용은 결정 사항이다.

---

## 2. 핵심 결정 요약 (D1~D6)

| # | 결정 사항 | 결론 | 근거 절 |
|---|-----------|------|---------|
| D1 | 제품 분리 | 웹DTP는 신문 전용 구현(`apps/cts`, `packages/cts` — **db 포함**)을 재사용하지 않고, 새 `dtp` 디렉터리에 신규 구축한다. 단, 도메인 비의존 공유 패키지는 최대한 재사용한다. | §9 |
| D2 | 지원 범위 | **도서 + 잡지 모두** 지원한다. 제목(Title) 아래 발행 단위를 도서는 판/쇄, 잡지는 호로 둔다. | §3.2, §5 |
| D3 | 도메인 모델 | 업체(테넌트) → 부서 → 사용자 / 업체 → 폰트·색상·단위·출력(기본값) / **제목(Title)과 발행 단위(Edition/Issue)을 2계층으로 분리** / 권한은 **`(사용자\|부서) × (제목\|발행단위) × 역할` 조인 테이블**로 부여한다. | §5, §6 |
| D4 | 북 관리 | InDesign Book에 대응하는 북 매니페스트는 **파일이 아니라 DB**에 저장한다. 조판 엔진(`layout-element`)의 북 데이터는 저장소 중립 순수 상태를 유지하고, 저장은 호스트 어댑터가 DB로 구현한다. | §7 |
| D5 | 에셋 | 아티클(원고)과 이미지(그림/표지)를 **별도 관리 엔티티**로 둔다(CTS 패턴 계승). 자산 재사용 스코프를 **제목 공유 자산**과 **발행 단위 로컬 배치(참조)**로 분리한다. | §8 |
| D6 | 재활용 | `core`·`imaging`·`ui`·`dto`·`layout-element`·`layout-editor`·`pdf-gen`은 그대로 재사용. CTS의 도메인 패키지(db/dto/storage)와 앱(api/layout/system)은 새로 구축하되 **설계 패턴은 계승**한다. | §9 |

---

## 3. 배경 지식

### 3.1 publix 저장소와 웹CTS(신문)란 무엇인가

publix는 TypeScript(strict) + pnpm workspaces 모노레포로, **브라우저에서 조판(DTP)을 수행하는 제품군**을 개발하는 저장소다. 현재 두 제품이 있다.

- **웹CTS (신문용):** 신문 제작 시스템(Computerized Typesetting System의 맥락에서 쓰는 내부 명칭). 조간·석간을 매일 만드는 신문사의 지면 편집·광고 관리·기사 관리·출력 파이프라인을 제공한다. `apps/cts`(api/layout/system)와 `packages/cts`(db/dto/storage)가 이 제품 전용이다.
- **웹DTP (이 문서의 대상):** 도서·잡지 출판용. 아직 구축 전이며 본 문서가 그 상위 설계를 확정한다.

두 제품을 지탱하는 **공유 인프라**는 다음과 같다(전부 이미 구현되어 있다).

| 패키지 | 역할 |
|--------|------|
| `packages/layout-element` | 순수 조판 엔진(Web Components + React 래퍼). 문서·스프레드·페이지·마스터 페이지·문단/문자 스타일·표·이미지·스레딩·CMYK PDF 추출. **DOM/window 참조 금지 원칙**으로 브라우저와 Node.js(pdf-gen)에서 동일한 mm 좌표를 산출 |
| `packages/layout-editor` | 편집기 공유 패키지. `NEWSPAPER_PROFILE` / `DTP_PROFILE` 피처 게이트로 신문/일반 DTP UI를 분기 |
| `packages/dto` | 제품 무관 중립 DTO — 에이전트(layout-op, session, summary, apply-result)와 Zod 스키마 |
| `packages/imaging` | 인쇄용 이미지 처리(클리핑 패스, 마스크, CMYK PDF 오퍼레이터) |
| `packages/ui` | shadcn/ui 프리미티브 + 데이터테이블. 모든 UI 컴포넌트의 단일 소스 |
| `packages/core` | 공유 tsconfig, 로거, 에러코드 |
| `apps/pdf-gen` | Node.js PDF/TIFF 생성 CLI(`document-pdf/` 완료, `book-pdf/`는 설계 완료·구현 전) |

### 3.2 신문 CTS 도메인과 도서/잡지 DTP 도메인은 어떻게 다른가

웹CTS의 데이터 모델을 그대로 도서에 쓸 수 없는 이유는 도메인 자체가 다르기 때문이다. 이 차이가 D1(분리)과 D3(도메인 모델)의 출발점이다.

| 관점 | 신문 (웹CTS) | 도서 (웹DTP) | 잡지 (웹DTP) |
|------|--------------|---------------|--------------|
| 발행 주기 | **매일/주** — 발행물이 단명 | **판/쇄 단위** — 제목이 수년~수십 년 존속 | **월/주 단위(호)** — 제목이 장기 존속 |
| 제목의 수명 | 매체(`MediaInfo`) 자체가 제목. 발행물은 날짜로 소멸 | 제목(Title)이 ISBN·시리즈·저자와 함께 장기 존속. 발행물이 아니라 **출판물의 정체성** | 제목이 장기 존속 |
| 발행 단위의 키 | **발행일**(`pubDate`, `YYYYMMDD` 문자열) | **판/쇄** (제1판, 개정판, 초쇄, 재쇄) | **호** (2026년 1월호) |
| 자산의 수명 | 당일 광고·기사·사진은 다음 날 무의미 | **표지·시리즈 브랜드 에셋·삽화가 제목 생애 전반에 재사용** | 호와 호 사이 재사용 |
| 광고 | 핵심 도메인(광고 지역·광고 규격·광고 지면이 전부 전용 모델) | 사실상 없음(후순위) | 부분 존재 |
| 편집 단위의 축 | **지면(면)** — 오늘자 12면 경제 3면 | **문서(장)와 북** — 문서 여러 개를 묶어 하나의 책으로 | 지면과 문서 혼합 |
| 권한의 스코프 | 매체 단위("이 신문의 기자") | **제목/판 단위**("이 책의 편집자", "이 잡지의 디자이너") — 제목이 수백 개일 수 있음 | 제목/호 단위 |

핵심 함의: 신문 CTS는 "날짜를 잡으면 모든 것이 그 아래 매달리는" 모델이고, 도서/잡지 DTP는 "제목이 먼저 있고 그 아래 발행 단위가 늘어나는" 모델이다. 이 때문에 최소한 **제목 계층을 신설**해야 하며, 신문 모델(`MediaInfo` 중심)을 우겨넣을 수 없다.

### 3.3 웹CTS 현재 데이터베이스 스키마 개요

`packages/cts/db/prisma/schema.prisma`(PostgreSQL + Prisma)의 현재 구조 요약. **D1(분리)의 근거이자, 재사용할 패턴의 원천**이므로 반드시 이해해야 한다.

```
CompanyInfo (업체 = 멀티테넌트 루트)
├─ DeptInfo (부서) ──< UserInfo (사용자)          ← 업체→부서→사용자
├─ FontInfo / ColorInfo / UnitInfo / OutputInfo   ← 업체 공용 자원
├─ CompanyRole (매체/사용자/면 수 한도, 보관일, 스토리지/MCP 한도)
└─< MediaInfo (신문 매체: pressNum 호수, publishDays "0,1,2,3,4,5,6",
│              serverJobTime 등 신문 특화 필드)
     ├─< EditionInfo (지역판) / SectionInfo (섹션) / RegionInfo / AdRegionInfo
     ├─< Article / Ad / Image   (모두 pubDate + editionUid + sectionUid + page 소속)
     ├─< Publish (매체+발행일) ─< PagePlan (일별 지면 계획) ─< PageLayout / PrintControl
     ├─< WeekPlan / PageStructInfo / PageHeader / PageTemplate / PagePattern
     ├─< TextStylePresetInfo / PrinterInfo / MediaAIInfo / ProofPrintControl
     └─< UserRole (userUid @unique + mediaUid? — 매체 스코프 부울 역할)
```

재사용 가능성 판정:

- **패턴으로 재사용(모델은 신규):** 업체/부서/사용자 3계층, 업체 공용 자원(폰트·색상·단위·출력), 락/버전(`isLock`/`lockUserUid`/`version`), 생성/수정자 감사 컬럼, `Log` 감사 로그, `CompanyRole` 한도 체계.
- **재사용 불가(신문 특화):** `MediaInfo`(호수·발행 요일 등 신문 매체 특화), `pubDate Char(8)` 소속 체계, 광고 도메인 전체(`Ad`/`AdRegionInfo`/`AdInfo`), 지역판 `EditionInfo`, 일간 지면 계획(`Publish`→`PagePlan`→`PageLayout`), `UserRole`의 매체 스코크 부울 역할(도서는 제목·판 단위 다대다 권한 필요, §6.3).
- **주의(이름 충돌):** CTS의 `EditionInfo`는 신문 **지역판**(같은 날 서울판/경기판)이다. 본 문서의 **발행 단위 Edition(판/쇄)** 와 이름만 같고 전혀 다른 개념이다. DTP 스키마를 작성할 때 이 둘을 혼동하지 말 것.

### 3.4 출판 용어 정리 (제목·판·쇄·호·임프린트·ONIX·DAM)

그린필드 에이전트는 출판 도메인 용어를 사전에 정확히 알아야 한다. 한국 출판계 기준으로 정리한다.

| 용어 | 정의 | 웹DTP 모델 대응 |
|------|------|-----------------|
| **제목 (Title)** | 하나의 출판물 정체성. "이 책", "이 잡지" 자체. ISBN·시리즈·저자·임프린트가 붙는다. 잡지에서는 잡지명이 제목이다 | `Title` 엔티티 |
| **판 (Edition)** | 도서에서 **내용이 개정되어 다시 발행**되는 단위. 초판, 제2판, 개정판. 판이 바뀌면 새 ISBN이 부여되는 경우가 많다 | 발행 단위 (도서) |
| **쇄 (Printing/Impression)** | **같은 판형·내용으로 다시 인쇄**하는 것. 초쇄, 2쇄, 재쇄. 부수 보충이 목적이고 내용은 같다 | 발행 단위 (도서) |
| **호 (Issue)** | 잡지의 발행 회차. "2026년 1월호" | 발행 단위 (잡지) |
| **임프린트 (Imprint)** | 한 출판사 안의 브랜드/계열. 출판사는 하나여도 임프린트·시리즈마다 서체 체계와 디자인 팔레트가 다르다 | `Title` 소속 속성 + 폰트/색상 오버라이드의 근거 (§6.4) |
| **ONIX** | 출판 업계 서지 메타데이터 교환 국제 표준(ONIX for Books). 제목·저자·ISBN 등 제품 데이터의 교환 형식. 업계 도구(open.junixx 등)가 제목 관리의 기준 형식으로 쓴다 | `Title` 메타데이터 설계 참조 |
| **DAM** | Digital Asset Management. 이미지·문서 등 디지털 자산의 중앙 저장·메타데이터·권한 관리. 모든 출판 플랫폼의 표준 구성 요소 | §8 에셋 관리 |
| **북 (Book)** | InDesign 개념. **문서들을 묶는 매니페스트**(§3.5). "책"이라는 뜻이 아님 | `Book` 엔티티 (§7) |
| **스레딩 (Threading)** | 하나의 텍스트 흐름이 여러 프레임/페이지로 이어지는 것 | 엔진 개념 (`layout-element` 완료) |

### 3.5 Adobe InDesign Book(`.indb`) 개념

웹DTP의 북 관리(D4)를 이해하려면 InDesign의 Book 개념을 알아야 한다. (엔진 확장 상세는 [`BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md`](./BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §1 참조. 여기선 도메인 이해에 필요한 만큼만 요약.)

- InDesign의 **Book(`.indb`)**은 여러 개의 독립 문서(`.indd`)를 하나의 출판물(단행본, 매거진, 매뉴얼)로 묶어 관리하는 **경량 매니페스트(포인터 컨테이너)**다.
- **비파괴적 참조:** 북 파일은 개별 문서의 본문을 복사해 담지 않는다. **순서 있는 문서 참조 목록**과 북 전역 정책(스타일 소스, 번호 매기기 옵션, 동기화 옵션)만 저장한다.
- **분업·성능 격리:** 여러 편집자가 장(Chapter)별 문서를 독립 편집하면서, 출력 시점에 하나의 책처럼 통합 처리한다. **웹DTP의 핵심 가치(장별 동시 편집)가 여기서 나온다.**
- 4대 해결 영역: ① 문서 경계를 넘는 연속 번호 매기기(페이지/챕터/섹션/명명 목록, 홀·짝 시작, 자동 빈 페이지) ② 스타일 소스 지정·동기화(문단/문자/표/마스터/목차 스타일/색상을 기준 문서에서 전파) ③ 북 범위 장문 기능(목차 TOC, 상호 참조, 색인의 문서 간 통합) ④ 일괄 프리플라이트 + 단일 PDF 출력.
- **도메인적 함의:** 북은 "책의 물리적 구성"이지 "책의 행정 정보(ISBN·저자·발행 이력)"가 아니다. 그래서 본 설계에서 북은 **발행 단위(판/쇄/호)에 소속되는 조판 산출물**로 위치한다(§7.5).

### 3.6 현재 구현 상태 (2026-12-16 기준)

- **조판 엔진(`layout-element`):** 문서·스프레드·페이지·마스터 페이지·문단/문자 스타일·표(다중 면 분할)·이미지(크롭/반전/회전)·텍스트 스레딩·목차/색인(단일 문서)·명명 목록·정렬/분배·눈금자/가이드/스냅·CMYK PDF(재단선/도련선, MediaBox/BleedBox/TrimBox)까지 구축 완료. 자세한 역량과 InDesign 대비 잔여 갭은 [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md).
- **편집기(`layout-editor`):** 규격/마스터/페이지 편집 UI, 명명 스타일·CMYK 스와치 관리, 29규칙 Preflight를 갖추었고 `DTP_PROFILE` 피처 게이트로 일반 DTP UI 전환이 가능하다.
- **문서 수준까지 구현 완료** (사용자 확인): 페이지 → 문서(다중 페이지 `DocumentData`)까지 동작한다.
- **북은 미구현:** InDesign Book에 대응하는 다문서 묶음은 구현 전이며, 엔진·UI 확장 명세가 [`BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md`](./BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md)(WU-01~18)로 준비되어 있다. 이 명세는 **저장소 중립**(§7.2)이므로 본 문서의 "DB 저장" 결정과 충돌 없이 실행할 수 있다.
- **웹DTP의 서버측(DB/API/권한/자산):** 전무. 본 문서가 그 설계를 확정하며, `packages/dtp/*`, `apps/dtp/*`를 신규 구축한다(§9).

---

## 4. 문제 정의 — 최초 제안 구조와 평가

### 4.1 최초 제안 (2026-12-16 논의 원문)

웹DTP 구축의 출발점이 된 사용자 제안 구조:

```
업체 (Company)
├── 부서 (Dept)
│   └── 사용자 (User)
├── 폰트 / 색상 / 단위 / 출력
└── 도서? 프로젝트? (명칭 미정 — 업체 직속 사업 단위)
    └── 편집권한이 있는 사용자와의 링크
```

이 제안에 대해 "웹을 통한 도서/잡지 출판 CMS 사례를 조사해 적합성을 판단"한 결과가 §5이고, 그 평가를 반영해 §6 모델로 확정했다.

### 4.2 평가 결과

**맞았던 것 (그대로 채택):**

| 제안 항목 | 판정 | 근거 |
|-----------|------|------|
| 업체를 테넌트 루트로 | 채택 | 현재 CTS와 동일 패턴. 업계도 동일 — open.junixx의 멀티테넌트(출판사/임프린트가 한 설치에), censhare의 도메인 관리 |
| 업체 아래 폰트·색상·단위·출력 | 채택(+보완) | CTS `FontInfo`/`ColorInfo`/`UnitInfo`/`OutputInfo`와 동일. **보완:** 폰트·색상은 제목 단위 오버라이드 추가(§6.4) — 임프린트/시리즈마다 서체·팔레트가 다르기 때문 |
| 부서 아래 사용자 | 채택(+보완) | CTS `DeptInfo`→`UserInfo`와 동일, K4(Xpublisher 포함 유사)의 departments와 일치. **보완:** 부서는 조직 소속일 뿐, 권한은 별도 모델(§6.3) |

**부족했던 것 (신설·교체):**

| 부족 항목 | 조치 | 근거 |
|-----------|------|------|
| "도서? 프로젝트?"를 하나로 뭉뚱그림 | **제목(Title)과 발행 단위(Edition/Issue) 2계층으로 분리** | 업계 전반이 제목/발행단위를 분리(WoodWing Brand→Issue, Xpublisher Magazine→Issue, open.junixx title→work→editions). WoodWing은 잡지·신문용 "주기성 Brand"와 도서·광고용 "프로젝트형 Brand"를 명시적으로 구분. 도서는 "1 제목 → N 판/쇄"가 기본이므로 제목에 바로 지면을 붙이면 개정판·중쇄를 만들 수 없다 |
| 발행 단위(판/쇄/호) 계층 부재 | 신설 | 위와 동일. 실제 지면·출력·마감이 붙는 계층이 발행 단위다 |
| "편집권한 있는 사용자와의 직접 링크" | **조인 테이블(RoleAssignment)로 교체** | 업계 어디도 사용자↔제목 FK 직결을 쓰지 않는다(§5 각 사례, §6.3의 3가지 이유) |
| 자산 재사용 스코프 부재 | 신설 | 표지·시리즈 자산은 제목 생애 전반에 재사용됨. 신문 모델(자산이 발행일에 소멸)을 그대로 쓰면 안 됨(§8) |

---

## 5. 업계 사례 조사 (결정의 근거)

웹 기반 도서/잡지 출판 CMS·편집 제작 플랫폼을 조사했다. 조사 시점 2026-12, 공개 문서 기준. **제품마다 명칭은 다르지만 구조는 수렴한다**는 것이 이 조사의 결론이고, 그 수렴점이 D3 모델의 근거다.

### 5.1 WoodWing Studio (구 Enterprise Server) — 가장 영향력 있는 표준 모델

- **구조:** `Brand`(제목/출판물 정체성, 예: Times, National Geographic) ⊃ `Categories`(스포츠/경제 등 주제 분류) · `Workflow Statuses`(초고→검토→발행) · `Authorizations` · `Issues`(실제 발행물: 오늘자 신문, 이번 달 잡지) · `Editions`(같은 Issue의 지역·매체 변형: 서울판/경기판, iPad판/Kindle판).
- **권한:** 사용자그룹을 Brand에 추가하고, `Authorization Rule` = (Category × Workflow Status × Access Profile) 조합으로 파일에 대한 행위를 제어한다. 예: "경제 섹션 + '발행 준비 완료' 상태에서는 발행 가능". 사용자 한 명이 여러 그룹 소속 가능.
- **핵심 원칙 두 가지:** ① **콘텐츠와 발행의 분리** — 기사를 Brand+Category에만 소속시켜 만들어 두고, 나중에 발행 채널(Print/Web)의 Issue/Edition에 배정한다. ② **주기성 Brand(잡지·신문)와 프로젝트형 Brand(도서·광고)의 구분** — 권한 부여 위치도 주기성은 Brand 유지보수에서, 프로젝트형은 Issue 유지보수에서 한다(도서에서 "제목/발행단위 어느 쪽에 권한을 다는가"의 기준).
- **Dossier:** 스토리 단위 폴더 — 관련 기사·이미지·레이아웃·참고자료를 한 곳에 모은다. "제목 공유 자산 + 발행 단위 배치"의 원형.
- **시사점:** Title/발행단위 2계층, 권한=주체×범위×역할 조인, 조직과 권한의 분리 — 본 설계 D3의 직접적 근거.

### 5.2 vjoon K4

- **구조:** 웹 관리 화면에서 publications(제목)과 issues(호), sections, 언어 변형, 메타데이터를 관리. **departments/divisions(부서)** 가 조직 단위로 존재. 서버 관리(하위 시스템·DAM·DB 연결)와 출판 관리(사용자·그룹·권한·워크플로)의 2단계 관리 계층.
- **워크플로:** 상태 기반(선형)과 작업 기반(병렬·의존성·되감기) 두 모델.
- **시사점:** 부서를 조직 단위로 두는 것의 정당성. 제목→호 구조의 재확인.

### 5.3 Fabasoft Xpublisher — 도서와 잡지 계층이 공존하는 사례

- **잡지 계열(Media Edition):** `Workroom`(조직·권한 단위) → `Magazine`(제목) → `Issue`(호). Workroom/Magazine마다 역할(Editor, Editor-in-Chief, All Rights)을 부여한다.
- **도서 계열(Publishing):** `Project`(유형 지정, 하위 프로젝트 가능) → `Product`(제품 = 계층 컴포넌트 + 레이아웃 템플릿 + 배정 자산, 메타데이터로 제품 유형·발행일·회차 보유) → `Deployment Format`(PDF/EPUB/HTML 등 산출물 정의, InDesign Server·Antenna House·PrintCSS 등 제조 서비스 선택).
- **DAM:** 자산 선반(Asset Shelf)이 접근 권한을 정의하고, 외부 에이전시 협업용 External Area가 있다.
- **시사점:** 하나의 제품 안에서 **잡지 계층(제목→호)과 도서 계층(프로젝트→제품)이 모두 필요**하다는 것 = D2(도서+잡지)의 난이도 근거. 자산 선반 = 제목 공유 자산의 원형.

### 5.4 Quark Publishing System (QPS)

- **구조:** 출판물(publication)을 섹션(section)으로 나누고, **섹션별 접근 사용자 목록** + **사용자 클래스**(역할별 앱별 권한)를 조합한다. 파일의 상태(워크플로 단계)에 따라 보안이 동적으로 변한다(예: "원고 편집 준비 완료" 상태가 되면 기자는 잠김).
- **시사점:** 1990년대 시스템이지만 "권한 = 범위(섹션) 목록 + 주체 클래스"라는 조인 사고의 원형. CTS `UserRole` 부울 모델과 유사한 부분이 있으나 스코프가 동적이라는 점이 다르다.

### 5.5 censhare

- **구조:** 도메인 관리(Domain Management)로 멀티테넌트를 격리 — 한 도메인의 사용자는 다른 도메인 콘텐츠를 볼 수 없다. 사용자·역할·그룹·지역·국가 단위 세분 권한. Multi-Brand 애드온으로 사업 단위·외부 고객·브랜드·서브브랜드를 추가.
- **시사점:** 테넌트 루트(업체) 아래 브랜드/서브브랜드(임프린트·시리즈) 계층의 정당성.

### 5.6 open.junixx — 도서 중심·가장 최신의 권한 모델

- **구조:** 브라우저 기반, 하나의 설치에 여러 출판사·임프린트·자회사가 **별도 데이터와 자체 설정으로** 입주하는 멀티테넌트. ONIX 3.0 기반 제목(title) 관리가 중심 제품 DB. **Work 개념에서 "기여자·텍스트 메타데이터를 한 번만 유지하고 그 아래 모든 edition이 공유"** — Title/발행단위 분리의 직접 근거.
- **권한:** 모듈별 6단계(없음/읽기/쓰기/삭제/내보내기/관리)를 **그룹으로 부여**하고, 개별 사용자에게 그룹 없이 예외를 주고, 모듈별 **하드 블록**(그룹이 허용해도 차단)을 둔다. 모든 변경이 이전/이후 값과 함께 기록되고 롤백 가능.
- **시사점:** 그룹 부여 + 개인 예외 + 하드 차단의 3단 조합, 제목(Title)을 ONIX 중심의 장명 엔티티로 보는 관점.

### 5.7 Sanity (참고 — 웹 편집 계열)

구조화 JSON(Content Lake)으로 기사·저자·호(issue)·카테고리를 모델링하고, Content Release로 한 호의 모든 변경을 묶어 동시 발행한다. 인쇄 조판은 담당하지 않으나 **호(issue) 단위 운영과 발행 묶음**의 참고 사례.

### 5.8 조사로 도출한 공통 원칙 (D3의 근거)

1. **제목(Title)과 발행 단위(Issue/Edition)를 반드시 분리한다.** 전 사례 공통 (WoodWing Brand→Issue, Xpublisher Magazine→Issue, K4 publication→issue, open.junixx work→editions).
2. **콘텐츠와 발행(출력)을 분리한다.** 콘텐츠를 제목에 소속시켜 만들고, 발행 단위에 나중에 배정한다 (WoodWing의 설계 원칙).
3. **권한은 주체(그룹/사용자) × 범위(제목/호/섹션) × 역할(액세스 프로파일)의 조인이다. 사용자↔제목 FK 직결은 어떤 사례에도 없다.** (WoodWing Authorization Rule, QPS 섹션 목록+클래스, open.junixx 6단계+예외+차단)
4. **조직 단위(부서/워크룸)와 권한은 별개다.** 소속이 권한을 결정하지 않는다 (Xpublisher Workroom과 역할의 분리, K4 부서와 그룹의 분리).
5. **테넌트 루트(출판사/업체) 아래에 테넌트별 자원 설정(폰트·색상·출력 등)이 붙는다.** (open.junixx 테넌트별 설정, censhare 도메인, 현재 CTS Company 구조와 동일)

---

## 6. 최종 도메인 모델 (확정)

### 6.1 전체 구조

```
Company (업체 / 멀티테넌트 루트)
├── Dept (부서) ──< User (사용자)             [조직 소속 — 권한 아님]
├── Font · Color · Unit · Output              [업체 기본값 — 공용 자원]
├── Title (제목: 도서·잡지의 정체성)
│   ├── ISBN·시리즈·임프린트·저자 등 메타데이터
│   ├── Font/Color 오버라이드 (선택)           [시리즈·임프린트별 서체/팔레트]
│   └──< Edition | Issue (발행 단위)           [도서: 판/쇄, 잡지: 호]
│         ├── 마감·부수·판형·출력 설정
│         ├── Book (북 매니페스트) ──< BookDocument ──> Document(문서)  [§7]
│         ├──< Page/Layout · OutputJob (출력 이력)
│         └──< AssetPlacement (자산 배치 참조) [§8]
└── RoleAssignment (권한 조인)
      = (User | Dept) × (Title | Edition) × Role(viewer/editor/reviewer/approver/output)

Asset (자산 저장소 — 아티클/이미지 별도 엔티티)  [§8]
├── 제목 공유 자산: companyUid 또는 titleUid 소속
└── 배치: AssetPlacement가 발행 단위·지면을 참조
```

### 6.2 엔티티별 상세

#### Company (업체)
- **책임:** 멀티테넌트 격리의 루트. 제한·한도·테넌트 설정.
- **CTS 대응:** `CompanyInfo` + `CompanyRole`(매체/사용자/면 수 한도, 보관일, 스토리지/MCP 한도) 패턴을 그대로 개념 계승.
- **업계 대응:** open.junixx 테넌트, censhare 도메인.

#### Dept (부서) / User (사용자)
- **책임:** Dept는 조직 단위(편집부·디자인실 등). User는 부서 소속 계정. **소속은 권한이 아니다** — 권한은 RoleAssignment로만 부여한다(§6.3).
- **CTS 대응:** `DeptInfo` → `UserInfo` 동일 패턴.
- **업계 대응:** K4 departments/divisions, Xpublisher Workroom의 조직 측면.

#### Font / Color / Unit / Output
- **책임:** 업체 공용 자원. 폰트 파일(라이선스·파일 관리), CMYK 색상 스와치, 단위 기본값(mm/Q/pt — 조판 단위 체계), 출력 프리셋(PDF/PressPDF/TIFF·재단선/도련선 등).
- **CTS 대응:** `FontInfo`/`ColorInfo`/`UnitInfo`/`OutputInfo` 동일 패턴.
- **업계 대응:** open.junixx "테넌트별 설정", censhare 도메인별 자원.

#### Title (제목)
- **책임:** 지속되는 출판물 정체성. ISBN(도서), 시리즈, 임프린트, 저자/기여자, 표지 등 **장명 메타데이터**의 소유자. ONIX 관점의 제목 마스터.
- **CTS 대응:** `MediaInfo`의 자리(제목 계층)에 대응하되 **신규 모델** — 신문 특화 필드(호수·발행 요일) 없음.
- **업계 대응:** WoodWing Brand, Xpublisher Magazine, open.junixx title.

#### Edition | Issue (발행 단위)
- **책임:** 한 번의 생산·발행 실행. 도서는 판/쇄(내용 개정=판, 동일 내용 재인쇄=쇄 — §3.4), 잡지는 호. 마감일·부수·판형·출력 설정이 붙는다. **실제 지면 편집·출력·감사가 일어나는 계층**이다. 북 매니페스트와 자산 배치가 여기 소속된다.
- **CTS 대응:** `Publish`(매체+발행일)의 자리에 대응하나 도메인이 다르므로 신규 모델.
- **업계 대응:** WoodWing Issue, Xpublisher Issue/Product, open.junixx edition.
- **주의:** CTS `EditionInfo`(신문 지역판)과 이름이 같지만 무관(§3.3).

#### RoleAssignment (권한 조인)
- **책임:** §6.3 참조.

#### Book / BookDocument (§7에서 상술)

#### Asset / AssetPlacement (§8에서 상술)

### 6.3 권한 모델 — 왜 직접 링크가 아니라 조인인가

최초 제안은 "제목에 편집권한이 있는 사용자와의 링크"였다. 이를 조인 테이블로 교체한 이유 3가지(§5.8 원칙 3·4의 구체화):

1. **권한은 "편집" 하나가 아니다.** 보기·편집·검토·승인·출력 등 단계별 역할이 존재한다(초고 작성자는 확정 지면을 못 고치고, 출력 담당만 PDF를 뽑는 식의 운영이 필요).
2. **부서 단위 일괄 부여·회수가 필요하다.** "편집부 전원에게 이 제목의 편집 권한"을 부여/회수하려면 주체가 사용자와 부서 양쪽이어야 한다. 사용자 FK 직결이면 매번 1명씩 건드려야 한다.
3. **한 사용자가 여러 제목·발행 단위에서 서로 다른 역할을 갖는다.** 다대다 조인이 본질이다.

```
RoleAssignment {
  subject: (UserUid | DeptUid)      // 권한 주체 — 개인 또는 부서(부서원 상속)
  scope:   (TitleUid | EditionUid)  // 권한 범위 — 제목 전체 또는 특정 발행 단위
  role:    viewer | editor | reviewer | approver | output   // 역할 enum(§11 O2)
}
```

**CTS `UserRole`과의 차이(근거):** CTS는 `userUid @unique`(사용자당 1행) + `mediaUid` 스코프의 부울 역할 집합(`isAdmin`/`isPlanner`/`isEditor`/`isAd`/`isPrintControl`)이다. 매체 수가 적고 역할이 고정적인 신문에서는 타당하다. 웹DTP는 제목이 수백 개일 수 있고 사용자마다 제목별 역할이 달라 **범위를 조인에 두는 다대다 모델**이 필수다. WoodWing(그룹+Authorization Rule), QPS(섹션 목록+클래스), open.junixx(그룹+개인 예외+하드 블록) 모두 이 모양이다.

**부서 ≠ 역할:** "편집부 소속"이 곧 편집 권한이 아니다. 소속(Dept)과 권한(RoleAssignment)을 분리하면, 마케팅부 소속이 특정 제목의 검토자가 되는 운영이 가능하다.

### 6.4 폰트·색상 스코프 — 왜 제목 단위 오버라이드인가

폰트·색상은 업체 기본값(Company 소속)으로 시작한다(CTS 동일). 그러나 도서 출판은 **한 출판사 안에도 임프린트·시리즈마다 서체 체계와 브랜드 팔레트가 다르다**(§3.4 임프린트). "이 시리즈는 이 서체만 허용"을 강제하려면 제목(Title) 수준에서 업체 기본값을 오버라이드하거나 좁히는 계층이 필요하다.

- **Unit(단위)·Output(출력)은 인프라 성격**이라 업체 단위 기본값이면 충분하다(CTS `UnitInfo`/`OutputInfo`와 동일 운영).
- **Font·Color만** 제목 오버라이드를 허용한다. 오버라이드는 선택적이며, 미지정 시 업체 기본값이 적용된다.

---

## 7. 북(Book) 관리 결정 — 파일 vs DB

### 7.1 결론 (D4)

북 매니페스트는 **파일이 아니라 DB에 저장한다.** 이 결정은 조판 엔진의 북 설계를 전혀 바꾸지 않는다 — 저장 계층(호스트 어댑터 구현)에만 국한된다.

### 7.2 전제 확인 — 북 확장 설계안은 "파일"을 요구하지 않는다

[`BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md`](./BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md)을 오해하지 말 것. 이 설계안은 **저장소 중립(storage-neutral)** 이다:

- 북 문서 엔트리의 저장 참조 `BookDocumentEntry.sourceRef` 주석 원문: **"호스트 저장소 참조 키(파일 경로, DB UID 등). 엔진은 불투명 문자열로 취급"** (§3.1). 엔진은 sourceRef가 파일인지 DB UID인지 알지도 않고 알 필요도 없다.
- 저장·로드·PDF 트리거는 전부 `BookHostAdapter`(호스트에 IoC 주입)로 위임한다 (§3.8). `layout-editor`는 백엔드 API 직접 호출 0건이 이 패키지의 아키텍처 원칙이다.
- 설계안 §1.1에서 `.indb`를 "파일"이라 기술한 것은 **InDesign 원본 개념의 설명**일 뿐, publix가 파일로 저장하라는 명세가 아니다.

따라서 "설계안과 같이 파일로" 해야 할 의무가 없으며, 저장소만 DB로 잡아도 WU-01~18은 수정 없이 실행 가능하다.

### 7.3 DB를 채택한 근거 4가지

1. **참조 무결성·조인.** 북은 문서 UID의 순서 있는 참조 목록이다(§3.5). 문서가 이미 DB에서 관리되므로, 매니페스트도 DB에 있어야 FK와 `Book → BookDocument → Document` 조인이 성립한다. 파일이면 "본문은 DB, 목록은 파일"로 분리되어 두 저장소가 어긋나는 지점이 생긴다.
2. **멀티테넌트·권한·감사 통합.** 북 매니페스트는 발행 단위(Edition/Issue)의 소속물이다(§6.2). 편집 권한(RoleAssignment), 락/버전 이력(`isLock`/`lockUserUid`/`version`), 생성/수정 감사(`createdUserUid`/`updatedUserUid`)는 전부 DB row에 걸리는 수명주기다. 파일은 이 수명주기에서 이탈한다.
3. **동시편집.** 웹DTP의 핵심 가치는 여러 편집자가 장별 문서를 동시 편집하는 것이다(§3.5). 북 매니페스트(문서 추가·제거·재정렬)를 파일로 두면 동시 수정 충돌·손실 위험이 새로 생긴다.
4. **목록·검색 UI.** "내가 권한 있는 북 목록", "이 제목의 북 전체" 같은 화면은 DB 쿼리(조인·필터·페이징)로만 자연스럽다.

### 7.4 파일이 유리한 조건 (그리고 왜 지금 아닌가)

파일 기반 매니페스트가 유리한 유일한 경우는 **실제 InDesign `.indb` 파일을 읽고 쓰거나 InDesign 사용자와 매니페스트를 주고받아야 할 때**다. 웹DTP는 그린필드 브라우저 제품으로 InDesign 상호운용 요구가 없으므로 해당하지 않는다.

**설계 원칙:** 향후 InDesign 연동이 요구되더라도 **가져오기/내보내기 변환 경계**에서 처리한다. 내부 저장 방식(DB)을 파일로 되돌리는 것이 아니라, DB ↔ `.indb` 변환기를 만드는 것이다.

### 7.5 DB 모델과 엔진의 경계

`BookData.documents`를 통짜 JSON 컬럼으로 박지 말고, 현재 Prisma 정규 관계 컨벤션(CTS 스키마 참조)에 맞춰 join 테이블로 둔다:

```
Book (북 매니페스트)
├── uid, name
├── editionUid                        ← 발행 단위(Edition/Issue)에 소속 [§6.2]
├── styleSourceDocumentId             ← 스타일 소스 문서 (InDesign 동등 개념)
├── numberingOptions / syncOptions (JSON)  ← 북 전역 번호·동기화 정책
└──< BookDocument (join)
      ├── bookUid, documentUid
      ├── sortOrder                  ← 문서 순서 보존
      └── numberingOverride (JSON)    ← 문서별 번호 오버라이드 (설계안 BookDocumentNumberingOverride)
```

**경계 규칙(핵심):**

- 엔진(`layout-element`)의 `BookData`·`book-numbering`·`book-sync`·TOC/상호참조/색인 확장은 **순수 함수·순수 상태를 유지**한다. 파일도 DB도 모른다.
- 호스트(`apps/dtp/*`)가 DB row에서 `BookData`를 조립해 `BookHostAdapter`(`saveBook`/`loadDocument`/`saveDocument`/`openDocument`/`exportBookPdf`)로 주입한다. **저장소 선택은 이 어댑터 구현에만 존재한다.**
- 이 결정으로 [`BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md`](./BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) WU-01~18의 명세, 테스트, 빌드 게이트는 그대로 유효하다.

---

## 8. 에셋 관리 방안

### 8.1 기본 방향 (D5)

아티클(원고/본문)과 이미지(그림/표지)를 **별도 관리 엔티티**로 둔다 — CTS `Article`/`Image` 패턴 계승. 이는 업계 표준 구성(DAM)과도 일치한다: Xpublisher의 자산 선반/DAM, WoodWing의 Dossier(스토리 단위 자산 모음), censhare의 DAM이 모두 이 구조다.

### 8.2 도서의 자산 재사용 스코프 — 2층 구분

신문과 도서의 결정적 차이(§3.2): 신문 자산은 발행일에 소멸하지만, **도서 자산은 제목 생애 전반에 재사용된다**(표지, 시리즈 로고, 삽화, 저자 사진). 따라서 하나의 소속 축이 아니라 둘로 나눈다.

| 스코프 | 내용 | 소속 |
|--------|------|------|
| **제목 공유 자산** | 표지, 시리즈 브랜드 에셋, 공용 이미지/로고 — 여러 판/쇄에서 재사용 | `companyUid` 또는 `titleUid` (§11 O3) |
| **발행 단위 로컬 배치** | 특정 판/쇄/호의 지면에 실제로 놓이는 것 | 자산 자체는 공유 저장소에 두고, "어느 발행 단위의 어느 문서/지면에 배치되었는지"를 `AssetPlacement`(참조)로 관리 |

**CTS `Image`를 그대로 쓰면 안 되는 근거:** CTS `Image`는 `editionUid`(지역판)+`pubDate`+`page`에 직결된 소속 모델이다. 신문(당일 소멸)에는 타당하나, 이 구조로는 표지를 2판에서 재사용할 수 없다. **자산(엔티티)과 배치(참조)의 분리**가 도서에는 필수다.

### 8.3 아티클(원고)의 위치

아티클은 업계의 "content separated from publishing" 원칙(§5.8 원칙 2)에 따라 **제목 소속으로 먼저 작성**되고, 발행 단위의 문서/지면에 배치된다. 웹CTS에서 기사가 매체+발행일+섹션 소속이던 것과 달리, 도서 원고는 제목·장(문서) 소속이 자연스럽다.

---

## 9. CTS ↔ DTP 분리 및 재활용 전략

### 9.1 원칙 (D1·D6)

**`apps/cts`, `packages/cts`(신문 전용 — db 포함)는 웹DTP에 직접 재사용하지 않는다.** 대신 도메인 비의존 공유 패키지와 엔진·편집기·인쇄 파이프라인은 그대로 재사용하고, 도메인 패키지·앱만 `dtp` 디렉터리에 신규 구축하되 CTS의 **설계 패턴을 계승**한다.

### 9.2 재활용 매트릭스

| 경로 | 성격 | 처리 | 근거 |
|------|------|------|------|
| `packages/core` | 공유 tsconfig·로거·에러코드 | **재사용** | 제품 무관 |
| `packages/imaging` | 인쇄 이미지 처리·CMYK PDF 오퍼레이터 | **재사용** | 제품 무관. pdf-gen이 이미 의존 |
| `packages/ui` | shadcn/ui·데이터테이블 | **재사용** | 제품 무관. 모든 UI 프리미티브의 단일 소스(저장소 규칙) |
| `packages/dto` | 중립 DTO(layout-op·session·summary·agent) | **재사용** | "제품 무관"이 명시된 중립 패키지 |
| `packages/layout-element` | 순수 조판 엔진 | **재사용** | DTP_INDESIGN_GAP_ANALYSIS의 주체. 문서 수준까지 완성(§3.6). 북 확장은 설계안 WU로 진행 |
| `packages/layout-editor` | 편집기 공유 패키지 | **재사용** | `DTP_PROFILE` 피처 게이트가 이미 존재 — 신문 프로파일과 DTP 프로파일 분기가 설계돼 있음 |
| `apps/pdf-gen` | PDF/TIFF 생성 CLI | **재사용** | `document-pdf/` 완료 + `book-pdf/` 설계 완료(BOOK_EXTENSION §3.7) |
| `packages/cts/db` | 신문 Prisma 스키마·클라이언트 | **신규 대체** → `packages/dtp/db` | `MediaInfo`·광고 도메인·지역판·일간 지면 계획 등 신문 특화(§3.3). DTP 도메인 모델(§6)이 필요 |
| `packages/cts/dto` | 신문 DTO | **신규 대체** → `packages/dtp/dto` | 신문 도메인 전용 |
| `packages/cts/storage` | CTS 스토리지·경로 빌더 | **신규 대체** → `packages/dtp/storage` | 신문 경로 체계 전용 |
| `apps/cts/api` | 신문 API (Express + DDD) | **신규 대체** → `apps/dtp/api` | 신문 도메인. 단 DDD 계층·테넌트 격리 패턴은 계승(§9.4) |
| `apps/cts/layout` | 신문 지면 편집 UI(호스트) | **신규 대체** → `apps/dtp/layout` | `layout-editor`를 얹는 신규 호스트 |
| `apps/cts/system` | 신문 시스템 관리 UI | **신규 대체** → `apps/dtp/system` (필요시) | 신문 관리 도메인 |

### 9.3 신규 디렉터리 스케치

```
apps/dtp/
├── api/          # Express + DDD (CTS api 계층 패턴 계승, DTP 도메인 신규)
├── layout/       # 편집기 호스트 — layout-editor(DTP_PROFILE) + BookHostAdapter의 DB 구현체
└── system/       # 시스템 관리 UI (필요시)
packages/dtp/
├── db/           # Prisma 스키마 — Company/Dept/User/Font/Color/Unit/Output/
│                 #   Title/Edition|Issue/RoleAssignment/Book/BookDocument/Asset... (§6~8)
├── dto/          # DTP 전용 DTO·Zod 스키마
└── storage/      # DTP 스토리지·경로 빌더
```

### 9.4 패턴 재사용 (코드 복사가 아니라 설계 계승)

CTS 구현에서 다음 **패턴**을 DTP에 맞게 재구현한다. 원본 코드를 import하지 않는다:

- DDD 계층 구조(domain/application/infrastructure/interface)
- Company isolation — 모든 쿼리에 `companyUid` 테넌트 격리를 강제하는 구조
- 인증/세션(JWT, refresh token 회전) — 스키마의 `UserToken`, OAuth(`OAuthClient`/`AgentGrant` 등) 모델은 패턴 참조
- 감사 로그 — `Log` 모델(주체·대상·요약·before/after 스냅샷·모듈·액션 enum) 구조
- 락/버전 이력 — `isLock`/`lockUserUid`/`version`/생성자·수정자 컬럼 조합
- 한도 체계 — `CompanyRole`의 한도 패턴(제목 수·사용자 수·스토리지 등으로 조정)
- 스키마 문서 동기화 — CTS의 `docs/db-schema.md` 관례를 `packages/dtp`에도 적용(§10)

---

## 10. 그린필드 에이전트 준수 사항

이 설계를 구현하는 에이전트가 반드시 지켜야 할 저장소 규칙(AGENTS.md/RULES.md 발췌, 이 설계에 직접 영향을 주는 것만):

1. **`packages/layout-element/` 수정은 사용자 사전 승인 필요.** 북 확장 WU를 수행하려면 이 규칙이 적용됨을 사용자에게 확인받을 것.
2. **토폴로지 프리플라이트:** `layout-editor`와 `apps/pdf-gen`은 `layout-element`의 **빌드된 `dist/`**를 소비한다. 엔진 수정 후 반드시 빌드 게이트(`pnpm --filter layout-element build`)로 `dist/`를 갱신한 뒤 하위 패키지를 타입체크·테스트한다. 소스 수정은 빌드 전까지 "전파된 것"이 아니다.
3. **`layout-editor` 내부에서 백엔드 API 직접 호출 금지.** 북 저장·로딩·PDF 트리거를 포함한 모든 저장소 접근은 호스트 어댑터 주입 — 이것이 §7.5 "저장소 선택이 호스트에만 국한된다"를 가능하게 하는 원칙이다.
4. **UI 프리미티브는 `packages/ui`(`@publix/ui`)에만 추가.** 앱 로컬 `components/ui/` 금지.
5. **패키지 간 상대 경로 import 금지** — 패키지명으로 import.
6. **DB 스키마 문서 동기화:** `packages/dtp/db` 스키마 작성·변경 시 CTS의 `docs/db-schema.md` 관례에 따라 문서를 동반 갱신한다.
7. **자동 수행 가능:** `tsc --noEmit`, 단일 테스트 파일. **승인 필요:** `pnpm add/remove`, 빌드/배포, git push/commit, 파일·디렉터리 삭제.

---

## 11. 오픈 결정사항 / 다음 단계

### 11.1 오픈 결정사항 (미확정 — 구현 중 논의로 확정)

| # | 항목 | 논점 | 현재 후보 |
|---|------|------|-----------|
| O1 | 도서 판/쇄와 잡지 호를 **하나의 발행 단위 모델**로 통합할지, 별도 모델로 둘지 | 통합하면 스키마가 단순, 별도면 도메인 표현이 정확. WoodWing은 Issue 하나로 통합, Xpublisher는 계열별 분리 | Prisma 스키마 초안에서 확정 |
| O2 | `RoleAssignment` 역할 enum 최종 목록 | viewer/editor/reviewer/approver/output 5종이면 충분한지, 도서 검수(교열·교정) 역할을 별도로 둘지 | 초안: 5종 |
| O3 | 제목 공유 자산의 소속 — `companyUid`(업체 DAM) vs `titleUid`(제목 라이브러리) | 업체 단일 DAM이 재사용성이 높고, 제목 귀속이 격리가 명확하다. 하이브리드(업체 DAM + 제목 태그) 가능 | 스키마 초안에서 확정 |

### 11.2 다음 단계 (권장 순서)

1. `packages/dtp/db` Prisma 스키마 초안 작성 — 본 문서 §6(도메인 모델) + §7.5(북 모델) + §8(에셋 모델)을 Prisma로 구체화. O1~O3를 이 단계에서 확정한다.
2. `packages/dtp/dto`·`packages/dtp/storage` 스캐폴딩 (CTS 대응 패키지 구조 참조).
3. `apps/dtp/api` DDD 계층 스캐폴딩 — Company isolation 미들웨어 패턴부터 (CTS 구현 참조).
4. `apps/dtp/layout` 호스트 — `layout-editor`(`DTP_PROFILE`) 연결.
5. 북 확장 실행 — [`BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md`](./BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) WU-01~18을 그대로 진행하되, 호스트 어댑터(`BookHostAdapter`) 구현체만 **DB 저장소**(§7)로 구현.
