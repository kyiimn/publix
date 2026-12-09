# 표 스토리 각주 밀림 이월 — InDesign 네이티브 정합 개정 계획 (rev 2, 그린필드 에이전트 실행용)

> **작성일:** 2026-12-08 / **개정:** 2026-12-09 (rev 2 — InDesign 네이티브 정합 재설계)
> **개정 사유:** WU-0 InDesign 확인 결과(§3)에서 InDesign CC 2019+의 표 셀 각주는 **셀 하단 밴드가 아니라 표가 속한 프레임(텍스트 컬럼) 하단 스토리 스트림**에 배치됨이 확정되었다. 사용자 결정(2026-12-09): **목표는 InDesign 수준의 기능 구현**. rev 1의 셀 로컬 모델(구현 완료)을 **조각 프레임 하단 각주 스트림**으로 재설계한다.
> **대상 패키지:** `packages/layout-element`(`table-story-engine.ts`, `document-engine.ts`, `text-frame-engine.ts`, `footnote-layout.ts`, `table-engine.ts`, `paragraph-print.ts`, `components/layout/table.element.ts`), `packages/layout-editor`(프리플라이트 규칙 소비), `packages/layout-element/docs`
> **rev 1 구현 기록(동일 working tree):** 셀 간 조각 carry 체인(WU-A~E) 구현·전 테스트 통과(689/689). rev 2로 셀 간 carry/프레임 예산 반영 메커니즘은 **프레임 스트림 모델로 대체**되며, 셀 하단 밴드 모델은 **standalone(비-스토리) 표 프레임에 그대로 존속**한다 — InDesign의 "표를 자체 프레임에 두는" 패턴 등가(§29 기록)이므로 유지가 InDesign 정합과 모순되지 않는다.
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) WU-NOTE-2 · [`docs/ENGINE.md` §29](../packages/layout-element/docs/ENGINE.md) · `packages/layout-element/src/engine/table-story-engine.ts`(현행)
> **전제:** `pnpm build`(layout-element dist 재빌드)는 사용자 승인 필요 — 승인 없으면 downstream 검증은 미완료로 보고.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **근사 구현 금지**: 각주 스트림 높이는 실측 서브 엔진(`measureFootnoteWithEngine`)을 소비해 산출하고, 조각 배분은 실측 `bodyMaxBottomMm`으로 축소한다. 고정 여유 근사 금지.
2. **엔진-우선**: 스트림 해석·파티셔닝·carry 전달·렌더 기하 전량 `src/engine/`에서 수행(DOM-free). DOM은 엔진 산출을 표시만 한다.
3. **중복 구현 금지**: solver(`solveColumnWithFootnotes`)·각주 측정(`measureFootnoteWithEngine`)·글자 기하(`buildFootnoteGlyphAreas` 핵심부)를 재사용. 글자 기하 핵심부는 **추출 후 양쪽 경로가 공유**한다(복사 금지). 인쇄 글자 변환도 paragraph-print의 각주 섹션을 공유 함수로 추출해 재사용한다.
4. **무변경 byte-identity**: 각주 없는 문서(G4)와 **standalone 표 프레임**, 일반 스레드 텍스트 프레임의 산출은 전혀 변경되지 않는다.
5. **검증 명령**: `packages/layout-element` `pnpm tsc --noEmit` + `pnpm vitest run`(전체) + `pnpm build`(승인 후) → `apps/pdf-gen` tsc+vitest. `packages/layout-editor` `pnpm tsc --noEmit` + 프리플라이트 규칙 테스트.
6. **커밋**: 사용자 명시 요청 시에만.

---

## 1. 결정 기록

- **(사용자, 2026-12-09)** InDesign 네이티브 정합을 목표로 계획 개정 + 직접 구현 지시. 셀 하단 밴드 모델은 이행 전 사양으로 폐기(표 스토리 한정).
- **(WU-0 확정, ENGINE.md §29 WU-F 문단)** InDesign 표 각주 = 표가 속한 텍스트 프레임 하단 스토리 스트림(컬럼 하단), 넘칠 시 다음 스레드 프레임/컬럼으로 계속, 분할 시 continuation rule.
- **(엔진 대응)** 본 엔진에서 "표가 속한 텍스트 프레임" = 표 스토리 조각 프레임(`TableStoryEngine` 프레임). 따라서 InDesign 패리티 = **조각 프레임 하단 각주 스트림 + 조각 체인 carry + continuation rule**.

## 2. rev 2 목표 (완료 판정 기준)

- **NF1 (프레임 스트림 배치)**: 표 스토리 조각 프레임의 각주는 **프레임 콘텐츠 박스 하단**에 배치된다(셀 하단 밴드 아님). 조각 프레임의 콘텐츠 박스 안에서 표 행들이 `bodyMaxBottomMm` 이하로 배치되고, 그 아래 rule + 각주 블록이 배치된다. 셀 텍스트 엔진은 참조 마커만 렌더하고 밴드를 두지 않는다(`suppressFootnoteArea`).
- **NF2 (조각 배분에 스트림 반영)**: 각주 스트림이 컬럼 하단을 점유하면 해당 조각 프레임의 행 예산이 `bodyMaxBottomMm`으로 축소되어, 못 들어간 행은 블록(keepWithNext/rowspan 경계 스냅) 단위로 다음 조각 프레임으로 밀린다. 행 높이 자체는 순수 콘텐츠+참조 마커 뷰 측정값(셀 밴드 합산 없음).
- **NF3 (조각 체인 carry)**: 조각 i의 스트림에서 넘친 각주 라인은 조각 i+1의 스트림 첫 블록으로 이어지고(`carryOverIn`, `isContinuation` + `continuationRuleAbove`), 마지막 조각까지 이월이 안 끝난 잔여는 `TableFragmentPartition.carryOverUnplaced`로 노출되어 프리플라이트 `footnote-overset`이 검출한다(G5).
- **NF4 (무변경 동일성)**: 각주/미주가 없는 문서에서 행 높이·조각 수·`printPostData` 포함 전 산출과 **standalone 표 프레임 셀 밴드 경로**가 변경 전과 동일. rev 1 테스트 중 셀 밴드 시맨틱 케이스는 프레임 스트림 시맨틱으로 재작성(G4 케이스는 유지).
- **NF5 (렌더·인쇄 패리티)**: 프레임 스트림 각주는 DOM(`table.element`, rule+glyph)과 인쇄(`TableEngine.printPostData` — 표 엔트리에 `footnoteRules` 1건 + 각주 블록별 표준 `text-frame` 엔트리)로 렌더된다. canvas 경로는 표가 미지원이므로 해당 없음.
- **NF6 (범위 경계 — 한계의 명시적 관리)**: rev 2 구현 결과 확인된 한계는 아래 4건이며, **(a)·(c)는 WU-F8·WU-F9로 해소 완료(2026-12-09)**, (b)·(d)·standalone 밴드 유지는 근거가 명시된 계약/설계 결정이다. standalone(비-스토리) 표 프레임의 셀 하단 밴드 유지는 **설계 결정**(한계가 아님) — 근거와 함계 기록한다.
  - (a) **단일 carry → 해소 (WU-F8)**: 스트림 큐 solver(`solveStreamWithFootnotes`)로 다중 각주 큐 배치·분할·후속 이월이 체인된다. 잔여 미회수는 `carryOverUnplaced.footnoteIds`로 검출.
  - (b) **행 블록 원자성 (계약 고정 — 해소 대상 아님)**: 스트림 침식 시 row-span 블록 경계에서 스냅된다 — 본질적 정확성 제약(rowspan 블록이 프레임을 가르면 그리드가 깨진다; InDesign도 row-span 행의 페이지 분할을 방지).
  - (c) **인컨텍스트 캐럿 편집 → 해소 (WU-F9)**: `NoteEditHost` 연합(텍스트 프레임|표)으로 세션·커버리지·캐럿/선택 기하·타이핑 커밋이 조각 스트림 각주에서 동작한다. 스팬 클릭은 같은 자리의 인컨텍스트 편집으로 진입한다.
  - (d) **측정 계약 (계약 고정 — 해소 대상 아님)**: `measureContentHeightMm`의 `_columnBodyHeightMm` stash/restore — 잔존 본문 한계가 참조 라인을 가리는 것을 막는 측정 무선 컬럼 계약.
  - **standalone 표 밴드 유지 결정**: `rowSizing` 생략(fit-frame) 표는 행 높이가 프레임 콘텐츠 박스를 채워 프레임 하단 스트림 공간이 0 — 스트림 모델 전환 시 각주가 전부 미배치되어 **가시성 손실**이 된다. 셀 밴드는 각주를 참조 셀 아래 유지하는 등가 의미론(InDesign "표를 자체 프레임에 두는" 구성)이므로 standalone 표에 한해 셀 밴드를 유지한다; InDesign 네이티브 스트림은 표 스토리 조각에 완전 적용된다. WU-F9 이후 조각 스트림 각주도 인컨텍스트 편집 가능해 standalone↔story 간 편집 경로 차이가 소거된다.

## 3. InDesign 근거 (WU-0 확정 결과 — 코드 수정 없음, 이미 기록됨)

`docs/ENGINE.md` §29 WU-F 문단 참조. InDesign CC 2019+: 표 각주는 프레임 하단 스토리 스트림, 셀 하단 배치 아님. 본 계획은 이를 엔진 구조(조각 프레임 = 표를 담은 텍스트 컬럼)에 그대로 매핑한다.

## 4. WU-F1 — 셀 밴드 억제 플래그 (`text-frame-engine.ts`)

- `TextFrameFootnoteContext`에 `suppressFootnoteArea?: boolean` 추가.
- `_solveFootnotesForColumns()` 진단 최상단: 플래그가 있으면 `_footnoteAreaResults = []`로 귀환(본문 높이 제한 `_columnBodyHeightMm` 건드리지 않음). **참조 마커 뷰(`_applyFootnoteReferenceView`)는 `setFootnoteContext`에서 그대로 적용된다** — 마커가 셀 텍스트 흐름에 반영되어 셀 래핑·행 높이 측정이 마커 존재를 본다.
- `_footnoteContextEquals`에 플래그 비교 추가(무효화 누락 방지 — rev 1 carryOverIn 교훈과 동일).
- 조각 셀 엔진 무장은 전부 이 플래그 사용. `footnoteCarryOut`은 비어 있음(셀 밴드 없음) — 셀 간 carry 코드(carryOverIn/cellId/fragmentCarryKey 라우팅)는 표 스토리 경로에서 제거(standalone 셀·스레드 carryFrom pull-up 경로는 무변경).

## 5. WU-F2 — 조각 프레임 각주 스트림 해석 (`table-story-engine.ts`)

- `support`(rev 1의 **`carryInByFragment` 제거**)가 존재하고 스트림 해석이 가능하면(토큰 셀 존재 — document-engine 게이트 유지) 조각 배치를 **순차 파이프라인**으로 실행한다:
  1. 프레임 i의 남은 행 블록을 `partitionTableRows`(선택 옵션 `startBlockCount` 추가 → `TablePartitionResult.endBlockCount` 노출. 기본값 경로 byte-identical)로 프레임 콘텐츠 높이 예산에 배정한다.
  2. `solveColumnWithFootnotes`를 **행 유사-라인 입력**으로 호출한다(`footnote-layout.ts` 재사용 — 신규 solver 금지):
     - `columnHeightMm` = 프레임 콘텐츠 높이.
     - `bodyLines` = 배정된 행들: `{ lineIndex: 조각 내 행 위치, bottomMm: 행 누적 하단(머리글 포함 선형 Y), footnoteIds: 행의 셀들(masterColIndex 순)이 참조하는 각주 id(내용 순서, 중복 제거) }` — 참조 id는 조각 셀 엔진의 `rawTextContent`에서 footnoteId 토큰을 순서대로 수집한다(endnote는 밴드 대상 아님 — 기존 텍스트 프레임 `_collectBodyLineMetrics`와 동일).
     - `measureFootnote` = `measureFootnoteWithEngine`(폭=프레임 콘텐츠 폭, 밴드 하단 absTop 재측정 refine 포함 — 텍스트 프레임 `makeMeasurer`와 동일 로직).
     - `carryOverNote` = 직전 조각의 `carryOverOut`.
  3. solver 결과의 `bodyLineCount` < 배정 행 수면 행이 잘린 거다 — **블록 경계 스냅**: 잘린 행이 속한 블록부터 통째로 다음 프레임 승격, 줄어든 배정으로 solver 재호출(≤2회 — Pass 2 패턴과 동일). 확정 시 해당 프레임의 조각 행 집합·각주 스트림·`carryOverOut`이 최종.
  4. 스트림 결과를 조각 `TableEngine.tableFootnoteArea`(신규 getter 필드)로 설치: `{ result: FootnoteAreaResult, renderEngines: TextFrameEngine[] }` — 블록별 렌더 서브 엔진(가시 블록 텍스트 = 첫 블록 `prefix+note content`, 연속 블록 = 블록 라인 텍스트 재조합, 폭/스타일 = 밴드 측정과 동일) — 인쇄(`buildTextFramePrintPostData` 재사용)와 글자 기하 제공용.
- G4 경로(각주 없음)는 기존 병렬 파티션 경로 그대로(byte-identical).
- `TableFragmentPartition`에 `footnoteCarryUnplaced?: { footnoteId: string }` 추가(omit-when-undefined): 마지막 프레임 이후 승격 불가 잔여(carryOut 수신 조각 부재)만 기록 — 프리플라이트 소비(NF3).

## 6. WU-F3 — document-engine 드라이버 단순화

- 기존 2-Pass 수렴 루프·carry 라우팅(`_routeTableStoryFragmentCarries`, `tableStoryCarriesEqual`, `fragmentCarryKey`)은 **제거** — carry가 조각 순차 루프 내부로 이동했다. 드라이버는 토큰·잔존 게이트 통과 시 `_layoutTableStories(support)` **1회 재실행**만 한다.
- stale disarm(조각 셀 커밋) 경로는 유지(각주 삭제 시 `DirtyPendingError` 방지 — rev 1 테스트 승계).

## 7. WU-F4 — 글자 기하·인쇄 공유 추출 (`footnote-layout.ts`, `paragraph-print.ts`)

- `buildFootnoteGlyphAreas`(텍스트 프레임)의 블록 글자 기하 핵심부를 **`collectFootnoteGlyphAreasCore`** 로 추출 — 컬럼 배치(`colLeftMm/colWidthMm/rule/blocks`) + 글자 메트릭 제공자(TextFrameEngine) 입력. 텍스트 프레임 경로는 기존 시그니처 유지(내부 위임), 표 경로는 `buildTableFootnoteGlyphAreas(tableEngine)` 신설(단일 컬럼 영역, 메트릭 = 블록 렌더 서브 엔진).
- `paragraph-print.ts` 각주 섹션의 글자/장식 변환을 **공유 순수 함수**로 추출하고 표 인쇄에서 재사용한다. 리팩터는 기존 텍스트 프레임 출력과 byte-identical(기존 테스트가 회귀 게이트).
- `TableEngine.printPostData`: 표 엔트리에 `footnoteRules`(area rule 1건 — PrintPost 공용 필드) 추가 + 블록별 렌더 서브 엔진의 `buildTextFramePrintPostData` 엔트리 연접(점유 순서 = 블록 순서). 각주 없음 → 부가 항목 없음.

## 8. WU-F5 — DOM 렌더 (`components/layout/table.element.ts`)

- `table.element`가 소유 프레임 엔진의 글자 기하(`buildTableFootnoteGlyphAreas`)를 소비해 rule + glyph span을 shadow에 절대 배치한다(text-frame.element `_renderFootnoteAreas`의 정적 부분과 동일 형태 — glyph span 클릭 시 `footnote-click` 발행(다이얼로그 경로). 캐럿 편집은 NF6 후속).

## 9. WU-F6 — 프리플라이트 (`packages/layout-editor`)

- `footnote-overset.rule.ts`: `documentEngine.tableStoryResults`의 `carryOverUnplaced`를 "분할 잔여 미회수"로 검출(NF3). 기존 셀 밴드 검출(standalone 표) 무변경.

## 10. WU-F7 — 테스트 (`table-story-footnote.test.ts` 재작성)

1. **무변경 동일성(G4)** — rev 1 케이스 유지(스토리 결과·행 높이 동일).
2. **프레임 스트림 배치(NF1)** — 각주 참조 행이 있는 조각: 셀 `footnoteAreaResults` 비어 있음(마커 뷰만), 조각 `TableEngine.tableFootnoteArea`에 블록·rule 존재, 행 높이 = 순수 콘텐츠 측정(밴드 합산 없음), 표 총 하단 + 밴드가 프레임 하단 이내.
3. **조각 밀림(NF2)** — 스트림이 남은 예산을 침식해 행이 다음 조각 프레임으로 승격(각주 없으면 안 밀림 — 대조).
4. **조각 체인 carry(NF3)** — 마지막 조각에서 넘친 각주 라인이 다음 조각 첫 연속 블록 + `continuationRuleAbove`; 잔여 미회수 시 `carryOverUnplaced` 세팅.
5. **standalone 회귀(NF4)** — 비-스토리 표 + 셀 각주 → 셀 하단 밴드 기존 동작 그대로.

## 10b. WU-F8 — 다중 carry(스트림 큐 solver) — NF6(a) 해소

- `footnote-layout.ts`에 **스트림 큐 solver** `solveStreamWithFootnotes`를 신설한다. 계약(텍스트 프레임 solver와 다르다 — 대치가 아니라 별용):
  - 입력 `{ columnHeightMm, bodyLines(행 유사-라인), carryOverNotes[] , options, measureFootnote }`.
  - **큐 배치**: rule+gap 이후 각주 측정치를 참조 순서로 채워 넣고, 잔여 공간에서 첫 미완 각주의 라인 접두를 배치(분할), 그 뒤 각주 전체를 후속으로 이월한다.
  - **행 축소 재시도**: 본문 유사-라인이 밴드 하단 한계를 넘으면 행을 뒤에서 잘라 재시도하며(블록 스냅은 파이프라인 소유), solver는 하단 한계·수용 라인 수·블록·이월 목록을 반환한다.
  - 출력 `{ result: FootnoteAreaResult, carryOuts: FootnoteCarryOver[] }` — `carryOverOuts`의 원소 = 분할 잔여(`fromLineIdx = base + fitCount`) + 통째 이월(`Math.max(0, from)`).
- 기존 단일 solver는 스레드 텍스트 프레임 전용 경로로 **불변 유지**(byte-identity — 텍스트 프레임 배치 출력 무변경).
- 파이프라인(`planFootnoteFragmentStreams`)은 solver를 큐형으로 교체하고, 조각 간 carry 목록 전체를 전달·수집한다. 구제 이월(rescue)은 이 목록에 누적 병합된다(단일 구제 → 다중 구제).
- `resolveStreamPlacedCarry`는 목록 형태로 확장 — carry 수신 조각에서 전부 재배치되지 못한 잔여만 `carryOverUnplaced`로 검출.

## 10c. WU-F9 — 조각 스트림 각주 인컨텍스트 편집 — NF6(c) 해소

- **엔진 보조**(`footnote-layout.ts`): `enumerateTableFootnoteBlocks`(조각 블록 나열 — `FootnoteBlockInfo` 동형)·`getFootnoteCaretRectFromAreas`·`getFootnoteBlockHitFromAreas`(glyph area 기반 히트/캐럿)·`TableFootnoteAreaData.notePrefixes`(noteNumberText+separator 맵 — 스트림의 `getFootnotePrefix` 동형)를 산출한다.
- **체인 엔트리 확장**(`edit-manager.ts`): `_resolveNoteChainEntries`가 표 스토리 조각 프레임(x-layout-table 엔진의 스트림 블록)을 노트 체인에 편입한다. 노트의 블록이 스트림에 존재하면 스트림 채널만(채널 상호 배타 — 한 각주에는 참조가 1건), 아니면 기존 스토리 체인.
- **세션 호스트 확장**(`note-text-controller.ts` + `EditManager`): `mountIn`/커버리지/체인 베이스의 호스트 타입을 `LayoutTextFrameElement | LayoutTableElement` 연합으로 넓히고, prefix·캐럿·히트 좌표를 채널별 분기한다(커밋 DOM — textarea/caret/선택 오버레이는 shadow root 마운팅으로 양쪽 동일). 타이핑 커밋(노트 본문 splice)은 채널 무관 동일 경로.
- **클릭 진입 확장**(`table.element.ts`): 스트림 블록 클릭 → `getFootnoteBlockHitFromAreas`로 noteOffset 환산 → `EditManager.focusNote(footnoteId, noteOffset, 테이블 요소)`.
- 스토리 소속이 아닌(텍스트 프레임에 없는) 각주는 기존 텍스트 프레임 다이얼로그 경로와 무충돌 — 세션 진입·재호스트(조각 경계 넘김)·커서 이동이 스트림 채널에서 동작한다.

## 11. 리스크 및 금지 사항

- **금지**: `partitionTableRows` 수학 변경(선택 파라미터·결과 필드 추가만), solver 재작성, DOM 레이어 배치 수학, standalone 셀 밴드 경로 수정, thread `carryFrom` pull-up 경로 수정, 무변경 경로 성능 저하.
- solver의 행 유사-라인 `bottomMm`은 **행 누적 하단**이며 "라인" 공식(마지막 라인 갭 제외 등)을 재사용하지 않는다 — 행은 원자 단위(반환이 없다). solver의 하단 필터·팝 로직이 그대로 성립하는 입력 계약을 문서 주석으로 고정한다.
- 표 자동 성장(`table-row-measure.ts`) 미변경 — 행 높이는 기존 단일 측정 지점(`buildCellFrameEngines` Pass 2, 참조 마커 문맥 주입)만 소비.

## 12. 완료 체크리스트

1. [ ] `packages/layout-element` `pnpm tsc --noEmit` 0 에러
2. [ ] `pnpm vitest run` 전체 통과(기존 전부 + 재작성 표 각주 테스트)
3. [ ] `packages/layout-editor` tsc + 관련 규칙 테스트 통과
4. [ ] `docs/ENGINE.md` §29 갱신(프레임 스트림 해소 표기 + NF6 한계)
5. [ ] `pnpm build`(승인 후) → `apps/pdf-gen` tsc+vitest(footnote-pdf 포함)
6. [ ] 커밋은 사용자 명시 요청 시에만
