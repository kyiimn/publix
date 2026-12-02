import type * as React from 'react';

type LineEndpointIconProps = {
  direction: 'start' | 'end';
  className?: string;
};

/** 선의 시작/끝 지점 미니 SVG 아이콘 — 해당 끝에 채운 점 마커가 있는 가로선. */
export const LineEndpointIcon = ({ direction, className }: LineEndpointIconProps): React.ReactElement => {
  const dotX = direction === 'start' ? 4 : 20;
  const lineX1 = direction === 'start' ? 7 : 3;
  const lineX2 = direction === 'start' ? 21 : 17;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={18}
      height={14}
      viewBox="0 0 24 16"
      fill="none"
      className={className}
    >
      <circle cx={dotX} cy="8" r="2.5" fill="currentColor" />
      <line x1={lineX1} y1="8" x2={lineX2} y2="8" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
};
