# 각주/미주 번호 매김 소스 정합 + 미주 본문 동기화 결함 수정 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-10
> **대상 결함:**
> **A.** 각주/미주 영역(노트 영역) 마커 번호가 **무조건 "1"로만 표시** — 본문 참조 토큰은 "1","2"로 정상 재번호되지만 영역 prefix는 전부 "1"
> **B.** 미주 생성 직후 **본문(description)이 영역에 표시되지 않고**(마커만 표시), 이후 렌더링에 반영 — 그리고 **기존 미주 본문이 소실(wipe)되거나 신규 미주로 잘못 이동**
> **대상 패키지:** `packages/layout-element`(엔진 전량 — DOM/Canvas/paragraph-print/pdf-gen 3소비자+1이 동일 결과를 소비), `packages/layout-editor`(노트 편집 다이얼로그 조회 경로 최소 변경), `apps/pdf-gen`(검증만)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) WU-NOTE-1/2 · [`FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md`](./FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md) · [`FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md`](./FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md) · [`TABLE_STORY_FOOTNOTE_REFLOW_IMPLEMENTATION_PLAN.md`](./TABLE_STORY_FOOTNOTE_REFLOW_IMPLEMENTATION_PLAN.md) · [`docs/ENGINE.md`](../packages/layout-element/docs/ENGINE.md) §29 · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md)
> **상태:** 2026-12-10 결함 분석 완료 — 두 결함 모두 **엔진 레벨(jsdom 재현 스크립트)에서 재현·확정**됨(§1 재현 로그). 재현 스크립트는 분석 후 삭제되었으며 본 계획의 WU-G 테스트가 동일 시나리오를 영구 회귀로 고정한다.
> **전제:** `packages/layout-element` `pnpm build`(dist)는 승인 필요 — `DocumentEngine.collectNoteScanSupplement`(신규 공개 메서드)·`NoteScanFrameEntry`(신규 export 타입)·`EditManager.readEndnote`(신규 공개 메서드)가 layout-editor 소비 타입에 반영되어야 한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **근사 구현 금지**: 증상 완화(폴백 문자 교체, 커밋 시점 재번호 결과를 엔진에 캐싱해 재사용, 다이얼로그에서 독자 번호 계산 등)를 금지한다. 결함 A의 원인은 **번호 맵 산출 입력의 이중 소스 비대칭**이고 결함 B의 원인은 **미주 스토리↔레지스트리 미러의 귀속 판정**이다 — 원인 자체를 해소한다.
2. **엔진-우선 & 3면 패리티**: 모든 수정은 `packages/layout-element/src/engine/`(DOM-free)에 둔다. DOM(`text-frame.element._renderFootnoteAreas`)·Canvas(`paragraph-canvas`)·인쇄(`paragraph-print`)·`apps/pdf-gen`은 **기존 단일 소스(`engine.footnoteAreaResults` + `buildFootnoteGlyphAreas`)의 소비자일 뿐**이므로 엔진 수정 외에 어떤 표면도 건드리지 않는다. 엔진 수정이 끝나면 3면+pdf-gen이 자동으로 동일 결과를 얻는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)**:
   - 번호 매김: `computeDocumentNoteNumbers`·`scanTokensInContent`·`formatNoteNumber`·`substituteNoteReferences` (`note-numbering.ts`) — 카운터 루프·`scanTokensInContent`는 **변경 금지**(byte-identity 핵심).
   - 프레임 걷기: `collectTextFramesInReadingOrder`·`buildStoryByFrameId`·`resolveStoryCharOffsetPageIndex`·`splitInlineContentIntoBlocks`·`extractPlainParagraphText` (`document-walker.ts`) — **시그니처·정렬 변경 금지**(`index-engine`·`toc-engine`·`cross-ref-engine`이 공유).
   - 토큰 판정: `hasNoteTokens` (현재 `document-engine.ts` 모듈 로컬 → **`document-walker.ts`로 이동해 공유**, WU-A).
   - 엔진 트리 순회: `scanStandaloneEngines`의 순회 범위(프레임 재귀 + 표 rows→cells→cellFrame)를 공용 private 헬퍼로 추출해 양쪽이 공유(WU-B, 복사 금지).
   - 미주 동기화: `findSeparatorInBlock`·`stripPlainPrefix`·`buildEndnoteStoryFromMapped`·`mapEndnoteBlocksFromStory`·`patchEndnoteStoryBody`·`applyEndnoteStoryTextToRegistry` (`endnote-sync.ts`) — 빌드/역매핑 역함수 관계를 유지한 채 귀속 판정만 교정(WU-D).
   - 편집 계층: `EditManager.readFootnote`·`getNoteReferenceNumbers`·`_renumberAllNoteTokens`·`_commitDocumentMutation`·`_readFullDocument` (`edit-manager.ts`) — 다이얼로그는 `readFootnote` 계열만 소비(WU-F).
4. **무변경 Byte-Identity (G2)**: 각주/미주를 전혀 사용하지 않는 기존 문서, 그리고 **전체-children(완전 스냅숏) 입력에 대한 `computeDocumentNoteNumbers` 출력은 1바이트도 변하지 않는다.** 구현상 보장: pass-1(기존 데이터 걷기)은 그대로 두고 pass-2(엔진 보강)는 "pass-1이 방문하지 못한 항목"에만 기여하므로, 완전 스냅숏 입력에서는 pass-2가 구조적으로 공허(0건)다.
5. **타 기능 무영향 (금지 목록)**:
   - `collectTextFramesInReadingOrder`의 정렬·시그니처·반환 형태 변경 금지(TOC·색인·상호참조 공유).
   - `scanStandaloneEngines`의 arming 언어(behaviors) 변경 금지 — 공용 순회 추출 시 **기존 arming 테스트가 게이트**다.
   - `document.element._collectPagesData()` / frame `_rawData()` children 배제 계약 변경 금지(AGENTS "Engine-First" 전면 계약).
   - `_resolveFootnotes`가 `this.extractData`를 번호 입력으로 쓰도록 바꾸는 것 금지 — `extractData`는 layout 중 dirty 엔진에서 `DirtyPendingError`를 던지고 문서 전체 조립 비용이 매 레이아웃에 발생한다.
   - 미러의 `NoteItemData.content` **제자리(in-place) 갱신 계약 유지**(스레드 writeback identity — `endnote-sync.ts` `applyEndnoteStoryTextToRegistry` 문서 주석 참조).
   - `syncEndnoteStories`의 "무변경 시 입력 doc·스토리 객체 참조 그대로 반환" 계약 유지(`endnote-sync-typing.test.ts` "no churn" 케이스가 게이트).
6. **RULES.md / AGENTS.md 코드 규약**: `strict: true`, `any` 금지, type-first·arrow-first, 조건부 스프레드(`...(v !== undefined && { key: v })`), 명시적 반환 타입, 배럴 규약. 엔진 진단 로그는 engine 기존 관례 `console.warn('[tag] …')`(`bleed.ts`·`document-normalize.ts` 참조)를 따른다 — `console.log` 금지.
7. **검증 순서**: `packages/layout-element` `pnpm tsc --noEmit` + `pnpm vitest run`(전체) → **승인 후 `pnpm build`** → `packages/layout-editor` `pnpm tsc --noEmit` + `pnpm vitest run` → `apps/pdf-gen` `pnpm tsc --noEmit` + `pnpm vitest run`(footnote-pdf 포함) → `npx tsx scripts/verify-engine-node.mjs` + `scripts/verify-note-edit.mjs`. 커밋은 사용자 명시 요청 시에만.

---

## 1. 결함 분석 확정 사실 (2026-12-10 재현 기준)

### 1.1 결함 A — 번호 맵 이중 소스 비대칭 (원인 확정)

각주/미주 번호는 **동일 함수 `computeDocumentNoteNumbers`**로 산출되지만, 두 호출 경로가 **서로 다른 문서 스냅숏**을 전달한다:

| 경로 | 입력 스냅숏 | 결과 |
| --- | --- | --- |
| 커밋 측 (`EditManager._renumberAllNoteTokens` → `_commitDocumentMutation`) | `host.engine.extractData` — 중첩 frame children **포함** 전체 문서 | occurrence 정상 수집 → 본문 토큰 "1","2" 재번호 ✓ |
| 엔진 측 (`DocumentEngine._resolveFootnotes`) | `this._data` — `document.element._layoutStructure()`가 `_collectPagesData()`(=`page._rawData()` 수집, **frame children 배제 계약**)로 교체한 스냅숏 | **페이지 프레임 걷기가 스토리 소속 텍스트프레임을 발견하지 못함** → occurrence 0건 → `noteNumbers` 빈 맵 |

`note-numbering.ts`의 occurrence 수집(`computeDocumentNoteNumbers` 본문)은 `doc.pages` 프레임 걷기로 **스토리 내용을 "스토리 소속 프레임 발견"을 통해서만** 방문한다(`collectTextFramesInReadingOrder(page.children)` → `storyByFrameId.get(textFrame.id)` → `scanTokensInContent(story.content, …)`). 요소 경로 스냅숏에서는 프레임 children이 비어 있어 이 방문이 전수 실패한다. 반면 arming(`_resolveFootnotes`의 `affectedThreadKeys`는 `doc.stories.content` 직접 스캔, `scanStandaloneEngines`는 엔진 트리 직접 스캔)은 올바른 소스를 쓰므로 **블록은 생성되고 레지스트리(`footnotesById`)도 정상**이다 — 오직 번호 맵만 비는 것이다.

빈 맵은 소비 지점의 침묵 폴백으로 증상이 된다:

- `text-frame-engine.ts` `_measureFootnoteAt`: `ctx.footnotesById.get(id) ?? { id, content: "" }` + `ctx.noteNumbers.get(id)?.noteText ?? "1"`
- `text-frame-engine.ts` `getFootnotePrefix`: `ctx.noteNumbers.get(id)?.noteText ?? "1"`
- `table-story-engine.ts` (스트림 prefix 구성 2곳, `support.noteNumbers.get(id)?.noteText ?? "1"` 동형)

**재현 로그** (jsdom — 스토리 소속 텍스트프레임 문서에서 각주 2건 삽입 직후):

```
engine-data numbering: []                        ← 엔진 스냅숏 기준: 빈 맵
committed-doc numbering: [{"id":"fn-…","n":"1"}] ← 커밋 doc 기준: 정상
ctx noteNumbers: []   footnotesById: ["fn-…"]    ← 해석 컨텍스트: 번호 맵만 비고 레지스트리는 정상
본문 토큰: {"content":"2","footnoteId":"fn-…"}   ← 본문은 "2"
영역 블록 glyph: "1두번째설명" / "1첫번째설명"    ← 영역은 전부 "1"  ←== 결함 A 그 자체
```

**파생 결함**: `getFootnotePrefix`는 인컨텍스트 편집의 표시↔본문 오프셋 환산 prefix(`noteNumberText + separator` 길이)의 단일 소스다 — 번호가 2 이상인 노트에서 캐럿 오프셋 환산도 "1" 기준으로 깨진다. 결함 A를 고치면 자동 해소된다(WU-G에서 정합 단언).

**추가 확장 사실**: `document-engine.ts`의 스레드 writeback 미러 호출(`applyEndnoteStoryTextToRegistry(this._data, thread)`, 2247행 근처)도 같은 원인으로 요소 경로에서 `orderedEndnoteIds` 0건 → **미러가 항상 skip**된다(타이핑 캡처가 되지 않는 침묵 결함). WU-B에서 엔진 인자를 전달해 같이 해소한다.

### 1.2 결함 B — 미주 미러 귀속·보존 결함 (원인 확정)

`endnote-sync.ts`의 스토리→레지스트리 미러(`mapEndnoteBlocksFromStory` → `applyEndnoteStoryTextToRegistry`)의 두 결함:

1. **신규 미주 wipe**: 대응 스토리 블록이 아직 없는(생성 직후) 미주는 `mapped.set(id, [])`(빈 본문)로 매핑되고, `applyEndnoteStoryTextToRegistry`가 **레지스트리 본문을 `""`로 제자리 덮어쓴다.** 사용자가 방금 다이얼로그/생성 커밋으로 넣은 본문이 사라진다.
2. **번호 기반 블록 귀속**: 블록 귀속이 `freshPrefix`(현재 번호+separator) 일치 → 미달 시 "첫 separator까지 절단 흡수"로 판정된다. 새 참조가 **기존 참조 앞에** 삽입되어 호수가 밀리면, 기존 미주의 본문 블록이 새 미주(현재는 "1"번)로 **잘못 귀속**되고 기존 미주는 wipe된다.

**재현 로그** (jsdom — `insertEndnote('')` → 저장 → 두 번째 `insertEndnote('')`(기존 참조 앞 오프셋) → 저장):

```
step2 registry: [en1:"미주첫번째설명"]                                  ← 정상
step3 registry: [en1:"" ← wipe, en2:"미주첫번째설명" ← 본문 이동]        ← 결함 B (삽입 커밋 한 번으로 발생)
step3 story:   ["미주","\n","1"+sep,"미주첫번째설명","\n","2"+sep]    ← 2번 미주는 마커만 표시 (결함 B의 표면)
step5(렌더만): 변화 없음 — 미러가 다시 wipe하므로 자가 복구 불가
```

InDesign 표준 의미론: **번호는 참조 순서를 따라 재매겨지지만 본문은 노트에 귀속된 채 유지된다.** 사용자 관측 "생성 직후 마커만 표시, 다음 (편집/렌더)에 본문 반영"은 이 wipe/이동이 다이얼로그 재저장(`patchEndnoteStoryBody` 경로) 시점에 복구되면서 만들어진 현상이다.

### 1.3 각주 flavor에 대한 분석 결과 (범위 명시)

각주(footnote)는 미러 구조가 없으므로 결함 B의 소실 경로가 없다. 재현 결과 **각주 본문은 내용 커밋(`updateFootnoteContent`) 즉시 엔진 영역에 반영**된다(재현: 커밋 직후 glyph `"1"+sep+"첫번째설명"`). 툴바 생성 UX가 `insertFootnote('')`(빈 본문) → 다이얼로그 적용의 2단계이므로 **적용 전까지 영역에 마커만 보이는 것은 설계 동작**이다. 다만 다이얼로그가 노트를 React `pageData` prop(`documentMutation` → rAF 지연 `scheduleDataSync`로 갱신)에서 조회해, 커밋 직후 조회 시점에 노트가 없으면 `handleSave`가 `if (!note) return`으로 **조용히 no-op** 될 수 있는 클래스가 남는다 — WU-F가 이를 엔진 조회 소스화로 제거한다(관측 1의 잔여 의심 경로 소거).

---

## 2. 목표 (완료 판정 기준)

- **G1 (번호 단일 소스 정합)**: 동일 문서에 대해 커밋 경로(전체 스냅숏)와 엔진 경로(요소 스냅숏)의 `computeDocumentNoteNumbers` 출력이 동일하다 — 본문 참조 토큰·영역 블록 prefix·미주 스토리 prefix·`getFootnotePrefix`·pdf-gen 인쇄 글리프가 전부 동일 번호를 가진다.
- **G2 (무변경)**: 무각주 문서, 그리고 전체-children 입력에 대한 기존 산출이 1바이트도 변하지 않는다. 미주 "no churn" 참조 동일성 계약도 유지된다.
- **G3 (미주 본문 보존)**: 신규 미주 생성(참조 삽입 위치 무관) 시 기존 미주의 레지스트리 본문과 스토리 본문이 보존되고, 호수 변동은 번호 prefix에만 반영된다(본문 이동 금지).
- **G4 (미러 계약 분리)**: "대응 블록 부재"(레지스트리 보존)와 "빈 본문 블록"(wipe — 사용자의 본문 삭제 존중)이 구분된다. 기존 6개 타이핑 지속 회귀(`endnote-sync-typing.test.ts`)는 전부 유지 통과한다.
- **G5 (진단)**: 번호 맵 미스 시 warn-once 진단이 발화한다 — 침묵 폴백(`?? "1"`)이 다시 결함을 숨기지 않는다.
- **G6 (다이얼로그 엔진 소스화)**: 노트 편집 다이얼로그의 노트 조회가 엔진 API(`readFootnote`/`readEndnote`)를 통해 즉시 커밋 상태를 읽는다(pageData 폴백 유지).
- **G7 (pdf-gen 패리티)**: 다중 각주의 영역 번호가 인쇄 출력(글리프)에 화면과 동일하게 반영된다.

---

## 3. WU 분해 (순서 엄수)

### 3.1 WU-A — `hasNoteTokens` 공용 이동 (`document-walker.ts`)

- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/document-walker.ts` — `export const hasNoteTokens = …` 추가(구현은 `document-engine.ts` 69행 근처의 기존 정의를 **그대로 이동** — 판정 언어 변경 금지)
  - [MODIFY] `packages/layout-element/src/engine/document-engine.ts` — 모듈 로컬 정의 제거, `import { hasNoteTokens } from "./document-walker"`로 교체(사용 지점 불변)
- **목적:** 결함 A의 pass-2(엔진 보강)와 기존 arming이 **동일 토큰 판정**을 공유한다(중복 구현 원천 차단). `document-walker.ts`는 이미 engine 배럴(`engine/index.ts` `export * from "./document-walker"`)에 노출되므로 배럴 변경 불필요.
- **검증:** `pnpm vitest run` 전체 통과(동작 무변경 — 이동만).

### 3.2 WU-B — `DocumentEngine` 노트 스캔 보강 (`document-engine.ts`)

- **[NEW private 헬퍼] `_visitTextFrameEngines(cb: (tf: TextFrameEngine, ctx: { pageIdx: number; readingKey: number[] }) => void): void`**
  - 순회 범위: `pageEngines` 순서(문서 페이지 순) × 프레임 재귀(`FrameEngine.childEngines`, 중첩 프레임 포함) × 표(`TableEngine.rowEngines → cellEngines → cell.frameEngine`) — **`scanStandaloneEngines`의 현재 순회 범위와 동일**(해당 함수를 이 헬퍼로 위임해 재작성한다).
  - `readingKey`(오름차순 비교용 평면 number 배열): 프레임 배열 레벨마다 `[top, left, 원본 children 인덱스]`를, 표 레벨은 `[rowIdx, cellIdx]`를 경로 순서로 이어붙인다. 값 공간은 `collectTextFramesInReadingOrder`의 정렬 키(`a.top ?? 0`, `a.left ?? 0`, 안정 정렬의 원본 배열 순서)와 동일하므로 **readingKey 사전식 순서 === 데이터 걷기의 DFS 방문 순서**가 성립한다(정렬 키·원본 인덱스를 그대로 재현하므로 동일 좌표 타이까지 완전 일치 — 별도 정규화 없음).
  - 프레임의 `top`/`left`는 `FrameEngine`의 기존 getter(`get top()`/`get left()`, `this._data.top/left`)로 읽는다(신규 접근자 불필요).
- **[MODIFY] `scanStandaloneEngines`**: 순회 로직을 `_visitTextFrameEngines` 위임으로 교체. **출력(arm 대상 id 목록)은 동일해야 한다** — 기존 arming 테스트(`footnote-layout.test.ts`·`table-story-footnote.test.ts`·`table-story-footnote-edit.test.ts`)가 게이트다.
- **[NEW public 메서드] `collectNoteScanSupplement(storyFrameIds: ReadonlySet<string>, visitedFrameIds: ReadonlySet<string>): NoteScanFrameEntry[]`**
  ```ts
  export type NoteScanFrameEntry = {
    /** 텍스트프레임 엔진 id */
    frameId: string;
    /** 문서 페이지 인덱스(pageEngines 순서 기준) */
    pageIdx: number;
    /** 데이터 걷기 정렬 키 경로(사전식 비교) */
    readingKey: readonly number[];
    /** 엔진 저장 컨텐츠(참조 뷰 치환 전 rawTextContent) */
    content: string | (string | TextInlineData)[];
  };
  ```
  - 포함 조건: `!visitedFrameIds.has(id) && (storyFrameIds.has(id) || hasNoteTokens(tf.rawTextContent))` — 스캔 비용을 토큰 보유 프레임으로 한정한다.
  - `NoteScanFrameEntry` 타입은 `document-engine.ts`에서 export(engine 배럴 경유).
- **[MODIFY] 스레드 writeback 미러 엔진 전달** (2247행 근처): `applyEndnoteStoryTextToRegistry(this._data, thread, this)` — 제3 인자는 WU-D에서 신설하는 선택 인자다. 이 호출은 `this._data`(요소 경로 스냅숏)를 쓰므로 엔진 전달이 필수다(§1.1 추가 확장 사실 해소).
- **검증:** `document-engine` 관련 기존 테스트 전체 + WU-G 통합 테스트.

### 3.3 WU-C — `note-numbering.ts` occurrence 수집 v2 (결함 A 근본 해소)

`computeDocumentNoteNumbers(doc, documentEngine?)` — **시그니처 불변**(모든 기존 호출 지점 그대로). 내부만 2-패스로 재구성한다:

1. **Pass 1 — 기존 데이터 걷기 (그대로)**: 현행 페이지 루프(`collectTextFramesInReadingOrder(page.children, …)` → 스토리 1회 방문(`visitedStories`) + standalone `scanTokensInContent`)를 **한 줄도 건드리지 않고** 유지하되, 방문한 standalone 텍스트프레임 id를 `visitedFrameIds: Set<string>`에 기록한다(방문 순서 = 걷기 순서 = occurrence 컬렉션 순서, 불변).
2. **Pass 2 — 엔진 보강 (신규)**: `documentEngine !== undefined`일 때만:
   - `storyFrameIds` = 미방문 스토리(`role` ∉ {`toc`,`index`,`endnote`}, `!visitedStories.has(threadKey)`, `hasNoteTokens(story.content)`)의 `textFrameIds` 합집합.
   - `supplement = documentEngine.collectNoteScanSupplement(storyFrameIds, visitedFrameIds)`.
   - **스토리 방문**: 미방문 스토리를 `textFrameIds`의 엔진 랭크(`(pageIdx, readingKey)` 사전식) **최솟값** 순으로 방문 — 기존 walk이 "읽기 순서상 첫 프레임 위치에서 스토리 전체를 1회 방문"하는 의미론과 동일하다. `scanTokensInContent(story.content, defaultPageIndex, story, sKey, documentEngine, occurrences)` 재사용 — `defaultPageIndex` = 랭크 최솟 프레임의 페이지. 랭크 산출 불가 프레임(비마운트)은 최솟값 계산에서 제외하고, 전체 프레임이 산출 불가면 스토리를 건너뛴다(현행 "배치 불가 스토리 미방문" 언어 보존).
   - **standalone 방문**: `supplement` 중 스토리 소속(`storyByFrameId`)이 아니고 방문 이력도 없는 항목을 `(pageIdx, readingKey)` 순으로 방문 — `scanTokensInContent(entry.content, entry.pageIdx, undefined, "frame:" + entry.frameId, documentEngine, occurrences)` — 스토리 키는 현행 standalone 규약(`frame:${id}`) 유지.
   - **방출 순서**: pass-1 방문(걷기 순서) → pass-2 방문(랭크 순) → **기존 stable sort by `pageIndex` 그대로** → 기존 카운터 루프 그대로.
   - **상호배타성 근거**: 입력 스냅숏은 두 형태만 존재한다 — 전체-children(커밋·엔진 네이티브: pass-1이 전량 방문, pass-2는 중복 0건 → 출력 기존과 동일) / 요소 경로(프레임 children 전무: pass-1이 standalone·스토리 전부 미발견, pass-2가 전량 공급). `visitedFrameIds`·`visitedStories` 중복 방지가 혼합 입력까지 안전하게 만든다.
3. **변경 금지**: `scanTokensInContent`(토큰→occurrence 변환, 페이지 해석), `occurrences.sort`(stable by pageIndex), 카운터 루프(스토리 리스타트·`restartEvery`·prefix/suffix), `substituteNoteReferences`.
4. `_resolveFootnotes` 호출부는 **변경 없음**(이미 `computeDocumentNoteNumbers(this._data, this)` — 함수가 요소 스냅숏에 강건해진다).

### 3.4 WU-D — `endnote-sync.ts` 미러 근본 수정 (결함 B 해소)

1. **[MODIFY] `mapEndnoteBlocksFromStory` — identity 예약 + no-block/null 계약**
   - 반환 타입: `Map<string, InlineItems | null>` — `null` = "대응 블록 없음"(레지스트리 보존), `[]` = "빈 본문 블록"(wipe 존중). 기존 `[]`-만 맵에서 `null`/`[]` 이원화가 핵심 계약 변경이다.
   - **identity pre-pass**: 커서 순회 전에 각 블록이 "헤드"(임의 id의 `freshPrefix`와 일치하거나 `findSeparatorInBlock`으로 접두 절단 가능 — 기존 `stripPlainPrefix`/`findSeparatorInBlock` 재사용)인지 검사하고, 절단된 본문이 **어떤 id의 레지스트리 `NoteItemData.content`와 정확히 일치**(파일 기존 비교 관례 — 평문+런 직렬 동등)하면 해당 블록을 그 id에게 **예약**한다(동시 다발 시 `ids` 순서상 첫 id). 예약은 "본문이 노트에 귀속된다"는 InDesign 의미론의 식별자다 — 번호 밀림에도 본문이 노트를 따라간다.
   - **커서 순회(기존 구조 유지)**: 각 id 차례에 (a) 그 id의 예약 블록이 있으면 커서를 그 블록으로 옮겨 claim(+ 기존 연속 블록 흡수 루프: 다음 id의 freshPrefix/separator 포함 블록에서 정지 — 그대로), (b) 예약 없으면 기존 판정(freshPrefix 일치 → 절단 할당, 미달 → stale-prefix separator 절단)을 **커서 위치에서 수행하되, 대상 블록이 '다른 id의 예약'이면 claim 금지**(그 id는 no-block → `null`), (c) 커서 소진 시 `null`.
   - 재현 케이스 검증(구현 후 §3.4.1): registry [en1:"A"], 신규 en2(빈) + 블록 [`"1"+sep+"A"`]에서 en2의 freshPrefix `"1"+sep`가 일치해도 해당 블록은 en1 예약 → en2는 `null`(레지스트리 `""` 보존), en1이 claim → 재빌드 시 `en2="1"+sep`(빈), `en1="2"+sep+"A"` ✓.
2. **[MODIFY] `applyEndnoteStoryTextToRegistry(doc, story, documentEngine?)`** — 제3 선택 인자 추가, 내부 `computeDocumentNoteNumbers(doc, documentEngine)`로 전달. `null` 매핑 id는 **레지스트리 쓰기를 건너뛴다**(기존 "빈 본문 → `""` wipe"는 `[]`일 때만). 제자리(in-place) `content` 갱신 계약은 유지.
3. **[MODIFY] `syncEndnoteStories(doc, documentEngine?)`** — 제2 선택 인자 추가. **미러 순서 반전**: 기존 "미러 → 빌드 → 비교"를 **"빌드(레지스트리 기준) → 비교 → (동일하면 미러 skip, 기존 스토리 객체 참조 유지) → (상이하면 미러(타이핑 캡처) → 재빌드"**로 교체한다. 타이핑 divergence가 없는 구조적 커밋(생성·재번호·옵션 변경)은 미러 자체를 우회하므로 결함 B의 발화 경로가 원천 제거된다. "무변경 시 `doc` 참조 그대로 반환" 계약 유지.
4. **[MODIFY] `patchEndnoteStoryBody`**: 대상 미주 외 id의 본문 폴백을 `mapped.get(id) ?? []`에서 "`null`이면 **레지스트리 content**"로 교정 — no-block 미주의 본문이 재빌드에서 소실되던 마지막 경로를 막는다.
5. **호출부 정리**: `insertEndnote`/`updateEndnoteContent`/`updateEndnoteOptions`/`convertFootnotesToEndnotes`/`convertEndnotesToFootnotes`의 `syncEndnoteStories(…)`는 전체 스냅숏을 전달하므로 엔진 인자 없이 그대로(호환) — 문서 주석으로 "전체 스냅숏 입력은 엔진 불필요"를 명시한다. 엔진 인자가 필요한 유일한 호출부는 WU-B의 writeback이다.

### 3.4.1 WU-D 검증 — `endnote-sync-typing.test.ts` 확장

- 기존 6케이스(삽입 비소거·writeback 미러·no churn 참조 동일성·본문 삭제 wipe·다중 문단 보존·story 스코프 분리)는 **수정 없이 전부 통과**해야 한다(신규 알고리즘이 기존 언어를 보존하는지의 게이트).
- [NEW] "신규 미주를 기존 참조 앞에 삽입해도 기존 본문이 노트에 귀속 유지된다" — §1.2 재현 step3 시나리오(레지스트리 [en1:"A"] + en2 신규, 블록 `"1"+sep+"A"`)의 순수 함수화: `syncEndnoteStories` 결과 레지스트리 [en1:"A", en2:""], 스토리 `…,"1"+sep, …,"2"+sep+"A"` 순 단언.
- [NEW] "생성 직후(블록 부재) 미주의 레지스트리 본문이 wipe되지 않는다" — registry [en1:"A", en2:"B"], 스토리에 en1 블록만 존재 → sync 후 en2.content === "B" 유지 단언(현행이 `""`로 wipe하던 경로).

### 3.5 WU-E — 번호 맵 미스 폴백 진단화 (`footnote-layout.ts` + 소비 지점)

- **[NEW export]** `footnote-layout.ts`:
  ```ts
  export const warnUnresolvedNoteNumber = (footnoteId: string, site: string): void => { /* module-level Set으로 id+site warn-once, console.warn('[note-numbering] …') */ };
  ```
- **[MODIFY]** 4개 소비 지점에 warn 삽입(렌더 동작은 유지 — 우아한 강등: 마커만 그리는 현행 폴백 값 `"1"`/빈 본문은 그대로 두되, 이제 결함이 조용히 넘어가지 않는다):
  - `text-frame-engine.ts` `_measureFootnoteAt` — `footnotesById` 미스(placeholder 노트) 시 `site:'measure-note'`, `noteNumbers` 미스 시 `site:'measure-number'`
  - `text-frame-engine.ts` `getFootnotePrefix` — `noteNumbers` 미스 시 `site:'prefix'`
  - `table-story-engine.ts` — 스트림 prefix 구성 2곳(`support.noteNumbers.get(id)?.noteText ?? "1"` 동형 지점) `site:'table-stream'`
- 진단 레벨이므로 테스트는 warn 발화 여부를 단언하지 않는다(vitest 콘솔 오염 방지) — 대신 WU-G 정합 테스트가 "맵 미스 상태 자체"를 제거한다.

### 3.6 WU-F — 노트 편집 다이얼로그 조회 엔진 소스화 (`packages/layout-editor`)

- **[MODIFY] `src/edit/edit-manager.ts`**: `readEndnote(endnoteId: string): NoteItemData | undefined` 신설 — `readFootnote`(7702행 근처)와 완전 대칭(`doc.endnotes` 조회, `_readFullDocument` 재사용, "불변 스냅숏" 주석 동일).
- **[MODIFY] `src/components/dialog/footnote-edit-dialog.tsx`**: 노트 조회를 `editManager ? (isEndnote ? editManager.readEndnote(footnoteId) : editManager.readFootnote(footnoteId)) : 기존 pageData 조회`로 교체. `handleSave`·`useEffect` 의존은 `note` 식별만으로 유지(`pageData` prop은 폴백·하위호환으로 남긴다). `useEditManagerContext` 재사용(이미 주입됨).
- **범위:** 다이얼로그 1개 + 매서드 1개. 런 조작(`spliceNoteContent`/`updateFootnoteContent`/`updateEndnoteContent`)은 **기존 커밋 단일 경로 그대로**(재사용 규칙 3).
- **검증:** `long-doc-ui.test.tsx`·`note-edit-dialog-entry.integration.test.tsx` 기존 케이스 통과 + [NEW] "생성 커밋 직후(React pageData 갱신 전) 즉시 저장해도 커밋이 발생한다" 케이스(엔진 조회 경로 단언).

### 3.7 WU-G — 테스트 (결함 재현의 영구 회귀 고정)

- **[NEW] `packages/layout-element/src/edit/note-area-numbering-element-path.test.ts`** (jsdom — §1 재현 스크립트의 정식화, `note-edit-manager.test.ts`의 jsdom 셋업·문서 팩토리를 재사용해 작성):
  1. **스토리 소속 tf(중첩 프레임) 문서에서 각주 2건**: 본문 토큰 저장값 `"1"`,`"2"` ↔ 영역 블록 glyph prefix `"1"`,`"2"` 정합(결함 A 회귀) + `engine.getFootnotePrefix(id).noteNumberText` 동일(G1·인컨텍스트 파생).
  2. **standalone(비-스토리) tf 문서에서 동일 정합**.
  3. **미주 생성 시퀀스**: `insertEndnote('')` → `updateEndnoteContent` → 2차 `insertEndnote('')`(기존 참조 **앞** 오프셋) → `updateEndnoteContent` — 전 단계 레지스트리·스토리 단언(결함 B 회귀, §1.2 로그 기대치).
  4. **미주 append-after 시퀀스**: 2차 미주를 기존 참조 **뒤**에 삽입 → 기존 본문 보존 + 신규 미주 블록 정상.
  5. **번호 재시작 옵션 회귀**: `restartEvery: 'page'` 등 기존 옵션 언어가 요소 경로에서도 동일(엔진·커밋 경로 산출 일치) 단언 1건.
- **[MODIFY] `endnote-sync-typing.test.ts`** — §3.4.1의 2 신규 케이스.
- **[MODIFY] `note-numbering.test.ts`** — [NEW] 다중 스토리가 한 페이지에 인터리브된 전체-children 문서에서 스토리 방문 순서(읽기 순서)를 핀하는 케이스 — pass-1 무변경의 명시적 보증(byte-identity).
- **[MODIFY] `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts`** — [NEW] 각주 2건 fixture로 인쇄 글리프의 영역 번호 `"1"`,`"2"`가 화면 glyph 산출과 동일함을 단언(G7; 기존 footnoteRules 좌표 케이스 유지).
- **유지 목록(회귀 게이트)**: `footnote-layout.test.ts`·`table-story-footnote.test.ts`·`table-story-footnote-edit.test.ts`·`note-edit-manager.test.ts`·`note-text-controller.test.ts`·`long-doc-edit-commands.test.ts`·`long-doc-remove.test.ts`·`note-numbering.test.ts`·`endnote-sync-typing.test.ts` 전부, layout-editor 다이얼로그 테스트 전부.

### 3.8 WU-H — 문서 갱신 (완료 조건)

- `packages/layout-element/docs/ENGINE.md` §29: (a) 번호 매김 소스 통합(데이터 걷기 pass-1 + 엔진 보강 pass-2 상호배타 계약, `readingKey` 정의) (b) 미주 스토리↔레지스트리 미러 계약(identity 예약·null/[] 이원화·no-churn 참조 동일성) (c) 결함 해소 기록(본 계획서 링크).
- `packages/layout-element/docs/API.md`: `EditManager.readEndnote`·`DocumentEngine.collectNoteScanSupplement`·`NoteScanFrameEntry` 신규 공개면 추가(해당 문서의 기존 섹션 서식 확인 후).
- 미러 제자리 갱신 계약·writeback 엔진 전달은 `ENGINE.md` §29에 함께 기록한다.

---

## 4. 검증 (계획 수준 계약)

1. **엔진 순수성**: 신규/수정 엔진 파일(`note-numbering.ts`·`document-engine.ts`·`endnote-sync.ts`·`footnote-layout.ts`)에 `window`/`document`/`HTMLElement` 참조 0건 — `npx tsx scripts/verify-engine-node.mjs` PASS.
2. **타입 체크·테스트**: §0.7 순서대로 `pnpm tsc --noEmit` + `pnpm vitest run` — layout-element(전체) → **승인 후 build** → layout-editor → pdf-gen(footnote-pdf 포함).
3. **인컨텍스트 각주 경로 회귀**: `scripts/verify-note-edit.mjs` (21항목) PASS — prefix 정합 파생 효과 확인.
4. **Byte-identity (G2)**:
   - 무각주 문서: 기존 전체 테스트 통과가 게이트(각주 인프라 미사용 문서의 직렬화·렌더·PDF 산출 무변경은 현행 테스트가 이미 고정).
   - 전체-children 입력: `note-numbering.test.ts` 전체 + [NEW] 인터리브 핀 케이스 + `footnote-layout.test.ts` e2e(DocumentEngine 네이티브 경로) — pass-2 공허(0건)로 동일 출력.
5. **경로 정합 (G1)**: WU-G 3.7-1/2/5의 "본문 토큰 ↔ 영역 prefix ↔ getFootnotePrefix ↔(pdf-gen) 인쇄 글리프" 동일 번호 단언.

---

## 5. 리스크 및 금지 사항

- **금지 — 공유 워커**: `collectTextFramesInReadingOrder` 시그니처·정렬·반환 변경 금지(TOC·색인·상호참조 공유 소비자). `readingKey`는 엔진 트리에서 **독립 산출**하며, 값 공간 일치는 테스트(3.7-1)로 고정한다.
- **금지 — arming 언어**: `scanStandaloneEngines`의 arm 판정 변경 금지. 공용 순회 추출은 출력 동일성을 전제로 하며 기존 arming 테스트가 게이트다.
- **금지 — 스냅숏 계약**: `_collectPagesData`/frame `_rawData()` children 배제 계약, `_resolveFootnotes`의 `this._data` 입력, `computeDocumentNoteNumbers` 시그니처 — 전부 불변. `extractData` 기반 번호 입력 대체 금지(§0.5).
- **금지 — 미러**: `buildEndnoteStoryFromMapped`/`mapEndnoteBlocksFromStory` 역함수 관계 재설계 금지(귀속 판정만 교정). `syncEndnoteStories`의 무변경 참조 반환 계약·`NoteItemData` 제자리 갱신 계약 유지. 스토리에 id 마커를 심는 식별자 추적 금지(데이터 모델 오염).
- **readingKey 산출 주의**: 표 셀 내부는 정렬 키가 없다(구조 순서 rowIdx/cellIdx) — 프레임 배열 레벨만 `(top, left, idx)` 키를 갖는다. 엔진 순회와 데이터 걷기의 방문 순서가 이 키 공간에서 동일함이 3.7 테스트의 핵심 단언이다.
- **성능**: pass-2는 `hasNoteTokens` 게이트로 토큰 보유 프레임만 스캔하고, 전체-children 입력(커밋·엔진 네이티브)에서는 보강 요청이 구조적으로 0건이다 — 기존 무각주 문서의 레이아웃 비용은 변하지 않는다.
- **미러 재빌드 참조**: sync의 "기존 스토리 객체 재사용" 판정은 현행 `JSON.stringify` 비교 관례를 유지한다(신규 비교기 금지).

---

## 6. 완료 체크리스트

1. [ ] WU-A~C: layout-element `pnpm tsc --noEmit` 0 + `pnpm vitest run` 전체 통과(신규 element-path 회귀 포함) — 결함 A 소거(G1·G2·G5)
2. [ ] WU-D: `endnote-sync-typing.test.ts` 기존 6 + 신규 2 전부 PASS — 결함 B 소거(G3·G4)
3. [ ] **승인 후 `pnpm build`** → WU-F layout-editor `pnpm tsc --noEmit` 0 + `pnpm vitest run` PASS(G6)
4. [ ] apps/pdf-gen `pnpm tsc --noEmit` + `pnpm vitest run` — footnote-pdf 번호 패리티 PASS(G7)
5. [ ] `verify-engine-node.mjs` + `verify-note-edit.mjs` PASS
6. [ ] WU-H 문서 갱신 완료(ENGINE.md §29·API.md)
7. [ ] §1.3 각주 flavor: 3.7 테스트로 "본문 커밋 즉시 반영"이 고정됨을 확인 — 잔여 지연 관측 시 앱 표면 후속 조사로 분리 보고
8. [ ] 커밋은 사용자 명시 요청 시에만
