# 2026122404 — 편집기 정보 패널 UI 개선 구현 계획

> **상태 (2026-12-24):** ✅ **구현 완료.** Phase 1~3 적용·검증 기록은 §9.
> **단계:** Phase 1 화면 재구성 → Phase 2 회전 각도·면 설정 버튼 → Phase 3 글자 수·넘침·유효 해상도. 각 Phase는 앞 Phase 위에 적용하며, Phase 끝마다 멈춰도 동작한다.
> **범위:** `packages/layout-editor` · 문서 5종. `layout-element`·앱·API·DB·DTO **0건 수정**, 의존성 추가 **0건**, dist 빌드 **불필요**.
> **선행 조건:** [`2026122403`](./2026122403_EDITOR_INFO_PANEL_IMPLEMENTATION_PLAN.md)의 구현(현재 미커밋) 위에 적용한다.
> **초안 검증:** §4의 코드는 저장소 밖 임시 사본에서 타입 체크와 테스트를 실행하고, 실제 테마로 렌더해 확인한 것이다(§6). 실제 편집기 화면에서는 확인하지 않았다(§5.3).
> **준수 규칙:** 루트 [`RULES.md`](../../RULES.md) · [`DESIGNS.md`](../../DESIGNS.md) §2.2·§5.5·§6.2·§7.3 · 루트 [`AGENTS.md`](../../AGENTS.md)(PLAN IMPLEMENTATION CHECKLIST)

---

## 1. 배경 — 현재 UI의 문제

| # | 문제 | 원인 (`info-pane.tsx`) |
| --- | --- | --- |
| P1 | 자주 보는 실시간 값이 아래에 있다. | 거의 바뀌지 않는 문서 규격이 맨 위를 차지한다. |
| P2 | 그리는 중에 시선이 튄다. | "그리는 중" 섹션이 맨 아래에 새로 생긴다. 패널이 낮으면 화면 밖으로 밀린다. |
| P3 | 숫자를 훑어보기 어렵다. | `mm`가 값마다 반복된다. |
| P4 | 여백과 도련을 비교하기 어렵다. | 같은 네 방향을 두 묶음, 여덟 칸으로 나열한다. |
| P5 | 무엇을 선택했는지 알 수 없다. | 프레임 역할을 표시하지 않는다. |
| P6 | 옆 패널과 모양이 다르다. | 속성 패널은 고정 요약과 접이식 섹션을 쓰는데 정보 패널은 평면 나열이다. |

상용 툴에서는 두 가지를 참고한다. InDesign 정보 패널은 커서 위치를 선택 여부와 관계없이 표시하고[A1], Photoshop 정보 패널은 활성 도구에 따라 표시 값이 달라진다[A2]. 두 내용 모두 검색 요약으로 확인했으며 원문은 읽지 않았다. 2×2 배치는 두 제품에 대한 일반 지식을 참고한 것으로, 출처를 확인하지 못했다.

- [A1] <https://creativepro.com/your-forgotten-friend-the-info-panel/>
- [A2] <https://helpx.adobe.com/photoshop/desktop/get-started/settings-and-preferences/info-panel-display-values-by-tool-and-context.html>

### 1.1 Phase 2·3에 쓸 값의 출처

| 값 | 출처 | 판단 |
| --- | --- | --- |
| 회전 각도 | `LayoutFrameElement.rotation`, 회전 중에는 `layoutPreview.rotation` | 재사용 |
| 면 설정 다이얼로그 | `LayoutEditor`의 `handleEditPageSpec`·`handleEditMasterSpec` | 재사용. 페이지 패널과 마스터 리본이 쓰는 함수다. |
| 유효 해상도·배율 | `computeImageScaleMetrics`(`lib/preflight/rules/image-rules.ts`, 비공개) | 공용 모듈로 옮겨 함께 쓴다. |
| 글자 수 | `TextFrameEngine.totalChars`·`visibleChars`·`contentFrom` | 재사용. 줄바꿈은 세지 않는다. |
| 넘친 글자 수 | `TextFrameEngine.overflow`(프리플라이트가 사용) | **부적합.** 아래 참고. |

`overflow`를 실제 조판 결과와 비교한 값이다. 폭 60mm·높이 30mm 프레임에 5mm 글자를 넣었다.

| 본문 | 전체 | 보이는 글자 | 실제로 숨은 글자 | `overflow` | 프리플라이트 |
| --- | --- | --- | --- | --- | --- |
| 9자 문단 6개 | 54 | 36 | 18 | **0** | **검출 안 됨** |
| 긴 한 문단 | 220 | 120 | 100 | 104 | 넘침 (104자) |
| 스레드, 9자 문단 12개 (마지막 프레임) | 108 | 36 | 36 | **0** | **검출 안 됨** |

그래서 넘친 글자 수는 `전체 − 앞 프레임까지 배치된 글자 − 보이는 글자`로 구한다. 위 세 경우 모두 실제 값과 일치한다.

> **별도 결함:** 넘침이 문단 경계에서 시작하면 프리플라이트가 넘침을 놓친다. 스레드 상태의 `isOverset`도 같은 상황에서 -1인 `overflowContentFrom`으로 판정하므로 함께 놓칠 수 있다. 원인은 `layout-element`에 있어 이 계획에서 고치지 않는다. 이 결함이 남아 있는 동안에는 정보 패널에는 넘침이 보이고 프리플라이트에는 보이지 않는 경우가 생긴다.

---

## 2. 목표 상태

### 2.1 화면 (Phase 3까지 적용)

```
├───────────────────────────────────┤ ┐
│ # 본문                    단위 mm │ │ 상태 줄
├─────────────────┬─────────────────┤ │
│ 포인터 · 면  3면 │ 포인터 · 프레임  │ │ 계기판
│ X         30.00 │ X         10.00 │ │ (항상 같은 자리·높이,
│ Y         25.00 │ Y          5.00 │ │  스크롤되지 않음)
├─────────────────┼─────────────────┤ │
│ 크기 회전 15.00° │ 배치            │ │ ← 회전 [Phase 2]
│ 너비      85.00 │ 단            2 │ │ ← 그리는 중에는 이 두 칸의
│ 높이      49.00 │ 행           10 │ │   내용만 바뀌고 강조된다
├─────────────────┴─────────────────┤ ┘
│ 내용                     텍스트 ⌄ │ [Phase 3]
│ 프레임    1,000자  스토리 12,345자 │
│ 넘침        234자                 │
├───────────────────────────────────┤
│ 면 규격                   3면 ⌄ ⚙ │ ← 면 설정 버튼 [Phase 2]
│ 크기         A4 210.00 × 297.00   │
│         위    아래   안쪽  바깥쪽 │
│ 여백  10.00  12.00  13.00  11.00  │
│ 도련   3.00   3.00   0.00   3.00  │
└───────────────────────────────────┘
```

### 2.2 동작 계약

**계기판 (Phase 1)**

| 상황 | 상태 줄 | 아래 왼쪽 칸 | 아래 오른쪽 칸 |
| --- | --- | --- | --- |
| 선택 없음 | `선택 없음` | 크기: `—` | 배치: `—` |
| 프레임 1개 | 역할 라벨(`본문`·`화상` 등, 미지정은 `프레임`) | 크기: 너비·높이 | 배치: 단·행 (절대 배치면 `—`) |
| 직선 1개 | `직선` | 길이 | 배치 |
| 여러 개 | `N개 선택` | 크기: 다른 값은 `혼합` | 배치: 다르거나 절대 배치가 섞이면 `—` |
| 프레임 그리는 중 | `그리는 중` (강조) | 크기 | 배치 (절대 배치면 `—`) |
| 직선 그리는 중 | `직선 그리는 중` (강조) | 길이 | 각도 |
| 안내선 끄는 중 | `세로 안내선`·`가로 안내선` (강조) | 위치: X 또는 Y | 길이 (도련 포함) |

- 여러 상태가 겹치면 그리는 중 > 안내선 > 선택 프레임 순으로 고른다.
- 위쪽 두 칸은 항상 포인터 좌표다. 면 밖이면 `—`이고, 대상 프레임이 없거나 여러 개면 프레임 좌표가 `—`다.
- 값의 출처·기준점·구독 해제는 선행 계획 §2.2와 같다.

**회전·면 설정 (Phase 2)**

- 회전은 0°가 아닐 때만 크기(직선은 길이) 칸 제목 옆에 `회전 15.00°`로 표시한다. 여러 프레임의 각도가 다르면 `회전 혼합`이다. 회전하는 동안 실시간으로 바뀐다.
- 면 설정 버튼은 면 규격에 **표시 중인** 면을 연다. 마스터 편집 중이면 편집 중인 슬롯을 연다.
- `pages` 피처가 꺼진 호스트(CTS 신문)에서는 버튼이 없다. 그곳에서는 같은 기능이 있는 페이지 패널도 숨겨진다.

**내용 (Phase 3)**

| 대상 | 표시 |
| --- | --- |
| 텍스트 프레임 | `프레임`(보이는 글자), `전체`(스레드면 `스토리`), `넘침`. 넘침이 1자 이상이면 `destructive` 색 |
| 스레드의 중간 프레임 | 넘침 자리에 `이어짐` (숨김 처리된 스레드 비중간 프레임은 `숨김`) |
| 화상 프레임 | 유효 해상도(두 축 중 낮은 값), 원본 해상도, 가로·세로 배율 |
| 원본 크기를 모르는 화상 | 유효 해상도와 배율은 `—` |
| 빈 화상·표·여러 프레임·선택 없음 | `텍스트나 화상 프레임을 하나 선택하면 표시됩니다.` |

### 2.3 설계 결정

| ID | Phase | 결정 | 이유 |
| --- | --- | --- | --- |
| D-01 | 1 | 계기판은 스크롤 영역 밖에 두고 높이를 고정한다. 값이 한 줄이어도 두 줄 높이를 유지한다. | 그리는 중에 화면이 흔들리지 않는다(P2). |
| D-02 | 1 | 단위는 상태 줄에 `단위 mm`로 한 번만 쓴다. mm가 아닌 값(`°`·`자`·`dpi`·`%`)에는 단위를 붙인다. | 숫자가 바로 읽힌다(P3). |
| D-03 | 1 | "문서 규격"을 "면 규격"으로 바꾼다. | 실제 값이 현재 면의 규격이다(선행 계획 D-03). |
| D-04 | 1 | 여백·도련은 `@publix/ui`의 `Table`로 표시한다. | 행·열 머리글이 의미에 맞다. 원시 `<table>`은 쓰지 않는다(DESIGNS D13). |
| D-05 | 1 | 용지 이름은 `findPresetName`, 역할 이름은 `frameRoleLabel`을 쓴다. | 목록을 다시 만들지 않고 프레임 탭과 이름을 맞춘다. |
| D-06 | 1·3 | 접기 상태는 `useEditorPanelState('info')`에 `specOpen`·`contentOpen`으로 저장한다. 기본값은 펼침이다. | 다른 패널과 같은 저장 경로다. |
| D-07 | 1 | 조작 중 강조는 `text-primary`만 쓴다. | 새 강조색 체계를 만들지 않는다(DESIGNS §5.5). |
| D-08 | 2 | 회전은 새 칸이 아니라 크기 칸 제목 줄에 넣는다. | 칸 수와 높이가 유지된다. |
| D-09 | 2 | 패널은 값을 직접 편집하지 않는다. 버튼은 기존 다이얼로그만 연다. | 편집 경로가 하나로 유지된다. |
| D-10 | 3 | 유효 해상도 계산은 프리플라이트와 같은 함수를 쓴다. | 두 화면의 값이 어긋나지 않는다. |
| D-11 | 3 | 해상도에는 경고색을 쓰지 않는다. | 기준값은 프리플라이트 프로파일이 정한다. |
| D-12 | 3 | 글자 수는 마우스 이동·스크롤 때 다시 세지 않는다. | 긴 스토리에서 이동마다 전체를 훑지 않는다. |
| D-13 | 3 | 내용 섹션은 항상 두 줄 높이를 유지한다. | 선택을 바꿔도 아래 면 규격이 움직이지 않는다. |

---

## 3. 변경 파일

모두 `packages/layout-editor/src/` 아래이며, 문서만 예외다.

| 구분 | 파일 | Phase |
| --- | --- | --- |
| MODIFY | `components/info/frame-info.ts`, `frame-info.test.ts` | 1·2 |
| MODIFY | `components/pane/info-pane.tsx`, `info-pane.test.tsx` | 1·2·3 |
| MODIFY | `components/info/document-spec.ts`, `document-spec.test.ts` | 2 |
| MODIFY | `components/layout-editor.tsx` | 2 |
| NEW | `lib/image-scale-metrics.ts` | 3 |
| MODIFY | `lib/preflight/rules/image-rules.ts` | 3 |
| NEW | `components/info/frame-content.ts`, `frame-content.test.ts` | 3 |
| MODIFY | `components/info/index.ts`, `use-info-tracking.ts` | 3 |
| MODIFY | `DESIGNS.md`, `docs/editor-manual.md`, `packages/layout-editor/docs/PANEL_REGISTRY.md`, `docs/ARCHITECTURE.md`, `AGENTS.md` | 각 Phase |

---

## 4. WU 분해

### Phase 1 — 화면 재구성

#### WU-1.1: 선택 프레임의 역할 읽기

```diff
--- a/packages/layout-editor/src/components/info/frame-info.ts
+++ b/packages/layout-editor/src/components/info/frame-info.ts
@@ -1,5 +1,10 @@
 import { LayoutFrameElement } from 'layout-element';
-import { screenPointToContainerMm, type EditManager, type LayoutPreviewDetail } from 'layout-element/react';
+import {
+  screenPointToContainerMm,
+  type EditManager,
+  type FrameRole,
+  type LayoutPreviewDetail,
+} from 'layout-element/react';
 import { resolveFocusedFrame, type RulerExtentManager } from '../ruler';
 
 /** 정보 패널에 표시할 프레임 크기. 여러 프레임의 값이 다르면 해당 값은 `null`. */
@@ -11,6 +16,8 @@
   grid: { columns: number; lines: number } | null;
   /** 모두 직선이면 `true` — 너비가 곧 길이다. */
   isLine: boolean;
+  /** 공통 역할. 여러 프레임의 역할이 다르면 `null`. */
+  role: FrameRole | null;
 };
 
 export type InfoPoint = { xMm: number; yMm: number };
@@ -77,6 +84,7 @@
     heightMm: commonValue(frames.map((frame) => roundMm(frame.absHeight))),
     grid: allStatic && columns !== null && lines !== null ? { columns, lines } : null,
     isLine: frames.every((frame) => frame.shape === 'line'),
+    role: commonValue(frames.map((frame) => frame.role)),
   };
 };
 
```

```diff
--- a/packages/layout-editor/src/components/info/frame-info.test.ts
+++ b/packages/layout-editor/src/components/info/frame-info.test.ts
@@ -4,7 +4,7 @@
 
 type FramePatch = {
   position?: 'static' | 'absolute'; width?: number; height?: number;
-  absWidth?: number; absHeight?: number; shape?: string; engine?: unknown;
+  absWidth?: number; absHeight?: number; shape?: string; role?: string; engine?: unknown;
 };
 
 /** 엔진 없이 읽기 대상 속성만 덮어쓴 실제 프레임 요소. */
@@ -44,18 +44,20 @@
 
 describe('readInfoFrameSize', () => {
   it('정적 프레임도 mm 크기를 읽고 단·행을 함께 낸다', () => {
-    const frame = makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49 });
+    const frame = makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49, role: 'body' });
     expect(readInfoFrameSize([frame])).toEqual({
-      count: 1, widthMm: 85, heightMm: 49, grid: { columns: 2, lines: 10 }, isLine: false,
+      count: 1, widthMm: 85, heightMm: 49, grid: { columns: 2, lines: 10 }, isLine: false, role: 'body',
     });
   });
 
-  it('여러 프레임의 값이 다르면 그 값만 null이고, 절대 배치가 섞이면 단·행을 내지 않는다', () => {
+  it('여러 프레임의 값·역할이 다르면 그 값만 null이고, 절대 배치가 섞이면 단·행을 내지 않는다', () => {
     const frames = [
-      makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49 }),
-      makeFrame({ position: 'absolute', width: 85, height: 30, absWidth: 85.0000001, absHeight: 30 }),
+      makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49, role: 'body' }),
+      makeFrame({ position: 'absolute', width: 85, height: 30, absWidth: 85.0000001, absHeight: 30, role: 'image' }),
     ];
-    expect(readInfoFrameSize(frames)).toEqual({ count: 2, widthMm: 85, heightMm: null, grid: null, isLine: false });
+    expect(readInfoFrameSize(frames)).toEqual({
+      count: 2, widthMm: 85, heightMm: null, grid: null, isLine: false, role: null,
+    });
     expect(readInfoFrameSize([])).toBeNull();
   });
 
```

#### WU-1.2: 패널 화면

`info-pane.tsx`를 아래 내용으로 바꾼다. 추적 훅 호출, 규격 해석, 포인터 라벨 메모이제이션, 안내선 길이 식은 기존 코드 그대로다.

```tsx
import * as React from 'react';
import {
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@publix/ui';
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  Crosshair,
  Frame,
  Layers,
  Minus,
  MousePointer2,
  MoveDiagonal2,
  RotateCw,
  Ruler,
  SquareDashedMousePointer,
  SquareDashed,
  type LucideIcon,
} from 'lucide-react';
import type { DocumentData } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import { useEditorFeatures } from '../features/features-context';
import { CUSTOM_PRESET_VALUE, findPresetName } from '../frame/paper-size';
import {
  resolveInfoDocumentSpec,
  resolveInfoPageLabel,
  useInfoTracking,
  type InfoDocumentSpec,
  type InfoFrameSize,
  type InfoPoint,
  type InfoSpecTarget,
  type InfoTracking,
} from '../info';
import { useEditorPanelState } from '../panel/panels-state-context';
import type { GuideDragPreview } from '../ruler';
import { frameRoleLabel } from './frame-tree-constants';

/** `LayoutEditor`가 정보 패널에 공급하는 값. */
export type InfoPaneHostProps = InfoSpecTarget & {
  /** 캔버스 스크롤 컨테이너 — 마우스 위치 추적 범위. */
  scrollRef: React.RefObject<HTMLElement | null>;
  previewScale: number;
  /** 끌고 있는 안내선. */
  guideDrag: GuideDragPreview | null;
};

export type InfoPaneProps = InfoPaneHostProps & {
  pageData?: DocumentData | undefined;
  /** 사이드바 열림 여부 — 접혀 있으면 추적을 멈춘다. */
  sidebarOpen: boolean;
};

/** `EditorMetadata.panelStates.info`에 저장하는 접기 상태. */
type InfoPanelPersistedState = { specOpen?: boolean };

const MM_FRACTION_DIGITS = 2;
const EMPTY_VALUE = '—';
const MIXED_VALUE = '혼합';

const formatNumber = (value: number): string => {
  if (!Number.isFinite(value)) return EMPTY_VALUE;
  const text = value.toFixed(MM_FRACTION_DIGITS);
  return Number(text) === 0 ? (0).toFixed(MM_FRACTION_DIGITS) : text;
};
const formatSize = (value: number | null): string => (value === null ? MIXED_VALUE : formatNumber(value));

type ReadoutRow = readonly [label: string, value: string];
/** 칸 높이가 상태에 따라 변하지 않도록 한 칸은 최대 두 줄이다. */
type ReadoutRows = readonly [ReadoutRow] | readonly [ReadoutRow, ReadoutRow];
type Readout = { title: string; icon: LucideIcon; rows: ReadoutRows };

/** 상태 줄과 계기판 아래 두 칸에 표시할 대상. */
type InfoSubject = {
  icon: LucideIcon;
  label: string;
  /** 그리는 중·안내선 끄는 중이면 `true` — 강조색으로 표시한다. */
  live: boolean;
  primary: Readout;
  secondary: Readout;
};

const pointRows = (point: InfoPoint | null | undefined): ReadoutRows => [
  ['X', point ? formatNumber(point.xMm) : EMPTY_VALUE],
  ['Y', point ? formatNumber(point.yMm) : EMPTY_VALUE],
];
const sizeReadout = (width: string, height: string): Readout => ({
  title: '크기', icon: MoveDiagonal2, rows: [['너비', width], ['높이', height]],
});
const lengthReadout = (length: string): Readout => ({ title: '길이', icon: Ruler, rows: [['길이', length]] });
const gridReadout = (grid: { columns: number; lines: number } | null): Readout => ({
  title: '배치',
  icon: Columns3,
  rows: [['단', grid ? String(grid.columns) : EMPTY_VALUE], ['행', grid ? String(grid.lines) : EMPTY_VALUE]],
});

const resolveGuideSubject = (guide: GuideDragPreview): InfoSubject => {
  const { axis, offsetMm, pxPerMm, pageRect } = guide;
  const lengthMm = pxPerMm > 0
    ? axis === 'x'
      ? pageRect.height / pxPerMm + guide.bleedTop + guide.bleedBottom
      : pageRect.width / pxPerMm + guide.bleedLeft + guide.bleedRight
    : Number.NaN;
  return {
    icon: Ruler,
    label: axis === 'x' ? '세로 안내선' : '가로 안내선',
    live: true,
    primary: { title: '위치', icon: Crosshair, rows: [[axis === 'x' ? 'X' : 'Y', formatNumber(offsetMm)]] },
    secondary: lengthReadout(formatNumber(lengthMm)),
  };
};

/** 지금 조작 중인 대상을 고른다 — 그리는 중 > 안내선 > 선택 프레임 > 없음. */
const resolveInfoSubject = (
  insertPreview: InfoTracking['insertPreview'],
  guideDrag: GuideDragPreview | null,
  frameSize: InfoFrameSize | null,
): InfoSubject => {
  if (insertPreview?.kind === 'line') {
    return {
      icon: Minus,
      label: '직선 그리는 중',
      live: true,
      primary: lengthReadout(formatNumber(insertPreview.lengthMm)),
      secondary: { title: '각도', icon: RotateCw, rows: [['각도', `${formatNumber(insertPreview.angleDeg)}°`]] },
    };
  }
  if (insertPreview) {
    return {
      icon: SquareDashed,
      label: '그리는 중',
      live: true,
      primary: sizeReadout(formatNumber(insertPreview.widthMm), formatNumber(insertPreview.heightMm)),
      secondary: gridReadout(insertPreview.grid ?? null),
    };
  }
  if (guideDrag) return resolveGuideSubject(guideDrag);
  if (frameSize === null) {
    return {
      icon: MousePointer2,
      label: '선택 없음',
      live: false,
      primary: sizeReadout(EMPTY_VALUE, EMPTY_VALUE),
      secondary: gridReadout(null),
    };
  }
  const { count, isLine, role, widthMm, heightMm, grid } = frameSize;
  const singleLabel = isLine ? '직선' : frameRoleLabel(role ?? undefined);
  return {
    icon: count > 1 ? Layers : isLine ? Minus : Frame,
    label: count > 1 ? `${count}개 선택` : singleLabel,
    live: false,
    primary: isLine ? lengthReadout(formatSize(widthMm)) : sizeReadout(formatSize(widthMm), formatSize(heightMm)),
    secondary: gridReadout(grid),
  };
};

type ReadoutCellProps = Readout & { note?: string | null; live?: boolean };

const ReadoutCell = ({ title, icon: Icon, rows, note, live = false }: ReadoutCellProps): React.ReactElement => {
  const titleId = React.useId();
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-1 bg-card px-2.5 py-2">
      <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
        <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', live && 'text-primary')} />
        <h3 id={titleId} className="shrink-0">{title}</h3>
        {note ? <span className="ml-auto truncate" title={note}>{note}</span> : null}
      </div>
      {/* 값이 한 줄이어도 두 줄 높이를 유지한다. */}
      <dl className="grid grid-rows-2 gap-y-0.5 text-xs">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-w-0 items-baseline justify-between gap-2">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className={cn('truncate font-mono tabular-nums', live ? 'text-primary' : 'text-foreground')}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

type SpecSectionProps = {
  spec: InfoDocumentSpec | null;
  showBleed: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const SpecSection = ({ spec, showBleed, open, onOpenChange }: SpecSectionProps): React.ReactElement => {
  const titleId = React.useId();
  const geometry = spec?.initialGeometry;
  const presetName = geometry ? findPresetName(geometry.width, geometry.height) : CUSTOM_PRESET_VALUE;
  const edgeLabels = ['위', '아래', ...(spec?.edgeMode === 'facing' ? ['안쪽', '바깥쪽'] : ['왼쪽', '오른쪽'])];
  const edgeRows: ReadonlyArray<readonly [label: string, values: readonly number[]]> = geometry
    ? [
        ['여백', [geometry.paddingTop, geometry.paddingBottom, geometry.paddingLeft, geometry.paddingRight]],
        ...(showBleed
          ? [['도련', [geometry.bleedTop, geometry.bleedBottom, geometry.bleedLeft, geometry.bleedRight]] as const]
          : []),
      ]
    : [];
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      render={<section aria-labelledby={titleId} />}
      className="p-2.5"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 py-1 text-xs text-foreground">
        <span id={titleId} className="shrink-0 font-semibold">면 규격</span>
        {spec?.label ? <span className="ml-auto truncate text-[11px] text-muted-foreground">{spec.label}</span> : null}
        {open
          ? <ChevronDown aria-hidden="true" className={cn('size-3.5 shrink-0', !spec?.label && 'ml-auto')} />
          : <ChevronRight aria-hidden="true" className={cn('size-3.5 shrink-0', !spec?.label && 'ml-auto')} />}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 pt-2">
        {geometry ? (
          <>
            <dl className="flex items-baseline justify-between gap-2 text-xs">
              <dt className="shrink-0 text-muted-foreground">크기</dt>
              <dd className="flex min-w-0 items-baseline gap-2">
                {presetName !== CUSTOM_PRESET_VALUE && <span className="truncate text-muted-foreground">{presetName}</span>}
                <span className="shrink-0 font-mono tabular-nums">
                  {`${formatNumber(geometry.width)} × ${formatNumber(geometry.height)}`}
                </span>
              </dd>
            </dl>
            <Table aria-label={showBleed ? '여백과 도련' : '여백'}>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-1"><span className="sr-only">구분</span></TableHead>
                  {edgeLabels.map((label) => (
                    <TableHead key={label} scope="col" className="px-1 text-right">{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {edgeRows.map(([label, values]) => (
                  <TableRow key={label}>
                    <TableHead scope="row" className="bg-transparent px-1 font-normal">{label}</TableHead>
                    {values.map((value, index) => (
                      <TableCell key={edgeLabels[index]} className="px-1 text-right font-mono tabular-nums">
                        {formatNumber(value)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">표시할 면이 없습니다.</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

/**
 * 읽기 전용 정보 패널.
 *
 * 위쪽 계기판(상태 줄 + 2×2 칸)은 항상 같은 자리와 높이를 유지하고, 그리는 중에는
 * 아래 두 칸의 내용만 바뀐다. 면 규격은 그 아래 스크롤 영역에서 접을 수 있다.
 */
export const InfoPane = ({
  pageData,
  sidebarOpen,
  activePageId,
  editingMasterId,
  scrollRef,
  previewScale,
  guideDrag,
}: InfoPaneProps): React.ReactElement => {
  const manager = useEditManagerContext();
  const { bleed: showBleed } = useEditorFeatures();
  const { frameSize, pointer, insertPreview } = useInfoTracking({
    enabled: sidebarOpen,
    manager,
    scrollRef,
    previewScale,
    documentData: pageData,
  });
  const spec = React.useMemo(
    () => (pageData ? resolveInfoDocumentSpec(pageData, { activePageId, editingMasterId }) : null),
    [pageData, activePageId, editingMasterId],
  );
  const subject = resolveInfoSubject(insertPreview, guideDrag, frameSize);
  const { state: panelState, setState: setPanelState } = useEditorPanelState<InfoPanelPersistedState>('info');
  const pointerPageId = pointer?.pageId ?? null;
  // 포인터 이동마다 전체 면 목록을 다시 훑지 않도록 면이 바뀔 때만 라벨을 다시 계산한다.
  const pointerNote = React.useMemo(
    () => (pageData && pointerPageId !== null ? resolveInfoPageLabel(pageData, pointerPageId, editingMasterId) : null),
    [pageData, pointerPageId, editingMasterId],
  );

  const SubjectIcon = subject.icon;

  return (
    <div className="flex h-full flex-col overflow-hidden" data-testid="info-pane">
      <div className="shrink-0 border-b">
        <div className="flex h-8 items-center gap-1.5 bg-card px-2.5 text-xs" data-testid="info-subject">
          <SubjectIcon
            aria-hidden="true"
            className={cn('size-3.5 shrink-0', subject.live ? 'text-primary' : 'text-muted-foreground')}
          />
          <span className={cn('truncate font-medium', subject.live && 'text-primary')}>{subject.label}</span>
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">단위 mm</span>
        </div>
        <div className="grid grid-cols-2 gap-px border-t bg-border">
          <ReadoutCell title="포인터 · 면" icon={Crosshair} rows={pointRows(pointer?.page)} note={pointerNote} />
          <ReadoutCell title="포인터 · 프레임" icon={SquareDashedMousePointer} rows={pointRows(pointer?.frame)} />
          <ReadoutCell {...subject.primary} live={subject.live} />
          <ReadoutCell {...subject.secondary} live={subject.live} />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SpecSection
          spec={spec}
          showBleed={showBleed}
          open={panelState?.specOpen ?? true}
          onOpenChange={(specOpen) => setPanelState({ ...panelState, specOpen })}
        />
      </div>
    </div>
  );
};
```

테스트는 기존 시나리오를 유지하고 새 구조에 맞춰 조회 방법과 기대값을 바꾼다. 접기 상태 저장 1건을 추가하고, 그리는 중 테스트에는 칸 개수가 변하지 않는다는 단언을 넣는다.

```diff
--- a/packages/layout-editor/src/components/pane/info-pane.test.tsx
+++ b/packages/layout-editor/src/components/pane/info-pane.test.tsx
@@ -1,11 +1,12 @@
 import * as React from 'react';
 import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
-import { act, cleanup, render, screen, within } from '@testing-library/react';
+import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
 import type { DocumentData, EditManager, EditManagerEvent, EditManagerEventType, LayoutFrameElement } from 'layout-element/react';
 import { EditManagerProvider } from '../../contexts/edit-manager-context';
 import { FeaturesProvider } from '../features/features-context';
 import { resolveFeatures } from '../features/features';
 import { BUILTIN_PANELS } from '../panel/panel-registry';
+import { PanelsStateProvider } from '../panel/panels-state-context';
 import type { GuideDragPreview } from '../ruler/use-guide-interaction';
 import { EditorSidebar } from './editor-sidebar';
 import { InfoPane, type InfoPaneProps } from './info-pane';
@@ -70,8 +71,12 @@
   };
 };
 
-const valueOf = (section: string, label: string, index = 0): string | null | undefined =>
-  within(screen.getByRole('region', { name: section })).getAllByText(label)[index]?.nextElementSibling?.textContent;
+const valueOf = (section: string, label: string): string | null | undefined =>
+  within(screen.getByRole('region', { name: section })).getByText(label).nextElementSibling?.textContent;
+/** 면 규격 표의 한 행 값 (위·아래·왼쪽/안쪽·오른쪽/바깥쪽 순). */
+const specRow = (label: string): Array<string | null> =>
+  within(screen.getByRole('row', { name: new RegExp(`^${label}`) })).getAllByRole('cell').map((cell) => cell.textContent);
+const subjectText = (): string | null => screen.getByTestId('info-subject').textContent;
 
 beforeEach(() => {
   vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
@@ -83,33 +88,56 @@
 });
 
 describe('InfoPane', () => {
-  it('크기·여백·도련을 표시하고, 도련 피처가 꺼지면 도련을 숨긴다', () => {
+  it('면 규격을 표시하고, 도련 피처가 꺼지면 도련 행을 숨긴다', () => {
     const { view } = setup();
-    expect(valueOf('문서 규격', '너비')).toBe('210.00 mm');
-    expect(valueOf('문서 규격', '왼쪽')).toBe('13.00 mm');
-    expect(valueOf('문서 규격', '위', 1)).toBe('3.00 mm');
+    expect(within(screen.getByRole('region', { name: '면 규격' })).getByText('210.00 × 297.00')).toBeTruthy();
+    expect(screen.getByText('A4')).toBeTruthy();
+    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['구분', '위', '아래', '왼쪽', '오른쪽']);
+    expect(specRow('여백')).toEqual(['10.00', '12.00', '13.00', '11.00']);
+    expect(specRow('도련')[0]).toBe('3.00');
     view.unmount();
     setup({}, false);
     expect(screen.queryByText('도련')).toBeNull();
   });
 
+  it('면 규격을 접으면 내용을 숨기고 접기 상태를 패널 상태로 저장한다', () => {
+    const { view, wrap, hostProps } = setup();
+    const onPanelStateChange = vi.fn();
+    const renderWith = (panelStates: Record<string, unknown>): void => view.rerender(wrap(
+      <PanelsStateProvider panelStates={panelStates} onPanelStateChange={onPanelStateChange}>
+        <InfoPane pageData={DOC} sidebarOpen {...hostProps} />
+      </PanelsStateProvider>,
+    ));
+    renderWith({});
+    fireEvent.click(screen.getByRole('button', { name: /면 규격/ }));
+    expect(onPanelStateChange).toHaveBeenCalledWith('info', { specOpen: false });
+    view.unmount();
+    render(wrap(
+      <PanelsStateProvider panelStates={{ info: { specOpen: false } }} onPanelStateChange={onPanelStateChange}>
+        <InfoPane pageData={DOC} sidebarOpen {...hostProps} />
+      </PanelsStateProvider>,
+    ));
+    expect(screen.queryByRole('table')).toBeNull();
+    expect(screen.getByRole('region', { name: '포인터 · 면' })).toBeTruthy();
+  });
+
   it('캔버스 위 마우스 위치를 표시하고 벗어나면 지운다', () => {
     const { canvas, move } = setup();
     move(canvas, 160, 100);
-    expect(valueOf('마우스 위치', '면 X')).toBe('30.00 mm');
-    expect(valueOf('마우스 위치', '면 Y')).toBe('25.00 mm');
-    expect(valueOf('마우스 위치', '프레임 X')).toBe('—');
+    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
+    expect(valueOf('포인터 · 면', 'Y')).toBe('25.00');
+    expect(valueOf('포인터 · 프레임', 'X')).toBe('—');
     move(document.body, 700, 100);
-    expect(valueOf('마우스 위치', '면 X')).toBe('—');
+    expect(valueOf('포인터 · 면', 'X')).toBe('—');
   });
 
   it('캔버스를 덮은 다른 요소 위에서는 무시하되, 누른 채 끄는 중이면 추적한다', () => {
     const { move } = setup();
     const overlay = document.body.appendChild(document.createElement('div'));
     move(overlay, 160, 100);
-    expect(valueOf('마우스 위치', '면 X')).toBe('—');
+    expect(valueOf('포인터 · 면', 'X')).toBe('—');
     move(overlay, 160, 100, 1);
-    expect(valueOf('마우스 위치', '면 X')).toBe('30.00 mm');
+    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
   });
 
   it('한 화면 프레임 안의 여러 이동은 한 번만 계산한다', () => {
@@ -123,52 +151,60 @@
       vi.advanceTimersToNextFrame();
     });
     expect(resolvePageAtPoint).toHaveBeenCalledTimes(1);
-    expect(valueOf('마우스 위치', '면 X')).toBe('15.00 mm');
-  });
-
-  it('그리는 중 크기를 표시하고 끝나면 섹션을 없앤다', () => {
+    expect(valueOf('포인터 · 면', 'X')).toBe('15.00');
+  });
+
+  it('그리는 중에는 같은 네 칸의 내용만 바꾸고 끝나면 되돌린다', () => {
     const { emit } = setup();
-    expect(screen.queryByRole('region', { name: '그리는 중' })).toBeNull();
+    const regionCount = screen.getAllByRole('region').length;
+    expect(subjectText()).toContain('선택 없음');
+    expect(valueOf('크기', '너비')).toBe('—');
     emit({
       type: 'insertPreview',
       insertPreviewDetail: { kind: 'rect', type: 'frame', position: 'static', widthMm: 85, heightMm: 49, grid: { columns: 1, lines: 10 } },
     });
-    expect(valueOf('그리는 중', '너비')).toBe('85.00 mm');
-    expect(screen.getByText('1단 × 10행')).toBeTruthy();
+    expect(subjectText()).toContain('그리는 중');
+    expect(valueOf('크기', '너비')).toBe('85.00');
+    expect(valueOf('배치', '단')).toBe('1');
+    expect(valueOf('배치', '행')).toBe('10');
     emit({ type: 'insertPreview', insertPreviewDetail: { kind: 'line', lengthMm: 50, angleDeg: 53.13 } });
-    expect(valueOf('그리는 중', '길이')).toBe('50.00 mm');
-    expect(valueOf('그리는 중', '각도')).toBe('53.13°');
+    expect(subjectText()).toContain('직선 그리는 중');
+    expect(within(screen.getByRole('region', { name: '길이' })).getByText('50.00')).toBeTruthy();
+    expect(within(screen.getByRole('region', { name: '각도' })).getByText('53.13°')).toBeTruthy();
+    expect(screen.getAllByRole('region')).toHaveLength(regionCount);
     emit({ type: 'insertPreview', insertPreviewDetail: null });
-    expect(screen.queryByRole('region', { name: '그리는 중' })).toBeNull();
+    expect(subjectText()).toContain('선택 없음');
+    expect(screen.getAllByRole('region')).toHaveLength(regionCount);
   });
 
   it('끌고 있는 안내선의 위치와 도련을 포함한 길이를 표시한다', () => {
     setup({ guideDrag: GUIDE });
-    expect(valueOf('안내선', 'X')).toBe('42.50 mm');
-    expect(valueOf('안내선', '길이')).toBe('303.00 mm');
+    expect(subjectText()).toContain('세로 안내선');
+    expect(valueOf('위치', 'X')).toBe('42.50');
+    expect(within(screen.getByRole('region', { name: '길이' })).getByText('303.00')).toBeTruthy();
   });
 
   it('안내선 pxPerMm가 0 이하이면 Infinity/NaN 대신 —를 표시한다', () => {
     setup({ guideDrag: { ...GUIDE, pxPerMm: 0 } });
-    expect(valueOf('안내선', '길이')).toBe('—');
+    expect(within(screen.getByRole('region', { name: '길이' })).getByText('—')).toBeTruthy();
   });
 
   it('문서 밖 이탈(pointerleave)이나 창 blur 시 마우스 위치를 지운다', () => {
     const { canvas, move } = setup();
     move(canvas, 160, 100);
-    expect(valueOf('마우스 위치', '면 X')).toBe('30.00 mm');
+    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
     act(() => {
       document.documentElement.dispatchEvent(new MouseEvent('pointerleave'));
       vi.advanceTimersToNextFrame();
     });
-    expect(valueOf('마우스 위치', '면 X')).toBe('—');
+    expect(valueOf('포인터 · 면', 'X')).toBe('—');
     move(canvas, 160, 100);
-    expect(valueOf('마우스 위치', '면 X')).toBe('30.00 mm');
+    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
     act(() => {
       window.dispatchEvent(new Event('blur'));
       vi.advanceTimersToNextFrame();
     });
-    expect(valueOf('마우스 위치', '면 X')).toBe('—');
+    expect(valueOf('포인터 · 면', 'X')).toBe('—');
   });
 
   it('layoutPreview의 미커밋 단·행 수를 실시간 표시하고 layoutResize 시 비운다', () => {
@@ -180,6 +216,7 @@
       absWidth: { value: 85 },
       absHeight: { value: 44 },
       shape: { value: 'rect' },
+      role: { value: 'body' },
     });
     const listeners = new Map<EditManagerEventType, Set<(event: EditManagerEvent) => void>>();
     const canvas = document.createElement('div');
@@ -212,7 +249,8 @@
       </EditManagerProvider>,
     );
     act(() => { vi.advanceTimersToNextFrame(); });
-    expect(screen.getByText('2단 × 5행')).toBeTruthy();
+    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '5']);
+    expect(subjectText()).toContain('본문');
     act(() => {
       listeners.get('layoutPreview')?.forEach((listener) => listener({
         type: 'layoutPreview',
@@ -220,12 +258,12 @@
       } as EditManagerEvent));
       vi.advanceTimersToNextFrame();
     });
-    expect(screen.getByText('3단 × 9행')).toBeTruthy();
+    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['3', '9']);
     act(() => {
       listeners.get('layoutResize')?.forEach((listener) => listener({ type: 'layoutResize' } as EditManagerEvent));
       vi.advanceTimersToNextFrame();
     });
-    expect(screen.getByText('2단 × 5행')).toBeTruthy();
+    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '5']);
   });
 
   it('같은 단·행의 여러 정적 프레임을 선택하면 개수와 단·행을 함께 표시한다', () => {
@@ -267,7 +305,8 @@
       </EditManagerProvider>,
     );
     act(() => { vi.advanceTimersToNextFrame(); });
-    expect(screen.getByText('2개 · 2단 × 10행')).toBeTruthy();
+    expect(subjectText()).toContain('2개 선택');
+    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '10']);
   });
 
   it('0.01mm 미만의 포인터 미세 이동에서는 불필요하게 다시 렌더하지 않는다', () => {
```

### Phase 2 — 회전 각도·면 설정 버튼

#### WU-2.1: 회전 각도와 표시 중인 면 id

```diff
--- a/packages/layout-editor/src/components/info/frame-info.ts
+++ b/packages/layout-editor/src/components/info/frame-info.ts
@@ -18,6 +18,8 @@
   isLine: boolean;
   /** 공통 역할. 여러 프레임의 역할이 다르면 `null`. */
   role: FrameRole | null;
+  /** 회전 각도(도). 값이 다르면 `null`. */
+  rotationDeg: number | null;
 };
 
 export type InfoPoint = { xMm: number; yMm: number };
@@ -31,7 +33,7 @@
 
 type PointerManager = RulerExtentManager & Pick<EditManager, 'resolvePageAtPoint' | 'screenPxToMm'>;
 
-/** 표시 정밀도(0.01mm)로 반올림한다 — 부동소수 오차로 같은 크기가 '혼합'이 되지 않게 한다. */
+/** 표시 정밀도(0.01)로 반올림한다 — 부동소수 오차로 같은 크기가 '혼합'이 되지 않게 한다. */
 export const roundMm = (value: number): number => Math.round(value * 100) / 100;
 
 /** 편집 중이면 포커스 프레임, 아니면 선택된 모든 프레임을 반환한다. */
@@ -85,6 +87,7 @@
     grid: allStatic && columns !== null && lines !== null ? { columns, lines } : null,
     isLine: frames.every((frame) => frame.shape === 'line'),
     role: commonValue(frames.map((frame) => frame.role)),
+    rotationDeg: commonValue(frames.map((frame) => roundMm(previewFor(frame)?.rotation ?? frame.rotation ?? 0))),
   };
 };
 
```

```diff
--- a/packages/layout-editor/src/components/info/frame-info.test.ts
+++ b/packages/layout-editor/src/components/info/frame-info.test.ts
@@ -4,7 +4,7 @@
 
 type FramePatch = {
   position?: 'static' | 'absolute'; width?: number; height?: number;
-  absWidth?: number; absHeight?: number; shape?: string; role?: string; engine?: unknown;
+  absWidth?: number; absHeight?: number; shape?: string; role?: string; rotation?: number; engine?: unknown;
 };
 
 /** 엔진 없이 읽기 대상 속성만 덮어쓴 실제 프레임 요소. */
@@ -46,7 +46,7 @@
   it('정적 프레임도 mm 크기를 읽고 단·행을 함께 낸다', () => {
     const frame = makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49, role: 'body' });
     expect(readInfoFrameSize([frame])).toEqual({
-      count: 1, widthMm: 85, heightMm: 49, grid: { columns: 2, lines: 10 }, isLine: false, role: 'body',
+      count: 1, widthMm: 85, heightMm: 49, grid: { columns: 2, lines: 10 }, isLine: false, role: 'body', rotationDeg: 0,
     });
   });
 
@@ -56,9 +56,17 @@
       makeFrame({ position: 'absolute', width: 85, height: 30, absWidth: 85.0000001, absHeight: 30, role: 'image' }),
     ];
     expect(readInfoFrameSize(frames)).toEqual({
-      count: 2, widthMm: 85, heightMm: null, grid: null, isLine: false, role: null,
+      count: 2, widthMm: 85, heightMm: null, grid: null, isLine: false, role: null, rotationDeg: 0,
     });
     expect(readInfoFrameSize([])).toBeNull();
+  });
+
+  it('회전 각도를 읽되 회전 중에는 프리뷰 값을 쓰고, 값이 다르면 null이다', () => {
+    const frame = makeFrame({ position: 'absolute', absWidth: 85, absHeight: 49, rotation: 15 });
+    expect(readInfoFrameSize([frame])?.rotationDeg).toBe(15);
+    const preview = { target: frame, position: 'absolute' as const, left: 0, top: 0, width: 85, height: 49, rotation: 22.5 };
+    expect(readInfoFrameSize([frame], preview)?.rotationDeg).toBe(22.5);
+    expect(readInfoFrameSize([frame, makeFrame({ rotation: 30 })])?.rotationDeg).toBeNull();
   });
 
   it('걸침 정적 프레임은 총단수를 쓴다', () => {
```

```diff
--- a/packages/layout-editor/src/components/info/document-spec.ts
+++ b/packages/layout-editor/src/components/info/document-spec.ts
@@ -18,6 +18,8 @@
 /** 정보 패널에 표시할 규격 — 면설정 다이얼로그와 같은 엔진 해석 결과. */
 export type InfoDocumentSpec = Pick<PageSpecTargetContext, 'edgeMode' | 'initialGeometry'> & {
   label: string | null;
+  /** 해석된 면(또는 마스터 슬롯) id — 면 설정을 열 대상. */
+  pageId: string | null;
 };
 
 const formatMasterLabel = (
@@ -67,6 +69,7 @@
       edgeMode: context.edgeMode,
       initialGeometry: context.initialGeometry,
       label: formatMasterLabel(context.master, context.resolvedSlotIndex),
+      pageId: context.targetPage.id ?? null,
     };
   }
   const firstPageId = doc.pages?.[0]?.id ?? null;
@@ -81,5 +84,6 @@
     edgeMode: context.edgeMode,
     initialGeometry: context.initialGeometry,
     label: resolveInfoPageLabel(doc, resolvedId, null),
+    pageId: context.targetPage.id ?? null,
   };
 };
```

```diff
--- a/packages/layout-editor/src/components/info/document-spec.test.ts
+++ b/packages/layout-editor/src/components/info/document-spec.test.ts
@@ -46,12 +46,12 @@
 
   it('존재하지 않는 activePageId가 주어지면 첫 면 규격으로 폴백한다', () => {
     const spec = resolveInfoDocumentSpec(makeDoc(), { activePageId: 'stale-id', editingMasterId: null });
-    expect(spec).toMatchObject({ label: '1면', initialGeometry: { width: 210, height: 297 } });
+    expect(spec).toMatchObject({ label: '1면', pageId: 'p1', initialGeometry: { width: 210, height: 297 } });
   });
 
   it('마스터에 없는 activePageId가 주어지면 첫 슬롯 규격과 라벨로 폴백한다', () => {
     const spec = resolveInfoDocumentSpec(makeDoc(), { activePageId: 'stale-slot', editingMasterId: 'm1' });
-    expect(spec).toMatchObject({ label: 'A-본문 (왼면)', initialGeometry: { width: 210 } });
+    expect(spec).toMatchObject({ label: 'A-본문 (왼면)', pageId: 's1', initialGeometry: { width: 210 } });
   });
 });
 
```

#### WU-2.2: 패널과 배선

```diff
--- a/packages/layout-editor/src/components/pane/info-pane.tsx
+++ b/packages/layout-editor/src/components/pane/info-pane.tsx
@@ -1,5 +1,6 @@
 import * as React from 'react';
 import {
+  Button,
   cn,
   Collapsible,
   CollapsibleContent,
@@ -23,6 +24,7 @@
   MoveDiagonal2,
   RotateCw,
   Ruler,
+  Settings2,
   SquareDashedMousePointer,
   SquareDashed,
   type LucideIcon,
@@ -52,6 +54,8 @@
   previewScale: number;
   /** 끌고 있는 안내선. */
   guideDrag: GuideDragPreview | null;
+  /** 면(마스터 편집 중이면 슬롯) 설정을 연다. 없으면 버튼을 표시하지 않는다. */
+  onEditSpec?: (pageId: string) => void;
 };
 
 export type InfoPaneProps = InfoPaneHostProps & {
@@ -77,7 +81,7 @@
 type ReadoutRow = readonly [label: string, value: string];
 /** 칸 높이가 상태에 따라 변하지 않도록 한 칸은 최대 두 줄이다. */
 type ReadoutRows = readonly [ReadoutRow] | readonly [ReadoutRow, ReadoutRow];
-type Readout = { title: string; icon: LucideIcon; rows: ReadoutRows };
+type Readout = { title: string; icon: LucideIcon; rows: ReadoutRows; note?: string | null };
 
 /** 상태 줄과 계기판 아래 두 칸에 표시할 대상. */
 type InfoSubject = {
@@ -153,18 +157,22 @@
       secondary: gridReadout(null),
     };
   }
-  const { count, isLine, role, widthMm, heightMm, grid } = frameSize;
+  const { count, isLine, role, widthMm, heightMm, grid, rotationDeg } = frameSize;
+  const size = isLine ? lengthReadout(formatSize(widthMm)) : sizeReadout(formatSize(widthMm), formatSize(heightMm));
+  const rotationNote = rotationDeg === 0
+    ? null
+    : `회전 ${rotationDeg === null ? MIXED_VALUE : `${formatNumber(rotationDeg)}°`}`;
   const singleLabel = isLine ? '직선' : frameRoleLabel(role ?? undefined);
   return {
     icon: count > 1 ? Layers : isLine ? Minus : Frame,
     label: count > 1 ? `${count}개 선택` : singleLabel,
     live: false,
-    primary: isLine ? lengthReadout(formatSize(widthMm)) : sizeReadout(formatSize(widthMm), formatSize(heightMm)),
+    primary: { ...size, note: rotationNote },
     secondary: gridReadout(grid),
   };
 };
 
-type ReadoutCellProps = Readout & { note?: string | null; live?: boolean };
+type ReadoutCellProps = Readout & { live?: boolean };
 
 const ReadoutCell = ({ title, icon: Icon, rows, note, live = false }: ReadoutCellProps): React.ReactElement => {
   const titleId = React.useId();
@@ -193,11 +201,13 @@
   showBleed: boolean;
   open: boolean;
   onOpenChange: (open: boolean) => void;
-};
-
-const SpecSection = ({ spec, showBleed, open, onOpenChange }: SpecSectionProps): React.ReactElement => {
+  onEditSpec: InfoPaneHostProps['onEditSpec'];
+};
+
+const SpecSection = ({ spec, showBleed, open, onOpenChange, onEditSpec }: SpecSectionProps): React.ReactElement => {
   const titleId = React.useId();
   const geometry = spec?.initialGeometry;
+  const specPageId = spec?.pageId ?? null;
   const presetName = geometry ? findPresetName(geometry.width, geometry.height) : CUSTOM_PRESET_VALUE;
   const edgeLabels = ['위', '아래', ...(spec?.edgeMode === 'facing' ? ['안쪽', '바깥쪽'] : ['왼쪽', '오른쪽'])];
   const edgeRows: ReadonlyArray<readonly [label: string, values: readonly number[]]> = geometry
@@ -215,13 +225,28 @@
       render={<section aria-labelledby={titleId} />}
       className="p-2.5"
     >
-      <CollapsibleTrigger className="flex w-full items-center gap-2 py-1 text-xs text-foreground">
-        <span id={titleId} className="shrink-0 font-semibold">면 규격</span>
-        {spec?.label ? <span className="ml-auto truncate text-[11px] text-muted-foreground">{spec.label}</span> : null}
-        {open
-          ? <ChevronDown aria-hidden="true" className={cn('size-3.5 shrink-0', !spec?.label && 'ml-auto')} />
-          : <ChevronRight aria-hidden="true" className={cn('size-3.5 shrink-0', !spec?.label && 'ml-auto')} />}
-      </CollapsibleTrigger>
+      <div className="flex items-center gap-1">
+        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 py-1 text-xs text-foreground">
+          <span id={titleId} className="shrink-0 font-semibold">면 규격</span>
+          {spec?.label ? <span className="ml-auto truncate text-[11px] text-muted-foreground">{spec.label}</span> : null}
+          {open
+            ? <ChevronDown aria-hidden="true" className={cn('size-3.5 shrink-0', !spec?.label && 'ml-auto')} />
+            : <ChevronRight aria-hidden="true" className={cn('size-3.5 shrink-0', !spec?.label && 'ml-auto')} />}
+        </CollapsibleTrigger>
+        {specPageId !== null && onEditSpec ? (
+          <Button
+            type="button"
+            variant="ghost"
+            size="icon"
+            className="size-6 shrink-0"
+            aria-label="면 설정"
+            title="면 설정"
+            onClick={() => onEditSpec(specPageId)}
+          >
+            <Settings2 className="size-3.5" />
+          </Button>
+        ) : null}
+      </div>
       <CollapsibleContent className="flex flex-col gap-2 pt-2">
         {geometry ? (
           <>
@@ -279,6 +304,7 @@
   scrollRef,
   previewScale,
   guideDrag,
+  onEditSpec,
 }: InfoPaneProps): React.ReactElement => {
   const manager = useEditManagerContext();
   const { bleed: showBleed } = useEditorFeatures();
@@ -328,6 +354,7 @@
           showBleed={showBleed}
           open={panelState?.specOpen ?? true}
           onOpenChange={(specOpen) => setPanelState({ ...panelState, specOpen })}
+          onEditSpec={onEditSpec}
         />
       </div>
     </div>
```

```diff
--- a/packages/layout-editor/src/components/pane/info-pane.test.tsx
+++ b/packages/layout-editor/src/components/pane/info-pane.test.tsx
@@ -121,6 +121,17 @@
     expect(screen.getByRole('region', { name: '포인터 · 면' })).toBeTruthy();
   });
 
+  it('면 설정 버튼은 표시 중인 면 id로 열고, 콜백이 없으면 나타나지 않는다', () => {
+    const onEditSpec = vi.fn();
+    const { view } = setup({ activePageId: null, onEditSpec });
+    fireEvent.click(screen.getByRole('button', { name: '면 설정' }));
+    expect(onEditSpec).toHaveBeenCalledWith('p1');
+    expect(screen.getByRole('table')).toBeTruthy();
+    view.unmount();
+    setup();
+    expect(screen.queryByRole('button', { name: '면 설정' })).toBeNull();
+  });
+
   it('캔버스 위 마우스 위치를 표시하고 벗어나면 지운다', () => {
     const { canvas, move } = setup();
     move(canvas, 160, 100);
@@ -217,6 +228,7 @@
       absHeight: { value: 44 },
       shape: { value: 'rect' },
       role: { value: 'body' },
+      rotation: { value: 15 },
     });
     const listeners = new Map<EditManagerEventType, Set<(event: EditManagerEvent) => void>>();
     const canvas = document.createElement('div');
@@ -251,6 +263,7 @@
     act(() => { vi.advanceTimersToNextFrame(); });
     expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '5']);
     expect(subjectText()).toContain('본문');
+    expect(screen.getByText('회전 15.00°')).toBeTruthy();
     act(() => {
       listeners.get('layoutPreview')?.forEach((listener) => listener({
         type: 'layoutPreview',
```

```diff
--- a/packages/layout-editor/src/components/layout-editor.tsx
+++ b/packages/layout-editor/src/components/layout-editor.tsx
@@ -3723,6 +3723,16 @@
     });
   }, [readMergedDocumentData, pageData]);
 
+  /** 정보 패널의 면 설정 — 표시 중인 면 또는 편집 중인 마스터 슬롯을 연다. */
+  const handleEditInfoSpec = React.useCallback((pageId: string): void => {
+    if (editingContext.kind !== 'master') {
+      handleEditPageSpec([pageId]);
+      return;
+    }
+    const slotIndex = activeMasterSlots.findIndex((slot) => slot.id === pageId);
+    handleEditMasterSpec(editingContext.masterId, Math.max(0, slotIndex));
+  }, [editingContext, activeMasterSlots, handleEditPageSpec, handleEditMasterSpec]);
+
   const handlePageSpecConfirm = React.useCallback((spec: PageGeometrySpec, applyToAll?: boolean): void => {
     if (!pageSpecTarget) return;
     if (pageSpecTarget.kind === 'pages') {
@@ -4508,6 +4518,8 @@
                     scrollRef: previewScrollRef,
                     previewScale,
                     guideDrag: guideDragPreview,
+                    // 면 규격을 바꿀 수 있는 호스트(페이지 피처)에서만 버튼을 노출한다.
+                    ...(resolvedFeatures.pages && { onEditSpec: handleEditInfoSpec }),
                   }}
                   pagePane={{
                     pages: focusPages,
```

### Phase 3 — 글자 수·넘침·유효 해상도

#### WU-3.1: 이미지 배율 계산을 공용 모듈로 이동

계산식은 바꾸지 않고 위치만 옮긴다. 기존 프리플라이트 테스트가 수정 없이 통과해야 한다.

```ts
import { DEFAULT_IMAGE_DPI, type ImageData, type ImageEngine } from 'layout-element/react';

/** 이미지의 표시 배율과 유효 해상도. */
export type ImageScaleMetrics = {
  baseDpi: number;
  displayWidthMm: number;
  displayHeightMm: number;
  originalWidthMm: number | undefined;
  originalHeightMm: number | undefined;
  scaleX: number;
  scaleY: number;
  effectiveDpiX: number;
  effectiveDpiY: number;
  effectiveDpi: number;
  aspectDistortionPct: number;
  maxScalePct: number;
};

/**
 * 이미지의 표시 크기와 원본 크기로 배율·유효 해상도를 계산한다.
 *
 * 프리플라이트 규칙과 정보 패널이 함께 쓰는 단일 소스다. 원본 크기를 모르면 배율 1로 간주한다.
 */
export const computeImageScaleMetrics = (
  imageEngine: ImageEngine,
  imageData: Pick<ImageData, 'dpi' | 'originalWidth' | 'originalHeight'>,
): ImageScaleMetrics => {
  const baseDpi =
    typeof imageData.dpi === 'number' && Number.isFinite(imageData.dpi) && imageData.dpi > 0
      ? imageData.dpi
      : DEFAULT_IMAGE_DPI;
  const display = imageEngine.displayRect;
  const displayWidthMm = display.absWidth;
  const displayHeightMm = display.absHeight;
  const origW = imageData.originalWidth;
  const origH = imageData.originalHeight;

  if (
    origW !== undefined &&
    origW > 0 &&
    origH !== undefined &&
    origH > 0 &&
    displayWidthMm > 0 &&
    displayHeightMm > 0
  ) {
    const scaleX = displayWidthMm / origW;
    const scaleY = displayHeightMm / origH;
    const effectiveDpiX = baseDpi / scaleX;
    const effectiveDpiY = baseDpi / scaleY;
    const effectiveDpi = Math.min(effectiveDpiX, effectiveDpiY);
    const maxScale = Math.max(scaleX, scaleY);
    const aspectDistortionPct =
      maxScale > 0 ? (Math.abs(scaleX - scaleY) / maxScale) * 100 : 0;

    return {
      baseDpi,
      displayWidthMm,
      displayHeightMm,
      originalWidthMm: origW,
      originalHeightMm: origH,
      scaleX,
      scaleY,
      effectiveDpiX,
      effectiveDpiY,
      effectiveDpi,
      aspectDistortionPct,
      maxScalePct: maxScale * 100,
    };
  }

  return {
    baseDpi,
    displayWidthMm,
    displayHeightMm,
    originalWidthMm: origW,
    originalHeightMm: origH,
    scaleX: 1,
    scaleY: 1,
    effectiveDpiX: baseDpi,
    effectiveDpiY: baseDpi,
    effectiveDpi: baseDpi,
    aspectDistortionPct: 0,
    maxScalePct: 100,
  };
};
```

```diff
--- a/packages/layout-editor/src/lib/preflight/rules/image-rules.ts
+++ b/packages/layout-editor/src/lib/preflight/rules/image-rules.ts
@@ -1,11 +1,10 @@
 import {
-  DEFAULT_IMAGE_DPI,
   FrameEngine,
   ImageEngine,
   TableEngine,
   TextFrameEngine,
-  type ImageData,
 } from 'layout-element/react';
+import { computeImageScaleMetrics } from '../../image-scale-metrics';
 import { formatPreflightTargetLabel } from '../preflight-context';
 import { isImageChild, isTableChild } from './content-guards';
 import type {
@@ -13,84 +12,6 @@
   PreflightIssue,
   PreflightRuleDefinition,
 } from '../preflight-types';
-
-type ImageScaleMetrics = {
-  baseDpi: number;
-  displayWidthMm: number;
-  displayHeightMm: number;
-  originalWidthMm: number | undefined;
-  originalHeightMm: number | undefined;
-  scaleX: number;
-  scaleY: number;
-  effectiveDpiX: number;
-  effectiveDpiY: number;
-  effectiveDpi: number;
-  aspectDistortionPct: number;
-  maxScalePct: number;
-};
-
-const computeImageScaleMetrics = (
-  imageEngine: ImageEngine,
-  imageData: Pick<ImageData, 'dpi' | 'originalWidth' | 'originalHeight'>,
-): ImageScaleMetrics => {
-  const baseDpi =
-    typeof imageData.dpi === 'number' && Number.isFinite(imageData.dpi) && imageData.dpi > 0
-      ? imageData.dpi
-      : DEFAULT_IMAGE_DPI;
-  const display = imageEngine.displayRect;
-  const displayWidthMm = display.absWidth;
-  const displayHeightMm = display.absHeight;
-  const origW = imageData.originalWidth;
-  const origH = imageData.originalHeight;
-
-  if (
-    origW !== undefined &&
-    origW > 0 &&
-    origH !== undefined &&
-    origH > 0 &&
-    displayWidthMm > 0 &&
-    displayHeightMm > 0
-  ) {
-    const scaleX = displayWidthMm / origW;
-    const scaleY = displayHeightMm / origH;
-    const effectiveDpiX = baseDpi / scaleX;
-    const effectiveDpiY = baseDpi / scaleY;
-    const effectiveDpi = Math.min(effectiveDpiX, effectiveDpiY);
-    const maxScale = Math.max(scaleX, scaleY);
-    const aspectDistortionPct =
-      maxScale > 0 ? (Math.abs(scaleX - scaleY) / maxScale) * 100 : 0;
-
-    return {
-      baseDpi,
-      displayWidthMm,
-      displayHeightMm,
-      originalWidthMm: origW,
-      originalHeightMm: origH,
-      scaleX,
-      scaleY,
-      effectiveDpiX,
-      effectiveDpiY,
-      effectiveDpi,
-      aspectDistortionPct,
-      maxScalePct: maxScale * 100,
-    };
-  }
-
-  return {
-    baseDpi,
-    displayWidthMm,
-    displayHeightMm,
-    originalWidthMm: origW,
-    originalHeightMm: origH,
-    scaleX: 1,
-    scaleY: 1,
-    effectiveDpiX: baseDpi,
-    effectiveDpiY: baseDpi,
-    effectiveDpi: baseDpi,
-    aspectDistortionPct: 0,
-    maxScalePct: 100,
-  };
-};
 
 const collectTextOversetInFrameTree = (rootFrame: FrameEngine): number => {
   let totalOverflow = 0;
```

#### WU-3.2: 프레임 내용 읽기

```ts
import { ImageEngine, TextFrameEngine, type LayoutFrameElement } from 'layout-element/react';
import { computeImageScaleMetrics } from '../../lib/image-scale-metrics';

/** 정보 패널에 표시할 프레임 내용. 글자 수는 줄바꿈을 뺀 값이다. */
export type InfoFrameContent =
  | {
      kind: 'text';
      /** 이 프레임에 보이는 글자 수. */
      frameChars: number;
      /** 프레임 전체(스레드면 스토리 전체) 글자 수. */
      totalChars: number;
      /** 어디에도 보이지 않는 글자 수. 다음 프레임으로 이어지는 중간 프레임이면 `null`. */
      oversetChars: number | null;
      isThreaded: boolean;
    }
  | {
      kind: 'image';
      /** 원본 크기를 모르면 `null`. */
      scale: { effectiveDpi: number; scaleXPct: number; scaleYPct: number } | null;
      baseDpi: number;
    };

const countChars = (text: string): number => {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) if (text[i] !== '\n') count += 1;
  return count;
};

/**
 * 텍스트 프레임의 글자 수와 넘침을 읽는다.
 *
 * `TextFrameEngine.overflow`는 줄 단위 배치의 부산물이라 실제 글자 수와 다르고, 넘침이 문단
 * 경계에서 시작하면 0이 된다. 그래서 전체 − 앞 프레임까지 배치된 글자 − 보이는 글자로 구한다.
 */
const readTextContent = (engine: TextFrameEngine): InfoFrameContent => {
  const totalChars = engine.totalChars;
  const frameChars = engine.visibleChars;
  const placedBefore = countChars(engine.plainText.slice(0, engine.contentFrom));
  return {
    kind: 'text',
    frameChars,
    totalChars,
    oversetChars: engine.isThreadTail ? Math.max(0, totalChars - placedBefore - frameChars) : null,
    isThreaded: engine.isThreadtextFrame,
  };
};

const readImageContent = (engine: ImageEngine): InfoFrameContent | null => {
  if (engine.data.url.trim().length === 0) return null;
  const metrics = computeImageScaleMetrics(engine, engine.data);
  const { originalWidthMm, originalHeightMm } = metrics;
  const isMeasurable = (originalWidthMm ?? 0) > 0 && (originalHeightMm ?? 0) > 0
    && metrics.displayWidthMm > 0 && metrics.displayHeightMm > 0;
  return {
    kind: 'image',
    baseDpi: Math.round(metrics.baseDpi),
    scale: isMeasurable
      ? {
          effectiveDpi: Math.max(1, Math.round(metrics.effectiveDpi)),
          scaleXPct: Math.round(metrics.scaleX * 100),
          scaleYPct: Math.round(metrics.scaleY * 100),
        }
      : null,
  };
};

/**
 * 프레임 하나의 내용 정보를 읽는다.
 *
 * @returns 프레임이 하나가 아니거나, 텍스트·이미지가 아니거나, 이미지가 비어 있으면 `null`.
 */
export const readInfoFrameContent = (frames: readonly LayoutFrameElement[]): InfoFrameContent | null => {
  const content = frames.length === 1 ? frames[0]?.engine?.contentElement : null;
  if (content instanceof TextFrameEngine) return readTextContent(content);
  if (content instanceof ImageEngine) return readImageContent(content);
  return null;
};
```

테스트는 모의 값이 아니라 실제 엔진으로 조판한 결과를 비교한다.

```ts
import { describe, expect, it } from 'vitest';
import type { DocumentData, LayoutFrameElement } from 'layout-element/react';
import { buildPreflightContext } from '../../lib/preflight/preflight-context';
import { readInfoFrameContent } from './frame-content';

const textFrame = (index: number, content?: string): unknown => ({
  type: 'frame', id: `f${index}`, position: 'absolute', left: 10, top: 10 + index * 60, width: 60, height: 30,
  children: { type: 'text-frame', id: `t${index}`, ...(content !== undefined && { content }) },
});
const imageFrame = (patch: Record<string, unknown> = {}): unknown => ({
  type: 'frame', id: 'f0', position: 'absolute', left: 10, top: 10, width: 100, height: 50,
  children: {
    type: 'image', id: 'i0', url: 'a.jpg', dpi: 300, objectFit: 'fill', textWrapMode: 'none',
    originalWidth: 50, originalHeight: 50, ...patch,
  },
});
const makeDoc = (children: unknown[], stories?: unknown[]): DocumentData => ({
  width: 200, height: 300, columns: 1, gap: 0,
  paragraphStyle: { lineGap: 1.5, lineGapMode: 'ratio' }, textStyle: { fontSize: 5 },
  ...(stories && { stories }),
  pages: [{ id: 'p1', width: 200, height: 300, columns: 1, gap: 0, paragraphStyle: {}, textStyle: {}, children }],
} as unknown as DocumentData);

/** 실제 엔진으로 조판한 프레임을 요소처럼 감싼다. */
const framesOf = (doc: DocumentData): LayoutFrameElement[] =>
  buildPreflightContext(doc).frames.map(({ frameEngine }) => ({ engine: frameEngine }) as unknown as LayoutFrameElement);
const readAll = (doc: DocumentData) => framesOf(doc).map((frame) => readInfoFrameContent([frame]));

const PARAGRAPH = '가나다라 마바사아\n';

describe('readInfoFrameContent — 텍스트', () => {
  it('모두 들어가면 넘침이 0이고 줄바꿈은 세지 않는다', () => {
    expect(readAll(makeDoc([textFrame(0, '가나 다\n라')]))).toEqual([
      { kind: 'text', frameChars: 5, totalChars: 5, oversetChars: 0, isThreaded: false },
    ]);
  });

  it('문단 경계에서 시작한 넘침도 센다', () => {
    const [content] = readAll(makeDoc([textFrame(0, PARAGRAPH.repeat(6).trimEnd())]));
    expect(content).toEqual({ kind: 'text', frameChars: 36, totalChars: 54, oversetChars: 18, isThreaded: false });
  });

  it('문단 중간에서 시작한 넘침은 실제 숨은 글자 수를 센다', () => {
    const [content] = readAll(makeDoc([textFrame(0, '가나다라마바사아자차 '.repeat(20))]));
    expect(content).toMatchObject({ frameChars: 120, totalChars: 220, oversetChars: 100 });
  });

  it('스레드 중간 프레임은 이어짐(null), 마지막 프레임은 스토리 기준 넘침을 낸다', () => {
    const doc = makeDoc([textFrame(0), textFrame(1)], [
      { id: 's', textFrameIds: ['t0', 't1'], content: PARAGRAPH.repeat(12) },
    ]);
    expect(readAll(doc)).toEqual([
      { kind: 'text', frameChars: 36, totalChars: 108, oversetChars: null, isThreaded: true },
      { kind: 'text', frameChars: 36, totalChars: 108, oversetChars: 36, isThreaded: true },
    ]);
  });
});

describe('readInfoFrameContent — 이미지·기타', () => {
  it('유효 해상도는 두 축 중 낮은 값이고 배율은 축별로 낸다', () => {
    expect(readAll(makeDoc([imageFrame()]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: { effectiveDpi: 150, scaleXPct: 200, scaleYPct: 100 } },
    ]);
  });

  it('원본 크기를 모르면 배율을 추정하지 않고, 이미지가 비어 있으면 null이다', () => {
    expect(readAll(makeDoc([imageFrame({ originalWidth: undefined })]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: null },
    ]);
    expect(readAll(makeDoc([imageFrame({ url: '' })]))).toEqual([null]);
  });

  it('프레임이 없거나 여럿이면 null이다', () => {
    const frames = framesOf(makeDoc([textFrame(0, '가'), textFrame(1, '나')]));
    expect(readInfoFrameContent(frames)).toBeNull();
    expect(readInfoFrameContent([])).toBeNull();
  });
});
```

```diff
--- a/packages/layout-editor/src/components/info/index.ts
+++ b/packages/layout-editor/src/components/info/index.ts
@@ -1,3 +1,4 @@
 export * from './document-spec';
+export * from './frame-content';
 export * from './frame-info';
 export * from './use-info-tracking';
```

#### WU-3.3: 추적 훅

마우스 이동·스크롤·창 크기 변경은 `schedulePointer`로 좌표만 다시 읽는다. 그 밖의 이벤트는 내용도 다시 읽는다.

```diff
--- a/packages/layout-editor/src/components/info/use-info-tracking.ts
+++ b/packages/layout-editor/src/components/info/use-info-tracking.ts
@@ -1,7 +1,14 @@
 import * as React from 'react';
 import { areStructuredValuesEqual } from 'layout-element/engine';
-import type { EditManager, EditManagerEvent, InsertPreviewDetail, LayoutPreviewDetail } from 'layout-element/react';
+import type {
+  EditManager,
+  EditManagerEvent,
+  EditManagerEventType,
+  InsertPreviewDetail,
+  LayoutPreviewDetail,
+} from 'layout-element/react';
 import { FRAME_GEOMETRY_EVENTS } from '../ruler';
+import { readInfoFrameContent, type InfoFrameContent } from './frame-content';
 import {
   readInfoFrameSize,
   readInfoPointer,
@@ -15,11 +22,20 @@
 /** 정보 패널의 실시간 값. */
 export type InfoTracking = {
   frameSize: InfoFrameSize | null;
+  content: InfoFrameContent | null;
   pointer: InfoPointer | null;
   insertPreview: InsertPreviewDetail | null;
 };
 
-const EMPTY_TRACKING: InfoTracking = { frameSize: null, pointer: null, insertPreview: null };
+const EMPTY_TRACKING: InfoTracking = { frameSize: null, content: null, pointer: null, insertPreview: null };
+
+/** 프레임 기하는 그대로지만 글자 수·이미지 배율을 바꾸는 이벤트. */
+const FRAME_CONTENT_EVENTS: readonly EditManagerEventType[] = [
+  'styleChange',
+  'imageMove',
+  'imageResize',
+  'imagePropertyChange',
+];
 
 type UseInfoTrackingParams = {
   /** 패널이 화면에 보일 때만 추적한다. */
@@ -48,10 +64,11 @@
 const isSameTracking = (a: InfoTracking, b: InfoTracking): boolean =>
   isSamePointer(a.pointer, b.pointer)
   && areStructuredValuesEqual(a.frameSize, b.frameSize)
+  && areStructuredValuesEqual(a.content, b.content)
   && areStructuredValuesEqual(a.insertPreview, b.insertPreview);
 
 /**
- * 프레임 크기·마우스 위치·그리는 중 크기를 추적한다.
+ * 프레임 크기·내용·마우스 위치·그리는 중 크기를 추적한다.
  *
  * 상태를 패널 안에 두어 마우스 이동이 `LayoutEditor`를 다시 렌더하지 않게 하고,
  * 모든 입력을 화면 프레임당 1회로 합쳐 값이 바뀐 때만 갱신한다.
@@ -76,6 +93,8 @@
     let client: { x: number; y: number } | null = null;
     let insertPreview: InsertPreviewDetail | null = null;
     let layoutPreview: LayoutPreviewDetail | null = null;
+    // 긴 스토리의 글자 수를 마우스 이동마다 다시 세지 않도록 내용은 필요할 때만 읽는다.
+    let contentStale = true;
     let lastTracking: InfoTracking = EMPTY_TRACKING;
     setTracking(EMPTY_TRACKING);
 
@@ -84,20 +103,26 @@
       const frames = resolveInfoFrames(manager);
       const next: InfoTracking = {
         frameSize: readInfoFrameSize(frames, layoutPreview),
+        content: contentStale ? readInfoFrameContent(frames) : lastTracking.content,
         pointer: client !== null ? readInfoPointer(manager, frames, client.x, client.y) : null,
         insertPreview,
       };
+      contentStale = false;
       if (isSameTracking(lastTracking, next)) return;
       lastTracking = next;
       setTracking(next);
     };
+    const schedulePointer = (): void => {
+      rafId ??= requestAnimationFrame(measure);
+    };
     const schedule = (): void => {
-      rafId ??= requestAnimationFrame(measure);
+      contentStale = true;
+      schedulePointer();
     };
     const clearPointer = (): void => {
       if (client === null) return;
       client = null;
-      schedule();
+      schedulePointer();
     };
     const handlePointerMove = (event: PointerEvent): void => {
       const scrollEl = scrollRef.current;
@@ -107,7 +132,7 @@
         && (event.buttons !== 0 || (event.target instanceof Node && scrollEl.contains(event.target)));
       if (!overCanvas && client === null) return;
       client = overCanvas ? { x: event.clientX, y: event.clientY } : null;
-      schedule();
+      schedulePointer();
     };
     const handleInsertPreview = (event: EditManagerEvent): void => {
       insertPreview = event.insertPreviewDetail ?? null;
@@ -132,23 +157,25 @@
     schedule();
 
     for (const type of FRAME_GEOMETRY_EVENTS) manager.addEventListener(type, resolveListener(type));
+    for (const type of FRAME_CONTENT_EVENTS) manager.addEventListener(type, schedule);
     manager.addEventListener('insertPreview', handleInsertPreview);
     window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true });
     window.addEventListener('blur', clearPointer);
     document.documentElement.addEventListener('pointerleave', clearPointer);
     const scrollEl = scrollRef.current;
-    scrollEl?.addEventListener('scroll', schedule, { passive: true });
-    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
+    scrollEl?.addEventListener('scroll', schedulePointer, { passive: true });
+    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedulePointer) : null;
     if (scrollEl !== null) observer?.observe(scrollEl);
 
     return () => {
       scheduleRef.current = () => {};
       for (const type of FRAME_GEOMETRY_EVENTS) manager.removeEventListener(type, resolveListener(type));
+      for (const type of FRAME_CONTENT_EVENTS) manager.removeEventListener(type, schedule);
       manager.removeEventListener('insertPreview', handleInsertPreview);
       window.removeEventListener('pointermove', handlePointerMove, { capture: true });
       window.removeEventListener('blur', clearPointer);
       document.documentElement.removeEventListener('pointerleave', clearPointer);
-      scrollEl?.removeEventListener('scroll', schedule);
+      scrollEl?.removeEventListener('scroll', schedulePointer);
       observer?.disconnect();
       if (rafId !== null) cancelAnimationFrame(rafId);
     };
```

#### WU-3.4: 내용 섹션

```diff
--- a/packages/layout-editor/src/components/pane/info-pane.tsx
+++ b/packages/layout-editor/src/components/pane/info-pane.tsx
@@ -38,6 +38,7 @@
   resolveInfoPageLabel,
   useInfoTracking,
   type InfoDocumentSpec,
+  type InfoFrameContent,
   type InfoFrameSize,
   type InfoPoint,
   type InfoSpecTarget,
@@ -65,7 +66,7 @@
 };
 
 /** `EditorMetadata.panelStates.info`에 저장하는 접기 상태. */
-type InfoPanelPersistedState = { specOpen?: boolean };
+type InfoPanelPersistedState = { contentOpen?: boolean; specOpen?: boolean };
 
 const MM_FRACTION_DIGITS = 2;
 const EMPTY_VALUE = '—';
@@ -193,6 +194,74 @@
         ))}
       </dl>
     </section>
+  );
+};
+
+type ContentRow = readonly [label: string, value: string, isProblem?: boolean];
+
+const formatCount = (count: number): string => count.toLocaleString('ko-KR');
+
+const resolveContentRows = (content: InfoFrameContent): readonly ContentRow[] => {
+  if (content.kind === 'text') {
+    const { frameChars, totalChars, oversetChars, isThreaded } = content;
+    return [
+      ['프레임', `${formatCount(frameChars)}자`],
+      [isThreaded ? '스토리' : '전체', `${formatCount(totalChars)}자`],
+      ['넘침', oversetChars === null ? '이어짐' : `${formatCount(oversetChars)}자`, (oversetChars ?? 0) > 0],
+    ];
+  }
+  const { baseDpi, scale } = content;
+  return [
+    ['유효 해상도', scale ? `${formatCount(scale.effectiveDpi)} dpi` : EMPTY_VALUE],
+    ['원본 해상도', `${formatCount(baseDpi)} dpi`],
+    ['가로 배율', scale ? `${formatCount(scale.scaleXPct)}%` : EMPTY_VALUE],
+    ['세로 배율', scale ? `${formatCount(scale.scaleYPct)}%` : EMPTY_VALUE],
+  ];
+};
+
+const CONTENT_KIND_LABEL: Record<InfoFrameContent['kind'], string> = { text: '텍스트', image: '화상' };
+
+type ContentSectionProps = {
+  content: InfoFrameContent | null;
+  open: boolean;
+  onOpenChange: (open: boolean) => void;
+};
+
+const ContentSection = ({ content, open, onOpenChange }: ContentSectionProps): React.ReactElement => {
+  const titleId = React.useId();
+  const Chevron = open ? ChevronDown : ChevronRight;
+  return (
+    <Collapsible
+      open={open}
+      onOpenChange={onOpenChange}
+      render={<section aria-labelledby={titleId} />}
+      className="p-2.5"
+    >
+      <CollapsibleTrigger className="flex w-full items-center gap-2 py-1 text-xs text-foreground">
+        <span id={titleId} className="shrink-0 font-semibold">내용</span>
+        <span className="ml-auto truncate text-[11px] text-muted-foreground">
+          {content ? CONTENT_KIND_LABEL[content.kind] : null}
+        </span>
+        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
+      </CollapsibleTrigger>
+      <CollapsibleContent className="pt-2">
+        {/* 선택이 바뀌어도 아래 면 규격이 움직이지 않도록 항상 두 줄 높이를 유지한다. */}
+        {content ? (
+          <dl className="grid grid-cols-2 grid-rows-2 gap-x-4 gap-y-1 text-xs">
+            {resolveContentRows(content).map(([label, value, isProblem]) => (
+              <div key={label} className="flex min-w-0 items-baseline justify-between gap-2">
+                <dt className="shrink-0 text-muted-foreground">{label}</dt>
+                <dd className={cn('truncate font-mono tabular-nums', isProblem ? 'text-destructive' : 'text-foreground')}>
+                  {value}
+                </dd>
+              </div>
+            ))}
+          </dl>
+        ) : (
+          <p className="grid grid-rows-2 gap-y-1 text-xs text-muted-foreground">텍스트나 화상 프레임을 하나 선택하면 표시됩니다.</p>
+        )}
+      </CollapsibleContent>
+    </Collapsible>
   );
 };
 
@@ -294,7 +363,7 @@
  * 읽기 전용 정보 패널.
  *
  * 위쪽 계기판(상태 줄 + 2×2 칸)은 항상 같은 자리와 높이를 유지하고, 그리는 중에는
- * 아래 두 칸의 내용만 바뀐다. 면 규격은 그 아래 스크롤 영역에서 접을 수 있다.
+ * 아래 두 칸의 내용만 바뀐다. 내용과 면 규격은 그 아래 스크롤 영역에서 접을 수 있다.
  */
 export const InfoPane = ({
   pageData,
@@ -308,7 +377,7 @@
 }: InfoPaneProps): React.ReactElement => {
   const manager = useEditManagerContext();
   const { bleed: showBleed } = useEditorFeatures();
-  const { frameSize, pointer, insertPreview } = useInfoTracking({
+  const { frameSize, content, pointer, insertPreview } = useInfoTracking({
     enabled: sidebarOpen,
     manager,
     scrollRef,
@@ -348,7 +417,12 @@
           <ReadoutCell {...subject.secondary} live={subject.live} />
         </div>
       </div>
-      <div className="min-h-0 flex-1 overflow-y-auto">
+      <div className="min-h-0 flex-1 divide-y overflow-y-auto">
+        <ContentSection
+          content={content}
+          open={panelState?.contentOpen ?? true}
+          onOpenChange={(contentOpen) => setPanelState({ ...panelState, contentOpen })}
+        />
         <SpecSection
           spec={spec}
           showBleed={showBleed}
```

```diff
--- a/packages/layout-editor/src/components/pane/info-pane.test.tsx
+++ b/packages/layout-editor/src/components/pane/info-pane.test.tsx
@@ -2,6 +2,7 @@
 import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
 import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
 import type { DocumentData, EditManager, EditManagerEvent, EditManagerEventType, LayoutFrameElement } from 'layout-element/react';
+import { TextFrameEngine } from 'layout-element/react';
 import { EditManagerProvider } from '../../contexts/edit-manager-context';
 import { FeaturesProvider } from '../features/features-context';
 import { resolveFeatures } from '../features/features';
@@ -25,7 +26,7 @@
   clientX: 0, clientY: 0, pageRect: new DOMRect(0, 0, 420, 594),
 };
 
-const setup = (patch: Partial<InfoPaneProps> = {}, bleed = true) => {
+const setup = (patch: Partial<InfoPaneProps> = {}, bleed = true, selectedLayouts: LayoutFrameElement[] = []) => {
   const listeners = new Map<EditManagerEventType, Set<(event: EditManagerEvent) => void>>();
   const canvas = document.createElement('div');
   const page = document.createElement('div');
@@ -37,7 +38,7 @@
   const resolvePageAtPoint = vi.fn(() => page);
   const manager = {
     textEditMode: false, imageEditMode: false, focusedTextFrame: null, focusedNote: null,
-    noteEditSession: null, focusedImage: null, selectedLayouts: [],
+    noteEditSession: null, focusedImage: null, selectedLayouts,
     resolvePageAtPoint,
     screenPxToMm: (px: number) => px / 2,
     addEventListener: (type: EditManagerEventType, listener: (event: EditManagerEvent) => void) => {
@@ -322,6 +323,26 @@
     expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '10']);
   });
 
+  it('텍스트 프레임의 글자 수와 넘침을 표시하고, 마우스 이동에서는 다시 세지 않는다', () => {
+    const engine = Object.create(TextFrameEngine.prototype) as TextFrameEngine;
+    const readTotal = vi.fn(() => 1234);
+    Object.defineProperties(engine, {
+      totalChars: { get: readTotal }, visibleChars: { value: 1000 }, plainText: { value: '' },
+      contentFrom: { value: 0 }, isThreadTail: { value: true }, isThreadtextFrame: { value: false },
+    });
+    const frame = document.createElement('x-layout-frame') as LayoutFrameElement;
+    Object.defineProperty(frame, 'engine', { value: { contentElement: engine } });
+    const { canvas, move, emit } = setup({}, true, [frame]);
+    emit({ type: 'layoutSelectionChange' });
+    expect(valueOf('내용', '프레임')).toBe('1,000자');
+    expect(valueOf('내용', '넘침')).toBe('234자');
+    readTotal.mockClear();
+    move(canvas, 160, 100);
+    expect(readTotal).not.toHaveBeenCalled();
+    emit({ type: 'styleChange' });
+    expect(readTotal).toHaveBeenCalledTimes(1);
+  });
+
   it('0.01mm 미만의 포인터 미세 이동에서는 불필요하게 다시 렌더하지 않는다', () => {
     const { canvas } = setup();
     const onRender = vi.fn();
```

### 문서 (각 Phase에 포함)

| 파일 | Phase | 변경 |
| --- | --- | --- |
| `DESIGNS.md` §6.2 | 1 | 아래 "정보 계기판" 행 추가 |
| `docs/editor-manual.md` §8.0 | 1 | 섹션 표를 상태 줄·포인터·크기·배치·면 규격 기준으로 다시 쓰고, 그리는 중에는 아래 두 칸이 바뀐다고 설명. 접기 설명 추가 |
| `docs/editor-manual.md` §8.0 | 2 | 회전 표시와 면 설정 버튼 추가 |
| `docs/editor-manual.md` §8.0 | 3 | 내용 섹션 추가. 글자 수에 줄바꿈을 세지 않는다는 점과 `이어짐`의 뜻을 적는다. "값은 모두 mm" 문장을 정정 |
| `packages/layout-editor/docs/PANEL_REGISTRY.md` §9 | 1·3 | `info-pane.test.tsx` 설명 갱신, `frame-content.test.ts` 행 추가 |
| `packages/layout-editor/AGENTS.md`, `docs/ARCHITECTURE.md` | 3 | `info/` 설명에 `frame-content` 추가 |

```markdown
| 정보 계기판 | 상태 줄 `h-8 bg-card px-2.5 text-xs`, 칸 `grid grid-cols-2 gap-px bg-border` 안에 `bg-card px-2.5 py-2`, 칸 제목 `text-[11px] text-muted-foreground` + 아이콘 `size-3.5`, 값 `text-xs font-mono tabular-nums`. 모든 상태에서 칸 수와 높이를 유지하고, 조작 중인 값은 `text-primary` |
```

---

## 5. 검증 (Definition of Done)

### 5.1 체크리스트 (Phase마다)

- [ ] `packages/layout-editor`: `pnpm tsc --noEmit`, `pnpm vitest run` 통과
- [ ] `apps/cts/layout`·`apps/dtp/layout`: `pnpm tsc --noEmit` 통과
- [ ] 해당 Phase의 문서 갱신
- [ ] §5.3의 해당 항목을 확인했거나 "미검증"으로 보고

### 5.2 요구사항 ↔ 필수 테스트

| Phase | 요구사항 | 테스트 |
| --- | --- | --- |
| 1 | 그리는 중에도 칸 구성이 같다 | `info-pane.test.tsx` |
| 1 | 단위 없는 값, 여백·도련 표, 도련 숨김, 접기 저장 | `info-pane.test.tsx` |
| 1 | 공통 역할과 혼합 역할 | `frame-info.test.ts` |
| 2 | 회전 값·프리뷰·혼합 | `frame-info.test.ts`, `info-pane.test.tsx`(표시) |
| 2 | 버튼이 표시 중인 면을 열고, 콜백이 없으면 숨는다 | `info-pane.test.tsx`, `document-spec.test.ts`(면 id 대체) |
| 3 | 문단 경계·문단 중간·스레드의 넘침 | `frame-content.test.ts` |
| 3 | 유효 해상도·배율, 원본 크기 없음 | `frame-content.test.ts`, 기존 `image-rules.test.ts`(회귀) |
| 3 | 마우스 이동 때 다시 세지 않는다 | `info-pane.test.tsx` |

`LayoutEditor`가 버튼에서 실제 다이얼로그를 여는 배선은 자동 테스트가 없다. M6으로 확인한다. jsdom은 레이아웃을 계산하지 않으므로 높이와 잘림도 브라우저에서만 확인할 수 있다.

### 5.3 수동 브라우저 확인

| # | Phase | 확인 |
| --- | --- | --- |
| M1 | 1 | 프레임·직선을 그리거나 안내선을 끄는 동안 계기판의 자리와 높이가 변하지 않는다. |
| M2 | 1 | 폭 320·400·560px에서 값이 잘리지 않는다. CTS 신문 판형과 이름이 긴 마스터도 확인한다. |
| M3 | 1 | 라이트·다크 모드에서 모두 읽기 쉽다. |
| M4 | 1 | 접은 뒤 저장하고 문서를 다시 열면 접힌 상태가 유지된다. |
| M5 | 2 | 프레임을 회전하는 동안 각도가 실시간으로 바뀌고 속성 패널의 값과 같다. |
| M6 | 2 | 일반 면과 양면 마스터의 오른쪽 슬롯에서 버튼이 올바른 대상을 연다. CTS에는 버튼이 없다. |
| M7 | 3 | 글자를 입력하거나 프레임·글자 크기를 바꾸면 글자 수와 넘침이 바로 갱신된다. 스레드도 확인한다. |
| M8 | 3 | 화상을 확대하거나 교체하면 해상도와 배율이 갱신되고 프리플라이트 값과 같다. |
| M9 | 3 | 긴 스토리를 선택한 채 마우스를 빠르게 움직여도 버벅이지 않는다. |

---

## 6. 초안 검증 기록 (2026-12-24)

저장소 밖 임시 사본에 §4의 코드를 Phase 순서대로 적용해 확인했다.

| 항목 | Phase 1 | Phase 2 | Phase 3 |
| --- | --- | --- | --- |
| `layout-editor` 타입 체크 | 오류 0건 | 오류 0건 | 오류 0건 |
| 테스트 | 전체 1,152건 통과 | 관련 33건 통과 (전체는 미실행) | 전체 1,162건 통과 |

- **타입 체크 방식:** 임시 사본이라 `@types/node` 경로만 별도로 지정했다.
- **간헐 실패:** Phase 3 전체 실행 중 한 번 `layout-editor-toc-undo.integration.test.tsx` 1건이 실패했다. 단독 실행 3회와 전체 재실행에서는 통과했다. 선행 계획에도 간헐 실패로 기록된 테스트이며 원인은 확인하지 않았다.
- **Phase 2 테스트 시점:** 33건을 통과한 뒤 `pageId` 타입을 `string | null`로 고쳤다. 고친 코드는 타입 체크와 Phase 3 전체 테스트로 확인했다.
- **렌더 확인:** 실제 `theme.css`와 앱 폰트, 폭 320px, 모의 데이터로 6개 상태를 확인했다. 계기판 높이는 모두 180px, 면 규격의 위치도 모두 같았고 잘린 값은 없었다. 세 자리 여백, 신문 판형, 다크 모드를 포함한다.

**미확인:** 실제 편집기 화면, 두 앱의 타입 체크와 테스트, 저장 후 접기 상태 복원, 320px 외의 폭, 포인터 값이 채워진 프레임 좌표 칸, 긴 마스터 이름.

---

## 7. 리스크

| 리스크 | 대응 |
| --- | --- |
| 넘침 수가 프리플라이트와 다르게 보인다(예: 100자와 104자, 18자와 미검출). | 정보 패널 값이 실제 숨은 글자 수다. 프리플라이트는 §1.1의 별도 결함으로 다룬다. |
| 재조판이 이벤트보다 늦게 끝나면 글자 수가 잠시 이전 값일 수 있다. | 문서 데이터가 갱신되면 다시 읽는다. M7에서 확인하고, 남으면 재조판 완료 시점의 이벤트를 찾아 구독한다. |
| 선택이 없을 때 `—`인 칸이 많아 비어 보인다. | 자리를 고정하기 위한 의도한 동작이다. |
| 섹션이 늘어 낮은 창에서 면 규격이 가려진다. | 계기판 아래만 스크롤되고 각 섹션을 접을 수 있다. |

---

## 8. 필요한 승인

1. §2의 화면 구성과 구현 착수(Phase 1~3 전부 또는 일부).
2. 커밋은 별도 지시가 있을 때만 한다.

---

## 9. 구현 기록 (2026-12-24)

Phase 1~3 전체를 계획 순서대로 적용했다. 커밋은 하지 않았다.

### 9.1 작업 내역

| WU | 상태 | 내용 |
| --- | --- | --- |
| WU-1.1 | 완료 | `frame-info.ts`에 `FrameRole` import·`InfoFrameSize.role` 추가(`commonValue`), `frame-info.test.ts`에 역할 혼합 케이스 반영 |
| WU-1.2 | 완료 | `info-pane.tsx`를 고정 계기판(상태 줄 + 2×2 칸)과 접이식 `면 규격`(`@publix/ui` `Table`, 용지 이름 `findPresetName`, 역할 `frameRoleLabel`)으로 전면 교체. `useEditorPanelState('info')`에 `specOpen` 저장. `info-pane.test.tsx`를 새 구조에 맞게 갱신하고 접기 상태 저장·계기판 유지 단언 추가 |
| Phase 1 문서 | 완료 | `DESIGNS.md` §6.2에 "정보 계기판" 행 추가, `docs/editor-manual.md` §8.0 재작성, `packages/layout-editor/docs/PANEL_REGISTRY.md` §9 갱신 |
| WU-2.1 | 완료 | `frame-info.ts`에 `rotationDeg`(프리뷰 우선, `roundMm`, 혼합 null) 추가, `document-spec.ts`에 `pageId` 추가, 두 테스트 갱신·회전 테스트 추가 |
| WU-2.2 | 완료 | `info-pane.tsx`에 회전 각도 표시(`회전 15.00°`·`회전 혼합`)와 면 설정 버튼(`onEditSpec` 조건부 노출) 추가, `layout-editor.tsx`에 `handleEditInfoSpec`(일반 면→`handleEditPageSpec`, 마스터→슬롯 인덱스로 `handleEditMasterSpec`) 및 `resolvedFeatures.pages` 게이트 배선. `info-pane.test.tsx`에 버튼·회전 테스트 추가 |
| Phase 2 문서 | 완료 | `docs/editor-manual.md` §8.0에 회전 표시·면 설정 버튼 설명 추가 |
| WU-3.1 | 완료 | `lib/image-scale-metrics.ts` 신규(`computeImageScaleMetrics`·`ImageScaleMetrics`), `image-rules.ts`가 공용 모듈을 import하도록 변경(계산식 불변) |
| WU-3.2 | 완료 | `components/info/frame-content.ts` 신규(텍스트 글자 수·넘침, 화상 유효 해상도·배율), 실제 엔진 조판 기반 `frame-content.test.ts` 7건 추가, `components/info/index.ts` export |
| WU-3.3 | 완료 | `use-info-tracking.ts`에 `content` 추적과 `FRAME_CONTENT_EVENTS`(`styleChange`·`imageMove`·`imageResize`·`imagePropertyChange`) 구독 추가. 마우스 이동·스크롤·ResizeObserver는 `schedulePointer`로 좌표만 재계산(`contentStale`) |
| WU-3.4 | 완료 | `info-pane.tsx`에 항상 두 줄 높이의 `내용` 섹션(`contentOpen` 저장) 추가, `info-pane.test.tsx`에 글자 수·넘침 표시 및 마우스 이동 시 재계산 방지 테스트 추가 |
| Phase 3 문서 | 완료 | `docs/editor-manual.md` §8.0에 내용 섹션·줄바꿈 미포함·`이어짐` 설명 및 "값은 모두 mm" 문장 정정, `PANEL_REGISTRY.md` §9에 `frame-content.test.ts` 행 추가, `layout-editor/AGENTS.md`·`docs/ARCHITECTURE.md`의 `info/` 설명에 `frame-content` 추가 |

### 9.2 검증 결과

| 항목 | 결과 |
| --- | --- |
| `packages/layout-editor` `pnpm tsc --noEmit` | 통과 (오류 0건) |
| `packages/layout-editor` `pnpm vitest run` | 통과 (115파일, 1,166건) |
| `apps/cts/layout` `pnpm tsc --noEmit` | 통과 |
| `apps/dtp/layout` `pnpm tsc --noEmit` | 통과 |
| 관련 단위 테스트 | `frame-info.test.ts` 9건 · `document-spec.test.ts` 7건 · `frame-content.test.ts` 7건 · `info-pane.test.tsx` 18건 · `image-rules.test.ts` 2건 |

- **§5.3 수동 브라우저 확인(M1~M9): 미검증.** jsdom은 레이아웃을 계산하지 않으므로 실제 편집기 화면의 높이·잘림, 회전 드래그 실시간 표시, 마스터 슬롯 다이얼로그 배선, 저장 후 접기 상태 복원, 긴 스토리 이동 성능은 브라우저에서 확인해야 한다.
- **`layout-element`·앱·API·DB·DTO 수정 0건, 의존성 추가 0건, dist 빌드 미실행.** `layout-element`의 기존 dist 타입 선언에 필요한 멤버(`isThreadTail`·`isThreadtextFrame`·`totalChars`·`visibleChars`·`contentFrom`·`plainText`·`ImageEngine.data`·`displayRect`)가 있음을 확인했고, 테스트가 실제 dist를 통해 통과했다.
- **계획 범위 밖 발견:** 없음(넘침 문단 경계 결함은 §1.1의 기존 별도 결함으로 유지).

### 9.3 독립 검증 기록 (2026-12-24, 구현 에이전트 외부)

구현 보고에 대한 별도 검증을 수행했다. 코드 계약·엔진 의미론·배선·테스트·타입 체크·문서 갱신을 전수 확인했고, 실제 브라우저(Chromium + 실제 Tailwind 4.3.2 테마 CSS + 실제 `layout-element` dist)에서 패널을 렌더해 계기판 높이·잘림·내용 표시를 실측했다.

**검증 범위와 결과**

| 항목 | 결과 |
| --- | --- |
| §4 WU 코드 ↔ 계획 일치 | 일치. `frame-info`·`document-spec`·`frame-content`·`use-info-tracking`·`info-pane`·`image-scale-metrics`·`layout-editor.tsx` 배선 모두 계획 코드와 동일 |
| 엔진우선주의 | 위반 없음. 글자 수·넘침은 `TextFrameEngine` 게터(`totalChars`·`visibleChars`·`contentFrom`·`plainText`·`isThreadTail`·`isThreadtextFrame`)만 사용, 해상도·배율은 `computeImageScaleMetrics` 단일 소스(프리플라이트와 byte-identical 이동), 면 규격은 `resolve*SpecTargetContext` 재사용. mm 계산 공식의 신규 중복 없음 |
| 중복 구현 | 없음. `formatMasterSlotSuffix`·`findPresetName`·`frameRoleLabel` 재사용 확인 |
| 넘침 공식 정합성 | `thread-engine` 의미론과 대조 확인 — 모든 스레드 프레임이 story 전체를 소유, `contentFrom`은 개행 포함 plain 오프셋이므로 `countChars(plainText.slice(0, contentFrom))` 공식이 정확. 소진·숨김 프레임 엣지 케이스도 0/`이어짐`으로 수렴 |
| `layout-element` 0건 수정 | 사실. 서브모듈의 미커밋 변경(grid-calculator·block-boundary 등)은 이 계획과 무관한 별도 작업이며 dist로 소비 |
| `pnpm tsc --noEmit` | `packages/layout-editor`·`apps/cts/layout`·`apps/dtp/layout` 모두 통과 |
| `pnpm vitest run` | 115파일, 1,166건 전체 통과 (§9.2 기록과 정확히 일치) |
| 계획 문서 갱신 | `DESIGNS.md` §6.2·`editor-manual.md` §8.0·`PANEL_REGISTRY.md` §9·`AGENTS.md`·`ARCHITECTURE.md` 모두 계획대로 갱신 확인 |

**실브라우저 실측 (임시 vite 하네스, 실제 컴포넌트·테마 CSS·엔진 dist)**

- 계기판 높이 **모든 상태 180px**: 선택 없음·직선 그리는 중·세로 안내선·본문(회전 15°)·다크 모드·텍스트 내용·화상 내용, 폭 320/400/560px (D-01, M1·M2 해당)
- 320px 폭에서 `.truncate` 잘림 0건 (M2 해당)
- `넘침` 1자 이상일 때 `destructive` 색(rgb(215,55,63)) 확인 (§2.2 내용 표의 색 계약)
- 다크 모드 렌더 정상 (M3 해당)
- `insertPreview`(직선) 이벤트 → `직선 그리는 중` 실시간 전환 확인

**발견·수정 1건 (D-13 위반)**

| # | 문제 | 수정 |
| --- | --- | --- |
| F-1 | `내용` 섹션의 값 행이 `items-baseline` 정렬 — 라벨(산스)과 값(`font-mono`)의 기준선 차이로 행 높이가 1rem(16px)보다 1px 커져, 내용 표시 상태(2행=38px)와 힌트 문구 상태(36px)의 섹션 높이가 2px 달랐다. 선택을 바꾸면 아래 `면 규격`이 2px 밀려 D-13("선택을 바꿔도 아래 면 규격이 움직이지 않는다") 위반. 실측으로 확인 | `info-pane.tsx` `ContentSection` 행 정렬을 `items-baseline` → `items-center`로 변경. 행 높이가 폰트와 무관하게 정확히 1rem이 되어 두 상태 모두 44px(본문)로 동일해짐. 수정 후 실브라우저 재실측으로 전 상태 동일 높이 확인 |

수정 후 전체 테스트 1166건·타입 체크 3개 패키지 모두 통과.

**여전히 미검증(실제 편집기 앱 필요):** M4(저장 후 접기 상태 복원), M5(회전 드래그 실시간), M6(면 설정 다이얼로그 배선), M7(실문서 글자 수 갱신), M8(프리플라이트와 값 일치), M9(긴 스토리 이동 성능). 계획 §7의 리스크 대응(재조판 지연 시 글자 수 갱신)도 앱 화면에서만 최종 확인 가능하다.

### 9.4 2차 독립 검증 및 수정 로그 (2026-12-24)

전문 검증 에이전트 3명(엔진·도메인 의미론 / UI·접근성·DESIGNS.md / 테스트 실효성)을 병렬로 위임해 전체 구현을 재검증하고, 발견된 모든 사항(경미·사소·미흡 포함)을 직접 수정했다. 커밋은 하지 않았으며 `packages/layout-element`는 수정하지 않았다(`AGENTS.md` 승인 규칙 준수).

#### 수정 내역

| # | 영역 | 파일 | 발견 문제 | 수정 내용 |
| --- | --- | --- | --- | --- |
| V-1 | 엔진·성능 | `components/info/use-info-tracking.ts` | `handleInsertPreview`·`handleLayoutPreview`(순수 이동/회전)·`previewScale`(줌) 변경이 모두 `schedule()`을 호출해 `contentStale = true`가 되어, 그리기·이동·회전·줌 rAF마다 글자 수·해상도를 재계산(D-12 위반) | `handleInsertPreview`와 `previewScale` 전용 `useEffect`는 `schedulePointer()`로 분리. `handleLayoutPreview`는 `isSamePreviewSize`로 크기·배치 변화가 없을 때 `schedulePointer()` 호출 |
| V-2 | 엔진 | `components/info/frame-info.ts` | `readInfoFrameSize`가 `layoutPreview.position === 'absolute'` 리사이즈 프리뷰의 `width`/`height`를 무시해 걸침·절대 프레임 리사이즈 중 mm 값이 멈춤 | `preview?.position === 'absolute'`일 때 `preview.width`/`preview.height`를 읽도록 수정 |
| V-3 | 엔진 | `components/info/frame-info.ts` | 회전 각도 `360°`/`-360°`/`359.999°`/`-0.001°`/`NaN`/`Infinity`가 그대로 노출되거나 `회전 —`으로 표시됨 | `normalizeRotationDeg`(`FULL_TURN_DEG = 360`)로 반올림·360° 배수·비유한 값을 `0`으로 정규화 |
| V-4 | 중복 제거 | `components/ruler/ruler-geometry.ts`, `use-guide-interaction.ts`, `info/frame-info.ts`, `info/use-info-tracking.ts` | `roundMm`이 `frame-info.ts`와 `use-guide-interaction.ts`에 중복 정의되고 `-0` 미정규화 | `roundMm`을 `ruler-geometry.ts` 단일 소스로 이동하고 `rounded === 0 ? 0 : rounded` 정규화 추가. `frame-info.ts`의 pass-through 재수출 제거(`RULES.md#barrels`) |
| V-5 | 엔진 | `components/info/frame-content.ts`, `pane/info-pane.tsx` | `contentFrom < 0` 방어 없음. 숨김 처리된 스레드 마지막 프레임에서 엔진이 `isThreadTail = false`를 반환해 실제로는 숨김인데 `이어짐`으로 오표시 | `Math.max(0, engine.contentFrom)` 가드 추가. `frameEngine.visible === false`인 스레드 비중간 프레임은 `isHiddenThreaded`로 구분해 `숨김` 표시 |
| V-6 | 배선 | `components/layout-editor.tsx` | `handleEditInfoSpec`가 `editingContextRef.current` 대신 리액트 state `editingContext`를 읽고, `findIndex === -1`일 때 `Math.max(0, -1)`로 조용히 슬롯 `0`을 엶 | `editingContextRef.current`를 읽고 `slotIndex < 0`이면 조기 종료하도록 수정 |
| V-7 | 배럴 | `components/pane/info-pane.tsx` | `../frame/paper-size` deep import로 `../frame` 배럴 우회(`RULES.md#barrels`) | `../frame` 배럴 import로 변경 |
| V-8 | UI·레이아웃 | `components/pane/info-pane.tsx` | `ContentSection` 빈 안내 `<p className="grid grid-rows-2">`가 2줄로 감싸지면 36px → 68px(+32px) 점프(D-13 위반 위험). `ReadoutCell`·`SpecSection` 크기 행이 `items-baseline` 잔존으로 산스/모노 기준선 차이에 따른 1~2px 흔들림 위험(F-1과 동일) | 빈 안내를 `h-9 line-clamp-2 text-xs leading-4`로 고정(`EMPTY_CONTENT_HINT` 상수화). `ReadoutCell`·`ContentSection` 값 행을 `h-4 items-center leading-4`로, `ReadoutCell` 제목 줄을 `h-4 leading-4`로, `SpecSection` 크기 행을 `items-center`로 통일. `ContentSection` 빈 `content`일 때 불필요한 빈 `<span>` 제거 |
| V-9 | UI·토큰·접근성 | `components/pane/info-pane.tsx` | 면 설정 `<Button>`의 중복 `size-6`/`size-3.5` 오버라이드, 코너 `<TableHead>`의 `scope="col"` 누락, 읽기 전용 `<TableRow>`의 hover 강조, 잘릴 수 있는 텍스트(`subject.label`·`spec.label`·`presetName`·값 `<dd>`·빈 안내)의 `title` 누락, `rotationDeg` 비유한 방어 미흡 | 중복 크기 클래스 제거(`@publix/ui` 토큰 사용), 코너 `<TableHead scope="col">`·본문/헤더 `<TableRow className="hover:bg-transparent">` 추가, 모든 `truncate` 텍스트에 `title` 부여, `rotationNote` 비유한 가드 추가 |
| V-10 | 상태 | `components/panel/panels-state-context.tsx`, `pane/info-pane.tsx` | `setPanelState({ ...panelState, ... })`가 같은 렌더 틱의 연속 호출(`contentOpen`+`specOpen`)에서 stale closure로 서로의 키를 덮어쓸 위험 | `useEditorPanelState`에 함수형 업데이터 지원(`panelStatesRef` 즉시 동기화, 외부 `onPanelStateChange` 시그니처 유지)하고 `InfoPane`이 업데이터를 사용하도록 수정 |
| V-11 | 테스트 | `components/pane/info-pane.test.tsx` | `TextFrameEngine` 목이 `plainText: ''`, `contentFrom: 0`으로 우회됨. 화상 내용·`스토리`/`이어짐`/`숨김`·`text-destructive`·`contentOpen` 병합/복원·맞쪽 헤더·4방향 도련·빈 문서·마스터 슬롯 `onEditSpec`·직선/다중 혼합·`pointer.frame`/면 라벨·가로 안내선/음수 `pxPerMm`·강조색/우선순위·`layoutPreview.rotation`·360° 정규화·`insertPreview`/순수 이동 `layoutPreview`/스크롤/줌 재계산 방지·나머지 3종 `FRAME_CONTENT_EVENTS`·`items-center`/`h-9` 회귀 전부 누락. `manager` 목 3회 중복 | 공통 `setup()`/`makeFrame()`/`makeTextEngine()`/`makeImageEngine()`으로 통합하고 위 시나리오 전체(총 23건)를 단언하도록 재작성. 마운트 직후 초기 rAF를 `setup()`에서 플러시 |
| V-12 | 테스트 | `components/info/frame-info.test.ts` | `isLine`·`rotationDeg` 정규화(`-0`·`360`·`NaN`)·`preview.rotation: undefined`·다른 대상 프리뷰 무시·절대 프리뷰 리사이즈 미검증 | 해당 단위 테스트 추가(총 10건) |
| V-13 | 테스트 | `components/info/frame-content.test.ts` | 3단 스레드·넘침 0 꼬리·빈 프레임·이모지(UTF-16)·숨김 스레드·Y축 제한 DPI·`originalHeight` 누락/0·공백 URL·표 프레임·표시 크기 0·비정상 `dpi`(기본값 `DEFAULT_IMAGE_DPI=72`)·반올림/1 dpi 하한 미검증 | 해당 실제 엔진 조판 테스트 추가(총 10건) |
| V-14 | 테스트 | `components/info/document-spec.test.ts` | 맞쪽 여백·도련 정확한 대칭값·정상 경로 `pageId`·없는 마스터·1/3슬롯 마스터 라벨·`resolveInfoPageLabel` 분기 미검증 | 해당 테스트 추가(총 7건) |
| V-15 | 테스트 | `components/panel/panels-state-context.test.tsx`, `lib/preflight/rules/image-rules.test.ts`, `panel-registry.test.ts`, `apps/cts/layout/.../panel-registrations.test.ts` | 함수형 업데이터 동시 호출 테스트 없음, `image-rules.test.ts` 제목(`6 rules`→`7 rules`)·`details` 단언 미흡, 레지스트리 테스트 설명에서 `index`·`cross-references`·`book` 누락 | 테스트·단언·설명 갱신 |
| V-16 | 문서 | `DESIGNS.md`, `docs/editor-manual.md`, `packages/layout-editor/AGENTS.md`, `packages/layout-editor/docs/PANEL_REGISTRY.md` | 매뉴얼의 "숫자는 소수 둘째 자리" 오기(단·행·글자 수·해상도·배율은 정수), `숨김`·면 설정 다이얼로그 언급 누락, 캡션 탭 목록 누락, `AGENTS.md` `BUILTIN_PANELS` 3개 누락, `DESIGNS.md` §6.2 예외·고정 높이 규칙 미기재, `PANEL_REGISTRY.md` 테스트 설명 불일치 | 문서 4종 모두 실제 코드·테스트와 일치하도록 정정 |

#### 작업 트리 상태 정정 (`packages/layout-element`)

> 앞선 §1.1·§9.2·§9.3은 "`packages/layout-element` 0건 수정·`dist` 미빌드·문단 경계 넘침 결함 미수정"으로 적혀 있으나, 현재 작업 트리 확인 결과 별도 작업으로 `packages/layout-element/src/engine/text-frame-engine.ts:4091-4100`에 블록 경계 넘침 수정(`if (clampFrom < 0) this._overflow += blockTotalChars - flatIdxInBlock;`)이 반영돼 있고 `packages/layout-element/dist/layout-element-react.mjs`도 `11:08` 기준으로 해당 수정이 포함된 상태다(`packages/layout-editor/src/lib/preflight/rules/block-boundary-overset.test.ts` 역시 그 별도 수정용 테스트).
> 다만 §1.1 표의 긴 단일 문단 불일치(실제 숨은 글자 100자 vs `overflow` 104자) 때문에 정보 패널의 `totalChars - placedBefore - frameChars` 계산식은 계속 유지한다. 이번 검증에서는 `packages/layout-element`를 건드리지 않았다.

#### 범위 외 / 후속 검토 사항

- `components/page/index.ts` 배럴 미존재(`document-spec.ts`의 `../page/page-focus` import)는 기존 구조 문제로 이번 범위에서 제외.
- `packages/layout-editor` 내 `ruler/canvas-ruler.tsx`·`preflight/rules/*.ts`에 인라인된 `Math.round(... * 100) / 100`·`toFixed(2)` 및 `preflight`의 `DPI` 대문자 표기는 기존 코드라 이번 변경 범위 밖으로 유지.
- `frame-content.ts`의 UTF-16 코드 유닛 계산은 엔진 `totalChars`/`visibleChars`와 일치(차감식 정합). 사용자 체감 그래핌/코드포인트 개수가 필요하면 `TextFrameEngine` 선행 변경이 필요.

#### 2차 검증 결과

| 항목 | 결과 |
| --- | --- |
| `packages/layout-editor` `pnpm tsc --noEmit` | 통과 (오류 0건) |
| `apps/cts/layout` `pnpm tsc --noEmit` | 통과 (오류 0건) |
| `apps/dtp/layout` `pnpm tsc --noEmit` | 통과 (오류 0건) |
| `packages/layout-editor` `pnpm vitest run` | 통과 (**115파일, 1,176건** — 기존 1,166건 + 신규/보강 10건) |
| `apps/cts/layout` `panel-registrations.test.ts` | 통과 (4건) |
| `apps/dtp/layout` `panel-registrations.test.ts` | 통과 (5건) |
| `block-boundary-overset.test.ts` (별도 작업 테스트) | 통과 (4건) |

- **수동 브라우저 확인(M4~M9): 여전히 미검증** (실제 편집기 앱 실행 필요).

### 9.5 3차 전문 검증 및 수정 로그 (2026-12-24)

전문 검증 에이전트 3명(엔진·도메인 / UI·접근성·`DESIGNS.md` / 테스트·문서)을 병렬로 위임해 §9.1~§9.4 완료 보고를 배제하고 현재 작업 트리의 실제 코드·테스트·문서를 전수 재검증했다. 확인된 모든 사항(중간·경미·사소 포함)을 직접 수정했다. 커밋은 하지 않았고 `packages/layout-element`는 수정하지 않았다.

#### 수정 내역

| # | 영역 | 파일 | 발견 문제 | 수정 내용 |
| --- | --- | --- | --- | --- |
| W-1 | 중복 제거 | `lib/image-scale-metrics.ts`, `components/info/frame-content.ts` | `readImageContent`가 `computeImageScaleMetrics` 내부의 4항 양수 측정 가능 가드를 중복 구현. 배율→% 변환 상수 `100` 인라인 | `ImageScaleMetrics`에 `isMeasurable: boolean` 및 `PERCENT_MULTIPLIER = 100`을 추가해 단일 소스로 통합. `readImageContent`는 `metrics.isMeasurable`을 직접 사용 |
| W-2 | 성능·일관성 | `components/info/frame-content.ts` | 중간 스레드 프레임(`isThreadTail === false`)에서도 `plainText.slice(0, contentFrom)` 전체 prefix 스캔 실행. `(engine.data.url ?? '').trim()` 방어가 `image-rules.ts`와 불일치. `instanceof` 이후 불필요한 `frameEngine?.visible` 옵셔널 체인 | `placedBefore` 계산을 `engine.isThreadTail` 분기 내부로 이동. `(engine.data.url ?? '').trim()` 및 `if (content instanceof TextFrameEngine && frameEngine)`로 정리 |
| W-3 | 배럴·상수 | `components/pane/info-pane.tsx`, `apps/cts/layout/src/components/panels/panel-registrations.ts` | `info-pane.tsx`가 `../../contexts` 배럴을 우회해 deep import(`../../contexts/edit-manager-context`). `apps/cts/layout`이 `INFO_PANEL_KEY` 대신 매직 문자열 `'info'` 사용 | `../../contexts` 배럴 import로 변경. `AD_PANEL_KEYS`에서 `@publix/layout-editor`의 `INFO_PANEL_KEY` 참조 |
| W-4 | UI·접근성 | `components/pane/info-pane.tsx` | 양쪽 `CollapsibleTrigger`에 `cursor-pointer`·`focus-visible` 링 토큰 누락(DESIGNS.md §5.7). `SpecSection` `<TableHead scope="row">`가 `h-(--table-head-h)`(28px)를 상속해 본문 행 높이 증가. `SpecSection` 트리거에 `min-h-(--control-h)` 누락 | 양쪽 트리거에 `cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40` 추가(`packages/ui` 공유 프리미티브 미변경), `SpecSection` 트리거에 `min-h-(--control-h)` 추가, 행 머리글에 `h-auto py-(--table-cell-py)` 적용 |
| W-5 | UX·코드 정리 | `components/pane/info-pane.tsx` | `CONTENT_KIND_LABEL`에 `title` 누락, 빈 값 `—`에 불필요한 `title="—"` 표시, 이미 정규화된 `rotationDeg`에 도달 불가 `!Number.isFinite` 가드, `SpecSection` 셰브론 스타일 불일치, `lucide-react` import 정렬 불일치 | `CONTENT_KIND_LABEL`에 `title` 추가, `EMPTY_VALUE`일 때 `title={undefined}`, 중복 `!Number.isFinite` 제거, `const Chevron = ...` 통일, `SquareDashed` → `SquareDashedMousePointer` 정렬 |
| W-6 | 테스트 | `components/pane/info-pane.test.tsx` | 언마운트 테스트 제목과 달리 `view.unmount()` 미검증. `그리는 중` 높이·절대 배치(`—`), `rotation: 0`, `숨김`·`유효 해상도` 비-`destructive`, `documentData` 참조 변경 재계산, 역할 미지정 `'프레임'` 폴백 누락 | 해당 단언 및 테스트 추가 (23건 유지·강화) |
| W-7 | 테스트 | `components/info/frame-content.test.ts` | 문단 중간 분할 스레드·음수 `contentFrom` 클램프·`originalWidth: 0` 누락, `숨김` 합성 테스트 주석 불명확, 일부 `toMatchObject` 부분 단언 | 2건 추가(총 12건), 합성 계약 테스트 주석 명시, `toEqual` 전환, `originalWidth: 0` 추가 |
| W-8 | 테스트 | `components/info/frame-info.test.ts` | `toMatchObject` 부분 단언, 리터럴 `-0`·`-Infinity` 누락 | `toEqual` 전환(실제 `LayoutFrameElement` 기본 `role: 'none'` 정확히 단언), `-0`·`-Infinity` 추가 |
| W-9 | 테스트 | `components/info/document-spec.test.ts`, `components/panel/panels-state-context.test.tsx`, `lib/preflight/rules/image-rules.test.ts`, `apps/dtp/layout/.../panel-registrations.test.ts` | `initialGeometry` 상/하 여백·도련 미단언, `resolveInfoPageLabel(doc, null, null)` 미단언, 함수형 업데이터 `prev === undefined` 미단언, `image-rules.test.ts` 제목(`7 rules`) 오기, DTP `buildEditorPanels('layout')` 부분 단언 | 각 파일 단언·제목 보강 (`panels-state-context.test.tsx` 4→5건) |
| W-10 | 문서 | `docs/editor-manual.md`, `DESIGNS.md`, `packages/layout-editor/docs/PANEL_REGISTRY.md`, 본 계획 §2.2 | 매뉴얼 유효 해상도 설명 역전(`배율 중 낮은 값` → `유효 해상도 중 낮은 값, 즉 더 큰 배율 기준`) 및 문장 미완성, `DESIGNS.md` `gap-y-1` 누락, `PANEL_REGISTRY.md` 테스트 표 설명 불일치, 계획 §2.2 `'숨김'` 누락 | 4개 문서 모두 실제 구현·테스트와 일치하도록 정정 |

#### 의도적 유지 확인 (수정 불필요)

- **회전 각도 범위:** `frame-transform-section.tsx`의 속성 패널이 `-360 ~ 360` 범위를 쓰므로 `normalizeRotationDeg`에서 `-15°`를 `345°`로 감싸지 않고 `360°`/`-360°` 배수만 `0`으로 정규화한다(M5 속성 패널 일치).
- **`FRAME_GEOMETRY_EVENTS`:** `dragPageSpanChange`는 걸침 드래그 중 강조 페이지 ID 전달용이며 커밋된 `crossPageSpan` 변경은 `layoutPreview`/`layoutResize`와 함께 처리된다.
- **기존 범위 외 항목:** `packages/ui/src/components/ui/collapsible.tsx` 공유 프리미티브 변경, `panels-state-context.tsx` 기존 `export function` 선언, `ARCHITECTURE.md` 기존 미기재 패널(`index`/`cross-references`/`book`)은 이번 변경 범위 밖으로 유지했다.

#### 3차 검증 결과

| 항목 | 결과 |
| --- | --- |
| `packages/layout-editor` `pnpm tsc --noEmit` | 통과 (오류 0건) |
| `apps/cts/layout` `pnpm tsc --noEmit` | 통과 (오류 0건) |
| `apps/dtp/layout` `pnpm tsc --noEmit` | 통과 (오류 0건) |
| `packages/layout-editor` 영향 테스트 6파일 (`info/*`, `info-pane`, `panels-state-context`, `image-rules`) | 통과 (**6파일, 59건**) |
| `apps/cts/layout` `panel-registrations.test.ts` | 통과 (4건) |
| `apps/dtp/layout` `panel-registrations.test.ts` | 통과 (5건) |

- **수동 브라우저 확인(M4~M9):** 여전히 미검증 (실제 편집기 앱 실행 필요).

