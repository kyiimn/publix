import * as React from 'react';
import { AppShell as SharedAppShell, type AppShellProps as SharedAppShellProps, type NavGroup, type NavItem } from '@publix/ui';
import { SidebarUserNav } from '@/components/layout/sidebar-user-nav';

export type { NavGroup, NavItem };

export type AppShellProps = Omit<SharedAppShellProps, 'footer'>;

/**
 * layout-ui application shell — the shared `@publix/ui` AppShell wired with the
 * app's user navigation footer and icon-collapsed sidebar overflow behavior.
 *
 * @param props - Shared AppShell props minus `footer` (owned by this wrapper).
 * @returns The shared shell element with layout-ui defaults applied.
 */
export function AppShell(props: AppShellProps): React.ReactElement {
  return (
    <SharedAppShell
      {...props}
      footer={<SidebarUserNav />}
      sidebarContentClassName="group-data-[collapsible=icon]:overflow-visible"
    />
  );
}
