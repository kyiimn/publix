import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 각도(angle) 아이콘 — 원점에서 뻗은 두 선분과 그 사이의 호.
 * 프레임 회전 각도 입력의 시각 표식으로 사용한다.
 */
const AngleIcon = forwardRef<SVGSVGElement, IconProps>(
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
      <line x1="4" y1="18" x2="20" y2="18" />
      <line x1="4" y1="18" x2="15" y2="7" />
      <path d="M 8 18 A 4 4 0 0 0 6.83 15.17" />
    </svg>
  ),
);

AngleIcon.displayName = 'AngleIcon';

export { AngleIcon };
