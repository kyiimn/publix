"use client"

import * as React from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { PanelLeftCloseIcon, PanelLeftIcon } from 'lucide-react';
import { Logo } from '../Logo';
import { useRouteSearchMemory } from '../../contexts/route-search-memory-context';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarInset,
  SidebarTrigger,
  useSidebar,
} from '../ui/sidebar';
import { Separator } from '../ui/separator';

/** A single sidebar navigation entry. Provide `to` for router links, `onClick` for actions. */
export type NavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Route target. When set, the item renders as a `<Link>` and gets active styling. */
  to?: string;
  /** Click handler for action items (rendered as a button instead of a link). */
  onClick?: () => void;
};

/** A labelled group of navigation entries. `label` is optional (unlabelled group). */
export type NavGroup = {
  label?: string;
  items: readonly NavItem[];
};

/** Link descriptor returned by {@link AppShellProps.linkProps}. */
export type AppShellLinkProps = {
  to: string;
  search?: Record<string, unknown>;
};

export type AppShellProps = {
  /** Route content rendered inside the sidebar inset. */
  children: React.ReactNode;
  /** Secondary label under the brand name (e.g. `관리`, `System`). */
  roleLabel: string;
  /** Navigation groups rendered in the sidebar content. */
  groups: readonly NavGroup[];
  /** Render a separator between nav groups. Defaults to `true`. */
  separateGroups?: boolean;
  /** Optional slot rendered above the nav groups (e.g. a media selector). */
  mediaSelector?: React.ReactNode;
  /** Optional slot rendered as the sidebar footer (e.g. a user nav). */
  footer?: React.ReactNode;
  /**
   * Overrides the link props for a nav target. Defaults to injecting the
   * target's saved search params from `RouteSearchMemoryProvider`.
   */
  linkProps?: (to: string) => AppShellLinkProps;
  /** Brand label shown next to the logo. Defaults to `PUBLIX`. */
  brandLabel?: string;
  /** Extra classes for the `SidebarContent` element. */
  sidebarContentClassName?: string;
};

/**
 * Shared application shell: a collapsible icon sidebar with a brand header,
 * nav groups, optional media selector + footer slots, and a content inset.
 *
 * Both `apps/cts/layout` and `apps/cts/system` render this component, passing
 * their own nav configuration. Nav links default to restoring saved search
 * params via `useRouteSearchMemory`, so a `RouteSearchMemoryProvider` must be
 * mounted above the shell.
 *
 * @param props - see {@link AppShellProps}.
 * @returns The sidebar + content shell element.
 * @throws {Error} When rendered without a `RouteSearchMemoryProvider` and no
 *   explicit `linkProps` is supplied (the default link props read saved search).
 *
 * @example
 * // App-specific configuration wrapper
 * <SidebarProvider>
 *   <TooltipProvider>
 *     <RouteSearchMemoryProvider>
 *       <AppShell roleLabel="관리" groups={ADMIN_GROUPS}>
 *         <Outlet />
 *       </AppShell>
 *     </RouteSearchMemoryProvider>
 *   </TooltipProvider>
 * </SidebarProvider>
 */
export function AppShell({
  children,
  roleLabel,
  groups,
  separateGroups = true,
  mediaSelector,
  footer,
  linkProps: linkPropsProp,
  brandLabel = 'PUBLIX',
  sidebarContentClassName,
}: AppShellProps): React.ReactElement {
  const { state } = useSidebar();
  const locationPath = useRouterState({ select: (s) => s.location.pathname });
  const { getSearch } = useRouteSearchMemory();

  const linkProps = linkPropsProp ?? ((to: string): AppShellLinkProps => {
    const saved = getSearch(to);
    return saved ? { to, search: saved } : { to };
  });

  return (
    <>
      <Sidebar collapsible="icon">
        <SidebarHeader className="flex-row items-start justify-between gap-2 group-data-[collapsible=icon]:justify-center">
          <div className="flex min-w-0 items-center gap-2 overflow-hidden p-2 group-data-[collapsible=icon]:hidden">
            <div className="flex aspect-square w-8 h-8 shrink-0 items-center justify-center bg-primary text-primary-foreground p-1">
              <Logo />
            </div>
            <div className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate font-semibold">{brandLabel}</span>
              <span className="truncate text-xs">{roleLabel}</span>
            </div>
          </div>
          <SidebarTrigger className="group-data-[collapsible=icon]:mx-auto">
            {state === 'collapsed' ? <PanelLeftIcon /> : <PanelLeftCloseIcon />}
            <span className="sr-only">Toggle Sidebar</span>
          </SidebarTrigger>
        </SidebarHeader>
        <Separator />
        <SidebarContent className={sidebarContentClassName}>
          {mediaSelector}
          {mediaSelector && <Separator />}
          {groups.map((group, gi) => (
            <React.Fragment key={group.label ?? `group-${gi}`}>
              {gi > 0 && separateGroups && <Separator />}
              <SidebarGroup>
                {group.label && <SidebarGroupLabel>{group.label}</SidebarGroupLabel>}
                <SidebarGroupContent>
                  <SidebarMenu className="space-y-2">
                    {group.items.map((item) => (
                      <SidebarMenuItem key={item.label}>
                        <SidebarMenuButton
                          {...(item.to
                            ? { render: <Link {...linkProps(item.to)} />, isActive: locationPath === item.to }
                            : { onClick: item.onClick })}
                          tooltip={item.label}
                        >
                          <item.icon className="size-4" />
                          <span className="text-sm">{item.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </React.Fragment>
          ))}
        </SidebarContent>
        {footer}
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="overflow-hidden">
        <div className="flex h-full flex-col overflow-hidden p-4">
          {children}
        </div>
      </SidebarInset>
    </>
  );
}
