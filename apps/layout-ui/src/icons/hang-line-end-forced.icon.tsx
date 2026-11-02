import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 행말걸침 — 강제 아이콘.
 *
 * 두 줄의 텍스트 라인과 우측 경계선(텍스트 영역의 오른쪽 끝), 그리고
 * 행말 구두점(。)으로 구성된다. "강제"는 행이 넘어가더라도 구두점을
 * 끌어올려 경계선 밖으로 완전히 돌출시키는 상태.
 *
 * 같은 계열의 없음(안)/표준(반 걸침) 아이콘과 구두점 위치만 다르며,
 * 없음 → 표준 → 강제 순서로 경계선 밖 돌출이 진행된다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <HangLineEndForcedIcon size={14} />
 */
const HangLineEndForcedIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 텍스트 라인 — 구두점이 밖으로 나가 라인2도 경계까지 가득 찬다 */}
      <path d="M3 7H13" />
      <path d="M3 16H13" />
      {/* 우측 텍스트 경계선 */}
      <path d="M15 4V20" />
      {/* 행말 구두점 — 경계선 밖으로 완전히 돌출 (강제 걸침) */}
      <circle cx="20" cy="16" r="2.75" />
    </svg>
  ),
);

HangLineEndForcedIcon.displayName = 'HangLineEndForcedIcon';

export { HangLineEndForcedIcon };