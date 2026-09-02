import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 오버랩 모드 — 없음(none) 아이콘.
 *
 * 이미지가 텍스트 위를 덮어도 텍스트가 회피하지 않는 모양.
 * 오피스 앱의 "텍스트 앞(In front of text)" 컨벤션: 텍스트 라인은
 * 끊기지 않고 전체 폭으로 이어지며, 채워진 이미지 박스가
 * 그 위를 덮어 가운데 부분을 가린다.
 * 채워진 박스가 외곽선 박스(box)와의 구분점이다.
 */
const WrapNoneIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 이미지 박스 — 채워져서 텍스트를 덮음 */}
      <rect x="6.4" y="5.8" width="11.2" height="12.4" rx="1" fill="currentColor" stroke="currentColor" />
      {/* 텍스트 라인 — 위/아래는 전체 폭, 가운데는 박스에 가려짐 */}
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

WrapNoneIcon.displayName = 'WrapNoneIcon';

export { WrapNoneIcon };