# ENDPOINT.md — paper-gen API

Auto-generated reference of all HTTP endpoints, request/response shapes, and middleware chains.
**Source implementation takes priority.** If this doc conflicts with code, the code is correct.

---

## Overview

| Property   | Value              |
|------------|--------------------|
| Framework  | Express 4          |
| Base URL   | `http://localhost:3000` |
| Auth       | JWT Bearer token   |
| IP Filter  | `allowIP` middleware on `/admin` and `/system` routes |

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
| `mediaUid`   | `uuid` | Media UID — resolved to `req.scopeMedia` by middleware |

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

| Endpoint           | `sortBy` values                    | Default `sortBy` / `sortOrder` | Searchable fields        |
|--------------------|------------------------------------|---------------------------------|--------------------------|
| Company            | `name`, `createdAt`               | `createdAt` desc               | `name`                   | `isUse` (via role)       |
| Department         | `sort`, `name`, `deptId`, `createdAt` | `sort` asc                 | `name`                   | `isUse`                  |
| User               | `name`, `loginId`, `createdAt`    | `createdAt` desc               | `name`, `loginId`, `email` | `isUse`               |
| Media              | `mediaId`, `name`, `createdAt`    | `mediaId` asc                   | `name`                   | `isUse`                  |
| Ad                 | `sort`, `name`, `createdAt`        | `sort` asc                     | `name`                   |
| Ad Region          | `sort`, `name`, `code`             | `sort` asc                     | `name`, `code`           |
| Region             | `sort`, `name`, `code`             | `sort` asc                     | `name`, `code`           |
| Page               | `sort`, `name`                     | `sort` asc                     | `name`                   |
| Edition            | `sort`, `name`, `id`               | `sort` asc                     | `name`                   |
| Section            | `sort`, `name`, `code`             | `sort` asc                     | `name`, `code`           |
| Page Struct        | `sort`, `name`                     | `sort` asc                     | `name`                   |
| Holiday            | `year`, `month`, `day`, `name`    | `year` asc                     | `name`                   |

### Middleware Quick Reference

| Middleware                      | Scope  | Purpose                                                |
|---------------------------------|--------|--------------------------------------------------------|
| `authenticate`                  | Auth   | Validates Bearer token, sets `req.user`                |
| `requireCompanyScope`           | Admin  | Ensures `req.user.companyUid` exists (403 if missing)  |
| `validateMediaScope`            | Admin  | Validates `:mediaUid` param, checks company ownership, sets `req.scopeMedia` |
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

No IP filter. `authenticate` middleware only on `/me`.

> **See [`AUTH.md`](./AUTH.md) for the complete authentication guide** — token mechanism, refresh flow, activation checks, sequence diagrams, and integration examples.

### Activation Checks

All three auth endpoints that issue or verify tokens enforce activation checks:

| Check                          | Condition                                       | Error Message                | HTTP Status |
|--------------------------------|-------------------------------------------------|------------------------------|-------------|
| User disabled                  | `UserRole.isUse === false`                      | `"User account is disabled"` | `401`       |
| Company disabled               | `UserRole.mediaUid !== null` AND `CompanyRole.isUse === false` | `"Company account is disabled"` | `401` |

These checks run in `login`, `refresh`, and `verifyAccessToken` (every API request). A user or company deactivated mid-session will be blocked immediately — existing tokens are not sufficient.

### `POST /auth/login`

Authenticate a user and receive a token pair.

Activation checks are applied **before** tokens are issued. If the user's account is disabled or the user's company is disabled, the request is rejected with `401`.

**Request Body**

| Field      | Type     | Required | Validation          |
|------------|----------|----------|---------------------|
| `loginId`  | `string` | yes      | `min(1)`            |
| `password` | `string` | yes      | `min(1)`            |

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "accessToken": "...",
    "refreshToken": "..."
  }
}
```

**Error** `401` — Invalid credentials, user account disabled, or company account disabled.

### `POST /auth/refresh`

Exchange a valid refresh token for a new token pair (Refresh Token Rotation). The old refresh token is immediately invalidated, and a new `accessToken` + `refreshToken` pair is returned. The client **must** store and use the new refresh token for subsequent refreshes — the old one is no longer valid.

Activation checks are applied **before** new tokens are issued. If the user or company has been disabled since the refresh token was issued, the request is rejected with `401`.

**Request Body**

| Field          | Type     | Required | Validation |
|----------------|----------|----------|------------|
| `refreshToken` | `string` | yes      | `min(1)`   |

**Response** `200`

```json
{
  "ok": true,
  "data": {
    "accessToken": "...",
    "refreshToken": "..."
  }
}
```

**Error** `401` — Invalid/expired refresh token, user account disabled, or company account disabled.

### `POST /auth/logout`

Invalidate a refresh token.

**Request Body**

| Field          | Type     | Required | Validation |
|----------------|----------|----------|------------|
| `refreshToken` | `string` | yes      | `min(1)`   |

**Response** `204` (empty body)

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
Middleware: `authenticate` → `requireCompanyScope` (list/create) or `validateMediaScope` (single item)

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
| `serverJobTime` | `date`    | no       | —       | `coerce.date().nullable()` |
| `isUse`         | `boolean` | no       | `true`  | —                      |

**Response** `201`

#### `GET /admin/media/:mediaUid`

Get a single media. The `:mediaUid` is validated by `validateMediaScope` middleware.

Response includes `companyName` alongside `companyUid`.

#### `PATCH /admin/media/:mediaUid`

Update a media.

**Request Body** (all optional)

| Field           | Type      | Validation             |
|-----------------|-----------|------------------------|
| `name`          | `string`  | `min(1).max(128)`      |
| `pressNum`      | `integer` | `int().min(0)`         |
| `serverJobTime` | `date`    | `coerce.date().nullable()` |
| `isUse`         | `boolean` | —                      |

**Response** `200`

#### `DELETE /admin/media/:mediaUid`

Delete a media.

**Response** `204` (empty body)

---

### Media Sub-Resources

All media sub-resources follow the same pattern:
- Base path: `/admin/media/:mediaUid/{sub-resource}`
- Middleware: `authenticate` → `validateMediaScope`
- Scope: `mediaUid` validated and `req.scopeMedia` set by middleware
- CRUD: GET list (paginated), GET by uid, POST create, PATCH update, DELETE
- All GET list endpoints support `page`, `limit`, `sortBy`, `sortOrder`, and `search` query parameters. When `page` is omitted, all matching rows are returned; when `page` is provided, `limit` defaults to 20.

> **Response shape:** All media sub-resources include these derived fields from their parent media and company:
> - `companyUid` — the company UID the media belongs to
> - `companyName` — the company name
> - `mediaName` — the media name
>
> For Holiday, these fields are `string | null` (since `mediaUid` is nullable).

---

### Ad

Base path: `/admin/media/:mediaUid/ad`

#### `POST /admin/media/:mediaUid/ad` — Create

| Field          | Type      | Required | Default | Validation           |
|----------------|-----------|----------|---------|----------------------|
| `name`         | `string`  | yes      | —       | `min(1).max(128)`   |
| `description`  | `string`  | no       | —       | `max(4096)`         |
| `height`       | `integer` | yes      | —       | `int().positive()`  |
| `width`        | `integer` | yes      | —       | `int().positive()`  |
| `isUse`        | `boolean` | no       | `true`  | —                    |
| `sort`         | `integer` | no       | `0`     | `int()`              |

#### `PATCH /admin/media/:mediaUid/ad/:uid` — Update (all optional)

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

Base path: `/admin/media/:mediaUid/ad-region`

#### `POST` — Create

| Field   | Type      | Required | Default | Validation          |
|---------|-----------|----------|---------|---------------------|
| `code`  | `string`  | yes      | —       | `min(1).max(2)`     |
| `name`  | `string`  | yes      | —       | `min(1).max(128)`   |
| `isUse` | `boolean` | no       | `true`  | —                   |
| `sort`  | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Region

Base path: `/admin/media/:mediaUid/region`

#### `POST` — Create

| Field   | Type      | Required | Default | Validation          |
|---------|-----------|----------|---------|---------------------|
| `code`  | `string`  | yes      | —       | `min(1).max(2)`     |
| `name`  | `string`  | yes      | —       | `min(1).max(128)`   |
| `isUse` | `boolean` | no       | `true`  | —                   |
| `sort`  | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Page

Base path: `/admin/media/:mediaUid/page`

#### `POST` — Create

| Field   | Type      | Required | Default | Validation          |
|---------|-----------|----------|---------|---------------------|
| `name`  | `string`  | yes      | —       | `min(1).max(128)`  |
| `isUse` | `boolean` | no       | `true`  | —                   |
| `sort`  | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Edition

Base path: `/admin/media/:mediaUid/edition`

#### `POST` — Create

| Field   | Type      | Required | Default | Validation          |
|---------|-----------|----------|---------|---------------------|
| `id`    | `integer` | yes      | —       | `int()`             |
| `name`  | `string`  | yes      | —       | `min(1).max(128)`  |
| `isUse` | `boolean` | no       | `true`  | —                   |
| `sort`  | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Section

Base path: `/admin/media/:mediaUid/section`

#### `POST` — Create

| Field   | Type      | Required | Default | Validation          |
|---------|-----------|----------|---------|---------------------|
| `code`  | `string`  | yes      | —       | `min(1).max(2)`    |
| `name`  | `string`  | yes      | —       | `min(1).max(128)`  |
| `isUse` | `boolean` | no       | `true`  | —                   |
| `sort`  | `integer` | no       | `0`     | `int()`             |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation          |
|---------|-----------|---------------------|
| `name`  | `string`  | `min(1).max(128)`  |
| `isUse` | `boolean` | —                   |
| `sort`  | `integer` | `int()`             |

---

### Page Struct

Base path: `/admin/media/:mediaUid/page-struct`

#### `POST` — Create

| Field          | Type      | Required | Default | Validation          |
|----------------|-----------|----------|---------|---------------------|
| `name`         | `string`  | yes      | —       | `min(1).max(128)`  |
| `paddingTop`   | `integer` | yes      | —       | `int()`            |
| `paddingBottom` | `integer` | yes      | —       | `int()`            |
| `paddingLeft`  | `integer` | yes      | —       | `int()`            |
| `paddingRight` | `integer` | yes      | —       | `int()`            |
| `height`       | `integer` | yes      | —       | `int()`            |
| `width`        | `integer` | yes      | —       | `int()`            |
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
| `isUse`         | `boolean` | —          |
| `sort`          | `integer` | `int()`    |

---

### Holiday

Base path: `/admin/media/:mediaUid/holiday`

#### `POST` — Create

| Field   | Type      | Required | Default | Validation              |
|---------|-----------|----------|---------|-------------------------|
| `name`  | `string`  | yes      | —       | `min(1).max(128)`      |
| `year`  | `integer` | yes      | —       | `int()`                 |
| `month` | `integer` | yes      | —       | `int().min(1).max(12)`  |
| `day`   | `integer` | yes      | —       | `int().min(1).max(31)`  |

#### `PATCH` — Update (all optional)

| Field   | Type      | Validation              |
|---------|-----------|-------------------------|
| `name`  | `string`  | `min(1).max(128)`      |
| `year`  | `integer` | `int()`                 |
| `month` | `integer` | `int().min(1).max(12)`  |
| `day`   | `integer` | `int().min(1).max(31)`  |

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
| `401`  | `AUTH_REQUIRED`       | Missing, expired, or invalid Bearer token              |
| `403`  | `IP_NOT_ALLOWED`      | Client IP not in whitelist (direct response, not envelope) |
| `404`  | `NOT_FOUND`           | Resource not found or scope mismatch                   |
| `422`  | —                     | Zod validation error (field details in `errors` object)|
| `422`  | `DUPLICATE`           | Unique constraint violation (e.g. duplicate name/code)  |
| `422`  | `DEPT_SCOPE_MISMATCH` | Dept does not belong to the authenticated company     |
| `500`  | `SCOPE_COMPANY_MISSING` | Company scope not resolved (middleware ordering issue) |
| `500`  | `SCOPE_MEDIA_MISSING`  | Media scope not resolved (middleware ordering issue)  |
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
- A sub-resource UID exists but does not belong to the scoped parent (scope mismatch)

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
| 18 | `GET`    | `/admin/media/:mediaUid`                                   | IP + Bearer   | Media (param)   |
| 19 | `PATCH`  | `/admin/media/:mediaUid`                                   | IP + Bearer   | Media (param)   |
| 20 | `DELETE` | `/admin/media/:mediaUid`                                   | IP + Bearer   | Media (param)   |
| 21 | `GET`    | `/admin/media/:mediaUid/ad`                               | IP + Bearer   | Media (param)   |
| 22 | `GET`    | `/admin/media/:mediaUid/ad/:uid`                           | IP + Bearer   | Media (param)   |
| 23 | `POST`   | `/admin/media/:mediaUid/ad`                                | IP + Bearer   | Media (param)   |
| 24 | `PATCH`  | `/admin/media/:mediaUid/ad/:uid`                           | IP + Bearer   | Media (param)   |
| 25 | `DELETE` | `/admin/media/:mediaUid/ad/:uid`                           | IP + Bearer   | Media (param)   |
| 26 | `GET`    | `/admin/media/:mediaUid/ad-region`                         | IP + Bearer   | Media (param)   |
| 27 | `GET`    | `/admin/media/:mediaUid/ad-region/:uid`                     | IP + Bearer   | Media (param)   |
| 28 | `POST`   | `/admin/media/:mediaUid/ad-region`                          | IP + Bearer   | Media (param)   |
| 29 | `PATCH`  | `/admin/media/:mediaUid/ad-region/:uid`                     | IP + Bearer   | Media (param)   |
| 30 | `DELETE` | `/admin/media/:mediaUid/ad-region/:uid`                     | IP + Bearer   | Media (param)   |
| 31 | `GET`    | `/admin/media/:mediaUid/region`                             | IP + Bearer   | Media (param)   |
| 32 | `GET`    | `/admin/media/:mediaUid/region/:uid`                        | IP + Bearer   | Media (param)   |
| 33 | `POST`   | `/admin/media/:mediaUid/region`                             | IP + Bearer   | Media (param)   |
| 34 | `PATCH`  | `/admin/media/:mediaUid/region/:uid`                        | IP + Bearer   | Media (param)   |
| 35 | `DELETE` | `/admin/media/:mediaUid/region/:uid`                        | IP + Bearer   | Media (param)   |
| 36 | `GET`    | `/admin/media/:mediaUid/page`                               | IP + Bearer   | Media (param)   |
| 37 | `GET`    | `/admin/media/:mediaUid/page/:uid`                          | IP + Bearer   | Media (param)   |
| 38 | `POST`   | `/admin/media/:mediaUid/page`                               | IP + Bearer   | Media (param)   |
| 39 | `PATCH`  | `/admin/media/:mediaUid/page/:uid`                          | IP + Bearer   | Media (param)   |
| 40 | `DELETE` | `/admin/media/:mediaUid/page/:uid`                          | IP + Bearer   | Media (param)   |
| 41 | `GET`    | `/admin/media/:mediaUid/edition`                            | IP + Bearer   | Media (param)   |
| 42 | `GET`    | `/admin/media/:mediaUid/edition/:uid`                       | IP + Bearer   | Media (param)   |
| 43 | `POST`   | `/admin/media/:mediaUid/edition`                            | IP + Bearer   | Media (param)   |
| 44 | `PATCH`  | `/admin/media/:mediaUid/edition/:uid`                       | IP + Bearer   | Media (param)   |
| 45 | `DELETE` | `/admin/media/:mediaUid/edition/:uid`                       | IP + Bearer   | Media (param)   |
| 46 | `GET`    | `/admin/media/:mediaUid/section`                            | IP + Bearer   | Media (param)   |
| 47 | `GET`    | `/admin/media/:mediaUid/section/:uid`                       | IP + Bearer   | Media (param)   |
| 48 | `POST`   | `/admin/media/:mediaUid/section`                            | IP + Bearer   | Media (param)   |
| 49 | `PATCH`  | `/admin/media/:mediaUid/section/:uid`                       | IP + Bearer   | Media (param)   |
| 50 | `DELETE` | `/admin/media/:mediaUid/section/:uid`                       | IP + Bearer   | Media (param)   |
| 51 | `GET`    | `/admin/media/:mediaUid/page-struct`                        | IP + Bearer   | Media (param)   |
| 52 | `GET`    | `/admin/media/:mediaUid/page-struct/:uid`                   | IP + Bearer   | Media (param)   |
| 53 | `POST`   | `/admin/media/:mediaUid/page-struct`                        | IP + Bearer   | Media (param)   |
| 54 | `PATCH`  | `/admin/media/:mediaUid/page-struct/:uid`                   | IP + Bearer   | Media (param)   |
| 55 | `DELETE` | `/admin/media/:mediaUid/page-struct/:uid`                   | IP + Bearer   | Media (param)   |
| 56 | `GET`    | `/admin/media/:mediaUid/holiday`                             | IP + Bearer   | Media (param)   |
| 57 | `GET`    | `/admin/media/:mediaUid/holiday/:uid`                        | IP + Bearer   | Media (param)   |
| 58 | `POST`   | `/admin/media/:mediaUid/holiday`                             | IP + Bearer   | Media (param)   |
| 59 | `PATCH`  | `/admin/media/:mediaUid/holiday/:uid`                        | IP + Bearer   | Media (param)   |
| 60 | `DELETE` | `/admin/media/:mediaUid/holiday/:uid`                        | IP + Bearer   | Media (param)   |
| 61 | `GET`    | `/system/company`                                           | IP only       | —               |
| 62 | `GET`    | `/system/company/:uid`                                      | IP only       | —               |
| 63 | `POST`   | `/system/company`                                           | IP only       | —               |
| 64 | `PATCH`  | `/system/company/:uid`                                      | IP only       | —               |
| 65 | `DELETE` | `/system/company/:uid`                                      | IP only       | —               |
| 66 | `GET`    | `/system/company/:companyUid/dept`                          | IP only       | Company (param) |
| 67 | `GET`    | `/system/company/:companyUid/dept/:uid`                      | IP only       | Company (param) |
| 68 | `POST`   | `/system/company/:companyUid/dept`                           | IP only       | Company (param) |
| 69 | `PATCH`  | `/system/company/:companyUid/dept/:uid`                      | IP only       | Company (param) |
| 70 | `DELETE` | `/system/company/:companyUid/dept/:uid`                      | IP only       | Company (param) |
| 71 | `GET`    | `/system/company/:companyUid/user`                           | IP only       | Company (param) |
| 72 | `GET`    | `/system/company/:companyUid/user/:uid`                      | IP only       | Company (param) |
| 73 | `POST`   | `/system/company/:companyUid/user`                            | IP only       | Company (param) |
| 74 | `PATCH`  | `/system/company/:companyUid/user/:uid`                      | IP only       | Company (param) |
| 75 | `DELETE` | `/system/company/:companyUid/user/:uid`                      | IP only       | Company (param) |
| 76 | `GET`    | `/system/company/:companyUid/media`                           | IP only       | Company (param) |
| 77 | `POST`   | `/system/company/:companyUid/media`                           | IP only       | Company (param) |
| 78 | `GET`    | `/system/company/:companyUid/media/:mediaUid`                 | IP only       | Company+Media   |
| 79 | `PATCH`  | `/system/company/:companyUid/media/:mediaUid`                 | IP only       | Company+Media   |
| 80 | `DELETE` | `/system/company/:companyUid/media/:mediaUid`                 | IP only       | Company+Media   |