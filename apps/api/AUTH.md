# AUTH.md — paper-gen API 인증 가이드

다른 개발자가 API의 auth 모듈을 이용하여 인증을 구현할 때 필요한 모든 정보를 제공합니다.

> **Source implementation takes priority.** 이 문서는 `src/modules/auth/` 소스 코드를 기준으로 작성되었습니다. 문서와 코드가 충돌하면 코드가 맞습니다.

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
11. [부록: 타입 정의](#부록-타입-정의)

---

## 1. 아키텍처 개요

### 모듈 구조

```
auth/
├── auth.types.ts              # AuthUserEntity, TokenPair 타입 정의
├── auth.service.ts            # 핵심 인증 로직 (login, refresh, logout, verifyAccessToken, changePassword, releaseAllLocks)
├── auth.controller.ts         # HTTP 요청/응답 어댑터 (쿠키 설정/삭제 포함, 감사 로그 기록)
├── auth.middleware.ts         # authenticate 미들웨어 (쿠키 기반 + 자동 Refresh Rotation, in-flight dedup + grace cache)
├── auth.route.ts              # Express 라우터 + DI 어셈블리
├── auth-codes.ts              # 머신 판독용 에러 코드
├── cookie-options.ts          # ACCESS_COOKIE_OPTIONS, REFRESH_COOKIE_OPTIONS
└── express.d.ts               # Express Request.user / scopeCompany / scopeMedia / requestId 타입 확장
```

### 의존성 방향

```
Route → Controller → Service → (Prisma + jose + bcrypt)
                 ↓
   authenticate 미들웨어 (Service 사용)
                 ↓
   LogService (감사 로그 — login/logout/changePassword/releaseAllLocks 기록)
```

`auth.route.ts`에서 `AuthService` 인스턴스를 하나 생성하고, 이를 `AuthController`, `createAuthenticate`에 주입합니다. 생성된 `authenticate` 미들웨어는 다른 모든 모듈 라우터(`/storage` 포함)에서 import하여 사용합니다.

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

핵심 관계:
- `UserInfo` → `DeptInfo` → `CompanyInfo` (사용자의 소속 회사)
- `UserRole` → `MediaInfo` → `CompanyInfo` → `CompanyRole` (사용자의 매체 소속 회사)
- `CompanyRole.isUse`: 회사의 활성화 상태 (1:1 관계, `@@unique([companyUid])`)
- `UserRole.isUse`: 사용자의 활성화 상태
- `UserRole.mediaUid`: `null`이면 매체 미배정, `null`이 아니면 매체 배정
- `UserToken.refreshToken`: 발급된 refresh token (DB 저장, `@unique`)
- `UserToken.sessionId`: 해당 토큰 쌍의 세션 ID (access token `sid` 클레임과 비교)

---

## 2. 토큰 메커니즘

### 이중 토큰 시스템 (쿠키 기반)

**중요:** 본 API는 Bearer 헤더가 아닌 **HttpOnly 쿠키**로 두 토큰을 모두 전송합니다. `Authorization` 헤더는 사용하지 않습니다.

| 항목             | Access Token                                | Refresh Token                              |
|------------------|---------------------------------------------|--------------------------------------------|
| **형식**         | JWT (HS256)                                 | JWT (HS256)                                |
| **용도**         | API 요청 인증                               | Access Token 자동 갱신 (Refresh Rotation)  |
| **전송 방식**    | HttpOnly 쿠키 (`access_token`, `path=/`)     | HttpOnly 쿠키 (`refresh_token`, `path=/`)   |
| **만료 시간**    | `JWT_ACCESS_EXPIRE` (기본 3600초 = 1시간)   | `JWT_REFRESH_EXPIRE` (기본 1209600초 = 14일) |
| **쿠키 지속**    | 세션 쿠키 (`maxAge` 없음, 브라우저 종료 시 삭제) | 영구 쿠키 (`maxAge` = `JWT_REFRESH_EXPIRE * 1000`ms) |
| **저장 위치**    | HttpOnly 쿠키 (JS 접근 불가)                 | HttpOnly 쿠키 (JS 접근 불가)               |
| **회수 가능**    | 아니오 (만료까지 유효, 활성화/세션 검증은 매 요청마다 수행) | 예 (DB 삭제로 즉시 무효화) + Rotation (사용 시 새 쌍 발급, 기존 토큰 무효화) |
| **XSS 안전**     | HttpOnly → JS 접근 불가                      | HttpOnly → JS 접근 불가                    |
| **CSRF 안전**    | `sameSite=lax` → 교차 사이트 요청 차단       | `sameSite=lax` → 교차 사이트 요청 차단      |

### 쿠키 옵션 (정확한 값)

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
  // maxAge 없음 → 세션 쿠키 (브라우저 종료 시 삭제)
}
```

> **`path: "/"`인 이유:** 프론트엔드가 Vite/nginx 같은 역방향 프록시 뒤에서 `/api` prefix를 제거하고 API로 포워딩하는 환경에서도 쿠키가 정상 전송되도록 모든 경로에서 쿠키가 전송됩니다.

### 토큰 라이프사이클

```
                    로그인 성공
                        │
                        ▼
              ┌─────────────────────────────┐
              │  기존 토큰 전부 삭제          │
              │  (single-session policy)      │
              ├──────────────────────────────┤
              │  새 sessionId 발급            │
              │  Access Token 발급 (sid 포함) │
              │  Refresh Token 발급 (sid 포함)│
              │  + DB에 Refresh 저장          │
              ├──────────────────────────────┤
              │  Set-Cookie: access_token    │
              │    (HttpOnly, path=/, 세션)   │
              │  Set-Cookie: refresh_token   │
              │    (HttpOnly, path=/, 영구)   │
              └────────┬─────────────────────┘
                       │
              ┌────────▼────────┐
              │  API 요청 수행   │◄──────────────────────────┐
              │  (쿠키 자동 전송) │                            │
              └────────┬────────┘                            │
                       │                                     │
              ┌────────▼────────┐                            │
              │  authenticate    │                            │
              │  미들웨어        │                            │
              └────────┬────────┘                            │
                       │                                     │
             ┌──────────┴──────────┐                         │
             │                     │                         │
        access_token            만료/무효                    │
        유효 검증                  │                         │
             │                     ▼                         │
             │       ┌──────────────────────────┐           │
             │       │  refresh_token 쿠키 확인  │           │
             │       │  → authService.refresh()  │           │
             │       └────────┬─────────────────┘           │
             │                  │                            │
             │       ┌────────▼─────────────────┐            │
             │       │  기존 토큰 삭제 (Rotation)  │            │
             │       │  새 Access + Refresh 발급   │            │
             │       │  (활성화 재검증)            │            │
             │       ├──────────────────────────┤            │
             │       │  Set-Cookie: access_token │            │
             │       │  Set-Cookie: refresh_token│            │
             │       └────────┬─────────────────┘            │
             │                  │                            │
             └──────────┬───────┘                            │
                        │                                    │
              ┌────────▼────────┐                            │
              │  sid 세션 검증   │                            │
              │  (token.sid === │                            │
              │  UserToken.     │                            │
              │  sessionId)     │                            │
              └────────┬────────┘                            │
                       │ 불일치 → 401 SESSION_REVOKED        │
              ┌────────▼────────┐                            │
              │  req.user 설정   │──────────────────────────┘
              │  next()          │
              └─────────────────┘

둘 다 실패:
  ┌──────────────────────────┐
  │  clearCookie: access_token │
  │  clearCookie: refresh_token│
  │  401 UNAUTHORIZED         │
  └──────────────────────────┘

로그아웃:
  ┌──────────────────────────────┐
  │  POST /auth/logout            │──► Cookie에서 refreshToken 읽기 (폴백: body)
  │  credentials: include         │──► access_token에서 userUid 추출 (best-effort)
  │                               │──► DB에서 Refresh Token 삭제
  │                               │──► releaseAllLocks(userUid) — 5개 테이블 잠금 해제
  │                               │──► 감사 로그: LOGOUT + LOCK_RELEASE_ALL (해제된 잠금마다)
  │                               │──► clearCookie: access_token (path=/)
  │                               │──► clearCookie: refresh_token (path=/)
  │                               │──► 204 No Content
  └──────────────────────────────┘

비밀번호 변경:
  ┌──────────────────────────────┐
  │  POST /auth/change-password   │──► currentPassword bcrypt 검증
  │  authenticate 필요            │──► newPassword 해시 후 저장
  │                               │──► 해당 사용자의 모든 refresh token 삭제
  │                               │      (다른 세션은 재로그인 강제)
  │                               │──► 감사 로그: PASSWORD_CHANGE
  │                               │──► 204 No Content
  └──────────────────────────────┘

스토리지 접근 (폰트, 이미지, 레이아웃 JSON 등):
  ┌─────────────────────────────┐
  │  GET /storage/:type/:uid     │──► Cookie: access_token 자동 전송
  │  (authenticate 미들웨어)       │──► 만료 시 refresh_token으로 자동 갱신
  │                              │     (in-flight dedup + grace cache)
  │                              │──► 실패 시 clearCookie + 401 UNAUTHORIZED
  └─────────────────────────────┘
```

---

## 3. JWT 페이로드 구조

### Access Token 페이로드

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

| 필드              | 타입             | 설명                                        |
|-------------------|------------------|---------------------------------------------|
| `sub`             | `string`         | 사용자 UID (`UserInfo.uid`)                 |
| `sid`             | `string`         | 세션 ID (`UserToken.sessionId`과 비교) — 단일 활성 세션 강제 |
| `companyUid`      | `string`         | 소속 회사 UID (DeptInfo를 통해 조회)        |
| `mediaUid`        | `string \| null`  | 배정된 매체 UID (없으면 `null`)             |
| `isAdmin`         | `boolean`        | 관리자 권한 여부                             |
| `isPlanner`       | `boolean`        | 기획자 권한 여부                            |
| `isEditor`        | `boolean`        | 편집자 권한 여부                            |
| `isAd`            | `boolean`        | 광고 편집자 권한 여부                        |
| `isPrintControl`  | `boolean`        | 전송 권한 여부                                |
| `isUse`           | `boolean`        | 사용자 활성화 상태 (발급 시점 기준)          |
| `iat`             | `number`         | 발급 시간 (jose 자동 추가, UNIX 타임스탬프)  |
| `exp`             | `number`         | 만료 시간 (jose 자동 추가, UNIX 타임스탬프)  |

### Refresh Token 페이로드

```json
{
  "sub": "uuid-of-user",
  "sid": "uuid-of-session",
  "iat": 1720000000,
  "exp": 1721219600
}
```

Refresh Token은 `sub`와 `sid`만 포함합니다. 권한 정보는 매 갱신마다 DB에서 재조회합니다.

> **중요:** JWT에 포함된 `isUse`, `isAdmin` 등은 **발급 시점의 스냅샷**입니다.
> `verifyAccessToken`은 매 요청마다 DB에서 최신 상태를 재조회하므로,
> JWT 값과 실제 활성화 상태가 다를 경우 DB 상태가 우선합니다.

---

## 4. 인증 플로우

### 4.1 로그인 플로우

```
Client → POST /auth/login { loginId, password }
  │
  ├── bcrypt.compare(password, user.password)
  ├── UserRole 존재 확인 (NO_ROLE)
  ├── _assertActive(role)  ← 활성화 검증
  ├── issueTokens:
  │     ├── deleteMany: 기존 refresh token 전부 삭제 (single-session)
  │     ├── sid = randomUUID()  ← 새 세션 ID 발급
  │     ├── signAccess(payload + sid) → JWT (HS256, ACCESS_EXPIRE_SEC)
  │     ├── signRefresh(sub, sid)    → JWT (HS256, REFRESH_EXPIRE_SEC)
  │     └── DB에 refreshToken + sessionId 저장
  ├── 감사 로그: LOGIN
  ├── Set-Cookie: access_token  (ACCESS_COOKIE_OPTIONS)
  ├── Set-Cookie: refresh_token (REFRESH_COOKIE_OPTIONS)
  └── 200 { ok: true, data: null }
```

> **주의:** 로그인 응답 본문에는 토큰이 없습니다. `data: null`만 반환합니다. 두 토큰 모두 HttpOnly 쿠키로만 전달됩니다.
> 새 `sid`가 발급되므로, 이전 로그인에서 발급된(아직 만료되지 않은) access token은 즉시 `SESSION_REVOKED`로 거부됩니다.

### 4.2 API 요청 플로우 (authenticate 미들웨어)

```
Client → GET /any-protected-route (Cookie: access_token, refresh_token)
  │
  ├── 1. access_token 쿠키 시도
  │     ├── 존재 → verifyAccessToken(token)
  │     │     ├── JWT 검증 (jose, HS256)
  │     │     ├── DB에서 사용자 재조회 (uid, dept, userRoles)
  │     │     ├── 활성 UserToken 조회 (만료되지 않은 최신 토큰)
  │     │     ├── UserRole 존재 확인
  │     │     ├── _assertActive(role)  ← 매 요청마다 활성화 재검증
  │     │     ├── sid 검증: token.sid === activeToken.sessionId
  │     │     │     └── 불일치 → 401 SESSION_REVOKED (새 로그인이 세션 교체)
  │     │     ├── req.user = AuthUserEntity
  │     │     └── next()  ✓
  │     └── 없거나 실패 → 2단계로
  │
  ├── 2. refresh_token 쿠키 갱신 시도 (dedup + grace cache)
  │     ├── 존재 → authService.refresh(refreshToken)
  │     │     ├── JWT 검증 (jose) → sub, sid 추출
  │     │     ├── 트랜잭션 + pg_advisory_xact_lock(hashtext(userUid))
  │     │     │     (멀티 인스턴스 동시 갱신 직렬화)
  │     │     ├── DB에서 refreshToken 원자적 소비 (deleteMany)
  │     │     ├── 이미 소비된 경우: 현재 활성 토큰으로 access 재발급 (폴백)
  │     │     ├── 사용자 재조회 + _assertActive 재검증
  │     │     └── 새 토큰 쌍 발급 (기존 sid 유지) + DB 저장
  │     ├── Set-Cookie: access_token (새 값)
  │     ├── Set-Cookie: refresh_token (새 값)
  │     ├── verifyAccessToken(새 accessToken)
  │     ├── req.user = AuthUserEntity
  │     └── next()  ✓
  │
  └── 3. 둘 다 실패
        ├── clearCookie: access_token (path=/)
        ├── clearCookie: refresh_token (path=/)
        └── 401 { ok: false, message: "Unauthorized", code: "UNAUTHORIZED" }
```

> **자동 갱신 (Auto Refresh Rotation):** `/auth/refresh` 엔드포인트는 **존재하지 않습니다**. Refresh는 `authenticate` 미들웨어 내부에서 access token이 만료/무효일 때 자동으로 수행됩니다. 클라이언트는 refresh를 직접 호출할 필요가 없습니다. `/storage/*` 경로도 동일한 `authenticate` 미들웨어를 사용하므로 폰트/이미지/레이아웃 파일 요청 시에도 자동 갱신이 적용됩니다.

### 4.3 로그아웃 플로우

```
Client → POST /auth/logout (Cookie: access_token, refresh_token)
  │
  ├── Cookie에서 refreshToken 읽기
  │     └── 폴백: body에서 refreshSchema.parse(req.body).refreshToken
  │
  ├── access_token 쿠키에서 userUid 추출 (best-effort)
  │     └── verifyAccessToken(accessToken) → user.uid
  │     └── 실패해도 무시 (잠금 해제 안 됨, 허용되는 폴백)
  │
  ├── refreshToken이 있으면:
  │     └── service.logout(refreshToken, userUid)
  │           ├── DB에서 refreshToken 삭제 (이미 삭제된 경우 무시)
  │           └── releaseAllLocks(userUid)
  │
  ├── refreshToken이 없지만 userUid가 있으면:
  │     └── service.releaseAllLocks(userUid)
  │
  ├── 감사 로그: LOGOUT (+ 해제된 잠금마다 LOCK_RELEASE_ALL)
  ├── clearCookie: access_token (path=/)
  ├── clearCookie: refresh_token (path=/)
  └── 204 No Content
```

### 4.4 잠금 해제 (releaseAllLocks)

로그아웃 시 사용자가 보유한 모든 콘텐츠 잠금을 5개 테이블에서 해제합니다:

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

이는 사용자가 로그아웃해도 편집 잠금이 남아있지 않도록 보장합니다.

---

## 5. 활성화 검증 (Activation Checks)

`_assertActive` 메서드는 `login`, `refresh`, `verifyAccessToken` — 세 진입점 모두에서 호출됩니다.

```typescript
_assertActive(role): void {
  // 검사 1: 사용자 활성화
  if (!role.isUse)
    throw new HttpError(401, "User account is disabled", AUTH_CODES.USER_DISABLED);

  // 검사 2: 회사 활성화 (조건부 — 매체가 배정된 사용자만)
  if (role.mediaUid !== null && role.media) {
    const companyRole = role.media.company.companyRoles[0];
    if (companyRole && !companyRole.isUse)
      throw new HttpError(401, "Company account is disabled", AUTH_CODES.COMPANY_DISABLED);
  }
}
```

| 검사             | 조건                                                         | 에러 메시지                    | 에러 코드           | HTTP |
|------------------|--------------------------------------------------------------|--------------------------------|---------------------|------|
| 사용자 비활성화   | `UserRole.isUse === false`                                   | `"User account is disabled"`   | `USER_DISABLED`     | 401  |
| 회사 비활성화     | `UserRole.mediaUid !== null` AND `CompanyRole.isUse === false` | `"Company account is disabled"` | `COMPANY_DISABLED` | 401  |

> **중요한 뉘앙스:** 회사 활성화 검사는 `role.mediaUid !== null`인 경우에만 수행됩니다. 매체가 배정되지 않은 사용자(`mediaUid = null`)는 회사 검사를 건너뜁니다.

세 진입점에서 모두 호출되므로, 세션 도중 사용자나 회사가 비활성화되면 **즉시 차단**됩니다. 기존 토큰만으로는 충분하지 않습니다.

### 세션 단일화 검증 (Single Active Session)

`verifyAccessToken`은 활성화 검증 외에 **세션 검증**도 수행합니다:

1. Access token의 `sid` 클레임을 추출합니다.
2. 사용자의 만료되지 않은 최신 `UserToken`을 조회합니다 (`orderBy: createdAt desc`).
3. `token.sid !== activeToken.sessionId`이면 `401 SESSION_REVOKED`를 throw합니다.

이로 인해:

- **동일 계정의 새 로그인은 새 `sessionId`를 발급**하므로, 이전 세션의 access token은 JWT 만료 여부와 무관하게 즉시 무효화됩니다.
- Refresh rotation은 기존 `sid`를 유지하므로, 정상 갱신 흐름에서는 세션이 끊기지 않습니다.
- `refresh()`의 재사용 폴백(consumed token fallback)은 활성 토큰의 `sessionId`로 access token을 재발급하므로 같은 세션을 유지합니다.

| 상황                              | 결과                                          |
|-----------------------------------|-----------------------------------------------|
| 두 번째 브라우저에서 로그인        | 첫 번째 브라우저의 다음 요청 → `401 SESSION_REVOKED` |
| 정상 access → refresh 자동 갱신    | 같은 `sid` 유지 — 세션 유지                    |
| Refresh token 재사용 (동시 요청)   | dedup + 폴백으로 같은 세션 유지                |

---

## 6. API 엔드포인트 상세

### 엔드포인트 요약

| HTTP | Path                   | 미들웨어        | 인증 필요 |
|------|------------------------|-----------------|-----------|
| POST | `/auth/login`          | —               | 아니오    |
| POST | `/auth/logout`         | —               | 아니오    |
| GET  | `/auth/me`             | `authenticate`  | 예 (쿠키) |
| POST | `/auth/change-password`| `authenticate`  | 예 (쿠키) |

> `/auth/refresh`와 `/auth/storage-cookie` 엔드포인트는 **존재하지 않습니다**. Refresh는 `authenticate` 미들웨어 내부에서 자동 수행되며, storage 접근은 이미 `path=/`로 설정된 `access_token` 쿠키를 그대로 사용합니다.

### `POST /auth/login`

사용자 인증. `access_token`과 `refresh_token`을 HttpOnly 쿠키로 설정합니다.

활성화 검증이 토큰 발급 **전**에 적용됩니다. 계정이 비활성화되었거나 회사가 비활성화된 경우 `401`로 거부됩니다.

**요청 본문**

| 필드       | 타입     | 필수 | 검증        |
|------------|----------|------|-------------|
| `loginId`  | `string` | 예   | `min(1)`    |
| `password` | `string` | 예   | `min(1)`    |

**응답** `200`

```json
{
  "ok": true,
  "data": null
}
```

> 토큰은 응답 본문에 포함되지 않습니다. `Set-Cookie` 헤더로만 전달됩니다.

**Set-Cookie:**
- `access_token` — HttpOnly, Secure(production), SameSite=Lax, Path=`/`, 세션 쿠키 (maxAge 없음)
- `refresh_token` — HttpOnly, Secure(production), SameSite=Lax, Path=`/`, Max-Age=14일

**에러** `401` — 잘못된 자격 증명, 계정 비활성화, 또는 회사 비활성화.

### `POST /auth/logout`

로그아웃. Refresh Token을 DB에서 삭제하고, 모든 콘텐츠 잠금을 해제하며, 두 쿠키를 모두 삭제합니다.

**요청 본문** (선택 — 쿠키가 없을 때만 필요)

| 필드           | 타입     | 필수 | 검증        |
|----------------|----------|------|-------------|
| `refreshToken` | `string` | 아니오 | `min(1)`  |

> `refresh_token` 쿠키가 있으면 본문은 무시됩니다. 쿠키가 없을 때만 본문 폴백을 사용합니다.

**응답** `204 No Content` (빈 본문)

**Set-Cookie:** 두 쿠키 모두 `path=/`로 삭제됩니다:
- `clearCookie: access_token (path=/)`
- `clearCookie: refresh_token (path=/)`

### `GET /auth/me`

현재 인증된 사용자 정보 반환. `authenticate` 미들웨어 필요.

**응답** `200`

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

> `data`는 `AuthUserEntity` 타입입니다. `password` 필드는 제외됩니다.

**에러** `401` — 인증되지 않음 (쿠키 없음 또는 무효).

### `POST /auth/change-password`

인증된 사용자의 자기 비밀번호 변경. `authenticate` 미들웨어 필요.

`currentPassword`를 저장된 bcrypt 해시와 비교한 뒤 `newPassword`로 변경하고, **해당 사용자의 모든 refresh token을 삭제**합니다 — 다른 모든 세션(현재 세션의 refresh cookie 포함)이 재로그인하도록 강제합니다. 현재 access token은 만료 시까지 유효합니다.

**요청 본문** (`changePasswordSchema`)

| 필드               | 타입     | 필수 | 검증                                       |
|--------------------|----------|------|---------------------------------------------|
| `currentPassword`  | `string` | 예   | `min(1)`                                    |
| `newPassword`      | `string` | 예   | `min(8).max(128)`, `currentPassword`와 다름  |

> `newPasswordConfirm`은 서버 스키마에 없습니다 — 확인 일치는 클라이언트 책임입니다 (`createUserSchema`와 동일한 규약).

**응답** `204 No Content` (빈 본문)

**에러**

| HTTP | 코드                  | 원인                                        |
|------|-----------------------|----------------------------------------------|
| `401`| `USER_NOT_FOUND`      | 사용자가 DB에 존재하지 않음                   |
| `401`| `INVALID_CREDENTIALS` | `currentPassword` 불일치                     |
| `422`| `VALIDATION_ERROR`    | 검증 실패 (길이, 동일 비밀번호)               |

---

## 7. 클라이언트 통합 가이드

### 7.1 기본 원칙

1. **모든 요청에 `credentials: 'include'` 필수** — 쿠키 전송을 위해
2. **`Authorization` 헤더 사용 금지** — 본 API는 쿠키 기반 인증만 지원
3. **토큰을 JS에서 직접 다루지 금지** — HttpOnly 쿠키는 JS에서 접근 불가 (의도된 설계)
4. **Refresh 직접 호출 금지** — `authenticate` 미들웨어가 자동 갱신

### 7.2 로그인

```typescript
const response = await fetch("/api/auth/login", {
  method: "POST",
  credentials: "include",  // 필수: 쿠키 전송
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ loginId: "user@example.com", password: "password" }),
});

if (response.ok) {
  // 로그인 성공 — access_token, refresh_token 쿠키가 자동 설정됨
  // 응답 본문의 data는 null
  const me = await getCurrentUser();
}
```

### 7.3 인증 상태 확인

```typescript
async function getCurrentUser(): Promise<AuthUserEntity | null> {
  const res = await fetch("/api/auth/me", {
    credentials: "include",  // 필수
  });
  if (!res.ok) return null;  // 401 → 미인증
  const { data } = await res.json();
  return data;
}
```

> 페이지 새로고침 후 인증 상태를 복원하려면 `GET /auth/me`를 호출합니다. Access token이 만료되어도 `authenticate` 미들웨어가 refresh_token 쿠키로 자동 갱신하므로, 유효한 세션이 있으면 200을 반환합니다.

### 7.4 API 요청

```typescript
// 모든 보호된 엔드포인트 — credentials: "include"만 추가
const res = await fetch("/api/admin/dept", {
  credentials: "include",  // 필수
});
```

Refresh는 미들웨어가 자동 처리합니다. 클라이언트가 401을 받으면 세션이 완전히 만료된 것입니다 (refresh token도 무효).

### 7.5 로그아웃

```typescript
await fetch("/api/auth/logout", {
  method: "POST",
  credentials: "include",  // 필수: 쿠키 삭제를 위해
  // body 불필요 (refresh_token 쿠키가 있으면 자동 사용)
});
// 두 쿠키(access_token, refresh_token)가 삭제됨
```

### 7.6 비밀번호 변경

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
// 주의: 모든 refresh token이 삭제되므로, 다른 세션(기기)은 재로그인해야 합니다.
// 현재 세션의 access token은 만료 시까지 유효하며, 만료 후 재로그인이 필요합니다.
```

### 7.7 스토리지 접근 (폰트, 이미지, 레이아웃 JSON)

```typescript
// 프론트엔드는 fetch로 credentials: 'include'와 함께 호출
const res = await fetch("/api/storage/font/uuid", {
  credentials: "include",  // 필수: access_token / refresh_token 쿠키 전송
});
const buffer = await res.arrayBuffer();
// → FontFace API 등으로 로드
```

> `/storage/*` 경로는 다른 API 라우트와 동일하게 `authenticate` 미들웨어를 사용합니다. access token이 만료되어도 refresh_token 쿠키로 자동 갱신되므로, 별도의 토큰 갱신 처리가 필요 없습니다.

### 7.8 401 처리 패턴

```typescript
// 모든 fetch 호출에 대한 공통 401 처리
async function apiFetch(url: string, options: RequestInit = {}) {
  const res = await fetch(url, { ...options, credentials: "include" });
  if (res.status === 401) {
    // refresh token까지 만료 — 로그인 페이지로 리다이렉트
    window.location.href = "/login";
    throw new Error("Session expired");
  }
  return res;
}
```

---

## 8. 에러 처리

### 에러 응답 형태

모든 인증 에러는 `HttpError(status, message, code)`를 통해 발생하며, 글로벌 에러 핸들러가 다음 형태로 응답합니다:

```json
{
  "ok": false,
  "message": "User account is disabled",
  "code": "USER_DISABLED"
}
```

`code` 필드는 `HttpError`에 `code`가 있을 때만 포함됩니다. 모든 인증 에러는 `AUTH_CODES`를 통해 `code`를 포함합니다.

### 에러 코드 전체 목록

| 코드                    | HTTP | 메시지                              | 발생 상황                                |
|-------------------------|------|-------------------------------------|------------------------------------------|
| `INVALID_CREDENTIALS`   | 401  | `"Invalid credentials"`             | loginId/password 불일치                  |
| `USER_DISABLED`         | 401  | `"User account is disabled"`       | `UserRole.isUse === false`               |
| `COMPANY_DISABLED`      | 401  | `"Company account is disabled"`    | 매체 배정 사용자의 `CompanyRole.isUse === false` |
| `NO_ROLE`               | 401  | `"User has no role assigned"`      | UserRole 레코드 없음                     |
| `USER_NOT_FOUND`        | 401  | `"User not found"`                  | refresh/verify 시 사용자 DB 조회 실패    |
| `TOKEN_EXPIRED`         | 401  | `"Invalid or expired refresh token"`| refresh token DB 레코드 없음 또는 만료  |
| `INVALID_TOKEN`         | 401  | `"Invalid refresh token"`           | refresh token JWT 검증 실패              |
| `INVALID_TOKEN_PAYLOAD` | 401  | `"Invalid token payload"`           | access token에 `sub` 필드 없음          |
| `SESSION_REVOKED`     | 401  | `"Session revoked by a newer login"` | token `sid` ≠ 활성 `UserToken.sessionId` (새 로그인이 세션 교체) |
| `UNAUTHORIZED`          | 401  | `"Unauthorized"`                    | `authenticate` 미들웨어: access/refresh 토큰 모두 없음 또는 무효 |
| `AUTH_REQUIRED`         | 401  | `"Authentication required"`         | `requireUser` 가드: `req.user`가 설정되지 않음 (미들웨어 누락 시) |
| `ADMIN_REQUIRED`        | 403  | `"Admin access required"`           | `requireAdmin` 미들웨어: `isAdmin !== true` |

> `ADMIN_REQUIRED`는 auth 모듈이 아닌 `admin.middleware.ts`에서 사용되지만, `AUTH_CODES`에 정의되어 있습니다.

### Zod 검증 에러 (422)

요청 본문 검증 실패 시 글로벌 핸들러가 422를 반환합니다:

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

## 9. 환경 변수

| 변수                  | 소스 위치                         | 기본값             | 용도                               |
|-----------------------|-----------------------------------|--------------------|------------------------------------|
| `JWT_ACCESS_SECRET`   | `auth.service.ts:13`             | `"change-me"`      | Access token 서명 키 (HS256)      |
| `JWT_REFRESH_SECRET`  | `auth.service.ts:16`             | `"change-me"`      | Refresh token 서명 키 (HS256)      |
| `JWT_ACCESS_EXPIRE`   | `auth.service.ts:19`             | `3600` (1시간)     | Access token 만료 (초)            |
| `JWT_REFRESH_EXPIRE`  | `auth.service.ts:20`, `cookie-options.ts:3` | `1209600` (14일)   | Refresh token 만료 (초, 쿠키 maxAge에도 사용) |
| `PASSWORD_HASH_SALT`  | `auth.service.ts:21`             | `10`               | bcrypt salt rounds (changePassword 해시에 사용) |
| `NODE_ENV`            | `cookie-options.ts:4`            | —                  | `"production"`이면 `secure: true` 쿠키  |
| `ADMIN_ALLOWED_IPS`   | `app.ts:32`                      | `"127.0.0.1,::1"`  | `/system` 라우트 IP 화이트리스트   |
| `TRUST_PROXY`         | `app.ts:37`                      | —                  | Express trust proxy 설정 (역방향 프록시 환경) |
| `PORT`                | `app.ts:95`                      | `3000`             | 서버 포트                          |

> **운영 환경 필수:** `JWT_ACCESS_SECRET`과 `JWT_REFRESH_SECRET`을 강력한 랜덤 값으로 설정하세요. 기본값 `"change-me"`는 개발용입니다.

---

## 10. 보안 고려사항

### 쿠키 기반 인증의 보안 이점

1. **XSS 방어**: 두 토큰 모두 `HttpOnly` → JavaScript(`document.cookie`)에서 접근 불가. XSS 공격이 토큰을 탈취할 수 없음.
2. **CSRF 방어**: `sameSite=lax` → 교차 사이트 POST/PUT/DELETE 요청에서 쿠키 미전송. GET 요청은 허용되지만, 모든 상태 변경 엔드포인트는 POST/PATCH/PUT/DELETE이므로 안전.
3. **자동 갱신**: 클라이언트가 토큰을 직접 관리하지 않음 → 토큰 유실/누출 위험 감소.

### Single-Session Policy

`issueTokens`는 새 토큰 발급 전 `deleteMany`로 해당 사용자의 모든 기존 refresh token을 삭제합니다. 동일 계정의 새 로그인은 이전 세션의 refresh token을 무효화합니다.

### 단일 활성 세션 강제 (sessionId)

추가로, 로그인 시마다 새로운 `sessionId`가 발급되며 `verifyAccessToken`이 access token의 `sid` 클레임과 활성 `UserToken.sessionId`를 매 요청마다 비교합니다. 이전 세션의 access token은 **JWT 만료 여부와 무관하게 즉시** `SESSION_REVOKED`로 거부됩니다. 한 계정의 활성 세션은 항상 하나뿐입니다.

`changePassword`도 동일한 정책을 따릅니다 — 모든 refresh token을 삭제하여 다른 기기의 세션을 강제 종료합니다.

### Refresh Token Rotation

`refresh` 메서드는 사용 즉시 기존 refresh token을 DB에서 삭제하고 새 쌍을 발급합니다. 토큰 재사용(공격자가 탈취한 토큰 사용)을 감지하면 기존 토큰이 이미 삭제되어 있으므로 `TOKEN_EXPIRED` 에러로 실패합니다. 단, 멀티 인스턴스 환경에서 정상적인 동시 갱신(브라우저 탭 여러 개 등)은 `pg_advisory_xact_lock(hashtext(userUid))` 트랜잭션 직렬화 + 소비된 토큰 폴백(활성 토큰으로 access 재발급)으로 로그아웃되지 않도록 보장합니다.

### 매 요청마다 활성화 재검증

`verifyAccessToken`은 매 요청마다 DB에서 사용자 상태를 재조회합니다. JWT에 포함된 `isUse`/`isAdmin` 등은 발급 시점 스냅샷이며, DB 상태가 항상 우선합니다. 관리자가 사용자를 비활성화하면 즉시 모든 후속 요청이 차단됩니다.

### `path: "/"` 선택 이유

쿠키 `path`를 `/auth`로 제한하지 않고 `/`로 설정한 이유:
- 역방향 프록시(Vite/nginx)가 `/api` prefix를 제거하는 환경에서도 쿠키 정상 전송
- `/storage/*` 경로에서도 `access_token` / `refresh_token` 쿠키를 사용해야 함 (`authenticate` 미들웨어가 `/storage`에도 적용되므로)
- `sameSite=lax`와 `httpOnly`로 충분한 보안 보장

### 잠금 해제 보장

로그아웃 시 `releaseAllLocks`가 5개 테이블의 모든 잠금을 해제합니다. 사용자가 브라우저를 닫거나 세션이 만료되어도, 다음 로그인 시 이전 잠금이 남아있지 않습니다 (로그아웃 명시적 호출 시). 비정상 종료 시에는 잠금이 남을 수 있으며, 이는 별도 해제 엔드포인트로 처리해야 합니다.

---

## 부록: 타입 정의

### `AuthUserEntity` (auth.types.ts)

```typescript
import { UserInfo } from "@paper-gen/db";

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

### `AccessPayload` (auth.service.ts — 내부)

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

### Express Request 확장 (express.d.ts)

```typescript
import type { AuthUserEntity } from "./auth.types";

type MediaInfoWithCompany = import("@paper-gen/db").MediaInfo & {
  company: { name: string };
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      /** Company scope entity, set by validateSystemCompanyScope middleware (system routes). */
      scopeCompany?: import("@paper-gen/db").CompanyInfo;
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

### Prisma 모델 (인증 관련)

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
  mediaUid       String?  // null = 매체 미배정
  userUid        String  @unique  // 사실상 1:1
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