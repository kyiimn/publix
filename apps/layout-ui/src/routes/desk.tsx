import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { FileText, ImageIcon, Megaphone } from 'lucide-react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { AppShell, type NavGroup } from '@/components/layout/app-shell';

const CONTENT_ITEMS = [
  { label: '기사', icon: FileText, to: '/desk/article' as const },
  { label: '이미지', icon: ImageIcon, to: '/desk/image' as const },
  { label: '광고', icon: Megaphone, to: '/desk/ad' as const },
] as const;

const DESK_GROUPS: readonly NavGroup[] = [
  { label: '콘텐츠', items: CONTENT_ITEMS },
];

export const Route = createFileRoute('/desk')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: DeskLayout,
});

function DeskLayout(): React.ReactElement {
  const { mediaUid, setMediaUid, medias } = usePlannerMedia();

  const deskMediaSelector = (
    <Select value={mediaUid} onValueChange={(v) => setMediaUid(v ?? '')}>
      <SelectTrigger className="w-full bg-white">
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
  );

  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <AppShell roleLabel="Desk" groups={DESK_GROUPS} mediaSelector={deskMediaSelector}>
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}
