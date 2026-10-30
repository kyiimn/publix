# 지면편집기 리본 (Ribbon) — 조사·설계·구현 문서

> 지면편집기(layout-editor)의 상단 툴바를 MS Office 스타일 리본으로 전환한 작업의
> 조사 내역·설계 근거·구현 상태를 기록한 문서. 다른 세션에서 이 작업을 이어받을 때
> 이 문서만 읽으면 전체 맥락을 파악할 수 있도록 작성했다.

---

## 0. 작업 경위 (컨텍스트)

1. 우측 "속성 패널"(InDesign 스타일)을 시도 → UX 부적합 판단으로 **완전 제거** (커밋 `8d9d8c2`)
2. 툴바(상단 EditorToolbar + 하단 EditorBottomBar)를 유일한 속성 편집 방식으로 복원
3. "툴바를 모두 리본으로" 요청 → 5탭 리본 셸 1차 구현(단일 흐름 flex-wrap)
4. "토글은 두 줄 스택, 큰 기능은 대형 아이콘 버튼, 입력 필드도 두 줄" 요청 →
   MS Office 공식 규칙 조사 → **멀티행 그리드 배치로 전면 재구성** (현재 상태)

속성 패널 관련 코드/문서는 모두 삭제 완료. `VITE_EDITOR_PROPERTY_TYPE` env도 제거됨.

---

## 1. 조사 결과: MS Office 리본 실측 규칙

### 1.1 세로 구조 (96dpi 기준)

| 항목                        | px        | 근거                                        |
| --------------------------- | --------- | ------------------------------------------- |
| 탭 스트립                    | **24**    | Word 2007 실측; WPF `RibbonTabHeader.MinHeight=22`+1 |
| 그룹 컨트롤 밴드 (3행)          | **78**    | 3×22px 행 + 2×6px 간격                       |
| 그룹명 밴드                   | **15**    | Actipro `GroupLabelHeight=15`; WPF label `MaxHeight=16` |
| 그룹 합계                     | **94–95** | Actipro `GroupHeight=95`; WPF `RibbonHeight=91`      |
| 리본 전체 (탭+그룹)             | **118**   | 24 + 94                                     |
| 리본 접힘 (탭만)               | 24        | 탭 더블클릭 / Ctrl+F1                        |

### 1.2 그리드 모델 — 리본의 핵심

- 그룹은 **3행 그리드**다. 행 높이 22px, 행간 6px.
- **기본 흐름은 세로**: 소형 컨트롤 3개를 한 컬럼에 쌓고 다음 컬럼으로 (MS-CUSTOMUI `box` 기본값).
- **가로 1줄은 명시적 그룹핑**(`buttonGroup` / `box boxStyle="horizontal"`)일 때만.
- **대형 컨트롤은 3행 전체 차지**(row-span 3). Clipboard 패턴 = [붙여넣기 대형] + [오리기/복사/서식복사 3개 세로 스택].
- 많은 실제 그룹은 **2행만 사용하고 3행째는 비운다** (Word 폰트/단락 그룹 모두 2행). 그룹 높이는 균일(94px).

### 1.3 컨트롤 크기

| 컨트롤            | 크기 (96dpi)                             | 비고                                        |
| ---------------- | --------------------------------------- | ------------------------------------------ |
| 대형 버튼          | **72 높이** × 44–68 폭, 아이콘 **32×32**  | 라벨 아래 1–2줄(13px 행높이), 그룹당 1–5개    |
| 소형 버튼          | **22 높이**, 아이콘 **16×16**             | 밀집 클러스터(B/I/U, 정렬). 인접 0 간격       |
| 콤보박스           | **22 높이**, 라벨 없음(**현재값이 라벨**)     | 폰트명 177px, 크기 43px, 숫자서식 144px      |
| 숫자 입력(spinner) | **22 높이**, 좌측 라벨(~40px) + **71px 칸** | Word 표 Cell Size의 `Height:`/`Width:` 패턴 |

### 1.4 Word 그룹 실측 (2007/2010)

| 폰트 그룹 (265px) | 내용                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------- |
| 행1               | 폰트명 콤보(177px) · 크기 콤보(43px) · A↑ · A↓                                            |
| 행2               | B·I·U·취소선·x₂·x²·대소문자·형광펜·글자색·서식지우기 (소형 10개)                           |
| 행3               | (비움)                                                                                  |

| 단락 그룹 (218px) | 내용                                                              |
| ---------------- | ------------------------------------------------------------------ |
| 행1               | 글머리·번호매기기·다단계 · 내어쓰기·들여쓰기 · 정렬 · ¶ (7개)        |
| 행2               | 좌·가·우·양쪽정렬(4개 버튼그룹) · 줄간격 · 음영 · 테두리 (7개)     |

### 1.5 행 패턴 결정 규칙

1. 소형 컨트롤 기본: **세로 3개씩 → 다음 컬럼**
2. 가로 1줄: 명시적 버튼그룹(정렬 4개 등)
3. **2행 그리드**: 두 가로 행 × 22px, 6px 간격. 3행째 비움 (Word 폰트/단락이 정확히 이 패턴)
4. **대형+스택**: 대형 컨트롤 좌측 row-span 3 + 3단 소형 스택 (Clipboard)
5. **입력은 한 행 높이**(22px), 행을 넘지 않음. 가로 폭은 넓어질 수 있음
6. **같은 객체에 작용하는 입력만 같은 행에** — 워드는 콤보(행1)와 토글(행2)을 섞지 않음
7. **폭 축소 시 개별 컨트롤 재배치 금지** — 그룹 단위 변형(Large→Medium→Small→Collapsed)으로만 대응
8. **사용 불가 컨트롤은 숨기지 말고 disable**

### 1.6 본 앱 적용 시 행 높이 조정 (22px → 28px)

Office 실측 행 높이는 22px이지만, 본 앱의 핵심 컨트롤이 28px로 고정되어 있어 **행 높이를 h-7(28px)로 조정**했다:

- `UnitInput` variant="compact": 내부 input에 `h-7` **하드코딩** (packages/ui/src/components/ui/unit-input.tsx:188)
- `IconCombo` 트리거: `size-7` (icon-combo.tsx:75)
- `Button` size="icon-sm": `size-7` (button.tsx:29)

따라서 **행 28px × 3 + 간격 4px = 컨트롤 밴드 92px**. 그룹 총 높이 = 92 + 라벨 15 = 107px.
22px로 줄이려면 packages/ui의 UnitInput 내부 높이부터 수정해야 한다 (건드리지 않음).

### 1.7 출처

1. Microsoft Learn — [Windows Ribbon Framework: Size Definitions / Templates](https://learn.microsoft.com/en-us/windows/win32/windowsribbon/windowsribbon-templates)
2. Microsoft Learn — [Windows UX Guide: Ribbons](https://learn.microsoft.com/en-us/windows/win32/uxguide/cmd-ribbons)
3. Microsoft Learn — [MS-CUSTOMUI: box](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-customui/fb660d68-051e-4a86-ab97-e0d93b32817e), [buttonGroup](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-customui/d9f60979-43e7-40e6-bd21-1f9693600c21)
4. Microsoft — [2007 Office System UI Design Guidelines (PDF)](https://media.jensenharris.com/office-ui-blog/licensing-the-2007-microsoft-office-user-interface/Preview-2007-Microsoft-Office-System-UI-Design-Guidelines.pdf)
5. WPF Ribbon 소스 (dotnet/wpf GitHub) — `RibbonSharedResources.xaml`(`RibbonHeight=91`, `RibbonSmallControlHeight=22`), `RibbonGroup.xaml`(구분선 75, 라벨 16), `RibbonButton.xaml`(대형 66–72, 소형 22), `RibbonTabHeader.xaml`(22)
6. Actipro WPF Ribbon — `RibbonMeasurements` (`GroupHeight=95`, `GroupLabelHeight=15`, `RibbonControlLargeHeight=72`, `RibbonControlSmallHeight=22`)
7. Jensen Harris(Office 2007 UI 리드) 블로그 — [The Biggest Loser](https://learn.microsoft.com/en-us/archive/blogs/jensenh/the-biggest-loser) (리본 높이 실측)
8. Word 2007/2010 리본 실측 스크린샷(addbalance.com) — 홈/삽입 탭, 폰트·단락 그룹 행별 컨트롤 확인

---

## 2. 설계 결정

### 2.1 프리미티브 (`apps/layout-ui/src/components/editor/ribbon-group.tsx`)

| 프리미티브            | 구현                                                               | 대응 Office 개념            |
| -------------------- | ------------------------------------------------------------------ | -------------------------- |
| `RibbonGroup`         | `border-r` 그룹 + 컨트롤 밴드 `h-[92px] items-start gap-1.5` + 라벨 `h-[15px] text-[11px]` | 그룹 (3행 밴드 + 하단 라벨) |
| `RibbonStack`        | `flex flex-col gap-1` — RibbonRow들의 세로 스택(최대 3행)              | 기본 세로 흐름              |
| `RibbonRow`          | `flex h-7 items-center gap-0.5` — 가로 1행 28px                       | `buttonGroup` 가로 나열     |
| `RibbonGrid`          | `grid gap-1` + `repeat(cols, 1fr)`, 행 우선 채움                      | 토글 그리드 (2×2, 2×3, 2×5) |
| `RibbonLargeButton`  | `h-[88px] w-[52px]` 아이콘(size-8) + 라벨 2줄(`text-[11px] leading-[13px]`) | 대형 버튼 (Paste 패턴)     |

설계 원칙:
- **한 행 = h-7(28px) 고정** (1.6 참조). `flex-wrap` 자유 흐름 폐지, 명시적 행/스택/그리드 구조.
- **토글 묶음 = 가로 행**(RibbonRow), **연관 입력 = 세로 스택**(RibbonStack) — X/Y, W/H, 행간/자간/장평.
- **콤보는 라벨 없음**(현재값 표시), **숫자 입력은 좌측 미니 라벨 + w-[72px] 칸**.
- 그룹 간 구분은 `RibbonGroup`의 `border-r`가 담당. 그룹 **내부** 서브 클러스터 사이에만 `<Separator orientation="vertical" />` 명시 (테두리 면 그리드 ┃ 스타일/색/굵기 스택).
- 행은 위부터 채운다(items-start). 1행 그룹은 위 정렬, 아래 비움.

### 2.2 탭 구조와 자동 전환

5탭: **홈 / 프레임 / 텍스트 / 이미지 / 표** (항상 표시).

자동 전환 규칙 (editor-ribbon.tsx):
- 선택 0 → N: 가장 구체적인 탭으로 (텍스트 > 이미지 > 표 > 프레임 우선순위)
- 선택 N → 0: 홈으로
- 그 외(N → N): 사용자 수동 전환 유지 (예: 텍스트 프레임 선택 중 프레임 탭에서 테두리 조정 가능)

상태 표시줄 (리본 하단): 좌측 선택 요약(`텍스트 2 · 이미지 1` 등) + 우측 문서 크기·단수.

### 2.3 탭별 그룹 배치 (최종 결정)

**홈** — 편집(실행취소/다시실행 1행) · 보기(AI 맞춤 수동/자동 1행) · **문서(대형 버튼 [문서 설정])**

**프레임** (`FrameToolbarGroup`이 7개 그룹 전부 렌더):

| 그룹   | 배치                                                                           |
| ------ | ------------------------------------------------------------------------------ |
| 위치   | 스택 3행: [정적\|절대 토글] / X + w-[72px] 입력 / Y + 입력                        |
| 크기   | 스택 2행: W / H                                                                 |
| 테두리 | [면 6개 2×3 그리드] ┃ [스타일▼ / 색상■ / 굵기] 3행 스택                            |
| 배경   | 스택 2행: 색상■ / 불투명도                                                      |
| 여백   | 2×2 그리드: [↑][→] / [↓][←] 각 셀 아이콘토글 + w-[64px] 입력 (0↔2mm 토글)          |
| 정렬   | 2×2 그리드: [맨앞][맨뒤] / [앞][뒤] (z순서)                                       |
| 조작   | 스택 2행: 좌우반전 / 삭제                                                        |

**텍스트** — Word 폰트/단락 그룹 구조 차용:

| 그룹       | 배치                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------ |
| 스타일     | 1행: 스타일 프리셋 Select (w-40)                                                          |
| 서체       | 스택 2행: [폰트 Select][크기 입력] / [굵기 Select][기울임][밑줄][취소선][외곽선] ← Word 폰트 그룹 |
| 정렬       | 스택 2행: 가로 4개 버튼그룹 / 세로 3개 버튼그룹 ← Word 단락 정렬                            |
| 색상       | 1행: 글자색 IconCombo                                                                     |
| 자간·행간  | 스택 3행: 행간 / 자간 / 장평 (아이콘 + 입력)                                                |
| 문단       | 스택 2행: 들여쓰기 / 공백비율                                                             |

**이미지** — 배치(object fit Select 1행) · 위치 2행(X/Y) · 크기 2행(W/H) · 오버랩 2행([윤곽][박스][없음] / 여백)

**표**:

| 그룹    | 배치                                                                        |
| ------- | --------------------------------------------------------------------------- |
| 테두리  | [면 10개 2×5 그리드] ┃ [스타일 / 색상 / 굵기] 3행 스택                        |
| 셀 서식 | 스택 2행: 배경색 / 불투명도                                                   |
| 대각선  | 스택 2행: [↘][↗][색상] / [굵기]                                              |
| 구조    | 2×3 그리드: [행↑][행↓][행삭제] / [열←][열→][열삭제] — 행 관련을 첫 줄로 재배치 |
| 셀      | 2×2 그리드: 병합 / 분할 / 열균등 / 행균등                                     |

### 2.4 흡수된 기능

- 구 `EditorBottomBar`(AI 맞춤, X/Y/W/H, 여백) → 리본으로 완전 흡수. 파일 삭제됨.
- X/Y/W/H·여백 로직은 `FrameToolbarGroup`으로 이동 (프롭 3개 신규: `frameDimensions`, `onFrameDimensionChange`, `onPaddingChange`).
- 구 `EditorToolbar` 삭제됨. `ToolbarStylePresetOption` 타입은 `toolbar/shared.ts`로 이동.

---

## 3. 구현 상태 (파일 맵)

### 신규 파일

| 파일                                          | 역할                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| `components/editor/ribbon-group.tsx`           | 리본 프리미티브 5종 (RibbonGroup/Stack/Row/Grid/LargeButton) — **수정 금지 기준 파일** |
| `components/editor/editor-ribbon.tsx`         | 리본 본체: 5탭 바, 탭 자동 전환, 옵션 fetch(색상/글꼴/프리셋), 브러시 상태, 상태 표시줄    |

### 수정 파일

| 파일                                            | 변경                                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| `components/editor/layout-editor.tsx`            | `EditorRibbon` 렌더(기존 EditorToolbar+EditorBottomBar 자리), 프롭 전달                    |
| `components/editor/index.ts`                     | 배럴: editor-toolbar/editor-bottom-bar → editor-ribbon/ribbon-group                       |
| `toolbar/frame-toolbar-group.tsx`                | 7개 그룹 멀티행 배치 + 신규 프롭 3개 + 좌표/여백 로직 이동 흡수                              |
| `toolbar/text-style-toolbar-group.tsx`           | 6개 그룹(스타일/서체/정렬/색상/자간·행간/문단) 멀티행 배치                                  |
| `toolbar/image-style-toolbar-group.tsx`          | 4개 그룹 멀티행 배치                                                                      |
| `toolbar/table-toolbar-group.tsx`               | 5개 그룹 멀티행 배치 + 구조 그룹 행/열 재배치                                              |
| `toolbar/shared.ts`                              | `ToolbarStylePresetOption` 타입 이동 (editor-toolbar.tsx 삭제 대응)                          |
| `toolbar/edit-toolbar-group.tsx` + hooks 3종     | 주석의 EditorToolbar → EditorRibbon 갱신, flex-wrap 정리                                   |

### 삭제 파일

- `components/editor/editor-toolbar.tsx` (구 상단 툴바)
- `components/editor/editor-bottom-bar.tsx` (구 하단 바)

### 프롭 흐름

```
layout-editor.tsx
  └─ EditorRibbon (전체 프롭: 선택 스타일·핸들러 + aiFitMode + frameDimensions
      │              + onFrameDimensionChange + onPaddingChange + onDocumentSettingOpen
      │              + pageWidth/pageHeight/columnSetting)
      ├─ 홈: EditToolbarGroup + Tabs(AI) + RibbonLargeButton(문서 설정)
      ├─ 프레임: FrameToolbarGroup (+ frameDimensions/onFrameDimensionChange/onPaddingChange 전달)
      ├─ 텍스트: TextStyleToolbarGroup
      ├─ 이미지: ImageStyleToolbarGroup
      └─ 표: TableToolbarGroup
```

브러시 상태(프레임 테두리 굵기, 표 테두리 스타일/색/굵기, 대각선 굵기)는 `EditorRibbon`이 소유 —
조건부 그룹 언마운트에도 유지되어야 하므로 상위에서 관리한다 (기존 EditorToolbar와 동일한 계약).

---

## 4. 남은 작업 / 다음 단계

### 4.1 필수 검증 (아직 안 됨)

- **실제 화면 확인**: `pnpm dev`(API 백엔드 필요)로 지면편집 화면에서
  리본 렌더링·탭 자동 전환·각 그룹 행 배치·좌표 입력을 직접 확인해야 한다.
  지금까지는 `pnpm typecheck` 통과만 확인됨.
- `OpacityInput` 높이가 h-7(28px)인지 확인 — 행(h-7) 초과 시 배경/셀 서식 그룹 행이 넘칠 수 있음.

### 4.2 개선 후보

1. **리본 접기**: 탭 더블클릭 / Ctrl+F1로 탭만 남기기(Office 표준). 상태는 `EditorMetadata`에 영속화.
2. **그룹 폭 변형(variant)**: Office 규칙 1.5-7 — 컨테이너 폭 축소 시 개별 재배치가 아니라
   그룹 단위 변형(Large→Medium→Small→Collapsed)으로 대응. 우선순위 낮음(현재 데스크톱 전용).
3. **대형 버튼 확대**: 현재 문서 설정만 대형. 후보: 조작 그룹의 [삭제](destructive 라벨),
   편집 그룹의 [실행 취소]. Office "붙여넣기"급 빈도 커맨드에만 적용 권장.
4. **정렬(z순서) 그리드 순서**: 현재 JSX 순서대로 [맨앞][맨뒤]/[앞][뒤]로 채워진다.
   [맨앞][앞]/[맨뒤][뒤]가 의미론적으로 자연스러울 수 있음(검토 후 재배치).
5. **문서 설정 중복**: 홈 탭 대형 버튼과 `EditorModeToolbar`(좌측 레일)의 문서 설정 버튼이 중복.
   어느 한쪽 제거 검토.
6. **라벨 truncation**: 그룹명이 컨트롤 폭보다 넓으면 truncate 처리 이미 있음(Office 규칙과 일치) — 확인만.

### 4.3 알려진 제약

- 행 높이를 Office 원본(22px)로 줄이려면 `packages/ui`의 `UnitInput` 내부 `h-7`부터 수정 필요.
- `EditorModeToolbar`(좌측 세로 모드 레일: 선택/레이아웃편집/텍스트편집/이미지편집 모드)은
  리본이 아니라 **좌측 레일로 유지**하기로 했다 (상호작용 모드는 원클릭 접근성 우선).
- 우측 사이드바(기사/화상/패턴/광고 라이브러리)도 리본과 별개로 유지.

---

## 5. 참조 커밋

| 커밋       | 내용                                        |
| ---------- | ------------------------------------------- |
| `8d9d8c2`  | 속성 패널 제거 — 툴바 기본값 복원 + env 제거     |
| `84e7ab6`  | 다크 테마 Photoshop Dark 팔레트 (리본 스타일의 기반 배경) |
| (이번 커밋) | 리본 셸 + 멀티행 그리드 배치 전환 + 본 문서        |