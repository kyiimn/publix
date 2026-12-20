import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { BookDialog, createColumns, type BookFormData } from '@/components/book';
import type {
  BookDetailResponse,
  BookListResponse,
  BookSummaryResponse,
  EditionListResponse,
  EditionResponse,
} from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
import {
  DataTable,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useSaveRouteSearch,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { resolveSubmitError } from '@/lib/resolve-submit-error';

const bookSearchSchema = z.object({
  editionUid: z.string().default('').catch(''),
});

export const Route = createFileRoute('/admin/book/')({
  validateSearch: bookSearchSchema,
  component: BookPage,
});

/**
 * Renders the book management page (`/books`).
 *
 * @returns The book management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={BookPage} />
 * ```
 */
function BookPage(): React.ReactElement {
  useSaveRouteSearch();
  const { editionUid } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<BookListResponse>({ items: [], total: 0 });
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editBook, setEditBook] = React.useState<BookSummaryResponse | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<EditionListResponse>('/editions');
        if (!cancelled) setEditions(result?.items ?? []);
      } catch {
        // Edition list failure is non-critical for the list itself.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({
        editionUid: editionUid || undefined,
      });
      const result = await fetchApi<BookListResponse>(`/books${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `북 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '북 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [editionUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const columns = React.useMemo(
    () =>
      createColumns({
        editionLabel: (uid) => editions.find((edition) => edition.uid === uid)?.name,
      }),
    [editions],
  );

  const handleEditionFilter = React.useCallback(
    (value: string | null): void => {
      if (value === null) return;
      void navigate({
        to: '/admin/book',
        search: { editionUid: value === 'all' ? '' : value },
      });
    },
    [navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<BookSummaryResponse> => {
    const result = await fetchApi<BookDetailResponse>(`/books/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('북을 불러올 수 없습니다.');
    return {
      uid: result.uid,
      companyUid: result.companyUid,
      editionUid: result.editionUid,
      name: result.name,
      description: result.description,
      version: result.version,
      styleSourceDocUid: result.styleSourceDocUid,
      documentCount: result.documents.length,
      createdAt: result.createdAt,
      updatedAt: result.updatedAt,
    };
  }, []);

  const handleSubmit = React.useCallback(
    async (formData: BookFormData, isEdit: boolean, bookUid?: string): Promise<void> => {
      try {
        if (isEdit && bookUid) {
          await fetchApi<BookSummaryResponse>(`/books/${encodeURIComponent(bookUid)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: formData.name,
              description: formData.description || null,
            }),
          });
        } else {
          await fetchApi<BookSummaryResponse>('/books', {
            method: 'POST',
            body: JSON.stringify({
              editionUid: formData.editionUid,
              name: formData.name,
              ...(formData.description !== '' && { description: formData.description }),
            }),
          });
        }
      } catch (err) {
        throw new Error(resolveSubmitError(err, `북 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (bookUid: string): Promise<void> => {
    await fetchApi(`/books/${encodeURIComponent(bookUid)}`, { method: 'DELETE' });
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">북 관리</h1>
      {error && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      <DataTable
        columns={columns}
        data={data.items}
        hidePagination
        onRowDoubleClick={(book) => {
          setEditBook(book);
          setDialogOpen(true);
        }}
        toolbar={() => (
          <div className="flex items-center gap-2">
            <Select value={editionUid || 'all'} onValueChange={handleEditionFilter}>
              <SelectTrigger className="w-52">
                <SelectValue placeholder="발행 단위">
                  {editionUid === ''
                    ? '모든 발행 단위'
                    : editions.find((edition) => edition.uid === editionUid)?.name ??
                      '모든 발행 단위'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">모든 발행 단위</SelectItem>
                {editions.map((edition) => (
                  <SelectItem key={edition.uid} value={edition.uid}>
                    {edition.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              className="ml-auto"
              onClick={() => {
                setEditBook(undefined);
                setDialogOpen(true);
              }}
            >
              <Plus />
              북 추가
            </Button>
          </div>
        )}
      />
      <BookDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        book={editBook}
        editions={editions}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
