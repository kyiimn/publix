# @publix/layout-editor — 스레드 편집 UI (지면편집)

수동 스레딩 UI는 엔진(`layout-element`)이 소유한 API·포트·드래그·연결선을 **소비만** 한다. 본 패키지(편집기 UI 레이어)는 메뉴/리본/칩/단축키/프리퍼런스와 undo 연동을 담당한다.

> 본 문서는 `apps/cts/layout`의 아키텍처 문서에서 편집기 패키지 분리(2026-11-19)와 함께 이동되었다. 엔진 계약은 `packages/layout-element/docs/TEXT_ENGINE.md` §28.7.

---

## 파일

| 파일 | 역할 |
|---|---|
| `src/components/layout-editor.tsx` | `threadChange` → `handleMutation`(reject 무시) **undo 스냅샷**. `showThreadConnectors` 상태/이펙트/메타데이터/prop 배선. 연결 해제·이후 분할·선택 순서 연결 핸들러. `ThreadStatusChip` 렌더 |
| `src/hooks/use-editor-context-menu.ts` | 텍스트프레임 대상 `스레드` 서브메뉴 — `선택 순서대로 연결`(2+ 선택, 문서 순서 정렬) / `연결 해제` / `이후 분할` / `이전 프레임으로` / `다음 프레임으로` (`getThreadState` 기반 조건부) |
| `src/components/ribbon/thread-ribbon-group.tsx` | 텍스트 탭 `스레드` 그룹 — 연결선 토글(Eye/EyeOff) / 선택 연결 / 연결 해제 / 이후 분할 |
| `src/components/toolbar/thread-status-chip.tsx` | 좌하단 "오버셋 N개 스토리" 칩 — tail 엔진 집계, 클릭 시 해당 프레임 선택+스크롤 (`thread-status-chip.test.tsx`) |
| `src/hooks/use-editor-keyboard.ts` | `Ctrl/Cmd+Alt+Y` 연결선 토글 · `Ctrl/Cmd+Alt+PageUp/Down` 체인 이전/다음(+`Shift` 처음/끝) — 선택+`scrollIntoView` |
| `src/lib/editor-metadata.ts` | `showThreadConnectors?: boolean` 영속화 — 로드 시 매니저 복원, 토글 시 `onDirtyChange` |

`src/components/toolbar/editor-ribbon.tsx`(props + 텍스트 탭 렌더)와 `src/components/ribbon/index.ts`도 배선한다.

## 데이터/이벤트 계약

- 스토리 조회는 `EditManager.getStories()` — `PageEngine.data.stories`는 폐기 레거시(항상 빈 값)이므로 사용 금지.
- 연결선 표시 토글은 엔진 `EditManager.showThreadConnectors`(휘발성) + 편집기 프리퍼런스(`editorMetadata.showThreadConnectors`) 영속화.
- undo는 `threadChange` → `handleMutation` → `scheduleDataSync` → `pushSnapshot` 경로. `reject`는 스냅샷을 만들지 않는다. `pageData`가 `DocumentData.stories`를 포함하므로 undo/redo는 `element.data` 재주입으로 동작한다.
- v1 링크 대상은 무소속/1프레임 스토리만 — 병합·동일 스토리 재정렬은 엔진 후속 과제. 콘텐츠 보유 대상 거절(`target-has-content`)은 `reject` 이벤트로 통보된다.

## 검증

`pnpm vitest run` (패키지) — `thread-status-chip.test.tsx` 포함. 엔진 계약·검증은 `packages/layout-element/docs/TEXT_ENGINE.md` §28.7.
