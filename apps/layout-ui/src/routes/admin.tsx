import * as React from 'react';
import { createFileRoute, Outlet, redirect, useRouterState } from '@tanstack/react-router';
import {
  Users,
  Landmark,
  Newspaper,
  Layers,
  BookCopy,
  MapPin,
  Megaphone,
  MapIcon,
  Type,
  Palette,
  Ruler,
  FileText,
  LayoutGrid,
  CalendarOff,
  Send,
  Printer,
  Paintbrush,
} from 'lucide-react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell, type NavGroup } from '@/components/layout/app-shell';
import { useRouteSearchMemory } from '@/contexts/route-search-memory-context';
import { UnitProvider } from '@/contexts/unit-context';
import { UnitInfoDialog } from '@/components/unit-info/unit-info-dialog';
import { useAuth } from '@/stores/auth-store';

const MEDIA_FILTER_ITEMS = new Set([
  '/admin/section',
  '/admin/region',
  '/admin/edition',
  '/admin/ad-info',
  '/admin/ad-region',
  '/admin/page',
  '/admin/page-struct',
  '/admin/text-style-preset',
  '/admin/holiday',
  '/admin/printer',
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
  { label: '광고지역', icon: MapIcon, to: '/admin/ad-region' as const },
] as const;

const OUTPUT_ITEMS = [
  { label: '전송', icon: Send, to: '/admin/output' as const },
  { label: '교정프린터', icon: Printer, to: '/admin/printer' as const },
] as const;

export const Route = createFileRoute('/admin')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.user?.isAdmin !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: AdminLayout,
});

function AdminLayout(): React.ReactElement {
  const { user } = useAuth();
  const mediaUid = useRouterState({
    select: (s) => (s.location.search as { mediaUid?: string }).mediaUid ?? '',
  });
  const { getSearch } = useRouteSearchMemory();
  const [unitDialogOpen, setUnitDialogOpen] = React.useState(false);

  const LAYOUT_ITEMS = [
    { label: '글꼴', icon: Type, to: '/admin/font-info' as const },
    { label: '색상', icon: Palette, to: '/admin/color-info' as const },
    { label: '단위', icon: Ruler, onClick: (): void => { setUnitDialogOpen(true); } },
    { label: '스타일', icon: Paintbrush, to: '/admin/text-style-preset' as const },
    { label: '면정보', icon: FileText, to: '/admin/page' as const },
    { label: '지면구조', icon: LayoutGrid, to: '/admin/page-struct' as const },
    { label: '광고규격', icon: Megaphone, to: '/admin/ad-info' as const },
    { label: '휴간일', icon: CalendarOff, to: '/admin/holiday' as const },
  ] as const;

  const ADMIN_GROUPS: readonly NavGroup[] = [
    { label: '계정', items: ACCOUNT_ITEMS },
    { label: '게재', items: PUBLISH_ITEMS },
    { label: '조판', items: LAYOUT_ITEMS },
    { label: '송출', items: OUTPUT_ITEMS },
  ];

  const buildLinkProps = (to: string) => {
    const saved = getSearch(to);
    if (MEDIA_FILTER_ITEMS.has(to) && mediaUid) {
      return { to, search: { ...(saved ?? {}), mediaUid } };
    }
    return saved ? { to, search: saved } : { to };
  };

  return (
    <UnitProvider companyUid={user?.companyUid ?? ''}>
      <SidebarProvider className="max-h-svh">
        <TooltipProvider>
          <AppShell roleLabel="관리" groups={ADMIN_GROUPS} linkProps={buildLinkProps}>
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
      <UnitInfoDialog open={unitDialogOpen} onOpenChange={setUnitDialogOpen} />
    </UnitProvider>
  );
}