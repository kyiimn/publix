import * as React from 'react';
import {
  createFileRoute,
  Outlet,
  redirect,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router';
import { BookOpen, Layers, LayoutTemplate } from 'lucide-react';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { SidebarProvider, TooltipProvider, type NavGroup, type NavItem } from '@publix/ui';
import { AppShell } from '@/components/layout';
import { PublicationWorkspaceDialog } from '@/components/publication-workspace';
import { BookCompositionListDialog } from '@/components/book-composition';
import { DocumentTemplateListDialog } from '@/components/template';

type PublisherDialog = 'titles' | 'book-compositions' | 'templates';

/**
 * Publisher section layout — the shared shell wrapping the publisher routes.
 * The main body area is intentionally empty; the three catalog screens
 * (publications, book compositions, document templates) are opened as modal
 * dialogs from the sidebar navigation.
 *
 * @returns The publisher section element with the authenticated route outlet.
 * @throws This component does not throw.
 */
const PublisherLayout = (): React.ReactElement => {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [activeDialog, setActiveDialog] = React.useState<PublisherDialog | null>(null);

  const handleOpenDialog = React.useCallback(
    (dialog: PublisherDialog): void => {
      if (pathname !== '/') {
        void navigate({ to: '/' }).then(() => setActiveDialog(dialog));
        return;
      }
      setActiveDialog(dialog);
    },
    [navigate, pathname],
  );

  const items: readonly NavItem[] = [
    { label: '출판물', icon: BookOpen, onClick: () => handleOpenDialog('titles') },
    {
      label: '북 구성 템플릿',
      icon: Layers,
      onClick: () => handleOpenDialog('book-compositions'),
    },
    {
      label: '문서 템플릿',
      icon: LayoutTemplate,
      onClick: () => handleOpenDialog('templates'),
    },
  ];
  const groups: readonly NavGroup[] = [{ items }];

  const handleOpenDocument = React.useCallback(
    (documentUid: string): void => {
      void navigate({
        to: '/editor/$documentUid',
        params: { documentUid },
      });
    },
    [navigate],
  );

  const handleOpenTemplateEditor = React.useCallback(
    (template: DocumentTemplateResponse): void => {
      void navigate({
        to: '/templates/$templateUid',
        params: { templateUid: template.uid },
      });
    },
    [navigate],
  );

  const closeDialog = React.useCallback((): void => {
    setActiveDialog(null);
  }, []);

  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <AppShell roleLabel="출판물" groups={groups}>
            <Outlet />
            <PublicationWorkspaceDialog
              open={activeDialog === 'titles'}
              onOpenChange={(open) => {
                if (!open) closeDialog();
              }}
              onOpenDocument={handleOpenDocument}
              onOpenTemplate={handleOpenTemplateEditor}
            />
            <BookCompositionListDialog
              open={activeDialog === 'book-compositions'}
              onOpenChange={(open) => {
                if (!open) closeDialog();
              }}
            />
            <DocumentTemplateListDialog
              open={activeDialog === 'templates'}
              onOpenChange={(open) => {
                if (!open) closeDialog();
              }}
              onOpenTemplateEditor={handleOpenTemplateEditor}
            />
          </AppShell>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
};

export const Route = createFileRoute('/_publisher')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) throw redirect({ to: '/login' });
  },
  component: PublisherLayout,
});
