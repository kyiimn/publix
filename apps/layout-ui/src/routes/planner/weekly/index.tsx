import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

export const Route = createFileRoute('/planner/weekly/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPlanner } = context.auth.user ?? {};
    if (isAdmin !== true && isPlanner !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: WeeklyPage,
});


function WeeklyPage(): React.ReactElement {
  useSaveRouteSearch();
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">주간계획</h1>
      <p className="text-muted-foreground">주간 지면 계획을 관리합니다.</p>
    </div>
  );
}
