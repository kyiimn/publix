import * as React from 'react';
import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/desk/ad/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: AdPage,
});

function AdPage(): React.ReactElement {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">광고 관리</h1>
      <p className="text-muted-foreground">광고 목록이 여기에 표시됩니다.</p>
    </div>
  );
}
