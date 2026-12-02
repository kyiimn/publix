import type * as React from 'react';

type LineCapIconProps = {
  className?: string;
};

/** 선 끝 처리(캡) 미니 SVG 아이콘 — 끝점에 수직 마커가 있는 가로선. */
export const LineCapIcon = ({ className }: LineCapIconProps): React.ReactElement => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={18}
    height={14}
    viewBox="0 0 24 16"
    fill="none"
    className={className}
  >
    <line x1="2" y1="8" x2="16" y2="8" stroke="currentColor" strokeWidth="2" />
    <line
      x1="19"
      y1="3.5"
      x2="19"
      y2="12.5"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
  </svg>
);
