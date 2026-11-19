# LayoutEditor 패키지 분리 작업계획서 — `@publix/layout-editor`

- **작성일**: 2026-11-19
- **상태**: **확정 (2026-11-19)** — D-1 패널 레지스트리(B1) 확정 · 신문 프로파일 적용 추후 확정(분리 시점 동작 보존 최우선). 실행은 별도 지시로 시작한다.
- **대상 리포지토리 루트**: `/home/kyiimn/Projects/publix`
- **예상 소요**: 대규모 기계적 이동 중심. Phase별 커밋 단위 권장 (커밋은 사용자 명시 요청 시에만).

---

## 0. 실행 에이전트 필독 사항

> **최우선 원칙 — 동작 보존 (사용자 확정, 2026-11-19)**: 이 작업은 분리·이동이다. **분리 후 기존에 구현된 모든 기능이 현행과 동일하게 동작해야 한다.** D-1(사이드바 레지스트리 재조립)은 구조를 바꾸지만 **현행 탭 노출·순서·기본 탭·필터 복원을 그대로 재현한다** — 동작 변경이 아니라 동작 보존 재조립이다. **승인된 의도적 동작 변경은 두 곳뿐이다**: D-2(WS 리졸버 — 기존 의도 동작을 확정하는 결함 수정)와 D-8(AI 틀넘침 자동 맞춤 제거 — 사용자 승인 2026-11-19, MCP로 대체 가능한 중복 기능). D-7의 피처 구성은 기본값 전체 ON으로 현행 동작을 유지한다(프로파일 전달 없음). V13 수동 회귀 목록(§9)이 이 원칙의 최종 검증이다.

1. 작업 전 루트 `AGENTS.md`와 `RULES.md`를 로드한다. 코드 작성 시 `RULES.md#code-standards`, 컴포넌트 작성 시 `RULES.md#ui`, 단위 변환 시 `RULES.md#units`를 따른다.
2. **모든 신규 함수/클래스/인터페이스에 JSDoc 필수** — `@param`, `@throws`, `@returns` 예외 없이 포함. 분기가 복잡하면 `@example` 포함.
3. **`packages/layout-element/`는 일절 수정하지 않는다.** (루트 AGENTS.md 승인 규칙) 본 계획은 해당 패키지를 의존으로만 소비한다.
4. **`@publix/ui`·`@publix/core` 컴포넌트/유틸리티를 직접 수정하지 않는다.** Phase 1의 "추가"만 수행한다(신규 파일 + 배럴 re-export 추가).
5. **Git 커밋은 사용자가 명시적으로 요청할 때만 수행**한다.
6. Type suppression(`as any`, `@ts-ignore`) 금지. `tsc --noEmit`이 유일한 타입 판정 기준.
7. 각 Phase 종료 시 **Phase 완료 기준(Acceptance)**을 전부 통과해야 다음 Phase로 진행한다.
8. 파일 이동은 `git mv`로 수행해 이력을 보존한다.
9. **라인 앵커 규칙**: 본 문서의 `file:line` 참조는 2026-11-19 기준 좌표다. 작업 중 앞선 단계의 편집으로 라인이 어긋날 수 있으므로, 위치 특정은 **항상 제시된 grep 패턴·코드 내용**으로 하고 라인 번호는 보조 수단으로만 사용한다.
10. **복사 금지 (중복 방지)**: 파일 이동은 `git mv`, 코드 블록 이동(D-3)은 원본에서 **절단** 후 이동. 어떤 형태로든 동일 로직의 이중 소스를 남기지 않는다. 새 함수/헬퍼를 작성하기 전에 기존 공용 모듈(`@publix/core`·`@publix/ui`, 패키지 내 `lib/`)에 동일 기능이 있는지 반드시 먼저 확인한다(루트 "중복 구현 방지" 규칙).
11. **shim 금지**: 이동한 모듈을 위해 앱에 재수출 파일(`export { X } from '@publix/...'`)·어댑터 파일을 새로 만들지 않는다 — 소비처의 import 문을 직접 교체한다. §7의 구성 파일은 제시된 내용 그대로 생성한다(필드 임의 추가·삭제·버전 변경 금지).
12. **테스트 무결성**: 이동되는 테스트는 **본문 무수정**(import 경로 교체만 허용). assertion 약화·삭제·조건 완화 금지. 패키지 환경에서 이동 테스트가 실패하면 **환경(alias/jsdom/setup)을 고친다 — 테스트를 고쳐 통과시키지 않는다.** 실패 테스트 삭제 금지. **단, D-8처럼 기능 자체를 제거할 때 그 기능을 검증하던 테스트의 동반 제거는 예외다** — 이 경우에도 생존 기능의 assertion은 절대 건드리지 않는다.
13. **품질 게이트**: 각 D 절 끝의 "품질 게이트" 표는 **필수 테스트**다. 전부 작성·통과해야 해당 Phase 완료로 인정한다. "테스트만 겨우 통과하는" 구현(빈 구현·최소 분기·모호한 assertion)은 불합격이다 — 게이트 표의 기대 동작을 정확히 단정(assert)한다.
14. **과유불급**: 이 작업은 이동·분리다. 계획에 없는 리팩터링·이름 변경·"개선"을 추가하지 않는다. 신규 파일은 절차가 요구하는 최소한만 작성한다(예: D-1 컨텍스트는 2줄 구현 — 이 이상의 복잡도 금지).

---

## 1. 배경 및 목표

`apps/layout-ui`의 지면 편집기(`LayoutEditor`)는 컴포넌트·훅·lib·컨텍스트에 걸친 대규모 트리이며, 앱의 다른 도메인(routes, desk 컴포넌트)과 얽혀 있다. 이를 **독립 공유 패키지 `packages/layout-editor`(@publix/layout-editor)로 분리**하여:

- 편집기 도메인을 앱에서 격리해 의존 방향을 단방향으로 만든다 (`apps/layout-ui` → `@publix/layout-editor` → `layout-element`/`@publix/ui`/`@publix/core`/`@publix/dto`).
- `@publix/ui`가 레이아웃 엔진에 의존하지 않게 유지한다 (`system-ui` 등 타 앱에 엔진이 전이되지 않음).
- 편집기 재사용(타 앱/타 화면)과 단독 테스트를 가능하게 한다.

**멀티호스트 동기 (사용자 제시, 2026-11-19)**: `layout-ui`는 신문편집에 최적화되어 있다. 최근 추가된 걸침프레임(cross-page span)·멀티 페이지·페이지 패널은 신문편집에는 불필요하고 **추후 DTP 앱 확장을 위해 만든 기능**이다. 결국 별도 DTP 프로젝트가 `LayoutEditor`를 공유하게 되며, 그때 **호스트별 피처 토글**(신문: 페이지 기능 OFF, DTP: ON)이 필요하다. 이것이 분리의 목적이므로, 패키지는 초장부터 (a) 두 개 이상 호스트의 소비를 전제로 설계되고 (b) 피처 구성 인터페이스(D-7)를 공개한다.

## 2. 확정된 결정사항

| 항목 | 결정 |
| --- | --- |
| 패키지명 | **`@publix/layout-editor`** (스코프 네이밍, `private: true`) |
| 패키지 방식 | **TS 소스 직소비** (`main: ./src/index.ts`, 빌드 단계 없음) — `@publix/ui`·`@publix/dto` 방식 준용. `layout-element` 방식(dist 빌드)은 부적합(에디터는 UI 레이어). |
| `layout-session-client` | **패키지에 포함**. 단, WS URL 해석은 주입형으로 변경 (D-2) |
| API 호출 | **패키지 내 직접 API 호출(`fetchApi`/`fetchBlob`) 완전 배제 (2026-11-19 확정)** — `@publix/layout-editor`는 순수 UI/편집기 패키지로 백엔드 경로(`/code/*`, `/storage/*`, `/editor/*`, `/desk/*`)를 일절 알지 못한다. 글꼴/색상/스타일프리셋/조판단위/이미지캐시해제는 `EditorResourceRegistry.register`로, 패턴 저장은 `onSavePattern` prop으로, 플레이스건 조회는 `resolvePlaceGunItem` prop으로 호스트가 주입하며, `image-cache.ts`(`/storage/image|ad/*`)는 호스트(`apps/layout-ui/src/lib/`)에 잔류한다. |
| desk 도메인 패널 | **B1 — 호스트 소유 이동 + 재조립형 패널 레지스트리 (D-1, 확정 2026-11-19)** — 기사/이미지/광고/페이지패턴 패널은 호스트 앱 소유. page·frame·place-gun 패널은 패키지 내장. 사이드바 항목은 호스트가 `panels` prop으로 재조립. (구 다이얼로그 슬롯 설계는 폐기) |
| 패널 상태 지속화 | **`EditorMetadata.panelStates` 제네릭 bag + `useEditorPanelState` 훅 (D-1)** — desk 필터 타입(articleFilters 등) 제거, 레거시 저장 데이터는 앱 매핑 어댑터로 호환 |
| 피처 구성 | **`features` prop + 컨텍스트 (D-7)** — 신문/DTP 호스트가 걸침·멀티 페이지 등을 on/off. 패키지 기본값은 현행 동작(전부 ON)을 유지하고, 프로파일 적용은 각 호스트가 명시 전달. **신문 프로파일의 layout-ui 적용은 추후 별도 승인 — 확정(2026-11-19): 분리 시점 동작 보존 최우선** |
| AI 틀넘침 자동 맞춤 | **에디터에서 제거 (D-8, 확정 2026-11-19)** — MCP 에이전트(`text.replace` op)로 대체 가능하고, AI 사용 여부가 `MediaAIInfo`(media 스키마)에 결정되어 LayoutEditor 독립성을 침해. API(`/editor/ai/*`)·DTO 정리는 후속 권장 |
| `layout-element` | 수정 없음, 의존만 (`workspace:*`) |

## 3. 사전 조사 결과 및 아키텍처 보완 (2026-11-19 확정 반영)

### 3.1 핵심 결정: `@publix/layout-editor` 내 직접 API 호출(`fetchApi`/`fetchBlob`) 및 신문 도메인(`PageInfo`/`mediaUid`) 완전 배제

초기 조사에서는 `packages/core/src/lib/api-client.ts`의 `fetchApi`/`fetchBlob`이 공유 클라이언트이므로 패키지 내부에서 `/code/*`나 `/storage/*`를 직접 호출해도 무방하다고 보았으나, **최종 아키텍처 검토(2026-11-19)에서 `@publix/layout-editor`를 백엔드 경로·신문 도메인으로부터 완전히 독립된 순수 UI/편집기 패키지로 격리하기로 확정**했다:

1. **직접 API 호출 0건 (`fetchApi`/`fetchBlob` 완전 분리)**:
   - `layout-element` 엔진의 `FontLoader.registerLoader` / `ColorRegistry.registerLoader`와 동일한 의존성 역전(IoC) 패턴으로 `EditorResourceRegistry`(`packages/layout-editor/src/lib/editor-resources.ts`)를 도입했다.
   - 글꼴 목록(`loadFonts`), 색상 목록(`loadColors`), 스타일 프리셋(`loadStylePresets`), 조판 단위 설정(`loadUnitConfig`), 언마운트 시 이미지 캐시 해제(`releaseImageCache`)는 전부 호스트(`apps/layout-ui/src/lib/layout-loader.ts`)가 `EditorResourceRegistry.register(...)`로 주입한다.
   - `/storage/image/${uid}?variant=work`, `/storage/ad/${uid}?variant=work`를 호출하는 `image-cache.ts`는 패키지로 이동하지 않고 **호스트(`apps/layout-ui/src/lib/image-cache.ts`)에 잔류**한다.
2. **신문 도메인 구조체(`PageInfo`, `mediaUid`) 완전 분리**:
   - 신문 지면 정보(`PageInfo`: 매체·발행일·판·섹션·면번호 등)는 `LayoutEditorProps`·`EditorSidebarProps`·`PanelSlotProps`에서 완전히 제거하고, 호스트 전용 컨텍스트(`apps/layout-ui/src/components/panels/page-info-context.tsx`의 `PageInfoProvider`/`usePageInfo`)로 격리했다. 호스트 라우트가 `<PageInfoProvider value={pageInfo}>`로 감싸고 호스트 패널(`article-pane`, `image-pane`, `ad-pane`, `page-pattern-pane`)만 이를 소비한다.
   - 우클릭 컨텍스트 메뉴의 패턴 저장(`/editor/page-pattern` POST, 신문 `mediaUid` 필요)도 패키지에서 `mediaUid`와 `fetchApi`를 제거하고 `LayoutEditorProps.onSavePattern?: (request: SavePatternRequest) => Promise<void>` 콜백으로 호스트가 주입한다(`savePagePatternForMedia`).

### 3.2 앱 결합 5종과 최종 처리 방침

| # | 결합 | 위치(원본 기준) | 성격 | 최종 처리 |
| --- | --- | --- | --- | --- |
| A | desk 패널 4종(article/image/ad/page-pattern)·desk 폼·플레이스건 DTO 매핑(`place-gun-helpers`)·신문 지면 정보(`PageInfo`/`mediaUid`) | `components/editor/pane/{article,image,ad,page-pattern}-pane.tsx`, `components/editor/place-gun-helpers.ts`, `layout-editor.tsx` | 신문/desk 도메인 컨텐츠 브라우저 및 지면 메타 정보 | **B1 패널 호스트 분리(D-1)** — 앱 `src/components/panels/`로 이동, 패널 레지스트리로 재조립. `PageInfo`는 호스트 전용 `PageInfoProvider`/`usePageInfo`로, 패턴 저장은 `onSavePattern` 콜백으로, 플레이스건은 `PlaceGunItem`(엔진 투영 타입) + `resolvePlaceGunItem`으로 완전 분리 |
| B | WS URL의 `process.env.VITE_API_ORIGIN` 직접 접근 | `lib/layout-session-client.ts:125` (`resolveWsUrl`) | 잠재 브라우저 결함(전 앱에서 유일한 `process.env` 접근) | **주입형 리졸버로 교체(D-2)** — 이동 중 결함 수정 |
| C | 이미지 blob URL 캐시 및 에디터 `/code/*` 리소스 조회 | `lib/layout-loader.ts`의 이미지 캐시 블록(L230~314) + 에디터 내부 `/code/{font-info,color-info,text-style-preset,unit-info}` 호출 6곳 | 호스트 백엔드 API(`/storage/*`, `/code/*`) 직접 호출 결합 | **`image-cache.ts`는 호스트(`apps/layout-ui/src/lib/image-cache.ts`)에 분리 잔류**하고, 에디터 내부 리소스 조회 및 캐시 해제는 **`EditorResourceRegistry`(`packages/layout-editor/src/lib/editor-resources.ts`)로 의존성 역전(D-3)** |
| D | `useSelectDefault` / `pxToMm` / `getMimeType` | `hooks/use-select-default.ts`, `lib/utils.ts`의 `pxToMm`, `components/media/utils.ts`의 `getMimeType` | 제네릭 유틸 | 각각 `@publix/ui`, `@publix/core`로 이동(D-4, D-5) |
| E | AI 틀넘침 자동 맞춤 (`editor-ai.ts`, `use-ai-fit-loop.ts`) | `lib/editor-ai.ts`, `hooks/editor/use-ai-fit-loop.ts` | 신문 전용 프롬프트 + `MediaAIInfo` 결합 (MCP로 대체 가능) | **에디터에서 완전 제거(D-8)** |

### 3.3 `useUnits`는 앱 전역이며 로더는 `EditorResourceRegistry`로 주입한다

`contexts/unit-context.tsx`는 admin/planner/print-control/editor/ad-editor 라우트에 마운트되며, 에디터 외부(`components/text-style-preset/*`, `components/unit-info/unit-info-dialog.tsx`)도 `useUnits`를 소비한다. 따라서 **컨텍스트 모듈 자체를 패키지로 이동**하고 앱은 패키지의 `UnitProvider`/`useUnits`를 import한다(단일 컨텍스트 인스턴스 유지). 단, 기존 `fetchApi('/code/unit-info')` 직접 호출은 `EditorResourceRegistry.loadUnitConfig()` 호출로 교체하여 패키지 내 직접 API 호출을 없앤다(D-3·D-6).

### 3.4 자기완결성 (Self-containment) 전략

이동 대상 집합(§5.1)은 Phase 1~2를 거치면 **오직** `@publix/core`, `@publix/dto`, `@publix/ui`, `layout-element(+ /react)`, `lucide-react`, `@mui/icons-material`, `react`, 그리고 집합 내부 상대경로만 import 하게 되며, **`fetchApi`/`fetchBlob` 직접 호출 및 `PageInfo`/`mediaUid` 참조가 0건**이 된다. 특히 **D-1에서 desk 패널 4종·`place-gun-helpers`·`place-gun-resolver`·`PageInfo`를, D-3에서 `image-cache.ts`와 `/code/*` API 로더를 앱 소유로 격리하므로**, 패키지(`@publix/layout-editor`)는 백엔드 API 경로와 신문 도메인을 전혀 모르는 순수 편집기 패키지가 된다.

### 3.5 `PlaceGunItem`은 엔진 소유의 투영(projection) 타입이다 (D-1의 경계 근거)

`packages/layout-element/src/types/edit/place-gun.type.ts`의 `PlaceGunItem`은 `{ contentType, subType, title, sourceId, content }`이며 `content`는 4종 유니온이다 — `ArticleContent{uid,title,body,byline}` / `ImageContent{uid,caption,url,width,height,dpi}` / `ElementPatternContent{uid,frameData,position}` / `StylePatternContent{uid,textStyle,paragraphStyle}`. 앱의 `place-gun-helpers.ts`가 desk DTO(`ArticleResponse` 등)에서 이 값들만 **투영**하고, 배치는 이 스냅숏을 주입한다(재조회 없음 — uid 재조회는 세션의 `resolvePlaceGunItem`이 그 시점에만 수행). 따라서 **호스트 컨텐츠 모델(DTO)이 바뀌어도 에디터 코어·엔진은 무영향**이며, 패널 계약의 경계 타입은 `PlaceGunItem`(엔진 타입)이다. 단 `PlaceGunContentType`/`SubType` union 확장(완전히 새 컨텐츠 종류)은 `layout-element` 수정 영역(승인 필요)이다.

### 3.6 사이드바·패널 상태의 현재 소유 구조 (D-1의 재설계 대상)

- `EditorSidebar`가 `activeTab` + desk 필터 상태 3종(article/image/ad)을 **소유**하며, 시드는 `initialSidebarState` prop, 기본값은 `pageInfo`에서 파생(`buildDefaultFilters`). 핸들 `getFilters()`로 노출해 `LayoutEditor.getEditorMetadata()`가 수집한다 (`editor-sidebar.tsx` L22~48·L90~132·L189~212 부근).
- `EditorMetadata`가 desk 필터를 **타입 필드**(`articleFilters`/`imageFilters`/`adFilters`)로 DB(`pageData._editorMetadata`)에 지속화한다 — 타입이 `@/components/editor/pane`의 desk 패널 타입을 참조한다 (`lib/editor-metadata.ts` L31·L96~106).
- 탭 노출은 `TabsList`의 하드코딩 + 역할 분기(`isAdOnly = role === 'ad'`, `showFrameTab`, 역할별 기본 탭)로 결정된다 (`editor-sidebar.tsx` L252~L300 부근). `PlaceGunPanel`은 탭이 아니라 `LayoutEditor`의 고정 영역이다 (`layout-editor.tsx` L2379 `{!isViewer && <PlaceGunPanel />}`).
- `layout-editor.tsx`는 `resolvePlaceGunItemFromLib`(`@/lib/place-gun-resolver`)을 세션 클라이언트 생성에 하드와이어한다 (grep: `grep -n "resolvePlaceGunItemFromLib" components/editor/layout-editor.tsx`). `layout-session-client.ts`는 같은 lib에서 `PlaceGunSourceError`를 import한다.

## 4. 목표 아키텍처

### 4.1 의존성 그래프 (순환 없음)

```
apps/layout-ui ──> @publix/layout-editor ──> layout-element (수정 없음)
                        │                   └─> @publix/ui
                        └─> @publix/core, @publix/dto
```

- `@publix/ui`는 `@publix/layout-editor`를 import하지 않는다 → 순환 없음.
- `apps/system-ui`는 `@publix/layout-editor`를 의존하지 않는다 → 엔진 전이 없음.

### 4.2 패키지 레이아웃

```
packages/layout-editor/
├── AGENTS.md                     # 작성 완료
├── package.json
├── tsconfig.json
├── vitest.config.ts
└── src/
    ├── index.ts                  # 공개 배럴 (유일한 공개면)
    ├── test/
    │   └── setup.ts              # CSS.escape 폴리필 (앱 것 복사)
    ├── components/
    │   ├── index.ts              # 배럴
    │   ├── layout-editor.tsx     # 메인 편집기 (루트)
    │   ├── toolbar/              # editor-ribbon, editor-mode-toolbar, zoom-bar, thread-status-chip, editor-shortcut-data
    │   ├── context-menu/         # context-menu, editor-context-menu
    │   ├── text-style/           # text-style, text-style-panel, text-style-briefing
    │   ├── pattern/              # pattern-preview, element-pattern-dialog, style-pattern-dialog
    │   ├── page/                 # page-focus, page-edit-ops
    │   ├── features/             # features, features-context (D-7)
    │   ├── panel/                # panel-registry, panels-state-context (D-1)
    │   ├── frame/                # frame-position, frame-role, column-setting(+panel), paper-size, table-border-utils
    │   ├── util/                 # layout-editor-utils, mutation-batch
    │   ├── pane/                 # editor-sidebar(셸), page-pane, frame-tree-*, place-gun-panel, sidebar-resizer
    │   ├── dialog/               # (구 popover) 각종 다이얼로그 + agent-approval/shortcut-help/table-insert 다이얼로그
    │   └── ribbon/               # 리본 그룹
    ├── hooks/                    # (구 hooks/editor — editor 중첩 제거) use-*.ts, build-role-menu-items.ts
    ├── icons/                    # 앱 src/icons/ 전체 (에디터 전용 아이콘)
    ├── lib/
    │   ├── editor-commands.ts (+test)
    │   ├── editor-metadata.ts
    │   ├── editor-resources.ts (+test) # (D-3 — EditorResourceRegistry: 글꼴/색상/프리셋/단위/이미지캐시해제 IoC 레지스트리)
    │   ├── layout-session-client.ts (+test)
    │   ├── layout-session-policy.ts (+test)
    │   ├── layout-summary.ts
    │   ├── lockup-actions.ts
    │   ├── pattern-data.ts (+test)
    │   ├── place-gun-source-error.ts   # (D-1 — PlaceGunSourceError 에러 계약, 패키지 소유)
    │   ├── read-page-data.ts
    │   ├── space-scan.ts (+test)
    │   ├── units.ts (+test)
    │   └── document-walk.ts
    └── contexts/
        ├── edit-manager-context.tsx
        └── unit-context.tsx (+test)    # (D-3·D-6 — EditorResourceRegistry.loadUnitConfig 소비)
```

> **후속 재구성 (2026-11-19, 계획서 원안 이후)**: 초안의 `components/editor/`·`hooks/editor/` 중첩은 "패키지 자체가 editor"이므로 제거되었다 — `components/editor/*` → `components/*`(목적별 그룹화), `hooks/editor/*` → `hooks/*`. `components/popover/`는 구현이 전부 다이얼로그로 바뀌어 `components/dialog/`로 개명, `use-editor-popover-handlers` 훅도 `use-editor-dialog-handlers`로 개명. 공개 배럴(`index.ts`)과 앱의 `@publix/layout-editor` import는 무영향.

## 5. 인벤토리

### 5.1 이동 대상 (전부 `git mv`)

**디렉터리 통째로 (서브디렉토리·테스트 포함):**

| 앱 현재 경로 | 패키지 목적지 |
| --- | --- |
| `apps/layout-ui/src/components/editor/` — **Phase 2의 D-1로 desk 패널 4종(`pane/{article,image,ad,page-pattern}-pane.tsx`)과 `place-gun-helpers.ts`를 앱 `components/panels/`로 격리한 나머지 전체** | `packages/layout-editor/src/components/editor/` |
| `apps/layout-ui/src/hooks/editor/` (D-8 제거 후 16파일) | `packages/layout-editor/src/hooks/editor/` |
| `apps/layout-ui/src/icons/` (39파일 — 에디터 툴바 전용 아이콘, 소비자는 에디터 트리뿐임을 확인함) | `packages/layout-editor/src/icons/` |

**개별 파일 (lib):**

| 앱 현재 경로 | 비고 |
| --- | --- |
| `src/lib/units.ts` + `units.test.ts` | 순수 조판 단위 변환 (RULES.md#units) |
| `src/lib/editor-commands.ts` + `.test.ts` | `applyLayoutOps` — 순수 |
| `src/lib/layout-summary.ts` | `buildDocumentSummary` — 순수 (`@publix/dto` DocumentSummary 기반) |
| `src/lib/place-gun-source-error.ts` | **Phase 2에서 `place-gun-resolver.ts`로부터 분리 생성 후 이동 (D-1)** — 세션-리졸버 간 에러 계약. 본체 `resolvePlaceGunItem`은 앱 잔류(§5.2) |
| `src/lib/read-page-data.ts` | 순수 (layout-element 래퍼) || `src/lib/space-scan.ts` + `.test.ts` | import 없는 순수 모듈 |
| `src/lib/document-walk.ts` | 순수 |
| `src/lib/pattern-data.ts` + `.test.ts` | 순수 |
| `src/lib/lockup-actions.ts` | 순수 (EditManager 구조적 확장 타입) |
| `src/lib/editor-metadata.ts` | editor 트리 타입 참조 — 집합 내부 |
| `src/lib/layout-session-policy.ts` + `.test.ts` | 순수 (`@publix/dto` MCP_LIMIT_DISABLED만 import) |
| `src/lib/layout-session-client.ts` + `.test.ts` | **D-2 수정 후 이동** |
| `packages/layout-editor/src/lib/editor-resources.ts` + `.test.ts` | **D-3 신규 생성 (패키지 소유)** — `EditorResourceRegistry` (`loadFonts`, `loadColors`, `loadStylePresets`, `loadUnitConfig`, `releaseImageCache`) |

**개별 파일 (contexts):**

| 앱 현재 경로 | 비고 |
| --- | --- |
| `src/contexts/edit-manager-context.tsx` | 순수 React 컨텍스트 |
| `src/contexts/unit-context.tsx` + `unit-context.test.tsx` | **D-3·D-6 수정 후 이동** (`fetchApi` 제거 → `EditorResourceRegistry.loadUnitConfig()` 소비, §3.3) |

**제거 대상 (D-8 — 이동하지 않고 삭제):**

| 경로 | 내용 |
| --- | --- |
| `src/lib/editor-ai.ts` | `getAiStatus`/`fitText` (`/editor/ai/*` 호출) — §6 D-8 참조 |
| `src/hooks/editor/use-ai-fit-loop.ts` | AI 틀넘침 자동 맞춤 루프 훅 — §6 D-8 참조 |

> 이 두 파일과 배선(`layout-editor.tsx`·`editor-ribbon.tsx`·`editor-commands.ts`의 `onPlaceGunPlaced`)은 Phase 2의 D-8 단계에서 **삭제**된다. API 모듈(`apps/api/src/modules/editor/ai/`)과 DTO(`packages/dto/src/editor/ai/`)는 이 계획 범위 밖(후속 정리 권장, §13 부록 기록)이며, `MediaAIInfo` 스키마·관리 UI는 다른 기능(admin media AI 설정)이 소유하므로 **유지**한다.

### 5.2 앱 잔류 (이동 금지)

| 경로 | 이유 |
| --- | --- |
| `src/components/panels/` — **Phase 2(D-1)에서 `components/editor/pane/`로부터 격리**: `article-pane.tsx`, `image-pane.tsx`, `ad-pane.tsx`, `page-pattern-pane.tsx` + `place-gun-helpers.ts` + `filter-defaults.ts` + `panel-registrations.ts`(+test) + `page-info-context.tsx`(+test) | desk 컨텐츠 브라우저 및 신문 지면 컨텍스트(`PageInfo`/`PageInfoProvider`/`usePageInfo`)·패턴 저장 헬퍼(`savePagePatternForMedia`) — 호스트 소유(§6 D-1). desk 폼(`ArticleEditor` 등) import는 앱 내부로 해소되어 슬롯 불필요. `pattern-preview`는 패키지 export를 소비 |
| `src/lib/place-gun-resolver.ts` (+test) | `resolvePlaceGunItem` 본체 — `/desk/*` 컨텐츠 조회가 호스트 도메인. **D-1에서 `PlaceGunSourceError`만 분리하여 패키지 이동**, 본체·테스트는 앱 잔류하며 패키지의 에러 계약을 import |
| `src/lib/image-cache.ts` (+test) | **D-3에서 `layout-loader.ts`로부터 분리하여 앱에 잔류** — `/storage/image/${uid}?variant=work` 및 `/storage/ad/${uid}?variant=work` (`fetchBlob`)는 호스트 스토리지 API이므로 패키지로 이동하지 않고 호스트가 소유 |
| `src/lib/layout-loader.ts` | `registerLayoutLoaders`(엔진 `FontLoader`·`ColorRegistry`·`LayoutImageElement.urlLoader` 등록 + **`EditorResourceRegistry.register`로 글꼴/색상/프리셋/단위/이미지캐시해제 일괄 등록**, `import.meta.env` 사용), `registerDevResourceFallbacks` — 앱 기동 시점 등록 책임 |
| `src/lib/mcp-menu-policy.ts` (+test) | 사이드바(`components/layout/sidebar-user-nav.tsx`) 전용 정책 |
| `src/lib/utils.ts` | `formatDateTime`/`formatPubDate`는 앱 전용. **`pxToMm`는 D-5로 core 이동 후 이 파일에서 삭제** |
| `src/lib/base-path.ts`, `layout-lock.ts`, `prevent-refresh.ts`, `auth-api.ts` (+관련 test) | 앱 인프라 |
| `src/contexts/workspace-context.tsx`, `editor-dialog-context.tsx`, `ad-editor-dialog-context.tsx` | 에디터 트리 미참조(import 감사 확인됨) |
| `src/components/article/`, `ad/`, `image/`, `media/` | desk 도메인 — 패널 호스트 분리(D-1)로 앱 내부 참조로 해소 |
| `src/hooks/use-select-default.ts` | **D-4로 `@publix/ui` 이동 후 앱에서 삭제** |
| `src/stores/`, `src/routes/` 전부 | 앱 고유 |

### 5.3 공유 패키지 기반 이동 (Phase 1)

| 앱 현재 경로 | 목적지 | 소비자 갱신 |
| --- | --- | --- |
| `src/hooks/use-select-default.ts` | `packages/ui/src/hooks/use-select-default.ts` + ui 배럴(`src/index.ts`)에 `export * from './hooks/use-select-default';` 추가 | 앱 내 20+ 파일의 `@/hooks/use-select-default` → `@publix/ui` |
| `components/media/utils.ts`의 `getMimeType` | `packages/core/src/lib/mime.ts` + core 배럴(`export * from './lib/mime.js';` — core 배럴은 `.js` 확장자 패턴 준수) | `media-thumbnail-card.tsx`, `components/panels/{ad,image}-pane.tsx`(D-1 격리 후 경로) |
| `lib/utils.ts`의 `pxToMm` | `packages/core/src/lib/px-to-mm.ts` + core 배럴 | `components/image/image-detail-sidebar.tsx`, `components/ad/ad-detail-sidebar.tsx`, `components/panels/{image,ad}-pane.tsx`(D-1 격리 후 경로) |

> `components/media/utils.ts`에 `getMimeType` 외 함수가 남으면 파일 유지, 없으면 삭제 후 사용처 교체.

### 5.4 앱 소비자 재작성 목록 (Phase 4 — `'@publix/layout-editor'`로 교체)

아래는 사전 조사로 확인된 소비자다. **Phase 4에서 grep(§8, Phase 4-1)으로 전수 재확인 후 누락분을 보강한다.**

**routes:**
- `routes/editor/{-$uid}.tsx` — `LayoutEditor`, `LayoutEditorHandle`, `ZoomMode` / `shouldConnectLayoutSession` / `extractEditorMetadata`, `injectEditorMetadata`, `EditorMetadata` / **D-1: `panels`·`defaultSidebarTab` 조립 전달 + `<PageInfoProvider value={pageInfo}>`로 호스트 패널에 지면 컨텍스트 공급 + `onSavePattern`으로 패턴 저장 호스트 주입(`mediaUid` 패키지 제거) + `key={editingUid}`로 지면 생명주기 격리 + `resolvePlaceGunItem` 전달 + 레거시 메타데이터 매핑 어댑터**
- `routes/ad-editor/{-$uid}.tsx` — 상동 (광고 패널만 축소 조립, `<PageInfoProvider value={pageInfo}>`, `onSavePattern`, `key={editingUid}`)
- `routes/dev-playground.tsx` — `LayoutEditor`, `UnitProvider` + `panels` 조립
- `routes/print-control/sender/index.tsx`, `print-control/proof/index.tsx`, `print-control/monitor/index.tsx` — `LayoutEditor` (뷰어 — `panels` 미조립 시 내장 기본)
- `routes/planner/template/index.tsx`, `routes/planner/header/index.tsx`, `routes/planner/header/$uid.tsx` — `LayoutEditor` (+`LayoutEditorHandle`) + `panels` 조립 (`header/$uid.tsx`는 `<PageInfoProvider>`, `onSavePattern` 포함)
- `routes/admin/text-style-preset/index.tsx` — `FontOption`, `ColorOption`
- `routes/admin/page-struct/index.tsx` — `TextStyleSetting`, `ParagraphStyleSetting`

**lib (잔류 파일의 패키지 참조):**
- `src/lib/layout-loader.ts` — D-3 이후 `EditorResourceRegistry`를 `@publix/layout-editor`에서 import하여 `registerLayoutLoaders()`에서 글꼴/색상/스타일프리셋/단위설정/이미지캐시해제 로더를 등록하고, `imageUrlLoader`/`releaseLayoutImageCache`는 앱 내부 `@/lib/image-cache`에서 import한다. `main.tsx`는 변경 없음(여전히 앱 `registerLayoutLoaders`만 호출)
- `src/lib/place-gun-resolver.ts` — `PlaceGunSourceError`를 `@publix/layout-editor`에서 import (D-1 분리 후)

**components:**
- `src/components/panels/*` (D-1 격리분) — `pattern-preview`·`useEditorPanelState`·`EditManagerContext`·`SavePatternRequest` 등을 `@publix/layout-editor`에서 import하고, `reloadImageByUid`는 앱 내부 `@/lib/image-cache`에서, 지면 컨텍스트는 `@/components/panels/page-info-context`(`usePageInfo`)에서 import
- `components/text-style-preset/text-style-preset-editor.tsx`, `-item-dialog.tsx`, `-entries.tsx` — `FontOption`, `ColorOption`, `FONT_WEIGHT_OPTIONS`, `clampFontWeight`, `useUnits`
- `components/unit-info/unit-info-dialog.tsx` — `useUnits`
- `components/page-struct/page-struct-dialog.tsx` — `@/components/editor` 다수 심볼 + `PAPER_SIZE_PRESETS`, `CUSTOM_PRESET_VALUE`, `findPresetName` (`paper-size`)

## 6. 설계 변경 상세 (D-1 ~ D-8)

### D-1. desk 패널 호스트 분리 + 재조립형 패널 레지스트리 (구 다이얼로그 슬롯 설계 폐기 — 확정 2026-11-19)

**근거 (§3.5·§3.6)**: `PlaceGunItem`(엔진 투영 타입)이 패널 계약의 경계이므로, desk 컨텐츠 브라우저(기사/이미지/광고/페이지패턴 패널)는 호스트 도메인이다. 사이드바 탭 하드코딩·desk 필터 상태 소유·메타데이터 desk 타입 필드(§3.6)를 **재조립형 레지스트리**로 교체한다. **동작 보존**: 현행 탭 노출·순서·기본 탭·필터 복원은 그대로 재현된다(품질 게이트 + V13).

**소유권 분할:**

| 패키지 (`@publix/layout-editor`) | 호스트 앱 (신문 / DTP) |
| --- | --- |
| 사이드바 셸(`EditorSidebar` — 레지스트리 구동), **page 패널**(`PagePane`·`PagePaneProps`, D-7 게이트), **frame-tree 패널**(+model·constants), **`PlaceGunPanel`**(`PlaceGunItem` 제네릭 표시 — 탭이 아닌 `LayoutEditor` 고정 영역, `layout-editor.tsx` L2379 부근), `sidebar-resizer`, `pattern-preview`(패널과 패턴 저장 다이얼로그가 공유) | `components/panels/`: `article-pane`·`image-pane`·`ad-pane`·`page-pattern-pane` + `place-gun-helpers`(desk DTO→`PlaceGunItem` 매핑) + `page-info-context`(`PageInfo`·`PageInfoProvider`·`usePageInfo` — 신문 지면 컨텍스트는 호스트 전용, 패키지는 무지) |

**설계 — 아래 순서대로 수행한다 (D-1 완료 시점에 tsc+vitest 녹색):**

1. **앱 내 패널 격리**: `git mv`로 `components/editor/pane/{article,image,ad,page-pattern}-pane.tsx` + `components/editor/place-gun-helpers.ts` → `apps/layout-ui/src/components/panels/`. `pane/index.ts` 배럴에서 4종 export 제거(`editor-sidebar`·`page-pane`·`frame-tree-pane`·`place-gun-panel`·`sidebar-resizer` 유지). 신문 지면 구조체 `PageInfo`와 `mediaUid`는 `LayoutEditor`에서 완전히 제거하고 `apps/layout-ui/src/components/panels/page-info-context.tsx`로 이동한다(`PageInfoProvider`/`usePageInfo` — 호스트 라우트가 공급하고 호스트 패널만 소비). 우클릭 패턴 저장(`/editor/page-pattern` POST, `mediaUid` 필요)도 패키지에서 직접 호출하지 않고 `LayoutEditorProps.onSavePattern?: (request: SavePatternRequest) => Promise<void>` 콜백으로 호스트가 주입한다.
2. **`components/editor/panel-registry.ts` 신규** (Phase 2 생성, Phase 4 이동):

```ts
import * as React from 'react';
import type { DocumentData } from 'layout-element/react';

/** 등록 패널이 받는 범용 props — 컨텍스트(EditManager/Units/Features 및 호스트 컨텍스트)는 Provider로 공급된다. */
export type PanelSlotProps = {
  /** 현재 문서 데이터 — 패턴 미리보기 등 표시 목적 (편집마다 갱신되는 참조). */
  pageData?: DocumentData;
  /** 사이드바 열림 여부. */
  sidebarOpen: boolean;
};

/** 사이드바 탭으로 등록할 패널. */
export type PanelRegistration = {
  /** 탭 키 — 저장된 metadata `sidebarTab`와 매칭 (문자열). */
  key: string;
  /** 탭 라벨. */
  label: string;
  /** 탭 아이콘 (선택). */
  icon?: React.ComponentType<{ className?: string }>;
  /** 패널 본체 — 활성 탭에서 렌더된다. */
  component: React.ComponentType<PanelSlotProps>;
};

/**
 * 패키지 내장 패널 등록 — page/frame.
 * 호스트는 이 목록과 자기 패널을 조립해 `panels` prop으로 전달한다.
 * 사이드바는 key 'page'/'frame' 활성 시 component 대신 기존 pass-through
 * props(pagePane/frameTreePane)로 해당 패널을 렌더한다(내부 계약 — 설계 5 참조).
 */
export const BUILTIN_PANELS: readonly PanelRegistration[] = [
  /* PagePane / FrameTreePane 등록을 여기에 명시한다 */
];
```

3. **`components/editor/panels-state-context.tsx` 신규** — 패널 UI 상태 bag:

```tsx
import * as React from 'react';

/** 패널 상태 bag — LayoutEditor가 소유하고 EditorMetadata.panelStates로 지속화한다. */
const PanelsStateContext = React.createContext<{
  getPanelState: (key: string) => unknown;
  setPanelState: (key: string, value: unknown) => void;
}>({ getPanelState: () => undefined, setPanelState: () => {} });

/** {@link LayoutEditor}가 panelStates 상태와 함께 마운트한다 (이 코드 그대로 작성 — §0-14). */
export function PanelsStateProvider({ panelStates, onPanelStateChange, children }: {
  panelStates: Record<string, unknown>;
  onPanelStateChange: (key: string, value: unknown) => void;
  children: React.ReactNode;
}): React.ReactElement {
  const value = React.useMemo(() => ({
    getPanelState: (key: string): unknown => panelStates[key],
    setPanelState: onPanelStateChange,
  }), [panelStates, onPanelStateChange]);
  return <PanelsStateContext.Provider value={value}>{children}</PanelsStateContext.Provider>;
}

/**
 * 패널 UI 상태(예: 검색 필터)를 키 단위로 읽고 쓴다. 상태 형태는 패널(호스트) 소유다.
 * @returns state는 미저장 시 undefined
 */
export function useEditorPanelState<T>(key: string): { state: T | undefined; setState: (value: T) => void } {
  const ctx = React.useContext(PanelsStateContext);
  return {
    state: ctx.getPanelState(key) as T | undefined,
    setState: (value: T): void => { ctx.setPanelState(key, value); },
  };
}
```

4. **`EditorMetadata` 교체** (`lib/editor-metadata.ts`):
   - `SidebarTab` 확장: `'page' | 'frame' | 'article' | 'image' | 'pattern' | 'ad' | (string & {})` — 기존 6종 리터럴 유지(자동완성·구 저장값 호환), 임의 문자열 허용.
   - desk 필드 `articleFilters`/`imageFilters`/`adFilters` **삭제**, `panelStates?: Record<string, unknown>` **추가**. `@/components/editor/pane` 타입 import 제거.
   - **`LayoutEditor` 흐름 재배선** (grep: `grep -n "articleFilters\|imageFilters\|adFilters\|initialSidebarState\|getFilters" components/editor/layout-editor.tsx components/editor/pane/editor-sidebar.tsx`): `panelStates` 상태 소유(복원: `initialEditorMetadata.panelStates`), `getEditorMetadata()`에 `panelStates` 포함, `sidebarTab`은 사이드바 핸들에서 수집. `LayoutEditorProps.panels?: PanelRegistration[]` 추가 — 미전달 시 `BUILTIN_PANELS`(page/frame만, desk 무지의 안전 기본).
5. **`EditorSidebar` 레지스트리 재작성** (`components/editor/pane/editor-sidebar.tsx`):
   - props: `panels: PanelRegistration[]`(LayoutEditor가 계산해 전달), `initialActiveTab?: string`, 기존 `open`/`onToggle`/`rootRef`/`pageData`/`pagePane`/`frameTreePane` 유지. `role`·`initialSidebarState`·`pageInfo` prop 제거(라우트 조립 및 호스트 `PageInfoProvider`가 대체).
   - 탭 목록: `panels` 순서대로 `TabsTrigger` 렌더(`key`·`label`·`icon`). D-7 게이트 — `key === 'page'`이고 `features.pages === false`면 탭·패널 비노출.
   - 패널 렌더: 활성 `key`가 `'page'`/`'frame'`이면 기존 pass-through(`pagePane`/`frameTreePane`)로 `PagePane`/`FrameTreePane` 렌더(내부 계약 유지), **그 외 등록은 `component`에 `PanelSlotProps`를 전달해 렌더**.
   - 핸들 재형상: `getFilters` 삭제, `getActiveTab(): string` 추가(`switchTab` 유지).
   - 기본 탭: `LayoutEditorProps.defaultSidebarTab?: string`을 추가해 `initialEditorMetadata?.sidebarTab ?? defaultSidebarTab`을 `initialActiveTab`으로 전달한다. `initialActiveTab`이 목록에 있으면 그 값, 없으면 `panels[0].key`.
   - **desk 필터 기본값 로직 및 `PageInfo` 호스트 격리**: `PageInfo` 타입·`PageInfoProvider`·`usePageInfo`를 `apps/layout-ui/src/components/panels/page-info-context.tsx`에 정의하고, `DEFAULT_ARTICLE/IMAGE/AD_FILTERS`·`buildDefaultFilters`·`usePageInfo()` 파생을 대응 앱 패널(`components/panels/*`)로 이전한다 — 앱 패널은 `useEditorPanelState('article'|'image'|'ad')`로 상태를 소유하고 `@publix/layout-editor`는 `PageInfo`를 일절 알지 못한다. 지면 전환 시에는 라우트가 `<LayoutEditor key={editingUid} ... />`로 에디터 인스턴스를 격리해 새 지면의 메타데이터·`PageInfo` 기본값으로 깨끗하게 마운트하고, 동일 지면 저장(`Save`) 시에는 `editingUid`가 유지되어 현재 패널 필터 상태를 보존한다.
6. **`PlaceGunSourceError` 분리 + `resolvePlaceGunItem` 주입**:
   - `lib/place-gun-resolver.ts`의 `PlaceGunSourceError` 클래스를 신규 `src/lib/place-gun-source-error.ts`로 이동(본체·테스트는 앱 잔류). `layout-session-client.ts`·`place-gun-resolver.ts`의 import를 새 파일로 교체. Phase 4에서 이 파일만 패키지 `lib/`로 이동하고 앱 resolver는 패키지에서 import한다.
   - `LayoutEditorProps.resolvePlaceGunItem?: (op: PlaceGunPlaceOp) => Promise<PlaceGunItem>` 추가 — 세션 클라이언트 deps로 전달, 하드와이어 `resolvePlaceGunItemFromLib` 제거(grep: `grep -n "resolvePlaceGunItemFromLib" components/editor/layout-editor.tsx` → 0건). 신문 라우트가 앱 `lib/place-gun-resolver`의 함수를 전달한다.
7. **라우트 조립 + 레거시 매핑** (앱):
   - **노출표 추출 → 조립**: `editor-sidebar.tsx`의 현행 role별 탭 노출·순서·라벨·기본 탭(L252~L300 부근 — `isAdOnly`·`showFrameTab`·`defaultTab` 로직)을 표로 추출하고, **9개 `LayoutEditor` 렌더 사이트**(`routes/editor/{-$uid}`, `routes/ad-editor/{-$uid}`, `routes/dev-playground`, `routes/print-control/{sender,proof,monitor}`, `routes/planner/{template/index,header/index,header/$uid}`)가 `panels`를 조립해 전달한다. 예: 광고지면편집(`role='ad'`)은 현행 `[page, ad]`만 노출하므로 그 순서의 축소 조립을 전달한다.
   - **레거시 매핑 어댑터** `apps/layout-ui/src/lib/editor-metadata-legacy.ts` (+test) 신규: 구 메타데이터의 `articleFilters`/`imageFilters`/`adFilters`를 `panelStates.{article,image,ad}`로 매핑(기존 `panelStates` 우선, 레거시 필드는 raw JSON에서 어댑터 내부의 한정적 타입 확장으로 읽는다). 라우트는 `initialEditorMetadata`에 어댑터를 적용해 전달한다. **구 저장 데이터(DB) 복원 호환의 핵심 조각이다.**
   - `BUILTIN_PANELS`·`PanelRegistration`·`PanelSlotProps`·`useEditorPanelState`·`PlaceGunSourceError`는 `components/editor/index.ts` 배럴에 re-export(호스트 조립용).

**품질 게이트 (필수 테스트 — 패키지행은 `packages/layout-editor`, 호스트 어댑터·패널·컨텍스트는 `apps/layout-ui`에 위치):**

| 파일 | 케이스 | 기대 동작 (정확히 단정) |
| --- | --- | --- |
| `packages/layout-editor/src/components/panel/panel-registry.test.ts` | `BUILTIN_PANELS` 내용 | 키 `'page'`·`'frame'` 및 순서·라벨 단정 (그 외 항목 없음) |
| `packages/layout-editor/src/components/panel/panels-state-context.test.tsx` | 상태 격리 | `setPanelState('a', v)` 후 `useEditorPanelState('a').state === v`, **`useEditorPanelState('b').state`는 여전히 `undefined`** |
| 〃 | 미공급 기본값 | Provider 없이 호출 시 `state === undefined`·`setState` no-throw |
| `apps/layout-ui/src/components/panels/page-info-context.test.tsx` | 호스트 지면 컨텍스트 | `PageInfoProvider` 공급 값(`mediaUid`, `pubDate`, `editionUid`, `sectionUid` 등)을 `usePageInfo()`가 그대로 반환, 미공급 시 `undefined` |
| `apps/layout-ui/src/components/panels/panel-registrations.test.ts` | 역할별 패널 조립 및 기본 탭 | `buildEditorPanels('layout'\|'ad'\|'header')`가 기존 탭 노출표와 동일한 순서/키를 반환하고 `getDefaultSidebarTab`이 역할별 기본 탭(`'article'`/`'ad'`)을 반환 |
| `apps/layout-ui/src/lib/editor-metadata-legacy.test.ts` | 레거시 매핑 | 구 필드(`articleFilters` 등) → `panelStates` 키 매핑; 기존 `panelStates` 우선; 신규 데이터(구 필드 없음)는 no-op |
| `packages/layout-editor/src/lib/layout-session-client.test.ts` (D-2 게이트에 추가) | resolver 주입 | 주입한 `resolvePlaceGunItem` 사용 / 미주입 시 place op는 에러 프레임으로 우아한 강등 |

### D-2. WS URL 주입형 리졸버 (`layout-session-client` 결함 수정)

**문제**: `lib/layout-session-client.ts`의 `resolveWsUrl`(L124~131 부근 — `grep -n "process.env" apps/layout-ui/src/lib/layout-session-client.ts`로 특정)이 `process.env.VITE_API_ORIGIN`을 직접 읽는다. 브라우저 런타임에 `process` 전역이 없어(앱 전체에서 유일한 `process.env` 접근) 잠재적 `ReferenceError`이며, 패키지 이동 후에는 Vite 빌드 환경 가정도 제거해야 한다.

**설계**:

1. `LayoutSessionClientDeps`(생성자 인자 타입)에 선택 필드 추가:

```ts
/**
 * layout 세션 게이트웨이 WebSocket URL을 해석한다.
 * 미주입 시 현재 위치 기반 기본값(`${protocol}//${host}/api/ws/layout`)을 사용한다.
 */
resolveWsUrl?: () => string;
```

2. `resolveWsUrl` 모듈 함수를 다음과 같이 교체한다(기본값 함수):

```ts
/** 현재 페이지 위치에서 WS URL을 만드는 기본 리졸버 (역방향 프록시 `/api` 기준). */
const defaultWsUrl = (): string => {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/ws/layout`;
};
```

   클라이언트는 `deps.resolveWsUrl ?? defaultWsUrl`을 사용한다. **기존 `resolveWsUrl` 모듈 함수는 완전히 교체한다** — `process.env` 접근과 구형 리졸버가 잔류하지 않는다(데드 코드 금지). 검증: `grep -n "process.env" apps/layout-ui/src/lib/layout-session-client.ts` → 0건.
3. `LayoutEditorProps`에 선택 필드 `layoutSessionResolveWsUrl?: () => string` 추가 — `layoutSessionLayoutUid`가 세션을 여는 조건이므로 이 값이 있을 때만 `LayoutSessionClient` 생성 인자로 전달한다.
4. 라우트(`routes/editor/{-$uid}.tsx`)는 환경 기반 리졸버를 전달한다:

```ts
const layoutSessionResolveWsUrl = (): string => {
  const origin = import.meta.env.VITE_API_ORIGIN || '';
  if (origin !== '') return `${origin.replace(/^http/, 'ws')}/ws/layout`;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/ws/layout`;
};
```

   (앱 `vite.config.ts`의 `define`에 `process` 정의가 없음을 확인했다 — 따라서 기존 `process.env` 경로가 현행에서 어떻게 동작했는지와 무관하게, 본 변경이 정확한 동작을 확정한다. 기존 동작 변경 여부는 Phase 2 완료 기준의 수동 확인 항목으로 검증한다.)

**품질 게이트 (필수 테스트 — 이동되는 `lib/layout-session-client.test.ts`에 케이스 추가; 기존 케이스는 무수정 유지):**

| 케이스 | 기대 동작 (정확히 단정) |
| --- | --- |
| `resolveWsUrl` 주입 | 클라이언트가 **주입된 값**으로 `new WebSocket`을 생성한다 (기본값 미사용 단정 포함) |
| 미주입 시 기본값 | `defaultWsUrl()` 결과 사용 — `http` 환경 `ws://`·`https` 환경 `wss:` 각각 URL 형식 단정 |
| `defaultWsUrl` 단위 | location 유도 URL이 `${protocol}//${host}/api/ws/layout` 형식 (jsdom location 교체로 두 프로토콜 확인) |

### D-3. 이미지 캐시 모듈 호스트 격리 + `EditorResourceRegistry` 기반 API 호출 완전 분리 (확정 2026-11-19)

**배경 (§2·§3.1)**: `@publix/layout-editor` 패키지 내에서 `fetchApi`/`fetchBlob`을 직접 호출하면 패키지가 특정 백엔드 엔드포인트(`/code/*`, `/storage/*`)에 강결합된다. 따라서 `layout-element` 엔진의 `FontLoader.registerLoader` / `ColorRegistry.registerLoader`와 동일한 의존성 역전(IoC) 패턴인 **`EditorResourceRegistry`**를 도입해 패키지 내부의 모든 직접 API 호출을 제거하고, 호스트 스토리지 API(`/storage/image|ad/*`)를 호출하는 `image-cache.ts`는 호스트 앱(`apps/layout-ui/src/lib/`)에 격리한다.

1. **호스트 이미지 캐시 모듈 분리 (`apps/layout-ui/src/lib/image-cache.ts`, 앱 잔류)**:
   - `lib/layout-loader.ts`의 L230~314 블록(`imageUrlCache`, `resolveImageUrl`, `resolveAdUrl`, `imageUrlLoader`, `releaseLayoutImageCache`, `invalidateImageCache`, `reloadImageByUid`)을 `apps/layout-ui/src/lib/image-cache.ts`로 **절단 이동**한다(복사 금지 — §0-10).
   - 이 모듈은 호스트의 `/storage/image/${uid}?variant=work` 및 `/storage/ad/${uid}?variant=work` 엔드포인트를 호출하므로 패키지로 이동하지 않고 **호스트(`apps/layout-ui/src/lib/`)에 잔류**한다.
   - `apps/layout-ui/src/components/panels/image-pane.tsx`는 `reloadImageByUid`를 `@/lib/image-cache`에서 직접 import한다.
2. **패키지 리소스 로더 레지스트리 신설 (`packages/layout-editor/src/lib/editor-resources.ts`)**:
   - `EditorResourceLoaders` 인터페이스를 정의하고 `EditorResourceRegistry` 싱글턴(`register`, `reset`, `loadFonts`, `loadColors`, `loadStylePresets`, `loadUnitConfig`, `releaseImageCache`)을 공개 배럴(`@publix/layout-editor`)로 export한다:
     - `loadFonts?: () => Promise<FontInfoResponse[]>` (미등록 시 `[]`)
     - `loadColors?: () => Promise<ColorInfoResponse[]>` (미등록 시 `[]`)
     - `loadStylePresets?: () => Promise<TextStylePresetResponse[]>` (미등록 시 `[]`)
     - `loadUnitConfig?: () => Promise<UnitConfigResponse | null>` (미등록 시 `null` → `UnitProvider`가 기본 단위 설정 사용)
     - `releaseImageCache?: () => void` (미등록 시 no-op)
3. **패키지 내부 직접 API 호출 6곳 + 언마운트 캐시 해제 전면 교체**:
   - `contexts/unit-context.tsx`: `fetchApi('/code/unit-info')` 제거 → `EditorResourceRegistry.loadUnitConfig()` 사용
   - `components/toolbar/editor-ribbon.tsx`: `fetchApi('/code/color-info' | '/code/font-info' | '/code/text-style-preset')` 제거 → `EditorResourceRegistry.loadColors()` / `loadFonts()` / `loadStylePresets()` 사용
   - `components/dialog/use-page-style-options.ts`: `EditorResourceRegistry.loadFonts()` / `loadColors()` 사용
   - `components/dialog/page-setting-dialog.tsx`: `EditorResourceRegistry.loadFonts()` / `loadColors()` 사용
   - `components/dialog/frame-style-dialog.tsx`: `EditorResourceRegistry.loadColors()` 사용
   - `components/dialog/td-style-dialog.tsx`: `EditorResourceRegistry.loadColors()` 사용
   - `components/layout-editor.tsx`: 언마운트 effect에서 `releaseLayoutImageCache()` 대신 `EditorResourceRegistry.releaseImageCache()` 호출
4. **호스트 로더 등록 (`apps/layout-ui/src/lib/layout-loader.ts`)**:
   - `registerLayoutLoaders()`에서 엔진 로더(`FontLoader`, `ColorRegistry`, `LayoutImageElement.urlLoader = imageUrlLoader`)와 함께 `EditorResourceRegistry.register({ loadFonts, loadColors, loadStylePresets, loadUnitConfig, releaseImageCache: releaseLayoutImageCache })`를 일괄 등록한다 (`registerDevResourceFallbacks()`에서도 dev 폴백 등록).
   - 검증: `grep -rn "fetchApi\|fetchBlob\|fetch(" packages/layout-editor/src` → **코드 호출 0건**.

**품질 게이트 (필수 테스트 — `packages/layout-editor/src/lib/editor-resources.test.ts` + `apps/layout-ui/src/lib/image-cache.test.ts`):**

| 파일 | 케이스 | 기대 동작 (정확히 단정) |
| --- | --- | --- |
| `packages/layout-editor/src/lib/editor-resources.test.ts` | 미등록 기본 폴백 | 로더 미등록 상태에서 `loadFonts`/`loadColors`/`loadStylePresets`는 `[]`, `loadUnitConfig`는 `null`, `releaseImageCache`는 no-throw |
| 〃 | 로더 등록·부분 갱신·해제 | `EditorResourceRegistry.register`로 주입한 각 로더의 반환값이 정확히 전달되고 `reset()` 후 기본 폴백으로 복귀 |
| `apps/layout-ui/src/lib/image-cache.test.ts` | `releaseLayoutImageCache` | 캐시된 **모든** blob URL이 `revokeObjectURL`로 해제되고 Map이 비워진다 |
| 〃 | `invalidateImageCache(uid)` | 해당 uid의 blob URL만 해제·제거되고 **타 항목은 유지**된다 |
| 〃 | `reloadImageByUid` | 캐시 무효화 후 `url === 'IMAGE/{uid}'`인 요소의 `reloadImage()`만 호출된다 (다른 url 요소 미호출 단정 포함) |
| 〃 | `imageUrlLoader` | `IMAGE/`·`AD/` 접두사 URL은 fetchBlob → blob URL 캐싱 후 반환, **동일 URL 재요청은 fetchBlob 재호출 없이 캐시 반환**, 그 외 URL은 그대로 통과 |

### D-4. `useSelectDefault` → `@publix/ui`

앱 전역 20+ 파일이 사용하는 제네릭 훅이므로 "shared hooks" 홈인 `@publix/ui`로 이동한다.

1. `git mv apps/layout-ui/src/hooks/use-select-default.ts packages/ui/src/hooks/use-select-default.ts` (내용 무수정).
2. `packages/ui/src/index.ts` Hooks 섹션에 `export * from './hooks/use-select-default';` 추가 (이름 충돌 확인: 기존 배럴에 `useSelectDefault` 없음).
3. 앱의 모든 `from '@/hooks/use-select-default'`를 `from '@publix/ui'`로 교체 (grep으로 전수: `grep -rn "use-select-default" apps/layout-ui/src`).

### D-5. `getMimeType`·`pxToMm` → `@publix/core`

두 함수 모두 순수 유틸이며 앱/패키지 양쪽이 소비한다. 단일 소스를 위해 core로 승격한다.

1. 신규 `packages/core/src/lib/mime.ts` — `getMimeType`(원본 JSDoc 보존). 신규 `packages/core/src/lib/px-to-mm.ts` — `pxToMm`(원본 JSDoc 보존). **두 함수 모두 본문 무수정 이동** — 재작성·"개선" 금지.
2. `packages/core/src/index.ts`에 배럴 추가 (core 패턴 준수): `export * from './lib/mime.js';` / `export * from './lib/px-to-mm.js';`
3. `components/media/utils.ts`에서 `getMimeType` 제거(**파일에 다른 export가 있으면 파일 유지, 없으면 파일 삭제 — 재수출 shim 금지, §0-11**), 소비처(`media-thumbnail-card.tsx`)는 `@publix/core` import로 교체. 검증: `grep -n "getMimeType" apps/layout-ui/src/components/media/utils.ts` → 0건(또는 파일 부재).
4. `lib/utils.ts`에서 `pxToMm` 제거, 소비처(`components/image/image-detail-sidebar.tsx`, `components/ad/ad-detail-sidebar.tsx`)는 `@publix/core` import로 교체. 에디터 pane 2개의 교체는 Phase 1-3 소비자 전체 교체에서 수행(아직 앱 내부에 있으므로 `@/lib/utils` → `@publix/core`).

**품질 게이트 (필수 테스트 — core는 테스트 인프라가 있으므로 원본 동작 기준 테스트 작성):**

| 파일 | 케이스 (원본 JSDoc `@example` 값을 우선 포함) |
| --- | --- |
| `packages/core/src/lib/px-to-mm.test.ts` | `pxToMm(96, 96) === 25.4`, `pxToMm(10, 0) === 0`(dpi ≤ 0 폴백), 1자리 반올림 단정 |
| `packages/core/src/lib/mime.test.ts` | 매핑된 확장자(`jpg`→`image/jpeg`, `tiff`, `eps`→`application/postscript`, `pdf`, `ai`→`application/pdf`) + **미등록 확장자의 원본 폴백 동작**(원본 구현을 읽고 그 반환값을 그대로 단정 — 새 동작을 발명하지 않는다) |

### D-6. `unit-context` 이동 + `EditorResourceRegistry.loadUnitConfig` 연동

`contexts/unit-context.tsx`는 이동 대상 집합에 포함되며, 기존 `fetchApi<UnitConfigResponse>('/code/unit-info')` 직접 호출을 `EditorResourceRegistry.loadUnitConfig()` 호출로 교체해 패키지 내 직접 API 호출을 제거한 뒤 이동한다 (`unit-context.test.tsx`도 `EditorResourceRegistry.register({ loadUnitConfig })` 기반으로 검증). 이동 후:

- 앱 라우트 6곳(`admin.tsx`, `planner.tsx`, `print-control.tsx`, `editor/{-$uid}.tsx`, `ad-editor/{-$uid}.tsx`, `dev-playground.tsx`)의 `UnitProvider` import가 `@publix/layout-editor`로 바뀐다.
- 앱 컴포넌트(`text-style-preset/*`, `unit-info/unit-info-dialog.tsx`)의 `useUnits` import가 같은 배럴로 바뀐다.
- React 컨텍스트의 동일성은 모듈 인스턴스로 결정되므로, 앱과 패키지가 **같은 패키지 모듈**을 import 하는 한 단일 Provider/소비 관계가 유지된다.

### D-7. 피처 구성 (Feature Configuration) — 멀티호스트 대비

**배경 (§1 멀티호스트 동기)**: 패키지는 신문편집(`layout-ui`)과 추후 DTP 앱이 공유한다. 걸침프레임(cross-page span)·멀티 페이지·페이지 패널은 DTP용 기능이며, 신문편집 호스트에서는 숨겨야 한다. 기반이 되는 사실:

- `layout-element` 엔진은 **`crossPageSpan` 피처 플래그를 이미 지원**하며(기본 OFF, `docs/ENGINE.md` §14 — 바이트 동일 OFF 경로), UI 일부는 이 플래그를 이미 따른다 (`grep -n "showCrossPage" apps/layout-ui/src/components/editor/layout-editor.tsx` — 페이지 요소의 플래그를 읽어 전달).
- 현재 `layout-editor.tsx`의 `if (el) el.crossPageSpan = true;`(L2140 부근 — `grep -n "crossPageSpan = true" apps/layout-ui/src/components/editor/layout-editor.tsx`로 특정)가 **무조건 ON**으로 만들고 있다 — 이 줄이 피처 구성의 엔진 연결점이다.
- `LayoutEditorRole` 기반 게이팅(`frame-role.ts`)이 이미 존재하므로, prop 기반 피처 게이팅은 코드베이스의 기존 관습과 같은 방향이다.

**설계**:

1. 신규 파일 `components/editor/features.ts` (Phase 2 생성, Phase 4 이동 — `components/editor/index.ts` 배럴에 `export * from './features';` 추가):

```ts
/**
 * 호스트 앱이 on/off 하는 편집기 피처 그룹.
 * 미지정 필드는 false로 간주하지 않고, 병합 결과(§D-7 3)에 따라 기본 프로파일을 따른다.
 */
export type LayoutEditorFeatures = {
  /** 멀티 페이지 문서: 'page' 사이드바 패널, 면 추가/제거/순서변경/면번호 UI. */
  pages?: boolean;
  /** 걸침 프레임(cross-page span): 관련 UI + 엔진 crossPageSpan 플래그. */
  crossPageSpan?: boolean;
};

/** 신문편집 프로파일 — DTP용 페이지·걸침 기능 OFF. */
export const NEWSPAPER_PROFILE: LayoutEditorFeatures = { pages: false, crossPageSpan: false };

/** DTP 프로파일 — 전체 기능 ON. */
export const DTP_PROFILE: LayoutEditorFeatures = { pages: true, crossPageSpan: true };

/** 기본값 — 현행 동작 유지(전부 ON). 호스트가 프로파일을 명시 전달할 때까지의 하위호환 기본값이다. */
export const DEFAULT_FEATURES: LayoutEditorFeatures = { pages: true, crossPageSpan: true };

/**
 * 수신 features를 기본값과 병합해 확정 피처 집합을 만든다 — 유일한 병합 지점.
 *
 * @param features - 호스트가 전달한 피처 지정. `undefined`면 전부 기본값.
 * @returns 모든 피처가 확정된 값 (부분 지정은 지정된 필드만 오버라이드)
 * @throws 없음
 *
 * @example
 * resolveFeatures();                      // { pages: true, crossPageSpan: true }
 * resolveFeatures({ pages: false });       // { pages: false, crossPageSpan: true }
 * resolveFeatures(NEWSPAPER_PROFILE);     // { pages: false, crossPageSpan: false }
 */
export const resolveFeatures = (features?: LayoutEditorFeatures): Required<LayoutEditorFeatures> => ({
  ...DEFAULT_FEATURES,
  ...features,
});
```

2. `LayoutEditorProps`에 `features?: LayoutEditorFeatures` 추가 (선택적 — 미전달 시 `DEFAULT_FEATURES`). `LayoutEditor`는 `resolveFeatures(features)`를 **1회만 호출**해 그 결과를 FeaturesContext로 하부 트리에 공급한다(`features-context.tsx` — D-1의 패널 상태 컨텍스트와 동일한 provider/useXxx 패턴. 컨텍스트 기본값은 `createContext(resolveFeatures())` — Provider 밖 소비 시 throw하지 않고 기본값을 반환). 리본·패널·컨텍스트 메뉴는 `useEditorFeatures(): Required<LayoutEditorFeatures>`로 읽는다.
3. **엔진 플래그 연결**: 위 grep으로 특정한 무조건 대입 줄을 `el.crossPageSpan = features.crossPageSpan === true;`로 교체한다(D-7-2의 `resolveFeatures` 결과 사용). 걸침 UI 중 `showCrossPage`처럼 엔진 플래그를 이미 읽는 부분은 자동으로 따라온다.
4. **게이팅 포인트** — `pages === false`일 때 비노출, `crossPageSpan === false`일 때 비노출:

| 피처 | 게이팅 포인트 | 찾는 법 |
| --- | --- | --- |
| `pages` | 사이드바 `'page'` 등록(면 관리 패널) 탭·패널 비노출 | D-1 레지스트리의 `EditorSidebar`가 렌더 시 `key === 'page'` 등록을 `features.pages === false`면 제외. 복원된 `sidebarTab === 'page'`가 목록에 없으면 기본 탭 폴백(D-1의 `initialActiveTab` 검증과 동일 경로) |
| `pages` | 면 추가·제거·순서변경·면번호 편집 진입 UI(리본/컨텍스트 메뉴 버튼) | `grep -rn "pageAddOpen\|pendingRemove\|pendingReorder\|pageNumberTarget\|PageAddDialog\|PageRemoveConfirm\|PageNumberSingleDialog" components/editor` — 이 상태를 여는 **버튼/메뉴 아이템**이 게이팅 대상(다이얼로그 컴포넌트 자체는 잔류) |
| `crossPageSpan` | 걸침 생성/편집 진입 UI(컨텍스트 메뉴·리본·칩) | `grep -rn "crossPageSpan\|applyCrossPageSpan\|걸침" components/editor` — 엔진 플래그를 안 읽는 진입 UI만 개별 게이팅 |

   **전수 원칙**: 기능 OFF는 "진입점 비노출"로 충분하다(내부 함수·다이얼로그 코드는 잔류). 게이팅 누락 탐지는 Phase 2 수동 확인(신문 프로파일 화면에서 면 관리·걸침 진입점이 전부 보이지 않는지)으로 검증한다.

   **게이팅 구현 규칙 (편법 방지):**
   - 게이팅은 **조건부 렌더링**로만 구현한다 — CSS 숨김(`hidden`·`display:none`·클래스 토글)·`aria-hidden` 처리 금지.
   - 판정값은 `useEditorFeatures()` **컨텍스트에서만** 읽는다 — 각 컴포넌트가 자기 기본값을 재정의하거나 별도 prop으로 흘리지 않는다(단일 소스).
   - 게이팅 분기는 진입 UI의 렌더 지점에 둔다 — 기존 컴포넌트의 props·상태 구조를 바꾸지 않는다.

5. **적용 시점 (별도 승인 사항)**: 패키지 기본값은 현행 동작(전체 ON)을 유지한다. `layout-ui`에 `NEWSPAPER_PROFILE`을 실제 전달해 신문 화면에서 페이지 기능을 끄는 것은 **제품 동작 변경**이므로, 본 추출 작업과 별도로 사용자 승인 후 적용한다 (D-7의 구현·검증은 프로파일 전달 여부와 무관하게 완료해 둔다).
6. 추후 DTP 앱은 `features={DTP_PROFILE}`(또는 부분 지정)을 전달한다. 새 피처 그룹이 필요하면 `LayoutEditorFeatures`에 필드를 추가하고 게이팅 포인트 표를 갱신한다 — 확장은 이 인터페이스를 통해서만.

**품질 게이트 (필수 테스트 — `components/editor/features.test.ts` + `features-context.test.tsx`, Phase 2 작성 → Phase 4 함께 이동):**

| 케이스 | 기대 동작 (정확히 단정) |
| --- | --- |
| `resolveFeatures()` | `{ pages: true, crossPageSpan: true }` (DEFAULT) |
| `resolveFeatures({ pages: false })` | `{ pages: false, crossPageSpan: true }` — **부분 지정은 그 필드만 오버라이드** |
| `resolveFeatures(NEWSPAPER_PROFILE)` / `resolveFeatures(DTP_PROFILE)` | 각각 전부 false / 전부 true |
| FeaturesProvider 공급 | 병합된 값이 자식의 `useEditorFeatures()`로 그대로 반환 |
| Provider 밖 소비 | throw하지 않고 `DEFAULT_FEATURES` 반환 |

### D-8. AI 틀넘침 자동 맞춤 제거 (확정 2026-11-19)

**근거**: ① MCP 에이전트 세션이 `text.replace` op 등으로 오버플로우 텍스트 압축을 지시할 수 있어 자동 맞춤은 기능적으로 중복이다. ② AI 사용 여부가 `MediaAIInfo`(media 스키마, 호스트 도메인 결정)에 있고 `getAiStatus`가 이를 조회 — LayoutEditor 독립성 침해. ③ fitText의 system prompt가 "너는 신문 기사 편집자다"로 시작하는 신문 특화 프롬프트다. ④ 소비처는 에디터 내부에 국한되어 있어 제거가 외부에 영향을 주지 않는다.

**동작 보존 원칙과의 관계**: 본 항목은 **의도된 기능 제거**(사용자 승인 2026-11-19)로, "현행과 동일하게 동작" 원칙의 명시적 예외다. V13의 AI 맞춤 행은 "기능 부재 확인"으로 대체된다.

**제거 목록** (전수 grep: `grep -rn "getAiStatus\|fitText\|aiFitMode\|armFitCheck\|useAiFitLoop\|AiFitMode\|onPlaceGunPlaced\|aiProcessing" apps/layout-ui/src`):

| 파일 | 제거 내용 |
| --- | --- |
| `lib/editor-ai.ts` | **파일 삭제** (`getAiStatus`·`fitText`) |
| `hooks/editor/use-ai-fit-loop.ts` | **파일 삭제** |
| `components/editor/layout-editor.tsx` | `getAiStatus` import(부근 L107)·`aiFitMode` state(L480 부근)·`getAiStatus` effect(L482~502 부근)·`armFitCheckRef`(L349~355·L676·L1525~1534 부근)·`useAiFitLoop` 호출·`EditorRibbon` props `aiFitMode`/`onAiFitModeChange`(L2296 부근) — grep 앵커로 특정 |
| `components/editor/editor-ribbon.tsx` | `aiFitMode`·`onAiFitModeChange` props와 자동/수동 토글 UI(부근 L100~101·L128·L192~197) |
| `lib/editor-commands.ts` | `LayoutOpsContext.onPlaceGunPlaced` deps 필드(L96 부근)와 호출부(L1557 부근) — 유일 소비자가 `armFitCheck`이므로 함께 제거 |
| `lib/editor-commands.test.ts` | `onPlaceGunPlaced` 검증 케이스 2건(부근 L1032~1041·L1214~1230) 제거 — **기능 제거의 정당한 동반 제거** (§0-12의 "테스트 무결성"은 생존 기능에 적용; 제거된 기능을 검증하던 테스트는 함께 제거한다) |

**잔류·후속 (제거하지 않는 것):**
- 엔진 `layout-element`의 `aiProcessing` 휘발성 오버레이 속성: 미사용이 되어도 **수정 금지 규정(§0-3)에 따라 그대로 잔류** — 무해한 미사용 속성.
- API `apps/api/src/modules/editor/ai/`(controller·route·service)와 DTO `packages/dto/src/editor/ai/`: 에디터 제거 후 소비자가 없는 죽은 엔드포인트가 되나, **이 계획서(apps/layout-ui + packages/layout-editor)의 범위 밖** — 후속 정리 과제로 §13 부록에 기록한다.
- `MediaAIInfo` 스키마·admin 관리 UI(`media-ai-dialog`)·system 모듈: **다른 기능이 소유하므로 유지** (fitText와 무관).

**품질 게이트 (제거 검증 — 신규 유닛 테스트 없이 grep·수동 확인으로 단정):**

| 검증 | 기대 결과 |
| --- | --- |
| `grep -rn "getAiStatus\|fitText\|aiFitMode\|armFitCheck\|useAiFitLoop\|AiFitMode\|onPlaceGunPlaced" apps/layout-ui/src` | **0건** (`aiProcessing`은 엔진 한정 — 레이어드 문자열 제외) |
| `test ! -f apps/layout-ui/src/lib/editor-ai.ts && test ! -f apps/layout-ui/src/hooks/editor/use-ai-fit-loop.ts` | 두 파일 부재 |
| 에디터 테스트(`editor-commands.test.ts` 포함) 전체 | onPlaceGunPlaced 케이스 제거 후 전부 통과 — 생존 assertion 약화 없음 |
| 수동(가능 시) | 리본에 AI 자동/수동 토글이 없고, 플레이스건 배치 후 어떤 자동 압축도 동작하지 않음 |

## 7. 패키지 구성 파일 (완전한 내용 — §7.1~7.4는 Phase 3, 배럴 §7.5는 Phase 4에서 생성)

> §7의 파일들은 **내용을 그대로 생성**한다 — 필드 추가·삭제·버전 표기 임의 변경 금지(§0-11). 이미 검증된 구성이며 "개선"은 계획에 없다.

### 7.1 `packages/layout-editor/package.json`

```json
{
  "name": "@publix/layout-editor",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "dependencies": {
    "@publix/core": "workspace:*",
    "@publix/dto": "workspace:*",
    "@publix/ui": "workspace:*",
    "layout-element": "workspace:*",
    "lucide-react": "^1"
  },
  "peerDependencies": {
    "opentype.js": "^2.0.0",
    "react": "^19",
    "react-dom": "^19"
  },
  "devDependencies": {
    "@testing-library/react": "^16",
    "@testing-library/user-event": "^14",
    "@types/opentype.js": "^1.3.10",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "@vitest/coverage-v8": "^3",
    "jsdom": "^26",
    "opentype.js": "^2.0.0",
    "react": "^19",
    "react-dom": "^19",
    "typescript": "^7.0.2",
    "vitest": "^3"
  }
}
```

> 의존 근거: `layout-element(+react)`는 엔진, `lucide-react`는 에디터 UI 아이콘(예: `Loader2`), `@publix/ui`는 shadcn 프리미티브, `@publix/dto`는 DTO/스키마, `@publix/core`는 `fetchApi`/logger/ErrorCode. `opentype.js`·`react`·`react-dom`은 `layout-element`의 peer 계약을 따른다(peer + devDeps로 로컬 테스트 가능).

### 7.2 `packages/layout-editor/tsconfig.json`

```json
{
  "extends": "../core/tsconfig/react-lib.json",
  "compilerOptions": {
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["node", "react"],
    "paths": {
      "@/*": ["./src/*"]
    }
  },
  "include": ["src/**/*.ts", "src/**/*.tsx"]
}
```

> `@/*` alias 유지가 핵심 — 이동된 파일 내부의 `@/components/editor/...`, `@/lib/...`, `@/icons`, `@/hooks/editor/...`, `@/contexts/...` import가 **재작성 없이** 그대로 작동한다(§3.4).

### 7.3 `packages/layout-editor/vitest.config.ts`

```ts
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    globals: false,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
    },
  },
});
```

> `"type": "module"` 패키지의 ESM 설정 파일에는 `__dirname` 전역이 없으므로 표준인 `fileURLToPath(new URL(...))` 방식을 쓴다 — 임의로 `path.resolve(__dirname, ...)`로 되돌리지 않는다.

> 커버리지 threshold는 초기 배럴(coverage baseline)을 잰 후 별도 작업으로 추가한다(앱은 80% 기준이나, 이동된 소스 대비 배럴이 다르므로 섣부른 고정은 위험). Phase 5에서 `vitest run --coverage`로 수치를 기록해 문서에 남긴다.

### 7.4 `packages/layout-editor/src/test/setup.ts`

`apps/layout-ui/src/test/setup.ts`(CSS.escape 폴리필, 14줄)를 그대로 복사한다. JSDoc 주석 포함 원본 보존.

### 7.5 `packages/layout-editor/src/index.ts` (공개 배럴 — 최종)

```ts
/**
 * @publix/layout-editor — 지면 편집기 공유 패키지.
 *
 * layout-element 엔진 위에 구축된 React 편집기 컴포넌트(LayoutEditor), 훅,
 * 조판 단위 변환, 편집기 메타데이터, 레이아웃 세션(MCP 에이전트) 클라이언트를
 * 단일 배럴로 공개한다. 소비 앱은 `configureApi`(origin)와 리소스 로더 등록,
 * 사이드바 패널 조립(`panels`)과 `resolvePlaceGunItem`을 제공한다.
 *
 * @module @publix/layout-editor
 */

// ── Editor components (LayoutEditor + popover/pane/ribbon 트리) ─────────────
export * from './components';

// ── Editor hooks ────────────────────────────────────────────────────────────
export * from './hooks/use-editor-history';
export * from './hooks/use-editor-zoom';
export * from './hooks/use-page-focus';
export * from './hooks/use-page-mount-manager';
export * from './hooks/use-editor-clipboard';
export * from './hooks/use-editor-selection-style';
export * from './hooks/use-lockup-actions';
export * from './hooks/use-editor-table-actions';
export * from './hooks/use-editor-dialog-handlers';
export * from './hooks/use-editor-keyboard';
export * from './hooks/use-toolbar-scroll-compensation';
export * from './hooks/use-shortcut-metric-steps';
export * from './hooks/use-editor-context-menu';
export * from './hooks/use-insert-context-menu';
export * from './hooks/build-role-menu-items';

// ── Lib ─────────────────────────────────────────────────────────────────────
export * from './lib/units';
export * from './lib/editor-metadata';
export * from './lib/editor-resources';
export * from './lib/layout-session-client';
export * from './lib/layout-session-policy';
export * from './lib/place-gun-source-error';

// ── Contexts ─────────────────────────────────────────────────────────────────
export * from './contexts/edit-manager-context';
export * from './contexts/unit-context';
```

> - 순수 데이터 모듈(`page-focus`, `page-edit-ops`, `text-style`, `paper-size`, `layout-editor-utils`, `table-border-utils`, `mutation-batch`, `frame-role`, `frame-position`, `column-setting`, `editor-shortcut-data`, `pattern-data`, `read-page-data`, `space-scan`, `document-walk`, `layout-summary`, `editor-commands`, `lockup-actions` 등)은 이미 `./components` 배럴(`components/index.ts`) 또는 내부 경유로 공개되므로 중복 나열하지 않는다.
> - `editor-resources.ts`(`EditorResourceRegistry`)는 호스트(`apps/layout-ui/src/lib/layout-loader.ts`)가 리소스 로더를 등록하기 위해 배럴에서 공개하며, 호스트 스토리지 전용인 `image-cache.ts`는 호스트(`apps/layout-ui/src/lib/image-cache.ts`)에 잔류한다.
> - icons는 공개하지 않는다(에디터 내부 전용).
> - 배럴 생성 후 `pnpm tsc --noEmit`으로 `export *` 간 이름 충돌을 검증한다.

## 8. 단계별 실행 계획

### Phase 0 — 기준선 확보

1. 루트 `AGENTS.md`, `RULES.md`, `apps/layout-ui/AGENTS.md` 로드.
2. 기준선 기록:

```bash
cd apps/layout-ui && pnpm tsc --noEmit   # 결과 기록
cd apps/layout-ui && pnpm vitest run     # 결과 기록 (사전 실패 존재 시 목록화)
cd packages/ui && pnpm tsc --noEmit
cd packages/core && pnpm tsc --noEmit
```

**완료 기준**: 기준선 결과가 문서화됨(사전 결함은 이후 Phase의 "신규 결함" 판정에서 제외).

### Phase 1 — 공유 패키지 기반 작업 (D-4, D-5 + 소비자 전체 교체)

1. D-4 수행 (`useSelectDefault` → ui).
2. D-5 수행 (`getMimeType`, `pxToMm` → core).
3. **소비자 전체 교체 (grep 기반, 누락 금지)** — 이 시점에서 앱 전체가 녹색이어야 하므로, 에디터 트리 내부 소비처도 포함해 **전부** 한 번에 교체한다:
   - `from '@/hooks/use-select-default'` → `from '@publix/ui'` (앱 20+ 파일 + `components/editor/popover/page-setting-dialog.tsx`)
   - `getMimeType` — `components/media/media-thumbnail-card.tsx` + `components/editor/pane/{ad-pane,image-pane}.tsx` → `from '@publix/core'`
   - `pxToMm` — `components/image/image-detail-sidebar.tsx`, `components/ad/ad-detail-sidebar.tsx`, `components/editor/pane/{ad-pane,image-pane}.tsx` → `from '@publix/core'`
4. 검증:

```bash
cd packages/ui && pnpm tsc --noEmit
cd packages/core && pnpm tsc --noEmit && pnpm vitest run   # D-5 신규 모듈 테스트(mime/px-to-mm) 포함
cd apps/layout-ui && pnpm tsc --noEmit && pnpm vitest run
grep -rn "from '@/hooks/use-select-default'" apps/layout-ui/src   # 0건
grep -rn "pxToMm" apps/layout-ui/src/lib/utils.ts                   # 0건
grep -rn "getMimeType" apps/layout-ui/src/components/media/utils.ts # 0건 (또는 파일 부재)
test ! -f apps/layout-ui/src/hooks/use-select-default.ts           # 원본 파일 부재 (git mv 확인)
```

**완료 기준**: 위 명령 전부 통과 (교체 대상은 grep `grep -rln "use-select-default\|getMimeType\|pxToMm" apps/layout-ui/src`로 전수 확인). §6 D-5 품질 게이트(mime/px-to-mm 테스트) 작성·통과.
### Phase 2 — 앱 내 사전 리팩터 (D-8, D-3, D-2, D-1, D-7)

> 목적: 이동 대상 집합을 자기완결(§3.4)로 만든다. **모든 신규/수정 파일은 §5.1 집합 내부 경로에만 위치한다.**

1. **D-8 수행** (§6 D-8 제거 목록 그대로): `editor-ai.ts`·`use-ai-fit-loop.ts` 삭제, `layout-editor.tsx`·`editor-ribbon.tsx` 배선 제거, `editor-commands.ts`의 `onPlaceGunPlaced` deps 제거 + `editor-commands.test.ts` 해당 케이스 2건 제거. 검증: `grep -rn "getAiStatus\|fitText\|aiFitMode\|armFitCheck\|useAiFitLoop\|AiFitMode\|onPlaceGunPlaced" apps/layout-ui/src` → 0건, 두 파일 부재 확인. **제거를 다른 D 앞에 수행해 이동 집합을 먼저 축소한다.**
2. **D-3 수행**: `apps/layout-ui/src/lib/image-cache.ts` 신규 생성(§6 D-3 — 절단 이동, 호스트 잔류) 및 `packages/layout-editor/src/lib/editor-resources.ts`(`EditorResourceRegistry`) 신설. `layout-loader.ts`에서 이미지 캐시 블록(L230~314 부근) 완전 제거·`imageUrlLoader`/`releaseLayoutImageCache`를 `@/lib/image-cache`에서 import하고 `EditorResourceRegistry.register`로 글꼴/색상/프리셋/단위설정/이미지캐시해제 로더를 등록. 에디터 내부 `/code/*` 호출 6곳과 `layout-editor.tsx` 언마운트 캐시 해제를 `EditorResourceRegistry` 호출로 교체하고 `image-pane.tsx`의 `reloadImageByUid`는 `@/lib/image-cache`에서 import. 검증: `grep -n "imageUrlCache\|resolveImageUrl\|resolveAdUrl\|imageUrlLoader\|releaseLayoutImageCache\|invalidateImageCache\|reloadImageByUid" apps/layout-ui/src/lib/layout-loader.ts` (정의 0건, import/등록만 존재), `grep -rn "fetchApi\|fetchBlob\|fetch(" packages/layout-editor/src` → 코드 호출 0건. §6 D-3 품질 게이트(`editor-resources.test.ts`·`image-cache.test.ts`) 작성·통과.
3. **D-2 수행**: `layout-session-client.ts`의 `resolveWsUrl` 교체(§6 D-2 — 기존 함수 완전 교체, 데드 코드 잔류 금지) + `LayoutSessionClientDeps.resolveWsUrl` 추가, `LayoutEditorProps.layoutSessionResolveWsUrl` 추가, `routes/editor/{-$uid}.tsx`에 리졸버 전달. 검증: `grep -rn "process.env" apps/layout-ui/src` → 0건. §6 D-2 품질 게이트(`layout-session-client.test.ts` 추가 케이스) 작성·통과.
4. **D-1 수행** (§6 D-1의 순서 그대로): ① desk 패널 4종·`place-gun-helpers`를 `components/panels/`로 `git mv` + `pane/index.ts` 배럴 갱신 + 신문 지면 컨텍스트 `PageInfo`/`PageInfoProvider`/`usePageInfo`(`page-info-context.tsx`) 분리 및 `onSavePattern`(`SavePatternRequest`) 콜백 분리(`mediaUid` 패키지 제거) → ② `panel-registry.ts`·`panels-state-context.tsx` 생성(제시된 코드 그대로) → ③ `EditorMetadata` 교체(`panelStates` bag·`SidebarTab` 확장) + `LayoutEditor` panelStates/panels/`resolvePlaceGunItem`/`onSavePattern` props·메타데이터 흐름 재배선 → ④ `EditorSidebar` 레지스트리 재작성(역할 하드와이어 제거, `getActiveTab` 핸들, desk 필터 기본값 로직 앱 패널 이전) → ⑤ `PlaceGunSourceError` 분리 + 세션 deps 재배선 → ⑥ 레거시 매핑 어댑터(`lib/editor-metadata-legacy.ts`) + 9개 렌더 사이트 `panels` 조립(현행 노출표 추출 기준). §6 D-1 품질 게이트(`panel-registry.test.ts`·`panels-state-context.test.tsx`·`page-info-context.test.tsx`·`panel-registrations.test.ts`·`editor-metadata-legacy.test.ts`·세션 resolver 주입 케이스) 작성·통과.
5. **D-7 수행**: `components/editor/features.ts` + `features-context.tsx` 신규 생성(§6 D-7 — `resolveFeatures` 단일 병합 지점, 컨텍스트는 조건부 렌더링 게이팅만), `LayoutEditorProps.features` 추가, `layout-editor.tsx`의 엔진 플래그 무조건 대입 조건화(grep으로 특정), 게이팅 포인트 표 기준 진입 UI 적용. **프로파일 전달은 하지 않는다**(기본값 전체 ON으로 현행 동작 유지 — §6 D-7 5항). §6 D-7 품질 게이트(`features.test.ts`·`features-context.test.tsx`) 작성·통과.
6. 검증:

```bash
cd apps/layout-ui && pnpm tsc --noEmit && pnpm vitest run
```

   수동 확인(실행 가능한 경우): dev 서버에서 지면편집·광고지면편집 화면의 **사이드바 탭 구성·순서·기본 탭이 Phase 0 기준선(현행)과 동일**한지, 기사/이미지/광고 검색 필터가 저장 후 재오픈 시 복원되는지(구 저장 데이터 포함 — 레거시 매핑), `layoutSessionResolveWsUrl`이 지정한 세션 연결이 열리는지(네트워크 탭 WS) 확인. 수동 확인이 불가한 환경에서는 관련 단위 테스트·타입 검증으로 갈음하고 미확인 항목을 보고한다.

**완료 기준**: tsc + vitest 녹색 **+ §6 각 절의 품질 게이트 테스트 전부 작성·통과**. 이동 집합(§5.1)이 앱 전용 모듈을 더 이상 import하지 않음을 grep으로 확인:

```bash
grep -rn "from '@/components/ad'\|from '@/components/article'\|from '@/components/image'\|from '@/components/media'\|from '@/components/panels'\|from '@/lib/utils'\|from '@/lib/layout-loader'\|from '@/lib/place-gun-resolver'\|from '@/hooks/use-select-default'" apps/layout-ui/src/components/editor apps/layout-ui/src/hooks/editor apps/layout-ui/src/lib/layout-session-client.ts apps/layout-ui/src/lib/image-cache.ts apps/layout-ui/src/contexts
# → 0건 (desk 패널은 앱 components/panels/에 격리되었고, 세션은 place-gun-source-error만 참조)
grep -rn "getFilters\|initialSidebarState\|articleFilters\|imageFilters\|adFilters" apps/layout-ui/src/components/editor apps/layout-ui/src/lib/editor-metadata.ts
# → 0건 (구 필터 상태 경로 완전 제거 — legacy 어댑터의 raw 참조는 제외)
```

### Phase 3 — 패키지 스캐폴딩

1. `packages/layout-editor/` 디렉터리 생성 후 §7의 4개 구성 파일 + `src/index.ts` 배럴 생성(이 시점엔 배럴이 참조하는 모듈이 없으므로 **주석 처리된 빈 배럴**로 두거나, Phase 4에서 한 번에 완성한다. 순서 단순화를 위해 본 Phase에서는 `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/test/setup.ts`만 생성).
2. `apps/layout-ui/package.json`의 `dependencies`에 `"@publix/layout-editor": "workspace:*"` 추가.
3. `pnpm install` 실행 (워크스페이스 링크 생성 — 루트 AGENTS의 "pnpm add/remove 승인" 규정상, **본 계획서의 실행 승인이 이 의존성 추가에 대한 승인으로 간주된다. 실행 승인 전에는 2-3을 수행하지 않는다.**)
4. `apps/layout-ui/src/index.css`의 기존 `@source "../../../packages/ui/src";` 바로 아래에 추가:

```css
@source "../../../packages/layout-editor/src";
```

**완료 기준**: `pnpm install` 성공, Phase 0 대비 앱 tsc 무손상(아직 소스 이동 없음).

### Phase 4 — 대규모 이동 (git mv + 소비자 재작성 + 배럴)

1. **소비자 전수 조사** — 이동 전에 앱 전체에서 이동 심볼의 소비를 확정한다 (§5.4 표를 보강):

```bash
grep -rn "from '@/components/editor\|from '@/hooks/editor\|from '@/icons'" apps/layout-ui/src --include='*.ts' --include='*.tsx' | grep -v "src/components/editor\|src/hooks/editor"
grep -rn "from '@/lib/units'\|from '@/lib/editor-commands'\|from '@/lib/layout-summary'\|from '@/lib/place-gun-source-error'\|from '@/lib/read-page-data'\|from '@/lib/space-scan'\|from '@/lib/document-walk'\|from '@/lib/pattern-data'\|from '@/lib/lockup-actions'\|from '@/lib/editor-metadata'\|from '@/lib/layout-session-policy'\|from '@/lib/layout-session-client'" apps/layout-ui/src --include='*.ts' --include='*.tsx' | grep -v "src/components/editor/\|src/hooks/editor/\|src/lib/layout-session-client.ts"
grep -rn "from '@/contexts/edit-manager-context'\|from '@/contexts/unit-context'" apps/layout-ui/src | grep -v "src/contexts/"
```

   나온 모든 파일을 §5.4 표에 추가한다. (`lib/place-gun-resolver`와 `lib/image-cache`는 앱 잔류(§5.2)이므로 이동 조사에서 제외 — 세션·에디터 집합은 Phase 2에서 이미 참조를 끊었다.)

2. **이동**:

```bash
git mv apps/layout-ui/src/components/editor packages/layout-editor/src/components/editor
git mv apps/layout-ui/src/hooks/editor packages/layout-editor/src/hooks/editor
git mv apps/layout-ui/src/icons packages/layout-editor/src/icons
mkdir -p packages/layout-editor/src/lib packages/layout-editor/src/contexts
for f in units.ts units.test.ts editor-commands.ts editor-commands.test.ts layout-summary.ts place-gun-source-error.ts read-page-data.ts space-scan.ts space-scan.test.ts document-walk.ts pattern-data.ts pattern-data.test.ts lockup-actions.ts editor-metadata.ts layout-session-policy.ts layout-session-policy.test.ts layout-session-client.ts layout-session-client.test.ts; do
  git mv "apps/layout-ui/src/lib/$f" "packages/layout-editor/src/lib/$f"
done
for f in edit-manager-context.tsx unit-context.tsx unit-context.test.tsx; do
  git mv "apps/layout-ui/src/contexts/$f" "packages/layout-editor/src/contexts/$f"
done
```

   (Phase 3에서 디렉터리 미생성 시 먼저 `mkdir -p packages/layout-editor/src/{components,hooks,icons,lib,contexts}`. **`lib/place-gun-resolver.ts`(+test)와 `lib/image-cache.ts`(+test)는 앱에 잔류** — git mv 목록에 넣지 않는다(§5.2). 패키지 전용 리소스 레지스트리 `editor-resources.ts`(+test)는 `packages/layout-editor/src/lib/`에 생성된다. Phase 2 신규 파일들(`panel-registry.ts`·`panels-state-context.tsx`·`features.ts`·`features-context.tsx`·각 test)은 디렉터리 이동에 함께 옮겨진다.)

3. **배럴 완성**: §7.5 내용대로 `src/index.ts` 작성 (훅 파일 목록은 실제 `ls src/hooks` 결과 기준, §7.5의 주의사항 적용).
4. **앱 소비자 재작성**: §5.4(및 4-1에서 보강된 표)의 모든 파일에서 `@/components/editor`, `@/hooks/editor`, 관련 `@/lib/*`, `@/contexts/{edit-manager,unit}-context` import를 `@publix/layout-editor`로 교체. 라우트의 `UnitProvider`/`shouldConnectLayoutSession`/`extractEditorMetadata` 등도 모두 배럴 경로로.
5. **앱 잔류물 정리**: `apps/layout-ui/src/components/editor/`, `hooks/editor/`, `icons/` 디렉터리가 비었으면 삭제(git mv가 처리). `lib/utils.ts`·`media/utils.ts`는 Phase 1에서 이미 정리됨.
6. 검증:

```bash
cd packages/layout-editor && pnpm tsc --noEmit
cd apps/layout-ui && pnpm tsc --noEmit
# 앱에 이동 심볼 잔여 import 없음 (0건이어야 함):
grep -rn "from '@/components/editor\|from '@/hooks/editor\|from '@/icons'\|from '@/lib/units'\|from '@/lib/editor-commands'\|from '@/lib/layout-summary'\|from '@/lib/place-gun-source-error'\|from '@/lib/read-page-data'\|from '@/lib/space-scan'\|from '@/lib/document-walk'\|from '@/lib/pattern-data'\|from '@/lib/lockup-actions'\|from '@/lib/editor-metadata'\|from '@/lib/layout-session-policy'\|from '@/lib/layout-session-client'\|from '@/contexts/edit-manager-context'\|from '@/contexts/unit-context'" apps/layout-ui/src
```

**완료 기준**: 양쪽 `tsc --noEmit` 녹색 + 잔여 import 0건.

### Phase 5 — 테스트 실행·커버리지 배럴

1. 패키지 테스트 실행:

```bash
cd packages/layout-editor && pnpm vitest run
```

   이동된 테스트가 패키지 환경(jsdom + setup + alias)에서 녹색이어야 한다. 실패 시: 테스트 파일 내부의 `@/` import가 패키지 alias로 해석되는지, `vitest.config.ts`의 alias 경로, jsdom 누락 API를 순서대로 확인한다. **테스트를 삭제하거나 약화해서 통과시키는 것은 금지(§0-12)** — 고치는 대상은 환경이지 테스트가 아니다. 이동 테스트가 앱 전용 모듈을 import하는 경우가 발견되면: (a) 해당 모듈이 이동 집합 소속인지 누락 여부를 확인하고, (b) 앱 전용이면 fixture를 복제하지 말고 상황을 보고한다.

2. 품질 게이트 테스트 확인 — §6 D-1·D-2·D-3·D-5·D-7의 게이트 테스트(panel-registry, panels-state-context, layout-session-client 추가 케이스[WS+resolver], image-cache, features, features-context, core mime/px-to-mm, 앱의 editor-metadata-legacy)가 전부 존재하고 통과하는지 확인. 부재 시 이 시점에서 작성해 통과시킨다.

3. 커버리지 배럴 기록:

```bash
cd packages/layout-editor && pnpm vitest run --coverage
```

   수치를 본 문서 §13(부록)에 기록한다. threshold 지정은 별도 후속 작업.

4. 앱 테스트 및 나머지 워크스페이스 검증:

```bash
cd apps/layout-ui && pnpm vitest run
cd packages/ui && pnpm tsc --noEmit
cd packages/core && pnpm tsc --noEmit
cd packages/dto && pnpm test
# 루트 전체:
pnpm vitest run
```

   앱 커버리지 threshold(80%)는 앱 `vite.config.ts`에 그대로 유지한다. threshold 미달이 발생하면 **threshold를 낮추지 말고** 원인(제거된 소스/테스트 비중 변화)을 분석해 보고한다.

**완료 기준**: 패키지·앱·루트 테스트 전부 녹색, 배럴 수치 기록.

### Phase 6 — 문서 업데이트 + 최종 검증

1. **`packages/layout-editor/AGENTS.md` 작성** — `packages/ui/AGENTS.md` 구조를 준용: 패키지 역양(지면 편집기 공유 패키지), 구조, 명령(`pnpm tsc --noEmit`/`pnpm vitest run`), **패널 레지스트리 계약(D-1 — `PanelRegistration`·`BUILTIN_PANELS`·`useEditorPanelState`·`panelStates` 지속화)**, WS 리졸버 계약(D-2), 리소스 로더·`configureApi` 소비 앱 책임(D-3), `@source` 지시문 요구, 승인 규정(layout-element 수정 금지 재언급).
2. **루트 `AGENTS.md` 갱신** — PROJECT STRUCTURE 트리에 `layout-editor/` 추가, FILE REFERENCES 표에 편집기 관련 참조 추가.
3. **`apps/layout-ui/AGENTS.md`·`ARCHITECTURE.md` 갱신** — 편집기 트리가 패키지로 이동했음을 반영(에디터 구조 문서가 있다면 `@publix/layout-editor` 참조로 교체).
4. **V13 수동 회귀 확인 목록 수행** (dev 서버 — 동작 보존 최우선 원칙의 최종 검증). 환경 제약으로 미확인 항목은 목록화해 보고한다.
5. 최종 전체 검증(Phase 5 명령 전체 재실행) + `pnpm build`는 사용자 명시 요청 시에만(루트 규정).

**완료 기준**: 문서 갱신 완료, §9 전역 검증(V1~V13) 통과 또는 미확인 항목 명시 보고.

## 9. 전역 검증 프로토콜 (완료 정의 체크리스트)

| # | 검증 | 명령/기준 |
| --- | --- | --- |
| V1 | 패키지 타입 | `cd packages/layout-editor && pnpm tsc --noEmit` → 0 error |
| V2 | 패키지 테스트 | `cd packages/layout-editor && pnpm vitest run` → 전부 pass |
| V3 | 앱 타입 | `cd apps/layout-ui && pnpm tsc --noEmit` → 0 error |
| V4 | 앱 테스트 | `cd apps/layout-ui && pnpm vitest run` → 전부 pass (커버리지 80% threshold 유지) |
| V5 | 루트 테스트 | 루트에서 `pnpm vitest run` → 전부 pass |
| V6 | core/ui 타입·테스트 | 각 패키지 `tsc --noEmit`, dto `pnpm test` 통과 |
| V7 | 잔여 import 없음 | §8 Phase 4-6의 grep 전부 0건 |
| V8 | Tailwind 소스 스캔 | `apps/layout-ui/src/index.css`에 `@source "../../../packages/layout-editor/src";` 존재 + dev 서버에서 편집기 화면 스타일 정상(수동, 가능 시) |
| V9 | process.env 제거 | `grep -rn "process.env" apps/layout-ui/src packages/layout-editor/src` → 0건 |
| V10 | layout-element 무변경 | `git status packages/layout-element` → 변경 없음 |
| V11 | JSDoc | 신규/수정한 모든 export에 `@param`·`@throws`·`@returns`(필요시 `@example`) 존재 자가 점검 |
| V12 | 피처 구성 동작 | (수동, 가능 시) `features={NEWSPAPER_PROFILE}` 임시 전달 시 면 관리·걸침 진입 UI 비노출 확인 후 원상복구 — 패키지 기본값(전체 ON)은 라우트 무변경으로 현행 동작 유지 |
| V13 | **수동 회귀 — 동작 보존 (최우선)** | 아래 목록을 dev 서버에서 실행해 기존 기능 정상 동작 확인. 실행 환경이 없는 항목은 "미확인"으로 명시 보고 (숨기지 않음) |
| V14 | **신문 도메인(`PageInfo`·`mediaUid`) 완전 분리** | `grep -rn "PageInfo\|pageInfo\|mediaUid" packages/layout-editor/src` → **0건** (신문 지면 정보는 호스트 `PageInfoProvider`/`usePageInfo` 및 `onSavePattern`으로 완전 격리) |
| V15 | **패키지 내 직접 API 호출(`fetchApi`·`fetchBlob`) 완전 분리** | `grep -rn "fetchApi\|fetchBlob\|fetch(" packages/layout-editor/src` → **코드 호출 0건** (글꼴/색상/프리셋/단위/이미지캐시해제는 `EditorResourceRegistry`로 주입, `image-cache.ts`는 호스트 `apps/layout-ui/src/lib/`에 잔류) |

**V13 수동 회귀 확인 목록 (Phase 6에서 수행):**

| 영역 | 확인 항목 |
| --- | --- |
| 지면편집 (`routes/editor/{-$uid}`) — 프레임 | 생성/선택/이동/리사이즈/회전/z순서/잠금, Alt+드래그 복제, 정렬·스냅 |
| 지면편집 — 텍스트 | 편집 모드 진입·타이핑(한글 IME), 인라인 스타일, 단락·글자 스타일 다이얼로그, 걸침표·워드랩 |
| 지면편집 — 콘텐츠 | 이미지 편집(자르기·objectFit·오버랩), 표 편집(셀 선택·병합·보더·대각선), 스레드 연결/해제/분할·연결선 |
| 지면편집 — 페이지 | **면 추가/제거/순서변경/면번호(현행 전체 ON 유지 확인)**, 페이지 패널 탭, 걸침프레임(생성·편집·인쇄), 면 설정 다이얼로그, 단 설정 |
| 지면편집 — 내비게이션 | 줌(폭맞춤/화면맞춤/슬라이더/휠), 스크롤 보정, 단축키(스냅 토글·모드 전환·표 등), undo/redo, 컨텍스트 메뉴(역할·패턴) |
| 지면편집 — 저장 | 저장(dirty→저장→재오픈 시 편집기 메타데이터 복원: 사이드바/줌/모드/탭) |
| 사이드바 pane | **탭 구성·순서·기본 탭이 Phase 0 기준선(현행)과 동일**(패널 레지스트리 재조립), 기사 검색·편집, 이미지 목록·업로드·편집(캐시 무효화 후 재로드), 페이지 패턴(조회·적용·CRUD), place gun(불러오기·배치), **검색 필터 저장 후 재오픈 복원(구 저장 데이터 = 레거시 매핑 경로 포함)** |
| AI 틀넘침 맞춤 (**제거 확인**, D-8) | 리본에 AI 자동/수동 토글이 **없고**, 플레이스건 배치 후 오버플로우가 있어도 자동 압축이 동작하지 **않음** |
| 레이아웃 세션 (MCP) | `layoutSessionLayoutUid` 전달 화면에서 **WS 연결(D-2 리졸버 경로 — 네트워크 탭)**, 에이전트 op 적용, 승인 다이얼로그, undo 소유 |
| 광고지면편집 (`routes/ad-editor/{-$uid}`) | **사이드바가 광고 탭 조합만 노출(현행과 동일)**, 광고 pane·검색·업로드, ad/header 역할 잠금 |
| 뷰어/출력 | print-control sender/proof/monitor 뷰어 렌더링, planner template·header 편집(면머리 역할) |
| 관리자 | admin text-style-preset 폼(FontOption/ColorOption), admin page-struct(단·스타일 설정), admin unit-info → 편집 화면 단위 표시(Q/H/%) 갱신 |

## 10. 리스크 및 주의사항

1. **Tailwind `@source` 누락 = 스타일 무실현** (V8): 누락돼도 컴파일·런타임은 동작해 발견이 늦다. Phase 3-4에서 반드시 반영.
2. **배럴 이름 충돌**: `export *` 다중 re-export에서 동명 심볼 충돌 가능. tsc가 잡지만, 충돌 시 애매한 에러가 import 지점에서만 드러난다. 배럴 생성 직후 즉시 V1을 돌린다.
3. **패널 조립·메타데이터 재설계 오차** (D-1): 9개 렌더 사이트의 `panels` 조립이 현행 role별 노출표와 어긋나면 탭 구성이 달라진다. 재현 기준은 ① 노출표 추출(§6 D-1 설계 7) ② `panel-registry.test.ts`·레거시 매핑 게이트 ③ V13 사이드바 행 수동 비교다. 특히 **구 저장 데이터(DB `_editorMetadata`의 `articleFilters` 등) 복원은 레거시 매핑 어댑터가 담당** — 어댑터 누락 시 기존 사용자의 필터 복원이 조용히 깨진다(저장은 되고 복원만 실패하는 비대칭 결함 주의).
4. **앱 커버리지 재배럴**: 이동으로 앱의 소스·테스트 비중이 변해 80% threshold에 근접할 수 있다. threshold 수정이 필요하면 별도 보고 후 결정(자의적 하향 금지).
5. **WS 동작 변경 가능성** (D-2): 기존 `process.env` 접근이 실제 프로덕션에서 어떤 경로로 동작했는지 불확실하므로, 변경 후 `routes/editor/{-$uid}.tsx`의 세션 연결을 네트워크 탭으로 확인한다(Phase 2-5). 원격 origin 사용 배포라면 리졸버가 env 값을 정확히 반영하는지 확인.
6. **`layout-element` dist 의존**: 패키지 테스트는 `layout-element`의 **빌드된 dist**를 소비한다. 워크스페이스에서 dist가 최신이 아니면 테스트가 구버전 타입/런타임을 볼 수 있다. 문제 발생 시 엔진 재빌드는 사용자 승인 후(`packages/layout-element` 규정).
7. **앱 빌드 난독화**: `apps/layout-ui/vite.config.ts`의 obfuscator exclude는 `layout-element`만 지정되어 있으므로, 패키지 TS 소스는 앱 번들에 포함되어 난독화된다 — 의도된 동작(ui와 동일 위상). 변경 불필요.
8. **`vitest` 버전 정렬**: 패키지 devDeps의 vitest ^3 / jsdom ^26 / @testing-library ^16은 앱과 동일 버전대를 지정했다(pnpm이 중복 설치를 정리).
9. **피처 게이팅 누락 (D-7)**: 진입점(버튼/메뉴/탭) 전수는 grep 표와 수동 확인에 의존한다. 누락되면 신문 프로파일 화면에 면 관리·걸침 UI가 남는다 — 이는 기능 결함이므로 게이팅 포인트 표를 갱신하며 추적한다. 기능 OFF가 내부 로직에 미치는 영향은 "진입점 비노출" 원칙으로 국소화한다(엔진 플래그는 `crossPageSpan`만 연결).
10. **라인 앵커 어긋남**: 본 문서의 `file:line` 참조는 작성 시점 기준이다. 앞선 단계의 편집으로 라인이 밀리면 잘못된 위치를 수정하는 사고가 생긴다 — §0-9의 규칙(grep·코드 내용 우선)을 따른다. 특히 `layout-editor.tsx`와 pane 3개는 Phase 2 내에서 여러 D가 순차 편집하므로 라인이 반드시 변한다.
11. **품질 게이트 미작성**: D-1·D-2·D-3·D-5·D-7의 게이트 테스트 없이 Phase를 넘기면 "겨우 통과하는" 신규 코드가 남는다. Phase 2 완료 기준·Phase 5-2에서 게이트 존재를 명시적으로 확인한다.
12. **AI 맞춤 제거(D-8) 잔여 참조**: 제거 grep이 0건이어도 엔진의 `aiProcessing` 속성(레이어드)과 API 죽은 엔드포인트는 의도된 잔류다 — 혼동하지 않는다. 반대로 `aiProcessing`을 엔진에서 지우려는 시도는 §0-3 위반이다.

## 11. 문서 업데이트 의무 (완료 시)

- [x] `packages/layout-editor/AGENTS.md` 신규 작성 — **멀티호스트(신문/DTP) 공유 패키지임과 피처 구성 계약(`LayoutEditorFeatures`·프로파일)을 명시**
- [x] 루트 `AGENTS.md` 구조·파일참조 갱신
- [x] `apps/layout-ui/AGENTS.md` 갱신 (편집기 트리 참조) — `ARCHITECTURE.md`는 별도 후속(미반영)
- [x] 본 문서 §13 부록에 커버리지 배럴·검증 결과 기록

## 12. 완료 정의 (Definition of Done)

§9의 V1~V15 전부 통과 시 본 작업은 완료다. 요약하면:

1. `packages/layout-editor`(@publix/layout-editor)가 존재하고, `LayoutEditor`가 `@publix/layout-editor`에서 import 된다.
2. `apps/layout-ui`에는 편집기 트리·에디터 훅·에디터 아이콘이 남아 있지 않다.
3. desk 컨텐츠 패널(기사/이미지/광고/페이지패턴)은 호스트 앱 소유이며, 사이드바는 `panels` prop으로 렌더 사이트별 재조립된다(패키지 내장 = page/frame/place-gun). `panelStates` bag이 패널 UI 상태를 지속화하고 레거시 매핑 어댑터가 구 저장 데이터를 호환한다.
4. **신문 도메인(`PageInfo`·`mediaUid`) 및 백엔드 API(`fetchApi`·`fetchBlob`) 완전 분리**: `@publix/layout-editor` 내부에는 `PageInfo`·`mediaUid` 참조 및 `fetchApi`·`fetchBlob` 직접 호출이 **0건**이다. 지면 컨텍스트는 호스트 전용 `PageInfoProvider`/`usePageInfo`가 공급하고, 패턴 저장은 `onSavePattern` 콜백으로, 글꼴/색상/스타일프리셋/조판단위/이미지캐시해제는 `EditorResourceRegistry`로 호스트가 주입하며, `image-cache.ts`(`/storage/image|ad/*`)는 호스트 앱(`apps/layout-ui/src/lib/`)에 잔류한다.
5. WS URL은 주입형 리졸버로 해석되며 `process.env` 접근이 코드베이스에 없다.
6. `useSelectDefault`는 `@publix/ui`, `getMimeType`·`pxToMm`은 `@publix/core`의 단일 소스를 사용한다.
7. 모든 테스트·타입 검증이 녹색이고, 문서가 갱신되었다.
8. **피처 구성(D-7)**: `features` prop·컨텍스트·엔진 플래그 연결이 동작한다 — 신문 프로파일 전달 시 면 관리·걸침 진입 UI가 비노출됨을 수동 확인으로 검증한다(패키지 기본값은 전체 ON, 현행 동작 유지).
9. **AI 틀넘침 맞춤 제거(D-8)**: 제거 grep 0건·두 파일 부재·리본 토글 비노출·배치 후 자동 압축 무동작이 확인되었다.
10. **동작 보존 (최우선 원칙)**: V13 수동 회귀 목록이 통과했거나, 실행 환경 제약으로 미확인된 항목이 전부 명시 보고되었다. 기존 기능의 회귀는 본 작업의 결함으로 간주해 수정한다.

## 13. 부록 — 실행 결과 기록란

> 실행 에이전트가 완료 시 기록한다.

| 항목 | 값 |
| --- | --- |
| Phase 0 기준선 (앱 tsc / vitest) | 앱 tsc 0 error · 앱 vitest 397 테스트 중 2 실패(`page-edit-ops.test.ts` — pageNumber undefined 2건, **사전 결함**) · ui/core tsc 0 error |
| Phase 5 패키지 테스트 / 커버리지 배럴 | `packages/layout-editor`: **20개 테스트 파일 (318/318 테스트) 전체 통과** (사전 결함 `page-edit-ops.test.ts` 2건 제외) — 커버리지 threshold는 별도 후속 작업 |
| Phase 5 앱 테스트 / 커버리지 | `apps/layout-ui`: **12개 테스트 파일 (99/99 테스트) 전체 통과** (`image-cache.test.ts` [7], `page-info-context.test.tsx` [2], `panel-registrations.test.ts` [4], `editor-metadata-legacy.test.ts` [4] 포함) |
| D-1 패널 조립 라우트 목록 (9 렌더 사이트별 panels 구성) | `editor`(layout): `buildEditorPanels('layout')`=page/frame/article/image/pattern/ad (`defaultSidebarTab='article'`, `<PageInfoProvider>`, `onSavePattern`, `key={editingUid}`) · `ad-editor`(ad): `buildEditorPanels('ad')`=page/ad (`defaultSidebarTab='ad'`, `<PageInfoProvider>`, `onSavePattern`, `key={editingUid}`) · `dev-playground`(layout): full · `planner/header/$uid`(header): full (`<PageInfoProvider>`, `onSavePattern`) · print-control×3·planner/template·planner/header/index = viewer(사이드바 미렌더) |
| D-2 WS 연결 수동 확인 결과 | 미확인(dev 서버 미실행) — 단위 테스트(`layout-session-client.test.ts` +3케이스: 주입/기본 http/https)로 갈음 |
| D-3 API 완전 분리 검증 결과 (`EditorResourceRegistry` + `image-cache.ts` 호스트 잔류) | `grep -rn "fetchApi\|fetchBlob\|fetch(" packages/layout-editor/src` → **코드 호출 0건** · `EditorResourceRegistry`로 `loadFonts`/`loadColors`/`loadStylePresets`/`loadUnitConfig`/`releaseImageCache` 주입 (`editor-resources.test.ts` 2/2, `unit-context.test.tsx` 9/9 통과) · `apps/layout-ui/src/lib/image-cache.test.ts` 7/7 통과 |
| D-8 제거 검증 결과 (grep 0건·파일 부재·수동 확인) | grep `getAiStatus\|fitText\|aiFitMode\|armFitCheck\|useAiFitLoop\|AiFitMode\|onPlaceGunPlaced` 0건 · `editor-ai.ts`/`use-ai-fit-loop.ts` 부재 · 리본 토글 UI 제거 · `editor-commands.test.ts` 49/49 통과 |
| D-8 후속 정리 과제 — API `/editor/ai/*` 모듈·DTO `packages/dto/src/editor/ai/` 제거(죽은 엔드포인트) | (후속 — 별도 승인 대기) |
| D-7 피처 게이팅 포인트 전수 결과 (grep 발견분 포함) | 사이드바 'page' 패널 게이트 구현 · 리본/컨텍스트 메뉴 페이지 관리(`features.pages`) 및 걸침(`features.crossPageSpan`) 조건부 렌더링 게이트 구현 · 엔진 `crossPageSpan` 플래그 연결 — 신문 프로파일 화면 진입점 비노출은 V12 수동 확인(미실행) 과제 |
| 품질 게이트 결과 (D-1/2/3/5/7 — 작성 목록·통과 여부) | D-5 `px-to-mm.test.ts`(3)·`mime.test.ts`(5) · D-3 `image-cache.test.ts`(7, 호스트 잔류) · `editor-resources.test.ts`(2, API 완전 분리 레지스트리) · D-2 세션 WS 케이스(3) · D-1 `panel-registry.test.ts`(1)·`panels-state-context.test.tsx`(3)·`editor-metadata-legacy.test.ts`(4)·`panel-registrations.test.ts`(4)·`page-info-context.test.tsx`(2) · D-7 `features.test.ts`(4)·`features-context.test.tsx`(2) — 전부 통과 |
| 신문 프로파일(`NEWSPAPER_PROFILE`) layout-ui 적용 결정 | **추후 적용 확정 (2026-11-19)** — 분리 시점 동작 보존 최우선, 적용 시점은 별도 승인 |
| D-1 & D-3 방식 결정 | **B1 패널 호스트 분리 + 재조립형 레지스트리 + 신문 도메인(`PageInfo`·`mediaUid`) 및 API 호출(`fetchApi`·`fetchBlob`) 완전 분리 확정 (2026-11-19)** — page-pattern 패널 호스트 소유 포함, 신문 지면 정보(`PageInfo`·`mediaUid`)는 패키지에서 완전 제거(0건)하고 호스트 전용 `PageInfoProvider`/`usePageInfo` 및 `onSavePattern`으로 격리, `/code/*`·`/storage/*` API 호출도 `EditorResourceRegistry`로 호스트(`layout-loader.ts`·`image-cache.ts`)에 완전 격리(`packages/layout-editor/src` 내 `fetchApi`/`fetchBlob` 호출 0건) |
| V13 수동 회귀 결과 (통과/미확인 항목) | **전 항목 미확인**(dev 서버 실행 환경 부재) — 동작 보존은 tsc+단위 테스트+타입 검증으로 갈음, 런타임 회귀는 후속 수동 확인 필요 |
| 소비자 보강 내역 (Phase 4-1 grep 추가 발견) | `place-gun-source-error.ts` 및 `editor-resources.ts`를 배럴에 추가(앱 `place-gun-resolver.ts`·`layout-loader.ts`가 소비) · `@mui/icons-material`을 패키지 의존성에 추가(계획서 §7.1 누락 — `text-style-ribbon-group.tsx`/`text-style-panel.tsx`가 소비) |
| 후속 재구성 (2026-11-19, 계획서 원안 이후) | ① `editor` 중첩 제거 — `components/editor/`→`components/`(목적별 그룹화: toolbar/context-menu/text-style/pattern/page/features/panel/frame/util + 기존 pane/dialog/ribbon), `hooks/editor/`→`hooks/`. ② `components/popover/`→`components/dialog/`(구현이 전부 다이얼로그). ③ `use-editor-popover-handlers` 훅→`use-editor-dialog-handlers`(+`UseEditorDialogHandlersOptions/Result`). ④ `PageInfo`·`mediaUid` 패키지 완전 제거 → 호스트 `PageInfoProvider`/`usePageInfo` + `onSavePattern` 주입. ⑤ 패키지 내 `fetchApi`/`fetchBlob` 완전 제거 → `EditorResourceRegistry` 도입 및 `image-cache.ts` 호스트(`apps/layout-ui/src/lib/`) 잔류. 검증: 패키지/앱 tsc 0 error, 패키지 테스트 318/318(+사전 결함 2건), 앱 테스트 99/99. |
| 비고/차후 작업 | **계획서 §7.2의 `@/*` alias 재작성-무용 주장은 오류** — `@/`는 앱 tsconfig/vite에서 앱 src로 해석되어 패키지 소스의 `@/` import가 해석 불가. 패키지 소스 142+12건의 `@/` import를 상대경로로 재작성했다(`@publix/ui`/`@publix/dto`의 상대경로 관례 준수). · 루트 `pnpm vitest run`은 루트 설정 부재로 무의미 — `pnpm -r test`가 정확한 워크스페이스 검증. |
