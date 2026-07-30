import { type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import {
  Building2,
  Users,
  Landmark,
  Newspaper,
  FileText,
  PanelLeftCloseIcon,
  PanelLeftIcon,
} from 'lucide-react';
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
import { useRouteSearchMemory } from '@/contexts/route-search-memory-context';

const MANAGEMENT_ITEMS = [
  { label: '업체', icon: Building2, to: '/company' as const, requiresCompanyUid: false },
  { label: '사용자', icon: Users, to: '/user' as const, requiresCompanyUid: true },
  { label: '부서', icon: Landmark, to: '/dept' as const, requiresCompanyUid: true },
  { label: '매체', icon: Newspaper, to: '/media' as const, requiresCompanyUid: true },
] as const;

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps): React.ReactElement {
  const { state } = useSidebar();
  const locationPath = useRouterState({ select: (s) => s.location.pathname });
  const companyUid = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>).companyUid as string | undefined,
  }) ?? '';
  const { getSearch } = useRouteSearchMemory();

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
              <span className="truncate text-xs">System</span>
            </div>
          </div>
          <SidebarTrigger className="group-data-[collapsible=icon]:mx-auto">
            {state === 'collapsed' ? <PanelLeftIcon /> : <PanelLeftCloseIcon />}
            <span className="sr-only">Toggle Sidebar</span>
          </SidebarTrigger>
        </SidebarHeader>
        <Separator />
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>계정</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {MANAGEMENT_ITEMS.map((item) => {
                  const saved = getSearch(item.to);
                  const linkProps = item.requiresCompanyUid && companyUid
                    ? { to: item.to, search: { ...(saved ?? {}), companyUid } }
                    : saved
                      ? { to: item.to, search: saved }
                      : { to: item.to };
                  return (
                    <SidebarMenuItem key={item.label}>
                      <SidebarMenuButton
                        isActive={locationPath === item.to}
                        render={<Link {...linkProps} />}
                        tooltip={item.label}
                      >
                        <item.icon className="size-4" />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <Separator />
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton>
                    <FileText className="size-4" />
                    <span>로그</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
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
