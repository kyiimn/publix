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
 * ±버튼 없이 숫자 입력·화살표 키·휠 스크롤·슬라이더로 조정한다.
 *
 * 마우스 휠은 입력창 위 호버와 열린 팝오버 양쪽에서 1%씩 증감하며,
 * 휠 이벤트를 소비해 페이지 스크롤을 막는다.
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

  /** 1% 스텝 증감 — 화살표 키와 휠이 공유한다. */
  const stepValue = React.useCallback(
    (direction: 1 | -1): void => {
      onValueChange(clamp(value + direction));
    },
    [onValueChange, clamp, value],
  );

  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const popupRef = React.useRef<HTMLDivElement | null>(null);

  // 휠 스크롤 증감 — React onWheel은 passive 리스너라 preventDefault가 무시되므로
  // native listener를 부착한다. `open` 의존성은 팝오버가 마운트된 뒤 재부착하기 위함이다.
  React.useEffect(() => {
    const onWheel = (e: WheelEvent): void => {
      if (disabled) return;
      e.preventDefault();
      stepValue(e.deltaY < 0 ? 1 : -1);
    };
    const targets = [inputRef.current, popupRef.current];
    for (const el of targets) {
      el?.addEventListener('wheel', onWheel, { passive: false });
    }
    return () => {
      for (const el of targets) {
        el?.removeEventListener('wheel', onWheel);
      }
    };
  }, [disabled, stepValue, open]);

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        data-slot="ribbon-opacity-input-trigger"
        nativeButton={false}
        disabled={disabled}
        className={cn(
          'inline-flex h-[22px] w-12 items-center rounded-[4px] border border-input bg-popover px-1 text-xs tabular-nums shadow-2xs transition-colors hover:border-foreground/35 dark:bg-background/70',
          'focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35',
          'disabled:cursor-not-allowed disabled:bg-muted/40 disabled:text-muted-foreground disabled:opacity-60',
          className,
        )}
        render={({ ref: triggerRef, ...triggerProps }) => (
          <input
            {...triggerProps}
            {...props}
            // Base UI 트리거 ref와 입력창 ref를 병합한다 — 트리거 ref를 덮어쓰면 팝오버 앵커가 깨진다.
            ref={(el: HTMLInputElement | null): void => {
              inputRef.current = el;
              if (typeof triggerRef === 'function') triggerRef(el);
              else if (triggerRef) (triggerRef as React.RefObject<HTMLInputElement | null>).current = el;
            }}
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
              if (e.key === 'ArrowUp') { e.preventDefault(); stepValue(1); }
              if (e.key === 'ArrowDown') { e.preventDefault(); stepValue(-1); }
            }}
          />
        )}
      />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner className="z-100000" sideOffset={4} align="center" side="bottom">
          <PopoverPrimitive.Popup
            data-slot="ribbon-opacity-input-popup"
            ref={popupRef}
            className="flex w-40 flex-col gap-2 rounded-lg border border-border bg-popover p-2.5 shadow-xl"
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
