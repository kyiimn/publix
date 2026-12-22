import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { ApiError, buildQueryString, fetchApi } from '@publix/core';
import type { TitleResponse } from '@publix/dtp-dto';
import {
  Button,
  ContextMenuItem,
  DataTable,
  Input,
  useCrudRowMenu,
  useDebouncedSearch,
  useSaveRouteSearch,
  type OnChangeFn,
  type SortingState,
} from '@publix/ui';
import { BookPlus, Wand2 } from 'lucide-react';
import {
  TitleDialog,
  createPublisherColumns,
  toTitlePayload,
  type TitleFormData,
} from '@/components/title';
import { InitializeWizardDialog } from '@/components/initialize';
import { EditionsDialog } from '@/components/edition';
import { PublisherTodoSection } from '@/components/document';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import type { TitleListResponse } from '@/lib/list-responses';

const publisherTitleSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

/**
 * Renders the publisher home title list (`/`).
 *
 * Mirrors the admin title page idiom: a page header, inline error banner,
 * server-side paginated `DataTable`, debounced title search, and a create
 * dialog. `mine=true` keeps the API-side assignment filter (admins see all).
 *
 * @returns The publisher title list page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={TitleListPage} />
 * ```
 */
const TitleListPage = (): React.ReactElement => {
  useSaveRouteSearch();
  const { search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<TitleListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editTitle, setEditTitle] = React.useState<TitleResponse | undefined>(undefined);
  const [wizardOpen, setWizardOpen] = React.useState(false);
  const [detailTitleUid, setDetailTitleUid] = React.useState<string | null>(null);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/',
        search: { search: debouncedValue, page: 1, limit },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({
        mine: true,
        page,
        limit,
        search: search || undefined,
      });
      const result = await fetchApi<TitleListResponse>(`/titles${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `출판물을 불러올 수 없습니다. HTTP ${err.status}`
          : '출판물을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, search]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const handleOpenEditions = React.useCallback((title: TitleResponse): void => {
    setDetailTitleUid(title.uid);
  }, []);

  const columns = React.useMemo(() => createPublisherColumns(), []);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/',
        search: { search, page: next + 1, limit },
      });
    },
    [page, search, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/',
        search: { search, page: 1, limit: next },
      });
    },
    [search, limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<TitleResponse> => {
    const result = await fetchApi<TitleResponse>(`/titles/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('출판물을 불러올 수 없습니다.');
    return result;
  }, []);

  const handleSubmit = React.useCallback(
    async (formData: TitleFormData, isEdit: boolean, titleUid?: string): Promise<void> => {
      try {
        const payload = toTitlePayload(formData);
        if (isEdit && titleUid) {
          await fetchApi<TitleResponse>(`/titles/${encodeURIComponent(titleUid)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
        } else {
          await fetchApi<TitleResponse>('/titles', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        }
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `출판물 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (titleUid: string): Promise<void> => {
    await fetchApi(`/titles/${encodeURIComponent(titleUid)}`, { method: 'DELETE' });
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<TitleResponse>({
    subject: '출판물',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (title) => {
      setEditTitle(title);
      setDialogOpen(true);
    },
    onDelete: async (title) => {
      await fetchApi(`/titles/${encodeURIComponent(title.uid)}`, { method: 'DELETE' });
      await refreshData();
    },
    extraItems: (title) => (
      <ContextMenuItem onClick={() => handleOpenEditions(title)}>
        발행본 보기
      </ContextMenuItem>
    ),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">출판물</h1>
      {error !== null && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      <PublisherTodoSection
        onOpenDocument={(documentUid) => {
          void navigate({
            to: '/editor/$documentUid',
            params: { documentUid },
          });
        }}
      />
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
          onRowDoubleClick={handleOpenEditions}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="출판물명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
              />
              <Button
                className="ml-auto"
                onClick={() => {
                  setWizardOpen(true);
                }}
              >
                <Wand2 />
                새 발행본 만들기
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setEditTitle(undefined);
                  setDialogOpen(true);
                }}
              >
                <BookPlus />
                새 출판물
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <TitleDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditTitle(undefined);
        }}
        onSaved={refreshData}
        title={editTitle}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
      <InitializeWizardDialog open={wizardOpen} onOpenChange={setWizardOpen} />
      {detailTitleUid !== null && (
        <EditionsDialog
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setDetailTitleUid(null);
          }}
          titleUid={detailTitleUid}
          onOpenEditor={(documentUid) => {
            setDetailTitleUid(null);
            void navigate({
              to: '/editor/$documentUid',
              params: { documentUid },
            });
          }}
        />
      )}
    </div>
  );
};

export const Route = createFileRoute('/_publisher/')({
  validateSearch: publisherTitleSearchSchema,
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: TitleListPage,
});
