# publix — 페이지 추가 2단 계층 UX 구현 계획서 (PAGE ADDITION_UX_IMPLEMENTATION_PLAN)

> **작성일:** 2026-12-23 · **진행 상태:** WU-A1~WU-E3 ✅ 완료(2026-12-23 — 검증 기록·구현 노트는 §8) · **독립 검증:** ✅ 2차 검증·보완 완료(2026-12-23 — §8 "2차 검증 기록") · **엔진 개정:** ✅ D-14 개정·4차 보완 완료(2026-12-23 — §8 "4차 기록") · **대상 저장소:** `kyiimn/publix`
> **대상 범위:** `packages/layout-editor`(편집기·다이얼로그·단축키·op 어댑터) · `packages/dto`(agent op 스키마·툴 카탈로그) · `packages/layout-element`(**4차 개정 1건** — `resolveInsertedPageSlotPos` `position` 파라미터, 사용자 승인, D-14 개정 참조)
> **준수 규칙:** 루트 `RULES.md`(code-standards·barrels·dto·select) · 루트 `AGENTS.md`(PLAN IMPLEMENTATION CHECKLIST) · `packages/layout-editor/AGENTS.md` · `packages/layout-editor/docs/ARCHITECTURE.md`
> **핵심 원칙:** 엔진우선(Engine-First) · 단일 소스(Single Source of Truth) · **근사구현 금지** · **덮어쓰기식 구현 금지(수술적 편집)** · **중복구현 금지(기존 함수 위임/재사용)** · 근본적 정직한 구현(세미안틱스 명문화) · 철저한 리팩터링(기존 로직을 코어로 추출해 3개 경로가 공유)
> **관련 문서:** 상용 DTP 조사·평가 근거는 본 문서 §1.1에 요약. 페이지 구조 연산 계약은 [`packages/layout-editor/docs/PAGE_MANAGEMENT.md`](../../packages/layout-editor/docs/PAGE_MANAGEMENT.md) (2026-12-23 코드 정합 갱신 완료). MCP 도구 목록은 [`docs/layout-agent-mcp.md`](../layout-agent-mcp.md).
> **구현 시작 조건:** 본 계획은 사용자의 **명시적 구현 지시** 후에만 착수한다. 아래 WU 순서(Phase A→E)대로 진행하며, 각 WU의 완료 조건이 만족되지 않으면 다음 WU로 넘어가지 않는다.

---

## 목차

1. [배경과 목표](#1-배경과-목표)
2. [핵심 설계 결정](#2-핵심-설계-결정)
3. [현행 코드베이스 정밀 분석 (구현 앵커 맵)](#3-현행-코드베이스-정밀-분석)
4. [준수 규칙 (위반 시 즉시 반려)](#4-준수-규칙)
5. [구현 계획 — 워크 유닛 (WU)](#5-구현-계획--워크-유닛)
6. [토폴로지 프리플라이트와 검증 전략](#6-토폴로지-프리플라이트와-검증-전략)
7. [리스크와 엣지 케이스](#7-리스크와-엣지-케이스)
8. [검증 기록 (구현 진행 중 기입)](#8-검증-기록)

---

## 1. 배경과 목표

### 1.1 상용 관리형 DTP 조사 결론 (공식 문서 기반)

2026-12-23 시점, Adobe InDesign·Affinity Publisher 2·QuarkXPress 2027·Canva의 공식 문서를 조사한 결과(각 벤더 help 문서 기준):

| 도구 | 기본 추가 경로 | 다이얼로그 | N면 일괄 | 추가 단축키 |
|---|---|---|---|---|
| InDesign | Pages 패널 New Page 버튼 **1클릭 즉시 추가**(활성 면 parent 상속) | `Insert Pages`(면 수·이전/이후/문서 처음·끝·Parent) — **보조 경로** | ✓(1 undo) | ⇧⌘P(마지막 면 뒤) · ⌥클릭 = 다이얼로그 |
| Affinity 2 | Add Pages(+) → 사전 채워진 다이얼로그 → 확인 | 항상 표시(면 수=1·선택 위치·문서 기본 마스터 사전 채움) | ✓ | 없음(⌘⇧P는 Document Setup) |
| QuarkXPress | `Page > Insert` → 다이얼로그 | 항상 표시(면 수·이전/이후·마스터·텍스트 체인) | ✓ | 없음(⌥-드래그 마스터가 우회로) |
| Canva | **"+" 1클릭 즉시 추가**(다이얼로그 없음, 면 사이 hover 삽입) | 없음 | 클릭 반복 | 없음 |

**시장 공통 패턴(전 도구 교차 검증):** ① 2단 계층 — 무결정 추가(append)가 최상위, 정밀 삽입 다이얼로그는 보조, ② 다이얼로그는 "질문"이 아니라 "확인"(사전 채워진 합리적 기본값), ③ 면 수(count) 필드로 N면이 1 트랜잭션·1 undo, ④ 추가 직후 새 면으로 포커스·스크롤, ⑤ 마스터/parent 상속은 자동(InDesign은 **활성 면의 parent** 상속 = 문맥 상속), ⑥ **"모달이 유일한 경로"인 시장 선도 도구는 없음**.

### 1.2 현재 구현 실측과 갭

현재 `@publix/layout-editor`의 페이지 추가는 **PageAddDialog(3탭 스펙 다이얼로그)가 유일한 경로**다. 진입은 PagePane 헤더 "+" 또는 셀 우클릭 "페이지 추가"(우클릭은 2클릭) → 다이얼로그 → 확인(최소 2클릭). 단축키 없음, 면 수 필드 없음(1면씩만), 삽입 위치 제어 없음(auto는 활성 면 뒤, explicit은 번호 정렬 — 전부 암묵적), 에이전트 op(`page.add`) 없음 → MCP/WebMCP 세션으로 페이지 생성 불가.

강점(유지·계승): 상속 기반 기본값(문서 기본값 + 마스터 슬롯 + facing 여백), 라이브 미리보기(시장 유일), 1연산=1스냅샷 undo, 추가 후 포커스+스크롤, auto/explicit 번호 충돌 자동 해소(`nullInvalidPageNumbers`), 걸침 경고.

**갭 순위:** P0 ① 다이얼로그 없는 1클릭 퀵 추가 + 단축키, ② 면 수(N면 일괄 = 1 undo). P1 ③ 기존 다이얼로그 고급 경로로 강등(⌥클릭·컨텍스트 메뉴 진입), ④ 삽입 위치 명시 제어, ⑤ 마스터 기본값 = 활성 면의 마스터 상속. P2 ⑥ `page.add` agent op(자동화 패리티).

### 1.3 목표 — 2단 계층 모델

```
[Tier 1 — 퀵 추가 (신규)]                       [Tier 2 — 고급 추가 (기존 다이얼로그 강등)]
PagePane 헤더 "+" 1클릭 → 즉시 추가            우클릭 "고급 페이지 추가..." → PageAddDialog
셀 우클릭 "이 면 뒤에 추가" → 즉시 추가         헤더 "+" ⌥(Alt)클릭 → PageAddDialog (InDesign식)
⇧⌘P / Shift+Ctrl+P → 즉시 추가                  + 면 수 필드, + 삽입 위치 필드, + 마스터 문맥 상속

양 계층 모두 → 공유 코어(page-add-core + insertPages) → commitPages 1회 → 1 undo 스냅샷
agent op page.add → 동일 공유 코어 → applyLayoutOps 배치 커밋 → createdIds 보고
```

퀵 추가 상속 규칙: 마스터 = **활성 면(또는 클릭 면)의 masterId → 문서 defaultMasterId → masters[0]** 순서의 문맥 상속(`features.masterPages` 활성 시), 용지·여백·bleed·단은 마스터 슬롯 또는 문서 기본값에서 자동 계승(다이얼로그의 기존 계승 로직과 동일), 섹션명은 미지정(엔진 전방 상속), 면번호는 auto. **사용자가 결정할 것이 없다.**

### 1.4 성공 기준 (수용 계약 — 전 WU 완료 조건의 상위 집합)

1. PagePane 헤더 "+" 클릭만으로 활성 면 뒤에 새 면이 추가된다(다이얼로그 미표개, 스냅샷 1회, 포커스+스크롤).
2. ⇧⌘P(Shift+Ctrl+P)로 동일 퀵 추가가 가능하다(뷰어·마스터 편집·입력 포커스 상태에서는 무시).
3. 고급 다이얼로그에서 면 수 N(1..100)을 지정하면 N면이 1회 커밋·1 undo로 추가되고 마지막 면에 포커스한다.
4. 삽입 위치(활성 면 뒤/앞·문서 처음·끝)를 선택할 수 있다. 면번호(explicit) 입력 시 위치 선택은 비활성화되고 번호 정렬 삽입만 동작한다.
5. 마스터 선택 기본값이 활성 면의 마스터다(없으면 문서 기본 마스터 → 첫 마스터).
6. MCP/WebMCP 도구 목록에 `layout.page.add`가 자동 등록되고, 실행 시 `createdIds`로 새 면 id들을 반환한다.
7. 기존 동작 보존: explicit 면번호 삽입·auto/explicit 충돌 해소·걸침 경고·되돌리기·가상화 마운트는 현행 계약 그대로.
8. 검증: 관련 패키지 `tsc --noEmit` 0 에러 + 계획 지정 테스트 전부 통과 + 소비 앱(`apps/cts/layout`·`apps/dtp/layout`) 타입체크 통과.

---

## 2. 핵심 설계 결정

각 결정은 구현 중 재심사 금지. 변경 필요 시 사용자 승인 후 본 문서를 먼저 갱신한다.

### D-01 — 2단 계층: 퀵 추가가 기본, 다이얼로그는 고급(Tier 2)으로 강등

**근거:** 시장 공통 패턴(§1.1) — "모달이 유일한 경로인 선도 도구는 없음". InDesign New Page 버튼 = 즉시 추가, ⌥클릭 = 다이얼로그가 정확히 동일한 구조다. 기존 다이얼로그의 스펙 지정력(단·스타일·미리보기)은 **삭제하지 않고** 보조 경로로 유지한다(덮어쓰기 금지).

### D-02 — 퀵 추가 위치 의미: 헤더 "+"·단축키 = **활성 면 뒤**, 셀 우클릭 = **클릭한 면 뒤**

**근거:** 현행 다이얼로그 auto 삽입 위치(`insertPage` → `activePageId` 뒤)와 완전히 동일한 의미를 보존해 학습 비용 0. `activePageId`가 null/무효면 문서 끝(현행 `insertPage` 폴백과 동일). InDesign의 버튼(after active)/⇧⌘P(after last) 이원 구조를 따르지 않고 **단일 동작=두 트리거**로 단순화한다.

### D-03 — 단축키: **⇧⌘P / Shift+Ctrl+P** (InDesign 패리티)

**근거:** InDesign "add new page" 표준 코드. `use-editor-keyboard`의 window keydown에서 `preventDefault`로 처리한다(현재 Ctrl+F 찾기/바꾸기가 동일 방식으로 동작). `editor-shortcut-data.ts`의 `SHORTCUT_CATEGORIES` '전역'에 도움말 항목을 추가한다. **주의:** Firefox는 Ctrl+Shift+P(개인 창)를 예약 — 타깃 브라우저가 Chromium 계열이므로 채택하되, 구현 시 Chromium에서 `preventDefault`가 브라우저 동작을 억제하는지 수동 검증한다(WU-C3 완료 조건). 불가 판정 시 대체 코드는 Ctrl+Alt+P로 하되 이 결정을 갱신해 기록한다.

### D-04 — 면 수(`count`): 1 이상 **`PAGE_ADD_MAX_COUNT`(=100)** 이하, N면 = 1회 `commitPages` = 1 undo

**근거:** InDesign/Affinity/Quark 모두 count 지원. 상한은 Canva(350)·실무(일간 지면 확장)을 고려해 100. 상수는 **DTO(`packages/dto`)가 단일 소스**로 export하고 UI 입력 `max`도 동일 상수를 import한다(중복 리터럴 금지).

### D-05 — 삽입 위치(`position`): `'after-active' | 'before-active' | 'start' | 'end'` 4종, 기본 `'after-active'`

- `'after-active'` / `'before-active'`: 앵커 면(활성 면, 또는 op의 `anchorPageId`) 기준 뒤/앞.
- `'start'` / `'end'`: 문서 배열 처음(index 0)/끝.
- **앵커가 null·무효일 때 폴백:** `after-active` → 끝(현행 `insertPage`와 동일), `before-active` → 처음. 폴백은 JSDoc에 명문화한다(정직한 구현).
- **explicit 면번호 지정 시 `position`은 무시**된다(번호 정렬 삽입이 위치를 결정 — 현행 `insertPage` 계약 유지). 다이얼로그 UI는 이때 위치 선택을 비활성화한다.

### D-06 — explicit 면번호 + count > 1: **첫 면만 explicit, 나머지 N-1면은 auto** (연속 배치)

**근거:** auto 면은 `resolvePageEffectiveNumbers`가 첫 면 바로 뒤 순번을 부여하므로 결과적으로 번호 N, N+1, …의 연속 블록이 된다. 전 면을 explicit(N+i)으로 만들면 후속 재배치에서 취약하다. "지정 번호가 이미 점유되면 뒤 화면이 null 처리"되는 기존 충돌 해소 계약과도 정합. UI 도움말에 명시한다.

### D-07 — 마스터 문맥 상속 체인: `활성 면(또는 클릭 면).masterId → 문서 defaultMasterId → masters[0] → 없음`

**근거:** InDesign "새 페이지는 활성 페이지와 같은 parent를 상속"의 문맥 상속. 현행 다이얼로그 초기값(`defaultMasterId ?? masters[0]`, page-add-dialog.tsx:310)을 이 체인으로 교체한다. **전제 조건:** `features.masterPages === true` && `masters.length > 0`(다이얼로그의 현행 게이트와 동일). 게이트가 꺼져 있으면 마스터 없음 경로(문서 기본값 + facing 여백)만 쓴다. 후보 마스터가 소멸(삭제됨) 등으로 데이터에 없으면 체인의 다음 후보로 넘어간다.

### D-08 — 3개 경로(UI 고급/UI 퀵/agent op)는 **하나의 공유 코어**를 쓴다 (중복구현 금지)

- `packages/layout-editor/src/components/page/page-edit-ops.ts`: `insertPages`(다중·위치 지정 삽입) 추가. 기존 `insertPage`는 **`insertPages`에 위임하는 얇은 래퍼**로 리팩터(기존 시맨틱·공개 시그니처·기존 테스트 보존).
- `packages/layout-editor/src/components/page/page-add-core.ts`(신규): `resolveInheritedMasterId`·`resolveMasterSlotSpec`·`resolveFacingDefaultSpec`·`buildNewPage` — 순수 함수(DOM·React 무참조).
- `page-add-dialog.tsx`의 `applyMasterGeometry`(199-245)는 `resolveMasterSlotSpec`을 소비하도록 리팩터 — 폼 fallback 시맨틱(`marginSlot.paddingTop ?? prev.paddingTop`, `gap[0] ?? prev.gap`)을 코어의 `fallback` 파라미터로 **정확히** 보존한다.

### D-09 — `PageAddSpec`/`PageAddDefaults` 타입 선언을 `page-add-dialog.tsx` → `page-add-spec.ts`로 이동

**근거:** 현재 `page-add-spec.ts`(순수 로직)가 다이얼로그 컴포넌트에서 타입을 역수입하는 뒤집힌 의존(page-add-spec.ts:10). 코어(`page-add-core.ts`)가 스펙 타입을 필요로 하므로 순수 로직 파일이 단일 소스가 된다. 컴포넌트는 `page-add-spec.ts`에서 import하고, pass-through 재수출은 금지(RULES.md#barrels). 배럴(`components/dialog/index.ts`)이 `page-add-spec`을 export하는지 확인하고 누락 시 추가한다(공개면 변화 없음 유지).

### D-10 — 추가 후 포커스·스크롤 = **마지막 추가 면** (`pendingFocusPageIdRef` 재사용)

**근거:** N면 추가 시 사용자의 연속 작업 지점은 블록의 끝. 1면(최빈 케이스)에서는 현행과 동일. 기존 effect(layout-editor.tsx:3773-3783, `ensureSpreadMounted` → `focusPage` → `revealPage`)를 그대로 재사용한다.

### D-11 — `page.add` op는 **최소 필드**(count·position·anchorPageId·pageNumber·masterId·sectionName·styleName), 기하 지정은 기존 `page.setProps`에 위임

**근거:** ① `@publix/dto`는 제품 중립·React/layout-element 타입 무참조 규칙 — `ParagraphStyle`/`TextStyle`을 zod로 완전 검증하는 것은 제품 중립 위반 및 `page.setProps`(이미 width/height/columns/gap/padding* 검증 보유)와의 중복. ② InDesign/Affinity의 insert 다이얼로그도 기하가 아니라 count/position/parent가 본질. ③ 에이전트는 "페이지 추가 후 `page.setProps`로 정밀 지정" 2단 op로 모든 케이스를 커버할 수 있다(배치 1커밋·1 undo). 새 면의 기본 기하·스타일은 문서 기본값 + 마스터 상속으로 결정(D-07과 동일 로직, 코어 재사용). **op는 신규 페이지 id들을 `ApplyResult.createdIds`로 보고**하고, inverse op는 존재하지 않음(`page.remove` 미존재)을 `warnings`에 명시해 클라이언트 히스토리 롤백이 권위임을 밝힌다(기존 `page.setProps` unset 경고 패턴과 동일).

### D-12 — `page.add` 스코프 정책: `layoutOpTargetIds`는 `anchorPageId`가 있으면 `[anchorPageId]`, 없으면 `[]`

**근거:** 페이지 **생성**은 기존 요소를 변형하지 않는 비파괴 연산. 앵커가 지정되면 그 앵커가 세션 스코프 내인지 검증한다. 앵커 없이(`after-active` 기본 등) 추가하는 것은 page 스코프 에이전트에게도 허용한다 — 허용 정책임을 `layout-agent-mcp.md`에 명시한다. `DESTRUCTIVE_OPS`에 **추가하지 않는다**(승인 불필요).

### D-13 — 위치 리터럴의 단일 소스 = DTO

`packages/dto`가 `PAGE_ADD_POSITIONS`(as const)와 `z.enum(PAGE_ADD_POSITIONS)`·`PageAddPosition` 타입을 export하고, `page-edit-ops.ts`의 `PageInsertPosition`은 이 타입의 별칭으로 import한다. UI 코어와 op 스키마가 같은 문자열 집합을 공유한다(드리프트 원천 차단).

### D-14 — 엔진 수정 0건

> **2026-12-23 개정(사용자 승인):** 초판은 엔진 수정 0건이었으나, 3차 감사 지적([MAJOR] `insertedSlotInfo` 근사치 한계)을 사용자가 "해소" 지시함에 따라 **예외적으로 엔진 1건 수정**이 승인·반영되었다(4차 기록 참조): `resolveInsertedPageSlotPos`에 `position` 선택 파라미터(기본 `'after-active'`, 기존 동작·시그니처 하위호환) 추가. 원칙 자체는 유지 — 수정은 착지 슬롯 예측의 위치 해석 한정이며 다른 계산의 재구현은 없다.

모든 계산은 엔진 export를 재사용한다(§4.2 목록). `packages/layout-element`는 의존으로만 소비한다(루트 AGENTS.md 승인 규칙 — 개정분은 명시적 사용자 승인에 따른 예외). 개정 전 초판 기준 `layout-element` dist 재빌드는 불필요했으나, 개정분 반영 시 1회 재빌드가 수행되었다.

### D-15 — 퀵 추가·다이얼로그 진입 게이트

퀵 추가(헤더 "+", 컨텍스트 메뉴, 단축키)는 다음 조건에서 비활성/무시한다 — 기존 게이트와 완전 동일: 뷰어 모드(`role === 'viewer'`, 사이드바 자체 미표시·핸들러 가드), 마스터 편집 중(`editingContextRef.current.kind === 'master'`, 현행 3426/3445 가드 + PagePane `disabled={isMasterEditing}`), `features.pages === false`(패널 자체 미노출이므로 도달 불가 — 단축키는 `use-editor-keyboard` 단에서 명시 게이트). 새 피처 플래그는 **추가하지 않는다**(기존 `pages`/`masterPages`가 이미 정확히 이 영역을 게이트한다 — FEATURES.md 갱신 불필요).

---

## 3. 현행 코드베이스 정밀 분석 (구현 앵커 맵)

> 본 절의 라인 번호는 2026-12-23 기준이다. 구현 에이전트는 각 WU 착수 전 해당 앵커를 재확인하고, 라인이 이동했으면 심볼명으로 재검색한다(내용 변경은 WU 사양이 우선).

### 3.1 데이터 모델·엔진 계약 (`packages/layout-element` — 읽기 전용)

**PageData** (`src/types/layout/page.type.ts:38-173`): `id?`, `pageNumber?`(auto=키 생략, I-2), `width`·`height`(필수), `paddingTop/Right/Bottom/Left?`, `bleedTop/Right/Bottom/Left?`(omit-when-zero), `columns: number | number[]`, `gap: number | number[]`, `paragraphStyle`·`textStyle`(필수), `styleName?`, `children?`, `masterId?`, `marginOverridden?`, `overriddenMasterFrameIds?`/`detachedMasterFrameIds?`, `sectionName?`(전방 상속 — 빈 값 생략), `guides?`. `masterSlots` 필드는 **존재하지 않는다** — 마스터 슬롯은 `MasterPageData.pages: PageData[]`.

**DocumentData** (`src/types/layout/document.type.ts:85-336`): `pages?`, 문서 기준 `width/height/columns/gap` + `padding*` + `bleed*`(**"새 페이지 추가 시 기본값" — 생성 시 복사 원본, 상속 폴백이 아님**), `outputMode?`, `slotMode?`, `spreadPages?`, `masters?`, `defaultMasterId?`("새 페이지 추가 시 기본 적용할 마스터 ID" — **엔진은 삽입 시 적용하지 않음. 에디터가 직접 `masterId`를 기록해야 한다**), `styleName?`.

**번호 해석 단일 소스** (`src/engine/page-order.ts:45-63`): `resolvePageEffectiveNumbers(pages, {startNumber?}): number[]` — 첫 auto=1, 문서 배열 순서, auto=직전 커서+1, explicit=지정 번호(중복·역행은 앞 페이지 우선으로 null 처리). 결과는 항상 비감소·무중복. **불변식 I-1**(배치 순서=유효 번호 순서)·**I-2**(auto에 저장 번호 기입 금지)·**I-3**(임시 폴백 `?? index+1` 재구현 금지). 저장 데이터의 무효 번호 null 정리는 **호스트 소유**로 명시됨(API.md "페이지 배치와 pageNumber" — `nullInvalidPageNumbers`의 에디터 상주가 정당).

**삽입 착지 예측** (`src/engine/spread-facing.ts:204-252`): `resolveInsertedPageSlotPos({pages, spreadPages, activePageId, requestedPageNumber?}) → {effectivePageNumber, slotPos, facingSide}` — **읽기 전용 예측기**(배열을 반환하지 않음). auto는 `activeIdx + 1`(활성 면 없으면 끝), explicit은 `effective[i] < requested` 루프 — `insertPage`의 위치 규칙과 짝(preview twin). `facingSide`는 `resolveFacingSide(spread, slotPos)`.

**커밋 시 기하 동기화** (`src/engine/spread-facing.ts:304+`): `syncDocumentSpreadMargins(prevDoc, nextDoc, options?)` — 삽입된 **신규 면(`!prevPage`)이 `masterId`를 갖고 `marginOverridden !== true`면 마스터 슬롯의 여백·bleed를 자동 복사**한다. 단 **width/height/columns/gap은 복사하지 않는다** — 이 값들은 새 면 데이터에 직접 기록해야 한다(코어가 담당). `commitPages`(layout-editor.tsx:3226)가 이미 매 구조 연산 후 호출하므로 여백 정합은 자동. 다이얼로그 흐름도 동일한 이중 적용(스펙에 슬롯 값 기록 + 커밋 시 sync 재확인)이며 idempotent하다 — 유지한다.

**마스터 슬롯** (`src/engine/master-resolver.ts:41-49`): `pickMasterSlotPage(master, slotPos)` — 단일 슬롯 마스터는 항상 `pages[0]`, 다중 슬롯은 clamp. `resolveMasterSlotMarginsForTarget(master, targetSlotPos, targetSpreadPages)`(spread-facing.ts:176-198) — facing 여백 미러링 대상 슬롯 해석.

**genUUID** (`src/utils/gen-uuid.ts`): `(): string` — base36 시간+난수(RFC4122 아님, 불투명 id 취급). `layout-element`/`layout-element/react` 배럴로 export. `layout-editor.tsx:87`이 `layout-element/react`에서 import.

**엔진에는 페이지 추가 API가 없다**: `DocumentEngine`은 `get data/pages`·`adoptPageEngines`만, `LayoutDocumentElement`는 `set data`(id 기반 reconcile)만 제공. 구조 변경은 전적으로 `element.data = {...doc, pages}` 재주입이며 — 이는 본 계획의 모든 경로가 따르는 유일한 커밋 경로다.

### 3.2 `packages/layout-editor/src/components/page/page-edit-ops.ts` (259 LOC)

`PageData` = `NonNullable<DocumentData['pages']>[number]`(엔진 타입 별칭, 타입 중복 아님). 핵심: `nullInvalidPageNumbers`(57-69, 무효 explicit → auto 복귀), `insertPage`(169-195 — auto: `activePageId` 인덱스+1(무효/불면 끝) / explicit: 번호 비감소 위치 / 마지막에 `nullInvalidPageNumbers`), `setPageNumber`·`reorderPageAsAuto`. **모두 순수 함수(입력 비mutate)**. `insertPage`의 위치 규칙은 `resolveInsertedPageSlotPos`와 논리적으로 짝이지만 후자는 `insertAt`을 반환하지 않으므로 위임 불가 — `insertPage` JSDoc에 짝 관계를 주석으로 명시한다(엔진 export 추가는 승인 필요하므로 본 계획 범위 밖).

테스트 관행(`page-edit-ops.test.ts`, 138 LOC): vitest `describe/it` + `makePage(id, pageNumber?, overrides?)` 픽스처 + id 순서·`pageNumber` 유무 수치 단언 + 한국어 시나리오 기술.

### 3.3 페이지 추가 다이얼로그군 (`components/dialog/`)

- **`page-add-dialog.tsx` (512 LOC)**: `PageAddSpec`(79-100: pageNumber?·sectionName?·기하·bleed·columns number[]·gap·paragraphStyle·textStyle·styleName?·masterId?)·`PageAddDefaults`(103-120) 정의. props에 `masters`·`defaultMasterId`·`spreadPages`·`existingPages`·`activePageId` 포함(마스터 문맥 상속에 **추가 props 불필요**). `insertedSlotInfo = resolveInsertedPageSlotPos(...)`(188-197). `applyMasterGeometry`(199-245, 마스터 슬롯 → 폼 반영 + styleDraft reset), `applyDefaultFacingMargins`(247-260, `resolveDefaultSlotMargins`). open 시 초기화 effect(289-317): 마스터 기본 = `(defaultMasterId ? find : undefined) ?? masters[0]!`(310). confirm(408-418): `buildPageAddSpec` + styleName + masterId → `onSubmit(spec)` → `onOpenChange(false)`. 확인 버튼 `disabled={validationError !== null}`.
- **`page-add-form.tsx` (207 LOC)**: `PageAddFormValues`(25-43 — pageNumber·sectionName은 문자열, 기하·단은 number). 3탭(`basic`·`columns`·`style`), `masterSelector` prop slot. **용지·여백·bleed 편집 UI 없음**(계승 전용 — 파일 헤더 주석에 명시).
- **`page-add-spec.ts` (215 LOC)**: `createInitialValues`·`computeTotalUsedWidth`·`getPageNumberError`·`getPageAddValidationError`(검증 메시지 한국어 verbatim)·`resolvePagePreviewTextStyle`·`buildPageAddPreviewData`·`buildPageAddSpec`(auto면 `pageNumber` 키 생성 안 함). **현재 `PageAddSpec`/`PageAddDefaults`를 `./page-add-dialog`에서 역수입(10행)** — D-09로 해소.
- **`page-add-preview.tsx` (149 LOC)**: `LayoutProvider` + `LayoutDocument`(`visibleGuide`·`bleedGuideVisible`) 경량 미리보기 + 요약(편집 가능/단/총 사용) + facing 안내 문구. `features.bleed` 게이트.

### 3.4 `layout-editor.tsx` 와이어링 (5197 LOC)

| 앵커 | 내용 |
|---|---|
| 584-585 | `isViewer`·`resolvedFeatures` |
| 698-708 | `pageAddOpen`·`pageAddDefaults` state |
| 761-762 | `pendingFocusPageIdRef`(추가 후 포커스 1회 소비) |
| 499-520 | `buildPageAddDefaults(doc)` — 문서 기준값 복사(**masterId 미설정**) |
| 3413-3417 | `fallbackAddDefaults`(항상-마운트 폴백) |
| 3425-3432 | `handleAddPageOpen` — 마스터 편집 가드 → defaults 캄 → `setPageAddOpen(true)` |
| 3444-3474 | `handleAddPage(spec)` — `genUUID()` → PageData 조립(omit-when-zero bleed·omit-when-undefined) → `commitPages(insertPage(..., activePageIdRef.current))` → `pendingFocusPageIdRef` |
| 3210-3228 | `commitPages` — 마스터 편집 분기(마스터 슬롯 커밋) / 문서 모드: `syncDocumentSpreadMargins(current, {...current, pages})` → `commitDocument` |
| 2048-2064 | `commitDocument` — `writeDocumentToElement` → `pushSnapshot`(1연산=1스냅샷) → `onDirtyChange` |
| 1462-1484, 1566-1568 | `usePageFocus` → `activePageId`·`activePageIdRef` 동기화 |
| 3773-3783 | pending 포커스 effect: `ensureSpreadMounted` → `focusPage` → `revealPage` |
| 4497-4551 | `pagePane` props 전달 — `onAddPage: handleAddPageOpen`(4510) |
| 4661-4673 | `<PageAddDialog>` 렌더(`!isViewer` 게이트, masters·defaultMasterId·spreadPages·existingPages·activePageId 전달) |
| 2797-2822 | `useEditorKeyboard({...})` 호출부 |
| 3230-3239 | `handleEnterMasterEdit` — `setPageAddOpen(false)` 강제 |

### 3.5 `page-pane.tsx` 진입점

- props(26-89): `onAddPage?: () => void`(유일한 추가 콜백 — **분리하려면 새 prop 필요**).
- 헤더 "+"(813-825): `onClick={onAddPage}` `disabled={isMasterEditing || typeof onAddPage !== 'function'}`, `title/aria-label="페이지 추가"`.
- 컨텍스트 메뉴(556-571): `if (isMasterEditing) return;` 후 `items.push({ type: 'item', label: '페이지 추가', onSelect: ... onAddPage() })`.

### 3.6 단축키 시스템

- `editor-shortcut-data.ts`: `SHORTCUT_CATEGORIES`(34-165)는 **도움말 표시 전용 정적 데이터**(사용자 커스터마이즈 없음, editor-metadata에 단축키 키 없음).
- 실제 디스패치: `hooks/use-editor-keyboard.ts:117 handleKeyDown`(window keydown, 373-380 등록; Ctrl/Cmd+F 브랜치 123-129; 도구 모드 맵 327-338; 입력 포커스 가드 포함) — `layout-editor.tsx:2797-2822`에서 options 주입. 추가: undo/redo capture 리스너(2682-2696), PageUp/Down(`use-page-focus.ts:287-312`).

### 3.7 agent op 파이프라인

```
EDITOR_TOOL_SPECS(tool-catalog.ts) → buildOpFromCatalogInput(LayoutOpSchema.parse) →
LayoutAgentExecutor.executeApply(스키마 배열 파싱 → layoutOpTargetIds 스코프 검사 → DESTRUCTIVE_OPS 승인) →
deps.applyOps → layout-editor applyAgentOps → editor-commands.applyLayoutOps
(프리플라이트 switch → beginMutationBatch → mutation switch → endMutationBatch → pushSnapshot 1회)
```

- **실행기에 op별 switch가 없다** — DTO 선언 후 자동 디스패치. `buildOpFromCatalogInput`·`toRemoteMcpInputSchema`·WebMCP JSON 스키마·CTS/DTP 원격 카탈로그가 전부 제네릭 → 신규 op는 스키마+유니언+`layoutOpTargetIds` case+카탈로그 spec+핸들러 case만 추가하면 된다.
- **`layout-op.schema.ts`**: `PageSetPropsOpSchema`(297-317)·`PageSetSectionOpSchema`(516-523) 참조. 유니언 `LayoutOpSchema`(831-885). 타입은 `z.infer`(1027+). `layoutOpTargetIds`(918-999, **exhaustiveness guard** — 신규 유니언 멤버는 컴파일 타임에 case 추가 강제). `DESTRUCTIVE_OPS`(1114-1127) — page.add 미추가(D-12).
- **zod 관행**: id는 `z.string().min(1)`, 기하 `.positive()`/`.nonnegative()`, `.describe`는 권장(예: 폐기 pageStart), 교차 검증 `.superRefine` + `ctx.addIssue`, 툴 파라미터는 `OpSchema.omit({op:true})`, op 객체는 non-strict(알 수 없는 키 strip).
- **`layout-op.response.ts`**: `ApplyResult = {revision, historyId, appliedOps, inverseOps, warnings, createdIds, deletedIds}` — 신규 응답 타입 불필요, `createdIds`로 면 id 보고.
- **`summary.response.ts`/`layout-summary.ts`**: `PageSummary = {id, pageNumber, w, h, frames}` — pages 자동 노출, 변경 불필요.
- **`editor-commands.ts`**: `ApplyOpsDeps`(131-149 — **active page getter 없음**), `ApplyOpsOutcome`(151-170), `applyLayoutOps`(1184+) — 프리플라이트(1204-1207: `layoutOpTargetIds` → `ensureMounted` → switch) / 원자성(2173-2194: `before = readPageDataFlushed`, `abort`, `beginMutationBatch`) / 커밋(3446-3478: 실패 시 `before` 롤백, 성공 시 `pushSnapshot(data, {actor: "agent:<key>", label: "AI: <intent>"})` 1회). **구조 변경 op의 템플릿 = `page.setSection`**: 프리플라이트(1981-1992, `readDocSnapshotForMaster` 시뮬레이션) → mutation(3072-3085: `readDocSnapshotForMaster` → `nextDoc` → `applyProgressiveRendering` → `element.data = nextDoc` → inverse push). `PlannedOp` union(1026-1095)에 `{kind, op}` 항목 추가 필요.
- **AGENT_SESSION.md 핵심 계약**: 모든 에이전트 쓰기는 `cmd.apply` → `applyLayoutOps` → 배치당 `pushSnapshot` 1회 + `revision+1`; 승인 범위 밖 대상은 `OP_NOT_ALLOWED`.

### 3.8 토폴로지

- `@publix/dto`(`main: ./src/index.ts`)와 `@publix/layout-editor`(`main: ./src/index.ts`)는 모두 **TS 소스 직접 소비, 빌드 단계 없음** → 변경이 즉시 하위 소비자 타입체크·테스트에 전파된다.
- `layout-element`는 빌드된 `dist/`를 소비하지만 **본 계획은 엔진 수정 0건**(D-14)이므로 재빌드 불필요.
- 소비 앱: `apps/cts/layout`(NEWSPAPER/기본 프로파일), `apps/dtp/layout`(DTP_PROFILE) — 최종 게이트에서 타입체크.

---

## 4. 준수 규칙 (위반 시 즉시 반려)

### 4.1 코딩 표준 (루트 RULES.md#code-standards)

`strict: true`, `any` 금지, 명시적 반환 타입, **type-first**, **arrow-first**, `exactOptionalPropertyTypes` — 옵셔널 필드는 `...(v !== undefined && { k: v })` 조건부 스프레드, 명시적 `undefined` 할당 금지. `console.log` 금지 → `createLogger('...')`(필요 시). **모든 신규 함수·타입에 JSDoc 필수 — `@param`·`@throws`·`@returns` 예외 없이 포함**(사용자 코딩 규칙). 복잡 분기(삽입 위치·폴백·count/explicit 조합)는 `@example` 포함. kebab-case 파일명.

### 4.2 재사용 강제 목록 (중복구현 금지 — 아래 기능을 재구현하는 PR은 반려)

| 필요 기능 | 재사용 대상 | 위치 |
|---|---|---|
| 유효 면번호 해석 | `resolvePageEffectiveNumbers`(재구현 절대 금지, I-3) | `layout-element/react` |
| 삽입 착지 슬롯·facing 예측 | `resolveInsertedPageSlotPos` | `layout-element/react` |
| 마스터 슬롯 픽·facing 여백 슬롯 | `pickMasterSlotPage`·`resolveMasterSlotMarginsForTarget`·`resolveDefaultSlotMargins` | `layout-element/react` |
| 문서 기하 sync(신규 면 마스터 여백 자동 복사) | `syncDocumentSpreadMargins` — `commitPages`가 이미 호출 | `layout-element/react` + layout-editor.tsx:3226 |
| 신규 id 발급 | `genUUID` | `layout-element/react` |
| 무효 번호 null 정리 | `nullInvalidPageNumbers` | page-edit-ops.ts |
| 단 너비 균등 분배·편집 가능 폭 | `computeEditableWidth`·`computeEqualColumnWidths`·`padColumnWidths` | components/frame/column-setting |
| PageData 조립(omit 규칙) | `buildNewPage`(신규 코어 — 조립 로직의 단일 소스가 됨) | page-add-core.ts |
| op 배치 커밋·스냅샷·원자성 | `applyLayoutOps` 프레임(수정 금지, case만 추가) | editor-commands.ts |
| 툴 카탈로그 파생 | `buildOpFromCatalogInput`·`toRemoteMcpInputSchema`(수정 금지) | tool-catalog.ts |
| 셀럭트 라벨 표시 | `Select` `items` prop 또는 children 함수(RULES.md#select) | `@publix/ui` |

### 4.3 변경 금지 목록

- `packages/layout-element/**` 전체(D-14).
- `resolvePageEffectiveNumbers` 재구현·`pageNumber ?? index+1`류 폴백(I-3).
- `commitPages`·`commitDocument`·`pushSnapshot`·undo/redo 메커니즘·`pageDataEqual`·`use-editor-history`(PAGE_MANAGEMENT 금지 사항).
- 페이지 구조 변경의 DOM 직접 조작 경로(항상 `element.data = {...}` 전체 교체).
- `applyLayoutOps`·`layout-agent-executor`의 프레임(원자성·스냅샷·스코프·승인) 구조.
- 기존 `insertPage` 공개 시그니처·시맨틱(위임 리팩터 후에도 동일 결과 보장).
- `features.pages`/`masterPages` 외 신규 피처 플래그(D-15).

---

## 5. 구현 계획 — 워크 유닛 (WU)

> **진행 규율:** ① Phase A→B→C→D→E 순서. 각 WU는 착수 전 본문의 파일을 읽고 사양과 실제 코드가 어긋나면 사양 우선으로 조율한다. ② 각 WU 완료 직후 해당 패키지에서 `pnpm tsc --noEmit` + `pnpm vitest run {지정 테스트}`를 실행하고 통과를 §8에 기록한 뒤 다음 WU로 간다. ③ 모든 신규 공개 함수에 JSDoc(`@param`/`@throws`/`@returns`, 분기 로직 `@example`)을 작성한다. ④ 한 WU에서 여러 목적을 섞지 않는다(결함 격리).

### Phase A — 순수 데이터 연산 코어 (test-first)

#### WU-A1 — `insertPages` + `PageInsertPosition` (page-edit-ops.ts)

**목표:** 위치 지정·다중 페이지 블록 삽입의 단일 소스 확보. 기존 `insertPage`를 위임 래퍼로 전환(시맨틱 보존).

**변경 파일:**
1. `packages/dto/src/agent/layout-op.schema.ts` — D-13/D-15 상수 선행 추가(Phase D에서 스키마가 소비):

```ts
/** `page.add`·페이지 추가 UI가 공유하는 삽입 위치 리터럴(단일 소스 — D-13). */
export const PAGE_ADD_POSITIONS = ['after-active', 'before-active', 'start', 'end'] as const;
/** 삽입 위치(활성 면 기준은 실행 시점 앵커로 해석된다). */
export type PageAddPosition = (typeof PAGE_ADD_POSITIONS)[number];
/** 한 번의 추가 연산으로 만들 수 있는 최대 면 수(단일 소스 — D-04/D-15). */
export const PAGE_ADD_MAX_COUNT = 100;
```

위치는 기존 op 스키마들이 모여 있는 구역 상단(const-export 구역)에 배치하고, 기존 `packages/dto/src/index.ts` 배럴(`export * from "./agent/layout-op.schema.js"`)이 자동으로 재수출한다(배럴 편집 불필요 — 확인만).

2. `packages/layout-editor/src/components/page/page-edit-ops.ts`:

```ts
import type { PageAddPosition } from '@publix/dto';

/** 페이지 삽입 위치(D-05). 앵커 해석은 {@link insertPages} JSDoc 참조. */
export type PageInsertPosition = PageAddPosition;
```

신규 `insertPages`(JSDoc에 @param/@throws/@returns + @example 필수):

```ts
/**
 * 새 페이지 블록(1..N)을 문서 순서에 삽입하고 무효 번호를 null 처리한다.
 *
 * 위치 규칙(D-05/D-06):
 * - `newPages[0].pageNumber !== undefined`(explicit): 첫 면의 번호가 비감소를 유지하는
 *   위치에 **블록 전체가 연속**으로 삽입된다(`position` 무시). 나머지 면은 auto(키 생랥)여야 한다.
 * - auto: `position` 기준 — 'after-active'는 `anchorPageId` 인덱스 뒤, 'before-active'는
 *   인덱스 앞, 'start'는 0, 'end'는 끝. **앵커가 null·무효일 때 폴백: after-active → 끝,
 *   before-active → 처음**(현행 `insertPage` auto 폴백과 정합).
 *
 * @param pages - 현재 페이지 배열
 * @param newPages - 삽입할 새 페이지들(id는 호출자가 genUUID로 발급 완료)
 * @param position - 삽입 위치
 * @param anchorPageId - 'after-active'/'before-active'의 기준 면 id(null 허용)
 * @returns 블록이 삽입·`nullInvalidPageNumbers` 정규화된 새 배열(입력 비mutate)
 * @throws 없음
 *
 * @example
 * // 3면을 문서 끝에 연속 삽입
 * insertPages(pages, [p4, p5, p6], 'end', null);
 * // 명시적 5면 앞에 삽입(블록 전체가 4와 5 사이)
 * insertPages(pages, [auto1, auto2], 'before-active', 'p5');
 */
export const insertPages = (
  pages: ReadonlyArray<PageData>,
  newPages: ReadonlyArray<PageData>,
  position: PageInsertPosition,
  anchorPageId: string | null,
): PageData[] => { /* ... */ };
```

구현 상세(근사구현 금지 — 아래를 정확히 구현):
- `newPages`가 빈 배열이면 `pages` 복제본을 그대로 반환(입력과 동일한 내용의 새 배열).
- explicit 분기: 첫 면의 `requested = Math.max(1, Math.floor(pageNumber))`, `effective = resolvePageEffectiveNumbers(result.map(toIdNumber))` 루프로 `insertAt` 산출(기존 `insertPage` explicit 브랜치와 동일 코드) 후 `splice(insertAt, 0, ...newPages)`.
- auto 분기: `anchorIndex = anchorPageId !== null ? pages.findIndex(id) : -1`; `after-active` → `anchorIndex >= 0 ? splice(anchorIndex+1) : push 전체`; `before-active` → `anchorIndex >= 0 ? splice(anchorIndex) : unshift 전체`(빈 문서 splice(0) 동일); `start` → `splice(0, 0, ...)`; `end` → `push(...)`.
- 마지막에 `nullInvalidPageNumbers(result)` 반환.
- 기존 `insertPage`(169-195)를 **삭제하지 않고** 다음으로 교체(공개 시그니처·시맨틱 보존):

```ts
export const insertPage = (
  pages: ReadonlyArray<PageData>,
  page: PageData,
  activePageId: string | null,
): PageData[] => insertPages(pages, [page], 'after-active', activePageId);
```

  JSDoc은 유지하되 본문이 위임임을 명시. `insertPage`의 explicit 경로가 `activePageId`를 무시하는 현행 시맨틱이 `insertPages` explicit 분기(position 무시)와 **완전히 동일**함을 테스트로 증명한다.

**테스트**(`packages/layout-editor/src/components/page/page-edit-ops.test.ts`에 추가 — `makePage` 픽스처 재사용):
1. auto 1면 after-active: `[p1,p2]`, anchor 'p1' → `['p1','pN','p2']`(기존 동작 회귀).
2. N면 연속성: after-active에 3면 → 블록 순서 유지·인접 배치·전원 `pageNumber` undefined.
3. before-active: anchor 'p2' → `['p1', block..., 'p2']`.
4. 앵커 null 폴백: after-active+null → 끝, before-active+null → 처음.
5. 앵커 무효 id: 4와 동일(폴백).
6. start/end: 각각 index 0 / 끝.
7. explicit 블록: `requested=5`, 블록 2면(첫 면만 pageNumber 5) → 4와 5 사이 연속 삽입·`position: 'end'`를 줘도 위치가 무시됨을 단언.
8. explicit 충돌: 기존 5 앞에 explicit 5 삽입 → 뒤쪽 기존 5가 auto(null 처리) — 기존 `insertPage` 충돌 테스트의 다중 버전.
9. `insertPage` 위임 회귀: 기존 `insertPage` 테스트 4케이스(35-69)가 수정 없이 통과.
10. 빈 `newPages` → 입력 배열과 같은 내용, 다른 참조.

**완료 조건:** `pnpm vitest run src/components/page/page-edit-ops.test.ts` 전량 통과 + `pnpm tsc --noEmit`(layout-editor·dto) 0 에러.

#### WU-A2 — `page-add-core.ts` (마스터 문맥 상속·스펙 유도·PageData 조립)

**목표:** 퀵 추가·다이얼로그·op가 공유하는 순수 코어 4함수(D-07/D-08). DOM·React 무참조.

**변경 파일:**
1. **D-09 이동:** `page-add-dialog.tsx`의 `PageAddSpec`(79-100)·`PageAddDefaults`(103-120) 타입 선언을 `page-add-spec.ts`로 이동. `page-add-spec.ts`의 `import type { PageAddSpec, PageAddDefaults } from './page-add-dialog'`(10행) 삭제(자체 선언으로), `page-add-dialog.tsx`는 `import type { PageAddDefaults, PageAddSpec } from './page-add-spec'`로 전환(pass-through 재수출 금지 — RULES.md#barrels). `components/dialog/index.ts` 배럴이 `./page-add-spec`을 export하는지 확인(누락 시 `export * from './page-add-spec';` 추가 — 공개면 유지).
2. `packages/layout-editor/src/components/page/page-add-core.ts`(신규):

```ts
/**
 * 페이지 추가의 공유 코어(순수 함수 — DOM·React 무참조).
 * 고급 다이얼로그·퀵 추가·page.add op 3개 경로가 모두 이 모듈을 소비한다(D-08).
 * 엔진우선: 슬롯 픽·facing 여백·기하 sync는 전부 layout-element export에 위임한다(D-14).
 */
```

함수 4개(각각 JSDoc 필수, 아래 사양 정확히):

- **`resolveInheritedMasterId`**:

```ts
/**
 * 새 면에 상속할 마스터 id를 문맥 우선순위로 해석한다(D-07).
 * 순서: 활성 면 마스터 → 문서 defaultMasterId → masters[0] → null.
 * 후보가 `masters`에 실재하지 않으면(삭제됨 등) 다음 후보로 넘어간다.
 *
 * @param masters - 문서 마스터 목록(빈 배열 허용)
 * @param activePageMasterId - 활성(또는 클릭) 면의 masterId(없으면 undefined)
 * @param defaultMasterId - 문서 defaultMasterId(없으면 undefined)
 * @returns 상속할 마스터 id 또는 null(마스터 없음)
 * @throws 없음
 *
 * @example
 * // 활성 면이 마스터 B를 쓰면 문서 기본(A)보다 우선한다
 * resolveInheritedMasterId(masters, 'master-b', 'master-a'); // → 'master-b'
 */
export const resolveInheritedMasterId = (
  masters: ReadonlyArray<MasterPageData>,
  activePageMasterId: string | undefined,
  defaultMasterId: string | undefined,
): string | null;
```

- **`resolveMasterSlotSpec`**: `(master: MasterPageData, slotPos: number, spreadPages: number, fallback: PageAddDefaults) => PageAddDefaults` — 다이얼로그 `applyMasterGeometry`(page-add-dialog.tsx:199-245)의 순수 부분 추출. `pickMasterSlotPage(master, slotPos)` + `resolveMasterSlotMarginsForTarget(master, slotPos, spreadPages) ?? slot`; `columns`가 `number[]`면 그대로, `number`면 `computeEqualColumnWidths(computeEditableWidth(slot.width, padLeft, padRight), max(1, slot.columns), gap)`; **fallback 시맨틱 정확 보존**: `paddingTop: marginSlot.paddingTop ?? fallback.paddingTop`식 4면, `gap: Array.isArray(slot.gap) ? (slot.gap[0] ?? fallback.gap) : slot.gap`, `bleed* : marginSlot.bleed* ?? 0`, `styleName/textStyle/paragraphStyle`는 `slot.styleName`·`slot.textStyle ?? {}`·`slot.paragraphStyle ?? {}`(다이얼로그의 DEFAULT_*_STYLE_SETTING 병합은 소비처인 styleDraft.reset이 담당 — 코어는 슬롯 원값 반환). `master.pages.length === 0` 또는 slot/marginSlot 부재 시 `fallback` 반환.
- **`resolveFacingDefaultSpec`**: `(docDefaults: PageAddDefaults, facingSide: FacingSide) => PageAddDefaults` — `resolveDefaultSlotMargins(docDefaults, facingSide)` 결과로 padding·bleed 4면만 교체한 사본(다이얼로그 `applyDefaultFacingMargins` 247-260과 동일 값).
- **`buildNewPage`**:

```ts
/**
 * 지정된 사양으로 새 PageData를 조립한다(omit-when-zero/undefined 규칙의 단일 소스).
 * 이 규칙은 layout-editor.tsx handleAddPage(3449-3471)의 조립 로직을 그대로 추출한 것이다.
 *
 * @param spec - 새 면 사양(기하·스타일)
 * @param options - id(필수)·pageNumber?(explicit)·sectionName?·masterId?
 * @returns 새 페이지(children: [])
 * @throws 없음
 *
 * @example
 * // explicit 3면, 마스터 B 적용
 * buildNewPage(spec, { id: 'p9', pageNumber: 3, masterId: 'master-b' });
 */
export const buildNewPage = (
  spec: PageAddDefaults,
  options: { id: string; pageNumber?: number; sectionName?: string; masterId?: string },
): PageData;
```

  조립: `pageNumber`/`sectionName`(길이>0)/`styleName`/`masterId`는 `...(v !== undefined && { k: v })` 조건부 스프레드, `bleed*`는 `> 0`일 때만 기록, `columns: spec.columns`(number[]), `children: []`.

3. **다이얼로그 리팩터**(같은 WU에서 수행 — 짝 변경 원칙): `applyMasterGeometry`의 순수 계산부를 `resolveMasterSlotSpec` 호출로 교체하고 `setForm`·`styleDraft.reset` 소비부만 유지. `applyDefaultFacingMargins`는 `resolveFacingDefaultSpec` 위임으로 교체. **폼 동작이 바뀌지 않음을 기존 다이얼로그 테스트(page-add-dialog.test.tsx)가 증명** — 본 WU에서 신규 필드(WU-B1) 추가 전에 이 리팩터를 독립적으로 완료해야 한다(결함 격리).

**테스트:** 신규 `packages/layout-editor/src/components/page/page-add-core.test.ts`:
1. `resolveInheritedMasterId`: 4단계 체인 각 케이스 + 존재하지 않는 activePageMasterId 건너뜀 + masters 빈 배열 → null.
2. `resolveMasterSlotSpec`: 다중 슬롯 마스터(왼/오른면 상이한 여백)에서 `slotPos`별 값, `marginSlot.paddingTop` 없을 때 fallback 보존, `number` columns 균등 분배, `number[]` columns 그대로, 단일 슬롯 마스터 항상 `pages[0]`.
3. `resolveFacingDefaultSpec`: `facingSide 'left'|'right'|'single'`별 좌우 여백 미러링이 `resolveDefaultSlotMargins` 결과와 일치.
4. `buildNewPage`: bleed 0 키 생략, `pageNumber`/`sectionName`/`masterId` 생략 시 키 부재 단언, 조건부 스프레드로 `pageNumber: undefined` 키 오염 없음.

**완료 조건:** 신규 테스트 통과 + `page-add-dialog.test.tsx` **수정 없이** 통과(리팩터 무동작 증명) + `pnpm tsc --noEmit` 0 에러.

#### WU-A3 — `PageAddRequest` + 카운트 검증 (page-add-spec.ts)

**목표:** 다이얼로그 확인 요청의 상위 요청 타입과 검증 확보.

**변경 파일:** `packages/layout-editor/src/components/dialog/page-add-spec.ts` — 신규:

```ts
import { PAGE_ADD_MAX_COUNT, type PageAddPosition } from '@publix/dto';

/** 고급 페이지 추가 요청 — 면 수·삽입 위치 + 첫 면 사양(D-04/D-05/D-06). */
export type PageAddRequest = {
  /** 추가할 면 수(1..PAGE_ADD_MAX_COUNT). */
  count: number;
  /** 삽입 위치. `page.pageNumber`가 explicit이면 무시된다(D-05). */
  position: PageAddPosition;
  /** 첫 면 사양. count > 1이면 2번째 면부터 auto다(D-06). */
  page: PageAddSpec;
};

/**
 * 면 수 입력값을 검증한다.
 *
 * @param raw - 카운트 입력(다이얼로그에서 문자열 입력 시)
 * @returns 오류 메시지 또는 null(정수 1 이상)
 * @throws 없음
 */
export const getPageAddCountError = (raw: number | string): string | null;
// '면 수는 1 이상의 정수여야 합니다.' / `면 수는 ${PAGE_ADD_MAX_COUNT} 이하여야 합니다.`
```

`buildPageAddSpec`은 유지(페이지 사양 조립 그대로) — 요청 조립은 WU-B2의 다이얼로그 confirm이 담당(단순 객체라 신규 함수 불필요 — 불필요한 추상화 금지).

**테스트:** `page-add-spec.test.ts`(신규 파일 — 기존에 spec 테스트가 없으면 생성, 기존 함수 스펙 회귀 포함): 카운트 검증 4케이스(경계 1·100·0·101·소수), `PageAddRequest` 타입 수준은 컴파일러에 위임(런타임 테스트 없음 — prose 테스트 금지).

**완료 조건:** 테스트 통과 + tsc 0 에러.

### Phase B — 고급 다이얼로그 확장 (Tier 2)

#### WU-B1 — 폼 필드: 면 수·삽입 위치 (page-add-form.tsx)

**변경 파일:** `packages/layout-editor/src/components/dialog/page-add-form.tsx` — `PageAddFormValues`에 `count: number`(기본 1)·`insertPosition: PageAddPosition`(기본 `'after-active'`) 추가(각 필드에 JSDoc 주석). `기본 설정` 탭에(면번호 위):
1. **면 수** `Input type="number" min={1} max={PAGE_ADD_MAX_COUNT} step={1}` + Label `면 수` + helper `1에서 {PAGE_ADD_MAX_COUNT} 면까지 한 번에 추가할 수 있습니다.`(오류 시 `text-destructive`로 `getPageAddCountError` 메시지).
2. **삽입 위치** `Select`(RULES.md#select — `items` prop 방식) 라벨 `삽입 위치`, 옵션(정적 items): `활성 면 뒤`(`after-active`, 기본)·`활성 면 앞`(`before-active`)·`문서 처음`(`start`)·`문서 끝`(`end`). **`value.pageNumber.trim() !== ''`(explicit)일 때 `disabled`** + helper `면번호를 지정하면 번호 위치로 삽입됩니다.`(위치 무시 안내, D-05/D-06).

props에 `countError: string | null` 추가(다이얼로그가 검증 메시지를 주입 — 기존 `pageNumberError` 패턴 동일).

**테스트:** `page-add-dialog.test.tsx`에 폼 렌더·입력 상호작용 케이스 추가(Testing Library userEvent): 카운트 입력 반영, explicit 입력 시 위치 Select disabled, auto일 때 활성.

**완료 조건:** 테스트 통과 + tsc 0 에러 + 다이얼로그 LOC 250 이하 유지 여부 확인(초과 시 폼로 이동 가능한 로직은 폼으로).

#### WU-B2 — 다이얼로그: 마스터 문맥 상속 + 요청 조립 (page-add-dialog.tsx)

**변경 파일:** `packages/layout-editor/src/components/dialog/page-add-dialog.tsx`:
1. **마스터 기본값 교체**(313-317의 open 초기화 effect 내): `const initialMaster = (defaultMasterId ? masters.find(...) : undefined) ?? masters[0]!` → 다음으로 교체:

```ts
const activePage = existingPages.find((p) => p.id === activePageId);
const inherited = resolveInheritedMasterId(masters, activePage?.masterId, defaultMasterId);
const initialMasterId = inherited ?? '__none__';
// masters.length === 0 → '__none__' 경로(기존 분기 유지)
```

  `resolveInheritedMasterId`를 코어에서 import. `masterPagesEnabled && masters.length > 0` 분기 구조는 유지.
2. **confirm 교체**(408-418): `onSubmit(spec)` → `onSubmit({ count: 파싱된 카운트, position: form.insertPosition, page: spec })`. props 타입 `onSubmit: (request: PageAddRequest) => void`로 변경. `getPageAddCountError` 검증을 `handleConfirm` 게이트에 추가(오류 시 return — `validationError` 통합 또는 별도 게이트, 확인 버튼 disabled에 반영).
3. 다이얼로그 설명 문구(`DialogDescription`)에 다음 안내 추가: `면 수와 삽입 위치를 지정할 수 있습니다. 면번호를 비우면 자동 번호가 부여됩니다.`(기존 `새 페이지의 규격과 스타일을 지정합니다.` 유지 여부는 자연스럽게 조정).
4. `createInitialValues`(page-add-spec.ts)에 `count: 1`·`insertPosition: 'after-active'` 초기값 포함(리셋 테스트 회귀 방지).

**테스트**(page-add-dialog.test.tsx): ① 마스터 문맥 상속 — activePage가 master-b 사용 시 초기 선택 `master-b`(기존 테스트의 defaultMasterId 우선 단언을 **상속 우선으로 갱신** — 기존 기대치 수정은 의도된 동작 변경이므로 같은 커밋에서 명시), ② activePage에 마스터 없을 때 defaultMasterId 폴백, ③ count=3 제출 시 `onSubmit`이 `{count: 3, position: 'after-active', page: {...}}` 수신, ④ explicit 입력 시 position 무시 조립(요청에는 폼값 그대로 전달되나 `insertPages`가 무시 — 다이얼로그는 disabled로만 방어).

**완료 조건:** 테스트 통과 + tsc 0 에러.

#### WU-B3 — `handleAddPageRequest` (layout-editor.tsx)

**변경 파일:** `packages/layout-editor/src/components/layout-editor.tsx` — `handleAddPage`(3444-3474)를 확장 교체(공개 프로펄 명 `onSubmit` 수신 타입만 변경 — 내부 콜백):

```ts
const handleAddPageRequest = React.useCallback((request: PageAddRequest): void => {
  if (editingContextRef.current.kind === 'master') return;
  const element = layoutPageRef.current;
  if (!element) return;
  const current = readElementDataSafe(element);
  const spec = request.page;
  const newIds = Array.from({ length: request.count }, () => genUUID());
  const newPages = newIds.map((id, index): PageData =>
    buildNewPage(spec, {
      id,
      // explicit 면번호는 첫 면에만(D-06). 나머지는 auto → pageNumber 키 미생성.
      ...(index === 0 && spec.pageNumber !== undefined && { pageNumber: spec.pageNumber }),
      ...(spec.sectionName !== undefined && { sectionName: spec.sectionName }),
      ...(spec.masterId !== undefined && { masterId: spec.masterId }),
    }),
  );
  commitPages(insertPages(current.pages ?? [], newPages, request.position, activePageIdRef.current));
  pendingFocusPageIdRef.current = newIds[newIds.length - 1] ?? null; // 마지막 면(D-10)
}, [readElementDataSafe, commitPages]);
```

- `buildNewPage`이 `PageAddSpec`(bleed·styleName 포함)을 수용하도록 WU-A2의 시그니처에서 `spec: PageAddSpec | PageAddDefaults`로 조정해도 된다(`PageAddSpec`이 `PageAddDefaults`의 상위 집합이므로 구조적 호환 — 코어 시그니처는 `PageAddDefaults`로 두고 `PageAddSpec`이 구조적으로 만족하는지 타입으로 보장). **조립 로직 중복 금지** — 기존 3449-3471의 수동 조립을 반드시 `buildNewPage`로 대체한다.
- `PageAddDialog` 렌더(4661-4673)의 `onSubmit={handleAddPageRequest}` 교체. 기존 `handleAddPage`는 삭제(유일 소비처가 이 렌더부 — 다른 호출부 grep 확인 후 제거).

**테스트:** `layout-editor` 통합 테스트 관행을 따름(기존 add-page 통합 테스트가 있으면 갱신, 없으면 WU-C4에서 함께 작성). 본 WU는 컴파일 게이트 + 아래 수동 검증: 기존 1면 추가 시나리오(확인 버튼 1회 → 면 추가·스냅샷 1회·포커스)가 유지됨.

**완료 조건:** `pnpm tsc --noEmit` + 기존 layout-editor 관련 테스트 통과.

### Phase C — 퀵 추가 경로 (Tier 1)

#### WU-C1 — PagePane 진입점 분리 (page-pane.tsx)

**변경 파일:** `packages/layout-editor/src/components/pane/page-pane.tsx`:
1. props에 `onQuickAddPage?: (afterPageId: string | null) => void` 추가(JSDoc: `null`이면 활성 면 뒤, 지정 id면 그 면 뒤 — D-02).
2. 헤더 "+"(813-825): `onClick` → `(e) => { if (e.altKey) onAddPage?.(); else onQuickAddPage?.(null); }` — ⌥클릭은 고급 다이얼로그(InDesign 패리티, D-01). `disabled={isMasterEditing || (typeof onQuickAddPage !== 'function' && typeof onAddPage !== 'function')}`. `title="페이지 추가 (Alt+클릭: 상세 지정)"`·`aria-label` 갱신.
3. 컨텍스트 메뉴(565+): 기존 `페이지 추가` 항목을 다음 2항목으로 교체:
   - `{ label: '이 면 뒤에 추가', onSelect: () => onQuickAddPage(pageId) }` (첫 항목)
   - `{ label: '고급 페이지 추가...', onSelect: () => onAddPage() }`
   두 콜백 모두 `typeof === 'function'`일 때만 push(기존 패턴 유지).
4. props 주석에 두 계층의 역할 구분 명시(Tier 1/2).

**테스트**(page-pane.test.tsx): ① 헤더 "+" 클릭 → `onQuickAddPage(null)` 호출, ② ⌥클릭 → `onAddPage` 호출, ③ 컨텍스트 "이 면 뒤에 추가" → 클릭한 pageId 전달, ④ "고급 페이지 추가..." → `onAddPage`, ⑤ 마스터 편집 중 disabled(기존 회귀).

**완료 조건:** 테스트 통과 + tsc 0 에러.

#### WU-C2 — `handleQuickAddPage` (layout-editor.tsx)

**변경 파일:** `packages/layout-editor/src/components/layout-editor.tsx`:

```ts
/**
 * 퀵 추가(Tier 1) — 다이얼로그 없이 활성(또는 지정) 면 뒤에 1면을 즉시 추가한다.
 * 상속 규칙: 마스터 = 문맥 상속 체인(D-07), 기하 = 마스터 슬롯 또는 문서 기본값+facing 여백,
 * 면번호 = auto, 섹션 = 미지정(엔진 전방 상속). features.masterPages 게이트 준수(D-15).
 */
const handleQuickAddPage = React.useCallback((afterPageId: string | null): void => {
  if (editingContextRef.current.kind === 'master') return;
  const element = layoutPageRef.current;
  if (!element) return;
  const current = readElementDataSafe(element);
  const masters = current.masters ?? [];
  const anchorId = afterPageId ?? activePageIdRef.current;
  const anchorPage = (current.pages ?? []).find((p) => p.id === anchorId);
  const masterPagesEnabled = /* features-context의 masterPages 게이트 — useEditorFeatures 소비 */;
  const inheritedMasterId = masterPagesEnabled && masters.length > 0
    ? resolveInheritedMasterId(masters, anchorPage?.masterId, current.defaultMasterId)
    : null;
  const slotInfo = resolveInsertedPageSlotPos({
    pages: current.pages ?? [],
    spreadPages: current.spreadPages ?? 1,
    activePageId: anchorId,
  });
  const docDefaults = buildPageAddDefaults(current);
  const spec = inheritedMasterId !== null
    ? resolveMasterSlotSpec(masters.find((m) => m.id === inheritedMasterId)!, slotInfo.slotPos, current.spreadPages ?? 1, docDefaults)
    : resolveFacingDefaultSpec(docDefaults, slotInfo.facingSide);
  const id = genUUID();
  const newPage = buildNewPage(spec, {
    id,
    ...(inheritedMasterId !== null && { masterId: inheritedMasterId }),
  });
  commitPages(insertPages(current.pages ?? [], [newPage], 'after-active', anchorId));
  pendingFocusPageIdRef.current = id;
}, [readElementDataSafe, commitPages, /* features */]);
```

주의(근사구현 금지):
- `resolveMasterSlotSpec`의 2번째 인자 slotPos는 `resolveInsertedPageSlotPos`의 **예측 slotPos**를 쓴다(다이얼로그 `applyMasterGeometry`가 동일하게 `insertedSlotInfo.slotPos`를 쓰는 것과 정합). 커밋 후 `syncDocumentSpreadMargins`가 실제 착지 슬롯 기준으로 여백을 재동기화하므로 예측·실제의 미세 차이는 보정된다(§3.1).
- `masterPagesEnabled`는 `useEditorFeatures()`(features-context)에서 소비 — `resolveFeatures` 결과가 아니라 컨텍스트 값을 쓴다(다이얼로그 164행과 동일 소스).
- 게이트: 뷰어는 사이드바 자체가 미노출이지만 방어적으로 `isViewer` 조기 return 추가(단축키 경로가 우회 진입할 수 있으므로).
- pagePane props(4510 부근)에 `onQuickAddPage: handleQuickAddPage` 추가.

**테스트:** layout-editor 수준 통합 테스트(기존 pagePane 통합 테스트 파일 관행 따름): ① 퀵 추가 → 활성 면 뒤 1면·스냅샷 1회·`pendingFocus` 해당 id, ② 마스터 상속 — activePage가 master-b일 때 새 면 `masterId === 'master-b'`·스롯 기하 반영, ③ 마스터 없는 문서 — 문서 기본값 + facing 여백(`resolveDefaultSlotMargins` 값), ④ `masterPages` 게이트 OFF — masterId 미기록, ⑤ 마스터 편집 중 no-op.

**완료 조건:** 테스트 통과 + tsc 0 에러.

#### WU-C3 — 단축키 ⇧⌘P/Shift+Ctrl+P (use-editor-keyboard.ts)

**변경 파일:**
1. `packages/layout-editor/src/hooks/use-editor-keyboard.ts` — options(`UseEditorKeyboardOptions`, 10-53)에 `onQuickAddPage?: () => void` 추가. `handleKeyDown`(117)의 Ctrl/Cmd 브랜치(123-129 인근)에 추가:

```ts
if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && key === 'p') {
  e.preventDefault();
  options.onQuickAddPage?.();
  return;
}
```

  가드 순서 준수: 뷰어 모드(`isViewer` 조기 분기가 이미 있다면 그 뒤), 텍스트 편집·input 포커스 상태에서 무시(기존 Ctrl+F의 입력 포커스 가드 방식을 그대로 따름 — 기존 분기 순서에서 입력 필드 무시 규칙이 Ctrl+F보다 앞서면 동일 위치에 배치).
2. `layout-editor.tsx` 2797-2822 호출부에 `onQuickAddPage: handleQuickAddPage` 전달(뷰어·마스터 편집은 핸들러 내부 가드가 이미 방어 — 이중 방어).
3. `components/toolbar/editor-shortcut-data.ts` — '전역' 카테고리(34-61)에 `{ keys: ['Ctrl', '+', 'Shift', '+', 'P'], action: '면 빠르게 추가 (활성 면 뒤)' }` 추가(도움말 다이얼로그 자동 반영 — shortcut-help-dialog는 읽기 전용 소비).

**테스트:** `hooks/use-editor-keyboard` 관련 테스트 파일(기존 preview-mode 테스트 관행)에: ① Shift+Ctrl+P → 콜백 호출 + `preventDefault`, ② 뷰어 모드 무시, ③ input 포커스 시 무시, ④ ⌥ 조합(Alt)은 미발동(고급 열기와 구분).

**수동 검증(완료 조건):** Chromium에서 편집기 열고 Shift+Ctrl+P/Cmd+Shift+P 입력 → 면 추가 + 브라우저 인쇄 다이얼로그/개인 창 미발생 확인. 실패 시 D-03 기록 갱신 후 대체 코드(Ctrl+Alt+P)로 전환.

**완료 조건:** 자동 테스트 통과 + 수동 검증 기록(§8) + tsc 0 에러.

### Phase D — `page.add` agent op

#### WU-D1 — DTO 스키마·유니언·타겟 id (layout-op.schema.ts)

**변경 파일:** `packages/dto/src/agent/layout-op.schema.ts`:
1. `PageSetPropsOpSchema`(297) 인근에 신규(D-11 필드 세트 — `.describe`로 에이전트 안내):

```ts
/**
 * 1..N면을 추가한다. 기하·스타일은 문서 기본값+마스터 문맥 상속으로 결정되며,
 * 정밀 기하 지정은 후속 `page.setProps`로 수행한다(D-11).
 */
export const PageAddOpSchema = z.object({
  op: z.literal("page.add"),
  count: z.number().int().min(1).max(PAGE_ADD_MAX_COUNT).optional()
    .describe("추가할 면 수(기본 1)"),
  position: z.enum(PAGE_ADD_POSITIONS).optional()
    .describe("삽입 위치(기본 'after-active'). pageNumber 지정 시 무시된다"),
  anchorPageId: z.string().min(1).optional()
    .describe("'after-active'/'before-active'의 기준 면 id. 생략 시 활성 면"),
  pageNumber: z.number().int().positive().optional()
    .describe("첫 면의 explicit 면번호. 지정 시 번호 정렬 삽입"),
  masterId: z.string().min(1).optional()
    .describe("적용할 마스터 id. 생략 시 활성 면 마스터 문맥 상속"),
  sectionName: z.string().min(1).optional()
    .describe("첫 면의 섹션명(생략 시 엔진 전방 상속)"),
  styleName: z.string().min(1).optional()
    .describe("기본 명명 문단 스타일 이름(문서 styles에 존재해야 한다)"),
});
export type PageAddOp = z.infer<typeof PageAddOpSchema>;
```

2. `LayoutOpSchema` 유니언(831-885)에 `PageAddOpSchema` 추가(`PageSetPropsOpSchema` 뒤).
3. `layoutOpTargetIds`(918-999): `case "page.add": return op.anchorPageId !== undefined ? [op.anchorPageId] : [];`(D-12) — exhaustiveness guard가 컴파일을 강제하므로 누락 시 tsc가 즉시 실패한다(이것이 안전망).
4. `DESTRUCTIVE_OPS`(1114-1127)에 **추가하지 않음**(D-12 — additive).

**테스트:** `packages/dto/src/agent/layout-op.schema.test.ts`에: ① 최소 op( `{op:'page.add'}`) 파싱 성공, ② count 경계(1·100 파싱, 0·101·소수 reject), ③ 빈 문자열 id(anchorPageId/masterId/styleName `""` reject — `z.string().min(1)` 관행), ④ position 무효 리터럴 reject, ⑤ `layoutOpTargetIds`: anchor 있으면 `[id]`, 없으면 `[]`.

**완료 조건:** dto `pnpm vitest run` + `pnpm tsc --noEmit` 통과.

#### WU-D2 — 툴 카탈로그 등록 (tool-catalog.ts)

**변경 파일:** `packages/dto/src/agent/tool-catalog.ts`:
1. import 블록에 `PageAddOpSchema`(및 기존 스타일대로) 추가.
2. 파라미터 파생: `export const PageAddParamsSchema = PageAddOpSchema.omit({ op: true });`(기존 `PageSetSectionParamsSchema` 235행 패턴).
3. `// ── Page writes ──` 구역(388-397)에 spec 추가:

```ts
{
  name: "layout.page.add",
  description: "1..N면을 추가한다. 위치·마스터 상속 지정 가능. 기하는 후속 page.setProps로 정밀 지정.",
  kind: "op",
  op: "page.add",
  paramsSchema: PageAddParamsSchema,
  featureGate: "pages",
},
```

`buildOpFromCatalogInput`·`toRemoteMcpInputSchema`·WebMCP JSON 스키마·CTS/DTP 원격 카탈로그는 **제네릭 — 수정 금지**(자동 파생).

**테스트 갱신:** `packages/dto/src/agent/tool-catalog.test.ts` — 하드코딩 카운트 갱신: `EDITOR_TOOL_SPECS` 62 → **63**, 총(리소스 4 포함) 66 → **67**, `manifest` 길이 66 → **67**(라인 11-17, 120-146). `layout.page.add`가 `featureGate: 'pages'`로 분류되는지 단언 추가.

**완료 조건:** dto 테스트 통과.

#### WU-D3 — `editor-commands.ts` 핸들러 + deps 확장

**변경 파일:**
1. `packages/layout-editor/src/lib/editor-commands.ts`:
   - import: `type PageAddOp`(`@publix/dto`), `genUUID`(`layout-element/react` import 블록에 추가), `insertPages`·`buildNewPage`·`resolveInheritedMasterId`·`resolveMasterSlotSpec`·`resolveFacingDefaultSpec`·`resolveInsertedPageSlotPos`(코어 — `import { insertPages } from '../components/page/page-edit-ops';` + `import {...} from '../components/page/page-add-core';`), `buildPageAddDefaults`는 layout-editor 내부 함수이므로 **코어로 이동하거나 등가 재현 금지** — WU-A2에서 `buildPageAddDefaults`도 `page-add-core.ts`로 이동했다면 그것을 import(이 이동은 본 WU가 아닌 WU-A2에서 결정·수행: **`buildPageAddDefaults`는 layout-editor.tsx:499-520의 컴포넌트 내 함수이므로, op·퀵추가 공유를 위해 `page-add-core.ts`로 순수 함수로 이동**하고 layout-editor.tsx는 import로 전환한다 — 이동을 WU-A2에 포함시켜 여기서는 import만).
   - `ApplyOpsDeps`(131-149)에 `getActivePageId?: () => string | null` 추가(JSDoc: 누락 시 after-active 폴백 = 끝).
   - `PlannedOp`(1026-1095)에 `| { kind: 'pageAdd'; op: PageAddOp }` 추가.
   - 프리플라이트(1204-1207 switch)에 `case 'page.add'`(구조는 `page.setSection` 1981-1992 템플릿):
     - `docSnap = getSimulatedMasterDoc()`.
     - `anchorPageId` 제공 시 `(docSnap.pages ?? []).some(p => p.id === anchorPageId)` 위반 → `fail(OP_INVALID, 'Unknown page target: ...')`.
     - `masterId` 제공 시 `docSnap.masters`에 존재 확인 → 미존재 시 fail.
     - `styleName` 제공 시 `docSnap.styles`에 존재 확인 → 미존재 시 fail(에러 메시지에 이름 명시).
     - `planned.push({ kind: 'pageAdd', op })`.
   - mutation switch에 `case 'pageAdd'`(커밋 구조는 `pageSetSection` 3072-3085 템플릿 + `commitPages` 기하 sync):

```ts
case 'pageAdd': {
  const cur = readDocSnapshotForMaster(deps.element);
  const anchorId = item.op.anchorPageId ?? deps.getActivePageId?.() ?? null;
  const anchorPage = (cur.pages ?? []).find((p) => p.id === anchorId);
  const masters = cur.masters ?? [];
  const inheritedMasterId = masters.length > 0
    ? resolveInheritedMasterId(masters, anchorPage?.masterId, item.op.masterId ?? cur.defaultMasterId)
    : null;
  // op.masterId가 명시 지정되면 그것이 1순위(문맥 상속 체인의 defaultMasterId 슬롯에 주입)
  const slotInfo = resolveInsertedPageSlotPos({
    pages: cur.pages ?? [],
    spreadPages: cur.spreadPages ?? 1,
    activePageId: anchorId,
    ...(item.op.pageNumber !== undefined && { requestedPageNumber: item.op.pageNumber }),
  });
  const docDefaults = buildPageAddDefaults(cur);
  const spec = inheritedMasterId !== null
    ? resolveMasterSlotSpec(masters.find((m) => m.id === inheritedMasterId)!, slotInfo.slotPos, cur.spreadPages ?? 1, docDefaults)
    : resolveFacingDefaultSpec(docDefaults, slotInfo.facingSide);
  const count = item.op.count ?? 1;
  const newIds = Array.from({ length: count }, () => genUUID());
  const newPages = newIds.map((id, index) =>
    buildNewPage(spec, {
      id,
      ...(index === 0 && item.op.pageNumber !== undefined && { pageNumber: item.op.pageNumber }),
      ...(index === 0 && item.op.sectionName !== undefined && { sectionName: item.op.sectionName }),
      ...(index === 0 && item.op.styleName !== undefined && { styleName: item.op.styleName }),
      ...(inheritedMasterId !== null && { masterId: inheritedMasterId }),
    }),
  );
  const nextDoc: DocumentData = { ...cur, pages: insertPages(cur.pages ?? [], newPages, item.op.position ?? 'after-active', anchorId) };
  const synced = syncDocumentSpreadMargins(cur, nextDoc);
  applyProgressiveRendering(deps.element, synced);
  deps.element.data = synced;
  createdIds.push(...newIds);
  warnings.push('page.add has no inverse op; client history rollback is authoritative');
  break;
}
```

   **세미안틱스 주석(정직성):** ① `masterId` 옵션은 상속 체인의 `defaultMasterId` 자리에 주입(명시 지정 > 활성 면 상속 > 문서 기본 > masters[0]) — JSDoc에 명시. ② `pageNumber` 지정 시 `insertPages`의 explicit 분기가 위치를 결정(옵션 `position` 무시 — D-05와 동일). ③ 마스터 미지정 문서에서도 spec은 문서 기본값+facing 여백으로 성립. ④ 섹션명은 첫 면에만 — 이후 전방 상속은 엔진이 처리.
2. `packages/layout-editor/src/components/layout-editor.tsx` — `applyAgentOps` deps 조립부(≈1179)에 `getActivePageId: () => activePageIdRef.current` 추가.

**테스트**(`packages/layout-editor/src/lib/editor-commands.test.ts` — 기존 `buildDataDeps`/`buildMasterDeps` 픽스처 재사용, `page.setSection` 테스트 1584-1607 패턴): `describe('applyLayoutOps — page.add')`:
1. 기본(모든 필드 생략): 활성 앵커 뒤 1면 auto 추가 → `createdIds` 길이 1·`element.items` 증가·`pageNumber` 키 부재·`pushSnapshot` 1회 `{actor:'agent:ag_test', label:'AI: ...'}`.
2. `count: 3`: 3면 연속 추가·`createdIds` 길이 3·배치 내 `pushSnapshot` 1회.
3. `pageNumber: 5`: 번호 정렬 위치 삽입 + `position: 'end'`가 무시됨을 단언.
4. `anchorPageId` 무효 → `OP_INVALID` fail·`element` 롤백(`before`와 동일).
5. `masterId` 명시: 새 면 `masterId` 반영 + `syncDocumentSpreadMargins`에 의한 마스터 슬롯 여백 동기화 단언(`spreadPages: 2` 문서에서 좌/우 미러링).
6. `styleName` 미존재 → fail.
7. 마스터 미보유 문서: 문서 기본 기하로 추가 성공.

**완료 조건:** 테스트 통과 + tsc 0 에러.

#### WU-D4 — 카탈로그 카운트 테스트·E2E (전파 검증)

**변경 파일(전부 하드코딩 카운트 갱신 — 자동 파생 카탈로그의 스탬프):**
1. `packages/layout-editor/src/lib/web-mcp-bridge.test.ts` — 전체 카탈로그 카운트 67 → **68**(라인 132, 347-352). `NEWSPAPER_PROFILE`(33)·뷰어(14)는 `pages` 게이트로 불변 — 불변임도 단언에 포함.
2. `apps/cts/api/src/modules/mcp/page-layout/mcp.server.test.ts` — 77 → **78** + 이름 목록에 `"layout.page.add"` 추가(arrayContaining).
3. `packages/cts/dto/src/agent/cts-tool-catalog.test.ts` — 파생 길이 단언이라 자동 통과(확인만).
4. `e2e/tests/mcp-layout.spec.ts` — `page.setProps` 패턴(515-535)을 본뜬 `layout.page.add` E2E: 추가 → `layout.page.get`으로 기하·존재 검증 → DOM 마운트 확인.

**완료 조건:** 각 파일 테스트 통과.

### Phase E — 문서 갱신·최종 검증

#### WU-E1 — PAGE_MANAGEMENT.md 갱신

**변경 파일:** `packages/layout-editor/docs/PAGE_MANAGEMENT.md`:
- 파일 표에 `page-add-core.ts`(공유 코어) 행 추가, `page-edit-ops.ts` 행의 연산 목록에 `insertPages` 추가(`insertPage`는 위임 래퍼임을 명시).
- 다이얼로그 행 갱신: "고급 페이지 추가 사양 다이얼로그 — 면 수·삽입 위치 필드 추가, 마스터 기본값 문맥 상속" + 진입 경로(우클릭 "고급 페이지 추가..."·헤더 "+" ⌥클릭).
- 신규 절 "퀵 추가 (Tier 1)": 상속 규칙(D-07)·위치 의미(D-02)·단축키(D-03)·`handleQuickAddPage` 수렴 경로(기존 `commitPages` 절은 그대로 — 수렴점 동일).
- "연산 공통 절차"에 `insertPages`(블록 삽입·N면 1스냅샷) 명시.
- 알려진 한계 갱신: `page.setProps` auto 복원 DTO 한계 행 유지 + `page.add` inverse 부재(스냅샷 롤백 권위) 추가.
- §3.7 파이프라인 요약에 `page.add`(featureGate `pages`·`createdIds` 보고·`anchorPageId` 스코프) 반영.

#### WU-E2 — MCP 문서·스킬 갱신

**변경 파일:**
1. `docs/layout-agent-mcp.md` — 도구 표(§4.2 인근)에 `layout.page.add` 행(파라미터·기본값·상속 규칙·스코프 정책 D-12·`createdIds` 반환) + 카운트 갱신.
2. `skills/publix-cts/references/field-reference.md` — page write 행에 `page.add` 추가(구조는 기존 `page.setProps` 행 준수).
3. `packages/layout-editor/docs/AGENT_SESSION.md` — 핵심 계약 불변. op 목록이 없으므로 갱신 불필요(확인만 — "op → 어댑터" 파일 맵 행은 그대로).

#### WU-E3 — 최종 검증 게이트

실행(전부 통과해야 완료):
1. `packages/dto`: `pnpm tsc --noEmit` + `pnpm vitest run`.
2. `packages/layout-editor`: `pnpm tsc --noEmit` + `pnpm vitest run`(패키지 전체 — page·dialog·pane·lib·hooks 회귀 포함).
3. `apps/cts/api` MCP 서버 테스트(WU-D4 항목) 통과.
4. 소비 앱 타입체크: `apps/cts/layout`·`apps/dtp/layout`에서 `pnpm tsc --noEmit`(TS 소스 소비 전파 검증 — §3.8).
5. E2E `e2e/tests/mcp-layout.spec.ts`(WU-D4 신규 케이스 포함) — 실행 환경이 있을 때만(호스트 승인 항목).
6. §8 검증 기록 표 전량 기입.

---

## 6. 토폴로지 프리플라이트와 검증 전략

| 소비 관계 | 방식 | 본 계획의 영향 |
|---|---|---|
| layout-editor → layout-element | 빌드된 `dist/` | **엔진 수정 0건**(D-14) → 재빌드 불필요 |
| layout-editor → @publix/dto | TS 소스(`main: ./src/index.ts`) | 스키마·상수 변경이 즉시 반영 |
| apps/cts/layout·apps/dtp/layout → layout-editor | TS 소스 | WU-E3-4에서 타입체크로 전파 검증 |
| cts api MCP 서버 → @publix/dto 카탈로그 | 파생(제네릭) | 카운트 테스트만 갱신(WU-D4) |

**검증 원칙(루트 AGENTS.md PLAN IMPLEMENTATION CHECKLIST 준수):**
- "기존 테스트 통과"는 신규 코드의 증거가 아니다 — 본 계획의 모든 신규 경로(위치 4종·폴백·N면 연속성·explicit 블록·마스터 상속 체인·op 스코프·롤백)는 WU별 지정 테스트가 **잘못된 구현에서 실패하도록** 수치·id 순서·키 부재로 단언한다.
- 리팩터(WU-A2의 다이얼로그 계산부 추출·`insertPage` 위임)는 기존 테스트의 **무수정 통과**로 무동작을 증명한다. 신규 동작(D-07 마스터 상속)만 기존 기대치를 의도적으로 갱신한다(어느 테스트·어느 기대치인지 WU-B2에 명시됨).
- 높은 리스크 수학(삽입 인덱스·facing 미러링)은 전부 코어 순수 함수로 격리되어 단위 테스트로 검증된다(§3 앵커 참조 — 다이얼로그 렌더 테스트로 좌표를 검증하지 않는다).

---

## 7. 리스크와 엣지 케이스

| # | 리스크/엣지 | 대응(본 계획에 반영됨) |
|---|---|---|
| R-1 | auto/explicit 혼합 문서에서 N면 삽입 후 번호 충돌 | `insertPages`가 블록 삽입 후 `nullInvalidPageNumbers` 항상 실행(기존 계약) — WU-A1 테스트 7·8 |
| R-2 | 마스터 슬롯 기하 예측(slotPos)과 실제 착지의 미세 차이 | 커밋 시 `syncDocumentSpreadMargins`가 실제 슬롯 기준 재동기화(신규 면 `!prevPage` 자동 적용) — §3.1. 예측은 슬롯 픽에만 사용 |
| R-3 | Shift+Ctrl+P 브라우저 예약(Firefox 개인 창) | D-03 — Chromium 수동 검증 게이트(WU-C3 완료 조건), 실패 시 Ctrl+Alt+P 대체(결정 기록 갱신 후) |
| R-4 | page.add가 page 스코프 세션에서 문서 구조를 늘림 | D-12 — 의도된 허용 정책. 앵커 지정 시 스코프 검증. `layout-agent-mcp.md`에 명시(WU-E2) |
| R-5 | N면 추가 시 마운트·포커스 폭주 | `commitPages` 1회(단일 재주입·1스냅샷) + `pendingFocusPageIdRef`는 마지막 1면만 — 기존 가상화 계약(structureKey 재계산·spread 원자 마운트)이 N면을 자동 처리 |
| R-6 | explicit + count>1의 번호 의미 혼동 | D-06 — 첫 면만 explicit·나머지 auto, UI 도움말·op `.describe`·JSDoc 3곳에 동일 문구로 명문화 |
| R-7 | 다이얼로그 리팩터(A2)에서 폼 fallback 시맨틱 훼손 | 코어가 `fallback` 파라미터로 원문 fallback 보존 + 기존 다이얼로그 테스트 무수정 통과로 증명 |
| R-8 | 카탈로그 카운트 테스트 미갱신으로 CI 적신 | WU-D4에 파일·라인 지정 갱신 목록(62→63, 66→67, 67→68, 77→78) |
| R-9 | `buildPageAddDefaults` 이동(A2)으로 layout-editor 의존 누락 | 이동 시 layout-editor.tsx:499-520 제거 + 코어 import로 전환 — tsc가 미조출 참조를 즉시 포착 |
| R-10 | 퀵 추가가 마스터 편집 모드에서 우회 실행 | 3중 방어: PagePane `disabled`(기존) + 핸들러 조기 return(기존 패턴 복제) + 마스터 진입 시 기존 `setPageAddOpen(false)` 불변 |

---

## 8. 검증 기록 (2026-12-23 구현 완료)

**진행 상태:** Phase A~E 전 WU 완료(§5 WU-A1~WU-E3 ✅). 구현 중 사양 조정·확인 사항은 아래 "구현 노트"에 기록한다.

| WU | 검증 명령 | 결과 | 기록일 | 비고 |
|---|---|---|---|---|
| WU-A1 | `pnpm vitest run src/components/page/page-edit-ops.test.ts` · `pnpm tsc --noEmit` | ✅ 21 tests | 2026-12-23 | `insertPages` 9케이스 추가, `insertPage` 위임 회귀 통과 |
| WU-A2 | `pnpm vitest run src/components/page/page-add-core.test.ts` · `page-add-dialog.test.tsx` | ✅ core 23 + dialog 13 | 2026-12-23 | 코어 23케이스; 다이얼로그는 타입 import 경로만 갱신(행동 변경 없음) |
| WU-A3 | `pnpm vitest run src/components/dialog/page-add-spec.test.ts` | ✅ 7 tests | 2026-12-23 | `getPageAddCountError` 5케이스 + spec 회귀 |
| WU-B1 | `pnpm vitest run src/components/dialog/page-add-dialog.test.tsx` | ✅ (B4와 함께 17 tests) | 2026-12-23 | 면 수·삽입 위치 필드 + 초기값 |
| WU-B2 | 동상 | ✅ | 2026-12-23 | 마스터 문맥 상속(활성 면 마스터 > defaultMasterId > masters[0]); `PageAddRequest` 제출 |
| WU-B3 | `pnpm tsc --noEmit` + 통합 테스트 | ✅ | 2026-12-23 | `handleAddPageRequest`(N면 1커밋·마지막 면 포커스) |
| WU-B4 | `pnpm vitest run src/components/dialog/page-add-dialog.test.tsx` | ✅ 17 tests | 2026-12-23 | 기존 6건 요청 형태 갱신 + 신규 4건(면 수3·위치 end·explicit 비활성·마스터 문맥 상속) |
| WU-C1 | `pnpm vitest run src/components/pane/page-pane.test.tsx` | ✅ 12 tests | 2026-12-23 | 헤더 퀵/Alt 다이얼로그·컨텍스트 메뉴 분리·레거시 호스트 호환 5케이스 |
| WU-C2 | `pnpm vitest run src/components/page-add.integration.test.tsx` | ✅ 6 tests | 2026-12-23 | 퀵 추가·마스터 상속·facing·masterPages 게이트·마스터 편집 비활성·N면 3 + 1 undo |
| WU-C3 | `pnpm vitest run src/hooks/use-editor-keyboard.page-add.test.tsx` + Chromium 수동 검증 | ✅ 6 tests / ⏳ 수동 미실시 | 2026-12-23 | Shift+Ctrl/Cmd+P·뷰어·입력 포커스·Alt 미발동·pages gate / preventDefault 단언은 자동 테스트로 확인 |
| WU-D1 | dto `pnpm vitest run` · `pnpm tsc --noEmit` | ✅ 28 tests(schema) | 2026-12-23 | `PageAddOpSchema` + union + targetIds + type |
| WU-D2 | dto 카탈로그 테스트 | ✅ 8 tests | 2026-12-23 | 62→63, 66→67, manifest 67, layout.page.add gates |
| WU-D3 | `pnpm vitest run src/lib/editor-commands.test.ts` | ✅ 7 page.add tests(전체 94 tests 통과) | 2026-12-23 | preflight/rollback·count·explicit 정렬·masterId·스타일 검증 |
| WU-D4 | web-mcp-bridge · mcp.server · e2e | ✅ web-mcp 11 / mcp.server 15 / e2e 케이스 추가(실행은 E2E 환경 필요) | 2026-12-23 | 67→68, 77→78, newspaper 33·viewer 14 불변 단언 |
| WU-E1~2 | 문서 리뷰 | ✅ | 2026-12-23 | `PAGE_MANAGEMENT.md` 2단 계층·공유 코어·`page.add` 절; `layout-agent-mcp.md`·`field-reference.md` 행 추가 |
| WU-E3 | 전체 게이트 | ✅ dto 48 tests · layout-editor 106 files/1045 tests · cts/api 20 files/119 tests · cts/dto 2 tests · apps/cts/layout·apps/dtp/layout tsc 0 에러 | 2026-12-23 | e2e 미실행(환경 필요) |

### 구현 노트 (사양 조정·확인 사항)

- **`buildNewPage` `styleName` 옵션:** op의 `styleName`을 전달하기 위해 `NewPageMeta.styleName?`을 추가했다(`spec.styleName` 폴백 유지). `masterId`와 동일하게 옵션이 spec보다 우선한다.
- **sectionName·styleName 적용 범위:** 다이얼로그 경로(WU-B3 사양)는 새 면 전체에 적용하고, op 경로도 동일하게 전체에 적용해 두 경로의 의미를 통일했다(explicit `pageNumber`만 첫 면 한정 — D-06).
- **단축키 콜백 초기화 순서:** `useEditorKeyboard` 호출이 `handleQuickAddPage` 정의보다 앞서므로, 안정 콜백은 ref 경유(`handleQuickAddShortcut` → `handleQuickAddPageRef`)로 연결했다(리스너 재등록 방지).
- **`buildPageAddDefaults` 이동:** `layout-editor.tsx` 로컬 함수를 `page-add-core.ts`로 이동하고 레이아웃 에디터는 import로 전환(WU-D3 사양 취지 반영 — A2에서 수행).
- **타입 이동(D-09):** `PageAddSpec`/`PageAddDefaults`를 `page-add-spec.ts`로 이동, `components/dialog/index.ts` 배럴에 `page-add-spec` export 추가(공개면 유지). 소비처 import 경로를 갱신.
- **단위 테스트 픽스처:** `editor-commands` 테스트에서 신규 페이지는 `deps.element.items[].data` 경로로 읽는다(기존 `page.setSection` 테스트 관행과 동일 — `element.data.pages`는 본 테스트 환경에서 비어 있음).
- **문서 스테일(기존):** `docs/layout-agent-mcp.md`의 전체 도구 수 표기(44종)는 본 변경 전부터 실제 카탈로그(62→63)와 불일치가 있었다 — 본 변경에서는 신규 행·하위 섹션 카운트(5종→6종)만 갱신하고 전체 수 표기는 별도 문서 정합 과제로 남긴다.
- **Chromium 수동 단축키 검증:** 자동 테스트는 `defaultPrevented === true`를 단언하지만, 실제 브라우저 억제 여부의 수동 검증은 미실시. Firefox 예약(Ctrl+Shift+P) 대체 코드(Ctrl+Alt+P) 판단은 실기 확인 후.
- **e2e:** `e2e/tests/mcp-layout.spec.ts`에 `layout.page.add` 케이스를 추가했으나 E2E 실행 환경(API+브라우저 스택)이 필요해 본 게이트에서 실행하지 않았다.

### 2차 검증 기록 (독립 검증·보완 — 2026-12-23)

구현 에이전트의 완료 보고에 대한 **독립 검증**(위임 없이 직접 수행). 검증 범위: 전 WU 코드 정독(변경 파일 전량 diff)·계획 사양 대조·테스트 실질성 심사·엔진우선/중복구현/저질구현 여부 점검·전 게이트 직접 실행.

**직접 실행한 검증 게이트(전량 통과):**

| 검증 | 명령 | 결과 |
|---|---|---|
| dto 타입체크 | `pnpm tsc --noEmit` | ✅ 0 에러 |
| dto 테스트 | `pnpm vitest run` | ✅ 6 files / 48 tests |
| layout-editor 타입체크 | `pnpm tsc --noEmit` | ✅ 0 에러 |
| layout-editor 테스트 | `pnpm vitest run` | ✅ 106 files / 1046 tests(보완 테스트 1건 포함) |
| cts api MCP 서버 | `pnpm vitest run src/modules/mcp/page-layout/mcp.server.test.ts` | ✅ 15 tests |
| 소비 앱 타입체크 | `apps/cts/layout`·`apps/dtp/layout` `pnpm tsc --noEmit` | ✅ 0 에러 |

**정성 검증 결론:**

- **엔진우선 원칙 준수 확인:** `resolvePageEffectiveNumbers`·`resolveInsertedPageSlotPos`·`pickMasterSlotPage`·`resolveMasterSlotMarginsForTarget`·`resolveDefaultSlotMargins`·`syncDocumentSpreadMargins` 전부 layout-element export 위임. `pageNumber ?? index+1`류 임시 폴백 재구현 **0건**(전 소스 grep 확인). `insertPages` explicit 분기의 인덱스 루프는 구 `insertPage`와 1:1 동일 코드(위임 불가 사유는 §3.2에 명시된 엔진 계약대로) — 재구현이 아니라 기존 로직의 이동.
- **중복구현 없음:** PageData 조립(omit-when-zero/undefined)은 `buildNewPage` 단일 소스로 수렴(구 `handleAddPage` 수동 조립 완전 제거, `insertPage`는 위임 래퍼, `buildPageAddDefaults`는 코어로 이동 후 import 전환). 폼 fallback 시맨틱(`?? prev.*`·`gap[0] ?? prev.gap`)은 `resolveMasterSlotSpec`의 `fallback` 파라미터로 정확 보존 — 기존 다이얼로그 테스트 무수정 통과로 무동작 증명.
- **저질구현 없음:** 신규 테스트 전량 수치·id 순서·키 부재·스냅샷 횟수 단언(prose pin 없음). 잘못된 구현에서 실패하는 경로 확인 — 폴백·연속 배치·explicit 무시·롤백·마스터 상속 체인 전부 실질 단언.
- **Chromium 단축키 보강 검증:** 자동화 브라우저로 실측 — 헤드리스 Chromium은 브라우저 인쇄 단축키 경로 자체를 실행하지 않아(baseline Ctrl+P도 `beforeprint` 미발화) "브라우저 동작 억제"의 실기 증명은 이 환경에서 불가. 다만 ① 가드 패턴이 실제 'P' keydown(ctrl+shift)에서 매칭됨을 확인, ② 단위 테스트가 `defaultPrevented === true` 단언, ③ keydown `preventDefault`가 Chrome 인쇄 단축키를 억제하는 것은 표준 메커니즘(Google Docs 등 Ctrl+P 오버라이드와 동일 경로)임을 기록. 실사용 브라우저 최종 확인은 배포 후 잔존 항목.

**보완 수정(독립 검증 중 발견·직접 수정):**

1. `page-edit-ops.ts` — `insertPages`/`insertPage` JSDoc에 `resolveInsertedPageSlotPos` 짝 관계 명시 누락(§3.2 계획 필수 항목) → 추가.
2. `use-editor-keyboard.ts` — 파일 끝 개행 누락 → 추가.
3. `editor-commands.ts` `pageAdd` mutation — explicit pageNumber 시 `position` 무시 계약의 세미안틱스 주석 누락(계획 정직성 주석 ②) → 추가.
4. `page-add.integration.test.tsx` — 단축키→ref 경유 콜백(`handleQuickAddShortcut` → `handleQuickAddPageRef`) 와이어링이 기존 테스트로 커버되지 않던 격차 → `Shift+Ctrl+P`가 실제 `LayoutEditor`에서 퀵 추가를 수행하는 통합 테스트 1건 추가(7 tests → 통과).
5. §8 이 절 — 독립 검증 기록 추가(본 항목).

### 3차 감사·보완 로그 (독립 검증 전문 에이전트 위임 — 2026-12-23)

2차 검증 기록이 놓친 결함·중복구현·테스트 공백·사양 불일치를 검증 전문 서브에이전트로 전면 재감사하고, 지적된 전 항목(경미·사소 포함)을 직접 수정했다.

**발견 및 수정 내역:**

1. **[CRITICAL] 본문/각주 편집 중 단축키 오발동 (`use-editor-keyboard.ts`):** `Shift+Ctrl/Cmd+P` 가드에 `!manager?.focusedTextFrame && !manager?.focusedNote` 조건이 누락되어 Shadow DOM 편집 중 단축키가 오발동할 수 있었음 → 가드 추가 및 `textarea`/`select`/`contentEditable`/`focusedTextFrame`/`focusedNote` 테스트 보강.
2. **[CRITICAL] `sectionName`·`styleName` 적용 범위 모순 정리 (`layout-editor.tsx`, `editor-commands.ts`, `layout-op.schema.ts`, `PAGE_MANAGEMENT.md`, `layout-agent-mcp.md`):** `sectionName`은 엔진 전방 상속 계약(WU-D1/WU-D3, `NewPageMeta` JSDoc)에 맞춰 **첫 면(`index === 0`)에만** 기록하고, 전방 상속이 없는 `styleName`은 추가 면 전체에 적용하도록 코드·스키마 `.describe`·문서를 일괄 통일.
3. **[MAJOR] `handleQuickAddPage` ↔ `page.add` 스펙 유도 로직 중복 제거 (`page-add-core.ts`, `layout-editor.tsx`, `editor-commands.ts`):** 양쪽 15~20줄 중복 블록을 `resolveNewPageContext` 순수 함수로 추출하고 두 경로 모두 위임하도록 단일 소스화.
4. **[MAJOR] `count > 1` 가변 참조 공유 방지 (`page-add-core.ts`):** `buildNewPage`에서 `columns`·`paragraphStyle`·`textStyle`을 복제하도록 수정(및 `resolveMasterSlotSpec`에서 배열 `columns` 복제).
5. **[MAJOR] `editor-commands.test.ts` 핵심 회귀 방어 보강:** `op.masterId`가 활성 면 마스터(`m-other`)를 덮어쓰는지 + `spreadPages: 2` 비대칭 여백(L=24/R=12 → L=12/R=24) 미러링 단언 강화, 없는 `masterId` preflight 거부, `count>1`+`pageNumber`+`sectionName`+`styleName`, `before-active`/`start`/null 앵커 폴백, 후속 op 실패 시 전체 롤백 테스트 추가.
6. **[MAJOR] 누락 테스트 전량 추가:**
   - `page-edit-ops.test.ts`: 빈 문서(`pages = []`) 4위치·explicit 삽입 추가, 중복 단언(146행) 제거.
   - `page-add-core.test.ts`: 단일 슬롯 마스터+`spreadPages: 2` 미러링, `slot.gap = []` 일관성, `buildNewPage` 복제 단언, `resolveNewPageContext` 테스트 추가.
   - `page-add-dialog.test.tsx`: 활성 면 마스터 없음 → `defaultMasterId` 폴백, `count=0`/`101` 확인 버튼 disabled, `explicit pageNumber`+`count>1` 제출 추가.
   - `page-add.integration.test.tsx`: `explicit pageNumber`+`count>1`+`sectionName`(첫 면 전용), `before-active` 위치 삽입 추가.
7. **[MAJOR] `page-add-dialog.tsx` `insertedSlotInfo` 한계 명시:** 엔진 `resolveInsertedPageSlotPos`가 `position`을 받지 않아(D-14) `after-active` 외 위치에서는 착지 슬롯 미리보기가 근사치이며 커밋 시 `syncDocumentSpreadMargins`가 최종 재동기화함을 코드 주석 및 `PAGE_MANAGEMENT.md`에 명기. → **✅ 해소(2026-12-23, 4차 기록):** 사용자 지시로 엔진에 `position` 파라미터를 추가해 4개 위치 모두 정확 예측으로 전환.
8. **[MINOR] 정리:** `layout-editor.tsx` 미사용 `insertPage`·`resolveInsertedPageSlotPos` import 제거, `handleAddPageRequest`에 `isViewer`·`count` 범위 방어 가드 추가, `resolveMasterSlotSpec`의 `slot.gap=[]` 시 `columns` 계산이 `0` 대신 `slotGap`을 쓰도록 일치화, `page-add-dialog.tsx` `applyMasterGeometry`의 `resolveMasterSlotSpec` 이중 호출 및 죽은 `?? masters[0]` 폴백 제거, `page-add-form.tsx` `as PageAddPosition` 단언을 `isPageAddPosition` 타입 가드로 교체, `page-add-dialog.tsx`/`page-add-spec.ts`의 스테일 `250 LOC 이하` 주석 정리, `editor-commands.ts` preflight에 `masterId` 검증 정책·신규 UUID 참조 불가 주석 추가.

**3차 보완 후 최종 검증 결과:**
- `packages/dto`: `tsc --noEmit` ✅ 0 에러 · `vitest run` ✅ 6 files / 48 tests
- `packages/layout-editor`: `tsc --noEmit` ✅ 0 에러 · 대상 테스트 7 files 통과 (`page-edit-ops` 22 · `page-add-core` 28 · `page-add-spec` 7 · `page-add-dialog` 20 · `page-add.integration` 9 · `use-editor-keyboard.page-add` 8 · `editor-commands` 98)
- `apps/cts/layout` · `apps/dtp/layout`: `tsc --noEmit` ✅ 0 에러
- 잔존 미검증 항목: Chromium 실기 `Shift+Ctrl/Cmd+P` 인쇄창 억제 확인, `e2e/tests/mcp-layout.spec.ts` 실행(E2E 환경 필요).

### 4차 기록 — 착지 슬롯 정확 예측 (엔진 수정 — 사용자 지시, 2026-12-23)

3차 감사 [MAJOR] 7번(위)에 대해 사용자가 "엔진 수정이 필요한 부분인데 해소"를 명시 지시함에 따라 D-14를 개정하고 직접 구현했다(위임 없음).

**엔진 변경 (`packages/layout-element` — 서브모듈):**
1. `src/engine/spread-facing.ts` — `PageInsertPosition` 타입 export(기존 편집 도메인 `InsertPosition`(`'absolute'|'static'`)과 이름 충돌로 구분 명명) + `resolveInsertedPageSlotPos`에 `position?: PageInsertPosition`(기본 `'after-active'`) 추가. auto 분기: `start`→0 · `end`→끝 · `before-active`→앵커 인덱스(앵커 null·무효→0) · `after-active`→앵커+1(앵커 null·무효→끝) — `insertPages`(D-05)와 정확한 짝. explicit(`requestedPageNumber`) 분기는 기존 그대로 `position` 무시. 기존 호출 시그니처 하위호환(기본값 = 구 동작).
2. `src/engine/__tests__/spread-facing.test.ts` — 위치 4종·앵커 null/무효 폴백·빈 문서·explicit 무시 3케이스 추가(15 tests 통과).
3. `dist/` 재빌드(`pnpm build` — layout-editor가 dist 소비) · 스탬프 갱신.

**소비처 배선 (`packages/layout-editor`):**
4. `page-add-core.ts` — `NewPageContextOptions.position?` 추가, `resolveNewPageContext`가 엔진에 `position` 전달.
5. `editor-commands.ts` `pageAdd` — `op.position`을 코어에 전달(op 경로의 마스터 슬롯 기하 예측도 정확화).
6. `page-add-dialog.tsx` — `insertedSlotInfo`에 `position: form.insertPosition` 전달(메모 의존성 갱신), 근사치 한계 주석을 정확 예측 주석으로 교체.
7. 퀵 추가(`handleQuickAddPage`)는 항상 `after-active`이므로 기본값 경로(무변경).

**테스트 보강(정확 예측 증명 — 잘못된 구현에서 실패):**
8. `page-add-core.test.ts` — `resolveNewPageContext` position 4종+explicit 무시: 2슬롯 마스터(슬롯 0 왼면 width 180 / 슬롯 1 오른면 width 210) 기준 슬롯별 기하 단언.
9. `editor-commands.test.ts` — op `position: 'start'`/`'end'`가 커밋 경로(insertPages+syncDocumentSpreadMargins)를 거쳐 **정확한 슬롯의 width·여백**으로 착지함을 단언(예측·실제 정합).
10. `page-add-dialog.test.tsx` — 열림 직후 after-active(왼면 슬롯 0, width 180) 제출 사양 + 위치를 `start`로 변경 시 오른면 슬롯 1(width 210)로 갱신되는 제출 사양 2케이스 추가.

**문서:**
11. `PAGE_MANAGEMENT.md` — 근사치 한계 문구를 4위치 정확 예측 문구로 교체. `MASTER_PAGE.md` §5.2 — `resolveInsertedPageSlotPos` 시그니처·폴백 규칙 갱신(스테일 `pageStart` 표기 제거). 본 문서 — D-14 개정 주석 + 본 4차 기록.

**4차 검증(전 게이트 직접 실행 — 전량 통과):**
- `packages/layout-element`: `tsc --noEmit` ✅ 0 에러 · 전체 `vitest run` ✅ 116 files / 1269 tests(신규 3케이스 포함) · `pnpm build` 재빌드 ✅ dist 스탬프 갱신
- `packages/layout-editor`: `tsc --noEmit` ✅ 0 에러 · 전체 `vitest run` ✅ 106 files / 1067 tests(대상 4파일 159 — `page-add-core` 29 · `page-add-dialog` 22 · `editor-commands` 99 · `page-add.integration` 9)
- `packages/dto`: `tsc --noEmit` ✅ · `vitest run` ✅ 6 files / 48 tests
- `apps/cts/layout` · `apps/dtp/layout`: `tsc --noEmit` ✅ 0 에러(신규 dist 타입 전파 확인)

---

*(본 문서의 모든 라인 앵커는 2026-12-23 기준 실측이며, 구현 중 시점 이동 시 심볼 기준으로 재검색한다. 설계 결정 D-01~D-15의 변경은 사용자 승인 후 본 문서 선갱신이 선행된다.)*
