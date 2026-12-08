# 각주 본문 인컨텍스트 편집(InDesign식) 구현 계획

> **작성일:** 2026-12-08
> **대상 기능:** 레이아웃 각주 영역을 **별도 다이얼로그 없이** 직접 클릭해 커서 배치·타이핑·선택·IME 조합으로 각주 본문을 편집한다 (InDesign식 인컨텍스트 편집 — 각주 본문 = 열 하단의 1급 편집 표면)
> **대상 패키지:** `packages/layout-element`(엔진 glyph 오프셋 보강 + 편집 컨트롤러), `packages/layout-editor`(호스트 연결·커서 오버레이)
> **기준 문서:** [`docs/ENGINE.md`](../packages/layout-element/docs/ENGINE.md) § 29(장문 조판 — 각주·미주) · [`docs/EDITING_TEXT.md`](../packages/layout-element/docs/EDITING_TEXT.md)(편집 표면·IME 계약) · [`docs/EDITING_EVENTS.md`](../packages/layout-element/docs/EDITING_EVENTS.md)(이벤트·재진입 계약) · [`FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md`](./FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md)(선구형 — 런 보존 커밋 경로) · `src/engine/footnote-layout.ts` · `RULES.md` z-index 섹션
> **상태:** 2026-12-08 InDesign 패리티 요구에 따른 신규 계획. 다이얼로그 계획(2026-12-08 구현 완료)의 `spliceNoteContent`/`updateFootnoteContent`(paragraphs 확장 포함)를 **커밋 경로로 그대로 재사용**한다.
> **전제:** `packages/layout-element` `pnpm build`(dist)는 승인 필요 — 엔진 신규 export(`sourceOffset` 포함 glyph 타입, 히트/커밋 헬퍼)가 layout-editor에서 임포트되기 때문. 각 WU 완료 순서 엄수(하위 참조).

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **중복 구현 금지(최우선)**:
   - 커밋 계산은 `spliceNoteContent` + `updateFootnoteContent` **전용 재사용** — 새 노트 스플라이스·새 run 맵·평문 매핑 작성 금지(다이얼로그 계획 수칙 1 승계).
   - 각주 기하는 `measureFootnoteWithEngine`/`buildFootnoteGlyphAreas`의 **기존 산출 소비만** — 새 각주 조판 금지. glyph 목록은 매 레이아웃 패스 재산출 — 컨트롤러가 엔진 기하를 캐시/복제하지 않는다.
   - 히트테스트·커서 rect는 메인 텍스트의 `getOffsetFromPoint`/`getCharRect` **패턴**을 따르되 각주 glyph 산출 위에 각주 전용 구현으로 둔다(footnote-layout.ts 단일 소스 확장).
2. **엔진-우선**: 오프셋·히트·커버리지 계산은 `src/engine/footnote-layout.ts`(DOM-free)에, 편집 상태머신은 `src/edit/note-text-controller.ts`에 둔다. React/호스트 계층 기하 계산 금지.
3. **커밋 규약**: 모든 본문 커밋은 1 Undo(`_commitDocumentMutation` + `updateFootnoteContent`, 2026-12-08 완료) — 호스트/컨트롤러가 `doc.footnotes`를 직접 조립 금지.
4. **RULES.md**: type-first·arrow-first·조건부 스프레드·`any` 금지·명시적 반환 타입. **z-index 신규 상수 도입 시 `RULES.md#z-index` 표를 반드시 함께 갱신**한다.
5. **검증 명령**: `packages/layout-element` `pnpm tsc --noEmit` + `pnpm vitest run` → **승인 후 `pnpm build`** → `packages/layout-editor` `pnpm tsc --noEmit` + `pnpm vitest run`. 엔진 전 경로 회귀는 `scripts/verify-note-edit.mjs`(신규)로. 커밋은 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- **조판**: `footnote-layout.ts` `measureFootnoteWithEngine`이 각주 1건을 트랜지언트 `TextFrameEngine` 서브인스턴스(`fn-{note.id}`)로 조판한다. 표시 컨텐츠 = `buildNoteDisplayContent` = `[번호+separator, ...note.content]` — note 본문은 표시 오프셋에서 **`prefixLen = (noteNumberText + separator).length` 만큼 뒤**에서 시작한다(표시↔본문 변환은 순수 산술).
- **단일 소스**: `engine.footnoteAreaResults` + `buildFootnoteGlyphAreas(engine)`이 glyph 기하를 단일 소스로 산출하고 3 소비자(paragraph-print / paragraph-canvas / DOM `text-frame.element._renderFootnoteAreas`)가 소비한다.
- **DOM**: 각주 블록(`data-footnote-area`/`data-footnote-id`)은 glyph span 절대 배치 + `pointer-events: auto` + `cursor: pointer`. 블록 click → `footnote-click` CustomEvent `{ footnoteId }` — **블록 단위**이고 문자 위치 정보가 없다.
- **오프셋 공백**: `FootnoteGlyph`(char/mm 좌표/inlineStyle)에 **소스 오프셋 필드가 없다**. `TextPartData`에도 `charOffsets`(파트 로컬)만 있고 스토리(표시 컨텐츠) 절대 오프셋이 없다 → 클릭 지점→본문 오프셋 매핑 불가가 현재 인컨텍스트 편집의 근본 공백.
- **호스트**: `layout-editor.tsx` `footnote-click` → `setEditingFootnoteId` → `FootnoteEditDialog` — 편집은 블록 클릭=다이얼로그만 가능.
- **커밋 경로(선구형 완료)**: `spliceNoteContent(note, nextText)`(`src/edit/note-content-splice.ts`) — 무변경 `null`, 런 보존, 문단 스플라이스, 원자 토큰 규약(G1~G4 충족). `EditManager.updateFootnoteContent(id, content, paragraphs?)`(1 Undo, omit-when-unchanged). 둘 다 edit 배럴로 export됨.
- **메인 편집 표면 패턴**: `TextEditController` — 포커스·커서(`{offset, bias}`)·선택·IME textarea(`Z_INDEX_TEXTAREA = 9999`)·shadow 커서/선택 요소, 커밋은 `insertTextIntoInline(deleteTextFromInline(...))` 조합. 커밋 후 재래핑은 기존 `documentMutation` → 재렌더 파이프라인.
- **미주**: `syncEndnoteStories`로 미주 본문이 실제 스토리에 렌더되므로 이미 메인 텍스트 표면에서 인컨텍스트 편집된다. **이 계획은 각주(note area)만 대상**이다 — 미주 경로 중복 구현 금지.
- **분할**: `allowSplitFootnotes` + `FootnoteCarryOver`/`isContinuation` — 한 각주 본문이 컬럼(및 프레임 체인) 경계를 넘어 분할될 수 있다. 현재 편집은 블록 단위 클릭뿐이라 이 경계를 전혀 다루지 못한다.

## 2. 목표 (완료 판정 기준) — InDesign 패리티

- **G1**: 각주 본문 클릭 시 블록이 아니라 **클릭 지점 문자**에 커서가 배치되고, 타이핑이 즉시 본문에 반영되어 컬럼/프레임 재래핑이 따라온다.
- **G2**: 편집 커밋은 다이얼로그 계획과 동일 — **런 보존 스플라이스 + 1 Undo**(변경 범위만 insert/delete, 나머지 런 원본 유지, 문단 스타일 보존). 번호 prefix는 표시 계층만의 것이어야 한다(저장되는 `note.content`에 번호·separator 침입 금지 — G6).
- **G3**: 텍스트프레임 타이핑과 동일 체감 — IME 조합(한글)·선택 치환·Backspace/Delete·`Enter` = `\n`(문단 스플라이스)·화살표/Home/End.
- **G4**: 텍스처 편집 모드에서의 각주 영역 클릭은 본문 편집 포커스를 취한다. 기존 `footnote-click` → 다이얼로그는 **비-편집 모드(뷰어/호스트 플래그)의 폴백**으로 유지(삭제 금지).
- **G5**: 분할 각주(컬럼 경계 carryOver)에서 커서가 블록 경계를 넘어 연속 이동한다. 교차 블록 선택은 후행 WU로 명시한다(스레드-커버리지 패턴 — 문서화된 기존 아키텍처 재사용).
- **G6**: 오프셋 단일 축 — 표시 컨텐츠 오프셋(`sourceOffset`)과 본문 오프셋(note-content 기준)의 관계는 `displayOffset = noteOffset + prefixLen`(그리고 prefix는 첫 블록에만 존재)로 어디서도 성립한다. 컨트롤러 상태는 **본문 오프셋**(note-logical)을 소유하고 기하만 표시 오프셋에서 온다.

## 3. WU 분해 (순서 엄수)

### 3.1 WU-A — 엔진: glyph 소스 오프셋 + 표시↔본문 변환 (`packages/layout-element/src/engine/footnote-layout.ts`)

- `FootnoteGlyph`에 `sourceOffset: number` 추가 — `buildFootnoteGlyphAreas` 열거에서 **표시 컨텐츠 오프셋 누적**으로 산출(파트·라인 순회 순서 = 표시 컨텐츠 순서). `computeStripRange`로 걸러지는 문자(0폭/장식/`INLINE_MARKER_SENTINEL`/`RIGHT_INDENT_TAB_CHAR`)의 누적 규약을 명시하고 테스트로 고정.
- `buildNoteDisplayContent`와 동일 산식의 표시↔본문 변환 헬퍼를 같은 파일에 export: `footnoteDisplayOffsetToNoteOffset(displayOffset, noteNumberText, separator)` (DOM-free, 인쇄/캔버스 소비 경로에도 재사용 가능).
- **검증**: `footnote-layout.test.ts` 확장 — glyph `sourceOffset` 연속성(빠짐·중복 없음), sentinel/strip 스킵 규약, prefix 처리(첫 블록만 번호 포함 — `isContinuation` 블록의 sourceOffset 시작값), 스플릿(carryOver) 각주의 블록별 커버리지 단조성.

### 3.2 WU-B — 엔진: 히트테스트·커서 rect 단일 소스 (`src/engine/footnote-layout.ts`)

- `getFootnoteBlockHitFromPoint(engine, mmX, mmY)` — glyph 사각 기반 nearest 매핑(메인 `getOffsetFromPoint` 패턴) → `{ footnoteId, displayOffset, isContinuation } | undefined`. 블록 경계 여백 클램프 규약 명시.
- `getFootnoteCaretRect(engine, footnoteId, displayOffset)` — 커서 1px rect(mm). glyph 사이 경계 배치(라인 끝 주차 포함), `\n`/빈 본문 엣지.
- **금지**: sub-engine 인스턴스를 컨트롤러에 노출/바인딩하는 API — 기하 소비는 glyph 산출로만 한다.
- **검증**: `footnote-layout.test.ts` + 기존 3 소비자 byte-identity(파일럿: `sourceOffset` 추가는 직렬화 대상 아님 — print/canvas 경로 스냅샷 diff 회귀로 확인).

### 3.3 WU-C — 편집 계층: `NoteTextController` (`packages/layout-element/src/edit/note-text-controller.ts`)

- 상태: `focusedNoteId`, 커서/선택은 **본문 오프셋**(note-logical) 단일 소유. 기하는 WU-A/B 산출을 소비(캐시 금지).
- 입력 경로: click(hit) → 커서, drag → 선택, 텍스트 입력/IME(전용 textarea 인스턴스 — `Z_INDEX_TEXTAREA` 재사용, text-edit-controller의 IME 라이프사이클 계약 준수), 키보드(Backspace/Delete/Enter=`\n`/화살표/Home/End/Escape=블러).
- 커밋: `spliceNoteContent` → `updateFootnoteContent` → `documentMutation` → 기존 재래핑 파이프라인. **커밋당 커서 1회 재매핑**(논리 본문 오프셋이므로 기하 재매핑만 필요 — 런 보존 조합이 논리 오프셋 보존을 보장). 무변경(`null`) 커밋 스킵 규약 승계.
- 원자 토큰: 각주 본문에 미주/상호참조 토큰이 겹치는 범위 편집은 `deleteTextFromInline` 원자 규약이 그대로 적용(부분 스플라이스 금지 — 다이얼로그 계획 G3 승계).
- `EditManager` 통합: `focusNote/noteFocusChange` 등 최소 이벤트 추가 — 본문 텍스트 편집 상태와 **상호 배타**(기존 `focusTextFrame` 우선순위 체계에 note 분기 추가; 이벤트·재진입 계약은 `EDITING_EVENTS.md` 준수).
- **검증**: `src/edit/note-text-controller.test.ts`(엔진 DOM-free 연산) + 렌더 경로 회귀 `scripts/verify-note-edit.mjs`(신규 — 클릭→커서→타이핑→커밋→재래핑→런 보존 전 경로 정합성).

### 3.4 WU-D — DOM·호스트 연결 (`packages/layout-element` DOM + `packages/layout-editor`)

- `text-frame.element` 각주 블록 click: 텍스처 편집 모드에서는 `footnote-click` detail을 확장(`footnoteId` + `displayOffset` + caret rect) 하고 호스트가 분기 — **이벤트만 확장**(하위호환: 기존 detail 소비자 무영향).
- `layout-editor.tsx`: 편집 모드 `footnote-click` → `editManager.focusNote(footnoteId, noteOffset)`; 비-편집 모드 → 기존 다이얼로그(`G4`).
- 커서/선택 오버레이: 각주 전용 caret·selection 요소(text-frame shadow DOM 내 각주 영역 레벨). **신규 z-index 상수**(예: `Z_INDEX_NOTE_CURSOR = 9999` — textarea와 동일 밴드) 정의 + `RULES.md#z-index` 표 갱신 + `packages/layout-element/src/constants/defaults.ts` 상수 추가.
- 텍스트 스타일 리본/패널의 각주 상태 라우팅은 **WU-F로 분리**(본 계획에서 UI 노출 금지).
- **검증**: layout-editor vitest(jsdom 상호작용 — 클릭 커서 배치·타이핑 커밋·다이얼로그 폴백) + `pnpm tsc --noEmit`.

### 3.5 WU-E (풀 패리티 후행) — 분할 각주 교차 블록 커서·선택

- 스레드 커버리지 패턴(`threadFrameCoverage` 상당)의 각주 버전: note-절대 커버리지 ↔ 블록 로컬(§2 G6 단일 축 규약 사용). 커서 이동·선택이 컬럼/프레임 경계(carryOver)를 넘을 때 적용.
- WU-A~D(단일 블록 내 편집) 검증 통과 후 진행 — 후행 결함이 재래핑 루프로 전파되지 않도록 시퀀스 고정.

### 3.6 WU-F (선택·후속 계획) — 각주 본문 서식 적용

- 선택 후 Bold/문자 스타일 등: `EditManager.applyTextStyle`의 edit-state 분기에 note 상태 추가(단일 진입점 확장 — 기존 선택/커서/포커스아웃 분기와 동형), 커밋은 note content `applyStyleToRange` + `updateFootnoteContent`.
- 인디자인 패리티의 마지막 조각이지만 편집 UX와 독립 — 본 계획 완료 후 별도 계획으로 분리 가능(범위 확산 방지).

## 4. 검증 (계획 수준 계약)

- **테스트는 계획 수락 계약이다**: 각 WU의 신규 코드 경로는 틀린 구현에서 실패하는 테스트를 먼저 갖는다(기하 → 수치 단언, 이벤트 → detail 필드 단언). "기존 테스트 통과"는 신규 코드의 증거가 아니다.
- 회귀 접지: `footnote-reflow.test.ts`/`footnote-layout.test.ts` 확장 + `verify-note-edit.mjs` + layout-editor jsdom. 인쇄/캔버스 경로 byte-identity(이미지·장식 스냅샷) 확인.
- 빌드 순서: layout-element 수정·테스트 → **승인 후 `pnpm build`** → layout-editor 수정·테스트(dist 미빌드 시 layout-editor tsc는 신규 export를 못 찾는다).

## 5. 위험 및 금지 사항

- **금지**: 트랜지언트 sub `TextFrameEngine`(`fn-{noteId}`)를 컨트롤러에 바인딩/보유(매 레이아웃 재생성 — 기하 소비만 허용), 새 노트 조판·run 맵 구현, 호스트/React의 `note.content` 직접 조작, `note.content`에 번호·separator 침입(G6), 미주 경로 중복 구현, 다이얼로그 경로 삭제, glyph 기하 캐시(엔진 산출 복제 금지).
- **재래핑 루프**: 커밋 → `documentMutation` → 재렌더 → glyph 재산출 → 커서 재매핑이 재귀 커밋으로 이어지지 않게 — 커밋당 재매핑 1회 + 이벤트 재진입 guard(`EDITING_EVENTS.md` 계약).
- **IME**: 조합 중 커밋 금지 — text-edit-controller의 조합 계약(composition 중간 상태는 textarea 로컬)과 동일 계약으로.
- **z-index**: 각주 커서·오버레이의 밴드 위반 시 본문 커서/편집 오버레이와 충돌 — `RULES.md#z-index` 갱신을 WU-D 완료 조건으로 고정.
- **성능**: 오프셋 산출은 이미 layoutText 패스에 존재하는 순회에 부수 산출로 — 별도 전수 재순회 패스 추가 금지(빠진 경우에만 WU-A에서 소소한 누적 추가).

## 6. 완료 체크리스트

1. [ ] WU-A~D 각각: tsc 0 + 신규 테스트 PASS + 관련 회귀(footnote-layout/reflow) 통과 → **승인 후 `pnpm build`** → layout-editor tsc 0 + vitest PASS
2. [ ] `scripts/verify-note-edit.mjs` — 클릭→커서→타이핑→커밋→재래핑→런 보존 전 경로 PASS
3. [ ] 인쇄/캔버스 경로 byte-identity 확인
4. [ ] `RULES.md#z-index` + `EDITING_EVENTS.md`(각주 편집 이벤트 절) 갱신
5. [ ] G1~G6 전부 조건 충족(단일 블록) — WU-E(교차 블록)·WU-F(서식)는 계획 명시된 후행으로 별도 수락
6. [ ] 커밋은 사용자 명시 요청 시에만
