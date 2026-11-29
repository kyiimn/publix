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
   - 기존 `apps/cts/layout`의 `window focus` / `document visibilitychange` 기반 자동 재주입(`reloadStyleResources`)은 제거되었다. 편집 중 어드민 값을 가져오는 유일한 경로는 다이얼로그의 **"어드민 기본값 불러오기"** 버튼뿐이다.

3. **수동 어드민 동기화 (`Explicit Admin Sync`)**
   - 명명 스타일/CMYK 스와치 다이얼로그의 "어드민 기본값 불러오기"는 각각 `loadStylePresets()` / `loadColors()`를 호출해 현재 문서의 `styles` / `colors`만 갱신한다(다른 리소스는 보존).
   - 이 액션은 명시적 편집이므로 Undo/Redo 스냅샷(`pushSnapshot`)에 기록되고 `onDirtyChange`를 발화한다.

4. **문서 색상 단일 소스 (`Single Source of Truth`)**
   - `<LayoutEditor>` 내부의 모든 색상 선택 UI는 어드민 로더를 직접 호출하지 않고 **`pageData.colors`에서 파생된 `colorOptions`를 `DocumentResourcesContext`로 구독**한다(§4).
   - 편집 중 색상이 0개가 되면 목록도 즉시 `[]`가 되며 어드민 폴백이 없다. 단, `<LayoutEditor>` 밖 단독 마운트 다이얼로그(테스트 등, `hasDocumentContext === false`)는 하위 호환을 위해 기존처럼 `loadColors()`로 폴백한다.

5. **브라우저 `ColorRegistry` · 엔진 · PDF 100% 패리티**
   - `DocumentData.colors`는 `0~255` 바이트 스케일의 `CMYKColorSet`(`Record<string, { c; m; y; k }>`)이다. UI는 `0~100%` 정수 퍼센트로 입력·표시하고 저장/표시 시 상호 변환한다(§5).
   - 문서 로드(`LayoutDocumentElement.data` setter), 인앱 수정(`updateStyleResources`), Undo/Redo 복원(`restoreSnapshot`) 모든 경로에서 `ColorRegistry.getInstance().init(colors)`가 문서 색상으로 즉시 동기화된다. 색상 이름은 같고 CMYK 값만 바뀐 경우에도 텍스트 장식선·캔버스·프레임/표 셀 배경·보더가 캐시 없이 즉시 재렌더링된다.

6. **7층 해석 모델에 부합하는 Clear Overrides & Redefine Style** — §7. `NAMED_STYLE.md` §4.2/§9A.1의 7층 우선순위(`① inheritStyle → ② frame styleName → ③ frame textStyle/paragraphStyle → ④ block styleName → ⑤ block paragraphStyle/textStyle → ⑥ run characterStyleName → ⑦ run inlineStyle`)를 그대로 따른다.

7. **직렬화 Byte-Identity 및 `omit-when-empty`**
   - `styles`가 `[]`이거나 `colors`가 `{}`이면 직렬화에서 `styles`/`colors` 키 자체를 생략(`delete`)한다. `NamedStyleDefinition` 내부 `textStyle`/`paragraphStyle`도 `undefined` 필드 키를 제거하고, 전부 비면 키를 생략한다.

8. **피처 플래그 게이팅 (`styleAndColorEditing`)** — §2.

---

## 2. 피처 플래그 게이팅

`LayoutEditorFeatures.styleAndColorEditing?: boolean` — 이 값이 `false`면 인앱 스타일/색상 편집 진입점(문단/문자 스타일 관리·Clear Overrides·Redefine Style·색상(CMYK) 관리)이 전부 비노출되어 기존 CTS 리본 UI와 100% 동일하게 유지된다.

- `NEWSPAPER_PROFILE`: `styleAndColorEditing: false` (운영 CTS 비노출)
- `DTP_PROFILE` / `DEFAULT_FEATURES`: `styleAndColorEditing: true`
- `apps/cts/layout`은 개발 모드(`process.env.NODE_ENV !== 'production'`)에서 `true`를 전달해 개발·검증 가능하게 하고, 프로덕션 빌드에서는 `false`로 비활성화한다.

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

`cmykPercentToByte(50) === 128`, `cmykByteToPercent(128) === 50`의 왕복 관계를 가진다. UI는 순수 CMYK `0~100%` 슬라이더/수치 입력만 제공하며 RGB/HEX 피커는 없다.

---

## 6. 인앱 명명 스타일 관리 (`named-style-dialog.tsx`)

`src/components/dialog/named-style-dialog.tsx`가 문단/문자 스타일 CRUD를 담당한다.

- **탭**: 문단(`type !== 'character'`) / 문자(`type === 'character'`).
- **CRUD**: 생성(중복 없는 기본 이름)·복제(`{원래이름} 사본`)·삭제·이름/`basedOn`/`sort`/속성 편집.
- **`basedOn` 순환 방지**: 자기 자신 및 `basedOn` 체인을 따라 자기 자신에 도달하는 스타일을 후보에서 제외한다.
- **이름 유효성**: 빈 문자열 불가, 동일 타입 내 `styleNamesEqual` 기준 중복 불가. 이름 변경 시 해당 스타일을 `basedOn`으로 참조하던 동일 타입 자식들의 `basedOn`도 함께 갱신한다.
- **속성 편집**: `TextStylePanel` 재사용. 문자 스타일은 `textFrameDisabled`로 문단 섹션 비활성화, 저장 시 `paragraphStyle` 제외. `"선택안함"`(`undefined`)은 `sanitizePartialStyle`로 키를 제거해 `basedOn`/문서 기본값을 상속받게 한다.
- **"어드민 기본값 불러오기"**: `loadStylePresets()` → `stylePresetsToDefinitions` → `onStylesChange(adminStyles)` (색상은 보존).

---

## 7. Clear Overrides & Redefine Style

오버라이드 소거와 스타일 재정의는 `layout-element` 엔진의 공개 API로 수행되고, `layout-editor`가 Undo 스냅샷·선택 스타일 재계산과 연결한다.

### 7.1 Clear Overrides (오버라이드 지우기)

- **문단 오버라이드 소거**: 대상 프레임(레이아웃 선택 모드) 또는 대상 문단 블록 범위(텍스트 포커스 모드)의 로컬 `textStyle`·`paragraphStyle`과 인라인 런의 raw `TextInlineStyle` 오버라이드를 제거하되, `styleName`·`characterStyleName`·`variable`은 보존한다.
- **문자 오버라이드 소거**: 포커스 선택 범위(또는 커서 소속 동일 `characterStyleName` 연속 런)의 인라인 `TextInlineStyle`만 제거하고 `characterStyleName`은 보존한다.

### 7.2 Redefine Style (현재 서식으로 재정의)

선택된 프레임/문단 블록(또는 문자 런)의 누적 로컬 오버라이드 패치를 추출해 `DocumentData.styles`의 해당 `(type, styleName)` 정의에 병합한 뒤, 대상의 로컬 오버라이드를 소거하고 `updateStyleResources`를 호출한다.

- 재정의 직후 대상의 렌더링 외형은 변하지 않으면서 `+` 오버라이드 표시가 사라지고, 같은 스타일을 참조하는 문서 내 다른 프레임/문단/런에 즉시 전파된다.
- 단일 Undo(`Ctrl+Z`)로 스타일 정의와 로컬 오버라이드가 동시에 복원된다.

### 7.3 편집기 연동

`layout-editor.tsx`가 `handleClearParagraphOverrides` / `handleClearCharacterOverrides` / `handleRedefineParagraphStyle` / `handleRedefineCharacterStyle`을 제공하고, 각각 `syncPageDataFromElement` + `pushSnapshot` + `recomputeAllStyles`로 문서 상태·히스토리를 원자적으로 갱신한다. 인앱 스타일/색상 변경은 `commitStyleResourcesChange(nextStyles, nextColors)`가 `updateStyleResources` + `pushSnapshot` + `onDirtyChange`를 한 번에 수행한다.

---

## 8. 엔진 API 표면 (`layout-element`)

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

## 9. 파일 맵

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

## 10. 유지 불변식 (DO NOT)

1. 편집 중 `pageData.colors`/`styles`가 비어 있다고 해서 `EditorResourceRegistry.loadColors()` / `loadStylePresets()`를 자동 호출해 채우지 않는다.
2. 문서에 이미 1개 이상의 `styles`/`colors`가 저장되어 있으면 어드민 값으로 덮어쓰지 않는다(`document-wins`).
3. 색상 편집은 순수 CMYK(`0~100%` ↔ `0~255`)만 구현하며 RGB/HEX 피커·이미지/폰트 자산 업로드는 범위 밖이다.
4. Clear Overrides는 `characterStyleName`·`variable`을 날리는 단순 평탄화로 구현하지 않는다.
5. Redefine Style은 로컬 오버라이드 소거와 다른 참조 프레임 재레이아웃 전파를 함께 수행해야 한다(반쪽 구현 금지).
6. CMYK 값 변경 시 `ColorRegistry`·텍스트 프레임 캔버스/장식선 캐시를 갱신하지 않아 옛 색상이 남는 구현 금지.
7. 환경변수는 `process.env.NODE_ENV`로 참조한다(`import.meta.env` 금지).
