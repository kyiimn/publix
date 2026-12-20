import * as React from 'react';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { cn } from '../../lib/utils';

type RibbonInputProps = {
  /** 추가 className. */
  className?: string;
  /** 접근성 라벨. */
  'aria-label'?: string;
  id?: string;
  placeholder?: string;
  value?: string;
  defaultValue?: string;
  disabled?: boolean;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
};

/**
 * 리본 텍스트 입력(22px).
 * 불필요한 패딩이 없는 타이트 규격. 숫자 입력은 {@link RibbonNumberInput}을 사용한다.
 *
 * @param props - {@link RibbonInputProps}
 * @returns 텍스트 입력 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonInput aria-label="제목" value={v} onChange={(e) => setV(e.target.value)} />
 * ```
 */
export function RibbonInput({ className, ...props }: RibbonInputProps): React.ReactElement {
  return (
    <InputPrimitive
      type="text"
      data-slot="ribbon-input"
      className={cn(
        'h-[22px] w-full min-w-0 rounded-[4px] border border-input bg-popover px-1.5 text-xs text-foreground shadow-2xs outline-none transition-colors',
        'placeholder:text-muted-foreground hover:border-foreground/35 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35',
        'disabled:cursor-not-allowed disabled:bg-muted/40 disabled:text-muted-foreground dark:bg-background/70',
        className,
      )}
      {...props}
    />
  );
}
