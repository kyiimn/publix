# layout-ui — ARCHITECTURE.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · TanStack Router (file-based) · @publix/ui (shadcn/ui, Base UI) · Tailwind 4 · Zod 4
**Package Manager:** pnpm

## Project Structure

```
layout-ui/
├── src/
│   ├── routes/
│   │   ├── __root.tsx         # Root layout route (<Outlet />)
│   │   ├── index.tsx          # Home page (/)
│   │   └── ...                # File-based routes (auto-registered)
│   ├── components/
│   │   └── (removed)          # UI components now live in @publix/ui
│   ├── pages/
│   ├── hooks/
│   ├── stores/
│   ├── lib/
│   │   └── utils.ts           # layout-ui formatting helpers (date/mm)
│   └── types/
├── public/
├── AGENTS.md
├── ARCHITECTURE.md
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## Key Files

| Role | Path |
|------|------|
| App entry | `src/main.tsx` |
| Route tree (generated) | `src/routeTree.gen.ts` |
| Root layout route | `src/routes/__root.tsx` |
| Home page | `src/routes/index.tsx` |
| API primitives | `@publix/core` (`fetchApi`, `ApiError`, `buildQueryString`, `getErrorMessage`) |
| State | `src/stores/` |
| Shared types | `src/types/index.ts` |
| UI framework | `@publix/ui` (`packages/ui`) — components, data-table, hooks, `cn()` |

## Data Flow

User action → Page → Custom hook → Store or Server Action → API → UI update

---

## Directory Barrels

Every component/icon directory exposes an `index.ts` barrel as its single import entry point
(`RULES.md#barrels`).

- External code imports the barrel: `import { UserDialog } from '@/components/user'`, `import { BorderTopIcon } from '@/icons'`.
- Nested directories get their own barrel: `@/components/editor/ribbon`, `@/components/editor/popover`.
- A barrel re-exports **only its own local modules** (`export * from './columns'`).
- **Never re-export a symbol a regular file merely imported** (no pass-through shims, e.g. `export { cn } from '@publix/ui'`).
- Inside a directory, import siblings via relative paths (`./`, `../`) to avoid circular imports.

## Thread Editing UI (지면편집 — P5)

수동 스레딩 UI는 엔진(`layout-element`)이 소유한 API·포트·드래그·연결선을 **소비만**
한다. 호스트는 메뉴/리본/칩/단축키/프리퍼런스와 undo 연동을 담당한다.

| 파일 | 역할 |
|---|---|
| `src/components/editor/layout-editor.tsx` | `threadChange` → `handleMutation`(reject 무시) **undo 스냅샷**. `showThreadConnectors` 상태/이펙트/메타데이터/prop 배선. 연결 해제·이후 분할·선택 순서 연결 핸들러. `ThreadStatusChip` 렌더 |
| `src/hooks/editor/use-editor-context-menu.ts` | 텍스트프레임 대상 `스레드` 서브메뉴 — `선택 순서대로 연결`(2+ 선택, 문서 순서 정렬) / `연결 해제` / `이후 분할` / `이전 프레임으로` / `다음 프레임으로` (`getThreadState` 기반 조건부) |
| `src/components/editor/ribbon/thread-ribbon-group.tsx` | 텍스트 탭 `스레드` 그룹 — 연결선 토글(Eye/EyeOff) / 선택 연결 / 연결 해제 / 이후 분할 |
| `src/components/editor/thread-status-chip.tsx` | 좌하단 "오버셋 N개 스토리" 칩 — tail 엔진 집계, 클릭 시 해당 프레임 선택+스크롤 (`thread-status-chip.test.tsx`) |
| `src/hooks/editor/use-editor-keyboard.ts` | `Ctrl/Cmd+Alt+Y` 연결선 토글 · `Ctrl/Cmd+Alt+PageUp/Down` 체인 이전/다음(+`Shift` 처음/끝) — 선택+`scrollIntoView` |
| `src/lib/editor-metadata.ts` | `showThreadConnectors?: boolean` 영속화 — 로드 시 매니저 복원, 토글 시 `onDirtyChange` |

`src/components/editor/editor-ribbon.tsx`(props + 텍스트 탭 렌더)와 `src/components/editor/ribbon/index.ts`도 배선한다.

**데이터/이벤트 계약**

- 스토리 조회는 `EditManager.getStories()` — `PageEngine.data.stories`는 폐기 레거시
  (항상 빈 값)이므로 사용 금지.
- 연결선 표시 토글은 엔진 `EditManager.showThreadConnectors`(휘발성) + 호스트
  프리퍼런스(`editorMetadata.showThreadConnectors`) 영속화.
- undo는 `threadChange` → `handleMutation` → `scheduleDataSync` → `pushSnapshot` 경로.
  `reject`는 스냅샷을 만들지 않는다. `pageData`가 `DocumentData.stories`를 포함하므로
  undo/redo는 `element.data` 재주입으로 동작한다.
- v1 링크 대상은 무소속/1프레임 스토리만 — 병합·동일 스토리 재정렬은 P6. 콘텐츠 보유
  대상 거절(`target-has-content`)은 `reject` 이벤트로 통보된다.

**검증**: `pnpm vitest run` — `thread-status-chip` 포함 **169/169**(10 files, P5 시점).
엔진 계약·검증은 `packages/layout-element/docs/TEXT_ENGINE.md` §28.7.

## Frame Lockup UI (지면편집)

여러 프레임을 하나의 단위로 선택·이동·정렬하는 **lockup(묶음)** UI. 엔진 계약은
`packages/layout-element/docs/ENGINE.md` § 15, 편집 상호작용은
`packages/layout-element/docs/EDITING_LAYOUT.md` § 14. 호스트는 엔진 API를
소비하고 명령 표면·undo만 배선한다.

| 파일 | 역할 |
|---|---|
| `src/lib/lockup-actions.ts` | `deriveLockupActionState` — 선택/검증 파생 단일 함수(`lockup`, `memberIds`, `canCreate`, `hasLockupMember`). 구조적 타입 확장 `LockupCapableManager` |
| `src/hooks/editor/use-lockup-actions.ts` | 선택 상태에서 생성/해제 핸들러 파생 |
| `src/hooks/editor/use-editor-context-menu.ts` | `묶음 만들기` / `묶음 풀기`, lockup 선택 시 role·영역맞춤·프레임 속성 비활성 |
| `src/components/editor/ribbon/frame-ribbon-group.tsx` | 프레임 탭 `묶음` 그룹 — 만들기/풀기. lockup 멤버 부분 선택 시 속성 컨트롤 비활성 |
| `src/hooks/editor/use-editor-keyboard.ts` | `Ctrl/Cmd+G` 묶기 · `Ctrl/Cmd+Shift+G` 풀기 |
| `src/components/editor/editor-shortcut-data.ts` | 단축키 도움말 등록 |
| `src/components/editor/popover/frame-style-dialog.tsx` | `lockupSelected` 시 개별 프레임 속성 비활성 |
| `src/hooks/editor/use-editor-popover-handlers.ts` | position 변경 시 `convertLockupPosition` 단위 변환 우선 · z-order는 `reorderSelectedLayouts` 위임 · 걸침 생성/확장/축소는 `applyCrossPageSpan` 위임 |
| `src/hooks/editor/use-editor-clipboard.ts` | 붙여넣기 `lockupId` 제거 + `pruneLockups()` |
| `src/components/editor/layout-editor.tsx` | `lockupChange`/`zOrderChange` 히스토리 배선 |

**계약**

- lockup 생성/해제/position/reparent는 모두 `EditManager` API 1회 호출 →
  문서 1회 커밋 → `lockupChange` 1회. 핸들러에서 스냅샷을 이중 push하지 않는다.
- 선택/검증은 `deriveLockupActionState`만 사용한다(context menu/keyboard/ribbon
  중복 계산 금지).
- lockup 멤버가 1개라도 선택에 포함되면 개별 프레임 속성 편집을 비활성화하고,
  z 재정렬은 "한 lockup 전체 선택"일 때만 유닛 규칙을 적용한다(혼합/다중
  lockup 무연산).
- `apps/layout-ui`는 패키지의 빌드된 `.d.ts`를 소비한다. 패키지 재빌드 전까지
  신규 lockup API는 구조적 타입 캐스트(`LockupCapableManager`)로 접근하며,
  재빌드 후 정식 타입으로 교체한다.

**검증**: `pnpm vitest run` — `layout-editor-utils` 11 (2026-11-13). z-order/
lockup 정책·걸침·transition은 `packages/layout-element/src/engine/`의
`z-order.test.ts`(21) · `z-order-engine.test.ts`(4) ·
`cross-page-transition.test.ts`(6) — 총 31 (2026-11-13).

## Frame Tree Panel (지면편집 — 프레임 탭)

우측 사이드바의 "프레임" 탭. **포커스된 면 1개**의 객체를 프레임 단위 계층으로
표시하고, 캔버스와 선택·삭제·z 정렬을 양방향 연동한다. 표시/숨김 눈(Eye) 토글도
이 패널이 소유한다.

| 파일 | 역할 |
|---|---|
| `src/components/editor/pane/frame-tree-model.ts` | 순수 모델 파생 — `FrameTreeNode`/`FrameTreeModel`, 유닛 구성·정렬, 접힘 상태, 플래시 서명, 평탄화. DOM 비의존 |
| `src/components/editor/pane/frame-tree-constants.ts` | 라벨·아이콘·`computeRenderZ` 미러·DnD 임계값 등 표시 전용 상수 |
| `src/components/editor/pane/frame-tree-pane.tsx` | 패널 상태 소유 — 선택 구독, 펼침/접힘, 플래시, DnD 상태머신, 삭제/더블클릭/눈 토글 핸들러 |
| `src/components/editor/pane/frame-tree-row.tsx` | 한 행 렌더 — chevron·아이콘·배지·눈 토글·삭제. 상태는 페인 소유 |
| `src/components/editor/pane/frame-tree-model.test.ts` · `frame-tree-pane.test.tsx` | 모델 파생·상호작용 테스트 |

**데이터 흐름 (단일 소스)**

- 구조·순서·lockup·걸침·가시성의 모든 변경은 `pageData` prop 갱신 하나로 수렴하고
  `buildFrameTreeModel`이 재파생된다. 패널은 구조 상태를 별도로 보관하지 않는다.
- 선택 하이라이트만 `layoutSelectionChange` 이벤트를 별도 구독한다(모델 재파생 없음).
- `readInbound(manager, activePageId)`가 포커스 면 `PageEngine.crossPageInbound`를
  읽어 상대면 유입 행을 만든다. `pageData` 신원 변경이 재판독 트리거다.
- 행 추가/삭제/z 변경 후 undo 스냅샷은 호스트(`layout-editor.tsx`)가 소유한다 —
  패널은 `pushSnapshot`을 호출하지 않는다.

**모델 파생 규칙**

| 규칙 | 값 |
|---|---|
| 표시 범위 | 포커스 면 1개 (`activePageId`) |
| 형제 정렬 | `renderZ` 내림차순(화면 앞순서가 위), 동률 시 `domIndex` 내림차순 |
| renderZ 미러 | `ad→91000`, `header→91001`, 그 외 `(zIndex ?? 0)+1` — 엔진 D-12의 표시 전용 미러 |
| lockup | 같은 부모의 유닛 목록에서 **1개 계층 노드**, 멤버는 `memberIds` 순. 멤버 행은 개별 드래그 금지 |
| 걸침 소유면 | 페이지 직속 자식 + `면 걸침` 배지(`destCount`) |
| 걸침 상대면 | `crossPageInbound` 중 `ownerPageNumber ≠ 현재면` → `span-inbound` 루트 행(소유면 프레임 id) |
| 콘텐츠 아이콘 | 자식 1개 타입(`text-frame`/`image`/`table`), 자식 배열/없음은 컨테이너/빈 프레임 |
| 라벨 | 텍스트 콘텐츠 미리보기(공백 정규화·28자) 없으면 역할 라벨 |
| `visible` | 프레임 행 `frame.visible !== false`, lockup 노드는 **전 멤버 AND**, span-inbound는 소유면 프레임 상태 |
| 드래그 가능 | `lock !== true` · `visible !== false` · `role`이 `ad`/`header` 아님 · span-inbound 아님 |

**상호작용 계약**

| 입력 | 동작 |
|---|---|
| 행 클릭 | `selectLayoutExclusive(frameId)` |
| Ctrl/Cmd+클릭 | id 집합 토글 후 `selectLayout([...ids])` |
| Shift+클릭 | 표시 순서 범위(직전 앵커~현재) `selectLayout([...rangeIds])` |
| lockup 노드/멤버 클릭 | `selectLockup(uid, additive)` — 멤버 행도 lockup 전체 선택 |
| span-inbound 클릭 | 소유면 프레임 id로 `selectLayoutExclusive` |
| 텍스트 행 더블클릭 | `textEditMode=true` + `focusTextFrame(하위 text-frame id)` |
| 삭제(🗑) | 대상 선택 보장 후 `onDeleteRequest()` 1회 — 실제 삭제·확인·undo는 호스트 기존 명령 |
| 눈 토글 | `setFrameVisibility(ids, !node.visible)` — lockup 헤더는 `memberFrameIds` 전체, span-inbound는 소유면 id. 숨김 행 `opacity-60`, DnD 원 금지, 행 클릭은 엔진 게이트가 `false` 반환(선택 no-op) |

**DnD 상태머신**

- `pointerdown`(draggable 행) → 이동 **3px** 초과 시 dragging → `pointerup` + 유효
  anchor면 `reorderLayoutsToPosition(frameIds, parentId, anchor)` 1회.
- 행 사각형 상/하반부로 `before`/`after` 판정. 다른 부모·span-inbound·비 draggable·
  자기 유닛·자기 자신은 무효(anchor `null`). 제자리(직전/직후)도 무효.
- `Escape`/무효 드롭은 무커밋. 드래그 시작 시 눌린 유닛을 선택해 자동 페이지
  포커스가 선택 추적을 유지한다. 다중 유닛 DnD는 v2.
- z 계산은 엔진 `buildRepositionDocument` 소유(`RULES.md#z-index`) — 호스트는
  방향/anchor만 전달하고 `zOrderChange`를 undo 스냅샷으로 소비한다.

**통합·게이팅**

- `editor-metadata`의 사이드바 탭 상태(`activeSidebarTab`)를 `editor-sidebar.tsx`가
  소비하고 `LayoutEditor`가 `pageData`·`activePageId`·`activePageNumber`·
  `onDeleteRequest`를 주입한다.
- 프레임 탭은 `role`이 `'layout' | 'template' | 'header'`일 때만 노출(광고·뷰어 v1 제외).
- 표 셀 내부 프레임은 v1에서 잎 노드(하강 없음).
- 키보드: `ArrowUp/Down` 로빙, `Enter`/`Space` 선택. 선택 자체는 undo 스냅샷을
  만들지 않는다.

**검증**: `pnpm vitest run` — `frame-tree-model.test.ts`(29) ·
`frame-tree-pane.test.tsx`(16) · `frame-tree-span-integration.test.ts`(2).
표시/숨김 화면·이벤트는 `packages/layout-element/scripts/verify-frame-visibility-browser.mjs`.

## Page Management (지면편집 — 페이지 탭)

우측 사이드바의 "페이지" 탭. 다중 면 문서의 **페이지 구조 연산**(추가·제거·순서변경·
면 번호 수정)을 소유한다. 페이지 스트립(스프레드 그리드 미니 셀)·포커스 추적 방식·
펼침면 설정은 기존 PagePane 기능이며, 본 섹션은 구조 연산 계약을 다룬다.

면 번호 데이터 모델(auto/explicit)의 단일 소스는 엔진 문서다 —
`packages/layout-element/docs/API.md` "페이지 배치와 `pageNumber`" +
`docs/ENGINE.md` § 14.1. 이력·근거는 `packages/layout-element/docs/FRAME_HISTORY.md` § 12.

| 파일 | 역할 |
|---|---|
| `src/components/editor/page-focus.ts` | 면 번호 단일 수렴점 — `toPageListItems`(유효 번호)·`sortPagesByEffectiveNumbers`·`assignPageNumbers`·`pushDuplicateNumbers`(밀기)·`collectCrossPageInvolvedPageIds`(걸침 경고 집합)·`buildPageStripRows`/`buildPageSpreadGroups`(스트립·마운트 그룹) |
| `src/components/editor/page-edit-ops.ts` | 순수 데이터 연산 — `insertPage`·`reorderPageAsAuto`·`resolveNumberAssignments`·`applyNumberAssignments`·`applyPushedNumbers`·`sortPages`. DOM 비의존 |
| `src/components/editor/pane/page-pane.tsx` | 스트립 패널 — 셀 렌더(실제 종횡비·ghost)·클릭/더블클릭·단일 드래그 상태머신·추가/제거/번호편집 버튼 |
| `src/components/editor/popover/page-add-dialog.tsx` (+ `page-add-form`·`page-add-preview`·`page-add-spec`·`use-page-style-options`) | 페이지 추가 사양 다이얼로그 — 면번호·용지 규격(`paper-size.ts` 프리셋)·여백·단·스타일 + `role="viewer"` 미리보기 |
| `src/components/editor/popover/page-number-dialog.tsx` | 면 번호 일괄 편집 — dirty 행만 배정(`buildPageNumberAssignments`), auto↔explicit 전환 감지 |
| `src/components/editor/popover/page-remove-confirm.tsx` | 제거 확인 — 걸침 경고 문구 포함 |
| `src/components/editor/paper-size.ts` | `PAPER_SIZE_PRESETS`·`findPresetName`(page-struct-dialog 공유) |

**연산 공통 절차 (`commitPages`)** — 모든 구조 연산은 `layout-editor.tsx`의
`commitPages(nextPages)`로 수렴한다:

1. `readElementDataSafe(element)` — flush-then-read(엔진 dirty 시 `ensureCommitted`).
2. `{ ...current, pages: nextPages }` 구성 — `current`/`current.pages`는 절대 mutate하지 않는다.
3. `applyProgressiveRendering` + `element.data = next` — **id 기반 reconcile + `layout()`**.
4. 적용 결과 재읽기 → `setDocumentData` → `pushSnapshot`(1연산 = 1스냅샷) → dirty.

- 신규 페이지 `id`는 **호스트가 `genUUID()`로 발급**한다 — 엔진 발급에 맡기면 주입 전
  id를 알 수 없어 포커스/스크롤이 불가능하다.
- 연산은 **데이터(전체 `pages` 배열, parked 포함)** 를 대상으로 한다 — DOM/마운트
  상태를 참조하지 않는다.

**충돌 해소 (auto/explicit 공존)** — auto 페이지를 explicit 페이지 사이에 삽입·드래그하면
유효 번호가 충돌할 수 있다(`[1,2,2]`·`[1,1,2]` — 스트립 셀 증발·캔버스 중첩의 원인).

| 연산 | 규칙 |
|---|---|
| 페이지 추가·드래그 | 정렬 후 `resolvePageNumberCollisions` → `pushDuplicateNumbers`(editedIds = 신규/드래그 페이지)로 뒤 explicit을 밀어 유일화. 번호 공백(gap)이 있으면 밀기 없이 그 칸을 채운다 |
| 면 번호 수정 | `assignPageNumbers`가 명시 배정 페이지의 삽입 위치를 **배정 전 초기 유효 번호** 기준으로 잡는다 — 미편집 auto는 explicit으로 고정하지 않고(불변식 I-2) 위치 파생으로 자연스럽게 밀리며 번호 하락이 없다. explicit-explicit 중복만 `pushDuplicateNumbers`가 해소("뒤로 밀겠습니까?" 확인 → 밀림 내역 `N면 → M면` 표시) |
| 드래그 순서변경 | 드래그된 explicit 페이지는 auto로 전환(`pageNumber` 키 삭제). `onReorderPages(orderedIds, draggedPageId)`가 드래그 주체를 **명시 전달**한다(제거 후 순서 역추산은 드래그되지 않은 explicit의 번호 소실 버그의 원인 — 금지) |

**PagePane 드래그 (v1 — 단일 페이지)**

| 규칙 | 값 |
|---|---|
| 시작 판정 | 셀 pointerdown(좌클릭) 후 이동 ≥ 3px. 미달은 클릭/더블클릭으로 간다(기존 선택·화면 이동 보존) |
| 드래그 중 | 삽입선 프리뷰만(데이터·스냅샷 미변경) |
| 드롭 대상 | 실제 셀(앞/뒤 절반 판정) · ghost 셀(다음 실존 페이지 앞 — **드래그 페이지 자신은 건너뛴다**) · 마지막 행 하단(끝) |
| 다중 선택 블록 이동 | 미지원 |

**걸침 경고 (`collectCrossPageInvolvedPageIds`)** — 제거·드롭 확정 전에 걸침 관여 면을
경고한다. 소유 면(직속 프레임에 `crossPage` descriptor) + 같은 행 우측 `destCount`
범위의 대상 면 — 한 페이지에 걸침 프레임이 여럿이면 **최대 `destCount`** 기준
(누락 불허, 과잉 허용). `element.data` 재주입이 `layout()`으로 걸침 재해석·소거를
자동 수행하므로 별도 엔진 호출은 금지.

**가상화 연계**

| 항목 | 동작 |
|---|---|
| 연산 대상 | 데이터 배열 — park 여부 무관. data setter 생성 분기는 parked id를 건너뛰어 `element.data = next`가 parked 페이지를 부활시키지 않는다 |
| 마운트 재수렴 | `setDocumentData` → `use-page-mount-manager`의 `structureKey`/`spreadGroups` 재계산 → `setGroups` + `refresh` |
| 신규 페이지 | `pendingFocusPageIdRef` effect가 새 페이지가 `focusPages`에 반영되면 `ensureSpreadMounted`(스프레드 원자 마운트) + `focusPage` + `revealPage` |

**금지 사항**

- `resolvePageEffectiveNumbers`를 엔진 밖에 재구현하지 않는다 — 반드시 `layout-element`
  export를 import(엔진 소스 변경 후 `pnpm build` dist 재빌드가 선행되어야 downstream이
  export를 본다).
- `pageNumber ?? index + 1`·`?? -1`·`?? MAX_SAFE_INTEGER`류 임시 폴백을 어떤 소비처에도
  새로 만들지 않는다.
- 페이지 구조 변경을 `appendChild`/`remove`·DOM 순서 조작으로 수행하지 않는다 — 반드시
  `element.data = {...}` 전체 교체 경로.
- `pageDataEqual`·`use-editor-history`는 수정 금지 — undo/redo는 기존 스냅샷 메커니즘
  그대로(auto/explicit 상태 = `pageNumber` 키 유무까지 복원).

**알려진 한계**

- 제거한 페이지의 textFrame이 `stories[].textFrameIds`에 잔류하면 `logger.warn`만 기록
  (스토리/프레임 자동 정리 없음 — 정리 정책은 오너 결정 필요).
- `page.setProps` op의 auto 복원은 DTO가 unset을 표현하지 못해 경고 발화 후 클라이언트
  히스토리에 의존한다.
- `pushDuplicateNumbers`는 고정점 루프로 `pages.length² + 100`회 상한 초과 시 `Error`를
  던진다(극단 입력 — 현재 매트릭스에서는 수렴).

**검증**: `pnpm vitest run` — `page-focus.test.ts` · `page-edit-ops.test.ts` ·
`page-number-dialog.test.tsx` · `use-page-focus.test.ts`. 엔진 정합성은
`packages/layout-element/scripts/README.md`(parked·가상화·걸침 계열).

## Agent Layout Session (지면편집 — AI)

사람이 지면을 편집하는 동안 AI 에이전트(MCP)가 같은 문서를 읽고 편집할 수 있도록 API의 레이아웃 세션 게이트웨이와 WebSocket으로 연결된다.

| 역할 | 경로 |
|------|------|
| WS 클라이언트 (접속·재연결·req 처리·session key 검증) | `src/lib/layout-session-client.ts` |
| op → 엔진 API 어댑터 (id 주소 지정, 배치 1회 push) | `src/lib/editor-commands.ts` |
| 요약 빌더 (페이지·프레임 인덱스, 80자 미리보기) | `src/lib/layout-summary.ts` |
| 승인/로그 패널 | `src/components/editor/agent-activity-panel.tsx` |
| 배선 | `src/components/editor/layout-editor.tsx` (`layoutSessionLayoutUid` prop, `useEditorHistory` `onSnapshotPushed`) |
| 진입 | `src/routes/editor/{-$uid}.tsx` — 편집 중(비 PRESS)일 때만 uid 전달 |

핵심 계약:

- **세션 키는 클라이언트 발급·메모리 보관**. 서버는 전달만 하며 저장하지 않는다.
- 모든 에이전트 쓰기는 `cmd.apply` → `editor-commands.applyLayoutOps` → `beginMutationBatch`/`endMutationBatch` → `pushSnapshot` 1회 + `revision+1`.
- `frame.move`/`frame.resize`/`text.replace` 는 엔진 이벤트가 없으므로 어댑터가 스냅샷/`notifyTextChange` 로 보정한다.
- 스냅샷에는 `id`/`actor`(`user` 또는 `agent:<agentKey>`)/`label` 메타가 추가되며, 기존 사람 undo/redo 본체는 변경하지 않는다.
- `revision` 은 `onSnapshotPushed` 에서 단조 증가하고, 사람 undo/redo도 +1 한다(에이전트 `baseRevision` 충돌 감지).
- 승인 범위(document/pages/frames) 밖 대상은 클라이언트가 `OP_NOT_ALLOWED` 로 거부한다.

---

## Decisions Log

| Date | Decision | Reason |
|------|----------|--------|
| 2025-07-08 | Initial setup | /init-ts-react |
| 2025-07-08 | No client-side routing | Layout UI is a single-purpose app |
| 2025-07-08 | shadcn/ui (Base UI backend) copied from system-ui | Visual consistency with system-ui |
| 2026-10-05 | UI components extracted to `@publix/ui` package | Single source of truth shared with system-ui |
| 2026-11-11 | 지면편집에 페이지 가상화 통합(스프레드 단위, `use-page-mount-manager` 훅) | 다중 면 문서 스케일 대응 — 뷰포트 밖 면 DOM을 마운트 윈도우로 교환, 엔진 트리·스레딩·printPostData는 유지 |
| 2026-11-11 | dev-playground 리소스 폴백(테스트 전용 우회) | 백엔드/인증 없는 개발 환경에서도 플레이그라운드 구동 — API 우선 → 실패 시 정적 폴백(색상 인라인 + vite dev 미들웨어 폰트), 프로덕션 빌드 무영향 |
| 2026-11-12 | 지면편집 스레드 편집 UI 통합(컨텍스트 메뉴·`ThreadRibbonGroup`·`ThreadStatusChip`·단축키·`editorMetadata` 영속화) | InDesign식 수동 스레딩 워크플로를 호스트에 노출 — 엔진 API·포트·연결선(P0~P4)은 `layout-element` 소유, 호스트는 소비만 한다 |
| 2026-11-13 | 지면편집 lockup(묶음) UI 통합(컨텍스트 메뉴·리본 `묶음` 그룹·`Ctrl/Cmd+G`·속성 비활성·z 유닛 재정렬) | 다중 프레임을 단일 유닛으로 선택·이동·정렬 — 엔진 데이터/연산은 `layout-element` 소유, 호스트는 명령 표면·속성 비활성·undo만 배선 |
| 2026-11-15 | 프레임 트리 패널 설계 문서를 본 문서로 흡수·제거 | 구현 완료·테스트로 계약이 고정되어 설계 문서를 단일 소스로 유지할 필요가 없어짐 — 모델/상호작용/z 정책/가시성 계약을 ARCHITECTURE로 통합 |
| 2026-11-18 | 페이지 관리(추가·제거·순서변경·면 번호 수정) 통합 + `docs/page-manage.md` 설계 문서를 본 문서로 흡수·제거 | auto 미저장 면 번호 모델(엔진 소유) 위에 구조 연산 배선 — 충돌은 밀기(`pushDuplicateNumbers`)로 해소하고, undo/redo·가상화는 기존 메커니즘 재사용. 계약은 "Page Management" 섹션으로 통합 |
| 2026-11-16 | AI 에이전트 레이아웃 세션(WS + op 어댑터 + 승인 패널) 통합 | 사람과 에이전트가 동시에 편집 — 문서 권위는 브라우저, 저장은 사람만. 에이전트 op는 id 주소 지정 + 배치 1회 undo, 세션 키는 클라이언트 메모리 전용 |
| 2025-07-08 | No ESLint | TypeScript 7 RC not yet supported by typescript-eslint |
| 2025-07-08 | TanStack Router (file-based) added | Future pages/routes needed; file-based routing scales well |