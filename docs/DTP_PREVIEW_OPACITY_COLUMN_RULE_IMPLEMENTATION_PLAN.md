# DTP 고도화 구현 계획 — 미리보기 통합(`W`) · 객체 전체 투명도 · 다단 구분선 및 수직 균등 배치

> **기준 문서:** [`docs/DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) (§3.7 잔여 · §4.1 일부 · §4.4)  
> **작성일:** 2026-12-02  
> **대상 패키지:** `packages/layout-element`, `packages/imaging`, `apps/pdf-gen`, `packages/layout-editor`, `packages/dto`  
> **규칙 참조:** [`AGENTS.md`](../AGENTS.md) · [`RULES.md`](../RULES.md) (`type-first`, `arrow-first`, barrel 규칙, `exactOptionalPropertyTypes` 조건부 스프레드)

---

## 0. 착수 전 필수 확인 (사전 계약 및 안전 수칙)

1. **`packages/layout-element/` 수정 승인 필수**: Track B(객체 전체 투명도)와 Track C(다단 구분선·수직 균등 배치)는 공유 레이아웃 엔진(`packages/layout-element/`)을 수정하므로, 구현 착수 전 사용자에게 `packages/layout-element/` 변경 승인을 받아야 한다. Track A(미리보기 통합 `W`)는 `@publix/layout-editor` 단독 변경으로 즉시 착수 가능하다.
2. **직렬화 Byte-Identity (`omit-when-*`)**:
   - 신규 필드를 사용하지 않는 기존 CTS/DTP 문서는 직렬화 JSON, `PrintPostData`, PDF 출력이 **1바이트도 변하지 않아야** 한다.
   - `FrameData.opacity`: `undefined` 또는 `>= 1`이면 직렬화 및 `PrintPostData`에서 키를 생략한다(**omit-when-one**).
   - `TextFrameData.columnRule`: `undefined` 또는 `width <= 0`이면 직렬화 및 `PrintPostData`에서 키를 생략한다(**omit-when-undefined**).
   - `ParagraphStyle.verticalAlign`: 기존 기본값 `'top'` 또는 `undefined` 동작 불변. `'justify'`일 때만 신규 분기 적용.
3. **엔진-우선 & DOM-Node(PDF) 패리티**:
   - 모든 좌표·투명도·구분선 기하·수직 균등 배치는 `packages/layout-element/src/engine/` 순수 계층에서 산출하며, DOM과 `apps/pdf-gen`이 동일한 엔진 출력을 소비한다.
4. **패키지 토폴로지 주의**:
   - `packages/layout-editor`와 `packages/dto`는 TS 소스를 직접 소비하지만, `packages/imaging` 및 `packages/layout-element`를 `apps/pdf-gen` 등이 `dist/`로 소비하는 경우 변경 후 `tsc --noEmit` 및 필요 시 빌드 확인이 필요하다.

---

## 1. 전체 트랙 요약 및 의존성

| 트랙 | 범위 | `layout-element` 수정 | 주요 대상 패키지 | 비고 |
| :--- | :--- | :---: | :--- | :--- |
| **Track A** | **미리보기 통합 (`W`)** | 불필요 | `packages/layout-editor` | 독립 즉시 착수 가능 |
| **Track B** | **객체 전체 투명도 (`opacity`)** | 필요 | `layout-element`, `imaging`, `pdf-gen`, `layout-editor`, `dto` | `backgroundOpacity`와 분리·곱연산 |
| **Track C** | **다단 구분선(`columnRule`) · 인셋 점검 · 수직 균등 배치(`verticalAlign: 'justify'`)** | 필요 | `layout-element`, `imaging`, `pdf-gen`, `layout-editor`, `dto` | `padding*` 인셋은 기구현 — UI 접근성만 보강 |

---

## 2. Track A — 미리보기 통합 (`W`)

### 2.1 현황 분석
- [`packages/layout-editor/src/components/layout-editor.tsx`](../packages/layout-editor/src/components/layout-editor.tsx#L678-L686)에 3개의 독립 UI 상태가 존재한다:
  - `showPlaceholderBorders` (기본 `true`) → `EditManager.showPlaceholderBorders`, `LayoutDocument.bleedGuideVisible`, `CanvasRuler.showGuides`, `use-guide-interaction` 제어
  - `showThreadConnectors` (기본 `true`) → `EditManager.showThreadConnectors`
  - `showRulers` (기본 `true`) → `rulersActive = resolvedFeatures.rulersAndGuides === true && showRulers && !isViewer`
- [`packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx`](../packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx#L351-L395)에는 눈금자 토글(`Ctrl+Alt+R`)과 안내선 토글(`SquareDashed`) 버튼이 각각 분리되어 있고, 3개를 한 번에 끄고 복원하는 통합 버튼과 `W` 단축키가 없다.
- **중요 충돌 지점**: [`packages/layout-element/src/edit/table-keyboard-controller.ts`](../packages/layout-element/src/edit/table-keyboard-controller.ts#L155)에서 **표 셀 블록 선택(`this._selection !== null`)** 활성 시 `lowerKey === 'w'`가 열 너비 균등 분할(`handleEqualizeWidth`)을 실행하고 `event.preventDefault(); event.stopPropagation();`를 호출한다.

### 2.2 상태 모델 및 원자적 토글/복원 설계
- **스냅샷 타입** (`layout-editor.tsx` 내부):
  ```typescript
  type PreviewRestoreSnapshot = {
    showPlaceholderBorders: boolean;
    showRulers: boolean;
    showThreadConnectors: boolean;
  };
  ```
- **상태 추가**:
  - `const [isPreviewMode, setIsPreviewMode] = React.useState(false);`
  - `const previewSnapshotRef = React.useRef<PreviewRestoreSnapshot | null>(null);`
- **토글 핸들러 (`togglePreviewMode`)**:
  - `isViewer`가 `true`이면 동작하지 않는다.
  - 현재 `isPreviewMode === false` → 진입:
    1. `previewSnapshotRef.current = { showPlaceholderBorders, showRulers, showThreadConnectors };`
    2. `setShowPlaceholderBorders(false);`
    3. `setShowRulers(false);`
    4. `setShowThreadConnectors(false);`
    5. `setIsPreviewMode(true);`
  - 현재 `isPreviewMode === true` → 해제(복원):
    1. `const snap = previewSnapshotRef.current;`
    2. 스냅샷이 있고 하나라도 `true`이면 해당 값들로 복원; 스냅샷이 없거나 3개 모두 `false`였다면 최소 가시 복원(`showPlaceholderBorders: true, showRulers: true, showThreadConnectors: true`)을 적용한다.
    3. `previewSnapshotRef.current = null;`
    4. `setIsPreviewMode(false);`
- **개별 토글 연동(자동 해제)**:
  - 사용자가 미리보기 상태에서 눈금자(`Ctrl+Alt+R` 또는 툴바 버튼), 안내선 버튼, 스레드 연결선(`Ctrl+Alt+Y` 또는 리본 버튼)을 수동으로 `true`로 켜면 `setIsPreviewMode(false); previewSnapshotRef.current = null;`을 실행하여 상태 불일치를 방지한다.
- **`_editorMetadata` 직렬화**:
  - 기존 [`editor-metadata.ts`](../packages/layout-editor/src/lib/editor-metadata.ts#L125-L136)의 `showPlaceholderBorders`, `showRulers`, `showThreadConnectors` 3개 필드를 그대로 유지한다. 미리보기 스냅샷은 휘발성 UI 상태이므로 메타데이터 스키마를 변경하지 않는다.

### 2.3 키보드 단축키 (`W`) 및 충돌 가드
- 대상 파일: [`packages/layout-editor/src/hooks/use-editor-keyboard.ts`](../packages/layout-editor/src/hooks/use-editor-keyboard.ts)
- 옵션 추가: `isViewer?: boolean`, `onTogglePreviewMode?: () => void`
- 처리 조건 (`!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey` 블록 내):
  1. `if (e.defaultPrevented) return;` — 표 셀 블록 선택 시 `table-keyboard-controller.ts`가 이미 처리했거나 모달/컴포넌트가 소비한 이벤트 무시.
  2. `!inTextEdit && !inInput && !isViewer` 확인 (`manager?.focusedTextFrame == null` 및 `HTMLInputElement`/`HTMLTextAreaElement`/`HTMLSelectElement`/`isContentEditable` 제외).
  3. `e.key.toUpperCase() === 'W'`이면 `e.preventDefault(); onTogglePreviewMode?.(); return;`
- 주의: `use-editor-keyboard.ts` 의존성 배열에 `onTogglePreviewMode`, `isViewer`를 추가한다.

### 2.4 툴바 UI 및 단축키 도움말
- [`packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx`](../packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx):
  - Props 추가: `isPreviewMode?: boolean`, `onTogglePreviewMode?: () => void`
  - 눈금자/안내선 버튼 바로 아래에 **미리보기 모드 토글 버튼** 추가 (`Eye` / `EyeOff` 또는 `Monitor` 아이콘 from `lucide-react`, `aria-label="미리보기 모드"`, `aria-pressed={isPreviewMode}`, `className={cn('size-8', isPreviewMode && 'bg-primary/15 text-primary')}`).
  - Tooltip: `<span>{isPreviewMode ? '편집 보기 복원' : '미리보기 모드'}</span>` + `<ShortcutKeys keys={['W']} />`.
- [`packages/layout-editor/src/components/toolbar/editor-shortcut-data.ts`](../packages/layout-editor/src/components/toolbar/editor-shortcut-data.ts):
  - `'전역'` 카테고리에 `{ keys: ['W'], action: '미리보기 모드 토글 (안내선·눈금자·스레드 연결선 일괄 숨김/복원)' }` 추가.

### 2.5 Track A 검증 계획
- 테스트 파일 신설: `packages/layout-editor/src/components/toolbar/preview-mode.test.tsx` (또는 `hooks/use-editor-keyboard.preview.test.ts`)
- 필수 검증 항목:
  1. 초기 상태(`showPlaceholderBorders: true, showRulers: false, showThreadConnectors: true`)에서 `W` 키 입력 시 3개 상태 모두 `false`로 전환되고 `isPreviewMode === true`.
  2. 다시 `W` 키 입력 시 직전 스냅샷(`true, false, true`)으로 정확히 복원(`showRulers`가 `false`였던 상태 유지).
  3. 텍스트 편집 포커스(`focusedTextFrame !== null`) 또는 `<input>` 포커스 중 `W` 키 입력 시 미리보기 토글이 발동하지 않음.
  4. `e.defaultPrevented === true`인 `W` 이벤트(표 셀 블록 선택 등)는 무시됨.
  5. 미리보기 상태에서 `onShowRulersChange(true)` 호출 시 `isPreviewMode`가 `false`로 해제됨.

---

## 3. Track B — 객체 전체 투명도 (`FrameData.opacity`)

### 3.1 현황 분석
- [`FrameData.backgroundOpacity`](../packages/layout-element/src/types/layout/frame.type.ts#L270)는 프레임 배경색의 알파만 제어한다(`getCSSColor() + getOpacityHex()`).
- 이미지, 텍스트, 테두리, 선(`shape: 'line'`), 표, 중첩 프레임 전체를 반투명하게 만드는 `opacity` 속성이 없다.
- PDF 출력([`render-pdf.ts`](../apps/pdf-gen/src/document-pdf/render-pdf.ts#L300-L555))은 `drawBackgroundItems` → `drawImageItems` → `drawBorderTextItems` **3패스** 구조로 동작한다.

### 3.2 데이터 모델 및 직렬화 계약 (`packages/layout-element/src/types/`)
1. [`frame.type.ts`](../packages/layout-element/src/types/layout/frame.type.ts):
   - `FrameData`에 추가:
     ```typescript
     /**
      * 객체 전체 불투명도 (0~1). 프레임의 배경·테두리·내부 텍스트·이미지·표·자식 프레임
      * 전체에 곱연산으로 적용된다.
      * 생략 또는 1이면 완전 불투명(**omit-when-one** — 직렬화 시 키 생략).
      */
     opacity?: number;
     ```
2. [`post-data.type.ts`](../packages/layout-element/src/types/print/post-data.type.ts):
   - `PrintPostData`에 추가:
     ```typescript
     /**
      * 유효 누적 객체 불투명도 (0~1, 조상 프레임들의 opacity 곱 × 자기 opacity).
      * **omit-when-one**: 1 이상이거나 미설정이면 키를 생략한다 (기존 스냅샷 byte-identity).
      */
     opacity?: number;
     ```

### 3.3 엔진 구현 (`packages/layout-element/src/engine/`)
1. **정규화 유틸** (`frame-engine.ts` 또는 `frame-normalize.ts`):
   - `normalizeFrameOpacity(value: number | undefined): number | undefined`:
     - `value === undefined || !Number.isFinite(value)` → `undefined`
     - `const clamped = Math.max(0, Math.min(1, value));`
     - `clamped >= 1 - 1e-9` → `undefined` (**omit-when-one**)
     - 그 외 `clamped` 반환.
2. **`FrameEngine` ([`frame-engine.ts`](../packages/layout-element/src/engine/frame-engine.ts))**:
   - Getter/Setter: `get opacity(): number | undefined`, `set opacity(value: number | undefined)` (정규화 후 동일하면 no-op; `undefined`면 `_data`에서 키 제거 후 `_dirty` / 업데이트).
   - `data` 변경 비교 및 `extractData`: 정규화된 `opacity`만 보존(`1`이면 생략).
   - **누적 투명도 계산 및 `printPostData` 전파**:
     - `FrameEngine.printPostData` (또는 내부 helper `_buildPrintPostData(inheritedOpacity = 1)`):
       - `const selfOpacity = this._data.opacity ?? 1;`
       - `const effectiveOpacity = inheritedOpacity * selfOpacity;`
       - `const opacityEntry = effectiveOpacity < 1 - 1e-9 ? { opacity: effectiveOpacity } : {};`
       - 프레임 자체(`line` 포함) 엔트리에 `...opacityEntry` 부여.
       - 직계 자식 전파:
         - `child instanceof FrameEngine`: `child._buildPrintPostData(effectiveOpacity)` 호출(중첩 프레임 곱연산).
         - `child instanceof TextFrameEngine` / `ImageEngine` / `TableEngine`: 반환된 `PrintPostData[]` 각 항목(표의 경우 `table`, `td` 및 셀 내부 중첩 `frame`/`text-frame`/`image` 포함)에 `opacity`가 이미 있으면 `item.opacity * effectiveOpacity`, 없으면 `effectiveOpacity < 1`일 때 `opacity: effectiveOpacity`를 병합한다.
3. **마스터 동기화 ([`master-ops.ts`](../packages/layout-element/src/engine/master-ops.ts#L994))**:
   - `syncOptionalFrameField(next, masterFrame, "opacity");` 추가.
4. **프레임 복제/변환**:
   - `clone` / `extractData` / `flip` 경로에서 `opacity`가 누락 없이 보존·생략되는지 확인.

### 3.4 DOM 렌더링 (`packages/layout-element/src/components/layout/frame.element.ts`)
- `FrameElement`에 `_opacity?: number`, `get opacity()`, `set opacity()`, `getData()`/`setData()` 연동.
- `_applyStyle()`에서 `:host` CSS에 적용:
  ```typescript
  opacity: this._opacity !== undefined && this._opacity < 1 ? String(this._opacity) : '',
  ```
- **설계 트레이드오프 및 주의사항**:
  - `:host`에 `opacity`를 적용하면 CSS 스펙에 의해 프레임의 배경·테두리·SVG 타원/선·내부 텍스트·이미지·자식 프레임이 **하나의 오프스크린 그룹**으로 합성되므로 내부 요소 간 겹침이 이중 블렌딩되지 않는다.
  - 단, Shadow DOM 내부에 있는 `.resize-handle`과 스레드 포트도 함께 반투명해지므로, `opacity === 0`에 가까운 프레임 선택 시 핸들 가시성을 보완하려면 선택 상태(`:host([selected])`)에서 핸들에 별도 처리(예: `opacity`가 매우 낮을 때 최소 외곽선 유지 또는 추후 핸들 레이어를 외부 오버레이로 분리) 여부를 추후 검토한다.

### 3.5 PDF 렌더링 (`packages/imaging` + `apps/pdf-gen`)
- **PDF 투명도 적용 전략**:
  - **1차 구현(권장)**: 기존 3패스 아키텍처(`drawBackgroundItems` → `drawImageItems` → `drawBorderTextItems`)를 유지하면서, 각 드로잉 프리미티브에 `ExtGState`(`/ca` fill alpha, `/CA` stroke alpha)를 일관 적용한다.
  - (참고: 프레임 단위 Transparency Group Form XObject 합성은 P2 블렌드 모드/드롭 섀도우 도입 시 일괄 전환한다. 1차 방식에서는 프레임 내부 요소끼리 겹칠 때 미세한 투과가 있을 수 있음을 인지한다.)
- **`packages/imaging/src/pdf/` 공용 헬퍼 신설** (`opacity-gs.ts` 또는 `draw-background.ts` 확장):
  - `buildOpacityGraphicsStateOperator(page: PDFPage, fillAlpha: number, strokeAlpha = fillAlpha): PDFOperator | null`:
    - `fillAlpha >= 1 && strokeAlpha >= 1`이면 `null` 반환 (기존 무투명 PDF 스트림 **byte-identical** 유지!).
    - 그 외 `page.doc.context.obj({ Type: 'ExtGState', ...(fillAlpha < 1 && { ca: fillAlpha }), ...(strokeAlpha < 1 && { CA: strokeAlpha }) })` 등록 후 `setGraphicsState(key)` 반환.
- **각 드로잉 함수 확장** (모두 `opacity?: number` 옵셔널 파라미터 추가, 생략/`>= 1` 시 기존 경로 100% 불변):
  1. `drawBackground` ([`draw-background.ts`](../packages/imaging/src/pdf/draw-background.ts)): 이미 `opacity` 지원. `render-pdf.ts`에서 호출 시 `effectiveOpacity = (backgroundOpacity ?? 1) * (postItem.opacity ?? 1)` 전달.
  2. `drawBorder` ([`draw-border.ts`](../packages/imaging/src/pdf/draw-border.ts)): `DrawBorderConfig.opacity?: number` 추가 — `pushGraphicsState()` 직후 `buildOpacityGraphicsStateOperator(page, opacity, opacity)` 삽입 (`fill`과 `stroke` 경로 모두 커버).
  3. `drawLine` (`packages/imaging/src/pdf/draw-line.ts`): `DrawLineConfig.opacity?: number` 추가 — 스트로크 및 화살표 채움 모두 `ca`/`CA` 적용.
  4. `drawTextDecoration` (`packages/imaging/src/pdf/draw-text-decoration.ts`): `opacity?: number` 추가.
  5. `drawTableBorderEdges` / `drawDiagonals` (`packages/imaging/src/pdf/`): `opacity?: number` 추가.
  6. `overlayImageOnPdf` ([`apps/pdf-gen/src/lib/overlay-image.ts`](../apps/pdf-gen/src/lib/overlay-image.ts)): `OverlayConfig.opacity?: number` 추가 — `drawPage` 전 `pushGraphicsState()` 블록 내부에 `buildOpacityGraphicsStateOperator(page, opacity, opacity)` 삽입 (`rotated` 분기와 비회전 분기 모두 처리).
  7. `drawTextFrameChars` ([`apps/pdf-gen/src/document-pdf/render-pdf.ts`](../apps/pdf-gen/src/document-pdf/render-pdf.ts#L137)): `opacity?: number` 파라미터 추가 — `opacity < 1`이면 전체 글자 루프를 `pushGraphicsState()` + `setGraphicsState(gs)` + `popGraphicsState()`로 감싸 한 번만 `ExtGState`를 설정한다.
- **주의 (`merge-pdfs.ts`)**: `apps/pdf-gen/src/document-pdf/merge-pdfs.ts`가 페이지 리소스(`ExtGState`)를 병합 시 보존하는지 기존 테스트(`merge-pdfs.test.ts`)로 확인한다.

### 3.6 편집기 UI 및 DTO (`packages/layout-editor`, `packages/dto`)
- **`packages/dto/src/agent/layout-op.schema.ts`**:
  - `FrameSetPropsOpSchema`, `FrameCreateOpSchema`에 `opacity: z.number().min(0).max(1).optional()` 추가.
  - `packages/dto/src/agent/tool-catalog.ts`의 `frame.setProps` / `frame.create` 설명에 `opacity` 추가.
- **`packages/layout-editor`**:
  - [`frame-style-dialog.tsx`](../packages/layout-editor/src/components/dialog/frame-style-dialog.tsx): `전체 투명도` 슬라이더/숫자 입력(`0~100%`) 추가 (기존 `배경 투명도`와 라벨을 명확히 구분).
  - [`frame-ribbon-group.tsx`](../packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx): 프레임 리본 그룹에 `전체 투명도` 슬라이더/팝오버 추가.
  - [`layout-editor-utils.ts`](../packages/layout-editor/src/components/util/layout-editor-utils.ts) & [`editor-commands.ts`](../packages/layout-editor/src/lib/editor-commands.ts): 다중 선택 공통값 추출, `opacity` 변경 및 undo/redo 스냅샷 연동.
  - `packages/layout-element/src/react/components/layout-frame.tsx`: `opacity?: number` prop 전달.

### 3.7 Track B 검증 계획
- **엔진 테스트** (`packages/layout-element/src/engine/frame-opacity.test.ts` 신설):
  1. `opacity: undefined` 및 `opacity: 1` 설정 시 `extractData`와 `printPostData`에 `opacity` 키가 생략됨(byte-identity).
  2. `opacity: 0.5` 부모 프레임 내 자식 `TextFrame`, `Image`, `Table`, 중첩 `Frame(opacity: 0.4)`의 `printPostData`에 각각 `0.5` 및 누적 `0.2`가 전파됨.
  3. `backgroundOpacity: 0.5` + `opacity: 0.5` 조합 시 엔진 데이터는 각각 유지되고, PDF 호출 측에서 곱연산(`0.25`)됨.
- **PDF 테스트** (`apps/pdf-gen/src/document-pdf/frame-opacity.test.ts` 신설):
  1. `opacity: 0.5` 프레임(배경 + 테두리 + 텍스트 + 이미지) PDF 생성 후 PDF 스트림 내 `/GS` `ExtGState` 오퍼레이터(`/ca 0.5`, `/CA 0.5`) 존재 검증.
  2. `opacity` 미설정 문서는 생성된 PDF 오퍼레이터가 기존과 동일함을 확인.

---

## 4. Track C — 다단 구분선(Column Rule) · 인셋 점검 · 수직 균등 배치(`verticalAlign: 'justify'`)

### 4.1 현황 및 인셋(Inset) 스코프 정리
- **프레임 내 텍스트 인셋**: `FrameData`의 `paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft`가 이미 [`FrameEngine`](../packages/layout-element/src/engine/frame-engine.ts#L635-L735), [`TextFrameEngine`](../packages/layout-element/src/engine/text-frame-engine.ts), [`frame-style-dialog.tsx`](../packages/layout-editor/src/components/dialog/frame-style-dialog.tsx#L454), [`frame-ribbon-group.tsx`](../packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx#L570), [`layout-op.schema.ts`](../packages/dto/src/agent/layout-op.schema.ts#L112-L115)에 **이미 구현되어 있다**.
  - **잔여 보강(UI 접근성)**: [`ColumnSettingDialog`](../packages/layout-editor/src/components/dialog/column-setting-dialog.tsx) 또는 [`TextStylePanel`](../packages/layout-editor/src/components/text-style/text-style-panel.tsx)에서 프레임 인셋(`paddingTop/Right/Bottom/Left`)을 별도로 열지 않아도 바로 확인/편집할 수 있도록 연동(선택적 편의)하고, 인셋이 적용된 상태에서 다단 구분선과 `verticalAlign: 'justify'`가 `contentAbsRect` (`absHeight - paddingTop - paddingBottom`) 기준으로 정확히 계산되는지 검증한다.
- **다단 구분선(Column Rule)**: `TextFrameData`에 `column` / `gap`만 있고 단 사이 세로 구분선 모델/렌더러/PDF 출력이 없다.
- **수직 균등 배치**: `VerticalAlign`은 `'top' | 'center' | 'bottom'`만 지원하며 `'justify'`가 없다.

### 4.2 다단 구분선 (`TextFrameData.columnRule`) 설계
1. **데이터 모델 ([`text-frame.type.ts`](../packages/layout-element/src/types/layout/text-frame.type.ts))**:
   ```typescript
   export type TextFrameColumnRule = {
     /** 구분선 두께 (mm). 0 이하이면 비표시 */
     width: number;
     /** 구분선 색상 (`ColorRegistry` CMYK 키 이름) */
     color: string;
     /** 선 스타일. 기본값 `'solid'` */
     style?: FrameBorderStyle; // 'solid' | 'dotted' | 'dashed'
     /** 상단 인셋 오프셋 (mm, 양수면 위에서 안쪽으로 축소). 기본값 0 */
     insetTop?: number;
     /** 하단 인셋 오프셋 (mm, 양수면 아래에서 안쪽으로 축소). 기본값 0 */
     insetBottom?: number;
   };
   ```
   - `TextFrameData`에 `columnRule?: TextFrameColumnRule;` 추가 (**omit-when-undefined**).
   - `PrintPostData` ([`post-data.type.ts`](../packages/layout-element/src/types/print/post-data.type.ts))에 `columnRules?: PrintPostColumnRule[];` 추가 (**omit-when-empty**):
     ```typescript
     export type PrintPostColumnRule = {
       x: number;       // 시작 X (mm, 회전 시 변환 원점 기준 로컬 또는 절대 좌표)
       y1: number;      // 상단 Y (mm)
       y2: number;      // 하단 Y (mm)
       width: number;   // 두께 (mm)
       color: CMYKColor;
       style: FrameBorderStyle;
     };
     ```
2. **엔진 기하 계산 (`TextFrameEngine`)**:
   - `computeColumnRuleSegments(): ColumnRuleLocalSegment[]`:
     - `const rule = this._data.columnRule;`
     - `if (!rule || rule.width <= 0 || this._columnWidths.length < 2) return [];`
     - `const parentH = this._inheritStyle?.parentHeight ?? 0;`
     - `const y1 = Math.max(0, rule.insetTop ?? 0);`
     - `const y2 = Math.max(y1, parentH - Math.max(0, rule.insetBottom ?? 0));`
     - `if (y2 <= y1) return [];`
     - 각 단 경계 $i \in [0, K-2]$에 대해:
       - `const x = this.columnLeftOffset(i) + (this._columnWidths[i] ?? 0) + (this._gaps[i] ?? 0) / 2;`
       - `{ x, y1, y2, width: rule.width, color: rule.color, style: rule.style ?? 'solid' }` 방출.
   - `paragraph-print.ts` (`buildTextFramePrintPostData`):
     - 회전이 없을 때: `x = absLeftMm + seg.x`, `y1 = absTopMm + seg.y1`, `y2 = absTopMm + seg.y2`.
     - 회전이 있을 때: `PrintPostData<TextFrameData>`의 `rect`/`rotation` 규약과 동일하게 변환 원점 `entryOrigin` 기준 상대 좌표(`absTransform` 적용 — `buildTextFramePrintPostData`의 기존 `decorations` 좌표 변환 패턴과 100% 동일하게 처리).
     - `columnRules.length > 0`일 때만 `PrintPostData`에 `columnRules` 키를 포함한다(omit-when-empty).
3. **DOM 렌더링 ([`text-frame.element.ts`](../packages/layout-element/src/components/layout/text-frame.element.ts))**:
   - `TextFrameElement`에 `columnRule` getter/setter 및 `_model.data` 비교(`structureUnchanged` 판정 또는 별도 스타일 갱신) 반영.
   - Shadow DOM 내부에 `<div data-column-rules>` 컨테이너(또는 `<svg data-column-rules>`)를 생성하여 `this._model.computeColumnRuleSegments()` 결과를 렌더링한다(`pointer-events: none`, `zIndex: 0`).
   - 각 구분선은 `left: ${seg.x}mm; top: ${seg.y1}mm; height: ${seg.y2 - seg.y1}mm; width: 0; border-left: ${seg.width}mm ${seg.style} ${cssColor}; transform: translateX(-50%);` (또는 SVG `<line>`으로 `solid`/`dashed`/`dotted` 정밀 패리티).
4. **PDF 렌더링 ([`render-pdf.ts`](../apps/pdf-gen/src/document-pdf/render-pdf.ts#L402-L407))**:
   - `drawBorderTextItems` 내 `type === 'text-frame'` 분기에서 `columnRules`가 존재하면 각 rule을 `drawLine` (from `@publix/imaging`)로 그린다 (`rect: { x: rule.x, y: rule.y1, width: 0, height: rule.y2 - rule.y1 }` 또는 수직선 좌표, `strokeWidth: rule.width`, `strokeStyle: rule.style`, `color: rule.color`, `rotation`, `opacity`).

### 4.3 수직 균등 배치 (`verticalAlign: 'justify'`) 및 오버랩·걸침 연동 설계
1. **데이터 모델 ([`paragraph-style.type.ts`](../packages/layout-element/src/types/style/paragraph-style.type.ts#L5))**:
   - `export type VerticalAlign = 'top' | 'center' | 'bottom' | 'justify';`
2. **엔진 수직 배치 공식 (`TextFrameEngine`)**:
   - 기존 `_computeAlignOffsetMm(column, effectiveColumnHeightMm, baseFontSizeMm, columnHeightMm)`는 단일 `alignOffsetMm`만 반환한다.
   - 신규 메서드 추가:
     ```typescript
     public _computeColumnVerticalLayoutMm(
       column: TextLineData[],
       effectiveColumnHeightMm: number,
       baseFontSizeMm: number,
       columnHeightMm: number,
     ): { alignOffsetMm: number; lineExtraGapMm: number }
     ```
   - 계산 규칙:
     - 기존과 동일하게 `visibleLineCount` ($N$)와 `contentHeightMm` 계산.
     - `verticalAlign === 'center'`: `{ alignOffsetMm: columnHeightMm > contentHeightMm ? (columnHeightMm - contentHeightMm) / 2 : 0, lineExtraGapMm: 0 }`
     - `verticalAlign === 'bottom'`: `{ alignOffsetMm: columnHeightMm > contentHeightMm ? columnHeightMm - contentHeightMm : 0, lineExtraGapMm: 0 }`
     - `verticalAlign === 'justify'`:
       - `visibleLineCount >= 2 && columnHeightMm > contentHeightMm`이면:
         - `lineExtraGapMm = (columnHeightMm - contentHeightMm) / (visibleLineCount - 1)`
         - `alignOffsetMm = 0`
       - 그 외($N \le 1$ 또는 넘침/꽉 참): `{ alignOffsetMm: 0, lineExtraGapMm: 0 }` (상단 정렬과 동일).
     - `verticalAlign === 'top'` (기본): `{ alignOffsetMm: 0, lineExtraGapMm: 0 }`.
   - **모든 라인 Y 좌표 소비처 일괄 업데이트** (반드시 빠짐없이 통합):
     1. `TextFrameEngine.genLineStyle(columnIndex, lineIndex)`: `top = ${alignOffsetMm + cumulativeTop + lineIndex * lineExtraGapMm}mm`
     2. `TextFrameEngine.getCharRect(sourceOffset)`
     3. `TextFrameEngine.getSelectionRects(start, end)`
     4. `TextFrameEngine` hit-test (`_hitTestColumn` 등 `_computeAlignOffsetMm` 호출부)
     5. `paragraph-print.ts` (`buildTextFramePrintPostData` — 1차/2차 패스 모두)
     6. `paragraph-canvas.ts` (라인 top 계산부)
3. **오버랩(텍스트 회피) 및 걸침 상태(Cross-Page Span) 필수 연동 계약**:
   - **Prefix Cache 우회 가드 ([`text-frame-engine.ts`](../packages/layout-element/src/engine/text-frame-engine.ts#L1935))**:
     - 기존 `verticalAlign !== 'center' && verticalAlign !== 'bottom'` 조건(캐시 조회 L1935 및 캐시 빌드 L2014)을 `verticalAlign !== 'center' && verticalAlign !== 'bottom' && verticalAlign !== 'justify'`로 확장한다. (`justify`는 라인 추가/높이 변화 시 전체 라인의 Y 위치와 오버랩 회피 영역이 재계산되어야 하므로 prefix cache를 우회해야 한다.)
   - **2패스 재조판 확장 (`_layoutColumnsPass(alignOffsetsMm, lineExtraGapsMm?)`)**:
     - 기존 `_layoutColumnsPass(alignOffsetsMm)`는 컬럼 시작 오프셋만 전달하므로, `lineExtraGapsMm?: number[]` 파라미터를 추가하여 `curColumn`의 `lineIndex`번째 라인 Y 위치 추정 시 `alignOffsetsMm[curColumn] + lineIndex * (lineExtraGapsMm?.[curColumn] ?? 0)`를 반영한다.
     - 라인의 실제 Y 위치가 이동하면 `_detectTextWrapWithCache`에 전달되는 `lineRectMm`의 `top`이 정확히 갱신되어 **오버랩 객체(다른 프레임/이미지 윤곽)와의 충돌 회피 영역이 새 Y 좌표 기준으로 재계산**된다.
     - 재조판 루프(L1962, 최대 3회 반복) 조건을 `verticalAlign === 'center' || verticalAlign === 'bottom' || verticalAlign === 'justify'`로 확장하고, `prevLineCounts`뿐만 아니라 `lineExtraGapsMm`의 수렴 여부도 함께 확인한다.
   - **타원(`shape: 'ellipse'`) 및 둥근 모서리(`borderRadius`) 인셋 연동**:
     - `_layoutColumnsPass`가 갱신된 `lineRectMm.top`으로 코너/타원 현(chord) 좌우 인셋을 계산하므로, `justify`로 아래로 내려간 줄도 타원/둥근 모서리 경계를 벗어나지 않는다.
   - **걸침 프레임(`CrossPageDescriptor`) 및 다단 구분선 연동**:
     - 걸침 프레임의 `TextFrameEngine`은 소유 면·건넌 면의 모든 `overlayEngines`와 스프레드 기준 `parentAbsRect`를 주입받아 조판하므로, 위 `_layoutColumnsPass` 갱신만으로 건넌 면의 오버랩 객체도 동일하게 회피한다.
     - 인쇄(`apps/pdf-gen`) 시 `buildTextFramePrintPostData`가 `chars`, `decorations`, `columnRules`를 산출하며, 걸침 스니펫(`crossPageSnippets`)은 `PrintPostData<TextFrameData>` 단위를 면 경계로 평행이동·클립해 그리므로 걸침 상태의 수직 균등 배치·다단 구분선 모두 DOM과 100% 패리티를 유지한다.
4. **UI 및 DTO**:
   - `packages/layout-editor`:
     - `text-style-ribbon-group.tsx`, `text-style-panel.tsx`, `text-style.ts`, `text-style-briefing.tsx`, `text-style-dialog.tsx`, `page-setting-dialog.tsx`: `VERTICAL_ALIGN_OPTIONS` 및 라벨 맵에 `{ value: 'justify', label: '균등 배치', icon: <AlignVerticalSpaceAround /> }` 추가.
   - `packages/layout-editor/src/components/dialog/column-setting-dialog.tsx`:
     - `ColumnSetting` 타입 확장(`columnRule?: TextFrameColumnRule`), "단 구분선" 토글/두께/색상/스타일/상하 인셋 UI 추가.
     - (선택) 프레임 인셋(`paddingTop/Right/Bottom/Left`) 요약/바로가기 표시.
   - `packages/dto/src/agent/layout-op.schema.ts`:
     - `ParagraphStyleSchema`의 `verticalAlign` enum에 `'justify'` 추가.
     - `TextFrameSetProps` / `TextStyle` 관련 op 스키마에 `columnRule` 스키마 추가.

### 4.4 Track C 검증 계획
1. **다단 구분선 엔진 & PDF 테스트** (`packages/layout-element/src/engine/column-rule.test.ts`, `apps/pdf-gen/src/document-pdf/column-rule.test.ts`):
   - 1단 프레임에 `columnRule` 설정 시 세그먼트 0개(렌더/인쇄 미방출), 3단 프레임(`column: 3, gap: 4`)에서 2개 구분선의 X 좌표가 정확히 각 `gap` 중앙임을 수치 검증.
   - `insetTop`/`insetBottom` 적용 시 `y1`, `y2` 축소 검증.
   - `columnRule` 미설정 시 `extractData`/`printPostData` 키 생략(byte-identity) 검증.
   - 회전 프레임 및 **걸침 프레임(cross-page span)** 내 다단 구분선의 PDF 선분 좌표·클리핑·스트로크 오퍼레이터 검증.
2. **수직 균등 배치 테스트** (`packages/layout-element/src/engine/vertical-justify.test.ts`):
   - 높이 40mm 프레임에 3줄(contentHeight = 16mm) 배치 시 `lineExtraGapMm === (40 - 16) / 2 = 12mm` → 0번 줄 top=0, 1번 줄 top=12+lineH, 2번 줄 top=40-lastFontSize 검증.
   - 1줄만 있을 때(`N=1`)와 넘칠 때(`contentHeight >= columnHeight`) `lineExtraGapMm === 0` 검증.
   - **오버랩 회피 연동 검증**: 프레임 중앙/하단에 오버랩 프레임(`overlayEngines`)이 놓여 있을 때 `verticalAlign: 'justify'` 2패스 재조판이 이동된 Y 좌표 기준으로 줄 폭을 축소·회피하고, `getCharRect`·`genLineStyle`·`buildTextFramePrintPostData`의 좌표가 100% 일치함을 검증.
   - **걸침 상태(cross-page span) 검증**: 2면에 걸친 다단 텍스트 프레임에서 `verticalAlign: 'justify'`와 건넌 면 오버랩 프레임이 함께 있을 때 조판 및 `printPostData` 좌표 정합성 검증.
   - 타원/둥근 모서리 프레임에서 `verticalAlign: 'justify'` 재조판 동작 검증.

---

## 5. 실행 체크리스트 (그린필드 에이전트 착수 순서)

1. **[즉시 착수 가능] Track A (미리보기 통합 `W`)**:
   - `packages/layout-editor/src/components/layout-editor.tsx` 상태/스냅샷/해제 연동
   - `packages/layout-editor/src/hooks/use-editor-keyboard.ts` `W` 단축키 및 `defaultPrevented` 가드 추가
   - `packages/layout-editor/src/components/toolbar/editor-mode-toolbar.tsx` & `editor-shortcut-data.ts` UI 반영
   - `pnpm tsc --noEmit` + `pnpm vitest run` 검증
2. **[사용자 승인 필요: `packages/layout-element/`] Track B (객체 전체 투명도)**:
   - `packages/layout-element`: `FrameData.opacity`, `PrintPostData.opacity`, `FrameEngine` 전파, `master-ops.ts`, `FrameElement` DOM `:host` opacity
   - `packages/imaging` + `apps/pdf-gen`: `ExtGState`(`/ca`/`/CA`) 헬퍼 및 3패스 드로잉 함수 적용
   - `packages/dto` + `packages/layout-editor`: 스키마 + 스타일 다이얼로그/리본/커맨드 연동
   - 엔진 + PDF 테스트 작성 및 `tsc --noEmit` 검증
3. **[사용자 승인 필요: `packages/layout-element/`] Track C (다단 구분선 · 인셋 확인 · 수직 균등 배치)**:
   - `packages/layout-element`: `TextFrameData.columnRule`, `VerticalAlign = ... | 'justify'`, `TextFrameEngine` / `paragraph-print.ts` / `paragraph-canvas.ts` / `TextFrameElement` 구현
   - `apps/pdf-gen`: `render-pdf.ts` 내 `columnRules` 드로잉 추가
   - `packages/dto` + `packages/layout-editor`: `ColumnSettingDialog` 구분선 UI, `VERTICAL_ALIGN_OPTIONS` `'justify'` 추가, 에이전트 스키마 확장
   - 엔진 + PDF 테스트 작성 및 `tsc --noEmit` 검증
