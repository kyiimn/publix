import * as React from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { Slider } from '../ui/slider';
import { cn } from '../../lib/utils';

type RibbonOpacityInputProps = {
  /** 현재 값 (0~100 정수). */
  value: number;
  onValueChange: (value: number) => void;
  disabled?: boolean;
  className?: string;
  /** 접근성 라벨. */
  'aria-label'?: string;
};

/**
 * 리본 투명도 입력(22px) — 숫자 입력 + 포커스 시 하단 슬라이더 팝오버.
 * ±버튼 없이 숫자 입력·화살표 키·슬라이더로 조정한다.
 *
 * @param props - {@link RibbonOpacityInputProps}
 * @returns 투명도 입력 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonOpacityInput value={opacity} onValueChange={setOpacity} disabled={bgColor === null} />
 * ```
 */
export function RibbonOpacityInput({
  value,
  onValueChange,
  disabled = false,
  className,
  ...props
}: RibbonOpacityInputProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);

  const clamp = React.useCallback((v: number): number => Math.min(100, Math.max(0, Math.round(v))), []);

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        data-slot="ribbon-opacity-input-trigger"
        nativeButton={false}
        disabled={disabled}
        className={cn(
          'inline-flex h-[22px] w-12 items-center border border-input bg-background px-0.5 text-xs tabular-nums',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          'disabled:pointer-events-none disabled:bg-muted/40 disabled:text-muted-foreground disabled:opacity-60',
          className,
        )}
        render={(triggerProps) => (
          <input
            {...triggerProps}
            {...props}
            disabled={disabled}
            className={cn('text-center', triggerProps.className)}
            type="text"
            inputMode="numeric"
            value={value}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!isNaN(v)) onValueChange(clamp(v));
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') { e.preventDefault(); onValueChange(clamp(value + 1)); }
              if (e.key === 'ArrowDown') { e.preventDefault(); onValueChange(clamp(value - 1)); }
            }}
          />
        )}
      />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner className="z-100000" sideOffset={4} align="center" side="bottom">
          <PopoverPrimitive.Popup
            data-slot="ribbon-opacity-input-popup"
            className="flex w-40 flex-col gap-2 border bg-popover p-2 shadow-md"
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
          >
            <Slider
              min={0}
              max={100}
              step={1}
              value={[value]}
              onValueChange={(v) => {
                const pct = Array.isArray(v) ? v[0] : v;
                if (pct != null) onValueChange(clamp(pct));
              }}
            />
            <span className="text-center text-xs text-muted-foreground tabular-nums">{value}%</span>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
