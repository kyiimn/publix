import * as React from 'react';
import { AppShell as SharedAppShell, type AppShellProps as SharedAppShellProps } from '@publix/ui';
import { SidebarUserNav } from '@/components/layout/sidebar-user-nav';

export type AppShellProps = Omit<SharedAppShellProps, 'footer'>;

/**
 * dtp/layout application shell — the shared `@publix/ui` AppShell wired with the
 * app's user navigation footer and icon-collapsed sidebar overflow behavior.
 *
 * @param props - Shared AppShell props minus `footer` (owned by this wrapper).
 * @returns The shared shell element with dtp/layout defaults applied.
 * @throws This component does not throw.
 */
export const AppShell = (props: AppShellProps): React.ReactElement => (
  <SharedAppShell
    {...props}
    footer={<SidebarUserNav />}
    sidebarContentClassName="group-data-[collapsible=icon]:overflow-visible"
  />
);
