import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 행두걸침 — 없음 아이콘.
 *
 * 좌측 경계선(텍스트 영역의 왼쪽 끝)과 두 줄의 텍스트 라인, 그리고
 * 행두 구두점(。)으로 구성된다. "없음"은 구두점이 경계선 안쪽에
 * 머무는 상태 — 걸침이 꺼져 경계를 넘지 않는다.
 *
 * 행말걸침 계열(HangLineEnd*)의 좌우 미러링이며, 켬(반 걸침)
 * 아이콘과 구두점 위치만 다르다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <HangLineStartNoneIcon size={14} />
 */
const HangLineStartNoneIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 텍스트 라인 — 라인2는 구두점이 안쪽 공간을 차지해 짧다 */}
      <path d="M11 7H21" />
      <path d="M18.5 16H21" />
      {/* 행두 구두점 — 경계선 안쪽에 머무름 (걸치지 않음) */}
      <circle cx="15" cy="16" r="2.75" />
    </svg>
  ),
);

HangLineStartNoneIcon.displayName = 'HangLineStartNoneIcon';

export { HangLineStartNoneIcon };