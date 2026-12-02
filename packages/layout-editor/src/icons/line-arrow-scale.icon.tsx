import type * as React from 'react';

type LineArrowScaleIconProps = {
  className?: string;
};

/** 화살표 크기 배율 미니 SVG 아이콘 — 작은 화살촉에서 큰 화살촉으로 커지는 크기 비교. */
export const LineArrowScaleIcon = ({ className }: LineArrowScaleIconProps): React.ReactElement => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={18}
    height={14}
    viewBox="0 0 24 16"
    fill="none"
    className={className}
  >
    <polygon points="3.5,8 8.5,5 8.5,11" fill="currentColor" />
    <polygon points="20.5,8 13,2.5 13,13.5" fill="currentColor" />
    <line x1="8.5" y1="8" x2="13" y2="8" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);
