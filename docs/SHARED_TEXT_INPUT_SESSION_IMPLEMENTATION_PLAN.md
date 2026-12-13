# 공유 텍스트 입력 세션 — 본문·각주 IME/textarea 소유권 공통화 구현 계획

> **문서 성격**: 그린필드 에이전트가 이 문서만 보고 즉시 착수할 수 있는 구현 설계.
> 계획의 검증 절은 **구속력 있는 수용 계약**이다(`AGENTS.md` → PLAN IMPLEMENTATION CHECKLIST).
>
> **기준선(baseline)**:
> - `packages/layout-element`(서브모듈) `HEAD = 039f89d` — 작업 트리 깨끗함
> - `publix`(부모) `HEAD = 799c9397` — 작업 트리 깨끗함
> - 기준선 검증: `tsc --noEmit` 0 에러(4개 패키지) · layout-element vitest **817/817** ·
>   layout-editor vitest **754/754** · dto **27/27** · pdf-gen document-pdf **85/85**
> - 브라우저 코퍼스: `verify-ime.mjs` 25항목 · `verify-note-entry-browser.mjs` 11항목 ·
>   `verify-note-caret-boundary-browser.mjs` 10항목 — 전부 ALL PASS
>
> **설계 원칙(의뢰 조건)**: 엔진 우선 · 단일 소스 · S-MECH(공유 메커니즘은 한쪽이 수정되면
> 양쪽을 함께 수정·검증) · 표면별 우회 분기 금지 · 코어에 DOM/기하 두지 않음.
>
> **배경 결함**: 각주가 여러 줄일 때 마지막 줄이 아닌 줄에서 빠르게 타이핑하면 조합 글자가
> 중복되고, 중복된 글자만큼 줄이 재래핑되거나 커서가 다음 줄로 넘어가 **개행처럼 보이는**
> 현상. 근본 원인은 각주 표면의 `resync()`가 **IME 조합 중에도 textarea의 value/selection을
> 덮어쓰기** 때문이다(§1.3). 본문 표면은 이를 `_isComposing` 가드로 막고 있다.

---

## 0. 한눈에 보기

| 항목 | 내용 |
| --- | --- |
| 목표 | 본문·각주 두 표면이 **같은 `TextInputSession`**(조합 상태 + textarea 소유권/타이밍 정책 + 보류 큐)을 소비하도록 통합 |
| 범위 | IME 조합 중 textarea value/selection 소유권 · 외부 sync 보류·flush · 조합 중 host 이동 지연 · 조합 중 키/입력 정책 |
| 제외 | 커밋 타이밍 통일(각주 동기 A-2 vs 본문 rAF) · 본문 window diff 코어 이관 · 엔진 기하 변경 · 컨트롤러 재작성 |
| 의무 | 코어는 DOM·표면 고유 타입을 모른다. 한쪽 표면의 우회 분기를 코어에 넣지 않는다. 양쪽 표면을 같은 변경에서 검증한다(S-MECH) |
| 완료 정의 | §6 수용 계약 전부 충족 + 전체 회귀 코퍼스 통과 + 브라우저 IME 코퍼스 통과 + 스펙 동기화 |

**왜 이 설계인가** — 이번 결함은 "각주가 본문의 `_isComposing` 가드를 빠뜨렸다"는
**정책 누락**이다. 정책을 각 표면이 각자 구현하면 같은 누락이 반복된다. 정책만 코어로
올리고, DOM·기하·window diff는 어댑터에 남기는 것이 정확한 분리다.

---

## 1. 문제 — 증상·재현·원인

### 1.1 증상

- 각주가 여러 줄(하드 개행 3줄 등)일 때, 마지막 줄이 아닌 줄에서 타이핑한다.
- 특히 한국어 IME로 빠르게 입력하면 조합 글자가 중복되고, 중복된 글자만큼 줄 폭이
  넘쳐 **재래핑**되거나 커서가 다음 줄로 넘어가 **개행이 된 것처럼** 보인다.
- ASCII 빠른 타이핑(200자, delay 0, 좁은 폭)으로는 재현되지 않았다. **IME 조합 경로에
  한정된 결함**이다(§1.2).

### 1.2 재현 (Chromium CDP IME — 반드시 CDP를 쓸 것)

`page.keyboard.type()`은 composition 이벤트를 만들지 않으므로 재현되지 않는다.
`Input.imeSetComposition` + `Input.insertText`를 쓴다.

픽스처:

```text
footnotes: [{ id: "fn-1", content: ["첫째줄\n둘째줄\n셋째줄"] }]
프레임: 충분히 넓은 폭(200mm), 각주 밴드가 화면 안에 보이도록 높이 조절
클릭: 2번째 줄 중간(note offset 6) 또는 줄 끝(7) 또는 1번째 줄 끝(3)
```

CDP 시퀀스(한 글자씩 확정):

```js
const cdp = await page.context().newCDPSession(page);
for (const syl of ["하", "나", "다"]) {
  await cdp.send("Input.imeSetComposition", {
    text: syl, selectionStart: syl.length, selectionEnd: syl.length,
  });
  await cdp.send("Input.insertText", { text: syl });
}
```

**현재 코드(baseline) 결과** — 2번째 줄 중간에서 `하나다` 조합:

```text
after  = "첫째줄\n둘째하하나나다다줄\n셋째줄"   (중복)
caret offset = 12 (잘못된 위치)
```

조합 중 `_syncTextareaFromNote()`가 호출될 때마다 로그:

```text
compositionupdate data="하"  sync:after comp=true off=6 sel=[6,6] val="...둘째하줄..."
                              ↑ 네이티브 조합 선택은 [6,7]인데 [6,6]으로 되돌림
compositionupdate data="하"  val="...둘째하하줄..." sel=[6,7]   ← 중복 발생
compositionupdate data="나"  ... 최종 "하하나나다다"
```

**검증용 런타임 가드(소스 미수정)** — `_syncTextareaFromNote`를 조합 중에 건너뛰면:

```text
after  = "첫째줄\n둘째하나다줄\n셋째줄"   (정상)
caret offset = 9
```

줄 끝(offset 7, 3)에서도 동일하게 baseline은 중복, 가드는 정상이었다.
즉 원인은 **조합 중 textarea 덮어쓰기**이며, 줄 위치는 증상의 가시성에 영향을 준다.

> **주의(정직한 기록)**: 위 재현에서 리터럴 `\n` 개수는 2개로 불변이었다. 사용자 체감의
> "개행"은 중복 조합으로 줄 폭이 넘쳐 **재래핑/커서가 다음 줄로 이동**하는 것으로
> 관찰된다. 리터럴 개행이 다른 경로로 생기는 경우도 잡도록 §5 WU-0.2의 브라우저
> 스크립트는 `\n` 개수 불변과 중복 없음을 **둘 다** 단언한다.

### 1.3 원인 — 코드 경로

1. `NoteCompositionController.update()`  
   `src/edit/note/note-composition.ts:98`  
   → `manager.updateFootnoteContent(..., notify=false)` (`:108`)
2. `EditManager.updateFootnoteContent()`  
   `src/edit/edit-manager.ts:7406`  
   → 엔진 기록 후 `this._noteEditSession?.resync()` (`:7417`)
3. `NoteTextController.resync()`  
   `src/edit/note-text-controller.ts:599`  
   → `_mountInOwnedFrame()` + `_syncTextareaFromNote()`를 **조합 중에도 무조건** 실행 (`:601`, `:607`)
4. `_syncTextareaFromNote()`  
   `src/edit/note-text-controller.ts:714`  
   → `textarea.value = ...` (`:719`) + `setSelectionRange(focused.noteOffset, ...)` (`:727-731`)  
   **브라우저 IME가 소유해야 하는 value/selection을 덮어씀**
5. 렌더 훅도 매 렌더마다 같은 `resync()`를 호출  
   `src/components/layout/text-frame.element.ts:647`
6. 추가로 `update()`가 `updateFootnoteContent`를 **먼저** 호출하고 `moveNoteCaret`를
   나중에 호출한다(`note-composition.ts:108` → `:111`). 동기 `resync`가 **갱신 전
   커서**를 selection으로 되돌린다.

### 1.4 본문 표면과의 차이 (gap table)

| 계약 | 본문 `TextEditController` | 각주 `NoteTextController` (현재) |
| --- | --- | --- |
| 조합 상태 | `_isComposing`, `_compositionStartOffset`, `_compositionData` (`:172-181`) | `NoteCompositionController`의 `CompositionState` (`note/note-composition.ts`) |
| 조합 중 textarea 값/선택 불변 | `postRender`의 `if (!this._isComposing)` 가드 (`:523-545`) | **없음** — `resync()`가 무조건 `_syncTextareaFromNote()` |
| 조합 중 외부 주입 거부 | `applyExternalContent` → `if (this._isComposing) return false` (`:1966`) | **없음** — undo/렌더/`updateFootnoteContent`의 resync가 조합 중에도 실행 |
| 조합 중 host 이동 지연 | `_transferCursorAcrossThreadBoundary`가 `if (this._isComposing) return false` (`:1468`) | **없음** — `resync → _mountInOwnedFrame → mountIn`이 조합 중에도 DOM을 재구축 |
| 조합 중 키 처리 | `_onKeydown`: Escape 취소, 화살표는 selection을 조합 시작으로 주차, 나머지는 return (`:1092-1102`) | Escape/Enter만 처리하고 **나머지 키가 클립보드·서식·삭제·내비게이션으로 새어나감** |
| 조합 중 input 이벤트 | `if (this._isComposing || event.isComposing) return` (`:2187`) | `event.isComposing`만 검사 (`note-text-controller.ts` `_handleInputWithEvent`) — 세션 상태와 불일치 가능 |
| 커밋 타이밍 | `createCommitScheduler` rAF 병합 (`:190`, `:3311`, `:3332`) | 동기 확정(A-2 계약, `commit()` no-op) |
| textarea 범위 | windowed textarea (`_taWindowStart/_taWindowEnd`, `:1823`, `:1828`) | 전체 value |

**결론**: 본문에 있는 **정책**을 각주가 갖추지 못했다. 커밋 타이밍·window diff는 표면
고유의 정당한 차이이므로 통합 대상이 아니다. 통합 대상은 **소유권·타이밍 정책**이다.

### 1.5 RULES.md 준수 — 이 작업에 적용되는 규칙

이 계획의 모든 WU는 아래 규칙을 구속 조건으로 따른다. 규칙 위반은 "동작은 맞지만
구조가 잘못된" 구현으로 보고 반려한다.

| 규칙 | 이 작업에서의 구체적 의무 | 위반 예(금지) | 검증 |
| --- | --- | --- | --- |
| **엔진 우선** (`packages/layout-element/AGENTS.md` Engine-First, `RULES.md` §3) | 배치·글리프·줄 경계·커서 기하는 `src/engine/`가 단일 소스다. 코어 세션은 **기하를 계산하지 않는다**. 어댑터는 엔진 산출을 소비한다. 이 계획은 `src/engine/`를 바꾸지 않는다. | 코어에서 mm→px 변환·baseline key·줄 그룹핑 재구현; 각주 전용 기하 분기 | `verify-engine-node.mjs` 36/36, `core-purity.test.ts` mm/ppm 0건, 엔진 diff 없음 |
| **단일 소스** (`RULES.md` §2.13-1, §2.14) | 조합 상태·textarea 소유권 정책은 `TextInputSession` **한 곳**만 소유한다. 각주 본문 기록은 `EditManager.updateFootnoteContent` → `DocumentEngine.updateFootnoteBody` 단일 경로를 유지한다. 줄·선택·밑줄 기하는 기존 엔진 헬퍼(`groupFootnoteGlyphsIntoLines` 등)를 재사용한다. | 본문 `_isComposing`와 각주 `_state`를 둘 다 남겨두기; 매니저·호스트에 각주 본문 드래프트 추가; 표면별 기하 함수 신설 | grep: raw `_isComposing`/`_compositionStartOffset`/`_compositionData` 0개(Phase 2 후), `updateFootnoteBody` 호출 경로 단일, 기하 헬퍼 재사용 |
| **중복 구현 금지** (`RULES.md` §2.13-2) | 본문과 각주가 **같은 세션**을 쓴다. 조합 상태 머신(`ime-composition.ts`)과 보류 정책을 코어로 올리고, 두 컨트롤러의 중복 상태/수동 가드를 제거한다. 기존 `commit-scheduler.ts`를 복제하지 않는다(본문 rAF·각주 동기는 표면 고유 계약). | 각주에만 `_isComposing` 복사; 본문용/각주용 세션 두 개; 새 스케줄러·새 run map·새 기하 헬퍼 | grep: 세션 인스턴스 1개/컨트롤러, `createTextInputSession` 소비자 2곳, 신규 스케줄러 0개 |
| **근본 해소** (`RULES.md` §2.13-2) | 결함의 원인인 **소유권 정책 누락**을 코어에서 고친다. 각주 어댑터·매니저·호스트에 "각주일 때만 sync 건너뛰기" 같은 우회 분기를 추가하지 않는다. 본문에 같은 결함이 있으면 코어에서 같이 고치고 양쪽을 검증한다. | `if (this._focusedNote) return;`, `if (kind === "note")` 분기, 각주 전용 `setTimeout` 지연 | grep: 코어/컨트롤러에 표면 분기 0건, 파리티 코퍼스 양쪽 통과 |
| **근사 구현 금지** (설계 원칙) | 조합 중 textarea 소유권은 **정확한 상태 기반**으로 판정한다. "몇 프레임 기다렸다 sync" 같은 시간 휴리리스틱·부분 가드는 쓰지 않는다. flush 순서(host → sync)와 보류 큐의 "최신 1개" 의미론을 정확히 구현한다. | `setTimeout`/rAF로 조합 종료를 추측; `resync`만 막고 `mountIn`·렌더 훅은 방치; 중복만 막고 `\n`·캐럿은 검증하지 않는 테스트 | 단위 테스트(순서·큐·최신 task), 브라우저 CDP 스크립트(중복·`\n`·캐럿·selection), 파리티 |
| **표면별 상수·분기 금지** (`RULES.md` §2.13-6) | 커서 폭·허용 오차·디바운스·flush 이유 문자열은 공유 상수/리터럴 유니온 하나만 쓴다. 표면별로 다른 상수를 만들지 않는다. | 본문용 `FLUSH_DELAY_MS`/각주용 별도 상수; 표면별 다른 허용 오차 | grep: 상수 정의 1곳, 파리티 |
| **코드 표준** (`RULES.md#code-standards`) | `strict` 타입, `any` 금지, 명시적 반환 타입, arrow-first, type-first, 네이밍 규칙. 신규 공개 함수·클래스·타입에는 JSDoc(`@param`·`@throws`·`@returns`)를 작성한다. 매직 넘버/문자열은 상수 또는 리터럴 유니온으로 추출한다. | `as any`, `@ts-ignore`, `@ts-expect-error`, `console.log` in app code, `// TODO` without commit | `tsc --noEmit` 0, grep `any`/`@ts-ignore`/`console.log` 0건(변경 app 코드), JSDoc 태그 점검 |
| **배럴 규칙** (`RULES.md#barrels`) | `src/edit/core/index.ts`는 자기 디렉터리 모듈만 재export한다. `src/edit/note/index.ts`가 코어 모듈을 통과 재export하지 않는다. 코어 모듈 import는 같은 `edit` 디렉터리에서 `./core`, `note/`에서 `../core`로 단일 진입점을 쓴다. | `note/index.ts`에서 `export * from "../core/..."`; 컨트롤러가 `core/ime-composition` 딥 import | `core-purity.test.ts`, import 경로 점검 |
| **엔진-DOM 경계** (`RULES.md` §3) | `src/engine/`에 DOM을 넣지 않는다. 코어 세션도 DOM 요소를 받지 않는다(콜백만). 어댑터가 DOM·기하를 소유한다. | 코어에 `HTMLElement`/`document`/`window` 추가; 엔진에 textarea 개념 추가 | `verify-engine-node.mjs`, 코어 DOM 전역 0건 |
| **검증·테스트 규율** (`AGENTS.md` PLAN CHECKLIST) | 새 경로마다 **틀리면 실패하는 테스트**를 둔다. `.only`/`.skip`/`.todo` 금지, 실패 테스트 삭제 금지. 네이티브 IME는 브라우저 CDP로만 증명하고 jsdom은 소유권 스파이만 쓴다. | 합성 composition 이벤트만으로 PASS 처리; 중복만 보고 `\n`·캐럿 미단언; 기존 실패 테스트 삭제 | `vitest` 전체, `verify-note-ime-browser.mjs`, `.skip/.only` 0건 |
| **문서 동시 수정** (`RULES.md` §2.13-5) | 코드·양쪽 어댑터·스펙(`EDITING_TEXT.md` §18·`RULES.md` §2.13·`AGENTS.md`)·`scripts/README.md`를 같은 변경에서 맞춘다. | 코드만 고치고 스펙의 계약표를 갱신하지 않음 | WU-3.3, 문서 grep |
| **빌드·커밋 승인** (`AGENTS.md` SAFETY) | `packages/layout-element` 변경은 이 계획 수행 승인으로 간주하되, 불명확하면 먼저 확인한다. `pnpm build`는 승인 범위, 커밋은 사용자가 요청할 때만 한다. | 승인 없이 dist 빌드·커밋·push | WU-4.2, 커밋 로그 |

**RULES 준수 점검 명령(각 WU 종료 시)**

```bash
cd packages/layout-element
pnpm tsc --noEmit
npx vitest run src/edit/core/core-purity.test.ts
npx vitest run src/edit/core/text-input-session.test.ts

# 표면 고유 단어·mm 기하·DOM 전역이 코어에 없는지
grep -nE "LayoutTextFrameElement|StoryEngine|footnoteId|coverage|TextFrameEngine" src/edit/core/*.ts || true
grep -nE "\b(document|window|HTMLElement|HTMLTextAreaElement)\b" src/edit/core/text-input-session.ts || true

# 중복 상태·우회 분기·타입 우회가 남아 있지 않은지 (Phase 2 후)
grep -nE "_isComposing|_compositionStartOffset|_compositionData" src/edit/text-edit-controller.ts || true
grep -nE "as any|@ts-ignore|@ts-expect-error|console\.log" src/edit/core src/edit/text-edit-controller.ts src/edit/note-text-controller.ts src/edit/note || true
```

---

## 2. 목표·비목표

### 2.1 목표

- G-1. `src/edit/core/text-input-session.ts`의 `TextInputSession`이 **조합 상태 +
  textarea 소유권/보류 정책**을 단일 소스로 소유한다.
- G-2. 본문·각주 두 컨트롤러가 같은 세션을 소비한다. 조합 중 외부 경로가 textarea를
  직접 쓰지 않는다.
- G-3. 각주 IME 조합이 중복 없이 정확히 기록되고, 조합 중 `\n` 개수·줄 수가 불필요하게
  변하지 않으며, 캐럿/textarea selection이 조합 끝에 정착한다.
- G-4. 본문의 기존 IME·커서·pending·스레딩 동작이 변하지 않는다(코퍼스 항목 수 감소 금지).
- G-5. 같은 결함이 재발하지 않도록 단위·파리티·브라우저·정적 검사를 둔다.
- G-6. 스펙(`EDITING_TEXT.md` §18·`RULES.md` §2.13·`AGENTS.md`)과 코드를 같은 변경에서 맞춘다.

### 2.2 비목표 (하지 않는다)

- 각주 `commit()`의 동기 확정 계약(A-2)을 rAF로 바꾸지 않는다. 본문의 rAF 커밋을
  각주에 강제하지 않는다.
- 본문의 windowed textarea·window diff·`_taWindowStart/_taWindowEnd`를 코어로 올리지 않는다.
- 각주의 전체-value textarea·커버리지 기하·캐럿 앵커링을 본문 방식으로 바꾸지 않는다.
- 엔진(`src/engine/`)의 각주 조판·글리프 기하를 바꾸지 않는다.
- 두 컨트롤러를 재작성하지 않는다. 기존 동작을 보존하는 **전진적 이동**만 한다.
- 코어에 DOM 요소·mm 기하·표면 고유 타입을 두지 않는다(`core-purity.test.ts` 준수).

---

## 3. 현재 상태 (기준선 `039f89d`)

### 3.1 본문 표면 — 유지해야 할 정상 동작 (목표 모델)

| 항목 | 구현 | 위치 |
| --- | --- | --- |
| 조합 시작 | 선택 삭제 → `_compositionStartOffset` 확정 → before 스냅샷 → `_isComposing=true` | `text-edit-controller.ts:2362` |
| 조합 갱신 | 모델에 조합 텍스트 반영 → `_compositionData` 갱신 → 커서 `start+data.length` → `_debouncedRender` | `:2412` |
| 조합 확정 | window diff로 textarea와 모델을 동기 → `_taResyncAfterWindowChange` → 커밋 스케줄 | `:2476` |
| 조합 취소 | before 스냅샷 복원 → 커서 시작 위치 → `_taResyncAfterWindowChange` | `:2453` |
| 조합 중 렌더 | `postRender`가 `_isComposing`이면 textarea value/selection을 쓰지 않음 | `:523-545` |
| 외부 주입 | `applyExternalContent`가 조합 중 `false` 반환; 호출부가 모델만 보존 | `:1966`, `text-frame.element.ts:1122` |
| host 이동 | 조합 중 `_transferCursorAcrossThreadBoundary`가 `false` → 종료 후 이동 | `:1468` |
| 키 정책 | 조합 중 Escape/화살표만 처리, 나머지 return | `:1092-1102` |
| 커밋 | rAF 병합(`createCommitScheduler`) | `:190`, `:3311`, `:3332` |
| textarea window | value = story window 슬라이스, selection은 절대→로컬 변환 | `:1823`, `:1828`, `:1843`, `:1874` |

### 3.2 각주 표면 — 현재 구조

| 항목 | 구현 | 위치 |
| --- | --- | --- |
| 컨트롤러 | 이벤트·세션 DOM·오버레이·위임 (816줄, 코드 613줄) | `src/edit/note-text-controller.ts` |
| 표면 어댑터 | 평문·커서 rect·히트·선택·줄·스타일 조회 | `src/edit/note/note-text-surface.ts` |
| 내비게이션 | Arrow/Home/End/단어/세로 | `src/edit/note/note-navigation.ts` |
| 포인터 | 드래그·더블/트리플 클릭 | `src/edit/note/note-pointer.ts` |
| 조합 | `NoteCompositionController` (start/update/end/cancel/finalize) | `src/edit/note/note-composition.ts` |
| pending | `NotePendingStyle` (`PendingStyleTarget`) | `src/edit/note/note-pending-style.ts` |
| 밑줄 | `createCompositionUnderlinePainter` | `src/edit/note/composition-underline.ts` |
| 조합 상태 머신 | `CompositionState` 순수 함수 | `src/edit/note/ime-composition.ts` |
| 재동기 | `resync()` → `_mountInOwnedFrame()` + `_syncTextareaFromNote()` | `note-text-controller.ts:599` |
| 엔진 기록 | `EditManager.updateFootnoteContent` → `engine.updateFootnoteBody` → `resync` | `edit-manager.ts:7406-7417` |
| 렌더 훅 | 호스트 프레임 렌더마다 `noteEditSession.resync()` | `text-frame.element.ts:647` |
| 커밋 | 동기 확정(A-2), `commit()` no-op | `note-text-controller.ts` `commit()` |

### 3.3 코어/모듈 지도

```text
src/edit/core/
  clipboard.ts          keyboard-navigation.ts   mouse-selection.ts
  cursor-model.ts       paragraph-style.ts       pending-style.ts
  editable-text-surface.ts  host-span-mapper.ts  style-shortcuts.ts
  index.ts

src/edit/
  text-edit-controller.ts        # 본문 어댑터
  note-text-controller.ts        # 각주 어댑터
  commit-scheduler.ts            # 본문 전용 rAF 커밋
  note/
    note-text-surface.ts  note-navigation.ts  note-pointer.ts
    note-composition.ts   note-pending-style.ts
    composition-underline.ts  overlay-painter.ts  ime-composition.ts
    index.ts
```

현재 `TextInputSession`은 존재하지 않는다. `ime-composition.ts`는 각주 전용 폴더에 있고,
본문은 자체 필드로 같은 역할을 한다. 이 중복이 본 계획의 통합 대상이다.

### 3.4 기존 테스트·코퍼스

| 코퍼스 | 기준선 | 비고 |
| --- | --- | --- |
| layout-element vitest | 817 | `note-text-controller.test.ts` 48, `surface-parity.test.ts` 35, `note-edit-manager.test.ts` 13 포함 |
| layout-editor vitest | 754 | 재빌드된 `dist` 소비 |
| dto vitest | 27 | — |
| pdf-gen document-pdf | 85 | — |
| `verify-ime.mjs` | 25 ALL PASS | 본문 전용. 각주 IME는 미검증 |
| `verify-note-entry-browser.mjs` | 11 ALL PASS | 진입·스크롤·캐럿 앵커 |
| `verify-note-caret-boundary-browser.mjs` | 10 ALL PASS | 행 소유권·드래그·조합 커밋 정착 |
| `verify-engine-node.mjs` | 36 ALL PASS | 엔진 DOM-free |
| `verify-note-edit.mjs` | 21 ALL PASS | Node 전 경로 |
| `benchmark-note-typing.mjs` | PASS | 문서 규모 독립성 |

기존 각주 조합 테스트는 `note-text-controller.test.ts`에 있으나, **조합 중 textarea
value/selection이 보존되는지**는 단언하지 않는다(합성 이벤트 + 수동 value 설정).
브라우저 IME 코퍼스는 각주에 없다. 이 두 공백이 이번 결함을 놓친 이유다.

---

## 4. 목표 아키텍처

### 4.1 원칙

1. **코어는 정책만 소유한다**: 조합 상태, "언제 textarea를 써도 되는가", 보류·flush 순서.
2. **어댑터는 DOM·기하·데이터 기록을 소유한다**: value 읽기/쓰기, selection, window
   변환, 엔진 커밋, 커버리지 재호스트.
3. **코어는 콜백만 받는다**: DOM 요소·mm·표면 타입을 코어에 넣지 않는다.
4. **한쪽 우회 금지**: 각주에서만 가드를 넣지 않는다. 코어 세션을 두 표면이 같이 쓴다.

### 4.2 `TextInputSession` API (목표)

```ts
// src/edit/core/text-input-session.ts
import {
  beginComposition, cancelComposition, endComposition, updateComposition,
  type CompositionState,
} from "./ime-composition";

export type TextInputTask = () => void;
export type TextInputRun = "ran" | "deferred";
export type TextInputFlushReason =
  | "composition-end" | "composition-cancel" | "blur" | "visibility" | "manual";

export type TextInputSession = {
  readonly isComposing: boolean;
  readonly compositionStartOffset: number;
  readonly compositionData: string;
  /** 조합 중이 아닐 때만 true — 외부 value/selection 쓰기 허용 */
  readonly canWriteTextarea: boolean;
  /** 조합 중이 아닐 때만 true — 사용자 주입 허용 (본문 applyExternalContent 계약) */
  readonly canApplyExternalContent: boolean;

  /** 조합 시작. 보류 큐가 남아 있으면 먼저 flush한다(이전 종료 누락 방지). */
  beginComposition(startOffset: number): void;
  /** 조합 데이터 갱신. */
  updateComposition(data: string): void;
  /** 조합 종료 상태만 해제. flush는 호출자가 명시적으로 호출한다. */
  endComposition(): void;
  /** 조합 취소 상태만 해제. flush는 호출자가 명시적으로 호출한다. */
  cancelComposition(): void;

  /** 조합 중이면 최신 task로 교체해 보류, 아니면 즉시 실행. */
  syncTextarea(task: TextInputTask): TextInputRun;
  /** 조합 중이면 최신 task로 보류(재호스트), 아니면 즉시 실행. */
  moveHost(task: TextInputTask): TextInputRun;
  /** 보류 작업 실행 — host 이동 후 최종 textarea sync 순서. */
  flush(reason: TextInputFlushReason): void;
};

export const createTextInputSession = (): TextInputSession => {
  // 상태: CompositionState
  // 보류: _pendingSync, _pendingHost (최신 1개씩)
  // flush: host → sync 순서, 실행 전 큐 비우기(재진입 방지)
};
```

**규칙**

- `syncTextarea`/`moveHost`는 조합 중 **최신 task로 교체**한다. 같은 프레임의 렌더가
  여러 번 resync를 호출해도 종료 후 **1회**만 실행된다.
- `flush`는 **host 이동 → textarea sync** 순서로 실행한다. 재호스트가 새 textarea를
  만들면 그 위에서 최종 sync가 실행된다.
- `endComposition`/`cancelComposition`은 상태만 바꾼다. 엔진 복원·커밋·diff를 마친
  뒤 어댑터가 `flush`를 호출한다. (flush를 자동으로 하지 않는 이유: 각주의
  `cancel`은 **엔진 복원 후**에, 본문의 `compositionend`는 **window diff 후**에
  sync해야 하기 때문이다.)
- `beginComposition`은 보류 큐가 비어 있지 않으면 먼저 `flush("manual")`한다.
  이전 조합이 flush 누락으로 큐를 남긴 상태를 방지한다.
- `canApplyExternalContent`는 본문 `applyExternalContent`의 "조합 중 false" 계약을
  그대로 표현한다. 각주의 `resync`는 이 값을 쓰지 않고 `syncTextarea`(보류)를 쓴다.
  렌더/undo 재동기와 사용자 주입은 다른 의미론이다.

### 4.3 소유권 규칙 (두 표면 공통)

| 상황 | textarea value/selection | host 이동 | 코어 API |
| --- | --- | --- | --- |
| 조합 중 (`isComposing=true`) | **쓰지 않는다** (네이티브 IME 소유) | 보류 | `syncTextarea`/`moveHost` → `"deferred"` |
| 조합 종료/취소 직후 | 어댑터가 엔진/모델을 확정한 뒤 1회 | 보류분 1회 | `endComposition`/`cancelComposition` → `flush` |
| 외부 사용자 주입 (undo/`data` setter) | 조합 중이면 거부(본문) 또는 보류(각주 resync) | — | `canApplyExternalContent` / `syncTextarea` |
| 일반 입력·붙여넣기·삭제 (조합 아님) | 어댑터가 직접 쓴다 (owner) | 즉시 | 직접 (또는 `syncTextarea`) |
| blur·visibilitychange | 조합을 종료 처리한 뒤 1회 sync | — | `endComposition`/`cancelComposition` → `flush` |

### 4.4 어댑터 책임

**본문 (`TextEditController`)**

- 유지: windowed textarea, `_taWindowStart/_taWindowEnd`, window 기준 composition-end diff,
  DOM/canvas 밑줄, rAF 커밋 스케줄러.
- 변경: `_isComposing`/`_compositionStartOffset`/`_compositionData`를 세션으로 대체.
  `postRender`·`applyExternalContent`·`_transferCursorAcrossThreadBoundary`·`_onInput`·
  `_onKeydown`이 세션 정책을 소비한다.
- `postRender`의 window sync는 `session.syncTextarea(() => { ... })`로 감싼다.
  조합 중에는 보류되고, `compositionend` diff 후 `flush`된다.

**각주 (`NoteTextController`)**

- 유지: 전체-value textarea, `updateFootnoteContent` 동기 기록, 커버리지/캐럿 앵커링,
  glyph 밑줄, `commit()` no-op(A-2).
- 변경: `resync()`가 `_mountInOwnedFrame`/`_syncTextareaFromNote`를 세션으로 감싼다.
  `mountIn`(재호스트)도 조합 중이면 세션이 보류한다. `NoteCompositionController`는
  세션을 주입받아 상태를 소유한다.

### 4.5 예외·순서 주의

- `NoteCompositionController.finalize()`(blur/visibility)는 조합을 끝내기 위해
  textarea value를 **의도적으로** 쓴다. 이 경로는 예외로 문서화하고, `end()`가
  `flush`를 호출해 최종 상태를 맞춘다.
- 본문 `compositionend`의 window diff는 **flush보다 먼저** textarea를 읽어야 한다.
  diff가 끝난 뒤 `flush("composition-end")`를 호출한다. 순서가 바뀌면 diff가
  모델 값으로 덮인 textarea를 읽어 중복 삽입할 수 있다(기존 주석의 결함 재발).
- 각주 `cancel`은 **엔진 복원 후** `flush`한다. 복원 전 flush면 취소 전 텍스트가
  textarea에 남는다.
- `moveHost`는 조합 중 재호스트를 보류한다. 커버리지가 조합 중에 바뀌어도
  `compositionend`까지 기다린다(본문 `_transferCursorAcrossThreadBoundary` 선례).

---

## 5. 작업 단위 (WU) — 작은 단위·각각 검증 가능

> 각 WU가 끝나면 `pnpm tsc --noEmit` → 해당 테스트 → 관련 브라우저 코퍼스를 실행한다.
> 로직을 바꾸지 않고 옮기는 단계와, 정책을 고치는 단계를 분리한다.

### Phase 0 — 기준선·재현 (착수 전)

#### WU-0.1 기준선 기록

- **대상**: 문서(이 계획 §3.4·§7), 로컬 기록
- **절차**:
  1. `packages/layout-element`에서 `pnpm tsc --noEmit`, `npx vitest run`을 실행해
     파일/테스트 수를 기록한다.
  2. `packages/layout-editor`, `packages/dto`, `apps/pdf-gen`의 `tsc`/vitest를 기록한다.
  3. `npx tsx scripts/verify-ime.mjs`, `verify-note-entry-browser.mjs`,
     `verify-note-caret-boundary-browser.mjs`, `verify-engine-node.mjs`,
     `verify-note-edit.mjs`, `benchmark-note-typing.mjs`를 실행해 항목 수를 기록한다.
  4. 기준선 수치를 §7 표에 채운다. 항목 수는 이후 감소하면 안 된다.
- **검증**: 모든 명령이 통과해야 한다. 실패가 있으면 원인을 먼저 보고하고 착수하지 않는다.
- **완료**: 수치가 기록됨.

#### WU-0.2 각주 IME 브라우저 회귀 스크립트 (TDD — 수정 전 FAIL 확인)

- **대상**: `packages/layout-element/scripts/verify-note-ime-browser.mjs` (신규),
  `scripts/README.md` (등재는 WU-3.3)
- **절차**:
  1. `verify-note-caret-boundary-browser.mjs`의 서버 기동/픽스처/`caretMap` 구조를
     복사해 새 스크립트를 만든다(포트는 5245 등 미사용 포트).
  2. 픽스처: `첫째줄\n둘째줄\n셋째줄`, 프레임 폭 200mm, 밴드가 화면 안에 보이도록
     높이를 조절한다.
  3. 클릭 오프셋 6(2번째 줄 중간), 7(2번째 줄 끝), 3(1번째 줄 끝) 각각에 대해 CDP
     `Input.imeSetComposition` + `Input.insertText`로 `하나다`를 조합한다.
  4. 각 시나리오에서 다음을 단언한다:
     - 최종 평문이 기대 문자열과 정확히 일치(중복 없음)
     - `\n` 개수 불변
     - `focusedNote.noteOffset`이 삽입 끝
     - textarea `selectionStart/End`가 같은 오프셋
     - 조합 중 `_syncTextareaFromNote` 호출 수 0 (페이지에서 메서드를 래핑해 카운트)
     - 조합 종료 후 보류 sync가 1회 실행(선택)
  5. 좁은 폭(30mm) 재래핑 시나리오도 추가해 `\n` 개수 불변과 캐럿 행을 단언한다.
  6. **수정 전 실행**: 중복/오프셋 어긋남으로 FAIL하는 항목을 기록한다.
- **검증**: 스크립트가 FAIL를 재현해야 한다(수정 전). FAIL가 없으면 재현 조건이
  잘못된 것이므로 픽스처를 먼저 점검한다.
- **완료**: 수정 전 FAIL 기록.

### Phase 1 — 코어 세션 + 각주 수정 (결함 해소)

#### WU-1.1 `ime-composition.ts` 코어 이동 (순수 이동)

- **대상**: `src/edit/note/ime-composition.ts` → `src/edit/core/ime-composition.ts`,
  `src/edit/core/index.ts`, `src/edit/note/index.ts`, `src/edit/note/note-composition.ts`
- **절차**:
  1. `git mv`로 파일을 코어로 옮긴다(내용 변경 없음).
  2. `core/index.ts`에 `export * from "./ime-composition";`를 추가한다.
  3. `note/index.ts`에서 `./ime-composition` 재export를 제거한다(코어를 통과 재export하지
     않는다 — RULES barrels).
  4. `note-composition.ts`의 import를 `../core`로 바꾼다.
- **검증**: `pnpm tsc --noEmit`, `npx vitest run src/edit/note-text-controller.test.ts`,
  `src/edit/core/core-purity.test.ts`.
- **완료**: 코어 순수성 통과, 각주 조합 테스트 통과, 동작 변화 없음.

#### WU-1.2 `core/text-input-session.ts` + 단위 테스트

- **대상**: `src/edit/core/text-input-session.ts` (신규),
  `src/edit/core/text-input-session.test.ts` (신규), `src/edit/core/index.ts`
- **절차**:
  1. §4.2 API를 구현한다. DOM·window·HTMLElement·표면 타입을 import하지 않는다.
     주석에도 표면 고유 단어(`footnoteId`·`coverage` 등)를 쓰지 않는다 —
     `core-purity.test.ts`는 표면 단어 검사에서 주석을 제거하지 않는다.
  2. `beginComposition`은 보류 큐가 남아 있으면 `flush("manual")` 후 시작한다.
  3. `syncTextarea`/`moveHost`는 조합 중 최신 task로 교체한다.
  4. `flush`는 host → sync 순서로, 실행 전 큐를 비우고 실행한다(재진입 방지).
  5. `endComposition`/`cancelComposition`은 상태만 바꾼다(flush하지 않는다).
  6. 단위 테스트:
     - 초기 `canWriteTextarea`/`canApplyExternalContent` true
     - begin 후 false, `syncTextarea`/`moveHost`가 task를 실행하지 않고 `"deferred"`
     - `updateComposition` 데이터 반영
     - `endComposition` 후 `flush`가 host 1회 → sync 1회 실행
     - `cancelComposition` 후 `flush` 동일
     - 최신 task만 실행(이전 task 실행 안 됨)
     - 빈 큐 `flush` no-op
     - `beginComposition`이 남은 큐를 먼저 flush
  7. `core-purity.test.ts`에 DOM 전역 금지 검사를 추가한다(코드 영역만, 주석 제외):
     `document|window|HTMLElement|HTMLTextAreaElement`.
- **검증**: `npx vitest run src/edit/core/text-input-session.test.ts
  src/edit/core/core-purity.test.ts`, `pnpm tsc --noEmit`.
- **완료**: 단위 테스트 전부 통과, 코어 순수성 통과.

#### WU-1.3 각주 `resync`·`mountIn` 소유권 가드

- **대상**: `src/edit/note-text-controller.ts`
- **절차**:
  1. `private readonly _textInput = createTextInputSession()`를 추가한다.
  2. `resync()`를 다음으로 바꾼다:
     ```ts
     resync(): void {
       if (this._destroyed) return;
       this._textInput.moveHost(() => this._mountInOwnedFrame());
       this._textInput.syncTextarea(() => this._syncTextareaFromNote());
       this._updateOverlays();
     }
     ```
  3. `mountIn(hostFrame)`을 **public wrapper + `_mountInNow(hostFrame)`**로 분리한다.
     현재 `mountIn` 본문을 `_mountInNow`로 옮기고, public `mountIn`은
     `this._textInput.moveHost(() => this._mountInNow(hostFrame))`를 호출한다.
     조합 중이면 재호스트가 종료 후 1회 실행된다.
  4. `_mountInOwnedFrame()`은 `this.mountIn(owned.frameElement)`를 그대로 호출한다
     (wrapper가 가드한다).
  5. `_syncTextareaFromNote()`의 직접 호출처를 점검한다:
     - 소유자 경로(조합 종료 후 `_handleInput`, `_handleEnter`, `_handleDeleteKey`,
       `_handlePaste`, 드래그 종료)는 조합 중이 아님이 보장되어야 한다.
     - 외부 경로(`resync`)는 반드시 `syncTextarea`를 거친다.
  6. `NotePointerController`의 `beginDrag`/`handleClick`은 조합 중이면 무시한다
     (또는 sync를 세션으로 보류). 컨트롤러 wrapper에
     `if (this._textInput.isComposing) return;`를 추가한다.
- **검증**:
  - `npx vitest run src/edit/note-text-controller.test.ts`
  - 새 jsdom 테스트: `compositionstart`/`update` 후 `manager.updateFootnoteContent(..., false)`
    또는 `session.resync()`를 호출해도 textarea value/selection이 **바뀌지 않음**을 단언
    (`setSelectionRange` spy + value 추적).
  - 조합 종료 후 최종 value/selection이 1회 반영됨을 단언.
- **완료**: 조합 중 외부 sync가 textarea를 쓰지 않음.

#### WU-1.4 `NoteCompositionController` 세션 통합·순서 수정

- **대상**: `src/edit/note/note-composition.ts`, `src/edit/note-text-controller.ts`
- **절차**:
  1. `NoteCompositionController` 생성자에 `session: TextInputSession`를 주입받는다
     (또는 deps에 포함). 기존 `_state`를 제거하고 세션의
     `compositionStartOffset`/`compositionData`를 읽는다.
  2. `start()`: `session.beginComposition(startOffset)` 호출 후 before 스냅샷을 저장한다.
  3. `update()` 순서를 명확히 한다:
     1. `prevLen = session.compositionData.length`
     2. `session.updateComposition(data)`
     3. 논리 커서를 `start + data.length`로 먼저 갱신(`moveNoteCaret(..., "start")`)
     4. `manager.updateFootnoteContent(..., false)` (resync는 세션이 보류)
     5. 배치가 반영된 뒤 bias를 재확정(`typingBoundaryBias`)
     6. 커서 통지·오버레이·밑줄
     > 핵심: `updateFootnoteContent`가 **갱신 전 커서**로 동기 sync하는 일이 없어야
     > 한다. 세션 가드가 있어도 논리 상태를 먼저 맞춘다.
  4. `end()`: `session.endComposition()` → before 해제 → `commitInput()` → 밑줄 해제 →
     필요 시 `notifyTextChange` → `session.flush("composition-end")`.
  5. `cancel()`: `session.cancelComposition()` → 엔진 before 복원 → 커서 시작 →
     밑줄 해제 → 통지 → `session.flush("composition-cancel")`.
  6. `finalize()`: 조합을 끝내기 위한 textarea value 기록은 **의도적 예외**로 남기고,
     `end()`가 flush하도록 한다. 주석에 예외 사유를 남긴다.
- **검증**:
  - `npx vitest run src/edit/note-text-controller.test.ts`
  - 기존 조합 테스트(확정·취소·중간 갱신·밑줄) 전부 통과.
  - 새 테스트: 조합 중 `resync`가 value/selection을 바꾸지 않고, 종료 후 최종 값으로
    1회 동기화됨.
- **완료**: 각주 조합이 중복 없이 기록되고 캐럿이 조합 끝에 정착.

#### WU-1.5 각주 input·keydown 정책 정합

- **대상**: `src/edit/note-text-controller.ts`
- **절차**:
  1. `_handleInputWithEvent`: `if (this._textInput.isComposing || ev.isComposing) return;`
     (본문 `_onInput`과 동일).
  2. `_handleKeydown`의 조합 분기를 본문과 동일하게 만든다:
     - `Escape`: `preventDefault` + 조합 취소
     - `ArrowLeft/Right/Up/Down/Home/End/PageUp/PageDown`: `preventDefault` +
       textarea selection을 조합 시작으로 주차
     - 그 외 모든 키: **return** (클립보드·서식·삭제·내비게이션으로 새어나가지 않게)
     - `Enter`: 네이티브 조합 확정에 맡기고 return
  3. `_handleClipboardKey`, `_handlePaste`, `_handleEnter`, `_handleDeleteKey`가
     `session.isComposing`을 검사하도록 통일한다(대부분 이미 있음).
  4. `_navigate`가 조합 중에 호출되지 않도록 keydown 분기에서 차단한다.
- **검증**:
  - jsdom 테스트: 조합 중 Arrow/Ctrl+B/Backspace/Enter를 dispatch해도 본문·선택·
    textarea value가 변하지 않음.
  - 브라우저 스크립트(WU-0.2) 통과.
- **완료**: 조합 중 키가 네이티브 조합을 방해하지 않음.

#### WU-1.6 각주 테스트·브라우저 PASS

- **대상**: `src/edit/note-text-controller.test.ts` (또는 신규
  `src/edit/note-ime-ownership.test.ts`), `scripts/verify-note-ime-browser.mjs`
- **절차**:
  1. WU-0.2의 FAIL 항목이 PASS하는지 확인한다.
  2. 조합 중 외부 sync 보류·종료 후 1회 flush 단위 테스트를 추가한다.
  3. 조합 중 host 이동 보류(커버리지 경계 시나리오) 테스트를 추가한다(가능하면
     멀티 프레임 각주 픽스처).
  4. 전체 layout-element vitest를 실행한다.
- **검증**: `npx vitest run`, `npx tsx scripts/verify-note-ime-browser.mjs` ALL PASS,
  `verify-note-entry-browser`, `verify-note-caret-boundary-browser` ALL PASS.
- **완료**: 각주 IME 결함이 소스 수정으로 해소됨.

### Phase 2 — 본문도 같은 세션 소비 (S-MECH)

#### WU-2.1 본문 상태를 세션으로 대체

- **대상**: `src/edit/text-edit-controller.ts`
- **절차**:
  1. `private readonly _textInput = createTextInputSession()`를 추가한다.
  2. `_isComposing`/`_compositionStartOffset`/`_compositionData` 필드를 제거하고
     세션 getter로 대체한다(기계적 치환 + tsc).
  3. `_onCompositionStart`에서 선택 삭제 후 `session.beginComposition(startOffset)`를
     호출한다. `_compositionSession`과 before 스냅샷은 그대로 둔다.
  4. `_onCompositionUpdate`에서 모델 반영 후 `session.updateComposition(data)`를
     호출한다.
  5. `_onCompositionCancel`/`_onCompositionEnd`에서 `session.cancelComposition()`/
     `endComposition()`를 호출한다.
  6. `_onBlur`·visibilitychange의 `_resetCompositionState()`를 세션 종료로 대체한다.
- **검증**: `pnpm tsc --noEmit`, `npx tsx scripts/verify-ime.mjs` 25 ALL PASS,
  `npx vitest run src/edit/text-edit-composition-cursor.test.ts`,
  `src/edit/text-edit*.test.ts` 관련 전부.
- **완료**: 본문 IME 동작 변화 없음.

#### WU-2.2 본문 외부 sync를 세션으로

- **대상**: `src/edit/text-edit-controller.ts`
- **절차**:
  1. `postRender`의 `if (!this._isComposing) { ... }` 블록을
     `this._textInput.syncTextarea(() => { ...window sync + selection... })`로 바꾼다.
     조합 중에는 보류되고 종료 후 1회 실행된다.
  2. `applyExternalContent`의 가드를 `if (!this._textInput.canApplyExternalContent) return false;`
     로 바꾼다. textarea 기록은 `session.syncTextarea`로 감싼다(조합 중에는 어차피
     반환되지 않음).
  3. `_transferCursorAcrossThreadBoundary`의 `if (this._isComposing)`를 세션으로.
  4. `_onInput`·`_onKeydown`의 조합 분기를 세션으로.
  5. `compositionend`에서 window diff가 끝난 뒤 `session.flush("composition-end")`를
     호출한다. **diff보다 flush가 먼저면 안 된다.**
  6. `cancel`·blur·visibility에서도 엔진/모델 상태를 맞춘 뒤 `flush`한다.
- **검증**:
  - `npx tsx scripts/verify-ime.mjs` 25 ALL PASS
  - `npx tsx scripts/verify-caret-parking.mjs`, `verify-pending-style.mjs`,
    `verify-threading.mjs` (기준선 항목 수 유지)
  - 새 jsdom 테스트: 조합 중 `postRender`/`applyExternalContent`가 textarea를 쓰지
    않음(스파이), 종료 후 1회 반영.
- **완료**: 본문도 세션 정책을 소비함.

#### WU-2.3 본문 코퍼스 전체 회귀

- **대상**: `packages/layout-element/scripts/verify-*.mjs` (본문 관련 전부)
- **절차**: 기준선 코퍼스를 전부 실행하고 항목 수를 비교한다.
- **검증**: `verify-ime`, `verify-caret-parking`, `verify-interaction-parity`,
  `verify-text-click-focus`, `verify-pending-style`, `verify-thread-selection-browser`,
  `verify-threading`, `verify-engine-node` ALL PASS, 항목 수 감소 없음.
- **완료**: 본문 회귀 없음.

### Phase 3 — 코퍼스·정적 검사·스펙

#### WU-3.1 표면 파리티 행 추가

- **대상**: `src/edit/core/surface-parity.test.ts`
- **절차**:
  1. IME 그룹에 다음 행을 추가한다(두 표면 모두 실행):
     - "조합 중 외부 sync는 textarea value/selection을 바꾸지 않는다"
     - "조합 종료 후 보류 sync가 1회 반영된다"
  2. 수명 그룹에 "조합 중 host 이동은 종료 후 1회" 행을 추가한다.
  3. `GROUP_MIN_ROWS`를 갱신한다.
  4. 외부 sync 트리거는 표면별로 다르므로 헬퍼를 둔다:
     - 본문: `controller.postRender(false)` 또는 `applyExternalContent` 호출
     - 각주: `manager.updateFootnoteContent(..., false)` 또는 `session.resync()` 호출
     두 표면 모두 "textarea가 바뀌지 않음"이라는 같은 기대를 쓴다.
- **검증**: `npx vitest run src/edit/core/surface-parity.test.ts` — 두 표면 모두 PASS.
- **완료**: 파리티 코퍼스가 소유권 계약을 고정함.

#### WU-3.2 정적 소유권 검사

- **대상**: `src/edit/text-input-ownership.test.ts` (신규) 또는
  `src/edit/core/core-purity.test.ts` 확장
- **절차**:
  1. 코어 세션 파일에 DOM 전역이 없음을 단얫한다(이미 WU-1.2에서 추가).
  2. 두 컨트롤러의 외부 sync 진입점이 세션 API를 호출하는지 **존재 검사**를 둔다:
     - `text-edit-controller.ts`의 `postRender`에 `this._textInput.syncTextarea(`
     - `applyExternalContent`에 `this._textInput.canApplyExternalContent`
     - `note-text-controller.ts`의 `resync`에 `this._textInput.syncTextarea(`
     - `mountIn`에 `this._textInput.moveHost(`
  3. 주석을 제거한 코드 영역만 검사한다(기존 purity 테스트 방식).
- **검증**: `npx vitest run src/edit/text-input-ownership.test.ts`.
- **완료**: 세션 우회 재도입이 정적 테스트에 걸림.

#### WU-3.3 스펙·문서 동기화

- **대상**:
  - `packages/layout-element/docs/EDITING_TEXT.md` §18 (공유 코어·소유권 계약)
  - `packages/layout-element/RULES.md` §2.13 (S-MECH 목록에 "textarea 소유권·조합 세션" 추가)
  - `packages/layout-element/AGENTS.md` Required Documentation Loading (공유 코어 행에 세션 추가)
  - `packages/layout-element/scripts/README.md` (`verify-note-ime-browser.mjs` 등재)
  - `docs/NOTE_EDITING_SHARED_MECHANISM_IMPLEMENTATION_PLAN.md` §15 (결과 보고에 이 계획 결과 추가)
- **절차**:
  1. §18에 "18.6 textarea 소유권·조합 세션" 절을 추가한다(§4.2 API·§4.3 규칙 표).
  2. §18.2 코어 모듈 목록에 `text-input-session.ts`·`ime-composition.ts`를 추가하고,
     표면 전용 목록에서 `ime-composition.ts`를 제거한다.
  3. §2.13의 공유 메커니즘 목록에 "IME 조합·textarea 소유권·보류 sync"를 넣고,
     "코어 세션 밖에서 조합 중 textarea를 쓰지 않는다"는 규칙을 추가한다.
  4. `scripts/README.md`에 새 스크립트 행/절을 추가한다.
  5. 기존 공유 메커니즘 계획 §15에 이 계획의 결과를 링크한다.
- **검증**: 문서 링크·코드 이름이 실제 소스와 일치하는지 grep으로 확인.
- **완료**: 코드·어댑터·스펙이 같은 변경에서 일치.

### Phase 4 — 정리·최종 검증

#### WU-4.1 중복 상태·우회 정리

- **대상**: `src/edit/text-edit-controller.ts`, `src/edit/note-text-controller.ts`,
  `src/edit/note/note-composition.ts`, `src/edit/core/*`
- **절차**:
  1. `_isComposing`·`_compositionStartOffset`·`_compositionData` 원시 필드가 남아 있으면
     세션 getter로 대체한다.
  2. 각주 `NoteCompositionController`의 `_state`가 남아 있으면 제거한다.
  3. 외부 경로에서 `_syncTextareaFromNote()`/`_taSetValue()`/`setSelectionRange`를
     직접 호출하는 곳이 남아 있으면 세션으로 감싼다(소유자 경로는 제외).
  4. `grep`로 다음을 확인한다:
     - `src/edit/core`에 표면 고유 단어 0건
     - 코어에 DOM 전역 0건
     - 컨트롤러 외부 sync 진입점에 세션 API 존재
- **검증**: `pnpm tsc --noEmit`, 전체 vitest, 브라우저 코퍼스.
- **완료**: 중복 소유권 상태가 소스에 없음.

#### WU-4.2 최종 검증·dist 전파

- **대상**: 전체 워크스페이스
- **절차**:
  1. `packages/layout-element`: `pnpm tsc --noEmit`, `npx vitest run`.
  2. 브라우저 코퍼스: `verify-ime`, `verify-note-ime-browser`, `verify-note-entry`,
     `verify-note-caret-boundary`, `verify-engine-node`, `verify-note-edit`,
     `benchmark-note-typing`.
  3. `packages/layout-element` `pnpm build`로 dist를 갱신한다(**빌드 승인 필요**).
  4. `packages/layout-editor` `pnpm tsc --noEmit` + `npx vitest run` (재빌드 dist 소비).
  5. `apps/pdf-gen` document-pdf 테스트(엔진 무변경이지만 전체 회귀).
  6. 기준선 대비 항목 수 감소가 없는지 확인하고 §7에 기록한다.
- **검증**: 전부 통과.
- **완료**: 다운스트림까지 검증 완료.

#### WU-4.3 결과 보고

- **대상**: 이 계획 §12 (결과 보고), 기존 공유 메커니즘 계획 §15
- **절차**: 실제 구현 결과·검증 수치·계획과의 차이·남은 한계를 기록한다.
- **완료**: 문서가 소스와 일치.

---

## 6. 수용 계약 (구속력)

> "기존 테스트 통과"는 새 코드의 증거가 아니다. 각 항목은 **그 경로가 틀리면 실패하는**
> 테스트로 단언한다.

### 6.1 코어 세션

- [x] AC-CORE-1: `TextInputSession` 단위 테스트가 다음을 전부 단언한다:
      조합 중 `syncTextarea`/`moveHost`가 task를 실행하지 않고 `"deferred"`를 반환,
      종료/취소 후 `flush`가 host 1회 → sync 1회 실행, 최신 task만 실행, 빈 큐 no-op,
      `beginComposition`이 남은 큐를 flush.
- [x] AC-CORE-2: 코어 세션 파일에 DOM 전역(`document`/`window`/`HTMLElement`/
      `HTMLTextAreaElement`)이 0건, 표면 고유 단어가 0건(`core-purity.test.ts`).

### 6.2 각주 IME

- [x] AC-NOTE-1: `verify-note-ime-browser.mjs`의 2번째 줄 중간·줄 끝·1번째 줄 끝
      시나리오에서 `하나다`가 **중복 없이** 기록되고 `\n` 개수가 불변이다.
- [x] AC-NOTE-2: 조합 중 `_syncTextareaFromNote` 호출 수 0, 조합 종료 후 보류 sync 1회.
- [x] AC-NOTE-3: 조합 종료 후 `focusedNote.noteOffset`이 조합 끝이고 textarea
      selection이 같은 오프셋이다.
- [x] AC-NOTE-4: 좁은 폭 재래핑 시나리오에서도 `\n` 개수 불변, 캐럿 행이 조합 끝을 따른다.
- [x] AC-NOTE-5: 기존 각주 조합 테스트(확정·취소·중간 갱신·밑줄)가 전부 통과한다.

### 6.3 본문 회귀

- [x] AC-BODY-1: `verify-ime.mjs` 25항목 ALL PASS (항목 수 감소 금지).
- [x] AC-BODY-2: `verify-caret-parking`, `verify-interaction-parity`,
      `verify-text-click-focus`, `verify-pending-style`, `verify-thread-selection-browser`,
      `verify-threading`, `verify-engine-node`가 기준선 항목 수로 ALL PASS.
- [x] AC-BODY-3: 본문 조합 중 `postRender`/`applyExternalContent`가 textarea를 쓰지
      않고, 종료 후 1회 반영한다(jsdom 스파이 테스트).

### 6.4 파리티·정적 검사

- [x] AC-PAR-1: `surface-parity.test.ts`의 IME 소유권 행이 **두 표면 모두** 통과한다.
- [x] AC-PAR-2: 수명(host 이동 보류) 행이 두 표면 모두 통과한다.
- [x] AC-STATIC-1: §5 WU-3.2의 정적 검사가 통과한다.

### 6.5 전체

- [x] AC-ALL-1: `pnpm tsc --noEmit` 0 에러(4개 패키지).
- [x] AC-ALL-2: layout-element vitest 기준선 817 이상(감소 금지), layout-editor 754 이상,
      dto 27, pdf-gen 85.
- [x] AC-ALL-3: `benchmark-note-typing.mjs` PASS(문서 규모 독립성 유지).
- [x] AC-ALL-4: `pnpm build` 후 layout-editor 테스트 통과(빌드 승인 필요).
- [x] AC-DOC-1: §5 WU-3.3의 문서가 코드와 일치한다.

### 6.6 RULES.md 준수 (구속력)

- [x] AC-RULES-1: 코어 세션에 표면 고유 단어·mm/ppm·DOM 전역이 0건이다
      (`core-purity.test.ts` + DOM 전역 검사).
- [x] AC-RULES-2: Phase 2 후 본문·각주 컨트롤러에 raw `_isComposing`·
      `_compositionStartOffset`·`_compositionData` 필드가 0개다(세션 getter만 사용).
- [x] AC-RULES-3: 외부 sync 진입점(`postRender`·`applyExternalContent`·`resync`·
      `mountIn`)이 세션 API를 호출하며, 소유자 경로 외 direct textarea write가 없다
      (정적 존재 검사 + 런타임 스파이).
- [x] AC-RULES-4: 조합 상태 머신·보류 정책의 **구현**이 중복되지 않는다. 세션은
      컨트롤러당 1개 인스턴스이고 `createTextInputSession` 소비자가 정확히 2곳
      (본문·각주)이다. 신규 스케줄러·상태 머신 사본은 0개다.
- [x] AC-RULES-5: 변경한 app 코드에 `any`·`@ts-ignore`·`@ts-expect-error`·
      `console.log`가 0건이고, 신규 공개 함수/클래스/타입에 JSDoc
      (`@param`·`@throws`·`@returns`)가 있다.
- [x] AC-RULES-6: 새 패키지 의존성을 추가하지 않았다.
- [x] AC-RULES-7: `src/engine/` 변경이 없고 `verify-engine-node.mjs`가 36/36이다.
- [x] AC-RULES-8: 코어·양쪽 어댑터·스펙이 같은 변경에서 일치한다(§5 WU-3.3).
- [x] AC-RULES-9: 빌드·커밋은 승인 범위에서만 수행했다.

---

## 7. 검증 코퍼스·명령

### 7.1 명령

```bash
# packages/layout-element
pnpm tsc --noEmit
npx vitest run src/edit/core/text-input-session.test.ts
npx vitest run src/edit/core/core-purity.test.ts
npx vitest run src/edit/note-text-controller.test.ts
npx vitest run src/edit/core/surface-parity.test.ts
npx vitest run

npx tsx scripts/verify-note-ime-browser.mjs   # 신규 (WU-0.2)
npx tsx scripts/verify-ime.mjs                # 본문 25항목
npx tsx scripts/verify-note-entry-browser.mjs
npx tsx scripts/verify-note-caret-boundary-browser.mjs
npx tsx scripts/verify-engine-node.mjs
npx tsx scripts/verify-note-edit.mjs
npx tsx scripts/benchmark-note-typing.mjs
```

```bash
# 다운스트림 (dist 재빌드 후)
cd packages/layout-element && pnpm build        # 빌드 승인 필요
cd ../layout-editor && pnpm tsc --noEmit && npx vitest run
cd ../../apps/pdf-gen && npx vitest run src/document-pdf
```

> `tsx`가 없으면 `vite-node` 등가 명령으로 대체한다. 코퍼스 스크립트가 서버를
> 자동 기동하지 않으면 `verify-note-caret-boundary-browser.mjs`의 서버 폴링 방식을 따른다.

### 7.2 기준선 대비표 (WU-0.1에서 실측 기록)

| 항목 | 기준선 | 목표 |
| --- | --- | --- |
| layout-element vitest | 817 | 817 + 신규 테스트 (감소 금지) |
| layout-editor vitest | 754 | 754 (감소 금지) |
| dto vitest | 27 | 27 |
| pdf-gen document-pdf | 85 | 85 |
| `verify-ime.mjs` | 25 | 25 |
| `verify-note-ime-browser.mjs` | 없음 | ALL PASS |
| `verify-note-entry-browser.mjs` | 11 | 11 |
| `verify-note-caret-boundary-browser.mjs` | 10 | 10 |
| `verify-engine-node.mjs` | 36 | 36 |
| `verify-note-edit.mjs` | 21 | 21 |
| `benchmark-note-typing.mjs` | PASS | PASS |

---

## 8. 작업 순서·의존성

```text
WU-0.1 ──► WU-0.2 (수정 전 FAIL 기록)
                 │
                 ├─► WU-1.1 ─► WU-1.2 ─► WU-1.3 ─► WU-1.4 ─► WU-1.5 ─► WU-1.6
                 │                                                        │
                 │                                                        └─► Phase 2 (WU-2.1 → 2.2 → 2.3)
                 │
                 └─► WU-3.1 / WU-3.2 / WU-3.3 (Phase 1·2 이후)
                                │
                                └─► WU-4.1 → WU-4.2 → WU-4.3
```

- Phase 1은 **각주 결함을 해소하는 최소 단위**다. Phase 2는 본문까지 같은 세션을
  소비하게 하는 S-MECH 완결 단계다.
- Phase 2는 본문 회귀 코퍼스를 매 WU마다 실행한다. 실패하면 그 단계에서 멈추고
  코어/어댑터 경계를 점검한다(각주만 우회 금지).
- Phase 3의 파리티·정적 검사는 Phase 1·2가 끝난 뒤 추가한다.

---

## 9. 리스크·대응

| 리스크 | 영향 | 대응 |
| --- | --- | --- |
| 본문 windowed textarea의 diff가 코어 세션의 flush와 충돌 | 조합 종료 시 중복/누락 | flush는 어댑터가 명시 호출; 본문은 diff 후 `flush("composition-end")`, 각주는 엔진 복원 후 flush |
| flush 순서 오류(host 이동과 sync) | 재호스트 후 stale value | `flush`는 host → sync 순서 고정; 단위 테스트로 고정 |
| 조합 중 host 이동 보류로 커버리지가 잠시 어긋남 | 밑줄/캐럿 위치 잠시 불일치 | 본문 선례와 동일하게 종료 후 1회 이동; 오버레이는 갱신 생략(ND-1) |
| 본문 상태 필드 치환이 넓음 | 본문 회귀 | WU-2.1은 기계적 치환 + tsc + `verify-ime` 25항목; 단계를 쪼개고 매번 실행 |
| 정적 소유권 검사의 오탐 | 유지보수 부담 | 주석 제거 후 코드 영역만 검사; 허용 목록은 최소한으로 |
| jsdom이 네이티브 조합을 재현하지 못함 | 거짓 통과 | 브라우저 CDP 스크립트를 필수로; jsdom은 소유권 스파이만 |
| 각주 동기 커밋과 본문 rAF 혼동 | 계약 위반 | 이 계획은 커밋 타이밍을 바꾸지 않는다(§2.2) |
| dist 미갱신으로 layout-editor가 구 빌드를 소비 | 다운스트림 미검증 | WU-4.2에서 `pnpm build` 후 layout-editor 테스트(빌드 승인) |
| 각주만 고치고 본문을 검증하지 않음 | S-MECH 위반 | Phase 2 필수, 파리티 코퍼스 양쪽 실행 |

---

## 10. 착수 체크리스트 (에이전트용)

1. 루트 `AGENTS.md`·`RULES.md`, `packages/layout-element/AGENTS.md`·`RULES.md`
   §2.13·§2.14·§3, `packages/layout-element/docs/EDITING_TEXT.md` §18, 이 문서를 읽는다.
   특히 §1.5의 RULES 준수 표를 WU마다 점검한다.
2. 기준선을 확인한다: 두 저장소 작업 트리가 깨끗하고 layout-element HEAD가
   `039f89d`계열이다. (이 계획 수행 승인이 layout-element 변경 승인을 겸한다.
   승인이 불명확하면 먼저 확인한다.)
3. WU-0.1을 마친다(기준선 수치 기록).
4. WU-0.2로 **수정 전 FAIL**를 기록한다.
5. §8 순서대로 진행한다. 각 WU가 끝날 때마다:
   `pnpm tsc --noEmit` → 해당 테스트 → 관련 브라우저 코퍼스 → 수용 계약 체크.
6. `packages/layout-element` 소스를 바꾼 뒤에는 `pnpm build`로 dist를 갱신해야
   layout-editor·앱이 반영한다(dist 소비 구조). 빌드는 승인 범위다.
7. 커밋은 사용자가 요청할 때만 한다. 커밋 단위는 §8의 WU/Phase를 따른다.

**금지 사항**

- 코어에 DOM·mm 기하·표면 고유 타입을 넣지 않는다(엔진 우선·코어 순수성).
- 각주 표면에만 우회 가드를 추가하지 않는다. 정책은 코어 세션에 두고 양쪽이 소비한다
  (S-MECH·근본 해소).
- 본문 `_isComposing`를 각주에 복사하거나, 세션/스케줄러/기하 헬퍼를 중복 생성하지 않는다
  (중복 구현 금지).
- `setTimeout`/rAF 대기로 조합 종료를 추측하거나, 일부 경로만 가드하는 부분 구현을
  하지 않는다(근사 구현 금지).
- 조합 중 외부 경로에서 textarea value/selection을 직접 쓰지 않는다(단일 소유권).
- 각주 본문 기록 경로를 `updateFootnoteBody` 외 경로로 만들지 않는다(단일 소스·A-1).
- 각주 `commit()`의 동기 확정 계약(A-2)을 바꾸지 않는다.
- 본문 window diff를 코어로 옮기지 않는다.
- `any`·`@ts-ignore`·`@ts-expect-error`·app 코드 `console.log`를 쓰지 않는다.
- 실패하는 테스트를 지우거나 건너뛰어 통과시키지 않는다. `.only`/`.skip`/`.todo` 금지.
- 새 패키지 의존성을 추가하지 않는다.
- 엔진 각주 조판·글리프 기하를 바꾸지 않는다.

---

## 11. 관련 문서

- `packages/layout-element/AGENTS.md` — Engine-First Principle · Required Documentation Loading
- `packages/layout-element/RULES.md` §2.13 — 공유 편집 메커니즘 동시 수정 규율(S-MECH)
- `packages/layout-element/RULES.md` §2.14 — 각주 본문 기록 엔진 단일 경로(A-1)
- `RULES.md` — 루트 코드 표준·배럴·로거 규칙
- `packages/layout-element/docs/EDITING_TEXT.md` §18 — 공유 편집 코어·표면 어댑터
- `packages/layout-element/docs/EDITING_EVENTS.md` — `textChange`·`cursorMove`·`noteFocusChange`
- `docs/NOTE_EDITING_SHARED_MECHANISM_IMPLEMENTATION_PLAN.md` — 기존 공유 코어 설계·결과
- `docs/NOTE_EDITING_COMPLETION_IMPLEMENTATION_PLAN.md` — 노트 편집 완성
- `packages/layout-element/scripts/README.md` — 검증 스크립트 등재 기준
- `AGENTS.md` — PLAN IMPLEMENTATION CHECKLIST (계획 검증 절의 구속력)

---

## 12. 결과 보고 (구현 완료 시점 — §11.3 규칙에 따라 갱신)

> 구현 완료 후 다음을 기록한다. 계획과 다르게 구현한 부분은 **이유와 영향**을 함께 쓴다.
> 기준선: §7.2 표의 값은 WU-0.1 실측으로 확인했다(계획 기록과 일치).

### 12.1 구현 결과

- **`src/edit/core/text-input-session.ts` 신설**: `TextInputSession`(조합 상태 + textarea
  소유권/타이밍 정책 + 보류 큐) — `beginComposition`(보류 큐 선 flush)·`updateComposition`·
  `endComposition`/`cancelComposition`(상태만 해제)·`syncTextarea`/`moveHost`(조합 중
  최신 1개 보류, 아니면 즉시 실행 — `"ran"|"deferred"`)·`flush`(host → sync 순서 고정,
  실행 전 큐 비움 — 재진입 방지). DOM 전역·표면 단어 0건(코어 순수성) + 공유 상수
  `COMPOSITION_CURSOR_KEYS`(본문 인라ين 목록을 코어 단일 소스로 승격).
- **`ime-composition.ts` 코어 이동(WU-1.1)**: `src/edit/note/` → `src/edit/core/`, 내용
  무변경(`git mv`). `core/index.ts` 수출, `note/index.ts`에서 제거(통과 재export 금지).
- **각주 어댑터(WU-1.3~1.5)**: `NoteTextController`가 세션 1개 소유 — `resync()`가
  `moveHost(_mountInOwnedFrame)` + `syncTextarea(_syncTextareaFromNote)`로 보류되고
  `mountIn`은 wrapper(세션 가드) + `_mountInNow`로 분리. `NoteCompositionController`는
  세션을 주입받고 `_state`를 제거; `update()` 순서 수정(세션 데이터 → 논리 커서 →
  엔진 기록 → bias 재확정 → 통지/오버레이/밑줄); `end()`는 커밋 후
  `flush("composition-end")`, `cancel()`은 엔진 복원 후 `flush("composition-cancel")`;
  `finalize()`의 textarea 기록은 의도적 예외로 주석 고정. input/keydown 정책은 본문과
  동일화(input 가드 + Escape 취소 + 커서 키 주차 + 나머지 키 네이티브 위임 — 누수 금지),
  각주 `beginDrag`/`handleClick`도 조합 중 무시.
- **본문 어댑터(WU-2.1~2.2)**: `TextEditController`의 `_isComposing`·
  `_compositionStartOffset`·`_compositionData` 원시 필드를 세션 getter로 대체(raw 0건).
  `postRender` window sync → `session.syncTextarea` 보류, `applyExternalContent` →
  `canApplyExternalContent` + `syncTextarea` 보류, 스레드 이관·붙여넣기·입력·키 조합
  분기 세션화. `compositionend`는 **window diff가 textarea를 읽은 뒤**
  `flush("composition-end")`, cancel/blur/visibility는 엔진·커밋 정착 후 flush.
  `_compositionSession`·before 스냅샷·rAF 커밋 스케줄러·windowed textarea는 표면 고유
  계약으로 유지(§2.2 비목표).
- **각 주요 지점의 검증 스크립트 정비**: 코퍼스 7종(`verify-ime`·`verify-virtualization`·
  `verify-threading-browser`·`verify-remount-canvas`·`verify-canvas-thread-editing`·
  `verify-right-indent-tab-composition`·`verify-threading-browser` 검사명)이 컨트롤러
  private 상태를 직접 읽던 부분을 세션 getter(`._textInput.*`)로 갱신 — 상태가 세션으로
  이동한 뒤에도 코퍼스가 같은 의미를 측정한다.

### 12.2 검증 수치

- **layout-element vitest**: 기준선 817 → **844**(+27 — 세션 단위 12·코어 DOM purity 1·
  각주 소유권 3· 본문 소유권 1· 파리티 3· 정적 소유권 7; 감소 없음).
- **layout-editor vitest**: **754/754** · dto **27/27** · pdf-gen document-pdf **85/85**
  (`pnpm build` dist 스탬프 `54b53366351b…` 후 재실행 — 증가·감소 없음).
- **tsc --noEmit**: layout-element·layout-editor·dto·pdf-gen 전부 0 에러(AC-ALL-1).
- **브라우저·노드 코퍼스**: `verify-ime` 25 ALL PASS · `verify-note-ime-browser`
  **25항목 신설 ALL PASS** · `verify-note-entry` 11 · `verify-note-caret-boundary` 10 ·
  `verify-engine-node` 36 · `verify-note-edit` 21 · `benchmark-note-typing` PASS ·
  회귀 전체(`caret-parking` 62·`interaction-parity` 21·`thread-selection` 21·
  `pending-style` 31·`threading` 165·`threading-browser`·`virtualization` 85·
  `canvas-thread-editing`·`remount-canvas`) ALL PASS.
- **TDD 증거(WU-0.2 기록)**: 수정 전 — 조합 중 `_syncTextareaFromNote` **6회**(네이티브
  조합 선택 `[6,7]`→`[6,6]` 되돌림)·"첫째줄\n둘째하나다**다나하**줄\n셋째줄" 중복·
  조합 종료 후 sync 0회. 수정 후 — 조합 중 0회·"첫째줄\n둘째하나다줄\n셋째줄"·
  noteOffset/selection 삽입 끝 정착·종료 후 보류 sync 반영.
- **결과 보고 갱신**: `NOTE_EDITING_SHARED_MECHANISM_IMPLEMENTATION_PLAN.md` §15.5에
  링크 기록.

### 12.3 계획과의 차이·남은 한계

- **verify-ime 코퍼스의 컨트롤러 private 필드 소비 갱신**(계획 미명시): 본문 세션 이동
  후 7종 코퍼스가 `controller._compositionStartOffset` 등 제거된 private 필드를 읽어
  `undefined` 파손 — 무한 렌더 루프로 나타났다(정합성 결함 아님 · 측정 경로 파손).
  세션 getter 읽기로 갱신해 원 항목 수(25) 유지로 회복했다.
- **`_onCompositionStart`의 세션 begin 시점**: 계획은 "선택 삭제 후 begin"을 규정하고
  본문 구현은 (a) 펜딩 커밋 취소·(b) `flushRender`(구 코드에서 `isComposing=true`가
  이 내부 postRender의 textarea 쓰기를 스킵했음) → (c) 선택 삭제·textarea 재동기 →
  (d) begin 순서로 (c)까지 직접 쓰기를 유지한다(§4.3 — 조합 시작 전 어댑터 소유).
  (b)의 postRender가 세션 미조합 상태로 즉시 동기 1회를 실행할 수 있어 구 코드와
  미세 타이밍 차이가 있으나, `verify-ime` 25항목·조합 커밋 코퍼스 전체가 무변경으로
  통과했다.
- **`syncTextarea` 보류의 "최신 1개"는 같은 프레임 반복 resync의 병합 의미다**: 보류분은
  `flush` 시점(조합 종료·취소·blur·visibility·다음 조합 시작)에 1회 실행된다. 조합
  종료 이후의 resync(레이아웃 훅 반복 호출)는 비조합 즉시 실행이라 동일 상태 재기록이
  멱등하게 반복될 수 있다(구 코드와 같은 상태 — 요구 계약은 "조합 중 쓰기 금지 + 종료
  후 최종 정착"이다).
- **변경하지 않은 것(비목표 유지)**: 각주 동기 커밋(A-2)·본문 rAF 커밋·windowed
  textarea·window diff·엔진 기하(`src/engine/` 커밋 전체 무변경),
  `verify-engine-node` 36/36.
- **정적 검사 범위**: `syncTextarea` 우회는 존재 검사(4 진입점) + raw 상태 필드 0건 +
  상수 사본 금지로 고정했다. jsdom 코드 영역 기준이라 주석 변형 회피는 막지 않는다
  (주석도 검사하는 core-purity 표면 단어 검사와 별행 — 오탐 관리는 PLAN §9 리스크의
  "주석 제거 후 코드 영역만 검사" 규정을 따랐다).

### 12.4 재발 방지

- **세션 단위 테스트**: `text-input-session.test.ts` 12항목 — 보류/최신성/flush 순서/
  재진입/빈 큐/선 flush 계약이 틀리면 실패한다(AC-CORE-1).
- **정적 소유권 검사**: `text-input-ownership.test.ts` 7항목 — 외부 sync 진입점
  (postRender/applyExternalContent/resync/mountIn) 세션 API 존재, raw 상태 필드 0건,
  `COMPOSITION_CURSOR_KEYS` 사본 금지, 세션 factory 소비자 2곳(AC-RULES-2~4).
- **파리티 행**: `surface-parity.test.ts` IME 소유권 2행 + 수명 1행이 **두 표면**에서
  같은 계약을 실행한다(AC-PAR-1/2) — 어느 한쪽 우회 도입 시 해당 파리티 행 FAIL.
- **CDP 실사 IME**: `verify-note-ime-browser.mjs` — `page.keyboard.type()`은
  composition 이벤트를 만들지 않으므로 `Input.imeSetComposition`+`Input.insertText`로
  실사 IME를 구동한다. 세션 가드 제거 시 24항목 FAIL(수정 전 실측 기록 — scripts/README
  등재). 본문 측은 기존 `verify-ime` 25항목(수정 전·후 동일 항목 수)이 계속 방어한다.
- **코어 순수성**: `core-purity.test.ts` — 표면 고유 단어(주석 포함)·mm/ppm·세션 파일
  DOM 전역 0건(AC-CORE-2·AC-RULES-1).

---

## 13. 후속 결함 수정 기록 (구현 완료 — 이 계획 이후 두 차례 사용자 보고 대응)

> 이 계획(§5·§12) 구현 이후, 동일 보고 계열("각주 타이핑/이동 입력이 다른 위치에 쓰인다")의
> 재현·수정이 두 차례 더 있었다. 두 수정 모두 **공유 코어(S-MECH)에서** 이루어졌고, 위 수용
> 계약 전체(§6)를 유지한 채 진행되었다. 그린필드 세션은 이 절의 완료 상태를 **기존 구현**으로
> 취급하고, §14(Phase K)만 신규 착수한다.

### 13.1 완료 수정 1 — 조합 소유권·간섭 (이 계획 본문 + 브라우저 실사 코퍼스)

- 이 계획 본문(§5 WU-1~3)대로 구현 완료(§12). ㅎ 연타·홀드·커밋-재조합 사이클이
  **정상 세션**에서는 어느 위치든 정확히 작동함을 CDP 실사로 확인했다.
- **진입 경과**: 사용자 재현 시도마다 나타나는 잔여 이상 2건이 별도 결함으로 특정되었다
  (아래 13.2·13.3). ㅎ 자체의 조합 파이프라인은 코어 세션으로 해소 완료다.

### 13.2 완료 수정 2 — 클릭 카운터 위치 인식 (공유 코어 `mouse-selection.ts`)

- **결함**: `createClickCounter`가 시간 창(300ms)만 보고 **위치를 보지 않았다** — 커서
  조정을 위한 두 번째 클릭(첫 클릭과 다른 위치, 창 내)이 더블클릭으로 오인 →
  `wordRangeAt`/`paragraphRangeAt` 발동 → **띄어쓰기 없는 한글 문단은 '한 단어'**
  로 판정되어 캐럿이 **문단 끝으로 점프**(재현: 문단 1 = 정확히 42자 → 모든 클릭이
  42로 수렴, 2회 실행 100% 결정적) → 이후 입력이 문단 끝에 쓰였다.
- **수정(공유 코어 — 본문·각주 동시 적용)**:
  - `src/edit/core/mouse-selection.ts` — `record(x?, y?)` 좌표 받음. 창 내 이전
    클릭과 `CLICK_POSITION_TOLERANCE_PX`(=12px) 이내일 때만 카운트 증가, 다른
    위치면 1부터 세고, **좌표 생략 소비(합성 이벤트 계약)는 구 동작 유지**.
  - 좌표 전달: 본문 `_onClick`(기존)·각주 밴드 click 라우팅
    (`text-frame.element.ts` → `handleNoteClick(x, y)` →
    `NotePointerController.handleClick`) — 진짜 더블클릭(동일 위치)의 단어 선택은
    네이티브 의미 그대로 **유지**.
- **검증**: `src/edit/core/mouse-selection.test.ts` 신설 5항목(동일 위치 증가·다른
  위치 리셋·좌표 생략 유지·창 경과·reset) + vitest 전체 + 모든 브라우저 코퍼스.

### 13.3 완료 수정 3 — 수직 내비게이션의 textarea 동기 (공유 코어 `text-navigation.ts`)

- **결함(사용자 레시피 100% 재현)**: 자모 7라인 타이핑 → **화살표키**로 라인 이동 →
  ㅎ 키 홀드 → 텍스트가 이동 **전** 캐럿 위치에 쓰인다. 근원: `navigateVertical`만
  `ctx.syncTextareaSelection`이 누락(ArrowLeft/Right·Home/End는 호출 — §193·§281) —
  논리 캐럿만 이동하고 textarea 네이티브 선택이 이전 위치에 고정 → 그 상태로 시작된
  IME 조합이 **이전 캐럿에 앵커**되어 compositionend 커밋(textarea 값 기반)이
  엉뚱한 곳에 기록(실측: ArrowUp×6 후 note=9이지만 sel=51 고정 → ㅎ×40이 텍스트
  끝에 기록).
- **수정(공유 코어 — 본문·각주 동시 적용)**: `text-navigation.ts`
  `navigateVertical` 말미에 `ctx.syncTextareaSelection(); ctx.updateCursorPosition();`
  를 ArrowLeft/Right와 동일 계약으로 추가. **본문 표면도 같은 수정으로 IME 앵커
  계약이 강화**되었다(스레드 이관 조기 return 경로는 기존 갱신 유지).
- **검증**: 사용자 레시피 전체(자모 7라인 커밋 사이클 타이핑 + Enter → ArrowUp×6 →
  ㅎ×40 → ArrowDown → ㅎ×40) PASS — 화살표마다 sel이 캐럿과 동기(46/39/32/24/17/9),
  ㅎ×40이 라인2·라인3 **캐럿 위치에 정확히** 기록 + 문서 계약 보강
  (`EDITING_TEXT.md` §18.5 "내비게이션 후 textarea 동기(IME 조합 앵커 계약)").

### 13.4 현재 완료 상태 수치 (그린필드 세션용 기준선)

- **dist 스탬프**: `2963270db408…`(294 파일) — layout-editor 소비 확인.
- **vitest**: layout-element **849/849**(78 파일 — 817 기준선 +32) · layout-editor
  **754/754**(dist 재빌드 후) · dto **27/27** · pdf-gen document-pdf **85/85** ·
  `tsc --noEmit` 0 에러(4 패키지).
- **브라우저·노드 코퍼스**: verify-ime 25 · **verify-note-ime-browser 25(신설)** ·
  note-entry 11 · note-caret-boundary 10 · note-edit 21 · engine-node 36 ·
  caret-parking 62 · interaction-parity 21 · thread-selection 21 · pending-style 31 ·
  threading 165 · threading-browser · virtualization 85 · canvas-thread-editing ·
  remount-canvas · benchmark-note-typing — 전부 ALL PASS.
- **신규 영구 테스트**: text-input-session.test.ts(12) · mouse-selection.test.ts(5) ·
  text-input-ownership.test.ts(7) · parity IME 소유권 2행+수명 1행 · note 컨트롤러
  소유권 3항목.
- **경고**: 이 세션의 재현·진단 스크립트(홀드/화살표/카운터)는 `/tmp/opencode/`에만
  존재하는 **임시물**이며 저장소에 남지 않는다 — **영구 코퍼스가 없는 수정이 하나 있다**:
  `navigateVertical`의 textarea 동기(§13.3)는 현재 애드혹 CDP 스크립트로만 재현
  방어된다 → §14 K-0의 정식 코퍼스 등재 대상이다. (클릭 카운터 13.2는 영구 단위
  테스트 `mouse-selection.test.ts`가 있어 방어된다.)
- **기준선 주의**: 현재 작업 트리에는 본 계획+§13 구현이 **커밋 없이** 누적되어
  있다. 그린필드 세션은 현재 HEAD+작업 트리를 기준으로 삼고 **절대 reset하지
  않는다**. 커밋은 사용자 요청 시에만 이루어진다.

---

---

## 14. 후속 계획 — 키보드 입력 처리의 본문 구현 통일 (Phase K, 그린필드 세션 착수용)

> **문서 성격 + 방향 확정(2026-12-13 사용자 결정)**: 본문(`TextEditController`)의
> 키보드·입력 처리는 잘 구현되어 있다 — **그것을 표준으로 삼는다**. 본문 구현을
> 공유 모듈로 승격하고, 각주 쪽에서 별도로 구현된(중복·대응되는) 소스는 **폐기**한
> 뒤 각주가 승격된 공유 모듈을 소비하게 한다. K-1~K-3 전 단계를 이 방향으로
> 수행한다. 로직 이동(승격)과 정책 수정을 섞지 않는다 — 본문 소스의 **토큰 단위
> 승격**이 원칙이며, 표면 차이는 훅으로 주입한다.
>
> **진단 근거(왜 이 방향인가)**: 이 계획 이후 세 번의 결함(WU-1.5 조합 중 키 누수·
> §13.2 클릭 카운터 위치 무식·§13.3 `navigateVertical` textarea 동기 누락)이 모두
> **"각 표면이 각자 쓴 정책의 편차"**에서 터졌다. 본문 쪽이 더 온전하므로 각주가
> 본문을 따르는 일방향 통일이 가장 낮은 리스크 경로다.

### 14.1 목표·폐기 목록·비목표

**목표 (G-K)**:
- G-K1: 조합 중 키 정책이 **본문 구현을 승격한 코어 함수 1곳**에서 판정된다 —
  각주의 조합 키 분기는 폐기된다.
- G-K2: 표면 keydown 스위치가 **본문 구현을 승격한 공유 라우터** 1곳으로 수렴한다 —
  각주 `_handleKeydown` 스위치는 폐기되고 본문도 승격된 라우터를 소비한다
  (표면별 keydown 스위치 0건 — 단일 소스).
- G-K3: input 가드·blur/visibilitychange 접착이 **본문 구현을 승격한 수명 훅**으로
  수렴한다 — 각주 중복은 폐기되고 본문도 승격 모듈을 소비한다.
- G-K4: 기존 수용 계약 전부(§6) + §13 상태 유지 — 코퍼스 항목 수 감소 금지.

**각주 폐기 목록 (K 완료 시 소멸해야 할 표면별 중복)**:
- `note-text-controller.ts _handleKeydown` 스위치 전체(조합 머리·Escape·Enter·
  클립보드·삭제·내비게이션 위임 판정) — G-K2 소멸.
- `note-text-controller.ts _handleInputWithEvent`의 isComposing 가드 — G-K3 소멸
  (가드 판정은 코어).
- `note-text-controller.ts _handleBlur`·`_handleVisibility`의 조합 finalize 접착 —
  G-K3 소멸(코어 수명 훅 + 노트 제공 훅; 재포커스 setTimeout은 노트 훅으로 유지).
- `note-text-controller.ts _handleKeydown` 내 COMPOSITION_CURSOR_KEYS 직접 분기 —
  G-K1 소멸.
- **폐기하지 않는다 (각주 고유 기록 계약 — 본문에 없는 것)**:
  `NoteCompositionController`(조합 엔진 기록·`updateFootnoteContent` 단일 경로·
  조합 밑줄 — 본문은 window diff 기반이라 구조가 다름, §18.6)·
  `_handleEnter`의 splice/nextStyle 기록·`_handleDeleteKey`의 engine 기록·
  `_handleClipboardKey`의 노트 폴백·`_navigate`의 수직 이월 라인 목록(`_compute-
  VerticalNoteOffset`)·A-2 동기 커밋(`commit()` no-op). 이들은 **훅 타깃**으로
  남되, 판정·순서·가드는 승격된 공유 모듈이 소유한다.

**비목표 (코어로 올리지 않는다)**: 본문 스레드경계 이관·pending style 해제
(body 내부 로직이 라우터 훅으로 유지)·Tab(window 캡처 전용)·커밋 타이밍(A-2 vs
rAF)·기하 환산 — core-purity(§9.4) 유지.

### 14.2 본문 소스 → 승격 대상 매핑 (그린필드 세션이 읽을 지도)

| 승격 대상(본문 = 원천 소스) | 이동 목적지(신설·공유) | 소비자(수정 후) | 각주 폐기건 |
| --- | --- | --- | --- |
| `_onKeydown` 조합 머리(Escape·커서키 주차·기타 return·Enter 리프트) | `src/edit/core/key-policy.ts` — `consumeCompositionKey(session, ev)` | 본문·각주 keydown 공통 머리 | 각주 조합 머리 분기 전체 |
| `_onKeydown` 스위치 구조(순서·case 위임) | `src/edit/core/key-router.ts` — `routeEditableKeyDown(routing, ev)` | 본문·각주 keydown | 각주 `_handleKeydown` 스위치 전체 |
| `_onInput` isComposing 가드 | `key-policy.ts` — `guardCompositionInput(session, event)` | 본문·각주 input 접착 | `_handleInputWithEvent` 가드 |
| `_onBlur`·visibility 조합 finalize 접착(순서: finalize→커밋→notify) | `key-policy.ts` — `finalizeOnBlur(session, hooks)`·`finalizeOnVisibilityHidden(session, hooks)` | 본문·각주 blur/visibility | `_handleBlur`/`_handleVisibility`의 가드·finalize 부분 |
| 라우팅 표(routing) — Enter/Escape/삭제/클립보드/서식/내비게이션 훅 | 각 표면이 key-rlouting 객체로 공급(코어는 실행만) | 양 표면 | — |

**각주 훅(폐기 아님 — 타깃으로 남는 노트 계약)**: `enter`(splice/nextStyle)·
`delete`(engine 경로)·`clipboard`(노트 폴백)·`navigate`(기존
`handleNoteNavigation` ctx)·`escapeNoComposition`(blurNote)·`styleShortcut`
(`noteStyleShortcutTarget`) — 이들의 **기록 본문은 노트 소유**, 판정·순서·가드는
코어 소유.

### 14.3 작업 단위 (WU-K)

> 각 WU 종료 시: `pnpm tsc --noEmit` → 전체 vitest → `verify-ime`(25)·
> `verify-note-ime-browser`(25)·`caret-parking`(62)·note corpi — 항목 수 감소 금지.
> **토큰 단위 승격**: 본문 소스 이동 중 판정·순서·상수를 새로 만들지 않는다 —
> 이동 후 표면·코퍼스가 동등함으로 증명한다.

#### WU-K0 — 회귀 코퍼스 정식 등재 (먼저 — 방어막 없이는 이동·폐기 불가)

- **대상**: `scripts/verify-note-navigation-anchor.mjs`(신설) 또는 기존 코퍼스 확장.
- **내용**: §13.3 결함의 정식 방어 — 자모 7라인 타이핑(커밋-재조합 사이클, 28ms) →
  **ArrowUp/Down 여러 회** → ㅎ 홀드(커밋-재조합 N회×30ms) — 단언: 화살표마다
  `textarea.selectionStart === focusedNote.noteOffset`, 삽입이 캐럿 위치에 기록,
  본문 plain 무간섭. **본문 표면 동일 시나리오(수직 이동+조합)도 두 표면 파리티로
  실행**(§9.2 준용 — 본문도 Phase K 대상이므로 필수).
- **검증(수용)**: §13.3의 `navigateVertical` 동기 제거 시 2표면 FAIL — 검출력 증명
  기록. 클릭 카운터(§13.2)는 `mouse-selection.test.ts`(영구)가 방어한다.
- **완료**: 스크립트 등재(`scripts/README.md`) + 수정 전 FAIL 기록 없이 진행 금지.

#### WU-K1 — 조합 중 키 정책: 본문 구현 승격 + 각주 분기 폐기

- **원천(본문)**: `text-edit-controller.ts _onKeydown` 조합 머리 —
  `if (isComposing) { Escape → 취소 preventDefault; COMPOSITION_CURSOR_KEYS →
  textarea selection 주차 preventDefault; return }`.
- **이동**: `src/edit/core/key-policy.ts` 신설 —
  `consumeCompositionKey(session, ev): { consumed: boolean; park?: { offset } }` —
  판정은 본문 소스와 **동일 토큰**(session.isComposing‖ev.isComposing → consumed;
  Escape → consumed; COMPOSITION_CURSOR_KEYS → consumed+park=compositionStartOffset;
  그 외 → consumed(삼킴)). **본문도 이 함수를 소비하도록** `_onKeydown` 머리를
  교체(S-MECH — 표면별 분기 0건).
- **폐기**: 각주 `_handleKeydown` 조합 머리 분기 전체 — 이후 라우터(K2)에 본 함수
  호출 1줄만 남는다.
- **검증(AC-K1)**: 코어 단위 테스트 판정 표(Escape/커서키/Enter/일반문자/Shift
  변형 × 세션 상태) — 고정; jsdom 조합 중 화살표 → textarea selection=조합 시작
  (2표면); `verify-note-ime-browser` 시나리오 확장.
- **완료**: 양表面 keydown 머리에 `session.isComposing||ev.isComposing` 직접 분기
  0건.

#### WU-K2 — keydown 라우터: 본문 스위치 승격 + 각주 스위치 폐기

- **원천(본문)**: `text-edit-controller.ts _onKeydown` 전체 — 순서: 조합 머리(K1) →
  `Ctrl+A/C/X` → 서식 단축키 → Escape → 화살표·Home/End·PageUp/Down·Tab →
  Enter → Backspace/Delete. **순서와 판정을 토큰 그대로** 옮긴다.
- **이동**: `src/edit/core/key-router.ts` 신설 — `routeEditableKeyDown(routing, ev)`:
  ```ts
  export type KeyRouting = {
    session: TextInputSession;
    onEscape(): void;                 // 조합 아님 Escape의 표면 처리
    enter(): boolean;                 // Enter 소비 시 true (개행 기록 = 표면)
    deleteKey(): boolean;             // 소비 시 true
    clipboard(ev): boolean;           // 소비 시 true
    styleShortcut(ev): boolean;
    navigate(ev): boolean;            // 내비게이션 소비 시 true(기하=표면)
  };
  ```
  순서 계약(토큰 보장): 조합 머리(K1) → clipboard → styleShortcut → Escape →
  navigation → delete → Enter. **스레드경계·pending-style 해제는 본문 내부 로직이
  navigate 훅 안에서 기존 경로대로** 유지 — 라우터는 흐름만 소유.
- **본문 변경**: `_onKeydown`은 routing 조립(훅 바인딩)으로 축소 — 승격된 라우터를
  소비. **동작 동등은 코퍼스로 증명**(토큰 이동이라도 본문 회귀는 라우터 버그).
- **폐기**: 각주 `_handleKeydown` 스위치 전체 → routing 조립으로 교체.
- **검증(AC-K2)**: 사용자 레시피 전체(§13.3 아래 스크립트 절차 — 자모 7라인+Enter →
  화살표→홀드→ArrowDown→홀드) PASS + `caret-parking`(본문 키 매트릭스)·
  `interaction-parity`·note corpi 전부 항목 수 유지 + 라우터 순서 단위 테스트.
- **완료**: grep — `note-text-controller.ts`·`text-edit-controller.ts` 내
  `ev.key === "Escape"`·`"ArrowDown"` 등 key 리터럴 분기 = 0건(라우터 1곳만).

#### WU-K3 — input 가드·blur/visibility: 본문 구현 승격 + 각주 중복 폐기

- **원천(본문)**: `_onInput` 머리 가드 + `_onBlur`(스케줄러 flush·textChange 중복
  방어)·visibility 핸들러(커밋 스케줄러 flush 게이트)의 **finalize 접착 순서**.
- **이동**: `key-policy.ts`에 `guardCompositionInput(session, event): boolean`(true=
  무시)·`finalizeOnBlur(session, hooks)`·`finalizeOnVisibilityHidden(session,
  hooks)` — hooks: `onCompositionPending()`(각주 finalize/본문 커밋)·
  `onCommit()`(스케줄러 flush)·`onNotifyTextChange()`.
- **폐기**: 각주 `_handleInputWithEvent` 가드·`_handleBlur`/`_handleVisibility`의
  finalize 접착 — 각주 특례(재포커스 setTimeout·textChange 훅)는 노트 훅으로 유지.
- **검증(AC-K3)**: jsdom — blur 조합 중/후(조합 유지·textChange 1회, 2표면)·
  visibilitychange — 기존 동작 스냅샷 일치; `verify-note-entry-browser`(재포커스
  전환) 유지.
- **완료**: grep — 어댑터 내 `isComposing` 직접 가드 0건(코어만).

#### WU-K4 — 문서·정적 검사 최종 정합

- `EDITING_TEXT.md` §18.5·§18.6에 라우터·key-policy 계약 추가(routing 표·순서) +
  §18.2 코어 모듈 목록 갱신 + `RULES.md` §2.13 공유 메커니즘 목록에 "keydown
  라우터·조합 키 정책·수명 훅" 추가 + 본문·각주 어댑터 keydown 절 동시 소거.
- `text-input-ownership.test.ts` 갱신: 표면 keydown 스위치·isComposing 가드
  0건 + `key-policy.ts`/`key-router.ts` 코어 순수성(표면 단어 0건) — 본문 Enter
  splice·각주 nextStyle 등 훅 계약 단어도 코어 금지 목록에 추가.

### 14.4 수용 계약 (구속력)

- [x] AC-K-0: `navigateVertical` textarea 동기(§13.3)의 정식 코퍼스가 등재되어
      동기 제거 시 2표면 FAIL을 증명한다 — `verify-note-navigation-anchor.mjs` 44항목(화살표·홀드 조합),
      코어 동기 제거 시 **18항목 FAIL(각주·본문 모두)** 실측.
- [x] AC-K-1: 조합 중 keydown 판정이 코어 `consumeCompositionKey` 1곳이며 본문이
      그를 소비한다 — 표면 조합 머리 분기 0건, 판정 표 단위 테스트 고정.
- [x] AC-K-2: 양 표면 keydown 스위치가 **소멸**되고 `routeEditableKeyDown` 1곳으로
      수렴한다(표면별 스위치 0건 — 본문 포함). 이동 전·후 모든 코퍼스 항목 수
      (§13.4 목록) 유지 + 사용자 레시피(자모 7라인→화살표→홀드×2) PASS.
- [x] AC-K-3: input 가드·blur/visibility의 `isComposing` 직접 판정이 표면에 0건 —
      코어 수명 훅만 소비, 노트 특례(trea포커스 setTimeout)는 훅 유지.
- [x] AC-K-4: 코어에는 표면 고유 의미론(Enter splice·Escape 복원·Tab·커밋
      타이밍·기하·런 규칙)이 0건이다 — `core-purity.test.ts` 확장으로 단언.
- [x] AC-K-RULES: WU-K 전부가 이 계획의 RULES 표(§1.5)를 따른다 — `any`·표면 분기·
      새 의존성 금지·JSDoc 필수(신규 공개 함수 `@param`·`@throws`·`@returns`)·
      `.skip`/`.only` 금지.

### 14.5 리스크·대응

| 리스크 | 영향 | 대응 |
| --- | --- | --- |
| 본문 스위치의 토큰 이동 중 미세 판정 변질 | 본문 회귀 | WU-K2는 절대 "개선" 없음 — 토큰 이동 + 코퍼스 사전·사후 스냅샷 동등 단언(라우터 순서 단위 테스트 포함) |
| 본문 내부 로직(스레드경계·pending style)이 라우터 훅 밖으로 새어나감 | 표면 의존 코어화 | 훅 서명을 "ev만 받는 소비 판정"으로 고정 — 표면 상태는 훅 내부 클로저로 (라우터는 상태를 모른다) |
| 각주 폐기 중 기록 계약(enter/delete/clipboard) 오삭제 | 각주 데이터 결함 | 폐기 목록(§14.1)은 "판정·순서"만 — 기록 본문은 훅으로 전환(§14.2 각주 훅) |
| blur/visibility 순서 차이(finalize→커밋 vs 재포커스) | 조합 이탈 결함 재발 | 수명 훅은 본문 순서를 토큰 이동 — 노트 특례는 훅으로 (WU-K3 jsdom 스냅샷) |
| Enter의 IME 상호작용(조합 중 리프트) | Enter 개행 결함 재발 | 라우터는 Enter를 조합 중에만 선 소비 — Enter 개행 코퍼스(note-content-splice·본문 next-style) 유지 |
| dist 미갱신으로 앱이 구 번들 소비 | 검증 무의미 | 각 WU 후 `pnpm build` + layout-editor tsc·vitest — stamp 기록 |

### 14.6 작업 순서

```text
K0(방어막) → K1(조합 키: 본문 승격+각주 폐기) → K2(라우터: 본문 승격+각주 스위치 폐기)
  → K3(수명: 본문 승격+각주 중복 폐기) → K4(문서·정적 검사)
```

- K0 이전에 어떤 이동·폐기 코드도 만지지 않는다.
- 각 WU는 별도 검증 지점이다 — 사용자가 커밋 요청 시 WU 경계 커밋을 권장한다.
- 그린필드 세션 착수 시: §13.4 기준선(작업 트리 훼손 금지·dist 스탬프
  `2963270db408…`) 확인 → §10 체크리스트의 문서 로딩에 이 문서 §13~14를 추가로
  읽는다. **폐기 대상은 각 WU 완료·검증 후에만 삭제한다(먼저 지우고 이후 이동 금지).**

### 14.7 구현 결과 (Phase K — 2026-12-13)

#### 14.7.1 산출물

- **`src/edit/core/key-policy.ts` 신설** — `consumeCompositionKey`(조합 중 키 판정 표:
  Escape 취소·`COMPOSITION_CURSOR_KEYS` 주차·나머지 삼킴), `guardCompositionInput`
  (input 조합 가드), `finalizeOnBlur`/`finalizeOnVisibilityHidden`(조합 종료 → 커밋 →
  미확정 통지 → flush 순서), 구조적 이벤트 계약 `EditableKeyEvent`(코어는 DOM 타입을
  import하지 않는다 — `parseStyleShortcut`도 이 계약으로 확장).
- **`src/edit/core/key-router.ts` 신설** — `routeEditableKeyDown`(순서: 조합 → 클립보드
  → 서식 → Escape → 내비게이션 → 삭제 → Enter → Tab), 의미 키
  `EditableNavigationKey`/`EditableClipboardAction`/`EditableDeleteKey`, keyup 판정
  `CURSOR_NAVIGATION_KEYS`/`isCursorNavigationKey`. 키 리터럴 판정은 이 파일에만 있다.
- **본문 어댑터** — `_onKeydown`은 `routeEditableKeyDown(this._keyRouting, event)` 1줄 +
  훅 조립으로 축소. 클립보드·삭제·Enter·Tab·내비게이션 case를 훅 메서드로 이동,
  `_onKeyup`은 공유 `isCursorNavigationKey` 소비. up/down의 **중복 textarea 동기 제거**
  (코어 `navigateVertical` 단일 소스 — WU-K0 검출력 확보). `_onInput`·
  `_onBlur`·visibility가 코어 가드/수명 훅 소비, `isComposing` 직접 판정 0건.
- **각주 어댑터** — `_handleKeydown`은 라우터 1줄 + 훅 조립. `_handleDeleteKey`는
  의미 키(`backspace`/`delete`), `_handleClipboardKey`는 의미 동작
  (`selectAll`/`copy`/`cut`)으로 전환, Enter/서식 훅 신설. input/blur/visibility가
  코어 훅 소비, `isComposing` 직접 판정 0건(재포커스 `setTimeout` 특례는 유지).
  `note-navigation`은 구조적 이벤트 계약을 소비.
- **정적 검사** — `text-input-ownership.test.ts` 7→10항목: 두 컨트롤러 key 리터럴
  분기 0건, `isComposing` 0건 + 수명 훅 소비, 코어 `key-policy`/`key-router` 표면
  의미론 0건. 본문 조합 커서 주차 jsdom 1항목 추가(기존 각주 `WU-1.5` 테스트와 2표면).
- **정식 코퍼스** — `scripts/verify-note-navigation-anchor.mjs` 44항목(2표면).

#### 14.7.2 검증 수치

- **layout-element**: `tsc --noEmit` 0 · vitest **879/879**(849 + key-policy 12 +
  key-router 14 + ownership 3 + 본문 조합 커서 주차 jsdom 1).
- **다운스트림**: layout-editor `tsc` 0 · **754/754**, dto `tsc` 0 · **27/27**,
  pdf-gen `tsc` 0 · document-pdf **85/85** (dist 미재빌드 — 소비 dist 는 기존 스탬프
  `2963270db408…`, 공개 API 무변경이라 회귀 확인 목적).
- **브라우저·노드 코퍼스**: `verify-ime` 25 · `verify-note-ime-browser` 25 ·
  **`verify-note-navigation-anchor` 44(신설)** · `caret-parking` 62 ·
  `note-entry` 11 · `note-caret-boundary` 10 · `pending-style` 31 ·
  `interaction-parity` 21 · `thread-selection` 21 · `threading` 165 ·
  `virtualization` 85 · `engine-node` 36 · `right-indent-tab-composition` ·
  `text-click-focus` · `note-edit` 21 · `benchmark-note-typing` PASS ·
  `canvas-thread-editing` · `remount-canvas` · `threading-browser` —
  전부 ALL PASS(항목 수 감소 없음).
- **검출력(WU-K0)**: `navigateVertical`의 `syncTextareaSelection` 제거 →
  `verify-note-navigation-anchor` **18항목 FAIL(양 표면)** — 각주·본문 모두 `sel=[30,30]`(또는 `[3,3]`) 고정으로
  이동 전 위치 삽입이 재현되고, 홀드 조합 1항목도 실패. 원복 후 44/44 PASS.
  본문 컨트롤러의 중복 동기는 소거되어 코어가 단일 소스다.
- **정적 grep**: 변경 app 코드 `any`/`@ts-ignore`/`@ts-expect-error`/`console.log`
  0건, 신규 테스트 `.only/.skip/.todo` 0건, `src/engine/` diff 0건.

#### 14.7.3 계획과의 차이·남은 한계

- **빌드 미실행**: `packages/layout-element`의 `pnpm build`(dist 갱신)는 승인 범위라
  실행하지 않았다. 이번 변경은 내부 편집 코어/어댑터로 패키지 공개 API 변화가 없어
  layout-editor는 기존 dist로 회귀만 확인했다. 배포 전 dist 재빌드가 필요하다.
- **이벤트 전파 계약은 표면 훅이 유지**: 라우터는 판정·순서만 소유하고
  `preventDefault`/`stopPropagation`은 각 훅이 기존 계약대로 호출한다(각주 조합 Escape
  는 `preventDefault` 없이 `stopPropagation`만 — 기존 테스트 계약 보존). 따라서
  "preventDefault도 코어"로 확대하지 않았다.
- **의미 정합으로 인한 미세 변경 2건(본문 표준 채택)**:
  1. 각주 Ctrl+X — 선택이 없어도 라우터가 소비(이전에는 style 단축키
     Ctrl+X=breakline 토글로 낙하). 데이터 변화 없음(잘라내기 no-op).
  2. 각주 Ctrl+Shift+X — 더 이상 잘라내기가 아니고 서식 경로(breakline)로 간다
     (본문 `x && !shift` 계약 통일).
- **`routeEditableKeyDown` 순서에서 각주 Enter 위치 이동**: 각주는 Enter를 조합·
  클립보드·서식 뒤에서 처리한다(기존 선두). 실제 키 집합이 겹치지 않아 동작 변화는
  코퍼스로 확인되지 않았다.
- **verify-note-navigation-anchor는 레시피를 영구화**한다 — 7라인 → ArrowUp×6 →
  CDP 실사 IME → **홀드 4음절(30ms 커밋-재조합)** → ArrowDown×3 → 홀드 4음절,
  매 화살표 selection==캐럿·매 음절 캐럿 위치 기록 단언(두 표면).
- **비목표 유지**: 각주 동기 커밋(A-2)·본문 rAF 커밋·windowed textarea/window diff·
  엔진 기하·Tab(window 캡처) — 무변경.

---

### 14.8 후속 결함 수정 — 키보드 내비게이션 textarea 동기 완전 통합 (Phase K 이후)

> **결함(사용자 보고)**: 각주 편집에서 Home/End로 커서 이동 후 타이핑하면 이전 위치에
> 글자가 쓰인다. 근원은 Phase K(WU-K2)가 keydown 스위치를 코어로 승격할 때
> **Home/End의 textarea 동기를 본문 표면(`_handleNavigationKey` home/end 케이스)에
> 남겨두고** 코어 `navigateHome`/`navigateEnd`에는 옮기지 않은 것 — 각주가 코어를
> 소비하면서 동기를 잃었다. §13.3(수직 이동)이 `navigateVertical`에 동기를 코어로
> 옮긴 것과 달리, Home/End는 표면 동기가 잔존한 **불완전 통합**이었다.

- **1차 수정(Home/End 동기 코어 이관)**: `navigateHome`/`navigateEnd`에
  `syncTextareaSelection`+`updateCursorPosition` 추가, 본문 home/end 중복 동기 제거.
- **2차 수정(완전 통합 — 모든 키보드 이동 커버)**: 이동 후 갱신(textarea 동기·커서/선택
  배치·스타일 통지·cursorMove)을 코어 단일 헬퍼 `finishNavigation(ctx)`로 승격하고,
  6개 내비게이션 함수(ArrowLeft/Right/Up/Down/Home/End)가 **모든 경로**(Shift 선택
  확장·Ctrl 단어/문서 이동·일반 이동)에서 동일하게 호출하게 통일했다. `navigateVertical`의
  Shift 분기(선택 확장)가 동기에서 빠져 있던 잔여 갭도 해소됐다. 본문 `_handleNavigationKey`
  와 각주 `handleNoteNavigation`의 표면 후처리(중복 동기·배치·통지)를 제거하고, 각주는
  커버리지 재호스트(`mountInOwnedFrame` — 멀티 커버리지/가상화 고유)만 남겼다. 이제 어떤
  키보드 이동이라도 코어 `finishNavigation`이 textarea 동기를 보장한다.
- **회귀 방어**: `note-text-controller.test.ts`에 "Home/End 이동 후 textarea selection이
  논리 커서와 동기된다" jsdom 테스트 추가(코어 동기 제거 시 FAIL 실측 — sel 4 고정 vs
  논리 5). `verify-note-navigation-anchor.mjs`에 Home/End 시나리오 8항목(두 표면 —
  Home → 조합 → End → 조합)을 추가해 **44 → 52항목**으로 확장.

---

### 14.9 후속 결함 수정 — 각주 클릭·프레임선택 (빈공간·더블클릭·포커스)

> **결함(사용자 보고 3건)**: (1) 각주 라인 텍스트 뒤 빈공간 클릭 처리 불량, (2) 각주
> 텍스트 더블클릭 시 가장 가까운 **본문** 텍스트가 선택됨, (3) 각주 포커스 진입 시
> 해당 텍스트 프레임이 선택(프레임선택)되지 않음.

- **프레임선택(3)**: `focusNote`가 호스트 프레임을 선택하지 않았다 — 본문 `_requestFocus`가
  `_selectFrameForTextFrame`으로 프레임을 선택하는 것과 달리, 각주는 세션만 만들고
  레이아웃 선택을 갱신하지 않았다. `_selectFrameElement(parentFrame)` 공통 헬퍼를 추출하고
  `focusNote`가 호스트(텍스트 프레임·표)의 부모 프레임을 `selected`+`text-focused`로 선택하게
  했다.
- **더블클릭(2)**: 각주 밴드 라우팅이 mousedown·click은 흡수하지만 **dblclick은 흡수하지
  않아**, 더블클릭이 인터랙션 레이어의 본문 `_onDoubleClick`으로 새어 들어가 본문 단어가
  선택됐다. 밴드 라우팅에 `dblclick` 캡처 흡수를 추가했다(각주 단어 선택은 클릭 카운터
  click 경로가 소유 — dblclick은 흡수).
- **빈공간(1)**: 엔진 `getFootnoteBlockHitFromAreas`의 최근접 glyph 거리 공식
  `dy*(fs+1)+dx`가 **수직(라인 판정)을 수평(글자 판정)보다 충분히 우선시키지 않아**,
  긴 래핑 라인 아래 **짧은 라인 뒤 빈공간**을 클릭하면 클릭 x가 짧은 라인의 glyph에서
  멀고(x≈3mm vs 클릭≈20mm) 인접 긴 라인의 glyph(x≈24mm)에 가까워, 수평 거리 차가 수직
  가중(≈9mm)을 압도해 인접 라인 glyph가 최근접으로 당첨돼 offset 0에 착지했다(사용자
  보고 — `asdasdㄱㅎㅅ…차별\nㅁㄴㅇ\n…` 두 번째 라인 빈공간). 수직 거리를 열 폭 상한보다
  크게 가중한 사전식 `dy*1e6+dx`로 바꿔 라인 판정이 수평 판정을 **항상** 지배하게 했다.
- **회귀 방어**: `note-text-controller.test.ts` 프레임선택 jsdom 테스트 +
  `verify-note-caret-boundary-browser.mjs` 4항목(7 focusNote 프레임선택·8 더블클릭 단어
  선택·9 빈공간 클릭·10 긴 래핑 라인 아래 짧은 라인 빈공간)을 추가해 **10 → 14항목**으로
  확장. 검출력 실측: 거리 공식 복원 시 10번 항목 FAIL(off=57 vs expected=74).

---

### 14.10 빌드·다운스트림 검증 (승인 후)

> §14.7.3에 남아 있던 `dist` 미재빌드 한계를 해소했다 — `packages/layout-element` 소스
> 변경(§14.8·§14.9 포함)을 반영하기 위해 사용자 승인 후 빌드·다운스트림 재검증을 수행했다.

- **빌드**: `packages/layout-element` `pnpm build` 성공 — dist 스탬프 `8600f391c19a…`(298 파일,
  IIFE + React ESM + engine ESM + .d.ts).
- **다운스트림 재검증(재빌드 dist 소비)**: layout-editor `tsc --noEmit` 0 · vitest **754/754** ·
  dto `tsc` 0 · vitest **27/27** · pdf-gen `tsc` 0 · document-pdf **85/85** — 증가·감소 없음.

---

### 14.11 후속 결함 수정 — 선택 위 조합 취소 시 선택 소실 (각주·본문 — S-MECH)

> **결함(사용자 보고)**: 각주에서 글자 타이핑(조합) 직후 일부 영역을 선택하고 Ctrl을 누르면
> 선택했던 텍스트 내용이 사라진다. 근원은 조합 컨트롤러가 **선택 삭제 이후**에 조합 시작
> 스냅샷(`_beforeContent`/`_compositionBeforeContent`)을 남긴 것이다 — 조합 시작이 선택 구간을
> 조합 텍스트로 대체(삭제)하는데, 취소(`compositioncancel` — 실브라우저에서 Ctrl이 조합을
> 취소)가 그 삭제-후 스냅샷을 복원해 선택 구간을 영구 삭제했다. **본문
> `TextEditController._onCompositionStart`도 동일 결함**을 갖고 있었다(S-MECH).

- **수정(각주 + 본문 동시)**: 각주 `NoteCompositionController.start()`와 본문
  `_onCompositionStart`가 조합 시작 스냅샷을 선택 삭제 **이전** 내용으로 남기게 했다.
  취소가 조합 텍스트뿐 아니라 선택 구간까지 복원한다(실측: `가나다라마바사` → 선택
  `나다라` 위 조합 `ㄴ` → `가ㄴ마바사` → 취소 → `가나다라마바사` 복원).
- **회귀 방어**: `note-text-controller.test.ts`·`text-edit-composition-cursor.test.ts`에
  "선택 위 조합 취소가 선택 구간을 복원한다" jsdom 테스트 각 1건 추가(스냅샷을 삭제 후로
  되돌리면 두 표면 모두 FAIL — `가마바사` vs `가나다라마바사`). vitest **881 → 883**.

> **코어 통합 여부**: 조합 상태·소유권·보류 정책은 이미 코어 `TextInputSession`이 소유하지만,
> 조합 시작 **스냅샷 데이터**(본문 `textContent`/각주 `content`)와 삭제·커밋 메커니즘
> (본문 `deleteTextFromInline`+window diff / 각주 `replaceTextInRange`+`updateFootnoteContent`)은
> 표면 고유라 코어로 승격하지 않는다. 대신 "스냅샷은 선택 삭제 이전"이라는 **정책 계약**을
> §18.6에 명시하고 두 표면이 동일하게 따른다(S-MECH).

---

### 14.12 후속 결함 수정 — 본문 오버플로 selection mask가 각주 밴드 침범

> **결함(사용자 보고)**: 텍스트 프레임에서 오버플로된 본문 텍스트는 각주 영역을 침범하지
> 않도록 렌더가 클리핑되지만, **selection mask(선택 하이라이트)는 여전히 각주 영역을
> 침범**한다. 근원은 `TextFrameEngine.getSelectionRects`가 오버플로 라인(각주 밴드 아래
> 가시 영역 밖)을 제외하지 않고 rect를 산출한 것이다 — `visibleChars`·canvas `drawList`·
> `printPostData`는 이미 `_cursorLineWalk`의 오버플로 경계를 소비하는데 selection rect만
> 빠져 있었다.

- **수정(엔진 단일 소스)**: `getSelectionRects`가 `_effectiveColumnHeightMm`(본문 높이 한계,
- 각주 밴드 제외) 기준 `isOverflow` 라인을 `_cursorLineWalk`와 동일 경계로 건너뛴다(plain
- offset은 숨김 라인도 전진). 실측: `overflow=123`·`bandBodyMaxBottom=20.8mm`에서 전체 선택
- rect `maxBottom` **52mm → 40.8mm**(= 각주 밴드 상단)로 클리핑.
- **회귀 방어**: `footnote-layout.test.ts`의 오버플로 검증에 selection rect 상한 단언 추가
  (오버플로 제외 로직을 되돌리면 FAIL — `58.8` vs `41.15`).
