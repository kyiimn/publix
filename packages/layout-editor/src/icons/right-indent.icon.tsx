import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 우측 들여쓰기(rightIndent) 아이콘.
 *
 * 문단의 모든 줄 끝을 왼쪽으로 안쪽 배치하고 오른쪽 여백에서 안쪽을 가리키는
 * 화살표를 배치해 문단 전체 우측 들여쓰기를 나타낸다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <RightIndentIcon size={18} className="shrink-0 text-muted-foreground" />
 */
const RightIndentIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 우측 들여쓴 문단 줄 */}
      <path d="M3 6H13.5" />
      <path d="M3 12H13.5" />
      <path d="M3 18H13.5" />
      {/* 우측 들여쓰기 화살표 */}
      <path d="M21 12H16.5" />
      <path d="M18.5 10L16.5 12L18.5 14" />
    </svg>
  ),
);

RightIndentIcon.displayName = 'RightIndentIcon';

export { RightIndentIcon };

