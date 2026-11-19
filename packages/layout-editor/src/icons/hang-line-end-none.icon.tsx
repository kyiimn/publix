import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 행말걸침 — 없음 아이콘.
 *
 * 두 줄의 텍스트 라인과 우측 경계선(텍스트 영역의 오른쪽 끝), 그리고
 * 행말 구두점(。)으로 구성된다. "없음"은 구두점이 경계선 안쪽에
 * 머무는 상태 — 걸침이 꺼져 경계를 넘지 않는다.
 *
 * 같은 계열의 표준(반 걸침)/강제(완전히 밖) 아이콘과 구두점 위치만
 * 다르며, 없음 → 표준 → 강제 순서로 경계선 밖 돌출이 진행된다.
 * 구두점은 버튼 렌더 크기(14px)에서도 위치 차이가 식별되도록 크게 그린다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <HangLineEndNoneIcon size={14} />
 */
const HangLineEndNoneIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 텍스트 라인 — 라인2는 구두점이 안쪽 공간을 차지해 짧다 */}
      <path d="M3 7H13" />
      <path d="M3 16H5.5" />
      {/* 우측 텍스트 경계선 */}
      <path d="M15 4V20" />
      {/* 행말 구두점 — 경계선 안쪽에 머무름 (걸치지 않음) */}
      <circle cx="9" cy="16" r="2.75" />
    </svg>
  ),
);

HangLineEndNoneIcon.displayName = 'HangLineEndNoneIcon';

export { HangLineEndNoneIcon };