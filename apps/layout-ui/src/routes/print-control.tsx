import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell } from '@/components/layout/app-shell';
import { MediaSelector } from '@/components/layout/media-selector';
import { PubDateSelector } from '@/components/layout/pub-date-selector';

export const Route = createFileRoute('/print-control')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPrintControl } = context.auth.user ?? {};
    if (isAdmin !== true && isPrintControl !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: PrintControlLayout,
});

function PrintControlLayout(): React.ReactElement {
  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider defaultOpen={false}>
        <TooltipProvider>
          <AppShell
            roleLabel="출력통제"
            groups={[]}
            mediaSelector={<MediaSelector />}
            pubDateSelector={<PubDateSelector />}
          >
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}