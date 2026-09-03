import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 표 대각선 - 좌상→우하 아이콘.
 *
 * 박스 내부에 좌상단에서 우하단으로 향하는 대각선이 그려진 모양.
 * 셀에 diagonalTlBr 대각선을 주입하는 버튼에 사용한다.
 * 테두리 주입 버튼군(border-top 등)과 동일하게 박스는 흐리게, 주입 라인은 강조하여 표시한다.
 */
const TableDiagonalTlBrIcon = forwardRef<SVGSVGElement, IconProps>(
  ({ color = 'currentColor', size = 24, strokeWidth = 2, className, ...props }, ref) => (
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
      <rect x="3" y="3" width="18" height="18" rx="2" strokeWidth={1} opacity={0.3} />
      <line x1="4.5" y1="4.5" x2="19.5" y2="19.5" />
    </svg>
  ),
);

TableDiagonalTlBrIcon.displayName = 'TableDiagonalTlBrIcon';

export { TableDiagonalTlBrIcon };