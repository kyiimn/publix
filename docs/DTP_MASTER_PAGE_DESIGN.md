# 상용 DTP 마스터 페이지(Parent Page) 및 동적 텍스트 변수 토큰 상세 구현 설계서

> **작성일:** 2026-11-24 · **최종 갱신:** 2026-11-25  
> **현재 문서 상태:** **Wave 1 (Phase 1~5) ✅ 구현 완료** · **Wave 2 (Phase 6~10) ✅ 구현 완료**  
> **대상 패키지:** `packages/layout-element` · `packages/layout-editor` · `packages/dto` · `apps/pdf-gen`  
> **구현 에이전트 필독 지침 (혼동 방지):**
> - **Part I (§3 ~ §10, Phase 1 ~ Phase 5)** 는 **이미 코드베이스에 100% 구현·검증 완료된 내용**이다. **절대 재구현하지 말고** 기존 아키텍처·타입·함수명의 배경 레퍼런스로만 참고하라.
> - 컨텍스트가 없는 그린필드(Greenfield) 에이전트는 반드시 **§1 사전 숙지 규약**을 읽은 뒤, 곧바로 **Part II (§11 ~ §18, Phase 6 ~ Phase 10)** 부터 구현·검증을 시작하라.

---

## 목차

### 공통 아키텍처 규약
1. [사전 숙지 규약 및 아키텍처 불변식](#1-사전-숙지-규약-및-아키텍처-불변식)
2. [확정된 설계 결정 사항 및 핵심 아키텍처](#2-확정된-설계-결정-사항-및-핵심-아키텍처)

### Part I — Wave 1 기본 마스터 페이지 및 변수 토큰 (✅ 구현 완료 — 참고 전용)
3. [[✅ 구현 완료] Phase 1: 데이터 스키마 및 정규화 (`packages/layout-element/src/types/`)](#3--구현-완료-phase-1-데이터-스키마-및-정규화-packageslayout-elementsrctypes)
4. [[✅ 구현 완료] Phase 2: 순수 엔진 마스터 투영 및 동적 변수 조판 (`packages/layout-element/src/engine/`)](#4--구현-완료-phase-2-순수-엔진-마스터-투영-및-동적-변수-조판-packageslayout-elementsrcengine)
5. [[✅ 구현 완료] Phase 3: 웹 컴포넌트 DOM 및 `EditManager` / `TextEditController` (`packages/layout-element/`)](#5--구현-완료-phase-3-웹-컴포넌트-dom-및-editmanager--texteditcontroller-packageslayout-element)
6. [[✅ 구현 완료] Phase 4: `@publix/layout-editor` UI 및 편집 워크플로우 (`packages/layout-editor/`)](#6--구현-완료-phase-4-publixlayout-editor-ui-및-편집-워크플로우-packageslayout-editor)
7. [[✅ 구현 완료] Phase 5: `apps/pdf-gen` 인쇄 패리티 및 `packages/dto` 확장](#7--구현-완료-phase-5-appspdf-gen-인쇄-패리티-및-packagesdto-확장)
8. [[✅ 구현 완료] Wave 1 검증 게이트 (Definition of Done)](#8--구현-완료-wave-1-검증-게이트-definition-of-done)
9. [[✅ 구현 완료] Wave 1 사용자 기능 · 단축키 · 시나리오별 조작 가이드](#9--구현-완료-wave-1-사용자-기능--단축키--시나리오별-조작-가이드)
10. [[✅ 구현 완료] Wave 1 구현 완료 현황 및 코드 점검 결과](#10--구현-완료-wave-1-구현-완료-현황-및-코드-점검-결과)

### Part II — Wave 2 고급 Override · 재적용 · Detach · Place Gun · Primary Frame (🚀 신규 구현 대상)
11. [[🚀 신규 구현] Wave 2 개요 및 마스터 프레임 3단계 생명주기 아키텍처](#11--신규-구현-wave-2-개요-및-마스터-프레임-3단계-생명주기-아키텍처)
12. [[🚀 신규 구현] Phase 6: 스키마 · 정규화 · 엔진 투영 확장 (`packages/layout-element/`)](#12--신규-구현-phase-6-스키마--정규화--엔진-투영-확장-packageslayout-element)
13. [[🚀 신규 구현] Phase 7: 웹 컴포넌트 DOM · `PlaceGunController` · Primary 활성화 (`packages/layout-element/`)](#13--신규-구현-phase-7-웹-컴포넌트-dom--placeguncontroller--primary-활성화-packageslayout-element)
14. [[🚀 신규 구현] Phase 8: 순수 마스터 편집 연산 확장 (`packages/layout-editor/src/components/page/master-edit-ops.ts`)](#14--신규-구현-phase-8-순수-마스터-편집-연산-확장-packageslayout-editorsrccomponentspagemaster-edit-opsts)
15. [[🚀 신규 구현] Phase 9: `@publix/layout-editor` UI · 단축키 · 워크플로우 배선](#15--신규-구현-phase-9-publixlayout-editor-ui--단축키--워크플로우-배선)
16. [[🚀 신규 구현] Phase 10: `packages/dto` 및 에이전트 명령(`editor-commands.ts`) 확장](#16--신규-구현-phase-10-packagesdto-및-에이전트-명령editor-commandsts-확장)
17. [[🚀 신규 구현] Wave 2 구현 완료 검증 게이트 (Definition of Done)](#17--신규-구현-wave-2-구현-완료-검증-게이트-definition-of-done)
18. [[✅ 구현 완료] Wave 2 사용자 기능 · 단축키 · 시나리오별 조작 가이드](#18--신규-구현-wave-2-사용자-기능--단축키--시나리오별-조작-가이드)
19. [세션 후속 고도화 및 요구사항 검증 내역 (2026-11-25)](#19-세션-후속-고도화-및-요구사항-검증-내역-2026-11-25)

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

> [!IMPORTANT]
> **Part I (§3 ~ §10, Phase 1 ~ Phase 5)은 이미 구현 및 테스트가 완료된 영역이다.**
> 구현 에이전트는 §3 ~ §10의 코드를 중복 작성하지 말고, 기존 코드 구조 파악용 레퍼런스로만 활용하며 **실제 코드 작업은 [§11 Part II (Wave 2)](#11--신규-구현-wave-2-개요-및-마스터-프레임-3단계-생명주기-아키텍처)부터 시작한다.**

## 3. [✅ 구현 완료] Phase 1: 데이터 스키마 및 정규화 (`packages/layout-element/src/types/`)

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

## 4. [✅ 구현 완료] Phase 2: 순수 엔진 마스터 투영 및 동적 변수 조판 (`packages/layout-element/src/engine/`)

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

## 5. [✅ 구현 완료] Phase 3: 웹 컴포넌트 DOM 및 `EditManager` / `TextEditController` (`packages/layout-element/`)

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

## 6. [✅ 구현 완료] Phase 4: `@publix/layout-editor` UI 및 편집 워크플로우 (`packages/layout-editor/`)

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
     - **배치 규칙(`buildMasterEditViewData`)**: 마스터 편집 뷰에서는 문서의 `pageStart`/`spreadPages` 설정과 무관하게 **`pageStart: 'left'`**, **`spreadPages: Math.max(1, activeMaster.pages.length)`**로 고정 투영하여 단면 마스터(1면) 또는 다면 마스터(2면·3면·4면)가 항상 왼쪽부터 한 줄로 배치되도록 한다(`mergeMasterCanvasData`는 원본 문서의 `pageStart`·`spreadPages`를 그대로 보존).
     - **포커스 추적 격리 및 마스터 슬롯 포커스**: `usePageFocus`에 `disabled: editingContext.kind === 'master'`를 전달해 마스터 편집 중 선택/클릭/스크롤 이벤트가 일반 페이지 포커스를 변경하지 않도록 차단하고, 별도의 `masterActivePageId`로 현재 마스터 캔버스 내 포커스된 슬롯(2면은 `(왼면)`/`(오른면)`, 3면 이상은 `(1면)`/`(2면)`/`(3면)`…)을 추적한다. 이 포커스 슬롯은 상단 배너·`PagePane` `[마스터]` 슬롯 셀 강조·`FrameTreePane`·`페이지 설정`(`PageSettingDialog`)에 연동된다.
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
   - **상단 [마스터] 섹션**:
     - 헤더: `"마스터"` 라벨 + `+`(새 마스터 추가) 버튼
     - 첫 행: `[없음]` 미니 셀 (드래그 가능 — 일반 페이지에 드롭 시 마스터 해제)
     - 마스터 목록: 각 `MasterPageData`를 좌/우 스프레드 미니 셀과 `"{prefix}-{name}"` 라벨로 표시 (`editingContext.kind === 'master' && editingContext.masterId === master.id`이면 활성 하이라이트).
     - 마스터 셀 더블클릭 → `onEnterMasterEdit(master.id)` 호출 (마스터 편집 모드 진입).
     - 마스터 셀 우클릭 컨텍스트 메뉴:
       - `마스터 편집`
       - `새 마스터...`
       - `마스터 복제`
       - `선택한 페이지에 마스터 적용`
       - `마스터 삭제`
       - *(참고)* `마스터 옵션`과 `페이지 규격`은 좌/우 어느 면을 대상으로 하는지 명확한 마스터 편집 모드(`마스터` 리본 탭)에서 실행한다.
   - **중앙 [포커스 추적 + 페이지] 섹션**:
     - 상단에 `포커스 추적` 드롭다운, 그 아래에 `페이지` 헤더(`+` 추가 / `-` 삭제) 및 페이지 스트립을 배치한다.
     - **마스터 편집 중 비활성화(`editingMasterId !== null`)**: InDesign의 Pages 패널과 동일하게 `포커스 추적` 셀렉트와 `페이지` 섹션(`+`/`-` 버튼, 페이지 셀 클릭·더블클릭·드래그·우클릭·마스터 드롭·활성/선택 하이라이트·자동 스크롤)을 모두 비활성화(`disabled`, `opacity-50`, `pointer-events-none`)하여 마스터 편집과 일반 페이지 상태가 섞이지 않게 한다.
     - 각 `PageCell` 미니 셀 좌상단에 `cell.masterPrefix` 배지(예: 작은 `'A'` 태그)를 표시하고, `cell.sectionName`이 지정된 시작 면에는 우상단 섹션 마커(`§`) 점/아이콘과 툴팁(`"{pageNumber}면 ({sectionName})"`)을 표시한다.
     - 상단 마스터 셀을 드래그해 하단 페이지 셀 위에 드롭하면 `onApplyMasterToPages([targetPageId], masterId)`를 호출한다.
     - 일반 페이지 셀 우클릭 메뉴에 다음 항목 포함:
       - `페이지 추가...` / `페이지 번호 / 섹션 수정...` / `페이지 규격 설정...` (`PageSpecDialog`)
       - `마스터 해제 ([없음])` / `마스터 적용: {prefix}-{name}`
       - `페이지의 모든 마스터 항목 잠금 해제` / `내용 유지한 채 마스터 레이아웃 재적용` / `선택 페이지 기본 텍스트 프레임 연결` / `부모 마스터에서 모두 분리 (Detach All)` / `마스터 로컬 수정 초기화`
   - **하단 [문서 규격] 영역**:
     - `문서 규격` 버튼(`onEditDocumentSpec`)을 두어 `DocumentSpecDialog`를 연다 (기존 `PagePane` 내 `펼침`/`출력` 셀렉트는 `DocumentSpecDialog`의 `기본 설정` 탭으로 이관됨).

### 6.5 신설 및 수정: 다이얼로그 (`packages/layout-editor/src/components/dialog/`)

1. **신설 `src/components/dialog/master-page-dialog.tsx` (`MasterPageDialog`)**:
   - 생성 모드(`mode: 'create'`)와 수정 모드(`mode: 'edit'`) 겸용. 좌측 3개 탭(`기본 설정` / `단 설정` / `텍스트 스타일`) + 우측 실시간 미리보기(`PageAddPreview`) 2단 구조.
   - `기본 설정` 탭:
     - `접두사(Prefix)` (1~4자, 필수)
     - `이름(Name)` (필수, 기본값 `'마스터'`)
     - `기준 마스터(Based on Master)`: `<Select>` (`[없음]` + 자기 자신 및 하위 마스터를 제외한 마스터 목록 — `RULES.md#select`에 따라 반드시 `SelectValue`에 라벨 표시)
     - `면 구성`: `단면 (1면)` / `2면` / `3면` / `4면` (새 마스터 생성 시 문서 `spreadPages`를 기본값으로 계승)
   - `단 설정` 탭: `ColumnSettingPanel` (단 수·간격·단 너비)
   - `텍스트 스타일` 탭: `TextStylePanel` (기본 글꼴·문단 스타일)
   - 수정 모드 전용 체크박스: `"연결된 페이지의 여백 및 단 설정 동기화"` (기본 체크 `true`)
   - *(규격 분리)* 용지 규격·너비/높이·여백·도련(`bleed*`)은 `MasterPageDialog`에서 분리되어 마스터 우클릭 → `페이지 규격 설정...`(`PageSpecDialog`)에서 편집하며, 새 마스터 생성 시 초기 기하는 문서 기본 규격을 계승한다.
2. **신설 `src/components/dialog/page-spec-dialog.tsx` (`PageSpecDialog`) & `page-spec-form.tsx` (`PageSpecForm`)**:
   - 선택한 일반 페이지들(`pageIds`) 또는 마스터 페이지(`masterId`, 포커스된 슬롯 단위 또는 `"마스터의 모든 면에 동일 적용"` 체크박스 선택 시 전체 슬롯)의 **용지 규격 프리셋·너비/높이·여백(상하좌우)·도련(Bleed)** 을 전용으로 편집한다 (`PagePane` 우클릭 또는 `마스터` 리본 탭 → `페이지 규격`). 이를 통해 양면 마스터의 좌측/우측 페이지가 서로 다른 제본 여백·도련을 가질 수 있다.
3. **신설 `src/components/dialog/document-spec-dialog.tsx` (`DocumentSpecDialog`)**:
   - `PagePane` 하단 `문서 규격` 버튼으로 열리며, `DocumentData`의 기본 **용지 규격·여백·도련(`PageSpecForm`) + `펼침`(`spreadPages`: 단면/2면/3면/4면) + `출력`(`outputMode`: 면 단위/스프레드)**(`기본 설정` 탭), `단 설정`(`ColumnSettingPanel`), `텍스트 스타일`(`TextStylePanel`)을 통합 설정한다.
4. **수정 `src/components/dialog/page-add-dialog.tsx` & `page-add-form.tsx`**:
   - 용지 크기·여백·도련은 문서 또는 선택한 마스터에서 자동 계승하므로 폼에서 직접 편집하지 않는다.
   - `기본 설정` 탭 상단에 `적용할 마스터` `<Select>`(`useEditorFeatures().masterPages === true`일 때 노출, `[없음]` + 마스터 목록)를 배치하고, 마스터 선택 시 해당 마스터 슬롯의 용지 크기·여백·도련·단·텍스트 스타일로 폼/미리보기 초기값을 자동 세팅한다. 함께 `면번호`와 `섹션명`(`sectionName`)을 입력받는다.
5. **수정 `src/components/dialog/page-number-single-dialog.tsx`**:
   - `useEditorFeatures().masterPages === true`일 때 면 번호 입력 아래에 **"챕터 / 섹션 이름 (선택)"** 텍스트 입력란을 함께 제공하여, 확인 시 면 번호와 `sectionName`을 함께 커밋한다.

### 6.6 수정: 프레임 트리 및 리본 (`packages/layout-editor/src/components/pane/` & `toolbar/`)

1. **`frame-tree-model.ts` & `frame-tree-row.tsx` & `frame-tree-pane.tsx`**:
   - `FrameRowKind`에 `'master-inherited'`를 추가한다:
     ```ts
     export type FrameRowKind = 'frame' | 'lockup' | 'span-inbound' | 'master-inherited';
     ```
   - `BuildFrameTreeModelInput`의 `pageData`와 `focusedPageId`로부터(일반 문서 편집 모드일 때만) `projectMasterFramesForPage`로 현재 면의 투영 마스터 프레임들을 계산해 `'master-inherited'` 노드로 트리에 추가한다 (`draggable: false`, `lock: true`, `lockForced: true`, 배지: `"{prefix}-마스터"`, `masterOriginId` 보유).
   - `'master-inherited'` 행에는 우측에 **잠금 해제(Override) 아이콘 버튼**(툴팁: `"마스터 항목 잠금 해제 (이 페이지에서 개별 수정)"`)을 표시하고 클릭 시 `onOverrideMasterFrame(focusedPageId, node.masterOriginId)`를 호출한다.
2. **`editor-ribbon.tsx` & `src/components/ribbon/master-ribbon-group.tsx`**:
   - 마스터 편집 모드(`isMasterEditing === true`) 진입 시 `EditorRibbon`에 **`마스터` 전용 탭**이 동적으로 추가·자동 활성화되며, `MasterRibbonGroup`을 통해 마스터 관리(`마스터 옵션`, `새 마스터`, `마스터 복제`, `편집 종료`), 마스터 레이어(`바탕`/`전면`/`해제 허용`), 기본 흐름(`기본 텍스트`/`기본 이미지`), 동적 변수(`쪽번호 #`, `전체 쪽수 ##`, `섹션명 §`)를 제공한다.
   - 일반 텍스트 편집 중에는 `TextStyleRibbonGroup`의 **"변수 삽입 ▾"** 드롭다운 버튼을 통해서도 동일하게 동적 변수(`pageNumber`, `pageCount`, `sectionName`)를 삽입할 수 있다.
3. **`src/components/dialog/index.ts` 및 관련 배럴**:
   - 신설한 `master-page-dialog.tsx`와 `master-edit-ops.ts`를 각 디렉터리 배럴(`index.ts`)에 등록한다.

---

## 7. [✅ 구현 완료] Phase 5: `apps/pdf-gen` 인쇄 패리티 및 `packages/dto` 확장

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

## 8. [✅ 구현 완료] Wave 1 검증 게이트 (Definition of Done)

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

## 9. [✅ 구현 완료] Wave 1 사용자 기능 · 단축키 · 시나리오별 조작 가이드

### 9.1 마우스 조작 및 단축키 요약

| 조작 / 단축키 | 위치 | 동작 |
| --- | --- | --- |
| **마스터 셀 더블클릭** | 페이지 패널 상단 `[마스터]` | 해당 마스터 페이지 편집 모드로 진입 |
| **마스터 셀 드래그 → 페이지 셀 드롭** | 페이지 패널 상단 → 중앙 `[페이지]` | 대상 일반 페이지에 해당 마스터 적용 (`[없음]` 드롭 시 마스터 해제) |
| **마스터 셀 우클릭** | 페이지 패널 상단 `[마스터]` | 컨텍스트 메뉴 (`마스터 편집`, `새 마스터...`, `마스터 복제`, `선택한 페이지에 마스터 적용`, `마스터 삭제`) |
| **일반 페이지 셀 우클릭** | 페이지 패널 중앙 `[페이지]` | `페이지 번호 / 섹션 수정...`, `페이지 규격 설정...`, 마스터 적용/해제, `마스터 로컬 수정 초기화` |
| **문서 규격 버튼 클릭** | 페이지 패널 하단 `문서 규격` | `DocumentSpecDialog` 열기 (문서 기본 용지·여백·도련·`펼침`/`출력`·단·텍스트 스타일 설정) |
| **`Ctrl + Shift + 클릭`** (macOS: `Cmd + Shift + 클릭`) | 캔버스 내 마스터 투영 프레임 | 마스터 항목 **잠금 해제(Override)** — 해당 페이지의 일반 프레임으로 분리·즉시 선택 |
| **마스터 항목 우클릭 → `마스터 항목 잠금 해제(Override)`** | 캔버스 내 마스터 투영 프레임 | 위와 동일 (단축키 대체 경로) |
| **프레임 트리 `잠금 해제` 아이콘 클릭** | 우측 `프레임` 패널 (`A-마스터` 행) | 위와 동일 (패널 기반 Override) |
| **`Backspace` / `Delete`** | 텍스트 편집 모드 (변수 토큰 경계) | 동적 변수 토큰(`#`, `##`, `§`)을 1글자씩 지우지 않고 **토큰 전체를 원자 삭제** |

---

### 9.2 시나리오별 조작 방법

#### 시나리오 A: 새 마스터 페이지 생성 및 규격·단·스타일 설정
1. 우측 **페이지 패널** 상단 `[마스터]` 헤더의 **`+`** 버튼(또는 기존 마스터 우클릭 → **`새 마스터...`**)을 클릭합니다.
2. **새 마스터 페이지 다이얼로그**에서 좌측 탭을 통해 속성과 레이아웃을 설정하고, 우측 **실시간 미리보기**로 확인한 뒤 **`확인`**을 누릅니다.
   - **기본 설정 탭**: **접두사**(예: `A`, `B`), **이름**(예: `본문 레이아웃`), **기준 마스터**(상속할 부모 마스터 또는 `[없음]`), **면 구성**(`단면` / `펼침면`)
   - **단 설정 탭**: 단 수, 단 간격, 균등/개별 단 너비
   - **텍스트 스타일 탭**: 기본 글꼴, 크기, 색상, 행간 등
3. 생성된 마스터의 용지 크기·여백·도련(Bleed)은 현재 문서 규격을 기본 계승하며, 별도로 바꾸려면 마스터 셀 우클릭 → **`페이지 규격 설정...`**(`PageSpecDialog`)에서 변경합니다.

#### 시나리오 B: 마스터 페이지 편집 및 동적 텍스트 변수(`#`, `##`, `§`) 배치
1. 페이지 패널 상단에서 편집할 마스터 셀(예: `A-본문 레이아웃`)을 **더블클릭**하거나 우클릭 → **`마스터 편집`**을 선택합니다.
2. 상단 리본에 **`마스터` 전용 탭**이 열리고 리본 아래에 **`마스터 페이지 편집 중: A-본문 레이아웃`** 배너가 표시되며, 캔버스에 마스터의 단면/펼침면 슬롯이 열립니다.
3. 일반 페이지와 동일하게 텍스트 프레임·이미지·도형을 배치합니다.
   - **`마스터` 리본 탭 → `동적 변수` 그룹**(`쪽번호`, `전체 쪽수`, `섹션명`) 또는 텍스트 편집 중 **`텍스트` 탭 → `변수 삽입 ▾`**을 통해 동적 토큰을 삽입할 수 있습니다:
     - **`현재 페이지 번호 (#)`**: 마스터 편집 화면에서는 마스터 접두사(`A`)로, 실제 면에서는 유효 페이지 번호(`1`, `2`, …)로 조판됩니다.
     - **`전체 페이지 수 (##)`**: 실제 면에서 문서 전체 페이지 수로 치환됩니다.
     - **`챕터/섹션 이름 (§)`**: 마스터 편집 화면에서는 `<섹션 이름>`으로, 실제 면에서는 해당 페이지의 유효 섹션명으로 치환됩니다.
   - **전면/바탕 레이어**: 배경 요소 위에 쪽번호·머리글이 가려지지 않게 하려면 **`마스터` 리본 탭 → `마스터 레이어` 그룹**에서 **`전면`**(`overlay`)을 선택합니다.
4. 작업이 끝나면 **`마스터` 리본 탭의 `편집 종료`** 또는 상단 배너 우측의 **`[마스터 편집 종료]`** 버튼을 눌러 일반 문서 편집 모드로 복귀합니다.

#### 시나리오 C: 마스터를 일반 페이지에 적용 및 해제하기
* **드래그 적용**: 페이지 패널 상단의 마스터 셀(또는 `[없음]`)을 중앙의 일반 페이지 셀 위로 드래그해 놓습니다.
* **일괄 적용**: 중앙에서 여러 페이지를 선택(`Ctrl`/`Shift` 클릭)한 뒤 상단 마스터 셀 우클릭 → **`선택한 페이지에 마스터 적용`**을 클릭합니다.
* **새 페이지 추가 시 적용**: **`페이지 추가`** 다이얼로그 `기본 설정` 탭 상단의 **`적용할 마스터`** 드롭다운에서 마스터를 선택하면 해당 마스터의 용지·여백·도련·단·스타일 설정이 자동으로 계승된 상태로 새 페이지가 생성됩니다.
* 적용된 페이지 셀 좌상단에는 마스터 접두사 배지(예: `A`)가 표시됩니다.

#### 시나리오 D: 특정 페이지에서만 마스터 항목 수정하기 (Override & 복원)
* 마스터에서 배치한 프레임은 일반 페이지에서 기본적으로 잠금(`lock: true`, 가이드 ON 시 인디고 점선) 상태이므로 실수로 수정되지 않습니다.
* 특정 페이지에서만 내용·위치·크기를 바꾸거나 삭제해야 할 경우:
  1. 캔버스에서 **`Ctrl + Shift + 클릭`**(macOS: `Cmd + Shift + 클릭`), 또는 해당 요소 우클릭 → **`마스터 항목 잠금 해제(Override)`**, 또는 우측 프레임 트리에서 `A-마스터` 행 우측의 **잠금 해제 아이콘**을 클릭합니다.
  2. 해당 항목이 현재 페이지의 일반 프레임으로 분리되어 즉시 선택되며, 이후 자유롭게 편집·삭제할 수 있습니다(다른 페이지의 마스터 항목에는 영향 없음).
* 수정한 내용을 취소하고 마스터 원본 상태로 되돌리려면 페이지 패널에서 해당 페이지 셀을 우클릭 → **`마스터 로컬 수정 초기화`**를 선택합니다.

#### 시나리오 E: 다단계 마스터 상속 및 여백/단 일괄 동기화
* **`B-챕터 마스터`**의 **기준 마스터**를 `A-기본 마스터`로 지정하면 `A`의 프레임 위에 `B`의 프레임이 합성됩니다.
* 마스터 셀 우클릭 → **`마스터 옵션...`**에서 단 설정을 수정할 때 **`연결된 페이지의 여백 및 단 설정 동기화`**(기본 체크)를 유지한 채 확인하면, 해당 마스터(및 하위 상속 마스터)가 적용된 모든 일반 페이지의 기하 설정이 일괄 갱신됩니다. 마스터 자체의 용지 크기·여백·도련을 변경할 때는 마스터 셀 우클릭 → **`페이지 규격 설정...`**을 사용합니다.

#### 시나리오 F: 챕터/섹션 이름(`§`) 지정 및 전방 상속
1. 페이지 패널에서 섹션이 시작되는 페이지 셀을 우클릭 → **`페이지 번호 / 섹션 수정...`**을 선택합니다.
2. **챕터 / 섹션 이름 (선택)** 입력란에 섹션명(예: `제1장 서론`)을 입력하고 확인합니다.
3. 해당 페이지 셀 우상단에 `§` 마커가 표시되며, 다음 섹션 이름이 지정된 페이지 직전까지의 모든 후속 페이지가 이 섹션 이름을 자동으로 상속받아 마스터의 `§` 변수 토큰에 출력됩니다.

---

## 10. [✅ 구현 완료] Wave 1 구현 완료 현황 및 코드 점검 결과

> **점검일:** 2026-11-24 · **기준 커밋:** 루트 `69f893d1` / `packages/layout-element` `9a51041` (+ 감사 보완 5건 반영 완료)

### 10.1 Phase별 구현 및 검증 게이트 통과 현황

| Phase | 대상 패키지 | 구현 상태 | 검증 결과 (`tsc --noEmit` / `vitest run`) |
| --- | --- | --- | --- |
| **Phase 1~3** | `packages/layout-element` | 스키마(`MasterPageData`, `TextVariableKind`, `PageVariableContext`, `FrameData.masterLayer`/`masterOriginId`/`_masterProjected`, `PageData.masterId`/`overriddenMasterFrameIds`/`sectionName`), 정규화(`normalizeDocumentData`), 엔진(`master-resolver.ts`, `page-order.ts`, `frame-engine.ts`, `page-engine.ts`, `document-engine.ts`, `overlay-filter.ts`, `text-frame-engine.ts`), DOM/편집(`frame.element.ts`, `page.element.ts`, `document.element.ts`, `run-map.ts`, `text-edit-controller.ts`, `text-navigation.ts`, `edit-manager.ts`, `layout-selection-controller.ts`) 구현 완료 및 `dist/` 빌드 반영 | `tsc --noEmit` 통과 · `vitest run` **9파일 125테스트 통과** (`master-page.test.ts`, `master-edit.test.ts` 포함) |
| **Phase 4** | `packages/layout-editor` | 피처 플래그(`features.ts`), 순수 연산(`master-edit-ops.ts`), 마스터 옵션/새 페이지/페이지 번호·섹션 다이얼로그, 페이지 패널 마스터 섹션·드래그·컨텍스트 메뉴, 프레임 트리 `master-inherited` 행, 리본 `변수 삽입` 드롭다운 및 `masterLayer` UI, `LayoutEditor` 마스터 편집 컨텍스트 배너·상태 동기화 가드·Override 연동 구현 완료 | `tsc --noEmit` 통과 · `vitest run` **26파일 374테스트 통과** · 호스트 격리 grep(`fetchApi`/`fetchBlob`/`fetch(`/`PageInfo`/`mediaUid`) 런타임 0건 |
| **Phase 5** | `apps/pdf-gen` · `packages/dto` | `inline-images.ts` 마스터 슬롯 이미지 인라인화 및 `extract-post-data.ts`의 `docEngine.layout()` 후 일괄 URI 해제, `layout-op.schema.ts` 및 `editor-commands.ts`의 `master.apply`/`master.override`/`page.setSection` 완료 | `tsc --noEmit` 통과 · `pdf-gen` `vitest run` **10파일 52테스트 통과** (`extract-post-data.master.test.ts` 포함) |

### 10.2 코드 점검 차이 및 보완 완료 내역 (5건 전량 해결)

1. **[해결] 마스터 편집 모드(`editingContext.kind === 'master'`) 중 상태 동기화 시 일반 `pages` 덮어쓰기 방지**
   - `master-edit-ops.ts`에 `buildMasterEditViewData`, `mergeMasterCanvasData` 순수 헬퍼를 신설하고, `LayoutEditor`의 `readMergedDocumentData`, `projectDocumentForElement`, `useEditorHistory`(`readDocumentData`, `projectForElement`), `getPageData`, `commitDocument`, `scheduleDataSync`, `syncPageDataFromElement`가 마스터 편집 중에도 원본 `documentData.pages`와 `lockups`를 보존하도록 통합 보완함.
   - 컨텍스트 메뉴 우클릭 Override(`onOverrideMasterFrame`) 누락 배선도 `LayoutEditor`에서 `useEditorContextMenu`로 연결함.
2. **[해결 → 후속 리팩터링] `masterLayer` (`'underlay'` / `'overlay'`) 지정 UI 구현**
   - `LayoutFrameElement.masterLayer` getter/setter 및 `FramePropertyName` `'masterLayer'` 이벤트 추가(`layout-element` 재빌드 반영).
   - 초기에는 `FrameRibbonGroup`에 `전면` 버튼을 두었으나, 후속 커밋(`c4e3225e`)에서 **`마스터` 전용 리본 탭(`MasterRibbonGroup`)**으로 분리하여 `바탕`/`전면`/`해제 허용`/기본 흐름/동적 변수 버튼을 통합함. `useEditorContextMenu`(`마스터 레이어` 라디오 서브메뉴) 및 `FrameStyleDialog`(`마스터 레이어` 선택)에서도 동일하게 편집 가능.
3. **[해결 → 후속 분리] `MasterPageDialog`·`PageSpecDialog`·`DocumentSpecDialog` 규격 다이얼로그 재구성**
   - `CreateMasterPageSpec` / `UpdateMasterPagePatch`에 `textStyle`·`paragraphStyle` 지원 추가 및 `MasterPageDialog`에 `textStyle`/`paragraphStyle`을 연결함.
   - 후속 커밋(`27ed5858`·`84b00361`)에서 용지 크기·여백·도련 편집을 `MasterPageDialog`와 `PageAddDialog`에서 분리하여 **`PageSpecDialog`**(페이지/마스터 규격 전용)와 **`DocumentSpecDialog`**(문서 기본 용지·여백·도련·`펼침`/`출력`·단·텍스트 스타일 통합)로 재편함.
4. **[해결] `PageAddDialog` 마스터 선택 시 `bleed*`·`textStyle`·`paragraphStyle` 복사**
   - `applyMasterGeometry`에서 마스터 슬롯의 `bleedTop/Right/Bottom/Left`, `textStyle`, `paragraphStyle`도 함께 폼에 반영하도록 보완함.
5. **[해결] 화살표 키 변수 토큰 원자 이동 및 에이전트 op 실행기 배선**
   - `text-navigation.ts`(`NavContext.snapVariableOffset`) 및 `text-edit-controller.ts`에서 `ArrowLeft`/`ArrowRight` 이동 시 다중 글자 변수 토큰을 건너뛰어 원자 이동하도록 보완함.
   - `editor-commands.ts`에 `master.apply`, `master.override`, `page.setSection` preflight(배치 내 선행 op 시뮬레이션 포함) 및 실행/inverseOps/원자적 롤백 핸들러를 구현함.


---

# Part II — Wave 2 고급 Override · 레이아웃 재적용 · Detach · Place Gun · Primary Frame 상세 설계

> [!NOTE]
> **그린필드 구현 에이전트 작업 시작 지점**: Part I (§3 ~ §10)은 이미 모두 구현되어 있다. 아래 **Phase 6 (§12)** 부터 **Phase 10 (§16)** 까지 순서대로 구현하고 **§17 검증 게이트**를 통과시켜라.
> `packages/layout-element` 수정 시에는 Phase 6~7 완료 후 반드시 `pnpm --filter layout-element build`(승인 절차 준수)를 실행하여 `dist/`를 갱신한 뒤 Phase 8~10(`packages/layout-editor`, `packages/dto`) 타입체크·테스트를 진행해야 한다.

---

## 11. [🚀 신규 구현] Wave 2 개요 및 마스터 프레임 3단계 생명주기 아키텍처

### 11.1 해결하려는 핵심 사용자 요구사항 (6건)

1. **마스터 항목별 잠금 해제 허용 제어 (`FrameData.allowMasterOverride`)**:
   - 마스터의 쪽번호·머리글·고정 로고·배경 장식은 `allowMasterOverride: false`로 잠가 실수로 풀리지 않게 보호하고, 제목·본문·이미지 자리표시자 프레임만 기본 허용(`true`, 직렬화 생략)으로 둔다.
   - `allowMasterOverride === false`인 프레임(및 그 하위 자손)은 **수동 Override, 일괄 Override, Detach, Place Gun 자동 Override, 에이전트 op 전 경로에서 일관되게 잠금 해제가 차단**된다.
2. **페이지의 모든 마스터 항목 잠금 해제 (`Override All`)**:
   - 선택한 일반 페이지들에 투영된 마스터 프레임 중 `allowMasterOverride !== false`인 모든 항목을 단축키(`Ctrl/Cmd + Alt + Shift + L`) 또는 페이지 패널 우클릭 메뉴 한 번으로 일괄 실체화한다.
3. **마스터에서 완전 분리 (`Detach from Parent / Master`)**:
   - 이미 Override된 프레임(또는 투영 상태의 프레임)에서 마스터와의 연결 고리(`masterOriginId`)를 완전히 끊어 **100% 독립된 일반 페이지 프레임**으로 전환한다.
   - 분리된 원본 마스터 ID는 `PageData.detachedMasterFrameIds`에 기록되어 해당 페이지에서 마스터 프레임이 중복 재투영되지 않으며, 이후 `내용 유지한 채 마스터 레이아웃 재적용`이나 `마스터 로컬 수정 초기화`를 실행해도 분리된 프레임은 삭제·변경되지 않는다.
4. **내용 유지한 채 마스터 레이아웃 재적용 (`Reapply Master Layout Preserving Content`)**:
   - 일반 페이지에서 이미 Override하여 기사 텍스트·이미지·표 데이터를 채워 넣은 프레임들에 대해, **사용자가 편집한 콘텐츠·스레드 연결(`StoryData.textFrameIds`)·`contentUid`·`groupMember`는 100% 보존**하면서 마스터 최신 원본의 **위치·크기·회전·테두리·배경·여백·단 설정·기본 스타일**만 재동기화한다.
   - 중첩 그룹 프레임(`group-article`, `group-image`) 내부의 자식(`title`, `body`, `image`, `caption`)까지 정확히 1:1 매칭되도록 Override 시 하위 자식에도 `masterOriginId`를 보존한다.
5. **Place Gun 자동 Override 연동**:
   - 일반 페이지에서 `allowMasterOverride !== false`인 마스터 투영 프레임(단일 프레임 또는 `group-article`/`group-image` 내부 자식) 위에 Place Gun(`text`·`image`·`style`)을 클릭하면, 별도 `Ctrl+Shift+Click` 없이도 **호환성 사전 검증(dry-run `planItem`) 통과 시 최상위 마스터 프레임을 자동 Override 실체화한 직후 콘텐츠를 주입**한다(단일 Undo 스냅샷 보장).
6. **기본 텍스트 프레임 (`Primary Text Frame`) & 기본 이미지 프레임 (`Primary Image Frame`)**:
   - 마스터 슬롯당 최대 1개의 **기본 텍스트 프레임(`primaryFlow: 'text'`)**과 최대 1개의 **기본 이미지 프레임(`primaryFlow: 'image'`)**을 지정할 수 있다.
   - 일반 페이지에서 기본 텍스트 프레임을 텍스트 도구로 클릭(또는 선택 도구로 더블클릭)하면 즉시 자동 Override되면서 클릭 지점에 커서가 진입한다.
   - Place Gun이 활성화된 상태에서 일반 페이지의 **빈 여백**을 클릭하더라도 해당 페이지에 비어 있는 Primary Text / Primary Image 프레임이 존재하면 그 프레임을 자동 Override하여 콘텐츠를 수용한다.
   - 연속 페이지의 Primary Text Frame들을 스레드(`StoryData`)로 자동 연결하고 넘침 시 새 마스터 페이지를 자동 증설할 수 있는 `connectPrimaryTextFlow` 연산을 제공한다.

### 11.2 마스터 프레임 3단계 생명주기 (State Machine)

```mermaid
stateDiagram-v2
  [*] --> Projected: 마스터 적용 (applyMasterToPages)

  state "1. Projected (런타임 투영 상태)" as Projected
  state "2. Overridden (잠금 해제 · 마스터 연결 유지)" as Overridden
  state "3. Detached (마스터 완전 분리 · 독립 프레임)" as Detached

  Projected --> Overridden: Override (Ctrl+Shift+Click / 우클릭 / Override All / Place Gun / Primary 클릭)\n[조건: allowMasterOverride !== false]
  Projected --> Detached: 즉시 분리 (우클릭 Detach)\n[조건: allowMasterOverride !== false]

  Overridden --> Overridden: 내용 유지한 채 마스터 레이아웃 재적용\n(콘텐츠·스레드 유지 + 기하·스타일만 마스터 동기화)
  Overridden --> Projected: 마스터 로컬 수정 초기화\n(로컬 프레임 제거 + overriddenMasterFrameIds 소거)
  Overridden --> Detached: 마스터에서 분리 (Detach from Parent)\n(masterOriginId 소거 + detachedMasterFrameIds 등록)

  Detached --> Detached: 로컬 수정 초기화 / 레이아웃 재적용 무관\n(독립 프레임 영구 보존, 마스터 재투영 억제 유지)
```

* **핵심 직렬화 불변식 (`omit-when-*`)**:
  - `FrameData.allowMasterOverride`: 기본값 `true`일 때 키 생략 (`false`일 때만 `allowMasterOverride: false` 방출).
  - `FrameData.primaryFlow`: 미지정(`undefined`)일 때 키 생략 (`'text'` 또는 `'image'`일 때만 방출).
  - `PageData.detachedMasterFrameIds`: 빈 배열이면 키 생략 (`length > 0`일 때만 방출).
  - Wave 2 기능을 사용하지 않은 기존 문서는 `normalizeDocumentData` 및 `extractData` 통과 후 **단 1바이트도 변하지 않는다**.

---

## 12. [🚀 신규 구현] Phase 6: 스키마 · 정규화 · 엔진 투영 확장 (`packages/layout-element/`)

### 12.1 수정: `packages/layout-element/src/types/layout/master-page.type.ts`

파일 하단에 `PrimaryFlowKind` 타입을 추가한다:

```ts
/**
 * 마스터 슬롯 내 주 콘텐츠 흐름 프레임 종류.
 *
 * - `'text'`: 기본 텍스트 프레임 (Primary Text Frame — 슬롯당 최대 1개)
 * - `'image'`: 기본 이미지 프레임 (Primary Image Frame — 슬롯당 최대 1개)
 */
export type PrimaryFlowKind = 'text' | 'image';
```

### 12.2 수정: `packages/layout-element/src/types/layout/frame.type.ts`

`PrimaryFlowKind`를 import(`import type { PrimaryFlowKind } from "./master-page.type";`)하고 `FrameData`의 `masterOriginId` 부근에 다음 2개 옵셔널 필드를 추가한다:

```ts
  /**
   * 일반 페이지에서 이 마스터 프레임의 잠금 해제(Override / Detach / Place Gun 자동 해제) 허용 여부.
   * - `undefined` / `true`(기본값, 생략): 잠금 해제 허용 (`omit-when-true`)
   * - `false`: 고정 마스터 요소(쪽번호·머리글·로고 등) — 모든 경로에서 Override 차단
   */
  allowMasterOverride?: boolean;

  /**
   * 마스터 슬롯의 기본 콘텐츠 흐름 프레임 지정 (`'text'` | `'image'`).
   * 슬롯당 종류별로 최대 1개만 지정할 수 있으며, 지정된 프레임은 `allowMasterOverride`가 항상 `true`(생략)로 강제된다.
   * 일반 페이지로 Override 실체화된 후에도 빈 Primary 프레임 탐색을 위해 보존되며, Detach 시 소거된다.
   * omit-when-undefined.
   */
  primaryFlow?: PrimaryFlowKind;
```

### 12.3 수정: `packages/layout-element/src/types/layout/page.type.ts`

`PageData`의 `overriddenMasterFrameIds` 바로 아래에 다음 필드를 추가한다:

```ts
  /**
   * 이 페이지에서 `Detach from Parent(마스터에서 분리)`를 통해 마스터와의 연결이 완전히 끊어진
   * 원본 마스터 프레임 ID 목록.
   *
   * - `projectMasterFramesForPage`에서 `overriddenMasterFrameIds`와 동일하게 자동 투영을 억제한다.
   * - `removeMasterLocalOverrides`(마스터 로컬 수정 초기화) 실행 시에도 지워지지 않아 분리된 프레임과 마스터 원본의 중복 출현을 막는다.
   * - `applyMasterToPages`(마스터 새로 적용/해제, `clearOverrides !== false`) 시에만 초기화된다.
   * omit-when-empty.
   */
  detachedMasterFrameIds?: string[];
```

### 12.4 수정: `packages/layout-element/src/types/layout/document.type.ts` (`normalizeDocumentData`)

1. **프레임 트리 재귀 정규화 (`stripRuntimeProjectedFrames` 확장 → `normalizeMasterFrameTree`)**:
   - `allowMasterOverride !== false`이면 `delete clone.allowMasterOverride` (`omit-when-true`).
   - `primaryFlow !== 'text' && primaryFlow !== 'image'`이면 `delete clone.primaryFlow`.
   - **상충 해소 불변식**: `clone.primaryFlow !== undefined`이면 Primary 프레임은 반드시 Override가 가능해야 하므로 `delete clone.allowMasterOverride` 처리한다.
2. **마스터 슬롯 내 `primaryFlow` 단일성 정규화 (`normalizeMasters` 내부)**:
   - 각 마스터 슬롯(`slotPage.children`)을 깊이 우선 순회하며 `seenPrimary = new Set<'text' | 'image'>()`를 추적한다.
   - 이미 등장한 `primaryFlow` 종류가 같은 슬롯의 다른 프레임에 또 지정되어 있으면 후속 프레임에서 `delete frame.primaryFlow` 처리하고 `console.warn('[master-page] duplicate primaryFlow ...')`를 남긴다.
   - 또한 텍스트 콘텐츠가 없는 이미지/표 전용 프레임에 `primaryFlow: 'text'`가 잘못 들어왔거나 이미지 요소가 없는 프레임에 `primaryFlow: 'image'`가 들어온 경우도 방어적으로 허용하되(빈 프레임 컨테이너를 추후 채우는 케이스 고려), 슬롯당 종류별 1개 불변식은 엄격히 유지한다.
3. **`normalizePageMasterFields(page, validMasterIds)` 확장**:
   - `page.detachedMasterFrameIds`: 배열이 아니거나 비어 있으면 키를 삭제하고, 비어 있지 않은 문자열만 중복 제거해 남긴다.
   - `page.masterId`가 무효/미지정이어서 삭제될 때는 `delete next.overriddenMasterFrameIds`와 함께 **`delete next.detachedMasterFrameIds`**도 수행한다.

### 12.5 수정: `packages/layout-element/src/engine/master-resolver.ts`

1. **`cloneAsProjectedMasterFrame` 확장**:
   - 시그니처에 `inheritedAllowOverride = true` 인자를 추가한다:
     ```ts
     const effectiveAllowOverride =
       inheritedAllowOverride && frame.allowMasterOverride !== false && frame.primaryFlow === undefined
         ? true
         : frame.primaryFlow !== undefined
           ? inheritedAllowOverride
           : false;
     ```
     (단순 규칙: 조상이 `false`이거나 자신이 `allowMasterOverride === false`이면 `false`. 단 정규화에서 `primaryFlow`가 있으면 자신의 `allowMasterOverride`는 `false`가 아님이 보장됨.)
   - 반환 객체에:
     - `...(!effectiveAllowOverride && { allowMasterOverride: false })`
     - `...(frame.primaryFlow !== undefined && { primaryFlow: frame.primaryFlow })`
     를 포함시키고, 자식 `cloneProjectedContent` 재귀 호출 시에도 `effectiveAllowOverride`를 전달한다.
2. **`projectMasterFramesForPage` 파라미터 확장**:
   ```ts
   export const projectMasterFramesForPage = (params: {
     pageId: string;
     masterId: string | undefined;
     overriddenMasterFrameIds: ReadonlyArray<string> | undefined;
     detachedMasterFrameIds?: ReadonlyArray<string> | undefined;
     slotPos: number;
     masters: ReadonlyArray<MasterPageData>;
   }): FrameData[] => {
   ```
   - 억제 집합 계산:
     ```ts
     const pageSuppressed = new Set<string>([
       ...(overriddenMasterFrameIds ?? []),
       ...(detachedMasterFrameIds ?? []),
     ]);
     const surviving = pageSuppressed.size > 0
       ? accumulated.filter((f) => !f.id || !pageSuppressed.has(f.id))
       : accumulated;
     ```

### 12.6 수정: `frame-engine.ts` · `page-engine.ts` · `document-engine.ts`

1. **`packages/layout-element/src/engine/frame-engine.ts`**:
   - 게터 추가:
     ```ts
     /** 마스터 잠금 해제 허용 여부 (기본값 true) */
     get allowMasterOverride(): boolean {
       return this._data.allowMasterOverride !== false;
     }

     /** 기본 콘텐츠 흐름 지정 ('text' | 'image' | undefined) */
     get primaryFlow(): PrimaryFlowKind | undefined {
       return this._data.primaryFlow;
     }
     ```
   - `extractData` 게터에서 `allowMasterOverride`, `primaryFlow` 구조분해 후 조건부 방출:
     - `const { lock: declaredLock, _masterProjected: _mp, masterLayer, masterOriginId, allowMasterOverride, primaryFlow, ...baseData } = this._data;`
     - `...(allowMasterOverride === false && !this.isMasterProjected ? { allowMasterOverride: false } : {})`
     - `...(primaryFlow !== undefined && !this.isMasterProjected ? { primaryFlow } : {})`
2. **`packages/layout-element/src/engine/page-engine.ts`**:
   - `extractData` 게터는 `...rest`를 통해 `detachedMasterFrameIds`가 있을 때만 보존되도록 `detachedMasterFrameIds`가 빈 배열이면 생략(`...(detachedMasterFrameIds && detachedMasterFrameIds.length > 0 && { detachedMasterFrameIds })`).
3. **`packages/layout-element/src/engine/document-engine.ts`**:
   - `_resolveMasterPages()` 내 `projectMasterFramesForPage` 호출 시 `detachedMasterFrameIds: page.detachedMasterFrameIds`를 함께 전달한다.

---

## 13. [🚀 신규 구현] Phase 7: 웹 컴포넌트 DOM · `PlaceGunController` · Primary 활성화 (`packages/layout-element/`)

### 13.1 수정: `layout.type.ts` · `frame.element.ts` · `page.element.ts`

1. **`packages/layout-element/src/types/edit/layout.type.ts`**:
   - `FramePropertyName`에 `'allowMasterOverride' | 'primaryFlow'` 추가.
   - `ContextMenuEventDetail`에 옵셔널 필드 추가:
     ```ts
     /** 마스터 투영 프레임 우클릭 시 최상위 투영 루트의 원본 마스터 프레임 ID */
     rootMasterOriginId?: string;
     /** 마스터 투영 프레임 우클릭 시 잠금 해제 허용 여부 (`false`면 비활성 표시) */
     allowMasterOverride?: boolean;
     ```
2. **`packages/layout-element/src/components/layout/frame.element.ts`**:
   - private 필드 추가:
     ```ts
     private _allowMasterOverride: boolean | undefined = undefined;
     private _primaryFlow: PrimaryFlowKind | undefined = undefined;
     ```
   - `set data(data: FrameData)`:
     - `this._allowMasterOverride = data.allowMasterOverride === false ? false : undefined;`
     - `this._primaryFlow = data.primaryFlow;`
     - 어트리뷰트 동기화 헬퍼 `_syncMasterDomAttributes()` 호출:
       - `this._masterProjected && this._allowMasterOverride === false` → `this.setAttribute('data-master-allow-override', 'false')`, 아니면 `removeAttribute('data-master-allow-override')`.
       - `this._primaryFlow === 'text' || this._primaryFlow === 'image'` → `this.setAttribute('data-master-primary', this._primaryFlow)`, 아니면 `removeAttribute('data-master-primary')`.
   - getter / setter 추가 (`allowMasterOverride: boolean`, `primaryFlow: PrimaryFlowKind | undefined`):
     - 변경 시 `_syncMasterDomAttributes()`, `_syncEngineFrameData()`, `_dispatchFramePropertyChange` 호출 (`primaryFlow`를 `'text'`/`'image'`로 설정할 때 `this._allowMasterOverride === false`이면 자동으로 `this._allowMasterOverride = undefined`로 해제).
   - `_buildEngineFrameData()`, `_syncEngineFrameData()`, `_rawData()` 3곳 모두에 다음 조건부 스프레드 추가:
     ```ts
     ...(this._allowMasterOverride === false && !this._masterProjected ? { allowMasterOverride: false } : {}),
     ...(this._primaryFlow !== undefined && !this._masterProjected ? { primaryFlow: this._primaryFlow } : {}),
     ```
   - **시각 가이드 CSS 규칙 추가 (`_initShadowDom` 내 `styleEl.sheet.insertRule`)**:
     - Primary 프레임 표시(안내선 ON 시 좌상단 인디고 배지):
       ```css
       @media screen { :host([data-master-primary="text"][show-placeholder-borders])::before { content: "P·T"; position: absolute; top: 0; left: 0; z-index: 99980; padding: 1px 3px; font-size: 8px; line-height: 1; font-family: sans-serif; font-weight: 700; color: #fff; background: #4f46e5; pointer-events: none; } }
       @media screen { :host([data-master-primary="image"][show-placeholder-borders])::before { content: "P·I"; position: absolute; top: 0; left: 0; z-index: 99980; padding: 1px 3px; font-size: 8px; line-height: 1; font-family: sans-serif; font-weight: 700; color: #fff; background: #0891b2; pointer-events: none; } }
       ```
3. **`packages/layout-element/src/components/layout/page.element.ts`**:
   - `_detachedMasterFrameIds?: string[]` 필드 추가 (`set data`, `_layoutStructure`, `_rawData`에 `overriddenMasterFrameIds`와 대칭 반영).
   - `syncMasterProjectedDom()`에서 투영 `frameData` 조립 시 `pe.allowMasterOverride === false`이면 `allowMasterOverride: false`, `pe.primaryFlow !== undefined`이면 `primaryFlow: pe.primaryFlow`를 포함시킨다(자식 중첩 투영 프레임도 `pe.data`의 값을 보존하도록 재귀 헬퍼로 보강).

### 13.2 수정: `edit-manager.ts` & `layout-selection-controller.ts`

1. **`EditManager` (`packages/layout-element/src/edit/edit-manager.ts`)**:
   - 신규 타입 및 이벤트 등록:
     ```ts
     export type MasterAutoOverrideRequest = {
       pageId: string;
       rootMasterOriginId: string;
       targetMasterOriginId: string;
     };

     export type MasterPrimaryActivateDetail = {
       pageId: string;
       rootMasterOriginId: string;
       targetMasterOriginId: string;
       kind: 'text' | 'image';
       clientX: number;
       clientY: number;
     };
     ```
   - `EditManagerEventType`에 `'masterPrimaryActivateRequest'` 추가, `EditManagerEvent`에 `masterPrimaryActivateDetail?: MasterPrimaryActivateDetail` 추가.
   - `EditManager`에 호스트 동기 콜백 슬롯 추가:
     ```ts
     private _masterAutoOverrideHandler: ((req: MasterAutoOverrideRequest) => LayoutFrameElement | null) | null = null;

     setMasterAutoOverrideHandler(
       handler: ((req: MasterAutoOverrideRequest) => LayoutFrameElement | null) | null,
     ): void {
       this._masterAutoOverrideHandler = handler;
     }

     /** @internal PlaceGunController가 투영 프레임 자동 Override 시 호출 */
     _requestMasterAutoOverride(req: MasterAutoOverrideRequest): LayoutFrameElement | null {
       return this._masterAutoOverrideHandler ? this._masterAutoOverrideHandler(req) : null;
     }
     ```
   - `_dispatchMasterPrimaryActivateRequest(detail: MasterPrimaryActivateDetail): void` 추가.
2. **투영 프레임 계층 탐색 공통 유틸 (`resolveProjectedFrameHierarchy(path: EventTarget[])` 또는 `resolveProjectedFrameFromElement(el: LayoutFrameElement)`)**:
   - 주어진 클릭 경로 또는 프레임 요소로부터:
     - `targetProjected`: 가장 안쪽의 `x-layout-frame[data-master-projected="true"]`
     - `rootProjected`: `x-layout-page` 직계 자식인 최상위 `x-layout-frame[data-master-projected="true"]`
     - `pageEl`: 소속 `LayoutPageElement`
     - `allowOverride`: `targetProjected`부터 `rootProjected`까지 경로상의 모든 `LayoutFrameElement` 중 `getAttribute('data-master-allow-override') === 'false'`가 하나도 없으면 `true`, 하나라도 있으면 `false`.
3. **`LayoutSelectionController` (`packages/layout-element/src/edit/layout-selection-controller.ts`)**:
   - **`Ctrl/Cmd + Shift + Click` 수정**:
     - `resolveProjectedFrameHierarchy(event.composedPath())`로 조회하여 `allowOverride === false`이면 이벤트를 무시(`return`)하고 `_dispatchMasterOverrideRequest`를 호출하지 않는다.
     - 허용 시 항상 **`rootMasterOriginId`**(최상위 마스터 프레임 ID — 예: `group-article` 루트)를 `_dispatchMasterOverrideRequest`로 전달한다.
   - **Primary Frame 즉시 활성화**:
     - `mousedown`(좌클릭, 수식키 없음):
       - `manager.textEditMode && !manager.focusedTextFrame`일 때 클릭 경로에 `data-master-projected="true"`이면서 `data-master-primary="text"`(`allowOverride === true`)인 프레임이 있으면 `event.preventDefault(); event.stopPropagation(); manager._dispatchMasterPrimaryActivateRequest({ ..., kind: 'text', clientX: event.clientX, clientY: event.clientY }); return;`
       - `manager.imageEditMode`일 때 `data-master-primary="image"`(`allowOverride === true`)이면 `kind: 'image'`로 동일 발화!
     - `dblclick`(선택/레이아웃 모드에서 더블클릭):
       - 클릭 경로에 `data-master-projected="true"`이면서 `data-master-primary="text" | "image"`(`allowOverride === true`)인 프레임이 있으면 `_dispatchMasterPrimaryActivateRequest`를 발화한다.
   - **우클릭 `_onContextMenu` 보강**:
     - 투영 프레임 우클릭 시 `masterOriginId`(`target`), `rootMasterOriginId`(`root`), `allowMasterOverride: allowOverride`, `pageId`를 모두 `ContextMenuEventDetail`에 실어 보낸다.

### 13.3 수정: `packages/layout-element/src/edit/place-gun-controller.ts`

1. **Dry-Run 호환성 검사 지원 (`planItem(target, item, options?: { ignoreProjectedLock?: boolean })`)**:
   - `_isProjectedOverrideAllowed(frame: LayoutFrameElement): boolean` 헬퍼 작성:
     - `frame.hasAttribute('data-master-projected')`이고 자신 및 `x-layout-page` 직전까지의 모든 조상 `LayoutFrameElement`가 `getAttribute('data-master-allow-override') !== 'false'`이면 `true`.
   - `options?.ignoreProjectedLock === true`일 때 `_localFrameAvailabilityError`, `_isInjectableTextFrame`, `_isInjectableImageFrame`에서 `frame.lock === true`더라도 `_isProjectedOverrideAllowed(frame)`이면 잠금 에러를 반환하지 않는다(`visible === false`는 그대로 거부).
2. **`handleFrameMouseDown(frame, event)` 자동 Override 연동**:
   - 기존 `if (frame.lock) return false;` 분기를 다음과 같이 교체한다:
     ```ts
     let targetFrame = frame;
     if (targetFrame.lock) {
       if (
         nextItem.contentType === 'element' ||
         !this._isProjectedOverrideAllowed(targetFrame)
       ) {
         return false;
       }
       // 1) 호환성 사전 검증: 매칭되지 않는 아이템(예: 텍스트 전용 프레임에 이미지 클릭)이면
       //    마스터 프레임을 불필요하게 Override하지 않고 즉시 중단한다.
       const dryPlan = this.planItem(targetFrame, nextItem, { ignoreProjectedLock: true });
       if (!dryPlan.ok) return false;

       // 2) 최상위 투영 루트 및 페이지 식별 후 호스트에 동기 Override 요청
       const hierarchy = this._resolveProjectedHierarchy(targetFrame);
       if (!hierarchy) return false;
       const materialized = manager._requestMasterAutoOverride({
         pageId: hierarchy.pageId,
         rootMasterOriginId: hierarchy.rootMasterOriginId,
         targetMasterOriginId: hierarchy.targetMasterOriginId,
       });
       if (!materialized) return false;
       targetFrame = materialized;
     }
     ```
   - 이후 `targetFrame`에 대해 기존과 동일하게 `placeGunBefore` → `this.placeItem(targetFrame, nextItem)` → `_consumePlaceGunItem()` → `placeGunAfter`를 수행한다.
3. **`handleDocumentMouseDown(doc, event)` — 빈 영역 클릭 시 Primary Frame 자동 수용**:
   - `nextItem.contentType === 'text' || nextItem.contentType === 'image'`일 때, 곧바로 `return false` 하지 않고 `doc`(`LayoutPageElement`) 내부에서 **비어 있는 Primary 후보 프레임**을 탐색한다 (`_findEmptyPrimaryFrameOnPage(doc, nextItem.contentType)`):
     1. 먼저 이미 실체화된 일반 프레임(`:not([data-master-projected])`) 중 `[data-master-primary="${nextItem.contentType}"]`이고 아직 비어 있는(`!el.contentUid` 및 텍스트 plain 길이 0 / 이미지 `url` 빈 문자열) 프레임을 찾는다.
     2. 없으면 투영 프레임(`x-layout-frame[data-master-projected="true"][data-master-primary="${nextItem.contentType}"]`) 중 `_isProjectedOverrideAllowed(el)`인 프레임을 찾는다.
     3. 후보를 찾았으면 `this.handleFrameMouseDown(candidate, event)`로 위임하여 자동 Override + 콘텐츠 배치를 실행한다! 후보가 없으면 기존처럼 `return false`.

---

## 14. [✅ 구현 완료] Phase 8: 순수 마스터 편집 연산 확장 (`packages/layout-element/src/engine/master-ops.ts`)

> **아키텍처 승격 반영:** 엔진 우선주의 원칙에 따라 마스터 순수 편집 연산을 `packages/layout-editor/src/components/page/master-edit-ops.ts`에서 **`packages/layout-element/src/engine/master-ops.ts`**로 승격 통합하였다 (`layout-element` 및 `layout-element/react`에서 재수출).

모든 함수는 DOM에 의존하지 않는 순수 데이터 변환 함수로 작성한다.

### 14.1 `overrideMasterFrameOnPage` 보강 (중첩 `masterOriginId` 보존 및 `allowMasterOverride` 게이트)

1. **게이트**: 찾은 `originFrame.allowMasterOverride === false`이면 즉시 `null`을 반환한다.
2. **복제 함수 `cloneFrameForOverride(frame: FrameData, originToCreatedIdMap: Map<string, string>): FrameData`**:
   - 새 `id = genUUID()`를 발급하고, 원본 `frame.id`가 있으면 `originToCreatedIdMap.set(frame.id, id)`에 기록한다.
   - **중첩 자식 프레임까지 `masterOriginId: frame.id`를 보존**한다 (`group-article` 안의 `title`·`body` 자식 프레임도 각자 자신의 원본 마스터 자식 ID를 `masterOriginId`로 기억!).
   - 복제본에서 `lock`, `lockupId`, `_masterProjected`, `masterLayer`, `allowMasterOverride` 키는 제거(`delete`)하되, `primaryFlow`는 보존한다.
   - 단일 콘텐츠(`text-frame`, `image`, `table` 및 셀 내부 프레임)의 기존 `id`는 제거(`stripIdsDeep`)하여 마스터 ID와의 충돌을 방지한다(필요 시 `connectPrimaryTextFlow` 등에서 새 UUID 발급).
3. **반환 시그니처 확장 (하위 호환)**:
   ```ts
   export const overrideMasterFrameOnPage = (
     doc: DocumentData,
     pageId: string,
     masterOriginId: string,
     slotPos: number,
   ): {
     doc: DocumentData;
     createdFrameId: string;
     originToCreatedIdMap: ReadonlyMap<string, string>;
   } | null
   ```

### 14.2 신설: `overrideAllMasterFramesOnPage` (일괄 잠금 해제)

```ts
export const overrideAllMasterFramesOnPage = (
  doc: DocumentData,
  pageIds: ReadonlyArray<string>,
): { doc: DocumentData; createdFrameIds: string[] }
```
* `buildRowTable`로 각 대상 페이지의 `slotPos`를 계산한다.
* 각 페이지에 대해 `projectMasterFramesForPage`로 현재 투영 중인 프레임들을 조회하고, `pf.allowMasterOverride !== false && pf.masterOriginId !== undefined`인 항목들에 대해 순서대로 `overrideMasterFrameOnPage`를 적용해 누적 `doc`과 생성된 루트 `createdFrameIds` 배열을 반환한다.

### 14.3 신설: `detachMasterFrameOnPage` & `detachAllMasterFramesOnPage` (`Detach from Parent`)

```ts
export const detachMasterFrameOnPage = (
  doc: DocumentData,
  pageId: string,
  targetIdOrOriginId: string,
  slotPos?: number,
): { doc: DocumentData; detachedFrameId: string } | null
```
* **케이스 A — 이미 Override되어 `page.children`에 존재하는 프레임(`f.id === targetIdOrOriginId || f.masterOriginId === targetIdOrOriginId`)**:
  - `originId = targetFrame.masterOriginId`를 추출한다 (`originId`가 없으면 이미 일반 프레임이므로 `null` 반환).
  - `stripMasterAssociationDeep(targetFrame)`: 루트 및 모든 자손 프레임에서 `masterOriginId`와 `primaryFlow`를 재귀 삭제한다.
  - `page.overriddenMasterFrameIds`에서 `originId`를 제거하고(배열이 비면 키 삭제), `page.detachedMasterFrameIds`에 `originId`를 중복 없이 추가한다.
* **케이스 B — 아직 투영 상태인 프레임(`targetIdOrOriginId`가 마스터 원본 ID)**:
  - 계산된 `slotPos`(미전달 시 `buildRowTable`로 산출)로 `overrideMasterFrameOnPage`를 먼저 수행한다 (`allowMasterOverride === false`이면 `null` 반환).
  - 이어서 방금 생성된 `createdFrameId`에 케이스 A를 즉시 적용해 `masterOriginId` 없는 독립 프레임과 `detachedMasterFrameIds`가 반영된 `{ doc, detachedFrameId: createdFrameId }`를 반환한다.
* **`detachAllMasterFramesOnPage(doc: DocumentData, pageIds: ReadonlyArray<string>): DocumentData`**:
  - 대상 페이지들의 `page.children` 중 `f.masterOriginId !== undefined`인 모든 프레임에 대해 케이스 A를 일괄 수행한다.
* **기존 함수 연동 점검**:
  - `removeMasterLocalOverrides`: `overriddenMasterFrameIds`와 `f.masterOriginId !== undefined` 프레임만 제거하며, **`detachedMasterFrameIds`와 이미 분리된 프레임(`f.masterOriginId === undefined`)은 절대 건드리지 않는다.**
  - `applyMasterToPages`: `clearOverrides !== false`일 때 `delete next.overriddenMasterFrameIds`와 함께 **`delete next.detachedMasterFrameIds`**도 수행한다(분리된 독립 프레임 자체는 일반 프레임이므로 `next.children`에 그대로 유지).

### 14.4 신설: `reapplyMasterPreservingContent` (내용 유지한 채 마스터 레이아웃 재적용)

```ts
export const reapplyMasterPreservingContent = (
  doc: DocumentData,
  pageIds: ReadonlyArray<string>,
  options?: { syncPageGeometry?: boolean },
): DocumentData
```

* **동작 알고리즘**:
  1. 대상 각 `page`에 `page.masterId`가 없으면 건너뛴다.
  2. `chain = resolveMasterChain(masters, page.masterId)`와 `slotPos`로부터 현재 마스터 체인이 제공하는 최신 마스터 루트 프레임 맵(`masterRootById: Map<string, FrameData>`)을 구성한다(자식 마스터의 `overriddenMasterFrameIds` 반영).
  3. `page.children`을 순회하며:
     - `frame.masterOriginId === undefined` (일반 고유 프레임 또는 Detached 프레임) → **무변경 그대로 유지**.
     - `frame.masterOriginId !== undefined`이고 `masterRootById.get(frame.masterOriginId)`가 존재함 → **`mergeFrameLayoutFromMaster(frame, masterOriginFrame)`** 결과로 교체!
     - `frame.masterOriginId !== undefined`이지만 마스터에서 원본이 삭제되어 `masterRootById`에 없음 → **콘텐츠 유실 방지를 위해 삭제하지 않고 로컬 상태 그대로 유지**.
  4. **`overriddenMasterFrameIds` 정합성 정리**:
     - 로컬에서 삭제했던 마스터 프레임(`overriddenMasterFrameIds`에는 있으나 `page.children`에 해당 `masterOriginId`가 없는 ID)은 `overriddenMasterFrameIds`에서 제거하여 최신 마스터 프레임이 다시 투영되도록 복원한다. (살아있는 Override 프레임의 `masterOriginId`만 `overriddenMasterFrameIds`에 남긴다.)
  5. `options?.syncPageGeometry !== false`이면 대상 마스터 슬롯의 `width`, `height`, `padding*`, `bleed*`, `columns`, `gap`도 해당 페이지에 재적용한다.

* **`mergeFrameLayoutFromMaster(local: FrameData, master: FrameData): FrameData` 상세 필드 규칙**:
  - **마스터(`master`)에서 덮어쓰는 기하·스타일 필드**:
    `position`, `left`, `top`, `width`, `height`, `rotation`, `zIndex`, `role`, `priority`, `visible`, `crossPage`, `primaryFlow`, `paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft`, `borderTopWidth`, `borderRightWidth`, `borderBottomWidth`, `borderLeftWidth`, `borderStyle`, `borderColor`, `backgroundColor`, `backgroundOpacity`.
    *(주의: 마스터에 `undefined`인 옵셔널 키 — 예: `rotation`, `borderColor`, `backgroundColor`, `crossPage` — 는 로컬에서도 `delete`하여 마스터에서 제거한 테두리/회전이 로컬에 잔류하지 않게 한다.)*
  - **로컬(`local`)에서 보존하는 식별·연결 필드**:
    `id`, `masterOriginId`, `lockupId`, `contentUid`, `groupMember`, `lock`.
  - **`children` 병합 규칙**:
    - **둘 다 `text-frame`일 때**:
      - 로컬 보존: `id` (**`DocumentData.stories[].textFrameIds` 스레드 체인이 절대 끊어지지 않음!**), `content`, `paragraphs`, `isThreadtextFrame`.
      - 마스터 재적용: `column`, `gap`, `textStyle`, `paragraphStyle`, `styleName`, `verticalAlign`, `textWrapMode`, `textWrapOffset`.
    - **둘 다 `image`일 때**:
      - 로컬에 실제 이미지(`typeof localImg.url === 'string' && localImg.url.length > 0`)가 있으면 로컬의 `id`, `url`, `dpi`, `originalWidth`, `originalHeight`, `x`, `y`, `width`, `height`, `objectFit` 보존 + 마스터의 `textWrapMode`, `textWrapOffset` 재적용.
      - 로컬 `url`이 비어 있으면 마스터 이미지를 새 `id`로 복사.
    - **둘 다 `table`일 때**:
      - 로컬의 `id`, `children`(행·셀 텍스트/스타일), `colWidths`, `borders` 보존.
    - **둘 다 중첩 `FrameData[]` 배열일 때 (`group-article`, `group-image` 등)**:
      - 마스터 자식 배열 `master.children` 순서대로 순회하며:
        - `local.children`에서 `c.masterOriginId === mChild.id`인 자식을 찾는다 (만약 구버전 데이터라 자식에 `masterOriginId`가 없으면 동일 `role !== 'none'` 또는 동일 인덱스의 미매칭 자식으로 폴백 매칭한 뒤 `masterOriginId: mChild.id`를 부여한다).
        - 매칭되면 재귀적으로 `mergeFrameLayoutFromMaster(matchedLocalChild, mChild)` 호출!
        - 매칭되는 로컬 자식이 없으면(마스터에 새로 추가된 자식 프레임) `cloneFrameForOverride(mChild, new Map())`로 복제하여 편입!
      - `local.children` 중 마스터에 매칭되지 않은 순수 로컬 추가 자식(`c.masterOriginId === undefined`)은 배열 끝에 그대로 보존한다.

### 14.5 신설: `setMasterFramePrimaryFlow` & `connectPrimaryTextFlow`

1. **`setMasterFramePrimaryFlow(doc: DocumentData, masterId: string, slotPageId: string, targetFrameId: string, flow: PrimaryFlowKind | null): DocumentData`**:
   - 대상 마스터의 `slotPageId` 슬롯 내 프레임 트리를 순회한다.
   - `flow !== null`이면 같은 슬롯 내 다른 모든 프레임에서 `f.primaryFlow === flow`인 필드를 제거(단일성 보장)하고, `targetFrameId` 프레임에 `primaryFlow: flow`를 설정하며 `delete target.allowMasterOverride` 처리한다.
   - `flow === null`이면 `targetFrameId` 프레임에서 `delete target.primaryFlow` 처리한다.
2. **`connectPrimaryTextFlow(doc: DocumentData, startPageId: string, options?: { autoAddPages?: boolean; maxAutoPages?: number }): { doc: DocumentData; storyId: string | null; addedPageIds: string[] }`**:
   - `startPageId`부터 문서 배열 순서대로 순회하면서 같은 마스터 계열(`primaryFlow === 'text'` 보유) 페이지들에서:
     - 이미 실체화된 `primaryFlow === 'text'` 프레임이 있으면 그 내부 `TextFrameData.id`를 수집하고,
     - 아직 투영 상태이면 `overrideMasterFrameOnPage`로 자동 실체화한 뒤 내부 `TextFrameData.id`를 수집한다.
   - 수집된 `textFrameIds`가 2개 이상이면 기존 `doc.stories` 중 첫 프레임이 속한 스토리를 확장하거나 새 `StoryData`(`id: genUUID()`, `textFrameIds`, `content`: 첫 프레임 콘텐츠 병합)를 생성하여 연결한다 (`options?.autoAddPages === true`이고 새 페이지 증설이 요청된 경우 `startPage`와 동일 `masterId`·기하를 가진 새 페이지를 최대 `maxAutoPages ?? 50`장 범위에서 추가 가능).

---

## 15. [🚀 신규 구현] Phase 9: `@publix/layout-editor` UI · 단축키 · 워크플로우 배선

### 15.1 마스터 편집 모드 UI (`isMasterEditing === true`)

1. **`PartialFrameStyle` & `layout-editor-utils.ts`**:
   - `FrameStyle` (`frame-style-dialog.tsx`)에 `allowMasterOverride?: boolean; primaryFlow?: 'text' | 'image' | null;` 추가 (`null`은 해제 표현용).
   - `computeSelectionFrameStyle` 및 `applyPopoverFrameStyle` (`layout-editor-utils.ts`)에 `allowMasterOverride`, `primaryFlow` 동기화 추가.
   - **주의 (`primaryFlow` 슬롯 단일성)**: 마스터 편집 모드에서 `primaryFlow`를 `'text'` 또는 `'image'`로 설정할 때 같은 슬롯(`LayoutPageElement`) 내 다른 프레임에 동일 `primaryFlow`가 설정되어 있으면 함께 `undefined`로 해제한다.
2. **`MasterRibbonGroup` & `EditorRibbon` (`packages/layout-editor/src/components/ribbon/master-ribbon-group.tsx`, `toolbar/editor-ribbon.tsx`)**:
   - `isMasterEditing === true`일 때 `EditorRibbon`에 **`마스터` 전용 탭**이 동적으로 추가되고 자동 선택된다(편집 종료 시 `home` 탭으로 복귀).
   - `MasterRibbonGroup` 구성:
     - `마스터 페이지` 그룹: `마스터 옵션` (`MasterPageDialog`), **`페이지 규격`** (`PageSpecDialog`), `새 마스터`, `마스터 복제`, `편집 종료`
     - `마스터 레이어` 그룹: `바탕` (`underlay`), `전면` (`overlay`), **`해제 허용`** 토글 버튼 (`LockOpen` / `Lock` 아이콘, `active={!frameDisabled && allowOverride}`, `primaryFlow !== undefined`이면 비활성화하여 해제 불가 안내)
     - `기본 흐름` 그룹: **`기본 텍스트`** 토글 버튼 (`selectedFrameContentType === 'text-frame'`일 때 활성), **`기본 이미지`** 토글 버튼 (`selectedFrameContentType === 'image'`일 때 활성)
     - `동적 변수` 그룹: `쪽번호` (`#`), `전체 쪽수` (`##`), `섹션명` (`§`)
3. **`useEditorContextMenu` (`packages/layout-editor/src/hooks/use-editor-context-menu.ts`) & `FrameStyleDialog`**:
   - 마스터 편집 모드 프레임 우클릭 메뉴의 `마스터 레이어` 아래에:
     - 체크 항목: `일반 페이지에서 잠금 해제 허용` (`checked: target.allowMasterOverride !== false`)
     - (`contentType === 'text-frame'`일 때) 체크 항목: `기본 텍스트 프레임(Primary Text)으로 지정`
     - (`contentType === 'image'`일 때) 체크 항목: `기본 이미지 프레임(Primary Image)으로 지정`
   - `FrameStyleDialog`에도 `isMasterEditing === true`일 때 `잠금 해제 허용` 및 `기본 흐름 프레임`(`없음` / `기본 텍스트` / `기본 이미지`) Select를 노출한다.

### 15.2 일반 문서 편집 모드 UI (`isMasterEditing === false`)

1. **`PagePane` (`packages/layout-editor/src/components/pane/page-pane.tsx`)**:
   - `PagePaneProps`에 콜백 추가:
     - `onOverrideAllMasterFrames?: (pageIds: string[]) => void;`
     - `onReapplyMasterLayout?: (pageIds: string[]) => void;`
     - `pageHasOverridableMasterMap?: ReadonlyMap<string, boolean>;` (해당 페이지에 `allowMasterOverride !== false`인 미해제 투영 프레임이 1개 이상 있는지 여부)
   - 일반 페이지 셀 우클릭 메뉴(`contextMenuItems`)의 마스터 섹션 구성:
     - `마스터 해제 ([없음])`
     - `마스터 적용: {prefix}-{name}` ...
     - *(구분선)*
     - `모든 마스터 항목 잠금 해제` (`shortcut: ['Ctrl', 'Alt', 'Shift', 'L']`, 대상 선택 페이지들 또는 우클릭 페이지에 해제 가능 항목이 있을 때 노출/활성)
     - `내용 유지한 채 마스터 레이아웃 재적용` (`pageOverriddenMap?.get(pageId)`일 때 노출)
     - `마스터 로컬 수정 초기화` (`pageOverriddenMap?.get(pageId)`일 때 노출)
2. **캔버스 우클릭 메뉴 (`useEditorContextMenu`)**:
   - Options에 추가:
     - `onDetachMasterFrame?: (pageId: string, targetIdOrOriginId: string) => void;`
     - `onReapplyMasterLayout?: (pageIds: string[]) => void;`
   - **투영 프레임 우클릭 시 (`masterOverrideRef.current !== null`)**:
     - `allowMasterOverride === false`이면:
       `[{ type: 'item', label: '마스터에서 고정된 항목 (잠금 해제 불가)', disabled: true }]` 표시.
     - `allowMasterOverride !== false`이면:
       1. `마스터 항목 잠금 해제 (Override)` → `onOverrideMasterFrame(pageId, rootMasterOriginId)`
       2. `마스터에서 즉시 분리 (Detach)` → `onDetachMasterFrame(pageId, rootMasterOriginId)`
   - **이미 Override된 일반 프레임 우클릭 시 (`target.data.masterOriginId !== undefined`)**:
     - 메뉴 하단(`프레임 속성` 위 또는 아래)에 마스터 연결 섹션 추가:
       1. `내용 유지한 채 마스터 레이아웃 재적용` (소속 페이지 ID 기준 호출)
       2. `마스터에서 분리 (Detach from Master)` → `onDetachMasterFrame(pageId, target.id)`
3. **프레임 트리 패널 (`frame-tree-model.ts`, `frame-tree-row.tsx`, `frame-tree-pane.tsx`)**:
   - `FrameTreeNode`에 `allowMasterOverride?: boolean`, `primaryFlow?: 'text' | 'image'`, `isMasterOverridden?: boolean`(`frameData.masterOriginId !== undefined && kind === 'frame'`) 추가.
   - `master-inherited` 행:
     - `node.primaryFlow === 'text'` → 배지 `"{prefix}-기본텍스트"`, `'image'` → `"{prefix}-기본이미지"`.
     - `node.allowMasterOverride === false`이면 잠금 해제 버튼을 숨기고 고정 잠금 아이콘(`title="마스터에서 잠금 해제 금지됨"`)을 표시한다.
   - 일반 `frame` 행 중 `node.isMasterOverridden === true`인 행에는 `"{prefix}-오버라이드"` 보조 배지와 분리(`onDetachMasterFrame`) 액션을 지원한다.
4. **단축키 (`packages/layout-editor/src/hooks/use-editor-keyboard.ts`)**:
   - `UseEditorKeyboardOptions`에 `onOverrideAllMasterFrames?: () => void;` 추가.
   - `(e.ctrlKey || e.metaKey) && e.altKey && e.shiftKey && e.key.toLowerCase() === 'l'` (입력 필드 포커스 아닐 때):
     `e.preventDefault(); onOverrideAllMasterFrames?.();`
5. **`LayoutEditor` (`packages/layout-editor/src/components/layout-editor.tsx`) 통합 배선**:
   - **`setMasterAutoOverrideHandler` 등록**:
     - `editManager.setMasterAutoOverrideHandler(({ pageId, rootMasterOriginId, targetMasterOriginId }) => { ... })`:
       1. `editingContextRef.current.kind === 'master'`이면 `return null`.
       2. `current = readMergedDocumentData(element)`에서 `slotPos`를 구하고 `res = overrideMasterFrameOnPage(current, pageId, rootMasterOriginId, slotPos)` 실행 (`!res`이면 `return null`).
       3. `applyProgressiveRendering(element, res.doc); element.data = res.doc;`로 DOM을 즉시 동기 재구축하고 `documentDataRef.current = res.doc; setDocumentData(res.doc);` 갱신 (이 시점에는 `pushSnapshot`을 호출하지 않음 — 직후 `PlaceGunController`의 `notifyTextChange` / 이미지 변경 이벤트 또는 `placeGunAfter` 리스너에서 최종 상태 1회만 스냅샷 기록!).
       4. `targetCreatedId = res.originToCreatedIdMap.get(targetMasterOriginId) ?? res.createdFrameId`로 `element.querySelector('#' + CSS.escape(targetCreatedId))`를 찾아 `LayoutFrameElement`로 반환!
   - **`placeGunAfter` 스냅샷 보장**:
     - `PlaceGunController`로 이미지 주입 시에는 `textChange` 이벤트가 발생하지 않으므로, `editManager.addEventListener('placeGunAfter', (e) => { if (e.placeGunAfterDetail?.placed) { syncPageDataFromElement(); pushSnapshot(); } })`가(기존 리스너 확인 후 중복 없이) 이미지·텍스트 모두 단일 스냅샷으로 확정되도록 연결한다.
   - **`masterPrimaryActivateRequest` 리스너 등록**:
     - 이벤트 수신 시 `overrideMasterFrameOnPage`로 `rootMasterOriginId` 실체화 → `commitDocument(res.doc)` → `targetCreatedId` 프레임 조회:
       - `detail.kind === 'text'`이면 `setToolbarMode('text-edit')` 후 `requestAnimationFrame`에서 해당 프레임 내부 `x-layout-text-frame`에 `manager.focusTextFrame(tf)` 및 `controller.getOffsetFromPoint(detail.clientX, detail.clientY)` 커서 세팅!
       - `detail.kind === 'image'`이면 `requestAnimationFrame`에서 `manager.selectLayoutExclusive(targetCreatedId)` 실행!

---

## 16. [🚀 신규 구현] Phase 10: `packages/dto` 및 에이전트 명령(`editor-commands.ts`) 확장

### 16.1 수정: `packages/dto/src/agent/layout-op.schema.ts`

1. 신규 Zod 스키마 4종(`master.overrideAll`, `master.detach`, `master.reapplyLayout`, `master.connectPrimaryTextFlow`) 추가 및 `LayoutOpSchema` 유니온·`layoutOpTargetIds`·타입 export·`tool-catalog.ts`에 편입:
   ```ts
   /** Override all allowed master frames on one or more pages. */
   export const MasterOverrideAllOpSchema = z.object({
     op: z.literal("master.overrideAll"),
     pageIds: z.array(z.string().min(1)).min(1),
   });

   /** Detach a master frame (overridden frame id or projected masterOriginId) from its parent master. */
   export const MasterDetachOpSchema = z.object({
     op: z.literal("master.detach"),
     pageId: z.string().min(1),
     targetId: z.string().min(1),
   });

   /** Reapply master layout/styles to overridden frames while preserving their local content and threads. */
   export const MasterReapplyLayoutOpSchema = z.object({
     op: z.literal("master.reapplyLayout"),
     pageIds: z.array(z.string().min(1)).min(1),
     syncPageGeometry: z.boolean().optional(),
   });
   ```
   - `layoutOpTargetIds(op)`에 추가:
     - `case "master.overrideAll": case "master.reapplyLayout": return [...op.pageIds];`
     - `case "master.detach": return [op.pageId];`
2. `FrameSetPropsOpSchema`에 선택적 마스터 속성 추가:
   ```ts
   allowMasterOverride: z.boolean().optional(),
   primaryFlow: z.enum(["text", "image"]).nullable().optional(),
   ```

### 16.2 수정: `packages/layout-editor/src/lib/editor-commands.ts`

1. `master.overrideAll`, `master.detach`, `master.reapplyLayout`의 preflight(`simulatedMasterDoc` 갱신 포함) 및 실행 분기 추가:
   - `master.override` preflight에서도 대상 마스터 프레임이 `allowMasterOverride === false`이면 `OP_NOT_ALLOWED` (`"Master frame disallows override: ..."`) 반환!
   - `master.detach`: `detachMasterFrameOnPage`가 `null`이면 `OP_INVALID` (또는 `allowMasterOverride === false`이면 `OP_NOT_ALLOWED`).
   - `master.reapplyLayout`: 대상 `pageIds` 존재 검증 후 `reapplyMasterPreservingContent` 실행 (`warnings`에 클라이언트 히스토리 롤백 안내 기록).
2. **`placeGun.place`의 투영 마스터 프레임 자동 Override 지원**:
   - `op.targetFrameId`로 찾은 `frame`이 `data-master-projected="true"`일 때:
     - `data-master-allow-override === "false"`(조상 포함)이면 `OP_NOT_ALLOWED` 반환.
     - 허용되면 preflight에서 `planPlaceGunItem` 대신 `ignoreProjectedLock` 호환성 검사를 수행하고, 실행 단계에서 `overrideMasterFrameOnPage`로 먼저 실체화한 뒤 매핑된 `LayoutFrameElement`에 `placeItem`을 실행하고 `createdIds`에 실체화된 프레임 ID를 기록한다.

---

## 17. [🚀 신규 구현] Wave 2 구현 완료 검증 게이트 (Definition of Done)

구현 에이전트는 모든 Phase 완료 후 아래 검증 명령을 실행하여 **단 1건의 타입 에러나 테스트 실패도 없음**을 확인해야 한다.

```bash
# 1. layout-element 타입체크 · 단위 테스트 · dist 빌드
pnpm --filter layout-element tsc --noEmit
pnpm --filter layout-element vitest run
pnpm --filter layout-element build

# 2. dto · layout-editor · pdf-gen 타입체크 및 단위 테스트
pnpm --filter @publix/dto tsc --noEmit
pnpm --filter @publix/layout-editor tsc --noEmit
pnpm --filter @publix/layout-editor vitest run
pnpm --filter pdf-gen tsc --noEmit
pnpm --filter pdf-gen vitest run

# 3. 호스트 불변식 grep 검증 (런타임 코드 매칭 0건)
grep -rn "fetchApi\|fetchBlob\|fetch(" packages/layout-editor/src
grep -rn "PageInfo\|pageInfo\|mediaUid" packages/layout-editor/src
```

### 필수 작성 단위/통합 테스트 목록

1. **`packages/layout-element/src/engine/__tests__/master-page.test.ts` (추가)**:
   - **Byte-Identity 회귀**: `allowMasterOverride: true` → 생략, `primaryFlow: undefined` → 생략, `detachedMasterFrameIds: []` → 생략 검증.
   - **`primaryFlow` 슬롯 단일성 & `allowMasterOverride` 상충 정규화**: 한 마스터 슬롯에 2개의 `primaryFlow: 'text'` 입력 시 첫 번째만 유지되고, `primaryFlow: 'text'`와 `allowMasterOverride: false`가 동시에 주어지면 `allowMasterOverride`가 소거(`true`)되는지 검증.
   - **`detachedMasterFrameIds` 투영 억제**: `detachedMasterFrameIds: ['mf-1']`인 페이지에서 `mf-1`이 투영되지 않는지 검증.
2. **`packages/layout-element/src/edit/master-edit.test.ts` (추가)**:
   - `PlaceGunController`: `data-master-projected="true"` 프레임에 호환되지 않는 아이템 클릭 시 `_requestMasterAutoOverride`가 호출되지 않음(오동작 잠금 해제 방지), 호환 아이템 클릭 시 자동 Override 후 콘텐츠가 주입됨, `data-master-allow-override="false"` 프레임에서는 거부됨 검증.
   - 빈 페이지 영역에 `text`/`image` Place Gun 클릭 시 해당 페이지의 Primary Text / Primary Image 프레임이 자동 선택·Override되어 주입되는지 검증.
3. **`packages/layout-editor/src/components/page/master-edit-ops.test.ts` (추가)**:
   - **`allowMasterOverride: false` 차단**: `overrideMasterFrameOnPage`, `overrideAllMasterFramesOnPage`, `detachMasterFrameOnPage` 모두 `allowMasterOverride: false` 항목을 건너뛰거나 `null`을 반환하는지 검증.
   - **`overrideAllMasterFramesOnPage`**: 고정 머리글(`allowMasterOverride: false`)은 투영 상태로 남고 제목·본문 자리표시자만 일괄 실체화되는지 검증.
   - **`detachMasterFrameOnPage` + `removeMasterLocalOverrides` 상호작용**: 프레임 A를 Detach하고 프레임 B를 Override한 뒤 `removeMasterLocalOverrides`를 실행하면, B만 초기화(재투영)되고 A는 삭제되지 않으며 마스터의 A 원본도 중복 투영되지 않는지 검증.
   - **`reapplyMasterPreservingContent` (핵심)**:
     - 단일 텍스트 프레임 및 `group-article`(`title` + `body`)을 Override하여 기사 텍스트·`contentUid`·`groupMember`·스레드(`StoryData.textFrameIds`)를 채운 뒤, 마스터에서 프레임 좌표/크기/배경색/단 수를 변경하고 `reapplyMasterPreservingContent`를 호출했을 때 **기사 텍스트·문단 스타일·스레드 ID·`contentUid`는 100% 그대로 유지되면서 새 좌표/크기/배경색/단 수가 정확히 반영**되는지 검증!
   - **`setMasterFramePrimaryFlow` & `connectPrimaryTextFlow`**: 슬롯 내 Primary 단일성 전환 및 다중 페이지 Primary Text Frame 자동 스레드 체인 생성 검증.
4. **`packages/layout-editor/src/lib/editor-commands.test.ts` (추가)**:
   - `master.overrideAll`, `master.detach`, `master.reapplyLayout` 연속 배치 및 `allowMasterOverride: false`에 대한 `OP_NOT_ALLOWED` 거부 검증.

---

## 18. [🚀 신규 구현] Wave 2 사용자 기능 · 단축키 · 시나리오별 조작 가이드

### 18.1 추가 단축키 및 메뉴 요약

| 조작 / 단축키 | 위치 | 동작 |
| --- | --- | --- |
| **`Ctrl + Alt + Shift + L`** (macOS: `Cmd + Option + Shift + L`) | 캔버스 / 페이지 패널 | 선택한 페이지의 **허용된 모든 마스터 항목 일괄 잠금 해제 (`Override All`)** |
| **일반 페이지 우클릭 → `내용 유지한 채 마스터 레이아웃 재적용`** | 페이지 패널 / 캔버스 | 로컬 텍스트·이미지·스레드는 보존하고 마스터의 최신 위치·크기·스타일만 재동기화 |
| **프레임 우클릭 → `마스터에서 분리 (Detach)`** | 캔버스 / 프레임 트리 | 마스터와의 연결을 완전히 끊어 로컬 수정 초기화/재적용 영향이 없는 독립 프레임으로 전환 |
| **투영 프레임(또는 빈 페이지) 위 `Place Gun` 클릭** | 일반 페이지 캔버스 | `allowMasterOverride !== false`인 마스터 프레임(또는 Primary 프레임)을 자동 잠금 해제하며 즉시 기사/이미지 주입 |
| **기본 텍스트 프레임 클릭(텍스트 모드) / 더블클릭(선택 모드)** | 일반 페이지 캔버스 | `Ctrl+Shift+Click` 없이 즉시 잠금 해제 후 클릭 위치에 텍스트 커서 진입 |

### 18.2 대표 실무 워크플로우 시나리오

#### 시나리오 G: 고정 요소(쪽번호) 보호 + 기사 자리표시자 일괄 잠금 해제 (`allowMasterOverride` & `Override All`)
1. 마스터 편집 모드에서 하단 쪽번호·머리글 프레임을 선택하고 리본(또는 우클릭 메뉴)에서 **`잠금해제 허용`을 해제(`false`)**합니다.
2. 같은 마스터에 제목·본문·사진 자리표시자 프레임을 배치합니다(기본값: 잠금 해제 허용).
3. 일반 페이지에서 **`Ctrl + Alt + Shift + L`**(또는 페이지 우클릭 → **`모든 마스터 항목 잠금 해제`**)을 실행하면, 쪽번호·머리글은 안전하게 마스터 잠금 상태로 유지되고 **제목·본문·사진 프레임만 한 번에 편집 가능 상태로 풀립니다.**

#### 시나리오 H: Place Gun으로 마스터 레이아웃에 기사/이미지 바로 붓기
1. 마스터 페이지에 `group-article` 프레임(내부에 `title`, `body` 프레임 포함) 또는 이미지 프레임을 미리 구성해 둡니다.
2. 일반 페이지로 돌아와 기사/이미지 패널에서 항목을 선택해 **Place Gun**을 든 상태로 마스터 투영 프레임 위를 그대로 클릭합니다.
3. 별도의 잠금 해제 조작 없이 해당 마스터 그룹이 자동으로 Override 실체화되면서 제목과 본문(또는 이미지)이 즉시 채워지며, `Ctrl + Z` 한 번으로 주입과 잠금 해제를 동시에 되돌릴 수 있습니다.

#### 시나리오 I: 기사를 다 채운 뒤 마스터 디자인이 바뀌었을 때 (`내용 유지한 채 마스터 레이아웃 재적용`)
1. 10개 페이지에 기사와 이미지를 모두 채워 넣은 뒤, 마스터 페이지에서 제목 박스 높이와 본문 단 간격·테두리 색상을 수정합니다.
2. 아직 Override되지 않은 페이지들은 즉시 바뀌며, 이미 기사가 채워진 페이지들은 페이지 패널에서 다중 선택한 뒤 우클릭 → **`내용 유지한 채 마스터 레이아웃 재적용`**을 클릭합니다.
3. 채워 넣은 기사 본문·제목·스레드 연결·이미지는 그대로 유지된 채 바뀐 박스 크기·위치·단 설정·테두리만 깔끔하게 업데이트됩니다.
4. 반대로 특정 페이지의 프레임 하나만 완전히 독자적인 레이아웃으로 바꿨다면, 그 프레임을 우클릭 → **`마스터에서 분리 (Detach)`**해 두어 이후 레이아웃 재적용이나 초기화에서도 절대 영향받지 않게 보호합니다.

#### 시나리오 J: 기본 텍스트 프레임(`Primary Text Frame`) & 기본 이미지 프레임(`Primary Image Frame`) 활용
1. 마스터 편집 모드에서 본문 텍스트 프레임을 선택해 **`마스터` 리본 탭(`기본 흐름` 그룹)**의 **`기본 텍스트`**를 켜고, 대표 사진 프레임에는 **`기본 이미지`**를 켭니다.
2. 일반 페이지에서는 `Ctrl+Shift+Click` 없이 텍스트 도구로 본문 영역을 그냥 클릭(또는 선택 도구로 더블클릭)하기만 해도 즉시 잠금이 풀리며 타이핑을 시작할 수 있습니다.
3. 또한 Place Gun에 기사나 이미지를 장전한 채 페이지의 빈 여백 어디나 클릭해도 해당 페이지의 비어 있는 기본 텍스트/이미지 프레임이 자동으로 선택·해제되어 콘텐츠를 받아들입니다.

---

## 19. 세션 후속 고도화 및 요구사항 검증 내역 (2026-11-25)

> **목적:** `layout-editor` 최근 UI/다이얼로그 리팩터링(`c4e3225e`, `27ed5858`, `64bb6fe2`, `84b00361`) 반영 및 마스터 편집 사용성·가시성·규격 정합성 고도화 내역을 상세 기록한다.

### 19.1 세션 변경 내역 상세

1. **최근 커밋 기반 설계 문서 최신화 (§6.4, §6.5, §6.6, §9, §10.2, §15.1, §18.2)**
   - **`PagePane` 3단 재구성**: 상단 `[마스터]` / 중앙 `포커스 추적 + 페이지` / 하단 `문서 규격` 버튼 구조로 반영.
   - **다이얼로그 분리 정리**: `DocumentSpecDialog`(문서 용지·여백·도련 + `펼침`/`출력` + 단 + 텍스트 스타일), `PageSpecDialog`(용지·여백·도련 전용), `MasterPageDialog`(속성·기준 마스터·면 구성·단·텍스트 스타일), `PageAddDialog`(용지·여백·도련 계승, `적용할 마스터`·`면번호`·`섹션명`).
   - **마스터 전용 리본 탭**: `MasterRibbonGroup` + `EditorRibbon`의 동적 `마스터` 탭(`마스터 페이지` · `마스터 레이어` · `기본 흐름` · `동적 변수`) 기준으로 정리.

2. **마스터 편집 캔버스 왼쪽 정렬(`pageStart: 'left'`) 및 출력 모드(`pages`/`spreads`) 유지**
   - `packages/layout-element/src/engine/master-ops.ts`:
     - `buildMasterEditViewData`가 문서의 `pageStart`/`spreadPages` 설정과 무관하게 **`pageStart: 'left'`**, **`spreadPages: Math.max(1, master.pages.length)`**로 투영하도록 수정해, `pageStart: 'right'` 양면 문서에서도 2면 마스터가 `[왼면 | 오른면]` 한 줄로 배치되게 함(InDesign Parent 편집과 동일).
     - `docRest.outputMode`(`'pages'` | `'spreads'`)는 그대로 유지되어 `document.element.ts`의 `pairGutterMm` 및 `page.element.ts`의 `_displayBleed()`가 마스터 편집 중에도 동일하게 동작함(`pages` 모드는 bleed > 0일 때 면 간 거터 및 4면 bleed 표시, `spreads` 모드는 내부 접힘 변 bleed 0 클램프).
     - `mergeMasterCanvasData`에서 투영 뷰의 `spreadPages`/`pageStart`를 원본 `fullDoc`으로 역복사하던 경로를 제거해 원본 문서 설정을 100% 보존.

3. **마스터 편집 중 일반 페이지 패널·포커스 추적 비활성화 및 마스터 슬롯 포커스 분리**
   - `packages/layout-editor/src/hooks/use-page-focus.ts`: `disabled?: boolean` 옵션 추가. 마스터 편집 중(`editingContext.kind === 'master'`)에는 `disabled: true`를 전달해 일반 페이지 포커스 자동 추적을 정지.
   - `packages/layout-editor/src/components/pane/page-pane.tsx`: `editingMasterId !== null`일 때 `포커스 추적` 셀렉트와 `페이지` 섹션(`+`/`-` 버튼, 페이지 셀 클릭·더블클릭·드래그·우클릭·마스터 드롭·활성/선택 하이라이트·자동 스크롤)을 모두 비활성화(`disabled`, `opacity-50`, `pointer-events-none`).
   - `packages/layout-editor/src/components/layout-editor.tsx`:
     - 별도 상태 `masterActivePageId`를 신설하여 마스터 편집 중 선택/커서 이동·클릭·스크롤에 따른 현재 마스터 슬롯(`왼면` / `오른면`) 포커스를 독립 추적.
     - `effectiveActivePageId = editingContext.kind === 'master' ? masterActivePageId : activePageId`를 도입해 `getActivePageElement`와 `FrameTreePane`에 연동.
     - 상단 마스터 편집 배너에 2면 마스터일 때 `(왼면)` / `(오른면)` 표시, `PagePane` `[마스터]` 섹션에 `editingMasterActivePageId`로 포커스된 슬롯 셀 강조(`data-focused="true"`).

4. **`페이지 설정` (`PageSettingDialog`) 및 `페이지 규격` (`PageSpecDialog`) 마스터 편집 지원 · 좌/우 대칭 여백 보장**
   - `packages/layout-editor/src/components/dialog/page-setting-dialog.tsx`: `targetLabel` prop을 추가하고 `<DialogTitle>`에 `페이지 설정 — {targetLabel}` 표시(마스터 편집 시 `마스터 {prefix}-{name} (왼면/오른면)`).
   - `packages/layout-editor/src/components/ribbon/master-ribbon-group.tsx` & `toolbar/editor-ribbon.tsx`: `마스터` 리본 탭(`마스터 페이지` 그룹)에 **`페이지 규격`** 버튼(`onEditMasterSpec`) 추가.
   - `packages/layout-editor/src/components/dialog/page-spec-dialog.tsx`:
     - `<DialogTitle>`에도 `페이지 규격 설정 — {targetLabel}` 형식으로 일반면(`1면, 2면`) 및 마스터 슬롯(`마스터 A-양면 (왼면)`) 대상을 명시.
     - `applyToAllLabel` / `defaultApplyToAll` 체크박스 추가: 마스터 편집 리본에서 열면 포커스된 슬롯만 기본 수정(`defaultApplyToAll: false`, 체크 시 양면 일괄 적용)하여 양면 마스터의 **좌/우 서로 다른 제본 여백·도련**을 설정 가능.
     - `MasterPageDialog`(`마스터 옵션`) 수정 저장 시에도 기존 슬롯별 `width`/`height`/`padding*`/`bleed*`가 덮어쓰이지 않도록 보존하고, `syncConnectedPages` 시 `resolvePageSlotPosMap`으로 슬롯 위치에 맞춰 연결 페이지에 반영하도록 보완.
   - `packages/layout-editor/src/components/pane/page-pane.tsx`: 마스터 셀 우클릭 메뉴는 좌/우 슬롯이 불분명하므로 `마스터 옵션...` 및 `페이지 규격 설정...` 항목을 제외.

5. **`PageSpecDialog` 순수 기하 미리보기 전환**
   - `packages/layout-editor/src/components/dialog/page-spec-dialog.tsx`: 기존 `PageAddPreview` 재사용으로 인해 편집하지 않는 단 수(`단 N개`), 단 너비(`총 사용 mm`), 샘플 텍스트가 바뀌어 보이던 문제를 제거하고, **용지 크기·여백(편집 영역)·도련(Bleed)** 만을 렌더링하는 `PageSpecPreview`로 교체.

6. **편집 영역 여백(Margin) 점선 가이드 추가 (`layout-element`)**
   - `packages/layout-element/src/constants/defaults.ts` & `src/components/layout/page.element.ts`:
     - **색상 선택 근거**: Adobe InDesign이 여백(Margins) 가이드에 마젠타(Magenta) 계열을 사용하는 표준 관례에 따라, 현재 `publix`의 도련(`#e11d48` 로즈/레드)·마스터 투영 프레임(`#6366f1` 인디고)·빈 프레임(`#aaaaaa` 그레이)·줄 그리드(`#dddddd`)와 겹치지 않는 **`MARGIN_GUIDE_BORDER = '1px dashed #d946ef'`**을 채택.
     - `_renderMarginGuide()`로 `paddingTop/Right/Bottom/Left` 안쪽 경계에 `[data-margin-guide]` 점선 가이드를 렌더링하며, `visibleGuide === false`(안내선 끄기) 또는 4면 여백이 모두 `0`이면 즉시 제거됨.

   - **3면·4면 이상 다면 마스터 지원 및 슬롯 표기 일반화 (InDesign Multi-page Parent 방식)**
     - `packages/layout-element/src/engine/master-ops.ts`: `CreateMasterPageSpec.pageCount` 및 `UpdateMasterPagePatch.pageCount`를 `1 | 2`에서 임의의 양의 정수 `number`로 확장하고, `updateMasterPage`가 2→3면 확장 및 3→2면 축소를 일반 처리하도록 개선.
     - `packages/layout-editor/src/components/dialog/master-page-dialog.tsx` & `layout-editor.tsx`: `면 구성` 셀렉트를 `단면 (1면)` / `2면` / `3면` / `4면`(및 임의 면 수)으로 확장하고, 새 마스터 생성 시 문서의 현재 `spreadPages`를 초기 기본값으로 계승.
     - **슬롯 라벨 일반화 (`formatMasterSlotSuffix`)**: 상단 마스터 편집 배너·`PageSettingDialog`·`PageSpecDialog` 제목에서 2면 마스터는 `(왼면)`/`(오른면)`으로, 3면 이상 마스터는 `(1면)`/`(2면)`/`(3면)`/`(4면)`… 형태로 표기.

### 19.2 요구사항별 구현 검증 매트릭스

| 요구사항 | 구현 위치 | 검증 방법 및 결과 |
| --- | --- | --- |
| 마스터 편집 중 `포커스 추적`/`페이지` 비활성화 및 연동 차단 | `use-page-focus.ts`(`disabled`), `page-pane.tsx`(`isMasterEditing`) | `page-pane.test.tsx` 단위 테스트 통과 |
| 마스터 편집 영역 `pageStart` 무관 왼쪽부터 배치 | `master-ops.ts` (`buildMasterEditViewData`, `mergeMasterCanvasData`) | `master-page.test.ts` 단위 테스트 통과 (`layout-element` `dist/` 재빌드 완료) |
| 마스터 편집 중 포커스 슬롯 식별·시각화 | `layout-editor.tsx` (`masterActivePageId`), `page-pane.tsx` (`editingMasterActivePageId`) | `page-pane.test.tsx` (`data-focused="true"`) + `tsc --noEmit` 통과 |
| `페이지 설정`으로 포커스 마스터 슬롯 설정 | `layout-editor.tsx` (`handlePageSettingOpen`/`Confirm`), `page-setting-dialog.tsx` (`targetLabel`) | `tsc --noEmit` 및 `PageSettingDialog` 바인딩 검증 |
| 마스터 `페이지 규격` 창구 제공 및 좌/우 슬롯별 여백·도련 설정 | `master-ribbon-group.tsx`, `page-spec-dialog.tsx` (`applyToAllLabel`), `layout-editor.tsx` | `master-ribbon-group.test.tsx`, `page-add-dialog.test.tsx` 통과 |
| `PageSpecDialog` 미리보기에서 단/텍스트 제거(기하 전용) | `page-spec-dialog.tsx` (`PageSpecPreview`) | `page-add-dialog.test.tsx` (`총 사용` 미노출 / `편집 영역` 노출) 통과 |
| 마스터 출력 방식(`pages`/`spreads`) 반영 | `master-ops.ts` (`outputMode` 유지), `document.element.ts`, `page.element.ts` | `master-page.test.ts` (`pagesView.outputMode`/`spreadsView.outputMode`) 통과 |
| 편집 영역 여백 점선 가이드(`visibleGuide` 연동, 마젠타) | `defaults.ts` (`MARGIN_GUIDE_BORDER`), `page.element.ts` (`_renderMarginGuide`) | `page-add-dialog.test.tsx` (`[data-margin-guide]` 표시·숨김 JSDOM 테스트) 통과 |
| 페이지 패널 마스터 우클릭에서 옵션/규격 제외 | `page-pane.tsx` (`masterContextMenuItems`), `layout-editor.tsx` | `page-pane.test.tsx`, `tsc --noEmit` 통과 |
| `PageSpecDialog` 제목에 대상 면(일반 `N면` / 마스터 `왼면·오른면`·`N면`) 표기 | `page-spec-dialog.tsx` (`DialogTitle`), `layout-editor.tsx` (`formatMasterSlotSuffix`) | `page-add-dialog.test.tsx` 통과 |
| 3면·4면 이상 다면 마스터 지원 및 슬롯 표기 일반화 | `master-ops.ts`, `master-page-dialog.tsx`, `layout-editor.tsx` | `master-page.test.ts`, `master-page-dialog.test.tsx` 통과 |

### 19.3 미구현 설계 과제: 인디자인 표준 `안쪽/바깥쪽` 여백·도련 및 페이지 이동 시 대칭 동기화

> [!NOTE]
> 본 항목은 확정된 방향성 요약이며, 그린필드 에이전트가 즉시 구현에 착수할 수 있는 **상세 설계·구현 명세서**는 동일 경로의 [DTP_INDESIGN_MARGIN_BLEED_DESIGN.md](file:///home/kyiimn/Projects/publix/docs/DTP_INDESIGN_MARGIN_BLEED_DESIGN.md)에 별도 분리 작성되었다.

1. **현재 동작 및 한계**
   - 마스터 투영 프레임(`FrameData`)은 `PageData`에 저장되지 않고 매 레이아웃마다 `DocumentEngine`이 `resolvePageSlotPosMap`으로 현재 `slotPos`를 계산해 동적 투영하므로, 페이지 삽입·삭제·드래그 이동으로 `왼면 ↔ 오른면`이 바뀌면 투영 요소(쪽번호·머리글 등)는 **자동으로 새 슬롯에 맞춰 전환**된다.
   - 반면 `paddingLeft`·`paddingRight`·`bleedLeft`·`bleedRight`는 `PageData`가 **물리적 절대 방향(좌/우) 값 복사**로 보유하며, 다이얼로그 UI(`PageSpecForm`)도 `spreadPages`와 무관하게 항상 `좌측/우측`으로만 입력받는다. 이로 인해 페이지 추가·삭제·이동·면번호 수정·다중 페이지 규격 편집 시 좌/우 여백과 도련이 자동 대칭 반전되지 않는다.
2. **확정된 Adobe InDesign 표준 룰 (`publix` 기준)**
   - **선택적 전환 (`spreadPages` 기준)**:
     - `spreadPages === 1` (단면): **좌측 / 우측** 여백 및 도련 활성화
     - `spreadPages >= 2` (양면 이상): **안쪽(Inside) / 바깥쪽(Outside)** 여백 및 도련 활성화
     - 펼침 전환 시 값은 손실 없이 1:1 매핑된다 (`좌측 ↔ 안쪽`, `우측 ↔ 바깥쪽` — 1면이 오른면 기준인 인디자인 표준과 동일).
   - **제본선(Spine) 기준 대칭 판정 (3면 이상 포함)**:
     - 3면 이상 스프레드라도 중간 면 양쪽을 모두 `안쪽`으로 두지 않으며, 인디자인과 동일하게 각 면은 제본선 기준 **왼면(Verso: `우측=안쪽, 좌측=바깥쪽`)** 또는 **오른면(Recto: `좌측=안쪽, 우측=바깥쪽`)** 중 하나로 판정한다(`spreadPages === 2`이면 `pos 0 = 왼면, pos 1 = 오른면`; `spreadPages >= 3`이면 `pos < Math.floor(spreadPages / 2)` 기준). 예외가 필요한 3단 접지 등은 해당 슬롯/페이지만 개별 오버라이드한다.
   - **상속과 로컬 오버라이드 보호**:
     - `masterId`에 연결된 일반 페이지 중 개별 수정하지 않은 면은 셔플 시 새 슬롯의 마스터 기하를 상속하며, `PageSpecDialog`로 개별 수정한 면(`marginOverridden: true`)이나 마스터 미연결 면도 왼면↔오른면 이동 시 자신의 `(안쪽, 바깥쪽)` 여백·도련을 자동 대칭 반전한다.
3. **논의 과정에서 추가 도출된 인디자인 정합 항목**
   - **도련(Bleed) 동반 전환**, **`PageAddDialog` 착지 슬롯(`slotPos`) 기반 마스터 슬롯 승계**(`pages[0]` 고정 버그 해소), **다중 페이지 선택 `PageSpecDialog` 및 마스터 `모든 면에 동일 적용` 대칭 반영**, **`DocumentSpecDialog` `pageStart` 노출 및 기존 페이지·마스터 전환 동기화**, **1면 마스터의 양면 문서 대칭 투영**, **미리보기 제본선 맥락 표시**를 포함해 [DTP_INDESIGN_MARGIN_BLEED_DESIGN.md](file:///home/kyiimn/Projects/publix/docs/DTP_INDESIGN_MARGIN_BLEED_DESIGN.md)에 전 단계 구현 명세를 정의하였다.

### 19.4 세션 작업 검증 및 감사 결과

- **전체 검증 게이트 통과 (`layout-element` 재빌드 포함)**:
  - `layout-element`: `tsc --noEmit` 통과 · `vitest run` **9파일 128테스트 전부 통과** · `dist/` 빌드 갱신 완료
  - `@publix/layout-editor`: `tsc --noEmit` 통과 · `vitest run` **29파일 407테스트 전부 통과**
- **감사 항목 해소 완료**:
  1. `MasterPageDialog` 수정 저장 시 `syncConnectedPages`가 `collectDescendantMasterIds`를 사용해 **하위 상속 마스터(`basedOnMasterId`)를 쓰는 페이지까지** `resolvePageSlotPosMap` 슬롯 위치별로 연쇄 동기화하도록 보완.
  2. `page.element.ts` shadow DOM `<style>`에 `@media print { [data-margin-guide], [data-bleed-trim], [data-bleed-box] { display: none !important; } }` 규칙을 추가해 브라우저 인쇄 시에도 여백·도련 가이드가 출력되지 않도록 보장.
  3. `outputMode: 'pages'` vs `'spreads'`의 시각적 차이는 `document.element.ts`(`pairGutterMm`) 계약상 인접 변 `bleed > 0`일 때 거터·내부 bleed로 표시되며, `bleed === 0`인 문서에서는 일반 페이지와 동일하게 거터 `0`으로 동작함을 확인.
