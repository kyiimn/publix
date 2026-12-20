# @publix/layout-editor — AI 에이전트 레이아웃 세션 (MCP · WebMCP)

사람이 지면을 편집하는 동안 AI 에이전트(원격 MCP 및 브라우저 WebMCP)가 같은 문서를 읽고 편집할 수 있다. 원격 MCP는 API의 레이아웃 세션 게이트웨이와 WebSocket으로 연결되고, WebMCP는 브라우저의 `navigator.modelContext`를 통해 직접 연결되며, 양쪽 모두 전송 중립 실행기 `LayoutAgentExecutor`와 `@publix/dto`의 선언형 Tool Catalog(`EDITOR_TOOL_SPECS`, `EDITOR_RESOURCE_TOOL_SPECS`)를 공유한다.

> 본 문서는 `apps/cts/layout`의 아키텍처 문서에서 편집기 패키지 분리(2026-11-19)와 함께 이동되었다. WS 리졸버·`resolvePlaceGunItem`·WebMCP 호스트 툴 주입 계약은 [`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md) §3·§7·§10.

---

## 파일

| 역할 | 경로 |
|---|---|
| 전송 중립 실행 엔진 (`doc.get` · `thread.get` · `cmd.apply` · `book.apply` · `undo` · 스코프/승인/멱등성) | `src/lib/layout-agent-executor.ts` |
| WS 클라이언트 (접속·재연결·pairing·`LayoutAgentExecutor` 위임) | `src/lib/layout-session-client.ts` |
| 북 op 매니페스트 공유 변환 (`book.addDocument`/`removeDocument`/`reorderDocuments`/`setStyleSource`/`setNumberingOptions`) | `src/lib/book-ops.ts` |
| WebMCP 브릿지 (`navigator.modelContext` 등록/해제 · `EditorResourceRegistry` 연결) | `src/lib/web-mcp-bridge.ts` · `src/lib/web-mcp-types.ts` · `src/hooks/use-web-mcp.ts` |
| op → 엔진 API 어댑터 (id 주소 지정, 배치 1회 push) | `src/lib/editor-commands.ts` |
| 요약 빌더 (페이지·프레임 인덱스, 80자 미리보기) | `src/lib/layout-summary.ts` |
| 승인/로그 다이얼로그 | `src/components/dialog/agent-approval-dialogs.tsx` |
| 배선 | `src/components/layout-editor.tsx` (`layoutSessionLayoutUid`, `webMcpEnabled`, `webMcpExtraTools`) |
| 진입 (호스트) | `apps/cts/layout/src/routes/editor/{-$uid}.tsx` — `buildCtsWebMcpTools` + 비 PRESS일 때 세션/WebMCP 연결 |

## 주입 계약 (D-2·D-1)

세션 생성 시 편집기가 클라이언트 deps로 전달하는 값들 — 전부 호스트가 `LayoutEditor` props로 주입한다:

- **`layoutSessionResolveWsUrl`** — WS URL 리졸버. 미주입 시 위치 기반 기본값 `${protocol}//${host}/api/ws/layout` ([`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md) §3).
- **`resolvePlaceGunItem`** — `placeGun.place` op의 콘텐츠 fetch(desk 도메인). 미주입 시 place op는 `PlaceGunSourceError` 에러 프레임으로 우아하게 강등된다.

## 핵심 계약

- **세션 키는 클라이언트 발급·메모리 보관**. 서버는 전달만 하며 저장하지 않는다.
- 모든 에이전트 쓰기는 `cmd.apply` → `editor-commands.applyLayoutOps` → `beginMutationBatch`/`endMutationBatch` → `pushSnapshot` 1회 + `revision+1`.
- `frame.move`/`frame.resize`/`text.replace` 는 엔진 이벤트가 없으므로 어댑터가 스냅샷/`notifyTextChange` 로 보정한다.
- 스냅샷에는 `id`/`actor`(`user` 또는 `agent:<agentKey>`)/`label` 메타가 추가되며, 기존 사람 undo/redo 본체는 변경하지 않는다.
- `revision` 은 `onSnapshotPushed` 에서 단조 증가하고, 사람 undo/redo도 +1 한다(에이전트 `baseRevision` 충돌 감지).
- 승인 범위(document/pages/frames) 밖 대상은 클라이언트가 `OP_NOT_ALLOWED` 로 거부한다.
- **`book.apply` (DTP 북 도구)**: `LayoutAgentExecutor.executeBookApply`가 호스트 주입 `BookAgentBridge`(`getBook`·`getBookVersion`·`saveBook`·`loadDocsMap`·`saveBookChangedDocs`·`notifyChanged`·`notifyNumberingChanged`) 경유로 북 매니페스트 op을 `book-ops.ts` 공유 변환으로 적용한다. `synchronize`/`updateAll`은 기존 편집기 파이프라인(`synchronizeBook`/`processBookDocuments` + `saveBookChangedDocs`)을 그대로 재사용하고, 활성 문서 교체는 `saveBookChangedDocs`(book-io → `ctx.applyActiveDocument`) 단일 경로다. `baseRevision`은 북 매니페스트 `version` 낙관 검증(불일치 `VERSION_CONFLICT`), `idempotencyKey`는 payload 해시(`intent` 포함)로 재전송·충돌(`IDEMPOTENCY_CONFLICT`)을 판정하며, 북 op은 EditManager undo 스냅샷을 만들지 않는다.

## 검증

`pnpm vitest run` (패키지) — `layout-session-client.test.ts`(WS 리졸버 주입/기본값, `resolvePlaceGunItem` 주입/에러 강등 포함) · `book-agent-executor.test.ts`(북 op·파이프라인·버전 충돌·멱등성) · `web-mcp-bridge.test.ts` · `editor-commands.test.ts` · `layout-session-policy.test.ts`.
