# 2026122402 — 편집기 우측 사이드바 리사이즈바·접기 UX 개선 구현 계획

> **상태 (2026-12-24):** ✅ **구현 완료** — Phase A~C 구현 및 WU-C2 게이트 통과. 브라우저 수동 확인(§6.3)은 미검증, Phase D는 미착수. 상세 내역은 [§11](#11-구현-기록-2026-12-24).
> **범위:** `packages/ui`(신규 `PaneSash`) · `packages/layout-editor`(사이드바 셸·레일·단축키·폭 저장) · `apps/cts/layout`·`apps/dtp/layout`(패널 아이콘 등록) · 문서. `layout-element`·API·DB·DTO **0건 수정**, 의존성 추가 **0건**.
> **구현 시작 조건:** 2026-12-24 사용자의 명시적 구현 지시로 착수 완료. 순서는 Phase A → B → C를 따랐고 Phase D는 별도 승인 대상으로 남겨두었다(미착수).
> **초안 검증:** §5의 코드와 테스트는 저장소 밖 임시 사본에 적용해 타입 체크와 테스트를 통과한 것이다(§8). 실제 브라우저 화면에서는 확인하지 않았다(§6.3).
> **준수 규칙:** 루트 [`RULES.md`](../../RULES.md)(code-standards·barrels·ui) · [`DESIGNS.md`](../../DESIGNS.md) · 루트 [`AGENTS.md`](../../AGENTS.md)(PLAN IMPLEMENTATION CHECKLIST) · [`packages/ui/RULES.md`](../../packages/ui/RULES.md) · [`packages/layout-editor/AGENTS.md`](../../packages/layout-editor/AGENTS.md)
> **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 정직한 구현 · 근본적 구현 · 엔진우선 · 단일소스 — 적용 지점은 §3.

---

## 1. 배경 — 현재 상태와 조사 결과

### 1.1 현행 구조

`EditorSidebar`(`packages/layout-editor/src/components/pane/editor-sidebar.tsx:245`)가 `SidebarResizer`(`sidebar-resizer.tsx:52`)와 폭이 변하는 본문을 나란히 렌더한다.

```
현재(펼침)                              현재(접힘)
캔버스 ┃░░████░░┃ 탭 … ⋯               캔버스 ┃░░████░░┃
       ┃░░█▒▒█░░┃ 패널 내용                    ┃░░█▒▒█░░┃
       └ 24px ──┘                              └ 24px 기둥이 그대로 남음
   ░ 여백 8px · █ 드래그 띠 8px · ▒ 토글 버튼 16×96px(띠 위에 겹침)
```

- 열림 상태는 `LayoutEditor`가 소유하며(`layout-editor.tsx:745`), `EditorMetadata.sidebarOpen`·`sidebarTab`으로 문서에 저장된다(`editor-metadata.ts:84,90`).
- 폭은 `EditorSidebar`의 로컬 상태다. 기본 400 · 최소 320 · 최대 560px(`editor-sidebar.tsx:66-68`).
- 폭 계산식은 `rootRect.right - clientX`다(`editor-sidebar.tsx:112-120`).

### 1.2 결함 (코드 근거)

| # | 구분 | 결함 | 근거 |
| --- | --- | --- | --- |
| P1 | 모양 | 24px 기둥 안에 8px 띠와 16×96px 버튼이 겹친다. 같은 제품의 다른 분할 바는 4px(`PanelResizer`)·6px(`SplitPaneBar`)라 혼자 튄다. | `sidebar-resizer.tsx:7,76-108` |
| P2 | 모양 | 토글 버튼에 아이콘과 툴팁이 없어 스크롤바 손잡이처럼 보인다. 매뉴얼 §7.11은 "접기/펼치기 아이콘이 표시된다"고 설명해 구현과도 어긋난다. | `sidebar-resizer.tsx:97-106` |
| P3 | 구조 | 크기 조절과 접기가 같은 자리에 겹쳐 띠 중앙 96px에서는 드래그할 수 없다. 띠에 호버하면 버튼이 투명해지지만(`peer-hover:opacity-0`) 클릭 영역은 남는다. | 같은 위치 |
| P4 | 작동 | 잡은 위치를 보정하지 않는다. 띠는 사이드바 왼쪽 끝에서 8~16px 떨어져 있어 드래그를 시작하면 폭이 그만큼 튄다. | `editor-sidebar.tsx:116` |
| P5 | 작동 | 접힌 상태에서도 드래그가 폭 값을 바꾼다. 화면에는 아무 변화가 없다가 펼칠 때 다른 폭으로 나온다. | `handleResize`에 `open` 검사 없음 |
| P6 | 작동 | `pointercancel` 처리, `Esc` 취소, 더블클릭 초기화가 없다. | `sidebar-resizer.tsx:60-74` |
| P7 | 작동 | 폭이 저장되지 않아 편집기를 다시 열면 400px로 돌아간다. | `editor-sidebar.tsx:84-85` |
| P8 | 접근성 | `role="separator"`만 있고 포커스·키보드 조작·`aria-valuenow`가 없다. 접힌 본문은 폭 0으로 가려질 뿐 포커스를 받을 수 있다. | `sidebar-resizer.tsx:80-82`, `editor-sidebar.tsx:251-259` |
| P9 | 흐름 | 접으면 어떤 패널이 있는지 보이지 않는다. 원하는 패널을 열려면 펼친 뒤 탭을 찾아야 한다. 토글 단축키도 없다. | `editor-shortcut-data.ts` |

### 1.3 상용 DTP 조사 (2026-12-24)

출처를 직접 읽은 것과 검색 요약만 본 것을 구분한다.

| 제품 | 확인한 동작 | 확인 수준 | 출처 |
| --- | --- | --- | --- |
| InDesign | 독 가장자리를 끌어 폭을 조절한다. 좁히면 아이콘만, 넓히면 라벨까지 보인다. | 검색 요약 | [A1] |
| InDesign | 독 상단의 이중 화살표로 열 전체를 아이콘으로 접거나 펼친다. 아이콘 하나를 누르면 그 패널만 펼쳐진다. | 검색 요약 | [A1] |
| InDesign | `Tab`은 모든 패널을, `Shift+Tab`은 도구·컨트롤을 뺀 패널을 숨기거나 표시한다. | 검색 요약 | [A2] |
| InDesign | "숨겨진 패널 자동 표시"를 켜면 창 가장자리에 포인터를 둘 때 패널이 임시로 나타난다. | 검색 요약(제3자 해설 포함) | [A3] |
| InDesign | 패널 배치를 이름 붙은 작업 영역으로 저장한다. | 검색 요약 | [A1] |
| Affinity Publisher (V1 도움말) | 활성 패널 라벨을 더블클릭하면 그룹이 접히고, 라벨을 클릭하면 펼쳐진다. 좌·우 스튜디오를 보기 메뉴에서 각각 켜고 끈다. 떠 있는 패널은 모서리를 끌어 크기를 바꾼다. | 원문 확인 | [B1] |
| Affinity (V2 도움말) | "패널 접기/펼치기", "모든 패널 동시 숨기기/표시" 항목이 있다. 세부 절차는 추출되지 않았다. | 원문 일부 | [B2] |
| QuarkXPress 2015 (Windows) | 팔레트 그룹을 오른쪽 경계에 도킹한다. 폭 조절·접기 방식은 문서에 없다. | 원문 확인 | [C1] |
| Figma (DTP 아님, 참고) | UI3에서 오른쪽 패널 폭을 조절할 수 있다. 오른쪽만 따로 접는 기능은 사용자 요청으로 남아 있었다. | 포럼 검색 요약 | [D1] |

**접근성 기준 — W3C APG Window Splitter [E1] (원문 확인):** 방향키로 이동, `Enter`로 접기와 이전 위치 복원, `Home`/`End`(선택)로 최소·최대, `F6`(선택)으로 창 순환. `role="separator"`와 `aria-valuenow/min/max`, 이름, `aria-controls`를 요구한다. APG 스스로 검토 중인 패턴이라고 밝히고 있다.

**확인하지 못한 것:** Adobe 도움말 2건은 자동 접근이 403으로 차단되어 원문을 읽지 못했다. InDesign 패널 탭 더블클릭 동작, QuarkXPress의 폭 조절·접기, VS Code 경계선(sash)의 크기·호버 지연 설정은 근거를 찾지 못했다. 이 항목들은 설계 근거로 쓰지 않는다.

**결론 — 채택할 공통점:**

1. 크기 조절(가장자리)과 접기(독 상단 버튼)는 **서로 다른 위치의 다른 컨트롤**이다. 조사 범위에서 경계 중앙에 큰 접기 버튼을 둔 사례는 찾지 못했다.
2. 접힌 상태는 빈 기둥이 아니라 **패널 아이콘 목록**이고, 아이콘이 곧 바로가기다.
3. 캔버스를 넓게 쓰기 위한 **키보드 토글**이 있다.

출처:

- [A1] <https://helpx.adobe.com/indesign/desktop/get-started/settings-and-preferences/customize-panels.html>
- [A2] <https://helpx.adobe.com/indesign/desktop/get-started/settings-and-preferences/keyboard-shortcuts.html>
- [A3] <https://hadleyhouse.substack.com/p/indesign-preferences-interface-user-interface-scaling>
- [B1] <https://affinity.help/publisher/en-US.lproj/pages/Workspace/customizingWorkspace.html>
- [B2] <https://www.affinity.studio/help/workspace-customizing-studios/>
- [C1] <https://quarktest.freshdesk.com/en/support/solutions/articles/35000011397-quarkxpress-2015-new-feature-dock-palettes-in-quarkxpress-on-windows->
- [D1] <https://forum.figma.com/suggest-a-feature-11/right-panel-resize-design-prototype-inspect-31912>
- [E1] <https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/>

---

## 2. 목표 상태

### 2.1 화면

```
목표(펼침)                              목표(접힘)
캔버스 │ 페이지 프레임 속성 … ⋯  »      캔버스 │ «
       │                                      │ ──
       │  패널 내용                           │ ▤   ← 패널 아이콘 레일 44px
       │                                      │ ▦
       └ 1px 경계선 (포인터 영역 8px)         │ ◫
```

### 2.2 동작 계약

| 조작 | 결과 |
| --- | --- |
| 경계선에 호버 | 150ms 뒤 2px `primary/60` 강조선. 포인터가 지나가기만 할 때는 깜빡이지 않는다. |
| 경계선 드래그 | 이동량만큼 폭이 변한다. 320~560px로 제한된다. 3px 미만의 이동은 무시한다. |
| 폭 200px 미만까지 드래그 | 접힌다. 같은 드래그에서 되돌리면 다시 펼쳐진다. |
| 접힌 채로 드래그 종료 | 드래그 전 폭을 기억한다. 다음에 펼치면 그 폭으로 나온다. |
| 접힌 상태에서 왼쪽으로 200px 이상 드래그 | 펼쳐진다. |
| 드래그 중 `Esc` / 시스템 취소 | 드래그 전 폭과 열림 상태로 복원한다. 편집 모드는 해제되지 않는다. |
| 경계선 더블클릭 | 기본 폭 400px. 접혀 있으면 펼친다. |
| 경계선 포커스 + `←`/`→` | 8px씩, `Shift`와 함께면 32px씩 조절한다. 선택된 프레임은 움직이지 않는다. |
| 경계선 포커스 + `Home`/`End`/`Enter` | 최소 폭 / 최대 폭 / 접기·펼치기 |
| 탭 바 오른쪽 끝 `»` | 접는다. 포커스는 레일의 `«`로 이동한다. |
| 레일의 `«` / 패널 아이콘 | 마지막 패널로 펼친다 / 그 패널로 펼친다. |
| `Ctrl/Cmd+\` | 접기·펼치기. 입력 필드나 본문 편집 중에도 동작하고, 뷰어에서는 동작하지 않는다. |
| 편집기를 다시 열 때 | 폭은 브라우저에 저장된 값, 열림 여부·활성 탭은 기존대로 문서 값으로 복원한다. |

### 2.3 설계 결정

| ID | 결정 | 이유 |
| --- | --- | --- |
| D-01 | 경계선은 1px만 차지하고 8px 투명 영역이 포인터를 받는다. 캔버스 쪽 침범은 2px로 제한한다. | 얇게 보이면서 잡기 쉬워야 하고, 바로 옆 캔버스 스크롤바를 가리면 안 된다. |
| D-02 | 폭은 절대 좌표가 아니라 드래그 시작 폭 + 이동량으로 계산한다. | P4의 원인을 제거한다. 옆에 레일이 있든 없든 결과가 같다. |
| D-03 | 경계선을 `<div>`가 아닌 `<button type="button" role="separator">`로 만든다. | 엔진은 window 캡처 단계에서 `Tab`을 가로채 다음 프레임을 선택하지만, 활성 요소가 버튼이면 양보한다(`document.element.ts:320-324`). `<div>`면 포커스가 경계선에 갇힌다. 엔진을 고치지 않고 해결된다. |
| D-04 | 방향키와 드래그 중 `Esc`는 편집기 단축키로 전파하지 않는다. | `use-editor-keyboard.ts`가 window에서 방향키(프레임 이동)와 `Esc`(모드 해제)를 처리한다. |
| D-05 | 콜백을 `onToggle()`에서 `onOpenChange(open)`으로 바꾼다. | 드래그 이벤트는 재렌더보다 빠르게 들어올 수 있어 토글로는 두 번 뒤집힐 수 있다. `EditorSidebar`의 소비처는 `LayoutEditor` 하나뿐이다. |
| D-06 | 폭은 `localStorage`에 브라우저 단위로 저장한다. `EditorMetadata`에는 넣지 않는다. | 폭은 문서가 아니라 작업자 화면에 속한다. 문서에 넣으면 다른 사람의 모니터에 맞춘 폭이 따라온다. 폭만 바꿔도 문서가 달라지는 문제도 피한다. |
| D-07 | 접혀도 본문은 마운트를 유지하고 `inert`로 막는다. | 검수 패널의 `keepMounted` 계약과 패널 스크롤·입력 상태를 보존한다. 보이지 않는 요소에 포커스가 가는 문제(P8)를 막는다. |
| D-08 | 단축키는 `Ctrl/Cmd+\`. | InDesign의 `Tab`은 이미 프레임 순회에 쓰인다. `Ctrl+\`는 현재 단축키 목록에 없다. |
| D-09 | 폭 범위(320/400/560)와 전환 시간(200ms)은 바꾸지 않는다. | 이번 문제와 무관하다. |
| D-10 | 창 가장자리 자동 표시, 패널 분리·도킹, 작업 영역 저장은 제외한다. | 단일 탭 사이드바 구조를 넘어서는 별도 기능이다. |

---

## 3. 원칙 적용 지점

| 원칙 | 이 계획에서의 적용 |
| --- | --- |
| 중복구현금지 | 버튼·툴팁·키캡은 `@publix/ui`의 `Button`·`Tooltip`·`Kbd`를 쓴다. 레일 패널 목록은 피처 게이트를 거친 `visiblePanels`를 재사용한다. |
| 근사구현금지 | §5에 전체 코드 또는 diff를 싣는다. 차이가 필요하면 계획을 먼저 고친다. |
| 덮어쓰기식 구현금지 | 기존 파일은 diff 범위만 수정한다. 탭 넘침 계산(`computeOverflow`)과 패널 렌더 분기는 건드리지 않는다. |
| 정직한 구현 | 저장소 접근이 막히면 폭이 현재 화면에서만 유지된다. 브라우저에서 확인하지 못한 항목은 §6.3에 남긴다. |
| 근본적 구현 | 버튼에 아이콘만 넣는 식으로 덮지 않고, 크기 조절과 접기를 분리하고 폭 계산 기준을 바꾼다. |
| 엔진우선 | 조판과 무관한 편집기 셸 UI이므로 엔진 수정은 0건이다. |
| 단일소스 | 폭 상수와 저장은 `lib/sidebar-width.ts`, 드래그·키보드 동작은 `PaneSash`, 열림 상태는 `LayoutEditor`가 각각 소유한다. |

---

## 4. 구조와 위상

```
LayoutEditor ─ sidebarOpen ──────────┐
  │  useEditorKeyboard(Ctrl+\) ─ toggle
  └─ EditorSidebar(open, onOpenChange)
       ├─ PaneSash (@publix/ui)      드래그·키보드 → onWidthChange / onWidthCommit / onOpenChange
       ├─ SidebarRail (접힘일 때)     visiblePanels + PanelRegistration.icon
       └─ 본문 (inert={!open})        탭 바 + 접기 버튼 + 패널
  lib/sidebar-width.ts               상수 · localStorage 읽기/쓰기
```

- `@publix/ui`와 `@publix/layout-editor`는 TS 소스로 직접 소비되므로 **빌드 승인이 필요 없다**. `layout-element`의 `dist`도 무관하다.
- `packages/ui`에는 DOM 테스트 의존성(`@testing-library/react`·`jsdom`)이 없다. 의존성을 추가하지 않고 `PaneSash` 테스트를 소비 패키지 `layout-editor`에 둔다.
- `sidebar-resizer.tsx` 삭제는 파일 삭제 승인이 필요하다(루트 `AGENTS.md`). 공개 배럴로 나가던 `SidebarResizer`·`SidebarResizerProps`·`RESIZER_WIDTH`·`SIDEBAR_TRANSITION_MS`도 함께 사라진다. 저장소 안에 다른 사용처는 없다.

### 변경 파일 총괄

| 구분 | 파일 | WU |
| --- | --- | --- |
| 신규 | `packages/ui/src/components/ui/pane-sash.tsx` | A1 |
| 수정 | `packages/ui/src/index.ts` | A1 |
| 신규 | `packages/layout-editor/src/lib/sidebar-width.ts` | A2 |
| 수정 | `packages/layout-editor/src/components/panel/panel-registry.ts` | B1 |
| 수정 | `apps/cts/layout/src/components/panels/panel-registrations.ts` | B1 |
| 수정 | `apps/dtp/layout/src/components/panels/panel-registrations.ts` | B1 |
| 신규 | `packages/layout-editor/src/components/pane/sidebar-rail.tsx` | B2 |
| 수정 | `packages/layout-editor/src/components/pane/editor-sidebar.tsx`, `pane/index.ts` | B3 |
| 삭제 | `packages/layout-editor/src/components/pane/sidebar-resizer.tsx` | B3 |
| 수정 | `packages/layout-editor/src/components/layout-editor.tsx` | B3·B4 |
| 수정 | `packages/layout-editor/src/hooks/use-editor-keyboard.ts`, `components/toolbar/editor-shortcut-data.ts` | B4 |
| 신규·수정 | 테스트 4건 (§7) | A1·B1·B3·B4 |
| 수정 | 문서 4건 | C1 |

---

## 5. WU 분해 (구현 순서: A1 → A2 → B1 → B2 → B3 → B4 → C1 → C2)

> 라인 번호는 2026-12-24 기준이다. 어긋나면 심볼 이름으로 찾는다.

### Phase A — 기반

#### WU-A1: `@publix/ui` — `PaneSash`

- **선행 조건:** 없음.
- **대상 파일:** `[NEW]` `packages/ui/src/components/ui/pane-sash.tsx`, `[MODIFY]` `packages/ui/src/index.ts`, `[NEW]` `packages/layout-editor/src/components/pane/pane-sash.test.tsx`.
- **구현 명세 — `pane-sash.tsx` 전문:**

```tsx
import * as React from 'react';
import { cn } from '../../lib/utils';

/** 클릭·더블클릭의 손떨림을 드래그로 보지 않기 위한 최소 이동 거리(px). */
const DRAG_THRESHOLD_PX = 3;
/** 방향키 1회 이동량(px). */
const KEY_STEP_PX = 8;
/** Shift+방향키 1회 이동량(px). */
const KEY_STEP_LARGE_PX = 32;

/** 드래그 시작 시점의 기준값. */
type DragState = {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  readonly startOpen: boolean;
  /** 이 드래그가 마지막으로 요청한 열림 상태 — 재렌더 전 중복 요청을 막는다. */
  open: boolean;
  /** 이 드래그가 마지막으로 요청한 폭. */
  width: number;
  moved: boolean;
};

/** {@link PaneSash}의 props. */
export type PaneSashProps = {
  /** 크기를 조절할 패널이 경계선의 어느 쪽에 있는지. */
  paneSide: 'left' | 'right';
  /** 펼친 상태의 패널 폭(px). 접힌 동안에도 유지된다. */
  width: number;
  /** 최소 폭(px). */
  minWidth: number;
  /** 최대 폭(px). */
  maxWidth: number;
  /** 더블클릭 시 복원할 기본 폭(px). */
  defaultWidth: number;
  /** 패널 열림 여부. */
  open: boolean;
  /** 드래그 폭이 이 값보다 작아지면 접는다(px). `minWidth`보다 작아야 한다. */
  collapseWidth: number;
  /** 폭 변경 요청 — 드래그 중 연속 호출된다. */
  onWidthChange: (width: number) => void;
  /** 조작이 끝나 폭이 확정됐을 때 1회 호출된다 (저장 용도). */
  onWidthCommit?: (width: number) => void;
  /** 열림 상태 변경 요청. */
  onOpenChange: (open: boolean) => void;
  /** 드래그 시작·종료 알림 — 폭 전환 애니메이션을 끄는 데 쓴다. */
  onDraggingChange?: (dragging: boolean) => void;
  /** 접근성 이름. */
  'aria-label': string;
  /** 크기를 조절하는 패널 요소의 id. */
  'aria-controls'?: string;
  className?: string;
};

/**
 * 1px 경계선으로 보이는 패널 크기 조절 바.
 *
 * 화면에는 1px만 차지하고, 패널 쪽으로 치우친 8px 투명 영역이 포인터를 받는다.
 * 드래그·접힘 스냅·더블클릭 초기화·`Esc` 취소·키보드 조작을 모두 소유한다.
 *
 * `<div>`가 아니라 `<button role="separator">`인 이유: 편집 엔진은 window 캡처
 * 단계에서 `Tab`을 가로채되 활성 요소가 버튼이면 양보한다. `<div>`면 포커스가
 * 경계선에 갇힌다.
 *
 * @param props - {@link PaneSashProps}
 * @returns 크기 조절 바 요소
 * @throws 없음
 * @example
 * ```tsx
 * <PaneSash
 *   paneSide="right" width={width} minWidth={320} maxWidth={560} defaultWidth={400}
 *   open={open} collapseWidth={200}
 *   onWidthChange={setWidth} onOpenChange={setOpen}
 *   aria-label="사이드바 너비 조절"
 * />
 * ```
 */
export const PaneSash = ({
  paneSide,
  width,
  minWidth,
  maxWidth,
  defaultWidth,
  open,
  collapseWidth,
  onWidthChange,
  onWidthCommit,
  onOpenChange,
  onDraggingChange,
  className,
  ...aria
}: PaneSashProps): React.ReactElement => {
  const [dragging, setDragging] = React.useState(false);
  const dragRef = React.useRef<DragState | null>(null);
  /** 포인터가 오른쪽으로 갈 때 패널이 넓어지면 1, 좁아지면 -1. */
  const direction = paneSide === 'left' ? 1 : -1;

  const clampWidth = (value: number): number =>
    Math.round(Math.max(minWidth, Math.min(maxWidth, value)));

  const requestOpen = (drag: DragState, next: boolean): void => {
    if (drag.open === next) return;
    drag.open = next;
    onOpenChange(next);
  };

  const requestWidth = (drag: DragState, next: number): void => {
    if (drag.width === next) return;
    drag.width = next;
    onWidthChange(next);
  };

  const endDrag = (canceled: boolean): void => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragging(false);
    if (!drag.moved) return;
    onDraggingChange?.(false);
    if (canceled) {
      requestWidth(drag, drag.startWidth);
      requestOpen(drag, drag.startOpen);
      return;
    }
    if (!drag.open) {
      // 접으면서 지나온 최소 폭이 아니라 드래그 전 폭으로 다시 펼쳐지게 한다.
      requestWidth(drag, drag.startWidth);
      return;
    }
    onWidthCommit?.(drag.width);
  };

  // Esc 리스너가 항상 최신 props로 취소하도록 매 렌더의 endDrag를 보관한다.
  const endDragRef = React.useRef(endDrag);
  React.useEffect(() => {
    endDragRef.current = endDrag;
  });

  React.useEffect(() => {
    if (!dragging) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // 편집기의 Esc(모드 해제)까지 실행되지 않도록 캡처 단계에서 끝낸다.
      event.preventDefault();
      event.stopImmediatePropagation();
      endDragRef.current(true);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return (): void => window.removeEventListener('keydown', handleKeyDown, true);
  }, [dragging]);

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0 || dragRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
      startOpen: open,
      open,
      width,
      moved: false,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = event.clientX - drag.startX;
    if (!drag.moved) {
      if (Math.abs(delta) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      onDraggingChange?.(true);
    }
    const next = (drag.startOpen ? drag.startWidth : 0) + delta * direction;
    if (next < collapseWidth) {
      requestOpen(drag, false);
      return;
    }
    requestWidth(drag, clampWidth(next));
    requestOpen(drag, true);
  };

  const commitWidth = (next: number): void => {
    onWidthChange(next);
    onWidthCommit?.(next);
  };

  const handleDoubleClick = (): void => {
    commitWidth(defaultWidth);
    if (!open) onOpenChange(true);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? KEY_STEP_LARGE_PX : KEY_STEP_PX;
    let action: (() => void) | null = null;
    if (event.key === 'Enter') action = (): void => onOpenChange(!open);
    else if (event.key === 'ArrowLeft') action = (): void => commitWidth(clampWidth(width - step * direction));
    else if (event.key === 'ArrowRight') action = (): void => commitWidth(clampWidth(width + step * direction));
    else if (event.key === 'Home') action = (): void => commitWidth(minWidth);
    else if (event.key === 'End') action = (): void => commitWidth(maxWidth);
    if (!action) return;
    // 편집기의 방향키 프레임 이동 단축키(window)로 전달되지 않게 한다.
    event.preventDefault();
    event.stopPropagation();
    if (open || event.key === 'Enter') action();
  };

  return (
    <button
      type="button"
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={maxWidth}
      aria-valuenow={open ? width : 0}
      aria-valuetext={open ? `${width}px` : '접힘'}
      {...aria}
      data-slot="pane-sash"
      data-dragging={dragging || undefined}
      // 포커스를 옮기지 않아 진행 중인 텍스트 편집이 풀리지 않는다.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => endDrag(false)}
      onPointerCancel={() => endDrag(true)}
      onLostPointerCapture={() => endDrag(false)}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        'relative z-10 w-px shrink-0 cursor-col-resize touch-none self-stretch bg-border outline-none select-none',
        // 포인터를 받는 8px 투명 영역 — 반대쪽(캔버스 스크롤바)은 2px만 침범한다.
        'before:absolute before:inset-y-0 before:w-2',
        paneSide === 'right' ? 'before:-left-0.5' : 'before:-right-0.5',
        // 호버·드래그·키보드 포커스 강조선.
        'after:absolute after:inset-y-0 after:left-0 after:w-0.5 after:bg-primary/60 after:opacity-0 after:transition-opacity',
        'hover:after:opacity-100 hover:after:delay-150',
        'focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:after:opacity-100',
        'data-dragging:after:bg-primary data-dragging:after:opacity-100 data-dragging:after:delay-0',
        className,
      )}
    />
  );
};
```

- **배럴:** `packages/ui/src/index.ts`의 `padding-visualizer` 행 다음에 추가한다.

```diff
@@ -34,6 +34,7 @@
 export * from './components/ui/label';
 export * from './components/ui/opacity-input';
 export * from './components/ui/padding-visualizer';
+export * from './components/ui/pane-sash';
 export * from './components/ui/popover';
 export * from './components/ui/radio-group';
 export * from './components/ui/select';
```

- **필수 테스트 — `pane-sash.test.tsx` 전문:**

```tsx
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PaneSash } from '@publix/ui';

/**
 * PaneSash 상호작용 테스트. `packages/ui`에는 DOM 테스트 의존성이 없어 소비 패키지에서 검증한다.
 *
 * @file src/components/pane/pane-sash.test.tsx
 */

beforeAll(() => {
  // jsdom에는 포인터 캡처가 없다.
  Element.prototype.setPointerCapture = (): void => undefined;
});
afterEach(cleanup);

type HarnessProps = {
  paneSide?: 'left' | 'right';
  initialOpen?: boolean;
  onCommit?: (width: number) => void;
  onOpen?: (open: boolean) => void;
};

const Harness = ({ paneSide = 'right', initialOpen = true, onCommit, onOpen }: HarnessProps): React.ReactElement => {
  const [width, setWidth] = React.useState(400);
  const [open, setOpen] = React.useState(initialOpen);
  return (
    <PaneSash
      paneSide={paneSide}
      width={width}
      minWidth={320}
      maxWidth={560}
      defaultWidth={400}
      collapseWidth={200}
      open={open}
      onWidthChange={setWidth}
      {...(onCommit && { onWidthCommit: onCommit })}
      onOpenChange={(next) => { onOpen?.(next); setOpen(next); }}
      aria-label="너비 조절"
    />
  );
};

const sash = (): HTMLElement => screen.getByRole('separator');
const text = (): string | null => sash().getAttribute('aria-valuetext');
const down = (x: number): void => { fireEvent.pointerDown(sash(), { button: 0, pointerId: 1, clientX: x }); };
const move = (x: number): void => { fireEvent.pointerMove(sash(), { pointerId: 1, clientX: x }); };
const up = (): void => { fireEvent.pointerUp(sash(), { pointerId: 1 }); };

describe('PaneSash', () => {
  it('moves by the pointer delta, regardless of where the sash was grabbed', () => {
    render(<Harness />);
    down(1003); move(983);
    expect(text()).toBe('420px');
    move(1053);
    expect(text()).toBe('350px');
  });

  it('inverts the direction for a left pane', () => {
    render(<Harness paneSide="left" />);
    down(400); move(440);
    expect(text()).toBe('440px');
  });

  it('clamps to the limits and commits once on release', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(700); move(500);
    expect(onCommit).not.toHaveBeenCalled();
    up();
    expect(onCommit.mock.calls).toEqual([[560]]);
  });

  it('ignores movement below the drag threshold', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(998); up();
    expect(text()).toBe('400px');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('collapses past the threshold, reopens in the same drag, and requests each change once', () => {
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    down(1000); move(1150);
    expect(text()).toBe('320px');
    move(1201); move(1250);
    expect(text()).toBe('접힘');
    move(1100);
    expect(text()).toBe('320px');
    expect(onOpen.mock.calls).toEqual([[false], [true]]);
  });

  it('keeps the pre-drag width when released collapsed', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(1150); move(1300); up();
    expect(text()).toBe('접힘');
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.keyDown(sash(), { key: 'Enter' });
    expect(text()).toBe('400px');
  });

  it.each([
    ['Escape', (): void => { fireEvent.keyDown(document.body, { key: 'Escape' }); }],
    ['pointercancel', (): void => { fireEvent.pointerCancel(sash(), { pointerId: 1 }); }],
  ])('restores width and open state on %s', (_name, cancel) => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(1300);
    expect(text()).toBe('접힘');
    cancel();
    expect(text()).toBe('400px');
    move(900); up();
    expect(text()).toBe('400px');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('does not leak Escape or arrow keys to the editor window shortcuts', () => {
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    render(<Harness />);
    fireEvent.keyDown(sash(), { key: 'ArrowLeft' });
    down(1000);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    window.removeEventListener('keydown', onWindowKey);
    expect(onWindowKey).not.toHaveBeenCalled();
  });

  it('resets to the default width on double click', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    fireEvent.keyDown(sash(), { key: 'End' });
    fireEvent.doubleClick(sash());
    expect(text()).toBe('400px');
    expect(onCommit).toHaveBeenLastCalledWith(400);
  });

  it('supports arrow, Shift+arrow, Home, End and Enter', () => {
    render(<Harness />);
    fireEvent.keyDown(sash(), { key: 'ArrowLeft' });
    expect(text()).toBe('408px');
    fireEvent.keyDown(sash(), { key: 'ArrowRight', shiftKey: true });
    expect(text()).toBe('376px');
    fireEvent.keyDown(sash(), { key: 'Home' });
    expect(text()).toBe('320px');
    fireEvent.keyDown(sash(), { key: 'End' });
    expect(text()).toBe('560px');
    fireEvent.keyDown(sash(), { key: 'Enter' });
    expect(text()).toBe('접힘');
  });

  it('is a button so the engine Tab capture lets focus leave it', () => {
    render(<Harness />);
    expect(sash()).toBeInstanceOf(HTMLButtonElement);
  });
});
```

- **검증 명령:** `cd packages/ui && pnpm tsc --noEmit` · `cd packages/layout-editor && pnpm vitest run src/components/pane/pane-sash.test.tsx`
- **완료 기준:** [x] 타입 체크 통과 [x] 테스트 12건 통과 [x] 의존성 변경 없음.

#### WU-A2: 폭 상수와 저장 — `lib/sidebar-width.ts`

- **선행 조건:** 없음.
- **대상 파일:** `[NEW]` `packages/layout-editor/src/lib/sidebar-width.ts`.
- **구현 명세 — 전문:**

```ts
/** 사이드바 기본 폭(px). */
export const SIDEBAR_DEFAULT_WIDTH = 400;
/** 사이드바 최소 폭(px). */
export const SIDEBAR_MIN_WIDTH = 320;
/** 사이드바 최대 폭(px). */
export const SIDEBAR_MAX_WIDTH = 560;
/** 드래그 폭이 이 값보다 작아지면 사이드바를 접는다(px). */
export const SIDEBAR_COLLAPSE_WIDTH = 200;

const STORAGE_KEY = 'publix.layout-editor.sidebar-width';

/**
 * 이 브라우저에 저장된 사이드바 폭을 읽는다.
 *
 * 폭은 문서가 아니라 작업자 화면에 속하는 값이라 `EditorMetadata`에 넣지 않는다.
 *
 * @returns 허용 범위로 보정한 폭(px). 저장값이 없거나 읽을 수 없으면 기본 폭
 * @throws 없음 — 저장소 접근이 차단되면 기본 폭을 반환한다
 * @example
 * ```ts
 * const [width, setWidth] = React.useState(readSidebarWidth);
 * ```
 */
export const readSidebarWidth = (): number => {
  try {
    const stored = Number.parseInt(window.localStorage.getItem(STORAGE_KEY) ?? '', 10);
    if (Number.isNaN(stored)) return SIDEBAR_DEFAULT_WIDTH;
    return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, stored));
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
};

/**
 * 사이드바 폭을 이 브라우저에 저장한다.
 *
 * @param width - 확정된 폭(px)
 * @returns 없음
 * @throws 없음 — 저장소 접근이 차단되면 현재 화면에서만 폭이 유지된다
 * @example
 * ```ts
 * writeSidebarWidth(440);
 * ```
 */
export const writeSidebarWidth = (width: number): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    // 저장소가 차단된 환경: 폭 기억은 편의 기능이므로 편집을 막지 않는다.
  }
};
```

- **필수 테스트:** WU-B3의 `editor-sidebar.test.tsx`가 저장·복원, 범위 밖 값 보정, 저장소 차단을 검증한다.
- **완료 기준:** [x] 타입 체크 통과.

### Phase B — 사이드바 적용

#### WU-B1: 패널 아이콘 등록

- **선행 조건:** 없음.
- **배경:** `PanelRegistration.icon`은 이미 계약에 있으나 등록된 패널 중 값을 가진 것이 없다. 레일이 이 필드를 처음으로 사용한다. 아이콘이 없는 패널은 라벨 첫 글자로 표시된다.
- **구현 명세 — `panel-registry.ts`:**

```diff
@@ -1,5 +1,6 @@
 import * as React from 'react';
 import type { DocumentData } from 'layout-element/react';
+import { BookOpen, ClipboardCheck, Files, Layers, Link2, ListTree, SlidersHorizontal, Type } from 'lucide-react';
 import { BookPane, CrossReferencesPane, IndexPane } from '../pane';
 
 /** 등록 패널이 받는 범용 props — 컨텍스트(EditManager/Units/Features 및 호스트 컨텍스트)는 Provider로 공급된다. */
@@ -37,12 +38,12 @@
  * props(pagePane/frameTreePane/preflightPane)로 해당 패널을 렌더한다(내부 계약).
  */
 export const BUILTIN_PANELS: readonly PanelRegistration[] = [
-  { key: 'page', label: '페이지', component: builtinPassThroughMarker },
-  { key: 'frame', label: '프레임', component: builtinPassThroughMarker },
-  { key: 'frame-props', label: '속성', component: builtinPassThroughMarker },
-  { key: 'style', label: '스타일', component: builtinPassThroughMarker },
-  { key: 'preflight', label: '검수', component: builtinPassThroughMarker },
-  { key: 'index', label: '색인', component: IndexPane },
-  { key: 'cross-references', label: '상호 참조', component: CrossReferencesPane },
-  { key: 'book', label: '북', component: BookPane },
+  { key: 'page', label: '페이지', icon: Files, component: builtinPassThroughMarker },
+  { key: 'frame', label: '프레임', icon: Layers, component: builtinPassThroughMarker },
+  { key: 'frame-props', label: '속성', icon: SlidersHorizontal, component: builtinPassThroughMarker },
+  { key: 'style', label: '스타일', icon: Type, component: builtinPassThroughMarker },
+  { key: 'preflight', label: '검수', icon: ClipboardCheck, component: builtinPassThroughMarker },
+  { key: 'index', label: '색인', icon: ListTree, component: IndexPane },
+  { key: 'cross-references', label: '상호 참조', icon: Link2, component: CrossReferencesPane },
+  { key: 'book', label: '북', icon: BookOpen, component: BookPane },
 ];
```

- **`apps/cts/layout/.../panel-registrations.ts`:**

```diff
@@ -6,6 +6,7 @@
   type LayoutEditorRole,
   type SavePatternRequest,
 } from '@publix/layout-editor';
+import { Image as ImageIcon, LayoutTemplate, Megaphone, Newspaper } from 'lucide-react';
 import { ArticlePane } from './article-pane';
 import { ImagePane } from './image-pane';
 import { AdPane } from './ad-pane';
@@ -13,10 +14,10 @@
 
 /** 호스트(desk 도메인) 패널 등록 — 기사/화상/패턴/광고. */
 export const HOST_PANELS: readonly PanelRegistration[] = [
-  { key: 'article', label: '기사', component: ArticlePane },
-  { key: 'image', label: '화상', component: ImagePane },
-  { key: 'pattern', label: '패턴', component: PagePatternPane },
-  { key: 'ad', label: '광고', component: AdPane },
+  { key: 'article', label: '기사', icon: Newspaper, component: ArticlePane },
+  { key: 'image', label: '화상', icon: ImageIcon, component: ImagePane },
+  { key: 'pattern', label: '패턴', icon: LayoutTemplate, component: PagePatternPane },
+  { key: 'ad', label: '광고', icon: Megaphone, component: AdPane },
 ];
 
 /**
```

- **`apps/dtp/layout/.../panel-registrations.ts`:**

```diff
@@ -3,6 +3,7 @@
   type LayoutEditorRole,
   type PanelRegistration,
 } from '@publix/layout-editor';
+import { Image as ImageIcon, Newspaper } from 'lucide-react';
 import { ArticlePane } from './article-pane';
 import { AssetPane } from './image-pane';
 
@@ -12,8 +13,8 @@
  * 신문(CTS)의 패턴/광고가 없고, DTP 프로파일에는 북 패널이 내장되어 있다.
  */
 export const HOST_PANELS: readonly PanelRegistration[] = [
-  { key: 'article', label: '기사', component: ArticlePane },
-  { key: 'image', label: '화상', component: AssetPane },
+  { key: 'article', label: '기사', icon: Newspaper, component: ArticlePane },
+  { key: 'image', label: '화상', icon: ImageIcon, component: AssetPane },
 ];
 
 /**
```

- **필수 테스트 — `panel-registry.test.ts`에 추가** (기존 단언은 그대로 둔다):

```ts
  it('gives every built-in panel an icon for the collapsed rail', () => {
    expect(BUILTIN_PANELS.filter((panel) => panel.icon === undefined).map((panel) => panel.key)).toEqual([]);
  });
```

- **완료 기준:** [x] 세 패키지 타입 체크 통과 [ ] 레일에서 아이콘끼리 구별되는지 눈으로 확인 — 미검증(브라우저 확인 미실시, §6.3).

#### WU-B2: 아이콘 레일 — `sidebar-rail.tsx`

- **선행 조건:** WU-B1.
- **대상 파일:** `[NEW]` `packages/layout-editor/src/components/pane/sidebar-rail.tsx`.
- **규격:** 좌측 툴 레일(DESIGNS §6.2: `w-11`, 버튼 `size-8`, 아이콘 `size-4`, 활성 `bg-primary/15 text-primary`)과 같다. 헤더는 탭 바 높이 `h-8`에 맞춘다. 펼치기 버튼은 패널 아이콘 버튼 규격(`size-6`/`size-3.5`)이다.
- **구현 명세 — 전문:**

```tsx
import * as React from 'react';
import { Button, cn, Kbd, KbdGroup, Tooltip, TooltipContent, TooltipTrigger } from '@publix/ui';
import { ChevronsLeft } from 'lucide-react';
import type { PanelRegistration } from '../panel/panel-registry';

/** {@link SidebarRail}의 props. */
export type SidebarRailProps = {
  /** 레일에 표시할 패널 (사이드바 탭과 같은 목록·순서). */
  panels: readonly PanelRegistration[];
  /** 마지막으로 활성이던 패널 키. */
  activeKey: string;
  /** 펼치기 버튼 ref — 접은 직후 포커스를 옮기는 데 쓴다. */
  expandButtonRef: React.Ref<HTMLButtonElement>;
  /** 마지막 패널 그대로 사이드바를 펼친다. */
  onExpand: () => void;
  /** 지정한 패널로 사이드바를 펼친다. */
  onSelect: (key: string) => void;
};

/**
 * 접힌 사이드바를 대신하는 아이콘 레일.
 *
 * @param props - {@link SidebarRailProps}
 * @returns 레일 요소
 * @throws 없음
 * @example
 * ```tsx
 * <SidebarRail panels={panels} activeKey="page" expandButtonRef={ref} onExpand={open} onSelect={openPanel} />
 * ```
 */
export const SidebarRail = ({
  panels,
  activeKey,
  expandButtonRef,
  onExpand,
  onSelect,
}: SidebarRailProps): React.ReactElement => (
  <nav aria-label="사이드바 패널" className="flex w-11 shrink-0 flex-col items-center bg-card">
    <div className="flex h-8 w-full shrink-0 items-center justify-center border-b">
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              ref={expandButtonRef}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onExpand}
              className="size-6"
              aria-label="사이드바 펼치기"
            >
              <ChevronsLeft className="size-3.5" />
            </Button>
          )}
        />
        <TooltipContent side="left">
          사이드바 펼치기
          <KbdGroup><Kbd>Ctrl</Kbd><Kbd>\</Kbd></KbdGroup>
        </TooltipContent>
      </Tooltip>
    </div>
    <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-2">
      {panels.map(({ key, label, icon: Icon }) => (
        <Tooltip key={key}>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onSelect(key)}
                className={cn('size-8 shrink-0', key === activeKey && 'bg-primary/15 text-primary')}
                aria-label={`${label} 패널 열기`}
              >
                {Icon ? <Icon className="size-4" /> : <span aria-hidden="true">{label.slice(0, 1)}</span>}
              </Button>
            )}
          />
          <TooltipContent side="left">{label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  </nav>
);
```

#### WU-B3: `EditorSidebar` 재구성

- **선행 조건:** WU-A1·A2·B2, `sidebar-resizer.tsx` 삭제 승인.
- **구현 명세 — `editor-sidebar.tsx`:**

```diff
@@ -1,27 +1,39 @@
 import * as React from 'react';
 import {
+  Button,
   DropdownMenu,
   DropdownMenuContent,
   DropdownMenuItem,
   DropdownMenuTrigger,
+  Kbd,
+  KbdGroup,
+  PaneSash,
   Tabs,
   TabsContent,
   TabsList,
   TabsTrigger,
+  Tooltip,
+  TooltipContent,
+  TooltipTrigger,
 } from '@publix/ui';
-import { MoreHorizontal } from 'lucide-react';
+import { ChevronsRight, MoreHorizontal } from 'lucide-react';
 import { PagePane, type PagePaneProps } from './page-pane';
 import { FrameTreePane, type FrameTreeHostProps } from './frame-tree-pane';
 import { FrameStyleInspectorPane, type FrameStyleInspectorPaneProps } from './frame-style-inspector-pane';
 import { PreflightPane, type PreflightHostProps } from './preflight-pane';
 import { TextStyleInspectorPane, type TextStyleInspectorPaneProps } from './text-style-inspector-pane';
 import type { DocumentData } from 'layout-element/react';
-import {
-  SidebarResizer,
-  SIDEBAR_TRANSITION_MS,
-} from './sidebar-resizer';
+import { SidebarRail } from './sidebar-rail';
 import type { PanelRegistration, PanelSlotProps } from '../panel/panel-registry';
 import { useEditorFeatures } from '../features/features-context';
+import {
+  readSidebarWidth,
+  SIDEBAR_COLLAPSE_WIDTH,
+  SIDEBAR_DEFAULT_WIDTH,
+  SIDEBAR_MAX_WIDTH,
+  SIDEBAR_MIN_WIDTH,
+  writeSidebarWidth,
+} from '../../lib/sidebar-width';
 
 /**
  * {@link EditorSidebar}의 ref를 통해 외부에서 읽을 수 있는 메서드.
@@ -42,13 +54,8 @@
   pageData?: DocumentData;
   /** Whether the sidebar is currently open. Controlled by the parent. */
   open: boolean;
-  /** Called when the user requests to toggle the sidebar open/close state. */
-  onToggle: () => void;
-  /**
-   * Ref to the layout-editor root element. Used to compute the available width
-   * during a resize drag (`rootRect.right - clientX`).
-   */
-  rootRef: React.RefObject<HTMLElement | null>;
+  /** Called with the requested open state (sash, collapse button, icon rail). */
+  onOpenChange: (open: boolean) => void;
   /** 페이지 패널에 전달할 포커스 상태와 핸들러. */
   pagePane?: PagePaneProps;
   /** 프레임 패널에 전달할 포커스 상태·편집 모드·삭제 핸들러. */
@@ -63,17 +70,15 @@
   initialActiveTab?: string;
 };
 
-const SIDEBAR_DEFAULT_WIDTH = 400;
-const SIDEBAR_MIN_WIDTH = 320;
-const SIDEBAR_MAX_WIDTH = 560;
+/** Sidebar open/close animation duration (ms). */
+const SIDEBAR_TRANSITION_MS = 200;
 const TAB_OVERFLOW_TRIGGER_WIDTH = 28;
 
 const EditorSidebar = React.forwardRef<EditorSidebarHandle, EditorSidebarProps>(function EditorSidebar({
   panels,
   pageData,
   open,
-  onToggle,
-  rootRef,
+  onOpenChange,
   pagePane,
   frameTreePane,
   frameInspectorPane,
@@ -81,8 +86,9 @@
   styleInspectorPane,
   initialActiveTab,
 }, sidebarRef): React.ReactElement {
-  const [sidebarWidth, setSidebarWidth] =
-    React.useState<number>(SIDEBAR_DEFAULT_WIDTH);
+  const [sidebarWidth, setSidebarWidth] = React.useState<number>(readSidebarWidth);
+  const [sashDragging, setSashDragging] = React.useState<boolean>(false);
+  const contentId = React.useId();
   const [sidebarAnimating, setSidebarAnimating] =
     React.useState<boolean>(false);
   const prevOpen = React.useRef<boolean>(open);
@@ -103,21 +109,20 @@
     };
   }, [sidebarAnimating]);
 
-  const handleResizeStart = React.useCallback((): void => {
-    setSidebarAnimating(false);
-  }, []);
-
-  const handleResize = React.useCallback((clientX: number): void => {
-    const root = rootRef.current;
-    if (!root) return;
-    const rootRect = root.getBoundingClientRect();
-    const next = rootRect.right - clientX;
-    const clamped = Math.max(
-      SIDEBAR_MIN_WIDTH,
-      Math.min(SIDEBAR_MAX_WIDTH, next),
-    );
-    setSidebarWidth(clamped);
-  }, [rootRef]);
+  // 접기·펼치기 버튼은 누르는 순간 사라지므로 포커스를 반대쪽 버튼으로 옮긴다.
+  const collapseButtonRef = React.useRef<HTMLButtonElement | null>(null);
+  const expandButtonRef = React.useRef<HTMLButtonElement | null>(null);
+  const moveFocusRef = React.useRef<boolean>(false);
+  React.useEffect(() => {
+    if (!moveFocusRef.current) return;
+    moveFocusRef.current = false;
+    (open ? collapseButtonRef : expandButtonRef).current?.focus();
+  }, [open]);
+
+  const handleButtonOpenChange = (next: boolean): void => {
+    moveFocusRef.current = true;
+    onOpenChange(next);
+  };
 
   const features = useEditorFeatures();
   const visiblePanels = React.useMemo(
@@ -242,82 +247,126 @@
 
   return (
     <>
-      <SidebarResizer
+      <PaneSash
+        paneSide="right"
+        width={sidebarWidth}
+        minWidth={SIDEBAR_MIN_WIDTH}
+        maxWidth={SIDEBAR_MAX_WIDTH}
+        defaultWidth={SIDEBAR_DEFAULT_WIDTH}
+        collapseWidth={SIDEBAR_COLLAPSE_WIDTH}
         open={open}
-        onResizeStart={handleResizeStart}
-        onResize={handleResize}
-        onToggle={onToggle}
+        onWidthChange={setSidebarWidth}
+        onWidthCommit={writeSidebarWidth}
+        onOpenChange={onOpenChange}
+        onDraggingChange={setSashDragging}
+        aria-label="사이드바 너비 조절"
+        aria-controls={contentId}
       />
+      {!open && (
+        <SidebarRail
+          panels={visiblePanels}
+          activeKey={activeTab}
+          expandButtonRef={expandButtonRef}
+          onExpand={() => handleButtonOpenChange(true)}
+          onSelect={(key) => {
+            setActiveTab(key);
+            handleButtonOpenChange(true);
+          }}
+        />
+      )}
       <div
+        id={contentId}
+        inert={!open}
         style={{
           width: open ? `${sidebarWidth}px` : '0px',
-          transition: sidebarAnimating
+          transition: sidebarAnimating && !sashDragging
             ? `width ${SIDEBAR_TRANSITION_MS}ms ease`
             : 'none',
         }}
         className="flex h-full shrink-0 flex-col overflow-hidden bg-background"
       >
         <Tabs value={activeTab} onValueChange={setActiveTab} className="flex h-full flex-col gap-0 bg-muted/60">
-          <div
-            ref={tabBarRef}
-            className="relative flex h-8 w-full shrink-0 items-stretch overflow-hidden border-b border-b-border bg-muted dark:bg-background/70"
-          >
-            {/* 너비 측정용 숨김 탭 목록 */}
-            <div
-              ref={tabMeasureRef}
-              aria-hidden="true"
-              className="pointer-events-none invisible absolute top-0 left-0 flex h-8 whitespace-nowrap"
-            >
-              {visiblePanels.map((panel) => (
-                <span
-                  key={panel.key}
-                  className="inline-flex max-w-28 items-center px-2.5 text-xs font-medium"
-                >
-                  {panel.label}
-                </span>
-              ))}
+          <div className="flex h-8 w-full shrink-0 items-stretch border-b border-b-border bg-muted dark:bg-background/70">
+            <div ref={tabBarRef} className="relative flex min-w-0 flex-1 items-stretch overflow-hidden">
+              {/* 너비 측정용 숨김 탭 목록 */}
+              <div
+                ref={tabMeasureRef}
+                aria-hidden="true"
+                className="pointer-events-none invisible absolute top-0 left-0 flex h-8 whitespace-nowrap"
+              >
+                {visiblePanels.map((panel) => (
+                  <span
+                    key={panel.key}
+                    className="inline-flex max-w-28 items-center px-2.5 text-xs font-medium"
+                  >
+                    {panel.label}
+                  </span>
+                ))}
+              </div>
+
+              <TabsList variant="line" className="h-full! w-fit min-w-0 justify-start gap-0 overflow-hidden rounded-none border-b-0 bg-transparent p-0">
+                {shownPanels.map((panel) => (
+                  <TabsTrigger
+                    key={panel.key}
+                    value={panel.key}
+                    className="h-full flex-none max-w-28 rounded-none border-0 border-r border-r-border/40 px-2.5 py-0 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground data-active:bg-background! data-active:font-semibold data-active:text-foreground data-active:after:opacity-100 dark:data-active:bg-muted/80!"
+                  >
+                    {panel.label}
+                  </TabsTrigger>
+                ))}
+              </TabsList>
+
+              {overflowPanels.length > 0 && (
+                <DropdownMenu>
+                  <DropdownMenuTrigger
+                    render={
+                      <button
+                        type="button"
+                        aria-label="더 많은 패널 탭"
+                        className="flex h-full w-7 shrink-0 cursor-pointer items-center justify-center border-r border-r-border/40 text-xs text-muted-foreground hover:bg-muted/40 hover:text-foreground focus-visible:outline-none"
+                      />
+                    }
+                  >
+                    <MoreHorizontal className="size-3.5" />
+                  </DropdownMenuTrigger>
+                  <DropdownMenuContent align="start" sideOffset={2} className="min-w-28">
+                    {overflowPanels.map((panel) => (
+                      <DropdownMenuItem
+                        key={panel.key}
+                        onClick={() => setActiveTab(panel.key)}
+                        className={panel.key === activeTab ? 'font-semibold text-primary' : undefined}
+                      >
+                        {panel.label}
+                      </DropdownMenuItem>
+                    ))}
+                  </DropdownMenuContent>
+                </DropdownMenu>
+              )}
             </div>
-
-            <TabsList variant="line" className="h-full! w-fit min-w-0 justify-start gap-0 overflow-hidden rounded-none border-b-0 bg-transparent p-0">
-              {shownPanels.map((panel) => (
-                <TabsTrigger
-                  key={panel.key}
-                  value={panel.key}
-                  className="h-full flex-none max-w-28 rounded-none border-0 border-r border-r-border/40 px-2.5 py-0 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground data-active:bg-background! data-active:font-semibold data-active:text-foreground data-active:after:opacity-100 dark:data-active:bg-muted/80!"
-                >
-                  {panel.label}
-                </TabsTrigger>
-              ))}
-            </TabsList>
-
-            {overflowPanels.length > 0 && (
-              <DropdownMenu>
-                <DropdownMenuTrigger
-                  render={
-                    <button
-                      type="button"
-                      aria-label="더 많은 패널 탭"
-                      className="flex h-full w-7 shrink-0 cursor-pointer items-center justify-center border-r border-r-border/40 text-xs text-muted-foreground hover:bg-muted/40 hover:text-foreground focus-visible:outline-none"
-                    />
-                  }
-                >
-                  <MoreHorizontal className="size-3.5" />
-                </DropdownMenuTrigger>
-                <DropdownMenuContent align="start" sideOffset={2} className="min-w-28">
-                  {overflowPanels.map((panel) => (
-                    <DropdownMenuItem
-                      key={panel.key}
-                      onClick={() => setActiveTab(panel.key)}
-                      className={panel.key === activeTab ? 'font-semibold text-primary' : undefined}
-                    >
-                      {panel.label}
-                    </DropdownMenuItem>
-                  ))}
-                </DropdownMenuContent>
-              </DropdownMenu>
-            )}
+            <Tooltip>
+              <TooltipTrigger
+                render={(props) => (
+                  <Button
+                    {...props}
+                    ref={collapseButtonRef}
+                    type="button"
+                    variant="ghost"
+                    size="icon"
+                    onClick={() => handleButtonOpenChange(false)}
+                    className="mx-1 size-6 shrink-0 self-center"
+                    aria-label="사이드바 접기"
+                  >
+                    <ChevronsRight className="size-3.5" />
+                  </Button>
+                )}
+              />
+              <TooltipContent side="bottom" align="end">
+                사이드바 접기
+                <KbdGroup><Kbd>Ctrl</Kbd><Kbd>\</Kbd></KbdGroup>
+              </TooltipContent>
+            </Tooltip>
           </div>
-          <div className="flex-1 min-h-0 overflow-hidden border-l">
+          <div className="flex-1 min-h-0 overflow-hidden">
             {visiblePanels.map((panel) => {
               const slotProps: PanelSlotProps = {
                 ...(pageData !== undefined && { pageData }),
```

- **`pane/index.ts`:**

```diff
@@ -5,7 +5,7 @@
 export * from './page-pane';
 export * from './place-gun-panel';
 export * from './preflight-pane';
-export * from './sidebar-resizer';
+export * from './sidebar-rail';
 export * from './text-style-inspector-pane';
 export * from './cross-references-pane';
 export * from './index-pane';
```

- **`sidebar-resizer.tsx`를 삭제한다.**
- **`layout-editor.tsx`** — `onToggleSidebar` 행은 훅 옵션이 생기는 WU-B4에서 적용한다(먼저 넣으면 타입 오류):

```diff
@@ -746,6 +746,9 @@
     initialEditorMetadata?.sidebarOpen ?? (role !== 'header' && role !== 'template'),
   );
   const sidebarRef = React.useRef<EditorSidebarHandle>(null);
+  const handleSidebarToggle = React.useCallback((): void => {
+    setSidebarOpen((prev) => !prev);
+  }, []);
   const rootRef = React.useRef<HTMLDivElement>(null);
 
   const [toolbarMode, setToolbarMode] = React.useState<ToolbarMode>(
@@ -2798,6 +2801,7 @@
     onTogglePreviewMode: handleTogglePreviewMode,
     onOpenFindReplace: findReplaceEnabled ? findReplace.openFindReplace : undefined,
     onQuickAddPage: handleQuickAddShortcut,
+    onToggleSidebar: handleSidebarToggle,
   });
 
   React.useEffect(() => {
@@ -3817,10 +3821,6 @@
     );
   }, [selectedLayouts]);
 
-  const handleSidebarToggle = React.useCallback((): void => {
-    setSidebarOpen((prev) => !prev);
-  }, []);
-
   /**
    * LayoutDocumentElement ref callback.
    *
@@ -4495,8 +4495,7 @@
                 <EditorSidebar
                   ref={sidebarRef}
                   open={sidebarOpen}
-                  onToggle={handleSidebarToggle}
-                  rootRef={rootRef}
+                  onOpenChange={setSidebarOpen}
                   panels={panels ?? BUILTIN_PANELS}
                   pageData={pageData}
                   initialActiveTab={initialEditorMetadata?.sidebarTab ?? defaultSidebarTab}
```

- **유의점:**
  - 본문의 `border-l`은 제거한다. 경계선과 겹쳐 2px로 보인다.
  - 넘침 계산은 `tabBarRef`의 폭을 기준으로 한다. 접기 버튼은 그 바깥에 두므로 `computeOverflow`는 수정할 필요가 없다.
  - `handleSidebarToggle`은 단축키 훅 호출보다 앞에 있어야 해서 상태 선언 옆으로 옮긴다.
- **필수 테스트 — `editor-sidebar.test.tsx` 전문:**

```tsx
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PanelRegistration } from '../panel/panel-registry';
import { EditorSidebar } from './editor-sidebar';

const STORAGE_KEY = 'publix.layout-editor.sidebar-width';

const PANELS: readonly PanelRegistration[] = [
  { key: 'alpha', label: '알파', component: () => <p>알파 본문</p> },
  { key: 'beta', label: '베타', component: () => <p>베타 본문</p> },
];

const Harness = ({ initialOpen = true }: { initialOpen?: boolean }): React.ReactElement => {
  const [open, setOpen] = React.useState(initialOpen);
  return <EditorSidebar panels={PANELS} open={open} onOpenChange={setOpen} />;
};

const content = (): HTMLElement => {
  const id = screen.getByRole('separator').getAttribute('aria-controls');
  const element = id === null ? null : document.getElementById(id);
  if (!element) throw new Error('aria-controls 대상이 없다');
  return element;
};

/** 테스트 환경의 Node는 `localStorage`를 제공하지 않으므로 메모리 저장소를 주입한다. */
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string): string | null => store.get(key) ?? null,
    setItem: (key: string, value: string): void => { store.set(key, value); },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('EditorSidebar', () => {
  it('replaces the content with the icon rail when collapsed, moving focus', () => {
    render(<Harness />);
    expect(screen.queryByRole('navigation', { name: '사이드바 패널' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '사이드바 접기' }));
    expect(content().style.width).toBe('0px');
    expect(content().hasAttribute('inert')).toBe(true);
    const expand = screen.getByRole('button', { name: '사이드바 펼치기' });
    expect(document.activeElement).toBe(expand);
    fireEvent.click(expand);
    expect(content().style.width).toBe('400px');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '사이드바 접기' }));
  });

  it('opens the chosen panel from the rail', () => {
    render(<Harness initialOpen={false} />);
    fireEvent.click(screen.getByRole('button', { name: '베타 패널 열기' }));
    expect(content().hasAttribute('inert')).toBe(false);
    expect(screen.getByText('베타 본문')).toBeTruthy();
    expect(screen.queryByText('알파 본문')).toBeNull();
  });

  it('stores the committed width and restores it on the next mount', () => {
    const { unmount } = render(<Harness />);
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowLeft' });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('408');
    unmount();
    render(<Harness />);
    expect(content().style.width).toBe('408px');
  });

  it.each([['9999', '560px'], ['1', '320px'], ['abc', '400px']])('sanitizes stored width %s to %s', (stored, expected) => {
    window.localStorage.setItem(STORAGE_KEY, stored);
    render(<Harness />);
    expect(content().style.width).toBe(expected);
  });

  it('still renders when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: (): never => { throw new Error('blocked'); },
      setItem: (): never => { throw new Error('blocked'); },
    });
    render(<Harness />);
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowLeft' });
    expect(content().style.width).toBe('408px');
  });
});
```

- **검증 명령:** `cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run src/components/pane`
- **완료 기준:** [x] 테스트 7건 통과 [x] `SidebarResizer` 참조 0건. (`sidebar-resizer.tsx` 삭제 및 공개 export 제거 — 사용자 구현 지시로 승인)

#### WU-B4: 단축키 `Ctrl/Cmd+\`

- **선행 조건:** WU-B3.
- **구현 명세 — `use-editor-keyboard.ts`:**

```diff
@@ -52,6 +52,8 @@
   onOpenFindReplace?: () => void;
   /** 퀵 페이지 추가 핸들러 (Shift+Ctrl/Cmd+P). 미지정 시 단축키 비활성. */
   onQuickAddPage?: () => void;
+  /** 우측 사이드바 접기/펼치기 토글 핸들러 (Ctrl/Cmd+\\). 뷰어에서는 비활성. */
+  onToggleSidebar?: () => void;
 };
 
 /**
@@ -114,6 +116,7 @@
   onTogglePreviewMode,
   onOpenFindReplace,
   onQuickAddPage,
+  onToggleSidebar,
 }: UseEditorKeyboardOptions): void => {
   const features = useEditorFeatures();
   React.useEffect(() => {
@@ -130,6 +133,17 @@
           return;
         }
       }
+      // 사이드바 토글 — 패널 입력 필드에 포커스가 있어도 동작해야 하므로 입력 가드 이전에 처리한다.
+      // 한글 자판은 같은 물리 키가 '₩'로 들어올 수 있어 code도 함께 본다.
+      if (
+        (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
+        (e.key === '\\' || e.code === 'Backslash') &&
+        !isViewer && onToggleSidebar
+      ) {
+        e.preventDefault();
+        if (!e.repeat) onToggleSidebar();
+        return;
+      }
       // 퀵 페이지 추가(Shift+Ctrl/Cmd+P) — 뷰어·입력 포커스·본문/각주 편집·pages 게이트 OFF에서 무시한다.
       if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
         const manager = editManagerRef.current;
@@ -423,6 +437,7 @@
     onTogglePreviewMode,
     onOpenFindReplace,
     onQuickAddPage,
+    onToggleSidebar,
     features.pages,
   ]);
 };
```

- **`editor-shortcut-data.ts`:**

```diff
@@ -55,6 +55,7 @@
       { keys: ['Ctrl', '+', 'G'], action: '선택한 프레임 묶기' },
       { keys: ['Ctrl', '+', 'Shift', '+', 'G'], action: '선택한 묶음 풀기' },
       { keys: ['Ctrl', '+', 'Alt', '+', 'R'], action: '눈금자 표시 토글' },
+      { keys: ['Ctrl', '+', '\\'], action: '우측 사이드바 접기/펼치기' },
       { keys: ['W'], action: '미리보기 모드 토글 (안내선·눈금자·스레드 연결선 일괄 숨김/복원)' },
       { keys: ['Tab'], action: '다음 요소로 이동. 레이아웃/일반 모드: 다음 프레임 단일 선택, 텍스트 편집 모드: 다음 단락 포커스 (순환)' },
       { keys: ['Shift', '+', 'Tab'], action: '이전 요소로 이동. 레이아웃/일반 모드: 이전 프레임 단일 선택, 텍스트 편집 모드: 이전 단락 포커스 (순환). 표 밖 단락 편집 중: 좌우 밀기 탭 삽입' },
```

- **필수 테스트 — `use-editor-keyboard.sidebar.test.ts` 전문:**

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useEditorKeyboard } from './use-editor-keyboard';

type Options = Parameters<typeof useEditorKeyboard>[0];

const makeOptions = (overrides: Partial<Options>): Options => ({
  editManagerRef: { current: null },
  selectedLayoutsRef: { current: [] },
  setToolbarMode: vi.fn(),
  setCtrlPressed: vi.fn(),
  displayZoomPercentRef: { current: 100 },
  setCustomZoom: vi.fn(),
  setZoomMode: vi.fn(),
  handleCopy: vi.fn(),
  handleCut: vi.fn(),
  handlePaste: vi.fn(),
  handleZIndexOrderChange: vi.fn(),
  setDeleteConfirmOpen: vi.fn(),
  deleteConfirmOpen: false,
  ...overrides,
});

const press = (init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

afterEach(cleanup);

describe('useEditorKeyboard — sidebar toggle (Ctrl+\\)', () => {
  it('toggles on Ctrl or Cmd, and on the Korean layout key', () => {
    const onToggleSidebar = vi.fn();
    renderHook(() => useEditorKeyboard(makeOptions({ onToggleSidebar })));
    expect(press({ key: '\\', ctrlKey: true }).defaultPrevented).toBe(true);
    press({ key: '\\', metaKey: true });
    press({ key: '₩', code: 'Backslash', ctrlKey: true });
    expect(onToggleSidebar).toHaveBeenCalledTimes(3);
  });

  it('works while a panel input has focus', () => {
    const onToggleSidebar = vi.fn();
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    renderHook(() => useEditorKeyboard(makeOptions({ onToggleSidebar })));
    press({ key: '\\', ctrlKey: true }, input);
    input.remove();
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
  });

  it('ignores other modifiers, key repeat, and viewer mode', () => {
    const onToggleSidebar = vi.fn();
    const { rerender } = renderHook(
      ({ isViewer }) => useEditorKeyboard(makeOptions({ onToggleSidebar, isViewer })),
      { initialProps: { isViewer: false } },
    );
    press({ key: '\\' });
    press({ key: '\\', ctrlKey: true, altKey: true });
    press({ key: '|', code: 'Backslash', ctrlKey: true, shiftKey: true });
    press({ key: '\\', ctrlKey: true, repeat: true });
    rerender({ isViewer: true });
    press({ key: '\\', ctrlKey: true });
    expect(onToggleSidebar).not.toHaveBeenCalled();
  });
});
```

- **완료 기준:** [x] 테스트 3건 통과 [x] 단축키 도움말에 항목 표시.

### Phase C — 문서와 최종 검증

#### WU-C1: 문서 갱신

- **선행 조건:** WU-B4.

| 파일 | 변경 |
| --- | --- |
| `DESIGNS.md` §6.2 표 (`줌 바` 행 다음) | ``\| 사이드바 경계선 \| `PaneSash`: 표시 1px `bg-border`, 포인터 영역 8px, 호버 2px `primary/60`(지연 150ms), 드래그 2px `primary` \|`` 및 ``\| 접힌 사이드바 레일 \| `w-11 bg-card`, 헤더 `h-8`, 버튼 `size-8` + 아이콘 `size-4`, 활성 `bg-primary/15 text-primary` \|`` 2행 추가 |
| `packages/layout-editor/docs/PANEL_REGISTRY.md` §3 | 탭 목록 항목을 "탭은 `key`·`label`, 접힌 레일은 `icon`(없으면 라벨 첫 글자)"으로 정정한다. 현재 문서는 탭이 `icon`을 렌더한다고 적었으나 코드는 그렇지 않다. "접힘" 항목을 추가해 레일, `inert` 마운트 유지, 폭의 `localStorage` 저장(키 `publix.layout-editor.sidebar-width`)을 설명한다. |
| `packages/layout-editor/AGENTS.md` STRUCTURE | `pane/` 목록의 `sidebar-resizer` → `sidebar-rail` |
| `docs/editor-manual.md` §2(106행) | "리사이저(토글 버튼 포함)" → "너비 조절 경계선" |
| `docs/editor-manual.md` §7.11(1196행) | §2.2 표를 사용자용 문장으로 옮긴다. `images/07-06-sidebar-toggle.png`는 새 화면으로 교체한다(수동 캡처). |
| `docs/editor-manual.md` 685행·§16.1 | 685행의 "사이드바 리사이저" 표현을 고치고, 단축키 표에 ``\| `Ctrl` + `\` \| 우측 사이드바 접기/펼치기 \|`` 추가 |

- **완료 기준:** [x] 위 항목 반영 [x] `rg "리사이저|sidebar-resizer|SidebarResizer"` 결과에 옛 설명이 남지 않음(`docs/plan` 제외). — `sidebar-resizer`·`SidebarResizer` 0건. `리사이저`는 사이드바와 무관한 기사 패널 목록/미리보기 분할 리사이저(매뉴얼 1311·1387·1390·1392행)에만 남음. 잔존 `sidebar-resizer` 표기 제거를 위해 `ARCHITECTURE.md`·`PANEL_REGISTRY.md` §1도 함께 갱신(§11.2).

#### WU-C2: 최종 게이트

- **선행 조건:** 전 WU.
- 아래 명령은 서로 독립이므로 동시에 실행해도 된다.

```bash
cd packages/ui && pnpm tsc --noEmit
cd packages/layout-editor && pnpm tsc --noEmit && pnpm test
cd apps/cts/layout && pnpm tsc --noEmit && pnpm vitest run
cd apps/dtp/layout && pnpm tsc --noEmit && pnpm vitest run
```

- `packages/ui`를 쓰는 다른 앱(`apps/cts/system`, `apps/dtp/system`)과 `packages/dtp/ui`도 `pnpm tsc --noEmit`을 통과해야 한다.

### Phase D — 분할 바 통일 (별도 승인, 이번 범위 아님)

`PanelResizer`(4px, 송출 관리 3개 화면)와 `SplitPaneBar`(6px, CTS 패널 4곳·문자 스타일 관리 1곳)를 `PaneSash`와 같은 모양으로 맞추는 작업이다. 다른 화면의 모양이 바뀌므로 A~C를 써 본 뒤 결정한다.

- **방향:** 공개 props는 유지하고 표시선·포인터 영역·호버 표현만 공용 클래스로 추출한다. `SplitPaneBar`는 가로·세로 방향이 모두 필요하다.
- **함께 다룰 의심 결함:** `PanelResizer`는 `clientX`를 그대로 왼쪽 패널 폭으로 쓴다(`panel-resizer.tsx:51`). 컨테이너가 화면 왼쪽 끝에서 시작하지 않으면 그 거리만큼 폭이 튄다. 코드로만 확인했고 재현하지 않았다.
- **착수 조건:** 이 절은 개요 수준이다. 승인되면 목표 코드와 테스트를 갖춘 WU로 먼저 구체화한다.

---

## 6. 검증 — Definition of Done

### 6.1 완료 기준 체크리스트

- [x] WU-C2의 모든 게이트 통과 (2026-12-24, §11.4)
- [x] §7의 테스트 파일이 지정한 경로에 모두 존재하고 통과
- [x] `layout-element`·API·DB·DTO 변경 0건, `package.json` 변경 0건
- [ ] §6.3 수동 확인 완료. 못 한 항목은 "미검증"으로 기록 — M1~M7 모두 미검증(브라우저 미실시)

### 6.2 결함 ↔ 검증 매핑

| 결함 | 해소 WU | 검증 |
| --- | --- | --- |
| P1·P2 모양 | A1·B2·B3 | 수동 M1 |
| P3 겹침 | A1·B3 | 수동 M1, `editor-sidebar.test.tsx` 접기 버튼 |
| P4 폭 튐 | A1 | `moves by the pointer delta…` |
| P5 접힘 중 폭 변경 | A1 | `keeps the pre-drag width…` |
| P6 취소·초기화 | A1 | `restores width and open state on …` 2건, `resets to the default width…` |
| P7 폭 저장 | A2·B3 | `stores the committed width…`, `sanitizes stored width …` 3건 |
| P8 접근성 | A1·B3 | `supports arrow…`, `is a button…`, `inert` 단언, 수동 M4 |
| P9 흐름 | B1·B2·B4 | `opens the chosen panel…`, 단축키 테스트 3건 |

### 6.3 수동 확인 (브라우저 — jsdom으로 검증할 수 없는 항목)

> **구현 후 상태(2026-12-24):** 브라우저 실동작 확인을 실행하지 않아 아래 M1~M7은 모두 **미검증**이다.

- [ ] **M1** CTS·DTP 편집기에서 라이트·다크 각각: 경계선 두께, 호버·드래그 색, 접힌 레일의 모양 — 미검증
- [ ] **M2** 캔버스 세로 스크롤바를 끝까지 잡을 수 있는지, 경계선 8px 영역이 탭이나 패널 왼쪽 컨트롤을 방해하지 않는지 — 미검증
- [ ] **M3** 본문 편집 중 경계선을 드래그해도 커서와 편집 상태가 유지되는지, 드래그 중 `Esc`가 편집 모드를 해제하지 않는지 — 미검증
- [ ] **M4** 경계선에 포커스가 있을 때 `Tab`이 다음 컨트롤로 이동하는지, 방향키가 선택된 프레임을 옮기지 않는지 — 미검증
- [ ] **M5** 본문 편집 중 `Ctrl+\`가 동작하고 문자가 입력되지 않는지 (한글 자판 포함) — 미검증
- [ ] **M6** 화면 맞춤 줌에서 접기·펼치기와 드래그 중 캔버스가 끊기지 않는지 — 미검증
- [ ] **M7** 패널이 11개인 CTS `layout` 역할에서 낮은 창 높이일 때 레일이 스크롤되는지 — 미검증

---

## 7. WU ↔ 필수 테스트 파일 매핑

| WU | 테스트 파일 | 건수 |
| --- | --- | --- |
| A1 | `[NEW]` `packages/layout-editor/src/components/pane/pane-sash.test.tsx` | 12 |
| B1 | `[MODIFY]` `packages/layout-editor/src/components/panel/panel-registry.test.ts` | 기존 1 + 신규 1 |
| A2·B2·B3 | `[NEW]` `packages/layout-editor/src/components/pane/editor-sidebar.test.tsx` | 7 |
| B4 | `[NEW]` `packages/layout-editor/src/hooks/use-editor-keyboard.sidebar.test.ts` | 3 |

---

## 8. 초안 검증 기록 (2026-12-24, 임시 사본)

§5의 코드를 저장소 밖 임시 사본에 적용해 실행한 결과다. 구현 완료를 뜻하지 않으며, 구현 후 WU-C2를 다시 실행해야 한다.

| 대상 | 타입 체크 | 테스트 |
| --- | --- | --- |
| `packages/ui` | 통과 | — |
| `packages/layout-editor` | 통과 | 109파일 1,100건 통과 (신규 23건 포함) |
| `apps/cts/layout` | 통과 | 17파일 109건 통과 |
| `apps/dtp/layout` | 통과 | 45파일 208건 통과 |
| `apps/cts/system` · `apps/dtp/system` · `packages/dtp/ui` | 통과 | 실행 안 함 |

실행하지 않은 것: 브라우저 확인(§6.3), e2e.

---

## 9. 리스크·주의점

| 리스크 | 대응 |
| --- | --- |
| `Ctrl/Cmd+\`를 비밀번호 관리자 같은 브라우저 확장이 먼저 가로챌 수 있다. | 접기 버튼과 레일로 같은 동작을 할 수 있다. 현장에서 충돌이 확인되면 키만 바꾼다. |
| 레일이 44px라 접었을 때 남는 폭이 기존 기둥(24px)보다 경계선 포함 21px 넓다. | 빈 공간 대신 패널 바로가기를 얻는 교환이다. 펼친 상태에서는 23px가 캔버스로 돌아간다. |
| 드래그 중 폭이 바뀔 때마다 탭 넘침 계산과 화면 맞춤 배율 계산이 다시 돈다. | 기존과 같은 부하다. M6에서 끊김이 보이면 별도로 다룬다. |
| 폭 저장은 브라우저 단위라 같은 브라우저를 쓰는 다른 계정과 공유되고, 다른 PC로는 옮겨지지 않는다. | 의도한 범위다(D-06). |
| 문서에 저장된 `sidebarOpen: false`로 열면 처음부터 레일이 보인다. | 기존 복원 동작과 같다. `header`·`template` 역할의 기본값도 접힘이다. |

---

## 10. 필요한 승인

1. [x] 본 계획의 구현 착수 (Phase A~C) — 2026-12-24 사용자 지시로 이행
2. [x] `packages/layout-editor/src/components/pane/sidebar-resizer.tsx` 파일 삭제와 해당 공개 export 제거 — 이행
3. [ ] Phase D 진행 여부는 A~C 완료 후 별도로 결정 — 미착수

---

## 11. 구현 기록 (2026-12-24)

> Phase A~C만 구현했다. Phase D(분할 바 통일)는 계획대로 착수하지 않았다.

### 11.1 상태 요약

- **상태:** 구현 완료 · WU-C2 게이트 전부 통과 · 브라우저 수동 확인(§6.3 M1~M7) 미검증.
- **승인:** 2026-12-24 사용자 "구현시작" 지시로 Phase A~C 착수 및 `sidebar-resizer.tsx` 삭제·공개 export 제거를 승인된 범위로 처리.
- **변경 격리:** `layout-element`·API·DB·DTO·`package.json`·lockfile 변경 0건.
- **의존성:** 추가·제거 0건(`lucide-react`·`@testing-library/react`·`jsdom` 기존 의존성만 사용).

### 11.2 변경 파일 (실제)

| 구분 | 파일 | WU | 비고 |
| --- | --- | --- | --- |
| 신규 | `packages/ui/src/components/ui/pane-sash.tsx` | A1 | §5 명세 그대로 |
| 수정 | `packages/ui/src/index.ts` | A1 | `pane-sash` export 추가 |
| 신규 | `packages/layout-editor/src/lib/sidebar-width.ts` | A2 | 상수·`localStorage` 읽기/쓰기 |
| 수정 | `packages/layout-editor/src/components/panel/panel-registry.ts` | B1 | 내장 8개 패널 아이콘 |
| 수정 | `apps/cts/layout/src/components/panels/panel-registrations.ts` | B1 | 호스트 4개 패널 아이콘 |
| 수정 | `apps/dtp/layout/src/components/panels/panel-registrations.ts` | B1 | 호스트 2개 패널 아이콘 |
| 수정 | `packages/layout-editor/src/components/panel/panel-registry.test.ts` | B1 | 아이콘 누락 0건 단언 추가 |
| 신규 | `packages/layout-editor/src/components/pane/sidebar-rail.tsx` | B2 | 접힘 아이콘 레일 |
| 수정 | `packages/layout-editor/src/components/pane/editor-sidebar.tsx` | B3 | `PaneSash`·레일·`inert`·접기 버튼·폭 저장 |
| 수정 | `packages/layout-editor/src/components/pane/index.ts` | B3 | `sidebar-resizer` → `sidebar-rail` |
| 삭제 | `packages/layout-editor/src/components/pane/sidebar-resizer.tsx` | B3 | 사용자 구현 지시로 승인 |
| 수정 | `packages/layout-editor/src/components/layout-editor.tsx` | B3·B4 | `onOpenChange` 배선·`handleSidebarToggle` 위치 이동·`onToggleSidebar` 훅 옵션 |
| 수정 | `packages/layout-editor/src/hooks/use-editor-keyboard.ts` | B4 | `Ctrl/Cmd+\` 토글 |
| 수정 | `packages/layout-editor/src/components/toolbar/editor-shortcut-data.ts` | B4 | 단축키 도움말 항목 |
| 신규 | `packages/layout-editor/src/components/pane/pane-sash.test.tsx` | A1 | 12건 |
| 신규 | `packages/layout-editor/src/components/pane/editor-sidebar.test.tsx` | A2·B2·B3 | 7건 |
| 신규 | `packages/layout-editor/src/hooks/use-editor-keyboard.sidebar.test.ts` | B4 | 3건 |
| 수정 | `DESIGNS.md` | C1 | §6.2 표 2행 추가 |
| 수정 | `packages/layout-editor/docs/PANEL_REGISTRY.md` | C1 | §3 탭·접힘 설명 + §1 잔존 `sidebar-resizer` 표기 제거 |
| 수정 | `packages/layout-editor/AGENTS.md` | C1 | STRUCTURE `sidebar-rail` |
| 수정 | `packages/layout-editor/docs/ARCHITECTURE.md` | C1 보완 | STRUCTURE 잔존 `sidebar-resizer` → `sidebar-rail` |
| 수정 | `docs/editor-manual.md` | C1 | §2·685행·§7.11·§16.1 갱신 |
| 수정 | `docs/plan/2026122402_EDITOR_SIDEBAR_RESIZE_UX_IMPLEMENTATION_PLAN.md` | 기록 | 본 구현 내역(§11) |

### 11.3 WU별 구현 내역

- **WU-A1:** `PaneSash`를 `<button type="button" role="separator">`로 구현. 포인터 delta 기준 계산(3px 임계), 320~560px 클램프, 200px 미만 접힘·같은 드래그 복원, `Esc`/`pointercancel` 취소, 더블클릭 400px 초기화, 키보드 `←/→`(8/32px)·`Home`/`End`/`Enter`, `aria-valuenow/min/max/valuetext`·`aria-controls`. `@publix/ui` 배럴에 export. 테스트 12건 통과.
- **WU-A2:** `SIDEBAR_DEFAULT_WIDTH=400`, `MIN=320`, `MAX=560`, `COLLAPSE=200`, `localStorage` 키 `publix.layout-editor.sidebar-width`. 저장값 범위 보정, 저장소 차단 시 기본값/무시.
- **WU-B1:** 내장 8개(`Files`·`Layers`·`SlidersHorizontal`·`Type`·`ClipboardCheck`·`ListTree`·`Link2`·`BookOpen`) 및 CTS 4개(`Newspaper`·`ImageIcon`·`LayoutTemplate`·`Megaphone`), DTP 2개(`Newspaper`·`ImageIcon`) 아이콘 등록. 내장 패널 아이콘 누락 0건 테스트 추가.
- **WU-B2:** `SidebarRail`(w-11, 헤더 h-8, 펼치기 버튼 size-6, 패널 버튼 size-8, 활성 `bg-primary/15 text-primary`, 아이콘 없으면 라벨 첫 글자, 툴팁에 `Ctrl+\` 키캡).
- **WU-B3:** `EditorSidebar`를 `PaneSash`+`SidebarRail` 구조로 재구성. 접힘 시 레일 렌더, 본문 `inert` 유지, 탭 바 오른쪽 접기 버튼(`»`)과 포커스 이동, 드래그 중 전환 애니메이션 비활성, `border-l` 제거, 폭 커밋 시 `localStorage` 저장. `sidebar-resizer.tsx` 삭제 및 `pane/index.ts` export 교체. `LayoutEditor`는 `onOpenChange={setSidebarOpen}` 사용, `handleSidebarToggle`을 상태 선언 옆으로 이동. 테스트 7건 통과.
- **WU-B4:** `use-editor-keyboard.ts`에 `onToggleSidebar` 옵션 추가, 입력 가드 이전에 `Ctrl/Cmd+\`(한글 자판 `₩` 대응 `code === 'Backslash'`) 처리, `repeat`·뷰어·`alt`/`shift` 무시. 단축키 도움말에 `Ctrl + \` 항목 추가. `LayoutEditor` 훅 호출에 `onToggleSidebar` 배선. 테스트 3건 통과.
- **WU-C1:** 문서 5개 파일 갱신(§11.6 참고). `sidebar-resizer|SidebarResizer` 잔존 0건. 매뉴얼의 `리사이저` 잔존은 사이드바와 무관한 기사 패널 목록/미리보기 분할 리사이저(1311·1387·1390·1392행)뿐.

### 11.4 검증 결과 (2026-12-24)

| 대상 | 명령 | 결과 |
| --- | --- | --- |
| `packages/ui` | `pnpm tsc --noEmit` | 통과 |
| `packages/layout-editor` | `pnpm tsc --noEmit && pnpm test` | 통과 — **109파일 1,100건** (신규 23건: PaneSash 12, EditorSidebar 7, keyboard 3, panel-registry 신규 1) |
| `apps/cts/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 — **17파일 109건** |
| `apps/dtp/layout` | `pnpm tsc --noEmit && pnpm vitest run` | 통과 — **45파일 208건** |
| `apps/cts/system` | `pnpm tsc --noEmit` | 통과 |
| `apps/dtp/system` | `pnpm tsc --noEmit` | 통과 |
| `packages/dtp/ui` | `pnpm tsc --noEmit` | 통과 |

- `rg -n "sidebar-resizer|SidebarResizer" . --glob '!docs/plan/**' --glob '!node_modules/**'` → **0건**.
- `git status --short -- package.json '*package.json' packages/layout-element apps/cts/api apps/dtp/api packages/cts/db packages/cts/dto packages/dtp/db packages/dtp/dto` → 출력 없음(변경 0건).
- 필수 테스트 파일 4개가 §7 지정 경로에 존재하며 모두 통과.

### 11.5 미검증 항목

- **§6.3 브라우저 수동 확인 M1~M7:** 실행하지 않음 — 모두 미검증(라이트·다크 경계선/레일 외관, 캔버스 스크롤바 충돌, 본문 편집 중 드래그·`Esc`, 포커스/Tab/방향키, `Ctrl+\` 실제 입력, 줌 중 성능, 낮은 창 높이에서 레일 스크롤).
- **`docs/editor-manual.md` 이미지:** `images/07-06-sidebar-toggle.png`는 새 UI로 교체용 수동 캡처를 하지 않아 기존 이미지 파일이 남아 있다(문서 경로와 설명은 갱신).
- **Phase D:** 분할 바 통일(`PanelResizer`/`SplitPaneBar`)은 별도 승인 대상으로 미착수.

### 11.6 계획과의 차이·보완

- 코드·테스트 내용은 §5 명세와 동일하게 반영했다. B3의 `layout-editor.tsx` `onToggleSidebar` 훅 옵션 배선은 계획 주석(1224행)대로 훅 옵션이 생기는 B4에서 함께 적용되었다.
- WU-C1 표에는 문서 4건만 기재되어 있으나, 완료 기준(`sidebar-resizer` 잔존 제거)을 만족시키기 위해 `packages/layout-editor/docs/ARCHITECTURE.md`의 STRUCTURE 목록과 `packages/layout-editor/docs/PANEL_REGISTRY.md` §1 소유권 표의 `sidebar-resizer` 표기도 `sidebar-rail`로 함께 갱신했다.

---

## 12. 검증 및 보완 기록 (2026-12-24)

### 12.1 종합 평가

- **목표 달성도:** Phase A~C 명세의 핵심 요구사항(`PaneSash`, `SidebarRail`, `EditorSidebar` 재구성, 폭 `localStorage` 저장, `Ctrl/Cmd+\` 단축키, 패널 아이콘 등록, 문서 갱신)은 정직하게 구현되었다.
- **엔진우선주의:** `packages/layout-element/` 변경 **0건**. `packages/layout-element/src/components/layout/document.element.ts:320-324`에서 활성 요소가 `HTMLButtonElement`이면 `Tab` 가로채기를 양보함을 직접 확인했다.
- **중복구현 여부:** `PaneSash`는 `@publix/ui`에 단일 구현되어 있고, `SidebarRail`과 `EditorSidebar`는 `@publix/ui` 프리미티브·`visiblePanels`·`lib/sidebar-width.ts`를 재사용한다. `PanelResizer`/`SplitPaneBar`는 계획대로 Phase D 범위로 분리되어 있어 중복이 아니다.
- **확인된 미흡·결함:** 드래그 임계값(3px) 미만에서의 `data-dragging` 플래시, `pointerId` 미검증, `Esc` 취소 시 포인터 캡처 미해제, `paneSide="left"` 강조선 방향 비대칭, `@publix/ui` 내 `'접힘'` 하드코딩, 레일 활성 패널의 `aria-current` 누락, `parseInt`의 비정상 문자열 부분 수용, 매뉴얼 §2의 부정확한 위치 설명, 테스트 커버리지 누락을 발견해 모두 수정했다.

### 12.2 수정 내역

| 파일 | 수정 내용 | 사유 |
| --- | --- | --- |
| `packages/ui/src/components/ui/pane-sash.tsx` | `pointerActive`(Escape 리스너)와 `dragging`(`data-dragging`·`onDraggingChange`) 상태 분리 | 단순 클릭·더블클릭(3px 미만)에도 `bg-primary` 강조선이 즉시 깜빡이고 `onDraggingChange`가 호출되는 결함 방지 |
| `packages/ui/src/components/ui/pane-sash.tsx` | `onPointerUp`/`onPointerCancel`/`onLostPointerCapture`에서 `event.pointerId` 일치 여부 검증 | 멀티터치·다른 포인터 이벤트가 활성 드래그를 조기 종료시키는 결함 방지 |
| `packages/ui/src/components/ui/pane-sash.tsx` | `Esc` 취소 시 `releasePointerCapture` 안전 호출 추가(`try/catch`) | 버튼을 누른 채 취소한 뒤에도 포인터 캡처가 남아있지 않도록 정리 |
| `packages/ui/src/components/ui/pane-sash.tsx` | 강조선(`after:`) 정렬을 `paneSide === 'right' ? 'after:left-0' : 'after:right-0'`로 대칭화 | `paneSide="left"`일 때 강조선이 패널 반대쪽으로 확장되는 비대칭 수정 |
| `packages/ui/src/components/ui/pane-sash.tsx` | `collapsedValueText?: string` prop 추가(기본값 `'접힘'`) | `packages/ui/RULES.md` 다국어 문자열 규칙(하드코딩은 기본값/폴백으로만 허용) 준수 |
| `packages/layout-editor/src/components/pane/sidebar-rail.tsx` | 활성 패널 버튼에 `aria-current={key === activeKey ? 'true' : undefined}` 추가 | 접힌 레일의 활성 패널 상태를 스크린리더에 전달 |
| `packages/layout-editor/src/lib/sidebar-width.ts` | `readSidebarWidth`를 `/^\d+$/` 엄격 검증으로 변경하고, `clampSidebarWidth`를 추출해 `writeSidebarWidth`에서도 반올림·범위 보정 수행 | `parseInt('400abc', 10)`이 `400`으로 통과하던 문제 해소 및 저장 시점 불변성 보장 |
| `docs/editor-manual.md` | §2(106행) `너비 조절 경계선(접기 버튼 포함)` → `우측 사이드바(탭 바 오른쪽 끝 접기 버튼 포함), 캔버스와 우측 사이드바 사이 너비 조절 경계선` | 실제 UI(P3 해소 후)와 일치하도록 문구 정정 |
| `packages/layout-editor/src/components/pane/pane-sash.test.tsx` | 테스트 5건 추가 (12 → 17건): 임계값 전후 `data-dragging`/`onDraggingChange`, 다른 `pointerId` 무시, 접힘 상태에서 드래그 펼치기·커밋, 접힘 상태에서 더블클릭 펼치기·초기화, ARIA 범위값·`collapsedValueText`·`paneSide`별 강조선 클래스 | 신규 수정 및 누락된 동작 계약 검증 |
| `packages/layout-editor/src/components/pane/editor-sidebar.test.tsx` | `aria-current` 단언 및 `'400abc'` 입력 정제 테스트 추가 (7 → 8건) | 레일 접근성 및 저장값 엄격 검증 확인 |

### 12.3 재검증 결과

- `pnpm --dir packages/ui tsc --noEmit`: 통과
- `pnpm --dir packages/layout-editor tsc --noEmit`: 통과
- `pnpm --dir packages/layout-editor vitest run src/components/pane/pane-sash.test.tsx src/components/pane/editor-sidebar.test.tsx src/hooks/use-editor-keyboard.sidebar.test.ts src/components/panel/panel-registry.test.ts`: **4파일 30건 통과** (`pane-sash` 17, `editor-sidebar` 8, `use-editor-keyboard.sidebar` 3, `panel-registry` 2)
- `apps/cts/layout`, `apps/dtp/layout`, `apps/cts/system`, `apps/dtp/system`, `packages/dtp/ui` `tsc --noEmit`: 모두 통과
- 미검증 유지: 브라우저 수동 확인(§6.3 M1~M7), 매뉴얼 이미지(`images/07-06-sidebar-toggle.png`) 재촬영.
