# layout-editor — AGENTS.md

**Package:** `@publix/layout-editor`
**Package Manager:** pnpm
**Package role:** 지면 편집기 공유 패키지 — `layout-element` 엔진 위의 React 편집기(`LayoutEditor`), 에디터 훅, 조판 단위 변환, 편집기 메타데이터, 레이아웃 세션(MCP 에이전트) 클라이언트
**Architecture:** 멀티호스트(신문 `layout-ui` / 추후 DTP) 공유 — 피처 구성(`LayoutEditorFeatures`)으로 호스트별 기능 on/off
**Rules:** Coding standards → root [`RULES.md`](../../RULES.md)

---

## STRUCTURE

```
package.json            # main: ./src/index.ts (TS source, no build step)
tsconfig.json           # extends @publix/core/tsconfig/react-lib.json + @/* paths
vitest.config.ts        # jsdom + @ alias + CSS.escape setup
docs/                   # 설계 문서 (아래 FILE REFERENCES 표)
src/
├── index.ts                # 공개 배럴 — 유일한 공개면
├── test/setup.ts           # CSS.escape 폴리필
├── components/             # 편집기 컴포넌트 (목적별 그룹)
│   ├── index.ts            # 배럴
│   ├── layout-editor.tsx   # 메인 편집기 (루트)
│   ├── toolbar/            # editor-ribbon, editor-mode-toolbar, zoom-bar, thread-status-chip, editor-shortcut-data
│   ├── context-menu/       # context-menu, editor-context-menu
│   ├── text-style/         # text-style, named-style-selector, text-style-category-editor, text-style-preview-box, use-style-draft-state, sections/, text-style-briefing
│   ├── pattern/            # pattern-preview, element-pattern-dialog, style-pattern-dialog
│   ├── page/               # page-focus, page-edit-ops
│   ├── info/               # 정보 패널 해석·추적 — document-spec, frame-content, frame-info, use-info-tracking
│   ├── features/           # features.ts(LayoutEditorFeatures/프로파일/resolveFeatures) + features-context.tsx
│   ├── panel/              # panel-registry.ts(PanelRegistration/PanelSlotProps/BUILTIN_PANELS) + panels-state-context.tsx
│   ├── frame/              # frame-style, use-frame-draft-state, frame-style-category-editor, sections/, frame-position, frame-role, column-setting(+panel), paper-size, table-border-utils
│   ├── util/               # layout-editor-utils, mutation-batch
│   ├── pane/               # editor-sidebar(셸), info-pane, page-pane, frame-tree-*, frame-style-inspector-pane, text-style-inspector-pane, preflight-pane, place-gun-panel, sidebar-rail
│   ├── data-merge/         # DataMergeProvider(세션 상태), MergeDialog, PlacementOptionsDialog, OversetReportDialog, 배치 옵션 공용 필드
│   ├── dialog/             # 각종 다이얼로그 + agent-approval/shortcut-help/table-insert
│   └── ribbon/             # 리본 그룹
├── hooks/                  # 에디터 훅 (use-*.ts, build-role-menu-items.ts)
├── icons/                  # 에디터 툴바 전용 아이콘 (비공개)
├── lib/                    # units, editor-commands, editor-metadata, editor-resources,
│                           # layout-session-*, place-gun-source-error, data-merge(CSV 파서·DataMergeSource), ...
└── contexts/               # edit-manager-context, unit-context
```

## HOST CONTRACT (소비 앱 책임)

`@publix/layout-editor`는 **백엔드 API(`fetchApi`/`fetchBlob`)를 일절 직접 호출하지 않는 순수 UI/편집기 패키지**다. 소비 앱(`apps/cts/layout`)은 다음을 제공한다:

- **리소스 로더 등록 (`registerLayoutLoaders`)** — 앱 기동 시 엔진 로더(`FontLoader.registerLoader`, `ColorRegistry.registerLoader`, `LayoutImageElement.urlLoader = imageUrlLoader`)와 함께 `EditorResourceRegistry.register({ loadFonts, loadColors, loadStylePresets, loadUnitConfig, releaseImageCache })`를 등록한다. 이미지 캐시(`lib/image-cache.ts`)는 `/storage/image|ad/*`를 호출하므로 호스트 앱이 소유한다.
- **사이드바 패널 조립(`panels`)** — `PanelRegistration[]`을 `LayoutEditor.panels`로 전달. 내장은 info/page/frame/frame-props/style/preflight/index/cross-references/book(`BUILTIN_PANELS`, `info`가 맨 앞); 기사/화상/패턴/광고는 호스트(desk 도메인)가 `components/panels/`에서 제공하며, 신문 지면 컨텍스트(`PageInfo`)는 호스트 `PageInfoProvider`/`usePageInfo`로 공급한다.
- **`onSavePattern`** — 우클릭 컨텍스트 메뉴의 요소/스타일 패턴 저장(`SavePatternRequest`)을 호스트 도메인(예: 신문 `mediaUid` 포함 `/editor/page-pattern` POST)이 수행하도록 주입한다.
- **`resolvePlaceGunItem`** — `placeGun.place` op의 콘텐츠 fetch(desk 도메인)를 주입. 미주입 시 place op는 에러로 강등된다.
- **`layoutSessionResolveWsUrl`** — layout 세션 WS URL 리졸버(배포 origin 주입). 미주입 시 위치 기반 기본값.
- **데이터 병합(`features.dataMerge`)** — `onMergeOutput`(병합 문서의 저장·현재 문서 교체·내보내기 결정), `onReportOverset`(호스트 폰트·색상 리소스로 엔진 `detectOversetText`를 실행해 리포트 반환), 선택으로 `onSelectDataSource`(로컬 CSV 대신 서버 데이터 소스)를 주입한다. 리본 진입이므로 패널 등록은 불필요하다. 상세는 `docs/HOST_INTEGRATION.md` §12.
- **`@source` 지시문** — 앱 `index.css`에 `@source "../../../packages/layout-editor/src";` 필수(누락 시 패키지 스타일 무실현). `@import "../../../packages/layout-editor/src/editor-overlays.css";`도 `theme.css` import 직후에 포함한다(누락 시 parked 페이지 플레이스홀더·프레임 트리 플래시·DnD 삽입선 스타일 무실현).

## PANEL REGISTRY CONTRACT (D-1)

- `PanelRegistration = { key, label, icon?, component }` — `component`는 `React.ComponentType<PanelSlotProps>`.
- `PanelSlotProps = { pageData?, sidebarOpen }` — 컨텍스트(EditManager/Units/Features 및 호스트 고유 컨텍스트)는 Provider로 공급된다. (`PageInfo` 등 신문 도메인 구조체는 패키지가 알지 못하며 호스트 `PageInfoProvider`가 호스트 패널에 직접 공급한다.)
- `BUILTIN_PANELS` = page/frame/frame-props/style/preflight — 사이드바가 `component` 대신 pass-through props(`pagePane`/`frameTreePane`/`frameInspectorPane`/`styleInspectorPane`/`preflightPane`)로 렌더한다.
- `defaultSidebarTab?: string` — 저장된 `sidebarTab`이 없을 때 사용할 기본 활성 탭 키(역할별 기본 탭은 호스트가 전달).
- `useEditorPanelState<T>(key)` — 패널 UI 상태(예: 검색 필터)를 키 단위로 읽고 쓴다. `EditorMetadata.panelStates`로 지속화된다.
- 레거시 저장 데이터 호환: 앱의 `lib/editor-metadata-legacy.ts`가 구 desk 필터를 `panelStates`로 매핑한다.

## FEATURE CONFIGURATION (D-7)

- `LayoutEditorFeatures = { pages?, crossPageSpan?, bleed?, masterPages?, absoluteInsertDefault?, rulersAndGuides?, alignAndDistribute?, styleAndColorEditing?, lineTool?, lists?, findReplace?, tableAutoGrowAndSplit?, toc?, footnotes?, index?, crossReferences?, dataMerge? }` — 전체 필드·게이팅 포인트는 `docs/FEATURES.md`가 단일 소스다.
- `resolveFeatures(features)` — 유일한 병합 지점(미지정 필드는 기본값).
- 프로파일: `NEWSPAPER_PROFILE`(DTP성 기능 OFF·정적 기본) / `DTP_PROFILE`(전체 ON·절대 기본) / `DEFAULT_FEATURES`(전체 ON·정적 기본 — 현행 기본). `absoluteInsertDefault`만 프로파일별로 값이 갈린다(신문=false, DTP=true, 기본=false).
- `features.pages === false` → 사이드바 'page' 패널 비노출. `features.crossPageSpan === false` → 엔진 `crossPageSpan` 플래그 OFF(걸침 UI는 엔진 플래그를 따라온다). `features.findReplace === false`(또는 뷰어 모드) → `Ctrl/Cmd+F`·홈 리본 버튼·찾기/바꾸기 다이얼로그 비노출. 나머지 피처는 진입점 비노출로 국소 게이팅한다(`docs/FEATURES.md` §3).

## COMMANDS

| Purpose     | Command             | Where       |
| ----------- | ------------------- | ----------- |
| Type check  | `pnpm tsc --noEmit` | package dir |
| Test        | `pnpm vitest run`   | package dir |

No build step — consumed as TypeScript source via `main: ./src/index.ts`.

## SAFETY & PERMISSIONS

**Autonomous:** read files, `pnpm tsc --noEmit`, single test file.
**Require approval:** `pnpm add/remove`, file/directory deletion, public API changes (prop removals/renames).
**`layout-element` 수정 금지** — 엔진은 의존으로만 소비한다 (루트 AGENTS.md 규칙).

## FILE REFERENCES

```
@AGENTS.md           # this file
@../../RULES.md      # root coding rules (required)
```

| Task                    | Anchor                                   |
| ----------------------- | ---------------------------------------- |
| Writing/editing code    | `../../RULES.md#code-standards`          |
| Logger                  | `../../RULES.md#logger`                  |
| DTO / API types         | `../../RULES.md#dto`                     |
| Typesetting units       | `../../RULES.md#units`                   |
| z-index policy          | `../../RULES.md#z-index`                 |
| 아키텍처·핵심 원칙·추출 이력 | `docs/ARCHITECTURE.md`              |
| 호스트 통합 계약 (리소스 로더·WS·도메인 주입·@source) | `docs/HOST_INTEGRATION.md` |
| 사이드바 패널 레지스트리·상태 지속화·레거시 매핑 | `docs/PANEL_REGISTRY.md` |
| 프리플라이트 엔진·검수 패널 (35규칙·프로파일·글자 단위 잘림) | `docs/PREFLIGHT.md` |
| 피처 구성 (LayoutEditorFeatures·게이팅) | `docs/FEATURES.md` |
| 인앱 스타일·색상 편집 (document-wins·명명 스타일·CMYK 스와치·Clear/Redefine·TextStyleCategoryEditor) | `docs/STYLE_AND_COLOR_EDITING.md` |
| 프레임 속성 편집 (FrameStyleCategoryEditor·6원자 섹션·frame-props 패널·도형/직선) | `docs/FRAME_PROPERTIES.md` |
| 이미지 스타일 편집 (ImageStyleRibbonGroup·ImageStyleDialog·objectFit·반전 flipX/flipY·개별 회전 rotation) | `docs/IMAGE_STYLE_EDITING.md` |
| 편집기 UI 설계 (스레딩·묶음·프레임트리·페이지관리·에이전트세션) | `docs/THREAD_EDITING.md` · `docs/LOCKUP.md` · `docs/FRAME_TREE_PANEL.md` · `docs/PAGE_MANAGEMENT.md` · `docs/AGENT_SESSION.md` |
| 공용 UI 설계·UX·프로그래밍 표준 (토큰·컴포넌트·편집기 예외) | `../../DESIGNS.md` (repo root) |
