# 인앱 스타일·색상 편집 및 자유로운 CMYK 구현 계획 (IN_APP_STYLE_AND_COLOR_EDITING_IMPLEMENTATION_PLAN)

> **작성일:** 2026-11-29  
> **기반 문서:** [`docs/DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §3.6 (RGB 색상 및 자산 업로드 제외) · [`packages/layout-element/docs/NAMED_STYLE.md`](../packages/layout-element/docs/NAMED_STYLE.md)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `apps/cts/layout`  
> **목적:** 문서 로드 시마다 어드민(DB)의 명명 스타일과 색상을 강제로 덮어쓰던 기존 `host-wins` 구조를 **`document-wins` (문서 열기 시 0개인 항목만 1회 어드민 시드 + 편집 중 문서 내 정의 유지)** 구조로 전환하고, 편집 화면(`@publix/layout-editor`) 내에서 **명명 스타일(문단/문자) CRUD·Clear Overrides·Redefine Style·수동 어드민 동기화** 및 **자유로운 CMYK 스와치(0~100% ↔ 0~255) CRUD·수동 어드민 동기화**를 근본적으로 구현한다.

---

## 목차

1. [핵심 설계 계약 및 불변식 (Invariants)](#1-핵심-설계-계약-및-불변식-invariants)
2. [패키지 토폴로지 및 빌드 사전 점검 (Topology Preflight)](#2-패키지-토폴로지-및-빌드-사전-점검-topology-preflight)
3. [산출물 및 수용 기준 매핑 (Deliverables & Acceptance Criteria)](#3-산출물-및-수용-기준-매핑-deliverables--acceptance-criteria)
4. [작업 단위별 상세 구현 명세 (Work Units)](#4-작업-단위별-상세-구현-명세-work-units)
   - [WU-1: `packages/layout-element` — 엔진·DOM `ColorRegistry` 동기화 및 오버라이드 소거·추출 API](#wu-1-packageslayout-element--엔진dom-colorregistry-동기화-및-오버라이드-소거추출-api)
   - [WU-2: `packages/layout-editor` — 피처 플래그(`styleAndColorEditing`) 및 조건부 시드·CMYK 변환 유틸](#wu-2-packageslayout-editor--피처-플래그styleandcolorediting-및-조건부-시드cmyk-변환-유틸)
   - [WU-3: `packages/layout-editor` — 문서 색상 단일 소스(`DocumentResourcesContext`) 및 문서 열기·히스토리 연동](#wu-3-packageslayout-editor--문서-색상-단일-소스documentresourcescontext-및-문서-열기히스토리-연동)
   - [WU-4: `packages/layout-editor` — 인앱 명명 스타일 관리 다이얼로그 및 Clear Overrides / Redefine Style UI](#wu-4-packageslayout-editor--인앱-명명-스타일-관리-다이얼로그-및-clear-overrides--redefine-style-ui)
   - [WU-5: `packages/layout-editor` — 인앱 자유 CMYK 스와치 관리 다이얼로그 및 리본 진입점](#wu-5-packageslayout-editor--인앱-자유-cmyk-스와치-관리-다이얼로그-및-리본-진입점)
   - [WU-6: `apps/cts/layout` — 문서 열기 조건부 시드, 포커스 자동 재주입 제거 및 개발 모드 피처 게이팅](#wu-6-appsctslayout--문서-열기-조건부-시드-포커스-자동-재주입-제거-및-개발-모드-피처-게이팅)
5. [검증 계획 및 테스트 명세 (Verification Contract)](#5-검증-계획-및-테스트-명세-verification-contract)
6. [금지 사항 (DO NOT)](#6-금지-사항-do-not)

---

## 1. 핵심 설계 계약 및 불변식 (Invariants)

구현 에이전트는 다음 8가지 계약을 예외 없이 준수해야 한다.

1. **문서 열기 시점의 독립 조건부 시드 (`Seed-On-Open Only`)**
   - 문서를 열 때(`openLayout`, 개판 `handleCopyToEdition`, 또는 `<LayoutEditor initialPageData>` 최초 마운트/교체 시점) `DocumentData.styles`와 `DocumentData.colors`를 **각각 독립적으로** 검사한다.
   - `(data.styles?.length ?? 0) === 0`일 때만 어드민 스타일(`EditorResourceRegistry.loadStylePresets()`)을 불러와 `data.styles`를 채운다. 1개 이상 존재하면 문서의 `data.styles`를 그대로 유지한다.
   - `Object.keys(data.colors ?? {}).length === 0`일 때만 어드민 색상(`EditorResourceRegistry.loadColors()`)을 불러와 `data.colors`를 채운다. 1개 이상 존재하면 문서의 `data.colors`를 그대로 유지한다.
   - 사용자가 이전 세션에서 의도적으로 스타일이나 색상을 0개로 비운 뒤 저장했더라도, **다음에 문서를 다시 열 때** 개수가 0이면 어드민 기본값을 불러온다.

2. **편집 중 자동 재주입 절대 금지 (`No Auto-Reload During Editing`)**
   - 문서가 열린 뒤 편집 세션 중에는 사용자가 스타일이나 색상을 모두 삭제하여 개수가 0개가 되더라도 **어드민 값을 자동으로 불러오지 않는다**.
   - 기존 `apps/cts/layout/src/routes/editor/{-$uid}.tsx`의 `window focus` / `document visibilitychange` 이벤트 기반 자동 재주입(`reloadStyleResources`)을 **완전히 제거**한다.
   - 편집 중 어드민 값을 가져오는 유일한 경로는 사용자가 편집 UI 내 **"어드민 기본값 불러오기"** 버튼을 명시적으로 클릭하는 액션뿐이다.

3. **수동 어드민 동기화 (`Explicit Admin Sync Action`)**
   - 명명 스타일 관리 다이얼로그와 CMYK 스와치 관리 다이얼로그에 각각 **"어드민 기본값 불러오기"** 버튼을 제공한다.
   - 스타일 다이얼로그에서 클릭 시 `EditorResourceRegistry.loadStylePresets()`를 호출해 현재 문서의 `styles`를 어드민 프리셋 목록으로 갱신한다(`colors`는 유지).
   - 색상 다이얼로그에서 클릭 시 `EditorResourceRegistry.loadColors()`를 호출해 현재 문서의 `colors`를 어드민 색상셋으로 갱신한다(`styles`는 유지).
   - 이 액션은 사용자의 명시적 편집이므로 **Undo/Redo 스냅샷(`pushSnapshot`)에 기록되고 `onDirtyChange`를 발화**한다.

4. **문서 내 색상 단일 소스 (`Single Source of Truth for Colors`)**
   - `<LayoutEditor>` 내부의 모든 색상 선택 UI(리본 글자색/밑줄색/취소선색/외곽선색/프레임 배경색/테두리색/표 선색/셀 배경색/대각선색 및 모든 스타일·페이지·규격 다이얼로그)는 어드민 로더(`EditorResourceRegistry.loadColors()`)를 직접 호출하지 않고, **`pageData.colors`에서 파생된 `colorOptions`를 단일 소스로 구독**한다.
   - 편집 중 색상이 0개가 되면 색상 선택 목록도 즉시 빈 배열(`[]`)이 되며, 어드민 로더로 폴백하지 않는다.
   - 단, `<LayoutEditor>` 바깥에서 단독으로 마운트되는 기존 다이얼로그 단위 테스트(`hasDocumentContext === false`)는 하위 호환을 위해 기존처럼 `EditorResourceRegistry.loadColors()`로 폴백한다.

5. **브라우저 `ColorRegistry` · 엔진 · PDF 100% 패리티**
   - `DocumentData.colors`는 `0~255` 스케일의 `CMYKColorSet`(`Record<string, { c: number; m: number; y: number; k: number }>`)으로 저장한다.
   - UI에서는 사용자에게 익숙한 **`0~100%` 정수 퍼센트**로 입력·표시하고, 저장 시 `Math.round((percent / 100) * 255)`, 표시 시 `Math.round((byte / 255) * 100)`으로 변환한다.
   - 문서 로드(`LayoutDocumentElement.data` setter), 인앱 수정(`LayoutDocumentElement.updateStyleResources`), Undo/Redo 복원(`restoreSnapshot`) 모든 경로에서 `ColorRegistry.getInstance().init(colors)`가 문서의 `colors`로 즉시 동기화되어야 하며, 기존 색상 이름의 CMYK 값만 변경된 경우에도 텍스트 프레임의 장식선(밑줄·취소선·외곽선)·캔버스·프레임 배경/테두리·표 셀/보더가 캐시 없이 즉시 재렌더링되어야 한다.

6. **7층 해석 모델에 부합하는 근본적 Clear Overrides & Redefine Style**
   - `NAMED_STYLE.md` §4.2 및 §9A.1의 7층 우선순위(`① inheritStyle → ② frame styleName → ③ frame textStyle/paragraphStyle → ④ block styleName → ⑤ block paragraphStyle/textStyle → ⑥ run characterStyleName → ⑦ run inlineStyle`)를 그대로 따른다.
   - **Clear Overrides (오버라이드 지우기)**:
     - 문단 스타일 오버라이드 소거 시: 대상 프레임(레이아웃 선택 모드) 또는 대상 문단 블록 범위(텍스트 포커스 모드)의 로컬 `textStyle`·`paragraphStyle` 오버라이드와 인라인 런의 raw `TextInlineStyle` 오버라이드를 제거하되, `styleName`과 런의 `characterStyleName`·`variable`은 보존한다.
     - 문자 스타일 오버라이드 소거 시: 포커스된 선택 범위(또는 커서 위치 런)의 인라인 raw `TextInlineStyle`만 제거하되, `characterStyleName`은 보존한다.
   - **Redefine Style (현재 서식으로 스타일 재정의)**:
     - 현재 선택된 프레임/문단 블록(또는 문자 런)에 누적된 로컬 오버라이드 패치를 추출하여 `DocumentData.styles` 내 해당 `(type, styleName)` 정의의 `textStyle`/`paragraphStyle`에 병합한 뒤, 대상의 로컬 오버라이드를 소거하고 `updateStyleResources`를 호출한다.
     - 재정의 직후 대상의 렌더링 외형은 변하지 않으면서 `+` 오버라이드 표시가 사라지고, 동일한 스타일을 참조하는 문서 내 다른 모든 프레임/문단/런에 새 정의가 즉시 전파된다. 단일 Undo(`Ctrl+Z`)로 스타일 정의와 로컬 오버라이드가 동시에 복원되어야 한다.

7. **직렬화 Byte-Identity 및 `omit-when-empty` 계약**
   - `styles`가 빈 배열(`[]`)이거나 `colors`가 빈 객체(`{}`)일 때, `DocumentData` 직렬화(`LayoutDocumentElement.data`, `applyStyleResources`, `seedStyleResourcesIfMissing`, `mergeMasterCanvasData`)에서 `styles` / `colors` 키 자체를 생략(`delete`)한다.
   - `NamedStyleDefinition` 내부의 `textStyle` 및 `paragraphStyle`에서도 값이 `undefined`인 필드는 키를 삭제하고, 모든 필드가 비면 `textStyle` / `paragraphStyle` 키를 생략하거나 정규화 규칙을 따른다.

8. **피처 플래그 게이팅 (`styleAndColorEditing`)**
   - `LayoutEditorFeatures`에 `styleAndColorEditing?: boolean`을 추가한다.
   - `NEWSPAPER_PROFILE`: `styleAndColorEditing: false` (운영 CTS 비노출)
   - `DTP_PROFILE` 및 `DEFAULT_FEATURES`: `styleAndColorEditing: true`
   - `apps/cts/layout`에서는 개발 모드(`process.env.NODE_ENV !== 'production'`)일 때 `styleAndColorEditing: true`를 전달하여 개발·검증이 가능하게 하고, 프로덕션 빌드(`process.env.NODE_ENV === 'production'`)에서는 `false`로 비활성화한다. (환경변수 접근은 `RULES.md#code-standards`에 따라 반드시 `process.env.NODE_ENV`를 사용하며 `import.meta.env` 사용을 금지한다.)

---

## 2. 패키지 토폴로지 및 빌드 사전 점검 (Topology Preflight)

| 패키지 | 소비 방식 | 의존 패키지 | 빌드/검증 주의사항 |
| :--- | :--- | :--- | :--- |
| `packages/layout-element` | **Built `dist/`** (`./dist/layout-element-react.mjs`, `./dist/react/index.d.ts`, `./dist/layout-element-engine.mjs`) | 독립 | 소스 수정 후 하위 패키지(`@publix/layout-editor`, `apps/cts/layout`)에서 신규 메서드/타입(`clearParagraphStyleOverrides`, `clearCharacterStyleOverrides`, `extractStyleOverrideForRedefine`)을 소비하려면 **`packages/layout-element` 빌드가 선행**되어야 한다. 빌드 승인 전이라면 `packages/layout-element` 내부 단위 테스트는 소스 기준으로 즉시 실행 가능하며, 하위 패키지 연동 시 빌드 승인을 득하거나 런타임 메서드 존재 가드 + 타입 선언을 맞춘다. (사용자가 사전 브리핑에서 `packages/layout-element` 수정을 승인함) |
| `packages/layout-editor` | **TypeScript Source** (`./src/index.ts`) | `layout-element`, `@publix/ui`, `@publix/core`, `@publix/dto` | 소스 수정 즉시 `apps/cts/layout`에 반영됨. `pnpm --filter @publix/layout-editor tsc --noEmit` 및 `pnpm --filter @publix/layout-editor vitest run`으로 검증. |
| `apps/cts/layout` | 호스트 앱 (Vite) | `@publix/layout-editor`, `layout-element`, `@publix/ui` | `pnpm --filter @publix/cts-layout tsc --noEmit` 및 `pnpm --filter @publix/cts-layout vitest run`으로 검증. |

---

## 3. 산출물 및 수용 기준 매핑 (Deliverables & Acceptance Criteria)

### 3.1 생성 및 수정 파일 목록

| 작업 단위 | 구분 | 파일 경로 | 핵심 역할 |
| :---: | :---: | :--- | :--- |
| **WU-1** | 수정 | `packages/layout-element/src/components/layout/document.element.ts` | `data` setter 및 `updateStyleResources`에서 `ColorRegistry.getInstance().init(...)` 동기화, `_rawData()`의 `styles`/`colors` omit-when-empty 보장 |
| **WU-1** | 수정 | `packages/layout-element/src/components/layout/text-frame.element.ts` | `refreshStyleResources()`에서 `this._model?.resetIncrementalState()` 호출로 인플레이스 CMYK 값 변경 시 텍스트/장식선 캐시 무효화 |
| **WU-1** | 수정 | `packages/layout-element/src/engine/master-ops.ts` | `mergeMasterCanvasData`에서 `canvasData.styles`/`colors`가 비워졌을 때(`undefined`) `fullDoc`에서도 해당 키가 제거되도록 수정 |
| **WU-1** | 수정 | `packages/layout-element/src/edit/run-map.ts` | `clearInlineStyleOverridesInRange(runs, start, end)` 순수 함수 추가 (`characterStyleName`·`variable` 보존, 인라인 `TextInlineStyle`만 제거) |
| **WU-1** | 수정 | `packages/layout-element/src/edit/text-edit-controller.ts` | `_clearParagraphStyleOverrides()`, `_clearCharacterStyleOverrides()`, `_extractStyleOverrideForRedefine(targetType)` 구현 |
| **WU-1** | 수정 | `packages/layout-element/src/edit/edit-manager.ts` | `clearParagraphStyleOverrides()`, `clearCharacterStyleOverrides()`, `extractStyleOverrideForRedefine(targetType)` 공개 API 추가 |
| **WU-1** | 신규 테스트 | `packages/layout-element/src/edit/style-override-ops.test.ts` | Clear Overrides(문단/문자, 단일/다중 블록, 레이아웃 선택/포커스 모드), Redefine 추출, `ColorRegistry` 동기화 및 `mergeMasterCanvasData` 빈 리소스 소거 단위 테스트 |
| **WU-2** | 수정 | `packages/layout-editor/src/components/features/features.ts` | `LayoutEditorFeatures.styleAndColorEditing` 추가 (`NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`, `DEFAULT_FEATURES: true`) |
| **WU-2** | 수정 | `packages/layout-editor/src/components/features/features.test.ts` | `styleAndColorEditing` 플래그 기본값·프로파일 병합 테스트 갱신 |
| **WU-2** | 수정 | `packages/layout-editor/src/components/util/layout-editor-utils.ts` | `seedStyleResourcesIfMissing`, `cmykColorSetToOptions`, `colorOptionsToCmykColorSet`, `cmykPercentToByte`, `cmykByteToPercent`, `sanitizePartialStyle` 추가 |
| **WU-2** | 수정 | `packages/layout-editor/src/components/util/layout-editor-utils.test.ts` | 조건부 시드(0개일 때만 시드, 기존 값 보존, omit-when-empty) 및 CMYK 변환(0~100% ↔ 0~255) 단위 테스트 추가 |
| **WU-3** | 신규 | `packages/layout-editor/src/contexts/document-resources-context.tsx` | 문서 내 `colorOptions`, `colors`, `styles` 및 스타일/색상 관리 다이얼로그 오픈 콜백을 제공하는 단일 소스 Context |
| **WU-3** | 수정 | `packages/layout-editor/src/contexts/index.ts` | `document-resources-context` 배럴 re-export 추가 (`RULES.md#barrels` 준수) |
| **WU-3** | 수정 | `packages/layout-editor/src/components/dialog/use-page-style-options.ts` | `DocumentResourcesContext`가 활성(`hasDocumentContext === true`)이면 문서 `colorOptions`를 즉시 반환(0개여도 어드민 폴백 금지), 비활성이면 기존 로더 폴백 |
| **WU-3** | 수정 | `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx` | `colorOptions`를 문서 단일 소스(`DocumentResourcesContext` / prop)에서 소비하고 스타일·색상 관리 액션 props 전달 |
| **WU-3** | 수정 | `packages/layout-editor/src/components/dialog/frame-style-dialog.tsx` | `DocumentResourcesContext` 활성 시 문서 `colorOptions` 단일 소스 사용 |
| **WU-3** | 수정 | `packages/layout-editor/src/components/dialog/td-style-dialog.tsx` | `DocumentResourcesContext` 활성 시 문서 `colorOptions` 단일 소스 사용 |
| **WU-3** | 수정 | `packages/layout-editor/src/components/dialog/page-setting-dialog.tsx` | `DocumentResourcesContext` 활성 시 문서 `colorOptions` 단일 소스 사용 |
| **WU-3** | 수정 | `packages/layout-editor/src/components/layout-editor.tsx` | `DocumentResourcesProvider` 마운트, 문서 열기 시 1회 조건부 시드, 인앱 스타일/색상 편집·Clear Overrides·Redefine Style·어드민 동기화 핸들러 및 Undo 스냅샷 연결 |
| **WU-4** | 신규 | `packages/layout-editor/src/components/dialog/named-style-dialog.tsx` | 인앱 명명 스타일(문단/문자) CRUD + `basedOn` 순환 방지 + Clear Overrides / Redefine Style + 수동 어드민 기본값 불러오기 다이얼로그 |
| **WU-5** | 신규 | `packages/layout-editor/src/components/dialog/cmyk-swatch-dialog.tsx` | 인앱 자유 CMYK 스와치(0~100% 슬라이더/수치 입력 ↔ 0~255) CRUD + 수동 어드민 기본값 불러오기 다이얼로그 |
| **WU-4/5** | 수정 | `packages/layout-editor/src/components/dialog/index.ts` | `named-style-dialog`, `cmyk-swatch-dialog` 배럴 export 추가 |
| **WU-4/5** | 수정 | `packages/layout-editor/src/components/ribbon/text-style-ribbon-group.tsx` | `features.styleAndColorEditing` 게이팅 하에 문단/문자 스타일 관리·Clear Overrides·Redefine Style 버튼 및 글자색 드롭다운 하단 `"색상(CMYK) 관리..."` 진입점 추가 |
| **WU-5** | 수정 | `packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx` | `features.styleAndColorEditing` 게이팅 하에 프레임 배경색/테두리색 드롭다운 하단 `"색상(CMYK) 관리..."` 진입점 추가 |
| **WU-5** | 수정 | `packages/layout-editor/src/components/ribbon/table-ribbon-group.tsx` | `features.styleAndColorEditing` 게이팅 하에 표 선색/셀 배경색/대각선색 드롭다운 하단 `"색상(CMYK) 관리..."` 진입점 추가 |
| **WU-4/5** | 신규 테스트 | `packages/layout-editor/src/components/dialog/style-and-color-editing.test.tsx` | 인앱 명명 스타일 CRUD, Clear Overrides, Redefine Style, CMYK 스와치 CRUD(0~100% → 0~255), 수동 어드민 불러오기, 편집 중 0개 삭제 시 자동 어드민 재로드 안 됨, 피처 플래그(`NEWSPAPER_PROFILE` vs `DTP_PROFILE`) 게이팅 통합 테스트 |
| **WU-6** | 수정 | `apps/cts/layout/src/routes/editor/{-$uid}.tsx` | `injectHostStyleResources`를 `seedStyleResourcesIfMissing` 기반으로 변경, `window focus`/`visibilitychange` 자동 재주입 제거, `features`에 개발 모드 분기(`styleAndColorEditing: process.env.NODE_ENV !== 'production'`) 적용 |
| **WU-6** | 수정 | `apps/cts/layout/src/routes/ad-editor/{-$uid}.tsx`<br>`apps/cts/layout/src/routes/planner/header/index.tsx`<br>`apps/cts/layout/src/routes/planner/header/$uid.tsx`<br>`apps/cts/layout/src/routes/planner/template/index.tsx`<br>`apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx` | CTS 편집기 인스턴스에 `features={{ styleAndColorEditing: process.env.NODE_ENV !== 'production' }}` 일관 전달 |

---

## 4. 작업 단위별 상세 구현 명세 (Work Units)

---

### WU-1: `packages/layout-element` — 엔진·DOM `ColorRegistry` 동기화 및 오버라이드 소거·추출 API

#### 1.1 `packages/layout-element/src/components/layout/document.element.ts`

1. **`updateStyleResources(styles, colors)` 보강 (라인 441 부근)**
   - `styles !== undefined`일 때 빈 배열이면 `this._styles = undefined`, 아니면 `this._styles = styles`로 저장하여 `_rawData()`에서 빈 배열이 방출되지 않도록 한다.
   - `colors !== undefined`일 때:
     - 빈 객체(`Object.keys(colors).length === 0`)이면 `this._colors = undefined`, 아니면 `this._colors = colors`로 저장한다.
     - **즉시 `void ColorRegistry.getInstance().init(colors)`를 호출**한다. (`ColorRegistry.init(colorSet)`은 인자가 주어지면 `await` 없이 동기적으로 `this._colorSet = colorSet; this._ready = true;`를 갱신하므로, 이어지는 `this.layout()`과 `refreshStyleResources()`에서 새 CMYK 색상이 즉시 반영된다.)
   - `this._engine`의 `data` 갱신 시에도 `normalizeDocumentData` 규칙과 일치하게 빈 `styles`/`colors`는 키를 제거한다:
     ```ts
     updateStyleResources(styles: NamedStyles | undefined, colors: CMYKColorSet | undefined): void {
       if (!this.isConnected) return;
       if (styles !== undefined) {
         this._styles = styles.length > 0 ? styles : undefined;
       }
       if (colors !== undefined) {
         this._colors = Object.keys(colors).length > 0 ? colors : undefined;
         void ColorRegistry.getInstance().init(colors);
       }

       if (this._engine) {
         const nextEngineData: DocumentData = { ...this._engine.data };
         if (styles !== undefined) {
           if (styles.length > 0) nextEngineData.styles = styles;
           else delete nextEngineData.styles;
         }
         if (colors !== undefined) {
           if (Object.keys(colors).length > 0) nextEngineData.colors = colors;
           else delete nextEngineData.colors;
         }
         this._engine.data = nextEngineData;
       }

       this._markAllPagesStructureDirty();
       this.layout();

       for (const el of this.querySelectorAll('x-layout-text-frame')) {
         (el as LayoutTextFrameElement).refreshStyleResources();
       }
       if (this._engine?.data.stories?.length) {
         this._engine.relayoutThreads(undefined, undefined, true);
         this._syncThreadtextFramesToDom();
       }
     }
     ```

2. **`data` setter에서 `ColorRegistry` 동기화 (라인 1607~1609 부근)**
   - 문서를 로드하거나 Undo/Redo(`element.data = targetData`)로 복원할 때, 문서에 `data.colors`가 정의되어 있거나 직전 `this._colors`가 존재했다가 `undefined`(0개 삭제 상태)로 바뀐 경우 `ColorRegistry.getInstance()`를 동기화한다:
     ```ts
     const prevColors = this._colors;
     this._styles = data.styles && data.styles.length > 0 ? data.styles : undefined;
     this._colors = data.colors && Object.keys(data.colors).length > 0 ? data.colors : undefined;
     if (data.colors !== undefined) {
       void ColorRegistry.getInstance().init(data.colors);
     } else if (prevColors !== undefined) {
       void ColorRegistry.getInstance().init({});
     }
     ```
   - 이렇게 하면 `data.colors`를 사용하지 않는 기존 단위 테스트(사전에 `ColorRegistry.getInstance().init({ ... })`를 호출하고 `doc.data = { pages: [...] }`만 넣는 테스트)는 `prevColors === undefined && data.colors === undefined`이므로 기존 `ColorRegistry` 상태를 보존하고, 문서 임베드 `colors`를 사용하는 모든 문서(및 마지막 색상을 삭제한 Undo/Redo 복원)는 `ColorRegistry`가 정확히 동기화된다.

3. **`_rawData()`의 `omit-when-empty` 방어 (라인 1793~1794 부근)**
   ```ts
   ...(this._styles !== undefined && this._styles.length > 0 && { styles: this._styles }),
   ...(this._colors !== undefined && Object.keys(this._colors).length > 0 && { colors: this._colors }),
   ```

#### 1.2 `packages/layout-element/src/components/layout/text-frame.element.ts`

- **`refreshStyleResources()` 캐시 무효화 보강 (라인 452~458)**
  - 기존 `refreshStyleResources()`는 `this._layoutStructure()`를 호출하지만, 색상 이름(예: `'brand'`)은 그대로이고 해당 색상의 CMYK 값만 변경된 경우 `structureUnchanged === true` 분기를 타서 `this._model.resetIncrementalState()`가 호출되지 않는다. 이로 인해 텍스트 장식선(`underline`, `breakline`) 및 캔버스 드로우 리스트가 구 색상을 유지하는 문제를 방지하기 위해 `this._model?.resetIncrementalState()`를 명시 호출한다:
    ```ts
    refreshStyleResources(): void {
      if (!this.isConnected || !this.parentModel || !this._inheritStyle) return;
      this._layoutStructure();
      this._model?.resetIncrementalState();
      this._applyStyle();
      this._perfStructureChanged = true;
      this.scheduleRender();
    }
    ```

#### 1.3 `packages/layout-element/src/engine/master-ops.ts`

- **`mergeMasterCanvasData` 빈 `styles`/`colors` 제거 반영 (라인 1585~1592)**
  - 마스터 편집 중 스타일이나 색상을 모두 삭제해 `canvasData.styles` 또는 `canvasData.colors`가 `undefined`가 되었을 때 `fullDoc`의 기존 `styles`/`colors`가 되살아나지 않도록 수정한다:
    ```ts
    const { styles: _prevStyles, colors: _prevColors, ...fullDocRest } = fullDoc;
    return {
      ...fullDocRest,
      ...(canvasData.styles !== undefined && canvasData.styles.length > 0 && { styles: canvasData.styles }),
      ...(canvasData.colors !== undefined && Object.keys(canvasData.colors).length > 0 && { colors: canvasData.colors }),
      ...(canvasData.outputMode !== undefined && { outputMode: canvasData.outputMode }),
      masters: nextMasters,
    };
    ```

#### 1.4 `packages/layout-element/src/edit/run-map.ts`

- **`clearInlineStyleOverridesInRange` 함수 추가**
  - `[start, end)` 구간 내 런들의 인라인 `TextInlineStyle` 필드(`TEXT_INLINE_STYLE_FIELDS`: `fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `color`, `letterSpacing`, `widthRatio`, `underline`, `underlineColor`, `breakline`, `breaklineColor`, `outline`, `outlineColor`)를 모두 제거하되, **`characterStyleName`과 `variable`은 그대로 유지**하고 `normalizeRunMap`으로 정규화하여 반환한다:
    ```ts
    /**
     * 지정 구간 `[start, end)`의 런에서 인라인 텍스트 스타일 오버라이드(`TextInlineStyle`)만 제거한다.
     * 런의 `characterStyleName` 및 `variable` 토큰은 보존한다.
     *
     * @param runs - 대상 RunEntry 배열
     * @param start - 시작 텍스트 오프셋 (inclusive)
     * @param end - 끝 텍스트 오프셋 (exclusive)
     * @returns 오버라이드가 제거되고 정규화된 새 RunEntry 배열
     */
    export function clearInlineStyleOverridesInRange(
      runs: readonly RunEntry[],
      start: number,
      end: number,
    ): RunEntry[] {
      if (end <= start || runs.length === 0) return [...runs];
      const split = splitRunsAtBoundaries(runs, start, end);
      const cleared = split.map((entry) => {
        if (entry.end <= start || entry.start >= end) return entry;
        return {
          ...entry,
          style: {},
        };
      });
      return normalizeRunMap(cleared);
    }
    ```
  - *(참고: `run-map.ts` 내부의 기존 구간 분할 헬퍼 패턴(`applyCharacterStyleNameToRange`와 동일한 경계 분할 방식)을 그대로 사용하여 `[start, end)` 구간의 `entry.style`만 `{}`로 초기화하고 `normalizeRunMap`을 호출한다.)*

#### 1.5 `packages/layout-element/src/edit/text-edit-controller.ts` 및 `edit-manager.ts`

1. **`RedefineStylePayload` 타입 정의 (`edit-manager.ts`에서 export)**
   ```ts
   export type RedefineStylePayload = {
     targetType: 'paragraph' | 'character';
     styleName: string;
     textStylePatch: Partial<TextStyle>;
     paragraphStylePatch: Partial<ParagraphStyle>;
   };
   ```

2. **`TextEditController` 메서드 3종 추가 (`text-edit-controller.ts`)**
   - `_clearParagraphStyleOverrides(): boolean`
     - 현재 포커스된 텍스트 프레임에서 커서 위치 블록(선택이 없을 때) 또는 선택 영역이 걸친 블록 범위 `startBlock..endBlock`을 구한다.
     - 해당 블록(들)의 텍스트 오프셋 범위 `[blockRangeStart, blockRangeEnd)`를 구한다(선택이 있으면 `[selStart, selEnd)`, 선택이 없으면 해당 블록의 시작~끝 오프셋).
     - 단일 블록 프레임(`totalBlocks === 1 && (!model.paragraphs || model.paragraphs.length === 0)`)이면:
       - `this._textFrame.textStyle = {}`
       - `this._textFrame.paragraphStyle = {}`
       - `this._runMap = clearInlineStyleOverridesInRange(this._runMap, 0, plain.length)`
     - 다중 블록 프레임이거나 `model.paragraphs`가 존재하면:
       - 프레임 루트에 `this._textFrame.textStyle` 또는 `this._textFrame.paragraphStyle`이 남아 있으면, 대상 외 블록(`b < startBlock || b > endBlock`)으로 프레임 루트 오버라이드를 이관한 뒤 `this._textFrame.textStyle = {}`, `this._textFrame.paragraphStyle = {}`로 비운다.
       - `b = startBlock..endBlock`의 각 블록 `arr[b]`에서 `paragraphStyle`과 `textStyle`을 제거하고 `styleName`만 보존한다(`{ ...(arr[b]?.styleName !== undefined && { styleName: arr[b].styleName }) }`).
       - `this._runMap = clearInlineStyleOverridesInRange(this._runMap, blockRangeStart, blockRangeEnd)`로 해당 구간의 인라인 `TextInlineStyle` 오버라이드도 소거한다(`characterStyleName`은 보존).
       - `normalizeParagraphBlocks(arr)` 결과를 `model.paragraphs`와 `this._textFrame.paragraphs`에 반영한다.
     - `model.textContent = plainToInline(plain, this._runMap)` 갱신 후 `this._textFrame.flushRender()`, `this._emitStyleChange()`, `this._manager._notifyTextChange(this)`를 호출하고 `true`를 반환한다.
   - `_clearCharacterStyleOverrides(): boolean`
     - 포커스된 텍스트 프레임에서 선택 영역 `[start, end)`가 있으면 해당 구간, 선택 영역이 없고 `offset > 0 && plain[offset - 1] !== '\n'`이면 커서 소속 동일 `characterStyleName` 연속 런 구간을 대상으로 `clearInlineStyleOverridesInRange`를 실행한다.
     - 변경이 있으면 `model.textContent = plainToInline(plain, this._runMap)`, `this._textFrame.flushRender()`, `this._emitStyleChange()`, `this._manager._notifyTextChange(this)` 호출 후 `true`를 반환한다.
   - `_extractStyleOverrideForRedefine(targetType: 'paragraph' | 'character'): RedefineStylePayload | null`
     - `targetType === 'character'`일 때:
       - `currentStyle`에서 `characterStyleName`이 존재하고 `!characterStyleNameMixed && characterStyleNameOverride === true`인지 확인한다(아니면 `null`).
       - 선택 영역 `[start, end)`(또는 커서 `offset - 1..offset`)에 걸친 런들의 공통 `rawStyle`(`Partial<TextStyle>`)을 수집하여 `{ targetType: 'character', styleName: characterStyleName, textStylePatch: commonRawStyle, paragraphStylePatch: {} }`를 반환한다.
     - `targetType === 'paragraph'`일 때:
       - `currentStyle`에서 `paragraphStyleName`이 존재하고 `!paragraphStyleNameMixed && paragraphStyleNameOverride === true`인지 확인한다(아니면 `null`).
       - 커서 또는 선택 시작 블록 `startBlock`에 대해:
         - 프레임 레벨 `this._textFrame.textStyle` + 블록 레벨 `model.paragraphs?.[startBlock]?.textStyle` + (선택 구간 또는 커서 위치에 `characterStyleName`이 없는 인라인 `rawStyle`이 있다면 해당 공통 `rawStyle`)을 병합하여 `textStylePatch`를 만든다.
         - 프레임 레벨 `this._textFrame.paragraphStyle` + 블록 레벨 `model.paragraphs?.[startBlock]?.paragraphStyle`을 병합하여 `paragraphStylePatch`를 만든다.
       - `{ targetType: 'paragraph', styleName: paragraphStyleName, textStylePatch, paragraphStylePatch }`를 반환한다.

3. **`EditManager` 공개 메서드 3종 추가 (`edit-manager.ts`)**
   - `clearParagraphStyleOverrides(): boolean`
     - `this._focusedController`가 있으면 `return this._focusedController._clearParagraphStyleOverrides()`.
     - 레이아웃 선택 모드이면 `this._resolveSelectedTextFrameTargets()`의 각 `target`에 대해:
       - `target.textStyle = {}`
       - `target.paragraphStyle = {}`
       - `target.paragraphs`가 있으면 각 블록에서 `paragraphStyle`·`textStyle`을 제거하고 `styleName`만 남긴 뒤 `normalizeParagraphBlocks`를 적용한다.
       - `target.content`가 배열(`TextInlineData[]`)이면 각 아이템에서 `TextInlineStyle` 키(`TEXT_INLINE_STYLE_FIELDS`)를 제거하고 `text`, `characterStyleName`, `variable`만 남긴다.
       - `this._dispatchFramePropertyChange({ frame: target, property: 'styleName', oldValue: target.styleName, newValue: target.styleName })`를 발화하여 호스트의 선택 스타일 재계산 및 Undo 스냅샷 기록을 트리거한다.
   - `clearCharacterStyleOverrides(): boolean`
     - `if (!this._focusedController) return false;`
     - `return this._focusedController._clearCharacterStyleOverrides();`
   - `extractStyleOverrideForRedefine(targetType: 'paragraph' | 'character'): RedefineStylePayload | null`
     - `this._focusedController`가 있으면 `return this._focusedController._extractStyleOverrideForRedefine(targetType)`.
     - 레이아웃 선택 모드이고 `targetType === 'paragraph'`이면:
       - `const targets = this._resolveSelectedTextFrameTargets();`
       - 선택된 프레임들의 공통 `styleName`이 존재할 때, 각 프레임의 루트 `textStyle`/`paragraphStyle` 및 `paragraphs[0]`의 `textStyle`/`paragraphStyle`을 병합해 `textStylePatch`, `paragraphStylePatch`를 추출하여 반환한다.

---

### WU-2: `packages/layout-editor` — 피처 플래그(`styleAndColorEditing`) 및 조건부 시드·CMYK 변환 유틸

#### 2.1 `packages/layout-editor/src/components/features/features.ts`

- `LayoutEditorFeatures` 타입에 `styleAndColorEditing?: boolean` 필드를 추가한다:
  ```ts
  export type LayoutEditorFeatures = {
    // ... 기존 필드 ...
    /** 객체 다중 정렬·균등 분배 UI (리본·컨텍스트 메뉴) */
    alignAndDistribute?: boolean;
    /** 인앱 명명 스타일(문단/문자) 및 CMYK 색상 스와치 편집·Clear Overrides·Redefine Style UI */
    styleAndColorEditing?: boolean;
  };
  ```
- 프로파일 상수 갱신:
  - `NEWSPAPER_PROFILE`: `{ ..., alignAndDistribute: false, styleAndColorEditing: false }`
  - `DTP_PROFILE`: `{ ..., alignAndDistribute: true, styleAndColorEditing: true }`
  - `DEFAULT_FEATURES`: `{ ..., alignAndDistribute: true, styleAndColorEditing: true }`
- `packages/layout-editor/src/components/features/features.test.ts`의 기대 객체를 업데이트하고 `styleAndColorEditing` 개별 오버라이드 케이스를 추가한다.

#### 2.2 `packages/layout-editor/src/components/util/layout-editor-utils.ts`

1. **`seedStyleResourcesIfMissing` 함수 추가**
   ```ts
   /**
    * 문서 열기 시점에 문서 내 `styles` 또는 `colors`가 비어 있는(0개) 항목에 한해서만
    * 어드민(호스트) 기본값을 시드(seed)한다 (document-wins with initial fallback).
    *
    * - `data.styles`가 이미 1개 이상이면 문서의 `data.styles`를 그대로 보존한다.
    * - `data.colors`가 이미 1개 이상이면 문서의 `data.colors`를 그대로 보존한다.
    * - 비어 있는 항목에 대해 시드할 어드민 값도 비어 있으면 키 자체를 생략한다(omit-when-empty).
    *
    * @param data - 원본 문서 데이터 (변이하지 않음)
    * @param adminStyles - 어드민 명명 스타일 정의 목록
    * @param adminColors - 어드민 CMYK 색상셋
    * @returns 조건부 시드가 반영된 새 문서 데이터
    */
   export const seedStyleResourcesIfMissing = (
     data: DocumentData,
     adminStyles: NamedStyleDefinition[],
     adminColors: CMYKColorSet,
   ): DocumentData => {
     const result: DocumentData = { ...data };
     const hasDocStyles = Array.isArray(data.styles) && data.styles.length > 0;
     const hasDocColors = data.colors !== undefined && Object.keys(data.colors).length > 0;

     if (hasDocStyles) {
       result.styles = data.styles;
     } else if (adminStyles.length > 0) {
       result.styles = adminStyles;
     } else {
       delete result.styles;
     }

     if (hasDocColors) {
       result.colors = data.colors;
     } else if (Object.keys(adminColors).length > 0) {
       result.colors = adminColors;
     } else {
       delete result.colors;
     }

     return result;
   };
   ```
   *(주의: 기존 `applyStyleResources`는 수동 "어드민 기본값 불러오기" 및 `updateStyleResources`에서의 명시적 교체를 위해 그대로 유지한다.)*

2. **CMYK `CMYKColorSet` ↔ `ColorOption[]` 및 `0~100%` ↔ `0~255` 변환 유틸 추가**
   ```ts
   /**
    * 문서의 `CMYKColorSet`(0~255)을 UI 컴포넌트용 `ColorOption[]`으로 변환한다.
    */
   export const cmykColorSetToOptions = (
     colors: CMYKColorSet | undefined,
   ): { name: string; cyan: number; magenta: number; yellow: number; black: number }[] => {
     if (!colors) return [];
     return Object.entries(colors).map(([name, cmyk]) => ({
       name,
       cyan: cmyk.c,
       magenta: cmyk.m,
       yellow: cmyk.y,
       black: cmyk.k,
     }));
   };

   /**
    * `ColorOption[]`을 문서 저장용 `CMYKColorSet`(0~255)으로 변환한다.
    */
   export const colorOptionsToCmykColorSet = (
     options: readonly { name: string; cyan: number; magenta: number; yellow: number; black: number }[],
   ): CMYKColorSet =>
     Object.fromEntries(
       options.map((c) => [c.name, { c: c.cyan, m: c.magenta, y: c.yellow, k: c.black }]),
     );

   /**
    * UI 표시용 CMYK 퍼센트(0~100)를 엔진 저장용 바이트(0~255 정수)로 변환한다.
    */
   export const cmykPercentToByte = (percent: number): number => {
     const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
     return Math.round((clamped / 100) * 255);
   };

   /**
    * 엔진 저장용 CMYK 바이트(0~255)를 UI 표시용 퍼센트(0~100 정수)로 변환한다.
    */
   export const cmykByteToPercent = (byte: number): number => {
     const clamped = Math.max(0, Math.min(255, Number.isFinite(byte) ? byte : 0));
     return Math.round((clamped / 255) * 100);
   };

   /**
    * 부분 스타일 객체에서 값이 `undefined`인 키를 제거하고, 남은 키가 없으면 `undefined`를 반환한다.
    */
   export const sanitizePartialStyle = <T extends Record<string, unknown>>(
     style: T | undefined,
   ): T | undefined => {
     if (!style) return undefined;
     const entries = Object.entries(style).filter(([, v]) => v !== undefined);
     if (entries.length === 0) return undefined;
     return Object.fromEntries(entries) as T;
   };
   ```

---

### WU-3: `packages/layout-editor` — 문서 색상 단일 소스(`DocumentResourcesContext`) 및 문서 열기·히스토리 연동

#### 3.1 `packages/layout-editor/src/contexts/document-resources-context.tsx` (신규)

- `<LayoutEditor>` 하위 트리에 현재 문서의 `colorOptions`, `colors`, `styles`와 스타일/색상 관리 다이얼로그 열기 핸들러를 공급한다:
  ```tsx
  import * as React from 'react';
  import type { CMYKColorSet, NamedStyleDefinition } from 'layout-element/react';
  import type { ColorOption } from '../components/text-style/text-style-panel';

  export type DocumentResourcesContextValue = {
    /** LayoutEditor 내부에서 공급 중인지 여부. false면 단독 마운트(테스트 등). */
    hasDocumentContext: boolean;
    /** 현재 문서의 `pageData.colors`에서 파생된 색상 옵션 목록 (단일 소스). */
    colorOptions: ColorOption[];
    /** 현재 문서의 원본 `CMYKColorSet` (`pageData.colors ?? {}`). */
    colors: CMYKColorSet;
    /** 현재 문서의 명명 스타일 배열 (`pageData.styles ?? []`). */
    styles: NamedStyleDefinition[];
    /** 인앱 명명 스타일 관리 다이얼로그 열기 */
    openNamedStyleDialog?: (initialTab?: 'paragraph' | 'character', initialStyleName?: string) => void;
    /** 인앱 CMYK 색상 스와치 관리 다이얼로그 열기 */
    openCmykSwatchDialog?: () => void;
  };

  const DEFAULT_DOCUMENT_RESOURCES_CONTEXT: DocumentResourcesContextValue = {
    hasDocumentContext: false,
    colorOptions: [],
    colors: {},
    styles: [],
  };

  const DocumentResourcesContext = React.createContext<DocumentResourcesContextValue>(
    DEFAULT_DOCUMENT_RESOURCES_CONTEXT,
  );

  export const DocumentResourcesProvider = DocumentResourcesContext.Provider;

  export const useDocumentResources = (): DocumentResourcesContextValue =>
    React.useContext(DocumentResourcesContext);
  ```
- `packages/layout-editor/src/contexts/index.ts`에 `export * from './document-resources-context';`를 추가한다.

#### 3.2 색상 소비 컴포넌트 5종 단일 소스 전환

1. **`packages/layout-editor/src/components/dialog/use-page-style-options.ts`**
   - `useDocumentResources()`를 조회한다.
   - `hasDocumentContext === true`이면 `EditorResourceRegistry.loadColors()`를 호출하지 않고 `docResources.colorOptions`를 반환한다(폰트만 `EditorResourceRegistry.loadFonts()`로 로드).
   - `hasDocumentContext === false`(다이얼로그 단독 렌더링 테스트 등)일 때만 기존처럼 `EditorResourceRegistry.loadColors()`를 호출한다.

2. **`packages/layout-editor/src/components/toolbar/editor-ribbon.tsx`**
   - `useDocumentResources()`를 조회한다.
   - `hasDocumentContext === true`이면 `EditorResourceRegistry.loadColors()`를 호출하지 않고 `docResources.colorOptions`를 사용한다.
   - `tableBrushColor`가 현재 `effectiveColorOptions`에 더 이상 존재하지 않거나 `null`일 때 `effectiveColorOptions[0]?.name ?? null`로 동기화한다.

3. **`packages/layout-editor/src/components/dialog/frame-style-dialog.tsx`, `td-style-dialog.tsx`, `page-setting-dialog.tsx`**
   - 각 다이얼로그에서 `useDocumentResources()`를 조회하여 `hasDocumentContext === true`이면 `docResources.colorOptions`를 즉시 사용하고, `hasDocumentContext === false`일 때만 `EditorResourceRegistry.loadColors()`를 호출한다.

#### 3.3 `packages/layout-editor/src/components/layout-editor.tsx` 문서 열기 시드 & 편집 핸들러 통합

1. **문서 열기 시점(`initialPageData` 변경 시) 1회 조건부 시드**
   - `initialPageData` effect(라인 675 부근)에서:
     - `const base = ensureIdsDeep(initialPageData);`
     - `const applied = applyRoleToDocumentData(base, role);`
     - 문서에 이미 `applied.colors`가 있으면 `void ColorRegistry.getInstance().init(applied.colors)`로 `ColorRegistry`를 즉시 동기화한다.
     - 만약 `!isViewer`이고 `(applied.styles?.length ?? 0) === 0` 또는 `Object.keys(applied.colors ?? {}).length === 0`이면:
       - 비동기로 누락된 항목만 `EditorResourceRegistry.loadStylePresets()` / `EditorResourceRegistry.loadColors()`에서 조회한다.
       - 조회 결과가 비어 있지 않으면 `seedStyleResourcesIfMissing`으로 채운 뒤 `element.updateStyleResources(nextStyles, nextColors)` 및 `setDocumentData`를 호출하고, **초기 로드 시점이므로 `onDirtyChange`를 발화하지 않으며 히스토리 baseline을 갱신**한다.
       - 이미 `injectHostStyleResources`를 거친 문서(`styles`와 `colors`가 이미 존재)나 로더가 빈 배열을 반환하는 테스트 환경에서는 아무 추가 동작도 하지 않는다.
   - **중요**: 이 로직은 오직 `initialPageData` prop이 변경되는 문서 열기 시점에만 실행된다. 편집 중 `pageData.styles`나 `pageData.colors`가 0개가 되어도 절대 실행되지 않는다.

2. **인앱 스타일·색상 변경 커밋 함수 (`commitStyleResourcesChange`)**
   - 사용자가 인앱 다이얼로그에서 스타일/색상을 추가·수정·삭제하거나 "어드민 기본값 불러오기"를 실행했을 때 호출되는 내부 함수:
     ```ts
     const commitStyleResourcesChange = React.useCallback(
       (nextStyles: NamedStyleDefinition[], nextColors: CMYKColorSet): void => {
         const element = layoutPageRef.current;
         if (!element) return;
         flushPendingMutations();
         element.updateStyleResources(nextStyles, nextColors);
         const currentData = readMergedDocumentData(element);
         const updatedData = applyStyleResources(currentData, nextStyles, nextColors);
         documentDataRef.current = updatedData;
         lastSyncedElementDataRef.current = updatedData;
         setDocumentData(updatedData);
         pushSnapshot(updatedData);
         recomputeAllStyles();
         setResourcesVersion((v) => v + 1);
         onDirtyChange?.();
       },
       [flushPendingMutations, readMergedDocumentData, pushSnapshot, recomputeAllStyles, onDirtyChange],
     );
     ```
   - 이렇게 하면 인앱에서 수행한 모든 스타일/색상 변경이 엔진·DOM·React `pageData`·Undo/Redo 스택(`pushSnapshot`)·저장 dirty 플래그(`onDirtyChange`)에 원자적으로 반영된다.

3. **Clear Overrides & Redefine Style 핸들러 (`layout-editor.tsx`)**
   - `handleClearParagraphOverrides`:
     - `editManagerRef.current?.clearParagraphStyleOverrides()` 호출 → 성공 시 `syncPageDataFromElement()`, `pushSnapshot()`, `recomputeAllStyles()`.
   - `handleClearCharacterOverrides`:
     - `editManagerRef.current?.clearCharacterStyleOverrides()` 호출 → 성공 시 `syncPageDataFromElement()`, `pushSnapshot()`, `recomputeAllStyles()`.
   - `handleRedefineParagraphStyle`:
     - `const payload = editManagerRef.current?.extractStyleOverrideForRedefine('paragraph');`
     - `if (!payload) return;`
     - `pageData.styles`에서 `(s.type ?? 'paragraph') === 'paragraph' && styleNamesEqual(s.name, payload.styleName)`인 스타일을 찾아 `textStyle: sanitizePartialStyle({ ...s.textStyle, ...payload.textStylePatch })`, `paragraphStyle: sanitizePartialStyle({ ...s.paragraphStyle, ...payload.paragraphStylePatch })`로 병합한 `nextStyles`를 만든다.
     - `editManagerRef.current?.clearParagraphStyleOverrides()`로 로컬 오버라이드를 제거한다.
     - `commitStyleResourcesChange(nextStyles, pageData.colors ?? {})`를 호출하여 단일 Undo 스냅샷으로 확정한다.
   - `handleRedefineCharacterStyle`:
     - `const payload = editManagerRef.current?.extractStyleOverrideForRedefine('character');`
     - `if (!payload) return;`
     - `pageData.styles`에서 `s.type === 'character' && styleNamesEqual(s.name, payload.styleName)`인 스타일을 찾아 `textStyle: sanitizePartialStyle({ ...s.textStyle, ...payload.textStylePatch })`로 병합한 `nextStyles`를 만든다.
     - `editManagerRef.current?.clearCharacterStyleOverrides()`로 로컬 오버라이드를 제거한다.
     - `commitStyleResourcesChange(nextStyles, pageData.colors ?? {})`를 호출하여 단일 Undo 스냅샷으로 확정한다.

---

### WU-4: `packages/layout-editor` — 인앱 명명 스타일 관리 다이얼로그 및 Clear Overrides / Redefine Style UI

#### 4.1 `packages/layout-editor/src/components/dialog/named-style-dialog.tsx` (신규)

- **Props 인터페이스 (`NamedStyleDialogProps`)**:
  ```ts
  export type NamedStyleDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** 현재 문서의 명명 스타일 목록 (`pageData.styles ?? []`) */
    styles: readonly NamedStyleDefinition[];
    /** 스타일 목록 변경 확정 콜백 (생성/수정/복제/삭제/어드민 동기화 시 호출) */
    onStylesChange: (nextStyles: NamedStyleDefinition[]) => void;
    /** 다이얼로그 열릴 때 초기 선택 탭 ('paragraph' | 'character') */
    initialTab?: 'paragraph' | 'character';
    /** 다이얼로그 열릴 때 초기 선택 스타일 이름 */
    initialStyleName?: string | null;
  };
  ```
- **다이얼로그 구성 및 동작**:
  1. **상단 탭 전환 & 어드민 동기화 바**:
     - 탭 버튼: `문단 스타일 (Paragraph)` (`type !== 'character'`) / `문자 스타일 (Character)` (`type === 'character'`)
     - 우측 상단 버튼: **`어드민 기본값 불러오기`** (`data-testid="named-style-load-admin-btn"`)
       - 클릭 시 `EditorResourceRegistry.loadStylePresets()`를 호출해 `NamedStyleDefinition[]`으로 변환한 뒤 `onStylesChange(adminStyles)`를 즉시 호출한다.
  2. **좌측: 스타일 목록 패널**:
     - 현재 탭(`paragraph` 또는 `character`)에 해당하는 스타일을 `(a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name)` 순으로 렌더링한다.
     - 액션 버튼:
       - **`+ 새 스타일`** (`data-testid="named-style-create-btn"`): 중복되지 않는 기본 이름(예: `새 문단 스타일 1` / `새 문자 스타일 1`)으로 초안을 생성하고 편집 폼에 로드한다.
       - **`복제`** (`data-testid="named-style-duplicate-btn"`): 선택된 스타일의 모든 속성을 복사하여 `{원래이름} 사본`으로 생성한다.
       - **`삭제`** (`data-testid="named-style-delete-btn"`): 선택된 스타일을 목록에서 삭제하고 `onStylesChange`에 반영한다. (마지막 1개를 삭제해 0개가 되어도 그대로 빈 배열 `[]`을 전달하며 어드민 값을 불러오지 않는다.)
  3. **우측: 선택된 스타일 상세 편집 폼**:
     - **스타일 이름 (`name`)**:
       - 신규 생성 중이거나 편집 시 이름을 입력받는다.
       - 유효성 검사: 빈 문자열 불가, 동일 타입(`paragraph` vs `character`) 내 대소문자/공백 정규화(`styleNamesEqual`) 기준 중복 이름 불가.
       - 기존 스타일의 이름을 변경하여 저장할 경우, 해당 스타일을 `basedOn`으로 참조하던 동일 타입 자식 스타일들의 `basedOn`도 새 이름으로 함께 갱신한다.
     - **기준 스타일 (`basedOn`) Select**:
       - `[기준 스타일 없음]`(`undefined`) 또는 동일 타입의 다른 스타일 목록.
       - **순환 참조 방지 필터**: 자기 자신 및 `basedOn` 체인을 따라갔을 때 자기 자신에 도달하는 스타일은 후보 목록에서 제외한다.
     - **표시 순서 (`sort`)**: 숫자 입력(옵셔널).
     - **속성 편집 (`TextStylePanel` 재사용)**:
       - `TextStylePanel`을 마운트하여 `textStyle`과 `paragraphStyle`을 편집한다.
       - `type === 'character'`일 때는 `textFrameDisabled={true}`를 전달해 문단 스타일 섹션을 비활성화하고 저장 시 `paragraphStyle`을 제외한다.
       - 각 필드에서 `"선택안함"`(`undefined`)을 선택하면 `sanitizePartialStyle`을 통해 해당 키를 제거하여 부모(`basedOn`) 또는 문서 기본값을 상속받도록 한다.
     - **`적용 / 저장` 버튼 (`data-testid="named-style-save-btn"`)**:
       - 현재 편집 중인 스타일 정의를 `styles` 배열에 반영하여 `onStylesChange(nextStyles)`를 호출한다.

#### 4.2 `packages/layout-editor/src/components/ribbon/text-style-ribbon-group.tsx`

- `useEditorFeatures()`에서 `features.styleAndColorEditing`이 `true`일 때만 `<RibbonGroup label="스타일">` 내에 다음 컨트롤을 추가 렌더링한다:
  1. **문단 스타일 행(1행)**:
     - 문단 스타일 `RibbonComboBox` 우측에 문단 스타일 액션 드롭다운 버튼(`data-testid="paragraph-style-actions-trigger"`, 아이콘: `MoreHorizontal` 또는 `SlidersHorizontal`, 툴팁: `"문단 스타일 옵션"`)을 배치한다.
     - 드롭다운 메뉴 항목:
       - **`오버라이드 지우기 (Clear Overrides)`** (`data-testid="clear-paragraph-overrides-item"`, `disabled={!styleNameOverride}`): 클릭 시 `onClearParagraphOverrides?.()` 호출.
       - **`현재 서식으로 스타일 재정의 (Redefine Style)`** (`data-testid="redefine-paragraph-style-item"`, `disabled={!styleNameOverride || !styleName || styleNameMixed}`): 클릭 시 `onRedefineParagraphStyle?.()` 호출.
       - 구분선(`DropdownMenuSeparator`)
       - **`문단 스타일 관리...`** (`data-testid="open-paragraph-style-manager-item"`): 클릭 시 `openNamedStyleDialog?.('paragraph', styleName ?? undefined)` 호출.
  2. **문자 스타일 행(2행)**:
     - 문자 스타일 `RibbonComboBox` 우측에 문자 스타일 액션 드롭다운 버튼(`data-testid="character-style-actions-trigger"`, 툴팁: `"문자 스타일 옵션"`)을 배치한다.
     - 드롭다운 메뉴 항목:
       - **`문자 오버라이드 지우기`** (`data-testid="clear-character-overrides-item"`, `disabled={!characterStyleNameOverride}`): 클릭 시 `onClearCharacterOverrides?.()` 호출.
       - **`현재 서식으로 문자 스타일 재정의`** (`data-testid="redefine-character-style-item"`, `disabled={!characterStyleNameOverride || !characterStyleName || characterStyleNameMixed}`): 클릭 시 `onRedefineCharacterStyle?.()` 호출.
       - 구분선(`DropdownMenuSeparator`)
       - **`문자 스타일 관리...`** (`data-testid="open-character-style-manager-item"`): 클릭 시 `openNamedStyleDialog?.('character', characterStyleName ?? undefined)` 호출.
- `features.styleAndColorEditing === false` (`NEWSPAPER_PROFILE`)일 때는 위 버튼들이 전혀 렌더링되지 않아 기존 CTS 리본 UI와 100% 동일하게 유지된다.

---

### WU-5: `packages/layout-editor` — 인앱 자유 CMYK 스와치 관리 다이얼로그 및 리본 진입점

#### 5.1 `packages/layout-editor/src/components/dialog/cmyk-swatch-dialog.tsx` (신규)

- **Props 인터페이스 (`CmykSwatchDialogProps`)**:
  ```ts
  export type CmykSwatchDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** 현재 문서의 CMYK 색상셋 (`pageData.colors ?? {}`) */
    colors: CMYKColorSet;
    /** 색상셋 변경 확정 콜백 (추가/수정/삭제/어드민 동기화 시 호출) */
    onColorsChange: (nextColors: CMYKColorSet) => void;
  };
  ```
- **다이얼로그 구성 및 동작**:
  1. **상단 헤더 & 어드민 동기화 버튼**:
     - 타이틀: `색상(CMYK 스와치) 관리`
     - 우측 상단 버튼: **`어드민 기본값 불러오기`** (`data-testid="cmyk-swatch-load-admin-btn"`)
       - 클릭 시 `EditorResourceRegistry.loadColors()`를 호출해 `colorOptionsToCmykColorSet(items)`로 변환한 뒤 `onColorsChange(adminColors)`를 즉시 호출한다.
  2. **스와치 목록 영역**:
     - `Object.entries(colors)`를 순회하며 각 스와치 행을 표시한다:
       - 색상 미리보기 칩: `cmykToHex(cmyk.c, cmyk.m, cmyk.y, cmyk.k)` 배경색 박스
       - 색상 이름 (`name`)
       - CMYK 퍼센트 요약 배지: `C ${cmykByteToPercent(cmyk.c)}% · M ${cmykByteToPercent(cmyk.m)}% · Y ${cmykByteToPercent(cmyk.y)}% · K ${cmykByteToPercent(cmyk.k)}%`
       - 행 클릭 시 우측/하단 편집 폼에 해당 스와치를 로드한다.
       - 삭제 버튼 (`data-testid={`cmyk-swatch-delete-${name}`}`): 클릭 시 해당 키를 삭제한 새 `CMYKColorSet`으로 `onColorsChange`를 호출한다. (모두 삭제해 `{}`가 되어도 어드민 색상을 자동으로 다시 불러오지 않는다.)
     - **`+ 새 색상`** 버튼 (`data-testid="cmyk-swatch-new-btn"`): 생성 모드로 폼을 초기화한다.
  3. **자유 CMYK 편집/추가 폼 (RGB 피커 제외, 순수 CMYK 0~100%)**:
     - **색상 이름 입력 (`name`)** (`data-testid="cmyk-swatch-name-input"`):
       - 생성 모드에서 편집 가능(수정 모드에서는 키 불변 또는 이름 변경 시 기존 키 교체).
       - 유효성 검사:
         - 공백 제거 후 빈 문자열 불가.
         - `'default'` 이름 사용 불가 (`ColorRegistry` 예약어 계약: `"default"는 예약된 이름이거나 사용할 수 없습니다`).
         - 생성 모드에서 이미 존재하는 색상 이름과 중복 불가.
     - **C / M / Y / K 4채널 입력 (`0 ~ 100%`)**:
       - 각 채널(`C`, `M`, `Y`, `K`)마다 `0`~`100` 범위의 `<input type="range" min={0} max={100} />` 슬라이더와 `<input type="number" min={0} max={100} />`(`data-testid="cmyk-input-c"`, `cmyk-input-m`, `cmyk-input-y`, `cmyk-input-k`)를 함께 제공한다.
       - 실시간 미리보기 박스: 현재 입력된 `C%, M%, Y%, K%`를 `cmykPercentToByte`로 변환한 `(c, m, y, k)` 바이트 값과 `cmykToHex(c, m, y, k)` RGB 변환 미리보기를 즉시 표시한다.
     - **`저장 / 추가` 버튼 (`data-testid="cmyk-swatch-save-btn"`)**:
       - 입력된 `C, M, Y, K` 퍼센트(`0~100`)를 `cmykPercentToByte`로 변환하여 `{ c, m, y, k }`(`0~255`) 객체로 만든 뒤 `onColorsChange({ ...colors, [trimmedName]: { c, m, y, k } })`를 호출한다.

#### 5.2 리본 내 색상 관리 진입점 (`text-style-ribbon-group.tsx`, `frame-ribbon-group.tsx`, `table-ribbon-group.tsx`)

- `useEditorFeatures().styleAndColorEditing === true`일 때:
  1. `text-style-ribbon-group.tsx`의 `글자색` 드롭다운(`DropdownMenuContent`) 하단(색상 목록 아래)에 구분선과 함께 **`색상(CMYK) 관리...`** 메뉴 아이템(`data-testid="open-cmyk-swatch-manager-item"`)을 렌더링한다. (문서 내 색상이 0개여서 목록이 비어 있을 때도 드롭다운을 열면 `"등록된 색상이 없습니다"` 안내와 함께 `"색상(CMYK) 관리..."` 메뉴 아이템을 클릭할 수 있도록 `disabled` 조건에서 색상 0개일 때 드롭다운 트리거가 막히지 않게 한다.)
  2. `frame-ribbon-group.tsx`의 `테두리색`·`배경색` 드롭다운 하단 및 `table-ribbon-group.tsx`의 `표 선색`·`셀 배경색`·`대각선색` 드롭다운 하단에도 동일하게 `useDocumentResources().openCmykSwatchDialog`를 호출하는 **`색상(CMYK) 관리...`** 메뉴 아이템을 추가한다.
  3. 또한 `<RibbonGroup label="스타일">`의 문단 스타일 옵션 메뉴 안에도 **`색상(CMYK) 스와치 관리...`** 항목을 함께 제공하여 텍스트 프레임이 선택되지 않은 상태에서도 언제든 열 수 있게 한다.

---

### WU-6: `apps/cts/layout` — 문서 열기 조건부 시드, 포커스 자동 재주입 제거 및 개발 모드 피처 게이팅

#### 6.1 `apps/cts/layout/src/routes/editor/{-$uid}.tsx`

1. **`injectHostStyleResources(pageData)`를 조건부 시드로 교체 (라인 127~143)**
   ```ts
   import {
     EditorResourceRegistry,
     seedStyleResourcesIfMissing,
   } from '@publix/layout-editor';
   ```
   ```ts
   /**
    * 문서를 열 때 문서 내에 저장된 명명 스타일(`styles`)이나 색상(`colors`)이
    * 없는(0개) 항목에 한해서만 어드민(DB) 정의 값을 불러와 시드한다.
    *
    * 이미 문서에 저장된 `styles` 또는 `colors`가 존재하면 어드민 값으로 덮어쓰지 않고
    * 문서 값을 그대로 사용한다 (document-wins).
    */
   const injectHostStyleResources = async (pageData: DocumentData): Promise<DocumentData> => {
     const needStyles = !Array.isArray(pageData.styles) || pageData.styles.length === 0;
     const needColors = !pageData.colors || Object.keys(pageData.colors).length === 0;

     const [presets, colorOptions] = await Promise.all([
       needStyles ? EditorResourceRegistry.loadStylePresets() : Promise.resolve([]),
       needColors ? EditorResourceRegistry.loadColors() : Promise.resolve([]),
     ]);

     const adminStyles: NamedStyleDefinition[] = presets.map((p) => ({
       name: p.name,
       ...(p.styleType === 'character' && { type: 'character' as const }),
       ...(p.sort !== undefined && { sort: p.sort }),
       textStyle: p.textStyle,
       ...(p.styleType !== 'character' && { paragraphStyle: p.paragraphStyle }),
     }));
     const adminColors: CMYKColorSet = Object.fromEntries(
       colorOptions.map((c) => [c.name, { c: c.cyan, m: c.magenta, y: c.yellow, k: c.black }]),
     );

     const seeded = seedStyleResourcesIfMissing(pageData, adminStyles, adminColors);
     await ColorRegistry.getInstance().init(seeded.colors ?? {});
     return seeded;
   };
   ```

2. **탭 포커스/가시성 복귀 시 자동 재주입 `useEffect` 제거 (라인 197~238)**
   - `window.addEventListener('focus', onFocus)` 및 `document.addEventListener('visibilitychange', onVisibility)`로 `reloadStyleResources()`를 실행하던 `useEffect` 블록을 **완전히 삭제**한다.

3. **개발 모드 전용 `styleAndColorEditing` 피처 플래그 전달**
   - `apps/cts/layout`의 편집기 라우트에서:
     ```ts
     const CTS_EDITOR_FEATURES = {
       styleAndColorEditing: process.env.NODE_ENV !== 'production',
     } as const;
     ```
   - `<LayoutEditor features={CTS_EDITOR_FEATURES} ... />`로 전달한다.
   - 이를 통해 운영 환경(`process.env.NODE_ENV === 'production'`)의 CTS에서는 인앱 스타일·색상 편집 UI가 비활성화되고, 개발 중(`development` / `test`)에는 활성화되어 즉시 사용·검증할 수 있다.

---

## 5. 검증 계획 및 테스트 명세 (Verification Contract)

구현 완료 선언 전 다음 모든 타입체크 및 테스트가 100% 통과해야 한다. **"기존 테스트 통과"만으로 신규 코드를 검증한 것으로 간주하는 것을 엄격히 금지**하며, 아래 명시된 신규 테스트 파일과 케이스가 반드시 존재하고 통과해야 한다.

### 5.1 필수 신규/갱신 테스트 파일 및 검증 항목

| # | 테스트 파일 경로 | 필수 검증 케이스 (Assertions) |
| :---: | :--- | :--- |
| **T1** | `packages/layout-element/src/edit/style-override-ops.test.ts` (신규) | 1. **단일 블록 문단 오버라이드 소거**: `styleName: '본문'` + 로컬 `textStyle: { fontSize: 20 }`, `paragraphStyle: { textAlign: 'center' }`가 있는 프레임에서 `clearParagraphStyleOverrides()` 실행 시 `styleName: '본문'`은 유지되고 로컬 `textStyle`/`paragraphStyle` 및 인라인 `TextInlineStyle`이 비워지며 `hasOverride === false`가 됨.<br>2. **다중 블록(`paragraphs[]`) 부분 오버라이드 소거**: 2개 문단 블록 중 2번째 블록에만 커서를 두고 `clearParagraphStyleOverrides()` 실행 시 1번째 블록의 오버라이드는 보존되고 2번째 블록의 오버라이드만 소거됨.<br>3. **문자 스타일 보존 검증**: 인라인 런에 `characterStyleName: '강조'`와 인라인 `color: 'red'`가 함께 있을 때 `clearParagraphStyleOverrides()` 또는 `clearCharacterStyleOverrides()` 실행 시 `color: 'red'`만 소거되고 `characterStyleName: '강조'`는 보존됨.<br>4. **Redefine 추출 검증**: `extractStyleOverrideForRedefine('paragraph')` 및 `extractStyleOverrideForRedefine('character')`가 현재 오버라이드된 필드만 정확히 패치로 반환함.<br>5. **`updateStyleResources` & `ColorRegistry` 동기화**: `docEl.updateStyleResources(undefined, { brand: { c: 255, m: 0, y: 255, k: 0 } })` 호출 시 `ColorRegistry.getInstance().get('brand')`가 즉시 `{ c: 255, m: 0, y: 255, k: 0 }`을 반환하고, 빈 배열/빈 객체 전달 시 `docEl.data` 직렬화에서 `styles`/`colors` 키가 생략(`omit-when-empty`)됨.<br>6. **`mergeMasterCanvasData` 빈 리소스 소거**: 마스터 편집 캔버스에서 `styles`/`colors`가 `undefined`로 비워졌을 때 병합 결과 문서에서도 `styles`/`colors` 키가 제거됨. |
| **T2** | `packages/layout-editor/src/components/features/features.test.ts` (수정) | 1. `resolveFeatures(NEWSPAPER_PROFILE).styleAndColorEditing === false`<br>2. `resolveFeatures(DTP_PROFILE).styleAndColorEditing === true`<br>3. `resolveFeatures(DEFAULT_FEATURES).styleAndColorEditing === true`<br>4. `resolveFeatures({ ...NEWSPAPER_PROFILE, styleAndColorEditing: true }).styleAndColorEditing === true` (CTS 개발 모드 오버라이드 검증) |
| **T3** | `packages/layout-editor/src/components/util/layout-editor-utils.test.ts` (수정) | 1. **`seedStyleResourcesIfMissing` 독립 시드**:<br>   - 문서에 `styles`와 `colors`가 모두 없을 때 어드민 `styles`/`colors`로 둘 다 채워짐.<br>   - 문서에 `styles`는 1개 있고 `colors`가 없을 때, 문서의 `styles`는 덮어쓰지 않고 보존하며 `colors`만 어드민 값으로 채워짐.<br>   - 문서에 `colors`는 1개 있고 `styles`가 없을 때, 문서의 `colors`는 보존하고 `styles`만 어드민 값으로 채워짐.<br>   - 문서에 `styles: []`, `colors: {}` (0개)로 비어 있을 때 문서를 열면 어드민 값을 시드함.<br>   - 문서와 어드민 모두 비어 있을 때 결과 객체에 `'styles' in result === false`, `'colors' in result === false` (byte-identity).<br>2. **CMYK 퍼센트 ↔ 바이트 왕복 변환**:<br>   - `cmykPercentToByte(0) === 0`, `cmykPercentToByte(100) === 255`, `cmykPercentToByte(50) === 128`.<br>   - `cmykByteToPercent(0) === 0`, `cmykByteToPercent(255) === 100`, `cmykByteToPercent(128) === 50`. |
| **T4** | `packages/layout-editor/src/components/dialog/style-and-color-editing.test.tsx` (신규) | 1. **인앱 CMYK 스와치 CRUD**: `CmykSwatchDialog`에서 새 색상(`brand`, C:100%, M:50%, Y:0%, K:0%) 추가 시 `onColorsChange`에 `{ brand: { c: 255, m: 128, y: 0, k: 0 } }`이 전달되고, `'default'` 이름 입력 시 에러로 차단되며, 삭제 시 해당 키가 제거됨.<br>2. **편집 중 0개 삭제 시 어드민 자동 재로드 금지**: 모든 색상 또는 모든 스타일을 삭제해 0개가 된 상태에서 `EditorResourceRegistry.loadColors` / `loadStylePresets`가 자동 호출되지 않고 0개 상태가 유지됨.<br>3. **수동 "어드민 기본값 불러오기"**: 다이얼로그의 `"어드민 기본값 불러오기"` 버튼 클릭 시에만 `EditorResourceRegistry.loadStylePresets()` / `loadColors()`를 호출하여 반영함.<br>4. **인앱 명명 스타일 CRUD & Redefine / Clear Overrides**: `NamedStyleDialog`에서 문단/문자 스타일 생성·수정·삭제가 동작하고, 리본에서 `Clear Overrides` 및 `Redefine Style` 클릭 시 문서의 `styles` 정의가 갱신되고 로컬 오버라이드(`+`)가 해제됨.<br>5. **피처 플래그 게이팅**: `NEWSPAPER_PROFILE`에서는 스타일 관리·Clear/Redefine·색상 관리 진입 버튼이 렌더링되지 않고, `DTP_PROFILE`에서는 모두 렌더링됨. |

### 5.2 실행 명령어 (순서대로 실행)

```bash
# 1. layout-element 빌드 및 검증 (하위 패키지가 dist/를 소비하므로 빌드 필수)
pnpm --filter layout-element tsc --noEmit
pnpm --filter layout-element vitest run src/edit/style-override-ops.test.ts
pnpm --filter layout-element build

# 2. layout-editor 타입체크 및 단위/통합 테스트
pnpm --filter @publix/layout-editor tsc --noEmit
pnpm --filter @publix/layout-editor vitest run src/components/features/features.test.ts
pnpm --filter @publix/layout-editor vitest run src/components/util/layout-editor-utils.test.ts
pnpm --filter @publix/layout-editor vitest run src/components/dialog/style-and-color-editing.test.tsx

# 3. apps/cts/layout 타입체크
pnpm --filter @publix/cts-layout tsc --noEmit
```

---

## 6. 금지 사항 (DO NOT)

1. **편집 중 0개 시 자동 어드민 폴백 금지**: 리본이나 다이얼로그에서 `pageData.colors` 또는 `pageData.styles`가 비어 있다고 해서 편집 도중 `EditorResourceRegistry.loadColors()` / `loadStylePresets()`를 자동 호출해 채워 넣는 코드를 절대 작성하지 않는다.
2. **문서 열기 시 무조건 덮어쓰기(`host-wins`) 금지**: 문서에 이미 1개 이상의 `styles`나 `colors`가 저장되어 있을 때 어드민 값으로 덮어쓰지 않는다.
3. **RGB/HEX 컬러 피커 및 자산 업로드 추가 금지**: 사용자 요구사항에 따라 색상 편집은 순수 **CMYK (0~100% ↔ 0~255)** 만 구현하며, RGB/HEX 입력이나 이미지/폰트 자산 업로드는 본 범위에서 제외한다.
4. **근사 구현(Approximation) 금지**:
   - Clear Overrides를 구현할 때 `characterStyleName`이나 동적 텍스트 변수(`variable`)까지 날려버리는 단순 문자열 평탄화 금지.
   - Redefine Style을 구현할 때 로컬 오버라이드를 소거하지 않거나 다른 참조 프레임에 재레이아웃(`updateStyleResources`)을 전파하지 않는 반쪽 구현 금지.
   - 색상 CMYK 값을 수정했을 때 `ColorRegistry`나 텍스트 프레임 캔버스/장식선 캐시를 갱신하지 않아 화면에 옛 색상이 남는 구현 금지.
5. **`import.meta.env` 사용 금지**: `RULES.md#code-standards`에 따라 환경변수는 반드시 `process.env.NODE_ENV`로 참조한다.
6. **`any` 타입 및 패스스루 re-export 금지**: `RULES.md#code-standards` 및 `RULES.md#barrels`를 엄격히 준수한다.
