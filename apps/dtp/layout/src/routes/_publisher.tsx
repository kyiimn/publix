import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { BookOpen, Layers, ShieldCheck } from 'lucide-react';
import { SidebarProvider, TooltipProvider, type NavGroup, type NavItem } from '@publix/ui';
import { AppShell } from '@/components/layout';
import { useAuth } from '@/stores/auth-store';

/**
 * Publisher section layout — the shared shell wrapping the publisher routes
 * (`/` title list and `/editions/$titleUid`). Mirrors the CTS section-layout
 * idiom with the DTP user footer injected by the app `AppShell` wrapper.
 *
 * @returns The publisher section element with the authenticated route outlet.
 * @throws This component does not throw.
 */
const PublisherLayout = (): React.ReactElement => {
  const { user } = useAuth();
  const canManage = user?.companyRole === 'ADMIN' || user?.companyRole === 'OPERATOR';

  const items: readonly NavItem[] = [
    { label: '출판물 목록', icon: BookOpen, to: '/' },
    { label: '구성 템플릿', icon: Layers, to: '/compositions' },
    ...(canManage ? [{ label: '관리', icon: ShieldCheck, to: '/admin' }] : []),
  ];
  const groups: readonly NavGroup[] = [{ items }];

  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <AppShell roleLabel="출판물" groups={groups}>
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
};

export const Route = createFileRoute('/_publisher')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) throw redirect({ to: '/login' });
  },
  component: PublisherLayout,
});
