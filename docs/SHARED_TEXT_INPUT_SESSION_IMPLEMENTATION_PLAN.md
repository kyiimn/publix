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

- [ ] AC-CORE-1: `TextInputSession` 단위 테스트가 다음을 전부 단언한다:
      조합 중 `syncTextarea`/`moveHost`가 task를 실행하지 않고 `"deferred"`를 반환,
      종료/취소 후 `flush`가 host 1회 → sync 1회 실행, 최신 task만 실행, 빈 큐 no-op,
      `beginComposition`이 남은 큐를 flush.
- [ ] AC-CORE-2: 코어 세션 파일에 DOM 전역(`document`/`window`/`HTMLElement`/
      `HTMLTextAreaElement`)이 0건, 표면 고유 단어가 0건(`core-purity.test.ts`).

### 6.2 각주 IME

- [ ] AC-NOTE-1: `verify-note-ime-browser.mjs`의 2번째 줄 중간·줄 끝·1번째 줄 끝
      시나리오에서 `하나다`가 **중복 없이** 기록되고 `\n` 개수가 불변이다.
- [ ] AC-NOTE-2: 조합 중 `_syncTextareaFromNote` 호출 수 0, 조합 종료 후 보류 sync 1회.
- [ ] AC-NOTE-3: 조합 종료 후 `focusedNote.noteOffset`이 조합 끝이고 textarea
      selection이 같은 오프셋이다.
- [ ] AC-NOTE-4: 좁은 폭 재래핑 시나리오에서도 `\n` 개수 불변, 캐럿 행이 조합 끝을 따른다.
- [ ] AC-NOTE-5: 기존 각주 조합 테스트(확정·취소·중간 갱신·밑줄)가 전부 통과한다.

### 6.3 본문 회귀

- [ ] AC-BODY-1: `verify-ime.mjs` 25항목 ALL PASS (항목 수 감소 금지).
- [ ] AC-BODY-2: `verify-caret-parking`, `verify-interaction-parity`,
      `verify-text-click-focus`, `verify-pending-style`, `verify-thread-selection-browser`,
      `verify-threading`, `verify-engine-node`가 기준선 항목 수로 ALL PASS.
- [ ] AC-BODY-3: 본문 조합 중 `postRender`/`applyExternalContent`가 textarea를 쓰지
      않고, 종료 후 1회 반영한다(jsdom 스파이 테스트).

### 6.4 파리티·정적 검사

- [ ] AC-PAR-1: `surface-parity.test.ts`의 IME 소유권 행이 **두 표면 모두** 통과한다.
- [ ] AC-PAR-2: 수명(host 이동 보류) 행이 두 표면 모두 통과한다.
- [ ] AC-STATIC-1: §5 WU-3.2의 정적 검사가 통과한다.

### 6.5 전체

- [ ] AC-ALL-1: `pnpm tsc --noEmit` 0 에러(4개 패키지).
- [ ] AC-ALL-2: layout-element vitest 기준선 817 이상(감소 금지), layout-editor 754 이상,
      dto 27, pdf-gen 85.
- [ ] AC-ALL-3: `benchmark-note-typing.mjs` PASS(문서 규모 독립성 유지).
- [ ] AC-ALL-4: `pnpm build` 후 layout-editor 테스트 통과(빌드 승인 필요).
- [ ] AC-DOC-1: §5 WU-3.3의 문서가 코드와 일치한다.

### 6.6 RULES.md 준수 (구속력)

- [ ] AC-RULES-1: 코어 세션에 표면 고유 단어·mm/ppm·DOM 전역이 0건이다
      (`core-purity.test.ts` + DOM 전역 검사).
- [ ] AC-RULES-2: Phase 2 후 본문·각주 컨트롤러에 raw `_isComposing`·
      `_compositionStartOffset`·`_compositionData` 필드가 0개다(세션 getter만 사용).
- [ ] AC-RULES-3: 외부 sync 진입점(`postRender`·`applyExternalContent`·`resync`·
      `mountIn`)이 세션 API를 호출하며, 소유자 경로 외 direct textarea write가 없다
      (정적 존재 검사 + 런타임 스파이).
- [ ] AC-RULES-4: 조합 상태 머신·보류 정책의 **구현**이 중복되지 않는다. 세션은
      컨트롤러당 1개 인스턴스이고 `createTextInputSession` 소비자가 정확히 2곳
      (본문·각주)이다. 신규 스케줄러·상태 머신 사본은 0개다.
- [ ] AC-RULES-5: 변경한 app 코드에 `any`·`@ts-ignore`·`@ts-expect-error`·
      `console.log`가 0건이고, 신규 공개 함수/클래스/타입에 JSDoc
      (`@param`·`@throws`·`@returns`)가 있다.
- [ ] AC-RULES-6: 새 패키지 의존성을 추가하지 않았다.
- [ ] AC-RULES-7: `src/engine/` 변경이 없고 `verify-engine-node.mjs`가 36/36이다.
- [ ] AC-RULES-8: 코어·양쪽 어댑터·스펙이 같은 변경에서 일치한다(§5 WU-3.3).
- [ ] AC-RULES-9: 빌드·커밋은 승인 범위에서만 수행했다.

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

### 12.1 구현 결과

- (예: `TextInputSession` 파일·API·소비자 2곳·flush 순서)
- (예: 각주 `resync`/`mountIn`/조합 순서 변경)
- (예: 본문 상태 필드→세션 치환 범위)

### 12.2 검증 수치

- (예: layout-element vitest 파일/테스트 수, layout-editor, dto, pdf-gen)
- (예: `verify-ime` 25, `verify-note-ime-browser` 항목 수, 기존 브라우저 코퍼스)
- (예: `benchmark-note-typing` PASS, dist 빌드 스탬프)

### 12.3 계획과의 차이·남은 한계

- (예: 본문 `_compositionSession`·before 스냅샷은 어댑터에 남김 — 세션으로 올리지 않은 이유)
- (예: 정적 소유권 검사의 오탐/미검 범위)
- (예: 커밋 타이밍은 통합하지 않음 — A-2 계약 유지)

### 12.4 재발 방지

- (예: 코어 세션 단위 테스트·파리티 행·브라우저 CDP 스크립트·정적 검사)
