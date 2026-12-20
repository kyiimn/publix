import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';

type RibbonGroupProps = {
  /** 그룹 하단에 표시할 이름 (예: "테두리", "서체"). */
  label: string;
  children: React.ReactNode;
  className?: string;
};

/**
 * 리본 그룹 — Office 리본의 3행 그리드 컨테이너.
 *
 * 컨트롤 밴드(70px = 3행×22px + 2×간격2px)와 하단 그룹명(15px)으로 구성된다.
 * children은 서브 클러스터(RibbonStack/RibbonRow/RibbonGrid)를 가로로 나열하며,
 * 행은 위쪽부터 채워진다(Office 규칙: 행1→행2→행3, 미사용 행은 비운다).
 * 그룹 간 구분은 밴드 높이(70px)만의 우측 hairline이 담당하며(최신 Outlook 규격),
 * 하단 그룹명 행은 구분선 없이 이어진다.
 *
 * @param props - {@link RibbonGroupProps}
 * @returns 리본 그룹 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonGroup label="크기">
 *   <RibbonStack>
 *     <RibbonRow><span>W</span><RibbonUnitInput unit="mm" /></RibbonRow>
 *     <RibbonRow><span>H</span><RibbonUnitInput unit="mm" /></RibbonRow>
 *   </RibbonStack>
 * </RibbonGroup>
 * ```
 */
export function RibbonGroup({ label, children, className }: RibbonGroupProps): React.ReactElement {
  return (
    <div
      className={cn(
        'relative flex shrink-0 flex-col gap-0.5 px-2.5',
        'after:absolute after:right-0 after:top-1.5 after:h-[calc(100%-12px)] after:w-px after:bg-ribbon-divider',
        'last:after:hidden',
        className,
      )}
    >
      <div className="flex h-[70px] items-center gap-1.5">{children}</div>
      <div className="h-[15px] truncate text-center text-[10.5px] font-medium leading-[15px] text-muted-foreground">{label}</div>
    </div>
  );
}

type RibbonStackProps = {
  children: React.ReactNode;
  className?: string;
};

/**
 * 세로 행 스택(최대 3행) — Office 리본의 기본 세로 흐름.
 * 각 자식은 RibbonRow(22px)이며 행 간격은 2px.
 *
 * @param props - {@link RibbonStackProps}
 * @returns 세로 스택 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonStack({ children, className }: RibbonStackProps): React.ReactElement {
  return <div className={cn('flex flex-col gap-y-0.5 gap-x-2', className)}>{children}</div>;
}

type RibbonRowProps = {
  /** 행 내용. 생략하면 빈 행(22px)이 되어 2행 스택의 정렬용 더미로 쓸 수 있다. */
  children?: React.ReactNode;
  className?: string;
};

/**
 * 가로 1행(22px) — Office의 buttonGroup 가로 나열에 해당한다.
 * 토글 버튼 묶음(정렬 등)과 라벨+입력 쌍을 한 행에 놓는다.
 *
 * @param props - {@link RibbonRowProps}
 * @returns 행 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonRow({ children, className }: RibbonRowProps): React.ReactElement {
  return <div className={cn('flex h-[22px] items-center gap-2', className)}>{children}</div>;
}

type RibbonGridProps = {
  /** 컬럼 수 (예: 2×2 그리드면 2, 2×3 그리드면 3). */
  cols: number;
  children: React.ReactNode;
  className?: string;
};

/**
 * 토글 버튼 그리드(행 우선 채움) — 2×2, 2×3, 2×5 등 배치용.
 * 셀은 size-[22px] 버튼을 권장하며 셀 간격은 2px.
 *
 * @param props - {@link RibbonGridProps}
 * @returns 그리드 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonGrid cols={3}>
 *   <RibbonButton aria-label="위쪽">...</RibbonButton>
 *   {/* ... 6개 = 2행×3열 *\/}
 * </RibbonGrid>
 * ```
 */
export function RibbonGrid({ cols, children, className }: RibbonGridProps): React.ReactElement {
  return (
    <div
      className={cn('grid gap-x-2 gap-y-0.5', className)}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {children}
    </div>
  );
}

type RibbonSeparatorProps = {
  className?: string;
};

/**
 * 그룹 내부 서브 클러스터 사이의 세로 구분선.
 * 테두리 면 그리드와 스타일/색/굵기 스택 사이 등에 사용한다.
 *
 * @param props - {@link RibbonSeparatorProps}
 * @returns 세로 구분선 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonSeparator({ className }: RibbonSeparatorProps): React.ReactElement {
  return <div className={cn('mx-1 my-1 w-px self-stretch bg-ribbon-divider', className)} />;
}

type RibbonLargeButtonProps = React.ComponentProps<'button'> & {
  /** size-6 아이콘 요소. */
  icon: React.ReactNode;
  /** 아이콘 아래 라벨 (최대 2줄). */
  label: string;
  /** 토글 상태. true면 어두운 채움(테두리 없음)으로 강조한다(Outlook 토글 규격). */
  active?: boolean;
  /** 파괴적 동작(삭제 등) 여부 — destructive 색상 적용. */
  destructive?: boolean;
  /** 하위 메뉴가 있는 버튼 — 라벨 오른쪽에 chevron-down 아이콘 표시. */
  chevron?: boolean;
};

/**
 * 리본 대형 버튼 — 3행 전체를 차지하는 주요 기능 버튼(Office Paste 패턴).
 * 24px 아이콘 + 하단 라벨(11px, 13px 행높이)로 구성되며,
 * 라벨 높이는 내용에 맞게 유연하다(강제 2줄 없음, 최신 Outlook 규격).
 * chevron 있으면 라벨 오른쪽에 chevron-down 아이콘을 인라인으로 표시한다.
 *
 * 마우스 클릭 시 포커스를 가져가지 않는다(mousedown `preventDefault`) —
 * 편집 영역의 포커스를 빼앗지 않기 위한 리본 규격 동작이다.
 * 키보드(Tab) 접근은 그대로 유지된다.
 *
 * @param props - {@link RibbonLargeButtonProps}
 * @returns 대형 버튼 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonLargeButton icon={<Settings className="size-6" />} label="문서 설정" onClick={open} />
 * <RibbonLargeButton icon={<Paintbrush className="size-6" />} label="그리기" chevron onClick={open} />
 * ```
 */
export function RibbonLargeButton({
  icon,
  label,
  onClick,
  disabled,
  active,
  destructive,
  chevron,
  className,
  onMouseDown,
  ...props
}: RibbonLargeButtonProps): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      onMouseDown={(e: React.MouseEvent<HTMLButtonElement>): void => {
        e.preventDefault();
        onMouseDown?.(e);
      }}
      className={cn(
        'flex h-[68px] min-w-[50px] max-w-[96px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-[6px] px-1.5 text-foreground',
        'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        'disabled:cursor-not-allowed disabled:opacity-45',
        active
          ? 'bg-ribbon-active text-foreground ring-1 ring-inset ring-ribbon-active-border'
          : 'hover:bg-ribbon-hover disabled:hover:bg-transparent',
        destructive && 'text-destructive hover:text-destructive',
        className,
      )}
      {...props}
    >
      {icon}
      <span className="flex items-center gap-0.5 text-[11px] leading-[13px]">
        <span className="text-center">{label}</span>
        {chevron && <ChevronDown className="size-3 shrink-0" />}
      </span>
    </button>
  );
}
