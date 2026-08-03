# ENDPOINT.md — paper-gen API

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

> **Auth model:** 이 API는 `Authorization: Bearer` 헤더를 사용하지 않습니다. 모든 인증은 HttpOnly 쿠키를 통해 수행됩니다. 자세한 내은 [`AUTH.md`](./AUTH.md)를 참조하세요.
> **모든 요청에 `credentials: 'include'`가 필요합니다** (브라우저 쿠키 전송).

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
{ "ok": false, "message": "Validation error", "errors": { ... } }
```

Delete endpoints return `204 No Content` with empty body on success.

### Common Path Parameters

| Name         | Type   | Description                                     |
|--------------|--------|-------------------------------------------------|
| `uid`        | `uuid` | Entity UID (Zod `z.string().uuid()`)            |
| `companyUid` | `uuid` | Company UID — resolved to `req.scopeCompany` by `validateSystemCompanyScope` (system routes) |
| `mediaUid`   | `uuid` | Media UID — resolved to `req.scopeMedia` by `validateSystemMediaScope` (system routes) |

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
| Page               | `sort`, `name`                     | `sort` asc                     | `name`                       | no             |
| Edition            | `sort`, `name`, `id`               | `sort` asc                     | `name`                       | no             |
| Section            | `sort`, `name`, `code`             | `sort` asc                     | `name`, `code`              | no             |
| Page Struct        | `sort`, `name`                     | `sort` asc                     | `name`                       | no             |
| Holiday            | `year`, `month`, `day`, `name`    | `year` asc                     | `name`                       | no             |
| Font Info          | `sort`, `name`, `createdAt`        | `sort` asc                     | `name`                       | yes            |
| Color Info         | `sort`, `name`, `createdAt`        | `sort` asc                     | `name`                       | yes            |

> **Note:** Ad, Ad Region, Region, Page, Edition, Section, Page Struct, and Holiday list endpoints also accept an optional `mediaUid` query parameter to filter by a specific media. When omitted, all items belonging to the company are returned.

### Middleware Quick Reference

| Middleware                      | Scope  | Purpose                                                |
|---------------------------------|--------|--------------------------------------------------------|
| `authenticate`                  | Most routes | Validates `access_token` cookie, auto-rotates via `refresh_token` cookie, sets `req.user` |
| `storageAuth`                   | `/storage` | Validates `access_token` cookie only (no rotation), sets `req.user` |
| `requireAdmin`                  | `/admin` | `req.user.isAdmin === true` (403 otherwise)            |
| `requirePlanner`                | `/planner` | `req.user.isPlanner \|\| req.user.isAdmin` (403 otherwise) |
| `requireEditor`                 | `/editor` | `req.user.isEditor \|\| req.user.isPlanner \|\| req.user.isAdmin` (403 otherwise) |
| `requireAdEditor`               | `/ad-editor` | `req.user.isAd \|\| req.user.isAdmin` (403 otherwise)   |
| `requirePrintControl`           | `/print-control/sender` | `req.user.isPrintControl \|\| req.user.isAdmin` (403 otherwise) |
| `requireCompanyScope`           | Admin, Code, Desk, Editor, etc. | `req.user.companyUid` exists (403 if missing)  |
| `allowIP(ADMIN_ALLOWED_IPS)`   | `/system` | IP whitelist from `ADMIN_ALLOWED_IPS` env var          |
| `validateSystemCompanyScope`    | `/system` | Validates `:companyUid` param, sets `req.scopeCompany` |
| `validateSystemMediaScope`      | `/system` | Validates `:mediaUid` belongs to scoped company, sets `req.scopeMedia` |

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

No IP filter. `authenticate` middleware only on `/me`.

> **See [`AUTH.md`](./AUTH.md) for the complete authentication guide** — cookie mechanism, auto-refresh rotation, activation checks, sequence diagrams, and integration examples.

### Token Strategy

| Token         | Storage                            | Cookie name       | Path  | Purpose                                      |
|---------------|------------------------------------|------------------|-------|----------------------------------------------|
| accessToken   | HttpOnly cookie (session-only)     | `access_token`   | `/`   | API authorization (auto-rotated by middleware) |
| refreshToken  | HttpOnly cookie (persistent, 14d)  | `refresh_token`  | `/`   | Silent session restore via auto-rotation    |

> **모든 auth 엔드포인트에 `credentials: 'include'`가 필요합니다.** Bearer 헤더는 사용하지 않습니다.
> `/auth/refresh` 엔드포인트는 **존재하지 않습니다** — refresh는 `authenticate` 미들웨어에서 자동 수행됩니다.

### Activation Checks

All token issuance and verification enforce activation checks:

| Check                          | Condition                                       | Error Message                | HTTP Status | Code              |
|--------------------------------|-------------------------------------------------|------------------------------|-------------|-------------------|
| User disabled                  | `UserRole.isUse === false`                      | `"User account is disabled"` | `401`       | `USER_DISABLED`   |
| Company disabled               | `UserRole.mediaUid !== null` AND `CompanyRole.isUse === false` | `"Company account is disabled"` | `401` | `COMPANY_DISABLED` |

These checks run in `login`, `refresh` (auto-rotation), and `verifyAccessToken` (every API request). A user or company deactivated mid-session will be blocked immediately.

### `POST /auth/login`

Authenticate a user. Sets `access_token` and `refresh_token` as HttpOnly cookies.

Activation checks are applied **before** tokens are issued.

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

> 토큰은 응답 본문에 포함되지 않습니다. `Set-Cookie` 헤더로만 전달됩니다.

**Set-Cookie:**
- `access_token` — HttpOnly, Secure (production), SameSite=Lax, Path=`/` (session cookie, no Max-Age)
- `refresh_token` — HttpOnly, Secure (production), SameSite=Lax, Path=`/`, Max-Age=14 days

**Error** `401` — Invalid credentials (`INVALID_CREDENTIALS`), user account disabled (`USER_DISABLED`), company account disabled (`COMPANY_DISABLED`), no role (`NO_ROLE`).

### `POST /auth/logout`

Revoke refresh token, release all content locks, and clear both cookies.

**Request Body** (optional — only needed if `refresh_token` cookie is absent)

| Field           | Type     | Required | Validation          |
|----------------|----------|----------|---------------------|
| `refreshToken` | `string` | no       | `min(1)`            |

**Response** `204 No Content` (empty body)

**Set-Cookie:** Both cookies cleared with `path=/`:
- `clearCookie: access_token`
- `clearCookie: refresh_token`

> Logout also calls `releaseAllLocks(userUid)` which clears locks on 5 tables: `pageLayout`, `pageLayoutAd`, `ad`, `article`, `image`.

### `GET /auth/me`

Get the current authenticated user. Requires `authenticate` middleware.

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "uid": "uuid",
    "loginId": "user@example.com",
    "name": "홍길동",
    "email": "user@example.com",
    "deptUid": "uuid",
    "createdAt": "...",
    "updatedAt": "...",
    "companyUid": "uuid",
    "companyName": "회사명",
    "deptName": "부서명",
    "mediaUid": "uuid | null",
    "mediaName": "매체명 | null",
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

---

## System

Base path: `/system`

**IP filter applied at mount:** `allowIP(ADMIN_ALLOWED_IPS)` — blocks requests from IPs outside `ADMIN_ALLOWED_IPS` env var (default `127.0.0.1,::1`).

> The system module has **no `authenticate` middleware** at the router level — IP filter is the gate. Scope is resolved from URL params via `validateSystemCompanyScope` and `validateSystemMediaScope`.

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
| DELETE | `/admin/user/:uid`           | `UserController.delete`       | —                                    | `204`                                                 |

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
| GET    | `/admin/media/:uid/ai/models` | `MediaAiModelsController.getModels` | query: `aiModelsQuerySchema`     | `200 { ok, data: models }`                            |

### AdInfo — `/admin/ad-info`

Standard CRUD: `adInfoListQuerySchema`, `createAdInfoSchema`, `updateAdInfoSchema`, `uidParamSchema`.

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
| POST   | `/admin/region`     | `201 { ok, data: region }`                           |
| PATCH  | `/admin/region/:uid` | `200 { ok, data: region }`                           |
| DELETE | `/admin/region/:uid` | `204`                                                |

### Page — `/admin/page`

Standard CRUD: `pageListQuerySchema`, `createPageSchema`, `updatePageSchema`.

| Method | Path             | Response                                              |
|--------|------------------|-------------------------------------------------------|
| GET    | `/admin/page`      | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/page/:uid` | `200 { ok, data: page }`                             |
| POST   | `/admin/page`      | `201 { ok, data: page }`                             |
| PATCH  | `/admin/page/:uid` | `200 { ok, data: page }`                             |
| DELETE | `/admin/page/:uid` | `204`                                                |

### Edition — `/admin/edition`

Standard CRUD: `editionListQuerySchema`, `createEditionSchema`, `updateEditionSchema`.

| Method | Path                | Response                                              |
|--------|---------------------|-------------------------------------------------------|
| GET    | `/admin/edition`      | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/edition/:uid` | `200 { ok, data: edition }`                          |
| POST   | `/admin/edition`      | `201 { ok, data: edition }`                          |
| PATCH  | `/admin/edition/:uid` | `200 { ok, data: edition }`                          |
| DELETE | `/admin/edition/:uid` | `204`                                                |

### Section — `/admin/section`

Standard CRUD: `sectionListQuerySchema`, `createSectionSchema`, `updateSectionSchema`.

| Method | Path               | Response                                              |
|--------|--------------------|-------------------------------------------------------|
| GET    | `/admin/section`     | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/section/:uid` | `200 { ok, data: section }`                          |
| POST   | `/admin/section`     | `201 { ok, data: section }`                          |
| PATCH  | `/admin/section/:uid` | `200 { ok, data: section }`                          |
| DELETE | `/admin/section/:uid` | `204`                                                |

### PageStruct — `/admin/page-struct`

Standard CRUD: `pageStructListQuerySchema`, `createPageStructSchema`, `updatePageStructSchema`.

| Method | Path                  | Response                                              |
|--------|-----------------------|-------------------------------------------------------|
| GET    | `/admin/page-struct`     | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/admin/page-struct/:uid` | `200 { ok, data: pageStruct }`                      |
| POST   | `/admin/page-struct`     | `201 { ok, data: pageStruct }`                      |
| PATCH  | `/admin/page-struct/:uid` | `200 { ok, data: pageStruct }`                      |
| DELETE | `/admin/page-struct/:uid` | `204`                                              |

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

Standard CRUD: `pageHeaderListQuerySchema`, `createPageHeaderSchema`, `updatePageHeaderSchema`.

| Method | Path                        | Response                                              |
|--------|-----------------------------|-------------------------------------------------------|
| GET    | `/planner/page-header`        | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/page-header/:uid`   | `200 { ok, data: pageHeader }`                        |
| POST   | `/planner/page-header`        | `201 { ok, data: pageHeader }`                        |
| PATCH  | `/planner/page-header/:uid`   | `200 { ok, data: pageHeader }`                        |
| DELETE | `/planner/page-header/:uid`   | `204`                                                 |

### PageTemplate — `/planner/page-template`

Standard CRUD: `pageTemplateListQuerySchema`, `createPageTemplateSchema`, `updatePageTemplateSchema`.

| Method | Path                            | Response                                              |
|--------|---------------------------------|-------------------------------------------------------|
| GET    | `/planner/page-template`          | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/page-template/:uid`     | `200 { ok, data: pageTemplate }`                     |
| POST   | `/planner/page-template`          | `201 { ok, data: pageTemplate }`                     |
| PATCH  | `/planner/page-template/:uid`     | `200 { ok, data: pageTemplate }`                     |
| DELETE | `/planner/page-template/:uid`     | `204`                                                 |

### WeekPlan — `/planner/week-plan`

Standard CRUD: `weekPlanListQuerySchema`, `createWeekPlanSchema`, `updateWeekPlanSchema`.

| Method | Path                     | Response                                              |
|--------|--------------------------|-------------------------------------------------------|
| GET    | `/planner/week-plan`       | `200 { ok, data: { items, total, page?, limit? } }`   |
| GET    | `/planner/week-plan/:uid`  | `200 { ok, data: weekPlan }`                          |
| POST   | `/planner/week-plan`       | `201 { ok, data: weekPlan }`                          |
| PATCH  | `/planner/week-plan/:uid`  | `200 { ok, data: weekPlan }`                          |
| DELETE | `/planner/week-plan/:uid`  | `204`                                                 |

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

---

## Print-Control

Base path: `/print-control`

Middleware (router level): `authenticate` → `requireCompanyScope` (`requirePrintControl` applied only to `/sender`)

| Method | Path                                 | Controller                          | Validation                              | Response               |
|--------|--------------------------------------|-------------------------------------|-----------------------------------------|------------------------|
| GET    | `/print-control/sender/page-layout`   | `PrintControlController.getList`      | query: `printControlListQuerySchema`     | `200 { ok, data: { items } }` |
| GET    | `/print-control/sender/preview`       | `PrintControlController.getPreview`   | query: `printControlPreviewQuerySchema`  | `200 { ok, data }`       |
| POST   | `/print-control/sender/assign-output` | `PrintControlController.assignOutput` | body: `assignOutputSchema`               | `200 { ok, data }`       |
| POST   | `/print-control/sender/unpress-page`  | `PrintControlController.unpressPage`  | body: `unpressPageSchema`                | `200 { ok, data }`       |
| POST   | `/print-control/sender/unpress-ad`    | `PrintControlController.unpressAd`    | body: `unpressAdSchema`                  | `200 { ok, data }`       |
| GET    | `/print-control/monitor/page-layout`  | `MonitorController.getList`            | query: `printControlListQuerySchema`     | `200 { ok, data: { items } }` |
| GET    | `/print-control/monitor/preview`      | `MonitorController.getPreview`         | query: `printControlPreviewQuerySchema`  | `200 { ok, data }`       |

---

## Code

Base path: `/code`

Middleware (router level): `authenticate` → `requireCompanyScope`

> Code endpoints are **read-only** (GET only). No `requireAdmin` — any authenticated user with company scope can read code lookups.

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
| GET    | `/code/section/:uid`       | `200 { ok, data: section }`                           |
| GET    | `/code/page-struct`        | `200 { ok, data: { items, total } }`                   |
| GET    | `/code/page-struct/:uid`   | `200 { ok, data: pageStruct }`                        |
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

> `page-header` and `page-template` only have list endpoints (no `/:uid` GET).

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

Middleware: `storageAuth` (cookie-only JWT — validates `access_token` cookie, no refresh rotation)

### `GET /storage/:type/:uid`

Serves a stored file. `companyUid` comes from the authenticated user's JWT (`req.user.companyUid`) — callers cannot access files owned by another company.

**Path Parameters**

| Name   | Type     | Description                                                                  |
|--------|----------|-----------------------------------------------------------------------------|
| `type` | `string` | Storage type: `font`, `template`, `header`, `layout`, `ad-layout`, `print-control`, `image`, `ad` |
| `uid`  | `uuid`   | Entity UID (Zod `z.string().uuid()`)                                        |

**Query Parameters**

| Name     | Type     | Required | Description                                                         |
|----------|----------|----------|---------------------------------------------------------------------|
| `variant` | `string` | no       | File variant for `image`/`ad` types: `work` (work PNG), `thumb` (thumbnail PNG). Default: original file. |

**Response** `200`

Binary file with headers:
- `Content-Type`: MIME type (varies by file type/extension)
- `Content-Disposition`: `inline; filename="<fileName>"`
- `Cache-Control`: `no-store`

**Storage Type Resolvers**

| Type            | Resolver                                  | File Path Pattern                                              | MIME Type              |
|-----------------|-------------------------------------------|----------------------------------------------------------------|------------------------|
| `font`          | `FontInfoService.getFile`                  | Font file (company-scoped)                                     | varies                 |
| `template`      | JSON file                                  | `template/{companyUid}/{uid}.json`                             | `application/json`     |
| `header`        | JSON file                                  | `header/{companyUid}/{uid}.json`                               | `application/json`     |
| `layout`        | PageLayout (versioned, date-partitioned)   | `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`    | `application/json`     |
| `ad-layout`     | PageLayoutAd (date-partitioned)            | `ad-layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`           | `application/json`     |
| `print-control` | PrintControl (versioned, date-partitioned) | `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json` | `application/json` |
| `image`         | Image (date-partitioned, variant)          | `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{ext}`    | varies by extension   |
| `ad`            | Ad (date-partitioned, variant)             | `ad/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{ext}`      | varies by extension   |

**Image/Ad Variants**

| Variant  | File Name Pattern                  | MIME Type     |
|----------|------------------------------------|---------------|
| *(none)* | `{uid}.{version}.{ext}`            | varies        |
| `work`   | `{uid}.work.{version}.png`         | `image/png`   |
| `thumb`  | `{uid}.thumb.{version}.png`        | `image/png`   |

**Supported MIME Types (image/ad)**

| Extension | MIME Type                |
|-----------|--------------------------|
| `jpg`     | `image/jpeg`             |
| `jpeg`    | `image/jpeg`             |
| `svg`     | `image/svg+xml`          |
| `eps`     | `application/postscript` |
| `pdf`     | `application/pdf`        |
| `ai`      | `application/pdf`        |

**Errors**

| Status | Code                   | Cause                                              |
|--------|------------------------|----------------------------------------------------|
| 400    | `INVALID_STORAGE_TYPE` | `type` not in supported set                        |
| 401    | `AUTH_REQUIRED`        | No `access_token` cookie or invalid                |
| 404    | `NOT_FOUND`            | Entity not found or out of company scope           |