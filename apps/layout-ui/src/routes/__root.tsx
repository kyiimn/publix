import * as React from 'react';
import { createRootRouteWithContext, Outlet, useRouterState } from '@tanstack/react-router';
import type { AuthContextType } from '@/types';
import { useAuth } from '@/stores/auth-store';
import { WorkspaceProvider } from '@/contexts/workspace-context';
import { RouteSearchMemoryProvider } from '@/contexts/route-search-memory-context';
import { Toaster } from '@/components/ui/toast';
import { closeLock, closeLockIfDifferent } from '@/lib/layout-lock';

export type AuthRouterContext = {
  auth: AuthContextType;
};

/**
 * Full-page loading spinner displayed while auth session restoration is in progress.
 * Prevents route guards from evaluating with incomplete auth state.
 */
const AuthLoadingSpinner: React.FC = (): React.ReactElement => (
  <div className="flex h-screen items-center justify-center">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-primary" />
  </div>
);

export const Route = createRootRouteWithContext<AuthRouterContext>()({
  component: RootComponent,
});

function RootComponent(): React.ReactElement {
  const { isLoading } = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  /**
   * URL change watcher — releases the layout lock when the user navigates
   * out of the editor section entirely. After the route merge, uid
   * transitions happen inside the merged component via `transitionLock`,
   * so this watcher only needs to handle the "leave editor" case.
   */
  React.useEffect(() => {
    const isInEditor = pathname.startsWith('/editor') || pathname.startsWith('/ad-editor');
    if (!isInEditor) {
      closeLockIfDifferent(null, null);
    }
  }, [pathname]);

  /** Release the layout lock on browser tab close / page hide. */
  React.useEffect(() => {
    const handleClose = (): void => {
      closeLock();
    };
    window.addEventListener('beforeunload', handleClose);
    window.addEventListener('pagehide', handleClose);
    return () => {
      window.removeEventListener('beforeunload', handleClose);
      window.removeEventListener('pagehide', handleClose);
    };
  }, []);

  if (isLoading) {
    return <AuthLoadingSpinner />;
  }

  return (
    <WorkspaceProvider>
      <RouteSearchMemoryProvider>
        <Outlet />
        <Toaster />
      </RouteSearchMemoryProvider>
    </WorkspaceProvider>
  );
}