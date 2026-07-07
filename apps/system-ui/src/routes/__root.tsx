import { createRootRoute, Outlet } from '@tanstack/react-router';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import { AppShell } from '../components/layout/AppShell';

/**
 * Root route layout — wraps all routes with Astryx Theme provider
 * and AppShell (sidebar + header + content area).
 * Dark mode follows system preference via mode="system".
 */
export const Route = createRootRoute({
  component: (): React.ReactElement => (
    <Theme theme={neutralTheme} mode="system">
      <AppShell>
        <Outlet />
      </AppShell>
    </Theme>
  ),
});