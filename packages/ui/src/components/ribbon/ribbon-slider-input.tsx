import * as React from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { Slider } from '../ui/slider';
import { cn } from '../../lib/utils';

type RibbonSliderInputProps = {
  /** 현재 값. `null`이면 빈 표시(미선택 또는 다중 선택 혼합). */
  value: number | null;
  /** 값 변경 콜백. 슬라이더 드래그·입력 커밋·화살표 키·휠 스크롤 시 호출된다. 항상 숫자만 전달한다. */
  onValueChange: (value: number) => void;
  /** 최솟값. 슬라이더/입력/화살표 키에만 적용된다. */
  min?: number;
  /** 최댓값. 슬라이더/입력/화살표 키에만 적용된다. */
  max?: number;
  /** 슬라이더/화살표 키 증감량. */
  step?: number;
  /** 단위 접미사 (예: "°"). 빈 문자열이면 미표시. */
  unit?: string;
  /** 비활성화 여부. */
  disabled?: boolean;
  /** 추가 className (너비 지정용). */
  className?: string;
  /** 접근성 라벨. */
  'aria-label'?: string;
};

/**
 * 리본 슬라이더 입력(22px) — 숫자 입력 + 포커스 시 하단 슬라이더 팝오버.
 *
 * {@link RibbonOpacityInput}을 일반화한 컴포넌트로, `min`/`max`/`step`/`unit`을
 * 설정할 수 있다. 회전 각도(0~360°)처럼 범위가 정해진 숫자 입력에 사용한다.
 * `value`가 `null`이면 숫자 입력은 비워 표시하고, 팝오버 값 라벨은 `—`로 표기한다.
 * 사용자가 슬라이더/입력으로 값을 정하면 항상 숫자로 커밋한다.
 *
 * 마우스 휠 스크롤로 `step`만큼 증감한다 — 입력창 위 호버와 열린 팝오버
 * 양쪽에서 작동하며, 휠 이벤트를 소비해 페이지 스크롤을 막는다.
 *
 * @param props - {@link RibbonSliderInputProps}
 * @returns 슬라이더 입력 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonSliderInput
 *   value={frameStyle?.rotation ?? null}
 *   onValueChange={(v) => onFrameStyleChange({ rotation: v })}
 *   min={0}
 *   max={360}
 *   step={1}
 *   unit="°"
 *   disabled={selectedLayoutCount === 0}
 *   className="w-14"
 * />
 * ```
 */
export function RibbonSliderInput({
  value,
  onValueChange,
  min = 0,
  max = 100,
  step = 1,
  unit = '',
  disabled = false,
  className,
  ...props
}: RibbonSliderInputProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const isNull = value === null || value === undefined;

  const clamp = React.useCallback(
    (v: number): number => Math.min(max, Math.max(min, v)),
    [min, max],
  );

  /** 스텝 증감 — 화살표 키와 휠이 공유한다. `value`가 null이면 0에서 시작한다. */
  const stepValue = React.useCallback(
    (direction: 1 | -1): void => {
      onValueChange(clamp((isNull ? 0 : (value as number)) + direction * step));
    },
    [onValueChange, clamp, isNull, value, step],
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
        data-slot="ribbon-slider-input-trigger"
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
            className={cn('text-center', isNull && 'text-muted-foreground', triggerProps.className)}
            type="text"
            inputMode="numeric"
            value={isNull ? '' : String(value)}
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
            data-slot="ribbon-slider-input-popup"
            ref={popupRef}
            className="flex w-40 flex-col gap-2 rounded-lg border border-border bg-popover p-2.5 shadow-xl"
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
          >
            <Slider
              min={min}
              max={max}
              step={step}
              value={[isNull ? min : (value as number)]}
              onValueChange={(v) => {
                const next = Array.isArray(v) ? v[0] : v;
                if (next != null) onValueChange(clamp(next));
              }}
            />
            <span className="text-center text-xs text-muted-foreground tabular-nums">
              {isNull ? '—' : `${value}${unit}`}
            </span>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
