import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 워드랩 — 끔 아이콘.
 *
 * 워드랩(WordWrapIcon)과 동일한 형태 위에 좌상→우하 사선을 그어
 * "끔" 상태임을 명확히 나타낸다. 리본 토글 버튼에서 true/false를
 * 시각적으로 구분하기 위한 오버레이 사선 표식이다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <WordWrapOffIcon size={24} />
 */
const WordWrapOffIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 텍스트 라인 */}
      <path d="M3 6H21" />
      <path d="M3 11H13" />
      {/* U턴 리턴 화살표 — 라인 끝에서 아래로 돌아 다음 행 시작을 가리킴 */}
      <path d="M13 11H17A3 3 0 0 1 20 14V15A3 3 0 0 1 17 18H12" />
      {/* 화살촉 (왼쪽 방향) */}
      <path d="M16 15L12 18L16 21" />
      {/* 끔 표시 사선 — 좌상에서 우하로 이어지는 오버레이 */}
      <line x1="4" y1="4" x2="20" y2="20" />
    </svg>
  ),
);

WordWrapOffIcon.displayName = 'WordWrapOffIcon';

export { WordWrapOffIcon };
