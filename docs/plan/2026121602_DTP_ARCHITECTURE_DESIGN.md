# publix — 웹DTP 아키텍처·도메인 모델 설계

> **작성일:** 2026-12-16 (개정: 2026-12-17 — 코드베이스 정합성 반영, D7\~D8 추가, O1\~O3 최종 확정 및 그린필드 구현 의도·기대 동작 상술 · **선과제 진행: 2026-12-17 Phase A 선과제 3건 완료** — `apps/cts/pdf-gen` 이동 ✅ · `packages/pdf-renderer` 추출 ✅ · `packages/layout-session` 추출 ✅. 상세는 §3.6·§9.2·§11.2 · **2026-12-18: Phase B(WU-B00~B15) 구현 완료** — `packages/dtp/{db,dto,storage}`·`packages/dto` 책등 함수·workspace 글롭 추가, 타입체크·지정 테스트 GREEN, WU-B07 DB 마이그레이션 적용(`publix_dtp`)·XOR CHECK 검증 포함) **독자:** 웹DTP 구축에 투입되는 그린필드 에이전트·개발자 (**본 문서만 읽고 설계 의도 전체, "왜 이렇게 설계했는지(Why)", "무엇을 어떻게 구현해야 하는지(What/How)", "구현 후 어떤 동작과 불변식을 만족해야 하는지(Expected Outcome)"를 완전히 이해할 수 있어야 한다.** 설계 논의에 참여하지 않은 사람을 기준으로 배경 지식과 근거를 생략 없이 기술했다.) **대상:** 도서·잡지 출판용 웹DTP 시스템 — 신문용 웹CTS와 **별개의 제품** **목적:** 웹CTS(신문)와 분리되는 웹DTP의 **제품 정의, 도메인 모델, 권한·워크플로·생명주기, 북(Book) 관리, 에셋·원고·배치, PDF 데몬 출력, CTS↔DTP 분리·공유 패키지 전략**과 그 **결정 근거**를 단일 결정 문서로 고정한다.

## 문서 계층 — 이 문서가 담당하는 범위

본 저장소에는 DTP 관련 설계 문서가 3개 있고, 각각 담당 계층이 다르다. 혼동하지 말 것.

| 문서 | 계층 | 질문 |
| --- | --- | --- |
| [2026112301_DTP_INDESIGN_GAP_ANALYSIS.md](./2026112301_DTP_INDESIGN_GAP_ANALYSIS.md) | 조판 **엔진 기능** 계층 | "InDesign 대비 엔진에 무엇이 있고 없는가?" |
| [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) | 엔진·편집기·PDF·호스트의 **Book(다문서 묶음) 확장** 명세 | "여러 문서를 하나의 책으로 묶어 번호·스타일·목차·상호참조·색인·PDF·저장소를 어떻게 구현하는가?" |
| **본 문서** | **응용/데이터/인프라 계층 (상위)** | "웹DTP 시스템이 **무엇을 어떤 구조로 저장하고, 누가 어떤 권한으로 관리하며, 출력·협업·실시간 통신을 어떤 아키텍처로 구동하고, 무엇을 CTS에서 분리·재사용하는가?**" |

즉, 본 문서에서 "도메인 모델"이라 하면 조판 엔진의 프레임/페이지 데이터(`packages/layout-element`의 `DocumentData` 등)가 아니라 **서비스 운영 단위인 업체·부서·사용자·출판물·발행본·권한·자산·원고·출력작업**을 뜻한다.

---

## 1. 이 문서를 읽는 법

* **결론만 빠르게 파악하려면:** §2(핵심 결정 요약 D1\~D8) + §6(최종 도메인 모델)을 먼저 읽는다.
* **구현 착수 전 필독:** §3(배경 지식), §4\~§5(문제 정의와 업계 근거), §6\~§8(상세 도메인·권한·북·에셋·원고 설계 및 기대 불변식), §9(분리·공유 패키지·재활용 매트릭스), §10(그린필드 에이전트 준수 사항).
* **설계 의도 존중 원칙:** 본 문서의 모든 결정(D1\~D8 및 구 O1\~O3)은 2026-12-17 설계 검토에서 **최종 확정**되었다. 그린필드 에이전트는 각 절에 명시된 \*\*"왜 필요한가 / 어떻게 구현하는가 / 무엇을 기대하는가"\*\*를 기준으로 삼아, 편의상 임의로 단순화하거나 우회 구현하지 않는다.

---

## 2. 핵심 결정 요약 (D1\~D8)

| \# | 결정 사항 | 결론 | 기대 효과 / 불변식 | 근거 절 |
| --- | --- | --- | --- | --- |
| D1 | 제품 분리 | 웹DTP는 신문 전용 구현(`apps/cts/*`, `packages/cts/*` — DB 포함)을 직접 재사용하지 않고, `apps/dtp/*`·`packages/dtp/*`에 신규 구축한다. `pnpm-workspace.yaml`에 두 워크스페이스 글롭을 추가한다. | CTS 신문 코드와 DTP 도서/잡지 코드가 서로의 스키마·비즈니스 규칙을 오염시키지 않는다. | §9 |
| D2 | 지원 범위 (구 O1 확정) | **도서 + 잡지 모두** 지원한다. 발행본은 **단일 `Edition` 모델**로 통합하고 `Title.publicationType: 'BOOK' \| 'MAGAZINE'`으로 구분하며, 도서(판/쇄/ISBN-13)와 잡지(권/호/표지일) 필드를 선택 컬럼으로 둔다. | 하나의 발행·권한·북·출력 파이프라인으로 도서와 잡지를 모두 운영할 수 있다. | §3.2, §6.2 |
| D3 | 도메인·권한·생명주기 (구 O2 확정) | 업체(테넌트) → 부서 → 사용자 / 업체 공용 자원 + Title 단위 폰트·색상 오버라이드 / **출판물(`Title`) → 발행본(`Edition`)** 2계층 + 개정판/중쇄 `fork` 모델 / 테넌트 `CompanyRole` + 콘텐츠 `RoleAssignment`(5역할 + `ALLOW\|DENY` + 워크플로 상태 매트릭스). | 수백 개 출판물에 대한 다대다 권한·예외 차단·상태별 편집 잠금·발행 완료된 발행본의 불변성이 보장된다. | §5, §6 |
| D4 | 북 관리 + 저장소 중립 어댑터 | 웹DTP 운영 환경에서 북 매니페스트는 \*\*DB(`Book` + `BookDocument`)\*\*에 저장한다. 단, 조판 엔진(`layout-element`), 편집기(`layout-editor`), PDF 코어(`packages/pdf-renderer`)는 \*\*저장소 중립 어댑터(`BookHostAdapter`, `BookDataSourceAdapter`)\*\*를 통해 북 정의가 DB에 있든 로컬 `.pubxbook` 파일에 있든 동일하게 받아들인다. | 서버 협업(DB)과 오프라인/CLI(`.pubxbook`) 양쪽에서 동일한 엔진·UI·PDF 결과를 산출한다. | §7 |
| D5 | 에셋·원고·배치 (구 O3 확정) | 하이브리드 DAM(`Asset.companyUid` 필수 + `Asset.titleUid?` 선택) + 불변 `AssetVersion`(웹 프록시 vs 인쇄용 원본 분리 — CTS 구현 패턴 계승). `AssetPlacement`는 문서 저장 시 자동 동기화되는 파생 인덱스. `Article`(원고)은 별도 엔티티로 v1 단방향 배치 + 수동 갱신(v2 Linked Story). | 표지·시리즈 에셋을 여러 판/쇄에 재사용하면서도 과거 발행본의 원본 이미지를 훼손하지 않으며, 편집 속도와 인쇄 품질을 동시 확보한다. | §8 |
| D6 | API 패턴 & WS/MCP 공유 | `apps/dtp/api`는 `apps/cts/api`의 현행 **Flat Module 아키텍처**(`Route → Controller → Service → Prisma + Types`)를 계승한다(과거 `AGENTS.md`의 DDD 언급은 폐기됨). 실시간 편집 WS(`/ws/layout`)와 에이전트 MCP(`/mcp/layout`) 코어를 \*\*`packages/layout-session`\*\*으로 추출해 CTS/DTP 양쪽이 공유한다. | 불필요한 보일러플레이트 없이 CTS와 일관된 API 구조를 유지하고, DTP도 실시간 편집 및 AI 에이전트(MCP)를 동등하게 지원한다. | §9.2, §9.4 |
| D7 | PDF 파이프라인 분리 & 데몬 출력 | 기존 `apps/pdf-gen`(CTS DB/스토리지 결합)을 \*\*`apps/cts/pdf-gen`\*\*으로 이동하고, 도메인 무관 렌더링 코어를 \*\*`packages/pdf-renderer`\*\*로 추출한다. \*\*`apps/dtp/pdf-gen`\*\*을 **서버 데몬**으로 신설해 HTTP 요청과 무관하게 DB `OutputJob` 큐를 폴링·렌더링·저장하고 결과를 DB에 피드백한다. | 수백 페이지 북 PDF 출력 시 HTTP 타임아웃·API 메모리 고갈이 발생하지 않으며, CTS와 DTP가 동일한 렌더링 코어로 화면↔PDF 100% 동일성을 유지한다. | §6.2, §9.2 |
| D8 | 인쇄 사양·동시성 안전장치 | `Edition`에 인쇄·제본 메타데이터(판형·제본방식·종이두께 → 책등 폭 자동 계산)를 포함하고, 북 문서 재정렬은 2단계 음수 오프셋 트랜잭션으로 유니크 제약 충돌을 방지하며, 문서 잠금은 `lockExpiresAt` TTL + heartbeat + 관리자 강제 해제를 적용한다. | 인쇄 사고(책등 오차·중철 4배수 위반), DB 재정렬 에러, 브라우저 비정상 종료로 인한 영구 좀비 잠금을 구조적으로 차단한다. | §6.2, §7.5 |

> **진행 상태 메모 (2026-12-20):**
> - **Phase A 완료 (2026-12-17):** 선과제 3건 — `apps/cts/pdf-gen` 이동 ✅, `packages/pdf-renderer` 추출 ✅, `packages/layout-session` 추출 ✅. 상세는 §3.6·§9.2·§11.2.
> - **Phase B 구현 완료 (2026-12-18):** `pnpm-workspace.yaml` DTP 글롭 추가(WU-B00), `packages/dtp/db`(WU-B01~B08 — Prisma 30모델·`resolveEffectiveResources`·마이그레이션 파일·`db-schema.md`), `packages/dtp/storage`(WU-B09), `packages/dtp/dto`(WU-B10~B14 — Zod 스키마·권한 평가기·워크플로 매트릭스), `packages/dto` 책등 폭 함수(WU-B15). Prisma validate/generate·타입체크·지정 테스트 GREEN. **`publix_dtp` DB 생성·마이그레이션 2건 적용·`migrate status` drift 없음·XOR CHECK 제약 검증 완료.**
> - **Phase C·D 완료 (2026-12-19, BOOK Phase 7 2026-12-20):** `apps/dtp/api`·`apps/dtp/pdf-gen`·`apps/dtp/layout`, `packages/pdf-renderer`의 `book-pdf`/`bookContext` 확장(WU-10b·WU-11), BOOK WU-01~22 및 Phase 7 WU-23~27 구현·검증 완료. `prisma` 제약 정렬 migration도 적용 정리됨(`migrate status` up to date). 상세는 `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md`와 `docs/plan/2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §7.8.
> - **Phase E 완료 (2026-12-20):** `apps/dtp/system` 관리 콘솔(WU-E01)과 `e2e/dtp` 전 스택 E2E(WU-E02 — 시나리오 1~7, CTS 무회귀 49/49). 상세는 `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md` §「Phase E 구현 검증 기록」·`e2e/dtp/README.md`.

---

## 3. 배경 지식

### 3.1 publix 저장소와 웹CTS(신문)란 무엇인가

publix는 TypeScript(strict) + pnpm workspaces 모노레포로, **브라우저에서 조판(DTP)을 수행하는 제품군**을 개발하는 저장소다. 현재 두 제품으로 구성된다.

* **웹CTS (신문용):** 신문 제작 시스템(Computerized Typesetting System의 맥락에서 쓰는 내부 명칭). 조간·석간을 매일 만드는 신문사의 지면 편집·광고 관리·기사 관리·출력 파이프라인을 제공한다. `apps/cts/*`(api/layout/system/pdf-gen)와 `packages/cts/*`(db/dto/storage)가 이 제품 전용이다.
* **웹DTP (이 문서의 대상):** 도서·잡지 출판용. 본 문서가 그 상위 설계를 확정한다. Phase B(데이터·스토리지·DTO 기반 `packages/dtp/{db,dto,storage}`)가 2026-12-18, Phase C·D(`apps/dtp/{api,pdf-gen,layout}`·BOOK WU-01~22)와 BOOK Phase 7(WU-23~27)까지 2026-12-19~20 구축 완료되었고, `apps/dtp/system`과 Phase E 전 스택 E2E(WU-E01·E02)도 2026-12-20 완료되었다.

두 제품을 지탱하는 **공유 인프라 패키지**는 다음과 같다:

| 패키지 | 상태 | 역할 |
| --- | --- | --- |
| `packages/layout-element` | 구현 완료(북 확장 WU-01~09·Phase 7 포함) | 순수 조판 엔진(Web Components + React 래퍼). 문서·스프레드·페이지·마스터 페이지·문단/문자 스타일·표·이미지·스레딩·목차/색인·CMYK PDF 추출. **DOM/window 참조 금지 원칙**으로 브라우저와 Node.js에서 동일한 mm 좌표를 산출 |
| `packages/layout-editor` | 구현 완료(북 UI WU-12~18·Phase 7 포함) | 편집기 공유 패키지. `NEWSPAPER_PROFILE` / `DTP_PROFILE` 피처 게이트로 신문/일반 DTP UI를 분기. `EditorResourceRegistry` IoC, 35규칙 Preflight, 백엔드 API 직접 호출 0건 |
| `packages/dto` | 구현 완료(북 Op 확장, Phase A 중립 DTO 이동, Phase B 책등 폭 함수 포함) | 제품 무관 중립 DTO — 에이전트(`layout-op`, `session`, `summary`, `apply-result`)와 Zod 스키마 + Phase A에서 이동한 중립 항목(`AGENT_SCOPES`/`AgentScope`, `MCP_LIMIT_*`, 원격 MCP envelope·세션 툴 스키마, `RemoteEditorCatalogEntry`/`toRemoteMcpInputSchema`) + Phase B 책등 폭 계산/중철 4배수 순수 함수(`book/spine.ts`) |
| `packages/imaging` | 구현 완료 | 인쇄용 이미지 처리(클리핑 패스, 마스크, CMYK PDF 오퍼레이터) |
| `packages/ui` | 구현 완료 | shadcn/ui 프리미티브 + 데이터테이블. 모든 UI 컴포넌트의 단일 소스 |
| `packages/core` | 구현 완료(Phase A 공용 유틸 포함) | 공유 tsconfig, 로거, 에러코드 + Phase A에서 공용화한 `HttpError`, `readIntEnv`, `createTokenBucket` |
| `packages/pdf-renderer` | **✅ 추출 완료 (2026-12-17, D7) · book-pdf/bookContext 구현 완료 (2026-12-19, WU-10b·11)** | `apps/pdf-gen`에서 도메인 무관 PDF 렌더링 코어(`extractPostData`, `renderPdf`, `mergePdfs`, `xref-tokenizer`, `print-marks`, `overlay-image`, `image-to-pdf-snippet`, `inline-images`, `generate-document-pdf`) + `PdfResourceProvider`/`BookDataSourceAdapter` IoC 추출. `book-pdf`·`bookContext` 확장도 WU-10b·WU-11에서 구현 완료 |
| `packages/layout-session` | **✅ 추출 완료 (2026-12-17, D6)** | `apps/cts/api`의 실시간 편집 WS(`/ws/layout`, `LayoutSessionHub`) 및 MCP(`/mcp/layout`, OAuth 2.1 + 툴 핸들러) 코어 추출 완료. CTS는 인증·권한·문서 로더 어댑터를 주입(무회귀 검증 + e2e 49/49 통과) |
| `packages/dtp/db` | **✅ Phase B 완료 (2026-12-18)** | `@publix/dtp-db` — Prisma 30모델·13 enum 스키마, XOR CHECK 마이그레이션 2건, `db-schema.md`, `resolveEffectiveResources`(폰트 정책·색상 오버라이드 단일 해석). `publix_dtp` DB 적용 완료 |
| `packages/dtp/dto` | **✅ Phase B 완료 (2026-12-18)** | `@publix/dtp-dto` — 요청 Zod 스키마·응답 타입·enum, 권한 5단계 평가기, 워크플로 상태 매트릭스/전이 |
| `packages/dtp/storage` | **✅ Phase B 완료 (2026-12-18)** | `@publix/dtp-storage` — 파일타입 5종(`dtp-doc`, `dtp-book-pdf`, `dtp-asset-orig`, `dtp-asset-proxy`, `dtp-font`)·경로 빌더·`LocalStorageProvider` |

### 3.2 신문 CTS 도메인과 도서/잡지 DTP 도메인은 어떻게 다른가

웹CTS의 데이터 모델을 그대로 도서에 쓸 수 없는 이유는 도메인 자체가 다르기 때문이다. 이 차이가 D1(분리)과 D3(도메인 모델)의 출발점이다.

| 관점 | 신문 (웹CTS) | 도서 (웹DTP) | 잡지 (웹DTP) |
| --- | --- | --- | --- |
| 발행 주기 | **매일/주** — 발행물이 단명 | **판/쇄 단위** — 출판물이 수년\~수십 년 존속 | **월/주 단위(호)** — 출판물이 장기 존속 |
| 출판물의 수명 | 매체(`MediaInfo`) 자체가 상위 단위. 발행물은 날짜로 소멸 | 출판물(`Title`)이 ISBN·시리즈·저자와 함께 장기 존속. 발행본이 아니라 **출판물의 정체성** | 출판물(`Title`)이 ISSN·브랜드와 함께 장기 존속 |
| 발행본의 키 | **발행일**(`pubDate`, `YYYYMMDD` 문자열) | **판/쇄** (제1판, 개정판, 초쇄, 재쇄) | **권/호** (제12권 3호, 2026년 1월호) |
| 자산의 수명 | 당일 광고·기사·사진은 다음 날 무의미 | **표지·시리즈 브랜드 에셋·삽화가 출판물 생애 전반에 재사용** | 호와 호 사이 재사용 |
| 광고 | 핵심 도메인(광고 지역·광고 규격·광고 지면이 전부 전용 모델) | 사실상 없음(후순위) | 부분 존재 |
| 편집 단위의 축 | **지면(면)** — 오늘자 12면 경제 3면 | **문서(장)와 북(Book)** — 문서 여러 개를 묶어 하나의 책으로 | 지면과 문서/북 혼합 |
| 권한의 스코프 | 매체 단위("이 신문의 기자") | **출판물/판 단위**("이 책의 편집자", "제2판 검수자") — 출판물이 수백 개일 수 있음 | 출판물/호 단위 |

**핵심 함의:** 신문 CTS는 "날짜를 잡으면 모든 것이 그 아래 매달리는" 모델이고, 도서/잡지 DTP는 "출판물이 먼저 있고 그 아래 발행본(판/쇄/호)이 늘어나는" 모델이다. 이 때문에 최소한 **출판물 계층과 발행본 계층을 분리 신설**해야 하며, 신문 모델(`MediaInfo` + `pubDate` 중심)을 우겨넣을 수 없다.

### 3.3 웹CTS 현재 데이터베이스 스키마 및 API 구조 개요

`packages/cts/db/prisma/schema.prisma`(PostgreSQL + Prisma)와 `apps/cts/api/ARCHITECTURE.md`의 현재 구조 요약이다. **D1(분리)의 근거이자, 재사용할 패턴의 원천**이므로 반드시 이해해야 한다.

```
CompanyInfo (업체 = 멀티테넌트 루트)
├─ DeptInfo (부서) ──< UserInfo (사용자)          ← 업체→부서→사용자
├─ FontInfo / ColorInfo / UnitInfo / OutputInfo   ← 업체 공용 자원
├─ CompanyRole (매체/사용자/면 수 한도, 보관일, 스토리지/MCP 한도)
└─< MediaInfo (신문 매체: pressNum 호수, publishDays "0,1,2,3,4,5,6",
│              serverJobTime 등 신문 특화 필드)
     ├─< EditionInfo (판) / SectionInfo (섹션) / RegionInfo / AdRegionInfo
     ├─< Article / Ad / Image   (모두 pubDate + editionUid + sectionUid + page 소속;
     │                           이미지는 웹 프록시 / 인쇄용 원본 분리 구현 완료)
     ├─< Publish (매체+발행일) ─< PagePlan (일별 지면 계획) ─< PageLayout / PrintControl
     ├─< WeekPlan / PageStructInfo / PageHeader / PageTemplate / PagePattern
     ├─< TextStylePresetInfo / PrinterInfo / MediaAIInfo / ProofPrintControl
     └─< UserRole (userUid @unique + mediaUid? — 매체 스코프 부울 역할)
```

재사용 가능성 판정:

* **패턴으로 계승(모델은 신규):** 업체/부서/사용자 3계층, 업체 공용 자원(폰트·색상·단위·출력), 이미지 웹 프록시 vs 인쇄 원본 분리 파이프라인, 락/버전(`isLock`/`lockUserUid`/`version`), 생성/수정자 감사 컬럼, `Log` 감사 로그, `CompanyRole` 한도 체계.
* **재사용 불가(신문 특화):** `MediaInfo`(호수·발행 요일 등 신문 매체 특화), `pubDate Char(8)` 소속 체계, 광고 도메인 전체(`Ad`/`AdRegionInfo`/`AdInfo`), 판 `EditionInfo`, 일간 지면 계획(`Publish`→`PagePlan`→`PageLayout`), `UserRole`의 매체 스코프 부울 역할(도서는 출판물·발행본 스코프 다대다 권한 필요, §6.3).
* **API 구조 실사(`apps/cts/api/ARCHITECTURE.md`):** `cts-api`는 최초에 DDD 4계층을 시도했으나 불필요한 복잡성 때문에 **Flat Module 아키텍처**(`src/modules/{module}/{module}.{route,controller,service,types}.ts`, `Route → Controller → Service → Prisma + Types`)로 전환했다. 일부 루트 문서(`AGENTS.md` 등)에 과거 DDD 표기가 남아 있으나 현행 코드베이스 기준은 Flat Module이며, DTP API도 이 패턴을 그대로 계승한다(D6).
* **주의(이름 충돌):** CTS의 `EditionInfo`는 신문 **판**이다(같은 날 지역 구분은 별도 `RegionInfo`). 본 문서의 \*\*발행본 `Edition`(판/쇄/호)\*\*와 이름만 같고 전혀 다른 개념이다. DTP 스키마 작성 시 절대 혼동하지 말 것.

### 3.4 출판 용어 정리 (출판물·판·쇄·호·임프린트·ONIX·DAM)

그린필드 에이전트는 출판 도메인 용어를 사전에 정확히 알아야 한다. 한국 출판계 기준으로 정리한다.

| 용어 | 정의 | 웹DTP 모델 대응 |
| --- | --- | --- |
| **출판물 (Title)** | 하나의 출판물 정체성. "이 책", "이 잡지" 자체. ISBN/ISSN·시리즈·저자·임프린트가 붙는다. 잡지에서는 잡지명이 이에 해당한다 | `Title` 엔티티 |
| **발행본 (Edition)** | 출판물 아래에서 실제 발행을 대표하는 단위. 도서의 판/쇄 또는 잡지의 권/호를 하나로 묶으며 상태·마감·부수·인쇄/제본 사양·북 구성을 소유한다 | `Edition` 엔티티 |
| **판 (Edition No)** | 도서에서 **내용이 개정되어 다시 발행**되는 단위. 초판, 제2판, 개정판. 판이 바뀌면 새 ISBN이 부여되는 경우가 많다 | `Edition.editionNo` (`publicationType=BOOK`, `forkReason=REVISION`) |
| **쇄 (Printing/Impression)** | **같은 판형·내용으로 다시 인쇄**하는 것. 초쇄, 2쇄, 재쇄. 부수 보충이나 오탈자 수정이 목적이며 판형·구성은 같다 | `Edition.printingNo` (`publicationType=BOOK`, `forkReason=REPRINT`) |
| **호 (Issue)** | 잡지의 발행 회차. "제12권 3호", "2026년 1월호" | `Edition.volumeNo`·`Edition.issueNo`·`Edition.coverDate` (`publicationType=MAGAZINE`) |
| **임프린트 (Imprint)** | 한 출판사 안의 브랜드/계열. 출판사는 하나여도 임프린트·시리즈마다 서체 체계와 디자인 팔레트가 다르다 | `Title.imprint` + `TitleFontPolicy`/`TitleColorOverride` (§6.4) |
| **책등 (Spine)** | 제본된 책의 옆면(세네카). 총 페이지 수와 종이 두께에 따라 폭(mm)이 달라지므로 표지 조판 시 정확한 계산이 필수다 | `Edition`의 `bindingType`·`paperThicknessMm` 기반 자동 산출 (§6.2) |
| **ONIX** | 출판 업계 서지 메타데이터 교환 국제 표준(ONIX for Books). 표제·저자·ISBN 등 제품 데이터의 교환 형식 | `Title` 메타데이터 설계 참조 |
| **DAM** | Digital Asset Management. 이미지·문서 등 디지털 자산의 중앙 저장·버전·메타데이터·권한 관리 | `Asset` + `AssetVersion` + `AssetPlacement` (§8) |
| **북 (Book)** | InDesign 개념. **문서들을 묶는 경량 매니페스트**(§3.5). "도서(Title)"와 다른 개념 | `Book` + `BookDocument` (§7) |
| **스레딩 (Threading)** | 하나의 텍스트 흐름이 여러 프레임/페이지로 이어지는 것 | 엔진 개념 (`layout-element` 완료) |

### 3.5 Adobe InDesign Book(`.indb`) 개념

웹DTP의 북 관리(D4)를 이해하려면 InDesign의 Book 개념을 알아야 한다. (엔진·PDF·UI 확장 상세는 [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §1 참조.)

* InDesign의 \*\*Book(`.indb`)\*\*은 여러 개의 독립 문서(`.indd`)를 하나의 출판물(단행본, 매거진, 매뉴얼)로 묶어 관리하는 \*\*경량 매니페스트(포인터 컨테이너)\*\*다.
* **비파괴적 참조:** 북은 개별 문서의 본문을 복사해 담지 않는다. **순서 있는 문서 참조 목록**과 북 전역 정책(스타일 소스, 번호 매기기 옵션, 동기화 옵션)만 저장한다.
* **분업·성능 격리:** 여러 편집자가 장(Chapter)별 문서를 독립 편집하면서, 출력 시점에 하나의 책처럼 통합 처리한다. **웹DTP의 핵심 가치(장별 동시 편집)가 여기서 나온다.**
* **4대 해결 영역:** ① 문서 경계를 넘는 연속 번호 매기기(페이지/챕터/섹션/명명 목록, 홀·짝 시작, 자동 빈 페이지) ② 스타일 소스 지정·동기화(문단/문자/표/마스터/목차 스타일/색상을 기준 문서에서 전파) ③ 북 범위 장문 기능(목차 TOC, 상호 참조, 색인의 문서 간 통합) ④ 일괄 프리플라이트 + 단일 CMYK PDF 출력.
* **도메인적 함의:** 북은 "책의 물리적 조판 구성"이지 "책의 행정 정보(ISBN·저자·발행 이력)"가 아니다. 그래서 본 설계에서 북은 **발행본(`Edition`)에 소속되는 조판 산출물**로 위치하며, 하나의 `Edition` 아래 본문 북 + 별책부록 북처럼 복수의 북을 둘 수 있다(`Edition 1:N Book`).

### 3.6 현재 구현 상태 (2026-12-20 기준)

* **조판 엔진(`layout-element`):** 문서·스프레드·페이지·마스터 페이지·문단/문자 스타일·표(다중 면 분할)·이미지(크롭/반전/회전)·텍스트 스레딩·목차/색인/상호참조(단일 문서)·명명 목록·정렬/분배·눈금자/가이드/스냅·CMYK PDF(재단선/도련선, MediaBox/BleedBox/TrimBox)까지 구축 완료. 북 확장(WU-01~09)과 Phase 7(WU-23~27)도 완료. 잔여 갭은 [2026112301_DTP_INDESIGN_GAP_ANALYSIS.md](./2026112301_DTP_INDESIGN_GAP_ANALYSIS.md).
* **편집기(`layout-editor`):** 규격/마스터/페이지 편집 UI, 명명 스타일·CMYK 스와치 관리, 35규칙 Preflight를 갖추었고 `DTP_PROFILE` 피처 게이트로 일반 DTP UI 전환이 가능하다. 북 UI(WU-12~18)·Phase 7(WU-23~27)도 완료.
* **✅ 북 확장 완료 (2026-12-19 WU-01~22, 2026-12-20 Phase 7 WU-23~27):** [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) 명세대로 엔진·편집기·PDF·DTP API/호스트 어댑터 구현·검증 완료. (초기 2026-12-17 기준의 "북은 미구현" 서술은 이력으로 대체됨)
* **✅ 선과제 완료 (2026-12-17, Phase A):**
  * **✅ `apps/pdf-gen` → `apps/cts/pdf-gen` 이동 완료** (`@publix/cts-pdf-gen`). CTS 전용 코드는 `CtsPdfResourceProvider`로 `@publix/cts-db`/`@publix/cts-storage` 리소스를 주입해 `@publix/pdf-renderer`를 호출한다. CTS 테스트 9/9 통과.
  * **✅ `packages/pdf-renderer` 추출 완료** (`@publix/pdf-renderer`). 도메인 무관 PDF 코어 + `PdfResourceProvider`/`BookDataSourceAdapter` IoC. CTS·DTP DB/스토리지 import 0건. **`book-pdf`와 `bookContext` 확장도 WU-10b·WU-11에서 구현 완료(2026-12-19)**.
  * **✅ `packages/layout-session` 추출 완료** (`@publix/layout-session`). WS hub/gateway + MCP 코어(세션 툴/카탈로그 어댑터/프롬프트/리소스) + OAuth 2.1 코어(`OAuthStore`/`OAuthQuotaPort`/`SessionProbe`/`OAuthAuditPort` 포트 주입). CTS API 무회귀 + MCP e2e 49/49 통과.
* **✅ PDF 생성기 완료 (2026-12-19):** `apps/dtp/pdf-gen` 데몬(`@publix/dtp-pdf-gen`)과 `packages/pdf-renderer`의 `book-pdf`/`bookContext` 확장(WU-10b·WU-11) 구현 완료.
* **✅ Phase B 데이터·스토리지·DTO 기반 완료 (2026-12-18):** `pnpm-workspace.yaml` DTP 글롭, `packages/dtp/db`(Prisma 스키마·`resolveEffectiveResources`·마이그레이션 파일·`db-schema.md`), `packages/dtp/storage`, `packages/dtp/dto`(Zod 스키마·권한 평가기·워크플로 매트릭스), `packages/dto` 책등 폭 함수. WU-B00~B15 GREEN. **WU-B07의 `publix_dtp` DB 마이그레이션 2건 적용·`migrate status` drift 없음·XOR CHECK 제약 검증 완료.**
* **✅ 웹DTP 서버·프론트(`apps/dtp/*`):** Phase C·D 완료(2026-12-19) — `apps/dtp/api`·`apps/dtp/pdf-gen`·`apps/dtp/layout`. **DTP 잔여 갭 해소(Track A~I) ✅ 완료(2026-12-20)** — 프리셋 매핑, 명명 목록/각주·미주 시드 영속화, 각주·미주 북 연속(제품 확장), Book MCP 7도구, 상태 배지, 수동 갱신 3종, Export Selected/Print/Package, Include Prefix 토글, 공식 N/A 처분 + 독립 검증·후속 해소(§12.4). `apps/dtp/system`과 Phase E(전 스택 E2E)는 2026-12-20 완료.

---

## 4. 문제 정의 — 최초 제안 구조와 평가

### 4.1 최초 제안 (2026-12-16 논의 원문)

웹DTP 구축의 출발점이 된 초기 제안 구조:

```
업체 (Company)
├── 부서 (Dept)
│   └── 사용자 (User)
├── 폰트 / 색상 / 단위 / 출력
└── 도서? 프로젝트? (명칭 미정 — 업체 직속 사업 단위)
    └── 편집권한이 있는 사용자와의 링크
```

이 제안에 대해 웹 기반 도서/잡지 출판 CMS 사례를 조사(§5)해 적합성을 검증하고, 그 결과를 반영해 §6 최종 모델로 확정했다.

### 4.2 평가 결과

**맞았던 것 (그대로 채택):**

| 제안 항목 | 판정 | 근거 |
| --- | --- | --- |
| 업체를 테넌트 루트로 | 채택 | 현재 CTS와 동일 패턴. 업계도 동일 — open.junixx의 멀티테넌트(출판사/임프린트가 한 설치에), censhare의 도메인 관리 |
| 업체 아래 폰트·색상·단위·출력 | 채택(+보완) | CTS `FontInfo`/`ColorInfo`/`UnitInfo`/`OutputInfo`와 동일. **보완:** 폰트·색상은 출판물 단위 오버라이드 추가(§6.4) — 임프린트/시리즈마다 서체·팔레트가 다르기 때문 |
| 부서 아래 사용자 | 채택(+보완) | CTS `DeptInfo`→`UserInfo`와 동일, K4의 departments와 일치. **보완:** 부서는 조직 소속일 뿐, 권한은 별도 모델(§6.3) |

**부족했던 것 (신설·교체):**

| 부족 항목 | 조치 | 근거 |
| --- | --- | --- |
| "도서? 프로젝트?"를 하나로 뭉뚱그림 | **출판물(`Title`)과 발행본(`Edition`) 2계층으로 분리** | 업계 전반이 출판물/발행본을 분리(WoodWing Brand→Issue, Xpublisher Magazine→Issue, open.junixx title→work→editions). 도서는 "1 출판물 → N 판/쇄"가 기본이므로 출판물에 바로 지면을 붙이면 개정판·중쇄를 만들 수 없다 |
| 발행본(판/쇄/호) 계층 및 복제 생명주기 부재 | **`Edition` 신설 + `PUBLISHED` 불변 + `fork` 복제** | 실제 지면·북·출력·마감·제본 사양이 붙는 계층이며, 발행 완료된 발행본의 무결성을 유지하면서 중쇄·개정판을 생산해야 한다 |
| "편집권한 있는 사용자와의 직접 링크" | **조인 테이블(`RoleAssignment`) + `ALLOW/DENY` + 상태 매트릭스로 교체** | 업계 어디도 사용자↔출판물 FK 직결을 쓰지 않는다(§5 각 사례, §6.3) |
| 자산 재사용 스코프 및 불변 버전 부재 | **하이브리드 DAM(`Asset` + `AssetVersion`) + 파생 배치(`AssetPlacement`) 신설** | 표지·시리즈 자산은 출판물 생애 전반에 재사용되며, 과거 판 재출력을 위해 버전 불변성이 필수다(§8) |

---

## 5. 업계 사례 조사 (결정의 근거)

웹 기반 도서/잡지 출판 CMS·편집 제작 플랫폼을 조사했다(2026-12 공개 문서 기준). **제품마다 명칭은 다르지만 구조는 수렴한다**는 것이 이 조사의 결론이고, 그 수렴점이 D3 모델의 근거다.

### 5.1 WoodWing Studio (구 Enterprise Server) — 가장 영향력 있는 표준 모델

* **구조:** `Brand`(출판물 정체성, 예: Times, National Geographic) ⊃ `Categories`(주제 분류) · `Workflow Statuses`(초고→검토→발행) · `Authorizations` · `Issues`(실제 발행물) · `Editions`(같은 Issue의 지역·매체 변형).
* **권한:** 사용자그룹을 Brand에 추가하고, `Authorization Rule` = `(Category × Workflow Status × Access Profile)` 조합으로 파일에 대한 행위를 제어한다. 사용자 한 명이 여러 그룹 소속 가능.
* **핵심 원칙 두 가지:** ① **콘텐츠와 발행의 분리** — 원고를 Brand에만 소속시켜 만들어 두고, 나중에 Issue에 배정한다. ② **주기성 Brand(잡지·신문)와 프로젝트형 Brand(도서·광고)의 구분** — 권한 부여 위치도 주기성은 Brand에서, 프로젝트형은 Issue에서 주로 관리한다.
* **Dossier:** 스토리 단위 폴더 — 관련 원고·이미지·레이아웃·참고자료를 한 곳에 모은다.
* **시사점:** Title/발행본 2계층, 권한=주체×범위×역할×상태 조인, 조직과 권한의 분리 — 본 설계 D3의 직접적 근거.

### 5.2 vjoon K4

* **구조:** 웹 관리 화면에서 `publications`(출판물)과 `issues`(호), `sections`, 언어 변형, 메타데이터를 관리. \*\*`departments/divisions`(부서)\*\*가 조직 단위로 존재. 서버 관리(하위 시스템·DAM·DB 연결)와 출판 관리(사용자·그룹·권한·워크플로)의 2단계 관리 계층.
* **시사점:** 부서를 조직 단위로 두는 것의 정당성, 출판물→발행본 구조의 재확인.

### 5.3 Fabasoft Xpublisher — 도서와 잡지 계층이 공존하는 사례

* **잡지 계열(Media Edition):** `Workroom`(조직·권한 단위) → `Magazine`(출판물) → `Issue`(호).
* **도서 계열(Publishing):** `Project` → `Product`(계층 컴포넌트 + 레이아웃 템플릿 + 배정 자산) → `Deployment Format`(PDF/EPUB/HTML 등 산출물 정의).
* **DAM:** 자산 선반(Asset Shelf)이 접근 권한을 정의하고, 외부 협업용 External Area를 둔다.
* **시사점:** 하나의 제품 안에서 잡지와 도서를 모두 다루는 구조(D2)와 자산 공유 선반(§8)의 원형.

### 5.4 Quark Publishing System (QPS)

* **구조:** 출판물(`publication`)을 섹션으로 나누고, **섹션별 접근 사용자 목록 + 사용자 클래스**를 조합한다. 워크플로 상태에 따라 보안이 동적으로 변한다(예: 검토 단계가 되면 편집자는 잠김).
* **시사점:** 워크플로 상태별 권한 매트릭스(§6.3)의 직접적 근거.

### 5.5 censhare

* **구조:** 도메인 관리(Domain Management)로 멀티테넌트를 격리하고, Multi-Brand 애드온으로 사업 단위·브랜드·서브브랜드를 추가한다.
* **시사점:** 테넌트 루트(업체) 아래 임프린트·시리즈별 자원 오버라이드(§6.4)의 정당성.

### 5.6 open.junixx — 도서 중심·최신 권한 모델

* **구조:** 하나의 설치에 여러 출판사·임프린트가 별도 데이터와 자체 설정으로 입주하는 멀티테넌트. ONIX 3.0 기반 출판물(`title`/`work`)에서 **기여자·서지 메타데이터를 한 번만 유지하고 그 아래 모든 `edition`이 공유**한다.
* **권한:** 모듈별 권한을 **그룹으로 부여**하고, 개별 사용자에게 예외를 주며, \*\*하드 블록(`DENY`, 그룹이 허용해도 차단)\*\*을 둔다. 모든 변경을 before/after와 함께 감사 기록한다.
* **시사점:** 그룹 부여 + 개인 예외 + `DENY > ALLOW` 하드 차단(§6.3), `Title`을 ONIX 중심의 장명 엔티티로 보는 관점.

### 5.7 Sanity (참고 — 웹 편집 계열)

구조화 JSON으로 원고·저자·호(`issue`)를 모델링하고 Content Release로 한 호의 변경을 묶어 동시 발행한다. 호 단위 발행 묶음의 참고 사례.

### 5.8 조사로 도출한 공통 원칙 (D3의 근거)

1. **출판물(`Title`)과 발행본(`Edition`)을 반드시 분리한다.**
2. **콘텐츠(원고·자산)와 발행(배치·출력)을 분리한다.**
3. **권한은 주체(사용자/부서) × 범위(출판물/발행본) × 역할 × 허용/차단 × 워크플로 상태의 조합이다.** 사용자↔출판물 FK 직결은 어떤 사례에도 없다.
4. **조직 단위(부서)와 권한은 별개다.** 소속이 권한을 자동으로 결정하지 않는다.
5. **테넌트 루트(업체) 아래에 기본 자원 설정이 붙고, 브랜드/출판물 단위로 오버라이드한다.**

---

## 6. 최종 도메인 모델 (확정)

### 6.1 전체 구조

```
Company (업체 / 멀티테넌트 루트)
├── CompanyLimit (한도: 최대 출판물·사용자·스토리지·동시 출력·MCP 한도)
├── Dept (부서) ──< User (사용자, companyRole: ADMIN|OPERATOR|MEMBER)   [조직 소속 — 콘텐츠 권한 아님]
├── Font · Color · Unit · OutputPreset                               [업체 기본값 — 공용 자원]
├── Title (출판물: 도서·잡지 정체성, publicationType: BOOK | MAGAZINE)
│   ├── ISBN/ISSN · 시리즈 · 임프린트 · 저자 · ONIX 메타데이터
│   ├── TitleFontPolicy / TitleColorOverride (선택)                  [서체·팔레트 오버라이드, §6.4]
│   ├──< Article (원고: 출판물 소속 작성 → 발행본 문서에 배치)      [§8.4]
│   └──< Edition (발행본: 도서 판/쇄 | 잡지 호, parentEditionUid) [§6.2]
│         ├── status: DRAFT | IN_REVIEW | APPROVED | PUBLISHED | ARCHIVED
│         ├── 마감 · 부수 · 인쇄/제본 사양(판형·제본방식·종이두께)
│         ├──< Document (독립 조판 문서: storageUid, version, lock+TTL)
│         ├──< Book (북 매니페스트) ──< BookDocument (sortOrder) ──> Document  [§7]
│         ├──< OutputJob (데몬 비동기 PDF 출력 큐·진행률·결과)       [§6.2]
│         └──< AssetPlacement / ArticlePlacement (파생 배치 인덱스)  [§8]
└── RoleAssignment (콘텐츠 권한 조인, §6.3)
      = (User | Dept) × (Title | Edition) × DtpRole × Effect(ALLOW | DENY)

Asset (하이브리드 DAM: companyUid 필수 + titleUid? 선택)             [§8]
└──< AssetVersion (불변 버전: 인쇄용 원본 + 웹 프록시 분리)
```

### 6.2 엔티티별 상세 — 이유(Why), 구현 명세(What/How), 기대 동작(Expected Outcome)

#### 1) Company / CompanyLimit / Dept / User

* **왜 필요한가:** 하나의 설치 인스턴스에서 여러 출판사(테넌트)가 데이터를 완전히 격리해 운영되어야 하며, 과금·운영 정책(출판물 수, 사용자 수, 스토리지 용량, 동시 PDF 출력 수)을 업체별로 통제해야 한다. 또한 "편집부 소속"이라는 조직 정보와 "이 책의 편집 권한"이라는 보안 정보는 분리되어야 한다.
* **구현 명세:**
  * 모든 도메인 테이블은 `companyUid`를 직접 보유하거나 상위 `Company`에 FK로 종속된다.
  * `CompanyLimit`은 CTS `CompanyRole`의 한도 체계 패턴을 계승한다.
  * `User`는 테넌트 관리 권한으로 `companyRole: 'ADMIN' | 'OPERATOR' | 'MEMBER'`를 가진다.
  * CTS 공통 조직 규칙을 따른다: 업체명·부서명·사용자명·loginId는 최대 128자이고, loginId는 전역 유니크이며, 부서명은 중복될 수 있다. 사용자 한도 `0`은 무제한이다. DTP 전용 출판물·스토리지·동시 출력 쿼터와 `companyRole` 역할 모델은 별도 도메인 규칙으로 유지한다.
* **기대 동작(불변식):** 모든 API 서비스는 `requireCompanyScope`로 요청자의 `companyUid`를 강제 필터링하며, 타 업체 리소스 접근 시 존재 여부조차 노출하지 않고 `403`/`404`로 차단한다.

#### 2) Title (출판물) & Edition (발행본 — 구 O1 확정)

* **왜 단일 `Edition` 모델인가 (O1 확정 근거):** 도서의 판/쇄와 잡지의 호는 별도 테이블로 쪼개면 `Book`, `Document`, `RoleAssignment`, `OutputJob`, `AssetPlacement` 5개 테이블이 모두 도서용/잡지용으로 이중화되거나 다형성 FK를 써야 해 참조 무결성이 무너진다. WoodWing의 `Issue` 통합 패턴을 채택해 **발행본은 `Edition` 하나로 통합**하고, `Title.publicationType: 'BOOK' | 'MAGAZINE'`으로 성격을 구분한다.
* **구현 명세:**
  * `Title`: `uid`, `companyUid`, `publicationType ('BOOK' | 'MAGAZINE')`, `name`, `subtitle?`, `imprint?`, `series?`, `authorsJson?`, `issn?` (잡지용), `onixMetadata?` (JSON).
  * `Edition`:
    * 공통: `uid`, `companyUid`, `titleUid`, `name`, `status ('DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED')`, `dueDate?`, `printRun?`(부수), `outputPresetUid?`.
    * 도서 선택 필드: `editionNo Int?`(제1판=1, 제2판=2), `printingNo Int?`(초쇄=1, 2쇄=2), `isbn13 String?`(판별 ISBN-13).
    * 잡지 선택 필드: `volumeNo Int?`(권), `issueNo Int?`(호), `coverDate DateTime?`(표지 발행일/월).
    * 계보 필드: `parentEditionUid String?`, `forkReason ('NEW' | 'REPRINT' | 'REVISION')`.
  * **카디널리티:** `Edition 1:N Document`, `Edition 1:N Book`. (한 발행본 안에 본문 북 + 별책부록 북이 공존할 수 있으며, 북에 아직 편입되지 않은 독립 문서 예: 표지·띠지·판권지도 `Edition` 아래 존재할 수 있다.)
* **기대 동작:** `BOOK` 유형의 `Title` 아래 `Edition`을 생성할 때는 `editionNo`/`printingNo`를 검증하고, `MAGAZINE` 유형일 때는 `issueNo`/`coverDate`를 검증한다(Zod discriminated/superRefine 검증).

#### 3) 인쇄·제본 사양 메타데이터 (D8)

* **왜 필요한가:** 단행본·잡지 인쇄에서 가장 잦은 제작 사고는 **책등(Spine) 폭 오차**와 **중철 페이지 수(4의 배수) 불일치**다. 본문 페이지가 늘어날 때마다 디자이너가 표지 책등 폭을 수동 계산하면 오차가 발생한다.
* **구현 명세:**
  * `Edition`에 다음 컬럼을 추가한다:
    * `trimWidthMm Decimal?`, `trimHeightMm Decimal?` (재단 판형, 예: 신국판 152×225mm, 국판 148×210mm)
    * `bindingType: 'PERFECT' | 'SADDLE_STITCH' | 'HARDCOVER'` (무선 / 중철 / 양장)
    * `paperThicknessMm Decimal?` (내지 1장=2쪽 두께 mm, 예: 미색 모조 80g ≈ 0.095mm)
    * `boardThicknessMm Decimal?` (양장 표지 보드 두께 오프셋, 선택)
  * 책등 폭 계산 순수 함수: `spineWidthMm = (totalPdfPages / 2) * paperThicknessMm + (bindingType === 'HARDCOVER' ? (boardThicknessMm ?? 0) * 2 : 0)` (여기서 `totalPdfPages`는 `resolveBookNumbering`이 산출한 자동 빈 페이지 포함 총 물리 페이지 수).
* **기대 동작:**
  * 북의 총 페이지 수가 확정될 때마다 표지 편집 화면과 북 패널에 권장 책등 폭(mm)이 자동 표시된다.
  * `bindingType === 'SADDLE_STITCH'`(중철)인데 `totalPdfPages % 4 !== 0`이면 프리플라이트 경고를 발생시켜 인쇄 사고를 사전 차단한다.

#### 4) 판/쇄/호 생명주기 및 개정판·중쇄 복제(`fork`) 모델

* **왜 필요한가:** 이미 인쇄소에 넘겨 발행이 완료된 "초판 1쇄"의 문서나 북을 편집자가 실수로 수정하면, 추후 인쇄 기록 대조나 재출력 시 원본과 달라지는 심각한 사고가 난다. 반면 "초판 2쇄(오탈자 수정)"나 "제2판(개정판)"을 만들 때 수십 개 장과 북 설정을 처음부터 다시 세팅할 수는 없다.
* **구현 명세:**
  * **불변 규칙:** `Edition.status === 'PUBLISHED'` 또는 `'ARCHIVED'`가 되면, 해당 `Edition`과 그 하위 `Book`·`BookDocument`·`Document`에 대한 모든 쓰기 API(`POST/PATCH/PUT/DELETE`)는 **관리자(`CompanyAdmin`) 포함 전원**에게 `409 EDITION_IMMUTABLE`로 거부된다.
  * **복제 API (`POST /editions/:uid/fork`):**
    * 입력: `{ forkReason: 'REPRINT' | 'REVISION', name, editionNo?, printingNo?, isbn13?, volumeNo?, issueNo?, coverDate? }`.
    * 동작(단일 DB 트랜잭션 + 스토리지 복사):
      1. 새 `Edition`을 `status = 'DRAFT'`, `parentEditionUid = source.uid`로 생성.
      2. 원본의 모든 `Document`의 스토리지 JSON(`'dtp-doc'`)을 새 `storageUid`로 복사해 새 `Document` 행 생성(버전은 `1`, 잠금은 `false`로 초기화).
      3. 원본의 모든 `Book`과 `BookDocument`를 새 `Document.uid` 매핑 테이블로 치환해 복제(`styleSourceDocUid`도 새 UID로 매핑).
      4. `AssetPlacement`는 새 `Document.uid` 기준으로 복제하되, **불변 `AssetVersion`의 이미지 바이너리는 절대 복사하지 않고 동일 `assetVersionUid`를 공유 참조**한다.
* **기대 동작:** `fork` 직후 새 발행본은 원본과 동일한 레이아웃·북 구성을 가진 채 독립 편집이 가능하며, 원본 `PUBLISHED` 발행본은 바이트 단위로 100% 보존된다.

#### 5) OutputJob — 서버 데몬 비동기 PDF 출력 모델 (D7)

* **왜 HTTP 요청과 분리된 데몬 구조인가:** 300\~600페이지 단행본에 고해상도 CMYK 이미지와 수십 개 폰트를 임베딩해 단일 PDF로 스트리밍 렌더링하는 작업은 수십 초\~수 분이 걸린다. 이를 `apps/dtp/api`의 HTTP 요청 핸들러 안에서 동기 실행하면 ① 리버스 프록시/브라우저 타임아웃 ② API 서버 메모리 고갈로 다른 사용자의 편집 요청까지 동반 장애가 발생한다.
* **구현 명세 (`packages/dtp/db/prisma/schema.prisma`):**

```prisma
enum OutputJobStatus {
  QUEUED
  RUNNING
  COMPLETED
  FAILED
  CANCELLED
}

enum OutputJobTargetType {
  BOOK
  DOCUMENT
}

model OutputJob {
  uid             String              @id @default(uuid())
  companyUid      String              @map("company_uid")
  editionUid      String              @map("edition_uid")
  targetType      OutputJobTargetType @map("target_type")
  bookUid         String?             @map("book_uid")
  documentUid     String?             @map("document_uid")
  outputPresetUid String?             @map("output_preset_uid")
  options         Json?               // printMarks, outputMode('pages'|'spreads'), includeBookmarks 등
  status          OutputJobStatus     @default(QUEUED)
  progress        Int                 @default(0) // 0..100
  workerId        String?             @map("worker_id") @db.VarChar(100)
  heartbeatAt     DateTime?           @map("heartbeat_at")
  pdfStorageUid   String?             @map("pdf_storage_uid")
  totalPdfPages   Int?                @map("total_pdf_pages")
  bytes           BigInt?
  errorCode       String?             @map("error_code") @db.VarChar(64)
  errorMessage    String?             @map("error_message") @db.Text
  createdUserUid  String?             @map("created_user_uid")
  startedAt       DateTime?           @map("started_at")
  finishedAt      DateTime?           @map("finished_at")
  createdAt       DateTime            @default(now()) @map("created_at")
  updatedAt       DateTime            @updatedAt @map("updated_at")

  @@index([status, createdAt])
  @@index([companyUid, editionUid, createdAt])
  @@map("dtp_output_job")
}
```

* **데몬 실행 흐름 (`apps/dtp/pdf-gen`):**
  1. `apps/dtp/api`가 `POST /books/:uid/export-pdf`를 수신하면 `OUTPUT` 권한과 발행본 상태를 검증한 뒤 `OutputJob(status='QUEUED')` 1행만 생성하고 즉시 `202 Accepted` (`{ jobUid, status: 'QUEUED' }`)를 반환한다.
  2. 상주 데몬 `apps/dtp/pdf-gen`은 폴링 루프에서 `SELECT ... FROM dtp_output_job WHERE status = 'QUEUED' ORDER BY created_at ASC FOR UPDATE SKIP LOCKED LIMIT 1`로 작업을 원자 클레임한다(다중 데몬 인스턴스 수평 확장 시에도 중복 실행 0건).
  3. 클레임 즉시 `status = 'RUNNING'`, `workerId`, `startedAt`, `heartbeatAt = now()`를 기록한다.
  4. 데몬은 `DbBookDataSourceAdapter`와 `DtpPdfResourceProvider`를 조립해 `@publix/pdf-renderer`의 `generateBookPdf`를 실행하며, 문서 1건이 끝날 때마다 `progress`(0→100)와 `heartbeatAt`을 DB에 갱신한다.
  5. 완료 시 결과 PDF를 `@publix/dtp-storage` (`'dtp-book-pdf'`)에 저장하고 `status = 'COMPLETED'`, `pdfStorageUid`, `totalPdfPages`, `bytes`, `finishedAt`을 DB에 기록한다. 실패 시 `status = 'FAILED'`, `errorCode`, `errorMessage`, `finishedAt`을 기록한다.
  6. **크래시 복구(Reaper):** `status = 'RUNNING'`이면서 `heartbeatAt < now() - 5m`인 좀비 작업은 데몬의 주기적 회수기가 `FAILED` (`errorCode = 'WORKER_TIMEOUT'`) 처리하여 영구 멈춤을 방지한다.
* **기대 동작:** API 응답은 항상 100ms 이내에 `202`로 반환되며, 사용자는 `GET /output-jobs/:jobUid` 폴링(또는 WS 알림)으로 진행률과 최종 PDF 다운로드 링크를 안정적으로 받는다.

### 6.3 권한 모델 정밀화 — 왜 조인 테이블이며 어떻게 평가하는가 (구 O2 확정)

#### 왜 사용자↔출판물 직접 링크나 CTS `UserRole`을 쓰면 안 되는가

1. **권한은 "편집" 하나가 아니다:** 보기·편집·검토·승인·출력 등 단계별 역할이 분리되어야 초고 작성자가 승인된 지면을 임의로 고치거나, 외부 검수자가 인쇄 PDF를 무단 출력하는 사고를 막는다.
2. **부서 단위 일괄 부여·회수가 필수다:** "편집부 전원에게 이 출판물의 편집 권한 부여, 단 인턴 A는 제외" 같은 실무 운영은 주체가 사용자와 부서 양쪽을 지원하고 `DENY` 예외가 있어야만 가능하다.
3. **한 사용자가 수백 개 출판물에서 서로 다른 역할을 갖는다:** CTS `UserRole`은 `userUid @unique`(사용자당 1행) + 단일 `mediaUid` 부울 플래그 구조이므로 매체가 소수인 신문에만 적합하다. 도서/잡지 DTP는 다대다 조인이 본질이다.
4. **부서 소속 ≠ 권한:** "마케팅부 소속" 사용자가 특정 도서의 `REVIEWER`가 될 수 있어야 한다. 조직 소속(`Dept`)과 권한(`RoleAssignment`)을 철저히 분리한다.

#### 2계층 역할 체계 (O2 확정)

* **테넌트 역할 (`User.companyRole`):** `ADMIN | OPERATOR | MEMBER`
  * `ADMIN` / `OPERATOR`: 업체 설정(폰트·색상·단위·출력 프리셋·부서·사용자·한도), `RoleAssignment` 관리, 문서 잠금 강제 해제, 전체 출판물/발행본 관리.
  * `MEMBER`: 명시적 `RoleAssignment`가 부여된 범위에서만 콘텐츠 접근.
* **콘텐츠 역할 (`DtpRole` — 5종 확정):**
  * `VIEWER`: 읽기, 미리보기, 교정본 조회.
  * `EDITOR`: 문서·북 편집, 스타일 동기화, 에셋 배치, 원고 작성, 검토 요청(`DRAFT → IN_REVIEW`).
  * `REVIEWER`: 교정·교열 코멘트, 반려(`IN_REVIEW → DRAFT`). (별도 교열 역할로 쪼개지 않고 5종으로 유지)
  * `APPROVER`: 승인(`IN_REVIEW → APPROVED`), 발행 확정(`APPROVED → PUBLISHED`), `fork`, 잠금 강제 해제.
  * `OUTPUT`: 인쇄용 PDF `OutputJob` 생성 및 최종 출력물 다운로드.

#### 물리 스키마 및 PostgreSQL XOR 무결성

다형성 `(subjectType, subjectUid)` 문자열 컬럼은 DB 외래키(`ON DELETE CASCADE`)를 걸 수 없어 사용자/부서/출판물 삭제 시 고아 행이 쌓인다. 따라서 **명시적 nullable FK + PostgreSQL `CHECK` 제약**으로 설계한다:

```prisma
enum DtpRole {
  VIEWER
  EDITOR
  REVIEWER
  APPROVER
  OUTPUT
}

enum PermissionEffect {
  ALLOW
  DENY
}

model RoleAssignment {
  uid        String           @id @default(uuid())
  companyUid String           @map("company_uid")
  userUid    String?          @map("user_uid")
  deptUid    String?          @map("dept_uid")
  titleUid   String?          @map("title_uid")
  editionUid String?          @map("edition_uid")
  role       DtpRole
  effect     PermissionEffect @default(ALLOW)
  createdAt  DateTime         @default(now()) @map("created_at")

  // Prisma migration SQL에 반드시 아래 2개의 CHECK 제약을 추가한다:
  // ALTER TABLE dtp_role_assignment ADD CONSTRAINT chk_subject_xor
  //   CHECK ((user_uid IS NOT NULL) <> (dept_uid IS NOT NULL));
  // ALTER TABLE dtp_role_assignment ADD CONSTRAINT chk_scope_xor
  //   CHECK ((title_uid IS NOT NULL) <> (edition_uid IS NOT NULL));

  @@index([companyUid, userUid])
  @@index([companyUid, deptUid])
  @@index([companyUid, titleUid])
  @@index([companyUid, editionUid])
  @@map("dtp_role_assignment")
}
```

#### 결정론적 5단계 권한 평가 알고리즘 (`resolveEffectiveRoles(user, edition)`)

그린필드 에이전트는 권한 판정 로직을 단일 순수 함수로 구현하고, 아래 5단계를 예외 없이 순서대로 적용해야 한다:

1. **테넌트 관리자 단축:** `user.companyRole`이 `ADMIN` 또는 `OPERATOR`이면 5개 `DtpRole` 전부를 반환한다(단, `Edition.status === 'PUBLISHED'` 불변 규칙은 관리자도 우회 불가).
2. **후보 행 수집:** 대상 `edition.uid`와 상위 `edition.titleUid`에 매칭되고, 주체가 `user.uid` 또는 `user.deptUid`인 모든 `RoleAssignment` 행을 조회한다.
3. **구체 스코프 우선 (`Edition > Title`) 및 구체 주체 우선 (`User > Dept`):**
   * 각 `DtpRole`별로 우선순위 레벨을 `(Edition+User) > (Edition+Dept) > (Title+User) > (Title+Dept)` 순으로 평가한다.
   * 상위 구체 레벨에 규칙이 하나라도 존재하면 하위 일반 레벨의 동일 역할 규칙을 덮어쓴다.
   * 예: "편집부(`Dept`)에 출판물 전체(`Title`) `EDITOR ALLOW`"가 있더라도 "사용자 A(`User`)에 출판물 전체(`Title`) `EDITOR DENY`"가 있으면 사용자 A는 `EDITOR`가 차단된다. 반대로 "사용자 A에게 특정 발행본(`Edition`)만 `EDITOR ALLOW`"를 주면 해당 발행본에서는 편집이 허용된다.
4. **동일 레벨 충돌 시 `DENY > ALLOW`:** 같은 우선순위 레벨에 `ALLOW`와 `DENY`가 동시에 존재하면 보수적으로 `DENY`가 이긴다.
5. **최종 역할 집합:** 최종 결과가 `ALLOW`인 `DtpRole`들의 합집합을 반환한다.

#### 워크플로 상태별 행위 매트릭스 (API 가드 필수 적용)

권한이 있어도 `Edition.status`가 허용하지 않는 행위는 차단해야 한다:

| Edition 상태 | `VIEWER` | `EDITOR` | `REVIEWER` | `APPROVER` | `OUTPUT` |
| --- | --- | --- | --- | --- | --- |
| `DRAFT` | 조회 | 편집·동기화·검토요청(`→IN_REVIEW`) | 조회·코멘트 | 조회·잠금강제해제 | 교정 PDF 출력 |
| `IN_REVIEW` | 조회 | 조회(편집 잠금) | 조회·코멘트·반려(`→DRAFT`) | 승인(`→APPROVED`)·반려(`→DRAFT`) | 교정 PDF 출력 |
| `APPROVED` | 조회 | 조회(편집 잠금) | 조회 | 발행확정(`→PUBLISHED`)·반려(`→DRAFT`) | 최종 인쇄 PDF 출력 |
| `PUBLISHED` | 조회 | 조회(불변) | 조회(불변) | 조회·아카이브(`→ARCHIVED`)·`fork` | 재출력(기존 스냅샷) |
| `ARCHIVED` | 조회 | 조회 | 조회 | 조회·복원(`→PUBLISHED`) | 조회 |

* **기대 동작:** `IN_REVIEW` 상태의 문서를 `EDITOR`가 저장하려 하면 `409 EDITION_NOT_EDITABLE`로 거부되고, `PUBLISHED` 상태의 문서를 `ADMIN`이 수정하려 해도 `409 EDITION_IMMUTABLE`로 거부된다.

### 6.4 Title 단위 Font·Color 오버라이드 의미론과 화면↔PDF 동일성

* **왜 필요한가:** 폰트·색상은 업체 기본값(`Company` 소속)으로 시작한다(CTS와 동일). 그러나 출판사는 하나여도 **임프린트·시리즈마다 지정 서체와 브랜드 CMYK 별색 팔레트가 다르다**(§3.4 임프린트). "문고본 시리즈는 명조 2종만 허용", "어린이 임프린트는 브랜드 레드를 C0 M92 Y85 K0으로 고정" 같은 규칙을 강제하려면 `Title` 단위 오버라이드가 필요하다.
  * 반면 \*\*Unit(단위)·OutputPreset(출력 프리셋)\*\*은 인프라 성격이므로 업체 기본값이면 충분하다(CTS 동일).
* **구현 명세:**
  * **`TitleFontPolicy`:** `policyMode: 'INHERIT_ALL' | 'ALLOWLIST' | 'EXTEND'`
    * `INHERIT_ALL` (기본): 업체 폰트 전체 상속.
    * `ALLOWLIST`: 지정된 `TitleFontItem[]` 목록의 폰트만 편집기 선택·프리플라이트 통과 허용(목록 외 폰트 사용 시 프리플라이트 경고/에러).
    * `EXTEND`: 업체 폰트 전체 + 출판물 전용 라이선스 폰트 추가.
  * **`TitleColorOverride`:** 업체 스와치를 `swatchKey` 기준으로 매칭해 3가지 연산을 지원한다:
    * `OVERRIDE`: 동일 키의 CMYK 값을 출판물 전용 값으로 교체.
    * `EXTEND`: 출판물 전용 브랜드 색상/별색 추가.
    * `HIDE`: 편집기 팔레트에서 해당 업체 기본 색상 숨김.
* **화면↔PDF 100% 동일성 보장 (단일 해석 함수 불변식):**
  * **핵심 위험:** 편집기(화면)는 Title 오버라이드를 적용해 렌더링했는데 PDF 데몬이 업체 기본값만 읽으면 화면과 인쇄물의 색상·줄바꿈(폰트 메트릭)이 어긋난다.
  * **해결책:** `@publix/dtp-db`에 단일 해석 함수 \*\*`resolveEffectiveResources(companyUid, titleUid)`\*\*를 구현한다. 편집기의 `EditorResourceRegistry`와 `apps/dtp/pdf-gen` 데몬의 `DtpPdfResourceProvider`는 **반드시 이 단일 함수만 호출**한다.
  * **충돌 해결 우선순위 (높은 순):**
    1. **문서 내 로컬 스냅샷/정의** (`DocumentData`에 명시적으로 저장된 스와치·스타일 — 과거 `PUBLISHED` 발행본이 추후 업체 기본값 변경으로 변질되는 것을 원천 차단)
    2. **`Title` 오버라이드** (`TitleFontPolicy` / `TitleColorOverride`)
    3. **`Company` 기본값** (`Font` / `Color`)

---

## 7. 북(Book) 관리 결정 — DB 저장 + 저장소 중립 어댑터

### 7.1 결론 (D4)

웹DTP 서비스 운영에서 북 매니페스트는 **파일이 아니라 DB(`Book` + `BookDocument`)에 저장**한다. 동시에 조판 엔진(`layout-element`), 편집기(`layout-editor`), PDF 코어(`packages/pdf-renderer`)는 **저장소 중립 어댑터**로 추상화해 북 정의가 DB에 있든 로컬 `.pubxbook` 파일에 있든 동일하게 받아들일 수 있는 구조를 유지한다.

### 7.2 왜 북 확장 설계안과 충돌하지 않는가 (저장소 중립 2계층 어댑터)

[2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md)은 애초에 \*\*저장소 중립(storage-neutral)\*\*으로 설계되었다:

* 엔진의 `BookDocumentEntry.sourceRef`는 불투명 문자열이며, `BookData`·`book-numbering`·`book-sync`·TOC/상호참조/색인은 파일인지 DB인지 알지 못한다.
* 저장소 의존성은 오직 **호스트 어댑터 2곳**에만 격리된다:

| 소비 계층 | 저장소 중립 인터페이스 | DB 구현체 (웹DTP 운영) | 로컬 파일 구현체 (오프라인/CLI/테스트) |
| --- | --- | --- | --- |
| `packages/layout-editor` | `BookHostAdapter` (`saveBook`, `loadDocument`, `saveDocument`, `openDocument`, `exportBookPdf`, `heartbeatDocumentLock`) | `ApiBookAdapter` (`apps/dtp/layout` → `apps/dtp/api`) | `LocalFileBookAdapter` (`.pubxbook` + File System Access API / ZIP) |
| `packages/pdf-renderer` | `BookDataSourceAdapter` (`loadBook`, `loadDocument`) + `PdfResourceProvider` | `DbBookDataSourceAdapter` (`apps/dtp/pdf-gen` 데몬 → `@publix/dtp-db` + `@publix/dtp-storage`) | `LocalFileBookDataSourceAdapter` (CLI `--book ./my-book.pubxbook`) |

* **기대 동작:** 동일한 3문서 북을 DB 어댑터로 렌더링하든 로컬 `.pubxbook` 어댑터로 렌더링하든, 조판 결과와 최종 PDF의 페이지 수·링크·아웃라인이 100% 일치해야 한다.

### 7.3 웹DTP 운영에서 DB를 채택한 근거 4가지

1. **참조 무결성·조인:** 북은 문서 UID의 순서 있는 참조 목록이다. 문서가 DB에서 관리되므로 매니페스트도 DB에 있어야 `Edition → Book → BookDocument → Document` FK 정합성이 성립한다.
2. **멀티테넌트·권한·감사·복제 통합:** `RoleAssignment`, `PUBLISHED` 불변 잠금, `fork` 딥카피, `Log` 감사 로그는 모두 DB 트랜잭션 안에서 원자적으로 보장된다.
3. **동시 편집 안전성:** 여러 편집자가 장별 문서를 동시에 편집하고 매니페스트를 갱신할 때 낙관적 잠금(`version`)과 문서 잠금(`lockExpiresAt`)이 일관 적용된다.
4. **목록·검색 UI:** "내가 권한 있는 북 목록", "이 발행본의 북과 출력 이력" 같은 화면은 DB 조인·페이징으로만 자연스럽다.

### 7.4 파일 포맷(`.pubxbook` / `.indb`)과의 관계

로컬 파일 매니페스트가 유리한 경우는 오프라인 단일 사용자 편집, Git 백업, CLI 배치 테스트, 또는 향후 InDesign `.indb` 상호운용이다. 내부 운영 저장소를 파일로 되돌리지 않고, **어댑터(`LocalFileBookAdapter`)와 Import/Export 변환 경계**로 이를 완벽히 지원한다.

### 7.5 DB 모델, 재정렬 충돌 방지 및 문서 잠금 만료 정책 (D8)

`BookData.documents`를 통짜 JSON 컬럼으로 박지 말고 정규 관계(`Book` 1:N `BookDocument` N:1 `Document`)로 둔다:

```prisma
model Document {
  uid            String    @id @default(uuid())
  companyUid     String    @map("company_uid")
  editionUid     String    @map("edition_uid")
  title          String    @db.VarChar(200)
  storageUid     String    @map("storage_uid") // @publix/dtp-storage ('dtp-doc') 키
  version        Int       @default(1)
  isLock         Boolean   @default(false) @map("is_lock")
  lockUserUid    String?   @map("lock_user_uid")
  lockExpiresAt  DateTime? @map("lock_expires_at")
  createdUserUid String?   @map("created_user_uid")
  updatedUserUid String?   @map("updated_user_uid")
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")

  @@index([companyUid, editionUid])
  @@index([isLock, lockExpiresAt])
  @@map("dtp_document")
}

model Book {
  uid               String   @id @default(uuid())
  companyUid        String   @map("company_uid")
  editionUid        String   @map("edition_uid")
  name              String   @db.VarChar(200)
  description       String?  @db.VarChar(4096)
  version           Int      @default(1)
  styleSourceDocUid String?  @map("style_source_doc_uid")
  numberingOptions  Json?    @map("numbering_options") // BookNumberingOptions
  syncOptions       Json?    @map("sync_options")      // BookSyncOptions
  createdUserUid    String?  @map("created_user_uid")
  updatedUserUid    String?  @map("updated_user_uid")
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")

  documents BookDocument[]

  @@index([companyUid, editionUid])
  @@map("dtp_book")
}

model BookDocument {
  uid               String   @id @default(uuid())
  bookUid           String   @map("book_uid")
  documentUid       String   @map("document_uid")
  sortOrder         Int      @default(0) @map("sort_order")
  numberingOverride Json?    @map("numbering_override") // BookDocumentNumberingOverride
  cachedPageRange   Json?    @map("cached_page_range")  // UI 즉시 표시용 캐시
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")

  book     Book     @relation(fields: [bookUid], references: [uid], onDelete: Cascade)
  document Document @relation(fields: [documentUid], references: [uid], onDelete: Cascade)

  @@unique([bookUid, sortOrder])
  @@unique([bookUid, documentUid])
  @@index([bookUid])
  @@map("dtp_book_document")
}
```

#### 구현 필수 안전장치 2가지 (그린필드 에이전트가 자주 실수하는 지점)

1. **북 문서 재정렬 시 DB 유니크 제약 충돌 방지:**
   * **왜 문제인가:** PostgreSQL의 `@@unique([bookUid, sortOrder])`는 `DEFERRED`가 기본이 아니므로, 0번과 1번 문서의 순서를 맞바꿀 때 첫 번째 `UPDATE sort_order = 1` 시점에 즉시 `23505 unique_violation` 에러가 발생한다.
   * **어떻게 구현하는가:** `PATCH /books/:uid/documents/reorder`는 반드시 단일 트랜잭션 내에서 **2단계 음수 오프셋 갱신**을 수행한다:
     * Phase 1: 대상 행들의 `sortOrder`를 `-(idx + 1)` (예: `-1, -2, -3`)로 일괄 갱신.
     * Phase 2: 최종 순서대로 `0, 1, ..., N - 1`로 갱신.
   * **기대 동작:** 어떤 순열로 재정렬하더라도 유니크 제약 위반 0건, 중간 상태 노출 0건.
2. **문서 잠금 만료(TTL) 정책:**
   * **왜 문제인가:** `isLock` + `lockUserUid`만 두면 편집자가 브라우저 탭을 강제 종료하거나 네트워크가 끊겼을 때 문서가 영구 잠금(좀비 락)되어 다른 편집자가 작업할 수 없다.
   * **어떻게 구현하는가:**
     * 잠금 획득(`POST /documents/:docUid/lock`) 시 `isLock = true`, `lockUserUid = user.uid`, `lockExpiresAt = now() + 15분` 설정.
     * 편집기가 열려 있는 동안 3\~5분 주기로 `POST /documents/:docUid/lock/heartbeat`를 호출해 `lockExpiresAt`을 연장한다.
     * 모든 잠금 검사는 \*\*`isLock === true && lockExpiresAt !== null && lockExpiresAt > now()`\*\*일 때만 유효 잠금으로 취급한다(만료된 잠금은 타 사용자가 즉시 탈취 가능).
     * `CompanyAdmin` 또는 해당 `Edition`의 `APPROVER`는 `DELETE /documents/:docUid/lock?force=true`로 강제 해제할 수 있으며 감사 로그에 사유를 기록한다.
   * **기대 동작:** 정상 편집 중에는 타인의 동시 덮어쓰기를 완벽히 차단하고, 비정상 종료 시 최대 15분 내 자동 복구되며, 긴급 시 승인자가 즉시 해제할 수 있다.

---

## 8. 에셋·원고·배치 정밀 설계 (구 O3 확정)

### 8.1 기본 방향 (D5) 및 하이브리드 DAM 스코프 (O3 확정)

아티클(원고)과 이미지(그림/표지)를 **별도 관리 엔티티**로 둔다(CTS `Article`/`Image` 패턴 계승, 업계 DAM 표준 일치).

**왜 CTS `Image` 모델을 그대로 쓰면 안 되는가:** CTS `Image`는 `editionUid`(판)+`pubDate`+`page`에 직결된 소속 모델이다. 당일 발행 후 소멸하는 신문에는 타당하나, 도서에서는 표지·시리즈 로고·삽화를 초판→2쇄→개정판 전반에 재사용해야 하므로 **자산(엔티티)과 배치(참조)의 분리**가 필수다.

**하이브리드 DAM 스코프(O3 확정):**

* `Asset`은 \*\*`companyUid String`(필수) + `titleUid String?`(선택)\*\*으로 설계한다.
  * `titleUid === null`: **업체 공용 DAM 자산** (출판사 로고, 공통 바코드/배지, 사내 공용 스톡 사진).
  * `titleUid !== null`: **출판물 전용 자산** (특정 도서의 표지·삽화·저자 사진 — 해당 출판물의 모든 판/쇄에서 재사용).
* **기대 동작:** 특정 도서 편집 화면의 자산 패널은 기본적으로 "현재 출판물 자산 + 업체 공용 자산"을 함께 노출하되, 다른 출판물의 전용 자산은 격리해 노출하지 않는다.

### 8.2 불변 버전(`AssetVersion`) 및 웹 프록시 vs 인쇄용 원본 분리

* **왜 필요한가:**
  1. **버전 불변성:** 디자이너가 2판 작업 중 삽화를 색보정해 새 버전을 올렸을 때, 기존 파일을 덮어쓰면 이미 발행된 초판(`PUBLISHED`)을 재출력할 때 이미지가 바뀌어 버린다.
  2. **프록시/원본 분리 (CTS 구현 패턴 계승):** 인쇄용 원본(300\~600dpi CMYK TIFF/PSD/PDF, 장당 수십 MB)을 브라우저 편집기에 그대로 내려주면 캔버스가 느려지고 브라우저 메모리가 고갈된다. 현재 CTS에서 이미 구현된 **"웹 편집용 경량 프록시 + 인쇄용 원본 분리"** 패턴을 DTP에도 그대로 적용한다.
* **구현 명세:**

```prisma
model Asset {
  uid               String   @id @default(uuid())
  companyUid        String   @map("company_uid")
  titleUid          String?  @map("title_uid")
  name              String   @db.VarChar(255)
  mimeType          String   @map("mime_type") @db.VarChar(100)
  currentVersionNo  Int      @default(1) @map("current_version_no")
  tags              String[] @default([])
  createdUserUid    String?  @map("created_user_uid")
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")

  versions AssetVersion[]

  @@index([companyUid, titleUid])
  @@map("dtp_asset")
}

model AssetVersion {
  uid              String   @id @default(uuid())
  assetUid         String   @map("asset_uid")
  versionNo        Int      @map("version_no")
  origStorageUid   String   @map("orig_storage_uid")  // 인쇄용 원본 ('dtp-asset-orig')
  proxyStorageUid  String   @map("proxy_storage_uid") // 웹 편집용 프록시 ('dtp-asset-proxy')
  widthPx          Int      @map("width_px")
  heightPx         Int      @map("height_px")
  dpiX             Int?     @map("dpi_x")
  dpiY             Int?     @map("dpi_y")
  colorSpace       String?  @map("color_space") @db.VarChar(32) // CMYK | RGB | GRAY
  iccProfileName   String?  @map("icc_profile_name") @db.VarChar(128)
  bytes            BigInt
  sha256           String   @db.Char(64)
  createdUserUid   String?  @map("created_user_uid")
  createdAt        DateTime @default(now()) @map("created_at")

  asset Asset @relation(fields: [assetUid], references: [uid], onDelete: Cascade)

  @@unique([assetUid, versionNo])
  @@map("dtp_asset_version")
}
```

* **기대 동작:**
  * 기존 `AssetVersion` 행과 스토리지 파일은 절대 덮어쓰지 않는다(수정 시 `versionNo + 1` 추가 및 `Asset.currentVersionNo` 갱신).
  * 브라우저 편집기(`apps/dtp/layout`)는 `proxyStorageUid`만 로드하고, `apps/dtp/pdf-gen` 데몬은 `origStorageUid`를 로드해 CMYK·ICC 프로파일·원본 해상도로 인쇄 PDF를 생성한다.

### 8.3 `AssetPlacement` 파생 인덱스 및 버전 드리프트 경고

* **왜 파생 인덱스인가 (단일 소스 원칙):** 이미지가 어느 페이지의 어느 프레임에 놓여 있는지의 단일 소스는 **`DocumentData` JSON 내부의 이미지 프레임**이다. 편집기가 별도 API로 `AssetPlacement`를 수동 생성·삭제하면 네트워크 오류나 실행 취소(Undo) 시 DB와 JSON이 어긋난다.
* **구현 명세:**
  * `PUT /documents/:docUid/content` 및 `POST /books/:uid/batch-update` 트랜잭션 안에서 서버가 `DocumentData` JSON을 스캔해 참조된 `(frameId, assetUid, placedVersionNo)` 목록을 추출하고 `AssetPlacement` 테이블을 자동 `upsert/delete` 동기화한다.
* **기대 동작:**
  * "이 자산이 어느 발행본의 어느 문서에 배치되어 있는가(역추적/삭제 방지)" 쿼리가 DB 인덱스로 즉시 응답한다.
  * `placedVersionNo < asset.currentVersionNo`인 배치는 편집기 Links 패널과 프리플라이트에서 **"수정된 링크(최신 버전 존재)"** 경고를 띄우고, 사용자가 원클릭으로 최신 버전으로 갱신할 수 있다.

### 8.4 `Article`(원고)의 위치 및 배치 모델 (v1 vs v2)

* **왜 출판물 소속인가:** 업계의 "content separated from publishing" 원칙(§5.8)에 따라 원고는 `Title` 소속으로 먼저 작성·검토되고, 이후 특정 `Edition`의 문서 텍스트 프레임에 배치된다.
* **v1 구현 명세 (단방향 배치 + 수동 갱신):**
  * 원고를 문서 텍스트 프레임에 배치(Place)하면 본문 텍스트를 `DocumentData`에 복사하고, `ArticlePlacement`(`editionUid`, `documentUid`, `storyId`, `articleUid`, `placedVersionNo`)에 출처와 버전을 기록한다.
  * **왜 v1에서 자동 양방향 동기화를 하지 않는가:** 조판 중 편집자가 적용한 행갈이·자간·부분 스타일 오버라이드가 원고 수정만으로 의도치 않게 파괴되는 것을 방지하기 위함이다.
  * 원고가 수정되면 `placedVersionNo < article.version`으로 변경 알림을 표시하고, 사용자가 원할 때 수동으로 텍스트를 다시 가져온다.
* **v2 (후속 확장):** InCopy/WoodWing 식 실시간 양방향 `Linked Story`는 v2에서 별도 설계로 확장한다.

---

## 9. CTS ↔ DTP 분리·공유 패키지 및 재활용 전략

### 9.1 원칙 (D1·D6·D7)

1. **`apps/cts/*`, `packages/cts/*`(신문 전용 — DB 포함)는 웹DTP에서 직접 import하지 않는다.**
2. 도메인 무관 코어(`pdf-renderer`, `layout-session`, `layout-element`, `layout-editor`, `dto`, `imaging`, `ui`, `core`)는 **공유 패키지**로 유지·추출해 CTS와 DTP가 동등하게 소비한다.
3. 도메인 패키지(`packages/dtp/*`)와 앱(`apps/dtp/*`)은 신규 구축하되, CTS의 검증된 **Flat Module 패턴과 보안/감사/프록시 패턴을 계승**한다.

### 9.2 재활용 및 분리 매트릭스

| 경로 | 패키지명 | 처리 | 역할 및 근거 |
| --- | --- | --- | --- |
| `packages/core` | `@publix/core` | **재사용** | 공유 tsconfig·로거·에러코드 |
| `packages/imaging` | `@publix/imaging` | **재사용** | 인쇄 이미지 처리·CMYK PDF 오퍼레이터 |
| `packages/ui` | `@publix/ui` | **재사용** | shadcn/ui·데이터테이블 단일 소스(저장소 규칙) |
| `packages/dto` | `@publix/dto` | **재사용 + 확장** | 제품 무관 중립 DTO(에이전트 `layout-op` + 북 Op 스키마 추가) |
| `packages/layout-element` | `layout-element` | **재사용 + 확장 — ✅ WU-01\~09 완료 (2026-12-19)** | 순수 조판 엔진(북 확장 WU-01\~09) |
| `packages/layout-editor` | `@publix/layout-editor` | **재사용 + 확장 — ✅ WU-12\~18 완료 (2026-12-19)** | 공유 편집기(`DTP_PROFILE` + 북 UI WU-12\~18) |
| **`packages/pdf-renderer`** | **`@publix/pdf-renderer`** | **✅ 추출 완료 (D7, 2026-12-17) · book-pdf/bookContext 구현 완료 (2026-12-19)** | `apps/pdf-gen`에서 도메인 무관 PDF 코어(`extractPostData`, `renderPdf`, `mergePdfs`, `xref-tokenizer`, `print-marks`, `overlay-image`, `image-to-pdf-snippet`, `inline-images`, `generate-document-pdf`) + `PdfResourceProvider`/`BookDataSourceAdapter` IoC 추출 완료. `book-pdf`·`bookContext` 확장도 WU-10b·WU-11에서 구현 완료 |
| **`packages/layout-session`** | **`@publix/layout-session`** | **✅ 추출 완료 (D6, 2026-12-17)** | `apps/cts/api`에서 실시간 WS(`/ws/layout`, `LayoutSessionHub`) 및 MCP(`/mcp/layout`, OAuth 2.1 + 툴 핸들러) 코어 추출 완료. CTS/DTP API가 각각 인증·권한·문서 로더 어댑터 주입(CTS 어댑터 구현·무회귀 완료, DTP 어댑터는 Phase C에서 구현 완료) |
| **`apps/cts/pdf-gen`** | `@publix/cts-pdf-gen` | **✅ 이동 완료 (D7, 2026-12-17)** | 기존 `apps/pdf-gen` 이동 완료. `@publix/pdf-renderer` + `@publix/cts-db` + `@publix/cts-storage` 조합(CTS 테스트 9/9 무회귀) |
| **`apps/dtp/pdf-gen`** | **`@publix/dtp-pdf-gen`** | **✅ Phase C 완료 (2026-12-19)** | **DTP 전용 서버 출력 데몬.** DB `OutputJob` 큐 폴링 → `@publix/pdf-renderer`(`DbBookDataSourceAdapter` + `resolveEffectiveResources`) 실행 → `@publix/dtp-storage` 저장 → DB 피드백 |
| `packages/dtp/db` | `@publix/dtp-db` | **✅ Phase B 완료 (2026-12-18)** | DTP Prisma 스키마(§6\~§8) + `resolveEffectiveResources` 단일 리소스 해석 함수 + 마이그레이션 2건 적용·`db-schema.md` |
| `packages/dtp/dto` | `@publix/dtp-dto` | **✅ Phase B 완료 (2026-12-18)** | DTP 전용 Zod 요청 스키마·응답 타입 + 권한 평가기·워크플로 매트릭스 |
| `packages/dtp/storage` | `@publix/dtp-storage` | **✅ Phase B 완료 (2026-12-18)** | DTP 스토리지 경로 빌더·파일타입 5종(`dtp-doc`, `dtp-book-pdf`, `dtp-asset-orig`, `dtp-asset-proxy`, `dtp-font`) + `LocalStorageProvider` |
| `apps/dtp/api` | `@publix/dtp-api` | **✅ Phase C 완료 (2026-12-19)** | Express + **Flat Module 아키텍처**, WS(`/ws/layout`)·MCP(`/mcp/layout`) 마운트(`@publix/layout-session` 주입) |
| `apps/dtp/layout` | `@publix/dtp-layout` | **✅ Phase D 완료 (2026-12-19)** | 편집기 호스트 — `layout-editor`(`DTP_PROFILE`) + `ApiBookAdapter` + `LocalFileBookAdapter` |
| `apps/dtp/system` | `@publix/dtp-system` | **✅ Phase E 완료 (2026-12-20)** | 테넌트/부서/사용자 기본 계정 부트스트랩 관리 콘솔(`/system` API 소비) |

### 9.3 모노레포 디렉터리 및 `pnpm-workspace.yaml`

`pnpm-workspace.yaml`에는 `apps/dtp/*`와 `packages/dtp/*` 글롭이 **✅ 추가 완료(2026-12-18, WU-B00)**되어 CTS·DTP 워크스페이스가 함께 인식된다:

```yaml
packages:
  - 'apps/*'
  - 'apps/cts/*'
  - 'apps/dtp/*'
  - 'packages/*'
  - 'packages/cts/*'
  - 'packages/dtp/*'
```

디렉터리 배치:

```
apps/
├── cts/
│   ├── api/
│   ├── layout/
│   ├── system/
│   └── pdf-gen/          # ✅ 이동 완료: 기존 apps/pdf-gen → apps/cts/pdf-gen (@publix/cts-pdf-gen, CTS 전용)
└── dtp/
    ├── api/              # ✅ Phase C 완료(2026-12-19 재검증) Express + Flat Module + @publix/layout-session(WS/MCP)
    ├── layout/           # ✅ Phase D 완료(2026-12-19) layout-editor(DTP_PROFILE) + BookHostAdapter(Api/Local)
    ├── pdf-gen/          # ✅ Phase C 완료(2026-12-19 재검증) 서버 출력 데몬 (OutputJob 폴링 → @publix/pdf-renderer → DB 피드백)
    └── system/           # ✅ Phase E 완료(2026-12-20) 관리 콘솔 — /system 부트스트랩 API(업체·기본 계정·부서)
packages/
├── core/
├── dto/
├── imaging/
├── layout-element/
├── layout-editor/
├── layout-session/       # ✅ 추출 완료(2026-12-17): WS(/ws/layout) + MCP(/mcp/layout) 코어 + OAuth 2.1
├── pdf-renderer/         # ✅ 추출 완료(2026-12-17): 도메인 무관 PDF 코어 + IoC 어댑터 (book-pdf·bookContext 2026-12-19 구현 완료)
├── ui/
├── cts/
│   ├── db/
│   ├── dto/
│   └── storage/
└── dtp/
    ├── db/               # ✅ Phase B 완료: DTP Prisma 스키마 + resolveEffectiveResources + 마이그레이션·db-schema.md
    ├── dto/              # ✅ Phase B 완료: DTP Zod 스키마·응답 타입 + 권한 평가기·워크플로
    └── storage/          # ✅ Phase B 완료: DTP 스토리지·경로 빌더(파일타입 5종)
```

### 9.4 패턴 계승 (Flat Module 아키텍처 및 운영 패턴 — 코드 복사 아님)

CTS에서 다음 **검증된 패턴**을 DTP에 맞게 계승한다(`packages/cts/*`를 직접 import하지 않음):

* **Flat Module 아키텍처 (`apps/cts/api/ARCHITECTURE.md` 계승):**
  * **왜 Flat Module인가:** `cts-api`는 초기 DDD 4계층을 시도했으나 도메인 매퍼·포트 보일러플레이트만 과도하게 늘어나 현행 Flat Module 구조(`src/modules/{module}/{module}.{route,controller,service,types}.ts`, `Route → Controller → Service → Prisma + Types`)로 정리되었다. DTP API도 동일한 Flat Module 패턴을 사용해 일관성과 생산성을 유지한다. (과거 `AGENTS.md`의 DDD 언급은 폐기됨)
* **Company Isolation + 권한/상태 가드:** 모든 쿼리에 `companyUid` 격리(`requireCompanyScope`) + 단건/하위 리소스 소유권 및 `RoleAssignment` 5단계 평가 + `EditionStatus` 검증(`assertEditionPermission`, `assertBookPermission`).
* **실시간 WS & MCP 공유 (`@publix/layout-session`):** ✅ **추출 완료(2026-12-17)** — CTS API의 `/ws/layout`(`LayoutSessionHub`)과 `/mcp/layout`(OAuth 2.1 Bearer + MCP 툴)을 공유 패키지로 추출했다. CTS API는 인증·권한·문서 로더 어댑터(`ctsLayoutSessionPorts`/`ctsOAuthStore`/`ctsOAuthQuota`/`ctsMcpServerConfig`)를 주입해 무회귀 동작한다. DTP API는 DTP용 어댑터만 주입하면 동일한 실시간 협업 및 AI 에이전트 조판 기능을 제공한다(Phase C에서 구현).
* **인증·세션:** JWT + refresh token 회전(`UserToken`), OAuth 2.1(`OAuthClient`/`AgentGrant`) 패턴 계승.
* **감사 로그:** `Log` 모델(주체·대상·모듈·액션·before/after 스냅샷) + 컨트롤러 `logService` 기록.
* **프록시/원본 분리:** CTS 이미지 파이프라인의 웹 프록시 + 인쇄용 원본 분리 패턴 계승.
* **락 + TTL + 낙관적 버전:** `version`, `isLock`, `lockUserUid`, `lockExpiresAt` + heartbeat.
* **스키마 문서 동기화:** `packages/dtp/db/prisma/schema.prisma` 변경 시 `packages/dtp/db/docs/db-schema.md` 동반 갱신.

---

## 10. 그린필드 에이전트 준수 사항

이 설계를 구현하는 에이전트가 반드시 지켜야 할 저장소 규칙 및 아키텍처 불변식:

 1. **`packages/layout-element/` 수정은 사용자 사전 승인 필요.** 북 확장 WU-01\~09 착수 전 확인받을 것.
 2. **토폴로지 프리플라이트:** `layout-editor`와 `packages/pdf-renderer`는 `layout-element`의 \*\*빌드된 `dist/`\*\*를 소비한다. 엔진 수정 후 반드시 `pnpm --filter layout-element build`로 `dist/`와 스탬프를 갱신한 뒤 하위 패키지를 타입체크·테스트한다.
 3. **`layout-editor` 내부 백엔드 API 직접 호출 금지:** 모든 북/문서/PDF 접근은 `BookHostAdapter` IoC로만 주입한다.
 4. **`packages/pdf-renderer` 내부 DB/스토리지 직접 의존 금지:** `@publix/cts-db`, `@publix/dtp-db` import 금지. 반드시 `BookDataSourceAdapter`와 `PdfResourceProvider` IoC를 통한다.
 5. **HTTP 요청 핸들러 내부 동기 북 PDF 생성 금지:** 웹DTP API는 `OutputJob(QUEUED)`만 생성해 `202 Accepted`를 반환하고, 실제 렌더링은 `apps/dtp/pdf-gen` 데몬이 수행한다.
 6. **화면↔PDF 리소스 단일 해석:** 폰트·색상 해석은 반드시 `resolveEffectiveResources(companyUid, titleUid)` 단일 함수를 편집기와 PDF 데몬 양쪽이 공유한다.
 7. **UI 프리미티브는 `@publix/ui`에만 추가.** 앱 로컬 `components/ui/` 금지.
 8. **패키지 간 상대 경로 import 금지** — 워크스페이스 패키지명 사용.
 9. **DB 스키마 문서 동기화:** `packages/dtp/db` 스키마 변경 시 `db-schema.md` 동반 갱신.
10. **자동 수행 가능:** `tsc --noEmit`, 단일 테스트 파일. **승인 필요:** `pnpm add/remove`, 빌드/배포, git commit/push, 파일·디렉터리 삭제.

---

## 11. 확정된 결정사항(구 O1\~O3) 및 권장 구현 로드맵

### 11.1 구 오픈 결정사항 최종 확정 요약

| \# | 항목 | 최종 확정 (2026-12-17) | 반영 절 |
| --- | --- | --- | --- |
| O1 | 도서 판/쇄 vs 잡지 호 모델 | **단일 `Edition` 모델** + `Title.publicationType: 'BOOK' \| 'MAGAZINE'` + 도서/잡지 선택 필드 + 인쇄/제본 사양 | §6.2 |
| O2 | `RoleAssignment` 역할 목록 | **5종 확정** (`VIEWER \| EDITOR \| REVIEWER \| APPROVER \| OUTPUT`) + 테넌트 `CompanyRole`(`ADMIN \| OPERATOR \| MEMBER`) + `ALLOW/DENY` + 5단계 평가 + 워크플로 상태 매트릭스 | §6.3 |
| O3 | 에셋 공유 스코프 | **하이브리드 DAM** (`Asset.companyUid` 필수 + `Asset.titleUid?` 선택) + 불변 `AssetVersion`(원본/프록시 분리) + 파생 인덱스 `AssetPlacement` + `Article` v1 단방향 배치 | §8 |

### 11.2 권장 구현 순서 (로드맵)

1. **Phase A — 공유 인프라 추출 (D6·D7 선행) — ✅ 2026-12-17 완료(워크스페이스 글롭은 2026-12-18 WU-B00에서 추가):**
   * ✅ `pnpm-workspace.yaml`에 `apps/dtp/*`, `packages/dtp/*` 추가 — **2026-12-18 완료(WU-B00, Phase B 착수 시 추가)**.
   * ✅ `apps/pdf-gen` → `apps/cts/pdf-gen` 이동 및 **`packages/pdf-renderer`** 추출(`BOOK_EXTENSION` WU-10a, `apps/cts/pdf-gen` 테스트 9/9 무회귀). **`book-pdf`/`bookContext`(WU-10b·11)도 2026-12-19 구현 완료.**
   * ✅ `apps/cts/api`의 WS/MCP/OAuth 코어를 **`packages/layout-session`**으로 추출하고 `apps/cts/api` 무회귀 검증(타입체크 ✅, 단위 테스트 통과, MCP e2e 49/49 통과; `packages/layout-session` 테스트 88/88).
   * 참고(Phase A에서 함께 정리): `HttpError`·`readIntEnv`·`createTokenBucket` → `@publix/core`, 중립 세션/OAuth DTO → `@publix/dto`.
2. **Phase B — DTP 데이터·스토리지·DTO 기반 구축 — ✅ 구현 완료 (2026-12-18, WU-B00~B15):**
   * ✅ `packages/dtp/db` Prisma 스키마(§6\~§8 전체, 30모델·13 enum) + XOR CHECK 마이그레이션 2건 + `resolveEffectiveResources` + `db-schema.md`. **`publix_dtp` DB 적용·`migrate status` drift 없음·XOR CHECK 수동 검증 완료.**
   * ✅ `packages/dtp/storage`(파일타입 5종·경로 빌더·`LocalStorageProvider`) 및 `packages/dtp/dto`(Zod 스키마·응답·enum·권한 5단계 평가기·워크플로 매트릭스).
   * ✅ `packages/dto` 책등 폭 계산·중철 4배수 순수 함수(WU-B15). 검증: Prisma validate/generate, 신규 패키지 타입체크·테스트 GREEN, CTS Tier 1 소비자 타입체크 GREEN.
3. **Phase C — DTP API & 출력 데몬 — ✅ 구현·독립 재검증 완료 (2026-12-19):**
   * `apps/dtp/api` Flat Module(Company isolation, `RoleAssignment` 권한 평가, 콘텐츠·문서 잠금, `@publix/layout-session` WS·MCP/OAuth)과 `apps/dtp/pdf-gen` 출력 데몬(`OutputJob` claim·렌더·피드백·stale 회수).
   * 결함 수정 및 CTS 조직 제약 정렬 내역은 §12 작업 이력과 `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md`의 Phase C 검증 기록 참조. CTS 제약 정렬 DB migration은 Phase D #6에서 적용 완료(`migrate resolve --applied`, `migrate status` up to date).
4. **Phase D — DTP 편집기 호스트 & 북(Book) 확장 실행 — ✅ 2026-12-19 완료 (BOOK Phase 7 WU-23~27 2026-12-20 완료):**
   * ✅ `apps/dtp/layout` 호스트 구축(`layout-editor` + `DTP_PROFILE`).
   * ✅ [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) **WU-01 \~ WU-22** 순차 실행(엔진 → `@publix/pdf-renderer` + `apps/dtp/pdf-gen` 데몬 → `layout-editor` 북 UI → DTP DB/API + 저장소 중립 `ApiBookAdapter` & `LocalFileBookAdapter`).
   * ✅ BOOK Phase 7(WU-23~27) 북 전역 연동 개선 구현·검증 완료(2026-12-20).
5. **Phase E — 관리 UI & 통합 검증 — ✅ 완료 (2026-12-20):**
   * `apps/dtp/system` 관리 콘솔 구축(WU-E01 — 업체·기본 계정 부트스트랩, 부서 CRUD, `bigintFetch`), `e2e/dtp` Playwright 통합 검증(WU-E02 — 상태·권한, 비동기 출력, 저장소 중립 파리티, 화면↔PDF 동일성, MCP, 에셋 불변성)과 전 워크스페이스 typecheck·test·CTS 무회귀 49/49 GREEN. `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md` §「Phase E 구현 검증 기록」 참조.

---

## 12. 작업 이력 (2026-12-19)

> 이번 세션에서 수행한 Phase C 구현 검증 및 CTS 조직 제약 정렬의 변경·검증 기록이다. 계획별 acceptance 결과와 변경 근거는 `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md`의 「Phase C 구현 검증 기록」도 참조한다.

### 12.1 Phase C 독립 구현 검증 및 수정

Phase C 구현을 계획의 명세와 검증 계약에 대조하고, 테스트 통과 여부에 그치지 않도록 경쟁 조건, 회사 경계, 권한, 데이터 일관성을 확인했다. 확인한 결함을 구현·회귀 테스트·계획 기록과 함께 수정했다.

* JSON body parser의 기본 크기 제한 우회 경로를 막고 `application/*+json` 지원과 25 MiB 초과 요청의 413 응답을 적용했다.
* 문서 콘텐츠 저장에서 파일 교체와 DB 버전 갱신의 경합을 막도록 staging 파일, `baseVersion`·잠금·회사 조건부 갱신 및 트랜잭션 동기화를 적용했다. API와 PDF worker도 동일한 document content advisory lock을 사용한다.
* 에셋 쿼터는 업체별 quota lock 안에서 DB 반영 직전에 다시 검사하도록 고쳐 동시 업로드 한도 초과를 막았다.
* 출력 작업 heartbeat·종료는 `RUNNING + workerId` 조건으로 갱신하고, worker 소유권 상실 시 산출물을 정리한다. document/edition/company 관계도 검증한다.
* 회사별 동시 출력 claim과 취소/claim 경합을 직렬화·조건부 갱신으로 처리하고 회귀 테스트를 추가했다.
* 콘텐츠 목록·단건 조회의 RoleAssignment 권한 누락을 권한 평가기로 수정하고 출판물 최소 역할을 정확히 평가한다.
* 비테스트 JWT secret 검증, 로그인·refresh·비밀번호 변경의 사용자별 직렬화, 비밀번호 변경 시 토큰·문서 잠금 정리 및 감사 기록을 반영했다.
* MCP skill 콘텐츠 누락, font 정책 소유권 검사, AuthService 중복 인스턴스, unlock 감사 스냅샷, font 삭제 순서, OAuth 설정 검증 위치도 수정했다.
* `packages/layout-element`와 CTS 코드는 수정하지 않았다. 엔진 변경 및 Phase D 빌드 검증은 이번 작업 범위에 포함하지 않았다.

### 12.2 CTS 업체·사용자·부서 제약 정렬

CTS Prisma 스키마·DTO·사용자 한도 서비스와 DTP 구현의 차이를 확인하고 공통 제약을 일치시켰다.

| 항목 | CTS 기준 | DTP 반영 |
| --- | --- | --- |
| 업체명·부서명·사용자명 | 최대 128자 | DTO와 DB 컬럼 모두 128자로 통일 |
| loginId | 최대 128자, 전역 유니크 | DTO·DB 전역 유니크 적용, 로그인 단건 조회로 변경 |
| 부서명 유니크 | 유니크 제약 없음 | 업체별 부서명 유니크 인덱스 제거 |
| 업체 사용자 한도 | `0`은 무제한, 신규 기본값 `0` | 한도 서비스와 Prisma 신규 기본값을 동일 의미로 변경 |
| 저장 용량 입력 | 0 이상 | DTP create/update DTO에서 음수 거부 |

* 업체·사용자·부서 DTO 경계 테스트를 추가하고 Prisma 스키마, `db-schema.md`, 구현 계획, 이 설계 문서를 함께 갱신했다.
* DTP 전용 출판물·스토리지·동시 출력 한도와 `CompanyRole`은 유지한다. `User.deptUid` 선택 여부도 DTP의 기존 계약으로 유지했으며 CTS처럼 필수 부서 소속으로 바꾸지 않았다.
* `20261219000000_align_tenant_identity_constraints` migration은 기존 이름이 128자를 초과하거나 업체 간 loginId가 중복되면 사전 검사에서 실패한다. migration은 컬럼 길이와 유니크 인덱스를 변경하고 `max_users`의 신규 기본값을 0으로 바꾸며, 기존 업체에 저장된 한도 값은 보존한다.

### 12.3 검증 및 적용 상태

* CTS 제약 정렬 검증: DTP DTO **40/40**, AuthService **6/6**, 관리자 사용자 한도 **4/4**, `pnpm -r typecheck`, DTP API·DB 타입체크, Prisma schema validate, `git diff --check` 통과.
* Phase C 전체 독립 재검증: DTP API **82/82**, PDF generator **10/10**(실렌더 포함), DTO **33/33**, storage **6/6**, DB **8/8**, core **32/32**, CTS 소비자 타입체크 및 CTS PDF generator **9/9**, API·MCP·WS·worker 부트 스모크 통과.
* ~~DB migration은 파일 작성과 Prisma schema 검증까지만 완료했다. `packages/dtp/db/AGENTS.md`가 실제 `prisma migrate dev` 실행에 사용자 승인을 요구하므로 로컬 `publix_dtp`에는 적용하지 않았다.~~ → **해소(Phase D #6):** DB에 migration 효과(128자·전역 `dtp_user_login_id_key`·`max_users` 기본값 0 등)가 반영된 것을 확인한 뒤 `prisma migrate resolve --applied`로 기록을 정리했고 `migrate status`는 up to date다. migration 파일은 신규 DB 시퀀스(init→add_font→align)용으로 유지한다.


### 12.4 잔여 갭 해소 반영 (2026-12-20)

* **출력 프리셋**: `outputPresetUid`(요청 우선, Edition 기본)는 생성 시점에 `job.options`로 해석된다. 지원 불가 프리셋 필드(`enableTiff`·`enablePdf`·FTP 타깃)는 422 `PRESET_OPTION_UNSUPPORTED`, press/TIFF 동시 활성은 422 `PRESET_OPTION_CONFLICT`로 명시 거부한다.
* **북 출력 확장**: `OutputJob.targetType`에 `BOOK_PACKAGE`를 추가했다. `OutputJob.options.documentUids`로 서브셋을 지정하면 전체 북 기준 배번·시드 연속을 유지한 채 선택 문서만 렌더링한다.
* **북 시드 영속화**: `BookDocument`가 `cachedListSeeds`·`cachedNoteSeeds`를 저장해 선행 문서 미방문·라우트 리마운트에서도 명명 목록/각주/미주 번호 연속을 유지한다. 각주/미주 `continueAcrossBook`은 InDesign에 없는 제품 확장이며 스토리는 문서 단위를 유지한다.
* **북 MCP**: `book.apply` 세션 op가 추가됐다(`packages/layout-session`은 `AgentAuditEntry`에 `book-edit` 감사 변형 1건만 가산적 추가 — 기존 동작 무변경). DTP MCP는 `book.*` 7개 도구를 등록하며, 매니페스트 op는 `BookHostAdapter.saveBook`, `synchronize`/`updateAll`은 기존 편집기 파이프라인을 재사용한다.
* **북 MCP 의도·감사(후속 해소 — `2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md` §16.8)**: `book.*` 도구의 `intent`는 `BookApplyArgsSchema`/`book.apply` 인자로 편집기 실행기에 전달되어 idempotency payload 해시에 포함된다(동일 `idempotencyKey`·다른 `intent`는 `IDEMPOTENCY_CONFLICT`). 성공 시 `book-edit` 감사 엔트리(`layoutUid`·`bookUid`·`tool`·`intent`·`baseRevision`·`bookVersion`·`ops`·`changedDocumentIds`)를 발행하고 DTP 감사 로그(`LogModule.BOOK`/`LogAction.UPDATE`, `entityType: "Book"`)에 기록한다. `BookAgentBridge`의 미사용 `applyActiveDocument` 멤버는 제거되어 활성 문서 교체가 `saveBookChangedDocs` → `ctx.applyActiveDocument` 단일 경로다.
* **검증**: 독립 검증(위임 없음)으로 결함 4건을 수정하고 전 게이트를 재확인했다 — `pnpm -r typecheck` GREEN, `pnpm -r --workspace-concurrency=1 test` exit 0(layout-element 1252, layout-editor 903, dtp-api 107, pdf-renderer 133 등), CTS MCP e2e 49/49. 상세는 `2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md` §16.
* **공식 N/A**: Merge Identically Named Layers(레이어 모델 부재)와 고급 스타일 동기화 6종(모델 무개념)은 `2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §7.6에 공식 N/A로 처분됐다.
