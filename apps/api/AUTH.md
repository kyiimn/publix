# AUTH.md — paper-gen API 인증 가이드

다른 개발자가 API의 auth 모듈을 이용하여 인증을 구현할 때 필요한 모든 정보를 제공합니다.

---

## 목차

1. [아키텍처 개요](#1-아키텍처-개요)
2. [토큰 메커니즘](#2-토큰-메커니즘)
3. [JWT 페이로드 구조](#3-jwt-페이로드-구조)
4. [인증 플로우](#4-인증-플로우)
5. [활성화 검증 (Activation Checks)](#5-활성화-검증-activation-checks)
6. [API 엔드포인트 상세](#6-api-엔드포인트-상세)
7. [클라이언트 통합 가이드](#7-클라이언트-통합-가이드)
8. [에러 처리](#8-에러-처리)
9. [환경 변수](#9-환경-변수)
10. [보안 고려사항](#10-보안-고려사항)

---

## 1. 아키텍처 개요

### 모듈 구조

```
auth/
├── auth.types.ts              # AuthUserEntity, TokenPair 타입 정의
├── auth.service.ts            # 핵심 인증 로직 (login, refresh, logout, verify)
├── auth.controller.ts         # HTTP 요청/응답 어댑터 (쿠키 설정/삭제 포함)
├── auth.middleware.ts          # Bearer 토큰 검증 미들웨어 (authenticate)
├── storage-auth.middleware.ts  # Bearer + 쿠키 폴백 인증 미들웨어 (storageAuth)
├── auth.route.ts              # Express 라우터 + DI 어셈블리
└── express.d.ts               # Express Request.user 타입 확장
```

### 의존성 방향

```
Route → Controller → Service → (Prisma + jose + bcrypt)
  ↓
Middleware (Service 사용)
```

### 데이터 모델 관계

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
                                            │  isEditor   │
       │1                                   └──────┬──────┘
       │                                           │
       │                                           │*
┌──────┴───────┐                            ┌──────┴──────┐
│ MediaInfo    │*────────────────────────────│             │
│  (companyUid)│                            └─────────────┘
│              │
└──────────────┘

핵심 관계:
- UserInfo → DeptInfo → CompanyInfo (사용자의 소속 회사)
- UserRole → MediaInfo → CompanyInfo → CompanyRole (사용자의 매체 소속 회사)
- CompanyRole.isUse: 회사의 활성화 상태 (1:1 관계, @@unique([companyUid]))
- UserRole.isUse: 사용자의 활성화 상태
- UserRole.mediaUid: null이면 매체 미배정, null이 아니면 매체 배정
```

---

## 2. 토큰 메커니즘

### 이중 토큰 시스템

| 항목             | Access Token                              | Refresh Token                         |
|------------------|-------------------------------------------|---------------------------------------|
| **형식**         | JWT (HS256)                               | JWT (HS256)                          |
| **용도**         | API 요청 인증                             | Access Token 갱신                     |
| **전송 방식**    | `Authorization: Bearer <token>` 헤더      | HttpOnly 쿠키 (`refresh_token`, path=/auth) |
| **만료 시간**    | `JWT_ACCESS_EXPIRE` (기본 3600초 = 1시간) | `JWT_REFRESH_EXPIRE` (기본 1209600초 = 14일) |
| **저장 위치**    | 클라이언트 메모리 (권장)                   | HttpOnly 쿠키 (브라우저 자동 전송)      |
| **회수 가능**    | 아니오 (만료까지 유효, 활성화 검증은 매 요청마다 수행) | 예 (DB 삭제로 즉시 무효화) + Rotation (사용 시 새 쌍 발급, 기존 토큰 무효화) |
| **XSS 안전**     | 메모리에 저장 시 페이지 이동/새로고침 시 소멸 | HttpOnly → JS 접근 불가             |
| **CSRF 안전**    | Bearer 헤더 → 자동 전송 안 됨             | `path=/auth` → `/auth/*`에서만 전송  |

### 토큰 라이프사이클

```
                    로그인 성공
                        │
                        ▼
              ┌─────────────────────────┐
              │  기존 토큰 전부 삭제      │
              │  (single-session policy)  │
              ├──────────────────────────┤
              │  Access Token 발급        │
              │  Refresh Token 발급       │
              │  + DB에 Refresh 저장       │
              ├──────────────────────────┤
              │  Set-Cookie: refresh_token│
              │  (HttpOnly, path=/auth)  │
              └────────┬─────────────────┘
                       │
              ┌────────▼────────┐
              │  API 요청 수행   │◄──────────────────────────┐
              │  (Bearer Token)  │                            │
              └────────┬────────┘                            │
                       │                                     │
              ┌────────▼────────┐    만료(401)              │
              │  토큰 검증       │─────────────────┐         │
              │  + 활성화 검증   │                 │         │
              └────────┬────────┘                 │         │
                       │                          │         │
              ┌────────▼────────┐       ┌─────────▼─────────▼┐
              │  200 OK          │       │  Refresh 요청       │
              │  응답 반환        │       │  (Cookie: refresh_  │
              └─────────────────┘       │   token 자동 전송)  │
                                       └─────────┬───────────┘
                                                 │
                                       ┌─────────▼───────────┐
                                       │  기존 토큰 삭제       │
                                       │  (Rotation)           │
                                       ├──────────────────────┤
                                       │  새 Access Token 발급  │
                                       │  새 Refresh Token 발급 │
                                       │  (활성화 재검증)       │
                                       ├──────────────────────┤
                                       │  Set-Cookie: refresh_ │
                                       │  token (HttpOnly)     │
                                       └────────┬──────────────┘
                                                │
                                       ┌─────────▼───────────┐
                                       │  새 토큰으로 API 요청  │─────────┘
                                       └─────────────────────┘

로그아웃:
  ┌──────────────────┐
  │  POST /auth/logout │──► Cookie에서 refreshToken 읽기 (폴백: body)
  │  credentials:     │──► DB에서 Refresh Token 삭제
  │    include         │──► clearCookie("refresh_token")
  └──────────────────┘

스토리지 접근 (@font-face 등):
  ┌─────────────────────────────┐
  │  POST /auth/storage-cookie  │──► Bearer Token → access_token 쿠키 설정
  │  (Bearer 인증 필요)         │──► Set-Cookie: access_token (path=/storage)
  └─────────────────────────────┘
  ┌─────────────────────────────┐
  │  GET /storage/fonts/...      │──► Cookie: access_token 자동 전송
  │  (storageAuth 미들웨어)       │──► Bearer 폴백 + 쿠키 폴백 인증
  └─────────────────────────────┘
```

---

## 3. JWT 페이로드 구조

### Access Token 페이로드

```json
{
  "sub": "uuid-of-user",
  "companyUid": "uuid-of-company",
  "mediaUid": "uuid-of-media | null",
  "isAdmin": false,
  "isPlanner": true,
  "isEditor": false,
  "isUse": true,
  "iat": 1720000000,
  "exp": 1720003600
}
```

| 필드          | 타입             | 설명                                        |
|---------------|------------------|---------------------------------------------|
| `sub`         | `string`         | 사용자 UID (`UserInfo.uid`)                 |
| `companyUid`  | `string`         | 소속 회사 UID (DeptInfo를 통해 조회)        |
| `mediaUid`    | `string \| null`  | 배정된 매체 UID (없으면 `null`)             |
| `isAdmin`     | `boolean`        | 관리자 권한 여부                             |
| `isPlanner`   | `boolean`        | 기획자 권한 여부                             |
| `isEditor`    | `boolean`        | 편집자 권한 여부                             |
| `isUse`       | `boolean`        | 사용자 활성화 상태 (발급 시점 기준)          |
| `iat`         | `number`         | 발급 시간 (UNIX 타임스탬프)                  |
| `exp`         | `number`         | 만료 시간 (UNIX 타임스탬프)                  |

> **중요:** JWT에 포함된 `isUse`, `isAdmin` 등은 **발급 시점의 스냅샷**입니다.
> `verifyAccessToken`은 매 요청마다 DB에서 최신 상태를 재조회하므로,
> JWT 값과 실제 활성화 상태가 다를 경우 DB 상태가 우선합니다.

### Refresh Token 페이로드

```json
{
  "sub": "uuid-of-user",
  "iat": 1720000000,
  "exp": 1721209600
}
```

Refresh Token은 최소한의 페이로드(`sub`만)를 포함하며, DB(`user_token` 테이블)에 저장된 레코드와 함께 검증됩니다.

---

## 4. 인증 플로우

### 4.1 로그인 플로우

```
클라이언트                     서버                           DB
    │                           │                            │
    │  POST /auth/login         │                            │
    │  { loginId, password }    │                            │
    │  credentials: include      │                            │
    │──────────────────────────►│                            │
    │                           │                            │
    │                           │  findUnique(loginId)       │
    │                           │───────────────────────────►│
    │                           │  UserInfo + Dept + UserRole│
    │                           │  + Media + CompanyRole     │
    │                           │◄───────────────────────────│
    │                           │                            │
    │                           │  ┌─ 검증 단계 ──────────┐  │
    │                           │  │ 1. 사용자 존재 확인   │  │
    │                           │  │ 2. 비밀번호 검증     │  │
    │                           │  │ 3. 역할 존재 확인    │  │
    │                           │  │ 4. isUse 검증 ★     │  │
    │                           │  │ 5. CompanyRole 검증 ★ │  │
    │                           │  └──────────────────────┘  │
    │                           │                            │
    │                           │  bcrypt.compare(password)  │
    │                           │                            │
    │                           │  ┌─ _assertActive 검증 ──┐ │
    │                           │  │ role.isUse === false?  │ │
    │                           │  │   → Error throw        │ │
    │                           │  │ mediaUid !== null?     │ │
    │                           │  │   → media.company      │ │
    │                           │  │     .companyRoles[0]  │ │
    │                           │  │     .isUse === false?  │ │
    │                           │  │       → Error throw    │ │
    │                           │  └───────────────────────┘ │
    │                           │                            │
    │                           │  userToken.deleteMany()   │
    │                           │  (기존 토큰 전부 삭제)      │
    │                           │───────────────────────────►│
    │                           │                            │
    │                           │  SignJWT(accessPayload)    │
    │                           │  SignJWT(refreshPayload)   │
    │                           │  DB: userToken.create()    │
    │                           │───────────────────────────►│
    │                           │◄───────────────────────────│
    │                           │                            │
    │                           │  Set-Cookie: refresh_token │
    │                           │  (HttpOnly, path=/auth)   │
    │                           │                            │
    │  200 OK                    │                            │
    │  Set-Cookie: refresh_token │                            │
    │  { accessToken }           │                            │
    │◄──────────────────────────│                            │
```

> **참고:** `refreshToken`은 응답 본문에 포함되지 않고 `Set-Cookie` 헤더로 HttpOnly 쿠키로 설정됩니다.
> 클라이언트는 JS에서 `refreshToken`에 접근할 수 없으며, `credentials: 'include'` 설정 시 브라우저가 자동으로 쿠키를 전송합니다.

### 4.2 토큰 갱신 (Refresh Token Rotation) 플로우

```
클라이언트                     서버                           DB
    │                           │                            │
    │  POST /auth/refresh       │                            │
    │  Cookie: refresh_token    │                            │
    │  credentials: include     │                            │
    │──────────────────────────►│                            │
    │                           │                            │
    │                           │  refreshToken =             │
    │                           │    req.cookies.refresh_token │
    │                           │    ?? req.body.refreshToken │
    │                           │                            │
    │                           │  findUnique(refreshToken)  │
    │                           │───────────────────────────►│
    │                           │  UserToken 레코드          │
    │                           │◄───────────────────────────│
    │                           │                            │
    │                           │  ┌─ 검증 단계 ──────────┐  │
    │                           │  │ 1. 토큰 레코드 존재   │  │
    │                           │  │ 2. 만료 시간 확인     │  │
    │                           │  │ 3. JWT 서명 검증      │  │
    │                           │  └──────────────────────┘  │
    │                           │                            │
    │                           │  userToken.delete()        │
    │                           │  (기존 Refresh Token 즉시   │
    │                           │   무효화 — 재사용 방지)    │
    │                           │───────────────────────────►│
    │                           │                            │
    │                           │  findUnique(userUid)       │
    │                           │  + Dept + UserRole         │
    │                           │  + Media + CompanyRole    │
    │                           │───────────────────────────►│
    │                           │◄───────────────────────────│
    │                           │                            │
    │                           │  ┌─ 활성화 검증 ★ ──────┐  │
    │                           │  │ role.isUse === false?  │  │
    │                           │  │   → 401 Error throw   │  │
    │                           │  │ CompanyRole 검증       │  │
    │                           │  │   → 401 Error throw   │  │
    │                           │  └───────────────────────┘  │
    │                           │                            │
    │                           │  userToken.deleteMany()   │
    │                           │  (해당 사용자 토큰 전부    │
    │                           │   삭제 — single-session)  │
    │                           │───────────────────────────►│
    │                           │                            │
    │                           │  SignJWT(accessPayload)    │
    │                           │  SignJWT(refreshPayload)   │
    │                           │  DB: userToken.create()    │
    │                           │───────────────────────────►│
    │                           │◄───────────────────────────│
    │                           │                            │
    │                           │  Set-Cookie: refresh_token │
    │                           │  (HttpOnly, path=/auth)   │
    │                           │                            │
    │  200 OK                    │                            │
    │  Set-Cookie: refresh_token │                            │
    │  { accessToken }           │                            │
    │◄──────────────────────────│                            │
```

> **중요 (Refresh Token Rotation):** Refresh 요청 시 이전 Refresh Token은 즉시 무효화되며,
> 새로운 `accessToken`이 본문으로, `refreshToken`은 HttpOnly 쿠키(`Set-Cookie`)로 발급됩니다.
> 브라우저는 `credentials: 'include'` 설정 시 새 쿠키를 자동 저장합니다.
> body 폴백(`{ refreshToken }`)은 API 클라이언트 등 쿠키를 사용할 수 없는 환경을 위해 유지됩니다.

### 4.3 API 요청 인증 (verifyAccessToken) 플로우

```
클라이언트                     서버                           DB
    │                           │                            │
    │  GET /admin/user          │                            │
    │  Authorization: Bearer <access>                        │
    │──────────────────────────►│                            │
    │                           │                            │
    │                           │  ┌─ authenticate 미들웨어 ┐ │
    │                           │  │ 1. Bearer 헤더 추출    │ │
    │                           │  │ 2. JWT 서명/만료 검증  │ │
    │                           │  │ 3. sub(userUid) 추출   │ │
    │                           │  └───────────────────────┘ │
    │                           │                            │
    │                           │  findUnique(userUid)       │
    │                           │  + Dept + UserRole         │
    │                           │  + Media + CompanyRole    │
    │                           │───────────────────────────►│
    │                           │◄───────────────────────────│
    │                           │                            │
    │                           │  ┌─ 활성화 재검증 ★ ────┐  │
    │                           │  │ role.isUse === false? │  │
    │                           │  │   → 401 Error throw   │  │
    │                           │  │ CompanyRole 검증      │  │
    │                           │  │   → 401 Error throw   │  │
    │                           │  └───────────────────────┘  │
    │                           │                            │
    │                           │  req.user = AuthUserEntity │
    │                           │  next() ────────────────────►│
    │                           │                            │
    │  200 OK                    │                            │
    │  { ok: true, data: ... }  │                            │
    │◄──────────────────────────│                            │
```

### 4.4 로그아웃 플로우

```
클라이언트                     서버                           DB
    │                           │                            │
    │  POST /auth/logout        │                            │
    │  Cookie: refresh_token   │                            │
    │  credentials: include     │                            │
    │──────────────────────────►│                            │
    │                           │                            │
    │                           │  refreshToken =             │
    │                           │    req.cookies.refresh_token │
    │                           │    ?? req.body.refreshToken │
    │                           │                            │
    │                           │  if (refreshToken):         │
    │                           │    userToken.delete()       │
    │                           │───────────────────────────►│
    │                           │  (이미 삭제된 경우 무시)   │
    │                           │◄───────────────────────────│
    │                           │                            │
    │                           │  res.clearCookie(           │
    │                           │    "refresh_token",         │
    │                           │    { path: "/auth" })       │
    │                           │                            │
    │  204 No Content           │                            │
    │  Set-Cookie: refresh_token │                            │
    │  (삭제: maxAge=0)         │                            │
    │◄──────────────────────────│                            │
```

> **참고:** 로그아웃은 Refresh Token을 무효화하고 `refresh_token` 쿠키를 삭제합니다.
> Access Token은 만료될 때까지 서명이 유효하지만, **매 API 요청마다 활성화 검증이 수행**되므로
> 비활성화된 사용자는 Access Token이 있어도 즉시 차단됩니다.
> 또한 로그인/refresh 시 기존 토큰이 모두 삭제되므로(단일 세션 정책),
> 다른 기기에서의 로그인도 이전 세션을 무효화합니다.
> 클라이언트는 쿠키 기반 환경에서 `refreshToken` 인자 없이 `credentials: 'include'`만으로 로그아웃할 수 있습니다.

---

## 5. 활성화 검증 (Activation Checks)

### 검증 규칙

`_assertActive()` 메서드는 3개의 인증 엔드포인트에서 공통으로 호출됩니다:

```
_assertActive(role)
    │
    ├─── 검증 1: 사용자 활성화 상태
    │    if (role.isUse === false)
    │        → throw Error("User account is disabled")
    │
    └─── 검증 2: 회사 활성화 상태 (조건부)
         if (role.mediaUid !== null && role.media !== null)
             companyRole = role.media.company.companyRoles[0]
             if (companyRole && companyRole.isUse === false)
                 → throw Error("Company account is disabled")
```

### 검증이 수행되는 시점

| 메서드                   | 시점                                      | 목적                                |
|--------------------------|-------------------------------------------|-------------------------------------|
| `login()`                | 비밀번호 검증 직후, 토큰 발급 전           | 비활성 계정의 토큰 발급 방지         |
| `refresh()`              | 사용자 조회 후, 기존 토큰 삭제 후 새 토큰 쌍 발급 전 | 비활성 계정의 토큰 갱신 방지, Rotation 적용 |
| `verifyAccessToken()`    | JWT 검증 후, 매 API 요청마다              | 이미 발급된 토큰이라도 즉시 차단    |

### 검증이 필요한 이유

| 시나리오                          | JWT만으로 감지? | DB 재검증으로 감지? |
|-----------------------------------|:---:|:---:|
| 로그인 시 비활성 사용자           | —   | ✅  |
| 로그인 후 관리자가 사용자 비활성화 | ❌  | ✅  |
| 로그인 후 관리자가 회사 비활성화   | ❌  | ✅  |
| Refresh Token 사용 중 계정 비활성화 | ❌  | ✅  |

> `verifyAccessToken`이 DB에서 매번 재조회하므로,
> 관리자가 사용자 또는 회사를 비활성화하면 **즉시** 모든 API 접근이 차단됩니다.

### DB 쿼리 구조 (Prisma)

활성화 검증을 위해 다음 관계를 eager-load합니다:

```typescript
prisma.userInfo.findUnique({
  where: { uid: userId },
  include: {
    dept: { select: { companyUid: true } },
    userRoles: {
      include: {
        media: {
          include: {
            company: {
              include: { companyRoles: true }
            }
          }
        }
      }
    }
  }
})
```

관계 경로: `UserRole` → `MediaInfo` → `CompanyInfo` → `CompanyRole`

---

## 6. API 엔드포인트 상세

### `POST /auth/login`

**인증 불필요**

로그인 ID와 비밀번호로 인증하여 Access Token을 발급받고 Refresh Token을 HttpOnly 쿠키로 설정합니다.

**요청 본문:**

| 필드       | 타입     | 필수 | 검증     | 설명      |
|-----------|----------|------|----------|-----------|
| `loginId` | `string` | 예   | `min(1)` | 로그인 ID |
| `password`| `string` | 예   | `min(1)` | 비밀번호  |

**요청 헤더/옵션:**

| 항목               | 값                     | 설명                              |
|-------------------|------------------------|-----------------------------------|
| `credentials`     | `include`              | 쿠키 전송/수신을 위해 필수         |

**성공 응답** `200`:

```json
{
  "ok": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiJ9..."
  }
}
```

**응답 쿠키:**

| 이름             | 속성                                              | 설명                    |
|-----------------|---------------------------------------------------|------------------------|
| `refresh_token` | `HttpOnly; Secure(프로덕션); SameSite=Lax; Path=/auth` | Refresh Token (14일)   |

> **참고:** `refreshToken`은 응답 본문에 포함되지 않습니다. 브라우저는 `Set-Cookie` 헤더를 통해 자동 저장합니다.

**실패 응답:**

| 상황                   | 상태 코드 | 응답                                                    |
|------------------------|----------|---------------------------------------------------------|
| 잘못된 자격 증명        | `401`    | `{ "ok": false, "message": "Invalid credentials" }`    |
| 비활성화된 사용자       | `401`    | `{ "ok": false, "message": "User account is disabled" }` |
| 비활성화된 회사         | `401`    | `{ "ok": false, "message": "Company account is disabled" }` |
| 역할 미배정             | `401`    | `{ "ok": false, "message": "User has no role assigned" }` |

---

### `POST /auth/refresh`

**인증 불필요**

유효한 Refresh Token으로 새 Access Token을 발급받고 Refresh Token을 Rotation합니다 (쿠키 우선, body 폴백).

**Refresh Token 전송 방식 (우선순위):**

| 우선순위 | 전송 방식                          | 설명                                    |
|----------|-----------------------------------|----------------------------------------|
| 1        | `Cookie: refresh_token`           | 브라우저 — HttpOnly 쿠키 자동 전송      |
| 2        | 요청 본문 `{ refreshToken }`      | API 클라이언트 — 쿠키 불가 환경 폴백    |

> 쿠키가 있으면 쿠키를, 없으면 본문의 `refreshToken`을 사용합니다. 둘 다 없으면 `401` 에러.

**요청 본문 (선택):**

| 필드           | 타입     | 필수 | 검증     | 설명                                    |
|---------------|----------|------|----------|----------------------------------------|
| `refreshToken`| `string` | 아니오 | `min(1)` | 리프레시 토큰 (쿠키가 있으면 생략 가능) |

**요청 헤더/옵션:**

| 항목               | 값                     | 설명                              |
|-------------------|------------------------|-----------------------------------|
| `credentials`     | `include`              | 쿠키 전송/수신을 위해 필수         |

**성공 응답** `200`:

```json
{
  "ok": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiJ9..."
  }
}
```

**응답 쿠키:**

| 이름             | 속성                                              | 설명                          |
|-----------------|---------------------------------------------------|-------------------------------|
| `refresh_token` | `HttpOnly; Secure(프로덕션); SameSite=Lax; Path=/auth` | 새 Refresh Token (Rotation)   |

> **중요 (Refresh Token Rotation):** 기존 Refresh Token은 서버에서 즉시 삭제되어 더 이상 사용할 수 없습니다.
> 브라우저는 `Set-Cookie`를 통해 새 `refresh_token` 쿠키를 자동 저장합니다.
> API 클라이언트(쿠키 불가 환경)는 본문 폴백을 통해 `refreshToken`을 직접 관리해야 합니다.
> 이는 Refresh Token 탈취 시 1회 사용 후 무효화되는 보안 메커니즘입니다.

**실패 응답:**

| 상황                          | 상태 코드 | 응답                                                          |
|-------------------------------|----------|---------------------------------------------------------------|
| Refresh Token 없음 (쿠키+본문 모두) | `401` | `{ "ok": false, "message": "Refresh token required" }` |
| 만료되거나 존재하지 않는 토큰  | `401`    | `{ "ok": false, "message": "Invalid or expired refresh token" }` |
| JWT 서명/형식 오류            | `401`    | `{ "ok": false, "message": "Invalid refresh token" }`          |
| 사용자 없음                    | `401`    | `{ "ok": false, "message": "User not found" }`                |
| 비활성화된 사용자              | `401`    | `{ "ok": false, "message": "User account is disabled" }`      |
| 비활성화된 회사                | `401`    | `{ "ok": false, "message": "Company account is disabled" }`  |

---

### `POST /auth/logout`

**인증 불필요** (하지만 Refresh Token이 필요 — 쿠키 또는 본문)

Refresh Token을 무효화하고 `refresh_token` 쿠키를 삭제합니다.

**Refresh Token 전송 방식 (우선순위):**

| 우선순위 | 전송 방식                          | 설명                                    |
|----------|-----------------------------------|----------------------------------------|
| 1        | `Cookie: refresh_token`           | 브라우저 — HttpOnly 쿠키 자동 전송      |
| 2        | 요청 본문 `{ refreshToken }`      | API 클라이언트 — 쿠키 불가 환경 폴백    |

**요청 본문 (선택):**

| 필드           | 타입     | 필수 | 검증     | 설명                                    |
|---------------|----------|------|----------|----------------------------------------|
| `refreshToken`| `string` | 아니오 | `min(1)` | 리프레시 토큰 (쿠키가 있으면 생략 가능) |

**요청 헤더/옵션:**

| 항목               | 값                     | 설명                              |
|-------------------|------------------------|-----------------------------------|
| `credentials`     | `include`              | 쿠키 전송/수신을 위해 필수         |

**성공 응답** `204` (본문 없음)

**응답 쿠키:**

| 이름             | 속성                    | 설명                              |
|-----------------|------------------------|-----------------------------------|
| `refresh_token` | `Path=/auth; Max-Age=0` | 쿠키 삭제 (만료 설정)              |

> 이미 삭제된 토큰으로 로그아웃해도 에러가 발생하지 않습니다 (best-effort 삭제).
> 쿠키 기반 환경에서는 본문 없이 `credentials: 'include'`만으로 로그아웃할 수 있습니다.

---

### `GET /auth/me`

**인증 필요** — `Authorization: Bearer <access_token>` 헤더 필수

인증된 사용자의 프로필 정보를 반환합니다. 매 요청마다 활성화 검증이 수행됩니다.

**성공 응답** `200`:

```json
{
  "ok": true,
  "data": {
    "uid": "550e8400-e29b-41d4-a716-446655440000",
    "deptUid": "660e8400-e29b-41d4-a716-446655440001",
    "loginId": "admin",
    "name": "관리자",
    "email": "admin@example.com",
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:00.000Z",
    "companyUid": "770e8400-e29b-41d4-a716-446655440002",
    "companyName": "샘플신문사",
    "deptName": "편집국",
    "mediaUid": "880e8400-e29b-41d4-a716-446655440003",
    "mediaName": "일간지",
    "isAdmin": true,
    "isPlanner": false,
    "isEditor": false,
    "isUse": true
  }
}
```

**`AuthUserEntity` 필드 설명:**

| 필드         | 타입             | 출처                   | 설명                              |
|-------------|------------------|------------------------|-----------------------------------|
| `uid`       | `string`         | `UserInfo.uid`        | 사용자 고유 식별자                 |
| `deptUid`   | `string`         | `UserInfo.deptUid`    | 소속 부서 UID                      |
| `loginId`   | `string`         | `UserInfo.loginId`    | 로그인 ID                          |
| `name`      | `string`         | `UserInfo.name`       | 사용자 이름                        |
| `email`     | `string \| null`  | `UserInfo.email`      | 이메일 주소                        |
| `createdAt` | `string`         | `UserInfo.createdAt`  | 생성 일시                          |
| `updatedAt` | `string`         | `UserInfo.updatedAt`  | 수정 일시                          |
| `companyUid`| `string`         | `DeptInfo.companyUid` | 소속 회사 UID (부서를 통해 조회)   |
| `companyName`| `string`        | `CompanyInfo.name`    | 소속 회사 이름 (부서 → 회사를 통해 조회) |
| `deptName`  | `string`         | `DeptInfo.name`       | 소속 부서 이름                     |
| `mediaUid`  | `string \| null`  | `UserRole.mediaUid`   | 배정된 매체 UID (없으면 `null`)   |
| `mediaName` | `string \| null`  | `MediaInfo.name`      | 배정된 매체 이름 (없으면 `null`)   |
| `isAdmin`   | `boolean`        | `UserRole.isAdmin`    | 관리자 권한                        |
| `isPlanner` | `boolean`        | `UserRole.isPlanner`  | 기획자 권한                        |
| `isEditor`  | `boolean`        | `UserRole.isEditor`   | 편집자 권한                        |
| `isUse`     | `boolean`        | `UserRole.isUse`      | 사용자 활성화 상태                 |

> **참고:** `password` 필드는 절대 포함되지 않습니다 (`Omit<UserInfo, "password">`).

**실패 응답:**

| 상황                    | 상태 코드 | 응답                                                      |
|------------------------|----------|-----------------------------------------------------------|
| Bearer 헤더 누락        | `401`    | `{ "ok": false, "message": "Unauthorized" }`             |
| 토큰 만료/무효           | `401`    | `{ "ok": false, "message": "Invalid or expired token" }` |
| 비활성화된 사용자        | `401`    | `{ "ok": false, "message": "User account is disabled" }` |
| 비활성화된 회사          | `401`    | `{ "ok": false, "message": "Company account is disabled" }` |

---

### `POST /auth/storage-cookie`

**인증 필요** — `Authorization: Bearer <access_token>` 헤더 필수

인증된 사용자의 Access Token을 `access_token` HttpOnly 쿠키로 설정합니다.
이 쿠키는 브라우저에서 `@font-face` 등 스크립트 접근이 불가능한 방식으로
스토리지 파일(`\/storage\/*`)에 접근할 때 사용됩니다.

**요청:**

| 항목               | 값                                  | 설명                              |
|-------------------|-------------------------------------|-----------------------------------|
| `Authorization`   | `Bearer <access_token>`             | 필수 — 유효한 Access Token        |
| `credentials`     | `include`                           | 쿠키 수신을 위해 필수              |

**요청 본문:** 없음

**성공 응답** `204` (본문 없음)

**응답 쿠키:**

| 이름            | 속성                                                   | 설명                          |
|----------------|--------------------------------------------------------|-------------------------------|
| `access_token` | `HttpOnly; Secure(프로덕션); SameSite=Lax; Path=/storage` | Access Token (7일 만료)       |

> **참고:** `access_token` 쿠키는 `path=/storage`로 스코프되어 `/storage/*` 경로에서만 브라우저가 자동 전송합니다.
> 이를 통해 `@font-face { src: url('/storage/fonts/...') }` 등의 요청이 인증 쿠키로 접근 가능합니다.

**실패 응답:**

| 상황                    | 상태 코드 | 응답                                                      |
|------------------------|----------|-----------------------------------------------------------|
| Bearer 헤더 누락        | `401`    | `{ "ok": false, "message": "Authentication required" }`    |
| 토큰 만료/무효           | `401`    | `{ "ok": false, "message": "Invalid or expired token" }`  |

---

### 스토리지 인증 미들웨어 (`storageAuth`)

`/storage/*` 경로에 적용되는 인증 미들웨어입니다. `authenticate` 미들웨어와 달리
**Bearer 헤더 + `access_token` 쿠키 폴백**을 지원합니다.

**인증 순서:**

1. `Authorization: Bearer <token>` 헤더 확인 (API 클라이언트용)
2. 쿠키 `access_token` 확인 (브라우저 `@font-face` 등용)
3. 둘 다 유효하지 않으면 `401` 응답

> `access_token` 쿠키가 만료되거나 무효한 경우 서버가 자동으로 쿠키를 삭제합니다(`clearCookie`).

---

## 7. 클라이언트 통합 가이드

> **핵심:** 모든 인증 API 요청에 `credentials: 'include'`를 설정해야 쿠키가 전송/수신됩니다.

### 7.1 기본 로그인 구현

```typescript
async function login(loginId: string, password: string) {
  const response = await fetch("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include", // ← 쿠키 전송/수신 필수
    body: JSON.stringify({ loginId, password }),
  });

  if (!response.ok) {
    const error = await response.json();
    // error.message로 로그인 실패 사유 확인 가능:
    // - "Invalid credentials": 잘못된 ID/비밀번호
    // - "User account is disabled": 비활성화된 계정
    // - "Company account is disabled": 비활성화된 회사
    throw new Error(error.message);
  }

  const { data } = await response.json();
  // data.accessToken → 메모리에 저장 (localStorage 사용 금지)
  // refreshToken → 서버가 Set-Cookie로 HttpOnly 쿠키로 설정 (JS 접근 불가)
  return data;
}
```

### 7.2 토큰 자동 갱신 (Fetch 인터셉터 예시)

```typescript
let accessToken = "";

// API 요청 래퍼 (credentials: include 필수)
async function fetchApi(url: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "include", // ← 쿠키 전송/수신 필수
  });

  if (response.status === 401 && !options._isRetry) {
    // Access Token 만료 → Refresh 시도
    const refreshed = await refreshTokens();
    if (refreshed) {
      return fetchApi(url, { ...options, _isRetry: true });
    }
    // Refresh도 실패 → 로그인 페이지로 리다이렉트
    window.location.href = "/login";
    throw new Error("Session expired");
  }

  return response;
}

async function refreshTokens(): Promise<boolean> {
  try {
    // refreshToken은 HttpOnly 쿠키로 브라우저가 자동 전송
    // body에 refreshToken을 넣을 필요 없음 (쿠키 우선)
    const response = await fetch("/auth/refresh", {
      method: "POST",
      credentials: "include", // ← 쿠키 전송/수신 필수
    });

    if (!response.ok) return false;

    const { data } = await response.json();
    accessToken = data.accessToken;
    // refreshToken은 Set-Cookie로 자동 갱신됨
    return true;
  } catch {
    return false;
  }
}
```

### 7.3 스토리지 쿠키 설정 (브라우저 `@font-face` 지원)

```typescript
/**
 * 브라우저에서 @font-face 등 스크립트 접근이 불가능한
 * 스토리지 파일 요청을 위해 access_token 쿠키를 설정합니다.
 * 로그인/refresh 성공 후 반드시 호출해야 합니다.
 */
async function setStorageCookie(): Promise<void> {
  await fetch("/auth/storage-cookie", {
    method: "POST",
    credentials: "include", // ← 쿠키 수신 필수
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  // 성공 시 브라우저가 access_token 쿠키를 /storage 경로에 자동 저장
}

// 로그인 후 호출
const data = await login(loginId, password);
accessToken = data.accessToken;
await setStorageCookie(); // ← @font-face 접근을 위해 필수

// refresh 후에도 재설정 필요 (새 access token이 발급되므로)
const refreshed = await refreshTokens();
if (refreshed) {
  await setStorageCookie(); // ← 새 access token으로 쿠키 갱신
}
```

### 7.4 인증 상태 확인 (에러 메시지별 처리)

```typescript
function handleAuthError(error: { message: string }) {
  switch (error.message) {
    case "Invalid credentials":
      // 잘못된 ID 또는 비밀번호
      return { type: "login_failed", redirectTo: "/login" };

    case "User account is disabled":
      // 사용자 계정이 비활성화됨
      return { type: "account_disabled", redirectTo: "/login?reason=disabled" };

    case "Company account is disabled":
      // 소속 회사가 비활성화됨
      return { type: "company_disabled", redirectTo: "/login?reason=company_disabled" };

    case "Invalid or expired token":
    case "Invalid refresh token":
    case "Invalid token payload":
      // 토큰이 만료되었거나 유효하지 않음
      return { type: "token_expired", redirectTo: "/login" };

    default:
      // 기타 인증 오류
      return { type: "unknown_auth_error", redirectTo: "/login" };
  }
}
```

### 7.5 로그아웃 구현

```typescript
async function logout() {
  try {
    await fetch("/auth/logout", {
      method: "POST",
      credentials: "include", // ← 쿠키 전송 필수 (refresh_token 자동 전송)
      // body 불필요 — 쿠키에서 refreshToken을 읽습니다
      // API 클라이언트(쿠키 불가 환경)에서만 body에 refreshToken 포함
    });
  } catch {
    // 로그아웃은 best-effort: 이미 삭제된 토큰이어도 에러 무시
  } finally {
    accessToken = "";
    // refreshToken은 서버에서 Set-Cookie로 삭제됨 (maxAge=0)
    // 클라이언트 상태 초기화
  }
}
```

---

## 8. 에러 처리

### 인증 관련 에러 코드 정리

| 상태 코드 | 메시지                             | 발생 조건                                          | 클라이언트 조치                    |
|----------|-----------------------------------|----------------------------------------------------|-----------------------------------|
| `401`    | `"Invalid credentials"`           | 로그인 시: 잘몴된 ID/비밀번호                       | 사용자에게 재입력 요청             |
| `401`    | `"User account is disabled"`      | 사용자의 `UserRole.isUse === false`                | 비활성화 안내 표시                 |
| `401`    | `"Company account is disabled"`   | 사용자의 회사 `CompanyRole.isUse === false`        | 회사 비활성화 안내 표시           |
| `401`    | `"User has no role assigned"`     | `UserRole` 레코드가 없음                           | 관리자에게 문의 안내               |
| `401`    | `"User not found"`                | Refresh/Verify 시: 사용자가 DB에서 삭제됨          | 재로그인 요청                      |
| `401`    | `"Invalid or expired refresh token"` | Refresh 시: 토큰 만료 또는 DB에 없음             | 재로그인 요청                      |
| `401`    | `"Invalid refresh token"`         | Refresh 시: JWT 서명/형식 오류                     | 재로그인 요청                      |
| `401`    | `"Invalid token payload"`         | Verify 시: JWT에 `sub` 필드 없음                  | 재로그인 요청                      |
| `401`    | `"Unauthorized"`                  | Bearer 헤더 누락 (미들웨어)                         | 로그인 페이지로 이동               |
| `401`    | `"Refresh token required"`          | Refresh/Logout 시: 쿠키+본문 모두 토큰 없음       | 재로그인 요청                      |
| `401`    | `"Authentication required"`          | storage-cookie 시: Bearer 헤더 누락                  | Access Token 첨부 후 재시도       |
| `401`    | `"Invalid or expired token"`      | Bearer 토큰 검증 실패 (미들웨어)                   | 토큰 갱신 또는 재로그인           |

### 에러 처리 아키텍처

```
┌───────────────────────────────────────────────────────────────────────┐
│                        Express Error Pipeline                        │
│                                                                      │
│  Controller                                                          │
│  ┌──────────┐                                                        │
│  │ try/catch│──── AuthService 에러 ────► next(error)                 │
│  └──────────┘                                                        │
│                                                                      │
│  Middleware (authenticate)                                           │
│  ┌──────────┐                                                        │
│  │ try/catch│──── verifyAccessToken 에러 ────► 401 JSON 응답        │
│  └──────────┘     (헤더 누락은 직접 401 응답)                       │
│                                                                      │
│  Global Error Handler (app.ts)                                       │
│  ┌──────────┐                                                        │
│  │ 4-param  │──── ZodError → 422                                     │
│  │ handler  │──── Other Error → 500 (status) or 500 (default)       │
│  └──────────┘     message: error.message                             │
│                   code: error.code (있으면)                           │
│                                                                      │
│  ⚠️ AuthService 에러는 status 속성이 없으므로                         │
│     글로벌 핸들러에서 500으로 처리됩니다.                             │
│     클라이언트는 message 필드로 에러를 구분해야 합니다.               │
└───────────────────────────────────────────────────────────────────────┘
```

> **주의:** 현재 `AuthService`에서 발생한 에러는 HTTP 상태 코드 속성(`status`)을 가지고 있지 않아,
> 글로벌 에러 핸들러에서 `500 Internal Server Error`로 처리됩니다.
> `authenticate` 미들웨어는 직접 `401`을 응답하므로 정상 동작하지만,
> `login`/`refresh` 컨트롤러에서 발생한 인증 에러도 500으로 처리됩니다.
> 클라이언트는 `error.message` 필드로 에러를 구분해야 합니다.

---

## 9. 환경 변수

| 변수                     | 설명                              | 기본값          | 필수 |
|------------------------|-----------------------------------|----------------|------|
| `JWT_ACCESS_SECRET`    | Access Token 서명 키               | `"change-me"`  | ⚠️  운영에서는 반드시 변경 |
| `JWT_REFRESH_SECRET`   | Refresh Token 서명 키               | `"change-me"`  | ⚠️  운영에서는 반드시 변경 |
| `JWT_ACCESS_EXPIRE`    | Access Token 만료 시간 (초)         | `3600` (1시간)  | 아니오 |
| `JWT_REFRESH_EXPIRE`   | Refresh Token 만료 시간 (초)         | `1209600` (14일)| 아니오 |
| `CORS_ORIGIN`          | CORS 허용 오리진 (쿠키 전송에 필수)  | —              | ⚠️  운영에서는 반드시 설정 |
| `ADMIN_ALLOWED_IPS`    | 관리자 API 허용 IP (콤마 구분)       | `"127.0.0.1,::1"` | 아니오 |

> **⚠️ 보안 경고:** `JWT_ACCESS_SECRET`과 `JWT_REFRESH_SECRET`의 기본값 `"change-me"`는
> 프로덕션 환경에서 반드시 강력한 랜덤 문자열로 변경해야 합니다.
>
> **⚠️ CORS 주의:** `CORS_ORIGIN`은 쿠키 기반 인증에서 필수입니다.
> `credentials: true` 설정 시 `*` 와일드카드를 사용할 수 없으므로, 정확한 오리진을 지정해야 합니다.
> 예: `CORS_ORIGIN=https://app.example.com`

---

## 10. 보안 고려사항

### 토큰 저장 및 전송 전략

| 토큰 유형       | 저장 위치                    | 전송 방식                                | XSS 안전 | CSRF 안전            |
|----------------|-----------------------------|----------------------------------------|----------|---------------------|
| Access Token    | JS 메모리 (권장)             | `Authorization: Bearer` 헤더            | ✅        | ✅ (자동 전송 안 됨)  |
| Refresh Token   | HttpOnly 쿠키 (`refresh_token`) | 쿠키 자동 전송 (`path=/auth`)       | ✅        | ✅ (`/auth/*`만)     |
| Storage Token   | HttpOnly 쿠키 (`access_token`) | 쿠키 자동 전송 (`path=/storage`)    | ✅        | ✅ (`/storage/*`만)  |

> **설계 원칙:**
> - **AccessToken을 쿠키에 넣지 않는 이유:** CSRF 공격에 취약해짐. Bearer 헤더는 브라우저가 자동 전송하지 않음.
> - **RefreshToken을 sessionStorage에 넣지 않는 이유:** XSS 공격에 취약해짐. HttpOnly 쿠키는 JS 접근 불가.
> - **StorageToken 쿠키의 `path=/storage` 스코프:** `@font-face` 등 스크립트 접근이 불가능한 요청에서만 쿠키가 전송되어 CSRF 위험 최소화.

### 쿠키 설정 상세

| 쿠키 이름         | 속성                                                            | 목적                          |
|-------------------|----------------------------------------------------------------|-------------------------------|
| `refresh_token`   | `HttpOnly; Secure(프로덕션); SameSite=Lax; Path=/auth; Max-Age=14일` | Refresh Token 전송/Rotation  |
| `access_token`    | `HttpOnly; Secure(프로덕션); SameSite=Lax; Path=/storage; Max-Age=7일` | 스토리지 파일 접근용          |

> **SameSite=Lax 선택 이유:**
> - `Strict`은 외부 링크에서의 첫 접속 시 쿠키가 전송되지 않아 UX 저하.
> - `None`은 CSRF 완전 방어 불가.
> - `Lax`는 안전한 탑레벨 내비게이션에서만 쿠키 전송, `POST` 등 상태 변경 요청에는 미전송.
> - `path` 스코핑(`/auth`, `/storage`)으로 추가 방어 계층 제공.

### 권장 보안 설정

1. **Access Token**: 메모리에만 저장. 만료 시간을 짧게(1시간) 유지.
2. **Refresh Token**: HttpOnly 쿠키로 자동 관리. JS에서 접근 불가.
3. **Storage Token**: HttpOnly 쿠키로 `@font-face` 접근 지원. `path=/storage`로 스코프 제한.
4. **HTTPS 필수**: 모든 인증 요청은 HTTPS로만 전송. `Secure` 쿠키 속성은 프로덕션에서만 활성화.
5. **비밀번호**: bcrypt로 해시 저장. 평문 저장 금지.
6. **시크릿 키**: 256비트 이상의 랜덤 문자열 사용. 환경 변수로 관리.
7. **CORS**: `CORS_ORIGIN`에 정확한 오리진을 설정. `credentials: true`와 `*` 와일드카드는 동시 사용 불가.

### 활성화 즉시 차단 메커니즘

```
관리자가 UserRole.isUse = false로 변경
      │
      ▼
┌──────────────────────────────────────────────┐
│ 기존 Access Token은 서명은 유효하지만,       │
│ verifyAccessToken이 매 요청마다              │
│ DB에서 UserRole.isUse를 재조회하므로         │
│ 즉시 401 Unauthorized 반환                    │
│                                              │
│ 기존 Refresh Token으로 갱신 시도 시에도      │
│ refresh()에서 동일한 검증 수행 → 401 반환     │
│                                              │
│ 결과: 비활성화 즉시 모든 API 접근 차단        │
└──────────────────────────────────────────────┘
```

### Refresh Token 회수 (Revoke)

```
POST /auth/logout (Cookie: refresh_token 또는 body { refreshToken })
      │
      ▼
refreshToken = req.cookies.refresh_token ?? req.body.refreshToken
      │
      ▼
if (refreshToken):
    DB user_token 테이블에서 해당 레코드 삭제 (best-effort)
      │
      ▼
res.clearCookie("refresh_token", { path: "/auth" })
      │
      ▼
204 No Content + Set-Cookie: refresh_token (삭제)

이후 해당 Refresh Token으로 갱신 시도 시
  → "Invalid or expired refresh token" 에러
```

> 브라우저 클라이언트는 `credentials: 'include'`만으로 쿠키 기반 로그아웃이 가능합니다.
> API 클라이언트(쿠키 불가 환경)는 body에 `refreshToken`을 포함해야 합니다.

### Refresh Token Rotation (단일 세션 정책)

서버는 **단일 세션 정책(Single-Session Policy)**을 적용합니다:

1. **로그인 시**: 해당 사용자의 기존 Refresh Token을 모두 삭제한 후 새 토큰 쌍을 발급합니다.
2. **Refresh 시**: 기존 Refresh Token을 즉시 삭제한 후 새 토큰 쌍을 발급합니다.

```
POST /auth/login  또는  POST /auth/refresh
(credentials: include)
      │
      ▼
userToken.deleteMany({ userUid })  ← 기존 토큰 전부 삭제
      │
      ▼
새 Access Token 발급 (응답 본문)
새 Refresh Token 발급 (Set-Cookie: HttpOnly)
      │
      ▼
userToken.create({ userUid, refreshToken, expiresAt })
```

**보안 효과:**
- 동일 계정의 이전 세션이 자동으로 무효화됩니다.
- Refresh Token 탈취 시 1회 사용 후 기존 토큰이 무효화되어 재사용이 불가합니다.
- 브라우저는 `Set-Cookie`를 통해 새 `refresh_token`을 자동 저장합니다.
- API 클라이언트(쿠키 불가 환경)는 body 폴백으로 `refreshToken`을 직접 관리해야 합니다.

---

## 부록: AuthUserEntity 타입 정의

```typescript
// auth.types.ts
import { UserInfo } from "@/generated/client";

type AuthUserEntity = Omit<UserInfo, "password"> & {
  companyUid: string;       // DeptInfo를 통해 조회한 소속 회사 UID
  companyName: string;      // DeptInfo → CompanyInfo를 통해 조회한 소속 회사 이름
  deptName: string;         // DeptInfo를 통해 조회한 소속 부서 이름
  mediaUid: string | null;  // UserRole의 배정 매체 UID (null = 미배정)
  mediaName: string | null; // MediaInfo를 통해 조회한 배정 매체 이름 (null = 미배정)
  isAdmin: boolean;         // 관리자 권한 여부
  isPlanner: boolean;      // 기획자 권한 여부
  isEditor: boolean;        // 편집자 권한 여부
  isUse: boolean;           // 사용자 활성화 상태
};
```

### `req.user` 타입 확장 (Express)

```typescript
// express.d.ts
declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      scopeCompany?: CompanyInfo;     // 관리자 라우트에서 설정
      scopeMedia?: MediaInfo & {      // 관리자 라우트에서 설정
        company: { name: string };
      };
    }
  }
}
```

`authenticate` 미들웨어가 `req.user`를 설정하면, 이후 미들웨어와 컨트롤러에서
`req.user.companyUid`, `req.user.isAdmin` 등의 필드에 안전하게 접근할 수 있습니다.