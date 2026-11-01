# 지면편집기 리본 (Ribbon)

> 지면편집기(layout-editor) 상단 툴바 — MS Office 스타일 리본.
> 리본 규격의 기준선(MS Office 실측)과 현재 구현 상태를 기록한 참조 문서.

---

## 1. MS Office 리본 실측 규칙 (기준선)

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

### 1.6 행 높이 적용 (22px)

리본 전용 프리미티브를 사용하므로 Office 원본 행 높이 22px를 그대로 적용한다.

- 행 높이: `h-[22px]` (행·버튼·입력·콤보·라디오 공통)
- 컨트롤 밴드: 3행×22px + 2×간격 = **70px**
- 대형 버튼: `h-[70px]`, `min-w-[48px] max-w-[96px]`, 아이콘 `size-6`(24px)
- 라벨: `h-[15px] text-[11px]`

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

## 2. 설계 (현재 상태)

### 2.1 프리미티브 (`packages/ui/src/components/ribbon/`)

리본 셸과 컨트롤은 **`@publix/ui`의 리본 전용 프리미티브**로 분리되어 재사용 가능하다.
(`packages/ui/src/index.ts`에서 `export * from './components/ribbon'`로 노출)

**셸 (레이아웃)**

| 프리미티브         | 역할                                    |
| ----------------- | --------------------------------------- |
| `RibbonGroup`     | 그룹 — 컨트롤 밴드(70px) + 하단 라벨(15px), 우측 `border-r` 구분 |
| `RibbonStack`     | 세로 행 스택                            |
| `RibbonRow`       | 가로 1행(22px)                          |
| `RibbonGrid`      | 토글 그리드(`repeat(cols, 1fr)`)        |
| `RibbonSeparator` | 그룹 내 서브클러스터 구분선             |
| `RibbonLargeButton` | 대형 버튼(아이콘 + 라벨 + 선택적 chevron) |
| `RibbonTabList` / `RibbonTab` | 탭 스트립                      |

**컨트롤**

| 프리미티브                 | 역할                                            |
| ------------------------- | ----------------------------------------------- |
| `RibbonButton`            | 소형 아이콘 액션 버튼                            |
| `RibbonToggleButton`      | 3상태 토글(켬/끔/미지정)                        |
| `RibbonInput`             | 타이트 텍스트 입력                              |
| `RibbonNumberInput` / `RibbonUnitInput` | 숫자·단위 입력 — **±버튼 없음**(휠·화살표 증감) |
| `RibbonRadioGroup` / `RibbonRadioItem` | 세그먼트 단일선택                        |
| `RibbonComboBox`          | 현재값 라벨 표시 콤보(텍스트/아이콘 모드)       |
| `RibbonColorCombo`        | 색상 견본 콤보                                  |
| `RibbonOpacityInput`      | 투명도 입력 + 슬라이더 팝오버                    |
| `RibbonStyleToggleButton` | 밑줄/취소선/외곽선 토글 + 우클릭 색상 메뉴       |

### 2.2 탭 구조

- **4탭**: 홈 / 텍스트 / 이미지 / 표 (항상 표시)
- **탭 자동 전환 없음** — 사용자가 수동으로 전환한 탭을 유지
- 상태 표시줄 없음

### 2.3 탭별 그룹 배치

**홈** (`EditToolbarGroup` + `FrameToolbarGroup`)

| 그룹   | 배치                                                                     |
| ------ | ------------------------------------------------------------------------ |
| 편집   | 실행취소 / 다시실행 (소형 아이콘 버튼, 세로 배치)                           |
| 보기   | AI 맞춤 수동/자동 (라디오)                                                  |
| 위치   | 대형 버튼 [절대 토글(Pin)] + 스택 2행: X / Y 입력                          |
| 크기   | 스택 2행: W / H                                                           |
| 테두리 | 대형 버튼 [그리기(PenLine, 면 적용 드롭다운)] ┃ 대형 버튼 [색상(견본+드롭다운)] + 스택 [선스타일(아이콘+라벨) / 굵기] |
| 배경   | 대형 버튼 [색상(견본+드롭다운)] + 투명도                                   |
| 여백   | 2×2 그리드: [↑][→] / [↓][←] 각 셀 아이콘토글 + 입력                         |
| 조작   | 대형 버튼 [정렬(BringToFront, z순서 드롭다운)] · [좌우 반전] · [삭제]        |

**텍스트** (`TextStyleToolbarGroup`)

| 그룹       | 배치                                                          |
| ---------- | ------------------------------------------------------------- |
| 스타일     | 스타일 프리셋 콤보                                            |
| 서체       | [폰트][크기] / [굵기][기울임][밑줄][취소선][외곽선]            |
| 정렬       | 가로 4개 토글 / 세로 3개 토글                                  |
| 색상       | 글자색 견본 콤보                                              |
| 자간·행간  | [행간][자간] / [장평]                                          |
| 문단       | 들여쓰기 / 공백비율                                           |

**이미지** (`ImageStyleToolbarGroup`) — 배치(object fit 콤보) · 위치 2행(X/Y) · 크기 2행(W/H) · 오버랩 2행([윤곽][박스][없음] / 여백)

**표** (`TableToolbarGroup`)

| 그룹    | 배치                                          |
| ------- | --------------------------------------------- |
| 테두리  | [면 10개 2×5 그리드] ┃ [스타일 / 색상 / 굵기] 3행 스택 |
| 셀 서식 | 배경색 / 불투명도                             |
| 대각선  | [↘][↗][색상] / [굵기]                          |
| 구조    | 2×3 그리드: [행↑][행↓][행삭제] / [열←][열→][열삭제] |
| 셀      | 2×2 그리드: 병합 / 분할 / 열균등 / 행균등       |

### 2.4 흡수된 기능

- 구 `EditorBottomBar`(AI 맞춤, X/Y/W/H, 여백) → 리본으로 흡수.
- X/Y/W/H·여백 로직은 `FrameToolbarGroup`이 담당 (프롭: `frameDimensions`, `onFrameDimensionChange`, `onPaddingChange`).
- 구 `EditorToolbar` 삭제. `ToolbarStylePresetOption` 타입은 `toolbar/shared.ts`로 이동.

### 2.5 UI 정비 (2차)

- **대형 버튼 + 드롭다운**: 정렬(z순서)·그리기(테두리 면)·색상(테두리/배경)을 대형 버튼으로 만들고
  클릭 시 하위 드롭다운으로 항목 표시. 하위메뉴가 있는 대형 버튼은 라벨 아래 chevron(▾) 표시.
- **현대 Office 토글 스타일**: 기본 무배경·무테두리, hover 배경만, 켬=배경+테두리.
  토글 색상은 `color-mix(in_oklab, var(--muted), black 15%)`.
- **색상 "없음"**: 견본 대신 X 표시.
- **disabled 상태**: `bg-muted/40` + `text-muted-foreground` + opacity로 뚜렷이 구분.
- **아이콘 크기**: 대형 버튼 아이콘 `size-6`(24px).
- **라벨 영역**: 최소 2줄(`min-h-[26px]`) — 대형 버튼 높이 일관화.
- **입력 라벨**: 우측 정렬 + 입력과 간격(`mr-0.5`).

---

## 3. 파일 맵

### 신규 (`packages/ui/src/components/ribbon/`)

`ribbon-group.tsx`, `ribbon-tabs.tsx`, `ribbon-button.tsx`, `ribbon-input.tsx`,
`ribbon-number-input.tsx`, `ribbon-radio-group.tsx`, `ribbon-combobox.tsx`,
`ribbon-opacity-input.tsx`, `ribbon-style-toggle-button.tsx`, `index.ts`

### 앱 (`apps/layout-ui/src/components/editor/`)

| 파일                              | 역할                                                        |
| --------------------------------- | ----------------------------------------------------------- |
| `editor-ribbon.tsx`               | 리본 본체: 4탭 바, 옵션 fetch(색상/글꼴/프리셋), 브러시 상태  |
| `layout-editor.tsx`              | `EditorRibbon` 렌더 + 프롭 전달                             |
| `toolbar/frame-toolbar-group.tsx` | 프레임 그룹 7종(위치/크기/테두리/배경/여백/조작) + 편집·보기   |
| `toolbar/text-style-toolbar-group.tsx` | 텍스트 그룹 6종                                       |
| `toolbar/image-style-toolbar-group.tsx` | 이미지 그룹 4종                                       |
| `toolbar/table-toolbar-group.tsx` | 표 그룹 5종                                                 |
| `toolbar/edit-toolbar-group.tsx`  | 실행취소/다시실행                                            |
| `toolbar/shared.ts`               | 툴바 공유 타입(`ToolbarColorOption` 등)                      |

### 프롭 흐름

```
layout-editor.tsx
  └─ EditorRibbon (선택 스타일·핸들러 + aiFitMode + frameDimensions
      │              + onFrameDimensionChange + onPaddingChange)
      ├─ 홈: EditToolbarGroup + RibbonRadioGroup(AI) + FrameToolbarGroup
      ├─ 텍스트: TextStyleToolbarGroup
      ├─ 이미지: ImageStyleToolbarGroup
      └─ 표: TableToolbarGroup
```

브러시 상태(프레임 테두리 굵기, 표 테두리 스타일/색/굵기, 대각선 굵기)는 `EditorRibbon`이 소유 —
조건부 그룹 언마운트에도 유지되도록 상위에서 관리한다.

---

## 4. 남은 작업 / 알려진 제약

### 남은 작업

- **실제 화면 확인**: `pnpm dev`(API 백엔드 필요)로 리본 렌더링·행 배치·대형 버튼 드롭다운·disabled 상태 확인 필요.
- **리본 접기**: 탭 더블클릭 / Ctrl+F1로 탭만 남기기(Office 표준).
- **그룹 폭 변형(variant)**: 컨테이너 폭 축소 시 그룹 단위 변형(Large→Medium→Small→Collapsed) 대응.
- **표 테두리 면의 대형 버튼/드롭다운화**: 프레임의 "그리기"처럼 통일 검토.

### 알려진 제약

- 리본 규격(22px)은 리본 전용 프리미티브에만 적용. 기존 `@publix/ui`의 `UnitInput`/`IconCombo` 등은
  팝오버 다이얼로그(`popover/*.tsx`)·`text-style-panel` 등에서 계속 28px 규격으로 사용(의도적).
- `EditorModeToolbar`(좌측 세로 모드 레일)와 우측 사이드바(기사/화상/패턴/광고 라이브러리)는 리본과 별개.
- `tableContextActive` prop은 탭 자동 전환 해제로 리본 내 미사용이 되었으나 layout-editor에서 전달되는
  유효한 prop으로 유지.
