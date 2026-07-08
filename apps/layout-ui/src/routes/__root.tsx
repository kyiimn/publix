import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import type { AuthContextType } from '@/types';

export type AuthRouterContext = {
  auth: AuthContextType;
};

export const Route = createRootRouteWithContext<AuthRouterContext>()({
  component: (): React.ReactElement => <Outlet />,
});