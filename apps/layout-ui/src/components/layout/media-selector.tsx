import * as React from 'react';
import { Newspaper, Check } from 'lucide-react';
import {
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from '@/components/ui/sidebar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { usePlannerMedia } from '@/contexts/planner-media-context';

export function MediaSelector(): React.ReactElement {
  const { mediaUid, setMediaUid, medias } = usePlannerMedia();
  const { state } = useSidebar();
  const isCollapsed = state === 'collapsed';

  if (isCollapsed) {
    return (
      <div className="p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    tooltip="매체 선택"
                    className="group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-2!"
                  />
                }
              >
                <Newspaper className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="start" className="w-40">
                {medias.map((media) => (
                  <DropdownMenuItem
                    key={media.uid}
                    onClick={() => setMediaUid(media.uid)}
                  >
                    <Check className={media.uid === mediaUid ? 'size-4' : 'size-4 opacity-0'} />
                    {media.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </div>
    );
  }

  return (
    <div className="p-2">
      <Select value={mediaUid} onValueChange={(v) => setMediaUid(v ?? '')}>
        <SelectTrigger className="w-full bg-transparent border-sidebar-border hover:bg-sidebar-accent">
          <SelectValue placeholder="매체 선택">
            {mediaUid ? (medias.find((m) => m.uid === mediaUid)?.name ?? '매체 선택') : '매체 선택'}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {medias.map((media) => (
            <SelectItem key={media.uid} value={media.uid}>
              {media.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}