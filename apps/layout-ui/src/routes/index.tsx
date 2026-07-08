import * as React from 'react';

import { createFileRoute } from '@tanstack/react-router';

import { LoginPage } from '@/pages/login-page';

export const Route = createFileRoute('/')({
  component: IndexPage,
});

function IndexPage(): React.ReactElement {
  return <LoginPage />;
}