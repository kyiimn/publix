# 색인(Index) 패널 완성 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-15 (Asia/Seoul)
> **대상 기능:** 색인(Index) 패널·마커·상호참조·정렬·생성 옵션의 Adobe InDesign 표준 정합 완성
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `apps/pdf-gen`(직·간접)
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §5 · [`LONG_DOCUMENT_AND_NOTE_EDITING_INTEGRATED_IMPLEMENTATION_AND_VERIFICATION_REPORT.md`](./LONG_DOCUMENT_AND_NOTE_EDITING_INTEGRATED_IMPLEMENTATION_AND_VERIFICATION_REPORT.md) · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md)
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign 색인 패널 표준**을 최우선 기준으로 따른다. 구현 중 의문이 생기면 추측·축약하지 말고 InDesign 실제 동작을 기준으로 결정한다.
> **근거 자료:** Adobe 공식 문서(Index panel Reference/Topic 모드, New Page Reference 9종, Cross-Reference 6종, Generate Index 옵션, Sort Options 한글 2모드, 구분자 기본값)를 조사·대조하여 산출. 각 WU에 InDesign 근거를 명기한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

그린필드 구현 에이전트는 착수 전 아래 수칙을 **예외 없이** 준수한다.

### 0.1 품질·설계 수칙

1. **근사 구현(Approximation) 절대 금지**:
   - 정규식 문자열 치환으로 색인을 조립하거나, 페이지 범위 계산·한글 정렬·섹션 판정을 생략해 하드코딩으로 대체하지 않는다. 모든 조판·정렬·범위 수학은 순수 엔진에서 계산한다.
2. **덮어쓰기식 최소 수정(Patch-over / Workaround) 금지**:
   - 기존 코드의 구조적 한계를 우회하는 임시 플래그·예외 분기·하드코딩을 붙이지 않는다. 책임이 안 맞으면 기존 코드를 정직하게 리팩터링한 뒤 기능을 얹는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)** — 아래 목록에 있는 기존 함수를 재구현하지 말고 반드시 import 한다:
   - 페이지 유효 번호/섹션 해석: `resolvePageEffectiveNumbers`, `resolvePageEffectiveSections` (`packages/layout-element/src/engine/page-order.ts`)
   - 본문 순회: `buildStoryByFrameId`, `collectTextFramesInReadingOrder`(`includeHidden` 인자 있음), `splitInlineContentIntoBlocks`, `walkInlineContentWithBlockIndex`, `resolveStoryBlockPageIndex` (`document-walker.ts`)
   - 색인 정렬: `compareIndexTopics`, `compareIndexStrings`, `resolveIndexSectionHeading`, `KOREAN_INDEX_SECTIONS`, `ALPHA_INDEX_SECTIONS` (`index-collator.ts`)
   - 페이지 범위 병합: `mergePageRanges` (`index-engine.ts`)
   - 인라인 토큰: `INLINE_MARKER_SENTINEL` (`constants/defaults.ts`), `run-map.ts`의 원자 토큰 처리(이미 `indexMarkerIds` 통합됨)
   - EditManager 내부: `_commitDocumentMutation`, `_mapInlineItemsInDocument`, `_dropIndexMarkerTokensInDocument`, `_insertInlineTokenInDocument`, `_ensureStoryHasTextFrame` (`edit-manager.ts`)
   - 목차 생성 스토리 ID 발급 패턴: `generateOrUpdateToc`의 `story-toc-${fnv1aHex(...)}` 직렬 ID 발급 선례 (`toc-engine.ts`)
4. **리팩터링 수칙**: `text-frame-engine.ts`·`edit-manager.ts`에 거대 로직을 추가하지 않는다. 순수 계산·정렬·범위·섹션 로직은 `index-engine.ts`·`index-collator.ts`(또는 신규 순수 모듈)에 두고 클래스는 위임만 한다.
5. **엔진-우선 & DOM–Node(`apps/pdf-gen`) 100% 패리티**: 색인 스토리 생성·정렬·범위는 전부 `packages/layout-element/src/engine/`(DOM-free, `verify-engine-node.mjs` 준수)에서 계산한다. `apps/pdf-gen`은 동일 `PrintPostData`를 소비한다.

### 0.2 `RULES.md` 코드 규약

- **TypeScript**: `strict: true`, **`any` 전면 금지**(`unknown` + 타입 가드), 명시적 반환 타입, `!` 최소화.
- **`exactOptionalPropertyTypes`**: 옵셔널 필드에 `undefined`를 직접 대입하지 말고 조건부 스프레드 `{ ...(v !== undefined && { key: v }) }`를 사용한다.
- **선언 스타일**: `type-first`(`interface`는 확장 시에만), `arrow-first`(호이스팅 필요한 최상위 export 함수 제외), `createLogger('ContextName')` 사용(`console.log` 금지), 매직 넘버/문자열 상수화.
- **배럴(`index.ts`) 규약**: 디렉터리 내 모듈은 `index.ts`로만 집계. 일반 파일에서 타 모듈 심볼을 `export { X } from '...'`로 패스스루 재수출 금지(`RULES.md#barrels`).
- **직렬화 Byte-Identity(`omit-when-*`)**: 신규 필드는 비어 있거나 기본값이면 직렬화 키를 생략해 기존 CTS/DTP 문서의 JSON·렌더·PDF 출력이 **1바이트도 변하지 않게** 유지한다.
- **UI 소유권(`RULES.md#ui`, `#select`)**: shadcn/ui 프리미티브는 `packages/ui`(`@publix/ui`)에만 추가. `SelectValue`는 `items` prop 또는 children 함수로 라벨을 표시한다.
- **패키지 변경 승인**: `packages/layout-element/` 수정은 사용자 승인 후 착수. 각 WU 완료 시 대상 패키지 + 소비 패키지에서 `pnpm tsc --noEmit` + 관련 `pnpm vitest run` 0 에러 확인. (`git commit`은 사용자 명시 요청 시에만)

### 0.3 Undo/Redo · 오버랩 · PDF-Gen 불변식

1. **Undo/Redo 단일 스냅샷 배선**: 모든 영속 데이터(토픽·마커·옵션·상호참조)는 `DocumentData` 내부에 저장되어 `use-editor-history.ts`의 `pageDataEqual()`로 복원된다. 복합 작업(토픽 삭제 + 마커 일괄 삭제 + 상호참조 정리)은 **1회 `EditManager` 커밋 = 1 Undo 스냅샷**으로 원자 실행한다.
2. **오버랩 정합성**: 색인 스토리는 표준 `StoryData`(`role: 'index'`)를 사용하므로 기존 오버랩·스레딩·마스터 규칙을 그대로 따른다.

---

## 1. 현황 (2026-12-15 기준 확정 사실)

현재 구현된 색인 기반은 아래와 같다. 이 계획은 이를 **교체하지 않고 확장/정직 리팩터링**한다.

| 영역 | 파일 | 현황 |
|---|---|---|
| 데이터 모델 | `packages/layout-element/src/types/layout/index-entry.type.ts` | `IndexPageRangeType` 8종, `IndexCrossRefType` 4종, `IndexTopicData`(levels[4]·sortBy[4]·crossRefs), `IndexMarkerData`, `IndexGenerateOptions`(title/format/sectionHeading/styles/separators) |
| 문서 필드 | `types/layout/document.type.ts` | `indexTopics?`, `indexMarkers?`, `indexOptions?` (omit-when-empty/undefined) |
| 정렬 | `engine/index-collator.ts` | 초성(ㄱ..ㅎ)/A..Z/숫자/기호 섹션 + `ko-KR` 콜레이터(단일 모드) |
| 생성 엔진 | `engine/index-engine.ts` | `mergePageRanges`·`buildIndexStoryPayload`·`generateOrUpdateIndex`, 구분자 기본값 정확(공백 2칸/콤마+en space/en dash 등) |
| EditManager | `edit/edit-manager.ts` | `upsertIndexTopic`·`insertIndexMarker`·`updateIndexMarker`·`deleteIndexMarker`·`deleteIndexMarkersForTopic`·`generateIndex`·`upsertIndexTopicAndInsertMarker` |
| 패널 UI | `packages/layout-editor/src/components/pane/index-pane.tsx` | 단일 평면 리스트 + 마커 삭제 버튼 |
| 다이얼로그 | `dialog/index-reference-dialog.tsx`·`index-generate-dialog.tsx` | 참조(4레벨·sortBy1·8범위형), 생성(제목·형식·섹션 헤딩) |
| 패널 등록 | `panel/panel-registry.ts` | `{ key: 'index', label: '색인' }` |
| 피처 게이트 | `features/features.ts` | `index?: boolean` (NEWSPAPER=false, DTP/DEFAULT=true) |
| 에이전트 op | `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` | `index.addMarker`·`index.generate`·`index.removeMarker` |

**핵심 확인 사실:**
- 구분자 기본값은 **이미 InDesign과 일치**한다(구 설계 문서 주석 `기본 ', '`는 오류이고 코드가 올바름 — 수정 불요).
- 미사용 토픽은 `buildIndexStoryPayload`의 `activeTopics` 필터로 이미 생성에서 제외된다(참조/상호참조 없는 토픽 제외 — InDesign 표준 준수).
- 상호참조는 토픽 레지스트리(`IndexTopicData.crossRefs`)에 연결되며 본문 마커를 만들지 않는다(InDesign 표준 준수).
- `numberStyleOverride`는 문자 스타일 이름(string)으로 저장되어 InDesign의 "문자 스타일 강조" 의미와 일치한다.

---

## 2. 갭 매트릭스 (InDesign 표준 대비)

조사로 확정한 InDesign 색인 패널 스펙과 현재 구현의 차이. 각 항목은 아래 Phase의 WU로 해소한다.

| # | InDesign 표준 | 현재 | WU |
|---|---|---|---|
| G1 | 페이지 범위 9종(To End of Section 포함) | 8종(누락) | WU-0.1 |
| G2 | 상호참조 6종(See/See also/See herein/See also herein/**See [also]** 자동/**Custom**) | 4종(누락 2) | WU-0.2 |
| G3 | 한글 정렬 2모드(Korean Consonant / Consonant Plus Vowel 섹션·정렬) | 단일(초성 ㄱ..ㅎ 섹션 + ko-KR) | WU-0.3 |
| G4 | Generate Index: Replace Existing / Include Entries on Hidden Layers / 스타일 드롭다운 | title/format/section만 | WU-0.4, 1.1~1.3 |
| G5 | 패널 Reference/Topic 2모드 | 단일 리스트 | WU-2.1 |
| G6 | Find 필드 / Go to Selected Marker / Update Preview(마커 상태 코드) | 없음 | WU-2.2~2.4 |
| G7 | Topic Options(공유 토픽 편집)·Page Reference Options(개별 참조 편집)·상호참조 편집 | upsert만, UI 없음 | WU-3.1, 4.4 |
| G8 | Remove/Show Unused Topics · Import Topics · Capitalize · Sort Options | 없음 | WU-3.2~3.5 |
| G9 | Number Style Override UI · Add All · 고유명사 성 뒤집기 | 미노출/미구현 | WU-4.1~4.3 |

> **범위 밖(명시적 제외):** InDesign의 "Include Book Documents"는 InDesign Book(복수 문서 병합) 개념에 의존한다. 본 엔진은 단일 `DocumentData` 모델이므로 이 계획에서는 **미지원으로 명시**하고 op/UI에 추가하지 않는다. 추후 Book 개념 도입 시 별도 계획으로 다룬다.

---

## Phase 0 — 데이터 모델 정규화 (선행 필수)

> 목표: 이후 모든 Phase가 의존하는 타입·정렬·범위·상호참조 기반을 정직하게 확장한다. 각 WU는 독립 테스트로 고정한다.

### WU-0.1: 페이지 범위 `toEndOfSection` 추가

- **InDesign 근거:** New Page Reference의 Type에 "To End Of Section"(현재 섹션 끝까지)이 존재한다.
- **파일:**
  - [MODIFY] `packages/layout-element/src/types/layout/index-entry.type.ts` — `IndexPageRangeType` 유니언에 `"toEndOfSection"` 추가.
  - [MODIFY] `packages/layout-element/src/engine/index-engine.ts` — `computeMarkerEndPage`에 분기 추가.
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` — `IndexAddMarkerObjectSchema`의 `pageRangeType` enum에 `"toEndOfSection"` 추가.
  - [MODIFY] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx` — `PAGE_RANGE_TYPES`에 `{ value: 'toEndOfSection', label: '섹션 끝까지' }` 추가.
- **구현 상세 (정확 알고리즘):**
  1. `collectAllMarkerRefs`에서 `const effectiveSections = resolvePageEffectiveSections(pages.map((p, i) => ({ id: p.id ?? `page-${i}`, ...(p.sectionName !== undefined && { sectionName: p.sectionName }) })));`를 계산한다. (`page-order.ts`의 기존 함수 재사용 — 새 섹션 해석 구현 금지)
  2. `computeMarkerEndPage`의 파라미터에 `effectiveSections: readonly string[]`을 추가하고, `case "toEndOfSection":` 분기를 추가한다:
     ```ts
     case "toEndOfSection": {
       const startSection = effectiveSections[startPageIdx] ?? "";
       let endPage = startPageIdx;
       for (let p = startPageIdx; p <= lastPageIdx; p++) {
         if ((effectiveSections[p] ?? "") === startSection) endPage = p;
         else break;
       }
       return endPage;
     }
     ```
  3. `computeMarkerEndPage` 호출부 2곳(스토리 경로·비스토리 경로)에 `effectiveSections`를 전달한다.
  4. `refineIndexAddMarker`에는 `toEndOfSection`용 추가 검증이 필요 없다(추가 파라미터 없음).
- **검증:** `packages/layout-element/src/engine/index-engine.test.ts`에 다음 케이스 추가:
  - `sectionName`이 있는 페이지 배열에서 마커 `toEndOfSection`의 `endPageIdx`가 **같은 섹션의 마지막 페이지 인덱스**와 일치.
  - 섹션 경계를 넘지 않음(다음 섹션 첫 페이지는 미포함).
  - `sectionName` 미지정 페이지 구간은 빈 문자열 `''`로 상속됨(`resolvePageEffectiveSections` 재사용 확인).

### WU-0.2: 상호참조 `seeAlsoAuto`·`custom` 추가

- **InDesign 근거:** Cross-reference Type은 See/See also/See herein/See also herein에 더해 **See [also]**(생성 시점 자동 해석 — 페이지 번호·하위 항목 있으면 "See also", 없으면 "See")와 **Custom Cross Reference**(사용자 정의 문구)를 제공한다.
- **파일:**
  - [MODIFY] `packages/layout-element/src/types/layout/index-entry.type.ts`
  - [MODIFY] `packages/layout-element/src/engine/index-engine.ts`
- **타입 변경 (정확 코드):**
  ```ts
  export type IndexCrossRefType =
    | "see" | "seeAlso" | "seeHerein" | "seeAlsoHerein"
    | "seeAlsoAuto" | "custom";

  export type IndexTopicCrossRef = {
    type: IndexCrossRefType;
    targetTopicId: string;
    /** type === 'custom'일 때 사용자 정의 문구. omit-when-undefined */
    label?: string;
  };
  ```
- **구현 상세 (정직 리팩터링):**
  1. 기존 `CROSS_REF_LABELS: Record<IndexCrossRefType, string>`는 정적 맵으로 `seeAlsoAuto`·`custom`을 표현할 수 없으므로, 생성 시점 해석 함수로 교체한다:
     ```ts
     const CROSS_REF_LABELS: Record<IndexCrossRefType, string> = {
       see: "참고: ",
       seeAlso: "함께 보기: ",
       seeHerein: "이 항목 참고: ",
       seeAlsoHerein: "이 항목 함께 보기: ",
       seeAlsoAuto: "참고: ", // 기본값; 아래 해석으로 덮어씀
       custom: "",          // label에서 취함
     };

     const resolveCrossRefLabel = (
       cr: IndexTopicCrossRef,
       hasPageRefs: boolean,
     ): string => {
       if (cr.type === "custom") return cr.label ?? "";
       if (cr.type === "seeAlsoAuto") return hasPageRefs ? "함께 보기: " : "참고: ";
       return CROSS_REF_LABELS[cr.type];
     };
     ```
  2. `buildTopicRuns`에서 `hasPageRefs`를 계산해 전달한다: `const hasPageRefs = formattedPages.length > 0;` (`suppressPageNumber`가 아닌 실제 페이지 번호 출력이 있는지 기준 — InDesign의 "페이지 참조가 있으면 See also, 없으면 See" 규칙 준수).
  3. 기존 `const prefix = CROSS_REF_LABELS[cr.type];` 호출부를 `const prefix = resolveCrossRefLabel(cr, hasPageRefs);`로 교체한다.
- **검증:** `index-engine.test.ts`:
  - `seeAlsoAuto` + 페이지 참조 있음(`formattedPages.length > 0`) → "함께 보기: ".
  - `seeAlsoAuto` + 페이지 참조 없음(마커 없음 또는 `suppressPageNumber`만 있음) → "참고: ".
  - `custom` + `label: '직접 참조: '` → 생성 텍스트에 `label`이 그대로 포함.
  - 기존 4종 회귀 유지.

### WU-0.3: 한글 정렬 2모드 (`consonant` / `consonantPlusVowel`) — 문서 레벨

- **InDesign 근거:** Sort Options의 `Header Type`은 `Korean Consonant`(자음순: `ㄱ..ㅎ`) / `Korean Consonant Plus Vowel`(자음+모음순: `가, 거, 고...` 초성+중성 음절 섹션) 2모드를 제공하며, **패널 정렬·섹션 헤딩과 생성 색인에 공통으로** 반영된다. 따라서 생성 옵션이 아니라 문서 레벨 설정이다.
- **파일:**
  - [MODIFY] `packages/layout-element/src/types/layout/index-entry.type.ts` — `IndexKoreanSortMode` 타입 정의.
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts` — `DocumentData.indexSortMode` 추가.
  - [MODIFY] `packages/layout-element/src/engine/index-collator.ts` — 섹션 헤딩·정렬 비교에 모드 파라미터 추가.
  - [MODIFY] `packages/layout-element/src/engine/index-engine.ts` — 모드 전달.
- **타입 변경 (정확 코드):**
  ```ts
  // index-entry.type.ts
  export type IndexKoreanSortMode = "consonant" | "consonantPlusVowel";
  ```
  ```ts
  // document.type.ts — indexOptions 근처에 추가
  /** 색인 한글 정렬/섹션 모드(패널 + 생성 색인 공통). 기본 'consonant'(자음순 ㄱ..ㅎ). omit-when-default */
  indexSortMode?: IndexKoreanSortMode;
  ```
- **구현 상세:**
  1. `index-collator.ts`의 `resolveIndexSectionHeading(rawText, mode: IndexKoreanSortMode = "consonant")`에 모드 인자를 추가한다:
     - `mode === "consonant"`(기본값): 기존과 동일하게 초성 14자음(`ㄱ..ㅎ`)을 반환한다.
     - `mode === "consonantPlusVowel"`: 완성형 한글(`가..힣`)에서 종성(받침)을 제거한 **초성+중성 대표 음절**(`String.fromCharCode(0xac00 + Math.floor((code - 0xac00) / 28) * 28)`)을 반환한다(예: `"강남"` → `"가"`, `"고구려"` → `"고"`). 영문/숫자/기호 규칙은 동일.
  2. `compareIndexStrings(a, b, mode: IndexKoreanSortMode = "consonant")`는 두 모드 모두 `기호 < 숫자 < 한글 < A..Z` 대분류 순위를 유지한다(`getSectionRank`가 한글 대분류 순위를 유지하도록, `consonantPlusVowel`일 때는 초성 자음 기준 `getSectionRank`로 대분류 순위를 먼저 맞춘 뒤 `INDEX_COLLATOR.compare(a, b)`로 비교한다).
  3. `compareIndexTopics`에도 `mode`를 전파한다(`compareIndexTopics(a, b, mode)`).
  4. `buildIndexStoryPayload`의 `sortedTopics.sort`와 `topicsBySection`의 `resolveIndexSectionHeading` 호출부에 `const sortMode = doc.indexSortMode ?? "consonant";`를 전달한다. (`includeEmptySections === true`일 때는 `consonant`는 기존 `KOREAN_INDEX_SECTIONS`, `consonantPlusVowel`은 14자음 기본 음절 `["가","나",...,"하"]` 또는 등장 섹션 병합을 사용한다.)
  5. 기본값 `"consonant"`는 기존 `ㄱ..ㅎ` 초성 섹션 + `ko-KR` 콜레이터 동작과 동일하므로, **`indexSortMode` 미지정 기존 문서의 출력은 byte-identical**하다.
- **검증:** `index-collator.test.ts`(신규 또는 기존 확장):
  - `consonant` 모드에서 `"강남"`, `"고구려"`의 섹션 헤딩이 모두 `"ㄱ"`이고, `기호 < 숫자 < ㄱ..ㅎ < A..Z` 순으로 정렬.
  - `consonantPlusVowel` 모드에서 `"강남"` → `"가"`, `"고구려"` → `"고"`로 섹션이 분리되고 `기호 < 숫자 < 한글 < A..Z` 대분류 순서가 유지됨.
  - 모드 미지정 시 기본값 `"consonant"`와 기존 동작 일치(byte-identity 회귀).

### WU-0.4: `IndexGenerateOptions`에 `replaceExisting`·`includeHiddenEntries` 추가

- **InDesign 근거:** Generate Index의 "Replace Existing Index"(기존 갱신 여부), "Include Entries on Hidden Layers"(숨김 레이어 마커 포함) 옵션.
- **파일:**
  - [MODIFY] `packages/layout-element/src/types/layout/index-entry.type.ts`
  - [MODIFY] `packages/layout-element/src/engine/index-engine.ts`
- **타입 변경 (정확 코드):**
  ```ts
  export type IndexGenerateOptions = {
    // ... 기존 필드 유지
    /** 기존 색인 스토리를 제자리 갱신할지(false면 신규 스토리 생성). 기본 true. omit-when-default */
    replaceExisting?: boolean;
    /** 숨김 프레임(visible: false)의 마커 포함 여부. 기본 false. omit-when-default */
    includeHiddenEntries?: boolean;
  };
  ```
- **구현 상세 (이 WU에서는 타입+수집만, 생성 분기는 WU-1.1):**
  1. `collectAllMarkerRefs`에서 `collectTextFramesInReadingOrder(page.children, { includeHidden: options.includeHiddenEntries === true, includeTables: true })`로 변경한다. 현재 `includeHidden: false` 하드코딩을 `options`에서 받도록 `collectAllMarkerRefs`에 `includeHidden: boolean` 파라미터를 추가하고, `buildIndexStoryPayload`가 `options.includeHiddenEntries === true`를 전달한다.
  2. `replaceExisting`은 이 WU에서 타입만 추가하고 실제 분기는 WU-1.1에서 연결한다. (한글 정렬 모드는 WU-0.3에서 `DocumentData.indexSortMode`로 이미 반영 — 생성 옵션에 넣지 않는다.)
- **검증:** `index-engine.test.ts`:
  - `visible: false` 프레임의 마커가 `includeHiddenEntries: true`일 때 수집되고 `false`/미지정일 때 제외.
  - 신규 필드 미지정 기존 문서의 `normalizeDocumentData`/`buildIndexStoryPayload` 출력 byte-identity(기존 `long-doc-byte-identity.test.ts` 통과 유지).

---

## Phase 1 — Generate Index 옵션 완성

> 목표: Phase 0 타입을 실제 생성·갱신·UI에 연결한다.

### WU-1.1: `replaceExisting` 분기 (기존 갱신 vs 신규 스토리 생성)

- **파일:** [MODIFY] `packages/layout-element/src/engine/index-engine.ts` — `generateOrUpdateIndex`.
- **구현 상세:**
  1. `generateOrUpdateIndex`에 `options.replaceExisting`을 반영한다:
     - `replaceExisting !== false`(기본 true): 기존 `role: 'index'` 스토리 제자리 갱신(현행 동작 유지).
     - `replaceExisting === false`: 기존 스토리 존재 여부와 무관하게 **신규** `StoryData`(새 ID, `role: 'index'`)를 생성해 반환한다.
  2. 신규 스토리 ID 발급은 목차 선례(`toc-engine.ts`의 `story-toc-${fnv1aHex(...)}` 직렬 ID + 충돌 시 serial 증가)를 그대로 따른다:
     ```ts
     const INDEX_STORY_ID = "story-index"; // 기본(교체 시) 유지
     // replaceExisting === false일 때:
     //   `story-index-${fnv1aHex(JSON.stringify({ title, sourceHash }))}` + 기존 ID와 충돌 시 serial 증가
     ```
  3. 기본값 경로(미지정)는 기존 `INDEX_STORY_ID = "story-index"`를 유지해 byte-identity를 지킨다.
- **검증:** `index-engine.test.ts`:
  - `replaceExisting: false`로 두 번 생성 → `doc.stories`에 `role: 'index'` 스토리 2개 존재, ID가 서로 다름.
  - `replaceExisting` 미지정 → 기존 스토리 1개 제자리 갱신(회귀).

### WU-1.2: `includeHiddenEntries` 연결 확인 + 숨김 마커 테스트 보강

- **파일:** [MODIFY] `packages/layout-element/src/engine/index-engine.ts`(WU-0.4에서 추가한 파라미터 플럼 확인/완성).
- **구현 상세:** WU-0.4에서 `collectAllMarkerRefs`에 `includeHidden`을 이미 연결했는지 확인하고, `buildIndexStoryPayload`→`collectAllMarkerRefs` 경로 전체가 `options.includeHiddenEntries`를 일관되게 전달하는지 검토한다(누락 시 연결).
- **검증:** WU-0.4의 숨김 마커 테스트를 `buildIndexStoryPayload` 수준(수집→생성 통합)까지 확장.

### WU-1.3: Generate Index 다이얼로그 옵션 노출

- **InDesign 근거:** Generate Index의 Title Style, Level Style(1~4), Section Heading, Page Number, Cross-reference, Cross-referenced Topic 스타일 드롭다운 + Replace Existing + Include Entries on Hidden Layers + 한글 정렬.
- **파일:**
  - [MODIFY] `packages/layout-editor/src/components/dialog/index-generate-dialog.tsx`
- **구현 상세:**
  1. 문단 스타일 목록 `doc.styles.filter(s => s.type !== 'character')`, 문자 스타일 목록 `doc.styles.filter(s => s.type === 'character')`를 기존 `index-reference-dialog.tsx` 패턴으로 계산한다.
  2. 추가 컨트롤:
     - Title Style(문단 스타일) → `titleStyleName`
     - Level 1~4 스타일(문단 스타일 4개) → `levelStyleNames[0..3]`
     - Section Heading(문단 스타일) → `sectionHeadingStyleName`
     - Page Number(문자 스타일) → `pageNumberStyleName`
     - Cross-reference(문자 스타일) → `crossRefStyleName`
     - Cross-referenced Topic(문자 스타일) → `crossRefTopicStyleName`
     - `Replace Existing Index` 체크박스 → `replaceExisting`
     - `Include Entries on Hidden Layers` 체크박스 → `includeHiddenEntries`
     - (한글 정렬 모드는 생성 옵션이 아니라 문서 레벨 `indexSortMode`이므로 여기 넣지 않고 WU-3.5 Sort Options 다이얼로그에서 다룬다.)
  3. 모든 Select는 `SelectValue`에 `items` prop을 사용해 라벨을 표시한다(`RULES.md#select`). 스타일 미지정(기본값) 선택을 위해 sentinel 값(예: `'__none__'` → `"없음(기본)"`)을 포함하고 제출 시 `undefined`로 정리한다.
  4. 제출 시 `editManager.generateIndex(nextOptions)`에 신규 필드를 병합한다(기존 `latest` 스프레드 유지; 구분자 `separators`는 기존 `IndexGenerateOptions`의 기본값/저장값을 그대로 보존하거나 접이식 고급 옵션으로 노출 가능).
- **검증:** `pnpm tsc --noEmit`(layout-editor) + 기존 generate-dialog 관련 테스트 통과. 스타일 드롭다운이 빈 목록일 때 `SelectValue`가 빈 라벨이 아닌 placeholder를 표시하는지 확인.

### WU-1.4: Preflight·byte-identity 회귀 확인

- **파일:** [MODIFY] `packages/layout-editor/src/lib/preflight/rules/index-out-of-date.rule.ts`(필요 시) + 테스트.
- **구현 상세:** `indexOutOfDateRule`은 `buildIndexStoryPayload(documentData, indexOptions, ...)`로 최신 payload와 비교한다. 신규 옵션이 `indexOptions`에 저장되므로 자동 반영된다. 다만 `replaceExisting: false`로 여러 색인 스토리가 존재할 경우 규칙이 **어떤** 스토리와 비교하는지 확인하고, 필요한 경우 모든 `role: 'index'` 스토리를 대상으로 비교하도록 정직하게 수정한다.
- **검증:** `pnpm tsc --noEmit` + `pnpm vitest run`(layout-editor) + `long-doc-byte-identity.test.ts` 통과 유지.

---

## Phase 2 — 패널 구조 (Reference/Topic 모드)

> 목표: 단일 리스트를 InDesign의 2모드 패널로 정직하게 재구성하고, 탐색·마커 이동·미리보기 상태를 추가한다.

### WU-2.1: Reference/Topic 모드 분리

- **InDesign 근거:** 패널은 Reference(토픽+페이지 참조+상호참조, 알파벳 섹션 그룹)와 Topic(토픽 계층만, 미사용 토픽 포함) 2모드다.
- **파일:** [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. `const [mode, setMode] = React.useState<'reference' | 'topic'>('reference');` + 모드 토글(탭 또는 ToggleGroup).
  2. **Reference 모드**: 기존 리스트를 유지하되, 토픽별 페이지 참조·상호참조를 항목 하위에 확장 트리로 표시한다(마커 chip을 페이지 참조 표시로 승격). 섹션 그룹 헤딩(`resolveIndexSectionHeading`)으로 그룹화.
  3. **Topic 모드**: 토픽 계층만 표시(페이지 참조·상호참조 카운트 숨김), 미사용 토픽 포함. 토픽 생성 버튼이 Topic 모드에서도 동작하도록 분기.
  4. 확장/축소 상태는 `useEditorPanelState<{...}>`로 지속화한다(`PANEL_REGISTRY.md` 계약).
  5. `pageData.indexTopics`를 `compareIndexTopics`로 정렬하는 기존 로직을 유지하고, 모드별 렌더만 분기한다.
- **검증:** `pnpm tsc --noEmit` + 신규/기존 패널 관련 테스트. 모드 전환 시 토픽 목록 무손실(두 모드 모두 동일 토픽 집합 노출).

### WU-2.2: Find 필드

- **InDesign 근거:** 패널 메뉴 "Show Find Field"로 검색 필드를 표시하고 위/아래 화살표로 매칭 이동.
- **파일:** [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. 검색 `Input`을 추가하고, 토픽 표시 문자열(`levels.filter(Boolean).join(' › ')` 또는 정렬 키)에 대해 대소문자 무시 부분 문자열 매칭으로 필터링한다.
  2. 매칭 목록 위/아래 이동 상태(`activeMatchIndex`)를 두고 Enter/화살표로 순회한다.
  3. 필터 상태는 `useEditorPanelState`로 지속화한다.
- **검증:** `pnpm tsc --noEmit`. 매칭 이동이 매칭 집합 범위를 순환한다.

### WU-2.3: Go to Selected Marker

- **InDesign 근거:** Reference 모드에서 항목 선택 후 "Go to Selected Marker"로 본문 마커 위치로 삽입점 이동.
- **파일:**
  - [NEW] `packages/layout-element/src/engine/index-location.ts` (순수, DOM-free)
  - [MODIFY] `packages/layout-element/src/engine/index.ts` (배럴)
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`goToIndexMarker`)
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. 순수 함수:
     ```ts
     export const resolveIndexMarkerLocation = (
       doc: DocumentData,
       markerId: string,
     ): { frameId: string; offset: number } | null => {
       // buildStoryByFrameId + collectTextFramesInReadingOrder + walkInlineContentWithBlockIndex
       // 로 indexMarkerIds에 markerId를 포함한 토큰의 프레임 id와 본문 offset을 찾는다.
     };
     ```
     기존 `walkInlineContentWithBlockIndex`·`splitInlineContentIntoBlocks`·`buildStoryByFrameId`를 재사용한다(새 순회 금지).
  2. `EditManager.goToIndexMarker(markerId): boolean` — `resolveIndexMarkerLocation`으로 위치를 찾고, 해당 프레임을 `focusTextFrame`하고 커서 offset을 설정한다. 위치 미발견 시 `false`.
  3. 패널에서 토픽/마커 항목 클릭(또는 컨텍스트 액션) 시 `goToIndexMarker` 호출.
- **검증:** `index-location.test.ts`(신규): 마커가 속한 프레임·offset 정확성, 스레드 스토리/비스토리 경로, 미존재 markerId → `null`.

### WU-2.4: Update Preview + 마커 상태 코드

- **InDesign 근거:** Update Preview가 마커 상태 코드(`PB`=pasteboard, `HL`=hidden layer, `PN`=overset text, `HT`=hidden condition)를 페이지 번호 자리에 표시한다. (publix 엔진에는 조건부 텍스트가 없으므로 `HT`는 제외하고, 마스터 페이지 프레임 여부와 고아 마커를 보조 상태로 구분한다.)
- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/index-location.ts`(또는 `index-engine.ts`) — 마커 상태 판정 순수 함수.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. 순수 함수 `resolveIndexMarkerStatus(doc, markerId, documentEngine?): "ok" | "hidden" | "overset" | "pasteboard" | "master" | "missing"`:
     - `hidden` (배지 `HL`): 마커 프레임의 `visible === false` 또는 그 조상 프레임/페이지 숨김.
     - `overset` (배지 `PN`): 마커 블록이 오버셋(스레드 tail이 프레임을 넘침) — `documentEngine`의 스토리 배치 정보 활용(가용 범위 내).
     - `pasteboard` (배지 `PB`): 페이지 영역 밖(대지)에 배치된 프레임(엔진에서 대지 좌표 판정 가능한 경우).
     - `master`: 마커가 마스터 페이지 프레임(`masterLayer`/`masterOriginId`)에 속함(publix 보조 상태).
     - `missing`: 본문에서 참조되지 않는 고아 마커.
  2. 패널 Reference 모드에서 마커/토픽 옆에 상태 배지를 렌더한다.
  3. "Update Preview" 버튼으로 재계산을 명시 트리거한다(비싼 판정을 상시 실행하지 않도록).
- **검증:** `index-engine.test.ts`(또는 `index-location.test.ts`): `hidden`·`missing` 최소 케이스 고정. `overset`·`master`는 가용 엔진 API 범위에서 구현하고, 불가능한 항목은 명시적으로 `ok`로 강등하지 않고 "미판정"으로 분리해 정직하게 보고한다.

---

## Phase 3 — 토픽 관리

> 목표: 공유 토픽의 편집·정리·임포트·대문자화·정렬 옵션을 InDesign 수준으로 완성한다.

### WU-3.1: Topic Options (토픽 편집) + 상호참조 편집

- **InDesign 근거:** Topic 모드에서 토픽 더블클릭 → Topic Options(이름·정렬 편집, 사용처 전부 반영). New Topic에서 상호참조 편집.
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — `deleteIndexTopic`, `setIndexTopicCrossRefs`(또는 `upsertIndexTopic` 재사용).
  - [NEW] `packages/layout-editor/src/components/dialog/index-topic-dialog.tsx` + `dialog/index.ts` 배럴.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. `deleteIndexTopic(topicId): boolean` — InDesign 표준: 토픽 삭제 시 그 토픽의 마커·하위 항목·이 토픽을 가리키는 상호참조를 1 커밋으로 정리한다.
     - `doc.indexMarkers`에서 `topicId` 일치 마커 제거 + 본문 토큰 제거(`_dropIndexMarkerTokensInDocument` 재사용).
     - `doc.indexTopics`에서 `topicId` 제거 + 다른 토픽의 `crossRefs` 중 `targetTopicId === topicId` 제거.
     - 모든 배열이 비면 omit-when-empty 정리.
  2. `index-topic-dialog.tsx`: 4단계 이름 + 4단계 `sortBy` + 상호참조 목록(추가/편집/삭제: type 6종 Select + 대상 토픽 Select + custom label Input). `upsertIndexTopic`(또는 전용 메서드)으로 커밋.
  3. `index-reference-dialog.tsx`의 `sortBy` 입력을 4단계로 확장(현재 1단계만 노출).
  4. 패널에서 토픽 클릭 시 이 다이얼로그 열기.
- **검증:** `edit-manager` 관련 테스트(신규/기존) + `pnpm tsc --noEmit`:
  - `deleteIndexTopic` 후 마커·본문 토큰·상호참조 모두 제거되고 1 Undo 스냅샷.
  - 상호참조 `custom` label·`seeAlsoAuto`가 다이얼로그에서 편집 가능.

### WU-3.2: Remove Unused / Show Unused Topics

- **InDesign 근거:** Remove Unused Topics(참조 없는 토픽 제거), Show Unused Topics(Reference 모드에 미사용 토픽 표시).
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — `removeUnusedIndexTopics`.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. `removeUnusedIndexTopics(): boolean` — 본문에서 참조되지 않는 마커도 없고(`doc.indexMarkers`에 미연결) 상호참조도 없는 토픽을 제거(1 커밋). "사용됨" 판정은 `doc.indexMarkers.some(m => m.topicId === id)` + `doc.indexTopics` 간 `crossRefs.targetTopicId` 참조 존재로 한다.
  2. 패널 Topic 모드에 "미사용 토픽 제거" 버튼, Reference 모드에 "미사용 토픽 표시" 토글(`showUnusedTopics` 로컬 상태 → `useEditorPanelState`).
- **검증:** `pnpm tsc --noEmit` + 마커·상호참조 없는 토픽만 제거되고 사용 중 토픽은 보존되는 케이스.

### WU-3.3: Import / Export Topics

- **InDesign 근거:** Import Topics(다른 인디자인 문서에서 토픽 목록 가져오기).
- **파일:**
  - [NEW] `packages/layout-element/src/engine/index-topic-io.ts` (순수 직렬화/병합, DOM-free)
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — `importIndexTopics`.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx` + 파일 업로드 UI.
- **구현 상세:**
  1. 순수 함수 `serializeIndexTopics(topics): unknown` / `mergeIndexTopics(doc, imported: IndexTopicData[]): { doc, added: number, reused: number }`:
     - `levels`(정규화: 빈 문자열 제거)를 키로 동일 토픽 판정. 동일하면 재사용(기존 유지), 다르면 신규 id 발급.
     - 정렬 키·상호참조는 대상 토픽 id 재매핑이 필요하므로, `targetTopicId`는 `levels` 기준으로 다시 해석한다(가져온 문서의 id를 그대로 쓰지 않음).
  2. `EditManager.importIndexTopics(imported): boolean` — 1 커밋 병합.
  3. 패널에서 JSON 파일 업로드로 임포트 + 현재 토픽 JSON 다운로드(export) 제공.
- **검증:** `index-topic-io.test.ts`(신규): 동일 levels 재사용, 신규 토픽 추가, 상호참조 `targetTopicId` 재매핑, 빈 입력 무변경.

### WU-3.4: Capitalize (대문자화)

- **InDesign 근거:** 패널 메뉴 Capitalize — 범위 4종(Selected Topic only / Selected Topic and All Subtopics / All Level 1 Topics / All Topics).
- **파일:**
  - [NEW] `packages/layout-element/src/engine/index-capitalize.ts` (순수)
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — `capitalizeIndexTopics(scope)`.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. 순수 함수 `capitalizeIndexTopicLevels(topics, scope): IndexTopicData[]`:
     - `selectedTopic` / `selectedTopicAndSubtopics` / `allLevel1` / `all` 4범위.
     - 대문자화는 `levels[i]`와 `sortBy[i]`의 **첫 글자(첫 영문자) 대문자화**(InDesign 표준: `"cats and dogs"` → `"Cats and dogs"`, Title Case 아님)를 적용한다. 한글·기호·숫자는 그대로 둔다.
  2. `EditManager.capitalizeIndexTopics(scope, topicId?): boolean` — 1 커밋.
  3. 패널 컨텍스트/메뉴에 4범위 액션 노출.
- **검증:** `index-capitalize.test.ts`(신규): 각 범위의 적용 대상 정확성, 영문만 변환·한글 무변환, `sortBy` 동시 반영.

### WU-3.5: Sort Options 다이얼로그

- **InDesign 근거:** Sort Options로 언어/기호 정렬 우선순위 + 한글 2모드를 설정하고, 패널·생성 색인에 공통 반영.
- **파일:**
  - [NEW] `packages/layout-editor/src/components/dialog/index-sort-options-dialog.tsx` + 배럴.
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — `setIndexSortMode`.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. `DocumentData.indexSortMode`(WU-0.3에서 추가)를 편집하는 `EditManager.setIndexSortMode(mode: IndexKoreanSortMode): boolean`(1 커밋)을 추가한다. 기본값 `"consonant"`로 설정 시 omit-when-default로 키를 생략한다.
  2. 다이얼로그는 한글 정렬 모드 Select(자음순/자음+모음순)를 제공하고 `setIndexSortMode`로 커밋한다. 패널 정렬과 생성 색인이 모두 `doc.indexSortMode`를 읽으므로 단일 소스가 보장된다.
  3. 패널의 `compareIndexTopics` 호출부에 `doc.indexSortMode`를 전달한다(WU-0.3의 `buildIndexStoryPayload`와 동일 단일 소스).
- **검증:** `pnpm tsc --noEmit` + `indexSortMode`가 패널 정렬과 생성 색인에 일관 반영되는 케이스. byte-identity(`indexSortMode` 미지정 기존 문서).

---

## Phase 4 — 참조 세부

> 목표: 마커/참조 편집의 잔여 세부를 InDesign 수준으로 완성한다.

### WU-4.1: Number Style Override UI

- **InDesign 근거:** New Page Reference의 Number Style Override(문자 스타일)로 해당 참조의 페이지 번호만 강조.
- **파일:** [MODIFY] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx`
- **구현 상세:** 문자 스타일 목록(`doc.styles.filter(s => s.type === 'character')`)에서 `numberStyleOverride`를 선택하는 Select를 추가하고, `upsertIndexTopicAndInsertMarker`의 markerParams에 전달한다. `SelectValue`는 `items` prop 사용.
- **검증:** `pnpm tsc --noEmit`. 선택한 문자 스타일이 `IndexMarkerData.numberStyleOverride`로 저장되고 생성 색인에서 해당 번호에 적용된다.

### WU-4.2: Add All (선택 텍스트 전체 출현 색인)

- **InDesign 근거:** New Page Reference의 "Add All"은 선택된 문서 텍스트의 모든 출현에 마커를 생성한다(별도 토글 없이 **전체 단어 일치 + 대소문자 구분** 고정).
- **파일:**
  - [NEW] `packages/layout-element/src/engine/index-find-occurrences.ts` (순수)
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — `addIndexMarkersForAllOccurrences`.
  - [MODIFY] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx`
- **구현 상세:**
  1. 순수 함수 `findIndexOccurrences(doc, topicId, searchText, options = { wholeWord: true, caseSensitive: true }): { frameId, offset }[]` — 기존 본문 순회(`walkInlineContentWithBlockIndex`/`splitInlineContentIntoBlocks`/`buildStoryByFrameId`)로 평문 매칭 위치를 찾는다. 매칭은 `searchText`의 **평문** 기준(0폭 마커 제외 오프셋)으로 수행하고, 기본값은 InDesign 표준인 `wholeWord: true`, `caseSensitive: true`를 준수한다.
  2. `EditManager.addIndexMarkersForAllOccurrences(...): number` — 발견된 모든 위치에 동일 토픽 마커를 1 커밋으로 삽입(생성 마커 수 반환).
  3. 다이얼로그에 "Add All" 버튼(텍스트 선택 시 활성) 추가.
- **검증:** `index-find-occurrences.test.ts`(신규): 전체단어 경계·대소문자, 0폭 마커가 매칭을 깨지 않음, 다중 출현 위치 정확성.

### WU-4.3: 고유명사 성 뒤집기

- **InDesign 근거:** `Shift+Ctrl+Alt+]`로 "James Paul Carter" → "Carter, James Paul" 성 기준 정렬 생성.
- **파일:**
  - [NEW] `packages/layout-element/src/engine/index-proper-name.ts` (순수)
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
  - [MODIFY] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx` + `editor-shortcut-data`(선택적)
- **구현 상세:**
  1. 순수 함수 `buildProperNameIndexKey(fullName): { display: string; sortBy?: string } | null`:
     - 공백 분리 후 마지막 토큰을 성으로 앞으로 이동: `"James Paul Carter"` → `display: "Carter, James Paul"`(InDesign `Shift+Ctrl+Alt+]`는 토픽 자체를 `"성, 이름"` 형식으로 생성). 필요 시 `sortBy`도 `"Carter, James Paul"` 기준으로 정렬.
     - 단일 토큰(성만)이면 `null`(변환 불필요).
  2. 다이얼로그에 "고유명사(성 뒤집기)" 액션을 노출해, 입력 이름을 성 뒤집기 표시/정렬 키로 변환해 토픽 생성한다.
  3. 단축키는 기존 `editor-shortcut-data` 패턴을 따라 선택적으로 배선한다(필수 아님 — 핵심은 변환 로직 + UI).
- **검증:** `index-proper-name.test.ts`(신규): 2토큰·3토큰 이름 변환, 단일 토큰 → `null`, 정렬 키가 성 기준으로 우선.

### WU-4.4: Page Reference Options (개별 마커 편집)

- **InDesign 근거:** Reference 모드에서 페이지 아이콘 선택 → Page Reference Options로 개별 참조의 범위·스타일 편집.
- **파일:**
  - [NEW] `packages/layout-editor/src/components/dialog/index-marker-dialog.tsx` + 배럴.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:**
  1. 마커별 편집 다이얼로그: `pageRangeType`(9종)·`pageRangeStyleName`·`pageRangeCount`·`numberStyleOverride`를 표시/편집하고 `updateIndexMarker`로 커밋.
  2. 패널 Reference 모드에서 개별 마커 클릭 시 이 다이얼로그 열기(기존 개별 삭제 버튼과 구분).
- **검증:** `pnpm tsc --noEmit` + `updateIndexMarker`가 1 커밋으로 반영되고 Undo 복원되는 케이스.

---

## 5. 단계별 완료 검증 체크리스트

각 Phase/WU 종료 시 구현 에이전트는 아래 명령을 **직접 실행**하고 0 에러를 확인한 뒤 다음 단계로 넘어간다.

1. **엔진 순수성**: `packages/layout-element/src/engine/` 신규 파일에 `window`·`document`·`HTMLElement` 참조 0건(`scripts/verify-engine-node.mjs` 통과).
2. **타입 체크**: `packages/layout-element`·`packages/dto`·`packages/layout-editor`·`apps/pdf-gen`·`apps/cts/layout`에서 `pnpm tsc --noEmit` 0 에러.
3. **테스트**: 각 WU에 명시된 신규 테스트 파일 존재 및 `pnpm vitest run {path}` PASS, 기존 전체 테스트 회귀 0건.
4. **Byte-Identity**: 색인 미사용 기존 CTS 문서의 `JSON.stringify(normalizeDocumentData(doc))` 및 `extractPostData` 결과가 변경 전과 1바이트도 다르지 않음을 테스트로 고정(`long-doc-byte-identity.test.ts`).

---

## 6. 금지 사항

- `toEndOfSection`을 "문서 끝"으로 근사하지 말 것 — `resolvePageEffectiveSections`로 섹션 경계를 정직하게 계산.
- `seeAlsoAuto`를 고정 라벨로 하드코딩하지 말 것 — 페이지 참조/하위 항목 유무로 생성 시점 해석.
- 한글 정렬 2모드를 단일 `ko-KR` 콜레이터로 뭉개지 말 것 — `consonant`/`consonantPlusVowel` 비교 경로를 분리.
- 기존 `index-engine.ts`·`index-collator.ts`의 정렬·범위·섹션 로직을 재구현하지 말 것 — 반드시 import/확장.
- `IndexGenerateOptions` 신규 필드를 무조건 직렬화해 기존 문서 출력을 바꾸지 말 것 — `omit-when-default`/조건부 스프레드.
- 상호참조·토픽·마커를 여러 커밋으로 나누지 말 것 — 1 커밋 = 1 Undo 스냅샷.
- `Include Book Documents`·페이지 번호 체계 변환은 본 계획 범위 밖으로 명시했으므로 구현하지 말 것.

---

## 7. 구현 검증 및 수정 로그 (2026-12-15)

> **검증 방식:** 검증 전문 에이전트(`index-implementation-auditor`) 2명(엔진/DTO/테스트 감사, UI/Preflight 감사)에게 전수 감사를 위임한 뒤, 발견된 결함·누락·미흡 사항을 직접 수정하고 전체 타입체크·빌드·테스트로 재검증함.

### 7.1 감사에서 발견된 주요 결함 및 미흡 사항

1. **엔진 · EditManager (`packages/layout-element`, `packages/dto`)**
   - **[치명] `index-collator.ts` 숫자/기호 섹션 순위 오염:** `toChoseongSection`이 `"숫자"`·`"기호"` 문자열을 그대로 반환하지 않고 첫 글자(`'숫'`→`'ㅅ'`, `'기'`→`'ㄱ'`)로 변환해 `기호 < 숫자 < 한글 < A..Z` 대분류 순서가 깨짐.
   - **[치명] `document.element.ts` `indexSortMode` 직렬화/복원 누락:** `DocumentData.indexSortMode`가 `LayoutDocumentElement`의 `data` 입출력 필드에 빠져 `setIndexSortMode("consonantPlusVowel")` 결과가 문서 데이터에 유지되지 않음.
   - **[치명] `EditManager.addIndexMarkersForAllOccurrences` 오프셋 밀림:** 순방향 루프 삽입으로 2번째 이후 출현 마커 위치가 `+1`씩 앞으로 어긋남.
   - **[치명] `EditManager.removeUnusedIndexTopics` 상호참조 토픽 오삭제:** `crossRefs`를 보유한 토픽 자신을 참조 집합에 넣지 않아 상호참조만 가진 토픽이 삭제됨.
   - **[주요] `EditManager.capitalizeIndexTopics` 빈 Undo 스냅샷:** 변경이 없어도 `null`을 반환하지 않고 커밋함.
   - **[주요] `index-location.ts` 중복 구현 및 상태 판정 축소:** `collectFrames` 재귀·`doc.stories` 직접 순회 중복, 스레드 head 프레임만 확인, `"ok" | "hidden" | "missing"` 3종만 구현.
   - **[주요] 테스트 공백:** WU-0.3 지정 `index-collator.test.ts` 미생성, `EditManager` 신규 메서드 7종 테스트 0건, `suppressPageNumber` 단독 `seeAlsoAuto` 테스트 누락.
   - **[경미] 기타:** `index-find-occurrences.ts` 겹침 매칭(`from = idx + 1`) 및 `_` 단어 경계 누락, `index-capitalize.ts` `as` 튜플 단언, `document-normalize.ts` `indexSortMode`/`indexOptions` `omit-when-default` 미정리, `layout-op.schema.ts` `IndexGenerateOpSchema` `replaceExisting`/`includeHiddenEntries` 누락.

2. **UI · Preflight (`packages/layout-editor`)**
   - **[치명] `IndexGenerateDialog` 기존 스타일 해제 불가 & `omit-when-default` 위반:** `"없음 (기본)"`(`__none__`) 선택 시 이전 `latest` 스타일 키가 삭제되지 않고 잔존하며, `levelStyleNames` 빈 배열 및 기본 boolean(`replaceExisting: true`, `includeHiddenEntries: false`)을 무조건 직렬화함.
   - **[치명] `IndexTopicDialog` `sortBy`/`crossRefs` 전체 삭제 불가:** 기존 필드를 먼저 스프레드해 비운 필드가 유지됨.
   - **[주요] `IndexReferenceDialog` `sortBy` 1단계만 노출 & `Add All` 2-커밋 분리:** WU-3.1 4단계 `sortBy` 누락, `upsertIndexTopic` + `addIndexMarkersForAllOccurrences`가 2개 Undo 스냅샷으로 분리됨.
   - **[주요] `IndexPane` WU-2.1/2.2/2.4/3.4 미완성:** Reference 모드 확장 트리·상호참조 목록·확장 상태 지속화 누락, Find 위/아래/Enter 매칭 순회 누락, Update Preview 버튼 누락(상시 재계산), Capitalize `'all'` 1종만 노출(4범위 미노출).
   - **[경미] 기타:** `numberStyleOverride` 해제 옵션 부재, `IndexMarkerDialog` `toNextUseOfStyle` 빈 상태/가드 누락, JSON Import 스키마 검증·오류 안내 부재, 네이티브 `<input type="checkbox">` 혼용, `!` 단언, 3개 다이얼로그 스타일 추출 로직 중복, UI·다중 색인 Preflight 테스트 부재.

### 7.2 직접 수정 내역

- **`packages/layout-element/src/engine/index-collator.ts`**: `toChoseongSection`에서 `"기호"`·`"숫자"` 즉시 반환으로 대분류 순위 복구.
- **`packages/layout-element/src/components/layout/document.element.ts`**: `indexSortMode` 입출력 4곳 배선 추가.
- **`packages/layout-element/src/edit/edit-manager.ts`**: `addIndexMarkersForAllOccurrences` 역순(`b.offset - a.offset`) 삽입 수정, `upsertIndexTopicAndInsertMarkersForAllOccurrences` 1-커밋 원자 메서드 추가, `removeUnusedIndexTopics` 상호참조 보유 토픽 보존, `capitalizeIndexTopics` 미변경 시 `return null`.
- **`packages/layout-element/src/engine/index-location.ts`**: `collectTextFramesInReadingOrder`·`buildStoryByFrameId` 재사용으로 중복 제거, 스레드 프레임별·조상 숨김(`HL`)·오버셋(`PN`)·대지(`PB`)·마스터(`master`)·`missing` 판정 완성.
- **`packages/layout-element/src/engine/index-find-occurrences.ts` / `index-capitalize.ts` / `document-normalize.ts`**: 겹침 방지(`from = idx + needle.length`)·`_` 단어 문자 추가, `as` 단언 제거, `indexSortMode`/`indexOptions` 기본값 `omit-when-default` 정리.
- **`packages/dto/src/agent/layout-op.schema.ts`**: `IndexGenerateOpSchema`에 `replaceExisting`, `includeHiddenEntries` 추가.
- **`packages/layout-editor/src/components/dialog/index-style-options.ts`** (신규) + **`index-generate-dialog.tsx` / `index-topic-dialog.tsx` / `index-reference-dialog.tsx` / `index-marker-dialog.tsx`**: 공용 스타일 헬퍼 추출, `__none__` 해제 및 `omit-when-default` 수정, `sortBy`/`crossRefs` 삭제 버그 수정, 4단계 `sortBy`·1-커밋 `Add All`·0건 안내·가드 추가.
- **`packages/layout-editor/src/components/pane/index-pane.tsx`**: Reference 모드 확장 트리·상호참조·확장 상태 지속화(`useEditorPanelState` + 로컬 폴백), Find 위/아래/Enter 매칭 순회, Update Preview 버튼(`HL`/`PN`/`PB`/`MASTER`/`MISSING`), Capitalize 4범위 UI, JSON Import 스키마 검증·오류 표시, `@publix/ui` `Checkbox` 통일, `!` 단언 제거.
- **테스트 보강**: `index-collator.test.ts`·`edit-manager-index.test.ts`·`index-ui.test.tsx` 신규 작성 및 `index-engine.test.ts`·`index-location.test.ts`·`index-find-occurrences.test.ts`·`long-doc-preflight.test.ts` 확장.

### 7.3 최종 검증 결과 (수정 완료 후)

- **타입 체크 (`tsc --noEmit`):** `layout-element`, `@publix/dto`, `@publix/layout-editor`, `@publix/pdf-gen`, `@publix/cts-layout` 5개 패키지 모두 **0 에러**.
- **엔진 순수성 (`verify-engine-dom-free.mjs`):** **PASS** (DOM 참조 0건).
- **빌드 (`pnpm --filter layout-element build`):** **PASS** (`dist/` 및 선언 파일 최신화 완료).
- **테스트:**
  - `layout-element` 색인·EditManager·byte-identity 9개 파일 **40/40 PASS**.
  - `layout-editor` `index-ui.test.tsx`·`long-doc-ui.test.tsx`·`long-doc-preflight.test.ts` 3개 파일 **24/24 PASS**.
  - `@publix/dto` 3개 파일 **28/28 PASS**.

---

## 8. 후속 갭 (InDesign 정합 잔여 — 2026-12-15 추가)

> 1차 구현·검증 후 InDesign 표준 대조에서 확인된 **패널 표시/입력 UX 정합** 잔여 갭. 각 WU는 독립 구현·테스트 가능하다.

### WU-F1: 페이지 참조 실제 번호 표시

- **InDesign 근거:** Reference 모드의 페이지 참조는 마커 순번·내부 enum이 아니라 **실제 유효 페이지 번호/범위**(예: `42`, `105–108`)로 표시된다.
- **현재:** `IndexPane`이 펼친 마커를 `참조 #{idx+1} ({mk.pageRangeType})`로 노출(마커 순번 + enum).
- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/index-engine.ts` — 마커별 유효 페이지 번호 텍스트를 계산하는 공개 함수 추가.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx` — 마커 행에 실제 번호 표시.
- **구현 상세:** `buildIndexStoryPayload` 내부의 `collectAllMarkerRefs`(start/endPageIdx 산출)와 `resolvePageEffectiveNumbers`를 재사용해 다음을 추가한다:
  ```ts
  export const resolveIndexMarkerPageTexts = (
    doc: DocumentData,
    documentEngine?: DocumentEngine,
  ): Map<string, string> => {
    // collectAllMarkerRefs(doc, documentEngine, true) → marker별 start/end
    // suppressPageNumber → "" (표시 없음)
    // start === end → "N", start < end → "N–M" (DEFAULT_INDEX_PAGE_RANGE)
  };
  ```
  패널은 `useMemo`로 `resolveIndexMarkerPageTexts(pageData, ...)`을 계산하고, 마커 행을 `{pageText || '번호 없음'}`으로 표시한다.
- **검증:** `index-engine.test.ts`에 `currentPage`(단일 번호)·`toEndOfDocument`(범위)·`suppressPageNumber`(빈 문자열) 케이스 추가.

### WU-F2: 선택 텍스트 → 토픽 자동 채움

- **InDesign 근거:** 본문에서 단어를 선택한 상태로 "새 페이지 참조"를 열면 선택 텍스트가 토픽 필드에 자동 채워지고, 마커는 그 선택 위치에 연결된다.
- **현재:** `IndexReferenceDialog`가 선택을 읽지 않고 `level1`을 수동 입력, 마커는 커서 위치 삽입.
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — 현재 선택 텍스트 getter 노출.
  - [MODIFY] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx` — 열릴 때 선택 텍스트로 `level1` 선입력.
- **구현 상세:**
  1. `EditManager`에 포커스 컨트롤러의 선택 범위 평문 텍스트를 반환하는 getter(예: `focusedSelectionText(): string`)를 추가한다(기존 `SelectionRange`/`_focusedController` 재사용).
  2. 다이얼로그 `useEffect`(open 시)에서 `editManager.focusedSelectionText()`가 비어 있지 않으면 `setLevel1(text)`로 선입력한다.
  3. 마커 삽입 위치는 기존 커서 오프셋을 유지(선택 시 커서가 선택 끝에 있음)하거나, 선택 시작점을 사용하도록 `insertIndexMarker`에 선택 시작 오프셋 전달을 검토한다.
- **검증:** `edit-manager-index.test.ts` + `index-ui.test.tsx`에 선택 텍스트 선입력 케이스 추가.

### WU-F3: 확장/축소 일괄 조작

- **InDesign 근거:** 삼각형 Alt/Option+클릭 = 해당 항목 하위 전체 확장/축소, Ctrl/Cmd+클릭 = 모든 항목 확장/축소.
- **파일:** [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx`
- **구현 상세:** `toggleExpand(topicId, { expandAllSub, expandAll })` 형태로 확장해, 확장 토글 버튼의 `onClick`에서 `e.altKey`/`e.ctrlKey`(macOS `metaKey`)를 판별해 하위 전체/전체 토글을 수행한다. 하위 토픽 판정은 기존 `isSubtopicOf` 로직(index-capitalize)을 재사용하거나 levels 접두사 비교로 구현한다.
- **검증:** `index-ui.test.tsx`에 Alt(하위 전체)·Ctrl(전체) 토글 케이스 추가.

### WU-F4: 키보드 단축키

- **InDesign 근거:** `Ctrl/Cmd+7`(색인 항목 대화상자), `Shift+Ctrl+Alt+[`(대화상자 없이 항목 생성, 영숫자만), `Shift+Ctrl+Alt+]`(고유명사 성 뒤집기).
- **파일:**
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx` 또는 편집기 단축키 처리부.
  - [MODIFY] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx`(고유명사 액션 재사용).
- **구현 상세:** 기존 편집기 단축키 처리 패턴(찾기/바꾸기 `Ctrl/Cmd+F` 등)을 따라 `Ctrl/Cmd+7` → `IndexReferenceDialog` 열기, `Shift+Ctrl+Alt+]` → 고유명사 변환 적용을 배선한다. `Shift+Ctrl+Alt+[`(대화상자 없이 생성)은 선택 텍스트가 있으면 즉시 토픽+마커 생성으로 처리한다.
- **검증:** `index-ui.test.tsx` 또는 편집기 단축키 테스트에 `Ctrl+7` 오픈 케이스 추가.

### WU-F5: `seeAlsoAuto` 하위 항목(subentry) 판정

- **InDesign 근거:** "See [also]"는 항목에 페이지 번호 **또는 하위 항목(subentry)** 이 있으면 "See also", 둘 다 없으면 "See".
- **현재:** `resolveCrossRefLabel(cr, hasPageRefs)`가 `formattedPages.length > 0`(페이지 참조)만 검사.
- **파일:** [MODIFY] `packages/layout-element/src/engine/index-engine.ts`
- **구현 상세:** `buildTopicRuns`에서 `hasPageRefs || hasSubentries`로 판정하도록 확장한다. `hasSubentries`는 `activeTopics` 중 해당 토픽 `levels`의 진접두사 확장이 존재하는지(`child.levels.length > topic.levels.length` && 접두사 일치)로 계산한다.
- **검증:** `index-engine.test.ts`에 "하위 토픽만 있고 직접 페이지 참조는 없는" 토픽의 `seeAlsoAuto` → "함께 보기" 케이스 추가.

### WU-F6: 토픽 복제(Duplicate Topic) — 확장 편의 기능

- **InDesign 근거:** Adobe InDesign 표준 색인 패널 메뉴에는 "Duplicate Topic"이 존재하지 않으나, 다계층 토픽/상호참조 설정을 빠르게 재사용하기 위한 **확장 편의 기능**으로 제공한다.
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` — `duplicateIndexTopic(topicId): IndexTopicData | null`.
  - [MODIFY] `packages/layout-editor/src/components/pane/index-pane.tsx` — 토픽 컨텍스트/버튼에 복제 액션.
- **구현 상세:** 대상 토픽을 복제(새 id, 동일 `levels`·`sortBy`·`crossRefs` — 상호참조 대상 id는 그대로 유지)하고 1 커밋으로 추가한다.
- **검증:** `edit-manager-index.test.ts`에 복제 후 id가 다르고 levels/sortBy/crossRefs가 보존되는 케이스 추가.
