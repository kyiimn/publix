import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/** 전체 테두리 아이콘. 네 변 모두 강조하여 표시. */
const BorderAllIcon = forwardRef<SVGSVGElement, IconProps>(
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
      <rect x="3" y="3" width="18" height="18" rx="2" />
    </svg>
  ),
);

BorderAllIcon.displayName = 'BorderAllIcon';

export { BorderAllIcon };