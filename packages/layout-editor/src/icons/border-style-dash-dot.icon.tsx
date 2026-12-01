import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/** 일점쇄선 테두리/선 스타일 아이콘. */
const BorderStyleDashDotIcon = forwardRef<SVGSVGElement, IconProps>(
  ({ color = 'currentColor', size = 24, strokeWidth = 2, className, ...props }, ref) => (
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
      <line x1="2" y1="12" x2="9" y2="12" />
      <line x1="12" y1="12" x2="13" y2="12" />
      <line x1="16" y1="12" x2="22" y2="12" />
    </svg>
  ),
);

BorderStyleDashDotIcon.displayName = 'BorderStyleDashDotIcon';

export { BorderStyleDashDotIcon };
