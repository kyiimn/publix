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
import { useWorkspace } from '@/contexts/workspace-context';

export function PubDateSelector(): React.ReactElement {
  const { pubDate, setPubDate } = useWorkspace();
  const { state } = useSidebar();
  const isCollapsed = state === 'collapsed';
  const [open, setOpen] = React.useState(false);

  const parsedDate = React.useMemo(() => {
    if (!pubDate || pubDate.length !== 8) return undefined;
    const date = parse(pubDate, 'yyyyMMdd', new Date());
    return isNaN(date.getTime()) ? undefined : date;
  }, [pubDate]);

  const handleSelect = React.useCallback(
    (date: Date | undefined) => {
      if (!date) {
        setPubDate('');
        return;
      }
      setPubDate(format(date, 'yyyyMMdd'));
      setOpen(false);
    },
    [setPubDate],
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
      <DatePicker className="bg-transparent border-sidebar-border hover:bg-sidebar-accent" value={pubDate} onChange={setPubDate} placeholder="게재일" />
    </div>
  );
}