# 찾기/바꾸기(Find & Replace) 구현 계획서

> **작성일:** 2026-12-06
> **상태:** ✅ 구현 완료 (2026-12-06) — W-1~W-10 전 과제 완료·검증. `packages/layout-element` dist 리빌드(`bfd63995`) 포함.
> **대상 패키지:** `packages/layout-element` (엔진 프리미티브 + 하이라이트 오버레이) · `packages/layout-editor` (세션 로직 + UI)
> **요청 출처:** [DTP_INDESIGN_GAP_ANALYSIS.md](./DTP_INDESIGN_GAP_ANALYSIS.md) §2.15 (원 §4.1, P1 — 구현 완료로 §2 승격)
> **토폴로지 주의:** `layout-element`는 **빌드된 `dist/`로 소비**되는 유일한 패키지다. 엔진 소스 변경은
> `pnpm --filter layout-element build`(승인 필요) 전까지 layout-editor·앱에 전파되지 않는다.

---

## 목차

1. [목표와 범위](#1-목표와-범위)
2. [아키텍처 결정](#2-아키텍처-결정)
3. [현재 코드 분석 결과 — 재사용 매핑](#3-현재-코드-분석-결과--재사용-매핑)
4. [상세 설계](#4-상세-설계)
5. [구현 과제 (Work Units W-1 ~ W-10)](#5-구현-과제-work-units-w-1--w-10)
6. [테스트 계획 요약](#6-테스트-계획-요약)
7. [검증 — Definition of Done](#7-검증--definition-of-done)
8. [리스크와 주의사항](#8-리스크와-주의사항)
9. [승인 게이트](#9-승인-게이트)

---

## 1. 목표와 범위

### 1.1 목표

InDesign의 찾기/바꾸기(Find/Change)에 대응하는 **문서 전체 텍스트 검색·치환** 기능을 구현한다.

- **`layout-element`(엔진)**: DOM-free 순수 검색/치환 프리미티브 + 문서 단위 매치 수집 + **하이라이트 오버레이 API**.
  하이라이트는 **철자교정(spell-check) 등 후속 기능이 동일하게 소비할 수 있는 제네릭 인프라**로 설계한다.
- **`layout-editor`(편집기)**: 찾기/바꾸기 세션 로직(질의 상태·매치 리스트·네비게이션·치환 커밋·undo 배치)과
  `Ctrl/Cmd+F` 다이얼로그 UI. 사용자 지시에 따라 **세션 로직의 소유자는 layout-editor**이고 엔진은 프리미티브만 제공한다.

### 1.2 범위 (In)

| 항목 | 내용 |
|---|---|
| 검색 대상 | 문서 전체 — 모든 일반 페이지의 텍스트 프레임 (단일 프레임, 스레드 스토리, 표 셀 내부, 중첩 프레임, 오버라이드된 마스터 프레임). **숨김·잠김(자신/조상)·미오버라이드 투영 프레임은 제외** |
| 검색 옵션 | 대소문자 구분(기본 OFF), 전체 단어(기본 OFF) |
| 치환 | 현재 매치 치환 1건 / 문서 전체 일괄 치환 — **각각 undo 1스텝**. 치환으로 글자 수가 변해도(예: 4→2글자) 이후 하이라이트 대상을 **새 오프셋으로 재검색해 정상 진행**(D-15) |
| 하이라이트 | 매치 전체 강조 + 활성 매치 별도 강조 (페이지 단위 휘발성 오버레이, spell 확장 슬롯 포함) |
| 네비게이션 | 이전/다음 매치 → 해당 페이지 마운트·스크롤·프레임 선택 (Preflight 패널 이동 경로 재사용) |
| UI | `Ctrl/Cmd+F` 다이얼로그 (찾기/바꾸기 입력, 옵션, 매치 카운트, 결과 상태) + 리본 진입점 + 피처 플래그 |

### 1.3 비범위 (Out — 명시적 후속 과제, 본 계획에서 금지)

1. **GREP / 정규식 검색**, **서식(스타일)으로 찾기** — InDesign의 Find Format. 본 계획은 문자열 검색만.
2. **마스터(미오버라이드) 프레임 검색 옵션** — MVP는 페이지 소유 프레임만(§2.2 D-5). "마스터 포함" 옵션은 후속.
3. **현재 페이지/현재 스토리 범위 옵션** — MVP는 "문서 전체" 고정.
4. **에이전트 op 노출**(`text.search`/`text.replaceRange` op) — 엔진 프리미티브가 준비되므로 후속 저비용 확장.
   (`@publix/dto` `layout-op.schema.ts` 패턴 참조)
5. **철자교정 본체** — 본 계획은 하이라이트 인프라에 `spell` kind 슬롯만 제공. 사전·제안 UI는 별도 과제.
6. **검색어/옵션 영속화**(`EditorMetadata`) — MVP는 세션 휘발성. 후속으로 `useEditorPanelState` 계약으로 확장 가능.
7. `packages/layout-element` 기존 API의 **동작 변경** — 본 계획의 엔진 변경은 전부 **가산(additive)** 이며
   기존 직렬화·렌더·인쇄는 1바이트도 변하지 않아야 한다(§7).

---

## 2. 아키텍처 결정

### 2.1 계층 책임 분리 (사용자 지시 반영)

```
┌─────────────────────────────────────────────────────────────────────┐
│ packages/layout-editor  — "찾기/바꾸기의 로직" 소유자 (사용자 지시)      │
│  · use-find-replace 훅: 질의/옵션/매치리스트/활성인덱스 상태             │
│  · lib/find-replace-session: 검색 실행·네비게이션·치환 커밋 오케스트레이션 │
│  · FindReplaceDialog UI + Ctrl/Cmd+F + 피처 플래그 findReplace        │
└───────────────▲─────────────────────────────────────────────────────┘
                │ 소비 (프리미티브 호출만, 재구현 금지)
┌───────────────┴─────────────────────────────────────────────────────┐
│ packages/layout-element — 엔진 레벨 "검색/바꾸기 + highlight" 제공      │
│  · src/edit/find-replace.ts (신규, 순수·DOM-free·Node-safe):            │
│      findTextMatchesInContent / replaceTextInRange /                  │
│      collectDocumentTextMatches / buildTextHighlightItems            │
│  · LayoutPageElement.setTextHighlights (신규, 휘발성 SVG 오버레이)      │
│  · 기존 공개 자산: getSelectionRects · coverage · run-map · content setter │
└─────────────────────────────────────────────────────────────────────┘
```

### 2.2 핵심 설계 결정표

| # | 논점 | 결정 | 근거(코드 사실) |
|---|---|---|---|
| D-1 | 검색 오프셋 공간 | **`TextFrameEngine.textContent`(변수 해석됨)의 plain 공간 단일** | `textContent` getter는 `resolveContentVariables` 결과를 반환(`text-frame-engine.ts:6406-6419`). coverage(`contentFrom`:2684), `getSelectionRects`(:6175), `plainText`(:644)가 모두 이 공간을 소비 → 검색·치환·하이라이트가 구조적으로 어긋날 수 없음 |
| D-2 | 동적 변수(variable) 처리 | **변수 런과 교차하는 매치는 검색·치환 모두에서 제외** | 변수 표시값은 페이지 문맥 종속(pageNumber 등) — 검색 hit가 페이지마다 달라지고 치환하면 동적 토큰이 파괴됨. RunMap 엔트리가 `variable` 플래그를 보유(`run-map.ts:13-26`)하므로 제외 판정은 순수하게 가능 |
| D-3 | 치환 후 변수·직렬화 보존 | 치환은 **해석된 content 배열 위에 delete+insert** — 변수 런은 `variable` 플래그가 보존되고 `extractData`가 직렬화 시 변수 런을 플레이스홀더(`#`/`##`/`§`)로 **재정규화** | `resolveContentVariables`(`master-resolver.ts:174-205`)는 `{...item, content}` 스프레드 — 플래그 보존. `extractData`(`text-frame-engine.ts:7617-7634`)가 `canonicalizeVariablePlaceholder`로 재정규화 → 바이트 동일성 유지 |
| D-4 | 스레드(story) | 스토리 **체인당 1회 검색**, 매치는 `threadtextFrameCoverageFromEngine`으로 표시 프레임에 귀속. 치환은 **커버링 프레임의 요소에 `content` setter** → `requestThreadRelayout` → `relayoutThreads`의 `_writebackThreadStory`가 스토리 전체 전파 | 스레드 프레임은 전 스토리 `textContent`를 소유하고 `contentFrom` 커서로 분할(`thread-engine.ts:419-454`). 타이핑이 이미 이 경로를 사용 — 치환은 타이핑과 동일한 커밋 경로를 따름(`text-frame.element.ts:1007-1025`, `document-engine.ts:1475`) |
| D-5 | 마스터 프레임 | `_masterProjected && !overridden` 프레임은 **검색에서 제외**. 오버라이드/디태치된 프레임은 페이지 소유 텍스트이므로 포함 | 투영 프레임의 텍스트는 마스터 원본 소유 — 치환 시 override 의미론이 필요. 판정은 `master-projected-hierarchy.ts`(`isProjectedOverrideAllowed`:86)의 기존 계약을 재사용 |
| D-6 | 숨김/잠금/오버셋 | `visible:false` 제외. `lock:true`(**자신 또는 조상 프레임 잠금**)도 **검색 단계부터 완전 제외** — 잠긴 프레임 등 비편집 대상은 매치로도 노출하지 않는다(사용자 지시 2026-12-06). 오버셋(초과) 텍스트는 검색 포함 — 마지막 커버링 프레임에 귀속(rect 없음 허용) | `collectVisibleTextFrameEngines`(`page-engine.ts:655`)가 이미 visible 필터·중첩·표 셀 순회를 소유. "자신/조상 잠금" 의미론의 기존 선례: EditManager `_isFrameOrAncestorLocked`(`edit-manager.ts:3207-3267`) — 순수 수집은 `TextFrameEngineData.parentFrame` → 조상 FrameEngine 체인의 `lock` 데이터로 동일 의미론을 구현. `getSelectionRects`는 배치되지 않은 범위에 빈 배열을 반환(배치 라인만 순회) |
| D-7 | 치환 커밋 경로 | 다이얼로그가 포커스를 소유하므로 **비포커스 표준 경로**: 필요 시 `blurTextFrame` → `textFrame.content = 신content` → 문단 변경 시 `paragraphs` 반영(:1160) → `manager.notifyTextChange(textFrame)`. **커밋 앵커 프레임은 `ensureMounted` 선행**(parked 페이지 매치 치환 대응). **새 EditManager/Controller 메서드를 만들지 않는다** | agent `text.replace` op와 Place Gun이 사용하는 검증된 커밋 시퀀스(`editor-commands.ts:1744-1753`, `place-gun-controller.ts:1096-1097`). 요소 공개 setter: `content`(:991), `paragraphs`(:1160), `syncParagraphsFromModel`(:1170) — 전부 공개 확인 완료 |
| D-8 | Undo | 치환 1건·모두 치환 모두 **`beginMutationBatch`/`endMutationBatch` + `syncPageDataFromElement` + `pushSnapshot` 1회** = undo 1스텝 | 호스트 소유 히스토리(`use-editor-history.ts:332`)와 `applyLayoutOps`의 배치 패턴(`editor-commands.ts:1739→2515→2525`) 그대로. textChange 2초 디바운스(`layout-editor.tsx:545,2511`)에 의존하지 않는 결정적 경로 |
| D-9 | 모두 바꾸기 | 그룹 키 = **콘텐츠 타깃** — 스레드 매치는 `storyId`(커버링 프레임이 여러 개여도 오프셋 공간이 같은 스토리이므로 한 그룹), 단일 프레임은 `frameId`. 각 그룹에서 매치를 **역방향 오프셋 순**으로 순수 계층에서 연쇄 합성해 최종 content/paragraphs를 **1회 산출 → 그룹당 커밋 1회**(스레드는 head 프레임 요소 커밋, 커밋 앵커는 `ensureMounted` 선행) | 같은 콘텐츠 내 앞쪽 매치를 먼저 바꾸면 뒤쪽 오프셋이 무효화됨 — 역방향 합성이 표준 해법. **프레임별 그룹핑은 금지**: 같은 스토리를 공유하는 스레드 프레임 A/B에 매치가 분산되면 A의 치환이 B의 스테일 오프셋을 소비하는 결함이 생김 |
| D-10 | 하이라이트 렌더링 | **`LayoutPageElement` shadow SVG 오버레이**(`setSmartGuides` 패턴 확장, 신규 kind). `Z_INDEX_TEXT_HIGHLIGHT = 99985`, `pointer-events: none`. **휘발성** — 직렬화·`extractData`·문서 데이터 무관 | 스마트 가이드 SVG(`page.element.ts:2154,2216`)가 이미 줌·스크롤·가상화를 흡수하는 검증된 오버레이. 에디터측 자체 오버레이는 줌/스크롤/회전 좌표를 전부 재발명해야 함(엔진-우선 원칙 위반) |
| D-11 | 회전 프레임 | rect 코너를 소유 회전 컨텍스트(`TextFrameEngineData.absTransform`)로 변환하는 **순수 유틸 1개 신규** + 오버레이가 소비. 회전 0°는 fast-path 축정렬 | `getSelectionRects`는 지면 절대 skeleton mm(회전 미적용) — 선택 오버레이는 프레임 shadow 내부라 회전이 자동 보정되지만, 페이지 레벨 SVG는 변환 필요. 회전 수학 선례: preflight `extractFrameCharacterBoxes`(`preflight-context.ts:406-427`, `absTransformS`), thread-connector 코너 기하 |
| D-12 | 피처 게이팅 | `LayoutEditorFeatures.findReplace?: boolean` 신규 — `NEWSPAPER_PROFILE=false`, `DTP_PROFILE=true`, `DEFAULT_FEATURES=true` | `features.ts:5-38` 3 프로파일 전부 갱신 + `features.test.ts` 기대 객체 갱신 필수(정확 객체 비교 단언) |
| D-13 | 네비게이션 | Preflight 이동 경로 재사용: `ensureSpreadMounted` → `focusPage`/`revealPage` → `selectLayoutExclusive`. **텍스트 편집 모드 강제 진입 안 함** | `layout-editor.tsx:1263-1287`(`handlePreflightSelectIssue`), `use-page-focus.ts:257-283`(`revealPage`). 매치 시각화는 하이라이트 오버레이가 담당하므로 편집 모드 진입이 불필요 |
| D-14 | 단축키 | `Ctrl/Cmd+F` — 기존 등록 없음(전수 확인), **`preventDefault`로 브라우저 네이티브 찾기 차단 필수** | `use-editor-keyboard.ts` 전체 브랜치 검토 완료(§3.5). input 가드 **이전**에 배치(다이얼로그 입력 중에도 동작) |
| D-15 | **치환 후 진행 — 오프셋 시프트 대응** (사용자 요구 2026-12-06) | `replaceCurrent` 커밋 직후 **전체 재검색**으로 기존 매치 오프셋을 전부 폐기 — 4→2글자 등 길이 변동은 새 오프셋으로만 해결. 새 활성 매치 = **방금 삽입된 치환 텍스트 끝(치환 후 오프셋 `match.start + replacement.length`) 이후의 첫 매치**, 없으면 리스트 처음으로 랩, 매치 0건이면 `no-result`. 앵커는 질의/옵션 변경·수동 이동 시 클리어 | 치환어가 질의를 포함해도("aa"→"aaa") 방금 만든 텍스트 내부를 재활성화하지 않아 **무한 치환이 구조적으로 불가능**(InDesign 동일: 치환 후 교체 범위 다음부터 진행). 모두 바꾸기는 재스캔 없는 역방향 합성(D-9)이라 같은 함정에 원천적으로 노출되지 않음 |

### 2.3 데이터 흐름 (요약)

```
[검색]  Dialog 입력 ─▶ use-find-replace (250ms debounce)
          └▶ collectDocumentTextMatches(documentEngine, options)      [layout-element, 순수]
               ├─ 페이지 순서 × collectVisibleTextFrameEngines 순서 (결정적)
               ├─ 스레드: 체인 1회 검색 → coverage 귀속 / 단일 프레임: 직접 검색
               └─ 변수·hidden·미오버라이드 projected·locked(자신/조상) 제외
        ─▶ matches[] ─▶ buildTextHighlightItems(documentEngine, matches, {activeIndex})
        ─▶ 마운트된 각 페이지: pageEl.setTextHighlights(items)          [휘발성 SVG]

[치환]  replaceTextInRange(engine.textContent, paragraphs, …)          [layout-element, 순수]
        ─▶ ensureMounted(커밋 앵커 프레임 페이지) → (blur if focused)
           textFrame.content=신content + (문단 변경 시) paragraphs 반영(:1160)
           + manager.notifyTextChange(textFrame)                       [기존 커밋 경로 재사용]
        ─▶ beginMutationBatch … endMutationBatch
        ─▶ syncPageDataFromElement() + pushSnapshot(data, {actor:'find-replace'})  [undo 1스텝]
        ─▶ 전체 재검색(스테일 오프셋 전부 폐기) → 진행 앵커(D-15)로 활성 매치 갱신
        ─▶ 하이라이트 재적용(새 매치·새 rect)
```

---

## 3. 현재 코드 분석 결과 — 재사용 매핑

> 행 번호는 2026-12-06 기준 참고용이며 **1차 계약은 심볼명**이다. 각 과제 착수 시 반드시 해당 파일을 직접 읽고
> 시그니처를 확정한 뒤 구현한다. 아래 사실 중 하나라로 구현이 어긋나면 구현을 멈추고 계획을 정정 보고한다.

### 3.1 텍스트 데이터 모델 (layout-element)

| 사실 | 위치 | 본 기능에서의 의미 |
|---|---|---|
| `TextFrameData.content: string \| (string \| TextInlineData)[]`, `paragraphs: ParagraphBlockStyle[]?` | `types/layout/text-frame.type.ts:110,116` | 검색·치환의 입력. `paragraphs[]`는 `\n` 블록 **인덱스** 배열(범위 목록 아님) |
| `TextInlineData = { content, characterStyleName?, textInlineStyle?, variable? }` — **시작/끝 오프셋 필드 없음**(런 경계는 배열 항목 길이로 암묵적) | `types/layout/text/text-inline.type.ts:21-36` | "오프셋 시프트"라는 별도 로직은 존재하지 않음 — 변이는 항목 splice가 소유 |
| `StoryData = { id?, content, paragraphs?, textFrameIds? }`, 문서 수준 `DocumentData.stories` | `types/layout/thread.type.ts:31-47`, `types/layout/document.type.ts:84` | 스레드 검색의 단일 소스 |
| 스레드 프레임은 **전 스토리 textContent**를 소유, `contentFrom` 커서 체인으로 분할(프레임별 슬라이스 저장 없음) | `engine/thread-engine.ts:419-454` | 검색은 체인당 1회, 매치는 커버리지로 귀속 |
| 변수 런: 저장 플레이스홀더 `#`/`##`/`§`, 레이아웃 시 표시값으로 치환, `extractData` 직렬화 시 재정규화 | `engine/master-resolver.ts:174-220`, `engine/text-frame-engine.ts:7617-7634` | D-1/D-2/D-3의 근거 |
| 표 셀 내용 = `TableCellData.children: FrameData[]`(중첩 프레임, id 참조 아님) | `types/layout/table.type.ts:209` | 순회가 프레임 트리 재귀로 셀 텍스트까지 도달 가능 |
| 프레임 중첩: `FrameData.children?: FrameData[] \| TextFrameData \| TextData \| ImageData \| TableData` | `types/layout/frame.type.ts:482-483` | 동일 |

### 3.2 검색·치환 프리미티브 (run-map — `src/edit/run-map.ts`, **순수·Node-safe**)

| 함수 | 행 | 용도 |
|---|---|---|
| `inlineToPlain(content): { text, runMap }` | :66 | 검색용 plain 텍스트 + 런맵(변수 범위 판정) |
| `runMapFromContent(content): RunMap` | :89 | RunEntry `{start,end,style,characterStyleName,variable}` |
| `insertTextIntoInline(content, at, text, insertStyle?)` | :582 | 치환 삽입 절반 — 런 분할·병합·`variable`/스타일 보존(`spliceTextIntoRuns`:640, `sliceItem`:752) |
| `deleteTextFromInline(content, start, deleteCount)` | :612 | 치환 삭제 절반 |
| `spliceParagraphBlocks(paragraphs, plainBefore, at, deleteCount, insertText?, options?)` | :1074 | 문단 블록 메타데이터 동기(삽입 시 복제, `\n` 삭제 시 병합, `nextStyleName` 처리) |
| `normalizeInlineContent(content)` | :905 | 문자열 content 정규화 |

**기존 공개 범위 치환 API는 존재하지 않는다.** `_replaceSelection`(`text-edit-controller.ts:2196`, private)와
agent `text.replace`(전체 content 교체, `editor-commands.ts:1744-1753`)만 존재 — 본 계획이 **범위 치환 순수
프리미티브를 신규로 만드는 이유**다. 구성 순서는 반드시 **삭제 → 삽입**(오프셋 안전)을 지킨다.
`engine/layout-document.ts:153`의 `applyTextReplacements`는 **placeholder 문자열 맵 치환 유틸일 뿐 검색
엔진이 아니므로 절대 재사용/혼동 금지.**

### 3.3 커밋·undo·이벤트 경로

| 사실 | 위치 |
|---|---|
| 요소 공개 setter: `set content`(:991), `set paragraphs`(:1160), `syncParagraphsFromModel(value)`(:1170) — `LayoutTextFrameElement` | `components/layout/text-frame.element.ts` |
| `content` setter는 스레드 체인 재배치를 자동 예약(`requestThreadRelayout`) | `text-frame.element.ts:1007-1025`, `page.element.ts:1273` |
| `EditManager.notifyTextChange(textFrame)` — 대기 렌더 flush 후 `textChange` 발행(외부/프로그램 경로 표준) | `edit/edit-manager.ts:1034-1064` |
| 스토리 writeback은 `relayoutThreads`의 `_writebackThreadStory`가 소유(타이핑과 동일 경로) | `engine/document-engine.ts:1258,1475` |
| Undo는 **호스트 소유** 전체 문서 스냅샷: `pushSnapshot`(:332)/`undo`(:390) | `packages/layout-editor/src/hooks/use-editor-history.ts` |
| 1-undo 배치: `beginMutationBatch`/`endMutationBatch`/`isMutationBatching` — `applyLayoutOps`가 사용하는 패턴(:1739→:2515→:2525) | `packages/layout-editor/src/components/util/mutation-batch.ts:20,30,40`, `lib/editor-commands.ts` |
| `textChange`는 2000ms 디바운스로 1스냅샷 병합 — 배치 중 억제됨 | `layout-editor.tsx:545,2511` |

### 3.4 순회·지오메트리 (하이라이트의 토대)

| 자산 | 위치 | 용도 |
|---|---|---|
| `getSelectionRects(start, end): MmRect[]` — **plain 오프셋 → 지면 절대 mm 사각형(라인 조각별 복수)**, 빈 범위/미배치 빈 배열 | `engine/text-frame-engine.ts:6175` | 매치 하이라이트 rect의 **단일 소스** (신규 계산 금지) |
| `MmRect = {left,right,top,bottom,width,height}` | `engine/types.ts:85-92` | 하이라이트 아이템 좌표 타입 |
| `threadtextFrameCoverageFromEngine(pe): {start,end} \| null` | `edit/edit-manager-introspect.ts:47` | 스토리 오프셋 → 프레임 가시 범위 클립(스레드 선택 오버레이 `thread-selection.ts:203-213`가 이미 `getSelectionRects`와 함께 이 공식을 소비) |
| `getCharRect(sourceOffset)` / `buildTextCharRects`(레이어-에이전트 헬퍼, `localPlain = engine.plainText.slice(engine.contentFrom)`) | `text-frame-engine.ts:5115`, `packages/layout-editor/src/lib/layout-agent-executor.ts:658-698` | contentFrom 상대 변환의 기존 선례 |
| `DocumentEngine.pageEngines`(문서 페이지 순), `PageEngine.collectVisibleTextFrameEngines()`(hidden 제외·중첩·표 셀·projected 포함 순회) | `engine/document-engine.ts:291`, `engine/page-engine.ts:655` | 결정적 문서 순회 |
| `findEngineById(id)` | `document-engine.ts:1013`, `page-engine.ts:619` | frameId → 엔진 해석 |
| 마스터 투영 판정 | `frame-engine.ts:449`(`isMasterProjected`), `edit/master-projected-hierarchy.ts:86`(`isProjectedOverrideAllowed`) | D-5 제외 필터 |
| 스마트 가이드 SVG 오버레이 패턴: `setSmartGuides` + `_ensureOverlaySvgLayer(kind: 'user'\|'smart')` — shadow 내 viewBox(mm) 레이어, 줌/스크롤 무관 | `components/layout/page.element.ts:2154,2216` | 하이라이트 오버레이가 확장할 패턴 |
| 회전 rect 변환 선례: preflight `extractFrameCharacterBoxes`(absTransformS, rotation 45° 테스트 존재) | `packages/layout-editor/src/lib/preflight/preflight-context.ts:406-427`, `rules/text-rules.test.ts:214` | 코너 변환 공식의 참조(단, preflight 리팩터링은 본 계획 범위 밖 — 신규 유틸로 1회만 구현) |
| `TextFrameEngineData.absTransform` — 부모 승격 변환(회전 컨텍스트) | `engine/text-frame-engine.ts`(데이터 필드, `_dataInputEquivalent`의 `transformShallowEqual` 비교 항목에서 확인) | 하이라이트 아이템이 회전 컨텍스트를 전달하는 소스. 공개 getter가 없으면 **신규 `get absTransform()` 1개 추가 허용**(W-3) |

### 3.5 UI 패턴 (layout-editor)

| 패턴 | 위치 | 본 기능 적용 |
|---|---|---|
| 다이얼로그: 전달 상태형(`open`/`onOpenChange` + 스냅샷 props) | `components/dialog/frame-style-dialog.tsx`, `column-setting-dialog.tsx`; 상태: `hooks/use-editor-context-menu.ts:674-692`, 렌더: `layout-editor.tsx:4332-4363` | FindReplaceDialog는 `LayoutEditor` 내 `useState` 소유(단축키·리본·키보드 훅이 열어야 하므로) — `NamedStyleDialog` 상태 패턴(`layout-editor.tsx:717-723,1699-1717`) 참조 |
| 자립형 다이얼로그(버튼+Dialog, 로컬 useState) | `components/dialog/shortcut-help-dialog.tsx:56-145`, 마운트: `toolbar/editor-mode-toolbar.tsx:453` | UI 구조·스타일(@publix/ui `Dialog`) 참조 |
| 단축키 등록: `UseEditorKeyboardOptions`(:8-49) + `handleKeyDown` 브랜치 + deps(:365-383) | `hooks/use-editor-keyboard.ts` | `onOpenFindReplace` 옵션 추가. 전체 목록 확인 완료 — **Ctrl/Cmd+F 충돌 없음**, undo/redo는 `layout-editor.tsx:2266-2293` 별도 window capture |
| 프리플라이트 프레임 이동(네비게이션 선행 기술) | `components/pane/preflight-pane.tsx:246-259` → `layout-editor.tsx:1263-1287`(`handlePreflightSelectIssue`, `selectPreflightIssueTarget`:437-454) → `ensureSpreadMounted`(:1208)/`focusPage`/`revealPage`(`use-page-focus.ts:216-283`) → `selectLayoutExclusive`(`edit-manager.ts:4363`) + `scrollIntoView` | `navigateToMatch`가 그대로 재사용 |
| 피처 플래그: `features.ts:5-38`(타입·3 프로파일·`resolveFeatures`:52), 게이팅 예: `layout-editor.tsx:4386`(`resolvedFeatures.styleAndColorEditing &&`) | `components/features/features.ts`, `features.test.ts`(정확 객체 비교) | D-12 |
| 엔진 접근: `layoutPageRef`(:494, `LayoutDocumentElement` ref) → `docElement.engine`(Preflight 선례 `preflight-pane.tsx:188-193`) | `layout-editor.tsx` | 세션이 DocumentEngine을 얻는 경로 |
| 배럴 규칙: 디렉터리별 `index.ts`, 외부는 배럴 경유 | 루트 `RULES.md#barrels` | 신규 파일 전부 배럴 등록 |

### 3.6 토폴로지·테스트 관행 (검증 계획의 전제)

- **`layout-element`는 `dist/`로만 소비**된다(`package.json` exports → dist, `layout-editor`·`apps/cts/layout`·`apps/pdf-gen`
  전부). `scripts/check-dist-stamp.mjs`가 src 해시 대 `dist/.build-stamp` 불일치를 감지한다.
  → **엔진 과제(W-1~W-5) 완료 후 dist 리빌드(승인 게이트) 전까지 layout-editor 과제(W-6~W-8)는 진행 불가.**
- `layout-element` 테스트: vitest 설정 없음(Node 기본), 소스 옆 배치 `*.test.ts`, DOM 필요 시 파일 첫 줄
  `// @vitest-environment jsdom`(`edit/guides-integration.test.ts:1` 선례). 엔진 픽스처 선례:
  `engine/__tests__/master-page.test.ts`(DocumentEngine/PageEngine + FontLoaderEngineImpl, byte-identity),
  `edit/master-edit.test.ts`(run-map 순수 함수), `engine/align-distribute.test.ts`(수치 단언).
- `layout-editor` 테스트: `vitest.config.ts`(jsdom + `src/test/setup.ts`) + `@testing-library/react` + user-event.
  선례: `lib/editor-commands.test.ts`(실제 DOM 요소 + EditManager), `components/toolbar/preview-mode.test.tsx`.

---

## 4. 상세 설계

### 4.1 layout-element — 순수 검색/치환 모듈: `src/edit/find-replace.ts`

> 신규 파일. 계층 규칙: `src/edit/`는 `src/engine/`를 임포트할 수 있으나 그 역은 금지.
> `run-map.ts`와 같은 순수(DOM-free·Node-safe) 모듈이어야 하며 `packages/layout-element` 공개면으로 export.

#### 4.1.1 타입·시그니처 계약

```ts
import type { DocumentEngine } from '@/engine';
import type { ParagraphBlockStyle, TextFrameData, TextInlineData } from '@/types';

/** 텍스트 검색 조건. */
export type FindTextOptions = {
  /** 검색어. 빈 문자열이면 결과 없음. */
  query: string;
  /** 대소문자 구분 (기본 false — InDesign 기본 동일). */
  matchCase?: boolean;
  /** 전체 단어 일치 (기본 false). 단어 경계는 `src/constants/line-break.ts`의
   *  alnum 분류를 재사용해 판정한다(새 경계 정의 금지). CJK 음절은 단어 경계를
   *  구성하지 않는다 — CJK 인접 매치는 wholeWord=true에서 제외된다(InDesign 유사 동작). */
  wholeWord?: boolean;
};

/** content plain 공간(변수 해석됨, §3.1 D-1)의 매치. 반개구간 [start, end). */
export type ContentTextMatch = {
  start: number;
  end: number;
};

/** 문서 단위 매치 — 오프셋은 "소속 프레임의 model plain 공간"(스레드 프레임이면 스토리 절대 == 전 스토리 plain). */
export type DocumentTextMatch = {
  /** 귀속 페이지 id (DocumentEngine 페이지 순서 기준 정렬된 리스트의 원소). */
  pageId: string;
  /** 매치를 표시하는 textFrame 엔진 id (커버링 프레임). */
  frameId: string;
  /** 스레드 소속 시 스토리 id, 단일 프레임이면 undefined. */
  storyId?: string;
  /** 프레임 model plain 공간 오프셋 (스레드 = 스토리 절대). */
  start: number;
  end: number;
  /** 매치 원문 (컨텍스트/표시용). */
  text: string;
};

/** 검색 실행 — content 1건에 대한 매치 목록 (변수 런 교차 매치 제외). */
export const findTextMatchesInContent = (
  content: string | (string | TextInlineData)[],
  options: FindTextOptions,
): ContentTextMatch[];

/** 순수 치환: [start, end) 범위를 replacement로 교체한 content + paragraphs.
 *  구성 순서는 반드시 deleteTextFromInline → insertTextIntoInline (§3.2).
 *  삽입 스타일 미지정 → 경계 런 스타일 상속(타이핑과 동일).
 *  paragraphs는 spliceParagraphBlocks로 동기화(문단 경계를 넘는 치환 포함). */
export const replaceTextInRange = (
  content: string | (string | TextInlineData)[],
  paragraphs: readonly ParagraphBlockStyle[] | undefined,
  plainBefore: string,
  start: number,
  end: number,
  replacement: string,
): { content: string | (string | TextInlineData)[]; paragraphs: ParagraphBlockStyle[] | undefined };

/** 문서 전체 검색 (§2.3 순회·범위 정책 적용). 결과 순서:
 *  DocumentEngine.pageEngines 순서 → 페이지 내 collectVisibleTextFrameEngines 순서 → 오프셋 오름차순.
 *  스레드는 체인당 1회 검색 후 커버리지 귀속(같은 스토리 매치가 여러 페이지에 분산 배치됨). */
export const collectDocumentTextMatches = (
  documentEngine: DocumentEngine,
  options: FindTextOptions,
): DocumentTextMatch[];
```

#### 4.1.2 의미론 상세 (구현 에이전트 필수 준수)

1. **검색 공간**: `engine.textContent`(해석됨) → `inlineToPlain` → `text` + `runMap`.
   매치는 반드시 `variable !== undefined`인 RunEntry 범위와 **교차하면 제외**한다(부분 교차도 제외).
2. **전체 단어**: 경계 판정은 `text[s-1]`/`text[e]` 인접 글자가 매치 양단 글자와 같은 "단어"를 이루는지로
   판정하며, 단어 구성 판정은 `src/constants/line-break.ts`의 alnum 분류(`isWordChar`)를 재사용한다.
   새로운 경계 유틸을 만들지 않는다. 시그니처가 인접 3글자를 받는 형태이므로 래핑 판정만 추가한다.
3. **스캔**: 대소문자 무시 시 `toLowerCase` 사전 계산(haystack/needle 1회), `indexOf` 전진 스캔,
   다음 탐색 위치 = `s + needle.length`(비중체).
4. **스토리 처리**: `DocumentEngine.data.stories`(검증된 스토리)의 체인을 순회하되, 검색 대상 텍스트는
   **헤드 배치 프레임(또는 임의 체인 프레임)의 `engine.textContent`**에서 읽는다(전 프레임이 동일 참조를
   유지 — `refreshStoryReference`). 체인당 1회만 검색하고, 각 매치를
   `threadtextFrameCoverageFromEngine(frameEngine)`(프레임별 `[cov.start, cov.end)` 반개구간)와 교차해
   **커버링 프레임에 귀속**한다. 매치가 모든 커버리지 끝을 넘으면(오버셋) **마지막 체인 프레임에 귀속**.
   동일 체인 프레임이 여러 페이지에 걸쳐 있으면 매치는 각 커버링 프레임의 페이지에 배치된다.
5. **단일(비스레드) 프레임**: `contentFrom === 0`이므로 오프셋이 곧 model plain 오프셋이다.
6. **제외 필터**: (a) `FrameEngine.isMasterProjected === true`이면서 오버라이드되지 않은 프레임 —
   오버라이드 판정은 `edit/master-projected-hierarchy.ts`의 기존 계약(`isProjectedOverrideAllowed` 및
   `PageData.overriddenMasterFrameIds`)을 읽어 재사용한다. (b) `visible === false`
   (`collectVisibleTextFrameEngines`가 이미 제외 — 필터를 이중으로 걸지 말고 제외 책임을 명시한다).
   (c) `lock === true`인 프레임(자신) 또는 **조상 FrameEngine 체인에 잠긴 프레임이 있는** 경우 제외 —
   EditManager `_isFrameOrAncestorLocked`(`edit-manager.ts:3207-3267`)의 의미론을 순수 데이터 수준
   (`TextFrameEngineData.parentFrame` → 조상 체인의 `lock`)으로 동일하게 적용한다. 잠긴 프레임 내부의
   표 셀·중첩 텍스트 프레임도 조상 체인으로 제외된다.
7. **dirty 엔진 방어**: `engine.textContent` 읽기는 dirty여도 안전하지만, 직후 오버레이·치환이 `getSelectionRects`를
   읽는 시점에는 커밋이 필요하다(`extractData`는 dirty면 `DirtyPendingError` 발생 — `text-frame-engine.ts:7604`).
   세션(W-6)은 커밋 후 매치를 계산한다. `collectDocumentTextMatches` 자체은 순수 읽기만 한다.

### 4.2 layout-element — 치환 커밋(요소 경로 재사용) + 하이라이트

#### 4.2.1 치환 커밋 (신규 API 없음 — 시퀀스만 계약화)

커밋은 **layout-editor 세션(W-6)**이 수행하며, 아래 검증된 시퀀스를 그대로 따른다(선례: agent `text.replace`
`editor-commands.ts:1744-1753`, Place Gun `place-gun-controller.ts:1096-1097`):

```ts
// 0) 방어: 텍스트 프레임에 포커스가 남아 있으면 먼저 해제 (다이얼로그가 포커스를 소유하는 게 정상 흐름)
if (manager.focusedTextFrame) manager.blurTextFrame();

// 1) 순수 치환 (replaceTextInRange) — plainBefore는 치환 전 engine plainText
// 2) 요소 공개 setter로 커밋
textFrameEl.content = next.content;                    // text-frame.element.ts:991
if (paragraphsChanged) textFrameEl.paragraphs = next.paragraphs;   // :1160 (요소 공개 setter)
//    문단 반영 경로는 착수 시 원본 확인 후 단일화: 요소 `set paragraphs`(:1160)가 모델 할당까지
//    수행하면 그것 하나로 끝낸다. 수행하지 않으면 컨트롤러 표준 시퀀스(엔진 model.paragraphs 할당 →
//    syncParagraphsFromModel, text-edit-controller.ts:3893-3896)를 그대로 따른다 — 둘 중 하나만.
//    (문단 수 불변 치환은 paragraphs 미기록 — spliceParagraphBlocks 결과와 이전 값 비교로 판정)
// 3) 표준 알림 — 대기 렌더 flush + textChange 발행 (스레드 writeback/재배치 자동)
manager.notifyTextChange(textFrameEl);                 // edit-manager.ts:1034
```

> **금지**: `model`·`_rawData` 등 내부 필드 직접 조작, `applyExternalContent`(undo 복원 전용 — 이벤트 미발행),
> `textFrame.data = {...}` 전체 왕복(O(N) reconcile), 컨트롤러 private 메서드 직접 호출.

#### 4.2.2 하이라이트 지오메트리 유틸: `src/utils/mm-rect-transform.ts` (신규)

```ts
import type { MmRect } from '@/engine';

/** MmRect 4코너를 절대 변환(회전+이동)으로 페이지 공간 좌표로 변환한다.
 *  transform이 undefined(또는 항등)면 축정렬 fast-path(원본 rect 그대로).
 *  공식은 preflight extractFrameCharacterBoxes(preflight-context.ts:406-427)와
 *  thread-connector 코너 기하의 기존 변환식을 참조해 단일 소스로 구현한다. */
export const transformMmRectCorners = (
  rect: MmRect,
  transform: AbsTransform | undefined,
): [number, number][];
```

#### 4.2.3 페이지 오버레이: `LayoutPageElement.setTextHighlights` (신규, 휘발성)

```ts
// src/constants/defaults.ts (신규 상수 + 루트 RULES.md z-index 표 갱신 — W-5)
export const Z_INDEX_TEXT_HIGHLIGHT = 99985; // 사용자 가이드(99986)·스마트 가이드(99987) 아래

// page.element.ts — setSmartGuides(:2154) / _ensureOverlaySvgLayer(:2216) 패턴 확장
export type TextHighlightItem = {
  /** 하이라이트가 속한 textFrame 엔진 id (참조 식별용, 미사용 시에도 디버깅 컨텍스트로 유지). */
  frameId: string;
  /** 하이라이트 종류 — spell은 철자교정 후속을 위한 확장 슬롯(스타일만 정의). */
  kind: 'find' | 'find-active' | 'spell';
  /** getSelectionRects 출력 (지면 절대 skeleton mm, D-1 공간). */
  rects: MmRect[];
  /** 소유 회전 컨텍스트 (TextFrameEngineData.absTransform). undefined면 축정렬. */
  absTransform?: AbsTransform;
};

set textHighlights(items: readonly TextHighlightItem[] | null);  // null/빈 배열 = 레이어 제거
```

계약:

- 레이어는 페이지 shadow 내 SVG(`_ensureOverlaySvgLayer`에 신규 kind 추가), viewBox mm — 줌/스크롤 자동 흡수.
  `pointer-events: none`. `kind`별 클래스(`[data-kind]`)로 채우기 색상 구분:
  `find` = 반투명 강조(예: 허용 색상 계열에서 에디터 테마와 조화되는 노란 계열 반투명),
  `find-active` = 진한 강조(주황 계열), `spell` = **MVP에서 렌더는 find와 동일 + 클래스만 예약**
  (스퀘리글 구현은 철자교정 과제).
- rect 그리기: 항목별 `transformMmRectCorners` → `<polygon>`(회전) 또는 축정렬 `<rect>`(fast-path).
- **휘발성 불변식 (테스트로 증명)**: `textHighlights`는 `extractData`·직렬화·`DocumentData`에 어떤 필드도
  추가하지 않는다. setter 호출 전후 `element.data` 깊은 동등. 레이어가 없는 상태(기본)와 호출 후 `null` 재설정
  시 DOM 동일. 기능 미사용 경로는 **byte-identical**(신규 레이어는 최초 setter 호출 시에만 생성).
- 페이지 unmount(park) 시 레이어는 DOM과 함께 소멸 — 세션이 `mountchange` 시 재적용한다(W-7).

#### 4.2.4 하이라이트 아이템 빌더 (find-replace.ts에 포함)

```ts
/** 매치 → 하이라이트 아이템. 활성 매치는 kind 'find-active', 나머지 'find'.
 *  rect는 engine.getSelectionRects(start - engine.contentFrom, end - engine.contentFrom)으로
 *  산출(스레드 클리핑은 buildTextCharRects(layout-agent-executor.ts:679)와 동일한
 *  contentFrom 상대 변환 — thread-selection.ts:203-213의 단일 경로와 같은 의미).
 *  absTransform은 TextFrameEngine의 공개 getter(없으면 W-3에서 get absTransform() 신규 추가)에서 읽는다. */
export const buildTextHighlightItems = (
  documentEngine: DocumentEngine,
  matches: readonly DocumentTextMatch[],
  options: { activeIndex?: number },
): TextHighlightItem[];
```

### 4.3 layout-editor — 세션 로직: `src/lib/find-replace-session.ts` (신규)

비-React 오케스트레이션. `applyLayoutOps`의 deps 주입 패턴(`layout-editor.tsx:979` → `editor-commands.ts:982`)을
따른다. 공개 함수(전부 JSDoc `@param`/`@throws`/`@returns` 필수):

```ts
export type FindReplaceSessionDeps = {
  /** 문서 요소 (DocumentEngine·페이지 요소 접근). */
  docElement: LayoutDocumentElement;
  manager: EditManager;
  /** 편집 후 문서 데이터를 동기 반환하는 layout-editor 내부 함수 (layout-editor.tsx:847 syncPageDataFromElement 래핑). */
  syncPageData: () => DocumentData;
  /** 호스트 히스토리 pushSnapshot(use-editor-history). */
  pushSnapshot: (data?: DocumentData, meta?: { actor?: string; label?: string }) => void;
  /** 단일 매치 이동 후 스크롤·마운트 보장 (handlePreflightSelectIssue 계약 재사용). */
  navigateToFrame: (pageId: string, frameId: string) => void;
  /** 커밋 앵커 프레임의 마운트 보장 (usePageMountManager.ensureMounted 계약 — parked 페이지 매치 치환 대응, D-7). */
  ensureMounted: (pageId: string) => void;
};

/** 검색 실행 — collectDocumentTextMatches 래핑 + 엔진 커밋 보장. */
export const runFindText = (deps, options: FindTextOptions): DocumentTextMatch[];

/** 매치 1건 치환 (§4.2.1 시퀀스 + §4.3 배치). 커밋 후 **전체 재검색한 새 매치 목록 `nextMatches`를 반환** —
 *  활성 매치 선택은 진행 앵커 규칙(D-15: 방금 삽입된 치환 텍스트 끝 이후 첫 매치)을 훅이 적용한다.
 *  커밋 시점에 기존 매치 오프셋을 전부 폐기하므로 스테일 오프셋을 소비하는 경로가 존재하지 않는다.
 *  잠긴 프레임은 검색 단계(D-6)에서 이미 제외되므로 skip 케이스가 존재하지 않는다. */
export const replaceMatch = (deps, match: DocumentTextMatch, replacement: string): { replaced: boolean; nextMatches: DocumentTextMatch[] };

/** 모두 치환 — 콘텐츠 타깃(스레드=storyId, 단일=frameId)별 그룹화, 그룹 내 **역방향 오프셋 순
 *  순수 연쇄 합성**(D-9)으로 그룹당 content/paragraphs를 1회 산출·1회 커밋(스레드는 head 프레임 요소 —
 *  `StoryData.textFrameIds[0]`, 요소 해석은 applyLayoutOps의 target→element 경로 재사용).
 *  전체를 1 배치로 묶어 undo 1스텝. 커밋 후 재검색한 `nextMatches` 반환.
 *  잠긴 프레임은 검색 단계(D-6)에서 이미 제외. 역방향 합성은 재스캔하지 않으므로
 *  치환어가 질의를 포함해도("aa"→"aaa") 증식하지 않는다. */
export const replaceAllMatches = (deps, matches: readonly DocumentTextMatch[], replacement: string): { replacedCount: number; nextMatches: DocumentTextMatch[] };

/** 마운트된 페이지에 하이라이트 적용 (페이지별 그룹핑 후 pageEl.setTextHighlights). */
export const applyHighlights = (deps, matches: readonly DocumentTextMatch[], activeIndex: number): void;

/** 모든 마운트 페이지 하이라이트 제거. */
export const clearHighlights = (deps): void;
```

배치·undo 정확 순서(단일 치환·모두 치환 공통):

```ts
beginMutationBatch();                 // mutation-batch.ts:20 — textChange 스냅샷 억제
try {
  // … 치환 커밋들 (§4.2.1) …
} finally {
  endMutationBatch();                 // :30
}
const data = deps.syncPageData();     // flush + React 상태 갱신
deps.pushSnapshot(data, { actor: 'find-replace', label: '바꾸기' | '모두 바꾸기' });  // undo 1스텝
```

### 4.4 layout-editor — 훅·UI

#### 4.4.1 `src/hooks/use-find-replace.ts` (신규)

```ts
export type UseFindReplaceResult = {
  open: boolean;
  openFindReplace(): void;   // 열기 + 찾기 입력 autofocus (이미 열려 있으면 입력 재포커스)
  close(): void;             // 닫기 + 하이라이트 제거
  query: string; replacement: string;
  matchCase: boolean; wholeWord: boolean;
  setQuery(v: string): void; setReplacement(v: string): void;
  setMatchCase(v: boolean): void; setWholeWord(v: boolean): void;
  matches: DocumentTextMatch[];
  activeIndex: number;       // -1 = 없음
  status: '' | 'no-result' | 'replaced' | 'replaced-all';
  total: number; replacedCount: number;
  findNext(): void; findPrev(): void;   // 랩어라운드 + navigateToFrame + 하이라이트 재적용
  replaceCurrent(): void;              // 치환 → 전체 재검색 → 진행 앵커(D-15): 방금 삽입된 치환
                                       // 텍스트 끝 이후 첫 매치를 활성화(글자 수 변동·치환어-질의
                                       // 포함 케이스 안전) → 하이라이트 재적용
  replaceAll(): void;
};
```

동작 계약:

- **라이브 검색**: 질의·옵션 변경 시 250ms 디바운트로 재검색(타이핑 마다 전 문서 스캔 방지). 타이머는
  `query`/`matchCase`/`wholeWord`/`open` 의존성으로 정리(고정 sleep 금지 — 테스트는 fake timers로).
- **문서 변경 재검색**: `open` 중 `textChange`·`threadChange`·`layoutSelectionChange` 외 구조 변형 이벤트 수신 시
  500ms 디바운트 재검색 + 하이라이트 재적용. (textChange는 치환 자신이 유발하므로 자기 매치 재검색과의
  루프를 피하기 위해 치환 직후 1회는 재검색을 명시적으로 수행하고, 이벤트 유발 재검색은 동일 틱 드랍.)
- **하이라이트 재적용 트리거**: 검색 결과 변경, `findNext`/`findPrev`, 마운트 변경(`MOUNT_CHANGE_EVENT`,
  `utils/page-mount-manager.ts`의 `EventTarget` — `mountchange` detail `{mountedIds}`), 치환 후.
- **진행 앵커(D-15)**: `replaceCurrent`는 세션이 반환한 `nextMatches`에서 앵커(치환된 매치의 콘텐츠
  타깃, 끝오프셋 = `match.start + replacement.length`) 이후의 첫 매치를 활성화 — 같은 타깃 내
  `start >= 앵커끝` 우선, 없으면 그 타깃 이후의 첫 매치, 전부 없으면 리스트 처음(랩). 앵커는 질의/옵션
  변경·`findNext`/`findPrev` 수동 이동 시 클리어. **스테일 오프셋 재사용 금지** — 치환 후 항상 재검색 결과로만 진행.
- **정리**: 언마운트·close 시 `clearHighlights`.

#### 4.4.2 `src/components/dialog/find-replace-dialog.tsx` (신규)

- 제어형(`open`/`onOpenChange`) — 상태는 `LayoutEditor`의 `useState`(D-12 게이팅과 함께 `layout-editor.tsx`
  다이얼로그 렌더 영역:4332-4424 배치). 모든 상태·액션은 `useFindReplace` 결과를 props로 주입받는 순수 표현형.
- UI(@publix/ui `Dialog`, shadcn 스타일 — `ShortcutHelpDialog` 구조 참조):
  - 찾기 입력(autofocus) / 바꾸기 입력, 옵션 체크박스: `대소문자 구분`, `전체 단어만`
  - 버튼: `이전` / `다음` / `바꾸기` / `모두 바꾸기`
  - 상태 라벨: `N/M` (활성/총), `일치 항목 없음`, 모두 바꾸기 결과 `N개 바꿈`
  - 키: `Enter` = 다음, `Shift+Enter` = 이전, `Escape` = 닫기(Dialog 기본)
- 한국어 UI 문자열은 코드에 직접(기존 다이얼로그 관행).

#### 4.4.3 단축키·플래그·리본 (layout-editor.tsx + use-editor-keyboard.ts + features.ts)

- `use-editor-keyboard.ts`: `UseEditorKeyboardOptions`에 `onOpenFindReplace?: () => void` 추가,
  `handleKeyDown`에 **input 가드보다 앞에** 배치(다이얼로그 입력 중에도 동일 단축키가 입력 재포커스):
  ```ts
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();          // 브라우저 네이티브 찾기 차단 — 필수
    onOpenFindReplace?.();
    return;
  }
  ```
  deps 배열(:365-383)에 추가.
- `features.ts`: `findReplace?: boolean` 필드 + 3 상수 갱신 + `features.test.ts` 기대 객체 3곳 갱신.
- 게이팅: `resolvedFeatures.findReplace && !isViewer` — 다이얼로그 렌더 + 키보드 콜백 전달부.
  `useFindReplace` 훅은 항상 마운트하되 게이트 밖이면 `onOpenFindReplace`가 noop(키보드 브랜치는
  게이트 밖에서 콜백 미전달로 자연 비활성).
- 리본: 홈 탭 `EditRibbonGroup`(`editor-ribbon.tsx:239-249`)에 검색 버튼(아이콘 + `찾기/바꾸기` 툴팁) —
  게이트 조건부. `icons/`에 신규 아이콘 추가 규칙은 기존 아이콘 파일 패턴 참조.
- `toolbar/editor-shortcut-data.ts`에 `Ctrl/Cmd+F — 찾기/바꾸기` 항목 추가(단축키 도움말 동기화).

---

## 5. 구현 과제 (Work Units W-1 ~ W-10)

> 실행 순서·의존성: **Phase 1** = W-1→W-2→W-3 (병렬 가능: W-1/W-2 독립, W-3은 W-1 후), W-4 독립,
> W-5는 W-3/W-4 후 → **[dist 리빌드 승인 게이트]** → **Phase 2** = W-6→W-7→W-8 → **Phase 3** = W-9→W-10.
> 각 과제의 구현 에이전트는 착수 전 "전제 리딩" 전부를 읽고, JSDoc(`@param`/`@throws`/`@returns`,
> 복잡 로직 `@example`)를 작성하며, RULES.md#code-standards(arrow-first·type-first·kebab-case·배럴·
> 조건부 spread·`any` 금지)를 준수한다.

---

### W-1 — 검색 프리미티브 `findTextMatchesInContent` + 타입

- **산출물**: `packages/layout-element/src/edit/find-replace.ts` (타입 + 검색 함수),
  `packages/layout-element/src/edit/index.ts` (export 추가 — 기존 배럴 규칙에 따라 신규 심볼 명시 export),
  `packages/layout-element/src/edit/find-replace.test.ts` (검색 파트)
- **전제 리딩**: `src/edit/run-map.ts:13-120`(RunMap·`inlineToPlain`·`runMapFromContent`),
  `src/constants/line-break.ts`(`isWordChar`), `src/engine/master-resolver.ts:174-220`(변수),
  `src/types/layout/text/text-inline.type.ts`
- **지시**: §4.1.1 타입·§4.1.2 1~3 항목 그대로 구현. `findTextMatchesInContent`는 content 문자열과
  런 배열 양쪽을 받는다(문자열이면 변수 고려 없음 — 런맵 필요 시만 `runMapFromContent`).
- **금지**: 정규식 의존(GREP 아님), 런 오프셋 별도 저장(암묵 경계 모델 유지), 새 단어 경계 유틸 발명.
- **테스트** (`find-replace.test.ts`, Node 기본 환경):
  1. 단순 문자열 content: 복수 매치 오프셋·반개구간 정확성
  2. 대소문자: 기본 무시(`aBc` 질의가 `ABC` 매치), `matchCase` 켜면 매치 안 됨
  3. `wholeWord`: `"the"`가 `"there"` 매치 안 됨 / `"the end"` 매치됨 / CJK 인접 시(`한글the한글`) 제외
  4. 변수 런: `[{content:'고정'},{content:'12',variable:'pageNumber'},{content:'尾部'}]`에서
     질의 `"12"` → 매치 0건(변수 교차 제외), 질의 `"고정"` → 1건, 매치가 변수 **경계에만 접촉**(end ==
     변수 start)하는 경우는 **포함**(반개구간 교차 판정 정확성)
  5. 빈 질의 → `[]`, 질의가 content보다 길면 `[]`
- **완료 조건**: `pnpm --dir packages/layout-element vitest run src/edit/find-replace.test.ts` 통과 +
  `pnpm --dir packages/layout-element tsc --noEmit` 통과.

### W-2 — 치환 프리미티브 `replaceTextInRange`

- **산출물**: `find-replace.ts`에 추가 + `find-replace.test.ts` 치환 파트
- **전제 리딩**: `run-map.ts:582-905`(`insertTextIntoInline`/`deleteTextFromInline`/`sliceItem`/`mergeInlineItems`),
  `run-map.ts:1074-1136`(`spliceParagraphBlocks`), `text-edit-controller.ts:2196-2223`(`_replaceSelection` —
  구성 순서 선례), `engine/text-frame-engine.ts:7617-7634`(직렬화 재정규화)
- **지시**: §4.1.1 시그니처 그대로. 반드시 `deleteTextFromInline(normalizeInlineContent(content), start, end -
  start)` → `insertTextIntoInline(…, start, replacement)` 순서. `plainBefore`는 호출자가 치환 전 plain을
  전달(훅/세션이 `engine.plainText`로 보유). `paragraphs` 결과는 `spliceParagraphBlocks` 반환값 그대로
  (undefined 정규화 포함).
- **금지**: 문단 배열의 수동 인덱스 시프트, 삽입 스타일 지정(경계 상속이 계약), 변수 런 content 수정.
- **테스트**:
  1. 런 스타일 보존: `[{content:'가'},{content:'나',textInlineStyle:{fontSize:8}},…]`에서 `나` 치환 시
     새 텍스트가 fontSize 8 런에 흡수되는지(또는 동일 스타일 런 병합) — `plainToInline`으로 재투영해 단언
  2. `characterStyleName` 보존: 명명 문자 스타일 런 경계 치환 후 플래그 유지
  3. **변수 보존**: 변수 뒤 텍스트 치환 후 `variable` 플래그 유지 + `extractData` 경유 시 플레이스홀더
     재정규화(`#`) 확인 — **바이트 동일성 핵심 케이스**
  4. 문단 경계 치환: 매치가 `\n` 포함 시 블록 병합(startBlock 스타일 유지), 치환어에 `\n` 포함 시 블록
     분할(복제 스타일, `startAt` 리셋) — `getBlockRangesFromPlain`으로 기대 블록 수 단언
  5. 매치 원문과 치환어 길이가 다른 경우 앞뒤 런 오프셋 무결(후속 `inlineToPlain` 재매핑으로 검증)
- **완료 조건**: W-1과 동일.

### W-3 — 문서 매치 수집 `collectDocumentTextMatches` (+ `get absTransform` 접근자)

- **산출물**: `find-replace.ts`에 추가, `packages/layout-element/src/edit/find-replace-document.test.ts`
- **전제 리딩**: `engine/document-engine.ts:190-350,1013-1094,1255-1480`(pageEngines·findEngineById·
  relayoutThreads·writeback), `engine/page-engine.ts:460-700`(childFrameEngines·collectVisibleTextFrameEngines·
  findFrameEnginesByRole), `engine/thread-engine.ts:158-320`(StoryEngine·threadKeyOf·validate),
  `edit/edit-manager-introspect.ts:47-130`(coverage·`findStoryByTextFrameId`), `edit/master-projected-hierarchy.ts`,
  `engine/master-resolver.ts`(투영 계약), `edit/edit-manager.ts:3207-3267`(`_isFrameOrAncestorLocked` —
  조상 잠금 의미론 선례), `engine/frame-engine.ts`(lock 데이터·`TextFrameEngineData.parentFrame`→
  조상 FrameEngine 접근 경로 — 조상 잠금 순회 구현 전 원본 확인), `engine/__tests__/master-page.test.ts`(엔진 픽스처 패턴 —
  `FontLoaderEngineImpl`/`ColorRegistryEngineImpl`)
- **지시**: §4.1.2 4~7 그대로. 순회 결정성: `DocumentEngine.pageEngines` 순서 ×
  `collectVisibleTextFrameEngines` 순서 × 오프셋 오름차순. 스토리는 `engine.data.stories`에서
  `StoryEngine.threadKeyOf` 기준 체인 정리, 커버링 귀속 시 이미 처리된 체인은 재검색하지 않는다.
  TextFrameEngine에 공개 `get absTransform()` getter가 없으면 **이 과제에서 1개만 추가**한다
  (`return this._data.absTransform;` — 가산, 다른 동작 변경 금지).
- **금지**: `PageData.stories`(deprecated) 사용, 프레임별 전체 스토리 재검색(중복 매치), 마스터 원본
  (`DocumentData.masters`) 검색, hidden 프레임 재수집.
- **테스트** (`find-replace-document.test.ts`, 엔진 픽스처 — jsdom 불필요. **전 테스트가 DOM 없이 엔진만으로
  수렴** — 이는 parked(가상화 unmount) 페이지 커버리지의 증명이기도 하다: 엔진 트리는 parked 페이지를
  계속 소유하므로(`document._layoutStructure()`의 `_collectChildrenData` 계약 — AGENTS "Engine keeps parked
  pages") 수집이 마운트 상태와 무관하게 전체 문서를 커버함을 전제 테스트 구성 자체가 보장한다.
  브라우저 실주행 end-to-end는 W-6 테스트 11이 봉인):
  1. 2페이지 + 단일 프레임: 페이지 순서·오프셋 순 정렬 단언
  2. **스레드 2프레임(다른 페이지)**: 스토리 매치가 커버리지에 따라 각 페이지 프레임에 1회씩만 귀속
     (합계 = 스토리 내 매치 수, 중복 0) + `storyId` 채움
  3. 표 셀 텍스트 프레임 매치 포함(행→셀→프레임 재귀 도달)
  4. 미오버라이드 투영 프레임 제외 / 오버라이드된 프레임 포함
  5. **잠금 제외**: `lock:true` 프레임 매치 미포함, **잠긴 조상 프레임 내부의 텍스트 프레임**(중첩/표 셀)도 미포함, `visible:false` 매치 미포함
  6. 오버셋(체인 용량 초과 텍스트): 마지막 체인 프레임 귀속
- **완료 조건**: vitest 해당 파일 통과 + tsc 통과.

### W-4 — 회전 rect 유틸 `transformMmRectCorners`

- **산출물**: `packages/layout-element/src/utils/mm-rect-transform.ts`,
  `packages/layout-element/src/utils/mm-rect-transform.test.ts` (+ utils 배럴 — 기존 utils의 노출 방식
  확인 후 동일하게; 배럴 없으면 `RULES.md#barrels`에 따라 `index.ts` 신설)
- **전제 리딩**: `packages/layout-editor/src/lib/preflight/preflight-context.ts:406-427`(+ `rules/text-rules.test.ts:214`
  rotation 45 사례 — **공식 참조 원본**), `src/utils/thread-connector.ts`(코너 기하 선례),
  `src/engine/types.ts:85-121`(MmRect), `AbsTransform` 타입 정의(`frame.type.ts`/엔진 — 위치 확인)
- **지시**: 4코너 변환 + 항등 fast-path. preflight 공식과 **동일 결과**를 내는 단일 소스로 구현하되
  preflight 리팩터링은 하지 않는다(범위 밖 — 후속 과제로 기록).
- **테스트** (수치 단언): rotation 0(항등·원본 필드 보존), 90°(코너 치환), 45°(무리수 좌표 근사 —
  preflight 테스트 케이스와 동일 기대값 사용 가능), 180°.
- **완료 조건**: vitest 통과 + tsc 통과.

### W-5 — 페이지 하이라이트 오버레이 `setTextHighlights`

- **산출물**: `src/constants/defaults.ts`(Z_INDEX_TEXT_HIGHLIGHT), `src/components/layout/page.element.ts`
  (`TextHighlightItem` 타입 — 오버레이 소비용, `set textHighlights`), `src/edit/find-replace.ts`에
  `buildTextHighlightItems` 추가, `packages/layout-element/src/edit/find-highlight-overlay.test.ts`
  (첫 줄 `// @vitest-environment jsdom`), 루트 `RULES.md` z-index 표에 상수 행 추가
- **전제 리딩**: `page.element.ts:2154-2270`(`setSmartGuides`·`_ensureOverlaySvgLayer('user'|'smart')` —
  **패턴 원본, 신규 kind로 확장**), `edit/guides-integration.test.ts`(jsdom 통합 테스트 선례 — 실제
  LayoutDocumentElement/PageElement 구성), `thread-selection.ts:203-213`(커버리지 클리핑),
  `layout-agent-executor.ts:658-698`(contentFrom 상대 변환)
- **지시**: §4.2.3 계약 그대로. `buildTextHighlightItems`는 §4.2.4 그대로(활성 인덱스 → 'find-active').
  SVG 레이어는 최초 setter 호출 시 생성(lazy), `null`/빈 배열 시 제거. 색상은 코드 상수(종류별 2색 +
  spell 예약) — 하드코딩 magic 값 금지(RULES).
- **금지**: `DocumentData`·`extractData`·직렬화 경로 변경, 텍스트 렌더(canvas/dom) 간섭, 프레임 shadow
  내부 주입(페이지 레벨 SVG만), `getSelectionRects` 재구현.
- **테스트** (jsdom 통합 — 실제 요소 + 엔진):
  1. 단일 프레임 매치 하이라이트: SVG polygon/rect 존재 + **mm 좌표 속성 수치 단언**
  2. **회전 프레임**(rotation 45): 코너가 변환된 polygon (좌표 수치 단언 — W-4 결과와 합산 검증)
  3. 스레드 매치: contentFrom 상대 클리핑(프레임 A/B 각각 자기 조각만)
  4. `kind` 클래스 부여(`find`/`find-active`) + 활성 인덱스 강조
  5. **휘발성 불변식**: setter 전후 `element.data` 깊은 동등(deep equal), `null` 재설정 후 shadow 내
     하이라이트 레이어 제거, 미호출 시 레이어 부재(DOM 변화 0)
  6. 오버셋 매치: rects 빈 배열 → 항목 생성 안 함(빈 rect 스킵)
- **완료 조건**: vitest 통과 + tsc 통과. **이 과제 완료 후 §9 게이트: `pnpm --filter layout-element build`
  리빌드 승인 요청 — 승인 전까지 W-6 이후 진행 금지.**

### W-6 — 세션 로직 `lib/find-replace-session.ts`

- **산출물**: `packages/layout-editor/src/lib/find-replace-session.ts`,
  `packages/layout-editor/src/lib/find-replace-session.test.ts`
- **전제 리딩**: `lib/editor-commands.ts:960-1100,1740-1760,2500-2540`(applyLayoutOps deps·text.replace·배치),
  `lib/editor-commands.test.ts`(실제 DOM 요소 + EditManager 테스트 구성 패턴), `components/util/mutation-batch.ts`,
  `hooks/use-editor-history.ts`(pushSnapshot 메타), `layout-editor.tsx:847-944`(syncPageDataFromElement·
  flushPendingMutations), `hooks/use-page-mount-manager.ts`(`ensureMounted` — 커밋 앵커 마운트 보장),
  `packages/layout-element` dist의 신규 export(find-replace·TextHighlightItem)
- **지시**: §4.3 시그니처·배치 순서 그대로. `replaceAllMatches`는 **콘텐츠 타깃(스레드=storyId, 단일=frameId)
  별 역방향 순수 연쇄 합성**(D-9 — 같은 스토리의 커버링 프레임 매치가 한 그룹으로 합성되어 상호 오프셋
  무결). `replaceMatch`·`replaceAllMatches` 모두 **커밋 후 전체 재검색한 `nextMatches`를 반환**하고 훅의
  진행 앵커(D-15)가 다음 대상을 선택한다 — 스테일 오프셋을 소비하는 경로가 존재하지 않아야 한다.
  커밋 앵커 프레임은 `deps.ensureMounted(pageId)` 선행(D-7 — parked 페이지 대응). 잠긴 프레임은
  매치 리스트에 존재하지 않는다(D-6 — 검색 단계 제외). 하이라이트 적용은 페이지별 마운트된 요소만
  (`docElement.querySelectorAll('x-layout-page')` + 페이지 id 매칭 — use-page-focus의 해석 방식 재사용).
- **금지**: 엔진 내부 필드 조작, textChange 디바운스에 undo를 맡김(배치가 계약), 매치 재검색 없이 오프셋
  재사용(치환 후 반드시 재검색).
- **테스트** (editor-commands.test.ts 구성 패턴 — 실제 LayoutDocumentElement + EditManager + jsdom):
  1. 검색: 단일·스레드·표 셀 매치 (W-3 결과와 end-to-end 일치)
  2. 단일 치환: content·paragraphs 반영 + **pushSnapshot 1회 호출**(spy) + 스냅샷 데이터에 치환 결과
  3. 모두 치환: 같은 프레임 매치 3건 포함 → 3건 전 치환 + pushSnapshot **1회** + 후속 재검색 매치 0건
  4. 역방향 무결성: 같은 프레임 내 겹치지 않는 2매치("aa aa") 치환 후 잔여 매치 없음
  5. 잠금 제외 end-to-end: `lock:true` 프레임이 매치 리스트에 등장하지 않고 모두 바꾸기 결과 카운트에도 미포함
  6. 스레드 치환: 2번째 프레임 매치 치환 → 스토리 전체(`stories[i].content`) 반영 + 다른 프레임 재배치
     (relayoutThreads 경유) + undo 1회 시 원문 복원
  7. 포커스 방어: 강제 `focusTextFrame` 상태에서 치환 → blur 후 정상 커밋
  8. **오프셋 시프트 후속 처리(사용자 시나리오, D-15)**: 같은 프레임 매치 2건("가나다라 … 가나다라") —
     첫 매치를 2글자로 치환(4→2) → `nextMatches`의 두 번째 매치가 원문 두 번째 "가나다라"를 정확히
     가리키고 앵커 이후 첫 매치가 활성 후보가 됨 + 두 번째 치환도 정상 → 최종 content 단언
  9. **스레드 크로스 프레임 모두 치환(D-9 그룹 키 증명)**: 스토리가 프레임 A/B에 걸친 매치 2건
     (프레임별 1건) 모두 치환 → 두 매치 모두 정확히 치환(A 치환이 B 오프셋을 깨뜨리지 않음 —
     콘텐츠 1회 합성·1회 커밋) + head 프레임 커밋 경로 확인
  10. **치환어가 질의 포함(무한 치환 방지)**: query "aa" / 치환어 "aaa" / 문서 "aa aa" →
      모두 치환 결과 "aaa aaa"(증식 없음, `replacedCount=2`) + 단일 치환 후 `nextMatches`에서
      방금 만든 "aaa" **내부**의 매치를 앵커(D-15)가 건너뛰는지 단언
  11. **parked 페이지 매치 치환**: 가상화로 unmount된 페이지의 매치 단일 치환 → `ensureMounted`
      호출 후 정상 커밋 + 언파크 시 치환 결과 표시
- **완료 조건**: `pnpm --dir packages/layout-editor vitest run src/lib/find-replace-session.test.ts` 통과 +
  tsc 통과. (전제: W-5까지의 dist 리빌드 완료)

### W-7 — 훅 `use-find-replace` + LayoutEditor 배선

- **산출물**: `packages/layout-editor/src/hooks/use-find-replace.ts`, `src/hooks/index.ts`(배럴 — 기존 관행
  확인), `src/components/layout-editor.tsx` 배선(상태·렌더·이벤트 효과), `src/components/index.ts` 필요시
- **전제 리딩**: `layout-editor.tsx`(구조 전체 — 특히 460-560 refs·상태, 2470-2560 이벤트 핸들러,
  3529-3532 프로바이더, 4332-4424 다이얼로그 렌더), `hooks/use-editor-keyboard.ts`(옵션 주입부),
  `utils/page-mount-manager.ts`(MOUNT_CHANGE_EVENT — 경로 확인), `hooks/use-page-focus.ts`
- **지시**: §4.4.1 계약 그대로. debounce는 타이머 정리 철저(언마운트 leak 0). 하이라이트 재적용은
  `applyHighlights`(W-6) 호출로만. 이벤트 구독은 `manager.addEventListener`/`removeEventListener` 대칭.
- **테스트**: 독립 파일 없음 — W-8 다이얼로그 통합 테스트가 훅 경로를 커버한다(라이브 재검색·
  mountchange 재적용 시나리오 포함).
- **완료 조건**: tsc 통과 + W-8 테스트가 훅 경로 통과.

### W-8 — 다이얼로그 UI + 단축키 + 피처 플래그 + 리본

- **산출물**: `packages/layout-editor/src/components/dialog/find-replace-dialog.tsx`,
  `src/components/dialog/index.ts`(배럴), `src/components/features/features.ts` + `features.test.ts` 갱신,
  `src/hooks/use-editor-keyboard.ts`, `src/components/toolbar/editor-ribbon.tsx`(EditRibbonGroup),
  `src/components/toolbar/editor-shortcut-data.ts`, `src/components/icons/`(검색 아이콘 — 기존 아이콘 패턴),
  `src/components/dialog/find-replace-dialog.test.tsx`, `docs/FEATURES.md` 갱신은 W-9로(중복 방지)
- **전제 리딩**: `shortcut-help-dialog.tsx`·`frame-style-dialog.tsx`(UI 구조·@publix/ui Dialog),
  `features.ts` + `features.test.ts`(갱신 지점 3 상수), `use-editor-keyboard.ts:8-49,294-383`,
  `editor-ribbon.tsx:136-273`, `preview-mode.test.tsx`(React 테스트 스텁 패턴: FontLoader/ColorRegistry/
  IntersectionObserver/ResizeObserver/getBoundingClientRect/getContext)
- **지시**: §4.4.2~4.4.3 그대로. Ctrl+F는 input 가드 **이전** 배치 + `preventDefault`. 리본 버튼은
  `findReplace` 게이트 조건부. 테스트는 fake timers로 디바운트 검증(실 sleep 금지).
- **테스트** (`find-replace-dialog.test.tsx`):
  1. 렌더: 열림 시 입력 2개·옵션 2개·버튼 4개·카운트 라벨 존재
  2. 키보드: `fireEvent.keyDown(window, {key:'f', ctrlKey:true})` → 열림 + 브라우저 기본 차단
     (`preventDefault` spy), `Escape` → 닫힘 + 하이라이트 제거(`setTextHighlights(null)` 호출 확인)
  3. 라이브 검색: 질의 입력 + fake timers advance(250ms) → matches 상태 갱신(세션 스파이)
  4. `Enter`/`Shift+Enter` → 다음/이전 액션 호출(활성 인덱스 랩어라운드)
  5. 바꾸기: 바꾸기 버튼 → 세션 replaceMatch 호출 + 재검색 결과 반영
  6. 게이팅: `NEWSPAPER_PROFILE` 전달 시 버튼·단축키·다이얼로그 전부 부재
  7. `features.test.ts`: 3 프로파일 기대 객체에 `findReplace` 반영 후 통과
  8. mountchange: `dispatchEvent`(MOUNT_CHANGE_EVENT) → `applyHighlights` 재호출(스파이)
  9. 바꾸기 후 오프셋 시프트 진행: 첫 매치 치환(길이 변동) 후 카운트·활성 인덱스가 재검색 결과를
     반영하고 `다음`이 올바른 매치를 활성화(D-15 — 세션 `nextMatches`·앵커 계산 단언)
- **완료 조건**: `pnpm --dir packages/layout-editor vitest run` 전체 통과 + tsc 통과.

### W-9 — 문서 업데이트

- **산출물/지시** (완료 후 기록 — AGENTS "문서 갱신" 계약):
  1. `packages/layout-element/docs/EDITING_TEXT.md`: 신규 § — "찾기/바꾸기 프리미티브"(오프셋 공간 D-1·
     변수 제외 D-2·치환 시퀀스 §4.2.1·휘발성 하이라이트 계약 §4.2.3)
  2. `packages/layout-element/docs/API.md`: 신규 API 섹션(`find-replace.ts` export·`setTextHighlights`·
     `Z_INDEX_TEXT_HIGHLIGHT`)
  3. `packages/layout-editor/docs/FEATURES.md`: `findReplace` 플래그 (AGENTS.md D-7 요약은 현재 실제
     플래그 목록보다 부실 — 이 기회에 전체 플래그 목록으로 정정 갱신)
  4. 루트 `RULES.md` z-index 표: `Z_INDEX_TEXT_HIGHLIGHT = 99985` 행 (W-5에서 상수 추가 시 이미 수행했다면
     중복 수행 금지 — 담당을 W-5로 일원화하고 W-9는 검증만)
  5. `docs/DTP_INDESIGN_GAP_ANALYSIS.md` §4.1: 구현 완료 시 §2로 승격 요약 (완료 후에만)
- **완료 조건**: 문서 갱신 내용이 실제 export·상수와 일치(문서-코드 어긋남 0).

### W-10 — 통합 검증 게이트

- **지시** (전 과제 후, 순서 준수):
  1. `pnpm --dir packages/layout-element tsc --noEmit`
  2. `pnpm --dir packages/layout-element vitest run` (전체 — 기존 44+ 신규 파일)
  3. **[승인] `pnpm --filter layout-element build`** → `node scripts/check-dist-stamp.mjs` 스탬프 갱신 확인
  4. `pnpm --dir packages/layout-editor tsc --noEmit`
  5. `pnpm --dir packages/layout-editor vitest run`
  6. 다운스트림 컴파일: `pnpm --dir apps/cts/layout tsc --noEmit`, `pnpm --dir apps/pdf-gen tsc --noEmit`
     (엔진 타입·export 변경이 dist 경유로 전파되는지 — 스템프 갱신 후)
  7. 회귀 스크립트: `npx tsx scripts/verify-engine-node.mjs`(DOM-free 순도),
     `npx tsx scripts/verify-threading.mjs`(치환×스레드 writeback 회귀)
  8. 기존 문서·직렬화 회귀: 임의 기존 문서로 열기→검색→닫기 후 `element.data` 직렬화 byte 비교
     (하이라이트·검색이 저장 데이터에 0바이트 영향 — 핵심 승인 조건)
- **완료 조건**: 1~8 전부 통과. 실패 시 해당 과제로 회귀 반려파일 수정(다른 과제로 에러 미끄러짐 금지).

---

## 6. 테스트 계획 요약

| 파일 | 범위 | 핵심 단언 |
|---|---|---|
| `packages/layout-element/src/edit/find-replace.test.ts` | W-1/W-2 순수 함수 | 오프셋 정확성·대소문자·전체단어·**변수 매치 제외·치환 후 런/변수/문단 보존** |
| `packages/layout-element/src/edit/find-replace-document.test.ts` | W-3 엔진 수집 | 순회 결정성·**스레드 커버리지 귀속(중복 0)**·표 셀·**잠김(자신/조상)·마스터·hidden 제외**·오버셋 귀속·**parked(DOM 미마운트) 커버리지** |
| `packages/layout-element/src/utils/mm-rect-transform.test.ts` | W-4 회전 | 0/45/90/180° 코너 수치(preflight 45° 사례와 동일 기대) |
| `packages/layout-element/src/edit/find-highlight-overlay.test.ts` | W-5 오버레이(jsdom) | mm 좌표 속성·회전 polygon·kind 클래스·**휘발성(extractData 무변화·레이어 제거)** |
| `packages/layout-editor/src/lib/find-replace-session.test.ts` | W-6 커밋·undo | **pushSnapshot 1회/모두치환**·**오프셋 시프트(4→2) 후속 매치 정상 진행(D-15)**·**스레드 크로스 프레임 모두 치환(D-9)**·치환어-질의 포함 무한 증식 방지·parked 치환·**스레드 스토리 반영+undo 복원**·잠금 제외 end-to-end |
| `packages/layout-editor/src/components/dialog/find-replace-dialog.test.tsx` | W-8 UI·훅 | Ctrl+F 열림·라이브 검색(fake timers)·네비게이션·치환·**게이팅**·mountchange 재적용 |
| `packages/layout-editor/src/components/features/features.test.ts` | 갱신 | 3 프로파일 `findReplace` |

---

## 7. 검증 — Definition of Done

1. **타입체크**: layout-element·layout-editor·apps/cts/layout·apps/pdf-gen 전부 `tsc --noEmit` 통과.
2. **테스트**: 위 표 전 파일 통과 + 기존 전체 테스트 통과(신규로 인한 기존 실패 0).
3. **바이트 동일성 (핵심)**: 신규 코드 미사용 문서의 직렬화·렌더·printPostData가 한 바이트도 변하지 않음
   — 오버레이는 휘발성이며 `DocumentData`에 신규 필드가 **전혀 없음**(omit-when-* 규약 신규 적용 대상 0건).
4. **dist 게이트**: layout-element 빌드 + 스탬프 갱신 + 다운스트림 2앱 컴파일 통과.
5. **회귀 스크립트**: `verify-engine-node.mjs`, `verify-threading.mjs` 통과.
6. **문서**: W-9 전 항목 반영.

---

## 8. 리스크와 주의사항

| 리스크 | 완화 |
|---|---|
| **dist 스템프 경주**: layout-editor 과제가 엔진 소스를 dist로 보려면 리빌드 필요 — 리빌드 없이 W-6+ 진행 시 구형 dist로 테스트하게 됨 | Phase 경계를 승인 게이트로 고정(§9). Phase 2 중 엔진 소스 재변경 금지(필요 시 재리빌드+재검증) |
| **변수 오프셋 함정**: 해석 공간(표시값)과 저장 공간(플레이스홀더)의 길이가 다름 | D-1 단일 공간 계약 — 모든 오프셋은 `engine.textContent`(해석) 공간. 치환도 같은 공간 위에 compose하면 `variable` 플래그가 보존되고 직렬화가 재정규화(D-3). W-2 테스트 3이 이를 봉인 |
| **회전 프레임 하이라이트**: `getSelectionRects`는 skeleton mm(회전 미적용) | W-4 유틸 + W-5 polygon — preflight 45° 수치 기대값 재사용 |
| **parked(가상화) 페이지**: 매치의 하이라이트/네비게이션 | 엔진은 parked 페이지를 계속 소유하므로 검색은 전체 커버. 하이라이트는 마운트 페이지만 + `MOUNT_CHANGE_EVENT` 재적용. 네비게이션은 `ensureSpreadMounted`/`ensureMounted` 선행 |
| **IME·편집 충돌**: 다이얼로그 열림이 곧 텍스트 편집 모드 종료 | blur는 브라우저 포커스 이동의 자연 결과. 치환 방어 blur는 잔존 포커스만 정리(D-7). 텍스트 편집 모드 강제 진입 안 함(D-13) |
| **undo 디바운스 간섭**: 치환 textChange가 2초 디바운스 스냅샷을 유발 | `beginMutationBatch`가 `handleTextChange`를 억제(`layout-editor.tsx:2513`) + 명시적 pushSnapshot 1회(D-8). 이중 스냅샷을 테스트로 봉인(W-6-2/3) |
| **오프셋 시프트(치환 글자 수 변동)**: 4→2글자 치환 등으로 이후 하이라이트 대상의 오프셋이 무효화 — 스테일 오프셋 재사용이 결함의 원인(사용자 요구 2026-12-06) | 치환 커밋 후 **항상 전체 재검색 + 진행 앵커**(D-15) — 스테일 오프셋을 소비하는 경로 자체를 제거. 모두 바꾸기는 콘텐츠 타깃(스토리) 단위 역방향 순수 합성(D-9)으로 스레드 프레임 간 오프셋 어긋남도 원천 차단. 치환어-질의 포함("aa"→"aaa") 무한 증식은 재스캔 없는 합성 + 앵커로 방지 |
| **`applyTextReplacements` 오사용** | 이 유틸은 placeholder 맵 치환이지 검색 엔진이 아님 — 계획서 전체에서 명시적 금지(§3.2) |

---

## 9. 승인 게이트

본 계획은 다음 승인을 전제로하며, 승인 없이는 구현을 착수하지 않는다:

1. **`packages/layout-element` 변경 승인** (루트 AGENTS.md 계약): 본 계획 §4.1~§4.2의 신규 파일·가산 API
   (`find-replace.ts`, `mm-rect-transform.ts`, `setTextHighlights`, `Z_INDEX_TEXT_HIGHLIGHT`,
   `get absTransform` 접근자, 배럴 export) + 문서 갱신(W-9-1/2). **기존 동작 변경은 포함하지 않는다.**
2. **`packages/layout-element` dist 빌드 승인**: W-5 완료 후 `pnpm --filter layout-element build` 1회
   (Phase 1→2 전환 시점).
3. **`packages/layout-editor` 공개면 확장**: `LayoutEditorFeatures` 타입에 `findReplace` 필드 **추가**(가산 —
   기존 호스트 breaking 없음, `resolveFeatures` 병합으로 기본 ON).

> 사용자가 본 문서를 검토·승인하면 W-1부터 순차 착수한다. 계획과 실제 코드가 어긋나는 사실이 확인되면
> 구현을 중단하고 정정 보고 후 재승인을 받는다.
