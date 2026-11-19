import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

/**
 * 오버랩 모드 — 윤곽(path) 아이콘.
 *
 * 불규칙한 형태(실루엣) 주변으로 텍스트가 밀착하여 흐르는 모양.
 * 오피스 앱의 "밀착 래핑(Tight)" 컨벤션: 중앙 형태는 렌즈형(유기적 곡면)이고,
 * 텍스트 라인이 형태의 윤곽에 붙어 끊긴다. 형태가 가장 넓은 가운데 라인의
 * 갭이 가장 넓고 위/아래 라인은 좁은 갭을 가진다.
 * 곡면 형태 + 변하는 갭이 사각형 프레임 래핑과의 구분점이다.
 */
const WrapContourIcon = forwardRef<SVGSVGElement, IconProps>(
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
      {/* 렌즈형 이미지 실루엣 (위/아래가 뾰족하고 가운데가 넓은 유기적 곡면) */}
      <path d="M 12 5.8 C 15.5 8.2, 17.6 10.6, 17.6 12 C 17.6 13.4, 15.5 15.8, 12 18.2 C 8.5 15.8, 6.4 13.4, 6.4 12 C 6.4 10.6, 8.5 8.2, 12 5.8 Z" />
      {/* 텍스트 라인 — 윤곽에 밀착: 가운데 갭 최대, 위/아래 갭 좁음 */}
      <line x1="2.5" y1="4" x2="21.5" y2="4" />
      <line x1="2.5" y1="8" x2="9.8" y2="8" />
      <line x1="15.2" y1="8" x2="21.5" y2="8" />
      <line x1="2.5" y1="12" x2="6" y2="12" />
      <line x1="18" y1="12" x2="21.5" y2="12" />
      <line x1="2.5" y1="16" x2="9.8" y2="16" />
      <line x1="15.2" y1="16" x2="21.5" y2="16" />
      <line x1="2.5" y1="20" x2="21.5" y2="20" />
    </svg>
  ),
);

WrapContourIcon.displayName = 'WrapContourIcon';

export { WrapContourIcon };