import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/** 이중선 스타일 아이콘. */
const BorderStyleDoubleIcon = forwardRef<SVGSVGElement, IconProps>(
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
      strokeLinecap="butt"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      <line x1="3" y1="9" x2="21" y2="9" />
      <line x1="3" y1="15" x2="21" y2="15" />
    </svg>
  ),
);

BorderStyleDoubleIcon.displayName = 'BorderStyleDoubleIcon';

export { BorderStyleDoubleIcon };
