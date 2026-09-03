import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/** 테두리 지움 아이콘. 네 변이 끊어진 점선 사각형으로 표시. */
const BorderNoneIcon = forwardRef<SVGSVGElement, IconProps>(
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
      <rect x="3" y="3" width="18" height="18" rx="2" strokeWidth={1} opacity={0.3} />
    </svg>
  ),
);

BorderNoneIcon.displayName = 'BorderNoneIcon';

export { BorderNoneIcon };