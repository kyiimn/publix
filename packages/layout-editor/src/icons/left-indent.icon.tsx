import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 좌측 들여쓰기(leftIndent) 아이콘.
 *
 * 문단의 모든 줄을 오른쪽으로 들여쓰고 왼쪽 여백에서 안쪽을 가리키는
 * 화살표를 배치해 문단 전체 좌측 들여쓰기를 나타낸다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <LeftIndentIcon size={18} className="shrink-0 text-muted-foreground" />
 */
const LeftIndentIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 좌측 들여쓰기 화살표 */}
      <path d="M3 12H7.5" />
      <path d="M5.5 10L7.5 12L5.5 14" />
      {/* 전체 들여쓴 문단 줄 */}
      <path d="M10.5 6H21" />
      <path d="M10.5 12H21" />
      <path d="M10.5 18H21" />
    </svg>
  ),
);

LeftIndentIcon.displayName = 'LeftIndentIcon';

export { LeftIndentIcon };

