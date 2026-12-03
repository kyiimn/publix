# @publix/layout-editor — 미리보기 모드 (Preview Mode, `W`)

**상태:** 구현 완료
**관련:** [`RULER_GUIDES_SMART_SNAP.md`](../../layout-element/docs/RULER_GUIDES_SMART_SNAP.md) (눈금자·안내선) · [`FEATURES.md`](./FEATURES.md) (피처 게이팅) · [`EDITING_TEXT.md`](../../layout-element/docs/EDITING_TEXT.md) (키보드 처리)

미리보기 모드는 안내선·눈금자·스레드 연결선 등 **편집 전용 시각 보조 요소를 일괄 숨겼다가 복원**하는 원자적 토글이다. `W` 단축키(또는 툴바 버튼)로 진입/해제하며, 진입 직전의 3개 표시 상태를 스냅샷해 복원한다.

---

## 1. 상태 모델 및 원자적 토글/복원

- **스냅샷 타입** (`layout-editor.tsx` 내부):
  ```typescript
  type PreviewRestoreSnapshot = {
    showPlaceholderBorders: boolean;
    showRulers: boolean;
    showThreadConnectors: boolean;
  };
  ```
- **상태**:
  - `const [isPreviewMode, setIsPreviewMode] = React.useState(false);`
  - `const previewSnapshotRef = React.useRef<PreviewRestoreSnapshot | null>(null);`
- **토글 핸들러 (`togglePreviewMode`)**:
  - `isViewer === true`이면 동작하지 않는다.
  - `isPreviewMode === false` → **진입**: `previewSnapshotRef.current = { showPlaceholderBorders, showRulers, showThreadConnectors }` 후 3개 상태를 모두 `false`로 내리고 `setIsPreviewMode(true)`.
  - `isPreviewMode === true` → **해제(복원)**: 스냅샷이 있고 하나라도 `true`면 해당 값들로 복원; 스냅샷이 없거나 3개 모두 `false`였다면 최소 가시 복원(`showPlaceholderBorders: true, showRulers: true, showThreadConnectors: true`)을 적용한다. 이후 `previewSnapshotRef.current = null` + `setIsPreviewMode(false)`.
- **개별 토글 연동(자동 해제)**: 미리보기 상태에서 사용자가 눈금자(`Ctrl+Alt+R`·툴바), 안내선 버튼, 스레드 연결선(`Ctrl+Alt+Y`·리본)을 수동으로 `true`로 켜면 `setIsPreviewMode(false); previewSnapshotRef.current = null;`을 실행해 상태 불일치를 방지한다.

### 1.1 직렬화 비대상

`editor-metadata.ts`의 `showPlaceholderBorders`, `showRulers`, `showThreadConnectors` 3개 필드는 그대로 유지한다. **미리보기 스냅샷은 휘발성 UI 상태**이므로 편집기 메타데이터 스키마를 변경하지 않는다.

---

## 2. 키보드 단축키 (`W`) 및 충돌 가드

- 대상: `src/hooks/use-editor-keyboard.ts` — 옵션 추가 `isViewer?: boolean`, `onTogglePreviewMode?: () => void`.
- 처리 조건(`!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey` 블록 내):
  1. `if (e.defaultPrevented) return;` — 표 셀 블록 선택 시 `table-keyboard-controller.ts`가 이미 처리(`w` = 열 너비 균등 분할)했거나 모달/컴포넌트가 소비한 이벤트 무시.
  2. `!inTextEdit && !inInput && !isViewer` 확인(`manager?.focusedTextFrame == null` 및 `HTMLInputElement`/`HTMLTextAreaElement`/`HTMLSelectElement`/`isContentEditable` 제외).
  3. `e.key.toUpperCase() === 'W'`이면 `e.preventDefault(); onTogglePreviewMode?.(); return;`
- 의존성 배열에 `onTogglePreviewMode`, `isViewer` 추가 필수.

**충돌 지점**: `table-keyboard-controller.ts`는 표 셀 블록 선택(`this._selection !== null`) 활성 시 `lowerKey === 'w'`를 열 너비 균등 분할(`handleEqualizeWidth`)로 처리하고 `event.preventDefault(); event.stopPropagation();`를 호출한다. §2의 `defaultPrevented` 가드가 이 경로와의 충돌을 해소한다.

---

## 3. 툴바 UI 및 단축키 도움말

- `src/components/toolbar/editor-mode-toolbar.tsx`:
  - Props 추가: `isPreviewMode?: boolean`, `onTogglePreviewMode?: () => void`.
  - 눈금자/안내선 버튼 아래에 **미리보기 모드 토글 버튼**(`Eye`/`EyeOff` 또는 `Monitor`, `aria-label="미리보기 모드"`, `aria-pressed={isPreviewMode}`, `className={cn('size-8', isPreviewMode && 'bg-primary/15 text-primary')}`).
  - Tooltip: `<span>{isPreviewMode ? '편집 보기 복원' : '미리보기 모드'}</span>` + `<ShortcutKeys keys={['W']} />`.
- `src/components/toolbar/editor-shortcut-data.ts`: `'전역'` 카테고리에 `{ keys: ['W'], action: '미리보기 모드 토글 (안내선·눈금자·스레드 연결선 일괄 숨김/복원)' }` 추가.

---

## 4. 검증

| 파일 | 케이스 |
| --- | --- |
| `src/components/toolbar/preview-mode.test.tsx` (또는 `hooks/use-editor-keyboard.preview.test.ts`) | ① 초기(`true,false,true`)에서 `W` → 3개 모두 `false` + `isPreviewMode === true` ② 재입력 `W` → 직전 스냅샷(`true,false,true`)으로 정확 복원(기존 `showRulers: false` 유지) ③ 텍스트 편집 포커스/`<input>` 포커스 중 `W` 미발동 ④ `e.defaultPrevented === true`인 `W` 이벤트 무시 ⑤ 미리보기 상태에서 `onShowRulersChange(true)` → `isPreviewMode` 자동 해제 |
