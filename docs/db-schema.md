# DB 설계서

> `packages/cts/db/prisma/schema.prisma` 기준. PostgreSQL (Prisma ORM).
> 각 테이블의 실제 사용처는 소스 코드에서 `prisma.<model>` 호출을 분석하여 작성했다.
>
> ⚠️ **스키마 변경 시 이 문서를 함께 갱신할 것** — 절차는 `packages/cts/db/AGENTS.md` → DB SCHEMA DOC SYNC.
>
> ⚠️ **배포 순서:** 컬럼 추가/변경이 포함된 Prisma 마이그레이션은 반드시 API 서버 및 `pdf-gen` 워커를 새 버전으로 기동하기 **전에** 먼저 적용해야 한다 (예: `output_info.pdf_standard`, `output_info.pdfx4_output_intent`, `output_info.spot_color_policy`, `output_info.pdfx1a_flatten_dpi`, `output_info.pdfx1a_flatten_quality`).

**목차**

1. [개요](#개요)
2. [공통 설계 규칙](#공통-설계-규칙)
3. [ER 관계 개요](#er-관계-개요)
4. [도메인별 테이블](#도메인별-테이블)
   - [인증 / 사용자](#인증--사용자)
   - [회사 / 시스템](#회사--시스템)
   - [매체 기초 정보 (Admin)](#매체-기초-정보-admin)
   - [기자재 / 리소스 (Admin)](#기자재--리소스-admin)
   - [콘텐츠 (Desk)](#콘텐츠-desk)
   - [레이아웃 / 편집 (Editor)](#레이아웃--편집-editor)
   - [면 계획 (Planner)](#면-계획-planner)
   - [인쇄 제어 (Print Control)](#인쇄-제어-print-control)
   - [에이전트 (AI 편집)](#에이전트-ai-편집)
   - [감사 로그](#감사-로그)
5. [Enum 정의](#enum-정의)
6. [주요 워크플로우와 테이블 관계](#주요-워크플로우와-테이블-관계)

---

## 개요

| 분류 | 모델 수 | 테이블 |
|------|---------|--------|
| 인증 / 사용자 | 3 | `user_info`, `user_role`, `user_token` |
| 회사 / 시스템 | 4 | `company_info`, `company_role`, `unit_info`, `printer_driver` |
| 매체 기초 정보 | 11 | `media_info`, `media_ai_info`, `dept_info`, `ad_info`, `ad_region_info`, `region_info`, `page_info`, `edition_info`, `section_info`, `page_struct_info`, `holiday` |
| 기자재 / 리소스 | 6 | `printer_info`, `font_info`, `color_info`, `text_style_preset_info`, `output_info`, `publish` |
| 콘텐츠 | 3 | `ad`, `article`, `image` |
| 레이아웃 / 편집 | 5 | `page_layout`, `page_layout_ad`, `page_pattern`, `page_template`, `page_header` |
| 면 계획 | 2 | `week_plan`, `daily_plan` |
| 인쇄 제어 | 2 | `print_control`, `proof_print_control` |
| 에이전트 (OAuth 2.1) | 4 | `oauth_client`, `agent_grant`, `oauth_authorization_code`, `oauth_token` |
| 감사 로그 | 1 | `log` |
| **합계** | **41** | |

- Prisma 모델명 ↔ 실제 테이블명은 `@@map`으로 매핑 (예: `PagePlan` → `daily_plan`).
- 스칼라 컬럼은 `@map`으로 snake_case 매핑 (예: `deptUid` → `dept_uid`).
- PK는 전부 UUID 문자열 (`@default(uuid())`). 유일한 예외: `printer_driver`는 드라이버 문자열(`driver` VarChar(128))이 PK.
- 생성/수정 시각은 `created_at`(기본 `now()`), `updated_at`(`@updatedAt`).

## 공통 설계 규칙

| 규칙 | 설명 |
|------|------|
| companyUid 스코핑 | 회사 소속 데이터는 `media.companyUid` 또는 직접 `companyUid` 컬럼으로 격리. 쓰기 연산 전 `apps/cts/api/src/lib/scope-assertions.ts`의 `assertXxxOwnership` 헬퍼가 소유권을 검증한다 |
| pubDate 규약 | 발행일은 `Char(8)` `'YYYYMMDD'` 문자열. 저장소 경로 파티셔닝(`{yyyy}/{MM}/{dd}`)과 `publish` 조회 키로 사용 |
| version 필드 | 콘텐츠(`ad`, `article`, `image`), 레이아웃(`page_layout`, `print_control`)은 파일 버전 접미사/낙관적 잠금에 사용. `pdf-gen` 워커는 `where: { uid, version }`으로 동시성 제어 |
| lock 규약 | 편집 잠금은 `is_lock` + `lock_user_uid` 조합. 로그아웃 시 `releaseAllLocks()`가 5개 테이블(`page_layout`, `page_layout_ad`, `ad`, `article`, `image`)을 일괄 해제 (`auth.service.ts`) |
| is_use 플래그 | 기초정보/리소스의 논리적 비활성화. FK는 유지하되 목록/조회에서 제외 |
| onDelete 정책 | 계층 상위(회사/매체) 삭제는 Cascade, 감사 추적 컬럼(created/updated/lock user)은 SetNull, 로그의 company는 Restrict |
| 파일 저장 분리 | 레이아웃/콘텐츠의 실제 본문(JSON/이미지)은 파일 스토리지에 저장하고 DB에는 메타데이터만 둔다. 경로 해석은 `apps/cts/api/src/modules/storage/storage.controller.ts`가 담당 |

## ER 관계 개요

```
company_info ─┬─ company_role (1:1)
              ├─ unit_info (1:1)
              ├─ output_info
              ├─ font_info / color_info
              └─ media_info ─┬─ media_ai_info (1:1)
                             ├─ user_role (담당 매체)
                             ├─ dept_info ── user_info
                             ├─ ad_info / ad_region_info / region_info / section_info
                             ├─ edition_info / page_info / page_struct_info
                             ├─ printer_info ── printer_driver(시스템 공용)
                             ├─ holiday / publish
                             ├─ page_header / page_template / page_pattern
                             ├─ text_style_preset_info
                             ├─ week_plan
                             ├─ ad / article / image (콘텐츠)
                             └─ proof_print_control

publish ── daily_plan(page_plan) ─┬─ page_layout (1:1 by plan+edition)
                                  ├─ page_layout_ad
                                  └─ print_control

week_plan --(GENERATE_DAILY)--> publish + daily_plan
```

---

## 인증 / 사용자

### `user_info` (UserInfo)

사용자 계정. 회사 소속이며 부서(`dept_uid`)에 속한다.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| dept_uid | varchar | FK → dept_info, Cascade | 소속 부서 |
| login_id | varchar(128) | **unique** | 로그인 ID |
| password | varchar(255) | | 해시된 비밀번호 |
| name | varchar(128) | | |
| email | varchar(255) | nullable | |
| created_at / updated_at | timestamp | | |

**사용처**

| 파일 | 연산 |
|------|------|
| `apps/cts/api/src/modules/auth/auth.service.ts` | 로그인 시 `findUnique(loginId)` + dept/userRoles include, verify 시 매 요청 재조회(활성 여부 확인), changePassword 시 `update` |
| `apps/cts/api/src/modules/admin/user/user.service.ts` | 목록(페이지네이션 + companyUid 필터), create(트랜잭션 내 UserRole 동시 생성), update, delete(Cascade로 UserRole/UserToken 삭제) |

비고: 목록의 회사 격리는 `dept.companyUid` 관계 필터로 수행. 삭제 시 하위 토큰/역할이 함께 삭제된다.

### `user_role` (UserRole)

사용자별 권한 플래그. 사용자당 1행 (`user_uid` unique).

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| user_uid | varchar | **unique**, FK → user_info, Cascade | 1:1 |
| media_uid | varchar | nullable, FK → media_info, Cascade | 담당 매체 (nullable = 전체) |
| is_admin / is_planner / is_editor / is_ad / is_print_control | boolean | default false | 권한 플래그 |
| is_use | boolean | default true | |

**사용처**

| 파일 | 연산 |
|------|------|
| `auth.service.ts` | 로그인/refresh/verify마다 `userRoles.include(media.include(company.include(companyRoles)))`로 로드 → `_assertActive()`가 `role.isUse` + `media.company.companyRoles[0].isUse` 검사 |
| `user.service.ts` | 트랜잭션 내 create/update (UserInfo와 동시 관리) |

### `user_token` (UserToken)

Refresh Token 저장. **단일 세션 정책** 적용.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| user_uid | varchar | FK → user_info, Cascade | |
| refresh_token | varchar(512) | **unique** | |
| session_id | varchar(36) | | |
| expires_at | timestamp | | |
| created_at | timestamp | default now | |

인덱스: `(user_uid, session_id)`

**사용처**

| 파일 | 연산 |
|------|------|
| `auth.service.ts` | 로그인: 기존 토큰 `deleteMany(userUid)` 후 발급(단일 세션 강제). refresh: 유효 토큰 `deleteMany`로 소비 + `pg_advisory_xact_lock`으로 다중 인스턴스 동시성 제어, 소비된 경우 기존 세션으로 access 재발급. changePassword: 전체 폐기. logout: best-effort `delete` |

---

## 회사 / 시스템

### `company_info` (CompanyInfo)

회사. 모든 데이터의 최상위 격리 단위.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| name | varchar(128) | | |
| created_at / updated_at | timestamp | | |

**사용처**

| 파일 | 연산 |
|------|------|
| `apps/cts/api/src/modules/system/company/company.service.ts` | CRUD (create/update는 CompanyRole과 트랜잭션) |
| `apps/cts/api/src/modules/system/system.middleware.ts` | `/system` 모듈의 회사 스코프 검증 (`req.scopeCompany` 부여) |

비고: `log` 테이블의 FK가 `onDelete: Restrict`이므로 로그가 남아있는 회사는 삭제 불가.

### `company_role` (CompanyRole)

회사별 라이선스/제한. 회사당 1행 (`@@unique([companyUid])`).

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| company_uid | varchar | **unique**, FK → company_info, Cascade | |
| media_limit / user_limit / page_limit | int | | 상한 |
| retention_days | int | default 0 | 데이터 보관일수 (일 단위, 0=무제한) |
| storage_limit | int | default 0 | 데이터용량 제한 (GB 단위, 0=무제한) |
| mcp_limit | int | default 0 | MCP 동시 접속 제한 (-1=사용불가, 0=무제한, N=최대 유효 grant 수) |
| is_use | boolean | default true | 비활성 시 로그인/refresh 차단 |

**사용처**: `company.service.ts` — CompanyInfo와 항상 동일 트랜잭션에서 생성/수정. 인증은 `companyRoles[0].isUse`로 회사 활성 여부 판정 (`auth.service.ts` `_assertActive()`). `mcpLimit`은 `apps/cts/api/src/lib/scope-assertions.ts`의 `getCompanyLimits`/`countValidMcpGrants`로 조회되며, OAuth consent 승인(`consent.service.ts`), `POST /mcp/layout` 가드(`company-mcp-guard.middleware.ts`), `/ws/layout` hello 등록(`layout-session.ws.ts`)에서 강제된다.

### `unit_info` (UnitInfo)

회사별 조판 단위 설정 (폰트 크기/행간/자간 단위). 회사당 1행.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| company_uid | varchar | **unique**, FK → company_info, Cascade | |
| font_size | varchar(10) | default 'mm' | Q/mm 등 |
| line_gap | varchar(10) | default 'percent' | |
| letter_spacing | varchar(10) | default 'percent' | |

**사용처**: `apps/cts/api/src/modules/admin/unit-info/unit-info.service.ts` — 별도 create/update 없이 **save = upsert(companyUid)** 단일 엔드포인트. 첫 설정 전에는 404이며 클라이언트가 DB 디폴트를 사용.

### `printer_driver` (PrinterDriver)

CUPS 인쇄 드라이버 카탈로그. **회사 스코프 없는 시스템 공용 테이블**, PK가 문자열.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| driver | varchar(128) | **PK** | CUPS 드라이버 식별자 |
| manufacturer | varchar(128) | | |
| name | varchar(256) | | |
| isUse | boolean | default true (**DB 컬럼 camelCase** — @map 미적용) | |
| created_at / updated_at | timestamp | | |

인덱스: `(manufacturer, name)`

**사용처**: `apps/cts/api/src/modules/system/printer-driver/printer-driver.service.ts` — `syncFromCups()`가 `lpinfo -m` 실행 → CUPS 드라이버 전체 `upsert` + PrinterInfo에서 참조되지 않는 구형 드라이버 `delete`(트랜잭션). "IPP Everywhere"는 항상 포함.

---

## 매체 기초 정보 (Admin)

### `media_info` (MediaInfo)

매체(신문 지면 체계). 하위 기초정보의 부모.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| company_uid | varchar | FK → company_info, Cascade | |
| media_id | int | | 매체 번호 |
| name | varchar(128) | | |
| pressNum | int | default 0 | 현재 조판 번호 (**DB 컬럼 camelCase** — @map 미적용) |
| server_job_time | varchar(5) | nullable | |
| publish_days | varchar | default '0,1,2,3,4,5,6' | 발행 요일 (쉼표 구분) |
| isUse | boolean | default true | (**DB 컬럼 camelCase** — @map 미적용) |

Unique: `(media_id, company_uid)`

**사용처**

| 파일 | 연산 |
|------|------|
| `apps/cts/api/src/modules/admin/media/media.service.ts` | CRUD. `publish_days`는 쉼표 문자열 저장 → 읽을 때 배열 분해 |
| `scope-assertions.ts` | `assertMediaOwnership` (모든 매체 소속 리소스 쓰기 전 검증) |
| `system.middleware.ts` | `/system` 모듈 매체 스코프 검증 |

비고: 매체 삭제 시 Cascade로 하위 기초정보/계획 전체 삭제.

### `media_ai_info` (MediaAIInfo)

매체별 AI 설정. 매체당 1행.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| media_uid | varchar | **unique**, FK → media_info, Cascade | |
| ai_type | enum(AIType) | default NONE | |
| api_key / api_url / api_model | varchar | nullable | type=NONE이면 강제 null |
| isUse | boolean | default true | (**DB 컬럼 camelCase** — @map 미적용) |

**사용처**: `apps/cts/api/src/modules/admin/media/media-ai.service.ts` (upsert, 조회 시 행 없으면 NONE 플레이스홀더 반환), `media-ai-chat.ts` (설정 resolve 후 OpenAI/Claude/Gemini/Custom 디스패치).

### `dept_info` (DeptInfo)

부서. 회사 소속, 기사 작성 부서로 사용.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| company_uid | varchar | FK → company_info, Cascade | |
| dept_id | int | | |
| name | varchar(128) | | |
| sort | int | default 0 | |
| isUse | boolean | default true | (**DB 컬럼 camelCase** — @map 미적용) |

Unique: `(dept_id, company_uid)`

**사용처**: `apps/cts/api/src/modules/admin/dept/dept.service.ts` (CRUD), `user.service.ts` (사용자 소속 부서 검증/응답 보강). `dept_uid`는 `article`의 FK이며, user 삭제 시 사용자도 Cascade 삭제된다.

### `ad_info` (AdInfo)

광고 규격 템플릿 (크기/설명). 주간/일간 계획의 광고 면 기본 규격.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| media_uid | varchar | FK → media_info, Cascade | |
| name | varchar(128) | | |
| description | varchar(4096) | nullable | |
| height / width | decimal(6,1) | | 단위 mm |
| sort | int | default 0 | |
| isUse | boolean | default true | (**DB 컬럼 camelCase** — @map 미적용) |
| created_at / updated_at | timestamp | | |

**사용처**: `apps/cts/api/src/modules/admin/ad-info/ad-info.service.ts` (CRUD + `assertAdInfoOwnership`), `week_plan`/`daily_plan`의 `ad_info_uid` 참조. adInfoUid 변경 시 일간 계획이 광고 레이아웃을 재생성한다 (`daily-plan.service.ts` `_recreateAdLayouts`).

### `ad_region_info` (AdRegionInfo)

광고 지역 코드. 매체+코드 unique.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar | PK | |
| media_uid | varchar | FK → media_info, Cascade | |
| code | varchar(2) | | |
| name | varchar(128) | | |
| sort / isUse | | default 0 / true (**DB 컬럼 camelCase** — @map 미적용) |

Unique: `(media_uid, code)`

**사용처**: `apps/cts/api/src/modules/admin/ad-region/ad-region.service.ts` (CRUD + `assertAdRegionOwnership`), `ad`, `page_layout_ad`, `print_control`의 FK. 인쇄는 광고 지역 단위로 분할 출력된다.

### `region_info` (RegionInfo) / `section_info` (SectionInfo)

기사/이미지의 지역·면 분류 코드. 스키마 동일 (매체+코드 unique).

**`region_info` (RegionInfo)**

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| code | varchar(2) | |
| name | varchar(128) | |
| sort / isUse | (**DB 컬럼 camelCase** — @map 미적용) | |

**`section_info` (SectionInfo)**

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| code | varchar(2) | |
| name | varchar(128) | |
| sort / isUse | (**DB 컬럼 camelCase** — @map 미적용) | |

**사용처**: `apps/cts/api/src/modules/admin/region/region.service.ts`, `section/section.service.ts` (CRUD). `article`, `image`, `week_plan`, `daily_plan`의 FK.

### `page_info` (PageInfo)

매체별 지면(페이지) 이름 목록.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| name | varchar(128) | **immutable** (생성 후 수정 불가) |
| sort / isUse | (**DB 컬럼 camelCase** — @map 미적용) | |

Unique: `(media_uid, name)`

**사용처**: `apps/cts/api/src/modules/admin/page/page.service.ts` — CRUD. update는 `isUse`, `sort`만 허용 (name은 생성 시 고정).

### `edition_info` (EditionInfo)

판(부/확대판 등). 매체+id unique.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| id | int | 판 번호 |
| name | varchar(128) | |
| sort / isUse | (**DB 컬럼 camelCase** — @map 미적용) | |

Unique: `(media_uid, id)`

**사용처**: `apps/cts/api/src/modules/admin/edition/edition.service.ts` (CRUD). `ad`, `article`, `image`, `page_layout`, `page_layout_ad`, `print_control`이 모두 `edition_uid`를 가진다 — 판은 콘텐츠와 레이아웃의 공통 스코프 키.

### `page_struct_info` (PageStructInfo)

지면 구조(스켈레톤) 정의. JSON 데이터.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| name | varchar(128) | **immutable** |
| data | json | width/height/padding/columns/gap 등 스켈레톤 정의 |
| sort / isUse | (**DB 컬럼 camelCase** — @map 미적용) | |

Unique: `(media_uid, name)`

**사용처**: `apps/cts/api/src/modules/admin/page-struct/page-struct.service.ts` (CRUD, name 제외 수정), `page_header`, `week_plan`, `daily_plan`의 FK. 레이아웃 문서 생성 시 스켈레톤 원본으로 사용 (`layout-doc-loader.ts`).

### `holiday` (Holiday)

휴일. 매체 종속(optional) 또는 전역.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar **nullable** FK → media_info, Cascade | null = 전역 휴일 |
| name | varchar(128) | |
| year / month / day | int | |

**사용처**: `apps/cts/api/src/modules/admin/holiday/holiday.service.ts` — CRUD + `batchCreateByPublicHoliday`(한국 공휴일 일괄 생성, 음력→양력 변환 포함, `createMany skipDuplicates`) + `deleteAllByQuery`(mediaUid/year 조건 일괄 삭제).

---

## 기자재 / 리소스 (Admin)

### `printer_info` (PrinterInfo)

매체별 네트워크 프린터.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| printer_driver_uid | varchar(128) FK → printer_driver.driver, Cascade | |
| name | varchar(128) | |
| ip | varchar(15) | |
| port | int | |
| type | enum(NetworkPrinterType) | default JetDirect |
| queue_name | varchar(128) nullable | |
| sort / is_use | | |
| created_at / updated_at | timestamp | |

Unique: `(media_uid, name)`

**사용처**: `apps/cts/api/src/modules/admin/printer-info/printer-info.service.ts` — CRUD(mediaUid/driverUid 변경 불가), `checkConnection()`은 Prisma 아닌 raw TCP 소켓. `proof_print_control`의 FK.

### `font_info` (FontInfo) / `color_info` (ColorInfo)

회사별 폰트/CMYK 색상 리소스. pdf-gen이 PDF 생성에 로드한다. **DB 컬럼명 `is_map`은 `isUse`의 @map 오타**로 추정 — 스키마 원문 그대로 기재한다.

**`font_info` (FontInfo)**

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| company_uid | varchar FK → company_info, Cascade | |
| name | varchar(128) | |
| description | varchar(4096) nullable | |
| file_name | varchar(256) | 폰트 파일명 |
| file_size | int | |
| extension | varchar | 확장자 (ttf/otf 등) |
| sort | int | |
| is_map | boolean default true | **DB 컬럼명 = is_map** (isUse 매핑 오타 추정) |
| created_at / updated_at | timestamp | |

**`color_info` (ColorInfo)**

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| company_uid | varchar FK → company_info, Cascade | |
| name | varchar(128) | |
| description | varchar(4096) nullable | |
| cyan / magenta / yellow / black | int | CMYK 값 |
| sort | int | |
| is_map | boolean default true | **DB 컬럼명 = is_map** |
| created_at / updated_at | timestamp | |

Unique: `(company_uid, name)`, (font만) `(company_uid, file_name, extension)` · Index: `(company_uid, updated_at)` — 클라이언트 캐시 무효화용 `getMeta`(max updatedAt)에 사용.

**사용처**

| 파일 | 연산 |
|------|------|
| `apps/cts/api/src/modules/admin/font-info/font-info.service.ts` | CRUD + 파일 저장소 연동 (create 시 파일 저장, delete 시 파일 삭제, 파일 교체는 불가 — 메타만 수정) |
| `apps/cts/api/src/modules/admin/color-info/color-info.service.ts` | CRUD |
| `apps/cts/pdf-gen/src/document-pdf/load-fonts.ts` | `findMany({ companyUid, isUse: true })` — 활성 폰트 로드 |
| `apps/cts/pdf-gen/src/document-pdf/load-colors.ts` | `findMany({ companyUid, isUse: true })` — `{ 이름: {c,m,y,k} }` 사전 구성 |
| `apps/cts/api/src/modules/storage/storage.controller.ts` | font 바이너리 파일 서빙 |

### `text_style_preset_info` (TextStylePresetInfo)

매체별 텍스트 스타일 프리셋.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| style_type | TextStyleType default PARAGRAPH | `PARAGRAPH` / `CHARACTER` |
| name | varchar(128) | **immutable** |
| data | json | 스타일 정의 (`CHARACTER`는 `paragraphStyle` 생략) |
| is_use | boolean default false | |
| sort | int default 0 | |
| created_at / updated_at | timestamp | |

Unique: `(media_uid, style_type, name)`, `(media_uid, style_type, sort)`

**사용처**: `apps/cts/api/src/modules/admin/text-style-preset/text-style-preset.service.ts` — CRUD (name 제외 수정).

### `output_info` (OutputInfo)

출력 목적지 (PDF/조판 PDF/TIFF 생성 플래그 + 인쇄 마크 옵션 + 전송 대상 설정).

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| companyUid | varchar FK → company_info | (**DB 컬럼 camelCase** — `@map` 미적용, `onDelete` 기본 동작) |
| name | varchar(128) | |
| enable_pdf / enable_press_pdf / enable_tiff | boolean default false | 생성 형식 플래그 |
| enable_crop_marks / enable_bleed_marks | boolean default false | 인쇄 재단선(Crop Marks) / 도련선(Bleed Marks) 표시 플래그 |
| pdf_target / press_pdf_target / tiff_target | json nullable | LOCAL/FTP 경로 템플릿 (`%YYYY`, `%MM` 플레이스홀더) |
| pdf_standard | text nullable | `NONE` / `PDFX4` / `PDFX1A` (NULL은 `NONE`으로 해석) |
| pdfx4_output_intent | text nullable | PDF/X ICC 프리셋 ID (`@publix/dto` 공용 목록, `PDFX4`·`PDFX1A` 공용) |
| spot_color_policy | text nullable | 별색 처리 정책 (`convert-to-process` \| `preserve`; 기본 `convert-to-process`) |
| pdfx1a_flatten_dpi | integer nullable | PDF/X-1a 평탄화 해상도(DPI). NULL은 기본값(300) 사용 |
| pdfx1a_flatten_quality | integer nullable | PDF/X-1a 평탄화 품질(0~100). NULL은 기본값(100) 사용 |
| created_at / updated_at | timestamp | |

**사용처**: `apps/cts/api/src/modules/admin/output-info/output-info.service.ts` (CRUD, JSON null ↔ `Prisma.DbNull` 변환 헬퍼 사용), `print_control.output_uid` 참조. PDF/X-4·PDF/X-1a press 출력은 `print-control.ts` → `press.ts`에서 OutputIntent 프리셋으로 ICC를 로드해 렌더러에 전달한다. pdf-gen 워커가 플래그/target을 읽어 생성 형식과 파일명을 결정 (`apps/cts/pdf-gen/src/lib/output-target.ts`, `print-control.ts`).

### `publish` (Publish)

발행(출판) 단위 — 매체 × 발행일 1행. 일간 계획의 부모.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| pub_date | char(8) | 'YYYYMMDD' |
| press_num | int | 조판 번호 |

Unique: `(media_uid, pub_date)`

**사용처**: `apps/cts/api/src/modules/planner/daily-plan/daily-plan.service.ts` — `generateDaily` 트랜잭션에서 create + `media_info.press_num` 갱신. 모든 모듈(editor/ad-editor/monitor/sender)이 `findFirst({ mediaUid, pubDate })`로 발행 스코프를 해석.

---

## 콘텐츠 (Desk)

공통 규약: `pub_date` char(8) 'YYYYMMDD', `version`(1 시작, 수정 시 증가), `is_lock`/`lock_user_uid` 낙관적 잠금(수정 시 잠금 해제), 파일은 `storage.controller.ts`가 서빙.

### `ad` (Ad)

광고 원고 (이미지 파일).

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| org_id | varchar(48) nullable | 원본 시스템 식별자 |
| version | int default 1 | 파일 버전 접미사 |
| media_uid | varchar FK → media_info | |
| pub_date | char(8) | |
| ad_region_uid | varchar FK → ad_region_info | |
| edition_uid / section_uid | varchar FK | |
| page | int | |
| base_code | int | |
| height / width / resolution | int | |
| extension | varchar(4) | |
| file_size | int | |
| color_type | enum(ColorType) | |
| title | varchar(255) | |
| description | varchar(4096) nullable | |
| is_fixed | boolean default false | 고정 광고 |
| is_lock / lock_user_uid | boolean / varchar nullable | 편집 잠금 |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 (행 삭제 시 null) |
| created_at / updated_at | timestamp | created_at: default now() / updated_at: @updatedAt | |

Index: `(is_lock, lock_user_uid)` — `idx_ad_lock`

**사용처**: `apps/cts/api/src/modules/desk/ad/ad.service.ts` — CRUD(소유권 검증 + 저장소 파일 정리), lock/unlock, 파일 저장 경로 `ad/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{ext}` (+work/thumb PNG). `page_layout_ad.ad_uid`의 FK.

### `article` (Article)

기사 원고 (텍스트).

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| org_id / version | | 공통 규약 |
| media_uid / dept_uid | varchar FK → media_info / dept_info | |
| pub_date | char(8) | |
| edition_uid / section_uid / region_uid | varchar FK (region nullable) | |
| page | int | |
| title | varchar(255) | |
| content | text | |
| char_count | int default 0 | 자동 계산 |
| manuscript_pages | float default 0 | 200자 원고지 매수 자동 계산 |
| byline | text nullable | |
| is_fixed / is_lock / lock_user_uid | | 공통 규약 |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 |
| created_at / updated_at | timestamp | | |

Index: `(is_lock, lock_user_uid)` — `idx_article_lock`

**사용처**: `apps/cts/api/src/modules/desk/article/article.service.ts` — CRUD + lock/unlock. charCount/manuscriptPages는 content로부터 create/update 시 자동 산출.

### `image` (Image)

이미지/컷/그래픽 원고.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| org_id / version | | 공통 규약 |
| media_uid / pub_date | | |
| edition_uid / section_uid / region_uid / page | | article과 동일 구조 |
| base_code / height / width / resolution / extension / file_size | | |
| color_type | enum(ColorType) | |
| image_type | enum(ImageType) | CUT / IMAGE / GRAPHIC |
| title / description | | |
| skip_path_extraction | boolean default false | 클리핑 패스 추출 생략 |
| is_fixed / is_lock / lock_user_uid | | 공통 규약 |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 |
| created_at / updated_at | timestamp | | |

Index: `(is_lock, lock_user_uid)` — `idx_image_lock`

**사용처**: `apps/cts/api/src/modules/desk/image/image.service.ts` — CRUD + lock/unlock. create 시 `@publix/imaging`으로 work PNG + 썸네일 렌더링, `skip_path_extraction`로 클리핑 패스 추출 제어. 저장 경로 `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{ext}`.

---

## 레이아웃 / 편집 (Editor)

### `page_layout` (PageLayout)

지면 레이아웃 세션. (plan, edition)당 1행. **본문은 JSON 파일**(`layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`), DB는 메타만 보유.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| version | int default 1 | **저장 시마다 +1**, 파일 버전 접미사 |
| plan_uid | varchar FK → daily_plan | |
| edition_uid | varchar FK → edition_info | |
| status | enum(PageStatus) default EDIT | INIT(가상) → EDIT → PRESS |
| is_lock / lock_user_uid | | 편집 잠금 (EDIT 상태에서만 사용 — PRESS는 읽기 전용) |
| pressed_count | int default 0 | 조판 누적 횟수 (`increment: 1`) |
| pressed_at | timestamp nullable | |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 |
| created_at / updated_at | timestamp | | |

Unique: `(plan_uid, edition_uid)` · Index: `(is_lock, lock_user_uid)` — `idx_page_layout_lock`

**사용처**

| 파일 | 연산 |
|------|------|
| `apps/cts/api/src/modules/editor/page-layout/page-layout.service.ts` | 최대 사용처 — open(잠금 획득)/close(해제)/save(version+1, JSON 파일 교체)/press(status→PRESS, pressedCount+1, pressedAt)/unpress(status→EDIT)/proof(ProofPrintControl 생성)/copyToEdition(다른 판으로 신규 행 + 파일 복사) |
| `apps/cts/api/src/modules/editor/page-layout/page-layout-creator.ts` | generateDaily 이후 초기 레이아웃 생성 (status=EDIT, pressedCount=0) |
| `apps/cts/api/src/modules/planner/daily-plan/daily-plan.service.ts` | PagePlan 갱신 동기화 시 version+1 + JSON 파일 수정 (`_syncLayoutFiles`), PagePlan 삭제 시 deleteMany |
| `apps/cts/api/src/modules/print-control/sender/sender.service.ts` | unpressPage (PRESS→EDIT) |
| `apps/cts/pdf-gen` · `storage.controller.ts` | 파일 해석 |

비고: `getAll`은 DB 행이 없는 (plan, edition) 조합에 대해 합성 INIT 항목(uid="", version=0)을 반환한다.

### `page_layout_ad` (PageLayoutAd)

광고 지역 단위 레이아웃. (plan, edition, ad_region)당 1행. `page_layout`과 거의 동일한 status/lock/pressed 플로우를 공유하나 **version 필드가 없어** 파일은 항상 `{uid}.json` 덮어쓰기다.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| plan_uid / edition_uid | varchar FK | |
| ad_uid | varchar **nullable** FK → ad | 배치된 광고 (기호 배치 가능) |
| ad_region_uid | varchar FK → ad_region_info | |
| status / is_lock / lock_user_uid / pressed_count / pressed_at | | page_layout과 동일 |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 |
| created_at / updated_at | timestamp | | |

Unique: `(plan_uid, edition_uid, ad_region_uid)` · Index: `(is_lock, lock_user_uid)` — `idx_page_layout_ad_lock`

**사용처**: `apps/cts/api/src/modules/ad-editor/ad-layout/ad-layout.service.ts` (최대 사용처 — list/create/batch/sync/open/close/save/press/unpress/proof/copyToEdition), `page-layout-creator.ts`(초기 생성), `daily-plan.service.ts` (adInfoUid 변경 시 **delete + recreate**, syncBatch는 제거된 지역의 행과 파일 삭제), `sender.service.ts` (unpressAd).

### `page_pattern` (PagePattern)

편집기 패턴 (요소/텍스트 스타일 저장 템플릿).

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info | |
| title | varchar(128) | |
| description | varchar(4096) nullable | |
| position | enum(FramePositionType) nullable | static / absolute |
| type | enum(PagePatternType) | ELEMENT / TEXTSTYLE |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 |
| created_at / updated_at | timestamp | | |

**사용처**: `apps/cts/api/src/modules/editor/page-pattern/page-pattern.service.ts` — CRUD + 저장소 파일(`pattern/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`, createdAt 기준 파티셔닝), update 시 파일 교체 가능.

### `page_header` (PageHeader)

면 머리(헤더) 정의. 스켈레톤은 `page_struct_info.data` + 저장 파일에서 조합.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| version | int default 1 | 현재 코드에서 증가 로직 없음 |
| media_uid | varchar FK → media_info | |
| page_struct_uid | varchar **nullable** FK → page_struct_info (SetNull) | |
| name | varchar(128) | |
| description | text nullable | |
| height | int | |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 |
| created_at / updated_at | timestamp | | |

**사용처**: `apps/cts/api/src/modules/planner/page-header/page-header.service.ts` (CRUD + copy), `layout-doc-loader.ts` `loadHeaderDocument`(PageStructInfo 스켈레톤 + role="header" 프레임 병합), `week_plan`/`daily_plan`/`page_template`의 FK.

### `page_template` (PageTemplate)

지면 템플릿 (면 머리 + 일반 프레임 오버레이).

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| version | int default 1 | 증가 로직 없음 (save/press 사이클 없음) |
| media_uid | varchar FK → media_info | |
| page_header_uid | varchar FK → page_header (**필수**) | |
| title | varchar(128) | |
| description | varchar(4096) nullable | |
| created_user_uid / updated_user_uid | varchar nullable | FK → user_info (SetNull) | 감사 추적 |
| created_at / updated_at | timestamp | | |

**사용처**: `apps/cts/api/src/modules/planner/page-template/page-template.service.ts` (CRUD + copy), `layout-doc-loader.ts` `loadTemplateDocument`(헤더 스켈레톤 + 헤더 프레임 + 템플릿 비헤더 프레임 합성), `week_plan`/`daily_plan`의 FK. 저장 파일 `template/{companyUid}/{uid}.json`.

---

## 면 계획 (Planner)

### `week_plan` (WeekPlan)

주간 면 계획 — 요일(day 0~6) 단위 반복 계획.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info | |
| day | int | 요일 (0~6) |
| section_uid / region_uid | varchar FK | |
| page_struct_uid | varchar FK → page_struct_info | |
| page_name | varchar(128) | |
| page / section_page | int | |
| color_type | enum(ColorType) | |
| ad_info_uid | varchar **nullable** FK → ad_info (SetNull) | |
| worker_user_uid | varchar **nullable** FK → user_info (SetNull) | |
| page_header_uid / page_template_uid | varchar **nullable** FK | 선택 사항 (둘 다 없어도 무방) |

Unique: `(media_uid, day, section_uid, region_uid, page)`

**사용처**: `apps/cts/api/src/modules/planner/week-plan/week-plan.service.ts` — CRUD + `copyToDay`(트랜잭션: 대상 요일 deleteMany → 원본 요일 createMany). `daily-plan.service.ts`가 GENERATE_DAILY 시 읽어 PagePlan으로 복사.

### `daily_plan` (PagePlan)

일간 면 계획 — publish 기준. **테이블명은 `daily_plan`, 모델명은 PagePlan.**

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| publish_uid | varchar FK → publish | |
| section_uid / region_uid / page_struct_uid | varchar FK | |
| page_name / page / section_page / color_type | | week_plan과 동일 |
| ad_info_uid / worker_user_uid / page_header_uid / page_template_uid | nullable FK | header/template 선택 사항 (둘 다 없으면 빈 스켈레톤 지면) |

Unique: `(publish_uid, section_uid, region_uid, page)`

**사용처** (최대 사용처 — `daily-plan.service.ts` 39회 prisma 호출)

| 파일 | 연산 |
|------|------|
| `daily-plan.service.ts` | generateDaily(트랜잭션: publish 생성 → media_info.press_num 갱신 → week_plan 복사 createMany → 커밋 후 PageLayout/PageLayoutAd 초기 생성), update(pageName/colorType/adInfoUid/worker/header/template — **누든 PageLayout/PageLayoutAd가 press/lock 상태면 차단**), delete(press/lock 검증 후 PageLayout+PageLayoutAd+저장 파일 연쇄 삭제), `COPY_TO_DAY` |
| `page-layout.service.ts` | createNewPage 시 create |
| `page-layout-creator.ts` | 초기 레이아웃 생성용 read |
| `monitor/sender.service.ts` | 인쇄 현황 조회 |

---

## 인쇄 제어 (Print Control)

### `print_control` (PrintControl)

출력 작업 큐. API와 **pdf-gen 워커가 상태 머신으로 협업**하는 중심 테이블.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| version | int default 1 | **낙관적 잠금** — pdf-gen 갱신 시 `where: { uid, version }` |
| publish_uid / plan_uid / edition_uid | varchar FK | |
| ad_region_uid | varchar **nullable** FK → ad_region_info (SetNull) | null = 지면 전체 출력 |
| output_uid | varchar **nullable** FK → output_info (SetNull) | |
| status | enum(PrintStatus) default INIT | |
| pressed_at | timestamp | assignOutput 시점 |
| pdf_at / ps_at | timestamp nullable | 워커 진행 타임스탬프 |
| created_at / updated_at | timestamp | |

Unique: `(publish_uid, plan_uid, edition_uid, ad_region_uid)` · Index: `(status, pressed_at)`

**상태 전이 (PrintStatus)**: `INIT → PRESS_PDF_GEN → PDF → PDF_GEN → TIFF → TIFF_GEN → COMPLETE` (임의 단계에서 ERROR). 플래그(`enable_pdf/enable_press_pdf/enable_tiff`)에 따라 일부 단계는 생략된다.

**사용처**

| 파일 | 연산 |
|------|------|
| `apps/cts/api/src/modules/print-control/sender/sender.service.ts` | `assignOutput`: 기존 행 존재 시 version+1 + status INIT 리셋 (재전송), 없으면 create(status=INIT, pressedAt=now) |
| `apps/cts/api/src/modules/print-control/monitor/monitor.service.ts` | 현황 목록 read |
| `apps/cts/pdf-gen/src/lib/print-control.ts` | 워커 폴링: `findFirst({ status, orderBy: pressedAt asc })` + output 관계 include |
| `apps/cts/pdf-gen/src/lib/output-target.ts` | `updateStatus(uid, status, version)` — version 낙관적 잠금으로 갱신, pdfAt/psAt 기록 |
| `storage.controller.ts` | print-control JSON 파일 서빙 |

### `proof_print_control` (ProofPrintControl)

교정지(Proof) 출력 작업. targetUid가 page_layout/page_layout_ad를 가리키는 **다형적 참조** (pageType으로 구분).

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| media_uid | varchar FK → media_info, Cascade | |
| printer_uid | varchar FK → printer_info, Cascade | |
| page_type | enum(ProofPrintPageType) | PAGE_LAYOUT / PAGE_LAYOUT_AD |
| target_uid | varchar | pageType에 따라 PageLayout.uid 또는 PageLayoutAd.uid |
| status | enum(ProofPrintStatus) default INIT | |
| printed_user_uid | varchar FK → user_info, Cascade | |
| created_at / updated_at | timestamp | |

Index: `(media_uid, created_at)` — `idx_proof_print_control_media_created`

**상태 전이 (ProofPrintStatus)**: `INIT → PRESS_PDF_GEN → PRINTING → SUCCESS / ERROR`

**사용처**: `page-layout.service.ts` / `ad-layout.service.ts`의 proof 메서드(create — 프린터가 같은 매체 소속인지 검증), `monitor.service.ts` (목록/retry), `apps/cts/pdf-gen/src/proof/proof.ts` (워커: `findFirst({ status: 'INIT', orderBy: createdAt asc })` → PDF 생성 → CUPS 전송 → setProofStatus). 스냅샷 JSON은 `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`.

---

## 에이전트 (AI 편집) — OAuth 2.1

MCP `/mcp/layout` 인증은 OAuth 2.1이다. 사용자 로그인·세션 테이블(`user_token`)은 이 흐름에서 변경되지 않는다.

### `oauth_client` (OAuthClient)

등록된 OAuth 클라이언트(커넥터). **전역 엔티티**이며 회사 귀속은 `agent_grant`가 담당한다.
DCR은 public client(`token_endpoint_auth_method=none`)만 등록하며, 서버 자격증명(기밀/`client_credentials`) 클라이언트는 지원하지 않는다.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| client_id | varchar **unique** | `mcp_<uuid>` |
| name | varchar | 커넥터 표시 이름 (동의 화면에 노출) |
| redirect_uris | varchar[] | 정확 일치 검증. https 또는 loopback http |
| grant_types | varchar[] | authorization_code / refresh_token (client_credentials 미지원) |
| created_at / updated_at | timestamp | |

### `agent_grant` (AgentGrant)

(client × 사용자) 위임 단위. 회수·회사 격리의 기준이며 `uid`가 MCP 계층의 `agentKey`다.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | `gr_<uuid>` = agentKey |
| client_uid | varchar | → oauth_client |
| company_uid | varchar | 격리 기준 |
| user_uid | varchar | 위임 사용자 (D-19) |
| scopes | varchar[] | layout:read / layout:write |
| is_use / expires_at / revoked_at / revoked_reason | | 회수 상태 |
| last_used_at | timestamp nullable | 60초 스로틀 갱신 |
| consented_at | timestamp | 최근 동의 시각 |
| created_at / updated_at | timestamp | |

Unique: `(client_uid, user_uid)`. Index: `(company_uid, is_use)`, `user_uid`.

### `oauth_authorization_code` (OAuthAuthorizationCode)

인가 코드. 평문 미저장(SHA-256). 60초·1회용이며 PKCE challenge, redirect URI, resource에 바인딩된다. 사용 완료 시 `used_at`이 세팅된다.

### `oauth_token` (OAuthToken)

발급 토큰 1쌍 = 1행. opaque access/refresh를 SHA-256 해시로 저장한다.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| token_family_id | varchar | 회전·재사용 감지 단위 |
| grant_uid / client_uid | varchar | |
| access_token_hash | varchar **unique** | |
| access_expires_at | timestamp | 15분 |
| refresh_token_hash | varchar **unique** nullable | 회전 시 이전 행은 `rotated_at`만 세팅 |
| refresh_expires_at | timestamp nullable | 14일 |
| scopes / resource | varchar[] / varchar | audience = `MCP_RESOURCE_URL` |
| last_used_at / rotated_at / revoked_at | timestamp nullable | |
| created_at | timestamp | |

**사용처**

| 파일 | 연산 |
|------|------|
| `apps/cts/api/src/modules/oauth/token.service.ts` | code 교환·refresh 회전·재사용 감지·Bearer 검증·철회 |
| `apps/cts/api/src/modules/oauth/grant.service.ts` | grant CRUD (회사 격리) |
| `apps/cts/api/src/modules/oauth/oauth.route.ts` | 동의 승인 → grant upsert + code 발급 |

비고: `session_key`(레이아웃 세션 키)는 클라이언트 메모리에만 존재하며 DB/로그 어디에도 저장하지 않는다(D-9, C-7). 위 테이블은 OAuth 자격증명만 보관한다.

---

## 감사 로그

### `log` (Log)

시스템 감사 로그 — **성공한 이벤트만 기록**. 상세 운영 규칙은 [`audit-log.md`](./audit-log.md) 참조.

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| company_uid | varchar FK → company_info, **onDelete: Restrict** | |
| user_uid / media_uid | varchar nullable FK (SetNull) | 삭제 후에도 로그 보존 |
| user_login_id / user_name | varchar nullable | 행위자 스냅샷 (FK 아님) |
| user_roles | json nullable | 로그인 시점 역할 스냅샷 |
| module | enum(LogModule) | AUTH/DESK/EDITOR/AD_EDITOR/PLANNER/PRINT_CONTROL/ADMIN/SYSTEM/AGENT |
| action | enum(LogAction) | |
| entity_type / entity_uid | varchar | 대상 엔티티 |
| method / route / client_source / request_id / ip_address | varchar nullable | 요청 컨텍스트 |
| before / after / metadata | json nullable | 데이터 스냅샷 |
| created_at | timestamp | |

인덱스 (모두 createdAt Desc 조합): `(company_uid, created_at)`, `(user_uid, created_at)`, `(entity_type, entity_uid, created_at)`, `(entity_uid, created_at)`, `(action, created_at)`, `(module, created_at)`, `(request_id)`, `(company_uid, action, created_at)`

**사용처**: `apps/cts/api/src/modules/log/log.service.ts` — write-only (`create` / `createMany`). best-effort(실패 시 무시, throw 없음). 9개 이상 컨트롤러(auth/desk/editor/ad-editor/planner/print-control/system)에서 서비스 성공 후 호출.

---

## Enum 정의

| Enum | 값 | 사용 컬럼 |
|------|-----|----------|
| `ColorType` | CMYK, GRAY, RGB | ad.color_type, image.color_type, week_plan.color_type, daily_plan.color_type |
| `ImageType` | CUT, IMAGE, GRAPHIC | image.image_type |
| `PageStatus` | INIT, EDIT, PRESS | page_layout.status, page_layout_ad.status |
| `PrintStatus` | INIT, PRESS_PDF_GEN, PDF, PDF_GEN, TIFF, TIFF_GEN, COMPLETE, ERROR | print_control.status |
| `AIType` | NONE, OPENAI, CLAUDE, GEMINI, CUSTOM | media_ai_info.type |
| `FramePositionType` | static, absolute | page_pattern.position |
| `PagePatternType` | ELEMENT, TEXTSTYLE | page_pattern.type |
| `LogAction` | LOGIN, LOGOUT, PASSWORD_CHANGE, LOCK, UNLOCK, LOCK_RELEASE_ALL, CONTENT_OPEN/CLOSE/SAVE/PRESS/UNPRESS/COPY, CREATE, UPDATE, DELETE, BATCH_CREATE, BATCH_SYNC, BATCH_DELETE, GENERATE_DAILY, COPY_TO_DAY, ASSIGN_OUTPUT, PROOF_PRINT, AI_FIT_TEXT, UPSERT, AI_EDIT, AI_UNDO, AI_SESSION_ATTACH, AI_SESSION_DETACH, AI_OAUTH_CONSENT, AI_OAUTH_REVOKE | log.action |
| `LogModule` | AUTH, DESK, EDITOR, AD_EDITOR, PLANNER, PRINT_CONTROL, ADMIN, SYSTEM, AGENT | log.module |
| `NetworkPrinterType` | JetDirect, IPP, LPD | printer_info.type |
| `ProofPrintPageType` | PAGE_LAYOUT, PAGE_LAYOUT_AD | proof_print_control.page_type |
| `ProofPrintStatus` | INIT, PRESS_PDF_GEN, PRINTING, SUCCESS, ERROR | proof_print_control.status |

---

## 주요 워크플로우와 테이블 관계

### 1. GENERATE_DAILY (주간 계획 → 일간 계획 생성)

가장 복잡한 트랜잭션 (`daily-plan.service.ts`).

```
week_plan (mediaUid, day 조회)
  → 트랜잭션:
      1. publish create (mediaUid, pubDate, pressNum = media_info.press_num 기반)
      2. media_info.press_num update
      3. week_plan → daily_plan createMany
  → 커밋 후 (별도 단계):
      4. page_layout 초기 생성 + layout JSON 파일 작성 (page-layout-creator.ts)
      5. page_layout_ad 초기 생성 + ad-layout JSON 파일 작성
```

### 2. 레이아웃 편집 사이클 (PageLayout / PageLayoutAd 공통)

```
open   → is_lock=true, lock_user_uid 설정          (status: INIT→EDIT)
save   → version+1, JSON 파일 교체
press  → status=PRESS, pressed_count+1, pressed_at 기록
unpress→ status=EDIT (sender에서 수행)
close  → is_lock=false, lock_user_uid=null
```

잠금은 로그아웃 시 `auth.service.ts releaseAllLocks()`가 5개 콘텐츠/레이아웃 테이블을 일괄 해제한다.

### 3. 출력 (Print Flow)

```
sender.assignOutput → print_control create/update (status=INIT, version+1)
pdf-gen 워커 폴링   → findFirst(status=INIT, pressedAt asc)
                    → output_info 플래그/target으로 형식 결정
                    → font_info / color_info 로드 (회사 단위)
                    → print_control.status 전이 (version 낙관적 잠금)
                      PRESS_PDF_GEN → PDF → PDF_GEN → TIFF → TIFF_GEN → COMPLETE
storage.controller  → 생성물 JSON/이미지 파일 서빙
```

### 4. 교정 출력 (Proof Flow)

```
editor/ad-editor proof 메서드 → proof_print_control create (status=INIT)
pdf-gen proof 워커            → INIT 폴링 → 스냅샷 JSON 저장 → CUPS 전송
                              → PRESS_PDF_GEN → PRINTING → SUCCESS/ERROR
```

### 5. 일간 계획 변경 동기화

```
daily_plan update (pageHeaderUid/pageTemplateUid/adInfoUid 변경)
  → page_layout 전체 조회 → layout JSON 파일 수정 → version+1
  → ad_info_uid 변경 시: page_layout_ad delete + recreate (파일 재작성)
```

변경 차단 조건: 대상 plan의 PageLayout/PageLayoutAd 중 press(PRESS) 또는 lock(is_lock=true) 상태가 하나라도 있으면 update/delete 거부.

### 6. 에이전트 레이아웃 세션 (AI 편집)

```
MCP 클라이언트 등록 (DCR)                  → oauth_client create (public, PKCE)
/authorize (사람 동의)                      → agent_grant upsert + authorization code
/token                                      → oauth_token create (opaque, hashed)
MCP /mcp/layout 인증                   → Bearer → token/grant/client/user 재조회
MCP /mcp/layout 도구 호출             → LayoutSessionHub (메모리) → WS req → layout-ui
layout.session.attach (사람 승인)          → 클라이언트가 session key 발급 (메모리 only)
cmd.apply (baseRevision 일치)              → 클라 히스토리 pushSnapshot 1건 + revision+1
에이전트 저장                              → 없음 (사람만 저장, D-4)
```

- 서버는 문서 사본을 저장하지 않는다 — OAuth 테이블은 자격증명만, 레이아웃 세션 상태(revision/summary/session key)는 프로세스 메모리에만 존재한다.
- 감사로그는 `log` 테이블에 `module=AGENT`, `action=AI_EDIT/AI_UNDO/AI_SESSION_ATTACH/AI_SESSION_DETACH/AI_OAUTH_CONSENT/AI_OAUTH_REVOKE`로 기록하며, `user_uid`=위임 사용자, 에이전트 식별은 `metadata.agentKey/oauthClientId`(동의·회수는 `agentGrantUid/oauthClientId`)로 남긴다.
