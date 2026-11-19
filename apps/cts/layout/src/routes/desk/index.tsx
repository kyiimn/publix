import * as React from 'react';
import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/desk/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: DeskPage,
});

function DeskPage(): React.ReactElement {
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">데스크 페이지</h1>
      <p className="text-muted-foreground">좌측 메뉴에서 항목을 선택하세요.</p>
    </div>
  );
}
