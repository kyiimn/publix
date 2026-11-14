# 프레임 트리 패널 — 구현 명세 (Implementation-Ready Spec)

> **대상**: `apps/layout-ui` 지면편집(`LayoutEditor`) 우측 사이드바 신규 탭 "프레임"
> **상태**: 설계 확정 · **엔진 확장(§10) 승인 완료 (2026-11-14)** · 구현 착수 가능
> **독자**: 이 문서만 읽고 구현을 시작하는 에이전트. **본 문서의 결정은 전부 확정이며 재협상하지 않는다.**
> 명세와 실코드가 충돌하면: 실코드의 사소한 네이밍/위치는 실코드를 따르고, 본 문서의 계약(동작·제약·API)은 문서가 이긴다.

---

## 0. 시작 전 필수 읽기 (그린필드 온보딩)

### 0.1 규칙 먼저 로드

1. 루트 `AGENTS.md` + `RULES.md` — 특히 `#code-standards`(arrow-first·type-first·`@param`/`@returns` JSDoc), `#barrels`, `#ui`, `#z-index`
2. `packages/layout-element/AGENTS.md` — **엔진 패키지 수정(§10 P2) 시에만**: "Required Documentation Loading"의 Frame lockup 행 + "Engine-First Principle"
3. 한국어 UI 문화권 — 모든 사용자 문구는 한국어

### 0.2 구현 전 반드시 읽을 기존 파일 (패턴·스타일 원천)

| 파일 | 읽는 이유 |
|---|---|
| `apps/layout-ui/src/components/editor/pane/editor-sidebar.tsx` | 탭 구조·props·폭 상수·getFilters — 수정 대상 |
| `apps/layout-ui/src/components/editor/pane/page-pane.tsx` | 패널 레이아웃(`flex h-full flex-col` + 스크롤), 선택 하이라이트 + 자동 스크롤 관례 |
| `apps/layout-ui/src/components/editor/pane/place-gun-panel.tsx` | 아이콘·배지·호버 액션·포인터 드래그 리스트 관례 |
| `apps/layout-ui/src/components/editor/layout-editor.tsx` | `pagePane` props 조립 지점(usePageFocus 소비) — `frameTreePane`도 같은 자리에서 조립 |
| `apps/layout-ui/src/lib/editor-metadata.ts` | `SidebarTab` union·`EditorMetadata` 영속화 |
| `apps/layout-ui/src/hooks/editor/use-page-focus.ts` | `activePageId`/`activePageNumber` 원천 |
| `apps/layout-ui/src/contexts/edit-manager-context.tsx` | `useEditManagerContext()` — 39줄, 전체 API가 `EditManager \| null` 하나 |
| `apps/layout-ui/src/hooks/editor/use-editor-clipboard.ts` | `handleDeleteSelectedLayouts` — 삭제 명령 재사용 대상 |
| `packages/layout-element/docs/ENGINE.md` §14·§15 | 걸침·lockup 계약 (P2 시 전체, P0–P1은 §15.4·§15.6.5만) |
| `packages/layout-element/docs/EDITING_EVENTS.md` §19·§20 | `lockupChange`·`zOrderChange` payload |

**P2(엔진 확장) 담당 시 추가**:
`packages/layout-element/src/engine/z-order.ts`(정책 원천), `src/types/edit/layout.type.ts`(`ZIndexOrder`), `src/edit/edit-manager.ts`(`reorderSelectedLayouts` 구현 패턴), `packages/layout-element/docs/API.md` "Frame Lockup API".

### 0.3 검증 커맨드 (변경 후 매번)

```bash
# apps/layout-ui (P0·P1·P2 호스트)
cd apps/layout-ui && pnpm tsc --noEmit
cd apps/layout-ui && pnpm vitest run src/components/editor/pane/frame-tree-model.test.ts

# packages/layout-element (P2 엔진)
cd packages/layout-element && pnpm tsc --noEmit
cd packages/layout-element && pnpm vitest run
cd packages/layout-element && npx tsx scripts/verify-engine-node.mjs
cd packages/layout-element && npx tsx scripts/verify-engine-dom-free.mjs
cd packages/layout-element && npx tsx scripts/verify-lockup.mjs
```

> **커밋 금지** — 사용자가 명시적으로 요청한 경우에만. **빌드 금지** — `pnpm build`/`--filter layout-element build`는 사용자 승인 필요(§10.7).

---

## 1. 요구사항 (확정)

| # | 요구사항 |
|---|---|
| R1 | 우측 사이드바 신규 탭 "프레임" |
| R2 | **현재 포커스된 면(page)만** 표시 |
| R3 | 모든 객체를 프레임 단위로 표시, 텍스트/표/이미지/빈 프레임은 **아이콘** 판별 |
| R4 | lockup 멤버는 **lockup 계층 노드** 하위에 표시 |
| R5 | 면 걸침: **소유면·상대면 각각** 트리에 표시 |
| R6 | 이동/정렬/삽입/삭제/페이지넘김/걸침 전환과 **실시간 연동** |
| R7 | 접힌 노드의 하위 변경 시 **플래시 효과** (Chrome DevTools Elements 스타일) |
| R8 | 트리↔캔버스 **양방향 선택** |
| R9 | 행 **삭제** (기존 호스트 명령 재사용) |
| R10 | 같은 계층 내 **DnD z 정렬** (엔진 확장 API — 승인 완료) |
| R11 | visible/invisible — **구현 완료** (`packages/layout-element/docs/ENGINE.md` §16 · `packages/layout-element/docs/EDITING_LAYOUT.md` §15). 눈 토글은 행 렌더에 포함 |

---

## 2. 확정 결정 요약 (재검토 금지)

| 결정 | 값 | 근거 |
|---|---|---|
| 표시 범위 | 포커스 면 1개 (`activePageId`) | R2 |
| 형제 정렬 | `renderZ` **내림차순** = 화면 앞순서가 목록 위 (InDesign 관례) | R10 대칭 |
| renderZ 공식 | `ad→91000`, `header→91001`, 그 외 `(zIndex ?? 0)+1` — 엔진 D-12 계약의 표시 전용 미러 | `ENGINE.md` §14.8 |
| lockup 표시 | 같은 부모의 유닛 목록에서 **1개 계층 노드**(멤버는 `memberIds` 순) | `ENGINE.md` §15.6.5·I4 |
| 걸침 소유면 | 페이지 직속 자식 + `→N면` 배지 (중첩 프레임의 crossPage는 D5 소거 규칙상 배지 미표시) | `ENGINE.md` §14.2 |
| 걸침 상대면 | `PageEngine.crossPageInbound` 중 `ownerPageNumber ≠ 현재면` 엔트리 → `span-inbound` 루트 행 | `ENGINE.md` §14.2 레지스트리 |
| 동기화 단일 경로 | 구조 변경은 **`pageData` prop**(LayoutEditor가 mutation·undo/redo마다 갱신) → 모델 재파생. 선택만 `layoutSelectionChange` 별도 구독 | layout-editor `scheduleDataSync`·`syncPageDataFromElement` 실코드 |
| 선택 API | 단일 `selectLayoutExclusive`, 복수 `selectLayout([...])`, lockup `selectLockup(uid, additive)` | EditManager 공개 API (`_multiSelect`는 캔버스 핸들러 소유 — 직접 변경 불가) |
| 삭제 | 기존 `clipboard.handleDeleteSelectedLayouts()` 재사용 (prop 주입) | raw DOM 금지 + undo 포함 |
| DnD 정렬 | 엔진 신규 `EditManager.reorderLayoutsToPosition` (§10) — 호스트 z 계산 금지 | `RULES.md#z-index` 정책 소유권 |
| 탭 게이팅 | `role`가 `'layout' \| 'template' \| 'header'`일 때만 탭 표시 | 광고 편집·뷰어는 v1 미제공 |
| 표 셀 | 잎 노드(내부 미하강) | v1 범위 |
| 트리 임포트 | 타입 `layout-element/react`(앱 관례, layout-editor.tsx:24), 상수 `layout-element` | 실코드 확인 |
| **엔진 dist 소비** | layout-ui는 `packages/layout-element/dist`를 소비(workspace symlink, src alias 없음) — **P2 엔진 수정 후 패키지 빌드 필요(승인 대상)** | `packages/layout-element/package.json` exports + vite.config 확인 |

---

## 3. 아키텍처 · 데이터 흐름

```
LayoutEditor
 ├─ usePageFocus ──→ activePageId / activePageNumber ─┐
 ├─ useEditorClipboard ─→ handleDeleteSelectedLayouts ─┼→ frameTreePane prop (신규, pagePane 패턴)
 └─ pageData state (mutation·undo/redo마다 syncPageDataFromElement로 갱신) ─┐
                                                                        ▼
                                              EditorSidebar (pageData prop 기존 채널)
                                                                        ▼
   FrameTreePane ── pageData + activePageId + crossPageInbound(엔진 직판독)
        │  useEditManagerContext() → EditManager
        │    ├─ 선택 실행: selectLayout / selectLayoutExclusive / selectLockup
        │    ├─ 삭제 실행: props.onDeleteSelectedLayouts
        │    ├─ DnD 실행(P2): reorderLayoutsToPosition
        │    └─ 구독: 'layoutSelectionChange' → 하이라이트·자동 스크롤
        ▼
   buildFrameTreeModel (순수 함수) → FrameTreeModel → FrameTreeRow(재귀)
```

- 구조·순서·lockup·걸침의 **모든** 변경은 `pageData` prop 갱신 하나로 수렴한다(rAF 병합 ≤1프레임).
  undo/redo도 `handleUndo/handleRedo` → `syncPageDataFromElement()`가 pageData를 갱신한다.
- 선택 하이라이트만 `layoutSelectionChange` 이벤트로 갱신(모델 재파생 없음).

---

## 4. 파일 계획

### 4.1 신규 (apps/layout-ui)

| 파일 | 내용 |
|---|---|
| `src/components/editor/pane/frame-tree-constants.ts` | 라벨/아이콘/renderZ/드래그 판정 상수 (§6.1) |
| `src/components/editor/pane/frame-tree-model.ts` | 순수 함수: `buildFrameTreeModel`, `computeSubtreeSig`, `diffFlashTargets`, `flattenVisibleRows` (§6) |
| `src/components/editor/pane/frame-tree-model.test.ts` | vitest (§12.1) |
| `src/components/editor/pane/frame-tree-row.tsx` | 재귀 행 컴포넌트 (§7.2) |
| `src/components/editor/pane/frame-tree-pane.tsx` | 패널 루트 (§7.1) |

### 4.2 수정 (apps/layout-ui)

| 파일 | 변경 |
|---|---|
| `src/lib/editor-metadata.ts` | `SidebarTab`에 `'frame'` 추가 |
| `src/components/editor/pane/editor-sidebar.tsx` | 탭 트리거·콘텐츠 추가, `frameTreePane` prop 통과 |
| `src/components/editor/layout-editor.tsx` | `frameTreePane` props 조립(pagePane 조립 지점 바로 옆) |
| `src/components/editor/pane/index.ts` | barrel에 `frame-tree-pane` export 추가 |
| `src/index.css` | `@keyframes frame-tree-flash` + `[data-frame-tree-flash]` 규칙 추가 (§7.4) |

### 4.3 수정 (packages/layout-element — P2만, 승인 완료)

| 파일 | 변경 |
|---|---|
| `src/types/edit/layout.type.ts` | `ZIndexOrder`에 `'reposition'` 추가 (228행 union) |
| `src/engine/z-order.ts` | `buildRepositionDocument` 순수 함수 (§10.2) |
| `src/edit/edit-manager.ts` | `reorderLayoutsToPosition` 공개 메서드 (§10.3) |
| `docs/ENGINE.md` §15.6.5 | 연산 추가 기록 (레이아웃-element AGENTS 문서 갱신 의무) |
| `docs/EDITING_EVENTS.md` §20 | `order:'reposition'` 문서화 |
| `docs/API.md` | EditManager 메서드 문서화 |
| `docs/FRAME_HISTORY.md` | 구현 이력 신설 절 |

---

## 5. 타입 정의 (복사 기준)

`frame-tree-model.ts` 상단에 그대로 정의한다. 엔진 타입 임포트:

```ts
import type {
  CrossPageInboundEntry,
  DocumentData,
  FrameData,
  LockupData,
  PageData,
} from 'layout-element/react';
import { Z_INDEX_ROLE_AD, Z_INDEX_ROLE_HEADER } from 'layout-element';
// ※ react 엔트리에 없는 타입이 있으면 `layout-element` 루트에서 import (양쪽 모두 재수출).
```

```ts
/** 트리 행 종류 */
export type FrameRowKind = 'frame' | 'lockup' | 'span-inbound';

/** 아이콘 판별용 콘텐츠 타입 (R3) */
export type FrameTreeContentType = 'text-frame' | 'image' | 'table' | 'container' | 'empty';

/** 트리 노드 — buildFrameTreeModel이 생성, 컴포넌트는 소비만 */
export type FrameTreeNode = {
  kind: FrameRowKind;
  /** lockup 노드는 lockup uid, 나머지는 프레임 id (span-inbound는 소유면 프레임 id) */
  frameId: string;
  /** 부모 컨테이너 id. 루트 유닛은 페이지 id. span-inbound는 페이지 id */
  parentId: string;
  /** span-inbound는 undefined (엔진 엔트리에서 조립) */
  frameData?: FrameData;
  contentType: FrameTreeContentType | null;
  label: string;
  role: FrameData['role'];
  /** §6.1 공식. span-inbound는 entry.zIndex(renderZ) */
  renderZ: number;
  /** 부모 children 배열 내 인덱스 (동률 z 정렬용). lockup은 첫 멤버 인덱스 */
  domIndex: number;
  lock: boolean;
  rotation: number;
  lockupUid?: string;
  /** lockup 노드 전용 — 멤버 프레임 id 목록 (memberIds 순) */
  memberFrameIds?: string[];
  /** 소유면 측 걸침 배지 (면 직속만) */
  crossPageOwner: boolean;
  /** 걸침 면 수 (descriptor.destCount) */
  destCount?: number;
  /** span-inbound 전용 — 소유 면 번호 */
  ownerPageNumber?: number;
  /** DnD 드래그/앵커 가능 유닛 여부 (§6.4) */
  draggable: boolean;
  children: FrameTreeNode[];
  /** §6.3 서브트리 서명 — 플래시 검출용 */
  subtreeSig: string;
};

/** 접힘 가능 여부는 children.length > 0로 판정한다 (별도 필드 없음) */
export type FrameTreeModel = {
  focusedPageId: string | null;
  pageNumber: number | null;
  pageLabel: string;
  roots: FrameTreeNode[];
};

/** flattenVisibleRows 반환 — 렌더·DnD 히트·키보드 순회의 단일 소스 */
export type VisibleTreeRow = {
  node: FrameTreeNode;
  depth: number;
  /** 같은 부모 유닛 목록 내 표시 순서 (0 = 최상단) */
  siblingIndex: number;
};
```

`frame-tree-pane.tsx`:

```ts
/** LayoutEditor가 주입 (pagePane과 동일 채널) */
export type FrameTreeHostProps = {
  activePageId: string | null;
  activePageNumber: number | null;
  /** clipboard.handleDeleteSelectedLayouts 재사용 — 트리는 삭제 로직을 갖지 않음 */
  onDeleteSelectedLayouts: () => void;
};

export type FrameTreePaneProps = FrameTreeHostProps & {
  /** EditorSidebar가 자체 prop을 전달 */
  pageData: DocumentData | undefined;
};
```

---

## 6. 모델 파생 명세 (`frame-tree-model.ts`)

모든 함수는 **순수 함수**(DOM 접근 금지)이며 프로젝트 JSDoc 규칙(`@param`·`@returns`·`@throws`, 복잡 로직 `@example`)을 따른다.

### 6.1 `computeRenderZ(frame)`

```ts
const computeRenderZ = (frame: Pick<FrameData, 'role' | 'zIndex'>): number => {
  if (frame.role === 'ad') return Z_INDEX_ROLE_AD;       // 91000
  if (frame.role === 'header') return Z_INDEX_ROLE_HEADER; // 91001
  return (frame.zIndex ?? 0) + 1;
};
```

> 엔진 D-12 렌더 z 단일 규칙(`ENGINE.md` §14.8)의 표시 전용 미러다. **할당이 아니라 정렬 읽기**이므로 z 정책 소유권 위반이 아니다.

### 6.2 `deriveContentType(frame)` → `FrameTreeContentType`

| `frame.children` 형태 | 반환 |
|---|---|
| `Array.isArray(children)` (FrameData[]) | `'container'` |
| `children.type === 'text-frame'` 또는 `'text'` | `'text-frame'` |
| `children.type === 'image'` | `'image'` |
| `children.type === 'table'` | `'table'` |
| 없음/기타 | `'empty'` |

`span-inbound` 행은 `entry.contentType`(`'text-frame'|'image'|'table'|null`)을 그대로 매핑, `null → 'empty'`.

### 6.3 `computeSubtreeSig(node)` — 플래시 검출용 서명

- 대상 노드의 자손을 **전위 순회**하며 `${kind}:${frameId}`를 `>`로 이은 문자열의 해시(djb2 등 어떤 결정적 해시든 무방 — 모델 내부에서만 사용).
- 형제 **순서 변경**도 서명에 반영되어야 한다(정렬된 자식 순서로 직렬화).
- 서명은 같은 세션 내에서만 비교된다(영속화 금지).

### 6.4 유닛 구성·정렬 알고리즘 (`buildFrameTreeModel`)

```ts
type BuildFrameTreeModelInput = {
  pageData: DocumentData | undefined;
  focusedPageId: string | null;
  /** 포커스 면 PageEngine의 crossPageInbound (판독 시점 스냅샷) */
  inbound: readonly CrossPageInboundEntry[];
};
```

단계 (의사코드 — 이대로 구현):

```
buildFrameTreeModel(input):
  1. page = input.pageData?.pages?.find(p => p.id === focusedPageId)
     if (!page) return { focusedPageId, pageNumber: null, pageLabel: '', roots: [] }  // §7.5 빈 상태
  2. lockups = input.pageData?.lockups ?? []
     lockupByUid  = Map(uid → LockupData)
     lockupsByParent = Map(parentId → LockupData[])
  3. roots = deriveUnits(page.children, parent={id: page.id}, page.id)
  4. span-inbound: input.inbound에서 entry.ownerPageNumber !== (page.pageNumber ?? -1)만
     → 노드 조립(kind='span-inbound', frameId=entry.frameId, parentId=page.id,
        contentType=매핑(§6.2), renderZ=entry.zIndex, domIndex=10_000+entry 순서,
        label=콘텐츠 라벨 + ownerPageNumber 저장, draggable=false)
     → roots에 합산 후 §6.4-a 정렬 1회
  5. pageLabel = `${page.pageNumber ?? '?'}면`
  6. return model

deriveUnits(children: FrameData[], parentId, pageId):
  a. lockup 소속 판정: 각 child의 lockupId가 lockupByUid에 있고
     해당 lockup.parentId === parentId && memberIds에 포함 → 유효 멤버.
     (유효하지 않은 lockupId는 일반 프레임 취급 — 로드 치유와 동일 결과)
  b. 유닛 목록 구성:
     - 유효 lockup마다 1개 유닛 {kind:'lockup', memberFrameIds=memberIds(순서 보정)}
       ※ memberIds 순서 = 해당 lockup의 memberIds 배열 (I4: 부모 children 순서로 정규화됨)
     - 나머지 child 각각 1개 유닛 {kind:'frame'}
     - 유닛 renderZ: lockup은 멤버 shared z로 computeRenderZ(멤버 role은 ad/header 불가),
       frame은 computeRenderZ(child)
     - 유닛 domIndex: lockup은 첫 멤버의 children 인덱스, frame은 자기 인덱스
  c. 유닛 정렬: renderZ 내림차순, 동률 시 domIndex **내림차순**
     (동률 z에서 나중 DOM이 위에 페인트 — 엔진 페인트 정렬 미러)
     span-inbound가 섞인 루트 목록에서는 동률 시 소유면 자식을 먼저(domIndex 우선)
  d. 유닛 → FrameTreeNode:
     - frame 유닛:
       contentType/label/lock/rotation/role은 child에서,
       crossPageOwner = (child.crossPage !== undefined && parentId === page.id)  // D5: 면 직속만
       destCount = child.crossPage?.destCount
       children = Array.isArray(child.children) ? deriveUnits(child.children, child.id, pageId) : []
       draggable = !lock && role !== 'ad' && role !== 'header' && kind === 'frame'
     - lockup 유닛:
       children = memberIds 순 멤버 각각을 frame 유닛으로 조립(lockupUid=uid, draggable=false
       — 멤버는 개별 이동 금지 R3/§15.3), 각 멤버의 중첩 자식은 재귀 포함
     - 각 노드 subtreeSig 계산 (§6.3)
```

**라벨** (`frame-tree-constants.ts`의 `FRAME_ROLE_LABEL`):

```
body→본문 · title→제목 · image→화상 · caption→설명 · group-article→기사묶음
group-image→화상묶음 · header→면머리 · ad→광고 · none/undefined→프레임
lockup 노드→"묶음" · span-inbound→콘텐츠 라벨(역할 없이 contentType 기본 라벨)
텍스트 프레임(text-frame/text)에 `content`가 있으면 라벨은 **텍스트 미리보기**다 — 공백·개행을 단일 공백으로 정규화하고 접두 `FRAME_TREE_TEXT_PREVIEW_MAX`(28)자 + `…`. 비어 있으면 역할 라벨로 폴백한다.
```

> **중복 구현 방지**: 라벨 맵 작성 전에 기존 role 라벨 사용처(`editor-context-menu`·`frame-role.ts` 계열)를 grep해 재사용 가능한 매핑이 있으면 그것을 재사용한다.

### 6.5 `diffFlashTargets(prevModel, nextModel, expandedMap)` → `string[]` (frameId)

1. `prevModel === null`(최초 마운트)이면 `[]` — 플래시 없음.
2. `prevModel.focusedPageId !== nextModel.focusedPageId`이면 `[]` — 페이지 전환은 플래시 없음.
3. 두 모델의 노드를 frameId→subtreeSig 맵으로 평탄화(모든 깊이).
4. sig가 달라진 노드 중 **접힌 노드**(children.length > 0 && 접힘 상태)만 반환. lockup 노드도 접을 수 있으며(기본 펼침), 접힌 lockup의 멤버 변경도 플래시 대상이다.
5. 반환된 id는 페인에서 `data-frame-tree-flash` 속성으로 소비.

### 6.6 `flattenVisibleRows(model, expandedMap)` → `VisibleTreeRow[]`

- 루트부터 전위 순회, `children.length > 0 && !expandedMap[frameId]`인 노드는 자식 생략.
- depth(들여쓰기)·siblingIndex(같은 부모 내 표시 순서) 계산.
- 렌더 목록·키보드 순회·DnD 히트 테스트가 전부 이 배열을 소유(별도 순회 로직 금지).

---

## 7. 컴포넌트 명세

### 7.1 `FrameTreePane` (frame-tree-pane.tsx)

**구조**: `flex h-full flex-col` → 면 헤더(고정) → 스크롤 영역(`flex-1 overflow-y-auto`) → 행 리스트. PagePane 레이아웃 관례 준수.

**Props**: §5 `FrameTreePaneProps`.

**상태**:

| 상태 | 타입 | 설명 |
|---|---|---|
| `expandedMap` | `Record<string, boolean>` | 접힘 토글. **기본 정책**: lockup 노드 = 펼침, 컨테이너 = 접힘 — lockup도 사용자가 접고 펼칠 수 있다 (`isExpanded(node) = expandedMap[node.frameId] ?? (node.kind === 'lockup')`) |
| `selectedIds` | `Set<string>` | `layoutSelectionChange`에서 갱신 |
| `flashIds` | `Set<string>` | §6.5 결과, 700ms 후 전체 해제(타이머 1개, 연속 변경은 합집합) |
| `focusRowFrameId` | `string \| null` | 키보드 roving tabindex |
| `dragState` | `DragState \| null` | §9.3 |

**refs**: `prevModelRef`(플래시 diff용), `prevPageIdRef`, `rowRefs: Map<string, HTMLElement>`(자동 스크롤·DnD 히트), `clearFlashTimerRef`.

**inbound 판독** (pageData 변경마다 재판독):

```ts
const readInbound = (manager: EditManager | null, activePageId: string | null): readonly CrossPageInboundEntry[] => {
  const host = manager?.pageEl;
  if (!host || host.localName !== 'x-layout-document') return [];
  const docEl = host as LayoutDocumentElement;
  const engines = docEl.engine?.pageEngines ?? [];
  return engines.find((pe) => pe.data.id === activePageId)?.crossPageInbound ?? [];
};
```

- `manager.pageEl`은 `EditManagerHost & HTMLElement` — `localName` 가드 후 캐스트(구조적 캐스트 최소화, FRAME_HISTORY §5.6-2 방향).
- `useMemo([pageData, activePageId, manager])`로 판독 — **pageData 신원 변경이 재판독 트리거** (엔진 레지스트리는 문서 레이아웃마다 재생성됨).

**모델 파생**: `useMemo(() => buildFrameTreeModel({ pageData, focusedPageId: activePageId, inbound }), [...])`.

**플래시 effect**: `model` 변경 시 `diffFlashTargets(prevModelRef.current, model, expandedMap)` → `flashIds` 합집합 + 타이머 재설정(700ms) → `prevModelRef.current = model`.

**선택 구독**:

```ts
React.useEffect(() => {
  const manager = editManager; if (!manager) return;
  const handler = (event: EditManagerEvent): void => {
    setSelectedIds(new Set((event.selectedLayouts ?? []).map((el) => el.id)));
  };
  manager.addEventListener('layoutSelectionChange', handler);
  return () => manager.removeEventListener('layoutSelectionChange', handler);
}, [editManager]);
```

**자동 스크롤 effect**: `selectedIds` 변경 시 첫 선택 id의 `rowRefs` 요소 `scrollIntoView({ block: 'nearest' })` (PagePane 관례).

**키보드**: 리스트 컨테이너 `onKeyDown` — `ArrowUp/ArrowDown`은 `flattenVisibleRows` 순서로 `focusRowFrameId` 이동, `Enter/Space`는 해당 행 선택 실행(§9.1). **Delete 키는 별도 처리하지 않는다** — 행 클릭이 이미 선택을 만들고 기존 전역 삭제 단축키가 선택을 지운다. 트리가 삭제 키를 두 번 처리하는 버그를 원천 봉쇄.

**빈 상태** (§7.5): `activePageId === null` → "포커스된 면이 없습니다." / `roots.length === 0` → "프레임이 없습니다."

### 7.2 `FrameTreeRow` (frame-tree-row.tsx)

**Props**:

```ts
export type FrameTreeRowProps = {
  node: FrameTreeNode;
  depth: number;
  expanded: boolean;
  selected: boolean;
  flashing: boolean;
  dropIndicator: 'before' | 'after' | null; // §9.3 삽입선
  onToggle: (frameId: string) => void;
  onSelect: (node: FrameTreeNode, e: { ctrlKey: boolean; shiftKey: boolean }) => void;
  onDoubleClick: (node: FrameTreeNode) => void;
  onDelete: (node: FrameTreeNode) => void;
  /** §9.3 상태머신 진입 — 페인이 상태를 소유, 행은 이벤트만 보고 */
  onPointerDown: (node: FrameTreeNode, e: React.PointerEvent) => void;
  registerRef: (frameId: string, el: HTMLElement | null) => void;
};
```

**행 레이아웃** (`h-7` 고정 높이, `data-frame-id`, `role="treeitem"`, `aria-expanded`/`aria-selected`):

```
[chevron(선택적)] [타입 아이콘] [라벨 truncate] [배지…] [hover: 🗑]
들여쓰기: style={{ paddingLeft: depth * 12 }}px
행·스크롤 컨테이너는 `user-select: none` — 포인터 드래그와 텍스트 선택이 겹치지 않는다.
```

- chevron(`ChevronDown`/`ChevronRight`, lucide)은 `children.length > 0`일 때만. 잎은 공간 정렬용 스페이서.
- **아이콘** (lucide, `frame-tree-constants.ts`의 `CONTENT_TYPE_ICON`):
  `text-frame→Type` · `image→Image` · `table→Table` · `container→Boxes` · `empty→SquareDashed` · lockup 노드 헤더→`Link2`
- **배지** (작은 텍스트 칩, `text-[10px]`):
  - `lock → Lock` 아이콘
  - `rotation !== 0 → RotateCw` 아이콘
  - 소유면 걸침: `→${destCount + 1}면` … 배지 문구: `면 걸침`(tooltip에 관여 면 수)
  - span-inbound: `소유 ${ownerPageNumber}면`
  - lockup 노드 헤더: 멤버 수 `${children.length}`
- **호버 액션**: `Trash2` 버튼 → `onDelete(node)`. **눈(Eye/EyeOff) 토글**은 `onToggleVisible(node)` — 숨김 행은 `opacity-60`, 눈 아이콘은 숨김 상태에서 상시 표시된다 (R11 구현 완료).
- **플래시**: `flashing` → `data-frame-tree-flash` 속성.
- `onAnimationEnd`에서 속성 제거는 페인 타이머가 담당(행은 소비만).

### 7.3 접근성 (최소)

`role="tree"`(리스트) / `role="treeitem"`(행) / `aria-expanded`(접힘 가능 노드) / `aria-selected`(선택) / roving tabindex(`focusRowFrameId`만 `tabIndex=0`, 나머지 `-1`).

### 7.4 CSS (apps/layout-ui/src/index.css 파일 끝에 추가)

```css
/* Frame tree panel — collapsed-subtree change flash (R7) */
[data-frame-tree-flash] {
  animation: frame-tree-flash 600ms ease-out;
}
@keyframes frame-tree-flash {
  0% { background-color: hsl(var(--primary) / 0.25); }
  50% { background-color: transparent; }
  100% { background-color: transparent; }
}
/* Frame tree panel — DnD insertion line (§9.3) */
[data-frame-tree-drop='before'] { border-top: 2px solid hsl(var(--primary)); }
[data-frame-tree-drop='after'] { border-bottom: 2px solid hsl(var(--primary)); }
```

> 토큰 블록(`:root`/`.dark`) 수정 금지 — RULES `#ui`. 위 규칙은 순수 추가다.

---

## 8. 사이드바 · LayoutEditor 통합 (단계별)

### 8.1 `lib/editor-metadata.ts`

```ts
export type SidebarTab = 'page' | 'frame' | 'article' | 'image' | 'pattern' | 'ad';
```

`EditorMetadata.sidebarTab` 필드 타입은 자동으로 따라온다. 저장된 값이 `'frame'`인데 게이팅(§8.2)으로 탭이 없는 role이면 기존 폴백 로직을 그대로 따른다(기본 탭으로).

### 8.2 `editor-sidebar.tsx`

1. `EditorSidebarProps`에 `frameTreePane?: FrameTreeHostProps` 추가 (import는 `./frame-tree-pane` — 같은 디렉터리 상대경로, RULES `#barrels`).
2. **트리거**: 기존 "페이지" 트리거 바로 뒤에 `value="frame"`, 라벨 `프레임`. 표시 조건:
   ```ts
   const showFrameTab = role === 'layout' || role === 'template' || role === 'header';
   ```
   (기존 `role === 'ad'` 분기에는 추가하지 않는다.)
3. **콘텐츠**: 기존 TabsContent와 동일 클래스(`m-0 h-full data-active:block`)로:
   ```tsx
   <TabsContent value="frame" className="m-0 h-full data-active:block">
     <FrameTreePane pageData={pageData} {...frameTreePane} />
   </TabsContent>
   ```
4. `getFilters()`의 `activeTab`은 변경 없음 — `'frame'`이 이미 `SidebarTab`에 포함됨.

### 8.3 `layout-editor.tsx`

기존 `pagePane` props를 조립하는 지점(usePageFocus 결과를 소비하는 콜백)을 찾아 그 옆에 동일 패턴으로:

```ts
const frameTreePane: FrameTreeHostProps = {
  activePageId,
  activePageNumber,
  onDeleteSelectedLayouts: clipboard.handleDeleteSelectedLayouts,
};
```

→ `<EditorSidebar ... frameTreePane={frameTreePane} />` 전달. (`activePageId`/`activePageNumber`는 usePageFocus 반환값에서 이미 존재하는 값 — 새 계산 금지. `clipboard`는 `useEditorClipboard` 반환값.)

### 8.4 `pane/index.ts`

```ts
export * from './frame-tree-pane';
```

---

## 9. 상호작용 명세

### 9.1 선택 매트릭스 (R8)

| 입력 | 동작 | API 호출 |
|---|---|---|
| 행 클릭 (frame) | 단일 원자 선택 | `selectLayoutExclusive(node.frameId)` |
| Ctrl/Cmd+클릭 (frame) | 토글 복수 — 패널이 id 집합 관리 후 전체 배열 지정 | 새 집합으로 `selectLayout([...ids])` |
| Shift+클릭 | 표시 순서 범위 선택(직전 앵커 행~현재 행) | `selectLayout([...rangeIds])` |
| lockup **노드** 클릭 | lockup 전체 선택 | `selectLockup(node.frameId, additive=ctrlKey)` |
| lockup **멤버** 행 클릭 | lockup 전체 선택(캔버스 클릭 확장 규칙 §14.1과 대칭 — 부분 선택 UX 회피) | `selectLockup(node.lockupUid, additive=ctrlKey)` |
| span-inbound 행 클릭 | 소유면 프레임 선택(같은 frameId) | `selectLayoutExclusive(node.frameId)` |
| 텍스트 행 더블클릭 | 텍스트 편집 진입 | `focusTextFrame(textFrameId)` — text-frame 콘텐츠 하위 단락 id로 호출, 없으면 무시 |

- 캔버스→트리: `layoutSelectionChange` → `selectedIds` 갱신 → 행 하이라이트 + 자동 스크롤.
- 선택만으로 undo push 금지(기존 계약).

### 9.2 삭제 (R9)

1. 🗑 클릭 → 대상 프레임 선택 보장(lockup 노드면 `selectLockup(uid)`, 아니면 `selectLayoutExclusive(frameId)`) — 기존 삭제 명령이 `getTopLevelDragTargets()` 기준으로 동작하므로.
2. `props.onDeleteSelectedLayouts()` 1회 호출 (기존 `handleDeleteSelectedLayouts` — 내부에 확인 절차·`pruneLockups`·선택 해제·`syncPageDataFromElement`·`pushSnapshot` 포함).
3. 트리는 삭제 로직·undo push를 **전혀** 갖지 않는다.

### 9.3 DnD 상태머신 (R10 — P2)

```ts
type DragState = {
  /** 유닛 대표 — lockup이면 uid(멤버 전체 이동), frame이면 프레임 id */
  unitKey: string;
  parentId: string;
  frameIds: string[];          // lockup: memberIds, frame: [frameId]
  anchor: { frameId: string; position: 'before' | 'after' } | null;
};
```

| 전이 | 조건 | 동작 |
|---|---|---|
| idle → pressing | `pointerdown` on `draggable` 행 | 시작 좌표 기록, capture |
| pressing → dragging | 이동 ≥ **3px** (기존 편집기 클릭 임계값 관례) | `dragging=true`, 커서 `grabbing` |
| dragging → dragging | `pointermove` | `flattenVisibleRows`의 `rowRefs` 사각형에서 같은 `parentId` 행 탐지. `pointerY < top + h/2 → 'before'`, 아니면 `'after'`. 무효 대상(다른 부모·span-inbound·`!draggable`·자기 유닛·자기 자신)이면 `anchor=null`(삽입선 숨김) |
| dragging → idle | `pointerup` + 유효 anchor | `manager.reorderLayoutsToPosition(frameIds, parentId, anchor)` 1회. **pushSnapshot 호출 금지** — 엔진이 발행하는 `zOrderChange`를 호스트 리스너가 이미 undo 스냅샷으로 push |
| dragging → idle | `Escape` / `pointerup`(무효) | 취소, 무커밋 |

- 드래그 중 삽입선: 대상 행에 `data-frame-tree-drop='before'|'after'` (§7.4 CSS).
- **no-op 판정**: anchor가 자기 유닛의 현재 위치(직전/직후)면 API를 호출하지 않는다(엔진도 no-op 시 `false`·무이벤트를 보장, §10.3 — 이중 방어).
- 복수 선택된 행을 드래그하는 경우 v1은 **눌린 유닛만** 이동 (다중 유닛 DnD는 v2).
- HTML5 DnC API 미사용 — 포인터 이벤트(PlaceGunPanel 패턴).

---

## 10. 엔진 확장 명세 (P2 — `packages/layout-element`, 승인 완료)

### 10.0 전제

- 엔진 수정은 `packages/layout-element/AGENTS.md` 전체 준수: 문서 로드 의무, 완료 후 문서 갱신 의무, DOM-free(`src/engine/`에 DOM 금지).
- `apps/layout-ui`는 **dist**를 소비한다 → 엔진 수정 후 `pnpm --filter layout-element build` 필요 (**빌드는 사용자 승인 대상**).

### 10.1 타입 확장 — `src/types/edit/layout.type.ts`

```ts
export type ZIndexOrder = 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back' | 'reposition';
```

### 10.2 `src/engine/z-order.ts` — `buildRepositionDocument` (순수 함수)

```ts
type RepositionAnchor = { frameId: string; position: 'before' | 'after' };
type RepositionError =
  | 'not-found'          // frame/parent/anchor 해석 실패
  | 'not-same-parent'    // frameIds가 parentId 직계가 아님
  | 'partial-lockup'     // lockup 멤버 일부만 지정됨
  | 'excluded-unit'      // 대상 또는 anchor가 lock/ad/header/예약 z 유닛
  | 'anchor-in-dragged'  // anchor가 이동 대상 유닛 내부
  | 'z-overflow';        // 0..90000 클램프 불가(비현실적 한계)

/** @returns 성공 시 변경 문서 + 이벤트 payload 재료, 실패 시 { error } — 원본 불변 */
buildRepositionDocument(
  data: DocumentData,
  frameIds: string[],
  parentId: string,
  anchor: RepositionAnchor,
): { next: DocumentData; zBefore: Record<string, number>; zAfter: Record<string, number>; involvedPageNumbers: number[] } | { error: RepositionError };
```

알고리즘 (기존 `buildZOrderDocument`의 프리미티브·제외 필터 재사용):

1. 부모(page 또는 frame id) 해석 → dragged 프레임들이 모두 parentId **직계 자식**인지 검증.
2. lockup 멤버가 하나라도 포함되면 `frameIds`가 그 lockup의 전체 `memberIds`와 일치해야 함(부분 → `'partial-lockup'`).
3. 비교 가능 형제 유닛 목록 구성 — 기존 규칙 그대로: lockup 유닛 통합, `isComparableSibling` 제외(`lock`·선언 z ≥ `Z_INDEX_MAX_LAYOUT`·role `ad`/`header`). 대상·anchor가 제외 유닛이면 `'excluded-unit'`.
4. 유닛 키 `(zIndex, 부모 children 순서)` 오름차순에서 anchor 유닛 위치 기준 삽입 인덱스 산출.
5. **z 배치** (내림차순 표기: `above`가 더 높은 z):
   - 이웃 없음 → `z = 0`.
   - 위에만(최상단 삽입) → `above.z - 1`, 음수면 기존 `shiftUpFrom(0)`으로 비교 형제 전체 +1 후 0 배치(send-to-back 동률 해소 프리미티브 재사용).
   - 아래에만(최하단 삽입) → `below.z + 1`, `> Z_INDEX_MAX_LAYOUT`이면 `'z-overflow'`.
   - 양쪽 → `above.z - below.z >= 2`면 `below.z + 1`, 아니면 `shiftUpFrom(above.z)`(≥ above.z 비교 유닛 전부 +1) 후 dragged `z = above.z`(bring-forward 동률 해소 프리미티브 재사용). 단조 변환이므로 형제 상대 순서 불변.
   - lockup 유닛은 **전 멤버 동일 z** 부여(R5/I2), `children` 배열 순서는 **절대 변경하지 않는다**(§15.6.5 내부 순서 불변).
6. **걸침 스코프**: 대상·형제 중 면 직속 `crossPage` 프레임이 있으면 비교 집합 = 관여 면 합집합(기존 §15.6.5 로직 재사용), z는 소유 `FrameData`에 1회 기록, `involvedPageNumbers` 반환.
7. 변경된 선언 z만 patch한 `next: DocumentData` 반환(원본 불변, 나머지 필드 참조 공유).

### 10.3 `EditManager.reorderLayoutsToPosition` — `src/edit/edit-manager.ts`

```ts
/**
 * 유닛(lockup이면 전체 멤버)을 같은 부모의 지정 위치로 이동한다.
 * @param frameIds 이동 대상 프레임 id (lockup 멤버는 전체)
 * @param parentId 대상 부모 id — 같은 계층 내 이동만 허용
 * @param anchor 기준 유닛 프레임 id와 삽입 위치
 * @returns 커밋 성공 여부. no-op(이미 그 위치)·검증 실패는 false, 문서·이벤트 무변경
 */
reorderLayoutsToPosition(
  frameIds: string[],
  parentId: string,
  anchor: { frameId: string; position: 'before' | 'after' },
): boolean;
```

- 성공: `buildRepositionDocument` → **`element.data = next` 문서 1커밋** → `zOrderChange` **1회** (`order:'reposition'`, `trigger:'command'`, `changes`에 `parentId`/`memberIds`(변경된 프레임 전체)/`zBefore`/`zAfter`/`involvedPageNumbers` 채움 — §20 payload 스키마 준수).
- no-op(현 위치와 동일 삽입) → `false`, 무커밋·무이벤트.
- 구현 스타일은 기존 `reorderSelectedLayouts`를 그대로 참조(빌더 호출 → 커밋 → 이벤트).

### 10.4 엔진 문서 갱신 (완료 의무)

- `docs/ENGINE.md` §15.6.5 — `reposition` 연산 서술 추가
- `docs/EDITING_EVENTS.md` §20 — `order` 리터럴·no-op 규칙 문서화
- `docs/API.md` — EditManager 메서드 시그니처 문서화
- `docs/FRAME_HISTORY.md` — 신설 절에 배경·구현·검증 기록 (기존 §6 z-order 이력 뒤)

### 10.5 엔진 테스트 (vitest `z-order` 확장 + 게이트)

§12.2 케이스 전부 + 기존 게이트 재실행(§0.3 커맨드). 신규 로직은 전부 `src/engine/`(DOM-free) — `verify-engine-dom-free.mjs` 통과 필수.

### 10.6 호스트 연결 (P2 후반)

- `FrameTreePane` DnD 드롭 핸들러가 §9.3 대로 호출. **호스트에서 pushSnapshot/이벤트 발행 금지.**
- 호스트 타입 캐스트: 재빌드 후 정식 타입 사용(신규 캐스트 생성 금지).

### 10.7 빌드·배포 순서 (P2 종료 시)

1. 엔진 tsc·vitest·검증 스크립트 전수 통과
2. **사용자 승인 후** `pnpm --filter layout-element build` (dist 재생성)
3. `apps/layout-ui` `pnpm tsc --noEmit` — 신규 API 타입 노출 확인
4. 수동 QA(§12.3)

---

## 11. 페이즈별 작업 분해 · 완료 기준

> 각 페이즈 종료 시 §0.3 검증 커맨드 전부 green이어야 하며, 사용자 보고 후 다음 페이즈로 진행한다.

### P0 — 표시·동기화·플래시 (R1–R7)

| 태스크 | 산출물 | 완료 기준 |
|---|---|---|
| P0-1 | `frame-tree-constants.ts` (라벨·아이콘·`computeRenderZ` 소재) | 라벨 중복 조사(grep) 후 작성 |
| P0-2 | `frame-tree-model.ts` (§6 전체) + `frame-tree-model.test.ts` (§12.1 케이스 1–15) | vitest green |
| P0-3 | `frame-tree-row.tsx` (표시 전용 — 상호작용 props는 no-op 허용) | 행 렌더·아이콘·배지·들여쓰기 |
| P0-4 | `frame-tree-pane.tsx` (모델 파생·inbound 판독·플래시·빈 상태) | pageData 변경 시 재파생 |
| P0-5 | §8 통합 전체 (metadata·sidebar·layout-editor·barrel·CSS) | 편집기에서 탭·트리 표시 |
| P0-6 | 검증 | tsc·vitest green + 수동 QA 항목 1–8 |

### P1 — 선택·삭제 (R8·R9)

| 태스크 | 완료 기준 |
|---|---|
| P1-1 선택 매트릭스(§9.1) 연결 | 클릭/Ctrl/Shift/lockup/더블클릭 전부 캔버스와 동일 결과 |
| P1-2 `layoutSelectionChange` 하이라이트 + 자동 스크롤 | 캔버스 클릭 → 해당 행 하이라이트·스크롤 |
| P1-3 삭제(§9.2) | 행 삭제 → 캔버스 삭제와 동일(확인·undo·lockup prune 포함) |
| P1-4 키보드 roving(§7.1) | ↑↓·Enter 동작 |
| 검증 | tsc·vitest green + 수동 QA 항목 9–13 |

### P2 — 엔진 확장 + DnD (R10, 승인 완료)

| 태스크 | 완료 기준 |
|---|---|
| P2-1 §10.1 타입 + §10.2 빌더 + §10.3 메서드 | 엔진 tsc·vitest(신규 케이스) green |
| P2-2 §10.4 문서 갱신 | 4개 문서 반영 |
| P2-3 엔진 게이트 재실행 | §0.3 엔진 커맨드 전부 green |
| P2-4 (승인) 패키지 빌드 + 호스트 tsc | §10.7 |
| P2-5 트리 DnD 상태머신(§9.3) + 삽입선 UI | 드래그→삽입선→드롭→트리·캔버스 z 동기 |
| P2-6 검증 | 수동 QA 항목 14–17 + undo 1스텝 확인 |

### P3 — visible/invisible (R11) — **구현 완료** (`packages/layout-element/docs/ENGINE.md` §16 · `packages/layout-element/docs/EDITING_LAYOUT.md` §15)

---

## 12. 테스트 명세

### 12.1 `frame-tree-model.test.ts` (순수 함수 — P0 필수)

| # | 케이스 | 기대 |
|---|---|---|
| 1 | `pageData` undefined / focusedPageId 미발견 | 빈 모델(roots=[], pageLabel='') |
| 2 | 텍스트 프레임 1개 | roots 1, contentType `'text-frame'`, 라벨 매핑 |
| 3 | zIndex 3개(0,5,2) | renderZ DESC = z5→z2→z0 순 |
| 4 | 동률 z 3개 | children 배열 역순(나중 인덱스가 위) |
| 5 | role `ad`/`header` 프레임 | renderZ 91000/91001 → 목록 최상단 |
| 6 | lockup(멤버 3) | 유닛 1노드, `memberFrameIds` = memberIds 순서, 유닛 renderZ = shared z |
| 7 | lockup parentId가 하위 컨테이너 | 해당 컨테이너 계층에만 그룹핑(루트 아님) |
| 8 | 고아 lockupId(레지스트리에 없음) | 일반 frame 노드 취급 |
| 9 | 면 직속 crossPage 프레임 | `crossPageOwner=true`, `destCount` 전달 |
| 10 | 중첩 프레임의 crossPage | `crossPageOwner=false` (D5) |
| 11 | inbound 유입 2건(1건은 ownerPageNumber=현재면) | `span-inbound` 1건만, entry.zIndex 정렬 |
| 12 | 컨테이너(children 배열) | contentType `'container'`, 하위 재귀 노드 |
| 13 | 표/이미지/빈 프레임 | `'table'`/`'image'`/`'empty'` |
| 14 | `subtreeSig` | 하위 추가/삭제/순서변경 시 값 변화, 무변경 시 동일 |
| 15 | `diffFlashTargets` | 접힘 노드 하위 변경 → id 반환; 펼침 노드 → 미반환; 페이지 전환/최초 → 빈 배열 |
| 16 | `flattenVisibleRows` | 접힘 노드 하위 미포함, depth·siblingIndex 정확 |

### 12.2 엔진 vitest (P2 — `z-order` 스위트 확장)

| # | 케이스 | 기대 |
|---|---|---|
| 1 | 기본 before/after 삽입(간격 존재) | 중간 z 1회 부여, 문서 1회 |
| 2 | 인접 유닛 사이(간격 없음) | `shiftUpFrom` 후 삽입, 상대 순서 보존 |
| 3 | lockup 유닛 이동 | 전 멤버 동일 z, `memberIds` 순서·children 배열 불변 |
| 4 | lockup 멤버 부분 지정 | `'partial-lockup'` 거부, 원본 불변 |
| 5 | 다른 부모 frameIds | `'not-same-parent'` 거부 |
| 6 | anchor가 lock/ad/header/예약 z | `'excluded-unit'` 거부 |
| 7 | 현재 위치 그대로 드롭 | no-op — `false`, 커밋·이벤트 0 |
| 8 | 걸침 형제 존재 시 | 관여 면 합집합 스코프, z는 소유 FrameData 1회 기록, `involvedPageNumbers` 채움 |
| 9 | 최하단 삽입 클램프 | 0..90000 유지, 음수 z 방출 0건 |
| 10 | `zOrderChange` payload | `order:'reposition'`, `zBefore/zAfter` 정확, 1회 발행 |

### 12.3 수동 QA 체크리스트

| # | 시나리오 | 기대 |
|---|---|---|
| 1 | 문서 열기 → 프레임 탭 | 포커스 면 프레임 목록, 앞순서 위 |
| 2 | 캔버스에서 프레임 드래그 이동 | 트리 무변화(위치는 표시 안 함) — 갱신 없음 |
| 3 | z 순서 변경(기존 컨텍스트 메뉴) | 트리 순서 즉시 반영 |
| 4 | 프레임 삽입·삭제 | 트리 즉시 반영, 접힌 부모 플래시 |
| 5 | lockup 생성/해제(Ctrl+G) | 계층 노드 출현/소멸 |
| 6 | 걸침 생성/축소(리사이즈·속성 UI) | 소유면 배지 갱신, 상대면 트리에서 유입 행 출현/소멸 |
| 7 | 페이지 넘김(PageUp/Dn·페이지 패널) | 트리 전환, 플래시 없음 |
| 8 | undo/redo | 트리 이전/이후 상태 정확 |
| 9 | 행 클릭 ↔ 캔버스 클릭 | 양방향 동일 선택 |
| 10 | Ctrl+클릭·Shift+클릭 | 캔버스 다중 선택과 동일 집합 |
| 11 | lockup 멤버 행 클릭 | 전체 lockup 선택(캔버스와 동일) |
| 12 | 행 🗑 삭제 | 기존 확인 절차 후 삭제, undo 1스텝 |
| 13 | 텍스트 행 더블클릭 | 텍스트 편집 진입 |
| 14 | 행 DnD (P2) | 삽입선 표시, 드롭 시 트리·캔버스 z 동기 |
| 15 | DnD 후 undo (P2) | 1스텝으로 원복, 트리 반영 |
| 16 | 접힌 컨테이너 하위 변경 | 해당 행 플래시 1회(600ms) |
| 17 | ad/header/lock 프레임 | 표시는 되지만 드래그 불가 커서 |

---

## 13. 준수 규칙 (Do / Don't)

**Do**
- 모든 신규 함수에 JSDoc `@param`·`@returns`·`@throws` (+복잡 로직 `@example`) — 사용자 코딩 규칙.
- arrow-first·type-first·`strict` — RULES `#code-standards`.
- 라벨/유틸 중복 조사 먼저(§6.4 라벨 노트).
- 모델은 순수 함수, 엔진 접근은 `readInbound` 1곳만.

**Don't**
- **호스트 z 계산 금지** — 재정렬은 `reorderLayoutsToPosition`(P2 전에는 DnD 기능 자체를 출하하지 않는다: P0–P1 범위).
- **프레임별 `zIndex` setter 루프 금지** (N 이벤트/N 레이아웃).
- **raw DOM 프레임 조작 금지** — 삭제는 기존 명령 경로만.
- **undo 이중 push 금지** — zOrderChange/lockupChange 리스너가 push 소유.
- **`packages/layout-element` 문서 갱신 누락 금지** (P2).
- **빌드/커밋 자동 실행 금지** — 사용자 승인 시에만.
- `import.meta.env` 금지(`process.env`), `any`/`@ts-ignore` 금지.
- 루트 `docs/`·엔진 문서 외 문서 파일 신규 생성 금지 (본 문서가 단일 진실 원천).

---

## 14. 리스크 · 미결

| # | 항목 | 상태 |
|---|---|---|
| 1 | ~~DnD 엔진 확장 승인~~ | ✅ 승인 완료 (2026-11-14) |
| 2 | visible/invisible (R11) | ✅ **구현 완료** — `packages/layout-element/docs/ENGINE.md` §16 · `packages/layout-element/docs/EDITING_LAYOUT.md` §15. 모델 `visible` 파생 + 눈 토글 + 숨김 행 표시 |
| 3 | 걸침 연속부(상대면 영역) 클릭 시 선택/interaction 포커스가 소유면을 가리킬 수 있음 | 트리의 소유면/상대면 이원 표시가 완화. 근본 수정(`resolvePageAtPoint`)은 범위外 — v1 관찰 |
| 4 | 표 셀 내부 프레임 미표시 | v1 명시적 제외 — v2 하강 옵션 |
| 5 | 수백 프레임 면의 성능 | O(n) 재파생 + rAF 병합으로 충분. 초과 시 가상화 검토 (v2) |
| 6 | P2 빌드 승인 | `pnpm --filter layout-element build` — P2 종료 시 사용자 승인 요청 필수 |

---

## 부록 A. 변경 이력

| 일자 | 내용 |
|---|---|
| 2026-11-14 | 설계문서 초안 (v1, 구조 결정 중심) |
| 2026-11-14 | 엔진 확장(Plan A) 사용자 승인 — §7.2 → §10으로 격상 |
| 2026-11-14 | v2: 구현 명세로 전면 개정 (그린필드 에이전트 즉시 착수 수준 — 타입·알고리즘·통합 지점·테스트·페이즈 전원 확정) |
