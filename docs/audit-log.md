# Audit Log System

시스템 내 모든 주요 이벤트를 `log` 테이블에 기록하는 감사 로그 시스템.

**성공한 이벤트만 로깅** (실패는 로깅하지 않음). 컨트롤러 레이어에서 서비스 호출 성공 후 기록.

---

## 목차

1. [아키텍처 개요](#아키텍처-개요)
2. [파일 구조](#파일-구조)
3. [데이터 모델](#데이터-모델)
   - [Log 테이블 필드](#log-테이블-필드)
   - [LogAction enum](#logaction-enum)
   - [LogModule enum](#logmodule-enum)
   - [인덱스](#인덱스)
4. [로깅 인프라](#로깅-인프라)
   - [LogService](#logservice)
   - [ActorContext & extractActor](#actorcontext--extractactor)
   - [LogEntryInput](#logentryinput)
   - [requestId 미들웨어](#requestid-미들웨어)
5. [컨트롤러에서 로깅 추가하기](#컨트롤러에서-로깅-추가하기)
   - [인증 모듈 (JWT 기반)](#인증-모듈-jwt-기반)
   - [시스템 모듈 (IP 기반)](#시스템-모듈-ip-기반)
   - [벌크 로깅](#벌크-로깅)
6. [엔티티 타입 매핑표](#엔티티-타입-매핑표)
7. [모듈별 로깅 액션 전체 목록](#모듈별-로깅-액션-전체-목록)
8. [before/after 스냅샷 가이드](#beforeafter-스냅샷-가이드)
9. [쿼리 예시](#쿼리-예시)
10. [clientSource 파생 규칙](#clientsource-파생-규칙)
11. [설계 원칙 및 제약](#설계-원칙-및-제약)

---

## 아키텍처 개요

```
요청 → decimalJsonMiddleware (Decimal 직렬화)
     → requestIdMiddleware (req.requestId 부여)
     → authenticate (req.user 설정)
     → controller
         → service 호출 (비즈니스 로직)
         → 서비스 성공 후 logService.log(actor, entry) 호출
         → 응답 반환
```

로깅은 **컨트롤러 레이어**에서 수행된다. 서비스가 아닌 컨트롤러에서 로깅하는 이유:

- 컨트롤러는 `req.user`, `req.ip`, `req.requestId` 등 HTTP 컨텍스트에 접근 가능
- 서비스 호출 성공 여부를 알 수 있어 실패를 로깅하지 않는 원칙을 지킬 수 있음
- 서비스 레이어는 비즈니스 로직에 집중

**Best-effort**: `logService.log()`는 실패해도 예외를 throw하지 않는다. 로깅 실패가 비즈니스 로직에 영향을 주지 않는다.

---

## 파일 구조

```
apps/cts/api/src/modules/log/
├── log-context.ts          # ActorContext, LogEntryInput 타입, extractActor/extractSystemActor 함수
├── log.service.ts          # LogService 클래스 (log, logMany 메서드) + logService 싱글톤
└── request-id.middleware.ts # 각 요청에 UUID requestId 부여
```

DB 스키마:

```
packages/cts/db/prisma/schema.prisma  # Log 모델, LogAction enum, LogModule enum
```

---

## 데이터 모델

### Log 테이블 필드

| 필드             | 타입       | nullable | DB 컬럼명        | 설명                                                       |
| ---------------- | ---------- | -------- | ---------------- | ---------------------------------------------------------- |
| `uid`            | String     | X        | `uid`            | PK (UUID)                                                  |
| **Actor (who)**  |            |          |                  |                                                            |
| `companyUid`     | String     | X        | `company_uid`    | 행위자 회사 UID (테넌트 격리)                              |
| `userUid`        | String     | O        | `user_uid`       | 행위자 사용자 UID (system 모듈은 null)                     |
| `userLoginId`    | String     | O        | `user_login_id`  | 행위자 로그인 ID (스냅샷 — 사용자 삭제 후에도 보존)         |
| `userName`       | String     | O        | `user_name`      | 행위자 이름 (스냅샷)                                       |
| `mediaUid`       | String     | O        | `media_uid`      | 행위자 미디어 UID (null = 회사 전체 관리자)                |
| `userRoles`      | Json       | O        | `user_roles`     | 역할 플래그 스냅샷 (`{isAdmin, isPlanner, isEditor, isAd, isPrintControl}`) |
| **Target (what)**|            |          |                  |                                                            |
| `module`         | LogModule  | X        | `module`         | 기능 영역                                                  |
| `action`         | LogAction  | X        | `action`         | 행동 종류                                                  |
| `entityType`     | String     | X        | `entity_type`    | 대상 엔티티 타입명 (예: `"PageLayout"`, `"Article"`)        |
| `entityUid`      | String     | O        | `entity_uid`     | 대상 엔티티 UID                                            |
| **Request context (how)** |    |          |                  |                                                            |
| `method`         | String     | O        | `method`         | HTTP 메서드 (`POST`, `PUT`, `PATCH`, `DELETE`)             |
| `route`          | String     | O        | `route`          | 요청 라우트 패턴                                           |
| `clientSource`   | String     | O        | `client_source`  | 클라이언트 식별 (`"layout"` / `"system"`)            |
| `requestId`      | String     | O        | `request_id`     | 요청 식별자 (연관 이벤트 그룹핑)                           |
| `ipAddress`      | String     | O        | `ip_address`     | 클라이언트 IP 주소                                         |
| **Data snapshot**|            |          |                  |                                                            |
| `before`         | Json       | O        | `before`         | 변경 전 상태 (null = 신규 생성)                            |
| `after`          | Json       | O        | `after`          | 변경 후 상태 (null = 삭제)                                 |
| `metadata`       | Json       | O        | `metadata`       | 추가 메타데이터 (버전 번호, 파일 정보 등)                  |
| **Timestamp**    |            |          |                  |                                                            |
| `createdAt`      | DateTime   | X        | `created_at`     | 기록 시각 (`@default(now())`)                              |

### 관계

| 관계     | 대상          | onDelete    | 설명                                    |
| -------- | ------------- | ----------- | --------------------------------------- |
| `company`| `CompanyInfo` | `Restrict`  | 회사 삭제 시 로그 보존 (삭제 차단)       |
| `user`   | `UserInfo`    | `SetNull`   | 사용자 삭제 시 `userUid` → null (로그 보존) |
| `media`  | `MediaInfo`   | `SetNull`   | 미디어 삭제 시 `mediaUid` → null (로그 보존) |

`userLoginId`, `userName`, `userRoles`는 스냅샷 필드이므로 사용자 삭제 후에도 값이 보존된다.

### LogAction enum

```prisma
enum LogAction {
  // Auth
  LOGIN              // 로그인
  LOGOUT             // 로그아웃
  PASSWORD_CHANGE    // 비밀번호 변경

  // Lock / Unlock
  LOCK               // 개별 락 획득
  UNLOCK             // 개별 락 해제
  LOCK_RELEASE_ALL   // 로그아웃 시 벌크 락 해제

  // Content lifecycle (레이아웃 편집 세션)
  CONTENT_OPEN       // 편집 열기 (락 획득)
  CONTENT_CLOSE      // 편집 닫기 (락 해제)
  CONTENT_SAVE       // 저장 (버전 증가)
  CONTENT_PRESS      // 확정 (PRESS 상태)
  CONTENT_UNPRESS    // 확정 해제 (EDIT 상태)
  CONTENT_COPY       // 판으로 복사

  // CRUD
  CREATE             // 생성
  UPDATE             // 수정
  DELETE             // 삭제
  BATCH_CREATE       // 일괄 생성
  BATCH_SYNC         // 일괄 동기화
  BATCH_DELETE       // 일괄 삭제

  // Special operations
  GENERATE_DAILY     // 일간 계획 자동 생성
  COPY_TO_DAY        // 요일별 계획 복사
  ASSIGN_OUTPUT      // 출력 할당
  PROOF_PRINT        // 교정출력 요청
  AI_FIT_TEXT        // AI 텍스트 맞춤
  UPSERT             // upsert (create or update)

  // Agent (MCP 레이아웃 세션)
  AI_EDIT              // 에이전트 쓰기 도구 1회 (배치 1건 = 1로그)
  AI_UNDO              // 에이전트 undo 요청
  AI_SESSION_ATTACH    // 페어링 승인 (scope 포함)
  AI_SESSION_DETACH    // 세션 종료
  AI_OAUTH_CONSENT     // OAuth 동의 승인
  AI_OAUTH_REVOKE      // 연결 해제
}
```

### LogModule enum

```prisma
enum LogModule {
  AUTH            // /auth
  DESK            // /desk (article, image, ad)
  EDITOR          // /editor (page-layout, page-pattern, ai)
  AD_EDITOR       // /ad-editor (ad-layout)
  PLANNER         // /planner (page-header, page-template, week-plan, daily-plan)
  PRINT_CONTROL   // /print-control (sender, monitor)
  ADMIN           // /admin (15개 엔티티 CRUD)
  SYSTEM          // /system (company, dept, user, media, printer-driver* — IP 기반)
  AGENT           // /mcp/layout (지면 편집 AI 에이전트 — Bearer JWT 인증)
}
```

> \* printer-driver의 드라이버 동기화(`sync`)·사용 여부 변경(`PATCH`)은 현재 감사 로깅 대상이 아닙니다.

### 인덱스

| 인덱스명                              | 필드                                   | 용도                                                    |
| ------------------------------------- | -------------------------------------- | ------------------------------------------------------- |
| `log_company_created_idx`             | `(companyUid, createdAt DESC)`         | 회사별 전체 로그 시순 조회                              |
| `log_user_created_idx`                | `(userUid, createdAt DESC)`            | 사용자별 활동 내역                                      |
| `log_entity_type_uid_created_idx`     | `(entityType, entityUid, createdAt DESC)` | **특정 엔티티의 전체 히스토리** (예: PageLayout uid)    |
| `log_entity_created_idx`              | `(entityUid, createdAt DESC)`          | uid만으로 조회 (타입 무관)                              |
| `log_action_created_idx`              | `(action, createdAt DESC)`             | 액션별 조회 (예: 모든 LOCK 이벤트)                      |
| `log_module_created_idx`              | `(module, createdAt DESC)`             | 모듈별 조회                                             |
| `log_request_idx`                     | `(requestId)`                          | 요청 단위 그룹핑 (logout → N개 unlock)                  |
| `log_company_action_created_idx`      | `(companyUid, action, createdAt DESC)` | 회사 + 액션 복합 조회                                   |

---

## 로깅 인프라

### LogService

```typescript
import { logService } from "@/modules/log/log.service";
```

| 메서드     | 시그니처                                           | 설명                                    |
| ---------- | -------------------------------------------------- | --------------------------------------- |
| `log()`    | `(actor: ActorContext, entry: LogEntryInput) => Promise<void>` | 단일 로그 기록 (best-effort)            |
| `logMany()`| `(actor: ActorContext, entries: LogEntryInput[]) => Promise<void>` | 벌크 로그 기록 (best-effort)            |

`logService`는 싱글톤으로 모든 컨트롤러에서 공유한다.

**Best-effort 동작**: `log()` / `logMany()` 내부에서 `try-catch`로 예외를 삼킨다. DB 연결 실패, 제약 위반 등 로깅 실패가 발생해도 비즈니스 로직에 영향을 주지 않는다. 실패 시 `createLogger("LogService")`로 에러 로그만 남긴다.

### ActorContext & extractActor

```typescript
import { extractActor, extractSystemActor } from "@/modules/log/log-context";
```

**`ActorContext`** — Express Request에서 추출 가능한 액터 컨텍스트:

| 필드           | 타입     | 출처                         |
| -------------- | -------- | ---------------------------- |
| `companyUid`   | string   | `req.user.companyUid` 또는 URL param |
| `userUid`      | string?  | `req.user.uid` (system는 null) |
| `userLoginId`  | string?  | `req.user.loginId`           |
| `userName`     | string?  | `req.user.name`              |
| `mediaUid`     | string?  | `req.user.mediaUid`          |
| `userRoles`    | object?  | `req.user`의 역할 플래그     |
| `method`       | string?  | `req.method`                 |
| `route`        | string?  | `req.route?.path ?? req.path` |
| `clientSource` | string?  | `deriveClientSource(req.path)` |
| `requestId`    | string?  | `req.requestId` (수동 설정)  |
| `ipAddress`    | string?  | `req.ip`                     |

**`extractActor(user, req)`** — JWT 인증 모듈용 (`/auth`, `/desk`, `/editor`, `/ad-editor`, `/planner`, `/print-control`, `/admin`):

```typescript
const user = requireUser(req);
const actor = extractActor(user, req);
actor.requestId = req.requestId; // 미들웨어에서 자동 부여
```

**`extractSystemActor(companyUid, req)`** — `/system` 모듈용 (IP 기반, `userUid = null`):

```typescript
const { uid: companyUid } = requireScopeCompany(req);
const actor = extractSystemActor(companyUid, req);
actor.requestId = req.requestId;
```

### LogEntryInput

```typescript
interface LogEntryInput {
  action: LogAction;      // 필수
  module: LogModule;      // 필수
  entityType: string;     // 필수 (예: "PageLayout", "Article")
  entityUid?: string;     // 선택 (login 등은 userUid와 동일, batch 작업은 생략)
  before?: unknown;       // 선택 (변경 전 상태 JSON)
  after?: unknown;        // 선택 (변경 후 상태 JSON)
  metadata?: unknown;     // 선택 (버전 번호, 파일 정보 등)
}
```

`ActorContext`의 필드들(companyUid, userUid, IP 등)은 `extractActor` / `extractSystemActor`가 자동 채운다. 컨트롤러는 `LogEntryInput`의 필드만 직접 전달하면 된다.

### requestId 미들웨어

```typescript
// app.ts
import { requestIdMiddleware } from "@/modules/log/request-id.middleware";
app.use(requestIdMiddleware);
```

모든 요청에 `req.requestId` (UUID)를 부여한다. 클라이언트가 `X-Request-Id` 헤더를 보내면 그 값을 사용하고, 없으면 새 UUID를 생성한다. 응답 헤더 `X-Request-Id`로 반환한다.

**용도**: 하나의 요청에서 발생한 연관 이벤트를 그룹핑. 예: 로그아웃 1건 + `releaseAllLocks`로 해제된 락 N건이 모두 동일한 `requestId`를 가진다.

---

## 컨트롤러에서 로깅 추가하기

### 인증 모듈 (JWT 기반)

`/auth`, `/desk`, `/editor`, `/ad-editor`, `/planner`, `/print-control`, `/admin` 모듈에서 사용하는 패턴:

```typescript
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

// 1. requireUser로 user 추출
const user = requireUser(req);

// 2. 서비스 호출
const article = await this._service.create(user.companyUid, dto, user.uid);

// 3. actor 추출 + requestId 설정
const actor = extractActor(user, req);
actor.requestId = req.requestId;

// 4. 로깅
await logService.log(actor, {
  action: LogAction.CREATE,
  module: LogModule.DESK,
  entityType: "Article",
  entityUid: article.uid,
  after: { title: dto.title, mediaUid: dto.mediaUid, pubDate: dto.pubDate },
});

// 5. 응답
res.status(201).json({ ok: true, data: article });
```

**주의**: 기존 코드에서 `const { companyUid, uid: userUid } = requireUser(req)` 형태로 destructuring 했다면, 로깅 추가 후 `const user = requireUser(req)`로 변경하고 `user.companyUid`, `user.uid`를 사용한다.

### 시스템 모듈 (IP 기반)

`/system` 모듈은 JWT가 없고 IP allowlist로만 보호된다. `extractSystemActor`를 사용:

```typescript
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

const { uid: companyUid } = requireScopeCompany(req);
const dept = await this._service.create(companyUid, dto);

const actor = extractSystemActor(companyUid, req);
actor.requestId = req.requestId;
await logService.log(actor, {
  action: LogAction.CREATE,
  module: LogModule.SYSTEM,
  entityType: "DeptInfo",
  entityUid: dept.uid,
  after: { name: dto.name, deptId: dto.deptId },
});
```

`extractSystemActor`는 `userUid`, `userLoginId`, `userName`, `mediaUid`, `userRoles`를 채우지 않는다 (모두 null/undefined). 행위자는 IP 주소로만 식별된다.

### 벌크 로깅

`releaseAllLocks` 등 하나의 요청에서 여러 엔티티에 대한 로그를 남겼을 때 `logMany()`를 사용:

```typescript
import { logService } from "@/modules/log/log.service";
import { extractActor, type LogEntryInput } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

const releasedLocks = await this._service.logout(refreshToken, userUid);
// releasedLocks: [{ entityType: "PageLayout", entityUid: "xxx" }, ...]

if (releasedLocks.length > 0) {
  const entries: LogEntryInput[] = releasedLocks.map((lock) => ({
    action: LogAction.LOCK_RELEASE_ALL,
    module: LogModule.AUTH,
    entityType: lock.entityType,
    entityUid: lock.entityUid,
    before: { isLock: true, lockUserUid: userUid },
    after: { isLock: false, lockUserUid: null },
  }));
  await logService.logMany(actor, entries);
}
```

`logMany()`는 Prisma `createMany`를 사용해 한 번에 INSERT한다.

---

## 엔티티 타입 매핑표

`entityType` 필드는 Prisma 모델명을 문자열로 사용한다. 전체 목록:

| entityType          | Prisma 모델       | 사용 모듈                                          |
| ------------------- | ----------------- | -------------------------------------------------- |
| `UserInfo`          | UserInfo          | AUTH, ADMIN, SYSTEM                                |
| `Article`           | Article           | DESK                                               |
| `Image`             | Image             | DESK                                               |
| `Ad`                | Ad                | DESK                                               |
| `PageLayout`        | PageLayout        | EDITOR, PRINT_CONTROL, AUTH (LOCK_RELEASE_ALL)     |
| `PageLayoutAd`      | PageLayoutAd      | AD_EDITOR, PRINT_CONTROL, AUTH (LOCK_RELEASE_ALL)  |
| `PagePlan`          | PagePlan          | EDITOR (createNewPage), PLANNER (daily-plan)       |
| `PagePattern`       | PagePattern       | EDITOR                                             |
| `AIRequest`         | (가상 엔티티)     | EDITOR (AI_FIT_TEXT — entityUid 없음)              |
| `ProofPrintControl` | ProofPrintControl | EDITOR, AD_EDITOR (PROOF_PRINT), PRINT_CONTROL (재시도 UPDATE) |
| `WeekPlan`          | WeekPlan          | PLANNER                                            |
| `PageHeader`        | PageHeader        | PLANNER                                            |
| `PageTemplate`      | PageTemplate      | PLANNER                                            |
| `PrintControl`      | PrintControl      | PRINT_CONTROL                                      |
| `DeptInfo`          | DeptInfo          | ADMIN, SYSTEM                                      |
| `MediaInfo`         | MediaInfo         | ADMIN, SYSTEM                                      |
| `MediaAIInfo`       | MediaAIInfo       | ADMIN, SYSTEM (UPSERT)                             |
| `AdInfo`            | AdInfo            | ADMIN                                              |
| `AdRegionInfo`      | AdRegionInfo      | ADMIN                                              |
| `RegionInfo`        | RegionInfo        | ADMIN                                              |
| `PageInfo`          | PageInfo          | ADMIN                                              |
| `EditionInfo`       | EditionInfo       | ADMIN                                              |
| `SectionInfo`       | SectionInfo       | ADMIN                                              |
| `PageStructInfo`    | PageStructInfo    | ADMIN                                              |
| `Holiday`           | Holiday           | ADMIN                                              |
| `FontInfo`          | FontInfo          | ADMIN                                              |
| `ColorInfo`         | ColorInfo         | ADMIN                                              |
| `OutputInfo`        | OutputInfo        | ADMIN                                              |
| `PrinterInfo`       | PrinterInfo       | ADMIN (교정프린터)                                 |
| `CompanyInfo`       | CompanyInfo       | SYSTEM                                             |

---

## 모듈별 로깅 액션 전체 목록

### AUTH (`/auth`)

| 액션               | entityType   | entityUid     | before                           | after                                              | 비고                              |
| ------------------ | ------------ | ------------- | -------------------------------- | -------------------------------------------------- | --------------------------------- |
| `LOGIN`            | `UserInfo`   | 사용자 uid    | (없음)                           | `{ loginId, loginAt }`                             |                                   |
| `LOGOUT`           | `UserInfo`   | 사용자 uid    | `{ sessionEnd: true }`           | (없음)                                             |                                   |
| `PASSWORD_CHANGE`  | `UserInfo`   | 사용자 uid    | (없음)                           | (없음)                                             |                                   |
| `LOCK_RELEASE_ALL` | (각 엔티티)  | 각 엔티티 uid | `{ isLock: true, lockUserUid }`  | `{ isLock: false, lockUserUid: null }`             | 로그아웃 시 `releaseAllLocks` 결과, `logMany()`로 벌크 기록 |

### DESK (`/desk`)

| 액션    | entityType   | entityUid     | before                                     | after                                      |
| ------- | ------------ | ------------- | ------------------------------------------ | ------------------------------------------ |
| `CREATE`| `Article`/`Image`/`Ad` | 생성 uid | (없음)                                     | `{ title, mediaUid, pubDate }`             |
| `UPDATE`| `Article`/`Image`/`Ad` | uid      | (없음)                                     | `{ title }` + `metadata: { version }`      |
| `DELETE`| `Article`/`Image`/`Ad` | uid      | (없음)                                     | (없음)                                     |
| `LOCK`  | `Article`/`Image`/`Ad` | uid      | `{ isLock: false, lockUserUid: null }`     | `{ isLock: true, lockUserUid: userUid }`   |
| `UNLOCK`| `Article`/`Image`/`Ad` | uid      | `{ isLock: true, lockUserUid: userUid }`   | `{ isLock: false, lockUserUid: null }`     |

### EDITOR (`/editor`)

#### PageLayout

| 액션              | entityType    | entityUid | before                                           | after                                            | metadata                              |
| ----------------- | ------------- | --------- | ------------------------------------------------ | ------------------------------------------------ | ------------------------------------- |
| `CREATE`          | `PageLayout`  | 생성 uid  | (없음)                                           | `{ planUid, editionUid, status }`                |                                       |
| `CREATE`          | `PagePlan`    | 생성 uid  | (없음)                                           | `{ pageName, page, mediaUid }`                   | (createNewPage — 새 페이지 생성)      |
| `CONTENT_OPEN`    | `PageLayout`  | uid       | `{ status, version, isLock }`                    | `{ status, version, isLock, lockUserUid }`       |                                       |
| `CONTENT_CLOSE`   | `PageLayout`  | uid       | `{ isLock: true }`                               | `{ isLock: false, lockUserUid: null }`           |                                       |
| `CONTENT_SAVE`    | `PageLayout`  | uid       | `{ version: N-1 }`                               | `{ version: N, status }`                         | `{ version: N }`                      |
| `CONTENT_PRESS`   | `PageLayout`  | uid       | `{ status: "EDIT", version: N-1 }`               | `{ status, version, pressedCount }`              | `{ version, pressedCount }`           |
| `CONTENT_UNPRESS` | `PageLayout`  | uid       | `{ status: "PRESS" }`                            | `{ status, version }`                            | `{ version }`                         |
| `UNLOCK`          | `PageLayout`  | uid       | `{ isLock: true, lockUserUid: userUid }`         | `{ isLock: false, lockUserUid: null }`         |                                       |
| `CONTENT_COPY`    | `PageLayout`  | 생성 uid  | (없음)                                           | `{ sourceUid, targetEditionUid, version }`      |                                       |
| `PROOF_PRINT`     | `ProofPrintControl` | 생성 controlUid | (없음)                              | `{ printerUid, targetUid, snapshotPath }`      |                                       |

#### PagePattern

| 액션    | entityType     | entityUid | after                       |
| ------- | -------------- | --------- | --------------------------- |
| `CREATE`| `PagePattern`  | 생성 uid  | `{ title, type }`           |
| `UPDATE`| `PagePattern`  | uid       | `{ title }`                 |
| `DELETE`| `PagePattern`  | uid       | (없음)                      |

#### AI

| 액션          | entityType  | entityUid | after                          | metadata                |
| ------------- | ----------- | --------- | ------------------------------- | ----------------------- |
| `AI_FIT_TEXT` | `AIRequest` | (없음)    | `{ model, usage }`             | `{ mediaUid }`          |

#### ProofPrintControl

| 액션           | entityType           | entityUid     | before   | after                                            |
| -------------- | -------------------- | ------------- | -------- | ------------------------------------------------ |
| `PROOF_PRINT`  | `ProofPrintControl`  | 생성 controlUid | (없음)  | `{ printerUid, targetUid, snapshotPath }`        |

### AD_EDITOR (`/ad-editor`)

| 액션              | entityType      | entityUid | before                        | after                                          | metadata                              |
| ----------------- | --------------- | --------- | ----------------------------- | ---------------------------------------------- | ------------------------------------- |
| `CREATE`          | `PageLayoutAd`  | 생성 uid  | (없음)                        | `{ planUid, editionUid, adRegionUid }`         |                                       |
| `BATCH_CREATE`    | `PageLayoutAd`  | (없음)    | (없음)                        | `{ count }`                                    | `{ items: [uid, ...] }`               |
| `BATCH_SYNC`      | `PageLayoutAd`  | (없음)    | (없음)                        | `{ count }`                                    | `{ items: [uid, ...] }`               |
| `CONTENT_OPEN`    | `PageLayoutAd`  | uid       | `{ status }`                  | `{ status, isLock: true, lockUserUid }`        |                                       |
| `CONTENT_CLOSE`   | `PageLayoutAd`  | uid       | `{ isLock: true }`            | `{ isLock: false, lockUserUid: null }`         |                                       |
| `CONTENT_SAVE`    | `PageLayoutAd`  | uid       | (없음)                        | `{ status }`                                   | `{ adUid }`                           |
| `CONTENT_PRESS`   | `PageLayoutAd`  | uid       | `{ status: "EDIT" }`          | `{ status, pressedCount }`                     | `{ pressedCount, adUid }`             |
| `CONTENT_UNPRESS` | `PageLayoutAd`  | uid       | `{ status: "PRESS" }`         | `{ status }`                                   |                                       |
| `UNLOCK`          | `PageLayoutAd`  | uid       | `{ isLock: true, lockUserUid }` | `{ isLock: false, lockUserUid: null }`       |                                       |
| `CONTENT_COPY`    | `PageLayoutAd`  | 생성 uid  | (없음)                        | `{ sourceUid, targetEditionUid }`              |                                       |
| `PROOF_PRINT`     | `ProofPrintControl` | 생성 controlUid | (없음)              | `{ printerUid, targetUid, snapshotPath }`      |                                       |

### PLANNER (`/planner`)

| 액션             | entityType       | entityUid | after                                    | metadata                              |
| ---------------- | ---------------- | --------- | ---------------------------------------- | ------------------------------------- |
| `CREATE`         | `PageHeader`     | 생성 uid  | `{ name, mediaUid }`                     |                                       |
| `UPDATE`         | `PageHeader`     | uid       | `{ name }`                               |                                       |
| `DELETE`         | `PageHeader`     | uid       | (없음)                                   |                                       |
| `CONTENT_COPY`   | `PageHeader`     | 생성 uid  | `{ sourceUid }`                          |                                       |
| `CREATE`         | `PageTemplate`   | 생성 uid  | `{ title, mediaUid }`                    |                                       |
| `UPDATE`         | `PageTemplate`   | uid       | `{ title }`                              |                                       |
| `DELETE`         | `PageTemplate`   | uid       | (없음)                                   |                                       |
| `CONTENT_COPY`   | `PageTemplate`   | 생성 uid  | `{ sourceUid }`                          |                                       |
| `CREATE`         | `WeekPlan`       | 생성 uid  | `{ day, sectionUid, mediaUid }`          |                                       |
| `UPDATE`         | `WeekPlan`       | uid       | (없음)                                   |                                       |
| `DELETE`         | `WeekPlan`       | uid       | (없음)                                   |                                       |
| `COPY_TO_DAY`    | `WeekPlan`       | (없음)    | `{ deleted, created }`                   |                                       |
| `CREATE`         | `PagePlan`       | 생성 uid  | `{ page, pageName }`                     |                                       |
| `UPDATE`         | `PagePlan`       | uid       | (없음)                                   |                                       |
| `DELETE`         | `PagePlan`       | uid       | (없음)                                   |                                       |
| `GENERATE_DAILY` | `PagePlan`       | (없음)    | `{ publishUid, copiedCount }`            | `{ mediaUid, pubDate }`               |

### PRINT_CONTROL (`/print-control`)

| 액션              | entityType      | entityUid        | before              | after                              | metadata                              |
| ----------------- | --------------- | ---------------- | ------------------- | ---------------------------------- | ------------------------------------- |
| `ASSIGN_OUTPUT`   | `PrintControl`  | (없음)           | (없음)              | `{ outputInfoUid, publishUid, planUid, editionUid }` | |
| `CONTENT_UNPRESS` | `PageLayout`    | `pageLayoutUid`  | `{ status: "PRESS" }` | `{ status: "EDIT" }`             |                                       |
| `CONTENT_UNPRESS` | `PageLayoutAd`  | `pageLayoutAdUid`| `{ status: "PRESS" }` | `{ status: "EDIT" }`             |                                       |
| `UPDATE` (교정출력 재시도) | `ProofPrintControl` | `proofPrintControlUid` | (없음) | `{ status: "INIT" }` | |

> 교정출력 재시도(`POST /print-control/proof-print/:uid/retry`)는 모니터링 화면에서 실행되며,
> 상태를 `INIT`로 초기화한 뒤 `UPDATE` 액션으로 기록됩니다.

### ADMIN (`/admin`)

모든 15개 엔티티에 동일 패턴 적용:

| 액션             | entityType                                              | entityUid |
| ---------------- | ------------------------------------------------------- | --------- |
| `CREATE`         | `DeptInfo`/`UserInfo`/`MediaInfo`/`AdInfo`/`AdRegionInfo`/`RegionInfo`/`PageInfo`/`EditionInfo`/`SectionInfo`/`PageStructInfo`/`Holiday`/`FontInfo`/`ColorInfo`/`OutputInfo`/`PrinterInfo` | 생성 uid |
| `UPDATE`         | (동일)                                                  | uid       |
| `DELETE`         | (동일)                                                  | uid       |
| `UPSERT`         | `MediaAIInfo`                                           | uid       |
| `BATCH_CREATE`   | `Holiday`                                               | (없음)    |
| `BATCH_DELETE`   | `Holiday`                                               | (없음)    |

### SYSTEM (`/system`)

| 액션    | entityType                                              | entityUid | 비고                              |
| ------- | ------------------------------------------------------- | --------- | --------------------------------- |
| `CREATE`| `CompanyInfo`/`DeptInfo`/`UserInfo`/`MediaInfo`        | 생성 uid  | `extractSystemActor` 사용 (IP 기반) |
| `UPDATE`| (동일)                                                  | uid       |                                   |
| `DELETE`| (동일)                                                  | uid       |                                   |
| `UPSERT`| `MediaAIInfo`                                           | uid       |                                   |

### AGENT (`/mcp/layout`)

에이전트 도구 호출은 **쓰기·세션 수명 이벤트만** 기록한다(읽기 도구는 기존 규약대로 로깅하지 않는다). actor는 `userUid`=위임 사용자(`AgentGrant.userUid`), 에이전트 식별은 `metadata.agentKey` / `metadata.oauthClientId`로 남긴다.

| 액션                 | entityType    | entityUid | before | after                                              | metadata                                                                                     |
| -------------------- | ------------- | --------- | ------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `AI_SESSION_ATTACH`  | `PageLayout`  | layoutUid | (없음) | `{ scopeKind, scopeSize }`                          | `{ agentKey, oauthClientId }` — scope 상세                                                    |
| `AI_SESSION_DETACH`  | `PageLayout`  | layoutUid | (없음) | (없음)                                              | `{ agentKey, reason }`                                                                        |
| `AI_EDIT`            | `PageLayout`  | layoutUid | (없음) | `{ appliedOps, revision }`                          | `{ agentKey, oauthClientId, tool, intent, baseRevision, appliedRevision, historyId, targetIds, textPreview }` |
| `AI_UNDO`            | `PageLayout`  | layoutUid | (없음) | `{ revision }`                                      | `{ agentKey, oauthClientId, historyId }`                                                      |
| `AI_OAUTH_CONSENT`   | `AgentGrant`  | grantUid  | (없음) | `{ scopes, [userUid] }`                             | `{ agentGrantUid, oauthClientId, scopes, via: "consent" }`                                   |
| `AI_OAUTH_REVOKE`    | `AgentGrant`  | grantUid  | (없음) | (없음)                                              | `{ agentGrantUid, oauthClientId?, reason }`                                                  |

**DTP 북 도구 (`book.*` / `book.apply`)**: DTP MCP의 북 도구 7종이 성공하면 `AgentAuditEntry(kind: "book-edit")`를 발행한다. DTP API(`apps/dtp/api`)는 `LogModule.BOOK` + `LogAction.UPDATE`, `entityType: "Book"`, `entityUid: bookUid`, `after: { bookVersion, ops, changedDocumentIds }`, `metadata: { agentKey, oauthClientId, kind: "book-edit", tool, intent, baseRevision, layoutUid }`로 기록한다(CTS `buildAudit`도 변형 totality를 위해 동일 분기를 처리하나 CTS에는 북 도구가 없다). 실패한 호출은 기록하지 않는다(성공한 이벤트만 로깅).

**마스킹 (필수)**: access/refresh token, 세션 키는 **어떤 필드에도 기록하지 않는다**. 텍스트는 미리보기 80자 + 길이만 기록하고, `inverseOps` 내부 텍스트도 동일하게 축약한다.

---

## before/after 스냅샷 가이드

### 원칙

- `before`: 서비스 호출 전의 상태 (서비스가 `findUnique`로 조회한 값 활용)
- `after`: 서비스 호출 후의 상태 (서비스 반환값에서 추출)
- **대용량 데이터 제외**: `documentData` (전체 레이아웃 JSON, 수 MB 가능)는 저장하지 않음. `metadata.version`으로 버전 번호만 기록
- **파일 바이너리 제외**: 이미지/광고 파일 버퍼는 저장하지 않음
- **핵심 식별 필드만**: `title`, `name`, `status`, `isLock`, `lockUserUid`, `version`, `pressedCount` 등

### 액션별 before/after 패턴

| 액션               | before      | after       | 설명                              |
| ------------------ | ----------- | ----------- | --------------------------------- |
| `CREATE`           | `null`/생략 | 상태 JSON   | 신규 생성                         |
| `UPDATE`           | (생략*)     | 상태 JSON   | *필요시 before 추가, 현재는 after 중심 |
| `DELETE`           | (생략)      | `null`/생략 | 삭제                              |
| `LOCK`             | `{ isLock: false, lockUserUid: null }` | `{ isLock: true, lockUserUid }` | 락 획득 |
| `UNLOCK`           | `{ isLock: true, lockUserUid }` | `{ isLock: false, lockUserUid: null }` | 락 해제 |
| `CONTENT_OPEN`     | 이전 상태   | 새 상태     | 편집 열기 (락 획득)               |
| `CONTENT_CLOSE`    | `{ isLock: true }` | `{ isLock: false, lockUserUid: null }` | 편집 닫기 (락 해제) |
| `CONTENT_SAVE`     | `{ version: N-1 }` | `{ version: N, status }` | 저장 (버전 증가) |
| `CONTENT_PRESS`    | `{ status: "EDIT", version: N-1 }` | `{ status, version, pressedCount }` | 확정 |
| `CONTENT_UNPRESS`  | `{ status: "PRESS" }` | `{ status, version }` | 확정 해제 |
| `LOCK_RELEASE_ALL` | `{ isLock: true, lockUserUid }` | `{ isLock: false, lockUserUid: null }` | 벌크 락 해제 |

---

## 쿼리 예시

### Prisma 쿼리

```typescript
import { prisma } from "@publix/cts-db";

// 특정 PageLayout의 전체 히스토리 (시순)
const history = await prisma.log.findMany({
  where: { entityType: "PageLayout", entityUid: "layout-789" },
  orderBy: { createdAt: "asc" },
});

// 특정 PageLayoutAd의 전체 히스토리
const adHistory = await prisma.log.findMany({
  where: { entityType: "PageLayoutAd", entityUid: "adlayout-456" },
  orderBy: { createdAt: "asc" },
});

// 특정 사용자의 오늘 전체 활동
const userActivity = await prisma.log.findMany({
  where: {
    userUid: "user-001",
    createdAt: { gte: new Date("2026-08-13T00:00:00Z") },
  },
  orderBy: { createdAt: "desc" },
});

// 회사 내 최근 7일 락 관련 이벤트만
const lockEvents = await prisma.log.findMany({
  where: {
    companyUid: "comp-001",
    action: { in: ["LOCK", "UNLOCK", "LOCK_RELEASE_ALL", "CONTENT_OPEN", "CONTENT_CLOSE"] },
    createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
  },
  orderBy: { createdAt: "desc" },
});

// 특정 요청의 연관 이벤트 (로그아웃 → 전체 락 해제)
const requestEvents = await prisma.log.findMany({
  where: { companyUid: "comp-001", requestId: "req-abc-123" },
  orderBy: { createdAt: "asc" },
});

// 모듈별 액션 통계 (이번 달)
const stats = await prisma.log.groupBy({
  by: ["module", "action"],
  where: {
    companyUid: "comp-001",
    createdAt: { gte: new Date("2026-08-01T00:00:00Z") },
  },
  _count: true,
});

// 특정 사용자의 로그인/로그아웃 기록
const authHistory = await prisma.log.findMany({
  where: {
    companyUid: "comp-001",
    userUid: "user-001",
    action: { in: ["LOGIN", "LOGOUT"] },
  },
  orderBy: { createdAt: "desc" },
  take: 50,
});

// 어느 프로그램에서 어떤 작업을 했는지 (clientSource별)
const byClient = await prisma.log.findMany({
  where: {
    companyUid: "comp-001",
    createdAt: { gte: new Date("2026-08-13T00:00:00Z") },
  },
  select: {
    action: true,
    entityType: true,
    entityUid: true,
    clientSource: true,
    userName: true,
    userLoginId: true,
    createdAt: true,
    ipAddress: true,
  },
  orderBy: { createdAt: "desc" },
});
```

### Raw SQL (인덱스 활용)

```sql
-- log_entity_type_uid_created_idx 사용 (entityType + entityUid + createdAt)
SELECT * FROM log
WHERE entity_type = 'PageLayout' AND entity_uid = 'layout-789'
ORDER BY created_at DESC;

-- log_user_created_idx 사용
SELECT * FROM log
WHERE user_uid = 'user-001'
ORDER BY created_at DESC
LIMIT 100;

-- log_company_action_created_idx 사용
SELECT * FROM log
WHERE company_uid = 'comp-001' AND action = 'LOCK'
ORDER BY created_at DESC;

-- log_request_idx 사용
SELECT * FROM log
WHERE request_id = 'req-abc-123'
ORDER BY created_at ASC;
```

---

## clientSource 파생 규칙

`deriveClientSource(path)` 함수가 라우트 경로에서 클라이언트 소스를 자동 파생한다:

| 라우트 prefix | clientSource  | 의미                          |
| -------------- | ------------- | ----------------------------- |
| `/system/*`    | `"system"` | 시스템 관리 콘솔              |
| 그 외 전부     | `"layout"` | 레이아웃 UI (메인 편집 앱)    |

"어느 프로그램에서" 추적은 이 필드로 가능하다. 현재 코드베이스에 별도의 클라이언트 식별 헤더나 JWT claim은 없으므로 route prefix에서 파생한다.

---

## 설계 원칙 및 제약

| 원칙                                  | 설명                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| **성공한 이벤트만 로깅**              | 실패(검증 오류, 권한 거절, 서버 에러)는 로깅하지 않음. 컨트롤러에서 `try-catch`의 `catch` 블록 전에 로깅 |
| **Best-effort**                       | `logService.log()` 실패 시 예외를 삼킴. 비즈니스 로직에 영향 X                            |
| **컨트롤러 레이어 로깅**              | 서비스가 아닌 컨트롤러에서 로깅. HTTP 컨텍스트(req.user, req.ip, req.requestId) 접근 가능  |
| **Append-only**                       | `createdAt`만 있음. 수정/삭제 없는 감사 로그. API 코드베이스에서 Log 행을 수정/삭제하는 호출 없음 |
| **companyUid 테넌트 격리**            | 모든 로그 행에 `companyUid` 포함. 회사별 격리 보장                                        |
| **스냅샷 보존**                       | `userLoginId`, `userName`, `userRoles`는 사용자 삭제 후에도 보존 (FK가 아닌 값 필드)     |
| **FK는 SetNull**                      | `userUid`, `mediaUid`는 사용자/미디어 삭제 시 null로 설정 (로그 자체는 보존)             |
| **companyUid는 Restrict**             | 회사 삭제 시 로그가 있으면 삭제 차단 (회사 삭제 전 로그를 먼저 정리해야 함)               |
| **대용량 데이터 제외**                | `documentData` (레이아웃 JSON)는 before/after에 저장하지 않음. `metadata.version`만 기록  |
| **읽기 작업 로깅 안 함**              | `getAll`, `getByUid`, `getList`, `getPreview`, `getStatus`, `me` 등은 로깅하지 않음       |
| **requestId 그룹핑**                  | 하나의 요청에서 파생된 이벤트(예: logout + N개 unlock)는 동일한 requestId로 그룹핑       |