# MCP 인증 OAuth 2.1 전환 — 설계·구현 명세

> **상태**: 설계 확정·구현 전. 본 문서는 `docs/layout-agent-mcp.md`의 인증 관련 절
> (§4.1, §6, §9, §11, §12.1)를 대체하는 **구현 지침서**다. 구현 완료 후
> `layout-agent-mcp.md` 본체를 본 문서 결론에 맞춰 갱신하고, 본 문서는 참조용으로 남긴다.
> **코드 우선 원칙**: 이 문서와 코드가 충돌하면 코드가 진실이다.
>
> **독자**: 구현을 맡은 에이전트(그린필드 전제). 이 문서 하나 + 아래 필독 목록만으로
> 구현을 시작할 수 있어야 한다.

---

## 0. 구현 확정 사항 (설계 대비 변경)

> 구현 완료 시점의 실제 결정이다. 본문과 충돌하면 **코드가 진실**이며, 본문은 배경 설명으로 읽는다.

| 항목 | 본문 설계 | 구현 확정 |
|---|---|---|
| 동의 화면 세션 검증 | access 실패 시 probe가 refresh 쿠키를 직접 검증 | `AuthService.verifyRefreshSession()` 추가 — `verifyAccessToken`과 **활성/세션 검사 로직 공유**(중복·drift 없음). 회전·쿠키 쓰기 0, 최대 14일 |
| 설정 모듈 | `env.ts` + `constants.ts` | `config.ts` 하나로 통합 |
| SDK verifier | provider 내부 구현 | `verifier.ts`로 추출해 provider와 bearer가 공유 |
| 레거시 공존 | `OAUTH_MCP_DUAL` 플래그 + 헤더 경로 유지 | P3에서 레거시 완전 제거 — 플래그·`X-Agent-*`·`agent_credential` 삭제 |
| 감사 metadata 키 | `agentGrantUid` | `agentKey` + `oauthClientId` |
| `AgentContext` | `keyId` → `agentKey` | `{ agentKey, clientId: string \| null }` — P3 이후 `clientId`는 항상 값 |
| 인증 전 레이트리밋 env | `OAUTH_PREAUTH_IP_*` | `PREAUTH_RATE_LIMIT_BURST` / `PREAUTH_RATE_LIMIT_PER_MIN` (MCP·OAuth 공용) |
| 에러 코드 | `AGENT_DISABLED` 유지 | 미사용이 되어 제거 — RS 거부는 RFC 6750 `401 invalid_token` |
| DCR 클라이언트 | `none` + `client_secret_post` 허용 | **`none`만 허용**. SDK가 secret을 검증할 수 없는 조합을 등록 단계에서 차단하고, 검증 실패는 `400 invalid_client_metadata` |
| 기밀 클라이언트 인증 | SDK `authenticateClient` 사용 | `/token`·`/revoke` 앞에 `normalizeClientCredentials` — Basic을 bcrypt 검증 후 body로 투영. secret 없이 client_id만 보내는 우회 차단 |
| 만료 정리 | `sweep.ts` | 구현 — code(만료+1h), token(access 만료+14d), 1시간 `unref` 타이머 |
| E2E | `mcp-oauth.spec.ts` | 구현 — 동의·세션 불변·폐기 즉시성·audience·무세션, 실서버 실행은 환경 필요 |
| 관리 API 경로 | §8.10 | `/admin/oauth/{grants,clients}`, `/agent/grants` (일치) |
| 기계 클라이언트 | `client_secret_basic`, client↔grant 1:1 | 일치 |

---

## 목차

1. [시작하기 전 필독 목록](#1-시작하기-전-필독-목록)
2. [배경 — 현재 인증과 제거 대상](#2-배경--현재-인증과-제거-대상)
3. [목표·비목표·전체 수용 기준](#3-목표비목표전체-수용-기준)
4. [불변 조건 (Invariants)](#4-불변-조건-invariants)
5. [아키텍처 개요](#5-아키텍처-개요)
6. [MCP SDK 사용 계약 — 검증된 사실](#6-mcp-sdk-사용-계약--검증된-사실)
7. [데이터 모델 (Prisma)](#7-데이터-모델-prisma)
8. [모듈 규격 (파일별)](#8-모듈-규격-파일별)
9. [리소스 서버(RS) 교체 — mcp.route.ts](#9-리소스-서버rs-교체--mcproutets)
10. [AgentContext 전환 — 정확한 콜사이트 맵](#10-agentcontext-전환--정확한-콜사이트-맵)
11. [DTO 규격](#11-dto-규격)
12. [감사 로그](#12-감사-로그)
13. [에러 코드와 에러 응답 형식](#13-에러-코드와-에러-응답-형식)
14. [환경변수](#14-환경변수)
15. [UI 전환 (layout-ui)](#15-ui-전환-layout-ui)
16. [e2e·스크립트 전환](#16-e2e스크립트-전환)
17. [구현 순서 (P0~P3)](#17-구현-순서-p0p3)
18. [테스트 매트릭스](#18-테스트-매트릭스)
19. [문서 동기화 목록](#19-문서-동기화-목록)
20. [리스크·남은 결정](#20-리스크남은-결정)
21. [명시적 비범위](#21-명시적-비범위)
- [부록 A. 설계 결정 ID](#부록-a-설계-결정-id)
- [부록 B. 용어](#부록-b-용어)

---

## 1. 시작하기 전 필독 목록

구현 시작 전 **반드시** 이 순서로 읽는다. 본 문서는 이 규약들을 반복하지 않는다.

| 순서 | 문서 | 읽을 것 |
|---|---|---|
| 1 | `/AGENTS.md` | 전체 (프로젝트 구조, 안전 규칙, `layout-element` 승인 규칙) |
| 2 | `/RULES.md` | `#code-standards`, `#barrels`, `#logger`, `#dto`, `#contract-compliance` |
| 3 | `apps/api/AGENTS.md` | 전체 — **회사 격리(companyUid) 규칙**, 에러 코드 중앙화 |
| 4 | `apps/api/ARCHITECTURE.md` | 모듈 레이어 규칙 (route → controller → service) |
| 5 | `docs/layout-agent-mcp.md` | §2(구조), §4(MCP 표면), §6(기존 인증), §14(불변 제약 C-1~C-10) |
| 6 | 본 문서 | 전체 |

**코드 규칙 강조 (위반 시 리젝)**:

- 모든 함수/클래스/인터페이스에 JSDoc. `@param`·`@throws`·`@returns` 예외 없이 필수.
  분기가 많으면 `@example` 포함.
- `as any`, `@ts-ignore`, `@ts-expect-error` 금지.
- 에러 코드는 `packages/core/src/lib/error-codes.ts`에만 정의 (`ErrorCode.XXX` 상수만 사용).
- `packages/layout-element` **수정 금지** (C-1). 본 설계는 엔진을 건드리지 않는다.
- UI 컴포넌트는 `apps/layout-ui` 로컬이 아닌 경우 `@publix/ui` 소속 규칙 준수
  (본 설계의 다이얼로그 수정은 기존 layout-ui 파일 수정이므로 해당 없음).
- Prisma 스키마 변경 시 `docs/db-schema.md` 동기화 의무.
- 모든 관리 서비스 쿼리 `where companyUid` + `requireCredential`류 소유권 사후 확인.

---

## 2. 배경 — 현재 인증과 제거 대상

### 2.1 현재 상태 (2026-11 기준)

`/mcp/page-layout`은 장기 자격증명(`keyId` + `secret`)을 매 요청 헤더로 받아 bcrypt 대조한다.

| 구성 요소 | 위치 | 운명 |
|---|---|---|
| `verifyAgentCredentials` | `apps/api/src/modules/agent/agent-token.service.ts` | **P3 삭제** |
| `agentAuthMiddleware` (Basic/X-Agent 헤더) | `apps/api/src/modules/agent/agent-auth.middleware.ts` | **P3 삭제** |
| `AgentCredential` 테이블 | `packages/db/prisma/schema.prisma:884-900` | **P3 drop** |
| 관리자 CRUD `/admin/agent-credential` | `modules/agent/agent-credential.{route,controller,service}.ts` | P2 대체 |
| 셀프 `/agent/credential` | `modules/agent/agent-credential-self.*.ts` | P2 대체 |
| DTO | `packages/dto/src/agent/agent-credential.{schema,response}.ts` | P2 대체 |
| UI "에이전트 키" 탭 / "MCP 관리" | `apps/layout-ui/src/components/user/` | P2 대체 |
| `e2e/lib/api.ts` 자격증명 발급 + `lib/mcp.ts` 헤더 | `e2e/` | P2 전환 |
| `agentRateLimit` | `modules/agent/agent-rate-limit.middleware.ts` | 키만 교체, 유지 |

### 2.2 이 전환의 동기 (요약)

1. 장기 비밀 상시 전송 — TLS 종단·프록시 접근로그 노출 시 즉시 장기 권한 유출.
2. 인증 실패 경로가 레이트리밋 밖 (브루트포스 무제한, bcrypt CPU DoS).
3. 웹 커넥터(ChatGPT/Claude/Gemini)의 표준 발견·승인 UX와 맞물리는 OAuth가
   MCP 스펙(2025-06-18 이후)의 공식 경로.

---

## 3. 목표·비목표·전체 수용 기준

### 3.1 목표

- `keyId + secret`을 **완전히 제거**하고 `/mcp/page-layout` 인증을 OAuth 2.1로 단일화.
- **사용자 로그인 프로세스·세션 수명주기에 0행 변경** (§4 참조 — 이게 최우선 제약다).
- 폐기 즉시성 유지: grant/토큰 회수는 **다음 요청부터** 유효 (0초 창).
- 44개 MCP 도구 핸들러 코드 **무수정** (§10의 `AgentContext` 형태 보존).
- 대화형 커넥터(브라우저 리다이렉트) + 비대화형(e2e/스크립트/배치) 모두 OAuth로 커버.

### 3.2 비목표

- 회사별 외부 IdP 연동(테넌트별 AS) — 단일 AS + grant의 `companyUid`로 유지.
- Device Authorization Grant (RFC 8628) — 필요 시 후속.
- Token Exchange (RFC 8693), JWT access token + JWKS — 단일 프로세스 전제에서 불필요.
- 에이전트 저장 기능, 광고 지면 등 `layout-agent-mcp.md`의 다른 영역.

### 3.3 전체 수용 기준 (구현 완료의 정의)

1. `grep -rn "x-agent-secret\|X-Agent-Key-Id" apps/ packages/ e2e/` → 0건.
2. `agent_credential` 테이블 부재, `agent-token.service.ts`/`agent-auth.middleware.ts` 파일 부재.
3. 토큰 없는 `POST /mcp/page-layout` → 401 + `WWW-Authenticate: Bearer resource_metadata="…"`
   헤더, 그리고 PRM(`/.well-known/oauth-protected-resource/mcp/page-layout`)이
   `authorization_servers`를 올바르히 광고.
4. Playwright E2E: 로그인 브라우저에서 authorize → 동의 → code → token →
   도구 호출(읽기+쓰기+`frame.delete` 승인) → 연결 해제 후 다음 호출 401. 전부 통과.
5. **로그인 불침범 회귀**: OAuth 동의 전후로 `user_token` 행 수·`session_id`·
   다른 탭의 세션 유효성이 불변 (§18.3).
6. 기존 44 도구 단위 테스트가 `AgentContext` 주입부만 바꿔 전부 통과 (도구 코드 diff 0).
7. `pnpm typecheck` (apps/api, packages/dto, apps/layout-ui) 통과.

---

## 4. 불변 조건 (Invariants)

구현 중 언제라도 아래를 어기면 그 변경은 무효다.

| ID | 조건 | 검증 방법 |
|---|---|---|
| I-1 | `AuthService`의 `login`/`logout`/`refresh` 메서드와 `user_token` 쓰기 경로 **무수정** | `git diff apps/api/src/modules/auth/` → 본 설계가 요구하는 변경 0건 |
| I-2 | OAuth 흐름은 **새 사용자 세션을 만들지 않는다**. 사용자 쿠키를 **읽기만** 한다 | §8.4 `session-probe` — `res.cookie`/`authService.refresh` 호출 금지(정적 확인 + 회귀 테스트) |
| I-3 | MCP 토큰은 `/auth/*`·`/editor/*` 등 사용자 API에 사용 불가 | 토큰 저장 테이블(`oauth_token`) 분리 + 검증 미들웨어 분리 |
| I-4 | `AgentContext`의 의미(companyUid/userUid/scopes) 보존, 44 도구 무수정 | §10 콜사이트 맵 완수 + 도구 테스트 통과 |
| I-5 | 위임 신원(사용자·회사·scope·활성)의 진실은 계속 **서버 DB** | grant 매 요청 조회 (§8.6) |
| I-6 | 폐기는 다음 요청부터 유효 | §18.2 단위 테스트 |
| I-7 | WS 단일 전송, 세션 키 클라 발급·메모리 보관 (기존 C-7/C-8 그대로) | `live-session-client.ts` 세션 키 로직 무수정 — **식별자 필드명만** 교체 |

### 4.1 왜 `authenticate` 미들웨어를 OAuth 화면에 쓰면 안 되는가 (구현자 필독)

`apps/api/src/modules/auth/auth.middleware.ts:79-110`의 `authenticate`는
access token이 만료되면 **refresh 토큰을 회전하고 새 쿠키를 쓴다**:

```
access 만료 → dedupedRefresh(refresh_token) → authService.refresh()
           → res.cookie("access_token", …), res.cookie("refresh_token", …)
```

즉 이 미들웨어를 동의 화면에 쓰면 사용자의 토큰 쌍이 우리 흐름 안에서 교체된다.
**금지.** 대신 §8.4의 read-only 검증기를 쓴다. 쿠키 옵션은 `sameSite: "lax"`
(`apps/api/src/modules/auth/cookie-options.ts`)이므로 커넥터의 최상위 GET
리다이렉트에 쿠키가 그대로 실린다 — 별도 우회 장치 불필요.

---

## 5. 아키텍처 개요

### 5.1 역할

- **AS(Authorization Server)**: 우리 API 자체 (`apps/api/src/modules/oauth/`).
  SDK(`@modelcontextprotocol/sdk` 1.32.2)의 `mcpAuthRouter`를 루트에 마운트하고,
  `OAuthServerProvider` 구현체만 우리 DB에 맞게 작성한다 (§6).
- **RS(Resource Server)**: `/mcp/page-layout`. `requireBearerAuth` + grant 조회.
- **토큰 형식**: **opaque** (32바이트 랜덤, DB에 SHA-256 해시 저장). JWT 아님 (부록 A, O-1).
- **테넌트**: 단일 AS. 회사 격리는 grant 행의 `companyUid`가 담당.

### 5.2 엔드포인트 지도

| 경로 (루트 마운트) | 용도 | 구현 |
|---|---|---|
| `GET /.well-known/oauth-protected-resource/mcp/page-layout` | PRM 발견 | SDK (resourceServerUrl 지정 시 자동) |
| `GET /.well-known/oauth-authorization-server` | AS 메타데이터 | SDK (자동) |
| `GET /register` | DCR (RFC 7591) | SDK → 우리 `clientsStore.registerClient` |
| `GET /authorize` | 인가 요청 → 동의 화면 | SDK 검증 후 → 우리 `provider.authorize` |
| `POST /authorize/confirm` | 동의 제출 → code 발급 → 302 | **우리 라우터** (SDK 라우터 **앞에** 마운트) |
| `POST /token` | code/refresh 교환 | **우리 CC 인터셉터** → SDK `tokenHandler` |
| `POST /revoke` | 토큰 철회 | SDK → 우리 `provider.revokeToken` |
| `POST /mcp/page-layout` | MCP (RS) | §9 |
| `GET /admin/oauth/client` 등 | 관리자(기계 클라이언트·grant) | §8.10 |
| `GET /agent/grant` 등 | 셀프 연결 관리 | §8.10 |

> **주의 — 루트 마운트인 이유**: SDK는 `token_endpoint`를
> `new URL('/token', issuer)`로 계산한다(절대 경로 → 항상 루트). 서브패스(`/oauth/…`)에
> 마운트하면 메타데이터 광고와 실제 핸들러 위치가 어긋난다. 그러므로
> `app.use(mcpAuthRouter({ issuerUrl: OAUTH_ISSUER, … }))`를 **루트에** 마운트하고,
> 기존 라우트(`/auth`, `/admin`, …)와의 충돌이 없음을 확인했다.

### 5.3 시퀀스 — 대화형 (authorization_code + PKCE)

```
MCP Client                 API(AS)                        브라우저(사용자)
   │ POST /mcp/page-layout ────────────────▶ 401 + WWW-Authenticate(resource_metadata)
   │ GET /.well-known/oauth-protected-resource/mcp/page-layout → PRM
   │ GET /.well-known/oauth-authorization-server → AS 메타데이터
   │ POST /register (최초 1회) → client_id (public, PKCE)
   │ GET /authorize?response_type=code&client_id&redirect_uri
   │   &scope=layout:read+layout:write&state&code_challenge&method=S256&resource=… ─┐
   │                                                                              │ (최상위 GET, Lax 쿠키 전송)
   │                                    session-probe (read-only) ◀────────────────┘
   │                                    세션 없음 → 안내 HTML (로그인 유도 안 함, 종료)
   │                                    세션 있음 → 동의 HTML (HMAC 폼 + CSRF 쿠키)
   │ POST /authorize/confirm ◀─────────────────── 사용자 "승인" 클릭
   │   (Origin 검증 + CSRF + HMAC 폼 검증 + session-probe 재확인)
   │   → AgentGrant upsert + OAuthAuthorizationCode 생성
   │   ← 302 redirect_uri?code=…&state=…
   │ POST /token (grant_type=authorization_code, code_verifier, client_id)
   │   ← { access_token(15m), token_type:"Bearer", expires_in:900,
   │        refresh_token(14d), scope }
   │ POST /mcp/page-layout  Authorization: Bearer <access>
   │   → requireBearerAuth → verifyAccessToken → grant 조회 → req.agent → 44 도구
```

### 5.4 시퀀스 — 비대화형 (client_credentials)

e2e·`agent-smoke`·`agent-e2e`·배치용. **관리자가 사전 발급**한다(기존 D-26
"관리자 대행 발급" 유스케이스의 후계):

```
관리자: POST /admin/oauth/client  (isMachine:true, 위임 userUid 지정)
        → client_id + client_secret(1회 평문) + 자동으로 AgentGrant 1개 생성
        (client ↔ grant 1:1 — 부록 A, O-7)
클라이언트: POST /token  grant_type=client_credentials
            Authorization: Basic base64(client_id:client_secret)
        → access(15m) + refresh(14d)  ※ 표준 CC에는 refresh가 없으나 내부 확장으로
          발급한다(부록 A, O-14). 없으면 15분마다 관리자 개입이 필요해진다.
클라이언트: Bearer로 /mcp 호출. 만료 시 refresh_token으로 갱신(대화형과 동일 경로).
```

> **SDK는 CC를 지원하지 않는다.** `handlers/token.js`가
> `client_credentials`를 `unsupported_grant_type`으로 거부한다(§6 검증 사실 O-13).
> 그래서 `POST /token`에 **우리 인터셉터를 SDK 핸들러 앞에** 마운트한다(§8.8).
> AS 메타데이터의 `grant_types_supported`는 SDK가
> `['authorization_code','refresh_token']`으로 하드코딩하므로 CC는 광고하지 않는다 —
> CC 클라이언트는 전부 우리 소유(스크립트/e2e)이므로 발견 불필요 (부록 A, O-15).

---

## 6. MCP SDK 사용 계약 — 검증된 사실

구현자는 아래를 재검증 없이 신뢰해도 된다 (SDK 1.32.2, `node_modules` .d.ts/.js 직독).

| ID | 사실 |
|---|---|
| F-1 | `mcpAuthRouter(options)`는 루트 상대 경로에 마운트한다: `/authorize`, `/token`, `/register`(`clientsStore.registerClient` 존재 시), `/revoke`(`provider.revokeToken` 존재 시), `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource${rsPath}` (`resourceServerUrl` 지정 시, rsPath = 리소스 URL의 path) |
| F-2 | `OAuthServerProvider` 필수 메서드: `clientsStore`(getter), `authorize(client, params, res)`, `challengeForAuthorizationCode(client, code)`, `exchangeAuthorizationCode(client, code, codeVerifier?, redirectUri?, resource?)`, `exchangeRefreshToken(client, refreshToken, scopes?, resource?)`, `verifyAccessToken(token): AuthInfo`, 선택 `revokeToken(client, request)`, 선택 `skipLocalPkceValidation` |
| F-3 | SDK `authorize` 핸들러가 먼저 검증한다: `response_type=code`, `code_challenge` 필수, `code_challenge_method === "S256"`, `redirect_uri` 정확 일치(등록된 목록), client 존재. 통과 후 `provider.authorize` 호출 — **우리는 사용자 인증+동의 UI+리다이렉트만 구현** |
| F-4 | SDK `token` 핸들러: `authorization_code` 그랜트에서 PKCE를 **로컬 검증**(`challengeForAuthorizationCode` ↔ `code_verifier`)한 뒤 `exchangeAuthorizationCode` 호출(이때 code_verifier는 전달하지 않음). `client_credentials`는 **거부**(unsupported_grant_type) |
| F-5 | `requireBearerAuth({ verifier, requiredScopes?, resourceMetadataUrl?, expectedResource? })` → 401 시 `WWW-Authenticate: Bearer resource_metadata="…"` 자동 생성. `expectedResource` 설정 시 `AuthInfo.resource`와 문자열 비교(프래그먼트·트레일링 슬래시 무시)해서 불일치 토큰 거부 |
| F-6 | `AuthInfo = { token, clientId, scopes: string[], expiresAt?(epoch 초), resource?: URL, extra?: Record<string, unknown> }` — **`extra`에 위임 신원을 실는다** |
| F-7 | `OAuthRegisteredClientsStore`: `getClient(clientId)` 필수, `registerClient(client)?` 선택(DCR 노출 여부) |
| F-8 | SDK 토큰 에러 응답은 `{ error, error_description }` (RFC 6749 형식). 전역 `HttpError`/`{ok:false,code}` 봉투를 **타면 안 된다** (§13) |

---

## 7. 데이터 모델 (Prisma)

`packages/db/prisma/schema.prisma`에 추가. **P1에서 추가 마이그레이션**,
`agent_credential` drop은 **P3의 별도 마이그레이션**으로 분리한다
(`pnpm db:migrate` 는 AGENTS.md상 사용자 승인 필요 — 구현 에이전트는
스키마와 마이그레이션 파일까지만 준비하고 실행 승인을 요청한다).

```prisma
/// OAuth 2.1 클라이언트(커넥터). 대화형(public+PKCE)과 기계형(confidential) 모두.
model OAuthClient {
  uid               String   @id @default(uuid())
  clientId          String   @unique @map("client_id")          // `mcp_<uuid>`
  clientSecretHash  String?  @map("client_secret_hash")          // bcrypt; public이면 null
  name              String
  redirectUris      String[] @map("redirect_uris")
  grantTypes        String[] @map("grant_types")                 // "authorization_code" | "refresh_token" | "client_credentials"
  tokenAuthMethod   String   @map("token_auth_method")           // "none" | "client_secret_post" | "client_secret_basic"
  registrationSource String   @map("registration_source")        // "dcr" | "admin"
  isMachine         Boolean  @default(false) @map("is_machine") // true = CC 전용
  isUse             Boolean  @default(true) @map("is_use")
  createdByUserUid  String?  @map("created_by_user_uid")         // admin 발급 시 발급자
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")

  @@map("oauth_client")
}

/// 위임 단위. 기존 AgentCredential의 역할(사용자 귀속·scope·활성)을 계승 (D-19).
model AgentGrant {
  uid           String    @id @default(uuid())                    // `gr_<uuid>` = agentKey
  clientUid     String    @map("client_uid")
  companyUid    String    @map("company_uid")
  userUid       String    @map("user_uid")                        // 위임된 사람
  scopes        String[]                                        // ["layout:read","layout:write"] 부분집합
  isUse         Boolean   @default(true) @map("is_use")
  expiresAt     DateTime? @map("expires_at")
  lastUsedAt    DateTime? @map("last_used_at")
  consentedAt   DateTime  @map("consented_at")                    // 최근 동의 시각
  revokedAt     DateTime? @map("revoked_at")
  revokedReason String?   @map("revoked_reason")
  createdAt     DateTime  @default(now()) @map("created_at")
  updatedAt     DateTime  @updatedAt @map("updated_at")

  @@unique([clientUid, userUid])   // 대화형: (커넥터, 사용자) 1개. 기계형: client↔grant 1:1이므로 자동 성립
  @@index([companyUid, isUse])
  @@index([userUid])
  @@map("agent_grant")
}

/// 인가 코드. 평문은 절대 저장하지 않는다(SHA-256 해시).
model OAuthAuthorizationCode {
  codeHash            String   @unique @map("code_hash")
  clientUid           String   @map("client_uid")
  grantUid            String   @map("grant_uid")
  redirectUri         String   @map("redirect_uri")
  scopes              String[]
  codeChallenge       String   @map("code_challenge")
  codeChallengeMethod String   @map("code_challenge_method")       // 항상 "S256"
  resource            String                                          // RFC 8707 대상
  expiresAt           DateTime  @map("expires_at")                  // 발급+60s
  usedAt              DateTime? @map("used_at")
  createdAt           DateTime  @default(now()) @map("created_at")

  @@index([expiresAt])
  @@map("oauth_authorization_code")
}

/// 토큰 1쌍(발급 1회 = 1행). opaque — 평문 미저장, SHA-256 해시.
model OAuthToken {
  uid              String    @id @default(uuid())
  tokenFamilyId    String    @map("token_family_id")   // 재사용 감지·일괄 폐기 단위
  grantUid         String    @map("grant_uid")
  clientUid        String    @map("client_uid")
  accessTokenHash  String    @unique @map("access_token_hash")
  accessExpiresAt  DateTime  @map("access_expires_at")
  refreshTokenHash String?   @unique @map("refresh_token_hash")   // CC 확장 포함
  refreshExpiresAt DateTime? @map("refresh_expires_at")
  scopes           String[]
  resource         String                                    // 토큰 audience (MCP_RESOURCE_URL)
  lastUsedAt       DateTime? @map("last_used_at")           // 60초 스로틀 갱신 (O-11)
  rotatedAt        DateTime? @map("rotated_at")             // refresh 회전 완료 표시
  revokedAt        DateTime? @map("revoked_at")
  createdAt        DateTime  @default(now()) @map("created_at")

  @@index([grantUid, revokedAt])
  @@index([tokenFamilyId])
  @@index([accessExpiresAt])
  @@map("oauth_token")
}
```

### 7.1 만료 정리 (sweep)

`modules/oauth/sweep.ts` — `setInterval` 1시간(토큰), 10분(코드), `.unref()`:

- `oauth_token`: `accessExpiresAt < now - 14d` 인 행 삭제 (회전 이력 보존 창).
- `oauth_authorization_code`: `expiresAt < now - 1h` 삭제.
- 삭제는 일괄 `deleteMany`. 단일 인스턴스 전제(`LiveSessionHub`와 동일 제약,
  §20-R3 참조). 시작 로그 1회(`createLogger("oauth")`).

---

## 8. 모듈 규격 (파일별)

새 모듈 트리:

```
apps/api/src/modules/oauth/
├── env.ts               # 설정 로딩·검증
├── constants.ts         # TTL·scope·resource 상수
├── errors.ts            # RFC 6749 에러 응답 유틸
├── token.util.ts        # 토큰/코드 생성 + SHA-256 해시
├── session-probe.ts     # ★ read-only 세션 검증기 (I-2 핵심)
├── consent.payload.ts   # 동의 폼 HMAC 서명/검증
├── consent.page.ts      # 동의·안내 HTML 렌더
├── client.store.ts      # OAuthRegisteredClientsStore 구현 (DCR 포함)
├── provider.ts          # OAuthServerProvider 구현 (AS 심장)
├── cc.token.ts          # client_credentials 인터셉터 (SDK 핸들러 앞)
├── bearer.ts            # req.auth → req.agent 어댑터 (RS)
├── token.service.ts     # 발급·회전·재사용 감지·재회로의 Prisma 트랜잭션
├── grant.service.ts     # grant CRUD (관리자/셀프)
├── grant.controller.ts  # 관리자 컨트롤러
├── grant-self.controller.ts
├── grant.route.ts       # /admin/oauth, /agent/grant 라우트 조립
├── rate-limit.ts        # pre-auth(IP) + per-grant 버킷
└── sweep.ts             # 만료 정리
```

레이어 규칙은 기존대로: route → controller → service → Prisma. 아래 각 파일의
"규격"은 계약이고, 시그니처는 예시다 — 규칙(RULES.md)에 맞게 다듬되
**동작 요구사항은 변경 불가**.

### 8.1 `env.ts` / `constants.ts`

```ts
export const OAUTH_ISSUER = process.env.OAUTH_ISSUER ?? "http://localhost:3000"; // 트레일링 슬래시 금지, 검증
export const MCP_RESOURCE_URL = process.env.MCP_RESOURCE_URL ?? `${OAUTH_ISSUER}/mcp/page-layout`;
export const ACCESS_TTL_SEC = Number(process.env.OAUTH_ACCESS_EXPIRE_SEC ?? 900);
export const REFRESH_TTL_SEC = Number(process.env.OAUTH_REFRESH_EXPIRE_SEC ?? 1209600); // 14일 — human 정책과 동일
export const CODE_TTL_SEC = 60;
export const CONSENT_PAYLOAD_TTL_MS = 10 * 60_000;
export const CONSENT_HMAC_SECRET = process.env.OAUTH_CONSENT_HMAC_SECRET; // 32자 미만이면 시작 시 throw
export const LAST_USED_THROTTLE_MS = 60_000;
export const OAUTH_SCOPES = ["layout:read", "layout:write"] as const;      // @publix/dto AGENT_SCOPES 재수출
export const PRM_URL = `${OAUTH_ISSUER}/.well-known/oauth-protected-resource/mcp/page-layout`;
```

`MCP_RESOURCE_URL`은 반드시 `OAUTH_ISSUER`와 같은 호스트여야 한다(시작 시 검증).
배포 프록시가 공개 origin을 바꾸면 이 변수가 진실이다.

### 8.2 `errors.ts` — RFC 6749 응답 (전역 에러 핸들러 우회)

```ts
/**
 * OAuth 프로토콜 에러를 RFC 6749 §5.2 형식으로 응답한다.
 * @throws 없음 — 응답 후 처리 종료
 * @example sendOAuthError(res, 400, "invalid_grant", "Authorization code expired");
 */
export const sendOAuthError = (res: Response, status: number, error: string, description?: string): void;
```

- 사용 코드: `invalid_request`, `invalid_client`, `invalid_grant`, `invalid_scope`,
  `unsupported_grant_type`, `invalid_target`, `access_denied`, `server_error`.
- **`ErrorCode`/`HttpError`를 쓰지 않는다**(F-8). `/authorize*`, `/token`, `/revoke`
  경로에서는 절대 `next(error)`로 전역 핸들러에 넘기지 않고 이 함수로 응답한다.
- 반대로 MCP 도구 계층 오류는 기존 `ToolError`/`ErrorCode` 규약 그대로 (§13).

### 8.3 `token.util.ts`

```ts
/** 랜덤 토큰(43자 url-safe)을 생성한다. @returns 예: "kV3…-" (32바이트 base64url) */
export const generateToken = (): string; // randomBytes(32).toString("base64url")
/** SHA-256 해시(hex). DB 저장용. 평문은 반환값에 절대 포함하지 않는다. */
export const hashToken = (raw: string): string;
/** 클라이언트 식별자/비밀 생성: `mcp_<uuid>` / `cs_<base64url 32B>` */
export const generateClientId = (): string;
export const generateClientSecret = (): string;
```

### 8.4 `session-probe.ts` — ★ I-2의 핵심, 가장 주의해서 구현할 파일

```ts
export type ProbedSession = { userUid: string; userName: string; companyUid: string };

/**
 * 사용자의 기존 세션을 read-only로 검증한다. 세션을 만들거나 갱신하지 않는다 (I-2).
 * 1) access_token 쿠키 → authService.verifyAccessToken(기존 공개 메서드, 쓰기 없음)
 * 2) 실패 시 refresh_token 쿠키 → jose로 서명만 검증(JWT_REFRESH_SECRET 직접 읽음)
 *    + userToken 행 정확 일치 조회(활성 행 = 최신 세션) → userInfo/dept.companyUid 조회
 * 3) 둘 다 실패 → null
 * @throws 없음 — 무효는 null (호출부가 안내 HTML로 분기)
 * @example
 * const session = await probeSession(req);
 * if (session === null) { renderLoginPage(res); return; }
 */
export const probeSession = async (req: Request): Promise<ProbedSession | null>;
```

**하드 금지 목록 (코드 리뷰 체크리스트)**:

- `authService.refresh()` 호출 금지 — refresh 회전은 사용자 브라우저 요청(`authenticate`)만.
- `res.cookie(...)` 호출 금지 — 이 모듈은 쿠키를 쓰지 않는다.
- `auth/` 모듈 파일 수정 금지 — REFRESH_SECRET은 env(`JWT_REFRESH_SECRET`)에서 직접 읽어
  `jose.jwtVerify(refreshCookie, secret)`로 서명만 확인한다. 활성 행 검증:
  `prisma.userToken.findUnique({ where: { refreshToken } })` → 행 존재 + `expiresAt > now`
  → 그 행의 `userUid`로 `userInfo`(dept.companyUid, name, isUse) 조회.
  행이 없으면(=회전으로 소멸·최신 아님) null. **auth 모듈을 전혀 건드리지 않는다 (I-1).**
- 1) 경로의 `verifyAccessToken`은 이미 사용자 비활성(`_assertActive`)과 세션 승계
  (`SESSION_REVOKED`) 검사를 포함한다(`auth.service.ts:236-281`) — 재구현 금지.

### 8.5 `consent.payload.ts` / `consent.page.ts`

**stateless 동의 폼** (부록 A, O-13): GET `/authorize`에서 동의 화면을 렌더할 때
원본 인가 파라미터를 HMAC으로 서명해 hidden 필드에 담는다. 서버 저장소 불필요.

`consent.payload.ts`:

```ts
export type ConsentPayload = {
  clientId: string; redirectUri: string; scopes: string[];
  state?: string; codeChallenge: string; codeChallengeMethod: "S256";
  resource: string; userUid: string; exp: number;      // exp = now+10min
};
/** HMAC-SHA256 서명된 base64url 문자열을 만든다. @throws 없음 */
export const sealPayload = (p: ConsentPayload): string;
/** 검증·만료 확인. 서명 불일치·만료·userUid 불일치면 null. @returns 원본 또는 null */
export const openPayload = (sealed: string, expectedUserUid: string): ConsentPayload | null;
```

`consent.page.ts`:

- `renderConsentPage(res, { clientName, redirectHost, scopes, sealed, csrf })` —
  서버 렌더 HTML. **한국어**. 표시: 커넥터 이름, redirect 도메인(호스트만),
  scope를 문장으로("지면 읽기" / "지면 읽기+편집"), [승인][거부].
  `<meta name="robots" content="noindex">`, 인라인 CSS만, 외부 리소스 금지.
- `renderNeedLoginPage(res)` — "publix에 로그인된 브라우저에서 다시 시도하세요" +
  `${UI origin}` 링크. **로그인 화면을 대신 띄우지 않는다** (I-2, §20의 UX 비용).
- 폼 CSRF: GET 시 `res.cookie("oauth_csrf", randomToken(), { httpOnly: true,
  sameSite: "lax", path: "/authorize/confirm", maxAge: 10*60_000 })` + 동일 값을
  hidden `csrf` 필드에. POST에서 쿠키↔필드 일치 비교.
- POST 핸들러(`/authorize/confirm`) 순서:
  1. `Origin`(또는 `Referer` 호스트) === `OAUTH_ISSUER` 호스트 검증
  2. CSRF 쿠키↔필드 일치
  3. `openPayload` (서명·만료)
  4. `probeSession(req)` 재확인 — **null이면 안내 HTML**
  5. `clientUid`/`redirectUri`를 DB 원본과 재대조 (변조 2차 방어)
  6. 승인 → grant upsert + 코드 생성 + 감사(`AI_OAUTH_CONSENT`) →
     `302 redirect_uri?code=…&state=…`
  7. 거부 → `302 redirect_uri?error=access_denied&state=…`

### 8.6 `token.service.ts` — 발급·회전·재사용 감지

```ts
export type IssuedTokens = {
  accessToken: string; refreshToken: string;
  tokenFamilyId: string; scopes: string[]; expiresIn: number;
};

/** code 교환: 코드 단일사용 클레임(조건부 update)+토큰 1쌍 발급. @throws OAuthGrantError(§8.2 코드) */
export const exchangeCode = (input: { clientId: string; code: string; redirectUri: string; resource?: string }): Promise<IssuedTokens>;
/** refresh 회전. 재사용 감지 시 family 전체 revoke 후 invalid_grant. */
export const exchangeRefresh = (input: { clientId: string; refreshToken: string; scopes?: string[]; resource?: string }): Promise<IssuedTokens>;
/** CC 발급(관리자가 만든 confidential client의 1:1 grant). */
export const exchangeClientCredentials = (input: { clientId: string; clientSecret: string; resource?: string }): Promise<IssuedTokens>;
/** Bearer 검증(§8.6 절차). 실패는 throw가 아니라 null — bearer.ts가 401 포장. */
export const verifyAccessToken = (raw: string): Promise<AuthInfo | null>;
/** access 또는 refresh 폐기(해시로 매칭, 이미 폐기면 무동작). */
export const revokeToken = (raw: string): Promise<void>;
```

**`verifyAccessToken` 절차 (매 요청, I-5/I-6)**:

1. `oauth_token.accessTokenHash === hashToken(raw)` AND `revokedAt: null` 조회
2. `accessExpiresAt > now` 확인
3. grant 조회: `isUse === true`, `revokedAt === null`,
   `expiresAt === null || expiresAt > now`
4. client 조회: `isUse === true`
5. `resource === MCP_RESOURCE_URL` (문자열 비교)
6. `lastUsedAt` 60초 스로틀 갱신(O-11) — 같은 요청에서 2회 조회 스킵 방지
7. 반환 `AuthInfo`:
   `{ token: raw, clientId, scopes: token.scopes, expiresAt: epoch초,
      resource: new URL(MCP_RESOURCE_URL),
      extra: { grantUid, userUid, companyUid, userName } }`
   — `userName`은 grant.userUid의 `userInfo.name`(없으면 `""`, 기존 parity).

**코드 단일사용 클레임 (race-safe)**:

```ts
const claimed = await prisma.oauthAuthorizationCode.updateMany({
  where: { codeHash, usedAt: null, expiresAt: { gt: new Date() } },
  data: { usedAt: new Date() },
});
if (claimed.count === 0) throw new OAuthGrantError("invalid_grant", "…");
```

**refresh 회전·재사용 감지**:

1. `refreshTokenHash`로 행 조회 → 없으면 `invalid_grant`
2. 행이 `rotatedAt !== null`이면 **재사용 감지**:
   `updateMany({ where: { tokenFamilyId, revokedAt: null }, data: { revokedAt: now } })`
   로 family 전체 폐기 후 `invalid_grant` (경고 로그 — 공격 징후)
3. 정상이면 클레임: `updateMany({ where: { uid, rotatedAt: null }, data: { rotatedAt: now } })`
   → `count === 0`이면 동시 이중 사용 → `invalid_grant`
4. 새 행 생성(같은 `tokenFamilyId`, 새 access+refresh) 반환. 요청된 `scope`는
   기존 token.scopes의 부분집합만 허용(초과 요청 시 `invalid_scope`).

**모든 발급 경로 공통**: `scopes`는 grant.scopes의 부분집합만.
`resource` 파라미터가 `MCP_RESOURCE_URL`과 불일치면 `invalid_target`,
**생략되면 `MCP_RESOURCE_URL`로 기본화**한다 (O-9 — 클라이언트 누락 관대성+
타 리소스로의 토큰 오용은 원천 차단).

### 8.7 `client.store.ts` — DCR 남용 방지 포함

`OAuthRegisteredClientsStore` 구현:

- `getClient(clientId)`: `oauth_client` 조회 → 없거나 `isUse === false`면 `undefined`.
  반환형은 SDK의 `OAuthClientInformationFull`로 매핑
  (`client_secret`은 **반환하지 않는다** — SDK의 클라이언트 인증 미들웨어가
  별도 검증하는 게 아니라 우리가 검증하므로, 기밀 클라이언트 요청은 §8.8에서
  직접 bcrypt 비교한다).
- `registerClient(meta)` (DCR):
  1. **IP당 등록 버킷** (`rate-limit.ts` 재사용, 기본 10회/1시간) — 초과 시
     `invalid_client` 대신 등록 에러(RFC 7591 형식 `{ error: "invalid_client" }`… 가 아니라
     등록 실패는 `400 { error: "invalid_client_metadata" }`).
  2. `redirect_uris` 검증: `https` 또는 `http://localhost`/`127.0.0.1`/`[::1]` 만.
     비어 있으면 거부. 개수 ≤ 8.
  3. `grant_types` ⊆ `{authorization_code, refresh_token}` (DCR로 CC 클라이언트
     생성 불가 — CC는 관리자 API 전용, O-8).
  4. `token_endpoint_auth_method` ∈ `{none, client_secret_post}`만.
  5. 전역 상한 `OAUTH_MAX_CLIENTS`(기본 200) 초과 시 거부.
  6. 생성: `clientId = mcp_<uuid>`, secret은 public(`none`)이면 저장 안 함,
     `client_secret_post`면 bcrypt 저장·평문 1회 반환. `registrationSource: "dcr"`.
  7. **DCR 승인 게이트 없음** — 권한은 grant(동의) 시점에만 생긴다.
     등록만 된 클라이언트는 아무 것도 할 수 없다(부록 A, O-8).

### 8.8 `cc.token.ts` — client_credentials 인터셉터

`POST /token` 에서 SDK 핸들러 **앞에** 마운트한다 (F-4, O-13):

```ts
/**
 * grant_type=client_credentials만 처리하고 나머지는 next()로 SDK 핸들러에 넘긴다.
 * 클라이언트 인증: Authorization: Basic(client_id:secret) 또는 form client_id+client_secret.
 * client는 isMachine이고 grant가 1:1로 존재해야 한다. 그 외는 invalid_client/unsupported_grant_type.
 */
export const ccTokenInterceptor: RequestHandler;
```

- body가 `client_credentials`가 아니면 즉시 `next()` — 나머지는 SDK가.
- 클라이언트 인증 실패 → `sendOAuthError(res, 401, "invalid_client")` + `WWW-Authenticate: Basic`.
- 성공 → `exchangeClientCredentials` → 표준 토큰 JSON
  (`{ access_token, token_type: "Bearer", expires_in, refresh_token, scope }`).
- CC는 **PKCE/state 없음**, `redirect_uri` 불요. 대상 `resource`는 대화형과 동일 규칙.

### 8.9 `provider.ts` — `OAuthServerProvider` 구현

| 메서드 | 동작 |
|---|---|
| `clientsStore` | §8.7 인스턴스 |
| `authorize(client, params, res)` | ① `probeSession` → null이면 `renderNeedLoginPage`+`res.end()` ② `renderConsentPage`(§8.5, payload에 `params`+`userUid` seal) ③ **리다이렉트는 하지 않는다** — confirm 라우터가 한다 |
| `challengeForAuthorizationCode(client, code)` | `oauth_authorization_code`에서 `codeHash`로 `codeChallenge` 반환 (SDK가 PKCE 검증, F-4) |
| `exchangeAuthorizationCode(client, code, _verifier?, redirectUri?, resource?)` | `token.service.exchangeCode` — verifier는 SDK가 이미 검증했으므로 무시(F-4). 실패 시 throw `OAuthGrantError` → SDK가 400 `{error:"invalid_grant"}` 포장? **아니다** — SDK는 미들웨어 밖 에러를 500로 포장한다(F-8). 그래서 `exchangeAuthorizationCode` 내부에서 실패를 **직접 `sendOAuthError` 후 `throw new AlreadyRespondedError()`류 마커로 SDK를 종료**시킨다. ※ 구현 시 SDK `token.js`의 catch 동작(89-98행)을 확인하고, 마커 패턴이면 `ServerError` 상속으로 500 방지, 또는 인터셉터에서 사전 검증 후 정상 흐름만 SDK에 넘기는 방식을 택한다. **이 지점은 구현 중 SDK 동작을 실측해 확정한다 (T-1 테스트로 고정).** |
| `exchangeRefreshToken(client, token, scopes?, resource?)` | `token.service.exchangeRefresh` (에러 포장 위와 동일) |
| `verifyAccessToken(token)` | §8.6 — `AuthInfo` 반환 |
| `revokeToken(client, request)` | `token.service.revokeToken(request.token)` — RFC 7009: 무효 토큰도 200 |

> **T-1 (구현 중 확정 항목)**: SDK `token` 핸들러의 에러 catch는 `OAuthError`만
> RFC 형식으로 포장하고 그 외는 `server_error` 500을 낸다. 우리 서비스 계층의
> 실패(코드 만료 등)가 500로 나가지 않도록, `exchangeAuthorizationCode`/
> `exchangeRefreshToken`은 실패 원인을 SDK가 이해하는 `OAuthError`로 변환해서
> throw한다(`token.js` catch가 400 `{error:"invalid_grant"}`로 내보내도록).
> SDK의 `OAuthError` 하위 클래스(`InvalidGrantError` 등, `handlers/errors.d.ts`)
> 를 사용할 것. 첫 구현 후 수동 curl로 만료 code 교환 → 400 `invalid_grant`
> 확인을 수용 기준으로 한다.

### 8.10 `grant.service.ts` / 컨트롤러 / 라우트

관리 API (기존 `agent-credential` 관리 API의 후계):

| 메서드·경로 | 동작 |
|---|---|
| `GET /admin/oauth/clients` | 기계 클라이언트 목록(company 스코프 불가 — client는 전역이므로 `createdByUserUid` 회사 필터링으로 표시) |
| `POST /admin/oauth/clients` | 기계 클라이언트 발급: `{ userUid, name }` → client(confidential, `cs_…` 평문 1회) + grant(위임 userUid, scopes 기본 전체) **동시 생성** (§5.4, O-7). `assert` 소유권: userUid가 관리자 회사 소속인지 확인(기존 `agent-credential.service.create`의 검증 패턴 재사용) |
| `PATCH /admin/oauth/clients/:uid` | `isUse` 토글 |
| `DELETE /admin/oauth/clients/:uid` | client + 그 client의 grant·토큰 전부 폐기 |
| `GET /admin/oauth/grants?userUid=` | 회사 내 연결 목록(커넥터명·위임자·scope·lastUsedAt·상태) |
| `PATCH /admin/oauth/grants/:uid` | `isUse`·`expiresAt`·`scopes` 변경 |
| `DELETE /admin/oauth/grants/:uid` | grant 폐기 + 소속 토큰 family 전체 revoke → **다음 요청부터 401** (I-6) |
| `GET /agent/grants` | 셀프: 자기 grant만 (`userUid = requireUser(req).uid` 고정) |
| `DELETE /agent/grants/:uid` | 셀프 폐기 (본인 grant만, 소유권 where로 강제) |

- 관리 라우트 마운트: 기존 `/admin` 라우터에 `router.use("/oauth", requireCompanyScope, …)`
  — `authenticate` + `requireAdmin` + `requireCompanyScope` 체인은 admin.route.ts
  기존 패턴 그대로. 단 client 자체는 전역 엔티티이므로 **격리 기준은
  `grant.companyUid`**(관리자는 자기 회사 grant만 조회·폐기). client 목록은
  "자기 회사에 grant가 있는 client" 조인으로만 노출.
- 셀프 라우트: `app.use("/agent/grants", authenticate, …)` — 기존
  `/agent/credential` 라우트의 대체(부모 라우트 이름 유지 방식: `/agent`).
- 감사: 생성 `AI_OAUTH_CONSENT`(CC 발급도 이 액션), 폐기 `AI_OAUTH_REVOKE` (§12).

### 8.11 `rate-limit.ts`

기존 `agent-rate-limit.middleware.ts`의 토큰 버킷 로직을 재사용·확장한다
(중복 구현 금지 — 유틸을 `modules/oauth/rate-limit.ts`로 일반화하거나 기존
미들웨어를 parametrized로 리팩터. 후자 권장: 버킷 팩토리만 추출):

1. **pre-auth IP 버킷** (P0 — 레거시에도 먼저 적용): `/mcp`, `/token`, `/register`,
   `/authorize/confirm` 앞에. 기본 300/min/IP, 429는
   `RATE_LIMITED` `ErrorCode` 응답(RS) 또는 RFC 에러(AS).
2. **per-grant 버킷**: 인증 후 `req.agent.agentKey`(grant uid) 키. 기존
   `AGENT_RATE_LIMIT_BURST/PER_MIN`(60/60) 유지.
3. 버킷 Map에 **LRU/만료 제거**를 넣는다(현재 미구현 결함): 30분 비활성 키 삭제
   스윕(sweep 타이머에 합침).

### 8.12 `app.ts` 마운트 (diff)

```ts
// 신규 import
import { oauthRouters } from "@/modules/oauth/grant.route";      // admin/self 조립은 기존 라우터에 합침
import { oauthAsRouter, oauthConfirmRouter, ccTokenInterceptor } from "@/modules/oauth/provider";

// (1) 동의 confirm — SDK 라우터보다 먼저
app.use("/authorize/confirm", preAuthIpLimit, oauthConfirmRouter);
// (2) CC 인터셉터 — SDK 토큰 핸들러보다 먼저
app.use("/token", preAuthIpLimit, ccTokenInterceptor);
// (3) SDK AS 라우터 — 루트 마운트 (§5.2 주석)
app.use(oauthAsRouter({ issuerUrl: new URL(OAUTH_ISSUER), resourceServerUrl: new URL(MCP_RESOURCE_URL) }));
// (4) 관리/셀프
router.use("/oauth", requireCompanyScope, oauthAdminRouter);     // admin.route.ts 내부
app.use("/agent/grants", oauthSelfRouter);                       // app.ts (authenticate 내부)
```

> `mcpAuthRouter` 옵션의 정확한 키는 SDK `router.d.ts`(`AuthRouterOptions`)를
> 따른다: `provider`, `issuerUrl`, `baseUrl?`, `resourceServerUrl?`,
> `scopesSupported: ["layout:read","layout:write"]`, `resourceName: "Publix Layout MCP"`.

---

## 9. 리소스 서버(RS) 교체 — mcp.route.ts

### 9.1 Before → After

```ts
// BEFORE (mcp.route.ts:136)
router.post("/", agentAuthMiddleware, agentRateLimit, handleMcpRequest);

// AFTER
router.post("/", preAuthIpLimit, oauthBearer, agentRateLimit, handleMcpRequest);
router.get("/",  preAuthIpLimit, oauthBearer, agentRateLimit, rejectStatelessStream);
router.delete("/", preAuthIpLimit, oauthBearer, agentRateLimit, rejectStatelessStream);
```

`modules/oauth/bearer.ts`:

```ts
/**
 * requireBearerAuth(SDK) + req.auth → req.agent 변환을 한 미들웨어로 합성한다.
 * @throws 없음 — 401/403은 SDK 미들웨어가 WWW-Authenticate와 함께 응답
 * @example router.post("/", preAuthIpLimit, oauthBearer, agentRateLimit, handleMcpRequest);
 */
export const oauthBearer = [
  requireBearerAuth({
    verifier: { verifyAccessToken: tokenService.verifyAccessToken },  // F-5
    resourceMetadataUrl: new URL(PRM_URL),
    expectedResource: new URL(MCP_RESOURCE_URL),                       // F-5: audience 강제
  }),
  agentFromAuth,   // (req, res, next) => { req.agent = {…}; next(); }
];
```

`agentFromAuth` 매핑 (`req.auth.extra` → `req.agent`):

```ts
req.agent = {
  agentKey: extra.grantUid,     // = AgentGrant.uid (`gr_…`) — §10
  clientId: req.auth.clientId,
  userUid: extra.userUid,
  userName: extra.userName,
  companyUid: extra.companyUid,
  scopes: req.auth.scopes,       // 토큰 발급 시 확정된 scope (grant의 부분집합)
};
```

- 401 본문/헤더는 SDK가 RFC 6750 형식으로 응답한다 — `{ok:false,…}` 앱 봉투로
  바꾸지 **않는다** (MCP 클라이언트가 파싱하는 표면).
- `requireAgent`(기존 `modules/mcp/agent-context.ts`)는 그대로 사용.
- 도구 오류는 기존 `ToolError`/`ErrorCode` 그대로 (§13).

### 9.2 무상태 transport·상관키 — 변경 없음

`sessionIdGenerator: undefined`, JSON-RPC id 상관키 `${agent.agentKey}:${id}`
(기존 `mcp.route.ts:102`의 `agent.keyId` → `agent.agentKey` 이름만 교체).

---

## 10. AgentContext 전환 — 정확한 콜사이트 맵

### 10.1 새 타입 (`modules/mcp/agent-context.ts` 전체 교체)

```ts
/** Bearer 검증을 통과한 에이전트 신원. 모든 /mcp/page-layout 요청에 부착된다. */
export type AgentContext = {
  /** AgentGrant.uid — 페어링 키·상관키·undo actor에 쓰이는 안정 식별자 (기존 keyId의 후계). */
  agentKey: string;
  /** OAuth client_id (감사용). */
  clientId: string;
  /** 위임된 사람 (D-19). */
  userUid: string;
  userName: string;
  companyUid: string;
  scopes: string[];
};
```

> `agentId` 필드는 제거된다 — 값이 grant.uid로 통합되었기 때문이다.
> 배포 시 `LiveSessionHub`(인메모리)가 리셋되어 진행 중 세션이 없으므로
> 진행 중 호환 문제는 존재하지 않는다.

### 10.2 서버 콜사이트 (grep 검증 완료 목록 — 구현 시 이 표로 체크)

| # | 파일:라인(현재) | 변경 |
|---|---|---|
| 1 | `mcp/agent-context.ts:5-14` | 타입 교체 (§10.1) |
| 2 | `mcp/page-layout/mcp.route.ts:27` | `agentMeta = { agentUid: agent.agentId, agentKeyId: agent.keyId }` → `{ agentGrantUid: agent.agentKey, oauthClientId: agent.clientId }` (감사 스키마 §12) |
| 3 | `mcp.route.ts:102` | `${agent.keyId}:${rawId}` → `${agent.agentKey}:${rawId}` |
| 4 | `mcp.route.ts:112` | cancel 상관키 동일 교체 |
| 5 | `tool-utils.ts:215` | `session.pairedAgents.has(ctx.agent.keyId)` → `agentKey` |
| 6 | `tools/session.tools.ts:32` | attach args `{ agentId, keyId, name }` → `{ agentKey, name }` (**WS 계약 변경** — §10.3) |
| 7 | `session.tools.ts:90` | `listByAgent(companyUid, keyId)` → `agentKey` |
| 8 | `session.tools.ts:95` | `pairedAgents.get(keyId)` → `agentKey` |
| 9 | `editor/page-layout/live-session.gateway.ts:23` | `PairedAgent = { agentKey, name }` (`agentId`/`keyId` 제거) |
| 10 | `live-session.gateway.ts:255` | `pairedAgents.set(agent.keyId, …)` → `agentKey` |
| 11 | `mcp.server.ts` | `buildMcpServer(agent…)` 시그니처는 `AgentContext`만 받으므로 무수정 확인만 |

### 10.3 WS 계약 + 클라이언트 (layout-ui)

| 파일 | 변경 |
|---|---|
| `packages/dto/src/agent/live-session.schema.ts` | `session.attach` args: `keyId` → `agentKey` (Zod 스키마 필드명) |
| `apps/layout-ui/src/lib/live-session-client.ts:60,107,373-388` | `requestAttachApproval({ agentKey, name })`, `SessionBinding = { agentKey, agentName }` |
| `live-session-client.ts:677` | place-gun 감사에 넘기는 `binding.keyId` → `binding.agentKey` |
| `live-session-client.ts:740` | undo actor: `` `agent:${binding.agentKey}` `` — **형식 유지** (값만 `gr_…`로) |
| `apps/layout-ui/src/components/editor/agent-activity-panel.tsx` | 승인 다이얼로그 표시 필드명 교체 (`agentKey` → 화면 라벨은 기존 문구 유지) |

undo actor 문자열 포맷 `agent:<uid>`은 유지된다 — 세션 히스토리는 메모리 수명이고
배포 시 리셋되므로 기존 스냅샷 호환 문제 없다.

---

## 11. DTO 규격 (`packages/dto/src/agent/` → `packages/dto/src/oauth/`)

기존 `agent-credential.{schema,response}.ts`를 폐기하고:

```ts
// oauth-client.schema.ts
export const createMachineClientSchema = z.object({
  userUid: z.string().min(1),          // 위임 대상 (관리자 대행, D-26 후계)
  name: z.string().min(1).max(100),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1).default(["layout:read", "layout:write"]),
});
export const machineClientUidParamSchema = z.object({ uid: z.string().min(1) });
export const updateMachineClientSchema = z.object({ isUse: z.boolean().optional() });

// agent-grant.schema.ts / .response.ts
export const agentGrantUidParamSchema = z.object({ uid: z.string().min(1) });
export const updateAgentGrantSchema = z.object({
  isUse: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1).optional(),
});
export type AgentGrantResponse = {
  uid: string; clientId: string; clientName: string; userUid: string; userName: string | null;
  scopes: string[]; isUse: boolean; expiresAt: string | null; lastUsedAt: string | null;
  consentedAt: string; revokedAt: string | null; revokedReason: string | null;
};
export type IssuedMachineClientResponse = MachineClientResponse & { clientSecret: string }; // 1회 평문
```

- `AGENT_SCOPES`는 기존 정의(`agent-credential.schema.ts:22`)를 oauth 스키마로
  이동하고 기존 파일은 P3 삭제. barrel(`packages/dto/src/index.ts`) 갱신.
- 관리/셀프 컨트롤러의 응답 봉투는 기존 규약 `{ ok: true, data }` 그대로
  (OAuth 프로토콜 표면과 앱 API 표면은 다르다 — §13).

---

## 12. 감사 로그

`packages/db/prisma/schema.prisma` LogAction enum에 2종 추가 (→ `docs/db-schema.md`
+ `docs/audit-log.md` 동기화 의무):

| 이벤트 | LogAction | module | metadata |
|---|---|---|---|
| 동의 승인·CC 발급(grant 생성/갱신) | `AI_OAUTH_CONSENT` | `AGENT` | `agentGrantUid`, `oauthClientId`, `scopes`, `via: "consent"\|"machine"` |
| 연결 해제·grant 폐기 | `AI_OAUTH_REVOKE` | `AGENT` | `agentGrantUid`, `oauthClientId`, `reason` |

기존 이벤트 유지: `AI_SESSION_ATTACH`/`AI_SESSION_DETACH`/`AI_EDIT`/`AI_UNDO`.
`AI_EDIT` metadata는 `agentUid`/`agentKeyId` → `agentGrantUid`/`oauthClientId`로
키명 교체 (§10.2 #2, `mcp.route.ts:27`). actor(`userUid` = 위임 사용자) 규약
그대로. **마스킹(D-14) 그대로**: 토큰·코드·secret·sessionKey는 어떤 필드에도
기록 금지.

---

## 13. 에러 코드와 에러 응답 형식 — 표면 3종 구분 (혼동 금지)

| 표면 | 형식 | 규칙 |
|---|---|---|
| **AS 프로토콜** (`/authorize*`, `/token`, `/revoke`, `/register`) | RFC 6749/6750: `{ error, error_description }`, 401엔 `WWW-Authenticate` | `sendOAuthError`(§8.2). 전역 `HttpError` 핸들러로 넘기지 않는다. `ErrorCode` 재정의 금지 |
| **RS 진입** (Bearer 401/403) | SDK `requireBearerAuth`가 RFC 6750 형식으로 응답 | 재포장 금지 |
| **MCP 도구 계층** | 기존 `ToolError` + `ErrorCode`(AGENT 그룹) + 한국어 메시지 | `error-codes.ts` 그대로 사용. `AGENT_DISABLED`는 인증 경로가 OAuth로 단일화되며 제거됨 — 인증 실패는 RFC 6750 `401 invalid_token` |

`packages/core/src/lib/error-codes.ts` 변경: **없음**(AGENT 그룹 유지).
단 P3에서 `INVALID_TOKEN` 주석의 "agent" 문구만 정리.

---

## 14. 환경변수

`apps/api/.env.example` 갱신 (구 블록 교체):

```bash
# ── MCP OAuth 2.1 (AS+RS) ─────────────────────────────────────────────────────
OAUTH_ISSUER="http://localhost:3000"          # 공개 origin (트레일링 슬래시 금지)
MCP_RESOURCE_URL=""                            # 생략 시 ${OAUTH_ISSUER}/mcp/page-layout
OAUTH_ACCESS_EXPIRE_SEC="900"                 # access token TTL
OAUTH_REFRESH_EXPIRE_SEC="1209600"            # 14일 — human JWT_REFRESH_EXPIRE와 동일 정책
OAUTH_CONSENT_HMAC_SECRET="min-32-chars-change-me-in-production"
OAUTH_MAX_CLIENTS="200"                       # DCR 전역 상한
OAUTH_DCR_IP_PER_HOUR="10"                    # IP당 DCR 등록 상한
OAUTH_PREAUTH_IP_PER_MIN="300"                # 인증 전 IP 버킷 (/mcp,/token,/register,/authorize)
# 기존 유지
AGENT_RATE_LIMIT_BURST="60"                   # 인증 후 per-grant 버킷
AGENT_RATE_LIMIT_PER_MIN="60"
```

- `LAYOUT_SKILL_DIR` 등 기존 MCP 환경변수는 무관·유지.
- E2E 블록은 §16에 따라 교체.

---

## 15. UI 전환 (layout-ui)

| 기존 | 신규 | 내용 |
|---|---|---|
| `components/user/agent-credential-tab.tsx` (관리자 "에이전트 키" 탭) | `oauth-connections-tab.tsx` | 사용자별 연결 목록(grant: 커넥터명·scope·lastUsedAt·상태) + "기계 클라이언트 발급" 버튼(§8.10 API, secret 1회 모달) + 해제 |
| `components/user/mcp-management-dialog.tsx` (셀프 "MCP 관리") | 동일 파일 개편 | "내가 연결한 AI 서비스" 목록(`/agent/grants`) + 해제. 발급 버튼 제거 — 셀프 CC 발급은 없다(동의가 곧 연결) |
| `agent-activity-panel.tsx` | 필드명만 | §10.3 |

API 클라이언트 함수는 기존 fetch 규약(`/api` 프록시, `{ok,data}` 봉투) 그대로.
컴포넌트 JSDoc 규칙 준수. 디자인 시스템 규칙(`packages/ui`) 준수 — 신규
컴포넌트 추가가 있다면 `@publix/ui` 소속 규칙 확인(다만 본 설계는 기존
파일 개편이라 로컬 유지).

---

## 16. e2e·스크립트 전환

| 대상 | 변경 |
|---|---|
| `e2e/lib/api.ts` | `issueCredential`/`revokeCredential` → `issueMachineClient(admin 쿠키)`: `POST /api/admin/oauth/clients` → `{ clientId, clientSecret, grantUid }`; 폐기 `DELETE /api/admin/oauth/clients/:uid` |
| `e2e/lib/mcp.ts` | `connectMcp(apiUrl, clientId, clientSecret)` — 내부에서 `POST /token`(CC)로 access 획득 후 `Authorization: Bearer` 세팅. 리프레시 불필요(테스트 수명 < 15분) |
| `e2e/tests/mcp-layout.spec.ts` | beforeAll: 로그인 → `issueMachineClient` → `connectMcp`. cleanup: client 폐기. 시나리오 본문(승인 UX 포함) 무수정 |
| `e2e/tests/mcp-content-place.spec.ts` | 동일 헬퍼 교체 |
| `apps/api/src/scripts/agent-smoke.ts`, `agent-e2e.ts` | CC 발급(관리 API 호출 또는 개발용 직접 DB 시딩 스크립트 분리) → Bearer. 스크립트 주석의 인증 설명 갱신 |
| `.env.example` E2E 블록 | 주석을 "login → admin CC client → token" 흐름으로 갱신. 변수명 유지 |

**새 E2E (필수)** — `e2e/tests/mcp-oauth.spec.ts`:

1. (대화형) Playwright 컨텍스트에 로그인 쿠키 주입 → `GET /authorize?…`(유효
   파라미터, SDK 통과분) → 동의 HTML 확인 → POST confirm → 302 `code` 획득 →
   `POST /token`(code+verifier) → Bearer로 도구 1회 호출.
2. **로그인 불침범 회귀**: 1번 진행 전후로 `user_token` 행 수·session_id 쿼리
   (테스트 DB 접근 또는 `/auth/me` 이중 호출) + 두 번째 페이지 컨텍스트의
   세션이 계속 유효한지 확인 (§3.3-5).
3. (폐기 즉시성) CC 토큰 발급 → 도구 호출 성공 → `DELETE /admin/oauth/grants/:uid`
   → 동일 토큰 즉시 401.
4. (audience) access 토큰을 `/auth/me`에 Bearer로 보냄 → 401 (I-3).
5. (세션 없음) 쿠키 없는 컨텍스트에서 `/authorize` → 안내 HTML, 리다이렉트 없음.

---

## 17. 구현 순서 (P0~P3)

각 단계 종료 시: `pnpm typecheck`(해당 패키지) + `pnpm vitest run`(해당 경로)
+ 단계 수용 기준. **커밋은 사용자가 명시할 때만** (AGENTS.md).
`pnpm db:migrate` 실행은 승인 대상 — 마이그레이션 SQL까지 준비 후 요청.

### P0 — 독립 수정 (OAuth와 무관, 현행 코드의 실제 결함)

1. `mcp.route.ts` 체인에 **pre-auth IP 레이트리밋** 추가(인증 실패도 버킷 소비).
2. 레거시 `verifyAgentCredentials`에 `lastUsedAt` 60초 스로틀 갱신 추가.
3. `agent-rate-limit` 버킷 Map 만료 정리(§8.11-3).

수용 기준: 401 요청이 IP 버킷을 소비함(단위 테스트) · 관리자 UI lastUsedAt 표시.

### P1 — OAuth 모듈 + RS 듀얼 모드 (feature flag)

1. Prisma 모델 4종 추가(§7) + 마이그레이션 준비 + `db-schema.md` 갱신.
2. `modules/oauth/` 전 파일 구현(§8) — 콜사이트 교체는 **아직 금지**.
3. `app.ts` 마운트(§8.12) — `/mcp`는 **기존 체인 유지 + `OAUTH_MCP_DUAL=1`이면
   Bearer도 병행 허용**(flag). 병행 방식: `agentAuthMiddleware` 성공 또는
   `oauthBearer` 성공 순서 평가.
4. 단위 테스트 전량(§18.2의 oauth 파트).
5. T-1 확정: 만료 code 교환 curl → `400 invalid_grant` 실측.

수용 기준: curl로 authorize→consent(수동)→code→token→Bearer 도구 호출 성공 ·
로그인 불침범 회귀(§18.3) 통과 · 레거시 경로 그대로 동작.

### P2 — 소비자 전환 (레거시는 존재하되 미사용)

1. `AgentContext` 교체 + 콜사이트 맵 11건(§10.2) + WS 계약·클라이언트(§10.3).
2. 관리/셀프 API 교체(§8.10) + DTO(§11) + UI(§15).
3. e2e·스크립트 전환(§16) — `pnpm test:e2e` 전부 통과.
4. 감사 enum 추가(§12) + `audit-log.md` 갱신.

수용 기준: 신규 e2e(mcp-oauth + 기존 2종) 통과 · 44 도구 테스트 통과(도구 diff 0)
· UI에서 연결 목록·해제 동작.

### P3 — 레거시 완전 제거

1. `mcp.route.ts`에서 레거시 체인·flag 제거. `agentAuthMiddleware`·
   `agent-token.service.ts`·`agent-credential*` 파일·DTO 삭제.
2. Prisma: `agent_credential` drop 마이그레이션. `db-schema.md` 갱신.
3. `docs/layout-agent-mcp.md` 갱신: §4.1(미들웨어 체인), §6(§6.3을
   "OAuth 2.1 Bearer"로 재집필), §11(코드 배치), §12.1(환경변수),
   §15 D-27 폐기 + `D-30: OAuth 2.1 AS/RS 도입` 신설. `ENDPOINT.md`·
   `apps/api/AUTH.md` 갱신.
4. §3.3 전체 수용 기준 재검증.

수용 기준: §3.3 항목 1·2 성립 (grep 0건, 파일·테이블 부재).

---

## 18. 테스트 매트릭스

### 18.1 명령

| 범위 | 명령 (해당 패키지 dir) |
|---|---|
| API 단위 | `pnpm vitest run src/modules/oauth` · `src/modules/mcp` · `src/modules/agent` |
| DTO | `pnpm vitest run src` (packages/dto) |
| layout-ui | `pnpm vitest run` (session client 관련) |
| 전체 타입 | `pnpm typecheck` (각 패키지) |
| E2E | `pnpm test:e2e` (직렬 1워커 유지) |

### 18.2 단위 테스트 (신규 — 파일별 최소 목록)

| 파일 | 케이스 |
|---|---|
| `session-probe.test.ts` | ① 유효 access 쿠키 → 신원 반환 ② 만료 access + 유효 refresh → 신원 반환 **+ `user_token` 행/쿠키 불변 스냅샷** ③ 무쿠키 → null ④ refresh 행 부재(회전됨) → null ⑤ 비활성 사용자 → null |
| `token.service.test.ts` | code 단일사용(동시 클레임 1만 성공) · code 만료/타 client/타 redirect_uri 거부 · refresh 회전 성공 · **재사용 → family 전체 폐기** · scope 상 초과 요청 `invalid_scope` · resource 불일치 `invalid_target` · 만료 access 401 |
| `verifyAccessToken(경유 bearer)` | revoke → 즉시 401 (I-6) · grant isUse=false → 401 · client isUse=false → 401 · lastUsedAt 스로틀(60초 내 1회 갱신) |
| `client.store.test.ts` | DCR http(비loopback) redirect_uri 거부 · grant_types CC 요청 거부 · IP 상한 · 상한 초과 등록 거부 |
| `consent.payload.test.ts` | seal/open 왕복 · 변조 → null · 만료 → null · 타 userUid → null |
| `cc.token.test.ts` | Basic/Post 인증 성공 · secret 불일치 401 invalid_client · CC 아닌 grant_type은 next 통과 |
| `rate-limit.test.ts` | pre-auth: 401도 버킷 소비(레거시 경로 포함) · per-grant 키 · 만료 키 스윕 |

기존 테스트 이동: `agent-auth.middleware.test.ts`·`agent-token.service.test.ts`·
`agent-credential.service.test.ts`는 P2에서 grant 서비스 테스트로 대체
(회사 격리·셀프 범위 고정 케이스는 **그대로 계승**).

### 18.3 로그인 불침범 회귀 (가장 중요한 테스트)

`oauth/session-probe.test.ts` + e2e §16-2:

- probe 호출 전후 `prisma.userToken` 전체 행 캡처 → deep-equal 불변.
- `authenticate` 미들웨어가 probe 이후에도 동일 사용자로 통과하는지
  (supertest 시퀀스): probe → `GET /auth/me` 200 → probe → 200.
- 동의 confirm 전후 쿠키 헤더 무변경(응답 `Set-Cookie` 없음 단언).

---

## 19. 문서 동기화 목록 (P3에서 일괄, 누락 시 완료 아님)

| 문서 | 변경 |
|---|---|
| `docs/layout-agent-mcp.md` | §4.1, §6 전체, §11, §12.1, §15 (D-27→D-30) |
| `docs/db-schema.md` | 신규 4 모델 + `agent_credential` 제거 + LogAction 2종 |
| `docs/audit-log.md` | AI_OAUTH_CONSENT/REVOKE + metadata 키 교체 |
| `apps/api/ENDPOINT.md` | `/admin/oauth/*`, `/agent/grants`, `/authorize*`, `/token`, `/register`, `/revoke`, well-known 2종; `/admin/agent-credential`·`/agent/credential`·`/mcp` 인증 방식 행 제거/갱신 |
| `apps/api/AUTH.md` | "MCP/에이전트 인증(OAuth 2.1)" 절 신설 — 세션 probe read-only 원칙 포함 |
| `apps/api/.env.example` | §14 |
| `apps/api/ARCHITECTURE.md` | 모듈 목록에 `modules/oauth` 추가 |

---

## 20. 리스크·남은 결정

| ID | 내용 | 기본 입장 |
|---|---|---|
| R-1 | 커넥터별 OAuth 실제 호환(DCR 지원 여부는 호스트마다 상이) | P1 말에 실커넥터 수동 접속 확인. 불가 호스트는 "사전 등록 client"를 관리자 API로 발급해 동의만 거치게 한다(동일 grant 규칙) |
| R-2 | 비밀번호 변경 시 MCP 연결 자동 폐기 여부 | **미폐기(유지)** 기본 — 관리 UI에 "전체 해제" 버튼 제공. 정책 변경은 제품 결정 |
| R-3 | 단일 인스턴스 전제(토큰 저장소·버킷·sweep) | 기존 D-12와 동일 제약. 수평 확장 시 `oauth_token`은 DB 공유이므로 RS 검증은 이미 인스턴스 무관 — 버킷/sweep만 sticky 또는 Redis 필요 |
| R-4 | T-1: SDK 토큰 핸들러 에러 포장 경로 | §8.9 박스 — 구현 중 실측으로 확정, 단위 테스트로 고정 |
| R-5 | 전역 CORS가 `origin:true, credentials:true` | OAuth 표면은 same-origin(동의) + 서버간(MCP)이라 실위험 낮음. 개선 별도 과제 |
| R-6 | `expires_in` 15분 커넥터 캐싱 편차 | MCP 클라이언트가 refresh를 표준적으로 처리. 호스트가 갱신을 안 하면 연결이 15분마다 끊김 — 1시간으로 완화하는 옵션(OAUTH_ACCESS_EXPIRE_SEC) 열어둠 |

---

## 21. 명시적 비범위

- 사용자 로그인/JWT/쿠키/중복로그인 정책의 **어떤 변경도 금지** (I-1).
- `packages/layout-element` 무수정 (C-1).
- 세션 키·페어링·scope(지면 단위)·파괴 op 승인·undo 정책 무수정 (I-7, C-6~C-9).
- 에이전트 저장(`document.requestSave`)·광고 지면·다중 인스턴스화.
- 회사별 IdP/AS 분리, JWT/JWKS 전환, device flow (필요 시 후속 설계).

---

## 부록 A. 설계 결정 ID

| ID | 결정 |
|---|---|
| O-1 | opaque access token(DB 해시 저장). JWT+JWKS가 아니다 — 단일 프로세스 전제에서 폐기 즉시성·운영 단순성이 압도. AS 분리 시 재검토 |
| O-2 | 동의 화면 인증은 **read-only 세션 probe**. `authenticate`(refresh 회전 수행) 재사용 금지 (I-2) |
| O-3 | SDK AS 라우터는 **루트 마운트** (SDK가 endpoint를 절대경로로 계산) |
| O-4 | 토큰 계정: access 900초 + refresh 14일(human과 동일 정책) |
| O-5 | 매 요청 `oauth_token`+`agent_grant`+`oauth_client` 조회로 0초 폐기 (I-5/I-6) |
| O-6 | `AgentContext.keyId`→`agentKey`(값=`gr_<uuid>`), `agentId` 제거 — 도구 44종 무수정의 근거 |
| O-7 | 기계 클라이언트는 client↔grant 1:1 (CC에 사용자 개념 없음 → 표준 준수로 grant 결정). CC에 refresh 발급(내부 확장) |
| O-8 | DCR 개방 + 동의 게이트. 등록만으로 권한 0. IP/전역 상한 |
| O-9 | `resource` 파라미터: 생략 시 `MCP_RESOURCE_URL` 기본화, 타 값은 `invalid_target` |
| O-10 | refresh 회전 + 재사용 감지(family 일괄 폐기) |
| O-11 | `lastUsedAt` 60초 스로틀 갱신 (현재 레거시의 미구현 결함 계승 수정) |
| O-12 | 만료 정리는 인메모리 sweep 타이머(단일 인스턴스 전제) |
| O-13 | SDK가 `client_credentials`를 거부하므로 **우리 인터셉터를 토큰 엔드포인트 앞에** 마운트 (F-4 실측) |
| O-14 | 동의 폼은 HMAC 서명 payload로 stateless 처리 (서버 저장 불필요) |
| O-15 | AS 메타데이터에 CC 미광고(SDK 하드코딩) — CC 소비자는 전부 자체 소유 |
| O-16 | 감사 마스킹(D-14) 계승: 토큰·코드·secret·sessionKey 기록 금지 |

## 부록 B. 용어

| 용어 | 의미 |
|---|---|
| AS / RS | Authorization Server(우리 API의 `/authorize`,`/token`,…) / Resource Server(`/mcp/page-layout`) |
| PRM | Protected Resource Metadata (RFC 9728) — `/.well-known/oauth-protected-resource/mcp/page-layout` |
| DCR | Dynamic Client Registration (RFC 7591) — `POST /register` |
| grant | `(client, 사용자)` 위임 레코드. 기존 AgentCredential의 후계. 회수 단위 |
| agentKey | `AgentGrant.uid`(`gr_…`). 페어링·상관키·undo actor 식별자 (기존 keyId 후계) |
| machine client | CC 전용 confidential client. 관리자 발급, client↔grant 1:1 |
| opaque token | 서명 없는 랜덤 문자열. DB 해시 대조로만 검증 |
