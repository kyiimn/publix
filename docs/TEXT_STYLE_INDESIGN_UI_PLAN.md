# 텍스트 스타일 UI InDesign 방식 전면 개편 — 설계 및 구현 작업 계획안

> **작성일:** 2026-12-03  
> **대상 패키지/앱:** `packages/layout-element` (Phase 0 승인 게이트), `packages/layout-editor`, `packages/cts/dto`, `apps/cts/api`, `apps/cts/layout`  
> **목적:** 현행 `TextStylePanel`·리본·다이얼로그·어드민 스타일 관리의 높은 화면 복잡도와 중복 구현을 해소하고, Adobe InDesign 표준의 **계층형 카테고리 UI + 상시 편집 패널(Inspector) + 전 영역 명명 스타일 지정** 체계로 개편한다.

---

## 0. 전제 조건 및 범위 제약 (필독)

1. **합성 굵기·기울임 정책 (폰트 변형 관리 제외)**
   - 본 엔진은 패밀리당 단일 TTF 파일만 등록하며(`packages/layout-element/src/types/style/font.type.ts`), 굵기(`fontWeight`: `400~900`)와 기울임(`fontStyle`: `'normal' | 'italic'`)은 합성(faux) 속성으로 처리한다.
   - 따라서 InDesign의 `Font Family + Font Style(파일 변형)` 통합 피커 및 다중 웨이트/이탤릭 폰트 파일 관리는 **이번 개편 범위에서 제외**한다.
   - 기존 합성 속성(`fontWeight`, `fontStyle`)은 `기본 문자 서식` 카테고리와 리본에 그대로 유지한다.
2. **`packages/layout-element/` 수정 승인 게이트**
   - 루트 `AGENTS.md` 및 `packages/layout-editor/AGENTS.md`에 따라 `packages/layout-element/`의 타입·엔진·문서 수정은 **반드시 사용자의 사전 승인**이 필요하다.
   - 본 계획은 `DocumentData.styleName` / `PageData.styleName` 지원을 **Phase 0(승인 게이트)** 로 격리하며, Phase 0 미승인 시에도 Phase 1~4의 UI/어드민 개편이 블로킹되지 않도록 어댑터 경계를 명확히 분리한다.
3. **토폴로지 및 소비 방식**
   - `packages/layout-editor`, `packages/ui`, `packages/cts/dto`의 소비 관계를 확인한다: `packages/layout-editor`는 TS 소스(`main: ./src/index.ts`)를 직접 소비하며, `packages/layout-element`는 `dist/` 또는 workspace 설정에 따라 빌드 산출물 갱신 여부를 구현 착수 전 확인한다.
4. **코딩 규칙 준수 (`RULES.md`)**
   - `type-first`, `arrow-first`, `exactOptionalPropertyTypes` 대응 조건부 스프레드(`...(v !== undefined && { k: v })`), 디렉터리 배럴(`index.ts`) 단일 진입점, pass-through re-export 금지, Base UI `SelectValue` 라벨 표시 필수(`RULES.md#select`), `UnitInput` 단위 변환 유지(`RULES.md#units`), UI 프리미티브는 `@publix/ui` 소유(`RULES.md#ui`).

---

## 1. 현행 구현 정밀 분석

### 1.1 복잡도·중복 현황 맵

| 영역 | 파일 | 현행 구조 및 문제점 | 명명 스타일(`styleName`) 지원 현황 |
| --- | --- | --- | --- |
| 공용 스타일 폼 | `packages/layout-editor/src/components/text-style/text-style-panel.tsx` (1,350 LOC) | 3열 그리드(`grid-cols-3`)에 문자(14) + 문단(11) + 목록(최대 12) = **25~37개 컨트롤**을 탭/접기 없이 일괄 렌더링. 장식선 미사용 시에도 색상 Select 3종 상시 노출. | 미지원 |
| 상시 편집 UI (리본) | `packages/layout-editor/src/components/ribbon/text-style-ribbon-group.tsx` (1,329 LOC) | 상단 리본에 5개 그룹(`스타일`, `정렬`, `자간·행간`, `문단`, `금칙처리`)으로 흩어져 있으며, 좁은 리본 폭에 비대화됨. | 문단(`styleName`) · 문자(`characterStyleName`) 콤보 + `...` 메뉴 보유 |
| 사이드바 상시 패널 | `packages/layout-editor/src/components/pane/editor-sidebar.tsx`, `panel/panel-registry.ts` | `페이지`, `프레임`, `검수`, `기사`, `화상`, `패턴`, `광고`만 존재. **문자/문단/명명 스타일 상시 인스펙터 패널 부재.** | 없음 (패널 자체가 없음) |
| 텍스트 속성 모달 | `packages/layout-editor/src/components/dialog/text-style-dialog.tsx` | 우클릭 컨텍스트 메뉴 모달. `TextStylePanel`을 그대로 띄우며 캔버스를 가림. | **미지원** (리본과 불일치) |
| 명명 스타일 관리 | `packages/layout-editor/src/components/dialog/named-style-dialog.tsx` | 좌측 목록 + 우측 폼 구조이나, 우측 폼 하단에 `TextStylePanel` 전체를 그대로 배치. `character` 탭 시 문단 섹션을 숨기지 않고 `textFrameDisabled`로 회색 방치. | 대상 정의 관리 |
| 페이지 설정 | `packages/layout-editor/src/components/dialog/page-setting-dialog.tsx` | `textStyle`·`paragraphStyle` 25개 필드를 개별 `useState`로 중복 선언. `listStyle` 누락. `ReadyLayoutDocument` 텍스트 미리보기 중복 구현. | **미지원** |
| 페이지 추가 | `packages/layout-editor/src/components/dialog/page-add-dialog.tsx`, `page-add-form.tsx`, `page-add-spec.ts` | `TextStylePanel` 3열 폭 때문에 `style` 탭에서만 그리드 비율을 `3fr_2fr`로 비틀어 사용. | **미지원** |
| 문서 규격 설정 | `packages/layout-editor/src/components/dialog/document-spec-dialog.tsx` | `DocumentSpecPreview` 내부에 `TEXT_PREVIEW_*` + `ReadyLayoutDocument` 중복 구현. | **미지원** |
| 마스터 페이지 | `packages/layout-editor/src/components/dialog/master-page-dialog.tsx` | `grid-cols-[2fr_3fr]` 안에 `TextStylePanel` 3열 그리드를 넣어 좌측 폼이 심하게 찌그러짐. | **미지원** |
| 어드민 프리셋 | `apps/cts/layout/src/components/text-style-preset/text-style-preset-editor.tsx`, `text-style-preset-entries.tsx`, `text-style-preset-item-dialog.tsx` | 에디터와 무관한 `entries` + `구분 → 항목 → 값` 3단 모달을 별도 유지. **`underline`/`breakline`/`outline`(+색상)·`listStyle`·`verticalAlign: 'justify'`·`basedOn`·`nextStyle` 전량 누락.** | 대상 프리셋 관리 |
| 어드민 지면구조 | `apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx` | `tsFontFamily`~`psFirstLineIndent` 25개 `useState` 중복 선언 + `TextStylePanel` 사용. `listStyle` 누락. | **미지원** (매체 프리셋 참조 불가) |

### 1.2 핵심 중복 지점 (반드시 통합 제거할 항목)

1. **25개 개별 `useState` 상태 관리**: `PageSettingDialog`와 `PageStructDialog`의 개별 필드 state → 단일 `useStyleDraftState` 훅으로 통합.
2. **텍스트 미리보기 (`60×120mm`)**: `page-add-spec.ts`, `page-setting-dialog.tsx`, `document-spec-dialog.tsx`, `page-struct-dialog.tsx`에 분산된 미리보기 → 단일 `TextStylePreviewBox` 컴포넌트로 통합.
3. **명명 스타일 콤보 + 4상태(A/B/C/D/D′) + `+` 오버라이드 메뉴**: `TextStyleRibbonGroup` 내부 `buildStyleComboModel`과 드롭다운 메뉴 → 공용 `NamedStyleSelector`로 추출해 리본·상시 패널·`TextStyleDialog`·페이지/마스터/문서/지면구조 다이얼로그가 재사용.
4. **어드민 프리셋 조립/분해기 (`text-style-preset-entries.tsx`, `text-style-preset-item-dialog.tsx`)**: 인앱과 동일한 `TextStyleCategoryEditor`로 교체해 완전히 제거.

---

## 2. 목표 UI/UX 아키텍처 (InDesign 표준)

### 2.1 컴포넌트 계층도

```mermaid
flowchart TB
  subgraph SharedPrimitives["공용 원자 컨트롤 (packages/layout-editor/src/components/text-style/)"]
    S1["NamedStyleSelector<br/>(문단/문자 콤보 + '+' + 액션메뉴)"]
    S2["TextStylePreviewBox<br/>(60x120mm 실시간 미리보기)"]
    S3["useStyleDraftState<br/>(textStyle/paragraphStyle/styleName 훅)"]
    S4["6개 카테고리 섹션 컴포넌트<br/>Basic / Advanced / Decoration /<br/>ParagraphSpacing / Composition / List"]
  end

  subgraph Layouts["용도별 InDesign 어댑터 (2종)"]
    L1["TextStyleCategoryEditor<br/>(좌측 카테고리 리스트 + 우측 단일 폼<br/>+ 항목 설정 배지 + 초기화)"]
    L2["TextStyleInspectorPane<br/>(사이드바 상시 패널:<br/>명명스타일 카드 + 접이식 아코디언)"]
  end

  subgraph Consumers["소비처 (중복 0건)"]
    C1["TextStyleDialog / NamedStyleDialog"]
    C2["PageAddDialog / PageSettingDialog /<br/>MasterPageDialog / DocumentSpecDialog"]
    C3["EditorSidebar ('style' 탭) +<br/>TextStyleRibbonGroup (슬림 연동)"]
    C4["Admin: TextStylePresetEditor /<br/>PageStructDialog"]
  end

  SharedPrimitives --> Layouts
  L1 --> C1
  L1 --> C2
  L1 --> C4
  L2 --> C3
  S1 --> C1
  S1 --> C2
  S1 --> C3
  S1 --> C4
  S2 --> C1
  S2 --> C2
  S2 --> C4
```

### 2.2 InDesign 방식 UI 설계 상세

#### A. `TextStyleCategoryEditor` (다이얼로그·어드민 공용 — InDesign *Style Options* 패턴)
- **레이아웃**: 좌측 고정 사이드 내비게이션(`w-36`, 세로 카테고리 탭 목록) + 우측 단일 카테고리 편집 영역(`flex-1 min-w-0`).
- **카테고리 구성** (선택 가능한 카테고리는 props에 따라 자동 필터링):
  1. `basic` (**기본 문자 서식**): 글꼴(`fontFamily`), 굵기(`fontWeight`, 합성), 기울임(`fontStyle`, 합성 토글/Select), 글자크기(`fontSize`), 색상(`color` CMYK 스와치)
  2. `advanced` (**고급 문자 서식**): 자간(`letterSpacing`), 장평(`widthRatio`), 공백비율(`spaceRatio`)
  3. `decoration` (**장식선·외곽선**): 밑줄(`underline`) + **켜짐(`true`)일 때만** 밑줄 색상(`underlineColor`) 노출, 취소선(`breakline`) + **켜짐일 때만** 취소선 색상(`breaklineColor`) 노출, 외곽선(`outline`) + **`> 0`일 때만** 외곽선 색상(`outlineColor`) 노출
  4. `spacing` (**들여쓰기 및 간격**, *문단 가능 시만 노출*): 가로 정렬(아이콘 `ToggleGroup` 4종 + 선택안함 해제 버튼), 세로 정렬(아이콘 `ToggleGroup` 4종), 행간(`lineGap` + cross-domain `lineGapMode`), 좌측/우측/첫 줄 들여쓰기, 문단 앞/뒤 간격
  5. `list` (**글머리 기호 및 번호**, *문단 가능 & `features.lists !== false`일 때만 노출*): 목록 유형 선택이 `'none'`/미설정이면 유형 Select 1개만 표시. 활성화 시에만 단계(`-`/`+`), 마커 정렬, (bullet일 때) 기호 문자, (번호형일 때) 계층 번호·시작 번호·번호 포맷·목록 이름, 목록 폭·마커 간격·마커 색상·마커 굵기 조건부 노출
  6. `composition` (**조판·금칙처리**, *문단 가능 시만 노출*): 행두걸침(없음/켬 + 선택안함), 행말걸침(없음/표준/강제 + 선택안함), 워드랩(끔/켬 + 선택안함)
- **문자 전용 모드 (`mode === 'character'`)**: `spacing`, `list`, `composition` 카테고리를 `disabled`로 두는 것이 아니라 **좌측 목록에서 완전히 제거**.
- **변경/정의 인디케이터 & 초기화 (`allowUnset`)**:
  - 각 카테고리 버튼 우측에 해당 카테고리 내 **정의된(또는 오버라이드된) 속성 수 배지** 표시(예: `기본 문자 서식 · 3`).
  - `allowUnset = true`(명명 스타일 정의, 다중 선택, 어드민 프리셋)인 경우, 각 카테고리 상단 우측에 **"이 영역 초기화"** 버튼 및 개별 필드의 **"해제(`undefined`)"** 액션 제공 → 모든 Select에 지저분하게 `"선택안함"`을 섞거나 사용자가 빈 값을 억지로 지우지 않아도 상속(`undefined`) 복원이 명확함. (Select 내부 `"선택안함"` 호환도 유지 가능)
- **다이얼로그 내 명명 스타일 슬롯 (`headerSlot` / `namedStyleProps`)**:
  - `TextStyleDialog`, `PageAddDialog`, `PageSettingDialog`, `MasterPageDialog`, `DocumentSpecDialog`, `PageStructDialog`는 `TextStyleCategoryEditor` 상단 고정 헤더 바에 **명명 스타일 선택기(`NamedStyleSelector`)** 를 배치한다.

#### B. `TextStyleInspectorPane` (사이드바 상시 편집패널 — InDesign *Properties / Character / Paragraph* 패턴)
- **위치**: `BUILTIN_PANELS`에 `{ key: 'style', label: '스타일', component: builtinPassThroughMarker }` 등록 → `EditorSidebar` 탭으로 상시 도킹 가능 (폭 320~560px 1열 스크롤 최적화).
- **단일 패널 내부 3단 구성**:
  1. **상단 고정 스타일 카드 (`NamedStyleSelector`)**:
     - 문단 스타일(`styleName`) 콤보 + `+` 오버라이드 배지 + 원클릭 `오버라이드 지우기` / `재정의` 아이콘 버튼 + `...` 메뉴(다음 스타일 적용, 스타일 관리 열기)
     - 문자 스타일(`characterStyleName`) 콤보 + `+` 오버라이드 배지 + 원클릭 `오버라이드 지우기` / `재정의` (텍스트 편집 포커스 시 활성, 레이아웃 프레임 선택 시 안내 툴팁과 함께 비활성)
  2. **접이식 아코디언 섹션 (`Collapsible`)**:
     - **`문자` 섹션 (기본 펼침)**: 핵심 5항목(글꼴·굵기·기울임·크기·색상) 즉시 노출 + 하단 `고급/장식 옵션 더보기` 토글(자간·장평·공백비율·밑줄·취소선·외곽선) — InDesign Character 패널의 *Show/Hide Options* 모델
     - **`문단` 섹션 (기본 펼침)**: 가로/세로 정렬 `ToggleGroup` + 행간 즉시 노출 + `들여쓰기·간격 / 조판` 접기/펼치기 토글
     - **`목록` 섹션 (`features.lists !== false`)**: 목록이 설정되어 있으면 자동 펼침, 미설정 시 접힘
- **선택 없음 상태**: 프레임/텍스트 미선택 시 `"텍스트 프레임을 선택하거나 텍스트를 편집하면 속성이 표시됩니다"` 안내 + 문서 명명 스타일 관리 바로가기 버튼 표시.

#### C. 페이지·문서·마스터·지면구조 다이얼로그의 명명 스타일 UX
- **`DocumentSpecDialog` / `PageAddDialog` / `PageSettingDialog` / `MasterPageDialog`**:
  - **1순위(Phase 0 승인 시 — 참조 모델)**: `DocumentData.styleName?: string` 및 `PageData.styleName?: string`을 엔진에서 지원하여, 각 다이얼로그의 `텍스트 스타일` 탭 상단에 **"기본 문단 스타일"** (`NamedStyleSelector` 단일 Select: `[스타일없음]` + 문서 내 문단 스타일 목록) 제공.
    - 스타일을 선택하면 해당 스타일의 해석값이 아래 `TextStyleCategoryEditor`의 유효값/기본값으로 표시되며, 사용자가 아래 필드를 수정하면 **로컬 오버라이드(`+`)** 상태가 되고 `오버라이드 지우기`로 다시 명명 스타일 원본으로 되돌릴 수 있다.
    - `PageAddDialog`에서 마스터를 선택하면 마스터 해당 슬롯의 `styleName`, `textStyle`, `paragraphStyle`도 함께 승계한다.
  - **2순위(Phase 0 보류 시 — 프리셋 적용 폴백)**: 다이얼로그 상단에 `"스타일에서 불러오기"` Select를 두어 선택 시 `resolveNamedStyle()` 결과를 폼의 `textStyle`/`paragraphStyle`에 반영한다(참조 저장 없이 값 초기화). 어댑터 props(`styleName` vs `onApplyNamedStylePreset`)로 분리해 Phase 0 적용 시 즉시 참조 모드로 전환 가능.
- **`PageStructDialog` (어드민)**:
  - 선택된 `mediaUid`의 활성 `TextStylePreset(PARAGRAPH)` 목록을 `GET /admin/text-style-preset?mediaUid=...&styleType=PARAGRAPH&isUse=true` (또는 `/code/text-style-preset`)로 로드해 **"기본 문단 스타일(`styleName`)"** Select를 제공한다.
  - 선택 시 해당 매체 프리셋의 `data`를 기저 미리보기 값으로 반영하고 `PageStructData.styleName`에 저장한다. (신규 문서 생성 시 해당 `styleName`이 문서/페이지 기본 스타일로 그대로 연결됨)

#### D. 어드민 `TextStylePresetEditor` 개편
- 기존 좌측 `DataTable` + 우측 편집 패널(`SplitPaneBar`) 구조는 유지하되, 우측 폼의 **`entries` 리스트 + `TextStylePresetItemDialog`를 제거**하고 다음 구조로 개편한다:
  1. 상단 메타 섹션 (컴팩트 2열 그리드): `매체`, `스타일 종류(문단/문자)`, `이름`, `정렬 순서`, `사용 여부`, **`기준 스타일(basedOn)`**, **(문단일 때) `다음 스타일(nextStyle)`**
  2. 중단 스타일 편집 영역: **`TextStyleCategoryEditor`** (`allowUnset`, `characterOnly={form.styleType === 'CHARACTER'}`)
  3. 하단(또는 토글) 실시간 미리보기: **`TextStylePreviewBox`** (어드민이 편집 중인 스타일 결과를 즉시 확인)
- 저장 시 `sanitizePartialStyle`로 빈/undefined 키만 정리해 `data: { textStyle, paragraphStyle, basedOn?, nextStyle? }`로 전송한다.

---

## 3. 작업 단위 분해 (Work Units)

의존성 순서대로 **Phase 0 → Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5**로 진행하며, 동일 Phase 내 병렬 가능한 트랙을 명시한다.

### Phase 0: `layout-element` 엔진 확장 *(사용자 사전 승인 게이트)*

> **주의:** 이 Phase의 모든 파일 수정은 `packages/layout-element/` 소속이므로 착수 전 반드시 사용자 승인을 받는다. 미승인 시 Phase 1부터 진행하되 페이지/문서/마스터 다이얼로그는 §2.2.C의 2순위(프리셋 적용 모드)로 연결한다.

#### WU-0.1: `DocumentData.styleName` / `PageData.styleName` 타입 및 정규화 계약
- **대상 파일(수정)**:
  - `packages/layout-element/src/types/layout/document.type.ts` (`DocumentData`에 `styleName?: string` 추가)
  - `packages/layout-element/src/types/layout/page.type.ts` (`PageData`에 `styleName?: string` 추가 — `MasterPageData.pages` 자동 포함)
  - `packages/layout-element/src/engine/normalize.ts` (`styleName` trim 및 빈 문자열/미정의 시 키 소거 — `omit-when-undefined`)
- **계약**:
  - `styleName`이 없거나 빈 문자열이면 키 자체를 방출하지 않아 기존 문서 직렬화와 **100% byte-identical** 유지.
- **검증**:
  - 신규 테스트: `packages/layout-element/src/engine/page-style-name.test.ts` (정규화 round-trip 및 빈 `styleName` 소거 byte-identity 검증)
  - 명령: `pnpm tsc --noEmit` (in `packages/layout-element`)

#### WU-0.2: `PageEngine` · `DocumentEngine` · `master-ops` · `pdf-gen` 상속 체인 통합
- **대상 파일(수정)**:
  - `packages/layout-element/src/engine/document-engine.ts` (`docDefaults`에 `styleName?: string` 전달)
  - `packages/layout-element/src/engine/page-engine.ts` (`effectiveTextStyle`, `effectiveParagraphStyle`, `docDefaults.styleName` + `page._data.styleName`을 `resolveNamedStyle(..., "paragraph")`로 병합, `styleName` getter/setter 추가)
  - `packages/layout-element/src/engine/master-ops.ts` (`createMasterPage`, `updateMasterPage`, `duplicateMasterPage`, 슬롯 투영 시 `styleName` 복사/갱신)
  - `packages/layout-element/src/engine/style-resolver.ts` (`inheritStyleFieldsEqual` 또는 재레이아웃 무효화 조건에 `styleName` 반영 여부 확인)
  - `packages/layout-element/docs/NAMED_STYLE.md` (7층 해석 모델 앞단에 문서/페이지 `styleName` 레이어 문서화)
- **해석 우선순위 (Document → Page → Frame → Block → Run)**:
  ```
  0a. DocumentData.styleName ('paragraph')
  0b. DocumentData.textStyle / paragraphStyle
  0c. PageData.styleName ('paragraph')
  0d. PageData.textStyle / paragraphStyle
   → 1. inheritStyle (0a~0d 병합 결과) → 기존 2~7층
  ```
- **검증**:
  - `packages/layout-element/src/engine/page-style-name.test.ts`:
    - `DocumentData.styleName` → `PageData.styleName` → `PageData.textStyle` → `TextFrameData` 순서로 오버라이드 병합 수치(`fontSize`, `lineGap`, `textAlign`, `color`) 검증
    - `styles` 정의 변경 시 `PageEngine` 하위 `TextFrameEngine` 줄바꿈/레이아웃 재계산 검증
    - 마스터 슬롯 `styleName` 생성/수정/복제 round-trip 검증
  - 기존 검증: `node scripts/verify-named-style.mjs` 및 `apps/pdf-gen` `pnpm tsc --noEmit` + 관련 테스트 통과 확인

---

### Phase 1: 공용 스타일 기반·원자 컨트롤 추출 (`packages/layout-editor`)

> Phase 1의 모든 WU는 병렬 실행 가능(단, `WU-1.1`의 `text-style.ts` 타입 정리는 선행 또는 제일 먼저 커밋).

#### WU-1.1: 공용 타입 정리 · `useStyleDraftState` 훅 · `TextStylePreviewBox` 추출
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/text-style/text-style.ts` (`FontOption`, `ColorOption`, `PartialTextStyle`, `PartialParagraphStyle` 타입 정의를 여기로 단일화 — 기존 `text-style-panel.tsx` 의존 제거)
  - **수정**: `packages/layout-editor/src/lib/editor-resources.ts` (`FontOption`, `ColorOption` import 경로를 `../components/text-style/text-style`로 변경)
  - **생성**: `packages/layout-editor/src/components/text-style/use-style-draft-state.ts`
    - 역할: `{ textStyle, paragraphStyle, styleName }` 상태와 `patchTextStyle`, `patchParagraphStyle`, `setStyleName`, `clearOverrides`, `reset(initial)` 제공. `PageSettingDialog`·`PageStructDialog` 등의 25개 `useState` 보일러플레이트 대체.
  - **생성**: `packages/layout-editor/src/components/text-style/text-style-preview-box.tsx`
    - 역할: `60×120mm` 미리보기 문서 빌드(`buildTextStylePreviewData` 통합) + `LayoutProvider` + `ReadyLayoutDocument` 렌더링. `namedStyleName`과 문서 `styles`를 넘기면 **명명 스타일 해석값 + 로컬 오버라이드**를 반영해 실시간 렌더링.
  - **생성 테스트**: `packages/layout-editor/src/components/text-style/use-style-draft-state.test.ts`
    - 검증: `patchTextStyle`/`patchParagraphStyle` 부분 병합, `undefined` 필드 제거(`allowUnset` vs 기본값 폴백), `clearOverrides` 동작, `styleName` 변경.
- **검증 명령**: `pnpm tsc --noEmit` & `pnpm vitest run src/components/text-style/use-style-draft-state.test.ts` (in `packages/layout-editor`)

#### WU-1.2: `NamedStyleSelector` 공용 컴포넌트 추출
- **대상 파일**:
  - **생성**: `packages/layout-editor/src/components/text-style/named-style-selector.tsx`
  - **기능 명세**:
    - 4상태 모델(A 비활성 / B `[스타일없음]` / C 참조+오버라이드 `+` / D 혼합 / D′ dangling `⚠ (찾을 수 없음)`)을 `buildStyleComboModel` 단일 유틸로 제공.
    - Base UI `Select` 또는 `RibbonComboBox` 기반 표준 모드(`size: 'sm' | 'default'`)와 컴팩트 리본 모드 지원 (`RULES.md#select` 준수: `SelectValue`에 반드시 라벨 렌더링).
    - 선택적 `actionsMenu` (`MoreHorizontal` 트리거):
      - `오버라이드 지우기` (`onClearOverrides`)
      - `현재 서식으로 스타일 재정의` (`onRedefineStyle`)
      - `다음 스타일과 함께 적용` (`onApplyStyleThenNext`, 문단 스타일 전용)
      - `스타일 관리...` (`onOpenManager`)
      - `색상 관리...` (`onOpenColorManager`)
    - 페이지/문서/마스터 다이얼로그용 단순 모드(`showActionsMenu = false` 또는 `오버라이드 지우기`만 노출) 지원.
  - **생성 테스트**: `packages/layout-editor/src/components/text-style/named-style-selector.test.tsx`
    - 검증: 4상태 + dangling 경고 라벨 표시, `styleNamesEqual` 대소문자/공백 무시 매칭, `+` 오버라이드 배지 및 `오버라이드 지우기` / `재정의` 콜백 호출, `SelectValue`가 raw value가 아닌 라벨을 표시하는지 검증.
- **검증 명령**: `pnpm vitest run src/components/text-style/named-style-selector.test.tsx`

#### WU-1.3: 카테고리별 6개 원자 섹션 컨트롤 구현
- **대상 파일(생성)**:
  - `packages/layout-editor/src/components/text-style/sections/character-basic-section.tsx`
  - `packages/layout-editor/src/components/text-style/sections/character-advanced-section.tsx`
  - `packages/layout-editor/src/components/text-style/sections/character-decoration-section.tsx`
  - `packages/layout-editor/src/components/text-style/sections/paragraph-spacing-section.tsx`
  - `packages/layout-editor/src/components/text-style/sections/paragraph-composition-section.tsx`
  - `packages/layout-editor/src/components/text-style/sections/paragraph-list-section.tsx`
  - `packages/layout-editor/src/components/text-style/sections/index.ts` (배럴)
- **상세 스펙**:
  - **합성 굵기·기울임 유지**: `CharacterBasicSection`에서 `fontFamily`, `fontWeight`(`FONT_WEIGHT_OPTIONS`), `fontStyle`(`보통`/`이탤릭`), `fontSize`(`UnitInput` + `useUnits()`), `color`(`ColorSwatchLabel`)를 유지한다. 폰트 변형 파일 관리 UI는 추가하지 않는다.
  - **조건부 장식선 색상**: `CharacterDecorationSection`에서 `underlineColor`는 `ts.underline === true`일 때만, `breaklineColor`는 `ts.breakline === true`일 때만, `outlineColor`는 `(ts.outline ?? 0) > 0`일 때만 렌더링한다. (단, 값이 이미 지정된 상태에서 비활성화된 경우 데이터는 보존하고 UI만 숨김).
  - **아이콘 `ToggleGroup` 도입**: `@publix/ui`의 `ToggleGroup`을 사용해 `가로 정렬`(4종)과 `세로 정렬`(4종), `행두걸침`/`워드랩` 등을 드롭다운 대신 직관적인 아이콘 버튼 그룹으로 제공. `allowUnset` 모드에서 이미 선택된 버튼을 재클릭하면 `undefined`로 해제(또는 우측 해제 버튼).
  - **단위 변환 계약 100% 보존**: `UnitContext`의 `fontSizeToUi/Style`, `lineGapToUi/Style` (크로스 도메인 시 `{ lineGap, lineGapMode }` 동시 emit), `letterSpacingToUi/Style`, `widthRatio`/`spaceRatio` ×100 스케일, `outline` em(0~0.1) 단위, `leftIndent`/`rightIndent`/`firstLineIndent`/`spaceBefore`/`spaceAfter` mm 단위 계약을 그대로 유지한다.
  - **컴팩트 레이아웃 지원**: 각 섹션은 `layout?: 'form' | 'compact'` prop을 받아 다이얼로그(여유 있는 2열/1열 폼)와 사이드바 상시 패널(`compact` 1열) 양쪽에서 중복 없이 렌더링한다.
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/text-style/sections/text-style-sections.test.tsx`
    - 검증: 장식선 false/0일 때 색상 컨트롤 미노출 + true/>0일 때 노출, 행간 크로스도메인 변경 시 `lineGapMode` 동시 전달, `ToggleGroup` 클릭/재클릭 시 `undefined` 해제, `fontWeight`/`fontStyle` 합성 컨트롤 정상 동작, `ListStyleControls` 조건부 필드 노출.

---

### Phase 2: InDesign 스타일 편집기 & 상시 패널 & 리본 정리 (`packages/layout-editor`)

#### WU-2.1: `TextStyleCategoryEditor` 구현 (InDesign *Style Options* 레이아웃)
- **대상 파일**:
  - **생성**: `packages/layout-editor/src/components/text-style/text-style-category-editor.tsx`
  - **수정**: `packages/layout-editor/src/components/text-style/index.ts` (신설 배럴 — `RULES.md#barrels` 준수) 및 `packages/layout-editor/src/components/index.ts`
- **Props 설계**:
  ```ts
  export type TextStyleCategoryId =
    | 'basic'
    | 'advanced'
    | 'decoration'
    | 'spacing'
    | 'list'
    | 'composition';

  export type TextStyleCategoryEditorProps = {
    textStyle: Partial<TextStyle>;
    paragraphStyle: Partial<ParagraphStyle>;
    onTextStyleChange: (patch: Partial<TextStyle>) => void;
    onParagraphStyleChange: (patch: Partial<ParagraphStyle>) => void;
    fontOptions: FontOption[];
    colorOptions: ColorOption[];
    /** 'character'면 문단/목록/조판 카테고리를 좌측 목록에서 완전히 숨김 */
    mode?: 'paragraph' | 'character';
    disabled?: boolean;
    paragraphDisabled?: boolean;
    /** true면 undefined를 빈 값으로 두고 카테고리/필드별 초기화 허용 */
    allowUnset?: boolean;
    /** 상단 고정 슬롯 (NamedStyleSelector 배치용) */
    headerSlot?: React.ReactNode;
    /** 카테고리 상단 또는 내부 유효값(상속+스타일) 힌트 표시용 */
    inheritedTextStyle?: Partial<TextStyle>;
    inheritedParagraphStyle?: Partial<ParagraphStyle>;
    fieldErrors?: Record<string, string[]>;
    initialCategory?: TextStyleCategoryId;
  };
  ```
- **핵심 UX 기능**:
  - 좌측 카테고리 목록(`w-36 shrink-0 border-r`): 각 카테고리별 설정된 필드 개수 배지 표시 (예: `기본 문자 (2)`).
  - `allowUnset`일 때 우측 상단 `"이 카테고리 초기화"` 버튼 클릭 시 해당 카테고리에 속한 키들만 `{ [key]: undefined }` patch로 일괄 emit.
  - `inheritedTextStyle` / `inheritedParagraphStyle`가 전달되면(예: 명명 스타일 `basedOn`이나 페이지 상속 시), 미설정 필드의 placeholder로 상속값을 흐리게 안내하고 실제 설정된 오버라이드 필드는 강조 표시.
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/text-style/text-style-category-editor.test.tsx`
    - 검증: 카테고리 전환 시 해당 섹션만 DOM에 마운트, `mode="character"`일 때 `들여쓰기 및 간격`/`목록`/`조판` 버튼 미존재, `features.lists === false`일 때 `목록` 미존재, 카테고리 초기화 버튼이 해당 필드만 `undefined` patch로 방출, `fieldErrors`가 있는 카테고리에 오류 배지 표시.

#### WU-2.2: `TextStyleInspectorPane` (사이드바 상시 편집패널) 구현 및 등록
- **대상 파일**:
  - **생성**: `packages/layout-editor/src/components/pane/text-style-inspector-pane.tsx`
  - **수정**: `packages/layout-editor/src/components/panel/panel-registry.ts` (`BUILTIN_PANELS`에 `{ key: 'style', label: '스타일', component: builtinPassThroughMarker }` 추가)
  - **수정**: `packages/layout-editor/src/components/pane/editor-sidebar.tsx` (`styleInspectorPane?: TextStyleInspectorPaneProps` pass-through prop 추가 및 `'style'` 탭 렌더 + 탭 폭/스크롤 오버플로 대응 — 8개 탭 시 `overflow-x-auto` 또는 컴팩트 탭 라벨 확인)
  - **수정**: `packages/layout-editor/src/components/features/features.ts` (`styleInspector?: boolean` 추가 고려 또는 `styleAndColorEditing` 연동 — `NEWSPAPER_PROFILE`에서는 호스트 요구에 따라 on/off 결정, `DTP_PROFILE` 및 `DEFAULT_FEATURES`는 `true`)
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`EditorSidebar`에 `styleInspectorPane` props 연결 — `useEditorSelectionStyle` + `useEditorDialogHandlers`의 즉시 반영 핸들러 + `DocumentResourcesContext` 스타일 목록)
  - **확인 필요(호스트)**: `apps/cts/layout/src/components/panels/panel-registrations.ts` (`buildEditorPanels('ad')`가 `['page', 'ad']`만 허용하므로 광고 편집기 정책 확인, 일반 편집기에서는 자동 노출)
- **상시 패널 내부 구조**:
  1. **고정 상단**: `NamedStyleSelector` 2개 (문단 스타일 `styleName` + 문자 스타일 `characterStyleName`), 각각 `+` 오버라이드 시 `Clear` / `Redefine` 원클릭 버튼 인라인 노출.
  2. **아코디언 3개 (`Collapsible` from `@publix/ui`)**:
     - `문자`: `CharacterBasicSection(compact)` + `고급/장식 옵션` 하위 토글(`CharacterAdvancedSection` + `CharacterDecorationSection`)
     - `문단`: `ParagraphSpacingSection(compact, coreOnly)` + `들여쓰기·간격·조판` 하위 토글(`ParagraphSpacingSection(spacingPart)` + `ParagraphCompositionSection`)
     - `목록`: `ParagraphListSection(compact)` (`features.lists !== false`)
  3. **상태 지속성**: `useEditorPanelState('style')`로 아코디언 열림/닫힘 상태 및 고급 옵션 토글 상태를 `EditorMetadata.panelStates`에 자동 저장/복원.
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/pane/text-style-inspector-pane.test.tsx`
    - 검증: 선택 없음(비활성 안내), 단일 프레임 선택(문단 스타일 변경·오버라이드 `+`·Clear/Redefine), 텍스트 포커스 상태(문자 스타일 활성화 및 변경), 고급 옵션 토글 및 아코디언 접힘/펼침.
  - 기존 테스트 점검: `panel-registry.test.ts`, `panels-state-context.test.tsx` (`BUILTIN_PANELS` 개수/키 변경 반영).

#### WU-2.3: `TextStyleRibbonGroup` 연동 및 슬림화 정리
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/ribbon/text-style-ribbon-group.tsx`
  - **수정**: `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx`, `packages/layout-editor/src/components/layout-editor.tsx`
- **구현 내용**:
  - 리본 내부에 중복 구현되어 있던 `buildStyleComboModel`과 문단/문자 스타일 `...` 드롭다운을 **`NamedStyleSelector`** 로 교체(중복 제거).
  - 리본 우측(또는 `스타일` 그룹 하단/코너)에 **"스타일 패널 열기"** 버튼(`onOpenStyleInspector` → 사이드바 열고 `'style'` 탭으로 전환)을 제공하여, 리본에서 저빈도 상세 속성이 필요할 때 상시 편집 패널로 즉시 이동 가능하게 연결.
  - 기존 리본 단축키 툴팁(`Ctrl+B`, `Ctrl+I`, `Ctrl+U`, `Ctrl+Shift+X`, 크기/자간/장평/공백 단축키)과 `text-style-ribbon-group.test.tsx` 호환성은 100% 유지.
- **검증**:
  - 명령: `pnpm vitest run src/components/ribbon/text-style-ribbon-group.test.tsx`

---

### Phase 3: 인앱 다이얼로그 개편 및 명명 스타일 지정 추가 (`packages/layout-editor`)

> WU-3.1 ~ WU-3.5는 Phase 1·2 완료 후 병렬 작업 가능.

#### WU-3.1: `TextStyleDialog` 개편 + 명명 스타일 지정 추가
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/hooks/use-editor-context-menu.ts` (`ContextMenuDialogSnapshot`에 `styleName`, `styleNameMixed`, `styleNameOverride`, `characterStyleName`, `characterStyleNameMixed`, `characterStyleNameOverride`, `characterStyleDisabled` 추가 캡처)
  - **수정**: `packages/layout-editor/src/components/dialog/text-style-dialog.tsx`
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`TextStyleDialog`에 스타일 props 및 `onStyleNameChange`, `onCharacterStyleNameChange`, `onClearParagraphOverrides`, `onRedefineParagraphStyle`, `onClearCharacterOverrides`, `onRedefineCharacterStyle` 전달)
- **구현 내용**:
  - 본문을 `TextStyleCategoryEditor`로 교체 (`headerSlot`에 문단/문자 `NamedStyleSelector` 배치).
  - 확인(`handleConfirm`) 시 기존 델타 비교(`seededTextFieldsRef` / `seededTextFrameFieldsRef`)는 그대로 유지하되, 명명 스타일 변경은 즉시 또는 확인 시 일괄 반영(다이얼로그 일관성 기준 확인 시 일괄 적용 권장 — `styleName` / `characterStyleName` diff 반영).
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/dialog/text-style-dialog.test.tsx`
    - 검증: 문단/문자 스타일 선택 후 확인 시 `onStyleNameChange` 호출, 속성 변경 시 `seeded` 대비 변경 필드만 delta patch 방출, `undefined` 초기화(오버라이드 제거) 동작.

#### WU-3.2: `NamedStyleDialog` 개편
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/dialog/named-style-dialog.tsx`
- **구현 내용**:
  - 우측 편집 영역 상단 메타(`스타일 이름`, `정렬 순서`, `기준 스타일`, `다음 스타일`) 아래의 `TextStylePanel`을 **`TextStyleCategoryEditor`** (`allowUnset`, `mode={activeTab === 'character' ? 'character' : 'paragraph'}`)로 교체.
  - `activeTab === 'character'`일 때 문단/목록/조판 카테고리가 완전히 숨겨짐(기존 `textFrameDisabled` 회색 방치 제거).
  - `draftBasedOn`이 선택된 경우 `resolveNamedStyle(draftBasedOn, stagedStyles, activeTab)` 결과를 `inheritedTextStyle` / `inheritedParagraphStyle`로 전달하여 부모 스타일에서 상속받는 값을 힌트로 표시.
  - 우측 상단 또는 접이식 미리보기에 `TextStylePreviewBox` 배치(실제 상속 + 드래프트 스타일 실시간 확인).
- **검증**:
  - 기존 테스트: `pnpm vitest run src/components/dialog/style-and-color-editing.test.tsx src/components/dialog/named-style-next-style.test.tsx`
  - 보강 검증: 문자 스타일 탭 전환 시 문단 카테고리 비노출, `basedOn` 상속 힌트 및 카테고리 초기화 시 `sanitizePartialStyle` 키 제거 확인.

#### WU-3.3: `PageSettingDialog` 리팩토링 + 명명 스타일 지정 추가
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/dialog/page-setting-dialog.tsx`
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`PageSettingDialog`에 대상 페이지/마스터 슬롯의 `styleName` 입출력 연결)
- **구현 내용**:
  - 25개 개별 `useState` 및 내장 `ReadyLayoutDocument`/`TEXT_PREVIEW_*` 제거 → **`useStyleDraftState`** + **`TextStylePreviewBox`** + **`TextStyleCategoryEditor`** 교체.
  - `listStyle` 상태 누락 버그 함께 해결.
  - `headerSlot`에 페이지 기본 문단 스타일(`styleName`) 선택기 배치:
    - Phase 0 승인 시: `PageData.styleName` 직접 읽기/저장 + `+` 오버라이드 표시 + `오버라이드 지우기`로 페이지 직접 오버라이드 소거.
    - Phase 0 미승인 시: 문서 내 문단 스타일에서 값 불러오기(`applyPreset`)로 폴백.
  - `text` 탭 좌/우 비율을 `grid-cols-[3fr_2fr]`로 유지하되 카테고리 에디터로 쾌적한 편집 폭 확보.
- **검증**:
  - 생성 테스트: `packages/layout-editor/src/components/dialog/page-setting-dialog.test.tsx`
    - 검증: 기존 스타일 시드 및 변경 후 `onConfirm` 결과(단위·`listStyle`·`styleName` 포함) 일치, `styleName` 선택 시 미리보기 반영.

#### WU-3.4: `PageAddDialog` · `PageAddForm` · `DocumentSpecDialog` 리팩토링
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/dialog/page-add-dialog.tsx`
  - **수정**: `packages/layout-editor/src/components/dialog/page-add-form.tsx`
  - **수정**: `packages/layout-editor/src/components/dialog/page-add-spec.ts`
  - **수정**: `packages/layout-editor/src/components/dialog/page-add-preview.tsx` (`TextStylePreviewBox` 재사용으로 정리)
  - **수정**: `packages/layout-editor/src/components/dialog/document-spec-dialog.tsx` (내부 중복 `DocumentSpecPreview` 제거 → `PageAddPreview` 또는 `TextStylePreviewBox` 공유)
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`buildPageAddDefaults`, `handleAddPage`, `handleDocumentSpecConfirm`에 `styleName` 전달)
- **구현 내용**:
  - `PageAddForm`의 `style` 탭 및 `DocumentSpecDialog`의 `style` 탭을 `TextStyleCategoryEditor` + 상단 `NamedStyleSelector`(기본 문단 스타일)로 교체.
  - `PageAddDialog`에서 마스터 페이지 선택 시 해당 마스터 슬롯의 `styleName`도 함께 승계.
  - `PageAddDialog` / `DocumentSpecDialog`의 `grid-cols-[3fr_2fr]` 조건부 분기 유지 또는 통일.
- **검증**:
  - 기존 테스트: `pnpm vitest run src/components/dialog/page-add-dialog.test.tsx src/components/dialog/dialog-preview-sync.test.tsx`
  - 보강 검증: `PageAddSpec` 및 `DocumentSpec`에 `styleName` 포함 시 `omit-when-undefined` 및 마스터 승계 검증.

#### WU-3.5: `MasterPageDialog` 리팩토링
- **대상 파일**:
  - **수정**: `packages/layout-editor/src/components/dialog/master-page-dialog.tsx`
  - **수정**: `packages/layout-editor/src/components/layout-editor.tsx` (`MasterPageDialog` 입출력에 `styleName` 연결)
- **구현 내용**:
  - `style` 탭의 `TextStylePanel`을 `TextStyleCategoryEditor` + 상단 `NamedStyleSelector`로 교체.
  - `style` 탭 활성 시 좌/우 그리드 비율을 `grid-cols-[3fr_2fr]`로 조정해(현행 `2fr_3fr` 고정으로 인한 찌그러짐 해소) `PageAddDialog`/`DocumentSpecDialog`와 100% 통일.
- **검증**:
  - 기존 테스트: `pnpm vitest run src/components/dialog/master-page-dialog.test.tsx`
  - 보강 검증: `style` 탭 전환 시 `TextStyleCategoryEditor` 카테고리 렌더링 및 `styleName` 제출 확인.

---

### Phase 4: DTO · API · 어드민 UI 개편 (`@publix/cts-dto`, `apps/cts/api`, `apps/cts/layout`)

#### WU-4.1: `@publix/cts-dto` 및 어드민 스타일 로더 스키마 동기화
- **대상 파일**:
  - **수정**: `packages/cts/dto/src/page-struct/page-struct.schema.ts`
    - `paragraphStyleSchema`에 `verticalAlign: z.enum(["top", "center", "bottom", "justify"]).optional()` 및 `listStyle` 스키마(`type`, `bulletChar`, `level`, `hierarchical`, `format`, `startAt`, `indentMm`, `gapMm`, `markerAlign`, `markerStyle`, `listName`) 추가.
    - `pageStructDataSchema`에 `styleName: z.string().min(1).optional()` 추가.
  - **수정**: `packages/cts/dto/src/text-style-preset/text-style-preset.schema.ts`
    - `textStylePresetDataSchema` / `updateTextStylePresetDataSchema`에 `basedOn: z.string().min(1).optional()`, `nextStyle: z.string().min(1).optional()` 추가.
    - `createTextStylePresetSchema` 및 `apps/cts/api/src/modules/admin/text-style-preset/text-style-preset.service.ts` `update`에서 `styleType === 'CHARACTER'`일 때 `nextStyle`과 `paragraphStyle` 금지/정규화.
  - **수정**: `packages/layout-editor/src/components/ribbon/shared.ts` (`RibbonStylePresetOption`에 `basedOn?: string`, `nextStyle?: string` 추가)
  - **수정**: `packages/layout-editor/src/components/util/layout-editor-utils.ts` (`stylePresetsToDefinitions`가 `basedOn`, `nextStyle`을 `NamedStyleDefinition`으로 복사)
  - **수정**: `apps/cts/layout/src/lib/layout-loader.ts` (`loadStylePresets`가 `p.data.basedOn`, `p.data.nextStyle` 매핑)
- **참고**: DB(`TextStylePresetInfo.data`, `PageStructInfo.data`)는 이미 `Json` 컬럼이므로 **Prisma 스키마 마이그레이션 불필요**.
- **검증**:
  - `packages/cts/dto`, `apps/cts/api`, `packages/layout-editor` 각각 `pnpm tsc --noEmit`
  - API 단위/통합 테스트 및 `stylePresetsToDefinitions` 테스트 통과 확인.

#### WU-4.2: 어드민 `TextStylePresetEditor` InDesign UI 개편 (중복 제거)
- **대상 파일**:
  - **수정**: `apps/cts/layout/src/components/text-style-preset/text-style-preset-editor.tsx`
  - **수정**: `apps/cts/layout/src/routes/admin/text-style-preset/index.tsx` (상태 모델을 `entries: StyleEntry[]` → `{ textStyle: Partial<TextStyle>, paragraphStyle: Partial<ParagraphStyle>, basedOn?: string, nextStyle?: string }`로 단순화; 검색 debounce에 `styleType` 누락 버그도 함께 수정)
  - **수정**: `apps/cts/layout/src/components/text-style-preset/index.ts` (배럴 정리)
  - **삭제(승인 필요 — `AGENTS.md` 삭제 승인 규칙)**: `apps/cts/layout/src/components/text-style-preset/text-style-preset-item-dialog.tsx`, `apps/cts/layout/src/components/text-style-preset/text-style-preset-entries.tsx` *(주의: 파일 삭제는 루트 `AGENTS.md`상 사용자 승인 대상이므로, 삭제 전 승인 확인 또는 deprecated 비노출 후 일괄 삭제 승인 요청)*
- **구현 내용**:
  - 우측 폼 상단 메타(매체, 스타일 종류, 이름, 정렬 순서, 사용 여부) + 동일 매체·동일 타입 프리셋 목록 기반 **`기준 스타일(basedOn)`** / **(PARAGRAPH 전용) `다음 스타일(nextStyle)`** Select (`basedOn` 순환 방지 로직 공유 유틸 추출 권장).
  - 본문에 `@publix/layout-editor`의 **`TextStyleCategoryEditor`** (`allowUnset`, `disabled={isReadOnly || submitting}`, `mode={form.styleType === 'CHARACTER' ? 'character' : 'paragraph'}`) 배치.
  - 하단 접이식 또는 우측 미니 영역에 **`TextStylePreviewBox`** 배치하여 어드민에서도 조판 결과를 즉시 미리보기.
  - 유효성 검사: 스타일 데이터(`textStyle`/`paragraphStyle`/`basedOn`/`nextStyle` 중 최소 1개 이상 지정, 또는 빈 스타일 허용 정책 확인 — 현행 최소 1개 항목 검사 유지 시 `Object.keys(cleanTextStyle).length + Object.keys(cleanParagraphStyle).length > 0`으로 동등 검사).
- **검증**:
  - 생성 테스트: `apps/cts/layout/src/components/text-style-preset/text-style-preset-editor.test.tsx`
    - 검증: `CHARACTER` 선택 시 문단/목록/조판 카테고리 및 `nextStyle` 미노출, `underline`/`breakline`/`outline`/`listStyle` 편집 후 저장 페이로드 검증, `view` 모드 읽기 전용 잠금 확인.

#### WU-4.3: 어드민 `PageStructDialog` 개편 + 매체 명명 스타일 지정 추가
- **대상 파일**:
  - **수정**: `apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx`
- **구현 내용**:
  - 25개 개별 `useState` 제거 → `@publix/layout-editor`의 `useStyleDraftState` 사용.
  - `style` 탭에 `TextStyleCategoryEditor` 적용 + `listStyle` 지원.
  - 선택된 `mediaUid`가 변경될 때 `/admin/text-style-preset?mediaUid=...&styleType=PARAGRAPH&isUse=true` (또는 `/code/text-style-preset`)를 조회하여 `style` 탭 상단 `NamedStyleSelector`로 **"기본 문단 스타일(`styleName`)"** 지정 UI 제공.
  - 미리보기 패널에서 `PageStructData.styleName`이 선택된 경우 해당 프리셋의 스타일과 로컬 오버라이드를 병합해 미리보기 렌더링.
- **검증**:
  - `apps/cts/layout` `pnpm tsc --noEmit` + `PageStructDialog` 렌더링/제출 테스트 작성(`page-struct-dialog.test.tsx`).

---

### Phase 5: 정리 · 문서 동기화 · 전체 검증

#### WU-5.1: 구 `TextStylePanel` 정리 및 패키지 문서 업데이트
- **대상 파일**:
  - **확인**: `rg "TextStylePanel" packages/ apps/` 검색 결과가 0건(호환 래퍼 불필요)인지 확인.
  - **수정/삭제**: 모든 소비처가 `TextStyleCategoryEditor` / `TextStyleInspectorPane`으로 이전 완료되면 구 `text-style-panel.tsx`를 삭제(사용자 삭제 승인 필요)하거나 얇은 deprecated 어댑터 제거. `text-style-panel.test.tsx`는 `text-style-category-editor.test.tsx` 및 `text-style-sections.test.tsx`로 이관 완료.
  - **수정**: `packages/layout-editor/src/components/index.ts`, `packages/layout-editor/docs/STYLE_AND_COLOR_EDITING.md`, `packages/layout-editor/docs/PAGE_MANAGEMENT.md`, `packages/layout-editor/docs/PANEL_REGISTRY.md` (신규 `'style'` 내장 패널 및 UI 개편 반영).

#### WU-5.2: 전수 타입체크 · 테스트 · 정적 체크
- **실행 체크리스트**:
  1. `pnpm tsc --noEmit` — `packages/layout-element`(Phase 0 시), `packages/cts/dto`, `packages/layout-editor`, `apps/cts/api`, `apps/cts/layout`, `apps/pdf-gen` 전수 통과
  2. `pnpm vitest run` — 루트 전체 테스트 통과 (특히 신규/수정 테스트 `use-style-draft-state.test.ts`, `named-style-selector.test.tsx`, `text-style-sections.test.tsx`, `text-style-category-editor.test.tsx`, `text-style-inspector-pane.test.tsx`, `text-style-dialog.test.tsx`, `page-setting-dialog.test.tsx`, `text-style-preset-editor.test.tsx`, `page-struct-dialog.test.tsx` 전부 PASS)
  3. 회귀 불변식 확인:
     - `NEWSPAPER_PROFILE` 및 `styleAndColorEditing: false`에서 인앱 편집 진입점 비노출 유지
     - `TextStyleBriefing` (`style-pattern-dialog.tsx`) 정상 동작 유지
     - `RULES.md#barrels` 위반(pass-through re-export) 0건
     - `RULES.md#select` 위반(raw value 노출 `<SelectValue />`) 0건

---

## 4. 구현 에이전트 주의사항 (체크리스트)

- **중복 구현 금지**:
  - `basedOn` 순환 감지(`wouldCreateBasedOnCycle`), `styleNamesEqual`, `sanitizePartialStyle`, `extractHangingState`/`mergeHangingState`, `getActiveListStyle`/`updateListStartAt` 등은 이미 `packages/layout-editor`에 존재하므로 반드시 공용 유틸로 추출/재사용한다.
  - 단위 변환(`Q`/`H`/`Em`/`U`)을 다이얼로그나 어드민 코드에서 재계산하지 말고 반드시 `useUnits()` + 공용 섹션 컴포넌트에 위임한다.
- **굵기·기울임 제외 원칙 재확인**:
  - `fontWeight`와 `fontStyle`을 폰트 패밀리 하위 변형 파일 피커로 재설계하지 않는다. 기존 합성 속성 그대로 `기본 문자 서식`에 둔다.
- **삭제·엔진 변경 승인**:
  - `packages/layout-element/` 수정(Phase 0) 및 구 파일 삭제(`text-style-panel.tsx`, `text-style-preset-entries.tsx`, `text-style-preset-item-dialog.tsx`) 실행 전에는 반드시 사용자에게 명시적 승인을 확인한다.
- **`TextStylePanel` props 호환 전환 순서**:
  - Phase 1~3 진행 중에는 기존 `TextStylePanel`을 그대로 두어 빌드가 깨지지 않게 하고, 모든 호출부 이전이 끝난 Phase 5에서만 제거한다.
