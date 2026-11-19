# @publix/layout-editor — 프레임 트리 패널 (프레임 탭)

우측 사이드바의 "프레임" 탭. **포커스된 면 1개**의 객체를 프레임 단위 계층으로 표시하고, 캔버스와 선택·삭제·z 정렬을 양방향 연동한다. 표시/숨김 눈(Eye) 토글도 이 패널이 소유한다.

> 본 문서는 `apps/cts/layout`의 아키텍처 문서에서 편집기 패키지 분리(2026-11-19)와 함께 이동되었다. 사이드바 패널 등록 계약은 [`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md).

---

## 파일

| 파일 | 역할 |
|---|---|
| `src/components/pane/frame-tree-model.ts` | 순수 모델 파생 — `FrameTreeNode`/`FrameTreeModel`, 유닛 구성·정렬, 접힘 상태, 플래시 서명, 평탄화. DOM 비의존 |
| `src/components/pane/frame-tree-constants.ts` | 라벨·아이콘·`computeRenderZ` 미러·DnD 임계값 등 표시 전용 상수 |
| `src/components/pane/frame-tree-pane.tsx` | 패널 상태 소유 — 선택 구독, 펼침/접힘, 플래시, DnD 상태머신, 삭제/더블클릭/눈 토글 핸들러 |
| `src/components/pane/frame-tree-row.tsx` | 한 행 렌더 — chevron·아이콘·배지·눈 토글·삭제. 상태는 페인 소유 |
| `src/components/pane/frame-tree-model.test.ts` · `frame-tree-pane.test.tsx` · `frame-tree-span-integration.test.ts` | 모델 파생·상호작용 테스트 |

## 데이터 흐름 (단일 소스)

- 구조·순서·lockup·걸침·가시성의 모든 변경은 `pageData` prop 갱신 하나로 수렴하고 `buildFrameTreeModel`이 재파생된다. 패널은 구조 상태를 별도로 보관하지 않는다.
- 선택 하이라이트만 `layoutSelectionChange` 이벤트를 별도 구독한다(모델 재파생 없음).
- `readInbound(manager, activePageId)`가 포커스 면 `PageEngine.crossPageInbound`를 읽어 상대면 유입 행을 만든다. `pageData` 신원 변경이 재판독 트리거다.
- 행 추가/삭제/z 변경 후 undo 스냅샷은 `LayoutEditor`가 소유한다 — 패널은 `pushSnapshot`을 호출하지 않는다.

## 모델 파생 규칙

| 규칙 | 값 |
|---|---|
| 표시 범위 | 포커스 면 1개 (`activePageId`) |
| 형제 정렬 | `renderZ` 내림차순(화면 앞순서가 위), 동률 시 `domIndex` 내림차순 |
| renderZ 미러 | `ad→91000`, `header→91001`, 그 외 `(zIndex ?? 0)+1` — 엔진의 표시 전용 미러 |
| lockup | 같은 부모의 유닛 목록에서 **1개 계층 노드**, 멤버는 `memberIds` 순. 멤버 행은 개별 드래그 금지 |
| 걸침 소유면 | 페이지 직속 자식 + `면 걸침` 배지(`destCount`) |
| 걸침 상대면 | `crossPageInbound` 중 `ownerPageNumber ≠ 현재면` → `span-inbound` 루트 행(소유면 프레임 id) |
| 콘텐츠 아이콘 | 자식 1개 타입(`text-frame`/`image`/`table`), 자식 배열/없음은 컨테이너/빈 프레임 |
| 라벨 | 텍스트 콘텐츠 미리보기(공백 정규화·28자) 없으면 역할 라벨 |
| `visible` | 프레임 행 `frame.visible !== false`, lockup 노드는 **전 멤버 AND**, span-inbound는 소유면 프레임 상태 |
| 드래그 가능 | `lock !== true` · `visible !== false` · `role`이 `ad`/`header` 아님 · span-inbound 아님 |

## 상호작용 계약

| 입력 | 동작 |
|---|---|
| 행 클릭 | `selectLayoutExclusive(frameId)` |
| Ctrl/Cmd+클릭 | id 집합 토글 후 `selectLayout([...ids])` |
| Shift+클릭 | 표시 순서 범위(직전 앵커~현재) `selectLayout([...rangeIds])` |
| lockup 노드/멤버 클릭 | `selectLockup(uid, additive)` — 멤버 행도 lockup 전체 선택 |
| span-inbound 클릭 | 소유면 프레임 id로 `selectLayoutExclusive` |
| 텍스트 행 더블클릭 | `textEditMode=true` + `focusTextFrame(하위 text-frame id)` |
| 삭제(🗑) | 대상 선택 보장 후 `onDeleteRequest()` 1회 — 실제 삭제·확인·undo는 편집기 기존 명령 |
| 눈 토글 | `setFrameVisibility(ids, !node.visible)` — lockup 헤더는 `memberFrameIds` 전체, span-inbound는 소유면 id. 숨김 행 `opacity-60`, DnD 원 금지, 행 클릭은 엔진 게이트가 `false` 반환(선택 no-op) |

## DnD 상태머신

- `pointerdown`(draggable 행) → 이동 **3px** 초과 시 dragging → `pointerup` + 유효 anchor면 `reorderLayoutsToPosition(frameIds, parentId, anchor)` 1회.
- 행 사각형 상/하반부로 `before`/`after` 판정. 다른 부모·span-inbound·비 draggable·자기 유닛·자기 자신은 무효(anchor `null`). 제자리(직전/직후)도 무효.
- `Escape`/무효 드롭은 무커밋. 드래그 시작 시 눌린 유닛을 선택해 자동 페이지 포커스가 선택 추적을 유지한다. 다중 유닛 DnD는 v2.
- z 계산은 엔진 `buildRepositionDocument` 소유(`RULES.md#z-index`) — 편집기는 방향/anchor만 전달하고 `zOrderChange`를 undo 스냅샷으로 소비한다.

## 통합·게이팅

- `editor-metadata`의 사이드바 탭 상태(`sidebarTab`)를 `editor-sidebar.tsx`가 소비하고 `LayoutEditor`가 `pageData`·`activePageId`·`activePageNumber`·`onDeleteRequest`를 주입한다.
- 프레임 탭은 `role`이 `'layout' | 'template' | 'header'`일 때만 노출(광고·뷰어 v1 제외) — role별 노출은 호스트의 `panels` 조립이 담당 ([`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md) §7).
- 표 셀 내부 프레임은 v1에서 잎 노드(하강 없음).
- 키보드: `ArrowUp/Down` 로빙, `Enter`/`Space` 선택. 선택 자체는 undo 스냅샷을 만들지 않는다.

## 검증

`pnpm vitest run` (패키지) — `frame-tree-model.test.ts` · `frame-tree-pane.test.tsx` · `frame-tree-span-integration.test.ts`. 표시/숨김 화면·이벤트는 `packages/layout-element/scripts/verify-frame-visibility-browser.mjs`.
