import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 자간(letter spacing / tracking) 아이콘.
 *
 * lucide의 `letter-spacing` 아이콘(ISC 라이선스, PR lucide-icons/lucide#3038)과
 * 동일한 디자인: 좌우 수직선(텍스트 경계) 사이에 "A" 글자가 있어,
 * 글자 주위의 간격을 조절한다는 의미를 직관적으로 나타낸다.
 * 이전에 사용하던 MUI `TextIncrease`(A + 위 화살표)는 글자 크기 증가로
 * 오해되어 자간 기능과 혼동을 일으켰다.
 *
 * 4개의 단순 stroke path로 구성되어 툴바 렌더 크기(20px)에서도 선명하며,
 * 이웃한 MUI stroke 아이콘들(행간 · 장평 등)과 두께가 조화된다.
 *
 * @param props - SVG 속성 (size, color, strokeWidth, className 포함)
 * @example
 * <LetterSpacingIcon size={20} className="shrink-0 text-muted-foreground" />
 */
const LetterSpacingIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 좌측 텍스트 경계선 */}
      <path d="M21 4V20" />
      {/* 우측 텍스트 경계선 */}
      <path d="M3 4V20" />
      {/* A 글자 — 경계 사이 간격의 대상 */}
      <path d="M7.5 16.5 12 7.5 16.5 16.5" />
      <path d="M9 14h6" />
    </svg>
  ),
);

LetterSpacingIcon.displayName = 'LetterSpacingIcon';

export { LetterSpacingIcon };