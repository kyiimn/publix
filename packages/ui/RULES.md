# RULES.md — @publix/ui

본 파일은 `packages/ui`(공용 UI 프레임워크)의 컴포넌트를 추가·수정할 때 반드시 지켜야 할 규칙을 기록한다. 루트 코딩 표준([`../../RULES.md#code-standards`](../../RULES.md#code-standards))이 항상 우선 적용되며, 이 파일은 UI 패키지에 특화된 규칙을 다룬다.

---

## 컴포넌트 추가 규칙 {#add-component}

### 위치와 배럴

- **모든 UI 컴포넌트는 이 패키지에 추가한다.** 앱(`apps/cts/layout`, `apps/cts/system`)에 `components/ui/` 디렉터리를 만들거나 컴포넌트를 복사하는 것은 금지된다. 신규 UI 컴포넌트가 필요하면 `src/components/ui/<name>.tsx`에 만들고 `src/index.ts`에서 re-export한 뒤 `import { X } from '@publix/ui'`로 사용한다.
- 파일명은 kebab-case(`date-picker.tsx`), 컴포넌트명은 PascalCase(`DatePicker`) — 루트 네이밍 규칙 준수.
- **바럴 필수**: 새 심볼은 반드시 `src/index.ts`에 `export * from './components/ui/<name>'`로 노출한다. 배럴에 추가하지 않으면 앱에서 import할 수 없다.
- **export 이름 충돌 확인**: 추가 전에 기존 심볼과 이름이 겹치지 않는지 확인한다. 충돌 시 `export { A as B }` 방식으로 해소한다.

### Base UI 백엔드

- 이 패키지의 shadcn/ui 컴포넌트는 **Base UI(`@base-ui/react`)** 백엔드를 사용한다. Radix UI(`@radix-ui/react-*`) 프리미티브를 새 의존성으로 추가하지 않는다.
- 새 프리미티브가 필요하면 `@base-ui/react`의 해당 모듈을 사용하고, 없는 경우에만 사용자 승인 하에 대안을 논의한다.

### 컴포넌트 작성 규칙

- **props는 확장 가능하게**: 기존 컴포넌트(`Select`, `ContextMenu` 등)는 옵션을 더 많이 가진 쪽을 표준으로 삼는다. 기능을 제거하는 방향의 수정은 금지 — 소비 앱이 해당 옵션을 쓰고 있을 수 있다.
- **`cn()` 헬퍼 사용**: 조건부 클래스는 `../../lib/utils`의 `cn()`으로 병합한다. 문자열 연결 금지.
- **다국어 문자열**: 컴포넌트 내장 UI 텍스트(placeholder, 라벨)는 소비 앱이 전달하는 것이 원칙. 컴포넌트에 하드코따된 한국어/영어 문자열은 기본값(fallback)으로만 허용한다.
- **`date-fns/locale/ko`**: `date-picker`, `time-picker` 등 날짜 컴포넌트는 한국어 locale을 기본값으로 사용한다(현행 유지). locale을 prop으로 받게 확장하는 것은 허용.

### z-index 정책

- 오버레이 계열 컴포넌트(dialog, popover, dropdown, tooltip, select content)는 `z-100000`을 사용한다 — layout-ui 에디터의 리사이즈 핸들(`Z_INDEX_RESIZE_HANDLE = 99999`)보다 위에 렌더링되어야 하기 때문이다.
- **레이아웃 데이터의 z-index 규칙(`RULES.md#z-index`)과 충돌하지 않는다**: `100000`은 오버레이 UI 전용이며, `FrameData.zIndex` 등 저장 데이터에는 적용하지 않는다(레이아웃 데이터는 0~90000).
- 오버레이 z-index를 낮추는 수정(예: `z-100000` → `z-50`)은 금지 — 에디터 화면에서 오버레이가 핸들 아래로 파묻히는 버그가 재발한다.
- **알림(toast) 뷰포트는 `z-100002`를 사용한다** — 모든 오버레이(`z-100000`)와 특수 오버레이(`z-100001`: icon-combo popover, 에디터 로딩 오버레이)보다 위에서 렌더링되어야 하기 때문이다. 모달이 열려 있어도, 지면편집 화면의 zoombar가 떠 있어도 토스트는 최상단에 보여야 한다. 이 값을 낮추면 토스트가 모달 백드랍·zoombar 아래로 묻히는 버그가 재발한다.
- 토스트 내부의 `z-[calc(1000-var(--toast-index))]`는 뷰포트가 만든 스태킹 컨텍스트 **안에서의** 쌓임 순서다 — 뷰포트 자체의 z-index를 올려야 화면 전체 기준 순위가 올라간다.

### 변경 시 검증

- 컴포넌트 추가/수정 후: 이 패키지에서 `pnpm tsc --noEmit` → **소비 앱 모두**(`apps/cts/layout`, `apps/cts/system`)에서 `pnpm tsc --noEmit` → 앱 테스트 실행.
- prop 제거/이름 변경은 공개 API 변경이다 — 모든 소비 앱의 사용처를 검색(예: `lsp_find_references` 또는 grep)하여 호출부를 함께 수정한다.
- 상호작용 컴포넌트(dialog, select, tooltip)는 dev 서버 + 브라우저로 실동작 확인. CSS 클래스가 빠져있으면 소비 앱 `index.css`의 `@source` 지시어를 확인한다.

### 의존성 규칙

- 컴포넌트의 런타임 의존성은 이 패키지의 `package.json`에 선언한다. 앱이 직접 import하지 않는 한 앱 쪽 의존성은 추가하지 않는다.
- 새 의존성 추가는 루트 규칙에 따라 **사용자 승인 필요**.
- `react`, `react-dom`은 peerDependency — 패키지가 직접 고정하지 않는다.

---

## 컴팩트 밀도 스케일 {#density}

본 패키지의 모든 폼·액션·메뉴 컨트롤은 고밀도 업무용 데스크톱 앱(지면 편집기·시스템 관리)의 인스펙터 패널·툴바·리본에 맞춰 **Photoshop Dark UI 수준의 컴팩트 밀도**를 기본으로 한다. shadcn/ui 기본값(`h-8`/`py-2`/`text-sm`) 대신 아래 스케일을 따른다. 컴포넌트를 추가·수정할 때 이 스케일을 벗어난 크기를 도입하지 않는다.

| 티어 | 높이/셀 크기 | 폰트 | 수평 패딩 | 수직 패딩 | 내부 아이콘 | 주요 용도 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `xs` | `h-5` (20px) | `text-[11px]` | `px-1` | `py-0` | `size-3` | 초소형 인라인 액션·스텝 버튼 |
| `sm` / `compact` | `h-5` (20px) | `text-[11px]`~`text-xs` | `px-1.5` | `py-0` | `size-3` | 편집기 인스펙터·툴바·리본 |
| `default` | `h-6` (24px) | `text-xs` | `px-1.5` | `py-0` | `size-3.5` | 일반 폼·다이얼로그·필터바 기본값 |
| `lg` | `h-7` (28px) | `text-xs` | `px-2` | — | `size-3.5` | 강조 CTA 등 큰 컨트롤 |
| 메뉴/목록 행 | auto (`min-h-6`) | `text-xs` | `px-2` | `py-1` | `size-3.5` | `SelectItem`·`DropdownMenuItem`·`ContextMenuItem`·`CommandItem` |
| 아이콘 버튼 | `icon`=`size-6` · `icon-xs`/`icon-sm`=`size-5` · `icon-lg`=`size-7` | — | — | — | `size-3`/`size-3.5` | 아이콘 전용 버튼 |

핵심 컴포넌트 최종 스케일(소스 기준):

- **`Button`**: `default`=`h-6` · `sm`=`h-5` · `xs`=`h-5` · `lg`=`h-7` · `icon`=`size-6` · `icon-xs`/`icon-sm`=`size-5` · `icon-lg`=`size-7`. 기본 폰트 `text-xs`, 기본 SVG `size-3.5`.
- **`Input`**: `h-6 px-1.5 py-0 text-xs`, `file:h-4`.
- **`Select`**: 트리거 `data-[size=default]:h-6` · `data-[size=sm]:h-5`, `SelectItem` `py-1`.
- **`UnitInput`**: `default`=`h-6`, `compact`=`h-5 text-[11px]`(스텝 버튼 `icon-xs`).
- **`Tabs`**: `TabsList` `h-7 p-0.5`, `TabsTrigger` `px-1.5 py-0.5 text-xs`.
- **`Table`**: `TableHead` `h-7`, `TableCell` `px-2 py-1.5`.
- **`Textarea`**: `min-h-10 px-1.5 py-1`.
- **`Dialog`** `p-3 gap-3` · **`Popover`** `p-2 gap-2` · **`Toast`** `p-3 gap-2` · **`Calendar`** `p-1.5`(셀 24px).

하위 호환: 기존 컴포넌트의 props 시그니처(`variant`·`size`·`hiddenArrow` 등)는 변경·제거하지 않는다. 소비처가 `className`으로 높이를 덮어써도 `cn()`(tailwind-merge)이 충돌 없이 병합한다. 오버레이 컴포넌트의 `z-100000` 값은 절대 변경하지 않는다(위 z-index 정책 참조).

> **참고 — `layout-editor` 패널 탭 바**: `packages/layout-editor`의 `editor-sidebar.tsx` 패널 탭 바는 위 `TabsList h-7`보다 한 단계 큰 **`h-8`**(탭 바 컨테이너 고정 32px)을 사용한다(탭 라벨 가독성·오버플로 "···" 메뉴 여유 확보). `TabsList variant="line" p-0` + `TabsTrigger px-2.5 py-0 max-w-28` + 오버플로 `DropdownMenu`("···", `w-7`)로 조립한다.

---

## shadcn CLI 규칙

- **shadcn CLI는 이 패키지에서만 실행한다.** `components.json`은 `packages/ui`에만 존재하며, 앱에는 두어서도 안 되고 앱에서 CLI를 실행해서도 안 된다. 앱에서 CLI를 실행하면 앱 로컬 설정이 공용 패키지와 충돌한다.
- 컴포넌트 추가: `packages/ui`에서 `npx shadcn@latest add <component>` → barrel re-export 확인 → 전 앱 tsc.
- 테마/프리셋 변경: `packages/ui`에서 `npx shadcn@latest apply --preset <code> --only theme`.
- **`apply`에 `--only theme`를 생략하면 안 된다.** `--only` 없는 apply는 감지된 모든 컴포넌트를 레지스트리 버전으로 재설치하여, 패키지의 커스터마이징(`Select`의 `hiddenArrow`·`title`, `ContextMenu`의 `openOnHover` 등)을 덮어쓴다.
- **토큰 수동 편집 금지**: `:root`/`.dark`/`@theme inline` 블록은 `shadcn apply`로만 변경한다. 앱의 `index.css`에서 이 블록들을 재선언하는 것도 금지 — `packages/ui/src/theme.css`을 import해서 사용한다.
- CLI 탐지용 파일들(`components.json`, `vite.config.ts`, `src/theme.css`, `package.json`의 `tailwindcss`, tsconfig의 `@/*` paths)은 CLI가 동작하는 데 필요하므로 삭제하면 안 된다.

---

## 패키지 구조 규칙

- **배럴 단일 공개면**: 앱은 `@publix/ui`의 최상위 `src/index.ts`만 import한다. 내부 경로(`@publix/ui/src/components/ui/button` 같은 딥 임포트)는 금지 — 내부 구조가 자유롭게 바뀔 수 있으므로.
- **내부 임포트는 상대경로**: 패키지 내부 파일 간 import는 `./button`, `../../lib/utils` 상대경로만 사용한다. `@/` 앨리어스를 사용하지 않는다(패키지에는 앱의 앨리어스가 없다).
- **빌드 없음**: 이 패키지는 TS 소스로 직접 배포된다(`main: ./src/index.ts`). 별도 빌드/난독화 단계를 추가하지 않는다. 소비 앱의 Vite가 컴파일한다.

---

## 소비 앱 필수 설정

앱이 이 패키지를 사용하려면 다음 세 가지가 필요하다. 누락 시 조용히 깨진다:

1. **의존성**: 앱 `package.json`에 `"@publix/ui": "workspace:*"`.
2. **Tailwind 소스 스캔**: 앱 `src/index.css`에 `@source "../../../packages/ui/src";` 지시어. **이게 없으면 패키지 컴포넌트의 클래스가 CSS에서 사라진다** — tsc/vitest는 통과하지만 화면이 망가진다.
3. **테마 임포트**: 앱 `src/index.css`에 `@import "../../../packages/ui/src/theme.css";`. `theme.css`이 `tailwindcss`·`shadcn/tailwind.css`·`tw-animate-css`까지 모두 import하므로, **앱은 이 셋을 직접 import하지 않는다** (중복 import 금지). `shadcn`·`tw-animate-css`는 `packages/ui`의 의존성이다.

신규 앱이 이 패키지를 사용하기 시작할 때 위 세 항목을 반드시 확인한다. 앱에 `components.json`을 생성하거나 앱에서 shadcn CLI를 실행하지 않는다 — CLI는 `packages/ui`에서만 실행한다.