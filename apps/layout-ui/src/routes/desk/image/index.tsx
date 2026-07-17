import * as React from 'react';
import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/desk/image/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: ImagePage,
});

function ImagePage(): React.ReactElement {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">이미지 관리</h1>
      <p className="text-muted-foreground">이미지 목록이 여기에 표시됩니다.</p>
    </div>
  );
}
