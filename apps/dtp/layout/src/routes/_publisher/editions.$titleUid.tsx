import * as React from 'react';
import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router';
import { fetchApi, getErrorMessage } from '@publix/core';
import type { DocumentListResponse, EditionListResponse } from '@publix/dtp-dto';
import { DataTable } from '@publix/ui';
import {
  createPublisherDocumentColumns,
  type PublisherDocumentRow,
} from '@/components/document';

/**
 * Renders the documents for one title (`/editions/$titleUid`).
 *
 * Loads the title's editions, then each edition's documents, and flattens the
 * join into a single `DataTable` with an "편집기 열기" row action. The notice
 * stays visible when the API caps a list at 100 rows.
 *
 * @returns The publisher edition/document list page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={EditionListPage} />
 * ```
 */
const EditionListPage = (): React.ReactElement => {
  const { titleUid } = Route.useParams();
  const navigate = useNavigate();
  const [editions, setEditions] = React.useState<EditionListResponse['items']>([]);
  const [documentsByEdition, setDocumentsByEdition] = React.useState<
    Record<string, DocumentListResponse['items']>
  >({});
  const [truncatedNotice, setTruncatedNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const data = await fetchApi<EditionListResponse>(
          `/editions?titleUid=${encodeURIComponent(titleUid)}&page=1&limit=100`,
        );
        if (cancelled) return;
        const items = data?.items ?? [];
        setEditions(items);
        let truncated = (data?.total ?? 0) > items.length;
        const docsEntries = await Promise.all(
          items.map(async (edition) => {
            const docs = await fetchApi<DocumentListResponse>(
              `/documents?editionUid=${encodeURIComponent(edition.uid)}&page=1&limit=100`,
            );
            const docItems = docs?.items ?? [];
            if ((docs?.total ?? 0) > docItems.length) truncated = true;
            return [edition.uid, docItems] as const;
          }),
        );
        if (!cancelled) {
          setDocumentsByEdition(Object.fromEntries(docsEntries));
          setTruncatedNotice(
            truncated ? '항목이 많아 처음 100건만 표시하고 있습니다.' : null,
          );
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [titleUid]);

  const rows = React.useMemo<PublisherDocumentRow[]>(() => {
    const flattened: PublisherDocumentRow[] = [];
    for (const edition of editions) {
      for (const document of documentsByEdition[edition.uid] ?? []) {
        flattened.push({
          document,
          editionName: edition.name,
          editionStatus: edition.status,
        });
      }
    }
    return flattened;
  }, [editions, documentsByEdition]);

  const handleOpenEditor = React.useCallback(
    (document: PublisherDocumentRow['document']): void => {
      void navigate({
        to: '/editor/$documentUid',
        params: { documentUid: document.uid },
      });
    },
    [navigate],
  );

  const columns = React.useMemo(
    () => createPublisherDocumentColumns({ onOpenEditor: handleOpenEditor }),
    [handleOpenEditor],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">발행 단위</h1>
        <Link to="/" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
          ← 출판물 목록
        </Link>
      </div>
      {error !== null && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {truncatedNotice !== null && (
        <div role="status" className="text-xs text-muted-foreground">
          {truncatedNotice}
        </div>
      )}
      <DataTable
        columns={columns}
        data={rows}
        onRowDoubleClick={(row) => handleOpenEditor(row.document)}
      />
    </div>
  );
};

export const Route = createFileRoute('/_publisher/editions/$titleUid')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: EditionListPage,
});
