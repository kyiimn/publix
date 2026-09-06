# 시스템 초기화 투어 — 설계 문서

> **⚠️ 폐기됨 (2026-08-16)**: 본 설계는 한때 구현되었으나 아래 커밋에서 전량 제거되었습니다.
> 현재 소스에는 본 문서가 설명하는 기능이 존재하지 않으므로 **구현 참조 문서로 사용하지 마세요.**
> 초창기 설정은 [setup-workflow-manual.md](./setup-workflow-manual.md)를 따릅니다.
>
> 제거 커밋: `2eeeac4` (WizardState Prisma 모델 제거) → `49f9f54` (wizard DTO 제거) → `a0d125f` (wizard API 모듈 제거) → `ffe2382` (setup-tour 컴포넌트 제거, 1,162줄)
>
> ---
> **상태**: 설계 완료 (구현 대기) — *아래 본문은 폐기 당시 원문 그대로 보존*
> **작성일**: 2026-08-14
> **대상 앱**: `apps/layout-ui`
> **참조**: [`setup-workflow-manual.md`](./setup-workflow-manual.md) — 수동 설정 가이드

---

## 목차

1. [개요](#1-개요)
2. [핵심 결정 사항](#2-핵심-결정-사항)
3. [진입 조건 & 진입점](#3-진입-조건--진입점)
4. [UI 형태 & 레이아웃](#4-ui-형태--레이아웃)
5. [스포트라이트 구현](#5-스포트라이트-구현)
6. [투어 단계 구성](#6-투어-단계-구성)
7. [스텝별 상세 동작](#7-스텝별-상세-동작)
8. [프리셋 버튼](#8-프리셋-버튼)
9. [면머리 자동 생성](#9-면머리-자동-생성)
10. [진행 감지 & 폴링](#10-진행-감지--폴링)
11. [강제성 & 차단 규칙](#11-강제성--차단-규칙)
12. [진행 상태 저장 & 재개](#12-진행-상태-저장--재개)
13. [백엔드 API](#13-백엔드-api)
14. [컴포넌트 구조](#14-컴포넌트-구조)
15. [기존 코드 수정 범위](#15-기존-코드-수정-범위)
16. [완료 기준](#16-완료-기준)
17. [구현 방법](#17-구현-방법)

---

## 1. 개요

`docs/setup-workflow-manual.md`는 시스템 초기화를 10단계로 설명하는 수동 가이드입니다.
하지만 첫 사용자가 이 문서를 읽고 수동으로 각 관리 페이지를 순회하며 설정하는 것은 접근성이 매우 떨어집니다.

본 설계는 **매체가 하나도 설정되지 않은 업체의 관리자가 관리 페이지에 접속했을 때**
자동으로 시작되는 **시스템 초기화 투어**를 제안합니다.

기존 모달 마법사 방식 대신 **react-joyride 스타일의 가이드 투어**를 사용하여
사용자가 실제 페이지에서 실제 버튼으로 작업하도록 안내합니다.

### 목표

- 첫 사용자가 문서를 읽지 않고도 투어 안내만으로 시스템 초기 설정 완료
- 실제 UI를 조작하므로 투어 완료 후 혼자서도 동일 작업 가능
- 프리셋 버튼으로 입력 부담 최소화
- 진행 상태 저장으로 중단/재개 지원

---

## 2. 핵심 결정 사항

| 항목               | 결정 내용                                                    |
| ------------------ | ------------------------------------------------------------ |
| 투어 형태          | 스포트라이트 + 플로팅 패널 혼합                               |
| 스포트라이트 방식  | box-shadow 기반 반투명 오버레이에 구멍                       |
| 플로팅 패널 위치   | 우측 하단 고정 (`fixed bottom-4 right-4`)                     |
| 강제성             | 스포트라이트된 메뉴가 아닌 다른 메뉴 차단                     |
| 면머리             | "면머리 추가" 버튼 유도 → 편집 화면 진입 → 자동 생성 버튼 노출 |
| 템플릿             | 선택사항, 안내만 하고 건너뛰기 가능                            |
| 완료조건           | 기존 마법사와 동일                                            |
| 진행 감지          | `GET /admin/wizard/progress` 3초 폴링 + 수동 [다음] 버튼        |
| 상태 저장          | 서버(WizardState 테이블) + localStorage 보조                   |
| 실행 컨텍스트      | layout-ui (JWT 인증)                                          |

---

## 3. 진입 조건 & 진입점

### 3.1 진입 조건 (감지)

- 현재 업체(`companyUid`)의 **매체(Media) 개수 < 5**일 때 자동 시작
  > **주의**: 본래는 매체 0개일 때만 발동이나, 현재는 **테스트를 위해 5개 미만**으로 설정.
  > 프로덕션 적용 시 **0개로 되돌려야 함**.
- 감지 위치: `/admin` 진입 시 `GET /admin/wizard/progress` 호출로 media count 확인
- 추가 보조 조건: 매체는 있으나 "섹션/글꼴/지면구조/면머리"가 0개인 경우 → "초기화 재개" 모드로 진입

### 3.2 진입점 (3가지)

1. **자동 진입** — `/admin` 인덱스에서 매체 <5 감지 시 투어 자동 시작
2. **사이드바 버튼** — 사이드바 상단 "시스템 초기화" 버튼 (매체 <5일 때만 노출, `Sparkles` 아이콘)
3. **수동 시작** — 언제든 투어 재시작 가능 (진행 상태가 있으면 "이어서" 모달)

### 3.3 종료 조건 (자동 시작 비활성화)

매체 ≥ 1 AND 섹션 ≥ 1 AND 글꼴 ≥ 1 AND 지면구조 ≥ 1 AND 면머리 ≥ 1 AND 주간계획 ≥ 1면

> 템플릿은 완료 조건에서 제외 (선택 항목).

---

## 4. UI 형태 & 레이아웃

### 4.1 전체 화면 구성

```
┌───────────────────────────────────────────────────────────────┐
│  [dimmed 오버레이 - 반투명 검정, box-shadow로 구멍]               │
│                                                               │
│  ┌──[사이드바]──┐    ┌────[본문 영역 - 실제 페이지]────┐      │
│  │ ① 매체  ✓   │    │  사용자가 실제로 조작             │      │
│  │ ② 부서  ✓   │    │  (버튼 클릭, 폼 작성, 저장)        │      │
│  │ ③ 발행 ◀───스포트라이트                          │      │
│  │ ④ 조판  🔒   │    │                                    │      │
│  │ ...        │    │                                    │      │
│  └────────────┘    └───────────────────────────────────┘      │
│                                              ┌──────────────┐ │
│                                              │ Step 3/8     │ │
│                                              │ 발행 코드     │ │
│                                              │              │ │
│                                              │ [프리셋 버튼]│ │
│                                              │              │ │
│                                              │ [이전][건너뛰]│ │
│                                              │   [다음]     │ │
│                                              └──────────────┘ │
└───────────────────────────────────────────────────────────────┘
```

### 4.2 플로팅 패널

- 위치: `fixed bottom-4 right-4 z-[10000]`
- 폭: `w-80` (320px)
- 높이: 내용에 따라 자동, 최대 `max-h-[60vh]`
- 최소화 버튼 (작은 인디케이터로 축소 가능)
- 구성: 스텝 번호/제목, 설명, 프리셋 버튼 영역, 네비게이션 버튼

### 4.3 플로팅 패널 상태 변화

**목록 화면** (사이드바 메뉴 클릭 유도):
```
┌─ 플로팅 패널 ──────────────┐
│  Step 3/8: 발행 코드 - 섹션    │
│  ──────────────────────────  │
│  좌측 "섹션" 메뉴를 클릭하세요. │
│                              │
│  [이전] [건너뛰기] [다음]    │
└──────────────────────────────┘
```

**작업 화면** (해당 페이지 진입 후):
```
┌─ 플로팅 패널 ──────────────┐
│  Step 3/8: 발행 코드 - 섹션    │
│  ──────────────────────────  │
│  섹션을 등록하세요.           │
│                              │
│  ┌─ 빠른 추가 ──────────────┐ │
│  │ [A 종합]  [B 경제]       │ │
│  │ [C 문화]  [D 스포츠]     │ │
│  └─────────────────────────┘ │
│                              │
│  [이전] [건너뛰기] [다음]    │
└──────────────────────────────┘
```

**편집 화면** (면머리 편집기 진입 후):
```
┌─ 플로팅 패널 ──────────────┐
│  Step 7/8: 면머리             │
│  ──────────────────────────  │
│  ┌─ 빠른 추가 ──────────────┐ │
│  │ [기본 면머리 자동 생성]  │ │
│  └─────────────────────────┘ │
│                              │
│  [이전] [건너뛰기] [다음]    │
└──────────────────────────────┘
```

---

## 5. 스포트라이트 구현

### 5.1 box-shadow 방식

대상 요소의 `getBoundingClientRect()`로 위치/크기를 계산한 후, 거대한 `box-shadow`로 주변을 반투명 검정으로 덮습니다.

```tsx
const target = document.querySelector('[data-tour="admin-section"]');
const rect = target.getBoundingClientRect();

// 대상 요소 위에 투명한 오버레이 div 배치
// box-shadow로 사방을 반투명 검정으로 덮음
const overlay = document.createElement('div');
overlay.style.cssText = `
  position: fixed;
  top: ${rect.top}px;
  left: ${rect.left}px;
  width: ${rect.width}px;
  height: ${rect.height}px;
  box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.5);
  border-radius: ${rect.borderRadius || '4px'};
  z-index: 9999;
  pointer-events: none;
`;
```

### 5.2 재계산 트리거

- `scroll` 이벤트 (대상 요소가 스크롤되면 위치 갱신)
- `resize` 이벤트 (창 크기 변경 시)
- `ResizeObserver` (대상 요소 자체 크기 변화)
- 라우트 변경 (페이지 전환 시 대상 요소 재탐색)

### 5.3 data-tour 속성

대상 요소 식별을 위해 기존 컴포넌트에 `data-tour` 속성을 추가합니다. 자세한 내용은 [§15](#15-기존-코드-수정-범위) 참조.

---

## 6. 투어 단계 구성

매뉴얼의 10단계를 8스텝 + Welcome/완료로 재구성합니다.

| 스텝 | 제목              | 필수/선택 | 스포트라이트 대상              | 진행 감지 조건                                     |
| ---- | ----------------- | --------- | ------------------------------ | -------------------------------------------------- |
| 0    | Welcome           | —         | —                              | —                                                  |
| 1    | **매체 등록**     | 필수      | 사이드바 "매체" → "매체 추가" 버튼 | media ≥ 1                                          |
| 2    | 부서 & 사용자     | 선택      | 사이드바 "부서", "사용자"       | dept ≥ 1 (선택, 건너뛰기 가능)                     |
| 3    | **발행 코드**     | 필수      | 사이드바 "섹션/판/지역/광고지역" | section ≥ 1 AND edition ≥ 1 AND region ≥ 1 AND adRegion ≥ 1 |
| 4    | **조판 기본**     | 필수      | 사이드바 "글꼴/색상/면정보"     | fontInfo ≥ 1 AND colorInfo ≥ 1 AND pageInfo ≥ 1   |
| 5    | **지면구조**      | 필수      | 사이드바 "지면구조"             | pageStruct ≥ 1                                     |
| 6    | 광고규격 & 휴간일 | 선택      | 사이드바 "광고규격/휴간일"     | adInfo ≥ 1 (선택, 건너뛰기 가능)                   |
| 7    | **면머리**        | 필수      | 사이드바 "면머리" → "면머리 추가" 버튼 → 편집 화면 | pageHeader ≥ 1                                     |
| 8    | **주간계획**      | 필수      | 사이드바 "주간계획"             | weekPlan ≥ 1                                       |
| 9    | 전송              | 선택      | 사이드바 "전송"                 | output ≥ 1 (선택, 건너뛰기 가능)                   |
| 10   | 완료              | —         | —                              | —                                                  |

### 6.1 서브 단계 구조

하나의 스텝이 실제로는 두 개의 서브 단계로 나뉩니다:

```
Step 3: 발행 코드
  ├─ 서브 A: 사이드바 "섹션" 메뉴 스포트라이트 → 메뉴 클릭 유도
  │   (사이드바의 다른 메뉴는 차단, 본문 영역은 차단 안 함)
  │
  └─ 서브 B: 페이지 로드 후 본문 영역 안내 + 프리셋 버튼 노출
      (사이드바 전체 차단, 본문은 클릭 가능)
```

- **서브 A**: 사이드바 오버레이, 본문 클릭 가능
- **서브 B**: 사이드바 전체 차단, 본문 클릭 가능

발행 코드(Step 3)는 4개 서브 페이지(섹션/판/지역/광고지역)를 순회하므로 서브 단계가 더 많습니다:

```
Step 3: 발행 코드
  ├─ 3-A: 사이드바 "섹션" 스포트라이트 → 클릭 → /admin/section
  ├─ 3-B: 섹션 페이지 안내 + 프리셋 버튼 → section ≥ 1 감지
  ├─ 3-C: 사이드바 "판" 스포트라이트 → 클릭 → /admin/edition
  ├─ 3-D: 판 페이지 안내 + 프리셋 버튼 → edition ≥ 1 감지
  ├─ 3-E: 사이드바 "지역" 스포트라이트 → 클릭 → /admin/region
  ├─ 3-F: 지역 페이지 안내 + 프리셋 버튼 → region ≥ 1 감지
  ├─ 3-G: 사이드바 "광고지역" 스포트라이트 → 클릭 → /admin/ad-region
  └─ 3-H: 광고지역 페이지 안내 + 프리셋 버튼 → adRegion ≥ 1 감지
```

---

## 7. 스텝별 상세 동작

### Step 0: Welcome

- 투어 개요 안내 (풀스크린 오버레이 또는 중앙 모달)
- "총 8단계로 시스템을 초기화합니다" 메시지
- [시작하기] 버튼 → Step 1 서브 A로 이동

### Step 1: 매체 등록 (필수)

- **서브 A**: 사이드바 "매체" 메뉴 스포트라이트
  - "좌측 '매체' 메뉴를 클릭하세요" 안내
  - 다른 메뉴 차단
- **서브 B**: `/admin/media` 진입 후
  - "매체 추가" 버튼 스포트라이트
  - "매체 추가 버튼을 눌러 매체를 등록하세요" 안내
  - 프리셋 버튼 없음 (직접 입력)
  - media ≥ 1 감지 시 자동 다음

### Step 2: 부서 & 사용자 (선택)

- **서브 A**: 사이드바 "부서" 스포트라이트
- **서브 B**: `/admin/dept` — "부서 추가" 버튼 스포트라이트, 프리셋 없음
- **서브 C**: 사이드바 "사용자" 스포트라이트
- **서브 D**: `/admin/user` — "사용자 추가" 버튼 스포트라이트, 프리셋 없음
- 건너뛰기 가능

### Step 3: 발행 코드 (필수)

4개 서브 페이지 순회 (섹션 → 판 → 지역 → 광고지역). 자세한 내용은 [§6.1](#61-서브-단계-구조) 참조.

각 서브 페이지에서 프리셋 버튼 노출. [§8](#8-프리셋-버튼) 참조.

### Step 4: 조판 기본 (필수)

3개 서브 페이지 순회 (글꼴 → 색상 → 면정보).

- **글꼴** (`/admin/font-info`): "글꼴 추가" 버튼 스포트라이트. 프리셋 없음 (파일 업로드 필요).
- **색상** (`/admin/color-info`): "색상 추가" 버튼 스포트라이트. 프리셋: [검정] (C0 M0 Y0 K100).
- **면정보** (`/admin/page`): "면정보 추가" 버튼 스포트라이트. 프리셋: [종합] [정치] [경제] [사회] [문화] [스포츠] [오피니언] [전면광고].

### Step 5: 지면구조 (필수)

- **서브 A**: 사이드바 "지면구조" 스포트라이트
- **서브 B**: `/admin/page-struct` — "지면구조 추가" 버튼 스포트라이트
- 프리셋: [브로드시트] [타블로이드]

### Step 6: 광고규격 & 휴간일 (선택)

2개 서브 페이지 순회 (광고규격 → 휴간일).

- **광고규격** (`/admin/ad-info`): "광고규격 추가" 버튼 스포트라이트. 프리셋: [5단] [9단21] [15단].
- **휴간일** (`/admin/holiday`): 기존 "자동(공휴일)" 버튼 스포트라이트. 프리셋 없음 (기존 버튼으로 충분).
- 건너뛰기 가능

### Step 7: 면머리 (필수)

2단계로 진행:

- **서브 A**: 사이드바 "면머리" 스포트라이트 → `/planner/header` 진입
- **서브 B**: 목록 화면에서 "면머리 추가" 버튼 스포트라이트
- **서브 C**: 편집 화면 진입 → 플로팅 패널에 [기본 면머리 자동 생성] 버튼 노출
  - 클릭 시 layout-element에 paragraph box 주입. [§9](#9-면머리-자동-생성) 참조.
  - 사용자가 저장 → pageHeader ≥ 1 감지 → 다음

### Step 8: 주간계획 (필수)

- **서브 A**: 사이드바 "주간계획" 스포트라이트
- **서브 B**: `/planner/weekly` — "지면 추가" 버튼 스포트라이트
- 프리셋: [기본 평일 레이아웃] (월~금 각 4면 자동 생성)
- weekPlan ≥ 1 감지

### Step 9: 전송 (선택)

- **서브 A**: 사이드바 "전송" 스포트라이트
- **서브 B**: `/admin/output` — "전송 추가" 버튼 스포트라이트
- 프리셋 없음
- 건너뛰기 가능

### Step 10: 완료

- 진행 요약 표시 (생성된 항목 개수)
- "첫 일일계획 만들기" 버튼 → `/planner/daily`
- "관리 페이지로 이동" 버튼 → `/admin`
- "면머리/템플릿 편집하기" 안내 → `/planner/header`, `/planner/template` 링크
- wizard state 삭제

---

## 8. 프리셋 버튼

투어가 현재 URL을 감지하여 해당 페이지에 맞는 프리셋 버튼만 플로팅 패널에 표시합니다.

### 8.1 프리셋 버튼 목록

| 스텝 | 페이지         | 프리셋 버튼 (개별)                                                | API 호출                                       |
| ---- | -------------- | ------------------------------------------------------------------ | ---------------------------------------------- |
| 3    | /admin/section | [A 종합] [B 경제] [C 문화] [D 스포츠]                                 | `POST /admin/section` (각 1회)                  |
| 3    | /admin/edition | [1판] [2판] [3판]                                                  | `POST /admin/edition` (각 1회)                  |
| 3    | /admin/region  | [S 서울] [G 경기] [I 인천]                                          | `POST /admin/region` (각 1회)                   |
| 3    | /admin/ad-region | [AD 전체광고] [SL 서울광고] [GG 경기광고]                           | `POST /admin/ad-region` (각 1회)                |
| 4    | /admin/color-info | [검정] (C0 M0 Y0 K100)                                          | `POST /admin/color-info`                        |
| 4    | /admin/page    | [종합] [정치] [경제] [사회] [문화] [스포츠] [오피니언] [전면광고] | `POST /admin/page` (각 1회)                     |
| 5    | /admin/page-struct | [브로드시트] [타블로이드]                                     | `POST /admin/page-struct`                       |
| 6    | /admin/ad-info | [5단] [9단21] [15단]                                               | `POST /admin/ad-info` (각 1회)                  |
| 6    | /admin/holiday | (기존 "자동(공휴일)" 버튼 스포트라이트, 프리셋 없음)              | —                                              |
| 7    | 편집 화면      | [기본 면머리 자동 생성]                                            | layout-element 주입, [§9](#9-면머리-자동-생성) 참조 |
| 8    | /planner/weekly | [기본 평일 레이아웃]                                             | `POST /planner/week-plan` × 20                  |

### 8.2 프리셋 데이터

#### 섹션

| 코드 | 섹션명 | 정렬 |
| ---- | ------ | ---- |
| A    | 종합   | 1    |
| B    | 경제   | 2    |
| C    | 문화   | 3    |
| D    | �포츠  | 4    |

#### 판

| 판 ID | 판명 | 정렬 |
| ----- | ---- | ---- |
| 1     | 1판  | 1    |
| 2     | 2판  | 2    |
| 3     | 3판  | 3    |

#### 지역

| 코드 | 지역명 | 정렬 |
| ---- | ------ | ---- |
| S    | 서울   | 1    |
| G    | 경기   | 2    |
| I    | 인천   | 3    |

#### 광고지역

| 코드 | 광고지역명 | 정렬 |
| ---- | ---------- | ---- |
| AD   | 전체광고   | 1    |
| SL   | 서울광고   | 2    |
| GG   | 경기광고   | 3    |

#### 색상

| 색상명 | C   | M   | Y   | K   |
| ------ | --- | --- | --- | --- |
| 검정   | 0   | 0   | 0   | 100 |

#### 면정보

| 면명     |
| -------- |
| 종합     |
| 정치     |
| 경제     |
| 사회     |
| 문화     |
| 스포츠   |
| 오피니언 |
| 전면광고 |

#### 지면구조

**브로드시트**:
```typescript
{
  name: "브로드시트",
  data: {
    width: 391, height: 545,
    paddingTop: 10, paddingBottom: 10,
    paddingLeft: 15.5, paddingRight: 15.5,
    columns: [61.75, 61.75, 61.75, 61.75, 61.75, 61.75],
    gap: 5,
    textStyle: {},
    paragraphStyle: {}
  }
}
```

**타블로이드**:
```typescript
{
  name: "타블로이드",
  data: {
    width: 254, height: 374,
    paddingTop: 10, paddingBottom: 10,
    paddingLeft: 10, paddingRight: 10,
    columns: [56, 56, 56, 56],
    gap: 5,
    textStyle: {},
    paragraphStyle: {}
  }
}
```

#### 광고규격

| 이름   | 너비 | 높이 |
| ------ | ---- | ---- |
| 5단    | 360  | 159  |
| 9단21  | 214  | 290  |
| 15단   | 360  | 496  |

#### 주간계획 (기본 평일 레이아웃)

월~금 각 4면:
- Page 1: section=A(종합), sectionPage=1, pageName=종합
- Page 2: section=A(종합), sectionPage=2, pageName=종합
- Page 3: section=B(사회, 존재 시), sectionPage=1, pageName=사회
- Page 4: section=C(경제, 존재 시), sectionPage=1, pageName=경제
- 모두 region=첫번째 지역, pageStruct=첫번째 지면구조, pageHeader=첫번째 면머리, colorType=CMYK

### 8.3 프리셋 버튼 동작

- 버튼 클릭 시 해당 API 1회 호출
- 성공: "추가됨" 피드백 (버튼 일시 비활성화 또는 체크 표시)
- 실패: 에러 메시지 표시
- 진행 감지 폴링이 조건 충족 시 자동으로 다음 단계로 이동

---

## 9. 면머리 자동 생성

### 9.1 동작 흐름

```
Step 7 서브 B: 목록 화면에서 "면머리 추가" 버튼 스포트라이트
  ↓
사용자가 "면머리 추가" 버튼 클릭 → 편집 화면 열림
  ↓
투어가 편집 화면 진입 감지 (URL 또는 editor state)
  ↓
플로팅 패널에 [기본 면머리 자동 생성] 버튼 노출
  ↓
사용자가 [기본 면머리 자동 생성] 버튼 클릭
  ↓
투어가 layout-element 인스턴스에 접근하여:
  1. role=header 요소 찾기
  2. 해당 요소 안에 paragraph box 주입:
     - left=0, top=0
     - width=20mm, height=10mm
     - fontSize=5.5mm
     - verticalAlign=bottom (하단 정렬)
     - lineGap=1
     - text="$SECPG$"
  ↓
사용자가 편집기에서 결과 확인 → 저장
  ↓
투어가 저장 감지 (pageHeader ≥ 1) → 다음 단계
```

### 9.2 layout-element 접근 방식

편집기 페이지의 layout-element 인스턴스에 접근하여 paragraph box를 주입합니다.

> **주의**: `packages/layout-element/` 자체는 수정하지 않습니다. 외부에서 `appendChildData` 메서드를 호출하여 요소를 추가하는 것은 layout-element 수정이 아닙니다.

```typescript
// 1. layout-element 인스턴스 접근 (DOM querySelector 또는 React ref)
const docEl = document.querySelector('x-layout-document') as LayoutDocumentElement;

// 2. role=header 요소 찾기
const headerBox = docEl.items.find(box => box.role === 'header');
if (!headerBox) return;

// 3. paragraph box 주입
headerBox.appendChildData({
  type: 'box',
  position: 'absolute',
  left: 0,
  top: 0,
  width: 20,
  height: 10,
  children: {
    type: 'paragraph',
    content: '$SECPG$',
    textStyle: { fontSize: 5.5 },
    paragraphStyle: { verticalAlign: 'bottom', lineGap: 1 }
  }
});
```

### 9.3 편집 화면에서 사이드바 차단

편집 화면이 열리면 사이드바 메뉴를 차단하여 사용자가 다른 페이지로 이탈하지 못도록 합니다. 저장 완료 후 차단 해제.

---

## 10. 진행 감지 & 폴링

### 10.1 폴링

- `GET /admin/wizard/progress`를 **3초 간격**으로 폴링
- 조건 충족 시 자동으로 다음 단계로 이동
- 사용자가 [다음] 버튼으로 수동 진행도 가능
- 투어 비활성 시 폴링 중지

### 10.2 조건 충족 감지

| 스텝 | 감지 조건                                                     |
| ---- | ------------------------------------------------------------- |
| 1    | `progress.media ≥ 1`                                           |
| 2    | (선택, 감지 불필요 — 건너뛰기 가능)                            |
| 3    | `progress.section ≥ 1 AND edition ≥ 1 AND region ≥ 1 AND adRegion ≥ 1` |
| 4    | `progress.fontInfo ≥ 1 AND colorInfo ≥ 1 AND pageInfo ≥ 1`   |
| 5    | `progress.pageStruct ≥ 1`                                      |
| 6    | (선택, 감지 불필요 — 건너뛰기 가능)                            |
| 7    | `progress.pageHeader ≥ 1`                                      |
| 8    | `progress.weekPlan ≥ 1`                                        |
| 9    | (선택, 감지 불필요 — 건너뛰기 가능)                            |

### 10.3 라우트 추적

- `useRouterState`로 현재 URL 감지
- 사용자가 예상 페이지에 있는지 확인
- 서브 단계 전환 시 URL 변경 감지

---

## 11. 강제성 & 차단 규칙

### 11.1 사이드바 메뉴 차단

- **서브 A (메뉴 클릭 유도)**: 스포트라이트된 메뉴만 클릭 가능, 다른 메뉴는 오버레이로 차단
- **서브 B (작업 화면)**: 사이드바 전체 차단 (사용자가 다른 메뉴로 이탈 방지)
- **편집 화면**: 사이드바 전체 차단 (면머리 편집 중 이탈 방지)

### 11.2 차단 구현

사이드바 영역 위에 반투명 오버레이를 배치하여 클릭을 차단합니다. 스포트라이트된 메뉴 항목만 오버레이에서 제외 (box-shadow 구멍).

### 11.3 뒤로 가기

- 브라우저 뒤로 가기는 허용 (사용자가 이전 페이지로 돌아갈 수 있음)
- 단, 투어 상태는 유지되므로 다시 앞으로 가면 투어가 재개

---

## 12. 진행 상태 저장 & 재개

### 12.1 상태 저장 위치

- **서버**: `WizardState` 테이블 (신규) — `companyUid`, `currentStep`, `completedSteps[]`, `updatedAt`
- **로컬 보조**: `localStorage` 캐시

### 12.2 재개 시나리오

- `/admin` 진입 시 매체 <5 + 진행 중인 wizard state 존재 → "이어서 진행하시겠습니까?" 모달
  - [이어서 진행] [처음부터 다시] [나중에]
- 사용자가 브라우저 닫거나 이탈 → 자동 저장 (현재 스텝 기준)
- 완료 시 wizard state 삭제

### 12.3 중단

- 플로팅 패널의 X 버튼 → "진행 상태가 저장됩니다. 나중에 이어서 할 수 있습니다." 확인 모달
- 진행 중 데이터는 이미 각 페이지에서 서버에 저장되므로 롤백 없음

---

## 13. 백엔드 API

### 13.1 마법사 실행 컨텍스트

투어는 **layout-ui(JWT 인증 컨텍스트)**에서 실행해야 합니다. 모든 admin/planner API 호출에 JWT 인증이 필요합니다.

### 13.2 기존 API 재사용 (변경 없음)

투어에서 호출하는 모든 기존 API는 JWT 인증 + requireAdmin/requirePlanner + requireCompanyScope 미들웨어를 통과합니다.

| 스텝 | 엔티티       | 엔드포인트                    | create 시그니처                    |
| ---- | ------------ | ----------------------------- | ---------------------------------- |
| 1    | 매체         | `POST /admin/media`             | `create(companyUid, dto)`            |
| 2    | 부서         | `POST /admin/dept`              | `create(companyUid, dto)`            |
| 2    | 사용자       | `POST /admin/user`              | `create(companyUid, dto)`            |
| 3    | 섹션         | `POST /admin/section`           | `create(companyUid, dto)`            |
| 3    | 판           | `POST /admin/edition`           | `create(companyUid, dto)`            |
| 3    | 지역         | `POST /admin/region`            | `create(companyUid, dto)`            |
| 3    | 광고지역     | `POST /admin/ad-region`         | `create(companyUid, dto)`            |
| 4    | 글꼴         | `POST /admin/font-info`         | `create(companyUid, dto, file?)`     |
| 4    | 색상         | `POST /admin/color-info`        | `create(companyUid, dto)`            |
| 4    | 면정보       | `POST /admin/page`              | `create(companyUid, dto)`            |
| 5    | 지면구조     | `POST /admin/page-struct`       | `create(companyUid, dto)`            |
| 6    | 광고규격     | `POST /admin/ad-info`           | `create(companyUid, dto)`            |
| 6    | 휴간일(배치) | `POST /admin/holiday/batch/public-holiday` | `batchCreateByPublicHoliday(companyUid, dto)` |
| 7    | 면머리       | `POST /planner/page-header`     | `create(companyUid, dto, userUid)`   |
| 8    | 주간계획     | `POST /planner/week-plan`       | `create(companyUid, dto)`            |
| 9    | 전송         | `POST /admin/output`            | `create(companyUid, dto)`            |

### 13.3 신규 API (투어 전용)

| 메서드   | 경로                     | 설명                                       |
| -------- | ------------------------ | ------------------------------------------ |
| `GET`    | `/admin/wizard/state`    | 현재 진행 상태 조회                         |
| `PUT`    | `/admin/wizard/state`    | 진행 상태 업데이트                         |
| `DELETE` | `/admin/wizard/state`    | 완료 시 상태 삭제                           |
| `GET`    | `/admin/wizard/progress`  | 항목별 개수 요약 (진행 감지 1-call API)     |

#### `/admin/wizard/progress` 응답 예시

```json
{
  "ok": true,
  "data": {
    "media": 1,
    "section": 4,
    "edition": 1,
    "region": 3,
    "adRegion": 2,
    "fontInfo": 2,
    "colorInfo": 4,
    "pageInfo": 5,
    "pageStruct": 1,
    "adInfo": 4,
    "holiday": 15,
    "pageHeader": 1,
    "pageTemplate": 0,
    "weekPlan": 20,
    "output": 0
  }
}
```

### 13.4 WizardState 테이블 스키마 (신규)

```prisma
model WizardState {
  uid            String      @id @default(uuid())
  companyUid     String      @unique
  currentStep    Int         @default(0)
  completedSteps String[]    @default([])
  createdAt      DateTime    @default(now())
  updatedAt      DateTime    @updatedAt
  company        CompanyInfo @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
}
```

---

## 14. 컴포넌트 구조

### 14.1 디렉토리 구조

```
apps/layout-ui/src/
├── components/
│   └── setup-tour/
│       ├── setup-tour.tsx           # 최상위 투어 오케스트레이터, 상태/스텝 관리
│       ├── spotlight.tsx            # box-shadow 스포트라이트 오버레이
│       ├── tour-panel.tsx            # 우측 하단 플로팅 패널
│       ├── tour-steps.ts            # 스텝 정의 (target, title, description, presets, detectCondition)
│       ├── preset-buttons.tsx       # 프리셋 버튼 영역
│       ├── use-tour-state.ts         # 투어 상태 + 진행 감지 훅
│       └── wizard-banner.tsx         # 편집기 페이지 안내 배너 (투어 진행 중 표시)
├── routes/
│   └── admin/
│       └── index.tsx                # 기존 + 매체 <5 감지 시 투어 시작
```

### 14.2 컴포넌트 관계

```
SetupTour (최상위)
  ├─ Spotlight (box-shadow 오버레이)
  ├─ TourPanel (우측 하단 플로팅)
  │    ├─ 스텝 정보 (번호, 제목, 설명)
  │    ├─ PresetButtons (현재 URL에 맞는 프리셋)
  │    └─ 네비게이션 (이전/건너뛰기/다음)
  └─ useTourState (상태 관리 + 폴링)
```

### 14.3 스텝 정의 타입

```tsx
type TourSubStep = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly spotlightTarget?: string;    // data-tour 속성값
  readonly expectedPath?: string;       // 예상 URL path
  readonly presets?: readonly PresetButton[];
  readonly detectCondition?: (progress: WizardProgress) => boolean;
  readonly blockSidebar: boolean;        // 사이드바 차단 여부
  readonly blockContent: boolean;       // 본문 차단 여부 (기본 false)
};

type PresetButton = {
  readonly label: string;
  readonly action: () => Promise<void>;
};

type TourStep = {
  readonly id: string;
  readonly title: string;
  readonly required: boolean;
  readonly subSteps: readonly TourSubStep[];
};
```

---

## 15. 기존 코드 수정 범위

### 15.1 data-tour 속성 추가

| 파일                        | 추가 속성                       | 대상                                                                                                        |
| --------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `admin.tsx`                   | `data-tour` on NavItem            | 사이드바 메뉴 항목들 (매체, 섹션, 판, 지역, 광고지역, 글꼴, 색상, 면정보, 지면구조, 광고규격, 휴간일, 전송) |
| `planner.tsx`                 | `data-tour` on NavItem            | 사이드바 메뉴 항목들 (면머리, 템플릿, 주간계획)                                                             |
| `admin/media/index.tsx`       | `data-tour="media-add-btn"`       | "매체 추가" 버튼                                                                                            |
| `admin/section/index.tsx`     | `data-tour="section-add-btn"`     | "섹션 추가" 버튼                                                                                            |
| `admin/edition/index.tsx`     | `data-tour="edition-add-btn"`     | "판 추가" 버튼                                                                                              |
| `admin/region/index.tsx`      | `data-tour="region-add-btn"`      | "지역 추가" 버튼                                                                                            |
| `admin/ad-region/index.tsx`   | `data-tour="ad-region-add-btn"`  | "광고지역 추가" 버튼                                                                                        |
| `admin/font-info/index.tsx`   | `data-tour="font-info-add-btn"`  | "글꼴 추가" 버튼                                                                                            |
| `admin/color-info/index.tsx`  | `data-tour="color-info-add-btn"` | "색상 추가" 버튼                                                                                            |
| `admin/page/index.tsx`        | `data-tour="page-add-btn"`       | "면정보 추가" 버튼                                                                                          |
| `admin/page-struct/index.tsx` | `data-tour="page-struct-add-btn"` | "지면구조 추가" 버튼                                                                                        |
| `admin/ad-info/index.tsx`     | `data-tour="ad-info-add-btn"`    | "광고규격 추가" 버튼                                                                                        |
| `admin/holiday/index.tsx`     | `data-tour="holiday-auto-btn"`   | "자동(공휴일)" 버튼                                                                                          |
| `admin/output/index.tsx`      | `data-tour="output-add-btn"`     | "전송 추가" 버튼                                                                                            |
| `planner/header/index.tsx`    | `data-tour="header-add-btn"`     | "면머리 추가" 버튼                                                                                          |
| `planner/weekly/index.tsx`    | `data-tour="weekly-add-btn"`     | "지면 추가" 버튼                                                                                            |

> 사이드바 메뉴는 `AppShell`의 `SidebarMenuButton`에 속성을 전달하는 방식으로 처리. 각 페이지의 "추가" 버튼은 기존 버튼에 `data-tour` 속성만 추가 (로직 변경 없음).

### 15.2 사이드바 버튼

`admin.tsx`에 "시스템 초기화" (Sparkles 아이콘) NavGroup을 최상단에 추가.

### 15.3 admin/index.tsx 수정

매체 <5 감지 시 투어 자동 시작 로직 추가.

### 15.4 수정 원칙

- 기존 컴포넌트 로직 변경 없음 (속성만 추가)
- `packages/layout-element/` 수정 없음
- 기존 Dialog/Editor 컴포넌트 재사용 (재구현 불필요)

---

## 16. 완료 기준

### 16.1 투어 완료 조건

- [ ] 매체 ≥ 1
- [ ] 섹션 ≥ 1
- [ ] 판 ≥ 1
- [ ] 지역 ≥ 1
- [ ] 광고지역 ≥ 1
- [ ] 글꼴 ≥ 1
- [ ] 색상 ≥ 1
- [ ] 면정보 ≥ 1
- [ ] 지면구조 ≥ 1
- [ ] 면머리 ≥ 1
- [ ] 주간계획 ≥ 1면 (최소 1요일)

### 16.2 건너뛰기 허용 (선택 스텝)

- 부서/사용자
- 광고규격
- 휴간일
- 템플릿 (안내만, 건너뛰기 가능)
- 전송

### 16.3 자동 시작 비활성화 조건

매체 ≥ 1 AND 섹션 ≥ 1 AND 글꼴 ≥ 1 AND 지면구조 ≥ 1 AND 면머리 ≥ 1 AND 주간계획 ≥ 1면

---

## 17. 구현 방법

### 17.1 구현 순서

1. **백엔드 — DB 스키마**: `WizardState` 모델 + `CompanyInfo` 역참조 → Prisma 마이그레이션
2. **백엔드 — DTO**: `packages/dto/src/wizard/`에 wizard schema 추가
3. **백엔드 — API**: `apps/api/src/modules/admin/wizard/` 신규 모듈 → `admin.route.ts` 마운트
4. **프론트 — data-tour 속성**: 사이드바 메뉴 + 각 페이지 "추가" 버튼에 속성 추가
5. **프론트 — 사이드바 버튼**: `admin.tsx`에 "시스템 초기화" NavGroup 추가
6. **프론트 — 투어 컴포넌트**: `StepperProps` + `Spotlight` + `TourPanel` + `SetupTour` 오케스트레이터
7. **프론트 — 스텝 정의**: `tour-steps.ts`에 11개 스텝 + 서브 단계 정의
8. **프론트 — 프리셋 버튼**: 각 스텝별 프리셋 버튼 구현
9. **프론트 — 면머리 자동 생성**: layout-element 접근 + paragraph box 주입
10. **프론트 — 진입점**: `admin/index.tsx` 매체 감지 + 투어 시작
11. **프론트 — 재개 모달**: 진행 상태 감지 → "이어서 진행" 모달
12. **검증**: `tsc --noEmit` + 각 스텝 동작 테스트

### 17.2 기술 스택

- **프론트엔드**: React 19 + TanStack Router + shadcn/ui (Base UI) + Tailwind 4
  - 스포트라이트: box-shadow 기반 자체 구현
  - 플로팅 패널: `fixed` 위치 div
  - 상태 관리: React Context (투어 범위)
- **백엔드**: Express + Prisma (DDD 구조)
  - `apps/api/src/modules/admin/wizard/` 신규 모듈
- **DTO**: `packages/dto/`에 WizardState 관련 schema 추가

### 17.3 주의 사항

- **`packages/layout-element/` 수정 금지** — `appendChildData` 호출은 외부 API 사용이므로 수정이 아님
- **기존 컴포넌트 로직 변경 금지** — `data-tour` 속성만 추가
- **`tsc --noEmit` 통과 필수** — strict 모드, `no-any`, explicit returns 준수
- **글꼴 업로드는 multipart/form-data** — 기존 페이지의 업로드 기능 사용
- **불변 필드 주의** — `mediaId`, `deptId`, `code`, `id`, `name` 등은 생성 후 변경 불가
- **Prisma 마이그레이션 필요** — `WizardState` 모델 추가 시 사용자 승인 필요

---

> 본 문서는 설계 완료 상태입니다. 구현 시작 시 위 순서대로 진행하며, 각 단계에서 `tsc --noEmit` 및 동작 테스트로 검증합니다.