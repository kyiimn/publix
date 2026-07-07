import { createRootRoute, Outlet } from '@tanstack/react-router';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

/**
 * Root route layout — wraps all routes with Astryx Theme provider.
 * Dark mode follows system preference via mode="system".
 */
export const Route = createRootRoute({
  component: (): React.ReactElement => (
    <Theme theme={neutralTheme} mode="system">
      <Outlet />
    </Theme>
  ),
});