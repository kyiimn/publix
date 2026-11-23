# cts/layout — ARCHITECTURE.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · TanStack Router (file-based) · @publix/ui (shadcn/ui, Base UI) · Tailwind 4 · Zod 4
**Package Manager:** pnpm

## Project Structure

```
cts/layout/
├── src/
│   ├── routes/                 # File-based routes (auto-registered)
│   │   ├── __root.tsx          # Root layout route (<Outlet />)
│   │   ├── editor/ · ad-editor/ # 지면편집·광고지면편집 (LayoutEditor 호스트 조립)
│   │   ├── planner/ · desk/ · admin/ · print-control/
│   │   └── dev-playground.tsx
│   ├── components/
│   │   ├── panels/             # LayoutEditor 호스트 소유분 — desk 패널·지면 컨텍스트·패널 조립
│   │   └── {domain}/           # 페이지 3-file split (columns.tsx + {domain}-editor.tsx)
│   │                           #   ad · article · image · media · page-struct · text-style-preset ...
│   ├── hooks/                  # 앱 전용 훅 (use-unsaved-changes-guard, use-editor-uid-param-sync ...)
│   ├── contexts/               # 앱 전역 컨텍스트 (planner-media, route-search-memory, workspace ...)
│   ├── stores/                 # auth-store
│   ├── lib/                    # 앱 인프라 + LayoutEditor 호스트 계약 (아래 표)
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
| State | `src/stores/` + React Context (`src/contexts/`) |
| Shared types | `src/types/index.ts` |
| UI framework | `@publix/ui` (`packages/ui`) — components, data-table, hooks, `cn()` |
| 지면 편집기 | `@publix/layout-editor` (`packages/layout-editor`) — `LayoutEditor`, 에디터 훅, `UnitProvider`, 세션 클라이언트. 계약·설계는 `packages/layout-editor/docs/` |

## Data Flow

User action → Page → Custom hook → Store or Server Action → API → UI update

---

## Directory Barrels

Every component/icon directory exposes an `index.ts` barrel as its single import entry point
(`RULES.md#barrels`).

- External code imports the barrel: `import { UserDialog } from '@/components/user'`.
- Nested directories get their own barrel (e.g. `@/components/panels`).
- A barrel re-exports **only its own local modules** (`export * from './columns'`).
- **Never re-export a symbol a regular file merely imported** (no pass-through shims, e.g. `export { cn } from '@publix/ui'`).
- Inside a directory, import siblings via relative paths (`./`, `../`) to avoid circular imports.

## Layout Editor Integration (지면편집 — 호스트 소유분)

지면 편집기 본체(`LayoutEditor`·에디터 훅·아이콘·세션 클라이언트)는 **`@publix/layout-editor` 패키지**가 소유한다 — 편집기 내부 설계(스레딩·lockup·프레임트리·페이지관리·에이전트세션)는 패키지 문서가 단일 소스다 (`packages/layout-editor/docs/`). 앱은 백엔드 API·신문 도메인을 아는 **호스트 소유분**만 유지한다:

| 파일 | 역할 |
|---|---|
| `src/components/panels/{article,image,ad,page-pattern}-pane.tsx` | desk 컨텐츠 브라우저 패널 — `usePageInfo()` 소비, `useEditorPanelState`로 필터 지속화 |
| `src/components/panels/place-gun-helpers.ts` | desk DTO → `PlaceGunItem`(엔진 투영 타입) 매핑 |
| `src/components/panels/page-info-context.tsx` | `PageInfo`·`PageInfoProvider`·`usePageInfo` — 신문 지면 컨텍스트 (패키지는 무지) |
| `src/components/panels/panel-registrations.ts` | role별 사이드바 패널 조립표 — `buildEditorPanels(role)`·`buildDefaultSidebarTab(role)` (구 editor-sidebar 하드코딩 노출표 대체) |
| `src/components/panels/filter-defaults.ts` | 역할별 필터 기본값 (`PageInfo` 파생) |
| `src/lib/layout-loader.ts` | 앱 기동 로더 등록 — 엔진(`FontLoader`·`ColorRegistry`·`LayoutImageElement.urlLoader`) + `EditorResourceRegistry.register` 일괄 등록, `registerDevResourceFallbacks` |
| `src/lib/image-cache.ts` | `/storage/image\|ad/*` blob URL 캐시 (호스트 스토리지 API) — `imageUrlLoader`·`releaseLayoutImageCache`·`invalidateImageCache`·`reloadImageByUid` |
| `src/lib/place-gun-resolver.ts` | `resolvePlaceGunItem` 본체 — `/desk/*` 컨텐츠 조회, `PlaceGunSourceError`(패키지) 소비 |
| `src/lib/editor-metadata-legacy.ts` | 레거시 저장 데이터 매핑 — 구 desk 필터(`articleFilters` 등) → `panelStates` (구 저장값 복원 호환의 핵심) |
| `src/routes/editor/{-$uid}.tsx` · `ad-editor/{-$uid}.tsx` 등 9 렌더 사이트 | `panels` 조립 전달 + `<PageInfoProvider>` + `onSavePattern`(`savePagePatternForMedia`) + `resolvePlaceGunItem` + `layoutSessionResolveWsUrl` + `key={editingUid}`(지면 생명주기 격리) + 레거시 매핑 적용 |

**호스트 계약 요약** (전체는 `packages/layout-editor/docs/HOST_INTEGRATION.md`):

- 패키지는 `fetchApi`/`fetchBlob` 직접 호출과 `PageInfo`/`mediaUid` 참조가 **0건**이다 — API·도메인 주입은 전부 위 표의 호스트 파일이 담당한다.
- 앱 `src/index.css`에 `@source "../../../packages/layout-editor/src";` 필수 (누락 시 편집기 스타일 무실현).
- `UnitProvider`(패키지 export)를 admin/planner/print-control/editor/ad-editor 라우트에 마운트 — 단일 컨텍스트 인스턴스 유지.

---

## Named Style (명명 스타일 — 호스트 소유분)

명명 스타일의 엔진·편집기 계약은 `packages/layout-element/docs/NAMED_STYLE.md`가 단일 소스다. 이 앱은 호스트 소유분을 담당한다:

### 재주입 (host-wins, 로드 시 1회)

- `injectHostStyleResources(pageData)`(`src/routes/editor/{-$uid}.tsx`) — `EditorResourceRegistry.loadStylePresets()`/`loadColors()`를 로드해 `applyStyleResources(pageData, styles, colors)`로 문서에 전면 기록. `openLayout`과 개판(`handleCopyToEdition`) 양쪽이 공용 호출.
- 프리셋 → 정의 매핑: `{ uid, name, sort, textStyle, paragraphStyle }` → `NamedStyleDefinition`(`uid`는 버린다). `layout-loader.ts`의 `loadStylePresets`가 `sort`를 포함한다.

### 편집 중 실시간 반영 (focus/visibilitychange)

- 어드민(다른 탭/창)에서 스타일·색을 수정하고 편집 탭으로 복귀하면, `window focus`/`visibilitychange` 감지 시 `loadStylePresets()`/`loadColors()` 재조회 + `ColorRegistry.getInstance().init()` 재로드 후 `editorRef.current?.updateStyleResources(styles, colors)` 호출.
- `updateStyleResources`는 전체 재주입이 아니라 `styles`/`colors`만 교체하므로 undo/redo·포커스·커서가 보존된다(엔진 `LayoutDocumentElement.updateStyleResources` → 에디터 `LayoutEditorHandle.updateStyleResources`).

### 어드민 이름 불변 정책 (§10.1)

- 스타일 이름은 참조 토큰이라 생성 후 **불변**이다. `text-style-preset-editor.tsx` 편집 모드(`mode === 'edit'`)에서 이름 입력은 `disabled`로 잠근다.
- `routes/admin/text-style-preset/index.tsx`의 PATCH body에서 `name`을 제외해 `updateTextStylePresetSchema`와 일치시킨다.

---

## Decisions Log

| Date | Decision | Reason |
|------|----------|--------|
| 2025-07-08 | Initial setup | /init-ts-react |
| 2025-07-08 | No client-side routing | Layout UI is a single-purpose app |
| 2025-07-08 | shadcn/ui (Base UI backend) copied from system-ui | Visual consistency with system-ui |
| 2025-07-08 | No ESLint | TypeScript 7 RC not yet supported by typescript-eslint |
| 2025-07-08 | TanStack Router (file-based) added | Future pages/routes needed; file-based routing scales well |
| 2026-10-05 | UI components extracted to `@publix/ui` package | Single source of truth shared with system-ui |
| 2026-11-11 | 지면편집에 페이지 가상화 통합(스프레드 단위, `use-page-mount-manager` 훅) | 다중 면 문서 스케일 대응 — 뷰포트 밖 면 DOM을 마운트 윈도우로 교환, 엔진 트리·스레딩·printPostData는 유지 |
| 2026-11-11 | dev-playground 리소스 폴백(테스트 전용 우회) | 백엔드/인증 없는 개발 환경에서도 플레이그라운드 구동 — API 우선 → 실패 시 정적 폴백, 프로덕션 빌드 무영향 |
| 2026-11-12 | 지면편집 스레드 편집 UI 통합(컨텍스트 메뉴·`ThreadRibbonGroup`·`ThreadStatusChip`·단축키·`editorMetadata` 영속화) | InDesign식 수동 스레딩 워크플로 노출 — 엔진 API·포트·연결선은 `layout-element` 소유, 편집기는 소비만 |
| 2026-11-13 | 지면편집 lockup(묶음) UI 통합 | 다중 프레임을 단일 유닛으로 선택·이동·정렬 — 엔진 데이터/연산은 `layout-element` 소유, 편집기는 명령 표면·undo만 배선 |
| 2026-11-15 | 프레임 트리 패널 설계 문서 흡수·제거 | 구현 완료·테스트로 계약 고정 — 모델/상호작용 계약을 아키텍처 문서로 통합 |
| 2026-11-16 | AI 에이전트 레이아웃 세션(WS + op 어댑터 + 승인 패널) 통합 | 사람과 에이전트가 동시 편집 — 문서 권위는 브라우저, 저장은 사람만 |
| 2026-11-18 | 페이지 관리(추가·제거·순서변경·면 번호 수정) 통합 | auto 미저장 면 번호 모델(엔진 소유) 위에 구조 연산 배선 — 역행·중복 번호는 null 처리로 해소 |
| 2026-11-19 | **LayoutEditor 편집기 트리를 `@publix/layout-editor` 패키지로 분리** — 앱은 desk 패널·지면 컨텍스트·리소스 로더·레거시 매핑 등 호스트 소유분 유지 | 멀티호스트(신문/DTP) 재사용·단방향 의존·API(`fetchApi`/`fetchBlob`)·신문 도메인(`PageInfo`/`mediaUid`) 완전 분리 — `packages/layout-editor/docs/ARCHITECTURE.md` |
| 2026-11-19 | 편집기 내부 설계 섹션(스레딩·lockup·프레임트리·페이지관리·에이전트세션)을 패키지 `docs/`로 이동 | 편집기 소유 내용은 패키지 문서가 단일 소스 — 본 문서는 호스트 소유분만 다룬다 |
