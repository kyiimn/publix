# InDesign 호환 다중 목록 시퀀스(`listName`) 및 다음 스타일(`nextStyle`) 상세 설계서

> **작성일:** 2026-12-03  
> **선행 문서:** [BULLETS_AND_NUMBERING_DESIGN.md](./BULLETS_AND_NUMBERING_DESIGN.md)  
> **대상 범위:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `apps/pdf-gen`  
> **전제:** `packages/layout-element/`는 공유 핵심 엔진이므로 구현 착수 전 패키지 수정 승인을 받아야 한다(`AGENTS.md`).

---

## 1. 목적 및 제품 목표

이 문서는 InDesign 실무 사용자가 별도 교육 없이 `@publix/layout-editor`에 즉시 투입될 수 있도록, 기존 글머리 기호/번호 매기기 구현([BULLETS_AND_NUMBERING_DESIGN.md](./BULLETS_AND_NUMBERING_DESIGN.md)) 위에 다음 두 가지 핵심 InDesign 워크플로우를 엔드투엔드로 추가하기 위한 상세 설계 사양이다.

1. **명명된 목록 정의 (`Define Lists` / `listName`)**:
   - InDesign의 *Bulleted & Numbered Lists → Define Lists*에 대응한다.
   - `ListStyleConfig.listName`을 지정하면 **일반 문단·글머리 기호·다른 목록이 사이에 끼어도 번호가 리셋되지 않으며**, **문서 전체(페이지 경계 및 스레드되지 않은 별도 텍스트 프레임 포함)에서 동일 `listName`의 번호 시퀀스가 연속**된다. (예: 1페이지 `"그림 1."`, 3페이지 `"그림 2."`).
   - `listName`이 생략(`undefined`)된 기존 익명 목록 및 목록 미사용 문서는 **기존 동작·직렬화·PDF 출력과 100% byte-identical**하다.
2. **다음 스타일 자동 전환 (`Next Style` / `nextStyle`)**:
   - InDesign의 *Paragraph Style Options → Next Style*에 대응한다.
   - `NamedStyleDefinition.nextStyle`을 지정하면, 해당 문단 스타일이 적용된 단락의 **끝에서 Enter를 입력할 때** 새로 생성되는 다음 단락에 `nextStyle`이 자동 적용된다. (예: `"제목 1"` → Enter → `"본문"`, `"질문"` ↔ `"답변"` 교대 스타일).

---

## 2. 현재 코드베이스 실태 (As-Is)

| 계층 | 현재 파일 및 심볼 | 현재 동작 및 확장 지점 |
| :--- | :--- | :--- |
| **목록 설정 타입** | `packages/layout-element/src/types/style/paragraph-style.type.ts` (`ListStyleConfig`) | `type`, `bulletChar`, `level`, `hierarchical`, `format`, `startAt`, `indentMm`, `gapMm`, `markerAlign`, `markerStyle` 보유. `listName` 없음. |
| **명명 스타일 타입** | `packages/layout-element/src/types/style/named-style.type.ts` (`NamedStyleDefinition`) | `name`, `type`, `sort`, `basedOn`, `textStyle`, `paragraphStyle` 보유. `nextStyle` 없음. |
| **문서 루트 타입** | `packages/layout-element/src/types/layout/document.type.ts` (`DocumentData`, `normalizeDocumentData`) | `styles`, `colors`, `masters`, `lockups`, `stories` 보유. 목록 정의 레지스트리(`lists`) 없음. |
| **순수 번호 엔진** | `packages/layout-element/src/engine/list-numbering.ts` (`computeBlockListMarkers`) | 블록 `0..N-1` 선형 스캔 시 `ls === undefined \| 'none' \| 'bullet'`을 만나면 `counters.length = 0`으로 리셋. 외부 초기 시드(`initialNamedStates`) 입력 없음. |
| **프레임 엔진** | `packages/layout-element/src/engine/text-frame-engine.ts` (`_getResolvedListMarkers`, `_computeLayoutInputHash`, `_computePrefixHash`) | 단독 프레임 또는 단일 `StoryData` 범위 내에서만 `computeBlockListMarkers` 호출. |
| **문서 엔진** | `packages/layout-element/src/engine/document-engine.ts` (`layout()`, `relayoutThreads()`) | DOM(`document.element.ts`)과 PDF(`apps/pdf-gen/src/document-pdf/extract-post-data.ts`의 `adoptPageEngines` → `docEngine.layout()`) 모두가 단일 소스로 호출하는 문서 배치 오케스트레이터. |
| **Enter 스타일 복제** | `packages/layout-element/src/edit/run-map.ts` (`spliceParagraphBlocks`), `text-edit-controller.ts` (line 1271~1304) | Enter 시 `cleanParagraphBlockStyle(arr[startBlock])`로 이전 블록 스타일을 무조건 복제(`startAt`만 소거). 커서 위치(단락 끝 vs 중간) 및 `nextStyle` 미판별. |
| **명명 스타일 다이얼로그** | `packages/layout-editor/src/components/dialog/named-style-dialog.tsx` | `basedOn` 선택 UI, 이름 변경 시 `basedOn` 참조 연쇄 갱신, `namedStylesEqual` 보유. `nextStyle` UI/갱신/비교 없음. |
| **Preflight 규칙** | `packages/layout-editor/src/lib/preflight/rules/document-reference-rules.ts` (`refDanglingStyleRule`) | `basedOn` 누락 및 순환 상속 검사 보유. `nextStyle` 누락 검사 없음. |

---

## 3. 데이터 모델 및 정규화 계약 (To-Be)

### 3.1 `ListStyleConfig` 확장 (`packages/layout-element/src/types/style/paragraph-style.type.ts`)

`ListStyleConfig`에 다음 필드를 추가한다:
```ts
  /**
   * 명명된 목록 시퀀스 식별자 (`DocumentData.lists[].name` 또는 임의 문자열).
   * - 생략(`undefined`): 지역 익명 목록 — 일반 문단·`bullet`·다른 목록 개입 시 리셋되며
   *   현재 프레임/스토리 범위 내에서만 번호를 매긴다 (기존 동작 byte-identical).
   * - 지정: 동일 `listName`끼리 독립 카운터를 유지하여 일반 문단 개입 시에도 리셋되지 않으며,
   *   문서 전체(페이지·비스레드 프레임 경계 포함)에서 번호를 이어간다.
   */
  listName?: string;
```

### 3.2 `ListDefinition` 및 `DocumentData.lists` (`packages/layout-element/src/types/layout/document.type.ts`)

```ts
/**
 * 문서 레벨 명명 목록 정의 (InDesign Define Lists 대응).
 * `DocumentData.lists[]`에 저장된다.
 */
export type ListDefinition = {
  /** 목록 이름 (문서 내 유일 키, 공백 트림) */
  name: string;

  /**
   * 서로 다른 텍스트 프레임/스토리 간 번호 연속 여부.
   * 생략 시 `true` (문서 전체에서 번호 연속). `false`면 각 스토리/프레임마다 1부터 시작.
   */
  continueAcrossStories?: boolean;

  /**
   * 페이지 경계를 넘어 번호를 이어갈지 여부.
   * 생략 시 `true`. `false`면 새 페이지에 진입할 때 카운터를 리셋.
   */
  continueAcrossPages?: boolean;
};
```

`DocumentData`에 다음 필드를 추가한다:
```ts
  /**
   * 명명된 목록 정의 레지스트리 (InDesign Define Lists 대응).
   * omit-when-empty: 정의가 없으면 키를 방출하지 않는다 (기존 문서 byte-identity).
   */
  lists?: ListDefinition[];
```

**규칙 — 미등록 `listName` 폴백**:
`ListStyleConfig.listName`에 `"그림"`이 지정되었는데 `DocumentData.lists`에 `"그림"` 엔트리가 없더라도, 엔진은 기본 옵션(`continueAcrossStories: true`, `continueAcrossPages: true`)으로 정상 번호를 매긴다. `DocumentData.lists`는 옵션(`continueAcrossStories`/`continueAcrossPages`)과 편집기 UI 드롭다운의 단일 소스 역할을 한다.

### 3.3 `NamedStyleDefinition.nextStyle` (`packages/layout-element/src/types/style/named-style.type.ts`)

`NamedStyleDefinition`에 다음 필드를 추가한다:
```ts
  /**
   * 다음 단락 스타일 이름 (문단 스타일 전용, `type !== 'character'`).
   * 이 스타일이 적용된 단락의 끝에서 Enter를 입력하면 새로 생성되는 단락에
   * 이 이름의 스타일이 자동 적용된다. omit-when-undefined.
   *
   * 참고: `basedOn`과 달리 순환 참조(예: `질문` ↔ `답변`)가 유효한 실무 패턴이다.
   */
  nextStyle?: string;
```

### 3.4 정규화 및 동등 비교 계약

1. **`cleanListStyle` (`packages/layout-element/src/engine/style-resolver.ts`)**:
   - `ls.listName !== undefined`일 때 `const trimmed = ls.listName.trim();`
   - `trimmed.length > 0`이면 `cleaned.listName = trimmed;`, 빈 문자열이면 `delete cleaned.listName;`.
   - `areListStylesEqual`은 `cleanListStyle` 결과를 비교하므로 `listName: ""`과 `undefined`가 동등 처리된다.
2. **`normalizeDocumentData` (`packages/layout-element/src/types/layout/document.type.ts`)**:
   - `normalizeListDefinitions(raw: readonly ListDefinition[] | undefined): ListDefinition[] | undefined` 신규 작성:
     - `name.trim()`이 빈 항목 제거, 중복 `name`은 첫 등장만 유지(기존 `normalizeNamedStyles`와 동일 패턴).
     - `continueAcrossStories === true` 또는 `undefined`이면 생략 가능하지만 명시된 `boolean`은 유지(`definedFields` 규약).
     - 결과 배열 길이가 0이면 `undefined` 반환(`omit-when-empty`).
   - `normalizeNamedStyles`: `nextStyle`이 존재할 때 `trim()` 후 빈 문자열이면 키 제거(`type === 'character'`인 경우에도 `nextStyle` 제거).

---

## 4. 순수 번호 엔진 & 문서 전역 시퀀스 전파 설계 (`listName`)

### 4.1 `list-numbering.ts` 상태 모델 분리

기존 `computeBlockListMarkers(blockCount, getBlockListStyle)`는 하위호환으로 그대로 유지하고, 내부에서 상태 입출력이 가능한 순수 함수를 추가한다.

```ts
/** 특정 목록 시퀀스(익명 또는 명명)의 누적 카운터 상태 */
export type ListCounterState = {
  counters: number[];
  levelTypes: Exclude<ListMarkerType, "bullet" | "none">[];
  prevLevel: number;
};

export type ComputeBlockListMarkersResult = {
  markers: (ResolvedBlockListMarker | undefined)[];
  /** 이 프레임/스토리 종료 시점의 명명 목록별 최종 카운터 상태 (깊은 복사본) */
  finalNamedStates: Map<string, ListCounterState>;
};
```

**핵심 상태 전이 규칙 (`computeBlockListMarkersWithState`)**:
- 입력: `blockCount`, `getBlockListStyle`, `initialNamedStates?: ReadonlyMap<string, ListCounterState>`
- 내부 상태:
  - `anonState: ListCounterState | null = null` (익명 번호 목록용 — `listName` 미지정)
  - `namedStates: Map<string, ListCounterState>` (`initialNamedStates`의 각 엔트리를 깊은 복사하여 초기화)
- 각 `blockIndex = 0 .. blockCount - 1`에 대해:
  1. `!ls || ls.type === "none"`:
     - `anonState = null` (익명 목록만 리셋).
     - **`namedStates`는 절대 건드리지 않는다.**
     - `markers[i] = undefined`.
  2. `ls.type === "bullet"`:
     - `anonState = null` (익명 번호 목록만 리셋).
     - **`namedStates`는 건드리지 않는다.** (단, 글머리 기호에 `listName`이 함께 들어와도 글머리 기호는 카운터를 쓰지 않으므로 `namedStates`를 깨지 않고 마커 문자만 출력한다.)
     - `markers[i] = { text: bulletChar, config: ls, level: lv }`.
  3. `ls.type !== "bullet"` (번호 목록):
     - `const listKey = ls.listName?.trim() || undefined;`
     - **대상 상태 선택**:
       - `listKey === undefined` → `anonState` 사용 (없으면 새로 생성해 `0..lv`를 `1`로 초기화).
       - `listKey !== undefined` → `namedStates.get(listKey)` 사용 (없으면 새로 생성해 `namedStates.set(listKey, state)`).
     - **카운터 전이** (`advanceListCounterState(state, ls, lv)` 공용 헬퍼로 추출 — 익명/명명 완전 동일 로직):
       - `ls.startAt >= 1`: `counters[lv] = Math.floor(ls.startAt)`, `counters.length = lv + 1`, `0..lv-1` 미정의 상위 레벨은 `1`로 보충.
       - 최초 진입(`state` 신규 생성): `0..lv`를 `1`로 초기화.
       - `lv === prevLevel`: `counters[lv] += 1`.
       - `lv > prevLevel`: `(prevLevel + 1)..lv`를 `1`로 초기화.
       - `lv < prevLevel`: `counters[lv] += 1`, `counters.length = lv + 1`.
       - `prevLevel = lv`, `levelTypes[lv] = ls.type`.
     - **주의 (익명 vs 명명 교차)**: 명명 목록 블록(`listKey !== undefined`)을 처리할 때는 `anonState = null`로 리셋해야 익명 목록 사이에 명명 목록이 끼었을 때 익명 목록이 끊어진다.

### 4.2 `TextFrameEngine` 시드 주입 & 해시 무결성

`packages/layout-element/src/engine/text-frame-engine.ts`:

1. **신규 필드 및 메서드**:
   - `private _externalListSeeds: ReadonlyMap<string, ListCounterState> | null = null;`
   - `private _finalNamedListStates: Map<string, ListCounterState> = new Map();`
   - `public setExternalListSeeds(seeds: ReadonlyMap<string, ListCounterState> | null): boolean`:
     - 현재 프레임이 실제로 사용하는 `listName` 집합(`this._getUsedListNames()`)을 기준으로, 관련 시드만 정규화 비교한다.
     - 관련 시드가 기존 `_externalListSeeds`와 동일하면 `false` 반환 (재레이아웃 불필요!).
     - 다르면 `_externalListSeeds`를 갱신하고 `_invalidateListMarkerCaches()`, `this._dirty = true`를 설정해 `true` 반환.
   - `public getFinalNamedListStates(): ReadonlyMap<string, ListCounterState>`:
     - `_getResolvedListMarkers()`가 계산해 저장한 `_finalNamedListStates`를 반환.
   - `public getUsedListNames(): ReadonlySet<string>`:
     - 프레임 `effectiveParagraphStyle`, `_paragraphs[]`, `styleName`에 등장하는 모든 유효 `listName` 반환 (아무것도 없으면 빈 Set — O(1) 빠른 경로).
2. **해시 / 캐시 무결성 (Byte-Identity 필수)**:
   - `_computeLayoutInputHash()`와 `_computePrefixHash()`에:
     - `this._externalListSeeds`가 존재하고 프레임에 `usedListNames.size > 0`일 때만, 사용 중인 `listName`에 해당하는 시드만 직렬화해 `lseed:${JSON.stringify(...)}` 세그먼트를 **두 함수 모두에** 추가한다.
     - `listName`을 사용하지 않는 기존 프레임에는 단 한 바이트도 추가되지 않는다.
3. **스레드 프레임과의 관계**:
   - 스레드 체인 내 모든 `TextFrameEngine`은 전체 `StoryData`를 공유하므로, 스레드 체인 내에서는 **스레드 헤드(`ei === 0`)의 시드만** 전체 스레드에 동일하게 전달되면 모든 스레드 프레임의 `blockIndex` 계산이 100% 일치한다!

### 4.3 `DocumentEngine` 문서 전역 전파 (`_resolveDocumentListCounters`)

`packages/layout-element/src/engine/document-engine.ts`는 DOM(`LayoutDocumentElement`)과 Node/PDF(`extract-post-data.ts`의 `adoptPageEngines` → `docEngine.layout()`)의 **유일한 공통 진입점**이다.

1. **호출 지점**:
   - `DocumentEngine.layout()` 마지막(`this._layoutThreads()` 직후)에 `this._resolveDocumentListCounters()` 호출.
   - `DocumentEngine.relayoutThreads()` 완료 후에도 `this._resolveDocumentListCounters()` 호출 (편집 중 1페이지 스레드 프레임에서 번호가 바뀌면 2페이지 비스레드 프레임도 즉시 갱신).
2. **순회 순서 (결정론적 읽기 순서)**:
   - 페이지 인덱스 `pi = 0 .. this._pageEngines.length - 1` 순서로 순회.
   - 각 페이지 내에서 프레임 트리(`PageEngine`의 프레임 목록)를 깊이 우선으로 순회하며 `TextFrameEngine`을 수집. (숨김 프레임 `frame.visible === false`는 번호에서 제외 — 기존 `FRAME_VISIBLE` 정책과 일관).
   - **스레드 중복 방지**: 프레임이 스레드에 속해 있으면(`storyByFrameId.get(frameId)`):
     - 해당 `storyId`가 아직 처리되지 않았을 때만(= 스레드 헤드 등장 시점):
       1. `continueAcrossStories !== false`인 `listName` 시드만 추려 스레드 내 모든 `TextFrameEngine`에 `setExternalListSeeds(storySeed)` 호출.
       2. 시드가 변경된 프레임이 있으면 해당 `StoryEngine`을 재레이아웃(`relayoutThreads`).
       3. 스레드 테일(또는 마지막 비어있지 않은 스레드 프레임)의 `getFinalNamedListStates()`로 `accumulatedStates` 갱신.
     - 이미 처리된 스레드의 후속 프레임은 건너뜀.
   - **비스레드 단독 프레임**:
     1. 해당 프레임이 사용하는 `listName` 중 `continueAcrossStories !== false`인 시드만 추려 `setExternalListSeeds(frameSeed)` 호출.
     2. 반환값이 `true`(시드 변경됨)이면 해당 `TextFrameEngine.layout()` (또는 소속 `PageEngine` 부분 갱신) 실행.
     3. `frameEngine.getFinalNamedListStates()`를 `accumulatedStates`에 병합.
   - **페이지 경계 옵션 (`continueAcrossPages === false`)**:
     - 페이지 인덱스 `pi`가 바뀔 때 `continueAcrossPages === false`로 설정된 `listName`은 `accumulatedStates.delete(name)` 수행.
   - **빠른 경로 (Fast Path)**:
     - 문서 내 어떤 프레임/스토리/스타일에도 `listName`이 하나도 없으면(`!this._documentHasAnyNamedList()`), `_resolveDocumentListCounters()`는 **즉시 반환**하여 기존 문서의 레이아웃 성능을 0ms 영향으로 보존한다.

3. **단일 프레임 내 편집 시 전파 (`LayoutDocumentElement` / `EditManager`)**:
   - 일반 편집 중 `relayoutThreads()`를 타지 않는 비스레드 프레임에서 `listName` 목록을 편집한 경우에도 `DocumentEngine.resolveDocumentListCounters()`(public 노출)가 호출되어야 다른 페이지/프레임의 번호가 즉시 따라온다.
   - `EditManager._notifyTextChange()` 또는 `LayoutDocumentElement`의 `text-change` / `style-change` 커밋 훅에서 문서 엔진의 `resolveDocumentListCounters()`를 호출하도록 연결한다.

---

## 5. 다음 스타일 (`nextStyle`) 편집기 동작 설계

### 5.1 정확한 Enter 전환 규칙 (`run-map.ts` & `text-edit-controller.ts`)

InDesign 실무 규칙을 그대로 따른다:

1. **Enter 입력 시 3가지 분기** (`packages/layout-element/src/edit/text-edit-controller.ts` `case "Enter"`):
   - **분기 1 — 빈 목록 줄 탈출 (기존 유지)**:
     - `!activeSelection && curBlockRange.start === curBlockRange.end && curBlockLs !== undefined`
     - 동작: `_clearBlockListStyle(curBlockIdx)` (목록 해제, `nextStyle` 미적용).
   - **분기 2 — 단락 끝에서 Enter (`nextStyle` 전환 조건)**:
     - 조건:
       1. 선택 영역이 없거나(`!activeSelection`), 선택 끝이 현재 블록 끝(`replaceEnd === curBlockRange.end`)이고,
       2. 현재 블록에 텍스트가 1자 이상 있거나 일반 단락이며(`curBlockRange.end > curBlockRange.start` 또는 목록이 아닌 빈 단락),
       3. 현재 블록의 유효 `styleName`이 존재하고(블록 `styleName` 또는 프레임 기본 `styleName`),
       4. `model.data.styles`에서 해당 `NamedStyleDefinition`을 찾았을 때 `nextStyle`이 정의되어 있으며,
       5. `nextStyle !== currentStyleName`이고, `model.data.styles`에 `type !== 'character'`인 유효한 문단 스타일로 존재할 때.
     - 동작:
       - `spliceParagraphBlocks(model.paragraphs, plainBefore, replaceStart, deleteLen, "\n", { nextStyleName })` 호출.
       - 새 블록(`startBlock + 1`)은 `{ styleName: nextStyleName }`로 생성된다 (이전 블록의 로컬 `paragraphStyle` / `textStyle` 오버라이드는 복제하지 않음 — 새 단락 스타일을 깨끗하게 적용하기 위함).
       - **단일 프레임(1블록 → 2블록) 승격 주의**: 현재 블록이 프레임 수준 `model.data.styleName`(예: `"제목 1"`)을 상속받고 있었고 `model.paragraphs`가 `undefined`였던 상태에서 Enter를 치면, `arr[0]`에는 프레임 수준과 동일하므로 `{}`(또는 `styleName` 유지)로 두고 `arr[1]`에는 `{ styleName: nextStyleName }`를 명시해야 1번 블록이 `"제목 1"`을 유지하면서 2번 블록만 `"본문"`으로 전환된다!
   - **분기 3 — 단락 시작 또는 중간에서 Enter (`replaceEnd < curBlockRange.end`)**:
     - 단락 분할이므로 `nextStyleName`을 넘기지 않고 기존 `cleanParagraphBlockStyle(arr[startBlock])` 복제(`startAt` 소거 포함)를 유지한다.

2. **`spliceParagraphBlocks` 확장 (`packages/layout-element/src/edit/run-map.ts`)**:
   - 시그니처에 선택적 인자 `options?: { nextStyleName?: string }` 추가.
   - `insertedNewlines > 0`이고 `options?.nextStyleName`이 주어지면:
     - 첫 번째 새 블록(또는 마지막 새 블록; 단일 Enter는 `insertedNewlines === 1`)은 `{ styleName: options.nextStyleName }`로 생성한다.
     - `options?.nextStyleName`이 `undefined`이면 기존 로직(`template` 복제 + `startAt` 소거)과 100% 동일.

3. **인라인 대기 스타일(Pending Style) 및 Undo/Redo**:
   - `nextStyle`로 전환된 직후 `this._emitStyleChange()`를 호출하여 리본/패널의 현재 스타일 표시가 즉시 `"제목 1"` → `"본문"`으로 갱신되도록 한다.
   - `model.textContent` 변경과 `_syncParagraphsOnSplice`가 같은 Enter 이벤트 핸들러 안에서 실행되므로, 기존 Undo/Redo 스냅샷과 단일 스텝으로 묶여 `Ctrl+Z` 시 텍스트 줄바꿈과 `styleName` 전환이 동시에 원복된다.

### 5.2 다중 블록 일괄 체인 적용 (`Apply Style then Next Style`)

기존에 입력된 여러 단락에 InDesign의 *"Apply [스타일] then Next Style"*과 동일하게 `nextStyle` 체인을 일괄 적용한다.
- **`EditManager.applyStyleNameThenNext(name: string): boolean`**:
  - 텍스트 편집 중(`_focusedController` 활성)이면 `_applyParagraphStyleNameThenNext(name)`에 위임하여 선택 범위(`startBlock..endBlock`, 단일 커서면 해당 블록)에 적용한다.
  - 프레임 선택 모드에서는 선택된 텍스트 프레임의 전체 블록(`0..totalBlocks-1`)에 적용한다.
- **체인 전이 규칙**:
  - `currName = name`으로 시작해 블록마다 `{ styleName: currName }`을 기록(기존 로컬 오버라이드 정리)하고, `currName = findParagraphStyle(currName)?.nextStyle ?? currName`으로 다음 블록 스타일을 전이한다. (`질문 ↔ 답변` 상호 순환 및 말단 스타일 유지 모두 자동 처리.)
- **리본 UI 연동 (`TextStyleRibbonGroup`)**:
  - 문단 스타일 옵션 메뉴(`paragraph-style-actions-trigger`)에 **`다음 스타일과 함께 적용`** 항목(`apply-style-then-next-item`)을 노출하고, 현재 스타일에 `nextStyle`이 정의된 경우 활성화하여 `onApplyStyleThenNext(styleName)`을 호출한다.

---

## 6. `@publix/layout-editor` UI, Preflight, `@publix/dto` 연동

### 6.1 `NamedStyleDialog` (`packages/layout-editor/src/components/dialog/named-style-dialog.tsx`)
- 문단 스타일 탭(`activeTab === 'paragraph'`)에서 `기반 스타일(basedOn)` Select 아래에 **`다음 스타일(nextStyle)` Select**를 배치한다.
  - 옵션: `[동일 스타일 유지]`(`NO_NEXT_STYLE = '__same__'`) + `sameTypeStyles` 목록 (자기 자신도 선택 가능하나 `undefined`와 동일 의미).
  - **`basedOn`과 달리 순환 제한(`wouldCreateBasedOnCycle`)을 걸지 않는다** (`질문` ↔ `답변` 상호 참조 허용).
- `loadDraftFromStyle`: `draftNextStyle` 상태 로드.
- `handleApplyStyle`: `nextDef`에 `...(draftNextStyle !== undefined && { nextStyle: draftNextStyle })` 반영.
- 스타일 이름 변경(`renamed`) 또는 스타일 삭제(`handleDelete`) 시:
  - 이름 변경: `s.nextStyle`이 `selectedName`과 같으면 새 이름 `trimmed`로 연쇄 갱신.
  - 삭제: 삭제된 스타일을 `nextStyle`로 가리키던 스타일들의 `nextStyle`을 `undefined`로 정리.
- `namedStylesEqual`: `x.nextStyle !== y.nextStyle` 비교 추가 (dirty 감지 누락 방지).

### 6.2 `ListStyleEditor` & 목록 정의 관리 (`packages/layout-editor`)
1. `packages/layout-editor/src/components/text-style/text-style-panel.tsx` (`ListStyleEditor`):
   - `features.lists === true`일 때 `listName` 선택/입력 컨트롤 추가:
     - `DocumentData.lists`에서 목록 이름을 가져오는 드롭다운 + 새 목록 이름 직접 입력(또는 `[지역 목록(이어쓰기 안 함)]` = `undefined`).
2. 목록 정의 관리 UI (`DefineListsDialog` 또는 `ListStyleEditor` 내 `"목록 관리..."` 모달):
   - `DocumentData.lists` CRUD (목록 이름 추가/삭제/이름변경, `continueAcrossStories`, `continueAcrossPages` 체크박스).
   - `LayoutEditor`에서 `lists` 변경 시 `DocumentData.lists`를 갱신하고 `documentElement.data` / `updateListDefinitions`로 엔진에 반영.

### 6.3 Preflight (`packages/layout-editor/src/lib/preflight/rules/document-reference-rules.ts`)
- `refDanglingStyleRule`에 다음 검사 추가:
  - `style.type !== 'character' && style.nextStyle`: `paragraphStyleNames.has(style.nextStyle)`가 거짓이면 `ref-dangling-style:nextStyle:doc:${style.name}` 이슈 방출. (순환 검사는 의도적으로 하지 않음.)
  - `listName`은 미등록 시에도 기본 연속 규칙으로 동작하므로 에러가 아님(필요 시 별도 정보성 체크 제외).

### 6.4 `@publix/dto` (`packages/dto/src/agent/tool-catalog.ts`)
- `layout.text.style` 및 `layout.styles.list` 설명에 `listStyle.listName` 및 `NamedStyleDefinition.nextStyle` 스펙을 문서화한다.

---

## 7. 구현 단계 및 검증 계획 (Acceptance Contract)

구현은 아래 3단계 순서로 진행하며, 각 단계마다 명시된 테스트 파일이 신규 작성·통과되어야 완료로 인정한다.

### Phase 1: 스키마 · 순수 번호 엔진 · 문서 전역 시퀀스 (`listName`)
- **수정**:
  - `packages/layout-element/src/types/style/paragraph-style.type.ts` (`ListStyleConfig.listName`)
  - `packages/layout-element/src/types/layout/document.type.ts` (`ListDefinition`, `DocumentData.lists`, `normalizeDocumentData`)
  - `packages/layout-element/src/engine/style-resolver.ts` (`cleanListStyle` 내 `listName` 정규화)
  - `packages/layout-element/src/engine/list-numbering.ts` (`ListCounterState`, `computeBlockListMarkersWithState`, `advanceListCounterState`)
  - `packages/layout-element/src/engine/text-frame-engine.ts` (`setExternalListSeeds`, `getFinalNamedListStates`, `getUsedListNames`, 해시 `lseed:` 동기화)
  - `packages/layout-element/src/engine/document-engine.ts` (`_resolveDocumentListCounters` 및 `layout()`/`relayoutThreads()` 통합)
- **테스트 (`packages/layout-element/src/engine/list-define-lists.test.ts` 신규)**:
  - 동일 `listName`이 일반 문단·`bullet`·다른 `listName` 개입 시에도 카운터를 유지하며 독립 증가(`그림 1.` → 일반 문단 → `표 1.` → `그림 2.`)하는지 검증
  - `DocumentEngine.layout()`에서 1페이지 단독 프레임(`그림 1.`) → 2페이지 단독 프레임(`그림 2.`) → 3페이지 스레드 프레임(`그림 3.`, `그림 4.`)으로 페이지·프레임 경계를 넘어 번호가 연속되는지 검증
  - `continueAcrossStories: false`, `continueAcrossPages: false` 리셋 동작 검증
  - 앞 프레임 번호 추가/삭제 후 `resolveDocumentListCounters()` 호출 시 뒤 페이지 프레임 `TextLineData.listMarker.text` 및 해시가 즉시 갱신되는지 검증
  - `listName` 미사용 문서의 직렬화/해시/레이아웃 byte-identity 검증
- **PDF 패리티 테스트 (`apps/pdf-gen/src/document-pdf/list-define-lists.test.ts` 신규)**:
  - 1페이지 비스레드 프레임(`그림 1.`)과 2페이지 비스레드 프레임(`그림 2.`)이 PDF 출력 스트림에서도 `그림 1.` / `그림 2.`로 연속 출력되는지 검증

### Phase 2: 다음 스타일 (`NamedStyleDefinition.nextStyle`) 엔진 & 편집기
- **수정**:
  - `packages/layout-element/src/types/style/named-style.type.ts` (`nextStyle`)
  - `packages/layout-element/src/types/layout/document.type.ts` (`normalizeNamedStyles` 내 `nextStyle` 정규화)
  - `packages/layout-element/src/edit/run-map.ts` (`spliceParagraphBlocks` `nextStyleName` 지원)
  - `packages/layout-element/src/edit/text-edit-controller.ts` (단락 끝 Enter 시 `nextStyle` 판별·전환, 프레임 기본 `styleName` 승격 케이스 처리, 스타일 변경 알림)
- **테스트 (`packages/layout-element/src/edit/text-edit-next-style.test.ts` 신규)**:
  - `"제목 1"`(`nextStyle: "본문"`) 단락 끝에서 Enter 시 2번째 블록이 `"본문"`으로 전환되고 로컬 오버라이드가 복제되지 않음을 검증
  - `"제목 1"` 단락 중간 또는 시작에서 Enter 시 `"제목 1"`이 유지됨을 검증
  - `"질문"` ↔ `"답변"` 상호 순환 `nextStyle` 연속 Enter 전환 검증
  - 프레임 수준 `styleName: "제목 1"`에서 Enter 시 1번 블록은 `"제목 1"` 유지, 2번 블록만 `"본문"`으로 전환됨을 검증
  - 빈 목록 줄 Enter 탈출이 `nextStyle`보다 우선함을 검증
  - `Ctrl+Z` Undo / `Ctrl+Shift+Z` Redo 시 텍스트와 `styleName`이 단일 스텝으로 함께 원복됨을 검증

### Phase 3: `@publix/layout-editor` UI · Preflight · `@publix/dto`
- **수정**:
  - `packages/layout-editor/src/components/dialog/named-style-dialog.tsx` (`nextStyle` Select, 이름 변경 연쇄 갱신, 삭제 정리, `namedStylesEqual`)
  - `packages/layout-editor/src/components/text-style/text-style-panel.tsx` (`ListStyleEditor` 내 `listName` 선택/입력 및 `lists` 관리 연결)
  - `packages/layout-editor/src/components/dialog/define-lists-dialog.tsx` (신규 — `DocumentData.lists` 관리 다이얼로그)
  - `packages/layout-editor/src/components/layout-editor.tsx` (`lists` 상태 및 커밋 연결)
  - `packages/layout-editor/src/lib/preflight/rules/document-reference-rules.ts` (`refDanglingStyleRule` 내 `nextStyle` 누락 검사)
  - `packages/dto/src/agent/tool-catalog.ts` (`listName`, `nextStyle` 문서화)
- **테스트**:
  - `packages/layout-editor/src/components/dialog/named-style-next-style.test.tsx` (신규): `NamedStyleDialog`에서 `nextStyle` 설정·순환 허용·이름 변경 시 연쇄 갱신·삭제 시 정리 검증
  - `packages/layout-editor/src/components/text-style/text-style-list-name.test.tsx` (신규): `ListStyleEditor` 및 `DefineListsDialog` 연동, `Preflight` 깨진 `nextStyle` 참조 검출 검증
