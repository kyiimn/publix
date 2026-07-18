import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { FileText, ImageIcon, Megaphone } from 'lucide-react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell, type NavGroup } from '@/components/layout/app-shell';
import { MediaSelector } from '@/components/layout/media-selector';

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
  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <AppShell roleLabel="Desk" groups={DESK_GROUPS} mediaSelector={<MediaSelector />}>
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}