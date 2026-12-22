import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { buildQueryString, fetchApi } from '@publix/core';
import type { BookCompositionListResponse, BookCompositionResponse } from '@publix/dtp-dto';
import {
  Button,
  DataTable,
  Input,
  useCrudRowMenu,
  useDebouncedSearch,
  useSaveRouteSearch,
  type OnChangeFn,
  type SortingState,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import {
  BookCompositionDialog,
  createBookCompositionColumns,
} from '@/components/book-composition';
import type { TitleListResponse } from '@/lib/list-responses';

const publisherBookCompositionSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

const BookCompositionPage = (): React.ReactElement => {
  useSaveRouteSearch();
  const { search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<BookCompositionListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [titleNames, setTitleNames] = React.useState<Map<string, string>>(new Map());
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<BookCompositionResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/book-compositions',
        search: { search: debouncedValue, page: 1, limit },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({ page, limit, search: search || undefined });
      const result = await fetchApi<BookCompositionListResponse>(
        `/book-compositions${qs}`,
      );
      if (result) setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '북 구성 템플릿 목록을 불러올 수 없습니다.');
    }
  }, [page, limit, search]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  React.useEffect(() => {
    void fetchApi<TitleListResponse>('/titles?mine=true')
      .then((result) => {
        if (!result) return;
        setTitleNames(new Map(result.items.map((title) => [title.uid, title.name])));
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : '출판물을 불러올 수 없습니다.');
      });
  }, []);

  const columns = React.useMemo(
    () =>
      createBookCompositionColumns({
        titleLabel: (uid) => titleNames.get(uid),
      }),
    [titleNames],
  );

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/book-compositions',
        search: { search, page: next + 1, limit },
      });
    },
    [page, search, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/book-compositions',
        search: { search, page: 1, limit: next },
      });
    },
    [search, limit, navigate],
  );

  const handleEdit = React.useCallback((composition: BookCompositionResponse): void => {
    setEditing(composition);
    setDialogOpen(true);
  }, []);

  const handleCreate = React.useCallback((): void => {
    setEditing(undefined);
    setDialogOpen(true);
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<BookCompositionResponse>({
    subject: '북 구성 템플릿',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: handleEdit,
    onDelete: async (composition) => {
      await fetchApi(`/book-compositions/${encodeURIComponent(composition.uid)}`, {
        method: 'DELETE',
      });
      await refreshData();
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">북 구성 템플릿</h1>
      {error !== null && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {contextMenuWrapper((onRowContextMenu) => (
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
          onRowDoubleClick={handleEdit}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="북 구성 템플릿명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
              />
              <Button className="ml-auto" onClick={handleCreate}>
                <Plus />
                북 구성 템플릿 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <BookCompositionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        composition={editing}
      />
    </div>
  );
};

export const Route = createFileRoute('/_publisher/book-compositions')({
  validateSearch: publisherBookCompositionSearchSchema,
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: BookCompositionPage,
});
