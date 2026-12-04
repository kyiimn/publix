# 스레드 빈 후속 프레임 포커스·커서 리다이렉트 구현 계획

> 작성일: 2026-12-04  
> 대상 패키지: `packages/layout-element` (`AGENTS.md` 규칙상 수정 착수 전 사용자 승인 필요)  
> 목적: 그린필드 에이전트가 추가 탐색 없이 즉시 구현·검증할 수 있는 상세 명세

---

## 1. 배경 및 목표

텍스트 프레임 `A → B → C`가 스레드(Story)로 연결되어 있을 때, `A` 프레임에 텍스트가 꽉 차지 않아 `B`, `C` 프레임에 아직 흘러들어간 텍스트가 없는 상태(`coverage === null`)에서 사용자가 `B` 또는 `C`에 텍스트 편집 포커스(클릭, 더블클릭, `focusTextFrame()` 호출)를 주면 **텍스트가 실제로 존재하는 마지막 프레임(`A`)의 끝(`coverage.end`)으로 포커스와 커서를 이동**시킨다.

### 동작 계약 (Acceptance Contract)

| 시나리오 | 기대 동작 |
|---|---|
| `A`(미충만, 텍스트 있음) → `B`(빈) → `C`(빈) 상태에서 `B` 또는 `C` 클릭/포커스 | 포커스가 `A`로 이동하고 커서가 `A`의 끝(`A.coverage.end`, 즉 `storyPlainLen`)에 위치 |
| `A`(충만) → `B`(미충만, 텍스트 있음) → `C`(빈) 상태에서 `C` 클릭/포커스 | 포커스가 `B`로 이동하고 커서가 `B`의 끝(`B.coverage.end`)에 위치 |
| `A`(충만) → `B`(텍스트 있음) 상태에서 `B` 클릭/포커스 | 리다이렉트 없이 `B`의 클릭 위치에 커서 설정 |
| `A`(미충만, 강제 프레임 나누기 등으로 `B`에 텍스트 시작됨) 상태에서 `B` 클릭/포커스 | `B`의 `coverage !== null`이므로 리다이렉트 없이 `B`에 포커스 |
| `A`(빈) → `B`(빈) → `C`(빈) (스토리 전체가 비어 있음) 상태에서 `B` 또는 `C` 클릭/포커스 | 스레드 head인 `A`로 포커스가 이동하고 커서가 `0`에 위치 |
| `A`(미충만) 끝에서 `ArrowRight` 등 오른쪽 경계 이관 시도 | `B`가 비어 있으므로 `B`로 이관하지 않고 `A` 끝 유지 |
| 비스레드 프레임 클릭/포커스 | 기존 동작과 100% 동일 |

---

## 2. 패키지 토폴로지 및 사전 제약

1. **수정 승인 필요**: `AGENTS.md`의 `Require approval for packages/layout-element/` 규칙에 따라, 본 계획의 코드·테스트·문서(`packages/layout-element/docs/`) 수정은 사용자 승인 후 진행한다.
2. **다운스트림 소비 방식**: `packages/layout-element/package.json`의 `exports`는 `./dist/layout-element-react.mjs`, `./dist/layout-element-engine.mjs`, `./dist/layout-element.iife.js`를 가리킨다. `packages/layout-editor`나 `apps/cts/layout`에서 런타임 동작을 검증하려면 `packages/layout-element`에서 `pnpm build`(승인 필요)를 실행해야 한다.
3. **코딩 규칙 (`RULES.md`)**:
   - TypeScript `strict: true`, `any` 금지 (`unknown` + 타입 가드 사용), 명시적 반환 타입(`noImplicitReturns: true`).
   - 타입 정의는 `type` 우선(`type-first`).
   - 기존 주석·JSDoc은 변경과 무관하면 유지.

---

## 3. 현재 코드베이스 분석 (원인 지점)

1. **엔진 커버리지 단일 소스** (`packages/layout-element/src/edit/edit-manager-introspect.ts` L46-L78):
   - `threadtextFrameCoverageFromEngine(pe)` / `threadtextFrameCoverage(engine, textFrameId)`는 `end > start ? { start, end } : null`을 반환한다.
   - `A`가 꽉 차지 않아 소진된 경우 `StoryEngine`(`src/engine/thread-engine.ts` L527)이 `B`, `C`에 `contentFrom: storyPlainLen`을 부여하므로 `threadtextFrameCoverage`는 `B`, `C`에 대해 이미 `null`을 반환한다.
2. **`EditManager.focusTextFrame()`** (`packages/layout-element/src/edit/edit-manager.ts` L1789-L1838):
   - 전달받은 `target`(`B` 또는 `C`)을 그대로 활성화(`editableText = true`)하고 포커스를 준다. 빈 후속 스레드 프레임인지 확인해 앞선 프레임으로 리다이렉트하는 로직이 없다.
3. **`LayoutSelectionController._onMouseDown()` / `_onDblClick()`** (`packages/layout-element/src/edit/layout-selection-controller.ts` L897-L916, L1024-L1033):
   - `manager.focusTextFrame(textFrame)` 호출 직후 무조건 `controller.getOffsetFromPoint(event.clientX, event.clientY)`로 `setCursor()`를 덮어쓴다.
   - `focusTextFrame(B)`가 `A`로 리다이렉트되더라도, `B`의 마우스 좌표로 `A`의 `getOffsetFromPoint`를 호출하면 `null`이거나 엉뚱한 오프셋으로 커서가 덮어써질 위험이 있다.
4. **`TextEditController._onMouseDown()` / `_onDoubleClick()`** (`packages/layout-element/src/edit/text-edit-controller.ts` L757-L798, L947-L957):
   - `B`가 이미 `editableText = true`로 컨트롤러를 갖고 있을 때 `B`를 클릭하면 `LayoutSelectionController`는 `if (textFrame.editController) return;`으로 이벤트를 넘기고, `TextEditController._onMouseDown()`이 실행된다.
   - 빈 프레임 `B`에서는 `sourceOffset === null`이고 `getNearestOffsetFromPoint`도 `null`이 되어 `targetOffset = 0`으로 설정한 뒤 `B`에 포커스를 준다.
5. **`EditManager.transferCursorToOwningThreadtextFrame()`** (`packages/layout-element/src/edit/edit-manager.ts` L1943-L1967):
   - `hasRightClaim`이 `atBoundaryEnd && approachDirection === 'right' && currentIdx < textFrameIds.length - 1`만 검사하고 있어, 다음 프레임(`currentIdx + 1`)의 커버리지가 `null`(빈 프레임)인지 확인하지 않는다.

---

## 4. 상세 구현 명세

### Step 1. 스레드 포커스 대상 해석 순수 함수 추가

**파일**: `packages/layout-element/src/edit/edit-manager-introspect.ts`

기존 `threadtextFrameCoverage` 바로 아래에 아래 함수를 export한다.

```typescript
export type ThreadFocusTarget = {
  targetTextFrameId: string;
  cursorOffset: number;
};

/**
 * 스레드에 속한 빈 후속 프레임으로 포커스가 진입할 때 실제 커서가 놓여야 할
 * 대상 프레임과 story 절대 커서 오프셋을 계산한다.
 *
 * - 비스레드 프레임이거나, 대상 프레임에 표시 중인 텍스트가 있으면(`coverage !== null`)
 *   리다이렉트가 불필요하므로 `null`을 반환한다.
 * - 대상 프레임이 비어 있으면(`coverage === null`) 체인 내 앞선 프레임 중
 *   가장 마지막으로 텍스트를 표시 중인 프레임의 끝(`cov.end`)을 반환한다.
 * - 체인 전체가 비어 있으면 스레드 head(첫 프레임)와 `cursorOffset: 0`을 반환한다.
 *
 * @param engine - 문서/스토리 엔진
 * @param textFrameId - 포커스 진입이 요청된 텍스트 프레임 ID
 * @returns 리다이렉트 대상 정보. 리다이렉트가 불필요하면 `null`.
 * @throws 없음
 */
export const resolveThreadFocusTarget = (
  engine: DocumentEngine | undefined,
  textFrameId: string,
): ThreadFocusTarget | null => {
  if (!engine || !textFrameId) return null;

  const stories = engine.data.stories ?? [];
  const owner = stories.find((t) => (t.textFrameIds ?? []).includes(textFrameId));
  if (!owner) return null;

  const textFrameIds = owner.textFrameIds ?? [];
  const targetIdx = textFrameIds.indexOf(textFrameId);
  if (targetIdx < 0) return null;

  // 대상 프레임에 이미 표시 중인 텍스트가 있으면 리다이렉트 불필요
  const ownCov = threadtextFrameCoverage(engine, textFrameId);
  if (ownCov !== null) return null;

  // 앞선 프레임 중 텍스트를 표시 중인 마지막 프레임의 끝으로 이동
  for (let i = targetIdx - 1; i >= 0; i--) {
    const prevId = textFrameIds[i];
    const prevCov = threadtextFrameCoverage(engine, prevId);
    if (prevCov !== null) {
      return {
        targetTextFrameId: prevId,
        cursorOffset: prevCov.end,
      };
    }
  }

  // 스레드 전체가 비어 있는 경우 head(첫 프레임)의 시작(0)으로 이동
  const headId = textFrameIds[0];
  if (!headId) return null;
  return {
    targetTextFrameId: headId,
    cursorOffset: 0,
  };
};
```

> **주의**: `headId === textFrameId`(즉 `A` 자체가 비어 있고 `A`를 클릭한 경우)일 때도 `{ targetTextFrameId: A, cursorOffset: 0 }`가 반환될 수 있으므로, 호출 측에서는 `resolved.targetTextFrameId !== textFrame.id`일 때만 리다이렉트로 간주한다.

---

### Step 2. `EditManager.focusTextFrame()`에 리다이렉트 적용

**파일**: `packages/layout-element/src/edit/edit-manager.ts`

1. 상단 import에 `resolveThreadFocusTarget` 추가:
   ```typescript
   import {
     threadtextFrameCoverage,
     filterTopLevelLayouts,
     resolveThreadFocusTarget,
   } from "./edit-manager-introspect";
   ```
2. `focusTextFrame(target, options)` (`L1789-L1838`)에서 `textFrame` 확정 및 `_isAncestorHidden(textFrame)` 검사 직후, `editableText = true` 설정 **이전**에 리다이렉트 검사 수행:
   ```typescript
   let resolvedOptions = options;
   if (textFrame.id && !options?.selection && options?.cursorOffset === undefined) {
     const resolved = resolveThreadFocusTarget(this._storyEngine, textFrame.id);
     if (resolved && resolved.targetTextFrameId !== textFrame.id) {
       const redirectedEl = this._pageEl.querySelector('#' + CSS.escape(resolved.targetTextFrameId));
       if (redirectedEl instanceof LayoutTextFrameElement && !this._isAncestorHidden(redirectedEl)) {
         textFrame = redirectedEl;
         resolvedOptions = { cursorOffset: resolved.cursorOffset };
       }
     }
   }
   ```
   - `options?.selection`이나 `options?.cursorOffset`이 명시되지 않은 일반 포커스 진입(`focusTextFrame(B)`)에서 `B`가 빈 프레임이면 `A`로 대상을 교체하고 `cursorOffset: A.end`를 설정한다.
   - `editableText = true` 설정 이전에 `textFrame`을 교체하므로 빈 프레임 `B`에 불필요한 `TextEditController`가 생성되지 않는다.
   - 이후 `L1831-L1835`는 `options` 대신 `resolvedOptions`를 참조하도록 변경한다:
     ```typescript
     if (resolvedOptions?.selection) {
       controller.setSelection(resolvedOptions.selection);
     } else if (resolvedOptions?.cursorOffset !== undefined) {
       controller.setCursor({ textOffset: resolvedOptions.cursorOffset });
     }
     ```
3. **내부 헬퍼 메서드 공개 (Step 4 연동용)**:
   `TextEditController`가 직접 `resolveThreadFocusTarget`를 알 필요 없이 `EditManager`에 위임할 수 있도록 `@internal` 메서드를 추가한다:
   ```typescript
   /** @internal */
   _resolveThreadFocusRedirect(textFrame: LayoutTextFrameElement): boolean {
     if (!textFrame.id) return false;
     const resolved = resolveThreadFocusTarget(this._storyEngine, textFrame.id);
     if (!resolved || resolved.targetTextFrameId === textFrame.id) return false;
     const targetEl = this._pageEl.querySelector('#' + CSS.escape(resolved.targetTextFrameId));
     if (!(targetEl instanceof LayoutTextFrameElement) || this._isAncestorHidden(targetEl)) {
       return false;
     }
     return this.focusTextFrame(targetEl, { cursorOffset: resolved.cursorOffset });
   }
   ```

---

### Step 3. `LayoutSelectionController`의 마우스 좌표 덮어쓰기 방지

**파일**: `packages/layout-element/src/edit/layout-selection-controller.ts`

`manager.focusTextFrame(textFrame)` 호출 후 `getOffsetFromPoint`로 커서를 덮어쓰는 두 지점(`_onMouseDown` L907-L914, `_onDblClick` L1025-L1033)에 리다이렉트 가드를 추가한다.

```typescript
const requestedTextFrame = textFrame;
manager.focusTextFrame(textFrame);
const controller = manager.focusedController;
if (controller && manager.focusedTextFrame === requestedTextFrame) {
  const offset = controller.getOffsetFromPoint(event.clientX, event.clientY);
  if (offset !== null) {
    controller.setCursor({ textOffset: offset });
  }
}
```

- `focusTextFrame(B)`가 `A`로 리다이렉트했으면 `manager.focusedTextFrame`은 `A`이므로 `=== requestedTextFrame`(`B`)이 `false`가 되어 `B`의 클릭 좌표로 `A`의 커서를 덮어쓰지 않고 `A.end`를 보존한다.

---

### Step 4. `TextEditController`의 빈 스레드 프레임 클릭/더블클릭 가드

**파일**: `packages/layout-element/src/edit/text-edit-controller.ts`

이미 `editableText = true` 상태인 `B` 또는 `C`를 직접 클릭·더블클릭할 때 `TextEditController`가 이벤트를 소유하므로, 아래와 같이 가드를 추가한다.

1. **`_onMouseDown(event)` (`L762-L765` 부근)**:
   `sourceOffset === null` 분기 진입 직후 (`if (sourceOffset === null) {`), `getNearestOffsetFromPoint`를 호출하기 전에 검사:
   ```typescript
   if (this._textFrame.model?.isThreadtextFrame && this._manager._resolveThreadFocusRedirect(this._textFrame)) {
     return;
   }
   ```
   - `event.preventDefault()` 이후, `this._isMouseDown = true` 및 `this.focus()` **이전**에 실행하여 `B`에 포커스나 드래그 리스너가 등록되지 않게 한다.
2. **`_onDoubleClick(event)` (`L950-L957` 부근)**:
   `if (sourceOffset === null)` 분기에서 `getNearestOffsetFromPoint`로도 `null`일 때(`if (sourceOffset === null) { ... return; }`) 리다이렉트 시도:
   ```typescript
   if (sourceOffset === null) {
     if (this._textFrame.model?.isThreadtextFrame) {
       this._manager._resolveThreadFocusRedirect(this._textFrame);
     }
     return;
   }
   ```

---

### Step 5. `transferCursorToOwningThreadtextFrame()` 빈 다음 프레임 이관 방지

**파일**: `packages/layout-element/src/edit/edit-manager.ts` (`L1943-L1966`)

`hasRightClaim` 판정 시 다음 프레임(`textFrameIds[currentIdx + 1]`)이 실제로 텍스트를 가지고 있는지(`this._threadtextFrameCoverage(...) !== null`) 확인한다.

```typescript
const nextId = currentIdx < textFrameIds.length - 1 ? textFrameIds[currentIdx + 1] : null;
const nextHasCoverage = nextId !== null && this._threadtextFrameCoverage(nextId) !== null;
const hasRightClaim = atBoundaryEnd && approachDirection === 'right' && nextHasCoverage;
```

- `B`가 비어 있을 때 `A`의 끝(`storyPlainLen`)에서 `ArrowRight`가 발생해도 빈 프레임 `B`로 포커스가 넘어가지 않는다.

---

## 5. 엣지 케이스 점검

1. **다중 페이지 스레드 (예: 1페이지 `A`, 2페이지 `B`)**:
   - `this._pageEl`이 문서 루트(`<x-layout-document>`)인 경우 `querySelector('#' + CSS.escape(id))`가 모든 페이지에서 요소를 찾는다.
   - 만약 가상화 등으로 `A`의 DOM이 현재 언마운트되어 `querySelector`가 `null`을 반환하면 리다이렉트 가드가 `false`를 반환하고 안전하게 폴백한다(크래시 없음).
2. **숨겨진 앞선 프레임 (`visible: false`)**:
   - `_isAncestorHidden(redirectedEl)` 체크로 숨겨진 프레임으로 포커스가 이동하는 것을 방지한다.
3. **스레드 연결 직후 / 입력 직후 스테일 상태**:
   - `EditManager`는 포커스 진입 전 레이아웃이 최신 상태라고 가정하지만, 만약 `StoryEngine`에 미반영 변경이 있더라도 `threadtextFrameCoverage`는 마지막 커밋된 레이아웃 기준으로 판정한다.

---

## 6. 검증 계획 (Verification)

### 6.1 신규 단위·통합 테스트 작성

**파일**: `packages/layout-element/src/edit/thread-empty-frame-focus.test.ts`

1. **`resolveThreadFocusTarget` 순수 함수 테스트**:
   - `A`(텍스트 있음, 미충만) → `B`(빈) → `C`(빈): `B`, `C` 모두 `{ targetTextFrameId: A.id, cursorOffset: A.end }` 반환, `A`는 `null` 반환
   - `A`(충만) → `B`(텍스트 있음, 미충만) → `C`(빈): `C`는 `{ targetTextFrameId: B.id, cursorOffset: B.end }` 반환, `B`는 `null` 반환
   - `A`(빈) → `B`(빈) → `C`(빈): `B`, `C` 모두 `{ targetTextFrameId: A.id, cursorOffset: 0 }` 반환
   - 비스레드 프레임: `null` 반환
2. **`EditManager` / `TextEditController` DOM 통합 테스트**:
   - `A`에 짧은 텍스트(미충만)가 있고 `A → B → C`가 스레드로 연결된 상태에서:
     - `manager.focusTextFrame(B)` 호출 → `manager.focusedTextFrame === A` 및 커서 오프셋 `=== storyPlainLen`
     - `manager.focusTextFrame(C)` 호출 → `manager.focusedTextFrame === A` 및 커서 오프셋 `=== storyPlainLen`
     - `B.editableText = true` 상태에서 `B`에 `mousedown` 디스패치 → `manager.focusedTextFrame === A` 및 커서 오프셋 `=== storyPlainLen`
     - `A` 끝에서 `manager.transferCursorToOwningThreadtextFrame(storyPlainLen, 'right')` 호출 → `false` 반환 및 `manager.focusedTextFrame === A` 유지

### 6.2 검증 커맨드

`packages/layout-element` 디렉토리에서 실행:

```bash
pnpm tsc --noEmit
pnpm vitest run src/edit/thread-empty-frame-focus.test.ts
pnpm vitest run
```

(다운스트림 앱 검증이 필요한 경우 사용자 승인 후 `pnpm build` 실행)
