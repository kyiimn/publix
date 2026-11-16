# 지면 편집 AI 에이전트 연동(MCP) 설계안

> **상태**: 초안 (Draft)
> **버전**: 0.1
> **최초 작성**: 2026-11-15
> **성격**: 지속 개정되는 살아있는 설계 문서(living document). 구현이 진행되면 확정 사실을 갱신하고,
> 구현 완료 후에는 `apps/api/ARCHITECTURE.md` · `apps/layout-ui/ARCHITECTURE.md` ·
> `packages/layout-element/docs/` 로 계약을 흡수한 뒤 이 문서를 축소·폐기한다.
> **코드 우선 원칙**: 이 문서와 코드가 충돌하면 **코드가 진실**이다. 문서는 의도와 근거를 기록한다.

---

## 0. 이 문서의 사용법

### 0.1 표기 규칙

| 표기 | 의미 |
|---|---|
| `[확정]` | 사용자 또는 코드/문서로 확정된 사항. 임의 변경 금지 |
| `[제안]` | 설계안. 승인 전이며 대안이 열려 있음 |
| `[미검증]` | 문헌/추론에 기반. 구현 전 실제 확인 필요 |
| `[보류]` | 지금 하지 않기로 한 사항. 재검토 조건 명시 |
| `근거:` | 해당 주장의 코드/문서 위치 (`파일:행`) |

### 0.2 갱신 절차

1. 새 결정은 **D-n** 번호를 부여하고 §2 표에 추가한다. 기존 결정을 뒤집으면 새 번호를 만들고 기존 항목에 `(대체됨 → D-m)` 을 남긴다.
2. 열린 질문은 **Q-n**, 리스크는 **R-n** 번호로 관리한다. 해결되면 상태만 바꾸고 삭제하지 않는다.
3. 모든 사실 주장에는 `근거:` 를 붙인다. 근거 없는 서술은 `[제안]` 으로 취급한다.
4. 마지막에 §17 변경 이력에 한 줄을 추가한다.

### 0.3 관련 문서

| 문서 | 관계 |
|---|---|
| `AGENTS.md`, `RULES.md` | 최상위 규칙. 코드/DB 변경 시 우선 적용 |
| `apps/api/ARCHITECTURE.md` | API 레이어·미들웨어·회사 격리 규칙 |
| `apps/api/AUTH.md` | 쿠키 JWT 인증 계약 |
| `apps/layout-ui/ARCHITECTURE.md` | 편집기 호스트 구조·undo 배선 |
| `packages/layout-element/docs/EDITING_EVENTS.md` | 엔진 편집 이벤트 계약 |
| `packages/layout-element/docs/ENGINE.md` | 엔진 데이터/인쇄/스레딩 계약 |
| `packages/layout-element/docs/FRAME_HISTORY.md` §11 | `DocumentData` 전환 이력과 함정 |
| `docs/db-schema.md` | Prisma 스키마 문서 (**스키마 변경 시 동기화 필수**) |
| `docs/audit-log.md` | 감사로그 규약 |

---

## 1. 목표와 범위

### 1.1 요구사항

| 번호 | 요구 | 상태 |
|---|---|---|
| G-1 | 사람이 `layout-ui`에서 **현재 열고 편집 중인** 지면을 외부 AI 에이전트가 MCP로 읽을 수 있다 | `[확정]` |
| G-2 | 에이전트가 그 지면을 **편집**할 수 있다 (프레임·텍스트·속성·스레드·묶음) | `[확정]` |
| G-3 | 에이전트는 `access key` / `secret key`로 인증한다 | `[확정]` |
| G-4 | **API 서버가 MCP 서버 역할을 겸한다** (별도 브리지 프로세스가 기본형은 아님) | `[확정]` |
| G-5 | 클라이언트와 API는 SSE 또는 WS 연결을 유지하고, **API가 그 연결을 통해 클라이언트의 편집 중 데이터를 읽는다** | `[확정]` |
| G-6 | 사람의 편집 결과와 에이전트의 편집 결과가 **undo 가능한 단일 히스토리**로 남는다 | `[제안]` |
| G-7 | 회사(`companyUid`) 격리를 깨지 않는다 | `[확정]` |
| G-8 | 에이전트의 모든 편집은 감사 가능하고, 필요 시 되돌릴 수 있다 | `[제안]` |

### 1.2 비목표 (현재 단계)

- 다중 사용자 실시간 공동 편집(CRDT/OT). 사람 1명 + 에이전트 N개를 전제로 한다.
- 에이전트에 의한 인쇄(`press`)·발행 파이프라인 제어.
- 광고 지면(`PageLayoutAd`) 편집. 데이터 모델이 달라 별도 결정이 필요하다(§3.1.4).
- 서버가 지면 문서의 **권위 있는 사본**을 상시 보유하는 구조.

### 1.3 용어

| 용어 | 정의 |
|---|---|
| **라이브 세션** | 사람이 `layout-ui`에서 특정 `layoutUid`를 열어 편집 중인 상태. 서버에는 저장본만 있고, 편집 중 데이터는 브라우저에 있다 |
| **라이브 게이트웨이** | API가 클라이언트와 유지하는 WS/SSE 연결 및 그 위의 요청/응답 상관 계층 |
| **revision** | 라이브 세션 내 문서 상태의 단조 증가 정수. 클라이언트가 소유한다. 서버 `PageLayout.version`(저장 파일 버전)과 **다른 값**이다 |
| **op** | 에이전트가 요청하는 원자적 편집 연산(id 주소 지정) |
| **명령 어댑터** | 클라이언트에서 `op`를 `EditManager` API로 번역하고 undo 스냅샷을 1건만 만드는 계층 |

---

## 2. 확정된 방향 (결정 로그)

| ID | 결정 | 근거 / 이유 | 재검토 조건 |
|---|---|---|---|
| **D-1** | API 서버가 MCP 서버를 겸한다 (`/mcp` 모듈) | 사용자 결정(G-4). 별도 프로세스 운영 부담을 줄이고 인증·회사 격리를 한 곳에서 처리 | 에이전트 트래픽이 사용자 트래픽과 분리 배포되어야 할 만큼 커질 때 → `apps/mcp-bridge`로 추출(부록 B의 B안). 클라이언트 프로토콜은 그대로 유지 |
| **D-2** | 클라이언트는 API와 상시 연결을 유지하고, API가 **요청 시** 문서를 pull한다 | 사용자 결정(G-5). 저장 파일이 아니라 편집 중 데이터를 읽어야 하므로 | 연결 유지가 불가능한 배포 환경(프록시가 업그레이드 차단) → SSE+POST 대체 |
| **D-3** | 문서 권위는 **브라우저**에 둔다. API는 상시 사본을 보유하지 않고, 작은 요약(summary)만 유지한다 | 사본을 상시 유지하면 사람의 미저장 편집과 어긋나고(3-way 병합 필요), 문서 크기만큼 대역폭을 지속 소모 | 서버가 오프라인 편집/이력 재생을 제공해야 할 때 → 헤드리스 엔진 사본(P2) |
| **D-4** | 에이전트는 **저장하지 않는다**. 브라우저가 API에 대한 유일한 기록자다 | 저장은 락 소유자만 가능하고 낙관적 락이 없다(§3.1.3). 에이전트 저장을 허용하면 덮어쓰기 위험이 생긴다 | 에이전트 저장이 반드시 필요해질 때 → `expectedVersion` 도입 + 별도 저장 경로 |
| **D-5** | 편집은 **id 주소 지정 op**로 수행하고, 도구 호출 1회 = undo 1건 | 기존 편집 API 상당수가 현재 선택/포커스에 결합되어 있어(§3.3.3) 선택 비의존 명령이 필요하다 | — |
| **D-6** | MCP 도구는 라이브 세션에 **바인딩**되며, 사람의 동의(페어링) 없이는 attach할 수 없다 | 회사 단위 키가 임의의 열린 세션에 붙는 것을 막아야 한다(§8.3) | — |
| **D-7** | `packages/layout-element`는 MVP에서 수정하지 않는다 | 서브모듈이며 변경 승인이 필요하다(`AGENTS.md`). 현재 API로 P0 구현이 가능하다(§7.4) | id 지정 텍스트 치환 API가 필요해질 때 → 승인 후 엔진 확장 |
| **D-8** | 파괴적 연산(`frame.delete`, `press`, `copy`)은 모드와 무관하게 사람 승인 필수 | 되돌릴 수 없는 작업과 발행 사고를 막는다 | — |

---

## 3. 현행 시스템 조사 결과 (사실)

> 이 장은 **조사 시점의 코드**를 기록한다. 구현이 바뀌면 갱신한다.

### 3.1 지면 문서의 소유권과 저장 경로

#### 3.1.1 저장은 "불투명 JSON 파일"

- 지면 문서는 `pageData: Record<string, unknown>` 로 취급되어 **API가 구조를 해석하지 않고** 저장/로드만 한다.
  근거: `packages/layout-element/docs/FRAME_HISTORY.md` §11
- 저장 파일 경로: `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`
  근거: `apps/api/src/modules/editor/page-layout/page-layout.service.ts:562, 786`
- 저장 시 DB `version` 을 무조건 +1 하고 **새 파일명**으로 쓴다.
  근거: `page-layout.service.ts:778, 786`

#### 3.1.2 지면 문서 REST 표면

근거: `apps/api/src/modules/editor/page-layout/page-layout.route.ts:10-21` (마운트: `editor.route.ts` → `/editor/page-layout`)

| Method | Path | 의미 |
|---|---|---|
| POST | `/editor/page-layout` | 생성 |
| POST | `/editor/page-layout/new` | 새 지면계획 + 초기 레이아웃 생성 |
| GET | `/editor/page-layout` | 목록 |
| GET | `/editor/page-layout/:uid` | 메타데이터 |
| POST | `/editor/page-layout/:uid/open` | **락 획득 + 문서 로드** (`pageData` 반환) |
| PUT | `/editor/page-layout/:uid/save` | **저장** (락 소유자만) |
| PUT | `/editor/page-layout/:uid/press` | 저장 후 인쇄 상태 전환 |
| PUT | `/editor/page-layout/:uid/unpress` | 편집 상태 복귀 + 락 재획득 |
| POST | `/editor/page-layout/:uid/close` | 락 해제 |
| POST | `/editor/page-layout/:uid/unlock` | 관리자/소유자 강제 해제 |
| POST | `/editor/page-layout/:uid/copy` | 다른 판으로 복사 |
| POST | `/editor/page-layout/:uid/proof` | 교정쇄 스냅샷 |

#### 3.1.3 락과 버전: 낙관적 동시성 제어 없음

- `open` 은 `isLock = true`, `lockUserUid = userUid` 를 설정하고, 다른 사용자가 잡고 있으면 409 `PAGE_LAYOUT_LOCKED`.
  근거: `page-layout.service.ts:468-469, 487`
- `save` 는 `isLock && lockUserUid === userUid` 가 아니면 409 `PAGE_LAYOUT_NOT_LOCKED`.
  근거: `page-layout.service.ts:769-770`
- 저장 입력 스키마는 `pageData` **하나뿐**이다. `expectedVersion`/ETag/`If-Match` 가 없다.
  근거: `packages/dto/src/page-layout/page-layout.schema.ts:50-54`
- `PageLayout` 모델: `version Int @default(1)`, `isLock`, `lockUserUid`.
  근거: `packages/db/prisma/schema.prisma:548-560`
- **`PageLayoutAd` 에는 `version` 컬럼이 없고** 파일명도 버전이 없다.
  근거: `packages/db/prisma/schema.prisma:593-603`

**의미**: 사람과 에이전트가 각각 저장하면 나중 저장이 이긴다. 따라서 에이전트 저장을 허용하면 안 된다(D-4).

#### 3.1.4 문서 형식(`DocumentData`)

- 다중 페이지 대응으로 `PageData` 단일 구조에서 `DocumentData` 로 전환되었고, 레거시 단일 페이지 데이터는 `normalizeDocumentData` 가 `pages` 배열로 래핑해 하위호환한다.
  근거: `packages/layout-element/docs/FRAME_HISTORY.md` §11.1~11.2, `packages/layout-element/src/types/layout/document.type.ts:217, 276`
- 최상위 형태(요약):
  ```jsonc
  {
    "id": "doc-...",                    // 선택
    "pages": [ { /* PageData */ } ],     // 실제 면 배열 (단일 소스)
    "stories": [ { /* StoryData */ } ],  // 크로스 페이지 텍스트 스레딩 (선택)
    "paragraphStyle": {}, "textStyle": {},
    "width": 350, "height": 540, "columns": [70,70,70,70,70], "gap": 3,
    "paddingTop": 0, "paddingBottom": 0, "paddingLeft": 0, "paddingRight": 0,
    "pageStart": "right", "spreadPages": 2,
    "_editorMetadata": { /* 앱 전용 메타데이터 */ },
    "children": [ /* deprecated: 레거시 단일 캔버스 */ ]
  }
  ```
- 앱은 저장 시 `pageData._editorMetadata` 에 편집기 메타데이터를 넣는다.
  근거: `apps/layout-ui/src/lib/editor-metadata.ts:38`
- 엔진은 문서 데이터를 `DocumentEngine.extractData` 로 직렬화한다.
  근거: `packages/layout-element/src/engine/document-engine.ts:1033-1039`

**의미**: `DocumentData` 는 plain JSON 이며 id 기반으로 재구성 가능하다 → 에이전트 op를 id로 주소 지정할 수 있다.

### 3.2 실시간 전송: 현재 **없음**

- `EventSource`, `WebSocket`, `socket.io`, `text/event-stream`, `res.write`, `res.flushHeaders` 사용처가 없다.
- `apps/api/src/app.ts:96` 은 `app.listen(PORT, ...)` 이고 업그레이드 핸들러가 없다.
- 유일한 준실시간은 **10초 폴링**이며, 인쇄 화면 3곳에서만 쓴다.
  근거: `apps/layout-ui/src/hooks/use-auto-refresh.ts:9, 36-56`
- 편집기는 폴링도 구독도 하지 않는다. 열 때 1회 로드, 사용자가 저장할 때만 PUT.
- HTTP 클라이언트는 plain `fetch` + `credentials: 'include'` 이며 스트림 처리 코드가 없다.
  근거: `packages/core/src/lib/api-client.ts:233-235, 259`

**의미**: 라이브 세션 게이트웨이는 **이 저장소 최초의 push 계층**이 된다. 설계·운영(프록시, 재연결, 다중 인스턴스)을 처음부터 정해야 한다.

### 3.3 편집 API 표면과 이벤트

#### 3.3.1 진입점

- DOM: `<x-layout-document>` → `element.editManager` (문서 단위 `EditManager`).
  근거: `packages/layout-element/src/components/layout/document.element.ts:161`
- 문서 전체 직렬화/역직렬화: `element.data` getter/setter.
  근거: `document.element.ts:1372` (setter, `normalizeDocumentData` 사용 `:1394`), `:1518` (getter)

#### 3.3.2 이벤트 26종

근거: `packages/layout-element/src/edit/edit-manager.ts:64-90`

```
focusChange, textChange, styleChange, selectionStart, selectionEnd, cursorMove,
layoutSelectionChange, layoutMove, layoutResize, layoutAdd, layoutRemove,
insert, insertCancel, modeChange, framePropertyChange, contextMenu,
placeGunChange, placeGunBefore, placeGunAfter, cellSelectionChange,
imageMove, imageResize, imagePropertyChange, threadChange, lockupChange, zOrderChange
```

이벤트 객체는 `type`, `textFrame`, `controller`, `style`/`pendingStyle` 등 공통 필드와 이벤트별 상세 필드를 갖는다.
→ 구현 시 정확한 필드는 `edit-manager.ts:95-190` 을 직접 읽는다. (`[미검증: 필드 상세]`)

그룹:

| 그룹 | 이벤트 | 문서 변경 여부 |
|---|---|---|
| 텍스트/선택 | `focusChange`, `textChange`, `styleChange`, `selectionStart`, `selectionEnd`, `cursorMove`, `cellSelectionChange` | `textChange`, `styleChange` 는 변경 |
| 레이아웃 | `layoutSelectionChange`, `layoutMove`, `layoutResize`, `layoutAdd`, `layoutRemove`, `framePropertyChange`, `contextMenu` | `layoutMove/Resize/Add/Remove`, `framePropertyChange` 는 변경 |
| 삽입 | `insert`, `insertCancel` | `insert` 는 변경 |
| 모드 | `modeChange` | 아님 |
| PlaceGun | `placeGunChange`, `placeGunBefore`, `placeGunAfter` | `placeGunAfter` 가 변경 |
| 이미지 | `imageMove`, `imageResize`, `imagePropertyChange` | 변경 |
| 스레드/묶음/z | `threadChange`, `lockupChange`, `zOrderChange` | 변경 |

#### 3.3.3 편집 API가 UI 상태에 결합되어 있음 (핵심 제약)

| API | 문제 |
|---|---|
| `applyTextStyle(textPatch, paragraphPatch)` | **현재 포커스된 컨트롤러**에 적용. 프레임 id 인자가 없다 → 에이전트가 부르면 사람의 커서 위치에 적용된다. 근거: `edit-manager.ts:1101-1103` |
| `nudgeSelectedLayouts(...)` | **현재 선택**을 이동. 근거: `edit-manager.ts:4152` |
| `setFrameVisibility(frameIds, visible)` / `setFrameLock(frameIds, locked)` | id 배열을 받으므로 에이전트 사용 가능. 근거: `edit-manager.ts:2783, 2819` |
| `linkTextFrames(a, b, opts)` | 두 프레임을 직접 받음. 근거: `edit-manager.ts:1896` |
| 락업 계열 | `createLockup`, `disbandLockup`, `reorderSelectedLayouts`, `reorderLayoutsToPosition`, `applyCrossPageSpan`, `convertLockupPosition`, `pruneLockups` — 일부는 선택 기반. 근거: `edit-manager.ts:5015, 5045, 5078, 5121, 5254, 5305, 5393` |

**의미**: 에이전트 op는 **반드시 id를 명시**하고, 선택 기반 API를 직접 호출하지 않는다(D-5).

#### 3.3.4 이벤트를 내지 않는 변경 (어댑터가 보정해야 함)

| 대상 | 동작 | 근거 |
|---|---|---|
| 프레임 geometry (`left`, `top`, `width`, `height`) | 이벤트 없음 | `frame.element.ts:1295-1323` |
| `appendChildData` / `removeChildData` (document/page/frame) | `layoutAdd`/`layoutRemove` 를 **발화하지 않음** | `document.element.ts:1252, 1288`, `page.element.ts:1143, 1161`, `frame.element.ts:1242, 1257` |
| `textFrame.content` setter | 이벤트 없음 | `text-frame.element.ts:886` |
| `textFrame.data` setter | 이벤트 없음 | `text-frame.element.ts:769` |
| `page.data` / `document.data` setter | 전체 재구성, 이벤트 없음 | `page.element.ts:1309`, `document.element.ts:1372` |
| 이미지 setter | 이벤트 없음 | `image.element.ts` (별도 확인 필요) `[미검증: 행번호]` |

반대로 아래 setter는 `framePropertyChange` 를 발화한다: `zIndex`(`:1341-1349`), `role`(`:1618`), `lock`(`:1745`), `visible`(`:1791`).

**의미**: 어댑터는 변경 후 `pushSnapshot` 또는 `notifyTextChange(textFrame)` 을 **직접** 호출해야 호스트 히스토리·동기화가 맞는다.
근거: `edit-manager.ts:905` (`notifyTextChange` — 외부 텍스트 변경 통지용으로 존재)

### 3.4 undo/redo: 엔진에 없고 호스트에 있다

- 엔진(`layout-element`)에는 undo/redo API가 없다. 히스토리는 호스트 소유다.
- 호스트 구현: `apps/layout-ui/src/hooks/editor/use-editor-history.ts`
  - 스냅샷 스택, `maxHistory = 50` (`:282`)
  - `pushSnapshot` (`:296`)
  - undo는 최소 2개 스택을 요구, 복원 시 `isRestoringRef` 로 재푸시를 막음
  - 텍스트 변경은 2초 디바운스 후 1회 push, 그 외는 rAF 배칭
    근거: `apps/layout-ui/src/components/editor/layout-editor.tsx:1271-1281, 1309, 1405-1414`
- 중간 push 억제용 깊이 카운터가 있다: `beginMutationBatch` / `endMutationBatch` / `isMutationBatching`
  근거: `apps/layout-ui/src/components/editor/mutation-batch.ts:12, 20, 30, 40`

**의미**: 에이전트 op 1회는 `beginMutationBatch` → 여러 엔진 호출 → `endMutationBatch` → `pushSnapshot` 1회로 묶는다(§7.5).

### 3.5 인증·인가

- **쿠키 전용 JWT**: `access_token`/`refresh_token` HttpOnly, HS256, `Authorization: Bearer` 미지원.
  근거: `apps/api/src/modules/auth/auth.middleware.ts:42-115`, `apps/api/AUTH.md:99-137`, `packages/core/src/lib/api-client.ts:233-235`
- 리프레시 전용 엔드포인트가 없다. `authenticate` 내부에서 refresh를 수행한다.
- **단일 세션 모델**: `UserToken.refreshToken` + `sessionId` 검증.
  근거: `apps/api/src/modules/auth/auth.service.ts:281-283` (행번호는 조사 시점)
- `companyUid` 는 매 요청 DB에서 재도출되어 `req.user.companyUid` 로 부착되고, **서비스 계층**에서 `where` 절 + `assert*Ownership` 으로 강제된다.
  근거: `apps/api/ARCHITECTURE.md:169-180`, `apps/api/src/lib/scope-assertions.ts`
- `requireCompanyScope` 는 존재 여부만 검사한다(격리 보장 아님).
  근거: `apps/api/src/modules/admin/admin.middleware.ts:10-20`
- **API 키/에이전트 자격증명 테이블 없음**. 레이트리밋·요청 서명 없음.
- CORS는 `credentials: true, origin: true`(모든 origin 반사).
  근거: `apps/api/src/app.ts:22-25`

**의미**: 에이전트 인증은 **신규 경로**다. 사용자 JWT를 재사용할 수 없다(§8).

### 3.6 기존 AI/MCP 인프라

| 항목 | 상태 | 근거 |
|---|---|---|
| MCP 서버/클라이언트 코드 | 없음 | 저장소 전체 검색 |
| `@modelcontextprotocol/sdk` | **전이 의존만** (`@google/genai` 의 optional peer, v1.29.0), workspace 직접 의존 아님 | `pnpm-lock.yaml:34, 1004, 1087, 5727` |
| LLM 호출 | `apps/api` 에 집중. OpenAI / Anthropic / Gemini / Custom | `apps/api/src/modules/admin/media/media-ai-chat.ts` |
| 기존 AI 기능 | `/editor/ai/status`, `/editor/ai/fit-text` (텍스트 맞춤) | `apps/api/src/modules/editor/ai/editor-ai.service.ts`, `editor-ai.route.ts` |
| 웹훅/큐/브로커 | 없음 | — |
| Node에서 layout-element 구동 선례 | 있음 (pdf-gen) | `apps/pdf-gen/src/lib/print-control.ts:6` |

**의미**: MCP SDK는 **직접 의존성으로 추가**해야 한다(승인 필요). P2의 헤드리스 검증은 기존 선례를 재사용할 수 있다.

### 3.7 조사 중 발견한 불일치·부채 (이번 작업 범위 밖, 후속 후보)

| 항목 | 내용 |
|---|---|
| D-1 | `.env.example` 주석은 IP 필터가 `/admin` 과 `/system` 에 적용된다고 하나, 실제로는 `/system` 만 적용됨 (`app.ts:53`) |
| D-2 | `packages/layout-element` 의 React 문서에 `useEditManager` 가 기술되어 있으나 소스 export에 없음 (앱이 자체 context 사용) |
| D-3 | `API.md` 의 이벤트 목록이 `threadChange`/`lockupChange`/`zOrderChange` 를 누락 (소스가 진실) |
| D-4 | `layoutAdd`/`imagePropertyChange` 의 `source: 'programmatic'` 타입은 존재하나 실제 발화 지점이 없음 |
| D-5 | `apps/pdf-gen` 에 `vite.config.ts` 가 없어 선언된 `vite build` 의 엔트리가 불명확 |
| D-6 | 저장 API에 낙관적 락이 없어 다중 클라이언트에서 덮어쓰기 가능 |

---

## 4. 핵심 문제와 해법

| ID | 문제 | 해법 (요약) | 상세 |
|---|---|---|---|
| **P-1** | API는 편집 중 데이터를 모른다 | 클라이언트 소켓으로 **요청 시 pull**(`req`/`res` 상관 id). 상시로는 작은 `summary`만 유지 | §5.3, §5.8 |
| **P-2** | 사람과 에이전트의 동시 편집 | 에이전트는 저장하지 않음. 클라가 단일 기록자. `revision` 전제조건으로 stale 차단 | §5.9, §9 |
| **P-3** | undo/포커스 파괴 | id 주소 지정 op + 명령 어댑터 + 배치 1건 push. 전체 교체는 예외 | §7 |
| **P-4** | 세션 접근 통제 | 페어링 코드/사람 동의로 세션 바인딩. 회사 격리·감사·레이트리밋 | §8 |
| **P-5** | 서버 다중 인스턴스 | 소켓이 붙은 인스턴스로 라우팅(세션 affinity) 또는 pub/sub | §5.10 |

---

## 5. 아키텍처

### 5.1 컴포넌트

```
                    ┌──────────────────────────── apps/api ───────────────────────────┐
  AI Agent ──MCP──▶ │ /mcp  (Streamable HTTP)                                          │
  (access/secret    │   ├ AgentAuth 미들웨어 → req.agent {agentId, companyUid, userUid} │
   → Bearer 토큰)   │   ├ McpServer  (tools / resources / prompts)                      │
                    │   └ ToolHandler ──┐                                               │
                    │                   ▼                                               │
                    │   LiveSessionHub (세션 레지스트리, req/res 상관, revision, 타임아웃) │
                    │                   │                                               │
                    └───────────────────┼───────────────────────────────────────────────┘
                                        │ WS (권장) / SSE+POST (대체)
                              ┌─────────▼──────────┐
                              │ layout-ui           │
                              │ live-session-client │──▶ editor-commands ──▶ EditManager
                              │ (summary 유지)       │──▶ useEditorHistory.pushSnapshot
                              │ agent-activity-panel│◀── 승인/거절
                              └────────────────────┘
```

### 5.2 레이어 책임

| 레이어 | 책임 | 하지 않는 것 |
|---|---|---|
| `/mcp` + AgentAuth | 에이전트 인증, 도구 스키마 검증, 레이트리밋 | 문서 해석 |
| McpServer/tools | 도구 → `LiveSessionHub` 호출, 결과 포장, 오류 코드 | 직접 문서 조작 |
| LiveSessionHub | 세션 바인딩, `req/res` 상관, revision, 타임아웃/취소, 요약 캐시 | 문서 검증(도구 계층에서 최소 검증) |
| 라이브 게이트웨이(WS) | 연결 인증, 룸 관리, 하트비트, 재연결 | 비즈니스 규칙 |
| layout-ui `editor-commands` | op → 엔진 API, 이벤트 보정, undo 1건 | 인가 판단 |
| `EditManager` | 실제 문서 변경 | 히스토리 |

### 5.3 읽기 경로 (3단계)

| 단계 | 트리거 | 데이터 | 지연 |
|---|---|---|---|
| 1 | 접속 직후 + 변경 시(200~500ms 디바운스) | `summary` (페이지·프레임 트리, 선택, 모드, revision) | 수 KB |
| 2 | 도구 호출 | `frame.get` / `page.get` → `doc.get {scope}` 요청 | 1왕복 |
| 3 | 명시적 요청 | `document.get` (전체) — 가급적 금지 | 1왕복, 큼 |

`summary` 는 `element.data` 를 매번 호출하지 말고 `EditManager` 이벤트에서 프레임 노드만 패치해 유지한다.
`element.data` 는 O(n) 이므로 요청 시에만 호출한다.

### 5.4 쓰기 경로

```
MCP tool call
  → AgentAuth (companyUid/세션 바인딩 확인)
  → 도구 스키마 검증 (Zod, @publix/dto)
  → LiveSessionHub: baseRevision 확인, callId 발급, deadline 설정
  → WS `req {op:"cmd.apply", ops, baseRevision}`
  → layout-ui editor-commands:
       beginMutationBatch
       op별 엔진 호출 (id 해석)
       이벤트 미발화 변경 보정 (notifyTextChange / 수동 sync)
       endMutationBatch
       pushSnapshot(라벨 "AI: <intent>")  ← 정확히 1회
       revision += 1
  → WS `res {callId, ok, revision, inverseOps}`
  → MCP 결과 반환
```

### 5.5 저장 경로 (변경 없음)

- 사람이 저장하면 기존 `PUT /editor/page-layout/:uid/save` 가 그대로 동작한다(락 소유자 = 사람).
- 에이전트는 저장 API를 호출하지 않는다(D-4).
- 선택: `document.requestSave` 도구는 **승인 후 클라이언트가 자기 쿠키로** 기존 save 를 호출한다. 이 경우에도 서버 입장에서는 사람 세션의 저장이다.

### 5.6 전송 선택: WS 권장

| 기준 | WS | SSE + POST |
|---|---|---|
| 서버→클라 push | O | O |
| 클라→서버 응답 상관 | 같은 연결에서 즉시 | 별도 POST, 왕복 증가 |
| 도구 지연 | 낮음 | 중간 |
| 프록시 호환 | 업그레이드 필요 | 대체로 무난 |
| 구현량 | 중 | 중 (연결 2개 관리) |
| 다중 인스턴스 라우팅 | 소켓 소속 인스턴스 확인 필요 | 동일 |

**결정**: WS. 사내 프록시가 업그레이드를 막는 환경이 확인되면 SSE+POST로 대체한다(프로토콜은 동일하게 `req/res` 상관 id 유지).

#### 5.6.1 WS 도입 시 확인 사항

- Express 5.1 이므로 `app.listen()` 이 반환하는 `http.Server` 에 `upgrade` 핸들러를 붙일 수 있다 (`[미검증: 구현 시 확인]`).
  근거: `apps/api/package.json:31` (`express ^5.1.0`), `apps/api/src/app.ts:96`
- **Vite dev 프록시에 `ws: true` 가 없다.** 현재 프록시는 `/api` → `localhost:3000` rewrite만 한다.
  근거: `apps/layout-ui/vite.config.ts:133-139` → `ws: true` 추가 필요
- 핸드셰이크 쿠키: 동일 origin(`localhost`)이므로 기존 HttpOnly 쿠키가 자동 동봉된다. 업그레이드 핸들러에서 `authenticate` 로직을 재사용한다.
- 하트비트(ping/pong)와 유휴 타임아웃을 둔다.

### 5.7 라이브 세션 프로토콜 (v0)

```jsonc
// ── 클라 → 서버
{"t":"hello","layoutUid":"...","revision":128,"summary":{
   "pages":[{"id":"p1","pageNumber":1,"w":350,"h":540,"frames":[
     {"id":"f1","type":"text-frame","role":"article","x":0,"y":0,"w":70,"h":540,
      "visible":true,"lock":false,"preview":"..."}]}]}}
{"t":"state","revision":131,"mode":"text-edit","selection":["f1"],"focusedTextFrame":"t9"}
{"t":"res","id":"c1","ok":true,"revision":131,"data":{ /* DocumentData 또는 부분 */ }}
{"t":"res","id":"c2","ok":false,"code":"STALE_REVISION","revision":133}
{"t":"ping"}

// ── 서버 → 클라
{"t":"req","id":"c1","op":"doc.get","args":{"scope":"frame","id":"f1"},"deadlineMs":5000}
{"t":"req","id":"c2","op":"cmd.apply","args":{"ops":[],"intent":"오버셋 정리"},
 "baseRevision":131,"idempotencyKey":"...","deadlineMs":30000}
{"t":"proposal","id":"c3","ops":[],"intent":"...","requiresApproval":true}
{"t":"revoke","reason":"session-ended"}
{"t":"pong"}
```

규칙:

| 규칙 | 내용 |
|---|---|
| `id` | 서버가 발급하는 단조 문자열. 클라는 같은 `id` 로 1회 응답 |
| `deadlineMs` | 서버가 강제. 초과 시 도구 오류 `CLIENT_TIMEOUT` |
| `baseRevision` | `cmd.apply` 필수. 불일치 → `STALE_REVISION` |
| `idempotencyKey` | 같은 키 재수신 시 클라는 결과를 재전송하고 재적용하지 않음 |
| 재연결 | `hello` 에 마지막 `revision` 을 담아 재개. 서버는 그 이후 op가 없으면 `state` 만 요청 |
| 취소 | MCP `notifications/cancelled` → 서버가 `req` 취소 통지(별도 `t:"cancel"`) |

### 5.8 revision 규칙

- 클라이언트가 소유하는 단조 증가 정수. 모든 문서 변경(사람/에이전트)마다 +1.
- 저장 파일의 `PageLayout.version` 과 **무관**하다. 저장 시점에 revision을 감사로그에만 기록한다.
- 다중 에이전트: 한 세션에 **에이전트 쓰기 리스 1개**를 권장. 여러 에이전트가 필요하면 op 큐로 직렬화한다.

### 5.9 다중 인스턴스

- 소켓은 특정 인스턴스에 붙는다. MCP 호출이 다른 인스턴스로 가면 세션을 찾지 못한다.
- P0: **단일 인스턴스 전제**로 구현하고, `LiveSessionHub` 를 인터페이스로 분리한다.
- 확장 시: (a) `layoutUid` 기반 sticky routing(로드밸런서), 또는 (b) pub/sub(Redis). 현재 저장소에 Redis 없음 → 도입은 별도 결정.

---

## 6. MCP 표면 설계

### 6.1 전송·세션

- 전송: **Streamable HTTP** (`POST /mcp`), 필요 시 SSE 스트림. 로컬 개발용 stdio는 선택.
- 엔드포인트는 `apps/api/src/app.ts` 에 `/mcp` 로 마운트하되, **전용 미들웨어 체인**을 붙인다.
  - `express.json()` 은 공용 파이프라인에서 이미 적용된다(`app.ts:26`). SDK 버전별로 파싱된 body 전달 방식이 다르므로 설치 버전의 `handleRequest` 시그니처를 확인한다. `[미검증]`
  - `decimalJsonMiddleware`(`app.ts:29`)는 `res.json` 만 감싼다. SSE 쓰기에는 영향 없음. JSON 응답 모드를 쓰면 `/mcp` 만 래퍼에서 제외하는 것을 검토한다.
- MCP 세션 1개 = (agentId, companyUid, layoutUid, liveSessionId) 에 바인딩.

### 6.2 도구 목록

| 도구 | 종류 | 힌트 | 설명 |
|---|---|---|---|
| `layout.session.info` | read | `readOnlyHint` | layoutUid, revision, 페이지 수, 활성 페이지, 락 소유자, 모드 |
| `layout.sessions.list` | read | `readOnlyHint` | **페어링된** 세션만. 미페어링 세션은 노출 금지 |
| `layout.document.summary` | read | `readOnlyHint` | 페이지·프레임 트리 요약(텍스트 미리보기 N자) |
| `layout.frame.get` | read | `readOnlyHint` | 프레임 1개 상세 |
| `layout.page.get` | read | `readOnlyHint` | 페이지 1개 |
| `layout.text.get` | read | `readOnlyHint` | 텍스트 run/offset |
| `layout.frame.move` | write | — | `{id, left, top}` |
| `layout.frame.resize` | write | — | `{id, width, height}` |
| `layout.frame.setProps` | write | — | `role`, `visible`, `lock`, `zIndex` 등 |
| `layout.frame.create` | write | — | `{parentId, type, rect, ...}` |
| `layout.frame.delete` | write | `destructiveHint` | 승인 필수 |
| `layout.text.replace` | write | — | `{frameId, range 또는 match, text}` |
| `layout.text.style` | write | — | `{frameId, runs, patch}` |
| `layout.thread.link` | write | — | `{frameIds}` |
| `layout.lockup.create` | write | — | `{frameIds}` |
| `layout.batch.apply` | write | — | `{ops[], atomic:true}` |
| `layout.document.requestSave` | write | `destructiveHint` | 승인 후 클라가 저장 |
| `layout.proposal.status` | read | `readOnlyHint` | 승인 대기 상태 조회 |

### 6.3 도구 스키마 (예시)

```jsonc
// layout.frame.move
{
  "id": "frame-a",
  "left": 12.5,
  "top": 40,
  "baseRevision": 131,
  "idempotencyKey": "01J...",
  "intent": "기사 프레임을 2단 위치로 이동"
}
// 응답
{
  "applied": true,
  "revision": 132,
  "inverseOps": [{ "op": "frame.move", "id": "frame-a", "left": 12, "top": 40 }]
}
```

### 6.4 resources / prompts

- resources: `layout://session/{layoutUid}/summary`, `.../page/{pageId}`, `.../frame/{frameId}`
- prompts: "오버셋 정리", "기사 텍스트 맞춤", "프레임 정렬 점검" — 정형 절차를 에이전트에 제공

### 6.5 승인 모델

| 모드 | 동작 | 허용 도구 |
|---|---|---|
| `suggest` (기본) | `proposal` 을 보내고 layout-ui 승인 후 적용. undo는 사람 행위로 남김 | 전체 |
| `apply` | 즉시 적용. undo 라벨 `AI: <intent>` | 비파괴 |
| `auto` | 즉시 적용, 승인 없음 | 읽기 + 텍스트 맞춤 등 제한 |

- `frame.delete`, `press`, `copy`, `document.requestSave` 는 **모든 모드에서 승인 필수**(D-8).
- 승인 대기가 길어질 수 있으므로 MCP 호출을 오래 붙잡지 않는다: `proposalId` 즉시 반환 + `layout.proposal.status` 폴링 또는 progress 알림.

### 6.6 진행·취소·타임아웃

| 상황 | 처리 |
|---|---|
| 클라 응답 지연 | `deadlineMs` 초과 → `CLIENT_TIMEOUT` |
| 클라 오프라인 | `SESSION_UNAVAILABLE` (재연결 대기 옵션은 도구별) |
| MCP 취소 | 클라에 `cancel` 전달, 부분 적용 금지(`atomic`) |
| 승인 대기 | `PENDING_APPROVAL` + `proposalId` |
| 사람 편집과 충돌 | `STALE_REVISION` + 현재 revision 반환 |

### 6.7 오류 코드 (신규, `packages/core/src/lib/error-codes.ts` 에 추가 + 한국어 메시지)

```
SESSION_UNAVAILABLE, SESSION_NOT_PAIRED, SESSION_EXPIRED,
STALE_REVISION, CLIENT_TIMEOUT, IDEMPOTENCY_CONFLICT,
TEXT_FOCUSED, OP_NOT_ALLOWED, APPROVAL_REQUIRED, APPROVAL_REJECTED,
AGENT_SCOPE_MISMATCH, AGENT_DISABLED, RATE_LIMITED
```

기존 `ErrorCode` 규약을 따른다: `packages/core/src/lib/error-codes.ts` (`ERROR_MESSAGES_KR` 는 exhaustive).

---

## 7. 편집 명령 어댑터

### 7.1 op 봉투

```ts
interface LayoutOp {
  op: string;                 // 'frame.move' | 'text.replace' | ...
  id?: string;                // 대상 (프레임/페이지)
  [key: string]: unknown;     // op별 인자
}

interface ApplyResult {
  revision: number;
  appliedOps: number;
  inverseOps: LayoutOp[];     // 롤백용
  warnings: string[];
}
```

### 7.2 초기 op 집합 (P0)

| op | 엔진 호출 | 이벤트 보정 |
|---|---|---|
| `frame.move` | `frame.left/top = ...` | `pushSnapshot` |
| `frame.resize` | `frame.width/height = ...` | `pushSnapshot` |
| `frame.setProps` | `frame.role/visible/lock/zIndex = ...` | `framePropertyChange` 자동 |
| `text.replace` | `textFrame.content = ...` | `notifyTextChange(textFrame)` |
| `text.style` | 대상 컨트롤러 없이 run 단위 패치 `[미검증: 엔진 API]` | `notifyTextChange` |

### 7.3 id 규칙

- 모든 op는 id 필수. id가 없거나 존재하지 않으면 `OP_INVALID`.
- id는 저장본에 있으면 보존된다. 앱이 로드 시 `ensureIdsDeep` 으로 채운다.
  근거: `apps/layout-ui/src/components/editor/layout-editor-utils.ts` (`[미검증: 행번호]`)
- 페이지 식별은 `id` 우선, 없으면 `pageNumber`.
- **선택 기반 API 직접 호출 금지** (§3.3.3).

### 7.4 이벤트 미발화 변경 보정표

| op | 필요한 보정 |
|---|---|
| geometry 변경 | `pushSnapshot()` 1회 |
| `appendChildData` / `removeChildData` | `pushSnapshot()` 1회 |
| `textFrame.content` 변경 | `editManager.notifyTextChange(textFrame)` |
| `document.data` 전체 교체 | `pushSnapshot(preloaded)` + 선택/포커스 복원 정책 필요 |
| 이미지 속성 | `pushSnapshot()` 1회 (`[미검증: 이미지 이벤트 경로]`) |

### 7.5 undo 1건 규칙

```ts
beginMutationBatch();
try {
  for (const op of ops) applyOp(op);
} finally {
  endMutationBatch();
}
pushSnapshot();   // 라벨 "AI: <intent>"
```

- `useEditorHistory` 의 `isRestoringRef` 가 켜져 있는 동안에는 op를 거부한다(undo 재적용 중 원격 op 금지).
- 한 MCP 호출이 여러 op를 담아도 push는 1회.

### 7.6 텍스트/IME 규칙

- 사람이 편집 중인 텍스트 프레임(`focusedTextFrame`)에 대한 `text.replace` 는 거부(`TEXT_FOCUSED`)하거나, `applyExternalContent` 계열 경로로만 적용한다.
- 조합(IME) 중 변경은 커서·조합 상태를 깨뜨릴 수 있으므로 금지.

### 7.7 전체 교체(`document.data`) 규칙

- 기본 금지. 예외: `batch.apply` 의 대량 구조 변경 + 사람 승인.
- 전체 교체는 id 기반 reconcile 이므로 id가 유지되면 참조는 살아남는다. 단 선택/포커스/스크롤은 복원 정책이 필요하다.
- 전체 교체를 op로 표현할 수 없을 때만 사용하고, 항상 `inverseOps` 로 이전 `DocumentData` 발췌를 보관한다.

---

## 8. 인증·인가

### 8.1 에이전트 자격증명 모델 (신규)

```prisma
model AgentCredential {
  uid          String   @id @default(uuid())
  companyUid   String   @map("company_uid")
  userUid      String   @map("user_uid")      // 위임 주체(사람)
  name         String
  keyId        String   @unique @map("key_id")
  secretHash   String   @map("secret_hash")
  scopes       String[]                        // 예: ["layout:read","layout:write"]
  isUse        Boolean  @default(true) @map("is_use")
  expiresAt    DateTime? @map("expires_at")
  lastUsedAt   DateTime? @map("last_used_at")
  createdAt    DateTime @default(now()) @map("created_at")
  updatedAt    DateTime @updatedAt @map("updated_at")
  @@index([companyUid, isUse])
  @@map("agent_credential")
}
```

- `docs/db-schema.md` 동기화 필수 (`packages/db/AGENTS.md`).
- 비밀은 bcrypt 해시(기존 `UserInfo.password` 와 동일 정책).

### 8.2 토큰 교환

```
POST /agent/token
Headers:
  X-Agent-Key-Id: <keyId>
  X-Agent-Timestamp: <unix seconds>
  X-Agent-Nonce: <random>
  X-Agent-Signature: hex(HMAC-SHA256(secret,
      timestamp + "\n" + nonce + "\n" + method + "\n" + path + "\n" + sha256(body)))
```

응답: 단기 Bearer JWT(5~15분)

```jsonc
{ "token": "...", "expiresIn": 900,
  "claims": { "sub": "agent:<uid>", "companyUid": "...", "userUid": "...",
              "scope": ["layout:read","layout:write"] } }
```

- 이후 MCP 요청은 `Authorization: Bearer <token>`.
- access/secret을 매 요청에 직접 쓰지 않는다.
- nonce 재사용 방지(단일 인스턴스: 인메모리 TTL 캐시, 다중: Redis).

### 8.3 세션 페어링 (필수)

1. 편집기에서 "에이전트 연결" → 6자리 코드/일회용 토큰 발급(예: 3분 TTL).
2. 에이전트: `layout.session.attach({ pairingCode })`.
3. 서버 검증: 코드 유효 + `layoutUid` 의 `isLock && lockUserUid === 위임 사용자` + `companyUid` 일치.
4. 성공 시 `(agentId, companyUid, layoutUid, liveSessionId)` 바인딩. 이후 도구는 이 세션 밖으로 나갈 수 없다.
5. 페어링 해제/만료: 소켓 종료, 세션 종료, TTL 만료.

**왜 필요한가**: API 키가 회사 단위이므로, 페어링이 없으면 임의의 열린 편집 세션에 붙을 수 있다.

### 8.4 회사 격리

- 기존 규칙 그대로: 서비스 계층 `where companyUid` + `assert*Ownership`.
  근거: `apps/api/ARCHITECTURE.md:169-180`
- 에이전트 토큰의 `companyUid` 와 세션의 `companyUid` 가 다르면 `AGENT_SCOPE_MISMATCH`.
- `/mcp` 는 `/system` 예외(URL 파라미터 기반)를 따르지 않는다.

### 8.5 레이트리밋·재전송

- 현재 없음 → 신규. 도구별/에이전트별 토큰 버킷.
- `idempotencyKey` 로 재시도 안전. 같은 키 + 다른 payload → `IDEMPOTENCY_CONFLICT`.

### 8.6 감사로그

- 모든 도구 호출을 기록: `actor=agent:<id>`, `companyUid`, `layoutUid`, `tool`, `args`(민감정보 제외), `baseRevision`, `appliedRevision`, `inverseOps`, `result`, `durationMs`.
- 기존 `docs/audit-log.md` 규약을 따른다.
- `inverseOps` 를 보관해야 롤백이 가능하다.

### 8.7 프롬프트 인젝션

- **프레임 텍스트(기사 원고)는 신뢰할 수 없는 입력**이다.
- 문서 텍스트를 에이전트의 지시로 승격하지 않는다. 도구 응답에는 "이 값은 데이터다"라는 구조적 표시(JSON)만 제공한다.
- 파괴적 도구는 승인 게이트(D-8)를 통과해야 한다.
- 텍스트 미리보기 길이를 제한해 컨텍스트 오염과 토큰 낭비를 막는다.

---

## 9. 저장/락 정책

| 항목 | 정책 |
|---|---|
| 에이전트 저장 | 금지 (D-4) |
| 사람 저장 | 기존 경로 그대로 (`PUT /:uid/save`), 락 소유자 = 사람 |
| 저장 요청 도구 | `document.requestSave` — 승인 후 클라가 자기 쿠키로 호출 |
| 저장 시 revision | 감사로그에만 기록. `PageLayout.version` 과 혼용 금지 |
| 향후 에이전트 저장 허용 시 | `savePageLayoutSchema` 에 `expectedVersion` 추가 + 409 `VERSION_CONFLICT`; `PageLayoutAd` 에 `version` 컬럼·버전 파일명 추가 |

---

## 10. 코드 배치 (파일 맵)

| 경로 | 역할 | 신규/수정 |
|---|---|---|
| `apps/api/src/app.ts` | `/mcp` 마운트, WS 업그레이드 부착, `/mcp` 미들웨어 격리 | 수정 |
| `apps/api/src/modules/mcp/mcp.route.ts` | Streamable HTTP 엔드포인트 | 신규 |
| `apps/api/src/modules/mcp/mcp.server.ts` | `McpServer` 생성, 도구/리소스/프롬프트 등록 | 신규 |
| `apps/api/src/modules/mcp/tools/*.ts` | 도구별 스키마 + 핸들러 | 신규 |
| `apps/api/src/modules/agent/agent-credential.{service,route,controller}.ts` | 자격증명·토큰 교환 | 신규 |
| `apps/api/src/modules/agent/agent-auth.middleware.ts` | Bearer 검증 → `req.agent` | 신규 |
| `apps/api/src/modules/editor/page-layout/live-session.gateway.ts` | WS 허브, `req/res` 상관, revision | 신규 |
| `apps/api/src/modules/editor/page-layout/agent-session.{service,route,controller}.ts` | 페어링 코드 발급/검증 | 신규 |
| `packages/dto/src/agent/*.schema.ts` | 도구 입출력 Zod 스키마 (서버·클라 공유) | 신규 |
| `packages/core/src/lib/error-codes.ts` | 신규 오류 코드 + 한국어 메시지 | 수정 |
| `packages/db/prisma/schema.prisma` | `AgentCredential` (+ 선택: `AgentSession`) | 수정 |
| `docs/db-schema.md` | 스키마 문서 동기화 | 수정 |
| `apps/layout-ui/src/lib/live-session-client.ts` | WS 접속/재연결, `req` 처리, summary 유지 | 신규 |
| `apps/layout-ui/src/lib/editor-commands.ts` | op → 엔진 API, 이벤트 보정, undo 1건 | 신규 |
| `apps/layout-ui/src/components/editor/agent-activity-panel.tsx` | 승인/거절, 도구 로그, 페어링 코드 | 신규 |
| `apps/layout-ui/vite.config.ts` | dev 프록시 `ws: true` | 수정 |
| `apps/api/ARCHITECTURE.md`, `apps/layout-ui/ARCHITECTURE.md` | 구현 후 계약 흡수 | 수정 |

`packages/layout-element` 는 MVP에서 **수정하지 않는다**(D-7).

---

## 11. 단계별 계획

### P0 — 프로토타입 (엔진/DB 변경 없음)

| 항목 | 내용 |
|---|---|
| 목표 | "사람과 에이전트가 동시에 편집하는 것이 실제로 쓸 만한가" 판정 |
| 서버 | `app.listen` 반환 서버에 WS 업그레이드 부착, `LiveSessionHub`(인메모리), `/mcp` 로컬 단일 토큰 |
| 클라 | `live-session-client` + `editor-commands`, `suggest` 모드 승인 패널 |
| 도구 | `session.info`, `document.summary`, `frame.move`, `frame.setProps`, `text.replace` |
| 인증 | 임시 정적 토큰 (개발 전용) |
| 완료 기준 | ① 에이전트가 미저장 편집 내용을 읽는다 ② op 적용 후 undo 1회로 원복된다 ③ 사람 편집과 충돌 시 `STALE_REVISION` 이 반환된다 |

### P1 — 서버화

| 항목 | 내용 |
|---|---|
| 목표 | 실제 에이전트가 안전하게 붙을 수 있는 경로 |
| 작업 | `AgentCredential` + 토큰 교환 + 페어링 + 감사 + 레이트리밋 + idempotency |
| 도구 | create/delete, thread, lockup, `batch.apply`, `proposal.status` |
| 완료 기준 | ① 미페어링 세션에 attach 불가 ② 회사 간 접근 차단 ③ 감사로그로 op·inverse 추적 가능 |

### P2 — 검증·미리보기·비동기

| 항목 | 내용 |
|---|---|
| 작업 | 서버에서 `layout-element/engine` 헤드리스 구동으로 op 검증, PDF 미리보기 생성 |
| 비동기 모드 | 세션이 없을 때 `open → 수정 → save`(락 이전 + `expectedVersion` 필요) |
| 완료 기준 | 잘못된 op가 클라에 도달하기 전에 서버에서 거부된다 |

### P3 — 보류

| 항목 | 재검토 조건 |
|---|---|
| CRDT/Yjs 서버 권위 문서 | 다중 사용자 실시간 공동 편집이 요구사항이 될 때 |
| `apps/mcp-bridge` 분리 | 에이전트 트래픽 규모/보안 요구가 사용자 API와 분리 배포를 요구할 때 |
| 광고 지면(`PageLayoutAd`) 지원 | `version` 컬럼·버전 파일명 도입 후 |

---

## 12. 열린 질문

| ID | 질문 | 필요한 결정 | 상태 |
|---|---|---|---|
| Q-1 | 에이전트 1개만 붙는가, 여러 개인가? | 동시성 모델(리스 1개 vs op 큐) | 미정 |
| Q-2 | 기본 승인 모드는? | `suggest` 기본 권장 | 미정 |
| Q-3 | 에이전트가 저장까지 해야 하는가? | D-4 재검토 여부 | 미정 |
| Q-4 | 텍스트 스타일 op의 엔진 API | 선택 비의존 run 패치 API 존재 여부 확인 | 미정 |
| Q-5 | 다중 인스턴스 배포 시점 | sticky routing vs pub/sub | 미정 |
| Q-6 | MCP SDK 버전과 body 처리 방식 | 설치 버전 확인 | 미정 |
| Q-7 | 감사로그 보존 기간·민감정보 마스킹 범위 | `docs/audit-log.md` 규약 확인 | 미정 |
| Q-8 | 에이전트가 볼 수 있는 범위 | 지면 전체 vs 페이지 단위 | 미정 |

---

## 13. 리스크 등록부

| ID | 리스크 | 영향 | 완화 |
|---|---|---|---|
| R-1 | 문서 권위 이원화(서버 사본 vs 브라우저) | 데이터 불일치 | D-3: 서버는 요약만, 전문은 pull |
| R-2 | 낙관적 락 부재로 저장 덮어쓰기 | 작업 유실 | D-4: 에이전트 저장 금지 |
| R-3 | 선택 결합 API로 엉뚱한 대상 편집 | 데이터 손상 | D-5: id 주소 지정 op만 |
| R-4 | 이벤트 미발화 변경으로 undo/동기화 누락 | 히스토리 불일치 | §7.4 보정표 + 테스트 |
| R-5 | 사람 IME 편집 중 텍스트 충돌 | 커서/조합 파괴 | `TEXT_FOCUSED` 거부 |
| R-6 | 미페어링 세션 접근 | 정보 유출 | §8.3 페어링 |
| R-7 | 프롬프트 인젝션(기사 본문) | 파괴적 조작 | 데이터/지시 분리 + 승인 |
| R-8 | 다중 인스턴스에서 세션 미발견 | 도구 실패 | §5.9 단일 인스턴스 전제/P2 라우팅 |
| R-9 | WS 프록시 차단 | 연결 불가 | SSE+POST 대체 |
| R-10 | MCP SDK 전이 의존에 기대 | 빌드 깨짐 | 직접 의존성 추가(승인) |
| R-11 | 감사로그에 기사 전문 노출 | 정보 유출 | args 마스킹·미리보기 길이 제한 |
| R-12 | 전체 교체로 선택/포커스 소실 | UX 저하 | §7.7 예외 제한 + 복원 정책 |

---

## 14. 부록 A: 근거 인덱스

| 주제 | 위치 |
|---|---|
| 전역 미들웨어·라우터 마운트 | `apps/api/src/app.ts:22-30, 52-61` |
| `app.listen` (push 계층 없음) | `apps/api/src/app.ts:96` |
| 지면 라우트 전체 | `apps/api/src/modules/editor/page-layout/page-layout.route.ts:10-21` |
| 락 획득/충돌 | `apps/api/src/modules/editor/page-layout/page-layout.service.ts:468-469, 487` |
| 저장 락 검사 | `page-layout.service.ts:769-770` |
| 저장 버전 증가·파일명 | `page-layout.service.ts:778, 786`; 경로 규약 `:562` |
| 저장 입력 스키마 | `packages/dto/src/page-layout/page-layout.schema.ts:50-54` |
| `PageLayout` 모델 | `packages/db/prisma/schema.prisma:548-560` |
| `PageLayoutAd` (version 없음) | `packages/db/prisma/schema.prisma:593-603` |
| 문서 불투명 pass-through | `packages/layout-element/docs/FRAME_HISTORY.md` §11 |
| `DocumentData` 전환·정규화 | `packages/layout-element/docs/FRAME_HISTORY.md` §11.1~11.2; `packages/layout-element/src/types/layout/document.type.ts:217, 276` |
| 엔진 직렬화 | `packages/layout-element/src/engine/document-engine.ts:1033-1039` |
| 편집기 메타데이터 키 | `apps/layout-ui/src/lib/editor-metadata.ts:38` |
| 10초 폴링 | `apps/layout-ui/src/hooks/use-auto-refresh.ts:9, 36-56` |
| HTTP 클라이언트(쿠키) | `packages/core/src/lib/api-client.ts:233-235, 259` |
| `EditManager` 접근자 | `packages/layout-element/src/components/layout/document.element.ts:161` |
| 문서 `data` setter/getter | `document.element.ts:1372, 1394, 1518` |
| 이벤트 타입 26종 | `packages/layout-element/src/edit/edit-manager.ts:64-90` |
| `notifyTextChange` | `edit-manager.ts:905` |
| `applyTextStyle` (선택 결합) | `edit-manager.ts:1101-1103` |
| `nudgeSelectedLayouts` (선택 결합) | `edit-manager.ts:4152` |
| `setFrameVisibility` / `setFrameLock` | `edit-manager.ts:2783, 2819` |
| `linkTextFrames` | `edit-manager.ts:1896` |
| 락업 API | `edit-manager.ts:5015, 5045, 5078, 5121, 5254, 5305, 5393` |
| 프레임 geometry setter(무이벤트) | `packages/layout-element/src/components/layout/frame.element.ts:1295-1323` |
| 프레임 의미 setter(이벤트 발화) | `frame.element.ts:1341-1349, 1618, 1745, 1791` |
| `appendChildData`/`removeChildData`(무이벤트) | `document.element.ts:1252, 1288`; `page.element.ts:1143, 1161`; `frame.element.ts:1242, 1257` |
| 텍스트 `content` setter(무이벤트) | `packages/layout-element/src/components/layout/text-frame.element.ts:886` |
| 텍스트 `data` setter | `text-frame.element.ts:769, 820` |
| 페이지 데이터·스토리 | `page.element.ts:1309, 1537, 1591` |
| 호스트 히스토리 | `apps/layout-ui/src/hooks/editor/use-editor-history.ts:282, 296` |
| 스냅샷 배치 억제 | `apps/layout-ui/src/components/editor/mutation-batch.ts:12, 20, 30, 40` |
| 히스토리 이벤트 배선 | `apps/layout-ui/src/components/editor/layout-editor.tsx:1271-1281, 1309, 1405-1414` |
| 쿠키 JWT 인증 | `apps/api/src/modules/auth/auth.middleware.ts:42-115`; `apps/api/AUTH.md:99-137` |
| 단일 세션 검증 | `apps/api/src/modules/auth/auth.service.ts`(sessionId 검증부) |
| 회사 격리 규칙 | `apps/api/ARCHITECTURE.md:169-180`; `apps/api/src/lib/scope-assertions.ts` |
| `requireCompanyScope` | `apps/api/src/modules/admin/admin.middleware.ts:10-20` |
| CORS | `apps/api/src/app.ts:22-25` |
| Express 버전 | `apps/api/package.json:31` (5.1) |
| Vite 프록시(`ws` 없음) | `apps/layout-ui/vite.config.ts:133-139` |
| MCP SDK 전이 의존 | `pnpm-lock.yaml:34, 1004, 1087, 5727` |
| 기존 AI 기능 | `apps/api/src/modules/editor/ai/editor-ai.service.ts`, `editor-ai.route.ts` |
| Node 엔진 구동 선례 | `apps/pdf-gen/src/lib/print-control.ts:6` |

---

## 15. 부록 B: 대안 전략 비교

| | A. API 허브 (**채택**, D-1) | B. 브라우저 실행기 + 별도 브리지 | C. 헤드리스 엔진 브리지 | D. REST + 락 위임 |
|---|---|---|---|---|
| 문서 권위 | 브라우저 (서버는 요약) | 브라우저 | 서버 사본 + 브라우저 | 저장본 |
| 에이전트가 보는 상태 | Pull 시점의 정확한 편집 상태 | 동일 | sync 주기만큼 지연 | 마지막 저장본 |
| 전송 | WS/SSE 신설 | WS 신설 | WS + doc 동기화 | 없음 |
| 충돌 | revision 전제조건 | 동일 | 사본-실물 충돌 | 락 이전 필요 |
| undo | 호스트 스냅샷 1건 | 동일 | 동일 | 사람 재편집 |
| 구현량 | 중 | 중 | 큼 | 매우 작음 |
| 적합 | 요구(G-1~G-5) | A와 동일하되 프로세스 분리 | 서버 검증 강화 | 야간 배치 |

- **A**를 채택한다. 클라이언트 프로토콜(`req/res`)을 MCP와 독립적으로 정의해 두면, 나중에 B로 이행할 때 클라이언트 코드는 유지된다.
- **C**는 P2에서 "서버측 검증"으로 부분 채택한다(권위 이전 아님).
- **D**는 P2의 비동기 모드로만 채택한다.

---

## 16. 부록 C: 폐기·보류한 아이디어

| 아이디어 | 판정 | 이유 |
|---|---|---|
| 브라우저에 MCP 서버를 직접 둔다 | 폐기 | NAT/인증/노출 문제. 브라우저는 도구 실행기로 충분 |
| 서버가 문서 전체 사본을 상시 유지 | 보류 | 3-way 병합·대역폭 비용. 요약 + pull로 대체 |
| CRDT/Yjs 도입 | 보류(P3) | 다중 사용자 공동 편집 요구가 없음 |
| 에이전트가 DB 직접 접근 | 폐기 | 회사 격리·락·감사 우회 |
| 전체 문서 교체만으로 편집 | 폐기(예외만 허용) | undo/포커스/선택 파괴, 역패치 비용 |
| 사용자 JWT 재사용 | 폐기 | HttpOnly 쿠키 전용, 단일 세션, 외부 전달 불가 |
| 선택 기반 엔진 API 직접 호출 | 폐기 | 사람의 선택에 적용되는 사고 |

---

## 17. 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| 0.1 | 2026-11-15 | 최초 작성. 조사 결과(§3), 핵심 문제 4개(§4), 아키텍처(§5), MCP 표면(§6), 명령 어댑터(§7), 인증(§8), 단계 계획(§11), 근거 인덱스(§14), 대안 비교(§15) 정리 |
