import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell, type NavGroup } from '@/components/layout/app-shell';
import { MediaSelector } from '@/components/layout/media-selector';
import { PubDateSelector } from '@/components/layout/pub-date-selector';

const EDITOR_GROUPS: readonly NavGroup[] = [];

const today = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

export const Route = createFileRoute('/editor')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isEditor } = context.auth.user ?? {};
    if (isAdmin !== true && isEditor !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: EditorLayout,
});

function EditorLayout(): React.ReactElement {
  const [pubDate, setPubDate] = React.useState<string>(today());

  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <AppShell
            roleLabel="Editor"
            groups={EDITOR_GROUPS}
            mediaSelector={<MediaSelector />}
            pubDateSelector={<PubDateSelector value={pubDate} onChange={setPubDate} />}
          >
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}