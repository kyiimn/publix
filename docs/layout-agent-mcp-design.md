# 지면 편집 AI 에이전트 연동(MCP) 설계안

> **상태**: 초안 (Draft)
> **버전**: 0.36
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
| `docs/layout-agent-mcp-plan.md` | 구현 플랜 (P0+P1, 그린필드 실행 계획) |

---

## 1. 목표와 범위

### 1.1 요구사항

| 번호 | 요구 | 상태 |
|---|---|---|
| G-1 | 사람이 `layout-ui`에서 **현재 열고 편집 중인** 지면을 외부 AI 에이전트가 MCP로 읽을 수 있다 | `[확정]` |
| G-2 | 에이전트가 그 지면을 **편집**할 수 있다 (프레임·텍스트·속성·스레드·묶음) | `[확정]` |
| G-3 | 에이전트는 `access key` / `secret key`로 인증한다 | `[확정]` |
| G-4 | **API 서버가 MCP 서버 역할을 겸한다** (별도 브리지 프로세스가 기본형은 아님) | `[확정]` |
| G-5 | 클라이언트와 API는 **WS** 연결을 유지하고, **API가 그 연결을 통해 클라이언트의 편집 중 데이터를 읽는다** | `[확정]` (D-22) |
| G-6 | 사람의 편집 결과와 에이전트의 편집 결과가 **undo 가능한 단일 히스토리**로 남는다 | `[확정]` (D-16) |
| G-7 | 회사(`companyUid`) 격리를 깨지 않는다 | `[확정]` |
| G-8 | 에이전트의 모든 편집은 감사 가능하고, 필요 시 되돌릴 수 있다 | `[확정]` (감사 D-14, undo D-17) |

### 1.2 비목표 (현재 단계)

- 다중 사용자 실시간 공동 편집(CRDT/OT). 사람 1명 + 에이전트 N개를 전제로 한다.
- 에이전트에 의한 인쇄(`press`)·발행 파이프라인 제어.
- 광고 지면(`PageLayoutAd`) 편집. 데이터 모델이 달라 별도 결정이 필요하다(§3.1.3).
- 서버가 지면 문서의 **권위 있는 사본**을 상시 보유하는 구조.

### 1.3 용어

| 용어 | 정의 |
|---|---|
| **라이브 세션** | 사람이 `layout-ui`에서 특정 `layoutUid`를 열어 편집 중인 상태. 서버에는 저장본만 있고, 편집 중 데이터는 브라우저에 있다 |
| **라이브 게이트웨이** | API가 클라이언트와 유지하는 WS 연결 및 그 위의 요청/응답 상관 계층 |
| **revision** | 라이브 세션 내 문서 상태의 단조 증가 정수. 클라이언트가 소유한다. 서버 `PageLayout.version`(저장 파일 버전)과 **다른 값**이다 |
| **op** | 에이전트가 요청하는 원자적 편집 연산(id 주소 지정) |
| **명령 어댑터** | 클라이언트에서 `op`를 `EditManager` API로 번역하고 undo 스냅샷을 1건만 만드는 계층 |

---

## 2. 확정된 방향 (결정 로그)

| ID | 결정 | 근거 / 이유 | 재검토 조건 |
|---|---|---|---|
| **D-1** | API 서버가 MCP 서버를 겸한다 (`/mcp` 모듈) | 사용자 결정(G-4). 별도 프로세스 운영 부담을 줄이고 인증·회사 격리를 한 곳에서 처리 | 에이전트 트래픽이 사용자 트래픽과 분리 배포되어야 할 만큼 커질 때 → `apps/mcp-bridge`로 추출(부록 B의 B안). 클라이언트 프로토콜은 그대로 유지 |
| **D-2** | 클라이언트는 API와 상시 연결을 유지하고, API가 **요청 시** 문서를 pull한다 | 사용자 결정(G-5). 저장 파일이 아니라 편집 중 데이터를 읽어야 하므로 | 연결 유지가 불가능한 배포 환경 → 에이전트 기능 미지원(WS 필수, D-22) |
| **D-3** | 문서 권위는 **브라우저**에 둔다. API는 상시 사본을 보유하지 않고, 작은 요약(summary)만 유지한다 | 사본을 상시 유지하면 사람의 미저장 편집과 어긋나고(3-way 병합 필요), 문서 크기만큼 대역폭을 지속 소모 | 서버가 오프라인 편집/이력 재생을 제공해야 할 때 → 헤드리스 엔진 사본(P2) |
| **D-4** | 에이전트는 **저장하지 않는다**. 브라우저가 API에 대한 유일한 기록자다 | 저장은 락 소유자만 가능하고 낙관적 락이 없다(§3.1.3). 에이전트 저장을 허용하면 덮어쓰기 위험이 생긴다 | 에이전트 저장이 반드시 필요해질 때 → `expectedVersion` 도입 + 별도 저장 경로 |
| **D-5** | 편집은 **id 주소 지정 op**로 수행하고, 도구 호출 1회 = undo 1건 | 기존 편집 API 상당수가 현재 선택/포커스에 결합되어 있어(§3.3.3) 선택 비의존 명령이 필요하다 | — |
| **D-6** | MCP 도구는 라이브 세션에 **바인딩**되며, 사람의 동의(페어링) 없이는 attach할 수 없다 | 회사 단위 키가 임의의 열린 세션에 붙는 것을 막아야 한다(§8.3) | — |
| **D-7** | `packages/layout-element`는 MVP에서 수정하지 않는다 | 서브모듈이며 변경 승인이 필요하다(`AGENTS.md`). 현재 API로 P0 구현이 가능하다(§7.4) | id 지정 텍스트 치환 API가 필요해질 때 → 승인 후 엔진 확장 |
| **D-8** | 파괴적 연산(`frame.delete`, `press`, `copy`)은 모드와 무관하게 사람 승인 필수 | 되돌릴 수 없는 작업과 발행 사고를 막는다 | — |
| **D-9** | 에이전트 개수 제한은 두지 않는다. 세션 접근은 **에이전트 주도 승인 + 메모리 세션 키** 방식 | 사용자 결정(2026-11-16). 에이전트가 MCP-API 경유로 클라이언트에 접속 승인 요청(UI Y/N)을 보내고, 승인 시 **클라이언트가 세션 키를 발급**해 에이전트·클라이언트가 함께 보관한다. 에이전트는 키를 포함해 MCP 요청하고 클라이언트가 키를 검증해 처리 여부를 판단한다. 키는 메모리상에만 존재하며 지면을 닫으면 소멸한다 | 다중 인스턴스에서 세션 키 검증·전파가 필요해질 때(§5.9); 장수명 세션 키가 필요해질 때 |
| **D-10** | 기본 편집 승인 모드는 `apply` | 사용자 결정(2026-11-16). 비파괴 op는 즉시 적용하고 undo 라벨 `AI: <intent>` 로 남긴다. 파괴 연산은 D-8에 따라 여전히 사람 승인 필수 | 전체 op에 대한 사람 승인(`suggest`)이 기본이 되어야 할 때 |
| **D-11** | 텍스트 편집(스타일 포함)은 selection을 제어하지 않고, 에이전트가 대상 텍스트 블록을 **통째로 재구성**해 프레임 id로 주입한다 | 사용자 결정(2026-11-16). selection 제어는 비효율적. 주입은 기존 `textFrame.content`/`textFrame.data` setter + `notifyTextChange`(§3.3.4)를 쓴다. 프레임 단위 재구성이므로 §7.7의 문서 전체 교체 제한과는 별개 | 대량 텍스트에서 전체 재구성 비용·정확성이 문제가 될 때 → id 기반 run 패치 API 도입(D-7 재검토) |
| **D-12** | 지금은 **단일 인스턴스**, 다중 인스턴스는 추후 확장으로 유보 | 사용자 결정(2026-11-16). P0는 단일 인스턴스 전제. `LiveSessionHub` 를 인터페이스로 분리해 확장을 준비한다(§5.9). sticky routing vs pub/sub 선택은 확장 시점에 결정 | 트래픽·안정성 요구로 수평 확장이 필요해질 때 |
| **D-13** | MCP SDK는 `@modelcontextprotocol/sdk` **v1.x 최신(1.32.x)** 직접 의존으로 추가. 기존 Express `app.ts` 에 `StreamableHTTPServerTransport` 로 `/mcp` 마운트, body는 전역 `express.json()` 이 파싱한 `req.body` 를 `handleRequest(req, res, req.body)` 3번째 인자로 전달 | 사용자 결정(2026-11-16). v1.x는 기존 `@google/genai`(`^1.25.2`)와 같은 major라 dedupe·dual version 회피. v2.x `createMcpExpressApp`은 새 앱 생성 방식이라 기존 마운트 요구(D-1/G-4)와 안 맞음. `pnpm add` 승인 대상(AGENTS.md, R-10) | v2.x split 패키지가 필요해질 때 |
| **D-14** | 에이전트 감사로그 마스킹 정책: ① 자격증명(access/secret/session key, JWT, nonce, signature)은 **어떤 필드에도 기록 금지**, ② 텍스트 콘텐츠 전문은 **미리보기 80자 + 길이만** 기록(전문 저장 금지), ③ 대용량 데이터(`documentData`/바이너리)는 기존 `audit-log.md` §11 규약대로 제외 | 사용자 결정(2026-11-16). 미발행 원고 기밀 보호(R-11) + 로그 부풀림 방지. 실제 즉시 undo는 클라이언트 히스토리(전문 메모리 보유)가 담당하므로 마스킹과 충돌 없음 | 감사 목적상 텍스트 전문 복원이 필요해질 때(별도 암호화 보관 검토) |
| **D-15** | 에이전트의 접근 범위(scope)는 **사용자가 페어링 승인 시점에 결정**한다. 승인 UI에서 범위(지면 전체 / 특정 페이지 / 특정 프레임)를 지정하고, 범위는 세션 키에 바인딩되어 클라이언트가 도구 호출마다 대상 id가 범위 내인지 검증한다 | 사용자 결정(2026-11-16). 고정 규칙이 아니라 승인 시 사람 판단으로 위임 | 범위 단위 세분화(프레임/run) 또는 동적 범위 변경이 필요해질 때 |
| **D-16** | undo 히스토리는 **단일**로 유지(G-6 확정). 각 히스토리 항목에 **actor 구분자**(사용자 vs 에이전트, 에이전트는 `keyId` 포함)를 기록한다. 당장은 사용하지 않고 추후 디버깅·확장용으로 예약 | 사용자 결정(2026-11-16) | actor 구분자 기반 필터링·롤백·정책(예: 에이전트 편집만 일괄 되돌리기)이 필요해질 때 |
| **D-17** | 에이전트 편집 롤백은 **클라이언트 undo 히스토리**로 수행한다(L1). 에이전트가 MCP로 undo를 요청하면, 클라이언트는 **최상단 히스토리 항목의 actor(D-16)가 그 에이전트인지** 확인해 승인한다. 에이전트의 적용 응답에는 **`historyId`**(해당 `pushSnapshot` 항목 id)를 반환해 undo 판단에 활용한다 | 사용자 결정(2026-11-16). 에이전트가 사람·타 에이전트 편집을 되돌리지 못하게 소유권 검사 | 세션 종료 후 롤백(L2/L3)이 필요해질 때 |
| **D-18** | 에이전트 도구 호출 감사로그 매핑: `LogModule.AGENT`(신규) + `LogAction.AI_EDIT`(쓰기 도구 1회)/`AI_UNDO`/`AI_SESSION_ATTACH`(페어링 승인)/`AI_SESSION_DETACH`(세션 종료)(신규). 읽기 도구는 기존 규약대로 로깅 안 함. actor는 `userUid`=위임 사용자(AgentCredential.userUid), 에이전트 식별은 `metadata.agentUid`/`agentKeyId` | 사용자 결정(2026-11-16). `audit-log.md`·`schema.prisma`(LogAction/LogModule)·`docs/db-schema.md` 동기화 필요 | 도구별 세분 액션 분리 또는 에이전트 전용 actor 컬럼이 필요해질 때 |
| **D-19** | 에이전트 자격증명은 **사용자별 발급**(`AgentCredential.userUid`)이며, 에이전트는 해당 사용자로 간주된다. 에이전트는 서버에서 **위임 사용자가 현재 lock 중인 지면**(`PageLayout.isLock && lockUserUid === userUid`, companyUid 스코프)을 조회할 수 있고, 이것이 라이브 세션 후보가 된다. 최초 attach는 이 목록에서 layoutUid를 선택해 수행 | 사용자 결정(2026-11-16). C1(발견 문제) 해결 — out-of-band 전달 불필요, 세션 발견을 서버의 lock 정보로 대체 | lock과 라이브 세션의 1:1 대응이 깨질 때(락은 있는데 WS가 없는 등) 재검토 |
| **D-20** | 사람 undo는 actor 무관하게 전체 스택을 **LIFO로 되돌린다(무제한)**. 에이전트 undo는 D-17로 제한. 이 비대칭이 소유권 모델(사람=문서 소유자, 에이전트=게스트)이다. 투명성은 D-16 actor 라벨로 보장 | 사용자 결정(2026-11-16). C2 해결 | 에이전트 편집을 건너뛰는 사람 전용 undo(B안)가 필요해질 때 |
| **D-21** | 다중 에이전트 동시 쓰기는 클라이언트를 단일 직렬화 지점으로 하는 **낙관적 동시성**이다. 서버는 op 큐를 두지 않고, 클라이언트의 단일 처리(WS 도착 순)가 자연 직렬화를 제공한다. `cmd.apply`의 `baseRevision` 이 현재 revision과 다르면 `STALE_REVISION`(현재 revision 포함)으로 거부하고, 에이전트가 재조회 후 재시도한다. 네트워크 재시도는 `idempotencyKey`(§5.7), 상태 변경 재베이스는 `baseRevision`으로 구분 | 사용자 결정(2026-11-16). C3 해결 | 동시 쓰기 경합이 심해 재시도가 빈번해질 때 → 서버 op 큐/FIFO 직렬화 도입 |
| **D-22** | 전송은 **WS 단일**이며 SSE+POST 대체 경로를 두지 않는다. WS가 프록시 등으로 차단되면 에이전트는 **사용 불가** | 사용자 결정(2026-11-16). 대체 경로의 구현·운영 비용을 줄이고 전송 계층을 단순화 | WS가 실제로 불가한 배포 환경이 요구될 때 재검토 |
| **D-23** | 읽기 표면 확장: ① 페이지 geometry(크기·여백·단·gap) 및 면머리(`role: header`)·광고(`role: ad`) 프레임을 명시 노출, ② 페이지 속성 수정 도구(`layout.page.setProps`) 추가, ③ 텍스트 프레임은 실제 글자 배치(mm 좌표·라인·컬럼)와 오버플로 정보 제공, ④ 이미지 프레임은 이미지(URL/base64) + geometry를 제공해 오버랩 판단 지원 | 사용자 결정(2026-11-16). 에이전트가 텍스트 배치·오버랩을 효과적으로 처리하기 위해 필요. 엔진에 이미 존재하는 데이터(`getCharRect`·`render-error` overflow·`ImageEngine.displayRect`/`rgbaData`·`FrameData.role`)를 노출 | 글자 배치·이미지 데이터로 인한 대역폭/지연이 문제가 될 때 → scope/부분 조회 세분화 |
| **D-24** | 에이전트의 MCP 표면은 편집 영역이 수행 가능한 **모든 읽기·쓰기를 포괄**한다(완전한 편집 능력의 미러). §6.2 도구 목록은 초기 예시이며, 테이블 구조·스레딩 체인·잠금(lockup)·z-순서·표시/숨김·회전·면 걸침 등까지 읽기·쓰기 모두 지원한다. 단 D-5 원칙에 따라 **전부 id 주소 지정 op**로 표현한다(선택 기반 API 직접 호출 금지) | 사용자 결정(2026-11-16) | 편집기 기능이 추가될 때마다 대응 도구를 함께 추가(도구 목록 동기화) |
| **D-25** | 에이전트가 지면 도메인을 이해하도록 **SKILL(지식·안내 패키지)** 을 함께 제공한다: ① 지면 데이터 구조(`DocumentData`/`FrameData`/`TextFrameData`/`ImageData`/`TableData` 등), ② 지면 편집 방법(id 기반 op·텍스트 재구성 D-11·undo D-17·revision D-21·승인 D-10·scope D-15), ③ 각 필드의 의미(`role`·`position` static/absolute·단·`gap`·`textWrapMode`·`zIndex`·오버랩 등). **기본 배포 방식은 MCP 로딩 시 전달이 아니라 에이전트 호스트에 별도 설치하는 표준 Skill 패키지(`skills/publix-layout/SKILL.md` + `references/*.md`)** 이며, 기존 MCP `resources`(`layout://docs/*`)는 하위 호환을 위해 동일 `references/*.md` 원천 파일을 미러링해 유지한다 | 사용자 결정(2026-11-16). 근거는 `packages/layout-element/docs/`(ENGINE·API·EDITING_*·TEXT_ENGINE)의 기존 계약 | — |
| **D-26** | 에이전트 위임용 access/secret 키의 **발급·관리(CRUD)는 사용자 관리 화면**에서 함께 처리한다(별도 에이전트 관리 화면 없음). `AgentCredential`은 위임 주체(D-19)인 사용자에 귀속되므로 사용자 관리에 병치 | 사용자 결정(2026-11-16) | 에이전트 전용 관리 UI가 필요해질 때 |
| **D-27** | 토큰 교환은 HMAC 서명 대신 **bcrypt 비밀 검증 + 타임스탬프·nonce** 로 구현한다. `secretHash`(bcrypt)로는 HMAC 재계산이 불가능하므로 §8.2 초안의 `X-Agent-Signature` 는 폐기하고 `X-Agent-Secret` 를 TLS 구간에서 1회 제출한다 | 구현 중 발견: §8.1(bcrypt 저장)과 §8.2(HMAC)는 양립 불가. "발급 시 1회 평문 노출·DB엔 해시만" 원칙은 유지하고, 재전송은 nonce 1회성 + ±300초 시각 오차로 차단한다 | 비밀을 DB에 가역 암호화로 보관해야 할 때(서명 검증이 필요해질 때) |
| **D-28** | P1 도구 표면은 `document.requestSave` 를 **제외한** §6.2 전체를 id 기반으로 구현한다: 프레임 생성/삭제, 페이지 속성, 이미지 속성, `text.style`, 스레드 연결/해제/분할, 락업 생성/해제, 테이블 편집, `batch.apply` 포함 | 사용자 결정(2026-11-16). 위 기능은 엔진에 id 인자를 받는 API가 있어 C-2를 지키며 구현 가능하다. `requestSave` 는 D-4(에이전트 저장 금지)와 승인 저장 UX 미확정으로 보류 | 승인 후 클라이언트 저장 UX가 확정될 때 |
| **D-29** | 편집 자원 읽기 도구(`fonts.list`/`colors.list`/`styles.list`/`units.get`)는 **code 모듈의 읽기 계약**(읽기 전용 + `isUse: true` 필터)으로 제공한다. 에이전트는 스타일 값(프리셋 `data.textStyle`/`data.paragraphStyle` — 엔진 즉시값), 색상(`colors.list` 등록명), 절대 수치(엔진 단위 mm/em + 회사 표시 단위 `units.get` 환산)를 **자원 조회를 기준으로** 지정해야 하며 임의 값을 발명하지 않는다 | 사용자 결정(2026-11-16). admin CRUD 서비스가 아니라 code 읽기 표면을 재사용해 쓰기 경로 노출을 원천 차단하고, 값의 출처를 자원으로 강제해 스타일 일관성(목표 ③)을 보장 | code 모듔에 쓰기 가능 자원이 생기거나 프리셋 구조가 바뀔 때 |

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
→ `EditManagerEvent` 인터페이스(`edit-manager.ts:95-190`)에 전 필드가 선언돼 있다(확인됨): 공통(`type`/`textFrame`/`controller`/`previousTextFrame`/`previousController`), 스타일(`style`/`pendingStyle`), 레이아웃(`selectedLayouts`/`previousLayouts`/`layoutElement`/`left`/`top`/`width`/`height`/`canceled` 등), 이벤트별 상세(`layoutAddDetail`/`layoutRemoveDetail`/`framePropertyDetail`/`contextMenuDetail`/`imageDetail`/`imagePropertyDetail`/`threadChangeDetail`/`lockupDetail`/`zOrderDetail` 등).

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
| 이미지 setter (`x`/`y`/`width`/`height`/`dpi`/`url`/`zIndex`/`textWrapOffset`/`textWrapMode`/`objectFit` 등) | EditManager 이벤트 미발화 (내부 `_updateEngine()` + 텍스트 재렌더만) | `image.element.ts:602-871` (setter들), `:289-317, 360` (`_notifyTextWrapTextFrames`) |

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
| **P-4** | 세션 접근 통제 | 에이전트 주도 승인 + 세션 키(D-9)·사람 동의로 세션 바인딩. 회사 격리·감사·레이트리밋 | §8 |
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
                                         │ WS (필수, D-22)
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
  → WS `res {callId, ok, revision, historyId, inverseOps}`
  → MCP 결과 반환
```

### 5.5 저장 경로 (변경 없음)

- 사람이 저장하면 기존 `PUT /editor/page-layout/:uid/save` 가 그대로 동작한다(락 소유자 = 사람).
- 에이전트는 저장 API를 호출하지 않는다(D-4).
- 선택: `document.requestSave` 도구는 **승인 후 클라이언트가 자기 쿠키로** 기존 save 를 호출한다. 이 경우에도 서버 입장에서는 사람 세션의 저장이다.

### 5.6 전송 선택: WS (필수, D-22)

- **WS 단일 채택.** SSE+POST 대체 경로는 두지 않는다. WS가 프록시 등으로 차단되면 에이전트는 사용 불가(D-22).
- 선정 근거: 서버→클라 push + 같은 연결에서 즉시 응답 상관으로 도구 지연이 가장 낮고, 단일 인스턴스(D-12)에서는 다중 인스턴스 라우팅 부담이 없다.

#### 5.6.1 WS 도입 시 확인 사항

- Express 5.1 이므로 `app.listen()` 이 반환하는 `http.Server` 에 `upgrade` 핸들러를 붙일 수 있다(**확인됨**). 단 현재 `app.ts:96` 은 `app.listen(PORT, cb)` 의 반환값을 버리고 있으므로, `const server = app.listen(...)` 으로 받아 `server.on('upgrade', ...)` 를 붙이도록 수정해야 한다.
  근거: `apps/api/package.json:31` (`express ^5.1.0`), `apps/api/src/app.ts:96`
- **Vite dev 프록시에 `ws: true` 가 없다.** 현재 프록시는 `/api` → `localhost:3000` rewrite만 한다.
  근거: `apps/layout-ui/vite.config.ts:133-139` → `ws: true` 추가 필요
- 핸드셰이크 쿠키: 동일 origin(`localhost`)이므로 기존 HttpOnly 쿠키가 자동 동봉된다. 업그레이드 핸들러에서 `authenticate` 로직을 재사용한다.
- 하트비트(ping/pong)와 유휴 타임아웃을 둔다.
- **재연결 백오프**: 끊기면 지수 백오프 + 지터로 재연결(`min(1s × 2^n, 30s) + jitter(0~0.5s)`). 고정 짧은 간격 무한 재시도 금지(부하·로그 스팸 방지). 재연결 시 `hello`에 마지막 `revision`을 담아 재개(§5.7), 세션 키(D-9)는 클라이언트 메모리에 유지되므로 재인증만 필요.

### 5.7 라이브 세션 프로토콜 (v0)

```jsonc
// ── 클라 → 서버
{"t":"hello","layoutUid":"...","revision":128,"summary":{
   "pages":[{"id":"p1","pageNumber":1,"w":350,"h":540,"frames":[
      {"id":"f1","type":"text-frame","role":"group-article","x":0,"y":0,"w":70,"h":540,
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
- 다중 에이전트: **개수 제한 없음**(D-9). 동시 쓰기는 **낙관적 동시성**(D-21)으로 처리한다 — 서버는 op 큐를 두지 않고, 클라이언트 단일 처리(WS 도착 순)가 자연 직렬화를 제공. `baseRevision` 불일치 시 `STALE_REVISION`(현재 revision 포함) 거부 → 에이전트 재조회 후 재시도. 네트워크 재시도(`idempotencyKey`)와 상태 재베이스(`baseRevision`)는 구분. 경합이 심해지면 실질적으로 소수 에이전트 유지 권장.

### 5.9 다중 인스턴스

- 소켓은 특정 인스턴스에 붙는다. MCP 호출이 다른 인스턴스로 가면 세션을 찾지 못한다.
- P0: **단일 인스턴스 전제**로 구현하고, `LiveSessionHub` 를 인터페이스로 분리한다.
- 확장 시: (a) `layoutUid` 기반 sticky routing(로드밸런서), 또는 (b) pub/sub(Redis). 현재 저장소에 Redis 없음 → 도입은 별도 결정.

---

## 6. MCP 표면 설계

### 6.1 전송·세션

- 전송: **Streamable HTTP** (`POST /mcp`), 필요 시 SSE 스트림. 로컬 개발용 stdio는 선택.
- 엔드포인트는 `apps/api/src/app.ts` 에 `/mcp` 로 마운트하되, **전용 미들웨어 체인**을 붙인다.
  - `express.json()` 은 공용 파이프라인에서 이미 적용된다(`app.ts:26`). v1.x SDK의 `handleRequest(req, res, body)` 는 3번째 인자로 **이미 파싱된 body를 받으므로** `req.body` 를 그대로 전달한다(D-13). 재파싱 없음
  - `decimalJsonMiddleware`(`app.ts:29`)는 `res.json` 만 감싼다. SSE 쓰기에는 영향 없음. JSON 응답 모드를 쓰면 `/mcp` 만 래퍼에서 제외하는 것을 검토한다.
- MCP 세션 1개 = (agentId, companyUid, layoutUid, liveSessionId) 에 바인딩.

### 6.2 도구 목록

| 도구 | 종류 | 힌트 | 설명 |
|---|---|---|---|
| `layout.session.info` | read | `readOnlyHint` | layoutUid, revision, 페이지 수, 활성 페이지, 락 소유자, 모드 |
| `layout.layouts.list` | read | `readOnlyHint` | 위임 사용자가 현재 lock 중인 지면 목록(라이브 세션 후보, D-19) |
| `layout.fonts.list` | read | `readOnlyHint` | 활성 폰트 자원 — code 읽기 계약(isUse 필터), D-29 |
| `layout.colors.list` | read | `readOnlyHint` | 활성 색상 자원(등록 CMYK명) — D-29 |
| `layout.styles.list` | read | `readOnlyHint` | 활성 텍스트 스타일 프리셋(엔진 즉시값) — D-29 |
| `layout.units.get` | read | `readOnlyHint` | 회사 크기 단위 설정(미설정 시 defaults 폴백) — D-29 |
| `layout.sessions.list` | read | `readOnlyHint` | 이 에이전트가 **페어링된** 세션 목록(재연결용). 타 에이전트·미페어링 세션 노출 금지 |
| `layout.document.summary` | read | `readOnlyHint` | 페이지·프레임 트리 요약(텍스트 미리보기 N자). 면머리(`role: header`)·광고(`role: ad`) 프레임 명시 (D-23) |
| `layout.frame.get` | read | `readOnlyHint` | 프레임 1개 상세 |
| `layout.page.get` | read | `readOnlyHint` | 페이지 1개 geometry(크기·여백·단·gap·pageNumber) + 하위 프레임(role 분류) (D-23) |
| `layout.text.get` | read | `readOnlyHint` | 텍스트 전체 컨텐츠 모델(텍스트+run별 스타일) + 글자 배치(mm 좌표·라인·컬럼) + 오버플로 정보 (D-23). D-11 재구성의 입력 |
| `layout.image.get` | read | `readOnlyHint` | 이미지 1개(URL/base64 + geometry·`textWrapMode`/`textWrapOffset`·`objectFit`·`displayRect`) — 오버랩 판단용 (D-23) |
| `layout.image.setProps` | write | — | `{id, x?, y?, width?, height?, dpi?, url?, zIndex?, textWrapMode?, textWrapOffset?, objectFit?}` — 이미지 표시영역/해상도/URL/회피/object-fit 편집 (D-28) |
| `layout.table.get` | read | `readOnlyHint` | 테이블 구조(행·셀·colspan/rowspan·보더·셀 콘텐츠) (D-24) |
| `layout.thread.get` | read | `readOnlyHint` | 스레딩 체인(stories·프레임 링크·오버셋) (D-24) |
| `layout.frame.move` | write | — | `{id, left, top}` |
| `layout.frame.resize` | write | — | `{id, width, height}` |
| `layout.frame.setProps` | write | — | `role`, `visible`, `lock`, `zIndex`, `rotation`, `backgroundColor`, `backgroundOpacity`, `border*Width`, `padding*` 등 |
| `layout.frame.reorder` | write | — | `{frameIds[], parentId, anchor}` — id 기반 z 재정렬 (`reorderLayoutsToPosition`) |
| `layout.frame.crossPage` | write | — | `{frameIds[], crossPageCount?, ...}` — 면 걸침 (`applyCrossPageSpan`) |
| `layout.page.setProps` | write | — | `{id, width?, height?, paddingTop/Right/Bottom/Left?, columns, gap, pageStart?, spreadPages?}` — 페이지 속성 수정 (D-23) |
| `layout.frame.create` | write | — | `{parentId, type, rect, ...}` |
| `layout.frame.delete` | write | `destructiveHint` | 승인 필수 |
| `layout.text.replace` | write | — | `{frameId, content}` — 재구성된 전체 컨텐츠 주입 (D-11) |
| `layout.text.style` | write | — | `{frameId, content}` — 재구성된 전체 컨텐츠 주입 (D-11) |
| `layout.thread.link` | write | — | `{frameIds}` |
| `layout.thread.unlink` | write | — | `{frameIds}` — 스레드 해제 (D-24) |
| `layout.thread.split` | write | — | `{frameId, offset?}` — 스레드 분할 (D-24) |
| `layout.lockup.create` | write | — | `{frameIds}` |
| `layout.lockup.disband` | write | — | `{frameIds}` — 묶음 해제 (D-24) |
| `layout.table.edit` | write | — | `{id, op}` — 셀 병합/분할·행/열 삽입/삭제 (D-24) |
| `layout.batch.apply` | write | — | `{ops[], atomic:true}` |
| `layout.undo` | write | — | `{historyId?}` — 최상단 히스토리가 자신의 것일 때만 승인 (D-17) |
| `layout.document.requestSave` | write | `destructiveHint` | **보류 (D-28)** — 저장은 사람만 수행(D-4) |
| `layout.proposal.status` | read | `readOnlyHint` | 해당 없음 — 승인은 동기 Y/N 처리 |

> **D-24 완전 미러**: 위 도구 목록은 초기 예시이며, 에이전트는 편집 영역이 수행 가능한 **모든 읽기·쓰기를 id 기반 op로** 수행할 수 있어야 한다(테이블·스레딩·잠금·z-순서·표시/숨김·회전·면 걸침 등 포함). 편집기 기능이 추가될 때마다 대응 도구를 함께 추가한다.

> **D-11 재구성 라운드트립**: 에이전트는 `layout.text.get` 으로 **스타일이 포함된 전체 컨텐츠 모델**을 읽고, 이를 재구성한 뒤 `layout.text.replace` / `layout.text.style` 로 프레임 id에 통째로 주입한다. 따라서 `text.get` 은 단순 문자열이 아니라 **run별 스타일(글꼴·크기·색 등)까지 포함**한 구조를 반환해야 한다.

> **D-28 구현 노트**:
> - `thread.link`/`unlink`/`split` 의 id는 컨테이너 프레임이 아니라 **문단(`x-layout-text-frame`) id** 다.
> - `table.edit` 의 행/열 삽입·삭제는 엔진의 선택 기반 API 대신 **`TableData` id 키 재작성**으로 구현한다(열에는 id가 없음). 병합/해제는 셀 id→좌표로 수행한다.
> - `frame.create` 는 `createdIds` 를 응답에 포함해 후속 op가 새 id를 사용할 수 있게 한다.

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
  "historyId": "h-...",
  "inverseOps": [{ "op": "frame.move", "id": "frame-a", "left": 12, "top": 40 }]
}
```

### 6.4 resources / prompts

- resources: `layout://session/{layoutUid}/summary`, `.../page/{pageId}`, `.../frame/{frameId}`
- resources(하위 호환 미러, D-25): `layout://docs/data-model`, `layout://docs/editing-guide`, `layout://docs/field-reference` — 본체 SKILL은 `skills/publix-layout/`으로 에이전트 호스트에 별도 설치하며, MCP 리소스는 동일 `skills/publix-layout/references/*.md`를 호환용으로 미러링한다
- prompts: "오버셋 정리", "기사 텍스트 맞춤", "프레임 정렬 점검" — 정형 절차를 에이전트에 제공

### 6.5 승인 모델

| 모드 | 동작 | 허용 도구 |
|---|---|---|
| `suggest` | `proposal` 을 보내고 layout-ui 승인 후 적용. undo는 사람 행위로 남김 | 전체 |
| `apply` (기본, D-10) | 즉시 적용. undo 라벨 `AI: <intent>` | 비파괴 |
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
AGENT_SCOPE_MISMATCH, AGENT_DISABLED, RATE_LIMITED,
UNDO_NOT_OWNED, OP_INVALID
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
  historyId: string;          // 해당 pushSnapshot 항목 id (undo 참조용, D-17)
  appliedOps: number;
  inverseOps: LayoutOp[];     // 감사·추적용 (롤백은 클라 히스토리 D-17)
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
| `text.style` | 텍스트 블록 전체 재구성 후 `textFrame.content`/`data` 주입 (D-11) | `notifyTextChange` |

### 7.3 id 규칙

- 모든 op는 id 필수. id가 없거나 존재하지 않으면 `OP_INVALID`.
- id는 저장본에 있으면 보존된다. 앱이 로드 시 `ensureIdsDeep` 으로 채운다.
  근거: `apps/layout-ui/src/components/editor/layout-editor-utils.ts:390` (`export const ensureIdsDeep`), 사용처 `layout-editor.tsx:219, 376`
- 페이지 식별은 `id` 우선, 없으면 `pageNumber`.
- **선택 기반 API 직접 호출 금지** (§3.3.3).

### 7.4 이벤트 미발화 변경 보정표

| op | 필요한 보정 |
|---|---|
| geometry 변경 | `pushSnapshot()` 1회 |
| `appendChildData` / `removeChildData` | `pushSnapshot()` 1회 |
| `textFrame.content` 변경 | `editManager.notifyTextChange(textFrame)` |
| `document.data` 전체 교체 | `pushSnapshot(preloaded)` + 선택/포커스 복원 정책 필요 |
| 이미지 속성 | `pushSnapshot()` 1회 (이미지 setter는 EditManager 이벤트 미발화, §3.3.4 확인) |

### 7.5 undo 1건 규칙

```ts
beginMutationBatch();
try {
  for (const op of ops) applyOp(op);
} finally {
  endMutationBatch();
}
pushSnapshot();   // 라벨 "AI: <intent>" + actor 구분자
```

- 각 스냅샷에 **actor 구분자**를 기록한다(D-16): `user` vs `agent:<keyId>`. 당장은 미사용, 추후 디버깅·확장용으로 예약.
- `useEditorHistory` 의 `isRestoringRef` 가 켜져 있는 동안에는 op를 거부한다(undo 재적용 중 원격 op 금지).
- 한 MCP 호출이 여러 op를 담아도 push는 1회.

### 7.6 텍스트/IME 규칙

- 사람이 편집 중인 텍스트 프레임(`focusedTextFrame`)에 대한 `text.replace` 는 거부(`TEXT_FOCUSED`)하거나, `applyExternalContent` 계열 경로로만 적용한다.
- 조합(IME) 중 변경은 커서·조합 상태를 깨뜨릴 수 있으므로 금지.

### 7.7 전체 교체(`document.data`) 규칙

- 기본 금지. 예외: `batch.apply` 의 대량 구조 변경 + 사람 승인.
- 전체 교체는 id 기반 reconcile 이므로 id가 유지되면 참조는 살아남는다. 단 선택/포커스/스크롤은 복원 정책이 필요하다.
- 전체 교체를 op로 표현할 수 없을 때만 사용하고, 항상 `inverseOps` 로 이전 `DocumentData` 발췌를 보관한다.

### 7.8 에이전트 undo (D-17)

- 에이전트는 MCP로 undo를 요청(`layout.undo`)할 수 있고, 클라이언트는 **최상단 undo 항목의 actor(D-16)가 그 에이전트인지** 확인 후 승인한다. 사람·타 에이전트 편집이 최상단이면 거부(`UNDO_NOT_OWNED`).
- 에이전트의 적용 응답에는 **`historyId`**(해당 `pushSnapshot` 항목 id)를 반환해, 에이전트가 자신의 편집을 추적하고 undo 판단에 활용한다.
- `historyId` 생략 시 최상단을 대상으로 하며, 소유권 검사는 항상 최상단 기준이다.
- **사람 undo는 무제한**(D-20): `Ctrl+Z` 는 actor 무관하게 최상단부터 LIFO로 되돌린다(에이전트 편집도 되돌려진다). undo UI는 D-16 actor 라벨(`AI: <intent>`)로 무엇을 되돌리는지 표시한다. → 사람=문서 소유자, 에이전트=게스트의 비대칭.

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
- **발급·관리 위치(D-26)**: access/secret 키의 발급·폐기는 **사용자 관리 화면**(`UserInfo` 관리)에서 수행한다. 별도 에이전트 관리 화면은 두지 않는다.

### 8.2 토큰 교환

```
POST /agent/token
Headers:
  X-Agent-Key-Id: <keyId>
  X-Agent-Secret: <발급 시 1회 노출된 secret>
  X-Agent-Timestamp: <unix seconds>
  X-Agent-Nonce: <random, 8자 이상>
```

> **초안의 HMAC 서명 방식은 폐기됨(D-27).** 서버는 bcrypt 해시만 보관하므로 `X-Agent-Signature` 를 재계산할 수 없다. 비밀은 TLS 구간에서 1회 제출하고 bcrypt 로 비교한다.

검증 순서 (구현: `agent-token.service.ts`):

1. `keyId` 존재 / `isUse` / `expiresAt` 확인
2. 타임스탬프 허용 오차(±300초) 확인
3. `bcrypt.compare(secret, secretHash)`
4. nonce 1회성 (인메모리 TTL 5분)
5. `jose` 로 단기 Bearer JWT 발급 (HS256, 기본 900초)

응답: 단기 Bearer JWT(5~15분)

```jsonc
{ "token": "...", "expiresIn": 900,
  "claims": { "sub": "agent:<uid>", "companyUid": "...", "userUid": "...",
              "scope": ["layout:read","layout:write"] } }
```

- 이후 MCP 요청은 `Authorization: Bearer <token>`.
- access/secret을 매 요청에 직접 쓰지 않는다.
- nonce 재사용 방지(단일 인스턴스: 인메모리 TTL 캐시, 다중: Redis).

### 8.3 세션 페어링 (필수, D-9)

에이전트 주도 승인 + 메모리 세션 키 방식. (초안의 "편집기에서 6자리 코드를 먼저 발급" 방식은 **대체됨**)

0. 에이전트가 `layout.layouts.list` 로 위임 사용자가 현재 lock 중인 지면을 조회해 대상 layoutUid를 선택한다 (D-19).
1. 에이전트가 `layout.session.attach({ layoutUid })` 로 접속을 시도한다.
2. MCP-API가 해당 라이브 세션의 클라이언트에 접속 승인 요청을 전달 → layout-ui에 Y/N + **접근 범위(scope) 지정** UI 표시 (D-15).
3. 사용자가 승인하면 **클라이언트가 세션 키를 발급**하고, 서버(MCP-API)를 경유해 에이전트에 전달한다. 에이전트와 클라이언트가 각자 메모리에 보관한다. 키에는 승인 시 정한 **범위(scope)** 가 바인딩된다.
4. 에이전트는 이후 MCP 요청에 세션 키를 포함하고, **클라이언트가 키와 범위를 검증**해 실제 처리 여부를 판단한다.
5. 키는 **메모리상에만 존재**하며, 클라이언트가 지면을 닫으면(세션 종료) 소멸한다.

**범위(scope, D-15)**: 사용자가 승인 시점에 정한 범위(예: 지면 전체 / 특정 페이지 / 특정 프레임)가 세션 키에 바인딩된다. 클라이언트는 도구 호출의 대상 id가 범위 내인지 검증하고, 범위 밖이면 거부한다(`OP_NOT_ALLOWED`).

**왜 필요한가**: API 키가 회사 단위이므로, 페어링이 없으면 임의의 열린 편집 세션에 붙을 수 있다.

**자격증명 3계층 구분** (혼동 주의):

| 계층 | 주체 | 수명 | 발급/검증 |
|---|---|---|---|
| `AgentCredential` (keyId/secretHash) | 에이전트 → `/agent/token` | 장기(회사 단위) | §8.1~8.2, 서버가 검증 |
| Bearer JWT (단기) | 에이전트 → `/mcp` 요청 | 5~15분 | 서버가 검증 |
| **세션 키** (본 절) | 특정 라이브 세션 접근 | 메모리 only, 지면 닫으면 소멸 | **클라이언트 발급·검증** (서버는 전달만) |

세션 키는 `AgentCredential`/JWT와 별개이며, "어느 열린 세션에 붙을 수 있는가"를 통제한다.

### 8.4 회사 격리

- 기존 규칙 그대로: 서비스 계층 `where companyUid` + `assert*Ownership`.
  근거: `apps/api/ARCHITECTURE.md:169-180`
- 에이전트 토큰의 `companyUid` 와 세션의 `companyUid` 가 다르면 `AGENT_SCOPE_MISMATCH`.
- `/mcp` 는 `/system` 예외(URL 파라미터 기반)를 따르지 않는다.

### 8.5 레이트리밋·재전송

- 현재 없음 → 신규. 도구별/에이전트별 토큰 버킷.
- `idempotencyKey` 로 재시도 안전. 같은 키 + 다른 payload → `IDEMPOTENCY_CONFLICT`.

### 8.6 감사로그 (마스킹 정책 D-14)

- 모든 도구 호출을 기록: `actor=agent:<id>`, `companyUid`, `layoutUid`, `tool`, `intent`, `targetIds`, `baseRevision`, `appliedRevision`, `inverseOps`, `result`, `durationMs`.
- 기존 `docs/audit-log.md` 규약을 따른다. 대용량 데이터(`documentData`, 바이너리)는 §11 규약대로 제외.
- **자격증명(①)**: `access/secret/session key`, Bearer JWT, `nonce`, `signature` 는 **어떤 필드에도 기록하지 않는다**.
- **텍스트 전문(②)**: `content`·`inverseOps` 내부 텍스트는 **미리보기 80자 + 길이만** 기록하고 전문은 저장하지 않는다.
- `inverseOps` 를 보관해야 롤백·추적이 가능하다. 단 텍스트 전문은 미리보기로 대체되며, 즉시 undo는 클라이언트 히스토리(전문 메모리 보유)가 담당한다.

**enum 매핑(D-18)** — 기존 `audit-log.md` 의 `LogModule`/`LogAction` 에 추가:

| 이벤트 | LogModule | LogAction | 비고 |
|---|---|---|---|
| 페어링 승인(attach) | `AGENT` | `AI_SESSION_ATTACH` | scope 기록 |
| 세션 종료(detach) | `AGENT` | `AI_SESSION_DETACH` | — |
| 쓰기 도구 1회 (move/resize/setProps/text.replace/text.style/thread.link/lockup.create/batch.apply/create/delete 등) | `AGENT` | `AI_EDIT` | metadata: `tool`·`intent`·`baseRevision`·`appliedRevision`·`historyId`·`targetIds`·`textPreview` |
| 에이전트 undo | `AGENT` | `AI_UNDO` | `historyId` 기록 |
| 읽기 도구 (frame.get/page.get/summary) | — | — | 로깅 안 함 (기존 "읽기 로깅 안 함" 규약) |

- actor: `userUid` = 위임 사용자(`AgentCredential.userUid`), 에이전트 식별은 `metadata.agentUid`/`agentKeyId` 로 구분.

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
| `apps/api/src/modules/agent/agent-credential.{service,route,controller}.ts` | 토큰 교환(`/agent/token`) + `AgentCredential` 서비스. **CRUD는 사용자 관리 모듈에서 노출(D-26)** | 신규 |
| `apps/api/src/modules/agent/agent-auth.middleware.ts` | Bearer 검증 → `req.agent` | 신규 |
| `apps/api/src/modules/editor/page-layout/live-session.gateway.ts` | WS 허브, `req/res` 상관, revision | 신규 |
| `apps/api/src/modules/editor/page-layout/agent-session.{service,route,controller}.ts` | 페어링 릴레이(에이전트↔클라이언트 승인 중계, D-9) — 필요 시 MCP 도구 핸들러로 흡수 | 신규 |
| `packages/dto/src/agent/*.schema.ts` | 도구 입출력 Zod 스키마 (서버·클라 공유) | 신규 |
| `packages/core/src/lib/error-codes.ts` | 신규 오류 코드 + 한국어 메시지 | 수정 |
| `packages/db/prisma/schema.prisma` | `AgentCredential` + `LogModule`/`LogAction` enum 추가(`AGENT`·`AI_*`) | 수정 |
| `docs/audit-log.md` | enum·엔티티 매핑표에 AGENT 모듈·AI_* 액션 반영 | 수정 |
| `docs/db-schema.md` | 스키마 문서 동기화 | 수정 |
| `skills/publix-layout/{SKILL.md,references/*.md}` | 에이전트 별도 설치용 표준 SKILL 패키지(데이터 구조·편집 방법·필드 의미, D-25) — MCP `layout://docs/*` 호환 미러의 단일 진실 소스 | 신규 |
| `docs/layout-agent-skill.md` | SKILL 패키지 설치 안내 문서(중복 본문 제거, `skills/publix-layout/` 포인터) | 수정 |
| `apps/layout-ui/src/lib/live-session-client.ts` | WS 접속/재연결, `req` 처리, summary 유지 | 신규 |
| `apps/layout-ui/src/lib/editor-commands.ts` | op → 엔진 API, 이벤트 보정, undo 1건 | 신규 |
| `apps/layout-ui/src/components/editor/agent-activity-panel.tsx` | 페어링 승인 UI(Y/N + scope 지정, D-9/D-15), 파괴 op 승인/거절(D-8), 도구 로그 | 신규 |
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
| 클라 | `live-session-client` + `editor-commands`, 승인 패널(페어링 Y/N + scope 지정(D-9/D-15), 파괴 op 승인(D-8)). 기본 모드는 `apply`(D-10) |
| 도구 | `layouts.list`(D-19), `session.info`, `document.summary`, `frame.get`, `text.get`(D-11 라운드트립 전제), `frame.move`, `frame.setProps`, `text.replace` |
| 인증 | 임시 정적 토큰 (개발 전용) |
| 완료 기준 | ① 에이전트가 미저장 편집 내용을 읽는다 ② op 적용 후 undo 1회로 원복된다 ③ 사람 편집과 충돌 시 `STALE_REVISION` 이 반환된다 |

### P1 — 서버화

| 항목 | 내용 |
|---|---|
| 목표 | 실제 에이전트가 안전하게 붙을 수 있는 경로 |
| 작업 | `AgentCredential` + 토큰 교환 + 페어링 + 감사 + 레이트리밋 + idempotency |
| 도구 | `frame.create`/`delete`, `page.get`/`setProps`, `text.style`, `image.get`, `table.get`/`edit`, `thread.get`/`link`/`unlink`/`split`, `lockup.create`/`disband`, `batch.apply`, `undo`, `proposal.status`, `sessions.list`, `document.requestSave` |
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
| 감사로그 보존 기간(Q-7 유보분) | 로그 보존 정책 수립 시 |

---

## 12. 열린 질문

| ID | 질문 | 필요한 결정 | 상태 |
|---|---|---|---|
| Q-1 | 에이전트 1개만 붙는가, 여러 개인가? | 동시성 모델(리스 1개 vs op 큐) | **해결** → D-9. 개수 무제한. 동시성 상세는 D-21(낙관적 동시성, 클라 단일 직렬화) |
| Q-2 | 기본 승인 모드는? | `suggest` 기본 권장 | **해결** → D-10. 기본 `apply` |
| Q-3 | 에이전트가 저장까지 해야 하는가? | D-4 재검토 여부 | **해결** → D-4 확정. 저장은 사용자의 몫, 에이전트는 편집 지원까지만 |
| Q-4 | 텍스트 스타일 op의 엔진 API | 선택 비의존 run 패치 API 존재 여부 확인 | **해결** → D-11. 전체 재구성·주입 방식, selection 미사용 |
| Q-5 | 다중 인스턴스 배포 시점 | sticky routing vs pub/sub | **해결** → D-12. 지금 단일 인스턴스, 추후 확장 시 결정 |
| Q-6 | MCP SDK 버전과 body 처리 방식 | 설치 버전 확인 | **해결** → D-13. SDK v1.x(1.32.x) 직접 의존, transport 마운트 + `req.body` 전달 |
| Q-7 | 감사로그 보존 기간·민감정보 마스킹 범위 | `docs/audit-log.md` 규약 확인 | **부분 해결** → D-14(마스킹 확정). 보존 기간은 로그 보존 정책 수립 시 함께 결정(유보) |
| Q-8 | 에이전트가 볼 수 있는 범위 | 지면 전체 vs 페이지 단위 | **해결** → D-15. 사용자가 페어링 승인 시점에 범위 결정 |
| Q-9 | 사람과 에이전트의 편집이 **단일 undo 히스토리**로 남아야 하는가 (G-6) | 단일 히스토리 통합 vs 분리·라벨 구분만 | **해결** → D-16. 단일 히스토리 + actor 구분자(사용자/에이전트 keyId) |
| Q-10 | 에이전트 편집의 **감사·롤백**을 어디까지 의무화하는가 (G-8) | `inverseOps` 롤백 API 제공 여부, 감사 보존 정책(Q-7과 연계) | **해결** → D-17. 클라이언트 undo + 소유권 검사 + `historyId` 반환 |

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
| R-9 | WS 프록시 차단 | 에이전트 사용 불가 | WS 필수(D-22). dev는 Vite `ws:true`로, 운영은 프록시/LB 설정으로 해결. 불가 시 에이전트 미지원 |
| R-10 | MCP SDK 전이 의존에 기대 | 빌드 깨짐 | 직접 의존성 추가(D-13) |
| R-11 | 감사로그에 기사 전문 노출 | 정보 유출 | args 마스킹·미리보기 길이 제한(D-14) |
| R-12 | 전체 교체로 선택/포커스 소실 | UX 저하 | §7.7 예외 제한 + 복원 정책 |
| R-13 | 선택 기반 편집 API의 id 기반 동등물 부재 | D-24(완전 미러) 미달성 | MVP는 id 기반 API가 이미 있는 op만 구현하고, 선택 기반 op(§3.3.3)는 엔진 확장 승인(D-7 재검토) 후 단계적으로 채움. SKILL(D-25)에 미지원 op 명시 |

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
| 이미지 setter(무이벤트) | `packages/layout-element/src/components/layout/image.element.ts:602-871` |
| `ensureIdsDeep` | `apps/layout-ui/src/components/editor/layout-editor-utils.ts:390` |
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
| 전송 | WS 신설 | WS 신설 | WS + doc 동기화 | 없음 |
| 충돌 | revision 전제조건 | 동일 | 사본-실물 충돌 | 락 이전 필요 |
| undo | 호스트 스냅샷 1건 | 동일 | 동일 | 사람 재편집 |
| 구현량 | 중 | 중 | 큼 | 매우 작음 |
| 적합 | 요구(G-1~G-8) | A와 동일하되 프로세스 분리 | 서버 검증 강화 | 야간 배치 |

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
| 0.2 | 2026-11-16 | G-6/G-8(`[제안]`)을 정식 열린 질문 Q-9/Q-10으로 추가 등록 |
| 0.3 | 2026-11-16 | Q-1 해결 → D-9(에이전트 주도 승인 + 메모리 세션 키). §8.3 재작성, §5.8 다중 에이전트 정책 갱신 |
| 0.4 | 2026-11-16 | 세션 키 발급 주체를 서버 → **클라이언트**로 정정 (D-9, §8.3 3계층 표) |
| 0.5 | 2026-11-16 | Q-2 해결 → D-10. 기본 승인 모드 `apply` (§6.5) |
| 0.6 | 2026-11-16 | Q-3 해결 → D-4 확정(저장은 사용자, 에이전트는 편집 지원) |
| 0.7 | 2026-11-16 | Q-4 해결 → D-11. 텍스트 편집은 전체 재구성·id 주입(selection 미사용). §7.2 `text.style` 갱신 |
| 0.8 | 2026-11-16 | `layout.text.get` 이 run별 스타일 포함 전체 컨텐츠 모델을 반환해야 함을 §6.2에 명시 (D-11 라운드트립 노트, `text.style` 서명 갱신) |
| 0.9 | 2026-11-16 | Q-5 해결 → D-12. 단일 인스턴스(추후 확장 유보) |
| 0.10 | 2026-11-16 | Q-6 해결 → D-13. MCP SDK v1.x 직접 의존 + transport 마운트(`req.body` 전달). §6.1 `[미검증]` 해소, R-10 완화 갱신 |
| 0.11 | 2026-11-16 | Q-7 부분 해결 → D-14(감사로그 마스킹 정책). §8.6 재작성, R-11 갱신. 보존 기간은 유보 |
| 0.12 | 2026-11-16 | Q-8 해결 → D-15. 접근 범위는 사용자가 승인 시점에 결정(scope를 세션 키에 바인딩). §8.3 갱신 |
| 0.13 | 2026-11-16 | Q-9 해결 → D-16. 단일 undo 히스토리 + actor 구분자(사용자/에이전트 keyId). G-6 `[확정]`, §7.5 갱신 |
| 0.14 | 2026-11-16 | Q-10 해결 → D-17. 에이전트 undo는 클라이언트 히스토리 + 소유권 검사 + `historyId` 반환. G-8 `[확정]`, §7.8 신설, `layout.undo` 도구·`UNDO_NOT_OWNED`·`ApplyResult.historyId` 추가 |
| 0.15 | 2026-11-16 | B 불일치 정리(text.replace 서명·inverseOps 역할·AgentSession 제거) + A 미검증 4건 소스 검증 완료(이벤트 필드 §3.3.2·이미지 setter §3.3.4·Express upgrade §5.6.1·ensureIdsDeep §7.3). §14 근거 인덱스 보강 |
| 0.16 | 2026-11-16 | B4 해결 → D-18. 감사로그 enum 매핑(`AGENT` 모듈 + `AI_EDIT`/`AI_UNDO`/`AI_SESSION_ATTACH`/`AI_SESSION_DETACH`). §8.6 매핑표 추가, §10 동기화 대상 갱신 |
| 0.17 | 2026-11-16 | C1 해결 → D-19. 에이전트=위임 사용자, 서버 lock 정보로 세션 발견(`layout.layouts.list`). §6.2 도구 추가, §8.3 발견 단계 추가 |
| 0.18 | 2026-11-16 | C2 해결 → D-20. 사람 undo는 무제한(LIFO 전체), 에이전트 undo는 D-17 제한. §7.8 비대칭 명시 |
| 0.19 | 2026-11-16 | C3 해결 → D-21. 다중 에이전트 동시 쓰기 = 낙관적 동시성(클라 단일 직렬화, 서버 큐 없음). §5.8 갱신 |
| 0.20 | 2026-11-16 | WS 필수(D-22), SSE+POST 대체 폐기. 재연결 백오프 정책 §5.6.1 추가. G-5·용어·§5.6·§15·R-9·D-2 정합화 |
| 0.21 | 2026-11-16 | D-23 읽기 표면 확장(페이지 geometry·면머리/광고 노출·글자 배치/오버플로·이미지 제공) + `layout.page.setProps`·`layout.image.get` 도구 추가. §6.2 갱신 |
| 0.22 | 2026-11-16 | D-24 완전 편집 미러 원칙(에이전트=편집 영역 전 기능 id 기반 수행). §6.2에 테이블·스레딩 도구 및 "완전 미러" 노트 추가 |
| 0.23 | 2026-11-16 | D-25 에이전트 SKILL 제공(데이터 구조·편집 방법·필드 의미). §6.4 resources 추가, §10 skill 문서 위치 추가 |
| 0.24 | 2026-11-16 | R-13 추가(선택 기반 API의 id 기반 동등물 부재 → D-24 미달성 위험, 엔진 확장 재검토) |
| 0.25 | 2026-11-16 | 적합성 검사 기반 정합화 12건: §6.7 `OP_INVALID` 추가, §5.4·§6.3 응답에 `historyId` 반영, §4 P-4·§10 페어링 코드 잔존 정리, §11 P0/P1 도구 목록 갱신(D-19/D-23/D-24 반영), §5.7 role 예시 정정, 헤더 버전 갱신, Q-1·§1.2·§15·P3 참조 정정 |
| 0.26 | 2026-11-16 | D-26 키 발급·관리를 사용자 관리 화면에서 처리. §8.1 발급 위치 명시, §10 agent-credential 역할 분리 |
| 0.27 | 2026-11-16 | 구현 플랜 문서(`docs/layout-agent-mcp-plan.md`) 작성. §0.3 상호참조 추가 |
| 0.28 | 2026-11-16 | 구현 착수·동기화: D-27(토큰 교환 bcrypt+nonce, HMAC 폐기), §8.2 갱신. `textWrapMode` 실제값 `bounding-box` 확인(초안 `frame` 오기). P0+P1 코드 반영 |
| 0.29 | 2026-11-16 | D-28: `document.requestSave` 제외 전 기능 id 기반 지원 확정. P1 표면 확장(프레임 생성/삭제·페이지 속성·text.style·스레드·락업·테이블·batch.apply) |
| 0.30 | 2026-11-16 | 이미지 프레임 편집 추가: `layout.image.setProps`(표시영역·dpi·url·z·text-wrap·object-fit). D-28/§6.2 갱신 |
| 0.31 | 2026-11-16 | D-29: 편집 자원 읽기 도구(fonts/colors/styles/units)를 code 모듈 읽기 계약으로 추가. SKILL에 "값 지정 절차"(스타일·색상·절대 수치는 자원 기반) 명시 |
| 0.32 | 2026-11-16 | 검증 재작업 반영: 배치 가드(undo 소유권), text.get 정합, lock/header/ad 보호, 멀티 에이전트(Map), parked-page 마운트(ensureMounted), frame.setProps 확장(rotation/배경/보더/여백), frame.reorder·frame.crossPage, 감사 inverseOps/detach, D-23 overflow/displayRect 노출 |
| 0.33 | 2026-11-16 | 2차 검증 반영: ToolError가 클라이언트 에러 코드/revision 보존(INTERNAL_ERROR 회귀 제거), doc.get/apply의 flush-then-read 계약 준수(DirtyPendingError 차단), 스코프 검증을 데이터 기반으로 전환(parked 페이지에서도 읽기·쓰기 허용), `session.ping` 도입 — C-7 유지하며 sessionKey 클라이언트 왕복 검증 + 미페어링 세션 캐시드 읽기 거부, 읽기 도구 8종 `assertAgentScope` 적용, thread 도구 전 구간(preflight·apply·get) 컨테이너→텍스트프레임 id 해석, P0 쓰기 4종 forwardOps 통일(감사 inverseOps 누락 제거) + batch.apply 텍스트 미리보기, frame.setProps 서버 전달 전필드 + inverseOps border/padding, 도구 동작 테스트 4건 및 클라이언트 단위 테스트 22건 추가 |
| 0.34 | 2026-11-16 | 3차 검증(전수 대조) 결함 수정: ① 배치 원자성 — 모든 정적 검증 preflight 이동 + 실행 실패 시 사전 데이터 롤백(`element.data` 복원)·`ok:false`(§7.5의 isRestoring 가드 추가, 엔진 거부의 warnings→실패 전환, 무변경 배치 `historyId: null`·`getLastHistoryId` 폴백 제거). ② `table.edit` rowspan/colspan 점유맵 구현(엔진 `_insertRow/_deleteRow/_insertCol/_deleteCol` 계약 미러, 삽입 시 미점유 열만 빈 셀, 삭제 시 스팬 셀 엔진과 동일 축소, 범위 외 인덱스·마지막 행/열 삭제 거부) + cell.merge/unmerge/setContent 표 소속 검증. ③ role ad/header 승격 차단, 락업 멤버 단위 이동(delta 병렬 이동)·개별 resize 거부. ④ 다중 에이전트 `pairedAgents: Map<keyId>`(D-9 정합), `AI_SESSION_DETACH` 전 페어링 에이전트 루프 + `reason` 기록(audit-log.md 규약 준수). ⑤ 중첩 프레임 스코프 — `framePath` 상속 판정(D-15, 승인 프레임 하위 전체 허용). ⑥ D-23: text `layout`(overflowChars/hasOverflow/columnCount/lineCount), 이미지 id 직접 조회 `displayRect`, 표 `gridResolution`/`rowHeights`/`colWidths`, `session.info` `activePage` 실연동(상태 프레임 전파). ⑦ `layout.undo` 클라이언트 idempotency 캐시. ⑧ MCP prompts 3종 + 세션 resources 3종(ResourceTemplate `?sessionKey` 쿼리 — C-7 동일 강도 검증) + `notifications/cancelled`→`hub.cancelCorrelated` 배선(JSON-RPC id 상관). ⑨ mcp.server 도구 모듈 분리(§10 `tools/*.ts` + `tool-utils.ts`, 1248→127줄 조립점). ⑩ 감사: `appliedOps` 실 op 수 정정·frame.create textPreview 마스킹·inverseOps 전 op 보강(frame.delete 재생성 op·page.setProps 이전값·table 구조 op·thread prevId 재링크·lockup 멤버 보존, 비표현 가능 op는 명시적 warning). ⑪ `layoutOpTargetIds` DTO 단일화(3중 복제 제거)·UNIT 기본값/PROTECTED_ROLES 중복 제거·순회 로직 `document-walk.ts` 통합·`table.edit`/`batch.apply` 도구 스키마 명시화. ⑫ 승인 resolver 선행 요청 명시 거절·파괴 op 상세(ops/id) 표시·ScopePicker 초기화·관리자 키 발급 전체 사용자 드롭다운+소유자 컬럼+스코프 선택 UI. 검증: dto/api/layout-ui tsc 통과, API 41·UI 286 테스트 통과, `packages/layout-element` 무수정(C-1)·선택 기반 API 미사용(C-2) 확인 |
| 0.35 | 2026-11-16 | 4차 재검증(수정분 대조) 결함 수정: ① `insertTableColumn` 복합 rowspan+colspan 결함 — 삽입 인덱스를 **엄격히 관통하는** 셀만 colspan 성장(엔진 `_insertCol` isStart/isEnd 경계 계약 반영)하고, 성장 셀의 rowspan이 덮는 하위 행은 새 열을 흡수(absorbed)해 빈 셀 미삽입 → rowspan+colspan 동시 교차 시 행별 논리 열 수 불일치 해소. ② `notifications/cancelled` 상관키 에이전트 격리 — `${agent.keyId}:${jsonRpcId}` 네임스페이스(연결별 id 카운터 충돌 방지, 등록·취소 양측). ③ D-23 text `layout.lines` — 공개 API `TextFrameEngine.getCharRect`+`cursorLineRanges` 기반 라인별 mm rect(columnIndex/lineIndex/startOffset/endOffset/x/y/width/height), "글자 rect 비공개" 오기 주석 정정(개별 글자 조회는 의도적으로 비수출—대역폭, 재검토 조건 문서화). ④ 실행 루프 예외 경화 — 엔진 throw(예: convertPosition의 parentModel 부재)도 배치 실패+롤백으로 전환(catch→abort). ⑤ D-24 잔여 완결: `frame.setProps`에 `borderColor`/`borderStyle`(solid/dotted/dashed)/`convertPosition`(static↔absolute, 엔진 공개 메서드·parentModel 사전 가드, 다른 속성보다 먼저 적용해 목표 단위계로 해석) 추가, 신규 `text.setProps` op(id, column?, gap? — 프레임 내부 단 그리드, `TextFrameData.column/gap`·data setter·notifyTextChange 경로)로 도구 35종. ⑥ `row.insert {count>1}` 역연산 N건 row.delete 순차 기록. ⑦ SKILL 폴백에 D-29 값-소싱 규칙 포함(문서 부재 배포 방어). 검증: dto/api/layout-ui tsc 통과, API 42·UI 296 테스트 통과 |
| 0.36 | 2026-11-16 | 5차 재검증(경미 잔여) 보완: ① `frame.setProps` borderColor/borderStyle에도 `warnUnset` 적용(undefined→defined 전이의 역연산 불가 경고 — 기존 rotation/배경/보더폭/여백과 동일 규약). ② `convertPosition` 락업 멤버 사전 차단(개별 멤버 단위계 전환이 `frame.move`의 락업 단위 delta 가산을 어긋나게 하는 원인 차단 — resize 차단과 동일 패턴). ③ 테스트 실경로 보강: convertPosition happy-path+역연산(데이터 setter fixture로 parentModel 확보), 락업 가드 2종(resize·convertPosition — `DocumentData.lockups` 주입으로 실제 `getLockupOfFrame` 경로), D-23 `lines` **실좌표 단언**(`PageEngine.create()+layout()`으로 laid-out `TextFrameEngine` 구성, getCharRect 실측값 검증; `buildTextLayoutFacts`를 엔진 주입 시그니처로 분리해 DOM 렌더링 없이 단위 검증). jsdom 한계 확정: ppm 측정이 실제 렌더링 컨텍스트를 요구해 DOM 요소 경로의 엔진 부착은 e2e 영역. 검증: UI 301(+5)·API 42 테스트 통과, tsc 전부 클린 |
| 0.37 | 2026-11-16 | D-25 스킬 패키징 전환: ① 표준 별도 설치형 Agent Skill 패키지 `skills/publix-layout/`(`SKILL.md` YAML frontmatter + `references/{data-model,editing-guide,field-reference}.md`) 신설 — MCP 로딩 시 주입이 아니라 에이전트 호스트에 직접 설치하는 구조로 정립. ② `layout-skill.content.ts`가 `skills/publix-layout/references/*.md`를 단일 진실 소스(SSOT)로 직접 읽도록 재구성(`LAYOUT_SKILL_DIR` 및 패키지 배포용 내장 요약 폴백 유지)하고, MCP `layout://docs/*` 3종 리소스는 기존 클라이언트 하위 호환 미러로 유지. ③ `docs/layout-agent-skill.md`는 본문 중복 없이 `skills/publix-layout/` 설치 안내 포인터로 정리 |
