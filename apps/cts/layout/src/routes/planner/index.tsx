import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/planner/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPlanner } = context.auth.user ?? {};
    if (isAdmin !== true && isPlanner !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: PlannerPage,
});

function PlannerPage(): React.ReactElement {
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">지면기획 페이지</h1>
      <p className="text-muted-foreground">좌측 메뉴에서 항목을 선택하세요.</p>
    </div>
  );
}