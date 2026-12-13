# 각주 본문 편집 — 일반 텍스트 프레임과 동일한 메커니즘으로 전환 (구현 설계)

> **문서 성격**: 그린필드 에이전트가 이 문서만 보고 즉시 착수할 수 있는 구현 설계.
> 계획의 검증 절은 **구속력 있는 수용 계약**이다(`AGENTS.md` → PLAN IMPLEMENTATION CHECKLIST).
>
> **기준선(baseline)**: 이 문서의 "현재 상태"는 전부 되돌린 소스를 기준으로 한다.
> - `packages/layout-element`(서브모듈) `HEAD = 2879d7b` — 작업 트리 깨끗함, dist 재빌드 완료
> - `publix`(부모) `HEAD = 92cd525d` — 작업 트리 깨끗함
> - 기준선 검증: layout-element `tsc` 0 에러 · vitest **720/720**
> - 이 기준선 위에서 시험했던 각주 영역 클릭·캐럿·성능 패치는 **전부 되돌려졌다**(보존: 서브모듈 `stash@{0}` — 설계의 근거가 아니며 참조하지 않는다).
>
> **설계 원칙(의뢰 조건)**: 엔진 우선 · 단일 소스 · pdf-gen 동일 출력 · 근사구현 금지 · 최소수정 구현 금지 · 중복구현 금지 · 리팩터링 지향.

---

## 0. 한눈에 보기

| 항목 | 내용 |
| --- | --- |
| 목표 | 각주(footnote) 본문 편집을 **일반 텍스트 프레임과 동일한 메커니즘**(같은 진실의 위치 + 같은 입력 코어 + 같은 동기화)으로 전환 |
| 범위 | Phase A(엔진 진실·동기화·진입·표시) → Phase B(편집 코어 추출) → Phase C(텍스트 서비스: 찾기/바꾸기) |
| 제외 | 각주 밴드를 실제 텍스트 프레임으로 승격(§8) — 트리거 충족 전까지 하지 않음 |
| 의무 | 공유 메커니즘은 **한쪽이 수정되면 양쪽을 함께 수정·검증**(§11). 화면과 pdf-gen은 **같은 엔진 산출**이어야 함(§1.3) |
| 완료 정의 | Phase별 수용 계약(§9) + 전체 회귀 코퍼스 통과 + 인쇄 동일성 단언 통과 + 스펙 동기화 |

**왜 이 설계인가** — 일반 텍스트와 각주의 차이는 "입력 표면"이 아니라 **본문이 어디에 저장되는가**이다.

- 일반 텍스트: 본문이 **엔진의 프레임 모델**(`TextFrameEngine.textContent`)에 있다. 키 입력 → 엔진 모델 갱신 → **그 체인만** 재배치 → 다시 그림. 저장·undo는 호스트가 **디바운스**한다.
- 각주 본문: **엔진의 문서 데이터**(`DocumentEngine._data.footnotes`)에 있다. 화면의 각주 밴드는 같은 엔진이 컬럼·프레임 구조에 맞춰 **파생 배치**한다.

둘은 이미 **같은 곳(엔진)** 에 진실을 둔다. 현재 각주 편집이 다른 것은 편집 한 글자마다 **문서 전체를 다시 주입**하기 때문이다. 정직한 일원화는 두 층이다.

1. **같은 진실의 위치·같은 동기화**(Phase A): 각주 본문도 **엔진에 직접** 쓰고 **소유 체인만** 재배치한다. 문서 반영은 본문과 같은 디바운스 경로를 탄다.
2. **같은 입력 코어**(Phase B): 커서·선택·IME·클립보드·서식·단축키를 **하나의 구현**으로 추출해 두 표면이 같은 코드를 쓴다.

---

## 1. 세 가지 구속 조건 (모든 설계 결정의 기준)

이 세 조건은 이미 텍스트 프레임이 지키는 규칙이다(`packages/layout-element/AGENTS.md` Engine-First Principle · Single-Source Invariants). 각주 편집도 **같은 수준**으로 지켜야 한다.

### 1.1 엔진 우선 (Engine-first)

| 규칙 | 각주에 적용한 뜻 |
| --- | --- |
| 배치 계산은 엔진만 한다 | 각주 밴드의 높이·블록·글리프 기하는 `footnote-layout.ts`가 계산한다. 편집 계층·DOM은 mm를 계산하지 않는다 |
| 각주 본문의 진실은 엔진에 있다 | 편집 중인 각주 본문은 `DocumentEngine`에 기록된다. 매니저·컨트롤러·호스트에 **사본(드래프트)을 두지 않는다** |
| DOM은 표시만 한다 | 각주 글리프 기하의 단일 소스 `buildFootnoteGlyphAreas`를 canvas·DOM·인쇄가 소비한다. 편집 중이라고 다른 경로로 그리지 않는다 |
| 엔진은 DOM을 모른다 | 새 엔진 API는 `src/engine/`에 있고 DOM 타입을 받지 않는다. `scripts/verify-engine-node.mjs` 통과를 유지한다 |

### 1.2 단일 소스 (Single source)

| 진실 | 단일 소스 | 지켜야 할 것 |
| --- | --- | --- |
| 각주 본문 텍스트 | `DocumentEngine._data.footnotes` | 편집·다이얼로그·찾기바꾸기·에이전트 op가 **같은 기록 API**로 쓴다 |
| 문서 데이터 읽기 | `DocumentEngine.extractData`(`footnotes`를 `_data`에서 그대로 내보낸다) | 저장되는 값이 **항상 화면 엔진이 쓴 값**이다 |
| 인라인 콘텐츠 연산 | `inlineToPlain`·`plainToInline`(`run-map.ts`), `replaceTextInRange`(`find-replace.ts`), `spliceNoteContent`(`note-content-splice.ts`) | 본문과 각주가 **같은 함수**를 쓴다. 표면별 변환을 새로 만들지 않는다 |
| 각주 글리프 기하 | `buildFootnoteGlyphAreas` / `buildTableFootnoteGlyphAreas` | 캐럿·선택·하이라이트·클릭 히트·인쇄가 모두 여기서 좌표를 얻는다 |
| 각주 본문 조판 엔진 | `TextFrameEngine`(서브 인스턴스, `measureFootnoteWithEngine`) | 각주 전용 줄바꿈기를 만들지 않는다. 본문과 같은 엔진이 같은 규칙으로 감는다 |

### 1.3 pdf-gen 동일 출력 (Print parity)

**현행 구조(확인 완료)**: pdf-gen은 저장된 `DocumentData`로 `PageEngine`을 구축해 `DocumentEngine`에 편입하고(`apps/pdf-gen/src/document-pdf/extract-post-data.ts`) `printPostData`를 얻는다. 각주의 인쇄 기하는 `paragraph-print.ts`가, 화면 기하는 `paragraph-canvas.ts`가 각각 **같은 `buildFootnoteGlyphAreas`**에서 얻는다.

**따라서 동일 출력의 조건은 하나다**: *pdf-gen에 들어가는 `DocumentData.footnotes`가 화면 엔진이 배치에 쓴 값과 같아야 한다.*

이 조건이 §4-A의 설계를 결정한다. 편집 중인 본문이 엔진 밖에 있으면(예: 매니저의 임시값) 화면은 새 값을, 저장 데이터는 옛 값을 가리켜 **화면과 인쇄가 어긋난다**. 그래서 각주 본문은 엔진에 직접 기록한다.

**동일성의 정의(수용 계약 §9.7)**: 각주 편집 후 다음 세 가지가 같아야 한다.

1. 화면 엔진의 각주 인쇄 기하(`printPostData`의 각주 글리프·구분선)
2. 저장 데이터로 pdf-gen 파이프라인을 돌린 결과
3. 같은 데이터를 **새 엔진에 전체 조판**했을 때의 결과

세 값이 같으면 "화면 = 인쇄 = 저장"이고, 편집 중의 국소 재배치가 전체 재배치와 다른 상태를 만들지 않았다는 뜻이기도 하다.

---

## 2. 용어

| 용어 | 뜻 |
| --- | --- |
| **본문 표면** | 일반 텍스트 프레임. `LayoutTextFrameElement` + `TextEditController` |
| **각주 표면** | 각주 본문을 편집하는 표면. 현재 `NoteTextController` |
| **논리 텍스트** | 한 번에 편집되는 하나의 문자열. 본문은 **스토리**, 각주는 **노트 본문**. 둘 다 여러 프레임에 걸칠 수 있다 |
| **호스트 요소** | 논리 텍스트의 일부를 실제로 그리는 프레임 요소 |
| **밴드** | 프레임/컬럼 하단의 각주 영역. 필요 높이만큼 본문 하단 한계(`bodyMaxBottomMm`)를 올린다 |
| **커버리지** | `NoteBlockCoverage` — 노트 본문의 한 구간을 그리는 블록(프레임·컬럼·기하 포함) |
| **이월(carry-over)** | 밴드에 다 못 들어간 각주가 다음 컬럼/프레임에 이어지는 것(`FootnoteCarryOver`) |
| **소유 체인** | 각주의 참조 토큰이 든 스토리의 프레임들(또는 표 스토리의 조각들). 각주 본문 변경이 영향을 주는 **유일한 범위** |
| **채널** | `text`(스토리 체인 밴드) / `stream`(표 스토리 조각 하단 스트림) |

---

## 3. 현재 상태 (기준선 `2879d7b`)

### 3.1 일반 텍스트 편집 — 유지해야 할 정상 동작 (각주의 목표 모델)

| 항목 | 구현 | 위치 |
| --- | --- | --- |
| 진실의 위치 | 프레임 모델 `TextFrameEngine.textContent`(엔진) | `text-edit-controller.ts`, `run-map.ts` |
| 키 입력 처리 | 모델에 직접 기록 → 그 체인 재배치 → 다시 그림 | 같은 파일 |
| 문서 읽기 | 요소의 `data` getter가 엔진 `extractData`에 위임 → 입력 즉시 반영 | `text-frame.element.ts` |
| 문서 반영 타이밍 | 컨트롤러가 `textChange` 통지 → 호스트가 2초 디바운스로 동기화·스냅샷 | `layout-editor.tsx` `handleTextChange` L555~580 |
| 히트 표면 | **인터랙션 레이어**(단일 히트 표면, `z-index 9999`). 표시 요소는 `pointer-events: none` | `_updateInteractionLayer` |
| 인쇄 | 엔진 `printPostData` → pdf-gen. 화면과 같은 엔진 | `paragraph-print.ts` |

### 3.2 각주 편집 — 기준선의 실제 동작과 결함

| # | 항목 | 기준선 상태 | 근거 |
| --- | --- | --- | --- |
| B1 | **canvas 모드에서 각주 영역 진입 불가** | `render()`의 canvas 분기가 `_renderFootnoteAreas()` **전에 조기 반환**한다. 제품 경로(기본 `renderMode='canvas'`)에서는 각주 본문이 픽셀로만 그려져 클릭 대상이 없다 | `text-frame.element.ts` L590~644 |
| B2 | **입력마다 문서 전체 재주입** | `_handleInput` → `setNoteBodyText` → `updateFootnoteContent` → `_commitDocumentMutation` → `host.data = normalizeDocumentData(next)`. 본문은 모델에 직접 쓰는 것과 대비된다 | `note-text-controller.ts` L43~47, `edit-manager.ts` |
| B3 | **세션 DOM 재구축** | 재배치 중간에 커버리지가 일시 `null`이 되면 세션 DOM(textarea·캐럿)을 지우고 다시 만든다 | `note-text-controller.ts` `_mountInOwnedFrame` L176~191 |
| B4 | **캐럿 폭이 본문과 다름** | 각주 캐럿 `1px`, 본문 커서 `2px` | `note-text-controller.ts` L248, `cursor.element.ts` L71 |
| B5 | **레이아웃 모드 다이얼로그 폴백 사멸** | `LayoutSelectionController`가 document **캡처** 단계 `click`을 소비한다. 표 스트림만 예외 처리 | `layout-selection-controller.ts` L87~88, L855 |
| B6 | **클릭 히트가 '최근접' 판정** | `getFootnoteBlockHitFromAreas`는 거리 임계 없이 항상 최근접 글자를 돌려준다(커서 배치용) | `footnote-layout.ts` L1276 |
| B7 | **찾기/바꾸기 대상 제외** | `collectDocumentTextMatches`는 스토리·프레임만 순회 | `edit/find-replace.ts` L378 |
| B8 | **각주 포커스에서 명명 문단 스타일이 다른 프레임에 적용됨** | 각주에 편집 포커스가 있고 다른 프레임이 선택된 상태에서 `applyStyleName('제목')`을 호출하면 `true`를 돌려주고 **선택된 다른 프레임의 텍스트 프레임에 `제목`이 적용**된다. 각주 본문은 바뀌지 않는다. 리본의 문단 스타일 컨트롤은 각주 포커스에서도 활성 상태로 남는다(§3.5) | `edit-manager.ts` `applyStyleName` L1550, `use-editor-selection-style.ts` `handleFocusChange`·`handleNoteFocusChange`, `text-style-ribbon-group.tsx` L307 |

### 3.3 현재 **중복 구현**된 메커니즘 (일원화 대상)

| # | 메커니즘 | 본문 | 각주 |
| --- | --- | --- | --- |
| D1 | 입력 이벤트 처리 | `_onInput` | `_handleInput` |
| D2 | IME 조합 수명 | `_onCompositionStart/Update/End/Cancel` | `_handleCompositionStart/End`(update·cancel 없음) |
| D3 | 키보드 | `_onKeydown`(내비게이션·서식·목록·단축키) | `_handleKeydown`(Escape·서식만) |
| D4 | 서식 단축키 | `_tryHandleTextStyleShortcut` | `_tryHandleNoteTextStyleShortcut` |
| D5 | pending style 상태 | `_pendingNextStyle` | `_notePendingStyle`(매니저) |
| D6 | 클립보드 | 복사·잘라내기·붙여넣기 직접 구현 | **미구현**(textarea 네이티브에 의존) |
| D7 | 마우스 선택 | mousedown/move/up·더블/트리플클릭 | textarea `selectionchange`에 의존 |
| D8 | 커서 표시 | `<x-layout-cursor>` | `div[data-footnote-caret]` |
| D9 | 선택 표시 | `<x-layout-selection>` + 스레드 mask | `div` 밴드 직접 생성 |
| D10 | 포커스 이동(재호스트) | 스레드 교차 이관 | 커버리지 재호스트 |
| D11 | 좌표 환산 | `text-edit-coordinate-mapper` | `_resolveNoteHit` / `_resolveNoteStreamHit`(표) |
| D12 | 인라인 서식 적용 | `applyTextStyle` 본문 경로 | `applyNoteInlineStyle`·`_noteInsertionStyle` |
| D13 | 문단 스타일 명령 | 컨트롤러의 문단 속성·명명 문단 스타일 경로 | **없음**(각주 분기 부재 → B8) |

### 3.4 각주·미주의 스타일 지원 범위 (기준선 — 코드 확인 + 실브라우저 재현)

**데이터 모델**(`NoteItemData`, `note.type.ts` L75~79): 본문은 `string | (string | TextInlineData)[]`이고 문단은 `paragraphs?: ParagraphBlockStyle[]`로 저장된다. `ParagraphBlockStyle`는 **본문 텍스트 프레임과 같은 타입**이다(`styleName`·`paragraphStyle`·`textStyle`, `text-frame.type.ts` L29~36).

| 항목 | 각주(footnote) | 미주(endnote) | 근거 |
| --- | --- | --- | --- |
| 런 단위 글자 속성(굵기·크기·색·자간·장평·밑줄 등 `TextInlineStyle` 15종) | **지원** | **지원** | 데이터는 `TextInlineData.textInlineStyle`, 조판은 본문과 같은 `TextFrameEngine`으로 처리 |
| 명명 글자 스타일(런) | **선택 영역이 있을 때만** 편집 가능 | 지원 | `applyNoteCharacterStyleName`(L7792) |
| 커서 상태 서식(pending: 다음 입력에 적용) | 지원 | 지원 | `applyNoteInlineStyle`(L7769), `_notePendingStyle` |
| 문단 속성(정렬·들여쓰기·행간 등 `ParagraphStyle`) | 데이터·조판은 가능. **편집 API 없음**(`applyTextStyle`의 문단 패치가 `false`) | 지원 | `applyTextStyle` 각주 분기 L1408~1414. 조판은 `resolveBlockParagraphStyle`로 블록별 반영 |
| 명명 문단 스타일 | 편집 미지원 + **B8 결함(다른 프레임에 적용)** | 지원 | `applyStyleName` L1550 |
| 각주 전체의 기본 문단 스타일 | 지원(문서 옵션 `footnoteParagraphStyleName`) | 지원(`endnoteOptions`) | `note.type.ts` L45·L70 |
| 참조 번호의 글자 스타일 | 지원(문서 옵션 `referenceCharacterStyleName`·`referencePosition`) | 지원 | `note.type.ts` L43~44 |
| 목록·번호 매기기(리본의 목록 컨트롤) | **미지원**. 목록 번호 해석은 페이지의 텍스트 프레임 엔진만 대상 | 지원(스토리 프레임이라 대상에 포함) | `resolveDocumentListCounters`(`document-engine.ts` L2127) |
| 다이얼로그에서 서식 지정 | **불가**(평문만 입력). 기존 런은 보존 | 같음 | `spliceNoteContent` |

**미주가 다른 이유**: 미주 본문은 스토리(`role: 'endnote'`)로 만들어져 일반 텍스트 프레임처럼 조판·편집된다(`endnote-sync.ts` L368~418). 그래서 글자·문단·명명 스타일·목록이 모두 본문과 같은 경로를 탄다. 각주 본문은 문서 레지스트리에 있고 인컨텍스트 편집은 별도 경로(`NoteTextController`)라서 위 표의 차이가 생긴다.

**확인 방법**

- B8은 실브라우저에서 재현했다(Chromium, 되돌린 기준선 소스): 각주 `fn-1`에 `focusNote`, 다른 프레임 `f-b`를 `selectLayout` → `applyStyleName('제목')` → 반환 `true`, `tf-b`의 `styleName === '제목'`, 각주 본문 변화 없음. 같은 상태에서 `applyTextStyle({}, { textAlign: 'right' })` → 반환 `false`, 변화 없음.
- 리본 동작은 코드로 확인했다(`use-editor-selection-style.ts`, `text-style-ribbon-group.tsx`). 편집기 전체를 띄워 리본을 직접 조작하지는 않았다.

### 3.5 스펙-코드 불일치 (기존 사례)

`packages/layout-element/RULES.md` §2.6은 "`<x-layout-cursor>`는 고정 **1px**"이라고 적혀 있으나 코드는 본문 2px·각주 1px이다. 한쪽만 수정해 스펙과 다른 쪽이 어긋난 사례다(§11의 규율이 필요한 이유). Phase A에서 코드·스펙을 함께 바로잡는다.

---

## 4. 목표 상태

### 4.1 목표 아키텍처

```
                      진실(단일 소스): 엔진
   ┌──────────────────────────────────────────────────────────────┐
   │  TextFrameEngine.textContent      DocumentEngine._data.footnotes │
   │  (본문 = 스토리 모델)               (각주 본문)                       │
   └───────────────┬───────────────────────────────┬──────────────────┘
                   │ 쓰기: 모델 직접 갱신             │ 쓰기: 엔진 API(새)
                   │ 배치: 소유 체인 재배치            │ 배치: 소유 체인 재무장+재배치
                   └───────────────┬─────────────────┘
                                   │  읽기: extractData → DocumentData
                                   │  통지: textChange → 호스트 디바운스 동기화·스냅샷
                                   │  인쇄: printPostData (pdf-gen과 같은 엔진)
                   ┌───────────────┴─────────────────┐
                   │      공유 편집 코어 (src/edit/core)  │
                   └──────┬───────────────────┬──────┘
              본문 표면 어댑터              각주 표면 어댑터
```

### 4.2 목표 동작 (사용자 체감)

1. 각주 본문을 클릭하면 **canvas 모드에서도** 그 자리에서 편집이 시작된다.
2. 커서·선택·드래그·더블클릭·Ctrl+A·Shift 확장이 **본문과 동일한 규칙**으로 동작한다.
3. 한글·중국어·일본어 IME 조합이 본문과 동일하게 동작한다.
4. 복사·잘라내기·붙여넣기가 본문과 **동일한 경로**로 동작한다.
5. 서식 단축키와 pending 서식이 본문과 동일하게 동작한다.
6. 각주가 여러 컬럼/프레임에 걸쳐 있어도 커서가 경계를 넘나들며 편집된다.
7. **타이핑이 빠르다**: 키 입력당 비용은 소유 체인 재배치뿐이다.
8. 캐럿이 사라지지 않는다(키 입력마다 세션 DOM이 재구축되지 않는다).
9. 캐럿 폭·색 규칙이 본문 커서와 같다.
10. Undo 단위가 본문과 같다(입력 묶음 1회).
11. **저장하면 방금 편집한 각주가 그대로 저장되고, pdf-gen 결과가 화면과 같다.**
12. 본문 편집의 **기존 동작이 하나도 바뀌지 않는다**(회귀 0).
13. 각주 본문의 **문단 속성·명명 문단 스타일**이 본문과 같은 경로로 지정된다(§4.4).
14. 각주 포커스에서 문단 스타일을 지정해 **다른 프레임이 바뀌지 않는다**(B8 해소).
15. 각주에서 쓸 수 없는 기능(목록·번호 매기기)은 **리본이 비활성화**해 알려준다.

### 4.3 목표 수치

| 지표 | 기준선 | 목표 |
| --- | --- | --- |
| 키 입력당 배치 범위 | 문서 전체 재주입 | **소유 체인만**(무관 스토리·페이지의 배치 호출 수 0) |
| 키 입력당 문서 재주입(`host.data =`) 횟수 | 1회 | **0회** |
| 키 입력당 세션 DOM 재구축 | 최대 1회 | **0회** |
| canvas 모드 각주용 DOM 노드 | 0개(단, 진입 불가) | **0개**(진입 가능) |
| 편집 직후 `extractData.footnotes` | 마지막 커밋 값 | **항상 최신** |
| 화면 인쇄 기하 ≡ pdf-gen ≡ 전체 재조판 | (편집 경로 없음) | **일치** |
| 본문 회귀 코퍼스 | 통과 | **동일하게 통과**(항목 수 감소 금지) |

### 4.4 각주 본문의 스타일 지원 방침

기준선의 지원 범위는 §3.4 표와 같다. 목표 상태에서 각 항목을 어떻게 다루는지 정한다.

| 항목 | 방침 | 이유 |
| --- | --- | --- |
| 런 단위 글자 속성 | **유지하고 코어로 일원화** | 이미 지원된다. 편집 경로가 본문과 별개(D12)이므로 Phase B에서 코어의 서식 경로로 합친다 |
| 명명 글자 스타일 | **유지하고 코어로 일원화**. 선택 영역이 있을 때만 적용되는 현행 규칙은 본문과 같은지 파리티 코퍼스로 확인한다 | 같음 |
| 문단 속성(정렬·들여쓰기·행간 등) | **지원하도록 추가** — 본문과 같은 경로로 | 데이터가 같은 타입(`ParagraphBlockStyle`)이고 조판 엔진이 이미 반영한다(`resolveBlockParagraphStyle`). 빠진 것은 편집 경로뿐이다 |
| 명명 문단 스타일 | **지원하도록 추가** — 각주 문단의 `styleName`을 본문과 같은 방식으로 설정 | 같음. B8 결함은 이 작업이 없어서 생긴 것이므로 이 작업으로 해소한다 |
| 각주 전체의 기본 문단 스타일(문서 옵션) | 유지 | 문서 옵션 다이얼로그의 영역 |
| 목록·번호 매기기 | **지원하지 않음**을 명시하고 리본에서 비활성화 | 번호 해석(`resolveDocumentListCounters`)은 페이지의 텍스트 프레임 엔진만 대상이고 각주 조각 엔진은 없다. 지원하려면 번호 해석에 각주 조각을 편입해야 한다(§8.2 재검토 트리거) |
| "적용 후 다음 스타일" 전환 | **지원하지 않음**을 명시 | 본문 전용 기능. 각주 문단에 요구되면 §8.2 트리거 |
| 다이얼로그에서 서식 지정 | 지원하지 않음(평문 입력, 기존 런 보존) | 다이얼로그는 평문 편집 수단. 서식은 인컨텍스트 편집에서 지정한다 |

**지원하지 않는 기능의 처리 원칙**: 각주 포커스일 때 쓸 수 없는 명령은 (a) 매니저가 `false`를 돌려주고 **다른 대상에 적용하지 않으며** (b) 리본이 해당 컨트롤을 비활성화한다. 지금의 B8은 (a)가 지켜지지 않은 사례다.

---

## 5. Phase A — 엔진 진실·동기화·진입·표시

Phase A는 Phase B 이전에도 단독으로 배포할 수 있으며, 엔진·매니저·요소 계층만 다룬다. Phase B가 이 결과물을 그대로 사용한다.

### A-1. 엔진 API — 각주 본문 직접 기록과 소유 체인 재배치

**문제**: B2.

**핵심 관찰 두 가지**:

1. `DocumentEngine.extractData`는 `footnotes`를 `this._data`에서 그대로 내보낸다(`document-engine.ts` L1628~1645). 따라서 **엔진의 `_data.footnotes`에 쓰면** 저장 데이터·undo 스냅샷·pdf-gen 입력이 모두 같은 값을 본다. 별도의 동기화 단계가 필요 없다.
2. 각주 본문 변경은 **소유 체인에만** 영향을 준다. 다른 스토리의 밴드는 바뀌지 않는다. 엔진에는 이미 체인 단위 재배치가 있다: `_resolveFootnotes`가 참조 토큰이 있는 스토리만 모아 `_layoutThreads({ forceThreadKeys })`로 그 체인을 다시 배치한다(`document-engine.ts` L421~447, L541~551).

**설계**: 엔진에 아래 API를 둔다. **이것이 각주 본문을 기록하는 유일한 경로**다.

```ts
// document-engine.ts (추가)
public updateFootnoteBody(
  footnoteId: string,
  content: NoteItemData['content'],
  paragraphs?: ParagraphBlockStyle[],
): boolean;
```

구현 요건:

1. **기록**: `this._data.footnotes`에서 해당 노트를 찾아 새 `NoteItemData`로 교체한다(불변 교체). 노트가 없으면 `false`.
2. **재무장**: 각 엔진의 각주 컨텍스트는 `footnotesById` 맵을 **공유 참조**로 쓴다(`makeContext`가 같은 `Map`을 넘긴다). 그러므로 기존 맵을 복사해 해당 노트만 바꾼 **새 맵**을 만들고, 소유 체인의 엔진들에 `setFootnoteContext(새 컨텍스트)`로 다시 무장한다. 기존 맵을 제자리에서 고치면 `setFootnoteContext`의 동등성 비교가 변경을 감지하지 못한다.
3. **소유 체인 산정**: 참조 토큰이 속한 스토리의 `textFrameIds` 순서 그대로(이 순서가 이월 순서다). 표 채널이면 해당 표 스토리의 조각 체인. 참조가 없는 노트(고아)는 기록만 하고 배치는 생략한다.
4. **재배치**: 기존 `_layoutThreads({ forceThreadKeys })`를 재사용한다. **새 배치 경로를 만들지 않는다.** 표 채널은 `_rerunTableStoryFootnotes`를 해당 표 스토리만 대상으로 실행한다.
5. **무장 대상 변화 없음**: 새로 무장하거나 무장을 해제하지 않는다. 노트 추가·삭제·변환은 기존 `_commitDocumentMutation` → `host.data` → `_resolveFootnotes` 경로가 처리한다(변경 없음).
6. **번호 재계산 없음**: 본문 변경은 번호를 바꾸지 않으므로 `noteNumbers`는 그대로 쓴다.
7. **DOM-free**: 엔진에만 존재하고 DOM 타입을 받지 않는다.

이 API의 결과로 키 입력당 비용이 "문서 전체 재주입"에서 "소유 체인 재배치"로 바뀌고, 엔진 데이터가 즉시 최신이 된다.

### A-2. 매니저 — 기록 경로 교체와 통지

**문제**: B2(매니저 부분).

**설계** (`packages/layout-element/src/edit/edit-manager.ts`):

1. `setNoteBodyText(bodyText, caretNoteOffset)`는 `spliceNoteContent` 결과를 **A-1의 엔진 API에 직접 넘긴다**. `_commitDocumentMutation`를 호출하지 않는다.
2. 각주 본문 변경의 통지는 **본문과 같은 `textChange`**다. 호스트가 노트용 코드 없이 기존 디바운스 경로(`handleTextChange` → 데이터 동기화·undo 스냅샷)로 처리한다.
3. `applyNoteInlineStyle`·`applyNoteCharacterStyleName`의 각주 본문 변경도 같은 엔진 API로 기록한다(결과 통지는 기존 `styleChange` 계약 유지).
4. `readFootnote(id)`는 엔진에서 읽는다. 매니저에 각주 본문 상태를 두지 않는다.
5. 노트 추가·삭제·변환·옵션 변경은 현행 `_commitDocumentMutation` 경로를 그대로 쓴다(구조 변경이라 문서 재주입이 맞다).
6. 다이얼로그 경로(`updateFootnoteContent`): 다이얼로그는 한 번에 전체 본문을 넘기므로, **기록은 A-1 엔진 API로** 하고 통지도 같은 경로로 태운다. 다이얼로그와 인컨텍스트 편집이 같은 기록 경로를 쓴다(단일 소스).

**Undo 단위**: 본문과 같다. 호스트가 `textChange` 디바운스가 끝날 때 스냅샷을 1회 만든다.

### A-3. 세션 수명 불변식

**문제**: B3.

**불변식 ND-1 — 세션 수명은 포커스가 결정한다**:

- 세션 DOM의 생성은 **표면 진입에서 1회**, 해체는 **포커스 상실에서 1회**다.
- 재배치 중간에 커버리지를 일시적으로 구할 수 없는 상태는 **갱신 생략**으로 처리한다(DOM을 유지하고 다음 동기화에서 다시 그린다).
- 포커스가 다른 노트로 옮겨갔거나, 노트가 삭제된 경우에만 해체한다.

이 불변식은 Phase B에서 코어의 "논리 텍스트 ↔ 호스트 매핑" 모듈로 옮겨지며, **본문 표면의 재호스트(스레드 교차)에도 같은 규칙**을 적용한다(D10).

### A-4. 진입 라우팅 — 렌더 모드 무관

**문제**: B1·B5·B6.

**설계**: 각주 영역 진입은 **인터랙션 레이어 계약** 안으로 들어간다. 표시 요소가 아니라 **엔진 기하 좌표**로 판정한다.

1. **canvas 모드에서 각주용 DOM을 만들지 않는다.** 각주 본문은 canvas가 그린다. DOM 모드의 블록은 표시 전용(`pointer-events: none`)이고 히트 대상이 아니다.
2. **포인터 라우팅**: 텍스트 프레임 요소가 자신의 캡처 단계에서 포인터를 두 표면에 나눈다.
   - **밴드 포함 판정**(엔진 함수)으로 좌표가 각주 밴드 사각(컬럼 x 범위 × 블록 y 범위) 안이면 → 각주 표면(편집 모드: 진입 / 레이아웃 모드: `footnote-click` 발행)
   - 아니면 → 본문 표면(기존 경로, 변경 없음)
3. **포함 판정과 최근접 판정을 분리한다**(B6). `getFootnoteBlockHitFromAreas`(최근접)는 **커서 배치용**이며 라우팅에 쓰지 않는다. 엔진에 라우팅 전용 **포함 판정 함수**를 추가하고, 포함된 블록에 한해 기존 최근접 구현을 재사용해 오프셋을 정한다(거리 계산을 복제하지 않는다).
4. **LSC와의 소유권**: `LayoutSelectionController`의 캡처 라우팅은 각주 밴드로 판정되면 소비를 건너뛴다. 표 스트림의 기존 예외(`data-table-footnote-area`)와 **같은 규칙**으로 통일한다.
5. **세션 입력 요소 클릭 제외**: 편집 중인 각주의 입력 요소를 클릭하면 표면 내부 이벤트로 그대로 둔다(코어가 처리).
6. 판정에 쓰는 좌표는 모두 엔진이 산출한 기하다(엔진 우선). 편집 계층이 판정용 mm를 따로 계산하지 않는다.

구현 위치: `text-frame.element.ts`(라우팅), `footnote-layout.ts`(포함 판정), `layout-selection-controller.ts`(예외 통일). 계약은 `docs/EDITING_TEXT.md` §5에 기록한다.

### A-5. 커서·선택 표시 단일화

**문제**: B4, D8, D9, §3.4.

1. 커서 폭·색·스냅 규칙을 **상수 하나**로 정의하고 본문·각주가 공유한다. 현재 코드의 진실(본문 2px)을 기준으로 상수를 두고 `RULES.md` §2.6을 코드에 맞게 고친다.
2. 각주 캐럿·선택은 별도 `div`를 만들지 않고 **본문과 같은 커서·선택 요소**를 쓴다.
3. 커서·선택의 좌표는 엔진 글리프 기하(`buildFootnoteGlyphAreas`)에서 얻는다. 색은 삽입점 유효 스타일의 색을 따른다(기존 의미 유지).

### A-6. 표 스트림 채널

표 스토리 조각의 각주 스트림도 같은 규칙을 적용한다: 엔진 직접 기록(A-1의 표 스토리 경로)·진입 라우팅·세션 수명. 별도 구현을 만들지 않는다.

### A-7. 호스트 연동 (layout-editor)

- 각주 본문 편집은 호스트에 **새 코드가 필요 없다**. `textChange`를 보내므로 기존 `handleTextChange`·`flushPendingMutations`가 그대로 동작한다. 이것이 "본문과 같은 메커니즘"의 증거이므로, 노트 전용 분기를 호스트에 추가하지 않는다.
- `footnote-click` → 다이얼로그 폴백은 유지한다(레이아웃 모드).
- 다이얼로그의 "적용 시 생성"과 닫힘 후 포커스 복원(커밋 `92cd525d`)은 **현재 동작**이며 보존한다. 포커스 복원의 구현은 Phase B에서 코어 세션 API로 이관한다(B-5).

**호스트 추가 범위(정확히 두 가지)**:

- 추가하지 않는 것: 각주 본문 **동기화**를 위한 분기(데이터·undo·dirty). `textChange` 경로로 충분하다.
- 추가하는 것: 각주 포커스에서 **쓸 수 없는 명령의 차단**(아래 A-8). 이것은 동기화 분기가 아니라 기능 가용성 표시다.

### A-8. 결함 B8 차단 — 각주 포커스에서 다른 대상에 적용되는 것을 막는다

**문제**: B8. 각주에 편집 포커스가 있어도 `applyStyleName`은 각주 분기가 없어 선택된 **다른 프레임**을 대상으로 삼는다. 리본의 문단 스타일 컨트롤도 활성 상태로 남는다.

**설계**:

1. **매니저**: 각주 포커스(`focusedNote !== null`)일 때 각주를 대상으로 삼지 못하는 명령은 **`false`를 돌려주고 다른 대상에 적용하지 않는다**. 대상: `applyStyleName`·문단 패치가 포함된 `applyTextStyle`·`applyCharacterStyleName`이 선택 없이 호출된 경우·"적용 후 다음"·목록·들여쓰기 명령. 본문 경로로 넘어가는 것을 막는 가드를 **한 곳**(포커스 표면을 판정하는 공용 함수)에 둔다.
2. **리본**: 각주 포커스일 때 지원하지 않는 컨트롤(목록·번호 매기기·"적용 후 다음")을 비활성화한다. 현재 비활성화 조건은 `paragraphStyle === undefined` 하나이므로(`text-style-ribbon-group.tsx` L307), 각주 포커스 상태를 가용성 판정에 넣는다.
3. **문단 속성·명명 문단 스타일**은 Phase B에서 각주에 지원되도록 추가한다(B-4a). Phase A와 B 사이에는 이 두 명령도 각주 포커스에서 거절한다(B8이 재발하지 않게).

**주의**: A-8은 "각주에서 문단 스타일을 못 쓰게" 만드는 것이 아니라 "다른 대상을 바꾸지 않게" 만드는 것이다. 각주에서 쓸 수 있게 하는 작업은 B-4a다.

---

## 6. Phase B — 공유 편집 코어 추출

### B-0. 원칙: 전진적 마이그레이션(행동 보존)

`TextEditController`는 5,208줄의 검증된 코드다. **한 번에 다시 쓰지 않는다.** 다음 순서로, 매 단계가 끝나면 본문 회귀 코퍼스가 통과해야 한다.

1. 코드를 컨트롤러에서 **있는 그대로** 코어 모듈로 옮기고(로직 변경 없음), 컨트롤러가 그 모듈을 호출한다.
2. 모듈이 컨트롤러 상태에 의존하는 부분을 **파라미터로 주입**한다(표면 인터페이스).
3. 인터페이스가 안정되면 각주 어댑터를 붙인다.
4. 각주의 중복 구현(D1~D12)을 삭제한다.

각 단계에서 **로직을 바꾸지 않는다**. 버그를 발견하면 그 단계에서 고치지 말고 기록하고, 별도 변경에서 **코어에서** 고친다(양쪽 표면이 함께 고쳐지도록).

### B-1. 표면 인터페이스 `EditableTextSurface`

코어는 표면을 이 인터페이스로만 본다. 두 어댑터가 이것을 구현한다.

```ts
// src/edit/core/editable-text-surface.ts
export interface EditableTextSurface {
  /** 논리 텍스트 식별자(본문: story id / 각주: footnote id) */
  readonly id: string;
  /** 논리 텍스트 총 길이 */
  readonly length: number;

  // ── 텍스트 접근·변경 ──
  /** [start,end)의 평문 */
  getPlainText(start: number, end: number): string;
  /** 범위를 치환. 엔진 기록은 어댑터가 소유한다 */
  replaceRange(start: number, end: number, text: string, insertStyle?: Partial<TextInlineStyle>): void;

  // ── 기하(논리 오프셋 ↔ 뷰포트). 좌표는 전부 엔진 기하에서 온다 ──
  getCursorRect(offset: number, bias: CursorBias): CursorRect | null;
  hitTest(point: ViewportPoint): SurfaceHit | null;
  getLineAt(offset: number): LogicalLine | null;
  getSelectionRects(start: number, end: number): SelectionRect[];
  getHosts(): readonly SurfaceHost[];

  // ── 단위 경계(더블/트리플클릭·단어 이동) ──
  wordRangeAt(offset: number): Range | null;
  paragraphRangeAt(offset: number): Range | null;

  // ── 서식(코어는 값을 읽고 쓰기만 한다) ──
  getInsertionStyle(offset: number): Partial<TextInlineStyle>;
  getCommonStyle(start: number, end: number): StyleQueryResult;
  /** 선택·커서가 속한 문단(들)의 문단 속성·명명 문단 스타일 조회·적용. 어댑터가 문단 데이터를 소유한다 */
  getParagraphStyle(range: Range): ParagraphStyleQueryResult;
  applyParagraphStyle(range: Range, patch: Partial<ParagraphStyle>): void;
  applyParagraphStyleName(range: Range, name: string | null): void;

  // ── 변경 통지(표면이 자기 배치·통지 경로를 실행한다) ──
  commit(reason: CommitReason): void;
}
```

**이 인터페이스의 의미**: 코어에는 `LayoutTextFrameElement`·`StoryEngine`·`footnoteId`·커버리지 같은 단어가 **하나도 없어야 한다**.

두 표면의 구현 대응:

| 인터페이스 | 본문 표면 어댑터 | 각주 표면 어댑터 |
| --- | --- | --- |
| `id`/`length` | 스토리 id / `plainText.length` | footnote id / 본문 평문 길이 |
| 진실의 위치 | 프레임 모델 `TextFrameEngine.textContent` | `DocumentEngine._data.footnotes` |
| `replaceRange` | `model.textContent` 치환(토큰·문단 규칙은 현행) | `spliceNoteContent` → `updateFootnoteBody`(A-1) |
| `getCursorRect` | 매퍼의 배치 결과(엔진 컬럼 기하) | 커버리지 글리프 기하(`getFootnoteCaretRect`) |
| `hitTest` | 매퍼 `getNearestOffsetFromPoint` | 포함 판정 + 최근접(A-4) |
| `getLineAt` | 엔진 `cursorLineRanges` | 커버리지별 라인 밴드(엔진 글리프 기하) |
| `getHosts` | 체인 프레임들 | 커버리지 프레임들 |
| `commit` | 체인 재배치(현행) + `textChange` | 소유 체인 재배치(A-1) + `textChange` |
| `getParagraphStyle`·`applyParagraphStyle`·`applyParagraphStyleName` | 텍스트 프레임의 `paragraphs`(블록) | 각주의 `paragraphs`(같은 타입 `ParagraphBlockStyle`) → A-1 엔진 기록 |

### B-2. 코어 모듈 구성

새 디렉터리 `packages/layout-element/src/edit/core/`. 각 모듈은 **컨트롤러에서 옮긴 코드**로 시작한다.

| 모듈 | 책임 | 옮겨오는 원본 | 중복 해소 |
| --- | --- | --- | --- |
| `cursor-model.ts` | 커서·선택 상태, 정규화, 확장 | `CursorModel`, `SelectionRange` 운용 | D10 |
| `host-span-mapper.ts` | 논리 오프셋 ↔ 호스트 할당, 재호스트 판정, 마운트 보장. **불변식 ND-1** | 스레드 교차 이관 + 각주 재호스트 | D10 |
| `keyboard-navigation.ts` | 좌우·상하·Home/End·단어/문단 이동(bias 포함) | `_onKeydown` 내비게이션부 | D3 |
| `mouse-selection.ts` | 클릭·드래그·Shift·더블/트리플클릭 | `_onMouseDown/Move/Up/Click/DoubleClick/TripleClick` | D7 |
| `text-input.ts` | 입력 textarea 수명, `input` 처리, 포커스·블러, 확정 타이밍 | textarea 생성·`_onInput`·`_onFocus/_onBlur` | D1 |
| `ime-composition.ts` | 조합 상태 기계(start/update/end/cancel), 조합 중 확정 가드 | `_onComposition*` | D2 |
| `clipboard.ts` | 복사·잘라내기·붙여넣기(평문 계약·CRLF 정규화·pending 적용) | `_copySelection`·`_onPaste`·잘라내기 | D6 |
| `pending-style.ts` | pending 상태, 시드·해제 규칙 | `_pendingNextStyle` 운용 + 매니저 `_notePendingStyle` | D5 |
| `style-shortcuts.ts` | 서식 토글·수치 증감 단축키 | `_tryHandleTextStyleShortcut`·`_adjust*PendingMetric` | D4 |
| `paragraph-style.ts` | 선택·커서가 속한 문단 범위 산정, 문단 속성 패치·명명 문단 스타일 적용, 오버라이드 해제 | 컨트롤러의 문단 스타일 명령부 | D13 |
| `overlay-painter.ts` | 커서·선택 요소 배치(공유 상수·엔진 기하) | 커서·선택 요소 갱신부 | D8·D9 |

확정 타이밍은 코어가 소유한다: 같은 프레임의 입력 이벤트는 1회로 병합하고, `compositionend`·포커스 상실·세션 종료는 예약을 취소하고 즉시 확정한다. 두 표면이 같은 규칙을 쓴다.

### B-3. 어댑터

> **구현 결과 반영**: §8.2 재검토 트리거(의뢰자 "textarea 금지 — 텍스트프레임과 같은 편집 환경")로, 실제 구현은 아래 원안과 다르다. 각주 표면은 **새 어댑터로 대체하지 않고 `NoteTextController`를 제자리 수정**해 커스텀 마우스·내비게이션·IME 캡처 전용 textarea로 전환했다. 자세한 실제 구현은 **§15 결과 보고**를 따른다.

- **본문 표면 어댑터**: `TextEditController`의 **공개 API는 바뀌지 않는다**(`focus`·`setCursor`·`setSelection`·`getOffsetFromPoint`·`postRender`·`applyExternalContent`·`destroy` 등을 매니저와 호스트가 그대로 쓴다).
- **각주 표면 어댑터**: `NoteTextController`를 대체한다. 매니저 계약(`noteEditSession`의 `mountIn`·`resync`·`hostFrame`·`footnoteId`·`destroy`)은 유지한다.

### B-4. 중복 제거 체크리스트

Phase B 완료 시 다음이 **소스에 남아 있지 않아야 한다**(grep으로 단언).

- [ ] `_notePendingStyle`(매니저의 각주 전용 pending 상태)
- [ ] `_tryHandleNoteTextStyleShortcut`(각주 전용 단축키 분기)
- [ ] `applyNoteInlineStyle`의 상태 분기(코어의 pending·서식 경로로 대체)
- [ ] 각주 전용 캐럿·선택 `div` 생성 코드
- [ ] `_resolveNoteHit`·`_resolveNoteStreamHit`의 좌표 환산 중복(어댑터 `hitTest`로 1곳)
- [ ] 각주 전용 확정 예약(코어 `text-input`이 소유)
- [ ] 매니저의 `setPendingNextStyle`·`pendingNextStyle`·`pendingBaseStyle`의 **표면 분기**(포커스 표면을 코어가 주는 하나의 `activeSurface`로 해결)

### B-4a. 각주 본문의 문단 속성·명명 문단 스타일 지원 (D13 해소)

**문제**: 각주 본문은 데이터(`paragraphs: ParagraphBlockStyle[]`)와 조판(`resolveBlockParagraphStyle`)이 문단 속성을 이미 처리하지만, **편집 경로가 없다**. 그래서 지정할 수 없고, 시도하면 다른 프레임에 적용된다(B8).

**설계**: 문단 스타일 명령을 코어 모듈(`paragraph-style.ts`)로 올리고 두 어댑터가 같은 인터페이스를 구현한다.

1. **코어**: 선택·커서가 속한 **논리 문단 범위**(논리 텍스트의 `\n` 경계)를 구하고, 그 범위의 문단에 속성 패치·명명 스타일을 적용·조회한다. 본문 컨트롤러의 문단 스타일 명령을 그대로 옮긴다(B-0).
2. **본문 어댑터**: 텍스트 프레임의 `paragraphs`(블록)에 적용. 현행 동작 유지.
3. **각주 어댑터**: 각주의 `paragraphs`(같은 타입)에 적용한 뒤 **A-1의 엔진 기록 API**로 쓴다. 문단 데이터가 없던 각주는 첫 적용 시 `spliceNoteContent`가 만든 블록 구조에 맞춰 생성한다. 재배치·통지·인쇄 동일성은 글자 변경과 같은 경로를 탄다.
4. **문단 경계 단일 소스**: 논리 텍스트에서 문단을 나누는 규칙은 인라인 콘텐츠 연산 함수와 같은 소스를 쓴다. 각주용으로 문단 세는 코드를 새로 쓰지 않는다.
5. **가용성 표시**: 각주 포커스에서 문단 속성·명명 문단 스타일 컨트롤은 이 작업으로 **활성**이 된다. 목록·번호 매기기·"적용 후 다음"은 계속 비활성(A-8).
6. A-8의 거절 목록에서 이 두 명령을 제거한다(A-8이 B-4a보다 먼저라면 그때 제거).

**범위 밖(지원하지 않음, 사유는 §4.4)**: 목록·번호 매기기, "적용 후 다음" 전환.

### B-5. 포커스 세션 API (호스트 이관)

지금 호스트(커밋 `92cd525d`)는 다이얼로그가 닫힐 때 `{ frameId, offset }`를 기억해 두었다가 다음 태스크에 `focusTextFrame`을 호출한다. 이것을 **코어의 세션 API**로 올린다.

```ts
// EditManager (공개)
captureEditingFocus(): EditingFocusRef | null;   // 현재 표면(본문 또는 각주)의 포커스 스냅샷
restoreEditingFocus(ref: EditingFocusRef): void;  // 같은 표면·같은 위치로 복귀
```

- 표면이 **각주**여도 동작한다(지금은 본문만 가능).
- 호스트는 스냅샷 구조·지연 호출을 직접 들고 있지 않는다. `layout-editor.tsx`의 `noteFocusSnapshotRef`·`noteCreatedRef`·`handleNoteDialogClosed`를 이 API 호출로 대체한다.

---

## 7. Phase C — 텍스트 서비스: 찾기/바꾸기

Phase C는 Phase B에 의존하지 않는다. Phase A의 엔진 기록 API(A-1)와 통지 계약을 쓴다.

### C-1. 검색 대상에 각주 본문 편입

- `collectDocumentTextMatches`(`src/edit/find-replace.ts`)에 **노트 채널**을 추가한다. `DocumentEngine`의 각주 본문(진실)에서 찾고, 매치에 `noteId`를 싣는다. `DocumentTextMatch` 타입에 노트 귀속 필드를 추가한다(기존 `storyId`/`frameId`와 상호 배타).
- 매치의 **귀속 프레임**은 그 구간을 그리는 커버리지의 프레임이다(스크롤·마운트에 사용). 순서는 결정적이어야 한다(페이지·프레임 순, 그 안에서 노트 번호 순).
- 검색은 엔진의 진실을 읽으므로 편집 직후의 값이 곧 검색된다.

### C-2. 치환

- `replaceTextInRange`는 콘텐츠 배열을 받는 순수 함수라 노트에 **그대로** 적용한다. 결과는 A-1의 엔진 기록 API로 반영한다.
- `replaceAllMatches`는 그룹별(스토리·프레임·**노트**) 연쇄 치환 구조를 확장한다. 오프셋 내림차순 합성 규칙을 유지한다.
- **전체 바꾸기 1회 = 스냅샷 1회**(기존 계약 유지).

### C-3. 하이라이트·이동

- 하이라이트 항목은 **엔진 글리프 기하 단일 소스**(`buildFootnoteGlyphAreas` / `buildTableFootnoteGlyphAreas`)에서 만든다.
- 활성 매치 이동은 커버리지 프레임으로 스크롤하고 필요하면 마운트한다(기존 `navigateToFrame`·`ensureMounted` 재사용).

### C-4. 세션·UI

- `find-replace-session.ts`·`use-find-replace.ts`의 대상 해석(`targetOf`)에 노트를 추가한다. 재검색 트리거 이벤트에 각주 본문 변경이 포함되는지 확인한다.
- 결과 라벨·상태 규칙은 스토리·프레임과 동일하게 적용한다.

### C-5. 같은 방식으로 확장할 후보 (범위 밖, 착수 조건만 기록)

단어 수·텍스트 통계, 접근성 텍스트, 색인·상호참조의 검색처럼 **문서 텍스트를 순회하는 기능**은 같은 패턴이다: "엔진의 논리 텍스트 목록에 노트를 추가하고, 귀속 규칙을 커버리지로 정의한다". 각 기능을 추가할 때 이 계약을 따른다.

---

## 8. 하지 않는 것

### 8.1 명시적 제외

| 제외 | 이유 |
| --- | --- |
| **엔진 밖에 각주 본문 사본(드래프트) 두기** | 진실이 둘이 되어 화면·저장·인쇄가 어긋날 수 있다(§1.2·§1.3) |
| **canvas 모드에서 각주용 DOM 오버레이 생성**(클릭 대상용 `div`, z-index 올리기) | 제품이 성능을 위해 DOM 표시를 버리고 canvas로 갔다. 진입은 엔진 기하 좌표 라우팅으로 해결한다(A-4) |
| **편집 계층에서 mm 기하 계산** | 엔진 우선 위반. 기하·판정은 엔진 함수의 결과를 소비한다 |
| **각주 클릭 라우팅에 최근접 판정 사용** | 밴드 밖 본문 클릭을 각주로 오분류한다(B6) |
| **표면별 인라인 변환 함수 새로 작성** | 기존 단일 소스 함수를 쓴다(§1.2) |
| **호스트에 노트 전용 동기화 분기 추가** | `textChange` 경로로 충분하다(A-7) |
| **호스트에서 `setTimeout`으로 포커스 복원하는 우회** | 코어 세션 API로 이관(B-5) |
| **한쪽 표면만의 예외 분기** | §11 규율 위반 |
| **표면마다 다른 상수**(커서 폭·디바운스·z-index) | 단일 소스로만 |
| **각주 밴드를 실제 텍스트 프레임으로 승격** | §8.2 |

### 8.2 각주 밴드의 텍스트 프레임 승격 — 하지 않는다 (트리거 기록)

각주 본문을 실제 텍스트 프레임으로 만들어 코어 재사용을 자동화하는 방안이다. 하지 않는 이유는 "어려워서"가 아니라 **이득이 현재 요구와 맞지 않아서**다.

1. **남는 문제를 제거하지 못한다.** 밴드 높이 ↔ 본문 라인 수 ↔ 남는 참조 ↔ 각주 집합의 고정점(`solveSpanningFootnotes`의 반복), 컬럼 간 공유 밴드(`sharedBandHeightMm`), 이중 채널은 각주 도메인의 성질이다. 스토리 프레임으로 바꿔도 **가상 프레임 + solver 결합**이 필요하다.
2. **엔진 우선·단일 소스·인쇄 동일성에서 이득이 없다.** Phase A가 세 조건을 모두 충족한다. 이 방안은 저장 스키마(`footnotes[].content`)·DTO·pdf-gen·프리플라이트·undo를 모두 건드린다.
3. **미주 선례는 그대로 옮길 수 없다.** 미주(role `endnote`)는 문서 말미의 일반 흐름이라 스토리가 맞다. 각주는 참조 주도·컬럼 공유·프레임 이월이라는 다른 문제다.

**재검토 트리거** — 하나가 실측으로 확인되면 다시 평가한다.

- 각주 편집이 본문과 **다른 기능 계약**을 요구할 때(각주 내 목록·들여쓰기의 완전한 문단 파이프라인, 각주만의 독립 스레드 조판).
- 공유 코어를 쓰는데도 **표면 어댑터의 분기가 코어보다 커지는** 것이 측정으로 확인될 때.
- 공유 코어 변경이 **두 어댑터를 동시에 만족하지 못해** 코어가 어댑터별 분기로 오염되기 시작할 때.

재검토 시에도 Phase A·B의 산물(엔진 기록 API·체인 재배치·코어·파리티 코퍼스)은 그대로 재사용된다.

---

## 9. 검증 — 구속력 있는 수용 계약

> "기존 테스트 통과"는 새 코드의 증거가 아니다. 새 경로마다 **그 경로가 틀리면 실패하는 테스트**가 있어야 한다.

### 9.0 착수 전 (Phase 0)

- [ ] 기준선 수치를 기록한다(본문 코퍼스 결과, 각주 코퍼스 결과).
- [ ] 브라우저 코퍼스가 시스템 Chromium에서 실행되도록 실행 인자를 표준화한다(`CHROMIUM_PATH` 환경변수 또는 `/usr/bin/chromium` 폴백). 코퍼스마다 제각각 두지 않는다.
- [ ] 기준선에서 인쇄 동일성 검증(§9.7)을 먼저 돌려 **기준선이 통과함**을 확인한다(편집 없이 저장 → pdf-gen 경로). 기준선이 이미 어긋나면 그 원인을 먼저 보고한다.

### 9.1 본문 회귀 코퍼스 (Phase A·B·C 모두에서 통과해야 함 — 항목 수 감소 금지)

| 코퍼스 | 위치 | 기준선 |
| --- | --- | --- |
| `verify-caret-parking.mjs` | `packages/layout-element/scripts` | 55항목 |
| `verify-interaction-parity.mjs` | 같음 | 21항목 |
| `verify-text-click-focus.mjs` | 같음 | 4항목 |
| `verify-pending-style.mjs` | 같음 | 31항목 |
| `verify-ime.mjs` | 같음 | 25항목 |
| `verify-thread-selection-browser.mjs` | 같음 | 21항목 |
| `verify-threading.mjs` | 같음 | 165항목 |
| `verify-engine-node.mjs` | 같음 | ALL PASS |
| `verify-note-edit.mjs` | 같음 | 21항목 |
| layout-element vitest 전체 | `pnpm vitest run` | 720통과 |
| layout-editor vitest 전체 | `pnpm vitest run` | 747통과 |

### 9.2 표면 파리티 코퍼스 (§11 규율의 실행 장치)

**같은 시나리오를 두 표면에 실행한다.** 표 형태로 정의하고, 한 표면에 대한 행이 빠지면 테스트가 실패한다.

- 위치: `packages/layout-element/src/edit/core/surface-parity.test.ts`
- 각 행: `{ name, steps, expect }`. 실행기가 본문 픽스처와 각주 픽스처를 각각 만들어 같은 `steps`를 수행하고 `expect`를 평가한다.

| 그룹 | 시나리오(최소) |
| --- | --- |
| 커서 | 클릭 배치(글자 앞/뒤·줄 끝·빈 곳), 좌/우/상/하, Home/End, 단어 이동 |
| 선택 | Shift 확장, 드래그, 더블(단어), 트리플(문단), Ctrl+A, **경계 넘기**(본문: 프레임 경계 / 각주: 커버리지 경계) |
| IME | 조합 중 미확정, 조합 끝 확정, 조합 취소, 혼합 텍스트 |
| 클립보드 | 복사(평문), 잘라내기, 붙여넣기(CRLF 정규화·선택 치환·pending 서식 적용), 본문↔각주 상호 붙여넣기 |
| 서식 | pending 시드·해제, 서식 단축키 토글·증감 |
| 표시 | 커서 폭·색 규칙 일치, 선택 사각 계산 |
| 수명 | 포커스 상실 시 세션 해체 1회, 재배치 중간에 세션 DOM 유지(불변식 ND-1) |

### 9.3 Phase A 수용 계약

- [ ] **A-1 엔진 기록**: 각주 타이핑 직후 `DocumentEngine.extractData.footnotes`에 새 본문이 있다. `host.data =` 재주입이 **0회**.
- [ ] **A-1 체인 한정**: 기록 시 (a) 소유 체인의 프레임은 다시 배치된다 (b) **무관 스토리·무관 페이지의 배치는 호출되지 않는다**(배치 호출 횟수로 단언) (c) 이월 노트: 본문이 늘어나 다음 프레임으로 넘어가면 체인 전체가 갱신된다 (d) 표 스트림 채널 동일.
- [ ] **A-1 고아 노트**: 참조가 없는 노트는 기록만 되고 배치가 생략된다.
- [ ] **A-2 통지**: 각주 본문 변경이 `textChange`를 발행한다. 호스트의 `handleTextChange`가 그것으로 데이터 동기화·undo 스냅샷을 만든다(layout-editor 통합 테스트로 단언). Undo 스냅샷은 입력 묶음당 1개.
- [ ] **A-2 기록 경로 단일**: 인컨텍스트 편집·다이얼로그·찾기바꾸기·인라인 서식 적용이 **모두 A-1 엔진 API**로 기록한다(다른 기록 호출이 없음을 spy로 단언).
- [ ] **A-3 세션 수명**: 여러 페이지 문서에서 키 입력마다 입력 요소가 **재생성되지 않는다**(요소 동일성 단언). 포커스 상실 시에만 해체.
- [ ] **A-4 진입**: canvas 모드에서 각주 클릭 → 진입, **본문 클릭 → 각주로 오분류되지 않음**(밴드 안/밖 경계 좌표 포함), 레이아웃 모드 → `footnote-click` 1회, 본문 표면 클릭 경로는 기존과 동일.
- [ ] **A-5 표시**: 커서 폭·색이 두 표면에서 같은 상수를 쓴다. `RULES.md` §2.6이 코드와 일치한다.
- [ ] **A-7 호스트 범위**: 호스트에 추가한 것은 (a) 지원하지 않는 명령의 **비활성화**뿐이어야 한다. 각주 본문 **동기화** 분기는 0건(diff 단언).
- [ ] **A-8 다른 대상 오적용 차단**: §3.4의 재현 절차(각주 `focusNote` + 다른 프레임 `selectLayout` + `applyStyleName`)에서 (a) 반환값이 `false` (b) 다른 프레임의 `styleName`이 바뀌지 않음 (c) 각주 본문도 바뀌지 않음. 같은 절차를 문단 속성 패치·목록·들여쓰기 명령에도 적용한다.
- [ ] **A-8 리본**: 각주 포커스일 때 목록·번호 매기기·"적용 후 다음" 컨트롤이 비활성이다(편집기 통합 테스트로 단언).
- [ ] 브라우저 실증: 실제 마우스·키 이벤트(CDP 신뢰 이벤트)로 위 항목을 확인하는 검증 스크립트를 `scripts/`에 추가하고 `scripts/README.md`에 등재한다. 합성 `dispatchEvent`만으로는 히트 경로가 증명되지 않는다.
- [ ] `tsc --noEmit` 0, §9.1 전부 통과, §9.7 인쇄 동일성 통과, `pnpm build` 후 layout-editor vitest 통과.

### 9.4 Phase B 수용 계약

- [ ] 코어 디렉터리에 표면 고유 단어가 없다: `src/edit/core/`에서 `LayoutTextFrameElement|StoryEngine|footnoteId|coverage|TextFrameEngine`가 **0건**(정적 검사 테스트로 단언).
- [ ] 코어에 mm 기하 계산이 없다: 코어는 어댑터가 돌려주는 기하를 소비한다(정적 검사 + 코드 리뷰).
- [ ] §3.3 D1~D13이 전부 해소됨(B-4 grep 단언).
- [ ] `TextEditController`의 공개 API 시그니처가 기준선과 동일(타입 테스트).
- [ ] §9.2 파리티 코퍼스가 두 표면에서 통과하고, 각 그룹에 두 표면의 행이 모두 있다.
- [ ] **B-4a 문단 속성**: 각주 본문의 한 문단에 정렬·들여쓰기·행간을 적용하면 (a) `paragraphs`에 기록된다 (b) 조판에 반영된다 (c) 다른 문단은 바뀌지 않는다 (d) 기록은 A-1 엔진 API를 쓴다 (e) 다른 프레임은 바뀌지 않는다.
- [ ] **B-4a 명명 문단 스타일**: 각주 문단에 명명 문단 스타일을 적용·해제할 수 있다. `paragraphs[i].styleName`에 기록되고 조판에 반영된다. 리본의 문단 스타일 선택기가 각주 포커스에서 현재 문단의 스타일을 보여준다.
- [ ] **B-4a 지원하지 않는 기능 유지**: 각주 포커스에서 목록·번호 매기기·"적용 후 다음"은 여전히 비활성이고 호출 시 `false`를 돌려준다.
- [ ] **B-4a 파리티**: 문단 속성 그룹(적용·해제·여러 문단 선택)의 행이 두 표면에 모두 있다.
- [ ] 매니저 이벤트 계약(`EDITING_EVENTS.md`)이 보존된다: `focusChange`·`textChange`·`styleChange`·`cursorMove`·`selectionStart/End`·`noteFocusChange`의 발생 조건과 페이로드.
- [ ] B-5: 다이얼로그 닫힘 후 본문 표면·각주 표면 모두 포커스가 복귀한다(기존 layout-editor 통합 테스트 4건 유지 + 각주 표면 케이스 추가). 호스트에 포커스 스냅샷 코드가 남아 있지 않다.
- [ ] §9.1 전부 통과, §9.7 인쇄 동일성 통과.

### 9.5 Phase C 수용 계약

- [ ] 각주 본문에서 찾기: 매치가 `noteId`·귀속 프레임을 가진다.
- [ ] 바꾸기·전체 바꾸기: 스토리+노트 혼합 문서에서 모두 치환, 스냅샷 1회. 기록은 A-1 엔진 API.
- [ ] 하이라이트·활성 매치 이동이 커버리지 좌표에 그려진다(엔진 글리프 기하와 일치 단언).
- [ ] 각주 편집 직후 검색이 새 본문을 찾는다.
- [ ] `use-find-replace.test.ts`·`find-replace-session.test.ts`에 노트 케이스 추가.

### 9.6 성능 수용

- [ ] 고정 픽스처에서 측정해 기록한다: (a) 단일 페이지 (b) 다중 페이지·다중 스토리 (c) 노트가 여러 프레임에 이월된 체인.
- [ ] **문서 규모 독립성**: 무관 페이지를 4배 늘려도 키 입력당 비용이 유의미하게 늘지 않는다(소유 체인 크기에만 의존).

### 9.7 인쇄 동일성 수용 (엔진 우선·단일 소스·pdf-gen 동일 출력)

각 시나리오마다 세 값을 비교한다: ① 화면 엔진의 각주 인쇄 기하(`printPostData`의 각주 글리프·구분선 — mm 좌표·문자) ② 저장 데이터(`extractData`)로 pdf-gen의 `extractPostData`를 실행한 결과 ③ 같은 데이터를 새 엔진에 전체 조판한 결과. 비교는 mm 1e-9 허용 오차, 문자열은 완전 일치.

시나리오:

- [ ] 각주 본문 타이핑(글자 추가·삭제) 후 저장
- [ ] 각주 본문에 줄바꿈·문단 추가 후 저장
- [ ] 각주 본문 인라인 서식(굵게 등) 적용 후 저장
- [ ] 각주 본문 문단 속성(정렬·들여쓰기)·명명 문단 스타일 적용 후 저장(B-4a)
- [ ] 붙여넣기·잘라내기 후 저장
- [ ] 각주가 여러 프레임으로 이월된 상태에서 앞부분을 늘려 이월 지점이 바뀐 경우
- [ ] 표 스토리 조각의 각주 스트림 편집 후 저장
- [ ] 찾기/바꾸기로 각주 본문을 치환한 경우(Phase C)

테스트 위치: 엔진·Node 계층은 `packages/layout-element/src/engine/`(기존 인쇄 패리티 테스트 패턴), pdf-gen 경로는 `apps/pdf-gen/src/document-pdf/`(기존 `footnote-pdf.test.ts` 패턴).

**추가 불변식(국소 재배치 ≡ 전체 재배치)**: 각주 편집 후의 엔진 상태에서 얻은 각주 글리프 기하(`buildFootnoteGlyphAreas`)는, 같은 데이터를 새 엔진에 전체 조판했을 때의 결과와 같아야 한다. A-1의 체인 한정 재배치가 전체 `_resolveFootnotes`와 다른 상태를 만들면 이 단언이 실패한다.

---

## 10. 작업 순서·의존성

```
Phase 0  기준선 기록 · 브라우저 코퍼스 실행 환경 표준화 · 기준선 인쇄 동일성 확인
   │
Phase A  ─────────────────────────────────────────────────────
   A-1 엔진: updateFootnoteBody(기록 + 체인 재무장 + 체인 재배치)
   A-2 매니저: 기록 경로 교체 · textChange 통지 · 서식·다이얼로그 경로 통일
   A-3 세션 수명 불변식 ND-1
   A-4 진입 라우팅(포함 판정·LSC 예외·무-DOM)
   A-5 커서·선택 표시 상수 단일화 + RULES §2.6 수정
   A-6 표 스트림 채널
   A-7 호스트 연동 확인 · A-8 다른 대상 오적용 차단 + 리본 비활성화 · §9.7 인쇄 동일성
   → 배포 가능 마일스톤 1
   │
Phase B  ─────────────────────────────────────────────────────
   B-0 본문 특성화 코퍼스 확정(§9.1)
   B-1 인터페이스 정의(컴파일만 되는 선언)
   B-2 모듈 이동(한 모듈씩: cursor-model → host-span-mapper → text-input → ime
        → keyboard-navigation → mouse-selection → clipboard → pending-style
        → style-shortcuts → overlay-painter)  각 단계 후 §9.1 통과
   B-3 각주 어댑터 구현
   B-4 중복 제거
   B-4a 각주 문단 속성·명명 문단 스타일 지원(D13)
   B-5 포커스 세션 API + 호스트 이관
   §9.2 파리티 코퍼스 작성
   → 배포 가능 마일스톤 2
   │
Phase C  C-1~C-4  → 마일스톤 3
```

- **Phase A 안에서** A-1을 먼저 완성한다(A-2가 A-1을 호출한다).
- **Phase B 안에서** 모듈 이동은 한 모듈씩 진행하고, 각 단계에서 본문 코퍼스를 돌린다. 두 모듈을 한 번에 옮기지 않는다.
- Phase C는 Phase A 이후 언제든 시작할 수 있다.

---

## 11. 공유 메커니즘 변경 규율 (기존 스펙에 기록 — 의무)

> 의뢰 조건: 코어를 추출해 쓰면 버그도 함께 전달된다. **동일한 기반의 메커니즘은 어느 한쪽이 수정되었을 때 함께 수정될 수 있도록** 기존 스펙에 기록해야 한다.

### 11.1 기록할 규칙 (공유 메커니즘 동시 수정 규율)

아래 내용을 **기존 스펙 문서**에 추가한다. 새 문서를 만들지 않는다 — 이 규칙은 작업자가 이미 읽는 문서에 있어야 작동한다.

**규칙 S-MECH(공유 메커니즘 동시 수정)**

1. **공유 메커니즘 목록을 단일 소스로 유지한다.** 목록의 메커니즘은 소비자(본문·각주)가 둘 이상이다. 대상: 커서·선택 모델, 키보드 내비게이션, IME 조합, 클립보드, pending style, 서식 단축키, 문단 속성·명명 문단 스타일 명령, 커서·선택 표시, 히트→오프셋 판정, 논리 텍스트↔호스트 매핑(재호스트), 확정 타이밍, 인라인 콘텐츠 연산 함수(`inlineToPlain`·`replaceTextInRange`·`spliceNoteContent`), 각주 글리프 기하(`buildFootnoteGlyphAreas`).
2. **한쪽에서 찾은 결함은 공유 지점에서 고친다.** 본문 또는 각주 어느 쪽에서 발견했든, 원인이 공유 메커니즘에 있으면 **코어(또는 공유 함수·공유 상수)에서** 고친다. 한쪽 어댑터·호스트에서 우회하는 분기를 추가하지 않는다.
3. **고친 쪽과 짝이 되는 쪽을 같은 변경에서 확인한다.** 공유 메커니즘을 수정한 변경은 **양쪽 표면에 동일 시나리오를 실행하는 파리티 코퍼스**(`surface-parity.test.ts`)를 갱신·통과시켜야 한다. 한쪽 표면만 검증하고 끝내지 않는다.
4. **새 동작은 두 표면에 함께 추가한다.** 공유 메커니즘에 동작을 추가할 때 두 표면의 파리티 행을 같은 변경에 넣는다. 한쪽만 가능한 동작은 표면 고유 기능으로 분류하고 사유를 스펙에 적는다.
5. **코드·어댑터·스펙을 같은 변경에서 맞춘다.** 공유 메커니즘의 동작·상수·계약을 바꾸면 (a) 코어 (b) 양쪽 어댑터 (c) 스펙의 계약표를 한 변경에서 함께 갱신한다.
6. **표면별 상수를 만들지 않는다.** 커서 폭·디바운스 시간·z-index·허용 오차는 공유 상수 하나만 쓴다.
7. **엔진 소비자를 함께 검증한다.** `buildFootnoteGlyphAreas`·`footnote-layout.ts`·`paragraph-print.ts`처럼 **화면과 pdf-gen이 같이 쓰는 엔진 함수**를 수정하면 §9.7의 인쇄 동일성을 같은 변경에서 통과시킨다. 화면만 확인하고 끝내지 않는다.

### 11.2 기록 위치 (기존 문서 — 섹션 지정)

| 문서 | 위치 | 기록 내용 |
| --- | --- | --- |
| `packages/layout-element/RULES.md` | §2 편집 컨트롤러 규칙 — 새 §2.13 **"공유 편집 메커니즘 — 동시 수정 규율"** | §11.1 전체 + 공유 메커니즘 목록 표 + 파리티 코퍼스 참조 |
| `packages/layout-element/RULES.md` | §2.6 커서 너비 | 현재 코드와 일치하도록 수정(공유 상수 참조) |
| `packages/layout-element/RULES.md` | §2.10 클릭→포커스 진입 경로 | 각주 밴드 라우팅을 단일 소유 규율에 포함(표면 라우팅 계약) |
| `packages/layout-element/RULES.md` | §3 엔진-DOM 동기화 규칙 | 각주 본문의 진실 위치(`DocumentEngine._data.footnotes`)와 기록 API 단일 경로. "엔진 밖에 각주 본문 사본 금지" |
| `packages/layout-element/AGENTS.md` | Required Documentation Loading 표 | `src/edit/core/`·`footnote-layout.ts` 작업 시 필독 문서 행 추가 |
| `packages/layout-element/docs/EDITING_TEXT.md` | 새 §18 **"공유 편집 코어와 표면 어댑터"** | 인터페이스 계약·모듈 책임·ND-1·확정 타이밍 |
| `packages/layout-element/docs/EDITING_TEXT.md` | §5 마우스 상호작용 | 각주 밴드 포인터 라우팅 계약(포함 판정·LSC 예외·무-DOM) |
| `packages/layout-element/docs/EDITING_EVENTS.md` | `footnote-click`·`noteFocusChange` 절 | 이벤트 발행 조건이 라우팅 계약을 따름을 명시 |
| `packages/layout-element/docs/ENGINE.md` | §29 장문 조판 | 각주 본문 기록 API·소유 체인 재배치·국소 재배치 ≡ 전체 재배치 불변식 |
| `RULES.md`(루트) | CODE STANDARDS에 교차 참조 항목 | "공유 메커니즘은 짝이 되는 소비자를 같은 변경에서 수정·검증한다" 일반 규칙 + layout-element §2.13 링크 |
| `AGENTS.md`(루트) | FILE REFERENCES 표 | 공유 편집 코어 행 추가 |

### 11.3 이 계획 자체의 갱신 규칙

- Phase B에서 인터페이스나 모듈 구성이 확정되면 이 문서의 §6을 **실제 구현과 일치하도록** 갱신한다.
- 이 문서의 "현재 상태"(§3)는 기준선 고정 기록이다. 구현이 진행되면 바꾸지 않고, 완료 시점에 결과 보고 절을 덧붙인다.

---

## 12. 리스크와 대응

| 리스크 | 영향 | 대응 |
| --- | --- | --- |
| 본문 편집 회귀(코어 추출 중) | 제품 핵심 기능 | B-0 전진적 이동(로직 변경 없음)·모듈 하나씩·매 단계 본문 코퍼스(§9.1) |
| 체인 재배치가 예상보다 넓음(노트 증가 → 본문 밀림 → 다음 프레임 이월) | 키 입력 비용 | 올바른 동작이다. 비용은 체인 크기에 비례한다. §9.6에서 체인 길이별로 측정한다 |
| 국소 재배치가 전체 재배치와 달라짐 | 화면·인쇄 불일치 | §9.7의 "국소 ≡ 전체" 단언. 불일치 시 A-1의 재배치 범위 산정이 틀린 것이므로 범위를 고친다(화면만 고치지 않는다) |
| `textChange` 통지 시점의 dirty 상태와 읽기 계약(`ensureCommitted`·`DirtyPendingError`) | 읽기 오류 또는 옛 값 | A-1이 기록·재배치를 **동기적으로 완결**시켜 호출 즉시 읽기가 유효하게 한다. 본문의 dirty/commit 계약(`PageEngine.ensureCommitted`)과 충돌하지 않는지 §9.3·§9.7에서 단언 |
| parked(미마운트) 프레임이 커버리지를 소유 | 포커스 대상 없음 | 기존 `_materializeOwnedNoteFrame`을 코어의 호스트 매핑이 호출(B-2 `host-span-mapper`) |
| jsdom과 브라우저의 차이(히트테스트 없음, `:scope` 지원) | 거짓 통과 | 히트 경로는 브라우저 실증 스크립트로만 판정. DOM 정리는 자식 순회로 구현 |
| 각주 표면 어댑터가 커지는 경우 | 코어 오염 | 어댑터 분기를 코어에 넣지 않는다. 분기가 많아지면 §8.2 트리거로 기록 |

---

## 13. 착수 체크리스트 (에이전트용)

1. `RULES.md`(루트)와 `packages/layout-element/RULES.md`·`AGENTS.md`를 읽는다.
2. 기준선을 확인한다: 두 저장소 작업 트리가 깨끗하고 layout-element HEAD가 `2879d7b`계열이다.
3. **승인 확인**: `packages/layout-element` 변경은 사용자의 명시 승인이 필요하다(`AGENTS.md` SAFETY). 이 계획의 수행 승인이 그 승인이다. 승인이 불명확하면 먼저 확인한다.
4. Phase 0를 마친다(§9.0).
5. §10 순서대로 진행한다. 각 작업 단위가 끝날 때마다: `pnpm tsc --noEmit` → 관련 테스트 → §9.7 인쇄 동일성 → 해당 Phase 수용 계약 항목을 체크한다.
6. `packages/layout-element` 소스를 바꾼 뒤에는 `pnpm build`로 dist를 갱신해야 layout-editor·앱이 반영한다(dist 소비 구조). 빌드는 승인 범위다.
7. 커밋은 사용자가 요청할 때만 한다. 커밋 단위는 §10의 작업 단위를 따른다.

**금지 사항**

- 엔진 밖(매니저·컨트롤러·호스트)에 각주 본문의 진실이 될 사본을 두지 않는다.
- 편집 계층·DOM에서 mm 기하를 계산하지 않는다. 엔진 함수의 결과를 소비한다.
- 화면만 고치고 pdf-gen을 확인하지 않는다(§9.7).
- 한쪽 표면만 고치고 다른 쪽을 검증하지 않는다(§11.1-3).
- 코어의 결함을 어댑터·호스트에서 우회하는 분기를 추가하지 않는다(§11.1-2).
- 표면별로 다른 상수·변환 함수를 만들지 않는다(§11.1-6, §1.2).
- 타입 오류를 `any`·`@ts-ignore`로 숨기지 않는다.
- 실패하는 테스트를 지우거나 건너뛰어 통과시키지 않는다. 기존 실패가 있으면 따로 보고한다.
- §8.1의 제외 항목을 "임시"로라도 구현하지 않는다.

---

## 14. 관련 문서

- `packages/layout-element/AGENTS.md` — Engine-First Principle · Single-Source Invariants
- `packages/layout-element/RULES.md` §2 편집 컨트롤러 규칙 · §3 엔진-DOM 동기화 규칙
- `packages/layout-element/docs/ENGINE.md` §29 장문 조판(각주·미주)
- `packages/layout-element/docs/EDITING_TEXT.md` — 텍스트 편집 모드·§5 마우스 상호작용·§6 IME·§16 찾기/바꾸기
- `packages/layout-element/docs/EDITING_EVENTS.md` — `footnote-click`·`noteFocusChange`
- `apps/pdf-gen/src/document-pdf/extract-post-data.ts` — pdf-gen의 엔진 구축·`printPostData` 추출
- `docs/FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md` — 각주 인컨텍스트 편집 원 계획
- `docs/NOTE_EDITING_COMPLETION_IMPLEMENTATION_PLAN.md` — 노트 편집 완성 계획
- `docs/NOTE_NUMBERING_AND_ENDNOTE_CONTENT_SYNC_DEFECT_FIX_IMPLEMENTATION_PLAN.md` — 노트 번호·미주 동기화 결함 수정

---

## 15. 결과 보고 (구현 완료 시점 — §11.3 규칙에 따른 갱신)

> §11.3의 갱신 규칙에 따라, Phase B의 인터페이스·모듈 구성이 **실제 구현과 일치하도록** 이 절을 덧붙인다. §3(현재 상태)는 기준선 고정 기록이라 바꾸지 않았다.

### 15.1 Phase A · Phase C — 계획대로 구현

- **A-1**: `DocumentEngine.updateFootnoteBody`(엔진 직접 기록 + 소유 체인 재무장·재배치). 검증 `update-footnote-body.test.ts`(기록 즉시·체인 한정·이월·고아·국소≡전체·문단 omit-when-unchanged).
- **A-4**: `getFootnoteBandInclusion`(포함 판정) + `note-band-routing.ts`(DOM 변환 단일 소스) + LSC 예외 통일. 브라우저 실증 `verify-note-entry-browser.mjs`.
- **A-8/B-5**: 각주 포커스에서 다른 대상 오적용 차단 + 리본 비활성화 + `captureEditingFocus`/`restoreEditingFocus`.
- **Phase C**: 찾기/바꾸기에 노트 채널(검색·치환·하이라이트·세션).
- **§9.7 인쇄 동일성**: `buildFootnoteGlyphAreas` 단일 소스로 ①화면≡②pdf-gen≡③전체 재조립이 구조적으로 닫힘. 엔진 절반(①≡③)은 `update-footnote-body.test.ts`가 단언.

### 15.2 Phase B — §6 설계와의 실제 구현 차이 (§8.2 재검토 트리거 반영)

**의뢰 조건 변경**: 의뢰자가 "각주 편집은 textarea로 하면 안 된다 — 텍스트프레임과 같은 편집 환경이어야 한다"고 명시했다. 이는 §8.2의 재검토 트리거("각주 편집이 본문과 다른 기능 계약을 요구할 때")에 해당하며, 아래처럼 반영했다.

§6 B-2가 상정한 "컨트롤러에서 5,000줄을 통째로 코어로 이동" 대신, **실제 구현은 다음 두 갈래**로 이뤄졌다.

| 항목 | §6 원안 | 실제 구현 |
| --- | --- | --- |
| 코어 모듈 | `TextEditController`에서 입력·IME·마우스·클립보드·내비게이션 로직을 그대로 이동 | **순수 헬퍼 단일 소스**(`cursor-model`·`keyboard-navigation`(단어 경계)·`ime-composition`·`clipboard`(CRLF)·`pending-style`·`style-shortcuts`(파싱+디스패치)·`paragraph-style`(블록 오버레이)·`overlay-painter`·`host-span-mapper`·`text-input`(확정 스케줄러)·`mouse-selection`(클릭 카운터)·`editable-text-surface`) |
| 내비게이션 | `keyboard-navigation.ts`로 bias 포함 전 경로 통일 | `text-navigation.ts`가 `NavigationGeometry`(최소 기하 인터페이스 — `findVisualLineBounds`)로 결합 해제되어 본문·각주가 같은 함수를 씀 |
| 각주 표면 | `NoteTextController`를 **새 어댑터로 대체** | `NoteTextController`를 **제자리 수정** — 커스텀 마우스·내비게이션으로 전환, textarea는 IME 캡처 전용 |

**각주 편집 표면의 전환(핵심)** — 네이티브 textarea 의존 제거:

- **textarea**: 커버리지 위 인터랙티브 표면(`pointerEvents: auto`) → **IME/입력 캡처 전용**(`pointerEvents: none`·`opacity: 0`·1px·`tabindex: -1`) — 본문 `TextEditController`의 textarea와 동일 계약.
- **마우스**: 네이티브 `selectionchange` → **커스텀 마우스**. 밴드 라우팅(`text-frame.element.ts` 캡처)이 `focusNote` 후 세션의 `beginNoteDrag`(드래그 앵커+Shift 확장+문서 mousemove/mouseup 부착)·`handleNoteClick`(클릭 카운트→단어/문단 선택)로 위임.
- **내비게이션**: 네이티브 화살표키 → **커스텀**(글리프 기하 기반 ArrowLeft/Right·Ctrl+단어·Home/End·ArrowUp/Down).
- **선택 표시**: `<x-layout-cursor>`/`<x-layout-selection>` + `focusedNote.selection` 단일 소스. 밴드 계산은 `_selectionRectsByCoverage`로 D9 중복 제거.

**D 중복 해소 상태**: D3(내비게이션 — 각주 `_navigate`가 본문 `text-navigation.ts`를 `NavContext` + `NavigationGeometry`(최소 기하)로 재사용, 커서에 `bias` 추가)·D4(단축키 — `_tryHandleNoteTextStyleShortcut` 제거, `applyStyleShortcutCommand` 공유)·D6(클립보드 — `copySelection`·`cutSelection`·`deleteSelection`·`pastePlainText`를 코어 `clipboard.ts`로 일원화, 각주는 `_handleKeydown`(Ctrl/Cmd+A/C/X) + `_handlePaste`(paste 이벤트)로 같은 경로 사용)·D9(선택 밴드)·D11(좌표 환산 — `resolveNoteOffsetFromHit`)·D13(문단 스타일 — B-4a) 해소. D2는 `compositioncancel` 추가로 보강. D1(입력)·D7(마우스 일부)는 표면 구조 차이로 **부분 해소**(각주는 본문의 run-map diff·스레드 경계 대신 소형 본문 전량 커밋 + 커버리지 경계를 씀). **D5 상태(정직 기록)**: pending 상태 머신은 공용 코어 클래스(`PendingStyleState`)로 일원화되었으나, 각주 pending의 **소유 위치는 매니저**(`_notePendingState`)에 남아 B-4 체크리스트 항목 7의 "하나의 activeSurface로 해결"까지는 미충족이다 — 매니저의 `setPendingNextStyle`·`pendingNextStyle`·`pendingBaseStyle`은 포커스 표면 판정 분기를 유지한다. 이 값은 pending 시드·해제 규칙이 코어 클래스 단일 소스이고 파리티 코퍼스가 양쪽 표면의 pending 수명을 동일 실행하는 상태로, 소유 위치 이관은 §8.2의 트리거("공유 코어 변경이 두 어댑터를 동시에 만족하지 못할 때")에 걸리면 전면 이관한다. B-5의 호스트 스냅샷 보유는 lifecycle 필요(다이얼로그 개시-닫힘 사이 ref 유지)로 잔존 — 지연 호출·ref 구조는 코어(`captureEditingFocus`·`restoreEditingFocusDeferred`)가 소유한다.

### 15.3 남은 것 (명시)

- **phantom end 커서 렌더링 — 해소 (2026-12-11)**: `collectFootnoteGlyphAreasCore`가
  라인 누적 top을 glyph 기하에 더해(래핑 라인 중첩 결함 동시 해소), `getFootnoteCaretRect`
  계열이 `preferLineEnd`를 받아 라인 경계에서 이전 라인 끝에 주차하고 각주 표면
  `getCursorRect`가 `bias`를 전달한다. 본문과 같은 시각이 된다(§11.3 갱신 — 위 항목은
  완료로 이동). 검증: `footnote-layout.test.ts` 라인 스택·경계 주차(구현이 틀리면 실패),
  `note-text-controller.test.ts` 표면 bias 배선, `apps/pdf-gen` `footnote-pdf.test.ts`
  인쇄 동일성.
- **각주에 완전한 문단·라인 파이프라인**: 각주 내 목록·들여쓰기 등 완전한 문단 파이프라인이 요구되면 §8.2의 "각주 밴드의 텍스트 프레임 승격"을 재평가한다.

### 15.4 검증 수용 기록 (독립 검증에서 발견·수정한 결함 — §11.3 규칙에 따른 갱신)

독립 검증(구현 커밋 전원 대상)에서 수용 계약 대비 다음 결함이 발견되어 같은 변경에서 수정했다.

| # | 항목 | 결함 | 수정 |
| --- | --- | --- | --- |
| V1 | §9.4 정적 검사 테스트 부재 | 코어 디렉터리 표면 고유 단어(0건)·mm 기하 금지에 대한 정적 검사 테스트가 없었다 | `src/edit/core/core-purity.test.ts` 추가(표면 고유 단어 0건·px 소비 검사 — 주석 제외 코드 매칭). 파리티 픽스처의 표면 고유 타입 임포트를 `Exclude<Parameters<...>[0], string>` 도출형으로 교체 |
| V2 | §9.2 파리티 코퍼스 결핍 | 계약 그룹(커서·선택·IME·서식·표시·수명) 행이 없고, 행 누락 실패 장치가 없었다 | `surface-parity.test.ts`를 행 표 기반 실행기로 재구성 — 그룹별 최소 행 수 표 단언 + 모든 행을 두 표면에 동일 실행(어느 한 표면 실패 시 해당 행 실패). IME 확정·취소, pending 시드→타이핑 적용→커서 이동 해제, 커서 폭 2px·라인, 선택 사각, ND-1 textarea 동일성 등 행 추가 |
| V3 | A-1.6 번호 재계산 없음 위반 | `updateFootnoteBody`가 키 입력마다 `computeDocumentNoteNumbers`(O(문서))를 재산출 — 무관 페이지 4배에서 입력 비용 1.6× 증가 | `_resolveFootnotes` 산출 번호 캐시(`_noteNumbersCache`) 재사용. §9.6 실측: (b)→(c) 4배에서 0.215→0.277ms(관용 내) — `scripts/benchmark-note-typing.mjs` 신설, `scripts/README.md` 실측 기록 |
| V4 | B-5 각주 표면 복원 세션 누락 | `restoreEditingFocus` note 분기가 상태만 복원(커밋 DOM·재호스트 없음) — "같은 표면·같은 위치 복귀" 불충분 | 상태 복원 → `_materializeOwnedNoteFrame`(parked 해소) → 소유 커버리지 프레임으로 `_ensureNoteEditSession` 재마운트. 호스트 통합 테스트(각주 표면 다이얼로그 닫힘 복귀) 신설(§9.4 "각주 표면 케이스") |
| V5 | A-2 기록 경로 단일 spy 부재 | 본문 타이핑이 구조 변이 커밋(`documentMutation` — host.data 재주입)을 쓰지 않음에 대한 단언이 없었다 | `note-edit-manager.test.ts`에 `documentMutation` 미발행 + `textChange` 1회 단언 추가 |
| V6 | §3.5류 스펙-코드 불일치 | `_noteCurrentStyle` 주석이 B-4a 도입 전 상태("note 경로는 문단 주입 미지원")로 남아 있었다 | B-4a 기록 경로(`applyNoteParagraphStyle`·`applyNoteParagraphStyleName`)를 명시하도록 갱신 |
| V7 | NoteTextController.commit 무문서 no-op | 각주 표면 `commit()`이 이유 없는 no-op — 본문 rAF 스케줄러와의 계약 차이가 문서화되어 있지 않았다 | A-2 동기 완결 계약(읽기 즉시 유효 — §12 DirtyPendingError)을 명시하는 JSDoc 추가 |
| V8 | §1.2 스타일 조회 의미론 불일치 | 각주 어댑터 `getCommonStyle`·`getInsertionStyle`이 런 오버라이드만 비교 — 본문 엔진 의미론(`getCommonStyleInRange`·`getEffectiveStyleAt` — 노트 유효 기저 병합)과 달리 노트 기저 필드가 "공통 없음"으로 밀려났다 | 매니저 `_noteFootnoteEffectiveText` 재사용(노트 유효 기저 단일 소스)로 본문과 같은 유효 스타일 교집합·빈 범위 전체 effective 반환으로 정정 |
| V9 | D3 Home/End 패리티 결함 (래핑 노트) | 각주 `NavContext`의 `getLogicalLineStart`·`getEndKeyOffset`이 블록(문단) 경계를 라인 경계로 썼다 — 래핑(소프트 워랩)된 노트에서 Home/End가 시각 라인이 아닌 블록 처음/끝으로 이동(본문은 시각 라인 경계). 반면 빈 블록(엔터 전용 라인)은 glyph이 없어 glyph 기반 경계로는 찾을 수 없었다 | `NoteTextController._noteVisualLineBounds` — glyph 그룹(`getLineAt`)을 블록 경계로 클램프, 클램프 역전 시 블록 자기 경계. 검증: `note-text-controller.test.ts` 래핑 Home/End(구현 전 FAIL)·빈 블록 경계 |
| V10 | 표시 공간 \n 슬롯 소거 결함 (개행 노트 전반) | 각주 표시 오프셋 누적(`collectFootnoteGlyphAreasCore.displayAcc`)이 라인 파트의 렌더 문자만 세어 블록 경계의 소스 `\n` 슬롯을 소거했다 — 개행 노트의 표시 공간이 `prefix + plain` 1:1이 되지 않아 첫 `\n` 이후의 히트→note 오프셋·캐럿 배치·라인 bounds·선택·체인 베이스 전반이 개행 수만큼 앞당겨졌다(기준선부터 존재 — 단일 문단 픽스처 코퍼스가 우회) | 블록 경계(`endOfBlock && !endOfText`)마다 표시 슬롯 +1 계수. 검증: `note-text-controller.test.ts` 개행 노트 캐럿·클릭·라인 1:1(슬롯 소거 시 FAIL) + 기존 라인 스택·인쇄 코퍼스 유지 |
| V11 | §9.6 문서 규모 독립성 게이트 위반 | 키 입력 경로(`updateFootnoteBody` → `_layoutThreads`)가 문서 전체 스레드를 루프해 무관 스레드의 스킵 게이트·O(체인) step-1 비교·전체 프레임 배치 조회를 지불 — 4배 페이지에서 입력당 p50 ×1.77(게이트 ×1.5 초과, 실측 재현) | `StoryLayoutOptions.onlyThreads` + `_layoutFootnoteThreads` 체인 한정 배치 — 소속 확정(`validate`)은 전체 유지(first-claim-wins 보존), 배치 루프와 배치 조회만 선정 스레드로 한정. 실측: (b) 0.20ms → (c) 0.22ms(×1.1 이내) — 무관 스레드 배치 0은 기존 spy 테스트로 유지 |

- dist 재빌드(호스트 `pnpm build` — layout-editor 소비 반영) 후 관련 회귀 전부 재실행: layout-element vitest **771/771**, layout-editor vitest **753/753**, pdf-gen **94/94**, `verify-engine-node` 36, `verify-note-edit` 21, `verify-note-entry-browser` 7, `verify-ime`, §9.6 벤치마크 PASS.

### 15.5 후속 결과 — 공유 텍스트 입력 세션(IME 조합·textarea 소유권 — §2.13/§18.6)

- **계획**: `docs/SHARED_TEXT_INPUT_SESSION_IMPLEMENTATION_PLAN.md`(2026-12-13 구현 완료). 본 계획의 S-MECH 공유 메커니즘 목록에 "IME 조합·textarea 소유권·보류 sync"가 추가되었다(§2.13-1·새 규칙 8 — 코어 세션 밖 조합 중 textarea 쓰기 금지). `EDITING_TEXT.md` §18.6이 계약 절이다.
- **결함**: 각주 표면이 조합 중에도 `resync`(`_mountInOwnedFrame` + `_syncTextareaFromNote`)로 textarea value/selection을 덮어 한국어 IME 조합 글자가 중복되는 결함 — 본 계획 §15.2의 Phase B 코퍼스(합성 composition 이벤트 + 수동 value 설정)가 이 결함을 **잡지 못해** 브라우저(IME·textarea 소유권) 검증이 없다는 것이 원인으로 명시되었다.
- **구현**: `src/edit/core/text-input-session.ts` — 본문·각주 두 컨트롤러가 같은 `TextInputSession`(조합 상태 + textarea 소유권/보류 정책 + 최신 1개 보류 큐)을 소비. `ime-composition.ts`(조합 상태 기계)가 `src/edit/note/` → `src/edit/core/`로 이동. 각주 `resync`/`mountIn`·본문 `postRender`/`applyExternalContent`/host 이관이 모두 세션 정책을 따른다.
- **검증**: CDP 실사 코퍼스 `scripts/verify-note-ime-browser.mjs` 신설 — 세션 가드 제거 시 FAIL(조합 중 sync 6회·"하나다다나하" 중복 재현). 파리티 IME 소유권 행(`surface-parity.test.ts`), 정적 소유권 검사(`text-input-ownership.test.ts`), 코어 세션 단위 테스트(`text-input-session.test.ts`).
- **관련 문서**: `packages/layout-element/RULES.md` §2.13(8번 규칙) · `packages/layout-element/docs/EDITING_TEXT.md` §18.2/§18.6 · `packages/layout-element/scripts/README.md`.

---

## 16. 각주 본문 hanging indent — 마커 너비 자동 들여쓰기 (의뢰 조건: "엔터 개행이든 줄넘침이든 마커 너비만큼 들여쓰기")

> 의뢰 배경: InDesign의 각주 본문은 기본이 좌측 플러시다(Adobe 커뮤니티·CreativePro — 구분자는 첫 줄에만
> 적용되고 나머지 텍스트는 마진에서 시작). InDesign의 hanging look은 "좌 들여쓰기 L + 첫 줄 −L + 탭
> 구분자" 문단 스타일 레시피로 사용자가 직접 만들며, 두 자리 번호 자동 대응·문단 전 라인 정렬은 한계가
> 있다(Community "ID does not allow you to start note numbering with a tab…" — Kahrel "not entirely
> automatically"). 신문 지면의 각주 관례는 계속 줄이 마커 너비에 정렬되는 형태이므로, 본 시스템은 이를
> **엔진이 마커 너비를 실측해 자동 주입**하는 옵션으로 소유한다.

### 16.1 계약

| 항목 | 내용 |
| --- | --- |
| 옵션 | `FootnoteOptions.hangingIndent?: boolean` — 기본 **false**(좌측 플러시, 기존 배치 무변경) |
| 적용 규칙 | 각주 본문의 **모든 라인**을 마커(참조 번호+구분자) 너비 W에 정렬 — (a) 마커가 놓인 각주 **첫 라인만 원점(0)**, (b) 래핑(줄넘침) 라인, (c) **엔터로 개행된 이후 문단의 첫 줄 전부** W에 정렬 |
| W 산출 | **엔진 기하 실측** — 각주 서브 엔진 첫 본문 글자의 좌측 x(`getCharRect(prefixSlots)`)로 산출. 1·두·세 자리 번호마다 자동 대응(InDesign의 수동 indent 레시피 한계를 넘는다) |
| 조합 | 각 블록 `leftIndent` = 유효값 + W(명명 문단 스타일·블록 문단 속성의 들여쓰기와 합산), 첫 블록 `firstLineIndent` = 유효값 − W |
| 단일 소스 | 주입 지점은 `measureFootnoteWithEngine`(밴드 본문 조판 단일 소스) — 컬럼 밴드·표 조각 스트림(`TableStoryEngine`도 동일 함수 소비)·인쇄(`buildFootnoteGlyphAreas` 재소비)가 같은 출력을 받아 **pdf-gen 동일 출력이 구조적으로 닫힌다**(§1.3) |
| 표시 공간 | 조판(x 좌표)만 변경 — 표시 공간(`prefix + plain` 1:1, §V10)·오프셋 계약 불변. 히트·캐럿·선택·수직 이동은 같은 엔진 기하를 소비 |
| 빈 라인 | 개행 전용 빈 라인의 커서/클릭 위치도 W에 정렬(`FootnoteGlyphBlock.emptyLines[].xMm = colLeft + hangIndentMm`) |
| 전파 | `LaidOutFootnoteBlock.hangIndentMm`로 밴드 블록에 실려 빈 라인 산출이 소비한다 |

### 16.2 구현 지점

- `footnote-layout.ts`: `measureFootnoteWithEngine` 2-pass(1차 레이아웃으로 W 실측 → 2차 레이아웃에 블록별 문단 속성 주입), `MeasuredFootnote.hangIndentMm`, `LaidOutFootnoteBlock.hangIndentMm`, 빈 라인 x 계산.
- `text-frame-engine.ts`: `getBlockEffectiveParagraphStyle(blockIndex)` 공개 — 명명 문단 스타일의 들여쓰기와 hang을 이중 적용 없이 합산하기 위한 유효 문단 속성 단일 소스.
- 앱: 각주 옵션 다이얼로그에 "각주 본문 내어쓰기" 체크박스(`footnote-options-dialog.tsx`) — 문서 옵션 → `footnoteOptions` 데이터 경로로 전파.

### 16.3 수용 기록 (2026-12-11 구현 완료)

- [x] hang ON: 래핑 라인·개행 문단 라인·빈 라인·빈 라인 커서가 모두 실측 마커 폭 W에 정렬(`footnote-layout.test.ts` "hangs wrapped and paragraph lines…" — 주입 제거 시 FAIL 확인).
- [x] W가 번호 자릿수를 따른다: startAt 10(마커 "10")의 hang이 startAt 1보다 넓다(같은 테스트 파일 "scales the hanging indent per-note…").
- [x] 기본값 false: 기존 좌측 플러시 배치 byte-identical("keeps hanging indent off by default") — 기존 인쇄 패리티 코퍼스 전부 무변경 통과.
- [x] 인쇄: glyph 기하 재소비 구조라 별도 코드 없음 — pdf-gen 94/94 무변경.
- [x] 문서 재조판 revert 방지(`_layoutStructure`/`_rawData` 장문 레지스트리 엔진 단일 소스 — §15.4 후속)와 함께 본문 커밋이 문서 전 수명주기에서 유실 없이 유지된다.
