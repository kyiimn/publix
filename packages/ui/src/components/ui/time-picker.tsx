import * as React from 'react';
import { Input } from './input';
import { Button } from './button';

/**
 * Props for the TimePicker component.
 * @param value - Current time value in "HH:MM" format, or null/undefined for no selection.
 * @param onChange - Callback fired when the time changes. Receives "HH:MM" string or null.
 * @param disabled - Whether the picker is disabled.
 * @param id - Optional HTML id attribute.
 */
interface TimePickerProps {
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  disabled?: boolean | undefined;
  id?: string | undefined;
}

/**
 * A simple time-of-day picker that accepts and emits "HH:MM" strings.
 *
 * @example
 * <TimePicker value="09:30" onChange={(v) => setForm((p) => ({ ...p, serverJobTime: v }))} />
 */
export function TimePicker({
  value,
  onChange,
  disabled = false,
  id,
}: TimePickerProps): React.ReactElement {
  const hoursStr = value?.slice(0, 2) ?? '';
  const minutesStr = value?.slice(3, 5) ?? '';

  const clamp = (n: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, n));

  const handleHoursChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      const num = clamp(parseInt(raw, 10) || 0, 0, 23);
      const h = String(num).padStart(2, '0');
      const m = minutesStr || '00';
      onChange(`${h}:${m}`);
    },
    [minutesStr, onChange],
  );

  const handleMinutesChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      const num = clamp(parseInt(raw, 10) || 0, 0, 59);
      const m = String(num).padStart(2, '0');
      const h = hoursStr || '00';
      onChange(`${h}:${m}`);
    },
    [hoursStr, onChange],
  );

  return (
    <div
      className="flex items-center gap-1.5 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:**:pointer-events-none"
      id={id}
      data-disabled={disabled || undefined}
    >
      <Input
        type="number"
        min={0}
        max={23}
        value={hoursStr}
        onChange={handleHoursChange}
        className="w-11 px-1 text-center"
        placeholder="00"
        disabled={disabled}
        aria-label="시"
      />
      <span className="text-xs">:</span>
      <Input
        type="number"
        min={0}
        max={59}
        value={minutesStr}
        onChange={handleMinutesChange}
        className="w-11 px-1 text-center"
        placeholder="00"
        disabled={disabled}
        aria-label="분"
      />
      {value && !disabled && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          onClick={() => onChange(null)}
        >
          지우기
        </Button>
      )}
    </div>
  );
}