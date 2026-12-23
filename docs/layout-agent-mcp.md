# 지면 편집 AI 에이전트 MCP 연동

> **상태**: 구현 완료 (P0 프로토타입 + P1 서버화). 본 문서는 운영·개발 참조 문서로,
> 기존의 설계안·구현 플랜·스킬 설치 안내 3종 문서(`layout-agent-mcp-design.md` ·
> `layout-agent-mcp-plan.md` · `layout-agent-skill.md`)를 통합해 재구성한 것이며,
> 원본은 제거되었다 (git 이력에서 확인 가능).
> **OAuth 흡수**: OAuth 2.1 인증 전환 설계 문서(`mcp-oauth-design.md`)의 내용은 §6·§12·§14·§15로
> 흡수되었고 원본은 제거되었다 (git 이력에서 확인 가능).
> **코드 우선 원칙**: 이 문서와 코드가 충돌하면 **코드가 진실**이다. 문서는 의도와 근거를 기록한다.

---

## 목차

1. [개요](#1-개요)
2. [시스템 구조](#2-시스템-구조)
3. [레이아웃 세션 게이트웨이 (WebSocket)](#3-레이아웃-세션-게이트웨이-websocket)
4. [MCP 서버 표면](#4-mcp-서버-표면)
5. [편집 op 계약 (명령 어댑터)](#5-편집-op-계약-명령-어댑터)
6. [인증·인가](#6-인증인가)
7. [저장·락 정책](#7-저장락-정책)
8. [감사로그](#8-감사로그)
9. [보안](#9-보안)
10. [에이전트 스킬 패키지](#10-에이전트-스킬-패키지)
11. [코드 배치](#11-코드-배치)
12. [운영 설정](#12-운영-설정)
13. [검증·테스트](#13-검증테스트)
14. [유지보수 불변 제약](#14-유지보수-불변-제약)
15. [설계 결정 요약](#15-설계-결정-요약)
16. [향후 확장](#16-향후-확장)

---

## 1. 개요

### 1.1 목적

사람이 `layout-ui`에서 **현재 열고 편집 중인** 지면을 외부 AI 에이전트가 MCP(Model Context Protocol)로
읽고 편집할 수 있게 한다. 저장본이 아니라 **편집 중인 실시간 상태**가 대상이며, 사람의 작업 흐름
(undo·저장·승인)을 침해하지 않는다.

### 1.2 핵심 원칙

| # | 원칙 | 요약 |
|---|---|---|
| 1 | **문서 권위는 브라우저** | 서버는 문서 사본을 보유하지 않고 작은 요약(summary)만 캐시한다. 전문은 요청 시 클라이언트에서 pull한다 |
| 2 | **id 주소 지정만** | 모든 편집 op는 요소 `id`로 대상을 지정한다. 사람의 선택/포커스 상태에 결합된 편집 API를 직접 호출하지 않는다 |
| 3 | **에이전트는 저장하지 않는다** | 저장은 락 소유자(사람)의 몫. 에이전트는 편집 지원까지만 수행한다 |
| 4 | **단일 undo 히스토리** | 사람과 에이전트의 편집이 하나의 히스토리 스택에 남는다. 도구 호출 1회 = undo 1건 |
| 5 | **파괴 op는 항상 사람 승인** | `frame.delete` 등 되돌릴 수 없는 연산은 승인 모드와 무관하게 승인 게이트를 통과한다 |
| 6 | **세션 접근은 페어링 동의 필수** | OAuth grant만으로는 아무 지면에나 붙을 수 없다. 사람이 승인하고 범위(scope)를 지정해야 한다 |
| 7 | **WS 단일 전송** | 실시간 계층은 WebSocket 하나만 쓴다. SSE+POST 폴백은 없다. WS가 불가한 환경에서는 에이전트를 지원하지 않는다 |
| 8 | **회사 격리 유지** | 모든 조회·검증이 `companyUid` 스코프를 통과한다. 기존 API 규약과 동일한 강도다 |
| 9 | **모든 쓰기는 감사 가능** | 감사로그로 도구·의도·대상·이력을 추적할 수 있다. 단 자격증명과 기사 전문은 마스킹된다 |
| 10 | **엔진 공개 API 소비** | `packages/layout-element`는 공개 API만 소비한다. Place Gun headless API(`planPlaceGunItem`/`placeGunItem`, Phase A 승인)를 포함한다 |

### 1.3 지원 범위

**지원하는 것** — 프레임(생성/삭제/이동/크기/속성/z-순서/면 걸침), 텍스트(내용·스타일·단 그리드),
이미지(표시영역·해상도·URL·회피), 표(구조·셀), 스레딩(연결/해제/분할), 락업(생성/해제),
배치 적용, 에이전트 자신의 편집 undo, 편집 자원(글꼴·색상·스타일·단위) 조회.

**지원하지 않는 것** —

- 에이전트의 문서 저장(원칙 3). `document.requestSave` 도구는 미구현·보류다
- 광고 지면(`PageLayoutAd`) 편집 — 데이터 모델이 달라 별도 결정이 필요하다
- 다중 사용자 실시간 공동 편집(CRDT/OT) — 사람 1명 + 에이전트 N개 전제
- 인쇄(`press`)·발행 파이프라인 제어

---

## 2. 시스템 구조

### 2.1 컴포넌트

```
                    ┌─────────────────────────────── apps/cts/api ───────────────────────────────┐
  AI Agent ──MCP──▶ │ POST /mcp/layout  (Streamable HTTP)                                    │
  (OAuth Bearer      │   ├ oauthBearerAuth → req.agent {agentKey, clientId, companyUid, userUid}       │
   직접 전송)         │   ├ McpServer  (40 tools / resources / prompts)                        │
                    │   └ ToolHandler ──┐                                                     │
                    │                   ▼                                                     │
                    │   LayoutSessionHub (세션 레지스트리, req/res 상관, revision, 타임아웃)      │
                    │                   │                                                     │
                    └───────────────────┼─────────────────────────────────────────────────────┘
                                         │ WS (단일 전송)
                              ┌─────────▼──────────┐
                              │ layout-ui           │
                              │layout-session-client│──▶ editor-commands ──▶ EditManager
                              │ (summary 유지)       │──▶ useEditorHistory.pushSnapshot
                              │ agent-approval-dialogs │◀── 페어링/파괴 op 승인 (팝업)
                              └────────────────────┘
```

### 2.2 레이어 책임

| 레이어 | 책임 | 하지 않는 것 |
|---|---|---|
| `/mcp/layout` + AgentAuth | 에이전트 인증, 도구 스키마 검증, 레이트리밋 | 문서 해석 |
| McpServer / tools | 도구 → `LayoutSessionHub` 호출, 결과 포장, 오류 코드 | 직접 문서 조작 |
| LayoutSessionHub | 세션 바인딩, `req/res` 상관, revision, 타임아웃/취소, 요약 캐시 | 문서 검증(도구 계층·클라에서 검증) |
| 레이아웃 게이트웨이(WS) | 연결 인증, 하트비트, 재연결 | 비즈니스 규칙 |
| layout-ui `editor-commands` | op → 엔진 API 번역, 이벤트 보정, undo 1건 보장 | 인가 판단 |
| `EditManager` (엔진) | 실제 문서 변경 | 히스토리(호스트 소유) |

### 2.3 읽기 경로 (3단계)

| 단계 | 트리거 | 데이터 | 크기 |
|---|---|---|---|
| 1 | 접속 직후 + 변경 시(200~500ms 디바운스) | `summary` — 페이지·프레임 트리, 선택, 모드, revision | 수 KB |
| 2 | 도구 호출 | `frame.get` / `page.get` / `text.get` 등 → `doc.get {scope}` 요청 | 1왕복 |
| 3 | 세부 조회 | `text.charRects` 등 명시적 요청 | 1왕복 |

- `summary`는 `element.data`를 매번 호출하지 않는다(`element.data`는 O(n)).
  `EditManager` 이벤트에서 프레임 노드만 증분 패치해 유지한다.
- 전체 문서 직렬화는 도구 표면에서 노출하지 않는다.

### 2.4 쓰기 경로

```
MCP tool call
  → preAuthRateLimit → oauthBearerAuth (Bearer 검증, req.agent 부착)
  → 도구 스키마 검증 (Zod, @publix/cts-dto)
  → LayoutSessionHub: baseRevision 확인, 요청 id 발급, deadline 설정
  → WS req {op:"cmd.apply", ops, baseRevision, idempotencyKey}
  → layout-ui editor-commands:
       세션 키·scope 검증 (클라)
       beginMutationBatch
       op별 엔진 호출 (id 해석, 이벤트 미발화 변경 보정)
       endMutationBatch
       pushSnapshot(라벨 "AI: <intent>")  ← 정확히 1회
       revision += 1
  → WS res {id, ok, revision, historyId, inverseOps}
  → MCP 결과 반환
```

### 2.5 저장 경로 (기존과 동일)

사람이 저장하면 기존 `PUT /editor/page-layout/:uid/save`가 그대로 동작한다(락 소유자 = 사람).
에이전트는 저장 API를 호출하지 않는다.

---

## 3. 레이아웃 세션 게이트웨이 (WebSocket)

### 3.1 연결

| 항목 | 값 |
|---|---|
| 서버 경로 | `/ws/layout` (`app.ts`의 `app.listen()` 반환 서버에 upgrade 핸들러 부착) |
| 클라이언트 URL | `ws://host/api/ws/layout` (dev는 Vite `/api` 프록시 `ws: true` 통과) |
| 핸드셰이크 인증 | **사람 쿠키 JWT** (`access_token`, 기존 `authenticate` 재사용). 실패 시 소켓 종료 |
| 하트비트 | 서버 ping 30초 간격, 무응답 시 종료 |
| 유휴 타임아웃 | 10분 |
| 재연결 백오프 | `min(1s × 2^n, 30s) + jitter(0~0.5s)`. 재접속 시 `hello`에 마지막 revision 전달 |

**에이전트는 WS에 직접 붙지 않는다.** WS는 사람 클라이언트 전용이며, 에이전트는 MCP 경유로만
접근한다. 세션 키는 클라이언트 메모리에 유지되므로 재연결 후 재인증만 필요하다.

`hello` 등록 시 해당 업체 `CompanyRole.mcpLimit`이 `-1`이면 서버가 close code **`4004` (`MCP_DISABLED`)** 로
소켓을 종료한다. 이 검사는 회사 소유 검사(companyUid 일치)를 통과한 뒤에 수행된다.
클라이언트는 close 4004를 영구 거부로 취급하여 자동 재연결을 중단한다.

### 3.2 프로토콜 (v0)

```jsonc
// ── 클라이언트 → 서버
{"t":"hello","layoutUid":"...","revision":128,"summary":{
   "pages":[{"id":"p1","pageNumber":1,"w":350,"h":540,"frames":[
      {"id":"f1","type":"text-frame","role":"group-article","x":0,"y":0,"w":70,"h":540,
      "visible":true,"lock":false,"preview":"..."}]}]}}
{"t":"state","revision":131,"mode":"text-edit","selection":["f1"],"focusedTextFrame":"t9","activePage":"p1"}
{"t":"res","id":"c1","ok":true,"revision":131,"data":{ /* DocumentData 부분 / ApplyResult */ }}
{"t":"res","id":"c2","ok":false,"code":"STALE_REVISION","revision":133}
{"t":"ping"}

// ── 서버 → 클라이언트
{"t":"req","id":"c1","op":"doc.get","args":{"scope":"frame","id":"f1"},"deadlineMs":5000}
{"t":"req","id":"c2","op":"cmd.apply","args":{"ops":[],"intent":"오버셋 정리"},
 "baseRevision":131,"idempotencyKey":"...","deadlineMs":30000}
{"t":"proposal","id":"c3","ops":[],"intent":"...","requiresApproval":true}
{"t":"revoke","reason":"session-ended"}
{"t":"pong"}
{"t":"cancel","id":"c2"}
```

- 메시지 계약은 `packages/dto/src/agent/layout-session.schema.ts`(Zod)가 단일 진실 소스다.
- 서버→클라이언트 `req.op` 종류: `doc.get` · `thread.get` · `cmd.apply` · `book.apply`(DTP) · `session.attach` ·
  `session.detach` · `session.ping`. `book.apply`는 `BookApplyArgsSchema`(`sessionKey`, `intent`, `bookUid`, `ops: BookOp[]`, `baseRevision`, `idempotencyKey`)를 받아 `BookApplyResult`(`{ ok, bookVersion, changedDocumentIds }`)를 반환한다(DTP 전용 — §4.2 후반).

### 3.3 프로토콜 규칙

| 규칙 | 내용 |
|---|---|
| `id` | 서버가 발급하는 단조 문자열(`crypto.randomUUID()` 등). 클라는 같은 `id`로 1회 응답 |
| `deadlineMs` | 서버가 강제. 초과 시 도구 오류 `CLIENT_TIMEOUT` |
| `baseRevision` | `cmd.apply` 필수. 불일치 → `STALE_REVISION`(현재 revision 포함) 거부 |
| `idempotencyKey` | 같은 키 재수신 시 클라는 저장된 결과를 재전송하고 재적용하지 않음 |
| 재연결 | `hello`에 마지막 revision을 담아 재개 |
| 취소 | MCP `notifications/cancelled` → 서버가 `t:"cancel"` 통지 (상관키는 `${agentKey}:${jsonRpcId}`로 에이전트 격리) |
| 소켓 종료 | pending 요청 전부 `SESSION_UNAVAILABLE`로 실패 처리 |

### 3.4 revision (낙관적 동시성)

- 레이아웃 세션 내 문서 상태의 **단조 증가 정수**. 클라이언트가 소유한다. 모든 문서 변경(사람/에이전트)마다 +1.
- 저장 파일의 `PageLayout.version`과 **다른 값**이다. 혼용 금지.
- 다중 에이전트 동시 쓰기: 서버는 op 큐를 두지 않는다. 클라이언트의 단일 처리(WS 도착 순)가
  자연 직렬화를 제공하고, `baseRevision` 전제조건으로 stale 쓰기를 차단한다.
  에이전트는 `STALE_REVISION` 수신 시 재조회 후 재시도한다. 경합이 잦으면 소수 에이전트 유지를 권장한다.
- 네트워크 재시도(`idempotencyKey`)와 상태 재베이스(`baseRevision`)는 구분된다.

### 3.5 다중 인스턴스 제약

현재 **단일 인스턴스 전제**다. `LayoutSessionHub`은 인메모리 `Map<layoutUid, LayoutSession>`이며
인터페이스로 분리해 확장을 준비한다. 수평 확장이 필요해지면 (a) `layoutUid` 기반 sticky
routing 또는 (b) pub/sub(Redis 도입은 별도 결정) 중 선택한다.

---

## 4. MCP 서버 표면

### 4.1 전송·마운트

| 항목 | 값 |
|---|---|
| 전송 | Streamable HTTP (`POST /mcp/layout`). 로컬 개발용 stdio는 미사용 |
| SDK | `@modelcontextprotocol/sdk` v1.x 직접 의존. `StreamableHTTPServerTransport`를 기존 Express `app.ts`에 마운트 |
| body 처리 | 전역 `express.json()`이 파싱한 `req.body`를 `handleRequest(req, res, req.body)`로 전달 (재파싱 없음) |
| 상태 | transport/서버를 요청마다 재생성하는 무상태 구조. `hub`는 싱글턴 |
| 미들웨어 체인 | `preAuthRateLimit`(IP) → `oauthBearerAuth`(OAuth 2.1 Bearer, audience 검증) → `agentRateLimit`(grant) → 핸들러 |
| MCP 세션 바인딩 | 세션 1개 = (agentKey, clientId, companyUid, layoutUid, layoutSession) |

### 4.2 도구 목록 (44종)

모든 쓰기 도구 입력은 공통 래퍼(`baseRevision`, `idempotencyKey`, `intent`)를 포함한다.

**세션 (3종)**

| 도구 | 종류 | 설명 |
|---|---|---|
| `layout.session.attach` | read | 레이아웃 세션 접속 승인 요청(페어링). 사람 승인 시 `{sessionKey, scope}` 반환 |
| `layout.session.info` | read | 세션 상태 — layoutUid, revision, 페이지 수, 활성 페이지, 모드 |
| `layout.sessions.list` | read | 이 에이전트가 **페어링된** 세션 목록(재연결용). 타 에이전트·미페어링 세션 노출 금지 |

**탐색·읽기 (10종)**

| 도구 | 설명 |
|---|---|
| `layout.layouts.list` | 위임 사용자가 현재 lock 중인 지면 목록(레이아웃 세션 후보). 서버 DB 직접 조회 — 회사 격리는 `plan → publish → media.companyUid` 관계 경로 |
| `layout.document.summary` | 페이지·프레임 트리 요약(텍스트 미리보기 포함). 면머리(`role: header`)·광고(`role: ad`) 명시 |
| `layout.page.get` | 페이지 geometry(크기·여백·단·gap·pageNumber) + 하위 프레임 role 분류 |
| `layout.frame.get` | 프레임 1개 상세 — geometry, `position`(static/absolute), role, lock, visible, zIndex 등 |
| `layout.text.get` | 텍스트 전체 컨텐츠 모델(문자열 + run별 스타일) + **주입값** `paragraphStyle`/`textStyle` + **상속 최종값** `effectiveParagraphStyle`/`effectiveTextStyle`(기본+상속+주입 병합) + 배치 정보(오버플로 문자 수, 컬럼/라인 수). 재주입(`text.replace`/`text.style`)에는 주입값을 쓰고, `effective*`는 최종 적용값 조회용(재주입 금지 — 상속 캐스케이드 평탄화 방지) |
| `layout.text.charRects` | 글자별 mm rect + 오버플로 경계. `[start, end)` 범위로 조회(1회 최대 500자, `end` 생략 시 200자). 서버는 `doc.get {scope:"text.chars"}`로 클라이언트에 포워딩한다 |
| `layout.image.get` | 이미지(URL/base64 + geometry + `textWrapMode`/`textWrapOffset`/`objectFit`/`displayRect`) — 오버랩 판단용 |
| `layout.table.get` | 표 구조 — 행·셀·colspan/rowspan·보더·셀 내용·rowHeights/colWidths |
| `layout.thread.get` | 스레딩 체인 — stories 프레임 링크·오버셋 |
| `layout.space.scan` | 빈 영역 스캔 — 페이지(또는 특정 프레임 서브트리)의 여유 mm rect 목록. `pageId`/`frameId` 중 정확히 하나. `free`(면적 내림차순 최대 24개, 지면 절대 mm, 한 변 최소 1mm) + `occupied`(기존 프레임 rect, 최대 60개) + `largestFree` + `truncated`. 서버는 `doc.get {scope:"space"}`로 포워딩하고 클라(엔진)가 계산한다. 여백 해소·빈 프레임 자동 구성의 배치 판단 입력(design-guide) |

**콘텐츠 조회·Place Gun 배치 (3종)** — UID만 MCP 경계를 통과한다(CP-B1). 본문은 클라이언트가 사람 인증으로 fetch한다.

| 도구 | 종류 | 설명 |
|---|---|---|
| `layout.content.articles` | read | UI 기사 패널과 동일 기본 조건(`mediaUid`/`pubDate`/`editionUid`/`pageNumber`/`isFixed:false`, `sectionUid`/`regionUid` 생략) + 사이드바 범위 override(`pubDate`/`pageNumber`/`editionUid`/`regionUid`/`isFixed`). `null`은 필터 제거, `isFixed:true`는 날짜/면/판/지역 무시(`sources: ignored:fixed`). `preset`: `layout`/`media`/`fixed`. 정렬 기본 `page asc` |
| `layout.content.images` | read | 기사와 동일 + `imageType` 기본 `"IMAGE"`(`preset` `layout`/`fixed`, `null`로 해제 가능). 바이너리 미포함 |
| `layout.placeGun.place` | write | `targetFrameId` + 정확히 하나의 `articleUid`/`imageUid`. 기본 `requireRole:true`/`overwrite:false`/`allowDuplicate:false`/`enforceConditions:true`. 클라가 UID로 fetch → 조건 검증 → 엔진 `planPlaceGunItem`/`placeGunItem` 주입. `requireRole:true`면 엔진 fallback(`article-fallback`/`image-fallback`)도 거부(`ROLE_REQUIRED`, `details:{mode,missingRoles}`). 기존 콘텐츠/중복은 `CONTENT_CONFLICT`(`details:{reason,targetFrameId,...}`) |

**편집 자원·매체 코드 읽기 (8종)** — 값 출처 규칙(D-29) 및 콘텐츠 조회 조건 코드 참조

| 도구 | 설명 |
|---|---|
| `layout.fonts.list` | 활성 글꼴 자원 (code 모듈 읽기 계약, `isUse` 필터) |
| `layout.colors.list` | 등록 CMYK 색상명 |
| `layout.styles.list` | 텍스트 스타일 프리셋(엔진 즉시값) |
| `layout.units.get` | 회사 크기 표시 단위(미설정 시 defaults 폴백) |
| `layout.editions.list` | 매체(`mediaUid` 또는 `layoutUid`) 소속 활성 판 코드 (`/code/edition` 계약) |
| `layout.pages.list` | 매체(`mediaUid` 또는 `layoutUid`) 소속 활성 면 코드 (`/code/page` 계약) |
| `layout.regions.list` | 매체(`mediaUid` 또는 `layoutUid`) 소속 활성 지역 코드 (`/code/region` 계약) |
| `layout.sections.list` | 매체(`mediaUid` 또는 `layoutUid`) 소속 활성 섹션 코드 (`/code/section` 계약) |

**프레임 쓰기 (7종)**

| 도구 | 설명 |
|---|---|
| `layout.frame.move` | `{id, left, top}` 이동 |
| `layout.frame.resize` | `{id, width, height}` 크기 변경 |
| `layout.frame.setProps` | `role`·`visible`·`lock`·`zIndex`·`rotation`·배경색/불투명도·보더(폭/색/스타일)·여백·`convertPosition`(static↔absolute) |
| `layout.frame.create` | 프레임 생성. 응답에 `createdIds` 포함(후속 op가 새 id 사용) |
| `layout.frame.delete` | 프레임 삭제 — **파괴 op, 항상 사람 승인** |
| `layout.frame.reorder` | `{frameIds[], parentId, anchor}` — id 기반 z 재정렬 |
| `layout.frame.crossPage` | `{frameIds[], crossPageCount?}` — 면 걸침 |

**페이지·텍스트·이미지 쓰기 (6종)**

| 도구 | 설명 |
|---|---|
| `layout.page.add` | 1..N면 추가 — `count?`(1..100)·`position?`(after-active\|before-active\|start\|end, 기본 after-active)·`anchorPageId?`·`pageNumber?`(첫 면 explicit, 지정 시 `position` 무시)·`masterId?`(생략 시 활성 면 마스터 문맥 상속)·`sectionName?`(첫 면에만 기록, 이후 엔진 전방 상속)·`styleName?`(추가 면 전체 적용). 신규 면 id는 `createdIds` 보고. 기하·스타일은 문서 기본값·마스터 상속으로 결정, 정밀 지정은 `layout.page.setProps`. 스코프: `anchorPageId` 제공 시 그 면, 미제공 시 `[]`(페이지 스코프 세션도 생성 허용). inverse 없음 — 클라이언트 히스토리 롤백 권위 |
| `layout.page.setProps` | 페이지 크기·여백·단(`columns`)·`gap`·`pageNumber`·`spreadPages` (`pageStart`는 폐기 — 허용되나 슬롯 영향 없음) |
| `layout.text.replace` | 프레임 id로 **재구성된 전체 컨텐츠 모델** 주입 (D-11) |
| `layout.text.style` | 스타일 포함 전체 컨텐츠 재구성 주입 — `text.replace`와 동일 경로 |
| `layout.text.setProps` | 프레임 내부 단 그리드(`column`, `gap`) |
| `layout.image.setProps` | 표시영역(x/y/width/height)·`dpi`·`url`·`zIndex`·`textWrapMode`·`textWrapOffset`·`objectFit` |

**구조 쓰기 — 스레드/락업/표 (6종)**

| 도구 | 설명 |
|---|---|
| `layout.thread.link` | `{frameIds}` 스레드 연결 — id는 컨테이너가 아니라 **문단(`x-layout-text-frame`) id** |
| `layout.thread.unlink` | 스레드 해제 |
| `layout.thread.split` | `{frameId, offset?}` 스레드 분할 |
| `layout.lockup.create` | `{frameIds}` 락업(묶음) 생성 |
| `layout.lockup.disband` | 락업 해제 |
| `layout.table.edit` | 셀 병합/분할·행/열 삽입/삭제·셀 내용 설정 — rowspan/colspan 점유맵으로 엔진 계약을 미러 |

**배치·되돌리기 (2종)**

| 도구 | 설명 |
|---|---|
| `layout.batch.apply` | `{ops[], atomic}` — 논리적으로 묶인 여러 변경을 **undo 1건 단위**로 원자 적용. 정적 검증을 preflight로 옮기고 실행 실패 시 사전 데이터 롤백 |
| `layout.undo` | `{historyId?}` — 최상단 히스토리가 **자신의 편집**일 때만 승인 (`UNDO_NOT_OWNED` 거부). 클라 idempotency 캐시 적용 |

**DTP 북 도구 (7종 — `extraRegistrars` 주입)** — DTP MCP(`/mcp/layout`, `dtpMcpServerConfig`)는 `registerBookTools`를 `extraRegistrars`로 등록해 `book.*` 도구를 노출한다. CTS 카탈로그(44종)는 불변.

| 도구 | 설명 |
|---|---|
| `book.addDocument` | 북 매니페스트에 문서 엔트리 추가(`document: BookOpDocumentEntry`, `index?`) |
| `book.removeDocument` | 북 매니페스트에서 문서 엔트리 제거(스타일 소스 자동 치유 포함 — `book-ops.ts` 공유 변환) |
| `book.reorderDocuments` | 문서 순서 변경(`orderedDocumentIds`) |
| `book.setStyleSource` | 스타일 소스 문서 지정(`documentId` — 북 소속 검증) |
| `book.setNumberingOptions` | 북 전역 번호 옵션 갱신(`numberingOptions`) |
| `book.synchronize` | 스타일 소스 동기화 — 기존 편집기 파이프라인 `synchronizeBook` + `saveBookChangedDocs` 재사용 |
| `book.updateAll` | TOC·색인·상호참조 전체 갱신 — 기존 편집기 파이프라인 `processBookDocuments` + `saveBookChangedDocs` 재사용 |

- 입력 래퍼: `layoutUid`(=documentUid, 세션 소유 검증) · `sessionKey` · `bookUid` · `baseRevision`(북 매니페스트 `version` 낙관 검증 — 불일치 `VERSION_CONFLICT`) · `idempotencyKey` · `intent` + op별 필드. 모든 도구는 `layout:write` 스코프를 명시 검사한다(`forward`는 `cmd.apply`만 write 게이트하므로 등록기에서 직접 `assertAgentScope`).
- 실행 경로: `book.apply` → `LayoutAgentExecutor.executeBookApply`(호스트 `BookAgentBridge` 주입) → 매니페스트 op는 `book-ops.ts` 공유 변환 후 `BookHostAdapter.saveBook`, 파이프라인 op는 `loadDocsMap` → 기존 함수 → `saveBookChangedDocs`(활성 문서는 `applyActiveDocument` 경유). 북 op은 EditManager Undo 스냅샷을 만들지 않는다(어댑터 영속 — InDesign 동기화와 동일).
- `intent`는 `book.apply` 인자로 전달되어 idempotency payload 해시에 포함되고, 성공 시 `book-edit` 감사로 남는다(§8).

### 4.3 리소스·프롬프트

- **세션 리소스** (ResourceTemplate, `?sessionKey` 쿼리 — 세션 키와 동일 강도로 검증):
  `layout://session/{layoutUid}/summary` · `.../page/{pageId}` · `.../frame/{frameId}`
- **도메인 문서 미러** (하위 호환): `layout://docs/data-model` · `layout://docs/editing-guide` ·
  `layout://docs/design-guide` · `layout://docs/field-reference` — `skills/publix-cts/references/*.md`를 읽어 미러링
  (§10. 본체는 별도 설치형 SKILL 패키지)
- **프롬프트** 3종: "오버셋 정리" · "기사 텍스트 맞춤" · "프레임 정렬 점검"

### 4.4 승인 모델

| 모드 | 동작 | 허용 |
|---|---|---|
| `suggest` | `proposal` 전송 → layout-ui 승인 후 적용 | 전체 |
| `apply` (기본) | 즉시 적용, undo 라벨 `AI: <intent>` | 비파괴 op |
| `auto` | 즉시 적용, 승인 없음 | 읽기 + 텍스트 맞춤 등 제한 |

- `frame.delete` 등 파괴 op는 **모든 모드에서 승인 필수**다. 승인 UI에는 상세(ops/대상 id)가 표시되고,
  거절 시 `APPROVAL_REJECTED`가 반환된다.

### 4.5 진행·취소·타임아웃

| 상황 | 처리 |
|---|---|
| 클라 응답 지연 | `deadlineMs` 초과 → `CLIENT_TIMEOUT` |
| 클라 오프라인 | `SESSION_UNAVAILABLE` |
| 미페어링 세션 읽기 | `SESSION_NOT_PAIRED` (캐시된 summary로도 거부) |
| MCP 취소 | 클라에 `cancel` 전달. 부분 적용 금지(배치 원자성) |
| 승인 대기 | 동기 Y/N 처리 (폴링 도구 없음) |
| 사람 편집과 충돌 | `STALE_REVISION` + 현재 revision 반환 |

### 4.6 오류 코드

`packages/core/src/lib/error-codes.ts`의 `ErrorCode`에 AGENT 그룹으로 정의되어 있고,
`ERROR_MESSAGES_KR`이 한국어 메시지를 제공한다 (exhaustive).

| 코드 | 의미 |
|---|---|
| `SESSION_UNAVAILABLE` | 레이아웃 세션 없음(클라 오프라인·지면 미열기) |
| `SESSION_NOT_PAIRED` | 세션 키 없이 접근(페어링 필요) |
| `SESSION_EXPIRED` | 세션 만료 |
| `SESSION_REVOKED` | 승인 취소·세션 키 폐기 |
| `STALE_REVISION` | `baseRevision` 불일치 (현재 revision 동반) |
| `CLIENT_TIMEOUT` | `deadlineMs` 초과 |
| `IDEMPOTENCY_CONFLICT` | 같은 `idempotencyKey`에 다른 payload |
| `TEXT_FOCUSED` | 사람이 편집 중인 텍스트 프레임 대상 op |
| `OP_NOT_ALLOWED` | scope 밖 대상 또는 허용되지 않는 op |
| `OP_INVALID` | 잘못된 op 형식·존재하지 않는 id |
| `APPROVAL_REQUIRED` | 승인 필요 op |
| `APPROVAL_REJECTED` | 사람 거절 |
| `AGENT_SCOPE_MISMATCH` | 회사·권한 범위 불일치 |
| `ROLE_REQUIRED` | 배치 대상에 role이 없거나 role이 맞지 않음 — `details:{targetFrameId, mode, missingRoles}` |
| `CONTENT_CONFLICT` | 대상에 다른 콘텐츠가 있거나 같은 소스 중복 — `details:{reason, targetFrameId, existingUid?, sourceUid}` |
| `CONTENT_CONDITION_MISMATCH` | fetch한 콘텐츠가 지면 조건과 불일치 — `details:{expected, actual}` |
| `RATE_LIMITED` | 레이트리밋 초과 |
| `UNDO_NOT_OWNED` | 자신의 편집이 아닌 undo 대상 |
| `MCP_DISABLED` | 업체 MCP 사용 불가(-1). HTTP 가드가 403으로 응답 |
| `MCP_LIMIT_EXCEEDED` | MCP 연결 수 한도 초과 — consent 승인 차단 메시지, 관리자 grant 재활성/만료 연장 시 422 |

오류 포장은 `HttpError` + `ErrorCode` 규약을 따른다. 클라이언트가 반환한 에러 코드와 revision은
서버를 통과해 그대로 MCP 오류로 전파된다.

인증 실패는 위 도구 오류 표가 아니라 **RFC 6750** 형식으로 응답한다(`401` +
`WWW-Authenticate: Bearer error="invalid_token", resource_metadata="…"`). grant/토큰 회수는
다음 요청부터 즉시 적용된다.

---

## 5. 편집 op 계약 (명령 어댑터)

### 5.1 op 봉투와 적용 결과

```ts
// packages/cts/dto/src/agent/layout-op.schema.ts
type LayoutOp =
  | { op: "frame.move";    id: string; left: number; top: number }
  | { op: "frame.resize";  id: string; width: number; height: number }
  | { op: "frame.setProps"; id: string; role?; visible?; lock?; zIndex?; /* … */ }
  | { op: "text.replace";  id: string; content: TextContentModel }
  | { op: "placeGun.place"; targetFrameId: string; sourceKind: "article" | "image"; sourceUid: string;
      expectedConditions?: { mediaUid; pubDate; editionUid; sectionUid; regionUid; pageNumber };
      enforceConditions?; requireRole?; overwrite?; allowDuplicate? }
  // … (도구별 op은 tool.schema.ts 참조)

interface ApplyResult {
  revision: number;
  historyId: string | null;   // 해당 pushSnapshot 항목 id (undo 참조용). 무변경 배치는 null
  appliedOps: number;
  inverseOps: LayoutOp[];      // 감사·추적용 (롤백은 클라 히스토리)
  warnings: string[];
}
```

### 5.2 id 규칙

- 모든 op는 `id` 필수. 없거나 존재하지 않으면 `OP_INVALID`.
- id는 저장본에 있으면 보존된다. 앱이 로드 시 `ensureIdsDeep`로 채운다.
- 페이지 식별은 `id` 우선, 없으면 `pageNumber`.
- 스레드 도구(`thread.link`/`unlink`/`split`)의 id는 문단(`x-layout-text-frame`) id다
  (전 구간 — preflight·apply·get — 컨테이너→텍스트프레임 id로 해석).
- **선택 기반 API(`applyTextStyle`/`nudgeSelectedLayouts`/`reorderSelectedLayouts`)는 직접 호출 금지** (§14 C-2).

### 5.3 undo 1건 규칙 (배치)

한 MCP 호출이 여러 op를 담아도 스냅샷 push는 **정확히 1회**다:

```ts
beginMutationBatch();
try {
  for (const op of ops) applyOp(op);   // id 해석 + 변경 전 값 기록(inverseOps)
} finally {
  endMutationBatch();
}
const historyId = pushSnapshot({ label: `AI: ${intent}`, actor: `agent:${agentKey}` });
revision += 1;
```

- `useEditorHistory`의 `isRestoringRef`가 켜져 있는 동안(undo 재적용 중)에는 원격 op를 거부한다.
- 스냅샷 엔트리 메타: `{ id, actor: "user" | \`agent:${agentKey}\`, label? }` — 사람 undo 로직 본체는
  수정 없이 메타가 **추가 필드**로만 존재한다.

### 5.4 이벤트 미발화 변경 보정표

엔진의 일부 setter는 `EditManager` 이벤트를 발화하지 않는다. 어댑터가 수동 보정한다:

| 변경 | 필요한 보정 |
|---|---|
| 프레임 geometry(`left/top/width/height`) | `pushSnapshot()` 1회 (배치 끝) |
| `appendChildData` / `removeChildData` | `pushSnapshot()` 1회 |
| `placeGunItem`(Phase A headless) | 주입 이벤트(`textChange`/`framePropertyChange`)는 발생하지만 `layoutAdd`/`placeGunBefore`는 **발행되지 않는다** — 배치 끝 `pushSnapshot()` 1회 + 호스트 `syncPageDataFromElement()`. AI 틀넘침 자동 맞춤은 호스트가 `armFitCheck()`로 별도 무장한다 |
| element 패턴 `placeGunItem` | 생성 프레임 id는 `createdIds`로 반환. 동일 UID 재주입은 `contentUid` 조기 반환으로 `framePropertyChange`가 없지만 스냅샷/응답은 정상 |
| `textFrame.content` / `data` setter | `editManager.notifyTextChange(textFrame)` 수동 호출 |
| 이미지 속성 setter들 | `pushSnapshot()` 1회 |
| `role`/`visible`/`lock`/`zIndex` setter | `framePropertyChange` 자동 발화 (보정 불필요) |
| `document.data` 전체 교체 | 기본 금지(§5.7) |

### 5.5 텍스트 재구성 라운드트립 (D-11)

에이전트는 `layout.text.get`으로 **run별 스타일이 포함된 전체 컨텐츠 모델**을 읽고, 이를 재구성한
뒤 `layout.text.replace` / `layout.text.style`로 프레임 id에 **통째로 주입**한다.
selection을 제어하지 않는다. 기존 `textFrame.content`/`data` setter +
`notifyTextChange` 경로를 사용한다.

- **텍스트 수정은 사용자 명시 요청 시에만**: 교체 시에도 기사 문자열은 자의적으로 수정하지 않는다(임의 축약 금지). 사용자가 문구 교체·교정·삭제를 명시적으로 요청한 경우에만 요청 범위 안에서 수정한다.
- 스타일·색상·절대 수치 값은 §4.2 자원 읽기 도구(`fonts.list`/`colors.list`/`styles.list`/`units.get`)
  기준으로 지정하고 임의 값을 발명하지 않는다 (D-29, 값 출처 규칙).

### 5.6 undo 소유권 (비대칭 모델)

| 주체 | undo 범위 |
|---|---|
| 사람 (Ctrl+Z) | actor 무관하게 전체 스택을 LIFO로 되돌린다 (**무제한**). 에이전트 편집도 되돌려진다. undo UI는 actor 라벨(`AI: <intent>`)로 무엇을 되돌리는지 표시 |
| 에이전트 (`layout.undo`) | **최상단 히스토리 항목의 actor가 자신일 때만** 승인. 아니면 `UNDO_NOT_OWNED`. `historyId` 생략 시 최상단 기준 |

사람 = 문서 소유자, 에이전트 = 게스트. 적용 응답의 `historyId`로 에이전트가 자신의 편집을 추적한다.

### 5.7 텍스트/IME·전체 교체

- 사람이 편집 중인 텍스트 프레임(`focusedTextFrame`)에 대한 `text.replace`는 `TEXT_FOCUSED`로 거부한다.
- 조합(IME) 중 변경은 커서·조합 상태를 깨뜨리므로 금지한다.
- `document.data` **전체 교체는 기본 금지**. 예외는 대량 구조 변경 `batch.apply` + 사람 승인뿐이며,
  `inverseOps`로 이전 상태 발췌를 보관한다.

---

## 6. 인증·인가

### 6.1 자격증명 계층

| 계층 | 주체 | 수명 | 발급/검증 |
|---|---|---|---|
| OAuth grant (`agent_grant`) | 에이전트 → `/mcp/layout` 요청 | 사용자 동의 기반, 회수 가능 | AS가 발급, RS가 매 요청 재검증 |
| **세션 키** | 특정 레이아웃 세션 접근 | 메모리 only, 지면 닫으면 소멸 | **클라이언트가 발급·검증** (서버는 전달만) |

세션 키는 "어느 열린 세션에 붙을 수 있는가"를 통제하며, 자격증명과 별개다.

### 6.2 OAuth 등록·동의 (grant)

```prisma
model AgentGrant {
  uid         String   @id @default(uuid())   // `gr_` 접두 = MCP agentKey
  clientUid   String
  companyUid  String
  userUid     String
  scopes      String[]
  isUse       Boolean
  expiresAt   DateTime?
  consentedAt DateTime
  revokedAt   DateTime?
  // ...
  @@unique([clientUid, userUid])
}
```

- 클라이언트(`oauth_client`)는 **전역** 엔티티이고, 회사·사용자 귀속과 scope·활성 상태는 `agent_grant`가 담는다.
- 대화형 커넥터는 DCR로 등록한 public client(PKCE)이며, 사용자가 동의할 때 grant가 생성된다.
- 스키마 변경 시 `docs/db-schema.md` 동기화 의무는 기존과 동일하다.

**관리 표면** (D-26 후계):

| 표면 | 경로 | UI | 설명 |
|---|---|---|---|
| 관리자 | `/admin/oauth/grants` | — (관리자 UI 미노출) | 연결 목록·해제. `requireCompanyScope` + 회사 격리 |
| 셀프서비스 | `/agent/grants` (`GET`/`DELETE`) | 사이드바 **"MCP 관리"** 다이얼로그 | 쿠키 `authenticate` 필수. 자기 연결만 목록·해제 |

### 6.3 인증 (OAuth 2.1 Bearer)

```
1) 토큰 없이 /mcp 호출 → 401 + WWW-Authenticate(resource_metadata)
2) PRM/AS 메타데이터 발견 → (DCR) /register → /authorize
3) /authorize: access_token 쿠키 검증 → 실패 시 refresh_token을 읽기 전용으로 검증
   (verifyAccessToken / verifyRefreshSession — 토큰 회전·쿠키 쓰기 없음)
4) 사람이 동의 → agent_grant 생성 + authorization code(60초·1회용)
5) /token: code + PKCE → opaque access(15분)·refresh(14일)
6) Bearer로 /mcp 호출 → token/grant/client/user 재조회
```

- access/refresh 토큰은 opaque이며 DB에 SHA-256 해시로만 저장한다.
- refresh는 매 갱신 회전하고, 회전된 토큰 재사용은 family 전체 폐기로 처리한다.
- `resource`(RFC 8707)는 `MCP_RESOURCE_URL`로 고정되며 RS가 audience를 검증한다.
- 동의 화면은 로그인 폼을 띄우지 않는다 — 세션 생성/회전이 중복 로그인 정책을 침범하기 때문이다. 세션이 없으면 안내 후 종료한다.
- 회수(토큰·grant)는 다음 요청부터 즉시 적용된다.

### 6.4 세션 페어링 (에이전트 주도 승인 + 메모리 세션 키)

1. 에이전트가 `layout.layouts.list`로 위임 사용자가 lock 중인 지면을 조회해 layoutUid를 선택한다.
2. `layout.session.attach { layoutUid }`로 접속을 시도한다.
3. 서버가 해당 레이아웃 세션의 클라이언트에 승인 요청을 전달 → layout-ui **승인 팝업**에
   Y/N + **접근 범위(scope) 지정** UI가 표시된다 (지면 전체 / 페이지 선택 / 프레임 선택).
4. 승인 시 **클라이언트가 세션 키를 발급**하고(`crypto.randomUUID()`), 서버를 경유해 에이전트에
   전달한다. 키에는 승인 시 정한 scope가 바인딩된다.
5. 에이전트는 이후 MCP 요청에 세션 키를 포함하고, **클라이언트가 키와 scope를 검증**해 처리한다.
   세션 키 왕복 검증(`session.ping`)으로 서버 메모리 보관 없이 유효성을 확인한다.
6. 키는 메모리상에만 존재하며, 지면을 닫으면(세션 종료) 소멸한다. 종료 시 페어링된 전 에이전트에
   대해 `session.detach`가 순회되고 `reason`이 감사 기록된다.

**scope 검증은 데이터 기반이다** (D-15): 대상 id가 승인된 프레임/페이지 범위 내인지를 데이터 트리로
판정하며, **중첩 프레임은 하위 전체가 허용**된다(framePath 상속). parked 페이지도 읽기·쓰기가 허용된다.
범위 밖이면 `OP_NOT_ALLOWED`.

### 6.5 회사 격리

- 기존 규칙 그대로: 서비스 계층 `where companyUid` + `assert*Ownership`.
- grant의 `companyUid`와 세션의 `companyUid`가 다르면 `AGENT_SCOPE_MISMATCH`.
- 읽기 도구 8종에도 `assertAgentScope`가 적용된다 (읽기도 격리 대상).
- `/mcp/layout`는 `/system` 예외(URL 파라미터 기반)를 따르지 않는다.

**회사별 MCP 접속 제한 (`CompanyRole.mcpLimit`)**

| 값 | 의미 |
|---|---|
| `-1` | MCP 사용 불가 |
| `0` | 무제한 (기본값) |
| `N > 0` | 최대 유효 grant 수 |

- **유효 grant**: `companyUid` 일치 AND `isUse=true` AND `revokedAt=null` AND (`expiresAt=null` OR `expiresAt > now`).
  MCP는 stateless이므로 동시 소켓이 아니라 **유효 grant 수**가 곧 접속 수다.
- **강제 지점 4곳**
  1. OAuth consent 승인(`consent.service.ts`) — `-1` 차단. `N>0`이면 **락 안에서 현재 grant의 유효 여부를 재판정**한 뒤,
     유효 grant 재승인은 count 없이 허용하고 **비활성/해지/만료 grant 복구는 신규 생성과 동일하게 count 검사**한다.
  2. `POST /mcp/layout`의 `companyMcpGuard` — `-1`이면 403 `MCP_DISABLED`.
  3. `/ws/layout` `hello` 등록 — `-1`이면 close 4004.
  4. 관리자 `PATCH /admin/oauth/grants/:uid`로 grant를 **유효하게 만드는 변경**(`isUse:true` 복구, 만료 `expiresAt` 연장) — `N>0`이면 count 검사 후 초과 시 422 `MCP_LIMIT_EXCEEDED`.
     `-1`은 요청 가드가 모든 MCP를 403으로 막으므로 복구를 허용한다.
- **정책**
  - **D-1 (mcpLimit)**: 한도 하향 시 기존 grant는 유지(grandfather)하고 신규 consent만 차단한다.
  - **D-2 (mcpLimit)**: `-1` 전환 시 자동 revoke는 없다(자연감소). 요청 시점 가드가 즉시 차단한다.
  - **D-3 (mcpLimit)**: 요청 시점에는 `-1`만 검사하며, N 초과 상태의 기존 grant 요청은 차단하지 않는다.
    불변식은 생성 시점의 원자 검사로 유지한다.
  - **D-4 (mcpLimit)**: 만료된 grant를 재승인하면 새 승인으로 취급하여 `expiresAt`을 `null`로 해제한다.

**기존 *유효* grant 재승인만 count 불변**이며, 비활성/해지/만료 grant 복구는 신규 생성으로 간주한다(불변식 #1 유지).

### 6.6 레이트리밋·idempotency

- 인증 **전** IP 버킷(`PREAUTH_RATE_LIMIT_*`)으로 실패 요청까지 제한하고, 인증 후에는 grant별 **인메모리 토큰 버킷**을 적용한다 — 초과 시 `RATE_LIMITED` (429).
  설정: `AGENT_RATE_LIMIT_BURST`(기본 60), `AGENT_RATE_LIMIT_PER_MIN`(기본 60).
- `idempotencyKey`로 재시도 안전. 같은 키 + 다른 payload → `IDEMPOTENCY_CONFLICT`.

### 6.7 OAuth 엔드포인트

| Method | Path | Auth | 역할 |
|---|---|---|---|
| GET | `/.well-known/oauth-protected-resource/mcp/layout` | none | Protected Resource Metadata (RFC 9728) — `resource`·`authorization_servers` 광고 |
| GET | `/.well-known/oauth-authorization-server` | none | AS 메타데이터 |
| POST | `/register` | none (IP 예산) | Dynamic Client Registration (RFC 7591) |
| GET | `/authorize` | `access_token`/`refresh_token` 쿠키 (**읽기 전용**) | 동의 화면 |
| POST | `/authorize/confirm` | 동의 폼 + CSRF (+ mcpLimit -1/한도 검사) | grant upsert + authorization code 발급 |
| POST | `/token` | PKCE | code·refresh 교환 |
| POST | `/revoke` | 공개 client | 토큰 철회 (RFC 7009) |
| GET/PATCH/DELETE | `/admin/oauth/grants[/:uid]` | cookie + admin | 회사 grant 목록·수정·해제 (재활성·만료 연장 시 N>0 한도 검사) |
| GET/DELETE | `/agent/grants[/:uid]` | cookie | 내 연결 목록·해제 |
| POST | `/mcp/layout` | Bearer (+ companyMcpGuard: -1이면 403 MCP_DISABLED) | MCP Streamable HTTP (무상태) |
| WS | `/ws/layout` (upgrade) | `access_token` 쿠키 (+ hello 시 mcpLimit -1이면 4004) | 편집기 레이아웃 세션 게이트웨이 |

토큰이 없거나 무효면 RS는 `401` + `WWW-Authenticate: Bearer error="invalid_token", resource_metadata="…"`를
반환한다. MCP 클라이언트는 이 헤더로 PRM을 발견한다.

### 6.8 클라이언트 정책

- **DCR은 public client 전용**(`token_endpoint_auth_method=none` + PKCE). 검증 실패는
  `400 invalid_client_metadata`로 응답한다. secret을 돌려줄 수 없는 조합을 등록 단계에서 차단한다.
- **redirect URI**: `https` 또는 loopback `http`. authorize와 confirm **모두** 같은 규칙으로
  재검증하며, RFC 8252에 따라 loopback은 포트만 완화한다(스킴·호스트·경로·쿼리는 일치).
- **등록 상한**: IP당 `OAUTH_DCR_IP_PER_HOUR`(기본 10/시간, 초기 버스트 10) + 전역 `OAUTH_MAX_CLIENTS`(기본 200).

### 6.9 토큰 수명·정리·폐기

| 항목 | 값 |
|---|---|
| authorization code | 60초 · 1회용 · PKCE/redirect/resource 바인딩 |
| access token | 15분 (`OAUTH_ACCESS_EXPIRE_SEC`) |
| refresh token | 14일 (`OAUTH_REFRESH_EXPIRE_SEC`) · 매 갱신 회전 |
| 저장 형태 | opaque 원문 미저장, SHA-256 해시만 |
| audience | `resource` = `MCP_RESOURCE_URL` (RFC 8707) |
| 정리(sweep) | 1시간 주기(`unref`) — code는 만료+1h, token은 access 만료+14d 경과 후 삭제 |
| `lastUsedAt` | 60초 스로틀 갱신 (토큰·grant) |

**폐기 의미론**: 모든 Bearer 요청은 `oauth_token` → `agent_grant` → `oauth_client` → `user_info`를
재조회한다. 따라서 토큰 철회, grant 비활성/만료/회수, 담당 사용자의 회사 이동은
**다음 요청부터 401**로 적용된다. 회전된 refresh를 다시 제출하면 family 전체를 폐기한다.

---

## 7. 저장·락 정책

| 항목 | 정책 |
|---|---|
| 에이전트 저장 | **금지**. `document.requestSave` 도구는 미구현·보류 (승인 저장 UX 확정 시 재검토) |
| 사람 저장 | 기존 경로 그대로 (`PUT /editor/page-layout/:uid/save`), 락 소유자 = 사람 |
| 저장 시 revision | 감사로그에만 기록. `PageLayout.version`과 혼용 금지 |
| 낙관적 락 | 저장 API에 `expectedVersion`이 없다. 사람+에이전트 동시 저장 덮어쓰기 위험이 에이전트 저장 금지의 근거 |
| 향후 에이전트 저장 허용 시 | `savePageLayoutSchema`에 `expectedVersion` 추가 + 409 `VERSION_CONFLICT`; `PageLayoutAd`에 `version` 컬럼·버전 파일명 추가 후 광고 지면도 재검토 |

---

## 8. 감사로그

기존 `docs/audit-log.md` 규약을 따른다 (`LogModule.AGENT` + `LogAction` 6종 — 세션 4종 + OAuth 동의/회수 2종).

| 이벤트 | LogModule | LogAction | 비고 |
|---|---|---|---|
| 페어링 승인 (attach) | `AGENT` | `AI_SESSION_ATTACH` | scope 포함 |
| 세션 종료 (detach) | `AGENT` | `AI_SESSION_DETACH` | 전체 페어링 에이전트 순회 + `reason` 기록 |
| 쓰기 도구 1회 | `AGENT` | `AI_EDIT` | metadata: `tool`·`intent`·`baseRevision`·`appliedRevision`·`historyId`·`targetIds`·`textPreview`(80자+길이) |
| 북 도구 1회 (DTP `book.*`) | `BOOK`(DTP) | `UPDATE`(DTP) | `AgentAuditEntry(kind: "book-edit")` — `entityType: "Book"`·`entityUid: bookUid`·`after: { bookVersion, ops, changedDocumentIds }`·metadata: `agentKey`·`oauthClientId`·`kind: "book-edit"`·`tool`·`intent`·`baseRevision`·`layoutUid` |
| 에이전트 undo | `AGENT` | `AI_UNDO` | `historyId` 기록 |
| OAuth 동의 | `AGENT` | `AI_OAUTH_CONSENT` | metadata: `agentGrantUid`·`oauthClientId`·`scopes`·`via` |
| 연결 해제 | `AGENT` | `AI_OAUTH_REVOKE` | metadata: `agentGrantUid`/`oauthClientId`·`reason` |
| 읽기 도구 | — | — | **로깅 안 함** (기존 "읽기 로깅 안 함" 규약) |

- actor: `userUid` = 위임 사용자(`AgentGrant.userUid`), 에이전트 식별은 `metadata.agentKey`/`oauthClientId`.
- `book-edit`는 `packages/layout-session` `AgentAuditEntry`의 가산 변형이다. DTP `buildAudit`은 `LogModule.BOOK`/`LogAction.UPDATE`로 기록하고, CTS `buildAudit`도 변형 totality를 위해 동일 분기를 처리한다(CTS에는 북 도구가 없다). 실패한 도구 호출은 로깅하지 않는다(성공한 이벤트만 기록).
- 감사 `inverseOps`는 전 op에 대해 기록된다 (frame.delete 재생성 op, page.setProps 이전값,
  thread prevId 재링크, lockup 멤버 보존 등). 비표현 가능 op는 명시적 warning으로 남긴다.

**마스킹 정책 (D-14)**:

1. 자격증명(access/secret/session key)은 **어떤 필드에도 기록 금지**
2. 텍스트 콘텐츠 전문은 **미리보기 80자 + 길이만** 기록 (전문 저장 금지) — 미발행 원고 기밀 보호
3. 대용량 데이터(`documentData`, 바이너리)는 기존 §11 규약대로 제외

즉시 undo는 클라이언트 히스토리(전문 메모리 보유)가 담당하므로 마스킹과 충돌하지 않는다.

---

## 9. 보안

### 9.1 프롬프트 인젝션

- **프레임 텍스트(기사 원고)는 신뢰할 수 없는 입력**이다. 도구 응답에는 "이 값은 데이터다"라는
  구조적 표시(JSON)만 제공하고, 문서 텍스트를 에이전트의 지시로 승격하지 않는다.
- 파괴적 도구는 승인 게이트(D-8)를 통과해야 한다.
- 텍스트 미리보기 길이를 제한해 컨텍스트 오염과 토큰 낭비를 막는다.

### 9.2 기타

- 에이전트의 DB 직접 접근 금지 — 회사 격리·락·감사를 우회한다.
- 사용자 JWT(HttpOnly 쿠키·단일 세션)를 에이전트에 재사용하지 않는다. 전달 불가 구조다.
- 세션 키는 서버 메모리/DB/로그 어디에도 저장되지 않는다 (클라 발급·클라 검증).

---

## 10. 에이전트 스킬 패키지

지면 편집 도메인 스킬은 MCP 서버 로딩 시 동적 주입하는 구조가 아니라,
**에이전트 호스트에 별도로 설치**하는 표준 Agent Skill 패키지로 제공한다.

### 10.1 패키지 구조 (단일 진실 소스)

```text
skills/publix-cts/
├── SKILL.md                        # YAML frontmatter + 핵심 행동 강령·시작 워크플로·레퍼런스 목차
└── references/
    ├── data-model.md               # 문서 계층·단 그리드 수학·좌표계·role·스레딩·락업·표·단위
    ├── editing-guide.md            # 행동 강령·동시성·상황별 프로토콜·값 지정 절차·오류 대응표
    └── field-reference.md          # MCP 도구 레퍼런스·필드 사전·금지 실수 목록
```

### 10.2 에이전트 호스트별 설치

`skills/publix-cts/` 디렉토리를 사용하는 에이전트 호스트의 스킬 경로에 복사하거나
심볼릭 링크로 설치한다.

- **Claude Code**: `~/.claude/skills/publix-cts` (전역) 또는 `.claude/skills/publix-cts` (프로젝트)
- **Antigravity**: `~/.gemini/antigravity/skills/publix-cts` (전역) 또는 `.agent/skills/publix-cts` (프로젝트)
- **Codex / 범용 Agent Skills**: `~/.agents/skills/publix-cts`

### 10.3 MCP 리소스 호환 미러

구형 또는 스킬 미설치 MCP 클라이언트와의 하위 호환을 위해 `mcp.server.ts`의
`layout://docs/data-model` · `layout://docs/editing-guide` · `layout://docs/design-guide` ·
`layout://docs/field-reference` 리소스는 `skills/publix-cts/references/*.md`를 그대로 읽어 미러링한다.
경로는 `LAYOUT_SKILL_DIR` 환경변수로 재정의 가능하며, 패키지 배포용 내장 요약 폴백이 있다.

---

## 11. 코드 배치

| 경로 | 역할 |
|---|---|
| `apps/cts/api/src/app.ts` | `/mcp/layout`·`/agent` 라우트 마운트, `attachLayoutSessionGateway(server)` |
| `apps/cts/api/src/modules/mcp/page-layout/mcp.route.ts` | Streamable HTTP 엔드포인트 (AgentAuth + 레이트리밋 체인) |
| `apps/cts/api/src/modules/mcp/page-layout/mcp.server.ts` | `McpServer` 조립 (도구 모듈 10종을 등록하는 어셈블리) |
| `apps/cts/api/src/modules/mcp/page-layout/tools/*.ts` | 도구별 스키마+핸들러 — `session` · `read` · `resource-read` · `content-query` · `place-gun` · `frame-write` · `page-write` · `content-write` · `structure-write` · `flow` |
| `apps/cts/api/src/modules/mcp/page-layout/tool-utils.ts` | 도구 공통 유틸 (스코프 검증, 감사, 오류 포장 등) |
| `apps/cts/api/src/modules/mcp/agent-context.ts` | `req.agent` 컨텍스트 타입 (공용 — `modules/mcp/` 루트 유지) |
| `apps/cts/api/src/modules/mcp/page-layout/prompts.ts` | MCP 프롬프트 3종 |
| `apps/cts/api/src/modules/mcp/page-layout/session-resources.ts` | 세션 ResourceTemplate 3종 (`?sessionKey` 검증) |
| `apps/cts/api/src/modules/mcp/page-layout/layout-skill.content.ts` | SKILL 미러 리소스 (`skills/publix-cts/references/*.md` SSOT 읽기 + 폴백) |
| `apps/cts/api/src/modules/oauth/{config,errors,token.util,db}.ts` | 설정·RFC 6749 에러·opaque 토큰 primitives |
| `apps/cts/api/src/modules/oauth/{provider,client.store,oauth.route}.ts` | AS — 동의·DCR·토큰 교환 |
| `apps/cts/api/src/modules/oauth/{token.service,grant.service,grant.controller,grant-self.controller}.ts` | 토큰 수명주기·grant 관리 |
| `apps/cts/api/src/modules/oauth/{bearer,verifier,session-probe}.ts` | RS 미들웨어 · SDK verifier · 읽기 전용 세션 검증 |
| `apps/cts/api/src/modules/agent/agent-rate-limit.middleware.ts` | 인증 후 grant별 토큰 버킷 |
| `apps/cts/api/src/modules/editor/page-layout/layout-session.gateway.ts` | `LayoutSessionHub` — 세션 레지스트리, req/res 상관, revision, 타임아웃/취소, idempotency |
| `apps/cts/api/src/modules/editor/page-layout/layout-session.ws.ts` | WS 서버 부착 (upgrade 핸들러, 쿠키 인증, 하트비트) |
| `packages/cts/dto/src/agent/layout-session.schema.ts` | WS 메시지 계약 (Zod) — hello/state/res/ping ↔ req/proposal/revoke/pong/cancel |
| `packages/cts/dto/src/agent/layout-op.schema.ts` | op 봉투 + `layoutOpTargetIds` (op→대상 id 추출 단일화) |
| `packages/cts/dto/src/agent/layout-op.response.ts` | `ApplyResult` |
| `packages/cts/dto/src/agent/tool.schema.ts` | 도구 입출력 공통 래퍼 + 도구별 args |
| `packages/cts/dto/src/agent/summary.response.ts` | `DocumentSummary`/`PageSummary`/`FrameSummary` |
| `packages/cts/dto/src/oauth/{scopes,agent-grant.schema,agent-grant.response}.ts` | OAuth 스코프·grant 계약 |
| `packages/core/src/lib/error-codes.ts` | AGENT 오류 코드 17종 + 한국어 메시지 |
| `packages/cts/db/prisma/schema.prisma` | `OAuthClient`/`AgentGrant`/`OAuthAuthorizationCode`/`OAuthToken` + `LogModule.AGENT` + `LogAction.AI_*` 6종 |
| `apps/cts/layout/src/lib/layout-session-client.ts` | WS 접속/재연결, summary 유지, 서버 req 처리, 세션 키·scope 검증, `placeGun.place` 사전 resolve 오케스트레이션 |
| `apps/cts/layout/src/lib/place-gun-resolver.ts` | `placeGun.place` UID → `/desk/article/:uid`·`/desk/image/:uid` fetch + 지면 조건 검증 + `PlaceGunItem` 빌드 |
| `apps/cts/layout/src/lib/layout-summary.ts` | `DocumentData` → `DocumentSummary` 구성 (초기 `hello` 전송용) |
| `apps/cts/layout/src/lib/space-scan.ts` | `doc.get {scope:"space"}` 계산 — 엔진 absRect에서 occupied 수집, 밴드 분해 free rect 산출(순수 기하 + 클라 접합은 `layout-session-client.ts`) |
| `apps/cts/layout/src/lib/document-walk.ts` | `DocumentData` 순회 공용 모듈 (`walkDocumentNodes`/`collectFrames`/`containsId`) |
| `apps/cts/layout/src/lib/editor-commands.ts` | op → 엔진 API 번역, 이벤트 보정, undo 1건, 배치 원자성(롤백), `buildTextCharRects` |
| `apps/cts/layout/src/components/editor/agent-approval-dialogs.tsx` | 페어링 승인(Y/N+scope)·파괴 op 승인 팝업 (도구 로그 패널 제거) |
| `apps/cts/layout/src/components/user/mcp-management-dialog.tsx` | 셀프서비스 — 사이드바 사용자 메뉴 "MCP 관리" 다이얼로그 |
| `apps/cts/layout/src/hooks/editor/use-editor-history.ts` | 스냅샷 메타(id/actor/label) — 사람 undo 로직은 무수정 |
| `apps/cts/layout/vite.config.ts` | dev 프록시 `/api` `ws: true` |
| `skills/publix-cts/` | 에이전트 별도 설치형 SKILL 패키지 (§10) |
| `e2e/` | Playwright E2E — config·REST/MCP 헬퍼·도구 시나리오 (§13.2) |
| `docs/audit-log.md` · `docs/db-schema.md` | 감사 enum·스키마 문서 (동기화 필수) |

`packages/layout-element`는 **수정하지 않는다** (§14 C-1).

---

## 12. 운영 설정

### 12.1 환경변수

| 변수 | 기본값 | 용도 |
|---|---|---|
| `OAUTH_ISSUER` | `http://localhost:3000` | 공개 origin = AS issuer (트레일링 슬래시 금지) |
| `MCP_RESOURCE_URL` | `${OAUTH_ISSUER}/mcp/layout` | 토큰 audience (RFC 8707) |
| `OAUTH_ACCESS_EXPIRE_SEC` / `OAUTH_REFRESH_EXPIRE_SEC` | `900` / `1209600` | 토큰 수명 |
| `OAUTH_CONSENT_HMAC_SECRET` | — (32자 이상 필수) | 동의 폼 서명 |
| `OAUTH_MAX_CLIENTS` / `OAUTH_DCR_IP_PER_HOUR` | `200` / `10` | DCR 상한 |
| `PREAUTH_RATE_LIMIT_BURST` / `PREAUTH_RATE_LIMIT_PER_MIN` | `300` / `300` | 인증 전 IP 버킷 |
| `AGENT_RATE_LIMIT_BURST` / `AGENT_RATE_LIMIT_PER_MIN` | `60` / `60` | 인증 후 grant 버킷 |
| `LAYOUT_SKILL_DIR` | — | SKILL 패키지 경로 재정의 (`skills/publix-cts/` 대체) |
| `LAYOUT_SKILL_DOC_PATH` | — | 레거시 단일 파일 스킬 문서 폴백 경로 |

### 12.2 배포 제약

| 제약 | 내용 |
|---|---|
| WS 필수 | 프록시·LB가 WebSocket을 허용해야 한다. 차단 시 에이전트 미지원 (폴백 없음) |
| 단일 인스턴스 | `LayoutSessionHub`·레이트리밋이 인메모리다. 수평 확장 전에 §3.5 결정 필요 |
| 세션 키 무상태 | 서버 재시작 시 진행 중 요청은 실패하지만 페어링은 클라 메모리에 살아있다 — 클라 재접속으로 복구 |
| HTTPS | OAuth Bearer 토큰은 TLS 구간에서만 전송된다. HTTP 운영 금지 |

---

## 13. 검증·테스트

### 13.1 단위 테스트

각 패키지에서 `pnpm vitest run`으로 수행한다 (AGENTS.md 표준 명령).

| 영역 | 커버리지 |
|---|---|
| API — OAuth | 인증 코드 단일사용·만료·PKCE, refresh 회전·재사용 시 family 폐기, Bearer 재검증(폐기·grant 비활성·audience·scope 축소), DCR 검증, 동의 폼 HMAC/만료/CSRF, 읽기 전용 세션 검증(회전 없음), sweep 컷오프 |
| API — SDK 통합 | 실제 Express + SDK 핸들러로 `register → authorize → confirm → token → revoke → bearer` 전 구간, 동의 플로우(PKCE)와 철회 즉시성, RFC 8252 loopback 포트 완화 |
| API — MCP | 도구 등록 44종·스키마 검증·매개변수 거부·`placeGun` op 포워딩/감사, WS 게이트웨이(요청 상관·타임아웃·다중 페어링), 콘텐츠 조회(지면 조건 정규화·preset/override/isFixed), 매체 종속 코드 조회, SKILL 로더 |
| layout-ui | 명령 어댑터(op 적용·`inverseOps`·배치 원자성·실행 실패 롤백·락업/역할 가드·`placeGun.place` role/충돌/부분주입 정책), 레이아웃 세션 클라이언트(중첩 프레임 스코프 `framePath` 판정·undo idempotency·`activePage` 송신·place op 사전 resolve 실패 응답), place-gun resolver(UID fetch·조건 검증·isFixed 예외), D-23 읽기 사실(엔진 주입 시그니처로 laid-out rect 실측 — DOM 렌더링 없이) |

엔진이 DOM에 부착되어야만 측정 가능한 값(ppm 실측 등)은 jsdom 한계로 **E2E 영역**에서 검증한다.
단위 테스트는 엔진 인스턴스를 주입하는 방식으로 렌더링 없이 좌표·배치를 검증한다.

### 13.2 E2E (Playwright)

루트 `e2e/` 디렉터리에 위치. 실행: `pnpm test:e2e`
(`playwright test --config e2e/playwright.config.ts`). **직렬 1워커**로 실행한다 —
동시 편집 충돌과 UI 승인 클릭 경합을 방지한다. 실패 시 trace를 남기고
아티팩트(`test-results/`, `playwright-report/`)는 gitignore된다.

```text
e2e/
├── playwright.config.ts   # 직렬 1워커, .env 로드, 실패 trace
├── tsconfig.json
├── lib/
│   ├── api.ts             # 로그인·grant 철회·락 해제 REST 헬퍼
│   ├── env.ts             # E2E_* 환경변수 로드·필수값 검증
│   └── mcp.ts             # 브라우저 동의 플로우로 획득한 Bearer MCP 클라이언트
└── tests/
    ├── mcp-layout.spec.ts        # 도구 시나리오
    ├── mcp-content-place.spec.ts # 콘텐츠 조회·Place Gun 배치
    └── mcp-oauth.spec.ts         # 동의·세션 불변·폐기 즉시성·audience·무세션
```

**시나리오 흐름** (`beforeAll` — 실제 API + 브라우저 UI 기동):

1. 사용자 로그인 → `access_token` 쿠키 획득, 대상 지면의 기존 락 해제
2. MCP 클라이언트 DCR 등록(`POST /register`) → public client + PKCE(challenge/verifier) 준비
3. 브라우저 컨텍스트에 쿠키 주입 → `/authorize` 동의 화면에서 **승인** → authorization code 수신
4. `/token`(PKCE)으로 code 교환 → Bearer 토큰 획득 후 `POST /mcp/layout` 접속
5. 지면 열기 → `x-layout-document` 대기
6. `layout.session.attach`(비동기) ↔ UI **승인** 버튼 클릭 → `sessionKey` 획득 (실제 페어링 UX 검증)
7. `document.summary`/`session.info`로 기준 revision·pageId 확보, fixture 프레임 생성
8. 읽기 전반 + 쓰기 도구(move/resize/setProps/reorder/create/텍스트·이미지·표/스레드/락업/
   `batch.apply`) + `text.charRects` 실측 + **파괴 op 승인 후 `frame.delete`** + `layout.undo` 소유권 검증
9. cleanup: grant 철회(`DELETE /admin/oauth/grants/:uid`)

**환경변수** (`apps/cts/api/.env.example` "E2E MCP integration test" 블록):

| 변수 | 기본값 | 용도 |
|---|---|---|
| `E2E_API_URL` | `http://localhost:3000` | API 서버 URL |
| `E2E_UI_URL` | `http://localhost:5173` | layout-ui URL |
| `E2E_LOGIN_ID` | — | 로그인 계정 (필수 — 없으면 throw) |
| `E2E_PASSWORD` | — | 로그인 비밀번호 (필수) |
| `E2E_LAYOUT_UID` | — | 테스트 대상 `layoutUid` (필수) |

---

## 14. 유지보수 불변 제약

향후 이 시스템의 코드를 수정할 때 지켜야 할 제약. 위반 시 원칙(§1.2)이 무너진다.

| ID | 제약 |
|---|---|
| C-1 | `packages/layout-element` **수정 금지**. 엔진 API는 소비만 |
| C-2 | 편집 op는 **id 주소 지정만**. 선택/포커스 기반 API(`applyTextStyle`/`nudgeSelectedLayouts`/`reorderSelectedLayouts`) 직접 호출 금지 |
| C-3 | 에이전트의 **저장 API 호출 금지**. 저장은 사람 클라이언트만 |
| C-4 | `pushSnapshot` 정확히 **1회/op배치** (`beginMutationBatch`/`endMutationBatch`로 묶기) |
| C-5 | 이벤트 미발화 변경은 **보정표(§5.4)대로 수동 보정** (`pushSnapshot`/`notifyTextChange`) |
| C-6 | 파괴 op(`frame.delete` 등)는 **항상 사람 승인** |
| C-7 | 세션 키는 **클라이언트 발급·메모리 보관만**. 서버·DB·로그 저장 금지 |
| C-8 | WS **단일 전송**. SSE+POST 폴백 구현 금지 |
| C-9 | 사람 undo 동작(`use-editor-history`)의 **기존 시맨틱 유지**. agent actor 마커는 추가 필드로만 |
| C-10 | 모든 Prisma `where`에 `companyUid` + `assert*Ownership` 사용 |
| C-11 | OAuth 동의 화면은 **읽기 전용 세션 검증만** 수행한다. `authenticate`의 refresh 회전 재사용·쿠키 쓰기·로그인 대행 금지 |
| C-12 | 토큰·코드는 **opaque/해시 저장**. 평문은 발급 응답에서 1회만 반환하고 로그·감사에 기록 금지 |

편집기 기능이 추가되면 대응 도구를 **함께** 추가한다 (완전 편집 미러 원칙, D-24).
도구 목록은 `skills/publix-cts/references/field-reference.md`와 동기화한다.

---

## 15. 설계 결정 요약

구현 이전 확정된 주요 결정. 상세 논거는 원 설계안(폐기 전 문서)과 git 이력에 있다.

| ID | 결정 |
|---|---|
| D-1 | API 서버가 MCP 서버 겸용 (별도 브리지 프로세스 없음) |
| D-2 | 클라이언트 상시 WS 연결, 서버는 요청 시 pull |
| D-3 | 문서 권위는 브라우저, 서버는 요약만 |
| D-4 | 에이전트 저장 금지 |
| D-5 | id 주소 지정 op, 도구 호출 1회 = undo 1건 |
| D-6 | MCP 도구는 세션 바인딩, 페어링 동의 필수 |
| D-7 | layout-element 엔진 무수정 |
| D-8 | 파괴 op 항상 사람 승인 |
| D-9 | 에이전트 개수 무제한 + 에이전트 주도 승인 + 메모리 세션 키 |
| D-10 | 기본 승인 모드 `apply` |
| D-11 | 텍스트 편집 = 전체 재구성 후 프레임 id 주입 |
| D-12 | 단일 인스턴스 전제 (Hub 인터페이스로 확장 준비) |
| D-13 | MCP SDK v1.x 직접 의존 + 기존 Express에 transport 마운트 |
| D-14 | 감사 마스킹: 자격증명 기록 금지, 텍스트 80자 미리보기 |
| D-15 | scope는 페어링 승인 시점에 사람이 결정, 세션 키에 바인딩 |
| D-16 | 단일 undo 히스토리 + actor 구분자(사람/`agent:<agentKey>`) |
| D-17 | 에이전트 undo = 클라 히스토리 + 소유권 검사 + `historyId` 반환 |
| D-18 | 감아 enum: `LogModule.AGENT` + `AI_EDIT`/`AI_UNDO`/`AI_SESSION_ATTACH`/`AI_SESSION_DETACH` |
| D-19 | 자격증명 사용자 귀속, lock 중인 지면 = 세션 후보 |
| D-20 | 사람 undo 무제한(LIFO), 에이전트 undo는 D-17 제한 — 비대칭 소유권 모델 |
| D-21 | 다중 에이전트 = 낙관적 동시성(`baseRevision`), 서버 op 큐 없음 |
| D-22 | WS 단일 전송, 폴백 없음 |
| D-23 | 읽기 표면 확장: 페이지 geometry·글자 배치·오버플로·이미지 노출 |
| D-24 | 에이전트 MCP 표면 = 편집 영역 전 기능의 id 기반 미러 |
| D-25 | 도메인 지식은 별도 설치형 SKILL 패키지로 제공 (`skills/publix-cts/`) |
| D-26 | 키 발급·관리는 사용자 관리 화면에 병치 (별도 에이전트 관리 화면 없음) |
| D-27 | ~~직접 인증 = bcrypt 비밀 검증~~ → **폐기**. OAuth 2.1로 대체 (D-30) |
| D-28 | `document.requestSave` 제외 전 기능 id 기반 지원 |
| D-29 | 편집 자원 읽기 도구로 값 출처 강제 (스타일·색상·수치는 자원 기준) |
| D-30 | MCP 인증 = OAuth 2.1 AS/RS. opaque 토큰 + 매 요청 grant 재조회, 동의 화면은 읽기 전용 세션 검증(로그인/세션 무변경) |
| D-31 | DCR은 public client(`none`+PKCE) 전용이며 `/token`·`/revoke`도 공개 클라이언트만 허용 |
| D-32 | 만료 정리 = code(만료+1h)·token(access 만료+14d), 1시간 `unref` 타이머 |
| D-33 | 폐기 단위 = 토큰 / grant / client. 매 요청 재조회로 다음 요청부터 401, refresh 재사용은 family 일괄 폐기 |
| CP-B1 | MCP 요청에는 UID만, 클라이언트가 사람 인증으로 fetch (본문 미전송) |
| CP-B2 | Place Gun 큐 관리 도구 없음 — `placeGunItem`이 큐를 소비하지 않는다 |
| CP-B3 | role 규칙 단일 소스는 엔진 `planPlaceGunItem` (클라 규칙 복제 금지) |
| CP-B4 | 조회 override는 사이드바 리스트 필터 범위로 한정 |
| CP-B5 | `mediaUid`는 지면 값 고정 |
| CP-B6 | `isFixed:true`면 날짜/면/판/지역 필터 무시, `sources`에 `ignored:fixed` 노출 |
| CP-B7 | 정렬 기본 `page asc` |
| CP-B8 | `NOT_FOUND → 404` 매핑 수정 (기존 502 fallthrough 버그) |
| CP-B9 | 광고/패턴 MCP 도구 미추가 (엔진만 커버) |
| CP-B10 | `enforceConditions:false` 명시 opt-in 허용 (audit) |

**폐기·보류된 접근**: 브라우저 내 MCP 서버(NAT/인증), 서버 상시 문서 사본(3-way 병합 비용),
CRDT(공동 편집 요구 없음), 에이전트 DB 직접 접근(격리 우회), 전체 문서 교체 편집(undo/포커스 파괴),
사용자 JWT 재사용(HttpOnly 전용), 선택 기반 API 직접 호출(사람 선택에 적용되는 사고).

---

## 16. 향후 확장

| 단계 | 내용 | 재검토 조건 |
|---|---|---|
| P2 — 서버 검증 | `layout-element/engine` 헤드리스 구동(pdf-gen 선례)으로 op 사전 검증, PDF 미리보기 | 서버측 검증 강화 필요 시 |
| P2 — 비동기 모드 | 세션 없이 `open → 수정 → save` | 락 이전 + `expectedVersion` 도입 후 |
| 다중 인스턴스 | sticky routing vs pub/sub(Redis) | 트래픽·안정성 요구 시 (§3.5) |
| `apps/mcp-bridge` 분리 | 에이전트 트래픽 독립 배포 | 에이전트 트래픽 규모가 사용자 API 분리를 요구할 때 |
| 에이전트 저장 | `requestSave` 도구 | 승인 후 클라이언트 저장 UX 확정 시 (D-28) |
| 광고 지면 (`PageLayoutAd`) | 별도 도구 표면 | `version` 컬럼·버전 파일명 도입 후 |
| id 기반 run 패치 API | 대량 텍스트 재구성 비용 절감 | 전체 재구성(D-11)의 비용·정확성 문제화 시 → 엔진 확장 승인(D-7 재검토)과 함께 |
| CRDT 공동 편집 | 다중 사용자 실시간 | 요구사항 발생 시 (P3) |
| 감사로그 보존 기간 | 로그 보존 정책 | 전사 로그 보존 정책 수립 시 |
