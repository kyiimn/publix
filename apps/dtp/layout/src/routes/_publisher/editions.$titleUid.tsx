import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { EditionsDialog } from '@/components/edition';

const EditionsDialogRoute = (): React.ReactElement => {
  const { titleUid } = Route.useParams();
  const navigate = useNavigate();

  return (
    <EditionsDialog
      open
      onOpenChange={() => {
        void navigate({ to: '/' });
      }}
      titleUid={titleUid}
      onOpenEditor={(documentUid) => {
        void navigate({
          to: '/editor/$documentUid',
          params: { documentUid },
        });
      }}
    />
  );
};

export const Route = createFileRoute('/_publisher/editions/$titleUid')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: EditionsDialogRoute,
});
