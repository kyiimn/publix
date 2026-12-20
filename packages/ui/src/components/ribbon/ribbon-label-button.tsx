import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';

type RibbonLabelButtonProps = React.ComponentProps<'button'> & {
  /** size-4(16px) 아이콘 요소. */
  icon: React.ReactNode;
  /** 아이콘 오른쪽에 표시할 라벨. */
  label: string;
  /** 토글 상태. true면 어두운 채움(테두리 없음)으로 강조한다(Outlook 토글 규격). */
  active?: boolean;
  /** 하위 메뉴가 있는 버튼 — 라벨 오른쪽에 chevron-down 아이콘 표시. */
  chevron?: boolean;
};

/**
 * 리본 라벨 버튼 — 아이콘 + 라벨을 나란히 보여주는 22px 규격의 타이트 버튼.
 *
 * {@link RibbonLargeButton}(70px, 아이콘 위 라벨 아래)과 달리 1행(22px) 높이로
 * 아이콘(16px)과 라벨(11px)을 가로로 배치해 {@link RibbonGrid}의 2×2 배치에 쓴다.
 * `active`로 토글 강조를, `chevron`으로 드롭다운 버튼 표시를 지원한다.
 *
 * 마우스 클릭 시 포커스를 가져가지 않는다(mousedown `preventDefault`) —
 * 편집 영역의 포커스를 빼앗지 않기 위한 리본 규격 동작이다.
 * 키보드(Tab) 접근은 그대로 유지된다.
 *
 * @param props - {@link RibbonLabelButtonProps}
 * @returns 라벨 버튼 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonLabelButton icon={<BoldIcon />} label="굵게" active={isBold} onClick={toggleBold} />
 * <RibbonLabelButton icon={<FontIcon />} label="글꼴" chevron />
 * ```
 */
export function RibbonLabelButton({
  icon,
  label,
  active,
  chevron,
  onClick,
  disabled,
  className,
  onMouseDown,
  ...props
}: RibbonLabelButtonProps): React.ReactElement {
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
        'flex h-[22px] w-full shrink-0 cursor-pointer items-center gap-1 rounded-[4px] px-1.5 text-foreground',
        'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        'disabled:cursor-not-allowed disabled:opacity-45',
        active
          ? 'bg-ribbon-active text-foreground ring-1 ring-inset ring-ribbon-active-border'
          : 'hover:bg-ribbon-hover disabled:hover:bg-transparent',
        className,
      )}
      {...props}
    >
      <span className="flex shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span>
      <span className="text-[11px] leading-none">{label}</span>
      {chevron && <ChevronDown className="size-3 shrink-0 text-muted-foreground" />}
    </button>
  );
}
