import * as React from 'react';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group';
import { cn } from '@/lib/utils';

/**
 * UnitInput 컴포넌트의 속성.
 *
 * `type="number"` 입력에 단위 접미사(mm, %, em 등)를 표시하고
 * 선택적으로 ±스텝 버튼을 제공한다.
 *
 * @param value - 입력 값
 * @param onChange - 값 변경 콜백
 * @param unit - 단위 접미사 텍스트 (예: "mm", "%", "em")
 * @param step - ±버튼의 증/감량 (기본값: 1)
 * @param min - 최솟값
 * @param max - 최댓값
 * @param showStepButtons - ±버튼 표시 여부 (기본값: false)
 * @param disabled - 비활성화 여부
 * @param className - 추가 className
 * @param id - label 연결용 id
 *
 * @example
 * <UnitInput
 *   value={fontSize}
 *   onChange={(e) => setFontSize(Number(e.target.value))}
 *   unit="mm"
 *   step={0.5}
 *   min={1}
 *   max={72}
 *   showStepButtons
 *   id="font-size"
 * />
 */
type UnitInputProps = {
  value: number | null;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
  /** 단위 접미사 텍스트 (예: "mm", "%", "em"). 빈 문자열이면 접미사 미표시 */
  unit?: string;
  /** ±버튼의 증/감량 */
  step?: number;
  /** 최솟값 */
  min?: number;
  /** 최댓값 */
  max?: number;
  /** ±스텝 버튼 표시 여부 */
  showStepButtons?: boolean;
  showStepButtons2?: boolean;
  /** 비활성화 여부 */
  disabled?: boolean;
  /** 추가 className */
  className?: string;
  /** label 연결용 id */
  id?: string;
};

function UnitInput({
  value,
  onChange,
  unit = '',
  step = 1,
  min,
  max,
  showStepButtons = false,
  showStepButtons2 = false,
  disabled = false,
  className,
  id,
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

  const handleDecrement = React.useCallback(() => {
    const current = isNull ? 0 : value;
    const next = clamp(Math.round((current - step) * 1000) / 1000);
    onChange({ target: { value: String(next) } } as React.ChangeEvent<HTMLInputElement>);
  }, [value, isNull, step, clamp, onChange]);

  const handleIncrement = React.useCallback(() => {
    const current = isNull ? 0 : value;
    const next = clamp(Math.round((current + step) * 1000) / 1000);
    onChange({ target: { value: String(next) } } as React.ChangeEvent<HTMLInputElement>);
  }, [value, isNull, step, clamp, onChange]);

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
      onChange({ target: { value: String(next) } } as React.ChangeEvent<HTMLInputElement>);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); };
  }, [disabled, isNull, value, step, clamp, onChange]);

  return (
    <InputGroup
      ref={containerRef}
      data-disabled={disabled || undefined}
      className={cn(
        showStepButtons ? '' : 'h-8',
        showStepButtons2 ? '' : 'h-8',
        'rounded-lg shadow-none hover:bg-muted overflow-hidden transition-colors',
        'data-[disabled=true]:bg-input/25 data-[disabled=true]:pointer-events-none',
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
        value={isNull ? '' : value}
        onChange={onChange}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        className={cn('text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none disabled:bg-transparent', isNull && 'text-muted-foreground')}
      />
      {unit !== '' && (
        <InputGroupAddon align="inline-end">
          <InputGroupText>{unit}</InputGroupText>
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
        <InputGroupAddon align="inline-end" className="flex flex-col border-none gap-0 -ml-1">
          <InputGroupButton
            type="button"
            variant="outline"
            className="text-[9px] py-0 h-3 rounded-b-none w-full border-b-0 focus-visible:ring-0"
            onClick={handleIncrement}
            disabled={disabled || isNull || (max !== undefined && value >= max)}
            aria-label="증가"
          >
            +
          </InputGroupButton>
          <InputGroupButton
            type="button"
            variant="outline"
            className="text-[9px] py-0 h-3 rounded-t-none w-full focus-visible:ring-0"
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