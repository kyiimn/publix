import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { BookOpen, Layers, LayoutTemplate } from 'lucide-react';
import { SidebarProvider, TooltipProvider, type NavGroup, type NavItem } from '@publix/ui';
import { AppShell } from '@/components/layout';

/**
 * Publisher section layout — the shared shell wrapping the publisher routes
 * (`/` title list; `/editions/$titleUid` is retained as a deep-link dialog entry). Mirrors the CTS section-layout
 * idiom with the DTP user footer injected by the app `AppShell` wrapper.
 *
 * @returns The publisher section element with the authenticated route outlet.
 * @throws This component does not throw.
 */
const PublisherLayout = (): React.ReactElement => {
  const items: readonly NavItem[] = [
    { label: '출판물', icon: BookOpen, to: '/' },
    { label: '북 구성 템플릿', icon: Layers, to: '/book-compositions' },
    { label: '문서 템플릿', icon: LayoutTemplate, to: '/templates' },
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
