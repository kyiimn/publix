import { type ReactNode, Fragment } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { NewspaperIcon } from 'lucide-react';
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
} from '@/components/ui/sidebar';
import { Separator } from '@/components/ui/separator';
import { SidebarUserNav } from '@/components/layout/sidebar-user-nav';

export type NavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  to: string;
};

export type NavGroup = {
  label: string;
  items: readonly NavItem[];
};

export type AppShellProps = {
  children: ReactNode;
  roleLabel: string;
  groups: readonly NavGroup[];
  /** Render a separator between nav groups. Defaults to true. */
  separateGroups?: boolean;
  mediaSelector?: ReactNode;
  linkProps?: (to: string) => { to: string; search?: Record<string, unknown> };
};

const defaultLinkProps = (to: string): { to: string } => ({ to });

export const AppShell = ({
  children,
  roleLabel,
  groups,
  separateGroups = true,
  mediaSelector,
  linkProps = defaultLinkProps,
}: AppShellProps): React.ReactElement => {
  const locationPath = useRouterState({ select: (s) => s.location.pathname });

  return (
    <>
      <Sidebar>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <NewspaperIcon className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">PaperGen</span>
                  <span className="truncate text-xs">{roleLabel}</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          {mediaSelector && (
            <SidebarGroup>
              <SidebarGroupContent>
                {mediaSelector}
              </SidebarGroupContent>
            </SidebarGroup>
          )}
          {groups.map((group, gi) => (
            <Fragment key={group.label}>
              {gi > 0 && separateGroups && <Separator />}
              <SidebarGroup>
                <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu className="space-y-2">
                    {group.items.map((item) => (
                      <SidebarMenuItem key={item.label}>
                        <SidebarMenuButton
                          render={<Link {...linkProps(item.to)} />}
                          isActive={locationPath === item.to}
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