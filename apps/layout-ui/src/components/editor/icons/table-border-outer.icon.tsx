import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 표 테두리 - 바깥쪽 아이콘.
 * 2x2 셀 그리드의 외곽 테두리만 강조. 내부 분할선은 흐리게.
 */
const TableBorderOuterIcon = forwardRef<SVGSVGElement, IconProps>(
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
      <rect x="3" y="3" width="18" height="18" rx="1" />
      <line x1="12" y1="3" x2="12" y2="21" strokeWidth={1} opacity={0.3} />
      <line x1="3" y1="12" x2="21" y2="12" strokeWidth={1} opacity={0.3} />
    </svg>
  ),
);

TableBorderOuterIcon.displayName = 'TableBorderOuterIcon';

export { TableBorderOuterIcon };