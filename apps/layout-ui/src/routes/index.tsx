import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';

import { LoginPage } from '@/pages/login-page';
import { getRedirectPath } from '@/stores/auth-store';

export const Route = createFileRoute('/')({
  beforeLoad: ({ context }) => {
    const { auth } = context;

    if (auth.isAuthenticated && auth.user) {
      const redirectPath = getRedirectPath(auth.user);
      if (redirectPath) {
        throw redirect({ to: redirectPath });
      }
    }
  },
  component: IndexPage,
});

function IndexPage(): React.ReactElement {
  return <LoginPage />;
}