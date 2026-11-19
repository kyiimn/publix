# @publix/layout-editor — 프레임 묶음 (Lockup) UI

여러 프레임을 하나의 단위로 선택·이동·정렬하는 **lockup(묶음)** UI. 엔진 계약은 `packages/layout-element/docs/ENGINE.md` § 15, 편집 상호작용은 `packages/layout-element/docs/EDITING_LAYOUT.md` § 14. 편집기는 엔진 API를 소비하고 명령 표면·undo만 배선한다.

> 본 문서는 `apps/cts/layout`의 아키텍처 문서에서 편집기 패키지 분리(2026-11-19)와 함께 이동되었다.

---

## 파일

| 파일 | 역할 |
|---|---|
| `src/lib/lockup-actions.ts` | `deriveLockupActionState` — 선택/검증 파생 단일 함수(`lockup`, `memberIds`, `canCreate`, `hasLockupMember`). 구조적 타입 확장 `LockupCapableManager` |
| `src/hooks/use-lockup-actions.ts` | 선택 상태에서 생성/해제 핸들러 파생 |
| `src/hooks/use-editor-context-menu.ts` | `묶음 만들기` / `묶음 풀기`, lockup 선택 시 role·영역맞춤·프레임 속성 비활성 |
| `src/components/ribbon/frame-ribbon-group.tsx` | 프레임 탭 `묶음` 그룹 — 만들기/풀기. lockup 멤버 부분 선택 시 속성 컨트롤 비활성 |
| `src/hooks/use-editor-keyboard.ts` | `Ctrl/Cmd+G` 묶기 · `Ctrl/Cmd+Shift+G` 풀기 |
| `src/components/toolbar/editor-shortcut-data.ts` | 단축키 도움말 등록 |
| `src/components/dialog/frame-style-dialog.tsx` | `lockupSelected` 시 개별 프레임 속성 비활성 |
| `src/hooks/use-editor-dialog-handlers.ts` | position 변경 시 `convertLockupPosition` 단위 변환 우선 · z-order는 `reorderSelectedLayouts` 위임 · 걸침 생성/확장/축소는 `applyCrossPageSpan` 위임 |
| `src/hooks/use-editor-clipboard.ts` | 붙여넣기 `lockupId` 제거 + `pruneLockups()` |
| `src/components/layout-editor.tsx` | `lockupChange`/`zOrderChange` 히스토리 배선 |

## 계약

- lockup 생성/해제/position/reparent는 모두 `EditManager` API 1회 호출 → 문서 1회 커밋 → `lockupChange` 1회. 핸들러에서 스냅샷을 이중 push하지 않는다.
- 선택/검증은 `deriveLockupActionState`만 사용한다(context menu/keyboard/ribbon 중복 계산 금지).
- lockup 멤버가 1개라도 선택에 포함되면 개별 프레임 속성 편집을 비활성화하고, z 재정렬은 "한 lockup 전체 선택"일 때만 유닛 규칙을 적용한다(혼합/다중 lockup 무연산).
- 본 패키지는 엔진(`layout-element`)의 **빌드된 dist**를 소비한다. 엔진 재빌드 전까지 신규 lockup API는 구조적 타입 캐스트(`LockupCapableManager`)로 접근하며, 재빌드 후 정식 타입으로 교체한다.

## 검증

`pnpm vitest run` (패키지) — `layout-editor-utils.test.ts` 포함. z-order/lockup 정책·걸침·transition은 엔진(`packages/layout-element/src/engine/`)의 `z-order.test.ts` · `z-order-engine.test.ts` · `cross-page-transition.test.ts`.
