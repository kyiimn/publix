# @publix/layout-editor — 아키텍처

**역할:** `layout-element` 엔진 위의 React 지면 편집기(`LayoutEditor`) 공유 패키지 — 편집기 컴포넌트·훅·조판 단위 변환·편집기 메타데이터·레이아웃 세션(MCP 에이전트) 클라이언트
**소비 방식:** TS 소스 직소비 (`main: ./src/index.ts`, 빌드 단계 없음) — `@publix/ui`·`@publix/dto` 방식 준용
**호스트:** 신문 `apps/cts/layout` (현행) · 추후 DTP 앱 — 피처 구성(`FEATURES.md`)·패널 조립(`PANEL_REGISTRY.md`)으로 호스트별 차이화

관련 문서: [`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md) (호스트 통합 계약) · [`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md) (사이드바 패널) · [`FEATURES.md`](./FEATURES.md) (피처 구성) · [`STYLE_AND_COLOR_EDITING.md`](./STYLE_AND_COLOR_EDITING.md) (인앱 스타일·색상 편집) · [`FRAME_PROPERTIES.md`](./FRAME_PROPERTIES.md) (프레임 속성 편집) · [`IMAGE_STYLE_EDITING.md`](./IMAGE_STYLE_EDITING.md) (이미지 스타일 편집) · [`THREAD_EDITING.md`](./THREAD_EDITING.md) · [`LOCKUP.md`](./LOCKUP.md) · [`FRAME_TREE_PANEL.md`](./FRAME_TREE_PANEL.md) · [`PAGE_MANAGEMENT.md`](./PAGE_MANAGEMENT.md) · [`AGENT_SESSION.md`](./AGENT_SESSION.md)

---

## 1. 배경 및 목표

지면 편집기(`LayoutEditor`)는 원래 `apps/cts/layout` 내부의 컴포넌트·훅·lib·컨텍스트에 걸친 대규모 트리였으며, 앱의 다른 도메인(routes, desk 컴포넌트)과 얽혀 있었다. 이를 **독립 공유 패키지 `@publix/layout-editor`로 분리**하여:

- 편집기 도메인을 앱에서 격리해 의존 방향을 단방향으로 만든다 (`apps/cts/layout` → `@publix/layout-editor` → `layout-element`/`@publix/ui`/`@publix/core`/`@publix/dto`).
- `@publix/ui`가 레이아웃 엔진에 의존하지 않게 유지한다 (`system-ui` 등 타 앱에 엔진이 전이되지 않음).
- 편집기 재사용(타 앱/타 화면)과 단독 테스트를 가능하게 한다.

**멀티호스트 동기**: `layout-ui`는 신문편집에 최적화되어 있다. 걸침프레임(cross-page span)·멀티 페이지·페이지 패널은 신문편집에는 불필요하고 **추후 DTP 앱 확장을 위해 만든 기능**이다. 별도 DTP 프로젝트가 `LayoutEditor`를 공유하게 되며, 그때 호스트별 피처 토글(신문: 페이지 기능 OFF, DTP: ON)이 필요하다. 따라서 패키지는 (a) 두 개 이상 호스트의 소비를 전제로 설계되고 (b) 피처 구성 인터페이스(`FEATURES.md`)를 공개한다.

## 2. 확정된 결정사항 (2026-11-19)

| 항목 | 결정 |
| --- | --- |
| 패키지명 | `@publix/layout-editor` (스코프 네이밍, `private: true`) |
| 패키지 방식 | TS 소스 직소비 (`main: ./src/index.ts`, 빌드 없음) — `layout-element` 방식(dist 빌드)은 UI 레이어에 부적합 |
| API 호출 | **패키지 내 직접 API 호출(`fetchApi`/`fetchBlob`) 완전 배제** — 백엔드 경로(`/code/*`, `/storage/*`, `/editor/*`, `/desk/*`)를 일절 모른다. 글꼴/색상/스타일프리셋/조판단위/이미지캐시해제는 `EditorResourceRegistry.register`로, 패턴 저장은 `onSavePattern` prop으로, 플레이스건 조회는 `resolvePlaceGunItem` prop으로 호스트가 주입 |
| 신문 도메인 | **`PageInfo`·`mediaUid` 완전 배제** — 지면 컨텍스트는 호스트 전용 `PageInfoProvider`/`usePageInfo`가 공급 |
| desk 패널 | **호스트 소유 + 재조립형 패널 레지스트리** — 기사/이미지/광고/페이지패턴 패널은 호스트 소유, page·frame·place-gun은 패키지 내장. 사이드바는 호스트가 `panels` prop으로 재조립 (`PANEL_REGISTRY.md`) |
| 패널 상태 | `EditorMetadata.panelStates` 제네릭 bag + `useEditorPanelState` 훅 — desk 필터 타입 제거, 레거시 저장 데이터는 호스트 매핑 어댑터로 호환 |
| 피처 구성 | `features` prop + 컨텍스트 — 신문/DTP 호스트가 걸침·멀티 페이지 등을 on/off. 기본값은 전부 ON (`FEATURES.md`) |
| AI 틀넘침 맞춤 | **에디터에서 제거 (2026-11-19)** — MCP 에이전트(`text.replace` op)로 대체 가능하고 AI 사용 여부가 `MediaAIInfo`(media 스키마)에 결정되어 독립성을 침해 |
| `layout-element` | 수정 없음, 의존만 (`workspace:*`) — 엔진 수정은 별도 승인 규정 |
| `layout-session-client` | 패키지 포함. 단, WS URL 해석은 주입형 리졸버 (D-2) |

## 3. 아키텍처 원칙

### 3.1 순수 UI/편집기 패키지 (API·도메인 완전 분리)

초기에는 공유 클라이언트(`fetchApi`/`fetchBlob`)를 패키지 내부에서 직접 호출해도 무방하다고 보았으나, **최종 아키텍처 검토(2026-11-19)에서 패키지를 백엔드 경로·신문 도메인으로부터 완전히 독립된 순수 UI/편집기 패키지로 격리**했다:

1. **직접 API 호출 0건**: `layout-element` 엔진의 `FontLoader.registerLoader` / `ColorRegistry.registerLoader`와 동일한 의존성 역전(IoC) 패턴으로 `EditorResourceRegistry`(`src/lib/editor-resources.ts`)를 도입. 글꼴(`loadFonts`)·색상(`loadColors`)·스타일 프리셋(`loadStylePresets`)·조판 단위(`loadUnitConfig`)·언마운트 이미지 캐시 해제(`releaseImageCache`)는 전부 호스트가 주입한다. `/storage/image|ad/*`를 호출하는 `image-cache.ts`는 패키지로 이동하지 않고 **호스트(`apps/cts/layout/src/lib/image-cache.ts`)에 잔류**한다.
2. **신문 도메인 구조체 0건**: 신문 지면 정보(`PageInfo`: 매체·발행일·판·섹션·면번호 등)는 `LayoutEditorProps`·`EditorSidebarProps`·`PanelSlotProps`에서 완전히 제거하고 호스트 전용 컨텍스트(`apps/cts/layout/src/components/panels/page-info-context.tsx`)로 격리. 패턴 저장(`/editor/page-pattern` POST, `mediaUid` 필요)도 `onSavePattern` 콜백으로 호스트가 주입한다.

### 3.2 앱 결합 5종과 처리 방침

분리 조사에서 확인된 앱 결합과 최종 처리:

| # | 결합 | 처리 |
| --- | --- | --- |
| A | desk 패널 4종(article/image/ad/page-pattern)·desk 폼·플레이스건 DTO 매핑·신문 지면 정보(`PageInfo`/`mediaUid`) | **패널 호스트 분리 + 재조립형 레지스트리** — 앱 `components/panels/` 소유, `PageInfo`는 호스트 `PageInfoProvider`, 패턴 저장은 `onSavePattern`, 플레이스건은 `PlaceGunItem`(엔진 투영 타입) + `resolvePlaceGunItem` |
| B | WS URL의 `process.env.VITE_API_ORIGIN` 직접 접근 (잠재 브라우저 결함) | **주입형 리졸버로 교체** (`HOST_INTEGRATION.md` §3) |
| C | 이미지 blob URL 캐시 및 에디터 `/code/*` 리소스 조회 | **`image-cache.ts` 호스트 잔류 + `EditorResourceRegistry` 의존성 역전** (`HOST_INTEGRATION.md` §2) |
| D | `useSelectDefault` / `pxToMm` / `getMimeType` (제네릭 유틸) | 각각 `@publix/ui`, `@publix/core`로 승격 |
| E | AI 틀넘침 자동 맞춤 (`editor-ai`·`use-ai-fit-loop`) | **완전 제거** (2026-11-19, MCP 대체·`MediaAIInfo` 결합) |

### 3.3 `useUnits`는 앱 전역이며 로더는 주입된다

`contexts/unit-context.tsx`는 admin/planner/print-control/editor/ad-editor 라우트에 마운트되며, 에디터 외부(호스트의 `text-style-preset/*`, `unit-info/*` 컴포넌트)도 `useUnits`를 소비한다. 따라서 **컨텍스트 모듈 자체를 패키지가 소유**하고 앱은 패키지의 `UnitProvider`/`useUnits`를 import한다(단일 컨텍스트 인스턴스 유지 — React 컨텍스트 동일성은 모듈 인스턴스로 결정). 단위 설정 조회는 `EditorResourceRegistry.loadUnitConfig()`로 주입받는다.

### 3.4 자기완결성 (Self-containment)

패키지 소스는 **오직** `@publix/core`, `@publix/dto`, `@publix/ui`, `layout-element(+ /react)`, `lucide-react`, `@mui/icons-material`, `react`, 그리고 내부 상대경로만 import하며, **`fetchApi`/`fetchBlob` 직접 호출 및 `PageInfo`/`mediaUid` 참조가 0건**이다. 이 불변식은 유지 검증으로 상시 확인한다 (`HOST_INTEGRATION.md` §9).

### 3.5 `PlaceGunItem`은 엔진 소유의 투영(projection) 타입이다

`layout-element`의 `PlaceGunItem`은 `{ contentType, subType, title, sourceId, content }`이며 `content`는 4종 유니온(Article/Image/ElementPattern/StylePattern)이다. 호스트의 `place-gun-helpers`가 desk DTO에서 이 값들만 **투영**하고, 배치는 이 스냅숏을 주입한다(재조회 없음 — uid 재조회는 세션의 `resolvePlaceGunItem`이 그 시점에만 수행). 따라서 **호스트 컨텐츠 모델(DTO)이 바뀌어도 에디터 코어·엔진은 무영향**이며, 패널 계약의 경계 타입은 `PlaceGunItem`(엔진 타입)이다. `PlaceGunContentType`/`SubType` union 확장(완전히 새 컨텐츠 종류)은 `layout-element` 수정 영역(승인 필요)이다.

## 4. 의존성 그래프

```
apps/cts/layout ──> @publix/layout-editor ──> layout-element (수정 없음)
                         │                   └─> @publix/ui
                         └─> @publix/core, @publix/dto
```

- `@publix/ui`는 `@publix/layout-editor`를 import하지 않는다 → 순환 없음.
- `apps/cts/system`는 `@publix/layout-editor`를 의존하지 않는다 → 엔진 전이 없음.

## 5. 패키지 레이아웃

```
packages/layout-editor/
├── AGENTS.md                     # 에이전트 규정 (구조·명령·계약 요약)
├── docs/                         # 설계 문서 (본 디렉터리)
├── package.json                  # main: ./src/index.ts
├── tsconfig.json                 # extends @publix/core/tsconfig/react-lib.json
├── vitest.config.ts              # jsdom + 내부 alias + CSS.escape setup
└── src/
    ├── index.ts                  # 공개 배럴 — 유일한 공개면
    ├── test/setup.ts             # CSS.escape 폴리필
    ├── components/
    │   ├── index.ts              # 배럴
    │   ├── layout-editor.tsx     # 메인 편집기 (루트)
    │   ├── toolbar/              # editor-ribbon, editor-mode-toolbar, zoom-bar, thread-status-chip, editor-shortcut-data
    │   ├── context-menu/         # context-menu, editor-context-menu
    │   ├── text-style/           # text-style, named-style-selector, text-style-category-editor, text-style-preview-box, use-style-draft-state, sections/, text-style-briefing
    │   ├── pattern/              # pattern-preview, element-pattern-dialog, style-pattern-dialog
    │   ├── page/                 # page-focus, page-edit-ops
    │   ├── info/                 # 정보 패널 해석·추적 — document-spec, frame-content, frame-info, use-info-tracking
    │   ├── features/             # features.ts + features-context.tsx (피처 구성)
    │   ├── panel/                # panel-registry.ts + panels-state-context.tsx (패널 레지스트리)
    │   ├── frame/                # frame-style, use-frame-draft-state, frame-style-category-editor, sections/, frame-position, frame-role, column-setting(+panel), paper-size, table-border-utils
    │   ├── util/                 # layout-editor-utils, mutation-batch
    │   ├── pane/                 # editor-sidebar(셸), info-pane, page-pane, frame-tree-*, frame-style-inspector-pane, text-style-inspector-pane, preflight-pane, place-gun-panel, sidebar-rail
    │   ├── dialog/               # 각종 다이얼로그 (구 popover) + agent-approval/shortcut-help/table-insert
    │   └── ribbon/               # 리본 그룹
    ├── hooks/                    # use-*.ts, build-role-menu-items.ts
    ├── icons/                    # 에디터 툴바 전용 아이콘 (비공개)
    ├── lib/                      # units, editor-commands, editor-metadata, editor-resources,
    │                             # layout-session-*, layout-summary, lockup-actions, pattern-data,
    │                             # place-gun-source-error, read-page-data, space-scan, document-walk
    └── contexts/                 # edit-manager-context, unit-context, document-resources-context(색상 단일 소스)
```

> **레이아웃 규칙**: 패키지 자체가 editor이므로 `components/editor/`·`hooks/editor/` 중첩은 없다(초안에서 제거됨). `components/popover/`는 구현이 전부 다이얼로그여서 `components/dialog/`로 개명했고 `use-editor-popover-handlers`도 `use-editor-dialog-handlers`로 개명했다. 공개 배럴(`index.ts`)과 호스트 import는 무영향.

## 6. 소유권 분할 (패키지 vs 호스트)

| 패키지 (`@publix/layout-editor`) | 호스트 (`apps/cts/layout`) |
| --- | --- |
| 사이드바 셸(`EditorSidebar` — 레지스트리 구동), info 패널, page 패널, frame-tree 패널, `PlaceGunPanel`, `pattern-preview`, 편집기 컴포넌트·훅·아이콘 전부, `EditorResourceRegistry`, `UnitProvider`/`useUnits`, 세션 클라이언트(`layout-session-client`), `PlaceGunSourceError` | `components/panels/`: article·image·ad·page-pattern 패널 + `place-gun-helpers` + `page-info-context`(`PageInfoProvider`/`usePageInfo`) + `panel-registrations`(role별 조립) · `lib/image-cache.ts` · `lib/place-gun-resolver.ts` · `lib/layout-loader.ts`(로더 등록) · `lib/editor-metadata-legacy.ts`(레거시 매핑) |

호스트가 제공해야 하는 전체 계약은 [`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md)을, 사이드바 조립·상태 지속화는 [`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md)을 본다.

## 7. 추출 이력 (2026-11-19)

`apps/cts/layout`의 편집기 트리(components/hooks/icons/lib/contexts)를 분리했다. 핵심 경로:

1. **공유 패키지 승격**: `useSelectDefault` → `@publix/ui`, `getMimeType`·`pxToMm` → `@publix/core`.
2. **사전 리팩터**: desk 패널 4종 호스트 격리(D-1), WS 주입형 리졸버(D-2), `image-cache.ts` 호스트 분리 + `EditorResourceRegistry` 도입(D-3), `unit-context` 이동(D-6), 피처 구성(D-7), AI 틀넘침 맞춤 제거(D-8 — 사용자 승인, MCP `text.replace`로 대체 가능한 중복 기능).
3. **이동 + 소비자 재작성**: `git mv`로 트리 이동, 앱 소비자는 `@publix/layout-editor` 배럴 import로 교체. `@/` alias는 앱 전용이라 패키지 소스의 `@/` import는 전부 상대경로로 재작성했다.
4. **후속 재구성**: editor 중첩 제거(목적별 그룹화), popover→dialog 개명, `PageInfo`·`mediaUid` 패키지 완전 제거(호스트 `PageInfoProvider`/`onSavePattern` 주입), 패키지 내 `fetchApi`/`fetchBlob` 완전 제거.

**주의 (엔진 dist)**: 패키지 테스트는 `layout-element`의 **빌드된 dist**를 소비한다(서브모듈). 엔진 소스가 dist보다 새면 stale 타입/런타임을 보게 된다 — `packages/layout-element`에서 `pnpm build` 재빌드가 선행되어야 한다(예: `resolvePageEffectiveNumbers` null 처리가 dist에 반영 안 된 사례 있음).

**워크스페이스 검증**: 루트 `pnpm vitest run`은 루트 설정 부재로 무의미 — `pnpm -r test`가 정확한 전체 검증이다.

## 8. 후속 과제 (별도 승인 대기)

| 과제 | 내용 |
| --- | --- |
| API `/editor/ai/*` 정리 | D-8 제거로 소비자가 없는 죽은 엔드포인트 — `apps/cts/api/src/modules/editor/ai/` 모듈·`packages/cts/dto/src/editor/ai/` DTO 제거 (별도 승인 필요. `MediaAIInfo` 스키마·admin 관리 UI는 다른 기능 소유라 유지) |
| 신문 프로파일 적용 | `NEWSPAPER_PROFILE`(`pages: false, crossPageSpan: false`)을 layout-ui 라우트에 실제 전달 — 제품 동작 변경이므로 별도 승인. 패키지 기본값은 전체 ON으로 현행 동작 유지 |
| 수동 회귀 (V13) | dev 서버에서 분리 전후 동작 보존 수동 확인(지면편집 프레임/텍스트/콘텐츠/페이지/내비게이션/저장, 사이드바 탭·필터 복원, 세션 WS, 광고지면, 뷰어, 관리자) — 단위 테스트로 갈음된 상태 |
| 커버리지 threshold | 패키지 vitest 커버리지 threshold 지정 |
