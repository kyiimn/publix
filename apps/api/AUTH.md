# AUTH.md — publix API Authentication Guide

This document provides everything a developer needs to implement authentication using the API's auth module.

> **Source implementation takes priority.** This document was written based on the source code in `src/modules/auth/`. If the docs and the code conflict, the code wins.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Token Mechanism](#2-token-mechanism)
3. [JWT Payload Structure](#3-jwt-payload-structure)
4. [Authentication Flow](#4-authentication-flow)
5. [Activation Checks](#5-activation-checks)
6. [API Endpoint Details](#6-api-endpoint-details)
7. [Client Integration Guide](#7-client-integration-guide)
8. [Error Handling](#8-error-handling)
9. [Environment Variables](#9-environment-variables)
10. [Security Considerations](#10-security-considerations)
11. [Appendix: Type Definitions](#appendix-type-definitions)

---

## 1. Architecture Overview

### Module Structure

```
auth/
├── auth.types.ts              # AuthUserEntity, TokenPair type definitions
├── auth.service.ts            # Core auth logic (login, refresh, logout, verifyAccessToken, changePassword, releaseAllLocks)
├── auth.controller.ts         # HTTP request/response adapter (incl. cookie set/delete, audit logging)
├── auth.middleware.ts         # authenticate middleware (cookie-based + auto Refresh Rotation, in-flight dedup + grace cache)
├── auth.route.ts              # Express router + DI assembly
├── auth-codes.ts              # Machine-readable error codes
├── cookie-options.ts          # ACCESS_COOKIE_OPTIONS, REFRESH_COOKIE_OPTIONS
└── express.d.ts               # Express Request.user / scopeCompany / scopeMedia / requestId type extensions
```

### Dependency Direction

```
Route → Controller → Service → (Prisma + jose + bcrypt)
                 ↓
   authenticate middleware (uses Service)
                 ↓
   LogService (audit log — records login/logout/changePassword/releaseAllLocks)
```

`auth.route.ts` creates a single `AuthService` instance and injects it into `AuthController` and `createAuthenticate`. The resulting `authenticate` middleware is imported and used by every other module router (including `/storage`).

### Data Model Relationships

```
┌─────────────┐       ┌─────────────┐       ┌─────────────┐
│ CompanyInfo  │1─────*│ DeptInfo    │1─────*│ UserInfo    │
│              │       │             │       │  (loginId)  │
│              │       │  companyUid │       │  (password) │
└──────┬───────┘       └─────────────┘       └──────┬──────┘
       │                                            │
       │1                                           │1
       │                                            │
*──────┴───────┐                            ┌──────┴──────┐
│ CompanyRole  │                            │  UserRole   │
│  (isUse)     │                            │  (isUse)    │
│  companyUid  │                            │  mediaUid?  │
│  @@unique    │                            │  isAdmin    │
└──────────────┘                            │  isPlanner  │
        │1                                   │  isEditor   │
        │                                    │  isAd       │
        │1                                   │  isPrintControl │
┌──────┴───────┐                            │  userUid    │
│ MediaInfo    │*────────────────────────────│  @@unique  │
│  (companyUid)│                            └──────┬──────┘
└──────────────┘                                   │
                                                   │1
                                            ┌──────┴──────┐
                                            │  UserToken   │
                                            │  (refreshToken) │
                                            │  (expiresAt) │
                                            │  (userUid)   │
                                            └─────────────┘
```

Key relationships:
- `UserInfo` → `DeptInfo` → `CompanyInfo` (the user's company)
- `UserRole` → `MediaInfo` → `CompanyInfo` → `CompanyRole` (the company of the user's media)
- `CompanyRole.isUse`: the company's activation state (1:1 relation, `@@unique([companyUid])`)
- `UserRole.isUse`: the user's activation state
- `UserRole.mediaUid`: `null` means no media assigned, non-null means media assigned
- `UserToken.refreshToken`: the issued refresh token (stored in DB, `@unique`)
- `UserToken.sessionId`: the session ID of that token pair (compared against the access token `sid` claim)

---

## 2. Token Mechanism

### Dual Token System (Cookie-Based)

**Important:** This API sends both tokens via **HttpOnly cookies**, not a Bearer header. The `Authorization` header is not used.

| Item             | Access Token                                | Refresh Token                              |
|------------------|---------------------------------------------|--------------------------------------------|
| **Format**       | JWT (HS256)                                 | JWT (HS256)                                |
| **Purpose**      | API request authentication                  | Automatic Access Token renewal (Refresh Rotation)  |
| **Transport**    | HttpOnly cookie (`access_token`, `path=/`)     | HttpOnly cookie (`refresh_token`, `path=/`)   |
| **Expiry**       | `JWT_ACCESS_EXPIRE` (default 3600s = 1 hour)   | `JWT_REFRESH_EXPIRE` (default 1209600s = 14 days) |
| **Cookie persistence** | Session cookie (no `maxAge`, deleted on browser close) | Persistent cookie (`maxAge` = `JWT_REFRESH_EXPIRE * 1000`ms) |
| **Storage**      | HttpOnly cookie (inaccessible to JS)        | HttpOnly cookie (inaccessible to JS)       |
| **Revocable**    | No (valid until expiry; activation/session checks run on every request) | Yes (immediately invalidated by DB deletion) + Rotation (a new pair is issued on use, old token invalidated) |
| **XSS safe**     | HttpOnly → inaccessible to JS               | HttpOnly → inaccessible to JS              |
| **CSRF safe**    | `sameSite=lax` → cross-site requests blocked | `sameSite=lax` → cross-site requests blocked |

### Cookie Options (Exact Values)

```typescript
// REFRESH_COOKIE_OPTIONS (cookie-options.ts)
{
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",  // IS_PRODUCTION
  sameSite: "lax",
  path: "/",
  maxAge: Number(process.env.JWT_REFRESH_EXPIRE ?? 1209600) * 1000,  // ms
}

// ACCESS_COOKIE_OPTIONS (cookie-options.ts)
{
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",  // IS_PRODUCTION
  sameSite: "lax",
  path: "/",
  // no maxAge → session cookie (deleted on browser close)
}
```

> **Why `path: "/"`:** In environments where the frontend sits behind a reverse proxy such as Vite/nginx that strips the `/api` prefix before forwarding to the API, cookies are sent on every path so they are delivered correctly.

### Token Lifecycle

```
                    Login success
                        │
                        ▼
              ┌─────────────────────────────┐
              │  Delete all existing tokens │
              │  (single-session policy)      │
              ├──────────────────────────────┤
              │  Issue new sessionId         │
              │  Issue Access Token (with sid) │
              │  Issue Refresh Token (with sid)│
              │  + Store Refresh in DB       │
              ├──────────────────────────────┤
              │  Set-Cookie: access_token    │
              │    (HttpOnly, path=/, session)   │
              │  Set-Cookie: refresh_token   │
              │    (HttpOnly, path=/, persistent)   │
              └────────┬─────────────────────┘
                       │
              ┌────────▼────────┐
              │  Perform API request   │◄──────────────────────────┐
              │  (cookies sent automatically) │                            │
              └────────┬────────┘                            │
                       │                                     │
              ┌────────▼────────┐                            │
              │  authenticate    │                            │
              │  middleware      │                            │
              └────────┬────────┘                            │
                       │                                     │
             ┌──────────┴──────────┐                         │
             │                     │                         │
        access_token            expired/invalid             │
        validity check            │                         │
             │                     ▼                         │
             │       ┌──────────────────────────┐           │
             │       │  Check refresh_token cookie  │           │
             │       │  → authService.refresh()  │           │
             │       └────────┬─────────────────┘           │
             │                  │                            │
             │       ┌────────▼─────────────────┐            │
             │       │  Delete old tokens (Rotation)  │            │
             │       │  Issue new Access + Refresh   │            │
             │       │  (re-verify activation)      │            │
             │       ├──────────────────────────┤            │
             │       │  Set-Cookie: access_token │            │
             │       │  Set-Cookie: refresh_token│            │
             │       └────────┬─────────────────┘            │
             │                  │                            │
             └──────────┬───────┘                            │
                        │                                    │
              ┌────────▼────────┐                            │
              │  sid session check   │                            │
              │  (token.sid === │                            │
              │  UserToken.     │                            │
              │  sessionId)     │                            │
              └────────┬────────┘                            │
                       │ mismatch → 401 SESSION_REVOKED        │
              ┌────────▼────────┐                            │
              │  Set req.user   │──────────────────────────┘
              │  next()          │
              └─────────────────┘

Both fail:
  ┌──────────────────────────┐
  │  clearCookie: access_token │
  │  clearCookie: refresh_token│
  │  401 UNAUTHORIZED         │
  └──────────────────────────┘

Logout:
  ┌──────────────────────────────┐
  │  POST /auth/logout            │──► Read refreshToken from cookie (fallback: body)
  │  credentials: include         │──► Extract userUid from access_token (best-effort)
  │                               │──► Delete Refresh Token from DB
  │                               │──► releaseAllLocks(userUid) — unlock 5 tables
  │                               │──► Audit log: LOGOUT + LOCK_RELEASE_ALL (per released lock)
  │                               │──► clearCookie: access_token (path=/)
  │                               │──► clearCookie: refresh_token (path=/)
  │                               │──► 204 No Content
  └──────────────────────────────┘

Password change:
  ┌──────────────────────────────┐
  │  POST /auth/change-password   │──► Verify currentPassword with bcrypt
  │  authenticate required        │──► Hash and store newPassword
  │                               │──► Delete all refresh tokens for that user
  │                               │      (other sessions forced to re-login)
  │                               │──► Audit log: PASSWORD_CHANGE
  │                               │──► 204 No Content
  └──────────────────────────────┘

Storage access (fonts, images, layout JSON, etc.):
  ┌─────────────────────────────┐
  │  GET /storage/:type/:uid     │──► Cookie: access_token sent automatically
  │  (authenticate middleware)   │──► On expiry, auto-renew via refresh_token
  │                              │     (in-flight dedup + grace cache)
  │                              │──► On failure, clearCookie + 401 UNAUTHORIZED
  └─────────────────────────────┘
```

---

## 3. JWT Payload Structure

### Access Token Payload

```json
{
  "sub": "uuid-of-user",
  "sid": "uuid-of-session",
  "companyUid": "uuid-of-company",
  "mediaUid": "uuid-of-media | null",
  "isAdmin": false,
  "isPlanner": true,
  "isEditor": false,
  "isAd": false,
  "isPrintControl": false,
  "isUse": true,
  "iat": 1720000000,
  "exp": 1720003600
}
```

| Field             | Type             | Description                                 |
|-------------------|------------------|---------------------------------------------|
| `sub`             | `string`         | User UID (`UserInfo.uid`)                   |
| `sid`             | `string`         | Session ID (compared against `UserToken.sessionId`) — enforces a single active session |
| `companyUid`      | `string`         | UID of the user's company (looked up via DeptInfo) |
| `mediaUid`        | `string \| null`  | Assigned media UID (`null` if none)         |
| `isAdmin`         | `boolean`        | Whether the user has admin privileges       |
| `isPlanner`       | `boolean`        | Whether the user has planner privileges     |
| `isEditor`        | `boolean`        | Whether the user has editor privileges      |
| `isAd`            | `boolean`        | Whether the user has ad editor privileges   |
| `isPrintControl`  | `boolean`        | Whether the user has transfer privileges    |
| `isUse`           | `boolean`        | User activation state (as of issuance)      |
| `iat`             | `number`         | Issued at (added automatically by jose, UNIX timestamp) |
| `exp`             | `number`         | Expiry time (added automatically by jose, UNIX timestamp) |

### Refresh Token Payload

```json
{
  "sub": "uuid-of-user",
  "sid": "uuid-of-session",
  "iat": 1720000000,
  "exp": 1721219600
}
```

The Refresh Token contains only `sub` and `sid`. Permission data is re-fetched from the DB on every renewal.

> **Important:** `isUse`, `isAdmin`, etc. embedded in the JWT are a **snapshot taken at issuance time**.
> `verifyAccessToken` re-fetches the latest state from the DB on every request, so
> if the JWT values differ from the actual activation state, the DB state wins.

---

## 4. Authentication Flow

### 4.1 Login Flow

```
Client → POST /auth/login { loginId, password }
  │
  ├── bcrypt.compare(password, user.password)
  ├── Check UserRole exists (NO_ROLE)
  ├── _assertActive(role)  ← activation check
  ├── issueTokens:
  │     ├── deleteMany: delete all existing refresh tokens (single-session)
  │     ├── sid = randomUUID()  ← issue new session ID
  │     ├── signAccess(payload + sid) → JWT (HS256, ACCESS_EXPIRE_SEC)
  │     ├── signRefresh(sub, sid)    → JWT (HS256, REFRESH_EXPIRE_SEC)
  │     └── Store refreshToken + sessionId in DB
  ├── Audit log: LOGIN
  ├── Set-Cookie: access_token  (ACCESS_COOKIE_OPTIONS)
  ├── Set-Cookie: refresh_token (REFRESH_COOKIE_OPTIONS)
  └── 200 { ok: true, data: null }
```

> **Note:** The login response body contains no tokens. It returns only `data: null`. Both tokens are delivered exclusively via HttpOnly cookies.
> Because a new `sid` is issued, any access token issued by a previous login (still unexpired) is immediately rejected with `SESSION_REVOKED`.

### 4.2 API Request Flow (authenticate middleware)

```
Client → GET /any-protected-route (Cookie: access_token, refresh_token)
  │
  ├── 1. Try the access_token cookie
  │     ├── Exists → verifyAccessToken(token)
  │     │     ├── JWT verification (jose, HS256)
  │     │     ├── Re-fetch user from DB (uid, dept, userRoles)
  │     │     ├── Look up active UserToken (latest unexpired token)
  │     │     ├── Check UserRole exists
  │     │     ├── _assertActive(role)  ← re-verify activation on every request
  │     │     ├── sid check: token.sid === activeToken.sessionId
  │     │     │     └── Mismatch → 401 SESSION_REVOKED (a newer login replaced the session)
  │     │     ├── req.user = AuthUserEntity
  │     │     └── next()  ✓
  │     └── Missing or failed → go to step 2
  │
  ├── 2. Try refresh via the refresh_token cookie (dedup + grace cache)
  │     ├── Exists → authService.refresh(refreshToken)
  │     │     ├── JWT verification (jose) → extract sub, sid
  │     │     ├── Transaction + pg_advisory_xact_lock(hashtext(userUid))
  │     │     │     (serializes concurrent refreshes across instances)
  │     │     ├── Atomically consume refreshToken from DB (deleteMany)
  │     │     ├── If already consumed: re-issue access from the current active token (fallback)
  │     │     ├── Re-fetch user + re-verify with _assertActive
  │     │     └── Issue new token pair (keeping the existing sid) + store in DB
  │     ├── Set-Cookie: access_token (new value)
  │     ├── Set-Cookie: refresh_token (new value)
  │     ├── verifyAccessToken(new accessToken)
  │     ├── req.user = AuthUserEntity
  │     └── next()  ✓
  │
  └── 3. Both fail
        ├── clearCookie: access_token (path=/)
        ├── clearCookie: refresh_token (path=/)
        └── 401 { ok: false, message: "Unauthorized", code: "UNAUTHORIZED" }
```

> **Auto Refresh Rotation:** The `/auth/refresh` endpoint **does not exist**. Refresh happens automatically inside the `authenticate` middleware when the access token is expired or invalid. Clients never need to call refresh themselves. The `/storage/*` paths use the same `authenticate` middleware, so font/image/layout file requests are auto-refreshed too.

### 4.3 Logout Flow

```
Client → POST /auth/logout (Cookie: access_token, refresh_token)
  │
  ├── Read refreshToken from the cookie
  │     └── Fallback: refreshSchema.parse(req.body).refreshToken from the body
  │
  ├── Extract userUid from the access_token cookie (best-effort)
  │     └── verifyAccessToken(accessToken) → user.uid
  │     └── Ignore on failure (locks not released, accepted fallback)
  │
  ├── If refreshToken exists:
  │     └── service.logout(refreshToken, userUid)
  │           ├── Delete refreshToken from DB (ignored if already deleted)
  │           └── releaseAllLocks(userUid)
  │
  ├── If no refreshToken but userUid exists:
  │     └── service.releaseAllLocks(userUid)
  │
  ├── Audit log: LOGOUT (+ LOCK_RELEASE_ALL per released lock)
  ├── clearCookie: access_token (path=/)
  ├── clearCookie: refresh_token (path=/)
  └── 204 No Content
```

### 4.4 Lock Release (releaseAllLocks)

On logout, all content locks held by the user are released across 5 tables:

```typescript
const data = { isLock: false, lockUserUid: null };
await Promise.all([
  prisma.pageLayout.updateMany({ where: { isLock: true, lockUserUid }, data }),
  prisma.pageLayoutAd.updateMany({ where: { isLock: true, lockUserUid }, data }),
  prisma.ad.updateMany({ where: { isLock: true, lockUserUid }, data }),
  prisma.article.updateMany({ where: { isLock: true, lockUserUid }, data }),
  prisma.image.updateMany({ where: { isLock: true, lockUserUid }, data }),
]);
```

This guarantees that no edit locks are left behind when a user logs out.

---

## 5. Activation Checks

The `_assertActive` method is called from all three entry points: `login`, `refresh`, and `verifyAccessToken`.

```typescript
_assertActive(role): void {
  // Check 1: user activation
  if (!role.isUse)
    throw new HttpError(401, "User account is disabled", AUTH_CODES.USER_DISABLED);

  // Check 2: company activation (conditional — only for users with an assigned media)
  if (role.mediaUid !== null && role.media) {
    const companyRole = role.media.company.companyRoles[0];
    if (companyRole && !companyRole.isUse)
      throw new HttpError(401, "Company account is disabled", AUTH_CODES.COMPANY_DISABLED);
  }
}
```

| Check            | Condition                                                    | Error message                  | Error code          | HTTP |
|------------------|--------------------------------------------------------------|--------------------------------|---------------------|------|
| User disabled    | `UserRole.isUse === false`                                   | `"User account is disabled"`   | `USER_DISABLED`     | 401  |
| Company disabled | `UserRole.mediaUid !== null` AND `CompanyRole.isUse === false` | `"Company account is disabled"` | `COMPANY_DISABLED` | 401  |

> **Important nuance:** The company activation check runs only when `role.mediaUid !== null`. Users without an assigned media (`mediaUid = null`) skip the company check.

Because it is called from all three entry points, a user or company being deactivated mid-session is **blocked immediately**. Existing tokens alone are not enough.

### Single Active Session Check

`verifyAccessToken` also performs a **session check** in addition to the activation checks:

1. Extract the `sid` claim from the access token.
2. Look up the user's latest unexpired `UserToken` (`orderBy: createdAt desc`).
3. If `token.sid !== activeToken.sessionId`, throw `401 SESSION_REVOKED`.

As a result:

- **A new login on the same account issues a new `sessionId`**, so access tokens from the previous session are invalidated immediately, regardless of JWT expiry.
- Refresh rotation keeps the existing `sid`, so the session is not broken during a normal renewal flow.
- The consumed-token fallback in `refresh()` re-issues the access token with the active token's `sessionId`, so the same session is preserved.

| Situation                         | Result                                        |
|-----------------------------------|-----------------------------------------------|
| Login from a second browser       | Next request from the first browser → `401 SESSION_REVOKED` |
| Normal access → auto refresh      | Same `sid` kept — session preserved           |
| Refresh token reuse (concurrent requests) | dedup + fallback keeps the same session |

---

## 6. API Endpoint Details

### Endpoint Summary

| HTTP | Path                   | Middleware      | Auth required |
|------|------------------------|-----------------|---------------|
| POST | `/auth/login`          | —               | No            |
| POST | `/auth/logout`         | —               | No            |
| GET  | `/auth/me`             | `authenticate`  | Yes (cookie)  |
| POST | `/auth/change-password`| `authenticate`  | Yes (cookie)  |

> The `/auth/refresh` and `/auth/storage-cookie` endpoints **do not exist**. Refresh runs automatically inside the `authenticate` middleware, and storage access reuses the `access_token` cookie already set with `path=/`.

### `POST /auth/login`

Authenticates the user. Sets `access_token` and `refresh_token` as HttpOnly cookies.

Activation checks are applied **before** tokens are issued. If the account or its company is deactivated, the request is rejected with `401`.

**Request body**

| Field      | Type     | Required | Validation  |
|------------|----------|----------|-------------|
| `loginId`  | `string` | Yes      | `min(1)`    |
| `password` | `string` | Yes      | `min(1)`    |

**Response** `200`

```json
{
  "ok": true,
  "data": null
}
```

> Tokens are not included in the response body. They are delivered only via `Set-Cookie` headers.

**Set-Cookie:**
- `access_token` — HttpOnly, Secure(production), SameSite=Lax, Path=`/`, session cookie (no maxAge)
- `refresh_token` — HttpOnly, Secure(production), SameSite=Lax, Path=`/`, Max-Age=14 days

**Errors** `401` — invalid credentials, disabled account, or disabled company.

### `POST /auth/logout`

Logs out. Deletes the Refresh Token from the DB, releases all content locks, and clears both cookies.

**Request body** (optional — only needed when the cookie is absent)

| Field          | Type     | Required | Validation  |
|----------------|----------|----------|-------------|
| `refreshToken` | `string` | No       | `min(1)`    |

> If the `refresh_token` cookie exists, the body is ignored. The body fallback is used only when the cookie is absent.

**Response** `204 No Content` (empty body)

**Set-Cookie:** both cookies are cleared with `path=/`:
- `clearCookie: access_token (path=/)`
- `clearCookie: refresh_token (path=/)`

### `GET /auth/me`

Returns the currently authenticated user's information. Requires the `authenticate` middleware.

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
    "createdAt": "2026-01-01T00:00:00.000Z",
    "updatedAt": "2026-01-01T00:00:00.000Z",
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

> `data` is of type `AuthUserEntity`. The `password` field is excluded.

**Errors** `401` — unauthenticated (missing or invalid cookie).

### `POST /auth/change-password`

Changes the authenticated user's own password. Requires the `authenticate` middleware.

Compares `currentPassword` against the stored bcrypt hash, then changes it to `newPassword` and **deletes all refresh tokens for that user** — forcing every other session (including the current session's refresh cookie) to re-login. The current access token remains valid until it expires.

**Request body** (`changePasswordSchema`)

| Field              | Type     | Required | Validation                                  |
|--------------------|----------|----------|---------------------------------------------|
| `currentPassword`  | `string` | Yes      | `min(1)`                                    |
| `newPassword`      | `string` | Yes      | `min(8).max(128)`, must differ from `currentPassword` |

> `newPasswordConfirm` is not in the server schema — confirming the match is the client's responsibility (same convention as `createUserSchema`).

**Response** `204 No Content` (empty body)

**Errors**

| HTTP | Code                  | Cause                                       |
|------|-----------------------|----------------------------------------------|
| `401`| `USER_NOT_FOUND`      | User does not exist in the DB                |
| `401`| `INVALID_CREDENTIALS` | `currentPassword` mismatch                   |
| `422`| `VALIDATION_ERROR`    | Validation failed (length, identical password) |

---

## 7. Client Integration Guide

### 7.1 Core Principles

1. **`credentials: 'include'` is required on every request** — to send cookies
2. **Never use the `Authorization` header** — this API supports cookie-based auth only
3. **Never handle tokens directly in JS** — HttpOnly cookies are inaccessible from JS (by design)
4. **Never call refresh directly** — the `authenticate` middleware renews automatically

### 7.2 Login

```typescript
const response = await fetch("/api/auth/login", {
  method: "POST",
  credentials: "include",  // required: send cookies
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ loginId: "user@example.com", password: "password" }),
});

if (response.ok) {
  // Login success — access_token and refresh_token cookies are set automatically
  // data in the response body is null
  const me = await getCurrentUser();
}
```

### 7.3 Checking Auth State

```typescript
async function getCurrentUser(): Promise<AuthUserEntity | null> {
  const res = await fetch("/api/auth/me", {
    credentials: "include",  // required
  });
  if (!res.ok) return null;  // 401 → unauthenticated
  const { data } = await res.json();
  return data;
}
```

> To restore the auth state after a page reload, call `GET /auth/me`. Even if the access token has expired, the `authenticate` middleware auto-renews it using the refresh_token cookie, so a valid session returns 200.

### 7.4 API Requests

```typescript
// All protected endpoints — just add credentials: "include"
const res = await fetch("/api/admin/dept", {
  credentials: "include",  // required
});
```

Refresh is handled automatically by the middleware. If a client receives a 401, the session has fully expired (the refresh token is invalid too).

### 7.5 Logout

```typescript
await fetch("/api/auth/logout", {
  method: "POST",
  credentials: "include",  // required: so the cookies can be cleared
  // no body needed (the refresh_token cookie is used automatically when present)
});
// Both cookies (access_token, refresh_token) are cleared
```

### 7.6 Password Change

```typescript
await fetch("/api/auth/change-password", {
  method: "POST",
  credentials: "include",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    currentPassword: "old-pass-123",
    newPassword: "new-pass-456",
  }),
});
// 204 No Content
// Note: all refresh tokens are deleted, so other sessions (devices) must re-login.
// The current session's access token stays valid until expiry; after that, re-login is required.
```

### 7.7 Storage Access (Fonts, Images, Layout JSON)

```typescript
// The frontend calls fetch with credentials: 'include'
const res = await fetch("/api/storage/font/uuid", {
  credentials: "include",  // required: send the access_token / refresh_token cookies
});
const buffer = await res.arrayBuffer();
// → load via the FontFace API, etc.
```

> The `/storage/*` paths use the same `authenticate` middleware as other API routes. Even if the access token has expired, it is auto-renewed via the refresh_token cookie, so no separate token renewal handling is needed.

### 7.8 401 Handling Pattern

```typescript
// Common 401 handling for all fetch calls
async function apiFetch(url: string, options: RequestInit = {}) {
  const res = await fetch(url, { ...options, credentials: "include" });
  if (res.status === 401) {
    // Even the refresh token has expired — redirect to the login page
    window.location.href = "/login";
    throw new Error("Session expired");
  }
  return res;
}
```

---

## 8. Error Handling

### Error Response Shape

All auth errors are raised via `HttpError(status, message, code)`, and the global error handler responds in this shape:

```json
{
  "ok": false,
  "message": "User account is disabled",
  "code": "USER_DISABLED"
}
```

The `code` field is included only when `HttpError` carries a `code`. All auth errors include a `code` via `AUTH_CODES`.

### Complete Error Code List

| Code                    | HTTP | Message                             | When it occurs                           |
|-------------------------|------|-------------------------------------|------------------------------------------|
| `INVALID_CREDENTIALS`   | 401  | `"Invalid credentials"`             | loginId/password mismatch                |
| `USER_DISABLED`         | 401  | `"User account is disabled"`       | `UserRole.isUse === false`               |
| `COMPANY_DISABLED`      | 401  | `"Company account is disabled"`    | `CompanyRole.isUse === false` for a user with an assigned media |
| `NO_ROLE`               | 401  | `"User has no role assigned"`      | No UserRole record                       |
| `USER_NOT_FOUND`        | 401  | `"User not found"`                  | User DB lookup fails during refresh/verify |
| `TOKEN_EXPIRED`         | 401  | `"Invalid or expired refresh token"`| Refresh token DB record missing or expired |
| `INVALID_TOKEN`         | 401  | `"Invalid refresh token"`           | Refresh token JWT verification failed    |
| `INVALID_TOKEN_PAYLOAD` | 401  | `"Invalid token payload"`           | Access token has no `sub` field          |
| `SESSION_REVOKED`     | 401  | `"Session revoked by a newer login"` | token `sid` ≠ active `UserToken.sessionId` (a newer login replaced the session) |
| `UNAUTHORIZED`          | 401  | `"Unauthorized"`                    | `authenticate` middleware: both access/refresh tokens missing or invalid |
| `AUTH_REQUIRED`         | 401  | `"Authentication required"`         | `requireUser` guard: `req.user` not set (middleware omitted) |
| `ADMIN_REQUIRED`        | 403  | `"Admin access required"`           | `requireAdmin` middleware: `isAdmin !== true` |

> `ADMIN_REQUIRED` is used by `admin.middleware.ts`, not the auth module, but it is defined in `AUTH_CODES`.

### Zod Validation Errors (422)

When request body validation fails, the global handler returns 422:

```json
{
  "ok": false,
  "message": "Validation error",
  "errors": {
    "loginId": ["Required"]
  }
}
```

---

## 9. Environment Variables

| Variable              | Source location                   | Default            | Purpose                            |
|-----------------------|-----------------------------------|--------------------|------------------------------------|
| `JWT_ACCESS_SECRET`   | `auth.service.ts:13`             | `"change-me"`      | Access token signing key (HS256)   |
| `JWT_REFRESH_SECRET`  | `auth.service.ts:16`             | `"change-me"`      | Refresh token signing key (HS256)  |
| `JWT_ACCESS_EXPIRE`   | `auth.service.ts:19`             | `3600` (1 hour)    | Access token expiry (seconds)      |
| `JWT_REFRESH_EXPIRE`  | `auth.service.ts:20`, `cookie-options.ts:3` | `1209600` (14 days) | Refresh token expiry (seconds, also used for the cookie maxAge) |
| `PASSWORD_HASH_SALT`  | `auth.service.ts:21`             | `10`               | bcrypt salt rounds (used for the changePassword hash) |
| `NODE_ENV`            | `cookie-options.ts:4`            | —                  | `"production"` enables `secure: true` cookies |
| `ADMIN_ALLOWED_IPS`   | `app.ts:32`                      | `"127.0.0.1,::1"`  | IP allowlist for the `/system` routes |
| `TRUST_PROXY`         | `app.ts:37`                      | —                  | Express trust proxy setting (reverse proxy environments) |
| `PORT`                | `app.ts:95`                      | `3000`             | Server port                        |

> **Required in production:** Set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` to strong random values. The `"change-me"` defaults are for development only.

---

## 10. Security Considerations

### Security Benefits of Cookie-Based Auth

1. **XSS defense**: both tokens are `HttpOnly` → inaccessible from JavaScript (`document.cookie`). An XSS attack cannot steal the tokens.
2. **CSRF defense**: `sameSite=lax` → cookies are not sent on cross-site POST/PUT/DELETE requests. GET requests are allowed, but all state-changing endpoints are POST/PATCH/PUT/DELETE, so this is safe.
3. **Auto renewal**: the client never manages tokens directly → less risk of token loss or leakage.

### Single-Session Policy

`issueTokens` deletes all existing refresh tokens for the user with `deleteMany` before issuing new tokens. A new login on the same account invalidates the previous session's refresh token.

### Single Active Session Enforcement (sessionId)

Additionally, a new `sessionId` is issued on every login, and `verifyAccessToken` compares the access token's `sid` claim against the active `UserToken.sessionId` on every request. Access tokens from a previous session are rejected with `SESSION_REVOKED` **immediately, regardless of JWT expiry**. An account has exactly one active session at a time.

`changePassword` follows the same policy — it deletes all refresh tokens, forcibly ending sessions on other devices.

### Refresh Token Rotation

The `refresh` method deletes the used refresh token from the DB immediately and issues a new pair. If token reuse is detected (an attacker replaying a stolen token), the old token has already been deleted, so the request fails with `TOKEN_EXPIRED`. However, in multi-instance environments, legitimate concurrent refreshes (multiple browser tabs, etc.) are kept logged in via `pg_advisory_xact_lock(hashtext(userUid))` transaction serialization + the consumed-token fallback (re-issuing access from the active token).

### Per-Request Activation Re-Verification

`verifyAccessToken` re-fetches the user's state from the DB on every request. `isUse`/`isAdmin`, etc. embedded in the JWT are issuance-time snapshots, and the DB state always wins. When an admin deactivates a user, all subsequent requests are blocked immediately.

### Why `path: "/"` Was Chosen

Why the cookie `path` is set to `/` instead of restricting it to `/auth`:
- Cookies are delivered correctly even when a reverse proxy (Vite/nginx) strips the `/api` prefix
- The `access_token` / `refresh_token` cookies must also be used on the `/storage/*` paths (the `authenticate` middleware applies to `/storage` too)
- `sameSite=lax` plus `httpOnly` provides sufficient security guarantees

### Lock Release Guarantee

On logout, `releaseAllLocks` releases all locks across the 5 tables. Even if the user closes the browser or the session expires, no previous locks remain at the next login (when logout is explicitly called). On an abnormal termination, locks may remain, and those must be handled through a separate release endpoint.

---

## 6. MCP Agent Authentication (OAuth 2.1)

MCP 클라이언트(`/mcp/page-layout`)는 사용자 쿠키 JWT가 아니라 **OAuth 2.1 Bearer 토큰**을 사용한다.
사용자 로그인·세션 수명주기는 이 흐름에서 **변경되지 않는다**.

### 6.1 Two credential layers

| 계층 | 저장 위치 | 발급·검증 |
|---|---|---|
| OAuth token (`oauth_token`) | DB (SHA-256 해시) | API 내장 AS — `/authorize` → `/token` |
| Live-session key | 브라우저 메모리 only | layout-ui (서버·DB 저장 금지, C-7) |

### 6.2 Authorization flow

1. MCP 클라이언트가 토큰 없이 `/mcp/page-layout` 호출 → `401` + `WWW-Authenticate: Bearer resource_metadata="…"`.
2. PRM/AS 메타데이터 발견 → (DCR) `/register` → 브라우저가 `/authorize`로 이동.
3. `/authorize`는 **읽기 전용 세션 검증**만 수행한다:
   - `AuthService.verifyAccessToken(access_token)` → 실패 시
   - `AuthService.verifyRefreshSession(refresh_token)` → 실패 시 로그인 안내 페이지(로그인 폼 없음)
   - 두 메서드 모두 **토큰 회전·쿠키 쓰기를 하지 않는다.**
4. 사람이 동의하면 `agent_grant`(client × user)가 생성되고 authorization code(60초, 1회용)가 발급된다.
5. `/token`에서 code/refresh를 opaque 토큰으로 교환한다. `client_credentials`는 관리자가 발급한 기계 클라이언트 전용이다.

### 6.3 Verification and revocation

모든 Bearer 요청은 `oauth_token` → `agent_grant` → `oauth_client` → `user_info`를 재조회한다.

- 토큰 폐기, grant 비활성/만료/회수, client 비활성, 담당 사용자의 회사 이동 → **다음 요청부터 401**
- audience(`resource`)는 `MCP_RESOURCE_URL`과 일치해야 한다
- 토큰 scope는 grant scope의 부분집합이어야 한다(사후 축소 반영)

### 6.4 Why the consent screen never logs in

`authenticate` 미들웨어는 access 토큰 만료 시 refresh를 **회전**하고 쿠키를 다시 쓴다. 동의 화면에서 이를 재사용하면
사용자 세션이 OAuth 흐름에 의해 변경된다(중복 로그인 정책 침범). 그래서 동의 화면은 6.2의 read-only 검증기만 사용하고,
세션이 없으면 로그인을 대신 수행하지 않고 안내 후 종료한다.

### 6.5 Single-session interaction

`verifyRefreshSession`은 `user_token` 행이 **현재 활성 세션**인지 확인한다. 다른 기기에서 새로 로그인해 세션이 교체되면
기존 refresh는 즉시 무효이므로, 동의 화면도 같은 규칙으로 거부된다.

---

## Appendix: Type Definitions

### `AuthUserEntity` (auth.types.ts)

```typescript
import { UserInfo } from "@publix/db";

export type AuthUserEntity = Omit<UserInfo, "password"> & {
  companyUid: string;
  companyName: string;
  deptName: string;
  mediaUid: string | null;
  mediaName: string | null;
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isAd: boolean;
  isPrintControl: boolean;
  isUse: boolean;
};
```

### `TokenPair` (auth.types.ts)

```typescript
export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};
```

### `AccessPayload` (auth.service.ts — internal)

```typescript
interface AccessPayload {
  sub: string;
  sid: string;
  companyUid: string;
  mediaUid: string | null;
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isAd: boolean;
  isPrintControl: boolean;
  isUse: boolean;
}
```

### `AUTH_CODES` (auth-codes.ts)

```typescript
export const AUTH_CODES = {
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  USER_DISABLED: "USER_DISABLED",
  COMPANY_DISABLED: "COMPANY_DISABLED",
  NO_ROLE: "NO_ROLE",
  USER_NOT_FOUND: "USER_NOT_FOUND",
  TOKEN_EXPIRED: "TOKEN_EXPIRED",
  INVALID_TOKEN: "INVALID_TOKEN",
  INVALID_TOKEN_PAYLOAD: "INVALID_TOKEN_PAYLOAD",
  UNAUTHORIZED: "UNAUTHORIZED",
  AUTH_REQUIRED: "AUTH_REQUIRED",
  ADMIN_REQUIRED: "ADMIN_REQUIRED",
  SESSION_REVOKED: "SESSION_REVOKED",
} as const;

export type AuthCode = (typeof AUTH_CODES)[keyof typeof AUTH_CODES];
```

### Express Request Extension (express.d.ts)

```typescript
import type { AuthUserEntity } from "./auth.types";

type MediaInfoWithCompany = import("@publix/db").MediaInfo & {
  company: { name: string };
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      /** Company scope entity, set by validateSystemCompanyScope middleware (system routes). */
      scopeCompany?: import("@publix/db").CompanyInfo;
      /** Media scope entity with company relation, set by validateSystemMediaScope middleware. */
      scopeMedia?: MediaInfoWithCompany;
      /** Request ID for audit log correlation, set by requestIdMiddleware. */
      requestId?: string;
    }
  }
}
  }
}
```

### Prisma Models (Auth-Related)

```prisma
model UserInfo {
  uid       String   @id @default(uuid())
  deptUid   String
  loginId   String   @unique
  password  String   // bcrypt hash
  name      String
  email     String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  dept      DeptInfo   @relation(fields: [deptUid], references: [uid])
  userRoles UserRole[]
}

model UserRole {
  uid            String  @id @default(uuid())
  mediaUid       String?  // null = no media assigned
  userUid        String  @unique  // effectively 1:1
  isAdmin        Boolean @default(false)
  isPlanner      Boolean @default(false)
  isEditor       Boolean @default(false)
  isAd           Boolean @default(false)
  isPrintControl Boolean @default(false)
  isUse          Boolean @default(true)
  media MediaInfo? @relation(fields: [mediaUid], references: [uid], onDelete: Cascade)
  user  UserInfo   @relation(fields: [userUid], references: [uid], onDelete: Cascade)
}

model UserToken {
  uid          String   @id @default(uuid())
  userUid      String
  refreshToken String   @unique @db.VarChar(512)
  sessionId    String   @db.VarChar(36)
  expiresAt    DateTime
  createdAt    DateTime @default(now())
  user UserInfo @relation(fields: [userUid], references: [uid], onDelete: Cascade)
}

model CompanyRole {
  uid        String  @id @default(uuid())
  companyUid String  @unique  // 1:1
  mediaLimit Int
  userLimit  Int
  pageLimit  Int
  isUse      Boolean @default(true)
  company    CompanyInfo @relation(fields: [companyUid], references: [uid])
}
```