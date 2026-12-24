# publix DESIGNS.md

publix 모노레포의 **단일 UI 설계·UX·UI 프로그래밍 표준 문서**다.
디자인 토큰, 컴포넌트 규격, UX 규칙, UI 구현 규칙을 모두 담는다.

> 이 문서 하나만 참조해도 새 프로젝트가 모든 합의된 UI 규칙을 재현할 수 있어야 한다.
> 값은 추측하지 않는다. 모든 구체 값은 소스에서 검증했다. 단일 진실 공급원(SSOT) 순서는 아래와 같다.

---

## 0. 문서 지위·적용 범위

### 0.1 SSOT 우선순위

충돌이 있으면 이 순서로 판정한다.

| 순위 | 대상 | 의미 |
| :--- | :--- | :--- |
| 1 | `packages/ui/src/theme.css` | 색·반경·밀도·리본 토큰의 유일한 정의. 값이 다르면 theme.css가 맞다. |
| 2 | `packages/ui` 컴포넌트 코드 | 실제 클래스·variant·size·동작의 최종 근거. |
| 3 | 이 문서(`DESIGNS.md`) | 토큰과 코드를 사람이 따를 수 있게 정리한 표준. 위 둘을 요약·해설한다. |

보조 문서:

- `packages/ui/RULES.md`: 패키지 저작 규칙(컴포넌트 추가, z-index, 밀도, CLI). 이 문서의 요약본이며 값이 다르면 theme.css와 이 문서가 우선.
- `RULES.md#ui`: 루트 컴포넌트 소유권 규칙. 상세는 이 문서.
- `packages/ui/AGENTS.md`: 패키지 구조·CLI·테마 흐름.

### 0.2 적용 범위

- 대상: `apps/cts/layout`, `apps/cts/system`, `apps/dtp/layout`, `apps/dtp/system` 및 모든 향후 앱.
- `packages/ui`(프리미티브), `packages/dtp/ui`(DTP 공용 admin 컴포지트), `packages/layout-editor`(편집기 예외 표준, 6장)을 포함한다.
- 앱 로컬 composite(도메인 다이얼로그, 컬럼 정의, 패널)는 이 표준을 **소비**한다. 재구현하지 않는다.

### 0.3 새 프로젝트 재현 원칙

새 프로젝트는 1장 부트스트랩을 그대로 수행하고, 2~4장 토큰·컴포넌트·5장 UX·7장 프로그래밍 규칙을 따른다.
편집기를 내장하면 6장 예외 표준을 추가로 따른다. 이 문서에 없는 값을 임의로 만들지 않는다.

---

## 1. 신규 프로젝트 부트스트랩 체크리스트

### 1.1 의존성

```jsonc
// app package.json
"dependencies": { "@publix/ui": "workspace:*" }
```

- React 19를 peer로 사용한다(`react`/`react-dom`은 앱이 제공).
- Tailwind 4는 `theme.css`가 import하므로 앱이 `tailwindcss`, `shadcn/tailwind.css`, `tw-animate-css`를 **직접 import하지 않는다**. `shadcn`, `tw-animate-css`는 `packages/ui` 의존성이다.

### 1.2 `src/index.css` 최소 구성

앱의 CSS는 아래 형태만 가진다. 일반 앱 예시(`apps/cts/system/src/index.css` 구조):

```css
/* 1) 공용 토큰 + 프레임워크 CSS 단일 진입점 */
@import "../../../packages/ui/src/theme.css";

/* 2) 공용 패키지 클래스 스캔 (누락 시 컴포넌트가 무스타일로 렌더) */
@source "../../../packages/ui/src";

/* 3) 폰트 (앱 관례: Wanted Sans Variable) */
@font-face {
  font-family: "Wanted Sans Variable";
  font-style: normal;
  font-display: swap;
  font-weight: 400 1000;
  src: url("./fonts/WantedSansVariable.woff2") format("woff2-variations");
}

/* 4) base 레이어 */
@layer base {
  [data-status="active"] {
    background-color: var(--sidebar-accent);
    color: var(--sidebar-accent-foreground);
    font-weight: 500;
  }
  body {
    font-family: "Wanted Sans Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    margin: 0;
    @apply bg-background text-foreground;
  }
  #root { min-height: 100vh; }
  * { @apply border-border outline-ring/50; }
  html { @apply font-sans; }
}
```

- `[data-status="active"]`는 Base UI가 활성 상태를 `data-status="active"`로 렌더하기 때문에 필요하다.
- `@font-face`의 family 이름은 `"Wanted Sans Variable"` 관례를 유지한다. 다른 폰트를 쓰면 family만 바꾸고 body fallback 스택은 유지한다.

편집기 호스트 앱(`apps/cts/layout`, `apps/dtp/layout`)은 한 줄씩 더 필요하다:

```css
@import "../../../packages/ui/src/theme.css";
@import "../../../packages/layout-editor/src/editor-overlays.css"; /* theme.css 직후 */
@source "../../../packages/ui/src";
@source "../../../packages/layout-editor/src"; /* 편집기 패키지 클래스 스캔 */
```

### 1.3 금지 사항

- 앱에 `components.json`을 만들지 않는다. shadcn CLI는 `packages/ui`에서만 실행한다.
- 앱에 `components/ui/` 디렉터리를 만들지 않는다. 모든 프리미티브는 `@publix/ui`에 있다.
- 앱 CSS에서 `:root`/`.dark` 토큰 블록을 재선언하지 않는다. `theme.css`가 단일 소스다.
- 앱 CSS에서 `@import "tailwindcss"`를 직접 넣지 않는다.
- 앱에서 `process.env`를 쓰지 않는다. Vite 클라이언트는 `import.meta.env`만 사용한다.

### 1.4 컴포넌트 추가 방법

| 작업 | 위치 | 명령/방법 |
| :--- | :--- | :--- |
| 레지스트리 프리미티브 추가 | `packages/ui` | `npx shadcn@latest add <component>` 후 `src/index.ts` 배럴 re-export |
| 프리셋/테마 변경 | `packages/ui` | `npx shadcn@latest apply --preset <code> --only theme` |
| 앱 도메인 composite | 앱 내부 | `@publix/ui` 프리미티브를 조합 |

- `apply`에 `--only theme`를 반드시 붙인다. 생략하면 감지된 모든 컴포넌트를 레지스트리 버전으로 재설치해 패키지 커스터마이징(`Select`의 `hiddenArrow`·`title`, `ContextMenu`의 `openOnHover` 등)을 덮어쓴다.

### 1.5 검증 루프

1. `pnpm tsc --noEmit`: `packages/ui` 그리고 **모든 소비 앱**에서 각각 실행.
2. `pnpm vitest run`: 관련 테스트.
3. 상호작용 컴포넌트(dialog, select, tooltip, menu)는 dev 서버 + 브라우저로 실동작 확인. 클래스가 빠졌다면 앱 `index.css`의 `@source`를 먼저 의심한다.

---

## 2. 디자인 토큰

`packages/ui/src/theme.css`가 유일한 정의다. 프리셋은 shadcn `base-lyra / stone` 계열에 Adobe Spectrum 2(InDesign풍) 팔레트를 얹은 형태다.

### 2.1 색상 토큰 (Light `:root` / Dark `.dark`)

| 토큰 | Light | Dark | 용도 |
| :--- | :--- | :--- | :--- |
| `--background` | `#EBEBEB` | `#1E1E1E` | 앱 캔버스 |
| `--foreground` | `#222222` | `#EBEBEB` | 기본 텍스트 |
| `--card` | `#F5F5F5` | `#2C2C2C` | 카드/패널 표면 |
| `--card-foreground` | `#222222` | `#EBEBEB` | 카드 텍스트 |
| `--popover` | `#FFFFFF` | `#323232` | 팝오버/메뉴/다이얼로그 표면 |
| `--popover-foreground` | `#222222` | `#F0F0F0` | 팝오버 텍스트 |
| `--primary` | `#1473E6` | `#378EF0` | 주 액센트(Spectrum blue) |
| `--primary-foreground` | `#FFFFFF` | `#FFFFFF` | primary 위 텍스트 |
| `--secondary` | `#E1E1E1` | `#3A3A3A` | 보조 표면 |
| `--secondary-foreground` | `#222222` | `#EBEBEB` | 보조 표면 텍스트 |
| `--muted` | `#EDEDED` | `#252525` | 음영 표면(테이블 헤더 등) |
| `--muted-foreground` | `#5C5C5C` | `#A8A8A8` | 보조/약한 텍스트 |
| `--accent` | `#E5E5E5` | `#3F3F3F` | hover/포커스 표면 |
| `--accent-foreground` | `#111111` | `#FFFFFF` | accent 위 텍스트 |
| `--destructive` | `#D7373F` | `#E34850` | 파괴적 액션/오류 |
| `--border` | `#D1D1D1` | `#3E3E3E` | 경계선 |
| `--input` | `#B5B5B5` | `#545454` | 입력 컨트롤 경계 |
| `--ring` | `#1473E6` | `#4B9CF5` | 포커스 링 |

상태 토큰(유일한 상태 색):

| 토큰 | Light | Dark | 비고 |
| :--- | :--- | :--- | :--- |
| `--success` | `#268E6C` | `#33AB84` | 성공 |
| `--success-foreground` | `#FFFFFF` | `#FFFFFF` | 성공 위 텍스트 |
| `--warning` | `#E68619` | `#F29423` | 경고 |
| `--warning-foreground` | `#222222` | `#1E1E1E` | 경고 위 텍스트 |
| `--info` | `#1473E6` | `#378EF0` | 정보(primary와 같은 파랑 계열) |
| `--info-foreground` | `#FFFFFF` | `#FFFFFF` | 정보 위 텍스트 |

차트 토큰(데이터 시각화 전용): `--chart-1` ~ `--chart-5`.

| 차트 | Light | Dark |
| :--- | :--- | :--- |
| `chart-1` | `#1473E6` | `#378EF0` |
| `chart-2` | `#E68619` | `#F29423` |
| `chart-3` | `#268E6C` | `#33AB84` |
| `chart-4` | `#D7373F` | `#EC5B62` |
| `chart-5` | `#8E65C7` | `#9D57F3` |

사이드바 토큰: `--sidebar`(`#EFEFEF`/`#252525`), `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`(`#FFFFFF`/`#323232`), `--sidebar-accent-foreground`, `--sidebar-border`(`#CACACA`/`#1A1A1A`), `--sidebar-ring`.

리본 토큰(MS Office Web / Fluent 2):

| 토큰 | Light | Dark |
| :--- | :--- | :--- |
| `--ribbon-shell` | `#F5F5F5` | `#252525` |
| `--ribbon-surface` | `#FFFFFF` | `#2F2F2F` |
| `--ribbon-border` | `#E0E0E0` | `#3F3F3F` |
| `--ribbon-hover` | `rgba(0,0,0,0.05)` | `rgba(255,255,255,0.08)` |
| `--ribbon-active` | `#EBF3FC` | `rgba(55,142,240,0.24)` |
| `--ribbon-active-border` | `#B4D6FA` | `rgba(75,156,245,0.55)` |
| `--ribbon-divider` | `#E0E0E0` | `#424242` |
| `--ribbon-shadow` | `0 2px 8px rgba(0,0,0,0.06), 0 0 1px rgba(0,0,0,0.08)` | `0 4px 12px rgba(0,0,0,0.35), 0 0 1px rgba(255,255,255,0.08)` |

### 2.2 상태 색 규칙 (중요)

- 상태 색은 **오직 시맨틱 상태 토큰**(`success`/`warning`/`info`/`destructive`)만 쓴다.
- raw Tailwind 팔레트 클래스(`bg-amber-500`, `text-emerald-600`, `text-green-600`, `bg-red-500` 등)는 **금지**한다.
- 수제 상태 칩은 `Badge`, 수제 배너는 `Alert`가 대체한다.
- 매핑 가이드: 성공/완료 → `success`, 경고/주의 → `warning`, 정보/안내 → `info`(또는 `default` Alert), 오류/삭제/위험 → `destructive`.

### 2.3 반경(radius) 스케일

`@theme inline`의 반경 토큰. base `--radius: 0.25rem`(4px, Spectrum 2 compact).

| 토큰 | 값 | 주 용도 |
| :--- | :--- | :--- |
| `sm` | `4px` | 버튼, 입력, 배지, 메뉴 아이템 (`rounded-sm`) |
| `md` | `6px` | 메뉴/셀렉트/Alert/Tabs 컨테이너 (`rounded-md`) |
| `lg` | `8px` | 카드, 팝오버, 토스트 (`rounded-lg`) |
| `xl` | `12px` | 다이얼로그/시트/AlertDialog (`rounded-xl`) |
| `2xl` | `16px` | 대형 표면(필요 시) |
| `3xl` | `20px` | 특수 |
| `4xl` | `24px` | 특수 |

역할 매핑 요약: 행/버튼/입력 `rounded-sm`, 카드 `rounded-lg`, 다이얼로그 `rounded-xl`, 메뉴/셀렉트 `rounded-md`, 리본 버튼 4/6/8px(6장).

### 2.4 그림자

| 역할 | 클래스 | 근거 |
| :--- | :--- | :--- |
| 다이얼로그/AlertDialog | `shadow-2xl` | `dialog.tsx`, `alert-dialog.tsx` |
| 팝오버 | `shadow-xl` | `popover.tsx` |
| 토스트 | `shadow-xl` | `toast.tsx` |
| 메뉴(Context/Dropdown)/셀렉트 | `shadow-lg` | `context-menu.tsx`, `dropdown-menu.tsx`, `select.tsx` |
| 툴팁 | `shadow-md` | `tooltip.tsx` |
| 카드 | `shadow-xs` | `card.tsx` |
| 입력/버튼(기본) | `shadow-2xs` | `input.tsx`, `button.tsx` |
| 편집기 플로팅 패널 | `shadow-lg` | `data-merge-panel.tsx`, `place-gun-panel.tsx` |
| 편집기 줌 바 | `shadow-sm` | `zoom-bar.tsx` |
| 리본 | `--ribbon-shadow` | `theme.css` |

### 2.5 타이포그래피

| 역할 | 규격 |
| :--- | :--- |
| 폰트 패밀리 | `"Wanted Sans Variable"` (+ 시스템 fallback) |
| 페이지 타이틀 | `text-2xl font-bold` |
| 섹션 제목 | `text-lg font-semibold` |
| 다이얼로그 제목 | `text-[length:var(--dialog-title-font)] font-semibold tracking-tight` |
| 레이블 | `text-[length:var(--label-font)] font-medium` |
| 다이얼로그 필드 보조/오류 | `text-xs` |
| 테이블 헤더 | `text-[length:var(--label-font)] font-semibold` |
| 컨트롤 폰트 | `text-[length:var(--control-font)]` |
| 편집기 마이크로 스케일 | 12px(`--control-font` compact), 11px(`text-[11px]`), 10px(`text-[10px]`), 9px(배지) |

폰트 웨이트 관례: 제목 `bold`/`semibold`, 레이블·테이블 헤더 `medium`/`semibold`, 본문 `normal`, 강조 버튼(default) `semibold`.

### 2.6 간격/레이아웃

- 관리/목록 페이지 컨테이너: `space-y-4 flex-1 flex flex-col overflow-hidden`.
- 페이지 헤더: `flex items-center gap-2` 안의 `<h1 className="text-2xl font-bold">`.
- 툴바/필터 바: `flex items-center gap-2`. 검색 입력은 `max-w-40`, 추가 버튼은 `ml-auto`.
- 폼 필드 그룹: `grid gap-2`(레이블 + 컨트롤 + 보조/오류). 일반 앱의 레이블은 `Label` 기본 `--label-font`을 사용하며 소비 화면에서 `text-xs`, `text-sm` 등 크기를 직접 지정하지 않는다.
- 폼 본문: `flex flex-col gap-4 py-2`(단일 컬럼), `grid grid-cols-2 gap-x-6 gap-y-4`(2컬럼 다이얼로그).
- 섹션 간격: 카드 `gap-(--card-spacing)`, 편집기 섹션 `p-2.5`.

---

## 3. 밀도(Density) 시스템

컨트롤 크기·폰트·간격은 **2단계 밀도 토큰**으로만 표현한다. `theme.css`가 SSOT다.

### 3.1 두 티어

| 티어 | 스코프 | 적용 영역 |
| :--- | :--- | :--- |
| **default** | `:root` | App / Admin / External 다이얼로그 (comfortable, `--control-h` 32px) |
| **compact** | `[data-density="compact"]` | LayoutEditor와 그 포털 오버레이 **전용** (`--control-h` 24px) |

### 3.2 토큰 전체 표

| 토큰 | default | compact |
| :--- | :--- | :--- |
| `--control-h` | `2rem` (32px) | `1.5rem` (24px) |
| `--control-h-sm` | `1.75rem` (28px) | `1.25rem` (20px) |
| `--control-h-xs` | `1.5rem` (24px) | `1.25rem` (20px) |
| `--control-h-lg` | `2.25rem` (36px) | `1.75rem` (28px) |
| `--control-px` | `0.75rem` (12px) | `0.5rem` (8px) |
| `--control-px-sm` | `0.625rem` (10px) | `0.375rem` (6px) |
| `--control-px-xs` | `0.5rem` (8px) | `0.25rem` (4px) |
| `--control-font` | `0.875rem` (14px) | `0.75rem` (12px) |
| `--control-font-sm` | `0.8125rem` (13px) | `0.6875rem` (11px) |
| `--label-font` | `0.8125rem` (13px) | `0.6875rem` (11px) |
| `--icon-size` | `1rem` (16px) | `0.875rem` (14px) |
| `--check-size` | `1rem` (16px) | `0.875rem` (14px) |
| `--dialog-p` | `1.25rem` (20px) | `1rem` (16px) |
| `--dialog-gap` | `1rem` (16px) | `0.75rem` (12px) |
| `--dialog-title-font` | `1rem` (16px) | `0.875rem` (14px) |
| `--table-head-h` | `2.25rem` (36px) | `1.75rem` (28px) |
| `--table-cell-px` | `0.75rem` (12px) | `0.625rem` (10px) |
| `--table-cell-py` | `0.5rem` (8px) | `0.25rem` (4px) |
| `--menu-item-py` | `0.375rem` (6px) | `0.25rem` (4px) |
| `--menu-item-px` | `0.625rem` (10px) | `0.5rem` (8px) |
| `--card-spacing-token` | `1.25rem` (20px) | `1rem` (16px) |

### 3.3 토큰 흐름과 전파 규칙

토큰은 CSS 변수이므로 DOM 상속된다. 문제는 **포털**이다. 다이얼로그/셀렉트/팝오버/메뉴/툴팁은 `document.body`로 포털되어, DOM 트리상 compact 스코프 밖에 놓인다.

- 포털을 렌더하는 컴포넌트는 `useDensity()`로 밀도를 해석해 포털 루트에 `data-density`를 찍는다.
- 인-트리 컨트롤은 CSS 변수를 그대로 상속받는다.
- compact 영역은 **`DensityProvider`와 DOM `data-density="compact"`를 둘 다** 설정해야 한다. Provider는 포털 해석용, DOM 속성은 인-트리 CSS 변수용이다.

```tsx
// compact 스코프 진입 (편집기 루트)
<DensityProvider density="compact">
  <div data-density="compact">...</div>
</DensityProvider>

// 포털 컴포넌트 내부 (자동)
const resolvedDensity = useDensity(density); // override ?? context
<div data-density={resolvedDensity}>...</div>
```

`DialogContent`, `AlertDialogContent`, `SheetContent`, `SelectContent`, `PopoverContent`, `TooltipContent`, `ContextMenuContent`, `DropdownMenuContent`가 이 패턴을 구현한다. 일부 컨트롤(`Button`, `Input`, `Textarea`, `Label`, `Checkbox`, `RadioGroupItem`, `Tabs`, `SelectTrigger`, `InputGroup`)은 `density` prop override를 받는다.

### 3.4 컴포넌트 동작

컴포넌트는 높이/폰트를 토큰으로만 표현한다. 예: Button 기본 `h-(--control-h)`, Input `h-(--control-h)`, TableHead `h-(--table-head-h)`. 밀도가 바뀌면 이 변수들이 바뀌어 자동으로 스케일된다. 컴포넌트에서 높이를 하드코딩하지 않는다.

---

## 4. 컴포넌트 규격

각 항목: 목적, variant/size, 사용 규칙, 예시. import는 항상 `@publix/ui` 배럴에서 한다.

### 4.1 Button

- variant: `default`(primary), `outline`, `secondary`, `ghost`, `destructive`, `link`.
- size: `default`(`h-(--control-h)`), `xs`(`--control-h-xs`, `--control-font-sm`, 아이콘 `size-3`), `sm`(`--control-h-sm`, `--control-font-sm`, 아이콘 `size-3.5`), `lg`(`--control-h-lg`, 아이콘 `size-4`), `icon`(`size-(--control-h)`), `icon-xs`(`size-3` 아이콘), `icon-sm`(`size-3.5`), `icon-lg`(`size-4`).
- 반경 `rounded-sm`, 폰트 `text-[length:var(--control-font)] font-medium`. default는 `font-semibold shadow-xs`.
- **destructive는 틴트형**: `border-destructive/30 bg-destructive/12 text-destructive hover:bg-destructive/20` (단색 빨강 채움 아님). dark는 `bg-destructive/20`.
- 높이/gap 오버라이드 금지. `className`은 레이아웃/위치 용도로만.

```tsx
<Button variant="destructive">삭제</Button>
<Button variant="outline">취소</Button>
<Button>저장</Button>
<Button variant="ghost" size="icon" aria-label="닫기"><XIcon /></Button>
```

푸터 순서 규칙: `[destructive 삭제 왼쪽 (mr-auto)] [outline 취소] [default 확인]`. gap/justify를 덮어쓰지 않는다. 제출 중에는 라벨을 `저장 중...`/`삭제 중...`으로 바꾸고 `disabled`.

### 4.2 Input / Textarea / UnitInput / Label

- Input: `h-(--control-h) rounded-sm border-input bg-popover px-(--control-px) text-[length:var(--control-font)] shadow-2xs`, `aria-invalid` 시 `border-destructive`.
- Textarea: `min-h-14`, `px-(--control-px) py-1.5`, `text-[length:var(--control-font)]`.
- Label: `text-[length:var(--label-font)] font-medium`. 일반 앱 화면은 `Label`의 기본 타이포그래피를 사용하며 크기 클래스로 덮어쓰지 않는다. 배치/폭 조정 클래스는 허용한다.
- 필드 해부: `Label(htmlFor=id)` + 컨트롤(`id`) + 보조(`text-xs text-muted-foreground`) + 오류(`text-xs text-destructive`).

```tsx
<div className="grid gap-2">
  <Label htmlFor="name">부서명 <span className="text-destructive">*</span></Label>
  <Input id="name" value={form.name} onChange={...} placeholder="부서명을 입력하세요" />
  {fieldErrors.name && <p className="text-xs text-destructive">{fieldErrors.name.join(', ')}</p>}
</div>
```

UnitInput(숫자 + 단위 + 증감): `value: number | null`, `onChange`, `unit`, `step`, `min`/`max`(blur/휠에서만 클램프), `maxDecimalDigits`, `showStepButtons`/`showStepButtons2`, `variant: 'default' | 'compact'`. 내부적으로 `InputGroup`을 쓴다.

### 4.3 Select

- `SelectTrigger`: `size="default"`(`h-(--control-h)`) / `size="sm"`(`h-(--control-h-sm)`), `rounded-sm border-input`.
- **SelectValue는 항상 레이블을 표시한다. raw value를 노출하지 않는다.**
  - 정적 옵션: `items` prop.
  - 동적 옵션: children 함수로 label 매핑.

```tsx
// 정적
<Select value={v} onValueChange={setV} items={items}>
  <SelectTrigger><SelectValue /></SelectTrigger>
  <SelectContent>{items.map(i => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}</SelectContent>
</Select>

// 동적
<Select value={mediaUid} onValueChange={setMediaUid}>
  <SelectTrigger>
    <SelectValue placeholder="매체를 선택하세요">
      {medias.find(m => m.uid === mediaUid)?.name ?? '매체를 선택하세요'}
    </SelectValue>
  </SelectTrigger>
  <SelectContent>{medias.map(m => <SelectItem key={m.uid} value={m.uid}>{m.name}</SelectItem>)}</SelectContent>
</Select>
```

### 4.4 Checkbox / RadioGroup / Switch / Slider / Toggle / ToggleGroup

- Checkbox: `size-(--check-size) rounded-[3px]`, 체크 시 `bg-primary text-primary-foreground`, indicator 아이콘 `size-3` stroke 2.75.
- RadioGroup / RadioGroupItem: `size-(--check-size) rounded-full`, checked 시 primary + 중앙 점.
- Switch: default `18.4×32px`, `size="sm"` `14×24px`. checked 시 `bg-primary`.
- Slider: 트랙 두께 4px, thumb `size-3.5`(`border-2 border-primary`).
- Toggle: `variant`(`default`/`outline`), `size`(`default`/`sm`/`lg`). pressed 시 `bg-ribbon-active ring-ribbon-active-border`.
- ToggleGroup / ToggleGroupItem: `multiple` 지원. 다중 선택 시 `value: string[]`.

controlled 사용 규칙:

```tsx
<Checkbox checked={form.isUse} onCheckedChange={(checked) => setForm(p => ({ ...p, isUse: checked === true }))} />

<ToggleGroup multiple value={selected} onValueChange={setSelected}>
  <ToggleGroupItem value="bold">굵게</ToggleGroupItem>
  <ToggleGroupItem value="italic">기울임</ToggleGroupItem>
</ToggleGroup>
```

- raw `<input type="checkbox">`를 쓰지 않는다. 항상 `Checkbox`/`RadioGroupItem`/`Switch`.
- 다중 선택 토글은 `multiple` + `value: string[]`로, 선택 상태를 시맨틱하게 표현한다.

### 4.5 Table / DataTable / DataTableColumnHeader / DataTablePagination

- TableHead: `h-(--table-head-h) bg-muted text-[length:var(--label-font)] font-semibold` (불투명 헤더). `h-6` 같은 높이 하드코딩 금지.
- TableCell: `px-(--table-cell-px) py-(--table-cell-py) text-[length:var(--control-font)]`.
- TableRow: hover `bg-accent/60`, 선택 `bg-primary/12`(dark `/20`).
- DataTable: sticky header(`sticky top-0 z-10 bg-muted`), 첫 컬럼 `pl-4`(헤더/바디 정렬), 빈 결과 `결과가 없습니다.`, `serverSide` 모드에서 `manualPagination`/`manualSorting`.
- DataTableColumnHeader: 정렬 드롭다운(오름차순/내림차순/숨기기).
- DataTablePagination: 페이지 크기 select(10/20/25/30/40/50), `전체 N개`(serverSide) 또는 `N / M 행 선택`.

```tsx
<DataTable
  columns={columns}
  data={data.items}
  serverSide
  total={data.total}
  pageCount={pageCount}
  sorting={sorting}
  onSortingChange={setSorting}
  pageIndex={page - 1}
  onPageIndexChange={handlePageIndexChange}
  pageSize={limit}
  onPageSizeChange={handlePageSizeChange}
  onRowDoubleClick={openEdit}
  onRowContextMenu={onRowContextMenu}
  toolbar={() => (/* 필터 바 */}
/>
```

### 4.6 Dialog / AlertDialog / Sheet

**폭 스케일(5단계)**: `sm / md / lg / 2xl / 4xl`. 기본 `DialogContent`는 `sm:max-w-sm`이고, `className`으로 덮는다.

| 폭 | 클래스 | 용도 |
| :--- | :--- | :--- |
| sm | `sm:max-w-sm` | 확인·단일 선택 (기본) |
| md | `sm:max-w-md` | 단일 컬럼 폼 |
| lg | `sm:max-w-lg` | 2컬럼 폼 |
| 2xl | `sm:max-w-2xl` | 목록·미리보기 |
| 4xl | `sm:max-w-4xl` | 전체 편집기 |

- 콘텐츠 토큰: `g-(--dialog-gap) rounded-xl border bg-popover p-(--dialog-p) text-[length:var(--control-font)]/relaxed shadow-2xl`.
- `DialogTitle`: `text-[length:var(--dialog-title-font)] font-semibold tracking-tight`.
- `DialogFooter`: `flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end`, 자식 버튼은 `*:data-[slot=button]:h-(--control-h) px-(--control-px)`(자동). footer에 별도 border/justify를 덧대지 않는다.
- **닫기 규칙**: 일반 비즈니스 앱 패턴을 따른다. 폼·생성/수정·상태 변경 다이얼로그는 `disablePointerDismissal`을 `Dialog` 루트에 설정하고 `showCloseButton={false}`로 둔다. 목록·검색·선택 픽커와 뷰어/미리보기 다이얼로그는 닫을 수 있게 두고 기본 X 버튼을 표시한다. 복합 화면은 사용자가 잃을 수 있는 변경이 있는지를 기준으로 분류한다.
- Base UI에서 `disablePointerDismissal`은 `Dialog` 루트에 준다. `DialogContent`의 동명 prop은 DOM 누출 방지용으로 흡수된다.

```tsx
<Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
  <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
    <DialogHeader>
      <DialogTitle>부서 추가</DialogTitle>
      <DialogDescription>새 부서를 생성합니다.</DialogDescription>
    </DialogHeader>
    <form id="dept-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">{/* fields */}</form>
    <DialogFooter>
      <DialogClose render={<Button variant="outline" />}>취소</Button>
      <Button type="submit" form="dept-form" disabled={submitting}>{submitting ? '저장 중...' : '저장'}</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>
```

- AlertDialog: `max-w-xs`/`sm:max-w-sm`, `rounded-xl shadow-2xl`. 되돌릴 수 없는 액션은 `<AlertDialogAction variant="destructive">`.
- Sheet: 다이얼로그 토큰을 그대로 미러(`p-(--dialog-p)`, `--dialog-title-font`, `useDensity()`). side `top/right/bottom/left`, `w-3/4 sm:max-w-sm`.

### 4.7 Alert

- variant: `default`(=info 파랑), `success`, `warning`, `destructive`.
- 구조: `Alert`(`role="alert"`) + `AlertTitle` + `AlertDescription`.
- 아이콘은 직접 `<svg>`(자식)로 넣는다. `[&>svg]:size-4`.
- 수제 배너를 대체한다.

```tsx
<Alert variant="destructive">
  <AlertTitle>저장 실패</AlertTitle>
  <AlertDescription>필드를 확인하세요.</AlertDescription>
</Alert>
```

### 4.8 Badge

- variant: `default`, `secondary`, `destructive`, `success`, `warning`, `info`, `outline`.
- 규격: `h-5 text-[11px] rounded-sm px-1.5 font-medium`.
- 수제 상태 칩을 대체한다.

```tsx
<Badge variant="success">완료</Badge>
<Badge variant="warning">대기</Badge>
```

### 4.9 Toast

- type: `success` / `error` / `warning` / `info` / `loading`.
- 색 매핑: `data-[type=...]`로 border/bg를 상태 토큰에서 합성(`success`/`error`→destructive/`warning`/`info`/`loading`). 아이콘도 타입별.
- 사용: `toast.add({ type, description, title? })`.
- `<Toaster />`를 앱 루트에서 **한 번** 마운트한다. 뷰포트 `z-100002`.
- 사용 정책:
  - `error` → 토스트.
  - `success` → 저장 성공과 긴 비동기 작업(동기화, 인쇄, 업로드 등) 완료에 표시한다. 다이얼로그를 닫는 동작과 함께 사용해도 된다.
  - 폼 내 오류 → `Alert`(인라인).
  - `warning`/`info` → 예약(꼭 필요할 때만).

```tsx
toast.add({ type: 'error', description: message });
```

### 4.10 Menu (ContextMenu / DropdownMenu)

- 컨테이너: `rounded-md border bg-popover p-1 shadow-lg`, `z-100000`.
- 아이템: `rounded-sm px-(--menu-item-px) py-(--menu-item-py) text-[length:var(--control-font)] gap-2`, focus `bg-accent`.
- destructive 아이템: `text-destructive`, focus `bg-destructive/10`.
- Checkbox/Radio 아이템은 동일한 px/py/폰트 토큰을 쓴다(`pr-7`로 표시자 공간 확보).
- shortcut: `ml-auto text-xs tracking-widest text-muted-foreground`.

**EditorContextMenu**(편집기 프로그래밍 방식 메뉴, `@publix/layout-editor`): shadcn `ContextMenu`는 `contextmenu` DOM 이벤트에 종속되어 코드로 위치를 지정해 열 수 없다. 삽입 직후 역할 선택, 요소 우클릭 등은 `EditorContextMenu`를 쓴다. 메뉴를 재구현하지 않는다.

```ts
type EditorContextMenuProps = {
  open: boolean;
  anchorRect: DOMRect | null;
  items: ContextMenuItemDescriptor[];
  onClose: () => void;
};

type ContextMenuItemDescriptor =
  | { type: 'item'; label: string; onSelect: () => void; destructive?: boolean; disabled?: boolean; shortcut?: readonly string[] }
  | { type: 'label'; label: string }
  | { type: 'separator' }
  | { type: 'submenu'; label: string; items: ContextMenuItemDescriptor[]; disabled?: boolean }
  | { type: 'radio'; label: string; checked: boolean; onSelect: () => void; disabled?: boolean };
```

- 앵커는 `new DOMRect(clientX, clientY, 0, 0)`로 만든다(페이지 패널의 셀 우클릭이 이 패턴).
- shortcut 토큰은 `Kbd`로 렌더된다. `'+'`는 조합 구분자, `'/'`는 대체 키 구분자(예: `['Delete', '/', 'Backspace']`).
- 눈금자 가이드 메뉴도 동일 토큰을 따른다.

```tsx
<EditorContextMenu
  open={menu !== null}
  anchorRect={menu !== null ? new DOMRect(menu.x, menu.y, 0, 0) : null}
  items={[
    { type: 'item', label: '페이지 삭제', destructive: true, onSelect: removePage },
    { type: 'separator' },
    { type: 'item', label: '페이지 설정...', onSelect: openSettings },
  ]}
  onClose={() => setMenu(null)}
/>
```

### 4.11 Tabs

- `TabsList`: `h-(--control-h-lg) p-0.5 rounded-md text-muted-foreground`(default), `variant="line"`은 border-b 밑줄형.
- `TabsTrigger`: `h-[calc(100%-1px)] rounded-sm px-(--control-px) text-[length:var(--control-font)] font-medium`, active `bg-popover font-semibold text-foreground shadow-2xs`.
- 편집기 사이드바 탭 바는 `h-8` 예외(6장).

### 4.12 Card / Kbd / Tooltip / Popover / Calendar / Breadcrumb / Skeleton

- Card: `rounded-lg border bg-card gap-(--card-spacing) py-(--card-spacing) shadow-xs`. `CardTitle` `text-sm font-semibold`.
- Kbd: `h-5 min-w-5 rounded-[3px] bg-muted text-[10px] font-medium`.
- Tooltip: `bg-foreground text-background rounded-md px-2.5 py-1 text-xs shadow-md`.
- Popover: `w-72 p-2.5` (구 안내 `p-2` 아님), `rounded-lg shadow-xl`.
- Calendar: `p-2`, 셀 24px(`--cell-size:--spacing(6)`), 요일 `text-[11px]`.
- Breadcrumb / Skeleton: 표준 import만. Skeleton은 로딩 자리표시.

### 4.13 Icon

- **Lucide React만** 사용한다. 별도 아이콘 라이브러리 금지.
- 역할별 크기:

| 역할 | 버튼 | 아이콘 |
| :--- | :--- | :--- |
| Button default | `h-(--control-h)` | `size-(--icon-size)`(16px) |
| Button xs/sm | `--control-h-xs`/`-sm` | `size-3`/`size-3.5` |
| Button lg | `--control-h-lg` | `size-4` |
| 편집기 패널 아이콘 버튼 | `size-6`(일부 `size-5`) | `size-3.5` |
| 편집기 툴 레일 | `size-8` | `size-4` |
| 편집기 줌 바 | `size-7` | `size-3.5` |
| 리본 소형 | `size-[22px]` | `size-4` |
| 리본 대형 | `h-[68px]` | `size-6` |

- 문서화된 예외(리본, 마이크로 배지) 밖의 임의 크기 금지.
- 아이콘 전용 버튼은 접근성 이름이 필요하다: `aria-label` 또는 `<span className="sr-only">`.

---

## 5. UX 규칙

### 5.1 파괴적 액션 시맨틱

- 되돌릴 수 없는 삭제/초기화/덮어쓰기는 `destructive`(Button variant 또는 `AlertDialogAction variant="destructive"`).
- 저장/실행/생성은 `default`.
- 예: 동기화 중 드라이버 삭제, 페이지 삭제, 사용자 삭제는 destructive.
- 확인이 필요한 파괴적 액션은 `AlertDialog`로 한 번 더 확인한다.

### 5.2 피드백 원칙

- 저장 성공: 성공 토스트를 표시한다. 저장 후 다이얼로그가 닫혀도 토스트를 함께 표시한다.
- 오류: `toast.add({ type: 'error', description })`.
- 페이지/폼 레벨 오류: 인라인 `Alert variant="destructive"`.
- 필드 오류: `text-xs text-destructive`.
- 보조 설명: `text-xs text-muted-foreground`.
- 로딩: 라벨을 `저장 중...` 등으로 바꾸고 `disabled`.
- 성공 토스트: 저장 성공과 긴 비동기 작업 완료에 표시한다.
- 오류에 대해서는 토스트와 인라인 오류로 같은 실패를 중복 보고하지 않는다.

### 5.3 다이얼로그 닫기·폭 규칙

4.6 참조. 폼·생성/수정·상태 변경은 외부 클릭 닫기를 비활성화하고 X를 숨긴다. 목록·검색·선택 픽커와 뷰어/미리보기는 닫을 수 있게 하고 X를 표시한다.

### 5.4 목록/관리 페이지 패턴

- 페이지 컨테이너: `space-y-4 flex-1 flex flex-col overflow-hidden`.
- 타이틀: `<h1 className="text-2xl font-bold">`.
- 툴바/필터: `flex items-center gap-2`, 검색 `max-w-40`, 추가 버튼 `ml-auto`.
- 검색은 `useDebouncedSearch`로 URL param과 동기화.
- DataTable + 앱 컬럼(`DataTableColumnHeader`). DTP 공용은 `@publix/dtp-ui`의 `deptColumns`/`userColumns`.
- 행 액션: `useCrudRowMenu`(`@publix/ui`)로 우클릭 편집/삭제 + 삭제 확인 다이얼로그 + `extraItems`. 더블클릭 편집. 삭제 확인 다이얼로그의 `mr-auto` destructive 버튼은 유지.
- 빈/로딩/오류: `Skeleton`(로딩), `Alert`(오류), 빈 결과는 DataTable 내장 `결과가 없습니다.` 또는 `role="status"` 안내.

```tsx
const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<DeptResponse>({
  subject: '부서',
  triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
  onEdit: (dept) => { setEditDept(dept); setDialogOpen(true); },
  onDelete: async (dept) => { await fetchApi(`/system/company/${companyUid}/dept/${dept.uid}`, { method: 'DELETE' }); await refreshData(); },
});

return (
  <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
    <h1 className="text-2xl font-bold">부서 관리</h1>
    {contextMenuWrapper((onRowContextMenu) => (
      <DataTable columns={columns} data={data.items} onRowContextMenu={onRowContextMenu} onRowDoubleClick={openEdit} /* ... */ />
    ))}
    {deleteConfirmDialog}
    <DeptDialog /* ... */ />
  </div>
);
```

### 5.5 선택/강조 상태 (통일)

| 상태 | 규칙 |
| :--- | :--- |
| DataTable 행 선택 | `bg-primary/12` (dark `/20`) |
| DataTable 행 hover | `bg-accent/60` |
| 메뉴 아이템 focus | `bg-accent text-accent-foreground` |
| 편집기 리스트/카테고리 선택 | `bg-primary/15 text-foreground font-medium` |
| 편집기 툴/줌 active | `bg-primary/15 text-primary` |
| 리본 active | `bg-ribbon-active ring-ribbon-active-border` |

다른 하이라이트 색 체계를 새로 만들지 않는다.

### 5.6 페이지/섹션 계층

- 페이지: `text-2xl font-bold`.
- 섹션: `text-lg font-semibold`.
- 다이얼로그 제목: `--dialog-title-font`.
- 테이블 헤더: `--label-font` semibold.
- 편집기 인스펙터 overline: `text-[11px] font-semibold uppercase tracking-wide`(6장).

### 5.7 접근성

- 레이블은 `htmlFor`/`id`로 연결한다.
- `Alert`는 `role="alert"`.
- 아이콘 전용 버튼은 `aria-label` 또는 `sr-only` 텍스트.
- 포커스 링: `focus-visible:ring-2 focus-visible:ring-ring/40`(프리미티브 기본). 제거하지 않는다.
- 잘못된 입력은 `aria-invalid`(프리미티브가 `aria-invalid:border-destructive` 처리).
- 토글 버튼은 `aria-pressed`, 탭은 `aria-selected`, 라디오/체크는 시맨틱 프리미티브 사용.

### 5.8 z-index 계층 정책

레이아웃 데이터의 z-index 규칙(`RULES.md#z-index`)과 별개로 UI 오버레이는 다음 계층을 지킨다.

| 계층 | z | 용도 |
| :--- | :--- | :--- |
| 레이아웃 데이터 | 0~90000 | 저장 데이터(`FrameData.zIndex` 등) |
| resize handle | 99999 | 편집기 리사이즈 핸들(`Z_INDEX_RESIZE_HANDLE`) |
| 일반 오버레이 | 100000 | dialog, popover, dropdown, tooltip, select, zoombar |
| 특수 오버레이 | 100001 | icon-combo popover, 에디터 로딩 오버레이 |
| 토스트 | 100002 | Toast 뷰포트 |

오버레이 z를 `z-50` 등으로 낮추지 않는다. 토스트는 항상 최상단이어야 한다.

### 5.9 토스트 사용 + 미저장 가드

- `<Toaster />`는 앱 루트에 1회.
- 편집기/폼 이탈 보호: `useUnsavedChangesGuard({ isDirty, isClosingRef?, title?, description?, proceedLabel?, cancelLabel? })`가 `ConfirmDialog`(ReactElement | null)를 반환한다. 반환값을 렌더한다.

```tsx
const [isDirty, setIsDirty] = React.useState(false);
const confirmLeave = useUnsavedChangesGuard({ isDirty });
return <>{editor}{confirmLeave}</>;
```

의도된 이탈(저장 후 이동, 취소) 직전에는 `isClosingRef.current = true`로 차단을 우회한다.

---

## 6. layout-editor 예외 표준

`packages/layout-editor`는 편집기 특성상 4장 표준에 **명시적 예외**를 둔다. 예외는 이 장에 한정하며, 일반 앱 UI로 확장하지 않는다.

### 6.1 compact 스코프 활성화

- 루트: `<DensityProvider density="compact">` + DOM `data-density="compact"` **둘 다**.
- 편집기는 자체 CSS를 거의 두지 않는다. 유일한 파일은 `src/editor-overlays.css`.
- 호스트 `src/index.css`는 `theme.css` 직후에 `@import ".../layout-editor/src/editor-overlays.css"`, 그리고 `@source ".../layout-editor/src"`를 포함해야 한다. 누락 시 parked 페이지 플레이스홀더·프레임 트리 플래시·DnD 삽입선 스타일이 무실현된다.

`editor-overlays.css` 내용(요약): parked 페이지 플레이스홀더(`[data-parked-page]`), 프레임 트리 변경 플래시(`[data-frame-tree-flash]` + `@keyframes frame-tree-flash`), DnD 삽입선(`[data-frame-tree-drop='before'|'after']`).

### 6.2 편집기 표면 규격표

| 표면 | 규격 |
| :--- | :--- |
| 패널 탭 바 | `h-8 bg-card`(예외), `text-xs`. 리본 탭과 같은 밑줄형: 칸막이·배경 상자 없음, active `font-semibold` + 하단 2px `primary` 밑줄, hover 밑줄 `muted-foreground/40`. 넘침(`…`)·접기는 오른쪽 끝 패널 아이콘 버튼 |
| 패널 외곽 패딩 | `p-2`(프레임 트리) / `p-3`(페이지) / `p-2.5`(인스펙터) |
| 섹션 헤더 | `text-xs font-medium text-muted-foreground` |
| 정보 계기판 | 상태 줄 `h-8 bg-card px-2.5 text-xs`(오른쪽 `단위 mm`), 칸 `grid grid-cols-2 gap-px bg-border` 안에 `bg-card px-2.5 py-2`, 칸 제목 `h-4 text-[11px] leading-4 text-muted-foreground` + 아이콘 `size-3.5`, 값 행 `h-4 items-center` + `text-xs leading-4 font-mono tabular-nums`. 모든 상태에서 칸 수와 높이를 유지하고 조작 중인 값은 `text-primary`. `내용` 섹션은 두 줄 높이(`h-4 leading-4 items-center` × 2 + `gap-y-1` = `36px`, 빈 안내 `h-9 leading-4`)를 고정한다. `면 규격` 요약 표는 320px 폭 내 가로 스크롤 방지를 위해 셀 `px-1`·행 머리글 `h-auto bg-transparent px-1 py-(--table-cell-py) font-normal`·`hover:bg-transparent` 예외를 둔다 |
| 인스펙터 overline | `text-[11px] font-semibold uppercase tracking-wide text-muted-foreground` |
| 접이식(Collapsible) 제목 | `text-xs font-semibold`, chevron `size-3.5` |
| 프로퍼티 레이블 | `text-xs w-20`(좌표는 `w-12`) |
| 폼 그리드(compact) | `grid grid-cols-2 gap-2` |
| 폼 그리드(form) | `grid grid-cols-2 gap-x-4 gap-y-2.5` |
| 컨트롤 높이 | 토큰(`--control-h`) 사용. `h-7` 오버라이드 금지(단, 명시적 `h-6` 마이크로 버튼은 예외) |
| 리스트 행 선택 | `bg-primary/15 text-foreground` |
| 패널 아이콘 버튼 | `size-6`(행 내부 `size-5`) + 아이콘 `size-3.5` |
| 플로팅 유틸 패널 | `w-64 border bg-card shadow-lg`, 헤더 `px-3 py-2 text-xs font-semibold`, 본문 `p-3` |
| 툴 레일 | `w-11 bg-card py-2`, 버튼 `size-8` + 아이콘 `size-4`, active `bg-primary/15 text-primary` |
| 줌 바 | `size-7` 버튼, `size-3.5` 아이콘, `shadow-sm` |
| 사이드바 경계선 | `PaneSash`: 표시 1px `bg-border`, 포인터 영역 8px, 호버 2px `primary/60`(지연 150ms), 드래그 2px `primary` |
| 접힌 사이드바 레일 | `w-11 bg-card`, 헤더 `h-8`, 버튼 `size-8` + 아이콘 `size-4`, 활성 `bg-primary/15 text-primary` |
| 다이얼로그 | 5단계 폭, 본문 `text-xs`, 레이블 `text-xs`, footer 기본 버튼. 별도 border/justify 덮지 않음 |
| 풀스크린 워크스페이스/목록 | `h-[80svh] w-[min(...)] p-0`, 헤더/footer `px-4 py-2` (문서화된 예외) |

### 6.3 리본 고정 스케일 예외

Office 리본은 토큰 밀도를 따르지 않고 **고정 픽셀 스케일**을 쓴다.

| 요소 | 값 |
| :--- | :--- |
| 소형 아이콘 버튼 | `size-[22px]`, 아이콘 `size-4`, `rounded-[4px]` |
| 라벨 버튼 | `h-[22px] rounded-[4px]`, 아이콘 `size-4`, 라벨 `text-[11px]` |
| 대형 버튼 | `h-[68px] min-w-[50px] max-w-[96px] rounded-[6px]`, 아이콘 `size-6`, 라벨 `text-[11px]` |
| 그룹 밴드 | `h-[70px]`, 그룹명 `h-[15px] text-[10.5px]` |
| 그룹 행 | `h-[22px]`, 스택 간격 2px |
| 탭 | `h-8 text-[13px]`, active `font-semibold` + 하단 2.5px 밑줄 |
| 토글 active | `bg-ribbon-active ring-1 ring-inset ring-ribbon-active-border` |

### 6.4 EditorContextMenu

4.10 참조. 편집기는 `renderContextMenuItems`(제거됨)를 쓰지 않는다. 호스트와 패널은 `@publix/layout-editor`의 `EditorContextMenu`를 직접 사용한다. 서브메뉴/radio/shortcut/disabled/destructive를 디스크립터로 표현한다.

### 6.5 호스트 임베딩 계약(요약)

호스트 앱 책임(상세는 `packages/layout-editor/AGENTS.md`, `docs/HOST_INTEGRATION.md`):

- 리소스 로더 등록(`EditorResourceRegistry.register`, `FontLoader`, `ColorRegistry`, `LayoutImageElement.urlLoader`).
- 패널 조립(`PanelRegistration[]`을 `LayoutEditor.panels`로).
- `onSavePattern`, `resolvePlaceGunItem`, `layoutSessionResolveWsUrl` 주입.
- 데이터 병합 시 `onMergeOutput`, `onReportOverset`, 선택적 `onSelectDataSource`.
- `@source "../../../packages/layout-editor/src"` + `@import ".../editor-overlays.css"` 포함.

---

## 7. UI 프로그래밍 규칙

### 7.1 SSOT와 소유권

- 모든 프리미티브는 `packages/ui`. 앱은 `@publix/ui` 배럴에서만 import한다. 딥 임포트(`@publix/ui/src/...`) 금지.
- 앱 로컬 `components/ui/` 금지. `components.json`은 `packages/ui`에만.
- 앱 composite(도메인 다이얼로그, 컬럼, 패널)는 앱에 남긴다.
- DTP 공용 admin CRUD(dept/user 다이얼로그·컬럼·포맷 헬퍼)는 `@publix/dtp-ui`. 제품 차이는 props로 파라미터화하고 `variant`로 통합하지 않는다.
- pass-through re-export shim 금지. 배럴은 자기 디렉터리의 모듈만 집계한다(`RULES.md#barrels`).

### 7.2 토큰 사용

- 시맨틱 토큰만 쓴다. 상태는 상태 토큰. raw 팔레트 클래스 금지.
- 앱 CSS에서 `:root`/`.dark` 재선언 금지. 앱 고유 토큰은 앱 CSS에 둘 수 있지만 theme 토큰을 중복 선언하지 않는다.
- 프리셋 관리 토큰(팔레트/반경)은 `shadcn apply --preset <code> --only theme`로만 바꾼다. ribbon/density/status 같은 프로젝트 전용 토큰은 `theme.css`에 수동 추가 가능. `--only` 없는 plain `apply` 금지.

### 7.3 크기/타이포 하드코딩 금지

- 프리미티브 높이/폰트를 덮지 않는다(`h-6`/`h-7`/`h-8`, `text-sm`/`text-xs`를 컨트롤에 직접).
- 기본 props/토큰을 쓴다. `className`은 레이아웃/위치(positional) 용도로만.
- raw 커스텀 컨트롤을 만들면 `h-(--control-h)`, `px-(--control-px)`, `text-[length:var(--control-font)]` 등 토큰을 쓴다.
- 문서화된 리본/마이크로 배지 예외 밖의 `text-[10px]`, `h-[22px]` 임의 값 금지.
- 매직 넘버, 인라인 hex 그림자 금지.

### 7.4 Dialog 규칙

4.6, 5.3 참조. 폭은 5단계, footer는 자동 자식 셀렉터, 폼은 dismissible 금지 + X 숨김.

### 7.5 폼 규칙

- 필드 해부(레이블 + 컨트롤 + 보조 + 오류)를 지킨다. 일반 앱 레이블은 `Label` 기본 크기를 사용하고 소비 화면에서 크기 클래스를 지정하지 않는다.
- controlled 상태를 쓴다. 오류/보조 텍스트 규격을 지킨다.
- 배너는 `Alert`.
- `exactOptionalPropertyTypes` 때문에 optional prop에 명시적 `undefined`를 넘기지 않는다. 조건부 spread를 쓴다: `{ ...(value !== undefined && { key: value }) }`.

### 7.6 새 컴포넌트 체크리스트

- 파일 kebab-case, 컴포넌트 PascalCase.
- Base UI(`@base-ui/react`) 백엔드. Radix 신규 추가 금지.
- `cva` variant + `cn()` 병합.
- 타입은 type-first(`type`), 확장 시에만 `interface`.
- 함수는 arrow-first, 컴포넌트는 `function` 선언 허용, 명시적 반환 타입.
- JSDoc `@param`/`@returns`/`@throws` (+ 분기 시 `@example`).
- `packages/ui/src/index.ts` 배럴 re-export, 이름 충돌 확인.
- variant/순수 로직 테스트.
- `pnpm tsc --noEmit`(패키지 + 모든 소비 앱), 상호작용 컴포넌트는 시각 확인.
- `any`/`@ts-ignore`/`console.log` 금지(`createLogger` from `@publix/core`), `import.meta.env` 사용.

### 7.7 검증 & PR 체크리스트

1. `packages/ui`에서 `pnpm tsc --noEmit`.
2. 모든 소비 앱(`apps/cts/layout`, `apps/cts/system`, DTP 앱)에서 `pnpm tsc --noEmit`.
3. `pnpm vitest run`.
4. 금지 패턴 grep: raw 팔레트 클래스, 딥 임포트, 하드코딩 높이/폰트 오버라이드.
5. lsp diagnostics clean.
6. 테스트를 삭제·약화하지 않는다.
7. 상호작용 컴포넌트 시각 확인.
8. 표준 변경 시 `packages/ui/RULES.md` + 이 문서 갱신.

### 7.8 Import 관례

- `packages/ui` 내부: 상대경로(`./button`, `../../lib/utils`). `@/` 금지.
- 앱 로컬: `@/` 앨리어스.
- 앱 → 패키지: `@publix/ui` 배럴.

### 7.9 DTP 공용 규약

- `@publix/dtp-ui`의 `DeptDialog`/`UserDialog`/`deptColumns`/`userColumns`/`formatDate`/`formatDateTime`/`formatCompanyRole`/`resolveSubmitError`를 쓴다.
- 두 앱 차이는 props(`sortMode`, `defaultRole`, `canManageAdmin`, `companyName`, `companyUid`, `deleteWarning`, `createDescription`, `nameFieldId`, `emailBeforeDept`, `showIsUseSeparator`)로 표현한다. 단일 variant로 합치지 않는다.
- 상세는 `packages/dtp/ui/AGENTS.md`.

---

## 8. 결정 기록 (D1~D13)

| ID | 결정 | 근거/상태 |
| :--- | :--- | :--- |
| D1 | 밀도 권위: theme.css 2단계(default/compact) 확정 | `theme.css` `:root` + `[data-density="compact"]` |
| D2 | 밀도 전파: `useDensity()` + 포털 루트 `data-density`; compact는 Provider + DOM 속성 둘 다 | `density-context.tsx`, 포털 컴포넌트 |
| D3 | 상태 토큰 `success`/`warning`/`info`(+foreground) 추가, 상태 색의 유일한 수단 | `theme.css` |
| D4 | 리본 고정 스케일 예외 승인(22/68/70px, radius 4/6/8) | `ribbon-*.tsx` |
| D5 | `Badge`/`Alert` 상태 인식 프리미티브 추가, 수제 칩/배너 대체 | `badge.tsx`, `alert.tsx` |
| D6 | 다이얼로그 5단계 폭 + footer 자식 셀렉터 + 폼 dismissible 금지 | `dialog.tsx` |
| D7 | 컨텍스트 메뉴 수렴: `EditorContextMenu` 표준, `renderContextMenuItems` 제거 | `editor-context-menu.tsx` |
| D8 | 중복 제거: `use-crud-row-menu`, media-pagination, DTP 공용 패키지 | `@publix/ui`, `@publix/dtp-ui` |
| D9 | 시스템 콘솔 패리티: row menu + toast 패턴 통일 | 시스템 route |
| D10 | 파괴적 시맨틱: destructive variant + AlertDialogAction | 5.1 |
| D11 | 편집기 오버레이 CSS 패키지 이동(`editor-overlays.css`) | `layout-editor/src` |
| D12 | 페이지 타이틀/컨테이너 표준화(`text-2xl font-bold` + `space-y-4 ...`) | 5.4 |
| D13 | 네이티브 컨트롤 마이그레이션(checkbox/table → 프리미티브) | 4.4, 4.5 |

---

## 9. 레퍼런스 파일 맵

| 경로 | 역할 |
| :--- | :--- |
| `packages/ui/src/theme.css` | 색·반경·밀도·리본 토큰 SSOT + 프레임워크 CSS import |
| `packages/ui/src/index.ts` | `@publix/ui` 유일 공개 배럴 |
| `packages/ui/RULES.md` | 패키지 저작 규칙(밀도·z-index·CLI·메뉴) |
| `packages/ui/AGENTS.md` | 패키지 구조·테마 흐름·CLI |
| `packages/ui/src/contexts/density-context.tsx` | `DensityProvider`, `useDensity` |
| `packages/ui/src/hooks/use-crud-row-menu.tsx` | 행 우클릭 편집/삭제 패턴 |
| `packages/ui/src/hooks/use-unsaved-changes-guard.tsx` | 미저장 이탈 가드 |
| `packages/ui/src/hooks/use-debounced-search.ts` | 검색 디바운스 |
| `packages/ui/src/components/ribbon/*` | 리본 프리미티브(고정 스케일) |
| `packages/layout-editor/src/editor-overlays.css` | 편집기 오버레이 CSS(parked/flash/drop) |
| `packages/layout-editor/src/components/context-menu/editor-context-menu.tsx` | `EditorContextMenu` + 디스크립터 타입 |
| `packages/layout-editor/AGENTS.md` | 편집기 호스트 계약·패널 레지스트리·피처 |
| `packages/layout-editor/docs/HOST_INTEGRATION.md` | 호스트 통합 상세(`@source`, 오버레이 import) |
| `packages/dtp/ui/AGENTS.md` | DTP 공용 admin 컴포지트·파라미터화 규칙 |
| `packages/dtp/ui/src/components/dept/dept-dialog.tsx` | 다이얼로그 표준 예시(md 폭) |
| `packages/dtp/ui/src/components/user/user-dialog.tsx` | 다이얼로그 표준 예시(lg 폭, 2컬럼) |
| `apps/cts/layout/src/index.css` | 편집기 호스트 CSS 예시(`@source`, 오버레이, base) |
| `apps/cts/system/src/index.css` | 일반 앱 CSS 예시 |
| `apps/dtp/layout/src/index.css` | DTP 편집기 호스트 CSS 예시 |
| `RULES.md#ui` / `RULES.md#z-index` / `RULES.md#select` | 루트 규칙 앵커 |
