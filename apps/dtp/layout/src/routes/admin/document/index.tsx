import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { DocumentDialog, createColumns, type DocumentFormData } from '@/components/document';
import type {
  DocumentListResponse,
  DocumentResponse,
  EditionListResponse,
  EditionResponse,
} from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
import {
  DataTable,
  type OnChangeFn,
  type SortingState,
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

const documentSearchSchema = z.object({
  editionUid: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/admin/document/')({
  validateSearch: documentSearchSchema,
  component: DocumentPage,
});

/**
 * Renders the document management page (`/documents`).
 *
 * @returns The document management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={DocumentPage} />
 * ```
 */
function DocumentPage(): React.ReactElement {
  useSaveRouteSearch();
  const { editionUid, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<DocumentListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editDocument, setEditDocument] = React.useState<DocumentResponse | undefined>(undefined);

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
        page,
        limit,
        editionUid: editionUid || undefined,
      });
      const result = await fetchApi<DocumentListResponse>(`/documents${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `문서 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '문서 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, editionUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const columns = React.useMemo(
    () =>
      createColumns(
        {
          editionLabel: (uid) => editions.find((edition) => edition.uid === uid)?.name,
        },
        {
          onOpenEditor: (document) => {
            void navigate({
              to: '/editor/$documentUid',
              params: { documentUid: document.uid },
            });
          },
        },
      ),
    [editions, navigate],
  );

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/document',
        search: { editionUid, page: next + 1, limit },
      });
    },
    [page, editionUid, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/document',
        search: { editionUid, page: 1, limit: next },
      });
    },
    [editionUid, limit, navigate],
  );

  const handleEditionFilter = React.useCallback(
    (value: string | null): void => {
      if (value === null) return;
      void navigate({
        to: '/admin/document',
        search: { editionUid: value === 'all' ? '' : value, page: 1, limit },
      });
    },
    [limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<DocumentResponse> => {
    const result = await fetchApi<DocumentResponse>(`/documents/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('문서를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleSubmit = React.useCallback(
    async (formData: DocumentFormData, isEdit: boolean, documentUid?: string): Promise<void> => {
      try {
        if (isEdit && documentUid) {
          await fetchApi<DocumentResponse>(`/documents/${encodeURIComponent(documentUid)}`, {
            method: 'PATCH',
            body: JSON.stringify({ title: formData.title }),
          });
        } else {
          await fetchApi<DocumentResponse>('/documents', {
            method: 'POST',
            body: JSON.stringify({ editionUid: formData.editionUid, title: formData.title }),
          });
        }
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `문서 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (documentUid: string): Promise<void> => {
    await fetchApi(`/documents/${encodeURIComponent(documentUid)}`, { method: 'DELETE' });
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">문서 관리</h1>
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
        serverSide
        total={data.total}
        pageCount={pageCount}
        sorting={sorting}
        onSortingChange={setSorting}
        pageIndex={page - 1}
        onPageIndexChange={handlePageIndexChange}
        pageSize={limit}
        onPageSizeChange={handlePageSizeChange}
        onRowDoubleClick={(document) => {
          setEditDocument(document);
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
                setEditDocument(undefined);
                setDialogOpen(true);
              }}
            >
              <Plus />
              문서 추가
            </Button>
          </div>
        )}
      />
      <DocumentDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        document={editDocument}
        editions={editions}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
