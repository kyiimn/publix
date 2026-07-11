import * as React from 'react';
import { createFileRoute, Outlet, redirect, Link, useRouterState } from '@tanstack/react-router';
import { CalendarDays, CalendarOff, CalendarRange, FileText, Heading, LayoutTemplate, NewspaperIcon, Palette } from 'lucide-react';
import { SidebarProvider } from '@/components/ui/sidebar';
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
import { TooltipProvider } from '@/components/ui/tooltip';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { SidebarUserNav } from '@/components/layout/sidebar-user-nav';

const PLAN_ITEMS = [
  { label: '일일계획' as const, icon: CalendarDays, to: '/planner/daily' as const },
  { label: '주간계획' as const, icon: CalendarRange, to: '/planner/weekly' as const },
];

const TEMPLATE_ITEMS = [
  { label: '템플릿' as const, icon: LayoutTemplate, to: '/planner/template' as const },
  { label: '면머리' as const, icon: Heading, to: '/planner/header' as const },
];

const CODE_ITEMS = [
  { label: '면정보' as const, icon: FileText, to: '/planner/page' as const },
  { label: '색상' as const, icon: Palette, to: '/planner/color-info' as const },
  { label: '휴간일' as const, icon: CalendarOff, to: '/planner/holiday' as const },
];

export const Route = createFileRoute('/planner')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPlanner } = context.auth.user ?? {};
    if (isPlanner !== true && isAdmin !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: PlannerLayout,
});

function PlannerLayout(): React.ReactElement {
  return (
    <SidebarProvider>
      <TooltipProvider>
        <PlannerAppShell>
          <Outlet />
        </PlannerAppShell>
      </TooltipProvider>
    </SidebarProvider>
  );
}

interface PlannerAppShellProps {
  children: React.ReactNode;
}

function PlannerAppShell({ children }: PlannerAppShellProps): React.ReactElement {
  const locationPath = useRouterState({ select: (s) => s.location.pathname });
  const { mediaUid, setMediaUid, medias } = usePlannerMedia();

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
                  <span className="truncate text-xs">Planner</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
                <Select value={mediaUid} onValueChange={(v) => setMediaUid(v ?? '')}>
                <SelectTrigger className="w-full bg-white">
                  <SelectValue placeholder="매체 선택">
                    {mediaUid ? (medias.find((m) => m.uid === mediaUid)?.name ?? '매체 선택') : '매체 선택'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {medias.map((media) => (
                    <SelectItem key={media.uid} value={media.uid}>
                      {media.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>지면계획</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {PLAN_ITEMS.map((item) => (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      render={<Link to={item.to as '/planner/daily'} />}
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
          <SidebarGroup>
            <SidebarGroupLabel>템플릿</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {TEMPLATE_ITEMS.map((item) => (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      render={<Link to={item.to as '/planner/template'} />}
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
          <SidebarGroup>
            <SidebarGroupLabel>코드</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {CODE_ITEMS.map((item) => (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      render={<Link to={item.to as '/planner/holiday'} />}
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
        </SidebarContent>
        <SidebarUserNav />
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