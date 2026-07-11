import { type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import {
  Users,
  Landmark,
  Newspaper,
  NewspaperIcon,
  Layers,
  BookCopy,
  MapPin,
  Megaphone,
  Map,
  Type,
  Palette,
  FileText,
  LayoutGrid,
  CalendarOff,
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
import { SidebarUserNav } from '@/components/layout/sidebar-user-nav';

/** Pages that accept a mediaUid search param — navigating between these preserves the filter. */
const MEDIA_FILTER_ITEMS = new Set([
  '/admin/section',
  '/admin/region',
  '/admin/edition',
  '/admin/ad',
  '/admin/ad-region',
  '/admin/page',
  '/admin/page-struct',
  '/admin/holiday',
]);

const ACCOUNT_ITEMS = [
  { label: '사용자', icon: Users, to: '/admin/user' as const },
  { label: '부서', icon: Landmark, to: '/admin/dept' as const },
] as const;

const PUBLISH_ITEMS = [
  { label: '매체', icon: Newspaper, to: '/admin/media' as const },
  { label: '섹션', icon: Layers, to: '/admin/section' as const },
  { label: '판', icon: BookCopy, to: '/admin/edition' as const },
  { label: '지역', icon: MapPin, to: '/admin/region' as const },
  { label: '광고규격', icon: Megaphone, to: '/admin/ad' as const },
  { label: '광고지역', icon: Map, to: '/admin/ad-region' as const },
] as const;

const LAYOUT_ITEMS = [
  { label: '글꼴', icon: Type, to: '/admin/font-info' as const },
  { label: '색상', icon: Palette, to: '/admin/color-info' as const },
  { label: '면정보', icon: FileText, to: '/admin/page' as const },
  { label: '지면구조', icon: LayoutGrid, to: '/admin/page-struct' as const },
  { label: '휴간일', icon: CalendarOff, to: '/admin/holiday' as const },
] as const;

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps): React.ReactElement {
  const locationPath = useRouterState({ select: (s) => s.location.pathname });
  const searchParams = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const mediaUid = typeof searchParams.mediaUid === 'string' ? searchParams.mediaUid : '';

  /** Build link props that carry mediaUid to pages that accept it. */
  const linkProps = (to: string) =>
    MEDIA_FILTER_ITEMS.has(to) && mediaUid
      ? { to, search: { mediaUid } }
      : { to };

  return (
    <>
      <Sidebar>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
              >
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <NewspaperIcon className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">PaperGen</span>
                  <span className="truncate text-xs">Admin</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>계정</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {ACCOUNT_ITEMS.map((item) => (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      render={<Link to={item.to} />}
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
          <Separator />
          <SidebarGroup>
            <SidebarGroupLabel>게재</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {PUBLISH_ITEMS.map((item) => (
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
          <Separator />
          <SidebarGroup>
            <SidebarGroupLabel>조판</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-2">
                {LAYOUT_ITEMS.map((item) => (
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