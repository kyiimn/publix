import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 첫 줄 들여쓰기 / 내어쓰기(firstLineIndent) 아이콘.
 *
 * 첫 번째 텍스트 줄만 오른쪽으로 들여쓰고 그 앞을 가리키는 오른쪽 화살표를 배치해
 * 문단 첫 줄 들여쓰기/내어쓰기 조절을 나타낸다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <FirstLineIndentIcon size={18} className="shrink-0 text-muted-foreground" />
 */
const FirstLineIndentIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 첫 줄 들여쓰기 방향 화살표 */}
      <path d="M3 6H7.5" />
      <path d="M5.5 4L7.5 6L5.5 8" />
      {/* 들여쓴 첫 줄 */}
      <path d="M10.5 6H21" />
      {/* 후속 줄 */}
      <path d="M3 12H21" />
      <path d="M3 18H21" />
    </svg>
  ),
);

FirstLineIndentIcon.displayName = 'FirstLineIndentIcon';

export { FirstLineIndentIcon };

