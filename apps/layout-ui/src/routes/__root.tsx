import * as React from 'react';
import { createRootRouteWithContext, Outlet, useRouterState } from '@tanstack/react-router';
import type { AuthContextType } from '@/types';
import { useAuth } from '@/stores/auth-store';
import { WorkspaceProvider } from '@/contexts/workspace-context';
import { RouteSearchMemoryProvider } from '@/contexts/route-search-memory-context';
import { Toaster } from '@/components/ui/toast';
import { closeLock, closeLockIfDifferent, type LayoutLockKind } from '@/lib/layout-lock';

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

/**
 * Parse `/editor/<uid>` or `/ad-editor/<uid>` from a pathname,
 * returning the lock kind and uid, or `null` for non-editor pages.
 */
function matchEditorPath(pathname: string): { kind: LayoutLockKind; uid: string } | null {
  const editorMatch = pathname.match(/^\/editor\/([^/]+)$/);
  if (editorMatch && editorMatch[1]) return { kind: 'editor', uid: editorMatch[1] };
  const adEditorMatch = pathname.match(/^\/ad-editor\/([^/]+)$/);
  if (adEditorMatch && adEditorMatch[1]) return { kind: 'ad-editor', uid: adEditorMatch[1] };
  return null;
}

function RootComponent(): React.ReactElement {
  const { isLoading } = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  /**
   * URL change watcher — the authoritative close trigger for in-app navigation.
   *
   * Replaces the previous `useEffect` cleanup approach which was unreliable
   * under React StrictMode double-mounting. When the pathname changes:
   *
   * - `/editor/A` → `/editor/B`: releases lock on A (kept on B)
   * - `/editor/A` → `/planner`  : releases lock on A
   * - `/editor/A` → `/editor/A` : no-op (same lock)
   */
  React.useEffect(() => {
    const destination = matchEditorPath(pathname);
    closeLockIfDifferent(destination?.kind ?? null, destination?.uid ?? null);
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