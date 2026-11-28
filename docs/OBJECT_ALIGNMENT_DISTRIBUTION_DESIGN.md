# 객체 정렬 및 균등 분배(Object Alignment & Distribution) 상세 설계안

> **작성일:** 2026-11-28  
> **상태:** 설계 확정 대기 (구현 전 문서)  
> **근거 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §3.4 · §6  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, (선택 확장) `packages/dto`  
> **목적:** 그린필드 에이전트가 추가 탐색 없이 즉시 구현에 착수할 수 있도록, 현재 `publix` 코드베이스의 좌표계·락업(lockup)·회전·걸침(cross-page)·`static`/`absolute` 이중 배치·마스터 편집·Undo/Redo·리본/컨텍스트 메뉴 구조에 정확히 정합하는 **객체 정렬·균등 분배** 아키텍처와 상세 스펙을 정의한다.

---

## 목차

1. [현재 구현체 분석 (AS-IS) 및 핵심 제약](#1-현재-구현체-분석-as-is-및-핵심-제약)
2. [패키지 토폴로지 및 승인 전제](#2-패키지-토폴로지-및-승인-전제)
3. [아키텍처 원칙 및 기능 사양 요약](#3-아키텍처-원칙-및-기능-사양-요약)
4. [Track 1: 순수 엔진 기하 모듈 (`packages/layout-element/src/engine/align-distribute.ts`)](#4-track-1-순수-엔진-기하-모듈)
5. [Track 2: `EditManager` 공개 API, 이벤트 계약, Key Object (`packages/layout-element`)](#5-track-2-editmanager-공개-api-이벤트-계약-key-object)
6. [Track 3: 편집기 UI·훅·피처 게이팅·컨텍스트 메뉴 (`packages/layout-editor`)](#6-track-3-편집기-ui훅피처-게이팅컨텍스트-메뉴)
7. [Track 4 (선택 확장): 에이전트 LayoutOp (`@publix/dto` · `editor-commands.ts`)](#7-track-4-선택-확장-에이전트-layoutop)
8. [경계 조건 매트릭스 및 DO / DO NOT](#8-경계-조건-매트릭스-및-do--do-not)
9. [단계별 구현 순서 및 파일 변경 목록](#9-단계별-구현-순서-및-파일-변경-목록)
10. [검증 계약 (Acceptance Criteria & Tests)](#10-검증-계약-acceptance-criteria--tests)

---

## 1. 현재 구현체 분석 (AS-IS) 및 핵심 제약

코드베이스 실측 결과, 단순 사각형의 `left/top`을 바꾸는 것만으로는 기존 엔진 계약이 깨진다. 구현체가 이미 확보한 기능과 제약은 다음과 같다.

### 1.1 `packages/layout-element` 좌표·객체 모델 실측

1. **이중 배치 모드 (`FramePosition = 'static' | 'absolute'`)** ([`frame.type.ts`](../packages/layout-element/src/types/layout/frame.type.ts)):
   - `'static'`: `left`는 정수 컬럼 인덱스(`0 .. columnCount - width`), `width`는 컬럼 수, `top`은 정수 라인 인덱스, `height`는 라인 수다.
   - `'absolute'`: `left`/`top`/`width`/`height`가 `mm` 단위다.
   - **자체 패딩 퀴크 (`FrameEngine.relLeft/relTop`)** ([`frame-engine.ts`](../packages/layout-element/src/engine/frame-engine.ts#L943-L967)): `position === 'absolute'`일 때 `relLeft = this.paddingLeft + this.left`, `relTop = this.paddingTop + this.top`이다(프레임 자체 패딩 포함). `FrameEngine.absLeft = parent.absLeft + relLeft`(또는 `PageEngine` 직계면 `relLeft`)이다. 따라서 `absolute` 프레임을 시각 AABB 기준 `dx` mm 이동하려면 `frame.left += dx`로 **델타를 가산**해야 자체 `paddingLeft`가 있어도 이중 가감되지 않는다.
2. **프레임 회전 (`rotation`) 및 아핀 변환** ([`affine-transform.ts`](../packages/layout-element/src/engine/affine-transform.ts), [`frame-engine.ts`](../packages/layout-element/src/engine/frame-engine.ts#L1330-L1333)):
   - 회전 중심은 프레임 로컬 중심 `(absWidth/2, absHeight/2)`다.
   - `frameEngine.rotatedAabbOf()`가 지면 공간 P의 정확한 외접 AABB(`AbsRect`)를 반환한다.
   - 부모가 비회전(`isTranslationOnly(parent.absTransform)`)일 때 `frame.left += dx`, `frame.top += dy`를 적용하면 `rotatedAabbOf()`도 정확히 `(dx, dy)`만큼 평행이동한다(병진 등변성).
3. **프레임 묶음 (`LockupData`)** ([`lockup-engine.ts`](../packages/layout-element/src/engine/lockup-engine.ts), [`edit-manager.ts`](../packages/layout-element/src/edit/edit-manager.ts#L5043-L5203)):
   - 동일 `parentId`, 동일 `position`, 비걸침(`crossPage === undefined`) 직계 프레임 2개 이상의 강결합 유닛이다.
   - `EditManager.getSelectedLockupUnits()`는 전 멤버가 선택된 lockup 목록을 반환한다. 정렬/분배 시 lockup은 **단일 유닛(유니온 AABB)**으로 취급되어야 하며, 멤버 전체에 동일한 델타를 적용해야 내부 상대 배치가 보존된다. 부분 선택된 lockup 멤버는 개별 이동을 차단해야 한다.
   - `EditManager.isLockupLocked(uid)`가 true이면 유닛 전체가 잠긴 것으로 취급한다.
4. **다중 면 걸침 (`CrossPageDescriptor`)** ([`cross-page-geometry.ts`](../packages/layout-element/src/engine/cross-page-geometry.ts), [`cross-page-span.ts`](../packages/layout-element/src/engine/cross-page-span.ts)):
   - `crossPage.destCount >= 1`인 프레임은 소유 면 기준 `left`와 도착 면 기준 `destWidth`/`destWidthMm`을 따로 저장한다.
   - 따라서 수평 이동(`dx !== 0`) 시 단순히 `frame.left += dx`만 바꾸면 도착 면 끝 좌표가 고정되어 프레임 폭이 늘어나거나 줄어든다. 수평 이동은 반드시 `buildRowTable` → `clampSpanMoveToRow` → `encodeSpanDrop`을 거쳐 재인코딩해야 한다.
5. **잠금·숨김·마스터 투영 프레임 가드**:
   - `EditManager.isFrameSelectable(frame)`은 `lock`/조상 `lock`, `visible === false`/조상 `hidden`, root/role/id 필터를 검사한다.
   - 마스터 투영(`_masterProjected`) 프레임은 일반 페이지 편집에서 선택/이동 불가이며, 마스터 편집 모드(`editingContext.kind === 'master'`)에서는 `buildMasterEditViewData`로 투영된 마스터 슬롯 페이지가 `LayoutDocumentElement`에 로드되어 정상 편집된다.
6. **표 셀(`LayoutTableCellElement`) 내부 프레임**:
   - `td` 내부 `static` 프레임은 셀 크기 전체로 stretch(`FrameEngine.absHeight` line 1022)되므로 위치 이동이 무의미하다. `td` 내부 `absolute` 프레임은 셀 내부 좌표계로 제한된다.

### 1.2 `packages/layout-editor` UI·상태·Undo 실측

1. **리본 라벨 충돌 발견** ([`frame-ribbon-group.tsx`](../packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx#L575-L607)):
   - 현재 홈 탭 `조작` 그룹의 z-order(`bring-to-front` 등) 드롭다운 버튼 라벨이 **`"정렬"`**로 되어 있다(컨텍스트 메뉴는 `"순서이동"` 사용).
   - 객체 정렬 기능과 용어가 정면 충돌하므로, 기존 z-order 버튼 라벨을 **`"순서"`**로 정리한다(기존 테스트 중 `"정렬"`로 z-order 버튼을 찾는 테스트는 없음 — `rg` 검증 완료).
2. **컨텍스트 메뉴 기존 `"영역맞춤"`** ([`use-editor-context-menu.ts`](../packages/layout-editor/src/hooks/use-editor-context-menu.ts#L472-L517), [`L898-L912`](../packages/layout-editor/src/hooks/use-editor-context-menu.ts#L898-L912)):
   - 단일/다중 프레임에 대해 부모 영역 기준 `좌우 확장`, `상하 확장`, `영역 확장`, `좌측/우측/상단/하단 밀기`가 이미 존재한다. 이는 CTS에서 쓰이는 기능이므로 유지하고, 별도 서브메뉴 `"정렬 및 분배"`를 추가한다.
3. **Undo/Redo 및 리본 동기화 파이프라인** ([`layout-editor.tsx`](../packages/layout-editor/src/components/layout-editor.tsx#L2183-L2322)):
   - `EditManager`가 이벤트를 발행하면 `LayoutEditor`의 `handleMutation`이 rAF 배치를 통해 `readMergedDocumentData(element)` → `setDocumentData` → `pushSnapshot(currentData)`를 1회 실행한다.
   - 주의: `frame.left = ...` / `frame.top = ...` setter만으로는 `EditManager` 이벤트가 발화하지 않으며, 반대로 프레임마다 `_dispatchLayoutMove`를 N번 호출하면 N번의 리스너 실행 및 스레드 커넥터 재계산이 일어난다.
   - `zOrderChange` / `lockupChange` 선례처럼 **배치 전체 완료 후 단일 이벤트(`'alignChange'`) 1회 발행**이 1-Undo 스텝과 X/Y 수치 리본 동기화(`recomputeSelectionFrameStyle`)를 가장 깔끔하게 보장한다.
4. **클릭 선택 충돌 방지 (`Key Object`)** ([`layout-selection-controller.ts`](../packages/layout-element/src/edit/layout-selection-controller.ts#L935-L945)):
   - 현재 선택 모드에서 다중 선택 중 이미 선택된 프레임을 일반 클릭하면 선택이 그 1개 프레임으로 축소된다.
   - 기존 선택 테스트 회귀를 막기 위해 일반 클릭의 선택 축소 동작은 보존하고, Key Object 지정은 **(a) 우클릭 컨텍스트 메뉴 `"주요 오브젝트로 지정"`**(우클릭은 다중 선택을 유지함), **(b) 리본 기준 드롭다운에서 `"주요 오브젝트"` 선택 시 첫 번째 유닛 자동 지정 + 드롭다운/순환 전환**, **(c) 프로그래밍 API `setAlignKeyObject(id)`** 경로로 제공한다.
5. **피처 게이팅 선례** ([`features.ts`](../packages/layout-editor/src/components/features/features.ts)):
   - `LayoutEditorFeatures`에 DTP 전용 플래그를 추가하며 `NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`, `DEFAULT_FEATURES: true` 패턴을 따른다.

---

## 2. 패키지 토폴로지 및 승인 전제

1. **`packages/layout-element` 수정 승인 필수**:
   - 루트 [`AGENTS.md`](../AGENTS.md)에 따라 `packages/layout-element/`의 코드·타입·API·문서 변경은 **사용자 명시 승인 후** 착수해야 한다.
2. **빌드 전파 (`dist/` 토폴로지)**:
   - [`packages/layout-element/package.json`](../packages/layout-element/package.json)의 `exports`는 `./dist/layout-element-react.mjs`, `./dist/layout-element-engine.mjs`, `./dist/*.d.ts`를 가리킨다.
   - `packages/layout-editor`와 `apps/cts/layout`은 `layout-element`의 `dist/` 산출물을 소비하므로, **Track 1·2 완료 직후 `packages/layout-element`에서 `pnpm build` 실행**(사용자 승인 포함)이 완료되어야 Track 3·4의 `tsc --noEmit` 및 `vitest run`이 통과한다.
3. **`packages/ui`**:
   - 필요한 리본 컴포넌트(`RibbonGroup`, `RibbonGrid`, `RibbonStack`, `RibbonRow`, `RibbonButton`, `RibbonComboBox`, `RibbonUnitInput`, `Popover`, `DropdownMenu`, `Tooltip`)는 `@publix/ui`에 이미 존재하며, `RibbonComboBox`에만 옵션 비활성화(`option.disabled?: boolean`) 및 접근성 라벨(`'aria-label'?: string`)을 최소 확장한다.
4. **코딩 규칙 ([`RULES.md`](../RULES.md))**:
   - `strict: true`, `any` 금지, 명시적 반환 타입, **type-first** (`interface`는 상속 시에만), **arrow-first**, 선택적 프로퍼티 조건부 스프레드(`{ ...(v !== undefined && { k: v }) }`), 디렉터리 `index.ts` 배럴 단일 진입(pass-through 재수출 금지), 프로덕션 `console.log` 금지(`@publix/core` 로거 또는 무로그).

---

## 3. 아키텍처 원칙 및 기능 사양 요약

### 3.1 지원 연산 전체 매트릭스

#### A. 정렬 (Align Objects — 6종)
| 키 (`AlignKind`) | 한국어 라벨 | 동작 정의 (기준 박스 `refRect` 대비 각 유닛 Visual AABB 이동) |
| :--- | :--- | :--- |
| `'left'` | 왼쪽 맞춤 | `nextLeft = refRect.left` (`dx = refRect.left - unit.left`) |
| `'center-x'` | 수평 가운데 맞춤 | `nextCenterX = refRect.left + refRect.width / 2` (`dx = refCenterX - unitCenterX`) |
| `'right'` | 오른쪽 맞춤 | `nextRight = refRect.left + refRect.width` (`dx = refRight - (unit.left + unit.width)`) |
| `'top'` | 위쪽 맞춤 | `nextTop = refRect.top` (`dy = refRect.top - unit.top`) |
| `'center-y'` | 수직 가운데 맞춤 | `nextCenterY = refRect.top + refRect.height / 2` (`dy = refCenterY - unitCenterY`) |
| `'bottom'` | 아래쪽 맞춤 | `nextBottom = refRect.top + refRect.height` (`dy = refBottom - (unit.top + unit.height)`) |

#### B. 분배 (Distribute Objects & Spacing — 8종 + 고정 간격 옵션)
| 키 (`DistributeKind`) | 한국어 라벨 | UI 노출 | 최소 유닛 수 | 동작 정의 |
| :--- | :--- | :---: | :---: | :--- |
| `'center-x'` | 수평 가운데 분배 | **주 버튼** | 3 | 정렬된 첫·끝 유닛의 `centerX` 사이를 등분 (기준 `margin`/`page`/`spread`일 때는 기준 영역 양끝 내 첫·끝 배치 후 등분) |
| `'center-y'` | 수직 가운데 분배 | **주 버튼** | 3 | 정렬된 첫·끝 유닛의 `centerY` 사이를 등분 |
| `'space-x'` | 수평 간격 분배 | **주 버튼** | 3 (고정 간격 시 **2**) | `spacingMm === undefined`: 객체 간 빈 여백 `gap`을 균등 분배. `spacingMm !== undefined`: 인접 객체 간격을 `spacingMm`으로 배치 |
| `'space-y'` | 수직 간격 분배 | **주 버튼** | 3 (고정 간격 시 **2**) | `spacingMm === undefined`: 수직 빈 여백 `gap` 균등 분배. `spacingMm !== undefined`: 수직 간격 `spacingMm`으로 배치 |
| `'left'` | 왼쪽 가장자리 분배 | 엔진·옵션 | 3 | 정렬된 첫·끝 유닛의 `left` 사이를 등분 |
| `'right'` | 오른쪽 가장자리 분배 | 엔진·옵션 | 3 | 정렬된 첫·끝 유닛의 `right` 사이를 등분 |
| `'top'` | 위쪽 가장자리 분배 | 엔진·옵션 | 3 | 정렬된 첫·끝 유닛의 `top` 사이를 등분 |
| `'bottom'` | 아래쪽 가장자리 분배 | 엔진·옵션 | 3 | 정렬된 첫·끝 유닛의 `bottom` 사이를 등분 |

#### C. 정렬 기준 (`AlignReference`)
| 값 | 라벨 | 선택 1유닛 | 선택 ≥2유닛 | 비고 |
| :--- | :--- | :--- | :--- | :--- |
| `'auto'` | 자동 (기본) | `'margin'`으로 동작 | `'selection'` (`keyObjectId` 지정 시 `'key-object'`) | API 기본값 |
| `'selection'` | 선택 영역 | no-op (UI에서는 자동 `'margin'` 폴백 또는 비활성) | 선택 유닛들의 Visual AABB Union | |
| `'key-object'` | 주요 오브젝트 | no-op | 지정된 Key Object의 Visual AABB (`dx=0, dy=0`) | 고정 간격 분배 시 앵커로 동작 |
| `'margin'` | 여백 | 해당 페이지 여백 박스 | 동일 페이지(또는 각 소유 페이지) 여백 박스 | 중첩 프레임이면 부모 내부 여백 |
| `'page'` | 페이지 | 해당 페이지 재단(trim) 박스 | 동일 페이지(또는 각 소유 페이지) 재단 박스 | 중첩 프레임이면 부모 외곽 박스 |
| `'spread'` | 스프레드 | 소속 스프레드 행 전체 박스 | 동일 스프레드 행 전체 박스 (교차 시 소유 면 재부모) | 단면 문서면 `'page'`와 동일 |

---

## 4. Track 1: 순수 엔진 기하 모듈

**신규 파일:** `packages/layout-element/src/engine/align-distribute.ts`  
**배럴 노출:** `packages/layout-element/src/engine/index.ts`에 `export * from "./align-distribute";` 추가  
**의존성 제약:** DOM/Canvas/HTMLElement 참조 절대 금지 (`verify:engine-dom-free` 통과 필수).

### 4.1 핵심 타입 정의

```ts
import type { AbsRect } from "./types";
import type { DocumentData, FrameData, FramePosition, PageData } from "@/types";
import type { GridCalculatorEngine } from "./grid-calculator-engine";

export type AlignKind =
  | 'left'
  | 'center-x'
  | 'right'
  | 'top'
  | 'center-y'
  | 'bottom';

export type DistributeKind =
  | 'left'
  | 'center-x'
  | 'right'
  | 'top'
  | 'center-y'
  | 'bottom'
  | 'space-x'
  | 'space-y';

export type AlignReference =
  | 'auto'
  | 'selection'
  | 'key-object'
  | 'margin'
  | 'page'
  | 'spread';

export type AlignStaticPolicy = 'snap-grid' | 'convert-absolute';

export type AlignRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/** 순수 계산 입력 유닛(단일 프레임 또는 lockup 묶음). 좌표는 공통 작업 공간(부모 로컬 또는 행 로컬 mm). */
export type AlignUnitInput = {
  /** 유닛 식별자 — 단일 프레임이면 frameId, lockup이면 lockupUid */
  unitId: string;
  kind: 'frame' | 'lockup';
  /** 유닛 전체의 시각적 AABB (회전 프레임은 rotatedAabb 결과) */
  aabb: AlignRect;
  /** 소속 멤버 프레임 ID 목록 (단일 프레임이면 [frameId]) */
  memberIds: readonly string[];
  /** 유닛의 position 모드 (lockup은 전원 동일 position 보장) */
  position: FramePosition;
  /** 소유 페이지 인덱스 (페이지 직계일 때 설정, 중첩이면 undefined) */
  ownerPageIndex?: number;
  /** 소유 페이지의 개별 여백 박스 (reference='margin' multi-page 지원용) */
  ownerMarginRect?: AlignRect;
  /** 소유 페이지의 개별 트림 박스 (reference='page' multi-page 지원용) */
  ownerPageRect?: AlignRect;
};

export type AlignDeltaResult = {
  unitId: string;
  dx: number;
  dy: number;
};
```

### 4.2 Visual AABB 추출 (`computeFrameLocalVisualAabb`)

부모 컨테이너의 로컬 스켈레톤 공간에서 프레임 1개의 시각 AABB를 계산한다.

```ts
/**
 * 부모 로컬 스켈레톤 공간에서 프레임의 시각적 AABB를 계산한다.
 * - rotation === 0: { left: originLeft, top: originTop, width: absWidth, height: absHeight }
 * - rotation !== 0: rotatedAabb(Translate(originLeft, originTop) ∘ RotateAboutCenter(rot, w/2, h/2), {0,0,w,h})
 */
```

- **인자**: `originLeft: number` (`relLeft` 또는 스팬 `renderRect.left`), `originTop: number` (`relTop` 또는 스팬 `renderRect.top`), `absWidth: number`, `absHeight: number`, `rotationDeg: number`.
- **중요**: `PageEngine` 직계 프레임은 `PageEngine.absTransformS === identity`이므로 위 결과는 `frameEngine.rotatedAabbOf()`와 부동소수 오차 없이 일치한다.
- **중첩 회전 부모 대응**: 부모 `FrameEngine`이 회전되어 있어도 부모 로컬 스켈레톤 공간에서 위 공식으로 자식의 로컬 AABB를 계산해 `dx, dy`를 구하면, 부모의 `absTransform` 하에서 자식들이 부모 축 기준으로 정확히 정렬된다.

### 4.3 정렬 델타 산출 (`computeAlignDeltas`)

```ts
export type ComputeAlignParams = {
  units: readonly AlignUnitInput[];
  kind: AlignKind;
  reference: AlignReference;
  keyObjectUnitId?: string;
  /** 단일 공통 기준 박스 (selection/key-object 외에 margin/page/spread에서 단일 부모일 때 사용) */
  containerRefRect?: AlignRect;
};
```

**규칙:**
1. `units.length === 0` → `[]` 반환.
2. `effectiveRef` 해석:
   - `reference === 'auto'`:
     - `units.length === 1` → `'margin'`
     - `units.length >= 2 && keyObjectUnitId` (유닛 목록에 존재 시) → `'key-object'`
     - 그 외 → `'selection'`
   - `reference === 'selection'` 및 `units.length < 2` → `[]` (no-op).
   - `reference === 'key-object'`: `keyObjectUnitId`에 해당하는 유닛이 없으면 `[]` (no-op).
3. 각 유닛별 기준 `refRect` 결정:
   - `'selection'`: 모든 `units[i].aabb`의 union box `{ left: minL, top: minT, width: maxR - minL, height: maxB - minT }`.
   - `'key-object'`: `keyUnit.aabb`.
   - `'margin'`: `unit.ownerMarginRect ?? containerRefRect` (없으면 no-op).
   - `'page'`: `unit.ownerPageRect ?? containerRefRect` (없으면 no-op).
   - `'spread'`: `containerRefRect` (없으면 no-op).
4. 축 델타 계산 (`ALIGN_EPSILON_MM = 1e-4`):
   - `'left'`: `dx = refRect.left - unit.aabb.left`, `dy = 0`
   - `'center-x'`: `dx = (refRect.left + refRect.width / 2) - (unit.aabb.left + unit.aabb.width / 2)`, `dy = 0`
   - `'right'`: `dx = (refRect.left + refRect.width) - (unit.aabb.left + unit.aabb.width)`, `dy = 0`
   - `'top'`: `dx = 0`, `dy = refRect.top - unit.aabb.top`
   - `'center-y'`: `dx = 0`, `dy = (refRect.top + refRect.height / 2) - (unit.aabb.top + unit.aabb.height / 2)`
   - `'bottom'`: `dx = 0`, `dy = (refRect.top + refRect.height) - (unit.aabb.top + unit.aabb.height)`

### 4.4 분배 델타 산출 (`computeDistributeDeltas`)

```ts
export type ComputeDistributeParams = {
  units: readonly AlignUnitInput[];
  kind: DistributeKind;
  reference: AlignReference;
  keyObjectUnitId?: string;
  containerRefRect?: AlignRect;
  /** 고정 간격 분배(mm). 지정 시 space-x / space-y에서 2개 이상으로 동작한다. */
  spacingMm?: number;
};
```

**규칙:**
1. **최소 유닛 수 검사**:
   - `spacingMm !== undefined`: `kind === 'space-x' || kind === 'space-y'`이고 `Number.isFinite(spacingMm)`일 때만 허용, `units.length >= 2` 필요 (`spacingMm`이 지정되었는데 `kind`가 `space-*`가 아니면 무시 또는 `space-*`로만 사용).
   - `spacingMm === undefined`: `units.length >= 3` 필요. 미달 시 `[]` 반환.
2. **안정 정렬 (Deterministic Sort)**:
   - X축 분배(`left`, `center-x`, `right`, `space-x`):
     - Primary key: `left`(`left`/`space-x`), `left + width/2`(`center-x`), `left + width`(`right`).
     - Tie-breaker: `centerX` 오름차순 → `top` 오름차순 → 원래 인덱스 오름차순.
   - Y축 분배(`top`, `center-y`, `bottom`, `space-y`):
     - Primary key: `top`(`top`/`space-y`), `top + height/2`(`center-y`), `top + height`(`bottom`).
     - Tie-breaker: `centerY` 오름차순 → `left` 오름차순 → 원래 인덱스 오름차순.
3. **고정 간격 분배 (`spacingMm !== undefined`, `space-x` / `space-y`)**:
   - 앵커 인덱스 `anchorIdx`: `reference === 'key-object'`(또는 `auto`에서 `keyObjectUnitId` 존재 시) `sorted`에서 `keyObjectUnitId` 위치, 아니면 `0`.
   - X축(`space-x`):
     - `deltas[anchorIdx] = 0`.
     - 우측(`k = anchorIdx + 1 .. N - 1`): `cursor`를 `sorted[anchorIdx].aabb.left + sorted[anchorIdx].aabb.width`로 시작해 `targetLeft = cursor + spacingMm`, `dx = targetLeft - sorted[k].aabb.left`, `cursor = targetLeft + sorted[k].aabb.width`.
     - 좌측(`k = anchorIdx - 1 .. 0`): `cursor`를 `sorted[anchorIdx].aabb.left`로 시작해 `targetRight = cursor - spacingMm`, `targetLeft = targetRight - sorted[k].aabb.width`, `dx = targetLeft - sorted[k].aabb.left`, `cursor = targetLeft`.
   - Y축(`space-y`): `top` / `height`에 대칭 적용.
4. **자동 균등 분배 (`spacingMm === undefined`, `N >= 3`)**:
   - **기준이 `'auto' | 'selection' | 'key-object'`일 때** (선택 영역 양끝 유닛 고정):
     - `space-x`:
       - `totalWidth = sum(u.aabb.width)`
       - `span = (last.left + last.width) - first.left`
       - `gap = (span - totalWidth) / (N - 1)`
       - `cursor = first.left` → 각 `k`에 대해 `dx = cursor - sorted[k].aabb.left`, `cursor += sorted[k].aabb.width + gap`.
     - `left` / `center-x` / `right`:
       - key `p(u)` = `u.left` / `u.left + u.width/2` / `u.left + u.width`
       - `step = (p(last) - p(first)) / (N - 1)`
       - `dx_k = (p(first) + k * step) - p(sorted[k])`.
     - Y축(`space-y`, `top`, `center-y`, `bottom`): 동일.
   - **기준이 `'margin' | 'page' | 'spread'`이고 `containerRefRect`가 있을 때** (기준 영역 양끝에 맞춰 등분):
     - `space-x`: `span = refRect.width`, `gap = (span - totalWidth) / (N - 1)`, `cursor = refRect.left`부터 시작 (`u_0` 왼쪽이 `refRect.left`, `u_{N-1}` 오른쪽이 `refRect.left + refRect.width`에 맞춤).
     - `center-x`: 첫 유닛 중심 `refRect.left + u_0.width/2`, 끝 유닛 중심 `refRect.left + refRect.width - u_{N-1}.width/2` (유닛이 기준 경계를 넘지 않게 정렬) 또는 `step = (endCenter - startCenter) / (N - 1)`.
     - `left`: `start = refRect.left`, `end = refRect.left + refRect.width - u_{N-1}.width`, `step = (end - start) / (N - 1)`.
     - `right`: `start = refRect.left + u_0.width`, `end = refRect.left + refRect.width`, `step = (end - start) / (N - 1)`.
     - Y축 동일.

### 4.5 `static` 그리드 스냅 변환 (`snapStaticFrameDelta`)

`position === 'static'` 프레임이 `(dx, dy)` mm 이동을 받았을 때 `position: 'static'` 불변식을 깨지 않고 가장 가까운 유효 정수 `(column, line)`을 산출한다.

```ts
export const snapStaticFrameDelta = (
  frame: { left: number; top: number; width: number; height: number; relLeft: number; relTop: number; absWidth: number; absHeight: number },
  dxMm: number,
  dyMm: number,
  grid: GridCalculatorEngine,
): { left: number; top: number } => { ... }
```

- **X축 (`Math.abs(dxMm) > 1e-4`일 때만 계산, 0이면 기존 `frame.left` 보존!)**:
  - `maxCol = Math.max(0, grid.columnCount - frame.width)`.
  - `targetRelLeft = frame.relLeft + dxMm`.
  - `c ∈ [0, maxCol]` 순회하여 `|grid.columnCoords[c].x1 - targetRelLeft|`가 최소인 `c` 선택 (동거리 시 현재 `frame.left`와 가까운 쪽 우선, 그다음 작은 `c`).
- **Y축 (`Math.abs(dyMm) > 1e-4`일 때만 계산, 0이면 기존 `frame.top` 보존!)**:
  - `maxTop = Math.max(0, Math.floor((grid.editableTextHeight - grid.fontSize) / grid.lineHeight) - frame.height + 1)` (`EditManager._nudgeFrame` line 4455와 동일 공식!).
  - `baseY = grid.columnCoords[bestCol]?.y1 ?? 0`.
  - `targetRelTop = frame.relTop + dyMm`.
  - `line = Math.max(0, Math.min(maxTop, Math.round((targetRelTop - baseY) / grid.lineHeight)))`.
- **Static Lockup**:
  - Lockup의 유니온 `(dxMm, dyMm)`에 대해 `snapStaticFrameDelta` 스타일로 `(dCol, dLine)`을 1회 구한 뒤 `clampLockupDelta`로 전 멤버를 동일 `(dCol, dLine)`만큼 이동시킨다(부분 클램프 붕괴 방지).
- **`staticPolicy === 'convert-absolute'` (옵션)**:
  - 명시적으로 지정 시 비걸침·비록업 static 프레임을 `absolute`(`left = relLeft`, `top = relTop`, `width = absWidth`, `height = absHeight`)로 전환한 뒤 mm 델타를 적용한다. 기본값은 항상 `'snap-grid'`다.

### 4.6 문서 수준 순수 빌더 (`buildAlignDocument` / `buildDistributeDocument`)

크로스페이지 재부모가 필요한 경우 또는 Headless Node/Agent(`@publix/dto`) 호출을 위해 `DocumentData` → `{ document: DocumentData; changes: AlignFrameChange[] } | null` 순수 함수도 동일 파일에 둔다.
- 내부에서 `DocumentEngine.create(doc, ...)` 또는 `PageEngine`·`buildRowTable`·`encodeSpanDrop`을 사용해 DOM 없이 동일한 `aabb`/`dx`/`dy` 계산과 `crossPage` 재인코딩·재부모(`pages[from]` → `pages[to]`)를 수행한다.
- **중요**: `DocumentData`에 `lock: true`이거나 `masterOriginId` 없는 마스터 투영 프레임은 거부한다.

---

## 5. Track 2: `EditManager` 공개 API, 이벤트 계약, Key Object

### 5.1 이벤트 & 타입 정의 (`packages/layout-element/src/types/edit/layout.type.ts`)

1. `EditManagerEventType`에 `'alignChange'` 추가 (그리고 `EditManagerEvent`에 `alignDetail?: AlignChangeEventDetail` 추가).
2. 타입 정의:

```ts
export type AlignFrameChangeItem = {
  frameId: string;
  parentId: string;
  previousPageId?: string;
  pageId?: string;
  previousLeft: number;
  previousTop: number;
  left: number;
  top: number;
};

export type AlignChangeEventDetail = {
  operation: 'align' | 'distribute';
  kind: AlignKind | DistributeKind;
  reference: AlignReference;
  keyObjectId?: string;
  spacingMm?: number;
  changes: AlignFrameChangeItem[];
  unchanged: boolean;
};

export type AlignSelectedOptions = {
  reference?: AlignReference;
  keyObjectId?: string;
  staticPolicy?: AlignStaticPolicy;
};

export type DistributeSelectedOptions = AlignSelectedOptions & {
  spacingMm?: number;
};

export type AlignCapability = {
  /** 선택된 최상위 유효 유닛 수 (lockup은 1유닛) */
  unitCount: number;
  /** 정렬 가능 여부 (>= 1유닛, 모든 유닛이 호환 컨테이너/비잠금/비부분lockup) */
  canAlign: boolean;
  /** 'selection' 기준 정렬 가능 여부 (>= 2유닛 및 동일 부모 또는 동일 스프레드 행) */
  canAlignToSelection: boolean;
  /** 'spread' 기준 사용 가능 여부 (페이지 직계이며 spreadPages >= 2 또는 유효 스프레드 존재) */
  canAlignToSpread: boolean;
  /** 'key-object' 지정 가능 여부 (>= 2유닛 및 동일 부모 또는 동일 스프레드 행) */
  canUseKeyObject: boolean;
  /** 자동 균등 분배 가능 여부 (>= 3유닛 및 동일 부모 또는 동일 스프레드 행) */
  canDistribute: boolean;
  /** 고정 간격 분배 가능 여부 (>= 2유닛 및 동일 부모 또는 동일 스프레드 행) */
  canDistributeSpacing: boolean;
  /** 현재 지정된 Key Object 유닛/프레임 ID (없으면 null) */
  keyObjectId: string | null;
};
```

*(주의: `RULES.md#code-standards`에 따라 위 타입들은 `type` 별칭을 사용하고, `packages/layout-element/src/types/edit/index.ts` → `src/types/index.ts` → `src/index.ts` 및 `src/react/index.ts`를 통해 공개 export된다.)*

### 5.2 `EditManager` 상태 & 메서드 (`packages/layout-element/src/edit/edit-manager.ts`)

#### A. Key Object 상태 관리
- `private _alignKeyObjectId: string | null = null;`
- `get alignKeyObjectId(): string | null`
- `setAlignKeyObject(frameOrUnitId: string | null): boolean`
  - `null`이면 속성 해제 후 `layoutSelectionChange` 또는 별도 UI 갱신 유도(또는 `alignKeyObjectChange`? 선택 변경을 흉내 내지 않으려면 `setAlignKeyObject` 반환값 + `EditManager`가 `data-align-key-object` DOM 속성을 즉시 토글하고 리스너/호스트가 리본 상태를 동기화하도록 `alignChange` 외에 `getAlignCapability()` 조회 또는 `'alignKeyObjectChange'` 이벤트 발행 중 택1 — **가장 깔끔한 방식: `EditManagerEventType`에 `'alignKeyObjectChange'` 또는 `layoutSelectionChange` 재사용 대신 `'alignKeyObjectChange'` 추가**하여 React 리본이 Key Object 변경 즉시 리렌더되도록 보장한다!).
  - 유효성 검사: `frameOrUnitId`가 현재 `selectedLayouts`의 최상위 유닛(단일 프레임 또는 lockup uid / lockup 멤버 id)에 속하고, 유효 유닛 수가 `>= 2`일 때만 설정한다.
  - lockup 멤버 ID가 전달되면 해당 `lockup.uid`로 정규화(또는 해당 lockup 전 멤버 엘리먼트에 `data-align-key-object` 속성 부여).
- **자동 해제 가드**: `_dispatchLayoutSelection`, `clearLayoutSelection`, `reset()`에서 현재 선택된 유닛이 2개 미만이 되거나 기존 Key Object 유닛이 선택 집합에서 빠지면 `_alignKeyObjectId = null`로 자동 해제하고 `data-align-key-object` 속성을 제거한다.

#### B. Key Object CSS 스타일 (`packages/layout-element/src/components/layout/frame.element.ts`)
- `_applyStyle` 또는 호스트 CSS 규칙에 `:host([data-align-key-object])` 스타일 추가:
  - 일반 `[selected]`보다 굵은 강조 아웃라인(예: `outline: 2.5px solid #1d4ed8; outline-offset: 1px;` 또는 기존 `[selected]` 스타일과 구분되는 파란/남색 이중 링).
  - `@media print` 규칙에 `outline: none !important`가 이미 적용되는지 확인하여 인쇄 비출력 보장.

#### C. `EditManager` 공개 메서드 5종
1. `getAlignCapability(): AlignCapability`
   - UI(리본·컨텍스트 메뉴)의 활성/비활성 판정 단일 소스.
2. `setAlignKeyObject(id: string | null): boolean`
   - Key Object 지정/해제.
3. `alignSelectedLayouts(kind: AlignKind, options?: AlignSelectedOptions): boolean`
   - 현재 선택된 `getTopLevelDragTargets()`에 대해 정렬 실행.
4. `distributeSelectedLayouts(kind: DistributeKind, options?: DistributeSelectedOptions): boolean`
   - 현재 선택된 `getTopLevelDragTargets()`에 대해 분배 실행.
5. `alignFrames(frameIds: readonly string[], kind: AlignKind, options?: AlignSelectedOptions): boolean` 및 `distributeFrames(frameIds: readonly string[], kind: DistributeKind, options?: DistributeSelectedOptions): boolean`
   - 선택 상태를 바꾸지 않고 ID 기반으로 정렬/분배(에이전트/프로그래밍 호출용).

#### D. 실행 파이프라인 (Fast Live Path vs Full Commit Path)

`alignFrames` / `distributeFrames` 내부 실행 흐름:

1. **대상 해석 & 가드**:
   - 각 프레임이 연결(`isConnected`), 잠금 아님(`!_isFrameOrAncestorLocked`), 마스터 투영 아님(`!frame.engine?.isMasterProjected`), 비숨김 확인.
   - Lockup 소속 프레임이면 전 멤버가 선택되었는지 확인(`alignSelectedLayouts`에서는 부분 lockup 시 `return false`; `alignFrames`에서는 lockup 전체로 확장).
   - 부모 호환성 판정:
     - Case A: **단일 부모 (`LayoutPageElement` 또는 `LayoutFrameElement` 또는 `LayoutTableCellElement`)**.
     - Case B: **다중 페이지 (`LayoutPageElement`들)**:
       - `reference === 'margin' || reference === 'page'`: 모든 대상이 페이지 직계이면 허용(각자 소유 페이지 기준 정렬).
       - `reference === 'selection' || reference === 'key-object' || reference === 'spread'` 또는 분배: `DocumentEngine`의 `buildRowTable`에서 모든 대상이 **같은 `row`**에 속해야 허용. 그 외에는 `return false`.
     - 그 외(페이지 직계 + 중첩 혼합, 서로 다른 부모 프레임 등): `return false`.

2. **좌표 계산**:
   - `align-distribute.ts`의 `computeAlignDeltas` / `computeDistributeDeltas` 호출.
   - `static` 프레임은 `snapStaticFrameDelta` 적용 (또는 `staticPolicy === 'convert-absolute'` 시 변환).
   - `absolute` / `static` 각 멤버의 변경 전후 `(previousLeft, previousTop)` vs `(nextLeft, nextTop)` 및 `ownerPageIndex` 변화 여부 기록.
   - **No-op 검사**: 모든 멤버에서 `Math.abs(nextLeft - prevLeft) <= 1e-4 && Math.abs(nextTop - prevTop) <= 1e-4`이고 `crossPage` 재인코딩·재부모 변화도 없으면 → **즉시 `return false`** (DOM 무변경, 이벤트 미발행, Undo 미기록).

3. **적용 경로 분기**:
   - **Fast Live Path** (재부모 없음 AND `crossPage` 수평 재인코딩 없음 — 99% 케이스):
     - 변경된 각 `LayoutFrameElement`에 `frame.left = nextLeft`, `frame.top = nextTop` 적용 (`frame.element.ts`의 setter가 `_syncEngineFrameData()`, `layout()`, `_scheduleRerenderAfterGeometryChange()` 수행).
     - `staticPolicy === 'convert-absolute'`였으면 먼저 `frame.convertPosition('absolute')` 후 좌표 적용.
     - `this._syncLockupSelectedAttribute()` 호출(lockup 박스 오버레이 즉시 갱신).
     - `this._refreshThreadConnectors()` 호출(스레드 연결선 즉시 갱신).
     - **단일 이벤트** `this._dispatchAlignChange(...)` 1회 발행.
   - **Full Commit Path** (크로스페이지 재부모 또는 `crossPage` 스팬 수평 재인코딩 필요 시):
     - `host = this._resolveLockupCommitHost()`, `doc = this._readFullDocument(host)` → `buildAlignDocument(...)`로 새 `DocumentData` 생성 → `host.data = built.document` 1회 커밋.
     - `this._syncLockupSelectedAttribute()` 및 Key Object `data-align-key-object` 속성 재동기화.
     - **단일 이벤트** `this._dispatchAlignChange(...)` 1회 발행.

---

## 6. Track 3: 편집기 UI·훅·피처 게이팅·컨텍스트 메뉴

### 6.1 피처 게이팅 (`packages/layout-editor/src/components/features/features.ts`)

```ts
export type LayoutEditorFeatures = {
  pages?: boolean;
  crossPageSpan?: boolean;
  bleed?: boolean;
  masterPages?: boolean;
  absoluteInsertDefault?: boolean;
  rulersAndGuides?: boolean;
  /** 객체 다중 정렬 · 균등 분배 UI */
  alignAndDistribute?: boolean;
};

export const NEWSPAPER_PROFILE: LayoutEditorFeatures = {
  pages: false, crossPageSpan: false, bleed: false, masterPages: false,
  absoluteInsertDefault: false, rulersAndGuides: false, alignAndDistribute: false,
};

export const DTP_PROFILE: LayoutEditorFeatures = {
  pages: true, crossPageSpan: true, bleed: true, masterPages: true,
  absoluteInsertDefault: true, rulersAndGuides: true, alignAndDistribute: true,
};

export const DEFAULT_FEATURES: LayoutEditorFeatures = {
  pages: true, crossPageSpan: true, bleed: true, masterPages: true,
  absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true,
};
```

- **게이팅 규칙 ([`FEATURES.md`](../packages/layout-editor/docs/FEATURES.md))**:
  - `features.alignAndDistribute === false`이면:
    1. 리본의 `AlignRibbonGroup` 조건부 렌더링 제외 (`CSS hidden` 금지).
    2. 컨텍스트 메뉴의 `정렬 및 분배` 서브메뉴와 `주요 오브젝트로 지정` 항목 제외.
    3. 기존 `FrameRibbonGroup`의 `"정렬"` → `"순서"` 라벨 정리는 가독성 개선이므로 프로파일 무관하게 일관 적용 (단, `features.test.ts`, `features-context.test.tsx`, `web-mcp-bridge.test.ts` 스냅샷/기대 객체 갱신 필수).

### 6.2 아이콘 (`packages/layout-editor/src/icons/`)

기존 [`bring-to-front.icon.tsx`](../packages/layout-editor/src/icons/bring-to-front.icon.tsx) 패턴(`forwardRef<SVGSVGElement, IconProps>`, `viewBox="0 0 24 24"`, `strokeWidth={2}`, `currentColor`)에 맞춰 10종 아이콘을 추가하고 `src/icons/index.ts` 배럴에서 export한다(InDesign/Illustrator 스타일 기준선 + 채워진 도형 조합):

| 파일명 (kebab-case) | 심볼명 | 용도 |
| :--- | :--- | :--- |
| `align-left.icon.tsx` | `AlignLeftIcon` | 왼쪽 맞춤 |
| `align-center-x.icon.tsx` | `AlignCenterXIcon` | 수평 가운데 맞춤 |
| `align-right.icon.tsx` | `AlignRightIcon` | 오른쪽 맞춤 |
| `align-top.icon.tsx` | `AlignTopIcon` | 위쪽 맞춤 |
| `align-center-y.icon.tsx` | `AlignCenterYIcon` | 수직 가운데 맞춤 |
| `align-bottom.icon.tsx` | `AlignBottomIcon` | 아래쪽 맞춤 |
| `distribute-center-x.icon.tsx` | `DistributeCenterXIcon` | 수평 가운데 분배 |
| `distribute-center-y.icon.tsx` | `DistributeCenterYIcon` | 수직 가운데 분배 |
| `distribute-space-x.icon.tsx` | `DistributeSpaceXIcon` | 수평 간격 분배 |
| `distribute-space-y.icon.tsx` | `DistributeSpaceYIcon` | 수직 간격 분배 |

*(참고: `lucide-react` v1의 align 아이콘 중 `DistributeHorizontalSpace`/`DistributeVerticalSpace` 유무는 패키지 버전에 따라 달라질 수 있으므로, 10종 모두 자사 SVG 컴포넌트로 일관 제작하면 디자인 통일성·테스트 결정성이 100% 보장된다.)*

### 6.3 훅 (`packages/layout-editor/src/hooks/use-align-actions.ts`)

```ts
export type UseAlignActionsOptions = {
  editManagerRef: React.RefObject<EditManager | null>;
  selectedLayouts: readonly LayoutElement[];
  /** alignChange / selectionChange / layoutChange 시 강제 재파생 버전 */
  alignRevision: number;
};

export type UseAlignActionsResult = {
  capability: AlignCapability;
  reference: AlignReference;
  setReference: (ref: AlignReference) => void;
  spacingEnabled: boolean;
  setSpacingEnabled: (enabled: boolean) => void;
  spacingMm: number;
  setSpacingMm: (mm: number) => void;
  align: (kind: AlignKind) => void;
  distribute: (kind: DistributeKind) => void;
  setKeyObject: (frameId: string | null) => void;
};
```

**동작 규칙:**
1. **실제 기준 해석 (`effectiveReference`)**:
   - 사용자가 UI에서 `'selection'`을 선택해둔 상태에서 **1개 유닛만 선택**되면:
     - `Align` 버튼은 비활성화하지 않고 **자동으로 `'margin'`**(또는 `'page'` — 기본 폴백 `'margin'`)을 기준 삼아 동작할 수 있도록 하거나, UI 콤보가 `'auto'`(자동: 1개=여백, 2+개=선택 영역)를 기본값으로 제공한다!
     - **권장 UX**: `reference` 초기 기본값을 `'auto'`("자동 (선택/여백)")로 두면:
       - 1개 선택 시 → 자동으로 `여백` 기준 정렬 활성!
       - 2+개 선택 시 → 자동으로 `선택 영역` 기준 정렬 활성!
       - 사용자가 명시적으로 `'margin'`/`'page'`/`'spread'`/`'key-object'`를 고르면 그 기준을 유지(단 `'key-object'` 선택 시 아직 지정된 Key Object가 없으면 `selectedTargets[0]`을 자동 지정하고, 선택이 바뀌어 2개 미만으로 떨어지면 `'auto'`로 복귀).
2. **`LayoutEditor` (`layout-editor.tsx`) 배선**:
   - `EditManager` 리스너 목록에 추가:
     - `manager.addEventListener('alignChange', handleAlignChange)`:
       - `handleMutation(event)` 호출 → rAF 배치를 통해 `readMergedDocumentData` → `setDocumentData` → `pushSnapshot` 1회 실행!
       - `recomputeSelectionFrameStyle(selectedLayoutsRef.current)` 호출 → 리본 X/Y 입력란 및 크기 표시 즉시 갱신!
       - `setAlignRevision((v) => v + 1)` 호출 → capability 즉시 갱신.
     - `manager.addEventListener('alignKeyObjectChange', () => setAlignRevision((v) => v + 1))`.
   - `handleMutation`이 다른 이동(`layoutMove`, `layoutResize`)으로 발화할 때도 `setAlignRevision` 또는 `selectedLayouts` 변경으로 capability가 최신화된다.

### 6.4 리본 UI (`packages/layout-editor/src/components/ribbon/align-ribbon-group.tsx`)

`@publix/ui`의 `RibbonGroup` 3행 규격(**총 높이 70px = 3 × 22px + 2 × 2px**)에 맞춰 홈 탭 `FrameRibbonGroup` 내부(또는 바로 뒤, `여백`과 `조작` 사이)에 배치한다.

```
┌─────────────────────────── 객체 정렬 (RibbonGroup) ───────────────────────────┐
│ Row 1 (22px): [좌] [수평중] [우]  |  [상] [수직중] [하]                      │
│ Row 2 (22px): [수평중분배] [수직중분배] [수평간격] [수직간격]  [간격: 5mm▾]   │
│ Row 3 (22px): 기준 [ 자동 (선택/여백) ▾ ]  (선택: 선택/주요객체/여백/쪽/면)   │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Row 1 (맞춤 6버튼)**: `RibbonButton` (`size-[22px]`) + `Tooltip` (`TooltipContent`). `disabled={!capability.canAlign}` (단 `reference === 'selection'` 명시 선택 & `unitCount < 2`이면 disabled).
- **Row 2 (분배 4버튼 + 간격 지정)**:
  - `DistributeCenterXIcon`, `DistributeCenterYIcon`: `disabled={!capability.canDistribute}`
  - `DistributeSpaceXIcon`, `DistributeSpaceYIcon`: `disabled={spacingEnabled ? !capability.canDistributeSpacing : !capability.canDistribute}`
  - 우측 소형 `Popover` 트리거(`간격` 토글 또는 칩 `22px` 버튼): 클릭 시 `Checkbox`("지정 간격 사용") + `RibbonUnitInput` (`unit="mm"`, `min={0}`, `step={0.5}`, `maxDecimalDigits={2}`) 표시. 활성화되면 `spacingMm`으로 `distribute` 호출.
- **Row 3 (기준 선택)**:
  - `RibbonComboBox<AlignReference>` (`h-[22px]`, 너비 약 `136px`):
    - 옵션:
      - `{ value: 'auto', label: '자동 (선택/여백)' }`
      - `{ value: 'selection', label: '선택 영역' }` (`disabled: !capability.canAlignToSelection`)
      - `{ value: 'key-object', label: '주요 오브젝트' }` (`disabled: !capability.canUseKeyObject`)
      - `{ value: 'margin', label: '여백 기준' }`
      - `{ value: 'page', label: '페이지 기준' }`
      - `{ value: 'spread', label: '스프레드 기준' }` (`disabled: !capability.canAlignToSpread`)
    - 주의: [`RULES.md#select`](../RULES.md#select) / `RibbonComboBox` 규약에 따라 항상 라벨을 표시하고 `aria-label="정렬 기준"` 부여.
- **기존 `FrameRibbonGroup` 변경점**:
  - [`frame-ribbon-group.tsx#L583`](../packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx#L583): Z-order 드롭다운 버튼 `label="정렬"` → **`label="순서"`**로 변경.
- **리본 포커스 보호**:
  - 모든 리본 버튼은 `RibbonButton`의 기본 `onMouseDown={(e) => e.preventDefault()}`를 유지하여 캔버스 선택 상태를 보존한다.

### 6.5 컨텍스트 메뉴 확장 (`packages/layout-editor/src/hooks/use-editor-context-menu.ts`)

`if (!td)` 분기 내부(기존 `영역맞춤` 아래, 라인 ~913)에 `features.alignAndDistribute === true`일 때만 아래 항목을 추가한다:

1. **`정렬 및 분배` (`type: 'submenu'`)** — `disabled: !alignCapability.canAlign`:
   - 맞춤 6종 (`왼쪽 맞춤`, `수평 가운데 맞춤`, `오른쪽 맞춤`, `위쪽 맞춤`, `수직 가운데 맞춤`, `아래쪽 맞춤`)
   - 구분선
   - 분배 4종 (`수평 가운데 분배`, `수직 가운데 분배`, `수평 간격 분배`, `수직 간격 분배`) — `disabled: !alignCapability.canDistribute`
   - 구분선
   - 기준 라디오 6종 (`자동 (선택/여백)`, `선택 영역`, `주요 오브젝트`, `여백 기준`, `페이지 기준`, `스프레드 기준`)
2. **`주요 오브젝트로 지정` / `주요 오브젝트 해제`** — `alignCapability.canUseKeyObject === true` (2개 이상 유닛 선택)일 때 노출:
   - 우클릭 대상 프레임(`targetRef.current`)이 속한 유닛 ID(`lockupUid` 또는 `target.id`)가 현재 `alignCapability.keyObjectId`와 같으면 `"주요 오브젝트 해제"`(`setKeyObject(null)`), 다르면 `"주요 오브젝트로 지정"`(`setKeyObject(unitId)` + `reference`를 `'key-object'`로 자동 전환).

### 6.6 키보드 단축키 정책 (`editor-shortcut-data.ts`)

- 기존 단축키와 충돌 점검 (`use-editor-keyboard.ts`):
  - `Ctrl+Shift+L` / `Ctrl+Alt+Shift+L` (마스터 전체 잠금 해제), `Ctrl+Alt+R` (눈금자), `Ctrl+G`/`Ctrl+Shift+G` (묶음) 등이 이미 점유됨.
  - 브라우저 예약 단축키(`Ctrl+L/R/T/B` 주소창/새로고침/새탭/북마크) 충돌 및 텍스트 모드 충돌을 피하기 위해:
    - **1차 구현에서는 리본 + 컨텍스트 메뉴 클릭을 기본 진입점**으로 두고,
    - 단축키가 필요하면 `Ctrl+Alt+Shift` 조합 또는 `Alt+Shift` 비충돌 키만 별도 검증 후 추가한다(기존 단축키를 덮어쓰지 않음).

---

## 7. Track 4 (선택 확장): 에이전트 LayoutOp

AI 에이전트(MCP / WebMCP)가 다중 프레임을 정렬·분배할 수 있도록 `@publix/dto`와 `editor-commands.ts`에 ID 기반 연산 2종을 추가한다. *(Track 1~3 완료 후 독립적으로 진행 가능)*

1. **스키마 (`packages/dto/src/agent/layout-op.schema.ts`)**:
   - `FrameAlignOpSchema`:
     ```ts
     export const FrameAlignOpSchema = z.object({
       op: z.literal("frame.align"),
       frameIds: z.array(z.string().min(1)).min(1),
       kind: z.enum(["left", "center-x", "right", "top", "center-y", "bottom"]),
       reference: z.enum(["auto", "selection", "key-object", "margin", "page", "spread"]).optional(),
       keyObjectId: z.string().min(1).optional(),
       staticPolicy: z.enum(["snap-grid", "convert-absolute"]).optional(),
     });
     ```
   - `FrameDistributeOpSchema`:
     ```ts
     export const FrameDistributeOpSchema = z.object({
       op: z.literal("frame.distribute"),
       frameIds: z.array(z.string().min(1)).min(2),
       kind: z.enum(["left", "center-x", "right", "top", "center-y", "bottom", "space-x", "space-y"]),
       reference: z.enum(["auto", "selection", "key-object", "margin", "page", "spread"]).optional(),
       keyObjectId: z.string().min(1).optional(),
       spacingMm: z.number().finite().optional(),
       staticPolicy: z.enum(["snap-grid", "convert-absolute"]).optional(),
     });
     ```
   - `layoutOpTargetIds(op)` exhaustiveness switch에 `case "frame.align": case "frame.distribute": return [...op.frameIds, ...(op.keyObjectId ? [op.keyObjectId] : [])];` 추가.
2. **카탈로그 (`packages/dto/src/agent/tool-catalog.ts`)**:
   - `layout.frame.align`, `layout.frame.distribute` 등록 (`annotations: {}`, `tool-catalog.test.ts`·`web-mcp-bridge.test.ts` 예상 개수 갱신).
3. **클라이언트 어댑터 (`packages/layout-editor/src/lib/editor-commands.ts`)**:
   - 실행 전 각 대상 프레임의 이전 `(left, top, position)`(및 crossPage 존재 시 스냅샷)을 `inverseOps`로 기록한 뒤 `deps.manager.alignFrames` / `distributeFrames` 호출 → 롤백/에이전트 Undo와 100% 정합.

---

## 8. 경계 조건 매트릭스 및 DO / DO NOT

### 8.1 경계 조건 매트릭스

| 시나리오 | 기대 동작 |
| :--- | :--- |
| **선택 0개** | 모든 정렬·분배 버튼 disabled, API는 `false` (no-op) |
| **단일 프레임 선택 + `'auto'`** | 소유 페이지 **여백(`margin`)** 기준 정렬 실행, 분배는 disabled |
| **단일 프레임 선택 + `'selection'`** | API는 no-op(`false`), 리본은 `'auto'` 기본 제공 또는 `'selection'` disabled |
| **단일 Lockup 전체 선택** | **1개 유닛**으로 취급(유니온 AABB 기준 여백/페이지/스프레드 정렬), 멤버 전체 동일 델타, 분배 disabled |
| **Lockup + 독립 프레임 혼합 선택** | Lockup은 1유닛(유니온 AABB), 독립 프레임은 각 1유닛 → 정렬/분배 모두 유닛 단위로 작동 |
| **부분 Lockup 선택 (일부 멤버만)** | 정렬·분배 차단(`canAlign = false`, `return false`), 내부 상대 배치 훼손 방지 |
| **회전 프레임 포함 (`rotation !== 0`)** | `rotatedAabbOf()` 외접 바운딩 박스 기준으로 가장자리/중심/간격 맞춤, `frame.left += dx`로 병진 등변성 유지 |
| **중첩 선택 (`부모 프레임 + 자식 프레임`)** | `getTopLevelDragTargets()`가 자식을 제외하므로 부모만 이동(자식은 부모 따라 자동 이동) |
| **부모 프레임 내부 자식들만 선택** | 부모 컨테이너 기준 정렬 (`margin` = 부모 패딩 내측, `page` = 부모 외곽), 다른 부모 형제와 섞이면 거부 |
| **같은 스프레드 서로 다른 면의 프레임들** | `'page'`/`'margin'`: 각자 소유 면 기준 정렬. `'selection'`/`'key-object'`/`'spread'`/분배: 행 로컬 물리 좌표로 계산, 면 경계 넘으면 해당 면으로 재부모(Full Commit Path) |
| **서로 다른 스프레드 행의 프레임들** | `'page'`/`'margin'`은 각자 면 기준 허용, `'selection'`/`'key-object'`/`'spread'`/분배는 차단(`false`) |
| **걸침 프레임 (`crossPage.destCount >= 1`)** | 수직(`dy`)은 `top`만 갱신, 수평(`dx !== 0`)은 `clampSpanMoveToRow` + `encodeSpanDrop`으로 재인코딩 후 Full Commit Path |
| **`static` 프레임 포함 (`snap-grid`)** | `position: 'static'` 유지한 채 가장 가까운 유효 정수 `(column, line)` 스냅, `0 .. columnCount - width` 클램프 |
| **`lock: true` 또는 조상 `lock` 또는 마스터 투영** | UI에서 선택 불가, 프로그래밍 호출 시 거부(`false`) |
| **`visible === false` 프레임** | UI에서 선택 불가 (`isFrameSelectable` 차단), 프로그래밍 호출 시 `visible === false` 프레임이 명시적으로 포함되면 거부 또는 문서 정책 일관성 유지 (`alignFrames`에서는 `lock`/투영만 차단하고 명시적 숨김 프레임 ID는 허용 가능 — `alignSelectedLayouts`는 선택 가능 집합만 대상) |
| **이미 정렬된 상태 (delta ≤ `1e-4mm`)** | **No-op**: DOM 무변경, `'alignChange'` 미발행, Undo 스택 미적재, `return false` |
| **마스터 편집 모드 (`editingContext.kind === 'master'`)** | 투영된 마스터 슬롯 페이지 내에서 일반 문서와 동일하게 동작, `readMergedDocumentData`로 `masters[]`에 정상 병합 및 Undo 동작 |
| **`NEWSPAPER_PROFILE`** | `alignAndDistribute: false` → 리본·컨텍스트 메뉴 비노출, 기존 CTS UI 불변 |

### 8.2 DO / DO NOT

- **DO**: 모든 AABB·델타·분배·스냅 수식은 `packages/layout-element/src/engine/align-distribute.ts` 순수 함수 단일 소스로 둔다.
- **DO**: 회전 프레임은 스켈레톤 `width/height`가 아닌 **`rotatedAabbOf()`**(외접 AABB)를 기준으로 정렬·분배한다.
- **DO**: `absolute` 프레임 이동 시 `frame.left = frame.left + dx` (델타 가산)를 사용해 자체 `paddingLeft/paddingTop` 퀴크와 회전 중심 오프셋을 보존한다.
- **DO**: 배치 전체 완료 후 `'alignChange'` 이벤트를 **정확히 1회** 발행해 Undo 스텝이 N개로 쪼개지지 않게 한다.
- **DON'T**: 정렬·분배 버튼 클릭 시 `EditManager` 포커스나 선택 상태를 해제하지 말 것(`onMouseDown={(e) => e.preventDefault()}` 유지).
- **DON'T**: `static` 프레임을 사용자 명시 옵션(`staticPolicy: 'convert-absolute'`) 없이 임의로 `absolute`로 변환하지 말 것.
- **DON'T**: `LayoutSelectionController`의 기존 다중 선택 일반 클릭 축소 동작을 깨뜨리지 말 것.
- **DON'T**: 기존 `FrameRibbonGroup`의 Z-order 버튼 라벨 `"정렬"`을 그대로 두어 `"객체 정렬"`과 혼동을 일으키지 말 것(`"순서"`로 정리).
- **DON'T**: `packages/layout-element` 수정 후 `pnpm build` 없이 `packages/layout-editor` 타입체크/테스트를 실행하지 말 것(`dist/` 미갱신 오류 발생).

---

## 9. 단계별 구현 순서 및 파일 변경 목록

### Phase A — 순수 엔진 & `EditManager` (`packages/layout-element` — 사전 승인 필요)

| 순서 | 작업 | 파일 경로 |
| :---: | :--- | :--- |
| A1 | 순수 정렬·분배 수학·`static` 스냅·`buildAlignDocument` 구현 | `packages/layout-element/src/engine/align-distribute.ts` (신규) |
| A2 | 엔진 배럴 export 추가 | `packages/layout-element/src/engine/index.ts` (수정) |
| A3 | `AlignKind`, `DistributeKind`, `AlignReference`, `AlignChangeEventDetail`, `AlignCapability`, `EditManagerEventType` 추가 | `packages/layout-element/src/types/edit/layout.type.ts` (수정) |
| A4 | `data-align-key-object` 강조 CSS 추가 | `packages/layout-element/src/components/layout/frame.element.ts` (수정) |
| A5 | `EditManager` API (`alignSelectedLayouts`, `distributeSelectedLayouts`, `alignFrames`, `distributeFrames`, `setAlignKeyObject`, `getAlignCapability`, 이벤트 디스패치, 선택 변경 시 Key Object 자동 해제) | `packages/layout-element/src/edit/edit-manager.ts` (수정) |
| A6 | 순수 엔진 단위 테스트 & DOM/EditManager 통합 테스트 작성 및 실행 | `packages/layout-element/src/engine/align-distribute.test.ts` (신규), `packages/layout-element/src/edit/align-integration.test.ts` (신규) |
| A7 | **패키지 빌드 (`dist/` 갱신)** | `packages/layout-element` → `pnpm build` |

### Phase B — 편집기 UI·훅·피처·컨텍스트 메뉴 (`packages/layout-editor`)

| 순서 | 작업 | 파일 경로 |
| :---: | :--- | :--- |
| B1 | `LayoutEditorFeatures.alignAndDistribute` 추가 + 프로파일/테스트 갱신 | `packages/layout-editor/src/components/features/features.ts`, `features.test.ts`, `features-context.test.tsx` (수정) |
| B2 | 맞춤 6종 + 분배 4종 SVG 아이콘 추가 및 배럴 export | `packages/layout-editor/src/icons/align-*.icon.tsx`, `distribute-*.icon.tsx` (신규 10개), `src/icons/index.ts` (수정) |
| B3 | `useAlignActions` 훅 구현 | `packages/layout-editor/src/hooks/use-align-actions.ts` (신규) |
| B4 | `AlignRibbonGroup` 컴포넌트 구현 (3행 70px 규격) + 배럴 export | `packages/layout-editor/src/components/ribbon/align-ribbon-group.tsx` (신규), `src/components/ribbon/index.ts` (수정) |
| B5 | `FrameRibbonGroup` Z-order 라벨 `"정렬"` → `"순서"` 변경 | `packages/layout-editor/src/components/ribbon/frame-ribbon-group.tsx` (수정) |
| B6 | `EditorRibbon` 홈 탭에 `AlignRibbonGroup` 연결 (`useEditorFeatures().alignAndDistribute` 게이팅) | `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx` (수정) |
| B7 | `useEditorContextMenu`에 `정렬 및 분배` 서브메뉴 + `주요 오브젝트로 지정/해제` 추가 | `packages/layout-editor/src/hooks/use-editor-context-menu.ts` (수정) |
| B8 | `LayoutEditor`에 `useAlignActions` 및 `alignChange` / `alignKeyObjectChange` 리스너(1-Undo + `recomputeSelectionFrameStyle`) 배선 | `packages/layout-editor/src/components/layout-editor.tsx` (수정) |
| B9 | 편집기 통합 테스트 작성 (리본·Key Object·피처 게이팅·Undo/Redo) | `packages/layout-editor/src/components/ribbon/align-ribbon-group.test.tsx` (신규) |

### Phase C (선택 확장) — 에이전트 LayoutOp (`packages/dto`, `packages/layout-editor`)

| 순서 | 작업 | 파일 경로 |
| :---: | :--- | :--- |
| C1 | `FrameAlignOpSchema`, `FrameDistributeOpSchema`, `layoutOpTargetIds` | `packages/dto/src/agent/layout-op.schema.ts` (수정) |
| C2 | `tool-catalog.ts` 등록 및 카탈로그 테스트 갱신 | `packages/dto/src/agent/tool-catalog.ts`, `tool-catalog.test.ts`, `layout-op.schema.test.ts` (수정) |
| C3 | `editor-commands.ts` 핸들러 + 역연산(`inverseOps`) 구현 및 테스트 | `packages/layout-editor/src/lib/editor-commands.ts`, `editor-commands.test.ts`, `web-mcp-bridge.test.ts` (수정) |

---

## 10. 검증 계약 (Acceptance Criteria & Tests)

구현 완료 선언 전 아래 모든 테스트와 타입체크가 통과해야 한다.

### 10.1 `packages/layout-element`
- **`src/engine/align-distribute.test.ts`** (순수 Node 환경):
  1. 6종 정렬(`left`, `center-x`, `right`, `top`, `center-y`, `bottom`) × 기준 5종(`selection`, `key-object`, `margin`, `page`, `spread`) 수치 검증.
  2. 8종 분배 + `spacingMm` 고정 간격 분배(일반 + `key-object` 앵커 양방향) 수치 검증, 중복 좌표 타이브레이커 결정성 검증.
  3. 회전 프레임(`30°`, `45°`, `90°`, `180°`)의 `rotatedAabbOf()` 기준 외접 정렬/분배 수치 검증.
  4. `paddingLeft > 0`인 `absolute` 프레임 이동 시 자체 패딩 이중 가감 없음 검증.
  5. `static` 프레임의 `snapStaticFrameDelta` 컬럼/라인 클램프 및 경계 보존 검증.
  6. `crossPage` 스팬 프레임의 수직 정렬 및 수평 재인코딩(`encodeSpanDrop`) 무손실 검증.
  7. `buildAlignDocument`의 lock/부분 lockup/다른 스프레드 행 거부 및 `omit-when-*` byte-identity 검증.
- **`src/edit/align-integration.test.ts`** (DOM + `EditManager`):
  1. `alignSelectedLayouts` / `distributeSelectedLayouts`: 단일 프레임(여백 폴백), 다중 프레임, Lockup 단일/혼합 선택(유닛 원자 이동, lockup 박스 추종), 부분 lockup 거부, 중첩 선택(`filterTopLevelLayouts`).
  2. `setAlignKeyObject` → `data-align-key-object` 속성 부여, 선택 축소/변경 시 자동 해제, Key Object 불변 이동(`dx=0, dy=0`).
  3. No-op 호출 시 `'alignChange'` 미발행 및 `false` 반환, 유효 호출 시 `'alignChange'` 정확히 **1회** 발행.
  4. 크로스페이지 같은 스프레드 행 내 재부모 커밋 동작 검증.
- **명령**:
  - `packages/layout-element`: `pnpm tsc --noEmit && pnpm vitest run src/engine/align-distribute.test.ts src/edit/align-integration.test.ts && pnpm verify:engine-dom-free`
  - 승인 후 `pnpm build` (dist 갱신)

### 10.2 `packages/layout-editor` & 소비 앱
- **`src/components/ribbon/align-ribbon-group.test.tsx`**:
  1. `NEWSPAPER_PROFILE`에서 `AlignRibbonGroup` 및 컨텍스트 메뉴 `정렬 및 분배` 미렌더링, `DEFAULT_FEATURES`/`DTP_PROFILE`에서 렌더링.
  2. `FrameRibbonGroup` Z-order 버튼 라벨이 `"순서"`로 표시됨 확인.
  3. 0/1/2/3개 선택 상태에 따른 정렬·분배·기준 버튼 disabled/enabled 상태 전이 검증.
  4. 정렬/분배 1회 실행 → X/Y 리본 수치 즉시 갱신 + **Ctrl+Z 1회로 전체 원복(1-Undo 스텝)** + Ctrl+Y 재적용.
  5. 우클릭 컨텍스트 메뉴 `"주요 오브젝트로 지정"` → 캔버스 강조 속성 및 기준 `'key-object'` 정렬 검증.
- **명령**:
  - `packages/layout-editor`: `pnpm tsc --noEmit && pnpm vitest run`
  - `packages/dto` (Track 4 포함 시): `pnpm tsc --noEmit && pnpm vitest run`
  - `apps/cts/layout`: `pnpm tsc --noEmit` (하위 호환성 확인)
