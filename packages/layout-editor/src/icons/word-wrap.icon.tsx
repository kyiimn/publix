import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 워드랩 아이콘.
 *
 * 두 줄의 텍스트 라인과 U턴 리턴 화살표로 구성된다. 화살표는 라인의
 * 끝에서 오른쪽으로 나갔다가 아래로 돌아 다음 행의 시작을 가리킨다 —
 * 단어(영문·숫자) 단위로 다음 행으로 넘어가는 줄바꿈을 나타낸다.
 *
 * MUI WrapText를 대체하며, 자체 아이콘 세트의 stroke 규격(1.75,
 * round cap/join)에 맞춰 이웃 아이콘들과 두께가 조화된다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <WordWrapIcon size={20} className="shrink-0 text-muted-foreground" />
 */
const WordWrapIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 화살촉 (왼쪽 방향) — 선 굵기 대비 2배 이상 크게 */}
      <path d="M16 15L12 18L16 21" />
    </svg>
  ),
);

WordWrapIcon.displayName = 'WordWrapIcon';

export { WordWrapIcon };