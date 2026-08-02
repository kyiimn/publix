"use client";

import * as React from "react";
import { format, parse } from "date-fns";
import { ko } from "date-fns/locale/ko";
import { CalendarIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

interface DatePickerProps {
  className?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
  placeholder?: string;
}

export function DatePicker({
  className,
  value,
  onChange,
  disabled = false,
  id,
  placeholder = "날짜를 선택하세요",
}: DatePickerProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const [displayMonth, setDisplayMonth] = React.useState<Date | undefined>(undefined);

  const parsedDate = React.useMemo(() => {
    if (!value || value.length !== 8) return undefined;
    const date = parse(value, "yyyyMMdd", new Date());
    return isNaN(date.getTime()) ? undefined : date;
  }, [value]);

  // Sync display month when the externally selected date changes
  React.useEffect(() => {
    if (parsedDate) {
      setDisplayMonth(parsedDate);
    }
  }, [parsedDate]);

  const displayText = React.useMemo(() => {
    if (!parsedDate) return placeholder;
    return value;
  }, [parsedDate, placeholder, value]);

  const handleSelect = React.useCallback(
    (date: Date | undefined) => {
      if (!date) {
        setOpen(false);
        return;
      }
      onChange(format(date, "yyyyMMdd"));
      setOpen(false);
    },
    [onChange],
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            disabled={disabled}
            className={cn("w-full justify-start text-left font-normal", !parsedDate && "text-muted-foreground", className)}
            id={id}
          />
        }
      >
        <CalendarIcon className="mr-2 h-4 w-4" />
        {displayText}
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start" side="bottom">
        <Calendar
          mode="single"
          selected={parsedDate}
          month={displayMonth}
          onMonthChange={setDisplayMonth}
          onSelect={handleSelect}
          locale={ko}
          captionLayout="label"
        />
      </PopoverContent>
    </Popover>
  );
}