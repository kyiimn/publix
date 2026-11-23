import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 문단 앞 간격(spaceBefore) 아이콘.
 *
 * 아래쪽에 배치된 문단 줄 위쪽으로 향하는 화살표를 통해
 * 문단 앞(위쪽) 여백 간격을 나타낸다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <SpaceBeforeIcon size={18} className="shrink-0 text-muted-foreground" />
 */
const SpaceBeforeIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 위쪽 여백 화살표 */}
      <path d="M12 9V3" />
      <path d="M9.5 5.5L12 3L14.5 5.5" />
      {/* 문단 줄 */}
      <path d="M3 13H21" />
      <path d="M3 17H21" />
      <path d="M3 21H15" />
    </svg>
  ),
);

SpaceBeforeIcon.displayName = 'SpaceBeforeIcon';

export { SpaceBeforeIcon };

