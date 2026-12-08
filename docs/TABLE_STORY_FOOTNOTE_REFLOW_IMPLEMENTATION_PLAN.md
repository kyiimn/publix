# 표 스토리 각주 밀림 이월(Table Story Footnote Reflow) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 표 스토리(다중 프레임/다중 페이지에 걸친 표)에서 **각주 영역에 밀린 셀 본문의 조각(프래그먼트) 간 이월**과 **조각 분배(측정·파티셔닝)에 각주 밴드 반영**, **조각 간 분할 각주 carry 체인**
> **대상 패키지:** `packages/layout-element`(`table-story-engine.ts`, `document-engine.ts`), `packages/layout-element/docs`
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) WU-NOTE-2 · [`docs/ENGINE.md` §29](../packages/layout-element/docs/ENGINE.md) · `packages/layout-element/src/engine/table-story-engine.ts`(현행)
> **상태:** 2026-12-08 검증 시 문서화된 제1 한계(표 셀 조각 간 이월)의 해소 계획. **이 페이지/프레임 각주는 이미 완성** — 이 계획은 표 스토리 조각 간에만 남은 격차를 닫는다.
> **전제:** `pnpm build`(layout-element dist 재빌드)는 사용자 승인 필요 — 승인 없으면 downstream 검증은 미완료로 보고.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **근사 구현 금지**: 셀 본문이 각주에 밀려도 "측정 높이에 두껍게 더한다"는 식의 고정 여유 근사 금지. 반드시 **측정 프레임의 셀 텍스트 엔진에 실제 각주 문맥을 주입**하고, 셀 본문+밴드의 실제 합성 높이로 행 자연 높이를 산출한다.
2. **엔진-우선**: 측정·파티셔닝·carry 전달은 전부 `src/engine/table-story-engine.ts`+`document-engine.ts`(DOM-free)에서 수행한다. DOM/앱 계층에서 배치 수학을 넣지 않는다.
3. **중복 구현 금지**: 각주 밴드 높이 계산은 기존 `solveColumnWithFootnotes`/`solveSpanningFootnotes`(footnote-layout.ts)를 재사용한다(셀 엔진을 한 개 컬럼으로 조판하는 기존 경로). 셀 본문+밴드 합성 높이는 기존 `TextFrameEngine.measureContentHeightMm()`의 측정 앵커 계약(측정 중 = 본문 바로 아래 성장)이 이미 처리하는 것을 그대로 소비한다.
4. **무변경 byte-identity**: 각주가 문서에 **하나도 없으면** 기존 표 스토리 분해 결과와 1바이트도 달라지지 않아야 한다(`table-story-engine.test.ts` 15건이 회귀 게이트).
5. **검증 명령**: `packages/layout-element`에서 `pnpm tsc --noEmit` + `pnpm vitest run`(table-story-engine.test.ts 포함 전체) + `pnpm build`(승인 후). `apps/pdf-gen` `pnpm tsc --noEmit` + `pnpm vitest run`(dist 재빌드 후).
6. **커밋**: 사용자 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- `src/engine/table-story-engine.ts`: `layoutTableStories(tableStories, findFrameById, resources, docStyle)` —
  1) 헤드 프레임 폭 기준 마스터 표 자연 행 높이 **2-Pass 측정**: `measureFrame = FrameEngine.create(measureFrameData, headFrame.parent)`(높이 `MEASURE_FRAME_MAX_HEIGHT_MM = 10_000`, `rowSizing: 'natural'`)을 만들고 셀 텍스트 엔진을 조판해 `gridResolution.rowHeights` 산출. **측정 프레임의 셀 엔진에는 각주 문맥이 주입되지 않는다** → 셀 본문이 각주 밴드에 밀려도 측정 높이에 반영되지 않음.
  2) `partitionTableRows`(행 79)로 행을 조각에 배분, `buildTableFragmentData`(행 329)로 조각 표 데이터 조립, 실제 조각 프레임 배치. `_fragmentCellMap: TableFragmentCellMapping`, `_fragmentFrameMap`에 조각↔셀 매핑 기록.
- `src/engine/document-engine.ts` `layout()` 순서: `_layoutThreads()` → `_layoutTableStories()` → `resolveDocumentListCounters()` → `_resolveFootnotes()`. `_resolveFootnotes`가 실제 셀 엔진들에 `setFootnoteContext` + `layoutText()`를 수행(2026-12-08 패치) — 이 때문에 밴드는 렌더되지만, **조각 분배(행 높이·행 배분)는 밴드 이전 측정값** → 밀린 라인은 그 조각 셀에서 오버셋으로 남는다.
- 각주 인프라(이미 구현됨): `TextFrameEngine.setFootnoteContext(ctx)` · `TextFrameFootnoteContext { footnotesById, noteNumbers, endnoteNumbers, options, endnoteOptions, carryFrom }` · `TextFrameEngine.footnoteCarryOut` · 측정 중 앵커 규약(`_isMeasuringContentHeight` → 본문 바로 아래 성장, `measureContentHeightMm()`이 밴드 합산) · `FootnoteCarryOver`pull-up(`carryFrom`).
- 미해결 상태의 사용자 가시화: 프리플라이트 `text-overset`이 셀 오버플로를 경고(셀은 프리플라이트 컨텍스트에 포함 — `tableContext`).

---

## 2. 목표 정의 (완료 판정 기준)

- **G1 (측정 반영)**: 각주가 있는 셀의 자연 행 높이 = `셀 본문 높이(밴드 축소 반영) + 밴드 점유 높이`. 측정 결과가 `gridResolution.rowHeights`에 그대로 반영된다.
- **G2 (조각 배분 반영)**: 밴드로 늘어난 행 높이로 인해 조각 배분이 자연히 조정된다(행이 다음 조각으로 밀리는 것은 기존 파티셔닝 수학이 처리 — 측정값만 정확해지면 됨).
- **G3 (조각 간 carry)**: 조각 경계에서 분할 각주가 이어질 때(`allowSplitFootnotes: true`이고 셀 본문이 조각 경계를 넘나 드나), 조각 i의 마지막 셀 엔진 `footnoteCarryOut`이 조각 i+1의 대응 셀 엔진 `carryOverIn`으로 전달되고 `continuationRuleAbove`가 그려진다.
- **G4 (무변경 동일성)**: 각주/미주가 없는 문서에서 어떤 산출(행 높이·조각 수·printPostData)도 변경 전과 동일.
- **G5 (검출 유지)**: 실패 가능 상황(밴드가 셀 높이를 초과 등)은 여전히 프리플라이트 `text-overset`/`footnote-overset`으로 보인다.

---

## 3. WU-0 — InDesign 토표 셀 각주 동작 확인 (연구, 코드 수정 없음)

- Adobe Help(InDesign, "Create footnotes" — `helpx.adobe.com/indesign/using/footnotes.html`)에서 **표 셀 안의 각주가 셀 하단에 붙는지** 확인한다(2026-12-08 기준 구현은 셀 하단 밴드이며 이는 셀-로컬 각주 처리이므로 유지 전제).
- 확정 결과를 `docs/ENGINE.md` WU-F 문단에 한 줄 기록. InDesign이 다르면(예: 페이지 하단 이월) 이 계획의 착수 전에 계획 수정이 필요 — 임의 확정 금지.

## 4. WU-A — 문맥 공급자 파라미터 (`table-story-engine.ts`)

**파일:**
- [MODIFY] `packages/layout-element/src/engine/table-story-engine.ts`
- [MODIFY] `packages/layout-element/src/engine/document-engine.ts`

```ts
import {
  measureFootnoteWithEngine, // 불필요 — 재사용은 TextFrameEngine solve 쪽에서 함
  type FootnoteCarryOver,
} from "./footnote-layout";
import type { TextFrameFootnoteContext } from "./text-frame-engine";

/** 표 스토리 조각 배치에 주입되는 각주 문맥 묶음 (DOM-free). */
export type TableStoryFootnoteSupport = {
  /** 기본 각주 문맥 구성에 쓰는 재료 (DocumentEngine._resolveFootnotes가 이미 계산한 것) */
  footnotesById: ReadonlyMap<string, NoteItemData>;
  noteNumbers: ReadonlyMap<string, ResolvedNoteNumber>;
  endnoteNumbers: ReadonlyMap<string, ResolvedNoteNumber>;
  options: FootnoteOptions;
  endnoteOptions: EndnoteOptions;
  /** 조각 인덱스 → 해당 조각 첫 셀에 이월된 분할 각주 (DocumentEngine이 패스 간 채움) */
  carryInByFragment: ReadonlyMap<number, FootnoteCarryOver>;
  /** 조각 배치가 끝나면 DocumentEngine이 이월분을 수집해 다음 재배치 후보로 쓴다 */
  onFragmentLaidOut: (fragmentIndex: number, carryOut: FootnoteCarryOver | undefined) => void;
};
```

- `layoutTableStories(...)` 시그니처에 5번째 선택 인자 `footnotes?: TableStoryFootnoteSupport` 추가. `undefined`(또는 `carryInByFragment.size === 0 && footnotesById.size === 0`)면 **현행 경로 그대로**(G4).
- 헬퍼(모듈 내부):

```ts
const buildCellContext = (support: TableStoryFootnoteSupport): TextFrameFootnoteContext => ({
  footnotesById: support.footnotesById,
  noteNumbers: support.noteNumbers,
  endnoteNumbers: support.endnoteNumbers,
  options: support.options,
  endnoteOptions: support.endnoteOptions,
});
```

## 5. WU-B — 측정 프레임 셀 엔진 문맥 주입

- `layoutTableStories`의 측정 프레임(`measureFrame`) 조판 직후, `measureFrame.childEngines`에서 `TableEngine`을 찾고 `rowEngines → cellEngines → cellEngine.frameEngine`(=`TextFrameEngine`)을 순회해 `setFootnoteContext(buildCellContext(support))`를 호출한다(`footnotes?.footnotesById.size > 0 || carryInByFragment.size > 0`일 때만).
- `TextFrameEngine.setFootnoteContext`는 문맥이 **변경된 경우에만** 캐시를 무효화한다(2026-12-08 패치 — `_footnoteContextEquals`) — 측정 프레임은 매번 새 엔진이므로 항상 적용됨.
- 측정 앵커: 셀 엔진 `layoutText()`는 `layoutText()` 내부 `_solveFootnotesForColumns`에서 `_isMeasuringContentHeight`를 보지 않는다 — 측정 프레임은 `measureContentHeightMm()`을 거치지 않고 직접 조판된다. 따라서 밴드 앵커링은 셀 엔진의 `solveColumnWithFootnotes` 결과가 이미 "컬럼 하단" 기본이므로(G1의 합성 높이 = 본문+밴드) **그대로 정확하다** — `measureContentHeightMm` 별도 호출 불필요. 셀 내용 높이 = (본문 라인들이 밴드 축소 상한 아래로 배치된 결과의 콘텐츠 하단) + `footnoteAreaResults.occupiedHeightMm`. 기존 `computeMaxColHeight` 계열의 **셀 컬럼 높이 측정 유틸이 TableStoryEngine에 이미 있는지 확인**(`heightsByContentWidth` 경로)하고, 없으면 `columnContents`에서 본문 하단 + 마지막 라인 `maxFontSize` 합산 + `footnoteAreaResults[0].occupiedHeightMm`(span 여부는 셀이 1열이므로 비span 경로)를 더하는 로컬 헬퍼를 `table-story-engine.ts`에 추가한다:
  - 이름 `measureCellContentHeightMm(cellEngine: TextFrameEngine): number` — 밴드가 있으면 `bodyBottomMm + occupiedHeightMm`, 없으면 기존 셀 높이 계산과 동일. **기존 행 높이 산출 코드와 중복되지 않게** 반드시 기존 셀 높이 산출 지점을 찾아 그 지점에서만 이 헬퍼를 적용한다.
- 결과: `resolvedRowHeights` 자체 수정 금지 — **셀 내용 높이 측정값**에만 밴드가 반영되도록 하고, `gridResolution.rowHeights`는 기존 흐름(측정 표 grid)에서 파생되도록 유지한다. 즉 밴드 반영은 셀 컨텐츠 높이에 들어가야 행 높이(=컨텐츠 높이 기반)로 전파된다.

## 6. WU-C — 실제 조각 셀 엔진 문맥 + carry 체인

- 실제 조각 배치 루프(`buildTableFragmentData` 후 프레임 배치)에서, 조각 i의 각 셀 텍스트 엔진에 대해:
  ```ts
  const carry = footnotes?.carryInByFragment.get(fragmentIndex);
  cellEngine.setFootnoteContext({
    ...buildCellContext(support!),
    ...(carry !== undefined && carry.cellFrameId === cellEngine.id ? { carryOverIn: carry } : {}),
  });
  cellEngine.layoutText();
  ```
  - `FootnoteCarryOver`에 `cellFrameId` 필드가 **없다** — carry는 "조각 내 마지막(또는 해당) 셀" 소속이다. 표의 carry는 셀-로컬이므로 **조각 경계에서 분할이 일어난 셀** = 조각 i의 마지막 셀(또는 분할된 행의 셀). WU-B/파티셔닝에서 정확한 셀 식별이 필요하면 `FootnoteCarryOver`에 `cellId?: string`를 추가(footnote-layout.ts의 `FootnoteCarryOver` 확장 — `solveColumnWithFootnotes`의 carry 생성부에서 `id`를 채운다). `carryOverOut`을 만든 셀 엔진 자신의 id를 기록하는 것이 정확하므로 `solveColumnWithFootnotes` 시그니처에 `ownerCellId?: string`를 추가하고 carry 생성시 첨부한다(하위 호환 — 옵셔널).
- 조각 i 배치 완료 후: 마지막 셀 엔진(또는 carry를 생성한 셀)의 `footnoteCarryOut`을 `support.onFragmentLaidOut(i, carry)`로 보고.
- 조각 간 carry 수신 조건: `carry.cellId === 조각 i+1의 대응 셀 id`(행이 조각을 넘어 분할된 경우에만 성립 — 아닌 carry는 버림).

## 7. WU-D — DocumentEngine 2-Pass 드라이버

**파일:** [MODIFY] `packages/layout-element/src/engine/document-engine.ts`

- `_resolveFootnotes`(2026-12-08 판)가 이미: 실제 셀 엔진 문맥 주입 + `layoutText()`를 수행한다. 이를 **두 단계로 재구성**한다:
  1. **1패스(기존)**: `layout()`에서 `_layoutTableStories()` → `_resolveFootnotes()`(문맥 주입 + 셀 relayout) — `computeDocumentNoteNumbers` 결과와 `footnoteOptions/endnoteOptions`를 이후 재사용하도록 필드에 캐시(`this._footnoteNumbersCache` 등, private).
  2. **2패스(새)**: `_resolveFootnotes` 말미에 조각 본 carry 후보가 있으면(= 표 스토리가 조각 분해 중이고 지원 맵에 셀 carry 가능성) `this._layoutTableStories()`를 **`footnoteSupport` 파라미터 포함으로 1회 재실행** — 이때 `carryInByFragment`는 1패스에서 수집된 carryOut(셀 id 일치 조건 통과분)으로 채운다.
  3. 패스 결과를 `onFragmentLaidOut`으로 수집해 **신규 carry가 전 조각을 통과할 때까지 반복은 상한 2회**로 제한(스토리 체인 수렴과 동일 원칙). 수렴 조건: 2패스에서 수집된 carryOut이 1패스의 것과 동일(id+fromLineIdx)이면 종료.
- `layout()`의 순서는 변경하지 않는다(재실행은 `_resolveFootnotes` 내부에서).
- **오버셋 보장**: `DirtyPendingError` — 재실행 전 `pe` 엔진들이 dirty일 수 있으므로 기존 `_layoutTableStories` 내부 흐름을 그대로 따른다(2026-12-08 패치에서 `pe.extractData` 읽기 문제를 피해 `this._data.pages` 데이터 순회를 쓰는 교훈 유지).

## 8. WU-E — 테스트

**파일:**
- [MODIFY] `packages/layout-element/src/engine/table-story-engine.test.ts` (기존 15건 유지 통과)
- [NEW] `packages/layout-element/src/engine/table-story-footnote.test.ts`

케이스:

1. **무변경 동일성**: 각주 없는 다중 조각 표 — `layoutTableStories` 결과(행 높이·조각 수·fragmentCellMap)가 기존과 동일(스냅샷 비교).
2. **밴드 측정 반영**: 셀 1개에 각주 1개(밴드 점유 2mm 수준) — 자연 행 높이가 밴드 합산만큼 증가(±1e-6).
3. **조각 밀림**: 셀 본문이 밴드로 인해 조각 용량 초과 → 해당 행이 다음 조각으로 배분됨(`partitionTableRows` 경유).
4. **조각 경계 분할 carry**: `allowSplitFootnotes: true`, 셀 본문이 조각 경계를 넘고 각주가 분할 → 조각 i+1 셀에 `isContinuation` 블록 + `continuationRuleAbove`.
5. **수렴 상한**: 2패스 중 carry 수집이 1패스와 동일 → 3패스 미실행(spy로 단언).

## 9. 위험 및 금지 사항

- **금지**: `FootnoteCarryOver` 전역 개조(필요 최소 `cellId?`만), `partitionTableRows` 수학 변경(측정값 입력 정확화만), DOM/앱 계층 개입, 무변경 경로 성능 저하(문맥 주입은 각주 존재 시에만).
- 표 자동 성장(`table-row-measure.ts`), 다중 페이지 분할(행 경계)과의 상호작용: 행 높이 측정 지점이 어디인지 먼저 grep(`heightsByContentWidth`, `gridResolution.rowHeights`)해서 **하나의 측정 지점만** 고쳐야 한다. 두 군데 이상 고치면 금칙 — 측정 지점 통합 후 진행.
- pdf-gen 패리티: 셀 밴드는 `buildTextFramePrintPostData`가 이미 지원(footnoteRules). 조각 간 carry는 셀 엔진 배치 결과에만 영향이므로 인쇄 경로 추가 수정 불필요를 `footnote-pdf.test.ts`에서 확인.

## 10. 완료 체크리스트

1. [ ] `pnpm tsc --noEmit` 0 에러
2. [ ] `pnpm vitest run` 전체 통과(기존 table-story 15건 포함)
3. [ ] `table-story-footnote.test.ts` 5케이스 PASS
4. [ ] `pnpm build`(승인 후) → `apps/pdf-gen` tsc+vitest 통과
5. [ ] `docs/ENGINE.md` §29 한계 문단 갱신(해소 표기)
6. [ ] 커밋은 사용자 명시 요청 시에만
