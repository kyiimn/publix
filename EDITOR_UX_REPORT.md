# `/editor` · `/ad-editor` 사용 편의성 점검 및 개선 방안

> **작성일:** 2026-08-05
> **점검 대상:** `apps/layout-ui/src/components/editor/` (React 편집기 층) + `packages/layout-element/` (Web Components 레이아웃 엔진)
> **비교 기준:** Adobe InDesign (신문 조판 업계 표준 도구)
> **참고:** `packages/layout-element/` 변경은 AGENTS.md에 따라 명시적 승인 필요

---

## 1. 점검 요약

### 1.1 강점 (InDesign 동급 또는 우수)

| 항목                                                | 평가                | 비고                                                    |
| --------------------------------------------------- | ------------------- | ------------------------------------------------------- |
| 텍스트 편집 키보드 (IME, 단어/라인 탐색, 스틱 동작) | ✅ 동등             | 한/중/일 IME, 단어/라인/문서 탐색, 3단계 스틱 등 풍부 |
| 드래그 이동 + 그리드 스냅                           | ✅ 동등             | 10px 임계값, 컬럼/라인 경계 스냅                       |
| 드래그/리사이즈 ESC 취소                            | ✅ 동등             | 드래그 중 ESC = 원위치 복구                            |
| 실행취소/재실행 (Ctrl+Z/Y)                          | ✅ 동등             | layout-editor.tsx React 측                             |
| 더블클릭 텍스트 모드 진입                           | ✅ 동등             | paragraph 더블클릭 → text-edit 모드 + 커서 위치 이동     |
| Reparent 모드 (박스 컨테이너 이동)                  | ✅ 독자적 개선      | Ctrl+레이아웃편집 = 박스를 다른 컨테이너로 이동         |
| 부모 박스 선택 ▲ 버튼                               | ✅ 독자적 개선      | type-label의 ▲ 버튼으로 부모 박스 단일 선택            |
| role 기반 편집 필터 (ad/header 등)                  | ✅ 독자적 개선      | ad-editor는 role='ad' 박스만 편집, header는 role='header' |
| Place Gun 배치 + 강판 워크플로우                    | ✅ 양호             | 클릭 배치, press/unpress, batch 작업                    |
| 콘텐츠 타입별 드로우 도구 (title/body/image)        | ✅ 신문 도메인 특화 | InDesign은 범용 프레임 도구만                          |
| Ctrl 키로 static/absolute 전환                      | ✅ 직관적           | 드로우 중 Ctrl = absolute, 기본 = static                |
| AI 맞춤 모드 (텍스트 자동 축약)                     | ✅ 독자적           | editor/ai-fit-loop                                      |

### 1.2 약점 (InDesign 대비 현격 부족)

| #   | 항목                                         | 심각도  | 시나리오 | 패키지                    |
| --- | -------------------------------------------- | ------- | -------- | ------------------------- |
| 1   | 도구 단축키 부재 (V/T/M/R 등)                | 🔴 높음 | A        | layout-ui                 |
| 2   | 코너 리사이즈 핸들 부재 (4개 엣지만)          | 🔴 높음 | B        | **layout-element (승인)** |
| 3   | Shift 관례 역전 (스냅 비활성화 vs 비례 제한) | 🔴 높음 | B        | **layout-element (승인)** |
| 4   | 마키(고무줄) 선택 부재                        | 🔴 높음 | C        | **layout-element (승인)** |
| 5   | 방향키 누지(nudge) 부재                       | 🟠 중간 | C, D     | **layout-element (승인)** |
| 6   | 레이아웃 박스 복사/붙여넣기/잘라내기 부재     | 🔴 높음 | E        | layout-ui + layout-element |
| 7   | Alt+드래그 복제 부재                          | 🟠 중간 | E        | **layout-element (승인)** |
| 8   | 스페이스+드래그 팬 부재                       | 🔴 높음 | D        | layout-ui                 |
| 9   | 줌 키보드 단축키 부재 (Cmd+=/-/0)             | 🟠 중간 | D        | layout-ui                 |
| 10  | ESC로 모드 복귀 불가                          | 🟠 중간 | A        | layout-ui                 |
| 11  | 그린 후 모드 자동 전환 (연속 그리기 불가)     | 🟠 중간 | A        | layout-ui                 |
| 12  | z-order 단축키 부재                           | 🟡 낮음 | —        | layout-ui                 |
| 13  | 그룹/언그룹 부재                              | 🟡 낮음 | —        | layout-element            |
| 14  | Tab 키 처리 부재                              | 🟡 낮음 | —        | layout-element            |
| 15  | 휠 스크롤 미지원 (Ctrl+Wheel 줌만)            | 🟡 낮음 | D        | layout-ui                 |

---

## 2. 항목별 상세 설명 및 개선 방안

### 2.1 도구 단축키 부재 (P0, 시나리오 A)

#### 현재 상태

`apps/layout-ui/src/components/editor/editor-mode-toolbar.tsx`의 7개 모드 버튼은 `onClick` 핸들러만 가지고 있으며, 어떠한 키보드 단축키도 바인딩되어 있지 않습니다. 사용자는 매번 마우스로 좌측 툴바를 클릭해야 모드를 전환할 수 있습니다.

**현재 7개 모드:**
- `select` (선택 모드, MousePointer2 아이콘)
- `layout-edit` (레이아웃 편집 모드, PencilRuler 아이콘)
- `text-edit` (텍스트 편집 모드, PencilLine 아이콘)
- `draw-box` (박스 영역 그리기, VectorSquare 아이콘)
- `draw-title` (제목 영역 그리기, WholeWord 아이콘)
- `draw-body` (본문 영역 그리기, SquarePilcrow 아이콘)
- `draw-image` (이미지 영역 그리기, ImagePlus 아이콘)

#### 문제점

1. **마우스 의존도**: 모든 모드 전환이 마우스 클릭에만 의존. 키보드만으로 작업 불가.
2. **연속 작업 시 비효율**: 시나리오 A에서 5개 박스를 그릴 때마다 마우스가 좌측 툴바 ↔ 캔버스를 왕복해야 함 (5회 왕복).
3. **툴팁에 단축키 표시 없음**: 사용자가 단축키 존재 여부조차 알 수 없음.
4. **InDesign 사용자 학습 곡선**: InDesign의 V/T/M/R/I/H/Z 단축키에 익숙한 사용자가 paper-gen에서 적응困难.

#### 개선 방안

InDesign 관례를 따르되, paper-gen의 7개 모드 구조와 한국 신문 조판 환경에 맞춘 단축키 매핑을 도입합니다.

#### 개선 방법

**1. 단축키 매핑 테이블 정의**

`apps/layout-ui/src/components/editor/editor-mode-toolbar.tsx`에 `shortcutKey` 필드 추가:

```typescript
const TOOLBAR_ITEMS: ReadonlyArray<{
  readonly mode: ToolbarMode;
  readonly label: string;
  readonly shortcutKey: string; // 신규 필드
  readonly Icon: React.ComponentType<{ className?: string }>;
  readonly separatorAfter?: boolean;
}> = [
  { mode: 'select', label: '선택 모드', shortcutKey: 'V', Icon: MousePointer2 },
  { mode: 'layout-edit', label: '레이아웃 편집 모드', shortcutKey: 'M', Icon: PencilRuler },
  { mode: 'text-edit', label: '텍스트 편집 모드', shortcutKey: 'T', Icon: PencilLine },
  { mode: 'draw-box', label: '박스 영역 그리기', shortcutKey: 'B', Icon: VectorSquare, separatorAfter: true },
  { mode: 'draw-title', label: '제목 영역 그리기', shortcutKey: 'Shift+B', Icon: WholeWord },
  { mode: 'draw-body', label: '본문 영역 그리기', shortcutKey: 'P', Icon: SquarePilcrow },
  { mode: 'draw-image', label: '이미지 영역 그리기', shortcutKey: 'I', Icon: ImagePlus },
] as const;
```

**2. 글로벌 키보드 핸들러 추가**

`apps/layout-ui/src/components/editor/layout-editor.tsx`의 `handleKeyDown` 함수에 단축키 처리 추가:

```typescript
const handleKeyDown = useCallback((event: KeyboardEvent) => {
  // 텍스트 편집 중이거나 입력 필드 포커스 시 무시
  const target = event.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
    return;
  }
  if (editManager.textEditMode && editManager.focusedParagraph) {
    return; // 텍스트 편집 중에는 도구 단축키 무시
  }

  // 모드 전환 단축키
  const key = event.shiftKey ? `Shift+${event.key.toUpperCase()}` : event.key.toUpperCase();
  const modeMap: Record<string, ToolbarMode> = {
    'V': 'select',
    'M': 'layout-edit',
    'T': 'text-edit',
    'B': 'draw-box',
    'SHIFT+B': 'draw-title',
    'P': 'draw-body',
    'I': 'draw-image',
  };
  const newMode = modeMap[key];
  if (newMode) {
    event.preventDefault();
    setToolbarMode(newMode);
    return;
  }

  // 기존 핸들러 (Ctrl+Z, Delete 등) 유지
  // ...
}, [editManager, setToolbarMode]);
```

**3. 툴팁에 단축키 표시**

```tsx
<TooltipContent side="right">
  {item.label} ({item.shortcutKey})
</TooltipContent>
```

**4. 주의사항**
- 텍스트 편집 모드에서는 단축키 무시 (텍스트 입력과 충돌 방지)
- `event.target`이 INPUT/TEXTAREA/contentEditable인 경우 무시
- Ctrl/Cmd 조합키는 기존 단축키(Ctrl+Z 등)와 충돌하므로 단일 키만 사용

**5. 검증**
- V/M/T/B/Shift+B/P/I 키 각각 눌러 모드 전환 확인
- 텍스트 편집 중 단축키 무시 확인
- 입력 필드 포커스 시 단축키 무시 확인
- 툴팁에 단축키 표시 확인

---

### 2.2 코너 리사이즈 핸들 부재 (P0, 시나리오 B)

#### 현재 상태

`packages/layout-element/src/components/layout/box.element.ts`의 shadow DOM에는 4개의 엣지 핸들만 정의되어 있습니다 (상/하/좌/우 중앙). 코너 핸들이 없어 대각선 방향 리사이즈가 불가능합니다.

**현재 핸들 구성:**
```
              ┌─────── [top] ───────┐
              │         •           │
          [left]•                 •[right]
              │         •         │
              └─────── [bottom] ──┘
```

`layout-edit-controller.ts`의 `BoxResizeState.handle` 타입은 `'top' | 'bottom' | 'left' | 'right'` 4개만 지원합니다.

#### 문제점

1. **비례 리사이즈 불가**: 가로세로 비율을 유지하면서 축소/확대할 수 없음 (시나리오 B).
2. **2단계 조작**: 가로 축소 → 세로 축소를 별도로 수행해야 함.
3. **InDesign은 8개 핸들**: 4개 코너 + 4개 엣지로 자유로운 리사이즈 지원.

#### 개선 방안

4개의 코너 핸들(nw, ne, sw, se)을 추가하여 총 8개 핸들을 제공하고, Shift+코너 드래그 시 비례 리사이즈를 지원합니다.

#### 개선 방법

**1. `box.element.ts` shadow DOM에 코너 핸들 추가**

```typescript
// box.element.ts의 shadow DOM 스타일에 코너 핸들 CSS 추가
const resizeHandleStyles = `
  .resize-handle[data-handle="nw"] { top: 0; left: 0; cursor: nwse-resize; }
  .resize-handle[data-handle="ne"] { top: 0; right: 0; cursor: nesw-resize; }
  .resize-handle[data-handle="sw"] { bottom: 0; left: 0; cursor: nesw-resize; }
  .resize-handle[data-handle="se"] { bottom: 0; right: 0; cursor: nwse-resize; }
`;
```

**2. `layout-edit-controller.ts`의 handle 타입 확장**

```typescript
type ResizeHandle = 'top' | 'bottom' | 'left' | 'right' | 'nw' | 'ne' | 'sw' | 'se';
```

**3. `_computeNewSize()` 대각선 리사이즈 로직 추가**

```typescript
// 코너 핸들 처리
case 'nw':
  newWidth = startWidth + (startMouseX - currentX);
  newHeight = startHeight + (startMouseY - currentY);
  newLeft = startLeft + (currentX - startMouseX);
  newTop = startTop + (currentY - startMouseY);
  break;
case 'ne':
  newWidth = currentX - startMouseX + startWidth;
  newHeight = startHeight + (startMouseY - currentY);
  newTop = startTop + (currentY - startMouseY);
  break;
// sw, se 유사
```

**4. Shift 비례 제한 추가**

```typescript
if (event.shiftKey && isCornerHandle) {
  const ratio = startWidth / startHeight;
  newHeight = newWidth / ratio;
}
```

**5. 검증**
- 코너 핸들 표시 확인
- 대각선 드래그로 가로세로 동시 리사이즈 확인
- Shift+코너 드래그로 비례 리사이즈 확인
- 최소 크기(1mm) 보장 확인
- 부모 경계 클램핑 확인

---

### 2.3 Shift 관례 역전 (P0, 시나리오 B)

#### 현재 상태

`packages/layout-element/src/edit/layout-edit-controller.ts`에서 Shift 키는 **스냅 비활성화**로 동작합니다. 이는 InDesign의 관례(Shift=비례 제한)와 반대입니다.

- 현재: `BoxDragState.shiftKey`가 true면 스냅 비활성화
- InDesign: Shift=비례 제한, Cmd/Ctrl=스냅 토글

#### 문제점

1. **InDesign 사용자 혼란**: Shift를 눌러 비례 리사이즈를 기대하지만 스냅이 꺼져 예상치 못한 동작.
2. **비례 리사이즈 불가**: 시나리오 B에서 60×40mm 박스를 45×30mm로 비례 축소할 수 없음.
3. **관례 부재**: 한국 신문 조판 작업자 대부분이 InDesign 경험자.

#### 개선 방안

Shift의 역할을 InDesign 관례로 변경:
- Shift+코너 드래그 = 비례 제한 (가로세로 비율 유지)
- Shift+엣지 드래그 = 해당 축만 (기존 동작)
- Shift+이동 드래그 = 수평/수직 제한 (InDesign 관례)
- 스냅 토글은 별도 키로 이관 (Alt 또는 Cmd 검토)

#### 개선 방법

**1. `layout-edit-controller.ts`의 `_computeNewSize()` 수정**

```typescript
// 기존: Shift 시 스냅 비활성화
// 신규: Shift 시 비례 제한
if (event.shiftKey && isCornerHandle) {
  const aspectRatio = startWidth / startHeight;
  // 더 큰 변화량을 기준으로 비율 계산
  const widthDelta = Math.abs(newWidth - startWidth);
  const heightDelta = Math.abs(newHeight - startHeight);
  if (widthDelta > heightDelta) {
    newHeight = newWidth / aspectRatio;
  } else {
    newWidth = newHeight * aspectRatio;
  }
}
```

**2. 스냅 비활성화 키 이관**

현재 Ctrl은 모드 전환(layout-edit→reparent, draw→absolute)에 사용 중이므로 충돌합니다. 대안:
- `Alt` 키를 스냅 비활성화로 지정 (Alt+드래그 = 복제와 충돌하므로 검토 필요)
- 또는 `;` (세미콜론) 키를 스냅 토글로 지정
- 또는 스냅 비활성화는 툴바의 스냅 토글 버튼으로만 제공

**3. 주의사항**
- 기존 Shift 동작에 의존하는 코드 검색 필요: `grep -r "shiftKey" packages/layout-element/src/`
- 문서(EDITING_LAYOUT.md) 업데이트 필수
- 기존 사용자 학습 필요

**4. 검증**
- Shift+코너 드래그 시 비례 유지 확인
- Shift+엣지 드래그 시 단축만 동작 확인
- Shift 없는 드래그 시 스냅 동작 확인
- 스냅 비활성화 키(별도 지정) 동작 확인

---

### 2.4 마키(고무줄) 선택 부재 (P1, 시나리오 C)

#### 현재 상태

`packages/layout-element/src/edit/layout-selection-controller.ts`와 `layout-edit-controller.ts`에는 빈 영역에서 드래그하여 다중 박스를 선택하는 마키 선택 기능이 없습니다.

현재 다중 선택 방법:
1. 첫 박스 클릭 (단일 선택)
2. Ctrl/Cmd+두 번째 박스 클릭 (다중 선택 추가)
3. Ctrl/Cmd+세 번째 박스 클릭 (반복)

#### 문제점

1. **다수 박스 선택 번거로움**: 시나리오 C에서 3개 박스를 선택하려면 3회 클릭 + Ctrl 유지 필요.
2. **인접 박스 영역 선택 불가**: 지면 하단에 인접한 박스들을 드래그로 묶어 선택할 수 없음.
3. **InDesign은 기본 기능**: 빈 영역 드래그 = 마키 선택, 교차하는 박스 모두 선택.

#### 개선 방안

`select` 모드 또는 `layout-edit` 모드에서 빈 영역(박스가 아닌 곳)에서 드래그 시작 시 마키 선택 사각형을 표시하고, 드래그 영역과 교차하는 박스를 모두 선택합니다.

#### 개선 방법

**1. 신규 `MarqueeController` 또는 `LayoutEditController` 확장**

```typescript
// layout-edit-controller.ts 또는 layout-selection-controller.ts에 추가
class MarqueeSelectionController {
  private _isMarqueeDragging = false;
  private _marqueeStart: { x: number; y: number } | null = null;
  private _marqueeRect: HTMLDivElement | null = null; // 마키 사각형 DOM 요소

  // mousedown on empty area (not on a box)
  startMarquee(event: MouseEvent): void {
    this._marqueeStart = { x: event.clientX, y: event.clientY };
    this._isMarqueeDragging = true;
    this._createMarqueeRect(event.clientX, event.clientY);
  }

  // mousemove - update marquee rect and check intersection
  updateMarquee(event: MouseEvent): void {
    if (!this._isMarqueeDragging || !this._marqueeStart) return;
    this._updateMarqueeRect(this._marqueeStart, { x: event.clientX, y: event.clientY });
    // 마키 영역과 교차하는 박스를 실시간 하이라이트 (선택)
    const intersectingBoxes = this._findIntersectingBoxes();
    this._highlightBoxes(intersectingBoxes);
  }

  // mouseup - finalize selection
  finishMarquee(event: MouseEvent): void {
    if (!this._isMarqueeDragging) return;
    const intersectingBoxes = this._findIntersectingBoxes();
    editManager.selectLayout(intersectingBoxes);
    this._removeMarqueeRect();
    this._isMarqueeDragging = false;
    this._marqueeStart = null;
  }
}
```

**2. mousedown 이벤트에서 빈 영역 감지**

```typescript
// layout-edit-controller.ts의 _onMouseDown
if (!box && isInsideDocument) {
  // 빈 영역에서 드래그 시작 = 마키 선택
  marqueeController.startMarquee(event);
  return;
}
```

**3. 마키 사각형 DOM 요소 스타일**

```css
.marquee-rect {
  position: absolute;
  border: 1px dashed #4a90d9;
  background: rgba(74, 144, 217, 0.1);
  pointer-events: none;
  z-index: 99996;
}
```

**4. 주의사항**
- 마키 시작 임계값 (3px) 적용 — 단순 클릭과 구분
- 마키 영역 계산 시 box의 `getBoundingClientRect()` 사용
- 중첩 박스 처리: 마키 영역과 교차하는 박스만 선택, 자식 박스는 부모 선택 시 함께 이동 (기존 `getTopLevelDragTargets` 로직 활용)
- `select` 모드와 `layout-edit` 모드 모두에서 동작하도록 검토

**5. 검증**
- 빈 영역 드래그 시 마키 사각형 표시 확인
- 마키 영역과 교차하는 박스 선택 확인
- 3px 이하 드래그 시 마키 미동작 (클릭으로 처리) 확인
- 중첩 박스 처리 확인

---

### 2.5 방향키 누지(nudge) 부재 (P1, 시나리오 C, D)

#### 현재 상태

`apps/layout-ui/src/components/editor/layout-editor.tsx`의 `handleKeyDown`에서 방향키 처리가 없습니다. 텍스트 편집 모드에서는 `text-edit-controller.ts`가 방향키로 커서를 이동하지만, 레이아웃 편집 모드에서는 방향키로 선택 박스를 이동할 수 없습니다.

#### 문제점

1. **정밀 이동 불가**: 시나리오 C에서 3개 박스를 정확히 10mm 위로 이동할 때 마우스 드래그만 가능 (스냅에 의존).
2. **InDesign은 방향키 누지**: Arrow = 1pt 이동, Shift+Arrow = 10pt 이동 (설정 가능).
3. **키보드 작업 단절**: 마우스 없이 작업 불가.

#### 개선 방안

레이아웃 편집 모드에서 선택 박스가 있을 때 방향키로 1mm 누지, Shift+방향키로 10mm 누지를 지원합니다.

#### 개선 방법

**1. `layout-editor.tsx`의 `handleKeyDown`에 방향키 처리 추가**

```typescript
const handleKeyDown = useCallback((event: KeyboardEvent) => {
  // 기존 단축키 처리 (Ctrl+Z, Delete, 도구 단축키) 유지...

  // 방향키 누지 (레이아웃 편집 모드에서만, 텍스트 편집 중 아님)
  if (editManager.layoutEditMode && !editManager.focusedParagraph && editManager.selectedLayouts.length > 0) {
    const arrowMap: Record<string, { dx: number; dy: number }> = {
      'ArrowUp': { dx: 0, dy: -1 },
      'ArrowDown': { dx: 0, dy: 1 },
      'ArrowLeft': { dx: -1, dy: 0 },
      'ArrowRight': { dx: 1, dy: 0 },
    };
    const direction = arrowMap[event.key];
    if (direction) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1; // mm 단위
      const dx = direction.dx * step;
      const dy = direction.dy * step;
      nudgeSelectedBoxes(dx, dy);
      return;
    }
  }
}, [editManager]);
```

**2. `nudgeSelectedBoxes` 함수 구현**

```typescript
const nudgeSelectedBoxes = (dx: number, dy: number): void => {
  const selectedBoxes = editManager.selectedLayouts;
  for (const box of selectedBoxes) {
    const currentLeft = box.left;
    const currentTop = box.top;
    // 부모 경계 클램핑 적용
    const newLeft = clamp(currentLeft + dx, 0, parentWidth - box.width);
    const newTop = clamp(currentTop + dy, 0, parentHeight - box.height);
    box.left = newLeft;
    box.top = newTop;
  }
  // layoutMove 이벤트 발생 (undo/redo 스택에 push)
  editManager.dispatchEvent({ type: 'layoutMove', layouts: selectedBoxes, canceled: false });
};
```

**3. 주의사항**
- 텍스트 편집 모드에서는 방향키 누지 무시 (텍스트 커서 이동이 우선)
- `select` 모드에서도 방향키 누지 지원 검토 (InDesign은 선택 도구에서도 누지 동작)
- mm 단위 변환: `editManager.screenPxToMm()` 사용
- 부모 경계 클램핑 필수 (박스가 부모 영역 밖으로 나가지 않도록)
- static position 박스는 컬럼/라인 단위로 이동 (mm 단위 이동 불가) — 별도 처리 검토

**4. 검증**
- 레이아웃 편집 모드에서 방향키로 박스 1mm 이동 확인
- Shift+방향키로 10mm 이동 확인
- 부모 경계 클램핑 확인
- 텍스트 편집 중 방향키 무시 확인
- 다중 선택 시 모든 박스 동시 이동 확인

---

### 2.6 레이아웃 박스 복사/붙여넣기/잘라내기 부재 (P0, 시나리오 E)

#### 현재 상태

`text-edit-controller.ts`에서 텍스트 복사/붙여넣기/잘라내기(Ctrl+C/V/X)가 구현되어 있지만, 레이아웃 박스에 대한 클립보드 연동은 없습니다. `layout-editor.tsx`의 `handleKeyDown`에 Ctrl+C/V/X 처리가 없습니다.

#### 문제점

1. **박스 복제 불가**: 시나리오 E에서 기존 박스를 복제해 동일 스타일로 옆에 배치할 수 없음.
2. **스타일 재지정 반복**: 동일 스타일 박스를 반복 작업할 때마다 스타일을 재지정해야 함.
3. **InDesign은 기본 기능**: Cmd+C/V로 박스 복사/붙여넣기, Alt+드래그로 복제.

#### 개선 방안

레이아웃 박스의 `BoxData`를 클립보드(메모리 내)에 저장하고, 붙여넣기 시 원래 위치에서 약간 오프셋된 위치에 새 박스를 생성합니다.

#### 개선 방법

**1. 클립보드 상태 관리**

`apps/layout-ui/src/components/editor/layout-editor.tsx`에 클립보드 상태 추가:

```typescript
const [clipboard, setClipboard] = useState<BoxData[]>([]);

const handleCopy = useCallback(() => {
  if (editManager.focusedParagraph) return; // 텍스트 편집 중 무시
  const selectedBoxes = editManager.selectedLayouts;
  const boxDataList = selectedBoxes.map(box => box.data);
  setClipboard(boxDataList);
}, [editManager]);

const handleCut = useCallback(() => {
  if (editManager.focusedParagraph) return;
  handleCopy();
  // 선택 박스 삭제 (Delete 키와 동일 로직)
  handleDelete();
}, [editManager, handleCopy, handleDelete]);

const handlePaste = useCallback(() => {
  if (editManager.focusedParagraph) return;
  if (clipboard.length === 0) return;
  // 10mm 오프셋으로 붙여넣기
  const pastedBoxes = clipboard.map((data, index) => ({
    ...data,
    id: undefined, // 새 ID 할당
    left: data.left + 10,
    top: data.top + 10 + (index * 5), // 다중 박스 시 계단식 오프셋
  }));
  // 새 박스 생성 (appendChildData)
  for (const boxData of pastedBoxes) {
    parentBox.appendChildData(boxData);
  }
  // 붙여넣은 박스 선택
  editManager.selectLayout(pastedBoxes.map(b => b.id));
}, [clipboard, editManager]);
```

**2. `handleKeyDown`에 Ctrl+C/V/X 처리 추가**

```typescript
const handleKeyDown = useCallback((event: KeyboardEvent) => {
  if ((event.ctrlKey || event.metaKey) && !editManager.focusedParagraph) {
    switch (event.key.toLowerCase()) {
      case 'c':
        event.preventDefault();
        handleCopy();
        return;
      case 'x':
        event.preventDefault();
        handleCut();
        return;
      case 'v':
        event.preventDefault();
        handlePaste();
        return;
    }
  }
  // 기존 핸들러 유지...
}, [editManager, handleCopy, handleCut, handlePaste]);
```

**3. 주의사항**
- 텍스트 편집 모드에서는 Ctrl+C/V/X를 텍스트 클립보드로 위임 (기존 동작 유지)
- 붙여넣기 시 새 ID 할당 필수 (`genUUID()` 사용)
- 붙여넣기 위치: 원래 위치 + 오프셋 (InDesign은 10mm 오프셋 또는 마우스 위치)
- 다중 박스 복사 시 순서 유지
- static position 박스는 컬럼/라인 단위로 오프셋 (mm 단위 오프셋 불가) — 별도 처리 검토
- 클립보드는 메모리 내 상태 (브라우저 클립보드 API 사용 검토 — JSON 직렬화)

**4. 검증**
- 박스 선택 후 Ctrl+C → 다른 위치에서 Ctrl+V → 새 박스 생성 확인
- 다중 박스 복사/붙여넣기 확인
- Ctrl+X = 복사 + 삭제 확인
- 텍스트 편집 중 Ctrl+C/V/X = 텍스트 클립보드 동작 확인
- static position 박스 붙여넣기 확인

---

### 2.7 Alt+드래그 복제 부재 (P1, 시나리오 E)

#### 현재 상태

`packages/layout-element/src/edit/layout-edit-controller.ts`의 드래그 중 Alt 키 감지 로직이 없습니다. Alt+드래그는 현재 아무 동작도 하지 않습니다.

#### 문제점

1. **드래그 중 복제 불가**: 시나리오 E에서 박스를 드래그하면서 복제할 수 없음.
2. **InDesign은 기본 기능**: Alt+드래그 = 복제 + 이동 한 번에.
3. **2.6의 Ctrl+C/V 대비 빠른 작업**: 드래그 한 번으로 복제 + 이동.

#### 개선 방안

드래그 시작 시 Alt 키가 눌려 있으면, 원래 박스를 이동하지 않고 복제본을 생성하여 드래그합니다.

#### 개선 방법

**1. `layout-edit-controller.ts`의 `_startDrag` 수정**

```typescript
private _startDrag(box: LayoutBoxElement, event: MouseEvent): void {
  if (event.altKey) {
    // Alt+드래그 = 복제
    const clonedBox = this._cloneBox(box);
    editManager.selectLayout(clonedBox);
    this._startDrag(clonedBox, event);
    return;
  }
  // 기존 드래그 로직...
}

private _cloneBox(box: LayoutBoxElement): LayoutBoxElement {
  const data = { ...box.data, id: genUUID() };
  const parent = box.parentElement as LayoutBoxElement | LayoutDocumentElement;
  const cloned = parent.appendChildData(data) as LayoutBoxElement;
  return cloned;
}
```

**2. 커서 변경**

Alt 키 누름 시 커서를 `copy`로 변경:

```typescript
if (event.altKey) {
  box.style.cursor = 'copy';
}
```

**3. 주의사항**
- 복제된 박스는 새 ID 할당 필수
- 복제 후 원래 박스는 유지, 복제본을 드래그
- z-index: 새 박스는 형제 박스 중 최대 z-index + 1
- static position 박스는 컬럼/라인 단위로 복제 (mm 단위 복제 불가) — 별도 처리 검토
- `layoutAdd` 이벤트 발생 (undo/redo 스택에 push)

**4. 검증**
- Alt+드래그 시 복제본 생성 + 드래그 확인
- 원래 박스 유지 확인
- 복제본 z-index 확인
- 다중 선택 시 Alt+드래그 동작 확인 (모든 선택 박스 복제?)
- static position 박스 복제 확인

---

### 2.8 스페이스+드래그 팬 부재 (P0, 시나리오 D)

#### 현재 상태

`apps/layout-ui/src/components/editor/layout-editor.tsx`에 캔버스 팬(이동) 기능이 없습니다. 확대 상태에서 캔버스를 이동하려면 스크롤바를 드래그해야 합니다.

#### 문제점

1. **확대 편집 시 캔버스 이동 어려움**: 시나리오 D에서 200% 확대 시 스크롤바로만 이동 가능.
2. **마우스 왕복 거리 증가**: 스크롤바 ↔ 캔버스 왕복.
3. **InDesign은 스페이스+드래그**: Space+드래그로 캔버스 팬, 또는 핸드 도구(H).

#### 개선 방안

스페이스바 누름 중 캔버스 드래그로 스크롤 위치를 이동합니다. layout-element 엔진 변경 없이 layout-ui에서만 구현 가능합니다.

#### 개선 방법

**1. `layout-editor.tsx`에 스페이스 키 상태 및 팬 핸들러 추가**

```typescript
const [isSpacePressed, setIsSpacePressed] = useState(false);
const [isPanning, setIsPanning] = useState(false);
const panStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
const scrollContainerRef = useRef<HTMLDivElement>(null);

// 스페이스 키 추적
useEffect(() => {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.code === 'Space' && !isTextInput(event.target)) {
      event.preventDefault();
      setIsSpacePressed(true);
    }
  };
  const handleKeyUp = (event: KeyboardEvent) => {
    if (event.code === 'Space') {
      setIsSpacePressed(false);
      setIsPanning(false);
    }
  };
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  return () => {
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('keyup', handleKeyUp);
  };
}, []);

// 스페이스+드래그 팬
const handlePanMouseDown = useCallback((event: React.MouseEvent) => {
  if (!isSpacePressed || !scrollContainerRef.current) return;
  event.preventDefault();
  setIsPanning(true);
  panStartRef.current = {
    x: event.clientX,
    y: event.clientY,
    scrollLeft: scrollContainerRef.current.scrollLeft,
    scrollTop: scrollContainerRef.current.scrollTop,
  };
}, [isSpacePressed]);

const handlePanMouseMove = useCallback((event: React.MouseEvent) => {
  if (!isPanning || !panStartRef.current || !scrollContainerRef.current) return;
  const dx = event.clientX - panStartRef.current.x;
  const dy = event.clientY - panStartRef.current.y;
  scrollContainerRef.current.scrollLeft = panStartRef.current.scrollLeft - dx;
  scrollContainerRef.current.scrollTop = panStartRef.current.scrollTop - dy;
}, [isPanning]);

const handlePanMouseUp = useCallback(() => {
  setIsPanning(false);
  panStartRef.current = null;
}, []);

// 스크롤 컨테이너에 이벤트 핸들러 연결
<div
  ref={scrollContainerRef}
  onMouseDown={handlePanMouseDown}
  onMouseMove={handlePanMouseMove}
  onMouseUp={handlePanMouseUp}
  style={{ cursor: isSpacePressed ? (isPanning ? 'grabbing' : 'grab') : 'default' }}
>
  {/* 기존 콘텐츠 */}
</div>
```

**2. 주의사항**
- 스페이스 키는 텍스트 입력 필드에서 무시 (INPUT/TEXTAREA/contentEditable)
- 스페이스 키 중복 처리 방지 (event.code === 'Space' 사용, event.key === ' ' 대신)
- 스페이스 키 누름 중 EditManager의 모드 변경 방지 (스페이스 키가 다른 단축키와 충돌하지 않도록)
- 팬 중 커서 변경: `grab` → `grabbing`
- layout-element 엔진은 변경 불필요 (스크롤 컨테이너만 제어)

**3. 검증**
- 스페이스 키 누름 + 드래그로 캔버스 이동 확인
- 스페이스 키 떼면 팬 종료 확인
- 텍스트 입력 필드에서 스페이스 키 무시 확인
- 확대 상태에서 팬 동작 확인
- 커서 변경 확인 (grab → grabbing)

---

### 2.9 줌 키보드 단축키 부재 (P1, 시나리오 D)

#### 현재 상태

`apps/layout-ui/src/components/editor/layout-editor.tsx`에 Ctrl+Wheel 줌(6% 단계)만 있고, 키보드 줌 단축키가 없습니다. 줌은 줌 바(`zoom-bar.tsx`)의 슬라이더/버튼으로만 가능합니다.

#### 문제점

1. **키보드 줌 불가**: 시나리오 D에서 키보드만으로 확대/축소 불가.
2. **InDesign은 Cmd+=/Cmd+-/Cmd+0**: 키보드 줌 단축키 기본.

#### 개선 방안

InDesign 관례에 따라 Cmd+= (줌 인), Cmd+- (줌 아웃), Cmd+0 (화면 맞춤), Cmd+1 (100%) 단축키를 추가합니다.

#### 개선 방법

**1. `layout-editor.tsx`의 `handleKeyDown`에 줌 단축키 추가**

```typescript
const handleKeyDown = useCallback((event: KeyboardEvent) => {
  if (event.ctrlKey || event.metaKey) {
    switch (event.key) {
      case '=': // 또는 '+'
      case '+':
        event.preventDefault();
        setZoomLevel(prev => Math.min(prev + ZOOM_STEP, MAX_ZOOM));
        return;
      case '-':
      case '_':
        event.preventDefault();
        setZoomLevel(prev => Math.max(prev - ZOOM_STEP, MIN_ZOOM));
        return;
      case '0':
        event.preventDefault();
        setZoomMode('auto'); // 화면 맞춤
        return;
      case '1':
        event.preventDefault();
        setZoomLevel(100); // 100%
        return;
    }
  }
  // 기존 핸들러 유지...
}, []);
```

**2. 주의사항**
- `Ctrl+=`는 한국어 키보드에서 `+` 키 위치 (Shift 없이 `=`)
- `Ctrl+Shift+=` = `Ctrl++` 도 지원 검토
- 기존 Ctrl+Z/Y와 충돌 없음 (키가 다름)
- 줌 앵커 포인트 유지 (Ctrl+Wheel과 동일 동작)

**3. 검증**
- Ctrl+= / Ctrl++ 로 줌 인 확인
- Ctrl+- 로 줌 아웃 확인
- Ctrl+0 으로 화면 맞춤 확인
- Ctrl+1 으로 100% 확인
- 기존 Ctrl+Z/Y 동작 유지 확인

---

### 2.10 ESC로 모드 복귀 불가 (P1, 시나리오 A)

#### 현재 상태

`text-edit-controller.ts`에서 ESC는 텍스트 선택 해제 → 텍스트 모드 종료까지만 동작합니다. `layout-edit` 모드에서 ESC를 눌러도 `select` 모드로 복귀하지 않습니다. 삽입 드래그 중에만 ESC가 동작합니다.

#### 문제점

1. **모드 되돌아가기 불가**: 시나리오 A에서 그린 후 layout-edit/text-edit 모드에서 select로 되돌아갈 수 없음.
2. **InDesign은 Esc로 선택 도구 복귀**: Esc = 현재 도구 취소 → 선택 도구.

#### 개선 방안

ESC 키를 단계적으로 모드를 해제:
- 텍스트 선택 있음 → 선택 해제
- 텍스트 선택 없음, text-edit 모드 → select 모드로 복귀
- layout-edit 모드 → select 모드로 복귀
- draw 모드 (드래그 중 아님) → select 모드로 복귀

#### 개선 방법

**1. `layout-editor.tsx`의 `handleKeyDown`에 ESC 처리 추가**

```typescript
const handleKeyDown = useCallback((event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    // 1단계: 텍스트 선택 있음 → 선택 해제
    if (editManager.focusedParagraph && editManager.selection) {
      // text-edit-controller.ts가 처리 (기존 동작)
      return;
    }
    // 2단계: text-edit 모드 → select 모드
    if (editManager.textEditMode) {
      event.preventDefault();
      setToolbarMode('select');
      return;
    }
    // 3단계: layout-edit 모드 → select 모드
    if (editManager.layoutEditMode) {
      event.preventDefault();
      setToolbarMode('select');
      return;
    }
    // 4단계: draw 모드 (드래그 중 아님) → select 모드
    if (editManager.insertMode && !insertController.isDragging) {
      event.preventDefault();
      setToolbarMode('select');
      return;
    }
    // 드래그/리사이즈/삽입 드래그 중 ESC는 기존 핸들러가 처리
  }
  // 기존 핸들러 유지...
}, [editManager, setToolbarMode]);
```

**2. 주의사항**
- 드래그/리사이즈 중 ESC는 기존 동작 유지 (취소)
- 삽입 드래그 중 ESC는 기존 동작 유지 (취소 + select 복귀)
- 컨텍스트 메뉴 열려 있을 때 ESC는 메뉴 닫기 (기존 동작)
- Popover 열려 있을 때 ESC는 Popover 닫기 (shadcn/ui 기본 동작)

**3. 검증**
- text-edit 모드에서 ESC → select 모드 확인
- layout-edit 모드에서 ESC → select 모드 확인
- draw 모드(드래그 중 아님)에서 ESC → select 모드 확인
- 드래그 중 ESC → 드래그 취소 확인 (기존 동작 유지)
- 컨텍스트 메뉴 열려 있을 때 ESC → 메뉴 닫기 확인

---

### 2.11 그린 후 모드 자동 전환 (P2, 시나리오 A)

#### 현재 상태

`InsertController._finishInsert()`는 `insert` 이벤트를 발생시키고, `layout-editor.tsx`의 이벤트 핸들러가:
- paragraph/text insert → `setToolbarMode('text-edit')`
- 기타 insert → `setToolbarMode('layout-edit')`

으로 자동 전환합니다. 따라서 연속으로 박스를 그릴 수 없습니다.

#### 문제점

1. **연속 그리기 불가**: 시나리오 A에서 5개 박스를 그릴 때마다 모드가 전환되어 다시 draw 모드로 돌아가야 함.
2. **InDesign은 도구 유지**: 도구를 유지하여 연속으로 프레임을 그릴 수 있음.

#### 개선 방안

Shift 키를 누른 상태에서 드로우 도구를 선택하면 연속 그리기 모드(도구 유지)로 동작합니다.

#### 개선 방법

**1. 도구 선택 시 Shift 키 감지**

```typescript
const handleModeChange = useCallback((mode: ToolbarMode, shiftKey: boolean) => {
  setToolbarMode(mode);
  setPersistentDrawMode(shiftKey && mode.startsWith('draw-'));
}, []);

// 툴바 버튼 onClick
onClick={(e) => onModeChange(item.mode, e.shiftKey)}
```

**2. insert 이벤트 핸들러에서 모드 전환 조건부**

```typescript
const handleInsert = useCallback((event: LayoutEvent) => {
  if (persistentDrawMode) {
    // 연속 그리기 모드: 도구 유지, 새 박스만 선택
    editManager.selectLayout(event.insertedBox);
  } else {
    // 기존 동작: 모드 전환
    if (event.insertType === 'paragraph' || event.insertType === 'text') {
      setToolbarMode('text-edit');
    } else {
      setToolbarMode('layout-edit');
    }
  }
}, [persistentDrawMode]);
```

**3. 주의사항**
- 연속 그리기 모드 시각적 피드백 (툴바 버튼 강조 또는 배지)
- ESC로 연속 그리기 모드 해제 + select 복귀
- 사용자 설정으로 기본 동작(자동 전환 vs 연속 그리기) 선택 옵션 검토

**4. 검증**
- Shift+클릭으로 draw-body 도구 선택 → 5개 박스 연속 그리기 확인
- 일반 클릭으로 draw-body 도구 선택 → 1개 그린 후 text-edit 전환 확인 (기존 동작 유지)
- 연속 그리기 모드에서 ESC → select 복귀 확인

---

### 2.12 z-order 단축키 부재 (P1)

#### 현재 상태

`apps/layout-ui/src/components/editor/editor-toolbar.tsx`에 4개 z-order 버튼(맨 앞/앞/뒤/맨 뒤)이 있지만 키보드 단축키가 없습니다.

#### 개선 방안

InDesign 관례에 따라 Ctrl+]/Ctrl+[ / Ctrl+Shift+]/Ctrl+Shift+[ 단축키를 추가합니다.

#### 개선 방법

**1. `layout-editor.tsx`의 `handleKeyDown`에 z-order 단축키 추가**

```typescript
if (event.ctrlKey || event.metaKey) {
  if (event.key === ']' && !event.shiftKey) {
    event.preventDefault();
    handleZOrderChange('forward');
    return;
  }
  if (event.key === '[' && !event.shiftKey) {
    event.preventDefault();
    handleZOrderChange('backward');
    return;
  }
  if (event.key === ']' && event.shiftKey) {
    event.preventDefault();
    handleZOrderChange('front');
    return;
  }
  if (event.key === '[' && event.shiftKey) {
    event.preventDefault();
    handleZOrderChange('back');
    return;
  }
}
```

**2. 검증**
- Ctrl+] 로 앞으로 가져오기 확인
- Ctrl+[ 로 뒤로 보내기 확인
- Ctrl+Shift+] 로 맨 앞 확인
- Ctrl+Shift+[ 로 맨 뒤 확인
- Z_INDEX_MAX_LAYOUT(90000) 초과 방지 확인

---

### 2.13 그룹/언그룹 부재 (P2)

#### 현재 상제

그룹/언그룹 기능이 없습니다. `BoxData`에 그룹 관계를 나타내는 필드가 없습니다.

#### 개선 방안

(향후 검토) `BoxData`에 `groupIds: string[]` 필드를 추가하여 그룹 관계를 정의하고, 그룹 단위로 선택/이동/리사이즈를 지원합니다.

#### 개선 방법

(향후 검토) 스키마 변경 + 엔진 변경 + UI 변경 필요. P2 우선순위.

---

### 2.14 Tab 키 처리 부재 (P2)

#### 현재 상태

`text-edit-controller.ts`에 Tab 키 처리가 없습니다. Tab 키를 누르면 브라우저 기본 동작(포커스 이동)이 발생합니다.

#### 개선 방안

(향후 검토) 텍스트 편집 중 Tab 키로 다음 단락/블록으로 이동, 또는 들여쓰기 기능 검토.

#### 개선 방법

(향후 검토) P2 우선순위. 신문 조판에서 Tab 키 사용 빈도가 낮아 후순위.

---

### 2.15 휠 스크롤 미지원 (P2, 시나리오 D)

#### 현재 상태

`apps/layout-ui/src/components/editor/layout-editor.tsx`에서 휠 이벤트는 Ctrl/Cmd+Wheel(줌)만 처리합니다. 수정자 없는 휠은 동작하지 않습니다 (브라우저 기본 스크롤도 안 함, scroll 컨테이너 설정에 따라 다름).

#### 문제점

1. **캔버스 세로 스크롤 불가**: 시나리오 D에서 휠로 캔버스를 스크롤할 수 없음.
2. **InDesign은 휠 스크롤**: 수정자 없는 휠 = 세로 스크롤.

#### 개선 방안

수정자 없는 휠로 캔버스를 세로 스크롤합니다.

#### 개선 방법

**1. `layout-editor.tsx`의 휠 핸들러 수정**

```typescript
const handleWheel = useCallback((event: WheelEvent) => {
  if (event.ctrlKey || event.metaKey) {
    // 기존: Ctrl+Wheel = 줌
    event.preventDefault();
    handleZoomWheel(event);
  } else {
    // 신규: 수정자 없는 휠 = 세로 스크롤
    event.preventDefault();
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop += event.deltaY;
    }
  }
}, [handleZoomWheel]);
```

**2. 주의사항**
- 스크롤 컨테이너의 `overflow: auto` 설정 확인
- Shift+Wheel = 가로 스크롤 (선택 구현)

**3. 검증**
- 수정자 없는 휠로 세로 스크롤 확인
- Ctrl+Wheel로 줌 동작 유지 확인
- Shift+Wheel로 가로 스크롤 확인 (선택)

---

## 3. 시나리오별 상세 검증

### 시나리오 A: 지면에 기사 박스 5개 연속 배치

#### 작업 설명

편집자가 빈 지면에 본문 박스 5개를 컬럼 그리드에 맞춰 연속으로 그려야 합니다. 각 박스는 1단 너비, 10줄 높이로, 5개의 다른 컬럼에 배치됩니다.

#### paper-gen 현재 흐름 (개선 전)

```
1. 좌측 툴바 "본문 영역 그리기" 버튼 클릭 (draw-body 모드 진입)
   - 마우스 이동: 캔버스 중앙 → 좌측 툴바 (약 200px)
   - 클릭 1회

2. 캔버스 첫 번째 컬럼 드래그 (박스 1 생성)
   - 드래그: 시작 → 끝 (약 100px)
   - 마우스 이동: 좌측 툴바 → 캔버스 (약 200px)
   - 드래그 1회

3. 자동으로 text-edit 모드로 전환
   - 커서가 박스 1 안으로 이동
   - 박스 1은 선택 상태, 편집 가능

4. 박스 2를 그리려면:
   - 좌측 툴바 "본문 영역 그리기" 버튼 다시 클릭
   - 마우스 이동: 캔버스 → 좌측 툴바 (약 200px)
   - 클릭 1회
   - 마우스 이동: 좌측 툴바 → 캔버스 두 번째 컬럼 (약 250px)
   - 드래그 1회

5. 박스 3, 4, 5 동일 반복

총 마우스 이동: 약 200px × 5 + 250px × 4 = 2000px
총 클릭: 10회 (툴바 5 + 드래그 5)
총 드래그: 5회
```

#### InDesign 흐름 (비교)

```
1. F 키 (프레임 도구) — 키보드 1회
2. 첫 번째 컬럼 드래그 — 드래그 1회
3. 두 번째 컬럼 드래그 — 드래그 1회 (도구 유지)
4. 세 번째 컬럼 드래그 — 드래그 1회
5. 네 번째 컬럼 드래그 — 드래그 1회
6. 다섯 번째 컬럼 드래그 — 드래그 1회
7. V 키 (선택 도구) — 키보드 1회

총 마우스 이동: 약 100px × 5 = 500px (컬럼 간 이동만)
총 클릭: 0회 (드래그만)
총 드래그: 5회
총 키보드: 2회 (F, V)
```

#### 문제점 상세

1. **마우스 왕복 거리 4배**: paper-gen 2000px vs InDesign 500px
2. **클릭 횟수 10배**: paper-gen 10회 vs InDesign 0회 (드래그만)
3. **연속 작업 단절**: 매 박스마다 모드가 전환되어 흐름이 끊김
4. **키보드 미사용**: 도구 단축키가 없어 키보드로 도구 전환 불가

#### 개선 후 예상 흐름 (P0 도구 단축키 + P2 연속 그리기)

```
1. P 키 (draw-body) + Shift 키 (연속 그리기 모드) — 키보드 2회
2. 첫 번째 컬럼 드래그 — 드래그 1회 (도구 유지)
3. 두 번째 컬럼 드래그 — 드래그 1회
4. 세 번째 컬럼 드래그 — 드래그 1회
5. 네 번째 컬럼 드래그 — 드래그 1회
6. 다섯 번째 컬럼 드래그 — 드래그 1회
7. ESC 키 (select 모드 복귀) — 키보드 1회

총 마우스 이동: 약 100px × 5 = 500px
총 클릭: 0회
총 드래그: 5회
총 키보드: 3회 (P, Shift, ESC)
```

**개선 효과**: InDesign과 동급 (마우스 이동 75% 감소, 클릭 100% 감소).

#### 검증 체크리스트

- [ ] P 키로 draw-body 모드 진입
- [ ] Shift+P 키로 연속 그리기 모드 진입 (도구 유지)
- [ ] 5개 박스 연속 드래그 생성 (모드 전환 없음)
- [ ] ESC 키로 select 모드 복귀
- [ ] 툴팁에 단축키 표시 (P, Shift+P)

---

### 시나리오 B: 기사 박스 크기를 가로세로 비례로 축소

#### 작업 설명

편집자가 60×40mm 기사 박스를 45×30mm로 가로세로 비례 축소해야 합니다. 비율은 3:2 (60:40 = 45:30)로 유지되어야 합니다.

#### paper-gen 현재 흐름 (개선 전)

```
1. 좌측 툴바 "레이아웃 편집 모드" 클릭 (layout-edit 모드 진입)
   - 마우스 이동: 캔버스 → 좌측 툴바 (약 200px)
   - 클릭 1회

2. 박스 클릭 선택
   - 마우스 이동: 좌측 툴바 → 박스 (약 250px)
   - 클릭 1회

3. 가로 축소:
   - 우측 엣지 핸들(4개 중 하나) 드래그로 가로 60→45mm
   - 마우스 이동: 박스 → 우측 핸들 (약 30px)
   - 드래그 1회 (약 15mm = 60px)

4. 세로 축소:
   - 하단 엣지 핸들(4개 중 하나) 드래그로 세로 40→30mm
   - 마우스 이동: 우측 핸들 → 하단 핸들 (약 40px)
   - 드래그 1회 (약 10mm = 40px)

또는:
3'. 박스 스타일 팝오버 클릭
   - 마우스 이동: 박스 → 팝오버 (약 100px)
   - 클릭 1회
4'. width 입력 필드 클릭, "45" 입력
5'. height 입력 필드 클릭, "30" 입력

총 마우스 이동: 약 530px (또는 480px 팝오버 방식)
총 클릭: 2회 (또는 4회 팝오버 방식)
총 드래그: 2회 (또는 0회 팝오버 방식)
총 키보드 입력: 0회 (또는 4회 팝오버 방식)
```

#### InDesign 흐름 (비교)

```
1. V 키 (선택 도구) — 키보드 1회
2. 박스 클릭 선택 — 클릭 1회
3. Shift+우하단 코너 핸들 드래그로 비례 축소 (60×40 → 45×30mm)
   - 마우스 이동: 박스 → 우하단 코너 (약 30px)
   - 드래그 1회 (대각선, 약 15mm = 60px)

총 마우스 이동: 약 130px
총 클릭: 1회
총 드래그: 1회
총 키보드: 1회 (V)
```

#### 문제점 상세

1. **코너 핸들 부재**: 대각선 리사이즈 불가, 가로세로 별도 조작 (2회 드래그)
2. **Shift 비례 제한 부재**: Shift를 눌러도 스냅 비활성화만 동작, 비례 제한 없음
3. **마우스 이동 거리 4배**: paper-gen 530px vs InDesign 130px
4. **조작 횟수 2배**: paper-gen 2회 드래그 vs InDesign 1회 드래그

#### 개선 후 예상 흐름 (P0 코너 핸들 + P0 Shift 비례)

```
1. M 키 (layout-edit 모드) — 키보드 1회
2. 박스 클릭 선택 — 클릭 1회
3. Shift+우하단 코너 핸들 드래그로 비례 축소 (60×40 → 45×30mm)
   - 마우스 이동: 박스 → 우하단 코너 (약 30px)
   - 드래그 1회 (대각선, 약 15mm = 60px)

총 마우스 이동: 약 130px
총 클릭: 1회
총 드래그: 1회
총 키보드: 2회 (M, Shift)
```

**개선 효과**: InDesign과 동급 (마우스 이동 75% 감소, 드래그 50% 감소).

#### 검증 체크리스트

- [ ] M 키로 layout-edit 모드 진입
- [ ] 박스 선택 시 8개 핸들(4 엣지 + 4 코너) 표시
- [ ] Shift+코너 핸들 드래그 시 비례 리사이즈 (가로세로 비율 유지)
- [ ] Shift 없는 코너 핸들 드래그 시 자유 리사이즈
- [ ] 부모 경계 클램핑 유지
- [ ] 최소 크기(1mm) 보장

---

### 시나리오 C: 지면 하단 기사 3개를 영역 선택 후 일괄 이동

#### 작업 설명

편집자가 지면 하단에 인접한 기사 박스 3개를 위로 10mm 일괄 이동해야 합니다. 3개 박스는 가로로 인접해 있으며, 각각 1단 너비입니다.

#### paper-gen 현재 흐름 (개선 전)

```
1. 빈 영역에서 드래그 시도 → 마키 선택 미동작 (아무 일도 안 일어남)
   - 사용자 혼란

2. 첫 박스 클릭 선택
   - 마우스 이동: 현재 위치 → 첫 박스 (약 100px)
   - 클릭 1회

3. Ctrl+두 번째 박스 클릭 (다중 선택 추가)
   - 마우스 이동: 첫 박스 → 두 번째 박스 (약 80px)
   - Ctrl 키 유지 + 클릭 1회

4. Ctrl+세 번째 박스 클릭 (다중 선택 추가)
   - 마우스 이동: 두 번째 박스 → 세 번째 박스 (약 80px)
   - Ctrl 키 유지 + 클릭 1회

5. 3개 박스 중 하나 드래그로 위로 10mm 이동
   - 마우스 이동: 세 번째 박스 → 첫 박스 (약 160px)
   - 드래그 1회 (위로 10mm = 40px, 스냅에 의존)

또는:
5'. 방향키 누지 미지원 → 마우스 드래그만 가능
   - 정밀 10mm 이동 어려움 (스냅에 의존)

총 마우스 이동: 약 420px
총 클릭: 3회 (Ctrl 유지)
총 드래그: 1회
총 키보드: 0회
정밀도: 스냅에 의존 (10mm 정확 이동 불확실)
```

#### InDesign 흐름 (비교)

```
1. V 키 (선택 도구) — 키보드 1회
2. 빈 영역에서 드래그로 마키 선택 (3개 박스 한 번에 선택)
   - 마우스 이동: 현재 위치 → 마키 시작 (약 50px)
   - 드래그 1회 (약 200px, 3개 박스 영역)

3. Shift+↑ 키 (10mm 누지)
   - 키보드 1회

또는:
3'. 선택 박스 중 하나 드래그로 위로 10mm 이동
   - 드래그 1회 (스냅 또는 자유 이동)

총 마우스 이동: 약 250px
총 클릭: 0회
총 드래그: 1회 (마키) + 1회 (이동) = 2회
총 키보드: 2회 (V, Shift+↑)
정밀도: 방향키 누지로 정확 10mm 이동
```

#### 문제점 상세

1. **마키 선택 부재**: 빈 영역 드래그로 다중 선택 불가, 박스마다 개별 클릭
2. **방향키 누지 부재**: 정밀 10mm 이동을 마우스로만 (스냅에 의존)
3. **Ctrl 키 유지 부담**: 3개 박스 선택 시 Ctrl 키를 계속 눌러야 함
4. **마우스 이동 거리 1.7배**: paper-gen 420px vs InDesign 250px

#### 개선 후 예상 흐름 (P1 마키 선택 + P1 방향키 누지)

```
1. M 키 (layout-edit 모드) — 키보드 1회
2. 빈 영역에서 드래그로 마키 선택 (3개 박스 한 번에 선택)
   - 마우스 이동: 현재 위치 → 마키 시작 (약 50px)
   - 드래그 1회 (약 200px)

3. Shift+↑ 키 (10mm 누지) — 키보드 1회
   - 또는 ↑ 키 10회 (1mm 누지)

총 마우스 이동: 약 250px
총 클릭: 0회
총 드래그: 1회 (마키)
총 키보드: 2회 (M, Shift+↑)
정밀도: 방향키 누지로 정확 10mm 이동
```

**개선 효과**: InDesign과 동급 (마우스 이동 40% 감소, 클릭 100% 감소, 정밀도 향상).

#### 검증 체크리스트

- [ ] M 키로 layout-edit 모드 진입
- [ ] 빈 영역 드래그 시 마키 사각형 표시
- [ ] 마키 영역과 교차하는 3개 박스 선택
- [ ] Shift+↑ 키로 10mm 누지
- [ ] ↑ 키로 1mm 누지
- [ ] 3개 박스 동시 이동 확인
- [ ] 부모 경계 클램핑 유지

---

### 시나리오 D: 확대하여 정밀 편집 + 캔버스 이동

#### 작업 설명

편집자가 박스 테두리 정렬을 확인하기 위해 200% 확대하여 편집하며, 캔버스를 이동해가며 여러 영역을 확인해야 합니다.

#### paper-gen 현재 흐름 (개선 전)

```
1. 우측 하단 줌 바 슬라이더 드래그 또는 Ctrl+Wheel로 200% 확대
   - 마우스 이동: 현재 위치 → 줌 바 (약 300px)
   - 드래그 1회 (또는 Ctrl+Wheel)

2. 캔버스 이동:
   - 스크롤바 드래그 (스페이스+드래그 미지원)
   - 마우스 이동: 줌 바 → 스크롤바 (약 200px)
   - 드래그 1회 (약 100px, 세로 스크롤)

3. 다른 영역 확인:
   - 스크롤바 드래그 (반복)
   - 마우스 이동: 스크롤바 ↔ 캔버스 왕복 (약 200px × N)

4. 박스 편집:
   - 마우스 이동: 스크롤바 → 박스 (약 250px)
   - 클릭/드래그

5. 100% 복귀:
   - 줌 바 100% 버튼 클릭
   - 마우스 이동: 박스 → 줌 바 (약 300px)
   - 클릭 1회

총 마우스 이동: 약 1200px (스크롤바 ↔ 캔버스 왕복 포함)
총 클릭: 2회 (줌 바)
총 드래그: 3회 (줌 바, 스크롤바 × 2)
총 키보드: 0회
편집 흐름 단절: 마우스가 줌 바/스크롤바로 이동하여 편집 흐름 끊김
```

#### InDesign 흐름 (비교)

```
1. Cmd+= 키로 줌 인 (200%까지) — 키보드 2회
2. Space+드래그로 캔버스 팬 — 드래그 1회 (스페이스 유지)
3. 다른 영역 확인: Space+드래그 (반복) — 드래그 N회
4. 박스 편집: 스페이스 떼고 클릭/드래그 — 클릭/드래그
5. Cmd+0 키로 화면 맞춤 — 키보드 1회

총 마우스 이동: 약 200px (캔버스 내에서만)
총 클릭: 0회 (줌 바 미사용)
총 드래그: 1회 (팬) + 편집 드래그
총 키보드: 3회 (Cmd+=, Cmd+=, Cmd+0)
편집 흐름 유지: 마우스가 캔버스 내에 머물러 흐름 유지
```

#### 문제점 상세

1. **스페이스 팬 부재**: 캔버스 이동을 스크롤바로만 (마우스 왕복)
2. **줌 키보드 단축키 부재**: 줌 인/아웃을 줌 바로만 (마우스 왕복)
3. **휠 스크롤 미지원**: 수정자 없는 휠이 동작하지 않음
4. **마우스 이동 거리 6배**: paper-gen 1200px vs InDesign 200px
5. **편집 흐름 단절**: 마우스가 줌 바/스크롤바로 이동하여 편집 흐름 끊김

#### 개선 후 예상 흐름 (P0 스페이스 팬 + P0 줌 단축키 + P2 휠 스크롤)

```
1. Ctrl+= 키 2회로 200% 확대 — 키보드 2회
2. Space+드래그로 캔버스 팬 — 드래그 1회 (스페이스 유지)
3. 다른 영역 확인: Space+드래그 (반복) — 드래그 N회
4. 박스 편집: 스페이스 떼고 클릭/드래그 — 클릭/드래그
5. Ctrl+0 키로 화면 맞춤 — 키보드 1회
6. 휠로 세로 스크롤 (선택) — 휠

총 마우스 이동: 약 200px (캔버스 내에서만)
총 클릭: 0회 (줌 바 미사용)
총 드래그: 1회 (팬) + 편집 드래그
총 키보드: 3회 (Ctrl+=, Ctrl+=, Ctrl+0)
편집 흐름 유지: 마우스가 캔버스 내에 머물러 흐름 유지
```

**개선 효과**: InDesign과 동급 (마우스 이동 83% 감소, 편집 흐름 유지).

#### 검증 체크리스트

- [ ] Ctrl+= 키로 줌 인
- [ ] Ctrl+- 키로 줌 아웃
- [ ] Ctrl+0 키로 화면 맞춤
- [ ] Space+드래그로 캔버스 팬
- [ ] 스페이스 키 떼면 팬 종료
- [ ] 휠로 세로 스크롤 (선택)
- [ ] 텍스트 입력 필드에서 스페이스 키 무시
- [ ] 확대 상태에서 팬 동작

---

### 시나리오 E: 기존 박스를 복제해 옆에 배치

#### 작업 설명

편집자가 기사 박스를 복제하여 동일 스타일로 옆 칸에 배치해야 합니다. 원본 박스는 1단 너비, 10줄 높이, 스타일(테두리, 패딩, 폰트)이 설정되어 있습니다.

#### paper-gen 현재 흐름 (개선 전)

```
1. 박스 선택 (선택 모드 또는 레이아웃 편집 모드)
   - 클릭 1회

2. 우클릭 컨텍스트 메뉴 → "복사" 항목 없음
   - 사용자 혼란

3. Ctrl+C 시도 → 동작 없음 (레이아웃 박스 복사 미지원, 텍스트만)
   - 사용자 혼란

4. 대안 1: 박스 스타일을 패턴으로 저장
   - 우클릭 컨텍스트 메뉴 → "패턴으로 저장" 클릭
   - 마우스 이동: 박스 → 컨텍스트 메뉴 (약 50px)
   - 클릭 1회
   - 패턴 이름 입력 (다이얼로그)
   - 마우스 이동: 컨텍스트 메뉴 → 다이얼로그 (약 100px)
   - 키보드 입력: 패턴 이름
   - 클릭 1회 (저장)

5. 새 박스 그리기
   - 좌측 툴바 "박스 영역 그리기" 클릭
   - 마우스 이동: 다이얼로그 → 좌측 툴바 (약 200px)
   - 클릭 1회
   - 캔버스 드래그 (옆 칸)
   - 마우스 이동: 좌측 툴바 → 캔버스 (약 250px)
   - 드래그 1회

6. 저장한 패턴 적용
   - 우측 패턴 패널에서 패턴 클릭
   - 마우스 이동: 캔버스 → 패턴 패널 (약 200px)
   - 클릭 1회

또는:
4'. 처음부터 새 박스를 그리고 스타일 재지정
   - 박스 그리기 (위와 동일)
   - 박스 스타일 팝오버에서 스타일 수동 지정
   - 마우스 이동: 캔버스 → 팝오버 (약 100px)
   - 클릭 1회
   - 테두리, 패딩, 폰트 등 필드 입력 (다수 클릭 + 키보드)

총 마우스 이동: 약 800px (패턴 방식) 또는 550px (수동 방식)
총 클릭: 4회 (패턴 방식) 또는 5+회 (수동 방식)
총 드래그: 1회
총 키보드: 1회 (패턴 이름) 또는 다수 (스타일 입력)
작업 시간: 패턴 저장 + 적용 = 약 30초, 수동 스타일 지정 = 약 60초
```

#### InDesign 흐름 (비교)

```
1. V 키 (선택 도구) — 키보드 1회
2. 박스 선택 — 클릭 1회
3. Alt+드래그로 복제 + 이동 (한 번에)
   - 마우스 이동: 박스 → 옆 칸 (약 80px)
   - Alt 키 유지 + 드래그 1회

또는:
3'. Cmd+C → Cmd+V → 드래그 이동
   - 키보드 2회 (Cmd+C, Cmd+V)
   - 드래그 1회 (옆 칸으로)

총 마우스 이동: 약 80px (Alt+드래그) 또는 130px (Cmd+C/V)
총 클릭: 1회 (박스 선택)
총 드래그: 1회
총 키보드: 1회 (V) 또는 3회 (V, Cmd+C, Cmd+V)
작업 시간: 약 5초
```

#### 문제점 상세

1. **레이아웃 박스 복사/붙여넣기 부재**: Ctrl+C/V가 박스에 동작하지 않음 (텍스트만)
2. **Alt+드래그 복제 부재**: 드래그 중 복제 불가
3. **패턴 저장은 가능하지만 다단계**: 패턴 저장 → 새 박스 그리기 → 패턴 적용 (3단계)
4. **마우스 이동 거리 10배**: paper-gen 800px vs InDesign 80px (Alt+드래그)
5. **작업 시간 6배**: paper-gen 30초 vs InDesign 5초

#### 개선 후 예상 흐름 (P0 박스 클립보드 + P1 Alt+드래그)

```
1. M 키 (layout-edit 모드) — 키보드 1회
2. 박스 선택 — 클릭 1회
3. Alt+드래그로 복제 + 이동 (한 번에)
   - 마우스 이동: 박스 → 옆 칸 (약 80px)
   - Alt 키 유지 + 드래그 1회

또는:
3'. Ctrl+C → Ctrl+V → 드래그 이동
   - 키보드 2회 (Ctrl+C, Ctrl+V)
   - 드래그 1회 (옆 칸으로)

총 마우스 이동: 약 80px (Alt+드래그)
총 클릭: 1회 (박스 선택)
총 드래그: 1회
총 키보드: 2회 (M, Alt) 또는 4회 (M, Ctrl+C, Ctrl+V, 드래그)
작업 시간: 약 5초
```

**개선 효과**: InDesign과 동급 (마우스 이동 90% 감소, 작업 시간 83% 감소).

#### 검증 체크리스트

- [ ] M 키로 layout-edit 모드 진입
- [ ] 박스 선택 후 Ctrl+C 로 복사
- [ ] Ctrl+V 로 붙여넣기 (10mm 오프셋)
- [ ] Alt+드래그로 복제 + 이동
- [ ] 복제본에 새 ID 할당
- [ ] 복제본 z-index = 형제 최대 + 1
- [ ] 스타일(테두리, 패딩, 폰트) 복제 확인
- [ ] 다중 박스 복사/붙여넣기 확인

---

### 시나리오 F: 실수로 잘못 드래그한 박스 위치 취소

#### 작업 설명

편집자가 박스를 잘못된 위치로 드래그했을 때 원위치로 복구해야 합니다.

#### paper-gen 현재 흐름 (개선 전 = 개선 후)

```
1. 박스 잘못 드래그 중
2. ESC 키 → 즉시 원위치 복구 (드래그 취소)
3. 또는 드롱 후 Ctrl+Z → 실행취소

총 조작: 키보드 1회 (ESC) 또는 키보드 2회 (Ctrl+Z)
```

#### InDesign 흐름 (비교)

```
1. 드래그 중 ESC → 취소
2. 또는 드롭 후 Cmd+Z → 실행취소

총 조작: 키보드 1회 (ESC) 또는 키보드 2회 (Cmd+Z)
```

#### 평가

✅ **동등**. 드래그 중 ESC 취소, Ctrl+Z 실행취소 모두 정상 동작합니다.

#### 검증 체크리스트

- [ ] 드래그 중 ESC 키로 원위치 복구
- [ ] 드롭 후 Ctrl+Z 로 실행취소
- [ ] 리사이즈 중 ESC 키로 원래 크기 복구
- [ ] 삽입 드래그 중 ESC 키로 삽입 취소

---

### 시나리오 G: 광고 박스(ad-editor) 영역 안에서 광고 배치

#### 작업 설명

광고 편집자가 `/ad-editor`에서 광고 영역 박스 안에 광고 이미지를 배치하고 크기/위치를 조정해야 합니다.

#### paper-gen 현재 흐름

```
1. /ad-editor 진입
   - role='ad' 박스만 편집 가능 (role 기반 필터)
   - 일반 박스는 편집 불가, 선택만 가능

2. ad 박스 더블클릭 → place-gun으로 광고 이미지 배치
   - 또는 광고 패널에서 광고 드래그 배치
   - place-gun 클릭 배치 또는 드래그 배치

3. 광고 이미지 object-fit 조정
   - 이미지 스타일 팝오버에서 object-fit (cover/contain/fill) 설정

4. overlap padding 조정
   - 이미지 스타일 팝오버에서 overlapPadding 설정

5. 강판(press) / 강판해제(unpress)
   - 강판 = 편집 완료, 잠금
   - 강판해제 = 다시 편집 가능

6. 다른 ad 박스로 복사 (시나리오 E와 동일 문제)
   - Ctrl+C/V 미지원 (레이아웃 박스)
   - Alt+드래그 미지원
```

#### InDesign 흐름 (비교)

```
1. 광고 프레임 선택
2. 파일 배치 (Cmd+D)
3. 프레임 크기 조정 (코너 핸들 + Shift 비례)
4. 페이지 아웃
```

#### 평가

⚠️ **부분 양호**. role 기반 편집 필터, place-gun, 강판 워크플로우는 잘 설계되어 있습니다. 다만 시나리오 B/C/D/E의 문제(코너 핸들, 마키, 복제, 팬)는 ad-editor에서도 동일하게 적용됩니다.

#### 검증 체크리스트

- [ ] role='ad' 박스만 편집 가능 (다른 role 박스는 편집 불가)
- [ ] place-gun으로 광고 이미지 배치
- [ ] object-fit 설정 (cover/contain/fill)
- [ ] overlapPadding 설정
- [ ] 강판(press) / 강판해제(unpress)
- [ ] 코너 핸들 + Shift 비례 리사이즈 (개선 후)
- [ ] 스페이스+드래그 팬 (개선 후)
- [ ] Alt+드래그 복제 (개선 후)

---

## 4. 단축키 추천안

InDesign 관례를 따르되, paper-gen의 7개 모드 구조와 한국 신문 조판 환경에 맞춘 제안입니다.

### 4.1 도구 단축키 (P0)

| 단축키    | 모드           | 비고                            |
| --------- | -------------- | ------------------------------- |
| `V`         | select         | InDesign 관례                   |
| `M`         | layout-edit    | Move/Modify 의미 (InDesign과 다름) |
| `T`         | text-edit      | InDesign 관례 (Type)             |
| `B`         | draw-box       | Box                             |
| `Shift+B` | draw-title     | Title (본문과 분리)              |
| `P`         | draw-body      | Paragraph                       |
| `I`         | draw-image     | Image                           |
| `H`         | 핸드 도구 (팬) | InDesign 관례                   |
| `Z`         | 줌 도구        | InDesign 관례                   |

> 텍스트 편집 중이거나 입력 필드 포커스 시 무시.

### 4.2 편집 단축키 (P0)

| 단축키              | 동작                                  | 비고                                  |
| ------------------- | ------------------------------------- | ------------------------------------- |
| `Ctrl+C` / `Ctrl+X`   | 박스 복사/잘라내기                    | 텍스트 편집 중이면 텍스트 복사로 동작 |
| `Ctrl+V`              | 박스 붙여넣기 (10mm 오프셋)            | InDesign 동등                         |
| `Ctrl+D`              | 박스 복제 (제자리)                    | InDesign 관례                         |
| `Alt+드래그`          | 드래그 중 복제                        | InDesign 관례                         |
| `Delete` / `Backspace`  | 박스 삭제 (다이얼로그 생략 옵션)      | InDesign은 즉시 삭제                  |
| `Ctrl+G` / `Ctrl+Shift+G` | 그룹/언그룹                           | (P2, 선택 구현 시)                    |

### 4.3 누지 (P1)

| 단축키              | 동작                   | 비고                                |
| ------------------- | ---------------------- | ----------------------------------- |
| `↑` `↓` `←` `→`       | 선택 박스 1mm 누지     | 텍스트 편집 중이면 텍스트 커서 이동 |
| `Shift+↑` `↓` `←` `→` | 10mm 누지 (또는 1단위) | InDesign은 큰 누지                  |

### 4.4 z-order (P1)

| 단축키           | 동작            | 비고          |
| ---------------- | --------------- | ------------- |
| `Ctrl+]`           | 앞으로 가져오기 | InDesign 관례 |
| `Ctrl+[`           | 뒤로 보내기     | InDesign 관례 |
| `Ctrl+Shift+]` | 맨 앞으로       | InDesign 관례 |
| `Ctrl+Shift+[` | 맨 뒤로         | InDesign 관례 |

### 4.5 줌/팬 (P0)

| 단축키              | 동작        | 비고                                   |
| ------------------- | ----------- | -------------------------------------- |
| `Ctrl+=` / `Ctrl++`     | 줌 인       | InDesign 관례                          |
| `Ctrl+-`              | 줌 아웃     | InDesign 관례                          |
| `Ctrl+0`              | 화면 맞춤   | InDesign 관례                          |
| `Ctrl+1`              | 100%        | InDesign 관례                          |
| `Space+드래그`        | 캔버스 팬   | InDesign 관례 — 핸드 도구 없을 때 필수 |
| 중간 버튼 드래그    | 캔버스 팬   | 대안                                   |
| `Wheel` (수정자 없음) | 세로 스크롤 | InDesign 기본 동작                     |

### 4.6 모드/선택 (P1)

| 단축키              | 동작                           | 비고                                              |
| ------------------- | ------------------------------ | ------------------------------------------------- |
| `Esc`                 | 현재 모드 취소 → select로 복귀 | 텍스트 선택 해제 → 텍스트 모드 종료 → select      |
| `Esc` (드래그 중)     | 현재 조작 취소                 | 기존 동작 유지                                    |
| `Ctrl+A`              | 현재 페이지 모든 박스 선택     | (텍스트 편집 중이면 텍스트 전체 선택 — 기존 유지) |

### 4.7 Shift 관례 정정 (P0)

| 키              | 현재 동작                               | 제안 동작                                       | 비고          |
| --------------- | --------------------------------------- | ----------------------------------------------- | ------------- |
| `Shift+드래그`    | 스냅 비활성화                           | **비례 제한**(리사이즈 시) / 스냅 유지(이동 시) | InDesign 관례 |
| `Ctrl/Cmd+드래그` | (현재 없음, Ctrl은 모드 전환에 사용 중) | **스냅 토글** (일시적 비활성화)                 | InDesign 관례 |

> 주의: paper-gen은 Ctrl을 모드 전환(layout-edit→reparent, draw→absolute)에 이미 사용 중이므로, Ctrl+드래그를 스냅 토글로 재정의하면 기존 동작과 충돌합니다. 대안 검토 필요 (Alt 키 또는 별도 키).

---

## 5. 개선 우선순위

| 우선순위 | 항목                                       | 시나리오 | 난이도 | 패키지                                           |
| -------- | ------------------------------------------ | -------- | ------ | ------------------------------------------------ |
| **P0**       | 도구 단축키 (V/T/M/B/P/I/H/Z)              | A        | 중     | layout-ui                                        |
| **P0**       | 스페이스+드래그 팬                         | D        | 하     | layout-ui                                        |
| **P0**       | 줌 키보드 단축키 (Cmd+=/-/0)              | D        | 하     | layout-ui                                        |
| **P0**       | 코너 리사이즈 핸들 4개 추가                | B        | 중     | **layout-element (승인 필요)**                       |
| **P0**       | Shift 비례 제한 (리사이즈)                 | B        | 중     | **layout-element (승인 필요)**                       |
| **P0**       | 레이아웃 박스 복사/붙여넣기/잘라내기       | E        | 중     | layout-ui + layout-element                       |
| **P1**       | 마키(고무줄) 선택                          | C        | 상     | **layout-element (승인 필요)**                       |
| **P1**       | 방향키 누지                                | C, D     | 중     | **layout-element (승인 필요)**                       |
| **P1**       | Alt+드래그 복제                            | E        | 중     | **layout-element (승인 필요)**                       |
| **P1**       | z-order 단축키 (Ctrl+]/[)                  | —        | 하     | layout-ui                                        |
| **P1**       | ESC로 모드 복귀                            | A        | 하     | layout-ui                                        |
| **P2**       | 연속 그리기 모드 (Shift+클릭 토글)         | A        | 중     | layout-ui                                        |
| **P2**       | Delete 즉시 삭제 (다이얼로그 생략 옵션)    | —        | 하     | layout-ui                                        |
| **P2**       | 그룹/언그룹                                | —        | 상     | layout-element                                   |
| **P2**       | 휠 스크롤                                  | D        | 하     | layout-ui                                        |
| **P2**       | Shift 스냅 비활성화 → Cmd 스냅 토글로 이관 | B        | 중     | **layout-element (승인 필요)** — 기존 동작 변경 주의 |

> `packages/layout-element/` 변경은 AGENTS.md에 따라 명시적 승인 필요. layout-ui 단독으로 가능한 항목(P0 도구 단축키, 스페이스 팬, 줌 단축키, z-order, ESC 복귀)을 먼저 진행하고, layout-element 변경이 필요한 항목은 별도 승인 후 진행 권장.

---

## 6. 총평

### 텍스트 편집은 InDesign 동급

`text-edit-controller.ts`의 키보드 처리는 InDesign과 동급입니다. IME 조합, 단어/라인/문서 탐색, 3단계 스틱 동작, 선택 확장 등 풍부하게 구현되어 있습니다. 다만 평문 텍스트만 지원하고 단일 단락 편집만 가능(InDesign은 리치 텍스트 + 다중 단락)하다는 엔진 설계 상의 한계가 있습니다.

### 레이아웃 편집의 키보드/마우스 UX는 InDesign 대비 현격히 부족

7가지 시나리오 중 5개(A~E)에서 작업 효율이 2~5배 저하되는 것으로 관찰됩니다.

**가장 큰 문제:**
1. **도구 단축키 부재**로 마우스 의존도가 매우 높음
2. **코너 핸들 부재 + Shift 관례 역전**으로 리사이즈가 비효율적
3. **마키 선택 부재**로 다수 박스 선택이 번거로움
4. **스페이스 팬 부재**로 확대 편집 시 캔버스 이동이 어려움
5. **박스 클립보드 부재**로 반복 작업이 비효율적

### 개선 로드맵

P0 6개 항목(도구 단축키, 스페이스 팬, 줌 단축키, 코너 핸들, Shift 비례, 박스 클립보드)을 보완하면 InDesign 대비 80% 이상의 작업 효율에 도달할 수 있습니다.

**진행 순서 권장:**
1. **1단계 (layout-ui 단독, 승인 불필요):** 도구 단축키, 스페이스 팬, 줌 단축키, z-order 단축키, ESC 복귀
2. **2단계 (layout-element 승인 후):** 코너 핸들, Shift 비례, 마키 선택, 방향키 누지, Alt+드래그 복제
3. **3단계 (P2):** 연속 그리기, Delete 즉시 삭제, 휠 스크롤, 그룹/언그룹

1단계만 완료해도 시나리오 A, D의 효율이 크게 개선되며, 2단계까지 완료하면 시나리오 B, C, E도 InDesign 동급에 도달합니다.

---

## 7. 구현 이력 (2026-08-05)

### 구현 완료 항목

| #   | 항목                                         | 우선순위 | 상태        | 패키지                    | 비고                                                             |
| --- | -------------------------------------------- | -------- | ----------- | ------------------------- | ---------------------------------------------------------------- |
| 1   | 도구 단축키 (V/M/T/B/Shift+B/P/I)            | P0       | ✅ 완료     | layout-ui                 | 툴팁에 단축키 표시, 텍스트 편집/입력 필드 시 무시                 |
| 2   | 코너 리사이즈 핸들 4개 추가                   | P0       | ✅ 완료     | layout-element            | 총 8개 핸들. absolute: Shift 비례 제한, static: 단/라인 조합     |
| 3   | Shift 관례 역전 (스냅 토글 → 비례/축 제한)   | P0       | ✅ 완료     | layout-element + layout-ui | 스냅은 상단 툴바 Magnet 토글. Shift=비례(리사이즈)/축고정(이동) |
| 4   | 마키(고무줄) 선택                            | P1       | ✅ 완료     | layout-element            | 빈 영역 드래그로 다중 선택. Ctrl+드래그 시 기존 선택에 추가      |
| 5   | 방향키 누지 (nudge)                          | P1       | ✅ 완료     | layout-element + layout-ui | static: 1단/1라인, absolute: 1mm(Shift: 10mm)                   |
| 6   | 레이아웃 박스 복사/붙여넣기/잘라내기         | P0       | ✅ 완료     | layout-ui                 | Ctrl+C/X: 클립보드, Ctrl+V: Place Gun 장전 (클릭 위치에 배치)    |
| 7   | Alt+드래그 복제                              | P1       | ✅ 완료     | layout-element            | 원본 유지, 복제본 드래그. 새 ID/z-index 할당. Alt 키 preventDefault |
| 8   | 캔버스 팬 (중간 마우스 버튼 드래그)          | P0       | ✅ 완료     | layout-ui                 | 스페이스 키에서 중간 버튼으로 변경 (단축키 충돌 회피)            |
| 9   | 줌 키보드 단축키 (Ctrl+=/-/0/1)              | P1       | ✅ 완료     | layout-ui                 | Ctrl+= 줌 인, Ctrl+- 줌 아웃, Ctrl+0 화면 맞춤, Ctrl+1 100%     |
| 10  | ESC로 모드 복귀                              | P1       | ✅ 완료     | layout-ui                 | text-edit/layout-edit/draw → select 모드로 복귀                 |
| 11  | 연속 그리기 모드 (상단 툴바 토글)             | P2       | ✅ 완료     | layout-ui                 | PenTool 아이콘 토글. 켜짐: 도구 유지, 꺼짐: 자동 전환            |
| 12  | z-order 단축키 (Ctrl+]/[ / Ctrl+Shift+]/[)   | P1       | ✅ 완료     | layout-ui                 | bring-forward/send-backward: z-index 교환(swap) 방식            |

### 보류 항목

| #   | 항목                                         | 우선순위 | 상태        | 비고                                                     |
| --- | -------------------------------------------- | -------- | ----------- | -------------------------------------------------------- |
| 13  | 그룹/언그룹                                  | P2       | ⏸ 보류     | BoxData 스키마 변경 필요                                 |
| 14  | Tab 키 처리                                  | P2       | ⏸ 보류     | 신문 조판에서 사용 빈도 낮음                             |
| 15  | 휠 스크롤 (수정자 없는 휠)                    | P2       | ⏸ 보류     | 중간 버튼 팬으로 대체 가능                               |
| 16  | Delete 즉시 삭제 (다이얼로그 생략 옵션)      | P2       | ⏸ 보류     |                                                          |

### 설계 변경 사항

| 항목                  | 보고서 원안              | 실제 구현                                           | 사유                                                     |
| --------------------- | ------------------------ | --------------------------------------------------- | -------------------------------------------------------- |
| 캔버스 팬             | 스페이스+드래그          | **중간 마우스 버튼 드래그**                         | 스페이스 키: 텍스트 편집 충돌, 브라우저 메뉴 활성화 문제  |
| 스냅 토글             | Shift 키                 | **상단 툴바 Magnet TabsList**                        | Shift를 비례 제한/축 고정으로 사용 (InDesign 관례 정정)   |
| Shift+드래그 (이동)   | 스냅 비활성화            | **축 고정 (수평/수직 제한)**                        | InDesign 관례. 축은 첫 유의미 이동 시 고정 (lockAxis)     |
| Shift+코너 리사이즈   | (신규)                   | **비례 제한 (absolute만)**                           | static은 단/라인 정수 단위이므로 비례 불가               |
| 박스 붙여넣기         | 즉시 생성 + 오프셋       | **Place Gun 장전 → 클릭 위치에 배치**                | InDesign의 Place Gun 워크플로우와 일관성                 |
| z-index 변경           | +1/-1 방식               | **swap 방식 (실제 z-index 교환)**                    | +1/-1 시 다른 형제와 동일 z-index 충돌 발생              |
| 연속 그리기           | Shift+클릭 토글          | **상단 툴바 PenTool 토글 버튼**                      | 키보드 조합 대신 명시적 UI 토글                           |