import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 행말걸침 — 표준 아이콘.
 *
 * 두 줄의 텍스트 라인과 우측 경계선(텍스트 영역의 오른쪽 끝), 그리고
 * 행말 구두점(。)으로 구성된다. "표준"은 구두점이 행말에 걸리면
 * 경계선에 걸쳐 밖으로 돌출하는 상태 — 반쯤 걸친다.
 *
 * 같은 계열의 없음(안)/강제(완전히 밖) 아이콘과 구두점 위치만 다르며,
 * 없음 → 표준 → 강제 순서로 경계선 밖 돌출이 진행된다.
 * 없음은 라인2가 짧지만(구두점이 안쪽 공간 차지), 표준/강제는
 * 구두점이 밖으로 나가 라인2가 경계까지 가득 찬다 — 라인 길이가
 * 버튼 렌더 크기(14px)에서의 2차 구분 단서가 된다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <HangLineEndStandardIcon size={14} />
 */
const HangLineEndStandardIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 텍스트 라인 — 구두점이 밖으로 걸쳐 라인2도 경계까지 가득 찬다 */}
      <path d="M3 7H13" />
      <path d="M3 16H13" />
      {/* 우측 텍스트 경계선 */}
      <path d="M15 4V20" />
      {/* 행말 구두점 — 경계선에 걸쳐 반쯤 돌출 (표준 걸침) */}
      <circle cx="15" cy="16" r="2.75" />
    </svg>
  ),
);

HangLineEndStandardIcon.displayName = 'HangLineEndStandardIcon';

export { HangLineEndStandardIcon };