import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { FontDialog, createColumns, type FontFormData } from '@/components/font';
import type { FontResponse, TitleResponse } from '@publix/dtp-dto';
import type { FontListResponse, TitleListResponse } from '@/lib/list-responses';
import { fetchApi, ApiError, buildQueryString, getApiOrigin } from '@publix/core';
import {
  DataTable,
  type OnChangeFn,
  type SortingState,
  Input,
  useDebouncedSearch,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { clearResourceBundleCache } from '@/lib/layout-loader';
import { resolveSubmitError } from '@/lib/resolve-submit-error';

type IsUseFilter = 'all' | 'active' | 'inactive';

const fontSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/font/')({
  validateSearch: fontSearchSchema,
  component: FontPage,
});

const SORT_KEYS = ['sort', 'name', 'createdAt'] as const;
type FontSortKey = (typeof SORT_KEYS)[number];

/**
 * Resolves the API sort key from the table sorting state.
 *
 * @param sorting - Current TanStack Table sorting state.
 * @returns A `fontListQuerySchema` sort key.
 * @throws This function does not throw.
 */
const resolveSortBy = (sorting: SortingState): FontSortKey => {
  const id = sorting[0]?.id;
  return id === 'name' || id === 'createdAt' ? id : 'sort';
};

/**
 * Renders the company font management page (`/admin/fonts`).
 *
 * @returns The font management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={FontPage} />
 * ```
 */
function FontPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<FontListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [titles, setTitles] = React.useState<TitleResponse[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editFont, setEditFont] = React.useState<FontResponse | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<TitleListResponse>('/titles');
        if (!cancelled) setTitles(result?.items ?? []);
      } catch {
        // Title list failure is non-critical for the font list.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/font',
        search: { search: debouncedValue, page: 1, limit, isUse },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const sortBy = resolveSortBy(sorting);
      const sortOrder = sorting[0]?.desc ? 'desc' : 'asc';
      const qs = buildQueryString({
        page,
        limit,
        sortBy,
        sortOrder,
        search: search || undefined,
        isUse: isUseApiParam,
      });
      const result = await fetchApi<FontListResponse>(`/admin/fonts${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `글꼴 목록을 불러올 수 없습니다. HTTP ${err.status}`
          : '글꼴 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search, isUseApiParam]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const columns = React.useMemo(
    () =>
      createColumns({
        titleLabel: (titleUid) => {
          if (titleUid === null) return '공용';
          return titles.find((title) => title.uid === titleUid)?.name ?? titleUid;
        },
      }),
    [titles],
  );

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/font',
        search: { search, page: next + 1, limit, isUse },
      });
    },
    [page, search, limit, isUse, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/font',
        search: { search, page: 1, limit: next, isUse },
      });
    },
    [search, limit, isUse, navigate],
  );

  const handleIsUseChange = React.useCallback(
    (value: IsUseFilter): void => {
      void navigate({
        to: '/admin/font',
        search: { search, page: 1, limit, isUse: value },
      });
    },
    [search, limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<FontResponse> => {
    const result = await fetchApi<FontResponse>(`/admin/fonts/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('글꼴을 불러올 수 없습니다.');
    return result;
  }, []);

  const handleLoadFontPreview = React.useCallback(
    async (uid: string): Promise<string> =>
      `${getApiOrigin()}/resources/fonts/${encodeURIComponent(uid)}/file`,
    [],
  );

  const handleSubmit = React.useCallback(
    async (
      formData: FontFormData,
      isEdit: boolean,
      fontUid?: string,
      file?: File,
    ): Promise<void> => {
      try {
        if (isEdit && fontUid) {
          await fetchApi<FontResponse>(`/admin/fonts/${encodeURIComponent(fontUid)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: formData.name,
              description: formData.description || null,
              fileName: formData.fileName,
              sort: formData.sort,
              isUse: formData.isUse,
            }),
          });
          clearResourceBundleCache();
          return;
        }
        const body = new FormData();
        if (file) body.append('file', file);
        body.append('name', formData.name);
        if (formData.description !== '') body.append('description', formData.description);
        body.append('sort', String(formData.sort));
        body.append('isUse', String(formData.isUse));
        if (formData.titleUid !== '') body.append('titleUid', formData.titleUid);
        await fetchApi<FontResponse>('/admin/fonts/upload', { method: 'POST', body });
        clearResourceBundleCache();
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `글꼴 ${isEdit ? '수정' : '업로드'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (fontUid: string): Promise<void> => {
    await fetchApi(`/admin/fonts/${encodeURIComponent(fontUid)}`, { method: 'DELETE' });
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<FontResponse>({
    subject: '글꼴',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (font) => {
      setEditFont(font);
      setDialogOpen(true);
    },
    onDelete: async (font) => {
      await fetchApi(`/admin/fonts/${encodeURIComponent(font.uid)}`, { method: 'DELETE' });
      clearResourceBundleCache();
      await refreshData();
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">글꼴 관리</h1>
      {error && (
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
          onRowDoubleClick={(font) => {
            setEditFont(font);
            setDialogOpen(true);
          }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="글꼴명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
              />
              <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
                <TabsList>
                  <TabsTrigger value="all">전체</TabsTrigger>
                  <TabsTrigger value="active">활성</TabsTrigger>
                  <TabsTrigger value="inactive">비활성</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button
                className="ml-auto"
                onClick={() => {
                  setEditFont(undefined);
                  setDialogOpen(true);
                }}
              >
                <Plus />
                글꼴 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <FontDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        font={editFont}
        titles={titles}
        onLoadData={handleLoadData}
        onLoadFontPreview={handleLoadFontPreview}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
