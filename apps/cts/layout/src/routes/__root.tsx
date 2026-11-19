import * as React from 'react';
import { createRootRouteWithContext, Outlet, useRouterState } from '@tanstack/react-router';
import type { AuthContextType } from '@/types';
import { useAuth } from '@/stores/auth-store';
import { WorkspaceProvider } from '@/contexts/workspace-context';
import { RouteSearchMemoryProvider, Toaster } from '@publix/ui';
import { closeLock, closeLockIfDifferent, closeLockOfOtherKind } from '@/lib/layout-lock';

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
   * URL change watcher — releases the layout lock based on the destination
   * section. Same-kind uid transitions (`/editor/A` → `/editor/B`, bare close)
   * are owned by the merged route component via `transitionLock`/`handleClose`,
   * so this watcher only handles leaving the editor sections entirely and
   * cross-kind moves (`/editor/A` → `/ad-editor`), which would otherwise leak
   * the previous section's lock on the server.
   */
  React.useEffect(() => {
    const destKind = pathname.startsWith('/ad-editor')
      ? 'ad-editor'
      : pathname.startsWith('/editor')
        ? 'editor'
        : null;
    if (destKind === null) {
      closeLockIfDifferent(null, null);
      return;
    }
    closeLockOfOtherKind(destKind);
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