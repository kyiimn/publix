# 상호 참조(Cross-Reference) InDesign 정합성 구현 계획

> **목표**: Adobe InDesign의 실제 상호 참조 모델과 동일하게 **(1) 원자 객체 커서/선택/삽입 일관화**, **(2) 빌딩 블록별 문자 스타일 UI 노출 및 평가 정합성**, **(3) 일반 텍스트로 변환(Convert to Text)** 을 엔진 우선·단일 소스·`pdf-gen` 동일성 원칙에 따라 구현한다.

---

## 1. 배경 및 구현 목표

### 1.1 Adobe InDesign의 실제 상호 참조 모델
Adobe InDesign에서 라이브 상호 참조(Cross-Reference)는 다음 원칙을 따른다.
1. **분할 불가 단일 원자 객체**: 라이브 상호 참조는 내부에 텍스트 커서를 놓거나 개별 글자를 선택할 수 없다. 클릭·드래그·방향키 이동은 참조 경계로 스냅되거나 참조 전체를 단위로 선택한다.
2. **직접 타이핑 불가**: 참조 텍스트를 직접 수정할 수 없다. 표시 내용을 바꾸려면 **형식(Format) 정의 변경**, **대상(Target) 변경**, 또는 **일반 텍스트로 변환(Convert to Text)** 을 사용한다.
3. **부분 스타일링은 형식 빌딩 블록으로 수행**: 참조 내 특정 부분(예: 페이지 번호만 굵게)을 다르게 스타일링하려면 본문에서 글자를 선택해 로컬 서식을 입히는 것이 아니라, **형식 정의의 각 빌딩 블록에 문자 스타일(`<cs name="...">...</cs>`)을 지정**하여 매 갱신마다 결정적으로 재생성한다.

### 1.2 현재 `publix` 구현의 갭(Gap)

| 영역 | 현재 상태 | 목표 상태 (InDesign 정합) |
|---|---|---|
| **커서/클릭/선택** | 방향키(`snapVariableOffset`)만 원자 토큰 경계로 스냅하고, 마우스 클릭(`getOffsetFromPoint` / `hitTest`)·드래그 선택·`setCursor`는 원자 토큰 내부 오프셋에 커서를 놓음 | 본문·각주 양쪽 표면 모두 단일 스냅 헬퍼를 통해 **클릭·선택·방향키·`setCursor` 전 경로가 원자 토큰 내부 진입을 허용하지 않음** |
| **삽입(타이핑)** | `spliceTextIntoRuns`가 원자 토큰 내부 삽입 시 토큰 뒤로 붙이는 소프트 리다이렉트를 수행("커서는 안에 있는데 글자는 밖에 써짐") | 원자 토큰 내부 삽입 시 **뒤로 붙이기 제거 및 명시적 차단(no-op)** — 커서 자체가 내부에 놓이지 않으며, 직접 호출 방어 시에도 뒤로 몰래 붙이지 않음 |
| **빌딩 블록별 문자 스타일** | `CrossReferenceBuildingBlock.characterStyleName` 타입과 `cross-ref-engine.ts`의 `evaluateBuildingBlock`은 이미 지원하나, `CrossRefFormatDialog`에 선택 UI가 노출되지 않음 | `CrossRefFormatDialog`에서 각 빌딩 블록별 문자 스타일 선택 가능 + 참조 전체 `characterStyleName`과의 우선순위(`block.characterStyleName ?? fallbackCharStyle`) 검증 |
| **일반 텍스트로 변환** | 미구현 (`deleteCrossReference`는 토큰과 텍스트를 통째로 삭제만 함) | 엔진 순수 변환 함수 + `EditManager.convertCrossReferenceToText(xrefId)` (1 Undo 스냅샷) + `CrossReferencesPane` UI 제공 |

---

## 2. 설계 원칙 및 불변식

1. **엔진 우선 (Engine-First)**:
   - 원자 토큰 경계 스냅·범위 확장 순수 함수는 `packages/layout-element/src/edit/run-map.ts`가 소유한다.
   - 상호 참조 일반 텍스트 변환 순수 함수는 `packages/layout-element/src/engine/cross-ref-engine.ts`가 소유한다.
   - UI(`packages/layout-editor`)와 편집 컨트롤러(`text-edit-controller.ts`, `note/`)는 엔진·코어 순수 함수를 호출할 뿐 규칙을 재구현하지 않는다.
2. **단일 소스 (Single Source of Truth) & 공유 메커니즘 (S-MECH)**:
   - `packages/layout-element/RULES.md` §2.13에 따라 **본문(`text-edit-controller.ts`)과 각주(`edit/note/`)는 동일한 원자 토큰 스냅/차단 유틸리티**를 사용한다. 한쪽 표면만 수정하지 않는다.
   - 원자 토큰 판정은 `hasAtomicTokenFields` (`src/types/layout/text/text-inline.type.ts`) / `isAtomicTokenRun` (`src/edit/run-map.ts`) 단일 소스를 사용한다.
3. **`pdf-gen` 및 인쇄 동일성**:
   - `CrossReferenceBuildingBlock.characterStyleName` 및 일반 텍스트 변환 결과는 모두 `TextInlineData.characterStyleName`으로 방출된다.
   - `paragraph-print.ts`와 `apps/pdf-gen`은 `TextInlineData.characterStyleName`을 직접 해석하므로, 별도 인쇄 분기 없이 편집 화면과 PDF/인쇄 출력이 100% 동일해야 한다.
4. **기존 문서 byte-identity**:
   - 상호 참조·원자 토큰을 사용하지 않는 문서의 배치·직렬화·해시·인쇄 출력은 1바이트도 변하지 않는다.
5. **금지 사항**:
   - 근사 구현, 최소 구현(하드코딩/일부 경로만 처리), 중복 구현, 기존 기능 덮어쓰기 금지.

---

## 3. 작업 단위 분해 (Work Units)

의존성 순서에 따라 6개의 작은 작업 단위로 나눈다. 각 작업 단위는 독립적으로 타입체크와 단위 테스트를 통과해야 한다.

```
WU-XREF-1 (run-map.ts 순수 스냅/차단 유틸)
   ├──▶ WU-XREF-2 (본문 text-edit-controller.ts 스냅·차단 통합)
   └──▶ WU-XREF-3 (각주 edit/note/ 스냅·차단 통합 — S-MECH 짝 검증)
WU-XREF-4 (cross-ref-engine.ts 일반 텍스트 변환 + EditManager 커맨드)
   └──▶ WU-XREF-5 (layout-editor UI: CrossRefFormatDialog 블록별 스타일 + CrossReferencesPane 변환 버튼)
WU-XREF-6 (통합 검증: pdf-gen 동일성 + 전체 회귀)
```

---

### WU-XREF-1: `run-map.ts` 원자 토큰 경계 스냅·선택 확장·삽입 차단 순수 함수

- **대상 파일**:
  - 수정: `packages/layout-element/src/edit/run-map.ts`
  - 테스트(수정/추가): `packages/layout-element/src/edit/run-map-tokens.test.ts`
- **구현 상세**:
  1. **단일 스냅 함수 추가 (`snapOffsetOutsideAtomicToken`)**:
     ```ts
     export const snapOffsetOutsideAtomicToken = (
       runMap: readonly RunEntry[],
       offset: number,
       bias: 'nearest' | 'left' | 'right' = 'nearest',
     ): number
     ```
     - `isAtomicTokenRun(e) && offset > e.start && offset < e.end`인 엔트리를 찾는다.
     - 없으면 `offset`을 그대로 반환한다.
     - 있으면 `bias === 'left'` → `e.start`, `bias === 'right'` → `e.end`, `bias === 'nearest'` → `offset - e.start <= e.end - offset ? e.start : e.end`.
  2. **선택 범위 원자 확장 함수 추가 (`expandRangeOutsideAtomicTokens`)**:
     ```ts
     export const expandRangeOutsideAtomicTokens = (
       runMap: readonly RunEntry[],
       start: number,
       end: number,
     ): { start: number; end: number }
     ```
     - 선택 범위 `[start, end)`가 원자 토큰 내부에서 시작하거나 끝나면, 시작점은 토큰 `e.start`로, 끝점은 토큰 `e.end`로 확장한다(드래그 선택 시 원자 토큰이 반쪽만 선택되는 것을 방지).
  3. **원자 토큰 내부 여부 판정 함수 추가 (`isOffsetInsideAtomicToken`)**:
     ```ts
     export const isOffsetInsideAtomicToken = (
       runMap: readonly RunEntry[],
       offset: number,
     ): boolean
     ```
     - `offset > e.start && offset < e.end`인 원자 토큰이 있으면 `true`.
  4. **`spliceTextIntoRuns` 수정 (`run-map.ts` L768-778)**:
     - 기존: `if (isAtomic && remaining > 0 && remaining < len)` 분기에서 원자 토큰 뒤에 `insertText`를 몰래 붙임.
     - 변경: `deleteCount === 0`이고 원자 토큰 내부(`remaining > 0 && remaining < len`)에 삽입 요청이 들어오면 **아무것도 삽입하지 않고 `items` 원본을 그대로 반환(no-op)**한다.
     - 주의: `deleteCount > 0`인 선택 대체/삭제 경로(`L717-746`)는 기존 원자 토큰 전체 삭제 + 대체 계약을 유지한다(사용자가 토큰 전체를 선택한 뒤 타이핑하면 토큰을 대체하고, Backspace/Delete는 `spliceRunMapWithRemovedTokens`로 토큰을 원자 삭제함).
- **검증 기준**:
  - `run-map-tokens.test.ts`에 다음 케이스 추가 및 통과:
    - `snapOffsetOutsideAtomicToken`: `nearest` / `left` / `right` 동작, 경계(`start`, `end`)에서는 무변화.
    - `expandRangeOutsideAtomicTokens`: 역방향/정방향 부분 겹침 시 토큰 전체 포함 확장.
    - `insertTextIntoContent`가 원자 토큰 내부 오프셋(`start < at < end`)에서 no-op으로 원본을 보존함.

---

### WU-XREF-2: 본문 편집기(`text-edit-controller.ts`) 클릭·선택·타이핑 경로 통합

- **대상 파일**:
  - 수정: `packages/layout-element/src/edit/text-edit-controller.ts`
  - 테스트(신규): `packages/layout-element/src/edit/cross-ref-atomic-editing.test.ts`
- **선행 조건**: `WU-XREF-1` 완료.
- **구현 상세**:
  1. 기존 중복 구현 제거: `_findVariableRunAt`, `_snapOffsetOutsideVariable`가 `run-map.ts`의 `snapOffsetOutsideAtomicToken`을 위임하도록 정리한다.
  2. **클릭·포인터 히트 테스트(`hitTest` / `getOffsetFromPoint` 소비 지점)**:
     - `text-edit-controller.ts`의 마우스 클릭/드래그(`_onMousedown`, `_onMousemove` 등 포인터 선택 경로)에서 히트 오프셋을 얻을 때 `snapOffsetOutsideAtomicToken(this._runMap, offset, 'nearest')`를 적용한다.
     - 드래그 선택 시 앵커와 포커스가 원자 토큰 내부에 걸치면 `expandRangeOutsideAtomicTokens(this._runMap, normStart, normEnd)`로 선택 범위를 토큰 전체로 확장한다.
     - 주의: `getOffsetFromPoint` 순수 좌표 조회 자체는 테스트 호환성(`text-edit-list.test.ts` 등)을 확인해, 컨트롤러의 커서/선택 배치 지점에서 스냅을 적용할지 `getOffsetFromPoint` 내부에서 적용할지 기존 테스트를 깨지 않는 단일 지점을 선택한다.
  3. **`setCursor` 및 키보드 내비게이션**:
     - `setCursor` (L4011 부근)의 `_snapOffsetOutsideVariable`이 `snapOffsetOutsideAtomicToken`을 사용한다.
     - `snapVariableOffset` 콜백 (L1196)이 `snapOffsetOutsideAtomicToken(this._runMap, targetOffset, direction)`을 사용한다.
  4. **타이핑 커밋 / IME 조합 가드**:
     - 커서가 원자 토큰 내부에 있을 수 없으나, 외부 `setCursor`나 합성 입력 방어를 위해 텍스트 삽입 커밋 직전 `isOffsetInsideAtomicToken(this._runMap, offset)`이면 삽입을 차단(no-op)하고 커서를 스냅한다.
- **검증 기준**:
  - `cross-ref-atomic-editing.test.ts`에서 본문 프레임 내 상호 참조(`{ content: '3.2절', crossReferenceId: 'xr-1' }`)에 대해:
    - 중간 오프셋 클릭/포인터 배치 → 경계(`start` 또는 `end`)로 스냅됨을 단언.
    - 중간 오프셋에 걸쳐 드래그 선택 → 참조 전체 `[start, end)`가 선택됨을 단언.
    - 경계에서 `ArrowRight`/`ArrowLeft` → 반대편 경계로 한 번에 건너뜀을 단언.
    - 내부 오프셋으로 직접 삽입 시도 → 텍스트가 변경되지 않음(뒤로 붙지 않음)을 단언.
    - 참조 전체 선택 후 타이핑 → 참조가 새 텍스트로 대체되고 `pruneOrphanedLongDocEntries` 정합성이 유지됨을 단언.

---

### WU-XREF-3: 각주 편집기(`edit/note/`) S-MECH 짝 통합

- **대상 파일**:
  - 수정: `packages/layout-element/src/edit/note/note-navigation.ts`
  - 수정: `packages/layout-element/src/edit/note/note-pointer.ts` (및/또는 `note-text-surface.ts`, `note-text-controller.ts` 중 클릭/드래그/삽입 경로)
  - 테스트(수정/추가): `packages/layout-element/src/edit/note-text-controller.test.ts` 또는 `packages/layout-element/src/edit/cross-ref-atomic-editing.test.ts`
- **선행 조건**: `WU-XREF-1` 완료.
- **구현 상세**:
  1. `note-navigation.ts`의 `snapVariableOffset` (L183-190) 인라인 `runMap.find(...)`를 `snapOffsetOutsideAtomicToken(runMap, targetOffset, direction)` 호출로 교체한다.
  2. `note-pointer.ts` / `note-text-controller.ts`의 클릭·드래그 선택·커서 배치·삽입 경로에도 본문과 동일하게 `snapOffsetOutsideAtomicToken` 및 `expandRangeOutsideAtomicTokens`를 적용한다.
- **검증 기준**:
  - 각주 내부의 상호 참조 토큰에 대해 클릭 스냅, 드래그 선택 확장, 방향키 스냅, 내부 삽입 차단이 본문과 동일하게 동작함을 테스트로 고정한다.

---

### WU-XREF-4: 일반 텍스트로 변환(Convert to Text) 엔진 + `EditManager` 커맨드

- **대상 파일**:
  - 수정: `packages/layout-element/src/engine/cross-ref-engine.ts`
  - 수정: `packages/layout-element/src/edit/edit-manager.ts`
  - 테스트(수정/추가): `packages/layout-element/src/engine/cross-ref-engine.test.ts`, `packages/layout-element/src/edit/long-doc-edit-commands.test.ts`
- **구현 상세**:
  1. **엔진 순수 함수 추가 (`convertCrossReferenceToTextInDocument`)** (`cross-ref-engine.ts`):
     ```ts
     export const convertCrossReferenceToTextInDocument = (
       doc: DocumentData,
       xrefId: string,
     ): { changed: false } | { changed: true; doc: DocumentData }
     ```
     - 본문/스토리/각주/미주 내 모든 `TextInlineData` 중 `item.crossReferenceId === xrefId`인 런을 순회한다(기존 `mapInlineItemsInDocument` 또는 문서 워커 패턴 재사용 — 중복 워커 작성 금지).
     - 해당 런에서 `crossReferenceId` 필드만 제거한다(`const { crossReferenceId: _omit, ...rest } = item`).
       - `characterStyleName`, `textInlineStyle`, `content` 등 해석된 텍스트와 스타일은 그대로 보존된다.
       - 다른 필드(`characterStyleName`, `textInlineStyle` 등)가 하나도 없는 순수 문자열 런으로 단순화할 수 있으면 일반 문자열 또는 `mergeAdjacentSameStyle` 규칙과 정합하게 정리한다.
     - `doc.crossReferences`에서 `id === xrefId`인 항목을 제거한다. 남은 항목이 없으면 `crossReferences` 키 자체를 생략한다(omit-when-empty 불변식).
     - 변경된 참조가 없으면 `{ changed: false }`를 반환한다.
  2. **`EditManager.convertCrossReferenceToText(xrefId: string): boolean`** (`edit-manager.ts`):
     - `_commitDocumentMutation`을 통해 1 Undo 스냅샷으로 커밋한다.
     - Undo 시 `crossReferenceId`와 `doc.crossReferences` 엔트리가 원상 복구되어야 한다.
  3. **배럴 export 확인**:
     - `src/engine/index.ts` 및 `src/react/index.ts`에서 필요한 경우 재출력 확인(`RULES.md#barrels`).
- **검증 기준**:
  - 변환 후 `crossReferenceId` 토큰이 제거되고 표시 텍스트와 `characterStyleName`이 일반 텍스트로 남음을 단언.
  - 이후 원본 대상 문단을 수정하고 `updateAllCrossReferences`를 실행해도 변환된 텍스트는 더 이상 갱신되지 않음을 단언.
  - Undo 시 다시 라이브 상호 참조(`crossReferenceId` + `doc.crossReferences`)로 복원됨을 단언.
  - `crossReferenceRects` 및 `drawList.crossReferences`가 사라짐을 단언.

---

### WU-XREF-5: `layout-editor` UI — 빌딩 블록별 문자 스타일 선택기 + 일반 텍스트 변환 버튼

- **대상 파일**:
  - 수정: `packages/layout-editor/src/components/dialog/cross-ref-format-dialog.tsx`
  - 수정: `packages/layout-editor/src/components/pane/cross-references-pane.tsx`
  - 테스트(수정/추가): `packages/layout-editor/src/components/dialog/long-doc-ui.test.tsx`
- **선행 조건**: `WU-XREF-4` 완료.
- **구현 상세**:
  1. **`CrossRefFormatDialog` 빌딩 블록별 `characterStyleName` 선택기 추가**:
     - `pageData?.styles`에서 `type === 'character'`인 문자 스타일 목록을 추출한다(기존 `CrossRefInsertDialog`와 동일한 소스 사용).
     - 각 블록 행(`blocks.map((b) => ...)`)에 문자 스타일 드롭다운(`Select`, `@publix/ui`)을 추가한다.
     - "없음(참조 기본 스타일)" 선택 시 `characterStyleName`을 `undefined`로 설정(`delete` / omit-when-undefined)하고, 특정 스타일 선택 시 `b.characterStyleName`에 저장한다.
     - `handleSaveFormat` 시 `characterStyleName`이 있는 블록만 해당 필드를 포함해 `upsertCrossReferenceFormat`에 전달한다.
  2. **`CrossReferencesPane`에 "일반 텍스트로 변환" 액션 추가**:
     - 각 상호 참조 항목의 우측 액션 영역(기존 삭제 버튼 옆)에 "텍스트로 변환"(예: `Unlink` 아이콘 + 툴팁 `"일반 텍스트로 변환"`) 버튼을 추가하고 `editManager?.convertCrossReferenceToText(xref.id)`를 호출한다.
- **검증 기준**:
  - `long-doc-ui.test.tsx`:
    - `CrossRefFormatDialog`에서 특정 블록에 문자 스타일을 지정하고 저장할 때 `upsertCrossReferenceFormat` 인자의 `buildingBlocks[i].characterStyleName`이 정확히 전달됨을 단언.
    - `CrossReferencesPane`에서 변환 버튼 클릭 시 `editManager.convertCrossReferenceToText(xref.id)`가 호출됨을 단언.

---

### WU-XREF-6: 통합 검증 (`pdf-gen` 인쇄 동일성 + 전체 패키지 회귀)

- **대상 파일**:
  - 테스트(추가): `packages/layout-element/src/engine/cross-ref-engine.test.ts` 또는 `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts` (필요 시)
- **선행 조건**: `WU-XREF-1` ~ `WU-XREF-5` 모두 완료.
- **검증 상세**:
  1. 빌딩 블록별 `characterStyleName`이 지정된 상호 참조가 `evaluateCrossReference` → `updateAllCrossReferences`를 거쳐 `TextInlineData.characterStyleName`을 run 단위로 생성하고, `buildTextFramePrintPostData` / `pdf-gen`에서 해당 문자 스타일(굵기·색상 등)로 정확히 인쇄됨을 검증한다.
  2. `convertCrossReferenceToText` 실행 전후로 `printPostData`의 출력 텍스트와 스타일이 동일함을 검증한다.
  3. 전체 타입 체크 및 테스트 실행:
     - `pnpm --dir packages/layout-element tsc --noEmit`
     - `pnpm --dir packages/layout-editor tsc --noEmit`
     - `pnpm --dir apps/pdf-gen tsc --noEmit`
     - `pnpm --dir packages/layout-element vitest run`
     - `pnpm --dir packages/layout-editor vitest run`
     - `pnpm --dir apps/pdf-gen vitest run`

---

## 4. 완료 정의 (Definition of Done)

- [x] `WU-XREF-1` ~ `WU-XREF-6`의 모든 코드·테스트 산출물이 존재하고 통과한다.
- [x] 본문(`text-edit-controller.ts`)과 각주(`edit/note/`)가 동일한 원자 토큰 스냅/확장/차단 함수를 공유한다(S-MECH).
- [x] `spliceTextIntoRuns`에 원자 토큰 "뒤로 붙이기" 소프트 리다이렉트가 남아있지 않다.
- [x] `CrossRefFormatDialog`에서 빌딩 블록별 `characterStyleName` 설정 및 저장이 동작한다.
- [x] `CrossReferencesPane`에서 `convertCrossReferenceToText`가 1 Undo 스냅샷으로 동작한다.
- [x] `packages/layout-element`, `packages/layout-editor`, `apps/pdf-gen` 모두 `tsc --noEmit` 및 `vitest run` 전부 통과한다.

---

## 5. 검증 및 결함 수정 기록 (Verification & Fix Log)

검증 전문 에이전트(`Cross-Reference Implementation Verifier`)가 구현 완료분을 전수 검증한 뒤 발견된 결함·미흡·중복·테스트 갭을 모두 수정하고 재검증하였다.

### 5.1 검증에서 발견된 결함 및 수정 내역

| 구분 | 대상 파일 | 발견된 결함 | 수정 내용 |
|---|---|---|---|
| **WU-XREF-1** | `packages/layout-element/src/edit/run-map.ts` | `expandRangeOutsideAtomicTokens`가 `start > end` 역방향 입력을 내부에서 정규화하지 않음 | 함수 진입부에서 `Math.min(start, end)` / `Math.max(start, end)`로 정규화 |
| **WU-XREF-2** | `packages/layout-element/src/edit/text-edit-controller.ts` | 1) `_onDoubleClick`에서 구두점 포함 원자 토큰(`"3.2절"`) 더블클릭 시 토큰 전체가 아닌 일부만 선택됨<br>2) `_onCompositionStart`에 원자 토큰 내부 진입 방어 가드 부재 | 1) 더블클릭 오프셋이 원자 토큰 내부면 토큰 전체 선택 + `expandRangeOutsideAtomicTokens` 적용<br>2) 조합 시작 시 `snapOffsetOutsideAtomicToken`으로 경계 스냅 |
| **WU-XREF-3 (S-MECH)** | `packages/layout-element/src/edit/note/note-pointer.ts` | 1) `_flushDrag`에서 `selection`만 확장하고 `moveNoteCaret`에 raw `hit.offset`을 전달해 커서가 토큰 내부에 머무름<br>2) `beginDrag` Shift+Click 및 `handleClick`/`handleDoubleClick`에 `_expandNoteSelection` 미적용 | 1) 확장된 `focusOffset`을 `moveNoteCaret`에 전달<br>2) Shift+Click 및 더블클릭 경로에 `_expandNoteSelection` 적용 |
| **WU-XREF-3 (S-MECH)** | `packages/layout-element/src/edit/note/note-text-surface.ts` | `resolveCoverageHit`가 반환하는 `noteOffset`에 `snapOffsetOutsideAtomicToken` 미적용 | `snapOffsetOutsideAtomicToken(runMapFromContent(note.content), resolved.noteOffset, "nearest")` 적용 |
| **WU-XREF-3 (S-MECH)** | `packages/layout-element/src/edit/note-text-controller.ts` | `_handleInput`에 본문 `_onInput`과 동등한 `isOffsetInsideAtomicToken` 차단 가드 부재 | `prevSel === null`이고 커서가 원자 토큰 내부면 경계로 스냅 후 조기 반환(삽입 차단) |
| **WU-XREF-4 (중복 제거)** | `packages/layout-element/src/engine/cross-ref-engine.ts` | `updateAllCrossReferences`와 `convertCrossReferenceToTextInDocument`가 동일한 프레임/문서 순회 워커(`updateCrossRefTokensInFrames` vs `stripCrossRefTokensInFrames`)를 중복 구현함 | 공용 `mapFramesContent` / `mapDocumentContents` 단일 워커로 통합 |
| **WU-XREF-5** | `packages/layout-editor/src/components/dialog/cross-ref-format-dialog.tsx` | `'__none__'` 매직 문자열이 3곳에 산재 | `NONE_CHAR_STYLE_VALUE = '__none__'` 상수로 추출 |
| **WU-XREF-3/6 (테스트 갭)** | `packages/layout-element/src/edit/cross-ref-atomic-editing.test.ts`, `packages/layout-element/src/engine/cross-ref-engine.test.ts` | 1) 각주 방향키·Shift 선택·`_handleInput` 차단 테스트 부재<br>2) 빌딩 블록 `characterStyleName`의 `printPostData` 출력 및 `convertCrossReferenceToTextInDocument` 전후 인쇄 동일성 테스트 부재 | 1) 각주 방향키/Shift+ArrowRight 및 `_handleInput` 차단 회귀 테스트 추가<br>2) `PageEngine.printPostData`에서 빌딩 블록 스타일(`fontWeight: 700`, CMYK `color`) 및 변환 전후 출력 동일성 검증 테스트 추가 |

| **WU-XREF-3 (S-MECH)** | `packages/layout-element/src/edit/note/note-composition.ts`, `packages/layout-element/src/edit/edit-manager.ts` | 1) `NoteCompositionController.start()`에 원자 토큰 경계 스냅 가드 누락(2차 `update` 시 토큰 삭제 가능성)<br>2) `EditManager.focusNote`의 `options.selection`에 `expandRangeOutsideAtomicTokens` 미적용 | 1) `NoteCompositionController.start()`에 `snapOffsetOutsideAtomicToken` 스냅 추가<br>2) `focusNote`에서 `options.selection`에 `expandRangeOutsideAtomicTokens` 적용 |
| **WU-XREF-2/3 (경미)** | `packages/layout-element/src/edit/text-edit-controller.ts`, `packages/layout-element/src/edit/note/note-pointer.ts` | 1) `_onDoubleClick`이 스냅 후 오프셋을 사용해 `insideToken` 분기에 도달하지 못함<br>2) `note-pointer.ts` `handleClick` 더블클릭에 `word.end > word.start` 가드 누락 | 1) `_onDoubleClick`이 raw `getNearestOffsetFromPoint`를 사용해 토큰 내부 더블클릭 시 토큰 전체 선택<br>2) `word.end > word.start` 가드 추가 |

### 5.2 최종 검증 결과

- `pnpm --dir packages/layout-element tsc --noEmit`: 0 errors
- `pnpm --dir packages/layout-editor tsc --noEmit`: 0 errors
- `pnpm --dir apps/pdf-gen tsc --noEmit`: 0 errors
- `pnpm --dir packages/layout-element vitest run`: 90개 파일, 1013개 테스트 통과
- `pnpm --dir packages/layout-editor vitest run`: 77개 파일, 758개 테스트 통과
- `pnpm --dir apps/pdf-gen vitest run`: 22개 파일, 99개 테스트 통과

