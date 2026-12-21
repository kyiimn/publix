import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { SidebarProvider, TooltipProvider } from '@publix/ui';
import { UnitProvider } from '@publix/layout-editor';
import { AdminShell } from '@/components/layout';
import { useAuth } from '@/stores/auth-store';

/**
 * Company self-service admin layout — guards `OWNER`/`ADMIN` (matching the API
 * `requireDtpAdmin` rule), mounts the shared AppShell with admin navigation, and
 * provides `UnitProvider` for the unit settings dialog.
 *
 * @returns The admin layout element with the nested admin route outlet.
 * @throws This component does not throw.
 *
 * @example
 * ```tsx
 * <Route path="/admin" component={AdminLayout} />
 * ```
 */
function AdminLayout(): React.ReactElement {
  const { user } = useAuth();
  return (
    <UnitProvider companyUid={user?.companyUid ?? ''}>
      <SidebarProvider className="max-h-svh">
        <TooltipProvider>
          <AdminShell>
            <Outlet />
          </AdminShell>
        </TooltipProvider>
      </SidebarProvider>
    </UnitProvider>
  );
}

export const Route = createFileRoute('/admin')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
    const role = context.auth.user?.companyRole;
    if (role !== 'ADMIN' && role !== 'OPERATOR') throw redirect({ to: '/' });
  },
  component: AdminLayout,
});
