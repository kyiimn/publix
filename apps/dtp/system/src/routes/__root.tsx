import * as React from 'react';
import { createRootRoute, Link, Outlet } from '@tanstack/react-router';
import { SidebarProvider, TooltipProvider, RouteSearchMemoryProvider, Toaster } from '@publix/ui';
import { AppShell } from '@/components/layout';

/**
 * Renders the not-found fallback for unknown routes.
 *
 * @returns The not-found page element.
 * @throws This component does not throw.
 */
function NotFoundComponent(): React.ReactElement {
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">페이지를 찾을 수 없습니다</h1>
      <Link to="/" className="text-primary underline">홈으로 돌아가기</Link>
    </div>
  );
}

export const Route = createRootRoute({
  component: (): React.ReactElement => (
    <SidebarProvider>
      <TooltipProvider>
        <RouteSearchMemoryProvider>
          <AppShell>
            <Outlet />
          </AppShell>
          <Toaster />
        </RouteSearchMemoryProvider>
      </TooltipProvider>
    </SidebarProvider>
  ),
  notFoundComponent: NotFoundComponent,
});
