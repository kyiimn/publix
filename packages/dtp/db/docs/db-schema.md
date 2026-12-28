# DTP DB 설계서

> `packages/dtp/db/prisma/schema.prisma` 기준. PostgreSQL (Prisma ORM).
> 웹DTP(도서·잡지) 전용 스키마이며 CTS(신문) 스키마(`packages/cts/db`)와 물리적으로 분리되어 있다(`dtp_*` 테이블 접두).
>
> ⚠️ **스키마 변경 시 이 문서를 함께 갱신할 것** — 절차는 `packages/dtp/db/AGENTS.md` → DB SCHEMA DOC SYNC.

**목차**

1. [개요](#개요)
2. [공통 설계 규칙](#공통-설계-규칙)
3. [ER 관계 개요](#er-관계-개요)
4. [도메인별 테이블](#도메인별-테이블)
   - [테넌트 / 조직 / 인증](#테넌트--조직--인증)
   - [OAuth 2.1 / 감사 로그](#oauth-21--감사-로그)
   - [출판물 / 발행본 / 권한](#출판물--발행본--권한)
   - [업체 자원 / 출판물 오버라이드](#업체-자원--출판물-오버라이드)
   - [문서 / 북 / 출력 작업](#문서--북--출력-작업)
   - [문서 템플릿 / 북 구성 템플릿](#문서-템플릿--북-구성-템플릿)
   - [에셋 / 원고 / 배치](#에셋--원고--배치)
5. [Enum 정의](#enum-정의)
6. [주요 워크플로우와 테이블 관계](#주요-워크플로우와-테이블-관계)

---

## 개요

| 분류 | 모델 수 | 테이블 |
|------|---------|--------|
| 테넌트 / 조직 / 인증 | 5 | `dtp_company`, `dtp_company_limit`, `dtp_dept`, `dtp_user`, `dtp_user_token` |
| OAuth 2.1 | 4 | `dtp_oauth_client`, `dtp_agent_grant`, `dtp_oauth_authorization_code`, `dtp_oauth_token` |
| 감사 로그 | 1 | `dtp_log` |
| 출판물 / 발행본 / 권한 | 3 | `dtp_title`, `dtp_edition`, `dtp_role_assignment` |
| 업체 자원 | 4 | `dtp_font`, `dtp_color`, `dtp_unit`, `dtp_output_preset` |
| 출판물 오버라이드 | 4 | `dtp_title_font_policy`, `dtp_title_font_item`, `dtp_title_color_override`, `dtp_title_color_item` |
| 문서 / 북 / 출력 작업 | 4 | `dtp_document`, `dtp_book`, `dtp_book_document`, `dtp_output_job` |
| 문서 템플릿 / 북 구성 템플릿 | 3 | `dtp_document_template`, `dtp_book_composition_template`, `dtp_book_composition_template_item` |
| 에셋 / 원고 / 배치 | 5 | `dtp_asset`, `dtp_asset_version`, `dtp_asset_placement`, `dtp_article`, `dtp_article_placement` |
| **합계** | **33** | |

- Prisma 모델명 ↔ 실제 테이블명은 `@@map("dtp_*")`으로 매핑된다.
- 스칼라 컬럼은 `@map`으로 snake_case 매핑된다. **`@map`이 없는 필드는 camelCase DB 컬럼명을 유지한다** (예: `Edition.editionNo`, `OutputJob.options`, `OAuthToken.scopes`).
- PK는 `uid String @id @default(uuid())`가 원칙이다. 유일한 예외는 `dtp_oauth_authorization_code`로, CTS 원형과 동일하게 `code_hash`가 unique 키이며 `uid` 컬럼이 없다.
- 생성/수정 시각은 `created_at`(기본 `now()`), `updated_at`(`@updatedAt`, 해당 모델만).
- `@publix/dtp-db` 패키지는 Prisma 클라이언트·모델 타입·`resolveEffectiveResources`의 단일 소스다.

## 공통 설계 규칙

| 규칙 | 설명 |
|------|------|
| companyUid 스코프 | 회사 소유 데이터는 `company_uid` 컬럼으로 격리한다. API 서비스는 모든 쿼리에 `companyUid`를 강제하고 타 업체 리소스 접근 시 403(`SCOPE_MISMATCH`)/404(`NOT_FOUND`)로 차단한다 |
| 저장 상대경로 | `Document.storageUid`, `AssetVersion.origStorageUid`/`proxyStorageUid`, `OutputJob.pdfStorageUid`는 uid가 아니라 **`@publix/dtp-storage`의 `save()`가 반환한 상대경로**를 저장한다. 날짜 파티션 재계산으로 경로를 재구성하지 않는다 |
| BigInt | `CompanyLimit.storageBytes`, `AssetVersion.bytes`, `OutputJob.bytes`는 PostgreSQL `BIGINT`다. API 경로는 `bigintJson`/`bigintJsonMiddleware()`로 직렬화한다 |
| Decimal mm | `Edition.trimWidthMm`/`trimHeightMm`/`paperThicknessMm`/`boardThicknessMm`은 `Decimal(6,2)`/`Decimal(6,3)`이며, 응답 매퍼에서 `Number()`로 변환해 응답 타입 `number`로 노출한다 |
| 불변 판 | `Edition.status`가 `PUBLISHED`/`ARCHIVED`이면 해당 Edition과 하위 Book·BookDocument·Document의 모든 쓰기 API가 관리자 포함 전원에게 `409 EDITION_IMMUTABLE`로 거부된다 |
| onDelete 정책 | 회사 계층은 `Cascade`, 감사 추적 사용자 컬럼(created/updated/lock user)은 `SetNull`, `RoleAssignment`의 주체/스코프 FK는 `Cascade`로 고아 행을 차단한다 |
| RoleAssignment XOR | 주체(`user_uid` XOR `dept_uid`)는 정확히 1, 스코프(`title_uid`, `edition_uid`)는 최대 1(둘 다 NULL = 회사 스코프)로 PostgreSQL CHECK 제약으로 강제된다 (아래 상세) |
| 북 문서 재정렬 | `dtp_book_document`의 `@@unique([book_uid, sort_order])` 전제로, 재정렬 API는 단일 트랜잭션에서 2단계 음수 오프셋(-1,-2,…) → 0..N-1 갱신을 수행한다 |
| 문서 잠금 | `is_lock`, `lock_user_uid`, `lock_expires_at`(TTL 15분) 조합. 유효 잠금은 `is_lock = true AND lock_expires_at IS NOT NULL AND lock_expires_at > now()`일 때만 인정한다 |

## ER 관계 개요

```
dtp_company ─┬─ dtp_company_limit (1:1, company_uid unique)
             ├─ dtp_user_token ── dtp_user ── dtp_dept
             ├─ dtp_font / dtp_color / dtp_unit / dtp_output_preset
             ├─ dtp_title ─┬─ dtp_edition ─┬─ dtp_document ─┬─ dtp_book_document ── dtp_book
             │             │               │                ├─ dtp_asset_placement
             │             │               │                └─ dtp_article_placement
             │             │               ├─ dtp_output_job
             │             │               └─ dtp_role_assignment
             │             ├─ dtp_article
             │             ├─ dtp_asset (title_uid nullable → 업체 공용/출판물 전용)
             │             ├─ dtp_title_font_policy ──< dtp_title_font_item ── dtp_font
             │             └─ dtp_title_color_override ──< dtp_title_color_item
             ├─ dtp_asset ──< dtp_asset_version (원본/프록시 불변 버전)
             ├─ dtp_log
             └─ dtp_oauth_client ── dtp_agent_grant (OAuth 테이블은 회사/사용자 FK 없이 uid 참조)

dtp_output_job ── dtp_book (nullable) / dtp_document (nullable)

북 구성 템플릿: dtp_book_composition_template ──< dtp_book_composition_template_item ── dtp_document_template
  dtp_book.source_composition_uid ── dtp_book_composition_template (SetNull)
  dtp_document.assigned_user_uid ── dtp_user (SetNull, D7 배정)
```

---

## 도메인별 테이블

### 테넌트 / 조직 / 인증

#### `dtp_company` (Company)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| name | varchar(128) | | 업체명 (CTS와 동일한 최대 길이) |
| created_at / updated_at | timestamp | | |

#### `dtp_company_limit` (CompanyLimit)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | **unique**, FK → dtp_company, Cascade | 1:1 |
| max_titles | int | default 10 | 최대 출판물 수 (0 = 무제한) |
| max_users | int | default 0 | 최대 사용자 수 (0 = 무제한, CTS 의미와 동일) |
| storage_bytes | bigint | default 10000000000 | 저장 쿼터 |
| max_concurrent_outputs | int | default 1 | 동시 출력 수 |
| mcp_limit | int | default 0 | -1 = MCP 비활성화 |
| created_at / updated_at | timestamp | | |

#### `dtp_dept` (Dept)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| name | varchar(128) | | CTS와 동일한 최대 길이 |
| sort | int | default 0 | |
| created_at / updated_at | timestamp | | |

- **Index:** `[company_uid]`

#### `dtp_user` (User)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| dept_uid | varchar(36)? | FK → dtp_dept, SetNull | 소속 부서 |
| login_id | varchar(128) | **unique** | CTS와 동일하게 전역 유니크 |
| password | varchar(255) | | bcrypt 해시 |
| name | varchar(128) | | CTS와 동일한 최대 길이 |
| email | varchar(255)? | nullable | |
| company_role | enum CompanyRole | default MEMBER | 테넌트 역할 |
| is_use | boolean | default true | 비활성화 플래그 |
| created_at / updated_at | timestamp | | |

- **Index:** `[company_uid]`

#### `dtp_user_token` (UserToken)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| user_uid | varchar(36) | FK → dtp_user, Cascade | |
| refresh_token | varchar(512) | **unique** | 단일 세션 정책 |
| session_id | varchar(36) | | access JWT `sid` 대조 |
| expires_at | timestamp | | |
| created_at | timestamp | | |

- **Index:** `[user_uid, session_id]`

### OAuth 2.1 / 감사 로그

#### `dtp_oauth_client` (OAuthClient)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| client_id | text | **unique** | |
| name | text | | |
| redirect_uris | text[] | | |
| grant_types | text[] | | |
| created_at / updated_at | timestamp | | |

#### `dtp_agent_grant` (AgentGrant)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | agentKey |
| client_uid | text | | |
| company_uid | text | | |
| user_uid | text | | |
| scopes | text[] | | |
| is_use | boolean | default true | |
| expires_at | timestamp? | nullable | |
| last_used_at | timestamp? | nullable | |
| consented_at | timestamp | | |
| revoked_at | timestamp? | nullable | |
| revoked_reason | text? | nullable | |
| created_at / updated_at | timestamp | | |

- **Unique:** `[client_uid, user_uid]`
- **Index:** `[company_uid, is_use]`, `[user_uid]`

#### `dtp_oauth_authorization_code` (OAuthAuthorizationCode)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| code_hash | text | **unique** | 평문 코드 미저장 |
| client_uid | text | | |
| grant_uid | text | | |
| redirect_uri | text | | |
| scopes | text[] | | |
| code_challenge | text | | PKCE |
| code_challenge_method | text | | |
| resource | text | | |
| expires_at | timestamp | | |
| used_at | timestamp? | nullable | |
| created_at | timestamp | | |

- **Index:** `[expires_at]`

#### `dtp_oauth_token` (OAuthToken)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| token_family_id | text | | refresh 재사용 감지 |
| grant_uid | text | | |
| client_uid | text | | |
| access_token_hash | text | **unique** | |
| access_expires_at | timestamp | | |
| refresh_token_hash | text? | **unique**, nullable | |
| refresh_expires_at | timestamp? | nullable | |
| scopes | text[] | | |
| resource | text | | |
| last_used_at | timestamp? | nullable | |
| rotated_at | timestamp? | nullable | |
| revoked_at | timestamp? | nullable | |
| created_at | timestamp | | |

- **Index:** `[grant_uid, revoked_at]`, `[token_family_id]`, `[access_expires_at]`

#### `dtp_log` (Log)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| user_login_id | text? | nullable | |
| user_name | varchar(100)? | nullable | |
| user_roles | jsonb? | nullable | |
| module | enum LogModule | | |
| action | enum LogAction | | |
| entity_type | varchar(64) | | |
| entity_uid | text? | nullable | |
| method | text? | nullable | |
| route | text? | nullable | |
| client_source | varchar(32)? | nullable | |
| request_id | varchar(64)? | nullable | |
| ip_address | text? | nullable | |
| before / after / metadata | jsonb? | nullable | |
| created_at | timestamp | | |

- **Index:** `[company_uid, created_at DESC]`(`dtp_log_company_created_idx`), `[user_uid, created_at DESC]`, `[entity_type, entity_uid, created_at DESC]`, `[entity_uid, created_at DESC]`, `[action, created_at DESC]`, `[module, created_at DESC]`, `[request_id]`, `[company_uid, action, created_at DESC]`

### 출판물 / 발행본 / 권한

#### `dtp_title` (Title)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| publication_type | enum PublicationType | default BOOK | BOOK/MAGAZINE |
| name | varchar(200) | | |
| subtitle | varchar(255)? | nullable | |
| imprint | varchar(100)? | nullable | 임프린트 |
| series | varchar(100)? | nullable | 시리즈 |
| authors_json | jsonb? | nullable | |
| issn | varchar(9)? | nullable | 잡지용 |
| onix_metadata | jsonb? | nullable | |
| sort | int | default 0 | |
| is_use | boolean | default true | |
| created_user_uid / updated_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at / updated_at | timestamp | | |

- **Unique:** `[company_uid, name]`
- **Index:** `[company_uid]`

#### `dtp_edition` (Edition)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| title_uid | varchar(36) | FK → dtp_title, Cascade | |
| name | varchar(200) | | |
| status | enum EditionStatus | default DRAFT | |
| due_date | timestamp? | nullable | 마감 |
| print_run | int? | nullable | 부수 |
| output_preset_uid | varchar(36)? | nullable | |
| editionNo | int? | nullable | 도서: 판 |
| printingNo | int? | nullable | 도서: 쇄 |
| isbn13 | varchar(17)? | nullable | 도서 |
| volumeNo | int? | nullable | 잡지: 권 |
| issueNo | int? | nullable | 잡지: 호 |
| cover_date | timestamp? | nullable | 잡지: 표지일 |
| parent_edition_uid | varchar(36)? | FK → dtp_edition(self), SetNull | 계보 |
| forkReason | enum ForkReason? | nullable | NEW/REPRINT/REVISION |
| trim_width_mm | decimal(6,2)? | nullable | 재단 폭 |
| trim_height_mm | decimal(6,2)? | nullable | 재단 높이 |
| bindingType | enum BindingType? | nullable | 제본 |
| paper_thickness_mm | decimal(6,3)? | nullable | 내지 두께 |
| board_thickness_mm | decimal(6,3)? | nullable | 보드 두께 |
| created_user_uid / updated_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at / updated_at | timestamp | | |

- **Index:** `[company_uid, title_uid]`, `[title_uid, status]`

#### `dtp_role_assignment` (RoleAssignment)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| user_uid | varchar(36)? | FK → dtp_user, Cascade | 주체 (user XOR dept) |
| dept_uid | varchar(36)? | FK → dtp_dept, Cascade | 주체 |
| title_uid | varchar(36)? | FK → dtp_title, Cascade | 스코프 (title/edition 최대 1, 둘 다 NULL = 회사 스코프) |
| edition_uid | varchar(36)? | FK → dtp_edition, Cascade | 스코프 |
| role | enum DtpRole | | |
| effect | enum PermissionEffect | default ALLOW | ALLOW/DENY |
| created_at | timestamp | | |

- **Index:** `[company_uid, user_uid]`, `[company_uid, dept_uid]`, `[company_uid, title_uid]`, `[company_uid, edition_uid]`
- **CHECK (마이그레이션 `20261218000000_init`에 수기 추가):**

```sql
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_subject_xor"
  CHECK ((user_uid IS NOT NULL) <> (dept_uid IS NOT NULL));
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_scope_xor"
  CHECK (num_nonnulls(title_uid, edition_uid) <= 1);
```

> 스코프 CHECK는 마이그레이션 `20261221000000_planner_role_company_scope`에서 "최대 1개"로 완화되었다
> (둘 다 NULL = 회사 스코프 — 회사 전체 Title/전체 Edition에 적용).

### 업체 자원 / 출판물 오버라이드

#### `dtp_font` (Font)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| title_uid | varchar(36)? | FK → dtp_title, SetNull | null = 업체 공용, 값 = 출판물 전용 (`20261218001000_add_font_title_scope`) |
| name | varchar(128) | | `FontEntry.family`과 동일 값 |
| description | varchar(4096)? | nullable | |
| file_name | varchar(256) | | 원본 파일명 |
| file_size | int | | |
| extension | text | | ttf/otf |
| sort | int | | |
| is_use | boolean | default true | CTS `is_map` 오탈자 수정 |
| created_at / updated_at | timestamp | | |

- **Unique:** `[company_uid, name]`, `[company_uid, file_name, extension]`
- **Index:** `[company_uid, updated_at]`, `[company_uid, title_uid]`

#### `dtp_color` (Color)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| name | varchar(128) | | `swatchKey` 매칭 기준 |
| description | varchar(4096)? | nullable | |
| c / m / y / k | int | | CMYK 0~100 |
| sort | int | | |
| is_use | boolean | default true | |
| created_at / updated_at | timestamp | | |

- **Unique:** `[company_uid, name]`
- **Index:** `[company_uid, updated_at]`

#### `dtp_unit` (Unit)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | **unique**, FK → dtp_company, Cascade | 1:1 |
| font_size | varchar(10) | default "mm" | Q/pt/mm |
| line_gap | varchar(10) | default "percent" | H/pt/mm/percent |
| letter_spacing | varchar(10) | default "percent" | U/percent |

#### `dtp_output_preset` (OutputPreset)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| name | varchar(128) | | |
| enable_pdf | boolean | default false | |
| enable_press_pdf | boolean | default false | |
| enable_tiff | boolean | default false | |
| enable_crop_marks | boolean | default false | |
| enable_bleed_marks | boolean | default false | |
| pdf_target / press_pdf_target / tiff_target | jsonb? | nullable | |
| pdf_standard | text | nullable | `NONE` / `PDFX4` / `PDFX1A` (NULL은 `NONE`) |
| pdfx4_output_intent | text | nullable | OutputIntent 프리셋 ID (PDFX4·PDFX1A 공용) |
| spot_color_policy | text | nullable | `convert-to-process` / `preserve` (NULL은 `convert-to-process`) |
| pdfx1a_version | text | nullable | PDF/X-1a 버전 `2001` / `2003` (NULL은 기본값 `2001`, `PDFX1A` 외에는 NULL) |
| pdfx1a_flatten_dpi | int | nullable | PDF/X-1a 평탄화 해상도(72~2400, NULL은 기본값 300) |
| pdfx1a_flatten_quality | int | nullable | PDF/X-1a 평탄화 품질(0~100, NULL은 기본값 100) |
| created_at / updated_at | timestamp | | |

#### `dtp_title_font_policy` (TitleFontPolicy)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| title_uid | varchar(36) | **unique**, FK → dtp_title, Cascade | 1:1 |
| policy_mode | enum TitleFontPolicyMode | default INHERIT_ALL | INHERIT_ALL/ALLOWLIST/EXTEND |
| created_at / updated_at | timestamp | | |

#### `dtp_title_font_item` (TitleFontItem)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| policy_uid | varchar(36) | FK → dtp_title_font_policy, Cascade | |
| font_uid | varchar(36) | FK → dtp_font, Cascade | |
| sort | int | default 0 | |

- **Unique:** `[policy_uid, font_uid]`

#### `dtp_title_color_override` (TitleColorOverride)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| title_uid | varchar(36) | **unique**, FK → dtp_title, Cascade | 1:1 |
| created_at / updated_at | timestamp | | |

#### `dtp_title_color_item` (TitleColorItem)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| override_uid | varchar(36) | FK → dtp_title_color_override, Cascade | |
| swatch_key | varchar(100) | | `Color.name` 기준 매칭 |
| operation | enum TitleColorOperation | | OVERRIDE/EXTEND/HIDE |
| c / m / y / k | int? | nullable | OVERRIDE/EXTEND 필수, HIDE는 null |
| sort | int | default 0 | |

- **Unique:** `[override_uid, swatch_key]`

### 문서 / 북 / 출력 작업

#### `dtp_document` (Document)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| edition_uid | varchar(36) | FK → dtp_edition, Cascade | |
| title | varchar(200) | | |
| storage_uid | text | | `dtp-doc` 상대경로 |
| version | int | default 1 | 낙관적 버전 |
| is_lock | boolean | default false | |
| lock_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| lock_expires_at | timestamp? | nullable | TTL 15분 |
| lock_session_id | text? | nullable | 탭(편집 세션) 식별자 — 같은 사용자의 다른 탭도 배타 |
| assigned_user_uid | varchar(36)? | FK → dtp_user, SetNull | D7 — 북 구성 슬롯의 임무 배정(권한 아님, 인계/뱃지/카드 용도) |
| created_user_uid / updated_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at / updated_at | timestamp | | |
| content_saved_at | timestamp | NOT NULL DEFAULT now() | 본문 저장 시각 — 제목·담당자·잠금 등 메타데이터 변경 제외(북 패널 `modified` 배지 기준) |

- **Index:** `[company_uid, edition_uid]`, `[is_lock, lock_expires_at]`, `[company_uid, assigned_user_uid]`

#### `dtp_book` (Book)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| edition_uid | varchar(36) | FK → dtp_edition, Cascade | |
| name | varchar(200) | | |
| description | varchar(4096)? | nullable | |
| version | int | default 1 | |
| style_source_doc_uid | varchar(36)? | FK → dtp_document, SetNull | 스타일 소스 문서 |
| source_composition_uid | varchar(36)? | FK → dtp_book_composition_template, SetNull | D3 — 생성 시점 북 구성 템플릿 출처(정보성) |
| numbering_options | jsonb? | nullable | BookNumberingOptions (템플릿 기본값 전파) |
| sync_options | jsonb? | nullable | BookSyncOptions |
| created_user_uid / updated_user_uid | varchar(36)? | | |
| created_at / updated_at | timestamp | | |

- **Index:** `[company_uid, edition_uid]`

#### `dtp_book_document` (BookDocument)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| book_uid | varchar(36) | FK → dtp_book, Cascade | |
| document_uid | varchar(36) | FK → dtp_document, Cascade | |
| source_slot_uid | varchar(36)? | nullable | D3 — 생성 시점 슬롯 출처(FK 없음, 정보성 스냅샷) |
| expected_pages | int? | nullable | D6 — 예정 쪽수 스냅샷(템플릿 슬롯 기본값 복사·수동 편집) |
| sort_order | int | default 0 | |
| numbering_override | jsonb? | nullable | |
| cached_page_range | jsonb? | nullable | UI 캐시 |
| cached_list_seeds | jsonb? | nullable | BookListSeeds — continueAcrossBook 명명 목록 시드 캐시 |
| cached_note_seeds | jsonb? | nullable | BookNoteSeeds — 각주/미주 북 연속 시드 캐시 |
| created_at / updated_at | timestamp | | |
| numbering_refreshed_at | timestamp | NOT NULL DEFAULT now() | 북이 이 문서를 마지막으로 반영(번호 갱신)한 시각 — `modified` 배지 기준선. reorder·제목·번호옵션 변경으로는 갱신되지 않음 |

- **Unique:** `[book_uid, sort_order]` — **재정렬 시 2단계 음수 오프셋 갱신의 전제(반드시 유지)**
- **Unique:** `[book_uid, document_uid]`
- **Index:** `[book_uid]`

#### `dtp_output_job` (OutputJob)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| edition_uid | varchar(36) | FK → dtp_edition, Cascade | |
| target_type | enum OutputJobTargetType | | BOOK/DOCUMENT/BOOK_PACKAGE |
| book_uid | varchar(36)? | FK → dtp_book, SetNull | |
| document_uid | varchar(36)? | FK → dtp_document, SetNull | |
| output_preset_uid | varchar(36)? | nullable | |
| options | jsonb? | nullable | printMarks/outputMode/pdfx4/documentUids/resolvedFromPresetUid 등 |
| status | enum OutputJobStatus | default QUEUED | |
| progress | int | default 0 | 0..100 |
| worker_id | varchar(100)? | nullable | |
| heartbeat_at | timestamp? | nullable | Reaper 기준 |
| pdf_storage_uid | text? | nullable | `dtp-book-pdf`/`dtp-book-package` 상대경로 |
| total_pdf_pages | int? | nullable | |
| bytes | bigint? | nullable | 완료 시 기록 (`bigintJson` 직렬화) |
| error_code | varchar(64)? | nullable | |
| error_message | text? | nullable | |
| created_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| started_at / finished_at | timestamp? | nullable | |
| created_at / updated_at | timestamp | | |

- **Index:** `[status, created_at]`, `[company_uid, edition_uid, created_at]`, `[status, target_type, created_at]`(클레임 경로), `[status, heartbeat_at]`(Reaper 경로)

### 문서 템플릿 / 북 구성 템플릿

#### `dtp_document_template` (DocumentTemplate)

씨앗 `DocumentData`(규격+마스터+스타일+프레임)의 컨테이너. 규격은 `storage_uid`가 가리키는 `DocumentData`가 소유하며, 별도 규격 컬럼을 두지 않는다.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| title_uid | varchar(36)? | FK → dtp_title, SetNull | null = 업체 공용, 값 = Title 전용 |
| name | varchar(200) | | |
| description | varchar(4096)? | | |
| storage_uid | varchar(255) | | `dtp-doc-template` 저장 상대경로 (`doc-template/{companyUid}/{uid}.json`) |
| sort | int | default 0 | |
| is_use | boolean | default true | |
| is_lock | boolean | default false | 편집 잠금 |
| lock_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| lock_expires_at | timestamp? | nullable | TTL 15분 |
| lock_session_id | text? | nullable | 탭(편집 세션) 식별자 — 같은 사용자의 다른 탭도 배타 |
| created_user_uid / updated_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at / updated_at | timestamp | | |

- **Unique:** `[company_uid, name]`
- **Index:** `[company_uid, title_uid]`, `[is_lock, lock_expires_at]`
- **사용처 (Usage):** `document-template.service.ts`, `template-content.ts`, `edition-initialize.ts`, `book-composition.service.ts`

#### `dtp_book_composition_template` (BookCompositionTemplate)

북 구성 템플릿 — 문서 템플릿의 순서 목록(구성) 컨테이너. `numbering_options`는 인스턴스 북에 전파되는 번호매기기 기본값(D2)이며, `sync_options`는 인스턴스 전용으로 템플릿이 소유하지 않는다.

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| title_uid | varchar(36)? | FK → dtp_title, SetNull | null = 업체 공용 |
| name | varchar(200) | | |
| description | varchar(4096)? | | |
| numbering_options | jsonb? | nullable | BookNumberingOptions(@publix/dto 단일 소스) 기본값 |
| sort | int | default 0 | |
| is_use | boolean | default true | |
| created_user_uid / updated_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at / updated_at | timestamp | | |

- **Unique:** `[company_uid, name]`
- **Index:** `[company_uid, title_uid]`
- **사용처 (Usage):** `book-composition.service.ts`, `edition-initialize.ts`, `book.service.ts`(sourceComposition)

#### `dtp_book_composition_template_item` (BookCompositionTemplateItem)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| composition_uid | varchar(36) | FK → dtp_book_composition_template, Cascade | |
| document_template_uid | varchar(36) | FK → dtp_document_template, Restrict | 참조 중 템플릿 삭제 차단(`TEMPLATE_IN_USE`) |
| document_name | varchar(200) | | 생성 문서 제목 |
| assignee_user_uid | varchar(36)? | FK → dtp_user, SetNull | 편집자 배정(Document.assigned_user_uid로 기록) |
| is_style_source | boolean | default false | 스타일 소스 슬롯 — 최대 1(D2) |
| expected_pages | int? | nullable | 예정 쪽수(D6 — P2 플랫플랜 씨앗) |
| sort_order | int | default 0 | |

- **Unique:** `[composition_uid, sort_order]`
- **Partial Unique Index (원시 SQL):** `dtp_book_composition_template_item_one_style_source` — `UNIQUE (composition_uid) WHERE is_style_source` (Prisma DSL 미지원, 서비스 사전 검증과 3중 방어)
- **Index:** `[document_template_uid]`

### 에셋 / 원고 / 배치

#### `dtp_asset` (Asset)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| title_uid | varchar(36)? | FK → dtp_title, SetNull | null = 업체 공용, 값 = 출판물 전용 |
| name | varchar(255) | | |
| mime_type | varchar(100) | | |
| current_version_no | int | default 1 | 최신 불변 버전 번호 |
| tags | text[] | default [] | |
| created_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at / updated_at | timestamp | | |

- **Index:** `[company_uid, title_uid]`

#### `dtp_asset_version` (AssetVersion)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| asset_uid | varchar(36) | FK → dtp_asset, Cascade | |
| version_no | int | | 불변 버전 번호 |
| orig_storage_uid | text | | `dtp-asset-orig` 상대경로 |
| proxy_storage_uid | text | | `dtp-asset-proxy` 상대경로 |
| skip_path_extraction | boolean | default false | Path 제외 — true면 프록시 생성 시 클리핑 패스/마스크 채널 추출 생략 |
| width_px / height_px | int | | |
| dpi_x / dpi_y | int? | nullable | |
| color_space | varchar(32)? | nullable | CMYK/RGB/GRAY |
| icc_profile_name | varchar(128)? | nullable | |
| bytes | bigint | | 원본 크기 (`bigintJson` 직렬화) |
| sha256 | char(64) | | 원본 해시 |
| created_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at | timestamp | | |

- **Unique:** `[asset_uid, version_no]`

#### `dtp_asset_placement` (AssetPlacement)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | | |
| document_uid | varchar(36) | FK → dtp_document, Cascade | |
| frame_id | varchar(100) | | 이미지 프레임 ID |
| asset_uid | varchar(36) | FK → dtp_asset, Cascade | |
| placed_version_no | int | | 배치된 버전 |
| created_at / updated_at | timestamp | | |

- **Unique:** `[document_uid, frame_id]`
- **Index:** `[company_uid, asset_uid]`

#### `dtp_article` (Article)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | FK → dtp_company, Cascade | |
| title_uid | varchar(36) | FK → dtp_title, Cascade | 출판물 소속 |
| name | varchar(255) | | |
| body | text? | nullable | v1 플레인 텍스트 |
| version | int | default 1 | |
| created_user_uid / updated_user_uid | varchar(36)? | FK → dtp_user, SetNull | |
| created_at / updated_at | timestamp | | |

- **Index:** `[company_uid, title_uid]`

#### `dtp_article_placement` (ArticlePlacement)

| 컬럼 | 타입 | 제약 | 설명 |
|------|------|------|------|
| uid | varchar(36) | PK, uuid | |
| company_uid | varchar(36) | | |
| edition_uid | varchar(36) | FK → dtp_edition, Cascade | |
| document_uid | varchar(36) | FK → dtp_document, Cascade | |
| story_id | varchar(100) | | 텍스트 스토리 ID |
| article_uid | varchar(36) | FK → dtp_article, Cascade | |
| placed_version_no | int | | 배치된 원고 버전 |
| created_at / updated_at | timestamp | | |

- **Unique:** `[document_uid, story_id]`
- **Index:** `[company_uid, article_uid]`

---

## Enum 정의

| Enum | 값 |
|------|----|
| `CompanyRole` | `ADMIN`, `OPERATOR`, `MEMBER` |
| `LogAction` | `CREATE`, `UPDATE`, `DELETE`, `LOGIN`, `LOGOUT`, `STATUS_CHANGE`, `FORK`, `LOCK`, `UNLOCK`, `FORCE_UNLOCK`, `EXPORT`, `CANCEL`, `AGENT_DETACHED` |
| `LogModule` | `AUTH`, `ADMIN`, `TITLE`, `EDITION`, `DOCUMENT`, `BOOK`, `ASSET`, `ARTICLE`, `OUTPUT`, `OAUTH` |
| `PublicationType` | `BOOK`, `MAGAZINE` |
| `EditionStatus` | `DRAFT`, `IN_REVIEW`, `APPROVED`, `PUBLISHED`, `ARCHIVED` |
| `ForkReason` | `NEW`, `REPRINT`, `REVISION` |
| `BindingType` | `PERFECT`, `SADDLE_STITCH`, `HARDCOVER` |
| `DtpRole` | `VIEWER`, `EDITOR`, `REVIEWER`, `APPROVER`, `OUTPUT`, `PLANNER` |
| `PermissionEffect` | `ALLOW`, `DENY` |
| `TitleFontPolicyMode` | `INHERIT_ALL`, `ALLOWLIST`, `EXTEND` |
| `TitleColorOperation` | `OVERRIDE`, `EXTEND`, `HIDE` |
| `OutputJobStatus` | `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED` |
| `OutputJobTargetType` | `BOOK`, `DOCUMENT`, `BOOK_PACKAGE` |

## 주요 워크플로우와 테이블 관계

- **권한 평가:** `dtp_role_assignment` 후보 행을 `evaluateEffectiveRoles`(순수 함수)로 평가해 `DtpRole` 집합을 산출한 뒤 `canPerformEditionAction`/`isEditionImmutable`/`isEditionEditable`로 상태를 판정한다. `PUBLISHED`/`ARCHIVED` 쓰기는 관리자 포함 전원 차단(`EDITION_IMMUTABLE`).
- **포크(개정판·중쇄):** `dtp_edition` 새 행(`parentEditionUid`, `forkReason`) + 원본 `dtp_document` JSON 스토리지 복사 + 새 `dtp_book`/`dtp_book_document`(doc 매핑 치환) + `dtp_asset_placement`/`dtp_article_placement` 복제. `AssetVersion` 바이너리는 복사하지 않고 동일 버전을 공유 참조한다.
- **문서 편집/잠금:** `dtp_document.lock_expires_at` TTL(15분) + heartbeat. `lock_session_id`로 탭(편집 세션) 단위 배타 잠금을 유지하며, 잠금을 보유한 탭만 편집·저장할 수 있다(나머지 탭은 읽기 전용). 문서 템플릿(`dtp_document_template`)도 동일한 잠금 컬럼으로 탭 단위 단일 편집을 보장한다. 콘텐츠 저장 시 `dtp_asset_placement` 파생 인덱스를 같은 트랜잭션에서 동기화한다.
- **비동기 출력:** API는 `dtp_output_job(status=QUEUED)` 1행만 생성하고 202를 반환한다. 데몬은 `status`/`target_type`/`created_at` 인덱스로 원자 클레임하고, `status`/`heartbeat_at` 인덱스 기반 Reaper로 좀비 작업을 회수한다.
- **리소스 단일 해석:** 편집기와 PDF 데몬 모두 `resolveEffectiveResources(companyUid, titleUid)`만 호출한다. 우선순위는 문서 로컬 스냅샷 > `dtp_title_font_policy`/`dtp_title_color_override` > `dtp_font`/`dtp_color` 기본값이다.
