import * as React from 'react';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from './input-group';
import { cn } from '../../lib/utils';

type UnitInputProps = {
  value: number | null;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
  /** 단위 접미사 텍스트 (예: "mm", "%", "em"). 빈 문자열이면 접미사 미표시 */
  unit?: string;
  /** ±버튼의 증/감량 */
  step?: number;
  /** 최솟값 — ±버튼/휠/blur 시에만 적용, 타이핑 중에는 클램핑하지 않음 */
  min?: number;
  /** 최댓값 — ±버튼/휠/blur 시에만 적용, 타이핑 중에는 클램핑하지 않음 */
  max?: number;
  /**
   * 표시할 최대 소수점 자릿수.
   * 입력값은 그대로 부모에 전달하며, 화면 표시만 지정 자릿수로 반올림한다.
   * 타이핑 중에는 원시 문자열을 그대로 보여주고,
   * blur/Enter 및 외부 value 동기화 시에만 표시를 반올림한다.
   * 지정하지 않으면 반올림하지 않는다.
   *
   * @example
   * maxDecimalDigits={2} // 값 1.2345 → 표시 "1.23", 커밋 값은 1.2345 그대로
   */
  maxDecimalDigits?: number;
  /** ±스텝 버튼 표시 여부 */
  showStepButtons?: boolean;
  showStepButtons2?: boolean;
  /** 비활성화 여부 */
  disabled?: boolean;
  /** 표시 변형. 'compact'는 툴바 등 좁은 공간에 맞게 패딩/글꼴을 줄인다. */
  variant?: 'default' | 'compact';
  /** 추가 className */
  className?: string;
  /** label 연결용 id */
  id?: string;
  /** 입력 placeholder */
  placeholder?: string;
};

function UnitInput({
  value,
  onChange,
  unit = '',
  step = 1,
  min,
  max,
  maxDecimalDigits,
  showStepButtons = false,
  showStepButtons2 = false,
  disabled = false,
  variant = 'default',
  className,
  id,
  placeholder,
}: UnitInputProps): React.ReactElement {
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

  /**
   * 표시용 소수점 반올림. maxDecimalDigits가 지정되면 해당 자릿수로,
   * 아니면 원값 문자열을 그대로 반환한다.
   */
  const formatDisplay = React.useCallback(
    (v: number): string => {
      if (maxDecimalDigits === undefined) return String(v);
      const factor = 10 ** maxDecimalDigits;
      return String(Math.round(v * factor) / factor);
    },
    [maxDecimalDigits],
  );

  /**
   * 내부 표시 값. 타이핑 중에는 사용자가 입력한 원시 값을 그대로 보여주고,
   * blur/Enter 시에만 min/max 클램핑을 적용하여 onChange로 커밋한다.
   */
  const [localValue, setLocalValue] = React.useState<string>(isNull ? '' : formatDisplay(value as number));
  const committedRef = React.useRef(false);

  // 외부 value가 바뀌면(선택 변경 등) 내부 표시 값을 동기화한다.
  // 단, 방금 커밋한 직후에는 건너뛴다.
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
      onChange({ target: { value: next === null ? '' : String(next) } } as React.ChangeEvent<HTMLInputElement>);
    },
    [onChange],
  );

  /** 타이핑 중: 원시 문자열만 로컬 상태에 저장. onChange를 호출하지 않는다. */
  const handleInputChange: React.ChangeEventHandler<HTMLInputElement> = React.useCallback(
    (e) => {
      setLocalValue(e.target.value);
    },
    [],
  );

  /** blur/Enter: min/max 클램핑 후 onChange로 커밋. 표시는 반올림, 커밋 값은 원본 그대로. */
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

  const handleBlur = React.useCallback((): void => {
    commitValue();
  }, [commitValue]);

  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>): void => {
      if (e.key === 'Enter') {
        commitValue();
      }
    },
    [commitValue],
  );

  const handleDecrement = React.useCallback(() => {
    const current = isNull ? 0 : value;
    const next = clamp(Math.round((current - step) * 1000) / 1000);
    setLocalValue(formatDisplay(next));
    emitChange(next);
  }, [value, isNull, step, clamp, formatDisplay, emitChange]);

  const handleIncrement = React.useCallback(() => {
    const current = isNull ? 0 : value;
    const next = clamp(Math.round((current + step) * 1000) / 1000);
    setLocalValue(formatDisplay(next));
    emitChange(next);
  }, [value, isNull, step, clamp, formatDisplay, emitChange]);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      if (disabled) return;
      e.preventDefault();
      const current = isNull ? 0 : value;
      const delta = e.deltaY < 0 ? step : -step;
      const next = clamp(Math.round((current + delta) * 1000) / 1000);
      setLocalValue(formatDisplay(next));
      emitChange(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); };
  }, [disabled, isNull, value, step, clamp, formatDisplay, emitChange]);

  return (
    <InputGroup
      ref={containerRef}
      data-disabled={disabled || undefined}
      className={cn(
        showStepButtons ? '' : 'h-6',
        showStepButtons2 ? '' : 'h-6',
        'overflow-hidden transition-colors',
        'data-[disabled=true]:bg-muted/60 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:**:pointer-events-none',
        variant === 'compact' && [
          'h-5 text-[11px]',
          '**:data-[slot=input-group-addon]:py-0 **:data-[slot=input-group-addon]:px-1 **:data-[slot=input-group-addon]:text-[10px]',
        ],
        className,
      )}
    >
      {showStepButtons && (
        <InputGroupAddon>
          <InputGroupButton
            type="button"
            variant="outline"
            size="icon-xs"
            onClick={handleDecrement}
            disabled={disabled || isNull || (min !== undefined && value <= min)}
            aria-label="감소"
          >
            −
          </InputGroupButton>
        </InputGroupAddon>
      )}
      <InputGroupInput
        id={id}
        type="number"
        placeholder={placeholder}
        value={localValue}
        onChange={handleInputChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        step={step}
        disabled={disabled}
        className={cn(
          'text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none disabled:bg-transparent',
          variant === 'compact' && 'text-[11px] h-5 py-0 px-0!',
        )}
      />
      {unit !== '' && (
        <InputGroupAddon align="inline-end" className={cn(showStepButtons2 && 'pr-1!')}>
          <InputGroupText className={cn(variant === 'compact' && 'text-xs!')}>{unit}</InputGroupText>
        </InputGroupAddon>
      )}
      {showStepButtons && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            variant="outline"
            size="icon-xs"
            onClick={handleIncrement}
            disabled={disabled || isNull || (max !== undefined && value >= max)}
            aria-label="증가"
          >
            +
          </InputGroupButton>
        </InputGroupAddon>
      )}
      {showStepButtons2 && (
        <InputGroupAddon
          align="inline-end"
          className="mr-0! flex h-full w-4 flex-col gap-0 self-stretch border-l border-input/50 bg-muted/30 p-0!"
        >
          <InputGroupButton
            type="button"
            variant="ghost"
            className="h-auto w-full flex-1 rounded-none rounded-tr-[3px] border-0 p-0 text-[9px] leading-none text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-0"
            onClick={handleIncrement}
            disabled={disabled || isNull || (max !== undefined && value >= max)}
            aria-label="증가"
          >
            +
          </InputGroupButton>
          <InputGroupButton
            type="button"
            variant="ghost"
            className="h-auto w-full flex-1 rounded-none rounded-br-[3px] border-0 border-t border-input/40 p-0 text-[9px] leading-none text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-0"
            onClick={handleDecrement}
            disabled={disabled || isNull || (min !== undefined && value <= min)}
            aria-label="감소"
          >
            −
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

export { UnitInput };
export type { UnitInputProps };
