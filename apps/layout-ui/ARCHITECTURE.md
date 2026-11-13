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
| `src/hooks/editor/use-editor-popover-handlers.ts` | position 변경 시 `convertLockupPosition` 단위 변환 우선 |
| `src/components/editor/layout-editor-utils.ts` | `applyLockupZIndexOrderChange` — lockup 유닛 z 재정렬 |
| `src/hooks/editor/use-editor-clipboard.ts` | 붙여넣기 `lockupId` 제거 + `pruneLockups()` |
| `src/components/editor/layout-editor.tsx` | `lockupChange` 히스토리 배선 |
| `src/components/editor/lockup-z-order.test.ts` | 유닛 z 재정렬 회귀(vitest/jsdom) |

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

**검증**: `pnpm vitest run` — `lockup-z-order` 5 + `layout-editor-utils` 11 =
16/16 (2026-11-13). 엔진/브라우저 하네스는
`packages/layout-element/scripts/verify-lockup*.mjs`.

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
| 2025-07-08 | No ESLint | TypeScript 7 RC not yet supported by typescript-eslint |
| 2025-07-08 | TanStack Router (file-based) added | Future pages/routes needed; file-based routing scales well |