import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { MonitorDot, Send } from 'lucide-react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell, type NavGroup } from '@/components/layout/app-shell';
import { MediaSelector } from '@/components/layout/media-selector';

const MONITOR_ITEMS = [
  { label: '지면 모니터링', icon: MonitorDot, to: '/print-control/monitor' as const },
] as const;

const SEND_ITEMS = [
  { label: '전송', icon: Send, to: '/print-control/sender' as const },
] as const;

const PRINT_CONTROL_GROUPS: readonly NavGroup[] = [
  { items: [...MONITOR_ITEMS, ...SEND_ITEMS] },
];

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
            roleLabel="공정관리"
            groups={PRINT_CONTROL_GROUPS}
            mediaSelector={<MediaSelector />}
          >
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}