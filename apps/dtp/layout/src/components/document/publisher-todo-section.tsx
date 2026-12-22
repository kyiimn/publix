import * as React from 'react';
import { ApiError, fetchApi } from '@publix/core';
import type { DocumentListResponse, EditionResponse } from '@publix/dtp-dto';
import { Button } from '@publix/ui';

type TodoItem = {
  documentUid: string;
  title: string;
  editionName: string;
};

type PublisherTodoSectionProps = {
  onOpenDocument: (documentUid: string) => void;
};

/**
 * Renders the publisher home "내 할 일" section for documents assigned to the current user.
 *
 * The section is hidden when there are no assigned documents. Errors are rendered
 * as an inline alert banner matching the home page error pattern.
 *
 * @param props - Handler invoked when a todo card's open button is clicked.
 * @returns The todo section element, an inline error banner, or `null` when empty.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <PublisherTodoSection onOpenDocument={(uid) => navigate(`/editor/${uid}`)} />
 * ```
 */
export const PublisherTodoSection = ({
  onOpenDocument,
}: PublisherTodoSectionProps): React.ReactElement | null => {
  const [items, setItems] = React.useState<TodoItem[]>([]);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetchApi<DocumentListResponse>(
          '/documents?assignedToMe=true&page=1&limit=20',
        );
        const docs = response?.items ?? [];
        if (cancelled) return;
        const editionUids = [...new Set(docs.map((doc) => doc.editionUid))];
        const editionEntries = await Promise.all(
          editionUids.map(async (editionUid) => {
            const edition = await fetchApi<EditionResponse>(
              `/editions/${encodeURIComponent(editionUid)}`,
            );
            return [editionUid, edition?.name ?? ''] as const;
          }),
        );
        if (cancelled) return;
        const editionNames = new Map(editionEntries);
        setItems(
          docs.map((doc) => ({
            documentUid: doc.uid,
            title: doc.title,
            editionName: editionNames.get(doc.editionUid) ?? '',
          })),
        );
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? `내 할 일을 불러올 수 없습니다. HTTP ${err.status}`
              : '내 할 일을 불러올 수 없습니다.',
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error !== null) {
    return (
      <div
        role="alert"
        className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
      >
        {error}
      </div>
    );
  }
  if (items.length === 0) return null;

  return (
    <section aria-label="내 할 일" className="space-y-2">
      <h2 className="text-lg font-semibold">내 할 일</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {items.map((item) => (
          <li
            key={item.documentUid}
            className="flex items-center gap-2 rounded border px-3 py-2"
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{item.title}</span>
              <span className="truncate text-xs text-muted-foreground">
                {item.editionName}
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpenDocument(item.documentUid)}
            >
              열기
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
};
