import * as React from 'react';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { CalendarDays, CalendarOff, CalendarRange, FileText, Heading, LayoutTemplate, Palette } from 'lucide-react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { AppShell, type NavGroup } from '@/components/layout/app-shell';

const PLAN_ITEMS = [
  { label: '일일계획' as const, icon: CalendarDays, to: '/planner/daily' as const },
  { label: '주간계획' as const, icon: CalendarRange, to: '/planner/weekly' as const },
];

const TEMPLATE_ITEMS = [
  { label: '면머리' as const, icon: Heading, to: '/planner/header' as const },
  { label: '템플릿' as const, icon: LayoutTemplate, to: '/planner/template' as const },
];

const CODE_ITEMS = [
  { label: '색상' as const, icon: Palette, to: '/planner/color-info' as const },
  { label: '면정보' as const, icon: FileText, to: '/planner/page' as const },
  { label: '휴간일' as const, icon: CalendarOff, to: '/planner/holiday' as const },
];

const PLANNER_GROUPS: readonly NavGroup[] = [
  { label: '지면계획', items: PLAN_ITEMS },
  { label: '템플릿', items: TEMPLATE_ITEMS },
  { label: '코드', items: CODE_ITEMS },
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
  const { mediaUid, setMediaUid, medias } = usePlannerMedia();

  const plannerMediaSelector = (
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
  );

  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <AppShell roleLabel="Planner" groups={PLANNER_GROUPS} mediaSelector={plannerMediaSelector}>
            <Outlet />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}