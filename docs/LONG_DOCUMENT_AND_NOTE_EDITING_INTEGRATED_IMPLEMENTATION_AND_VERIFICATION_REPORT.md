# 장문 문서·각주 편집 기능 통합 구현 계획 및 완료·검증 보고서

> **문서 성격:** 구현 계획 + 완료/검증 보고 통합본  
> **통합 작성일:** 2026-12-12 (Asia/Seoul) · Part X(D10) 추가 2026-12-13  
> **원본 문서:** 10개 — 2026-12-07부터 2026-12-13까지 순차 작성·개정  
> **구현 순서:** Part I → Part II → … → Part IX → Part X (아래 §0.2의 원본 문서 순서)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`, `apps/cts/layout`  
> **용도:** 구현 이력 보존, 완료/검증 보고, 독립 검증 에이전트의 재검증 기준점 제공

| 항목 | 값 |
|---|---|
| 호스트 저장소 | `publix` |
| 호스트 구현 시작 커밋 | `aac70616ff11ef77e2d6ee2b3c3fdf69eafd2013` — 2026-12-07 — `docs: add implementation plan for long document features` |
| layout-element 구현 시작 커밋 | `e3c26b5a815517a00cff98a23718566e1ea29e37` — 2026-12-08 — `feat(layout-element): implement long document features (cross-references, TOC, index, footnotes/endnotes)` |
| 통합 문서 작성 시 호스트 HEAD | `e76cd529` — 2026-12-12 — `chore(layout-element): advance submodule to footnote overflow clipping fix` |
| 통합 문서 작성 시 layout-element HEAD | `8503d90982117859f978485966238c5080eab0a2` — 2026-12-12 — `fix(engine): clip overflowing body text at the footnote-aware body height in canvas and print` |
| 소스 대조 업데이트 | 2026-12-12 — 설계 문서(Part IX, `fd4ad95`) 전후의 후속 버그 수정 `48775d6`, `ced60de`, `c274ebf`, `8503d90`, 호스트 `9cbddaa4`, `7127ce1e`, 구분자 계약 `4498e48`을 현재 소스와 대조해 §0.9에 계약 변경·해소 항목을 기록 |
| 구현 상태 | 사용자 확인 기준: 10개 문서의 구현은 순서대로 완료되었고 중간 검증이 수행되었다. 원문에 기록된 검증 결과는 해당 Part에 그대로 보존한다. 원문에 별도 검증 보고가 없는 단계는 §0.5에 **원문 검증 보고 없음**으로 표시하며, 이 문서는 그 사실을 숨기지 않고 재검증 대상으로 남긴다. 설계 문서 이후의 후속 수정과 설계상 한계 해소는 §0.9에 현행 기준으로 추가했다. |

**문서 지도**

| 구간 | 내용 |
|---|---|
| §0 | 통합 개요·원본 순서·저장소 기준점·원문 보존 원칙·상태 매트릭스·공통 불변식·표준 검증·중복 통합 대장·**소스 대조 업데이트** |
| Part I~X | 원본 문서 10개를 구현 순서대로 배치한 계획·완료·검증 기록 |
| Appendix A~E | 원문 무결성, 재검증 체크리스트, 알려진 한계·후속 과제, 사용 시 주의, 검증 전문 에이전트 독립 감사·보완 이력 |

> 이하 **D1~D10**는 §0.2 표의 원본 문서 순번을 가리킨다. 예: D1 = `LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`, D9 = `NOTE_EDITING_PARITY_ROADMAP.md`, D10 = `SHARED_TEXT_INPUT_SESSION_IMPLEMENTATION_PLAN.md`.

---

## 0. 통합 문서 개요

### 0.1 목적과 읽는 순서

이 문서는 다음 두 용도를 동시에 만족한다.

1. **구현 계획서:** 각 기능의 목표, 데이터 모델, 파일, 알고리즘, 금지 사항, 수용 계약을 원문 그대로 보존한다.
2. **완료/검증 보고서:** 구현 순서, 구현 커밋, 원문에 기록된 검증 결과, 한계 해소 기록, 재검증 기준점을 한 곳에 모은다.

독립 검증 에이전트는 다음 순서로 읽는다.

1. §0.5 상태 매트릭스에서 검증 대상 Part와 원문 검증 기록 유무를 확인한다.
2. 해당 Part의 **현행 기준** 절과 수용 계약(각 문서의 `검증`·`완료 체크리스트` 절)을 확인한다.
3. §0.7과 Appendix B의 표준 명령으로 현재 HEAD를 재검증한다.
4. 원문에 기록된 과거 검증 결과와 현재 HEAD의 결과가 다르면, **현재 HEAD의 결과를 현행 판정으로 삼고 차이를 보고**한다.

이 문서는 과거 기록을 현재 사실로 덮어쓰지 않는다. 원문이 특정 커밋/기준선에서 작성된 계획·검증 기록이라면 그 시점을 명시하고, 후속 문서가 동일 주제를 개정한 경우에만 후속 문서를 **현행 기준**으로 표시한다.

### 0.2 원본 문서 목록과 구현 순서

| 순서 | 원본 문서 | 작성/개정 | 성격 | 통합 위치 | 현행 기준 |
|---|---|---|---|---|---|
| 1 | `docs/LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md` | 2026-12-07 | 4대 장문 기능(TOC·각주/미주·색인·상호 참조) 기반 구현 계획 | Part I | 기반 계획 — 유지 |
| 2 | `docs/LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md` | 2026-12-08 | 장문 op의 에이전트 보상 역연산 구현 계획 | Part II | 현행 |
| 3 | `docs/FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md` | 2026-12-08 | 각주 다이얼로그 런 보존 편집 계획 | Part III | WU-A·WU-B 현행. WU-C는 Part V §3.1로 대체 |
| 4 | `docs/FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md` | 2026-12-08 | 각주 인컨텍스트 편집 1차 계획 | Part IV | 엔진 WU-A·WU-B 현행. WU-C·WU-D는 1차 이력. WU-E·WU-F는 Part V §3.2·§3.3로 대체 |
| 5 | `docs/NOTE_EDITING_COMPLETION_IMPLEMENTATION_PLAN.md` | 2026-12-08 (검증 기록 2026-12-09) | 미주 다이얼로그·분할 각주 커버리지·서식 적용 완성 계획 + 1~7차 검증 기록 | Part V | 현행 — 검증 기준점 §6.3 |
| 6 | `docs/TABLE_STORY_FOOTNOTE_REFLOW_IMPLEMENTATION_PLAN.md` | 2026-12-08, rev 2 2026-12-09 | 표 스토리 조각 프레임 각주 스트림 리플로우 계획 | Part VI | 현행 — rev 2 |
| 7 | `docs/NOTE_NUMBERING_AND_ENDNOTE_CONTENT_SYNC_DEFECT_FIX_IMPLEMENTATION_PLAN.md` | 2026-12-10 | 각주/미주 번호 매김 소스 정합 + 미주 본문 동기화 결함 수정 계획 | Part VII | 현행 — 결함 A/B 단일 기준 |
| 8 | `docs/NOTE_EDITING_SHARED_MECHANISM_IMPLEMENTATION_PLAN.md` | 2026-12-10 이후 (최종 개정 2026-12-12) | 각주 편집을 일반 텍스트 프레임과 같은 메커니즘으로 전환하는 설계 + 결과 보고 | Part VIII | 엔진/공유 코어/검증 기록 현행. §15.2의 표면 전략은 Part IX로 대체 |
| 9 | `packages/layout-element/docs/NOTE_EDITING_PARITY_ROADMAP.md` | 2026-12-11~12 | 각주 편집 표면의 남은 계약 차이·잔여 증상 해소 로드맵 | Part IX | 현행 — WU-1~WU-5. 표면 이벤트 처리 통일의 실행은 Part X §14(Phase K) |
| 10 | `docs/SHARED_TEXT_INPUT_SESSION_IMPLEMENTATION_PLAN.md` | 2026-12-13 | 본문·각주 IME/textarea 소유권 공통화(`TextInputSession`) 구현 계획 + 결과 보고 + 후속 결함 수정·Phase K(키보드 입력 처리 본문 구현 승격) | Part X | 최종 현행 |

### 0.3 저장소 기준점과 구현 커밋

| 구분 | 커밋 | 날짜 | 메시지 | 의미 |
|---|---|---|---|---|
| 호스트 구현 시작 | `aac70616ff11ef77e2d6ee2b3c3fdf69eafd2013` | 2026-12-07 | `docs: add implementation plan for long document features` | Part I 계획 문서 추가 = 사용자 제공 구현 시작점 |
| layout-element 구현 시작 | `e3c26b5a815517a00cff98a23718566e1ea29e37` | 2026-12-08 | `feat(layout-element): implement long document features (cross-references, TOC, index, footnotes/endnotes)` | 엔진 측 4대 기능 구현 시작점 |
| 통합 작성 시 호스트 HEAD | `e76cd529` | 2026-12-12 | `chore(layout-element): advance submodule to footnote overflow clipping fix` | 통합 문서 작성 시점의 호스트 상태 |
| 통합 작성 시 layout-element HEAD | `8503d90982117859f978485966238c5080eab0a2` | 2026-12-12 | `fix(engine): clip overflowing body text at the footnote-aware body height in canvas and print` | 통합 문서 작성 시점의 엔진 상태 |

> 원문이 기준으로 삼는 과거 기준선(예: Part VIII의 layout-element `2879d7b`, 호스트 `92cd525d`)은 해당 Part에 원문 그대로 보존한다. 현재 HEAD와 다를 수 있으므로, 재검증은 현재 HEAD에서 수행하고 차이를 별도로 보고한다.

### 0.4 원문 보존·중복 통합 원칙

1. **원문 보존:** 각 Part의 본문은 원본 문서의 문장·표·코드 블록을 그대로 옮긴다. 원문의 파일 경로·테스트 이름·커밋 해시·수치는 임의로 수정하지 않는다.
2. **후속 기준:** 동일 주제를 후속 문서가 개정한 경우, 후속 문서를 **현행 기준**으로 표시하고 이전 절은 **이력**으로 남긴다.
3. **명시적 대체:** Part III §5(WU-C), Part IV §3.5(WU-E)·§3.6(WU-F)는 후속 문서에서 구체화·완료되었으므로 원문 본문을 생략하고 해당 위치에 후속 절 포인터를 둔다. (Part III/IV의 나머지 절은 원문 유지)
4. **추가 메모:** 원문에 없던 문장은 `통합 메모`, `현행성 주의`, `검증 상태`, `현행 소스 정정` 블록과 §0.9 소스 대조 업데이트에만 추가한다. 원문 문장을 새 문장으로 바꾸지 않는다.
5. **제목 계층:** 원문의 제목·절 번호를 그대로 보존하므로, 각 Part 안에 원문의 `#` 제목이 다시 나타난다. Part 제목은 `##`이며, 원문 제목 계층은 원문 문서 단위로 읽는다.
6. **상대 링크:** 원문의 상대 링크는 원문 위치 기준이다. 통합 문서에서도 경로를 그대로 보존하며, 독자는 저장소 루트를 기준으로 읽는다.

### 0.5 기능별 구현·검증 상태 매트릭스

> 아래 구현 커밋은 통합 작성 시점의 `git log`에서 확인된 대표 커밋이다. 전체 이력은 저장소의 `git log`를 따른다. "원문 검증 보고 없음"은 구현이 없다는 뜻이 아니라, **해당 원문 문서에 독립 검증 보고 절이 없다**는 뜻이다.

| Part | 기능/원문 | 확인된 구현 근거(대표 커밋) | 원문 검증 기록 | 현행 판정·재검증 포인트 |
|---|---|---|---|---|
| I | 장문 4대 기능 기반 (D1) | 호스트 `79adeede`; 서브모듈 `971c952`; 문서 `025cf2e`; 하드닝 `0de07dbf`, `0bca508f`, `8e8872e0`, `913cf039` | D1 §6 완료 체크리스트. 별도 통합 검증 보고 없음 | 구현·하드닝 커밋 확인. 현재 HEAD에서 §6의 엔진 순수성·tsc·테스트·byte-identity 재실행 필요 |
| II | 에이전트 보상 역연산 (D2) | 호스트 `e11f7de9`, `f4e45d94`; 서브모듈 `ebb0ce0` | D2 §5.5·§6. 별도 통합 검증 보고 없음 | `inverseOps` 재제출, DESTRUCTIVE_OPS 승인, 카운트 53→62 재검증 |
| III | 다이얼로그 런 보존 (D3 WU-A·B) | 서브모듈 `f744787`; 호스트 `8f5594a2` | D3 §3.1·§4.1·§7. 별도 통합 검증 보고 없음 | 런 원본 참조 보존, 무변경 `null`, 문단 스플라이스, 원자 토큰 경계 재검증 |
| IV | 인컨텍스트 1차 (D4 WU-A~D) | 서브모듈 `12957b0`, `7409d76`, `8f34d71`, `a102a80`, `1dc6be3` | D4 §4·§6. 후속 D5 §6에서 검증 기록 | 1차 구현. `sourceOffset`·히트/커서·세션 수명 계약 재검증. WU-C/D 내부는 Part VIII/IX에서 대체 |
| V | 각주/미주 편집 완성 + 검증 (D5) | 서브모듈 `43260ac`, `82c6600`, `b5a3714`, `97c6188`; 호스트 `cc48c520`, `9faa2283` | **D5 §6.1~§6.3** — 1차~7차 재검증, 한계 해소, UX·정렬·미주 마커 기록 | **검증 기록 있음.** 현행 기준점은 §6.3. 현재 HEAD에서 678/733/21항목/`check-dist-stamp` 재확인 |
| VI | 표 스토리 각주 리플로우 (D6 rev 2) | 서브모듈 `95f5b01`; 호스트 `a77cfc4d` | D6 §10·WU-F7, NF6(a)/(c) 해소 기록. 별도 통합 검증 보고 없음 | 프레임 스트림·조각 carry·standalone 셀 밴드 회귀·pdf-gen 패리티 재검증 |
| VII | 번호 매김·미주 동기화 결함 (D7) | 서브모듈 `2879d7b`, `738d96d`, `4498e48`; 호스트 `89e07f08`, `62171a2e`, `db07c292`, `49a4e887` | D7 §4·§6. 별도 통합 검증 보고 없음 | 결함 A/B 재현 회귀(`note-area-numbering-element-path.test.ts`, `endnote-sync-typing.test.ts` 신규 2케이스) 재검증 |
| VIII | 공유 편집 메커니즘 전환 + 결과 (D8) | 서브모듈 `85166f2`, `eb34b03`, `3a84d4c`, `405ddf1`, `bbeb3ac`, `3d00e06`, `e70eeb2`; 호스트 `7b4f4a9e`, `46981dd0` | **D8 §15.4 V1~V11** + 기록된 테스트 수치(771/753/94 등) | **검증 기록 있음.** 단 §15.2의 표면 전략은 Part IX로 대체. 엔진 기록 API·공유 코어·인쇄 동일성 재검증 |
| IX | 각주 편집 표면 패리티 로드맵 (D9) | 서브모듈 `48775d6`, `ced60de`, `fd4ad95`, `c274ebf`, `8503d90`; 호스트 `9cbddaa4`, `7127ce1e`, `7531b731`, `e76cd529` | 원문에 별도 완료/검증 보고 없음. §8·§10 수용 조건. **§0.9 소스 대조**에서 WU-1~WU-5 구현 확인 + 후속 수정·계약 변경 기록 | **최종 구현, 재검증 필요.** WU-1~WU-5 구현 확인. 후속 0.9.6(문서 undo)·0.9.7(hanging indent 호스트 토글) 전용 테스트(`layout-editor-note-undo.integration.test.tsx`, `long-doc-ui.test.tsx`) 보완 완료(Appendix E.2·E.4) |
| 후속 공통 | 각주·미주·목차 구분자 (`NORMAL_TAB_CHAR`) | 서브모듈 `4498e48` | §0.9.10 | `\t`(`RIGHT_INDENT_TAB_CHAR`) 기본값 제거, `NORMAL_TAB_CHAR`(U+E000) 기본값. `note.type`/`toc.type`/`toc-engine`/`endnote-sync`/역연산 기본값 재검증 |
| X | 공유 텍스트 입력 세션 — IME/textarea 소유권 공통화 (D10) | 서브모듈 dist 스탬프 `54b53366351b…`(§12.2) → `2963270db408…`(§13.4) → `8600f391c19a…`(§14.10). 기본 구현은 작업 트리에 커밋 없이 누적(§13.4 기준선 주의) | **D10 §12·§13·§14.7·§14.10** — vitest 817→883, 브라우저·노드 코퍼스, dist 스탬프 기록 | **검증 기록 있음(원문 자체 결과 보고).** §14.7.3 빌드 미실행 → §14.10에서 해소. 실표면 재검증: `verify-note-navigation-anchor` 52항목·`verify-note-caret-boundary-browser` 14항목·`text-input-session.test.ts` 12항목 등 |

> **검증 기록 요약:** 원문에 독립 검증 기록이 있는 단계는 **Part V(1~7차 재검증)**, **Part VIII(V1~V11 수정 기록)**, **Part X(D10 §12·§13·§14.7·§14.10 결과 보고)**이다. 나머지 단계는 구현 커밋과 계획된 테스트가 확인되지만, 원문에 통합 검증 보고가 없다. Part IX 전후의 후속 수정(`48775d6`, `ced60de`, `c274ebf`, `8503d90`, `9cbddaa4`, `7127ce1e`)과 구분자 계약 변경(`4498e48`)은 커밋 메시지·테스트로 근거가 있으나 별도 통합 보고가 없다 — §0.9에 계약과 검증 위치를 정리했다. 새 검증 에이전트의 우선순위는 **Part X → Part IX(§0.9 포함) → Part VII → Part VI → Part II → Part I/III/IV → Part V/VIII 재확인** 순을 권장한다(최신·무보고·결함 민감도 기준).

### 0.6 공통 불변식과 공통 수칙 (통합)

다음은 여러 원문에 반복된 규칙을 한 곳에 모은 것이다. 각 Part의 `0. 구현 에이전트 필수 행동 수칙`은 당시 파트 고유의 수칙과 검증 명령을 원문대로 보존하며, 일반 원칙이 중복되는 경우 이 절을 현행 기준으로 본다.

#### 0.6.1 엔진 우선·단일 소스·출력 패리티

- 배치·기하·줄바꿈·히트·커서 좌표는 `packages/layout-element/src/engine/`(DOM-free)이 단일 소스다. DOM/Canvas/PDF-Gen은 엔진 산출을 소비만 한다. (D1 §0.1-5, D4 §0.2, D6 §0.2, D8 §1.1)
- 각주 본문의 진실은 `DocumentEngine`이다. 매니저·컨트롤러·호스트에 사본(드래프트)을 두지 않는다. (D8 §1.2)
- 화면·pdf-gen·전체 재조판은 같은 엔진 산출을 소비해야 한다. 각주 글리프 기하는 `buildFootnoteGlyphAreas`/`buildTableFootnoteGlyphAreas` 단일 소스다. (D8 §1.3·§9.7)
- 각주 본문 기록은 `DocumentEngine.updateFootnoteBody` 단일 경로, 커밋은 `updateFootnoteContent`/`updateEndnoteContent` 단일 경로를 사용한다. (D8 A-1/A-2, D5 §0.1)
- 각주 표시 오프셋은 `displayOffset = noteOffset + prefixLen` 단일 축을 지킨다. (D4 §2 G6, D5 §0.2)

#### 0.6.2 근사 구현·중복 구현·최소 수정 덮어쓰기 금지

- CSS 여백·정규식 치환·프레임 첫 페이지 번호 대체 등 실제 조판 수학을 생략한 근사 구현을 금지한다. (D1 §0.1-1)
- 구조적 한계를 임시 플래그·예외 분기·하드코딩으로 덮어쓰지 않는다. 책임이 맞지 않으면 기존 코드를 정직하게 리팩터링한다. (D1 §0.1-2)
- 기존 유틸리티(`run-map.ts`, `find-replace.ts`, `note-content-splice.ts`, `footnote-layout.ts`, `endnote-sync.ts`, `document-walker.ts`)를 재사용하고, 새 run 맵·새 각주 조판·새 미러를 작성하지 않는다. (D1 §0.1-3, D2 §0.3, D3 §0.1, D4 §0.1, D5 §0.1, D6 §0.3, D7 §0.3, D8 §1.2)
- 공유 메커니즘은 한쪽이 수정되면 양쪽(본문·각주)을 함께 수정·검증한다. (D8 §11.1 S-MECH)

#### 0.6.3 코드 규약

- TypeScript `strict: true`, `any` 전면 금지(`unknown` + 타입 가드), 명시적 반환 타입, `!` 최소화.
- `exactOptionalPropertyTypes`: 옵셔널 필드에 `undefined`를 직접 대입하지 않고 조건부 스프레드 `{ ...(v !== undefined && { key: v }) }`를 사용한다.
- `type-first`(인터페이스는 확장 시에만), `arrow-first`(호이스팅이 필요한 최상위 export 함수 제외), `createLogger('ContextName')` 사용(`console.log` 금지), 매직 넘버/문자열 상수화.
- 배럴(`index.ts`) 규약: 디렉터리 내 모듈은 `index.ts`로만 집계한다. 일반 파일에서 타 모듈 심볼을 `export { X } from '...'` 형태로 패스스루 재수출하지 않는다.
- UI 소유권: shadcn/ui 프리미티브는 `packages/ui`(`@publix/ui`)에만 추가하고, `SelectValue`는 `items` prop 또는 children 함수로 라벨을 표시한다.
- 단위·z-index: Q/H(`× 0.25 mm`), Em(`× fontSize`), U(`× fontSize / 32`), pt↔Q(`1.411`). z-index는 `0 ~ Z_INDEX_MAX_LAYOUT(90000)`이며 UI 밴드는 별도 상수 표를 따른다.

#### 0.6.4 Byte-identity와 `omit-when-*`

- 신규 필드가 비어 있거나 기본값이면 직렬화 키를 생략(`omit-when-empty`/`omit-when-undefined`)해 기존 CTS/DTP 문서의 JSON·렌더·PDF 출력이 **단 1바이트도 변하지 않게** 유지한다. (D1 §0.2, D6 §0.4, D7 §0.4)
- 각주/미주를 전혀 사용하지 않는 문서, standalone 표 프레임, 일반 스레드 텍스트 프레임의 산출은 변경 전과 동일해야 한다. (D6 §0.4, D7 §0.4)
- 전체-children 입력에 대한 `computeDocumentNoteNumbers` 출력은 1바이트도 변하지 않아야 한다. (D7 §0.4)

#### 0.6.5 Undo/Redo 원자성

- 모든 영속 데이터(각주/미주 본문·옵션, 목차 스타일·인스턴스, 색인 토픽·마커·옵션, 상호참조·형식·텍스트 앵커)는 React 로컬 상태가 아니라 `DocumentData` 내부에 저장한다. (D1 §0.3-1)
- 복합 작업(마커 삽입+레지스트리 추가, 마커 삭제+고아 정리, 목차/색인 생성·갱신, 전체 상호참조 갱신)은 **1회의 `EditManager` 커밋 = 1회의 Undo 스냅샷**으로 원자 실행한다. (D1 §0.3-1, D2 §0.1)
- 각주 본문 타이핑은 Part VIII A-2의 엔진 직접 기록 + `textChange` 디바운스 경로로 **입력 묶음당 1 Undo**를 만든다. 다이얼로그/구조 변경(삽입·삭제·변환·옵션)은 `_commitDocumentMutation` 1회 = 1 Undo다. 어느 경로든 호스트/컨트롤러가 `doc.footnotes`를 직접 조립하지 않는다. (D4 §0.3, D5 §0.3, D8 A-2)

#### 0.6.6 빌드·검증·커밋 권한

- `packages/layout-element/` 수정은 사용자 명시 승인이 필요하다. `pnpm build`(dist 재빌드)도 승인 후 실행한다. 승인 없으면 downstream(layout-editor/pdf-gen) 검증은 **미완료**로 보고한다. (D1 §0.2, D2 §0.5, D3 §0.5, D4 §0.5, D5 §0.5, D6 §0.5, D7 §0.7, D8 §13)
- 각 단계 종료 시 `pnpm tsc --noEmit` + 관련 `pnpm vitest run`을 실행해 0 에러를 확인한다. (D1 §6, D2 §0.5, D3 §0.5, D4 §0.5, D5 §0.5, D6 §0.5, D7 §0.7)
- `git commit`은 사용자 명시 요청 시에만 실행한다. Conventional Commits를 따른다. (D1 §0.2, D2 §0.6, D3 §0.5, D4 §0.5, D5 §0.5, D6 §0.6, D7 §0.6, D8 §13, D9 §10)

#### 0.6.7 각주 편집 세션·표면 수명

- 각주 세션 DOM 생성은 표면 진입에서 1회, 해체는 포커스 상실에서 1회다. 재배치 중간에 커버리지를 일시적으로 구할 수 없으면 **갱신 생략**(DOM 유지)으로 처리한다. (D8 A-3 ND-1)
- `EditManager.focusedNote`와 `FocusNoteState`가 포커스·커서·선택의 단일 소유자다. 표면 컨트롤러는 기하를 캐시/복제하지 않는다. (D4 §0.2, D5 §0.2, D8 §2)
- 각주 커밋은 `documentMutation` → 재렌더 → glyph 재산출 → 커서 재매핑의 재귀 커밋을 만들지 않는다(커밋당 재매핑 1회 + 이벤트 재진입 guard). (D4 §5, D5 §4)

#### 0.6.8 금지 목록(통합)

- `toc.generate`/`toc.update`/`index.generate`를 억지로 op-역연산화하지 않는다. (D2 §7)
- 역연산 배치 적용 시 새 스냅샷 push를 억제하거나 히스토리를 조작하지 않는다(D-17). 보상 배치도 정상 커밋(1 스냅샷)이다. (D2 §7)
- 편집 계층·DOM에서 mm 기하를 계산하지 않는다. (D8 §8.1)
- 각주 밴드를 실제 텍스트 프레임으로 승격하지 않는다(트리거 충족 전까지). (D8 §8.2)
- `collectTextFramesInReadingOrder`의 시그니처·정렬·반환 형태를 변경하지 않는다. `scanStandaloneEngines`의 arming 언어를 변경하지 않는다. (D7 §5)
- `_collectPagesData`/frame `_rawData()` children 배제 계약, `_resolveFootnotes`의 `this._data` 입력, `computeDocumentNoteNumbers` 시그니처를 변경하지 않는다. (D7 §5)
- 실패하는 테스트를 지우거나 건너뛰어 통과시키지 않는다. 타입 오류를 `any`·`@ts-ignore`로 숨기지 않는다. (D8 §13)

### 0.7 표준 검증 명령과 판정 기준

> 아래 명령은 원문에 등장한 검증 명령을 통합한 것이다. 실제 실행 위치·패키지 스크립트는 저장소의 `package.json`을 확인한다. `pnpm build`는 승인 후에만 실행한다.

```bash
# 1) layout-element — 엔진·편집 계층
cd packages/layout-element
pnpm tsc --noEmit
pnpm vitest run
npx tsx scripts/verify-engine-node.mjs
npx tsx scripts/verify-note-edit.mjs
npx tsx scripts/verify-note-entry-browser.mjs
npx tsx scripts/verify-note-caret-boundary-browser.mjs
node scripts/check-dist-stamp.mjs

# 2) dist 재빌드 — 사용자 승인 후에만
pnpm build

# 3) layout-editor — 호스트 계층 (dist 기준)
cd ../layout-editor
pnpm tsc --noEmit
pnpm vitest run

# 4) dto — op 스키마·tool catalog
cd ../dto
pnpm tsc --noEmit
pnpm vitest run

# 5) pdf-gen — 인쇄 패리티
cd ../../apps/pdf-gen
pnpm tsc --noEmit
pnpm vitest run
```

**판정 기준(원문 통합):**

- (a) 위 명령이 모두 0 에러/ALL PASS여야 한다.
- (b) 새 코드 경로는 **틀린 구현에서 실패하는 테스트**를 먼저 가져야 한다. "기존 테스트 통과"는 신규 코드의 증거가 아니다. (D4 §4, D5 §6.3, D8 §9)
- (c) 역반전 검출력: 결함 상태를 재주입했을 때 정확히 해당 테스트만 FAIL하고, 원복 후 PASS해야 한다. (D5 §6.1~§6.3)
- (d) 문서 단일 소스: `EDITING_EVENTS.md` note 절, `EDITING_TEXT.md` §18, `RULES.md` §2.13과 코드 계약이 일치해야 한다. (D5 §6.3, D8 §11.2)
- (e) 인쇄 동일성: 화면 엔진의 각주 인쇄 기하 ≡ 저장 데이터로 pdf-gen을 돌린 결과 ≡ 같은 데이터를 새 엔진에 전체 조판한 결과. mm `1e-9` 허용 오차, 문자열 완전 일치. (D8 §9.7)
- (f) byte-identity: 피처 미사용 문서의 JSON·렌더·PDF 산출이 변경 전과 1바이트도 다르지 않아야 한다. (D1 §6, D6 §0.4, D7 §0.4)

**원문 기록 시점의 기준선(참고, 현재 HEAD와 다를 수 있음):**

- D8 §15.4 기록: layout-element `771/771`, layout-editor `753/753`, pdf-gen `94/94`, `verify-engine-node` 36항목, `verify-note-edit` 21항목, `verify-note-entry-browser` 7항목, `verify-ime`, §9.6 벤치마크 PASS.
- D5 §6.3 기록: layout-element `678/678` 하한, layout-editor `733/733` 하한, `verify-note-edit` 21항목, `check-dist-stamp` OK. 이후 6차·7차 기록에서 각각 `680/737`, `681/738`로 증가했다(하한은 회귀 소실 감지용).
- D9 구현 커밋: `fd4ad95`, `8503d90` (서브모듈), `7531b731`, `e76cd529` (호스트). 원문에 별도 검증 수치는 없다.
- 후속 수정(§0.9): `verify-note-entry-browser` 11항목, `verify-note-caret-boundary-browser` 10항목. `find-replace-document.test.ts` 8번, `find-highlight-overlay.test.ts` 9번, `footnote-layout.test.ts` overflow·개행 슬롯 테스트. `7127ce1e`(문서 undo)·`9cbddaa4`(hanging indent UI)는 Appendix E.2·E.4에서 전용 테스트(`layout-editor-note-undo.integration.test.tsx`, `long-doc-ui.test.tsx`) 보완 완료.

### 0.8 중복 통합 대장

> 이 표는 어느 절이 어디로 통합·대체되었는지 보여준다. "원문 유지"는 중복이 아니라 시점별 이력으로 보존한 경우다.

| # | 중복/대체 주제 | 이전 위치 | 후속(현행) 위치 | 통합 처리 |
|---|---|---|---|---|
| 1 | 공통 구현 수칙(엔진 우선·단일 소스·근사/중복 금지·RULES·빌드/커밋 승인) | D1 §0, D2 §0, D3 §0, D4 §0, D5 §0, D6 §0, D7 §0, D8 §1·§13, D9 §10 | §0.6, 각 Part `0.` | 공통 항목은 §0.6에 통합 인덱스. 각 Part 고유 수칙·검증 명령은 원문 유지 |
| 2 | 미주 본문 편집 다이얼로그(WU-C) | Part III(원 D3) §5 | Part V §3.1 (원 D5 WU-1) | D3 §5 본문 생략, 포인터 삽입 |
| 3 | 분할 각주 교차 블록(WU-E) | Part IV(원 D4) §3.5 | Part V §3.2 (원 D5 WU-2) | D4 §3.5 본문 생략, 포인터 삽입 |
| 4 | 각주 본문 서식(WU-F) | Part IV(원 D4) §3.6 | Part V §3.3 (원 D5 WU-3) | D4 §3.6 본문 생략, 포인터 삽입 |
| 5 | 각주 편집 표면 내부 구현(`NoteTextController`) | Part IV §3.3·§3.4, Part VIII §6·§15.2 | Part IX §1.2·§3~§9 | 이전 절은 1차/중간 이력으로 유지. Part IX를 현행 전략으로 명시 |
| 6 | 표 스트림 인컨텍스트 편집 | Part VI WU-F9 | Part VIII A-6, Part IX | Part VI의 표 고유 상세 설계 유지. Part VIII/D9는 채널 일반 규칙 |
| 7 | 미주 번호·본문 동기화 결함 | Part V §6.1 일부, Part VII §1·§3 | Part VII (원 D7) | D7을 결함 수정의 단일 기준으로 표시. Part V는 검증 이력 |
| 8 | 검증 명령·판정 기준 | D3 §5, D4 §4, D5 §6.3, D6 §0.5, D7 §0.7, D8 §9, D9 §8 | §0.7, Appendix B | 파트별 명령은 시점 기록으로 유지. 표준 세트는 §0.7/Appendix B |
| 9 | 각주 옵션·스타일 지원 범위 | D1 WU-NOTE-5, D3/D4/D5/D8/D9 관련 절 | Part VIII §4.4, Part V §3.3, Part IX | D1은 상위 계획, D8/D9가 세부 현행 |
| 10 | 후속 대체된 한계(다이얼로그/인컨텍스트 1차) | Part III §2, Part IV §2 | Part V §6.2, Part VIII §15, Part IX | 한계 해소 기록은 Part V/VIII에 보존 |
| 11 | 각주 편집 표면 이벤트 처리(keydown·input·blur/visibility) 통일 | Part IX §1.2(어댑터 재구성 제안) | Part X §14(Phase K — 본문 구현 승격 + 각주 병렬 구현 폐기) | Part IX §1.2는 방향 제안. Part X §14가 `key-policy.ts`/`key-router.ts` 코어 승격 + 각주 스위치 폐기의 현행 실행 |

### 0.9 소스 대조 업데이트 (2026-12-12)

> **범위:** 통합 문서 작성 시점의 설계 문서(특히 Part IX, `fd4ad95`)와 현재 소스(호스트 `e76cd529`, layout-element `8503d90`)를 대조했다. 아래는 설계 문서에 없거나, 설계 문서의 계획·한계와 현재 구현이 달라진 항목만 기록한다. 원문 계약은 이력으로 유지하고, 충돌 시 이 절을 현행 기준으로 본다.

#### 0.9.0 후속 커밋 요약

| 커밋 | 날짜 | 변경 | 설계 문서 영향 |
|---|---|---|---|
| `48775d6` | 2026-12-11 | note 커밋 textarea를 엔진 커서 rect에 앵커 — 네이티브 캐럿 스크롤 추적 | Part IX WU-1~5에 없던 공유 표면 계약 추가. `verify-note-entry-browser` 7→11항목 |
| `ced60de` | 2026-12-12 | 문서 재조판 시 장문 레지스트리를 엔진에서 읽기, 개행 슬롯/라인 밴드, hanging indent 2-pass | Part VIII §16 구현 확인 + 새 계약(레지스트리 엔진 단일 소스, `newlineSlots`/line bands) |
| `fd4ad95` | 2026-12-12 | Part IX WU-1~WU-5 구현(밑줄·Enter/nextStyle·payload·cursorMove·bias) | Part IX 계획의 실제 구현 기준 |
| `c274ebf` | 2026-12-12 | 단일(비스레드) 텍스트 프레임 각주 찾기/하이라이트 폴백 | Part VIII Phase C 검색 범위 확장 |
| `8503d90` | 2026-12-12 | 캔버스·인쇄 오버플로 경계를 각주 인식 본문 높이로 통일 | Part VI/D8 인쇄 패리티 계약 추가 |
| `9cbddaa4` | 2026-12-12 | 각주 옵션 다이얼로그 hanging indent 토글 | Part VIII §16.2 앱 구현 확인 |
| `7127ce1e` | 2026-12-12 | 각주 편집 중 문서 undo 허용 + 세션 resync | 호스트 통합 계약 추가 |

#### 0.9.1 textarea 캐럿 앵커 (네이티브 스크롤 추적)

**현행 계약:** 각주 커밋 textarea(1px hidden, IME 캡처 전용)는 캐럿이 바뀔 때마다 **엔진 커서 rect**에 배치된다. `paintCursor`는 산출한 `CursorRect`를 반환하고, `NoteTextController._paintCaret`이 그 rect로 textarea의 `top`/`left`를 갱신한다. rect가 없는 일시 상태는 기존 위치를 유지한다(ND-1 갱신 생략). textarea를 프레임 좌상단에 두면 브라우저가 포커스 캐럿(textarea)을 화면에 들여 뷰가 프레임 최상단으로 점프하므로, 본문 표면과 같은 방식으로 textarea를 실제 캐럿에 둔다.

**근거:** `48775d6`; `src/edit/core/overlay-painter.ts`(`paintCursor` 반환형), `src/edit/note-text-controller.ts`(`_positionTextareaAtCaret`), `docs/EDITING_TEXT.md` note 절.  
**검증:** `scripts/verify-note-entry-browser.mjs` 11항목(프레임 최상단이 화면 밖인 상태에서 신뢰 키 타이핑 — 스크롤 불변·캐럿 가시·textarea 앵커), `note-text-controller.test.ts` 캐럿 이동 후 배치 갱신.

#### 0.9.2 장문 레지스트리 — 문서 재조판의 엔진 단일 소스

**현행 계약:** `LayoutDocumentElement._layoutStructure`와 `_rawData`는 장문 레지스트리(`textAnchors`, `crossReferences`, `crossReferenceFormats`, `tocStyles`, `tocInstances`, `indexTopics`, `indexMarkers`, `indexOptions`, `footnotes`, `footnoteOptions`, `endnotes`, `endnoteOptions`)를 **엔진이 존재하면 `engine.data`에서** 읽고, 엔진 미생성 시에만 요소 스냅샷 `_longDocData`를 폴백으로 읽는다. `tableStories`의 기존 engine-first 계약과 동일하다.

**이유:** 각주 본문 커밋(`updateFootnoteContent` → `engine.updateFootnoteBody`)은 엔진만 갱신한다. 문서 재조판이 요소 스냅샷을 퍼 올리면 커밋 본문이 revert되어 엔터가 만든 빈 라인·라인 앞 타이핑이 유실되고 커서 슬롯도 소실된다(실측: layout 후 `"첫째줄\n\n둘째줄"` → `"첫째줄\n둘째줄"`).

**근거:** `ced60de`; `src/components/layout/document.element.ts`, `docs/ENGINE.md` §29.  
**검증:** `note-text-controller.test.ts`(엔터 빈 라인·라인 앞 타이핑 × `docEl.layout` 생존 — 스냅샷 읽기 복원 시 FAIL).

#### 0.9.3 개행 슬롯 주차 + 라인 밴드 수직 이동

**현행 계약:**
- `FootnoteGlyphBlock.newlineSlots: number[]` — 렌더 라인(빈 라인 제외)이 소유한 개행 `\n` 슬롯의 체인 로컬 표시 오프셋. `getFootnoteCaretRectFromAreas`는 표시 오프셋이 이 슬롯이면 **bias와 무관하게 이전 라인 마지막 glyph 우측**에 주차한다(본문 `getCursorPlacement`의 개행 경계 예외와 동일).
- 빈 라인의 `\n` 슬롯은 `FootnoteGlyphBlock.emptyLines`가 단일 소유한다(캐럿 = 빈 라인 시작, `xMm = colLeftMm + hangIndentMm`).
- `enumerateFootnoteNoteLines`/`enumerateTableFootnoteNoteLines`는 glyph baseline 키 그룹 + 빈 라인 0폭 밴드를 병합한 **라인 밴드 목록**을 반환한다. `NoteTextController._computeVerticalNoteOffset`은 이 목록의 인접 인덱스 이동이며, carry 공식은 본문과 동일 `min(offset − lineStart, targetPastLast − targetStart)`, 본문 오프셋 공간 클램프를 적용한다. `getLineAt`의 glyph 갭 스냅은 Home/End용으로만 유지된다.
- 개행 슬롯 주차는 인쇄를 바꾸지 않는다(인쇄는 glyph 기하를 소비).

**근거:** `ced60de`; `src/engine/footnote-layout.ts`, `src/edit/note-text-controller.ts`, `docs/ENGINE.md` · `docs/EDITING_TEXT.md` note 절.  
**검증:** `footnote-layout.test.ts`(개행 슬롯 bias 무관 주차 — 무효화 시 FAIL), `note-text-controller.test.ts`(라인 끝 주차 캐럿·빈 라인 위/아래 이동·중간/끝 엔터 커밋·캐럿).

#### 0.9.4 렌더 오버플로 경계 = 배치 경계

**현행 계약:** 캔버스 `buildTextFrameDrawList`와 인쇄 `buildTextFramePrintPostData`는 각주 밴드로 축소된 **본문 높이 한계**를 엔진 단일 소스(`TextFrameEngine._effectiveColumnHeightMm(colIdx)`·`_bodyColumnHeightMm(colIdx)` — 공개 메서드)로 소비한다. `_effectiveColumnHeightMm`은 제한 0이면 `Number.NEGATIVE_INFINITY`(배치 불가), 제한 미설정·부모 높이 없음이면 `Number.POSITIVE_INFINITY`(무제한), 그 외에는 `max(0, limit) + (lineHeight − fontSize)`를 반환한다. 렌더는 `-Infinity`를 0으로 클램프해 오버플로 경계로 쓴다.

**이유:** 이전에는 렌더가 프레임 전체 높이(`parentHeight`)로 오버플로 경계를 재산출해, 각주 밴드가 본문 하단을 점유한 상태에서 첫 오버플로 라인이 밴드 구간에 그려졌다(본문이 각주 영역 침범 — 화면·인쇄 동시). 각주 없음(한계 미설정)이면 기존 산식과 byte-identical.

**근거:** `8503d90`; `src/engine/paragraph-canvas.ts`, `src/engine/paragraph-print.ts`, `src/engine/text-frame-engine.ts`, `docs/ENGINE.md`.  
**검증:** `footnote-layout.test.ts`(각주 + 본문 오버플로 → drawList·print 본문 글자 수 = `visibleChars` — 오버플로 라인 제외 단언).

#### 0.9.5 단일(비스레드) 각주 찾기/바꾸기 폴백

**현행 계약:** `collectDocumentTextMatches`의 노트 채널은 먼저 스토리·표 채널에서 커버리지를 수집한다. `collectNoteCoverageEntries`가 빈 배열이면 **단일(비스레드) 문단 폴백**으로 `documentEngine.pageEngines` × `collectVisibleTextFrameEngines()` × `enumerateFootnoteBlocks(textFrame, footnoteId)`를 순회하고, `getFootnotePrefix`가 있는 프레임을 `{ frameId, channel: "text", engine, chainBase, absLeft, absTop, absTransform, blocks, prefix }`로 수집한다. `chainBase`는 블록 `chars` 합으로 누적한다. 이 폴백이 없으면 레거시 단일 페이지 등 스토리 없는 텍스트 프레임의 각주가 검색·하이라이트·치환에서 통째로 누락된다.

**근거:** `c274ebf`; `src/edit/find-replace.ts`.  
**검증:** `find-replace-document.test.ts` 8번(단일 비스레드 각주 검색 — noteId/frameId/pageId, storyId undefined), `find-highlight-overlay.test.ts` 9번(하이라이트 rect).

#### 0.9.6 각주 편집 중 문서 undo

**현행 계약:** `layout-editor.tsx`의 undo/redo 키다운 가드는 `focusedTextFrame`뿐 아니라 `focusedNote`일 때도 문서 단위 undo/redo를 실행한다(입력 필드 native undo로 빠지지 않음). `preventDefault` 후 `handleUndo`/`handleRedo`를 호출한다. 코드 주석은 각주 편집 중 문서 undo 후 세션 textarea를 **resync로 재동기**한다고 명시한다. 각주 편집이 문서 undo를 가로막지 않는다.

**근거:** `7127ce1e`; `packages/layout-editor/src/components/layout-editor.tsx`.  
**검증:** `packages/layout-editor/src/components/layout-editor-note-undo.integration.test.tsx`(각주 포커스 + Ctrl+Z undo / Ctrl+Y redo 및 세션 유지 검증)로 커버된다.

#### 0.9.7 각주 hanging indent — 구현 확인 + 호스트 토글

**현행 계약:** `FootnoteOptions.hangingIndent?: boolean` 기본 false. `measureFootnoteWithEngine` 2-pass: 1차 레이아웃에서 `footnotePrefixLength(noteNumberText, separator)`와 `getCharRect(prefixSlots).left − absLeft`로 마커 폭 W를 실측하고, 2차 엔진에 블록별 `leftIndent = 유효 leftIndent + W`, 첫 블록 `firstLineIndent = 유효 firstLineIndent − W`, 이후 블록 `firstLineIndent = 0`을 주입한다. `MeasuredFootnote.hangIndentMm`, `LaidOutFootnoteBlock.hangIndentMm`, `FootnoteGlyphBlock.emptyLines[].xMm = colLeftMm + hangIndentMm`가 단일 소스다. `TextFrameEngine.getBlockEffectiveParagraphStyle(blockIndex)`가 명명 문단 스타일·블록 주입을 이중 적용 없이 합산한다.

**호스트:** `FootnoteOptionsDialog`에 `hangingIndent` 체크박스가 추가되어 `updateFootnoteOptions` 패치로 전파된다(`9cbddaa4`). 라벨: "각주 본문 내어쓰기 — 래핑·개행 라인을 참조 번호 너비만큼 정렬".

**근거/검증:** Part VIII §16(원문) + `ced60de`·`9cbddaa4`; `note.type.ts`, `footnote-layout.ts`, `text-frame-engine.ts`, `footnote-options-dialog.tsx`; `footnote-layout.test.ts` hang 테스트, 기본 false byte-identical, `note-area-numbering-element-path.test.ts` 직렬화 생략 검증, `long-doc-ui.test.tsx` 호스트 토글 UI 테스트 PASS, pdf-gen 95/95.

#### 0.9.8 Part IX WU-1~WU-5 구현 확인

| WU | 현행 구현 | 근거·검증 |
|---|---|---|
| WU-1 조합 밑줄 | `Z_INDEX_NOTE_UNDERLINE = 9995`; `_paintCompositionUnderline`이 `_compositionUnderlineRects`의 라인별 rect에 1px 밑줄을 그리고 삽입점 유효 색을 사용 | `note-text-controller.ts`, `defaults.ts`; `note-text-controller.test.ts` 밑줄 오버레이 |
| WU-2 Enter nextStyle/목록 탈출 | `_handleKeydown` Enter 인터셉트(조합 중·Shift 제외), `_handleEnter`: 선택 삭제 → 빈 목록 블록 `listStyle` 해제 → `_resolveNoteNextStyleName`(`resolveNextParagraphStyleName` + `_noteDocumentStyles`) → `setNoteBodyText`에 `nextStyleName` 전달 | `note-text-controller.ts`, `note-content-splice.ts`; `note-content-splice.test.ts`, `note-text-controller.test.ts` |
| WU-3 textChange payload | `EditManagerEvent.footnoteId?: string`; `updateFootnoteContent`가 `textChange`를 `controller: null` + `{ footnoteId }`로 발행; `notifyNoteTextChange` 동일 | `edit-manager.ts`, `EDITING_EVENTS.md` §5.2; `note-edit-manager.test.ts` |
| WU-4 cursorMove | `_notifyNoteCursorMove(footnoteId)`가 `cursorMove`를 `controller: null` + `{ footnoteId }`로 발행 — 입력 커밋·클릭·드래그 종료·화살표/Home/End·조합 update/cancel·Enter·붙여넣기 | `edit-manager.ts`, `note-text-controller.ts`, `EDITING_EVENTS.md` §5.6; `note-text-controller.test.ts` |
| WU-5 Enter bias/개행 커서 | `_handleEnter` 인터셉트 + `_handleInput` 개행 수 안전망(개행이면 bias `start`, 타이핑이면 boundary bias) + §0.9.3 개행 슬롯 주차·라인 밴드 이동 | `note-text-controller.ts`, `footnote-layout.ts`; `verify-note-caret-boundary-browser.mjs` 10항목, `note-text-controller.test.ts` |

#### 0.9.9 설계상 한계의 해소·정정

| Appendix C 항목 | 현재 소스 판정 |
|---|---|
| note 문단 필드 주입(표시는 currentStyle 제공) | **해소** — `applyNoteParagraphStyle`/`applyNoteParagraphStyleName` + `applyTextStyle` note 라우팅(B-4a), D9 WU-2 nextStyle·목록 탈출. 목록·번호 매기기 **생성 UI**는 리본 비활성(A-8) 유지 |
| D8 §15.3 각주 내 목록·들여쓰기 등 완전한 문단·라인 파이프라인 | **부분 해소** — 문단 속성·명명 문단 스타일·nextStyle·목록 탈출 지원. 목록 생성 UI는 여전히 비활성. 완전한 목록 파이프라인 요구 시 §8.2 재평가 |
| D9 §9 Enter bias/다중 라인 커서 이탈 | **구현 확인** — §0.9.3·§0.9.8. 현재 HEAD 재검증 필요 |
| D9 §2·§8 WU 표에 WU-5 누락 | **해소** — 실제 구현은 WU-5 포함 |
| D9 §1.2 `note-text-adapter.ts` 신설 vs controller 수정 | **해소(실제 구조 확정)** — `note-text-controller.ts` 수정 경로. `note-text-adapter.ts` 파일 없음 |
| D9 §4.3 nextStyle 체인 | **해소** — `_resolveNoteNextStyleName` + `resolveNextParagraphStyleName(_noteDocumentStyles)` |
| D9 §5.2 textChange payload | **해소** — `EditManagerEvent.footnoteId` + `updateFootnoteContent` dispatch |
| D9 §6.3 cursorMove null payload | **해소** — `_notifyNoteCursorMove`가 null + `footnoteId`, 호스트 null-safe |

**신규·잔여 검증 항목:** textarea 앵커(0.9.1), 레지스트리 엔진 단일 소스(0.9.2), 개행 슬롯/라인 밴드(0.9.3), 렌더 오버플로 경계(0.9.4), 단일 비스레드 찾기(0.9.5), 문서 undo(0.9.6), hanging indent 호스트 토글(0.9.7). 0.9.1~0.9.5는 커밋에 테스트가 포함되었고, 0.9.6·0.9.7은 Appendix E.2·E.4에서 전용 단위·통합 테스트(`layout-editor-note-undo.integration.test.tsx`, `long-doc-ui.test.tsx`)가 보완되어 실표면 재검증 기준을 갖춤.

#### 0.9.10 각주·미주·목차 구분자 기본값 — `NORMAL_TAB_CHAR` (설계 계약 변경)

**현행 계약:** 각주/미주/목차의 "번호 + 구분자 + 본문" 구분자 기본값은 `NORMAL_TAB_CHAR`(`""`, Private Use Area)다. `DEFAULT_FOOTNOTE_OPTIONS.separator`·`DEFAULT_ENDNOTE_OPTIONS.separator`가 `NORMAL_TAB_CHAR`이고, `TocEntryMapping.betweenEntryAndNumber`도 미설정 시 `NORMAL_TAB_CHAR`를 쓴다(`toc-engine`).

- `NORMAL_TAB_CHAR`는 공백과 같은 고정폭(`spaceRatio × fontSize`)으로 조판되며, `RIGHT_INDENT_TAB_CHAR`(`	`)와 달리 **좌우 밀기 세그먼트 분할을 유발하지 않는다**. 일반 본문에 등장하지 않는 비인쇄 마커라 미주 스토리 역매핑(`endnote-sync.ts` `findSeparatorInBlock`)의 항목 경계 검출에도 안전하다.
- `	`는 `RIGHT_INDENT_TAB_CHAR`(우측 들여쓰기 탭)로 남는다. 이를 각주/미주/목차 구분자로 쓰면 마커와 본문이 좌우 끝으로 밀려나는 결함이 재발한다.
- **원문 정정:** Part I WU-NOTE-1의 `separator: string; // 기본 '	'`, WU-TOC-1의 `betweenEntryAndNumber?: string; // 기본 '	'`, Part II의 `makeFootnoteInverse` 스케치 `separator: base.separator ?? "	"`는 작성 당시 표기다. 현재 계약은 `NORMAL_TAB_CHAR`이며, 역연산 기본값은 `DEFAULT_FOOTNOTE_OPTIONS`/`DEFAULT_ENDNOTE_OPTIONS`에서 읽는다(원문도 "매직 값 금지"를 명시한다). Part I의 TOC 테스트 설명 `betweenEntryAndNumber: '	'`는 예시일 뿐 기본값이 아니다.

**근거:** `4498e48`; `src/constants/defaults.ts`(`NORMAL_TAB_CHAR`, `RIGHT_INDENT_TAB_CHAR`), `src/types/layout/note.type.ts`, `src/types/layout/toc.type.ts`, `src/engine/toc-engine.ts`, `src/engine/endnote-sync.ts`, `packages/layout-editor/src/lib/editor-commands.ts`(`buildNoteOptionsInversePatch` + `DEFAULT_FOOTNOTE_OPTIONS`).  
**검증:** `endnote-sync-typing.test.ts`, `footnote-layout.test.ts`, `toc-engine.test.ts`가 `4498e48`에서 갱신되었다. 현재 HEAD에서 미주 역매핑·각주 프리픽스·목차 구분자 테스트를 재실행한다.

#### 0.9.11 기타 후속 결함 수정 (설계 계약 변경 없음)

| 커밋 | 수정 | 설계와의 관계 |
|---|---|---|
| `eeec6cc` | 각주 참조 번호 상첨자를 **첫 레이아웃**부터 적용 | Part I WU-NOTE-2의 `referencePosition: 'superscript'` 계약을 구현. 계약 변경 아님 |
| `d81a9c7` | 각주 본문 변경 시 **소유 스레드만** 재배치 + 캐럿 기하 보정 | Part VIII A-1의 소유 체인 한정 재배치 계약을 구현. 계약 변경 아님 |
| `6dd8ea6` | note 히트 오프셋의 **침묵 폴백 제거** | Part IV WU-B의 히트→오프셋 단일 매핑을 강화. 계약 변경 아님 |
| `002c640` | 각주 히트/캐럿 변환 단일 소스화 + 표면 디스패치 중복 제거, 파리티 코퍼스·벤치마크 추가 | Part IV WU-B·D8 공유 코어 계약을 구현. 계약 변경 아님 |

> 위 커밋들은 현재 소스의 각주 품질을 보강하지만, §0.9.1~§0.9.10에서 정리한 주요 계약(스크롤 앵커·엔진 단일 소스·개행 슬롯·렌더 경계·검색 범위·undo·hanging indent·구분자)을 바꾸지는 않는다.

---


## Part I. 장문 문서 4대 기능 기반 구현 계획

> **원본:** `docs/LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md` (2026-12-07)  
> **성격:** 자동 목차(TOC)·각주/미주·색인·상호 참조의 기반 구현 계획. 이후 모든 각주 편집 문서의 상위 계약이다.  
> **현행 기준:** 이 Part는 4대 기능의 기반 계획으로 유지된다. 각주 편집의 세부 메커니즘은 Part III~IX에서 확장·대체된다.  
> **원문 보존:** 아래는 원문 전체다. 문서 제목과 메타데이터도 원문 그대로 포함한다.  
> **현행 소스 정정:** WU-NOTE-1의 `separator`와 WU-TOC-1의 `betweenEntryAndNumber` 기본값은 현재 `NORMAL_TAB_CHAR`(U+E000)다. `\t`는 `RIGHT_INDENT_TAB_CHAR`로 좌우 밀기를 유발하므로 기본값으로 쓰지 않는다 — §0.9.10.

# 긴 문서 출판 기능 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-07  
> **대상 기능:** 자동 목차(TOC) · 각주/미주(Footnotes/Endnotes) · 색인(Index) · 상호 참조(Cross-Reference)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`  
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §5.1 · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md)  
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign 표준**을 최우선 기준으로 따른다. 구현 중 의문점이 발생하면 임의로 추측하거나 축약하지 말고 반드시 InDesign의 실제 동작을 기준으로 결정한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

그린필드 상태의 구현 에이전트는 작업 착수 전 아래 수칙을 **예외 없이** 숙지하고 준수해야 한다.

### 0.1 품질 및 설계 수칙
1. **근사 구현(Approximation) 절대 금지**:
   - CSS `margin-top`/고정 높이 예약으로 각주 영역을 흉내 내거나, 정규식 문자열 치환으로 목차/상호참조를 대충 조립하거나, 프레임 첫 페이지 번호로 스레드 내부 제목의 페이지 번호를 대체하는 등 **실제 조판 수학·동적 계산을 생략한 근사 구현을 금지**한다.
2. **최소 수정 덮어쓰기(Patch-over / Workaround) 금지**:
   - 기존 코드의 구조적 한계를 피하기 위해 임시 플래그, 예외 분기, 하드코딩을 덧붙여 덮어쓰지 않는다. 책임이 맞지 않으면 기존 코드를 정직하게 리팩터링한 뒤 기능을 얹는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)**:
   - 번호 변환(로마/알파벳): `packages/layout-element/src/engine/list-numbering.ts`의 `ROMAN_PAIRS`, `toBijectiveAlpha` 로직을 공통 모듈(`number-formatting.ts`)로 추출해 재사용한다.
   - 인라인 런 조작: `packages/layout-element/src/edit/run-map.ts`의 `inlineToPlain`, `plainToInline`, `runMapFromContent`, `mergeAdjacentSameStyle`을 그대로 사용한다.
   - 스타일 해석: `packages/layout-element/src/engine/style-resolver.ts`를 사용한다.
   - 오버랩 판정: `packages/layout-element/src/engine/paragraph-overlap.ts`의 `computeFreeRegions`를 사용한다.
   - PDF 구분선 그리기: `packages/imaging`의 `drawColumnRules` (또는 일반화된 `drawRules`)를 재사용한다.
   - 페이지 번호/섹션 해석: `resolvePageEffectiveNumbers()`, `resolvePageEffectiveSections()` (`page-engine.ts` / `master-resolver.ts`)를 사용한다.
4. **리팩터링 수칙**:
   - `text-frame-engine.ts`나 `edit-manager.ts`에 거대한 로직을 직접 추가하지 않는다. 순수 계산/레이아웃 로직은 반드시 독립 모듈(`footnote-layout.ts`, `toc-engine.ts`, `index-engine.ts`, `cross-ref-engine.ts`, `document-cleanup.ts`)로 분리하고 클래스는 위임만 수행한다.
5. **엔진-우선 & DOM–Node(`apps/pdf-gen`) 100% 패리티**:
   - 브라우저 DOM/Canvas 측정에 의존하는 로직을 금지한다. 모든 좌표·줄바꿈·구분선·마커 해석은 `packages/layout-element/src/engine/`(DOM-free)에서 계산하고 `apps/pdf-gen`이 동일 `PrintPostData`를 소비한다.

### 0.2 `RULES.md` / `AGENTS.md` 코드 규약
- **TypeScript**: `strict: true`, **`any` 전면 금지** (`unknown` + 타입 가드), 명시적 반환 타입, `!` 최소화.
- **`exactOptionalPropertyTypes`**: 옵셔널 필드에 `undefined`를 직접 대입하지 않고 조건부 스프레드 `{ ...(v !== undefined && { key: v }) }`를 사용한다.
- **선언 스타일**: `type-first` (`interface`는 확장 시에만), `arrow-first` (호이스팅이 필요한 최상위 export 함수 제외), `createLogger('ContextName')` 사용(`console.log` 금지), 매직 넘버/문자열 상수화.
- **배럴(`index.ts`) 규약**: 디렉터리 내 모듈은 `index.ts`로만 집계한다. 일반 파일에서 타 모듈 심볼을 `export { X } from '...'` 형태로 패스스루 재수출하지 않는다 (`RULES.md#barrels`).
- **직렬화 Byte-Identity (`omit-when-*`)**: 신규 필드가 비어 있거나 기본값이면 직렬화 키를 생략(`omit-when-empty` / `omit-when-undefined`)해 기존 CTS/DTP 문서의 JSON·렌더·PDF 출력이 **단 1바이트도 변하지 않게** 유지한다.
- **UI 소유권 (`RULES.md#ui`, `#select`)**: 모든 shadcn/ui 프리미티브는 `packages/ui` (`@publix/ui`)에만 추가하고, `SelectValue`는 반드시 `items` prop 또는 children 함수로 라벨을 표시한다.
- **단위·z-index (`RULES.md#units`, `#z-index`)**: Q/H(`× 0.25 mm`), Em(`× fontSize`), U(`× fontSize / 32`), pt↔Q(`1.411`). z-index는 `0 ~ Z_INDEX_MAX_LAYOUT(90000)`.
- **패키지 변경 승인 및 검증**: `packages/layout-element/` 수정은 사용자 승인 후 착수하며, 각 Phase 완료 시 대상 패키지 및 소비 패키지에서 `pnpm tsc --noEmit` + 관련 `pnpm vitest run`을 실행해 0 에러를 확인한다. (`git commit`은 사용자 명시 요청 시에만 실행)

### 0.3 Undo / Redo · 오버랩 · PDF-Gen 불변식
1. **Undo / Redo 단일 스냅샷 배선**:
   - `packages/layout-editor/src/hooks/use-editor-history.ts`의 `EditorSnapshot`은 `pageData: DocumentData` 전체를 저장하고 `pageDataEqual()`로 변경을 감지한다.
   - 따라서 모든 영속 데이터(각주/미주 본문·옵션, 목차 스타일·인스턴스, 색인 토픽·마커·옵션, 상호참조·형식·텍스트 앵커)는 React 로컬 `useState`가 아니라 **`DocumentData` 내부**에 저장해야 한다.
   - 복합 작업(예: 본문 각주 마커 삽입 + `footnotes[]` 추가, 본문 마커 삭제 + 고아 엔트리 제거, 목차/색인 생성·갱신, 전체 상호참조 일괄 갱신)은 **반드시 1회의 `EditManager` 커밋 = 1회의 Undo 스냅샷**으로 원자적 실행한다.
2. **오버랩(텍스트 회피) 정합성**:
   - 각주 영역은 본문 컬럼 하단을 점유하되, 페이지에 겹쳐진 이미지/도형 프레임(`_computeFreeRegions`)을 각주 텍스트 자체도 동일하게 회피해야 한다.
   - 목차·색인·미주 프레임은 표준 `TextFrameData`/`StoryData`를 사용하므로 기존 오버랩·스레딩·마스터 규칙을 그대로 따른다.
3. **PDF-Gen 패리티**:
   - `PrintPostData<TextFrameData>` (`packages/layout-element/src/types/print/post-data.type.ts`)에 `footnoteRules?: PrintPostColumnRule[]`를 추가하고 `apps/pdf-gen/src/document-pdf/render-pdf.ts`에서 `drawColumnRules`로 벡터 출력한다.

---

## 1. Phase 0 — 공통 기반 인프라 (선행 필수)

> **목표:** 4대 기능이 공유하는 인라인 원자 토큰(`RunMap`), 0폭 센티넬, 원자적 고아 정리, 피처 게이팅을 한 번에 정직하게 구축한다.

### WU-0.1: 공통 숫자 포맷터 추출 (`number-formatting.ts`)
- **목적:** `list-numbering.ts`에 있는 로마 숫자·알파벳 변환 로직을 중복 구현 없이 추출해 `list-numbering.ts`와 `note-numbering.ts`가 공유한다.
- **파일:**
  - [NEW] `packages/layout-element/src/engine/number-formatting.ts`
  - [MODIFY] `packages/layout-element/src/engine/list-numbering.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **구현 상세:**
  - `toRoman(n: number, upper: boolean): string`
  - `toBijectiveAlpha(n: number, upper: boolean): string`
  - `toKoreanHangul(n: number): string` (`가, 나, 다, ..., 하, 거, 너, ...` — InDesign 한글 자모/음절 순환 표준)
  - `toSymbolSequence(n: number): string` (`*, †, ‡, §, ¶, #` — 1~6번은 1개, 7~12번은 `**, ††, ...` 2배수 확장, InDesign 기호 각주 표준)
- **검증:** `packages/layout-element/src/engine/number-formatting.test.ts` (`n = 1, 6, 7, 13, 27, 1999` 등 경계값 검증) + 기존 `list-numbering.test.ts` 통과.

### WU-0.2: `TextInlineData` & `RunMap` 통합 인라인 마커/필드 확장
- **목적:** 본문 텍스트 흐름 내에 각주/미주/상호참조/색인마커/텍스트앵커를 원자적 런으로 삽입·편집·직렬화한다.
- **파일:**
  - [MODIFY] `packages/layout-element/src/constants/defaults.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/text/text-inline.type.ts`
  - [MODIFY] `packages/layout-element/src/edit/run-map.ts`
  - [MODIFY] `packages/layout-element/src/engine/text-frame-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/paragraph-print.ts`
  - [MODIFY] `packages/layout-element/src/edit/find-replace.ts`
- **타입 정의 (`text-inline.type.ts`):**
  ```typescript
  export type TextInlineData = {
    content: string;
    characterStyleName?: string;
    textInlineStyle?: TextInlineStyle;
    variable?: TextVariableKind;
    /** 각주 참조 토큰 ID (`DocumentData.footnotes[].id`). omit-when-undefined */
    footnoteId?: string;
    /** 미주 참조 토큰 ID (`DocumentData.endnotes[].id`). omit-when-undefined */
    endnoteId?: string;
    /** 상호 참조 필드 ID (`DocumentData.crossReferences[].id`). omit-when-undefined */
    crossReferenceId?: string;
    /** 색인 마커 ID 목록 (`DocumentData.indexMarkers[].id`). omit-when-empty */
    indexMarkerIds?: string[];
    /** 텍스트 앵커 ID (`DocumentData.textAnchors[].id`). omit-when-undefined */
    textAnchorId?: string;
  };
  ```
- **구현 상세:**
  1. `defaults.ts`에 `export const INLINE_MARKER_SENTINEL = '\uFFFC';` 추가.
  2. `run-map.ts`:
     - `RunEntry`에 위 5개 옵셔널 필드 추가.
     - `isAtomicTokenRun(entry: RunEntry): boolean` 헬퍼 작성: `variable !== undefined || footnoteId !== undefined || endnoteId !== undefined || crossReferenceId !== undefined || (indexMarkerIds !== undefined && indexMarkerIds.length > 0) || textAnchorId !== undefined`.
     - `mergeAdjacentSameStyle()`: 양쪽 중 하나라도 `isAtomicTokenRun`이 `true`면 절대 병합하지 않는다.
     - `plainToInline()` / `inlineToPlain()` / `runMapFromContent()`: 위 5개 필드를 무손실 왕복 직렬화(`omit-when-undefined` / `omit-when-empty`).
     - `deleteRangeFromRunMap()` / `spliceRunMap()`: 삭제 범위 `[delStart, delEnd)`가 원자 토큰 `[entry.start, entry.end)`와 1글자라도 겹치면 해당 원자 토큰 전체를 삭제하고, 삭제된 `RunEntry[]` 목록을 반환하는 `spliceRunMapWithRemovedTokens()`를 추가한다.
  3. **0폭 센티넬 처리 (`text-frame-engine.ts`, `paragraph-print.ts`)**:
     - `indexMarkerIds` 또는 `textAnchorId`만 가진 런(`content === '\uFFFC'`)은 조판 시 `charWidth = 0 mm`로 처리하여 줄바꿈·자간·행간에 0의 영향만 준다.
     - `paragraph-print.ts`: `\uFFFC` 문자는 `PrintPostDataChar`에 포함하지 않는다(비인쇄).
     - `visibleGuide === true`일 때 DOM 캔버스 오버레이에서 색인 마커(`^`) / 텍스트 앵커(`⚓` 또는 세로 틸드) 인디케이터를 `TextVariableRect`와 유사한 `markerRects`로 그린다.
  4. **찾기/바꾸기 (`find-replace.ts`)**:
     - `\uFFFC` 0폭 마커가 문자열 매칭을 방해하지 않도록 매칭 전 평문 매핑에서 0폭 마커 오프셋 테이블을 유지한다.
- **검증:** `packages/layout-element/src/edit/run-map-tokens.test.ts` (병합 차단, 원자 삭제, `omit-when-*` 직렬화 byte-identity, `\uFFFC` 0폭 조판·PDF 비출력 검증).

### WU-0.3: 고아 레지스트리 원자적 정리 및 Undo 배선 (`document-cleanup.ts`)
- **목적:** 본문에서 마커/참조 토큰이 삭제(Backspace, Delete, Cut, 프레임 삭제, 페이지 삭제)될 때 `DocumentData`의 고아 엔트리를 같은 커밋에서 정리하고 Undo로 완벽 복원한다.
- **파일:**
  - [NEW] `packages/layout-element/src/engine/document-cleanup.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
  - [MODIFY] `packages/layout-element/src/edit/text-edit-controller.ts`
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts`
- **구현 상세:**
  - `collectReferencedInlineIds(doc: DocumentData): { footnoteIds: Set<string>; endnoteIds: Set<string>; indexMarkerIds: Set<string>; textAnchorIds: Set<string>; crossReferenceIds: Set<string> }`
  - `pruneOrphanedLongDocEntries(doc: DocumentData): DocumentData`:
    - `footnotes`: 본문에서 더 이상 참조되지 않는 항목 제거.
    - `endnotes`: 본문에서 더 이상 참조되지 않는 항목 제거.
    - `indexMarkers`: 본문에서 참조되지 않는 항목 제거.
    - `textAnchors`: 본문에서 참조되지 않는 항목 제거 (**단, 이를 가리키던 `crossReferences`는 삭제하지 않고 유지**하여 InDesign 표준대로 `unresolved` 상태가 되게 한다).
    - `crossReferences`: 본문에서 `crossReferenceId` 토큰이 지워진 항목만 제거.
    - 모든 배열이 비면 `undefined`로 정리(`omit-when-empty`).
  - `EditManager`는 텍스트 삭제/프레임 삭제/페이지 삭제 커밋 시 `pruneOrphanedLongDocEntries()`를 호출해 **1 커밋 = 1 Undo 스냅샷**에 포함시킨다.
- **검증:** `packages/layout-element/src/engine/document-cleanup.test.ts`.

### WU-0.4: 피처 게이팅 및 패널 레지스트리 (`@publix/layout-editor`)
- **파일:**
  - [MODIFY] `packages/layout-editor/src/components/features/features.ts`
  - [MODIFY] `packages/layout-editor/src/components/panel/panel-registry.ts`
- **구현 상세:**
  - `LayoutEditorFeatures`에 `toc?: boolean`, `footnotes?: boolean`, `index?: boolean`, `crossReferences?: boolean` 추가.
  - `NEWSPAPER_PROFILE`: 4개 모두 `false`. `DTP_PROFILE` / `DEFAULT_FEATURES`: 4개 모두 `true`.
  - `BUILTIN_PANELS`에 `'index'`(색인), `'cross-references'`(상호 참조) 등록 추가(게이트 OFF 시 `EditorSidebar`에서 조건부 렌더링으로 제외).
- **검증:** `features.test.ts`, `panel-registry.test.ts` 업데이트 및 통과.

---

## 2. Phase 1 — 상호 참조 (Cross-Reference)

> **선행 구현 이유:** 상호 참조의 **텍스트 앵커(`TextAnchorData`)**와 **단락 대상 조회** 인프라를 먼저 완성하면, Phase 2(자동 목차)의 `createTextAnchors` 및 PDF 링크/북마크가 중복 없이 이를 그대로 재사용할 수 있다.

### WU-XREF-1: 데이터 모델 및 정규화
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/cross-reference.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
- **정확한 타입 정의:**
  ```typescript
  export type TextAnchorData = {
    id: string;
    name: string;
  };

  export type CrossReferenceBuildingBlock =
    | { type: 'text'; value: string; characterStyleName?: string }
    | { type: 'fullPara'; characterStyleName?: string }
    | { type: 'paraText'; characterStyleName?: string }
    | { type: 'paraNum'; characterStyleName?: string }
    | { type: 'pageNum'; characterStyleName?: string }
    | { type: 'sectionName'; characterStyleName?: string }
    | { type: 'partialPara'; delimiter: string; includeDelimiter?: boolean; characterStyleName?: string };

  export type CrossReferenceFormatData = {
    id: string;
    name: string;
    buildingBlocks: CrossReferenceBuildingBlock[];
  };

  export type CrossReferenceDestinationType = 'paragraph' | 'textAnchor';

  export type CrossReferenceData = {
    id: string;
    destinationType: CrossReferenceDestinationType;
    /** destinationType === 'paragraph' 일 때 대상 프레임 또는 스토리 ID */
    targetFrameId?: string;
    targetStoryId?: string;
    /** 대상 스토리/프레임 내 0-기반 문단 블록 인덱스 */
    targetParagraphIndex?: number;
    /** destinationType === 'textAnchor' 일 때 대상 TextAnchorData.id */
    targetAnchorId?: string;
    /** 적용된 CrossReferenceFormatData.id */
    formatId: string;
    /** 전체 상호 참조 필드에 적용할 문자 스타일. omit-when-undefined */
    characterStyleName?: string;
    /** 마지막 갱신 시 산출된 평문 문자열 (outOfDate 판별 기준) */
    lastResolvedText: string;
    /** 마지막 갱신 시 산출된 대상 페이지 번호 */
    lastResolvedPage?: string;
  };
  ```
- **`DocumentData` 추가 필드 (`omit-when-empty`):**
  - `textAnchors?: TextAnchorData[]`
  - `crossReferenceFormats?: CrossReferenceFormatData[]`
  - `crossReferences?: CrossReferenceData[]`
- **기본 내장 형식 프리셋 상수 (`DEFAULT_CROSS_REF_FORMATS`):**
  1. `"전체 단락 및 페이지 번호"` (`<fullPara /> (<pageNum />쪽)`)
  2. `"전체 단락"` (`<fullPara />`)
  3. `"단락 텍스트 및 페이지 번호"` (`"<paraText />" (<pageNum />쪽)`)
  4. `"단락 텍스트"` (`<paraText />`)
  5. `"단락 번호"` (`<paraNum />`)
  6. `"페이지 번호"` (`<pageNum />쪽`)

### WU-XREF-2: 순수 상호 참조 평가·갱신 엔진 (`cross-ref-engine.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/engine/cross-ref-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **핵심 함수 및 알고리즘:**
  1. `resolveParagraphLocationInDocument(doc, engine?, frameId?, storyId?, paragraphIndex)`:
     - `DocumentEngine`이 주어진 경우 `TextFrameEngine.columnContents`의 실제 라인 매핑으로 **해당 문단 블록 첫 글자가 실제로 배치된 페이지 인덱스**를 산출한다(스레딩 중간 페이지 정확 귀속).
     - `resolvePageEffectiveNumbers(doc.pages)`와 `resolvePageEffectiveSections(doc.pages)`로 최종 페이지 번호 문자열과 섹션명 산출.
  2. `resolveTextAnchorLocationInDocument(doc, engine?, anchorId)`:
     - 본문 내 `textAnchorId === anchorId` 런이 속한 문단 블록 및 실제 배치 페이지 인덱스 산출.
  3. `evaluateCrossReference(doc, xref, engine?)`:
     - 대상이 없으면 `{ status: 'unresolved', text: xref.lastResolvedText, runs: [] }` 반환.
     - 대상이 존재하면 `CrossReferenceFormatData.buildingBlocks`를 순회:
       - `paraNum`: `list-numbering.ts`의 `computeBlockListMarkers()` 결과를 재사용해 해당 문단의 실제 목록 번호(예: `1.2`) 추출.
       - `paraText`: 목록 번호가 인라인이 아닌 블록 속성이므로 문단 순수 텍스트 추출 (`\uFFFC` 0폭 마커 제외, `variable`/`crossRef`는 해석된 문자열 사용).
       - `fullPara`: `paraNum` + `paraText`.
       - `partialPara`: `paraText`에서 `delimiter` 이전 문자열 추출.
       - `pageNum` / `sectionName`: 대상 페이지의 유효 번호/섹션명.
     - 생성된 `TextInlineData[]`의 평문과 `xref.lastResolvedText` 및 대상 페이지 번호를 비교해 `'ok' | 'outOfDate'` 판정.
  4. `updateAllCrossReferences(doc, engine?)`:
     - 모든 `crossReferences`를 재평가해 본문 내 `{ crossReferenceId === xref.id }` 런의 `content`를 갱신하고 `lastResolvedText`/`lastResolvedPage`를 업데이트한 새 `DocumentData`를 반환.
- **검증:** `packages/layout-element/src/engine/cross-ref-engine.test.ts` (스레드 2페이지 문단 참조, 목록 번호 `paraNum`, `partialPara`, `outOfDate` / `unresolved` 전이, `updateAllCrossReferences` 후 `ok` 복귀).

### WU-XREF-3: 편집기 명령 · UI 패널/다이얼로그 · Preflight · PDF 링크 · Agent Ops
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`insertTextAnchor`, `insertCrossReference`, `updateCrossReferences`, `upsertCrossReferenceFormat`, `deleteCrossReferenceFormat`)
  - [NEW] `packages/layout-editor/src/components/pane/cross-references-pane.tsx` + `index.ts`
  - [NEW] `packages/layout-editor/src/components/dialog/cross-ref-insert-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/cross-ref-format-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/cross-ref-status.rule.ts` (`unresolved` → `error`, `outOfDate` → `warning`)
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`anchor.insert`, `xref.insert`, `xref.updateAll`)
  - [MODIFY] `apps/pdf-gen/src/document-pdf/render-pdf.ts` (상호 참조 소스 rect → 대상 페이지 `/GoTo` PDF Link Annotation 생성)
- **Undo/Redo 검증:** 삽입·갱신·형식 삭제 모두 1 Undo 스냅샷으로 복원 확인.

---

## 3. Phase 2 — 자동 목차 (TOC — Table of Contents)

### WU-TOC-1: 데이터 모델 및 정규화
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/toc.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/thread.type.ts` (`StoryData.role?: 'body' | 'endnote' | 'toc' | 'index'`)
- **정확한 타입 정의:**
  ```typescript
  export type TocPageNumberPosition = 'after' | 'before' | 'none';

  export type TocEntryMapping = {
    /** 수집 대상 문단 스타일 이름 */
    sourceStyleName: string;
    /** 목차 계층 레벨 (1..9) */
    level: number;
    /** 생성된 목차 항목에 적용할 문단 스타일 이름 */
    entryStyleName?: string;
    /** 페이지 번호 위치. 기본 'after' */
    pageNumberPosition?: TocPageNumberPosition;
    /** 페이지 번호 문자 스타일 이름 */
    pageNumberStyleName?: string;
    /** 항목과 번호 사이 구분 문자열. 기본 '\t' */
    betweenEntryAndNumber?: string;
    /** 구분 문자열에 적용할 문자 스타일 이름 */
    betweenStyleName?: string;
    /** 동일 레벨 내 가나다/알파벳 정렬 여부 */
    sortAlphabetically?: boolean;
  };

  export type TocStyleDefinition = {
    id: string;
    name: string;
    title: string;
    titleStyleName?: string;
    entries: TocEntryMapping[];
    replaceExisting?: boolean;
    includeHidden?: boolean;
    includeListNumbering?: boolean;
    createTextAnchors?: boolean;
    createPdfBookmarks?: boolean;
  };

  export type TocInstanceData = {
    id: string;
    tocStyleId: string;
    storyId: string;
    sourceHash: string;
  };
  ```

### WU-TOC-2: 순수 목차 수집·생성·갱신 엔진 (`toc-engine.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/engine/toc-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **구현 상세:**
  1. `collectTocEntries(doc, tocStyle, documentEngine?)`:
     - `doc.pages`를 페이지 인덱스 순으로 순회. 각 페이지 내 프레임은 읽기 순서(y/x 또는 `children` 순서; 스레드 스토리는 head 프레임 방문 시 스토리 전체를 1회만 순회하고, 각 문단 블록이 실제 배치된 페이지 인덱스를 `TextFrameEngine` 라인 위치에서 추출).
     - `frame.visible === false`는 `tocStyle.includeHidden === true`일 때만 포함.
     - 문단 블록의 유효 `styleName` (`ParagraphBlockStyle.styleName ?? TextFrameData.styleName ?? PageData.styleName ?? DocumentData.styleName`)이 `tocStyle.entries`에 매핑되어 있으면 엔트리 수집.
     - `includeListNumbering !== false`면 `list-numbering.ts`로 산출된 목록 번호를 항목 텍스트 앞에 결합.
     - 동일 레벨에서 `sortAlphabetically === true`인 연속 블록은 `Intl.Collator('ko-KR')`로 정렬.
  2. `buildTocStoryPayload(doc, tocStyle, documentEngine?)`:
     - `title` 문단(`titleStyleName`) + 각 엔트리의 `(string | TextInlineData)[]` 및 `ParagraphBlockStyle[]` 생성.
     - `createTextAnchors === true`면 원본 제목 문단 시작에 `textAnchorId`를 부여(이미 있으면 재사용)하고 엔트리에 `targetAnchorId` 연결.
     - `sourceHash` 계산(엔트리 텍스트 + 페이지 번호 + 스타일 매핑 기반 결정론적 해시).
  3. `generateOrUpdateToc(doc, tocStyleId, targetStoryOrFrameId?, documentEngine?)`:
     - `replaceExisting === true`이고 `doc.tocInstances`에 동일 `tocStyleId` 인스턴스가 있으면 해당 `StoryData.content`/`paragraphs`를 제자리 교체.
     - 없으면 새 `StoryData` (`role: 'toc'`)를 반환해 Place Gun 또는 지정 프레임에 배치.
- **검증:** `packages/layout-element/src/engine/toc-engine.test.ts` (스레드 중간 페이지 제목 페이지 번호 정확도, `before`/`after`/`none`, `betweenEntryAndNumber: '\t'`, 가나다 정렬, `isTocOutOfDate`).

### WU-TOC-3: 목차 UI · Preflight · PDF 북마크 · Agent Ops
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`generateToc`, `updateToc`, `upsertTocStyle`, `deleteTocStyle`)
  - [NEW] `packages/layout-editor/src/components/dialog/toc-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/toc-style-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/toc-out-of-date.rule.ts`
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`toc.generate`, `toc.update`, `toc.setStyle`)
  - [MODIFY] `apps/pdf-gen/src/document-pdf/render-pdf.ts` (`tocInstances` + `createPdfBookmarks` 활성 시 `pdf-lib` PDF Outlines/Bookmarks 계층 트리 기록).
- **Undo/Redo 검증:** 목차 생성·제자리 갱신·텍스트 앵커 자동 삽입 모두 1 Undo 스냅샷으로 원자 복원.

---

## 4. Phase 3 — 색인 (Index)

### WU-IDX-1: 데이터 모델 및 정렬기 (`index-collator.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/index-entry.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [NEW] `packages/layout-element/src/engine/index-collator.ts`
- **정확한 타입 정의:**
  ```typescript
  export type IndexPageRangeType =
    | 'currentPage'
    | 'toNextStyleChange'
    | 'toNextUseOfStyle'
    | 'toEndOfStory'
    | 'toEndOfDocument'
    | 'forNextParagraphs'
    | 'forNextPages'
    | 'suppressPageNumber';

  export type IndexCrossRefType = 'see' | 'seeAlso' | 'seeHerein' | 'seeAlsoHerein';

  export type IndexTopicCrossRef = {
    type: IndexCrossRefType;
    targetTopicId: string;
  };

  export type IndexTopicData = {
    id: string;
    /** 최대 4단계 계층 토픽 (Level 1은 필수) */
    levels: [string, string?, string?, string?];
    /** 각 레벨별 정렬 기준 문자열. 생략 시 levels[i] 사용 */
    sortBy?: [string?, string?, string?, string?];
    crossRefs?: IndexTopicCrossRef[];
  };

  export type IndexMarkerData = {
    id: string;
    topicId: string;
    pageRangeType: IndexPageRangeType;
    /** pageRangeType === 'toNextUseOfStyle'일 때 대상 문단 스타일 이름 */
    pageRangeStyleName?: string;
    /** pageRangeType === 'forNextParagraphs' | 'forNextPages'일 때 카운트 */
    pageRangeCount?: number;
    /** 페이지 번호 문자 스타일 오버라이드 */
    numberStyleOverride?: string;
  };

  export type IndexGenerateOptions = {
    title: string;
    titleStyleName?: string;
    format: 'nested' | 'run-in';
    includeSectionHeadings: boolean;
    includeEmptySections?: boolean;
    sectionHeadingStyleName?: string;
    levelStyleNames?: [string?, string?, string?, string?];
    pageNumberStyleName?: string;
    crossRefStyleName?: string;
    crossRefTopicStyleName?: string;
    separators?: {
      followingTopic?: string;      // 기본 ', '
      betweenPageNumbers?: string;  // 기본 ', '
      betweenEntries?: string;      // 기본 '; ' (Run-in)
      pageRange?: string;           // 기본 '–'
      beforeCrossRef?: string;      // 기본 '. '
      entryEnd?: string;            // 기본 ''
    };
  };
  ```
- **정렬기 (`index-collator.ts`):**
  - 한글 초성 섹션(`ㄱ, ㄴ, ㄷ, ㄹ, ㅁ, ㅂ, ㅅ, ㅇ, ㅈ, ㅊ, ㅋ, ㅌ, ㅍ, ㅎ`), 영문 알파벳 섹션(`A..Z`), 기호/숫자 섹션(`기호` / `숫자`) 판별 및 `sortBy ?? levels[i]` 우선 비교기 구현.

### WU-IDX-2: 색인 수집·페이지 범위 계산·생성 엔진 (`index-engine.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/engine/index-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **핵심 알고리즘:**
  1. 모든 `indexMarkerIds`를 본문 순회하며 `(markerId, startPageIdx, frameId, storyId, blockIdx)` 수집.
  2. `pageRangeType`에 따른 `endPageIdx` 산출:
     - `currentPage`: `endPageIdx = startPageIdx`
     - `toNextStyleChange`: 동일 스토리/프레임에서 `blockIdx + 1`부터 스캔해 유효 `styleName`이 달라지는 직전 문단의 마지막 페이지 인덱스.
     - `toNextUseOfStyle`: `pageRangeStyleName`과 일치하는 다음 문단 직전까지의 페이지.
     - `forNextParagraphs`: `blockIdx + pageRangeCount` 문단 끝 페이지.
     - `forNextPages`: `Math.min(lastPageIdx, startPageIdx + pageRangeCount)`.
     - `toEndOfStory` / `toEndOfDocument`: 스토리 끝 / 문서 끝 페이지.
  3. **연속 페이지 병합 (`mergePageRanges`)**: 동일 토픽 내 페이지 번호 집합 `[10, 11, 12, 15, 16, 16]` → 중복 제거 후 연속 구간 병합 → `10–12, 15–16` (유효 번호 오름차순, `numberStyleOverride`가 다르면 스타일 보존).
  4. `Nested`(계층별 독립 문단) vs `Run-in`(Level 1 문단 뒤에 `;`로 하위 레벨 연결) 조립.
- **검증:** `packages/layout-element/src/engine/index-engine.test.ts` (8종 페이지 범위 유형, 연속 병합, `Nested`/`Run-in`, `See`/`See also`, `Suppress Page Number`).

### WU-IDX-3: 색인 패널 · 다이얼로그 · Preflight · Agent Ops
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`insertIndexMarker`, `updateIndexMarker`, `deleteIndexMarker`, `upsertIndexTopic`, `generateIndex`)
  - [NEW] `packages/layout-editor/src/components/pane/index-pane.tsx` + `index.ts`
  - [NEW] `packages/layout-editor/src/components/dialog/index-reference-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/index-generate-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/index-out-of-date.rule.ts`
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`index.addMarker`, `index.generate`)
- **Undo/Redo 검증:** 마커 삽입/삭제/토픽 편집/색인 생성 모두 1 Undo 스냅샷.

---

## 5. Phase 4 — 각주 / 미주 (Footnotes & Endnotes)

> **가장 정밀한 조판 수학이 요구되는 영역이다.** 반드시 `footnote-layout.ts` 순수 모듈을 통해 반복 수렴 알고리즘으로 구현한다.

### WU-NOTE-1: 데이터 모델 및 번호 매김 엔진 (`note-numbering.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/note.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [NEW] `packages/layout-element/src/engine/note-numbering.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **정확한 타입 정의:**
  ```typescript
  export type NoteNumberingStyle =
    | 'arabic'
    | 'upperRoman'
    | 'lowerRoman'
    | 'upperAlpha'
    | 'lowerAlpha'
    | 'koreanHangul'
    | 'symbols';

  export type FootnoteRestartEvery = 'none' | 'page' | 'spread' | 'section';
  export type EndnoteRestartEvery = 'continuous' | 'story';
  export type NotePrefixSuffixScope = 'none' | 'reference' | 'text' | 'both';
  export type NoteReferencePosition = 'superscript' | 'normal' | 'subscript';

  export type NoteRuleOptions = {
    enabled: boolean;
    weightMm: number;
    style: FrameBorderStyle;
    color: string;
    widthMm?: number;
    leftIndentMm?: number;
    offsetMm: number;
  };

  export type FootnoteOptions = {
    numberingStyle: NoteNumberingStyle;
    startAt: number;
    restartEvery: FootnoteRestartEvery;
    prefix?: string;
    suffix?: string;
    showPrefixSuffixIn?: NotePrefixSuffixScope;
    referencePosition: NoteReferencePosition;
    referenceCharacterStyleName?: string;
    footnoteParagraphStyleName?: string;
    separator: string; // 기본 '\t'
    spanFootnotesAcrossColumns: boolean;
    minGapBeforeFirstFootnoteMm: number;
    spaceBetweenFootnotesMm: number;
    placeEndOfStoryAtBottom: boolean;
    allowSplitFootnotes: boolean;
    ruleAbove: NoteRuleOptions;
    continuationRuleAbove: NoteRuleOptions;
  };

  export type EndnoteOptions = {
    title: string;
    titleStyleName?: string;
    numberingStyle: NoteNumberingStyle;
    startAt: number;
    restartEvery: EndnoteRestartEvery;
    prefix?: string;
    suffix?: string;
    showPrefixSuffixIn?: NotePrefixSuffixScope;
    referencePosition: NoteReferencePosition;
    referenceCharacterStyleName?: string;
    endnoteParagraphStyleName?: string;
    separator: string;
    scope: 'story' | 'document';
  };

  export type NoteItemData = {
    id: string;
    content: string | (string | TextInlineData)[];
    paragraphs?: ParagraphBlockStyle[];
  };
  ```
- **번호 매김 (`note-numbering.ts`):**
  - `number-formatting.ts`를 호출해 `footnoteId → { referenceText, noteText }` 및 `endnoteId → { referenceText, noteText }` 맵을 계산한다.
  - `restartEvery === 'spread'`는 `spread-facing.ts`의 스프레드 행/그룹 계산을 재사용해 동일 스프레드 내에서 연속 번호를 매기고 다음 스프레드에서 `startAt`으로 리셋한다.
- **검증:** `packages/layout-element/src/engine/note-numbering.test.ts`.

### WU-NOTE-2: 반복 수렴 각주 조판 엔진 (`footnote-layout.ts`) & 오버랩 통합
- **파일:**
  - [NEW] `packages/layout-element/src/engine/footnote-layout.ts`
  - [MODIFY] `packages/layout-element/src/engine/text-frame-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **핵심 조판 알고리즘 (근사 금지):**
  1. **사전 참조 치환**: 본문 런 `{ footnoteId }`는 `note-numbering.ts`의 `referenceText`와 `referencePosition`(`superscript` 시 약 58.3% 크기 + 상첨자 베이스라인 오프셋 — InDesign 기본 `58.3% / +33.3%`) 및 `referenceCharacterStyleName`으로 글자 폭을 측정해 조판한다.
  2. **컬럼 단위 반복 수렴 루프 (`solveColumnWithFootnotes`)**:
     - 입력: 컬럼 높이 `H`, 본문 시작 오프셋, 이전 컬럼에서 이월된 분할 각주 잔여분(`carryOverNote?`), 오버랩 장애물(`_computeFreeRegions`).
     - **Pass 1**: 전체 높이 `H`로 본문 줄을 임시 배치한다. 배치된 본문 줄에서 `footnoteId` 목록 `F = [f1, f2, ...]`을 순서대로 수집한다.
     - **Pass 2**: `carryOverNote` + `F`의 각주 텍스트를 `TextFrameEngine` 서브-인스턴스로 조판(너비 = `spanFootnotesAcrossColumns ? frameWidth : columnWidth`, 오버랩 장애물 = 부모 프레임의 `_computeFreeRegions`를 각주 영역 좌표계로 변환해 전달).
     - 각주 총 점유 높이 `H_fn = ruleWeight + minGapBeforeFirstFootnoteMm + Σ(각주 높이) + spaceBetweenFootnotesMm × (n - 1)` 산출.
     - **Pass 3 (수렴 검사)**:
       - `effectiveBodyBottom = H - H_fn`.
       - 본문 줄 중 `bottom > effectiveBodyBottom`인 줄을 제외하고 남은 본문 줄의 `footnoteId` 집합 `F'`를 다시 수집한다.
       - 만약 `F' == F`이고 마지막 각주까지 `H_fn`이 `H - bodyUsedHeight` 안에 들어가면 **수렴 완료**.
       - 만약 어떤 각주 `f_k`의 참조 줄이 `effectiveBodyBottom` 아래로 밀렸다면: `f_k`를 `F`에서 제거하고 다시 Pass 2로 이동한다.
       - **경계 진동 방지**: "본문 줄 `L`을 넣으면 `L` 안의 각주 `f_k` 때문에 `effectiveBodyBottom`이 줄어 `L`이 넘치고, `L`을 빼면 `f_k`가 빠져 공간이 남아 `L`이 다시 들어오는" 진동 케이스가 감지되면, **`L`과 `f_k`를 함께 다음 컬럼/스레드 프레임으로 이월**하고 즉시 수렴 종료한다 (InDesign 동일 동작).
     - **분할 각주 (`allowSplitFootnotes === true`)**:
       - 단일 각주 `f_k`가 남은 공간에 통째로 들어가지 않을 때, 최소 1줄 이상이 들어가면 줄 단위로 분할해 현재 컬럼 하단에 배치하고, 나머지 줄 오프셋(`splitFromLineIdx`)을 다음 컬럼의 `carryOverNote`로 넘겨 `continuationRuleAbove`를 그린다.
  3. **다단 걸침 각주 (`spanFootnotesAcrossColumns === true`)**:
     - 프레임 내 모든 컬럼이 공유하는 하단 각주 밴드 높이를 수렴시켜 모든 컬럼의 하단을 동일하게 축소한다.
- **검증:** `packages/layout-element/src/engine/footnote-layout.test.ts`:
  - 1개/다수 각주 배치 시 본문 하단 축소 및 다음 프레임 밀림 확인
  - 경계 진동 방지(마지막 줄 각주 참조 + 각주 동시 이월) 확인
  - `allowSplitFootnotes: true` 시 다음 컬럼 `continuationRuleAbove` 및 잔여 줄 배치 확인
  - 프레임 하단에 `bounding-box` 이미지 오버랩 시 각주 텍스트가 이미지를 회피하는지 확인
  - `spanFootnotesAcrossColumns: true` 시 다단 하단 통합 배치 확인.

### WU-NOTE-3: DOM 렌더링 · 인라인 각주 편집 · 미주 동기화 · 상호 변환
- **파일:**
  - [MODIFY] `packages/layout-element/src/components/` (컬럼/프레임 렌더러에서 `footnoteArea` 구분선 + 각주 줄 렌더 및 클릭 시 각주 텍스트 편집 포커스 연결)
  - [NEW] `packages/layout-element/src/engine/endnote-sync.ts`
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`insertFootnote`, `insertEndnote`, `updateFootnoteOptions`, `updateEndnoteOptions`, `convertFootnotesToEndnotes`, `convertEndnotesToFootnotes`)
- **구현 상세:**
  - `endnote-sync.ts`: `endnotes`와 본문 참조 순서를 맞춰 `StoryData` (`role: 'endnote'`)를 자동 생성/동기화한다. `scope === 'document'`면 문서 끝 미주 스토리, `scope === 'story'`면 해당 스토리 끝 미주 스토리로 유지한다.
  - `convertFootnotesToEndnotes()` / `convertEndnotesToFootnotes()`: 본문 `footnoteId` ↔ `endnoteId` 치환 + `footnotes[]` ↔ `endnotes[]` 이전을 1 커밋으로 처리한다.
- **검증:** 통합 테스트 — 각주 삽입 → 텍스트 편집 → 미주 변환 → Undo로 각주 복원.

### WU-NOTE-4: `apps/pdf-gen` 각주 출력 100% 패리티
- **파일:**
  - [MODIFY] `packages/layout-element/src/types/print/post-data.type.ts` (`PrintPostData<TextFrameData>`에 `footnoteRules?: PrintPostColumnRule[]` 추가)
  - [MODIFY] `packages/layout-element/src/engine/paragraph-print.ts` (`buildTextFramePrintPostData`에서 각주 구분선 및 각주 줄의 `PrintPostDataChar`·`PrintPostDecoration` 방출)
  - [MODIFY] `apps/pdf-gen/src/document-pdf/render-pdf.ts` (`footnoteRules`를 `drawColumnRules`로 벡터 출력)
- **검증:** `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts` — 구분선 CMYK 스트로크 좌표·각주 텍스트 글리프 위치가 `TextFrameEngine`과 일치함을 단언.

### WU-NOTE-5: 각주/미주 옵션 다이얼로그 · Preflight · Agent Ops
- **파일:**
  - [NEW] `packages/layout-editor/src/components/dialog/footnote-options-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/endnote-options-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/footnote-overset.rule.ts` (미배치/오버셋 각주 경고)
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`footnote.insert`, `footnote.setOptions`, `endnote.insert`, `endnote.setOptions`, `note.convert`)

---

## 6. 단계별 완료 검증 체크리스트

각 Phase 종료 시 그린필드 에이전트는 아래 명령을 **직접 실행**하고 모든 항목이 0 에러로 통과함을 확인한 뒤 다음 Phase로 넘어간다.

1. **엔진 순수성 검증**: `packages/layout-element/src/engine/` 내 신규 파일에 `window`, `document`, `HTMLElement` 참조가 0건인지 확인.
2. **타입 체크**:
   - `packages/layout-element`: `pnpm tsc --noEmit`
   - `packages/dto`: `pnpm tsc --noEmit`
   - `packages/layout-editor`: `pnpm tsc --noEmit`
   - `apps/pdf-gen`: `pnpm tsc --noEmit`
   - `apps/cts/layout`: `pnpm tsc --noEmit`
3. **단위·통합 테스트**:
   - 각 WU에 명시된 신규 테스트 파일 전부 존재 및 `pnpm vitest run {path}` PASS
   - 기존 전체 테스트 `pnpm vitest run` 회귀 0건 확인.
4. **Byte-Identity 검증**: 4대 기능을 전혀 사용하지 않은 기존 CTS 문서 fixture의 `JSON.stringify(normalizeDocumentData(doc))` 및 `extractPostData` 결과가 변경 전과 1바이트도 다르지 않음을 테스트로 고정.


---

## Part II. 장문 기능 에이전트 보상 역연산(op) 구현 계획

> **원본:** `docs/LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md` (2026-12-08)  
> **성격:** 장문 op의 `ApplyResult.inverseOps`를 실행 가능한 보상 배치로 만드는 계획. D-17(클라이언트 히스토리 롤백 권위)을 유지한다.  
> **현행 기준:** 이 Part는 현행이다. Part I의 4대 기능 op 표면을 확장한다.  
> **원문 보존:** 아래는 원문 전체다.  
> **현행 소스 정정:** `footnote.setOptions` 역연산의 separator 기본값은 `DEFAULT_FOOTNOTE_OPTIONS`(=`NORMAL_TAB_CHAR`)에서 읽는다. 원문 코드 스케치의 `"\t"`는 설명용이며, `\t`는 `RIGHT_INDENT_TAB_CHAR`로 쓰지 않는다 — §0.9.10.

# 장문 기능 에이전트 보상 역연산(op) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 장문(각주/미주/목차/색인/상호 참조/텍스트 앵커) op의 **op 표현 가능 역연산** — 에이전트가 `ApplyResult.inverseOps`를 그대로 배치 재제출하여 op 수준으로 되돌릴 수 있게 한다
> **대상 패키지:** `packages/layout-element`(EditManager), `packages/dto`(op 스키마·tool-catalog), `packages/layout-editor`(editor-commands·테스트)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) · [`packages/dto/src/agent/layout-op.response.ts`](../packages/dto/src/agent/layout-op.response.ts) · [`RULES.md`](../RULES.md) · [`docs/ENGINE.md` §29](../packages/layout-element/docs/ENGINE.md)
> **상태:** 2026-12-08 검증 시 확인된 제3 한계(장문 명령 역연산 미표현)의 해소 계획

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **D-17 계약 불변**: `ApplyResult.inverseOps` 복원의 **정식 경로는 여전히 클라이언트 히스토리 롤백**이다. 이 계획은 역연산이 "기록 전용"에서 **실행 가능**이 되게 할 뿐, 스냅샷 undo(`use-editor-history.ts`, `historyId` 소유권 판정)를 대체하지 않는다. `layout-op.response.ts`의 `inverseOps` 주석을 "audit/trace only" → "executable compensation batch (agent may re-submit); client history rollback remains authoritative (D-17)"로 갱신한다.
2. **근사 구현 금지**: "삭제는 prune에 맡긴다"는 식의 우회 금지. 각 remove op는 **본문 토큰 + 레지스트리를 같은 커밋(1 Undo 스냅샷)에서 함께 제거**한다. `EditManager._commitDocumentMutation` 순수 변이 패턴을 그대로 따른다.
3. **중복 구현 금지**: 토큰 제목 제거는 기존 `_mapInlineItemsInDocument`(edit-manager.ts)를 재사용한다. 번호 재매김은 `_renumberAllNoteTokens`, 미주 스토리 동기화는 `syncEndnoteStories`, 미주 원자 정리는 `syncEndnoteStories` 뒤 필요 시 `pruneOrphanedLongDocEntries` 순서를 유지한다. 새 순회를 작성 금지.
4. **RULES.md 준수**: type-first·arrow-first, `exactOptionalPropertyTypes` 조건부 스프레드, `"any"` 금지, `createLogger` 사용, 배럴 규약(새 op는 `layout-op.schema.ts`에만 정의하고 배럴/카탈로그로 노출).
5. **검증 명령** (각 단계 종료 시 수행, 0 에러 확인):
   - `packages/dto`: `pnpm tsc --noEmit` + `pnpm vitest run`
   - `packages/layout-element`: `pnpm tsc --noEmit` + `pnpm vitest run` + `pnpm build` (dist 재빌드 — **사전 승인 필요**, 승인 없으면 layout-editor/pdf-gen 검증은 미완료로 보고)
   - `packages/layout-editor`: `pnpm tsc --noEmit` + `pnpm vitest run`
6. **커밋 금지**: 사용자 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- `packages/layout-editor/src/lib/editor-commands.ts` — 장문 op의 execute 브랜치(행 2899~3054)는 전부 `warnings.push("... inverse is not expressible as ops; client history owns rollback")`만 수행. `inverseOps` 배열(행 1981)은 `frame.move` 등에서만 채워지며 `ApplyResult.inverseOps`로 반환된다(역적용 순서: `unshift` — 배열[0]이 가장 먼저 되돌릴 op).
- `packages/dto/src/agent/layout-op.response.ts` — `ApplyResult = { revision, historyId, appliedOps, inverseOps, warnings, createdIds, deletedIds }`.
- **EditManager에 이미 존재**(`src/edit/edit-manager.ts`): `deleteCrossReference(xrefId)` · `deleteIndexMarker(markerId)` · `deleteIndexMarkersForTopic(topicId)` · `deleteTocStyle(id)` · `deleteCrossReferenceFormat(id)` · `updateFootnoteContent(id, content)` · `updateFootnoteOptions(patch)` · `updateEndnoteOptions(patch)` · `convert*` · `upsertIndexTopicAndInsertMarker` · `_mapInlineItemsInDocument` · `_dropIndexMarkerTokensInDocument` · `_renumberAllNoteTokens`.
- **EditManager에 없음**(이 계획에서 추가): `deleteTextAnchor` · `deleteFootnote` · `deleteEndnote` · `updateEndnoteContent`.
- `layout-op.schema.ts` 행 964: `DESTRUCTIVE_OPS = ["frame.delete", "press", "copy", "requestSave"]`. 제거 계열 신규 op는 여기에 추가해 인간 승인(D-8)을 유지한다.
- `tool-catalog.test.ts` 행 13: `expect(EDITOR_TOOL_SPECS).toHaveLength(53)` — 신규 op 추가 시 갱신.
- `layoutOpTargetIds`(layout-op.schema.ts) — 신규 remove op는 대상 프레임이 없으므로 `[]`.

---

## 2. 역연산 표현 가능성 매트릭스 (이 계획의 산출 범위)

| 원 op | 역연산 | 실행 주체 | 비고 |
|---|---|---|---|
| `anchor.insert` | **`anchor.remove`** (신규) | `EditManager.deleteTextAnchor` (신규) | 크로스 참조가 앵커를 가리키면 `deleteTextAnchor`는 **토큰만 제거하고 레지스트리 남김? NO — 레지스트리에서도 제거**하며, `pruneOrphanedLongDocEntries`와 동일하게 이를 가리키던 `crossReferences`는 유지(unresolved, InDesign 표준) |
| `xref.insert` | **`xref.remove`** (신규) | `EditManager.deleteCrossReference` (기존) | 본문 토큰(stories·페이지·표 셀·tableStories 제거 포함) + 레지스트리 |
| `footnote.insert` | **`footnote.remove`** (신규) | `EditManager.deleteFootnote` (신규) | 토큰 제거 → 재매김 |
| `endnote.insert` | **`endnote.remove`** (신규) | `EditManager.deleteEndnote` (신규) | 토큰 제거 → 재매김 → `syncEndnoteStories` |
| `footnote.setContent` (신규, 선택) | `footnote.setContent(이전 content)` | `updateFootnoteContent` (기존) | execute에서 이전 값을 캡처 |
| `endnote.setContent` (신규) | `endnote.setContent(이전 content)` | `EditManager.updateEndnoteContent` (신규) | 이 문서의 WU-B에서 추가 |
| `index.addMarker` | **`index.removeMarker`** (신규) | `deleteIndexMarker` (기존) | 마커만 제거. `levels` 제공으로 생성된 토픽은 남는다(색인 토픽은 InDesign에서도 독립 엔티티) — 경고 1행 남김 |
| `note.convert` | `note.convert`(반대 방향) | 기존 매서드 | warning 삭제, 역연산 기록 |
| `footnote.setOptions` | `footnote.setOptions(이전 패치)` | 기존 매서드 | execute에서 직전값 캡처 — §4 규칙 참조 |
| `endnote.setOptions` | `endnote.setOptions(이전 패치)` | 기존 매서드 | 동일 |
| `toc.setStyle` | `toc.setStyle(이전 정의)` 또는 **`toc.deleteStyle`** (신규) | `upsertTocStyle`/`deleteTocStyle` (기존) | 이전 정의 존재 여부로 분기 |
| `xref.deleteFormat` (신규, 선택) | **`xref.deleteFormat` → `xref.deleteFormat`으로 복원 불가** — `xref.upsertFormat` (신규) 필요 | | 부분 양방향화: 이 문서 범위에서는 `xref.deleteFormat` 자체가 신규이므로 `upsertCrossReferenceFormat(format)`을 op로도 추가하고 deleteFormat의 역연산은 이전 정의 재업서트로 처리 |
| `toc.generate` / `toc.update` / `index.generate` | 역연산 **미표현 (유지)** | — | 다중 엔티티(스토리+인스턴스+앵커+자동 프레임). 클라이언트 히스토리 롤백 경고 유지 |

역연산이 필요한 원 op가 **동일 배치 내 여러 개**면 `unshift` 규칙(적용 역순)이 자연히 처리한다.

---

## 3. WU-1 — EditManager 신규 매서드 (`packages/layout-element`)

**파일:**
- [MODIFY] `packages/layout-element/src/edit/edit-manager.ts`

### 3.1 `deleteTextAnchor(anchorId)`

```ts
deleteTextAnchor(anchorId: string): boolean {
  return this._commitDocumentMutation((doc) => {
    const existing = doc.textAnchors;
    if (!existing) return null;
    const nextAnchors = existing.filter((a) => a.id !== anchorId);
    if (nextAnchors.length === existing.length) return null;
    const next = this._mapInlineItemsInDocument(doc, (item) =>
      typeof item === "string" || item.textAnchorId !== anchorId ? item : false,
    );
    if (nextAnchors.length > 0) next.textAnchors = nextAnchors;
    else delete next.textAnchors;
    // InDesign 표준: 앵커 삭제 시 이를 가리키던 crossReferences는 유지(unresolved).
    // pruneOrphanedLongDocEntries와 동일 계약이므로 추가 정리 금지.
    return next;
  });
}
```

### 3.2 `deleteFootnote(footnoteId)` / `deleteEndnote(endnoteId)`

```ts
deleteFootnote(footnoteId: string): boolean {
  return this._commitDocumentMutation((doc) => {
    const existing = doc.footnotes;
    if (!existing || !existing.some((f) => f.id === footnoteId)) return null;
    const stripped = this._mapInlineItemsInDocument(doc, (item) =>
      typeof item === "string" || item.footnoteId !== footnoteId ? item : false,
    );
    const nextFootnotes = existing.filter((f) => f.id !== footnoteId);
    const withRegistry: DocumentData = { ...stripped };
    if (nextFootnotes.length > 0) withRegistry.footnotes = nextFootnotes;
    else delete withRegistry.footnotes;
    return this._renumberAllNoteTokens(withRegistry);
  });
}

deleteEndnote(endnoteId: string): boolean {
  // deleteFootnote와 대칭: endnoteId 토큰 제거 + endnotes 필터 + 재매김 + syncEndnoteStories
  return this._commitDocumentMutation((doc) => {
    const existing = doc.endnotes;
    if (!existing || !existing.some((e) => e.id === endnoteId)) return null;
    const stripped = this._mapInlineItemsInDocument(doc, (item) =>
      typeof item === "string" || item.endnoteId !== endnoteId ? item : false,
    );
    const nextEndnotes = existing.filter((e) => e.id !== endnoteId);
    const withRegistry: DocumentData = { ...stripped };
    if (nextEndnotes.length > 0) withRegistry.endnotes = nextEndnotes;
    else delete withRegistry.endnotes;
    const renumbered = this._renumberAllNoteTokens(withRegistry);
    return syncEndnoteStories(renumbered);
  });
}
```

- 토큰 제거로 미주 참조가 모두 사라지면 `syncEndnoteStories`가 빈 `role: 'endnote'` 스토리를 제거한다(기존 계약, byte-identical).
- **주의**: `_mapInlineItemsInDocument`의 `mapItem`에서 `false` 반환 시 해당 항목 생략 — 참조 표시 문자열("1" 등) 런이 통째로 사라지는 것이 의도다(각주 삭제 = 참조 기호 삭제).

### 3.3 `updateEndnoteContent(endnoteId, content)`

```ts
updateEndnoteContent(endnoteId: string, content: string | (string | TextInlineData)[]): boolean {
  return this._commitDocumentMutation((doc) => {
    const ens = doc.endnotes ?? [];
    if (!ens.some((e) => e.id === endnoteId)) return null;
    const next = {
      ...doc,
      endnotes: ens.map((e) => (e.id === endnoteId ? { ...e, content } : e)),
    };
    return syncEndnoteStories(this._renumberAllNoteTokens(next));
  });
}
```

### 3.4 검증

- [NEW] `packages/layout-element/src/edit/long-doc-remove.test.ts`:
  1. `insertCrossReference → deleteCrossReference(created.id)` 후 본문 토큰·레지스트리 소멸(1 커밋 — `documentMutation` 이벤트 1회 단언).
  2. `insertTextAnchor → deleteTextAnchor` 후 `textAnchors` 소멸, 이 앵커를 가리키던 `crossReferences`는 **유지**.
  3. `insertFootnote ×2 → deleteFootnote(첫 번째)` 후 남은 참조가 "1"로 재매김(토큰 `content`에 반영).
  4. `insertEndnote ×1 → deleteEndnote` 후 `role:'endnote'` 스토리 제거(stories에 endnote role 없음).
  5. `updateEndnoteContent` 후 미주 스토리 content 반영 + 번호 유지.
  - 테스트 호스트 구성은 기존 `src/engine/footnote-reflow.test.ts`의 `createAndLayoutDocEngine` 패턴 참조. DOM 요소(`x-layout-document` 트리) 필요 → jsdom 환경(vitest config 없으면 기존 edit-layer 테스트의 문서 마운트 패턴 — `src/edit/thread-empty-frame-focus.test.ts` 상단 참조)으로 `LayoutDocumentElement` 마운트 + `EditManager` 접근.
  - Undo 단일 스냅샷: 각 작업 후 `host.data`와 복원 전 `structuredClone` 비교 불필요 — `documentMutation` 리스너 카운트(1회)로 충분.

---

## 4. WU-2 — DTO 신규 op (`packages/dto`)

**파일:**
- [MODIFY] `packages/dto/src/agent/layout-op.schema.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.ts`
- [MODIFY] `packages/dto/src/agent/layout-op.response.ts` (`inverseOps` 주석 갱신)
- [MODIFY] `packages/dto/src/agent/layout-op.schema.test.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.test.ts`

### 4.1 스키마 정의 (정확 코드)

```ts
export const AnchorRemoveOpSchema = z.object({
  op: z.literal("anchor.remove"),
  anchorId: z.string().min(1),
});

export const XrefRemoveOpSchema = z.object({
  op: z.literal("xref.remove"),
  xrefId: z.string().min(1),
});

export const FootnoteRemoveOpSchema = z.object({
  op: z.literal("footnote.remove"),
  footnoteId: z.string().min(1),
});

export const EndnoteRemoveOpSchema = z.object({
  op: z.literal("endnote.remove"),
  endnoteId: z.string().min(1),
});

export const FootnoteSetContentOpSchema = z.object({
  op: z.literal("footnote.setContent"),
  footnoteId: z.string().min(1),
  content: z.string(),
});

export const EndnoteSetContentOpSchema = z.object({
  op: z.literal("endnote.setContent"),
  endnoteId: z.string().min(1),
  content: z.string(),
});

export const IndexRemoveMarkerOpSchema = z.object({
  op: z.literal("index.removeMarker"),
  markerId: z.string().min(1),
});

export const TocDeleteStyleOpSchema = z.object({
  op: z.literal("toc.deleteStyle"),
  tocStyleId: z.string().min(1),
});

export const XrefDeleteFormatOpSchema = z.object({
  op: z.literal("xref.deleteFormat"),
  formatId: z.string().min(1),
});
```

- `LayoutOpSchema` discriminatedUnion에 9개 추가. `layoutOpTargetIds`: 전부 `[]`.
- **Params 스키마**(`tool-catalog.ts`): `export const AnchorRemoveParamsSchema = AnchorRemoveOpSchema.omit({ op: true });` … 9개 동일 패턴.
- **EDITOR_TOOL_SPECS** 추가(이름/게이트):

| tool name | op | paramsSchema | featureGate |
|---|---|---|---|
| `layout.anchor.remove` | `anchor.remove` | AnchorRemoveParamsSchema | crossReferences |
| `layout.xref.remove` | `xref.remove` | XrefRemoveParamsSchema | crossReferences |
| `layout.footnote.remove` | `footnote.remove` | FootnoteRemoveParamsSchema | footnotes |
| `layout.endnote.remove` | `endnote.remove` | EndnoteRemoveParamsSchema | footnotes |
| `layout.footnote.setContent` | `footnote.setContent` | FootnoteSetContentParamsSchema | footnotes |
| `layout.endnote.setContent` | `endnote.setContent` | EndnoteSetContentParamsSchema | footnotes |
| `layout.index.removeMarker` | `index.removeMarker` | IndexRemoveMarkerParamsSchema | index |
| `layout.toc.deleteStyle` | `toc.deleteStyle` | TocDeleteStyleParamsSchema | toc |
| `layout.xref.deleteFormat` | `xref.deleteFormat` | XrefDeleteFormatParamsSchema | crossReferences |

- **DESTRUCTIVE_OPS**: `"anchor.remove", "xref.remove", "footnote.remove", "endnote.remove", "index.removeMarker", "toc.deleteStyle", "xref.deleteFormat"` 추가(`frame.delete` 선례 — 콘텐츠 파괴 = D-8 인간 승인). `*.setContent`·`note.convert`는 편집계라 제외.
- **타입 내보내기**: 각 스키마에 `z.infer` 타입 + JSDoc 1행(기존 형식 `/** Parsed \`anchor.remove\` op. */`).
- `layout-op.response.ts` `inverseOps` 주석 갱신(§0.1).

### 4.2 검증

- `layout-op.schema.test.ts`: 각 신규 op의 parse 성공 + id 공백/누락 실패.
- `tool-catalog.test.ts`: 카운트 `53 → 62`(신규 9), 고유 이름 검증, `featureGate` 검증(스펙의 featureGate가 EditorFeatureFlag 유니언에 존재).

---

## 5. WU-3 — editor-commands 역연산 배선 (`packages/layout-editor`)

**파일:**
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.ts`
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`

### 5.1 Preflight(검증) 분기

신규 op 9개의 `PlannedOp` 유니언 추가:

```ts
| { kind: "anchorRemove"; op: AnchorRemoveOp }
| { kind: "xrefRemove"; op: XrefRemoveOp }
| { kind: "footnoteRemove"; op: FootnoteRemoveOp }
| { kind: "endnoteRemove"; op: EndnoteRemoveOp }
| { kind: "footnoteSetContent"; op: FootnoteSetContentOp }
| { kind: "endnoteSetContent"; op: EndnoteSetContentOp }
| { kind: "indexRemoveMarker"; op: IndexRemoveMarkerOp }
| { kind: "tocDeleteStyle"; op: TocDeleteStyleOp }
| { kind: "xrefDeleteFormat"; op: XrefDeleteFormatOp }
```

preflight 스위치(기존 `case "anchor.insert"` 위치)에 추가 — **대상 존재 검증**:

- `anchorRemove`: `(deps.element.data.textAnchors ?? []).some(a => a.id === op.anchorId)` 아니면 `fail(OP_INVALID, "Unknown text anchor")`.
- `xrefRemove`: `(doc.crossReferences ?? [])` 검증.
- `footnoteRemove`: `(doc.footnotes ?? [])` 검증. `endnoteRemove`: `(doc.endnotes ?? [])`.
- `footnoteSetContent`/`endnoteSetContent`: 대상 존재 + content 유효(문자열 — 항상 참).
- `indexRemoveMarker`: `(doc.indexMarkers ?? [])`.
- `tocDeleteStyle`: `(doc.tocStyles ?? [])`.
- `xrefDeleteFormat`: `(doc.crossReferenceFormats ?? [])`.

### 5.2 Execute 분기 (정확 코드)

기존 장문 브랜치의 warning 제거와 병행한다. **캡처 규칙**: execute에서 문서 직접 읽기는 `readElementDataSafe`/`readPageDataFlushed(deps.element)` 사용(기존 `xref.insert`의 `deps.element.data` 사용 패턴과 동일 — 배치 시작 직후 상태).

```ts
case "anchorRemove": {
  const ok = deps.manager.deleteTextAnchor(item.op.anchorId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown text anchor: ${item.op.anchorId}`); break; }
  break;
}
case "xrefRemove": {
  const ok = deps.manager.deleteCrossReference(item.op.xrefId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown cross-reference: ${item.op.xrefId}`); break; }
  break;
}
case "footnoteRemove": {
  const ok = deps.manager.deleteFootnote(item.op.footnoteId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown footnote: ${item.op.footnoteId}`); break; }
  break;
}
case "endnoteRemove": {
  const ok = deps.manager.deleteEndnote(item.op.endnoteId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown endnote: ${item.op.endnoteId}`); break; }
  break;
}
case "footnoteSetContent": {
  const ok = deps.manager.updateFootnoteContent(item.op.footnoteId, item.op.content);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown footnote: ${item.op.footnoteId}`); break; }
  break;
}
case "endnoteSetContent": {
  const ok = deps.manager.updateEndnoteContent(item.op.endnoteId, item.op.content);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown endnote: ${item.op.endnoteId}`); break; }
  break;
}
case "indexRemoveMarker": {
  const ok = deps.manager.deleteIndexMarker(item.op.markerId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown index marker: ${item.op.markerId}`); break; }
  break;
}
case "tocDeleteStyle": {
  const ok = deps.manager.deleteTocStyle(item.op.tocStyleId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown TOC style: ${item.op.tocStyleId}`); break; }
  break;
}
case "xrefDeleteFormat": {
  const ok = deps.manager.deleteCrossReferenceFormat(item.op.formatId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown cross-reference format: ${item.op.formatId}`); break; }
  break;
}
```

`deleteCrossReference` 등의 반환값은 `boolean` — 현재 몇몇 기존 메서드가 `boolean`을 반환하므로 그대로 사용. `void` 반환인 경우(확인 후) 구현에서 boolean을 반환하도록 EditManager 서명을 통일한다(계획이 요구하는 규약: 삭제 계열은 모두 `boolean`).

### 5.3 원 op 측 역연산 기록 (기존 브랜치 수정)

`createdIds`에 id를 push한 **직후** 역연산을 `inverseOps.unshift(...)`로 기록한다. warning은 표현 가능해졌으므로 **삭제**:

| 기존 execute 브랜치 | 추가 코드 (manager 호출 직후) |
|---|---|
| `anchorInsert` | `inverseOps.unshift({ op: "anchor.remove", anchorId: created.id });` (`created.textAnchorId` 아니라 `anchor.id`) — `insertTextAnchor` 반환 `TextAnchorData` |
| `xrefInsert` | `inverseOps.unshift({ op: "xref.remove", xrefId: xref.id });` (createdIds에 push된 것과 동일 id) |
| `footnoteInsert` | `inverseOps.unshift({ op: "footnote.remove", footnoteId: insertedNote.id });` |
| `endnoteInsert` | `inverseOps.unshift({ op: "endnote.remove", endnoteId: insertedNote.id });` |
| `indexAddMarker` | `inverseOps.unshift({ op: "index.removeMarker", markerId: marker.id });` + **경고 1행 유지**: `"index.addMarker inverse removes only the marker; a topic supplied via levels remains"` (원자적 경로 `upsertIndexTopicAndInsertMarker` 사용 중 — 마커 id 반환 동일) |

주의: `createdIds`에 이미 push된 id와 역연산의 id는 동일해야 한다. `anchorInsert`의 현재 실행부가 `createdIds.push(anchor.id)`인지 확인(`insertTextAnchor` 반환값의 `id`).

### 5.4 setOptions/toc.setStyle/note.convert 역연산 (이전값 캡처)

execute에서 **적용 직전** 문서를 읽어 이전 패치를 구성한다:

```ts
const prevFootnotePatch = (patch: FootnoteSetOptionsOp): FootnoteSetOptionsOp => {
  const current = readPageDataFlushed(deps.element).footnoteOptions; // 존재하지 않으면 DEFAULT_FOOTNOTE_OPTIONS 기준
  const base = current ?? DEFAULT_FOOTNOTE_OPTIONS; // 'layout-element/react'에서 타입 임포트
  const pickPair = <K extends keyof FootnoteSetOptionsOp>(key: K):
    FootnoteSetOptionsOp[K] extends undefined ? never : { [P in K]: FootnoteSetOptionsOp[P] } | undefined =>
    (patch[key] !== undefined ? { [key]: (base as Record<string, unknown>)[key as string] } : undefined) as never;
  return { /* 개별 필드 병합 */ };
};
```

— 위 제네릭 대신 **명시적 필드 나열**로 구현한다(RULES type-safe 우선):

```ts
const makeFootnoteInverse = (patch: FootnoteSetOptionsOp, base: Partial<FootnoteOptions>): LayoutOp => ({
  op: "footnote.setOptions",
  ...(patch.numberingStyle !== undefined && { numberingStyle: base.numberingStyle ?? "arabic" }),
  ...(patch.startAt !== undefined && { startAt: base.startAt ?? 1 }),
  ...(patch.restartEvery !== undefined && { restartEvery: base.restartEvery ?? "none" }),
  ...(patch.prefix !== undefined && { prefix: base.prefix ?? "" }),
  ...(patch.suffix !== undefined && { suffix: base.suffix ?? "" }),
  ...(patch.showPrefixSuffixIn !== undefined && { showPrefixSuffixIn: base.showPrefixSuffixIn ?? "none" }),
  ...(patch.referencePosition !== undefined && { referencePosition: base.referencePosition ?? "superscript" }),
  ...(patch.separator !== undefined && { separator: base.separator ?? "\t" }),
  ...(patch.spanFootnotesAcrossColumns !== undefined && { spanFootnotesAcrossColumns: base.spanFootnotesAcrossColumns ?? true }),
  ...(patch.allowSplitFootnotes !== undefined && { allowSplitFootnotes: base.allowSplitFootnotes ?? true }),
} as LayoutOp);
```

- `prefix`/`suffix`의 "미설정" 표현은 `""` 관례(`EditManager.updateFootnoteOptions`의 `if (nextOpts.prefix === "") delete nextOpts.prefix;`)를 따른다.
- 참조 기본값은 **`DEFAULT_FOOTNOTE_OPTIONS`/`DEFAULT_ENDNOTE_OPTIONS`에서 읽는다**(매직 값 금지 — 위 표기는 설명용).
- `noteConvert`: `warnings.push`를 삭제하고 `inverseOps.unshift({ op: "note.convert", direction: item.op.direction === "footnotesToEndnotes" ? "endnotesToFootnotes" : "footnotesToEndnotes" })`.
- `tocSetStyle`: prev = `docs.tocStyles.find(s => s.id === op.id)` → 존재하면 `inverseOps.unshift({ op: "toc.setStyle", ...prev })`(prev 객체에 `deleteTocStyle`의 delete 경로는 필요 없음 — setStyle이 존재하지 않으면 생성이므로 prev 존재 시 setStyle-prev로 충분), **prev 부재 시** `inverseOps.unshift({ op: "toc.deleteStyle", tocStyleId: item.op.id })`.
- `footnoteSetContent`/`endnoteSetContent`/`xrefDeleteFormat`/`tocDeleteStyle`/`indexRemoveMarker`/각 remove 원 op의 역연산: 원 op가 새 op이므로 여기서는 배선 불필요(에이전트는 `createdIds` 없이 id를 알고 재제출 가능 — insert의 inverse로 충분).
- **유지되는 경고**(기존 그대로): `tocGenerate`, `tocUpdate`, `indexGenerate` — "inverse is not expressible as ops; client history owns rollback".

### 5.5 검증

- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`:
  1. **xref 삽입→역연산 배치**: `applyLayoutOps([{ op: "xref.insert", ... }])`의 `result.inverseOps[0]`가 `{ op: "xref.remove", xrefId: created.id }` — 이를 두 번째 `applyLayoutOps`에 재제출하면 본문 토큰·레지스트리 소멸 + `deletedIds` 비어도 문장 수 0이 아니라는 등 문서 단언은 `deps.element.data` 기준.
  2. **footnote 삽입×2 → remove 첫 번째**: 재매김 후 남은 참조 `content === "1"`.
  3. **anchor 삽입→remove**: crossReference가 앵커를 가리키면 unresolved 유지.
  4. **note.convert 왕복**: `footnotesToEndnotes` → 역연산 배치 → footnotes 복원(토큰 `footnoteId` 복귀).
  5. **setOptions 이전 패치**: `footnote.setOptions({ prefix: "[" })` 후 역연산 배치 → prefix 소멸(content에 접두사 없음).
  6. **toc.setStyle 신규 → toc.deleteStyle 역연산**.
  7. **DESTRUCTIVE_OPS 승인 흐름**: agent 모드에서 `xref.remove`가 D-8 승인 요구 — 기존 destructive 테스트 패턴 참조(`layout-session-policy.test.ts` 또는 destructive 관련 기존 케이스).
- 기존 테스트 수정: "inverse is not expressible" 경고를 단언한 케이스가 있다면 expressible로 갱신(경고 제거분).

---

## 6. 완료 체크리스트 (전 단계 통과 시에만 완료 선언)

1. [ ] `packages/dto`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(카운트 갱신 포함)
2. [ ] `packages/layout-element`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과, `long-doc-remove.test.ts` 신규 PASS — **dist 재빌드는 승인 후**
3. [ ] `packages/layout-editor`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(editor-commands 신규 케이스 PASS)
4. [ ] `apps/pdf-gen`·`apps/cts/layout`: `pnpm tsc --noEmit` 0 에러(dist 재빌드 후)
5. [ ] byte-identity: 피처 미사용 문서에서 신규 op가 아무 키도 추가하지 않음 — 기존 `long-doc-byte-identity.test.ts` 통과 유지
6. [ ] `ApplyResult.inverseOps` 문서 주석 갱신 완료
7. [ ] 커밋: 사용자 명시 요청 시에만, Conventional Commits(`feat(long-doc): add agent compensating inverse ops`)

## 7. 금지 사항

- `toc.generate`/`toc.update`/`index.generate`를 억지로 op-역연산화 금지(다중 엔티티 — 클라이언트 히스토리 경고 유지).
- 역연산 배치 적용 시 새 스냅샷 push를 억제하거나 히스토리를 조작하는 금지(D-17 계약) — 보상 배치도 정상 커밋(1 스냅샷)이다. 라벨은 `AI: Undo (compensation)` 권장(`applyLayoutOps`의 `intent` 인자로 에이전트가 넘기므로, `applyOpsFromInverse` 헬퍼를 둘 필요 없음 — 클라이언트가 intent를 직접 넘긴다).
- EditManager에 `EditManagerEventType` 변화 없음(신규 이벤트 없음) — `_commitDocumentMutation` 재사용.


---

## Part III. 각주 본문 편집 다이얼로그 고도화(런 보존 편집) 구현 계획

> **원본:** `docs/FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md` (2026-12-08)  
> **성격:** 다이얼로그에서 각주 본문을 평문으로 저장할 때 인라인 런(문자 스타일·원자 토큰)을 보존하는 계획.  
> **현행 기준:** WU-A(순수 스플라이스 헬퍼)와 WU-B(다이얼로그 연결)는 현행이다. WU-C(미주 본문 편집 지원)는 Part V §3.1에서 구체화·완료되었다.  
> **원문 보존:** 아래는 원문에서 WU-C 절만 생략하고, 그 위치에 후속 포인터를 둔 것이다. 나머지는 원문 그대로다.

# 각주 본문 편집 다이얼로그 고도화(런 보존 편집) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 텍스트 편집 다이얼로그에서 각주 본문 편집 시 **인라인 런(문자 스타일·원자 토큰)이 보존되는 편집** — 변경된 범위만 스플라이스하고 나머지 런은 원본 참조 유지
> **대상 패키지:** `packages/layout-element`(신규 순수 헬퍼 + edit 배럴 노출), `packages/layout-editor`(다이얼로그 연결)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) WU-NOTE-3 · [`docs/LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md`](./LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md)(`endnote.setContent` 선결 관계) · `packages/layout-element/src/edit/run-map.ts`(2026-12-08 원자 토큰 패치 포함)
> **상태:** 2026-12-08 검증 시 문서화된 제2 한계(각주 본문 편집 = 클릭→다이얼로그, 평문 저장)의 해소 계획. **InDesign식 인컨텍스트 편집(각주 본문을 스토리 흐름의 편집 표면으로 통합)은 별도 대형 기능으로 본 계획 범위 밖** — 본 계획은 다이얼로그 고도화까지.
> **전제:** `packages/layout-element` `pnpm build`(dist)는 승인 필요 — edit 배럴에 run-map 노출이 추가되기 때문.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **중복 구현 금지(최우선)**: 스플라이스 수학은 `packages/layout-element/src/edit/run-map.ts`의 기존 유틸을 **전부 재사용**한다. 새 run 맵·스타일 해석·평문 매핑을 작성하지 않는다:
   - `inlineToPlain(content)` → `{ text, runMap }` — 평문과 런 맵
   - `deleteTextFromInline(content, start, length)` · `insertTextIntoInline(content, offset, text)` — **타이핑 경로와 동일 조합**(text-edit-controller의 `_applyTyping` 조합)으로, 컨텐츠 단계에서 런 경계 스플라이스·경계 스타일 승계가 이미 구현되어 있다
   - `spliceParagraphBlocks(paragraphs, plainBefore, start, deleteLen, insertText)` — `\n` 문단 블록 스플라이스
   - (참고) `spliceRunMapWithRemovedTokens` — 원자 토큰 경계 클린 삭제가 필요해지는 확장용 예비(이 계획 범위에서는 위 3개 조합으로 충분하다 — 컨트롤러 타이핑과 동일 조합)
2. **엔진-우선**: 스플라이스 헬퍼는 `packages/layout-element/src/edit/`에 DOM-free로 두고(문자열+런만 접지), 다이얼로그는 결과를 소비만 한다. React/앱 계층에 런 조작 금지.
3. **무변경 보존**: `nextText === prevText`이면 반드시 `null` 반환(입력 `content` 배열 **원본 참조 유지**) — 기존 `footnote-edit-dialog.tsx`의 무변경 가드(2026-12-08 추가)는 이 `null`로 교체해 일관화한다.
4. **RULES.md**: type-first·arrow-first·조건부 스프레드·`any` 금지·명시적 반환 타입. 배럴 규약은 `src/edit/index.ts`에 `export * from "./run-map";` 한 줄 추가로 충분(형제 모듈 일괄 집계 — 기존 패턴).
5. **검증 명령**: `packages/layout-element` `pnpm tsc --noEmit` + `pnpm vitest run` + `pnpm build`(**승인**, 배럴 변경이 dist에 반영돼야 layout-editor가 신규 헬퍼를 임포트 가능). `packages/layout-editor` `pnpm tsc --noEmit` + `pnpm vitest run`. 커밋은 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- `packages/layout-editor/src/components/dialog/footnote-edit-dialog.tsx` — footnote 전용: `useMemo`로 `pageData.footnotes`에서 노트 조회, `text` 상태에 **평문**(런 `content` 이어붙임), `handleSave`는 `text === currentPlain`이면 닫기(무변경 가드), 그 외 `updateFootnoteContent(footnoteId, text)` — 이 때 **런 정보 전부 소실**.
- `EditManager.updateFootnoteContent(id, content)`(`src/edit/edit-manager.ts`) — 1 커밋 변이. 미주용 `updateEndnoteContent`은 없음 → [`LONG_DOC_AGENT_INVERSE_OPS` 계획](./LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md) WU-1에서 신규追加 예정(이 계획 WU-C에서 소비).
- `NoteItemData = { id, content: string | (string | TextInlineData)[], paragraphs?: ParagraphBlockStyle[] }`.
- `run-map.ts`는 `src/edit/` 소속이며 `edit/index.ts` 배럴은 `export * from "./find-replace"` 등 형제 모듈은 집계하되 **run-map은 타입만 노출**(`export type { NumericInlineMetricField }`).
- 패키지 진입점 `src/index.ts`는 `export * from "./edit"`(1:5) — 즉 edit 배럴에 노출된 심벌은 `layout-element`(및 `/react`)로 layout-editor에서 임포트 가능.

---

## 2. 목표 (완료 판정 기준)

- **G1**: 본문 편집에서 변경되지 않은 인라인 런은 **원본 객체 보존**(문자 스타일·characterStyleName·variable 등 유지).
- **G2**: 런 경계 밖에서의 타이핑은 타이핑 컨트롤러와 동일하게 **경계 런의 스타일을 승계**받아 삽입된다(붙여넣기 스타일 기대치와 일관).
- **G3**: 각주 참조 토큰(`footnoteId` 런)이 편집 경계와 겹치면 **토큰은 원자적으로 제거/유지**된다(부분 스플라이스 금지). (참조 토큰은 노트 본문에 존재하지 않는 것이 정상이므로 실전에서는 보통 미해당 — 안전망으로 규정)
- **G4**: `\n`을 넣거나 지우면 `paragraphs` 블록이 기존 `spliceParagraphBlocks` 규약으로 스플라이스된다(문단 스타일 보존).
- **G5**: 미주 편집 경로도 동일 헬퍼를 쓴다(`EndnoteSetContent`/`updateEndnoteContent` — 역연산 계획 WU-1 선결).

---

## 3. WU-A — 순수 스플라이스 헬퍼 (`packages/layout-element`)

**파일:**
- [NEW] `packages/layout-element/src/edit/note-content-splice.ts`
- [MODIFY] `packages/layout-element/src/edit/index.ts` (배럴: `export * from "./run-map";` + `export * from "./note-content-splice";` 추가)

```ts
/**
 * 각주/미주 본문을 평문 편집 결과로 스플라이스한다.
 * 변경 범위만 insert/delete하고 나머지 런은 원본 참조를 유지한다 (타이핑 조합 재사용).
 */
export const spliceNoteContent = (
  note: { content: string | (string | TextInlineData)[]; paragraphs?: ParagraphBlockStyle[] },
  nextText: string,
): { content: string | (string | TextInlineData)[]; paragraphs?: ParagraphBlockStyle[] } | null => {
  const { text: prevPlain } = inlineToPlain(
    Array.isArray(note.content) ? note.content : [note.content],
  );
  if (prevPlain === nextText) return null;

  // 첫/마지막 공통 접두·접미 산출 (로컬 순수 로직 — O(n))
  let prefix = 0;
  const maxPrefix = Math.min(prevPlain.length, nextText.length);
  while (prefix < maxPrefix && prevPlain[prefix] === nextText[prefix]) prefix++;
  let suffix = 0;
  const maxSuffix = Math.min(prevPlain.length - prefix, nextText.length - prefix);
  while (
    suffix < maxSuffix &&
    prevPlain[prevPlain.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
  ) suffix++;

  const delStart = prefix;
  const delLen = prevPlain.length - prefix - suffix;
  const insertText = nextText.slice(prefix, nextText.length - suffix);

  const base = Array.isArray(note.content) ? note.content : [note.content];
  const afterDelete =
    delLen > 0 ? deleteTextFromInline(base, delStart, delLen) : base;
  const nextContent =
    insertText.length > 0
      ? insertTextIntoInline(afterDelete, delStart, insertText)
      : afterDelete;

  const paragraphsChanged =
    countNewlines(prevPlain) !== countNewlines(nextText);
  const nextParagraphs =
    paragraphsChanged && note.paragraphs
      ? spliceParagraphBlocks(note.paragraphs, prevPlain, delStart, delLen, insertText)
      : note.paragraphs;

  return {
    content: nextContent,
    ...(nextParagraphs !== undefined && { paragraphs: nextParagraphs }),
  };
};

const countNewlines = (s: string): number => {
  let n = 0;
  for (const ch of s) if (ch === "\n") n++;
  return n;
};
```

- **`spliceParagraphBlocks`의 4인자 순서는 기존 export**(run-map.ts 1140행 근처)와 동일해야 한다 — 구현 전 시그니처 확인(`(paragraphs, plainBefore, start, deleteLen, insertText)`).
- 반환 `paragraphs`가 빈 배열이 되는 케이스(모든 문단 제거)도 그대로 반영(`[]`는 유효).

### 3.1 검증

- [NEW] `packages/layout-element/src/edit/note-content-splice.test.ts`:
  1. 미변경 → `null`(원본 참조 동일성 포함).
  2. 중간 삽입: `["가"]`, `"중간", { content: "볼드", textInlineStyle: { fontWeight: 700 } }`, `"다"]` 본문에서 뒤쪽 평문을 편집 → 진한 런 원본 객체 유지(`toBe` 참조 단언).
  3. 런 경계 승계: 일반 평문 끝에 삽입 → 삽입 텍스트가 일반 스타일로 들어가고 기존 런 불변(G2).
  4. 원자 경계: `{ content: SENTINEL, footnoteId: "fn-1" }` 런을 관통하는 범위 삭제 → 토큰 **통째로 제거**(부분 스플라이스 없음 — G3; run-map 원자 규약 재확인).
  5. `\n` 삽입/삭제 시 `paragraphs` 스플라이스(문단 스타일 보존).

---

## 4. WU-B — 다이얼로그 연결 (`packages/layout-editor`)

**파일:**
- [MODIFY] `packages/layout-editor/src/components/dialog/footnote-edit-dialog.tsx`
- [MODIFY] `packages/layout-editor/src/components/dialog/long-doc-ui.test.tsx`

변경:

```tsx
const handleSave = (): void => {
  if (!footnoteId || !note) return;
  const spliced = spliceNoteContent(note, text);
  if (spliced === null) {
    onOpenChange(false); // 무변경 — 입력 content 배열 원본 유지
    return;
  }
  editManager?.updateFootnoteContent(
    footnoteId,
    spliced.content,
    ...(spliced.paragraphs !== undefined ? [{ paragraphs: spliced.paragraphs }] : []),
  );
  onOpenChange(false);
};
```

- `EditManager.updateFootnoteContent` 시그니처 확장(기존 `updateFootnoteContent(id, content)`에 3번째 선택 인자 `paragraphs?: ParagraphBlockStyle[]`):
  ```ts
  updateFootnoteContent(
    footnoteId: string,
    content: string | (string | TextInlineData)[],
    paragraphs?: ParagraphBlockStyle[],
  ): boolean
  ```
  — paragraphs가 전달되고 현재 노트의 `paragraphs`와 다를 때만 `{ ...f, paragraphs }` 반영(전달 없으면 기존 참조 유지 — omit-when-unchanged).
- `spliceNoteContent` 임포트: `import { spliceNoteContent } from 'layout-element';`
- 기존 무변경 가드(직접 plain 비교)는 splice의 `null` 반환으로 일원화한다.

### 4.1 검증

- [MODIFY] `packages/layout-editor/src/components/dialog/long-doc-ui.test.tsx`:
  1. 리치 노트(content에 굵은 런 포함)로 `FootnoteEditDialog` 렌더 → textarea 값이 평문(런 이어붙임) → 텍스트 편집 후 저장 → `updateFootnoteContent` 호출 인자가 **변경되지 않은 런을 원본 보존**하는지(jsdom에서 배열 깊은 비교 + 원본 참조 단언).
  2. 무변경 저장 → update 호출 없음.

---


> **통합 메모 (후속 기준):** 아래 WU-C(미주 본문 편집 지원)는 후속
> `NOTE_EDITING_COMPLETION_IMPLEMENTATION_PLAN.md` WU-1(Part V §3.1)에서
> `FootnoteEditDialog(noteKind)`·`updateEndnoteContent`·미주 목록 진입 UX로
> 구체화·완료되었다. 중복을 피하기 위해 원문 §5 본문은 여기서 생략하고,
> 현행 계약은 Part V §3.1을 기준으로 한다.


## 6. 위험 및 금지 사항

- **금지**: `insertTextIntoInline`/`deleteTextFromInline`의 동작 변경(기존 타이핑 경로가 의존), 새 run 맵 구현, React 컴포넌트에서 런 직접 조작, `text` 상태를 런 배열로 만들기(평문 textarea 유지 — G의 핵심), 배럴에 run-map 노출 없이 layout-editor에서 심바 경로 임포트(deep import 금지).
- 런 승계 기대치는 **컨트롤러 타이핑과 일치**해야 한다(같은 조합 사용이 보장) — 3.1-3 케이스가 이를 고정한다.
- `dist` 재빌드 전 layout-editor 빌드는 신규 헬퍼를 못 찾는다 — 순서: layout-element 수정·테스트 → **승인 후 build** → layout-editor 수정·테스트.

## 7. 완료 체크리스트

1. [ ] `packages/layout-element` tsc 0 → vitest 전체 통과(note-content-splice 5케이스 포함) → **승인 후 `pnpm build`**
2. [ ] `packages/layout-editor` tsc 0 → vitest 전체 통과(다이얼로그 케이스 포함)
3. [ ] 무변경/스타일 보존/원자 경계/문단 케이스 전부 PASS
4. [ ] 역연산 계획과 중복 없음 확인(`endnote.setContent` op는 역연산 계획 소관, 본 계획은 매서드 확장만 언급)
5. [ ] 커밋은 사용자 명시 요청 시에만


---

## Part IV. 각주 본문 인컨텍스트 편집(InDesign식) 1차 구현 계획

> **원본:** `docs/FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md` (2026-12-08)  
> **성격:** 각주 영역을 다이얼로그 없이 직접 클릭·타이핑·선택·IME로 편집하는 1차 계획. 엔진 glyph 오프셋·히트테스트·세션·DOM 연결을 설계한다.  
> **현행 기준:** 엔진 WU-A(glyph `sourceOffset`)·WU-B(히트/커서 rect)는 현행 기반이다. WU-C(NoteTextController)·WU-D(DOM/호스트)는 1차 구현 이력이며, 내부 편집 루틴의 최종 방향은 Part IX다. WU-E(분할 각주 교차 블록)·WU-F(각주 본문 서식)는 Part V §3.2·§3.3에서 구체화·완료되었다.  
> **원문 보존:** 아래는 원문에서 WU-E·WU-F 절만 생략하고, 그 위치에 후속 포인터를 둔 것이다. 나머지는 원문 그대로다.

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


> **통합 메모 (후속 기준):** 아래 WU-E(분할 각주 교차 블록 커서·선택)와
> WU-F(각주 본문 서식 적용)는 후속 `NOTE_EDITING_COMPLETION_IMPLEMENTATION_PLAN.md`
> WU-2·WU-3(Part V §3.2·§3.3)에서 구체화·완료되었다. 원문 §3.5·§3.6 본문은
> 여기서 생략하고, 현행 계약은 Part V §3.2·§3.3을 기준으로 한다. WU-A~D의
> 엔진·세션 설계는 1차 구현 이력으로 유지하되, 내부 편집 루틴의 최종 방향은
> Part IX(패리티 로드맵)를 따른다.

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


---

## Part V. 각주/미주 본문 편집 완성 구현 계획 + 검증·한계 해소 기록

> **원본:** `docs/NOTE_EDITING_COMPLETION_IMPLEMENTATION_PLAN.md` (2026-12-08, 검증 기록 2026-12-09)  
> **성격:** 다이얼로그 WU-C(미주)·인컨텍스트 WU-E(분할 각주 교차 블록)·WU-F(각주 본문 서식)를 완성하고, 1~7차 독립 검증·한계 해소·UX 정정을 기록한다.  
> **현행 기준:** 이 Part는 각주/미주 편집 완성의 **현행 검증 기준점**이다. 특히 §6.3의 재차 검증 명령·판정 조건을 따른다.  
> **원문 보존:** 아래는 원문 전체다.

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


---

## Part VI. 표 스토리 각주 밀림 이월 — InDesign 네이티브 정합 개정 계획 (rev 2)

> **원본:** `docs/TABLE_STORY_FOOTNOTE_REFLOW_IMPLEMENTATION_PLAN.md` (2026-12-08, rev 2 2026-12-09)  
> **성격:** 표 스토리 조각 프레임의 각주를 셀 하단 밴드가 아니라 프레임 하단 스트림으로 배치하고, 조각 체인 carry·continuation rule·인컨텍스트 편집까지 다루는 계획.  
> **현행 기준:** 이 Part는 표 스토리 각주 리플로우의 현행 계획이다. NF6의 (a)·(c)는 WU-F8·WU-F9로 해소 완료, (b)·(d)·standalone 밴드는 계약/설계 결정으로 유지.  
> **원문 보존:** 아래는 원문 전체다.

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


---

## Part VII. 각주/미주 번호 매김 소스 정합 + 미주 본문 동기화 결함 수정 구현 계획

> **원본:** `docs/NOTE_NUMBERING_AND_ENDNOTE_CONTENT_SYNC_DEFECT_FIX_IMPLEMENTATION_PLAN.md` (2026-12-10)  
> **성격:** 결함 A(노트 영역 번호가 전부 "1")와 결함 B(미주 본문 wipe/이동)의 원인 분석·수정 계획.  
> **현행 기준:** 이 Part는 번호 매김·미주 동기화 결함 수정의 **단일 기준**이다. Part V의 관련 검증 기록은 이 수정의 이력으로 읽는다.  
> **원문 보존:** 아래는 원문 전체다.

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


---

## Part VIII. 각주 본문 편집 — 일반 텍스트 프레임과 동일한 메커니즘으로 전환 + 결과 보고

> **원본:** `docs/NOTE_EDITING_SHARED_MECHANISM_IMPLEMENTATION_PLAN.md` (2026-12-10 이후, 최종 개정 2026-12-12)  
> **성격:** 각주 본문을 엔진 진실·소유 체인 재배치·공유 편집 코어·찾기/바꾸기까지 일반 텍스트 프레임과 같은 메커니즘으로 전환하는 설계와 결과 보고.  
> **현행 기준:** §1(구속 조건), A-1~A-8, B-0~B-5, C-1~C-4, §9 수용 계약, §11 S-MECH, §15.1·§15.3·§15.4, §16 hanging indent는 현행이다. §3은 기준선 `2879d7b` 시점의 고정 기록이고, §15.2의 표면 전략은 Part IX로 대체된다.  
> **원문 보존:** 아래는 원문 전체다. §15.2 뒤에 후속 정정 메모를 추가했다.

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


> **통합 메모 (후속 정정 — Part IX 기준):** 위 §15.2는 공유 코어 전환 당시의
> 실제 구현 차이를 기록한 이력이다. 후속 `NOTE_EDITING_PARITY_ROADMAP.md`
> (Part IX §1)는 이 구현을 "본문과 독립 병렬로 작성된 편집 컨트롤러"로
> 재평가하고, `NoteTextController`를 `TextEditController`의 검증된 루틴 위의
> 얇은 어댑터로 재구성하는 방향(WU-1~WU-5)을 최종 계약으로 제시한다. 따라서
> 현행 전략·세부 구현 기준은 Part IX이며, §15.1·§15.3·§15.4의 엔진·검증
> 기록은 그대로 유효하다.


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

> **2026-12-12 소스 대조:** `FootnoteOptions.hangingIndent`와 2-pass/`getBlockEffectiveParagraphStyle`/`emptyLines.xMm`는 현재 소스에 구현되어 있다(`note.type.ts`, `footnote-layout.ts`, `text-frame-engine.ts`). 호스트 토글은 `9cbddaa4`에서 추가되었다. 후속 `ced60de`는 개행 슬롯/라인 밴드/레지스트리 엔진 단일 소스를 함께 보강했다 — §0.9.2·§0.9.3·§0.9.7 참조.


---

## Part IX. 각주 편집 표면 남은 계약 차이 구현 설계(패리티 로드맵)

> **원본:** `packages/layout-element/docs/NOTE_EDITING_PARITY_ROADMAP.md` (2026-12-11~12)  
> **성격:** 배치 1~3에서 해소되지 않은 각주 편집 표면의 남은 계약 차이와 잔여 증상을, `TextEditController`의 검증된 루틴을 재사용하는 얇은 어댑터 구조로 재구성하는 최종 로드맵.  
> **현행 기준:** 이 Part는 10개 원문 중 **최종 현행이 아니며**, 각주 편집 표면의 계약 차이 해소 로드맵으로 유지된다. 표면 이벤트 처리 통일의 현행 실행은 Part X §14(Phase K)다. 원문에 별도 완료/검증 보고 절은 없으므로, 구현 커밋(`fd4ad95`, `8503d90`, `7531b731`, `e76cd529` 및 §0.9의 후속 `48775d6`, `ced60de`, `c274ebf`, `9cbddaa4`, `7127ce1e`)과 §8·§10의 수용 조건을 재검증 기준으로 사용한다.  
> **검증 상태 (2026-12-12 소스 대조):** WU-1~WU-5는 현재 소스에 구현되어 있다 — WU-1 `Z_INDEX_NOTE_UNDERLINE`/`_paintCompositionUnderline`, WU-2 `_handleEnter`·`_resolveNoteNextStyleName`·`spliceNoteContent(nextStyleName)`, WU-3 `EditManagerEvent.footnoteId`(`updateFootnoteContent`), WU-4 `_notifyNoteCursorMove`, WU-5 `_handleEnter`+개행 슬롯 주차+`_handleInput` 안전망. §1.2의 `note-text-adapter.ts` 신설은 채택되지 않았고, 실제 구현은 `note-text-controller.ts` 수정 + 공유 코어 소비다. 후속 수정·한계 해소·검증 공백은 §0.9를 현행 기준으로 본다.  
> **원문 보존:** 아래는 원문 전체다.

# NOTE_EDITING_PARITY_ROADMAP — 각주 편집 표면 남은 계약 차이 구현 설계

> **대상**: 그린필드 에이전트 (즉시 착수 가능하도록 구체적 구현 지시 포함)
> **범위**: 배치 1~3(14건 결함 + 인접 갭 9건)에서 해소되지 않은 남은 계약 차이 + 잔여 증상
> **참조**: `EDITING_TEXT.md § 18` 공유 편집 코어·표면 어댑터, `RULES.md § 2.13` S-MECH

---

## 1. 전략 방향 — 기존 코드 폐기 권장, 본문 편집 루틴 재사용

> **추천(사용자 명시)**: "왠만하면 기존 코드는 폐기하고 텍스트프레임의 편집 루틴을
> 가져다 쓰는것을 추천합니다."

### 1.1 배경 — 기존 아키텍처의 근본 결함

`NoteTextController`는 `TextEditController`와 **독립 병렬로 작성**된 편집 컨트롤러다.
`EditableTextSurface` 인터페이스와 공유 코어(`core/`)를 통해 "공유 메커니즘"이
되지만, 실제로는 **본문과 중복 구현**이 난무한다. 이 병렬 구현이 근본 원인이다:

| 원인 | 본문 (정답) | 각주 (버그투성이 병렬 구현) |
|---|---|---|
| 캐럿 bias | `cursorModel.bias` 단일 소유, `getCursorPlacement`가 공유 | 별도 `resolveNoteLineBoundaryBias`가 `getCursorRect(end/start)`를 이중 호출 — bias가 소실·오작동하는 다중 지점 |
| 입력 경로 | `_onInput`+`_commitPendingInput`+`_debouncedRender`+`_typingBoundaryBias` 체계 완결 | `_handleInput`이 독립 구현 — bias resolver 오적용, Enter/canellation 이벤트 0회 |
| 클립보드 | `_handleClipboardKeys` + `copyPlainText(onFail=execCommand)` | `_handleClipboardKey` — onFail 없었음(배치 3에서 추가), X selection guard 없었음 |
| Backspace/Delete | `_onKeydown`에서 preventDefault + 목록·원자 토큰·bias 체계 | 네이티브 delegate → bias resolver 오적용 |
| 조합 | compositionstart/update/end/cancel + `_commitScheduler` + `_taSetValue` 체계 | 독립 구현 — end는 diff null 시 0회, cancel는 caret 미복원, Esc는 blur |

왜냐하면 본문의 `TextEditController`는 문서 전체 배치에서 수많은 결함이
수정되어 온 "검증 완료 프로필"이고, 각주는 본문 코드를 참조하지 않고
**동일한 로직을 독립적으로 다시 작성**했기 때문이다. 공유 코어(`core/`)에
정의된 인터페이스를 구현하면서도 **각 메서드의 본문 구현을 복제하지 않고
간단히 위임하는 방식**이 누락되었다.

### 1.2 전략 방향 — NoteTextController를 TextEditController 루틴 위의 얇은 어댑터로 재구성

**재구성 원칙**: `NoteTextController`의 `src/edit/core/` 공유 코어 소비는 유지.
각주 고유 기하·데이터 접근을 **EditableTextSurface 어댑터 메서드**로 담당하되,
**편집 이벤트 처리(keydown·clipboard·composition·navigation)를 본문의
검증된 모듈 함수(`text-navigation`, `core/clipboard`, `core/ime-composition`,
`core/pending-style`, `core/text-input` 등)를 재사용하도록 교체**한다.

**구현 방식**:

`NoteTextController`가 `TextEditController`의 NavContext/코어 이벤트 핸들러를
**직접 재사용**하는 방식에서 각주 고유 로직은 오직 어댑터 메서드에만 있다.
본문 컨트롤러의 내부 상태/동작을 재사용하는 방식을 구체적으로 정의:

1. **NavContext 재사용** — `_navigate`의 NavContext에서 각주의 hook이 본문의
   동일 로직(`navigateArrowLeft/Right/Vertical/Home/End`)을 소비하되,
   bias resolver(`resolveNoteLineBoundaryBias`)를 제거하고 본문의
   `getCursorPlacement(offset, preferLineEnd=true)` 기반 bias 방식으로 교체.
2. **Enter/Backspace/Delete handler** — 본문의 `_onKeydown` case에서
   Enter/Backspace/Delete 경로를 참조하는 구조로 재구성: 본문에서
   개행·목록·nextStyle·토큰 확장을 처리하는 로직을 표면 어댑터가 소비.
3. **IME lifecycle** — 본문의 `_onCompositionStart/Update/End/Cancel`을
   표면 어댑터가 소비(각주는 `core/ime-composition.ts`와 `core/text-input.ts`를 공유).
4. **Clipboard** — 본문의 `copyPlainText(onFail)/pastePlainText`를 표면 어댑터가
   소비(이미 배치 3에서 적용됨).
5. **Commit Scheduler** — 본문의 `createCommitScheduler`를 각주에도 도입해
   동기 커밋을 rAF 병합으로 교체(키 입력당 1 dispatch).
6. **Overlay Painter** — `core/overlay-painter.ts`의 `paintCursor`를 재사용.
   본문의 `_applyCompositionUnderline`/`_clearCompositionUnderline`은 DOM span 기반이지만,
   각주 밴드는 glyph 기반이므로 `paintCursor` 유형의 밑줄 rect를 산출하는
   새 헬퍼를 추가하거나 각주용 경로를 구현.

### 1.3 구현 전략 — 본문 루틴 재사용이 왜 낫은가

| 측면 | 기존(각주 독립 구현) | 신재구성(본문 루틴 위 어댑터) |
|---|---|---|
| 코드량 | ~1,250줄 (note-text-controller) | ~600줄 예상 (어댑터만 — 편집 로직은 공유 코어) |
| 결함 병렬 재발 | 각주에서 본문에 없는 새 결함이 계속 발생 | 본문 코드에서 해소된 결함이 자동 이관(S-MECH 양방향) |
| Enter/cursor | 본문 계약과 무관한 새 resolver가 반복 결함 발생 | 본문의 검증된 bias 머신 사용 |
| IME | 본문의 composition lifecycle과 차이 — 이탈 발생 | 본문과 동일 lifecycle — 본문 회귀 테스트에 자동 포함 |
| 검중 복잡도 | 각주 전용 검증 코퍼스 별도 유지 | 본문 검증 코퍼스가 각주도 커버 |
| 진행 리스크 | 각 주의 결함을 개별 조기 발견·수정 — 계속 불안정 | 각주 고유 계약만 검증 — 나머지는 본문이 검증 |

### 1.4 마이그레이션 전략

**단계 1 — 어댑터 메서드 정리**: 현재 `NoteTextController`를 검토해
각주 고유 로직(아래 "각주 고유")과 본문과 겹치는 로직("공유")을 분류.

**각주 고유(어댑터 메서드로 유지)**:
- `EditableTextSurface` 전부 (length·getPlainText·replaceRange·getCursorRect·
  hitTest·getLineAt·getSelectionRects·wordRangeAt·paragraphRangeAt 등)
- `_mountInOwnedFrame`/`mountIn`/`resync`/`destroy` (커버리지 세션 수명)
- `_paintCaret`/`_paintSelection`/`_paintCompositionOverlay` (기하 오버레이)
- `getNoteBlockCoverages` 소비 (커버리지·이월)

**공유(본문 루틴으로 교체)**:
- `_handleInput` → 본문 `_onInput` 패턴으로 (diff → engine → runMap → cursor bias)
- `_handleKeydown`의 clipboard/IME/Backspace/Delete/Enter → 본문 `_onKeydown` case 구조
- `_handleCompositionStart/Update/End/Cancel` → 본문 패턴으로 (core/ime-composition + commit scheduler)
- `_navigate` → NavContext 수정 — resolver 제거, body bias 머신 이식
- `_resolveNoteLineBoundaryBias` → **삭제** (본문 `getCursorPlacement`+`_typingBoundaryBias` 기반으로 교체)
- `_commit` → 본문 `_commitPendingInput` 패턴 (schedule → flush)

**단계 2 — 위임 계약**: `EditableTextSurface` 인터페이스가 이미 본문과 각주가
동일하게 구현하기로 약속한 면을 검토 — 각각의 구현이 어떤 면에서 본문의
동치 구현인지 명시. 누락분이 있으면 추가.

**단계 3 — 재호스팅**: 기존 `note-text-controller.ts`를 삭제하고, 신규
`note-text-adapter.ts`를 작성해 `EditableTextSurface` 어댑터 계약을 유지하되
본문의 이벤트 핸들러를 재사용하도록 구축.

**검증 전략**: 마이그레이션 전에 `verify-note-edit.mjs`(21항목) +
`verify-note-caret-boundary-browser.mjs`(10항목)를 기준선으로 수집.
마이그레이션 후 모두 PASS해야 한다.

---

## 2. 작업 단위(WU) 분해

| WU | 이름 | 우선순위 | 본문 계약 위치 |
|---|---|---|---|
| WU-1 | 조합 밑줄 오버레이 정식 구현 | P1 | `text-edit-controller.ts:2586-2768` |
| WU-2 | Enter nextStyle/목록 탈출 | P1 | `text-edit-controller.ts:1273-1317` |
| WU-3 | textChange payload controller 필드 | P2 | `edit-manager.ts:1163-1173` |
| WU-4 | cursorMove 이벤트 발행 | P2 | `edit-manager.ts:1260-1267` |

의존 관계: WU-1과 WU-2는 독립적이며 즉시 구현 가능. WU-3와 WU-4는
EditManager 이벤트 페이로드 타입 변경이 수반되어 페이로드 계약 정의부터
수정해야 한다.

---

## 3. WU-1 — 조합 밑줄 오버레이 정식 구현

### 3.1 본문 계약

본문은 조합 중 시각 피드백을 **DOM 경로**와 **canvas 경로**로 이중 구현한다.

**DOM 경로** — `text-edit-controller.ts:2586-2626` `_applyCompositionUnderline`:
- 조합 범위 `[start, start+len)`의 엔진 렌더링 span에 밑줄 스타일을 적용.
- `span[data-source-offset]` 요소를 순회해 `sourceOffset`가 조합 범위 내에 있으면
  `_applyOptimisticDecorations(span, lineMaxFs, style, forceUnderline=true)`을 호출.
- `forceUnderline=true`는 런 underline이 OFF여도 반드시 밑줄을 그린다(IME 피드백 마커 계약).
- 밑줄은 런 장식(`.underline`)으로 그려진다: `span` 내부에 `<div data-deco-key="opt-underline-...">` 자식 요소가 생성된다.

**canvas 경로** — `text-edit-controller.ts:2658-2728` `_renderCompositionOverlay`:
- canvas 편집 모드에서 `<x-layout-selection>`과 동일한 shadow 절대 배치 패턴으로
  조합 밑줄 overlay를 shadow root에 생성.
- 엔진 rect(`mapper.getCharRect` — mm→px 변환 완료)를 읽기 전용으로 소비.
- `getCompositionMarkerRects`가 조합 범위 내 rect를 산출한다.

해제: `text-edit-controller.ts:2639-2656` `_clearCompositionUnderline` — DOM span 밑줄 제거 + canvas overlay 제거. `:2640`에서 `!this._domEditing`이면 canvas overlay만 제거(간단 반환).

**호출 지점**: `:580` `_applyCompositionUnderline()`(update), `:585` `_renderCompositionOverlay()`(canvas), `:588` `_clearCompositionUnderline()`, `:2558`(compositionend), `compositioncancel`, `destroy`, `postRender`.

### 3.2 각주 현재 상태

`note-text-controller.ts` — 간이 오버레이로 임시 대체(WU-1 사전 구현):
- `_paintCompositionOverlay()` — 조합 범위에 반투명(`opacity: 0.35`) `x-layout-selection` 밴드를 그린다.
- 생명주기 훅: compositionupdate→paint, end/cancel→clear, teardown→clear. 이미 구현됨.
- **차이**: 본문과 같은 밑줄스타일(text-decoration)이 아니라 *선택 영역과 유사한* 반투명 밴드. 사용자 입장에서 "선택"과 "조합"이 동일한 시각이라 착각 가능.

### 3.3 구현 설계

간이 밴드(`<x-layout-selection>` + opacity)를 밑줄 전용 오버레이로 교체한다.
각주 밴드의 glyph 기하(`enumerateFootnoteGlyphs`)를 소비해 조합 범위 내 각 라인의
하단에 얇은 밑줄 rect를 그리는 전용 요소를 만든다.

**설계 — `_paintCompositionOverlay` 교체(재구현)**

```ts
/** 조합 중 밑줄 오버레이 — glyph 기하에서 밑줄 rect를 산출한다. */
private _paintCompositionUnderline(): void {
  for (const el of this._compositionEls) el.remove();
  this._compositionEls = [];
  if (this._hostFrame === null || !this._composition.composing) return;
  if (this._composition.data.length === 0) return;
  const focused = this._manager.focusedNote;
  if (focused === null || focused.footnoteId !== this._footnoteId) return;
  const start = this._composition.startOffset;
  const end = start + this._composition.data.length;
  const ppm = resolveTextFramePpm(this._hostFrame);

  // glyph 기하에서 조합 범위에 속하는 라인별 밑줄 rect를 산출한다.
  // 각 라인의 glyph 목록에서 x 범위(xMin, xMax)를 수집하고
  // baseline bottom(행의 하단)에 1px 높이 밑줄을 그린다.
  const coverages = this._manager.getNoteBlockCoverages(this._footnoteId);
  if (coverages.length === 0) return;
  const prefix = coverages[0]?.prefix;
  if (prefix === undefined) return;
  const prefixLen = footnotePrefixLength(prefix.noteNumberText, prefix.separator);

  for (const coverage of coverages) {
    const glyphs = coverage.channel === "stream"
      ? (coverage.tableEngine === undefined ? [] : enumerateTableFootnoteGlyphs(coverage.tableEngine, this._footnoteId))
      : (coverage.textEngine === undefined ? [] : enumerateFootnoteGlyphs(coverage.textEngine, this._footnoteId));
    // 조합 범위 내 glyph 필터 — display offset 공간
    const startDisplay = start + prefixLen - coverage.chainBase;
    const endDisplay = end + prefixLen - coverage.chainBase;
    const inRange = glyphs.filter(
      (g) => g.sourceOffset >= startDisplay && g.sourceOffset < endDisplay,
    );
    if (inRange.length === 0) continue;

    // baseline 키로 그룹핑해 라인별 하단 밑줄 rect를 산출
    const lineGroups = new Map<string, { yBottom: number; xMin: number; xMax: number; maxFs: number }>();
    for (const g of inRange) {
      const key = (g.yMm + g.fontSizeMm + (g.baselineShiftMm ?? 0)).toFixed(4);
      const prev = lineGroups.get(key);
      if (prev) {
        prev.xMin = Math.min(prev.xMin, g.xMm);
        prev.xMax = Math.max(prev.xMax, g.xMm + g.widthMm);
        prev.yBottom = Math.max(prev.yBottom, g.yMm + g.fontSizeMm);
      } else {
        lineGroups.set(key, {
          yBottom: g.yMm + g.fontSizeMm,
          xMin: g.xMm, xMax: g.xMm + g.widthMm, maxFs: g.lineMaxFontSizeMm,
        });
      }
    }

    // 라인별 밑줄 rect → DOM 오버레이
    for (const [, line] of lineGroups) {
      const el = document.createElement("div");
      el.style.position = "absolute";
      el.style.zIndex = String(Z_INDEX_NOTE_UNDERLINE);
      el.dataset.footnoteComposition = this._footnoteId;
      el.style.left = `${line.xMin * ppm}px`;
      el.style.top = `${(line.yBottom + 0.15) * ppm}px`; // baseline 아래 0.15mm 간격
      el.style.width = `${(line.xMax - line.xMin) * ppm}px`;
      el.style.height = "1px";
      el.style.borderBottom = "1px solid currentColor";
      el.style.opacity = "0.7";
      this._hostFrame.shadowRoot?.appendChild(el);
      this._compositionEls.push(el as unknown as LayoutSelectionElement);
    }
  }
}
```

**새 상수** — `src/constants/defaults.ts`에 추가:
```ts
export const Z_INDEX_NOTE_UNDERLINE = 9995; // Z_INDEX_NOTE_CURSOR(9996) 아래, selection 아래
```

**호출부 교체** — `_handleCompositionUpdate`에서 `_paintCompositionOverlay()` → `_paintCompositionUnderline()` 교체.
`_handleCompositionEnd`/`_handleCompositionCancel`에서 `_clearCompositionOverlay()`를
`_clearCompositionUnderline()`으로 교체(메서드명만 달라져도 동작 동일 — 배열 클리어).
`_teardownDom`의 `_clearCompositionOverlay()`도 교체.

**기존 간이 밴드 삭제**: `_paintCompositionOverlay`, `_clearCompositionOverlay` 메서드 및
`_compositionEls`의 타입을 `HTMLElement[]`로 변경(밑줄은 `<div>` — `x-layout-selection`이 아님).

### 3.4 수용 조건

1. **시각**: 조합 중 해당 텍스트 하단에 1px 얇은 밑줄이 그려진다(선택 밴드가 아님).
2. **멀티라인 조합**: 조합이 두 라인에 걸치면 각 라인에 밑줄이 그려진다.
3. **해제**: compositionend·cancel·destroy 후 밑줄이 남지 않는다.
4. **인쇄 무영향**: 밑줄은 DOM 오버레이 전용이라 print(`printPostData`)에 영향 없다.
5. **테스트**: `note-text-controller.test.ts`에 "밑줄 오버레이가 조합 범위의 라인별로 그려진다" 추가.

---

## 4. WU-2 — Enter nextStyle/목록 탈출

### 4.1 본문 계약

본문은 `text-edit-controller.ts:1273-1317`에서 Enter keydown을 **인셉션**한다
(native insert를 preventDefault로 차단하고 본문이 직접 개행+문단 속성을 처리한다):

1. **빈 블록 목록 탈출** (`:1282-1287`): 커서가 **빈 블록**(blockRange.start === end) 위에
   있고 그 블록에 list style이 있으면 → `_clearBlockListStyle(curBlockIdx)`를 호출해
   목록 스타일을 해제한다(목록 탈출). 개행 삽입 없이 블록의 목록을 해제하고 종료.
2. **nextStyle 해석** (`:1294`): `_resolveNextStyleForEnter(model, plainBefore, replaceStart, replaceEnd)`
   — 문단 스타일 체인의 현재 블록이 `styleName`을 가지면서 해당 스타일에 `nextStyleName`
   참조가 있고 replaceEnd === 블록 끝이면 → 다음 블록의 스타일 이름을 반환한다.
3. **개행 삽입 + 문단 속성 전달** (`:1295-1307`): `insertTextIntoInline`으로 `\n`을 삽입.
   `_syncParagraphsOnSplice`에 `nextStyleName`을 전달해 새 블록의 `styleName`을 체인의
   다음 스타일로 설정한다.
4. **캐럿** (`:1309`): `replaceStart + 1` (개행 뒤).
5. **styleChange** (`:1312-1314`): nextStyle가 있으면 발행.

**`spliceParagraphBlocks`의 nextStyle 지원** (`run-map.ts:1138-1195`):
- `options?.nextStyleName`을 받는다(`:1144`).
- 개행 삽입(개행 수 증가) 시 새 블록 인덱스(k === 0 삽입 위치의 첫 새 블록)에
  `clones.push({ styleName: nextStyleName })`로 설정하고(`:1177-1178`),
  나머지 새 블록은 복제(앞 블록 스타일 이어받기).

**`_resolveNextStyleForEnter`** (`:3963-3978`):
- `_manager._resolveDocumentStyles(model)`에서 문서의 스타일 목록을 얻는다.
- `resolveNextParagraphStyleName(styles, currentStyleName)`(`:3977`)이 체인 해석을 담당.
- 조건: replaceEnd === endBlockRange.end(커서가 블록 끝) →만 반환, 그렇지 않으면 undefined.

**`_clearBlockListStyle`**: 블록의 문단 스타일에서 `listStyle`을 제거.

### 4.2 각주 현재 상태

Enter는 native textarea에 위임 — `keydown`에서 분기 없음. `input`(`\n` 삽입)마다
`_handleInput` → `setNoteBodyText` → `spliceNoteContent` → `spliceParagraphBlocks`가
호출되지만 nextStyleName은 전달되지 않는다. 목록 탈출도 없다.

**결과**: 문단 스타일 체인(styleName + nextStyleName)이 있는 각주 본문에서 Enter 키 입력 시
다음 블록의 styleName이 현재 블록과 동일하게 복제된다. 본문은 nextStyleName으로
다른 스타일로 이동한다. 또한 빈 목록 블록 Enter 시 목록이 유지되고(취소되지 않고)
블록이 병합되는 잘못된 동작이 발생할 수 있다(본문은 목록을 해제).

### 4.3 구현 설계

**절차**: `_handleKeydown`에 `"Enter"` case를 추가한다.

**파일**: `note-text-controller.ts` `_handleKeydown` 내 (Escape case 다음).

**구현 스케치**:

```ts
// _handleKeydown의 조합 중 Escape 분기 다음에 추가:
if (ev.key === "Enter" && !ev.shiftKey) {
  ev.preventDefault();
  ev.stopPropagation();
  this._handleEnter();
  return;
}
```

```ts
/** Enter 개행 — 본문(1273-1317) 계약: 목록 탈출 + nextStyle 체인 해석 + 문단 정렬. */
private _handleEnter(): void {
  const focused = this._manager.focusedNote;
  if (focused === null || focused.footnoteId !== this._footnoteId) return;
  if (this._composition.composing) return;
  const note = this._manager.readFootnote(this._footnoteId);
  if (note === undefined) return;
  const plain = this._notePlainText();
  const offset = focused.noteOffset;

  // selection이 있으면 삭제 후 커서를 start로
  let effectiveOffset = offset;
  if (focused.selection !== null && focused.selection !== undefined) {
    const result = replaceTextInRange(note.content, note.paragraphs, plain,
      focused.selection.start, focused.selection.end, "");
    this._manager.updateFootnoteContent(this._footnoteId, result.content, result.paragraphs, false);
    effectiveOffset = focused.selection.start;
    this._manager.moveNoteCaret(effectiveOffset, null);
    this._syncTextareaFromNote();
  }

  // 빈 블록 목록 탈출 — 본문 :1282-1287 계약:
  // 캐럿이 빈 블록(start === end) 위에 있고 list style이 있으면 목록을 해제하고
  // 개행을 삽입하지 않는다(종료).
  const plainNow = this._notePlainText();
  const blockRanges = getBlockRangesFromPlain(plainNow);
  const blockIdx = getBlockIndexAtPlainOffset(plainNow, effectiveOffset);
  const blockRange = blockRanges[blockIdx];
  const noteNow = this._manager.readFootnote(this._footnoteId);
  if (blockRange && blockRange.start === blockRange.end && noteNow?.paragraphs) {
    const block = noteNow.paragraphs[blockIdx];
    if (block?.paragraphStyle?.listStyle !== undefined) {
      this._manager.applyNoteParagraphStyle(
        { listStyle: undefined },
        { start: blockRange.start, end: blockRange.start },
      );
      this._updateOverlays();
      return;
    }
  }

  // nextStyle 해석 — 본문 :1294 계약:
  // 각주의 문단 스타일 체인에서 현재 블록의 styleName의 다음 스타일 이름을 얻는다.
  // 본문 `_resolveNextStyleForEnter`과 유사하나 `_manager._resolveDocumentStyles`가
  // 각주 엔진 컨텍스트에서 작동하는지 확인 필요(엔진 메서드 의존).
  // 조건: 커서가 블록 끝이어야 nextStyle가 유효한다.
  // TODO: `_resolveNextStyleForEnter`의 note 대응 메서드를 EditManager에 추가하거나,
  // 직접 구현(체인 해석 로직은 문서 스타일 목록에 의존 — `_resolveDocumentStyles`가
  // DocumentEngine 컨텍스트를 요구하므로 각주에서는 note.paragraph의 styleName을
  // 체인 테이블(DocumentData.styles)에서 직접 해석한다).
  const nextStyleName: string | undefined = ...; // resolve via styles lookup
  // const prevParagraphs = noteNow?.paragraphs;

  // 개행 삽입 + 문단 속성 전달 — spliceNoteContent를 개행 전용 경로로 호출
  const nextText = plainNow.slice(0, effectiveOffset) + "\n" + plainNow.slice(effectiveOffset);
  const prevLen = plainNow.length;
  void prevLen; // spliceNoteContent 내부에서 계산됨
  const contentAtStart = effectiveOffset;

  // nextStyle 전달 — spliceNoteContent에 options?.nextStyleName을 전달하는 오버로드 필요
  // 기존 spliceNoteContent는 NoteContentSpliceOptions.insertStyle만 있으므로 nextStyleName은
  // spliceParagraphBlocks의 options로 전달해야 한다. spliceNoteContent에 nextStyleName 옵션 추가.
  const spliceOpts = { ...options, nextStyleName };
  void spliceOpts; // TODO: spliceNoteContent에 nextStyleName 전달 구현

  this._commit(nextText, effectiveOffset + 1);
  this._mountInOwnedFrame();
  this._updateOverlays();
}
```

**spliceNoteContent nextStyleName 옵션 추가**:
```ts
export type NoteContentSpliceOptions = {
  insertStyle?: TextInlineStyle;
  /** Enter 개행에 적용할 다음 문단 스타일 이름 (spliceParagraphBlocks로 전달) */
  nextStyleName?: string;
};
```

`spliceNoteContent` 내부에서 `spliceParagraphBlocks` 호출부에 전달:
```ts
const nextParagraphs = note.paragraphs
  ? spliceParagraphBlocks(note.paragraphs, prevPlain, adjDelStart, adjDelLen, insertText, options)
  : note.paragraphs;
```

**체인 해석 구현** — 각주는 DocumentEngine 컨텍스트 없이
`DocumentData.styles`의 `NamedStyleDefinition`에서 직접 해석:
- 관련 헬퍼: `src/utils/` 또는 `engine/`의 `resolveNextParagraphStyleName`
- 검색: `resolveNextParagraphStyleName` 함수가 존재하는지 확인. 본문이 사용하므로
  이미 엔진 레이어에 존재할 가능성이 높음. `grep -rn "resolveNextParagraphStyleName" src/engine/` 확인.
- 존재하면 각주에서도 사용 가능(엔진 레이어는 DOM-free).

이 로직이 존재하지 않으면 새 헬퍼를 `src/engine/paragraph-chain.ts`에 추가:
```ts
const chainMap = new Map(styles.filter(s => s.basedOn).map(s => [s.name, s]));
function isChainDescendant(s: NamedStyleDefinition, ancestorName: string): boolean { … }
export const resolveNextParagraphStyleName = (styles: [], currentStyle: string): string | undefined => { … };
```
→ 본문의 `:3977`에서 사용하는 동명 함수가 실제로 존재하면 재사용.

### 4.4 수용 조건

1. **nextStyle 체인**: 문단 스타일 체인(A → B)에서 Enter at 블록 끝 → 새 블록의 styleName이 B로 설정됨.
2. **nextStyle 없는 블록**: 일반 블록(체인 없음)에서 Enter → 이전 블록 스타일 복제(현행 동작 유지).
3. **빈 목록 블록 Enter**: list-styled 빈 블록에서 Enter → listStyle 해제, 개행 없음.
4. **목록 아님 빈 블록**: list 아닌 빈 블록에서 Enter → 블록 병합(현행 동작).
5. **selection 있음**: selection이 있으면 삭제 후 커서를 시작 위치로 → 개행 삽입.

---

## 5. WU-3 — textChange payload controller 필드

### 5.1 본문 계약

본문은 `edit-manager.ts:1163-1173` `_notifyTextChange(controller: TextEditController)`로
**controller 참조를 payload에 포함**한다:

```ts
_notifyTextChange(controller: TextEditController): void {
  ...
  this._dispatch('textChange', controller);  // ← controller 참조 포함
  ...
}
```

각주는 `edit-manager.ts:7398`에서 `_dispatch('textChange', null)`로 **controller가 null**.
호스트는 payload를 무시하므로(`layout-editor.tsx:2651-2667` handleTextChange) 무영향이나
공개 이벤트 계약이 다르다. `event.textFrame`은 본문에서 `controller['_textFrame']`이고
각주에서 undefined다.

### 5.2 구현 설계

**방식**: `EditManager`에 note 전용 notify 메서드를 추가하는 것보다,
`updateFootnoteContent`의 dispatch를 컨트롤러 참조로 교체한다.

**도전**: `_dispatch`의 payload 타입은 `TextEditController | null`이 아니라
이벤트 타입별 구조체인 가능성이 높다. 실제 `EditManagerEvent` 타입을 확인해야 한다.

**현실 접근**: `textChange` payload의 `controller` 필드는 `TextEditController | null`이며
호스트가 무시하므로, 컨트롤러 대신 `null`을 유지하되 **footnoteId를 별도 필드로 추가**하는
것이 실용적이다:

- `EditManagerEvent['textChange']`에 `footnoteId?: string` 필드 추가.
- `updateFootnoteContent`에서 `_dispatch('textChange', null, { footnoteId })` — 또는
  dispatch가 옵션을 받도록 확장.
- 호스트가 note의 textChange를 식별할 수 있게 됨(무시하더라도 공개 계약 완결).

**구현**:

1. `edit-manager.ts` `EditManagerEventListener` 타입에서 `textChange` 이벤트의
   `event.footnoteId: string | undefined` 필드를 정의한다(있으면).
2. `updateFootnoteContent`(`edit-manager.ts:7398`)의 `_dispatch('textChange', null)`을
   `_dispatch('textChange', null, { footnoteId })`로 교체. `_dispatch` 시그니처에 옵션 3번째 인자 추가.
3. `_notifyTextChange`(본문 :1163-1173)와 동일 서명 유지(호출부 영향 없음).

**주의**: `EditManagerEventType['textChange']`의 페이로드 타입 정의를 먼저 확인.
해당 타입이 `TextEditEvent` 같은 구조체면 거기에 `footnoteId`를 추가한다.

### 5.3 수용 조건

1. 본문 컨트롤러의 textChange 이벤트 페이로드는 변경 없음 (`controller` 필드 유지).
2. 각주의 textChange 이벤트 페이로드에 `footnoteId` 필드가 포함되어 호스트가 노트
   textChange를 식별할 수 있게 된다.
3. 기존 이벤트 소비자에 대한 하위 호환 유지(`footnoteId` 추가는 신규 필드 — 소비자 무영향).

---

## 6. WU-4 — cursorMove 이벤트 발행

### 6.1 본문 계약

본문은 `text-edit-controller.ts:3339`(_commitPendingInput), `:2563`(compositionend),
`:2472`(compositioncancel)에서 `_manager._notifyCursorMove(this)`를 호출해 `cursorMove`
이벤트를 발행한다. 호스트는 `cursorMove`를 구독해:
- 커서 위치에 따른 스크롤 추적
- 패널(리본)의 스타일 상태 동기화
- 선택 영역 시각화

### 6.2 각주 현재 상태

`note-text-controller.ts:517` — NavContext의 `notifyCursorMove: () => {}`가 no-op.
`_handleInput`의 caret move 후에도 발행 없음. 각주 커서 이동이 호스트의 커서
표시기/스크롤 추적에 전달되지 않는다.

### 6.3 구현 설계

**방식**: `EditManager`에 `notifyNoteCursorMove`를 추가하고 각주 세션의 커서 이동
지점에서 호출한다.

**EditManager에 추가**:
```ts
_notifyNoteCursorMove(footnoteId: string): void {
  this._dispatch('cursorMove', null);
  // TODO: cursorMove payload에 footnoteId를 전달할 수 있으면 전달
  // (본문 controller와 같은 구조체인지 확인 필요)
}
```

**각주 커서 이동 발행 지점** (호출 추가):
1. `_handleInput`의 caret move 후 (`note-text-controller.ts:99-105`): `moveNoteCaret` 호출 뒤.
2. `handleNoteClick`의 bias 확정 후 (`around :415-420`).
3. `_handleDragUp`의 boundary bias 확정 후 (`around :145-150`).
4. NavContext의 navigation 종료 후(`_navigate`의 마지막 syncCursor 후, around :496).
5. composition update의 caret update 후(`around :234-235`).

**호출 방식**: `_manager.notifyNoteCursorMove?.()` — 선택적 호출(존재하면) 또는 직접 메서드라 직접호출.

**주의**: `cursorMove`의 payload가 본문에서 `controller: TextEditController`이므로, 호스트가
`cursorMove` 이벤트에서 `controller['_textFrame']` 등을 접근할 가능성이 있다. 각주에서
controller가 null이면 host가 TypeError를 내면 안 된다. Host의 cursorMove 구독자가
null-safe인지 확인해야 한다. Null-unsafe면 `cursorMove`에 note 전용 payload 타입을
정의하거나 note에서는 cursorMove를 발행하지 않는 선택도 유효하다.

**선택지 A(무영향 우선)**: `cursorMove`에 null payload → 호스트가 무시해도 문제 없음.
**선택지 B(payload 추가)**: `cursorMove` payload에 footnoteId 추가 → 호스트가
note 커서를 식별할 수 있게 됨.

호스트의 cursorMove 구독자를 먼저 확인 — `null`이 무해하면 선택지 A로 구현.

### 6.4 수용 조건

1. 각주 커서 이동(키보드·클릭·드래그) 시 `cursorMove` 이벤트가 발행된다.
2. 조합 중(excluding input) caret 변동 시 cursorMove가 발행된다.
3. 호스트 구독자에서 TypeError가 발생하지 않는다.
4. 본문 cursorMove 이벤트 소비자에 대한 하위 호환 유지.

---

## 7. 파일 맵

| 파일 | 변경 유형 | WU |
|---|---|---|
| `src/edit/note-text-controller.ts` | 수정(밑줄 오버레이 교체·Enter 핸들러·cursorMove 발행 지점) | WU-1·2·4 |
| `src/edit/note-content-splice.ts` | 수정(nextStyleName 옵션 추가) | WU-2 |
| `src/edit/edit-manager.ts` | 수정(_dispatch 옵션·notifyNoteCursorMove·textChange payload) | WU-3·4 |
| `src/components/layout/text-frame.element.ts` | 수정(주석 갱신 — 필요 시) | WU-1·3 |
| `src/constants/defaults.ts` | 수정(Z_INDEX_NOTE_UNDERLINE 추가) | WU-1 |
| `src/edit/note-text-controller.test.ts` | 수정(밑줄·Enter·cursorMove 테스트 추가) | WU-1·2·4 |
| `src/edit/note-content-splice.test.ts` | 수정(nextStyleName 테스트 추가) | WU-2 |
| `docs/EDITING_TEXT.md` | 수정(§18.5 갱신 — 남은 한계 제거·신규 계약 기록) | 전체 |

---

## 8. 구현 순서 및 검증

1. **WU-5** — Enter bias 분리 + `_handleEnter` (P0). 잔여 증상의 근본 해결.
2. **WU-1** — 밑줄 오버레이 구현 + 테스트. 이전 구현(`_paintCompositionOverlay`)을 교체.
3. **WU-2** — (`_handleEnter` 구현 — WU-5와 결합) + spliceNoteContent nextStyle 옵션 + 테스트.
4. **WU-3** — EditManager dispatch payload 확장 + footnoteId 추가. 테스트 없음(기존 소비자 이동).
5. **WU-4** — EditManager cursorMove dispatch + 각주 발행 지점. 호스트 무해성 확인 후 구현.

각 WU 완료 후 `pnpm tsc --noEmit` + `pnpm vitest run <대상 테스트>`로 검증을 보장한다.
전체 WU 완료 후:
- `npx tsx scripts/verify-note-edit.mjs` — 21항목 ALL PASS
- `npx tsx scripts/verify-note-caret-boundary-browser.mjs` — 10항목 ALL PASS
- `pnpm vitest run` 전체 — 기존 테스트 회귀 없는지 확인

---

## 9. WU-5 — 라인 끝 Enter 커서 미표시 + 다중 라인 타이핑 커서 이탈 (잔여 증상, P0)

> **사용자 보고(배치 1~3 완료 후에도 재현)**:
> 1. "라인 끝에서 엔터를 쳤을 때 새로운 라인에 커서가 그려지지 않거나 엉뚱한 위치로 이동해 감"
> 2. "여러 라인이 있을 때 라인 끝에서 타이핑을 하다 보면 다른 위치로 이동해 가는현상이 나타남"

### 9.1 증상 A — 라인 끝 Enter → 커서가 새 라인이 아니라 이전 라인 끝에 잔류

**재현 절차(CDP 신뢰 이벤트)**:
1. 각주 "첫째줄\n둘째줄\n셋째줄" 140mm → 3행
2. 라인 1의 마지막 글자(offset 2) 뒤, 개행 슬롯(offset 3) 주차
3. `page.keyboard.press('Enter')`
4. **기대**: 커서가 빈 행(오프셋 4 — 다음 라인 앞)에 표시
5. **관찰**: 커서가 라인 1 끝 주차(개행 슬롯 parking)에 잔류하거나 다른 위치로 이동

**근본 원인** — `_handleInput`(:91-107)이 **모든 input 경로**에
`resolveNoteLineBoundaryBias`를 적용하기 때문:

```
_handleInput → _commit → setNoteBodyText → _focusedNote = {noteOffset, bias:'start'}
           → back in _handleInput → moveNoteCaret(
               focused.noteOffset,    // = textarea.selectionStart = 개행 뒤
               focused.selection,     // = null
               resolveNoteLineBoundaryBias(focused.noteOffset)  // ← Enter에도 적용!
             )
```

`resolveNoteLineBoundaryBias`는 이중 시각 경계에서 **이전 행 끝 주차('end')**를
반환한다. Enter 직후 커서 위치(개행 뒤)는 정확히 이 조건에 때린다 — Enter가 `\n`을
삽입하고 커서가 `\n` 직후(다음 라인 시작)이기 때문. 'end'로 수렴하면 Enter가
만든 빈 라인이 아니라 이전 라인의 끝에 커럿이 주차된다.

**본문 대조** — 본문은 Enter에서 `cursorModel.bias = 'start'`를 직접 설정하고
boundary bias resolver를 호출하지 않는다(`text-edit-controller.ts:1309-1311`). 이유:
Enter의 커서는 새 라인의 시작 소속이어야 한다. boundary bias는 타이핑 전용 계약이다.

**수정 설계 — 즉시 구현(코드)**:

파일: `note-text-controller.ts` `_handleInput`(:91-107)

수정: `_commit`을 호출하기 **직전**에 본문을 캡처하고, 커밋 후 개행 수 증가를 확인해
Enter 바인딩을 판정한다. Enter 바인딩이면 boundary bias resolver를 호출하지 않는다.

```ts
// 수정 전:
this._commit(textarea.value, textarea.selectionStart);
const focused = this._manager.focusedNote;
if (focused !== null && focused.footnoteId === this._footnoteId) {
  this._manager.moveNoteCaret(
    focused.noteOffset, focused.selection,
    this.resolveNoteLineBoundaryBias(focused.noteOffset),
  );
}

// 수정 후:
const prevPlain = this._notePlainText();
const __ = this._commit(textarea.value, textarea.selectionStart);
void __;
const focused = this._manager.focusedNote;
if (focused !== null && focused.footnoteId === this._footnoteId) {
  // Enter(개행 삽입) — 본문 :1309 대응: 커렷을 다음 라인 시작 소속('start')으로
  // boundary bias resolver는 타이핑 전용이므로 개행 삽입에는 적용하지 않는다.
  const committedPlain = this._notePlainText();
  const prevNl = (prevPlain.match(/\n/g) ?? []).length;
  const newNl = (committedPlain.match(/\n/g) ?? []).length;
  const isEnterCommit = newNl > prevNl;
  if (isEnterCommit) {
    this._manager.moveNoteCaret(focused.noteOffset, focused.selection, 'start');
  } else {
    this._manager.moveNoteCaret(
      focused.noteOffset, focused.selection,
      this.resolveNoteLineBoundaryBias(focused.noteOffset),
    );
  }
}
```

**또는 WU-2의 `_handleEnter` 인터셉트로 근본 해결**: Enter를 keydown에서 preventDefault →
직접 `\n` 삽입 + bias 'start' 설정. native input 이벤트 없음 → bias resolver 미호출.
이것이 근본 해결이고, 위 스위치 방식은 안전망이다.

### 9.2 증상 B — 여러 라인에서 라인 끝 타이핑 시 커서 이탈

**근본 원인 후보**:

a) **`resolveNoteLineBoundaryBias`의 다중 라인 판정 오류** —
   getLineAt의 baseline키 그룹화(배치 3)가 커버리지 경계에서 chainBase+prefixLen
   환산이 어긋나는 경우. 커버리지(이월) 체인의 블록이 라인 경계에 걸칠 때
   `getCursorRect(offset,'end')`와 `getCursorRect(offset,'start')`가 같은 행을
   반환해야 하지만 서로 다른 행을 반환하면(= 커버리지 경계에서 부정확) bias가
   잘못된 쪽으로 수렴한다.

b) **text re-wrapping 후 개행 슬롯·빈 라인의 인덱스 불일치** — Enter로 빈 라인을
   만든 다음 타이핑하면, 엔진의 재래핑이 개행 슬롯 위치를 재계산하며
   `newlineSlots` 배열과 `emptyLines` 배열의 인덱스가 바뀐다. 이전 인덱스의
   커서 rect을 참조하면 다른 행을 가리킨다.

c) **IME 조합 중 textarea.selectionStart와 논리 오프셋이 어긋남** —
   compositionupdate가 caret = start+data.length로 설정하지만, compositionend
   이후 input 이벤트의 textarea.selectionStart가 조합 중의 네이티브 캐럿 위치로
   업데이트된다. compositionend의 `_handleInput`이 textarea.selectionStart를 소비해
   논리 캐럿을 overwrite할 수 있다.

d) **`resync`의 textarea 클램프가 캐럿을 잘못 밀어내는 경우** —
   `resync()`가 `_syncTextareaFromNote`를 호출하여 textarea의 값을 엔진에서
   재설정하면 `textarea.selectionStart`가 0으로 리셋되면서 `_handleInput`의
   `textarea.selectionStart`도 0이 된다. 이 0을 소비하면 커런 오프셋이 0으로
   밀어내진다. **이것은 매우 위험한 시나리오다** — resync가 textarea selection을
   리셋하는지 확인 필요. `textarea.value = plain` 할당 시 브라우저가 자동으로
   selection을 0으로 초기화한다. 뒤이어 setSelectionRange(caret, caret)를
   호출하므로 최종 selection은 caret이 되지만, 그 caret은 focused?.noteOffset
   클램프 값이 아니라 engine plain의 길이 클램프 값이다.

**진단 스크립트** — 4행 이상 fixture로 행별 타이핑 위치 실측:

```ts
// verify-note-caret-boundary-browser.mjs에 추가:
// 7. 4행 fixture("첫째줄\n둘째줄\n셋째줄\n넷째줄")
// 라인 1/2/3 끝에서 각각 타이핑 → 커럿이 각 행에 머무는지 확인
// Enter at 라인 1/2/3 끝 → 커럿이 다음 행 앞에 그려지는지 확인
```

### 9.3 구현 설계

#### 9.3.1 Enter/Backspace bias 분리 — `_handleInput` 수정(즉시)

파일: `note-text-controller.ts` `_handleInput`

개행 수 비교로 Enter 바인딩을 판정하고, Enter이면 boundary bias resolver를
삭제하고 bias 'start'를 유지:

```ts
// 수정: _handleInput
private readonly _handleInput = (): void => {
  const textarea = this._textarea;
  if (textarea === null) return;
  // Enter 감지 — 커밋 직전 본문 캡처
  const prevPlain = this._notePlainText();
  this._commit(textarea.value, textarea.selectionStart);
  const focused = this._manager.focusedNote;
  if (focused !== null && focused.footnoteId === this._footnoteId) {
    const committedPlain = this._notePlainText();
    const isEnter = (committedPlain.match(/\n/g) ?? []).length
      > (prevPlain.match(/\n/g) ?? []).length;
    if (isEnter) {
      // Enter — 캐럿은 다음 라인 앞 소유('start') 본문 :1309 대응
      this._manager.moveNoteCaret(focused.noteOffset, focused.selection, 'start');
    } else {
      // 타이핑 — boundary bias 적용(입력 글자의 행을 따름)
      this._manager.moveNoteCaret(
        focused.noteOffset, focused.selection,
        this.resolveNoteLineBoundaryBias(focused.noteOffset),
      );
    }
  }
  this._mountInOwnedFrame();
  this._updateOverlays();
};
```

#### 9.3.2 WU-2 `_handleEnter`와 결합 — Enter 인터셉트(근본)

`_handleKeydown`에 Enter case 추가:
```ts
if (ev.key === "Enter" && !ev.shiftKey) {
  ev.preventDefault();
  this._handleEnter();
  return;
}
```

`_handleEnter`에서 bias 'start'를 직접 설정하고 `_handleInput` 경로를
우회하므로 boundary bias resolver가 호출되지 않는다. 이것이 근본 해결입니다.
`_handleInput`의 개행 감지 스위치는 위험 완화용 안전망으로 유지합니다.

#### 9.3.3 다중 라인 커서 이탈 — 원인별 수정

원인 (a): `resolveNoteLineBoundaryBias`가 커버리지 경계에서 잘못된 판정 —
`getCursorRect`가 커버리지 경계에서 동일한 coverage를 반환하도록
`_coverageForOffset`의 `find_owning_host`를 재검토.

원인 (d): `resync`의 textarea 클램프 — `_syncTextareaFromNote`의
`textarea.value = plain` 할당이 네이티브 selection을 리셋할 수 있음:
`textarea.value` 할당이 네이티브 selection을 클러어하지 않음(동일 값이면 무작동).
하지만 값이 다르면(외부 변경) 값이 교체되면서 selection이 0으로 리셋된다.
이후 setSelectionRange(caret, caret)가 caret을 복원하나, 그 caret은
focusedNote.noteOffset 클램프 값(논리 커서 권위)이다. 문제는
noteOffset 자체가 stale할 수 있다는 것. resync가 호출될 때 focusedNote의
noteOffset도 함께 재동기가 필요하다.

**수정** — `_syncTextareaFromNote`에서 논리 캐럿을 engine의 plain 길이로
클램프한 후 manager에 반영하는 로직은 이미 배치 1에 있음(confirm —
`:1110`의 `moveNoteCaret(caret, focused.selection ?? null, focused.bias)`).
그러나 caret이 개행 경계에 걸친 경우 클램프된 caret이 잘못된 라인 소유권을
만들 수 있습니다. 이 케이스의 클램프는 `resolveNoteLineBoundaryBias(caret)`를
적용하면 엔진 기하가 소유 행을 판정해줍니다. 하지만 resync 중 composition이
활성이면 boundary bias를 적용하지 않아야 합니다(조합 파괴 방지).

**수정**:
```ts
if (focused !== null && caret !== noteOffset) {
  const bias = (caret !== noteOffset && !this._composition.composing)
    ? this.resolveNoteLineBoundaryBias(caret)
    : (focused.bias ?? 'start');
  this._manager.moveNoteCaret(caret, focused.selection ?? null, bias);
}
```
→ 기존 코드가 이미 bias 보존(`focused.bias`)을 하고 있으므로, 여기에
boundary bias resolver를 추가하는 것은 불필요한 복잡화입니다. 기존 동작(bias 보존)
으로 유지하고, caret이 개행 경계에 걸칠 때는 Enter가 만든 위치이므로
bias 'start'가 이미 올바른 값입니다. 수정 불필요(bias 보존이 올바름).

### 9.4 수용 조건

1. **Enter at 라인 N 끝** — 커럿이 라인 N+1의 앞에 그려짐
2. **Enter at 라인 N 끝 + 개행 이후 빈 행** — 커럿이 빈 행 앞에 그려짐
3. **라인 2/3/4 끝 타이핑** — 커럿이 입력 글자의 행을 따름(잉크-커넥션)
4. **커버리지(이월) 경계 타이핑** — 커럿이 올바른 커버리지의 행을 따름
5. 브라우저 테스트에 4행 시나리오 추가 후 ALL PASS

### 9.5 주의

1. **bias 'start'를 Enter에서 강제할 때, composition 중 Enter(IME 확정)와
   구분하지 마십시오** — IME 조합 중 Esc 취소는 Enter가 아니고,
   Enter는 조합이 아닌 상태에서만 발생합니다.
2. **개행 수 비교 시 `\r\n`이 존재할 수 있습니다** — textarea.value가
   `\r\n`을 포함할 수 있으므로(브라우저에 따라) 개행 수 비교 전
   `normalizePastedText(textarea.value)`를 적용하거나, `/[\n\r]/g`를 사용합니다.
3. **`_handleEnter` 구현 시 preventDefault 후 textarea에 직접 값을 쓰지 마십시오** —
   textarea.value 수동 할당은 native selection을 0으로 리셋할 수 있습니다.
   `replaceTextRange`를 통한 engine 커밋 후 `_syncTextareaFromNote`로 textarea를
   재동기하는 것이 안전합니다.

---

## 10. 주의: 구현 시 금지 사항

1. `notifyNoteTextChange`를 본문의 `_notifyTextChange`로 대체하지 마십시오 —
   본문은 controller를 필수 인자로 받습니다.
2. WU-2의 목록 탈출 구현 시 본문의 `_resolveNextStyleForEnter`가
   `_manager._resolveDocumentStyles(model)`를 소비하는데, 이 메서드가 각주
   엔진 컨텍스트에서 동작하는지 실험 없이 가정하지 마십시오 — 각주 sub-engine은
   독립 `TextFrameEngine.create()` 인스턴스로 본문 컨텍스트와 다릅니다.
3. WU-3의 `_dispatch` 옵션 인자 추가 시 기존 이벤트 발행부(`textChange` 외 모든
   이벤트)에 대한 하위 호환 파괴가 없는지 확인하십시오.
4. WU-4의 `cursorMove` 발행 전 호스트 구독자가 null payload에서 TypeError를
   내지 않는지 확인하십시오.
5. 각주의 `Z_INDEX_NOTE_CURSOR` 값을 변경해서는 안됩니다 — 밑줄 요소의 z-index는
   별도 상수로 추가합니다.


---

## Part X. 공유 텍스트 입력 세션 — 본문·각주 IME/textarea 소유권 공통화 구현 계획

> **원본:** `docs/SHARED_TEXT_INPUT_SESSION_IMPLEMENTATION_PLAN.md` (2026-12-13)  
> **성격:** 본문·각주 두 표면이 같은 `TextInputSession`(조합 상태 + textarea 소유권/타이밍 정책 + 보류 큐)을 소비하도록 통합하는 구현 계획 + 결과 보고 + 후속 결함 수정 기록. §14(Phase K)는 본문의 검증된 키보드·입력 구현을 공유 모듈로 승격하고 각주 병렬 구현을 폐기하는 후속 계획이다.  
> **현행 기준:** 이 Part는 10개 원문 중 **최종 현행**이다. 원문에 자체 결과 보고(§12·§13·§14.7·§14.10)와 수용 계약(§6·§14.4)이 있다.  
> **원문 보존:** 아래는 원문 전체다.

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

---

## Appendix A. 원문 출처와 무결성

> 아래 SHA-256은 통합 문서 작성 시점의 원본 파일 내용에 대한 것이다. 원본이 이후 수정되면 체크섬도 달라진다.
>
> **통합 무결성 검사:** 포함된 원문 블록(생략 3개 절 제외)이 통합 문서에 **연속 문자열**로 존재함을 기계적으로 대조했다(ALL OK). Markdown 코드 펜스는 84개로 짝수다. 생략된 원문 절은 Part III §5(구 WU-C), Part IV §3.5(구 WU-E)·§3.6(구 WU-F)이며, 각 위치에 후속 포인터가 있다.
>
> **D10 추가(2026-12-13):** `SHARED_TEXT_INPUT_SESSION_IMPLEMENTATION_PLAN.md`(1504줄)를 Part X로 원문 전체 그대로 추가했다. 원문 블록은 통합 문서에 연속 문자열로 존재하며(기계 대조 OK), 코드 펜스 24개(짝수)다.

| 순서 | 원본 문서 | 줄 수 | SHA-256 |
|---|---|---|---|
| 1 | `docs/LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md` | 586 | `7e431b8ce8758a190d25f642509831260ac6fb4fd92412e4ad56f9a9fbc93bce` |
| 2 | `docs/LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md` | 408 | `c5852aa1134127d5188a183d894c23f921ab410d6c2cad409847753b4d5a8d7c` |
| 3 | `docs/FOOTNOTE_EDIT_DIALOG_RUN_PRESERVATION_IMPLEMENTATION_PLAN.md` | 186 | `413b5155e9a95de193c9934f5aac093ca51fa4bb9682aa5ee1ad9291ca53e769` |
| 4 | `docs/FOOTNOTE_IN_CONTEXT_EDITING_IMPLEMENTATION_PLAN.md` | 109 | `45ab41e77af96e0db6415e5ddb33453a17977a2a9d9eeff36081398e8744d238` |
| 5 | `docs/NOTE_EDITING_COMPLETION_IMPLEMENTATION_PLAN.md` | 282 | `17a3bd9ad38256287b1f4bbd40f546ba3110f88dde96dcbb70ce7b431036ead1` |
| 6 | `docs/TABLE_STORY_FOOTNOTE_REFLOW_IMPLEMENTATION_PLAN.md` | 127 | `e10c8219a3969e54114b643fc3d9a3ad73da84bf44148f08549f735d877ea5fe` |
| 7 | `docs/NOTE_NUMBERING_AND_ENDNOTE_CONTENT_SYNC_DEFECT_FIX_IMPLEMENTATION_PLAN.md` | 248 | `bc7df94aaefb40197af912f8655fccf6d392054973ef3e394c511c084875e85a` |
| 8 | `docs/NOTE_EDITING_SHARED_MECHANISM_IMPLEMENTATION_PLAN.md` | 901 | `b16378c60e3821cfe8c7815071040646447e7757f61ecf93f723e6d9b543c0dc` |
| 9 | `packages/layout-element/docs/NOTE_EDITING_PARITY_ROADMAP.md` | 828 | `fe207924ed49cf5c2fa4d474d80c7ea17209810c5f8c3d91be5dd555a9b585ef` |
| 10 | `docs/SHARED_TEXT_INPUT_SESSION_IMPLEMENTATION_PLAN.md` | 1504 | `69b4cafcb0bef4255e0892eeb7e029a4046f8b16b98f154b70e5e295c75d5f96` |

## Appendix B. 검증 에이전트용 재검증 체크리스트

### B.1 Part별 핵심 테스트 파일

| Part | 핵심 테스트·검증 파일 |
|---|---|
| I | `number-formatting.test.ts`, `run-map-tokens.test.ts`, `document-cleanup.test.ts`, `features.test.ts`, `panel-registry.test.ts`, `cross-ref-engine.test.ts`, `toc-engine.test.ts`, `index-engine.test.ts`, `note-numbering.test.ts`, `footnote-layout.test.ts`, `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts`, `long-doc-byte-identity.test.ts` |
| II | `long-doc-remove.test.ts`, `layout-op.schema.test.ts`, `tool-catalog.test.ts`, `editor-commands.test.ts` |
| III | `note-content-splice.test.ts`, `long-doc-ui.test.tsx` |
| IV | `footnote-layout.test.ts`, `note-text-controller.test.ts`, `scripts/verify-note-edit.mjs`, `scripts/verify-note-caret-boundary-browser.mjs` |
| V | `note-edit-manager.test.ts`, `note-text-controller.test.ts`, `long-doc-ui.test.tsx`, `note-edit-dialog-entry.integration.test.tsx`, `scripts/verify-note-edit.mjs`, `scripts/check-dist-stamp.mjs` |
| VI | `table-story-footnote.test.ts`, `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts`, `scripts/verify-engine-node.mjs` |
| VII | `note-area-numbering-element-path.test.ts`, `endnote-sync-typing.test.ts`, `note-numbering.test.ts`, `footnote-pdf.test.ts`, `note-edit-manager.test.ts`, `note-text-controller.test.ts`, `long-doc-edit-commands.test.ts`, `long-doc-remove.test.ts` |
| VIII | `update-footnote-body.test.ts`, `core-purity.test.ts`, `surface-parity.test.ts`, `note-edit-manager.test.ts`, `note-text-controller.test.ts`, `scripts/verify-note-entry-browser.mjs`, `scripts/verify-engine-node.mjs`, `scripts/verify-note-edit.mjs`, `scripts/benchmark-note-typing.mjs`, `scripts/check-dist-stamp.mjs` |
| IX | `note-text-controller.test.ts`, `note-content-splice.test.ts`, `footnote-layout.test.ts`, `find-replace-document.test.ts`, `find-highlight-overlay.test.ts`, `scripts/verify-note-edit.mjs`, `scripts/verify-note-caret-boundary-browser.mjs`, `scripts/verify-note-entry-browser.mjs` |
| X | `text-input-session.test.ts`, `text-input-ownership.test.ts`, `key-policy.test.ts`, `key-router.test.ts`, `mouse-selection.test.ts`, `core-purity.test.ts`, `surface-parity.test.ts`, `note-text-controller.test.ts`, `text-edit-composition-cursor.test.ts`, `scripts/verify-note-ime-browser.mjs`, `scripts/verify-note-navigation-anchor.mjs`, `scripts/verify-note-caret-boundary-browser.mjs` |

### B.2 재검증 시 확인할 구조적 금지 위반

- [ ] `packages/layout-element/src/engine/` 신규/수정 파일에 `window`/`document`/`HTMLElement` 참조 0건 (`verify-engine-node.mjs`).
- [ ] `src/edit/core/`에 `LayoutTextFrameElement|StoryEngine|footnoteId|coverage|TextFrameEngine` 등 표면 고유 단어 0건 (`core-purity.test.ts`).
- [ ] 각주 본문 기록이 `updateFootnoteBody`/`updateFootnoteContent`/`updateEndnoteContent` 단일 경로를 벗어나지 않는다.
- [ ] `note.content`에 번호·separator가 침입하지 않는다(`displayOffset = noteOffset + prefixLen`).
- [ ] 새 run 맵·새 각주 조판·새 endnote 미러가 없다(기존 유틸 재사용).
- [ ] 각주/미주 미사용 문서와 standalone 표 프레임의 산출이 byte-identical이다.
- [ ] `toc.generate`/`toc.update`/`index.generate`의 역연산 경고가 유지된다(클라이언트 히스토리 권위).
- [ ] `git commit`이 사용자 명시 요청 없이 수행되지 않았다.

### B.3 우선 재검증 순서(권장)

1. **Part X** — 최신 문서이며, 원문에 자체 결과 보고(§12·§13·§14.7·§14.10)가 있고 기본 구현은 호스트 `363473a5` / `67deb641` 및 서브모듈 `8ed0735`로 커밋되었다(현재 작업 트리 미커밋 변경분은 Appendix E 후속 감사 보완분). `text-input-session`·`key-policy`/`key-router`·`verify-note-ime-browser`·`verify-note-navigation-anchor`(52항목)·`verify-note-caret-boundary-browser`(14항목)를 실표면에서 확인한다.
2. **Part IX** — WU-1~WU-5 구현은 확인되었고, 후속 0.9.6(문서 undo)·0.9.7(hanging indent UI)은 Appendix E.2·E.4에서 전용 단위·통합 테스트(`layout-editor-note-undo.integration.test.tsx`, `long-doc-ui.test.tsx`)가 보완되었다. WU-1~WU-5와 §0.9의 신규 계약을 실표면에서 확인한다.
3. **Part VII** — 번호 매김·미주 동기화 결함 A/B의 재현 회귀와 byte-identity를 확인한다.
4. **Part VI** — 표 스트림·조각 carry·standalone 셀 밴드·pdf-gen 패리티를 확인한다.
5. **Part II** — `inverseOps` 재제출과 DESTRUCTIVE_OPS 승인 흐름을 확인한다.
6. **Part I/III/IV** — 4대 기능 기반·런 보존·1차 인컨텍스트 계약을 기존 테스트로 확인한다.
7. **Part V/VIII 재확인** — 원문 검증 기록이 있는 단계도 현재 HEAD에서 재실행해 기록과의 차이를 보고한다.

### B.4 원문에 기록된 검증 결과의 위치

| 기록 | 위치 | 내용 |
|---|---|---|
| D5 1~7차 재검증 | Part V §6.1 | 체인 클릭 오프셋, 교차 프레임 선택 밴드, note 단축키, F1~F4, UX·캐럿 색상, 미주 목록 정렬 |
| D5 한계 근본 해소 | Part V §6.2 | pending 서식, 리본 반영, parked 커버리지, 체인 순서 |
| D5 재차 검증 명령·판정 | Part V §6.3 | tsc, vitest, verify-note-edit, check-dist-stamp, 역반전 검출력 |
| D8 결과 보고 | Part VIII §15.1~§15.4 | Phase A/C 구현, Phase B 실제 구현 차이, phantom end/문단 파이프라인, V1~V11 검증 수정 |
| D8 hanging indent | Part VIII §16.3 | hang ON/W 스케일/기본 false/인쇄/재조판 revert 방지 |
| 후속 textarea 앵커 | §0.9.1 | `48775d6`; `verify-note-entry-browser` 11항목, `note-text-controller.test.ts` |
| 후속 레지스트리/개행 슬롯 | §0.9.2·§0.9.3 | `ced60de`; `note-text-controller.test.ts`, `footnote-layout.test.ts` |
| 후속 단일 비스레드 찾기 | §0.9.5 | `c274ebf`; `find-replace-document.test.ts` 8번, `find-highlight-overlay.test.ts` 9번 |
| 후속 렌더 오버플로 경계 | §0.9.4 | `8503d90`; `footnote-layout.test.ts` overflow 테스트 |
| 후속 문서 undo/hanging UI | §0.9.6·§0.9.7 | `7127ce1e`·`9cbddaa4`; 전용 테스트 없음 — 실표면 재검증 필요 |
| D10 구현 결과 | Part X §12 | 세션 단위 12·소유권 7·파리티 IME/수명, `verify-note-ime-browser` 25항목, vitest 817→844 |
| D10 후속 결함 수정 | Part X §13 | 클릭 카운터 위치 인식(`mouse-selection.test.ts` 5항목)·수직 내비게이션 textarea 동기·기준선 vitest 849 |
| D10 Phase K 결과 | Part X §14.7 | `key-policy`/`key-router` 코어 승격, 각주 스위치 폐기, `verify-note-navigation-anchor` 44→52항목, vitest 879 |
| D10 빌드·다운스트림 | Part X §14.10 | dist 스탬프 `8600f391c19a…`(298 파일), layout-editor 754·dto 27·pdf-gen 85 |

## Appendix C. 알려진 한계·후속 과제

> 원문이 "한계" 또는 "후속"으로 명시한 항목과, 2026-12-12 소스 대조에서 판정이 바뀐 항목을 함께 기록한다. 해소된 항목은 해소 근거를 표시한다.

| 구분 | 항목 | 상태/근거 |
|---|---|---|
| D5 §6.2 | 오버셋 꼬리 커서(표시 컨텐츠 밖 — 소유 프레임 부재) | 정의 동작 — 해소 대상 아님. 현재 소스도 past-end/오버셋 계약 유지 |
| D5 §6.2 | note 문단 필드 주입(표시는 currentStyle 제공) | **해소** — B-4a `applyNoteParagraphStyle`/`applyNoteParagraphStyleName` + `applyTextStyle` note 라우팅, D9 WU-2 nextStyle·목록 탈출. 목록·번호 매기기 **생성 UI**는 리본 비활성(A-8) 유지. §0.9.9 |
| 후속 `4498e48` | 각주·미주·목차 구분자 기본값 | **계약 변경** — `\t`(`RIGHT_INDENT_TAB_CHAR`, 좌우 밀기) → `NORMAL_TAB_CHAR`(U+E000, 일반 탭). `DEFAULT_FOOTNOTE_OPTIONS`/`DEFAULT_ENDNOTE_OPTIONS`/TOC 기본값. §0.9.10 |
| D6 NF6(b) | 행 블록 원자성(row-span 경계 스냅) | 계약 고정 — InDesign도 row-span 페이지 분할 방지 |
| D6 NF6(d) | `measureContentHeightMm`의 `_columnBodyHeightMm` stash/restore | 측정 계약 — 해소 대상 아님. 렌더 경로는 §0.9.4의 `_effectiveColumnHeightMm`/`_bodyColumnHeightMm` 공개 메서드를 소비 |
| D6 NF6 standalone | standalone 표 프레임의 셀 하단 밴드 유지 | 설계 결정 — 스트림 전환 시 각주 가시성 손실 방지 |
| D8 §8.2 | 각주 밴드의 실제 텍스트 프레임 승격 | 트리거 충족 전까지 하지 않음 |
| D8 §15.3 | 각주 내 목록·들여쓰기 등 완전한 문단·라인 파이프라인 | **부분 해소** — 문단 속성·명명 문단 스타일·nextStyle·목록 탈출 지원. 목록 생성 UI는 비활성. 완전한 목록 파이프라인 요구 시 §8.2 재평가. §0.9.9 |
| D7 §1.3 | 각주 flavor의 다이얼로그 조회 지연 잔여 의심 | WU-F 엔진 조회 소스화로 제거. 잔여 관측 시 앱 표면 후속 조사 |
| D9 §9 | Enter bias/다중 라인 커서 이탈 | **구현 확인** — `_handleEnter` + 개행 슬롯 주차 + 라인 밴드 이동. `verify-note-caret-boundary-browser` 10항목. §0.9.3·§0.9.8. 현재 HEAD 재검증 필요 |
| D9 §2·§8 | WU 표에는 WU-5가 없고, §8은 WU-5(P0)를 먼저 실행하도록 지시 | **해소** — 실제 구현은 WU-5 포함. §0.9.8 |
| D9 §1.2·§3~§9 | §1.2는 `note-text-adapter.ts` 신설·기존 컨트롤러 삭제를 제안하지만, §3~§9 스케치와 실제 커밋은 `note-text-controller.ts` 수정 경로 | **해소(실제 구조 확정)** — `note-text-controller.ts` 수정 경로, `note-text-adapter.ts` 파일 없음. §0.9.8 |
| D9 §4.3 | nextStyle 체인 해석의 각주 컨텍스트 확인 | **해소** — `_resolveNoteNextStyleName` + `resolveNextParagraphStyleName(_noteDocumentStyles)`. §0.9.8 |
| D9 §5.2 | `textChange` payload의 `footnoteId` 추가 | **해소** — `EditManagerEvent.footnoteId` + `updateFootnoteContent` dispatch. §0.9.8 |
| D9 §6.3 | `cursorMove` null payload 호스트 안전성 | **해소** — `_notifyNoteCursorMove`가 null + `footnoteId`, 호스트 null-safe. §0.9.8 |
| 후속 `48775d6` | textarea 캐럿 앵커(네이티브 스크롤 추적) | **구현** — `_paintCaret`이 `getCursorRect` rect에 textarea 배치. `verify-note-entry-browser` 11항목. §0.9.1 |
| 후속 `ced60de` | 장문 레지스트리 엔진 단일 소스 / `newlineSlots` / 라인 밴드 | **구현** — `_layoutStructure`/`_rawData`가 `engine.data` 우선, `FootnoteGlyphBlock.newlineSlots`, `enumerateFootnoteNoteLines`. §0.9.2·§0.9.3 |
| 후속 `c274ebf` | 단일(비스레드) 각주 찾기/하이라이트 | **구현** — `collectNoteCoverageEntries` 폴백. `find-replace-document.test.ts` 8번·`find-highlight-overlay.test.ts` 9번. §0.9.5 |
| 후속 `8503d90` | 렌더 오버플로 경계 = 배치 경계 | **구현** — `paragraph-canvas`/`paragraph-print`가 `_effectiveColumnHeightMm`/`_bodyColumnHeightMm` 소비. `footnote-layout.test.ts` overflow 테스트. §0.9.4 |
| host `9cbddaa4` | 각주 옵션 hanging indent 토글 | **구현 및 단위 테스트 보완** — `footnote-options-dialog.tsx` 체크박스 + `long-doc-ui.test.tsx` UI 토글 테스트 추가. §0.9.7 |
| host `7127ce1e` | 각주 편집 중 문서 undo 허용 | **구현 및 통합 테스트 보완** — `layout-editor.tsx`가 `focusedNote`에서 문서 undo/redo + `layout-editor-note-undo.integration.test.tsx` Undo/Redo 회귀 테스트. §0.9.6 |
| D10 §13.4 | 본 계획 + §13 구현이 커밋 없이 작업 트리에 누적 | 후속 과제 — 커밋은 사용자 명시 요청 시에만. 그린필드 세션은 현재 HEAD+작업 트리를 기준으로 하고 reset 금지 |
| D10 §13.3 | `navigateVertical` textarea 동기가 애드혹 CDP 스크립트로만 재현 방어 | **해소** — Part X §14 K-0에서 `verify-note-navigation-anchor.mjs`(44→52항목)로 정식 등재. §14.7.2 |
| D10 §14.7.3 | `packages/layout-element` `pnpm build`(dist 갱신) 미실행 | **해소** — Part X §14.10에서 승인 후 빌드·다운스트림 재검증. dist 스탬프 `8600f391c19a…` |

### C.1 검증 공백

- `7127ce1e`(문서 undo/redo)와 `9cbddaa4`(hanging indent UI 토글)의 전용 테스트는 Appendix E 보완으로 각각 `layout-editor-note-undo.integration.test.tsx`와 `long-doc-ui.test.tsx`에 추가되었다. 다만 `9cbddaa4` UI 테스트는 `EditManager`를 부분 모킹하므로(`editor-commands.test.ts`가 영속성을 별도 검증), 실브라우저 통합 점검은 유지한다.
- `48775d6`·`ced60de`·`c274ebf`·`8503d90`은 커밋에 테스트가 포함되어 있으나, 현재 HEAD에서 전체 회귀(tsc/vitest/verify-note-edit/verify-note-entry-browser/pdf-gen)를 재실행해야 한다.
- §0.9.8의 WU-1~WU-5 구현 확인은 코드 대조 결과이며, 실제 브라우저 IME·조합 밑줄·Enter nextStyle은 `verify-note-edit`/`verify-note-caret-boundary-browser`/`note-text-controller.test.ts`로 재검증한다.
- D10(Part X)의 기본 구현(§5·§12·§13·§14)은 호스트 `363473a5` / `67deb641` 및 서브모듈 `8ed0735`로 커밋되었으며, 현재 작업 트리에는 Appendix E 감사 보완분이 누적되어 있다. 재검증은 현재 작업 트리 상태를 기준으로 수행하고, `packages/layout-element/dist/` 재빌드 승인 후 다운스트림 최종 확인이 필요하다.

## Appendix D. 문서 사용 시 주의

1. **원문 링크:** 각 Part의 `[링크](./...)`는 원문 위치 기준이다. 통합 문서에서 링크를 따라갈 때는 저장소 루트와 원본 문서 경로를 함께 확인한다.
2. **기준선 혼동:** Part VIII §3은 `2879d7b` 기준선, Part V §6.3은 2026-12-09 검증 기준, Part IX는 2026-12-12 구현 기준, Part X는 2026-12-13 구현 기준(layout-element `039f89d`, 호스트 `799c9397` 기준선 + 작업 트리 누적)이다. 서로 다른 시점의 수치를 직접 비교하지 않는다.
3. **소스 대조 업데이트:** §0.9는 2026-12-12 현재 소스와 설계 문서의 차이를 기록한다. 원문 계약과 §0.9가 다르면 §0.9를 현행 기준으로 본다. 특히 Part IX의 WU-1~WU-5는 구현 확인되었고, 후속 6건(`48775d6`, `ced60de`, `c274ebf`, `8503d90`, `9cbddaa4`, `7127ce1e`)이 추가되었다. Part X(2026-12-13)의 표면 이벤트 처리 통일(`TextInputSession`·`key-policy`/`key-router`)은 Part X의 자체 결과 보고(§12·§13·§14.7·§14.10)를 현행 기준으로 본다.
4. **검증 수치:** 원문에 기록된 테스트 수치는 그 시점의 기준선이다. 현재 HEAD에서 재실행한 수치와 다를 수 있으며, 현재 HEAD의 결과를 현행 판정으로 삼는다.
5. **커밋 금지:** 이 문서는 통합 문서이며, 어떤 구현 변경도 포함하지 않는다. `git commit`은 사용자 명시 요청 시에만 수행한다.
6. **layout-element 승인:** `packages/layout-element/` 수정과 `pnpm build`는 사용자 명시 승인이 필요하다.

---

## Appendix E. 검증 전문 에이전트 독립 감사 및 후속 통합·보완 이력 (2026-12-13)

### E.1 독립 감사 범위 및 총평

- **기준선:** 루트 `67deb641` / `packages/layout-element` `8ed0735`
- **감사 방법:** 2개 검증 전문 에이전트 병렬 감사(① 전체 스위트·Part I~VII·Appendix B.2/C.1 감사, ② Part VIII~X 본문/각주 컨트롤러 코어 통합·S-MECH·A-1·엔진 우선주의·코드 품질 감사)
- **총평:**
  - Part I~X의 핵심 목표, 엔진 우선주의(`src/engine/` DOM 참조 0건), A-1 단일 기록 경로(`DocumentEngine.updateFootnoteBody` / `readFootnote`), S-MECH 핵심(`TextInputSession`, `routeEditableKeyDown`, `guardCompositionInput`, `finalizeOnBlur`/`finalizeOnVisibilityHidden`), 및 테스트 정직성(실제 `<x-layout-document>` + `DocumentEngine` + `EditManager` 기반 검증)은 모두 충실히 달성됨.
  - 단, 본문(`TextEditController`)과 각주(`NoteTextController`·`EditManager`) 사이에 남아 있던 일부 중복 구현, 누락된 `keyup`/`Tab` 라우팅, 사소한 `RULES.md` 위반, UI 테스트 공백, 및 `dist/` 스탬프 불일치가 식별되어 즉시 보완함.

### E.2 발견 사항 및 직접 수정 내역

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Major | `[M-1]` pending 스타일 토글·메트릭 증감 중복 | `PendingStyleState.adjustMetric`/`toggleMetric`을 코어에 통합하고 본문·각주 양쪽이 위임하도록 단일화 | `src/edit/core/pending-style.ts`, `src/edit/text-edit-controller.ts`, `src/edit/note/note-pending-style.ts` |
| Major | `[M-2]` 선택 범위 스타일 토글·메트릭 증감 중복 | `toggleStyleInRunMap`·`adjustMetricInRunMap`을 `run-map.ts`로 추출하고 본문·각주 양쪽이 동일 정규화 경로를 사용하도록 통합 | `src/edit/run-map.ts`, `src/edit/text-edit-controller.ts`, `src/edit/edit-manager.ts` |
| Major | `[M-3]` `NoteTextController` `keyup` 및 `Tab` 라우팅 누락 | `keyup`(`isCursorNavigationKey` → `_notifyNoteCursorMove`) 및 `tab`(`Shift+Tab` right-indent tab 삽입, `Tab` 포커스 이탈 방지 및 `navigateByTab`) 배선 + `surface-parity.test.ts` 파리티 행 추가 | `src/edit/note-text-controller.ts`, `src/edit/core/surface-parity.test.ts` |
| Major | `[M-4]` 숨은 textarea 생성·스타일 중복 | `createHiddenEditTextarea` 공유 헬퍼 추출 (`aria-label` 일관 적용) | `src/edit/hidden-textarea.ts`, `src/edit/text-edit-controller.ts`, `src/edit/note-text-controller.ts` |
| Major | `[M-5]` 단어 경계 스캐너(`findWordStart`/`findWordEnd`) 중복 | `core/keyboard-navigation.ts`로 통합하고 `text-navigation.ts` 중복 제거 | `src/edit/core/keyboard-navigation.ts`, `src/edit/text-navigation.ts` |
| Minor | `[m-1]` `execCommand("copy")` 폴백 중복 및 가드 불일치 | `copyTextWithExecCommandFallback` 공유 헬퍼로 통합 | `src/edit/hidden-textarea.ts`, `src/edit/text-edit-controller.ts`, `src/edit/note-text-controller.ts` |
| Minor | `[m-3]` `_handleDeleteKey` 내 불필요한 `guardCompositionInput` 중복 가드 | `routeEditableKeyDown` 선행 소비 후 도달 불가 가드 제거 | `src/edit/note-text-controller.ts` |
| Minor | `[m-4]` 다중 클릭 매직 넘버 `300` | `MULTI_CLICK_INTERVAL_MS = 300` 상수 추출 및 양 표면 공유 | `src/edit/core/mouse-selection.ts`, `src/edit/text-edit-controller.ts`, `src/edit/note/note-pointer.ts` |
| Minor | `[C.1]` `FootnoteOptionsDialog` `hangingIndent` UI 토글 테스트 공백 | `#fn-hanging-indent` 초기값·토글·저장 페이로드 UI 테스트 추가 | `packages/layout-editor/src/components/dialog/long-doc-ui.test.tsx` |
| Trivial | `[t-1~t-3]` `RULES.md` 코드 규약(`!` 단언, `interface`, `export function`) | `!` 가드 치환, `type` 전환, 화살표 함수 전환 | `src/edit/note/note-navigation.ts`, `src/edit/core/editable-text-surface.ts`, `src/edit/core/cursor-model.ts`, `src/edit/text-navigation.ts` |

### E.3 수정 후 재검증 결과

- **TypeScript (`tsc --noEmit`):** `packages/dto`, `packages/layout-element`, `packages/layout-editor`, `apps/pdf-gen` 모두 **PASS** (오류 0건).
- **Vitest:**
  - `packages/layout-element`: **80파일 / 887테스트 PASS** (신규 파리티 4행 포함, 실패/스킵 0건).
  - `packages/layout-editor` (`long-doc-ui.test.tsx`): **1파일 / 12테스트 PASS** (`hangingIndent` UI 토글 테스트 포함).
- **정적 감시:** `node packages/layout-element/scripts/verify-engine-dom-free.mjs` **PASS**.
- **미실행/보류 항목:**
  - `packages/layout-element/dist/`는 사용자 빌드 승인 전까지 갱신하지 않았으므로(`check-dist-stamp.mjs` mismatch), `layout-editor`·`pdf-gen`·`cts/layout`의 `dist` 소비 재검증은 `pnpm --filter layout-element build` 승인 후 수행 필요.
  - `tsx` 미설치 및 샌드박스 Chromium 제한으로 `verify-engine-node.mjs`·`verify-note-*.mjs` 브라우저 CDP 스크립트는 본 환경에서 미실행.

### E.4 2차 검증 전문 에이전트 독립 재감사 및 추가 통합·보완 내역 (2026-12-13)

- **감사 범위:** 2개 검증 전문 에이전트 병렬 재감사(① Part I~VII · Appendix B.2 · C.1 · 전체 테스트 스위트, ② Part VIII~X · 본문/각주 컨트롤러 코어 통합 · S-MECH · Appendix E 수정분)
- **핵심 판정:** Part I~VII(엔진 우선주의, `omit-when-*` byte-identity, `inverseOps`, `table-story-footnote`, `note-numbering`/`endnote-sync`, `pdf-gen` 패리티) 및 Appendix E 1차 보완은 정직하고 충실히 구현됨. 단, `EditManager` 인라인 스타일 라우팅 누락, `Shift+Tab`·`Shift+Enter`·목록 `Backspace` 동작 불일치, `EditableTextSurface` 액션 실행 경로 미통합, 각주 `Enter` 이중 커밋 등이 추가 식별되어 즉시 보완함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Major | `EditManager.applyInlineStyle`·`toggleInlineStyle`의 `_focusedNote` 누락 | `_focusedNote !== null`일 때 `_applyNoteInlineStyle`·`_toggleNoteSelectionStyle`로 라우팅 | `packages/layout-element/src/edit/edit-manager.ts` |
| Major | `Shift+Tab` 동작 불일치 | 본문 `_handleTabKey`에서 `this._pendingState.value` 적용 및 `_notifyCursorMove(this)` 발행으로 각주와 동일화 | `packages/layout-element/src/edit/text-edit-controller.ts` |
| Major | `Shift+Enter` 동작 불일치 | 각주 `_handleEnterKey`의 `ev.shiftKey` 예외 분기 제거해 본문과 동일하게 목록 탈출·`nextStyle` 경로로 통일 | `packages/layout-element/src/edit/note-text-controller.ts` |
| Major | 각주 블록 시작 `Backspace` 목록 내어쓰기/해제 누락 | `resolveBackspaceListStylePatch`를 코어(`core/paragraph-style.ts`)로 추출하고 본문·각주 `_handleDeleteKey`가 공유 소비 | `packages/layout-element/src/edit/core/paragraph-style.ts`, `text-edit-controller.ts`, `note-text-controller.ts` |
| Major | 클립보드 단축키 실행기 통합 및 `Ctrl+A` `cursorMove` 통일 | `executeClipboardAction`을 코어(`core/clipboard.ts`)로 추출해 본문·각주가 공유하고, 각주 `selectAll`에서도 `_notifyNoteCursorMove` 발행 | `packages/layout-element/src/edit/core/clipboard.ts`, `text-edit-controller.ts`, `note-text-controller.ts` |
| Minor | 각주 선택 상태에서 `Enter` 시 이중 `updateFootnoteContent` | 선택 삭제+개행 삽입을 단일 `setNoteBodyText` 호출로 통합해 레이아웃 패스 1회로 축소 | `packages/layout-element/src/edit/note-text-controller.ts` |
| Minor | `7127ce1e` Redo 검증 및 `surface-parity` 행 보강 | 각주 Undo 통합 테스트에 `Ctrl+Y` Redo 검증 추가, `surface-parity.test.ts`에 `Shift+Tab` pending/cursorMove·`Shift+Enter`·목록 `Backspace`·`Ctrl+A`·`apply/toggleInlineStyle` 4행 추가 | `layout-editor-note-undo.integration.test.tsx`, `surface-parity.test.ts` |
| Trivial | `note-content-splice.ts` 중복 `inlineToPlain(base)` 및 테스트 `RULES.md` 규약 | `inlineToPlain(base)` 단일 구조 분해, `surface-parity.test.ts` 화살표 함수 전환, `core-purity.test.ts` `!` 가드 치환 | `note-content-splice.ts`, `surface-parity.test.ts`, `core-purity.test.ts` |

- **수정 후 재검증 결과:**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `vitest run` **80파일 / 891테스트 PASS**, `verify-engine-dom-free.mjs` **PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `long-doc-ui.test.tsx` + `layout-editor-note-undo.integration.test.tsx` **2파일 / 13테스트 PASS**
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 27테스트 PASS**
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 94테스트 PASS** (단, `packages/layout-element/dist/`는 사용자 빌드 승인 전까지 갱신 보류)

### E.5 3차 검증 전문 에이전트 독립 감사 및 추가 통합·보완 내역 (2026-12-13)

- **감사 방법:** 2개 독립 검증 전문 에이전트 병렬 감사(① Part I~VII · 엔진 우선주의 · `exactOptionalPropertyTypes` · 테스트 정직성 · 코드 규약, ② Part VIII~X · Appendix E · 본문/각주 컨트롤러 코어 통합 · S-MECH · A-1 단일 경로)
- **총평:**
  - Part I~X의 핵심 목표, 엔진 우선주의(`src/engine/` DOM 참조 0건), A-1 단일 기록 경로(`DocumentEngine.updateFootnoteBody` / `readFootnote`), `TextInputSession`·`key-policy`·`key-router` 중심 설계, `omit-when-*` byte-identity, `apps/pdf-gen` 출력 패리티 및 테스트 정직성은 전반적으로 충실히 달성됨.
  - 단, 표 하단 스트림 각주(`LayoutTableElement`) 포인터/해제 누락, 각주 `currentStyle` 선택 교집합·문단 캐스케이드 미반영, `EditManager.reset()` 세션 누수 및 `extractStyleOverrideForRedefine()` 호스트 오염, 미주 변환/옵션 변경 시 신규 미주 프레임 생성 누락, `DocumentEngine.layout()` 1차 패스 stale `_footnoteContext` 경고, 각주 IME `finalize()`/`destroy()`/`_handleBlur`/목록 상속(`styleName`) 및 `NotePointerController` rAF·`Shift+Click`·트리플클릭 불일치 등이 식별되어 직접 보완함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Critical | `[C1]` 표 스트림 각주(`LayoutTableElement`) 포인터 편집·생명주기 계약 누락 | 공통 밴드 라우터(`routeNoteBandMouseDown`/`DblClick`/`Click`) 추출해 `text-frame.element.ts`·`table.element.ts` 공유 및 `table.element.ts` `disconnectedCallback`에 `blurNote()` 추가 | `src/utils/note-band-routing.ts`, `text-frame.element.ts`, `table.element.ts` |
| Critical | `[C2]` `_noteCurrentStyle()` 및 `note-text-surface` 선택 교집합·문단 캐스케이드 무시 | 비접힘 선택 시 인라인·문자/문단 스타일명 혼합·오버라이드·캐스케이드를 본문 `currentStyle`과 동일 계약으로 통합 | `src/edit/edit-manager.ts`, `src/edit/note/note-text-surface.ts` |
| Critical | `[C3]` `EditManager.reset()` 세션 누수 및 `extractStyleOverrideForRedefine()` 호스트 오염 | `reset()`에서 `this.blurNote()` 직접 호출해 세션·리스너 정리, `extractStyleOverrideForRedefine()`에 `_focusedNote !== null` 분기 추가 | `src/edit/edit-manager.ts`, `src/edit/note-edit-manager.test.ts` |
| Major | `[A1-M1]` `convertFootnotesToEndnotes()`·`updateEndnoteOptions()` 신규 미주 프레임 생성 누락 | `_ensureEndnoteStoriesHaveTextFrames` 공통 헬퍼 추출 및 `insertEndnote` 포함 3경로 공유 + 회귀 테스트 추가 | `src/edit/edit-manager.ts`, `src/edit/long-doc-edit-commands.test.ts` |
| Major | `[A1-M2]` `DocumentEngine.layout()` 1차 패스 stale `_footnoteContext` 경고 | `_layoutThreads()` 선행 시 기존 무장 엔진의 `_footnoteContext` 초기화해 허위 미해결 경고 제거 | `src/engine/document-engine.ts` |
| Major | `[A1-M4]` 선택 속성 명시적 `undefined` 대입(`exactOptionalPropertyTypes` 대비) | 조건부 스프레드·키 제거로 전환 | `footnote-layout.ts`, `index-engine.ts`, `index-engine.test.ts`, `table-engine.ts`, `document.element.ts` |
| Major | `[A2-M1]` `note-navigation.ts`의 `key-router` 의미 매핑 우회 | `EditableNavigationKey` 직접 분기로 전환 및 `text-input-ownership.test.ts` 스캔 범위에 `note/note-navigation.ts` 포함 | `src/edit/note/note-navigation.ts`, `note-text-controller.ts`, `text-input-ownership.test.ts` |
| Major | `[A2-M2]` `NotePointerController` rAF 배칭·`Shift+Click`·pending·선택 이벤트 누락 | rAF 드래그 배칭, `prevOffset` 기반 `Shift+Click`, `focusNote` 동일 오프셋 pending 보존, `_notifyNoteSelectionStart`/`End`·`_suppressLayoutClick` 추가 | `src/edit/note/note-pointer.ts`, `edit-manager.ts`, `note-text-controller.test.ts` |
| Major | `[A2-M3]` 트리플클릭 선택 범위 상반(본문=전체 vs 각주=문단) | 본문 `_onTripleClick`을 `paragraphRangeAt` 문단 선택으로 통일 + `TRIPLE_CLICK_COUNT` 상수화 | `src/edit/text-edit-controller.ts` |
| Major | `[A2-M4]` 각주 IME `finalize()` 커서 점프·조합 `pendingStyle` 누락·`destroy()`·`_handleBlur` | `finalize()` `setSelectionRange` 복원, `update()` `pendingStyle` 전달, `destroy()` `finalizeOnBlur` 추가, `_handleBlur` 무조건 포커스 탈취 제거 | `src/edit/note/note-composition.ts`, `src/edit/note-text-controller.ts`, `note-text-controller.test.ts` |
| Major | `[A2-M5]` 각주 `Backspace`/`Enter` 목록 조회의 `styleName` 상속 무시 | `resolveEffectiveBlockListStyle`·`computeClearedBlockListStylePatch`를 `core/paragraph-style.ts`로 추출해 양 표면 공유 | `src/edit/core/paragraph-style.ts`, `note-text-controller.ts`, `text-edit-controller.ts` |
| Major | `[A2-M6]` `EditManager` 문단/문자 스타일 API 4종 각주 라우팅 누락 | `indentList`·`applyStyleNameThenNext`·`clearParagraphStyleOverrides`·`clearCharacterStyleOverrides` 각주 분기 구현 및 구 주석 정리 | `src/edit/edit-manager.ts`, `src/edit/note-edit-manager.test.ts` |
| Major | `[A2-M7]` `NoteTextController._handlePaste` 오프셋 및 본문 `_applyParagraphPatch` 비정규화 | 붙여넣기 커서를 실제 삽입 후 평문 길이로 계산, `_applyParagraphPatch`에 `normalizeParagraphBlocks`·`_emitStyleChange()` 적용 | `src/edit/note-text-controller.ts`, `src/edit/text-edit-controller.ts` |
| Minor/Trivial | `[A1-m1~m3, A2-m1~m4]` 엔진 높이 직접 소비, `encodeSep`/`decodeSep` 통합, `clipboard.ts` `navigator` 주입화 및 `core-purity` 확장, `use-editor-selection-style.ts` pending 중 문단 동기, `updateFootnoteBody` 빈 `paragraphs` 생략, `!`·매직값·JSDoc·테스트 보강 | `gBlock.heightMm` 직접 사용, `separator-encoding.ts` 추출, `executeClipboardAction` `writeText` 주입 및 `core-purity.test.ts` 전 파일 DOM 전역 검사, `NORMAL_TAB_CHAR` PDF 테스트 및 `!` 제거 | `text-frame.element.ts`, `table.element.ts`, `separator-encoding.ts`, `core/clipboard.ts`, `core-purity.test.ts`, `use-editor-selection-style.ts`, `document-engine.ts`, `footnote-pdf.test.ts` 등 |

- **수정 후 재검증 결과:**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `verify-engine-dom-free.mjs` **PASS**, `vitest run` **80파일 / 894테스트 PASS**
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 27테스트 PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `vitest run` **76파일 / 755테스트 PASS** (`packages/layout-element/dist/`는 사용자 빌드 승인 전까지 갱신 보류 — `check-dist-stamp.mjs` mismatch)
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 95테스트 PASS**
  - `apps/cts/layout`: `tsc --noEmit` **PASS**

### E.6 4차 검증 전문 에이전트 독립 감사 및 설계 보강·통합 수정 내역 (2026-12-13)

- **감사 방법:** 2개 독립 검증 전문 에이전트(`verification-auditor`) 병렬 감사(① 설계 적합성 · Part I~VII · 엔진 우선주의 · 테스트 정직성 · 중복 구현 · `RULES.md` 감사, ② Part VIII~X · 본문/각주 컨트롤러 코어 통합 · S-MECH · `EditableTextSurface` 정적/동작 파리티 감사)
- **설계 적합성 판정 및 보강:**
  - 전반적인 아키텍처(엔진 DOM-free 단일 소스, `DocumentEngine.updateFootnoteBody` 단일 기록 경로, `TextInputSession` · `key-policy` · `key-router` 중심의 코어/어댑터 분리)는 목표에 적합하며, 테스트 통과용 꼼수나 가짜 구현은 발견되지 않음.
  - 다만 상세 설계·구현 대조에서 ① 표 스트림 채널의 `NoteTextSurface.hitTest` 밴드 포함 판정 우회(`inBand = true` 하드코딩), ② `style-shortcuts`의 목록 들여쓰기(`Ctrl+]`/`Ctrl+[`) 각주 미배선, ③ `EditManager.navigateByTab`의 `_focusedNote` 호스트 프레임 미해석, ④ `NoteTextSurface`와 `EditManager` 간 스타일 조회 중복, ⑤ `text-frame.element.ts`와 `table.element.ts` 간 각주 DOM 렌더러 중복, ⑥ `focusTextFrame`의 `_focusedNote` blur 대칭 누락이 확인되어 설계 계약을 보강하고 전량 수정함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Major | 표 스트림 `NoteTextSurface.hitTest` 밴드 포함 판정 우회 | 엔진에 `getFootnoteBandInclusionFromAreas` 및 `getTableFootnoteBandInclusion` 추출하고 `hitTest` `stream` 채널이 밴드 포함을 검증하도록 보강 | `src/engine/footnote-layout.ts`, `src/edit/note/note-text-surface.ts` |
| Major | `EditManager.navigateByTab`의 `_focusedNote` 무시 및 `focusTextFrame` blur 비대칭 | `navigateByTab`이 `getNoteBlockCoverages`로 호스트 프레임(텍스트 프레임/표 위치)을 해석해 다음 프레임으로 이동하고, `focusTextFrame`이 `blurNote()`를 선행 호출하도록 수정 + 회귀 테스트 추가 | `src/edit/edit-manager.ts`, `src/edit/note-edit-manager.test.ts` |
| Major | `Ctrl+]`/`Ctrl+[` 목록 들여쓰기 단축키 각주 누락 | `parseStyleShortcut`·`applyStyleShortcutCommand`에 `indentList` 명령 통합해 본문·각주 양 표면이 단일 코어 파서를 공유하도록 통합 + 파리티 테스트 추가 | `src/edit/core/style-shortcuts.ts`, `text-edit-controller.ts`, `note-text-controller.ts`, `edit-manager.ts`, `surface-parity.test.ts` |
| Major | `NoteTextSurface`와 `EditManager` 간 노트 스타일 조회 중복 | `queryNoteRunStyleAt`·`queryNoteCommonStyle`·`queryNoteParagraphStyle`·`queryNoteCurrentStyle`을 단일 모듈로 추출해 양측이 공유 | `src/edit/note/note-style-query.ts`, `note-text-surface.ts`, `edit-manager.ts`, `note/index.ts` |
| Major | `text-frame.element.ts`와 `table.element.ts` 각주 DOM 렌더 중복 | `renderFootnoteAreasToDom` 공유 DOM 렌더러 추출(`DEFAULT_FONT_SIZE`, `GLYPH_WIDTH_RATIO_SCALE = 0.88` 단일화) | `src/utils/note-band-dom.ts`, `text-frame.element.ts`, `table.element.ts` |
| Major | `cut`/`paste`/`Enter` 이벤트 파리티 및 `restoreEditingFocusDeferred` 타이머 정리 | `cut`·`replaceRange`에 `cursorMove`/`styleChange` 발행 통일, `_handleEnterKey` 포커스/쓰기 가드 추가, `EditManager.reset()`에서 `restoreEditingFocusDeferred` 타이머 취소 + 파리티 테스트 추가 | `note-text-controller.ts`, `text-edit-controller.ts`, `edit-manager.ts`, `surface-parity.test.ts` |
| Minor | `NORMAL_TAB_CHAR` PDF 테스트 단언 보강 & 정적 가드 강화 | `footnote-pdf.test.ts`에 `'\t'` 부재 및 글리프 x좌표 수렴 단언 추가, `core-purity.test.ts` 금지 심볼/import 확장, `text-input-ownership.test.ts` 동적 전수 스캔 전환 | `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts`, `core-purity.test.ts`, `text-input-ownership.test.ts` |
| Minor/Trivial | `RULES.md` 준수(`interface`→`type`, `!` 제거, 매직 넘버 상수화, 배럴/임포트 위치, JSDoc) | `TableResizeState`·`FlattenContainer`·`EditManagerEvent`·`ImageMoveResizeEventDetail` `type` 전환, `!` 가드 치환, 상수 추출(`index-collator.ts`, `footnote-layout.ts`, `edit-manager.ts`, `note-pointer.ts`), `overlay-painter.ts`·`use-editor-selection-style.ts` 배럴 경로 정리, `footnote-options-dialog.tsx` 상단 import 이동, `core/*`·`hidden-textarea.ts` `@param`/`@returns` JSDoc 보완 | `table.element.ts`, `text-frame.element.ts`, `edit-manager.ts`, `footnote-layout.ts`, `index-collator.ts`, `note-pointer.ts`, `overlay-painter.ts`, `use-editor-selection-style.ts`, `footnote-options-dialog.tsx`, `layout-editor-note-undo.integration.test.tsx`, `core/*.ts`, `hidden-textarea.ts` |

- **수정 후 재검증 결과 (4차 감사):**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `verify-engine-dom-free.mjs` **PASS**, `vitest run` **80파일 / 898테스트 PASS**
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 27테스트 PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `vitest run` **76파일 / 755테스트 PASS**
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 95테스트 PASS**
  - `apps/cts/layout`: `tsc --noEmit` **PASS**

### E.7 5차 검증 전문 에이전트 독립 감사·설계 보강 및 통합·보완 이력 (2026-12-14)

- **감사 범위:** 2개 독립 검증 전문 에이전트(`verification-auditor`) 병렬 감사(① 엔진·설계 적합성·`maxAreaPercent`·`spanFootnotesAcrossColumns`·`pdf-gen` 패리티·DOM 렌더·`RULES.md`, ② 본문/각주 컨트롤러 코어 통합·S-MECH·`EditingFocusRef` 히스토리 복원·IME/선택/내비게이션 대칭성)
- **설계 적합성 판정 및 보강:**
  - `packages/layout-element`의 `13c1cef`(각주 스패닝) 및 `maxAreaPercent`(1~100, 기본 100 `omit-when-default`, `FootnoteOptionsDialog` + `layout-op.schema.ts` + `editor-commands.ts` 역연산) 확장은 엔진 우선·단일 소스 원칙에 부합한다. 단, ① `solveStreamWithFootnotes`(표 스토리 스트림)의 `maxAreaPercent` 상한 미적용, ② `renderFootnoteAreasToDom`의 `gBlock.decos` 누락 및 `glyphTopRelativeToBlock` x좌표 오프셋, ③ `EditingFocusRef` 확장(`selection`/`bias`)의 `use-editor-history.ts` 미반영(컴파일 오류), ④ `blurNote()`의 `_focusedNote` 선행 초기화로 인한 조합 중 IME 텍스트 유실, ⑤ `note-navigation.ts`의 `resolveShiftClickAnchor` 이중 반전 및 양 표면 `extendSelection` 앵커 복귀 시 `selection` 비-null 잔류가 확인되어 설계 계약과 구현을 함께 보강함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Critical | `use-editor-history.ts` `EditingFocusRef` 타입 불일치 및 불완전 복원 | `restoreEditingFocus`에 `selection`·`bias` 직접 전달하고 사후 중복 `moveNoteCaret` 호출 제거 | `packages/layout-editor/src/hooks/use-editor-history.ts` |
| Critical | `blurNote()` 시 `_focusedNote` 선행 초기화로 IME 조합 텍스트 유실 | `_destroyNoteEditSession()`을 `_focusedNote = null` 이전에 실행(세션 참조 선비움으로 재진입 방지) + 회귀 테스트 추가 | `packages/layout-element/src/edit/edit-manager.ts`, `note-text-controller.test.ts` |
| Major | `renderFootnoteAreasToDom`의 `gBlock.decos` 누락 및 x좌표 오프셋 | 밑줄/취소선 `decos` DOM 렌더 추가, `glyphTopRelativeToBlock` 시 `colLeftMm` 차감 + 단위 테스트 추가 | `packages/layout-element/src/utils/note-band-dom.ts`, `note-band-dom.test.ts` |
| Major | `solveStreamWithFootnotes`의 `maxAreaPercent` 미적용 | `resolveMaxFootnoteBandHeightMm`로 `availableForNotes` 상한 제한 + 회귀 테스트 추가 | `packages/layout-element/src/engine/footnote-layout.ts`, `footnote-layout.test.ts` |
| Major | `note-navigation.ts` `resolveShiftClickAnchor` 이중 반전 및 양 표면 `extendSelection` 앵커 복귀 비-null | 이중 반전 제거(`cursor.offset` 직접 전달), `ctx.releasePendingOnCursorMove()` 호출, 양 표면(`note-navigation.ts` + `text-edit-controller.ts`)에서 `anchor === newOffset` 시 `selection = null` 통일 + 파리티 테스트 추가 | `packages/layout-element/src/edit/note/note-navigation.ts`, `text-edit-controller.ts`, `surface-parity.test.ts` |
| Major | 선택 활성 중 `ArrowLeft`/`Right` 인접 각주 이탈 | `hasActiveSelection` 가드로 선택 축소가 인접 각주 이동보다 우선하도록 수정 + 회귀 테스트 추가 | `packages/layout-element/src/edit/note/note-navigation.ts`, `note-text-controller.test.ts` |
| Major | `handleSelectCloseRestoreFocus` 각주 포커스 무시 및 `NoteTextController` `focus` 리스너 누락 | 호스트 `<Select>` 닫힘 포커스 복원을 `captureEditingFocus` + `restoreEditingFocusDeferred`로 통합, `_textarea` `focus` 리스너(`_handleFocus`)로 캐럿 가시성 복원 | `packages/layout-editor/src/components/layout-editor.tsx`, `packages/layout-element/src/edit/note-text-controller.ts` |
| Minor/Trivial | `navigateToAdjacentFootnote` stream 마운트 누락, `RULES.md` 규약(`exactOptionalPropertyTypes`, `!`, 매직값 스코프, `arrow-first`, `= undefined`) | `ensureTextFrameMounted` 채널 무관 호출, `document-normalize.ts` 조건부 스프레드, `document-engine.ts` `!` 제거, `table-story-engine.ts` 상수 모듈화, `pending-style.ts` `= undefined` 제거, `use-editor-history.ts` `arrow-first` 및 조건부 스프레드 + 파리티 테스트 보강 | `edit-manager.ts`, `document-normalize.ts`, `document-engine.ts`, `table-story-engine.ts`, `core/pending-style.ts`, `use-editor-history.ts`, `surface-parity.test.ts` |

- **수정 후 재검증 결과 (현재 HEAD + 작업 트리):**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `verify-engine-dom-free.mjs` **PASS**, `vitest run` **81파일 / 928테스트 PASS** (신규 `note-band-dom.test.ts` 및 파리티 3행·IME blur·stream `maxAreaPercent` 포함)
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 28테스트 PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `vitest run` **76파일 / 756테스트 PASS**
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 95테스트 PASS**
  - `apps/cts/layout`: `tsc --noEmit` **PASS**
  - *(보류)* `packages/layout-element/dist/` 재빌드는 사용자 명시 승인 후 실행 필요 (`check-dist-stamp.mjs`).

### E.8 6차 검증 전문 에이전트 독립 감사 및 보완·통합 이력 (2026-12-14)

- **감사 범위:** 2개 독립 검증 전문 에이전트(`verification-auditor`) 병렬 감사(① 설계 적합성 · 엔진 우선주의 · `maxAreaPercent` · `solveStreamWithFootnotes` · `omit-when-*` · `RULES.md` · 전체 패키지 빌드/테스트, ② Part VIII~X · 본문/각주 컨트롤러 코어 통합 · S-MECH · `EditableTextSurface` · `NotePointerController` · 중복/규약 감사)
- **설계 적합성 및 정직성 판정:**
  - `src/engine/` DOM 참조 0건(`verify-engine-dom-free.mjs` PASS), `DocumentEngine.updateFootnoteBody` 단일 기록 경로, `TextInputSession`·`key-policy`·`key-router`·`EditableTextSurface`·`PendingStyleState`·`core/paragraph-style` 중심의 코어 통합은 정직하고 충실히 달성됨(테스트 통과용 꼼수·가짜 구현 없음).
  - 다만 ① `solveStreamWithFootnotes`의 `yOffsetMm` 미전달·Y 재측정 누락 및 `solveColumnWithFootnotes`/`solveSpanningFootnotes` 분할 각주 경로의 `refineMeasuredListAtActualY` 누락, ② `note-navigation.ts` 인접 각주 이동의 `Alt`/`Ctrl`/`Meta` 수정자 가드 누락, ③ `NotePointerController`의 0길이 선택(`{ start: x, end: x }`) 잔류 및 드래그·더블/트리플클릭 시 `pendingNextStyle` 미해제, ④ `EditManager._noteParagraphBlockRange` 중복, ⑤ `EditableTextSurface.applyParagraphStyle`/`replaceRange`의 본문·각주 비대칭, ⑥ `maxAreaPercent` 매직 넘버 및 `PendingStyleState` 중복 `_lastStyleJson` 초기화가 식별되어 전량 보완함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Major | `packages/layout-element/dist/` 스탬프 불일치 (`check-dist-stamp.mjs`) | 사용자 빌드 승인 대기 — 다운스트림(`layout-editor`·`pdf-gen`·`cts/layout`)은 구 `dist/` 기준으로만 검증됨을 명시 | `packages/layout-element/dist/` |
| Minor | `solveStreamWithFootnotes` `yOffsetMm` 미사용 및 분할 각주 Y 재측정 누락 | `solveStreamWithFootnotes`에 `yHints` 기반 `yOffsetMm` 재측정 루프 추가, `solveColumnWithFootnotes`·`solveSpanningFootnotes` 분할 경로에 `refineMeasuredListAtActualY` 적용 + 회귀 테스트 추가 | `packages/layout-element/src/engine/footnote-layout.ts`, `footnote-layout.test.ts` |
| Minor | `handleNoteNavigation` 인접 각주 경계 이동 수정자 가드 누락 | `left`/`right`/`up`/`down` 경계 점프 모두 `!ctrlKey && !metaKey && !altKey` 가드 통일 + 회귀 테스트 추가 | `packages/layout-element/src/edit/note/note-navigation.ts`, `note-text-controller.test.ts` |
| Minor | `NotePointerController` 0길이 선택 잔류·`pendingNextStyle` 미해제·`Shift+Click` 알림 누락 | `_flushDragMoveAt`·`beginDrag`에서 `anchor === target` 시 `selection = null` 정규화, 드래그/더블/트리플클릭 시 `_releaseNotePending()` 호출, `Shift+Click` 스타일/커서 알림 보강 + 회귀 테스트 추가 | `packages/layout-element/src/edit/note/note-pointer.ts`, `note-text-controller.test.ts` |
| Minor | `EditManager._noteParagraphBlockRange` 중복 구현 | 중복 메서드 제거 후 코어 `resolveTargetBlockRange` 단일화 | `packages/layout-element/src/edit/edit-manager.ts` |
| Minor | `EditableTextSurface.applyParagraphStyle`·`replaceRange` 본문/각주 비대칭 | `applyParagraphStyleOverridePatch`를 `core/paragraph-style.ts`로 추출해 양 표면 공유, `TextEditController.replaceRange` `bias`를 개행 여부 분기로 통일 + 파리티 테스트 2행 추가 | `packages/layout-element/src/edit/core/paragraph-style.ts`, `text-edit-controller.ts`, `edit-manager.ts`, `surface-parity.test.ts` |
| Minor | `maxAreaPercent` 인라인 매직 넘버 (`100`·`99`·`1`) | `MAX_AREA_PERCENT_UNLIMITED`·`PERCENT_DIVISOR`·`MIN_MAX_AREA_PERCENT`·`MAX_MAX_AREA_PERCENT`·`DEFAULT_MAX_AREA_PERCENT` 상수화 | `footnote-layout.ts`, `edit-manager.ts`, `footnote-options-dialog.tsx` |
| Trivial | `PendingStyleState` 중복 `_lastStyleJson = null` 초기화 | `this.set(...)` 내부 리셋과 중복된 `adjustMetric`·`toggleMetric` 후행 리셋 제거 | `packages/layout-element/src/edit/core/pending-style.ts` |

- **수정 후 재검증 결과 (현재 HEAD + 작업 트리):**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `verify-engine-dom-free.mjs` **PASS**, `vitest run` **81파일 / 933테스트 PASS**
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 28테스트 PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `vitest run` **76파일 / 756테스트 PASS** (`footnote-options-dialog.tsx` 수정 후 `long-doc-ui.test.tsx` 13테스트 포함)
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 95테스트 PASS**
  - `apps/cts/layout`: `tsc --noEmit` **PASS**, `vitest run` **16파일 / 108테스트 PASS**
  - *(보류)* `packages/layout-element/dist/` 재빌드는 사용자 명시 승인 후 실행 필요 (`check-dist-stamp.mjs` mismatch — 다운스트림 패키지는 미빌드 `dist/` 기준).

### E.9 7차 검증 전문 에이전트 독립 감사·설계 검증 및 통합·보완 이력 (2026-12-14)

- **감사 범위:** 2개 독립 검증 전문 에이전트(`verification-auditor`) 병렬 감사(① 설계 적합성·Part I~VII·엔진 우선주의·`omit-when-*`·`pdf-gen` 패리티·`RULES.md`·테스트 정직성, ② Part VIII~X·본문/각주 컨트롤러 코어 통합·S-MECH·`EditableTextSurface`·`EditManager`·`layout-editor` 키보드/히스토리)
- **설계 적합성 및 정직성 판정:**
  - 엔진 우선주의(`verify-engine-dom-free.mjs` PASS), `DocumentEngine.updateFootnoteBody` 단일 기록 경로, `TextInputSession`·`key-policy`·`key-router`·`EditableTextSurface`·`PendingStyleState` 중심의 코어 통합, `omit-when-*` byte-identity 모두 목표에 적합하며 테스트 통과용 꼼수나 저질 구현은 발견되지 않음.
  - 다만 본문/각주 컨트롤러 간 미세 비대칭(visibilitychange `textChange` 미발행 및 `document.visibilityState` 가드, `getInsertionStyle` 개행 경계 무시, `captureEditingFocus`/`restoreEditingFocus` 본문 `bias` 누락, `_onClick`/`Shift+Click` 스타일·커서 알림 누락, `_applyInlineStyle` `normalizeRunMap` 미적용, `_applyTextStyle` 패치 루프 중복), `pdf-gen` 신규 옵션(`maxAreaPercent`·`hangingIndent`·`spanFootnotesAcrossColumns`) 패리티 테스트 공백, `layout-editor` 키보드 가드 누락 및 `RULES.md` 세부 위반이 식별되어 전량 보완함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Major | `TextEditController._handleVisibilityChange` `visibilityState` 가드 및 `textChange` 미발행 | `!document.hidden && document.visibilityState !== "hidden"` 가드 통일 및 `onNotifyTextChange` 배선 + 파리티 단언 보강 | `packages/layout-element/src/edit/text-edit-controller.ts`, `surface-parity.test.ts` |
| Major | `TextEditController.getInsertionStyle` 개행(`\n`) 경계 무시 | `plainText[offset - 1] !== "\n"` 가드 추가해 `NoteStyleQuery.queryNoteRunStyleAt`과 동일 계약으로 통일 + 파리티 테스트 추가 | `packages/layout-element/src/edit/text-edit-controller.ts`, `surface-parity.test.ts` |
| Major | `EditManager.captureEditingFocus`/`restoreEditingFocus` 본문 `bias` 누락 | `EditingFocusRef` `text` 분기에 `bias` 추가, `TextEditController.setCursor(pos, bias)` 및 `focusTextFrame` `cursorBias` 지원 + 파리티 테스트 추가 | `packages/layout-element/src/edit/edit-manager.ts`, `text-edit-controller.ts`, `surface-parity.test.ts` |
| Major | `TextEditController._onClick`·`_onMouseDown` (`Shift+Click`) `_emitStyleChange()`/`_notifyCursorMove` 누락 | `NotePointerController`와 동일하게 스타일·커서 변경 이벤트 발행 통일 | `packages/layout-element/src/edit/text-edit-controller.ts` |
| Major | `TextEditController._applyTextStyle` 패치 루프 중복 및 `_applyInlineStyle` 정규화 비대칭 | `applyParagraphStyleOverridePatch` 재사용으로 중복 제거, `_applyInlineStyle`에 `normalizeRunMap` 적용 + 파리티 테스트 추가 | `packages/layout-element/src/edit/text-edit-controller.ts`, `surface-parity.test.ts` |
| Major | `pdf-gen` `maxAreaPercent`·`hangingIndent`·`spanFootnotesAcrossColumns` 패리티 테스트 공백 | `extractPostData` 기반 3종 인쇄 패리티 회귀 테스트 추가 | `apps/pdf-gen/src/document-pdf/footnote-pdf.test.ts` |
| Major | `use-editor-keyboard.ts` `focusedNote` 가드 누락 및 매직 넘버 | `onOverrideAllMasterFrames`·`Escape` 선택 가드에 `focusedNote` 추가, `editor-commands.ts`·`footnote-options-dialog.tsx` 상수화 | `packages/layout-editor/src/hooks/use-editor-keyboard.ts`, `editor-commands.ts`, `footnote-options-dialog.tsx` |
| Minor/Trivial | `key-router` `deleteKey` 반환값, `DOUBLE/TRIPLE_CLICK_COUNT`·`CLICK_CONSUME_CLEANUP_DELAY_MS` 상수화, `style-shortcuts` 도달 불가 분기, `RULES.md` (`footnote-layout` `FOOTNOTE_LINE_KEY_EPSILON_MM`, `text-frame-engine` `type-first`/`!`, `document-normalize` `arrow-first`, `footnote-layout.test.ts` 정리) | `routing.deleteKey` 반환값 전파, 클릭/타이머 상수 단일화, `applyStyleShortcutCommand` 도달 불가 `return false` 제거, 엔진 `RULES.md` 규약 일괄 정합 | `core/key-router.ts`, `core/mouse-selection.ts`, `core/style-shortcuts.ts`, `note-pointer.ts`, `edit-manager.ts`, `footnote-layout.ts`, `text-frame-engine.ts`, `document-normalize.ts`, `footnote-layout.test.ts` |

- **수정 후 재검증 결과 (7차 감사):**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `verify-engine-dom-free.mjs` **PASS**, `vitest run` **81파일 / 936테스트 PASS**
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 28테스트 PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `vitest run` **76파일 / 756테스트 PASS**
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 98테스트 PASS**
  - `apps/cts/layout`: `tsc --noEmit` **PASS**, `vitest run` **16파일 / 108테스트 PASS**
  - *(보류)* `packages/layout-element/dist/` 재빌드(`check-dist-stamp.mjs` mismatch)는 사용자 빌드 승인 후 실행 필요.

### E.10 8차 검증 전문 에이전트 독립 감사·설계 보강 및 통합·보완 이력 (2026-12-14)

- **감사 범위:** 2개 독립 검증 전문 에이전트(`verification-auditor`) 병렬 감사(① 설계 적합성·Part I~VII·엔진 우선주의·`omit-when-*`·`pdf-gen` 패리티·`RULES.md`·문서 정합성, ② Part VIII~X·본문/각주 컨트롤러 코어 통합·S-MECH·`EditableTextSurface`·`NoteCompositionController`·`spliceNoteContent`·`use-editor-history`·파리티 테스트 정직성)
- **설계 적합성 및 정직성 판정:**
  - `src/engine/` DOM 참조 0건(`verify-engine-dom-free.mjs` PASS), `DocumentEngine.updateFootnoteBody` 단일 기록 경로, `TextInputSession`·`key-policy`·`key-router`·`EditableTextSurface`·`PendingStyleState` 중심의 코어 통합, `omit-when-*` byte-identity, `apps/pdf-gen` 인쇄 패리티 모두 목표에 적합하며 테스트 통과용 꼼수나 저질 구현은 발견되지 않음.
  - 다만 ① `restoreSnapshot`의 `snapshot.focusedNote` 존재 시 `blurNote()` 누락, ② `NoteCompositionController.finalize()`의 `textarea.value` 덮어쓰기, ③ `spliceNoteContent`의 `cursorOffset` 미전달로 인한 동일 문자 연속 구간 오분할, ④ `EditManager.insertTextVariable` 각주 라우팅 누락, ⑤ `TextEditController`와 `NoteTextController` 간 `Enter`/`Backspace`/`Delete` 이벤트·`stopPropagation`·`_onMouseDown` 중복 발행·`_onMouseUp` 드래그 복귀 알림 비대칭 및 블록 루프 중복, ⑥ `core/mouse-selection.ts`의 rAF 전역 직접 호출, ⑦ `surface-parity.test.ts` 약한 단언 및 통합 보고서 구문 불일치가 식별되어 전량 보완함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Major | `restoreSnapshot` 각주 세션 정리 보완 | `snapshot.focusedNote`가 존재하는 복원 시에도 `element.data` 교체 전 `blurNote()`로 구 세션을 정리하도록 보완(`!snapshot.focusedNote` 시에는 `7127ce1e` 세션 유지 계약 보존) | `packages/layout-editor/src/hooks/use-editor-history.ts` |
| Major | `NoteCompositionController.finalize()` 미커밋 `textarea.value` 덮어쓰기 | `textarea.value`가 이미 갱신된 경우 덮어쓰지 않고 보존하며 `Math.max(compositionData.length, taComposed)`로 커서 위치 산출(합성 테스트 미갱신 시에만 보정) | `packages/layout-element/src/edit/note/note-composition.ts` |
| Major | `spliceNoteContent` 동일 문자 연속 구간 `cursorOffset` 분할 누락 | `NoteContentSpliceOptions.cursorOffset` 추가 및 순수 삽입(`delLen === 0`) 성립 시에만 커서 위치로 재앵커, `EditManager.setNoteBodyText`에서 `focused.noteOffset` 전달 + 회귀 테스트 추가 | `packages/layout-element/src/edit/note-content-splice.ts`, `edit-manager.ts`, `note-content-splice.test.ts` |
| Major | `EditManager.insertTextVariable` 각주 라우팅 누락 | `_focusedNote !== null`일 때 `_insertNoteTextVariable`로 라우팅해 원자 변수 토큰 삽입·커서·오버레이·스타일/커서 이벤트 발행 + 파리티 테스트 추가 | `packages/layout-element/src/edit/edit-manager.ts`, `note-text-controller.ts`, `surface-parity.test.ts` |
| Major | `TextEditController` 포인터/키보드 이벤트 비대칭·중복 및 블록 루프 중복 | `_onMouseDown` 중복 `_emitStyleChange`/`_notifyCursorMove` 제거, `_onMouseUp` `hadDrag` 시 `selectionEnd`/`styleChange`/`cursorMove` 통일, `_handleDeleteKey`/`_handleEnterKey` `stopPropagation?.()` 및 `_notifyCursorMove` 통일, `_clearParagraphStyleOverrides`·`_applyTextStyle`·`applyStyleNameThenNext`를 코어 `applyParagraphBlockOverlay`·`applyStyleNameThenNextToBlocks`로 단일화 | `packages/layout-element/src/edit/text-edit-controller.ts`, `edit-manager.ts` |
| Major | `surface-parity.test.ts` 약한 단언 보강 및 신규 파리티 행 추가 | `Ctrl+ArrowRight`(`6`)·`Shift+Down`(`3`)·`Escape`(`10`)·`replaceRange` 양 표면 `bias` 정확한 단언으로 강화, `Backspace`/`Delete`·`IME compositionupdate→blur`·`insertTextVariable` 파리티 행 3건 추가 (`canvas.element.ts` `ctx.setLineDash?.` 방어 포함) | `packages/layout-element/src/edit/core/surface-parity.test.ts`, `canvas.element.ts` |
| Minor | `core/mouse-selection.ts` `requestAnimationFrame`/`cancelAnimationFrame` 코어 순수성 위반 | `FrameScheduler` 주입 파라미터 추출(미지정 시 타이머 폴백, 호스트에서 rAF 주입) 및 `core-purity.test.ts` `DOM_GLOBAL` 정규식에 `requestAnimationFrame\|cancelAnimationFrame` 추가 | `packages/layout-element/src/edit/core/mouse-selection.ts`, `core-purity.test.ts`, `note-pointer.ts`, `text-edit-controller.ts` |
| Minor | `RULES.md` 코드 규약 및 문서 정합성 | `editor-commands.ts`·`document-normalize.ts` `100` 상수화, `paragraph-print.ts` `DEFAULT_FONT_WEIGHT` 적용, `use-editor-keyboard.ts` `ZOOM_DEFAULT_PERCENT` 상수화, `layout-editor.tsx` `./dialog` 배럴 통합, 통합 보고서 §0.5/§0.7/§0.9.9/B.3 구문 정정 | `editor-commands.ts`, `document-normalize.ts`, `paragraph-print.ts`, `use-editor-keyboard.ts`, `dialog/index.ts`, `layout-editor.tsx`, `LONG_DOCUMENT_AND_NOTE_EDITING_INTEGRATED_IMPLEMENTATION_AND_VERIFICATION_REPORT.md` |

- **수정 후 재검증 결과 (8차 감사):**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `verify-engine-dom-free.mjs` **PASS**, `vitest run` **81파일 / 940테스트 PASS**
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 28테스트 PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `vitest run` **76파일 / 756테스트 PASS**
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 98테스트 PASS**
  - `apps/cts/layout`: `tsc --noEmit` **PASS**, `vitest run` **16파일 / 108테스트 PASS**
  - *(보류)* `packages/layout-element/dist/` 재빌드(`check-dist-stamp.mjs` mismatch)는 사용자 명시 빌드 승인 후 실행 필요.

### E.11 9차 검증 전문 에이전트 독립 감사·설계 보강 및 통합·보완 이력 (2026-12-14)

- **감사 범위:** 2개 독립 검증 전문 에이전트(`verification-auditor`) 병렬 감사(① 설계 적합성·Part I~VII·엔진 우선주의·`maxAreaPercent`·`spanFootnotesAcrossColumns`·`omit-when-*`·`pdf-gen` 패리티·`RULES.md`, ② Part VIII~X·본문/각주 컨트롤러 코어 통합·S-MECH·`EditableTextSurface`·`EditManager`·`layout-editor` 에이전트/검색/히스토리 통합)
- **설계 적합성 및 정직성 판정:**
  - 엔진 우선주의(`verify-engine-dom-free.mjs` PASS), `DocumentEngine.updateFootnoteBody` 단일 기록 경로, `TextInputSession`·`key-policy`·`key-router`·`EditableTextSurface`·`PendingStyleState` 중심의 코어 통합, `omit-when-*` byte-identity, `apps/pdf-gen` 인쇄 패리티 모두 목표에 적합하며 테스트 통과용 꼼수나 저질 구현은 발견되지 않음.
  - 다만 ① 프로그램적 본문 blur/destroy(`_blurInternal`/`destroy`) 시 진행 중인 IME 조합·rAF 입력 유실, ② 에이전트 op(`applyLayoutOps`)의 `focusedNoteId` 가드 누락, ③ 찾기/바꾸기(`replaceMatch`/`replaceAllMatches`)의 `focusedNote` blur 누락, ④ 각주 내비게이션의 원자 변수 토큰 스냅(`snapVariableOffset`) 누락, ⑤ `use-editor-history`의 본문 `cursorBias` 보존 누락, ⑥ 표 스트림(`stream`) 채널 각주의 `_materializeOwnedNoteFrame` 미지원, ⑦ 각주 네이티브 `dblclick` 단어 선택 및 삭제 시 고아 토큰 정리 누락, ⑧ Enter 목록 탈출·`nextStyleName` 해석 중복 및 `surface-parity.test.ts` 파리티 행 공백/`RULES.md` 세부 위반이 식별되어 설계 계약을 보강하고 전량 수정함.

| 구분 | 항목 | 수정 내용 | 대상 파일 |
|---|---|---|---|
| Critical | 본문 `_blurInternal`/`destroy` 시 IME 조합·rAF 커밋 유실 | `_finalizeInputOnBlur` 헬퍼로 통합해 `_blurInternal`·`destroy`·`_onBlur` 모두 `finalizeOnBlur`+`normalizeNow` 수행(각주 `NoteTextController.destroy`와 S-MECH 대칭) + 파리티 테스트 추가 | `packages/layout-element/src/edit/text-edit-controller.ts`, `surface-parity.test.ts` |
| Critical | `applyLayoutOps` 에이전트 op의 `focusedNoteId` 가드 누락 | `ApplyOpsDeps.focusedNoteId` 추가 및 `footnote.setContent`·`footnote.remove`·`note.convert` 실행 전 `ErrorCode.TEXT_FOCUSED` 거부 + 단위 테스트 추가 | `packages/layout-editor/src/lib/editor-commands.ts`, `layout-editor.tsx`, `editor-commands.test.ts` |
| Critical | 찾기/바꾸기(`replaceMatch`·`replaceAllMatches`) `focusedNote` blur 누락 | `focusedTextFrame`과 대칭으로 `deps.manager.focusedNote !== null` 시 `blurNote()` 호출 | `packages/layout-editor/src/lib/find-replace-session.ts` |
| Major | 각주 내비게이션 원자 변수 토큰 스냅(`snapVariableOffset`) 누락 | `note-navigation.ts` `NavContext`에 `snapVariableOffset` 연결 + `surface-parity.test.ts` 원자 토큰 Arrow 좌우 스냅 검증 추가 | `packages/layout-element/src/edit/note/note-navigation.ts`, `surface-parity.test.ts` |
| Major | `use-editor-history` 본문 `cursorBias` 누락 | `EditorSnapshot.cursorBias` 추가해 `captureEditingFocus`의 본문 `bias`를 캡처하고 `focusTextFrame(..., { cursorBias })`로 복원 | `packages/layout-editor/src/hooks/use-editor-history.ts` |
| Major | 표 스트림(`stream`) 채널 `_materializeOwnedNoteFrame` 미지원 | `entry.channel === 'stream'` 시 `x-layout-table`의 `engine === entry.tableEngine` 마운트를 판정하도록 보완 | `packages/layout-element/src/edit/edit-manager.ts` |
| Major | 각주 네이티브 `dblclick` 단어 선택 미연결 | `NotePointerController.handleDoubleClick`·`NoteTextController.handleNoteDoubleClick` 추가(`_handledDoubleClickInClick` 중복 방지), `routeNoteBandDblClick` 배선 + 회귀 테스트 추가 | `note/note-pointer.ts`, `note-text-controller.ts`, `utils/note-band-routing.ts`, `text-frame.element.ts`, `table.element.ts`, `note-text-controller.test.ts` |
| Major | Enter 목록 탈출·`nextStyleName` 해석 중복 및 파리티 테스트 보강 | `resolveEnterAction`을 `core/paragraph-style.ts`로 추출해 본문·각주 단일화, `surface-parity.test.ts`에 `extractStyleOverrideForRedefine('paragraph')`·Enter 선택 대체/`nextStyleName` 행 추가 | `core/paragraph-style.ts`, `text-edit-controller.ts`, `note-text-controller.ts`, `surface-parity.test.ts` |
| Minor | 각주 삭제 시 고아 장문 토큰 정리 누락 및 호스트 마스터 포커스 | `EditManager._pruneOrphanedNoteTokens`를 `NoteTextController._handleDeleteKey`에 연결, `layout-editor.tsx` `handleManagerFocus`/`handleScroll`에 `focusedNote` 반영 | `edit-manager.ts`, `note-text-controller.ts`, `layout-editor.tsx` |
| Minor/Trivial | `RULES.md` 코드 규약(`DEFAULT_FONT_WEIGHT` 단일화, `arrow-first`, `!` 제거, 매직 넘버 상수화, `@inheritdoc` JSDoc) | `note-band-dom.ts` `@/constants/defaults` import, `document-normalize.ts`·`paragraph-print.ts`·`use-editor-history.ts`·`editor-commands.ts` 화살표 함수·상수화, `text-edit-controller.ts` `EditableTextSurface` `@inheritdoc`, `note-text-controller.test.ts` `!` 가드 치환 | `note-band-dom.ts`, `document-normalize.ts`, `paragraph-print.ts`, `use-editor-history.ts`, `editor-commands.ts`, `text-edit-controller.ts`, `note-text-controller.test.ts` |

- **수정 후 재검증 결과 (9차 감사):**
  - `packages/layout-element`: `tsc --noEmit` **PASS** (0 errors), `verify-engine-dom-free.mjs` **PASS**, `vitest run` **81파일 / 944테스트 PASS**
  - `packages/dto`: `tsc --noEmit` **PASS**, `vitest run` **3파일 / 28테스트 PASS**
  - `packages/layout-editor`: `tsc --noEmit` **PASS**, `vitest run` **76파일 / 757테스트 PASS**
  - `apps/pdf-gen`: `tsc --noEmit` **PASS**, `vitest run` **22파일 / 98테스트 PASS**
  - `apps/cts/layout`: `tsc --noEmit` **PASS**, `vitest run` **16파일 / 108테스트 PASS**
  - *(보류)* `packages/layout-element/dist/` 재빌드(`check-dist-stamp.mjs` mismatch)는 사용자 명시 빌드 승인 후 실행 필요.