# ENDPOINT.md — paper-gen API

Auto-generated reference of all HTTP endpoints, request/response shapes, and middleware chains.
**Source implementation takes priority.** If this doc conflicts with code, the code is correct.

---

## Overview

| Property   | Value              |
|------------|--------------------|
| Framework  | Express 5          |
| Base URL   | `http://localhost:3000` |
| Auth       | JWT Bearer token   |
| IP Filter  | `allowIP` middleware on `/admin` and `/system` routes |

> **Storage routes** (`/storage/*`) require JWT auth but no IP filter.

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
| `companyUid` | `uuid` | Company UID — resolved to `req.scopeCompany` by middleware |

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
| `authenticate`                  | Auth   | Validates Bearer token, sets `req.user`                |
| `storageAuth`                   | Storage| Validates Bearer header OR `access_token` cookie, sets `req.user` |
| `requireCompanyScope`           | Admin, Code | Ensures `req.user.companyUid` exists (403 if missing)  |
| `allowIP(ADMIN_ALLOWED_IPS)`   | Admin/System | IP whitelist from `ADMIN_ALLOWED_IPS` env var          |
| `validateSystemCompanyScope`    | System | Validates `:companyUid` param, sets `req.scopeCompany` |
| `validateSystemMediaScope`      | System | Validates `:mediaUid` belongs to scoped company, sets `req.scopeMedia` |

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

No IP filter. `authenticate` middleware only on `/me` and `/storage-cookie`.

> **See [`AUTH.md`](./AUTH.md) for the complete authentication guide** — token mechanism, refresh flow, activation checks, sequence diagrams, and integration examples.

### Token Strategy

| Token         | Storage                            | Path            | Purpose                                      |
|---------------|------------------------------------|-----------------|----------------------------------------------|
| accessToken   | JS memory (React state)            | —               | API authorization via `Bearer` header        |
| refreshToken  | HttpOnly cookie (`refresh_token`)  | `/auth`         | Silent session restore via `/auth/refresh`   |
| storage token | HttpOnly cookie (`access_token`)   | `/storage`      | Browser file access (`@font-face`, etc.)    |

**All auth endpoints require `credentials: 'include'`** in the browser (for cookie handling).

### Activation Checks

All auth endpoints that issue or verify tokens enforce activation checks:

| Check                          | Condition                                       | Error Message                | HTTP Status |
|--------------------------------|-------------------------------------------------|------------------------------|-------------|
| User disabled                  | `UserRole.isUse === false`                      | `"User account is disabled"` | `401`       |
| Company disabled               | `UserRole.mediaUid !== null` AND `CompanyRole.isUse === false` | `"Company account is disabled"` | `401` |

These checks run in `login`, `refresh`, and `verifyAccessToken` (every API request). A user or company deactivated mid-session will be blocked immediately — existing tokens are not sufficient.

### `POST /auth/login`

Authenticate a user. Returns `accessToken` in the response body; sets `refresh_token` as an HttpOnly cookie.

Activation checks are applied **before** tokens are issued. If the user's account is disabled or the user's company is disabled, the request is rejected with `401`.

**Request Body**

| Field      | Type     | Required | Validation          |
|------------|----------|----------|---------------------|
| `loginId`  | `string` | yes      | `min(1)`            |
| `password`  | `string` | yes      | `min(1)`            |

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "accessToken": "..."
  }
}
```

**Set-Cookie:** `refresh_token` — HttpOnly, Secure (production), SameSite=Lax, Path=`/auth`, Max-Age=14 days

**Error** `401` — Invalid credentials, user account disabled, or company account disabled.

### `POST /auth/refresh`

Rotate the refresh token. Reads `refresh_token` from HttpOnly cookie (preferred) or request body (fallback). Returns a new `accessToken` in the body and rotates the `refresh_token` cookie (Refresh Token Rotation).

Activation checks are applied **before** new tokens are issued. If the user or company has been disabled since the refresh token was issued, the request is rejected with `401` and the cookie is cleared.

**Cookie:** `refresh_token` (sent automatically by browser)

**Request Body** (optional, cookie takes priority)

| Field          | Type     | Required | Validation |
|----------------|----------|----------|------------|
| `refreshToken` | `string` | no       | `min(1)`   |

> **Note:** If the `refresh_token` cookie is present, the request body is ignored. The body field exists for backward compatibility only.

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "accessToken": "..."
  }
}
```

**Set-Cookie:** `refresh_token` (rotated) — same attributes as login.

**Error** `401` — Invalid/expired refresh token, user account disabled, or company account disabled. Cookie is cleared on failure.

### `POST /auth/logout`

Invalidate the current refresh token and clear the cookie. Reads `refresh_token` from HttpOnly cookie (preferred) or request body.

**Cookie:** `refresh_token` (sent automatically by browser)

**Request Body** (optional, cookie takes priority)

| Field          | Type     | Required | Validation |
|----------------|----------|----------|------------|
| `refreshToken` | `string` | no       | `min(1)`   |

**Response** `204` (empty body)

**Clear-Cookie:** `refresh_token` — Path=`/auth`

### `POST /auth/storage-cookie`

Set an HttpOnly cookie that enables browser-based file access under `/storage/*`. **Requires `authenticate` middleware.**

Use this endpoint after login or refresh — browsers cannot send `Authorization` headers for `@font-face` requests, so this cookie bridges the gap.

**Request:** No body. Send Bearer token in `Authorization` header.

**Response** `204` (empty body)

**Set-Cookie:** `access_token` — HttpOnly, Secure (production), SameSite=Lax, Path=`/storage`, Max-Age=7 days

**Error** `401` — Missing or invalid Bearer token.

### `GET /auth/me`

Get the authenticated user's profile. **Requires `authenticate` middleware.**

Activation checks are applied on every request — even if a valid Bearer token is presented, the request is rejected with `401` if the user or company has been disabled.

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "uid": "...",
    "deptUid": "...",
    "loginId": "...",
    "name": "...",
    "email": "...",
    "createdAt": "...",
    "updatedAt": "...",
    "companyUid": "...",
    "companyName": "...",
    "deptName": "...",
    "mediaUid": "...",
    "mediaName": "...",
    "isAdmin": true,
    "isPlanner": false,
    "isEditor": false,
    "isUse": true
  }
}
```

**`/auth/me` response fields**

| Field         | Type              | Description                              |
|---------------|-------------------|------------------------------------------|
| `uid`         | `string`          | User UID                                |
| `deptUid`     | `string`          | Department UID                           |
| `loginId`     | `string`          | Login ID                                 |
| `name`        | `string`          | Display name                            |
| `email`       | `string \| null`  | Email address                            |
| `createdAt`   | `string`          | ISO 8601 timestamp                       |
| `updatedAt`   | `string`          | ISO 8601 timestamp                       |
| `companyUid`  | `string`          | Company UID (via department)            |
| `companyName` | `string`          | Company name                             |
| `deptName`    | `string`          | Department name                          |
| `mediaUid`    | `string \| null`  | Assigned media UID (null if unassigned)  |
| `mediaName`   | `string \| null`  | Assigned media name (null if unassigned)|
| `isAdmin`     | `boolean`         | Admin role flag                          |
| `isPlanner`   | `boolean`         | Planner role flag                        |
| `isEditor`    | `boolean`         | Editor role flag                         |
| `isUse`       | `boolean`         | User active status                       |

**Error** `401` — Missing or invalid Bearer token, user account disabled, or company account disabled.

---

## Admin

Base path: `/admin`

**Middleware chain:** `allowIP(ADMIN_ALLOWED_IPS)` → `authenticate` → (per-route scope middleware)

All admin endpoints require both IP whitelist and a valid JWT. Company context comes from `req.user.companyUid` (JWT claim).

### Company-Scoped Sub-Resources

These resources belong to the authenticated user's company (`companyUid` from JWT).

---

### Department

Base path: `/admin/dept`
Middleware: `authenticate` → `requireCompanyScope`

#### `GET /admin/dept`

List departments for the authenticated user's company. Supports pagination, sorting, and search.

**Query Parameters**

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`, `deptId`, `createdAt`   |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` |
| `isUse`     | `boolean` | no       | —       | Filter by active/inactive status         |

† Default applies only when `page` is provided.

**Response** `200` — paginated (`page` provided)

```json
{
  "ok": true,
  "data": {
    "items": [ { "uid": "...", "companyUid": "...", "companyName": "...", "deptId": 1, "name": "...", "sort": 0, "isUse": true } ],
    "total": 1,
    "page": 1,
    "limit": 20
  }
}
```

**Response** `200` — all rows (`page` omitted)

```json
{
  "ok": true,
  "data": {
    "items": [ { "uid": "...", "companyUid": "...", "companyName": "...", "deptId": 1, "name": "...", "sort": 0, "isUse": true } ],
    "total": 1
  }
}
```

#### `GET /admin/dept/:uid`

Get a single department.

#### `POST /admin/dept`

Create a department.

**Request Body**

| Field   | Type      | Required | Default | Validation          |
|---------|-----------|----------|---------|---------------------|
| `deptId`| `integer` | yes      | —       | `int().positive()`  |
| `name`  | `string`  | yes      | —       | `min(1).max(128)`   |
| `sort`  | `integer` | no       | `0`     | `int()`             |
| `isUse` | `boolean` | no       | `true`  | —                   |

**Response** `201`

#### `PATCH /admin/dept/:uid`

Update a department. Only provided fields are patched.

**Request Body** (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`   |
| `sort`  | `integer` | `int()`             |
| `isUse` | `boolean` | —                   |

**Response** `200`

#### `DELETE /admin/dept/:uid`

Delete a department.

**Response** `204` (empty body)

---

### User

Base path: `/admin/user`
Middleware: `authenticate` → `requireCompanyScope`

#### `GET /admin/user`

List users for the authenticated user's company. Supports pagination, sorting, and search.

**Query Parameters**

| Parameter   | Type      | Required | Default     | Description                                    |
|-------------|-----------|----------|-------------|------------------------------------------------|
| `page`      | `int`     | no       | —           | Page number (1-based). Omit for all rows.       |
| `limit`     | `int`     | no       | `20`†       | Items per page (1–100). Requires `page`.        |
| `sortBy`    | `string`  | no       | `createdAt` | `name`, `loginId`, `createdAt`                 |
| `sortOrder` | `string`  | no       | `desc`      | `asc` or `desc`                                |
| `search`    | `string`  | no       | —           | Case-insensitive partial match on `name`, `loginId`, `email` |
| `isUse`     | `boolean` | no       | —           | Filter by active/inactive status. Accepts `"true"`/`"1"` → `true`, `"false"`/`"0"` → `false`, empty → undefined |
| `role`      | `string`  | no       | —           | Filter by role: `"admin"` → `isAdmin=true`, `"planner"` → `isPlanner=true`, `"editor"` → `isEditor=true` |

† Default applies only when `page` is provided.

#### `GET /admin/user/:uid`

Get a single user. Password is never included in the response.

**Response fields**

| Field         | Type              | Description                          |
|---------------|-------------------|--------------------------------------|
| `uid`         | `string`          | User UID                             |
| `deptUid`     | `string`          | Department UID                       |
| `companyUid`  | `string`          | Company UID                          |
| `companyName` | `string`          | Company name                         |
| `deptName`    | `string`          | Department name                      |
| `loginId`     | `string`          | Login ID                             |
| `name`        | `string`          | User display name                    |
| `email`       | `string \| null`  | Email address                        |
| `isAdmin`     | `boolean`         | Admin role flag                      |
| `isPlanner`   | `boolean`         | Planner role flag                    |
| `isEditor`    | `boolean`         | Editor role flag                     |
| `isUse`       | `boolean`         | Active status                        |
| `mediaUid`    | `string \| null`  | Assigned media UID (nullable)        |
| `mediaName`   | `string \| null`  | Assigned media name (nullable)       |
| `createdAt`   | `string`          | ISO 8601 timestamp                   |
| `updatedAt`   | `string`          | ISO 8601 timestamp                   |

#### `POST /admin/user`

Create a user.

**Request Body**

| Field       | Type              | Required | Default | Validation              |
|-------------|-------------------|----------|---------|-------------------------|
| `deptUid`   | `string`          | yes      | —       | `uuid()`                |
| `loginId`   | `string`          | yes      | —       | `min(1).max(128)`       |
| `password`  | `string`          | yes      | —       | `min(8).max(128)`       |
| `name`      | `string`          | yes      | —       | `min(1).max(128)`       |
| `email`     | `string`          | no       | —       | `.email()` (optional)   |
| `isAdmin`   | `boolean`         | no       | `false` | —                       |
| `isPlanner` | `boolean`         | no       | `false` | —                       |
| `isEditor`  | `boolean`         | no       | `false` | —                       |
| `isUse`     | `boolean`         | no       | `true`  | —                       |
| `mediaUid`  | `string \| null`  | no       | —       | `uuid().nullable()`     |

**Response** `201`

#### `PATCH /admin/user/:uid`

Update a user. Only provided fields are patched.

**Request Body** (all optional)

| Field       | Type              | Validation                    |
|-------------|-------------------|-------------------------------|
| `deptUid`   | `string`          | `uuid()`                      |
| `password`  | `string`          | `min(8).max(128)`             |
| `name`      | `string`          | `min(1).max(128)`             |
| `email`     | `string`          | `.email().nullable()` or omit |
| `isAdmin`   | `boolean`         | —                             |
| `isPlanner` | `boolean`         | —                             |
| `isEditor`  | `boolean`         | —                             |
| `isUse`     | `boolean`         | —                             |
| `mediaUid`  | `string \| null`  | `uuid().nullable()`           |

> **Note:** `email` accepts `null` to clear the field, or can be omitted entirely. `mediaUid` accepts `null` to clear the media assignment.

**Response** `200`

#### `DELETE /admin/user/:uid`

Delete a user.

**Response** `204` (empty body)

---

### Media

Base path: `/admin/media`
Middleware: `authenticate` → `requireCompanyScope`

#### `GET /admin/media`

List media for the authenticated user's company. Supports pagination, sorting, and search.

**Query Parameters**

| Parameter   | Type      | Required | Default    | Description                              |
|-------------|-----------|----------|------------|------------------------------------------|
| `page`      | `int`     | no       | —          | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†      | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `mediaId`  | `mediaId`, `name`, `createdAt`          |
| `sortOrder` | `string`  | no       | `asc`      | `asc` or `desc`                          |
| `search`    | `string`  | no       | —          | Case-insensitive partial match on `name` |
| `isUse`     | `boolean` | no       | —          | Filter by active/inactive status         |

† Default applies only when `page` is provided.

#### `POST /admin/media`

Create a media.

**Request Body**

| Field           | Type      | Required | Default | Validation             |
|-----------------|-----------|----------|---------|------------------------|
| `mediaId`       | `integer` | yes      | —       | `int().positive()`     |
| `name`          | `string`  | yes      | —       | `min(1).max(128)`      |
| `pressNum`      | `integer` | no       | `0`     | `int().min(0)`         |
| `serverJobTime` | `string`  | no       | —       | `regex(/^\d{2}:\d{2}$/).nullable()` |
| `isUse`         | `boolean` | no       | `true`  | —                      |

**Response** `201`

#### `GET /admin/media/:uid`

Get a single media.

Response includes `companyName` alongside `companyUid`.

#### `PATCH /admin/media/:uid`

Update a media.

**Request Body** (all optional)

| Field           | Type      | Validation             |
|-----------------|-----------|------------------------|
| `name`          | `string`  | `min(1).max(128)`      |
| `pressNum`      | `integer` | `int().min(0)`         |
| `serverJobTime` | `string`  | `regex(/^\d{2}:\d{2}$/).nullable()` |
| `isUse`         | `boolean` | —                      |

**Response** `200`

#### `DELETE /admin/media/:uid`

Delete a media.

**Response** `204` (empty body)

---

### Media Sub-Resources

All media sub-resources are now flat routes under `/admin/{resource}`, scoped by `companyUid` from JWT. They are no longer nested under `/admin/media/:mediaUid`.

- **List endpoints** accept an optional `mediaUid` query parameter to filter by media. If omitted, all items belonging to the company are returned.
- **Create endpoints** require `mediaUid` in the request body (it identifies which media the resource belongs to).
- **Single-item endpoints** use `:uid` path parameter and verify company ownership via `companyUid` from JWT.
- Middleware: `authenticate` → `requireCompanyScope`
- CRUD: GET list (paginated), GET by uid, POST create, PATCH update, DELETE
- All GET list endpoints support `page`, `limit`, `sortBy`, `sortOrder`, `search`, and `mediaUid` query parameters. When `page` is omitted, all matching rows are returned; when `page` is provided, `limit` defaults to 20.

> **Response shape:** All media sub-resources include these derived fields from their parent media and company:
> - `companyUid` — the company UID the media belongs to
> - `companyName` — the company name
> - `mediaName` — the media name
>
> For Holiday, these fields are `string | null` (since `mediaUid` is nullable).

---

### Ad

Base path: `/admin/ad`

#### `GET /admin/ad` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`, `createdAt`             |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` |

#### `POST /admin/ad` — Create

| Field          | Type      | Required | Default | Validation           |
|----------------|-----------|----------|---------|----------------------|
| `mediaUid`     | `uuid`    | yes      | —       | `uuid()`             |
| `name`         | `string`  | yes      | —       | `min(1).max(128)`   |
| `description`  | `string`  | no       | —       | `max(4096)`         |
| `height`       | `integer` | yes      | —       | `int().positive()`  |
| `width`        | `integer` | yes      | —       | `int().positive()`  |
| `isUse`        | `boolean` | no       | `true`  | —                    |
| `sort`         | `integer` | no       | `0`     | `int()`              |

#### `PATCH /admin/ad/:uid` — Update (all optional)

| Field          | Type      | Validation           |
|----------------|-----------|----------------------|
| `name`         | `string`  | `min(1).max(128)`   |
| `description`  | `string`  | `max(4096)`         |
| `height`       | `integer` | `int().positive()`  |
| `width`        | `integer` | `int().positive()`  |
| `isUse`        | `boolean` | —                    |
| `sort`         | `integer` | `int()`              |

---

### Ad Region

Base path: `/admin/ad-region`

#### `GET` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`, `code`                  |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` or `code` |

#### `POST` — Create

| Field     | Type      | Required | Default | Validation          |
|-----------|-----------|----------|---------|---------------------|
| `mediaUid`| `uuid`    | yes      | —       | `uuid()`            |
| `code`    | `string`  | yes      | —       | `min(1).max(2)`      |
| `name`    | `string`  | yes      | —       | `min(1).max(128)`   |
| `isUse`   | `boolean` | no       | `true`  | —                   |
| `sort`    | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Region

Base path: `/admin/region`

#### `GET` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`, `code`                  |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` or `code` |

#### `POST` — Create

| Field     | Type      | Required | Default | Validation          |
|-----------|-----------|----------|---------|---------------------|
| `mediaUid`| `uuid`    | yes      | —       | `uuid()`            |
| `code`    | `string`  | yes      | —       | `min(1).max(2)`      |
| `name`    | `string`  | yes      | —       | `min(1).max(128)`   |
| `isUse`   | `boolean` | no       | `true`  | —                   |
| `sort`    | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Page

Base path: `/admin/page`

#### `GET` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`                            |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` |

#### `POST` — Create

| Field     | Type      | Required | Default | Validation          |
|-----------|-----------|----------|---------|---------------------|
| `mediaUid`| `uuid`    | yes      | —       | `uuid()`            |
| `name`    | `string`  | yes      | —       | `min(1).max(128)`  |
| `isUse`   | `boolean` | no       | `true`  | —                   |
| `sort`    | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Edition

Base path: `/admin/edition`

#### `GET` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`, `id`                   |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` |

#### `POST` — Create

| Field     | Type      | Required | Default | Validation          |
|-----------|-----------|----------|---------|---------------------|
| `mediaUid`| `uuid`    | yes      | —       | `uuid()`            |
| `id`      | `integer` | yes      | —       | `int()`             |
| `name`    | `string`  | yes      | —       | `min(1).max(128)`  |
| `isUse`   | `boolean` | no       | `true`  | —                   |
| `sort`    | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Section

Base path: `/admin/section`

#### `GET` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`, `code`                  |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` or `code` |

#### `POST` — Create

| Field     | Type      | Required | Default | Validation          |
|-----------|-----------|----------|---------|---------------------|
| `mediaUid`| `uuid`    | yes      | —       | `uuid()`            |
| `code`    | `string`  | yes      | —       | `min(1).max(2)`      |
| `name`    | `string`  | yes      | —       | `min(1).max(128)`  |
| `isUse`   | `boolean` | no       | `true`  | —                   |
| `sort`    | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Page Struct

Base path: `/admin/page-struct`

#### `GET` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`                            |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` |

#### `POST` — Create

| Field          | Type      | Required | Default | Validation          |
|----------------|-----------|----------|---------|---------------------|
| `mediaUid`     | `uuid`    | yes      | —       | `uuid()`            |
| `name`         | `string`  | yes      | —       | `min(1).max(128)`  |
| `paddingTop`   | `integer` | yes      | —       | `int()`            |
| `paddingBottom` | `integer` | yes     | —       | `int()`            |
| `paddingLeft`  | `integer` | yes      | —       | `int()`            |
| `paddingRight` | `integer` | yes      | —       | `int()`            |
| `height`       | `integer` | yes      | —       | `int()`            |
| `width`        | `integer` | yes      | —       | `int()`            |
| `columns`      | `number[]`| no       | `[1]`   | `array().min(1)`   |
| `gap`          | `number`  | no       | `0`     | `min(0)`           |
| `isUse`        | `boolean` | no       | `true`  | —                   |
| `sort`         | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field           | Type      | Validation |
|-----------------|-----------|------------|
| `paddingTop`    | `integer` | `int()`    |
| `paddingBottom` | `integer` | `int()`    |
| `paddingLeft`   | `integer` | `int()`    |
| `paddingRight`  | `integer` | `int()`    |
| `height`        | `integer` | `int()`    |
| `width`         | `integer` | `int()`    |
| `columns`       | `number[]`| `array().min(1)` |
| `gap`           | `number`  | `min(0)`   |
| `isUse`         | `boolean` | —          |
| `sort`          | `integer` | `int()`    |

---

### Holiday

Base path: `/admin/holiday`

#### `GET` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `mediaUid`  | `uuid`    | no       | —       | Filter by specific media. Omit for all. |
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `year`  | `year`, `month`, `day`, `name`           |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` |

#### `POST` — Create

| Field     | Type      | Required | Default | Validation              |
|-----------|-----------|----------|---------|-------------------------|
| `mediaUid`| `uuid`   | yes      | —       | `uuid()`                |
| `name`    | `string`  | yes      | —       | `min(1).max(128)`      |
| `year`    | `integer` | yes      | —       | `int()`                 |
| `month`   | `integer` | yes      | —       | `int().min(1).max(12)`  |
| `day`     | `integer` | yes      | —       | `int().min(1).max(31)`  |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation              |
|---------|-----------|-------------------------|
| `name`  | `string`  | `min(1).max(128)`      |
| `year`  | `integer` | `int()`                 |
| `month` | `integer` | `int().min(1).max(12)`  |
| `day`   | `integer` | `int().min(1).max(31)`  |

---

### Font Info

Base path: `/admin/font-info`
Middleware: `authenticate` → `requireCompanyScope`

Font files are stored on the server via the storage module. A font file is uploaded at creation time and **cannot be replaced** after creation — only metadata fields are editable.

#### `GET /admin/font-info` — List

**Query Parameters** (extends common pagination)

| Parameter   | Type      | Required | Default | Description                              |
|-------------|-----------|----------|---------|------------------------------------------|
| `page`      | `int`     | no       | —       | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†   | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `sort`  | `sort`, `name`, `createdAt`              |
| `sortOrder` | `string`  | no       | `asc`   | `asc` or `desc`                          |
| `search`    | `string`  | no       | —       | Case-insensitive partial match on `name` |
| `isUse`     | `boolean` | no       | —       | Filter by active/inactive status         |

† Default applies only when `page` is provided.

#### `GET /admin/font-info/:uid` — Get single

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "uid": "...",
    "companyUid": "...",
    "companyName": "...",
    "name": "본문명조",
    "description": null,
    "fileName": "KMIBMyoungjo.ttf",
    "fileSize": 12345678,
    "extension": "ttf",
    "sort": 1,
    "isUse": true,
    "createdAt": "...",
    "updatedAt": "..."
  }
}
```

#### `POST /admin/font-info` — Create

Creates a font info record and persists the font file to storage. **Multipart form data required** — the `file` field must contain a `.ttf` or `.otf` font file (max 50 MB).

Text fields in multipart form are received as strings; the server coerces `sort` to number and `isUse` to boolean before validation.

**Request** — `multipart/form-data`

| Field          | Type                | Required | Default    | Validation                                  |
|----------------|---------------------|----------|------------|---------------------------------------------|
| `file`         | `File (.ttf/.otf)` | yes      | —          | Max 50 MB. Accepted extensions: `.ttf`, `.otf` |
| `name`         | `string`            | yes      | —          | `min(1).max(128)`                          |
| `description`  | `string`            | no       | —          | `max(4096)`                                |
| `fileName`     | `string`            | no*      | —          | `min(1).max(256)`. Overridden by uploaded file name. Spaces are replaced with `_`. |
| `fileSize`     | `integer`           | no*      | —          | Overridden by actual file size.             |
| `sort`         | `string`†           | yes      | —          | `int().min(0)` — sent as string, coerced to number |
| `isUse`        | `string`†           | no       | `"true"`   | `boolean()` — sent as `"true"`/`"false"`, coerced |

† Multer sends text fields as strings; the controller coerces before validation.
\* `fileName` and `fileSize` are optional in the schema — when a file is uploaded, the server fills them from the file metadata. `extension` is derived from the file and stored in the database. Spaces in `fileName` are replaced with `_`.

**Response** `201`

#### `PATCH /admin/font-info/:uid` — Update

Updates metadata only. **Font file replacement is not allowed** — the `file` field is not accepted on update.

**Request Body** — `application/json` (all optional)

| Field          | Type      | Validation                                  |
|----------------|-----------|---------------------------------------------|
| `name`         | `string`  | `min(1).max(128)`                          |
| `description`  | `string`  | `max(4096)`                                |
| `fileName`     | `string`  | `min(1).max(256)` — display name only; does not affect the stored file. Spaces are replaced with `_`. |
| `sort`         | `integer` | `int()`                                    |
| `isUse`         | `boolean` | —                                           |

> **Note:** `fileSize` and `extension` are read-only — derived from the stored file and never accepted on update.

**Response** `200`

#### `DELETE /admin/font-info/:uid` — Delete

Deletes the font info record and its associated font file from storage.

**Response** `204` (empty body)

---

## Storage

Base path: `/storage`
Middleware: `storageAuth`

Serves stored files for download/preview. The `companyUid` is always derived from the authenticated user's JWT — callers cannot access files owned by another company.

`storageAuth` accepts **either** a `Bearer` token in the `Authorization` header **or** an `access_token` HttpOnly cookie scoped to `/storage`. This allows browsers to load fonts via `@font-face` (which cannot send custom headers) by first calling `POST /auth/storage-cookie` to set the cookie.

### `GET /storage/:type/:uid`

Serves a stored file by type and uid. The `type` segment selects a resolver that looks up the file's metadata (extension, MIME type, original name) from the database, then reads the binary from local storage.

**Path Parameters**

| Name   | Type     | Description                                       |
|--------|----------|---------------------------------------------------|
| `type` | `string` | File type key. Currently supported: `font`        |
| `uid`  | `uuid`   | Entity UID (e.g. FontInfo uid for `font` type)    |

**How it works:**
1. `authenticate` middleware extracts `companyUid` from JWT.
2. The resolver for the given `type` looks up the entity by `uid`, verifying `companyUid` ownership.
3. The stored file is read from `font/{companyUid}/{uid}.{extension}` on disk.
4. The response includes appropriate `Content-Type`, `Content-Disposition`, and `Cache-Control` headers.

**Response** `200` — Binary file with headers:
- `Content-Type`: `font/ttf`, `font/otf`, or `application/octet-stream`
- `Content-Disposition`: `inline; filename="<originalFileName>"`
- `Cache-Control`: `private, max-age=3600`

**Errors**

| Status | Code                  | Condition                                |
|--------|-----------------------|------------------------------------------|
| `400`  | `INVALID_STORAGE_TYPE`| Unsupported `type` value                 |
| `401`  | `AUTH_REQUIRED`       | Missing or invalid Bearer token          |
| `404`  | `NOT_FOUND`           | Entity not found or company mismatch    |
| `404`  | `FILE_NOT_FOUND`      | Entity exists but file missing on disk   |

**Supported types**

| `type` | Resolver                            | Path pattern on disk               |
|--------|-------------------------------------|-------------------------------------|
| `font` | `FontInfoService.getFile()`         | `font/{companyUid}/{uid}.{ext}`    |

> New file types can be added by registering a resolver in `RESOLVERS` inside `src/modules/storage/storage.controller.ts`.

---

## Code

Base path: `/code`

**Middleware chain:** `authenticate` → `requireCompanyScope`

All code endpoints require a valid JWT with a `companyUid` claim. **No IP filter or admin privileges required** — any authenticated user belonging to a company can access these read-only endpoints.

Company context comes from `req.user.companyUid` (JWT claim). Data is automatically scoped to the authenticated user's company.

> **Read-only:** Only `GET` endpoints are available. No create, update, or delete operations.

### Department (read-only)

Base path: `/code/dept`

Mirrors `/admin/dept` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Department](#department) section for details.

#### `GET /code/dept`

List departments for the authenticated user's company.

#### `GET /code/dept/:uid`

Get a single department.

---

### User (read-only)

Base path: `/code/user`

Mirrors `/admin/user` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin User](#user) section for details.

#### `GET /code/user`

List users for the authenticated user's company.

#### `GET /code/user/:uid`

Get a single user.

---

### Media (read-only)

Base path: `/code/media`

Mirrors `/admin/media` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Media](#media) section for details.

#### `GET /code/media`

List media for the authenticated user's company.

#### `GET /code/media/:uid`

Get a single media.

---

### Ad (read-only)

Base path: `/code/ad`

Mirrors `/admin/ad` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Ad](#ad) section for details.

#### `GET /code/ad`

List ads for the authenticated user's company.

#### `GET /code/ad/:uid`

Get a single ad.

---

### Ad Region (read-only)

Base path: `/code/ad-region`

Mirrors `/admin/ad-region` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Ad Region](#ad-region) section for details.

#### `GET /code/ad-region`

List ad regions for the authenticated user's company.

#### `GET /code/ad-region/:uid`

Get a single ad region.

---

### Region (read-only)

Base path: `/code/region`

Mirrors `/admin/region` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Region](#region) section for details.

#### `GET /code/region`

List regions for the authenticated user's company.

#### `GET /code/region/:uid`

Get a single region.

---

### Page (read-only)

Base path: `/code/page`

Mirrors `/admin/page` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Page](#page) section for details.

#### `GET /code/page`

List pages for the authenticated user's company.

#### `GET /code/page/:uid`

Get a single page.

---

### Edition (read-only)

Base path: `/code/edition`

Mirrors `/admin/edition` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Edition](#edition) section for details.

#### `GET /code/edition`

List editions for the authenticated user's company.

#### `GET /code/edition/:uid`

Get a single edition.

---

### Section (read-only)

Base path: `/code/section`

Mirrors `/admin/section` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Section](#section) section for details.

#### `GET /code/section`

List sections for the authenticated user's company.

#### `GET /code/section/:uid`

Get a single section.

---

### Page Struct (read-only)

Base path: `/code/page-struct`

Mirrors `/admin/page-struct` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Page Struct](#page-struct) section for details.

#### `GET /code/page-struct`

List page structs for the authenticated user's company.

#### `GET /code/page-struct/:uid`

Get a single page struct.

---

### Holiday (read-only)

Base path: `/code/holiday`

Mirrors `/admin/holiday` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Holiday](#holiday) section for details.

#### `GET /code/holiday`

List holidays for the authenticated user's company.

#### `GET /code/holiday/:uid`

Get a single holiday.

---

### Font Info (read-only)

Base path: `/code/font-info`

Mirrors `/admin/font-info` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Font Info](#font-info) section for details.

#### `GET /code/font-info`

List font info entries for the authenticated user's company.

#### `GET /code/font-info/:uid`

Get a single font info entry.

---

### Color Info (read-only)

Base path: `/code/color-info`

Mirrors `/admin/color-info` but is read-only. Query parameters and response shapes are identical to the admin counterpart. See the [Admin Color Info](#color-info) section for details.

#### `GET /code/color-info`

List color info entries for the authenticated user's company.

#### `GET /code/color-info/:uid`

Get a single color info entry.

---

## System

Base path: `/system`

**Middleware chain:** `allowIP(ADMIN_ALLOWED_IPS)` — no JWT auth required.

System routes are IP-whitelisted only (no `authenticate` middleware). This is intentional: system endpoints are for internal/infrastructure access.

---

### Company

Base path: `/system/company`
No scope middleware — system admin can access any company.

#### `GET /system/company`

List all companies with their roles. Supports pagination, sorting, and search.

**Query Parameters**

| Parameter   | Type      | Required | Default      | Description                              |
|-------------|-----------|----------|--------------|------------------------------------------|
| `page`      | `int`     | no       | —            | Page number (1-based). Omit for all rows. |
| `limit`     | `int`     | no       | `20`†        | Items per page (1–100). Requires `page`.  |
| `sortBy`    | `string`  | no       | `createdAt` | `name`, `createdAt`                     |
| `sortOrder` | `string`  | no       | `desc`       | `asc` or `desc`                          |
| `search`    | `string`  | no       | —            | Case-insensitive partial match on `name` |
| `isUse`     | `boolean` | no       | —            | Filter by active/inactive status (via role) |

† Default applies only when `page` is provided.

**Response** `200` — paginated (`page` provided)

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "uid": "...",
        "name": "...",
        "isUse": true,
        "userLimit": 0,
        "mediaLimit": 0,
        "pageLimit": 0,
        "createdAt": "...",
        "updatedAt": "..."
      }
    ],
    "total": 1,
    "page": 1,
    "limit": 20
  }
}
```

**Response** `200` — all rows (`page` omitted)

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "uid": "...",
        "name": "...",
        "isUse": true,
        "userLimit": 0,
        "mediaLimit": 0,
        "pageLimit": 0,
        "createdAt": "...",
        "updatedAt": "..."
      }
    ],
    "total": 1
  }
}
```

#### `GET /system/company/:uid`

Get a single company by UID.

#### `POST /system/company`

Create a company with role.

**Request Body**

| Field          | Type      | Required | Default | Validation          |
|----------------|-----------|----------|---------|---------------------|
| `name`         | `string`  | yes      | —       | `min(1).max(128)`   |
| `userLimit`    | `integer` | no       | `0`     | `int().min(0)`      |
| `mediaLimit`   | `integer` | no       | `0`     | `int().min(0)`      |
| `pageLimit`    | `integer` | no       | `0`     | `int().min(0)`      |
| `isUse`        | `boolean` | no       | `true`  | —                   |

**Response** `201`

#### `PATCH /system/company/:uid`

Update a company and its role.

**Request Body** (all optional)

| Field          | Type      | Validation          |
|----------------|-----------|---------------------|
| `name`         | `string`  | `min(1).max(128)`   |
| `isUse`        | `boolean` | —                   |
| `userLimit`    | `integer` | `int().min(0)`      |
| `mediaLimit`   | `integer` | `int().min(0)`      |
| `pageLimit`    | `integer` | `int().min(0)`      |

**Response** `200`

#### `DELETE /system/company/:uid`

Delete a company (cascades to role).

**Response** `204` (empty body)

---

### System Department

Base path: `/system/company/:companyUid/dept`
Middleware: `validateSystemCompanyScope`

`companyUid` comes from URL param (not JWT). Validated and set on `req.scopeCompany`.

CRUD identical to Admin Department — same schemas, same response shapes. List endpoint supports pagination with `page`, `limit`, `sortBy` (`sort`, `name`, `deptId`, `createdAt`), `sortOrder`, and `search` on `name`.

| Method   | Path                                              | Description          |
|----------|---------------------------------------------------|----------------------|
| `GET`    | `/system/company/:companyUid/dept`                | List departments     |
| `GET`    | `/system/company/:companyUid/dept/:uid`           | Get department       |
| `POST`   | `/system/company/:companyUid/dept`                | Create department    |
| `PATCH`  | `/system/company/:companyUid/dept/:uid`           | Update department    |
| `DELETE` | `/system/company/:companyUid/dept/:uid`           | Delete department    |

---

### System User

Base path: `/system/company/:companyUid/user`
Middleware: `validateSystemCompanyScope`

CRUD identical to Admin User — same schemas, same response shapes. List endpoint supports pagination with `page`, `limit`, `sortBy` (`name`, `loginId`, `createdAt`), `sortOrder`, `search` on `name`/`loginId`/`email`, `isUse` filter, and `role` filter (`"admin"` / `"planner"` / `"editor"`).

| Method   | Path                                              | Description          |
|----------|---------------------------------------------------|----------------------|
| `GET`    | `/system/company/:companyUid/user`                 | List users           |
| `GET`    | `/system/company/:companyUid/user/:uid`           | Get user             |
| `POST`   | `/system/company/:companyUid/user`                | Create user          |
| `PATCH`  | `/system/company/:companyUid/user/:uid`           | Update user          |
| `DELETE` | `/system/company/:companyUid/user/:uid`           | Delete user          |

---

### System Media

Base path: `/system/company/:companyUid/media`
Middleware: `validateSystemCompanyScope` (list/create), `validateSystemCompanyScope` + `validateSystemMediaScope` (single item)

CRUD identical to Admin Media — same schemas, same response shapes. List endpoint supports pagination with `page`, `limit`, `sortBy` (`mediaId`, `name`, `createdAt`), `sortOrder`, and `search` on `name`.

| Method   | Path                                                        | Description          |
|----------|-------------------------------------------------------------|----------------------|
| `GET`    | `/system/company/:companyUid/media`                          | List media           |
| `POST`   | `/system/company/:companyUid/media`                          | Create media         |
| `GET`    | `/system/company/:companyUid/media/:mediaUid`                | Get media            |
| `PATCH`  | `/system/company/:companyUid/media/:mediaUid`                | Update media         |
| `DELETE` | `/system/company/:companyUid/media/:mediaUid`                | Delete media         |

---

## Error Responses

All error responses follow a consistent envelope:

```json
{ "ok": false, "message": "Human-readable error description" }
```

When a machine-readable `code` is available:

```json
{ "ok": false, "message": "Human-readable error description", "code": "ERROR_CODE" }
```

### Error Codes

| Status | Code                  | Condition                                              |
|--------|-----------------------|--------------------------------------------------------|
| `400`  | —                     | Malformed request body or generic database error       |
| `400`  | `INVALID_STORAGE_TYPE` | Unsupported file type in `/storage/:type/:uid`         |
| `400`  | `INVALID_EXTENSION`  | Disallowed file extension (e.g. `.exe` for fonts)      |
| `401`  | `AUTH_REQUIRED`       | Missing, expired, or invalid Bearer token              |
| `403`  | `IP_NOT_ALLOWED`      | Client IP not in whitelist (direct response, not envelope) |
| `404`  | `NOT_FOUND`           | Resource not found or scope mismatch                   |
| `404`  | `FILE_NOT_FOUND`      | DB record exists but file missing from storage          |
| `422`  | —                     | Zod validation error (field details in `errors` object)|
| `422`  | `DUPLICATE`           | Unique constraint violation (e.g. duplicate name/code)  |
| `422`  | `DEPT_SCOPE_MISMATCH` | Dept does not belong to the authenticated company     |
| `500`  | `SCOPE_COMPANY_MISSING` | Company scope not resolved (middleware ordering issue) |
| `500`  | `SCOPE_MEDIA_MISSING`  | Media scope not resolved (system routes only — middleware ordering issue)  |
| `500`  | —                     | Internal server error (unhandled exceptions)           |

### 401 Unauthorized

Missing Bearer token (direct response from `authenticate` middleware):

```json
{ "ok": false, "message": "Unauthorized" }
```

Invalid or expired token (direct response from `authenticate` middleware):

```json
{ "ok": false, "message": "Invalid or expired token" }
```

Missing user context after authentication (thrown by `requireUser`):

```json
{ "ok": false, "message": "Authentication required", "code": "AUTH_REQUIRED" }
```

User account disabled — the user's `UserRole.isUse` is `false`:

```json
{ "ok": false, "message": "User account is disabled" }
```

Company account disabled — the user belongs to a media whose company's `CompanyRole.isUse` is `false`:

```json
{ "ok": false, "message": "Company account is disabled" }
```

> **See [`AUTH.md`](./AUTH.md#8-에러-처리) for the complete auth error reference and handling guide.**

### 403 Forbidden — IP not allowed

The IP filter middleware responds directly (not via the error envelope):

```json
{ "ok": false, "message": "IP not allowed", "ip": "1.2.3.4" }
```

### 404 Not Found

```json
{ "ok": false, "message": "Ad not found", "code": "NOT_FOUND" }
```

Returned when:
- A resource UID does not exist
- A resource UID exists but does not belong to the authenticated user's company

### 422 Validation Error (Zod)

```json
{
  "ok": false,
  "message": "Validation error",
  "errors": {
    "fieldName": ["Expected string, received number"]
  }
}
```

### 422 Duplicate / Business Rule Violation

```json
{ "ok": false, "message": "Duplicate value for: name", "code": "DUPLICATE" }
```

```json
{ "ok": false, "message": "Dept does not belong to this company", "code": "DEPT_SCOPE_MISMATCH" }
```

### 500 Internal Server Error

```json
{ "ok": false, "message": "Internal server error" }
```

Scope resolution errors (middleware ordering issues):

```json
{ "ok": false, "message": "Company scope not resolved", "code": "SCOPE_COMPANY_MISSING" }
```

```json
{ "ok": false, "message": "Media scope not resolved", "code": "SCOPE_MEDIA_MISSING" }
```

---

## Environment Variables

| Variable              | Description                                  | Default                  |
|-----------------------|----------------------------------------------|--------------------------|
| `PORT`                | Server port                                  | `3000`                   |
| `ADMIN_ALLOWED_IPS`   | Comma-separated IPs for admin/system routes  | `127.0.0.1,::1`         |
| `TRUST_PROXY`         | Express `trust proxy` setting (e.g. `1`, `true`, or loopback) | Not set (disabled) |

---

## Endpoint Summary Table

| #  | Method   | Path                                                        | Auth          | Scope           |
|----|----------|-------------------------------------------------------------|---------------|-----------------|
| 1  | `GET`    | `/ping`                                                     | None          | —               |
| 2  | `POST`   | `/auth/login`                                               | None          | —               |
| 3  | `POST`   | `/auth/refresh`                                             | None          | —               |
| 4  | `POST`   | `/auth/logout`                                              | None          | —               |
| 5  | `GET`    | `/auth/me`                                                  | Bearer token  | —               |
| 6  | `GET`    | `/admin/dept`                                              | IP + Bearer   | Company (JWT)   |
| 7  | `GET`    | `/admin/dept/:uid`                                         | IP + Bearer   | Company (JWT)   |
| 8  | `POST`   | `/admin/dept`                                              | IP + Bearer   | Company (JWT)   |
| 9  | `PATCH`  | `/admin/dept/:uid`                                         | IP + Bearer   | Company (JWT)   |
| 10 | `DELETE` | `/admin/dept/:uid`                                         | IP + Bearer   | Company (JWT)   |
| 11 | `GET`    | `/admin/user`                                              | IP + Bearer   | Company (JWT)   |
| 12 | `GET`    | `/admin/user/:uid`                                         | IP + Bearer   | Company (JWT)   |
| 13 | `POST`   | `/admin/user`                                              | IP + Bearer   | Company (JWT)   |
| 14 | `PATCH`  | `/admin/user/:uid`                                         | IP + Bearer   | Company (JWT)   |
| 15 | `DELETE` | `/admin/user/:uid`                                         | IP + Bearer   | Company (JWT)   |
| 16 | `GET`    | `/admin/media`                                             | IP + Bearer   | Company (JWT)   |
| 17 | `POST`   | `/admin/media`                                             | IP + Bearer   | Company (JWT)   |
| 18 | `GET`    | `/admin/media/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 19 | `PATCH`  | `/admin/media/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 20 | `DELETE` | `/admin/media/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 21 | `GET`    | `/admin/ad`                                                | IP + Bearer   | Company (JWT)   |
| 22 | `GET`    | `/admin/ad/:uid`                                            | IP + Bearer   | Company (JWT)   |
| 23 | `POST`   | `/admin/ad`                                                | IP + Bearer   | Company (JWT)   |
| 24 | `PATCH`  | `/admin/ad/:uid`                                            | IP + Bearer   | Company (JWT)   |
| 25 | `DELETE` | `/admin/ad/:uid`                                            | IP + Bearer   | Company (JWT)   |
| 26 | `GET`    | `/admin/ad-region`                                         | IP + Bearer   | Company (JWT)   |
| 27 | `GET`    | `/admin/ad-region/:uid`                                      | IP + Bearer   | Company (JWT)   |
| 28 | `POST`   | `/admin/ad-region`                                         | IP + Bearer   | Company (JWT)   |
| 29 | `PATCH`  | `/admin/ad-region/:uid`                                      | IP + Bearer   | Company (JWT)   |
| 30 | `DELETE` | `/admin/ad-region/:uid`                                      | IP + Bearer   | Company (JWT)   |
| 31 | `GET`    | `/admin/region`                                            | IP + Bearer   | Company (JWT)   |
| 32 | `GET`    | `/admin/region/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 33 | `POST`   | `/admin/region`                                            | IP + Bearer   | Company (JWT)   |
| 34 | `PATCH`  | `/admin/region/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 35 | `DELETE` | `/admin/region/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 36 | `GET`    | `/admin/page`                                              | IP + Bearer   | Company (JWT)   |
| 37 | `GET`    | `/admin/page/:uid`                                          | IP + Bearer   | Company (JWT)   |
| 38 | `POST`   | `/admin/page`                                              | IP + Bearer   | Company (JWT)   |
| 39 | `PATCH`  | `/admin/page/:uid`                                          | IP + Bearer   | Company (JWT)   |
| 40 | `DELETE` | `/admin/page/:uid`                                          | IP + Bearer   | Company (JWT)   |
| 41 | `GET`    | `/admin/edition`                                            | IP + Bearer   | Company (JWT)   |
| 42 | `GET`    | `/admin/edition/:uid`                                       | IP + Bearer   | Company (JWT)   |
| 43 | `POST`   | `/admin/edition`                                            | IP + Bearer   | Company (JWT)   |
| 44 | `PATCH`  | `/admin/edition/:uid`                                       | IP + Bearer   | Company (JWT)   |
| 45 | `DELETE` | `/admin/edition/:uid`                                       | IP + Bearer   | Company (JWT)   |
| 46 | `GET`    | `/admin/section`                                           | IP + Bearer   | Company (JWT)   |
| 47 | `GET`    | `/admin/section/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 48 | `POST`   | `/admin/section`                                            | IP + Bearer   | Company (JWT)   |
| 49 | `PATCH`  | `/admin/section/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 50 | `DELETE` | `/admin/section/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 51 | `GET`    | `/admin/page-struct`                                        | IP + Bearer   | Company (JWT)   |
| 52 | `GET`    | `/admin/page-struct/:uid`                                    | IP + Bearer   | Company (JWT)   |
| 53 | `POST`   | `/admin/page-struct`                                        | IP + Bearer   | Company (JWT)   |
| 54 | `PATCH`  | `/admin/page-struct/:uid`                                    | IP + Bearer   | Company (JWT)   |
| 55 | `DELETE` | `/admin/page-struct/:uid`                                    | IP + Bearer   | Company (JWT)   |
| 56 | `GET`    | `/admin/holiday`                                             | IP + Bearer   | Company (JWT)   |
| 57 | `GET`    | `/admin/holiday/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 58 | `POST`   | `/admin/holiday`                                             | IP + Bearer   | Company (JWT)   |
| 59 | `PATCH`  | `/admin/holiday/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 60 | `DELETE` | `/admin/holiday/:uid`                                        | IP + Bearer   | Company (JWT)   |
| 61 | `GET`    | `/admin/font-info`                                           | IP + Bearer   | Company (JWT)   |
| 62 | `GET`    | `/admin/font-info/:uid`                                      | IP + Bearer   | Company (JWT)   |
| 63 | `POST`   | `/admin/font-info`                                           | IP + Bearer   | Company (JWT)   |
| 64 | `PATCH`  | `/admin/font-info/:uid`                                      | IP + Bearer   | Company (JWT)   |
| 65 | `DELETE` | `/admin/font-info/:uid`                                      | IP + Bearer   | Company (JWT)   |
| 66 | `GET`    | `/admin/color-info`                                          | IP + Bearer   | Company (JWT)   |
| 67 | `GET`    | `/admin/color-info/:uid`                                     | IP + Bearer   | Company (JWT)   |
| 68 | `POST`   | `/admin/color-info`                                          | IP + Bearer   | Company (JWT)   |
| 69 | `PATCH`  | `/admin/color-info/:uid`                                     | IP + Bearer   | Company (JWT)   |
| 70 | `DELETE` | `/admin/color-info/:uid`                                     | IP + Bearer   | Company (JWT)   |
| 71 | `GET`    | `/storage/:type/:uid`                                         | Bearer token  | Company (JWT)   |
| 72 | `GET`    | `/system/company`                                            | IP only       | —               |
| 73 | `GET`    | `/system/company/:uid`                                      | IP only       | —               |
| 74 | `POST`   | `/system/company`                                           | IP only       | —               |
| 75 | `PATCH`  | `/system/company/:uid`                                      | IP only       | —               |
| 76 | `DELETE` | `/system/company/:uid`                                      | IP only       | —               |
| 77 | `GET`    | `/system/company/:companyUid/dept`                          | IP only       | Company (param) |
| 78 | `GET`    | `/system/company/:companyUid/dept/:uid`                      | IP only       | Company (param) |
| 79 | `POST`   | `/system/company/:companyUid/dept`                           | IP only       | Company (param) |
| 80 | `PATCH`  | `/system/company/:companyUid/dept/:uid`                      | IP only       | Company (param) |
| 81 | `DELETE` | `/system/company/:companyUid/dept/:uid`                      | IP only       | Company (param) |
| 82 | `GET`    | `/system/company/:companyUid/user`                           | IP only       | Company (param) |
| 83 | `GET`    | `/system/company/:companyUid/user/:uid`                      | IP only       | Company (param) |
| 84 | `POST`   | `/system/company/:companyUid/user`                            | IP only       | Company (param) |
| 85 | `PATCH`  | `/system/company/:companyUid/user/:uid`                      | IP only       | Company (param) |
| 86 | `DELETE` | `/system/company/:companyUid/user/:uid`                      | IP only       | Company (param) |
| 87 | `GET`    | `/system/company/:companyUid/media`                           | IP only       | Company (param) |
| 88 | `POST`   | `/system/company/:companyUid/media`                           | IP only       | Company (param) |
| 89 | `GET`    | `/system/company/:companyUid/media/:mediaUid`                 | IP only       | Company+Media   |
| 90 | `PATCH`  | `/system/company/:companyUid/media/:mediaUid`                 | IP only       | Company+Media   |
| 91 | `DELETE` | `/system/company/:companyUid/media/:mediaUid`                 | IP only       | Company+Media   |
| 92 | `GET`    | `/code/dept`                                                  | Bearer token  | Company (JWT)   |
| 93 | `GET`    | `/code/dept/:uid`                                             | Bearer token  | Company (JWT)   |
| 94 | `GET`    | `/code/user`                                                  | Bearer token  | Company (JWT)   |
| 95 | `GET`    | `/code/user/:uid`                                             | Bearer token  | Company (JWT)   |
| 96 | `GET`    | `/code/media`                                                 | Bearer token  | Company (JWT)   |
| 97 | `GET`    | `/code/media/:uid`                                            | Bearer token  | Company (JWT)   |
| 98 | `GET`    | `/code/ad`                                                    | Bearer token  | Company (JWT)   |
| 99 | `GET`    | `/code/ad/:uid`                                               | Bearer token  | Company (JWT)   |
| 100 | `GET`   | `/code/ad-region`                                             | Bearer token  | Company (JWT)   |
| 101 | `GET`   | `/code/ad-region/:uid`                                        | Bearer token  | Company (JWT)   |
| 102 | `GET`   | `/code/region`                                                | Bearer token  | Company (JWT)   |
| 103 | `GET`   | `/code/region/:uid`                                           | Bearer token  | Company (JWT)   |
| 104 | `GET`   | `/code/page`                                                  | Bearer token  | Company (JWT)   |
| 105 | `GET`   | `/code/page/:uid`                                             | Bearer token  | Company (JWT)   |
| 106 | `GET`   | `/code/edition`                                               | Bearer token  | Company (JWT)   |
| 107 | `GET`   | `/code/edition/:uid`                                          | Bearer token  | Company (JWT)   |
| 108 | `GET`   | `/code/section`                                               | Bearer token  | Company (JWT)   |
| 109 | `GET`   | `/code/section/:uid`                                          | Bearer token  | Company (JWT)   |
| 110 | `GET`   | `/code/page-struct`                                           | Bearer token  | Company (JWT)   |
| 111 | `GET`   | `/code/page-struct/:uid`                                      | Bearer token  | Company (JWT)   |
| 112 | `GET`   | `/code/holiday`                                               | Bearer token  | Company (JWT)   |
| 113 | `GET`   | `/code/holiday/:uid`                                          | Bearer token  | Company (JWT)   |
| 114 | `GET`   | `/code/font-info`                                             | Bearer token  | Company (JWT)   |
| 115 | `GET`   | `/code/font-info/:uid`                                        | Bearer token  | Company (JWT)   |
| 116 | `GET`   | `/code/color-info`                                            | Bearer token  | Company (JWT)   |
| 117 | `GET`   | `/code/color-info/:uid`                                       | Bearer token  | Company (JWT)   |
