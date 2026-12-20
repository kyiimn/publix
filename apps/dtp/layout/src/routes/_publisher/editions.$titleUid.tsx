import * as React from 'react';
import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { fetchApi, getErrorMessage } from '@publix/core';
import type { DocumentListResponse, EditionListResponse } from '@publix/dtp-dto';

const EditionListPage = (): React.ReactElement => {
  const { titleUid } = Route.useParams();
  const [editions, setEditions] = React.useState<EditionListResponse['items']>([]);
  const [documentsByEdition, setDocumentsByEdition] = React.useState<Record<string, DocumentListResponse['items']>>({});
  const [truncatedNotice, setTruncatedNotice] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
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
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [titleUid]);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">발행 단위</h1>
        <Link to="/" className="text-sm underline-offset-2 hover:underline">← 출판물 목록</Link>
      </div>
      {error !== null && <div role="alert" className="text-sm text-destructive">{error}</div>}
      {truncatedNotice !== null && (
        <div role="status" className="text-xs text-muted-foreground">{truncatedNotice}</div>
      )}
      <div className="space-y-3">
        {editions.map((edition) => (
          <section key={edition.uid} className="rounded border p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">{edition.name}</span>
              <span className="text-xs text-muted-foreground">{edition.status}</span>
            </div>
            <ul className="space-y-1">
              {(documentsByEdition[edition.uid] ?? []).map((doc) => (
                <li key={doc.uid}>
                  <Link
                    to="/editor/$documentUid"
                    params={{ documentUid: doc.uid }}
                    className="text-sm underline-offset-2 hover:underline"
                  >
                    {doc.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {loading && <div className="text-sm text-muted-foreground">불러오는 중...</div>}
        {!loading && editions.length === 0 && (
          <div className="text-sm text-muted-foreground">발행 단위가 없습니다.</div>
        )}
      </div>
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
