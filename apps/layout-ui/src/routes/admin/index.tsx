import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/admin/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.user?.isAdmin !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: AdminPage,
});

function AdminPage(): React.ReactElement {
  return <div>관리자 페이지</div>;
}