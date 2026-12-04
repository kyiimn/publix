# UI Compact Density & Padding Adjustment Plan (`@publix/ui` + `layout-editor` Panel Tabs)

## 1. 개요 및 목표

현재 `@publix/ui` (`packages/ui`)의 입력·선택·버튼·메뉴·탭 컴포넌트들은 일반 웹 애플리케이션(shadcn/ui 기본값) 기준의 패딩과 높이(`h-8` = 32px, `py-2` = 8px, `text-sm` = 14px)를 사용하고 있어, 고밀도 업무용 데스크톱 앱(`apps/cts/layout` 지면 편집기, `apps/cts/system` 시스템 관리 등)의 인스펙터 패널·툴바·폼 화면에서 불필요하게 큰 공간을 차지한다.

본 계획은 **Photoshop Dark UI 수준의 콤팩트한 업무용 앱 밀도**를 기준으로 **안 A (`default = h-7 / 28px`, `sm·compact = h-6 / 24px`)** 스케일을 `@publix/ui` 전반과 `packages/layout-editor` 패널 탭에 일관되게 적용하기 위한 구현 명세이다.

### 1.1 패키지 토폴로지 및 제약 사항
- **`@publix/ui` (`packages/ui`)**: `"main": "./src/index.ts"`로 TypeScript 소스를 직접 export한다. 별도 `dist/` 빌드 없이 하위 소비자(`packages/layout-editor`, `apps/cts/layout`, `apps/cts/system`)에 즉시 반영된다.
- **코딩 규칙**: `AGENTS.md` 및 `RULES.md` 준수 (`strict: true`, `type-first`, `arrow-first`, 기존 주석·공개 API·`z-index`·`rounded-none` 기조 유지).
- **하위 호환성**: 기존 컴포넌트의 props 시그니처(`variant`, `size`, `hiddenArrow` 등)는 변경하거나 제거하지 않는다. 기존 소비처가 `className="h-6 ..."` 등으로 직접 높이를 덮어쓴 경우에도 `cn()`(`tailwind-merge`)을 통해 충돌 없이 동작해야 한다.

---

## 2. 기준 크기 스케일 (Design Scale Contract)

모든 폼/액션/메뉴 컨트롤은 아래 4단계 높이·패딩·타이포그래피 기준을 따른다.

| 티어 | 높이 / 셀 크기 | 폰트 | 수평 패딩 | 수직 패딩 | 내부 아이콘 | 주요 용도 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`xs`** | `h-5` (20px) / `size-5` | `text-[11px]` | `px-1.5` | `py-0` | `size-3` (12px) | 초소형 인라인 액션, 스텝/보조 버튼 |
| **`sm` / `compact`** | `h-6` (24px) / `size-6` | `text-xs` (12px) | `px-1.5` (6px) | `py-0`~`py-0.5` | `size-3.5` (14px) | **편집기 인스펙터 패널, 툴바, 리본** (Photoshop 22~24px 수준) |
| **`default`** | `h-7` (28px) / `size-7` | `text-xs` (12px) | `px-2` (8px) | `py-0.5`~`py-1` | `size-3.5` (14px) | **일반 폼, 다이얼로그, 필터바 기본값** (기존 `h-8`에서 축소) |
| **`lg`** | `h-8` (32px) / `size-8` | `text-xs`~`text-sm` | `px-2.5` (10px) | `py-1` | `size-4` (16px) | 강조 CTA 버튼 등 예외적 큰 컨트롤 |
| **메뉴/목록 행** | auto (`min-h-6` 수준) | `text-xs` (12px) | `px-2` | **`py-1`** (4px) | `size-3.5` (14px) | `SelectItem`, `DropdownMenuItem`, `ContextMenuItem`, `CommandItem` (기존 `py-2`에서 절반 축소) |

---

## 3. 파일별 상세 수정 명세

### Phase 1: 기본 입력·버튼·선택 컨트롤 (`packages/ui/src/components/ui/`)

#### 1.1 `packages/ui/src/components/ui/button.tsx`
- **`buttonVariants` 기본 클래스**:
  - `text-sm` → `text-xs`
  - `[&_svg:not([class*='size-'])]:size-4` → `[&_svg:not([class*='size-'])]:size-3.5`
- **`size` variants**:
  - `default`: `"h-7 gap-1 px-2 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5"` (기존 `h-8 gap-1.5 px-2.5 ...`)
  - `xs`: `"h-5 gap-1 rounded-none px-1.5 text-[11px] has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 [&_svg:not([class*='size-'])]:size-3"` (기존 `h-6 ... px-2 text-xs`)
  - `sm`: `"h-6 gap-1 rounded-none px-1.5 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 [&_svg:not([class*='size-'])]:size-3.5"` (기존 `h-7 ... px-2.5`)
  - `lg`: `"h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-4"` (기존 `h-9 ...`)
  - `icon`: `"size-7"` (기존 `size-8`)
  - `"icon-xs"`: `"size-5 rounded-none [&_svg:not([class*='size-'])]:size-3"` (기존 `size-6`)
  - `"icon-sm"`: `"size-6 rounded-none [&_svg:not([class*='size-'])]:size-3.5"` (기존 `size-7`)
  - `"icon-lg"`: `"size-8 [&_svg:not([class*='size-'])]:size-4"` (기존 `size-9`)

#### 1.2 `packages/ui/src/components/ui/input.tsx`
- **`Input` className**:
  - `h-8` → `h-7`
  - `px-2.5 py-1` → `px-2 py-0.5`
  - `file:h-6` → `file:h-5`
  - `text-xs` / `md:text-xs` 유지

#### 1.3 `packages/ui/src/components/ui/input-group.tsx`
- **`InputGroup` className**:
  - `h-8` → `h-7`
  - `has-[>[data-align=block-end]]:[&>input]:pt-3` → `pt-2`
  - `has-[>[data-align=block-start]]:[&>input]:pb-3` → `pb-2`
- **`inputGroupAddonVariants`**:
  - 기본: `py-1.5` → `py-0.5`, `gap-2` → `gap-1`, `[&>svg:not([class*='size-'])]:size-4` → `size-3.5`
  - `inline-start`: `pl-2` → `pl-1.5`
  - `inline-end`: `pr-2` → `pr-1.5`
  - `block-start`: `px-2.5 pt-2 group-has-[>input]/input-group:pt-2 [.border-b]:pb-2` → `px-2 pt-1.5 group-has-[>input]/input-group:pt-1.5 [.border-b]:pb-1.5`
  - `block-end`: `px-2.5 pb-2 group-has-[>input]/input-group:pb-2 [.border-t]:pt-2` → `px-2 pb-1.5 group-has-[>input]/input-group:pb-1.5 [.border-t]:pt-1.5`
- **`inputGroupButtonVariants`**:
  - `xs`: `h-6` → `h-5`, `px-1.5` → `px-1`, `[&>svg:not([class*='size-'])]:size-3.5` → `size-3`
  - `"icon-xs"`: `size-6` → `size-5`
  - `"icon-sm"`: `size-7` → `size-6`
- **`InputGroupText`**:
  - `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`, `gap-2` → `gap-1`
- **`InputGroupTextarea`**:
  - `py-2` → `py-1`

#### 1.4 `packages/ui/src/components/ui/textarea.tsx`
- **`Textarea` className**:
  - `min-h-16` → `min-h-12`
  - `px-2.5 py-2` → `px-2 py-1`

#### 1.5 `packages/ui/src/components/ui/select.tsx`
- **`SelectTrigger`**:
  - `py-2 pr-2 pl-2.5` → `py-0.5 pr-1.5 pl-2`
  - `data-[size=default]:h-8 data-[size=sm]:h-7` → `data-[size=default]:h-7 data-[size=sm]:h-6`
  - `[&_svg:not([class*='size-'])]:size-4` → `[&_svg:not([class*='size-'])]:size-3.5`
  - `ChevronDownIcon` 클래스: `size-4` → `size-3.5`
- **`SelectLabel`**:
  - `px-2 py-2` → `px-2 py-1`
- **`SelectItem`**:
  - `py-2 pr-8 pl-2` → `py-1 pr-7 pl-2`
  - `[&_svg:not([class*='size-'])]:size-4` → `[&_svg:not([class*='size-'])]:size-3.5`
  - `ItemIndicator` 래퍼 `size-4` → `size-3.5`
- **`SelectScrollUpButton` / `SelectScrollDownButton`**:
  - `py-1` → `py-0.5`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`

#### 1.6 `packages/ui/src/components/ui/unit-input.tsx`
- **`InputGroup` 래퍼 (183~190행)**:
  - `showStepButtons ? '' : 'h-8'` / `showStepButtons2 ? '' : 'h-8'` → `'h-7'`
  - `variant === 'compact'` 블록:
    - `'h-7 text-xs'` → `'h-6 text-xs'`
    - `**:data-[slot=input-group-addon]:py-0.5 **:data-[slot=input-group-addon]:px-1` 유지 (필요 시 `pr-1` 보정)
- **`InputGroupInput` (218~219행)**:
  - `variant === 'compact' && 'text-xs h-6 py-0 px-0!'` (기존 `h-7` → `h-6`)
- **`showStepButtons` (194~207, 227~240행)**:
  - `variant === 'compact'`일 때 `InputGroupButton` 크기가 `h-6` 안에 깔끔히 들어가도록 `size={variant === 'compact' ? 'icon-xs' : 'icon-xs'}` (`icon-xs`가 `size-5` = 20px이므로 `h-6` = 24px 안에 중앙 정렬됨)
- **`showStepButtons2` (241~270행)**:
  - 상하 2단 버튼 높이: `variant === 'compact' ? 'text-[9px] h-3' : 'text-[9px] h-3.5'` (기존 `compact`가 `h-3.5` × 2 = 28px이라 `h-6` = 24px를 넘기지 않도록 `h-3` × 2 = 24px로 반전/정렬)

#### 1.7 `packages/ui/src/components/ui/opacity-input.tsx`
- **트리거 (`PopoverPrimitive.Trigger`)**:
  - `h-7 w-14 px-1.5` → `h-6 w-12 px-1 text-xs`
  - `focus-visible:ring-2` → `focus-visible:ring-1 focus-visible:ring-ring/50` (`Input`과 통일)
- **팝오버 (`PopoverPrimitive.Popup`)**:
  - `w-40 flex-col gap-2 p-2` → `w-36 flex-col gap-1.5 p-1.5`

#### 1.8 `packages/ui/src/components/ui/slider.tsx`
- **`SliderPrimitive.Track`**:
  - `data-horizontal:h-1` (`4px`) → `data-horizontal:h-[3px]`, `data-vertical:w-1` → `data-vertical:w-[3px]` (첨부 이미지의 얇은 트랙 비율)
- **`SliderPrimitive.Thumb`**:
  - `size-3` (12px) 유지 또는 `size-2.5` (10px), `after:-inset-2` → `after:-inset-1.5`, `rounded-full` 여부는 기존 `rounded-none` 디자인 시스템 일관성 유지를 위해 `rounded-none` 그대로 유지

---

### Phase 2: 날짜·시간 피커 및 달력 (`packages/ui/src/components/ui/`)

#### 2.1 `packages/ui/src/components/ui/date-picker.tsx`
- **트리거 `<Button>`**:
  - `className`에 `h-7 px-2 text-xs` 명시 (또는 `Button` `default`가 `h-7 text-xs`가 되므로 자동 반영; 아이콘만 `<CalendarIcon className="mr-1.5 size-3.5" />`로 축소)

#### 2.2 `packages/ui/src/components/ui/date-time-picker.tsx`
- **외부 래퍼**: `gap-2` → `gap-1.5`
- **트리거 `<Button>`**:
  - `<CalendarIcon className="mr-1.5 size-3.5" />`
- **하단 시간 입력 영역 (`border-t p-3`)**:
  - `border-t p-2`로 축소
  - 내부 `gap-2` → `gap-1.5`
  - 시/분 `<Input>`: `w-16` → `w-12 h-6 px-1 text-center`
  - 콜론 `<span>`: `text-sm` → `text-xs`
- **지우기 버튼**: `size="sm"` → `size="xs"` (`h-5` or `size="sm"` `h-6`)

#### 2.3 `packages/ui/src/components/ui/time-picker.tsx`
- **외부 래퍼**: `gap-2` → `gap-1.5`
- **시/분 `<Input>`**: `w-16` → `w-12 px-1 text-center` (높이는 기본 `h-7` 상속)
- **콜론 `<span>`**: `text-sm` → `text-xs`
- **지우기 버튼**: `size="sm"` (`h-6`) 또는 `size="xs"`

#### 2.4 `packages/ui/src/components/ui/calendar.tsx`
- **루트 `className`**:
  - `p-2 [--cell-size:--spacing(7)]` → `p-1.5 [--cell-size:--spacing(6)]` (셀 크기 28px → 24px)
- **간격/폰트**:
  - `months`: `gap-4` → `gap-3`
  - `month`: `gap-4` → `gap-2`
  - `dropdowns`: `text-sm` → `text-xs`
  - `caption_label`: `text-sm` → `text-xs`
  - `weekday`: `text-[0.8rem]` → `text-[11px]`
  - `week`: `mt-2` → `mt-1`
  - `week_number`: `text-[0.8rem]` → `text-[11px]`
  - `Chevron`: `size-4` → `size-3.5`

---

### Phase 3: 토글, 아이콘 콤보, 버튼 그룹 (`packages/ui/src/components/ui/`)

#### 3.1 `packages/ui/src/components/ui/toggle.tsx`
- **`toggleVariants` 기본**:
  - `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`
  - `focus-visible:ring-[3px]` → `focus-visible:ring-1`
- **`size` variants**:
  - `default`: `"h-7 min-w-7 px-2 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5"`
  - `sm`: `"h-6 min-w-6 rounded-none px-1.5 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 [&_svg:not([class*='size-'])]:size-3"`
  - `lg`: `"h-8 min-w-8 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2"`

#### 3.2 `packages/ui/src/components/ui/toggle-group.tsx`
- **`ToggleGroupItem`**:
  - `group-data-[spacing=0]/toggle-group:px-2` → `px-1.5`
  - Context 기본값 `spacing: 2` → `spacing: 1` (또는 기존 호출부 호환을 위해 `spacing = 2` 기본값 유지 여부 확인 — `spacing`이 `--spacing(var(--gap))`이므로 `spacing = 1` = 4px이 밀도에 적합)

#### 3.3 `packages/ui/src/components/ui/icon-combo.tsx`
- **트리거 (`PopoverPrimitive.Trigger`)**:
  - `size-7` → `size-6` (24px 정사각 콤팩트 트리거), `focus-visible:ring-2` → `focus-visible:ring-1 focus-visible:ring-ring/50`
- **팝업 그리드 옵션 버튼**:
  - `px-2 py-1.5` → `px-1.5 py-1`

#### 3.4 `packages/ui/src/components/ui/button-group.tsx`
- **`ButtonGroupText`**:
  - `px-2.5` → `px-2`, `gap-2` → `gap-1.5`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`

---

### Phase 4: 메뉴류 및 커맨드 (`packages/ui/src/components/ui/`)

#### 4.1 `packages/ui/src/components/ui/dropdown-menu.tsx`
- **`DropdownMenuLabel`**: `px-2 py-2` → `px-2 py-1`
- **`DropdownMenuItem`**: `px-2 py-2` → `px-2 py-1`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`
- **`DropdownMenuSubTrigger`**: `px-2 py-2` → `px-2 py-1`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`
- **`DropdownMenuCheckboxItem` / `DropdownMenuRadioItem`**: `py-2 pr-8 pl-2` → `py-1 pr-7 pl-2`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`

#### 4.2 `packages/ui/src/components/ui/context-menu.tsx`
- **`ContextMenuLabel`**: `px-2 py-2` → `px-2 py-1`
- **`ContextMenuItem`**: `px-2 py-2` → `px-2 py-1`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`
- **`ContextMenuSubTrigger`**: `px-2 py-2` → `px-2 py-1`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`
- **`ContextMenuCheckboxItem` / `ContextMenuRadioItem`**: `py-2 pr-8 pl-2` → `py-1 pr-7 pl-2`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`

#### 4.3 `packages/ui/src/components/ui/command.tsx`
- **`CommandInput`**:
  - `InputGroup` `h-8` → `h-7`, `SearchIcon` `size-4` → `size-3.5`
- **`CommandGroup`**:
  - `**:[[cmdk-group-heading]]:py-1.5` → `py-1`
- **`CommandItem`**:
  - `px-2 py-2` → `px-2 py-1`, `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`

---

### Phase 5: 탭 및 `layout-editor` 패널 탭 (`packages/ui` + `packages/layout-editor`)

#### 5.1 `packages/ui/src/components/ui/tabs.tsx`
- **`tabsListVariants`**:
  - `group-data-horizontal/tabs:h-8` → `group-data-horizontal/tabs:h-7`
  - `p-[3px]` → `p-0.5`
  - `line` variant: `"gap-0.5 bg-transparent"` (기존 `gap-1`)
- **`TabsTrigger`**:
  - `[&_svg:not([class*='size-'])]:size-4` → `size-3.5`
  - `focus-visible:ring-[3px]` → `focus-visible:ring-1`
  - `line` variant 하단 인디케이터 위치(`after:bottom-[-5px]`): `TabsList`가 `h-7`·`p-0.5`로 줄어들므로 `after:bottom-[-3px]` (또는 `p-0`인 경우 `after:bottom-0`가 되도록 검토)

#### 5.2 `packages/layout-editor/src/components/pane/editor-sidebar.tsx`
- **패널 탭 바 (147~158행)**:
  - 현재:
    ```tsx
    <TabsList variant="line" className="h-auto w-full justify-start overflow-x-auto rounded-none border-b border-b-border p-0">
      {visiblePanels.map((panel) => (
        <TabsTrigger key={panel.key} value={panel.key} className="max-w-20">
          {panel.label}
        </TabsTrigger>
      ))}
    </TabsList>
    ```
  - 변경안 (첨부 이미지의 Photoshop 패널 탭 바 형태):
    - `TabsList`: `h-6 w-full justify-start overflow-x-auto rounded-none border-b border-b-border bg-muted/40 p-0 gap-0` (고정 `24px` 높이)
    - `TabsTrigger`: `h-full flex-none px-2 py-0 text-xs max-w-24 data-active:bg-background data-active:text-foreground after:bottom-0` (탭이 전체 너비를 억지로 균등 분할하지 않고 콘텐츠 크기에 맞게 촘촘히 붙으며, 활성 탭이 배경+하단 인디케이터로 명확히 구분됨)

---

### Phase 6: 컨테이너, 테이블, DataTable, 사이드바, 토스트 (`packages/ui`)

#### 6.1 `packages/ui/src/components/ui/popover.tsx`
- **`PopoverContent`**: `gap-2.5 p-2.5` → `gap-2 p-2`
- **`PopoverTitle`**: `text-sm font-medium` → `text-xs font-medium`

#### 6.2 `packages/ui/src/components/ui/dialog.tsx`
- **`DialogContent`**: `gap-4 p-4` → `gap-3 p-3`
- **닫기 버튼 (`DialogPrimitive.Close`)**: `size="icon-sm"` 유지 (이번 변경으로 `size-6`이 되어 적절함)

#### 6.3 `packages/ui/src/components/ui/table.tsx`
- **`TableHead`**: `h-10 px-2` → `h-8 px-2` (테이블 헤더 40px → 32px)
- **`TableCell`**: `p-2` → `px-2 py-1.5`

#### 6.4 `packages/ui/src/components/data-table/`
- **`data-table.tsx` (318, 323행)**:
  - `<table className="w-full caption-bottom text-xs">` (기존 `text-sm`)
  - `<TableHead ... className={cn(..., 'h-7', ...)}>` (기존 `h-8`)
- **`data-table-pagination.tsx` (43, 67, 74, 77, 84, 94, 104, 114행)**:
  - `<SelectTrigger className="h-7 w-16">` (기존 `h-8 w-17.5`)
  - 텍스트들 `text-sm` → `text-xs` (`행 수`, `페이지` 표시, 선택 카운트)
  - 페이지 이동 `<Button>`: `size="icon"`이 `size-7`이 되므로 하드코딩된 `size-8` 제거 (또는 `size-7`로 교체)
- **`data-table-view-options.tsx` (24~26행)**:
  - `size="sm"` 유지하고 하드코딩된 `h-8` 제거 → `h-6` 또는 `h-7` 자연 적용

#### 6.5 `packages/ui/src/components/ui/sidebar.tsx`
- **`SidebarInput` (326행)**: `h-8` → `h-7`
- **`SidebarGroupLabel` (403행)**: `h-8` → `h-7`, `[&>svg]:size-4` → `size-3.5`
- **`sidebarMenuButtonVariants` (478~490행)**:
  - `default: "h-7 text-xs"`, `sm: "h-6 text-xs"`, `lg: "h-10 text-xs ..."`
  - `p-2` → `px-2 py-1.5`, `[&_svg]:size-4` → `size-3.5`
- **`SidebarMenuSkeleton` (616행)**: `h-8` → `h-7`

#### 6.6 `packages/ui/src/components/ui/toast.tsx`
- **`ToastContent` (78행)**: `p-4 gap-3` → `p-3 gap-2`
- **`ToastTitle` (90행) / `ToastDescription` (103행)**: `text-sm` → `text-xs`

---

## 4. 구현 시 주의사항 및 호환성 체크

1. **기존 `className` 덮어쓰기 확인**:
   - `packages/layout-editor/src/components/pane/` (`frame-style-inspector-pane.tsx`, `text-style-inspector-pane.tsx`, `page-pane.tsx` 등)에는 이미 `className="h-6 ..."`이 하드코딩되어 있는 곳이 있다. `tailwind-merge`(`cn`)에 의해 정상 동작하지만, 수정 후 UI가 깨지지 않는지 확인한다.
2. **하위 앱 다이얼로그/폼의 레이아웃 깨짐 확인**:
   - `Button` 기본 폰트가 `text-sm` → `text-xs`로 바뀌고, `Input`/`Select` 높이가 `h-8` → `h-7`로 줄어든다. 기존에 `h-8`에 맞춰 수직 정렬(`items-center` 없이 고정 `mt-*` 등)을 해둔 곳이 있다면 조정 대상이 될 수 있다.
3. **`z-index` 절대 보존**:
   - `SelectContent`, `DropdownMenuContent`, `ContextMenuContent`, `PopoverContent`, `DialogOverlay`, `DialogContent`의 `z-100000` / `z-100001` 값은 편집기 캔버스 위 오버레이를 위해 의도된 값이므로 절대 변경하지 않는다.

---

## 5. 검증 계획 (Verification Contract)

구현 완료 후 아래 명령을 실행하여 타입 체크 및 테스트 통과를 확인한다.

1. **TypeScript 타입 체크 (`tsc --noEmit`)**:
   - `packages/ui`: `pnpm tsc --noEmit`
   - `packages/layout-editor`: `pnpm tsc --noEmit`
   - `apps/cts/layout`: `pnpm tsc --noEmit`
   - `apps/cts/system`: `pnpm tsc --noEmit`
2. **단위/컴포넌트 테스트 (`vitest`)**:
   - `packages/ui`: `pnpm vitest run`
   - `packages/layout-editor`: `pnpm vitest run src/components/pane/`
3. **핵심 확인 항목**:
   - `packages/layout-editor` 패널 탭(`editor-sidebar.tsx`)이 `h-6` 고정 높이로 렌더링되고 활성 탭 전환이 정상 동작하는지 확인
   - `UnitInput` `default`(`h-7`) 및 `compact`(`h-6`)에서 `showStepButtons` / `showStepButtons2` 버튼이 컨테이너 밖으로 넘치지 않는지 확인
   - `DatePicker` / `DateTimePicker` / `TimePicker`에서 날짜/시간 선택 및 초기화("지우기") 동작이 정상인지 확인
