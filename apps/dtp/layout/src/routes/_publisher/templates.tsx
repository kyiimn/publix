import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { DocumentTemplateListDialog } from '@/components/template';

const TemplateCatalogDialogRoute = (): React.ReactElement => {
  const { titleUid } = Route.useSearch();
  const navigate = useNavigate();

  const handleOpenTemplateEditor = React.useCallback(
    (template: DocumentTemplateResponse): void => {
      void navigate({
        to: '/templates/$templateUid',
        params: { templateUid: template.uid },
      });
    },
    [navigate],
  );

  return (
    <DocumentTemplateListDialog
      open
      onOpenChange={(open) => {
        if (!open) void navigate({ to: '/' });
      }}
      onOpenTemplateEditor={handleOpenTemplateEditor}
      initialTitleUid={titleUid}
    />
  );
};

export const Route = createFileRoute('/_publisher/templates')({
  validateSearch: (search: Record<string, unknown>): { titleUid?: string } => {
    const titleUid = typeof search.titleUid === 'string' ? search.titleUid : undefined;
    return titleUid !== undefined ? { titleUid } : {};
  },
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: TemplateCatalogDialogRoute,
});
