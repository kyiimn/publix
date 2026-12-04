# @publix/layout-editor — 인앱 스타일·색상 편집 (Named Style / CMYK Swatch)

**상태:** 구현 완료 (2026-11-29)
**관련:** `layout-element` [`NAMED_STYLE.md`](../../layout-element/docs/NAMED_STYLE.md) (7층 해석·`characterStyleName`·`paragraphs[]`) · [`FEATURES.md`](./FEATURES.md) (`styleAndColorEditing` 게이팅) · [`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md) (문서 열기 조건부 시드)

편집 화면(`LayoutEditor`)에서 명명 스타일(문단/문자)과 자유 CMYK 색상 스와치를 문서 내부에서 편집할 수 있게 하는 기능이다. 이와 함께 기존의 **`host-wins`** 리소스 모델(문서 로드 때마다 어드민 값을 덮어씀)을 **`document-wins`** 모델(문서 내 정의 우선, 0개 항목만 열기 시 1회 어드민 시드)로 전환한다.

---

## 1. 핵심 불변식 (Invariants)

이 기능의 동작은 다음 8가지 계약으로 고정되어 있다. 회귀 수정 시 반드시 유지한다.

1. **문서 열기 시점의 독립 조건부 시드 (`Seed-On-Open Only`)**
   - 문서 열기(`openLayout`, 개판 `handleCopyToEdition`, `<LayoutEditor initialPageData>` 최초 마운트/교체) 시 `DocumentData.styles`와 `DocumentData.colors`를 **각각 독립적으로** 검사한다.
   - `(data.styles?.length ?? 0) === 0`일 때만 어드민 스타일(`EditorResourceRegistry.loadStylePresets()`)로 채우고, `Object.keys(data.colors ?? {}).length === 0`일 때만 어드민 색상(`EditorResourceRegistry.loadColors()`)으로 채운다. 1개 이상이면 문서 값을 그대로 유지한다.
   - 이전 세션에서 스타일/색상을 의도적으로 0개로 비우고 저장했더라도, **다시 열 때 0개면 어드민 기본값을 다시 시드**한다(초기 fallback의 특성).

2. **편집 중 자동 재주입 금지 (`No Auto-Reload During Editing`)**
   - 문서가 열린 뒤 편집 세션 중에는 스타일/색상이 0개가 되어도 어드민 값을 자동으로 불러오지 않는다.
   - 기존 `apps/cts/layout`의 `window focus` / `document visibilitychange` 기반 자동 재주입(`reloadStyleResources`)은 제거되었다. 편집 중 어드민 값을 가져오는 유일한 경로는 두 다이얼로그(색상·스타일)의 명시적 `초기화` 버튼뿐이다.

3. **수동 어드민 동기화 (`Explicit Admin Sync`)**
   - 명명 스타일 다이얼로그의 "초기화"는 `loadStylePresets()`로 스테이징을 어드민 스타일셋으로 교체하며, 문서 확정은 `저장`에서 수행한다(§6).
   - 색상 다이얼로그의 "초기화"는 `loadColors()`로 스테이징을 어드민 색상셋으로 교체하며, 문서 확정은 `저장`에서 수행한다(§7).
   - 두 액션 모두 명시적 편집이므로 확정 시 Undo/Redo 스냅샷(`pushSnapshot`)에 기록되고 `onDirtyChange`를 발화한다.

4. **문서 색상 단일 소스 (`Single Source of Truth`)**
   - `<LayoutEditor>` 내부의 모든 색상 선택 UI는 어드민 로더를 직접 호출하지 않고 **`pageData.colors`에서 파생된 `colorOptions`를 `DocumentResourcesContext`로 구독**한다(§4).
   - 편집 중 색상이 0개가 되면 목록도 즉시 `[]`가 되며 어드민 폴백이 없다. 단, `<LayoutEditor>` 밖 단독 마운트 다이얼로그(테스트 등, `hasDocumentContext === false`)는 하위 호환을 위해 기존처럼 `loadColors()`로 폴백한다.

5. **브라우저 `ColorRegistry` · 엔진 · PDF 100% 패리티**
   - `DocumentData.colors`는 `0~255` 바이트 스케일의 `CMYKColorSet`(`Record<string, { c; m; y; k }>`)이다. UI는 `0~100%` 정수 퍼센트로 입력·표시하고 저장/표시 시 상호 변환한다(§5).
   - 문서 로드(`LayoutDocumentElement.data` setter), 인앱 수정(`updateStyleResources`), Undo/Redo 복원(`restoreSnapshot`) 모든 경로에서 `ColorRegistry.getInstance().init(colors)`가 문서 색상으로 즉시 동기화된다. 색상 이름은 같고 CMYK 값만 바뀐 경우에도 텍스트 장식선·캔버스·프레임/표 셀 배경·보더가 캐시 없이 즉시 재렌더링된다.

6. **7층 해석 모델에 부합하는 Clear Overrides & Redefine Style** — §8. `NAMED_STYLE.md` §4.2/§9A.1의 7층 우선순위(`① inheritStyle → ② frame styleName → ③ frame textStyle/paragraphStyle → ④ block styleName → ⑤ block paragraphStyle/textStyle → ⑥ run characterStyleName → ⑦ run inlineStyle`)를 그대로 따른다.

7. **직렬화 Byte-Identity 및 `omit-when-empty`**
   - `styles`가 `[]`이거나 `colors`가 `{}`이면 직렬화에서 `styles`/`colors` 키 자체를 생략(`delete`)한다. `NamedStyleDefinition` 내부 `textStyle`/`paragraphStyle`도 `undefined` 필드 키를 제거하고, 전부 비면 키를 생략한다.

8. **피처 플래그 게이팅 (`styleAndColorEditing`)** — §2.

---

## 2. 피처 플래그 게이팅

`LayoutEditorFeatures.styleAndColorEditing?: boolean` — 이 값이 `false`면 인앱 스타일/색상 편집 진입점(문단/문자 스타일 관리·Clear Overrides·Redefine Style·색상 관리)이 전부 비노출되어 기존 CTS 리본 UI와 100% 동일하게 유지된다.

- `NEWSPAPER_PROFILE`: `styleAndColorEditing: false` (운영 CTS 비노출)
- `DTP_PROFILE` / `DEFAULT_FEATURES`: `styleAndColorEditing: true`
- `apps/cts/layout`은 개발 모드(`import.meta.env.DEV`)에서 `true`를 전달해 개발·검증 가능하게 하고, 프로덕션 빌드에서는 `false`로 비활성화한다.

상세 게이팅 규칙은 [`FEATURES.md`](./FEATURES.md)를 따른다(조건부 렌더링만, `useEditorFeatures()` 단일 소스).

---

## 3. `document-wins` 조건부 시드

시드 로직은 `src/components/util/layout-editor-utils.ts`의 `seedStyleResourcesIfMissing(data, adminStyles, adminColors)`가 단일 지점이다. 문서 `styles`/`colors`가 0개인 항목만 어드민 값으로 채우고, 문서 값이 있으면 보존하며, 어드민 값도 비어 있으면 키를 생략한다(원본 `data`는 변이하지 않음).

호스트(`apps/cts/layout`)는 `injectHostStyleResources(pageData)`에서 `seedStyleResourcesIfMissing`을 사용해 문서 열기 시 1회 조건부 시드를 수행하고, 시드 결과를 `ColorRegistry.getInstance().init()`로 동기화한다. 호스트 책임과 기존 자동 재주입 제거 배경은 [`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md) §11을 본다.

`<LayoutEditor>` 내부(`layout-editor.tsx`)도 `initialPageData` 변경 시 1회 조건부 시드를 수행한다 — 이 로직은 오직 문서 열기 시점에만 실행되며, 편집 중 `pageData.styles`/`colors`가 0개가 되어도 재실행되지 않는다.

---

## 4. 문서 색상 단일 소스 (`DocumentResourcesContext`)

`src/contexts/document-resources-context.tsx`가 현재 문서 리소스의 단일 소스다. `LayoutEditor` 루트가 `DocumentResourcesProvider`를 마운트하고, 하위 컴포넌트는 `useDocumentResources()`로 조회한다.

```ts
type DocumentResourcesContextValue = {
  hasDocumentContext: boolean;                    // LayoutEditor 내부 공급 여부 (false = 단독 마운트)
  colorOptions: ColorOption[];                   // pageData.colors에서 파생 (단일 소스)
  colors: CMYKColorSet;                          // pageData.colors ?? {}
  styles: NamedStyleDefinition[];                // pageData.styles ?? []
  openNamedStyleDialog?: (initialTab?, initialStyleName?) => void;
  openCmykSwatchDialog?: () => void;
};
```

색상 소비 컴포넌트(리본 글자색/밑줄색/취소선색/외곽선색, 프레임 배경·테두리, 표 선·셀·대각선, 스타일/면/규격 다이얼로그, `use-page-style-options.ts`)는 `hasDocumentContext === true`면 `colorOptions`를 즉시 소비하고, `false`일 때만 `EditorResourceRegistry.loadColors()`로 폴백한다.

---

## 5. CMYK `0~100%` ↔ `0~255` 변환

`src/components/util/layout-editor-utils.ts`:

| 유틸 | 역할 |
| --- | --- |
| `cmykColorSetToOptions(colors)` | `CMYKColorSet`(0~255) → `ColorOption[]`(UI) |
| `colorOptionsToCmykColorSet(options)` | `ColorOption[]` → `CMYKColorSet`(0~255, 저장) |
| `stylePresetsToDefinitions(presets)` | 어드민 프리셋 → `NamedStyleDefinition[]` |
| `cmykPercentToByte(percent)` | `Math.round((percent / 100) * 255)` (0~100 클램프) |
| `cmykByteToPercent(byte)` | `Math.round((byte / 255) * 100)` (0~255 클램프) |
| `sanitizePartialStyle(style)` | `undefined` 값 키 제거, 빈 객체면 `undefined` |

`cmykPercentToByte(50) === 128`, `cmykByteToPercent(128) === 50`의 왕복 관계를 가진다. UI는 `CmykColorPicker`(관리화면 공용, 내부 hex → CMYK 변환)·채널별 그라디언트 슬라이더·`0~100%` 수치 입력을 제공한다(§7). 독립 RGB/HEX 값 입력·이미지/폰트 자산 업로드는 범위 밖이다.

---

## 6. 인앱 명명 스타일 관리 (`named-style-dialog.tsx`)

`src/components/dialog/named-style-dialog.tsx`가 문단/문자 스타일 CRUD를 담당한다. 색상 다이얼로그와 동일한 **스테이징(staging) → 확정(commit)** 2단계 모델이다(§7) — 우측 폼의 `적용`은 좌측 목록(`stagedStyles`)에만 반영하고, 하단 `저장`이 스테이징 전체를 문서에 확정한다.

- **탭**: 문단(`type !== 'character'`) / 문자(`type === 'character'`).
- **CRUD**: 생성(중복 없는 기본 이름)·복제(`{원래이름} 사본`)·삭제·이름/`basedOn`/`sort`/속성 편집. 생성/복제/삭제는 스테이징에만 반영된다.
- **`basedOn` 순환 방지**: 자기 자신 및 `basedOn` 체인을 따라 자기 자신에 도달하는 스타일을 후보에서 제외한다.
- **이름 유효성**: 빈 문자열 불가, 동일 타입 내 `styleNamesEqual` 기준 중복 불가. 이름 변경 시 해당 스타일을 `basedOn`으로 참조하던 동일 타입 자식들의 `basedOn`도 함께 갱신한다.
- **속성 편집**: `TextStyleCategoryEditor`(`allowUnset`) 재사용. 문자 스타일은 `mode="character"`로 문단/목록/조판 카테고리를 완전히 숨기며 적용 시 `paragraphStyle` 제외. `"선택안함"`/`카테고리 초기화`(`undefined`)는 `sanitizePartialStyle`로 키를 제거해 `basedOn`/문서 기본값을 상속받게 한다. 선택 없음 시 폼은 표시되되 전체 컨트롤이 `disabled`다.
- **`적용`** (편집 영역, outline): 현재 드래프트를 `stagedStyles`에 생성/수정한다(이름 변경 시 자식 `basedOn` 갱신 포함). 이 시점까지 문서는 변경되지 않는다.
- **`저장`** (푸터, primary): `onStylesChange(stagedStyles)`를 1회 호출해 문서에 확정한다. 스테이징에 변경이 없으면(`dirty` false) `disabled`.
- **`초기화`** (푸터 좌측): `loadStylePresets()` → `stylePresetsToDefinitions`로 스테이징을 어드민 스타일셋으로 교체한다(색상은 보존, 확정은 `저장`에서).
- **닫기 확인**: 미저장 변경(스테이징 ≠ 문서 `styles`)이 있는 상태에서 닫기를 시도하면 `저장하지 않고 닫기 / 저장 / 취소` 확인창이 뜬다.

---

## 7. 인앱 색상(CMYK) 관리 다이얼로그 — 2단계 편집 (`cmyk-swatch-dialog.tsx`)

색상 편집은 **스테이징(staging) → 확정(commit)** 2단계로 동작한다. 우측 편집 폼의 `적용`은 좌측 목록(로컬 스테이징)에만 반영하고, 하단 `저장`이 스테이징 전체를 문서에 확정한다.

- **편집 폼**: 관리화면(`/admin`)과 동일한 `CmykColorPicker`(내부 hex → CMYK 변환) + 채널별 그라디언트 슬라이더·`0~100%` 수치 입력. 미리보기 스와치는 `cmykToHex`로 실시간 표시한다.
- **`적용`** (편집 영역, outline): 현재 드래프트(이름·CMYK)를 `stagedColors`에 upsert한다. 이름이 바뀌면 `{from, to}` rename을 누적 기록한다. 이 시점까지 문서는 변경되지 않는다.
- **`저장`** (푸터, primary): `onColorsChange(stagedColors, renames[])`를 1회 호출해 문서에 확정한다(단일 Undo 스냅샷 + dirty 1회). 스테이징에 변경이 없으면 `disabled`.
- **`초기화`** (푸터 좌측): `loadColors()`로 스테이징을 어드민 색상셋으로 교체한다(rename 기록 초기화, 확정은 `저장`에서).
- **`삭제`**: 목록 행 삭제는 스테이징에만 반영되며, 관련 rename 기록도 함께 정리한다.
- **닫기 확인**: 미저장 변경(스테이징 ≠ 문서 `colors`)이 있는 상태에서 닫기를 시도하면 `저장하지 않고 닫기 / 저장 / 취소` 확인창이 뜬다.

### 7.1 이름 변경 참조 재기록 (다건)

스와치 이름 변경은 세션 동안 `CmykColorRename[]`(`{from, to}`)으로 누적되어 `저장` 시 부모로 전달된다. 부모 `commitStyleResourcesChange`는 `renamedColors[]` 옵션으로 받아 `renameColorInDocumentData`를 **순차 적용**하므로 A→B→C 같은 연쇄 이름 변경도 문서 내 참조를 올바르게 재기록한다.

---

## 8. Clear Overrides & Redefine Style

오버라이드 소거와 스타일 재정의는 `layout-element` 엔진의 공개 API로 수행되고, `layout-editor`가 Undo 스냅샷·선택 스타일 재계산과 연결한다.

### 8.1 Clear Overrides (오버라이드 지우기)

- **문단 오버라이드 소거**: 대상 프레임(레이아웃 선택 모드) 또는 대상 문단 블록 범위(텍스트 포커스 모드)의 로컬 `textStyle`·`paragraphStyle`과 인라인 런의 raw `TextInlineStyle` 오버라이드를 제거하되, `styleName`·`characterStyleName`·`variable`은 보존한다.
- **문자 오버라이드 소거**: 포커스 선택 범위(또는 커서 소속 동일 `characterStyleName` 연속 런)의 인라인 `TextInlineStyle`만 제거하고 `characterStyleName`은 보존한다.

### 8.2 Redefine Style (현재 서식으로 재정의)

선택된 프레임/문단 블록(또는 문자 런)의 누적 로컬 오버라이드 패치를 추출해 `DocumentData.styles`의 해당 `(type, styleName)` 정의에 병합한 뒤, 대상의 로컬 오버라이드를 소거하고 `updateStyleResources`를 호출한다.

- 재정의 직후 대상의 렌더링 외형은 변하지 않으면서 `+` 오버라이드 표시가 사라지고, 같은 스타일을 참조하는 문서 내 다른 프레임/문단/런에 즉시 전파된다.
- 단일 Undo(`Ctrl+Z`)로 스타일 정의와 로컬 오버라이드가 동시에 복원된다.

### 8.3 편집기 연동

`layout-editor.tsx`가 `handleClearParagraphOverrides` / `handleClearCharacterOverrides` / `handleRedefineParagraphStyle` / `handleRedefineCharacterStyle`을 제공하고, 각각 `syncPageDataFromElement` + `pushSnapshot` + `recomputeAllStyles`로 문서 상태·히스토리를 원자적으로 갱신한다. 인앱 스타일/색상 변경은 `commitStyleResourcesChange(nextStyles, nextColors)`가 `updateStyleResources` + `pushSnapshot` + `onDirtyChange`를 한 번에 수행한다. 색상 이름 변경은 `renamedColors[]` 옵션으로 참조 재기록을 함께 수행한다(§7.1).

---

## 9. 엔진 API 표면 (`layout-element`)

인앱 편집이 소비하는 엔진 공개 API(수정은 `layout-element` 영역이며 별도 승인 규정):

| API | 위치 | 역할 |
| --- | --- | --- |
| `EditManager.clearParagraphStyleOverrides(): boolean` | `src/edit/edit-manager.ts` | 포커스/레이아웃 선택 대상의 문단 오버라이드 소거 |
| `EditManager.clearCharacterStyleOverrides(): boolean` | `src/edit/edit-manager.ts` | 포커스 대상의 문자 인라인 오버라이드 소거 |
| `EditManager.extractStyleOverrideForRedefine(targetType): RedefineStylePayload \| null` | `src/edit/edit-manager.ts` | 현재 오버라이드 패치 추출 |
| `clearInlineStyleOverridesInRange(runs, start, end)` | `src/edit/run-map.ts` | 구간 런의 `TextInlineStyle`만 제거(`characterStyleName`·`variable` 보존) |
| `LayoutDocumentElement.updateStyleResources(styles, colors)` | `src/components/layout/document.element.ts` | DOM·엔진·`ColorRegistry` 동기화 + omit-when-empty |
| `LayoutTextFrameElement.refreshStyleResources()` | `src/components/layout/text-frame.element.ts` | CMYK 값 변경 시 `resetIncrementalState()`로 캐시 무효화 |
| `mergeMasterCanvasData` | `src/engine/master-ops.ts` | 마스터 편집 빈 `styles`/`colors` 소거 반영 |

```ts
type RedefineStylePayload = {
  targetType: 'paragraph' | 'character';
  styleName: string;
  textStylePatch: Partial<TextStyle>;
  paragraphStylePatch: Partial<ParagraphStyle>;
};
```

---

## 10. 파일 맵

| 영역 | 파일 |
| --- | --- |
| 피처 플래그 | `src/components/features/features.ts` (`styleAndColorEditing`) |
| 단일 소스 컨텍스트 | `src/contexts/document-resources-context.tsx` |
| CMYK/시드/정규화 유틸 | `src/components/util/layout-editor-utils.ts` |
| 명명 스타일 다이얼로그 | `src/components/dialog/named-style-dialog.tsx` |
| CMYK 스와치 다이얼로그 | `src/components/dialog/cmyk-swatch-dialog.tsx` |
| 편집기 통합(시드·커밋·핸들러·Provider) | `src/components/layout-editor.tsx` |
| 리본 진입점 | `src/components/ribbon/text-style-ribbon-group.tsx` · `frame-ribbon-group.tsx` · `table-ribbon-group.tsx` |
| 호스트 조건부 시드·게이팅 | `apps/cts/layout/src/routes/editor/{-$uid}.tsx` 등 |

---

## 11. 유지 불변식 (DO NOT)

1. 편집 중 `pageData.colors`/`styles`가 비어 있다고 해서 `EditorResourceRegistry.loadColors()` / `loadStylePresets()`를 자동 호출해 채우지 않는다.
2. 문서에 이미 1개 이상의 `styles`/`colors`가 저장되어 있으면 어드민 값으로 덮어쓰지 않는다(`document-wins`).
3. 색상 편집은 순수 CMYK(`0~100%` ↔ `0~255`) 기준이다. `CmykColorPicker`는 시각 선택 편의를 위한 CMYK 래핑(내부 hex → CMYK 변환)이며, 독립 RGB/HEX 값 입력·이미지/폰트 자산 업로드는 범위 밖이다.
4. Clear Overrides는 `characterStyleName`·`variable`을 날리는 단순 평탄화로 구현하지 않는다.
5. Redefine Style은 로컬 오버라이드 소거와 다른 참조 프레임 재레이아웃 전파를 함께 수행해야 한다(반쪽 구현 금지).
6. CMYK 값 변경 시 `ColorRegistry`·텍스트 프레임 캔버스/장식선 캐시를 갱신하지 않아 옛 색상이 남는 구현 금지.
7. 환경변수는 Vite 클라이언트에서 `import.meta.env`로 참조한다(`process.env` 금지).

---

## 12. 프레임 속성(도형·직선·테두리·배경·레이어) 편집

프레임/객체 속성 편집은 별도 문서 [`FRAME_PROPERTIES.md`](./FRAME_PROPERTIES.md)로 이동했다 — `FrameStyleCategoryEditor` + `FrameStyleInspectorPane`(`'속성'` 탭) + 원자 섹션 6종. 도형(`rect`/`ellipse`) 상호배타·직선(`shape: 'line'`) 7필드 행동 계약은 그 문서 §9를 참조한다.

---

## 14. 글머리 기호·번호 매기기(목록) 및 다음 스타일(`nextStyle`) 편집 UI

> 구 `docs/BULLETS_AND_NUMBERING_DESIGN.md`(§8)와 `docs/INDESIGN_LISTS_AND_NEXT_STYLE_DESIGN.md`(§6)는 구현·검증 완료 후 이 섹션(UI 계약)으로 흡수·제거되었다. 엔진 계약은 `layout-element` `TEXT_ENGINE.md` §31·§32, 명명 스타일 계약은 `NAMED_STYLE.md` §9B, 피처 게이팅은 `FEATURES.md`를 참조.

### 14.1 목록(`listStyle`) 문단 컨트롤

`features.lists === true`일 때 `TextStyleCategoryEditor`/`TextStyleInspectorPane`/`TextStyleRibbonGroup`의 문단 영역에 다음 컨트롤을 노출한다(`text-style.ts`의 `ParagraphStyleSetting`/`DEFAULT_PARAGRAPH_STYLE_SETTING`에 `listStyle?: ListStyleConfig` 추가):

- **글머리 기호 토글**(`•` 기본) / **번호 매기기 토글**(`1.` 기본)
- **목록 유형 드롭다운**(`•`/`1.`/`a.`/`A.`/`i.`/`I.` + 계층형 번호(`1.1.`) 토글 + 시작 번호(`startAt`) 입력)
- **목록 수준 증가/감소 버튼**(`level +1`/`-1` — `EditManager.indentList` 연동)
- **마커 정렬(`left`/`center`/`right`) 및 간격(`indentMm`/`gapMm`) 세부 설정**(패널/팝오버)

명명 스타일(`NamedStyleDialog`)의 문단 스타일 편집에서도 `listStyle`을 설정할 수 있어 `"제목 1"`(`1.`), `"제목 2"`(`1.1.`) 같은 계층형 번호를 명명 스타일로 재사용할 수 있다.

### 14.2 명명 목록(`listName`) 및 목록 정의 관리

- `ListStyleEditor`(text-style-panel.tsx)에 `features.lists === true`일 때 `listName` 선택/입력 컨트롤 추가: `DocumentData.lists`에서 목록 이름을 가져오는 드롭다운 + 새 이름 직접 입력(또는 `[지역 목록(이어쓰기 안 함)]` = `undefined`).
- 목록 정의 관리(`DefineListsDialog`): `DocumentData.lists` CRUD(추가/삭제/이름변경, `continueAcrossStories`/`continueAcrossPages` 체크박스). `LayoutEditor`에서 `lists` 변경 시 `DocumentData.lists` 갱신 + `documentElement.data`/`updateListDefinitions`로 엔진 반영.

### 14.3 다음 스타일(`nextStyle`) Select

`NamedStyleDialog` 문단 스타일 탭에서 `기반 스타일(basedOn)` 아래 `다음 스타일(nextStyle)` Select — `[동일 스타일 유지]` + 동일 타입 스타일 목록. 순환 허용·이름 변경 연쇄 갱신·삭제 정리는 `NAMED_STYLE.md` §9B가 소유한다.

### 14.4 에이전트 DTO(`@publix/dto`)

- `packages/dto/src/agent/tool-catalog.ts`: `layout.text.style` 및 `layout.styles.list` 설명에 `paragraphStyle.listStyle`(`type`/`bulletChar`/`level`/`hierarchical`/`format`/`startAt`/`indentMm`/`gapMm`/`markerAlign`/`markerStyle`/`listName`) 및 `NamedStyleDefinition.nextStyle` 스펙 문서화.

---

## 15. InDesign 스타일 옵션 UI (`TextStyleCategoryEditor`) 및 페이지/마스터/어드민 `styleName`

> 구 `docs/TEXT_STYLE_INDESIGN_UI_PLAN.md`(설계·작업 계획)와 `docs/TEXT_STYLE_DIALOG_HARMONY_PLAN.md`(시각·배치 정합화)는 구현·검증 완료 후 이 섹션 및 §16으로 흡수·제거되었다.

구 3열 평탄화 `TextStylePanel` 대신 InDesign Style Options 구조의 단일 공용 편집기로 개편했다. 공용 원자 컨트롤은 `packages/layout-editor/src/components/text-style/` 아래에 모여 있다:

- **`useStyleDraftState`** (`use-style-draft-state.ts`): `{ textStyle, paragraphStyle, styleName }` 상태와 `patchTextStyle`/`patchParagraphStyle`/`setStyleName`/`clearOverrides`/`reset(initial)`를 제공한다. `PageSettingDialog`·`PageStructDialog` 등의 25개 개별 `useState` 보일러플레이트를 대체한다.
- **`TextStylePreviewBox`** (`text-style-preview-box.tsx`): `60×120mm` 실시간 미리보기 문서 빌드 + `LayoutProvider` + `ReadyLayoutDocument` 렌더링. `namedStyleName`·문서 `styles`를 넘기면 명명 스타일 해석값 + 로컬 오버라이드를 반영해 즉시 렌더링한다.

### 15.1 `TextStyleCategoryEditor` — 좌측 카테고리 + 우측 단일 폼

6개 카테고리(`TextStyleCategoryId`: `basic`/`advanced`/`decoration`/`spacing`/`list`/`composition`)를 좌측 고정 사이드 내비게이션(`w-36 shrink-0 border-r`) + 우측 단일 카테고리 폼(`flex-1 min-w-0`)으로 렌더한다:

| 카테고리 | 범위 | 필드 |
| --- | --- | --- |
| `기본 문자 서식` | text | 글꼴(`fontFamily`) · 굵기(`fontWeight`, 합성) · 기울임(`fontStyle`, 합성) · 크기(`fontSize`) · 색상(`color` CMYK) |
| `고급 문자 서식` | text | 자간(`letterSpacing`) · 장평(`widthRatio`) · 어간(`spaceRatio`) |
| `장식선·외곽선` | text | 밑줄(`underline`)·취소선(`breakline`)·외곽선(`outline`) + 각 색상(켜짐/`> 0`일 때만 노출) |
| `들여쓰기·간격` | paragraph | 가로/세로 정렬 · 행간(`lineGap`+`lineGapMode`) · 좌/우/첫 줄 들여쓰기 · 문단 앞/뒤 간격 |
| `글머리·번호` | paragraph | `listStyle`(목록 유형·계층·시작 번호·마커 정렬/간격 — `features.lists !== false`일 때만) |
| `조판·금칙처리` | paragraph | 행두걸침 · 행말걸침 · 워드랩 |

- **문자 전용 모드(`mode="character"`)**: `spacing`/`list`/`composition` 카테고리를 좌측 목록에서 완전히 제거한다(비활성 회색 방치가 아님).
- **변경 배지 & 초기화(`allowUnset`)**: 각 카테고리 버튼 우측에 정의된 속성 수 배지, 카테고리 상단 `"이 영역 초기화"` 및 개별 필드 `"해제(undefined)"` — 명명 스타일 정의·다중 선택·어드민 프리셋에서 상속(`undefined`) 복원이 명확하다.
- **상속 힌트**: `inheritedTextStyle`/`inheritedParagraphStyle`(명명 스타일 `basedOn`·페이지 상속) 전달 시 미설정 필드 placeholder로 상속값을 흐리게 안내, 실제 오버라이드 필드는 강조한다.
- **합성 굵기·기울임 유지**: 폰트 패밀리 하위 변형 파일 피커는 제외(패밀리당 단일 TTF, `fontWeight` 400~900·`fontStyle` normal/italic 합성 속성 그대로).

### 15.2 `NamedStyleSelector` — 4상태 명명 스타일 선택기

리본(`TextStyleRibbonGroup`)·상시 스타일 인스펙터 패널(`TextStyleInspectorPane`)·다이얼로그(`TextStyleDialog`·`PageSettingDialog`·`PageAddDialog`·`DocumentSpecDialog`·`MasterPageDialog`·어드민 `PageStructDialog`)가 단일 4상태 모델(`A` 비활성 / `B` `[스타일없음]` / `C` 참조+오버라이드 `+` / `D` 혼합 / `D′` dangling `⚠ (찾을 수 없음)`)과 `...` 액션 메뉴(`오버라이드 지우기`/`현재 서식으로 스타일 재정의`/`다음 스타일과 함께 적용`/`스타일 관리`/`색상 관리`)를 공유한다. `SelectValue`에는 반드시 라벨을 렌더링한다(`RULES.md#select`).

### 15.3 `TextStyleInspectorPane` — 사이드바 `'style'` 상시 패널

- 상단 고정 `NamedStyleSelector` 2개(문단 `styleName` + 문자 `characterStyleName`, 각 `+` 오버라이드 시 `Clear`/`Redefine` 원클릭).
- 접이식 `Collapsible` 아코디언 3개: `문자`(핵심 5항목 + `고급/장식 옵션` 토글) · `문단`(정렬·행간 + `들여쓰기·간격/조판` 토글) · `목록`(`features.lists !== false`).
- 선택 없음 상태 안내 + 문서 명명 스타일 관리 바로가기. 아코디언/토글 상태는 `useEditorPanelState('style')`로 지속화된다.

### 15.4 페이지·문서·마스터·지면구조 기본 `styleName`

- `PageData.styleName`과 `DocumentData.styleName`을 엔진(`page-engine.ts`·`document-engine.ts`·`master-ops.ts`)이 상속 체인(`docDefaults.styleName` → `docDefaults.*` → `page.styleName` → `page.*`)으로 해석한다(`packages/layout-element/docs/NAMED_STYLE.md`).
- `PageSettingDialog`·`PageAddDialog`·`DocumentSpecDialog`·`MasterPageDialog`의 스타일 탭은 모두 `useStyleDraftState` + `TextStyleCategoryEditor` + `NamedStyleSelector` + `TextStylePreviewBox`로 통합되었다(`PAGE_MANAGEMENT.md` "페이지·문서 기본 스타일").

### 15.5 어드민 통합

- `TextStylePresetEditor`가 `TextStyleCategoryEditor` + `TextStylePreviewBox` + `basedOn`/`nextStyle`을 사용하며, 구 `entries` 3단 모달을 제거했다.
- `PageStructDialog`도 `useStyleDraftState` + `TextStyleCategoryEditor` + `NamedStyleSelector`(매체 기본 문단 스타일 `styleName`)로 통합되었다.

---

## 16. 텍스트 스타일 UI · 다이얼로그 시각/배치 정합 규격

`TextStyleCategoryEditor`·`TextStylePreviewBox` 및 이를 품는 다이얼로그(`PageAddDialog`·`PageSettingDialog`·`MasterPageDialog`·`DocumentSpecDialog`)의 다른 탭(`기본 설정`·`단 설정`)과의 시각·구조 정합 규격이다. 기준은 `@publix/ui`의 `DialogContent` 표면(`bg-popover`)·탭/버튼의 각진 모서리(`rounded-none`)다.

### 16.1 표면·모서리·여백 통일

| 대상 | 규격 |
| --- | --- |
| `TextStyleCategoryEditor` 카테고리 패널 | `flex flex-1 border border-border rounded-none overflow-hidden min-h-60` — `bg-background`(`#282828`) 제거(다이얼로그 `bg-popover` 표면을 그대로 따름). `flex-1`로 부모 높이에 확장 가능 |
| `TextStyleCategoryEditor` `headerSlot` 래퍼 | `<div>{headerSlot}</div>` — 구 `border-b pb-2.5` 제거(카테고리 패널 상단 `border`와 이중 경계선 방지) |
| 카테고리 버튼·필드 카운트 배지 | `rounded` → `rounded-none` (오류 인디케이터 점 `size-1.5 rounded-full`은 유지) |
| 좌측 `<nav>` | `w-36 shrink-0 border-r border-border bg-muted/30` (은은한 영역 구분) |
| `TextStylePreviewBox`·`PageAddPreview` | `rounded` → `rounded-none` (`rounded-none border bg-muted/50 p-3`) |
| `NamedStyleDialog` 좌측 목록·아이템 | `rounded-md`/`rounded` → `rounded-none` |
| `PageStructDialog` 빈 미리보기 박스 | `rounded` → `rounded-none` |

### 16.2 다이얼로그 미리보기 레이아웃 통일

- `PageSettingDialog`·`DocumentSpecDialog`의 `텍스트 스타일` 탭 우측은 `단 설정`/`규격` 탭과 동일한 구조 — `Label("미리보기")` + `TextStylePreviewBox` 래퍼(`data-testid="page-setting-text-preview"` / `page-dialog-text-preview`).
- `PageSettingDialog`는 높이를 `COLUMN_PREVIEW_HEIGHT`(= 500) 상수를 재사용해 `style={{ minHeight: \`${COLUMN_PREVIEW_HEIGHT}px\` }}`로 맞춘다(매직 넘버 금지 — `RULES.md#code-standards`).
- `DocumentSpecDialog`는 `className="flex-1"`로 우측 영역을 채운다.

### 16.3 그리드 비율

`PageAddDialog`·`PageSettingDialog`·`MasterPageDialog`·`DocumentSpecDialog`에서 `텍스트 스타일` 탭만 `grid-cols-[3fr_2fr]`(다른 탭은 `grid-cols-[2fr_3fr]`)를 쓰는 것은 텍스트 스타일 폼 폭 확보를 위한 **의도된 사양**이며 유지한다.
