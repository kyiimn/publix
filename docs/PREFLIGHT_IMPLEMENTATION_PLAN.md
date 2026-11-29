# 프리플라이트(Preflight) 엔진 및 검수 패널 구현 계획 (PREFLIGHT_IMPLEMENTATION_PLAN)

> **작성일:** 2026-11-29  
> **기반 문서:** [`docs/DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §3.7 · [`packages/layout-editor/docs/PANEL_REGISTRY.md`](../packages/layout-editor/docs/PANEL_REGISTRY.md) · [`packages/layout-editor/docs/FEATURES.md`](../packages/layout-editor/docs/FEATURES.md) · [`packages/layout-element/docs/ENGINE.md`](../packages/layout-element/docs/ENGINE.md) §13·§14·§16·§18  
> **대상 패키지:** `packages/layout-editor`, `apps/cts/layout` (`packages/layout-element` 수정 없음 — 기존 공개 엔진 API 100% 재사용)  
> **목적:** 신문 출력(CTS)과 일반 상업 DTP(책·잡지·브로셔 등), 웹/디지털 내보내기 전 과정에서 인쇄 사고를 사전에 차단하기 위해, **플러그형 규칙(Rule) 모듈 아키텍처 기반의 28개 프리플라이트 검사 엔진**과 **`pages` 출력 모드에서 재단선(TrimBox)·도련(Bleed)·면 간 거터/경계에 걸쳐 잘려나가는 글자 단위 정밀 검출**, 그리고 **사이드바 내장 프리플라이트(`검수`) 패널 및 원클릭 페이지 마운트·스크롤·프레임 포커스 연동**을 근사 없이 근본적으로 구현한다.

---

## 목차

1. [핵심 설계 계약 및 불변식 (Invariants)](#1-핵심-설계-계약-및-불변식-invariants)
2. [패키지 토폴로지 및 빌드 사전 점검 (Topology Preflight)](#2-패키지-토폴로지-및-빌드-사전-점검-topology-preflight)
3. [산출물 및 수용 기준 매핑 (Deliverables & Acceptance Criteria)](#3-산출물-및-수용-기준-매핑-deliverables--acceptance-criteria)
4. [플러그형 규칙(Rule) 아키텍처 및 데이터 모델 명세](#4-플러그형-규칙rule-아키텍처-및-데이터-모델-명세)
5. [기하학·조판·색상 수학 명세 (Mathematical Specification — 근사 금지)](#5-기하학조판색상-수학-명세-mathematical-specification--근사-금지)
6. [28개 프리플라이트 규칙(Rule) 전수 상세 명세](#6-28개-프리플라이트-규칙rule-전수-상세-명세)
   - [6.1 카테고리 A: 텍스트 및 조판 (`rules/text-rules.ts` — 8개 규칙)](#61-카테고리-a-텍스트-및-조판-rulestext-rulests--8개-규칙)
   - [6.2 카테고리 B: 이미지 및 그래픽 (`rules/image-rules.ts` — 6개 규칙)](#62-카테고리-b-이미지-및-그래픽-rulesimage-rulests--6개-규칙)
   - [6.3 카테고리 C: 색상 및 잉크 (`rules/color-rules.ts` — 5개 규칙)](#63-카테고리-c-색상-및-잉크-rulescolor-rulests--5개-규칙)
   - [6.4 카테고리 D: 페이지 · 재단 여백(Bleed) · 레이아웃 (`rules/page-layout-rules.ts` — 5개 규칙)](#64-카테고리-d-페이지--재단-여백bleed--레이아웃-rulespage-layout-rulests--5개-규칙)
   - [6.5 카테고리 E: 문서 무결성 및 참조 (`rules/document-reference-rules.ts` — 4개 규칙)](#65-카테고리-e-문서-무결성-및-참조-rulesdocument-reference-rulests--4개-규칙)
7. [작업 단위별 상세 구현 명세 (Work Units)](#7-작업-단위별-상세-구현-명세-work-units)
   - [WU-1: `packages/layout-editor/src/lib/preflight/` — 코어 타입·프로파일·컨텍스트 빌더·실행기](#wu-1-packageslayout-editorsrclibpreflight--코어-타입프로파일컨텍스트-빌더실행기)
   - [WU-2: `rules/text-rules.ts` — 텍스트 넘침·`pages`/`spreads` 출력 잘림·폰트·변수 규칙 (8종)](#wu-2-rulestext-rulests--텍스트-넘침pagesspreads-출력-잘림폰트변수-규칙-8종)
   - [WU-3: `rules/image-rules.ts` — 이미지 소스·유효 DPI·비율 왜곡·과확대·빈 프레임·표 셀 규칙 (6종)](#wu-3-rulesimage-rulests--이미지-소스유효-dpi비율-왜곡과확대빈-프레임표-셀-규칙-6종)
   - [WU-4: `rules/color-rules.ts` — 미등록 색상·총 잉크량(TAC)·4도 검정 소형 텍스트·극세선·RGB 규칙 (5종)](#wu-4-rulescolor-rulests--미등록-색상총-잉크량tac4도-검정-소형-텍스트극세선rgb-규칙-5종)
   - [WU-5: `rules/page-layout-rules.ts` & `rules/document-reference-rules.ts` — 도련·안전여백·대지이탈·신문단그리드·참조 무결성 규칙 (9종)](#wu-5-rulespage-layout-rulests--rulesdocument-reference-rulests--도련안전여백대지이탈신문단그리드참조-무결성-규칙-9종)
   - [WU-6: `packages/layout-editor/src/components/pane/preflight-pane.tsx` — 프리플라이트 사이드바 패널 UI](#wu-6-packageslayout-editorsrccomponentspanepreflight-panetsx--프리플라이트-사이드바-패널-ui)
   - [WU-7: `packages/layout-editor` & `apps/cts/layout` — 패널 레지스트리·사이드바·캔버스 점프 배선](#wu-7-packageslayout-editor--appsctslayout--패널-레지스트리사이드바캔버스-점프-배선)
8. [검증 계획 및 테스트 명세 (Verification Contract)](#8-검증-계획-및-테스트-명세-verification-contract)
9. [금지 사항 (DO NOT)](#9-금지-사항-do-not)

---

## 1. 핵심 설계 계약 및 불변식 (Invariants)

구현 에이전트는 다음 9가지 계약을 예외 없이 준수해야 한다.

1. **`packages/layout-element` 무수정 원칙 (`Zero layout-element Modification`)**
   - `packages/layout-element`(`layout-element/react`)는 이미 `DocumentEngine`, `PageEngine`, `FrameEngine`, `TextFrameEngine`, `ImageEngine`, `TableEngine`, `TableCellEngine`, `FontLoaderEngineImpl`, `ColorRegistryEngineImpl`, `resolveEffectiveBleed`, `pairGutterMm`, `buildRowTable`, `buildRowGutters`, `rowPagesOf`, `resolveCrossPage`, `resolvePageEffectiveNumbers`, `rotatedAabb`, `applyTransform`, `isTranslationOnly`를 모두 export하고 있다.
   - 따라서 `packages/layout-element` 내부 코드는 단 1줄도 수정하지 않으며, 모든 프리플라이트 엔진·규칙·UI는 `@publix/layout-editor` 내부에 구현한다.

2. **근사 구현 절대 금지 — 엔진 실제 조판·기하 산출물 소비 (`Engine-Truth Only, Zero Approximation`)**
   - 텍스트 넘침(Overset), 글자 잘림(Trim/Seam/Gutter Clipping), 유효 이미지 DPI, 회전 프레임 경계 판정 시 **문자열 길이 추정이나 프레임 직사각형(`frame.left`, `frame.width`) 단순 비교와 같은 근사치를 절대 사용하지 않는다.**
   - 반드시 `DocumentEngine` + `PageEngine` 레이아웃 결과에서 파생된:
     - `TextFrameEngine.drawList.chars` (오버플로 게이팅·걸침표·문단 정렬·자간·장평·이미지 윤곽 회피가 모두 반영된 실제 가시 글자별 mm 좌표)
     - `FrameEngine.absTransformS` + `rotatedAabb()` (중첩·회전·걸침 스팬이 모두 반영된 지면 절대 `S → P` 2×3 아핀 변환 쿼드 AABB)
     - `ImageEngine.displayRect` (`objectFit: 'cover' | 'contain' | 'fill' | 'none'` 및 팬/크롭이 반영된 실제 출력 mm 사각형)
     - `TextFrameEngine.hasOverflow` / `overflow` / `isThreadtextFrame` / `isThreadTail` (스레드 체인 및 단일 텍스트 프레임의 실제 오버플로 문자 수)
     를 단일 소스로 소비한다.

3. **`pages` 출력 모드 잘림 영역 텍스트 검출의 정확성 (`Exact Character-Level Trim & Seam Clipping in Pages Mode`)**
   - `(docData.outputMode ?? 'pages') === 'pages'`일 때 각 면은 개별 PDF 페이지로 출력·재단된다([`render-pdf.ts`](../apps/pdf-gen/src/document-pdf/render-pdf.ts)).
   - 텍스트 프레임의 빈 여백(padding)만 페이지 경계 밖으로 나간 경우는 인쇄 사고가 아니므로 경고하지 않는다(**False Positive 원천 차단**).
   - 반면 **실제 렌더링되는 가시 글자(`drawList.chars`의 각 문자 쿼드)** 가:
     1. **비걸침 프레임(`frame.crossPageSpan === null`)**: 소유 면의 `TrimBox` (`[0, 0, ownerPage.width, ownerPage.height]`) 바깥으로 단 1글자라도 삐져나가거나 재단선에 걸친 경우(`outer-trim-cut`),
     2. **걸침 스팬 프레임(`frame.crossPageSpan !== null`)**: 관여하는 면들(`resolution.pageIndices`) 중 **어느 단일 면 `k`의 `TrimBox_k` (`[offsetX_k, 0, offsetX_k + width_k, height_k]`)에도 완전히 포함되지 못하는 글자**가 존재하는 경우 — 즉 면과 면 사이의 **도련 거터(`pairGutterMm`) 내부에 놓이거나 면 분할 재단선(`seamX`)에 글자가 걸쳐 반으로 잘리는 경우(`seam-cut`)** 또는 **바깥쪽 재단선 밖으로 나간 경우(`outer-trim-cut`)**
     를 글자 단위로 100% 검출해야 한다.

4. **플러그형 규칙(Rule) 아키텍처 (`Modular Rule Registry Contract`)**
   - 모든 검사 항목은 `PreflightRuleDefinition` 타입을 구현하는 독립 객체다.
   - 각 규칙은 고유 `id: PreflightRuleId`, `category: PreflightRuleCategory`, `title: string`, `description: string`, `defaultSeverity: PreflightSeverity`, `profiles: readonly PreflightProfileId[]`, `evaluate(ctx: PreflightEvaluationContext): PreflightIssue[]` 시그니처를 가진다.
   - 규칙의 추가·제거·교체·프로파일별 on/off 및 개별 규칙 비활성화(`disabledRuleIds`)는 `runPreflight(input, options)`의 `rules` 배열 또는 `options.disabledRuleIds` 조작만으로 엔진 코어 수정 없이 동작해야 한다.

5. **가상화(`parked`) 페이지 및 헤드리스(Node/Test) 환경 100% 호환 (`Parked-Page & Headless Parity`)**
   - 브라우저 에디터(`LayoutDocumentElement`)에서 대용량 문서의 원거리 스프레드가 가상화(`parked`)되어 DOM에서 언마운트된 상태이더라도, `docElement.engine.pageEngines`에는 전 페이지의 `PageEngine`이 편입되어 있다([`document.element.ts`](../packages/layout-element/src/components/layout/document.element.ts) L390–413).
   - 만약 외부에서 순수 `DocumentData`만으로 `runPreflight`를 호출하거나(단위 테스트·저장 전 검증 등) 일부 `PageEngine`이 dirty/미구축 상태이면, 컨텍스트 빌더(`buildPreflightContext`)가 DOM 없이 `DocumentEngine.create` + `PageEngine.create`로 독립 엔진 트리를 구축(`crossPageSpan = true`, `viewGutterEnabled = true`)하여 동일한 결과를 산출한다.
   - 특히 컨텍스트 빌더가 라이브 `docElement.engine`을 사용할 때는 **라이브 엔진의 상태를 변이(mutate)하지 않으며**, 라이브 엔진이 없거나 페이지 수가 불일치할 때만 독립 `DocumentEngine`을 생성한다.

6. **3대 표준 프로파일 프리셋 내장 (`Newspaper` · `DTP` · `Web`)**
   - `newspaper` (`신문 출력`): 최소 유효 해상도 `150 DPI` (치명적 `72 DPI`), 최대 총 잉크량(TAC) `240%`, 최소 글자 크기 `6 pt`(`2.117 mm`), 최소 선 두께 `0.1 mm`, 신문 단 그리드 불일치 검사 활성.
   - `dtp` (`일반 DTP — 책·잡지·브로셔`): 최소 유효 해상도 `300 DPI` (치명적 `100 DPI`), 최대 총 잉크량(TAC) `300%`, 최소 글자 크기 `5 pt`(`1.764 mm`), 최소 선 두께 `0.088 mm`(`0.25 pt`), 안전 여백 `3 mm`, 도련(Bleed) 연장 미달 및 페이지 규격/번호 검사 활성.
   - `web` (`웹 / 디지털`): 최소 유효 해상도 `72 DPI` (치명적 `36 DPI`), 최소 글자 크기 `4 pt`(`1.411 mm`), 인쇄 전용 규칙(TAC, 4도 검정, 극세선, 도련 연장, 안전 여백, 신문 단 그리드) 기본 비활성.

7. **사이드바 패널 레지스트리 및 상태 지속화 계약 (`PANEL_REGISTRY.md` 준수)**
   - `BUILTIN_PANELS`([`panel-registry.ts`](../packages/layout-editor/src/components/panel/panel-registry.ts))에 `{ key: 'preflight', label: '검수', component: builtinPassThroughMarker }`를 추가한다.
   - `apps/cts/layout/src/components/panels/panel-registrations.ts`의 `buildEditorPanels(role)`는 `role === 'ad'`일 때 기존대로 `['page', 'ad']`만 반환하고, 그 외 역할(`'layout' | 'template' | 'header'`)에서는 `['page', 'frame', 'preflight', 'article', 'image', 'pattern', 'ad']`를 반환한다.
   - 패널의 선택 프로파일·필터 상태는 `useEditorPanelState<PreflightPanelState>('preflight')`를 통해 `EditorMetadata.panelStates.preflight`에 격리 저장·복원한다.

8. **이슈 클릭 → 페이지 마운트·스크롤·프레임 선택 원자적 내비게이션**
   - 사용자가 프리플라이트 패널에서 검출된 이슈 항목을 클릭하면:
     1. 마스터 편집 모드(`editingContext.kind === 'master'`) 중이고 일반 페이지 이슈이면 문서 편집 모드로 복귀하거나, 해당 페이지가 가상화(`parked`) 상태이면 `ensureSpreadMounted(issue.pageId)`로 즉시 마운트한다.
     2. `focusPage(issue.pageId)` 및 `revealPage(issue.pageId)`로 해당 페이지를 포커스하고 뷰포트 안으로 스크롤한다.
     3. `issue.selectableFrameId`(또는 `issue.frameId`)가 존재하면 `editManager.selectLayoutExclusive(targetFrameId)`로 해당 프레임을 즉시 선택(잠긴 프레임이거나 표 셀 내부 프레임인 경우 상위 선택 가능 프레임으로 폴백)한다.

9. **코드 표준 준수 (`RULES.md`)**
   - `strict: true`, `noImplicitReturns: true`, `exactOptionalPropertyTypes: true` 준수: optional 프로퍼티 객체 조립 시 반드시 조건부 스프레드(`...(value !== undefined && { key: value })`)를 사용한다.
   - `type`-first, arrow-first 함수 스타일, 디렉터리별 단일 `index.ts` 배럴 규칙(`RULES.md#barrels` — 일반 파일에서 pass-through re-export 절대 금지)을 준수한다.

---

## 2. 패키지 토폴로지 및 빌드 사전 점검 (Topology Preflight)

| 패키지 | 소비 방식 | 의존 패키지 | 빌드/검증 주의사항 |
| :--- | :--- | :--- | :--- |
| `packages/layout-element` (`layout-element`) | Built `dist/` (`layout-element`, `layout-element/react`, `layout-element/engine`) | — | **수정 금지 (승인 불필요, 재빌드 불필요).** 이미 빌드·export된 `layout-element/react` 심볼만 import하여 사용한다. |
| `packages/layout-editor` (`@publix/layout-editor`) | **TypeScript Source** (`./src/index.ts`) | `layout-element`, `@publix/ui`, `@publix/core`, `@publix/dto` | TS 소스로 직접 소비되므로 별도 빌드 없이 하위 앱(`apps/cts/layout`)에 즉시 반영된다. `pnpm --filter @publix/layout-editor tsc --noEmit` 및 `pnpm --filter @publix/layout-editor vitest run`으로 즉시 검증 가능. |
| `apps/cts/layout` (`@publix/cts-layout`) | 호스트 앱 (Vite) | `@publix/layout-editor`, `@publix/cts-dto`, `@publix/ui`, `@publix/core` | `panel-registrations.test.ts` 갱신 후 `pnpm --filter @publix/cts-layout tsc --noEmit` 및 `pnpm --filter @publix/cts-layout vitest run src/components/panels/panel-registrations.test.ts`로 검증. |

---

## 3. 산출물 및 수용 기준 매핑 (Deliverables & Acceptance Criteria)

| 작업 단위 | 생성 / 수정 파일 경로 | 구분 | 핵심 수용 기준 및 매핑된 필수 테스트 파일 |
| :--- | :--- | :---: | :--- |
| **WU-1** | `packages/layout-editor/src/lib/preflight/preflight-types.ts`<br>`packages/layout-editor/src/lib/preflight/preflight-profiles.ts`<br>`packages/layout-editor/src/lib/preflight/preflight-context.ts`<br>`packages/layout-editor/src/lib/preflight/preflight-runner.ts`<br>`packages/layout-editor/src/lib/preflight/index.ts` | 신규 | 플러그형 규칙 인터페이스(`PreflightRuleDefinition`), 28개 `PreflightRuleId`, 3종 프로파일(`newspaper`/`dtp`/`web`), 엔진 컨텍스트 빌더(`buildPreflightContext`), 실행기(`runPreflight`) 구현.<br>**필수 테스트:** `packages/layout-editor/src/lib/preflight/preflight-runner.test.ts` |
| **WU-2** | `packages/layout-editor/src/lib/preflight/rules/text-rules.ts`<br>`packages/layout-editor/src/lib/preflight/rules/text-rules.test.ts` | 신규<br>**신규 테스트** | 카테고리 A 텍스트·조판 규칙 8종(`text-overset`, `text-clipped-pages-mode`, `text-clipped-spreads-mode`, `text-missing-font`, `text-faux-bold-italic`, `text-small-font-size`, `text-unresolved-variable`, `text-empty-frame`) 구현.<br>**필수 테스트:** `packages/layout-editor/src/lib/preflight/rules/text-rules.test.ts` |
| **WU-3** | `packages/layout-editor/src/lib/preflight/rules/image-rules.ts`<br>`packages/layout-editor/src/lib/preflight/rules/image-rules.test.ts` | 신규<br>**신규 테스트** | 카테고리 B 이미지·객체·표 규칙 6종(`image-missing-source`, `image-low-effective-dpi`, `image-aspect-ratio-distortion`, `image-extreme-upscaling`, `frame-empty-container`, `table-cell-issue`) 구현.<br>**필수 테스트:** `packages/layout-editor/src/lib/preflight/rules/image-rules.test.ts` |
| **WU-4** | `packages/layout-editor/src/lib/preflight/rules/color-rules.ts`<br>`packages/layout-editor/src/lib/preflight/rules/color-rules.test.ts` | 신규<br>**신규 테스트** | 카테고리 C 색상·잉크·선 규칙 5종(`color-missing-swatch`, `color-high-tac`, `color-rich-black-small-text`, `color-hairline-stroke`, `color-rgb-direct-value`) 구현.<br>**필수 테스트:** `packages/layout-editor/src/lib/preflight/rules/color-rules.test.ts` |
| **WU-5** | `packages/layout-editor/src/lib/preflight/rules/page-layout-rules.ts`<br>`packages/layout-editor/src/lib/preflight/rules/document-reference-rules.ts`<br>`packages/layout-editor/src/lib/preflight/rules/index.ts`<br>`packages/layout-editor/src/lib/preflight/rules/page-and-reference-rules.test.ts` | 신규<br>신규<br>신규<br>**신규 테스트** | 카테고리 D 페이지·도련·레이아웃 규칙 5종(`layout-insufficient-bleed`, `layout-safe-margin-violation`, `layout-pasteboard-object`, `layout-hidden-or-locked-unfinished`, `layout-newspaper-column-grid-mismatch`) 및 카테고리 E 문서·참조 규칙 4종(`ref-dangling-style`, `ref-dangling-master`, `doc-mixed-page-sizes`, `doc-page-number-anomaly`) + `DEFAULT_PREFLIGHT_RULES` 레지스트리.<br>**필수 테스트:** `packages/layout-editor/src/lib/preflight/rules/page-and-reference-rules.test.ts` |
| **WU-6** | `packages/layout-editor/src/components/pane/preflight-pane.tsx`<br>`packages/layout-editor/src/components/pane/preflight-pane.test.tsx`<br>`packages/layout-editor/src/components/pane/index.ts` | 신규<br>**신규 테스트**<br>수정 | 프리플라이트 사이드바 패널 컴포넌트(`PreflightPane`): 프로파일 선택(`신문 출력`/`일반 DTP`/`웹·디지털`), `검사 실행` 버튼, 문서 변경 시 `재검사 필요` 배지, 심각도(`전체`/`오류`/`경고`/`정보`) 및 카테고리 필터, 페이지별/규칙별 그룹화 표시, 항목 클릭 시 `onSelectIssue` 호출.<br>**필수 테스트:** `packages/layout-editor/src/components/pane/preflight-pane.test.tsx` |
| **WU-7** | `packages/layout-editor/src/components/panel/panel-registry.ts`<br>`packages/layout-editor/src/components/panel/panel-registry.test.ts`<br>`packages/layout-editor/src/components/pane/editor-sidebar.tsx`<br>`packages/layout-editor/src/components/layout-editor.tsx`<br>`packages/layout-editor/src/index.ts`<br>`packages/layout-editor/docs/PANEL_REGISTRY.md`<br>`apps/cts/layout/src/components/panels/panel-registrations.test.ts` | 수정 | `BUILTIN_PANELS`에 `{ key: 'preflight', label: '검수' }` 등록, `EditorSidebar` 및 `LayoutEditor`에 `preflightPane` 배선 및 이슈 클릭 내비게이션(`handlePreflightSelectIssue`) 연결, 패키지 루트 `index.ts`에 preflight 모듈 export 추가, `PANEL_REGISTRY.md` 문서 및 레지스트리 테스트 동기화.<br>**필수 테스트:** `packages/layout-editor/src/components/panel/panel-registry.test.ts`, `apps/cts/layout/src/components/panels/panel-registrations.test.ts` |

---

## 4. 플러그형 규칙(Rule) 아키텍처 및 데이터 모델 명세

### 4.1 디렉터리 구조

```
packages/layout-editor/src/
├── lib/
│   └── preflight/
│       ├── index.ts                           # 배럴 (preflight-types, preflight-profiles, preflight-context, preflight-runner, ./rules)
│       ├── preflight-types.ts                 # 모든 타입 정의 (RuleId, Severity, Profile, Issue, Context, RuleDefinition, Report)
│       ├── preflight-profiles.ts              # NEWSPAPER / DTP / WEB 프로파일 프리셋 및 임계값 기본값
│       ├── preflight-context.ts               # DocumentData + DocumentEngine 기반 검사 컨텍스트 빌더
│       ├── preflight-runner.ts                # 플러그형 규칙 실행기 (runPreflight, createPreflightRegistry)
│       ├── preflight-runner.test.ts           # 실행기·커스텀 규칙 추가/제거·프로파일 필터링 단위 테스트
│       └── rules/
│           ├── index.ts                       # 배럴 (text-rules, image-rules, color-rules, page-layout-rules, document-reference-rules + DEFAULT_PREFLIGHT_RULES)
│           ├── text-rules.ts                  # A. 텍스트 및 조판 규칙 8종
│           ├── text-rules.test.ts             # A 카테고리 단위 테스트
│           ├── image-rules.ts                 # B. 이미지, 빈 프레임, 표 셀 규칙 6종
│           ├── image-rules.test.ts            # B 카테고리 단위 테스트
│           ├── color-rules.ts                 # C. 색상, 총 잉크량(TAC), 4도 검정, 극세선, RGB 규칙 5종
│           ├── color-rules.test.ts            # C 카테고리 단위 테스트
│           ├── page-layout-rules.ts           # D. 도련(Bleed), 안전여백, 대지이탈, 숨김/잠금, 신문 단 그리드 규칙 5종
│           ├── document-reference-rules.ts    # E. 스타일/마스터 참조 무결성, 페이지 규격 혼재, 페이지 번호 이상 규칙 4종
│           └── page-and-reference-rules.test.ts # D·E 카테고리 단위 테스트
└── components/
    └── pane/
        ├── preflight-pane.tsx                 # 프리플라이트 사이드바 패널 UI
        └── preflight-pane.test.tsx            # 패널 렌더링·프로파일 전환·필터·클릭 점프 단위 테스트
```

### 4.2 코어 타입 정의 (`packages/layout-editor/src/lib/preflight/preflight-types.ts`)

```ts
import type {
  AbsRect,
  CMYKColorSet,
  CrossPageResolution,
  DocumentData,
  DocumentEngine,
  FrameData,
  FrameEngine,
  ImageEngine,
  NamedStyleDefinition,
  PageData,
  PageEngine,
  RowGutters,
  RowPageEntry,
  TableCellEngine,
  TableEngine,
  TextFrameEngine,
} from 'layout-element/react';

/** 프리플라이트 심각도 */
export type PreflightSeverity = 'error' | 'warning' | 'info';

/** 프리플라이트 프로파일 식별자 */
export type PreflightProfileId = 'newspaper' | 'dtp' | 'web';

/** 프리플라이트 규칙 카테고리 */
export type PreflightRuleCategory =
  | 'text'
  | 'image'
  | 'color'
  | 'page-layout'
  | 'document-reference';

/** 기본 제공 28개 규칙 식별자 + 확장 가능한 커스텀 규칙 문자열(`string & {}`) */
export type BuiltinPreflightRuleId =
  // A. Text & Typography (8)
  | 'text-overset'
  | 'text-clipped-pages-mode'
  | 'text-clipped-spreads-mode'
  | 'text-missing-font'
  | 'text-faux-bold-italic'
  | 'text-small-font-size'
  | 'text-unresolved-variable'
  | 'text-empty-frame'
  // B. Images & Objects (6)
  | 'image-missing-source'
  | 'image-low-effective-dpi'
  | 'image-aspect-ratio-distortion'
  | 'image-extreme-upscaling'
  | 'frame-empty-container'
  | 'table-cell-issue'
  // C. Color & Ink (5)
  | 'color-missing-swatch'
  | 'color-high-tac'
  | 'color-rich-black-small-text'
  | 'color-hairline-stroke'
  | 'color-rgb-direct-value'
  // D. Page, Bleed & Layout (5)
  | 'layout-insufficient-bleed'
  | 'layout-safe-margin-violation'
  | 'layout-pasteboard-object'
  | 'layout-hidden-or-locked-unfinished'
  | 'layout-newspaper-column-grid-mismatch'
  // E. Document & References (4)
  | 'ref-dangling-style'
  | 'ref-dangling-master'
  | 'doc-mixed-page-sizes'
  | 'doc-page-number-anomaly';

export type PreflightRuleId = BuiltinPreflightRuleId | (string & {});

/** 프로파일별 수치 임계값 설정 */
export type PreflightThresholds = {
  /** 경고 기준 최소 유효 이미지 해상도 (DPI) — 신문 150, DTP 300, 웹 72 */
  minEffectiveDpi: number;
  /** 오류(Error)로 격상할 치명적 최소 유효 이미지 해상도 (DPI) — 신문 72, DTP 100, 웹 36 */
  criticalEffectiveDpi: number;
  /** 이미지 가로/세로 배율 불일치 허용 한계 (%) — 기본 5% */
  maxAspectDistortionPct: number;
  /** 이미지 최대 확대 배율 경고 한계 (%) — 기본 200% */
  maxImageScalePct: number;
  /** 총 잉크량(TAC, C+M+Y+K %) 경고 한계 — 신문 240%, DTP 300% */
  maxTacPct: number;
  /** 4도 검정(Rich Black) 경고 대상 최대 글자 크기 (mm) — 기본 12pt ≈ 4.233mm */
  richBlackMaxFontSizeMm: number;
  /** 최소 글자 크기 경고 기준 (mm) — 신문 6pt(2.117mm), DTP 5pt(1.764mm), 웹 4pt(1.411mm) */
  minFontSizeMm: number;
  /** 최소 선 두께(Hairline) 경고 기준 (mm) — 신문 0.1mm, DTP 0.088mm(0.25pt) */
  minStrokeWidthMm: number;
  /** 페이지 재단선(TrimBox) 안쪽 최소 안전 여백 (mm) — 기본 3mm */
  minSafeMarginMm: number;
  /** 재단선에 근접한 객체가 도련(Bleed) 의도를 가진 것으로 판정하는 근접 허용 폭 (mm) — 기본 1.5mm */
  bleedEdgeProximityMm: number;
  /** 재단선(TrimBox) 클리핑 판정 부동소수점 허용 오차 (mm) — 기본 0.05mm */
  trimClipEpsilonMm: number;
  /** 신문 단 경계 정렬 허용 오차 (mm) — 기본 0.5mm */
  columnGridSnapToleranceMm: number;
};

/** 프리플라이트 프로파일 정의 */
export type PreflightProfileConfig = {
  id: PreflightProfileId;
  label: string;
  description: string;
  thresholds: PreflightThresholds;
  /** 이 프로파일에서 기본 활성화되는 규칙 ID 집합 (미지정 시 rule.profiles에 id가 포함된 모든 규칙) */
  enabledRuleIds?: ReadonlySet<PreflightRuleId>;
};

/** 검출된 개별 프리플라이트 이슈 */
export type PreflightIssue = {
  /** 이슈 고유 식별자 (결정론적 키: `${ruleId}:${pageId ?? 'doc'}:${frameId ?? 'page'}:${subKey ?? '0'}`) */
  id: string;
  /** 발생 규칙 ID */
  ruleId: PreflightRuleId;
  /** 규칙 카테고리 */
  category: PreflightRuleCategory;
  /** 심각도 */
  severity: PreflightSeverity;
  /** 사용자 표시용 요약 제목 (예: "텍스트 넘침 (14자)") */
  title: string;
  /** 상세 설명 및 해결 가이드 (예: "프레임 크기를 늘리거나 다음 프레임으로 스레드를 연결하세요.") */
  message: string;
  /** 소속 페이지 ID (문서 전역 이슈면 null) */
  pageId: string | null;
  /** 유효 페이지 번호 (1-based, 문서 전역 이슈면 null) */
  pageNumber: number | null;
  /** 문제 발생 프레임 또는 셀 내부 프레임 ID (페이지/문서 이슈면 null) */
  frameId: string | null;
  /** 캔버스에서 `editManager.selectLayoutExclusive`로 즉시 선택 가능한 상위 프레임 ID */
  selectableFrameId: string | null;
  /** 리프 콘텐츠(text-frame / image / table) ID (있을 때만) */
  contentId?: string;
  /** 프레임/객체 표시 라벨 (예: "텍스트 ( 기사 본문... )", "화상", "표 ( 셀 B2 )") */
  targetLabel?: string;
  /** 규칙별 구조화 메타데이터 (수치, 잘린 텍스트 샘플, 누락 폰트명 등) */
  details?: Record<string, string | number | boolean>;
};

/** 페이지 내 재귀 순회된 프레임 엔트리 (중첩 그룹 프레임·표 셀 내부 프레임 포함) */
export type PreflightFrameEntry = {
  /** 소속 페이지 인덱스 (0-based) */
  pageIndex: number;
  /** 소속 페이지 ID */
  pageId: string;
  /** 유효 페이지 번호 (1-based) */
  pageNumber: number;
  /** 소속 페이지 데이터 */
  pageData: PageData;
  /** 소속 페이지 엔진 */
  pageEngine: PageEngine;
  /** 대상 프레임 데이터 */
  frameData: FrameData;
  /** 대상 프레임 엔진 */
  frameEngine: FrameEngine;
  /** 캔버스에서 직접 선택 가능한 최상위(또는 직계 선택 가능) 프레임 ID */
  selectableFrameId: string;
  /** 표 셀 내부 프레임인 경우 소유 테이블 프레임 엔진 및 셀 라벨 */
  tableContext?: {
    tableFrameId: string;
    tableEngine: TableEngine;
    cellEngine: TableCellEngine;
    cellLabel: string;
  };
  /** 부모 프레임이 하나라도 `visible: false`이면 false */
  effectivelyVisible: boolean;
  /** 마스터 페이지에서 런타임 투영된 프레임 여부 (`isMasterProjected`) */
  isMasterProjected: boolean;
  /** 걸침 프레임(`crossPage`)인 경우 해석 결과 */
  crossPageResolution: CrossPageResolution | null;
};

/** 페이지별 기하·행 컨텍스트 */
export type PreflightPageEntry = {
  pageIndex: number;
  pageId: string;
  pageNumber: number;
  sectionName: string;
  pageData: PageData;
  pageEngine: PageEngine;
  /** 스프레드 행 엔트리 */
  rowEntry: RowPageEntry | null;
  /** 같은 스프레드 행의 모든 페이지 엔트리 (pos 오름차순) */
  rowPeers: readonly RowPageEntry[];
  /** 뷰 거터 활성 시 행의 거터 정보 */
  rowGutters: RowGutters | null;
  /** 스프레드 내 접힘(내부) 변 방향 ('left' | 'right') */
  innerEdges: readonly ('left' | 'right')[];
  /** 유효 도련 4면 (mm) */
  effectiveBleed: { top: number; right: number; bottom: number; left: number };
};

/** 각 규칙의 `evaluate(ctx)`에 주입되는 단일 불변 평가 컨텍스트 */
export type PreflightEvaluationContext = {
  /** 검사 대상 문서 데이터 (정규화 완료) */
  documentData: DocumentData;
  /** 레이아웃이 완료된 문서 엔진 */
  documentEngine: DocumentEngine;
  /** 활성 프로파일 설정 */
  profile: PreflightProfileConfig;
  /** 활성 수치 임계값 (`profile.thresholds` + 호출자 오버라이드 병합본) */
  thresholds: PreflightThresholds;
  /** 등록된 폰트 패밀리명 집합 (`FontLoader` + `EditorResourceRegistry` 병합) */
  registeredFontFamilies: ReadonlySet<string>;
  /** 등록된 CMYK 색상 맵 (`documentData.colors` + 호스트 색상 병합) */
  registeredColors: CMYKColorSet;
  /** 로드 실패한 이미지 URL 집합 (선택 주입) */
  failedImageUrls: ReadonlySet<string>;
  /** 문서 내 전체 페이지 컨텍스트 배열 (문서 배열 순서) */
  pages: readonly PreflightPageEntry[];
  /** 문서 내 전체 프레임 엔트리 배열 (중첩 프레임·표 셀 프레임·마스터 투영 프레임 포함) */
  frames: readonly PreflightFrameEntry[];
};

/** 플러그형 프리플라이트 규칙 정의 인터페이스 */
export type PreflightRuleDefinition = {
  /** 규칙 고유 ID */
  id: PreflightRuleId;
  /** 규칙 카테고리 */
  category: PreflightRuleCategory;
  /** 규칙 이름 (UI 표시용) */
  title: string;
  /** 규칙 설명 */
  description: string;
  /** 기본 심각도 */
  defaultSeverity: PreflightSeverity;
  /** 이 규칙이 기본 활성화되는 프로파일 목록 */
  profiles: readonly PreflightProfileId[];
  /** 규칙 평가 순수 함수 — 조건 위반 시 PreflightIssue 배열 반환 */
  evaluate: (ctx: PreflightEvaluationContext) => PreflightIssue[];
};

/** 프리플라이트 실행 옵션 */
export type RunPreflightOptions = {
  /** 사용할 프로파일 ID (기본값: `'dtp'`) */
  profileId?: PreflightProfileId;
  /** 임계값 부분 오버라이드 */
  thresholds?: Partial<PreflightThresholds>;
  /** 커스텀 규칙 목록 (미지정 시 `DEFAULT_PREFLIGHT_RULES` 28종 사용) */
  rules?: readonly PreflightRuleDefinition[];
  /** 기본 규칙에 추가로 합류시킬 규칙 목록 */
  additionalRules?: readonly PreflightRuleDefinition[];
  /** 강제 비활성화할 규칙 ID 목록 */
  disabledRuleIds?: Iterable<PreflightRuleId>;
  /** 강제 활성화할 규칙 ID 목록 (프로파일 기본값 무시) */
  enabledRuleIds?: Iterable<PreflightRuleId>;
  /** 라이브 에디터의 `LayoutDocumentElement.engine` (제공 시 재구축 비용 절감) */
  liveDocumentEngine?: DocumentEngine | null;
  /** 등록된 폰트 패밀리 목록 (미제공 시 빈 집합 또는 FontLoader에서 자동 추출) */
  registeredFontFamilies?: Iterable<string>;
  /** 등록된 CMYK 색상 맵 (미제공 시 `documentData.colors ?? {}`) */
  registeredColors?: CMYKColorSet;
  /** 로드 실패한 이미지 URL 목록 */
  failedImageUrls?: Iterable<string>;
};

/** 프리플라이트 실행 결과 리포트 */
export type PreflightReport = {
  /** 실행된 프로파일 ID */
  profileId: PreflightProfileId;
  /** 실행 시각 (epoch ms) */
  timestamp: number;
  /** 실행된 규칙 수 */
  evaluatedRuleCount: number;
  /** 전체 검출 이슈 목록 (심각도 error → warning → info, 페이지 번호 오름차순 정렬) */
  issues: PreflightIssue[];
  /** 심각도별 집계 카운트 */
  counts: {
    error: number;
    warning: number;
    info: number;
    total: number;
  };
  /** 오류가 0건이면 true */
  passed: boolean;
};
```

---

## 5. 기하학·조판·색상 수학 명세 (Mathematical Specification — 근사 금지)

구현 에이전트는 다음 수식을 정확히 구현해야 한다.

### 5.1 글자(`DrawCommand`)의 지면 절대 `S` 공간 → 회전 반영 `P` 공간 변환

`TextFrameEngine.drawList.chars`의 각 원소 `cmd`는 다음 필드를 가진다([`paragraph-canvas.ts`](../packages/layout-element/src/engine/paragraph-canvas.ts)):
- `cmd.lineLeftMm`: 프레임 콘텐츠 영역 좌상단 기준 컬럼+파트 좌측 오프셋 (`mm`)
- `cmd.charOffsetMm`: 파트 내부 글자 좌측 오프셋 (`mm`, 걸침표 돌출 포함)
- `cmd.lineTopMm`: 프레임 콘텐츠 영역 좌상단 기준 라인 상단 오프셋 (`mm`, 수직 정렬 `alignOffsetMm` + 누적 라인 높이 + `spaceBefore` 포함)
- `cmd.widthMm`: 글자 소비 폭 (`swidth`, `mm`)
- `cmd.fontSizeMm`: 글자 폰트 크기 (`mm`)
- `cmd.lineMaxFontSizeMm`: 해당 라인의 최대 폰트 크기 (`mm`)

소유 프레임 `frameEngine: FrameEngine`의 콘텐츠 영역 절대 사각형을 `contentRect = frameEngine.contentAbsRect` (`{ absLeft, absTop, absWidth, absHeight }`)라 할 때:

1. **스켈레톤 지면 공간(`S`)에서의 글자 사각형 `charSRect: AbsRect`**:
   ```ts
   const verticalOffsetMm = cmd.lineMaxFontSizeMm - cmd.fontSizeMm;
   const charSRect: AbsRect = {
     absLeft: contentRect.absLeft + cmd.lineLeftMm + cmd.charOffsetMm,
     absTop: contentRect.absTop + cmd.lineTopMm + verticalOffsetMm,
     absWidth: cmd.widthMm,
     absHeight: cmd.fontSizeMm,
   };
   ```
2. **회전 반영 최종 지면 공간(`P`)에서의 글자 쿼드 AABB `charPAabb: AbsRect`**:
   ```ts
   const transformS = frameEngine.absTransformS;
   const charPAabb: AbsRect = isTranslationOnly(transformS)
     ? charSRect
     : rotatedAabb(transformS, charSRect);
   const charMinX = charPAabb.absLeft;
   const charMinY = charPAabb.absTop;
   const charMaxX = charPAabb.absLeft + charPAabb.absWidth;
   const charMaxY = charPAabb.absTop + charPAabb.absHeight;
   ```
   > **수학적 완전성 증명:** `TrimBox`는 축정렬 사각형(Axis-Aligned Rectangle)이므로, 회전된 글자 볼록 사각형(4개 꼭짓점)이 축정렬 `TrimBox` 내부에 완전히 포함될 필요충분조건은 4개 꼭짓점의 최솟값/최댓값(`rotatedAabb`)이 `TrimBox` 내부에 포함되는 것과 100% 동치다.

### 5.2 `pages` 출력 모드(`outputMode !== 'spreads'`)의 면별 `TrimBox` 및 잘림 판정 수식

소유 면(`ownerPageIndex`, `ownerEntry`)을 기준으로:

1. **비걸침 프레임(`frameEntry.crossPageResolution === null`)**:
   - `pages` 출력 모드에서 비걸침 프레임은 오직 소유 면의 PDF 페이지에만 렌더링되며, 소유 면의 `TrimBox`로 재단된다.
   - 후보 `TrimBox`는 단일 사각형:
     ```ts
     const ownerTrimBox = {
       pageNumber: ownerPageNumber,
       left: 0,
       top: 0,
       right: ownerPageData.width,
       bottom: ownerPageData.height,
     };
     ```
2. **걸침 스팬 프레임(`frameEntry.crossPageResolution !== null`)**:
   - `resolution = frameEntry.crossPageResolution`에 대해 관여 면들의 소유 면 기준 오프셋 배열 `resolution.offsets`와 페이지 인덱스 배열 `resolution.pageIndices`가 이미 `resolveCrossPage(docMeta, pages, ownerPageIndex, frameData, true, rowGutters ?? undefined)`에 의해 계산되어 있다!
   - 주의: 라이브 `DocumentEngine`이 `viewGutterEnabled === true`이면 `resolveCrossPage`에도 동일한 `rowGutters`를 전달하고, `viewGutterEnabled === false`이면 `undefined`를 전달해야 `frameEngine.crossPageSpan.renderRect`의 좌표계와 `TrimBox_k`의 좌표계가 1:1로 일치한다.
   - 관여하는 각 면 `j = 0 .. resolution.pageIndices.length - 1` (`pageIdx = resolution.pageIndices[j]`, `targetPage = pages[pageIdx]`, `offsetX = resolution.offsets[j]`)의 소유 면 기준 `TrimBox_j`는:
     ```ts
     const trimBoxJ = {
       pageNumber: resolution.pageNumbers[j]!,
       left: offsetX,
       top: 0,
       right: offsetX + targetPage.width,
       bottom: targetPage.height,
     };
     ```
3. **단일 글자의 안전(미잘림) 필요충분조건**:
   - 허용 오차 `eps = thresholds.trimClipEpsilonMm` (기본 `0.05 mm`)에 대해, 후보 `trimBoxes` 중 다음을 만족하는 `box`가 **적어도 하나 존재**하면 안전하다:
     ```ts
     const isContainedIn = (box: TrimBoxRect): boolean =>
       charMinX >= box.left - eps &&
       charMaxX <= box.right + eps &&
       charMinY >= box.top - eps &&
       charMaxY <= box.bottom + eps;
     ```
   - **어느 단일 `box`에도 포함되지 않으면(`!trimBoxes.some(isContainedIn)`) 해당 글자는 재단 시 잘려나간다!**
   - 잘림 원인 세부 분류:
     - `firstLeft = trimBoxes[0].left`, `lastRight = trimBoxes[trimBoxes.length - 1].right`, `maxBottom = Math.max(...trimBoxes.map(b => b.bottom))`이라 할 때:
     - 만약 `trimBoxes.length > 1`이고 `charMinX >= firstLeft - eps && charMaxX <= lastRight + eps && charMinY >= -eps && charMaxY <= maxBottom + eps`인데도 단일 `box`에 포함되지 않았다면, 이 글자는 **인접 면 사이의 재단 경계선(`seam`)에 걸쳤거나 면 간 도련 거터(`pairGutterMm`) 영역 내부에 위치한 글자(`seamClipped`)** 다!
     - 그 외는 **페이지 외곽 재단선(상/하/좌/우 TrimBox 바깥 도련 또는 대지)으로 삐져나간 글자(`outerClipped`)** 다.

### 5.3 `spreads` 출력 모드(`outputMode === 'spreads'`)의 스프레드 외곽 `TrimBox` 판정 수식

`outputMode === 'spreads'`에서는 같은 스프레드 행(`rowPeers`)에 속한 면들이 내부 재단 없이 하나의 연속된 시트로 출력된다([`extract-post-data.ts`](../apps/pdf-gen/src/document-pdf/extract-post-data.ts) `createSpreadStream`).
- 소유 면의 행 엔트리를 `ownerRowEntry`, 같은 행의 첫 슬롯을 `firstPeer = rowPeers[0]`, 마지막 슬롯을 `lastPeer = rowPeers[rowPeers.length - 1]`이라 할 때, 소유 면 로컬 좌표계에서 스프레드 전체의 외곽 `SpreadTrimBox`는:
  ```ts
  const spreadTrimLeft = firstPeer.leftMm - ownerRowEntry.leftMm; // <= 0
  const spreadTrimRight = (lastPeer.leftMm - ownerRowEntry.leftMm) + lastPeer.widthMm;
  const spreadTrimTop = 0;
  const spreadTrimBottom = Math.max(...rowPeers.map((peer) => peer.heightMm));
  ```
- 스프레드 내부 면 간 경계(`seamX`)를 가로지르는 글자는 `spreads` 모드에서 정상 출력되므로 허용하고, **`SpreadTrimBox` 외곽 4변을 벗어나는 글자**(`charMinX < spreadTrimLeft - eps || charMaxX > spreadTrimRight + eps || charMinY < spreadTrimTop - eps || charMaxY > spreadTrimBottom + eps`)만 검출한다.

### 5.4 이미지 유효 출력 해상도(Effective DPI) 및 배율 수식

`ImageData`에서 `originalWidth`, `originalHeight`는 Place Gun 등록 시 `px / dpi * 25.4`로 계산된 원본 mm 크기이며([`image.type.ts`](../packages/layout-element/src/types/layout/image.type.ts) L133–147), 실제 화면/PDF 출력 크기는 `display = imageEngine.displayRect` (`{ absWidth, absHeight }`, 단위 `mm`)다.
- 기본 메타 DPI: `baseDpi = imageData.dpi > 0 ? imageData.dpi : 300`
- 원본 픽셀 수:
  `pxW = (imageData.originalWidth * baseDpi) / 25.4`
  `pxH = (imageData.originalHeight * baseDpi) / 25.4`
- 출력 인치(inch) 크기:
  `inchW = display.absWidth / 25.4`
  `inchH = display.absHeight / 25.4`
- 따라서 가로/세로 출력 배율(`scaleX`, `scaleY`) 및 유효 출력 DPI(`effectiveDpiX`, `effectiveDpiY`, `effectiveDpi`)는 `25.4`가 약분되어 다음과 같이 정확히 계산된다:
  ```ts
  const scaleX = display.absWidth / origW;
  const scaleY = display.absHeight / origH;
  const effectiveDpiX = baseDpi / scaleX; // = baseDpi * (origW / display.absWidth)
  const effectiveDpiY = baseDpi / scaleY; // = baseDpi * (origH / display.absHeight)
  const effectiveDpi = Math.min(effectiveDpiX, effectiveDpiY);
  const aspectDistortionPct = (Math.abs(scaleX - scaleY) / Math.max(scaleX, scaleY)) * 100;
  const maxScalePct = Math.max(scaleX, scaleY) * 100;
  ```
- 만약 레거시 데이터에 `originalWidth` 또는 `originalHeight`가 없으면 `scaleX = 1, scaleY = 1, effectiveDpi = baseDpi`로 폴백한다.

### 5.5 CMYK 총 잉크량(TAC) 및 4도 검정(Rich Black) 수식

`CMYKColor`의 각 채널 `c, m, y, k`는 `0..255` 정수 범위다([`color.type.ts`](../packages/layout-element/src/types/style/color.type.ts) L13–26).
- 각 채널의 백분율(%):
  `cPct = (c / 255) * 100`, `mPct = (m / 255) * 100`, `yPct = (y / 255) * 100`, `kPct = (k / 255) * 100`
- **총 잉크량 (`tacPct`)**:
  ```ts
  const tacPct = ((c + m + y + k) / 255) * 100;
  ```
- **4도 검정 / 다중 채널 암색 (`isRichBlack`)**:
  단색 K 전용 검정(`c === 0 && m === 0 && y === 0`)이 아니면서 어두운 검정 계열을 형성하는 경우:
  ```ts
  const cmySum = c + m + y;
  const isRichBlack =
    (k >= 178 && cmySum >= 26) || // K >= 70% 이면서 CMY 합계 >= 10%
    (c >= 178 && m >= 178 && y >= 178); // C, M, Y 모두 >= 70% (Registration/3도 검정 포함)
  ```

---

## 6. 28개 프리플라이트 규칙(Rule) 전수 상세 명세

### 6.1 카테고리 A: 텍스트 및 조판 (`rules/text-rules.ts` — 8개 규칙)

| # | Rule ID | 규칙명 (`title`) | 기본 심각도 | 활성 프로파일 | 정밀 검출 로직 |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 1 | `text-overset` | 텍스트 넘침 (Overset Text) | `error` | `newspaper`, `dtp`, `web` | • 비스레드 문단(`!tfEngine.isThreadtextFrame`): `tfEngine.hasOverflow === true` (`tfEngine.overflow > 0`)이면 해당 프레임에 이슈 생성 (`details: { overflowChars: tfEngine.overflow }`).<br>• 스레드 스토리(`documentData.stories`): 각 스토리의 `textFrameIds` 체인에서 문서에 실제 존재하는 마지막 프레임(tail)의 `TextFrameEngine`을 조회하여 `tailEngine.hasOverflow === true`이면 tail 프레임에 이슈 1건 생성 (`details: { storyId, overflowChars: tailEngine.overflow }`). 중간 체인 프레임에는 중복 생성하지 않는다. |
| 2 | `text-clipped-pages-mode` | `pages` 출력 모드 잘림 영역 텍스트 | `error` | `newspaper`, `dtp`, `web` | • `(documentData.outputMode ?? 'pages') === 'pages'`일 때만 동작.<br>• 모든 가시(`effectivelyVisible`) 텍스트 프레임의 `tfEngine.drawList.chars`를 순회해 §5.1·§5.2 수식으로 `charPAabb`가 후보 `TrimBox` 중 하나에 완전히 포함되는지 검사.<br>• 미포함 글자가 1개 이상이면 프레임당 이슈 1건 생성. `seamClippedCount`(면 간 경계/도련 거터 잘림)와 `outerClippedCount`(외곽 재단선 잘림) 및 잘린 처음 12글자 샘플(`clippedSample`)을 메시지와 `details`에 기록. |
| 3 | `text-clipped-spreads-mode` | `spreads` 출력 모드 외곽 잘림 텍스트 | `error` | `newspaper`, `dtp`, `web` | • `documentData.outputMode === 'spreads'`일 때만 동작.<br>• 모든 가시 텍스트 프레임의 `tfEngine.drawList.chars`를 순회해 §5.3 수식으로 스프레드 행 전체 외곽 `SpreadTrimBox`를 벗어나는 글자 검출. 내부 면 간 접힘 경계 통과는 정상으로 허용. |
| 4 | `text-missing-font` | 미등록 글꼴 사용 | `error` | `newspaper`, `dtp`, `web` | • `ctx.registeredFontFamilies.size > 0`일 때 동작.<br>• 프레임·문단(`tfEngine.effectiveTextStyle.fontFamily`), 문단 블록(`paragraphs[].textStyle?.fontFamily` 및 `styleName` 해석 폰트), 인라인 런(`content[].style?.fontFamily` 및 `characterStyleName` 해석 폰트)에서 참조된 모든 `fontFamily` 중 `ctx.registeredFontFamilies`에 없는 글꼴 이름을 수집해 프레임별 이슈 생성. |
| 5 | `text-faux-bold-italic` | 합성(Faux) 굵게/기울임꼴 사용 | `warning` | `newspaper`, `dtp` | • 비어 있지 않은(`tfEngine.plainText.trim().length > 0`) 가시 텍스트 프레임에서 `drawList.chars`의 유효 `fontWeight > 400` 또는 `fontStyle === 'italic'`이 사용된 경우 검출(`details: { fauxBold: boolean, fauxItalic: boolean }`). |
| 6 | `text-small-font-size` | 극소 글자 크기 | `warning` | `newspaper`, `dtp`, `web` | • 가시 텍스트 프레임의 `tfEngine.drawList.chars`에서 최소 글자 크기 `minCharFontSizeMm = Math.min(...chars.map(c => c.fontSizeMm))` 산출.<br>• `minCharFontSizeMm < ctx.thresholds.minFontSizeMm - 1e-4`이면 경고 생성 (pt 및 mm 환산값 표시). |
| 7 | `text-unresolved-variable` | 미치환·빈 동적 텍스트 변수 | `warning` | `newspaper`, `dtp`, `web` | • 가시 텍스트 프레임의 원본 문자열과 `tfEngine.plainText`를 검사:<br>  1) `\{\{\s*([^}]+?)\s*\}\}` 패턴 중 지원 변수(`pageNumber`, `pageCount`, `sectionName`)가 아닌 알 수 없는 변수 토큰이 남아 있는 경우,<br>  2) 원본에 `{{sectionName}}` 변수가 포함되어 있는데 해당 페이지의 유효 섹션명(`pageEntry.sectionName.trim()`)이 빈 문자열(`""`)이어서 빈 값으로 출력되는 경우 경고 생성. |
| 8 | `text-empty-frame` | 빈 텍스트 프레임 | `info` | `newspaper`, `dtp`, `web` | • 가시 텍스트 프레임(`frameData.children`이 `type: 'text-frame'` 또는 `'text'`)의 `tfEngine.plainText.trim().length === 0`이고, 비어 있지 않은 스레드 스토리의 일부도 아니며 배경색/테두리도 없는 경우 정보 이슈 생성. |

### 6.2 카테고리 B: 이미지 및 그래픽 (`rules/image-rules.ts` — 6개 규칙)

| # | Rule ID | 규칙명 (`title`) | 기본 심각도 | 활성 프로파일 | 정밀 검출 로직 |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 9 | `image-missing-source` | 이미지 소스 누락 또는 로드 실패 | `error` | `newspaper`, `dtp`, `web` | • 가시 이미지 프레임(`frameEngine.contentElement instanceof ImageEngine`)에서:<br>  1) `!imageData.url || imageData.url.trim().length === 0`,<br>  2) `ctx.failedImageUrls.has(imageData.url)`,<br>  3) `(imageData.originalWidth !== undefined && imageData.originalWidth <= 0) || (imageData.originalHeight !== undefined && imageData.originalHeight <= 0)`<br>  중 하나에 해당하면 오류 생성. |
| 10 | `image-low-effective-dpi` | 이미지 유효 해상도(DPI) 미달 | `warning` / `error` | `newspaper`, `dtp`, `web` | • 소스가 유효한 가시 이미지 프레임에 대해 §5.4 수식으로 `effectiveDpi` 계산.<br>• `effectiveDpi < ctx.thresholds.criticalEffectiveDpi`이면 `severity: 'error'`, `effectiveDpi < ctx.thresholds.minEffectiveDpi`이면 `severity: 'warning'` 이슈 생성 (`details: { effectiveDpi: Math.round(effectiveDpi), minRequiredDpi: ctx.thresholds.minEffectiveDpi }`). |
| 11 | `image-aspect-ratio-distortion` | 이미지 가로·세로 비율 왜곡 | `warning` | `newspaper`, `dtp`, `web` | • `originalWidth > 0 && originalHeight > 0`인 가시 이미지에서 §5.4의 `aspectDistortionPct > ctx.thresholds.maxAspectDistortionPct` (기본 `5%`)이면 경고 생성 (`details: { scaleXPct: Math.round(scaleX * 100), scaleYPct: Math.round(scaleY * 100), distortionPct: Math.round(aspectDistortionPct * 10) / 10 }`). |
| 12 | `image-extreme-upscaling` | 이미지 과도한 확대 배치 | `warning` | `newspaper`, `dtp`, `web` | • `originalWidth > 0 && originalHeight > 0`인 가시 이미지에서 §5.4의 `maxScalePct > ctx.thresholds.maxImageScalePct` (기본 `200%`)이면 경고 생성 (`details: { maxScalePct: Math.round(maxScalePct) }`). |
| 13 | `frame-empty-container` | 빈 컨테이너 프레임 | `info` | `newspaper`, `dtp`, `web` | • 가시 프레임(`effectivelyVisible`) 중 `children`이 `undefined`이거나 빈 배열(`[]`)이고, `backgroundColor`가 없으며, 4변 유효 테두리 두께(`borderWidth`, `borderTopWidth`, `borderRightWidth`, `borderBottomWidth`, `borderLeftWidth`)가 모두 `<= 0`인 완전 빈 프레임 검출. |
| 14 | `table-cell-issue` | 표(Table) 셀 텍스트 넘침 또는 비정상 크기 | `warning` | `newspaper`, `dtp`, `web` | • 가시 테이블(`frameEngine.contentElement instanceof TableEngine`)에서:<br>  1) 행 높이 `row.height <= 0` 또는 셀 크기 `cellEngine.width <= 0 || cellEngine.height <= 0`인 비정상 셀,<br>  2) 셀 내부 `TextFrameEngine` 중 `hasOverflow === true` (`overflow > 0`)인 셀을 검출하여 셀 라벨(`cellEngine.cellLabel`, 예: `"B2"`)과 함께 경고 생성 (`selectableFrameId`는 소유 테이블 프레임 ID). |

### 6.3 카테고리 C: 색상 및 잉크 (`rules/color-rules.ts` — 5개 규칙)

| # | Rule ID | 규칙명 (`title`) | 기본 심각도 | 활성 프로파일 | 정밀 검출 로직 |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 15 | `color-missing-swatch` | 미등록 색상 키 참조 | `error` | `newspaper`, `dtp`, `web` | • 가시 프레임·텍스트·표에서 사용된 모든 색상 문자열(`backgroundColor`, `borderColor`, `border*Color`, 텍스트/인라인 `color`, `underlineColor`, `breaklineColor`, `outlineColor`, 표 보더/셀/대각선 색상) 검사.<br>• 예약 금지어 `'default'`를 사용했거나, 직접 CSS 색상(`#...`, `rgb(...)`, `hsl(...)`)이 아니면서 `Object.prototype.hasOwnProperty.call(ctx.registeredColors, colorName)`가 `false`(단, `Object.keys(ctx.registeredColors).length > 0`일 때)이면 오류 생성. |
| 16 | `color-high-tac` | 총 잉크량(TAC) 한계 초과 | `warning` | `newspaper`, `dtp` | • 프레임·텍스트·표에서 실제 참조된 등록 CMYK 색상 `{ c, m, y, k }`에 대해 §5.5의 `tacPct = ((c + m + y + k) / 255) * 100` 계산.<br>• `tacPct > ctx.thresholds.maxTacPct + 1e-4`이면 해당 프레임에 경고 생성 (`details: { colorName, tacPct: Math.round(tacPct), maxTacPct: ctx.thresholds.maxTacPct }`). |
| 17 | `color-rich-black-small-text` | 소형 텍스트 4도 검정(Rich Black) 사용 | `warning` | `newspaper`, `dtp` | • 가시 텍스트 프레임의 `tfEngine.drawList.chars`를 순회하며 각 글자의 유효 `fontSizeMm`과 색상 이름(`inlineStyle?.color ?? textStyle?.color ?? inheritStyle?.color`) 조회.<br>• `fontSizeMm <= ctx.thresholds.richBlackMaxFontSizeMm + 1e-4`인 글자에 사용된 등록 CMYK 색상이 §5.5의 `isRichBlack === true`이면 프레임당 경고 1건 생성. |
| 18 | `color-hairline-stroke` | 극세선(Hairline) 테두리 사용 | `warning` | `newspaper`, `dtp` | • 가시 프레임의 4변 유효 테두리(스타일이 `'none'`이 아니고 `0 < width < ctx.thresholds.minStrokeWidthMm - 1e-5`) 또는 가시 표(`TableData`)의 `borders.h`/`borders.v`/셀 `diagonals` 중 `0 < width < ctx.thresholds.minStrokeWidthMm - 1e-5`인 선분이 존재하면 경고 생성 (`details: { minFoundWidthMm, minRequiredWidthMm }`). |
| 19 | `color-rgb-direct-value` | 비인쇄 RGB/HEX 직접 색상값 사용 | `warning` | `newspaper`, `dtp` | • 프레임·텍스트·표의 색상 필드에 CMYK 스와치 키가 아닌 직접 CSS 색상 리터럴(`/^(#[0-9a-fA-F]{3,8}|rgba?\s*\(|hsla?\s*\()/i`)이 지정되어 있으면 경고 생성. |

### 6.4 카테고리 D: 페이지 · 재단 여백(Bleed) · 레이아웃 (`rules/page-layout-rules.ts` — 5개 규칙)

| # | Rule ID | 규칙명 (`title`) | 기본 심각도 | 활성 프로파일 | 정밀 검출 로직 |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 20 | `layout-insufficient-bleed` | 도련(Bleed) 연장 미달 | `warning` | `dtp` | • 각 면의 유효 도련 `bleed = pageEntry.effectiveBleed` 중 `bleed.{side} > 0`인 변에 대해 검사.<br>• 배경색(`backgroundColor`) 또는 이미지(`ImageEngine`)를 가진 가시 최상위 프레임의 P-공간 AABB `rect = frameEngine.rotatedAabbOf()`가 재단선(Trim 경계 `0` 또는 `width`/`height`)으로부터 안쪽/바깥쪽 `bleedEdgeProximityMm`(`1.5 mm`) 이내에 닿아 있으면서(즉 전면 재단 배경/화상 의도), 실제 도련 끝단(`-bleed.left`, `-bleed.top`, `page.width + bleed.right`, `page.height + bleed.bottom`)까지 연장되지 않은 변(오차 `0.1 mm`)을 검출하여 경고 생성. |
| 21 | `layout-safe-margin-violation` | 안전 여백(Safe Margin) 텍스트 침범 | `warning` | `dtp` | • 헤더 역할(`frameData.role === 'header'`) 및 마스터 투영 프레임(`isMasterProjected`)을 제외한 가시 본문 텍스트 프레임에서 검사.<br>• 각 변의 안전선: `safeTop = Math.max(page.paddingTop ?? 0, thresholds.minSafeMarginMm)`, `safeBottom = Math.max(page.paddingBottom ?? 0, thresholds.minSafeMarginMm)`, `safeLeft = pageEntry.innerEdges.includes('left') ? (page.paddingLeft ?? 0) : Math.max(page.paddingLeft ?? 0, thresholds.minSafeMarginMm)`, `safeRight = pageEntry.innerEdges.includes('right') ? (page.paddingRight ?? 0) : Math.max(page.paddingRight ?? 0, thresholds.minSafeMarginMm)`.<br>• `TrimBox` 내부에 있으면서(`charMinX >= -eps && charMaxX <= page.width + eps && charMinY >= -eps && charMaxY <= page.height + eps` — 이미 Rule 2/3에서 잘림 오류로 잡힌 글자는 이중 보고 제외) 안전 영역(`[safeLeft, safeTop, page.width - safeRight, page.height - safeBottom]`)을 침범한 글자가 있으면 경고 생성. |
| 22 | `layout-pasteboard-object` | 페이지 외곽(대지) 완전 이탈 객체 | `warning` | `newspaper`, `dtp`, `web` | • 가시 최상위 프레임의 `rect = frameEngine.rotatedAabbOf()`가 소속 면(걸침 스팬 프레임은 관여 면들의 합집합)의 `BleedBox`(`[-bleed.left, -bleed.top, maxRight + bleed.right, maxBottom + bleed.bottom]`)와 **교차 면적이 0**(`rect.absLeft + rect.absWidth <= -bleed.left + 1e-3 || rect.absLeft >= maxRight + bleed.right - 1e-3 || rect.absTop + rect.absHeight <= -bleed.top + 1e-3 || rect.absTop >= maxBottom + bleed.bottom - 1e-3`)이면 대지(Pasteboard)에 방치된 객체로 경고 생성. |
| 23 | `layout-hidden-or-locked-unfinished` | 숨김 프레임 또는 잠금된 빈 프레임 | `info` | `newspaper`, `dtp`, `web` | • `frameData.visible === false`인 프레임이거나, `frameData.lock === true && frameData.role !== 'header'`이면서 내용이 비어 있는(빈 컨테이너 또는 빈 텍스트 프레임) 경우 정보 이슈 생성. |
| 24 | `layout-newspaper-column-grid-mismatch` | 신문 단(Column) 그리드 이탈 및 광고·기사 겹침 | `warning` | `newspaper` | • 신문 프로파일에서 각 페이지의 `gc = pageEngine.gridCalculator` 기준으로:<br>  1) `position: 'static'` 프레임의 단 범위가 `frameData.left < 0 || frameData.left + frameData.width > gc.columnCount`이거나 세로 범위가 편집 가능 높이를 초과하는 경우,<br>  2) `position: 'absolute'` 기사/화상 프레임(`role !== 'header' && role !== 'ad'`, 비걸침)의 좌/우 변(`rect.absLeft`, `rect.absLeft + rect.absWidth`)이 어떤 단 경계(`gc.columnCoords[c].x1`, `gc.columnCoords[c].x2`)와도 `thresholds.columnGridSnapToleranceMm`(`0.5 mm`) 이내로 일치하지 않는 경우,<br>  3) 가시 광고 프레임(`role === 'ad'`)과 다른 가시 광고 프레임 또는 `textWrapMode === 'none'` 프레임이 `1 mm²` 이상 겹치는 경우 경고 생성. |

### 6.5 카테고리 E: 문서 무결성 및 참조 (`rules/document-reference-rules.ts` — 4개 규칙)

| # | Rule ID | 규칙명 (`title`) | 기본 심각도 | 활성 프로파일 | 정밀 검출 로직 |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 25 | `ref-dangling-style` | 깨진 문단·문자 스타일 참조 | `error` | `newspaper`, `dtp`, `web` | • `documentData.styles ?? []`에서 문단 스타일 집합(`type !== 'character'`)과 문자 스타일 집합(`type === 'character'`)을 분리 구축.<br>• 1) 스타일 정의 자체의 `basedOn`이 미등록 스타일을 가리키거나 순환 상속(Cycle)을 이루는 경우(문서 레벨 이슈),<br>• 2) 프레임·문단·`paragraphs[]` 블록의 `styleName`이 문단 스타일 집합에 없는 경우,<br>• 3) 인라인 런(`TextInlineData.characterStyleName`)이 문자 스타일 집합에 없는 경우 오류 생성. |
| 26 | `ref-dangling-master` | 깨진 마스터 페이지 참조 | `error` | `newspaper`, `dtp`, `web` | • `documentData.masters ?? []`의 `id` 집합 기준으로:<br>  1) `documentData.defaultMasterId`가 존재하지 않는 마스터 ID인 경우(문서 레벨),<br>  2) 마스터의 `basedOnMasterId`가 존재하지 않거나 순환 상속을 이루는 경우(문서 레벨),<br>  3) 일반 페이지의 `pageData.masterId`가 존재하지 않는 마스터 ID인 경우(페이지 레벨) 오류 생성. |
| 27 | `doc-mixed-page-sizes` | 문서 내 페이지 규격·방향 혼재 | `info` | `dtp` | • 페이지가 2개 이상일 때 기준 규격(`baseWidth = documentData.width || pages[0].width`, `baseHeight = documentData.height || pages[0].height`) 대비 `Math.abs(page.width - baseWidth) > 0.1 || Math.abs(page.height - baseHeight) > 0.1`인 페이지가 존재하면 해당 페이지에 정보 이슈 생성. |
| 28 | `doc-page-number-anomaly` | 페이지 번호 중복 또는 누락(Gap) | `warning` | `dtp` | • 유효 페이지 번호 배열 `effectiveNumbers`에서:<br>  1) 동일한 페이지 번호가 2개 이상의 페이지에 중복 부여된 경우,<br>  2) 연속된 두 페이지 `i - 1`, `i`에서 `effectiveNumbers[i] !== effectiveNumbers[i - 1] + 1`(번호 건너뜀 또는 역전)인 경우 해당 페이지에 경고 생성. |

---

## 7. 작업 단위별 상세 구현 명세 (Work Units)

### WU-1: `packages/layout-editor/src/lib/preflight/` — 코어 타입·프로파일·컨텍스트 빌더·실행기

#### 1. `packages/layout-editor/src/lib/preflight/preflight-profiles.ts`
- Pt → mm 변환 상수 `PT_TO_MM = 25.4 / 72`를 정의한다.
- 3종 기본 프로파일 상수를 export한다:
  - `NEWSPAPER_PREFLIGHT_PROFILE: PreflightProfileConfig`:
    - `id: 'newspaper'`, `label: '신문 출력'`, `description: '윤전 신문 인쇄 기준 (150 DPI, 총 잉크량 240%, 단 그리드 및 기사/광고 검사)'`
    - `thresholds`:
      - `minEffectiveDpi: 150`, `criticalEffectiveDpi: 72`
      - `maxAspectDistortionPct: 5`, `maxImageScalePct: 200`
      - `maxTacPct: 240`, `richBlackMaxFontSizeMm: 12 * PT_TO_MM` (`≈ 4.233`)
      - `minFontSizeMm: 6 * PT_TO_MM` (`≈ 2.117`)
      - `minStrokeWidthMm: 0.1`
      - `minSafeMarginMm: 3`, `bleedEdgeProximityMm: 1.5`, `trimClipEpsilonMm: 0.05`, `columnGridSnapToleranceMm: 0.5`
  - `DTP_PREFLIGHT_PROFILE: PreflightProfileConfig`:
    - `id: 'dtp'`, `label: '일반 DTP (책·잡지·브로셔)'`, `description: '상업 오프셋/디지털 인쇄 기준 (300 DPI, 총 잉크량 300%, 도련·안전 여백·재단 잘림 검사)'`
    - `thresholds`:
      - `minEffectiveDpi: 300`, `criticalEffectiveDpi: 100`
      - `maxAspectDistortionPct: 5`, `maxImageScalePct: 200`
      - `maxTacPct: 300`, `richBlackMaxFontSizeMm: 12 * PT_TO_MM`
      - `minFontSizeMm: 5 * PT_TO_MM` (`≈ 1.764`)
      - `minStrokeWidthMm: 0.25 * PT_TO_MM` (`≈ 0.088`)
      - `minSafeMarginMm: 3`, `bleedEdgeProximityMm: 1.5`, `trimClipEpsilonMm: 0.05`, `columnGridSnapToleranceMm: 0.5`
  - `WEB_PREFLIGHT_PROFILE: PreflightProfileConfig`:
    - `id: 'web'`, `label: '웹 / 디지털'`, `description: '웹 PDF 및 화면 공유 기준 (72 DPI, 텍스트 넘침·잘림·참조 무결성 검사)'`
    - `thresholds`:
      - `minEffectiveDpi: 72`, `criticalEffectiveDpi: 36`
      - `maxAspectDistortionPct: 5`, `maxImageScalePct: 250`
      - `maxTacPct: 400`, `richBlackMaxFontSizeMm: 0`
      - `minFontSizeMm: 4 * PT_TO_MM` (`≈ 1.411`)
      - `minStrokeWidthMm: 0.02`
      - `minSafeMarginMm: 0`, `bleedEdgeProximityMm: 0`, `trimClipEpsilonMm: 0.05`, `columnGridSnapToleranceMm: 0.5`
- `PREFLIGHT_PROFILES: Readonly<Record<PreflightProfileId, PreflightProfileConfig>>` 및 `getPreflightProfile(id?: PreflightProfileId): PreflightProfileConfig` 헬퍼를 export한다.

#### 2. `packages/layout-editor/src/lib/preflight/preflight-context.ts`
- `buildPreflightContext(documentData: DocumentData, options?: RunPreflightOptions): PreflightEvaluationContext`를 구현한다:
  1. `normalizedDoc = normalizeDocumentData(documentData)`
  2. **엔진 확보 (`resolveDocumentEngine`)**:
     - `options?.liveDocumentEngine`이 주어졌고 `!liveDocumentEngine.dirty`이며 `liveDocumentEngine.pageEngines.length === (normalizedDoc.pages ?? []).length`이면 라이브 `DocumentEngine`을 그대로 사용한다 (가상화된 `parked` 페이지의 `PageEngine`도 이미 `adoptPageEngines`로 편입되어 있음).
     - 그 외(단위 테스트, 헤드리스 호출, 페이지 수 불일치, dirty 상태)에는 독립 엔진을 구축한다:
       ```ts
       const fontLoader = FontLoaderEngineImpl.create();
       const colorRegistry = ColorRegistryEngineImpl.create();
       const colors: CMYKColorSet = {
         ...(normalizedDoc.colors ?? {}),
         ...(options?.registeredColors ?? {}),
       };
       if (Object.keys(colors).length > 0) {
         colorRegistry.init(colors);
       }
       const docEngine = DocumentEngine.create(normalizedDoc, fontLoader, colorRegistry);
       docEngine.crossPageSpan = true;
       docEngine.viewGutterEnabled = true;
       const pageEngines = (normalizedDoc.pages ?? []).map((page) => {
         const pe = PageEngine.create(page, fontLoader, colorRegistry);
         pe.docDefaults = {
           ...(normalizedDoc.paragraphStyle !== undefined && { paragraphStyle: normalizedDoc.paragraphStyle }),
           ...(normalizedDoc.textStyle !== undefined && { textStyle: normalizedDoc.textStyle }),
           ...(normalizedDoc.styles !== undefined && { styles: normalizedDoc.styles }),
         };
         pe.layout();
         return pe;
       });
       docEngine.adoptPageEngines(pageEngines);
       docEngine.layout();
       ```
  3. **행 테이블(`buildRowTable`) 및 뷰 거터(`buildRowGutters`) 산출**:
     - `pages = docEngine.pageEngines.map((pe) => pe.data)`
     - `effectiveNumbers = resolvePageEffectiveNumbers(pages.map((p, i) => ({ id: p.id ?? String(i), ...(p.pageNumber !== undefined && { pageNumber: p.pageNumber }) })))`
     - `effectiveSections = resolvePageEffectiveSections(pages.map((p, i) => ({ id: p.id ?? String(i), ...(p.sectionName !== undefined && { sectionName: p.sectionName }) })))`
     - `docMeta = { width: normalizedDoc.width, height: normalizedDoc.height, spread: normalizedDoc.spreadPages ?? 1, pageStart: normalizedDoc.pageStart ?? 'right', paragraphStyle: normalizedDoc.paragraphStyle ?? {}, textStyle: normalizedDoc.textStyle ?? {} }`
     - `rowTable = buildRowTable(docMeta, pages)`
     - 각 `pageIndex`에 대해 `rowEntry`, `rowPeers = rowPagesOf(rowTable, pageNumber)`, `rowGutters = docEngine.viewGutterEnabled ? buildRowGutters(rowPeers, normalizedDoc.outputMode) : null`, `innerEdges`(행 내 인접 슬롯이 좌/우에 존재하는지: `posDiff === 1`인 이전 슬롯이 있으면 `'left'`, 다음 슬롯이 있으면 `'right'`), `effectiveBleed = resolveEffectiveBleed(pageData, { spreadsMode: normalizedDoc.outputMode === 'spreads', innerEdges: [...innerEdges] })`를 계산해 `PreflightPageEntry`를 생성한다.
  4. **프레임 재귀 수집 (`collectPreflightFrames`)**:
     - 각 `PageEngine`의 `childFrameEngines`(일반 자식 프레임)와 `masterProjectedEngines`(마스터 투영 프레임)를 순회한다.
     - 그룹 프레임(`frameEngine.childFrameEngines`)과 표(`frameEngine.contentElement instanceof TableEngine` → `tableEngine.cellEngines` → `cellEngine.frameEngine`)를 재귀적으로 순회하여 모든 `PreflightFrameEntry`를 수집한다.
     - 최상위 프레임(`isTopLevelOnPage === true`)이 `frameData.crossPage`를 가지면 `resolveCrossPage(docMeta, pages, pageIndex, frameData, true, rowGutters ?? undefined)`로 `crossPageResolution`을 함께 저장한다.

#### 3. `packages/layout-editor/src/lib/preflight/preflight-runner.ts`
- `runPreflight(documentData: DocumentData, options?: RunPreflightOptions): PreflightReport`를 구현한다:
  1. `ctx = buildPreflightContext(documentData, options)`
  2. 규칙 목록 결정:
     - 기본 규칙 배열: `baseRules = options?.rules ?? DEFAULT_PREFLIGHT_RULES`
     - 추가 규칙 병합: `allRules = options?.additionalRules ? [...baseRules, ...options.additionalRules] : [...baseRules]`
     - 활성 규칙 필터링:
       - `disabledSet = new Set(options?.disabledRuleIds ?? [])`
       - `enabledOverrideSet = options?.enabledRuleIds ? new Set(options.enabledRuleIds) : null`
       - 규칙 `rule`은 `!disabledSet.has(rule.id)` 이고, `enabledOverrideSet !== null ? enabledOverrideSet.has(rule.id) : (ctx.profile.enabledRuleIds ? ctx.profile.enabledRuleIds.has(rule.id) : rule.profiles.includes(ctx.profile.id))`일 때 실행된다.
  3. 각 활성 규칙의 `rule.evaluate(ctx)`를 실행하여 `issues`를 수집한다.
  4. 심각도 우선순위(`error: 0`, `warning: 1`, `info: 2`) → `pageNumber ?? 0` 오름차순 → `ruleId` 사전순으로 정렬하고 `counts` 및 `passed = counts.error === 0`을 계산해 `PreflightReport`를 반환한다.

---

### WU-2: `rules/text-rules.ts` — 텍스트 넘침·`pages`/`spreads` 출력 잘림·폰트·변수 규칙 (8종)

`packages/layout-editor/src/lib/preflight/rules/text-rules.ts`에 다음 8개 규칙 객체와 배열 `TEXT_PREFLIGHT_RULES: readonly PreflightRuleDefinition[]`를 구현한다.

1. **`textOversetRule` (`id: 'text-overset'`)**:
   - `ctx.documentData.stories`에 속한 `textFrameIds` 집합(`threadedFrameIds`)을 먼저 파악한다.
   - 각 `story`에 대해 `story.textFrameIds`를 역순으로 조회하여 `ctx.frames`에서 `TextFrameEngine`을 가진 마지막 유효 프레임 엔트리(`tailEntry`)를 찾는다. `tailTextEngine.hasOverflow === true`이면 `tailEntry`에 대해 `error` 이슈를 생성한다.
   - 비스레드 텍스트 프레임(`!threadedFrameIds.has(textFrameId)` && `!tfEngine.isThreadtextFrame`)은 `tfEngine.hasOverflow === true`일 때 즉시 `error` 이슈를 생성한다.
   - 단, 표 셀 내부의 텍스트 프레임(`entry.tableContext !== undefined`)에서 발생한 넘침은 Rule 14(`table-cell-issue`)와 중복되지 않도록 `entry.tableContext === undefined`인 일반/중첩 프레임만 `text-overset`에서 보고하고, 표 셀 내부는 `table-cell-issue`에서 셀 라벨과 함께 보고한다.

2. **`textClippedPagesModeRule` (`id: 'text-clipped-pages-mode'`)**:
   - `(ctx.documentData.outputMode ?? 'pages') !== 'pages'`이면 즉시 `[]` 반환.
   - `ctx.frames`에서 `entry.effectivelyVisible && !entry.isMasterProjected`이고 `entry.frameEngine.contentElement instanceof TextFrameEngine`인 엔트리를 순회한다.
   - `tfEngine = entry.frameEngine.contentElement`, `chars = tfEngine.drawList.chars`. `chars.length === 0`이면 스킵.
   - 후보 `TrimBox` 배열 생성(§5.2):
     - `entry.crossPageResolution !== null`이면 `entry.crossPageResolution.pageIndices`의 각 면에 대해 `{ left: offsetX, top: 0, right: offsetX + targetPage.width, bottom: targetPage.height }`.
     - `entry.crossPageResolution === null`이면 `[{ left: 0, top: 0, right: entry.pageData.width, bottom: entry.pageData.height }]`.
   - 각 `cmd` in `chars`에 대해 §5.1의 `charPAabb`를 계산하고 §5.2의 `isContainedIn`을 검사한다.
   - 잘린 글자들에 대해 `seamClippedCount`, `outerClippedCount`, `clippedSample`(최대 12글자)을 집계하여 `seamClippedCount + outerClippedCount > 0`이면 `error` 이슈를 반환한다:
     - `seamClippedCount > 0`일 때 제목: `"면 경계/도련 거터 텍스트 잘림 (${seamClippedCount}자)"`
     - `outerClippedCount > 0`일 때 제목: `"페이지 재단선(Trim) 바깥 텍스트 잘림 (${outerClippedCount}자)"`
     - 둘 다 있을 때 제목: `"재단선 및 면 경계 텍스트 잘림 (${seamClippedCount + outerClippedCount}자)"`

3. **`textClippedSpreadsModeRule` (`id: 'text-clipped-spreads-mode'`)**:
   - `ctx.documentData.outputMode !== 'spreads'`이면 즉시 `[]` 반환.
   - §5.3의 `SpreadTrimBox` 기준으로 `chars` 중 외곽 재단선을 벗어나는 글자를 집계하여 `error` 이슈를 반환한다.

4. **`textMissingFontRule` (`id: 'text-missing-font'`)**:
   - `ctx.registeredFontFamilies.size === 0`이면 `[]` 반환.
   - 텍스트 프레임의 `textFrameData.textStyle?.fontFamily`, `frameData.textStyle?.fontFamily`, `textFrameData.paragraphs` 내 각 블록의 `textStyle?.fontFamily`(및 `styleName`으로 `ctx.documentData.styles`에서 찾은 `textStyle?.fontFamily`), `textFrameData.content` 런 배열 내 `TextInlineData.style?.fontFamily`(및 `characterStyleName`으로 찾은 `textStyle?.fontFamily`), 그리고 스레드 스토리(`StoryData`)인 경우 스토리의 `paragraphs`/`content`까지 검사하여 `ctx.registeredFontFamilies`에 없는 폰트 패밀리명을 중복 없이 수집해 `error` 이슈를 반환한다.

5. **`textFauxBoldItalicRule` (`id: 'text-faux-bold-italic'`)**:
   - `tfEngine.drawList.chars`를 순회하며 각 글자의 유효 `fontWeight`(`cmd.runStyle.inlineStyle?.fontWeight ?? cmd.runStyle.textFrame.textStyle.fontWeight ?? cmd.runStyle.textFrame.inheritStyle?.fontWeight ?? 400`)와 유효 `fontStyle`(`cmd.runStyle.inlineStyle?.fontStyle ?? cmd.runStyle.textFrame.textStyle.fontStyle ?? cmd.runStyle.textFrame.inheritStyle?.fontStyle ?? 'normal'`)을 확인한다.
   - `weight > 400` 또는 `style === 'italic'`이 발견되면 `warning` 이슈를 반환한다.

6. **`textSmallFontSizeRule` (`id: 'text-small-font-size'`)**:
   - `tfEngine.drawList.chars`에서 `cmd.fontSizeMm < ctx.thresholds.minFontSizeMm - 1e-4`인 최소 글자 크기를 검출하여 `warning` 이슈를 반환한다.

7. **`textUnresolvedVariableRule` (`id: 'text-unresolved-variable'`)**:
   - 원본 텍스트(문자열 또는 `TextInlineData[]`) 및 `tfEngine.plainText`에서:
     - `\{\{\s*([^}]+?)\s*\}\}` 정규식으로 매칭된 토큰 중 `pageNumber`, `pageCount`, `sectionName`이 아닌 미지원 토큰 검출.
     - 원본에 `\{\{\s*sectionName\s*\}\}`가 포함되어 있으나 해당 페이지의 `pageEntry.sectionName.trim() === ''`인 경우 검출하여 `warning` 이슈를 반환한다.

8. **`textEmptyFrameRule` (`id: 'text-empty-frame'`)**:
   - `entry.tableContext === undefined`이고 `tfEngine.plainText.trim().length === 0`이며 `tfEngine.totalChars === 0`, 프레임에 `backgroundColor`가 없고 유효 테두리 두께가 0인 가시 텍스트 프레임에 대해 `info` 이슈를 반환한다.

---

### WU-3: `rules/image-rules.ts` — 이미지 소스·유효 DPI·비율 왜곡·과확대·빈 프레임·표 셀 규칙 (6종)

`packages/layout-editor/src/lib/preflight/rules/image-rules.ts`에 다음 6개 규칙 객체와 `IMAGE_PREFLIGHT_RULES: readonly PreflightRuleDefinition[]`를 구현한다.

1. **`imageMissingSourceRule` (`id: 'image-missing-source'`)**: §6.2 #9 명세 그대로 구현.
2. **`imageLowEffectiveDpiRule` (`id: 'image-low-effective-dpi'`)**: §5.4 및 §6.2 #10 명세 그대로 구현 (`effectiveDpi < criticalEffectiveDpi` → `'error'`, `< minEffectiveDpi` → `'warning'`).
3. **`imageAspectRatioDistortionRule` (`id: 'image-aspect-ratio-distortion'`)**: §5.4 및 §6.2 #11 명세 그대로 구현.
4. **`imageExtremeUpscalingRule` (`id: 'image-extreme-upscaling'`)**: §5.4 및 §6.2 #12 명세 그대로 구현.
5. **`frameEmptyContainerRule` (`id: 'frame-empty-container'`)**: §6.2 #13 명세 그대로 구현 (`entry.tableContext === undefined`인 일반 프레임 중 `children`이 없거나 빈 배열이고 배경색·테두리가 모두 없는 프레임).
6. **`tableCellIssueRule` (`id: 'table-cell-issue'`)**:
   - `entry.frameEngine.contentElement instanceof TableEngine`인 가시 프레임에서 `tableEngine = entry.frameEngine.contentElement`를 검사한다.
   - 셀 내부 `cellEngine.frameEngine` 트리 안의 `TextFrameEngine` 중 `hasOverflow === true`인 셀 라벨 목록(`oversetCells`)과 크기가 `<= 0`인 셀/행 목록(`degenerateCells`)을 수집하여 `warning` 이슈를 생성한다 (`selectableFrameId: entry.selectableFrameId`).

---

### WU-4: `rules/color-rules.ts` — 미등록 색상·총 잉크량(TAC)·4도 검정 소형 텍스트·극세선·RGB 규칙 (5종)

`packages/layout-editor/src/lib/preflight/rules/color-rules.ts`에 다음 5개 규칙 객체와 `COLOR_PREFLIGHT_RULES: readonly PreflightRuleDefinition[]`를 구현한다.

- **공통 헬퍼**:
  - `isDirectCssColor(value: string): boolean` — `/^(#[0-9a-fA-F]{3,8}|rgba?\s*\(|hsla?\s*\()/i.test(value.trim())`
  - `collectFrameColorReferences(entry: PreflightFrameEntry, docData: DocumentData): Array<{ colorName: string; usage: string }>` — 프레임 배경/테두리, 텍스트/문단/인라인 색상 및 장식선 색상, 표 보더/셀 배경/대각선 색상을 모두 수집한다.
1. **`colorMissingSwatchRule` (`id: 'color-missing-swatch'`)**: §6.3 #15 명세 구현.
2. **`colorHighTacRule` (`id: 'color-high-tac'`)**: §5.5 및 §6.3 #16 명세 구현.
3. **`colorRichBlackSmallTextRule` (`id: 'color-rich-black-small-text'`)**: §5.5 및 §6.3 #17 명세 구현.
4. **`colorHairlineStrokeRule` (`id: 'color-hairline-stroke'`)**: §6.3 #18 명세 구현.
5. **`colorRgbDirectValueRule` (`id: 'color-rgb-direct-value'`)**: §6.3 #19 명세 구현.

---

### WU-5: `rules/page-layout-rules.ts` & `rules/document-reference-rules.ts` — 도련·안전여백·대지이탈·신문단그리드·참조 무결성 규칙 (9종)

1. **`packages/layout-editor/src/lib/preflight/rules/page-layout-rules.ts`** (`PAGE_LAYOUT_PREFLIGHT_RULES` — 5종):
   - `layoutInsufficientBleedRule` (`id: 'layout-insufficient-bleed'`): §6.4 #20 명세 구현.
   - `layoutSafeMarginViolationRule` (`id: 'layout-safe-margin-violation'`): §6.4 #21 명세 구현.
   - `layoutPasteboardObjectRule` (`id: 'layout-pasteboard-object'`): §6.4 #22 명세 구현.
   - `layoutHiddenOrLockedUnfinishedRule` (`id: 'layout-hidden-or-locked-unfinished'`): §6.4 #23 명세 구현.
   - `layoutNewspaperColumnGridMismatchRule` (`id: 'layout-newspaper-column-grid-mismatch'`): §6.4 #24 명세 구현.

2. **`packages/layout-editor/src/lib/preflight/rules/document-reference-rules.ts`** (`DOCUMENT_REFERENCE_PREFLIGHT_RULES` — 4종):
   - `refDanglingStyleRule` (`id: 'ref-dangling-style'`): §6.5 #25 명세 구현.
   - `refDanglingMasterRule` (`id: 'ref-dangling-master'`): §6.5 #26 명세 구현.
   - `docMixedPageSizesRule` (`id: 'doc-mixed-page-sizes'`): §6.5 #27 명세 구현.
   - `docPageNumberAnomalyRule` (`id: 'doc-page-number-anomaly'`): §6.5 #28 명세 구현.

3. **`packages/layout-editor/src/lib/preflight/rules/index.ts`**:
   - 5개 규칙 모듈을 import하고 `DEFAULT_PREFLIGHT_RULES: readonly PreflightRuleDefinition[]` (총 28개 규칙, 고정 순서) 및 `PREFLIGHT_RULES_BY_ID: ReadonlyMap<PreflightRuleId, PreflightRuleDefinition>`을 선언·export한다.

---

### WU-6: `packages/layout-editor/src/components/pane/preflight-pane.tsx` — 프리플라이트 사이드바 패널 UI

#### 1. Props 및 지속화 상태 타입
```ts
export type PreflightHostProps = {
  /** 현재 포커스된 페이지 ID */
  activePageId?: string | null;
  /** 에디터 역할 (`layout` | `ad` | `template` | `header`) */
  editorRole?: LayoutEditorRole;
  /** 이슈 항목 클릭 시 해당 페이지 마운트·스크롤 및 프레임 선택을 수행하는 콜백 */
  onSelectIssue?: (issue: PreflightIssue) => void;
};

export type PreflightPaneProps = PreflightHostProps & {
  /** 현재 문서 데이터 */
  pageData?: DocumentData;
};

export type PreflightPanelPersistedState = {
  profileId: PreflightProfileId;
  severityFilter: 'all' | PreflightSeverity;
  categoryFilter: 'all' | PreflightRuleCategory;
};
```

#### 2. UI 구성 및 동작 계약
- **상단 컨트롤 헤더**:
  - **프로파일 선택기**: `<Select>` 또는 세그먼트 버튼으로 `신문 출력` (`newspaper`), `일반 DTP` (`dtp`), `웹 / 디지털` (`web`) 전환.
    - 초기 기본값: `useEditorPanelState<PreflightPanelPersistedState>('preflight').state?.profileId`가 있으면 해당 값을 사용하고, 없으면 `features.pages === false && features.bleed === false`일 때 `'newspaper'`, 그 외에는 `'dtp'`를 기본값으로 사용한다.
  - **`검사 실행` 버튼**: 클릭 시 즉시 `runPreflight`를 실행한다 (`data-testid="preflight-run-button"`).
  - **상태 배지**:
    - 아직 한 번도 실행하지 않았으면 `"미검사"` 안내.
    - 마지막 검사 이후 `pageData` 참조가 변경되었으면 `"문서 변경됨 · 재검사 필요"` 배지 표시 (`data-testid="preflight-stale-badge"`).
    - 검사 완료 시: 오류 0건이면 녹색 `"통과 (오류 0건)"`, 오류 1건 이상이면 적색 `"오류 N건"` + 경고/정보 카운트 요약 표시.
- **필터 바**:
  - 심각도 탭/필터 버튼: `전체 (total)`, `오류 (error)`, `경고 (warning)`, `정보 (info)`
  - 카테고리 필터: `전체`, `텍스트`, `이미지/표`, `색상/잉크`, `페이지/도련`, `문서/참조`
- **결과 리스트 (스크롤 영역)**:
  - 필터링된 `PreflightIssue[]`를 렌더링한다.
  - 각 이슈 카드/행(`button`, `data-testid={`preflight-issue-${issue.id}`}`)은:
    - 좌측 심각도 아이콘(`AlertCircle` error / `AlertTriangle` warning / `Info` info)
    - 상단 메타: 페이지 배지(`issue.pageNumber !== null ? `${issue.pageNumber}면` : '문서 전역'`), 규칙 제목(`issue.title`), 대상 라벨(`issue.targetLabel`)
    - 하단 상세 설명(`issue.message`)
    - 클릭 시 `onSelectIssue?.(issue)`를 호출한다 (만약 `onSelectIssue`가 주입되지 않은 단독 마운트 환경이면 `useEditManagerContext()`의 `editManager?.selectLayoutExclusive(issue.selectableFrameId ?? issue.frameId)`를 직접 호출).

---

### WU-7: `packages/layout-editor` & `apps/cts/layout` — 패널 레지스트리·사이드바·캔버스 점프 배선

1. **`packages/layout-editor/src/components/panel/panel-registry.ts`**:
   ```ts
   export const BUILTIN_PANELS: readonly PanelRegistration[] = [
     { key: 'page', label: '페이지', component: builtinPassThroughMarker },
     { key: 'frame', label: '프레임', component: builtinPassThroughMarker },
     { key: 'preflight', label: '검수', component: builtinPassThroughMarker },
   ];
   ```
2. **`packages/layout-editor/src/components/pane/editor-sidebar.tsx`**:
   - `PreflightPane, type PreflightHostProps`를 `./preflight-pane`에서 import한다.
   - `EditorSidebarProps`에 `preflightPane?: PreflightHostProps;`를 추가한다.
   - 탭 렌더링 분기에서 `panel.key === 'preflight'`일 때:
     ```tsx
     if (panel.key === 'preflight') {
       return (
         <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
           <PreflightPane pageData={pageData} {...preflightPane} />
         </TabsContent>
       );
     }
     ```
     로 렌더링한다 (`preflightPane` prop이 생략된 경우에도 `<PreflightPane pageData={pageData} />`가 정상 렌더됨).
3. **`packages/layout-editor/src/components/layout-editor.tsx`**:
   - `handlePreflightSelectIssue = React.useCallback((issue: PreflightIssue): void => { ... }, [...])`를 구현한다:
     ```ts
     const handlePreflightSelectIssue = React.useCallback((issue: PreflightIssue): void => {
       if (editingContextRef.current.kind === 'master' && issue.pageId !== null) {
         editingContextRef.current = { kind: 'document' };
         setEditingContext({ kind: 'document' });
       }
       if (issue.pageId !== null) {
         ensureSpreadMounted(issue.pageId);
         focusPage(issue.pageId);
         revealPage(issue.pageId);
       }
       const targetFrameId = issue.selectableFrameId ?? issue.frameId;
       if (targetFrameId !== null && editManagerForProvider) {
         editManagerForProvider.selectLayoutExclusive(targetFrameId);
       }
     }, [ensureSpreadMounted, focusPage, revealPage, editManagerForProvider]);
     ```
   - `<EditorSidebar>`에 `preflightPane={{ activePageId: effectiveActivePageId, editorRole: role, onSelectIssue: handlePreflightSelectIssue }}`를 전달한다.
4. **배럴 및 문서/테스트 동기화**:
   - `packages/layout-editor/src/components/pane/index.ts`에 `export * from './preflight-pane';` 추가.
   - `packages/layout-editor/src/index.ts`에 `export * from './lib/preflight';` 추가.
   - `packages/layout-editor/src/components/panel/panel-registry.test.ts`에서 `BUILTIN_PANELS` 기대값을 `['page', 'frame', 'preflight']` / `['페이지', '프레임', '검수']`로 갱신.
   - `apps/cts/layout/src/components/panels/panel-registrations.test.ts`에서 `buildEditorPanels('layout')` 기대값을 `['page', 'frame', 'preflight', 'article', 'image', 'pattern', 'ad']`로 갱신 (`buildEditorPanels('ad')`는 `['page', 'ad']` 유지).
   - `packages/layout-editor/docs/PANEL_REGISTRY.md`에 내장 `preflight`(`검수`) 패널 설명 반영.

---

## 8. 검증 계획 및 테스트 명세 (Verification Contract)

구현 완료 선언 전 다음 모든 타입체크 및 단위 테스트가 통과해야 한다.

### 8.1 필수 단위 테스트 파일 및 검증 케이스

1. **`packages/layout-editor/src/lib/preflight/preflight-runner.test.ts`**
   - `DEFAULT_PREFLIGHT_RULES`가 정확히 28개 규칙을 등록하고 모든 `id`가 유일한지 검증.
   - 프로파일(`newspaper`, `dtp`, `web`) 전환 시 프로파일별 전용 규칙(예: `layout-newspaper-column-grid-mismatch`는 `newspaper`에서만, `layout-insufficient-bleed`는 `dtp`에서만)이 정확히 필터링되는지 검증.
   - 플러그형 확장 검증: `additionalRules`로 커스텀 규칙을 주입하거나 `disabledRuleIds`로 특정 규칙을 껐을 때 결과 리포트에 즉시 반영되는지 검증.

2. **`packages/layout-editor/src/lib/preflight/rules/text-rules.test.ts`**
   - `text-overset`: 단일 텍스트 프레임 넘침 검출 및 스레드 스토리(2개 프레임 연결)에서 중간 프레임이 아닌 **마지막(tail) 프레임에만** 오버셋 에러가 1회 보고되는지 검증.
   - `text-clipped-pages-mode`:
     - 케이스 A (비걸침 텍스트 프레임이 페이지 우측 TrimBox 밖 도련 영역으로 삐져나간 경우): 실제 글자가 TrimBox 밖에 있을 때 `outerClippedCount > 0`으로 검출되는지 검증.
     - 케이스 B (프레임 박스는 TrimBox 밖으로 5mm 나갔으나 우측 패딩/여백 덕분에 실제 글자는 모두 TrimBox 안에 있는 경우): **오탐(False Positive) 없이 이슈 0건**인지 검증.
     - 케이스 C (`crossPage` 걸침 텍스트 프레임이 `outputMode: 'pages'`에서 좌면과 우면 사이 경계선 또는 `bleedRight: 3, bleedLeft: 3` 거터 영역에 글자가 걸친 경우): **`seamClippedCount > 0`으로 정확히 검출**되는지 검증.
     - 케이스 D (회전된 텍스트 프레임 `rotation: 30`의 모서리 글자가 회전으로 인해 페이지 TrimBox 밖으로 나간 경우): `absTransformS` + `rotatedAabb`를 통해 정확히 검출되는지 검증.
   - `text-clipped-spreads-mode`:
     - `outputMode: 'spreads'`에서 `crossPage` 걸침 텍스트가 좌면↔우면 내부 접힘 경계를 가로지르는 것은 이슈 0건(허용)이고, 스프레드 외곽 좌측/우측/상단/하단 TrimBox를 벗어날 때만 검출되는지 검증.
   - `text-missing-font`, `text-faux-bold-italic`, `text-small-font-size`, `text-unresolved-variable`, `text-empty-frame` 각각의 양성(Positive)/음성(Negative) 케이스 검증.

3. **`packages/layout-editor/src/lib/preflight/rules/image-rules.test.ts`**
   - `image-missing-source`: 빈 `url` 및 `failedImageUrls` 검출 검증.
   - `image-low-effective-dpi`: 동일 이미지(예: `dpi: 300, originalWidth: 50, originalHeight: 50`)를 `100×100mm` 프레임에 배치(유효 150 DPI)했을 때 `newspaper`(기준 150 DPI)에서는 통과하고 `dtp`(기준 300 DPI)에서는 `warning`이 발생하는지, `250×250mm`(유효 60 DPI)에 배치했을 때 `error`가 발생하는지 수치 검증.
   - `image-aspect-ratio-distortion`: `objectFit: 'fill'`로 가로 2배·세로 1배 늘렸을 때 왜곡 경고 검출 및 `objectFit: 'cover'`일 때 이슈 0건 검증.
   - `image-extreme-upscaling`, `frame-empty-container`(배경색 있는 장식 박스는 제외, 완전 빈 프레임만 검출), `table-cell-issue`(표 셀 `"A1"` 텍스트 오버플로 검출 및 `selectableFrameId`가 테이블 프레임 ID로 매핑되는지) 검증.

4. **`packages/layout-editor/src/lib/preflight/rules/color-rules.test.ts`**
   - `color-missing-swatch`: 미등록 색상 키 검출 검증.
   - `color-high-tac`: `c=200, m=200, y=200, k=100` (`TAC ≈ 274.5%`) 색상이 `newspaper`(한계 240%)에서는 경고되고 `dtp`(한계 300%)에서는 통과하며, `c=255, m=255, y=255, k=255` (`TAC = 400%`)는 두 프로파일 모두에서 경고되는지 검증.
   - `color-rich-black-small-text`: 9pt 텍스트에 4도 검정 사용 시 경고, 18pt 제목 텍스트나 단색 K100(`c=0,m=0,y=0,k=255`) 사용 시 통과 검증.
   - `color-hairline-stroke`, `color-rgb-direct-value` 양성/음성 검증.

5. **`packages/layout-editor/src/lib/preflight/rules/page-and-reference-rules.test.ts`**
   - `layout-insufficient-bleed`: `bleedLeft: 3`인 페이지에서 `left: 0`(Trim에 닿음) 배경/이미지 프레임이 `-3mm`까지 연장되지 않았을 때 경고 발생, `left: -3`으로 연장 시 통과, `left: 10`(내부 프레임)일 때 통과 검증.
   - `layout-safe-margin-violation`, `layout-pasteboard-object`, `layout-hidden-or-locked-unfinished`, `layout-newspaper-column-grid-mismatch` 검증.
   - `ref-dangling-style`, `ref-dangling-master`, `doc-mixed-page-sizes`, `doc-page-number-anomaly` 검증.

6. **`packages/layout-editor/src/components/pane/preflight-pane.test.tsx`**
   - 패널 렌더링, 프로파일 전환(`newspaper` ↔ `dtp`), `검사 실행` 클릭 시 이슈 목록 표시, 심각도 필터링, 이슈 클릭 시 `onSelectIssue`에 해당 `PreflightIssue`(`pageId`, `selectableFrameId`)가 정확히 전달되는지, `pageData` 변경 시 `재검사 필요` 배지가 표시되는지 검증.

7. **레지스트리 테스트**
   - `packages/layout-editor/src/components/panel/panel-registry.test.ts`
   - `apps/cts/layout/src/components/panels/panel-registrations.test.ts`

### 8.2 실행 명령어

```bash
# 1. layout-editor 단위 테스트 실행
pnpm --filter @publix/layout-editor vitest run src/lib/preflight/ src/components/pane/preflight-pane.test.tsx src/components/panel/panel-registry.test.ts

# 2. cts-layout 패널 레지스트리 테스트 실행
pnpm --filter @publix/cts-layout vitest run src/components/panels/panel-registrations.test.ts

# 3. 패키지별 타입체크
pnpm --filter @publix/layout-editor tsc --noEmit
pnpm --filter @publix/cts-layout tsc --noEmit
```

---

## 9. 금지 사항 (DO NOT)

1. **DO NOT** `packages/layout-element` 내부의 어떤 파일도 수정하지 마라.
2. **DO NOT** `text-clipped-pages-mode`나 `layout-safe-margin-violation`을 프레임 바운딩 박스(`frame.left`, `frame.width`) 비교로 근사 구현하지 마라. 반드시 `TextFrameEngine.drawList.chars`와 `frameEngine.absTransformS` + `rotatedAabb`를 사용하여 실제 렌더링되는 글자 단위로 판정하라.
3. **DO NOT** 매 키 입력이나 드래그 프레임마다 `PreflightPane`에서 전체 28개 규칙을 동기 자동 실행하여 편집 성능을 저하시키지 마라. 검사는 사용자가 `검사 실행`을 누르거나 프로파일을 변경했을 때 수행하고, 이후 `pageData`가 바뀌면 `"재검사 필요"` 상태로 안내하라.
4. **DO NOT** `any` 타입, 명시적 `undefined` 옵셔널 할당(`{ key: undefined }`), 또는 비-배럴 파일에서의 pass-through re-export를 사용하지 마라 (`RULES.md` 엄수).
5. **DO NOT** 사용자 명시 지시 없이 `git commit`을 실행하지 마라.
