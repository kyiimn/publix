import * as React from 'react';
import { CalendarIcon } from 'lucide-react';
import {
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from '@/components/ui/sidebar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { DatePicker } from '@/components/ui/date-picker';
import { format, parse } from 'date-fns';
import { ko } from 'date-fns/locale/ko';

export type PubDateSelectorProps = {
  value: string;
  onChange: (value: string) => void;
};

export function PubDateSelector({ value, onChange }: PubDateSelectorProps): React.ReactElement {
  const { state } = useSidebar();
  const isCollapsed = state === 'collapsed';
  const [open, setOpen] = React.useState(false);

  const parsedDate = React.useMemo(() => {
    if (!value || value.length !== 8) return undefined;
    const date = parse(value, 'yyyyMMdd', new Date());
    return isNaN(date.getTime()) ? undefined : date;
  }, [value]);

  const handleSelect = React.useCallback(
    (date: Date | undefined) => {
      if (!date) {
        onChange('');
        return;
      }
      onChange(format(date, 'yyyyMMdd'));
      setOpen(false);
    },
    [onChange],
  );

  if (isCollapsed) {
    return (
      <div className="p-2 pt-0">
        <SidebarMenu>
          <SidebarMenuItem>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger
                render={
                  <SidebarMenuButton
                    tooltip="게재일"
                    className="group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-2!"
                  />
                }
              >
                <CalendarIcon className="size-4" />
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start" side="right">
                <Calendar
                  mode="single"
                  selected={parsedDate}
                  onSelect={handleSelect}
                  locale={ko}
                  captionLayout="label"
                />
              </PopoverContent>
            </Popover>
          </SidebarMenuItem>
        </SidebarMenu>
      </div>
    );
  }

  return (
    <div className="p-2 pt-0">
      <DatePicker className="bg-transparent border-sidebar-border hover:bg-sidebar-accent" value={value} onChange={onChange} placeholder="게재일" />
    </div>
  );
}