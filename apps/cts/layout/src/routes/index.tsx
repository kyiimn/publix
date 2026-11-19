import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';

import { LoginPage } from '@/pages/login-page';
import { getRedirectPath } from '@/stores/auth-store';

export const Route = createFileRoute('/')({
  beforeLoad: ({ context }) => {
    const { auth } = context;

    if (auth.isLoading) return;

    if (auth.isAuthenticated && auth.user) {
      throw redirect({ to: getRedirectPath(auth.user) });
    }
  },
  component: IndexPage,
});

function IndexPage(): React.ReactElement {
  return <LoginPage />;
}