import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { PublicationWorkspaceDialog } from '@/components/publication-workspace';

const EditionsWorkspaceRoute = (): React.ReactElement => {
  const { titleUid } = Route.useParams();
  const navigate = useNavigate();

  return (
    <PublicationWorkspaceDialog
      open
      onOpenChange={() => {
        void navigate({ to: '/' });
      }}
      initialTitleUid={titleUid}
      onOpenDocument={(documentUid) => {
        void navigate({
          to: '/editor/$documentUid',
          params: { documentUid },
        });
      }}
      onOpenTemplate={(template) => {
        void navigate({
          to: '/templates/$templateUid',
          params: { templateUid: template.uid },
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
  component: EditionsWorkspaceRoute,
});
