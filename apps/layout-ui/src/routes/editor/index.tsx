import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/editor/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isEditor } = context.auth.user ?? {};
    if (isAdmin !== true && isEditor !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: EditorPage,
});

function EditorPage(): React.ReactElement {
  return <div>지면편집 페이지</div>;
}