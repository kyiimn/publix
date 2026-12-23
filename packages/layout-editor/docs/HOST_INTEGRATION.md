# @publix/layout-editor — 호스트 통합 계약

`@publix/layout-editor`는 **백엔드 API(`fetchApi`/`fetchBlob`)를 일절 직접 호출하지 않는 순수 UI/편집기 패키지**다. 백엔드 경로(`/code/*`, `/storage/*`, `/editor/*`, `/desk/*`)와 신문 도메인(`PageInfo`·`mediaUid`)을 아는 것은 전부 호스트 앱이다. 본 문서는 소비 앱이 제공해야 하는 계약을 다룬다.

요약은 [`AGENTS.md`](../AGENTS.md) HOST CONTRACT 섹션, 설계 배경은 [`ARCHITECTURE.md`](./ARCHITECTURE.md) §3을 본다.

---

## 1. 호스트 책임 요약

| 제공 | 방식 | 필수 |
| --- | --- | --- |
| 리소스 로더 | `EditorResourceRegistry.register({...})` — 앱 기동 시 `registerLayoutLoaders()`에서 | 필수 |
| 사이드바 패널 | `LayoutEditor.panels` prop (`PanelRegistration[]`) — [`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md) | 필수 |
| Tailwind 소스 | 앱 `index.css`에 `@source "../../../packages/layout-editor/src";` + `@import "../../../packages/layout-editor/src/editor-overlays.css";` | 필수 |
| 단위 컨텍스트 | 라우트에 `<UnitProvider>` 마운트 (패키지 export 소비) | 필수 |
| 패턴 저장 | `onSavePattern` prop | 패턴 저장 UI 사용 시 |
| 플레이스건 조회 | `resolvePlaceGunItem` prop | `placeGun.place` op 사용 시 |
| WS URL | `layoutSessionResolveWsUrl` prop | MCP 레이아웃 세션 사용 시 |
| 데이터 병합 출력 | `onMergeOutput` prop | `features.dataMerge` 사용 시 (§12) |
| 오버셋 리포트 | `onReportOverset` prop (호스트 폰트·색상으로 `detectOversetText` 실행) | 병합 후 오버셋 리포트 사용 시 (§12) |
| 서버 데이터 소스 | `onSelectDataSource` prop | 로컬 CSV 대신 서버 소스를 쓸 때 (§12) |
| 지면 컨텍스트 | `<PageInfoProvider>` (호스트 소유 모듈) | desk 패널 사용 시 |
| WebMCP 제어/확장 | `webMcpEnabled` · `webMcpExtraTools` props | 호스트 도메인 WebMCP 툴 추가 시 |

## 2. 리소스 로더 — `EditorResourceRegistry` (D-3)

패키지 내부의 모든 리소스 조회는 `src/lib/editor-resources.ts`의 `EditorResourceRegistry` 싱글턴을 통한다. `layout-element` 엔진의 `FontLoader.registerLoader` / `ColorRegistry.registerLoader`와 동일한 IoC 패턴이다.

**로더 인터페이스** (전부 선택 필드, 미등록 시 기본 폴백):

| 로더 | 시그니처 | 미등록 기본값 | 소비처 |
| --- | --- | --- | --- |
| `loadFonts` | `() => Promise<FontInfoResponse[]>` | `[]` | 리본 글꼴 선택, 면/프레임/표 스타일 다이얼로그 |
| `loadColors` | `() => Promise<ColorInfoResponse[]>` | `[]` | 리본 색상 선택, 면/프레임/표/td 스타일 다이얼로그 |
| `loadStylePresets` | `() => Promise<TextStylePresetResponse[]>` | `[]` | 리본 스타일 프리셋 |
| `loadUnitConfig` | `() => Promise<UnitConfigResponse \| null>` | `null` → `UnitProvider` 기본 단위 사용 | `unit-context` |
| `loadAgentGuide` | `(section: LayoutGuideSection) => Promise<string \| null>` | `null` → 내장 기본 WebMCP 가이드 폴백 | WebMCP `layout.guide.get` |
| `releaseImageCache` | `() => void` | no-op | `LayoutEditor` 언마운트 effect |

**호스트 등록** (`apps/cts/layout/src/lib/layout-loader.ts`의 `registerLayoutLoaders`) — 엔진 로더와 함께 일괄 등록:

```ts
EditorResourceRegistry.register({
  loadFonts, loadColors, loadStylePresets, loadUnitConfig,
  releaseImageCache: releaseLayoutImageCache, // @/lib/image-cache
});
```

- `register`는 부분 갱신이고 `reset()`으로 전부 해제한다(테스트용).
- `registerDevResourceFallbacks()`(dev-playground 우회)에서도 동일 인터페이스로 dev 폴백을 등록한다.

### 이미지 캐시는 호스트 소유

`/storage/image/${uid}?variant=work`·`/storage/ad/${uid}?variant=work`(`fetchBlob`)를 호출하는 `image-cache.ts`는 **호스트**(`apps/cts/layout/src/lib/image-cache.ts`)에 있다 — 호스트 스토리지 API이므로 패키지로 이동하지 않는다. `imageUrlLoader`(엔진 `LayoutImageElement.urlLoader` 등록용)·`releaseLayoutImageCache`·`invalidateImageCache`·`reloadImageByUid`를 export하며:

- 엔진 등록: `layout-loader.ts`가 `LayoutImageElement.urlLoader = imageUrlLoader`로 연결.
- 캐시 해제: 패키지 언마운트 시 `EditorResourceRegistry.releaseImageCache()` → 호스트 `releaseLayoutImageCache()`로 주입.
- 패널 직접 소비: 호스트 `image-pane.tsx`는 `reloadImageByUid`를 `@/lib/image-cache`에서 import.

## 3. WS URL 리졸버 (D-2)

`src/lib/layout-session-client.ts`(MCP 레이아웃 세션 클라이언트)는 WS URL을 직접 계산하지 않는다. 원본의 `process.env.VITE_API_ORIGIN` 직접 접근은 브라우저 런타임에 `process` 전역이 없는 잠재적 `ReferenceError`였고, 주입형으로 교체해 동작을 확정했다.

- **`LayoutSessionClientDeps.resolveWsUrl?: () => string`** — 미주입 시 위치 기반 기본값 `${protocol}//${host}/api/ws/layout`(http→`ws:`, https→`wss:`).
- **`LayoutEditorProps.layoutSessionResolveWsUrl?: () => string`** — `layoutSessionLayoutUid`가 세션을 여는 조건에서 클라이언트 생성 인자로 전달된다.
- **호스트 예시** (`routes/editor/{-$uid}.tsx`): `import.meta.env.VITE_API_ORIGIN` 우선, 없으면 위치 기반 폴백.

```ts
const layoutSessionResolveWsUrl = (): string => {
  const origin = import.meta.env.VITE_API_ORIGIN || '';
  if (origin !== '') return `${origin.replace(/^http/, 'ws')}/ws/layout`;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/ws/layout`;
};
```

패키지 코드베이스에 `process.env` 접근은 존재하지 않는다(불변식).

## 4. 단위 컨텍스트 — `UnitProvider`/`useUnits` (D-6)

`contexts/unit-context.tsx`(패키지 소유)의 `UnitProvider`는 admin/planner/print-control/editor/ad-editor 라우트에 마운트되며, 에디터 외부 호스트 컴포넌트(`text-style-preset/*`, `unit-info/*`)도 `useUnits`를 소비한다. **앱과 패키지가 같은 패키지 모듈을 import하는 한 단일 Provider/소비 관계가 유지된다** (React 컨텍스트 동일성 = 모듈 인스턴스).

- 앱 라우트 6곳(`admin.tsx`, `planner.tsx`, `print-control.tsx`, `editor/{-$uid}.tsx`, `ad-editor/{-$uid}.tsx`, `dev-playground.tsx`)이 패키지의 `UnitProvider`를 마운트한다.
- 단위 설정 조회는 패키지가 `EditorResourceRegistry.loadUnitConfig()`로 수행한다 — 호스트가 `registerLayoutLoaders()`에서 `loadUnitConfig: () => fetchApi('/code/unit-info')` 형태로 주입한다.
- 원격 origin 배포 시에도 단위 설정이 정상 로드되려면 `registerLayoutLoaders` 호출이 세션/인증 환경과 무관하게 앱 기동 시점에 실행되어야 한다 (`main.tsx`가 이미 그렇다).

## 5. 지면 컨텍스트 — `PageInfoProvider` (호스트 전용)

신문 지면 정보(`PageInfo`: `mediaUid`, `pubDate`, `editionUid`, `sectionUid`, 면 번호 등)는 패키지가 알지 못한다. 호스트 전용 모듈 `apps/cts/layout/src/components/panels/page-info-context.tsx`가 `PageInfoProvider`/`usePageInfo`를 제공한다:

- 편집 라우트가 `<LayoutEditor ...>`를 `<PageInfoProvider value={pageInfo}>`로 감싸고, **호스트 패널만** `usePageInfo()`를 소비한다.
- desk 필터 기본값 파생(`buildDefaultFilters`)도 호스트(`filter-defaults.ts`) 소유다 — 패널 상태 자체는 `useEditorPanelState`로 지속화된다 ([`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md) §5).
- 지면 전환 시 라우트가 `<LayoutEditor key={editingUid} ... />`로 인스턴스를 격리해 새 지면의 메타데이터·기본값으로 깨끗하게 마운트한다. 동일 지면 저장(Save) 시 `editingUid` 유지 → 현재 패널 필터 보존.

## 6. 패턴 저장 — `onSavePattern`

우클릭 컨텍스트 메뉴의 요소/스타일 패턴 저장은 신문 도메인(`/editor/page-pattern` POST, `mediaUid` 필요)이다. 패키지는 `SavePatternRequest`만 구성해 콜백으로 넘긴다:

```ts
onSavePattern?: (request: SavePatternRequest) => Promise<void>;
```

호스트(`routes/editor/{-$uid}.tsx` 등)가 `savePagePatternForMedia`(mediaUid 결합)를 주입한다. 미주입 시 패턴 저장 메뉴는 동작하지 않는다.

## 7. 플레이스건 조회 — `resolvePlaceGunItem` + `PlaceGunSourceError`

`placeGun.place` op의 콘텐츠 fetch는 desk 도메인이다:

- **`LayoutEditorProps.resolvePlaceGunItem?: (op: PlaceGunPlaceOp) => Promise<PlaceGunItem>`** — 세션 클라이언트 deps로 전달. 미주입 시 place op는 에러 프레임으로 우아하게 강등된다(에디터 크래시 없음).
- 신문 호스트는 앱 `lib/place-gun-resolver.ts`의 `resolvePlaceGunItem`(`/desk/*` 조회)를 전달한다.
- **에러 계약** `PlaceGunSourceError`는 패키지(`src/lib/place-gun-source-error.ts`)가 소유하고, 앱 resolver가 import한다 — 세션-리졸버 간 계약이 패키지에 있는 이유는 세션 클라이언트(패키지)가 이 에러 타입을 인식하기 때문이다.

## 8. Tailwind `@source` 지시문 (필수)

패키지는 TS 소스 직소비이므로 Tailwind 4가 패키지 소스를 스캔하려면 앱 `index.css`에 명시가 필요하다:

```css
@source "../../../packages/layout-editor/src";
@import "../../../packages/layout-editor/src/editor-overlays.css";
```

**누락되어도 컴파일·런타임은 동작해 발견이 늦다** — 편집기 화면 스타일이 무실현된다. `@publix/ui` `@source` 바로 아래 유지한다. 에디터 오버레이 CSS(`editor-overlays.css`)는 `theme.css` import 직후에 `@import`로 포함한다(누락 시 parked 페이지 플레이스홀더·프레임 트리 플래시·DnD 삽입선 스타일 무실현).

## 9. 유지 검증 (불변식)

분리 완료 상태를 회귀 없이 유지하려면 다음 grep이 **전부 0건**이어야 한다:

```bash
# 패키지 내 직접 API 호출 금지 (JSDoc 주석 제외)
grep -rn "fetchApi\|fetchBlob\|fetch(" packages/layout-editor/src
# 패키지 내 신문 도메인 참조 금지
grep -rn "PageInfo\|pageInfo\|mediaUid" packages/layout-editor/src
# 패키지/앱 전체 process.env 접근 금지 (D-2)
grep -rn "process.env" apps/cts/layout/src packages/layout-editor/src
```

테스트: 패키지 `pnpm vitest run`(`editor-resources.test.ts` — 미등록 폴백·등록·부분 갱신·reset, `web-mcp-bridge.test.ts`), 앱 `pnpm vitest run`(`image-cache.test.ts` — release/invalidate/reload/loader 캐싱, `cts-web-mcp-tools.test.ts`).

## 10. WebMCP 호스트 확장 (`webMcpEnabled` · `webMcpExtraTools`)

- 편집기 코어 툴(`EDITOR_TOOL_SPECS`)과 리소스 툴(`EDITOR_RESOURCE_TOOL_SPECS` → `EditorResourceRegistry`)은 `@publix/layout-editor`의 `useWebMcp`가 `navigator.modelContext`에 자동 등록한다(편집 모드 기본 ON, `isViewer` 시 읽기 전용).
- 호스트 도메인 전용 WebMCP 툴(예: 신문 코드 목록, 기사/화상 조회, Place Gun 조건 배치)은 `webMcpExtraTools` prop(배열 또는 `(executor: LayoutAgentExecutor) => WebMcpToolDefinition[]` 팩토리)으로 주입한다.
- `apps/cts/layout`은 `src/lib/cts-web-mcp-tools.ts`의 `buildCtsWebMcpTools`로 이를 구성해 주입하며, `@publix/layout-editor`는 호스트 도메인 엔드포인트를 알지 않는다.

## 11. 문서 열기 조건부 시드 (`document-wins`)

명명 스타일(`styles`)·색상(`colors`)은 **`document-wins`** 모델이다. 문서에 이미 1개 이상 저장되어 있으면 어드민(DB) 값을 덮어쓰지 않고 문서 값을 사용하며, 문서가 0개인 항목만 문서 열기 시 1회 어드민 기본값으로 시드한다. 설계 전체는 [`STYLE_AND_COLOR_EDITING.md`](./STYLE_AND_COLOR_EDITING.md)를 본다.

- **시드 단일 지점**: `@publix/layout-editor`의 `seedStyleResourcesIfMissing(data, adminStyles, adminColors)` — `styles`/`colors`를 각각 독립 검사해 0개 항목만 시드하고, 문서 값은 보존하며, 어드민 값도 비면 키를 생략한다.
- **호스트(`apps/cts/layout`)**: `routes/editor/{-$uid}.tsx`의 `injectHostStyleResources(pageData)`가 `seedStyleResourcesIfMissing`으로 문서 열기 시 1회 조건부 시드를 수행하고, 결과를 `ColorRegistry.getInstance().init()`로 동기화한다. 개판(`handleCopyToEdition`) 경로도 동일하게 시드한다.
- **자동 재주입 제거**: 기존 `window focus` / `document visibilitychange` 기반의 어드민 값 자동 재주입(`reloadStyleResources`)은 제거되었다. 편집 세션 중 어드민 값을 가져오는 유일한 경로는 인앱 다이얼로그의 명시적 버튼(색상 `초기화` / 스타일 `어드민 기본값 불러오기`)이다.
- **피처 게이팅**: 호스트는 `features={{ styleAndColorEditing: import.meta.env.DEV }}`를 전달해 운영 빌드에서는 인앱 스타일/색상 편집 UI를 비노출하고, 개발/테스트에서 활성화한다.

## 12. 데이터 병합 — `onMergeOutput` · `onReportOverset` · `onSelectDataSource`

데이터 병합은 `features.dataMerge`로 켠다(기본 OFF — [`FEATURES.md`](./FEATURES.md)). 리본 '데이터' 탭, 세션 상태(`DataMergeProvider`), CSV 파서(`parseCsv`), 병합·배치·오버셋 다이얼로그는 패키지가 소유하고 호스트는 **출력 저장과 리소스**만 주입한다. 필드 삽입·미리보기·병합은 모두 엔진 API(`EditManager.insertDataField`·`setDataRecordContext`, `mergeDocumentData`, `detectOversetText`)를 호출한다.

- **`LayoutEditorProps.onMergeOutput?: (merged: DocumentData, meta: { recordCount: number }) => void`** — 병합 다이얼로그 제출 시 패키지가 `mergeDocumentData(현재 문서, 선택 레코드, 옵션)`으로 만든 병합 문서를 전달한다. 새 지면 저장·현재 문서 교체·내보내기 중 무엇을 할지는 호스트 정책이다(InDesign "새 문서 생성" 대응). 미주입 시 병합 결과는 버려지고 경고 로그를 남긴다. 현재 문서 교체는 `initialPageData`를 갈아끼우지 말고 `LayoutEditorHandle.replaceDocument(merged)`를 호출한다 — `resetHistory()` 없이 1 Undo 스냅샷으로 커밋되어 직전 문서를 undo로 복원할 수 있고, dirty 신호(`onDirtyChange`)도 함께 발화한다. 전달되는 병합 문서는 `getPageData()`와 같이 역할 강제 잠금이 제거된 호스트 문서이며, `replaceDocument`가 문서 로드와 동일한 관문(id 보장·역할 적용·사용자 잠금 수집)을 거쳐 주입한다.
- **`LayoutEditorProps.onReportOverset?: (merged: DocumentData) => OversetTextReport | Promise<OversetTextReport>`** — 호스트가 폰트·색상 리소스로 엔진 `detectOversetText(doc, fontLoader, colorRegistry)`를 실행한 리포트를 반환한다. 미주입 시 병합 다이얼로그의 오버셋 체크가 비노출된다. 신문 호스트의 구현은 `apps/cts/layout/src/lib/layout-loader.ts`의 `computeOversetReport`다.
- **`LayoutEditorProps.onSelectDataSource?: () => Promise<DataMergeSource | null | undefined>`** — 로컬 CSV 파일 피커(`File.text()` + 패키지 `parseCsv`)를 대체해 서버·DB 데이터 소스를 제공한다. `null`/`undefined` 반환은 선택 취소다. 호스트는 패키지가 내보내는 `parseCsv`·`DataMergeSource`를 재사용해 같은 형식으로 넘긴다.
- 데이터 소스(CSV 원문·전체 레코드)는 어디에도 영속되지 않는다(세션 전용). 문서에는 필드명(`dataFieldName`)만 남으므로, 문서를 다시 열어 데이터 소스를 다시 선택하면 미리보기가 복원된다.
- 병합 실패(예: 타일 모드에 다중 페이지 템플릿)는 패키지가 엔진 오류 메시지를 병합 다이얼로그에 인라인으로 보여 주고 다이얼로그를 열어 둔다.
