# ENDPOINT.md — publix API

Auto-generated reference of all HTTP endpoints, request/response shapes, and middleware chains.
**Source implementation takes priority.** If this doc conflicts with code, the code is correct.

---

## Overview

| Property   | Value              |
|------------|--------------------|
| Framework  | Express 5          |
| Base URL   | `http://localhost:3000` |
| Auth       | HttpOnly cookie-based JWT (`access_token` + `refresh_token`) |
| IP Filter  | `allowIP` middleware on `/system` route |

> **Auth model:** This API does NOT use the `Authorization: Bearer` header. All authentication is performed via HttpOnly cookies. See [`AUTH.md`](./AUTH.md) for details.
> **Every request requires `credentials: 'include'`** (to send browser cookies).

### Response Envelope

All endpoints return a consistent envelope:

```json
// Success
{ "ok": true, "data": { ... } }

// Error (generic)
{ "ok": false, "message": "Error description" }

// Error (with machine-readable code)
{ "ok": false, "message": "Error description", "code": "ERROR_CODE" }

// Validation error (422)
{ "ok": false, "message": "Validation error", "code": "VALIDATION_ERROR", "errors": { ... } }
```

- Unknown routes return `404` with `code: "ROUTE_NOT_FOUND"`.
- Delete endpoints return `204 No Content` with empty body on success.
- Prisma `Decimal` fields are serialized as JSON `number` by `decimalJsonMiddleware` (global).
- Every response carries an `X-Request-Id` header (audit log correlation; the same value may be supplied by the client via the `X-Request-Id` request header).

### Common Path Parameters

| Name         | Type   | Description                                     |
|--------------|--------|-------------------------------------------------|
| `uid`        | `uuid` | Entity UID (Zod `z.string().uuid()`)            |
| `companyUid` | `uuid` | Company UID — resolved to `req.scopeCompany` by `validateSystemCompanyScope` (system routes) |
| `mediaUid`   | `uuid` | Media UID — resolved to `req.scopeMedia` by `validateSystemMediaScope` (system routes) |
| `driver`     | `string` | Printer driver PK — OS driver name, VarChar(128), not a UUID (printer-driver routes) |

### Common Query Parameters (List Endpoints)

All `GET` list endpoints support pagination, sorting, and search via query parameters.

| Parameter   | Type      | Required | Default    | Description                                        |
|-------------|----------|----------|------------|----------------------------------------------------|
| `page`      | `int`    | no       | —          | Page number (1-based). Omit to return all rows.   |
| `limit`     | `int`    | no       | `20`†      | Items per page (1–100). Only used when `page` is present. |
| `sortBy`    | `string` | no       | *(varies)* | Sort field — see each endpoint for allowed values  |
| `sortOrder` | `string` | no       | *(varies)* | `asc` or `desc`                                    |
| `search`    | `string` | no       | —          | Case-insensitive partial match on searchable fields |
| `isUse`     | `boolean`| no       | —          | Filter by active/inactive status. Accepts `"true"`/`"1"` → `true`, `"false"`/`"0"` → `false`, empty → undefined |
| `mediaUid`  | `uuid`   | no       | —          | Filter by specific media (admin/planner sub-resources) |

† `limit` defaults to `20` when `page` is provided but `limit` is omitted. When `page` is omitted, `limit` is ignored and all matching rows are returned.

**Pagination behavior:**

| Query string                  | Behavior                                         |
|-------------------------------|--------------------------------------------------|
| *(no parameters)*             | Return all rows, sorted by default field          |
| `?page=1`                    | Return first 20 rows (default `limit`)           |
| `?page=2&limit=50`           | Return rows 51–100                               |
| `?search=abc`                | Return all matching rows, sorted by default field |
| `?search=abc&page=1`        | Return first 20 matching rows                     |

**List response envelope** — paginated:

```json
{
  "ok": true,
  "data": {
    "items": [ ... ],
    "total": 100,
    "page": 1,
    "limit": 20
  }
}
```

**List response envelope** — all rows (no pagination):

```json
{
  "ok": true,
  "data": {
    "items": [ ... ],
    "total": 100
  }
}
```

### Sort/Search Reference

| Endpoint           | `sortBy` values                    | Default `sortBy` / `sortOrder` | Searchable fields           | `isUse` filter |
|--------------------|------------------------------------|---------------------------------|------------------------------|----------------|
| Company            | `name`, `createdAt`               | `createdAt` desc               | `name`                      | via role       |
| Department         | `sort`, `name`, `deptId`, `createdAt` | `sort` asc                 | `name`                      | yes            |
| User               | `name`, `loginId`, `createdAt`    | `createdAt` desc               | `name`, `loginId`, `email`  | yes            |
| Media              | `mediaId`, `name`, `createdAt`    | `mediaId` asc                  | `name`                       | yes            |
| Ad                 | `sort`, `name`, `createdAt`        | `sort` asc                     | `name`                       | no             |
| Ad Region          | `sort`, `name`, `code`             | `sort` asc                     | `name`, `code`              | no             |
| Region             | `sort`, `name`, `code`             | `sort` asc                     | `name`, `code`              | no             |
| Page               | `sort`, `name`                     | `sort` asc                     | `name`                       | yes            |
| Edition            | `sort`, `name`, `id`               | `sort` asc                     | `name`                       | yes            |
| Section            | `sort`, `name`, `code`             | `sort` asc                     | `name`, `code`              | yes            |
| Page Struct        | `sort`, `name`                     | `sort` asc                     | `name`                       | yes            |
| Holiday            | `year`, `month`, `day`, `name`    | `year` asc                     | `name`                       | no             |
| Font Info          | `sort`, `name`, `createdAt`        | `sort` asc                     | `name`                       | yes            |
| Color Info         | `sort`, `name`, `createdAt`        | `sort` asc                     | `name`                       | yes            |
| Printer Info       | `sort`, `name`, `port`, `createdAt`, `updatedAt` | `sort` asc      | `name`                       | yes            |
| Printer Driver     | `driver`, `manufacturer`, `name`, `createdAt`, `updatedAt` | `createdAt` desc | `name`         | yes            |
| Page Pattern       | `title`, `createdAt`, `updatedAt`  | `createdAt` desc               | `title`                      | no             |

> **Note:** Ad, Ad Region, Region, Page, Edition, Section, Page Struct, and Holiday list endpoints also accept an optional `mediaUid` query parameter to filter by a specific media. When omitted, all items belonging to the company are returned.
> **`/code` lookups:** all `/code` list endpoints exclude `isUse=false` rows server-side (fixed `isUse: true` filter) — the `isUse` query parameter is not honored there.

### Middleware Quick Reference

| Middleware                      | Scope  | Purpose                                                |
|---------------------------------|--------|--------------------------------------------------------|
| `decimalJsonMiddleware`         | Global | Converts Prisma `Decimal` to `number` in JSON responses |
| `requestIdMiddleware`           | Global | Sets `req.requestId` (UUID) and `X-Request-Id` response header for audit log correlation |
| `authenticate`                  | Most routes (incl. `/storage`) | Validates `access_token` cookie, auto-rotates via `refresh_token` cookie (in-flight dedup + grace cache), sets `req.user`. Enforces single active session via `sid` claim. |
| `requireAdmin`                  | `/admin` | `req.user.isAdmin === true` (403 otherwise)            |
| `requirePlanner`                | `/planner` | `req.user.isPlanner \|\| req.user.isAdmin` (403 otherwise) |
| `requireEditor`                 | `/editor` | `req.user.isEditor \|\| req.user.isPlanner \|\| req.user.isAdmin` (403 otherwise) |
| `requireAdEditor`               | `/ad-editor` | `req.user.isAd \|\| req.user.isAdmin` (403 otherwise)   |
| `requirePrintControl`           | `/print-control/sender` | `req.user.isPrintControl \|\| req.user.isAdmin` (403 otherwise) |
| `requireCompanyScope`           | Admin, Code, Desk, Editor, etc. | `req.user.companyUid` exists (403 if missing)  |
| `allowIP(ADMIN_ALLOWED_IPS)`   | `/system` | IP whitelist from `ADMIN_ALLOWED_IPS` env var          |
| `validateSystemCompanyScope`    | `/system` | Validates `:companyUid` param, sets `req.scopeCompany` |
| `validateSystemMediaScope`      | `/system` | Validates `:mediaUid` belongs to scoped company, sets `req.scopeMedia` |

### Audit Logging

All mutating endpoints (and login/logout) write an entry to the `log` table via `LogService` (best-effort — never blocks or fails the request). Entries capture: actor (companyUid, userUid, loginId, name, roles), action (`LogAction`), module (`LogModule`), entity type/uid, before/after snapshots, route, method, IP, `clientSource` (`layout-ui` / `system-ui`), and `requestId`. Read-only endpoints are not logged.

---

## Health

### `GET /ping`

Health check endpoint. No auth required.

**Response** `200`

```
pong
```

---

## Auth

Base path: `/auth`

No IP filter. `authenticate` middleware on `/me` and `/change-password`.

> **See [`AUTH.md`](./AUTH.md) for the complete authentication guide** — cookie mechanism, auto-refresh rotation, session revocation, activation checks, sequence diagrams, and integration examples.

### Token Strategy

| Token         | Storage                            | Cookie name       | Path  | Purpose                                      |
|---------------|------------------------------------|------------------|-------|----------------------------------------------|
| accessToken   | HttpOnly cookie (session-only)     | `access_token`   | `/`   | API authorization (auto-rotated by middleware) |
| refreshToken  | HttpOnly cookie (persistent, 14d)  | `refresh_token`  | `/`   | Silent session restore via auto-rotation    |

> **All auth endpoints require `credentials: 'include'`.** The Bearer header is not used.
> The `/auth/refresh` endpoint **does not exist** — refresh happens automatically in the `authenticate` middleware.

### Activation & Session Checks

All token issuance and verification enforce these checks:

| Check                          | Condition                                       | Error Message                | HTTP Status | Code              |
|--------------------------------|-------------------------------------------------|------------------------------|-------------|-------------------|
| User disabled                  | `UserRole.isUse === false`                      | `"User account is disabled"` | `401`       | `USER_DISABLED`   |
| Company disabled               | `UserRole.mediaUid !== null` AND `CompanyRole.isUse === false` | `"Company account is disabled"` | `401` | `COMPANY_DISABLED` |
| Session superseded             | token `sid` ≠ active `UserToken.sessionId`      | `"Session revoked by a newer login"` | `401` | `SESSION_REVOKED` |

These checks run in `login`, `refresh` (auto-rotation), and `verifyAccessToken` (every API request). A user or company deactivated mid-session — or a second login on the same account — will be blocked immediately.

### `POST /auth/login`

Authenticate a user. Sets `access_token` and `refresh_token` as HttpOnly cookies.

Activation checks are applied **before** tokens are issued. A new `sessionId` is issued, revoking all access tokens from previous logins (single active session).

**Request Body**

| Field      | Type     | Required | Validation          |
|------------|----------|----------|---------------------|
| `loginId`  | `string` | yes      | `min(1)`            |
| `password` | `string` | yes      | `min(1)`            |

**Response** `200`

```json
{
  "ok": true,
  "data": null
}
```

> Tokens are never included in the response body. They are delivered only via the `Set-Cookie` header.

**Set-Cookie:**
- `access_token` — HttpOnly, Secure (production), SameSite=Lax, Path=`/` (session cookie, no Max-Age)
- `refresh_token` — HttpOnly, Secure (production), SameSite=Lax, Path=`/`, Max-Age=14 days

**Error** `401` — Invalid credentials (`INVALID_CREDENTIALS`), user account disabled (`USER_DISABLED`), company account disabled (`COMPANY_DISABLED`), no role (`NO_ROLE`).

### `POST /auth/logout`

Revoke refresh token, release all content locks, and clear both cookies.

**Request Body** (optional — only needed if `refresh_token` cookie is absent)

| Field           | Type     | Required | Validation          |
|-----------------|----------|----------|---------------------|
| `refreshToken` | `string` | no       | `min(1)`            |

**Response** `204 No Content` (empty body)

**Set-Cookie:** Both cookies cleared with `path=/`:
- `clearCookie: access_token`
- `clearCookie: refresh_token`

> Logout also calls `releaseAllLocks(userUid)` which clears locks on 5 tables: `pageLayout`, `pageLayoutAd`, `ad`, `article`, `image`. Released locks are recorded in the audit log (`LOCK_RELEASE_ALL` entries).

### `GET /auth/me`

Get the current authenticated user. Requires `authenticate` middleware.

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "uid": "uuid",
    "loginId": "user@example.com",
    "name": "Hong Gildong",
    "email": "user@example.com",
    "deptUid": "uuid",
    "createdAt": "...",
    "updatedAt": "...",
    "companyUid": "uuid",
    "companyName": "Company",
    "deptName": "Department",
    "mediaUid": "uuid | null",
    "mediaName": "Media name | null",
    "isAdmin": false,
    "isPlanner": true,
    "isEditor": false,
    "isAd": false,
    "isPrintControl": false,
    "isUse": true
  }
}
```

**Error** `401` — Not authenticated (`UNAUTHORIZED`).

### `POST /auth/change-password`

Change the authenticated user's own password. Requires `authenticate` middleware.

Verifies `currentPassword` against the stored bcrypt hash, updates to `newPassword`, then **revokes all refresh tokens for the user** — every other session (including this one's refresh cookie) is forced to re-authenticate. The current access token remains valid until it expires.

**Request Body**

| Field              | Type     | Required | Validation                           |
|--------------------|----------|----------|--------------------------------------|
| `currentPassword`  | `string` | yes      | `min(1)`                             |
| `newPassword`      | `string` | yes      | `min(8).max(128)`, must differ from `currentPassword` |

> `newPasswordConfirm` is a client-side concern only — the server trusts the single `newPassword` field.

**Response** `204 No Content` (empty body)

**Errors**

| Status | Code                  | Cause                                        |
|--------|-----------------------|----------------------------------------------|
| `401`  | `USER_NOT_FOUND`      | User no longer exists in DB                  |
| `401`  | `INVALID_CREDENTIALS` | `currentPassword` does not match             |
| `422`  | `VALIDATION_ERROR`    | Validation failed (length, same-password)    |

---

## Agent (MCP) — OAuth 2.1

MCP 표면은 **OAuth 2.1 Bearer 토큰**으로 인증한다. 사용자 쿠키 JWT는 동의 화면에서 세션을 **읽기 전용**으로 확인하는 데만 쓰인다(로그인·세션 변경 없음).

- AS(Authorization Server): `/authorize`, `/authorize/confirm`, `/token`, `/register`, `/revoke`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/mcp/page-layout`
- RS(Resource Server): `/mcp/page-layout` — `preAuthRateLimit` → `oauthBearerAuth`(SDK `requireBearerAuth`, audience 검증) → `agentRateLimit`
- 토큰은 opaque이며 DB에 SHA-256 해시로 저장된다. 매 요청 `oauth_token` → `agent_grant` → `oauth_client` → `user_info`를 재확인하므로 grant/토큰/클라이언트 회수는 다음 요청부터 즉시 적용된다
- 회사 격리는 `agent_grant.company_uid`로 강제한다

| Method | Path | Auth | 설명 |
|--------|------|------|------|
| GET | `/.well-known/oauth-protected-resource/mcp/page-layout` | none | Protected Resource Metadata (RFC 9728) |
| GET | `/.well-known/oauth-authorization-server` | none | AS 메타데이터 |
| POST | `/register` | none (IP 제한) | Dynamic Client Registration (RFC 7591) |
| GET | `/authorize` | `access_token`/`refresh_token` 쿠키 (읽기 전용) | 동의 화면 |
| POST | `/authorize/confirm` | 동의 폼 + CSRF | grant 생성 + authorization code 발급 |
| POST | `/token` | PKCE / `client_credentials` | 토큰 교환·회전 |
| POST | `/revoke` | client | 토큰 철회 (RFC 7009) |
| GET | `/admin/oauth/grants?userUid=` | cookie + admin | 회사 grant 목록 |
| PATCH | `/admin/oauth/grants/:uid` | cookie + admin | 스코프·활성·만료 변경 |
| DELETE | `/admin/oauth/grants/:uid` | cookie + admin | 연결 해제 (토큰 즉시 회수) |
| GET | `/admin/oauth/clients` | cookie + admin | 기계 클라이언트 목록 |
| POST | `/admin/oauth/clients` | cookie + admin | 기계 클라이언트 발급 (secret 1회 반환) |
| PATCH | `/admin/oauth/clients/:uid` | cookie + admin | 활성/비활성 |
| DELETE | `/admin/oauth/clients/:uid` | cookie + admin | 폐기 (grant·토큰 회수) |
| GET | `/agent/grants` | cookie | 내 연결 목록 |
| DELETE | `/agent/grants/:uid` | cookie | 내 연결 해제 |
| POST | `/mcp/page-layout` | Bearer | MCP Streamable HTTP (무상태) |
| WS | `/ws/page-layout` (upgrade) | `access_token` 쿠키 | 편집기 라이브 세션 게이트웨이 |

### `POST /mcp/page-layout`

```http
Authorization: Bearer <access_token>
```

토큰이 없거나 무효면 `401` + `WWW-Authenticate: Bearer error="invalid_token", resource_metadata="…"`를 반환한다. MCP 클라이언트는 이 헤더로 PRM을 발견한다. 오류 본문은 RFC 6750 형식(`{ error, error_description }`)이며 애플리케이션 봉투(`{ ok, code }`)를 쓰지 않는다.

**도구 44종** — 읽기: `layouts.list` `fonts.list` `colors.list` `styles.list` `units.get` `editions.list` `pages.list` `regions.list` `sections.list` `session.attach` `session.info` `sessions.list` `document.summary` `frame.get` `text.get` `text.charRects` `page.get` `image.get` `table.get` `thread.get` `space.scan` `content.articles` `content.images` · 쓰기: `frame.move` `frame.resize` `frame.setProps` `frame.reorder` `frame.crossPage` `frame.create` `frame.delete` `page.setProps` `text.replace` `text.style` `text.setProps` `image.setProps` `table.edit` `thread.link` `thread.unlink` `thread.split` `lockup.create` `lockup.disband` `batch.apply` `placeGun.place` `undo`. 리소스: `layout://session/{layoutUid}/{summary,page/{pageId},frame/{frameId}}` + 호환용 SKILL 미러 `layout://docs/{data-model,editing-guide,design-guide,field-reference}`(원천: `skills/publix-layout/references/`).

---

## System

Base path: `/system`

**IP filter applied at mount:** `allowIP(ADMIN_ALLOWED_IPS)` — blocks requests from IPs outside `ADMIN_ALLOWED_IPS` env var (default `127.0.0.1,::1`).

> The system module has **no `authenticate` middleware** at the router level — IP filter is the gate. Scope is resolved from URL params via `validateSystemCompanyScope` and `validateSystemMediaScope`. Mutating endpoints write audit logs using `extractSystemActor` (IP-based actor, no user identity).

### Company — `/system/company`

No scope middleware — system admin can access any company.

| Method | Path                  | Controller                 | Validation                          | Response                                              |
|--------|-----------------------|----------------------------|-------------------------------------|-------------------------------------------------------|
| GET    | `/system/company`       | `CompanyController.getAll`   | query: `companyListQuerySchema`       | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/system/company/:uid`  | `CompanyController.getByUid` | params: `companyUidParamSchema`       | `200 { ok, data: company }`                          |
| POST   | `/system/company`       | `CompanyController.create`   | body: `createCompanySchema`           | `201 { ok, data: company }`                           |
| PATCH  | `/system/company/:uid` | `CompanyController.update`   | body: `updateCompanySchema`           | `200 { ok, data: company }`                           |
| DELETE | `/system/company/:uid` | `CompanyController.delete`   | —                                    | `204`                                                 |

### Department — `/system/company/:companyUid/dept`

Middleware: `validateSystemCompanyScope` → sets `req.scopeCompany`

| Method | Path                                     | Controller                    | Validation                          | Response                                              |
|--------|------------------------------------------|------------------------------|-------------------------------------|-------------------------------------------------------|
| GET    | `/system/company/:companyUid/dept`          | `SystemDeptController.getAll`   | query: `deptListQuerySchema`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/system/company/:companyUid/dept/:uid`     | `SystemDeptController.getByUid` | params: `uidParamSchema`               | `200 { ok, data: dept }`                              |
| POST   | `/system/company/:companyUid/dept`          | `SystemDeptController.create`   | body: `createDeptSchema`               | `201 { ok, data: dept }`                              |
| PATCH  | `/system/company/:companyUid/dept/:uid`    | `SystemDeptController.update`   | body: `updateDeptSchema`              | `200 { ok, data: dept }`                              |
| DELETE | `/system/company/:companyUid/dept/:uid`    | `SystemDeptController.delete`   | —                                     | `204`                                                 |

### User — `/system/company/:companyUid/user`

Middleware: `validateSystemCompanyScope` → sets `req.scopeCompany`

| Method | Path                                            | Controller                        | Validation                          | Response                                              |
|--------|-------------------------------------------------|-----------------------------------|-------------------------------------|-------------------------------------------------------|
| GET    | `/system/company/:companyUid/user/check-loginId`  | `SystemUserController.checkLoginId` | query: `checkLoginIdSchema`           | `200 { ok, data: result }`                            |
| GET    | `/system/company/:companyUid/user`                 | `SystemUserController.getAll`       | query: `userListQuerySchema`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/system/company/:companyUid/user/:uid`           | `SystemUserController.getByUid`     | params: `uidParamSchema`              | `200 { ok, data: user }`                              |
| POST   | `/system/company/:companyUid/user`                 | `SystemUserController.create`       | body: `createUserSchema`              | `201 { ok, data: user }`                              |
| PATCH  | `/system/company/:companyUid/user/:uid`           | `SystemUserController.update`       | body: `updateUserSchema`              | `200 { ok, data: user }`                              |
| DELETE | `/system/company/:companyUid/user/:uid`           | `SystemUserController.delete`       | —                                     | `204`                                                 |

### Media — `/system/company/:companyUid/media`

Middleware: `validateSystemCompanyScope` → sets `req.scopeCompany`

| Method | Path                                           | Controller                   | Validation                  | Response                                              |
|--------|------------------------------------------------|------------------------------|-----------------------------|-------------------------------------------------------|
| GET    | `/system/company/:companyUid/media`                | `SystemMediaController.getAll`  | query: `mediaListQuerySchema` | `200 { ok, data: { items, total, page?, limit? } }`   |
| POST   | `/system/company/:companyUid/media`                | `SystemMediaController.create`  | body: `createMediaSchema`     | `201 { ok, data: media }`                             |

### Media Item — `/system/company/:companyUid/media/:mediaUid`

Middleware: `validateSystemCompanyScope` + `validateSystemMediaScope` → sets `req.scopeMedia`

| Method | Path                                                     | Controller                              | Validation                     | Response                          |
|--------|----------------------------------------------------------|-----------------------------------------|--------------------------------|-----------------------------------|
| GET    | `/system/company/:companyUid/media/:mediaUid`               | `SystemMediaController.getByUid`          | — (scopeMedia from middleware) | `200 { ok, data: media }`          |
| PATCH  | `/system/company/:companyUid/media/:mediaUid`               | `SystemMediaController.update`            | body: `updateMediaSchema`       | `200 { ok, data: media }`          |
| DELETE | `/system/company/:companyUid/media/:mediaUid`               | `SystemMediaController.delete`            | —                              | `204`                              |
| GET    | `/system/company/:companyUid/media/:mediaUid/ai`            | `SystemMediaAiController.getByUid`        | —                              | `200 { ok, data: mediaAi }`        |
| PUT    | `/system/company/:companyUid/media/:mediaUid/ai`            | `SystemMediaAiController.upsertByUid`     | body: `upsertMediaAiSchema`     | `200 { ok, data: mediaAi }`        |
| GET    | `/system/company/:companyUid/media/:mediaUid/ai/models`     | `SystemMediaAiModelsController.getModels` | query: `aiModelsQuerySchema`    | `200 { ok, data: models }`         |

### Printer Driver — `/system/printer-driver`

No company scope — printer drivers are a **system-wide** resource (no `companyUid`). Mounted directly on `/system` without scope middleware.

| Method | Path                                  | Controller                            | Validation                            | Response                              |
|--------|---------------------------------------|---------------------------------------|---------------------------------------|---------------------------------------|
| GET    | `/system/printer-driver`               | `PrinterDriverController.getAll`         | query: `printerDriverListQuerySchema`    | `200 { ok, data: { items, total, page?, limit? } }` |
| GET    | `/system/printer-driver/manufacturers` | `PrinterDriverController.getManufacturers` | —                                  | `200 { ok, data: { items: string[] } }` |
| POST   | `/system/printer-driver/sync`          | `PrinterDriverController.sync`          | —                                    | `200 { ok, data: { synced, disabled, blocked, total } }` |
| PATCH  | `/system/printer-driver/:driver`       | `PrinterDriverController.update`        | body: `updatePrinterDriverSchema`      | `200 { ok, data: printerDriver }`     |
| GET    | `/system/printer-driver/:driver`      | `PrinterDriverController.getByUid`      | params: `driver` (string, not UUID)     | `200 { ok, data: printerDriver }`     |

> Route order matters: `/manufacturers` and `/sync` are registered before `/:driver`.

**`GET /system/printer-driver` query:** `sortBy` (`driver` | `manufacturer` | `name` | `createdAt` | `updatedAt`, default `createdAt` desc), `sortOrder`, `search` (name contains), `manufacturer` (exact), `isUse`, pagination.

**`POST /system/printer-driver/sync`** — synchronizes the `PrinterDriver` table with CUPS via `lpinfo -m`:
- CUPS drivers are upserted (`isUse: true`)
- Drivers no longer in CUPS are deleted **only if not referenced** by `PrinterInfo`; referenced ones are reported in `blocked`
- The IPP Everywhere driver is always included even if absent from `lpinfo -m`
- Runs in a single transaction. Failure to run `lpinfo` returns `500` with `code: CUPS_SYNC_FAILED`.

**Response `SyncPrinterDriverResponse`:**

```typescript
{
  synced: number    // upserted driver count (incl. IPP Everywhere)
  disabled: number  // always 0 in current implementation
  blocked: string[] // drivers kept because PrinterInfo references them
  total: number     // total drivers after sync
}
```

**`PrinterDriverResponse` shape:**

```typescript
{
  driver: string        // PK — OS driver name (VarChar(128))
  manufacturer: string
  name: string
  isUse: boolean
  createdAt: string     // ISO 8601
  updatedAt: string     // ISO 8601
}
```

---

## Admin

Base path: `/admin`

Middleware (router level): `authenticate` → `requireAdmin`
Middleware (per sub-router): `requireCompanyScope` (companyUid from JWT `req.user.companyUid`)

### Department — `/admin/dept`

| Method | Path              | Controller             | Validation                          | Response                                              |
|--------|-------------------|------------------------|-------------------------------------|-------------------------------------------------------|
| GET    | `/admin/dept`       | `DeptController.getAll`  | query: `deptListQuerySchema`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/dept/:uid`  | `DeptController.getByUid` | params: `uidParamSchema`              | `200 { ok, data: dept }`                              |
| POST   | `/admin/dept`       | `DeptController.create`  | body: `createDeptSchema`              | `201 { ok, data: dept }`                              |
| PATCH  | `/admin/dept/:uid`  | `DeptController.update`  | body: `updateDeptSchema`             | `200 { ok, data: dept }`                              |
| DELETE | `/admin/dept/:uid`  | `DeptController.delete`  | —                                    | `204`                                                 |

### User — `/admin/user`

| Method | Path                       | Controller                 | Validation                          | Response                                              |
|--------|----------------------------|----------------------------|-------------------------------------|-------------------------------------------------------|
| GET    | `/admin/user/check-loginId`  | `UserController.checkLoginId` | query: `checkLoginIdSchema`           | `200 { ok, data: result }`                            |
| GET    | `/admin/user`                | `UserController.getAll`       | query: `userListQuerySchema`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/user/:uid`           | `UserController.getByUid`      | params: `uidParamSchema`              | `200 { ok, data: user }`                              |
| POST   | `/admin/user`                | `UserController.create`       | body: `createUserSchema`              | `201 { ok, data: user }`                              |
| PATCH  | `/admin/user/:uid`           | `UserController.update`       | body: `updateUserSchema`              | `200 { ok, data: user }`                              |
| DELETE | `/admin/user/:uid`           | `UserController.delete`       | —                                     | `204`                                                 |

### Media — `/admin/media`

| Method | Path                   | Controller                        | Validation                          | Response                                              |
|--------|------------------------|-----------------------------------|-------------------------------------|-------------------------------------------------------|
| GET    | `/admin/media`           | `MediaController.getAll`             | query: `mediaListQuerySchema`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| POST   | `/admin/media`           | `MediaController.create`             | body: `createMediaSchema`              | `201 { ok, data: media }`                             |
| GET    | `/admin/media/:uid`      | `MediaController.getByUid`           | params: `uidParamSchema`              | `200 { ok, data: media }`                             |
| PATCH  | `/admin/media/:uid`      | `MediaController.update`            | body: `updateMediaSchema`             | `200 { ok, data: media }`                             |
| DELETE | `/admin/media/:uid`      | `MediaController.delete`           | —                                    | `204`                                                 |
| GET    | `/admin/media/:uid/ai`   | `MediaAiController.getByUid`        | —                                   | `200 { ok, data: mediaAi }`                           |
| PUT    | `/admin/media/:uid/ai`   | `MediaAiController.upsertByUid`     | body: `upsertMediaAiSchema`           | `200 { ok, data: mediaAi }`                           |
| GET    | `/admin/media/:uid/ai/models` | `MediaAiModelsController.getModels` | query: `aiModelsQuerySchema`     | `200 { ok, data: models }`                           |

### AdInfo — `/admin/ad-info`

Standard CRUD: `adInfoListQuerySchema`, `createAdInfoSchema`, `updateAdInfoSchema`, `uidParamSchema`. List excludes nothing (no `isUse` filter here).

| Method | Path                   | Response                                              |
|--------|------------------------|-------------------------------------------------------|
| GET    | `/admin/ad-info`         | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/ad-info/:uid`   | `200 { ok, data: adInfo }`                            |
| POST   | `/admin/ad-info`        | `201 { ok, data: adInfo }`                            |
| PATCH  | `/admin/ad-info/:uid`   | `200 { ok, data: adInfo }`                            |
| DELETE | `/admin/ad-info/:uid`   | `204`                                                 |

### AdRegion — `/admin/ad-region`

Standard CRUD: `adRegionListQuerySchema`, `createAdRegionSchema`, `updateAdRegionSchema`.

| Method | Path                      | Response                                              |
|--------|---------------------------|-------------------------------------------------------|
| GET    | `/admin/ad-region`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/ad-region/:uid`    | `200 { ok, data: adRegion }`                          |
| POST   | `/admin/ad-region`         | `201 { ok, data: adRegion }`                          |
| PATCH  | `/admin/ad-region/:uid`    | `200 { ok, data: adRegion }`                          |
| DELETE | `/admin/ad-region/:uid`    | `204`                                                 |

### Region — `/admin/region`

Standard CRUD: `regionListQuerySchema`, `createRegionSchema`, `updateRegionSchema`.

| Method | Path              | Response                                              |
|--------|-------------------|-------------------------------------------------------|
| GET    | `/admin/region`     | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/region/:uid` | `200 { ok, data: region }`                           |
| POST   | `/admin/region`     | `201 { ok, data: region }`                            |
| PATCH  | `/admin/region/:uid` | `200 { ok, data: region }`                           |
| DELETE | `/admin/region/:uid` | `204`                                                |

### Page — `/admin/page`

Standard CRUD: `pageListQuerySchema`, `createPageSchema`, `updatePageSchema`.

| Method | Path             | Response                                              |
|--------|------------------|-------------------------------------------------------|
| GET    | `/admin/page`      | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/page/:uid` | `200 { ok, data: page }`                             |
| POST   | `/admin/page`      | `201 { ok, data: page }`                              |
| PATCH  | `/admin/page/:uid` | `200 { ok, data: page }`                             |
| DELETE | `/admin/page/:uid` | `204`                                                |

### Edition — `/admin/edition`

Standard CRUD: `editionListQuerySchema`, `createEditionSchema`, `updateEditionSchema`.

| Method | Path                | Response                                              |
|--------|---------------------|-------------------------------------------------------|
| GET    | `/admin/edition`      | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/edition/:uid` | `200 { ok, data: edition }`                          |
| POST   | `/admin/edition`      | `201 { ok, data: edition }`                           |
| PATCH  | `/admin/edition/:uid` | `200 { ok, data: edition }`                           |
| DELETE | `/admin/edition/:uid` | `204`                                                |

### Section — `/admin/section`

Standard CRUD: `sectionListQuerySchema`, `createSectionSchema`, `updateSectionSchema`.

| Method | Path               | Response                                              |
|--------|--------------------|-------------------------------------------------------|
| GET    | `/admin/section`     | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/section/:uid` | `200 { ok, data: section }`                         |
| POST   | `/admin/section`     | `201 { ok, data: section }`                           |
| PATCH  | `/admin/section/:uid` | `200 { ok, data: section }`                           |
| DELETE | `/admin/section/:uid` | `204`                                                |

### PageStruct — `/admin/page-struct`

Standard CRUD: `pageStructListQuerySchema`, `createPageStructSchema`, `updatePageStructSchema`.

| Method | Path                  | Response                                              |
|--------|-----------------------|-------------------------------------------------------|
| GET    | `/admin/page-struct`     | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/page-struct/:uid` | `200 { ok, data: pageStruct }`                      |
| POST   | `/admin/page-struct`     | `201 { ok, data: pageStruct }`                        |
| PATCH  | `/admin/page-struct/:uid` | `200 { ok, data: pageStruct }`                      |
| DELETE | `/admin/page-struct/:uid` | `204`                                              |

### TextStylePreset — `/admin/text-style-preset`

Standard CRUD: `textStylePresetListQuerySchema`, `createTextStylePresetSchema`, `updateTextStylePresetSchema`, `reorderTextStylePresetSchema`.

Unique keys: `(mediaUid, name)`, `(mediaUid, sort)`. `sort` is required on create (no default).

Because PostgreSQL does not support deferred unique constraints, single-row
PATCHes cannot swap `sort` between two presets (P2002 → 422). Use `POST
/reorder` for reordering: it shifts all rows into a negative temporary range
inside a transaction before writing the final values, so any permutation —
including direct swaps — succeeds atomically.

| Method | Path                            | Response                                              |
|--------|---------------------------------|-------------------------------------------------------|
| GET    | `/admin/text-style-preset`      | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/text-style-preset/:uid` | `200 { ok, data: textStylePreset }`                   |
| POST   | `/admin/text-style-preset`      | `201 { ok, data: textStylePreset }`                   |
| POST   | `/admin/text-style-preset/reorder` | `200 { ok, data: textStylePreset[] }` — body `{ mediaUid, uids: string[] }`; array index becomes the new `sort` |
| PATCH  | `/admin/text-style-preset/:uid` | `200 { ok, data: textStylePreset }`                   |
| DELETE | `/admin/text-style-preset/:uid` | `204`                                                 |

### Holiday — `/admin/holiday`

Includes batch operations and public holiday utilities.

| Method | Path                                | Controller                                   | Validation                              | Response                                  |
|--------|-------------------------------------|----------------------------------------------|-----------------------------------------|-------------------------------------------|
| GET    | `/admin/holiday`                      | `HolidayController.getAll`                     | query: `holidayListQuerySchema`           | `200 { ok, data: { items, total, page?, limit? } }` |
| GET    | `/admin/holiday/public-holiday-list`  | `HolidayController.getPublicHolidayList`       | query: `publicHolidayListQuerySchema`     | `200 { ok, data: items }`                   |
| POST   | `/admin/holiday/batch/public-holiday` | `HolidayController.batchCreateByPublicHoliday` | body: `batchCreateByPublicHolidaySchema`  | `201 { ok, data: result }`                 |
| DELETE | `/admin/holiday/all`                  | `HolidayController.deleteAll`                  | query: `deleteAllHolidayQuerySchema`      | `200 { ok, data: result }`                 |
| GET    | `/admin/holiday/:uid`                 | `HolidayController.getByUid`                   | params: `uidParamSchema`                 | `200 { ok, data: holiday }`                 |
| POST   | `/admin/holiday`                      | `HolidayController.create`                     | body: `createHolidaySchema`               | `201 { ok, data: holiday }`                 |
| PATCH  | `/admin/holiday/:uid`                | `HolidayController.update`                     | body: `updateHolidaySchema`               | `200 { ok, data: holiday }`                 |
| DELETE | `/admin/holiday/:uid`                | `HolidayController.delete`                    | —                                        | `204`                                       |

### FontInfo — `/admin/font-info`

Font file upload uses `multer` multipart middleware (max 50MB).

| Method | Path                   | Controller                  | Validation                                          | Response                                              |
|--------|------------------------|-----------------------------|-----------------------------------------------------|-------------------------------------------------------|
| GET    | `/admin/font-info`       | `FontInfoController.getAll`   | query: `fontInfoListQuerySchema`                      | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/font-info/:uid`  | `FontInfoController.getByUid` | params: `uidParamSchema`                              | `200 { ok, data: fontInfo }`                          |
| POST   | `/admin/font-info`       | `FontInfoController.create`   | **multipart**: `multer.single("file")` (max 50MB) + body: `createFontInfoSchema` | `201 { ok, data: fontInfo }`                          |
| PATCH  | `/admin/font-info/:uid`  | `FontInfoController.update`   | body: `updateFontInfoSchema`                          | `200 { ok, data: fontInfo }`                          |
| DELETE | `/admin/font-info/:uid`  | `FontInfoController.delete`  | —                                                    | `204`                                                 |

### ColorInfo — `/admin/color-info`

Standard CRUD: `colorInfoListQuerySchema`, `createColorInfoSchema`, `updateColorInfoSchema`.

| Method | Path                    | Response                                              |
|--------|-------------------------|-------------------------------------------------------|
| GET    | `/admin/color-info`       | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/color-info/:uid`  | `200 { ok, data: colorInfo }`                         |
| POST   | `/admin/color-info`       | `201 { ok, data: colorInfo }`                         |
| PATCH  | `/admin/color-info/:uid`  | `200 { ok, data: colorInfo }`                         |
| DELETE | `/admin/color-info/:uid`  | `204`                                                 |

### OutputInfo — `/admin/output`

Standard CRUD: `outputInfoListQuerySchema`, `createOutputInfoSchema`, `updateOutputInfoSchema`.

| Method | Path                  | Response                                              |
|--------|-----------------------|-------------------------------------------------------|
| GET    | `/admin/output`         | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/output/:uid`   | `200 { ok, data: outputInfo }`                        |
| POST   | `/admin/output`        | `201 { ok, data: outputInfo }`                        |
| PATCH  | `/admin/output/:uid`   | `200 { ok, data: outputInfo }`                        |
| DELETE | `/admin/output/:uid`   | `204`                                                 |

### PrinterInfo — `/admin/printer-info`

Company-scoped printer (device) management. Each printer belongs to a media and references a system-wide `PrinterDriver`.

| Method | Path                              | Controller                        | Validation                                          | Response                                              |
|--------|-----------------------------------|-----------------------------------|-----------------------------------------------------|-------------------------------------------------------|
| GET    | `/admin/printer-info`               | `PrinterInfoController.getAll`      | query: `printerInfoListQuerySchema`                    | `200 { ok, data: { items, total, page?, limit? } }`   |
| POST   | `/admin/printer-info/check-connection` | `PrinterInfoController.checkConnection` | body: `checkPrinterConnectionSchema`            | `200 { ok, data: { reachable, latencyMs?, message? } }` |
| GET    | `/admin/printer-info/:uid`          | `PrinterInfoController.getByUid`    | params: `uidParamSchema`                              | `200 { ok, data: printerInfo }`                      |
| POST   | `/admin/printer-info`               | `PrinterInfoController.create`      | body: `createPrinterInfoSchema`                       | `201 { ok, data: printerInfo }`                       |
| PATCH  | `/admin/printer-info/:uid`          | `PrinterInfoController.update`      | body: `updatePrinterInfoSchema`                       | `200 { ok, data: printerInfo }`                      |
| DELETE | `/admin/printer-info/:uid`          | `PrinterInfoController.delete`      | —                                                     | `204`                                                 |

> Route order matters: `check-connection` is registered before `/:uid`.

**`GET /admin/printer-info` query:** pagination + `sortBy` (`sort` | `name` | `port` | `createdAt` | `updatedAt`, default `sort` asc — secondary sort by media name), `search` (name contains), `mediaUid` (exact), `printerDriverUid` (exact), `isUse`.

**`POST /admin/printer-info` body (`createPrinterInfoSchema`):**

| Field              | Type      | Required | Validation                                             |
|--------------------|-----------|----------|----------------------------------------------------------|
| `mediaUid`         | `uuid`    | yes      | must belong to caller's company (403 scope mismatch)     |
| `printerDriverUid` | `string`  | yes      | `min(1).max(128)` — must exist in `PrinterDriver` (404)   |
| `name`             | `string`  | yes      | `min(1).max(128)` — unique within `(mediaUid, name)` (422) |
| `ip`               | `string`  | yes      | IPv4 only                                                 |
| `port`             | `int`     | yes      | 1–65535                                                   |
| `type`             | `enum`    | no       | `JET_DIRECT` (default) \| `IPP` \| `LPD`                  |
| `queueName`        | `string`  | cond.    | `min(1).max(128)` — **required when `type` = `LPD`**       |
| `sort`             | `int`     | no       | default `0`                                               |
| `isUse`            | `boolean` | no       | default `true`                                            |

**`POST /admin/printer-info/check-connection` body (`checkPrinterConnectionSchema`):** `{ type, ip, port }` — tests arbitrary (unsaved) values via TCP connect with a 5s timeout. **Connection failure is a normal 200 result** (`reachable: false` + Korean `message`), not an error. Not audit-logged (read-only test).

**`PrinterInfoResponse` shape:**

```typescript
{
  uid: string
  mediaUid: string
  printerDriverUid: string
  driverName?: string            // join: PrinterDriver.name
  driverManufacturer?: string    // join: PrinterDriver.manufacturer
  name: string
  ip: string                      // IPv4
  port: number
  type: "JET_DIRECT" | "IPP" | "LPD"
  queueName: string | null        // LPD remote queue
  sort: number
  isUse: boolean
  createdAt: string               // ISO 8601
  updatedAt: string               // ISO 8601
  companyUid: string              // flattened from media
  companyName: string             // flattened from media.company
  mediaName: string               // flattened from media
}
```

### UnitInfo — `/admin/unit-info`

Company-level typesetting unit setting — one row per company (1:1). No uid
routes: GET (read, 404 contract) + PUT (idempotent upsert by JWT `companyUid`).

| Method | Path                | Validation                       | Response                                    |
|--------|---------------------|----------------------------------|---------------------------------------------|
| GET    | `/admin/unit-info`  | —                                | `200 { ok, data: unitInfo }` / `404 { ok: false, message, code: NOT_FOUND }` when not configured |
| PUT    | `/admin/unit-info`  | body: `updateUnitInfoSchema`     | `200 { ok, data: unitInfo }` (create or update — always 200) |

`GET` 404 means "not configured yet" — the client falls back to the DB column
defaults (`fontSize: mm`, `lineGap: percent`, `letterSpacing: percent`). `PUT`
is upsert: missing fields fall back to the same defaults on create. A
before/after audit snapshot is written on every save (CREATE on first save,
UPDATE afterwards).

**`PUT /admin/unit-info` body (`updateUnitInfoSchema`):**

| Field          | Type                              | Required | Validation                          |
|----------------|-----------------------------------|----------|-------------------------------------|
| `fontSize`     | `"Q" \| "pt" \| "mm"`             | no       | omitted fields are left unchanged   |
| `lineGap`      | `"H" \| "pt" \| "mm" \| "percent"` | no       | —                                   |
| `letterSpacing`| `"U" \| "percent"`                | no       | —                                   |

**`unitInfo` response (`UnitInfoResponse`):**

```ts
{
  uid: string
  companyUid: string
  fontSize: "Q" | "pt" | "mm"
  lineGap: "H" | "pt" | "mm" | "percent"
  letterSpacing: "U" | "percent"
}
```

The same resource is exposed read-only at `GET /code/unit-info` (all users).

---

## Planner

Base path: `/planner`

Middleware (router level): `authenticate` → `requirePlanner`
Middleware (per sub-router): `requireCompanyScope`

### ColorInfo — `/planner/color-info`

Standard CRUD (shares `ColorInfoService` with admin).

| Method | Path                       | Response                                              |
|--------|----------------------------|-------------------------------------------------------|
| GET    | `/planner/color-info`        | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/color-info/:uid`   | `200 { ok, data: colorInfo }`                         |
| POST   | `/planner/color-info`        | `201 { ok, data: colorInfo }`                         |
| PATCH  | `/planner/color-info/:uid`   | `200 { ok, data: colorInfo }`                         |
| DELETE | `/planner/color-info/:uid`   | `204`                                                 |

### Holiday — `/planner/holiday`

Same routes as admin holiday (shares `HolidayService`).

| Method | Path                                    | Response                                  |
|--------|-----------------------------------------|-------------------------------------------|
| GET    | `/planner/holiday`                        | `200 { ok, data: { items, total, page?, limit? } }` |
| GET    | `/planner/holiday/public-holiday-list`    | `200 { ok, data: items }`                   |
| POST   | `/planner/holiday/batch/public-holiday`   | `201 { ok, data: result }`                 |
| DELETE | `/planner/holiday/all`                    | `200 { ok, data: result }`                 |
| GET    | `/planner/holiday/:uid`                   | `200 { ok, data: holiday }`                 |
| POST   | `/planner/holiday`                        | `201 { ok, data: holiday }`                 |
| PATCH  | `/planner/holiday/:uid`                   | `200 { ok, data: holiday }`                 |
| DELETE | `/planner/holiday/:uid`                   | `204`                                       |

### Page — `/planner/page`

Standard CRUD (shares `PageService` with admin).

| Method | Path                  | Response                                              |
|--------|-----------------------|-------------------------------------------------------|
| GET    | `/planner/page`         | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/page/:uid`   | `200 { ok, data: page }`                              |
| POST   | `/planner/page`        | `201 { ok, data: page }`                              |
| PATCH  | `/planner/page/:uid`   | `200 { ok, data: page }`                              |
| DELETE | `/planner/page/:uid`   | `204`                                                 |

### PageHeader — `/planner/page-header`

Standard CRUD + copy: `pageHeaderListQuerySchema`, `createPageHeaderSchema`, `updatePageHeaderSchema`, `copyPageHeaderSchema`.

| Method | Path                            | Controller                    | Validation                              | Response                                              |
|--------|---------------------------------|-------------------------------|-----------------------------------------|-------------------------------------------------------|
| GET    | `/planner/page-header`            | `PageHeaderController.getAll`    | query: `pageHeaderListQuerySchema`        | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/page-header/:uid`       | `PageHeaderController.getByUid` | params: `uidParamSchema`                 | `200 { ok, data: pageHeader }`                        |
| POST   | `/planner/page-header`            | `PageHeaderController.create`    | body: `createPageHeaderSchema`            | `201 { ok, data: pageHeader }`                        |
| POST   | `/planner/page-header/:uid/copy`  | `PageHeaderController.copy`     | body: `copyPageHeaderSchema`             | `201 { ok, data: pageHeader }`                        |
| PATCH  | `/planner/page-header/:uid`       | `PageHeaderController.update`    | body: `updatePageHeaderSchema`           | `200 { ok, data: pageHeader }`                        |
| DELETE | `/planner/page-header/:uid`       | `PageHeaderController.delete`    | —                                        | `204`                                                 |

**`POST /planner/page-header/:uid/copy` body (`copyPageHeaderSchema`):**

| Field          | Type     | Required | Description                                 |
|----------------|----------|----------|----------------------------------------------|
| `name`         | `string` | no       | New name (`min(1).max(128)`); defaults to source name |
| `description`  | `string` | no       | New description (nullable)                  |

Duplicates the header (including its storage JSON document) within the caller's company scope. Response `201` with the new entity. Audit-logged as `CONTENT_COPY`.

### PageTemplate — `/planner/page-template`

Standard CRUD + copy: `pageTemplateListQuerySchema`, `createPageTemplateSchema`, `updatePageTemplateSchema`, `copyPageTemplateSchema`.

| Method | Path                                | Controller                      | Validation                              | Response                                              |
|--------|---------------------------------|-------------------------------|-----------------------------------------|-------------------------------------------------------|
| GET    | `/planner/page-template`          | `PageTemplateController.getAll`   | query: `pageTemplateListQuerySchema`      | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/page-template/:uid`     | `PageTemplateController.getByUid` | params: `uidParamSchema`                 | `200 { ok, data: pageTemplate }`                     |
| POST   | `/planner/page-template`          | `PageTemplateController.create`   | body: `createPageTemplateSchema`          | `201 { ok, data: pageTemplate }`                     |
| POST   | `/planner/page-template/:uid/copy`| `PageTemplateController.copy`     | body: `copyPageTemplateSchema`           | `201 { ok, data: pageTemplate }`                     |
| PATCH  | `/planner/page-template/:uid`     | `PageTemplateController.update`   | body: `updatePageTemplateSchema`         | `200 { ok, data: pageTemplate }`                     |
| DELETE | `/planner/page-template/:uid`     | `PageTemplateController.delete`   | —                                        | `204`                                                 |

> Copy semantics match PageHeader (duplicate entity + storage document, `201`, audit-logged as `CONTENT_COPY`).

### WeekPlan — `/planner/week-plan`

Standard CRUD + day copy: `weekPlanListQuerySchema`, `createWeekPlanSchema`, `updateWeekPlanSchema`, `copyWeekPlanSchema`.

| Method | Path                        | Controller                     | Validation                              | Response                                              |
|--------|-----------------------------|---------------------------------|-----------------------------------------|-------------------------------------------------------|
| GET    | `/planner/week-plan`          | `WeekPlanController.getAll`       | query: `weekPlanListQuerySchema`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/week-plan/:uid`    | `WeekPlanController.getByUid`     | params: `uidParamSchema`                 | `200 { ok, data: weekPlan }`                          |
| POST   | `/planner/week-plan`          | `WeekPlanController.create`       | body: `createWeekPlanSchema`              | `201 { ok, data: weekPlan }`                          |
| POST   | `/planner/week-plan/copy`    | `WeekPlanController.copyToDay`   | body: `copyWeekPlanSchema`              | `200 { ok, data: { deleted, created } }`              |
| PATCH  | `/planner/week-plan/:uid`    | `WeekPlanController.update`     | body: `updateWeekPlanSchema`              | `200 { ok, data: weekPlan }`                          |
| DELETE | `/planner/week-plan/:uid`    | `WeekPlanController.delete`      | —                                        | `204`                                                 |

> Route order matters: `POST /copy` is registered before `PATCH /:uid` path collisions; `/copy` must not be treated as a uid.

**`POST /planner/week-plan/copy` body (`copyWeekPlanSchema`):**

| Field        | Type  | Required | Validation                        |
|--------------|-------|----------|-----------------------------------|
| `mediaUid`   | `uuid` | yes     | must belong to caller's company   |
| `sourceDay`  | `int`  | yes     | 0–6 (weekday index)               |
| `targetDay`  | `int`  | yes     | 0–6, must differ from `sourceDay` |

Replaces the target day's plans with copies of the source day's plans (delete + create in one operation). Response `200` with `{ deleted, created }` counts. Audit-logged as `COPY_TO_DAY`.

### DailyPlan — `/planner/daily-plan`

Page plan with special operations for publish lookup and daily generation.

| Method | Path                                | Controller                          | Validation                              | Response                                        |
|--------|-------------------------------------|-------------------------------------|-----------------------------------------|-------------------------------------------------|
| GET    | `/planner/daily-plan`                 | `PagePlanController.getAll`           | query: `pagePlanListQuerySchema`          | `200 { ok, data: { items, total } }`              |
| GET    | `/planner/daily-plan/publish-by-date` | `PagePlanController.getPublishByDate` | query: `pagePlanListQuerySchema`          | `200 { ok, data: publish }` or `404 PUBLISH_NOT_FOUND` |
| GET    | `/planner/daily-plan/next-pub-date`   | `PagePlanController.getNextPubDate`   | query: `nextPubDateQuerySchema`           | `200 { ok, data: pubDate }`                       |
| POST   | `/planner/daily-plan/generate-daily`  | `PagePlanController.generateDaily`    | body: `generateDailySchema`               | `201 { ok, data: result }`                        |
| GET    | `/planner/daily-plan/:uid`            | `PagePlanController.getByUid`         | params: `uidParamSchema`                 | `200 { ok, data: pagePlan }`                      |
| POST   | `/planner/daily-plan`                 | `PagePlanController.create`           | body: `createPagePlanSchema`              | `201 { ok, data: pagePlan }`                      |
| PATCH  | `/planner/daily-plan/:uid`            | `PagePlanController.update`           | body: `updatePagePlanSchema`              | `200 { ok, data: pagePlan }`                      |
| DELETE | `/planner/daily-plan/:uid`            | `PagePlanController.delete`           | —                                        | `204`                                            |

---

## Editor

Base path: `/editor`

Middleware (router level): `authenticate` → `requireEditor` → `requireCompanyScope`

### PageLayout — `/editor/page-layout`

| Method | Path                                | Controller                       | Validation                              | Response                              |
|--------|-------------------------------------|----------------------------------|-----------------------------------------|---------------------------------------|
| POST   | `/editor/page-layout`                 | `PageLayoutController.create`      | body: `createPageLayoutSchema`           | `201 { ok, data: pageLayout }`         |
| POST   | `/editor/page-layout/new`            | `PageLayoutController.createNewPage` | body: `createNewPageLayoutSchema`        | `201 { ok, data: pageLayout }`         |
| GET    | `/editor/page-layout`                 | `PageLayoutController.getAll`       | query: `pageLayoutListQuerySchema`       | `200 { ok, data: { items, total } }`   |
| GET    | `/editor/page-layout/:uid`           | `PageLayoutController.getByUid`     | params: `uidParamSchema`                 | `200 { ok, data: pageLayout }`         |
| POST   | `/editor/page-layout/:uid/open`      | `PageLayoutController.open`         | params: `uidParamSchema`                 | `200 { ok, data: pageLayout }`         |
| PUT    | `/editor/page-layout/:uid/save`      | `PageLayoutController.save`         | body: `savePageLayoutSchema`             | `200 { ok, data: pageLayout }`         |
| PUT    | `/editor/page-layout/:uid/press`     | `PageLayoutController.press`       | body: `savePageLayoutSchema`             | `200 { ok, data: pageLayout }`         |
| PUT    | `/editor/page-layout/:uid/unpress`  | `PageLayoutController.unpress`     | —                                        | `200 { ok, data: pageLayout }`         |
| POST   | `/editor/page-layout/:uid/close`     | `PageLayoutController.close`       | —                                        | `204`                                  |
| POST   | `/editor/page-layout/:uid/unlock`    | `PageLayoutController.unlock`      | —                                        | `204`                                  |
| POST   | `/editor/page-layout/:uid/copy`      | `PageLayoutController.copyToEdition` | body: `copyToEditionSchema`             | `201 { ok, data: pageLayout }`         |
| POST   | `/editor/page-layout/:uid/proof`     | `PageLayoutController.proof`       | body: `proofPageLayoutSchema`            | `201 { ok, data: null }`               |

**`POST /editor/page-layout/:uid/proof`** — request a proof print of the page layout.

**Body (`proofPageLayoutSchema`):**

| Field          | Type     | Required | Description                                       |
|----------------|----------|----------|---------------------------------------------------|
| `printerUid`   | `uuid`   | yes      | Target printer — must belong to the layout's media |
| `documentData` | `object` | yes      | Page JSON document snapshot to print               |

Creates a `ProofPrintControl` row (`status: INIT`) and writes the document snapshot to storage at `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{controlUid}.json` (path built via `buildStoragePath`, company-scoped). The pdf-gen worker picks the control up asynchronously.

**Errors:**

| Status | Code                  | Cause                                            |
|--------|-----------------------|--------------------------------------------------|
| `404`  | `NOT_FOUND`           | Layout not found or outside company scope         |
| `404`  | `NOT_FOUND`           | Printer not found or not in the layout's media    |
| `409`  | `PRINTER_NOT_IN_USE`  | Target printer is disabled (`isUse: false`)       |

Response `201` with `data: null`. Audit-logged as `PROOF_PRINT` (entityType `ProofPrintControl`).

### PagePattern — `/editor/page-pattern`

Reusable layout patterns (ELEMENT box patterns / TEXTSTYLE presets), each storing a JSON document in storage (`pattern/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`, createdAt-partitioned).

| Method | Path                            | Controller                     | Validation                              | Response                                              |
|--------|---------------------------------|---------------------------------|-----------------------------------------|-------------------------------------------------------|
| GET    | `/editor/page-pattern`            | `PagePatternController.getAll`    | query: `pagePatternListQuerySchema`       | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/editor/page-pattern/:uid`       | `PagePatternController.getByUid` | params: `uidParamSchema`                 | `200 { ok, data: pagePattern }`                       |
| POST   | `/editor/page-pattern`            | `PagePatternController.create`    | body: `createPagePatternSchema`           | `201 { ok, data: pagePattern }`                       |
| PATCH  | `/editor/page-pattern/:uid`      | `PagePatternController.update`   | body: `updatePagePatternSchema`           | `200 { ok, data: pagePattern }`                       |
| DELETE | `/editor/page-pattern/:uid`      | `PagePatternController.delete`   | —                                        | `204`                                                 |

**`GET /editor/page-pattern` query:** pagination + `sortBy` (`title` | `createdAt` | `updatedAt`, default `createdAt` desc), `sortOrder`, `search` (title contains), `mediaUid` (exact), `type` (`ELEMENT` | `TEXTSTYLE`).

**`POST /editor/page-pattern` body (`createPagePatternSchema`, discriminated union on `type`):**

| Field           | Type     | ELEMENT           | TEXTSTYLE         | Description                             |
|-----------------|----------|-------------------|-------------------|------------------------------------------|
| `mediaUid`      | `uuid`   | required          | required          | must belong to caller's company          |
| `type`          | `enum`   | `"ELEMENT"`       | `"TEXTSTYLE"`     | pattern kind                             |
| `title`         | `string` | required          | required          | `min(1).max(128)`                        |
| `description`   | `string` | optional          | optional          | `max(4096)`                              |
| `position`      | `enum`   | **required**      | optional          | `"static" \| "absolute"`                 |
| `documentData`  | `object` | required          | required          | JSON document stored in storage          |

**`PATCH /editor/page-pattern/:uid` body (`updatePagePatternSchema`):** all fields optional — `title`, `description` (nullable), `position` (nullable — clears), `documentData` (replaces the storage JSON).

**`PagePatternResponse` shape:**

```typescript
{
  uid: string
  mediaUid: string
  companyUid: string          // flattened
  companyName: string         // flattened
  mediaName: string           // flattened
  title: string
  description: string | null
  position: "static" | "absolute" | null
  type: "ELEMENT" | "TEXTSTYLE"
  createdUserUid: string | null
  createdUserName: string | null
  createdAt: string           // ISO 8601
  updatedUserUid: string | null
  updatedUserName: string | null
  updatedAt: string           // ISO 8601
  documentData?: Record<string, unknown>  // storage JSON (read paths only)
}
```

### Editor AI — `/editor/ai`

| Method | Path                | Controller                   | Validation                  | Response               |
|--------|---------------------|------------------------------|-----------------------------|------------------------|
| GET    | `/editor/ai/status`   | `EditorAiController.getStatus` | query: `aiStatusQuerySchema`  | `200 { ok, data }`      |
| POST   | `/editor/ai/fit-text` | `EditorAiController.fitText`   | body: `fitTextRequestSchema`  | `200 { ok, data }`      |

---

## Ad-Editor

Base path: `/ad-editor`

Middleware (router level): `authenticate` → `requireAdEditor` → `requireCompanyScope`

### AdLayout — `/ad-editor/ad-layout`

| Method | Path                                 | Controller                        | Validation                              | Response                              |
|--------|--------------------------------------|-----------------------------------|-----------------------------------------|---------------------------------------|
| POST   | `/ad-editor/ad-layout`                 | `AdLayoutController.create`         | body: `createAdLayoutSchema`             | `201 { ok, data: adLayout }`           |
| POST   | `/ad-editor/ad-layout/batch`          | `AdLayoutController.createBatch`   | body: `createAdLayoutBatchSchema`        | `201 { ok, data: { items } }`          |
| PUT    | `/ad-editor/ad-layout/batch`          | `AdLayoutController.syncBatch`     | body: `syncAdLayoutBatchSchema`          | `200 { ok, data: { items } }`          |
| GET    | `/ad-editor/ad-layout`                 | `AdLayoutController.getAll`         | query: `adLayoutListQuerySchema`         | `200 { ok, data: { items, total } }`   |
| GET    | `/ad-editor/ad-layout/:uid`           | `AdLayoutController.getByUid`      | params: `uidParamSchema`                 | `200 { ok, data: adLayout }`           |
| POST   | `/ad-editor/ad-layout/:uid/open`      | `AdLayoutController.open`          | —                                        | `200 { ok, data: adLayout }`           |
| PUT    | `/ad-editor/ad-layout/:uid/save`      | `AdLayoutController.save`          | body: `saveAdLayoutSchema`              | `200 { ok, data: adLayout }`           |
| PUT    | `/ad-editor/ad-layout/:uid/press`     | `AdLayoutController.press`        | body: `saveAdLayoutSchema`              | `200 { ok, data: adLayout }`           |
| PUT    | `/ad-editor/ad-layout/:uid/unpress`   | `AdLayoutController.unpress`      | —                                        | `200 { ok, data: adLayout }`           |
| POST   | `/ad-editor/ad-layout/:uid/close`     | `AdLayoutController.close`        | —                                        | `204`                                  |
| POST   | `/ad-editor/ad-layout/:uid/unlock`    | `AdLayoutController.unlock`       | —                                        | `204`                                  |
| POST   | `/ad-editor/ad-layout/:uid/copy`      | `AdLayoutController.copyToEdition` | body: `copyAdLayoutToEditionSchema`     | `201 { ok, data: adLayout }`           |
| POST   | `/ad-editor/ad-layout/:uid/proof`     | `AdLayoutController.proof`        | body: `proofPageLayoutSchema`            | `201 { ok, data: null }`               |

**`POST /ad-editor/ad-layout/:uid/proof`** — proof print for ad layouts. Same body, semantics, errors (`NOT_FOUND`, `PRINTER_NOT_IN_USE` 409), and `201 { ok, data: null }` response as the page-layout proof endpoint. Creates a `ProofPrintControl` with `pageType: PAGE_LAYOUT_AD`. Audit-logged as `PROOF_PRINT`.

---

## Print-Control

Base path: `/print-control`

Middleware (router level): `authenticate` → `requireCompanyScope` (`requirePrintControl` applied only to `/sender`)

### Sender — `/print-control/sender`

| Method | Path                                 | Controller                          | Validation                              | Response               |
|--------|--------------------------------------|-------------------------------------|-----------------------------------------|------------------------|
| GET    | `/print-control/sender/page-layout`   | `PrintControlController.getList`      | query: `printControlListQuerySchema`     | `200 { ok, data: { items } }` |
| GET    | `/print-control/sender/preview`       | `PrintControlController.getPreview`   | query: `printControlPreviewQuerySchema`  | `200 { ok, data }`       |
| POST   | `/print-control/sender/assign-output` | `PrintControlController.assignOutput` | body: `assignOutputSchema`               | `200 { ok, data: null }` |
| POST   | `/print-control/sender/unpress-page`  | `PrintControlController.unpressPage`  | body: `unpressPageSchema`                | `200 { ok, data }`       |
| POST   | `/print-control/sender/unpress-ad`    | `PrintControlController.unpressAd`    | body: `unpressAdSchema`                  | `200 { ok, data }`       |

### Monitor — `/print-control/monitor`

| Method | Path                                      | Controller                        | Validation                              | Response                          |
|--------|-------------------------------------------|-----------------------------------|-----------------------------------------|-----------------------------------|
| GET    | `/print-control/monitor/page-layout`       | `MonitorController.getList`         | query: `printControlListQuerySchema`     | `200 { ok, data: { items } }`     |
| GET    | `/print-control/monitor/proof-print`       | `MonitorController.getProofPrintList` | query: `proofPrintMonitorQuerySchema`  | `200 { ok, data: { items, total } }` |
| POST   | `/print-control/monitor/proof-print/:uid/retry` | `MonitorController.retryProofPrint` | params: `uidParamSchema`            | `200 { ok, data: null }`          |
| GET    | `/print-control/monitor/preview`           | `MonitorController.getPreview`      | query: `printControlPreviewQuerySchema`  | `200 { ok, data }`                |

**`GET /print-control/monitor/proof-print` query (`proofPrintMonitorQuerySchema`):**

| Field      | Type     | Required | Description                       |
|------------|----------|----------|-----------------------------------|
| `mediaUid` | `uuid`   | yes      | must belong to caller's company (404 otherwise) |
| `pubDate`  | `string` | yes      | `YYYYMMDD` regex                   |

Returns proof print control rows joined through `targetUid` → PageLayout / PageLayoutAd, flattened with printer name, printed user name, pubDate, page, and edition info (`ProofPrintControlRow[]`).

**`POST /print-control/monitor/proof-print/:uid/retry`** — resets a `ProofPrintControl` back to `status: INIT` so the pdf-gen worker retries it. 404 if the control is not found or outside company scope. Response `200 { ok, data: null }`. Audit-logged (`UPDATE`, entityType `ProofPrintControl`).

---

## Code

Base path: `/code`

Middleware (router level): `authenticate` → `requireCompanyScope`

> Code endpoints are **read-only** (GET only). No `requireAdmin` — any authenticated user with company scope can read code lookups.
> **All `/code` list endpoints exclude `isUse=false` rows** (server-side fixed filter).

| Method | Path                     | Response                                              |
|--------|--------------------------|-------------------------------------------------------|
| GET    | `/code/dept`               | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/dept/:uid`          | `200 { ok, data: dept }`                              |
| GET    | `/code/user`               | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/user/:uid`          | `200 { ok, data: user }`                              |
| GET    | `/code/media`              | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/media/:uid`         | `200 { ok, data: media }`                             |
| GET    | `/code/ad-info`            | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/ad-info/:uid`       | `200 { ok, data: adInfo }`                            |
| GET    | `/code/ad-region`          | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/ad-region/:uid`     | `200 { ok, data: adRegion }`                          |
| GET    | `/code/region`             | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/region/:uid`        | `200 { ok, data: region }`                            |
| GET    | `/code/page`               | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/page/:uid`          | `200 { ok, data: page }`                              |
| GET    | `/code/edition`            | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/edition/:uid`       | `200 { ok, data: edition }`                           |
| GET    | `/code/section`            | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/section/:uid`       | `200 { ok, data: section }`                            |
| GET    | `/code/page-struct`        | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/page-struct/:uid`   | `200 { ok, data: pageStruct }`                        |
| GET    | `/code/text-style-preset`      | `200 { ok, data: { items, total } }`              |
| GET    | `/code/text-style-preset/:uid` | `200 { ok, data: textStylePreset }`               |
| GET    | `/code/holiday`            | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/holiday/:uid`       | `200 { ok, data: holiday }`                           |
| GET    | `/code/font-info`          | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/font-info/meta`     | `200 { ok, data: { updatedAt } }`                       |
| GET    | `/code/font-info/:uid`     | `200 { ok, data: fontInfo }`                            |
| GET    | `/code/color-info`         | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/color-info/meta`    | `200 { ok, data: { updatedAt } }`                       |
| GET    | `/code/color-info/:uid`    | `200 { ok, data: colorInfo }`                           |
| GET    | `/code/page-header`        | `200 { ok, data: pageHeaders }`                       |
| GET    | `/code/page-template`      | `200 { ok, data: pageTemplates }`                     |
| GET    | `/code/printer-driver`     | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/printer-driver/:driver` | `200 { ok, data: printerDriver }`                 |
| GET    | `/code/printer-info`       | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/unit-info`          | `200 { ok, data: unitInfo }` / `404` when not configured |

> `page-header` and `page-template` only have list endpoints (no `/:uid` GET).
> `printer-driver` and `printer-info` are system-wide / media-scoped resources exposed read-only here (same `isUse=true` server-side filter applies). `printer-driver/:driver` takes the driver PK string (not a UUID).

---

## Desk

Base path: `/desk`

Middleware (router level): `authenticate` → `requireCompanyScope`

> No specific role guard — any authenticated user with company scope can access desk endpoints.

### Article — `/desk/article`

| Method | Path                       | Controller                | Validation                              | Response                                              |
|--------|----------------------------|---------------------------|-----------------------------------------|-------------------------------------------------------|
| GET    | `/desk/article`              | `ArticleController.getAll`  | query: `articleListQuerySchema`           | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/desk/article/:uid`         | `ArticleController.getByUid` | params: `uidParamSchema`                 | `200 { ok, data: article }`                          |
| POST   | `/desk/article`              | `ArticleController.create`  | body: `createArticleSchema`              | `201 { ok, data: article }`                          |
| PATCH  | `/desk/article/:uid`         | `ArticleController.update`  | body: `updateArticleSchema`              | `200 { ok, data: article }`                          |
| POST   | `/desk/article/:uid/lock`    | `ArticleController.lock`    | —                                        | `200 { ok, data: article }`                          |
| POST   | `/desk/article/:uid/unlock`  | `ArticleController.unlock`  | —                                        | `200 { ok, data: article }`                          |
| DELETE | `/desk/article/:uid`         | `ArticleController.delete`  | —                                        | `204`                                                 |

### Image — `/desk/image`

Image upload uses `multer` multipart middleware (max 100MB).

| Method | Path                     | Controller              | Validation                                          | Response                                              |
|--------|--------------------------|-------------------------|-----------------------------------------------------|-------------------------------------------------------|
| GET    | `/desk/image`              | `ImageController.getAll`  | query: `imageListQuerySchema`                        | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/desk/image/:uid`         | `ImageController.getByUid` | params: `uidParamSchema`                            | `200 { ok, data: image }`                            |
| POST   | `/desk/image`              | `ImageController.create`  | **multipart**: `multer.single("file")` (max 100MB) + body: `createImageSchema` | `201 { ok, data: image }`                            |
| PATCH  | `/desk/image/:uid`         | `ImageController.update`  | body: `updateImageSchema`                          | `200 { ok, data: image }`                            |
| POST   | `/desk/image/:uid/lock`    | `ImageController.lock`    | —                                        | `200 { ok, data: image }`                            |
| POST   | `/desk/image/:uid/unlock`  | `ImageController.unlock`  | —                                        | `200 { ok, data: image }`                            |
| DELETE | `/desk/image/:uid`         | `ImageController.delete`  | —                                        | `204`                                                 |

**`skipPathExtraction` flag** (`createImageSchema` default `false`, `updateImageSchema` optional): when toggled on update, work/thumb PNG variants are regenerated from the **original** stored file. Ad uploads always skip path extraction (always skipped for `/desk/ad`).

### Ad — `/desk/ad`

Ad upload uses `multer` multipart middleware (max 100MB).

| Method | Path                | Controller           | Validation                                          | Response                                              |
|--------|---------------------|----------------------|-----------------------------------------------------|-------------------------------------------------------|
| GET    | `/desk/ad`            | `AdController.getAll`  | query: `adListQuerySchema`                           | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/desk/ad/:uid`       | `AdController.getByUid` | params: `uidParamSchema`                             | `200 { ok, data: ad }`                               |
| POST   | `/desk/ad`            | `AdController.create`  | **multipart**: `multer.single("file")` (max 100MB) + body: `createAdSchema` | `201 { ok, data: ad }`                               |
| PATCH  | `/desk/ad/:uid`       | `AdController.update`  | body: `updateAdSchema`                              | `200 { ok, data: ad }`                               |
| POST   | `/desk/ad/:uid/lock`  | `AdController.lock`    | —                                        | `200 { ok, data: ad }`                               |
| POST   | `/desk/ad/:uid/unlock`| `AdController.unlock`  | —                                        | `200 { ok, data: ad }`                               |
| DELETE | `/desk/ad/:uid`       | `AdController.delete`  | —                                        | `204`                                                 |

---

## Storage

Base path: `/storage`

Middleware: `authenticate` (cookie-based JWT — validates `access_token` cookie, auto-rotates via `refresh_token` cookie with in-flight dedup + grace cache)

### `GET /storage/:type/:uid`

Serves a stored file. `companyUid` comes from the authenticated user's JWT (`req.user.companyUid`) — callers cannot access files owned by another company.

**Path Parameters**

| Name   | Type     | Description                                                                  |
|--------|----------|-----------------------------------------------------------------------------|
| `type` | `string` | Storage type — see resolver table below                                     |
| `uid`  | `uuid`   | Entity UID (Zod `z.string().uuid()`)                                        |

**Query Parameters**

| Name     | Type     | Required | Description                                                         |
|----------|----------|----------|---------------------------------------------------------------------|
| `variant` | `string` | no       | File variant for `image`/`ad` types: `work` (work PNG), `thumb` (thumbnail PNG). Default: original file. |

**Response** `200`

Binary file with headers:
- `Content-Type`: MIME type (varies by file type/extension)
- `Content-Disposition`: `inline; filename="<fileName>"`
- `Cache-Control`: `private, max-age=31536000, immutable` for `font`; `no-store` for everything else

**Storage Type Resolvers**

| Type            | Resolver                                  | File Path Pattern                                              | MIME Type              |
|-----------------|-------------------------------------------|----------------------------------------------------------------|------------------------|
| `font`          | `FontInfoService.getFile`                  | `font/{companyUid}/{uid}.{ext}`                                 | varies                 |
| `template`      | JSON doc rebuilt from DB                    | `template/{companyUid}/{uid}.json`                             | `application/json`     |
| `header`        | JSON doc rebuilt from DB                    | `header/{companyUid}/{uid}.json`                               | `application/json`     |
| `layout`        | PageLayout (versioned, date-partitioned)   | `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`    | `application/json`     |
| `ad-layout`     | PageLayoutAd (date-partitioned)             | `ad-layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`           | `application/json`     |
| `print-control` | PrintControl (versioned, date-partitioned)  | `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json` | `application/json` |
| `proof-print`  | ProofPrintControl (createdAt-partitioned)  | `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`          | `application/json`     |
| `pattern`      | PagePattern (createdAt-partitioned)        | `pattern/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`               | `application/json`     |
| `image`         | Image (createdAt-partitioned, variant)     | `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{ext}`     | varies by extension    |
| `ad`            | Ad (createdAt-partitioned, variant)        | `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{ext}`     | varies by extension    |
| `output`        | *(not served)*                            | —                                                              | `501 NOT_IMPLEMENTED`  |
| `press-pdf`     | *(not served)*                            | —                                                              | `501 NOT_IMPLEMENTED`  |

> `layout` / `ad-layout` / `print-control` are partitioned by **pubDate**; `proof-print` / `pattern` / `image` / `ad` by **createdAt**; `font` / `template` / `header` are not date-partitioned. `output` and `press-pdf` are written by pdf-gen and intentionally return `501` when fetched through this endpoint.

**Image/Ad Variants**

| Variant  | File Name Pattern                  | MIME Type     |
|----------|------------------------------------|---------------|
| *(none)* | `{uid}.{version}.{ext}`            | varies        |
| `work`   | `{uid}.work.{version}.png`          | `image/png`   |
| `thumb`  | `{uid}.thumb.{version}.png`         | `image/png`   |

**Supported MIME Types (image/ad)**

| Extension | MIME Type                |
|-----------|--------------------------|
| `jpg`     | `image/jpeg`             |
| `jpeg`    | `image/jpeg`             |
| `svg`     | `image/svg+xml`          |
| `eps`     | `application/postscript` |
| `pdf`     | `application/pdf`        |
| `ai`      | `application/pdf`        |
| *(other)* | `application/octet-stream` |

**Errors**

| Status | Code                   | Cause                                              |
|--------|------------------------|----------------------------------------------------|
| 400    | `INVALID_STORAGE_TYPE` | `type` not in supported set                        |
| 401    | `AUTH_REQUIRED`        | No `access_token` cookie or invalid                |
| 404    | `NOT_FOUND`            | Entity not found or out of company scope           |
| 501    | `NOT_IMPLEMENTED`     | `type` is `output` or `press-pdf`                  |