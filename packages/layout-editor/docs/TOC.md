# 자동 목차(TOC) 편집기 UI 스펙

> **작성일:** 2026-12-16 (Asia/Seoul)
> **문서 성격:** `@publix/layout-editor`에서 구현된 자동 목차(TOC) UI·다이얼로그·프리플라이트·에이전트 op의 **단일 소스 스펙**.
> **엔진·데이터 모델 스펙:** `packages/layout-element/docs/TOC.md` (수집·스냅샷·Place Gun 배치·PDF는 엔진 스펙 참조).
> **피처 게이트:** `LayoutEditorFeatures.toc` (프로파일: DTP·기본 true, 신문 false — `docs/FEATURES.md`).

---

## 목차

1. [개요](#1-개요)
2. [진입점(리본·배선)](#2-진입점리본배선)
3. [특수문자 코덱](#3-특수문자-코덱)
4. [공용 폼 `TocStyleForm`](#4-공용-폼-tocstyleform)
5. [다이얼로그](#5-다이얼로그)
6. [Place Gun 패널](#6-place-gun-패널)
7. [프리플라이트](#7-프리플라이트)
8. [에이전트 op(editor-commands)](#8-에이전트-opeditor-commands)
9. [예시 워크플로우](#9-예시-워크플로우)
10. [검증](#10-검증)

---

## 1. 개요

목차 UI는 `features.toc === false`일 때 리본 진입점·다이얼로그가 전부 비노출된다. 구성 요소:

| 컴포넌트/모듈 | 파일 | 역할 |
|---|---|---|
| 리본 그룹 | `components/ribbon/long-doc-ribbon-group.tsx` | "참조" 그룹 목차 드롭다운(3 진입점) |
| 리본 배선 | `components/toolbar/editor-ribbon.tsx` | `onOpenTocDialog`/`onUpdateToc`/`onOpenTocStyles` 전달 |
| 편집기 배선 | `components/layout-editor.tsx` | 다이얼로그 상태 + 포커스 기반 갱신 |
| 공용 폼 | `components/dialog/toc-style-form.tsx` | InDesign New/Edit TOC Style 폼 단일 컴포넌트 |
| 스타일 편집 | `components/dialog/toc-style-dialog.tsx` | 단일 스타일 New/Edit |
| 스타일 관리 | `components/dialog/toc-style-manager-dialog.tsx` | New/Edit/Delete 관리 |
| 생성 | `components/dialog/toc-dialog.tsx` | 스타일 선택 + 폼 + 확인 |
| 코덱 | `lib/separator-encoding.ts` | InDesign 메타문자 ↔ 실제 문자 |
| 스타일 헬퍼 | `components/dialog/index-style-options.ts` | `getDocumentStyleItems` 등 |
| 패널 | `components/pane/place-gun-panel.tsx` | `story` 항목 표시 |
| 프리플라이트 | `lib/preflight/rules/toc-*.rule.ts` | `toc-out-of-date`·`toc-style-missing` |
| 에이전트 op | `lib/editor-commands.ts` | `toc.generate/update/setStyle/deleteStyle` execute |

**공통 규칙:**
- UI 프리미티브(`Button`/`Dialog`/`Select`/`Checkbox`/`Input`/`Label`/`UnitInput`/`Tooltip` 등)는 전부 `@publix/ui`에서 import.
- `SelectValue`는 `items` prop으로 라벨 표시(raw 값 표출 금지).
- 밀도: 폼·다이얼로그 `h-6`·`text-xs`, 버튼 `size="sm"`/`size="xs"`, 아이콘 `size-3`/`size-3.5`, `DialogContent sm:max-w-[640px]`(관리 다이얼로그는 `[420px]`).
- 복합 목차 UI는 `packages/ui`에 두지 않고 `layout-editor`의 `dialog/`에 둔다.
- 스타일 저장 경로는 전부 `canonicalizeTocStyle`(엔진)을 거쳐 기본값 omit + 레거시 필드 제거.

---

## 2. 진입점(리본·배선)

### 2.1 리본 목차 드롭다운

`LongDocRibbonGroup`("참조" 그룹)의 목차 `DropdownMenu`:

| 항목 | 핸들러 | 비고 |
|---|---|---|
| `목차 생성…` | `onOpenTocDialog` | `TocDialog` 열기 |
| `목차 업데이트` | `onUpdateToc` | 포커스된 목차 인스턴스 갱신 |
| — (separator) | | |
| `목차 스타일…` | `onOpenTocStyles` | `TocStyleManagerDialog` 열기 |

`LongDocRibbonGroupProps`에 `onOpenTocStyles?: () => void`가 추가되었고, `EditorRibbon`이 이를 통과시킨다.

### 2.2 편집기 배선 (`layout-editor.tsx`)

```tsx
const [tocDialogOpen, setTocDialogOpen] = React.useState(false);
const [tocStylesDialogOpen, setTocStylesDialogOpen] = React.useState(false);
```

- `onUpdateToc`는 **포커스된 목차 프레임의 스타일만** 갱신한다(InDesign § "선택한 목차 갱신"):

```tsx
onUpdateToc={() => {
  const manager = editManagerRef.current;
  if (!manager) return;
  const styleId = findTocInstanceForFrame(pageData, manager.focusedTextFrame?.id)?.tocStyleId;
  manager.updateToc(styleId);
}}
```

  - `styleId === undefined`이면 `updateToc()`가 **모든 인스턴스**를 갱신한다.
  - `findTocInstanceForFrame`은 엔진 export — 포커스 프레임 id가 단일 소스(DOM 실상태).
- 렌더(`resolvedFeatures.toc !== false`):

```tsx
<TocDialog open={tocDialogOpen} onOpenChange={setTocDialogOpen} pageData={pageData} />
<TocStyleManagerDialog open={tocStylesDialogOpen} onOpenChange={setTocStylesDialogOpen} pageData={pageData} />
```

---

## 3. 특수문자 코덱

파일: `lib/separator-encoding.ts`. InDesign 메타문자 ↔ 실제 문자 코덱.

```ts
const CODE_BY_CHAR = new Map(TOC_SEPARATOR_PRESETS.map((p) => [p.char, p.inDesignCode]));
const CHAR_BY_CODE = new Map(TOC_SEPARATOR_PRESETS.map((p) => [p.inDesignCode, p.char]));

export const encodeTocSeparator = (s) =>
  s.replace(/[\uE000\t\u2003\u2002\u00A0]/g, (ch) => CODE_BY_CHAR.get(ch) ?? ch);

export const decodeTocSeparator = (s) =>
  s.replace(/\^[tymns]/g, (code) => CHAR_BY_CODE.get(code) ?? code);
```

- `^t`(탭)·`^y`(우측 들여쓰기 탭)·`^m`(Em)·`^n`(En)·`^s`(줄바꿈 없는 공백)만 치환, 미지원 `^x`는 리터럴 유지.
- 기존 `encodeSep`/`decodeSep`(각주/미주용 `\\t`)은 **동작 불변**.

---

## 4. 공용 폼 `TocStyleForm`

파일: `components/dialog/toc-style-form.tsx`. InDesign "New/Edit TOC Style" 대화상자의 폼을
`TocStyleDialog`·`TocDialog`가 공유하는 단일 컴포넌트다.

### 4.1 타입·헬퍼

```ts
export type TocStyleDraft = Omit<TocStyleDefinition, "id">;

export const toTocStyleDraft = (style: TocStyleDefinition): TocStyleDraft;
// 레거시 필드 정규화: resolveTocEntryStyle(resolveTocNumberedParagraphs)로
// entryStyleName → entryStyle, includeListNumbering → numberedParagraphs 변환.

export const defaultTocStyleDraft = (): TocStyleDraft;
// { name: '새 목차 스타일', title: '목차', entries: [], replaceExisting: true, createPdfBookmarks: true }

export const DEFAULT_DISABLED_BOOK_DOCUMENTS_REASON = '북이 열려 있지 않아 사용할 수 없습니다';

export type TocStyleFormProps = {
  value: TocStyleDraft;
  onChange: (next: TocStyleDraft) => void;
  pageData?: DocumentData;
  showName?: boolean;                 // 스타일 편집기에서만 true
  disabledIncludeBookDocumentsReason?: string; // 기본 DEFAULT_DISABLED_BOOK_DOCUMENTS_REASON
};
```

내부 상수·변환:
- `SAME_AS_SOURCE_VALUE = '__same__'` / `DEFAULT_ENTRY_STYLE_VALUE = '__default__'` — 항목 문단 스타일 Select의 센티널.
- `TOC_MIN_LEVEL = 1` / `TOC_MAX_LEVEL = 9`.
- `SEPARATOR_LABEL_BY_ID` + `TOC_SEPARATOR_ITEMS` — 특수문자 Select 라벨(`탭 (^t)`·`우측 들여쓰기 탭 (^y)` 등).

### 4.2 섹션 구성

1. **(showName)** 목차 스타일 이름 `Input`.
2. 제목 `Input` + 제목 단락 스타일 `Select`(`없음 (기본)` + 문단 스타일).
3. **이중 목록**(포함된 ↔ 다른 단락 스타일):
   - 좌 "포함됨"(수준 표시, 1건 선택) + `<< 제거`.
   - 우 "다른 스타일"(미포함 문단 스타일, 1건 선택) + `추가 >>`, 우측 **더블클릭 = 추가**.
   - **추가 시 수준 = 직전 포함 항목의 수준 + 1**(첫 항목 1, 최대 9 — `prev.length + 1` 금지).
   - 문단 스타일 목록은 `getDocumentStyleItems(pageData, 'paragraph')`(index-style-options.ts) 재사용.
4. **"옵션 더 보기 / 간단히 보기" 토글** — 선택된 포함 항목의 항목별 설정:
   - 항목 문단 스타일(`[같은 스타일]` sameAsSource / `[기본 문단 스타일]` 미지정 / 문단 스타일).
   - 수준(`UnitInput`, 1..9).
   - 페이지 번호(`항목 뒤`/`항목 앞`/`번호 없음`).
   - 페이지 번호 문자 스타일(`없음` + 문자 스타일).
   - 항목과 번호 사이(`Input`, `encodeTocSeparator`).
   - 특수문자(`Select`, 프리셋 선택 시 **필드 전체를 해당 문자로 교체**).
   - 구분자 문자 스타일(`없음` + 문자 스타일).
   - 가나다순 정렬(`Checkbox`).
   - 선택 항목이 없으면 항목별 컨트롤은 disabled + 안내 문구.
5. **옵션 체크박스/선택**:
   - PDF 책갈피 만들기(기본 on), 기존 목차 바꾸기(기본 on), 원본 단락에 텍스트 앵커 만들기(기본 off),
     한 문단으로 이어 쓰기(Run-in), 숨겨진 프레임의 텍스트 포함.
   - **북 문서 포함**: disabled + `Tooltip`(`disabledIncludeBookDocumentsReason`).
   - 번호 문단(`Select`: 전체 단락 포함 / 번호만 포함 / 번호 제외).

### 4.3 접근성·상태

- 이중 목록은 `role="listbox"`/`role="option"`/`aria-selected`, 라벨은 `Label htmlFor` + `Input`/`SelectTrigger id`.
- `SelectTrigger`에 `aria-label` 부여.
- `selectedIndex`(포함 항목 선택), `otherSelection`(다른 스타일 선택), `showMoreOptions`(더 보기 토글)는 로컬 상태.
- 항목 제거 시 `selectedIndex`가 범위 밖이 되지 않도록 `useEffect`로 클램프.

---

## 5. 다이얼로그

### 5.1 `TocStyleDialog` — 단일 스타일 편집

파일: `components/dialog/toc-style-dialog.tsx`.

```ts
export type TocStyleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
  initialStyle?: TocStyleDefinition; // edit 모드; 생략 = new
  onSaved?: () => void;
};
```

- 내부 `TocStyleDraft` 상태 + `TocStyleForm(showName=true)`.
- `open`/`initialStyle` 변경 시 `toTocStyleDraft(initialStyle)` 또는 `defaultTocStyleDraft()` 로드.
- 저장(이름·포함 항목 필수):

```ts
const canonical = canonicalizeTocStyle({
  id: initialStyle?.id ?? `toc-${crypto.randomUUID()}`,
  ...draft,
  name: trimmedName,
});
editManager?.upsertTocStyle(canonical);
onOpenChange(false);
onSaved?.();
```

### 5.2 `TocStyleManagerDialog` — 스타일 관리 (Layout > Table of Contents Styles…)

파일: `components/dialog/toc-style-manager-dialog.tsx`.

```ts
export type TocStyleManagerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};
```

- 등록 목록(`role="listbox"` + `role="option"` + `aria-selected`, 클릭 선택).
- 버튼: `새 스타일…` / `편집…`(`TocStyleDialog` 열기, `initialStyle=선택`) / `삭제` / `닫기`.
- `삭제`는 확인 없이 즉시 `editManager.deleteTocStyle(selectedStyle.id)` — 인스턴스·스토리·북마크 스냅샷은 유지.
- 삭제 안내 문구: "스타일을 삭제해도 이미 생성된 목차와 책갈피는 유지되며, 검수(프리플라이트)에서 스타일 누락 경고가 표시됩니다."

### 5.3 `TocDialog` — 생성 (Layout > Table of Contents…)

파일: `components/dialog/toc-dialog.tsx`.

```ts
export type TocDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};
```

- 상단: `목차 스타일` `Select` + `스타일 관리…` 버튼(→ `TocStyleManagerDialog`).
- **인라인 생성**: 등록된 스타일이 없으면 `isCreatingInline === true` — 폼을 `showName`으로 띄워 새 스타일을
  바로 작성(임시 id `toc-${crypto.randomUUID()}`를 `inlineNewIdRef`로 보관).
- 본문: `TocStyleForm(showName={isCreatingInline})`.
- Footer: `취소` / `스타일 저장`(`upsertTocStyle`만) / `확인`(`saveTocStyleAndGenerateToc`).
- 스타일 정규화(`buildCanonicalStyle`)는 저장·확인 공용:

```ts
const buildCanonicalStyle = (): TocStyleDefinition | null => {
  const trimmedName = draft.name.trim();
  if (trimmedName.length === 0 || draft.entries.length === 0) return null;
  const id = selectedStyle?.id ?? (inlineNewIdRef.current || `toc-${crypto.randomUUID()}`);
  return canonicalizeTocStyle({ id, ...draft, name: trimmedName });
};
```

- 확인 로직:

```ts
const target = resolveTocPlacedTargetFrameId(pageData, editManager?.focusedTextFrame?.id);
editManager?.saveTocStyleAndGenerateToc(canonical, target,
  { placement: target !== undefined ? 'auto' : 'place-gun' });
onOpenChange(false);
```

  - `resolveTocPlacedTargetFrameId(pageData, focusedFrameId)`: 포커스 프레임이 **비어 있고 스토리 미할당**일
    때만 배치 대상. 본문 문단이 남아 있거나 스토리에 점유된 프레임은 대상에서 제외(목차 스토리 흡수 방지).
    그 외엔 `undefined` → Place Gun 배치 대기.

---

## 6. Place Gun 패널

파일: `components/pane/place-gun-panel.tsx`.

- `item.contentType === 'story'` 항목은 `ListTreeIcon` 아이콘으로 표시(제목은 그대로).
- 기존 분기(`text`→TypeIcon, `image`→ImageIcon, `element`→BoxesIcon, `style`→PaletteIcon)에 `story` 분기 추가.
- 배치 자체는 엔진 `PlaceGunController`/`EditManager._placeTocStory`가 처리(엔진 스펙 참조).

---

## 7. 프리플라이트

패키지: `lib/preflight/rules/`. 카테고리 `document-reference`. 총 35규칙 중 2개.

| 규칙 id | 심각도 | 프로파일 | 검사 |
|---|---|---|---|
| `toc-out-of-date` | warning | dtp·web | `isTocOutOfDate(doc, inst)` — `sourceHash` 불일치 |
| `toc-style-missing` | warning | dtp·web | `tocInstances[].tocStyleId`가 `tocStyles`에 없음 |

- 두 규칙 모두 목차 스토리의 첫 프레임 위치(`findTextFrameLocationInContext`)를 issue(`pageId`/`frameId`/`selectableFrameId`)에 기록.
- 등록: `preflight-types.ts` `BuiltinPreflightRuleId`에 `'toc-style-missing'` 추가, `rules/index.ts` `DEFAULT_PREFLIGHT_RULES`에 포함(34→35).

---

## 8. 에이전트 op(editor-commands)

파일: `lib/editor-commands.ts`. execute는 `EditManager` 명령 + `_commitDocumentMutation` 단일 경로.

| op | execute | 결과 |
|---|---|---|
| `toc.generate` | `manager.generateToc(tocStyleId, targetFrameId)` | `createdIds.push(inst.id)` + `pushSnapshotRollbackWarning` |
| `toc.update` | `manager.updateToc(tocStyleId)` | `pushSnapshotRollbackWarning` |
| `toc.setStyle` | `manager.upsertTocStyle(styleDef)` | 역연산 기록(아래) |
| `toc.deleteStyle` | `manager.deleteTocStyle(tocStyleId)` | `deletedIds.push(tocStyleId)` + `pushSnapshotRollbackWarning` |

### 8.1 `toc.setStyle` 역연산

```ts
const { op: _opKind, ...styleDef } = item.op;
const priorStyle = deps.element.data.tocStyles?.find((s) => s.id === styleDef.id);
if (!deps.manager.upsertTocStyle(styleDef)) { abort(...); break; }
if (priorStyle !== undefined) {
  inverseOps.unshift({ op: "toc.setStyle", ...canonicalizeTocStyle(priorStyle) });
} else {
  inverseOps.unshift({ op: "toc.deleteStyle", tocStyleId: styleDef.id });
}
```

- 이전 정의가 있으면 **정규화된** 이전 정의로 되돌린다(레거시 필드가 역연산 op에 유출되지 않게 `canonicalizeTocStyle`).
- 신규(이전 부재)면 `toc.deleteStyle`로 되돌린다.

### 8.2 미표현 역연산

- `toc.generate`/`toc.update`는 스토리+인스턴스+자동 프레임 다중 엔티티라 op 역연산 **미표현** —
  `pushSnapshotRollbackWarning`("client history owns rollback") 경고 유지. 정식 복원은 클라이언트 히스토리 롤백.

---

## 9. 예시 워크플로우

이 섹션은 지면 편집기 사용자가 목차를 실제로 만드는 절차를 다룬다. UI 라벨은 §2~§8의 컴포넌트 명세를 따른다.

### 9.1 신규 스타일로 첫 목차 만들기 (Place Gun 배치)

**사전 조건:** 문서에 제목 문단 스타일(H1/H2/H3 등)이 정의되어 있고, 본문 제목 문단에 적용되어 있다.

1. 리본 **참조** 그룹 → **목차** 드롭다운 → **목차 생성…** 클릭.
2. 등록된 목차 스타일이 없으면, 다이얼로그가 "정의된 목차 스타일이 없습니다" 안내와 함께 **이름 입력 폼(showName)** 을 표시한다.
3. **목차 스타일 이름**(예: "기본 목차"), **제목**(예: "목차"), **제목 단락 스타일**을 입력/선택한다.
4. **이중 목록**에서 포함할 스타일을 추가한다:
   - 오른쪽 "다른 스타일" 목록에서 `H1` 클릭 → **추가 >>** (수준 1).
   - `H2` 추가(수준 2), `H3` 추가(수준 3) — 수준은 자동으로 **직전 + 1**.
5. (선택) **옵션 더 보기**를 펼쳐 항목별 설정(페이지 번호 위치, "항목과 번호 사이" 구분자, 문자 스타일)을 조정한다.
6. 옵션 확인: **PDF 책갈피 만들기**·**기존 목차 바꾸기**는 기본 on.
7. **확인** 클릭 → 스타일 저장 + Place Gun 장전, 다이얼로그 닫힘.
8. 캔버스에서 목차를 놓을 페이지 빈 영역을 **클릭** → 클릭 점부터 페이지 여백까지 목차 프레임 생성 + 목차 스토리 배치.
9. 배치된 프레임을 드래그/리사이즈로 위치·크기를 조정한다.

**결과:** `TocStyleDefinition`(스타일 저장)과 `TocInstanceData`+`role: "toc"` 스토리+배치 프레임(클릭 배치)이
각각 한 Undo 단계로 기록된다 — Undo 2회로 스타일과 목차를 단계별로 되돌릴 수 있다.

### 9.2 빈 텍스트 프레임에 직접 배치 (story-bind)

**사전 조건:** 문서에 비어 있고 스토리가 할당되지 않은 텍스트 프레임이 있다.

1. **목차 생성…** → 스타일 선택 → **확인**.
2. Place Gun이 장전되면, 목차를 넣을 **빈 텍스트 프레임을 클릭**한다.
3. 그 프레임에 목차 스토리가 바인딩된다(`story-bind`) — 새 프레임을 만들지 않는다.

**주의:** 내용이 있거나 스토리에 점유된 프레임은 배치되지 않는다(`unsupported-target`).

### 9.3 저장된 스타일로 목차 생성·교체

1. **목차 생성…** → **목차 스타일** Select에서 기존 스타일 선택.
2. (선택) 폼에서 설정을 수정.
3. **확인**:
   - 같은 `tocStyleId` 인스턴스가 이미 있으면(`replaceExisting=true`) **제자리 교체**.
   - 없으면 Place Gun 배치(§9.1/§9.2).

### 9.4 본문 변경 후 목차 갱신

1. 본문 제목 문단을 수정/추가/삭제한다(제목 텍스트·페이지가 바뀜).
2. 갱신할 **목차 텍스트 프레임을 클릭**(커서 배치)한다.
3. 리본 **목차 업데이트** → 포커스된 목차의 스타일만 현재 설정으로 재생성한다.
4. 목차 프레임을 선택하지 않으면 → 문서의 **모든 목차 인스턴스**를 갱신한다.

**주의:** 갱신은 저장된 스타일의 현재 설정을 사용하며, 목차 스토리에 직접 가한 수동 편집은 덮어쓴다.

### 9.5 목차 스타일 관리 (New / Edit / Delete)

1. 리본 **목차** → **목차 스타일…**.
2. 목록에서 스타일 선택 → **편집…**(`TocStyleDialog`) 또는 **삭제**.
3. **새 스타일…** → 이름·포함 스타일·옵션 작성 후 저장.
4. **삭제**는 확인 없이 즉시 수행되며, 이미 생성된 목차·책갈피는 유지된다.

**결과:** 스타일을 삭제한 기존 목차는 자동 갱신이 불가능해지고, 검수에서 `toc-style-missing` 경고가 표시된다.

### 9.6 PDF 내보내기·프리플라이트 검수

1. 목차 생성/갱신 후 PDF 내보내기.
2. 내보낸 PDF:
   - **북마크**(`/Outlines`)가 항목 **레벨 계층**으로 중첩된다.
   - **항목 텍스트를 클릭**하면 해당 절 페이지로 이동한다(`/Link /GoTo`).
3. 검수(프리플라이트) 패널:
   - 본문 변경 후 갱신하지 않으면 `toc-out-of-date` 경고.
   - 스타일을 삭제한 인스턴스가 있으면 `toc-style-missing` 경고.
   - 경고의 위치(페이지/프레임)를 클릭하면 해당 목차 프레임으로 이동한다.

---

## 10. 검증

### 10.1 패키지 명령

```bash
pnpm tsc --noEmit      # layout-editor
pnpm vitest run        # layout-editor
```

### 10.2 테스트 표

| 파일 | 검증 내용 |
|---|---|
| `lib/separator-encoding.test.ts` | 코덱 round-trip, `^t/^y/^m/^n/^s` 디코드, 미지원 `^x` 리터럴 |
| `components/dialog/toc-style-form.test.tsx` | 수준 = 직전+1, [같은 스타일] → sameAsSource, 특수문자 `^y` → `\t`, 북 문서 disabled |
| `components/dialog/toc-dialog.test.tsx` | 스타일 선택 → draft 로드, 확인 시 `saveTocStyleAndGenerateToc` 호출, 스타일 없음 안내 |
| `components/dialog/toc-style-manager-dialog.test.tsx` | 목록 렌더, 삭제 → `deleteTocStyle`, 편집 → initialStyle 전달 |
| `components/dialog/long-doc-ui.test.tsx` | 리본 렌더·피처 게이팅, `resolveTocPlacedTargetFrameId` 게이트 |
| `components/layout-editor-toc-undo.integration.test.tsx` | 자동 배치·Place Gun·업데이트/삭제의 Undo/Redo |
| `lib/editor-commands.test.ts` | `toc.setStyle` 신규 필드 전달, 역연산(신규→deleteStyle/수정→setStyle) |

### 10.3 불변식

- `SelectValue` raw 값 표출 금지(`items` prop 사용).
- `packages/ui`에 목차 전용 컴포넌트 추가 금지(복합 UI는 `layout-editor` dialog).
- 스타일 저장은 `canonicalizeTocStyle` 경유(기본값 omit + 레거시 필드 제거).
- `includeListNumbering`/`entryStyleName` 신규 쓰기 금지(읽기는 `resolveToc*`/`toTocStyleDraft` 경유).
