import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell } from '@/components/layout/app-shell';

export const Route = createFileRoute('/admin')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.user?.isAdmin !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: AdminLayout,
});

function AdminLayout(): React.ReactElement {
  return (
    <SidebarProvider>
      <TooltipProvider>
        <AppShell>
          <Outlet />
        </AppShell>
      </TooltipProvider>
    </SidebarProvider>
  );
}