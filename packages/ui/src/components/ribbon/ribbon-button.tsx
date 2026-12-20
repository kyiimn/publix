import * as React from 'react';
import { cn } from '../../lib/utils';

type RibbonButtonProps = {
  onClick?: () => void;
  disabled?: boolean;
  /** 접근성 라벨 (필수). */
  'aria-label': string;
  /** 파괴적 동작(삭제 등) 여부 — destructive 색상 적용. */
  destructive?: boolean;
  /** 추가 mousedown 핸들러 — 컴포넌트의 포커스 차단(preventDefault) 후에 호출된다. */
  onMouseDown?: (e: React.MouseEvent) => void;
  /** 인라인 스타일(아이콘 색상 틴트 등). */
  style?: React.CSSProperties;
  className?: string;
  children: React.ReactNode;
};

/**
 * 리본 소형 아이콘 버튼(22px, 16px 아이콘).
 * 불필요한 패딩이 없는 타이트 규격이며, 기본 ghost 스타일을 쓴다.
 * 토글 상태가 필요하면 {@link RibbonToggleButton}을 사용한다.
 *
 * 마우스 클릭 시 포커스를 가져가지 않는다(mousedown `preventDefault`) —
 * 편집 영역의 포커스를 빼앗지 않기 위한 리본 규격 동작이다.
 * 키보드(Tab) 접근은 그대로 유지된다.
 *
 * @param props - {@link RibbonButtonProps}
 * @returns 아이콘 버튼 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonButton aria-label="좌우 반전" onClick={onFlip}>
 *   <FlipHorizontal className="size-4" />
 * </RibbonButton>
 * ```
 */
export function RibbonButton({
  onClick,
  disabled,
  destructive,
  onMouseDown,
  style,
  className,
  children,
  ...props
}: RibbonButtonProps): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      onMouseDown={(e: React.MouseEvent<HTMLButtonElement>): void => {
        e.preventDefault();
        onMouseDown?.(e);
      }}
      style={style}
      className={cn(
        'inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-foreground',
        'transition-colors hover:bg-ribbon-hover disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        'disabled:cursor-not-allowed disabled:opacity-45',
        destructive && 'text-destructive hover:text-destructive',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

type RibbonToggleButtonProps = {
  /**
   * 3상태 토글 상태.
   * - `true`: 켬(어두운 채움, 테두리 없음)
   * - `false`: 명시적 끔(배경·테두리 없음)
   * - `undefined`: 미지정(secondary 배경, 테두리 없음)
   */
  active?: boolean;
  onClick: () => void;
  disabled?: boolean;
  /** 접근성 라벨 (필수). */
  'aria-label': string;
  /** 추가 mousedown 핸들러 — 컴포넌트의 포커스 차단(preventDefault) 후에 호출된다. */
  onMouseDown?: (e: React.MouseEvent) => void;
  /** 인라인 스타일(아이콘 색상 틴트 등). */
  style?: React.CSSProperties;
  className?: string;
  children: React.ReactNode;
};

/**
 * 리본 3상태 토글 버튼(22px, 16px 아이콘).
 * 정렬/기울임/오버랩 모드 등 on·off·미지정을 구분하는 토글에 사용한다.
 * 기본은 배경·테두리 없음, hover는 배경만, 켬 상태는 배경+테두리로 강조한다(현대 Office 웹 규격).
 *
 * 마우스 클릭 시 포커스를 가져가지 않는다(mousedown `preventDefault`) —
 * 편집 영역의 포커스를 빼앗지 않기 위한 리본 규격 동작이다.
 * 키보드(Tab) 접근은 그대로 유지된다.
 *
 * @param props - {@link RibbonToggleButtonProps}
 * @returns 토글 버튼 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonToggleButton
 *   active={style.fontStyle === 'italic' ? true : style.fontStyle === 'normal' ? false : undefined}
 *   onClick={cycleItalic}
 *   aria-label="기울임"
 * >
 *   <ItalicIcon className="size-4" />
 * </RibbonToggleButton>
 * ```
 */
export function RibbonToggleButton({
  active,
  onClick,
  disabled,
  onMouseDown,
  style,
  className,
  children,
  ...props
}: RibbonToggleButtonProps): React.ReactElement {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
      onMouseDown={(e: React.MouseEvent<HTMLButtonElement>): void => {
        e.preventDefault();
        onMouseDown?.(e);
      }}
      style={style}
      className={cn(
        'inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[4px]',
        'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        'disabled:cursor-not-allowed disabled:opacity-45',
        active === true && 'bg-ribbon-active text-foreground ring-1 ring-inset ring-ribbon-active-border',
        active === false && 'text-foreground hover:bg-ribbon-hover disabled:hover:bg-transparent',
        active === undefined && 'bg-secondary/80 text-secondary-foreground hover:bg-ribbon-hover',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
