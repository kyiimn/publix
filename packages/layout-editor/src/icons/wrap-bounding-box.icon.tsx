import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 오버랩 모드 — 프레임(frame) 아이콘.
 *
 * 사각형 프레임 주변으로 텍스트가 흐르는 모양.
 * 오피스 앱의 "사각형 래핑(Square)" 컨벤션: 텍스트 라인이
 * 사각형 좌/우 변에서 균일한 위치에서 깔끔하게 끊긴다.
 * 모든 라인의 끊김 위치가 동일하다는 것이 윤곽 래핑과의 구분점이다.
 */
const WrapBoundingBoxIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 사각형 이미지 프레임 */}
      <rect x="6.4" y="5.8" width="11.2" height="12.4" rx="1" />
      {/* 텍스트 라인 — 프레임 좌우 변에서 균일하게 끊김 */}
      <line x1="2.5" y1="4" x2="21.5" y2="4" />
      <line x1="2.5" y1="8" x2="6.4" y2="8" />
      <line x1="17.6" y1="8" x2="21.5" y2="8" />
      <line x1="2.5" y1="12" x2="6.4" y2="12" />
      <line x1="17.6" y1="12" x2="21.5" y2="12" />
      <line x1="2.5" y1="16" x2="6.4" y2="16" />
      <line x1="17.6" y1="16" x2="21.5" y2="16" />
      <line x1="2.5" y1="20" x2="21.5" y2="20" />
    </svg>
  ),
);

WrapBoundingBoxIcon.displayName = 'WrapBoundingBoxIcon';

export { WrapBoundingBoxIcon };