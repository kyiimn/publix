import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 오른쪽 테두리 아이콘.
 *
 * 사각형 테두리 중 오른쪽 변만 강조하여 표시한다.
 * 테두리 주입 방향 버튼에 사용한다.
 */
const BorderRightIcon = forwardRef<SVGSVGElement, IconProps>(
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
      <line x1="21" y1="3" x2="21" y2="21" />
    </svg>
  ),
);

BorderRightIcon.displayName = 'BorderRightIcon';

export { BorderRightIcon };