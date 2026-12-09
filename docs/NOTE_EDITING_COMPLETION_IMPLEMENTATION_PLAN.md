# 각주/미주 본문 편집 완성 구현 계획 (다이얼로그 WU-C · 인컨텍스트 WU-E·WU-F)

> **작성일:** 2026-12-08
> **대상 기능:** (P1) 미주 본문 편집 다이얼로그 지원 — 다이얼로그 계획 남은 WU-C · (P2) 분할 각주 교차 블록/프레임 편집 — 인컨텍스트 계획 WU-E · (P3) 각주 본문 서식 적용 — 인컨텍스트 계획 WU-F
> **대상 패키지:** `packages/layout-element`(커버리지 리졸버·컨트롤러 재호스트·서식 커밋), `packages/layout-editor`(미주 진입 UX·noteKind 다이얼로그)
> **기준 문서:** [`FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md`](./FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md) § 5(WU-C) · [`FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md`](./FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md) § 3.5·3.6 · `docs/EDITING_EVENTS.md`(noteFocusChange·footnote-click 절) · `src/edit/edit-manager.ts`(FocusedNoteState) · `src/edit/note-text-controller.ts`(세션) · `src/edit/run-map.ts`(applyStyleToRange·applyCharacterStyleNameToRange) · `endnote-options-dialog.tsx`
> **상태:** 2026-12-08. 선행 완료 — 다이얼로그 런 보존 편집(`spliceNoteContent`/`updateFootnoteContent`·paragraphs), 인컨텍스트 WU-A~D(인컨텍스트 각주 편집 표면), 인컨텍스트 계획 WU-C의 선결조건인 `EditManager.updateEndnoteContent(id, content, paragraphs?)`(+`syncEndnoteStories`, 검증 에이전트 paragraphs 확장 포함). 미주는 스토리 통합이므로 본문 표면 편집은 이미 가능 — 다이얼로그 WU-C는 **진입 UX 지정이 과제**였고 본 계획 § P1이 그을을 확정한다.
> **전제:** `packages/layout-element` `pnpm build`(dist)는 승인 필요 — 레이아웃 편집기에서 새 시그니처(포커스노트 옵션·노트 편집 세션 등)를 임포트한다. 각 파트 순서 엄수(하위 참조).
> **검증 기록:** WU-1~3 구현·독립 검증 완료(2026-12-08) — 검정 결함 2건(프레임 체인 클릭 오프셋·교차 프레임 선택 밴드)·품질 정비(dist 순서 위반 포함) 수정 완료, 문서화된 한계 4건(커서 pending 서식·리본 반영·parked 커버리지·체인 순서) 근본 해소. **재차 검증 기준점은 § 6(부록)** — 본문(§ 0~5)은 당시 계획 원문, § 6이 현행 계약 기준이다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **중복 구현 금지(최우선)** — 본문 스플라이스는 `spliceNoteContent`, 커밋은 `updateFootnoteContent`/`updateEndnoteContent`(1 Undo) 전용 재사용. 서식 적용은 `inlineToPlain` → `applyStyleToRange`/`applyCharacterStyleNameToRange` → `plainToInline` **기존 run-map 유틸 조합 전용** — 새 런 조작 구현 금지. 커버리지는 `enumerateFootnoteGlyphs`/`footnoteAreaResults` 소비만 — 새 각주 조판 금지.
2. **엔진-우선 / 단일 축(G6)** — 모든 커버리지·오프셋 계산은 DOM-free 산출 위에서. 컨트롤러 상태는 계속 **본문 오프셋(note-logical) 단일 축** — `displayOffset = noteOffset + prefixLen`을 어디서도 어긋나지 않게 한다.
3. **커밋 규약** — 호스트/컨트롤러가 `doc.footnotes`/`doc.endnotes`를 직접 조립 금지. 서식 커밋도 `updateFootnoteContent` 경로만.
4. **RULES.md** — type-first·arrow-first·조건부 스프레드·any 금지·명시적 반환 타입.
5. **검증 명령** — `packages/layout-element` `pnpm tsc --noEmit` + `pnpm vitest run` → **승인 후 `pnpm build`** → `packages/layout-editor` `pnpm tsc --noEmit` + `pnpm vitest run`. 각주 인컨텍스트 회귀는 `scripts/verify-note-edit.mjs` 확장. 커밋은 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- **인컨텍스트 각주 편집(WU-A~D) 구현 완료** — `EditManager.focusedNote`(`{ footnoteId, noteOffset }`) + `noteFocusChange` 이벤트 + `NoteTextController`(투명 textarea + 엔진 glyph 기하 커서/선택 오버레이) + 요소 클릭 라우팅(편집 모드 → 세션, 비편집 모드 → 다이얼로그 폴백). **세션은 현재 클릭된 프레임 요소에 귀속**(`LayoutTextFrameElement._noteSession`) — 분할 각주의 다른 프레임/컬럼 컨티뉴에이션 블록은 다루지 못한다.
- **분할 구조** — `solveColumnWithFootnotes`가 컬럼마다 블록을 만들고 `carryOverOut`으로 후속 컬럼(같은 프레임)에 이월하며, 프레임 체인에서는 `carryFrom` 컨텍스트로 **다음 프레임**에 이월한다. 즉 하나의 note 본문이 (a) 같은 프레임의 복수 컬럼 블록 또는 (b) 프레임 체인의 복수 프레임 블록으로 분할될 수 있다.
- **커서 요소는 전체 블록을 이미 커버** — `getFootnoteCaretRect`/`enumerateFootnoteGlyphs`는 한 엔진이 보유한 **전 컬럼 블록**을 순회하므로 같은 프레임 내 교차 컬럼 커서 페인트는 이미 가능. 현재 격차는 (1) 커서가 다른 프레임의 블록으로 넘어갈 때 textarea/커서 DOM이 다른 프레임 shadow root로 이동하지 않는 것, (2) textarea가 항상 "첫 블록" 위에 걸려 다른 커버리지 블록 위에는 이동하지 않는 것.
- **미주** — `updateEndnoteContent(id, content, paragraphs?)`는 `patchEndnoteStoryBody` + `syncEndnoteStories`로 이미 완성(검증 에이전트 paragraphs 확장 포함, 테스트 WU-NOTE-3b·long-doc-remove 포함). 미주 옵션 다이얼로그(옵션만)에는 미주 목록이 없고 본문 편집 진입이 없다.
- **서식 적용 진입점** — `EditManager.applyTextStyle(textPatch?, paragraphPatch?)`/`applyCharacterStyleName(name)`은 `focusedController`(본문 편집)에만 라우팅된다. note 편집 상태(`focusedNote`)에서는 무동작. run-map 유틸(`applyStyleToRange`, `applyCharacterStyleNameToRange`)은 오프셋 공간으로 준비되어 있어 note 런 적용은 조합만 필요.
- **세션 상태엔 선택이 없다** — `FocusedNoteState`는 `{ footnoteId, noteOffset }`만 소유하고 textarea selection은 컨트롤러 내부에만 있다. 서식 적용(선택 기반)의 전제로 선택을 상태로 승격해야 한다.

## 2. 목표 (완료 판정 기준)

- **P1-G1**: `FootnoteEditDialog`가 `noteKind: 'footnote' | 'endnote'`(기본 `'footnote'`)를 받아 노트 조회·저장 라우팅을 종류별로 수행한다 — endnote는 `updateEndnoteContent`로 커밋(story body patch + sync 포함), 런 보존·무변경 스킵은 각주 경로와 동일.
- **P1-G2**: 미주 본문 편집의 진입점이 존재한다 — 미주 옵션 다이얼로그의 **미주 목록** 항목 클릭 → 호스트가 `FootnoteEditDialog(noteKind: 'endnote')`를 연다. (구 계획의 UX 미지정 절 해소 — 본 계획이 업계 방식(옵션 다이얼로그 목록)으로 확정)
- **P2-G1**: 분할 각주에서 커서가 컬럼/프레임 경계를 넘어 연속 이동·커밋된다 — 커밋은 여전히 논리 본문 오프셋 단일 축(커밋 계약 변화 없음), textarea/커서 DOM은 **커서를 소유한 커버리지의 프레임**으로 이동한다(재호스트).
- **P2-G2**: 같은 프레임 복수 컬럼(이월) 블록에서 커서·선택 오버레이가 정확히 소유 커버리지 블록 위에 놓인다.
- **P3-G1**: note 편집 상태에서 **선택 기반** 인라인 서식·문자 스타일 적용이 `applyTextStyle`/`applyCharacterStyleName` 단일 진입점에서 라우팅되고, 1 Undo 커밋 + 런 보존(스타일 객체 원본 참조) 계약이 유지된다.
- **P3-G2**: 커서(pending) 기반 서식 적용은 본 계획 범위에서 **제외**한다 — 문서화된 한계(리본이 note 편집 상태를 반영하지 않는 것 포함). 본문 편집 쪽과 동일하게 선택 후 적용만 지원한다.

## 3. WU 분해 (순서 엄수)

### 3.1 WU-1 — P1: 미주 본문 편집 다이얼로그 (`packages/layout-editor`)

- `footnote-edit-dialog.tsx`: `noteKind?: 'footnote' | 'endnote'` prop 추가(기본 `'footnote'`), 노트 조회를 `pageData.footnotes`/`pageData.endnotes` 분기, `handleSave`가 kind별 `updateFootnoteContent`/`updateEndnoteContent` 라우팅. 런 보존 스플라이스(`spliceNoteContent`)와 무변경 스킵은 기존과 동일 — **저장 라우팅만 분기**된다. label(각주/미주)도 kind별.
- `endnote-options-dialog.tsx`: 상단에 **미주 목록 섹션** 추가 — `pageData.endnotes`를 평문 뷰로 나열, 항목 클릭 → `onEditEndnote?: (endnoteId: string) => void`. 목록은 읽기 전용 평문(런 이어붙임)이고 편집은 편집 다이얼로그로 위임.
- `layout-editor.tsx`: `editingNoteKind` 상태 추가 — `footnote-click`은 `'footnote'`, 미주 목록 클릭은 `'endnote'`로 설정하고 동일한 편집 다이얼로그를 연다. 다이얼로그는 단일 컴포넌트 재사용.
- **검증**: `long-doc-ui.test.tsx` — (1) `noteKind: 'endnote'` 저장이 `updateEndnoteContent`로 라우팅(런 보존 인자 검증), (2) 무변경 미주 저장 no-op, (3) 미주 목록 클릭이 `onEditEndnote` 콜백, (4) 기존 footnote 경로 회귀.

### 3.2 WU-2 — P2: 노트 커버리지 리졸버 (`packages/layout-element/src/edit/edit-manager.ts` + `note-text-controller.ts`)

- `EditManager.getNoteBlockCoverages(footnoteId): NoteBlockCoverage[]` — `pageEl.querySelectorAll('x-layout-text-frame')` 순회(문서 모드 전 페이지·표 셀 포함)에서 engine.footnoteAreaResults 블록 일치분을 **문서 순서**로 수집. 각 커버리지 = `{ frameId, frameElement, start, end }`(note-논리 오프셋 — `displayStart - prefixLen`, G6 전역 prefix 규약). 커버리지는 단조·비중첩(블록 슬라이스 계약) — 위반 시 정렬로 정규화하지 않고 **버그로 취급**(테스트에 검출력).
- `FocusedNoteState`에 `selection: { start: number; end: number } | null` 추가 — 컨트롤러 selectionchange가 갱신(`moveNoteCaret` 시그니처 확장: `moveNoteCaret(noteOffset, selection?)` — 커밋/이벤트 규약 유지, 이벤트 무발행).
- 세션 소유권 이관: `_noteSession`을 요소에서 **매니저로** 이관(`EditManager._noteEditSession`) — 요소 클릭은 `focusNote(footnoteId, noteOffset, { hostElement })`로 세션을 열고, 요소의 `_renderFootnoteAreas` 훅은 `manager.noteEditSession?.hostFrame === element`일 때 `resync()`만 수행. **호출 계약 변화는 내부** — 기존 focusNote 테스트(컨트롤러 DOM 미개입)는 무영향, agent의 note-text-controller.test.ts 시나리오는 동일 관찰(클릭 → 같은 프레임 textarea)로 유지.
- 컨트롤러 재호스트: `_paintCaret`에서 커서 소유 커버리지의 `frameElement`가 현재 호스트와 다르면 textarea·커서·선택 DOM을 그 프레임 shadow root로 이관(`mountIn`) — textarea 값·선택 보존, 포커스 복귀(thread 포커스 이관 패턴). 같은 프레임 복수 블록은 이관 없이 **소유 커버리지 블록 rect**로 textarea를 재배치(첫 블록 고정 교정).
- **검증**: (1) 같은 프레임 2컬럼 분할 fixture에서 커버리지 2구간 단조·textarea가 소유 블록 위로 이동, (2) 프레임 체인 fixture에서 재호스트 후 커밋(런 보존)·커서가 후속 프레임 shadow root에 귀속, (3) 기존 인컨텍스트 테스트 전부 회귀 없음, (4) `verify-note-edit.mjs`에 커버리지 항목 추가.

### 3.3 WU-3 — P3: 각주 본문 서식 적용 (`packages/layout-element/src/edit/edit-manager.ts`)

- `applyNoteInlineStyle(textPatch: Partial<TextInlineStyle>): boolean` — note 선택 `[s, e)`가 있을 때: ① `inlineToPlain(content)` → `applyStyleToRange(runMap, displayS... note 오프셋)` → `plainToInline(text, nextRunMap)` → `updateFootnoteContent`(1 Undo). ② 선택 없으면 무동작(P3-G2 — pending 보류 명시). 스타일 객체 원본 참조 계약은 applyStyleToRange가 entry.style을 보존하므로 유지.
- `applyNoteCharacterStyleName(name: string | null): boolean` — `applyCharacterStyleNameToRange` 동일 경로.
- 라우팅: 공개 `applyTextStyle`/`applyCharacterStyleName`에 note 분기 선두 추가 — `focusedNote !== null`이면 note 경로로 위임(본문 포커스와 상호 배타라 중복 진입 없음). paragraphPatch는 note 경로에서 **미지원**(반환 false) — 문단 필드 적용은 후속 계획(문서 명시).
- **검증**: note 편집 + 선택 후 서식 적용 커밋(런 보존·1 Undo·원자 토큰 보존), 선택 없음 무동작, 문자 스타일 이름 적용/해제, 본문 경로 회귀.

### 3.4 검증 파일 매핑

- layout-element: `note-edit-manager.test.ts` 확장(커버리지·서식) + `note-text-controller.test.ts` 확장(재호스트·소유 블록 배치) + `scripts/verify-note-edit.mjs`(커버리지/서식 항목 추가).
- layout-editor: `long-doc-ui.test.tsx` 확장(미주 다이얼로그·목록).

## 4. 위험 및 금지 사항

- **금지**: 새 런 조작(applyStyleToRange 조합만 허용), `note.content` 직접 조립, 세션을 매 렌더마다 재마운트(재호스트는 커서 소유 커버리지 **변경 시 1회**), 미주 편집에서 `patchEndnoteStoryBody` 재구현(updateEndnoteContent 내부 계약 소비), 커버리지 정규화 정렬(비-단조 커버리지는 결함), pending 서식 구현(P3-G2 제외 위반), 다이얼로그 무변경 가드 중복 구현(`spliceNoteContent` null 계약 유지).
- **재호스트 함정**: textarea 포커스 이동 시 blur 유발 이벤트가 세션을 소멸시키지 않게 — 매니저 소유 세션이므로 `blurNote`만 소멸 권한을 갖는다(요소 언마운트는 세션 위임만).
- **체인 가상화**: parked 프레임은 `querySelectorAll`에 등장하지 않는다 — 커버리지 리졸버는 가시(마운트된) 프레임만 반환한다(한계 문서화 — 인컨텍스트 편집은 호스트가 소유 면을 pin하는 것과 동일 전제).
- **미주 sync**: `updateEndnoteContent` 커밋이 스토리를 재래핑하므로 미주 다이얼로그 저장 후 `documentMutation` 1회 — 재래핑 루프 위험은 기존 각주 경로와 동일 계약.

## 5. 완료 체크리스트

1. [x] WU-1: 미주 다이얼로그 라우팅 + 목록 진입 + 테스트(4케이스)
2. [x] WU-2: 커버리지 리졸버 + 세션 매니저 이관 + 재호스트 + 테스트 + verify 확장
3. [x] WU-3: note 서식 적용(인라인·문자 스타일) + 라우팅 + 테스트
4. [x] layout-element tsc 0 + vitest 통과 → `pnpm build`(2회 승인·실행 — 체크리스트 4번 순서 위반(dist가 소스보다 오래됨)은 수정에서 정정) → layout-editor tsc 0 + vitest 통과
5. [x] `scripts/verify-note-edit.mjs` ALL PASS — 21항목(WU-F 서식·WU-E 체인 fixture 포함)
6. [x] 문서 갱신 — `EDITING_EVENTS.md`(selection 확장·세션 소유권 + **pending·체인 순서·머터리얼라이즈 절**) + `scripts/README.md` + 패키지 AGENTS.md
7. [ ] 커밋은 사용자 명시 요청 시에만

---

## 6. 검증·한계 해소 기록 (2026-12-08 — 재차 검증 기준점)

> 본 부록은 이 계획의 **재차 검증 기준점**이다. § 0~5는 당시 계획 원문이며, 이후 후속
> 지시로 정정된 계약(아래 6.2)은 이 부록이 단일 기준이다. 구현 원본은
> `packages/layout-element` 서브모듈 워킹트리 + 부모 repo layout-editor 워킹트리(미커밋 —
> 커밋은 명시 요청 시에만).

### 6.1 구현 검정 결과 (독립 검증 — 위임 없이 직접 수행)

WU-1~3 구현은 구조적으로 계획을 준수했으나(단일 진입점·run-map 조합 전용·커밋 단일 경로·
G6 단일 축 — 엔진-우선 위반 없음), **"테스트만 통과" 영역에서 아래 실결함이 검출·수정되었다.**

| 구분 | 결함/문제 | 수정 | 검출력 |
|---|---|---|---|
| 기능 | **체인 클릭 오프셋** — `_resolveNoteHit`이 엔진 로컬(프레임 내 이월만) 오프셋을 그대로 note 환산해 프레임 간 누적(체인 베이스) 누락 → 이월 프레임의 이월 블록 클릭 시 커밋 DOM이 이전 프레임으로 역이동 | 클릭 환산에 `getFootnoteChainDisplayBase` 합산(detail `displayOffset`도 note 절대 표시 오프셋으로 정합) | 체인 픽스처 실제 클릭 테스트 추가 — 역반전 실험에서 정확히 해당 테스트만 FAIL 확인 |
| 기능 | **교차 프레임 선택 밴드** — `_paintSelectionFromTextarea`가 전역 선택 범위와 엔진 로컬 glyph 오프셋을 혼용 → 이월 프레임에 밴드 미표시/어긋남 | 커버리지별 체인 베이스로 프레임 로컬 공간에 맞춰 클립 | 밴드 rect↔glyph 라인 런 정합 테스트 추가 |
| 품질 | `enumerateFootnoteBlocks`의 raw 파트 합산 루프 중복 + glyph/raw 인덱스 페어링 취약성 | `FootnoteGlyphBlock.chars` 엔진 단일 소스화, raw 페어링 제거 | 기존 674건 회귀 통과 |
| 품질 | 미주 목록 런 이어붙임이 `inlineToPlain`과 중복 / 불필요 캐스트·중복 삼항식 | `inlineToPlain` 단일 소스 사용·정리 | layout-editor tsc 0 |
| 프로세스 | **dist 순서 위반** — 최종 소스(16:39)가 dist 빌드(16:29) 이후, `check-dist-stamp` STALE 소스 체크리스트 4번이 불충족 | 소스 확정 후 재빌드(stamp OK) → layout-editor를 새 dist로 재검증 | `check-dist-stamp.mjs` OK |
| 기능 | **note 단축키 글자 크기 증감**(Ctrl/⌘+Shift+,/.) — `event.key` 매칭은 Shift 조합에서 실제 key가 `>`/`<`이 되므로 실제 키보드에서 무발화하고, shift 게이트 누락으로 Ctrl+, / Ctrl+. (body 계약 no-op)에도 발화 — jsdom 테스트가 `key: '.'`를 직접 주입해 은폐됨 | `_tryHandleNoteTextStyleShortcut`의 글자 크기 증감을 `event.code`(Period/Comma) + shift 게이트로 매칭 — body 키 계약(`if (shift)` 코드 매칭)과 정합 | 실제 키보드 형상 이벤트(`key '>'` + `code 'Period'`, `key '<'` + `code 'Comma'`) 단정 추가 — 결함 상태 FAIL→수정 후 PASS 확인 |

**2차 재검증 기록(2026-12-08, 위임 없이 직접 수행)** — 6.3 판정 조건 (a)~(d) 전부 재확인:
tsc 0/0 · vitest 678/678 · 733/733 · verify-note-edit 21항목 ALL PASS · `check-dist-stamp` OK(신규 결함 1건
수정분 포함 소스 확정 후 재빌드 → layout-editor를 새 dist로 재검증). (c) 역반전 검출력은 결함 상태를 실제 재주입해
확인 — 체인 클릭 오프셋·교차 프레임 선택 밴드 각각 정확히 해당 테스트만 FAIL. (d) `EDITING_EVENTS.md` note 절
(pending·체인 순서·머터리얼라이즈·세션 소유권·selection 상태)와 코드 계약 일치. 중복 구현(run-map 조합 외 런 조작)
·엔진-우선 위반 없음 확인.

**3차 재검증 기록(2026-12-09, 위임 없이 직접 수행)** — 6.3 판정 조건 (a)~(d) 재확인·소실 결함 1건 정정:
tsc 0/0 · vitest **679/679**(신규 회귀 1건 포함 — 하한 678 유지) · 733/733 · verify-note-edit 21항목 ALL PASS ·
소스 정정 확정 후 재빌드 → `check-dist-stamp` OK → layout-editor 재검증. (b) 계속 실표면 구동 — (c) 역반전을
**3건 전부 재주입으로 실측**: 체인 클릭 오프셋·선택 밴드 클리핑 제거·재호스트 선택 보존 제거 각각 정확히 해당
테스트만 FAIL. (d) `EDITING_DEVICES.md` 아님 — `EDITING_EVENTS.md` 세션 소유권 절에 재호스트 선택 보존 계약
추가(아래 F1). **신규 정정**:
- **F1** — 재호스트가 textarea 진행 중 선택을 붕괴시켰다(`_syncTextareaFromNote` 무조건 collapse) — § 3.2의
  "textarea 값·선택 보존" 위반. selection 시작이 다른 커버리지로 넘어가는 역방향 교차 확장 선택이 경계에서
  소실됨. 수정: 선택 보존 분기(매니저 상태 이미 갱신 — DOM만 정렬) + 실표면 회귀 테스트(밴드·상태·textarea
  선택 3중 단정). 검출력: 보존 분기 제거 시 정확히 해당 테스트만 FAIL.
- **사소** — 테스트 주석 오탈자(`overflor`→`overflow`, note-edit-manager.test.ts).

**4차 재검증 기록(2026-12-09, 위임 없이 직접 수행 — 구현 에이전트 완료 보고 검증)** — 6.3 판정 조건 (a)~(d) 재확인·
품질 정정 4건 적용: tsc 0/0 · vitest **678/678**(데드 계약 테스트 1건 제거 — 하한 678 유지) · 733/733 · verify-note-edit
21항목 ALL PASS · 소스 정정 확정 후 재빌드 → `check-dist-stamp` OK → layout-editor를 새 dist로 재검증. (c) 역반전을
**3건 전부 재주입으로 실측**: 체인 클릭 오프셋·선택 밴드 체인 베이스·재호스트 선택 보존 각각 정확히 해당 테스트만 FAIL
(15 중 1) 원복. (d) `EDITING_EVENTS.md` note 절 ↔ 코드 계약 일치 재확인. 구조 정합 재확인 — 단일 진입점 확장
(applyTextStyle/applyCharacterStyleName/setPendingNextStyle/adjustPendingMetric/togglePendingInlineStyle note 분기)·
런 조작은 run-map 조합 전용·커밋은 `updateFootnoteContent`/`updateEndnoteContent` 단일 경로·커버리지·체인 베이스는
`enumerateFootnoteBlocks`/`_resolveNoteChainEntries` 소비만 — **엔진-우선(G6)/중복 구현 위반 없음**. 정정:
- **F2** — `buildFootnoteGlyphAreas`가 블록 문자 수를 glyph 패스의 `displayAcc`와 동일값으로 재합산하는 중복 루프 보유 →
  `chars: displayAcc` 단일화(재합산 루프 제거).
- **F3** — WU-E 재호스트 재작성으로 생산 소비자를 잃은 유령 익스포트 `getFootnoteBlockRect`와 구 "note textarea 소비"
  계약 테스트를 제거(textarea 배치는 소유 커버리지 glyph bounds가 소유 — 본 패키지 내 소비자 0건 실측).
- **사소** — 주석 오탈자 2건(`갚주`·`갑주`→`각주` — edit-manager.ts pendingBaseStyle·_adjustNoteSelectionMetric 절) +
  `EDITING_EVENTS.md` 오탈자(`이워`→`이월`).
- (관찰, 미조치) edit-manager.ts `applyStyleName` JSDoc 일부가 `indentList` 위에 고립(선존 — 본 변경 scope 밖 이관) ·
  `onInsertEndnote`은 삽입 후 편집 다이얼로그 미개방(`onInsertFootnote`과 비대칭 — 계획 과제 밖 UX) · 미주 목록 클릭 시
  옵션 다이얼로그가 열린 채 편집 다이얼로그 중첩 개시(§ 3.1 계약은 스킴 없음 — 호스트 UX 판단 과제).

**후속 지시 해소 기록(2026-12-09 — 위 3건 관찰에 대한 사용자 판정·해소)** — ① 고립 JSDoc 해소: `applyStyleName`
소유자 원위 이관(`indentList`는 자기 JSDoc만 보유 — 동작 무변경). ② `onInsertEndnote` 해소: 삽입 성공 시
각주와 동일 액션(`noteKind 'endnote'` + 편집 다이얼로그 개시 — `NoteItemData | null` 반환 계약 소비). ③ 미주 목록
클릭 시 옵션 다이얼로그 중첩 개시는 **유지 확정**(§ 3.1 계약 스킴 존중 — 편집 종료 시 옵션으로 복귀하는 UX로 해석).
①② 소스 반영 후 전 계층 재검증: tsc 0/0 · 678/678 · 733/733 · verify-note-edit 21항목 ALL PASS · 재빌드 →
`check-dist-stamp` OK.

**5차 재검증 기록(2026-12-09, 위임 없이 직접 수행 — 구현 에이전트 완료 보고 재검증)** — 6.3 판정 조건 (a)~(d) 전부
재확인, 신규 결함 0건: tsc 0/0 · vitest 678/678 · 733/733 · verify-note-edit 21항목 ALL PASS · `check-dist-stamp` OK.
(b) 실 표면 구동 재확인 — 노트 테스트가 실제 MouseEvent 클릭·textarea selectionchange/input·실 DOM fixture·
parked 페이지에서 동작한다. (c) 역반전을 **3건 전부 재주입으로 실측**: 체인 클릭 오프셋(displayOffset 체인 베이스
합산 제거)·선택 밴드 체인 베이스 클립 제거·재호스트 선택 보존 분기 제거 — 각각 정확히 해당 테스트만 FAIL하고,
원복 후 25/25·전 계층 재검증·stamp OK 유지(소스 정체 — 재빌드 불필요). (d) `EDITING_EVENTS.md` note 절(footnote-click
detail·pending·체인 순서·머터리얼라이즈·세션 소유권·재호스트 선택 보존)과 코드 계약 일치. 구조 정합 재확인 — 단일
진입점(note 분기 7경로: applyTextStyle/applyCharacterStyleName/setPendingNextStyle/pendingNextStyle/pendingBaseStyle/
adjustPendingMetric/togglePendingInlineStyle)·커밋은 `updateFootnoteContent`/`updateEndnoteContent` 단일 경로·
런 조작은 run-map 조합 전용·커버리지/체인 베이스는 `_resolveNoteChainEntries`·`FootnoteGlyphBlock.chars` 단일 소스
소비만 — **중복 구현·엔진-우선(G6) 위반 없음**. 노트 단축키 키 계약이 body `_tryHandleTextStyleShortcut`와 일치
(리스트 들여쓰기 제외는 문서화된 정의 동작). (관찰, 사용자 판정 과제) 미주 옵션 다이얼로그 목록의 순서 마커가
배열 인덱스(`1.`, `2.` …)라 실제 참조 번호(번호 스타일·startAt·restartEvery·scope)와 어긋날 수 있음 — § 3.1
"읽기 전용 평문 목록" 계약 범위 내 동작이며 편집 진입 UX에 영향 없음.

**관찰 해소 기록(2026-12-09 — 미주 목록 마커 엔진 참조 번호 정밀화, 사용자 승인)** — InDesign 원칙(노트 UI가
표기하는 번호는 어느 표면이든 계산기 산출 번호 — 옵션 다이얼로그에는 목록 UI가 없어 목록 자체는 본 계획의 진입
UX) 확인 후 ① `EditManager.getNoteReferenceNumbers(): DocumentNoteNumbers | undefined` 접근자 추가
(layout-element — `_renumberAllNoteTokens`의 단일 소스 `computeDocumentNoteNumbers`를 **live 엔진 컨텍스트로
위임**, 읽기 전용·커밋·이벤트 없음, host·doc 부재 시 `undefined` — 호스트가 bare doc·엔진 생략 호출로 본문/PDF와
어긋나는 인덱스를 계산하는 경로를 구조적으로 차단). ② `EndnoteOptionsDialog` 목록 마커를 행 인덱스 → 엔진
`referenceText`로 교체(엔진 미산출 항목은 `—` — 임의 번호 표기 금지). ③ 실 표면 테스트 2건:
`note-edit-manager.test.ts`(koreanHangul·startAt 3·restartEvery story — 스타일·시작 번호·스토리 재시작 반영 단정,
엔진 679) + `long-doc-ui.test.tsx`(마커가 접근자 소비 · 행 인덱스 미표기 단정, 호스트 734). 검출력: 마커를 행
인덱스로 재주입 → 정확히 해당 테스트만 FAIL 확인(10중 1) 후 원복. 재빌드(승인) → `check-dist-stamp` OK
(928bfdd908c6) · layout-element 679/679 · layout-editor 734/734 · verify-note-edit 21항목 ALL PASS. 남는 한계:
목록 행 순서는 레지스트리 순서(본문 토큰 이동 시 번호 순서와 분기 가능 — 마커가 각 행의 실제 번호를 표기하므로
표기 자체는 사실상 정확, 정렬 UX는 별도 과제).

**정렬 해소 기록(2026-12-09 — 미주 목록 행의 번호순 정렬, 후속 지시)** — 남는 한계(행 순서) 해소: 다이얼로그가
`orderedEndnoteIds`(엔진 번호 발생 순서 = 문서 읽기 순서 — 접근자 기존 출력 소비, 신규 API 없음) 순으로 행을
정렬하고 무번호 항목은 번호 부여 행들 뒤에 레지스트리 순으로 말미 배치한다(안정 정렬 단일 소스 — 독자 정렬 로직
없음, 엔진 `orderedEndnoteIds` 소비만). 소비 근거: 접근자 테스트에 `orderedEndnoteIds === ['en-1','en-2']`
단정 추가(엔진 번호 발생 순서 계약 — 기존 engine 테스트가 footnote만 단정하던 격차 보완). 호스트 테스트를
레지스트리 역순+무번호 fixture로 확장(마커·행 순서·무번호 말미 동시 단정). 검출력: 정렬 제거 결함 재주입 →
정확히 해당 테스트만 FAIL(10중 1) 확인 후 원복. layout-element 소스(테스트 단정) 확정 후 **재빌드 →
`check-dist-stamp` OK(7ddd2fbf4bc0)** → layout-editor 재검증: tsc 0 · 734/734 · layout-element 679/679 ·
verify-note-edit 21항목 ALL PASS — 전 표면 재검증 통과.

**6차 재검증 기록(2026-12-09, 위임 없이 직접 수행 — 구현 에이전트 완료 보고 재검증)** — 6.3 판정 조건 (a)~(d)
전부 재확인: tsc 0/0 · vitest **680/680** · **737/737**(호스트 +3 — 미주·각주 삽입/폴백 진입 wiring 실표면
통합 테스트 3건) · verify-note-edit 21항목 ALL PASS · 전 계층 재검증. (b) 실 표면 구동 재확인 — 노트 테스트가
실제 MouseEvent 클릭(엔진 glyph 좌표 환산 px 주입)·textarea selectionchange/input·실 DOM 체인 fixture·
엔진 번호(koreanHangul·startAt 3·story 재시작 → "다") 단정으로 동작한다. (c) 판정 취지 재확인 —
역반전 검출력 테스트(체인 클릭 오프셋·선택 밴드 체인 베이스·재호스트 선택 보존)가 실 표면 상주. (d)
`EDITING_EVENTS.md` note 절(상태·pending·체인 순서·머터리얼라이즈·세션 소유권·재호스트 선택 보존)↔코드 계약
일치. 구조 정합 재확인 — 단일 진입점 note 분기 7경로·런 조작 run-map 조합 전용·커밋 `updateFootnoteContent`/
`updateEndnoteContent` 단일 경로(patchEndnoteStoryBody·syncEndnoteStories 재구현 없음)·커버리지/체인 베이스는
`enumerateFootnoteBlocks`/`FootnoteGlyphBlock.chars` 엔진 단일 소스 소비 — **엔진-우선(G6)/중복 구현 위반 없음**.
신규 결함 0건 — 품질 수렴 2건 적용:
- **F4** — 노트 prefix 길이 산술(`noteNumberText.length + separator.length`)이 편집 계층 4곳
  (edit-manager `_materializeOwnedNoteFrame`·`getNoteBlockCoverages`, 컨트롤러 `_paintCaret`·
  `_paintSelectionFromTextarea`)에서 인라인 중복 — 엔진 단일 소스 `footnotePrefixLength` 소비로 수렴
  (G6 prefix 규약의 단일 소스화 — 정확 동등 변환).
- **사소** — 컨트롤러 `_syncTextareaFromNote` if/else 본문 들여쓰기 붕괴(4칸) 정합 — 동작 무관 포맷.
정정 확정 후 재빌드 → `check-dist-stamp` OK(257e8b98e8d1) → layout-editor를 새 dist로 재검증 통과.

**UX 해소 기록(2026-12-09 — 사용자 지시: 옵션 다이얼로그 분리 개시·캐럿 색상 인디자인 표준)** — ① **미주 목록
클릭 시 옵션 다이얼로그를 종료하고 편집 다이얼로그만 개시**한다(§ 6.1 ③의 중첩 유지 정책을 사용자 지시로
정정 — 모달 중첩 시각 혼잡 해소, 편집 종료 시 캔버스 복귀). 호스트 배선(`onEditEndnote`에서
`setEndnoteOptionsDialogOpen(false)`)이 수행한다. 실 표면 통합 테스트 추가 — 리본 '주석 설정' → '문서 미주
옵션…' → 목록 클릭 → 옵션 title 소실·편집 다이얼로그 개시 동시 단정(배선 제거 재주입 시 해당 테스트만 FAIL).
② **note 커밋 DOM 캐럿 색상이 삽입점 유효 스타일의 색을 따른다**(인디자인 캐럿 표준 — 본문 커서 `currentColor`
규약의 note 경로. 커밋 DOM은 프레임 shadow root 직속이라 CSS 상속이 노트 런의 색을 반영하지 못해 `_paintCaret`
에서 명시 적용 — `manager.currentStyle` 삽입점 스타일 소비, 캐럿 이동·커밋마다 재판정). 색상 해석은 신규 공유
단일 소스 `utils/css-color.ts resolveCssColorName`(빈 입력 검정 폴백·미해석 입력 문자열 반납 — ColorRegistry
시맨틱)으로 수렴하고 각주 glyph 렌더의 로컬 헬퍼도 동일 소비로 중복 제거. 실 표면 테스트(채색 런 내부 커서 →
렌지리 hex, 무색 런 → 검정 폴백 단정) 추가 — 배경 고정(#000000) 재주입 시 해당 테스트만 FAIL.
`EDITING_EVENTS.md` footnote-click 절에 캐럿 색상 계약 명시. 전 계층 재검증은 7차 기록 참조.

**7차 재검증 기록(2026-12-09, 위임 없이 직접 수행 — UX 해소 2건 정정 검증)** — layout-element tsc 0/0 ·
vitest **681/681**(+1 — 캐럿 색상 실 표면 테스트) · verify-note-edit 21항목 ALL PASS · 정정 확정 후 재빌드 →
`check-dist-stamp` OK(bfac94ebb1d3, 261 files) → layout-editor를 새 dist로 재검증: tsc 0 · **738/738**(+1 —
미주 목록→옵션 종료·편집만 개시 통합 테스트). 구조 정합 유지 — 색상 해석이 `resolveCssColorName` 공유 단일
소스로 수렴(각주 glyph 렌더·note 커밋 DOM 캐럿 두 표면 소비 — 중복 없음), 옵션 종료는 호스트 배선 단일 지점.
**중첩 UX(§ 6.1 ③)의 정정 결정과 캐럿 색상 계약은 본 기록과 EDITING_EVENTS.md footnote-click 절이 단일 기준.**


### 6.2 문서화 한계의 근본 해소 (후속 지시 — P3-G2 보류·§ 4 한계 정정)

계획 본문의 "pending 서식 구현 금지(§ 4)"/가상화·체인 순서 한계(§ 4·3.2)는 **당시 WU-3 범위
가드였다**. 후속 지시로 아래 4건이 body 표면과 동일 계약으로 편입되어 근본 해소되었고 —
우회(노트 전용 API)가 아닌 계약 편입이다. 상세 계약의 단일 소스는
`packages/layout-element/docs/EDITING_EVENTS.md`의 note 편집 절
(**"pending style"**·**"체인 순서·머터리얼라이즈"** — 본 계획 상태행과 본 절의 기록 동기화).

1. **커서(pending) 기반 서식** — `applyTextStyle` note 커서 상태(선택 없음)는 pending
   시드(삽입점 유효 스타일)·이후 입력 적용. `setPendingNextStyle`/`pendingNextStyle`/
   `pendingBaseStyle`/`adjustPendingMetric`/`togglePendingInlineStyle` + 노트 textarea
   단축키(B/I/U/X/O 토글·크기/자간/장평/공백비율 증감 — body 키 계약 동일)를 note 분기로
   라우팅. 커밋(`setNoteBodyText`)이 pending을 삽입 런에 적용(spliceNoteContent
   `insertStyle` 옵션 — run-map 조합 전용 유지)하고 연속 타이핑 동안 유지. 해제 계약은 body
   동일(사용자 커서 이동·선택 해제, 커밋 에코는 타이핑 판정, 포커스 종료 해제).
2. **리본 반영** — `currentStyle`·`styleChange`가 note 커밋 DOM 컨트롤러 없이도
   `event.style`(노트 삽입점 유효 스타일+런 오버라이드)·`event.pendingStyle`을 채우고,
   `use-editor-selection-style`이 `noteFocusChange` 채택/해제(진입 채택·종료 body focus
   상실과 동일 정리)로 리본 상태를 따른다(채택 계약 body와 동일).
3. **parked 커버리지** — 커서의 소유 구간이 parked(미마운트) 프레임이면 매니저가 호스트
   `ensureTextFrameMounted` 계약(`_materializeTextFrame` — body 포커스 리다이렉트와 동일
   계약 재사용)으로 마운트하고 세션이 재판정에서 재호스트한다. 가시 마운트 마지막 블록
   실구간 안 커서는 발화하지 않고(확장 꼬리 바인딩 유지), 오버셋 꼬리(표시 컨텐츠 전체
   밖)는 정의된 커버리지 상실 동작을 유지한다.
4. **체인 순서** — 커버리지 나열·체인 베이스가 DOM 문서 순서를 노트 토큰 스토리의
   `textFrameIds` 순서로 교체(`_resolveNoteChainEntries` 단일 소스). parked 프레임도
   엔진 유지 계약(§ 4의 전제)에 따라 체인 문자 수 집계에 참여한다 — 표시 오프셋 산출의
   참. 스토리 미해석(레거시 단일 페이지)은 문서 순서 폴백.

**남는 구조적 경계**(해소 대상 아님 — 정의 동작): 오버셋 꼬리 커서(표시 컨텐츠 밖 — 소유
프레임 부재)와 note 문단 필드 주입(별도 계획 과제 — 표시는 currentStyle 제공).

### 6.3 재차 검증 명령·판정 (기준점)

```bash
# 1) 엔진·편집 계층
cd packages/layout-element && pnpm tsc --noEmit && pnpm vitest run   # 0 오류 · 678/678 (하한 — 신규 항목 증가 가능)
npx tsx scripts/verify-note-edit.mjs                                  # 21항목 ALL PASS
# 2) dist 정합 (재빌드는 승인 필요 — stamp 불일치면 STALE 경고)
node scripts/check-dist-stamp.mjs                                     # stamp OK
# 3) 호스트 계층 (dist 기준)
cd ../layout-editor && pnpm tsc --noEmit && pnpm vitest run           # 0 오류 · 733/733 (하한)
```

판정 조건: (a) 위 명령 전부 통과, (b) 변경 표면의 회귀 테스트 —
`note-text-controller.test.ts`(체인 클릭·선택 밴드·pending·단축키·parked 머터리얼라이즈)·
`note-edit-manager.test.ts`(커버리지·스토리 역순 체인·서식) — 이 실제 표면을 구동하는지,
(c) 역반전 검출력이 보존되는지(결함 2건의 테스트는 결함 상태에서 FAIL이어야 한다),
(d) 문서 단일 소스 — `docs/EDITING_EVENTS.md` note 절과 코드 계약이 일치하는지.
기준 하한 수치(678·733·21)보다 **테스트의 실제 표면 구동 여부**가 우선 판정 기준이다 —
하한은 회귀 소실 감지용이다.
