import * as React from 'react';
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import { RouteSearchMemoryProvider, Toaster } from '@publix/ui';
import { useAuth, type AuthContextType } from '@/stores/auth-store';

export type AuthRouterContext = {
  auth: AuthContextType;
};

const LoadingSpinner: React.FC = () => (
  <div className="flex h-screen items-center justify-center">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-primary" />
  </div>
);

const RootComponent = (): React.ReactElement => {
  const { isLoading } = useAuth();
  if (isLoading) return <LoadingSpinner />;
  return (
    <RouteSearchMemoryProvider>
      <Outlet />
      <Toaster />
    </RouteSearchMemoryProvider>
  );
};

export const Route = createRootRouteWithContext<AuthRouterContext>()({
  component: RootComponent,
});
