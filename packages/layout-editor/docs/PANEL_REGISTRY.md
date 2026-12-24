# @publix/layout-editor — 사이드바 패널 레지스트리

사이드바는 패키지가 셸(`EditorSidebar`)을 소유하고, **탭은 레지스트리(`PanelRegistration[]`)로 조립**된다. desk 컨텐츠 브라우저(기사/이미지/광고/페이지패턴)는 호스트 도메인이므로 호스트가 등록하고, page·frame·place-gun은 패키지 내장이다. 이 설계는 구 "다이얼로그 슬롯" 방식을 폐기하고 2026-11-19에 확정되었다.

핵심 원칙: **동작 보존 재조립** — 구현 교체 전후의 탭 노출·순서·기본 탭·필터 복원이 동일하다.

---

## 1. 소유권 분할

| 패키지 (`@publix/layout-editor`) | 호스트 (`apps/cts/layout`) |
| --- | --- |
| 사이드바 셸 `EditorSidebar`(레지스트리 구동, `src/components/pane/editor-sidebar.tsx`) | `components/panels/`: `article-pane`·`image-pane`·`ad-pane`·`page-pattern-pane` |
| **page 패널** `PagePane`(`src/components/pane/page-pane.tsx`, 피처 게이트 대상) | `place-gun-helpers`(desk DTO → `PlaceGunItem` 투영) |
| **frame-tree 패널** + model·constants(`src/components/pane/frame-tree-*`) | `page-info-context`(`PageInfo`·`PageInfoProvider`·`usePageInfo` — 신문 지면 컨텍스트) |
| **frame-props 패널** `FrameStyleInspectorPane`(`src/components/pane/frame-style-inspector-pane.tsx`) | — |
| **preflight 패널** `PreflightPane`(`src/components/pane/preflight-pane.tsx`) | — |
| **style 패널** `TextStyleInspectorPane`(`src/components/pane/text-style-inspector-pane.tsx`) | — |
| **info 패널** `InfoPane`(`src/components/pane/info-pane.tsx`, 읽기 전용) + 해석·추적(`src/components/info/`) | — |
| **`PlaceGunPanel`**(`PlaceGunItem` 제네릭 표시 — 탭이 아닌 `LayoutEditor` 고정 영역) | `filter-defaults`(역할별 필터 기본값 — `PageInfo` 파생) |
| `sidebar-rail`·`sidebar-width`, `pattern-preview`(패널과 패턴 저장 다이얼로그 공유) | `panel-registrations`(role별 노출표 조립, §7) |
| `panel-registry`·`panels-state-context`(상태 bag, §5) | `editor-metadata-legacy`(레거시 필터 매핑, §6) |

## 2. 등록 계약 — `src/components/panel/panel-registry.ts`

```ts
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
```

- `BUILTIN_PANELS` = info/page/frame/frame-props/style/preflight/index/cross-references/book 등록(내장). **배열 순서가 탭 순서이며 `info`가 맨 앞이다.** 호스트는 이 목록과 자기 패널을 조립해 `panels` prop으로 전달한다.
- `LayoutEditorProps.panels?: PanelRegistration[]` — 미전달 시 `BUILTIN_PANELS`만(desk 무지의 안전 기본).
- `PanelSlotProps`에는 신문 도메인(`PageInfo`)이 없다 — 호스트 패널은 `usePageInfo()`(호스트 컨텍스트)에서 지면 정보를 읽는다.

## 3. 사이드바 동작

- **탭 목록**: `panels` 순서대로 `TabsTrigger` 렌더(`key`·`label`). 접힌 레일은 `icon`을 표시한다(`icon`이 없으면 라벨 첫 글자로 폴백).
- **접힘**: 닫히면 본문이 44px 아이콘 레일(`SidebarRail`, nav aria-label `사이드바 패널`)로 대체되고, 각 아이콘을 누르면 해당 패널로 펼쳐진다. 패널 본문은 마운트를 유지하되 `inert`로 표시된다. 사이드바 폭은 브라우저 단위로 `localStorage` 키 `publix.layout-editor.sidebar-width`에 저장되며(기본 400, 최소 320, 최대 560, 접힘 임계 200), `EditorMetadata`에는 포함되지 않는다.
- **내부 pass-through 계약**: 활성 `key`가 `'info'`/`'page'`/`'frame'`/`'frame-props'`/`'preflight'`/`'style'`이면 `component` 대신 기존 pass-through props(`infoPane`/`pagePane`/`frameTreePane`/`frameInspectorPane`/`preflightPane`/`styleInspectorPane`)로 `InfoPane`/`PagePane`/`FrameTreePane`/`FrameStyleInspectorPane`/`PreflightPane`/`TextStyleInspectorPane`를 렌더한다 — 내장 패널의 기존 props 배선을 보존하는 내부 계약.
- **그 외 등록**: `component`에 `PanelSlotProps`를 전달해 렌더.
- **피처 게이트**: `key === 'page'`이고 `features.pages === false`면 탭·패널 비노출 (`FEATURES.md`). 게이트로 인해 복원된 `sidebarTab`이 목록에 없으면 기본 탭 폴백.
- **대체 탭에서 `info` 제외**: `initialActiveTab`이 없거나 목록에 없을 때의 폴백은 `info`를 건너뛴 첫 패널을 쓴다 — 맨 앞이어도 보조 정보 패널이 기본 탭이 되지 않는다. `info`는 사이드바가 접힌 동안(`sidebarOpen === false`) 추적·이벤트 구독을 멈춘다.
- **핸들**: `getActiveTab(): string`(사이드바 → `LayoutEditor.getEditorMetadata()` 수집), `switchTab` 유지. 구 `getFilters`는 제거되었다(상태는 §5 bag으로 이동).

## 4. 기본 탭 — `defaultSidebarTab`

```ts
LayoutEditorProps.defaultSidebarTab?: string
```

- 활성 탭 시드: `initialEditorMetadata?.sidebarTab ?? defaultSidebarTab` — 저장값이 우선, 없으면 역할별 기본 탭(호스트가 전달).
- 시드가 탭 목록에 없으면 `info`를 제외한 첫 패널 키로 폴백한다. 목록에 다른 패널이 없으면 `info`를 쓴다.

## 5. 패널 상태 지속화 — `EditorMetadata.panelStates`

패널 UI 상태(검색 필터 등)는 **키 단위 제네릭 bag**으로 지속화된다 — desk 필터 타입(`articleFilters` 등)을 패키지가 아는 것은 도메인 결합이므로 제거했다.

- **`EditorMetadata.panelStates?: Record<string, unknown>`**(`src/lib/editor-metadata.ts`) — `LayoutEditor`가 소유하고 `getEditorMetadata()`로 수집, 라우트가 `pageData._editorMetadata`에 저장.
- **`PanelsStateProvider`**(`src/components/panel/panels-state-context.tsx`) — `LayoutEditor`가 `panelStates` 상태와 함께 마운트.
- **`useEditorPanelState<T>(key)`** — `{ state: T | undefined; setState: (value: T) => void }`. 상태 형태는 패널(호스트) 소유. Provider 미공급 시 `state === undefined`·`setState` no-throw.
- 패널 `component`가 받는 것은 `PanelSlotProps`뿐 — 상태는 훅으로 읽는다.

**지면 생명주기**: 라우트가 `<LayoutEditor key={editingUid} ... />`로 인스턴스를 격리한다 — 지면 전환 시 새 지면 메타데이터·`PageInfo` 기본 필터로 깨끗하게 재마운트, 동일 지면 저장(Save) 시 필터 보존.

## 6. 레거시 저장 데이터 호환 (호스트 어댑터)

기존 DB의 `pageData._editorMetadata`에는 구 desk 필드(`articleFilters`/`imageFilters`/`adFilters`)가 타입 필드로 저장되어 있다. 호스트의 **`apps/cts/layout/src/lib/editor-metadata-legacy.ts`** 가 이를 매핑한다:

- 구 필드 → `panelStates.{article,image,ad}` 키 매핑.
- 기존 `panelStates` 우선(신규 데이터 무손상), 구 필드는 raw JSON의 한정적 타입 확장으로만 읽는다.
- 라우트가 `initialEditorMetadata`에 어댑터를 적용해 전달한다.
- **구 저장 데이터 복원 호환의 핵심 조각** — 어댑터 누락 시 기존 사용자의 필터 복원이 조용히 깨진다(저장은 되고 복원만 실패하는 비대칭 결함).

## 7. 호스트 조립 — role별 노출표

`EditorSidebar`의 구 role 분기(`isAdOnly`·`showFrameTab`·역할별 기본 탭)는 호스트 `panel-registrations.ts`의 조립표로 대체되었다:

| 라우트 (role) | panels | 기본 탭 |
| --- | --- | --- |
| `editor/{-$uid}` (layout) | info·page·frame·frame-props·style·preflight·index·cross-references·article·image·pattern·ad (`book` 제외) | `'article'` |
| `ad-editor/{-$uid}` (ad) | info·page·ad (신문 프로파일에서 `pages` 피처 OFF → 페이지 탭 숨김) | `'ad'` |
| `dev-playground` (layout) | 전체 | — |
| `planner/header/$uid` (header) | 전체 + `<PageInfoProvider>`·`onSavePattern` | — |
| print-control ×3 · planner/template · planner/header/index | viewer(사이드바 미렌더) | — |

- `buildEditorPanels(role)` — 노출표 그대로의 순서/키를 반환.
- `buildDefaultSidebarTab(role)` — 역할별 기본 탭.
- desk 패널 조립 라우트는 `<PageInfoProvider value={pageInfo}>`로 감싸고 `onSavePattern`을 함께 전달한다 (`HOST_INTEGRATION.md` §5·§6).

## 8. 플레이스건 경계

- `PlaceGunPanel`은 탭이 아니라 `LayoutEditor`의 고정 영역이다(뷰어 제외).
- 패널 계약의 경계 타입은 `PlaceGunItem`(엔진 투영 타입 — [`ARCHITECTURE.md`](./ARCHITECTURE.md) §3.5). 호스트 DTO가 바뀌어도 `place-gun-helpers`(호스트)의 투영만 수정하면 된다.
- `resolvePlaceGunItem` 주입과 `PlaceGunSourceError` 계약은 [`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md) §7을 본다.

## 9. 품질 게이트 테스트

| 파일 | 케이스 |
| --- | --- |
| `src/components/panel/panel-registry.test.ts` | `BUILTIN_PANELS` — `'info'`가 맨 앞, 이어서 `'page'`·`'frame'`·`'frame-props'`·`'style'`·`'preflight'`·`'index'`·`'cross-references'`·`'book'` 순서·라벨 |
| `src/components/pane/info-pane.test.tsx` | 정보 패널 표시(면 규격 표·4방향 도련·맞쪽 헤더·빈 문서·용지 이름·도련 행 숨김·면 설정 버튼·일반/마스터 슬롯·내용/면 규격 접기 병합 및 복원·포인터·프레임 좌표·면 라벨·그리는 중 계기판 유지/절대 배치·우선순위·강조·가로/세로 안내선·역할 미지정/직선/다중 혼합·회전 표시 및 0°/360° 숨김·텍스트/스레드/숨김/화상/원본 미상/빈 안내·불필요 재계산 방지 및 4종 이벤트/`documentData` 갱신·items-center/h-9 회귀) · rAF 1회 합침 · 접힘/언마운트 시 구독 해제 · `EditorSidebar` info 탭 렌더 및 폴백에서 info 제외 |
| `src/components/info/document-spec.test.ts` | 현재 면/맞쪽/마스터 슬롯(1·2·3슬롯) 규격 해석 + 면 id·전체 여백/도련·잘못된 `activePageId` 폴백 · `resolveInfoPageLabel` 분기(`null` 포함) |
| `src/components/info/frame-info.test.ts` | 프레임 크기(정적 mm·혼합·걸침 총단수·역할·`isLine`·회전 각도 프리뷰·`-0`/`360°`/`±Infinity`/`NaN` 정규화) · 포인터 좌표(프레임 원점·회전 축·다중/면 밖) |
| `src/components/info/frame-content.test.ts` | 텍스트 글자 수·넘침(문단 경계·중간·2/3단 스레드·문단 중간 분할·꼬리 넘침 0·빈 프레임·UTF-16 이모지·음수 `contentFrom` 클램프·숨김 스레드 합성 계약) · 화상 유효 해상도(X/Y축 제한)·배율·원본 크기 0/미상·표/공백 URL/표시 크기 0·비정상 `dpi` 기본값(72)·1 dpi 하한 |
| `src/components/panel/panels-state-context.test.tsx` | 상태 격리(`setPanelState('a', v)` 후 `useEditorPanelState('b').state`는 `undefined`) · 함수형 업데이터 동시 호출 및 `undefined` 초기값 병합 · Provider 미공급 기본값 no-throw |
| `src/lib/layout-session-client.test.ts` | resolver 주입(주입 함수 사용) · 미주입 시 place op 에러 프레임 강등 |
| 앱 `components/panels/page-info-context.test.tsx` | `PageInfoProvider` 공급 값 그대로 반환 · 미공급 시 `undefined` |
| 앱 `components/panels/panel-registrations.test.ts` | role별 조립 순서/키 = 구 노출표 · 역할별 기본 탭 |
| 앱 `lib/editor-metadata-legacy.test.ts` | 구 필드 → `panelStates` 매핑 · 기존 `panelStates` 우선 · 신규 데이터 no-op |
