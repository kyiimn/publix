# 상용 DTP 마스터 페이지(Parent Page) 및 동적 텍스트 변수 토큰 상세 구현 설계서

> **작성일:** 2026-11-24  
> **상태:** 설계 확정 (Confirmed — 구현 착수 가능)  
> **대상 패키지:** `packages/layout-element` · `packages/layout-editor` · `packages/dto` · `apps/pdf-gen`  
> **문서 목적:** 컨텍스트가 없는 그린필드(Greenfield) 에이전트가 본 문서만 읽고 Phase 1부터 Phase 5까지 즉시 코드를 작성·검증할 수 있도록 파일 경로, 타입/함수 시그니처, 삽입 위치, 알고리즘, 엣지 케이스, 테스트 명세를 완결된 형태로 정의한다.

---

## 목차

1. [사전 숙지 규약 및 아키텍처 불변식](#1-사전-숙지-규약-및-아키텍처-불변식)
2. [확정된 설계 결정 사항 및 핵심 아키텍처](#2-확정된-설계-결정-사항-및-핵심-아키텍처)
3. [Phase 1: 데이터 스키마 및 정규화 (`packages/layout-element/src/types/`)](#3-phase-1-데이터-스키마-및-정규화-packageslayout-elementsrctypes)
4. [Phase 2: 순수 엔진 마스터 투영 및 동적 변수 조판 (`packages/layout-element/src/engine/`)](#4-phase-2-순수-엔진-마스터-투영-및-동적-변수-조판-packageslayout-elementsrcengine)
5. [Phase 3: 웹 컴포넌트 DOM 및 `EditManager` / `TextEditController` (`packages/layout-element/`)](#5-phase-3-웹-컴포넌트-dom-및-editmanager--texteditcontroller-packageslayout-element)
6. [Phase 4: `@publix/layout-editor` UI 및 편집 워크플로우 (`packages/layout-editor/`)](#6-phase-4-publixlayout-editor-ui-및-편집-워크플로우-packageslayout-editor)
7. [Phase 5: `apps/pdf-gen` 인쇄 패리티 및 `packages/dto` 확장](#7-phase-5-appspdf-gen-인쇄-패리티-및-packagesdto-확장)
8. [구현 완료 검증 게이트 (Definition of Done)](#8-구현-완료-검증-게이트-definition-of-done)
9. [사용자 기능 · 단축키 · 시나리오별 조작 가이드](#9-사용자-기능--단축키--시나리오별-조작-가이드)

---

## 1. 사전 숙지 규약 및 아키텍처 불변식

구현 에이전트는 코드 작성 전 반드시 아래 모노레포 규칙([`AGENTS.md`](../AGENTS.md), [`RULES.md`](../RULES.md))을 준수해야 한다.

1. **TypeScript & 코딩 스타일 (`RULES.md#code-standards`)**
   - `strict: true`, `noImplicitReturns: true`, `exactOptionalPropertyTypes: true` 환경이다.
   - `any` 사용 절대 금지 (`unknown` + 타입 가드 사용).
   - 옵셔널 프로퍼티를 객체 리터럴에 넣을 때는 `undefined`를 직접 할당하지 말고 반드시 **조건부 스프레드**를 사용한다:
     ```ts
     // GOOD
     const page: PageData = {
       ...base,
       ...(masterId !== undefined && { masterId }),
     };
     // BAD (exactOptionalPropertyTypes 위반 및 직렬화 키 잔류)
     const page: PageData = { ...base, masterId: undefined };
     ```
   - 타입 정의는 `type` 우선(`type-first`), 함수는 화살표 함수 우선(`arrow-first`, 단 호이스팅이 필요한 최상위 유틸이나 기존 `layout-element` 클래스 메서드는 해당 파일 컨벤션 준수).
2. **배럴(Barrel) 규칙 (`RULES.md#barrels`)**
   - 각 디렉터리의 `index.ts`만 하위 모듈을 `export * from './...'`로 재수출한다. 일반 소스 파일에서 다른 모듈의 심볼을 import 후 re-export하는 pass-through는 금지한다.
   - `@publix/layout-editor` 내부에서는 `@/` alias를 쓰지 않고 **상대 경로(`../`, `./`)**만 사용한다 (`packages/layout-element`는 자체 빌드 설정에 따라 `@/` 사용 가능).
3. **직렬화 Byte-Identity (`omit-when-*`) 불변식**
   - 마스터 페이지·섹션·동적 변수 토큰을 사용하지 않은 기존 CTS 문서를 `normalizeDocumentData(doc)` 및 `docEngine.data` / `pageEngine.extractData`에 통과시켰을 때, **신규 키가 단 하나도 방출되지 않아야 한다.**
   - `masters: []` → 생략(`undefined`), `overriddenMasterFrameIds: []` → 생략, `sectionName: ""` → 생략, `masterLayer: 'underlay'` → 생략, `_masterProjected` → `extractData`에서 완전 제거.
4. **`layout-element` dist 빌드 선행 규칙**
   - `@publix/layout-editor`와 `apps/pdf-gen`은 `packages/layout-element`의 **빌드된 `dist/`**를 소비한다.
   - 따라서 Phase 1~3(`packages/layout-element`) 구현·테스트 완료 후 반드시 `packages/layout-element` 디렉터리에서 `pnpm build`(또는 사용자 승인 후 빌드)를 실행해 `dist`를 갱신한 뒤 Phase 4(`packages/layout-editor`)의 타입체크·테스트를 실행해야 한다.
5. **Z-Index 규약 (`RULES.md#z-index`)**
   - 저장 데이터(`FrameData.zIndex`)는 항상 `0` ~ `90000`(`Z_INDEX_MAX_LAYOUT`) 범위만 허용한다 (`90001` 이상을 데이터에 저장 금지).
   - 마스터 프레임의 전/후면 레이어 구분은 저장 `zIndex` 변조가 아니라 **`FrameData.masterLayer: 'underlay' | 'overlay'`** 필드로 저장하고, 런타임 `FrameEngine.renderZIndex`와 `PageEngine.printPostData`에서 해석한다.

---

## 2. 확정된 설계 결정 사항 및 핵심 아키텍처

### 2.1 확정된 제품 결정 사항 (3건)
1. **마스터 여백/단 그리드(`padding*`, `columns`, `gap`, `width`, `height`) 동기화**: 마스터 수정 다이얼로그에 `"연결된 페이지의 여백 및 단 설정 동기화(기본 체크)"` 옵션을 두어, 체크 시 해당 마스터(및 그 마스터를 상속하는 자식 마스터)가 적용된 일반 페이지들의 기하 설정을 일괄 갱신한다.
2. **다단계 마스터 상속(`basedOnMasterId`)**: `A-마스터` ← `B-마스터` ← `일반 페이지` 체인 병합을 Phase 1~2에서 즉시 구현한다. 루트 마스터부터 자식 마스터 순서로 프레임을 합성하며, 자식 마스터 슬롯의 `overriddenMasterFrameIds`로 부모 마스터의 특정 프레임을 제외/대체할 수 있다.
3. **동적 텍스트 변수 토큰 3종 지원**:
   - `pageNumber`: 현재 페이지의 유효 면 번호 (`resolvePageEffectiveNumbers`)
   - `pageCount`: 문서 전체 페이지 수 (`pages.length`)
   - `sectionName`: 현재 페이지의 유효 챕터/섹션 이름 (`resolvePageEffectiveSections` — 시작 페이지에 `PageData.sectionName`을 지정하면 다음 섹션 시작 페이지 직전까지 전방 상속)

### 2.2 핵심 설계 메커니즘: "런타임 투영 프레임 (`_masterProjected`)"

마스터 프레임을 위해 별도의 렌더러·인쇄기·히트 테스터를 중복 작성하지 않는다. 대신 **런타임 투영 프레임(Projected Master Frame)** 아키텍처를 사용한다:

```mermaid
flowchart LR
  subgraph Storage["저장 데이터 (JSON)"]
    M["DocumentData.masters[]\n원본 마스터 프레임"]
    P["DocumentData.pages[]\nmasterId + 고유 children만 저장"]
  end

  subgraph Runtime["런타임 엔진 & DOM (DocumentEngine / LayoutPageElement)"]
    Proj["MasterResolver.projectMasterFramesForPage()\n• id: 'masterproj:{pageId}:{originId}'\n• masterOriginId: '{originId}'\n• _masterProjected: true\n• lock: true (일반 클릭/드래그 자동 차단)"]
    Tree["PageEngine._childFrameEngines\n투영 프레임 + 고유 프레임 단일 트리\n(텍스트·이미지·표·회전·회피·인쇄 100% 공유)"]
  end

  subgraph Save["저장/추출 (extractData / _rawData)"]
    Filter["filter(f => !f._masterProjected)\n투영 프레임 100% 소거 → 순수 PageData 복원"]
  end

  M --> Proj
  P --> Proj
  Proj --> Tree
  Tree --> Filter
```

* **장점**:
  1. 마스터 안에 텍스트, 이미지(`contour` 알파 회피 포함), 테이블, 중첩 프레임, 회전 프레임이 있어도 기존 `FrameEngine` / `LayoutFrameElement`가 **코드 중복 0줄**로 그대로 렌더링·인쇄한다.
  2. 투영된 프레임에는 `lock: true`가 강제되므로 기존 CTS 템플릿/면머리(`role: 'header'`)와 동일하게 `EditManager`가 일반 선택·이동·리사이즈·텍스트 포커스를 자동 차단한다.
  3. DOM에 실제 `<x-layout-frame data-master-projected="true" data-master-origin-id="...">`로 존재하므로, `Ctrl+Shift+Click`이나 우클릭 컨텍스트 메뉴에서 별도 기하 역산 없이 즉시 대상 마스터 프레임을 식별해 **잠금 해제(Override)**할 수 있다.
  4. `PageEngine.extractData`와 `LayoutPageElement._collectChildrenData()`에서 `_masterProjected === true`(또는 `data-master-projected="true"`)인 프레임을 필터링하므로 저장 JSON에는 절대 유입되지 않는다.

---

## 3. Phase 1: 데이터 스키마 및 정규화 (`packages/layout-element/src/types/`)

### 3.1 신설: `packages/layout-element/src/types/layout/master-page.type.ts`

```ts
import type { LockupData } from "./document.type";
import type { PageData } from "./page.type";

/**
 * 동적 텍스트 변수 토큰 종류.
 *
 * - `'pageNumber'`: 현재 페이지의 유효 면 번호 (`resolvePageEffectiveNumbers` 산출값, 마스터 편집 뷰에서는 마스터 `prefix`)
 * - `'pageCount'`: 문서 전체 페이지 수 (`DocumentData.pages.length`)
 * - `'sectionName'`: 현재 페이지의 유효 섹션/장 이름 (`resolvePageEffectiveSections` 산출값)
 */
export type TextVariableKind = 'pageNumber' | 'pageCount' | 'sectionName';

/**
 * 페이지별 동적 변수 치환 문맥.
 * `DocumentEngine`이 산출하여 각 `PageEngine` → `FrameEngine` → `TextFrameEngine`으로 전파한다.
 */
export type PageVariableContext = {
  /** 현재 페이지 번호 문자열 (예: '1', '12', 또는 마스터 편집 모드 시 'A') */
  pageNumber: string;
  /** 전체 페이지 수 문자열 (예: '32', 또는 마스터 편집 모드 시 'A') */
  pageCount: string;
  /** 현재 페이지의 유효 섹션 이름 (없으면 빈 문자열 '', 마스터 편집 모드 시 '<섹션 이름>') */
  sectionName: string;
};

/**
 * 마스터 페이지(Parent Page) 스프레드 데이터.
 *
 * 단면(`pages.length === 1`) 또는 좌/우 펼침면(`pages.length === 2`, 최대 `spreadPages`) 슬롯을 소유한다.
 * 각 슬롯은 일반 `PageData`와 동일한 구조를 가지며, 슬롯 0은 좌측(Verso/단면), 슬롯 1은 우측(Recto)에 대응한다.
 */
export type MasterPageData = {
  /** 마스터 고유 식별자 (UUID) */
  id: string;

  /** 페이지 패널 배지용 짧은 접두사 (예: 'A', 'B', 'C'). 문서 내 유일. */
  prefix: string;

  /** 마스터 표시 이름 (예: '마스터', '본문 레이아웃', '챕터 시작') */
  name: string;

  /**
   * 부모 마스터 ID (`DocumentData.masters[].id`).
   * 지정 시 부모 마스터의 슬롯 프레임들 위에 이 마스터의 슬롯 프레임들이 합성된다.
   * 부모 마스터의 특정 프레임을 이 마스터에서 제외하려면 해당 슬롯 `PageData.overriddenMasterFrameIds`에 기록한다.
   * omit-when-undefined.
   */
  basedOnMasterId?: string;

  /**
   * 마스터 면 슬롯 배열 (최소 1개).
   * 각 슬롯의 `children`이 해당 위치(좌/우)의 일반 페이지에 투영된다.
   */
  pages: PageData[];

  /** 마스터 내부 프레임 lockup 레지스트리. omit-when-empty */
  lockups?: LockupData[];
};
```

### 3.2 수정: `packages/layout-element/src/types/layout/text/text-inline.type.ts`

* `TextVariableKind`를 import하고 `TextInlineData`에 `variable?: TextVariableKind` 필드를 추가한다.
```ts
import { TextInlineStyle } from "../../style";
import type { TextVariableKind } from "../master-page.type";

export type TextInlineData = {
  /** 텍스트 내용 (변수 토큰인 경우 저장 시 플레이스홀더 '#'/'##'/'§', 렌더 시 치환 문자열) */
  content: string;

  /** 문자 스타일 이름 참조 (`DocumentData.styles` 내 `type === 'character'`). omit-when-undefined */
  characterStyleName?: string;

  /** 이 런에만 적용되는 스타일 */
  textInlineStyle?: TextInlineStyle;

  /**
   * 동적 텍스트 변수 토큰 종류. omit-when-undefined.
   * 지정 시 엔진이 페이지 문맥(`PageVariableContext`) 값으로 치환하여 조판한다.
   */
  variable?: TextVariableKind;
};
```

### 3.3 수정: `packages/layout-element/src/types/layout/frame.type.ts`

* `FrameData`에 다음 3개 옵셔널 필드를 추가한다:
```ts
  /**
   * 마스터 프레임 스태킹 레이어.
   * - `'underlay'`(기본값, 생략): 일반 페이지 프레임 아래(바탕)에 배치
   * - `'overlay'`: 일반 페이지 프레임 위(전면)에 배치 (배경 이미지 위에 찍히는 쪽번호·머리글용)
   * omit-when-underlay (`'overlay'`일 때만 직렬화).
   */
  masterLayer?: 'underlay' | 'overlay';

  /**
   * 마스터에서 일반 페이지로 Override(잠금 해제)되어 실체화된 프레임이거나
   * 런타임 투영된 프레임일 때, 원본 마스터 프레임의 `id`를 가리킨다.
   * omit-when-undefined.
   */
  masterOriginId?: string;

  /**
   * @internal 런타임 전용 플래그 — `MasterResolver`가 일반 페이지에 마스터 프레임을
   * 투영할 때만 `true`로 설정한다. `PageEngine.extractData` 및 DOM `_rawData()`에서
   * 이 플래그가 `true`인 프레임은 저장 데이터에서 제외된다. 직렬화 금지.
   */
  _masterProjected?: boolean;
```

### 3.4 수정: `packages/layout-element/src/types/layout/page.type.ts`

* `PageData`에 다음 3개 옵셔널 필드를 추가한다:
```ts
  /**
   * 이 페이지에 적용된 마스터 페이지 ID (`DocumentData.masters[].id`).
   * 미지정(`undefined`)이면 마스터 없음(`[없음]`). omit-when-undefined.
   */
  masterId?: string;

  /**
   * 이 페이지에서 로컬 Override(잠금 해제 후 편집 또는 로컬 삭제)되어
   * 마스터 자동 투영에서 제외할 원본 마스터 프레임 ID 목록. omit-when-empty.
   */
  overriddenMasterFrameIds?: string[];

  /**
   * 이 페이지에서 시작하는 챕터/섹션 이름.
   * 다음 `sectionName` 지정 페이지가 나오기 전까지 후속 페이지들에 전방 상속된다.
   * 빈 문자열/미지정은 생략 (omit-when-empty).
   */
  sectionName?: string;
```

### 3.5 수정: `packages/layout-element/src/types/layout/document.type.ts`

1. `DocumentData`에 필드 추가:
   ```ts
   /** 마스터 페이지 레지스트리. omit-when-empty */
   masters?: MasterPageData[];

   /** 새 페이지 추가 시 기본 적용할 마스터 ID (`masters[].id`). omit-when-undefined */
   defaultMasterId?: string;
   ```
2. `normalizeDocumentData(raw: DocumentData)` 내부 정규화 로직 추가:
   - **`normalizePageMasterFields(page, validMasterIds)`**:
     - `page.children`에 혹시 `_masterProjected === true`인 런타임 프레임이 섞여 들어오면 제거한다.
     - `page.masterId`: 빈 문자열이거나 `validMasterIds`에 없으면 키를 삭제(`delete`)한다.
     - `page.overriddenMasterFrameIds`: 배열이 아니거나 비어 있으면 키를 삭제하고, 유효 문자열만 중복 제거(`new Set`)해 남긴다.
     - `page.sectionName`: `typeof === 'string'`이고 `.trim().length > 0`일 때만 유지하고, 빈 문자열이면 키를 삭제한다.
   - **`normalizeMasters(rawMasters)`**:
     - 배열이 아니거나 길이가 0이면 `undefined` 반환 (`omit-when-empty`).
     - 각 `MasterPageData` 엔트리에 대해:
       - `id`, `prefix`, `name`이 비어 있지 않은 문자열이고 `Array.isArray(pages) && pages.length > 0`인 엔트리만 수용 (`id` 중복 시 첫 등장만 유지).
       - 각 마스터 슬롯 `page`에 대해 기존 `normalizeBleedQuad(page)` 및 `overriddenMasterFrameIds` 정규화 적용.
       - 각 마스터의 `lockups`가 있으면 기존 `normalizeLockupRegistry(master.lockups, master.pages)`를 재사용해 정규화(`lockups.length === 0`이면 키 삭제).
     - **`basedOnMasterId` 무결성 & 순환 참조 치유**:
       - 존재하지 않는 마스터 ID를 가리키거나 자기 자신(`m.basedOnMasterId === m.id`) 또는 사이클(`A → B → A`)을 형성하면 `delete m.basedOnMasterId`로 끊고 `console.warn('[master-page] circular or invalid basedOnMasterId...')`을 남긴다.
   - **`defaultMasterId` 정규화**:
     - `validMasterIds.has(raw.defaultMasterId)`가 아니면 `delete base.defaultMasterId`.

### 3.6 배럴 Export 갱신
* `packages/layout-element/src/types/layout/index.ts`: `export * from "./master-page.type";` 추가 (`types/index.ts`, `src/index.ts`, `src/react/index.ts`까지 타입이 노출되는지 확인).

---

## 4. Phase 2: 순수 엔진 마스터 투영 및 동적 변수 조판 (`packages/layout-element/src/engine/`)

### 4.1 수정: `packages/layout-element/src/engine/page-order.ts`

기존 `resolvePageEffectiveNumbers` 아래에 **`resolvePageEffectiveSections`**를 추가한다:

```ts
/**
 * 페이지 배열에서 각 페이지의 유효 섹션 이름(전방 상속)을 해석한다.
 *
 * 규칙:
 * 1. 문서 배열 순서대로 순회하며 `currentSection = ''`에서 시작한다.
 * 2. 페이지에 비어 있지 않은 `sectionName`이 지정되어 있으면 `currentSection = page.sectionName.trim()`으로 갱신한다.
 * 3. 이후 `sectionName`이 미지정(`undefined`)인 페이지들은 직전 `currentSection`을 그대로 상속한다.
 *
 * @param pages - `{ id, sectionName? }` 배열 (문서 배열 순서)
 * @returns 입력과 같은 순서·길이의 유효 섹션 이름 배열 (미지정 구간은 `''`)
 */
export const resolvePageEffectiveSections = (
  pages: ReadonlyArray<{ id: string; sectionName?: string }>,
): string[] => {
  let current = '';
  return pages.map((page) => {
    if (typeof page.sectionName === 'string' && page.sectionName.trim().length > 0) {
      current = page.sectionName.trim();
    }
    return current;
  });
};
```
* `packages/layout-element/src/engine/index.ts`, `src/index.ts`, `src/react/index.ts`에서 `resolvePageEffectiveSections`를 export한다.

### 4.2 신설: `packages/layout-element/src/engine/master-resolver.ts`

DOM 의존성이 전혀 없는 순수 엔진 모듈로 다음 4개 함수를 구현한다:

1. **`resolveMasterChain(masters: ReadonlyArray<MasterPageData>, masterId: string | undefined): MasterPageData[]`**
   - `masterId`부터 `basedOnMasterId`를 따라 부모 방향으로 거슬러 올라간 뒤 `reverse()`하여 **[루트 마스터, ..., 자식 마스터]** 순서의 배열을 반환한다.
   - `visited = new Set<string>()`으로 사이클을 방어하며, `masterId`가 미지정이거나 찾을 수 없으면 `[]`를 반환한다.

2. **`pickMasterSlotPage(master: MasterPageData, slotPos: number): PageData | undefined`**
   - `master.pages.length === 0`이면 `undefined`.
   - `master.pages.length === 1`이면 단면 마스터이므로 슬롯 위치와 무관하게 `master.pages[0]` 반환.
   - `master.pages.length >= 2`이면 `master.pages[Math.min(Math.max(0, slotPos), master.pages.length - 1)]` 반환 (`slotPos === 0` → 좌측 Verso 슬롯, `slotPos === 1` → 우측 Recto 슬롯).

3. **`projectMasterFramesForPage(params: { pageId: string; masterId: string | undefined; overriddenMasterFrameIds: ReadonlyArray<string> | undefined; slotPos: number; masters: ReadonlyArray<MasterPageData> }): FrameData[]`**
   - `chain = resolveMasterChain(masters, masterId)`를 구한다 (`chain.length === 0`이면 `[]` 반환).
   - 체인을 루트부터 순서대로 순회하면서:
     - 각 단계 마스터의 `slotPage = pickMasterSlotPage(master, slotPos)`를 가져온다.
     - 만약 자식 마스터의 `slotPage.overriddenMasterFrameIds`에 부모 마스터 프레임 ID가 있으면 그 부모 프레임은 누적 목록에서 제거한다.
     - 현재 `slotPage.children ?? []`의 각 프레임을 누적 목록에 추가한다 (이때 루트 조상 마스터의 프레임이 먼저, 자식 마스터의 프레임이 나중에 놓인다).
   - 마지막으로 일반 페이지의 `overriddenSet = new Set(overriddenMasterFrameIds ?? [])`에 포함된 원본 프레임(`frame.id`)을 필터링하여 제외한다.
   - 살아남은 각 마스터 프레임 트리를 깊은 복제(`cloneAsProjectedMasterFrame(frame, pageId, inheritedLayer)`)한다:
     - 원본 `originId = frame.id ?? 'anon'`
     - 복제본 `id = "masterproj:" + pageId + ":" + originId` (중첩 자식 프레임/컨텐츠도 `"masterproj:" + pageId + ":" + child.id`로 결정론적 ID 부여 → 매 `layout()` 호출 시 `PageEngine.findFrameEngineById`가 기존 `FrameEngine`과 이미지/텍스트 캐시를 100% 재사용!)
     - 최상위 및 모든 하위 `FrameData`에 `lock: true`, `masterOriginId: originId`, `_masterProjected: true`, `masterLayer: frame.masterLayer === 'overlay' ? 'overlay' : 'underlay'`를 부여한다.

4. **`resolveContentVariables(content: string | (string | TextInlineData)[] | undefined, ctx: PageVariableContext | undefined): string | (string | TextInlineData)[] | undefined`**
   - `content === undefined`이거나 `typeof content === 'string'`이거나 `ctx === undefined`이면 `content`를 **동일 참조 그대로** 반환한다 (`O(1)`).
   - 배열 안에 `typeof item === 'object' && item.variable !== undefined`인 원소가 하나도 없으면 원본 배열 참조를 **그대로** 반환한다 (`WeakMap` 캐시 100% 보존).
   - `variable`이 있는 원소가 하나라도 있으면 새 배열을 만들어 해당 원소의 `content`만 치환한다:
     - `item.variable === 'pageNumber'` → `ctx.pageNumber`
     - `item.variable === 'pageCount'` → `ctx.pageCount`
     - `item.variable === 'sectionName'` → `ctx.sectionName`

5. **변수 토큰의 저장용 정규화 헬퍼 ` canonicalizeVariablePlaceholder(kind: TextVariableKind): string`**
   - `'pageNumber'` → `'#'`
   - `'pageCount'` → `'##'`
   - `'sectionName'` → `'§'`
   - 저장/추출(`extractData`) 시 `TextInlineData.variable`이 지정된 런의 `content`는 위 플레이스홀더로 정규화하여 페이지 번호가 바뀌어도 원본 `TextFrameData` 직렬화 값이 흔들리지 않게 한다.

### 4.3 수정: `packages/layout-element/src/constants/defaults.ts` (Z-Index 상수)

```ts
/** 예약: 마스터 페이지 overlay 레이어(`masterLayer: 'overlay'`) 렌더 z 기준값 (90500 ~ 90999) */
export const Z_INDEX_MASTER_OVERLAY_BASE = 90500;
export const Z_INDEX_MASTER_OVERLAY_MAX = 90999;
```
* 일반 레이아웃 최대값 `Z_INDEX_MAX_LAYOUT`(90000)보다 위이고, 역할 고정값 `Z_INDEX_ROLE_AD`(91000)·`Z_INDEX_ROLE_HEADER`(91001) 및 편집 핸들(`99988`~`99999`)보다 아래인 미사용 예약 구간을 사용한다.

### 4.4 수정: `packages/layout-element/src/engine/frame-engine.ts`

1. **게터 추가**:
   ```ts
   /** 런타임 투영된 마스터 프레임 여부 */
   get isMasterProjected(): boolean {
     return this._data._masterProjected === true;
   }

   /** 마스터 레이어 ('underlay' | 'overlay') */
   get masterLayer(): 'underlay' | 'overlay' {
     return this._data.masterLayer === 'overlay' ? 'overlay' : 'underlay';
   }
   ```
2. **`renderZIndex` 게터 보강**:
   - 만약 `this.isMasterProjected`이고 `this.masterLayer === 'overlay'`이면:
     ```ts
     return Math.min(Z_INDEX_MASTER_OVERLAY_MAX, Z_INDEX_MASTER_OVERLAY_BASE + Math.max(0, this._data.zIndex ?? 0));
     ```
   - 만약 `this.isMasterProjected`이고 `this.masterLayer === 'underlay'`이면:
     - DOM에서는 일반 프레임(`renderZIndex >= 1`)과 바닥(`:host` `background-color: #fff`) 사이에 놓이도록 `renderZIndex`는 `0` (또는 `PageEngine.printPostData`에서 underlay 그룹을 일반 프레임보다 먼저 정렬)으로 처리한다.
3. **`extractData` 게터 보강 (`omit-when-*` 및 런타임 필드 제거)**:
   - `this._data`에서 `_masterProjected` 키는 무조건 제외(`const { _masterProjected: _mp, masterLayer, masterOriginId, ... } = this._data`).
   - `masterLayer === 'overlay'`일 때만 `masterLayer: 'overlay'`를 방출하고 `'underlay'`면 생략.
   - `masterOriginId !== undefined && !this.isMasterProjected`일 때만(즉, 일반 페이지에 실제 Override되어 저장된 프레임일 때만) `masterOriginId`를 방출.
   - 자식 `TextFrameEngine`에서 `extractData`를 조립할 때 `TextInlineData.variable`이 있는 런은 `content: canonicalizeVariablePlaceholder(run.variable)`로 정규화해 반환.

### 4.5 수정: `packages/layout-element/src/engine/overlay-filter.ts`

1. `OverlayCandidate`와 `OverlayConsumer` 인터페이스에 옵셔널 프로퍼티 추가:
   ```ts
   readonly isMasterProjected?: boolean;
   ```
2. `isOverlayAbove(candidate, consumer)` 상단에 마스터 단방향 회피 규칙 2줄 추가:
   ```ts
   // 마스터 프레임은 일반 페이지 프레임을 회피하지 않는다 (마스터 레이아웃 고정).
   if (consumer.isMasterProjected === true && candidate.isMasterProjected !== true) {
     return false;
   }
   // 일반 페이지 프레임은 마스터 프레임(underlay/overlay 무관, textWrapMode !== 'none')을 항상 회피한다.
   if (candidate.isMasterProjected === true && consumer.isMasterProjected !== true) {
     return true;
   }
   ```

### 4.6 수정: `packages/layout-element/src/engine/text-frame-engine.ts` & `paragraph-hash.ts`

1. `TextFrameEngine`에 `_variableContext?: PageVariableContext` 필드를 추가하고 `updateVariableContext(ctx: PageVariableContext | undefined): boolean` 메서드를 둔다:
   - `this._rawTextContent`: 외부(`data` setter / `textContent` setter)에서 주입된 원본 콘텐츠(`variable` 런을 포함).
   - `this._textContent`: `resolveContentVariables(this._rawTextContent, this._variableContext)` 결과.
   - `updateVariableContext(ctx)` 호출 시, 이전 문맥과 값(`pageNumber`, `pageCount`, `sectionName`)이 달라졌고 `_rawTextContent`에 실제 `variable` 런이 존재하면 `this._textContent = resolveContentVariables(this._rawTextContent, ctx)`로 갱신하고 `_plainTextCache = null`, `_parsedContentsCache = null`, `_layoutCache = null`로 무효화한 뒤 `true`를 반환한다 (`variable` 런이 없는 일반 문단은 문맥이 바뀌어도 캐시 무효화 0회, `false` 반환!).
2. `_parseContents()` (`text-frame-engine.ts` L1662 부근):
   - `rawContents`를 순회할 때 `c.variable`이 있으면 생성되는 `curRun`에도 `...(variable !== undefined && { variable })`을 보존한다.

### 4.7 수정: `packages/layout-element/src/engine/page-engine.ts` & `document-engine.ts`

1. **`PageEngine`**:
   - `_masterProjectedData: FrameData[] = []` 및 `_variableContext?: PageVariableContext` 필드를 추가한다.
   - `setMasterContext(projectedFrames: FrameData[], variableContext: PageVariableContext): boolean`:
     - 투영 프레임 목록(JSON 서명 또는 참조)이나 `variableContext`가 변경되었으면 갱신하고 `_dirty = true` / 하위 `TextFrameEngine.updateVariableContext(variableContext)`를 호출한다.
   - `_buildTree(childrenData)`:
     - 실제 빌드할 입력 배열은 `[...this._masterProjectedData, ...childrenData]`이다.
     - 각 `FrameEngine` 내부의 `TextFrameEngine` 생성/갱신 시 `this._variableContext`를 전달한다.
   - `extractData` 게터:
     - `children: this._childFrameEngines.filter(e => !e.isMasterProjected).map(e => e.extractData)`로 **투영된 마스터 프레임을 100% 제외**한다.
     - `masterId`, `overriddenMasterFrameIds`(길이 > 0일 때만), `sectionName`(비어 있지 않을 때만)을 보존한다.
   - `printPostData` 게터:
     - `_childFrameEngines`를 3개 그룹으로 나누어 순서대로 정렬·방출한다:
       1. `underlayMasters`: `e.isMasterProjected && e.masterLayer === 'underlay'` (`zIndex` 오름차순)
       2. `normalFrames`: `!e.isMasterProjected` (기존 `renderZIndex` 오름차순)
       3. `overlayMasters`: `e.isMasterProjected && e.masterLayer === 'overlay'` (`zIndex` 오름차순)
     - 이로써 PDF 인쇄 시 바탕 마스터 → 일반 콘텐츠 → 전면 마스터(쪽번호/머리글) 순서가 100% 보장된다.
2. **`DocumentEngine`**:
   - `layout()` 메서드 첫머리(`_ensureAutoThreads()` 직전)에서 `this._resolveMasterPages()`를 호출한다:
     ```ts
     layout(): void {
       this._resolveMasterPages();
       this._ensureAutoThreads();
       this._resolveCrossPage();
       this._layoutThreads();
     }
     ```
   - `_resolveMasterPages()`:
     - `pages = this._pageEngines.map(pe => pe.data)`
     - `effectiveNumbers = resolvePageEffectiveNumbers(...)`
     - `effectiveSections = resolvePageEffectiveSections(...)`
     - `table = buildRowTable(docMeta, pages)`로 각 `pageIndex`의 스프레드 슬롯 `pos` (`entry.pos`, 기본 `0`)를 조회한다.
     - 각 `pageEngine`(`pageIndex`)에 대해:
       - `projected = projectMasterFramesForPage({ pageId: page.id ?? String(pageIndex), masterId: page.masterId, overriddenMasterFrameIds: page.overriddenMasterFrameIds, slotPos: pos, masters: this._data.masters ?? [] })`
       - `varCtx: PageVariableContext = { pageNumber: String(effectiveNumbers[pageIndex] ?? pageIndex + 1), pageCount: String(this._pageEngines.length), sectionName: effectiveSections[pageIndex] ?? '' }`
       - `if (pageEngine.setMasterContext(projected, varCtx)) { pageEngine.layout(); }`

---

## 5. Phase 3: 웹 컴포넌트 DOM 및 `EditManager` / `TextEditController` (`packages/layout-element/`)

### 5.1 수정: `packages/layout-element/src/components/layout/page.element.ts` & `frame.element.ts`

1. **`LayoutFrameElement` (`frame.element.ts`)**:
   - `_masterProjected: boolean = false`, `_masterOriginId?: string`, `_masterLayer?: 'underlay' | 'overlay'` 필드를 추가한다.
   - `set data(d: FrameData)`에서 `d._masterProjected === true`이면 호스트 엘리먼트에 `this.setAttribute('data-master-projected', 'true')` 및 `if (d.masterOriginId) this.setAttribute('data-master-origin-id', d.masterOriginId)`를 설정한다 (`false`면 attribute 제거).
   - 가이드 표시 스타일(`_applyStyle`): `:host([data-master-projected="true"])`일 때 가이드 외곽선을 실선 대신 **점선(`1px dashed #6366f1`)**으로 렌더링하여 일반 페이지 프레임과 시각적으로 구분한다 (가이드 OFF 시에는 숨김).
2. **`LayoutPageElement` (`page.element.ts`)**:
   - `_masterId?: string`, `_overriddenMasterFrameIds?: string[]`, `_sectionName?: string` 필드를 추가하고 `set data(d: PageData)` 및 `_layoutStructure()`의 `docData` 조립, `_rawData()`에 반영한다 (`omit-when-*` 준수).
   - `_collectChildrenData()`:
     - DOM 자식 `<x-layout-frame>`을 수집할 때 `el.hasAttribute('data-master-projected')`인 요소는 **무조건 건너뛴다(skip)**.
     - 즉, DOM에 렌더링된 마스터 투영 프레임은 `PageEngine.childrenData`나 `LayoutPageElement.data` 추출로 절대 역류하지 않는다.
   - **마스터 투영 DOM 동기화 (`_syncMasterProjectedDom()`)**:
     - `DocumentEngine._resolveMasterPages()`가 `PageEngine`에 투영 프레임 엔진들을 생성/갱신한 직후, `LayoutPageElement`는 `this._engine.masterProjectedEngines`와 현재 DOM의 `x-layout-frame[data-master-projected="true"]` 요소들을 ID 기준으로 reconcile(생성·갱신·제거)하고 `renderLayout()` / `renderImage()` / `renderText()`를 호출한다.

### 5.2 수정: `packages/layout-element/src/edit/run-map.ts` & `text-edit-controller.ts`

1. **`RunEntry` 확장 (`run-map.ts`)**:
   ```ts
   export type RunEntry = {
     start: number;
     end: number;
     style: TextInlineStyle | undefined;
     characterStyleName?: string;
     /** 동적 변수 토큰 종류. 지정된 런은 인접 런과 절대 병합하지 않으며 원자 토큰으로 동작한다. */
     variable?: TextVariableKind;
   };
   ```
   - `inlineToPlain`, `runMapFromContent`, `plainToInline`, `applyStyleToRange`, `adjustStyleInRange`, `normalizeRunMap`에서 `entry.variable`을 보존한다.
   - **핵심 불변식 (`mergeAdjacentSameStyle` & `normalizeRunMap`)**:
     - `prev.variable !== undefined || entry.variable !== undefined`이면 두 런의 스타일이 같아도 **절대 병합하지 않는다** (변수 토큰 경계 보존).
     - `entry.variable !== undefined`이면 스타일이 문단 기본 스타일과 같아도 `plainToInline`에서 단순 문자열로 강등하지 않고 반드시 `{ content, variable: entry.variable, ... }` 객체로 방출한다.
2. **원자 토큰 편집 동작 (`text-edit-controller.ts`)**:
   - 헬퍼 `_findVariableRunAt(offset: number): RunEntry | undefined`: `this._runMap`에서 `entry.variable !== undefined && offset > entry.start && offset < entry.end`인 런을 찾는다.
   - **커서 스냅**: 마우스 클릭이나 화살표 이동으로 커서가 변수 토큰 내부(`entry.start < offset < entry.end`)에 놓이면 가까운 쪽 경계(`entry.start` 또는 `entry.end`)로 스냅하거나 `[entry.start, entry.end]` 전체를 선택 상태로 만든다.
   - **Backspace / Delete 원자 삭제**:
     - 선택 영역이 없을 때 `Backspace`를 눌렀는데 `cursorOffset === entry.end`(`entry.variable !== undefined`)이면 `[entry.start, entry.end]` 구간 전체를 한 번에 삭제한다.
     - `Delete`를 눌렀는데 `cursorOffset === entry.start`(`entry.variable !== undefined`)이면 `[entry.start, entry.end]` 구간 전체를 한 번에 삭제한다.
   - **변수 토큰 경계에서 일반 글자 타이핑 시**:
     - `insertTextIntoInline`에서 커서가 변수 런의 `start` 또는 `end`에 접해 있을 때, 새로 입력되는 일반 문자는 `variable: undefined`(일반 텍스트 런, 단 변수 런의 `style`/`characterStyleName`은 승계)로 삽입되어 변수 토큰 안에 글자가 섞여 들어가지 않게 한다.
3. **`EditManager.insertTextVariable(kind: TextVariableKind): boolean` (`edit-manager.ts`)**:
   - 현재 포커스된 `TextEditController`(`this._focusedController`)가 없으면 `false` 반환.
   - 포커스된 컨트롤러가 있으면 현재 커서(또는 선택 영역 대체) 위치에 해당 페이지의 `variableContext[kind]`(빈 문자열이면 플레이스홀더 `'#'` / `'§'`)를 텍스트로 삽입하고, 해당 구간의 `RunEntry`에 `variable: kind`를 설정한 뒤 커밋·`textChange` 이벤트를 발화하고 `true`를 반환한다.

### 5.3 수정: `packages/layout-element/src/edit/edit-manager.ts` (마스터 항목 `Ctrl+Shift+Click` Override)

* `EditManagerEventType`에 `'masterOverrideRequest'`를 추가하고 `EditManagerEvent`에 `masterOverrideDetail?: { pageId: string; masterOriginId: string }`를 추가한다.
* `LayoutSelectionController`(또는 `LayoutPageElement` mousedown 핸들러)에서:
  - `event.button === 0 && (event.ctrlKey || event.metaKey) && event.shiftKey`인 클릭이 발생했을 때, `event.composedPath()`에서 `el instanceof HTMLElement && el.localName === 'x-layout-frame' && el.hasAttribute('data-master-projected')`인 최상위 투영 프레임을 찾는다.
  - 발견되면 기본 선택을 중단하고 `editManager._dispatch({ type: 'masterOverrideRequest', textFrame: null!, controller: null, masterOverrideDetail: { pageId, masterOriginId } })`를 발화한다.
  - 우클릭(`contextmenu`) 시에도 `composedPath()`에 `data-master-projected="true"` 프레임이 있으면 `ContextMenuEventDetail`에 `masterOriginId?: string` 및 `pageId?: string`을 실어 보낸다.

---

## 6. Phase 4: `@publix/layout-editor` UI 및 편집 워크플로우 (`packages/layout-editor/`)

### 6.1 수정: `packages/layout-editor/src/components/features/features.ts`

```ts
export type LayoutEditorFeatures = {
  pages?: boolean;
  crossPageSpan?: boolean;
  bleed?: boolean;
  /** 마스터 페이지(Parent Page) 및 동적 텍스트 변수 토큰 UI */
  masterPages?: boolean;
};

export const NEWSPAPER_PROFILE: LayoutEditorFeatures = {
  pages: false,
  crossPageSpan: false,
  bleed: false,
  masterPages: false,
};

export const DTP_PROFILE: LayoutEditorFeatures = {
  pages: true,
  crossPageSpan: true,
  bleed: true,
  masterPages: true,
};

export const DEFAULT_FEATURES: LayoutEditorFeatures = {
  pages: true,
  crossPageSpan: true,
  bleed: true,
  masterPages: true,
};
```

### 6.2 신설: `packages/layout-editor/src/components/page/master-edit-ops.ts`

`page-edit-ops.ts`와 동일한 원칙(**DOM 비의존 순수 데이터 변환 함수**)으로 다음 함수들을 구현한다:

1. **`suggestNextMasterPrefix(masters: ReadonlyArray<MasterPageData>): string`**
   - 사용 중인 `prefix` 집합을 확인하고 `'A'` ~ `'Z'` 중 첫 미사용 알파벳을 반환한다 (모두 사용 중이면 `'A1'`, `'A2'`...).
2. **`createMasterPage(doc: DocumentData, spec: { prefix: string; name: string; basedOnMasterId?: string; pageCount: 1 | 2; width: number; height: number; paddingTop?: number; paddingRight?: number; paddingBottom?: number; paddingLeft?: number; bleedTop?: number; bleedRight?: number; bleedBottom?: number; bleedLeft?: number; columns: number | number[]; gap: number | number[] }): { doc: DocumentData; createdMasterId: string }`**
   - `genUUID()`로 마스터 `id`와 `pageCount`(1 또는 2)개의 슬롯 `PageData`를 생성해 `doc.masters` 끝에 추가한 새 `DocumentData`를 반환한다.
3. **`updateMasterPage(doc: DocumentData, masterId: string, patch: { prefix?: string; name?: string; basedOnMasterId?: string | null; pageCount?: 1 | 2; geometry?: Pick<PageData, 'width' | 'height' | 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft' | 'bleedTop' | 'bleedRight' | 'bleedBottom' | 'bleedLeft' | 'columns' | 'gap'>; syncConnectedPages?: boolean }): DocumentData`**
   - 대상 마스터의 메타 및 슬롯 기하를 갱신한다 (`basedOnMasterId`가 사이클을 만들면 무시).
   - `patch.geometry !== undefined && patch.syncConnectedPages !== false`이면, `doc.pages` 중 이 마스터(또는 이 마스터를 상속하는 자식 마스터)를 `masterId`로 참조하는 모든 일반 페이지의 `width/height/padding*/bleed*/columns/gap`을 함께 갱신한다.
4. **`duplicateMasterPage(doc: DocumentData, sourceMasterId: string): { doc: DocumentData; duplicatedMasterId: string } | null`**
   - 대상 마스터의 슬롯 페이지와 내부 프레임 ID들을 전부 `genUUID()`로 새로 발급하고, `prefix: suggestNextMasterPrefix(...)`, `name: "${source.name} 사본"`으로 복제한다.
5. **`deleteMasterPage(doc: DocumentData, masterId: string, fallbackMasterId?: string | null): DocumentData`**
   - `doc.masters`에서 `masterId`를 제거한다.
   - 다른 마스터 중 `basedOnMasterId === masterId`인 마스터는 `basedOnMasterId`를 제거(또는 부모의 `basedOnMasterId`로 승격)한다.
   - `doc.pages` 중 `page.masterId === masterId`인 페이지는 `fallbackMasterId`가 주어지면 교체하고, 없으면 `delete page.masterId` 및 `delete page.overriddenMasterFrameIds` 처리한다.
6. **`applyMasterToPages(doc: DocumentData, pageIds: ReadonlyArray<string>, masterId: string | null, options?: { syncGeometry?: boolean; clearOverrides?: boolean }): DocumentData`**
   - 지정된 `pageIds` 페이지들에 `masterId`(`null`이면 `delete page.masterId`)를 적용한다.
   - `clearOverrides !== false`이면 기존 `overriddenMasterFrameIds`를 비우고, `page.children` 중 `masterOriginId !== undefined`인 프레임을 제거한다.
   - `syncGeometry !== false`이고 `masterId !== null`이면, 해당 페이지의 스프레드 슬롯(`pos`)에 대응하는 마스터 슬롯의 여백·단·크기를 페이지에 복사한다.
7. **`overrideMasterFrameOnPage(doc: DocumentData, pageId: string, masterOriginId: string, slotPos: number): { doc: DocumentData; createdFrameId: string } | null`**
   - `resolveMasterChain` + `pickMasterSlotPage`로 해당 페이지 슬롯에 투영된 원본 마스터 프레임(`id === masterOriginId`)을 찾는다.
   - 프레임을 깊은 복제하면서 모든 프레임/콘텐츠 `id`를 `genUUID()`로 재발급하고, 루트 복제 프레임에 `masterOriginId`를 기록하며 `delete clone.lock`, `delete clone._masterProjected`, `delete clone.masterLayer` 처리한다.
   - 대상 `PageData`의 `overriddenMasterFrameIds`에 `masterOriginId`를 추가하고, `PageData.children`에 복제 프레임을 추가한 새 `DocumentData`와 `createdFrameId`를 반환한다.
8. **`removeMasterLocalOverrides(doc: DocumentData, pageIds: ReadonlyArray<string>): DocumentData`**
   - 대상 페이지들의 `overriddenMasterFrameIds`를 삭제하고, `children`에서 `frame.masterOriginId !== undefined`인 프레임들을 제거하여 마스터 원본 상태로 되돌린다.
9. **`setPageSectionName(pages: ReadonlyArray<PageData>, pageId: string, sectionName: string | undefined): PageData[]`**
   - 대상 페이지의 `sectionName`을 설정(빈 문자열/공백이면 `delete clone.sectionName`)한 새 `PageData[]`를 반환한다.

### 6.3 수정: `packages/layout-editor/src/components/layout-editor.tsx`

1. **마스터 편집 컨텍스트 상태 (`editingContext`)**:
   ```ts
   const [editingContext, setEditingContext] = React.useState<
     { kind: 'document' } | { kind: 'master'; masterId: string }
   >({ kind: 'document' });
   ```
2. **캔버스 주입 데이터 및 커밋 분기**:
   - `editingContext.kind === 'master'`일 때:
     - `activeMaster = documentData.masters?.find(m => m.id === editingContext.masterId)`
     - `<LayoutDocument>`에는 `activeMaster.pages`를 `pages`로, `activeMaster.lockups`를 `lockups`로, 그리고 `basedOnMasterId`가 있으면 부모 마스터만 `masters`에 담은 투영 `DocumentData`를 주입하며, 각 슬롯 페이지의 페이지 번호 변수 문맥이 `activeMaster.prefix`(`'A'`, `'B'`)로 표시되게 한다.
     - 마스터 편집 중 발생하는 모든 프레임/텍스트/스타일 변경 및 `commitPages`는 `documentData.masters` 내 해당 `MasterPageData.pages`와 `lockups`를 갱신하고 `pushSnapshot`을 기록한다.
   - 상단 리본(`EditorRibbon`) 바로 아래에 `editingContext.kind === 'master'`일 때만 노출되는 고정 배너를 렌더링한다:
     - 배너 문구: `"마스터 페이지 편집 중: {activeMaster.prefix}-{activeMaster.name}"` + 우측 `[마스터 편집 종료]` 버튼(`onClick={() => setEditingContext({ kind: 'document' })}`).
3. **`EditManager` 이벤트 연동**:
   - `editManager.addEventListener('masterOverrideRequest', ...)`를 구독하여 `overrideMasterFrameOnPage` 실행 → 문서 재주입 → `pushSnapshot` → 새로 실체화된 `createdFrameId`를 `editManager.selectLayoutExclusive(createdFrameId)`로 즉시 선택한다.
   - 컨텍스트 메뉴에서도 `contextMenuDetail.masterOriginId`가 있으면 **"마스터 항목 잠금 해제(Override)"** 메뉴 항목을 노출하고 클릭 시 동일 핸들러를 호출한다.

### 6.4 수정: `packages/layout-editor/src/components/pane/page-pane.tsx` & `page-focus.ts`

1. `PageListItem` (`page-focus.ts`) 확장:
   ```ts
   export type PageListItem = {
     id: string;
     pageNumber: number;
     width: number;
     height: number;
     /** 적용된 마스터 접두사 (예: 'A', 'B'). 마스터 미적용 시 undefined */
     masterPrefix?: string;
     /** 적용된 마스터 ID */
     masterId?: string;
     /** 이 페이지에 지정된 시작 섹션 이름 (전방 상속 전 원본 값) */
     sectionName?: string;
     /** 전방 상속된 유효 섹션 이름 */
     effectiveSectionName?: string;
   };
   ```
   - `toPageListItems(pages, masters)`에서 `masterPrefix`와 `sectionName`/`effectiveSectionName`을 함께 채운다.
2. `PagePane` (`page-pane.tsx`) UI 확장 (`useEditorFeatures().masterPages === true`일 때만 마스터 섹션 노출):
   - **상단 [마스터 페이지] 섹션**:
     - 헤더: `"마스터 페이지"` 라벨 + `+`(새 마스터 추가) 버튼
     - 첫 행: `[없음]` 미니 셀 (드래그 가능 — 일반 페이지에 드롭 시 마스터 해제)
     - 마스터 목록: 각 `MasterPageData`를 좌/우 스프레드 미니 셀과 `"{prefix}-{name}"` 라벨로 표시 (`editingContext.kind === 'master' && editingContext.masterId === master.id`이면 활성 하이라이트).
     - 마스터 셀 더블클릭 → `onEnterMasterEdit(master.id)` 호출 (마스터 편집 모드 진입).
     - 마스터 셀 우클릭 컨텍스트 메뉴:
       - `마스터 편집`
       - `새 마스터...`
       - `마스터 복제`
       - `마스터 옵션...` (다이얼로그 열기)
       - `선택한 페이지에 마스터 적용`
       - `마스터 삭제`
   - **하단 [일반 페이지] 섹션**:
     - 각 `PageCell` 미니 셀 좌상단에 `cell.masterPrefix` 배지(예: 작은 `'A'` 태그)를 표시하고, `cell.sectionName`이 지정된 시작 면에는 우상단 섹션 마커(`§`) 점/아이콘과 툴팁(`"{pageNumber}면 ({sectionName})"`)을 표시한다.
     - 상단 마스터 셀을 드래그해 하단 페이지 셀 위에 드롭하면 `onApplyMasterToPages([targetPageId], masterId)`를 호출한다.
     - 일반 페이지 셀 우클릭 메뉴에 다음 항목 추가:
       - `마스터 적용 ▸` (하위 목록 또는 다이얼로그)
       - `마스터 로컬 수정 초기화` (`overriddenMasterFrameIds`가 있는 경우 활성)
       - 기존 `페이지 번호 수정`을 `페이지 번호 / 섹션 수정...`으로 확장

### 6.5 신설 및 수정: 다이얼로그 3종 (`packages/layout-editor/src/components/dialog/`)

1. **신설 `src/components/dialog/master-page-dialog.tsx` (`MasterPageDialog`)**:
   - 생성 모드(`mode: 'create'`)와 수정 모드(`mode: 'edit'`) 겸용.
   - 입력 필드:
     - `접두사(Prefix)` (1~4자, 필수)
     - `이름(Name)` (필수, 기본값 `'마스터'`)
     - `기준 마스터(Based on Master)`: `<Select>` (`[없음]` + 자기 자신 및 하위 마스터를 제외한 마스터 목록 — `RULES.md#select`에 따라 반드시 `SelectValue`에 라벨 표시)
     - `면 구성`: `단면 (1면)` / `펼침면 (2면)` 라디오/셀렉트
     - `용지 규격 / 너비·높이 / 여백(상하좌우) / 재단 여백(bleed) / 단 수·간격`: 기존 `PageAddDialog`의 입력 컴포넌트 재사용
     - 수정 모드 전용 체크박스: `"연결된 페이지의 여백 및 단 설정 동기화"` (기본 체크 `true`)
2. **수정 `src/components/dialog/page-add-dialog.tsx`**:
   - `useEditorFeatures().masterPages === true`이고 문서에 마스터가 1개 이상 있으면 **"적용할 마스터"** `<Select>`(`[없음]` + 마스터 목록, 기본값 `doc.defaultMasterId ?? 첫 마스터`)를 노출하고, 마스터 선택 시 해당 마스터 슬롯의 여백·단·크기로 폼 초기값을 자동 세팅한다.
3. **수정 `src/components/dialog/page-number-single-dialog.tsx`**:
   - `useEditorFeatures().masterPages === true`일 때 면 번호 입력 아래에 **"챕터 / 섹션 이름 (선택)"** 텍스트 입력란을 함께 제공하여, 확인 시 면 번호와 `sectionName`을 함께 커밋한다.

### 6.6 수정: 프레임 트리 및 리본 (`packages/layout-editor/src/components/pane/` & `toolbar/`)

1. **`frame-tree-model.ts` & `frame-tree-row.tsx` & `frame-tree-pane.tsx`**:
   - `FrameRowKind`에 `'master-inherited'`를 추가한다:
     ```ts
     export type FrameRowKind = 'frame' | 'lockup' | 'span-inbound' | 'master-inherited';
     ```
   - `BuildFrameTreeModelInput`의 `pageData`와 `focusedPageId`로부터(일반 문서 편집 모드일 때만) `projectMasterFramesForPage`로 현재 면의 투영 마스터 프레임들을 계산해 `'master-inherited'` 노드로 트리에 추가한다 (`draggable: false`, `lock: true`, `lockForced: true`, 배지: `"{prefix}-마스터"`, `masterOriginId` 보유).
   - `'master-inherited'` 행에는 우측에 **잠금 해제(Override) 아이콘 버튼**(툴팁: `"마스터 항목 잠금 해제 (이 페이지에서 개별 수정)"`)을 표시하고 클릭 시 `onOverrideMasterFrame(focusedPageId, node.masterOriginId)`를 호출한다.
2. **`editor-ribbon.tsx` (또는 텍스트 스타일 리본 그룹)**:
   - `useEditorFeatures().masterPages === true`이고 텍스트 편집 모드(`toolbarMode === 'text-edit'`)일 때 **"변수 삽입 ▾"** 드롭다운 버튼을 노출한다:
     - `현재 페이지 번호 (#)` → `editManager.insertTextVariable('pageNumber')`
     - `전체 페이지 수 (##)` → `editManager.insertTextVariable('pageCount')`
     - `챕터/섹션 이름 (§)` → `editManager.insertTextVariable('sectionName')`
3. **`src/components/dialog/index.ts` 및 관련 배럴**:
   - 신설한 `master-page-dialog.tsx`와 `master-edit-ops.ts`를 각 디렉터리 배럴(`index.ts`)에 등록한다.

---

## 7. Phase 5: `apps/pdf-gen` 인쇄 패리티 및 `packages/dto` 확장

### 7.1 `apps/pdf-gen` (`extract-post-data.ts` & `inline-images.ts`)

1. **`apps/pdf-gen/src/document-pdf/inline-images.ts` 점검**:
   - PDF 생성 전 문서 내 이미지 URL을 data URI로 인라인화하는 `collectDocumentImageNodes`(또는 페이지별 `collectPageImageNodes`)가 `doc.pages`뿐만 아니라 **`doc.masters[].pages` 내부에 배치된 이미지 프레임**도 함께 순회하여 base64 data URI로 변환하도록 확장한다.
   - **주의 (`releaseInlinedImageUris` 호출 시점)**: 마스터에 있는 이미지는 여러 일반 페이지에서 반복 투영되므로, 개별 일반 페이지 1장의 `engine.layout()` 직후 마스터 원본 이미지의 data URI를 지우면 다음 페이지 투영 시 이미지가 비게 된다. 따라서 `releaseInlinedImageUris`는 일반 페이지 고유 이미지에만 수행하고, 마스터 슬롯의 이미지는 `docEngine.layout()` 완료 후 일괄 해제한다.
2. **`extract-post-data.ts` 파이프라인 확인**:
   - `docEngine.adoptPageEngines(...)` → `docEngine.layout()` 호출 시 `DocumentEngine._resolveMasterPages()`가 자동으로 각 `PageEngine`에 마스터 투영 프레임(`underlay` / `overlay`)과 동적 변수 문맥(`pageNumber`, `pageCount`, `sectionName`)을 주입·조판하므로, `built.engine.printPostData`에서 단면(`pages`)과 펼침면(`spreads`) 모두 마스터 요소와 치환된 페이지 번호/섹션명이 완벽히 추출된다.

### 7.2 `packages/dto` (에이전트 / 세션 스키마 선택 확장)

* `packages/dto/src/agent/layout-op.schema.ts`에 에이전트/MCP가 마스터를 조작할 수 있도록 다음 op 스키마를 추가한다 (선택):
  - `master.apply`: `{ op: 'master.apply', pageIds: string[], masterId: string | null }`
  - `master.override`: `{ op: 'master.override', pageId: string, masterOriginId: string }`
  - `page.setSection`: `{ op: 'page.setSection', pageId: string, sectionName?: string }`

---

## 8. 구현 완료 검증 게이트 (Definition of Done)

에이전트는 각 Phase 완료 시 아래 명령어를 실행하여 **에러 0건**을 확인해야 한다.

### 8.1 Phase 1 ~ 3 검증 (`packages/layout-element`)
```bash
# 타입 체크
pnpm --filter layout-element tsc --noEmit

# 신규/기존 단위 테스트 실행
pnpm --filter layout-element vitest run

# (승인 후) dist 재빌드 — downstream 패키지가 신규 타입과 함수를 인식하기 위해 필수
pnpm --filter layout-element build
```
* **필수 작성 테스트 (`packages/layout-element/src/engine/__tests__/master-page.test.ts`)**:
  1. **Byte-Identity**: `masters`·`masterId`·`sectionName`·`variable`을 쓰지 않은 기존 문서가 `normalizeDocumentData` 및 `PageEngine.extractData` 왕복 후 `JSON.stringify` 기준 100% 동일한지 검증.
  2. **좌/우 슬롯 매칭 & 다단계 상속**: `spreadPages: 2`, `pageStart: 'right'`에서 1면(우측 슬롯 1), 2면(좌측 슬롯 0), 3면(우측 슬롯 1)에 각각 `A-마스터`와 `B-마스터`(`basedOnMasterId: A`)의 프레임이 올바르게 합성되는지 검증.
  3. **순환 참조 방어**: `A.basedOnMasterId = B`, `B.basedOnMasterId = A` 입력 시 무한 루프 없이 정규화에서 치유되는지 검증.
  4. **Underlay / Overlay Z-Order & 단방향 텍스트 회피**:
     - `masterLayer: 'underlay'`는 일반 프레임 뒤, `masterLayer: 'overlay'`는 일반 프레임 앞에 `printPostData`가 방출되는지 검증.
     - 일반 페이지 텍스트 프레임이 마스터 도형(`textWrapMode: 'bounding-box'`)을 회피하고, 반대로 마스터 텍스트 프레임은 일반 페이지 도형에 의해 밀리지 않는지 검증.
  5. **동적 변수 토큰 조판 & 원자 편집**:
     - `variable: 'pageNumber'`, `'pageCount'`, `'sectionName'`이 1면(`"1"`, `"10"`, `"제1장"`), 10면(`"10"`, `"10"`, `"제2장"`)에서 정확한 글리프 폭과 우측 정렬(`textAlign: 'right'`) 좌표로 `printPostData`를 생성하는지 검증.
     - `extractData` 호출 시 투영된 마스터 프레임은 `PageData.children`에 한 개도 남지 않고, 일반 프레임의 변수 토큰은 플레이스홀더(`'#'`/`'##'`/`'§'`)로 정규화되는지 검증.
     - `RunMap`에서 인접한 동일 스타일 런과 `variable` 런이 절대 병합되지 않는지 검증.

### 8.2 Phase 4 ~ 5 검증 (`packages/layout-editor` & `apps/pdf-gen`)
```bash
# layout-editor 타입 체크 및 단위 테스트
pnpm --filter @publix/layout-editor tsc --noEmit
pnpm --filter @publix/layout-editor vitest run

# pdf-gen 타입 체크 및 단위 테스트
pnpm --filter pdf-gen tsc --noEmit
pnpm --filter pdf-gen vitest run

# 호스트 불변식 검증 ( 전부 0건이어야 함 )
grep -rn "fetchApi\|fetchBlob\|fetch(" packages/layout-editor/src
grep -rn "PageInfo\|pageInfo\|mediaUid" packages/layout-editor/src
```
* **필수 작성 테스트**:
  1. `packages/layout-editor/src/components/page/master-edit-ops.test.ts`: 마스터 생성·수정(여백/단 동기화 포함)·복제·삭제·페이지 적용·Override 실체화·로컬 수정 초기화·섹션 이름 설정 테스트.
  2. `packages/layout-editor/src/components/pane/page-pane.test.tsx` & `frame-tree-model.test.ts`: 마스터 스트립 렌더링, 페이지 셀 `masterPrefix` 배지 표시, 프레임 트리의 `master-inherited` 행 파생 및 잠금 해제 콜백 테스트.
  3. `apps/pdf-gen`: 마스터 페이지(이미지·머리글·동적 페이지 번호 포함) 문서의 `pages` / `spreads` 모드 `extractPostData` 통합 테스트.

---

## 9. 사용자 기능 · 단축키 · 시나리오별 조작 가이드

### 9.1 마우스 조작 및 단축키 요약

| 조작 / 단축키 | 위치 | 동작 |
| --- | --- | --- |
| **마스터 셀 더블클릭** | 페이지 패널 상단 `[마스터 페이지]` | 해당 마스터 페이지 편집 모드로 진입 |
| **마스터 셀 드래그 → 페이지 셀 드롭** | 페이지 패널 상단 → 하단 | 대상 일반 페이지에 해당 마스터 적용 (`[없음]` 드롭 시 마스터 해제) |
| **마스터 셀 우클릭** | 페이지 패널 상단 `[마스터 페이지]` | 컨텍스트 메뉴 (`마스터 편집`, `새 마스터...`, `마스터 복제`, `마스터 옵션...`, `선택한 페이지에 마스터 적용`, `마스터 삭제`) |
| **일반 페이지 셀 우클릭** | 페이지 패널 하단 `[일반 페이지]` | 마스터 적용/해제, `마스터 로컬 수정 초기화`, `페이지 번호 / 섹션 수정...` |
| **`Ctrl + Shift + 클릭`** (macOS: `Cmd + Shift + 클릭`) | 캔버스 내 마스터 투영 프레임 | 마스터 항목 **잠금 해제(Override)** — 해당 페이지의 일반 프레임으로 분리·즉시 선택 |
| **마스터 항목 우클릭 → `마스터 항목 잠금 해제(Override)`** | 캔버스 내 마스터 투영 프레임 | 위와 동일 (단축키 대체 경로) |
| **프레임 트리 `잠금 해제` 아이콘 클릭** | 우측 `프레임` 패널 (`A-마스터` 행) | 위와 동일 (패널 기반 Override) |
| **`Backspace` / `Delete`** | 텍스트 편집 모드 (변수 토큰 경계) | 동적 변수 토큰(`#`, `##`, `§`)을 1글자씩 지우지 않고 **토큰 전체를 원자 삭제** |

---

### 9.2 시나리오별 조작 방법

#### 시나리오 A: 새 마스터 페이지 생성 및 규격·단·스타일 설정
1. 우측 **페이지 패널** 상단 `[마스터 페이지]` 헤더의 **`+`** 버튼(또는 기존 마스터 우클릭 → **`새 마스터...`**)을 클릭합니다.
2. **새 마스터 페이지 다이얼로그**에서 상단에 **접두사**(예: `A`, `B`), **이름**(예: `본문 레이아웃`), **기준 마스터**(상속할 부모 마스터 또는 `[없음]`), **면 구성**(`단면` / `펼침면`)을 입력합니다.
3. 좌측 탭에서 용지 및 레이아웃을 설정하고, 우측 **실시간 미리보기**로 확인한 뒤 **`확인`**을 누릅니다.
   - **기본 설정 탭**: 용지 규격 콤보(A4/B4 등 프리셋 또는 사용자 정의), 너비/높이, 상·하·좌·우 여백, 도련(Bleed)
   - **단 설정 탭**: 단 수, 단 간격, 균등/개별 단 너비
   - **텍스트 스타일 탭**: 기본 글꼴, 크기, 색상, 행간 등

#### 시나리오 B: 마스터 페이지 편집 및 동적 텍스트 변수(`#`, `##`, `§`) 배치
1. 페이지 패널 상단에서 편집할 마스터 셀(예: `A-본문 레이아웃`)을 **더블클릭**하거나 우클릭 → **`마스터 편집`**을 선택합니다.
2. 리본 바로 아래에 **`마스터 페이지 편집 중: A-본문 레이아웃`** 배너가 표시되며, 캔버스에 마스터의 단면/펼침면 슬롯이 열립니다.
3. 일반 페이지와 동일하게 텍스트 프레임·이미지·도형을 배치합니다.
   - 텍스트 편집 모드에서 상단 리본의 **`변수 삽입 ▾`** 드롭다운을 통해 동적 토큰을 삽입할 수 있습니다:
     - **`현재 페이지 번호 (#)`**: 마스터 편집 화면에서는 마스터 접두사(`A`)로, 실제 면에서는 유효 페이지 번호(`1`, `2`, …)로 조판됩니다.
     - **`전체 페이지 수 (##)`**: 실제 면에서 문서 전체 페이지 수로 치환됩니다.
     - **`챕터/섹션 이름 (§)`**: 마스터 편집 화면에서는 `<섹션 이름>`으로, 실제 면에서는 해당 페이지의 유효 섹션명으로 치환됩니다.
   - **전면/바탕 레이어**: 배경 요소 위에 쪽번호·머리글이 가려지지 않게 하려면 프레임의 `masterLayer`를 `'overlay'`로 지정합니다.
4. 작업이 끝나면 상단 배너 우측의 **`[마스터 편집 종료]`** 버튼을 눌러 일반 문서 편집 모드로 복귀합니다.

#### 시나리오 C: 마스터를 일반 페이지에 적용 및 해제하기
* **드래그 적용**: 페이지 패널 상단의 마스터 셀(또는 `[없음]`)을 하단의 일반 페이지 셀 위로 드래그해 놓습니다.
* **일괄 적용**: 하단에서 여러 페이지를 선택(`Ctrl`/`Shift` 클릭)한 뒤 상단 마스터 셀 우클릭 → **`선택한 페이지에 마스터 적용`**을 클릭합니다.
* **새 페이지 추가 시 적용**: **`페이지 추가`** 다이얼로그 상단의 **`적용할 마스터`** 드롭다운에서 마스터를 선택하면 해당 마스터의 용지·여백·단 설정이 자동으로 채워진 상태로 새 페이지가 생성됩니다.
* 적용된 페이지 셀 좌상단에는 마스터 접두사 배지(예: `A`)가 표시됩니다.

#### 시나리오 D: 특정 페이지에서만 마스터 항목 수정하기 (Override & 복원)
* 마스터에서 배치한 프레임은 일반 페이지에서 기본적으로 잠금(`lock: true`, 가이드 ON 시 인디고 점선) 상태이므로 실수로 수정되지 않습니다.
* 특정 페이지에서만 내용·위치·크기를 바꾸거나 삭제해야 할 경우:
  1. 캔버스에서 **`Ctrl + Shift + 클릭`**(macOS: `Cmd + Shift + 클릭`), 또는 해당 요소 우클릭 → **`마스터 항목 잠금 해제(Override)`**, 또는 우측 프레임 트리에서 `A-마스터` 행 우측의 **잠금 해제 아이콘**을 클릭합니다.
  2. 해당 항목이 현재 페이지의 일반 프레임으로 분리되어 즉시 선택되며, 이후 자유롭게 편집·삭제할 수 있습니다(다른 페이지의 마스터 항목에는 영향 없음).
* 수정한 내용을 취소하고 마스터 원본 상태로 되돌리려면 페이지 패널에서 해당 페이지 셀을 우클릭 → **`마스터 로컬 수정 초기화`**를 선택합니다.

#### 시나리오 E: 다단계 마스터 상속 및 여백/단 일괄 동기화
* **`B-챕터 마스터`**의 **기준 마스터**를 `A-기본 마스터`로 지정하면 `A`의 프레임 위에 `B`의 프레임이 합성됩니다.
* 마스터 셀 우클릭 → **`마스터 옵션...`**에서 여백이나 단 설정을 수정할 때 **`연결된 페이지의 여백 및 단 설정 동기화`**(기본 체크)를 유지한 채 확인하면, 해당 마스터(및 하위 상속 마스터)가 적용된 모든 일반 페이지의 기하 설정이 일괄 갱신됩니다.

#### 시나리오 F: 챕터/섹션 이름(`§`) 지정 및 전방 상속
1. 페이지 패널에서 섹션이 시작되는 페이지 셀을 우클릭 → **`페이지 번호 / 섹션 수정...`**을 선택합니다.
2. **챕터 / 섹션 이름 (선택)** 입력란에 섹션명(예: `제1장 서론`)을 입력하고 확인합니다.
3. 해당 페이지 셀 우상단에 `§` 마커가 표시되며, 다음 섹션 이름이 지정된 페이지 직전까지의 모든 후속 페이지가 이 섹션 이름을 자동으로 상속받아 마스터의 `§` 변수 토큰에 출력됩니다.
