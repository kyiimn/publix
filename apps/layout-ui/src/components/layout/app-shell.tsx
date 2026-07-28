import { type ReactNode, Fragment } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { PanelLeftCloseIcon, PanelLeftIcon } from 'lucide-react';
import { Logo } from 'layout-element/react';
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
} from '@/components/ui/sidebar';
import { Separator } from '@/components/ui/separator';
import { SidebarUserNav } from '@/components/layout/sidebar-user-nav';
import { useRouteSearchMemory } from '@/contexts/route-search-memory-context';

export type NavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  to?: string;
  onClick?: () => void;
};

export type NavGroup = {
  label?: string;
  items: readonly NavItem[];
};

export type AppShellProps = {
  children: ReactNode;
  roleLabel: string;
  groups: readonly NavGroup[];
  /** Render a separator between nav groups. Defaults to true. */
  separateGroups?: boolean;
  mediaSelector?: ReactNode;
  pubDateSelector?: ReactNode;
  linkProps?: (to: string) => { to: string; search?: Record<string, unknown> };
};

export const AppShell = ({
  children,
  roleLabel,
  groups,
  separateGroups = true,
  mediaSelector,
  pubDateSelector,
  linkProps: linkPropsProp,
}: AppShellProps): React.ReactElement => {
  const { state } = useSidebar();
  const locationPath = useRouterState({ select: (s) => s.location.pathname });
  const { getSearch } = useRouteSearchMemory();

  const linkProps = linkPropsProp ?? ((to: string) => {
    const saved = getSearch(to);
    return saved ? { to, search: saved } : { to };
  });

  return (
    <>
      <Sidebar collapsible="icon">
        <SidebarHeader className="flex-row items-start justify-between gap-2 group-data-[collapsible=icon]:justify-center">
          <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-md p-2 group-data-[collapsible=icon]:hidden">
            <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Logo className="size-8" />
            </div>
            <div className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate font-semibold">PaperGen</span>
              <span className="truncate text-xs">{roleLabel}</span>
            </div>
          </div>
          <SidebarTrigger className="group-data-[collapsible=icon]:mx-auto">
            {state === 'collapsed' ? <PanelLeftIcon /> : <PanelLeftCloseIcon />}
            <span className="sr-only">Toggle Sidebar</span>
          </SidebarTrigger>
        </SidebarHeader>
        <Separator />
        <SidebarContent className="group-data-[collapsible=icon]:overflow-visible">
          {mediaSelector}
          {pubDateSelector}
          <Separator />
          {groups.map((group, gi) => (
            <Fragment key={group.label ?? `group-${gi}`}>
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
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </Fragment>
          ))}
        </SidebarContent>
        <SidebarUserNav />
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="overflow-x-hidden">
        <main className="flex-1 overflow-hidden min-h-0">
          <div className="flex h-full flex-col overflow-auto p-4">
            {children}
          </div>
        </main>
      </SidebarInset>
    </>
  );
};