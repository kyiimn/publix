import type * as React from 'react';
import type { LineArrowhead } from 'layout-element/react';

type LineArrowheadIconProps = {
  kind: LineArrowhead;
  direction?: 'start' | 'end';
  className?: string;
};

/** 8종 직선 끝 화살표 미리보기 미니 SVG 아이콘. */
export const LineArrowheadIcon = ({
  kind,
  direction = 'end',
  className,
}: LineArrowheadIconProps): React.ReactElement => {
  const flip = direction === 'start' ? 'scale(-1, 1) translate(-24, 0)' : undefined;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={18}
      height={14}
      viewBox="0 0 24 16"
      fill="none"
      className={className}
    >
      <g transform={flip}>
        <line x1="2" y1="8" x2={kind === 'none' ? '22' : '15'} y2="8" stroke="currentColor" strokeWidth="1.8" />
        {kind === 'triangle' && (
          <polygon points="22,8 13,3.5 13,12.5" fill="currentColor" />
        )}
        {kind === 'triangle-open' && (
          <polyline
            points="14,3.5 21,8 14,12.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {kind === 'stealth' && (
          <polygon points="22,8 12,3 15,8 12,13" fill="currentColor" />
        )}
        {kind === 'circle' && (
          <circle cx="17.5" cy="8" r="3.5" fill="currentColor" />
        )}
        {kind === 'circle-open' && (
          <circle cx="17.5" cy="8" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        )}
        {kind === 'diamond' && (
          <polygon points="22,8 17,4 12,8 17,12" fill="currentColor" />
        )}
        {kind === 'bar' && (
          <line x1="20" y1="3" x2="20" y2="13" stroke="currentColor" strokeWidth="2" />
        )}
      </g>
    </svg>
  );
};
