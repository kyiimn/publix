# @publix/layout-editor — 페이지 관리 (페이지 탭)

우측 사이드바의 "페이지" 탭. 다중 면 문서의 **페이지 구조 연산**(추가·제거·순서변경·면 번호 수정)을 소유한다. 페이지 스트립(스프레드 그리드 미니 셀)·포커스 추적 방식은 PagePane 기능이며, 본 문서는 구조 연산 계약을 다룬다. 펼침면·출력 모드 설정은 문서 규격 다이얼로그(기본 설정 탭)가 소유한다.

면 번호 데이터 모델(auto/explicit)의 단일 소스는 엔진 문서다 — `packages/layout-element/docs/API.md` "페이지 배치와 `pageNumber`" + `docs/ENGINE.md` § 14.1. 이력·근거는 `packages/layout-element/docs/FRAME_HISTORY.md` § 12.

> 본 문서는 `apps/cts/layout`의 아키텍처 문서에서 편집기 패키지 분리(2026-11-19)와 함께 이동되었다. 사이드바 패널 노출 게이트(`features.pages`)는 [`FEATURES.md`](./FEATURES.md).

---

## 파일

| 파일 | 역할 |
|---|---|
| `src/components/page/page-focus.ts` | 면 번호 단일 수렴점 — `toPageListItems`(유효 번호)·`collectCrossPageInvolvedPageIds`(걸침 경고 집합)·`buildPageStripRows`/`buildPageSpreadGroups`(스트립·마운트 그룹) |
| `src/components/page/page-edit-ops.ts` | 순수 데이터 연산 — `insertPages`(다중·위치 지정 블록 삽입 — 규칙 단일 소스)·`insertPage`(단일 면 위임 래퍼)·`reorderPageAsAuto`·`nullInvalidPageNumbers`(무효 번호 null 처리)·`setPageNumber`(단일 번호 수정). DOM 비의존 |
| `src/components/page/page-add-core.ts` | 페이지 추가 공유 코어(순수 함수 — 다이얼로그·퀵 추가·`page.add` op 3경로 공유) — `buildPageAddDefaults`(문서 기본값)·`resolveInheritedMasterId`(마스터 문맥 상속 체인)·`resolveMasterSlotSpec`(마스터 슬롯 기하)·`resolveFacingDefaultSpec`(facing 여백 대칭)·`resolveNewPageContext`(앵커/마스터/슬롯 통합 유도)·`buildNewPage`(PageData 조립·복제 및 omit 규칙 단일 소스) |
| `src/components/pane/page-pane.tsx` | 스트립 패널 — 셀 렌더(실제 종횡비·ghost)·클릭/더블클릭·단일 드래그 상태머신·우클릭 컨텍스트 메뉴(퀵 추가 `이 면 뒤에 추가` / `고급 페이지 추가...` / 삭제/번호 수정)·헤더 "+"(클릭=퀵, Alt+클릭=고급 다이얼로그) |
| `src/components/dialog/page-add-dialog.tsx` (+ `page-add-form`·`page-add-preview`·`page-add-spec`·`use-page-style-options`) | 고급 페이지 추가 사양 다이얼로그(Tier 2) — 면 수(`count` 1..`PAGE_ADD_MAX_COUNT`=100)·삽입 위치(활성 면 뒤/앞·문서 처음/끝, explicit 면번호 시 비활성)·면번호(auto/explicit)·섹션명(첫 면 전용)·적용할 마스터(기본값=활성 면 마스터 문맥 상속)·단 설정·기본 문단 스타일(`styleName` + `TextStyleCategoryEditor`). 용지 규격·여백·bleed는 편집하지 않고 문서 기본값 또는 선택 마스터 슬롯에서 계승한다(`page-add-core.ts`의 `resolveFacingDefaultSpec`·`resolveMasterSlotSpec` 경유). 착지 슬롯은 엔진 `resolveInsertedPageSlotPos`가 `position` 파라미터(D-14 개정)로 **4개 위치 모두 정확히 예측**하며(기본 `'after-active'`, explicit 면번호 시 위치 무시), 커밋 시 `syncDocumentSpreadMargins`가 최종 슬롯 기준 여백·도련을 재확인한다. 미리보기는 `LayoutProvider` + `LayoutDocument`(`visibleGuide`·`bleedGuideVisible`) + `TextStylePreviewBox` — `paper-size.ts` 프리셋은 면 규격 `page-spec-form`이 소유. 확인 시 `PageAddRequest`(`{count, position, page}`) 전달 |
| `src/components/dialog/page-number-single-dialog.tsx` | 단일 페이지 면 번호 수정 — 해당 페이지만 수정, 앞쪽 번호·양의 정수 위반은 사전 차단 |
| `src/components/dialog/page-remove-confirm.tsx` | 제거 확인 — 걸침 경고 문구 포함 |
| `src/components/frame/paper-size.ts` | `PAPER_SIZE_PRESETS`·`findPresetName`(호스트 admin page-struct-dialog도 공유 export 소비) |

## 페이지 추가 2단 계층 (퀵 추가 + 고급 다이얼로그)

페이지 추가는 **2단 계층**으로 동작한다(상용 DTP 2단 계층 패턴 — 설계 근거 `docs/plan/2026122301_PAGE_ADDITION_UX_IMPLEMENTATION_PLAN.md` D-01~D-15).

### Tier 1 — 퀵 추가 (다이얼로그 없이 즉시)

- **진입점:** ① PagePane 헤더 "+" 클릭(활성 면 뒤), ② 셀 우클릭 "이 면 뒤에 추가"(클릭한 면 뒤), ③ `Shift+Ctrl/Cmd+P` 단축키(활성 면 뒤).
- **의미(D-02):** 활성(또는 클릭) 면의 배열 바로 뒤에 1면 auto 삽입(앵커가 null·무효면 문서 끝). 면번호 auto(`pageNumber` 키 미생성), 섹션 미지정(엔진 전방 상속).
- **상속 규칙(D-07):** 마스터 = `활성(또는 클릭) 면.masterId → 문서 defaultMasterId → masters[0] → 없음` 문맥 상속 체인(`resolveInheritedMasterId`). `features.masterPages === true` && 마스터 존재 시에만 적용 — OFF면 마스터 미기록(D-15). 기하는 `resolveInsertedPageSlotPos`의 예측 슬롯으로 `resolveMasterSlotSpec`(마스터 슬롯) 또는 `resolveFacingDefaultSpec`(문서 기본값+facing 여백)를 유도한다.
- **구현:** `layout-editor.tsx`의 `handleQuickAddPage(afterPageId)` → `buildNewPage` → `commitPages(insertPages(...))` 1회 → `pendingFocusPageIdRef`로 새 면 포커스·스크롤(기존 effect 재사용).
- **게이트(D-15):** 뷰어 모드·마스터 편집 중·입력 포커스·본문/각주 편집 중(`focusedTextFrame`/`focusedNote`)·`features.pages === false`(단축키 경유 시) → 무시. 마스터 편집 중에는 헤더 버튼도 `disabled`.

### Tier 2 — 고급 다이얼로그 (기존 PageAddDialog)

- **진입점:** 셀 우클릭 "고급 페이지 추가...", 또는 헤더 "+" **Alt(⌥)+클릭**(InDesign식 수정자 클릭).
- **확장 필드:** 면 수(`count` 1..`PAGE_ADD_MAX_COUNT`=100, 기본 1 — D-04) · 삽입 위치(`position`: `'after-active' | 'before-active' | 'start' | 'end'`, 기본 `'after-active'` — D-05). **면번호(explicit) 입력 시 삽입 위치는 비활성**(번호 정렬 삽입이 위치를 결정). **explicit 면번호 + count>1은 첫 면만 explicit, 나머지는 auto**(D-06 — 연속 블록).
- **마스터 기본값(D-07):** 다이얼로그 초기 선택은 활성 면의 마스터(없으면 `defaultMasterId` → `masters[0]`) 문맥 상속.
- **제출:** `PageAddRequest = { count, position, page: PageAddSpec }` → `layout-editor.tsx` `handleAddPageRequest`가 `genUUID`×count → `buildNewPage`(첫 면만 explicit 면번호) → `commitPages(insertPages(current.pages, newPages, position, activePageIdRef.current))` 1회(N면 = 1 스냅샷) → **마지막 추가 면** 포커스(D-10).

### 공유 코어 (중복구현 금지 — D-08)

고급 다이얼로그·퀵 추가·`page.add` agent op 3경로는 `page-add-core.ts`와 `page-edit-ops.ts`의 `insertPages`를 공유한다. 유효 번호 해석은 `resolvePageEffectiveNumbers`, 슬롯 예측은 `resolveInsertedPageSlotPos`, 마스터 여백·bleed 커밋 동기화는 `syncDocumentSpreadMargins`(commitPages 경유)에 위임한다 — 재구현 금지.

### `page.add` agent op (MCP/WebMCP)

- 스키마(`@publix/dto` `layout-op.schema.ts`): `page.add` — `count?`(1..100)·`position?`·`anchorPageId?`·`pageNumber?`(첫 면 explicit, 지정 시 `position` 무시)·`masterId?`(미지정 시 활성 면 마스터 문맥 상속, UI `masterPages` 피처 게이트와 무관하게 문서 마스터 목록 기준 실재 검증)·`sectionName?`(첫 면에만 기록, 이후 엔진 전방 상속)·`styleName?`(추가 면 전체 적용, 문서 styles에 존재해야 함). 툴 `layout.page.add`(featureGate `pages`).
- 어댑터(`editor-commands.ts`): 프리플라이트에서 `anchorPageId`·`masterId`·`styleName` 실재 검증 → mutation에서 공유 코어로 1..N면 생성 → `commitPages` 등가 경로(`insertPages` + `syncDocumentSpreadMargins` + `applyProgressiveRendering` + `element.data`) → 신규 면 id를 `ApplyResult.createdIds`로 보고, inverse 부재 경고 발행. 앵커의 활성 면 폴백은 `ApplyOpsDeps.getActivePageId`(layout-editor가 `activePageIdRef` 주입).
- 스코프(D-12): `layoutOpTargetIds`는 `anchorPageId`가 있으면 `[anchorPageId]`, 없으면 `[]`(생성 허용 정책). `DESTRUCTIVE_OPS` 미포함(승인 불필요).

## 연산 공통 절차 (`commitPages`)

모든 구조 연산은 `src/components/layout-editor.tsx`의 `commitPages(nextPages)`로 수렴한다:

1. `readElementDataSafe(element)` — flush-then-read(엔진 dirty 시 `ensureCommitted`).
2. `{ ...current, pages: nextPages }` 구성 — `current`/`current.pages`는 절대 mutate하지 않는다.
3. `applyProgressiveRendering` + `element.data = next` — **id 기반 reconcile + `layout()`**.
4. 적용 결과 재읽기 → `setDocumentData` → `pushSnapshot`(1연산 = 1스냅샷) → dirty.

- 신규 페이지 `id`는 **편집기가 `genUUID()`로 발급**한다 — 엔진 발급에 맡기면 주입 전 id를 알 수 없어 포커스/스크롤이 불가능하다.
- 연산은 **데이터(전체 `pages` 배열, parked 포함)** 를 대상으로 한다 — DOM/마운트 상태를 참조하지 않는다.

## 충돌 해소 (auto/explicit 공존)

auto 페이지를 explicit 페이지 사이에 삽입·드래그하거나, 역행·중복 번호를 지정하면 유효 번호 충돌이 생길 수 있다(`[1,2,2]`·`[1,1,2]` — 스트립 셀 증발·캔버스 중첩의 원인). 해소는 **null 처리**(밀기와 동일 효과): 잘못된 번호의 페이지를 auto로 되돌리고 `resolvePageEffectiveNumbers`가 임시(저장 안 됨) 순번을 부여한다.

| 연산 | 규칙 |
|---|---|
| 페이지 추가·드래그 | `nullInvalidPageNumbers`가 역행·중복 explicit을 auto로 되돌려 유효 번호를 유일화. 번호 공백(gap)이 있으면 그대로 유지한다 |
| 면 번호 수정(단일) | 우클릭 → "페이지 번호 수정" → 해당 페이지 번호만 수정. `setPageNumber`가 **앞쪽 번호(이전 유효 번호 이하)면 오류**, **뒷쪽 번호면 공백(gap) 생성 + 그 뒤 페이지 전부 null 처리**(순차 재배열). 순번 규칙을 즉시 태운다 |
| 드래그 순서변경 | 드래그된 explicit 페이지는 auto로 전환(`pageNumber` 키 삭제). `onReorderPages(orderedIds, draggedPageId)`가 드래그 주체를 **명시 전달**한다(제거 후 순서 역추산은 드래그되지 않은 explicit의 번호 소실 버그의 원인 — 금지) |

## PagePane 드래그 (v1 — 단일 페이지)

| 규칙 | 값 |
|---|---|
| 시작 판정 | 셀 pointerdown(좌클릭) 후 이동 ≥ 3px. 미달은 클릭/더블클릭으로 간다(기존 선택·화면 이동 보존) |
| 드래그 중 | 삽입선 프리뷰만(데이터·스냅샷 미변경) |
| 드롭 대상 | 실제 셀(앞/뒤 절반 판정) · ghost 셀(다음 실존 페이지 앞 — **드래그 페이지 자신은 건너뛴다**) · 마지막 행 하단(끝) |
| 다중 선택 블록 이동 | 미지원 |

## 걸침 경고 (`collectCrossPageInvolvedPageIds`)

제거·드롭 확정 전에 걸침 관여 면을 경고한다. 소유 면(직속 프레임에 `crossPage` descriptor) + 같은 행 우측 `destCount` 범위의 대상 면 — 한 페이지에 걸침 프레임이 여럿이면 **최대 `destCount`** 기준(누락 불허, 과잉 허용). `element.data` 재주입이 `layout()`으로 걸침 재해석·소거를 자동 수행하므로 별도 엔진 호출은 금지.

## 가상화 연계

| 항목 | 동작 |
|---|---|
| 연산 대상 | 데이터 배열 — park 여부 무관. data setter 생성 분기는 parked id를 건너뛰어 `element.data = next`가 parked 페이지를 부활시키지 않는다 |
| 마운트 재수렴 | `setDocumentData` → `src/hooks/use-page-mount-manager.ts`의 `structureKey`/`spreadGroups` 재계산 → `setGroups` + `refresh` |
| 신규 페이지 | `pendingFocusPageIdRef` effect가 새 페이지가 `focusPages`에 반영되면 `ensureSpreadMounted`(스프레드 원자 마운트) + `focusPage` + `revealPage` |
| 포커스 노출 | `usePageMountManager`의 `focusChange` 리스너가 면 교차 + 포커스 프레임이 스크롤 컨테이너와 세로로 전혀 겹치지 않는 경우(`revealFocusedFrameIntoView`)에만 `scrollIntoView({ block: 'nearest', inline: 'nearest' })`로 노출한다 |
| 포커스·선택 면 유지 | 엔진(`LayoutDocumentElement`)이 `syncMountPins()`에서 포커스 면(`_syncFocusedPagePin`)·선택 레이아웃 면(`_syncSelectedLayoutPins`)을, `refreshThreadConnectors()`에서 스레드 연결선 인접 면(`_syncThreadConnectorPins`)을 `pin/unpin` 단일 소스로 관리한다 |

## 출력 모드 · bleed (다이얼로그 계약)

출력 모드·bleed는 **문서 데이터 속성**이며 편집 소유는 여기(페이지 관리)와 면설정·면추가 다이얼로그다. 엔진·데이터 계약은 `packages/layout-element/docs/ENGINE.md` §18.

### 출력 모드 (§4.6.1)

- 단일 소스는 `DocumentData.outputMode` (`'pages'` 기본 / `'spreads'`). 문서 규격 다이얼로그(기본 설정 탭)에서 `pages ↔ spreads` 선택.
- 적용 경로는 구조 연산과 동일한 수렴: `readElementDataSafe` → `{ ...current, outputMode }` → `applyProgressiveRendering` + `element.data` 재주입 → 재읽기 → `pushSnapshot` (1연산 = 1스냅샷). `pages` 배열을 건드리지 않는 문서 필드 갱신이지만 같은 트랜잭션 규율을 따른다.
- `outputMode`는 인쇄 전용 필드 — 렌더에 영향 없음. 재주입 후 `layout()` 재실행은 무해(별도 렌더 분기 금지).

### bleed (§4.6.2)

- "재단 여백(bleed)" 4면 입력의 편집 소유: 문서 규격(`document-spec-dialog.tsx`)·면 규격(`page-spec-dialog.tsx` + `page-spec-form.tsx`)·마스터(`master-page-dialog.tsx`) 다이얼로그. 초기값은 문서 기본 bleed(`DocumentData.bleed*`, padding 패턴).
- 면설정(`page-setting-dialog.tsx`): 타깃 면(`targetPageNumbers`는 제목 표기용)의 단 설정·문자/단락 서식·기본 문단 스타일만 소유 — bleed·용지·여백 편집 UI는 없다.
- 면추가(`page-add-dialog.tsx`): 용지·여백·bleed는 문서 기본값 또는 선택 마스터 슬롯에서 계승한다(편집 UI 없음). `buildPageAddPreviewData`가 bleed를 `pages[0]`에 기록(omit-when-zero), `PageAddPreview`가 `LayoutProvider` + `LayoutDocument`(`visibleGuide`·`bleedGuideVisible`)로 가이드(§4.3)를 재사용해 실시간 반영 — 별도 밴드 드로잉 경로 금지.
- 확정은 각 다이얼로그 기존 확인 경로(면추가: 생성 데이터 · 면설정: `commitPages` 수렴).

### 노출 게이트 (§4.6.3)

- `LayoutEditorFeatures.bleed?: boolean` — `DEFAULT_FEATURES.bleed=true`(개발 중 CTS 포함 노출) · `DTP_PROFILE.bleed=true` · `NEWSPAPER_PROFILE.bleed=false`(CTS 오프셋 기반).
- **조건부 렌더링만**(CSS 숨김 금지), 판정은 `useEditorFeatures()` 단일 소스. 데이터는 게이트하지 않는다 — `features.bleed === false`여도 이미 기록된 bleed의 열람·렌더·인쇄는 그대로 동작.

## 페이지·문서 기본 스타일 (`styleName` + 공용 스타일 UI)

- 문서(`DocumentData.styleName`) 및 페이지(`PageData.styleName`, 마스터 슬롯 포함) 기본 명명 문단 스타일을 지원한다(`packages/layout-element/docs/NAMED_STYLE.md` 참조).
- `page-setting-dialog.tsx`·`page-add-dialog.tsx`·`master-page-dialog.tsx`·`document-spec-dialog.tsx`의 스타일 탭은 모두 공용 `useStyleDraftState` + `TextStyleCategoryEditor` + `NamedStyleSelector` + `TextStylePreviewBox`로 통합되었다.
- `styleName` 지정 시 `resolveNamedStyle` 해석값이 `inheritedTextStyle`/`inheritedParagraphStyle`로 전달되며, 로컬 수정 사항만 오버라이드로 저장되고 `오버라이드 지우기`로 명명 스타일 원본으로 복원할 수 있다.

## 금지 사항

- `resolvePageEffectiveNumbers`를 엔진 밖에 재구현하지 않는다 — 반드시 `layout-element` export를 import(엔진 소스 변경 후 `pnpm build` dist 재빌드가 선행되어야 downstream이 export를 본다).
- `pageNumber ?? index + 1`·`?? -1`·`?? MAX_SAFE_INTEGER`류 임시 폴백을 어떤 소비처에도 새로 만들지 않는다.
- 페이지 구조 변경을 `appendChild`/`remove`·DOM 순서 조작으로 수행하지 않는다 — 반드시 `element.data = {...}` 전체 교체 경로.
- `pageDataEqual`·`use-editor-history`는 수정 금지 — undo/redo는 기존 스냅샷 메커니즘 그대로(auto/explicit 상태 = `pageNumber` 키 유무까지 복원).

## 알려진 한계

- 제거한 페이지의 textFrame이 `stories[].textFrameIds`에 잔류하면 `logger.warn`만 기록(스토리/프레임 자동 정리 없음 — 정리 정책은 오너 결정 필요).
- `page.setProps` op의 auto 복원은 DTO가 unset을 표현하지 못해 경고 발화 후 클라이언트 히스토리에 의존한다.
- `page.add` op에는 대응 `page.remove` op가 없어 inverse를 표현하지 못한다 — 배치 스냅샷(클라이언트 히스토리) 롤백이 권위이며 경고를 발행한다.

## 검증

`pnpm vitest run` (패키지) — `src/components/page/page-focus.test.ts` · `src/components/page/page-edit-ops.test.ts` · `src/components/page/page-add-core.test.ts` · `src/components/dialog/page-add-dialog.test.tsx` · `src/components/dialog/page-add-spec.test.ts` · `src/components/pane/page-pane.test.tsx` · `src/hooks/use-editor-keyboard.page-add.test.tsx` · `src/components/page-add.integration.test.tsx` · `src/lib/editor-commands.test.ts`(page.add) · `src/lib/web-mcp-bridge.test.ts` · `src/hooks/use-page-focus.test.ts`. 엔진 정합성은 `packages/layout-element/scripts/README.md`(parked·가상화·걸침 계열).
