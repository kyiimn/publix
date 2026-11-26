# Adobe InDesign 표준 `안쪽/바깥쪽` 여백·도련 및 스프레드 대칭 동기화 상세 구현 설계서

> **작성일:** 2026-11-26  
> **대상 패키지:** `packages/layout-element` · `packages/layout-editor`  
> **연관 문서:** [`DTP_MASTER_PAGE_DESIGN.md`](./DTP_MASTER_PAGE_DESIGN.md) (§19.3) · [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md)  
> **구현 에이전트 필독 지침:**
> - 본 문서는 사전 대화 컨텍스트가 없는 **그린필드(Greenfield) 에이전트**가 읽고 **§1 → Phase 1 → Phase 2 → Phase 3 → §8 검증 게이트** 순서로 즉시 구현·검증할 수 있도록 작성된 독립 실행 명세서다.
> - `packages/layout-element/` 수정이 포함되므로, [`AGENTS.md`](../AGENTS.md) 규약에 따라 구현 착수 전 **사용자 승인**을 확인한 뒤 진행하라.

---

## 목차

1. [사전 숙지 규약 및 아키텍처 불변식](#1-사전-숙지-규약-및-아키텍처-불변식)
2. [인디자인 표준 룰 및 누락 항목 보완 명세](#2-인디자인-표준-룰-및-누락-항목-보완-명세)
3. [핵심 아키텍처: 물리 저장 하위 호환 + 순수 대칭 해석 레이어](#3-핵심-아키텍처-물리-저장-하위-호환--순수-대칭-해석-레이어)
4. [Phase 1: 스키마 · 정규화 · 순수 대칭 엔진 (`packages/layout-element/`)](#4-phase-1-스키마--정규화--순수-대칭-엔진-packageslayout-element)
5. [Phase 2: `@publix/layout-editor` 다이얼로그 · 미리보기 · 폼 (`packages/layout-editor/`)](#5-phase-2-publixlayout-editor-다이얼로그--미리보기--폼-packageslayout-editor)
6. [Phase 3: 페이지 구조 연산 배선 및 에이전트 명령 정합 (`layout-editor.tsx` · `editor-commands.ts`)](#6-phase-3-페이지-구조-연산-배선-및-에이전트-명령-정합-layout-editortsx--editor-commandsts)
7. [비범위(Out of Scope) 및 경계 조건](#7-비범위out-of-scope-및-경계-조건)
8. [구현 완료 검증 게이트 (Definition of Done)](#8-구현-완료-검증-게이트-definition-of-done)

---

## 1. 사전 숙지 규약 및 아키텍처 불변식

구현 전 반드시 [`AGENTS.md`](../AGENTS.md) 및 [`RULES.md`](../RULES.md)를 읽고 아래 규칙을 준수하라.

1. **TypeScript & 코딩 스타일 (`RULES.md#code-standards`)**
   - `strict: true`, `noImplicitReturns: true`, `exactOptionalPropertyTypes: true`.
   - `any` 금지 (`unknown` + 타입 가드).
   - 옵셔널 프로퍼티는 `undefined` 직접 대입 대신 **조건부 스프레드** 사용:
     ```ts
     ...(marginOverridden === true && { marginOverridden: true }),
     ```
   - `type` 우선(`type-first`), 화살표 함수 우선(`arrow-first`).
2. **배럴 규칙 (`RULES.md#barrels`)**
   - 디렉터리 `index.ts`만 `export * from './...'`로 재수출한다. 일반 소스 파일의 pass-through re-export 금지.
   - `packages/layout-editor` 내부는 `@/` alias 없이 상대 경로(`./`, `../`)만 사용한다.
3. **직렬화 Byte-Identity (`omit-when-*`) 불변식**
   - 기존 CTS 문서나 마스터 미오버라이드 문서를 `normalizeDocumentData(doc)` 및 `extractData`에 통과시켰을 때 **신규 키가 단 하나도 방출되지 않아야 한다.**
   - `PageData.marginOverridden`: **`true`일 때만 직렬화(`omit-when-falsy`)**. `false`·`undefined`·마스터 미연결 페이지(`masterId === undefined`)에서는 키를 삭제한다.
4. **`packages/layout-element` 수정 승인 및 `dist/` 재빌드 규칙**
   - `packages/layout-element/` 수정은 사용자 승인 필수.
   - `@publix/layout-editor`와 `apps/pdf-gen`은 `packages/layout-element`의 **빌드된 `dist/`**를 소비하므로, Phase 1 완료 후 반드시 `pnpm --filter layout-element build`로 `dist/`를 갱신한 뒤 Phase 2~3의 타입체크·테스트를 실행한다.
5. **인쇄 패리티 불변식**
   - `GridCalculatorEngine`, `PageEngine`, `cross-page-geometry.ts`, `apps/pdf-gen`은 기존처럼 `PageData`의 물리적 `paddingLeft`/`paddingRight`, `bleedLeft`/`bleedRight`만 소비한다. 즉, 렌더러·PDF 출력기는 수정하지 않으며 데이터 변환 레이어에서 물리 필드를 항상 정합 유지한다.

---

## 2. 인디자인 표준 룰 및 누락 항목 보완 명세

초기 논의("단면은 좌/우, 2면 이상은 안쪽/바깥쪽")에서 출발해, **Adobe InDesign 업계 표준**과 현행 `publix` 코드베이스를 전수 대조하여 누락되었던 아래 **8가지 핵심 규칙**을 함께 확정한다.

### 2.1 확정된 8대 인디자인 정합 규칙

| # | 영역 | 인디자인 표준 동작 | 현행 `publix` 공백 | 본 설계서 해결 방식 |
| :---: | --- | --- | --- | --- |
| **1** | **여백(Margin) 전환** | 단면(`Facing Pages` OFF)은 `Left / Right`, 양면 이상(`ON`)은 `Inside / Outside` 활성화. 전환 시 `Left ↔ Inside`, `Right ↔ Outside` 1:1 무손실 매핑. | `PageSpecForm`이 항상 `좌측 여백 / 우측 여백`만 표시. | `spreadPages === 1` → `좌/우`, `spreadPages >= 2` → `안쪽/바깥쪽` 라벨·입력 전환 및 1:1 매핑. |
| **2** | **도련(Bleed) 동반 전환** *(누락 보완)* | `Document Setup → Bleed and Slug` 역시 `Facing Pages` ON 시 `Left / Right`가 **`Inside / Outside`로 동반 전환**됨(`안쪽 도련 = 0, 바깥쪽 도련 = 3mm` 설정의 핵심). | `PageSpecForm`의 `BLEED_FIELDS`가 항상 `좌측 도련 / 우측 도련` 고정. | `spreadPages >= 2` 및 다면 마스터 편집 시 `안쪽 도련 / 바깥쪽 도련` 동시 전환·대칭 적용. |
| **3** | **3면 이상 스프레드 제본선 판정** | 중간 면이라고 양쪽 다 `Inside`가 되지 않음. 각 면은 제본선(Spine) 기준 **왼면(Verso)** 또는 **오른면(Recto)** 한쪽만 `Inside`를 가짐. | 3면·4면 마스터 지원은 있으나 슬롯별 `Inside/Outside` 판정 공식 없음. | `resolveFacingSide(spreadPages, slotPos)`: `2면`은 `0=left, 1=right`; `3면+`은 `slotPos < Math.floor(spreadPages / 2)`이면 `'left'`, 아니면 `'right'`. 특수 접지(3단 등)는 해당 면만 `PageSpecDialog`로 개별 오버라이드. |
| **4** | **`PageAddDialog` 착지 슬롯 승계** *(누락 보완)* | 새 페이지 삽입 시 해당 페이지가 놓일 면 방향(왼면/오른면)에 맞는 마스터 슬롯의 여백·도련을 승계. | [`page-add-dialog.tsx`](../packages/layout-editor/src/components/dialog/page-add-dialog.tsx#L160)가 항상 `master.pages[0]`만 고정 복사(`오른면`에 삽입돼도 `왼면` 여백 복사 버그). | 삽입 시 예상 `effectivePageNumber` → `landingSlotPos`를 계산해 `master.pages[landingSlotPos]`(또는 1면 마스터 미러링) 적용. |
| **5** | **다중 페이지 `PageSpecDialog` 대칭 편집** *(누락 보완)* | 왼면·오른면을 동시에 선택해 `Margins and Columns`를 수정하면 각 면의 방향에 맞게 `안쪽/바깥쪽`이 대칭 반영됨. | [`layout-editor.tsx`](../packages/layout-editor/src/components/layout-editor.tsx#L2695-L2825)가 첫 페이지의 물리 `paddingLeft/Right`를 모든 선택 페이지에 동일 덮어쓰기해 대칭 파괴. | `spreadPages >= 2`에서는 다이얼로그가 `안쪽/바깥쪽` 단위로 편집하고, 확정 시 선택된 각 페이지의 `facingSide`별로 개별 미러링 저장. |
| **6** | **마스터 `모든 면에 동일 적용` 대칭 반영** *(누락 보완)* | 2면 이상 마스터에서 "모든 면에 동일 적용" 시 물리 좌/우 복사가 아니라 `안쪽/바깥쪽` 대칭으로 적용. | `handlePageSpecConfirm`에서 `applyAllSlots` 시 왼면 슬롯의 물리 `paddingLeft/Right`를 오른면 슬롯에도 그대로 복사. | 마스터 슬롯별 `slotPos`의 `facingSide`에 맞춰 `Inside/Outside`를 대칭 변환해 각 슬롯에 반영. `createMasterPage`도 `pageCount >= 2`일 때 슬롯별 대칭 생성. |
| **7** | **시작 면(`pageStart`) UI 노출 & 문서 전환 동기화** *(누락 보완)* | `Document Setup`에 `Start Page / Binding`(`오른면 시작` vs `왼면 시작`)이 노출되며, `Facing Pages`·`pageStart` 변경 시 기존 페이지·마스터 여백/도련도 즉시 재정렬됨. | `DocumentSpecDialog`에 `pageStart` UI가 없고, `handleDocumentSpecConfirm`이 루트 필드만 바꾸고 기존 `pages`/`masters`를 동기화하지 않음. | `DocumentSpecDialog`에 `시작 위치(오른면/왼면)` 추가 + `syncDocumentSpreadMargins`로 기존 페이지·1면 마스터를 무손실 대칭 전환. |
| **8** | **구조 연산 자동 동기화 + 로컬 오버라이드 보호** | 페이지 추가·삭제·재정렬·면번호 변경으로 `왼면↔오른면`이 바뀌면, 마스터 상속 페이지는 새 슬롯 기하를 따르고 로컬 수정 페이지/독립 페이지도 자신의 `(안쪽, 바깥쪽)`을 대칭 반전. | 구조 연산(`insertPage`, `remove`, `reorderPageAsAuto`, `setPageNumber`)이 `padding*`/`bleed*`를 건드리지 않음. | `PageData.marginOverridden?: boolean` 도입 + 모든 페이지 구조 연산 후 `syncDocumentSpreadMargins(prevDoc, nextDoc)` 단일 함수 실행. |

### 2.2 좌/우 ↔ 안쪽/바깥쪽 매핑 진리표

`canon(left, right)` 표기는 단면 및 오른면(`recto`) 기준의 정규 형태 `(left = inside, right = outside)`를 뜻한다.

| 상태 (`facingSide`) | 물리 `paddingLeft` / `bleedLeft` | 물리 `paddingRight` / `bleedRight` | 비고 |
| --- | --- | --- | --- |
| `'single'` (`spreadPages === 1`) | **좌측** (`= inside` 슬롯) | **우측** (`= outside` 슬롯) | 1면·오른면과 동일 슬롯 공유 → 토글 시 무손실 |
| `'right'` (오른면, Recto) | **안쪽 (Inside)** | **바깥쪽 (Outside)** | 제본선이 왼쪽에 위치 |
| `'left'` (왼면, Verso) | **바깥쪽 (Outside)** | **안쪽 (Inside)** | 제본선이 오른쪽에 위치 |

```
[단면: spreadPages=1]         [2면 펼침: pos=0 (왼면) | pos=1 (오른면)]
┌──────────────────┐          ┌──────────────────┬──────────────────┐
│ 좌(L)      우(R) │   1 ↔ 2  │ 바깥(L)   안쪽(R) │ 안쪽(L)   바깥(R) │
│  20mm       10mm │  <────>  │  10mm      20mm  │  20mm      10mm  │
└──────────────────┘          └──────────────────┴──────────────────┘
                                                 ▲ 제본선 (Spine)
```

---

## 3. 핵심 아키텍처: 물리 저장 하위 호환 + 순수 대칭 해석 레이어

`PageData`의 물리 필드(`paddingLeft`, `paddingRight`, `bleedLeft`, `bleedRight`)를 `paddingInside`/`paddingOutside`로 치환하지 않고 **현행 물리 필드 구조를 그대로 유지한 채 순수 동기화/해석 레이어(`spread-facing.ts`)를 얹는 이유**는 다음과 같다:

1. `GridCalculatorEngine`, `PageEngine`, `cross-page-geometry.ts`, `bleed.ts`, `apps/pdf-gen/src/document-pdf/extract-post-data.ts` 및 모든 기존 CTS 문서가 물리 `paddingLeft`/`paddingRight`와 `bleedLeft`/`bleedRight`를 직접 읽는다.
2. 기존 `render-pdf.ts` 및 브라우저 DOM 렌더러의 100% 패리티를 단 한 줄도 건드리지 않고 유지한다.
3. 페이지의 현재 `facingSide`는 `resolvePageSlotPosMap(doc)` + `resolveFacingSide(spreadPages, pos)`로 **언제나 결정론적으로 파생**되므로, `prevDoc → nextDoc` 전환 시 이전 `facingSide`와 새 `facingSide`를 비교하면 마스터 연결 여부·오버라이드 여부를 불문하고 정확히 대칭 변환할 수 있다.

```mermaid
flowchart TD
  Op["사용자 / 에이전트 연산\n(페이지 추가·삭제·드래그·면번호·DocumentSpec·PageSpec·Master)"]
  Prev["prevDoc: 이전 facingSide 계산\n(resolvePageSlotPosMap + resolveFacingSide)"]
  Next["nextDoc: 새 facingSide / slotPos 계산"]
  Sync["syncDocumentSpreadMargins(prevDoc, nextDoc)"]

  Op --> Prev --> Next --> Sync

  Sync -->|"masterId 있음 & marginOverridden !== true"| Inherit["마스터 슬롯 기하 상속\n• 다면 마스터: master.pages[slotPos]\n• 1면 마스터: pages[0]을 새 facingSide로 미러링"]
  Sync -->|"marginOverridden === true 또는 masterId 없음"| Swap["로컬 (안쪽, 바깥쪽) 대칭 유지\n• prevFacingSide !== nextFacingSide이면\n  paddingLeft↔paddingRight, bleedLeft↔bleedRight 스왑"]
```

---

## 4. Phase 1: 스키마 · 정규화 · 순수 대칭 엔진 (`packages/layout-element/`)

### 4.1 수정: `packages/layout-element/src/types/layout/page.type.ts`

`PageData`에 옵셔널 불리언 필드 1개를 추가한다 (`masterId` / `detachedMasterFrameIds` 부근):

```ts
  /**
   * 마스터(`masterId`)에 연결된 페이지에서 사용자가 `PageSpecDialog` 등으로
   * 여백·도련·용지 기하를 개별 수정(로컬 오버라이드)했음을 표시한다.
   *
   * - `true`인 경우 페이지 이동·삽입·삭제 시 마스터 슬롯 기하로 덮어쓰지 않고,
   *   `spreadPages >= 2`에서 좌/우 면 방향 전환 시 자신의 `(안쪽, 바깥쪽)`만 대칭 반전한다.
   * - 마스터 미연결 페이지(`masterId === undefined`)이거나 미오버라이드 상태에서는
   *   생략한다 (`omit-when-falsy`).
   */
  marginOverridden?: boolean;
```

### 4.2 수정: `packages/layout-element/src/types/layout/document.type.ts`

`normalizePageMasterFields(page, validMasterIds)` 내부에 정규화 규칙을 추가한다:

- `page.masterId`가 없거나 `page.marginOverridden !== true`이면 **`delete next.marginOverridden`** 처리한다.
- 결과적으로 기존 모든 CTS 문서 및 일반 마스터 연결 문서에는 `marginOverridden` 키가 절대 생성되지 않아 **Byte-Identity**를 보장한다.

### 4.3 신설: `packages/layout-element/src/engine/spread-facing.ts`

DOM 비의존 순수 함수 모듈을 신설하고 `packages/layout-element/src/engine/index.ts`에서 `export * from "./spread-facing";`으로 노출한다.

#### 구현할 타입 및 함수 명세

1. **타입 정의**
   ```ts
   import type { DocumentData, MasterPageData, PageData } from "@/types";
   import { resolvePageSlotPosMap } from "./master-ops";
   import { pickMasterSlotPage } from "./master-resolver";
   import { resolvePageEffectiveNumbers } from "./page-order";

   /** 면의 제본선 기준 방향. 'single'은 단면(좌/우), 'left'는 왼면(Verso), 'right'는 오른면(Recto). */
   export type FacingSide = 'single' | 'left' | 'right';

   /** UI 편집 모드: 단면은 물리 좌/우, 2면 이상 펼침은 논리 안쪽/바깥쪽. */
   export type EdgeMode = 'physical' | 'facing';

   /** 물리 좌/우 기하 입력/표현을 위한 최소 여백·도련 쌍. */
   export type EdgeMarginsAndBleed = {
     paddingTop: number;
     paddingRight: number;
     paddingBottom: number;
     paddingLeft: number;
     bleedTop: number;
     bleedRight: number;
     bleedBottom: number;
     bleedLeft: number;
   };

   /** 논리(안쪽/바깥쪽 또는 좌/우) 여백·도련 표현. */
   export type LogicalMarginsAndBleed = {
     top: number;
     bottom: number;
     /** facing 모드: 안쪽 여백 / physical 모드: 좌측 여백 */
     insideOrLeft: number;
     /** facing 모드: 바깥쪽 여백 / physical 모드: 우측 여백 */
     outsideOrRight: number;
     bleedTop: number;
     bleedBottom: number;
     /** facing 모드: 안쪽 도련 / physical 모드: 좌측 도련 */
     bleedInsideOrLeft: number;
     /** facing 모드: 바깥쪽 도련 / physical 모드: 우측 도련 */
     bleedOutsideOrRight: number;
   };
   ```

2. **`resolveEdgeMode(spreadPages: number | undefined): EdgeMode`**
   - `(spreadPages ?? 1) >= 2 ? 'facing' : 'physical'`

3. **`resolveFacingSide(spreadPages: number | undefined, slotPos: number): FacingSide`**
   - `const spread = Math.max(1, Math.floor(spreadPages ?? 1));`
   - `if (spread <= 1) return 'single';`
   - `if (spread === 2) return slotPos === 0 ? 'left' : 'right';`
   - 3면 이상(`spread >= 3`): `const spineIndex = Math.floor(spread / 2);`
     `return slotPos < spineIndex ? 'left' : 'right';`
   - *(검증: 3면 → `0`은 `'left'`, `1, 2`는 `'right'`; 4면 → `0, 1`은 `'left'`, `2, 3`은 `'right'`)*

4. **`toLogicalMarginsAndBleed(page: Partial<EdgeMarginsAndBleed>, side: FacingSide): LogicalMarginsAndBleed`**
   - `const pL = page.paddingLeft ?? 0; const pR = page.paddingRight ?? 0;`
   - `const bL = page.bleedLeft ?? 0; const bR = page.bleedRight ?? 0;`
   - `side === 'left'`이면:
     - `insideOrLeft: pR`, `outsideOrRight: pL`
     - `bleedInsideOrLeft: bR`, `bleedOutsideOrRight: bL`
   - `side === 'single' | 'right'`이면:
     - `insideOrLeft: pL`, `outsideOrRight: pR`
     - `bleedInsideOrLeft: bL`, `bleedOutsideOrRight: bR`

5. **`toPhysicalMarginsAndBleed(logical: LogicalMarginsAndBleed, side: FacingSide): EdgeMarginsAndBleed`**
   - `side === 'left'`이면 `paddingLeft = logical.outsideOrRight`, `paddingRight = logical.insideOrLeft`, `bleedLeft = logical.bleedOutsideOrRight`, `bleedRight = logical.bleedInsideOrLeft`.
   - `side === 'single' | 'right'`이면 `paddingLeft = logical.insideOrLeft`, `paddingRight = logical.outsideOrRight`, `bleedLeft = logical.bleedInsideOrLeft`, `bleedRight = logical.bleedOutsideOrRight`.

6. **`applyFacingSideConversion(page: PageData, fromSide: FacingSide, toSide: FacingSide): PageData`**
   - `fromSide === toSide`이면 `return page;` (참조 보존).
   - `const fromMirror = fromSide === 'left'; const toMirror = toSide === 'left';`
   - `if (fromMirror === toMirror) return page;` (예: `'single' ↔ 'right'`는 물리 좌/우가 동일 슬롯이므로 무변경 — 무손실 1:1 매핑!).
   - `fromMirror !== toMirror`인 경우(`'single'|'right'` ↔ `'left'`):
     - `paddingLeft` ↔ `paddingRight` 스왑 (둘 다 `undefined`이면 키 미생성, 한쪽만 있으면 반대쪽으로 이동하고 기존 키가 `undefined`였으면 `0` 또는 키 제거 정책 일관 유지 — 권장: `nextPaddingLeft = page.paddingRight`, `nextPaddingRight = page.paddingLeft`를 조건부 스프레드/delete로 정확히 교환).
     - `bleedLeft` ↔ `bleedRight` 스왑 (`omit-when-zero` 준수: `> 0`일 때만 키 부여, `0`이거나 `undefined`이면 `delete`).

7. **`resolveMasterSlotMarginsForTarget(master: MasterPageData, targetSlotPos: number, targetSpreadPages: number): PageData | undefined`**
   - `const slotPage = pickMasterSlotPage(master, targetSlotPos);`
   - `if (!slotPage) return undefined;`
   - 만약 `master.pages.length >= 2`이면:
     - 슬롯 자체가 이미 해당 `slotPos`용 좌/우 물리 여백을 보유한다. 단, `targetSpreadPages <= 1`(단면 문서)인데 2면 마스터를 적용한 경우, `slotPage`의 논리값(`slotSide = resolveFacingSide(master.pages.length, Math.min(targetSlotPos, master.pages.length - 1))`)을 추출해 `'single'`(`canon`)로 정규화해 돌려준다.
   - 만약 `master.pages.length === 1`이면:
     - 1면 마스터의 `pages[0]`은 canonical `(left = inside/left, right = outside/right)`로 해석하고, `toSide = resolveFacingSide(targetSpreadPages, targetSlotPos)`로 변환해 돌려준다(`applyFacingSideConversion(slotPage, 'single', toSide)`).

8. **`resolveInsertedPageSlotPos(params: { pages: ReadonlyArray<PageData>; spreadPages: number; pageStart: 'left' | 'right'; activePageId: string | null; requestedPageNumber?: number }): { effectivePageNumber: number; slotPos: number; facingSide: FacingSide }`**
   - `PageAddDialog`에서 새 페이지를 추가할 때, 삽입 직후 그 페이지가 차지할 예상 `effectivePageNumber`와 `slotPos`, `facingSide`를 계산한다 (`insertPage`와 동일한 삽입 규칙 사용: `requestedPageNumber` 미지정 시 `activePageId` 바로 뒤, 지정 시 `effective < requested` 마지막 위치 뒤).
   - `lead = pageStart === 'right' ? spread - 1 : 0;`
   - `slotPos = (lead + effectivePageNumber - 1) % spread;`
   - `facingSide = resolveFacingSide(spread, slotPos);`

9. **`syncDocumentSpreadMargins(prevDoc: DocumentData, nextDoc: DocumentData, options?: { syncDocumentToggleToPages?: boolean }): DocumentData`**
   - 이 함수가 **모든 구조 변경·문서 설정 변경의 단일 동기화 진입점**이다.
   - **동작 절차**:
     1. `prevSpread = prevDoc.spreadPages ?? 1`, `prevStart = prevDoc.pageStart ?? 'right'`.
     2. `nextSpread = nextDoc.spreadPages ?? 1`, `nextStart = nextDoc.pageStart ?? 'right'`.
     3. `prevSlotMap = resolvePageSlotPosMap(prevDoc)`, `nextSlotMap = resolvePageSlotPosMap(nextDoc)`.
     4. `prevPageById = new Map((prevDoc.pages ?? []).filter(p => p.id).map(p => [p.id!, p]))`.
     5. `masters = nextDoc.masters ?? []`.
     6. **1면 마스터(`m.pages.length === 1`) 처리**: 1면 마스터의 `pages[0]`은 항상 canonical `(left=inside/left, right=outside/right)`이므로 스왑하지 않는다. 다면 마스터(`m.pages.length >= 2`)도 슬롯 인덱스가 고정(`slot 0=left, slot 1=right`)이므로 `spreadPages`가 `1 ↔ 2+`로 바뀔 때도 슬롯 기하 자체는 유지한다.
     7. **`nextDoc.pages` 순회**:
        - 각 페이지 `page` (`id` 기준 `prevPage = prevPageById.get(page.id)`):
        - `nextPos = page.id ? (nextSlotMap.get(page.id) ?? 0) : 0`
        - `nextSide = resolveFacingSide(nextSpread, nextPos)`
        - `prevPos = page.id && prevPage ? (prevSlotMap.get(page.id) ?? nextPos) : nextPos`
        - `prevSide = prevPage ? resolveFacingSide(prevSpread, prevPos) : nextSide`
        - **분기 A (`page.masterId`가 존재하고 `page.marginOverridden !== true`이며 마스터를 찾을 수 있을 때)**:
          - `matchedSlot = resolveMasterSlotMarginsForTarget(master, nextPos, nextSpread)`
          - 단, `prevPage`가 없거나(`insertPage` 직후가 아니라 이미 `PageAddDialog`에서 셋팅된 경우는 `prevPage` 없음 — `landingSlotPos`가 다를 수 있으므로!), 또는 **`prevSide !== nextSide`이거나 `prevPos !== nextPos`일 때** (즉, 슬롯 위치/방향이 변했을 때):
            - `matchedSlot`의 `paddingTop/Right/Bottom/Left`, `bleedTop/Right/Bottom/Left`를 `page`에 반영한다!
            - *(중요: `prevPos === nextPos && prevSide === nextSide`이고 문서 `spreadPages`/`pageStart`도 바뀌지 않았으면 `page`를 건드리지 않아, 기존 테스트 및 수동 `PageSpecDialog` 미사용 일반 편집 시 불필요한 변경을 일으키지 않는다. 단, `prevSpread !== nextSpread` 또는 `prevStart !== nextStart`이면 `syncDocumentToggleToPages !== false` 조건 하에 반드시 재반영한다!)*
        - **분기 B (`page.marginOverridden === true`이거나 `page.masterId`가 없을 때)**:
          - `prevSide !== nextSide`이면 `applyFacingSideConversion(page, prevSide, nextSide)`를 반환한다!

> [!IMPORTANT]
> **검증 포인트 (무한 토글 대칭성):**
> `spreadPages: 1` 문서(1면·2면 모두 `L=20, R=10`)를 `DocumentSpecDialog`에서 `spreadPages: 2`(`pageStart: 'right'`)로 바꾸고 확인하면:
> - `prevSide = 'single'` → 1면은 `nextSide = 'right'` (`L=20, R=10` 유지), 2면은 `nextSide = 'left'` (`L=10, R=20` 자동 스왑!).
> - 다시 `DocumentSpecDialog`에서 `spreadPages: 1`로 되돌리면:
> - `prevSide = 'left'`였던 2면이 `nextSide = 'single'`로 바뀌며 다시 `L=20, R=10`으로 완벽히 복원된다!

### 4.4 수정: `packages/layout-element/src/engine/master-ops.ts`

1. **`createMasterPage(doc, spec)`**:
   - `spec.pages` 생성 시 `count = Math.max(1, Math.floor(spec.pageCount))`.
   - `spec`으로 들어온 여백·도련은 `count === 1`이면 `'single'` 기준, `count >= 2`이면 **인디자인 논리 `(Inside/Outside)` 입력값(즉 `spec.paddingLeft = inside`, `spec.paddingRight = outside`, `spec.bleedLeft = insideBleed`, `spec.bleedRight = outsideBleed`)** 으로 취급한다.
   - 각 슬롯 인덱스 `idx` (`0 .. count - 1`)에 대해:
     - `const slotSide = count >= 2 ? resolveFacingSide(count, idx) : 'single';`
     - `slotSide === 'left'`이면 `paddingLeft = spec.paddingRight`, `paddingRight = spec.paddingLeft`, `bleedLeft = spec.bleedRight`, `bleedRight = spec.bleedLeft`로 미러링하여 `createEmptySlotPage`에 전달한다!
   - *(주의: 기존 테스트 중 `createMasterPage`에 `paddingLeft: 20, paddingRight: 10, pageCount: 2`를 주면 이제 슬롯 0은 `L:10, R:20`, 슬롯 1은 `L:20, R:10`이 된다. 기존 [`master-page.test.ts`](../packages/layout-element/src/engine/__tests__/master-page.test.ts) 및 [`master-edit-ops.test.ts`](../packages/layout-editor/src/components/page/master-edit-ops.test.ts)에서 대칭이 아닌 값으로 슬롯 0의 좌/우를 단언하는 테스트가 있는지 확인하고, 필요 시 테스트 기대치를 인디자인 표준에 맞게 갱신한다.)*
2. **`applyMasterToPages(doc, pageIds, masterId, options)`**:
   - `clearOverrides !== false`일 때 `delete next.marginOverridden`.
   - `syncGeometry && targetMaster`일 때 기존 `pickMasterSlotPage(targetMaster, slotPos)` 대신 `resolveMasterSlotMarginsForTarget(targetMaster, slotPos, doc.spreadPages ?? 1)`를 사용해 1면 마스터를 2면 문서에 적용할 때도 왼면/오른면이 자동 미러링되도록 한다(단, `width`/`height`/`columns`/`gap`은 기존 `slotPage`에서 그대로 복사).
3. **`reapplyMasterPreservingContent(doc, pageIds, options)`**:
   - `syncPageGeometry`가 참일 때 `delete updatedPage.marginOverridden` 처리하고 `resolveMasterSlotMarginsForTarget`로 최신 슬롯 여백·도련을 동기화한다.

---

## 5. Phase 2: `@publix/layout-editor` 다이얼로그 · 미리보기 · 폼 (`packages/layout-editor/`)

### 5.1 수정: `packages/layout-editor/src/components/dialog/page-spec-form.tsx`

1. `PageSpecFormProps`에 옵셔널 prop 추가:
   ```ts
   /** 'physical'(기본값): 좌측/우측 · 'facing': 안쪽/바깥쪽 */
   edgeMode?: EdgeMode;
   ```
   *(기존 호출처와의 하위 호환을 위해 미지정 시 `'physical'`로 동작한다.)*
2. **표시/편집 매핑 규약**:
   - `PageSpecFormValues` 타입의 키 이름(`paddingLeft`, `paddingRight`, `bleedLeft`, `bleedRight`)은 그대로 유지하되, **`edgeMode === 'facing'`일 때 UI 라벨만 전환**하거나(즉 `value`는 호출처가 canonical `(left=inside, right=outside)`로 넘기고, 라벨만 `'안쪽 여백'` / `'바깥쪽 여백'`, `'안쪽 도련'` / `'바깥쪽 도련'`으로 렌더링!):
     ```ts
     const PADDING_FIELDS_PHYSICAL = [
       { key: 'paddingTop', label: '상단 여백', id: 'page-spec-padding-top' },
       { key: 'paddingBottom', label: '하단 여백', id: 'page-spec-padding-bottom' },
       { key: 'paddingLeft', label: '좌측 여백', id: 'page-spec-padding-left' },
       { key: 'paddingRight', label: '우측 여백', id: 'page-spec-padding-right' },
     ] as const;

     const PADDING_FIELDS_FACING = [
       { key: 'paddingTop', label: '상단 여백', id: 'page-spec-padding-top' },
       { key: 'paddingBottom', label: '하단 여백', id: 'page-spec-padding-bottom' },
       { key: 'paddingLeft', label: '안쪽 여백', id: 'page-spec-padding-left' },
       { key: 'paddingRight', label: '바깥쪽 여백', id: 'page-spec-padding-right' },
     ] as const;
     ```
     - **장점**: `DocumentSpecDialog`, `PageSpecDialog`, `MasterPageDialog`에서 `edgeMode`가 `'physical' ↔ 'facing'`으로 전환될 때 `form.paddingLeft`와 `form.paddingRight` 값을 복사·스왑할 필요조차 없이 **자동으로 `좌측 ↔ 안쪽`, `우측 ↔ 바깥쪽` 1:1 무손실 매핑**이 이루어진다!
     - `BLEED_FIELDS_PHYSICAL` / `BLEED_FIELDS_FACING`도 동일한 구조(`'안쪽 도련'`, `'바깥쪽 도련'`)로 정의한다.

### 5.2 수정: `packages/layout-editor/src/components/dialog/page-spec-dialog.tsx`

1. **Props 확장**:
   ```ts
   type PageSpecDialogProps = {
     open: boolean;
     onOpenChange: (open: boolean) => void;
     initialGeometry: PageGeometrySpec;
     targetLabel?: string;
     applyToAllLabel?: string | undefined;
     defaultApplyToAll?: boolean | undefined;
     /** 'physical'(기본): 좌/우 입력 · 'facing': 안쪽/바깥쪽 입력 (initialGeometry는 canonical inside=left, outside=right 또는 physical) */
     edgeMode?: EdgeMode;
     /** 미리보기에서 제본선(Spine) 위치를 시각화할 기준 방향 ('single' | 'left' | 'right') */
     previewFacingSide?: FacingSide;
     onSubmit: (spec: PageGeometrySpec, applyToAll?: boolean) => void;
   };
   ```
   - `PageSpecDialog`의 `initialGeometry` 계약:
     - `edgeMode === 'facing'`일 때 호출처(`layout-editor.tsx`)가 대상 면의 물리 값을 `toLogicalMarginsAndBleed(page, side)`로 변환하여 canonical `(paddingLeft = inside, paddingRight = outside, bleedLeft = insideBleed, bleedRight = outsideBleed)`로 넘긴다.
     - `onSubmit(spec, applyToAll)`의 `spec` 역시 canonical `(paddingLeft = inside, paddingRight = outside)`로 반환되므로, 호출처에서 각 대상 페이지/슬롯의 `facingSide`에 맞춰 `toPhysicalMarginsAndBleed`로 변환해 기록한다!
2. **`PageSpecPreview` 개선**:
   - `previewFacingSide`가 `'left'` 또는 `'right'`일 때:
     - 미리보기 용지의 제본선 변(Left면이면 우측 변, Right면이면 좌측 변)에 **두꺼운 제본선 강조(예: `border-r-2 border-indigo-600` 또는 `border-l-2 border-indigo-600`) 및 `"제본선(안쪽)"` 배지**를 렌더링하고, 미리보기 자체의 여백/도련 박스도 `previewFacingSide === 'left'`일 때는 좌/우를 반전해 실제 지면 모양 그대로 미리보이게 한다!
   - 단, `applyToAll === true`이거나 다중 페이지(`previewFacingSide === 'single'` & `edgeMode === 'facing'`)일 때는 1면(오른면) 기준 미리보기임을 하단 보조 라벨(`안쪽/바깥쪽 기준 (오른면 예시)`)로 표시한다.
3. 검증 메시지 보완:
   - `edgeMode === 'facing'`이면 `"좌우 여백의 합이..."` 대신 `"안쪽/바깥쪽 여백의 합이 지면 폭보다 큽니다."`로 표시.

### 5.3 수정: `packages/layout-editor/src/components/dialog/document-spec-dialog.tsx`

1. **`DocumentSpec` 타입 및 Props 확장**:
   - `DocumentSpec`에 `pageStart: 'left' | 'right';` 추가.
   - `DocumentSpecDialogProps`에 `pageStart?: 'left' | 'right';` (기본 `'right'`) 추가.
2. **UI 동작**:
   - `<PageSpecForm ... edgeMode={resolveEdgeMode(spreadPages)} />` 전달.
   - 사용자가 `펼침` 셀렉트를 `단면(1)` ↔ `2면/3면/4면`으로 바꾸는 순간 `PageSpecForm`의 라벨이 실시간으로 `좌측/우측 여백·도련` ↔ `안쪽/바깥쪽 여백·도련`으로 전환되며 입력값은 1:1 유지된다.
   - `spreadPages >= 2`일 때 `시작 면` 셀렉트(`'right'`: `오른면 시작 (일반 책자)`, `'left'`: `왼면 시작`)를 노출(또는 활성화, 단면일 때는 disabled/숨김).
   - `PageAddPreview` 하단 또는 폼 안내 문구로 `spreadPages >= 2` 시 `"안쪽/바깥쪽 여백·도련은 오른면(1면) 기준으로 미리보기되며, 왼면에는 자동 대칭 적용됩니다."`를 표시한다.

### 5.4 수정: `packages/layout-editor/src/components/dialog/master-page-dialog.tsx`

1. 현재 `MasterPageDialog`의 `기본 설정` 탭에는 `접두사`, `이름`, `기준 마스터`, `면 구성(pageCount)`이 있고 `단 설정`과 `텍스트 스타일` 탭이 있다(여백·도련 입력은 `PageSpecDialog`가 담당하고, `MasterPageDialog`는 생성 시 `initialGeometry`에서 여백을 계승하며 `단 설정` 탭의 `editableWidth` 계산에 사용함).
2. **중요 수정 지점**:
   - `mode === 'create'`일 때, `pageCount >= 2`인 새 마스터를 생성하면 `MasterPageDialog`는 `initialGeometry`에 들어온 문서 기준 `(left=inside, right=outside)`를 `createMasterPage`에 그대로 넘기고, Phase 1의 `createMasterPage`가 `slot 0`(왼면)은 자동 미러링(`L=outside, R=inside`), `slot 1`(오른면)은 `(L=inside, R=outside)`로 생성하도록 한다!
   - `mode === 'edit'`일 때 `pageCount`를 `1 → 2`로 늘릴 경우: `updateMasterPage`에서 새로 추가되는 `slot 1`은 `slot 0`을 단순 복제하지 말고 `applyFacingSideConversion(baseSlot, 'single', 'right')`(또는 기존 `slot 0`이 단면이면 `slot 0`을 `'left'`로, `slot 1`을 `'right'`로 변환하는지 결정)를 명확히 처리한다:
     - **확정 규칙**: `1면 → 2면 이상`으로 마스터 면 구성을 확장할 때는 `slot 0`(기존 단면 슬롯, canonical `L=inside, R=outside`로 작성되었을 가능성이 높음)을 그대로 `slot 0`에 두되(기존 마스터 프레임 좌표 보호!), 새로 생성되는 `slot 1+`는 `slot 0`의 기하를 복사하거나 대칭 미러링한다. *(이유: `slot 0`에 이미 배치된 프레임이 있을 수 있으므로 기존 슬롯의 여백을 갑자기 뒤집으면 프레임과 어긋날 수 있음. 2면 마스터 생성 직후부터는 `PageSpecDialog`로 좌/우 슬롯을 안쪽/바깥쪽으로 편집한다.)*

### 5.5 수정: `packages/layout-editor/src/components/dialog/page-add-dialog.tsx`

1. **Props 확장**:
   ```ts
   type PageAddDialogProps = {
     open: boolean;
     onOpenChange: (open: boolean) => void;
     defaults: PageAddDefaults;
     masters?: ReadonlyArray<MasterPageData>;
     defaultMasterId?: string;
     /** 새 페이지가 착지할 예상 슬롯 위치(0-based) 및 문서 펼침 수 — 마스터 슬롯 매칭용 */
     landingSlotPos?: number;
     spreadPages?: number;
     onSubmit: (spec: PageAddSpec) => void;
   };
   ```
   *(더 정확한 구현: `pageNumber` 입력이 바뀌면 `effectivePageNumber`가 달라져 `landingSlotPos`도 바뀔 수 있으므로, `existingPages?: ReadonlyArray<PageData>`, `activePageId?: string | null`, `pageStart?: 'left' | 'right'`, `spreadPages?: number`를 받아 `useMemo`로 `form.pageNumber` 변경 시에도 즉시 `landingSlotPos`를 계산해 마스터 슬롯을 동적 매칭할 수도 있다! 본 명세서는 이 **동적 `landingSlotPos` 계산 방식**을 권장한다.)*
2. **`applyMasterGeometry(masterId)` 수정**:
   - 기존 `const slot = master?.pages[0];` 제거!
   - `const { slotPos, facingSide } = resolveInsertedPageSlotPos(...)` 산출.
   - `const slot = resolveMasterSlotMarginsForTarget(master, slotPos, spreadPages ?? 1);` (및 `columns`/`gap`/`textStyle`/`paragraphStyle`은 `pickMasterSlotPage(master, slotPos)`에서 획득)를 사용하여 `form`에 반영한다!
   - `PageAddPreview`에도 현재 계산된 `facingSide`가 `'left'` 또는 `'right'`일 때 `"추가될 면 위치: 왼면(안쪽=우측) / 오른면(안쪽=좌측)"` 안내 문구 표시.

---

## 6. Phase 3: 페이지 구조 연산 배선 및 에이전트 명령 정합 (`layout-editor.tsx` · `editor-commands.ts`)

### 6.1 수정: `packages/layout-editor/src/components/layout-editor.tsx`

1. **`commitPages` 내부 자동 동기화 배선** (가장 깔끔한 단일 지점):
   - `commitPages`가 호출되는 모든 경로(`handleAddPage`, `handleRemovePagesConfirm`, `handleReorderPages`, `handleReorderConfirm`, `handlePageNumberConfirm`, `setPageSectionName` 등)에서 `prevDoc` → `nextDoc = { ...current, pages: nextPages }`를 만든 뒤:
     ```ts
     const syncedDoc = syncDocumentSpreadMargins(current, nextDoc);
     ```
     를 통과시켜 커밋한다!
   - **주의 (`handleAddPage`)**: `PageAddDialog`가 이미 착지 `slotPos`에 맞춰 `spec.padding*`/`bleed*`를 생성했다면 `syncDocumentSpreadMargins`는 새 페이지(`prevPage === undefined`)에 대해서는 `slotPos` 일치 마스터 슬롯과 값이 동일하거나 이미 설정된 값을 보존한다(새 페이지는 `prevPage`가 없으므로 분기 B의 스왑 대상이 아니며, 분기 A도 `masterId`가 있을 때 슬롯과 동일하므로 안전).
2. **`handleEditPageSpec(pageIds)` 및 `handleEditMasterSpec(masterId, slotIndex)` 수정**:
   - `spreadPages = current.spreadPages ?? 1`
   - `edgeMode = resolveEdgeMode(spreadPages)` (일반 페이지 편집 시) / 마스터 편집 시 `master.pages.length >= 2 || spreadPages >= 2 ? 'facing' : 'physical'`.
   - **일반 페이지 편집 (`handleEditPageSpec`)**:
     - `slotPosMap = resolvePageSlotPosMap(current)`
     - 대표 페이지 `first`의 `firstSide = resolveFacingSide(spreadPages, slotPosMap.get(first.id ?? '') ?? 0)`.
     - `edgeMode === 'facing'`이면 `logical = toLogicalMarginsAndBleed(first, firstSide)`를 구해 `initialGeometry`에 `paddingLeft: logical.insideOrLeft`, `paddingRight: logical.outsideOrRight`, `bleedLeft: logical.bleedInsideOrLeft`, `bleedRight: logical.bleedOutsideOrRight`로 전달한다.
     - `previewFacingSide`: 단일 선택이거나 선택된 모든 페이지가 같은 `facingSide`이면 그 `facingSide`, 좌/우 혼합 다중 선택이면 `'right'`(오른면 예시).
   - **일반 페이지 확정 (`handlePageSpecConfirm`, `kind === 'pages'`)**:
     - 각 대상 페이지 `p`마다 `pSide = resolveFacingSide(spreadPages, slotPosMap.get(p.id ?? '') ?? 0)`.
     - `edgeMode === 'facing'`이면 `spec`을 `toPhysicalMarginsAndBleed(logicalFromSpec(spec), pSide)`로 변환하여 `p`에 적용.
     - `p.masterId !== undefined`이면 `p.marginOverridden = true` 설정! (`masterId === undefined`이면 `marginOverridden` 미설정).
   - **마스터 슬롯 편집 (`handleEditMasterSpec` & `handlePageSpecConfirm`, `kind === 'master'`)**:
     - `masterEdgeMode = master.pages.length >= 2 || spreadPages >= 2 ? 'facing' : 'physical'`.
     - `slotIndex`의 `slotSide = master.pages.length >= 2 ? resolveFacingSide(master.pages.length, resolvedIdx) : 'single'`.
     - `masterEdgeMode === 'facing'`이면 `toLogicalMarginsAndBleed(slot, slotSide)`로 변환해 다이얼로그에 전달.
     - 확정 시 `applyAllSlots`이 참이면 모든 슬롯 `idx`에 대해 각각 `resolveFacingSide(master.pages.length, idx)`(단면 마스터는 `'single'`)로 `toPhysicalMarginsAndBleed` 변환 적용!
     - *(보너스: 마스터 슬롯 규격을 수정했을 때 마스터와 연결된 미오버라이드 페이지들(`!p.marginOverridden`)도 즉시 재동기화할지 여부 확인 — `syncDocumentSpreadMargins` 또는 `reapply` 옵션으로 일관성 유지 가능; 기존 동작과 동일하게 마스터 편집 직후 미오버라이드 페이지의 여백도 동기화하려면 `marginOverridden !== true`인 연결 페이지를 새 슬롯 기하로 갱신한다.)*
3. **`handleOpenDocumentSpec` & `handleDocumentSpecConfirm` 수정**:
   - `DocumentSpecDialog`에 `pageStart={current.pageStart ?? 'right'}` 전달.
   - `handleDocumentSpecConfirm(spec)`에서 `nextDoc` 조립 시 `pageStart: spec.pageStart`, `spreadPages: spec.spreadPages`, `outputMode: spec.outputMode` 반영 후:
     ```ts
     const synced = syncDocumentSpreadMargins(current, nextDoc, { syncDocumentToggleToPages: true });
     commitDocument(synced);
     ```
     호출!
4. **`handleAddPageOpen` & `<PageAddDialog>`**:
   - `PageAddDialog`에 `spreadPages={pageData.spreadPages ?? 1}`, `pageStart={pageData.pageStart ?? 'right'}`, `existingPages={pageData.pages ?? []}`, `activePageId={activePageId}` 전달.

### 6.2 수정: `packages/layout-editor/src/lib/editor-commands.ts`

에이전트 배치 명령(`applyLayoutOps`)에서도 UI와 동일한 일관성을 유지한다:

1. `case "page":` (`page.setProps`)에서 `op.paddingLeft !== undefined || op.paddingRight !== undefined || op.paddingTop !== undefined || op.paddingBottom !== undefined`이고 `page.data.masterId !== undefined`이면 `marginOverridden: true`를 함께 설정한다.
2. 배치 루프 종료 직전(`docPatch.pageStart !== undefined || docPatch.spreadPages !== undefined`이거나 `page.add` / `page.delete` / `page.reorder` / `page.setProps`로 `pageNumber`가 바뀐 경우):
   - `before` 문서 스냅샷과 현재 `readPageDataFlushed(deps.element)`를 비교해 `syncDocumentSpreadMargins(before, current, { syncDocumentToggleToPages: true })`를 적용하고 `deps.element.data`를 갱신한다.
   - *(참고: `packages/dto/src/agent/layout-op.schema.ts`의 기존 `PageSetPropsOpSchema`는 물리 `paddingLeft/Right` 및 `pageStart`, `spreadPages`를 이미 갖고 있으므로 스키마 호환성을 깨뜨리지 않고 그대로 동작한다.)*

---

## 7. 비범위(Out of Scope) 및 경계 조건

그린필드 에이전트가 범위를 과도하게 넓히지 않도록 아래 항목은 **명시적으로 이번 작업에서 제외**한다:

1. **InDesign `Adjust Layout`(기존 `absolute` 프레임 X 좌표 자동 이동)**:
   - `static` 프레임은 `GridCalculatorEngine`이 `paddingLeft`에서 컬럼을 시작하므로 여백 대칭 반전 시 자동으로 새 안전 영역에 맞춰 이동한다.
   - 반면 `absolute` 프레임(`frame.left`는 용지 좌상단 기준 절대 mm)을 `ΔpaddingLeft`만큼 강제 평행이동하면 의도적 여백 침범 배치(Bleed 배경 이미지, 페이지 테두리 장식 등)가 깨질 수 있으므로, 본 작업에서는 `absolute` 프레임 좌표를 자동 이동하지 않는다.
2. **비대칭 `columns: number[]` 배열 자동 뒤집기(`reverse()`)**:
   - 마스터에 연결된 미오버라이드 페이지(`!marginOverridden`)는 마스터 슬롯의 `columns`/`gap`을 그대로 따르므로 좌/우 다른 단 폭도 마스터 슬롯에서 자동 반영된다.
   - 로컬 오버라이드/독립 페이지의 셔플에서는 `paddingLeft↔paddingRight`, `bleedLeft↔bleedRight`만 스왑한다(`editableWidth = width - inside - outside`가 불변이므로 기존 `columns` 합계 검증은 항상 유효하다).
3. **인쇄(`apps/pdf-gen`) 및 DOM 렌더러 변경**:
   - `render-pdf.ts`, `extract-post-data.ts`, `page.element.ts`, `document.element.ts`는 이미 물리 `paddingLeft/Right`, `bleedLeft/Right`를 정확히 해석하므로 수정하지 않는다.

---

## 8. 구현 완료 검증 게이트 (Definition of Done)

모든 Phase 구현 완료 후 아래 명령을 순서대로 실행하여 **타입 에러 0건 · 테스트 실패 0건**을 확인해야 한다.

```bash
# 1. layout-element 타입체크 · 테스트 · dist 빌드 (반드시 먼저 실행!)
pnpm --filter layout-element tsc --noEmit
pnpm --filter layout-element vitest run
pnpm --filter layout-element build

# 2. layout-editor · dto · pdf-gen 타입체크 및 테스트
pnpm --filter @publix/dto tsc --noEmit
pnpm --filter @publix/layout-editor tsc --noEmit
pnpm --filter @publix/layout-editor vitest run
pnpm --filter pdf-gen tsc --noEmit
pnpm --filter pdf-gen vitest run
```

### 필수 신규 작성 테스트 목록

1. **`packages/layout-element/src/engine/__tests__/spread-facing.test.ts` (신설)**:
   - **Byte-Identity 회귀**: `marginOverridden: false`/`undefined` 및 마스터 미연결 페이지에서 `normalizeDocumentData` 후 `marginOverridden` 키 미방출 검증.
   - **`resolveFacingSide`**: `spread=1` → `'single'`; `spread=2` → `0:'left', 1:'right'`; `spread=3` → `0:'left', 1:'right', 2:'right'`; `spread=4` → `0,1:'left', 2,3:'right'`.
   - **무손실 왕복 변환 (`1 ↔ 2+`)**: `spreadPages: 1` (`L=20, R=10`, `bleedL=0, bleedR=3`) → `spreadPages: 2` (`pageStart: 'right'`) 전환 시 1면(`L=20, R=10`)·2면(`L=10, R=20`, `bleedL=3, bleedR=0`) 대칭 적용 후, 다시 `spreadPages: 1`로 복귀 시 1·2면 모두 원래 `L=20, R=10, bleedL=0, bleedR=3`으로 완전 복원.
   - **`syncDocumentSpreadMargins` 시나리오**:
     - 페이지 삽입/삭제/드래그 재정렬/면번호 변경으로 `왼면 ↔ 오른면` 전환 시:
       - 마스터 연결(`!marginOverridden`) 페이지 → 새 `slotPos` 마스터 슬롯 기하 상속 (1면 마스터 포함 대칭).
       - 로컬 오버라이드(`marginOverridden: true`) 페이지 & 마스터 미연결 페이지 → 자신의 `(안쪽, 바깥쪽)` 여백·도련 유지한 채 물리 좌/우만 대칭 스왑.
   - **`createMasterPage` / `applyMasterToPages` / `reapplyMasterPreservingContent`**:
     - `pageCount: 2` 마스터 생성 시 슬롯 0(`L=outside, R=inside`)과 슬롯 1(`L=inside, R=outside`) 대칭 생성 검증.
     - `reapplyMasterPreservingContent` 실행 시 `marginOverridden` 초기화 및 마스터 기하 재동기화 검증.
2. **`packages/layout-editor/src/components/dialog/page-add-dialog.test.tsx` (확장)**:
   - **`PageSpecForm` / `PageSpecDialog`**: `edgeMode: 'facing'`일 때 `'안쪽 여백'`, `'바깥쪽 여백'`, `'안쪽 도련'`, `'바깥쪽 도련'` 라벨 렌더링 및 `previewFacingSide: 'left'` 시 제본선 표시 검증.
   - **`DocumentSpecDialog`**: `펼침`을 `단면` ↔ `2면` 전환 시 라벨 즉시 전환 및 `시작 면` 셀렉트 노출, `paddingLeft`/`paddingRight` 값 1:1 보존 검증.
   - **`PageAddDialog`**: 2면 마스터 선택 시 착지 예상 위치(`landingSlotPos = 1` 오른면 vs `0` 왼면)에 따라 `master.pages[1]` vs `master.pages[0]` 여백·도련을 정확히 승계하는지 검증.
3. **`packages/layout-editor/src/components/page/master-edit-ops.test.ts` & `editor-commands.test.ts` (확장)**:
   - 다중 페이지 선택(1면 오른면 + 2면 왼면) 후 `PageSpecDialog`로 `안쪽=25, 바깥쪽=10` 확정 시 1면(`L=25, R=10`)·2면(`L=10, R=25`) 대칭 기록 및 `marginOverridden: true` 부여 검증.
   - `applyLayoutOps`에서 `page.setProps`로 `spreadPages: 2` 또는 `pageStart: 'left'` 변경 시 기존 페이지 여백·도련 대칭 동기화 검증.
