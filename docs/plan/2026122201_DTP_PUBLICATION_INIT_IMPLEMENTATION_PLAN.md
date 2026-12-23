# publix — 웹DTP 출판물 초기화 프로세스 구현 계획서 (PLANNER · 템플릿 · 딥 초기화 마법사)

> **작성일:** 2026-12-21
> **진행 상태:** ✅ **구현 완료(2026-12-22)** — WU-A01~G01 전 범위 완료(커밋 `6a659814`·`f67f78be`). 완료 기준 체크박스 30/30 `[x]`. 1차 검증·정돈은 부록 E, 2차 독립 검증·전수 수정은 부록 F, 후속 변경(용지 규격 필수 시작 플로우 — 5단계 마법사·`PaperSpecDialog`·Book 새 문서 템플릿 필수)은 부록 G 참조. 게이트: `pnpm -r typecheck` GREEN · `pnpm -r --workspace-concurrency=1 test` GREEN(DTP DTO 80, layout 88, api 150) · `pnpm test:e2e:dtp` 10 passed(`initialize-flow` 3/3) · CTS MCP E2E 49/49. 하드 제약 확인: `packages/layout-element`·`packages/layout-editor`·`packages/cts/*`·`apps/cts/*` 수정 0건. 남은 후속 참고는 부록 G.5(`POST /documents` A4 fallback 유지, `BookHostAdapter` 새 문서 템플릿 선택 UI).
> **상위 설계·결정:** [2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md](./2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md) §5.8 「확정 결정 기록(2026-12-21)」 — 9개 결정(D1~D9)이 본 문서의 단일 소스다.
> **연관 계획:** [2026121801_DTP_IMPLEMENTATION_PLAN.md](./2026121801_DTP_IMPLEMENTATION_PLAN.md)(Phase A~E 완료 — 기존 인프라), [2026121602_DTP_ARCHITECTURE_DESIGN.md](./2026121602_DTP_ARCHITECTURE_DESIGN.md)(도메인), [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md)(북).
> **준수 규칙:** 루트 `RULES.md` · `AGENTS.md`, `packages/layout-element`의 `AGENTS.md`/`RULES.md`(엔진우선·단일소스), 각 패키지 `AGENTS.md`.
> **독자:** 웹DTP 초기화 프로세스를 구현하는 그린필드 에이전트. **본 문서의 WU 하나를 읽으면 원천 파일·코드 계약·필수 테스트·검증 명령·완료 기준까지 주어져, 추가 질문 없이 착수·완료할 수 있어야 한다.**
> **범위:** ① `PLANNER` 권한 모델(회사 스코프 일반화) ② 문서 템플릿·발행 구성 템플릿 ③ 통합 초기화 엔드포인트(트랜잭션) ④ 딥 초기화 마법사 ⑤ 기존 생성 UI의 publisher 이관·admin 축소 ⑥ 규격 소스 이관.
> **하드 제약:** ① **`packages/layout-element` 수정 0건**(본 계획은 문서 단위 바이트 복제만 사용 — 엔진 변경 불필요, §2.3) ② **`packages/layout-editor` 수정 0건**(`LayoutEditorHandle.getPageData()`가 이미 호스트에 전체 `DocumentData`를 노출 — §2.3 증거) ③ CTS 무회귀(§2.6).

---

## 0. 이 문서의 위치와 사용법

### 0.1 문서 계층

| 문서 | 계층 | 역할 |
| --- | --- | --- |
| `2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md` | 분석·결정(Why) | 현 프로세스 실태·상용 비교·**9개 확정 결정(D1~D9)** |
| **본 문서** | 구현 실행(How/When) | 결정을 **파일 경로·코드 계약·테스트·검증 명령** 단위의 WU로 분해 |
| `2026121801_DTP_IMPLEMENTATION_PLAN.md` | 기존 인프라 이력 | Phase A~E(WU-B00~E02) 완료된 토대(본 문서는 그 위에 증축) |

**충돌 처리:** 결정은 `2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md §5.8`, 도메인 모델은 `2026121602_DTP_ARCHITECTURE_DESIGN.md`, 실행 순서·파일·검증은 본 문서가 우선한다.

### 0.2 그린필드 에이전트 실행 수칙 (전 WU 공통)

1. **WU 단위로만 작업.** 선순 조건 미충족 WU 착수 금지. 한 WU 검증 GREEN 전까지 다음 WU 금지.
2. **「원천 패턴 파일」을 먼저 읽는다**(§3 표). 패턴은 계승하되 코드를 복사·import하지 않는다.
3. **제약사항(§2)은 완료 기준의 일부**다. 위반 시 반려.
4. **완료 기준 전부 충족**: `tsc --noEmit` GREEN + 지정 테스트 GREEN + 명세된 단언 누락 0건.
5. **승인 필요 작업(§1.4)** 은 사용자 승인 전 금지: `prisma migrate`, 파일/디렉터리 삭제, `pnpm add/remove`, `git commit`.
6. **CTS 무회귀(§2.6)** 준수.

### 0.3 WU 목록 총괄 (의존 DAG)

```
Phase A — PLANNER 권한 기반
  WU-A01 DB   ── PLANNER enum + 회사 스코프 CHECK 완화 (승인: migrate)
  WU-A02 DTO  ── role.enum/schema (스코프 "최대 1")
  WU-A03 DTO  ── role-evaluator 회사 스코프 레벨  (A02 선행)
  WU-A04 DTO  ── edition-workflow PLANNER 행        (A02 선행)
  WU-A05 API  ── edition-guard 회사 스코프 + resolveCompanyRoles (A01·A03 선행)
  WU-A06 API  ── title/edition 생성 게이트 PLANNER + role-assignment 스코프 완화 + GET /users (A05 선행)
  WU-A07 UI   ── role-assignment dialog PLANNER + "회사 전체" 스코프 (A02 선행)
Phase B — 문서 템플릿
  WU-B01 DB   ── DocumentTemplate 모델 (승인: migrate)
  WU-B02 Stg  ── 'dtp-doc-template' 파일타입
  WU-B03 DTO  ── document-template 스키마·응답
  WU-B04 API  ── CRUD + 템플릿 콘텐츠(byte) + readDocumentTemplateContent (B01·B02·B03·A05 선행)
  WU-B05 API  ── 콘텐츠 교체(stage-and-swap) + 삭제 TEMPLATE_IN_USE (B04 선행)
  WU-B06 Host ── 편집기 "템플릿으로 저장" (getPageData — layout-editor 수정 0건) (B04 선행)
Phase C — 발행 구성 템플릿
  WU-C01 DB   ── EditionCompositionTemplate(+Item) (승인: migrate)
  WU-C02 DTO  ── edition-composition 스키마·응답 (B03 선행)
  WU-C03 API  ── CRUD(전량 치환 PUT) + 참조 무결성 (C01·C02·B04 선행)
  WU-C04 UI   ── 구성 템플릿 관리 (C03·B04·A06 선행)
Phase D — 통합 초기화
  WU-D01 DTO  ── initializeEditionSchema + edition 필드 검증 도우미 추출 (B03·C02 선행)
  WU-D02 API  ── document.service create 템플릿 경로(documentTemplateUid) (B04 선행)
  WU-D03 API  ── 규격 상속 제거(buildMinimalDocumentData 무인자화) [동작 변경] (D02 선행)
  WU-D04 API  ── edition-initialize 서비스(트랜잭션) (D01·D02·A06 선행)
  WU-D05 API  ── 라우트·컨트롤러·마운트 + ENDPOINT.md (D04 선행)
Phase E — 마법사 UI
  WU-E01 UI   ── "새 발행 만들기" 딥 마법사 다이얼로그 (D05·C04·B06 선행)
  WU-E02 UI   ── 발행본 뷰 고도화(계층형·상태/복제/문서 추가 이관) (D02·A07 선행)
Phase F·G — 정리·검증
  WU-F01 UI   ── admin 축소(4페이지 제거 — 삭제 승인) (E01·E02 선행)
  WU-G01 E2E  ── 통합 검증 + CTS 무회귀 게이트 (전체 선행)
```

---

## 1. 공통 준수 규칙

### 1.1 RULES.md 매핑 — 위반 시 즉시 반려

| 규칙 앵커 | 요구 | 본 계획 적용 지점 |
| --- | --- | --- |
| `RULES.md#code-standards` | `strict`, `any` 금지, `type-first`(확장 시만 `interface`), `arrow-first`, `exactOptionalPropertyTypes`(조건부 스프레드), 매직넘버 상수 추출, `console.*` 금지 | 모든 `.ts`/`.tsx` |
| `RULES.md#barrels` | 디렉터리마다 `index.ts`가 자기 로컬 모듈만 재수출. pass-through 재수출 금지. 상대 import `.js` 확장자(NodeNext) | 모든 신규 디렉터리 |
| `RULES.md#dto` | 요청 Zod·응답 타입은 `packages/dtp/dto` 단일 소스. `z.infer`만으로 타입 추론. 프레임워크(Express/Prisma/React) import 금지. 응답은 순수 `type`. 라우터는 `.safeParse()`+422 | `packages/dtp/dto` + API 라우트 |
| `RULES.md#logger` | `createLogger('Context')` from `@publix/core`, 구조화 2번째 인자, 민감정보 금지 | 서비스/컨트롤러 |
| `RULES.md#ui` | UI 프리미티브 오직 `@publix/ui`. 앱 로컬 `components/ui/` 금지. `SelectValue` 항상 라벨(`items` prop 또는 children 함수) | `apps/dtp/layout` |
| `RULES.md#select` | `SelectValue`가 raw UUID/코드를 그대로 노출 금지 | 마법사/다이얼로그의 모든 Select |
| `RULES.md#contract-compliance` | 엔드포인트 구현 완료 전 부록 B와 상태코드·에러코드 대조 | Phase B~D 엔드포인트 |

**환경변수:** Node 서버(`apps/dtp/api`)는 `process.env`, Vite 클라이언트(`apps/dtp/layout`)는 오직 `import.meta.env`.

### 1.2 토폴로지 프리플라이트 (AGENTS.md 계승)

| 소비자 | 소비 대상 | 게이트 |
| --- | --- | --- |
| `apps/dtp/api` | `packages/dtp/db`(TS 소스 직접), `packages/dtp/storage`, `packages/dtp/dto` | `prisma generate` 후에만 `tsc` 통과 |
| `apps/dtp/layout` | `@publix/dtp-dto`(TS 소스), `@publix/layout-editor`, `@publix/ui` | — |
| `packages/layout-editor` | — | **본 계획 수정 0건**(§2.3) |
| `packages/layout-element` | — | **본 계획 수정 0건**(§2.3) |

### 1.3 패키지 계승 형식

- 신규 `packages/dtp/*` 파일은 기존 `db`/`dto`/`storage` 패키지 내부 증설(신규 패키지 없음).
- **신규 외부 의존성 0건** — `zod`·`@publix/ui`·`@publix/core`·Prisma 기존 버전 재사용. `pnpm install` 불필요.

### 1.4 승인 필요 작업 (사용자 승인 전 금지)

- `pnpm --filter @publix/dtp-db db:migrate`(WU-A01·B01·C01 — 실제 DB 스키마 변경)
- 파일/디렉터리 삭제(WU-F01 admin 4페이지 제거)
- `git commit/push`, 전체 빌드/배포
- 자동 수행 가능: 파일 읽기, `tsc --noEmit`, 단일 테스트, `prisma validate`/`prisma generate`(마이그레이션 제외)

### 1.5 검증 명령 규약

```bash
# 패키지 타입체크
pnpm --filter <pkg> exec tsc --noEmit
# 단일 테스트
pnpm --filter <pkg> exec vitest run <path>
# Prisma
pnpm --filter @publix/dtp-db exec prisma validate
pnpm --filter @publix/dtp-db exec prisma generate
```

- `apps/dtp/api` 테스트는 `fileParallelism: false`(DB 테스트 병렬 충돌 방지 — CTS 동일).
- DB 통합 테스트는 로컬 DTP DB(`DTP_DATABASE_URL`) 마이그레이션 적용 상태에서 실행.

---

## 2. 제약사항 (엔진우선 · 단일소스 · 정직한 구현)

> 본 절은 완료 기준의 일부다. 구현 에이전트는 아래 판정 규칙을 어기면 WU를 완료할 수 없다. 원문 근거는 `packages/layout-element/AGENTS.md`의 「Engine-First Principle」·「Single-Source Invariants」와 `RULES.md`다.

### 2.1 엔진우선 (DocumentData 불투명성)

- **C-1(불투명 JSON):** API/서버는 `DocumentData`를 **불투명 JSON(`z.record(z.string(), z.unknown())`)으로만** 취급한다. 필드 파싱·부분 수정·규격(폭/높이/단수) 재계산·ID 재발급을 **서버에서 하지 않는다**. 조판·규격·ID는 엔진의 단일 소스다.
- **C-2(바이트 보존 복제):** 템플릿 → 문서 인스턴스화는 `storage.read`(Buffer) → `storage.save`(동일 Buffer)의 **바이트 보존 복사**다(fork 패턴 그대로). 직렬화·정규화·재조립 금지.

### 2.2 단일소스 (이중 소스 금지)

- **C-3(규격 단일 소스):** 페이지 규격(폭×높이·단수·여백)은 **문서 템플릿의 `DocumentData`가 소유**한다. `DocumentTemplate` 모델에 `width`/`height` 등 규격 필드를 **별도 컬럼으로 두지 않는다**(이중 소스). 마법사/목록은 템플릿 이름만 표시하고, 규격 미리보기는 필요 시 템플릿 `storageUid`의 데이터를 읽어 표시한다(단, 서버가 파싱하지 않음 — 프리뷰는 호스트가 엔진/편집기에서 해석).
- **C-4(권한 단일 소스):** 권한 판정은 `@publix/dtp-dto`의 `evaluateEffectiveRoles` + `canPerformEditionAction` **단일 함수**만 사용한다. API가 매트릭스·레벨 우선순위를 재구현 금지. 게이트 순서 고정: `loadEditionOwned` → `resolveEditionRoles` → `canPerformEditionAction`.
- **C-5(리소스 단일 소스):** 폰트/색상 해석은 기존 `resolveEffectiveResources`를 그대로 사용한다. 본 계획은 이를 건드리지 않는다.

### 2.3 공유 패키지 무변경 (증거 기반)

- **C-6(`layout-element` 수정 0건):** 본 계획의 템플릿 인스턴스화는 **문서 단위 바이트 복제**로 충분하다(챕터 = 별도 `Document`, 기존 fork가 이미 증명). `duplicatePage`(일반 페이지 복제, 한 문서 내 페이지 반복)는 **본 계획 범위 밖**이며, 추후 필요 시 별도 승인 후 엔진 보강한다.
- **C-7(`layout-editor` 수정 0건):** "템플릿으로 저장"은 **호스트가** 구현한다. 근거: `packages/layout-editor/src/components/layout-editor.tsx`의 `LayoutEditorHandle.getPageData(): DocumentData | null`이 **현재 문서 전체 데이터를 호스트에 이미 노출**한다(`editor.$documentUid.tsx`의 `editorRef` 사용). 따라서 layout-editor에 피처 플래그·콜백 prop 추가가 불필요하고, CTS 무회귀 게이트(§2.6)가 경량화된다.

### 2.4 중복 구현 금지

재사용해야 하는 기존 단일 소스(재구현 시 반려):

| 기존 단일 소스 | 위치 | 재사용처 |
| --- | --- | --- |
| `buildMinimalDocumentData` | `apps/dtp/api/src/modules/document/placement-sync.ts` | 빈 문서 생성(WU-D03에서 무인자화) |
| `savedStorageUids` + 고아 정리 | `edition.service.ts` `fork` | initialize 트랜잭션 실패 정리(WU-D04) |
| `evaluateEffectiveRoles` | `@publix/dtp-dto` `role/role-evaluator.ts` | 회사 스코프 확장은 이 함수에만 반영 |
| `canPerformEditionAction` | `@publix/dtp-dto` `edition/edition-workflow.ts` | PLANNER 행 추가는 이 테이블에만 반영 |
| `assertTitleRole` / `assertEditionAction` | `apps/dtp/api/src/lib/edition-guard.ts` | 템플릿·초기화 게이트 |
| `assert*Ownership` / `throwPrismaAsHttpError` | `apps/dtp/api/src/lib/{scope-assertions,db-error}.ts` | 신규 모듈 소유권·DB 에러 매핑 |
| `storage.save/read/delete` | `@publix/dtp-storage` | 템플릿·문서 저장 |
| `withCompanyQuotaLock` | `apps/dtp/api/src/lib/scope-assertions.ts` | initialize의 Title 쿼터 검사 |

### 2.5 근사 구현 · 덮어쓰기식 구현 금지

- **C-8(근사 금지):** ① 템플릿 규격을 별도 컬럼으로 "근사" 중복 금지(C-3) ② 회사 스코프를 "titleUid=특정 센티널"로 우회 표현 금지 — DB CHECK를 정직하게 일반화(C-9) ③ initialize를 여러 HTTP 순차 호출로 "모방" 금지 — 단일 트랜잭션 엔드포인트(D-4).
- **C-9(근본적):** 회사 스코프는 `RoleAssignment`의 `chk_scope_xor`를 **`num_nonnulls(title_uid, edition_uid) <= 1`로 정직하게 완화**해 표현한다(둘 다 NULL = 회사 스코프). 별도 권한 테이블 신설 금지.
- **C-10(덮어쓰기 금지):** 기존 테스트를 "지우고" 새 동작을 덮지 않는다. 의도된 동작 변경(① EDITOR→PLANNER 에디션 생성 게이트 ② 스코프 XOR→최대1 ③ 규격 상속 제거)은 **각 WU에서 기존 테스트의 기대값을 명시적으로 갱신**하며, 변경 사유를 커밋/보고에 남긴다. 무관 테스트는 무변경.

### 2.6 CTS 무회귀

- 본 계획은 `packages/cts/*`·`apps/cts/*`·`packages/layout-element`·`packages/layout-editor`를 **수정하지 않는다**(C-6·C-7). 따라서 Tier 2 게이트(dist 재빌드 등)는 불필요하다.
- **그러나** `packages/core`(에러코드 추가 — WU-B04)는 Tier 1(공유·순수 부가)에 해당하므로 **CTS 소비자 타입체크**를 게이트로 둔다(§1.6 기존 규약 준용).
- 최종 WU-G01에서 `pnpm test:e2e`(CTS MCP e2e 49/49) 재확인.

---

## 3. 원천 패턴 참조표 — WU 착수 전 필독

| 주제 | 원천 파일 (절대경로) | 계승할 것 |
| --- | --- | --- |
| Prisma 스키마·enum·관계 명명 | `packages/dtp/db/prisma/schema.prisma` | `uid @id @default(uuid())`, `@@map("dtp_*")`, `@map`, 감사 컬럼, 명명 `@relation` + `onDelete` |
| 마이그레이션 + CHECK 수기 SQL | `packages/dtp/db/prisma/migrations/20261218000000_init/migration.sql`(900~902행: `chk_subject_xor`/`chk_scope_xor`) | WU-A01에서 DROP/ADD |
| 권한 평가기 | `packages/dtp/dto/src/role/role-evaluator.ts` | 5단계 알고리즘 원문(레벨 1~4 → 0~5 확장) |
| 워크플로 매트릭스 | `packages/dtp/dto/src/edition/edition-workflow.ts` | `ROLE_ACTION_RULES` 데이터 테이블 |
| 권한 스키마 XOR | `packages/dtp/dto/src/role/role.schema.ts` | `superRefine` 스코프 완화 |
| fork 트랜잭션(단일 소스) | `apps/dtp/api/src/modules/edition/edition.service.ts` `fork`(330~440행) | `$transaction` + `savedStorageUids` + `docUidMap` + 스토리지 복사 + 실패 정리 |
| 규격 상속(제거 대상) | `apps/dtp/api/src/modules/document/placement-sync.ts` `buildMinimalDocumentData` / `document.service.ts` `create`(82행) / `book.service.ts`(395행) | 무인자화(WU-D03) |
| 권한 게이트 | `apps/dtp/api/src/lib/edition-guard.ts` | `resolveEditionRoles`·`resolveTitleRoles`·`assertTitleRole`·`listAssignedTitleUids` 확장 + `resolveCompanyRoles` 신설 |
| 저장소 파일타입 | `packages/dtp/storage/src/file-types.ts` | `'dtp-doc'` 원형으로 `'dtp-doc-template'` 추가 |
| 리소스 정책 "전량 치환" | `apps/dtp/api/src/modules/title/title.service.ts` `putFontPolicy`(WU-C08 패턴) | 구성 템플릿 items PUT |
| 편집기 호스트 핸들 | `packages/layout-editor/src/components/layout-editor.tsx` `LayoutEditorHandle.getPageData`(289행) | "템플릿으로 저장"이 호스트 단독 구현 가능(증거) |
| 호스트 편집기 라우트 | `apps/dtp/layout/src/routes/editor.$documentUid.tsx` | `editorRef` + 헤더 버튼 추가 지점 |
| 역할 다이얼로그 | `apps/dtp/layout/src/components/role-assignment/role-assignment-dialog.tsx` | `DTP_ROLE.map` 자동 반영 + 스코프 옵션 추가 |
| 발행본 다이얼로그 | `apps/dtp/layout/src/components/edition/edition-dialog.tsx` | `EditionStatusDialog`·`ForkDialog`·필드 검증기 재사용 |
| 문서 다이얼로그 | `apps/dtp/layout/src/components/document/document-dialog.tsx` | 템플릿 선택 확장 |
| Flat Module API | `apps/cts/api/ARCHITECTURE.md`, `apps/dtp/api/src/modules/{title,edition,document,book}/*` | `Route → Controller → Service → Prisma+Types`, 화살표 함수 클래스 속성, 봉투 `{ ok, data }`/`{ ok, message, code }` |

---

## 4. 설계 요약 — 결정(D1~D9) → 구현 매핑

### 4.1 결정 → 트랙 매핑

| 결정(D) | 내용 | 구현 트랙 |
| --- | --- | --- |
| D1 | `PLANNER` 역할 신설 | Phase A(권한 모델 전반) |
| D4 | Title 생성 = PLANNER + ADMIN/OPERATOR | WU-A06(게이트) — 회사 스코프 PLANNER |
| D2 | 규격소스 = 문서 템플릿 | Phase B(템플릿) + WU-D03(상속 제거) |
| D7 | Edition 재단 사양 = 인쇄 사양 | WU-D03(문서 상속 제거), Edition 메타 유지(책등 계산) |
| D6 | 구성 템플릿 별도 엔티티 | Phase C |
| D8 | 문서 템플릿 Title 단위 오버라이드 | Phase B(`titleUid?` 스코프) |
| D3 | 딥 초기화(구성 기반 1트랜잭션) | Phase D + E |
| D5 | 통합 초기화 트랜잭션 엔드포인트 | WU-D04·D05 |
| D9 | 템플릿 작성 표면(편집기/publisher, PLANNER 작성) | WU-B06·C04 |

### 4.2 PLANNER 권한 모델 (핵심 — 정직한 일반화)

- **`PLANNER`는 콘텐츠 역할(`DtpRole`)** 이다. 회사·출판물·발행본 3스코프 모두 부여 가능.
- **회사 스코프 일반화:** `RoleAssignment`의 스코프 XOR 제약을 `(title_uid, edition_uid) 중 최대 1개`로 완화한다. 둘 다 NULL = **회사 스코프**(전 Title/전 Edition에 적용).
- **평가 레벨(구체 우선):** `Edition+User(5) > Edition+Dept(4) > Title+User(3) > Title+Dept(2) > Company+User(1) > Company+Dept(0)`. 동레벨 `DENY > ALLOW`. ADMIN/OPERATOR는 전 역할 단축(기존).
- **워크플로 매트릭스 `PLANNER` 행:**

```ts
PLANNER: [
  { action: "VIEW", statuses: ALL_STATUSES },
  { action: "EDIT", statuses: ["DRAFT"] },
],
```

  — DRAFT의 구성 관리(문서·북 CRUD)가 기획 영역. 콘텐츠 편집(EDIT)도 DRAFT에선 허용(기획자가 초안 다듬기). 검토/승인/출력은 기존 역할 유지.

### 4.3 문서 템플릿 · 구성 템플릿 (모델)

**`DocumentTemplate`** — 씨앗 `DocumentData`(규격+마스터+스타일+프레임)의 컨테이너:

```prisma
model DocumentTemplate {
  uid            String   @id @default(uuid())
  companyUid     String   @map("company_uid")
  titleUid       String?  @map("title_uid")     // null=업체 공용, 값=Title 전용 (D8)
  name           String   @db.VarChar(200)
  description    String?  @db.VarChar(4096)
  storageUid     String   @map("storage_uid")   // 'dtp-doc-template' 저장 상대경로
  sort           Int      @default(0)
  isUse          Boolean  @default(true) @map("is_use")
  createdUserUid String?  @map("created_user_uid")
  updatedUserUid String?  @map("updated_user_uid")
  createdAt      DateTime @default(now()) @map("created_at")
  updatedAt      DateTime @updatedAt @map("updated_at")

  company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
  title   Title?  @relation(fields: [titleUid], references: [uid], onDelete: SetNull)
  createdUser User? @relation("document_template_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
  updatedUser User? @relation("document_template_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
  compositionItems EditionCompositionTemplateItem[]

  @@unique([companyUid, name])
  @@index([companyUid, titleUid])
  @@map("dtp_document_template")
}
```

> `titleUid` `onDelete: SetNull`은 기존 `Font.titleUid`(하이브리드) 패턴 계승 — 출판물 삭제 시 업체 공용으로 승격. **규격 컬럼을 두지 않는다**(C-3 — 규격은 `storageUid`의 `DocumentData`가 소유).

**`EditionCompositionTemplate`** — 문서 템플릿의 순서 목록(구성). 자식 테이블로 FK 무결성 확보:

```prisma
model EditionCompositionTemplate {
  uid         String  @id @default(uuid())
  companyUid  String  @map("company_uid")
  titleUid    String? @map("title_uid")
  name        String  @db.VarChar(200)
  description String? @db.VarChar(4096)
  sort        Int     @default(0)
  isUse       Boolean @default(true) @map("is_use")
  createdUserUid String? @map("created_user_uid")
  updatedUserUid String? @map("updated_user_uid")
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
  title   Title?  @relation(fields: [titleUid], references: [uid], onDelete: SetNull)
  createdUser User? @relation("edition_composition_template_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
  updatedUser User? @relation("edition_composition_template_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
  items EditionCompositionTemplateItem[]

  @@unique([companyUid, name])
  @@index([companyUid, titleUid])
  @@map("dtp_edition_composition_template")
}

model EditionCompositionTemplateItem {
  uid                  String  @id @default(uuid())
  compositionUid       String  @map("composition_uid")
  documentTemplateUid  String  @map("document_template_uid")
  documentName         String  @map("document_name") @db.VarChar(200)
  assigneeUserUid      String? @map("assignee_user_uid")
  sortOrder            Int     @default(0) @map("sort_order")

  composition  EditionCompositionTemplate @relation(fields: [compositionUid], references: [uid], onDelete: Cascade)
  documentTemplate DocumentTemplate @relation(fields: [documentTemplateUid], references: [uid], onDelete: Restrict)
  assigneeUser     User?            @relation("edition_composition_item_assignee", fields: [assigneeUserUid], references: [uid], onDelete: SetNull)

  @@unique([compositionUid, sortOrder])
  @@index([documentTemplateUid])
  @@map("dtp_edition_composition_template_item")
}
```

> `onDelete: Restrict`(템플릿) — 서비스가 사전 `TEMPLATE_IN_USE`(409)로 안내, FK가 경합을 최후 방어.

### 4.4 통합 초기화 트랜잭션 시퀀스 (단일 소스 계약)

`POST /editions/initialize` — 아래 순서를 **정확히** 따른다(재구성·순서 변경 금지):

```
0. 게이트(트랜잭션 밖):
   - titleUid 경로: assertTitleRole(user, titleUid, 'PLANNER')
   - newTitle 경로: resolveCompanyRoles(user) 가 'PLANNER' 포함(ADMIN/OPERATOR는 평가기 단축으로 포함)
1. prisma.$transaction(async (tx) => {
   A. newTitle이면: 회사 쿼터 advisory lock → maxTitles 검사(위반 422 TITLE_LIMIT_EXCEEDED) → tx.title.create
   B. publicationType 확정(titleUid면 tx.title.findFirst) → assertPublicationTypeFields 재사용(DTO가 newTitle 경로 검증)
   C. tx.edition.create(status=DRAFT, forkReason=NEW, parentEditionUid=null, 인쇄 사양 필드: trimW/H·binding·paper·board 포함)
   D. items 순회(각):
      1. tx.documentTemplate.findFirst(uid+companyUid+isUse) → 없음/타회사/비활성 → 404/403/422
      2. content = storage.read(template.storageUid)  (Buffer — 바이트 보존, C-2)
      3. newStorageUid = storage.save('dtp-doc', companyUid, randomUUID(), content, 'json')
      4. savedStorageUids.push(newStorageUid)
      5. tx.document.create(uid=newDocUid, title=item.documentName, storageUid=newStorageUid, version=1, 잠금 해제, createdUserUid=user.uid)
   E. bookName이면: tx.book.create(name=bookName, styleSourceDocUid=첫 문서 uid) → tx.bookDocument.create×N(sortOrder 0..N-1)
   F. assigneeUserUid 집합(중복 제거): assertUserOwnership(사전) → tx.roleAssignment.create×unique(userUid, editionUid=새 에디션, role='EDITOR', effect='ALLOW')
   G. 감사: newTitle이면 Log(TITLE, CREATE) + Log(EDITION, CREATE, metadata={ initialize, documentCount, bookCreated })
})
2. 실패 시: savedStorageUids를 best-effort storage.delete(예외 보호 — fork 패턴)
3. 201 응답: InitializeEditionResponse
```

> 인스턴스 문서는 생성 시점에 템플릿과 **독립**(출처 미기록 — 템플릿 삭제·변경이 기존 문서에 영향 없음). fork와 달리 부모 계보(parentEditionUid)는 없음(`forkReason: NEW`).

---

## 5. WU 상세

### WU 공통 형식

각 WU는 **목표 / 선순 조건 / 원천 패턴 / 대상 파일 / 구현 명세 / 필수 테스트 / 검증 명령 / 완료 기준** 을 포함한다.

> **테스트 작성 규칙(전 WU 공통):** 순수 로직은 실패 가능한 단언(권한 레벨·매트릭스·검증 거부·바이트 동일성). 서비스 통합 테스트는 로컬 DTP DB(`DTP_DATABASE_URL`) 기준. 타이밍 기반 통과(sleep) 금지. 템플릿·초기화의 핵심 단언은 **바이트 동일성**(`Buffer.equals`)이다 — 유사 비교 금지.

---

# Phase A — PLANNER 권한 기반

## WU-A01: DB — `DtpRole.PLANNER` + 회사 스코프 CHECK 완화 마이그레이션

- **목표:** DB 스키마에 `PLANNER` 역할 값이 추가되고, `RoleAssignment` 스코프가 "최대 1개"(둘 다 NULL = 회사 스코프)로 완화된다.
- **선순 조건:** 없음. **사용자 승인 필요**(`db:migrate`).
- **원천 패턴:** `packages/dtp/db/prisma/migrations/20261218000000_init/migration.sql`(900~902행), WU-B07(마이그레이션 수기 SQL 추가 패턴).
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/db/prisma/schema.prisma` — `enum DtpRole`(318행)에 `PLANNER` 추가 + `RoleAssignment`(418행)의 CHECK 주석 갱신(스코프를 "최대 1"로 기술)
  - `[CREATE]` `packages/dtp/db/prisma/migrations/<ts>_planner_role_company_scope/migration.sql`
  - `[MODIFY]` `packages/dtp/db/docs/db-schema.md` — enum 표 + RoleAssignment 제약 기재
- **구현 명세:**
  1. `schema.prisma` — `DtpRole`에 `PLANNER` 추가(철자 정확 — DTO와 동일).
  2. 마이그레이션 생성 후 수기 SQL을 정확히 아래로 작성(원문):

     ```sql
     -- 1) PLANNER 역할 추가
     ALTER TYPE "DtpRole" ADD VALUE 'PLANNER';

     -- 2) 스코프 XOR → 스코프 "최대 1개" (둘 다 NULL = 회사 스코프)
     ALTER TABLE "dtp_role_assignment" DROP CONSTRAINT "chk_scope_xor";
     ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_scope_xor"
       CHECK (num_nonnulls(title_uid, edition_uid) <= 1);
     ```

  3. 주의(검증 필요): `ALTER TYPE ... ADD VALUE`는 PostgreSQL 12+에서 **동일 트랜잭션 내 새 값 미사용 시** 안전하다. 본 DDL은 `'PLANNER'`를 후속 문에서 사용하지 않으므로 Prisma의 단일 트랜잭션 마이그레이션과 호환된다. `chk_subject_xor`(주체 XOR — 정확히 1)는 **변경하지 않는다**.
  4. `db-schema.md` 동기화(enum 값·CHECK 의미 변경).
- **필수 테스트:** 없음(마이그레이션). 단, 적용 후 수동 검증(완료 기준).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-db exec prisma migrate dev --schema prisma/schema.prisma --name planner_role_company_scope --create-only
  # (수기 SQL 편집 후) — 사용자 승인 후 적용:
  pnpm --filter @publix/dtp-db exec prisma migrate dev --schema prisma/schema.prisma
  pnpm --filter @publix/dtp-db exec prisma generate
  pnpm --filter @publix/dtp-db exec tsc --noEmit
  ```
- **완료 기준:**
  - [x] `migrate status` up to date, `prisma generate` 후 `tsc --noEmit` GREEN
  - [x] 수동 검증: `(title_uid NULL, edition_uid NULL)` 행 INSERT 성공(회사 스코프), `(title_uid, edition_uid 둘 다)` INSERT가 `chk_scope_xor` 위반으로 거부
  - [x] `db-schema.md`에 PLANNER enum + 스코프 "최대 1" 제약 기재

## WU-A02: DTO — role enum·스키마 (스코프 "최대 1")

- **목표:** `DtpRole`에 `PLANNER`가 추가되고, `RoleAssignment` 요청 스키마의 스코프 검증이 "둘 다 있으면 거부"(최대 1)로 완화된다.
- **선순 조건:** 없음(DB A01과 독립 — 철자만 일치시키면 됨).
- **원천 패턴:** `packages/dtp/dto/src/role/{role.enum,role.schema}.ts`.
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/dto/src/role/role.enum.ts` — `DTP_ROLE`에 `"PLANNER"` 추가
  - `[MODIFY]` `packages/dtp/dto/src/role/role.schema.ts` — `refineScopeXor`를 "최대 1"로 변경
  - `[MODIFY]` `packages/dtp/dto/src/role/role.schema.test.ts` — 기존 케이스 갱신
  - `[MODIFY]` `packages/dtp/dto/src/index.test.ts` — 배럴 스모크(PLANNER 포함) 갱신
- **구현 명세:**
  1. `DTP_ROLE = ["VIEWER","EDITOR","REVIEWER","APPROVER","OUTPUT","PLANNER"] as const`.
  2. `refineScopeXor` → `refineScopeAtMostOne`:

     ```ts
     const refineScopeAtMostOne = (data, ctx): void => {
       const count =
         (data.titleUid !== undefined && data.titleUid !== null ? 1 : 0) +
         (data.editionUid !== undefined && data.editionUid !== null ? 1 : 0);
       if (count <= 1) return;  // 0 = 회사 스코프(허용), 1 = title/edition 스코프
       ctx.addIssue({ code: z.ZodIssueCode.custom,
         message: "titleUid와 editionUid는 동시에 지정할 수 없습니다", path: ["titleUid", "editionUid"] });
     };
     ```

  3. `createRoleAssignmentSchema`·`updateRoleAssignmentSchema`에서 `refineScopeXor` 호출을 위 함수로 교체. **주체 XOR(`refineSubjectXor`)은 유지**(정확히 1).
- **필수 테스트(`role.schema.test.ts`) — 의도된 계약 변경 명시:**
  1. userUid+deptUid 둘 다 → 실패(유지) / 둘 다 없음 → 실패(유지 — 주체는 여전히 정확히 1)
  2. titleUid+editionUid 둘 다 → 실패(유지)
  3. **titleUid·editionUid 둘 다 없음(회사 스코프) → 성공(변경)**
  4. editionUid만 → 성공 / role·effect enum 외값 → 실패(유지)
  5. `PLANNER`가 유효 role로 파싱됨
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] GREEN [x] `DTP_ROLE`에 PLANNER, 스코프 검증이 "최대 1", 주체 XOR 유지

## WU-A03: DTO — role-evaluator 회사 스코프 레벨 확장

- **목표:** 평가기가 회사 스코프 행(둘 다 NULL)을 6레벨 우선순위로 처리한다.
- **선순 조건:** WU-A02.
- **원천 패턴:** `packages/dtp/dto/src/role/role-evaluator.ts`.
- **대상 파일:** `[MODIFY]` `role-evaluator.ts` + `[MODIFY]` `role-evaluator.test.ts`.
- **구현 명세:**
  1. `AssignmentLevel`을 `0 | 1 | 2 | 3 | 4 | 5`로 확장하고 `resolveAssignmentLevel`을:

     ```ts
     const resolveAssignmentLevel = (a: RoleAssignmentLike): AssignmentLevel => {
       if (a.editionUid !== null) return a.userUid !== null ? 5 : 4;
       if (a.titleUid !== null) return a.userUid !== null ? 3 : 2;
       return a.userUid !== null ? 1 : 0;   // 회사 스코프(둘 다 NULL)
     };
     ```

  2. doc 주석: "5단계" → "6레벨 평가(회사 스코프 포함)". 우선순위 `Edition+User(5) > Edition+Dept(4) > Title+User(3) > Title+Dept(2) > Company+User(1) > Company+Dept(0)`. 동레벨 `DENY > ALLOW`(기존 로직 그대로). ADMIN/OPERATOR 단축 유지.
  3. `resolveAssignmentLevel`의 `null` 반환 경로 제거(회사 스코프가 유효하므로) — 반환 타입을 비-nullable로 좁힌다.
- **필수 테스트(`role-evaluator.test.ts`) — 기존 5단계 시나리오 전량 유지 + 신규:**
  1. 회사 스코프 ALLOW(회사+User)만 → 역할 허용
  2. 회사 스코프 DENY + Title 스코프 ALLOW → 허용(Title 레벨이 상위)
  3. Title DENY + 회사 ALLOW → 거부(Title 레벨이 상위 — 하위 무시)
  4. 회사+User ALLOW vs 회사+Dept DENY → 허용(User가 동일 스코프에서 상위)
  5. 기존: ADMIN 단축, Edition+User > Title+User, 동레벨 DENY>ALLOW, 합집합, 빈 집합 — 무변경 GREEN
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run src/role/role-evaluator.test.ts`
- **완료 기준:** [x] 6레벨 평가 + 기존 시나리오 무회귀 GREEN [x] 평가기 비동기·Prisma import 0건

## WU-A04: DTO — edition-workflow PLANNER 행

- **목표:** 워크플로 매트릭스에 `PLANNER` 행이 추가된다.
- **선순 조건:** WU-A02(`DtpRole` 확장 → `Record<DtpRole,...>`가 컴파일로 행 누락 강제).
- **원천 패턴:** `packages/dtp/dto/src/edition/edition-workflow.ts`.
- **대상 파일:** `[MODIFY]` `edition-workflow.ts` + `[MODIFY]` `edition-workflow.test.ts`.
- **구현 명세:** `ROLE_ACTION_RULES`에 추가:

  ```ts
  PLANNER: [
    { action: "VIEW", statuses: ALL_STATUSES },
    { action: "EDIT", statuses: ["DRAFT"] },
  ],
  ```

- **필수 테스트(`edition-workflow.test.ts`):**
  1. `PLANNER` `EDIT`@`DRAFT` true, `@IN_REVIEW` false
  2. `PLANNER` `VIEW` 전 상태 true, `APPROVE`/`PUBLISH`/`FORK` false
  3. 기존 역할 매트릭스 테스트 무회귀
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run src/edition/edition-workflow.test.ts`
- **완료 기준:** [x] GREEN [x] 매트릭스가 데이터로만 확장(로직 무변경)

## WU-A05: API — edition-guard 회사 스코프 + `resolveCompanyRoles` 신설

- **목표:** 권한 게이트가 회사 스코프 행을 후보로 포함하고, 회사 스코프 역할 조회 함수가 신설된다.
- **선순 조건:** WU-A01(generated client) · WU-A03(평가기).
- **원천 패턴:** `apps/dtp/api/src/lib/edition-guard.ts`.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/api/src/lib/edition-guard.ts`
  - `[MODIFY]` `apps/dtp/api/src/lib/edition-guard.test.ts`
- **구현 명세(정확한 where 절):**
  1. `resolveEditionRoles` — 스코프 OR에 회사 행 추가:

     ```ts
     { OR: [{ editionUid: edition.uid }, { titleUid: edition.titleUid }, { titleUid: null, editionUid: null }] }
     ```

  2. `resolveTitleRoles` — `{ titleUid }` → `{ OR: [{ titleUid }, { titleUid: null, editionUid: null }] }`.
  3. `listViewableEditionUids` — 후보 OR에 회사 행 분기 추가 + `allRows` OR에 `{ titleUid: null, editionUid: null }` 추가(회사 행이 평가에 포함되도록).
  4. `resolveAssignedTitleRolesMap` — 회사 행을 별도 로드; 회사 행이 있으면 후보를 **전사 타이틀**로 확장하고, 타이틀별 평가를 `evaluateEffectiveRoles([...titleRows, ...companyRows], ...)`로 수행. `listAssignedTitleUids`·`listViewableTitleUids`는 이 맵을 소비(시그니처 무변경).
  5. 신설:

     ```ts
     export const resolveCompanyRoles = async (user: AuthUserEntity): Promise<ReadonlySet<DtpRole>> => {
       const rows = await prisma.roleAssignment.findMany({
         where: { companyUid: user.companyUid, AND: [{ OR: buildSubjectOr(user) }, { titleUid: null, editionUid: null }] },
         select: ASSIGNMENT_SELECT,
       });
       return evaluateEffectiveRoles(rows.map(toAssignmentLike), {
         userUid: user.uid, deptUid: user.deptUid, companyRole: user.companyRole,
       });
     };

     export const assertCompanyPlanner = async (user: AuthUserEntity): Promise<void> => {
       if (!(await resolveCompanyRoles(user)).has("PLANNER")) {
         throw new HttpError(403, "Company PLANNER role required", ErrorCode.ROLE_DENIED);
       }
     };
     ```

- **필수 테스트(`edition-guard.test.ts`, DB — 시드: 업체 A/B, PLANNER/EDITOR/무권한 사용자, 회사/Title/Edition 스코프 행):**
  1. 회사 스코프 VIEWER가 모든 Edition에 `VIEW` 허용(`resolveEditionRoles`)
  2. 회사 스코프 PLANNER가 `EDIT`@DRAFT 허용, `EDIT`@IN_REVIEW 거부
  3. Title 스코프 DENY가 회사 스코프 ALLOW를 덮음
  4. `resolveCompanyRoles`: 회사 스코프 PLANNER → `{PLANNER}`, 무권한 → 빈 집합
  5. `listAssignedTitleUids`: 회사 스코프 행 보유 멤버 → 전사 타이틀 반환
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/lib/edition-guard.test.ts`
- **완료 기준:** [x] GREEN [x] 게이트 순서(load→resolve→matrix) 무변경, 회사 스코프만 증설

## WU-A06: API — 생성 게이트 PLANNER + role-assignment 스코프 완화 + `GET /users`

- **목표:** ① Title 생성이 PLANNER+ADMIN/OPERATOR로 제한 ② Edition 생성 게이트가 EDITOR→PLANNER ③ role-assignment 서비스가 회사 스코프 허용 ④ 편집자 배정용 최소 사용자 목록 엔드포인트.
- **선순 조건:** WU-A05.
- **원천 패턴:** `title.service.ts` `create`(164행), `edition.service.ts` `create`(112행), `role-assignment/role-assignment.service.ts`, `admin/user/*`.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/api/src/modules/title/title.service.ts` — `create`에 게이트 추가
  - `[MODIFY]` `apps/dtp/api/src/modules/edition/edition.service.ts` — `create` 게이트 `"EDITOR"`→`"PLANNER"`
  - `[MODIFY]` `apps/dtp/api/src/modules/admin/role-assignment/role-assignment.service.ts` — 스코프 소유권 어설션 조건부화
  - `[CREATE]` `apps/dtp/api/src/modules/user/{user.route,user.controller,user.service}.ts` + `user.service.test.ts` — `GET /users`
  - `[MODIFY]` `apps/dtp/api/src/app.ts` — `/users` 마운트(`/admin` 이전, 콘텐츠 라우트 영역)
  - `[MODIFY]` 관련 서비스 테스트(아래)
- **구현 명세:**
  1. `title.service.create` — `withCompanyQuotaLock` 이전에 `await assertCompanyPlanner(user);`(ADMIN/OPERATOR는 평가기 단축으로 통과).
  2. `edition.service.create` — `assertTitleRole(user, dto.titleUid, "EDITOR")` → `"PLANNER"`. **의도된 동작 변경** — 기존 EDITOR 기반 생성 테스트를 PLANNER 기반으로 갱신.
  3. `role-assignment.service` — create/update 시: `titleUid !== null` → `assertTitleOwnership`, `editionUid !== null` → `assertEditionOwnership`, **둘 다 null → 둘 다 생략**(회사 스코프). 주체 XOR은 DTO가 담당.
  4. `GET /users`(인증 + `requireCompanyScope` + `assertCompanyPlanner`) → `isUse === true` 사용자 `{ uid, name }` 정렬 반환. **편집자 배정용 최소 목록** — 관리자 `/admin/users`와 분리(멤버 접근 가능).
- **필수 테스트(DB):**
  1. title create: 무권한 MEMBER → 403 / 회사 스코프 PLANNER MEMBER → 200 / ADMIN → 200
  2. edition create: Title 스코프 EDITOR만 → **403(동작 변경)** / Title 스코프 PLANNER → 200 / 회사 스코프 PLANNER → 200
  3. role-assignment create: 회사 스코프(둘 다 NULL) → 200; titleUid 소유권 위반 → 403
  4. `GET /users`: PLANNER → 200(uid·name만), 무권한 → 403, 타 회사 격리
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/title/ src/modules/edition/ src/modules/admin/role-assignment/ src/modules/user/`
- **완료 기준:** [x] GREEN [x] 게이트가 D1·D4 결정과 일치 [x] 기존 테스트의 EDITOR→PLANNER 갱신이 명시적으로 기록됨

## WU-A07: UI — role-assignment 다이얼로그 PLANNER + "회사 전체" 스코프

- **목표:** 권한 부여 UI가 PLANNER를 표시하고 회사 스코프를 지원한다.
- **선순 조건:** WU-A02(enum) · (선택) A06(API 동작 일치).
- **원천 패턴:** `apps/dtp/layout/src/components/role-assignment/role-assignment-dialog.tsx`.
- **대상 파일:**
  - `[MODIFY]` `role-assignment-dialog.tsx` — `formatDtpRole`에 `PLANNER → '기획자(PLANNER)'` + 스코프 "회사 전체" 옵션
  - `[MODIFY]` `role-assignment/columns.tsx`(있으면) — PLANNER 라벨
  - `[MODIFY]` 관련 테스트(`columns.test.ts`, 다이얼로그 테스트)
- **구현 명세:**
  1. 역할은 `DTP_ROLE.map`으로 렌더되므로 **PLANNER 옵션은 enum 추가로 자동 반영** — `formatDtpRole` 라벨만 추가.
  2. 스코프 선택: "회사 전체 / 출판물(Title) / 발행본(Edition)" 3택. 회사 전체 선택 시 `titleUid`·`editionUid`를 null로 제출. `SelectValue`는 항상 라벨(RULES.md#select).
- **필수 테스트:** PLANNER 옵션 렌더 / 회사 전체 선택 시 페이로드 `{ titleUid: null, editionUid: null }` / 기존 스코프 동작 유지.
- **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run`
- **완료 기준:** [x] GREEN [x] `SelectValue` raw UUID 미노출

---

# Phase B — 문서 템플릿

## WU-B01: DB — DocumentTemplate 모델

- **목표:** 문서 템플릿 테이블이 생성된다.
- **선순 조건:** 없음. **승인 필요**(`db:migrate`).
- **원천 패턴:** §4.3 모델 원문 + `schema.prisma` 관례 + `Font.titleUid`(하이브리드 SetNull) + `Company`/`Title` 관계 선언.
- **대상 파일:**
  - `[MODIFY]` `schema.prisma` — `DocumentTemplate` 모델 + `Company.documentTemplates`·`Title.documentTemplates`·`User` 관계 추가
  - `[CREATE]` 마이그레이션(`prisma migrate dev --create-only` 후 SQL 확인 — 수기 추가 불필요)
  - `[MODIFY]` `docs/db-schema.md`
- **구현 명세:** §4.3 `DocumentTemplate` 원문 그대로. **규격 컬럼 금지**(C-3). `@@unique([companyUid, name])`(기존 자원 관례).
- **필수 테스트:** 없음(validate). 적용 후 `migrate status` up to date.
- **검증 명령:** `prisma migrate dev --name document_template`(승인 후) → `prisma generate` → `tsc --noEmit`
- **완료 기준:** [x] 테이블 생성 + `db-schema.md` 동기화 [x] 규격 컬럼 0건(C-3)

## WU-B02: Storage — `dtp-doc-template` 파일타입

- **목표:** 템플릿 `DocumentData` JSON 저장 경로가 등록된다.
- **선순 조건:** 없음.
- **원천 패턴:** `packages/dtp/storage/src/file-types.ts`(기존 `'dtp-doc'` 원형).
- **대상 파일:** `[MODIFY]` `file-types.ts` + `[MODIFY]` `storage.test.ts`.
- **구현 명세:** `FILE_TYPES`에 추가:

  ```ts
  'dtp-doc-template': { extensions: ['.json'], partitionByDate: false, pathPrefix: 'doc-template', dateSource: null },
  ```

  경로 계약: `doc-template/{companyUid}/{uid}.json`.
- **필수 테스트:** `buildStoragePath('dtp-doc-template', ...)` 경로 형식 단언 + `validateExtension`(`pdf` 거부, `json` 허용).
- **검증 명령:** `pnpm --filter @publix/dtp-storage exec tsc --noEmit && pnpm --filter @publix/dtp-storage exec vitest run src/storage.test.ts`
- **완료 기준:** [x] GREEN [x] 경로 계약 일치

## WU-B03: DTO — document-template 스키마·응답

- **목표:** 템플릿 요청/응답 DTO가 정의된다.
- **선순 조건:** 없음.
- **원천 패턴:** `packages/dtp/dto/src/{title,document}/*`, `RULES.md#dto`.
- **대상 파일:**
  - `[CREATE]` `packages/dtp/dto/src/document-template/document-template.schema.ts`
  - `[CREATE]` `packages/dtp/dto/src/document-template/document-template.response.ts`
  - `[CREATE]` `packages/dtp/dto/src/document-template/index.ts`
  - `[MODIFY]` `packages/dtp/dto/src/index.ts`
  - `[CREATE]` `document-template.schema.test.ts`
- **구현 명세(계약 원문):**

  ```ts
  // schema.ts
  export const createDocumentTemplateSchema = z.object({
    name: z.string().trim().min(1).max(200),
    titleUid: z.string().uuid().nullable().optional(),  // null/생략 = 업체 공용
    description: z.string().max(4096).optional(),
    data: z.record(z.string(), z.unknown()),            // 불투명 DocumentData (C-1)
  });
  export const updateDocumentTemplateSchema = z.object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(4096).nullable().optional(),
    sort: z.number().int().optional(),
    isUse: z.boolean().optional(),
  });
  export const documentTemplateListQuerySchema = paginationSchema.extend({
    titleUid: z.string().uuid().optional(),             // 있으면: 공용 + 해당 title 전용
    search: z.string().optional(),
  });
  // response.ts (순수 type — 규격 필드 없음, C-3)
  export type DocumentTemplateResponse = {
    uid: string; companyUid: string; titleUid: string | null;
    name: string; description: string | null; sort: number; isUse: boolean;
    createdAt: string; updatedAt: string;
  };
  ```

- **필수 테스트:** create 스키마 유효/무효(name 빈 값 거부, data 비객체 거부) / list 쿼리 파싱.
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] GREEN [x] 응답에 규격(width/height) 컬럼 없음(C-3), 프레임워크 import 0건

## WU-B04: API — document-template CRUD + `readDocumentTemplateContent`

- **목표:** 템플릿 CRUD와, 문서·초기화가 공유하는 **바이트 복제 단일 소스 헬퍼**가 구현된다.
- **선순 조건:** WU-B01 · B02 · B03 · A05(`assertCompanyPlanner`).
- **원천 패턴:** `title.service.ts`(자원 CRUD·PLANNER 게이트), `font.service.ts`(스토리지 저장/삭제 순서), `scope-assertions.ts`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/document-template/{document-template.route,controller,service}.ts` + `index.ts`
  - `[CREATE]` `apps/dtp/api/src/modules/document-template/template-content.ts`(공유 헬퍼)
  - `[MODIFY]` `apps/dtp/api/src/app.ts`(마운트)
  - `[MODIFY]` `packages/core/src/lib/error-codes.ts`(`TEMPLATE_IN_USE` + KR 메시지 — Tier 1 순수 부가)
  - `[CREATE]` `document-template.service.test.ts` + `template-content.test.ts`
- **구현 명세:**
  1. **쓰기 게이트:** `titleUid` 지정 → `assertTitleRole(user, titleUid, "PLANNER")` + `assertTitleOwnership`; 미지정(공용) → `assertCompanyPlanner(user)`.
  2. **읽기 게이트:** `GET /document-templates` — `titleUid` 미지정: 업체 공용(`titleUid: null`)만(멤버 이상). 지정: `assertTitleRole(user, titleUid, "VIEWER")` → 공용 + 해당 Title 전용.
  3. `POST /document-templates` — `createDocumentTemplateSchema` → `data`를 `JSON.stringify` → `Buffer` → `storage.save('dtp-doc-template', companyUid, uid, 'json')` → `tx.documentTemplate.create({ storageUid: 반환 상대경로, ... })`.
  4. `GET /document-templates/:uid`(소유권 후검 404) · `PATCH /:uid`(`updateDocumentTemplateSchema` — name/description/sort/isUse, **titleUid·content는 메타 수정 불가**) · `DELETE /:uid`.
  5. `DELETE` — `editionCompositionTemplateItem.count({ where: { documentTemplateUid: uid } }) > 0` → **409 `TEMPLATE_IN_USE`**. 그 외: DB 삭제 → 스토리지 파일 `storage.delete`(best-effort, 예외 보호).
  6. **`template-content.ts`(단일 소스 헬퍼):**

     ```ts
     export const readDocumentTemplateContent = async (
       companyUid: string, templateUid: string,
     ): Promise<Buffer> => {
       const t = await prisma.documentTemplate.findFirst({ where: { uid: templateUid, companyUid } });
       if (t === null) throw new HttpError(404, "Document template not found", ErrorCode.NOT_FOUND);
       if (!t.isUse) throw new HttpError(422, "Document template is inactive", ErrorCode.VALIDATION_ERROR);
       return storage.read(t.storageUid);   // Buffer — 바이트 보존 (C-2)
     };
     ```

- **필수 테스트(DB + 임시 스토리지):**
  1. PLANNER 생성 → 저장 파일 존재 + `storageUid` 경로 일치 + read-back `Buffer.equals(입력 JSON 버퍼)`
  2. 무권한 멤버 생성 → 403 / Title 전용 템플릿 생성(타 Title) → 403
  3. `readDocumentTemplateContent`: 비활성 → 422, 타회사/없음 → 404
  4. DELETE: 참조하는 구성 항목 존재 시 409 `TEMPLATE_IN_USE`
  5. 목록: `titleUid` 미지정 → 공용만; 지정 → 공용+전용
- **검증 명령:**
  ```bash
  pnpm --filter @publix/core exec tsc --noEmit && pnpm --filter @publix/core exec vitest run   # Tier 1
  pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/document-template/
  pnpm --filter @publix/cts-api exec tsc --noEmit   # Tier 1 CTS 소비자 게이트
  ```
- **완료 기준:** [x] GREEN [x] 데이터 저장이 바이트 보존(C-2) [x] 에러코드 `TEMPLATE_IN_USE`가 core에 등록(기존 코드 무변경)

## WU-B05: API — 템플릿 콘텐츠 교체(stage-and-swap)

- **목표:** 템플릿의 씨앗 데이터를 "새 파일 stage → 포인터 교체 → 이전 파일 정리"로 교체한다(덮어쓰기 금지, C-10).
- **선순 조건:** WU-B04.
- **원천 패턴:** `document.service.ts` `putContent`(고유 경로 stage → 조건부 갱신 → 이전 파일 정리 — §2.4 재사용 패턴).
- **대상 파일:** `[MODIFY]` `document-template.service.ts`(+ `document-template.controller.ts`/`route.ts`), `[MODIFY]` `document-template.service.test.ts`.
- **구현 명세:** `PUT /document-templates/:uid/content { data }` — 게이트 PLANNER → 고유 uuid 경로로 `storage.save('dtp-doc-template', ...)` → 조건부(`uid + companyUid`) `storageUid` 갱신 → 성공 시 이전 파일 `storage.delete`(예외 보호). 실패 시 새 파일 정리.
- **필수 테스트:** 교체 후 read-back이 새 데이터와 `Buffer.equals` / 이전 파일 삭제(존재 0) / 실패 시 새 파일 정리 / 타회사 403.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/document-template/`
- **완료 기준:** [x] GREEN [x] 원본 파일을 제자리 덮어쓰지 않음(stage-then-swap)

## WU-B06: Host — 편집기 "템플릿으로 저장"

- **목표:** 편집기에서 현재 문서를 템플릿으로 저장한다. **layout-editor 수정 0건**(C-7).
- **선순 조건:** WU-B04(API).
- **원천 패턴:** `apps/dtp/layout/src/routes/editor.$documentUid.tsx`(`editorRef` + 헤더), `LayoutEditorHandle.getPageData`(§3 증거).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/components/template/save-as-template-dialog.tsx`(+ `index.ts`)
  - `[MODIFY]` `apps/dtp/layout/src/routes/editor.$documentUid.tsx` — 헤더 "템플릿으로 저장" 버튼 + 다이얼로그 연결
  - `[CREATE]` `save-as-template-dialog.test.tsx`
- **구현 명세:**
  1. 편집기 헤더에 버튼 추가. 클릭 시 `const data = editorRef.current?.getPageData();` — `null`이면 비활성/안내.
  2. `data`에서 `_editorMetadata` 키 **제거**(템플릿은 콘텐츠 씨앗 — UI 상태 비포함). 나머지는 불변(직렬화·규격 그대로 — C-1).
  3. 다이얼로그: 이름/설명/스코프("업체 공용" 또는 "이 출판물"). "이 출판물"은 현재 문서의 edition→title uid(라우트가 이미 사전 조회한 edition 주입 사용).
  4. `POST /document-templates`(body `{ name, titleUid?, description?, data }`) → 성공/에러 배너.
  5. 버튼은 모든 사용자에게 노출하되, PLANNER 미보유자는 서버 403 → 명확한 에러 메시지(능력 조회 엔드포인트는 범위 외 — 계획서에 후속 개선으로 명시).
- **필수 테스트:** 다이얼로그 렌더/제출 페이로드(`_editorMetadata` 제거 단언)/에러 표시(jsdom, fetch 모킹 — 기존 다이얼로그 테스트 패턴).
- **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run`
- **완료 기준:** [x] GREEN [x] `packages/layout-editor` 변경 0건(`git status` 확인) [x] `_editorMetadata` 제거 단언 존재

---

# Phase C — 발행 구성 템플릿

## WU-C01: DB — EditionCompositionTemplate(+Item)

- **목표:** 구성 템플릿 테이블 2개가 생성된다.
- **선순 조건:** WU-B01(템플릿 FK). **승인 필요**.
- **대상 파일:** `[MODIFY]` `schema.prisma`(§4.3 원문) + 마이그레이션 + `docs/db-schema.md`.
- **구현 명세:** §4.3 원문 그대로. `EditionCompositionTemplateItem.documentTemplateUid`는 `onDelete: Restrict`, `assigneeUserUid`는 `SetNull`. `@@unique([compositionUid, sortOrder])`.
- **검증 명령:** `prisma migrate dev --name edition_composition_template`(승인 후) → `prisma generate` → `tsc --noEmit`
- **완료 기준:** [x] 테이블 2개 + FK 무결성 + `db-schema.md` 동기화

## WU-C02: DTO — edition-composition 스키마·응답

- **목표:** 구성 템플릿 DTO.
- **선순 조건:** WU-B03(항목 타입 스타일 참조).
- **대상 파일:** `packages/dtp/dto/src/edition-composition/{edition-composition.schema,response}.ts` + 배럴 + `schema.test.ts`.
- **구현 명세(계약):**

  ```ts
  const editionCompositionItemSchema = z.object({
    documentTemplateUid: z.string().uuid(),
    documentName: z.string().trim().min(1).max(200),
    assigneeUserUid: z.string().uuid().nullable().optional(),
  });
  export const createEditionCompositionSchema = z.object({
    name: z.string().trim().min(1).max(200),
    titleUid: z.string().uuid().nullable().optional(),
    description: z.string().max(4096).optional(),
    items: z.array(editionCompositionItemSchema).min(1),
  });
  export const updateEditionCompositionSchema = z.object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(4096).nullable().optional(),
    sort: z.number().int().optional(),
    isUse: z.boolean().optional(),
  });
  // items 전량 치환은 별도 스키마
  export const replaceEditionCompositionItemsSchema = z.object({
    items: z.array(editionCompositionItemSchema).min(1),
  });
  export const editionCompositionListQuerySchema = paginationSchema.extend({ titleUid: z.string().uuid().optional(), search: z.string().optional() });
  ```

- **필수 테스트:** items 0개 거부 / documentName 빈 값 거부 / 중복 templateUid 허용(다른 문서로 같은 템플릿 재사용 가능 — 순서는 sortOrder로 구분).
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] GREEN [x] 프레임워크 import 0건

## WU-C03: API — edition-composition CRUD(전량 치환 PUT) + 참조 무결성

- **목표:** 구성 템플릿 CRUD. items는 **전량 치환**(차등 patch 없음 — font-policy 패턴).
- **선순 조건:** WU-C01 · C02 · B04(`readDocumentTemplateContent`/소유권 어설션).
- **원천 패턴:** `title.service.ts` `putFontPolicy`(전량 치환), `scope-assertions.ts`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/edition-composition/{edition-composition.route,controller,service}.ts` + `index.ts`
  - `[MODIFY]` `apps/dtp/api/src/app.ts`
  - `[CREATE]` `edition-composition.service.test.ts`
- **구현 명세:**
  1. 게이트: `titleUid` 지정 → `assertTitleRole(PLANNER)`; 공용 → `assertCompanyPlanner`. 목록 읽기는 B04 규칙과 동일(VIEWER).
  2. `POST` — 각 item 검증: `documentTemplateUid` → 소유권(회사) + **스코프 일치**(Title 전용 템플릿은 구성의 `titleUid`와 동일해야, 공용 템플릿은 어디서나) + `assigneeUserUid` → `assertUserOwnership`.
  3. `PUT /:uid/items` — `deleteMany` + 재생성(`sortOrder` 0..N-1), 트랜잭션.
  4. `PATCH /:uid`(메타) · `DELETE /:uid`(Cascade — items 자동 삭제).
- **필수 테스트(DB):**
  1. 생성 → items sortOrder 보존 + read-back
  2. 전량 치환 → 이전 items 소멸, 새 items 반영
  3. 타 Title 전용 템플릿 참조 → 422/403
  4. 타회사 템플릿/사용자 참조 → 403
  5. 템플릿이 삭제 불가(참조 시 `TEMPLATE_IN_USE` — B04와 교차 확인)
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/edition-composition/`
- **완료 기준:** [x] GREEN [x] 전량 치환 원자성(트랜잭션) [x] FK 무결성 + 스코프 일치 검증

## WU-C04: UI — 구성 템플릿 관리(publisher)

- **목표:** publisher 화면에서 구성 템플릿을 작성/관리한다.
- **선순 조건:** WU-C03 · B04(템플릿 목록) · A06(사용자 목록).
- **원천 패턴:** `apps/dtp/layout/src/components/title/font-policy-dialog.tsx`(항목 목록 편집 패턴), `document-picker-dialog.tsx`(문서 선택).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/components/composition/{composition-dialog.tsx,columns.tsx,index.ts}`
  - `[CREATE]` `apps/dtp/layout/src/routes/_publisher/compositions.tsx`(또는 기존 publisher 진입)
  - `[MODIFY]` publisher 내비게이션 + 테스트
- **구현 명세:** 구성 목록(DataTable) + 다이얼로그: 이름/스코프/설명 + 항목 목록(각 행: 문서 템플릿 Select + 문서명 + 편집자 Select + 위/아래/삭제/복제). `PUT /:uid/items`로 저장. `SelectValue` 라벨 규칙 준수.
- **필수 테스트:** 다이얼로그 렌더/항목 추가·삭제·순서/제출 페이로드.
- **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run`
- **완료 기준:** [x] GREEN [x] 구성 템플릿이 publisher(관리자 화면 아님)에서 작성 가능

---

# Phase D — 통합 초기화

## WU-D01: DTO — initializeEditionSchema + edition 필드 검증 도우미 추출

- **목표:** 초기화 요청 스키마와, `createEditionSchema`의 타입별 필드 검증을 **재사용 가능한 도우미**로 추출한다(중복 금지).
- **선순 조건:** WU-B03 · C02 · 기존 `edition.schema.ts`.
- **원천 패턴:** `packages/dtp/dto/src/edition/edition.schema.ts` `createEditionSchema`의 `superRefine`, `title.schema.ts` `createTitleSchema`.
- **대상 파일:**
  - `[MODIFY]` `edition.schema.ts` — `refineEditionFieldsForType(publicationType, fields, ctx)` 도우미 추출, `createEditionSchema`가 이를 호출(동작 불변 — 기존 테스트 GREEN 유지)
  - `[CREATE]` `packages/dtp/dto/src/edition/edition-initialize.schema.ts`
  - `[MODIFY]` `edition.response.ts` — `InitializeEditionResponse` 추가
  - `[CREATE]` `edition-initialize.schema.test.ts`
- **구현 명세(계약 원문):**

  ```ts
  // edition-initialize.schema.ts
  const initializeEditionItemSchema = z.object({
    documentTemplateUid: z.string().uuid(),
    documentName: z.string().trim().min(1).max(200),
    assigneeUserUid: z.string().uuid().optional(),
  });
  // edition 메타·인쇄 사양 (titleUid/publicationType 제외 — 상위에서 결정)
  const initializeEditionFieldsSchema = z.object({
    name: z.string().trim().min(1).max(200),
    dueDate: z.coerce.date().optional(),
    printRun: z.number().int().min(0).optional(),
    outputPresetUid: z.string().uuid().nullable().optional(),
    editionNo: z.number().int().min(1).nullable().optional(),
    printingNo: z.number().int().min(1).nullable().optional(),
    isbn13: z.string().regex(/^\d{13}$/).nullable().optional(),
    volumeNo: z.number().int().min(1).nullable().optional(),
    issueNo: z.number().int().min(1).nullable().optional(),
    coverDate: z.coerce.date().nullable().optional(),
    trimWidthMm: z.number().positive().nullable().optional(),
    trimHeightMm: z.number().positive().nullable().optional(),
    bindingType: bindingTypeSchema.nullable().optional(),
    paperThicknessMm: z.number().positive().nullable().optional(),
    boardThicknessMm: z.number().positive().nullable().optional(),
  });
  export const initializeEditionSchema = z.object({
    titleUid: z.string().uuid().optional(),
    newTitle: createTitleSchema.optional(),
    edition: initializeEditionFieldsSchema,
    bookName: z.string().trim().min(1).max(200).optional(),
    items: z.array(initializeEditionItemSchema).min(1),
  }).superRefine((data, ctx) => {
    const hasTitleUid = data.titleUid !== undefined;
    const hasNewTitle = data.newTitle !== undefined;
    if (hasTitleUid === hasNewTitle) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "titleUid와 newTitle 중 정확히 하나를 지정해야 합니다", path: ["titleUid", "newTitle"] });
      return;
    }
    if (hasNewTitle && data.newTitle !== undefined) {
      refineEditionFieldsForType(data.newTitle.publicationType, data.edition, ctx);  // 재사용
    }
  });
  ```

  `InitializeEditionResponse`(response.ts):

  ```ts
  export type InitializeEditionResponse = {
    edition: EditionResponse;
    documents: DocumentResponse[];
    book: BookSummaryResponse | null;
    createdTitle: TitleResponse | null;
    assignments: RoleAssignmentResponse[];
  };
  ```

- **필수 테스트:** titleUid/newTitle 둘 다 또는 둘 다 없음 → 실패 / newTitle(BOOK) + printingNo 누락 → 실패(재사용 도우미 동작) / titleUid 경로(타입 필드 검증 스킵) → 성공 / items 0개 → 실패 / `createEditionSchema` 기존 테스트 무회귀(도우미 추출).
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] GREEN [x] 타입별 필드 검증 단일 소스(createEditionSchema와 initialize가 공유)

## WU-D02: API — document.service create 템플릿 경로

- **목표:** 문서 생성 시 `documentTemplateUid`로 템플릿을 바이트 복제한다.
- **선순 조건:** WU-B04(`readDocumentTemplateContent`).
- **원천 패턴:** `document.service.ts` `create`(74~114행), `document.schema.ts`.
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/dto/src/document/document.schema.ts` — `createDocumentSchema`에 `documentTemplateUid` optional 추가
  - `[MODIFY]` `apps/dtp/api/src/modules/document/document.service.ts` — `create` 분기
  - `[CREATE]`/`[MODIFY]` `document.service.test.ts`
- **구현 명세:** `create`에서:

  ```ts
  const initialContent = dto.documentTemplateUid !== undefined
    ? await readDocumentTemplateContent(companyUid, dto.documentTemplateUid)   // Buffer (C-2)
    : buildMinimalDocumentData(...);  // 이 행은 WU-D03에서 무인자화 — 현재는 유지
  ```

  `documentTemplateUid` 경로에서 `storage.save('dtp-doc', companyUid, uid, initialContent, 'json')` — Buffer를 그대로 저장.
- **필수 테스트:** 템플릿 경로 생성 → 문서 content `Buffer.equals(템플릿 데이터)` / 비활성 템플릿 → 422 / 없는 템플릿 → 404 / 기존 최소 경로 무회귀.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/document/`
- **완료 기준:** [x] GREEN [x] 템플릿 → 문서가 바이트 동일(C-2) [x] 서버가 DocumentData를 파싱하지 않음

## WU-D03: API — 규격 상속 제거 (`buildMinimalDocumentData` 무인자화) **[동작 변경]**

- **목표:** Edition 재단 사양의 문서 규격 상속을 제거한다(규격소스 = 템플릿, D2·D7). Edition 재단 사양은 인쇄 사양(책등 계산)으로만 남는다.
- **선순 조건:** WU-D02(같은 파일 — 순차).
- **원천 패턴:** `placement-sync.ts` `buildMinimalDocumentData`(61~90행), `book.service.ts`(395행).
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/api/src/modules/document/placement-sync.ts` — 시그니처 `(trimWidthMm?, trimHeightMm?)` → `()`
  - `[MODIFY]` `apps/dtp/api/src/modules/document/document.service.ts` — 호출부 `buildMinimalDocumentData(...)` → `buildMinimalDocumentData()`
  - `[MODIFY]` `apps/dtp/api/src/modules/book/book.service.ts` — 395행 호출부 동일
  - `[MODIFY]` 관련 테스트 기대값 갱신(아래)
- **구현 명세:** `buildMinimalDocumentData`가 항상 `DEFAULT_PAGE_WIDTH_MM(210)`/`DEFAULT_PAGE_HEIGHT_MM(297)` 사용(인자 제거). `DEFAULT_*` 상수 유지. doc 주석: "규격은 템플릿이 소유 — 빈 문서는 A4 기본값".
- **필수 테스트:**
  1. `buildMinimalDocumentData()` → width 210 / height 297(무인자 단언)
  2. document create(템플릿 없음): edition 재단 사양 있어도 문서는 A4(상속 제거 단언 — 기존 "상속 반영" 케이스는 A4 기대값으로 갱신)
  3. book.service 최소 문서 생성 경로 무회귀(기존 테스트 갱신)
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/document/ src/modules/book/`
- **완료 기준:** [x] GREEN [x] 문서 생성이 edition trim을 읽지 않음(`grep trimWidthMm` 0건 — placement-sync/document.service/book.service 내) [x] 변경 사유 기록(C-10)

## WU-D04: API — edition-initialize 서비스(트랜잭션)

- **목표:** 통합 초기화 트랜잭션(§4.4 원문)을 구현한다.
- **선순 조건:** WU-D01 · D02 · A06(PLANNER 게이트·`GET /users`).
- **원천 패턴:** `edition.service.ts` `fork`(트랜잭션·`savedStorageUids`·`docUidMap`·고아 정리), `scope-assertions.ts`(쿼터·소유권), `log.service.ts`(감사).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/edition/edition-initialize.ts` — 서비스 로직(라우트/컨트롤러는 D05)
  - `[CREATE]` `apps/dtp/api/src/modules/edition/edition-initialize.test.ts`
- **구현 명세:** §4.4 시퀀스 원문을 정확히 구현(순서·트랜잭션·고아 정리). 주의:
  - `storage.read`/`storage.save`는 fork와 동일하게 **트랜잭션 내부**에서 수행(`savedStorageUids` 추적).
  - Title 쿼터: `withCompanyQuotaLock` 또는 동일 advisory lock을 트랜잭션 내에서 재사용(§2.4 — 정확한 호출 형태는 `scope-assertions.ts` 원형 확인).
  - `newTitle` 경로의 `createTitleSchema` 파싱은 컨트롤러(D05)가 담당; 서비스는 이미 파싱된 필드를 받는다.
  - `assertUserOwnership`은 트랜잭션 밖에서 assignee 집합에 대해 사전 수행.
  - 감사: `logService.log(actor, { action: CREATE, module: TITLE|EDITION, ... })` best-effort.
- **필수 테스트(DB — 시드: PLANNER/EDITOR/무권한, 템플릿 2, 구성 참조 템플릿):**
  1. `newTitle`+items 2+bookName → Edition DRAFT + 문서 2(각 content가 템플릿 바이트와 `Buffer.equals`) + Book(문서 2, `styleSourceDocUid`=첫 문서) + RoleAssignment(배정자 EDITOR@edition)
  2. `titleUid` 경로: Title 스코프 PLANNER 성공 / EDITOR만 → 403
  3. 존재하지 않는 `documentTemplateUid` → 404 + **전체 롤백(행 0) + 고아 파일 0**(스토리지 디렉터리 단언)
  4. `newTitle` 쿼터 초과 → 422 `TITLE_LIMIT_EXCEEDED` + 롤백
  5. 동일 assignee 중복 items → 배정 1건
  6. 감사 로그 행 존재(EDITION CREATE, metadata.initialize)
  7. `newTitle` 중복명 → 422
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/edition/edition-initialize.test.ts`
- **완료 기준:** [x] 7시나리오 GREEN [x] 트랜잭션 외 스토리지 쓰기 0건 [x] 부분 실패 롤백 + 고아 정리

## WU-D05: API — initialize 라우트·컨트롤러·마운트 + ENDPOINT.md

- **목표:** 엔드포인트를 노출하고 계약 문서를 동기화한다.
- **선순 조건:** WU-D04.
- **원천 패턴:** `edition.route.ts`/`edition.controller.ts`(`.safeParse()`→422, 응답 봉투), `app.ts` 마운트 순서.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/api/src/modules/edition/edition.route.ts` — `POST /editions/initialize`(단, `POST /editions`(컬렉션)보다 **먼저** 등록 — 경로 충돌 방지)
  - `[MODIFY]` `apps/dtp/api/src/modules/edition/edition.controller.ts` — `initialize` 핸들러(`initializeEditionSchema.safeParse` → 422, 서비스 호출 → 201)
  - `[MODIFY]` `apps/dtp/api/ENDPOINT.md` — 부록 B와 동기화
- **구현 명세:** `authenticate` + `requireCompanyScope` 하에 마운트(기존 edition 모듈 동일). 응답 201 + `InitializeEditionResponse`.
- **필수 테스트:** 라우트 레벨 — 무권한 403 / 검증 실패 422 / 201 응답 봉투 형태(통합은 D04에서).
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/edition/`
- **완료 기준:** [x] GREEN [x] ENDPOINT.md가 부록 B와 100% 일치

---

# Phase E — 마법사 UI

## WU-E01: UI — "새 발행 만들기" 딥 마법사 다이얼로그

- **목표:** publisher 화면에서 한 다이얼로그로 편집 가능 상태까지 생성한다(D3).
- **선순 조건:** WU-D05 · C04(구성 템플릿) · B06(템플릿 저장) · A06(사용자 목록).
- **원천 패턴:** `edition-dialog.tsx`(`EditionForm` 필드·검증기), `document-picker-dialog.tsx`, `_publisher/index.tsx`(툴바).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/components/initialize/initialize-wizard-dialog.tsx`(+ `index.ts`)
  - `[MODIFY]` `apps/dtp/layout/src/routes/_publisher/index.tsx` — 툴바 "새 발행 만들기" 버튼
  - `[CREATE]` `initialize-wizard-dialog.test.tsx`
- **구현 명세(4단계 — 단일 다이얼로그 내 단계 전환):**
  1. **출판물:** 기존 Title 선택(`GET /titles?mine=true`) 또는 "새 출판물"(`newTitle` 필드). 선택 Title의 `publicationType`으로 이후 필드 전환.
  2. **발행본:** name/마감/부수/출력프리셋 + BOOK(판·쇄·ISBN) 또는 MAGAZINE(권·호·표지일) + 인쇄 사양(제본·종이·표지 두께·재단 폭/높이). 필드 검증은 `edition-dialog.tsx`의 순수 검증기 재사용(중복 금지 — 필요 시 공용 추출).
  3. **구성·배정:** 구성 템플릿 선택(`GET /edition-compositions`) → 항목 전개(편집 가능), 또는 수동 행 추가. 각 행: 문서 템플릿 Select(`GET /document-templates`)+문서명+편집자 Select(`GET /users`)+복제/삭제. "복제" 버튼으로 동일 템플릿 N개(장 수).
  4. **검토·생성:** 요약 표시 → `POST /editions/initialize` → 성공 시 `navigate('/editor/$documentUid', 첫 문서 uid)`.
  - `SelectValue` 라벨 규칙 준수. 에러(403/422/404)는 인라인 배너.
- **필수 테스트:** 단계 전환 / 구성 템플릿 전개 → items 페이로드 / newTitle vs titleUid 페이로드 / 제출 성공 시 navigate(첫 문서) / 에러 표시.
- **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run`
- **완료 기준:** [x] GREEN [x] 한 다이얼로그에서 초기화 완료(D3) [x] 필드 검증 재사용(중복 0)

## WU-E02: UI — 발행본 뷰 고도화(계층형·상태/복제/문서 추가 이관)

- **목표:** publisher의 발행본 화면이 기획·상태 전이를 담당한다(관리 화면이 아님).
- **선순 조건:** WU-D02(문서 템플릿 추가) · A07(스코프 UI).
- **원천 패턴:** `editions.$titleUid.tsx`(현재 평탄 목록), `EditionStatusDialog`/`ForkDialog`/`DocumentDialog`(재사용).
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/routes/_publisher/editions.$titleUid.tsx` — 에디션 섹션 구조로 재구성
  - `[MODIFY]` `apps/dtp/layout/src/components/document/document-dialog.tsx` — `documentTemplateUid` Select 추가(선택 시 규격 출처 표시 라벨)
  - `[MODIFY]` 관련 테스트
- **구현 명세:**
  1. 각 Edition 헤더: 이름 + 상태 배지 + 액션(상태 변경 `EditionStatusDialog` / 복제 `ForkDialog` / 문서 추가 `DocumentDialog`).
  2. 하위 문서 행: 편집기 열기.
  3. `DocumentDialog` — 템플릿 Select(공용+Title 전용), 선택 안 하면 빈 문서(A4), 템플릿 선택 시 "규격: 이 템플릿" 표시.
  4. Edition 추가 버튼(`EditionDialog`) — 서버 PLANNER 게이트.
- **필수 테스트:** 에디션 섹션 렌더 / 상태·복제 다이얼로그 연결 / 문서 추가에 템플릿 Select + 페이로드(`documentTemplateUid`).
- **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run`
- **완료 기준:** [x] GREEN [x] 상태 전이·문서 생성이 publisher에서 가능 [x] admin 화면에 의존하지 않음

---

# Phase F · G — 정리·검증

## WU-F01: UI — admin 축소(4페이지 제거 — **삭제 승인 필요**)

- **목표:** admin의 title/edition/document/book 페이지를 제거하고 admin을 자원·계정·권한·템플릿 관리로 축소한다(§5.6 분석 방향).
- **선순 조건:** WU-E01 · E02(기능 이관 완료 후).
- **원천 패턴:** `apps/dtp/layout/src/routes/admin/*`, `components/layout/admin-shell.tsx`(내비).
- **대상 파일:**
  - `[DELETE]` `apps/dtp/layout/src/routes/admin/{title,edition,document,book}/` (4개 — **사용자 승인 필요**)
  - `[MODIFY]` `apps/dtp/layout/src/components/layout/admin-shell.tsx` — 내비 항목 제거
  - `[MODIFY]` 라우트 트리 관련 테스트
  - **주의:** `components/{title,edition,document,book}/*`는 publisher가 재사용하므로 **유지**한다(삭제 대상은 admin 라우트 파일·내비만).
- **구현 명세:** admin은 role-assignment·font·color·unit·output-preset·output-job·user·dept(+필요 시 템플릿 관리로의 진입)만 유지.
- **필수 테스트:** admin 내비에 title/edition/document/book 부재 단언 / publisher 라우트는 무회귀.
- **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run`
- **완료 기준:** [x] GREEN [x] admin 축소 완료 [x] 공용 컴포넌트 보존

## WU-G01: E2E + 통합 게이트

- **목표:** 전 스택 통합 검증 + CTS 무회귀.
- **선순 조건:** 전체.
- **원천 패턴:** `e2e/dtp/`(기존 시나리오 1~7), `apps/dtp/layout` dev 서버 + API + 데몬 기동.
- **대상 파일:**
  - `[CREATE]` `e2e/dtp/tests/initialize-flow.spec.ts` + `README.md` 갱신
- **구현 명세(시나리오):** 부트스트랩 → 회사 스코프 PLANNER 부여(`/admin/role-assignments` 또는 `/system` 시드) → MEMBER 로그인 → 편집기에서 문서 열어 "템플릿으로 저장"(API 경유 — `getPageData` 결과 POST) → "새 발행 만들기" 마법사(구성 템플릿 또는 수동 항목) → 초기화 → 에디션 DRAFT + 문서 N(템플릿 규격) + Book + 편집자 배정 단언 → 첫 문서 편집기 열기.
- **검증 명령(순서대로 전부 GREEN):**
  ```bash
  pnpm -r typecheck
  pnpm -r --workspace-concurrency=1 test
  pnpm test:e2e:dtp           # DTP E2E (기존 7 + 신규 1)
  pnpm test:e2e              # CTS MCP e2e 49/49 — CTS 무회귀
  ```
- **완료 기준:**
  - [x] 전 워크스페이스 typecheck·test GREEN
  - [x] initialize E2E 통과(마법사 → 편집 가능 상태)
  - [x] CTS 무회귀 49/49, `packages/layout-element`·`packages/layout-editor`·`packages/cts/*`·`apps/cts/*` 수정 0건(`git status` 확인)

---

## 부록 A — 에러코드 추가

| 코드 | 상태 | 의미 | 위치 |
| --- | --- | --- | --- |
| `TEMPLATE_IN_USE` | 409 | 문서 템플릿이 구성 템플릿에 참조되어 삭제 불가 | `packages/core/src/lib/error-codes.ts`(WU-B04, KR 메시지 포함) |

> 기존 에러코드(`NOT_FOUND`/`ROLE_DENIED`/`VALIDATION_ERROR`/`EDITION_*`/`TITLE_LIMIT_EXCEEDED` 등)는 변경하지 않는다(§1.6 Tier 1 — 순수 부가만).

## 부록 B — 신규 엔드포인트 계약

| 메서드·경로 | 게이트 | 성공 | 실패(주요) |
| --- | --- | --- | --- |
| `GET /users` | 인증 + 회사 스코프 + `assertCompanyPlanner` | 200 `{ items: [{ uid, name }] }` | 403 `ROLE_DENIED` |
| `POST /document-templates` | PLANNER(타이틀/회사) | 201 `DocumentTemplateResponse` | 403/404/422 |
| `GET /document-templates?titleUid=` | 멤버(VIEWER) | 200 목록 | 403 |
| `GET/PATCH/DELETE /document-templates/:uid` | 읽기 멤버 / 쓰기 PLANNER | 200/200/204 | 404/403/409 `TEMPLATE_IN_USE` |
| `PUT /document-templates/:uid/content` | PLANNER | 200 | 404/403 |
| `POST /edition-compositions` | PLANNER | 201 | 403/404/422 |
| `GET/PATCH/DELETE /edition-compositions/:uid` | 읽기 멤버 / 쓰기 PLANNER | 200/200/204 | 404/403 |
| `PUT /edition-compositions/:uid/items` | PLANNER | 200 | 403/404/422 |
| `POST /editions/initialize` | PLANNER(타이틀/회사) | **201** `InitializeEditionResponse` | 403/404/409/422 |

> 응답 봉투: 성공 `{ ok: true, data }`, 실패 `{ ok: false, message, code }`, 204 본문 없음(기존 규약).

## 부록 C — 마이그레이션 SQL 원문(WU-A01)

```sql
-- 1) PLANNER 역할 추가
ALTER TYPE "DtpRole" ADD VALUE 'PLANNER';

-- 2) 스코프 XOR → 스코프 "최대 1개" (둘 다 NULL = 회사 스코프)
ALTER TABLE "dtp_role_assignment" DROP CONSTRAINT "chk_scope_xor";
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_scope_xor"
  CHECK (num_nonnulls(title_uid, edition_uid) <= 1);
```

---

## 부록 D — 결정 요약(D1~D9) 대비 완료 추적표

| 결정 | 완료 WU | 검증 |
| --- | --- | --- |
| D1 PLANNER | A01~A07 | 권한 평가기·매트릭스·게이트·UI |
| D2 규격소스=템플릿 | B01~B05, D02, D03 | 문서 생성이 템플릿 바이트 복제 + 상속 제거 |
| D3 딥 초기화 | D04, D05, E01 | initialize 트랜잭션 + 마법사 |
| D4 Title=PLANNER | A06 | title.service 게이트 |
| D5 통합 엔드포인트 | D04, D05 | 단일 트랜잭션 |
| D6 구성 템플릿 엔티티 | C01~C04 | 별도 모델+Item |
| D7 재단=인쇄사양 | D03 | 문서 상속 제거, Edition 필드 유지 |
| D8 Title 오버라이드 | B01, B03, C02 | `titleUid?` 스코프 |
| D9 템플릿 작성 표면 | B06(편집기), C04(publisher) | layout-editor 0건 |

---

## 부록 E — 구현 검증·정돈 로그 (2026-12-22)

> 구현 에이전트 완료 보고 후, 검증 에이전트가 WU-A01~G01 전 범위를 대상으로 계획 준수·중복·엔진우선·품질을 검증하고 발견된 결함을 직접 수정했다.

### E.1 검증 게이트 결과 (수정 후 최종)

- `pnpm -r typecheck` GREEN (전 워크스페이스, 오류 0건).
- `pnpm -r --workspace-concurrency=1 test` GREEN (DB 통합·단위·jsdom 전체, 연속 2회 무실패).
- `pnpm test:e2e:dtp` **10 passed** (8 스펙 파일 — 기존 7 + `initialize-flow` 2테스트).
- `pnpm test:e2e` (CTS MCP E2E) **49/49** — CTS 무회귀.
- 하드 제약 확인: `packages/layout-element`·`packages/layout-editor`·`packages/cts/*`·`apps/cts/*` 수정 **0건** (`git status` 확인).
- WU-D03 단언 확인: `placement-sync.ts`·`document.service.ts`·`book.service.ts`에 `trimWidthMm`/`trimHeightMm` 참조 0건.

### E.2 발견·수정한 결함 (검증 에이전트 직접 수정)

1. **[결함] `DELETE /system/companies/:uid` FK 회귀 (500).** Phase C의 `EditionCompositionTemplateItem → DocumentTemplate` `ON DELETE RESTRICT`(§4.3 계획대로)가 회사 삭제 캐스케이드를 차단 — 구성 항목이 문서 템플릿을 참조한 회사는 삭제 시 `dtp_edition_composition_template_item_document_template_uid_fke` 위반으로 실패. E2E `afterAll`의 회사 정리가 조용히 실패해 잔여 회사 7건이 DB에 남아 있었다(결함의 실증). `system/company/company.service.ts`의 `delete`를 `prisma.$transaction`으로 감싸 **구성 템플릿 먼저 삭제(→ Item 캐스케이드) 후 회사 삭제**로 FK-세이프 순서화. `company.service.test.ts`에 회귀 테스트 추가(구성 항목이 템플릿을 참조하는 회사 삭제 → 204, 행 0건 단언). 잔여 회사 7건 전부 정리 완료, E2E 재실행 후 잔여 0건 확인.
2. **[중복 제거] `toJsonInput`.** `edition-initialize.ts`가 `title.service.ts`의 동일 구현을 복제. `title.service.ts`에서 export(단일 소스화)하고 initialize는 import로 대체.
3. **[중복 제거] `formatRoleAssignment`.** `edition-initialize.ts`의 `formatAssignment`가 `role-assignment.service.ts`의 포매터와 동일 매핑. 원본을 export해 재사용, 복제본 제거.
4. **[중복 제거] 구성 아이템 검증.** `initialize-wizard-dialog.tsx`의 `validateInitializeItems`가 `composition-dialog.tsx`의 검증 로직과 동일. `composition-dialog.tsx`에 `validateCompositionItems`를 추출·export(단일 소스)하고, 다이얼로그의 `validateCompositionForm`과 마법사가 모두 이를 재사용. 마법사 테스트 import 경로 갱신.
5. **[문서] `role.enum.ts` stale 주석.** "DTP 5-stage permission model" → PLANNER 추가 후 6역할 현실에 맞게 갱신(기획·편집·검토·승인·출력 + VIEWER).
6. **[문서] `e2e/dtp/README.md` Last recorded run 갱신.** initialize-flow 포함 10 passed 기록으로 갱신.

### E.3 계획 준수 확인 결과 (무결 판정 항목 발췌)

- **C-1/C-2 (불투명 JSON·바이트 보존):** 서버의 `DocumentData` 파싱 0건, 템플릿→문서는 `storage.read`→`storage.save` Buffer 직통(`Buffer.equals` 단언 테스트 + E2E 규격 단언).
- **C-3 (규격 단일 소스):** `DocumentTemplate`에 규격 컬럼 0건, 응답 타입에도 없음.
- **C-4 (권한 단일 소스):** 게이트가 `evaluateEffectiveRoles`/`canPerformEditionAction`만 사용, 매트릭스 재구현 0건.
- **C-9 (정직한 일반화):** 스코프 CHECK `num_nonnulls(title_uid, edition_uid) <= 1` 원문 그대로, 주체 XOR 유지.
- **§4.4 시퀀스:** initialize 트랜잭션이 게이트→쿼터→Title→타입검증→Edition→문서(바이트복제)→Book→배정(중복제거)→감사→고아 정리 순서를 정확히 따름. 감사 로그는 WU-D04 명세대로 서비스 내부 best-effort(서비스 직접 호출 테스트가 감사 행을 단언하므로 서비스 레벨이 계약).
- **WU-D01 도우미:** `refineEditionFieldsForType` 단일 소스를 `createEditionSchema`와 initialize가 공유, 기존 테스트 무회귀.
- **라우트 순서:** `POST /editions/initialize`가 `POST /editions`보다 먼저 등록.
- **SelectValue 라벨 규칙(RULES.md#select):** 마법사·다이얼로그 전 Select가 라벨 표기, raw UUID 노출 0건.
- **필수 테스트:** 전 WU의 계획 명세 단언(PLANNER 매트릭스, 6레벨 평가, 스코프 최대1, TEMPLATE_IN_USE, 바이트 동일성, 롤백·고아 0, 쿼터 422, 배정 중복 제거, 감사 metadata, `_editorMetadata` 제거, 마법사 페이로드/navigate)이 실제 존재하고 GREEN.

### E.4 참고 (코드 무결, 환경 기록)

- 초기 E2E 실행에서 `initialize-flow`가 1회 실패했으나 원인은 **stale vite 캐시**(장기 구동 dev 서버가 마지막 파일 쓰기를 반영하지 않음 — 서버 재시작으로 해결, 이후 전 스펙 GREEN). 구현 코드 결함 아님.
- `packages/layout-editor`의 TOC undo 통합 테스트가 풀 스위트 고부하 상황에서 1회 플래키하게 실패(격리 실행 3/3 통과, 전체 스위트 연속 2회 GREEN). 본 계획 무관 파일(수정 0건)이라 별도 처리하지 않음.
- 검증 중 기동한 CTS API/CTS layout/DTP system/pdf-gen 데몬은 검증 후 정지, DTP API(3100)는 `--watch`로 재기동(잔여 테스트 회사·검증 회사 전부 정리 완료).

---

## 부록 F — 2차 독립 검증·전수 수정 로그 (2026-12-22)

> 부록 E를 신뢰하지 않고 백엔드·공유 패키지 검증 에이전트와 프론트엔드·E2E 검증 에이전트 2개를 병렬로 실행해 독립 감사를 수행했다. 발견된 HIGH·MEDIUM·LOW·TRIVIAL 결함 전 건을 직접 수정하고 검증했다.

### F.1 검증 게이트 결과 (수정 후)

| 대상 | 타입체크 (`tsc --noEmit`) | 테스트 (`vitest run`) |
| --- | --- | --- |
| `@publix/dtp-dto` | PASS | PASS (14/14 파일, 80/80) |
| `@publix/dtp-storage` | PASS | PASS (1/1 파일, 8/8) |
| `@publix/dtp-api` | PASS | 샌드박스 내 PostgreSQL 미연결로 DB 통합 테스트 차단 (미실행) |
| `@publix/dtp-layout` | PASS | PASS (23/23 파일, 82/82) |
| `e2e/dtp` | — | 실행 서버·DB 필요로 정적 검토만 수행 |

- 하드 제약 재확인: `packages/layout-element`·`packages/layout-editor`·`packages/cts/*`·`apps/cts/*` 수정 **0건**.

### F.2 발견·수정한 결함 (백엔드·공유 패키지)

1. **[HIGH / 보안·스코프] `DocumentService.create`의 `documentTemplateUid` 출판물 스코프(`titleUid`) 검증 누락.**
   - 같은 회사 내 Title B 전용 템플릿을 Title A 문서로 복제할 수 있었고, 타 업체 템플릿도 `404`로만 반환되어 `ENDPOINT.md`의 `403 SCOPE_MISMATCH` 계약과 불일치했다.
   - `apps/dtp/api/src/modules/document-template/template-content.ts`: `titleUid` 선택 인자 추가, 타 업체 템플릿 `403 SCOPE_MISMATCH`, 타 출판물 전용 템플릿 `422 VALIDATION_ERROR` 차단.
   - `apps/dtp/api/src/modules/document/document.service.ts`: `readDocumentTemplateContent(companyUid, dto.documentTemplateUid, edition.titleUid)` 호출.
2. **[HIGH / 데이터 유실 위험] `edition-initialize.ts` 커밋 후 감사 로그가 스토리지 롤백 `try/catch` 내부에 포함.**
   - `prisma.$transaction` 커밋 뒤 `logService.log`·응답 포맷팅에서 예외가 발생하면 이미 커밋된 문서 JSON 파일이 `storage.delete`로 삭제될 위험이 있었다.
   - `apps/dtp/api/src/modules/edition/edition-initialize.ts`: `logService.log` 및 응답 포맷팅을 롤백 `try/catch` 바깥으로 이동.
3. **[HIGH / 권한·UX] `PLANNER`(MEMBER) 계정에서 `/admin/output-presets` 403 무음 실패.**
   - `apps/dtp/api/src/modules/resource/resource.route.ts`·`resource.controller.ts`: 기존 `OutputPresetService`를 재사용해 멤버 접근 가능한 `GET /resources/output-presets` 추가.
   - `apps/dtp/api/ENDPOINT.md`: 엔드포인트 계약 문서 동기화.
4. **[MEDIUM / 경합·에러 계약] `DocumentTemplateService.delete` TOCTOU `P2003` 미매핑.**
   - `apps/dtp/api/src/modules/document-template/document-template.service.ts`: `prisma.documentTemplate.delete`의 `P2003`을 `409 TEMPLATE_IN_USE`로 매핑.
5. **[MEDIUM / 동시성·고아 파일] `DocumentTemplateService.replaceContent` 이전 `storageUid` 트랜잭션 외부 조회 경합.**
   - 동시 호출 시 두 요청이 같은 `old` 경로를 읽어 먼저 커밋된 새 파일이 고아화될 수 있었다.
   - 트랜잭션 내부에서 `current.storageUid`를 읽고 업데이트된 행을 반환하도록 수정(후속 `loadOwned` 중복 쿼리도 제거). `create`의 중복 `assertTitleOwnership` 호출도 제거.
6. **[MEDIUM / N+1·검증 누락] `EditionCompositionService.validateItems`.**
   - `apps/dtp/api/src/modules/edition-composition/edition-composition.service.ts`: `findMany` 단일 일괄 조회로 교체, `isUse` 활성 검증 추가, 누락 시 `404`(기존 `?? null` 폴백 제거), `assigneeUserUid` 중복 제거.
7. **[MEDIUM / 중복] `parseOrNext` 컨트롤러 헬퍼 중복.**
   - `apps/dtp/api/src/lib/parse-or-next.ts`로 추출하고 `document-template.controller.ts`·`edition-composition.controller.ts`에서 재사용. 목록 응답의 `page` 조건 스프레드도 `page !== undefined`로 교정.
8. **[MEDIUM / 누락 테스트] WU-D05 `POST /editions/initialize` 라우트 레벨 테스트 신설.**
   - `apps/dtp/api/src/modules/edition/edition-initialize.route.test.ts`: `supertest` 기반 `403 ROLE_DENIED`·`422 VALIDATION_ERROR`·`201 { ok: true, data }` 봉투 검증 추가(`bcrypt` + `createApp()` + `/auth/login` 패턴 준수).
9. **[LOW/TRIVIAL] DTO·배럴·성능 정돈.**
   - `packages/dtp/dto/src/edition/edition.schema.ts`: `isbn13Schema` export, `refineEditionFieldsForType`에 `pathPrefix` 선택 인자 추가.
   - `packages/dtp/dto/src/edition/edition-initialize.schema.ts`: `isbn13Schema` 재사용, `["edition"]` pathPrefix 전달, `MAX_NAME_LENGTH` 상수화 (`edition-initialize.schema.test.ts`에 `["edition", "printingNo"]` 경로 단언 추가).
   - `packages/dtp/dto/src/document-template/document-template.schema.ts`·`edition-composition.schema.ts`: `MAX_NAME_LENGTH`·`MAX_DESCRIPTION_LENGTH` 상수화.
   - `packages/dtp/dto/src/document-template/index.ts`·`edition-composition/index.ts`: 순수 타입 응답에 `export type *` 배럴 규칙 적용.
   - `apps/dtp/api/src/modules/edition/edition-initialize.ts`: `tx.bookDocument.createMany` 일괄 삽입.
   - `apps/dtp/api/src/modules/edition/edition.service.ts`: `PublicationType` 타입 재사용.

### F.3 발견·수정한 결함 (프론트엔드·호스트·E2E)

1. **[HIGH / 권한·UX] `InitializeWizardDialog`·`EditionListPage`의 `/admin/output-presets` 호출.**
   - `apps/dtp/layout/src/components/initialize/initialize-wizard-dialog.tsx`·`apps/dtp/layout/src/routes/_publisher/editions.$titleUid.tsx`: `/resources/output-presets`로 전환.
2. **[HIGH / 기능·UX] `CompositionDialog` 삭제 부재·수정 시 스코프 무음 무시·부분 저장 안내 부족.**
   - `apps/dtp/layout/src/components/composition/composition-dialog.tsx`: 수정 모드에서 `scope`/`titleUid` `<Select>` 비활성화 + 안내 문구, 삭제 버튼 + `AlertDialog` 확인 추가, `PATCH` 성공 후 `PUT /items` 실패 시 목록 갱신 및 부분 저장 안내 메시지 노출, 스코프/출판물 전환 시 비호환 `documentTemplateUid` 초기화, `disablePointerDismissal`·화살표 함수(`arrow-first`) 적용.
3. **[MEDIUM / 중복] 구성 항목 행 UI ~140줄 중복 제거.**
   - `apps/dtp/layout/src/components/composition/composition-item-list-editor.tsx` 신설 (`maxLength={200}` 통일, 비-널 단언 `!` 제거) → `composition-dialog.tsx`·`initialize-wizard-dialog.tsx`에서 재사용 (`composition-dialog.test.tsx` import 경로 갱신).
4. **[MEDIUM / UX] `InitializeWizardDialog` 에러 무음 처리·단계 이동·초기화.**
   - 필수 lookup(`titles`, `compositions`, `templates`) 실패 시 에러 배너 노출(`/users`는 `403`만 무시), 검증 실패 시 `errors.title`→1단계 / `errors.items` 단독→3단계 / 기타→2단계로 이동, `titleMode`/`titleUid` 전환 시 `selectedCompositionUid` 및 `documentTemplateUid` 초기화, `maxLength={200}` 추가, `disablePointerDismissal`·화살표 함수 적용.
5. **[MEDIUM / UX] `SaveAsTemplateDialog` 빈 `titleUid` 가드 누락.**
   - `apps/dtp/layout/src/components/template/save-as-template-dialog.tsx`: `titleUid.trim() === ''`일 때 `"이 출판물"` 옵션 비활성화 및 제출 가드, `disablePointerDismissal`·화살표 함수 적용.
6. **[LOW/TRIVIAL] 정돈·테스트 보강.**
   - `apps/dtp/layout/src/routes/_publisher/editions.$titleUid.tsx`: `title`/`templates` 로드 실패 에러 노출, `title === null`일 때 추가·복제 버튼 비활성화.
   - `apps/dtp/layout/src/routes/_publisher/compositions.tsx`: 출판물 목록 조회 에러 노출.
   - `apps/dtp/layout/src/components/composition/columns.tsx`: 미사용 `EMPTY_VALUE`·`describeItemCount` 제거.
   - `apps/dtp/layout/src/components/role-assignment/role-assignment-dialog.tsx`: 구식 JSDoc·설명 문구에 회사 전체 반영.
   - `apps/dtp/layout/src/components/role-assignment/role-assignment-dialog.test.tsx`: `PLANNER` + `회사 전체` 제출 시 `{ userUid, titleUid: null, editionUid: null, role: 'PLANNER', effect: 'ALLOW' }` 페이로드 단언 추가.
   - `e2e/dtp/tests/initialize-flow.spec.ts`: 비-널 단언 `!` 3건 제거.
   - `e2e/dtp/README.md`: 시나리오 8의 UI/API 경계 표기 정정 (`save template UI → composition API → wizard UI → editor; newTitle API`).

### F.4 후속 확인 권장 (환경 의존)

- DB 연결 가능한 환경에서 `pnpm --filter @publix/dtp-api exec vitest run` (특히 신설된 `edition-initialize.route.test.ts` 및 `template-content`·`document-template`·`edition-composition`·`edition-initialize` 통합 테스트) 재실행 권장.
- 실행 서버 기동 환경에서 `pnpm test:e2e:dtp` 재실행 권장.

---

## 부록 G — 후속 변경: 용지 규격 필수 시작 플로우 (2026-12-22)

> **배경:** 초기 구현의 `buildMinimalDocumentData()`는 A4(210×297mm)·여백 0·도련 0의 렌더러 최소 JSON fallback이었다. 실제 도서 제작은 여백·도련 없는 용지로 시작할 수 없으므로, 사용자 결정에 따라 **용지 규격(프리셋·입력값·여백·도련·단·미리보기)을 선택·설정한 뒤 문서 템플릿으로 저장해 시작**하는 플로우를 추가했다.

### G.1 결정·원칙

1. **시작 규격 필수화:** 마법사와 문서 추가에서 기존 문서 템플릿을 선택하거나 새 용지 규격을 설정해 템플릿을 생성해야 하며, "빈 문서(A4 기본)"로 시작하지 않는다.
2. **A안 채택(규격 → 문서 템플릿 → 기존 `documentTemplateUid` 경로):** 규격 설정 결과를 호스트에서 `DocumentData` seed로 변환한 뒤 `POST /document-templates`로 저장하고, 초기화는 기존 `POST /editions/initialize`의 `documentTemplateUid` 경로를 그대로 사용한다. 이로써 C-1(서버 불투명 JSON)·C-2(바이트 보존)·C-3(규격 단일 소스 = 문서 템플릿)·D2를 유지한다.
3. **엔진/layout-editor 무수정:** `@publix/layout-editor`의 `DocumentSpecDialog`는 편집기 폰트가 없는 발행 화면에서 엔진 미리보기(`LayoutDocument`)가 `fontFace` 오류를 발생시켰다. 엔진·layout-editor를 수정하지 않고, 공개된 `PAPER_SIZE_PRESETS`·`findPresetName`·`DocumentSpec` 타입을 재사용하는 **호스트 전용 `PaperSpecDialog`**로 구현했다.
4. **기본값:** A4 210×297mm, 4면 여백 10mm, 4면 도련 3mm, 1단(편집 폭 190mm), 단 간격 5mm, 펼침 `spreads`. 초기 페이지 1장(`id: "page-1"`)이 같은 규격·여백·도련·단·스타일로 생성된다.
5. **`buildMinimalDocumentData()` 역할 축소:** 테스트·레거시 API 호환 fallback으로만 유지하며, 마법사·문서 추가 UI·초기화·Book 새 문서 생성 경로에서는 사용하지 않는다.

### G.2 변경 파일

| 구분 | 파일 | 내용 |
| --- | --- | --- |
| CREATE | `apps/dtp/layout/src/lib/document-spec.ts` (+ `.test.ts`) | `DocumentSpec` → 불투명 `DocumentData` seed 변환, 기본 규격 상수 |
| CREATE | `apps/dtp/layout/src/components/template/paper-spec-dialog.tsx` | 프리셋(A0~B4·Letter·Legal·Tabloid 등) + 폭/높이·여백·도련·단 입력 + 재단/도련/여백/단 가이드 미리보기 |
| CREATE | `apps/dtp/layout/src/components/template/create-template-from-spec-dialogs.tsx` (+ `.test.tsx`) | 규격 다이얼로그 → 템플릿 이름/스코프 저장 → 생성 템플릿 콜백 |
| MODIFY | `apps/dtp/layout/src/components/template/save-as-template-dialog.tsx` | `initialName`·`defaultScope`·`closeOnSuccess`·`dialogTitle/Description`·`onCreated` 추가, `POST /document-templates` 응답 전달 |
| MODIFY | `apps/dtp/layout/src/components/initialize/initialize-wizard-dialog.tsx` (+ `.test.tsx`) | 5단계(출판물→발행본→**용지 규격**→구성·배정→검토), `baseTemplateUid` 필수, 새 규격 템플릿 생성/항목 추가 |
| MODIFY | `apps/dtp/layout/src/components/document/document-dialog.tsx` (+ `.test.tsx`) | "빈 문서(A4 기본)" 제거, 템플릿 선택/새 규격 생성 필수 검증 |
| MODIFY | `apps/dtp/layout/src/components/composition/composition-item-list-editor.tsx` | 신규 행 기본 템플릿·문서명 지정(`getNewItemDefaults`) 지원 |
| MODIFY | `apps/dtp/layout/src/components/template/index.ts` | 신규 컴포넌트 배럴 export |
| MODIFY | `packages/dtp/dto/src/book/book.schema.ts` (+ `.test.ts`) | `AddBookDocumentSchema`에 `documentTemplateUid` 추가 — 새 문서는 `title`+`documentTemplateUid` 필수 |
| MODIFY | `apps/dtp/api/src/modules/book/book.service.ts` (+ `.test.ts`) | 새 Book 문서를 `readDocumentTemplateContent` 바이트 복제로 생성, 템플릿 누락 시 422 |
| MODIFY | `apps/dtp/api/ENDPOINT.md` | `POST /books/:uid/documents` 계약 갱신 |
| MODIFY | `e2e/dtp/tests/initialize-flow.spec.ts` | 5단계 마법사 대응 + **새 용지 규격 설정→템플릿 생성→초기화** E2E 시나리오 추가 |
| FIX | `apps/dtp/api/src/modules/document-template/document-template.service.ts` | `create`에 `assertTitleOwnership` 복원 — 타사 Title 지정 시 `403 SCOPE_MISMATCH` (부록 F의 `template-content` 403 계약과 일관) |
| FIX | `apps/dtp/api/src/modules/document-template/template-content.test.ts` | 타회사 템플릿 읽기 403 `SCOPE_MISMATCH` 계약에 맞춰 단언 갱신 |

### G.3 API 계약 변경(부록 B 보강)

- `POST /books/:uid/documents`
  - 기존 문서 연결: `{ documentUid }` (기존과 동일)
  - 새 문서 생성: `{ title, documentTemplateUid }` **필수** (`documentTemplateUid` 누락 시 `422 VALIDATION_ERROR`)
  - 새 문서 본문은 템플릿 JSON 바이트 보존 복제(파싱·재직렬화 없음)
- `POST /editions/initialize` 계약 변경 없음 (템플릿 생성은 `POST /document-templates`로 위임).
- 문서 템플릿 읽기/초기화의 타회사 템플릿 접근은 `403 SCOPE_MISMATCH`, 타 Title 전용 템플릿은 `422 VALIDATION_ERROR`.

### G.4 검증 결과

| 대상 | 결과 |
| --- | --- |
| `@publix/dtp-dto` | typecheck PASS · **80 passed** (Book DTO 템플릿 필수 검증 포함) |
| `@publix/dtp-layout` | typecheck PASS · **88 passed** (`document-spec`, `PaperSpecDialog`/템플릿 생성, 5단계 마법사, 문서 추가 필수 검증, 프리셋 변경→미리보기/페이로드 포함) |
| `@publix/dtp-api` | typecheck PASS · **150 passed** (Book 새 문서 바이트 복제·템플릿 누락 422 포함) |
| DTP E2E `initialize-flow` | **3/3 passed** — ① 기존 템플릿·구성 초기화, ② **마법사에서 새 용지 규격(여백 10·도련 3) 설정 → 템플릿 저장 → 초기화 → 생성 문서 규격 단언**, ③ `newTitle` API 초기화 |

### G.5 후속 참고

- `DocumentService.create` 직접 API 호출(`POST /documents`)은 기존 호환을 위해 `documentTemplateUid` 미지정 시 A4 fallback을 유지한다. UI 경로는 템플릿을 항상 전달한다. 향후 API에서도 fallback을 제거하려면 별도 동작 변경(422)으로 진행해야 한다.
- `@publix/layout-editor`의 `BookHostAdapter`에서 `sourceRef`가 UUID가 아닌 새 문서를 서버에 생성하는 흐름은 아직 템플릿 선택 UI가 없다 — 호출 시 `documentTemplateUid`를 함께 전달하도록 후속 보강이 필요하다.
