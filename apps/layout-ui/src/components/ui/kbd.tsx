import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * 단축키 표시용 Kbd 컴포넌트.
 *
 * 시맨틱 `<kbd>` 요소로 키보드 키를 keycap 형태로 표현한다.
 * border, 미묘한 background, inset shadow로 물리적 키 느낌을 준다.
 *
 * @param props - HTML kbd 요소 속성 + className
 * @returns keycap 스타일 kbd 요소
 *
 * @example
 * ```tsx
 * <Kbd>Ctrl</Kbd>
 * <Kbd>Z</Kbd>
 * ```
 */
function Kbd({ className, ...props }: React.ComponentProps<'kbd'>): React.ReactElement {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1.5 font-mono text-[11px] font-medium text-foreground shadow-[inset_0_-1px_0_0_rgb(0_0_0/0.06)] select-none',
        className,
      )}
      {...props}
    />
  );
}

export { Kbd };