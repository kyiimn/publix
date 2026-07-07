import * as React from 'react';
import { Calendar } from '@/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CalendarIcon } from 'lucide-react';
import { ko } from 'date-fns/locale/ko';

function formatDate(date: Date | undefined): string {
  if (!date) return '';
  return date.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function toDatetimeLocal(date: Date | undefined): string {
  if (!date) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface DateTimePickerProps {
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  disabled?: boolean | undefined;
  id?: string | undefined;
}

export function DateTimePicker({
  value,
  onChange,
  disabled = false,
  id,
}: DateTimePickerProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const [timeHours, setTimeHours] = React.useState('00');
  const [timeMinutes, setTimeMinutes] = React.useState('00');

  const parsedDate = React.useMemo(() => {
    if (!value) return undefined;
    const d = new Date(value);
    return isNaN(d.getTime()) ? undefined : d;
  }, [value]);

  // Sync time inputs when date changes
  React.useEffect(() => {
    if (parsedDate) {
      setTimeHours(String(parsedDate.getHours()).padStart(2, '0'));
      setTimeMinutes(String(parsedDate.getMinutes()).padStart(2, '0'));
    }
  }, [parsedDate]);

  const handleSelect = React.useCallback(
    (date: Date | undefined) => {
      if (!date) {
        onChange(null);
        return;
      }
      // Preserve time from current value, or default to 00:00
      const hours = parseInt(timeHours, 10) || 0;
      const minutes = parseInt(timeMinutes, 10) || 0;
      date.setHours(hours, minutes, 0, 0);
      onChange(date.toISOString());
    },
    [timeHours, timeMinutes, onChange],
  );

  const handleTimeChange = React.useCallback(
    (hours: string, minutes: string) => {
      if (!parsedDate) return;
      const d = new Date(parsedDate);
      d.setHours(parseInt(hours, 10) || 0, parseInt(minutes, 10) || 0, 0, 0);
      onChange(d.toISOString());
    },
    [parsedDate, onChange],
  );

  const displayValue = React.useMemo(() => {
    if (!parsedDate) return '';
    return toDatetimeLocal(parsedDate);
  }, [parsedDate]);

  return (
    <div className="flex gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              disabled={disabled}
              className="w-full justify-start text-left font-normal"
              id={id}
            />
          }
        >
          <CalendarIcon className="mr-2 h-4 w-4" />
          {parsedDate ? formatDate(parsedDate) : '날짜를 선택하세요'}
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start" side="bottom">
          <Calendar
            mode="single"
            selected={parsedDate}
            onSelect={handleSelect}
            locale={ko}
            captionLayout="label"
          />
          <div className="border-t p-3">
            <div className="flex items-center gap-2">
              <Label className="text-xs shrink-0">시간</Label>
              <Input
                type="number"
                min={0}
                max={23}
                value={parsedDate ? timeHours : ''}
                onChange={(e) => {
                  const h = e.target.value;
                  setTimeHours(h);
                  if (parsedDate && h.length === 2) {
                    handleTimeChange(h, timeMinutes);
                  }
                }}
                className="w-16 text-center"
                placeholder="00"
                disabled={!parsedDate}
              />
              <span className="text-sm">:</span>
              <Input
                type="number"
                min={0}
                max={59}
                value={parsedDate ? timeMinutes : ''}
                onChange={(e) => {
                  const m = e.target.value;
                  setTimeMinutes(m);
                  if (parsedDate && m.length === 2) {
                    handleTimeChange(timeHours, m);
                  }
                }}
                className="w-16 text-center"
                placeholder="00"
                disabled={!parsedDate}
              />
            </div>
          </div>
        </PopoverContent>
      </Popover>
      {parsedDate && !disabled && (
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