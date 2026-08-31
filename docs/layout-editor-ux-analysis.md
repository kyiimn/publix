# LayoutEditor UX 분석 — 타 조판 프로그램 비교 및 개선 제안

> 본 문서는 paper-gen의 지면 편집기(`apps/layout-ui`) 사용성을 경쟁 조판 프로그램과 비교 분석한 내용을 담습니다.
> 평가 대상 UI는 2026년 8월 기준 코드 구조이며, 모든 근거는 실제 코드 위치(파일:라인)로 남겼습니다.
>
> **비교 대상**: Adobe InDesign, Microsoft Office(PowerPoint/Word 기준), 국내 CTS(Computer Typographic System) 계열 — 양재미디어, 서울시스템 조판 프로그램
>
> **평가 관점**: 최종 사용자(조판 편집자)의 작업 동선 기준 — 배치, 정밀 입력, 텍스트 흐름, 속성 편집, 가이드/정렬

---

## 목차

1. [현재 LayoutEditor 구조 요약](#1-현재-layouteditor-구조-요약)
2. [구조 비교표](#2-구조-비교표)
3. [현재도 경쟁력 있거나 우위인 부분](#3-현재도-경쟁력-있거나-우위인-부분)
4. [개선 제안 — P0 (신문 조판 워크플로우의 핵심 결손)](#4-개선-제안--p0-신문-조판-워크플로우의-핵심-결손)
5. [개선 제안 — P1 (체감 격차)](#5-개선-제안--p1-체감-격차)
6. [개선 제안 — P2 (사용성 마감)](#6-개선-제안--p2-사용성-마감)
7. [우선순위 요약 및 로드맵 제안](#7-우선순위-요약-및-로드맵-제안)
8. [부록 — 조판 프로그램별 사용성 특성 상세](#8-부록--조판-프로그램별-사용성-특성-상세)

---

## 1. 현재 LayoutEditor 구조 요약

### 1.1 화면 구성

```
┌──────────────────────────────────────────────────────────────┐
│ 상단 툴바 (EditorToolbar)                                    │
│ undo/redo · position 탭 · z-index · 반전 · 스냅 · 연속그리기 │
│ 안내선 · 표 편집 · 삭제 · AI 맞춤 · 5종 popover · 사이드바   │
├───┬──────────────────────────────────────────────┬───────────┤
│ 좌 │                                              │ 우측      │
│ 측 │           문서 캔버스 (layout-element)        │ 사이드바  │
│ 모 │                                              │ (기사/화상│
│ 드 │                                              │ /패턴/광고│
│ 바 │                                              │ + PlaceGun│
│    │                                        ┌─────┴─────┐     │
│    │                                        │ PlaceGun  │     │
│    │                                        │ floating  │     │
└────┴────────────────────────────────────────┴───────────┴────┘
```

### 1.2 주요 구성 요소와 코드 위치

| 구성 요소 | 구현 | 코드 위치 |
|-----------|------|-----------|
| 좌측 모드 툴바 (8버튼 수직) | 선택/레이아웃편집/텍스트편집/박스/제목/본문/이미지/표 그리기 | `apps/layout-ui/src/components/editor/editor-mode-toolbar.tsx:108` |
| 모드 단축키 | V/M/T/B/Shift+B/P/I/Shift+T, 단축키 도움말 검색 Dialog | `editor-mode-toolbar.tsx:42-58`, `shortcut-help-dialog.tsx:38` |
| 상단 툴바 | undo/redo, position(static/absolute), z-index 4종, 좌우 반전, 스냅, 연속 그리기, 안내선, 표 편집, 삭제, AI 맞춤, 사이드바 토글 | `apps/layout-ui/src/components/editor/editor-toolbar.tsx:203-902` |
| 속성 popover 5종 | 박스/단/글자/이미지/셀 스타일 — 모두 실시간 반영(확인 버튼 없음), `open` 상태를 상위 단일 state로 관리 | `editor-toolbar.tsx:24` (`ActivePopover`), `editor-toolbar.tsx:798-856` |
| 우측 콘텐츠 패널 | 기사/화상/광고/패턴 탭, 폭 리사이저(320~560px) | `apps/layout-ui/src/components/editor/pane/editor-sidebar.tsx:35-37`, `:89` |
| PlaceGun 패널 | 장전 항목 리스트, "다음" 배지, 드래그 재정렬, 일시정지/재개, 개별 삭제, 전체 비우기 | `apps/layout-ui/src/components/editor/pane/place-gun-panel.tsx:34-186` |
| PlaceGun 엔진 | text/image/element/style 4종 contentType, 주입 전/후 이벤트(`placeGunBefore`/`placeGunAfter`) | `packages/layout-element/src/types/edit/place-gun.type.ts:14-133` |
| PlaceGun 미리보기 | element 패턴 place 시 점선 미리보기 박스 + `copy` 커서 | `packages/layout-element/src/edit/place-gun-controller.ts:69-93`, `:776-938` |
| 오버플로우 처리 | 오버플로우 감지 → AI 글자수 맞춤 (auto/manual 모드) | `apps/layout-ui/src/hooks/editor/use-ai-fit-loop.ts`, `layout-editor.tsx:720` |
| 문맥 메뉴 | 삽입 직후 메뉴, 편집기 우클릭 메뉴, 콘텐츠 삽입 메뉴 | `use-insert-context-menu.ts`, `use-editor-context-menu.ts` |

### 1.3 파생 상태 처리 구조

`useEditorPopoverHandlers`(`apps/layout-ui/src/hooks/editor/use-editor-popover-handlers.ts:106-217`)는
popover에서 발생한 스타일 변경을 선택 요소에 적용하고, 적용 직후 selection 파생 상태를 재계산하여
popover UI에 되먹임하는 구조입니다. 다중 선택에서 값이 충돌하면 해당 필드는 `undefined`로 표기되어
"혼합/미정" 상태임이 UI에 드러납니다(`box-style-popover.tsx:61-64`의 `PartialBoxStyle` 문서 참조).

---

## 2. 구조 비교표

| 영역 | LayoutEditor (현재) | InDesign | MS Office | 양재/서울 CTS 계열 |
|------|--------------------|----------|-----------|---------------------|
| 모드 전환 | 좌측 수직 8버튼 + 단축키(V/M/T/B…) | 좌측 도구 팔레트 + 더블클릭/ESC 일시전환 | 리본 탭 | 좌측 도구상자 + F키/단축키 중심 |
| 속성 편집 | 상단 popover 5종, 실시간 반영 | Control 패널(문맥 적응형) + 도킹 패널 | 리본 + 미니 서식 도구 모음(선택 위 floating) | 팝업 대화상자 + 하단 속성바 |
| 콘텐츠 배치 | PlaceGun — 다중 장전·재정렬·일시정지 | Place Gun(단일 커서) + semi/autoflow | 클립보드 붙여넣기 | 기사 리스트 → 클릭/드래그 배치 |
| 텍스트 흐름 | ✗ (오버플로우 → AI 압축만) | 스레딩(out/in-port) + auto-flow | 프레임 연결(continue story) | 본문 자동 이월 — 주 기능 |
| 정밀 입력 | popover 내 UnitInput — 여백/테두리 중심, 좌표/크기 수치 없음 | X/Y/W/H 수치 필수 + 회전/기울이기 | 높이기 대화상자 | 수치 필드 + 조판 그리드 |
| 가이드 | 그리드 스냅(Magnet), placeholder 보더 | 눈금자 + 안내선 + smart guide | 정렬 안내선(실시간) | 눈금자 + 조판 그리드 + 가이드 |
| 다중 선택 정렬 | ✗ (표 균등분할만) | Align/Distribute 패널 | 정렬 버튼(정렬 탭) | 정렬 도구 |
| 자동화 | AI 글자수 맞춤, 연속 그리기, 요소/스타일 패턴 | 데이터 병합, 스타일 시트 | 서식 갤러리 | 조판식(스타일) 시스템 |

> **주석 — CTS 계열의 특성**: 양재미디어(페이지/쎈터 계열)와 서울시스템(뉴스페이퍼 계열)은
> 신문사 전산실과 함께 수십 년간 발전한 조판 프로그램입니다. 공통점은 (1) 기사 목록에서
> 배치로 이어지는 워크플로우, (2) 본문 자동 이월이 기본 스펙, (3) 키보드 단축키 온리 숙련
> 워크플로우, (4) 지면(mm) 좌표계 기준 수치 입력입니다. 웹 기반 신제품인 paper-gen이
> 차별화해야 할 지점이자, 배워야 할 지점이 이 네 가지입니다.

---

## 3. 현재도 경쟁력 있거나 우위인 부분

### 3.1 PlaceGun 다중 장전 — InDesign 기본 gun의 상위 호환

InDesign의 Place Gun은 커서에 항목 1개만 장전됩니다. 반면 현재 구현은
리스트 형태로 여러 항목을 장전(`manager.placeGunItems`), 순서 드래그 재정렬
(`reorderPlaceGunItems`), 일시정지(`setPlaceGunPaused`), 개별 삭제(`removePlaceGunItem`)까지
지원합니다(`place-gun-panel.tsx:55-89`). 신문 조판에서 기사 N건·사진 M건을
한 번에 받아 순서대로 쏘는 실제 동선과 정확히 일치합니다. 우측 패널(기사/화상/광고)에서
장전하는 흐름 자체가 CTS의 기사 배치 패러다임과 부합합니다.

### 3.2 실시간 popover + 충돌 필드 표기

속성 popover는 확인 버튼 없이 즉시 반영됩니다(`editor-toolbar.tsx:798-856`,
`box-style-popover.tsx:136`의 `onBoxStyleChange` "확인 버튼은 없다" 주석).
Office의 live preview 철학과 같은 방향이며, 대화상자를 여닫는 CTS나
모드가 필요한 InDesign(적용 후 Enter 대소문자 구분)보다 클릭 수가 적습니다.
다중 선택 충돌 필드를 `undefined`로 표기하는 것도("다른 값" 상태가 눈에 보임)
사용자가 실수를 조기 발견하게 하는 좋은 패턴입니다.

### 3.3 연속 그리기 + AI 글자수 맞춤 — 차별화 기능

- **연속 그리기**(`editor-toolbar.tsx:510-528`): 영역을 여러 개 그릴 때 매번 툴바를 다시
  누르지 않아도 됩니다. InDesign도 유사 설정이 있지만 기본이 아닙니다.
- **AI 글자수 맞춤**(`layout-editor.tsx:720`, `use-ai-fit-loop.ts`): 오버플로우 감지 시
  본문을 자동 압축합니다. 광고 지면(정해진 칸에 맞춰야 하는) 워크플로우에는
  경쟁 제품 어디에도 없는 기능이며, 스레딩이 없는 현재 구조에서 오버플로우의 유일한 처리 수단입니다.

### 3.4 그 외

- **element 패턴 place 미리보기**: 점선 박스 + `copy` 커서가 이미 구현되어 있습니다
  (`place-gun-controller.ts:776-938`).
- **z-index 4방향 제어 + 좌우 반전(지면 반전)**: 신문 도메인 특화. 반전은 확인 Dialog로
  파괴적 동작을 방어합니다(`layout-editor.tsx:239-240`).
- **검색 가능한 단축키 도움말**(`shortcut-help-dialog.tsx:38-105`): Office의 도움말 검색과 동급.
- **라디오 그룹형 모드 툴바**(`editor-mode-toolbar.tsx:20-30`): 단일 모드 강제 대신
  Ctrl 조합으로 draw 모드에서 layout-edit 일시 병행을 허용하는 resolve 로직(`resolveEditState`).
  InDesign의 일시전환 개념과 유사한 절충안.

---

## 4. 개선 제안 — P0 (신문 조판 워크플로우의 핵심 결손)

### 4.1 텍스트 스레딩 / 본문 자동 이월 부재

**현상.** 전체 코드베이스(`packages/layout-element`, `apps/layout-ui`)에서 스레딩/이월에 해당하는
구현이 없습니다. `grep thread|overflowTarget|flowTo|다음 박스|이월` 검증 결과 매치 0건(2026-08 기준).
기사 1건이 프레임 여러 개에 걸치는 것이 신문 조판의 기본 동작이며, InDesign(Shift+클릭 place =
auto-flow), MS Office(프레임 연결), 양재/서울 CTS(본문 자동 이월) 모두 이것이 주 동선입니다.

**문제.** 현재 오버플로우 처리는 AI 글자수 맞춤이 유일합니다. 이것은 "주어진 박스에 맞추도록
본문을 압축"하는 접근이라:

- 긴 정직한 기사(압축할 여지가 적은)의 뒷부분이 잘리거나 시각적으로 과도하게 압축됩니다.
- "기사 A를 1면에 걸치고 3면에 이어서" 같은 **인접 면 연계 배치**가 불가능합니다.
- CTS 사용자의 근육 기억인 "다음 단(박스)을 클릭하면 본문이 흐른다"는 워크플로우가 아예 없습니다.

**제안 안 — CTS식 자동 이월 (InDesign식 out-port보다 비용 대비 효과 큼):**

1. `ParagraphData`(또는 BoxData의 paragraph content)에 `threadId` 또는 `nextBoxId` 필드 추가.
   schema 변경이므로 `packages/layout-element` 스키마 정의 + 저장 문서 버전 대응 필요.
2. 오버플로우 감지 시(기존 AI 맞춤 루프가 이미 오버플로우를 감지함 — `use-ai-fit-loop.ts`)
   "다음 박스로 이월" 인라인 액션 표시.
3. 사용자가 이월 대상 박스를 클릭하면 잔여 본문이 해당 박스로 흐르고, 두 박스가 연결됨.
4. 기존 `placeGunAfter` 이벤트(`place-gun.type.ts:184-191`)에 overflow 상태를 얹어 확장하면
   PlaceGun 배치 → 즉시 이월 대상 지정의 자연스러운 흐름이 됩니다(기존 아키텍처 위의 확장으로
   도입비 최소).
5. 표시: 연결된 박스 간 인디케이터(InDesign 스레드 화살표의 단순화 버전 — 라인 1개).
   오버플로우 상태 뱃지(잔여 글자수) 표시.

**대안(장기)**: InDesign식 out-port/in-port 스레딩. 범용성은 높지만 UI 복잡도가 크고,
신문 도메인에서는 CTS식 이월이면 충분한 케이스가 많습니다.

### 4.2 X/Y/W/H 정밀 수치 입력 부재

**현상.** `BoxStylePopover`(`box-style-popover.tsx`)가 다루는 것은 여백(4방향), 테두리
(4방향 폭/스타일/색), 배경색/불투명도, position 전환, z-index, role, priority(`BoxStyle` 정의,
`box-style-popover.tsx:42-59`)입니다. 박스의 **좌표(X/Y)와 크기(W/H) 수치 필드는 없습니다**.

**문제.** 인쇄물은 mm 0.1 단위 정합이 요구됩니다:

- 두 지면에서 같은 위치에 같은 크기의 광고 박스를 배치해야 하는 식의 작업(CTS 사용자의
  일상)이 드래그+스냅으로는 재현 불가능합니다.
- 리사이즈 핸들 드래그는 빠르지만, "좌상단 12.5mm, 폭 45.0mm" 같은 지면 좌표계 기준값은
  입력할 방법이 없습니다. InDesign Transform, CTS 수치 필드가 이 정밀도의 근거입니다.
- 현재 위치 확인조차 불가 — 어디에 있는지 알려면 툴팁/콘솔이 없으면 모릅니다.

**제안 안:**

1. `BoxStyle`에 `x/y/width/height` 필드군 추가. position 별 의미:
   - `absolute`: mm 좌표(지면 기준) 직접 편집
   - `static`: 그리드 기준(표시만 가능하거나, 단/행 스코프의 상대값)
2. UI: BoxStylePopover 최상단에 좌표 영역 추가. 다중 선택일 때는 "정렬 기준 + 총 크기"
   표시(다중 수치 일괄 변경은 위험하므로).
3. 단위: `UnitInput` 컴포넌트가 이미 존재(`components/ui/unit-input.tsx`) — mm/unit 표기 지원.
4. 스냅과의 상호작용: 수치 입력 시 스냅 보정을 끄고 값 그대로 적용(사용자 명시 입력 우선 원칙).
5. undo 스냅샷 1회로 묶어 연속 수치 입력이 히스토리 1항목이 되도록(현재 popover change 핸들러가
   change마다 pushSnapshot — `use-editor-popover-handlers.ts:130` — 연속 입력 시 스냅샷이
   과도하게 쌓이므로 debounce 또는 commit 단위 병합 필요).

---

## 5. 개선 제안 — P1 (체감 격차)

### 5.1 PlaceGun 커서에 썸네일·잔여 개수 부재

**현상.** PlaceGun이 활성화되면 커서가 `copy`로 바뀌고(`place-gun-controller.ts:935-938`),
element 패턴은 점선 미리보기 박스가 제공됩니다. 그러나 신문 조판에서 빈도가 가장 높은
**이미지 place 시에는 커서 모양만 바뀝니다**. 기사(text)는 주입되는 텍스트 양조차 미표시.

**InDesign 대비 격차.** InDesign Place Gun은 커서 옆에 다음 항목의 썸네일과
"3개 남음" 배지를 표시합니다. 배치 전에 "내가 뭘 쏘는지"를 항상 눈으로 확인할 수 있어
mis-place(잘못된 항목 배치)가 드뭅니다.

**제안 안:**

1. `_previewEl`(`place-gun-controller.ts:49`) 생성 로직을 image/text contentType으로 확장:
   - **image**: 커서 옆 미니 썸네일(원본 비율 유지, 최대 48×48px) + 하단에 잔여 개수.
   - **text**: 커서 옆에 기사 제목 배지 + 잔여 글자수 요약.
2. `placeGunChange` 이벤트에 이미 `items`가 포함되어 있어(`place-gun.type.ts:141-146`) 커서
   오버레이 구현에 필요한 정보는 온전히 존재. 추가 이벤트 설계 불필요.
3. 성능: mousemove 리스너(`place-gun-controller.ts:69-77`)에서 썸네일 DOM 조작은
   translate만으로(스타일만 갱신) rAF 단위 throttle 유지.

### 5.2 다중 선택 정렬/분할 도구 부재

**현상.** 선택 요소 2개 이상에 대한 정렬(좌/중/우/상/중/하)·분할(가로/세로 등간격) 도구가 없습니다.
현재는 그리드 스냅에만 의존하며, 표의 열균등/행균등(`editor-toolbar.tsx:707-744`)은 표 내부에만 적용.

**문제.** 광고 여러 개를 단 하단에 맞추거나, 제목 박스 여러 개를 상단 정렬하는 작업이
빈번한 데 드래그 미세 조정으로만 가능합니다. InDesign(Align 패널)과 Office(정렬 탭)의 표준
기능이며 CTS 계열도 갖추고 있습니다.

**제안 안:**

1. 상단 툴바에 정렬 그룹 6버튼(align left/center/right/top/middle/bottom) + 배분 2버튼
  (distribute horizontally/vertically) 추가. 기준: 다중 선택 bounding box(1위 선택 기준) 또는
   지면(스냅 상태에 따라 토글).
2. 표 편집 그룹(`tableContextActive`)과 같은 조건부 노출: `selectedLayouts.length ≥ 2`일 때만 표시
   — 현재 문맥(선택 개수) 기반 조건부 노출 패턴이 이미 있으므로(`editor-toolbar.tsx:549`),
   일관된 방식으로 구현 가능.
3. z-index 클램핑 규칙(RULES.md#z-index) 준수 여부와 무관하나, 정렬 후 placeholder 보더
   재계산(`recomputeSelectionBoxStyle`) 필요 — 기존 popover 핸들러 패턴과 동일.

### 5.3 눈금자·안내선(ruler/guide) 부재

**현상.** 그리드 스냅은 "일정한 그리드"에 흡착시킬 뿐, 사용자가 임의 배치한 안내선에
흡착하는 기능은 없습니다. 눈금자도 없습니다.

**문제.** "특정 y좌표에 3개 요소 정렬" 같은 지면 단위 정렬을 가이드로 표시해두고
여러 요소를 붙이는 작업 방식이 불가능합니다. CTS 사용자는 눈금자 위에서 가이드를 잡아
단 경계를 기준으로 하는 워크플로우에 익숙합니다. 도입 시 검토 지점:

1. 눈금자 상/좌 렌더(캔버스 좌표 ↔ 화면 좌표 변환은 줌/팬 로직 참조 — `use-editor-zoom.ts`의
   `previewScale`).
2. 안내선 데이터는 문서 데이터(BoxData)와 분리 — 저장 시 `DocumentData`의 별도 필드
   (메타데이터)로. 문서 데이터 오염 방지.
3. 캔버스 드래그 생성 가이드(눈금자에서 드래그), 삭제(더블클릭 or 드래그 밖), 락 여부.

---

## 6. 개선 제안 — P2 (사용성 마감)

### 6.1 문맥 적응형 상단바 (InDesign Control 패널 방식)

**현상.** 5개 popover 트리거가 선택 여부와 무관하게 항상 표시되고(비활성화일 뿐),
상단바 전체가 undo~사이드바까지 고정 수평 배열입니다(`editor-toolbar.tsx:263-899`).

**InDesign 방식.** Control 패널은 하나뿐이며, 선택 대상(텍스트/프레임/표/이미지)에 따라
필요한 컨트롤만 노출됩니다. 이것이 InDesign이 화면 공간을 절약하면서 정밀 컨트롤을
제공하는 방법입니다.

**제안 안 (점진적 접근):**

1. **1단계** — 선택 대상에 따라 popover 트리거 그룹 노출 필터링:
   - paragraph 선택: 텍스트 스타일 + 단 설정 popover 전면
   - image 선택: 이미지 스타일 popover 전면
   - table/TD 선택: 셀 스타일 + 표 편집 그룹 전면
   - 공통(모든 선택): z-index, 삭제, position
   현재 `boxContentType`, `paragraphBoxCount`, `imageBoxCount`, `tdCount` prop이 이미
   있어(`editor-toolbar.tsx:51-82`) 조건 분기 재료가 충분합니다.
2. **2단계** — 자주 쓰는 컨트롤의 다이렉트 노출(예: 본문 선택 시 fontSize select, align
   버튼 그룹을 바로 툴바에). 라이브 프리뷰 유지 장점 극대화.
3. 주의: 사용자 근육 기억 보호 — 숨겨진 기능의 위치가 이동하면 혼란. 그룹 단위 이동으로
   제한하고, 단축키와 병행 제공(6.2).

### 6.2 Popover 키보드 접근성

**현상.** 속성 편집 popover는 마우스 클릭으로만 열립니다. 트리거 hover 툴팁에 단축키가
표시되지 않습니다(모드 툴바는 모두 단축키 표기 — `editor-mode-toolbar.tsx:50-58`).

**문제.** CTS 숙련자 워크플로우는 키보드 온리입니다(양재/서울 계열이 F키를 중심으로
설계된 이유). InDesign도 Ctrl+6(Control 패널 포커스)을 제공합니다.

**제안 안:**

1. popover별 열기 단축키 지정(예: `Ctrl+1` 박스, `Ctrl+2` 단, `Ctrl+3` 글자/문단,
   `Ctrl+4` 이미지, `Ctrl+5` 셀) — `use-editor-keyboard.ts`에 바인딩 추가 후
   `activePopover` state만 갱신하면 됨(기존 `onActivePopoverChange` 파이프라인 재사용).
2. 단축키 도움말(`editor-shortcut-data.ts`)에 항목 추가.
3. popover 내부 포커스 관리: 열릴 때 첫 입력 필드로 포커스, Tab 순환, Esc 닫기(포커스 복귀).

### 6.3 PlaceGun ↑/↓ 항목 순환

**현상.** 장전 항목 순서 변경은 드래그앤드랍뿐입니다(`place-gun-panel.tsx:67-89`).

**InDesign 패턴.** 장전 상태에서 ↑/↓ 방향키로 다음 항목을 미리보기하며 넘길 수 있어,
리스트를 다시 열지 않고 항목 간 전환이 가능합니다.

**제안 안:**

1. `placeGunPanel` 포커스(또는 마우스 hover) 상태에서 ↑/↓ 키로
   `reorderPlaceGunItems(index, index±1)` 호출. 기존 API 존재(`place-gun-panel.tsx:83`), 바인딩만 추가.
2. 장전 목록에서 항목을 hover하면 캔버스 미리보기(쏠 항목 preview 교체) — 5.1의 커서
   미리보기와 결합하면 효과 극대화.

---

## 7. 우선순위 요약 및 로드맵 제안

| 순위 | 항목 | 효과 | 도입 비용 | 비고 |
|------|------|------|-----------|------|
| P0-1 | 텍스트 스레딩/자동 이월 | ★★★★★ | 중 | 스키마 확장 + 이월 로직 + UI 인디케이터 |
| P0-2 | X/Y/W/H 수치 입력 | ★★★★★ | 중 | `UnitInput` 재사용, popover 확장 |
| P1-1 | PlaceGun 커서 썸네일/잔여 개수 | ★★★★ | 저 | `_previewEl` 확장 |
| P1-2 | 다중 선택 정렬/분할 | ★★★★ | 중 | 신규 도구 그룹 |
| P1-3 | 눈금자/안내선 | ★★★★ | 고 | 캔버스 오버레이 신규 시스템 |
| P2-1 | 문맥 적응형 상단바 | ★★ | 중 | 기존 요소 재배치 중심 |
| P2-2 | Popover 키보드 단축키 | ★★★ | 저 | 단축키 바인딩 + 툴팁 |
| P2-3 | PlaceGun ↑/↓ 순환 | ★★ | 저 | 바인딩만 추가 |

**추천 마일스톤:**

- **1차 (사용자 체감 즉시)**: P0-2 수치 입력 → P1-1 커서 썸네일 → P2-2/P2-3 단축키류.
  스키마 변경 없이 완결되는 저비용 고임대 묶음.
- **2차 (워크플로우 완성)**: P0-1 본문 이월. 스키마 변경이 선행되어야 하므로 별도 계획
  (`useEditorSelectionStyle`, `DocumentData` 버전 관리 검토).
- **3차 (심화)**: P1-2 정렬 도구, P1-3 눈금자/안내선, P2-1 문맥 적응형 UI.

> **종합 평가**: InDesign의 "정밀도 도구(스레딩/수치/가이드)" 결손과 Office 저마찰
> 패턴(문맥 적응형 UI/라이브 프리뷰 축소) 미달이 양축입니다. 반면 PlaceGun·AI 맞춤 등
> 배치 워크플로우 자체는 경쟁 제품 대비 뒤지지 않거나 앞섭니다. 신문 도메인 기준 최우선
> 과제는 **P0-1(본문 이월)과 P0-2(X/Y/W/H 수치 입력)**입니다.

---

## 8. 부록 — 조판 프로그램별 사용성 특성 상세

### 8.1 InDesign

- **철학**: 전문 DTP 범용. 정밀 수치·색상·인쇄 공정(과리핑/분판) 모두 수치로 제어.
- **모델**: Control 패널(문맥 적응형) + 자유 도킹 패널. 도구는 하나에 두 역할 일시전환
  (Text Tool에서 Alt 드래그 등), 모드 간 ESC 복귀.
- **Place Gun**: 커서에 썸네일 + 잔여 개수. 클릭=semi-flow(박스 끝까지), Shift+클릭=autoflow
  (페이지 넘어가며 스레드 생성), Alt+Shift=전체 고정 배치.
- **스레딩**: 프레임 out-port/in-port 드래그/클릭 연결. 시각화는 스레드 화살표(선택 시).
- **시사점**: 스레딩·정밀 수치·가이드가 있으나, 신문 전용 워크플로우(기사 목록→배치)가
  아니라는 한계. 이 결손을 paper-gen의 PlaceGun 다중 장전이 이미 보완하고 있음.

### 8.2 MS Office (PowerPoint/Word 기준)

- **철학**: 문서 작성자(비전문) 대상. 기능 발견성(discoverability) 최우선.
- **모델**: 리본 탭 + 미니 서식 도구 모음(텍스트 선택 시 float). 문맥 탭(그림/표 선택 시
  자동 등장)이 문맥 적응형 UI의 원형.
- **배치**: 클립보드 중심. Place gun 개념 없음.
- **시사점**: "필요할 때만 필요한 도구가 나타난다"는 패턴 — P2-1(문맥 적응형 상단바)의
  정신적 레퍼런스. 단, 조판 정밀도 도구는 부재하므로 벤치마크 대상은 UI 마감에 한정.

### 8.3 양재미디어 / 서울시스템 CTS 계열

- **철학**: 신문 조판 전용. 조직 분업(편집기획→조판→교정→수정) 워크플로우에 최적화.
- **핵심 스펙 (공통)**:
  1. 기사 목록(데스크 시스템 연동) → 클릭/드래그 배치, 배치 후 지면-기사 연동 표시.
  2. 본문 자동 이월 — 인접 면/다음 단으로 흐름. 조판의 기본 동작.
  3. 조판 그리드 + 눈금자 + 기사별 상단 정렬 기준선. mm 0.1 정밀도.
  4. 키보드 워크플로우 — F키(그리기/이동/텍스트 등 모드), 10키 입력 위주 숙련 동선.
- **paper-gen에서 유지할 것**: 기사 목록 중심 배치 패러다임(우측 패널 + PlaceGun) —
  이미 부합.
- **도입해야 할 것**: 본문 이월(P0-1), 지면 좌표 수치(P0-2), 눈금자/가이드(P1-3), 키보드
  접근(P2-2).
- **벤치마크 시 주의**: CTS 프로그램은 대형 모니터·전용 단말 전제의 밀도 높은 UI입니다.
  웹 기반 paper-gen은 동일한 밀도를 흉내 내기보다(작은 화면에서 오히려 가독성 저하),
  "빠른 작업 + 낮은 인지 부하"로 재해석하는 것이 바람직합니다.

### 8.4 요약 비교 — 무엇을 얻고 잃을 것인가

| 채택 시 이득 | 채택 시 위험 |
|-------------|-------------|
| 스레딩 → CTS 사용자 이전 장벽 해소 | InDesign식 out-port는 UI 복잡도 증가 (CTS식 이월로 최소화 권장) |
| 수치 입력 → 신문 조판 정밀도 요구 충족 | popover 과밀화 → 수치 그룹만 신설로 해소 |
| 커서 썸네일 → mis-place 방지 | 캔버스 위 DOM 오버레이 비용 → rAF throttle로 억제 |
| 문맥 적응형 바 → 인지 부하 감소 | 기존 위치 변경 혼란 → 그룹 단위 재배치 + 단축키 병행 |

---

## 참고 — 본 문서의 근거 파일 목록

| 파일 | 관련 섹션 |
|------|-----------|
| `apps/layout-ui/src/components/editor/editor-mode-toolbar.tsx` | 1.2, 3.4, 6.2 |
| `apps/layout-ui/src/components/editor/editor-toolbar.tsx` | 1.2, 3.3, 4.2, 5.2, 6.1 |
| `apps/layout-ui/src/components/editor/pane/place-gun-panel.tsx` | 3.1, 6.3 |
| `apps/layout-ui/src/components/editor/pane/editor-sidebar.tsx` | 1.2 |
| `apps/layout-ui/src/components/editor/shortcut-help-dialog.tsx` | 3.4 |
| `apps/layout-ui/src/components/editor/popover/box-style-popover.tsx` | 3.2, 4.2 |
| `apps/layout-ui/src/hooks/editor/use-editor-popover-handlers.ts` | 1.3, 4.2 |
| `apps/layout-ui/src/hooks/editor/use-ai-fit-loop.ts` | 3.3, 4.1 |
| `packages/layout-element/src/types/edit/place-gun.type.ts` | 1.2, 4.1, 5.1 |
| `packages/layout-element/src/edit/place-gun-controller.ts` | 3.4, 5.1 |
| `packages/layout-element/docs/EDITING_PLACE_GUN.md` | 배경 지식 |