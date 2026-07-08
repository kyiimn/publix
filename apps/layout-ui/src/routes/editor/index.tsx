import * as React from 'react';

import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/editor/')({
  beforeLoad: ({ context }) => {
    if (context.auth.user?.isEditor !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: EditorPage,
});

function EditorPage(): React.ReactElement {
  return <div>편집자 페이지</div>;
}