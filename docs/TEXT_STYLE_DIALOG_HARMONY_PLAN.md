# 텍스트 스타일 UI · 다이얼로그 시각/배치 정합화 구현 계획

> **작성일:** 2026-12-03  
> **선행 커밋:** `46837ec1` (`feat: InDesign-style text style UI overhaul with named style selection`)  
> **대상 패키지/앱:** `packages/layout-editor`, `apps/cts/layout` (`packages/layout-element/`, `packages/ui/` 수정 없음)  
> **목적:** `TextStyleCategoryEditor`와 `TextStylePreviewBox`의 배경색·모서리 라운딩을 `@publix/ui` 다이얼로그 규격에 맞추고, 이를 품고 있는 `PageAddDialog`, `PageSettingDialog`, `MasterPageDialog`, `DocumentSpecDialog` 등의 다른 탭(`기본 설정`, `단 설정`)과 시각적·구조적 이질감을 해소한다.

---

## 0. 전제 조건 및 규칙 (필독)

1. **코딩 규칙 (`RULES.md`) 준수**
   - `type-first`, `arrow-first`, `exactOptionalPropertyTypes` 대응 조건부 스프레드(`...(v !== undefined && { k: v })`), 디렉터리 배럴(`index.ts`) 단일 진입점 유지.
   - UI 프리미티브(`Dialog`, `Tabs`, `Label`, `Button` 등)는 `@publix/ui`에서 직접 import한다 (`RULES.md#ui`).
2. **수정 금지 범위**
   - `packages/layout-element/` 및 `packages/ui/`는 수정하지 않는다. `@publix/ui`의 기존 토큰과 컴포넌트 클래스를 기준으로 `layout-editor`와 `apps/cts/layout`만 정합화한다.
3. **패키지 소비 방식**
   - `packages/layout-editor`는 TypeScript 소스(`main: ./src/index.ts`)로 소비되므로 별도 빌드 없이 `apps/cts/layout`의 타입체크·테스트에 즉시 반영된다.
4. **그리드 비율(`3fr_2fr`) 유지**
   - `PageAddDialog`, `PageSettingDialog`, `MasterPageDialog`, `DocumentSpecDialog`에서 `텍스트 스타일` 탭만 `grid-cols-[3fr_2fr]`(다른 탭은 `grid-cols-[2fr_3fr]`)를 사용하는 것은 텍스트 스타일 폼 폭 확보를 위한 **의도된 사양**이므로 그대로 유지한다.
5. **Git 커밋 금지**
   - 구현 완료 후에도 사용자 명시 요청 전까지 `git commit`을 실행하지 않는다.

---

## 1. 현행 불일치 상세 분석

### 1.1 `@publix/ui` 다이얼로그/탭 기준 토큰
`packages/ui/src/theme.css` 및 `packages/ui/src/components/ui/` 기준:

| 요소 | 기준 클래스 / 토큰 | 다크 테마 실제 값 (`theme.css`) | 근거 파일 |
| --- | --- | --- | --- |
| 다이얼로그 표면 | `bg-popover text-popover-foreground` | `#535353` (`PaletteFill`) | `packages/ui/src/components/ui/dialog.tsx#L62` |
| 캔버스 배경 (비교용) | `bg-background` | `#282828` (`CanvasColor`) | `packages/ui/src/theme.css#L88` |
| 보조 서피스 | `bg-muted` | `#474747` (`WidgetFill`) | `packages/ui/src/theme.css#L98` |
| 모서리 라운딩 | `rounded-none` | `0px` (각진 모서리) | `dialog.tsx#L62`, `tabs.tsx#L26,L60` |

### 1.2 현행 컴포넌트별 불일치 목록

| 대상 파일 | 위치(라인) | 현행 구현 | 문제점 |
| --- | --- | --- | --- |
| `TextStyleCategoryEditor`<br/>(`packages/layout-editor/src/components/text-style/text-style-category-editor.tsx`) | `#L279` | `<div className="border-b pb-2.5">{headerSlot}</div>` | `headerSlot`(`NamedStyleSelector`) 아래에 구분선을 둬서 바로 아래 외곽 테두리와 이중선처럼 보이며, 다른 탭의 상단 필드(`적용할 마스터` 등)와 흐름이 다름 |
| 〃 | `#L284` | `className="flex border rounded-md overflow-hidden min-h-60 bg-background"` | ① `bg-background`(`#282828`)가 다이얼로그(`bg-popover`, `#535353`) 안에서 혼자 어둡게 뜸<br/>② `rounded-md`가 다이얼로그/탭의 `rounded-none` 규격과 불일치 |
| 〃 | `#L306`, `#L320` | 카테고리 버튼 `rounded`, 카운트 배지 `rounded` | 다이얼로그 내 탭·버튼(`rounded-none`)과 라운딩 불일치 |
| `TextStylePreviewBox`<br/>(`packages/layout-editor/src/components/text-style/text-style-preview-box.tsx`) | `#L112` | `rounded border bg-muted/50 p-3` | `rounded`가 다이얼로그의 `rounded-none` 규격과 불일치 |
| `PageSettingDialog`<br/>(`packages/layout-editor/src/components/dialog/page-setting-dialog.tsx`) | `#L263`, `#L332-L339` | 단 미리보기는 `Label("미리보기")` + `minHeight: 500px` + `rounded` / 텍스트 탭은 `<TextStylePreviewBox />` 단독 배치 | ① 텍스트 탭 우측에 `Label("미리보기")` 누락<br/>② 단 설정 탭(`minHeight: 500px`)과 미리보기 높이 불일치<br/>③ `rounded` 사용 |
| `DocumentSpecDialog`<br/>(`packages/layout-editor/src/components/dialog/document-spec-dialog.tsx`) | `#L447-L455`, `#L535` | 규격/단 탭은 `DocumentSpecPreview`(`Label("미리보기")` + `flex-1` + `rounded`) / 텍스트 탭은 `<TextStylePreviewBox />` 단독 배치 | ① 텍스트 탭 우측에 `Label("미리보기")` 누락<br/>② `rounded` 사용 |
| `PageAddPreview`<br/>(`packages/layout-editor/src/components/dialog/page-add-preview.tsx`) | `#L125` | `rounded border bg-muted/50 p-3 flex items-center justify-center overflow-auto h-130` | `rounded` 사용 (`TextStylePreviewBox`와 함께 `rounded-none`으로 통일 필요) |
| `NamedStyleDialog`<br/>(`packages/layout-editor/src/components/dialog/named-style-dialog.tsx`) | `#L417`, `#L466` | 좌측 목록 컨테이너 `border rounded-md`, 항목 버튼 `rounded` | 다이얼로그(`rounded-none`)와 라운딩 불일치 |
| `PageStructDialog`<br/>(`apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx`) | `#L756` | `rounded border bg-muted/50` | `rounded` 사용 |

---

## 2. 목표 설계

### 2.1 `TextStyleCategoryEditor` 정합화

파일: `packages/layout-editor/src/components/text-style/text-style-category-editor.tsx`

1. **외곽 루트 & `headerSlot` 간격 통일**
   - 루트 `div`: `flex flex-col gap-3 min-w-0` (기존 `gap-2.5` → 다른 탭과 유사한 여백 리듬으로 조정, `className` 병합 유지).
   - `headerSlot` 래퍼: `<div className="border-b pb-2.5">` → **`<div>{headerSlot}</div>`** (불필요한 `border-b` 제거. 바로 아래 카테고리 패널의 상단 `border`와 이중 경계선이 생기지 않도록 해, `기본 설정` 탭의 상단 `Select`와 동일한 시각적 흐름으로 맞춘다).
2. **카테고리 패널 배경색 & 라운딩 통일**
   - 패널 컨테이너 (`#L284`):
     - 기존: `flex border rounded-md overflow-hidden min-h-60 bg-background`
     - 변경: `flex flex-1 border border-border rounded-none overflow-hidden min-h-60`
     - `bg-background`를 제거해 부모 표면(`DialogContent`의 `bg-popover` `#535353`, 또는 인스펙터/프리셋 에디터의 카드 배경)을 그대로 따르도록 한다.
     - `flex-1`을 부여해 부모가 높이를 주면(예: `className="h-full"` 또는 `flex-1`) 좌측 카테고리 영역이 빈 여백 없이 자연스럽게 늘어난다. (단독 호출 시에는 `min-h-60`으로 기존 최소 높이를 유지한다.)
   - 좌측 `<nav>` (`#L288`):
     - 기존: `w-36 shrink-0 border-r bg-muted/30 p-1.5 flex flex-col gap-0.5`
     - 변경: `w-36 shrink-0 border-r border-border bg-muted/30 p-1.5 flex flex-col gap-0.5` (`bg-popover` 위에서 `bg-muted/30`은 은은한 영역 구분만 제공).
   - 카테고리 버튼 (`#L306`):
     - `rounded` → `rounded-none`
   - 필드 카운트 배지 (`#L320`):
     - `rounded` → `rounded-none`
   - 오류 인디케이터 점 (`#L315`):
     - `size-1.5 rounded-full bg-destructive` (6px 원형 상태점은 유지).
   - 우측 폼 헤더 (`#L335`):
     - `border-b border-border/60 pb-1.5`로 경계선을 한 톤 부드럽게 정리.

### 2.2 `TextStylePreviewBox` 및 다이얼로그 미리보기 통일

1. **`TextStylePreviewBox`** (`packages/layout-editor/src/components/text-style/text-style-preview-box.tsx#L112`)
   - `rounded` → `rounded-none` (`flex items-center justify-center overflow-auto rounded-none border bg-muted/50 p-3`).
2. **`PageAddPreview`** (`packages/layout-editor/src/components/dialog/page-add-preview.tsx#L125`)
   - `rounded` → `rounded-none` (`rounded-none border bg-muted/50 p-3 flex items-center justify-center overflow-auto h-130`).
3. **`PageSettingDialog`** (`packages/layout-editor/src/components/dialog/page-setting-dialog.tsx`)
   - `단 설정` 탭 미리보기(`#L263`): `rounded` → `rounded-none`.
   - `텍스트 스타일` 탭 미리보기(`#L332-L339`): `단 설정` 탭 우측과 동일한 구조(`Label("미리보기")` + 동일 최소 높이)로 감싼다.
     ```tsx
     <div className="flex flex-col gap-2" data-testid="page-setting-text-preview">
       <Label className="text-sm font-medium">미리보기</Label>
       <TextStylePreviewBox
         textStyle={draft.textStyle}
         paragraphStyle={draft.paragraphStyle}
         styleName={draft.styleName}
         styles={docResources.styles}
         colors={docResources.colors}
         idPrefix="page-setting-text-preview"
         className="flex-1 min-h-[500px]"
       />
     </div>
     ```
     (참고: `COLUMN_PREVIEW_HEIGHT = 500`이므로 `style={{ minHeight: `${COLUMN_PREVIEW_HEIGHT}px` }}`로 상수를 재사용하면 매직 넘버 규칙 `RULES.md#code-standards`에도 부합한다.)
   - `텍스트 스타일` 탭 좌측 `TextStyleCategoryEditor`에는 `className="h-full"` 또는 `flex-1`을 전달하지 않거나 필요 시 상단 정렬(`items-start` vs `stretch`)을 확인해 우측 500px 높이와 어색하지 않게 맞춘다:
     - `grid-cols-[3fr_2fr]`의 좌측 컬럼을 `flex flex-col`로 두거나 `TextStyleCategoryEditor`에 `className="h-full"`을 전달하면 좌·우 높이가 나란히 정렬된다. 단, `TextStyleCategoryEditor` 내부 폼이 `min-h-60` 이상일 때 하단 여백이 과도하게 비지 않도록 `TextStyleCategoryEditor`의 우측 폼이 상단에 자연스럽게 위치하고 좌측 `<nav>`가 끝까지 이어지게 한다.
4. **`DocumentSpecDialog`** (`packages/layout-editor/src/components/dialog/document-spec-dialog.tsx`)
   - `텍스트 스타일` 탭 우측(`#L447-L455`): `DocumentSpecPreview`와 동일하게 `Label("미리보기")` + `flex-1` 래퍼를 추가한다.
     ```tsx
     {activeTab === 'style' ? (
       <div className="flex flex-col gap-2" data-testid="page-dialog-text-preview">
         <Label className="text-sm font-medium">미리보기</Label>
         <TextStylePreviewBox
           textStyle={styleDraft.textStyle}
           paragraphStyle={styleDraft.paragraphStyle}
           styleName={styleDraft.styleName}
           styles={docResources.styles}
           colors={docResources.colors}
           idPrefix="doc-spec-text-preview"
           className="flex-1"
         />
       </div>
     ) : ( ... )}
     ```
   - `DocumentSpecPreview` (`#L535`): `rounded` → `rounded-none`.
5. **`PageAddDialog` / `MasterPageDialog`**
   - `PageAddForm` (`packages/layout-editor/src/components/dialog/page-add-form.tsx#L175`) 및 `MasterPageDialog` (`packages/layout-editor/src/components/dialog/master-page-dialog.tsx#L399`):
     - `TabsContent value="style"`가 `flex flex-col gap-4`를 사용 중이며, `TextStyleCategoryEditor`에서 `headerSlot`의 `border-b`, `bg-background`, `rounded-md`가 제거되면 `기본 설정` / `단 설정` 탭과 동일한 표면 색상·각진 모서리·여백 리듬으로 자연스럽게 어우러진다.
     - `TabsContent value="style"`에서 `TextStyleCategoryEditor`에 `className="flex-1"`을 전달하면 우측 `PageAddPreview`(`h-130`) 높이와 균형을 맞출 수 있다. (단, `MasterPageDialog`는 하단에 `syncConnectedPages` 체크박스가 있으므로 `flex-1`이 체크박스를 밀어내지 않는지 확인한다 — `Tabs`가 `flex-1`이 아니면 `min-h-60` 기반으로도 충분하므로, `PageAddForm` / `MasterPageDialog`에서는 `flex-1` 적용 시 레이아웃 오버플로가 없는지 확인 후 적용한다.)
6. **`NamedStyleDialog`** (`packages/layout-editor/src/components/dialog/named-style-dialog.tsx`)
   - `#L417`: 좌측 스타일 목록 컨테이너 `border rounded-md` → `border rounded-none`
   - `#L466`: 스타일 목록 아이템 버튼 `rounded` → `rounded-none`
7. **`PageStructDialog`** (`apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx`)
   - `#L756`: 빈 미리보기 박스 `rounded border bg-muted/50` → `rounded-none border bg-muted/50`
   - `TextStyleCategoryEditor`의 변경사항(`bg-background` 제거, `rounded-none`)이 자동 반영된다.

---

## 3. 작업 단위 (Work Units)

### Unit 1: 공용 텍스트 스타일 컴포넌트 정합화
- **수정 파일:**
  - `packages/layout-editor/src/components/text-style/text-style-category-editor.tsx`
  - `packages/layout-editor/src/components/text-style/text-style-preview-box.tsx`
- **체크리스트:**
  - [ ] `TextStyleCategoryEditor`: `bg-background` 제거, `rounded-md`/`rounded` → `rounded-none`, `headerSlot` 래퍼의 `border-b pb-2.5` 제거.
  - [ ] `TextStyleCategoryEditor`: 외곽 패널에 `flex-1` 적용해 부모 높이에 맞게 확장 가능하도록 조정.
  - [ ] `TextStylePreviewBox`: `rounded` → `rounded-none`.

### Unit 2: 페이지/문서/마스터 다이얼로그 배치 및 미리보기 통일
- **수정 파일:**
  - `packages/layout-editor/src/components/dialog/page-setting-dialog.tsx`
  - `packages/layout-editor/src/components/dialog/document-spec-dialog.tsx`
  - `packages/layout-editor/src/components/dialog/page-add-preview.tsx`
  - `packages/layout-editor/src/components/dialog/named-style-dialog.tsx`
  - `apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx`
- **체크리스트:**
  - [ ] `PageSettingDialog`: `텍스트 스타일` 탭 우측 `TextStylePreviewBox`에 `Label("미리보기")` + `style={{ minHeight: `${COLUMN_PREVIEW_HEIGHT}px` }}` 래퍼 적용, `단 설정` 탭 미리보기 `rounded` → `rounded-none`.
  - [ ] `DocumentSpecDialog`: `텍스트 스타일` 탭 우측 `TextStylePreviewBox`에 `Label("미리보기")` + `className="flex-1"` 래퍼 적용, `DocumentSpecPreview` `rounded` → `rounded-none`.
  - [ ] `PageAddPreview`: `rounded` → `rounded-none`.
  - [ ] `NamedStyleDialog`: 좌측 목록 컨테이너 및 아이템 버튼 `rounded-md`/`rounded` → `rounded-none`.
  - [ ] `PageStructDialog`: 빈 미리보기 박스 `rounded` → `rounded-none`.

### Unit 3: 테스트 보강 및 검증
- **대상 테스트 파일:**
  - `packages/layout-editor/src/components/text-style/text-style-category-editor.test.tsx`
  - `packages/layout-editor/src/components/dialog/page-setting-dialog.test.tsx`
  - `packages/layout-editor/src/components/dialog/page-add-dialog.test.tsx`
  - `packages/layout-editor/src/components/dialog/master-page-dialog.test.tsx`
  - `packages/layout-editor/src/components/dialog/text-style-dialog.test.tsx`
  - `apps/cts/layout/src/components/page-struct/page-struct-dialog.test.tsx`
- **추가 검증 항목:**
  - `TextStyleCategoryEditor`가 `bg-background` 및 `rounded-md`를 포함하지 않고 `rounded-none`을 사용하는지 검증.
  - `PageSettingDialog`의 `텍스트 스타일` 탭 전환 시 `data-testid="page-setting-text-preview"` 내부에 `"미리보기"` 라벨이 렌더링되는지 검증.
  - `DocumentSpecDialog`의 `텍스트 스타일` 탭 전환 시 `data-testid="page-dialog-text-preview"` 내부에 `"미리보기"` 라벨이 렌더링되는지 검증.

---

## 4. 검증 명령어

구현 완료 후 아래 명령어를 순서대로 실행해 모두 통과해야 한다.

```bash
# 1. layout-editor 타입체크 및 관련 테스트
pnpm --filter @publix/layout-editor exec tsc --noEmit
pnpm --filter @publix/layout-editor exec vitest run \
  src/components/text-style/text-style-category-editor.test.tsx \
  src/components/dialog/page-setting-dialog.test.tsx \
  src/components/dialog/page-add-dialog.test.tsx \
  src/components/dialog/master-page-dialog.test.tsx \
  src/components/dialog/text-style-dialog.test.tsx

# 2. cts/layout 타입체크 및 관련 테스트
pnpm --filter @publix/cts-layout exec tsc --noEmit
pnpm --filter @publix/cts-layout exec vitest run \
  src/components/page-struct/page-struct-dialog.test.tsx \
  src/components/text-style-preset/text-style-preset-editor.test.tsx
```
