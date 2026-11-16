# 지면 편집 AI 에이전트(MCP) — 구현 플랜

> **소스 설계**: [`docs/layout-agent-mcp-design.md`](./layout-agent-mcp-design.md) (v0.26, 결정 D-1~D-26)
> **스코프**: P0(프로토타입) + P1(서버화). P2/P3는 본 플랜 범위 밖.
> **성격**: 그린필드 구현 에이전트가 이 문서 + 소스 설계만으로 착수할 수 있어야 한다.
> **코드 우선 원칙**: 본 문서와 설계 문서가 충돌하면 **코드가 진실**이다. 충돌 발견 시 설계 문서를 갱신한다.

---

## 0. 착수 전 필수 로드 (순서대로)

| #   | 문서                                        | 이유                              |
| --- | ------------------------------------------- | --------------------------------- |
| 1   | `/AGENTS.md` (루트)                          | 최상위 규칙·구조·권한               |
| 2   | `/RULES.md`                                  | 코딩 규칙 (barrel, DTO, 로거, z-index, 계약 준수) |
| 3   | `apps/api/AGENTS.md` + `apps/api/ARCHITECTURE.md` | API 레이어·회사 격리·에러코드 규약 |
| 4   | `apps/api/AUTH.md`                           | 쿠키 JWT 인증 계약 (WS 핸드셰이크 재사용) |
| 5   | `apps/layout-ui/ARCHITECTURE.md`             | 편집기 호스트 구조·undo 배선        |
| 6   | `packages/db/AGENTS.md`                      | Prisma + `docs/db-schema.md` 동기화 의무 |
| 7   | `packages/dto` 구조 (`src/` 탐색)              | DTO/스키마 배치 패턴 확인            |
| 8   | `docs/audit-log.md`                          | 감사로그 규약 (P1)                  |
| 9   | `docs/layout-agent-mcp-design.md` (전체)      | **본 플랜의 근거. 모든 D-n/Q-n/R-n 참조의 원점** |

---

## 1. 하드 제약 (절대 준수, 위반 시 재작업)

| ID  | 제약                                                                        | 근거   |
| --- | --------------------------------------------------------------------------- | ------ |
| C-1 | `packages/layout-element` **절대 수정 금지**. 엔진 API는 소비만 한다.             | D-7    |
| C-2 | 편집 op는 **id 주소 지정만**. 선택/포커스 기반 API 직접 호출 금지 (§3.3.3 목록 참조) | D-5    |
| C-3 | 에이전트는 **저장 API 호출 금지**. 저장은 사람 클라이언트만.                        | D-4    |
| C-4 | `pushSnapshot` 정확히 **1회/op배치** (`beginMutationBatch`/`endMutationBatch`로 묶기) | D-5, §7.5 |
| C-5 | 이벤트 미발화 변경은 **보정표(§7.4)대로 수동 보정** (`pushSnapshot`/`notifyTextChange`) | R-4    |
| C-6 | 파괴 op(`frame.delete`, `press`, `copy`, `requestSave`)는 **항상 사람 승인**       | D-8    |
| C-7 | 세션 키는 **클라이언트 발급·메모리 보관만**, 서버는 전달만                        | D-9    |
| C-8 | WS **단일 전송**. SSE+POST 폴백 구현 금지                                       | D-22   |
| C-9 | 사람 undo 동작(`use-editor-history`)의 기존 시맨틭 유지. agent actor 마커는 **추가 필드**로만  | D-16/D-20 |
| C-10 | 회사 격리: 모든 Prisma `where`에 `companyUid`, `assert*Ownership` 사용 (API ARCHITECTURE 참조) | G-7 |

---

## 2. 승인 필요 항목 (구현 시작 전 확보)

`pnpm add` 는 AGENTS.md상 **승인 대상**이다. 아래 3건을 먼저 요청한다:

| 패키지                                   | 위치       | 용도                  | 근거   |
| ---------------------------------------- | ---------- | --------------------- | ------ |
| `@modelcontextprotocol/sdk@^1.32.0`      | `apps/api` | MCP 서버 (v1.x 단일)  | D-13, R-10 |
| `ws@^8.18.0`                             | `apps/api` | WebSocket 서버         | §5.6 (신규 push 계층) |
| `@types/ws` (devDependencies)            | `apps/api` | ws 타입                | —      |

- `jose`(JWT), `bcrypt`(secretHash)는 **기존 의존 재사용** — 추가하지 않는다 (§8.1~8.2).
- layout-ui는 **새 의존 없음** (네이티브 `WebSocket` 사용).
- DB 마이그레이션(`db:migrate`)도 승인 대상(AGENTS.md).

---

## 3. 구현 중 확인 포인트 (1회)

| ID  | 항목                                                                 | 기본값 (이견 없으면 진행) |
| --- | -------------------------------------------------------------------- | ------------------------- |
| V-1 | AgentCredential CRUD UI의 소재 — `/admin`(layout-ui 관리화면, company 스코프) vs `/system`(system-ui) | **`/admin` + layout-ui 사용자 관리 화면** (AgentCredential이 companyUid 소유이므로). D-26 |
| V-2 | WS 서버 경로                                                          | 서버 `/live-session`, 클라 `ws://host/api/live-session` (Vite `/api` rewrite 통과) |
| V-3 | P0 개발용 정적 토큰                                                   | `AGENT_DEV_TOKEN` + `AGENT_DEV_USER_UID` env → 미들웨어가 DB에서 사용자 재조회 |

---

## 4. 구현 스테이지 총괄

```
Stage A 기반 계약 ──▶ Stage B WS 게이트웨이 ──▶ Stage C MCP 서버·도구 ──▶ Stage D layout-ui 클라 ──▶ Stage E P0 검증
                                                                    │
                                                                    ▼
                                              Stage F P1 서버화 ──▶ Stage G SKILL ──▶ Stage H 최종 게이트
```

- Stage A~E = **P0 완료 기준** (설계 §11).
- Stage F~H = **P1 완료 기준** (설계 §11).
- 각 태스크 종료 시 해당 패키지 `tsc --noEmit` 통과 필수. 파일 수정 후 `lsp_diagnostics` 확인.

---

## Stage A — 기반 계약 (DB · 에러코드 · DTO)

### [A-1] 에러 코드 추가

- **파일**: `packages/core/src/lib/error-codes.ts`
- **작업**: `ErrorCode` const에 AGENT 그룹 추가 + `ERROR_MESSAGES_KR` 한국어 메시지 (exhaustive — 컴파일러가 누락 강제).
- **코드 목록** (설계 §6.7):

```
SESSION_UNAVAILABLE, SESSION_NOT_PAIRED, SESSION_EXPIRED,
STALE_REVISION, CLIENT_TIMEOUT, IDEMPOTENCY_CONFLICT,
TEXT_FOCUSED, OP_NOT_ALLOWED, APPROVAL_REQUIRED, APPROVAL_REJECTED,
AGENT_SCOPE_MISMATCH, AGENT_DISABLED, RATE_LIMITED,
UNDO_NOT_OWNED, OP_INVALID
```

- **한국어 메시지 예**: `STALE_REVISION` → "다른 편집이 먼저 적용되어 다시 시도해주세요" 등 (기존 메시지 톤 참조).
- **검증**: `packages/core`에서 `pnpm tsc --noEmit`.

### [A-2] Prisma 스키마 — `AgentCredential` + 감사 enum

- **파일**: `packages/db/prisma/schema.prisma`
- **작업**:
  1. `AgentCredential` 모델 추가 — **정의는 설계 §8.1의 prisma 블록을 그대로 사용** (필드·인덱스 포함).
  2. `LogModule` enum에 `AGENT` 추가, `LogAction` enum에 `AI_EDIT`/`AI_UNDO`/`AI_SESSION_ATTACH`/`AI_SESSION_DETACH` 추가 (D-18).
  3. **`docs/db-schema.md` 동기화** — `packages/db/AGENTS.md`의 "DB SCHEMA DOC SYNC" 의무.
- **마이그레이션** (승인 후, apps/api에서): `pnpm db:generate` → `pnpm db:migrate --name add_agent_credential`
- **검증**: 마이그레이션 성공 + `@publix/db` 재빌드로 클라이언트 타입 반영.

### [A-3] DTO — WS 프로토콜 + op + 도구 스키마

- **파일**: `packages/dto/src/agent/` (신규 디렉터리, 기존 패키지 barrel 규칙 `RULES.md#barrels` 따라 export)
- **필수 파일**:

**`live-session.protocol.ts`** — WS 메시지 계약 (설계 §5.7):

```ts
import { z } from "zod";

// ── 클라 → 서버
export const HelloMessageSchema = z.object({
  t: z.literal("hello"),
  layoutUid: z.string(),
  revision: z.number().int(),
  summary: z.unknown(), // DocumentSummary — 최초 hello, 이후 state는 증분
});
export const StateMessageSchema = z.object({
  t: z.literal("state"),
  revision: z.number().int(),
  mode: z.string(),
  selection: z.array(z.string()),
  focusedTextFrame: z.string().nullable(),
});
export const ResMessageSchema = z.object({
  t: z.literal("res"),
  id: z.string(),
  ok: z.boolean(),
  revision: z.number().int().optional(),
  code: z.string().optional(),   // ErrorCode
  data: z.unknown().optional(),  // DocumentData 부분 / ApplyResult / {sessionKey, scope}
});
export const PingMessageSchema = z.object({ t: z.literal("ping") });

// ── 서버 → 클라
export const ReqMessageSchema = z.object({
  t: z.literal("req"),
  id: z.string(),
  op: z.enum(["doc.get", "cmd.apply", "session.attach", "session.detach"]),
  args: z.record(z.string(), z.unknown()),
  baseRevision: z.number().int().optional(),  // cmd.apply 필수
  idempotencyKey: z.string().optional(),
  deadlineMs: z.number().int(),
});
export const ProposalMessageSchema = z.object({
  t: z.literal("proposal"), id: z.string(), ops: z.array(z.unknown()),
  intent: z.string(), requiresApproval: z.literal(true),
});
export const RevokeMessageSchema = z.object({ t: z.literal("revoke"), reason: z.string() });
export const PongMessageSchema = z.object({ t: z.literal("pong") });
export const CancelMessageSchema = z.object({ t: z.literal("cancel"), id: z.string() });
```

**`summary.ts`** — 요약 모델 (설계 §5.7 hello 예시 그대로):

```ts
export interface FrameSummary {
  id: string; type: string; role: string;   // role: FrameRole 값 (예: "group-article")
  x: number; y: number; w: number; h: number;
  visible: boolean; lock: boolean;
  preview?: string;                          // 텍스트 미리보기 N자 (§8.7 길이 제한)
}
export interface PageSummary { id: string; pageNumber: number; w: number; h: number; frames: FrameSummary[]; }
export interface DocumentSummary { pages: PageSummary[]; }
```

**`layout-op.ts`** — op 봉투 (설계 §7.1, §6.2):

```ts
export type LayoutOp =
  | { op: "frame.move"; id: string; left: number; top: number }
  | { op: "frame.resize"; id: string; width: number; height: number }
  | { op: "frame.setProps"; id: string; role?: string; visible?: boolean; lock?: boolean; zIndex?: number }
  | { op: "text.replace"; id: string; content: unknown /* TextContentModel */ };

export interface ApplyResult {
  revision: number;
  historyId: string;            // D-17 — 클라가 발급한 pushSnapshot 항목 id
  appliedOps: number;
  inverseOps: LayoutOp[];       // 감사·추적용 (롤백은 클라 히스토리)
  warnings: string[];
}
```

**`tool-schemas.ts`** — P0 도구 입출력 Zod (baseRevision/idempotencyKey/intent 공통 래퍼 + 도구별 args, §6.2 참조).

- **검증**: `packages/dto` `pnpm tsc --noEmit`.

### [A-4] MCP SDK 설치 (승인 후)

- `apps/api`에서 §2의 3건 설치.

---

## Stage B — WS 라이브 게이트웨이 (API)

### [B-1] `LiveSessionHub` (인터페이스 분리, D-12)

- **파일**: `apps/api/src/modules/editor/page-layout/live-session.gateway.ts`
- **계약**:

```ts
interface LiveSession {
  layoutUid: string;
  userUid: string;
  companyUid: string;
  revision: number;          // 클라가 보고한 최신 revision
  summary: DocumentSummary | null;   // 최신 요약 캐시 (D-3)
  socket: import("ws").WebSocket;
}

export interface LiveSessionHub {
  /** hello 수신 시 등록. 기존 layoutUid 소켓은 대체(재연결). */
  register(layoutUid: string, session: LiveSession): void;
  unregister(layoutUid: string): void;
  get(layoutUid: string): LiveSession | null;

  /** 서버→클라 req 전송 후 res를 id로 상관해 Promise로 반환. deadlineMs 초과 시 CLIENT_TIMEOUT throw. */
  request<T = unknown>(layoutUid: string, req: Omit<ReqMessage, "t" | "id"> & { t: "req"; id: string }): Promise<ResMessage & { data?: T }>;

  /** idempotencyKey 1회성 (재수신 시 저장된 결과 재전송, §5.7). */
  /** 클라 응답 라우팅 */ acceptResponse(layoutUid: string, res: ResMessage): void;
  /** MCP cancel → 클라 cancel 통지 */ cancel(layoutUid: string, id: string): void;
  /** state 갱신(요약/revision 싱크) */ acceptState(layoutUid: string, state: StateMessage): void;
  /** 소켓 종료 시 pending 전부 SESSION_UNAVAILABLE로 실패 처리 */
}
```

- 구현은 **인메모리 `Map<layoutUid, LiveSession>`** + `Map<id, {resolve, reject, timer}>`. DB 없음 (D-3, D-12).
- `request`는 서버가 `id`(단조 문자열, `crypto.randomUUID()` 등)를 발급한다.

### [B-2] WS 서버 부착 (app.ts 수정)

- **파일**: `apps/api/src/app.ts`
- **작업** (설계 §5.6.1 확인 사항 반영):
  1. `app.ts:96`의 `app.listen(PORT, ...)` 반환값을 **캡처**: `const server = app.listen(PORT, ...)`.
  2. `server.on("upgrade", ...)` — 경로 `/live-session`만 허용 (V-2). `ws`의 `WebSocketServer({ noServer: true })` + `wss.handleUpgrade`.
  3. **핸드셰이크 인증**: `req.headers.cookie`에서 `access_token` 추출 → 기존 `authenticate` 로직 재사용 (`apps/api/AUTH.md` 계약). 실패 시 `socket.destroy()`.
  4. **하트비트**: 서버 ping 30s 간격, 응답 없으면 종료. **유휴 타임아웃** 10분.
  5. `hello` 수신 → `hub.register`. `state`/`res`/`ping` 라우팅. 소켓 close → `unregister` + pending 실패 처리.
- **주의**: 핸드셰이크는 쿠키 JWT(사람) — **에이전트는 WS에 직접 붙지 않는다**. 에이전트는 MCP 경유만 (D-9).

### [B-3] 재연결 백오프 규격 (클라 구현 참조용, §5.6.1)

- `min(1s × 2^n, 30s) + jitter(0~0.5s)`. 재접속 시 `hello`에 마지막 revision 전달.

---

## Stage C — MCP 서버 · 도구 (API)

### [C-1] MCP 라우트 + 서버

- **파일**: `apps/api/src/modules/mcp/mcp.route.ts`, `mcp.server.ts`
- **패턴** (D-13 확정안):

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

export function buildMcpServer(hub: LiveSessionHub): McpServer {
  const server = new McpServer({ name: "publix-layout", version: "0.1.0" });
  // 도구 등록 (C-2~)
  return server;
}

// mcp.route.ts — 전용 미들웨어 체인: AgentAuth(P0: 정적 토큰) → 핸들러
router.post("/mcp", agentAuthMiddleware, async (req, res) => {
  const server = buildMcpServer(hub);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }); // P0 무상태
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);  // 전역 express.json()이 파싱한 body 재사용
});
```

- **무상태(transport/서버 요청마다 재생성)**로 P0 단순화. `hub`는 싱글턴이라 무상태와 무관.
- `decimalJsonMiddleware`는 `res.json`만 감싼다 — MCP SSE 응답에는 무관. JSON 모드 사용 시 `/mcp` 래퍼 제외 검토 (§6.1).
- **P0 인증 미들웨어**: `Authorization: Bearer === process.env.AGENT_DEV_TOKEN` → `req.agent = { agentId: "dev", keyId: "dev", userUid: AGENT_DEV_USER_UID, companyUid: <DB 조회> }`. 미일치 401.

### [C-2] P0 도구 등록 (mcp.server.ts 내)

각 도구: **Zod 입력 스키마 → hub.request → 결과 포장**. 에이전트 식별은 `req.agent`에서.

| 도구 | 동작 | 근거 |
| ---- | ---- | ---- |
| `layout.layouts.list` | `prisma.pageLayout.findMany({ where: { isLock: true, lockUserUid: req.agent.userUid, plan: { publish: { media: { companyUid: req.agent.companyUid } } } } })` — 서버 직접 DB 조회 (WS 불필요). **주의: `PageLayout`에는 `companyUid` 컬럼이 없다** — 회사 격리는 `plan → publish → media.companyUid` 관계 경로로 (`page-layout.service.ts` 기존 패턴 참조, C-10) | D-19 |
| `layout.session.attach` | `hub.request(layoutUid, { op: "session.attach", args: { agentId, keyId, name } })` → 클라 Y/N+scope → res.data `{sessionKey, scope}` 반환 | D-9, D-15 |
| `layout.session.info` | hub 요약에서 layoutUid/revision/페이지 수/락 소유자 반환 | §6.2 |
| `layout.document.summary` | hub 요약 반환 | §6.2 |
| `layout.frame.get` / `layout.text.get` | `hub.request({ op: "doc.get", args: { scope: "frame"/"text", id } })` | §5.3 |
| `layout.frame.move` / `frame.setProps` / `text.replace` | `hub.request({ op: "cmd.apply", args: { ops, intent }, baseRevision, idempotencyKey, deadlineMs: 30000 })` → `ApplyResult` 반환. `STALE_REVISION`/`UNDO_NOT_OWNED` 등은 그대로 MCP 오류로 전파 | §5.4, D-11 |

- `cmd.apply` 계열: 입력에 `baseRevision` 필수, 불일치 시 클라 `res.code = STALE_REVISION` 그대로 반환.
- 파괴 op는 Stage D의 승인 UI가 받는다 (C-6).
- **오류 포장**: `HttpError` + `ErrorCode`(A-1) 사용. raw 문자열 금지 (API AGENTS.md).

---

## Stage D — layout-ui 클라이언트

### [D-1] Vite 프록시 `ws: true`

- **파일**: `apps/layout-ui/vite.config.ts:133-139`
- `'/api'` 프록시에 `ws: true` 추가. 클라 WS URL: `ws://localhost:5173/api/live-session`.

### [D-2] `live-session-client.ts`

- **파일**: `apps/layout-ui/src/lib/live-session-client.ts` (신규)
- **책임**:
  1. **접속**: `new WebSocket(\`${baseUrl}/api/live-session\`)` → `hello { layoutUid, revision, summary }` 전송.
  2. **재연결**: 백오프(§B-3). `hello`에 마지막 revision.
  3. **요약 유지**: EditManager 이벤트 구독 → 프레임 노드 증분 패치 → 200~500ms 디바운스로 `state` 전송 (§5.3).
  4. **서버 req 처리**: `doc.get` → 대상 데이터 조립해 `res`; `cmd.apply` → `editor-commands.apply()` 호출해 `ApplyResult`를 `res`; `session.attach` → 승인 UI 트리거(D-4) → 승인 시 **클라가 세션 키 생성(`crypto.randomUUID()`)** + scope 저장 → `res {ok, data:{sessionKey, scope}}`.
  5. **키 검증(D-9/D-15)**: `cmd.apply` 처리 전 — 요청 args의 `sessionKey` 일치 + 각 op 대상 id가 scope 내인지 검증. 불일치/범위 밖 → `res {ok:false, code: OP_NOT_ALLOWED}`.
  6. **revision 관리**: 문서 변경마다 +1 (아래 D-3 연계).
  7. **소멸**: 편집기 언마운트/지면 닫기 → `ws.close()`, 세션 키·요약 폐기.

### [D-3] `editor-commands.ts` (명령 어댑터)

- **파일**: `apps/layout-ui/src/lib/editor-commands.ts` (신규)
- **op 적용 패턴** (§7.5, C-4):

```ts
export function applyOps(editManager, element, ops: LayoutOp[], intent: string, agentKey: string): ApplyResult {
  if (isRestoringRef.current) throw OP_NOT_ALLOWED;       // undo 재적용 중 원격 op 금지 (§7.5)
  beginMutationBatch();
  const inverseOps: LayoutOp[] = [];
  try {
    for (const op of ops) inverseOps.unshift(...applyOp(op)); // id 해석 + 변경 전 값 기록
  } finally {
    endMutationBatch();
  }
  const historyId = pushSnapshot({ label: `AI: ${intent}`, actor: `agent:${agentKey}` }); // D-16 actor + id 반환
  revision += 1;
  return { revision, historyId, appliedOps: ops.length, inverseOps, warnings: [] };
}
```

- **`applyOp` — op별 엔진 매핑 + 이벤트 보정(§7.2·§7.4 필수)**:

| op            | 엔진 호출                                | 보정                                          |
| ------------- | ---------------------------------------- | --------------------------------------------- |
| `frame.move`  | `frame.left/top = ...`                    | `pushSnapshot` 1회 (배치 끝)                    |
| `frame.resize`| `frame.width/height = ...`                | `pushSnapshot` 1회                              |
| `frame.setProps`| `frame.role/visible/lock/zIndex = ...`  | `framePropertyChange` 자동 발화 (§3.3.4)         |
| `text.replace`| `textFrame.content = ...` (id로 요소 조회)| **`editManager.notifyTextChange(textFrame)` 수동 호출** (§3.3.4 무이벤트) |

- **id 해석**: `element.data`의 pages/frames 트리에서 id로 요소 찾기. `focusedTextFrame`(§7.6)에 대한 `text.replace`는 `TEXT_FOCUSED` 거부.
- **파괴 op**(`frame.delete` 등)는 여기서 처리하지 않고 승인 UI 경유 후 재호출.

### [D-4] `agent-activity-panel.tsx`

- **파일**: `apps/layout-ui/src/components/editor/agent-activity-panel.tsx` (신규)
- **UI (D-26에 따라 별도 관리 화면 없음, 편집기 내부 패널)**:
  1. **페어링 승인**: 접속 요청 도착 → 에이전트명 표시 + **Y/N + scope 지정** (지면 전체 / 페이지 선택 / 프레임 선택, D-15). 승인 → 클라 키 발급(D-2의 4).
  2. **파괴 op 승인**: `frame.delete`/`requestSave` 등 → 승인/거절. 거절 시 `APPROVAL_REJECTED`.
  3. **도구 로그**: 최근 op 표시 (intent·도구명·결과).
- 디자인은 기존 편집기 패널 스타일 따름 (`packages/ui` 컴포넌트 재사용 — RULES.md#ui).

### [D-5] `use-editor-history` 확장 + 편집기 배선

- **파일**: `apps/layout-ui/src/hooks/editor/use-editor-history.ts` (수정 — layout-ui 코드, C-1 아님), `layout-editor.tsx`
- **작업**:
  1. 스냅샷 엔트리에 `{ id: string, actor: "user" | \`agent:${keyId}\`, label?: string }` 메타 추가 (D-16). **기존 사람 undo/redo 로직은 수정 금지(C-9)** — 메타는 추가 필드만.
  2. `pushSnapshot`이 `historyId`를 반환하도록 (신규 id는 agent 경로에서만 부여해도 무방).
  3. `layout-editor.tsx`: 편집 열기 → `live-session-client.connect()`, 닫기 → `disconnect()`. EditManager 이벤트 → 요약 패치 배선.
- **검증**: 기존 undo 시나리오 수동 회귀 (사람 편집 → Ctrl+Z 원복).

---

## Stage E — P0 통합 검증 (완료 기준, 설계 §11)

1. **서버 기동**: `pnpm dev` (api + layout-ui). WS 핸드셰이크 쿠키 인증 확인.
2. **E2E 스크립트** (Node 스크립트로 MCP 클라이언트 시뮬레이션 — `@modelcontextprotocol/sdk`의 Client + `StreamableHTTPClientTransport` 사용):
   - P0-1: 지면을 연 채, 사람이 미저장 편집 → 에이전트 `document.summary`/`frame.get`으로 **미저장 내용 읽기 성공**.
   - P0-2: 에이전트 `frame.move` → 클라 적용 → **사람 Ctrl+Z 1회로 원복** (스냅샷 1건).
   - P0-3: 에이전트 op(`baseRevision=N`) 사이에 사람 편집 발생 → **`STALE_REVISION` + 현재 revision 반환** 확인.
3. **정적 검증**: api/layout-ui/dto/core 각 `pnpm tsc --noEmit` + `pnpm vitest run` (기존 테스트 회귀).

---

## Stage F — P1 서버화

### [F-1] AgentCredential CRUD + 사용자 관리 화면 (D-26)

- **API**: `apps/api/src/modules/agent/agent-credential.{service,route,controller}.ts` — CRUD 라우트는 **사용자 관리 모듈 표면(/admin)에 노출** (V-1). company 격리(`companyUid` + `assert*Ownership`) 필수.
- **발급**: secret 1회 평문 반환(발급 시에만), DB는 bcrypt hash. keyId는 `ag_` 접두 UUID 등.
- **UI**: layout-ui **기존 사용자 관리 화면**에 "에이전트 키" 섹션 병치 (신규 에이전트 관리 화면 금지, D-26).
- **동기화**: `docs/db-schema.md` (A-2에서 이미 반영됐는지 재확인).

### [F-2] 토큰 교환 (`POST /agent/token`, §8.2)

- **파일**: `agent-credential.controller.ts` 내
- **검증 순서**: keyId 존재/`isUse`/만료 → HMAC-SHA256 서명 재계산 (문자열 연결 규격 §8.2 그대로) → nonce 1회성(인메모리 TTL 캐시) → `jose`로 단기 Bearer JWT 발급(5~15분, claims: `sub=agent:<uid>`, `companyUid`, `userUid`, `scope`).
- **미들웨어 교체**: Stage C의 정적 토큰 → `agent-auth.middleware.ts` (Bearer JWT 검증 → `req.agent`).

### [F-3] 감사로그 (D-14 마스킹 + D-18 매핑)

- **위치**: MCP 도구 핸들러 내부 (컨트롤러 레이어 규약 — `docs/audit-log.md`).
- **기록**: `AI_SESSION_ATTACH`(scope 포함) / `AI_SESSION_DETACH` / `AI_EDIT`(쓰기 도구, metadata: tool·intent·baseRevision·appliedRevision·historyId·targetIds·**textPreview 80자+길이만**) / `AI_UNDO`. **읽기 도구 로깅 안 함.** actor: `userUid`=위임 사용자, `metadata.agentUid`/`agentKeyId`.
- **금지**: access/secret/session key·JWT·nonce·signature 어떤 필드에도 기록 금지 (D-14 ①).

### [F-4] 레이트리밋 + idempotency

- 인메모리 토큰 버킷(도구별/에이전트별) → `RATE_LIMITED`. `idempotencyKey` 저장 payload hash → 같은 키 다른 payload `IDEMPOTENCY_CONFLICT` (§8.5).
- 구현 위치: `mcp.route.ts` 미들웨어 체인에 삽입.

### [F-5] P1 도구 확장 (§6.2 전체, D-24/D-28)

- **지원(전부 id 기반)**:
  - `frame.create`(appendChildData 경로 + `pushSnapshot` 보정) / `frame.delete`(승인 필수)
  - `page.get`(geometry+role 분류, D-23) / `page.setProps`
  - `text.style`(D-11 재구성 주입 — `text.replace`와 동일 경로)
  - `image.get`(URL/base64+geometry, D-23) / `image.setProps`(표시 영역·dpi·url·text-wrap·object-fit) / `table.get` / `table.edit`
  - `thread.get` / `thread.link` / `thread.unlink` / `thread.split`
  - `lockup.create` / `lockup.disband`
  - `batch.apply` / `undo`(D-17 소유권 검사는 클라) / `sessions.list`
  - **자원 읽기(D-29)**: `fonts.list` / `colors.list` / `styles.list` / `units.get` — code 모듈 읽기 계약(isUse 필터). 스타일·색상·절대 수치 값은 이 자원 기준으로 지정
- **제외**: `document.requestSave` — 에이전트 저장 금지(D-4) 원칙과 "승인 후 클라 저장" UX가 확정되지 않아 보류(D-28). 재검토 조건: 승인 저장 UX 확정 시.
- op 매핑·보정표는 설계 §7 갱신분(D-23/D-24/D-28)을 그대로 따른다. 선택 기반 API는 계속 금지(C-2)하며, id 인자를 받는 엔진 API만 사용한다.

---

## Stage G — SKILL 패키지 (D-25)

- **패키지 경로**: `skills/publix-layout/` (`SKILL.md` + `references/{data-model,editing-guide,field-reference}.md`) — 에이전트 호스트에 별도로 설치하는 표준 Agent Skill 패키지. (`docs/layout-agent-skill.md`는 중복 없이 설치 안내 포인터 역할)
- **내용 3축** (근거: `packages/layout-element/docs/` ENGINE·API·EDITING_*·TEXT_ENGINE):
  1. **데이터 구조(`references/data-model.md`)**: DocumentData/FrameData/TextFrameData/ImageData/TableData/스토리·잠금 구조 + 실제 필드 목록.
  2. **편집 방법(`references/editing-guide.md`)**: id 기반 op 규칙, D-11 텍스트 재구성 라운드트립, revision 낙관적 동시성(D-21), undo(D-17), 승인 모드(D-10/D-8), scope(D-15), 값 지정 절차(D-29), **미지원 op 목록(R-13)**.
  3. **필드 의미(`references/field-reference.md`)**: `role` enum 전체값, `position` static(단 인덱스) vs absolute(mm), 단/`gap`, `textWrapMode`(contour/bounding-box/none — 코드 기준), `zIndex`(0~90000 + ad/header 예약), 오버랩 개념, 35종 도구 요약.
- **배포 및 호환 미러**: 기본은 `skills/publix-layout/`를 에이전트 호스트(`~/.claude/skills/`, `~/.gemini/antigravity/skills/`, `~/.agents/skills/` 등)에 별도 설치하며, MCP `resources`(`layout://docs/data-model`, `editing-guide`, `field-reference`)는 하위 호환을 위해 `skills/publix-layout/references/*.md`를 그대로 읽어 미러링한다(§6.4).

---

## Stage H — 최종 게이트 (P1 완료 기준, 설계 §11)

1. **미페어링 세션 attach 불가** — 임의 layoutUid attach 시도 → 세션 키 없이는 어떤 cmd.apply도 거부(클라 검증) 확인.
2. **회사 간 차단** — A회사 에이전트 토큰으로 B회사 layoutUid attach → `AGENT_SCOPE_MISMATCH`.
3. **감사 추적** — 감사로그에서 op 이력(historyId·inverseOps 미리보기·agentKeyId) 조회 가능.
4. **전 패키지** `tsc --noEmit` + `vitest run` 통과.
5. **설계 문서 역동기화**: 구현과 어긋난 서술을 `docs/layout-agent-mcp-design.md`에 갱신 (living document 원칙).

---

## 부록 A — 태스크 의존 그래프

```
A-1 에러코드 ─┬─▶ C-1(MCP 오류 포장)
A-2 Prisma ───┴─▶ F-1(CRUD)
A-3 DTO ────────▶ B-1, C-2, D-2, D-3
A-4 SDK ───────▶ C-1
B-1 Hub ───────▶ C-2 (도구→hub.request)
B-2 WS 부착 ────▶ D-2 (클라 접속)
D-2 클라 ───────▶ E(P0 E2E)
D-3 어댑터 ─────▶ D-2(cmd.apply 처리)
F-* P1 ────────▶ H(최종 게이트)
```

## 부록 B — 재작업 방지 체크리스트 (구현 에이전트 자가 점검)

- [ ] `packages/layout-element` git diff **0건**인가? (C-1)
- [ ] 선택 기반 API(`applyTextStyle`/`nudgeSelectedLayouts`/`reorderSelectedLayouts`)를 직접 호출한 코드가 없는가? (C-2)
- [ ] `cmd.apply` 응답에 `historyId`가 포함되는가? (D-17)
- [ ] `text.replace` 적용 후 `notifyTextChange`를 호출했는가? (§7.4 — 누락 시 undo/동기화 깨짐, R-4)
- [ ] 세션 키가 서버 메모리/DB/로그 어디에도 저장되지 않았는가? (C-7, D-14)
- [ ] 감사로그에 텍스트 전문(80자 초과)이 저장되지 않았는가? (D-14)
- [ ] WS 폴백(SSE+POST) 코드를 작성하지 않았는가? (C-8)
- [ ] 사람 undo 기존 로직(`use-editor-history` undo/redo 본체)을 수정하지 않았는가? (C-9)
- [ ] 모든 신규 Prisma 쿼리에 `companyUid`가 있는가? (C-10)
- [ ] 커밋은 요청받았을 때만? (AGENTS.md — 자동 커밋 금지)
