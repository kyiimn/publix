import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/monitor/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: MonitorPage,
});

function MonitorPage(): React.ReactElement {
  return <div>모니터링 페이지</div>;
}