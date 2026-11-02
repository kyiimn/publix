import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 행두걸침 — 켬 아이콘.
 *
 * 좌측 경계선(텍스트 영역의 왼쪽 끝)과 두 줄의 텍스트 라인, 그리고
 * 행두 구두점(。)으로 구성된다. "켬"은 행두 구두점이 경계선에
 * 걸쳐 밖으로 돌출하는 상태.
 *
 * 행말걸침 계열(HangLineEnd*)의 좌우 미러링이며, 없음(안)
 * 아이콘과 구두점 위치만 다르다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <HangLineStartOnIcon size={14} />
 */
const HangLineStartOnIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 행두 구두점 — 경계선에 걸쳐 돌출 (걸침 켬) */}
      <circle cx="9" cy="16" r="2.75" />
    </svg>
  ),
);

HangLineStartOnIcon.displayName = 'HangLineStartOnIcon';

export { HangLineStartOnIcon };