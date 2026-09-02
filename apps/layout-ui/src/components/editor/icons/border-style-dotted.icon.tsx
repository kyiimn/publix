import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/** 점선 테두리 스타일 아이콘. 테두리 스타일 선택기에 사용. */
const BorderStyleDottedIcon = forwardRef<SVGSVGElement, IconProps>(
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
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="10" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="20" cy="12" r="1" fill="currentColor" stroke="none" />
    </svg>
  ),
);

BorderStyleDottedIcon.displayName = 'BorderStyleDottedIcon';

export { BorderStyleDottedIcon };