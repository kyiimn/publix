import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/** 파선 테두리 스타일 아이콘. 테두리 스타일 선택기에 사용. */
const BorderStyleDashedIcon = forwardRef<SVGSVGElement, IconProps>(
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
      <line x1="3" y1="12" x2="10" y2="12" />
      <line x1="14" y1="12" x2="21" y2="12" />
    </svg>
  ),
);

BorderStyleDashedIcon.displayName = 'BorderStyleDashedIcon';

export { BorderStyleDashedIcon };