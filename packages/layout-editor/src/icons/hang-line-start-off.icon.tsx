import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 행두걸침 — 끔 아이콘.
 *
 * 켬(HangLineStartOnIcon)과 동일한 형태 위에 좌상→우하 사선을 그어
 * "끔" 상태임을 명확히 나타낸다. 리본 토글 버튼에서 true/false를
 * 시각적으로 구분하기 위한 오버레이 사선 표식이다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <HangLineStartOffIcon size={24} />
 */
const HangLineStartOffIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 좌측 텍스트 경계선 */}
      <path d="M9 4V20" />
      {/* 텍스트 라인 — 구두점이 밖으로 나가 라인2도 경계부터 가득 찬다 */}
      <path d="M11 7H21" />
      <path d="M11 16H21" />
      {/* 행두 구두점 — 경계선에 걸쳐 돌출 */}
      <circle cx="9" cy="16" r="2.75" />
      {/* 끔 표시 사선 — 좌상에서 우하로 이어지는 오버레이 */}
      <line x1="4" y1="4" x2="20" y2="20" />
    </svg>
  ),
);

HangLineStartOffIcon.displayName = 'HangLineStartOffIcon';

export { HangLineStartOffIcon };
