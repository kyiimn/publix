import * as React from 'react';
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import type { AuthContextType } from '@/types';
import { useAuth } from '@/stores/auth-store';
import { WorkspaceProvider } from '@/contexts/workspace-context';
import { RouteSearchMemoryProvider } from '@/contexts/route-search-memory-context';
import { Toaster } from '@/components/ui/toast';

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