# 리본 UI (Ribbon) — 사양 문서

> **목적**: 이 문서 하나만으로 에이전트가 리본 UI를 **구성·확장**할 수 있어야 한다.
> 규격의 근거는 (1) MS Office 리본 실측 기준선, (2) `@publix/ui` 리본 프리미티브의 실제 구현이다.
> 두 근거가 충돌하면 **항상 (2) 실제 구현을 따른다** — 이 문서의 치수·클래스는 구현에서 추출한 값이다.

---

## 목차

1. [정의와 개요](#1-정의와-개요)
2. [치수 규격](#2-치수-규격)
3. [레이아웃 규칙](#3-레이아웃-규칙)
4. [색상·스타일·모양 규격](#4-색상스타일모양-규격)
5. [동작 규칙](#5-동작-규칙)
6. [컴포넌트 레퍼런스 — 셸](#6-컴포넌트-레퍼런스--셸)
7. [컴포넌트 레퍼런스 — 컨트롤](#7-컴포넌트-레퍼런스--컨트롤)
8. [리본 조립 가이드 (에이전트용)](#8-리본-조립-가이드-에이전트용)
9. [Do / Don't](#9-do--dont)
10. [파일 맵](#10-파일-맵)
11. [제약 사항과 알려진 한계](#11-제약-사항과-알려진-한계)

---

## 1. 정의와 개요

### 1.1 리본 UI란?

리본(Ribbon)은 MS Office 2007에서 도입된 **상단 커맨드 바** 패턴이다. 전통적 메뉴+툴바를
대체하며, 다음 특징을 갖는다.

- **탭(Tab)** — 기능 영역별 커맨드 페이지(홈/텍스트/이미지/표 …). 한 번에 하나의 탭만 표시한다.
- **그룹(Group)** — 탭 안에서 관련 커맨드를 묶은 단위. 하단에 그룹명 라벨이 있다.
- **3행 그리드** — 그룹 내부는 높이 22px의 최대 3행 그리드. 컨트롤을 밀집 배치해 한 화면에
  많은 커맨드를 노출한다.
- **대형/소형 컨트롤** — 주요 기능은 대형 버튼(3행 차지), 세부 조정은 소형 컨트롤(1행, 22px).

본 프로젝트의 리본은 **지면편집기(layout-editor) 상단 툴바**로, `@publix/ui`가 제공하는
리본 전용 프리미티브(`packages/ui/src/components/ribbon/`)로 조립한다.

### 1.2 용어

| 용어 | 영문/코드 | 설명 |
| --- | --- | --- |
| 탭 스트립 | tab strip | 리본 최상단 탭 버튼 바 (`RibbonTabList`) |
| 탭 | tab | 커맨드 페이지 전환 버튼 (`RibbonTab`) |
| 그룹 | group | 커맨드 묶음. 컨트롤 밴드 + 하단 그룹명 (`RibbonGroup`) |
| 컨트롤 밴드 | control band | 그룹의 70px 컨트롤 영역 (3행×22px + 행간) |
| 행 | row | 22px 높이의 가로 라인 (`RibbonRow`) |
| 서브 클러스터 | sub-cluster | 그룹 내부의 세로 스택/그리드 단위 (`RibbonStack`/`RibbonGrid`) |
| 대형 컨트롤 | large control | 3행(row-span 3)을 차지하는 버튼/콤보 (`RibbonLargeButton` 등) |
| 소형 컨트롤 | small control | 22px 규격 컨트롤 (`RibbonButton`, `RibbonUnitInput` 등) |
| 브러시 상태 | brush state | "그리기"류 대형 버튼이 참조하는 공통 설정(굵기·색·스타일) |
| 미지정 상태 | indeterminate | 다중 선택 등으로 값이 섞인 상태 (`undefined` / `null`) |

### 1.3 아키텍처 — 2계층

리본은 **프리미티브 계층**과 **앱 그룹 계층**으로 나뉜다.

```
┌─ @publix/ui (packages/ui/src/components/ribbon/) ──────────────┐
│ 프리미티브: 셸(RibbonGroup/RibbonTab/…) + 컨트롤(RibbonButton/…) │
│ 도메인 지식 없음. 규격(22px/70px/색 토큰)만 담당.              │
└──────────────────────────────────────────────────────────────┘
                            ▲ import (@publix/ui barrel)
┌─ layout-ui (apps/cts/layout/src/components/editor/) ───────────┐
│ EditorRibbon     — 탭 셸·접기·공유 옵션 fetch·브러시 상태 소유   │
│ ribbon/*-group   — 탭별 그룹 조립(프레임/텍스트/이미지/표)       │
│ ribbon/shared.ts — 그룹 공유 타입(RibbonColorOption 등)          │
└──────────────────────────────────────────────────────────────┘
```

- 프리미티브는 도메인을 몰라야 한다 — props로 값과 콜백만 받는다.
- 앱 그룹은 프리미티브를 조합해 도메인 커맨드를 만든다.
- 규격 위반(22px 아닌 컨트롤, 패딩 추가 등)은 앱 계층에서도 하지 않는다.

### 1.4 설계 원칙

1. **22px 행 규격** — 리본의 모든 행·소형 컨트롤은 높이 22px. 리본 프리미티브를 통해서만 만든다.
2. **포커스 보존** — 리본 조작으로 편집 영역의 포커스를 빼앗지 않는다(§5.1). 최우선 규칙.
3. **토큰 기반 색상** — 모든 색은 shadcn 토큰(`--muted`, `--border`, …)으로만 지정한다.
   원색 리터럴 금지.
4. **숨기지 않고 비활성화** — 조건에 따라 컨트롤을 숨기지 않고 `disabled`로 표시한다(§5.6).
5. **그룹 단위 변형** — 폭이 부족하면 개별 컨트롤을 재배치하지 않는다. 그룹 단위로만 대응한다(§3.5).
6. **콤보의 현재값 = 라벨** — 콤보박스는 라벨을 옆에 두지 않고, 현재값 자체를 트리거에 표시한다.

### 1.5 배치 규격의 두 체계 — 22px(리본) vs 28px(일반)

프로젝트에는 두 가지 입력 배치 규격이 공존한다. 혼용 금지.

| 체계 | 행 높이 | 컴포넌트 | 사용처 |
| --- | --- | --- | --- |
| **리본 규격** | **22px** | `Ribbon*` 프리미티브 전체 | 리본(`EditorRibbon`) 내부 전체 |
| 일반 규격 | 28px | `@publix/ui`의 `UnitInput`, `IconCombo`, `InputGroup` | 팝오버 다이얼로그(`popover/*.tsx`), 텍스트 스타일 패널 등 |

리본에 새 컨트롤을 추가할 때 일반 규격 컴포넌트를 가져오지 말고, 리본 프리미티브를
사용하거나 새로 추가한다.

---

## 2. 치수 규격

### 2.1 세로 구조

```
┌──────────────────────────────────────────────────────┐
│ 탭 스트립  (pt-1 4px + 탭 28px)                        │  ~32px
│ 콘텐츠 영역  (py-1 4px, 우측 pr-6 접기 토글 여백)       │
│ ┌─ RibbonGroup ─────────────────────────────────────┐ │
│ │ 컨트롤 밴드  h-70px  (3행×22px + 2×2px 행간)        │ │  70px
│ │   (gap-1 4px, 우측 after hairline)                 │ │
│ │ 그룹명 라벨  h-15px  text-[11px]                    │ │  15px
│ └────────────────────────────────────────────────────┘ │
├─── border-b (리본 루트) ──────────────────────────────┤
│ (우하단: 접기 토글 — absolute bottom-1 right-1)         │
```

### 2.2 치수표 (모두 실제 구현값)

#### 리본 전체

| 항목 | 값 | Tailwind/근거 |
| --- | --- | --- |
| 리본 루트 | `flex flex-col border-b bg-card` | `editor-ribbon.tsx` |
| 탭 높이 | **28px** | `RibbonTab` `h-7`, `text-[13px]` |
| 탭 스트립 상단 패딩 | 4px | `RibbonTabList` `pt-1` |
| 탭 스트립 하단 보더 | **없음** | 리본 본문과 연속 표면(최신 Outlook 규격) |
| 탭 좌우 패딩 | 12px | `RibbonTab` `px-3` |
| 탭 간 간격 | 4px | `RibbonTabList` `gap-1` |
| 콘텐츠 영역 패딩 | 상하 4px / 좌 4px / 우 24px | `py-1 pl-1 pr-6` (우측 = 접기 토글 여백) |
| 컨트롤 밴드 | **70px** | `h-[70px]` = 3×22 + 2×2 |
| 행 높이 | **22px** | `RibbonRow` `h-[22px]` |
| 행 간격 | **2px** | `RibbonStack` `gap-y-0.5` |
| 그룹명 라벨 높이 | **15px** | `h-[15px] leading-[15px]` |
| 그룹명 폰트 | 11px | `text-[11px] text-muted-foreground` |
| 밴드↔그룹명 간격 | 4px | `RibbonGroup` `gap-1` |
| 그룹 콘텐츠 합계 | 89px | 70 + 4 + 15 |
| 그룹 좌우 패딩 | 10px | `RibbonGroup` `px-2.5` |
| 그룹 우측 구분선 | 1px hairline | 그룹 컨테이너 `after` — `top-1 h-[90%] w-px bg-muted-foreground/20` + `last:after:hidden` |
| 접기 토글 위치 | 리본 우하단 | `absolute bottom-1 right-1` |
| 접기 상태 | 콘텐츠 영역 언마운트, 탭 스트립만 남음 | `collapsed` |

#### 컨트롤별 크기

| 컨트롤 | 높이 | 폭 | 아이콘 | 비고 |
| --- | --- | --- | --- | --- |
| 대형 버튼 (`RibbonLargeButton`) | **70px** | `min-w-[48px]` ~ `max-w-[96px]` | **24px** (`size-6`) | 라벨 1~2줄(유연), 11px/13px 행 |
| 대형 버튼 라벨 영역 | 유연 | — | — | `flex items-center gap-0.5` — 강제 2줄 없음 |
| 대형 버튼 chevron | — | — | 12px (`size-3`) | **라벨 오른쪽 인라인**, 하위메뉴 있을 때 |
| 소형 버튼 (`RibbonButton`) | **22px** | 22px (`size-[22px]`) | **16px** (`size-4`) | 밀집 클러스터(B/I/U류) 인접 0간격 |
| 텍스트 입력 (`RibbonInput`) | 22px | `w-full` 지정 폭 | — | `px-1 text-xs` |
| 숫자 입력 (`RibbonNumberInput`) | 22px | 폭 지정(예: `w-16`, `w-20`, `w-[72px]`) | — | ±버튼 없음(§5.3) |
| 단위 입력 (`RibbonUnitInput`) | 22px | 폭 지정 | — | 우측 단위 접미사 `text-[10px]` |
| 콤보 트리거(텍스트 모드) | 22px | `widthClass` 지정(예: `w-32`, `w-50`) | chevron 14px (`size-3.5`) | 현재값 = 라벨 |
| 콤보 트리거(아이콘 모드) | 22px | 22px (`size-[22px]`) | 16px | 아이콘/견본 표시 |
| 색상 견본(swatch) | — | — | 16px (`size-4`) | `border border-border`; `없음`=dashed 테두리 |
| 라디오 항목 (`RibbonRadioItem`) | 22px | `px-1.5` 내용 폭 | — | 인접 항목 0간격 세그먼트 |
| 투명도/슬라이더 입력 | 22px | `w-12`(48px) 기본 | — | `tabular-nums`, 팝업 `w-40` |
| 스타일 토글 (`RibbonStyleToggleButton`) | 22px | 22px | 16px | 좌클릭 토글 + 우클릭 색상 메뉴 |

#### 간격 상세

| 위치 | 값 | 근거 |
| --- | --- | --- |
| 그룹 내 서브 클러스터 사이 | 6px | 컨트롤 밴드 `gap-1.5` |
| `RibbonRow` 내 아이템 사이 | 8px | `gap-2` |
| `RibbonGrid` 셀 사이 | 가로 8px / 세로 2px | `gap-x-2 gap-y-0.5` |
| `RibbonStack` 스택 간 세로 | 2px | `gap-y-0.5` |
| 서브 클러스터 구분선 좌우/상단 | 2px / 4px | `RibbonSeparator` `mx-0.5` + `mt-1` (배경 없음) |
| 입력 좌측 라벨 ↔ 입력 | 2px | 라벨 `mr-0.5` |
| 행 안 라벨+입력 쌍 | 2px | `gap-0.5` |
| 대형 버튼 아이콘↔라벨 | 6px | `gap-1.5` |

### 2.3 3행 그리드 모델

그룹의 컨트롤 밴드는 **3행 그리드**다. 각 행 22px, 행간 2px.

- **기본 흐름은 세로**: 소형 컨트롤을 `RibbonStack`으로 세로로 쌓고(최대 3행),
  다음 서브 클러스터로 이동한다. (MS-CUSTOMUI `box` 기본값과 동일)
- **가로 1줄은 명시적 구성**일 때만: `RibbonRow`(버튼그룹/라벨+입력 쌍).
- **대형 컨트롤은 3행 전체 차지**(row-span 3).
- **많은 그룹은 2행만 쓰고 3행째는 비운다.** 그룹 높이는 항상 70px로 균일하다.

### 2.4 MS Office 기준선과의 대응

Office 원본(96dpi)과 본 구현의 차이 — 원본은 근거, 구현이 기준.

| 항목 | Office 기준선 | 본 구현 |
| --- | --- | --- |
| 탭 스트립 | 24px | **28px** + 상단 4px |
| 컨트롤 밴드 | 78px (3×22 + 2×6) | **70px** (3×22 + 2×2) — 행간 6→2px 타이트화 |
| 그룹명 | 15px | 15px |
| 그룹 합계 | 94–95px | 89px 콘텐츠 |
| 대형 버튼 | 72px 높이, 아이콘 32px | **70px**, 아이콘 **24px** |
| 폰트명 콤보 폭(Word) | 177px | `w-32`(128px) |
| 소형 버튼 | 22px, 아이콘 16px | 동일 |

기준선 출처: Windows Ribbon Framework 템플릿 문서, MS-CUSTOMUI(`box`/`buttonGroup`),
2007 Office UI Design Guidelines, WPF Ribbon 소스(`RibbonHeight=91`,
`RibbonSmallControlHeight=22`), Actipro WPF Ribbon(`GroupHeight=95`, `GroupLabelHeight=15`).

---

## 3. 레이아웃 규칙

### 3.1 행 패턴 결정 규칙 (R1~R8)

리본 그룹을 배치할 때 반드시 다음 규칙을 따른다.

| 규칙 | 내용 |
| --- | --- |
| **R1** | 소형 컨트롤 기본 배치는 **세로 3개씩 스택 → 다음 서브 클러스터**. |
| **R2** | 가로 1줄 나열은 **명시적 구성**(정렬 4개 버튼그룹, `라벨+입력` 쌍)일 때만 `RibbonRow`로. |
| **R3** | **2행 그리드 패턴** — 두 `RibbonRow`만 쓰고 3행째를 비운다. 위치/크기(X·Y, W·H), 가로·상하 정렬 등이 이 패턴. |
| **R4** | **대형+스택 패턴** — 대형 컨트롤 좌측(row-span 3) + 우측 소형 스택(Office Clipboard 패턴). 위치(절대 토글 + X/Y), 테두리(그리기 + 스타일/굵기)가 이 패턴. |
| **R5** | **입력은 한 행 높이(22px)를 넘지 않는다.** 가로 폭은 필요에 따라 넓어질 수 있다. |
| **R6** | **같은 객체에 작용하는 입력만 같은 행에 둔다.** 콤보(행1)와 토글(행2)을 같은 행에 섞지 않는다. |
| **R7** | **폭 축소 시 개별 컨트롤 재배치 금지** — 그룹 단위 변형으로만 대응한다(§3.5). |
| **R8** | **사용 불가 컨트롤은 숨기지 않고 `disabled`** 로 표시한다(§5.6). |

행 배치 예시 — "테두리" 그룹(대형+스택 + 스택 조합):

```
[그리기 대형버튼▾] ┃ [색상 대형버튼▾] ┃ [선스타일 콤보   ]
                     (70px 전체 차지)   [굵기 단위입력    ]
                                        [            (비움)]
                     하단 그룹명: "테두리"
```

### 3.2 그룹 구성 규칙

- 그룹은 **하나의 명사형 라벨**을 갖는다("위치", "크기", "테두리", "서체", …).
- 그룹은 **완결된 작업 단위**여야 한다 — 서로 관련 없는 컨트롤을 한 그룹에 섞지 않는다.
- 그룹 순서는 **왼쪽에서 오른쪽으로 중요도/흐름 순**이다(Office 규칙: 자주 쓰는 것이 왼쪽).
- 그룹 폭은 내용물에 맞춰 자동(`shrink-0`) 결정된다. 임의 고정 폭을 주지 않는다.
- 마지막 그룹의 우측 구분선은 자동 제거된다(`last:after:hidden`).

### 3.3 서브 클러스터와 구분선

- 하나의 그룹 안에 **성격이 다른 묶음**이 있는 경계에 `RibbonSeparator`를 놓는다
  (배경 없는 1px 간격 요소 — 시각적 구분은 컬럼 이웃 배치와 여백이 담당한다).
  예: 텍스트 탭 "스타일" 그룹 = [프리셋/글꼴·크기] ┃ [굵기/외곽선] [이탤릭/취소선] [밑줄(1행 고정)] ┃ [글자색 대형버튼]
- 구분선은 1개 그룹에 통상 0~2개. 그 이상이면 그룹 분리를 검토한다.
- 2×N 토글 클러스터(표 구조, 여백 화살표)는 `RibbonGrid cols={n}` + 행 우선 채움.

### 3.4 리본 접기 / 펼치기

- 접기 버튼은 리본 **우하단 코너**에 둔다(`absolute bottom-1 right-1`, `h-6 px-1.5 rounded-sm`,
  `ChevronUp`/`ChevronDown`) — 최신 Outlook 규격.
- 접힌 상태: 콘텐츠 영역을 언마운트하고 탭 스트립만 남긴다.
- **탭 클릭 시 접힌 상태가면 펼친다.** (탭 전환 = 펼치기 겸함)
- 접기 버튼도 포커스를 가져가지 않는다(§5.1).

### 3.5 폭 축소 대응 (변형 규칙 — 미구현, 규격만 정의)

컨테이너 폭이 부족해질 때의 공식 대응 순서. 현재 미구현이므로 **구현 시 이 규격을 따른다.**

1. 그룹 단위로 변형한다: `Large → Medium → Small → Collapsed`(Office 순서).
2. 변형 우선순위는 오른쪽 그룹부터.
3. `Collapsed` 그룹은 대형 버튼 하나(라벨 + chevron)로 축소하고, 나머지 컨트롤은
   클릭 시 팝오버에 펼쳐 보여준다.
4. **개별 컨트롤의 위치를 바꾸거나 숨기는 방식은 금지**(R7).

---

## 4. 색상·스타일·모양 규격

### 4.1 디자인 토큰

모든 색은 `packages/ui/src/theme.css`의 shadcn 토큰을 사용한다. 리본은 토큰 외 색을 쓰지 않는다.

| 토큰 | 용도 |
| --- | --- |
| `bg-card` / `bg-background` | 리본 루트 / 입력·트리거 배경 |
| `text-foreground` / `text-muted-foreground` | 기본 텍스트 / 보조 텍스트(그룹명, 단위, placeholder) |
| `border-border` | 구분선·테두리 (입력·트리거 테두리는 `border-input`) |
| `bg-muted-foreground/20` / `bg-muted-foreground/50` | 그룹 간 hairline / 비활성 탭 hover 밑줄 |
| `border-input` | 입력·트리거 테두리 |
| `bg-muted` / `hover:bg-muted` | 소형 버튼 hover |
| `bg-muted/40` | disabled 입력 배경 |
| `bg-secondary` / `text-secondary-foreground` | 미지정(3상태 undefined) 토글 배경 |
| `bg-accent` / `text-accent-foreground` | 드롭다운 항목 hover·선택 |
| `bg-popover` | 팝업 배경 |
| `ring-ring` | 포커스 링 |
| `text-destructive` | 파괴적 동작(삭제 등) |
| `color-mix(in oklab, var(--muted), black 15%)` | **토글 켬(ON) 배경** — 전용 공식 |

### 4.2 상태 매트릭스

리본 컨트롤의 상태별 스타일. 모든 소형 버튼·대형 버튼에 동일 적용.

| 상태 | 소형/대형 버튼 | 입력·콤보 트리거 |
| --- | --- | --- |
| 기본 | 투명 배경, 테두리 없음, `rounded-none` | `bg-background border border-input`, `rounded-none` |
| hover | `hover:bg-muted` | `hover:bg-accent hover:text-accent-foreground`(콤보) |
| **켬(ON)** | `bg-[color-mix(in_oklab,var(--muted),black_15%)] text-foreground` — 테두리 없음 | — |
| **미지정** | `bg-secondary text-secondary-foreground hover:bg-secondary/70` (3상태만) | 값 `null` → 본문 `text-muted-foreground` |
| focus-visible | `focus-visible:ring-2 focus-visible:ring-ring` | `focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/50` (입력) / `focus-visible:ring-2`(콤보) |
| disabled | `disabled:pointer-events-none disabled:opacity-50` | `disabled:bg-muted/40 disabled:text-muted-foreground disabled:opacity-60` |
| destructive | `text-destructive hover:text-destructive` | — |

탭 상태:

| 상태 | 스타일 |
| --- | --- |
| 선택 | `font-medium` + 하단 2px 밑줄(`after:bg-foreground`) — 박스 배경·테두리 없음 |
| 비선택 | `text-foreground`(선택과 동일) — hover 시 고스트 밑줄(`hover:after:bg-muted-foreground/50`) |

선택/비선택 텍스트는 동일하며 차이는 **볼드 + 밑줄**뿐이다. 밑줄 `after` 요소는 항상 존재하고
(`after:content-[""]`), 색만 상태별로 전환한다.

### 4.3 토글 3상태 규격

`RibbonToggleButton`의 `active`는 3값이다. 상태별 외관:

```
active === true       →  켬   어두운 채움(color-mix 공식, 테두리 없음), 아이콘 강조
active === false      →  끔   배경·테두리 없음, hover 시 bg-muted
active === undefined  →  미지정  bg-secondary (다중 선택 혼합 표시)
```

- `aria-pressed={active}`로 상태를 노출한다.
- 미지정에서 클릭 → 보통 **끔(false)** 을 먼저 적용한 뒤 켬/해제로 순환한다
  (앱 그룹의 3상태 순환 규칙, §5.5 참조).

### 4.4 모양 규칙

- **모서리**: 리본 내부 컨트롤은 모두 `rounded-none`(직각). 예외는 접기 버튼(`rounded-sm`)뿐이다.
- **테두리**: 입력·콤보 트리거는 `border border-input`. 버튼은 모든 상태에서 테두리 없음
  (켬 상태는 채움으로 강조한다).
- **그룹 간 구분선**: 우측 `after` hairline — `bg-muted-foreground/20`, `top-1` 인셋,
  `h-[90%]`(밴드~캡션 경계), 마지막 그룹은 `last:after:hidden`. 그룹 내부 구분은
  `RibbonSeparator`(배경 없음, 간격 전용).
- **색상 견본**: `size-4 border border-border`. 값 없음은 `border-dashed`. 대형 버튼의
  견본은 `size-6`.
- **아이콘**: Lucide React. 대형 24px(`size-6`), 소형 16px(`size-4`), chevron 12~14px.
- **폰트**: 라벨·그룹명 11px, 행 컨트롤 본문 12px(`text-xs`), 단위 접미사 10px.
- **숫자**: 입력 표시는 `tabular-nums`를 쓰는 컴포넌트가 있다(투명도/슬라이더).

### 4.5 팝업·드롭다운 규격

콤보·대형콤보·투명도·슬라이더·스타일토글의 팝업 공통 규격:

| 항목 | 값 |
| --- | --- |
| z-index | **`z-100000`** — 편집기 resize handle(99999) 위. `z-50` 금지(RULES.md#z-index 참조) |
| 위치 | `side="bottom"`, `sideOffset={4}`, `align="start"`(슬라이더·투명도는 `align="center"`) |
| 배경 | `border bg-popover p-1 shadow-md` (슬라이더 팝업은 `w-40 p-2 gap-2`) |
| 항목 | `px-2 py-1 text-xs`, hover `hover:bg-accent`, 선택 `bg-accent text-accent-foreground` |
| 목록 그리드 | `grid gap-0.5` + `repeat(columns, minmax(0,1fr))` |
| 애니메이션 | `data-[side=bottom]:slide-in-from-top-2` 등 tw-animate |
| 닫힘 | 항목 선택 시 자동 닫힘, `Escape`로 닫힘(슬라이더류), 외부 클릭 닫힘 |

---

## 5. 동작 규칙

### 5.1 포커스 보존 (최우선 규칙)

리본은 편집 영역(캔버스/텍스트 프레임)의 포커스를 **절대 빼앗지 않는다.**

- 모든 버튼류(`RibbonButton`, `RibbonToggleButton`, `RibbonLargeButton`, `RibbonTab`,
  `RibbonRadioItem`, 접기 버튼)는 내부에서 `onMouseDown`에 `e.preventDefault()`를 적용한다.
  → 클릭해도 포커스가 이동하지 않는다. 키보드(Tab) 접근은 유지된다.
- 프리미티브가 내부 처리하지 않는 트리거(`RibbonComboBox` 트리거, `RibbonLargeComboBox`
  트리거, `DropdownMenuTrigger`에 직접 `render`하는 경우)에는 앱 측에서 `preventFocus`
  핸들러를 `onMouseDown`으로 전달한다:

  ```tsx
  const preventFocus = (e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  };
  // <RibbonComboBox ... onMouseDown={preventFocus} />
  ```

- 드롭다운이 닫힐 때 편집 포커스를 복원해야 하는 그룹은 `onOpenChange`/`onSelectClose`
  콜백을 호스트에 위임한다(§5.4).

**새 컨트롤 추가 시 체크리스트**: 마우스로 클릭했을 때 `document.activeElement`가
변하지 않는지 반드시 확인한다.

### 5.2 숫자 입력 커밋 모델

`RibbonNumberInput`/`RibbonUnitInput`의 값 확정 규칙. **±스텝 버튼은 존재하지 않는다.**

| 단계 | 동작 |
| --- | --- |
| 타이핑 중 | 원시 문자열만 표시. `onValueChange`를 호출하지 않는다. 클램핑도 하지 않는다. |
| 커밋(blur/Enter) | `Number()` 파싱 → `min`/`max` 클램핑 → `onValueChange` 호출. 빈 문자열이면 `null` 커밋. |
| 화살표 키 | `ArrowUp`/`ArrowDown` → `step`만큼 증감(소수 3자리로 반올림) 후 즉시 커밋. |
| 휠 스크롤 | 호버 상태에서 휠 ↑/↓ → `step`만큼 증감 후 즉시 커밋. 휠 이벤트를 소비해 페이지 스크롤을 막는다(native listener, `passive: false`). |
| `value === null` | 입력을 비우고 `text-muted-foreground`로 표시. `null` = 오버라이드 제거. |
| `maxDecimalDigits` | **화면 표시만 반올림** — 커밋 값은 원본 그대로. 타이핑 중엔 적용하지 않는다. |
| 외부 값 변경 | 내부 표시를 동기화하되, 방금 커밋한 직후(커밋 플래그)는 건너뛴다. |

### 5.3 증감 조작 표준

숫자·투명도·슬라이더 입력의 증감 수단은 **휠 + 화살표 키**로 통일한다.

- 휠 위(↑) = `+step`, 휠 아래(↓) = `-step`.
- `null`(미지정) 상태에서 증감하면 **기준값(보통 `min` 또는 0)에서 시작**한다.
- 투명도는 0~100 정수 1% 스텝. 슬라이더 입력은 `min`/`max`/`step` 지정.

### 5.4 드롭다운 라이프사이클

- 콤보/대형콤보: **항목 선택 시 팝업이 자동으로 닫힌다.**
- 콤보는 `onOpenChange(open)`를 제공한다 — 앱은 `open === false`(닫힘) 시점에 편집
  포커스 복원 등의 후처리를 한다. 대표 패턴:

  ```tsx
  const handleSelectOpenChange = (open: boolean): void => {
    if (!open) onSelectClose?.();   // 호스트(layout-editor)로 복원 위임
  };
  ```

- `nullable`이면 목록 맨 앞에 "없음"(`nullLabel`) 항목이 추가된다. 선택 시 `null` 커밋.
- 팝업 내 키보드 `Escape`는 닫힘만 처리한다(값 변경 없음).

### 5.5 3상태 순환 (앱 그룹 표준)

다중 선택이 가능한 토글(굵기/기울임/밑줄/정렬 등)의 표준 순환 규칙:

```
undefined(미지정) → false(끔) → true(켬) → null(오버라이드 제거 → undefined)
```

- 미지정에서 첫 클릭은 **끔(false)** — 혼합 상태에서 "모두 끄기"가 가장 안전한 동작이기 때문.
- 같은 값의 토글 재클릭은 `null`(제거)로 해제한다(정렬 토글 등).
- `RibbonStyleToggleButton`의 우클릭 색상 메뉴: `''`(빈 문자열)은 **상속**(글자색 따름),
  `undefined` 커밋은 오버라이드 제거를 의미한다.

### 5.6 접근성·disabled 정책

- 모든 아이콘 전용 컨트롤에 `aria-label` **필수**. 미지정 상태도 라벨에 반영한다
  (예: `"기울임 (선택안함)"`).
- 토글류는 `aria-pressed`, 탭은 `role="tab"` + `aria-selected`, 라디오 그룹은
  Base UI RadioGroup(내부 role 처리)를 쓴다.
- **컨트롤을 조건에 따라 숨기지 않는다** — `disabled`로 표시한다(R8). disabled 스타일은
  §4.2 매트릭스를 따른다.
- 그룹 컨테이너에는 `role="group"` + `aria-label`(그룹명)을 권장한다.
- 툴팁에는 동작 라벨 + 단축키(`KbdGroup`/`Kbd`)를 표시한다.

---

## 6. 컴포넌트 레퍼런스 — 셸

셸 프리미티브는 리본의 뼈대를 만든다. 모두 `@publix/ui`에서 import한다.

```tsx
import {
  RibbonTabList, RibbonTab, RibbonGroup, RibbonStack, RibbonRow,
  RibbonGrid, RibbonSeparator, RibbonLargeButton,
} from '@publix/ui';
```

### 6.1 `RibbonTabList` — 탭 스트립

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `children` | `ReactNode` | ✓ | `RibbonTab` 목록 |
| `className` | `string` | | 추가 클래스 |
| `aria-label` | `string` | 권장 | 탭 스트립 라벨 |

- `role="tablist"`. 기본 클래스: `flex items-end gap-1 px-2 pt-1` — 하단 보더 없음,
  리본 본문과 연속 표면(최신 Outlook 규격).
- 셸에서 남은 폭을 채우려면 `className="flex-1"`을 준다(§8.2 참조).

### 6.2 `RibbonTab` — 탭 버튼

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `selected` | `boolean` | ✓ | 활성 탭 여부 |
| `onClick` | `() => void` | ✓ | 탭 전환 |
| `children` | `ReactNode` | ✓ | 탭 라벨 |
| `className` | `string` | | 추가 클래스 |

- `role="tab"` + `aria-selected={selected}`. 높이 28px(`h-7`), `px-3 text-[13px]`.
- **mousedown `preventDefault` 내장** — 클릭해도 포커스를 가져가지 않는다.
- 하단 2px 밑줄은 항상 존재하며(`after:content-[""]` 인라인), 선택 시 `font-medium after:bg-foreground`,
  비선택은 hover 시 고스트 밑줄(`hover:after:bg-muted-foreground/50`)로 전환된다.

### 6.3 `RibbonGroup` — 그룹

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `label` | `string` | ✓ | 하단 그룹명 |
| `children` | `ReactNode` | ✓ | 서브 클러스터들을 가로로 나열 |
| `className` | `string` | | 추가 클래스 |

- 구조: 컨트롤 밴드(`h-[70px]`, `gap-1.5`) + 그룹명(`h-[15px] text-[11px]`, `gap-1`).
- children은 서브 클러스터(`RibbonStack`/`RibbonRow`/`RibbonGrid`/대형 버튼)를 가로로 받는다.
- 우측 구분은 `after` hairline — `top-1`, `h-[90%]`, `w-px`, `bg-muted-foreground/20`,
  마지막 그룹은 `last:after:hidden`.
  밴드~캡션 경계까지만 내려오고 그룹명 행을 관통하지 않는다(최신 Outlook 규격).
- **행은 위쪽부터 채운다** — 미사용 행(3행째)은 비워둔다.

```tsx
<RibbonGroup label="크기">
  <RibbonStack>
    <RibbonRow><span className="mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground">W</span><RibbonUnitInput unit="mm" className="w-[72px]" … /></RibbonRow>
    <RibbonRow><span className="mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground">H</span><RibbonUnitInput unit="mm" className="w-[72px]" … /></RibbonRow>
  </RibbonStack>
</RibbonGroup>
```

### 6.4 `RibbonStack` — 세로 행 스택

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `children` | `ReactNode` | ✓ | 보통 `RibbonRow` 1~3개 |
| `className` | `string` | | 추가 클래스 |

- `flex flex-col gap-y-0.5 gap-x-2`. 최대 3행.

### 6.5 `RibbonRow` — 가로 1행

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `children` | `ReactNode` | | 버튼 그룹, 라벨+입력 쌍 등. 생략하면 **빈 행**(정렬용 더미) |
| `className` | `string` | | 추가 클래스 |

- `flex h-[22px] items-center gap-2`.
- children 생략 시 22px 빈 행 — 2행 스택에서 위 컨트롤을 1행에 고정하는 더미로 쓴다
  (예: 텍스트 탭의 밑줄 스타일토글).

### 6.6 `RibbonGrid` — 토글 그리드

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `cols` | `number` | ✓ | 컬럼 수 (2×2면 2, 2×3이면 3) |
| `children` | `ReactNode` | ✓ | 셀 컨텐츠(행 우선 채움) |
| `className` | `string` | | 추가 클래스 |

- `grid gap-x-2 gap-y-0.5` + `repeat(cols, minmax(0,1fr))`. 셀은 22px 높이 버튼/입력 권장.
- 용도: 여백 화살표(2×2), 표 셀 삽입(2×2) 등 묶음 토글.

```tsx
<RibbonGrid cols={2}>
  <RibbonButton aria-label="위쪽" onClick={…}><ArrowUp className="size-4" /></RibbonButton>
  {/* …행 우선으로 2×2 채움 */}
</RibbonGrid>
```

### 6.7 `RibbonSeparator` — 서브 클러스터 구분선

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `className` | `string` | | 추가 클래스 |

- `mx-0.5 w-px self-stretch mt-1` — 배경 없는 간격·정렬 전용 요소다.
  `RibbonGroup` children 사이에 인라인으로 놓는다. 시각 구분이 필요하면 `className`으로
  배경을 지정한다.

### 6.8 `RibbonLargeButton` — 대형 버튼

`React.ComponentProps<'button'>`를 확장한다(`onClick`, `disabled`, `style` 등 사용 가능).

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `icon` | `ReactNode` | ✓ | 24px 아이콘(`size-6`) 또는 `size-6` 색 견본 |
| `label` | `string` | ✓ | 아이콘 아래 라벨(1~2줄 유연) |
| `active` | `boolean` | | 토글 상태 — `true`면 어두운 채움 강조(테두리 없음), `aria-pressed` 노출 |
| `destructive` | `boolean` | | 파괴적 동작 — `text-destructive` |
| `chevron` | `boolean` | | 하위 메뉴 있음 — **라벨 오른쪽**에 `ChevronDown`(size-3) 인라인 표시 |
| `className` | `string` | | 추가 클래스 |

- 규격: `h-[70px] min-w-[48px] max-w-[96px] px-1 gap-1.5 rounded-none`.
- 라벨: `flex items-center gap-0.5 text-[11px] leading-[13px]` — 높이 유연(강제 2줄 없음).
- **mousedown `preventDefault` 내장**(§5.1). 사용자 `onMouseDown`은 그 뒤에 호출된다.
- 하위 드롭다운이 필요하면 `DropdownMenu` + `DropdownMenuTrigger render`로 감싼다(§8.3).

```tsx
<RibbonLargeButton
  icon={<Trash2 className="size-6" />}
  label="삭제"
  onClick={onDeleteClick}
  disabled={selectedLayoutCount === 0}
  destructive
/>
```

---

## 7. 컴포넌트 레퍼런스 — 컨트롤

### 7.1 `RibbonButton` — 소형 아이콘 버튼

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `aria-label` | `string` | ✓ | 접근성 라벨 |
| `onClick` | `() => void` | | 클릭 핸들러 |
| `disabled` | `boolean` | | 비활성화 |
| `destructive` | `boolean` | | 파괴적 동작 색상 |
| `onMouseDown` | `(e) => void` | | 내부 preventDefault 뒤에 호출 |
| `style` | `CSSProperties` | | 아이콘 색 틴트 등 |
| `className` / `children` | | | 추가 클래스 / 16px 아이콘 |

- `size-[22px] rounded-none`, hover `bg-muted`. **mousedown `preventDefault` 내장.**

### 7.2 `RibbonToggleButton` — 3상태 토글 버튼

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `active` | `boolean \| undefined` | ✓ | 3상태(true=켬, false=끔, undefined=미지정) |
| `aria-label` | `string` | ✓ | 접근성 라벨 |
| `onClick` | `() => void` | ✓ | 토글 콜 |
| `disabled` | `boolean` | | 비활성화 (destructive prop은 없음) |
| `onMouseDown` / `style` / `className` / `children` | | | `RibbonButton`와 동일 |

- 상태별 외관은 §4.3. `aria-pressed={active}`.
- **mousedown `preventDefault` 내장.**

### 7.3 `RibbonInput` — 텍스트 입력

| Prop | 타입 | 설명 |
| --- | --- | --- |
| `value` / `defaultValue` / `placeholder` / `disabled` / `id` | 표준 | controlled/uncontrolled 지원 |
| `onChange` / `onBlur` / `onKeyDown` | 표준 | 표준 이벤트 |
| `aria-label` / `className` | | 라벨 / 추가 클래스 |

- `h-[22px] px-1 text-xs rounded-none border border-input bg-background`.
- disabled: `bg-muted/40 text-muted-foreground pointer-events-none`.

### 7.4 `RibbonNumberInput` — 숫자 입력

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | `number \| null` | ✓ | `null` = 미지정(빈 표시) |
| `onValueChange` | `(value: number \| null) => void` | ✓ | **커밋 시에만 호출**(§5.2) |
| `step` | `number` | | 증감량(기본 1) |
| `min` / `max` | `number` | | 커밋·증감 시에만 클램프 |
| `maxDecimalDigits` | `number` | | 표시용 반올림 자릿수(커밋 값은 원본) |
| `disabled` / `id` / `aria-label` / `className` | | | |

- ±버튼 없음. **휠·화살표·Enter·blur** 로 조작(§5.2, §5.3).
- 폭은 `className`으로 지정(예: `w-16`, `w-20`, `w-[72px]`).

### 7.5 `RibbonUnitInput` — 단위 입력

`RibbonNumberInput`의 모든 prop + 다음:

| Prop | 타입 | 설명 |
| --- | --- | --- |
| `unit` | `string` | 단위 접미사("mm", "%", "Q", "H", "em", …). 빈 문자열이면 미표시 |

- 우측에 `text-[10px] text-muted-foreground select-none` 단위 라벨.

### 7.6 `RibbonRadioGroup` / `RibbonRadioItem` — 세그먼트 라디오

**RibbonRadioGroup**

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | `string \| null` | ✓ | `null`이면 미선택 |
| `onValueChange` | `(value: string \| null) => void` | ✓ | 값 변경 |
| `children` | `ReactNode` | ✓ | `RibbonRadioItem` 목록 |
| `aria-label` / `className` | | | |

**RibbonRadioItem**

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | `string` | ✓ | 항목 값 |
| `disabled` | `boolean` | | 비활성화 |
| `children` | `ReactNode` | ✓ | 항목 라벨 |

- 인접 항목이 **0간격(`gap-0`)으로 붙어 세그먼트**를 이룬다(각 항목 자체 `border border-border`).
- 선택(`data-checked`) 시 `bg-[color-mix(in_oklab,var(--muted),black_15%)]`.
- Base UI Radio 사용. **mousedown `preventDefault` 내장.**

```tsx
<RibbonRadioGroup value={aiFitMode} onValueChange={…} aria-label="AI 자동 맞춤">
  <RibbonRadioItem value="manual">수동 맞춤</RibbonRadioItem>
  <RibbonRadioItem value="auto">자동 맞춤</RibbonRadioItem>
</RibbonRadioGroup>
```

### 7.7 `RibbonComboBox` — 콤보박스

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | `T \| null` | ✓ | 현재 값 |
| `onValueChange` | `(value: T \| null) => void` | ✓ | 선택 콜백(선택 시 팝업 자동 닫힘) |
| `options` | `ReadonlyArray<{ value: T; label: string }>` | ✓ | 옵션 |
| `nullable` | `boolean` | | `null`("없음") 선택 가능 여부(기본 false) |
| `nullLabel` | `string` | | "없음" 항목 라벨(기본 `"없음"`) |
| `placeholder` | `string` | | 값 없을 때 트리거 표시(텍스트 모드) |
| `columns` | `number` | | 팝업 목록 열 수(기본 1) |
| `renderTrigger` | `(option) => ReactNode` | | **아이콘/견본 모드** 트리거(지정 시 텍스트 모드 해제) |
| `renderNullTrigger` | `() => ReactNode` | | 값 null일 때 트리거 |
| `renderOption` | `(option, isSelected) => ReactNode` | | 팝업 항목 커스텀 셀 |
| `widthClass` | `string` | | 트리거 폭(예: `"w-32"`) |
| `disabled` | `boolean` | | 비활성화 |
| `onOpenChange` | `(open: boolean) => void` | | 팝업 열림/닫힘(포커스 복원용) |
| `onMouseDown` | `(e) => void` | | **preventFocus 전달 필수**(§5.1) |
| `className` | `string` | | 추가 클래스 |

- 텍스트 모드 트리거: `h-[22px] px-1 text-xs` + 현재값 라벨 + `ChevronDown(size-3.5)`.
- 아이콘 모드 트리거: `size-[22px]`.
- **내부 포커스 차단이 없다 — 반드시 앱에서 `onMouseDown={preventFocus}`를 전달한다.**
- `T extends string`(제네릭). 공통 타입 `RibbonComboBoxOption<T>` export.

```tsx
// 텍스트 모드(글꼴)
<RibbonComboBox
  value={fontFamily} onValueChange={setFont}
  options={fonts.map((f) => ({ value: f.name, label: f.name }))}
  nullable nullLabel="선택안함" placeholder="글꼴"
  widthClass="w-32" onMouseDown={preventFocus}
/>
```

### 7.8 `RibbonColorCombo` — 색상 견본 콤보

`RibbonComboBox`의 색상 특화 래퍼.

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | `string \| null` | ✓ | 색상 이름 |
| `onValueChange` | `(value: string \| null) => void` | ✓ | 선택 콜백 |
| `options` | `ReadonlyArray<{ value: string; label: string; hex: string }>` | ✓ | 견본 옵션 |
| `nullable` / `nullLabel` / `disabled` / `onMouseDown` / `className` | | | 콤보와 동일 |

- 트리거: `size-4` 견본(값 없음 = `border-dashed`). 항목: 견본 + 이름 라벨.
- `RibbonColorOption` 타입 export.

### 7.9 `RibbonLargeComboBox` — 대형 콤보박스

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | `T \| null` | ✓ | 현재 값 |
| `onValueChange` | `(value: T \| null) => void` | ✓ | 선택 콜백(자동 닫힘) |
| `options` | `ReadonlyArray<{ value: T; label: string; icon: ReactNode }>` | ✓ | 옵션(트리거 24px / 목록 16px 아이콘 자동) |
| `placeholder` | `string` | | 미선택 시 라벨 |
| `labelPrefix` | `string` | | 선택 시 `"접두어-선택라벨"` 표시(예: `"행말걸침-없음"`) |
| `nullable` / `nullLabel` / `disabled` / `onOpenChange` / `onMouseDown` / `className` | | | 콤보와 동일 |

- 트리거는 `RibbonLargeButton` 규격(아이콘 24px + 하단 라벨(유연) + 라벨 오른쪽 인라인 chevron).
- 팝업은 세로 flex 목록. 항목 아이콘은 `[&_svg]:size-4`로 자동 축소.
- **preventFocus 전달 필수.** `RibbonLargeComboBoxOption<T>` 타입 export.

```tsx
<RibbonLargeComboBox
  value={fitMode} onValueChange={setFitMode}
  options={[{ value: 'contain', label: '맞춤', icon: <ContainIcon /> }, …]}
  placeholder="배치" onMouseDown={preventFocus}
/>
```

### 7.10 `RibbonOpacityInput` — 투명도 입력

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | `number` | ✓ | 0~100 정수(%) |
| `onValueChange` | `(value: number) => void` | ✓ | 항상 숫자만 전달 |
| `disabled` / `className` / `aria-label` | | | |

- `w-12` 트리거 + **포커스 시 하단 슬라이더 팝업**(`w-40`, `Escape` 닫기).
- 휠·화살표 1% 스텝. 입력은 0~100 클램프.

### 7.11 `RibbonSliderInput` — 범위 슬라이더 입력

`RibbonOpacityInput`의 일반화 버전(회전 각도 등).

| Prop | 타입 | 기본 | 설명 |
| --- | --- | --- | --- |
| `value` | `number \| null` | | `null`이면 빈 표시 + 팝업 값 `—` |
| `onValueChange` | `(value: number) => void` | ✓ | 항상 숫자만 전달 |
| `min` / `max` / `step` | `number` | 0 / 100 / 1 | 범위·증감량 |
| `unit` | `string` | `''` | 팝업 값 라벨 접미사(예: `"°"`) |
| `disabled` / `className` / `aria-label` | | | |

- 휠은 입력창 호버 + 열린 팝업 양쪽에서 작동. 정수 파싱(`parseInt`).

### 7.12 `RibbonStyleToggleButton` — 선 스타일 토글 + 색상 메뉴

| Prop | 타입 | 필수 | 설명 |
| --- | --- | --- | --- |
| `icon` | `ReactElement` | ✓ | 16px 아이콘 |
| `label` | `string` | ✓ | 툴팁·aria 라벨 |
| `active` | `boolean \| undefined` | ✓ | 3상태 |
| `disabled` | `boolean` | ✓ | 비활성화 |
| `shortcutKeys` | `readonly string[]` | | 툴팁 keycap 라벨(앱에서 소비) |
| `colorValue` | `string \| undefined` | ✓ | `''`=상속, `undefined`=미지정, string=색상 |
| `colorOptions` | `readonly RibbonStyleToggleColorOption[]` | ✓ | `{ value, label, swatch }` |
| `onToggle` | `() => void` | ✓ | 좌클릭 토글 |
| `onColorChange` | `(value: string \| undefined) => void` | ✓ | 색상 선택 |
| `className` | `string` | | 추가 클래스 |

- **좌클릭**: 토글 동작. **우클릭**: 색상 dropdown 메뉴(기본 컨텍스트 메뉴 차단).
- 열기는 우클릭만 허용(`onOpenChange`로 필터), 닫기는 자유.
- 아이콘 `style.color`에 현재 색상 swatch를 틴트한다.
- 메뉴: "상속"(`''`, 빈 견본) + 색상 목록(견본 + 이름 + 선택 Check).
- 내부 `RibbonToggleButton` 재사용 — 3상태 외관·포커스 차단 자동 적용.

### 7.13 공유 타입 (프리미티브)

`@publix/ui`에서 export되는 리본 공통 타입:

```ts
type RibbonComboBoxOption<T extends string> = { value: T; label: string };
type RibbonColorOption = { value: string; label: string; hex: string };
type RibbonLargeComboBoxOption<T extends string> = { value: T; label: string; icon: React.ReactNode };
type RibbonStyleToggleColorOption = { value: string; label: string; swatch: string };
```

---

## 8. 리본 조립 가이드 (에이전트용)

### 8.1 조립 순서 레시피

새 리본(또는 새 탭/그룹)을 만들 때의 표준 순서:

1. **탭 정의** — 탭 값 유니온 타입 + `RIBBON_TABS` 상수(라벨 포함)를 정의한다.
2. **셸 작성** — §8.2의 셸 패턴(탭 스트립 + 접기 버튼 + 콘텐츠 영역)을 복사한다.
3. **그룹 컴포넌트 작성** — 그룹 단위로 컴포넌트를 나눈다(탭당 1~N개 파일). 그룹은
   `props로 값+콜백만` 받는 순수 컴포넌트로 만든다(데이터 fetch 금지).
4. **프리미티브 선택** — §3.1의 R1~R8로 행 패턴을 정하고 프리미티브를 조합한다.
   - 주요 기능 → `RibbonLargeButton`(필요시 `chevron` + DropdownMenu)
   - 값 선택 → `RibbonComboBox` / `RibbonColorCombo` / `RibbonLargeComboBox`
   - 수치 → `RibbonUnitInput`(단위 있음) / `RibbonNumberInput`(단위 없음) /
     `RibbonSliderInput`(범위) / `RibbonOpacityInput`(투명도)
   - on/off·다중선택 → `RibbonToggleButton`(색상 옵션 있으면 `RibbonStyleToggleButton`)
   - 상호배타 선택 → `RibbonRadioGroup`
5. **disabled 논리** — 선택 상태에 따라 `disabled`를 계산한다. 숨기지 않는다(R8).
6. **미지정(3상태) 논리** — 다중 선택 혼합 시 `undefined`/`null`을 전파하고
   §5.5의 순환 규칙을 적용한다.
7. **툴팁** — 모든 아이콘 전용 컨트롤에 `Tooltip` + `aria-label` + 단축키(`KbdGroup`)를 붙인다.
8. **검증** — §9의 Do/Don't 체크리스트를 실행한다.

### 8.2 셸 패턴 (EditorRibbon 표준형)

```tsx
type RibbonTab = 'home' | 'text' | 'image' | 'table';   // 1. 탭 정의

const RIBBON_TABS: ReadonlyArray<{ value: RibbonTab; label: string }> = [
  { value: 'home', label: '홈' },
  { value: 'text', label: '텍스트' },
  /* … */
];

const EditorRibbonImpl = React.forwardRef<HTMLDivElement, EditorRibbonProps>(
  (props, ref): React.ReactElement => {
    const [activeTab, setActiveTab] = React.useState<RibbonTab>('home');
    const [collapsed, setCollapsed] = React.useState(false);

    const renderTabContent = (tab: RibbonTab): React.ReactElement => {
      switch (tab) {
        case 'home':  return <div className="flex items-stretch">{/* 그룹 나열 */}</div>;
        /* … */
      }
    };

    return (
      <div ref={ref} className="relative flex flex-col border-b bg-card">
        {/* 탭 스트립 — 본문과 연속 표면(보더 없음) */}
        <div className="flex items-end">
          <RibbonTabList aria-label="리본 탭" className="flex-1">
            {RIBBON_TABS.map((tab) => (
              <RibbonTab
                key={tab.value}
                selected={activeTab === tab.value}
                onClick={() => { setActiveTab(tab.value); setCollapsed(false); }}
              >
                {tab.label}
              </RibbonTab>
            ))}
          </RibbonTabList>
        </div>
        {/* 콘텐츠 — 접히면 언마운트, 우측 pr-6 = 접기 토글 여백 */}
        {!collapsed && <div className="min-h-16 py-1 pl-1 pr-6">{renderTabContent(activeTab)}</div>}
        {/* 접기 토글 — 리본 우하단 코너 */}
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          onMouseDown={(e) => e.preventDefault()}
          aria-label={collapsed ? '리본 펼치기' : '리본 접기'}
          className="absolute bottom-1 right-1 flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-sm px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {collapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
        </button>
      </div>
    );
  },
);
export const EditorRibbon = React.memo(EditorRibbonImpl);
```

셸의 역할(앱 계층 책임):

- **탭 상태·접기 상태 소유**
- **공유 옵션 fetch 1회** — 색상/글꼴/프리셋 옵션을 셸에서 로드해 그룹에 props로 전달.
  조건부 그룹이 탭 전환으로 언마운트되어도 옵션이 유지된다.
- **브러시 상태 소유** — 테두리 굵기·표 브러시(style/width/color)·대각선 굵기 등
  "여러 그룹이 참조하는 공통 설정"도 셸 state로 둔다.
- **탭 자동 전환 금지** — 선택 종류가 바뀌어도 탭을 자동으로 바꾸지 않는다.

### 8.3 그룹 작성 패턴

그룹 컴포넌트의 표준 구조(값/콜백 props만 받기):

```tsx
type BorderRibbonGroupProps = {
  frameStyle: PartialFrameStyle | undefined;      // undefined = 그룹 전체 disabled
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  colorOptions: RibbonColorOption[];             // 셸이 전달하는 공유 옵션
  disabled: boolean;
};

const BorderRibbonGroupImpl = ({ … }: BorderRibbonGroupProps): React.ReactElement => (
  <RibbonGroup label="테두리">
    {/* 대형 + 드롭다운 패턴 (R4) */}
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={(props) => (
          <RibbonLargeButton {...props} icon={<BorderAllIcon className="size-6" />} label="그리기" chevron disabled={disabled} />
        )}
      />
      <DropdownMenuContent align="start" side="bottom">
        <DropdownMenuItem onClick={applyAll}><BorderAllIcon className="size-4" /><span>전체</span></DropdownMenuItem>
        {/* … */}
      </DropdownMenuContent>
    </DropdownMenu>
    <RibbonSeparator />
    {/* 2행 스택 패턴 (R3) */}
    <RibbonStack>
      <RibbonRow>
        <RibbonComboBox value={style} onValueChange={setStyle} options={STYLE_OPTIONS} widthClass="w-20"
          onMouseDown={preventFocus} disabled={disabled} />
      </RibbonRow>
      <RibbonRow>
        <span className="mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground">≡</span>
        <RibbonUnitInput value={width} onValueChange={setWidth} unit="mm" step={0.1}
          maxDecimalDigits={1} min={0} className="w-[64px]" disabled={disabled} />
      </RibbonRow>
    </RibbonStack>
  </RibbonGroup>
);
export const BorderRibbonGroup = React.memo(BorderRibbonGroupImpl);
```

그룹 작성 규칙:

- 그룹 컴포넌트는 `React.memo`로 내보낸다.
- **선택 없음은 props `undefined`로 표현**하고 그룹 전체 `disabled`를 파생 계산한다.
- 입력 좌측 라벨은 `mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground` 패턴.
- 타이핑 상태(외부값 스냅샷)가 필요한 입력은 그룹 내부 `useState` + `useRef`(이전값)로
  로컬 타이핑 상태를 관리한다(텍스트 그룹 참조).
- 아이콘+입력 쌍은 `flex items-center gap-0.5` 래퍼로 감싸고 Tooltip을 그 래퍼에 건다.

### 8.4 상태 소유 규칙 (props 흐름)

```
layout-editor.tsx                 편집 상태·선택·스타일 소유
  └─ EditorRibbon                 탭·접기·공유 옵션·브러시 소유
      ├─ 홈:    EditRibbonGroup + (보기 라디오) + FrameRibbonGroup
      ├─ 텍스트: TextStyleRibbonGroup
      ├─ 이미지: ImageStyleRibbonGroup
      └─ 표:    TableRibbonGroup
```

- 그룹은 **상태를 소유하지 않는다** — 브러시·옵션·선택값은 모두 상위에서 props로.
- 탭 전환으로 그룹이 언마운트돼도 유지돼야 하는 상태(공유 옵션, 브러시)는 반드시
  `EditorRibbon` 이상에 둔다.
- 편집 포커스 복원(`onSelectClose`)은 그룹이 콜백을 받아 `onOpenChange(false)`에서 호출하고,
  실제 복원은 호스트(`layout-editor.tsx`)가 수행한다.

### 8.5 현재 지면편집기 탭 구성 (참조)

구현된 탭 구성. 새 그룹 추가/수정 시 이 표를 갱신한다.

**홈** (`EditRibbonGroup` + 보기 라디오 + `FrameRibbonGroup`)

| 그룹 | 배치 |
| --- | --- |
| 편집 | 실행취소 / 다시실행 (소형 아이콘 버튼 세로 스택, 툴팁+단축키) |
| 보기 | AI 맞춤 수동/자동 (`RibbonRadioGroup`, 옵션 props 있을 때만 렌더) |
| 위치 | [절대 토글 대형버튼(Pin)] + 스택 2행: X / Y (`RibbonUnitInput`) |
| 크기 | 스택 2행: W / H |
| 테두리 | [그리기 대형버튼▾(면 적용 드롭다운)] ┃ [색상 대형버튼▾(견본 드롭다운)] ┃ 스택: [선스타일 콤보] / [굵기 단위입력] |
| 배경 | [색상 대형버튼▾(견본 드롭다운)] + [투명도 `RibbonOpacityInput`] |
| 모양 | [사각형/타원 선택 `RibbonLabelButton`(chevron 드롭다운)] · [회전 `RibbonUnitInput`(-360~360°)] |
| 여백 | 2×2 `RibbonGrid`: [↑][→] / [↓][←] 아이콘토글 + `RibbonUnitInput` 쌍 |
| 조작 | [정렬 대형버튼▾(z순서 드롭다운)] · [좌우 반전 대형버튼] · [삭제 대형버튼(destructive)] |

**텍스트** (`TextStyleRibbonGroup`)

| 그룹 | 배치 |
| --- | --- |
| 스타일 | [스타일 프리셋 콤보] / [글꼴 콤보 + 크기 단위입력] ┃ [굵기/외곽선] [이탤릭/취소선] [밑줄(1행 고정)] ┃ [글자색 대형버튼▾] |
| 정렬 | 행1: 가로정렬 토글 4개 · 행2: 상하정렬 토글 3개 |
| 자간·행간 | [행간 입력 + 자간 입력] / [장평 입력] |
| 문단 | [들여쓰기 입력] / [스페이스 입력] |
| 금칙처리 | [행두걸침 토글 대형버튼] · [행말걸침 대형콤보(labelPrefix)] · [워드랩 토글 대형버튼] |

**이미지** (`ImageStyleRibbonGroup`)

| 그룹 | 배치 |
| --- | --- |
| 배치 | [배치 대형콤보(object fit)] ┃ 스택: X / Y ┃ 스택: W / H |
| 오버랩 | [오버랩 대형콤보] + `RibbonGrid cols={2}` 입력 |

**표** (`TableRibbonGroup`)

| 그룹 | 배치 |
| --- | --- |
| 테두리 | [그리기 대형버튼▾] · [색상 대형버튼▾] ┃ 스택: [선스타일 콤보] / [굵기 입력] |
| 배경 | [색상 대형버튼▾] + [불투명도 입력] |
| 대각선 | 스택: [↘ 토글] / [↗ 토글] · [색상 대형버튼▾] ┃ 스택: [굵기 입력] |
| 구조 | [셀 삽입 대형버튼▾] · [셀 삭제 대형버튼▾] |
| 셀 | [병합] · [분할] · [열 균등] · [행 균등] 대형버튼 4개 |

---

## 9. Do / Don't

### Do

- **Do** 리본 컨트롤은 항상 `@publix/ui`의 `Ribbon*` 프리미티브로 만든다.
- **Do** 모든 행·소형 컨트롤 높이를 22px로 유지한다(프리미티브 기본값 사용).
- **Do** 모든 아이콘 전용 컨트롤에 `aria-label`을 붙인다.
- **Do** 새 팝업 트리거에 `onMouseDown={preventFocus}`를 전달해 포커스를 보존한다.
- **Do** 색상은 shadcn 토큰만 쓴다. 토글 ON 배경은 `color-mix(in oklab, var(--muted), black 15%)` 공식을 쓴다.
- **Do** 사용 불가 컨트롤은 `disabled`로 표시하고 숨기지 않는다.
- **Do** 다중 선택 혼합은 `undefined`/`null`(미지정) 상태로 표현하고 §5.5 순환을 따른다.
- **Do** 콤보 트리거에는 현재값 자체를 라벨로 표시한다(옆 라벨 금지).
- **Do** 드롭다운 팝업 z-index는 `z-100000`을 유지한다.
- **Do** 그룹·클러스터 사이 간격은 프리미티브 기본값(`gap-1.5`, `gap-2`, `gap-y-0.5`)을 그대로 쓴다.
- **Do** 새 프리미티브는 `packages/ui/src/components/ribbon/`에 추가하고
  `index.ts` barrel과 `src/index.ts`를 통해 export한다.
- **Do** 그룹 컴포넌트는 `React.memo`로 내보내고 props로만 데이터를 받는다.

### Don't

- **Don't** 리본 안에서 일반 규격(28px) 컴포넌트(`UnitInput`, `IconCombo`, 일반 `Input`)을 쓰지 않는다.
- **Don't** 임의의 패딩·높이·간격을 커스텀 클래스로 주입하지 않는다(치수표 §2.2 참조).
- **Don't** `rounded-md`/`rounded-lg` 등 둥근 모서리를 리본 컨트롤에 적용하지 않는다(`rounded-none` 기본).
- **Don't** 숫자 입력에 ±스텝 버튼을 만들지 않는다(휠·화살표가 표준).
- **Don't** 타이핑 중에 `onValueChange`를 호출하지 않는다(커밋 모델 §5.2 준수).
- **Don't** 조건에 따라 컨트롤을 조건부 렌더로 숨기지 않는다(disabled 사용).
- **Don't** 폭 부족 시 개별 컨트롤을 재배치하지 않는다(그룹 단위 변형만, §3.5).
- **Don't** 프리미티브에서 도메인 지식(API 호출, 스타일 필드 지식)을 갖지 않는다.
- **Don't** 그룹 내부에서 API fetch를 하지 않는다 — 셸이 로드해 props로 전달한다.
- **Don't** 팝업 z-index를 `z-50` 등으로 낮추지 않는다(편집 핸들 99999보다 위여야 한다).
- **Don't** 원색 리터럴(`bg-red-500` 등)을 쓰지 않는다. 파괴적 동작은 `text-destructive`.

---

## 10. 파일 맵

### 프리미티브 — `packages/ui/src/components/ribbon/`

| 파일 | 내보냄 |
| --- | --- |
| `ribbon-group.tsx` | `RibbonGroup`, `RibbonStack`, `RibbonRow`, `RibbonGrid`, `RibbonSeparator`, `RibbonLargeButton` |
| `ribbon-tabs.tsx` | `RibbonTabList`, `RibbonTab` |
| `ribbon-button.tsx` | `RibbonButton`, `RibbonToggleButton` |
| `ribbon-input.tsx` | `RibbonInput` |
| `ribbon-number-input.tsx` | `RibbonNumberInput`, `RibbonUnitInput` |
| `ribbon-radio-group.tsx` | `RibbonRadioGroup`, `RibbonRadioItem` |
| `ribbon-combobox.tsx` | `RibbonComboBox`, `RibbonColorCombo` (+ `RibbonComboBoxOption`, `RibbonColorOption`) |
| `ribbon-large-combobox.tsx` | `RibbonLargeComboBox` (+ `RibbonLargeComboBoxOption`) |
| `ribbon-opacity-input.tsx` | `RibbonOpacityInput` |
| `ribbon-slider-input.tsx` | `RibbonSliderInput` |
| `ribbon-style-toggle-button.tsx` | `RibbonStyleToggleButton` (+ `RibbonStyleToggleColorOption`) |
| `index.ts` | barrel — `packages/ui/src/index.ts`가 `export * from './components/ribbon'` |

### 앱 그룹 — `apps/cts/layout/src/components/editor/`

| 파일 | 역할 |
| --- | --- |
| `editor-ribbon.tsx` | 리본 본체: 탭 셸·접기·공유 옵션 fetch(색상/글꼴/프리셋)·브러시 상태 |
| `layout-editor.tsx` | `EditorRibbon` 렌더 + 프롭 전달 |
| `ribbon/edit-ribbon-group.tsx` | 편집 그룹(실행취소/다시실행) |
| `ribbon/frame-ribbon-group.tsx` | 프레임 그룹 7종(위치/크기/테두리/배경/모양/여백/조작) |
| `ribbon/text-style-ribbon-group.tsx` | 텍스트 그룹 5종(스타일/정렬/자간·행간/문단/금칙처리) |
| `ribbon/image-style-ribbon-group.tsx` | 이미지 그룹 2종(배치/오버랩) |
| `ribbon/table-ribbon-group.tsx` | 표 그룹 5종(테두리/배경/대각선/구조/셀) |
| `ribbon/shared.ts` | 그룹 공유 타입(`RibbonColorOption`, `RibbonFontOption`, `RibbonStylePresetOption`, `ZIndexOrder`) + `getColorHex()` |
| `ribbon/index.ts` | 그룹 barrel |

### 프롭 흐름

```
layout-editor.tsx
  └─ EditorRibbon (선택 스타일·핸들러 + aiFitMode + frameDimensions
      │              + onFrameDimensionChange + onPaddingChange)
      ├─ 홈:    EditRibbonGroup + RibbonRadioGroup(AI) + FrameRibbonGroup
      ├─ 텍스트: TextStyleRibbonGroup
      ├─ 이미지: ImageStyleRibbonGroup
      └─ 표:    TableRibbonGroup
```

---

## 11. 제약 사항과 알려진 한계

- **22px 규격은 리본 전용**이다. 기존 `@publix/ui`의 `UnitInput`/`IconCombo` 등은 팝오버
  다이얼로그(`popover/*.tsx`)·텍스트 스타일 패널에서 28px 규격으로 계속 사용된다(의도적).
- `EditorModeToolbar`(좌측 세로 모드 레일)와 우측 사이드바(기사/화상/패턴/광고 라이브러리)는
  리본과 별개의 UI다. 리본 규격을 적용하지 않는다.
- **그룹 폭 변형(Large→Medium→Small→Collapsed)은 미구현** — 규격만 §3.5에 정의돼 있다.
  구현 시 반드시 그 규격을 따른다.
- **탭 자동 전환 없음** — 선택 종류 변경 시 탭을 자동 전환하지 않는다(사용자가 수동으로
  전환한 탭 유지). 신규 탭 추가 시에도 이 정책을 유지한다.
- `tableContextActive` prop은 탭 자동 전환 해제로 리본 내부에서 미사용이지만
  `layout-editor`에서 전달되는 유효 prop으로 유지된다.
- 리본 테스트는 현재 미구축("no covering tests"). 프리미티브 규격(치수·커밋 모델)을
  변경할 경우 `pnpm vitest run` 대상 테스트를 함께 추가할 것.