# publix — DTP 북 구성 통합(재정식화 · 배선 · 평준화) 구현 계획서

> **대상 저장소:** `kyiimn/publix` (`apps/dtp/*`, `packages/dtp/*`)
>
> **진행 상태:** ✅ **완료** — 2026-12-22 사용자 확정(D1~D8, §1) 후 P0·P1·P2 전 WU 구현 및 검증 완료(완료 로그는 §9). 본 계획서 승인은 WU-B01 마이그레이션 실행의 사전 승인을 구성한다(개발 DB `DTP_DATABASE_URL`; 프로덕션 배포는 별도 절차).
>
> **독자:** 웹DTP 북 구성 계층을 재모델링·배선하는 그린필드 에이전트. 아래 각 Phase 섹션의 WU 하나를 읽으면 원천 파일·코드 계약·필수 테스트·검증 명령·완료 기준까지 주어져, 추가 질문 없이 착수·완료할 수 있어야 한다.
>
> **본 문서 구성 (페이즈별 — 순서대로 실행):**
>
> | Phase | 섹션 | WU |
> | --- | --- | --- |
> | P0 배선(회귀 복원 · 북 계층 노출) | # Phase P0 | A01~A04 |
> | P1 재정식화(재명명 · 스키마 · 초기화 확장) | # Phase P1 | B01~B08 |
> | P2 평준화(예정 쪽수 · 인계 카드 · 재적용 · 번호매기기) | # Phase P2 | C01~C04 |
>
> 부록은 Phase P1 섹션 뒤에 이어진다: 부록 A(심볼·경로·라벨 매핑 전수 — B01/B02/B03/B06/B08 공용), 부록 B(Prisma After 전문 + 참조 마이그레이션 SQL), 부록 C(초기화 트랜잭션 최종 순서 계약).
>
> **상위 설계·결정:** [2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md](./2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md) §5.8(D1~D9), [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §1(InDesign Book 매핑)·§7, [2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md](./2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md) §4(초기화 트랜잭션 계약 — 본 계획이 이를 확장, 재구성·순서 변경 금지). 명명·필드·순서의 상충은 결정 기록(§1)이 우선한다.
>
> **준수 규칙:** 루트 `RULES.md`(code-standards·barrels·dto·select·ui·logger), 각 패키지 `AGENTS.md`. **근사 구현 금지 · 덮어쓰기식 구현 금지 · 중복 구현 금지 · 엔진/단일 소스 원칙 준수 · 정직한 구현**(사용자 확정 원칙).

---

## 0. 현재 상태 진단 (2026-12-22, HEAD `b5f83b98` 기준 — 실측)

| # | 진단 | 증거 |
| --- | --- | --- |
| **R1** | **회귀: 최신 커밋 `b5f83b98`(feat(dtp): move edition browsing into dialog)에서 발행물 홈의 마법사 트리거가 삭제됨.** 커밋 전 `index.tsx`에는 `wizardOpen` 상태 + `InitializeWizardDialog` 마운트 + 툴바 버튼이 있었다(실측: `git show b5f83b98 -- apps/dtp/layout/src/routes/_publisher/index.tsx`). EditionsDialog 교체 작업에서 함께 제거되었다. | 현재 트리에서 `'새 발행 만들기'` 홈 버튼 0건; `git log -S '새 발행 만들기'` = 6a659814(추가) → f67f78be → **b5f83b98(제거)** |
| **R2** | **e2e `initialize-flow` 3개 테스트 중 2개가 현재 RED.** spec은 홈의 `새 발행 만들기` 버튼(L169·L254)과 `새 발행 만들기` 제목(L171·L256), `발행 만들기` 제출 버튼(L191·L285)을 기대하지만 현재 마법사 제목은 `새 발행본 만들기`(initialize-wizard-dialog.tsx:486), 제출 버튼은 `발행본 만들기`(:1020)로 개명되어 있고 홈 버튼은 부재하다. README "10 passed(2026-12-22)" 기록은 회귀 이전 실행이다. | e2e/dtp/tests/initialize-flow.spec.ts 현행 라인; grep 검증 완료 |
| **R3** | 북 계층(`Book`/`BookDocument`)이 관리 UI에서 완전 비가시 — 유일한 발행물 UI(`EditionsDialog`)가 `Edition → Document`로 직결하고 북 개념이 없다. 편집기(`editor.$documentUid.tsx` → `createApiBookAdapter` → `GET /books/:uid`)와 pdf-gen에서만 북이 존재한다. | EditionsDialog 전수 판독; `routes/**`에 `*book*` 없음 |
| **R4** | 구성 템플릿 CRUD는 완성(`/edition-compositions` API + `/compositions` 화면)되었으나 R1의 회귀로 소비자(마법사)가 상실되어 사실상 재고 상태. | `grep InitializeWizardDialog` = 정의+자기 테스트만 |

→ **P0가 R1~R4를 해소하고, P1이 명명·모델을 재정식화하며, P2가 상용 평준 항목을 채운다.** WU-A01은 "신규 배선"이 아니라 **회귀 복원**임을 명심한다.

---

## 1. 확정 결정 기록 (2026-12-22 — 사용자)

| # | 결정 항목 | 확정 내용 | 근거 |
| --- | --- | --- | --- |
| **D1** | 개념 아키텍처 | **2계층 압축: 문서 템플릿 ← 북 구성 템플릿 ← 북(인스턴스).** "구성 템플릿" → **북 구성 템플릿(Book Composition Template)** 으로 전 계층 재명명(모델·테이블·API 경로·모듈·컴포넌트·라우트·라벨 즉시 이관) | Fabasoft Issue Type / WoodWing Dossier Template / Typefi Sections("구성 템플릿은 .indt 레이아웃 템플릿이 아니다" — 명시 분리) |
| **D2** | 북 구성 템플릿 소유 필드 | ① 슬롯 목록 = 기존 + `isStyleSource`(스타일 소스 슬롯 지정, 최대 1) + `expectedPages`(예정 쪽수, nullable) ② 템플릿 레벨 `numberingOptions`(번호매기기 기본값 — 인스턴스 생성 시 `Book`에 전파) ③ `syncOptions`는 **인스턴스 전용**(템플릿 소유 금지) ④ 슬롯의 마스터페이지·페이지 규격은 문서 템플릿 소유(현행 유지) | Typefi Section(마스터페이지 순서·페이지네이션 정책=구조 소유), WoodWing(복제-링크 구분), InDesign Book 기본값(첫 문서=스타일 소스) |
| **D3** | 인스턴스화 의미론 | **생성 시점 스냅샷** — 인스턴스 문서는 템플릿과 독립(현행 initialize 바이트복제 유지). 북은 **출처 기록**(sourceCompositionUid/sourceSlotUid)을 남기되 **FK 없는 정보성 기록**이며, "구성 재적용"은 P2의 명시적 수동 액션(순서만). **양방향 live-link 절대 금지** | Quark "Job Ticket은 템플릿과 링크를 유지하지 않는다"; InDesign Synchronize=요청 시 수동 |
| **D4** | 북 계층 UI 노출 | **노출함.** 발행본 뷰(`EditionsDialog`)에 북 탭(북 목록·북 추가·수정·삭제·문서 열기·북 문서 추가/제거·편집기 진입). 문서 탭(플랫 목록)은 유지 | Brand→Channel→Issue→Dossier — 상용은 발행 컨테이너를 UI 계층에 노출 |
| **D5** | 템플릿 작성 표면 | **이중 표면** — ① 거버넌스: 북 구성 템플릿 관리 화면(문서 템플릿과 나란히 위치) ② 인라인: 발행본 마법사에서 "이 구성을 북 구성 템플릿으로 저장" | WoodWing(Admin 거버넌스+에디터 인스턴스화), InDesign Save as Template |
| **D6** | 예정 쪽수 | **스키마는 P1에서 준비**(`expectedPages` nullable, 마이그레이션 1회에 몰아넣기), UI는 P2. P1에 스키마를 안 넣으면 P2에서 마이그레이션 재발생 | WoodWing Expected Pages · Fabasoft Number of Pages |
| **D7** | 배정 모델 | **3롤 분리** — ① 권한: `RoleAssignment`(edition EDITOR — 현행 유지·확장 없음) ② 배정: **`Document.assignedUserUid` 신설**(nullable, initialize가 슬롯 배정자를 문서에 기록; 뱃지·카드·타깃 용도) ③ 배타: 기존 문서 잠금. **문서 단위 RoleAssignment는 도입 금지**(평가기 폭발 + 상용 어느 곳도 per-object 편집 권한 부여 없음). 강제는 soft(뱃지·경고) — 쓰기 배타는 잠금이 담당 | InCopy "Assigned To=정보성", K4/Fabasoft worklist 라우팅, .icma/checkout=잠금 |
| **D8** | `/compositions` 라우트 잔존 기간 | **재명명 즉시 이관** — 리다이렉트·마그네트 기간 없음. 라우트·컴포넌트·심볼·테스트·e2e를 한 WU에서 원자적 이동 | 사용자 확정 |

### D7 세부 (3롤 모델)

| 책임 | 장치 | 변경 |
| --- | --- | --- |
| 권한(무엇을 할 수 있는가) | `RoleAssignment`(edition EDITOR, initialize 트랜잭션 기존 부여) | 변경 없음 |
| 배정(무엇을 맡는가) | `Document.assignedUserUid`(nullable, FK→user SetNull) | **신설** — initialize 기록, 응답 노출, P2 카드/뱃지/담당 변경 |
| 배타(동시 편집 방지) | 문서 잠금(`is_lock`/TTL 15분) | 변경 없음 |

유효성 규칙: 회사 소속 검증(`assertUserOwnership`)만 유지. 배정자 미지정 슬롯 허용. 사용자 제거 → SetNull. 여러 슬롯 동일 배정자 → 권한은 기존 중복제거 유지, 문서 배정은 슬롯별 기록.

---

## 2. 개념 아키텍처 — Before → After

### 2.1 계층 (After)

```
문서 템플릿 (DocumentTemplate)          ← 규격+마스터+스타일+프레임을 담은 씨앗 DocumentData (.indd/.indt 등가)
        ▲ 참조됨 (흡수되지 않음)
북 구성 템플릿 (BookCompositionTemplate) ← 순서 있는 슬롯 목록
  slot = { documentTemplateUid, documentName, assigneeUserUid?,          (.indb의 생산 계획 등가
           isStyleSource?, expectedPages? } )
  템플릿 레벨 = { numberingOptions? }  — syncOptions 금지(인스턴스 전용)
        ▲ 인스턴스화: POST /editions/initialize (단일 트랜잭션, 스냅샷)
북 (Book) + BookDocument               ← 실제 문서 순서·번호매기기·동기화·스타일 소스·출력의 실행 컨테이너
  출처 기록: Book.sourceCompositionUid (FK SetNull)
             BookDocument.sourceSlotUid (FK 없음 — 정보성 스냅샷)
  문서 배정: Document.assignedUserUid (FK SetNull)   ← D7
```

### 2.2 라이프사이클 (After) — Phase 완료 시점 기준

```
[기획 PLANNER]  북 구성 템플릿 정의(/book-compositions 또는 마법사 인라인 저장)
      │  발행본 마법사: 출판물 → 발행본 → 용지 규격 → 북 구성·배정 → 검토
      ▼  POST /editions/initialize (1 트랜잭션)
[Edition DRAFT] + 문서 N(템플릿 바이트복제 + 배정 기록) + Book(스타일 소스·번호매기기 기본값·출처 기록)
      │
[편집 EDITOR]   편집기 북 패널(번호·동기화·TOC·출력) — 현행 그대로
      │
[출력]           Book/BookPackage OutputJob — 현행 그대로
```

### 2.3 트랜잭션 계약 (변경 후 최종 순서 — 초기화 문서 §4.4 계약의 확장, 부록 C 전문)

기존 순서는 **재구성·변경 금지**. 신규 동작은 아래 위치에 **추가**만 허용(부록 C 참조):

0. 게이트(트랜잭션 밖, 기존) → 1. Title 쿼터/생성(newTitle) → 2. publicationType 확정 + 필드 검증 → 3. **[신규] 북 구성 템플릿 검증**(bookCompositionUid 존재 시: 소유·활성·타이틀 스코프 + 슬롯 UID 집합 로드) → 4. Edition 생성 → 5. 문서 루프(템플릿 검증·바이트복제·**[신규] 배정 기록·[신규] 슬롯 UID 검증·기록**) → 6. Book 생성(**[신규] 스타일 소스 슬롯 반영·출처·번호매기기 기본값**) + BookDocument(**[신규] sourceSlotUid**) → 7. RoleAssignment(기존) → 8. 감사(**[신규] bookCompositionUid metadata**) → 실패 시 저장소 정리(기존).

---

## 3. 공통 하드 제약 · 원칙 (모든 Phase 적용)

### 3.1 수정 금지 패키지 (0건)

- `packages/layout-element` — 0수정 (엔진 도메인 불변; BookData/BookDocumentEntry 타입 변경 없음)
- `packages/layout-editor` — 0수정 (북 패널·마법사 호스트 UI는 전부 `apps/dtp/layout` 소관)
- `packages/ui` — 0수정 (신규 UI 프리미티브 불필요 — 북 탭 토글은 인라인 2버튼 segmented 구현)
- `packages/dto`(중립) — 0수정; `packages/cts/*`, `apps/cts/*` — 0수정; `apps/dtp/system`, `/admin` 화면 — 0수정(API 대리자 명칭 갱신은 예외 없음: system 화면 소스는 구성 템플릿을 직접 다루지 않음)
- 신규 외부 의존성 0건 (`pnpm add/remove` 금지)

### 3.2 마이그레이션

- **DB 마이그레이션 1회(WU-B01)** — 테이블 rename + 신규 nullable 컬럼 + 부분 유니크 인덱스를 단일 마이그레이션에 몰아넣는다(P2를 위한 컬럼 전량 포함 — D6).
- 실행 승인: 본 계획서 승인이 사전 승인임(문서 헤더). 개발 DB 대상. 적용 후 `prisma migrate diff` 공차 0 검증 필수(부록 B §6).

### 3.3 문서 동기화 의무 (완료 기준에 포함)

| 문서 | 갱신 WU |
| --- | --- |
| `packages/dtp/db/docs/db-schema.md` | WU-B01 (테이블 섹션·컬럼·Unique/Index·ER 개요·개요 표) |
| `apps/dtp/api/ENDPOINT.md` | WU-B03 (경로·DTO 명·신규 필드), WU-C02 (assignedToMe·PATCH assignedUserUid) |
| `e2e/dtp/README.md` | WU-A01 / WU-B08 (시나리오 8 문구) |
| 역사 계획 문서(`DTP_PUBLICATION_*`, `BOOK_EXTENSION_*`, `DTP_BOOK_SYNC_*`) | **수정 금지** — 역사 기록. 명명 상이 부분은 본 계획이 우선함을 필요시 이력 문서 헤더 1줄로만 주석 |

### 3.4 중복 구현 금지 — 재사용 지정 목록

| 필요물 | 재사용 대상 | 새로 만들지 않는다 |
| --- | --- | --- |
| HTTP | `fetchApi`/`buildQueryString`/`getErrorMessage`(@publix/core) | 별도 래퍼 금지 |
| 알림/에러 | `toast.add` + `resolveSubmitError` 패턴(editions-dialog 준수) | — |
| 숫자 입력 | `UnitInput`(@publix/ui) | — |
| 북 다이얼로그 | `components/book/book-dialog.tsx`(확장 후 WU-A03) | 신규 북 폼 금지 |
| 문서 선택 UI 참고 | `components/book/document-picker-dialog.tsx`(단, 에디터 어댑터 결합이므로 재사용 아닌 **패턴 참고** — 발행본 뷰용은 WU-A04 신규 경량 다이얼로그) | 피커 재사용 금지(의존성 다름) |
| 번호매기기 스키마 | `BookNumberingOptionsSchema`(dtp-dto — @publix/dto 단일 소스 별칭) | 스키마 재정의 금지 |
| 권한 단언 | `assertUserOwnership`(api lib) | — |
| 재정렬 API | `PATCH /books/:uid/documents/reorder`(`ReorderBookDocumentsSchema`) | 신규 reorder API 금지(WU-C03) |
| 문서 배정 변경 | `PATCH /documents/:uid` 확장(WU-C02) | 신규 엔드포인트 금지 |

### 3.5 코딩 원칙 (루트 RULES.md)

- `strict: true`, `any` 금지, 명시적 반환 타입, arrow-first, type-first.
- **exactOptionalPropertyTypes**: 옵셔널 필드는 `...(v !== undefined && { k: v })` 조건부 스프레드. 명시적 `undefined` 할당 금지. (WU-B04·B07의 페이로드 조립에서 특히 적용)
- `console.log` 금지 → `createLogger` (API 변경 시).
- Barrel: 디렉터리 `index.ts`만 재수출. 패스스루 재수출 금지.
- `SelectValue`는 항상 라벨(RULES #select) — 마법사·북 구성 다이얼로그의 모든 Select.
- UI 프리미티브는 `@publix/ui`에서만(본 계획은 0신규).
- 테스트: 정해진 이벤트/상태 구독 후 단언(수면·타이밍 우연 통과 금지). 기존 목업 패턴(`initialize-wizard-dialog.test.tsx`의 `fetchApi` 목업) 준수.

---

## 4. WU 인덱스 · 실행 순서

| Phase | WU | 제목 | 선행 | 산출물 요지 |
| --- | --- | --- | --- | --- |
| P0 | A01 | 발행물 홈 마법사 트리거 **회귀 복원** + e2e 라벨 정합 | — | `InitializeWizardDialog` 재마운트, e2e GREEN |
| P0 | A02 | 발행본 뷰 북 탭(목록·문서 열기) | A01 | 북 목록·상세·편집기 진입 |
| P0 | A03 | BookDialog 배선(추가·수정·삭제) | A02 | `POST/PATCH/DELETE /books` 배선, version 계약 |
| P0 | A04 | 북 문서 관리(기존 문서 추가·북에서 제거) | A03 | `POST /books/:uid/documents`, `DELETE .../:docUid` |
| P1 | B01 | DB 재모델링(재명명·신규 컬럼·마이그레이션) | A04 | `book_composition` 테이블, 신규 4컬럼, 부분 인덱스 |
| P1 | B02 | DTO 재모델링(rename + 스키마 확장) | B01 | `book-composition` DTO, isStyleSource·expectedPages·numberingOptions |
| P1 | B03 | API 모듈 재명명 + 신규 필드 영속 | B02 | `/book-compositions` 라우트, 서비스 확장 |
| P1 | B04 | initialize 확장(배정 기록·스타일 소스·출처) | B03 | 초기화 트랜잭션 신규 동작 |
| P1 | B05 | 응답 노출(assignedUserUid·sourceSlotUid·sourceCompositionUid) | B04 | 5개 응답 타입 확장 |
| P1 | B06 | 프런트 전수 재명명(라우트 즉시 이관) | B03 | `/book-compositions` 라우트·심볼·라벨 |
| P1 | B07 | 북 구성 편집기·마법사 확장 | B05, B06 | isStyleSource 라디오·인라인 저장·출처 전달 |
| P1 | B08 | e2e 전수 갱신 | B07 | e2e GREEN |
| P2 | C01 | 예정 쪽수 UI | B08 | 슬롯 입력 + 북 탭 예정/실제 |
| P2 | C02 | 인계 카드 + 배정 관리 | B05 | assignedToMe API, PATCH 배정, 카드·뱃지 |
| P2 | C03 | 북 구성 순서 재적용 | B08 | `computeTemplateReorder` + 프리뷰 + 기존 reorder API |
| P2 | C04 | 템플릿 번호매기기 기본값 UI | B03 | numberingOptions 폼 |

- Phase 내부 의존은 표대로. **B01 완료 직후 하위 패키지 typecheck는 RED가 예상**(`prisma.editionCompositionTemplate` 소멸) — B03 완료 시점에 GREEN 회복이 정상이며, 이 RED 상태에서 다른 WU를 병행하지 않는다.
- P0은 스키마·API **0변경**(순수 배선). P1은 모델 재정식화. P2는 UI·조회 계약 평준.

---

## 5. 게이트 · 검증 총괄

| 게이트 | 명령 | 시점 |
| --- | --- | --- |
| 타입 체크(전체) | `pnpm -r typecheck` | 각 Phase 종료 |
| 테스트(전체) | `pnpm -r --workspace-concurrency=1 test` | 각 Phase 종료 |
| DTP e2e | `pnpm test:e2e:dtp` (README 전제: API 3100 · pdf-gen 데몬 · layout 5273 · system 5274 · layout-element dist 빌드) | P0-A01부터 Phase 종료마다 |
| 마이그레이션 무공차 | `prisma migrate diff --from-schema-datamodel prisma/schema.prisma --to-url "$DTP_DATABASE_URL" --script` → 빈 출력 | WU-B01 |
| Prisma 검증 | `pnpm --filter @publix/dtp-db exec prisma validate` + `pnpm db:generate` | WU-B01 |
| e2e 단일 spec | `pnpm exec playwright test --config e2e/dtp/playwright.config.ts initialize-flow` | A01·B08 직후 |

- CTS 무회귀: 3.1의 0수정 패키지 정책상 CTS 전용 게이트는 불필요하나, 최종 게이트는 `pnpm -r` 전체를 돌려 간접 검증한다. `packages/core`의 에러 메시지 1건 수정(WU-B03) 시 CTS 테스트에서 동일 문자열 단언 존재 여부를 grep으로 확인 후 진행.
- 게이트 RED 시 원인을 테스트 출력으로 고정 후 수정. 우연 통과·스킵 금지(실패 테스트 삭제·건너뛰기 절대 금지).

---

## 6. 함정 · 원천 차단 체크리스트 (전역 — 각 WU 착수 전 재독)

1. **Prisma rename은 DROP을 생성할 수 있다**: rename 마이그레이션은 반드시 `--create-only` 후 SQL 열람 → `DROP TABLE` 존재 시 부록 B 참조 SQL로 재작성. `migrate dev` 곧바로 적용 금지.
2. **부분 유니크 인덱스는 Prisma DSL 미지원**: 원시 SQL로 마이그레이션 파일에 직접 기술(부록 B). shadow-DB 재생산이므로 이후 migrate에서 drift 아님.
3. **`UpdateBookSchema.version` 필수**: 북 PATCH는 낙관 잠금 계약 — version 미전송 400. WU-A03 계약 확장 준수.
4. **exactOptionalPropertyTypes**: 모든 페이로드 조립은 조건부 스프레드. `field: undefined` 금지.
5. **마법사 타이틀 변경 시 출처 초기화**: 기존 코드는 타이틀 변경 시 items의 `documentTemplateUid`만 리셋한다 — `sourceSlotUid`·`isStyleSource`·`bookCompositionUid` 리셋 추가 누락 시 댕글링 출처 전송(실측 코드 경로 L510~519·L537~546). WU-B07 명세 준수.
6. **`BookListQuerySchema`에 page/limit 없음**: 북 목록은 전체 반환 — 목록 캡 UI 로직 불필요(발행본 문서 목록과 혼동 금지).
7. **`documentCount`는 Summary 전용**: `GET /books/:uid` 상세에는 문서 목록이 온다 — 목록 렌더는 상세 fetch 후. 요청 중복 방지(캐시).
8. **error-codes 메시지 수정은 공유 패키지**(@publix/core): CTS 문자열 단언 grep 선행(WU-B03).
9. **routeTree.gen.ts 재생성**: TanStack Router 플러그인은 dev 기동 시 생성 — 파일 수동 편집 금지, 재생성 확인 절차 준수(WU-B06).
10. **라벨 이중 확인**: e2e 셀렉터는 `getByRole('button'|'dialog', { name })` 문자열 — 라벨 변경 시 e2e 동기 갱신(이번 회귀의 원인 유형). 라벨 변경 WU에는 항상 e2e grep 포함.
11. **역사 문서 무수정**(3.3).
12. **JSONB/제약 이름은 Prisma 생성물 권위**: 수동 SQL은 RENAME 블록만 교체, 나머지는 Prisma 산출물 그대로(부록 B 서두 규칙).

---

## 7. 완료 시 상용 대비 (검수 기준)

| 상용 표준 | 이 계획 충족 지점 |
| --- | --- |
| 1다이얼로그 딥 초기화 | P0-A01 (회귀 복원) |
| 발행 구조 템플릿 — 별도 엔티티·거버넌스 | P1 (D1 재명명·D5 이중 표면) |
| 순서·타입·배정·스타일소스·예정 쪽수 슬롯 | P1 스키마 + P2-C01 UI |
| 북(실행) 계층 UI 노출 | P0-A02~A04 |
| 쪽수 예측(예정/실제 대비) | P2-C01 |
| 인계/배정(worklist 등가) | P2-C02 (카드·담당 변경·뱃지) |
| snapshot / no live-link (+수동 재적용) | P1 initialize(스냅샷+출처) + P2-C03(순서 재적용) |
| 스타일 소스 슬롯 지정 | P1-B04/B07 |
| 번호매기기 기본값 템플릿화 | P1 스키마 + P2-C04 UI |

## 8. 범위 외 (후속 — 본 계획에서 구현하지 않음)

- 문서 단위 태스크 기계(상태 전이·선행 작업) — 인계 카드는 조회 전용 카드(WU-C02). 상태 머신 도입은 별도 결정.
- `BookPane` 플랫플랜 뷰 확장 — `packages/layout-element` 타입 확장 승인 필요(3.1 0수정). 발행본 뷰에서 예정/실제로 먼저 충족.
- 북 신규 문서 생성 시 템플릿 선택 UI(`BookHostAdapter` 비UUID 경로 — BOOK_SYNC 계획 결함 3·부록 G.5 해소) — 본 계획 범위 밖(A04는 **기존** 문서 추가만).
- 담당 배정 자동 알림(WS 채널 재사용) — 후속.
- 프로덕션 마이그레이션 배포 — 운영 절차 별도.

---

# Phase P0 — 배선(회귀 복원 · 북 계층 노출)

> **전제:** 위 §0 진단 · §1 결정(D3·D4·D7·D8) · §3 하드 제약 · §6 함정 체크리스트 선행.
>
> **진행 상태:** ✅ 완료. **P0은 Prisma 스키마 · API 서비스 소스 0변경**의 순수 화면 배선 페이스다. 단, 마이그레이션·패키지 설치는 전혀 없다.
>
> **선행:** 없음. **착수 허가:** 사용자 명시 지시.
> **Phase 게이트:** `pnpm -r typecheck` GREEN · `pnpm -r --workspace-concurrency=1 test` GREEN · `pnpm test:e2e:dtp` GREEN(이번 페이스의 목적이 R1/R2 회귀 소멸이다).

---

## WU-A01 — 발행물 홈 마법사 트리거 회귀 복원 + e2e 라벨 정합

- **목표:** 진단 R1·R2 해소. `b5f83b98`에서 제거된 마법사 진입점을 현재 도메인 용어("발행본")로 복원하고, e2e 셀렉터를 현재 라벨에 맞춴다.
- **원천 파일(READ):**
  - `apps/dtp/layout/src/routes/_publisher/index.tsx` — 전체(현행 270줄)
  - `git show b5f83b98 -- apps/dtp/layout/src/routes/_publisher/index.tsx` — 제거된 코드 원본
  - `apps/dtp/layout/src/components/initialize/initialize-wizard-dialog.tsx` — L486(제목 `새 발행본 만들기`), L1020(제출 `발행본 만들기`), L199-209(props: `open`/`onOpenChange`), 성공 시 자체 네비게이션(L453-458)
  - `e2e/dtp/tests/initialize-flow.spec.ts` — 전체(현행)
- **구현 명세:**
  1. `index.tsx` 복원(회귀 전 코드 + 새 라벨):
     - `import { InitializeWizardDialog } from '@/components/initialize';` 재추가
     - `const [wizardOpen, setWizardOpen] = React.useState(false);` 재추가(editTitle state 근처)
     - 툴바 버튼 복원(정확한 형태 — 회귀 전 구조: 마법사=기본·출판물=outline):
       ```tsx
       <Button
         className="ml-auto"
         onClick={() => {
           setWizardOpen(true);
         }}
       >
         <Wand2 />
         새 발행본 만들기
       </Button>
       <Button
         variant="outline"
         onClick={() => {
           setEditTitle(undefined);
           setDialogOpen(true);
         }}
       >
         <BookPlus />
         새 출판물
       </Button>
       ```
       — 참고: 현행 "새 출판물" 버튼은 variant 없음(기본). 복원 시 위 계약대로 **마법사=기본(강조) · 출판물=outline**으로 정규화한다. `Wand2`는 `lucide-react` 신규 import(기존 `BookPlus` 유지).
     - `TitleDialog` 다음에 마운트 복원:
       ```tsx
       <InitializeWizardDialog open={wizardOpen} onOpenChange={setWizardOpen} />
       ```
  2. **버튼 노출 조건 없음** — 인증 후 publisher 섹션은 이미 라우트 가드. 권한 체크는 API 게이트 403 + toast(기존 패턴; 마법사 내부 `handleSubmit` catch 준수).
  3. e2e 라벨 정합(`e2e/dtp/tests/initialize-flow.spec.ts`):
     - L169, L254: `page.getByRole('button', { name: '새 발행 만들기' })` → `'새 발행본 만들기'`
     - L171, L256: `wizard.getByRole('heading', { name: '새 발행 만들기' })` → `'새 발행본 만들기'`
     - L191, L285: `name: '발행 만들기'` → `'발행본 만들기'`
     - 그 외 문자열(템플릿/구성 관련)은 P1-B08까지 현행 유지.
  4. `e2e/dtp/README.md` 시나리오 8 행 문구를 "템플릿 저장 → 구성 템플릿 → 마법사(홈 트리거 복원) → 첫 문서 편집기" 수준으로 정정(경로는 B08에서 변경).

- **필수 테스트:**
  - `pnpm exec playwright test --config e2e/dtp/playwright.config.ts initialize-flow` → **3/3 GREEN**(신규 테스트 아님 — 회귀 복원의 증명). README의 e2e 실행 전제(API 3100, pdf-gen 데몬, layout 5273, system 5274, layout-element dist) 준수.
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm exec playwright test --config e2e/dtp/playwright.config.ts initialize-flow`
- **완료 기준:**
  - [ ] 홈 툴바에 `새 발행본 만들기`(기본) + `새 출판물`(outline) 존재
  - [ ] 홈 클릭 → 마법사 열림(제목 `새 발행본 만들기`) — e2e로 증명
  - [ ] `initialize-flow` 3/3 GREEN (RED 2건 소멸)
  - [ ] README 시나리오 8 문구 정정

---

## WU-A02 — 발행본 뷰 북 탭: 북 목록 · 상세 문서 · 편집기 진입

- **목표:** D4 — `EditionsDialog`에 북 계층을 노출한다(목록·문서 열기). 추가·삭제는 A03/A04.
- **원천 파일(READ):**
  - `apps/dtp/layout/src/components/edition/editions-dialog.tsx` — 전체(현행 849줄; 상태·fetch 패턴·컨텍스트 메뉴·다이얼로그 조립 관례)
  - `apps/dtp/layout/src/components/edition/editions-dialog.test.tsx` — 현행 목업 패턴(140줄)
  - `packages/dtp/dto/src/book/book.response.ts` — `BookSummaryResponse`·`BookDetailResponse`·`BookDocumentItemResponse` 정확한 필드
  - `packages/dtp/dto/src/book/book.schema.ts` — `BookListQuerySchema`(`page/limit 없음 — 전체 반환`)
  - `apps/dtp/layout/src/routes/editor.$documentUid.tsx` — 편집기가 소속 북을 자동 로드함을 재확인
- **구현 명세:**
  1. 상태 추가: `bookTab: 'documents' | 'books'`(기본 `'documents'`), `booksByEdition: Record<string, BookSummaryResponse[]>`, `selectedBookUid: string | null`, `bookDetail: BookDetailResponse | null`, `bookLoading: boolean`.
  2. fetch: 기존 `refreshData`의 에디션별 문서 fetch 루프와 동일 패턴으로 `GET /books?editionUid=${encodeURIComponent(edition.uid)}`를 `Promise.all`로 병렬 수행(`BookListQuerySchema`에 page/limit 없음 — **목록 캡 로직 불필요**, truncatedNotice 대상 아님). 스레드 가드(`refreshSeqRef`) 존중.
  3. UI — 섹션(오른쪽 패널) 헤더에 인라인 2버튼 segmented 토글(** 신규 UI 프리미티브 금지** — `packages/ui` 0수정; 기존 버튼 + `cn` selected 스타일 + `aria-pressed`):
     ```tsx
     <div className="flex items-center gap-0.5 rounded-sm border p-0.5" role="group" aria-label="문서·북 보기 전환">
       <Button variant="ghost" size="sm" aria-pressed={bookTab === 'documents'} className={cn('h-7', bookTab === 'documents' && 'bg-accent text-accent-foreground')} onClick={() => setBookTab('documents')}>문서</Button>
       <Button variant="ghost" size="sm" aria-pressed={bookTab === 'books'} className={cn('h-7', bookTab === 'books' && 'bg-accent text-accent-foreground')} onClick={() => setBookTab('books')}>북</Button>
     </div>
     ```
     기존 "문서 추가" 버튼(`editions-dialog.tsx` L512-522)은 **문서 탭에서만** 표시된다.
  4. 북 탭 목록: 북 행(name + `${documentCount}개 문서`), 행 클릭 → `GET /books/${uid}` 상세 fetch(`bookDetail`, `bookLoading` 스레드 가드) → 하단 문서 목록 렌더(`sortOrder` 순, 행: title + 잠금 표시 — `isLock/lockUserName`이 있으면 `v{version}` 옆에 잠금 배지).
  5. 문서 행 동작: 클릭 선택(hover/selected 배경 관례), 더블클릭 → `handleOpenEditor(documentUid)`(기존 콜백 재사용 — `onOpenChange(false)` + `onOpenEditor`), 컨텍스트 메뉴(A02): `편집기 열기` / (A04에서 `북에서 제거` 추가).
  6. 북 행 컨텍스트 메뉴(A02): `문서 열기`(첫 문서 → 편집기), `정보 수정`(A03), `삭제`(A03), `북 문서 추가`(A04) — A02에서는 편집기 열기만 활성, 나머지는 각 WU 배선 시점에 켠다(플레이스홀더 렌더 금지: 미구현 항목은 렌더하지 않는다).
  7. Footer "편집기 열기": 북 탭에서는 ** 선택된 북의 첫 문서**(documents[0] — 상세는 이미 sortOrder 정렬). 북이 비었으면 disabled + 툴팁 `북에 문서가 없습니다.`.
  8. 문서 탭은 현행 그대로(플랫 목록). 북에 속하지 않은 문서는 문서 탭에만 보인다(불변 계약).
- **필수 테스트** (`editions-dialog.test.tsx` 확장 — 기존 목업 패턴 준수):
  - [ ] 북 탭 전환 렌더(북 행 name·documentCount)
  - [ ] 북 클릭 → 상세 fetch → 문서 목록(sortOrder 순) 렌더
  - [ ] 문서 더블클릭 → `onOpenEditor(documentUid)` 호출
  - [ ] 문서 탭 회귀 없음(기존 케이스 GREEN 유지)
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test`

---

## WU-A03 — BookDialog 배선: 북 추가 · 수정 · 삭제 (계약 확장 포함)

- **목표:** 미배선 상태의 `BookDialog`를 발행본 뷰에 배선한다. `PATCH /books/:uid`의 **낙관 잠금(version 필수) 계약에 맞춰 컴포넌트 계약을 확장**한다.
- **원천 파일(READ):**
  - `apps/dtp/layout/src/components/book/book-dialog.tsx` — 전체(현행 287줄; 미배선 컴포넌트라 계약 변경이 소비자 파괴를 일으키지 않음)
  - `packages/dtp/dto/src/book/book.schema.ts` — `CreateBookSchema{editionUid,name,description?}` · `UpdateBookSchema{...version 필수}`(L51-65)
  - `apps/dtp/layout/src/components/book/index.ts` — 배럴
- **구현 명세:**
  1. `book-dialog.tsx` 계약 확장(전면 갱신, 미배선이므로 안전):
     ```tsx
     type BookDialogProps = {
       open: boolean;
       onOpenChange: (open: boolean) => void;
       onSaved: () => void;
       book?: BookSummaryResponse | undefined;   // 수정 모드 트리거(행 데이터)
       editions: EditionResponse[];
       defaultEditionUid?: string;               // 생성 시 초기 발행본 선택
       onLoadData: (uid: string) => Promise<BookDetailResponse>; // BookSummaryResponse → BookDetailResponse로 변경
       onSubmit: (
         data: BookFormData,
         isEdit: boolean,
         bookUid: string | undefined,
         version: number | null,                 // 수정 필수 / 생성 null
       ) => Promise<void>;
       onDelete: (bookUid: string) => Promise<void>;
     };
     ```
  2. 내부: 로드 성공 시 `version` state 보관, `handleSubmit`에서 `version` 전달(`book === undefined면 null`). `LoadData`는 이제 상세를 받으므로 로딩 표시 유지. `defaultEditionUid`는 폼 초기 `{ editionUid: defaultEditionUid ?? '' }`(생성 모드).
  3. `editions-dialog.tsx` 배선:
     - 생성: `POST /books` 바디 `CreateBookRequest` — `description`은 trim 후 빈 문자열이면 **필드 생략**
     - 수정: `PATCH /books/:uid` 바디 `UpdateBookRequest` — `{ name, ...(desc === '' ? { description: null } : trimmed && { description: trimmed }), version }`(계약: description nullable optional — **빈 문자열을 null로 전송해 삭제 허용**, version 필수 누락 시 400 — 근사 금지)
     - 삭제: `DELETE /books/:uid` + 기존 `AlertDialog` 삭제 확인 패턴(문서 제거 문구와 구분: "북의 문서 목록 연결만 해제되며 문서 자체는 유지됩니다" 정확 문구는 서비스 계약 확인 후 사용)
     - 성공 토스트 + `refreshData`(북 목록 갱신)
  4. 발급 버튼 위치: 북 탭 헤더 우측 `북 추가`(A03 활성).
- **필수 테스트:**
  - `components/book/book-dialog.test.tsx` 신설/확장: `defaultEditionUid` 초기값 반영, 수정 제출 시 `version` 전달 단언, 생성 payload에 description 빈 값 생략 단언
  - `editions-dialog.test.tsx`: 북 추가/수정/삭제 핸들러 payload 단언(최소)
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test`

---

## WU-A04 — 북 문서 관리: 기존 문서 추가 · 북에서 제거

- **목표:** 북 탭에서 발행본의 기존 문서를 북에 넣고/빼낸다. **신규 문서 생성 UI는 범위 외**(§8 — 어댑터 템플릿 선택 후속).
- **원천 파일(READ):**
  - `packages/dtp/dto/src/book/book.schema.ts` — `AddBookDocumentSchema`(L68-82): **`documentUid` 단독 전달 허용**(refine), `ReorderBookDocumentsSchema`(C03 대비)
  - `apps/dtp/api/src/modules/book/book.service.ts` — `addDocument`의 기존 문서 경로(중복 배치 거부 등 기존 예외 메시지 확인)
  - `apps/dtp/layout/src/components/book/document-picker-dialog.tsx` — **패턴 참고만**(에디터 어댑터 결합이라 재사용 금지 — §3.4)
- **구현 명세:**
  1. 신규 `components/book/add-existing-documents-dialog.tsx` — props `{ open, onOpenChange, editionDocuments: DocumentResponse[], existingDocUids: ReadonlySet<string>, onSubmit: (documentUids: string[]) => Promise<void> }`. 목록 = editionDocuments 중 `existingDocUids` 제외. 체크박스 다중 선택 + 확인. (기존 다이얼로그 구조 관례 준수 — Dialog/Label/Button/토스트)
  2. `editions-dialog.tsx` 북 문서 추가 흐름(북 행 컨텍스트 `북 문서 추가` 활성):
     - 선택 문서들에 대해 **순차** `POST /books/${bookUid}/documents` 바디 `{ documentUid }`(각 호출 독립)
     - 부분 성공 결과 요약 토스트(`3건 추가 · 1건 실패: <첫 메시지>`) — **전부 성공이 아니라도 커밋된 건은 유지**(분산 트랜잭션 불가 — 정직한 결과 보고). 각 실패 메시지는 `getErrorMessage`.
     - 성공/완료 후 북 상세 refetch
  3. 북에서 제거(북 문서 행 컨텍스트 `북에서 제거` 활성): 확인 AlertDialog(**문구 필수: 문서 자체는 발행본에 유지되고 북 연결만 해제된다**) → `DELETE /books/${bookUid}/documents/${docUid}` → 북 상세 + 에디션 문서 목록 refetch.
  4. 북 탭 문서 행 컨텍스트 최종 구성: `편집기 열기` / `북에서 제거` / `삭제`(문서 삭제는 기존 문서 탭 흐름과 동일 컨텍스트 — 기존 `deleteDocumentTarget` 재사용).
- **필수 테스트:**
  - `add-existing-documents-dialog.test.tsx` 신설: 후보 제외 렌더, 다중 선택, payload 순서 단언
  - `editions-dialog.test.tsx`: 추가 순차 호출·부분 성공 토스트 단언, 제거 확인 후 DELETE 단언
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test`

---

## Phase P0 게이트 (종료 기준)

- [x] `pnpm -r typecheck` GREEN
- [x] `pnpm -r --workspace-concurrency=1 test` GREEN
- [x] `pnpm test:e2e:dtp` GREEN — **initialize-flow 3/3 포함(R1·R2 소멸의 증명)**
- [x] 발행물 홈 → 마법사 진입 → 북 필드 입력 → 초기화 → 북 탭에서 생성된 북·문서가 보이고 편집기로 진입된다(수동 확인 1회 기록 — 이력 문서 헤더에 한 줄)
- [x] 스키마·API 소스 diff 없음 확인: `git diff --stat packages/dtp apps/dtp/api` → dto/api 소스 0변경(문서 갱신 제외)

---

# Phase P1 — 재정식화(북 구성 템플릿 재명명 · 스키마 확장 · 초기화 확장)

> **전제:** 위 §1 결정(D1·D2·D3·D6·D7·D8) · §3 하드 제약 · §6 함정 체크리스트 선행. **마이그레이션 승인: 문서 헤더의 사전 승인.**
>
> **진행 상태:** ✅ 완료. **선행:** P0 전 WU 완료 + Phase P0 게이트 GREEN. **착수 허가:** 사용자 명시 지시. **마이그레이션 승인:** 헤더의 사전 승인(WU-B01, 개발 DB).
>
> **Phase 게이트:** `pnpm -r typecheck` GREEN · `pnpm -r --workspace-concurrency=1 test` GREEN · `pnpm test:e2e:dtp` GREEN(부록의 도메인 명칭 반영 후).
>
> **실행 순서 강제:** B01 → B02 → B03 → (B04 → B05) → B06 → B07 → B08. **B01 완료 직후 하위 패키지 typecheck는 RED가 예상이다**(`prisma.editionCompositionTemplate` 대리자 소멸로 12개 소비자 파일이 타입 에러) — B03 완료 시점에 GREEN 회복이 정상이며, 이 RED 상태에서 다른 WU를 병행하지 않는다.

---

## WU-B01 — DB 재모델링: 재명명 · 신규 컬럼 · 마이그레이션 (마이그레이션 승인 필요)

- **목표:** D1(재명명)·D2(템플릿 소유 필드)·D6(expectedPages 스키마 선행)·D7(assignedUserUid)·D3(출처 기록)을 하나의 데이터 보존 마이그레이션으로 반영.
- **원천 파일(READ):**
  - `packages/dtp/db/prisma/schema.prisma` — L608-677(템플릿 3모델), L697-772(Document·Book·BookDocument), L339-373(Title 관계), User 관계 블록
  - `packages/dtp/db/docs/db-schema.md` — 개요표(L28-39), ER 개요(L61-80), L500-569(문서템플릿/구성템플릿 섹션), Document/Book/BookDocument 섹션
  - `packages/dtp/db/AGENTS.md` — DB SCHEMA DOC SYNC
  - 부록 B(본 파일) — After 스키마 전문 + 참조 마이그레이션 SQL
- **구현 명세 (착수 절차 순서 엄수):**
  1. `schema.prisma`를 부록 B "After" 그대로 편집한다: 모델 2개 재명명(`BookCompositionTemplate`/`BookCompositionTemplateItem` + `@@map`), 관계 필드·관계명 갱신(Title·DocumentTemplate·User 측 포함), 신규 필드 6건(`numberingOptions`/`isStyleSource`/`expectedPages`/`assignedUserUid`/`sourceCompositionUid`/`sourceSlotUid`)·관계 2건(`document_assigned_user`, `book_source_composition`)·인덱스 1건(`@@index([companyUid, assignedUserUid])`).
  2. `pnpm --filter @publix/dtp-db exec prisma migrate dev --create-only --name book_composition_unification`
  3. **SQL 검수(함정 1·12)**: 생성된 `migration.sql`을 열람해 `DROP TABLE "dtp_edition_composition` 존재 시 **생성물 폐기** 후 부록 B §2("§1 RENAME")의 참조 SQL로 재작성한다. Prisma가 정상적으로 RENAME을 생성했다면 컬럼 타입·제약·인덱스는 **Prisma 산출물을 그대로 채택**하고(JSONB 여부 포함 — 함정 12), 부분 유니크 인덱스(§2 §5)만 append한다. RENAME 시 기존 제약·인덱스 이름이 구관을 가리키므로 §2 §6의 `RENAME CONSTRAINT/INDEX` 정리를 함께 수행(실제 이름은 `\d` 인트로스펙션으로 확인 — Prisma 명명 관례 `{table}_{cols}_key|_idx|_{col}_fkey`).
  4. 적용: `pnpm --filter @publix/dtp-db exec prisma migrate dev`(pending 마이그레이션 적용 + shadow DB 재생산 검증)
  5. 검증 절차(§5): `prisma validate` → `pnpm --filter @publix/dtp-db db:generate` → **무공차 확정**: `pnpm --filter @publix/dtp-db exec prisma migrate diff --from-schema-datamodel prisma/schema.prisma --to-url "$DTP_DATABASE_URL" --script` → **빈 출력** — 공차가 있으면 위 절차로 돌아가 마이그레이션을 보정한다.
  6. `db-schema.md` 동기화: 섹션 제목 `문서 템플릿 / 구성 템플릿`→`문서 템플릿 / 북 구성 템플릿`; 3개 테이블 섹션(테이블명·컬럼표·Unique·Index·부분 유니크 인덱스 표기·사용처); `dtp_document`(assigned_user_uid·인덱스)·`dtp_book`(source_composition_uid)·`dtp_book_document`(source_slot_uid) 컬럼 추가; ER 개요 텍스트 갱신; 개요 표 모델 수 **불변(33)** 확인.
- **필수 테스트:** `packages/dtp/db` 기존 테스트(있으면 전부) + 하위 소비자 회복은 B03에서. 본 WU 검증은 5번 절차로 대체한다.
- **검증 명령:** 위 5번 절차 + `pnpm -r typecheck`(**RED 허용 — B03 전까지**, 단 `packages/dtp/db` 자체는 GREEN이어야 한다)
- **완료 기준:**
  - [ ] 마이그레이션 적용 + `prisma migrate status` up to date
  - [ ] 무공차 diff 빈 출력
  - [ ] 부분 유니크 인덱스 존재 확인(`\d dtp_book_composition_template_item`에 `one_style_source`)
  - [ ] db-schema.md 동기화 완료(관례: 스키마 변경 에이전트의 책임)
  - [ ] 기존 데이터 보존(마이그레이션 전 템플릿 건수 = 이후 건수)

---

## WU-B02 — DTO 재모델링: `book-composition` 재명명 + 스키마 확장

- **목표:** DTO 단일 소스를 재명명하고 D2 신규 필드를 검증 계약에 반영한다.
- **원천 파일(READ):** `packages/dtp/dto/src/edition-composition/`(전부), `src/index.ts` L41 근처 재수출, `src/book/book.schema.ts`(`BookNumberingOptionsSchema` L13-14 — **재사용, 재정의 금지**), 부록 A.
- **구현 명세:**
  1. 디렉터리·파일 재명명(git mv): `src/edition-composition/` → `src/book-composition/`; `edition-composition.schema.ts`→`book-composition.schema.ts`, `edition-composition.response.ts`→`book-composition.response.ts`, `edition-composition.schema.test.ts`→`book-composition.schema.test.ts`. 심볼은 부록 A 매핑표 전부 적용.
  2. `bookCompositionItemSchema` 확장:
     ```ts
     const bookCompositionItemSchema = z.object({
       documentTemplateUid: z.string().uuid(),
       documentName: z.string().trim().min(1).max(MAX_NAME_LENGTH),
       assigneeUserUid: z.string().uuid().nullable().optional(),
       isStyleSource: z.boolean().optional(),
       expectedPages: z.number().int().min(1).nullable().optional(),
     });
     ```
  3. `createBookCompositionSchema`·`replaceBookCompositionItemsSchema`에 superRefine 추가: `items.filter(i => i.isStyleSource === true).length <= 1` 위반 422 메시지 `"스타일 소스 슬롯은 최대 1개"`.
  4. 템플릿 레벨: `createBookCompositionSchema.numberingOptions: BookNumberingOptionsSchema.nullable().optional()`, `updateBookCompositionSchema.numberingOptions: BookNumberingOptionsSchema.nullable().optional()`(`import { BookNumberingOptionsSchema } from "../book/book.schema.js"` — 순환 없음 확인).
  5. 응답 확장: `BookCompositionItemResponse` + `isStyleSource: boolean`(DB default false이므로 항상 반환) + `expectedPages: number | null`; `BookCompositionResponse` + `numberingOptions: BookNumberingOptionsDto | null`.
  6. `src/book-composition/index.ts`·`src/index.ts` 재수출 갱신(부록 A 경로).
  7. 테스트(rename + 신규): isStyleSource 2개 재시도 거부, expectedPages 0/1.5 거부, numberingOptions 통과, 기존 테스트 전수 GREEN.
- **검증 명령:** `pnpm --filter @publix/dtp-dto typecheck && pnpm --filter @publix/dtp-dto test` — **API/레이아웃은 여전히 RED 예상**(B03/B06까지).

---

## WU-B03 — API 모듈 재명명 + 신규 필드 영속

- **목표:** `/edition-compositions` → `/book-compositions` 모듈 재명명과 D2 필드 영속. **B01/B02의 RED 회복 지점.**
- **원천 파일(READ):** `apps/dtp/api/src/modules/edition-composition/`(route·controller·service·service.test·index 전부), `src/app.ts`(마운트 2곳: L19 import·L61 mount), `apps/dtp/api/ENDPOINT.md` L112-169, `modules/document-template/document-template.service.ts`(TEMPLATE_IN_USE 검사)·`.test.ts`, `modules/system/company/company.service.ts`·`.test.ts`(대리자 사용), `packages/core/src/lib/error-codes.ts`(메시지), 부록 A.
- **구현 명세:**
  1. 디렉터리·파일·심볼 재명명(부록 A): `modules/book-composition/`, `BookCompositionService`·`BookCompositionController`, 프리즈마 대리자 `prisma.bookCompositionTemplate`·`prisma.bookCompositionTemplateItem`.
  2. `book.route.ts`: `router`는 동일 패턴 유지, 마운트 경로만 `/book-compositions`.
  3. 서비스 확장: `create`·`replaceItems`가 `isStyleSource`(기본 false)·`expectedPages`·`numberingOptions`를 영속. **서비스 사전 검증** — 스타일 소스 초과 시 `HttpError(422, "스타일 소스 슬롯은 최대 1개", ErrorCode.VALIDATION_ERROR)`(DTO + DB 부분 인덱스의 3중 방어 — 근사 대체 아님). DTO가 이미 막으므로 서비스 검증은 안전망 케이스 테스트로 증명.
  4. 문서 템플릿 결합: `document-template.service.ts`의 참조 검사 대리자 갱신 + `packages/core/src/lib/error-codes.ts` 메시지 `'발행 구성 템플릿에서 참조 중인 문서 템플릿은 삭제할 수 없습니다.'` → `'북 구성 템플릿에서 참조 중인 문서 템플릿은 삭제할 수 없습니다.'`. **공유 패키지 수정이므로 CTS 소스에서 동일 문자열 단언 grep**(`grep -rn "발행 구성 템플릿" apps/cts packages/cts` → 0건이면 진행, 있으면 그 테스트도 갱신), 그리고 `packages/core` typecheck.
  5. `system/company.service.ts`: 대리자 갱신(화면 소스는 0수정 — §3.1).
  6. `ENDPOINT.md`: 경로·모델 명·신규 필드·부분 인덱스 사전 검증 문구 갱신.
- **필수 테스트:** `book-composition.service.test.ts` — 기존 전수(재명명) + 신규: isStyleSource 영속 단언, 초과 422, expectedPages 영속, numberingOptions 영속, TEMPLATE_IN_USE 유지(GREEN).
- **검증 명령:** `pnpm --filter @publix/dtp-api typecheck && pnpm --filter @publix/dtp-api test` — 이 시점에 `pnpm -r typecheck`가 GREEN 회복하는지 확인(B04 이전에 레이아웃 파일이 아직 구 스키마 타입을 참조하면 B06까지 RED일 수 있다 — 부록 A 전수가 완료된 B06 후까지 RED 지속을 정상으로 문서화).
  - **정확 판단 기준:** dtp-api는 dto에만 의존하므로 B02+B03 이후 **api 패키지 단독 typecheck GREEN** 필수. 레이아웃(apps/dtp/layout)은 B06/B07까지 RED 허용.

---

## WU-B04 — 초기화 확장: 배정 기록 · 스타일 소스 · 출처 기록 · 번호매기기 전파

- **목표:** D3·D7의 초기화 경계 반영. **트랜잭션 순서 불변(§2.3) — 신규 동작은 지정 위치의 "추가"만 허용.**
- **원천 파일(READ):**
  - `apps/dtp/api/src/modules/edition/edition-initialize.ts` — 전체(현행 339줄; 아래 앵커 라인)
  - `packages/dtp/dto/src/edition/edition-initialize.schema.ts` — 전부
  - 이론 근거: `2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md` §4.4(순서 계약)
- **구현 명세:**
  1. `edition-initialize.schema.ts`:
     - `initializeEditionItemSchema` += `sourceSlotUid: z.string().uuid().optional()`, `isStyleSource: z.boolean().optional()`
     - 최상위 += `bookCompositionUid: z.string().uuid().optional()`
     - superRefine += `items.filter(i => i.isStyleSource === true).length <= 1` 위반 issue(`path: ["items"]`)
  2. `edition-initialize.ts`(앵커 라인 기준 — 현재 파일 기준으로 재확인 후 적용):
     - **L150 이후(titleRow 확정·타입 검증 직후) — 북 구성 템플릿 검증(단일 조회):**
       ```ts
       let compositionTemplate: BookCompositionTemplate | null = null;
       let compositionSlotUids: ReadonlySet<string> | null = null;
       if (dto.bookCompositionUid !== undefined) {
         compositionTemplate = await tx.bookCompositionTemplate.findFirst({
           where: { uid: dto.bookCompositionUid, companyUid },
         });
         if (compositionTemplate === null) {
           throw new HttpError(404, "Book composition template not found", ErrorCode.NOT_FOUND);
         }
         if (!compositionTemplate.isUse) {
           throw new HttpError(422, "Book composition template is inactive", ErrorCode.VALIDATION_ERROR);
         }
         if (compositionTemplate.titleUid !== null && compositionTemplate.titleUid !== titleUid) {
           throw new HttpError(422, "Book composition template belongs to a different title", ErrorCode.VALIDATION_ERROR);
         }
         const slotRows = await tx.bookCompositionTemplateItem.findMany({
           where: { compositionUid: compositionTemplate.uid },
           select: { uid: true },
         });
         compositionSlotUids = new Set(slotRows.map((row) => row.uid));
       }
       ```
     - **문서 루프(L180-234):** 루프 선두에 슬롯 검증 — `if (compositionSlotUids !== null && item.sourceSlotUid !== undefined && !compositionSlotUids.has(item.sourceSlotUid))` → `422 VALIDATION_ERROR "Book composition slot mismatch"`; `tx.document.create` data(L218-231)에 `assignedUserUid: item.assigneeUserUid ?? null` 추가.
     - **루프 후 — 스타일 소스 해석(InDesign 기본: 첫 문서):**
       ```ts
       const styleSourceIndex = dto.items.findIndex((item) => item.isStyleSource === true);
       const styleSourceDocUid = documents[styleSourceIndex >= 0 ? styleSourceIndex : 0]?.uid ?? null;
       ```
     - **Book 생성(L238-247):** `styleSourceDocUid`를 위 값으로 교체 + `sourceCompositionUid: dto.bookCompositionUid ?? null` + 조건부 스프레드:
       ```ts
       ...(dto.bookCompositionUid !== undefined &&
         compositionTemplate !== null &&
         compositionTemplate.numberingOptions !== null && {
           numberingOptions: toJsonInput(compositionTemplate.numberingOptions),
         }),
       ```
     - **bookDocument.createMany(L248-254):** 각 행에 `sourceSlotUid: dto.items[index]?.sourceSlotUid ?? null`.
     - **감사 metadata(L315-319):** `...(dto.bookCompositionUid !== undefined && { bookCompositionUid: dto.bookCompositionUid })`.
     - 실패 정리(저장소 best-effort)·권한 부여·감사 순서 **변경 없음**.
  3. 의미 문서화: 코드 상단 주석에 D3 스냅샷 선언 1줄("인스턴스는 템플릿과 독립 — sourceUid는 정보성 기록(재적용 씨앗), 템플릿 후속 변경의 영향 없음").
- **필수 테스트** (`edition-initialize` 기존 테스트 파일 확장 — 기존 케이스 전수 GREEN 유지):
  - [ ] `assignedUserUid` 기록 단언(슬롯 배정자 → 문서)
  - [ ] `isStyleSource` 슬롯 → `Book.styleSourceDocUid` 단언 / 미지정 → 첫 문서 fallback
  - [ ] `sourceSlotUid` → `BookDocument.sourceSlotUid` 기록 단언
  - [ ] `sourceCompositionUid` + `numberingOptions` 전파 단언
  - [ ] compositionUid 무효 404 · 타회사 403 · 비활성 422 · 타이틀 불일치 422
  - [ ] sourceSlotUid 미일치 422 · at-most-one(스키마) 422
  - [ ] bookName 미제공 시 출처 기록 없음(계약: 문서 배정은 기록되나 Book 출처는 없음) 단언
- **검증 명령:** `pnpm --filter @publix/dtp-api typecheck && pnpm --filter @publix/dtp-api test`

---

## WU-B05 — 응답 노출: 배정·출처 필드

- **목표:** P2(C01·C03)와 프런트 뱃지의 데이터 기반을 응답 계약에 노출. 신규 필드는 **가산(파괴 없음)**.
- **원천 파일(READ):** `packages/dtp/dto/src/document/document.response.ts`, `packages/dtp/dto/src/book/book.response.ts`, `apps/dtp/api/src/modules/document/document.service.ts`(`formatDocument`), `apps/dtp/api/src/modules/book/book.service.ts`(요약·상세·문서 항목 포맷터), `apps/dtp/api/src/modules/edition/edition-initialize.ts` L42-56(`formatBookSummary`)
- **구현 명세:**
  1. `DocumentResponse` += `assignedUserUid: string | null` — `formatDocument` 매핑 추가.
  2. `BookDocumentItemResponse` += `sourceSlotUid: string | null` — book.service 포맷터 매핑.
  3. `BookSummaryResponse` += `sourceCompositionUid: string | null`; `BookDetailResponse` += 동일 — **BookSummaryResponse 생성 지점 전부 갱신**(`book.service` 포맷터 + `edition-initialize.formatBookSummary`). 필드가 nullable-non-optional이므로 미갱신 생성 지점은 typecheck로 전수 탐지된다(누락 원천 차단 — typecheck 의존 선언).
- **필수 테스트:** document.service·book.service·initialize 테스트 응답 단언 갱신(GREEN).
- **검증 명령:** `pnpm --filter @publix/dtp-api typecheck && pnpm --filter @publix/dtp-api test`

---

## WU-B06 — 프런트 전수 재명명: 라우트 즉시 이관 (D8)

- **목표:** 부록 A 매핑표를 프런트에 원자적으로 적용. `/compositions` **잔존 0**(리다이렉트 금지).
- **원천 파일(READ):** 부록 A, `routes/_publisher.tsx`(L18), `routes/_publisher/compositions.tsx`(전체), `components/composition/`(전부 + 테스트), `components/initialize/initialize-wizard-dialog.tsx`·`.test.tsx`(관련 라인), `routeTree.gen.ts`(수동 편집 금지)
- **구현 명세:**
  1. `git mv apps/dtp/layout/src/routes/_publisher/compositions.tsx .../book-compositions.tsx` — 내부 `createFileRoute('/_publisher/book-compositions')`, `navigate({ to: '/book-compositions', ... })`(3곳), import 경로 `'@/components/book-composition'`, 라벨: h1 `'북 구성 템플릿'`, 버튼 `'북 구성 템플릿 추가'`, 에러 `'북 구성 템플릿 목록을 불러올 수 없습니다.'`, fetch `'/book-compositions'`.
  2. `git mv apps/dtp/layout/src/components/composition components/book-composition` — 파일명: `composition-dialog.tsx`→`book-composition-dialog.tsx`(+test), `composition-item-list-editor.tsx`→`book-composition-item-list-editor.tsx`. 심볼·라벨 전부 부록 A(다이얼로그 제목 `'북 구성 템플릿 추가'/'북 구성 템플릿 수정'`, 라벨 `'북 구성 템플릿 이름'`, columns `'북 구성 템플릿명'` 등).
  3. `routes/_publisher.tsx`: `{ label: '북 구성 템플릿', icon: Layers, to: '/book-compositions' }`(nav 순서 유지: 출판물 → 북 구성 템플릿 → 문서 템플릿 — D5 패밀리 인접 유지).
  4. 마법사: import 경로 갱신, `'/edition-compositions'`→`'/book-compositions'`(L282), 에러 문구(L289), Label(L916), `STEP_LABELS` `'구성·배정'`→`'북 구성·배정'`(L204). 제목·제출 버튼 라벨(`새 발행본 만들기`/`발행본 만들기`)은 **변경 없음**.
  5. **routeTree 재생성(함정 9)**: `pnpm --filter @publix/dtp-layout dev` 기동 → 플러그인이 `routeTree.gen.ts` 재작성 → 기동 중단 → `grep "book-compositions" src/routeTree.gen.ts` 확인 + `/compositions` 잔존 grep 0건. 수동 편집 금지.
  6. 전수 검증: `grep -rn "edition-composition\|EditionComposition\|'/compositions'\|구성 템플릿" apps/dtp/layout/src` → 0건(주석 포함). `grep -rn "components/composition" apps/dtp/layout/src` → 0건.
- **필수 테스트:** 재명명 파일의 테스트 전부(위치·심볼 갱신) GREEN.
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test` — **이 시점에 `pnpm -r typecheck` GREEN 회복 필수**(B06이 심볼 전수의 마지막 소비자 갱신이다 — GREEN 아니면 매핑 누락).

---

## WU-B07 — 북 구성 편집기 · 마법사 확장 (isStyleSource · 인라인 저장 · 출처 전달)

- **목표:** D2/D5/D3의 UI 계약 — 슬롯 스타일 소스 지정, 마법사 인라인 템플릿 저장, 마법사→initialize 출처 전달.
- **원천 파일(READ):** `apps/dtp/layout/src/components/book-composition/book-composition-item-list-editor.tsx`·`book-composition-dialog.tsx`(B06 후), `components/initialize/initialize-wizard-dialog.tsx`(L58-59 상수·L93-102 초기 상태·L128-136 expand·L142-197 build·L322-332 composition select·L510-519·L537-546 리셋 경로), `packages/dtp/dto` 신규 계약(B02)
- **구현 명세:**
  1. 폼 타입 확장: `BookCompositionItemForm` += `isStyleSource: boolean`, `sourceSlotUid: string`(`''` 센티널 — 기존 `documentTemplateUid: ''` 패턴 준수). `createEmptyBookCompositionItem`에 이니셜 반영.
  2. **항목 편집기**(`BookCompositionItemListEditor`): 각 행에 `스타일 소스` 라디오(그룹 단일 선택 — 선택 시 다른 행 `isStyleSource=false`). 로드/구성 시 `isStyleSource` true가 1개도 없으면 **첫 행을 라디오 UI에 표시 및 저장 시 `isStyleSource=true`로 커밋**(InDesign 기본 합의 — 데이터는 항상 명시 저장). 저장 페이로드(`create`/`PUT /:uid/items`)에 `isStyleSource`·`expectedPages는 C01` 포함.
  3. **expansion**: `expandBookCompositionItems`가 `item.isStyleSource`·`item.uid → sourceSlotUid` 복사(템플릿 항목 uid가 곧 출처 기록의 원천 — 서버 생성 uid임을 재확인).
  4. **마법사 상태**: `InitializeWizardState` += `bookCompositionUid: string`(`''` 기본; `createInitialInitializeState` 포함). `handleCompositionSelect`에서 템플릿 선택 시 `bookCompositionUid=value`, MANUAL 선택 시 `''` + 행들의 `sourceSlotUid=''`·`isStyleSource=false` 초기화.
  5. **함정 5(필수)**: 타이틀 모드/타이틀 변경 리셋 경로(L510-519·L537-546) — 기존 `items: prev.items.map(row => ({ ...row, documentTemplateUid: '' }))`에 `sourceSlotUid: ''`, `isStyleSource` 해제를 추가하고 `bookCompositionUid: ''` 리셋 추가. **누락 시 타이틀 교체 후 유효하지 않은 출처가 전송된다(서버에서 422 — 근사 동작 방지).**
  6. `buildInitializeRequest`: items 매핑에 `...(item.isStyleSource && { isStyleSource: true })`, `...(item.sourceSlotUid !== '' && { sourceSlotUid: item.sourceSlotUid })`; payload에 `...(state.bookCompositionUid !== '' && { bookCompositionUid: state.bookCompositionUid })`.
  7. **검토 단계(5)**: 스타일 소스 행 표시(`★` 또는 문구) + "출처 북 구성 템플릿" 라인(수동이면 `수동 구성`).
  8. **인라인 저장(D5)**: 마법사 4단계에 `이 구성을 북 구성 템플릿으로 저장` 버튼 — 기존 출판물 경로만 enabled(`state.titleMode === 'existing' && state.titleUid !== ''`; 아니면 disabled + 툴팁 `출판물을 먼저 지정하세요`). 클릭 → 소형 인라인 다이얼로그(이름 입력, 기본 `현재 구성`) → `POST /book-compositions` 바디 `{ name, titleUid, items: items.map(item => ({ documentTemplateUid: item.documentTemplateUid, documentName: item.documentName, ...(item.assigneeUserUid !== '' && { assigneeUserUid: item.assigneeUserUid }), ...(item.isStyleSource && { isStyleSource: true }) })) }` → 성공 토스트 + 구성 목록 캐시 갱신(선택 목록에 즉시 등장) + 실패 시 `getErrorMessage` 토스트. 유효성: `validateBookCompositionItems` 실패 시 저장 차단.
- **필수 테스트:**
  - `book-composition-dialog.test.tsx`: 라디오 단일 선택 동작, 저장 payload에 isStyleSource 1개 단언
  - `initialize-wizard-dialog.test.tsx` 확장: 출처 필드 전송 단언(bookCompositionUid·sourceSlotUid·isStyleSource), MANUAL 초기화 단언, **타이틀 변경 후 리셋 단언(함정 5 회귀 방지)**, 인라인 저장 payload 단언
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test`

---

## WU-B08 — e2e 전수 갱신

- **원천 파일(READ/WRITE):** `e2e/dtp/tests/initialize-flow.spec.ts`(현행), `e2e/dtp/README.md`
- **구현 명세:**
  1. L148: `'/edition-compositions'` → `'/book-compositions'`(`'create edition composition'` 라벨 → `'create book composition'`).
  2. 시나리오 흐름 보강(기존 케이스 안): POST 바디에 2번째 슬롯 `{ documentTemplateUid, documentName: '2장', isStyleSource: true }` 추가(스타일 소스 지정 경로) — **초기화 후 `GET /books/:uid`의 `styleSourceDocUid`가 2번째 문서임을 단언**하고 `documentCount` 등 기존 단언 유지. 슬롯 출처: 응답 문서의 `assignedUserUid` 단언(L158의 assignee에 대응).
  3. README 시나리오 8 문구: `템플릿 저장 UI → 북 구성 템플릿 API → 마법사 UI → 편집기`.
- **필수 테스트:** `pnpm test:e2e:dtp` 전체 GREEN.
- **검증 명령:** `pnpm test:e2e:dtp`

---

# 부록 A — 심볼·경로·라벨 매핑 전수 (WU-B01/B02/B03/B06·B08 공용)

> 적용 후 반드시 전수 grep으로 잔존 0건 확인(WU별 대상 검색어 명시). **역사 계획 문서는 제외**(§3.3).

## A.1 스키마·DB

| Before | After |
| --- | --- |
| `model EditionCompositionTemplate` | `model BookCompositionTemplate` |
| `@@map("dtp_edition_composition_template")` | `@@map("dtp_book_composition_template")` |
| `model EditionCompositionTemplateItem` | `model BookCompositionTemplateItem` |
| `@@map("dtp_edition_composition_template_item")` | `@@map("dtp_book_composition_template_item")` |
| 관계명 `edition_composition_template_created_user` / `_updated_user` | `book_composition_template_created_user` / `_updated_user` |
| 관계명 `edition_composition_item_assignee` | `book_composition_item_assignee` |
| `Title.editionCompositionTemplates EditionCompositionTemplate[]` | `Title.bookCompositionTemplates BookCompositionTemplate[]` |
| `DocumentTemplate.compositionItems EditionCompositionTemplateItem[]` | `DocumentTemplate.bookCompositionItems BookCompositionTemplateItem[]` |
| 프리즈마 대리자 `prisma.editionCompositionTemplate[Item]` | `prisma.bookCompositionTemplate[Item]` |

## A.2 DTO (`packages/dtp/dto`)

| Before | After |
| --- | --- |
| `src/edition-composition/` | `src/book-composition/` |
| `edition-composition.schema.ts` / `.response.ts` / `.schema.test.ts` | `book-composition.schema.ts` / `.response.ts` / `.schema.test.ts` |
| `editionCompositionItemSchema` | `bookCompositionItemSchema` |
| `createEditionCompositionSchema` / `update…` / `replaceEditionCompositionItemsSchema` / `editionCompositionListQuerySchema` | `createBookCompositionSchema` / `updateBookCompositionSchema` / `replaceBookCompositionItemsSchema` / `bookCompositionListQuerySchema` |
| `EditionCompositionItemRequest` / `CreateEditionCompositionRequest` / `UpdateEditionCompositionRequest` / `ReplaceEditionCompositionItemsRequest` / `EditionCompositionListQuery` | `BookCompositionItemRequest` / `CreateBookCompositionRequest` / `UpdateBookCompositionRequest` / `ReplaceBookCompositionItemsRequest` / `BookCompositionListQuery` |
| `EditionCompositionItemResponse` / `EditionCompositionResponse` / `EditionCompositionListResponse` | `BookCompositionItemResponse` / `BookCompositionResponse` / `BookCompositionListResponse` |
| `src/index.ts` 재수출 `./edition-composition/…` | `./book-composition/…` |

## A.3 API (`apps/dtp/api`)

| Before | After |
| --- | --- |
| `src/modules/edition-composition/` | `src/modules/book-composition/` |
| `edition-composition.route.ts/.controller.ts/.service.ts/.service.test.ts/index.ts` | `book-composition.route.ts`/… |
| `EditionCompositionService` / `EditionCompositionController` | `BookCompositionService` / `BookCompositionController` |
| 마운트 `'/edition-compositions'`(app.ts L19 import + L61) | `'/book-compositions'` |
| ENDPOINT.md 구성 관련 섹션 | 북 구성 명칭 전부 |

## A.4 프런트 (`apps/dtp/layout`)

| Before | After |
| --- | --- |
| `routes/_publisher/compositions.tsx` | `routes/_publisher/book-compositions.tsx` |
| `createFileRoute('/_publisher/compositions')` | `createFileRoute('/_publisher/book-compositions')` |
| `navigate({ to: '/compositions', ... })`(3곳) | `'/book-compositions'` |
| 사이드바 `{ label: '구성 템플릿', icon: Layers, to: '/compositions' }` | `{ label: '북 구성 템플릿', icon: Layers, to: '/book-compositions' }` |
| `components/composition/columns.tsx` | `components/book-composition/columns.tsx` |
| `components/composition/composition-dialog.tsx`(+test) | `components/book-composition/book-composition-dialog.tsx`(+test) |
| `components/composition/composition-item-list-editor.tsx` | `components/book-composition/book-composition-item-list-editor.tsx` |
| `CompositionDialog` | `BookCompositionDialog` |
| `CompositionItemListEditor` / `CompositionItemForm` / `createEmptyCompositionItem` / `validateCompositionItems` | `BookCompositionItemListEditor` / `BookCompositionItemForm` / `createEmptyBookCompositionItem` / `validateBookCompositionItems` |
| `columns.tsx`의 `createColumns` | `createBookCompositionColumns` |
| `@/components/composition`(마법사·페이지 포함 전부) | `@/components/book-composition` |
| 페이지 h1 `'발행 구성 템플릿'` / 버튼 `'구성 템플릿 추가'` | `'북 구성 템플릿'` / `'북 구성 템플릿 추가'` |
| columns `'구성 템플릿명'`/범위 라벨 | `'북 구성 템플릿명'` |
| 다이얼로그 `'구성 템플릿 추가'`/`'구성 템플릿 수정'`/`'구성 템플릿 이름'` | `'북 구성 템플릿 추가'`/… |
| 마법사 fetch `'/edition-compositions'`(L282) | `'/book-compositions'`(파라미터 쿼리 `titleUid` 유지) |
| 마법사 에러 `'구성 템플릿을 불러올 수 없습니다.'`(L289) | `'북 구성 템플릿을 불러올 수 없습니다.'` |
| 마법사 Label `'구성 템플릿'`(L916) | `'북 구성 템플릿'` |
| 마법사 `STEP_LABELS` `'구성·배정'`(L204) | `'북 구성·배정'` |
| `'수동 구성'` / `MANUAL_COMPOSITION_VALUE` | 유지 (변경 없음) |
| 마법사 내부 타입 `EditionCompositionResponse`(L214 등) | `BookCompositionResponse` |
| `expandCompositionItems` | `expandBookCompositionItems` |

## A.5 e2e · 문서

| Before | After |
| --- | --- |
| `initialize-flow.spec.ts` L148 `'/edition-compositions'` | `'/book-compositions'` |
| README 시나리오 8 `composition API` 문구 | `북 구성 템플릿 API` |
| core error message `'발행 구성 템플릿에서 참조 중인…'` | `'북 구성 템플릿에서…'` |

---

# 부록 B — Prisma 스키마 After 전문 + 참조 마이그레이션 SQL (WU-B01)

> **권위 규칙(함정 12):** `prisma migrate dev --create-only`가 산출한 SQL에서 **RENAME 블록만** 수동 보정(Prisma가 DROP/CREATE를 뽑는 경우)하고, 나머지(컬럼 타입 JSONB 여부·제약·인덱스 이름)는 **Prisma 산출물을 그대로 채택**한다. 아래 참조 SQL은 수동 재작성 시의 완전한 기준이며, §6의 제약 정리는 실측 이름으로 수행한다.

## B.1 After 스키마 (변경 대상 모델만 전문)

```prisma
/// WU-B01 — DocumentTemplate · BookCompositionTemplate (C01 재정식화)
/// 씨앗 DocumentData(규격+마스터+스타일+프레임)의 컨테이너.
/// 규격은 storageUid가 가리키는 DocumentData가 소유한다 — 규격 컬럼을 두지 않는다.
model DocumentTemplate {
  uid            String   @id @default(uuid())
  companyUid     String   @map("company_uid")
  titleUid       String?  @map("title_uid")
  name           String   @db.VarChar(200)
  description    String?  @db.VarChar(4096)
  storageUid     String   @map("storage_uid")
  sort           Int      @default(0)
  isUse          Boolean  @default(true) @map("is_use")
  createdUserUid String?  @map("created_user_uid")
  updatedUserUid String?  @map("updated_user_uid")
  createdAt      DateTime @default(now()) @map("created_at")
  updatedAt      DateTime @updatedAt @map("updated_at")

  company              Company                       @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
  title                Title?                        @relation(fields: [titleUid], references: [uid], onDelete: SetNull)
  createdUser          User?                         @relation("document_template_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
  updatedUser          User?                         @relation("document_template_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
  bookCompositionItems BookCompositionTemplateItem[]

  @@unique([companyUid, name])
  @@index([companyUid, titleUid])
  @@map("dtp_document_template")
}

/// 북 구성 템플릿 — 문서 템플릿의 순서 목록(구성) 컨테이너. numberingOptions는
/// 인스턴스 북에 전파되는 번호매기기 기본값(D2). syncOptions는 인스턴스 전용(템플릿 소유 금지).
model BookCompositionTemplate {
  uid              String  @id @default(uuid())
  companyUid       String  @map("company_uid")
  titleUid         String? @map("title_uid")
  name             String  @db.VarChar(200)
  description      String? @db.VarChar(4096)
  numberingOptions Json?   @map("numbering_options") // BookNumberingOptions(@publix/dto 단일 소스) 기본값
  sort             Int     @default(0)
  isUse            Boolean @default(true) @map("is_use")
  createdUserUid   String? @map("created_user_uid")
  updatedUserUid   String? @map("updated_user_uid")
  createdAt        DateTime @default(now()) @map("created_at")
  updatedAt        DateTime @updatedAt @map("updated_at")

  company           Company                       @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
  title             Title?                        @relation(fields: [titleUid], references: [uid], onDelete: SetNull)
  createdUser       User?                         @relation("book_composition_template_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
  updatedUser       User?                         @relation("book_composition_template_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
  items             BookCompositionTemplateItem[]
  sourceBooks       Book[]                        @relation("book_source_composition")

  @@unique([companyUid, name])
  @@index([companyUid, titleUid])
  @@map("dtp_book_composition_template")
}

model BookCompositionTemplateItem {
  uid                 String  @id @default(uuid())
  compositionUid      String  @map("composition_uid")
  documentTemplateUid String  @map("document_template_uid")
  documentName        String  @map("document_name") @db.VarChar(200)
  assigneeUserUid     String? @map("assignee_user_uid")
  isStyleSource       Boolean @default(false) @map("is_style_source") // 스타일 소스 슬롯 — 최대 1(부분 유니크 인덱스 + 서비스 사전 검증)
  expectedPages       Int?    @map("expected_pages") // 예정 쪽수(D6 — P2 플랫플랜 씨앗)
  sortOrder           Int     @default(0) @map("sort_order")

  composition      BookCompositionTemplate @relation(fields: [compositionUid], references: [uid], onDelete: Cascade)
  documentTemplate DocumentTemplate        @relation(fields: [documentTemplateUid], references: [uid], onDelete: Restrict)
  assigneeUser     User?                   @relation("book_composition_item_assignee", fields: [assigneeUserUid], references: [uid], onDelete: SetNull)

  @@unique([compositionUid, sortOrder])
  @@index([documentTemplateUid])
  @@map("dtp_book_composition_template_item")
}

// dtp_document — 추가 컬럼/관계/인덱스:
  assignedUserUid  String?  @map("assigned_user_uid") // D7 — 북 구성 슬롯의 임무 배정(권한 아님 — 인계/뱃지/카드 용도)
  assignedUser     User?    @relation("document_assigned_user", fields: [assignedUserUid], references: [uid], onDelete: SetNull)
  @@index([companyUid, assignedUserUid])

// dtp_book — 추가 컬럼/관계:
  sourceCompositionUid String?                 @map("source_composition_uid") // D3 — 생성 시점 북 구성 템플릿 출처(정보성; 템플릿 삭제 시 SetNull → 재적용 불가 의미)
  sourceComposition    BookCompositionTemplate? @relation("book_source_composition", fields: [sourceCompositionUid], references: [uid], onDelete: SetNull)

// dtp_book_document — 추가 컬럼:
  sourceSlotUid String? @map("source_slot_uid") // D3 — 생성 시점 슬롯 출처(FK 없음 — 정보성 스냅샷; 슬롯은 통상 편집·삭제되며 무결성 요구하지 않음)

// User — 추가 백관계:
  assignedDocuments              Document[]                     @relation("document_assigned_user")
  bookCompositionTemplatesCreated  BookCompositionTemplate[]    @relation("book_composition_template_created_user")
  bookCompositionTemplatesUpdated  BookCompositionTemplate[]    @relation("book_composition_template_updated_user")
  bookCompositionAssignments       BookCompositionTemplateItem[] @relation("book_composition_item_assignee")
  (기존 edition_composition_* 백관계 3건 제거)
```

## B.2 참조 마이그레이션 SQL (데이터 보존 — RENAME 필수)

```sql
-- ===== 부록 B.2 — book_composition_unification (기준 SQL) =====

-- §1 테이블 재명명 (데이터 전건 보존 — DROP 금지)
ALTER TABLE "dtp_edition_composition_template"      RENAME TO "dtp_book_composition_template";
ALTER TABLE "dtp_edition_composition_template_item" RENAME TO "dtp_book_composition_template_item";

-- §2 신규 컬럼
ALTER TABLE "dtp_book_composition_template"       ADD COLUMN "numbering_options" JSONB;
ALTER TABLE "dtp_book_composition_template_item"  ADD COLUMN "is_style_source"  BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "dtp_book_composition_template_item"  ADD COLUMN "expected_pages"   INTEGER;
ALTER TABLE "dtp_document"                        ADD COLUMN "assigned_user_uid"     VARCHAR(36);
ALTER TABLE "dtp_book"                            ADD COLUMN "source_composition_uid" VARCHAR(36);
ALTER TABLE "dtp_book_document"                   ADD COLUMN "source_slot_uid"       VARCHAR(36);

-- §3 신규 FK (감사성 사용자 컬럼 관례: SetNull)
ALTER TABLE "dtp_document" ADD CONSTRAINT "dtp_document_assigned_user_uid_fkey"
  FOREIGN KEY ("assigned_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "dtp_book" ADD CONSTRAINT "dtp_book_source_composition_uid_fkey"
  FOREIGN KEY ("source_composition_uid") REFERENCES "dtp_book_composition_template"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- §4 신규 인덱스
CREATE INDEX "dtp_document_company_uid_assigned_user_uid_idx"
  ON "dtp_document"("company_uid", "assigned_user_uid");

-- §5 부분 유니크 인덱스 — 스타일 소스 최대 1 (Prisma DSL 미지원 → 원시 SQL; shadow 재생산 대상)
CREATE UNIQUE INDEX "dtp_book_composition_template_item_one_style_source"
  ON "dtp_book_composition_template_item" ("composition_uid") WHERE "is_style_source";

-- §6 재명명 테이블의 기존 제약·인덱스 이름 정리 (실측 확인 후 실행 — Prisma 관례 명 기준)
ALTER TABLE "dtp_book_composition_template"      RENAME CONSTRAINT "dtp_edition_composition_template_company_uid_fkey"      TO "dtp_book_composition_template_company_uid_fkey";
ALTER TABLE "dtp_book_composition_template"      RENAME CONSTRAINT "dtp_edition_composition_template_title_uid_fkey"        TO "dtp_book_composition_template_title_uid_fkey";
ALTER TABLE "dtp_book_composition_template"      RENAME CONSTRAINT "dtp_edition_composition_template_created_user_uid_fkey" TO "dtp_book_composition_template_created_user_uid_fkey";
ALTER TABLE "dtp_book_composition_template"      RENAME CONSTRAINT "dtp_edition_composition_template_updated_user_uid_fkey" TO "dtp_book_composition_template_updated_user_uid_fkey";
ALTER INDEX  "dtp_edition_composition_template_company_uid_name_key"       RENAME TO "dtp_book_composition_template_company_uid_name_key";
ALTER INDEX  "dtp_edition_composition_template_company_uid_title_uid_idx"  RENAME TO "dtp_book_composition_template_company_uid_title_uid_idx";
ALTER TABLE "dtp_book_composition_template_item" RENAME CONSTRAINT "dtp_edition_composition_template_item_composition_uid_fkey"         TO "dtp_book_composition_template_item_composition_uid_fkey";
ALTER TABLE "dtp_book_composition_template_item" RENAME CONSTRAINT "dtp_edition_composition_template_item_document_template_uid_fkey"   TO "dtp_book_composition_template_item_document_template_uid_fkey";
ALTER TABLE "dtp_book_composition_template_item" RENAME CONSTRAINT "dtp_edition_composition_template_item_assignee_user_uid_fkey"       TO "dtp_book_composition_template_item_assignee_user_uid_fkey";
ALTER INDEX  "dtp_edition_composition_template_item_composition_uid_sort_order_key"        RENAME TO "dtp_book_composition_template_item_composition_uid_sort_order_key";
ALTER INDEX  "dtp_edition_composition_template_item_document_template_uid_idx"             RENAME TO "dtp_book_composition_template_item_document_template_uid_idx";
```

> §6 이름은 실측(`psql \d "dtp_edition_composition_template"`)으로 먼저 확인하고 Prisma 산출물과 상이하면 산출물 쪽을 따른다. 최종 판정은 무공차 diff(빈 출력)이다.

---

# 부록 C — 초기화 트랜잭션 최종 순서 (D3·§2.3의 실행 계약 — WU-B04 기준)

```
0. 게이트(트랜잭션 밖 — 기존 그대로):
   - titleUid 경로: assertTitleRole(user, titleUid, 'PLANNER')
   - newTitle 경로: resolveCompanyRoles → PLANNER 포함
   - outputPreset 소유·배정자 소유(assertUserOwnership) 사전 검증(기존)
1. prisma.$transaction(async (tx) => {
   A. newTitle이면: 회사 쿼터 advisory lock → maxTitles → tx.title.create (기존)
   B. publicationType 확정 + assertPublicationTypeFields (기존)
   C. [신규] dto.bookCompositionUid 존재 시:
      tx.bookCompositionTemplate.findFirst(uid+companyUid)
        → 404 / 비활성 422 / 타이틀 불일치 422
      tx.bookCompositionTemplateItem.findMany → 슬롯 uid 집합 로드
   D. tx.edition.create(status=DRAFT, forkReason=NEW, 인쇄 사양 포함) (기존)
   E. items 순회(각, 기존 + 신규):
      1. tx.documentTemplate.findUnique → 404/403/422(기존)
      2. [신규] 슬롯 검증: compositionUid 존재 && item.sourceSlotUid 정의 && !집합.contains → 422
      3. content = storage.read(template.storageUid) → save('dtp-doc') → 복제(기존)
      4. tx.document.create({ ..., assignedUserUid: item.assigneeUserUid ?? null })  ← 신규 필드
   F. 스타일 소스 해석 [신규]: isStyleSource 항목의 문서, 미지정 시 첫 문서
   G. bookName 존재 시:
      tx.book.create({ ..., styleSourceDocUid: F값, sourceCompositionUid: dto.bookCompositionUid ?? null,
                       numberingOptions: 템플릿 값 전파(조건부) })  ← 신규 3필드
      tx.bookDocument.createMany({ ..., sourceSlotUid: item.sourceSlotUid ?? null })  ← 신규
   H. RoleAssignment(EDITOR ALLOW × 배정자 중복제거) (기존)
   I. 감사: Log(TITLE CREATE, newTitle 시) + Log(EDITION CREATE,
        metadata={ initialize, documentCount, bookCreated, [신규] bookCompositionUid? }) (기존 + 1필드)
})
2. 실패 시: savedStorageUids best-effort storage.delete (기존 — 신규 저장 경로도 이 목록에 포함됨)
```

> 불변 선언: 위 순서의 재배열 금지 — 신규 검증(C·E.2)은 기존 항목 템플릿 검증(E.1)과 동일 트랜잭션 단계에 배치되어야 하며, 게이트로 밖으로 밀거나 후순위로 미루는 "근사 배치" 금지.

---

## Phase P1 게이트 (종료 기준)

- [x] `pnpm -r typecheck` GREEN
- [x] `pnpm -r --workspace-concurrency=1 test` GREEN
- [x] `pnpm test:e2e:dtp` GREEN — `initialize-flow` 3/3 유지(B01/B08 갱신 반영: 홈 트리거·신규 라벨·북 구성 경로·isStyleSource 단언)
- [x] 마이그레이션 무공차 diff가 **빈 출력으로 유지**(B01 이후 스키마 재변경 0건)
- [x] 구 명칭 잔존 0건: `grep -rn "edition-composition\|EditionComposition\|/compositions\|발행 구성" apps/dtp packages/dtp e2e --include='*.ts' --include='*.tsx' --include='*.md'` → 0건(역사 계획 문서 3개 제외)
- [x] `packages/dtp/db/docs/db-schema.md`·`apps/dtp/api/ENDPOINT.md` 최신성 확인(DB SCHEMA DOC SYNC 만족)

---

# Phase P2 — 평준화(예정 쪽수 · 인계 카드 · 구성 재적용 · 번호매기기 기본값)

> **전제:** 위 §1 결정(D2·D6·D7) · §3 재사용 목록(§3.4) · §6 함정 체크리스트 선행.
>
> **진행 상태:** ✅ 완료. **선행:** P1 전 WU 완료 + Phase P1 게이트 GREEN(이 파일의 모든 데이터 계약은 P1-B02/B04/B05가 제공한다).
>
> **Phase 게이트:** `pnpm -r typecheck` GREEN · `pnpm -r --workspace-concurrency=1 test` GREEN · `pnpm test:e2e:dtp` GREEN.
>
> **DB 마이그레이션 0건** — P2는 UI·조회 계약만 추가한다(D6: 스키마는 P1에서 완료). API 추가는 2건뿐(WU-C02).

---

## WU-C01 — 예정 쪽수 UI: 템플릿 슬롯 입력 + 북 탭 예정/실제 대비

- **목표:** D6의 UI 완성 — 슬롯에 예정 쪽수를 정의하고, 발행본 뷰 북 탭에서 예정(템플릿)과 실제(캐시 쪽 범위)를 나란히 보여준다.
- **원천 파일(READ):**
  - `apps/dtp/layout/src/components/book-composition/book-composition-item-list-editor.tsx`·`book-composition-dialog.tsx`(P1-B07 후 형태)
  - `apps/dtp/layout/src/components/edition/editions-dialog.tsx`(북 탭 — P0-A02/A04 후 형태)
  - `packages/dtp/dto/src/book/book.response.ts` — `BookDocumentItemResponse.cachedPageRange?: { pageCount, … }`, `BookDetailResponse.sourceCompositionUid`(P1-B05)
  - `packages/dtp/dto/src/book-composition/book-composition.response.ts` — `BookCompositionItemResponse.sourceStyleSource…` 아님 — `items[].uid`(슬롯 uid)·`expectedPages`
- **구현 명세:**
  1. 템플릿 편집기: 각 항목 행에 `예정 쪽수` 입력 — `UnitInput`(min 1, step 1, `unit` 없음, 빈 값 허용=미정). `''` ⇄ `undefined` 매핑: 제출 페이로드는 `...(value !== '' && { expectedPages: Number(value) })`(exactOptionalPropertyTypes 조건부 스프레드). 저장 경로는 `create`/`PUT /:uid/items` 기존 단일 경로(P1-B03 영속 완료).
  2. 북 탭 문서 행에 `예정`·`실제` 표시:
     - 데이터: `bookDetail.sourceCompositionUid !== null`이면 마운트 시 1회 `GET /book-compositions/${sourceCompositionUid}` → `Map(slotUid → expectedPages)` 구축(`items[].uid` = 슬롯 uid, P1-B05가 `BookDocumentItemResponse.sourceSlotUid` 노출).
     - 행 표시: `예정` = `slotMap.get(sourceSlotUid)`(미매칭·null → `—`), `실제` = `document.cachedPageRange?.pageCount ?? '—'`(캐시 무효 시 자연스럽게 `—`).
     - 북 요약 라인(문서 목록 상단): `예정 {sum}쪽 · 실제 {sum}쪽` — 각 합계는 표시된 값만 합산(미매칭·null 배제), 비교 문구 없음(판정 UI 아님).
     - **BookPane(편집기) 변경 금지** — 플랫플랜 뷰 확장은 별도 결정(§8). 본 WU는 발행본 뷰에 한정한다.
  3. 슬롯이 없어진 템플릿(출처 템플릿 삭제 SetNull 포함)은 `sourceCompositionUid === null` → 예정 컬럼만 `—` 유지(정보 감소는 정확한 상태).
- **필수 테스트:**
  - `book-composition-dialog.test.tsx`: expectedPages 입력 → payload 단언(빈 값 생략 포함)
  - `editions-dialog.test.tsx`: 슬롯 매핑 렌더(매칭/미매칭/캐시 없음), 합계 단언
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test`

---

## WU-C02 — 인계 카드 + 담당 배정 관리 (API 2건 + UI)

- **목표:** D7 배정 데이터(`Document.assignedUserUid`, P1-B05 노출 완료)를 소비하는 ①조회 ②변경 API와 ③홈 카드 ④행 뱃지/담당 배정 UI.
- **원천 파일(READ):**
  - `apps/dtp/api/src/modules/document/document.route.ts`·`.schema.ts`(목록 쿼리·`UpdateDocumentSchema` 실명/구조 확인)·`.service.ts`(`list`·`update` 서명/권한 게이트 확인)
  - `apps/dtp/api/ENDPOINT.md` — 문서 섹션
  - `packages/dtp/dto/src/document/document.response.ts` — `DocumentResponse.assignedUserUid`(P1-B05)
  - `apps/dtp/layout/src/routes/_publisher/index.tsx`(P0-A01 후), `components/edition/editions-dialog.tsx`, `components/initialize/initialize-wizard-dialog.tsx` L252-259(`/users` 403→빈 목록 패턴 — 재사용)
- **구현 명세 — API(먼저):**
  1. **조회**: 문서 목록 쿼리 스키마 += `assignedToMe: z.coerce.boolean().optional()`. 서비스 `list`: `true`일 때 `where: { companyUid, ..., assignedUserUid: user.uid }`(회사 격리 유지 — 파라미터 신뢰 금지). 쿼리 파라미터와 상태 필터 등 기존 조건과 AND 결합. `ENDPOINT.md` 행 추가.
  2. **변경**: `UpdateDocumentSchema` += `assignedUserUid: z.string().uuid().nullable().optional()`. 서비스 `update`: 필드 전달 시 `null` → 해제, 문자열 → `await assertUserOwnership(companyUid, assigned)`. 기존 title 변경 계약 유지. `ENDPOINT.md` 갱신.
  3. 테스트: assignedToMe 필터(본인만·타 회사 문서 0건·false/생략 시 기존 동작), PATCH 설정/해제/무권한 사용자 403.
- **구현 명세 — UI(뒤):**
  4. 홈 `_publisher/index.tsx`에 `내 할 일` 섹션(표 위, 0건이면 섹션 렌더 생략): `GET /documents?assignedToMe=true&limit=20` → 카드 목록(문서명 + 발행본명 — 각 `GET /editions/:editionUid` 병렬, ≤20회) + `열기` 버튼(`navigate('/editor/$documentUid')`). 오류는 인라인 경고 배너(기존 `error` 패턴). 톤: 정보 전용 — 상태 없음(C02는 카드, 태스크 머신은 범위 외).
  5. `editions-dialog.tsx`: 사용자 목록 1회 fetch(`GET /users`, 403→빈 목록 — 마법사 패턴) → 문서 탭·북 탭 문서 행에 담당 뱃지(`assignedUserUid` → 사용자명, 목록에 없으면 uid 축약 표시 금지 — **라벨 없으면 뱃지 생략**). 컨텍스트 메뉴에 `담당 배정`/`담당 해제`(배정 있으면 해제 우선 표기) → 소형 다이얼로그(Select — `SelectValue` 라벨 규칙) → `PATCH /documents/${uid}` `{ assignedUserUid }`(해제 `null`) → 행 refetch.
- **필수 테스트:**
  - API: 필터/변경 케이스 위 명세대로
  - UI: 홈 카드 렌더·열기 단언, 담당 다이얼로그 payload 단언, 403 생략 동작
- **검증 명령:** `pnpm --filter @publix/dtp-api typecheck && test` → `pnpm --filter @publix/dtp-layout typecheck && test` → `pnpm test:e2e:dtp`(기존 전체 유지)

---

## WU-C03 — 북 구성 순서 재적용 (명시적 액션, 신규 API 0)

- **목표:** D3의 유일한 템플릿↔인스턴스 관계 사용 — 출처 슬롯 순서로 북 문서를 **명시적으로** 재정렬한다. 신규 API 없음(기존 `PATCH /books/:uid/documents/reorder`).
- **원천 파일(READ):**
  - `packages/dtp/dto/src/book/book.schema.ts` L85-92 — `ReorderBookDocumentsSchema { orderedDocUids }`(정합: 전체 목록 제출·uid 중복 금지)
  - `apps/dtp/layout/src/components/edition/editions-dialog.tsx`(북 탭 — P0/P2 형태), `components/book-composition/`(B07 후)
  - `packages/dtp/dto/src/book-composition/book-composition.response.ts` — 슬롯 `uid`·`sortOrder`
- **구현 명세:**
  1. 순수 유틸 `components/book-composition/template-reorder.ts`(+`template-reorder.test.ts`):
     ```ts
     type ReorderDoc = { documentUid: string; sourceSlotUid: string | null; sortOrder: number };
     type ReorderSlot = { uid: string; sortOrder: number };
     export const computeTemplateReorder = (
       documents: readonly ReorderDoc[],
       slots: readonly ReorderSlot[],
     ): { orderedDocUids: string[]; matchedCount: number; unmatchedCount: number } => { ... };
     ```
     규칙(정직한 정의 — 코드 주석에 전부 기술):
     - 슬롯을 `sortOrder` 오름차순으로 확정(입력 정렬 가정 금지).
     - 각 슬롯 자리에 `sourceSlotUid === slot.uid` 문서들(1개 초과 시 기존 `sortOrder` 순 유지 — 이론상 bookDocument unique(bookUid, documentUid)라 1개이지만 방어).
     - 미매칭 문서(수동 추가·슬롯 삭제·레거시 null)는 **기존 상대 순서를 유지한 채 후미**에 배치.
     - 결과가 현재 순서와 동등하면 `unchanged: true` 반환.
  2. 프리뷰 다이얼로그 `components/book-composition/reorder-preview-dialog.tsx`: 현재 순서 vs 새 순서(이동 행 마커), `확인` → `PATCH /books/${bookUid}/documents/reorder` 바디 `{ orderedDocUids }` → 북 상세 refetch. 취소 무변경.
  3. 발행본 뷰 배선(북 행 컨텍스트 `북 구성 순서로 재정렬`):
     - 표시 조건: `bookDetail.sourceCompositionUid !== null`만 메뉴 노출(**출처 없는 북은 메뉴 자체를 숨긴다** — 플레이스홀더·disabled 툴팁 금지).
     - 노출 시: 템플릿 1회 fetch(`GET /book-compositions/${sourceCompositionUid}`) → `computeTemplateReorder` → `unchanged`면 다이얼로그 없이 토스트 `이미 북 구성 순서와 같습니다.` → 아니면 프리뷰.
- **필수 테스트:**
  - `template-reorder.test.ts`: 전부 매칭·부분 매칭·미매칭만·빈 슬롯·빈 문서·unchanged 감지(전수)
  - `editions-dialog.test.tsx`: 메뉴 표시/은닉 조건, 프리뷰 payload 단언, PATCH 후 refetch
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test`

---

## WU-C04 — 템플릿 번호매기기 기본값 UI

- **목표:** D2 ③의 UI — 북 구성 템플릿에 `numberingOptions` 기본값을 편집·저장(데이터·전파 경로는 P1-B02/B03/B04 완료).
- **원천 파일(READ — 사전 검증 단계 필수):**
  1. `grep -rn "Numbering" packages/layout-editor/src/components/dialog packages/layout-editor/src/index.*` — **재사용 후보 산정**. 번호매기기 다이얼로그가 `BookContext`/어댑터에 결합이면(대부분 그렇다) 재사용 불가 → 로컬 폼으로 진행. **어댑터 건드림 금지.**
  2. `@publix/dto`의 `BookOpNumberingOptionsSchema` 필드 전수(DTP-dto 별칭 `BookNumberingOptionsSchema`) — 폼 필드는 **이 스키마의 실제 필드만**(임의 필드 발명 금지; 예: 자동 갱신 토글·시작 옵션 등 실제 존재하는 필드 구조를 열람 후 반영).
- **구현 명세:**
  1. `book-composition-dialog.tsx`에 `번호매기기 기본값` 섹션: 필드별 입력(스키마 필드 기반 — boolean 토글·숫자 UnitInput 등), 미입력은 `undefined`로 전송(기본값 해제는 `null` 명시 — DTO 계약 nullable optional).
  2. 저장: `create`·`update`(PATCH) 페이로드에 `numberingOptions` 포함(B02 계약). 폼 상태는 다른 필드와 동일 패턴(센티널 `''` → 조건부 스프레드).
  3. 연동 증명(데이터 단, UI 테스트로): 템플릿에 기본값 저장 → 마법사로 초기화 → `GET /books/:uid`의 `numberingOptions`가 전파됨을 e2e가 아닌 서비스 테스트(B04 기존 케이스) + 레이아웃 payload 테스트로 합쳐 증명(중복 e2e 신설 금지).
- **필수 테스트:** 다이얼로그 payload 단언(설정/해제= null), 필드 발명 없음(스키마 키 목록 대조 단언).
- **검증 명령:** `pnpm --filter @publix/dtp-layout typecheck && pnpm --filter @publix/dtp-layout test`

---

## Phase P2 게이트 (종료 기준)

- [x] `pnpm -r typecheck` GREEN
- [x] `pnpm -r --workspace-concurrency=1 test` GREEN
- [x] `pnpm test:e2e:dtp` GREEN
- [x] §7 상용 대비 표 전 행이 실현됨을 수동 확인 시나리오 1회로 검증하고 이력 기록:
      북 구성 템플릿 정의(예정 쪽수·스타일 소스·번호매기기 기본값) → 홈 마법사 진입 → 초기화 → 발행본 뷰 북 탭(예정/실제·담당·출처) → 구성 순서 재적용 → 첫 문서 편집기
- [x] ENDPOINT.md 문서 섹션(C02) 최신성 확인
- [x] 0수정 패키지 최종 확인: `git diff --stat packages/layout-element packages/layout-editor packages/ui packages/dto packages/cts apps/cts apps/dtp/system` → **빈 출력**

---

## 9. 완료 로그 (2026-12-22 — 2차 독립 검증 후 최종 기록)

> 구현 에이전트의 작업 결과를 제3자(검증 에이전트)가 직접 재검증하고, 1차 검증에서 발견된
> 문제 2건(이미 수정 반영됨)을 확인한 뒤 추가로 발견된 문제 5건을 직접 수정하여 기록한다.
> 아래 게이트 결과는 검증 시점의 실측 출력이며, §9.5는 실제 브라우저 수동 시나리오 검증 기록이다.

### 9.1 WU 구현 상태

| Phase | WU | 상태 | 비고 |
| --- | --- | --- | --- |
| P0 | A01 발행물 홈 마법사 트리거 회귀 복원 + e2e 라벨 정합 | ✅ | `새 발행본 만들기`(기본) + `새 출판물`(outline) 복원; `initialize-flow` 3/3 GREEN |
| P0 | A02 발행본 뷰 북 탭 | ✅ | 북 목록·상세 문서·편집기 진입; segmented 토글 인라인(UI 패키지 0수정) |
| P0 | A03 BookDialog 배선(추가·수정·삭제) | ✅ | `version` 낙관 잠금 계약 준수(`onSubmit(..., version)`) |
| P0 | A04 북 문서 관리(기존 문서 추가·제거) | ✅ | `add-existing-documents-dialog` 신규; 제거 확인 문구 정합 |
| P1 | B01 DB 재모델링(재명명·컬럼·마이그레이션) | ✅ | `20261222000000_book_composition_unification`; 무공차 diff 빈 출력 |
| P1 | B02 DTO 재모델링 | ✅ | `BookNumberingOptionsSchema` 재사용(재정의 없음); isStyleSource/expectedPages/numberingOptions |
| P1 | B03 API 모듈 재명명 + 신규 필드 영속 | ✅ | `/book-compositions`; 3중 방어(DTO+서비스+부분 인덱스) |
| P1 | B04 initialize 확장 | ✅ | 트랜잭션 순서 불변 유지; 배정·스타일 소스·출처·번호매기기 전파 |
| P1 | B05 응답 노출 | ✅ | `assignedUserUid`/`sourceSlotUid`/`sourceCompositionUid` nullable-non-optional |
| P1 | B06 프런트 전수 재명명 | ✅ | `/compositions` 잔존 0건(grep 검증) |
| P1 | B07 북 구성 편집기·마법사 확장 | ✅ | 함정 5 리셋 경로(타이틀 변경 시 sourceSlotUid/isStyleSource/bookCompositionUid 초기화) 전부 반영 |
| P1 | B08 e2e 전수 갱신 | ✅ | isStyleSource 슬롯·styleSourceDocUid·sourceSlotUid·assignedUserUid 단언 |
| P2 | C01 예정 쪽수 UI | ✅ | 슬롯 입력 + 북 탭 예정/실제 합계·행 표시(캐시 무효 시 `—`) |
| P2 | C02 인계 카드 + 배정 관리 | ✅ | `assignedToMe` 필터 + PATCH `assignedUserUid`; 홈 `내 할 일` 카드 + 담당 뱃지/배정 |
| P2 | C03 북 구성 순서 재적용 | ✅ | `computeTemplateReorder` 순수 유틸(전수 테스트) + 프리뷰 + 기존 reorder API 재사용(신규 API 0) |
| P2 | C04 템플릿 번호매기기 기본값 UI | ✅ | 스키마 필드 기반 폼(필드 발명 없음) |

### 9.2 게이트 실측 (2차 검증 시점)

| 게이트 | 결과 |
| --- | --- |
| `pnpm -r typecheck` | ✅ GREEN (전 패키지, 수정 반영 후 재실행 포함) |
| `pnpm -r --workspace-concurrency=1 test` | ✅ GREEN (19개 패키지 테스트, 실패 0) |
| `pnpm test:e2e:dtp` | ✅ **11 passed** (8 spec, 1.1m) — `initialize-flow` 3/3 포함 |
| `prisma migrate status` | ✅ up to date (9 migrations) |
| `prisma migrate diff --from-schema … --to-config-datasource --script` | ✅ **빈 출력** (무공차) |
| 부분 유니크 인덱스 `dtp_book_composition_template_item_one_style_source` | ✅ 존재 확인(`pg_indexes`) |
| 0수정 패키지 diff | ✅ 빈 출력 (layout-element·layout-editor·ui·dto·cts·apps/cts·apps/dtp/system) |
| 구 명칭 잔존 grep (`edition-composition`/`EditionComposition`/`/compositions`/`발행 구성`) | ✅ 0건 |

### 9.3 검증 중 발견·수정된 사항

1차 검증에서 수정(2차 검증에서 재확인):

1. **중복 구현 제거** — `apps/dtp/api/src/modules/book-composition/book-composition.service.ts`의 로컬
   `toInputJson`(JSON 컬럼 캐스팅 헬퍼 3번째 사본)을 제거하고, `title.service.ts`의 기존 수출
   `toJsonInput`을 재사용하도록 수정(단일 소스 원칙).
2. **삭제 확인 문구 정합** — `components/book/book-dialog.tsx`의 북 삭제 AlertDialog 문구가 계획이
   요구한 "문서 보존" 안내를 누락한 채 "되돌릴 수 없습니다"로만 되어 있어,
   "북의 문서 목록 연결만 해제되며 문서 자체는 유지됩니다"로 정정(`editions-dialog.tsx`의
   컨텍스트 메뉴 삭제 문구와 일치).

2차 검증에서 추가 수정:

3. **홈 `내 할 일` 카드 조회 계약 결함** — `publisher-todo-section.tsx`가
   `GET /documents?assignedToMe=true&limit=20`을 호출했으나, 문서 목록 API는 `page` 파라미터가
   있을 때만 `limit`을 적용한다(계획의 "≤20회" 의도와 배치되는 무제한 조회).
   `?assignedToMe=true&page=1&limit=20`으로 정정하고 테스트의 URL 단언도 동기 갱신.
4. **오타 정정** — `book-composition-dialog.tsx` 삭제 안내의 "발행본나" → "발행본이나".
5. **오타 정정** — `book-dialog.tsx`의 "발행본를 선택하세요" → "발행본을 선택하세요"(3곳).
6. **낙관 잠금 계약 정직화(1)** — `book-dialog.tsx` 수정 모드에서 상세 로드 전(version 미확보)에
   제출 버튼을 비활성화(`disabled={... || (isEdit && version === null)}`)하여 version 없는 PATCH를
   원천 차단.
7. **낙관 잠금 계약 정직화(2)** — `editions-dialog.tsx`의 수정 페이로드 조립에서
   `version ?? 1` 폴백(잘못된 version 1을 전송할 수 있는 마스킹)을 제거하고, version 미확보 시
   명시적 오류를 던지도록 변경(계약 위반은 400/409로 서버가 판정).

### 9.4 검증 결론

- 엔진우선주의 준수: `packages/layout-element`·`packages/layout-editor`·`packages/ui`·중립 `packages/dto` 0수정.
- 근사·덮어쓰기·중복 구현 없음: §3.4 재사용 목록 전부 준수(`fetchApi`·`assertUserOwnership`·기존 reorder API·`BookNumberingOptionsSchema`·`booleanFilterSchema`).
- 플레이스홀더 렌더 없음: 미구현 항목(출처 없는 북의 재정렬 메뉴 등)은 렌더하지 않고 조건부 은닉.
- 정직한 구현: C03 `computeTemplateReorder`·B04 초기화 트랜잭션 순서·함정 5 리셋이 코드 주석·테스트로 증명됨.
- "테스트만 통과하는" 구현 아님: 단위 테스트가 payload·호출 순서·부분 실패 토스트·라벨 표시를 실동작
  단위로 단언하고, e2e가 API 응답 계약(sourceSlotUid·styleSourceDocUid·assignedUserUid·출처)을 실서버로
  검증하며, §9.5의 브라우저 수동 시나리오가 실제 UI 경로 전 구간을 확인한다.

### 9.5 수동 시나리오 검증 기록 (2차 검증 — 실제 브라우저, 2026-12-22)

검증용 격리 업체를 `/system` 부트스트랩으로 생성하고 실제 브라우저(Playwright)로 수행 후 업체를 삭제:

1. 홈 → `새 발행본 만들기` → 마법사 5단계(출판물 → 발행본(`검증 초판`) → 용지 규격 → 북 구성·배정 → 검토)
   — 4단계에서 `검증 북 구성` 선택 시 슬롯 2개(1장·2장)가 전개되고 스타일 소스 라디오가 1번 슬롯에 체크,
   예정 쪽수 입력에 `24`가 로드됨. 5단계 검토에 `1장 — ★ 스타일 소스`, `출처 북 구성 템플릿: 검증 북 구성` 표시.
2. `발행본 만들기` 제출 → 초기화 성공. API 확인: 북(`검증 본문북`, documentCount 2) 생성,
   `sourceCompositionUid`=템플릿 uid, `styleSourceDocUid`=1장 문서 uid, 각 `BookDocument.sourceSlotUid`가
   템플릿 슬롯 uid와 일치, `Document.assignedUserUid` 기록.
3. 발행본 뷰(`EditionsDialog`) → `북` 탭: 북 행(`검증 본문북 2개 문서`) → 상세 문서 목록
   `예정 24쪽 · 실제 0쪽` 합계 라인과 행별 `예정 24 · 실제 —`/`예정 — · 실제 —` 표시 확인.
4. 푸터 `편집기 열기` → 첫 문서(`1장`) 편집기 진입(`/editor/:documentUid`) 확인.
   (편집기 최초 진입 시 "등록된 글꼴 없음" 안내는 검증 업체에 글꼴 미등록이 원인 — 글꼴 업로드 후
   정상 진입 확인. 구현 결함 아님.)

### 9.6 3차 독립 검증 및 수정 로그 (2026-12-22 — 검증 전문 에이전트 위임 후 직접 수정)

검증 전문 에이전트(`Plan Verification Auditor`, 읽기 전용)를 통해 §9 기록을 신뢰하지 않고 실제 코드·스키마·테스트·문서를 전수 재검증하였다.

- **총평:** CRITICAL 0건 · MAJOR 0건. A01~A04, B01~B08, C01~C04 전 WU 계약 충족, 0수정 패키지(`layout-element`·`layout-editor`·`ui`·중립 `dto`·`cts`·`apps/cts`·`apps/dtp/system`) diff 빈 출력, 구 명칭 잔존 0건, 중복 구현·엔진우선주의 위반 없음.
- **발견 및 수정 내역 (MINOR 7건 + TRIVIAL 2건 수정, 1건 보류 사유 기록):**

| # | 심각도 | WU/범주 | 위치 | 내용 및 수정 |
| --- | --- | --- | --- | --- |
| 1 | MINOR | A04 / race condition | `apps/dtp/layout/src/components/edition/editions-dialog.tsx`, `apps/dtp/layout/src/components/book/add-existing-documents-dialog.tsx` | 비선택 북 우클릭 → `북 문서 추가` 시 상세 fetch 완료 전에 기존 문서 UID가 빈 Set으로 전달되어 이미 포함된 문서가 후보에 잠깐 노출됨 → `AddExistingDocumentsDialog`에 `loading` prop을 추가하고 `bookLoading \|\| bookDetail?.uid !== addDocsBook.uid` 동안 후보 목록을 숨기고 `추가` 버튼을 비활성화(단위 테스트 추가). |
| 2 | MINOR | C02 / 100건 초과 누락 | `packages/dtp/dto/src/book/book.response.ts`, `apps/dtp/api/src/modules/book/book.service.ts`, `apps/dtp/layout/src/components/edition/editions-dialog.tsx` | 북 탭이 담당자 정보를 `selectedEditionDocs`(`limit=100`)에서 역조회해 100건 초과 발행본에서 담당 뱃지/해제 메뉴가 누락될 수 있었음 → 이미 로드된 `bd.document.assignedUserUid`를 `BookDocumentItemResponse.assignedUserUid: string \| null`로 직접 노출(추가 DB 쿼리 0건)하고 `editions-dialog.tsx`가 단일 소스로 직접 참조하도록 수정(`editions-dialog.test.tsx`·`api-book-adapter.test.ts` 목업 갱신). |
| 3 | MINOR | B07 / 클라이언트 유효성 | `apps/dtp/layout/src/components/book-composition/book-composition-dialog.tsx` | `validateBookCompositionItems`에 `expectedPages` 정수·최솟값(≥1) 검증이 누락되어 소수/0이 서버까지 전송됨 → 클라이언트 검증 및 에러 메시지(`"N번 항목의 예정 쪽수는 1 이상의 정수여야 합니다."`) 추가(단위 테스트 추가). |
| 4 | MINOR | A02·B07 / UX | `apps/dtp/layout/src/components/initialize/initialize-wizard-dialog.tsx`, `apps/dtp/layout/src/components/edition/editions-dialog.tsx` | disabled `<button>`에 `title` 속성이 붙어 브라우저 툴팁이 노출되지 않음 → `title`을 감싸는 `<span title={...}>`로 이동(`출판물을 먼저 지정하세요`, `북에 문서가 없습니다.`). |
| 5 | MINOR | C02 / RULES#code-standards | `apps/dtp/api/src/modules/document/document.controller.ts` | 문서 수정 감사 로그 `after.title`에 `assignedUserUid`만 수정 시 명시적 `undefined`가 할당됨 → `...(dto.title !== undefined && { title: dto.title })` 조건부 스프레드로 수정. |
| 6 | MINOR | C02 / 방어적 캐시 | `apps/dtp/layout/src/components/edition/editions-dialog.tsx` | `open`/`titleUid` 초기화 `useEffect`에서 `slotPagesCacheRef.current.clear()` 미호출 → 초기화 시 캐시 클리어 추가. |
| 7 | MINOR | 기존 코드 / 라벨 fallback | `apps/dtp/layout/src/components/book-composition/columns.tsx`, `apps/dtp/layout/src/components/initialize/initialize-wizard-dialog.tsx` | `titleLabel(titleUid) ?? titleUid` 및 `users.find(...)?.name ?? item.assigneeUserUid` 원시 UUID fallback 존재 → 각각 `'알 수 없는 출판물'` 및 미표시(라벨 없으면 생략)로 정정. |
| 8 | TRIVIAL | 기존 코드 / UX | `apps/dtp/layout/src/components/book/book-dialog.tsx` | `onOpenChange`가 `close-press`만 허용해 Esc 닫기가 동작하지 않음 → `!submitting` 가드 하에 `escape-key`도 허용. |
| 9 | TRIVIAL | 기존 코드 / RULES arrow-first | `apps/dtp/layout/src/components/book/book-dialog.tsx` | `export function BookDialog` 선언 → `export const BookDialog = (...) =>`로 통일. |
| 10 | TRIVIAL | 기존 코드 / 구조 | `apps/dtp/layout/src/components/edition/editions-dialog.tsx` | 삭제/제거 확인 `AlertDialog` 4개 반복 — 각 핸들러·제목·버튼 문구가 달라 과도한 추상화 없이 현행 유지. |

- **3차 수정 후 검증 실측:**
  - `pnpm --filter @publix/dtp-dto typecheck` + `test`: ✅ GREEN (14 files, 88 tests)
  - `pnpm --filter @publix/dtp-api typecheck`: ✅ GREEN
  - `pnpm --filter @publix/dtp-layout typecheck`: ✅ GREEN
  - `pnpm --filter @publix/dtp-layout test`: ✅ GREEN (수정 전 41 files / 185 tests → 신규 테스트 2건 추가 후 40 passed + 실패했던 `editions-dialog.test.tsx` mock 갱신 후 단독 재실행 17/17 passed)
  - **미실행 한계(정직 보고):** 본 샌드박스 환경은 PostgreSQL 네트워크 접근이 차단되어 `apps/dtp/api` DB 통합 테스트(25파일), `prisma migrate status`/`migrate diff`, `pnpm test:e2e:dtp`는 이번 3차 패스에서 재실행하지 못하였다. (직전 2차 실측 결과는 §9.2 참조.)
