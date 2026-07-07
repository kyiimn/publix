import { type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import {
  Building2,
  Users,
  Landmark,
  Newspaper,
  FileText,
  NewspaperIcon,
} from 'lucide-react';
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
  const locationPath = useRouterState({ select: (s) => s.location.pathname });
  const companyUid = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>).companyUid as string | undefined,
  }) ?? '';

  return (
    <>
      <Sidebar>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                render={
                  <div>
                    <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                      <NewspaperIcon className="size-4" />
                    </div>
                    <div className="grid flex-1 text-left text-sm leading-tight">
                      <span className="truncate font-semibold">PaperGen</span>
                      <span className="truncate text-xs">System</span>
                    </div>
                  </div>
                }
              />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>계정</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {MANAGEMENT_ITEMS.map((item) => {
                  const linkProps = item.requiresCompanyUid && companyUid
                    ? { to: item.to, search: { companyUid } }
                    : { to: item.to };
                  return (
                    <SidebarMenuItem key={item.label}>
                      <SidebarMenuButton
                        isActive={locationPath === `/system${item.to}`}
                        render={<Link {...linkProps} />}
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
      <SidebarInset>
        <main className="flex-1 overflow-auto p-4">
          {children}
        </main>
      </SidebarInset>
    </>
  );
}
