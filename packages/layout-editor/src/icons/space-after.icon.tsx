import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 문단 뒤 간격(spaceAfter) 아이콘.
 *
 * 위쪽에 배치된 문단 줄 아래쪽으로 향하는 화살표를 통해
 * 문단 뒤(아래쪽) 여백 간격을 나타낸다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <SpaceAfterIcon size={18} className="shrink-0 text-muted-foreground" />
 */
const SpaceAfterIcon = forwardRef<SVGSVGElement, IconProps>(
  ({ color = 'currentColor', size = 24, strokeWidth = 1.75, className, ...props }, ref) => (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      {/* 문단 줄 */}
      <path d="M3 3H21" />
      <path d="M3 7H21" />
      <path d="M3 11H15" />
      {/* 아래쪽 여백 화살표 */}
      <path d="M12 15V21" />
      <path d="M9.5 18.5L12 21L14.5 18.5" />
    </svg>
  ),
);

SpaceAfterIcon.displayName = 'SpaceAfterIcon';

export { SpaceAfterIcon };

