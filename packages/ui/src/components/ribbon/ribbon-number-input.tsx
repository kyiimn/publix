import * as React from 'react';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { cn } from '../../lib/utils';

type RibbonNumberInputProps = {
  value: number | null;
  /** 값 변경 콜백. 타이핑 중이 아닌 커밋(blur/Enter/휠/화살표) 시에만 호출된다. */
  onValueChange: (value: number | null) => void;
  /** 휠/화살표 증감량. */
  step?: number;
  /** 최솟값 — 커밋/휠/화살표 시에만 적용, 타이핑 중에는 클램핑하지 않음. */
  min?: number;
  /** 최댓값 — 커밋/휠/화살표 시에만 적용, 타이핑 중에는 클램핑하지 않음. */
  max?: number;
  /**
   * 표시할 최대 소수점 자릿수.
   * 화면 표시만 반올림하며 커밋 값은 원본 그대로 전달한다.
   * 타이핑 중에는 원시 문자열을 그대로 보여준다.
   */
  maxDecimalDigits?: number;
  disabled?: boolean;
  className?: string;
  id?: string;
  /** 접근성 라벨. */
  'aria-label'?: string;
};

type RibbonNumberFieldProps = Omit<RibbonNumberInputProps, 'className'>;

/**
 * 리본 숫자 입력의 내부 `<input>` 요소 — 경계선/래퍼 없이 동작 로직만 담는다.
 * {@link RibbonNumberInput}과 {@link RibbonUnitInput}이 공유한다.
 *
 * 타이핑 중에는 원시 문자열을 유지하고 blur/Enter 시에만 min/max 클램핑 후 커밋한다.
 * 휠 스크롤·화살표 키로 step만큼 증감한다 (±버튼은 없음).
 *
 * @param props - {@link RibbonNumberFieldProps}
 * @returns 숫자 입력 요소 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
function RibbonNumberField({
  value,
  onValueChange,
  step = 1,
  min,
  max,
  maxDecimalDigits,
  disabled = false,
  id,
  ...props
}: RibbonNumberFieldProps): React.ReactElement {
  const isNull = value === null || value === undefined;

  const clamp = React.useCallback(
    (v: number): number => {
      let result = v;
      if (min !== undefined) result = Math.max(min, result);
      if (max !== undefined) result = Math.min(max, result);
      return result;
    },
    [min, max],
  );

  /** 표시용 소수점 반올림. 지정 자릿수로, 아니면 원값 문자열 그대로. */
  const formatDisplay = React.useCallback(
    (v: number): string => {
      if (maxDecimalDigits === undefined) return String(v);
      const factor = 10 ** maxDecimalDigits;
      return String(Math.round(v * factor) / factor);
    },
    [maxDecimalDigits],
  );

  const [localValue, setLocalValue] = React.useState<string>(isNull ? '' : formatDisplay(value as number));
  const committedRef = React.useRef(false);

  // 외부 value 변경 시 내부 표시 동기화. 방금 커밋 직후에는 건너뛴다.
  React.useEffect(() => {
    if (committedRef.current) {
      committedRef.current = false;
      return;
    }
    setLocalValue(isNull ? '' : formatDisplay(value as number));
  }, [value, isNull, formatDisplay]);

  const emitChange = React.useCallback(
    (next: number | null): void => {
      committedRef.current = true;
      onValueChange(next);
    },
    [onValueChange],
  );

  /** 타이핑 중: 원시 문자열만 저장. onValueChange를 호출하지 않는다. */
  const handleInputChange: React.ChangeEventHandler<HTMLInputElement> = React.useCallback((e) => {
    setLocalValue(e.target.value);
  }, []);

  /** blur/Enter: 클램핑 후 커밋. 표시는 반올림, 커밋 값은 원본 그대로. */
  const commitValue = React.useCallback((): void => {
    const raw = localValue.trim();
    if (raw === '') {
      emitChange(null);
      setLocalValue('');
      return;
    }
    const num = Number(raw);
    if (isNaN(num)) return;
    const clamped = clamp(num);
    setLocalValue(formatDisplay(clamped));
    emitChange(clamped);
  }, [localValue, clamp, formatDisplay, emitChange]);

  const stepValue = React.useCallback(
    (direction: 1 | -1): void => {
      const current = isNull ? 0 : value;
      const next = clamp(Math.round((current + direction * step) * 1000) / 1000);
      setLocalValue(formatDisplay(next));
      emitChange(next);
    },
    [value, isNull, step, clamp, formatDisplay, emitChange],
  );

  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>): void => {
      if (e.key === 'Enter') {
        commitValue();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!disabled) stepValue(1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!disabled) stepValue(-1);
      }
    },
    [commitValue, stepValue, disabled],
  );

  // 휠 스크롤 증감 — ±버튼이 없으므로 휠이 주 증감 수단이다.
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      if (disabled) return;
      e.preventDefault();
      stepValue(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); };
  }, [disabled, stepValue]);

  return (
    <div ref={containerRef} className="flex h-full min-w-0 flex-1 items-center">
      <InputPrimitive
        id={id}
        type="number"
        value={localValue}
        onChange={handleInputChange}
        onBlur={commitValue}
        onKeyDown={handleKeyDown}
        step={step}
        disabled={disabled}
        className={cn(
          'h-[22px] w-full min-w-0 bg-transparent px-0.5 text-center text-xs outline-none',
          '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
          'disabled:pointer-events-none disabled:text-muted-foreground',
        )}
        {...props}
      />
    </div>
  );
}

/**
 * 리본 숫자 입력(22px).
 * ±스텝 버튼이 없는 타이트 규격이며, 휠 스크롤·화살표 키로 증감한다.
 *
 * @param props - {@link RibbonNumberInputProps}
 * @returns 숫자 입력 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonNumberInput value={x} onValueChange={setX} step={0.1} min={0} maxDecimalDigits={2} className="w-20" />
 * ```
 */
export function RibbonNumberInput({ className, ...props }: RibbonNumberInputProps): React.ReactElement {
  return (
    <div
      className={cn(
        'inline-flex h-[22px] items-center overflow-hidden rounded-[4px] border border-input bg-popover shadow-2xs transition-colors hover:border-foreground/35 dark:bg-background/70',
        'focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/35',
        'has-[:disabled]:bg-muted/40 has-[:disabled]:opacity-60 has-[:disabled]:cursor-not-allowed',
        className,
      )}
    >
      <RibbonNumberField {...props} />
    </div>
  );
}

type RibbonUnitInputProps = RibbonNumberInputProps & {
  /** 단위 접미사 텍스트 (예: "mm", "%"). 빈 문자열이면 미표시. */
  unit?: string;
};

/**
 * 리본 단위 입력(22px) — 숫자 입력 + 단위 접미사(mm·%·Q·H 등).
 * {@link RibbonNumberInput}에 우측 단위 라벨을 붙인 형태다.
 *
 * @param props - {@link RibbonUnitInputProps}
 * @returns 단위 입력 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonUnitInput value={width} onValueChange={setWidth} unit="mm" step={0.1} maxDecimalDigits={2} className="w-20" />
 * ```
 */
export function RibbonUnitInput({ unit = '', className, ...props }: RibbonUnitInputProps): React.ReactElement {
  return (
    <div
      className={cn(
        'inline-flex h-[22px] items-center overflow-hidden rounded-[4px] border border-input bg-popover shadow-2xs transition-colors hover:border-foreground/35 dark:bg-background/70',
        'focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/35',
        'has-[:disabled]:bg-muted/40 has-[:disabled]:opacity-60 has-[:disabled]:cursor-not-allowed',
        className,
      )}
    >
      <RibbonNumberField {...props} />
      {unit !== '' && (
        <span className="shrink-0 pr-0.5 text-[10px] text-muted-foreground select-none">{unit}</span>
      )}
    </div>
  );
}
