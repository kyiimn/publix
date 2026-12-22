import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { ColorDialog, columns, toColorPayload, type ColorFormData } from '@/components/color';
import type { ColorResponse } from '@publix/dtp-dto';
import type { ColorListResponse } from '@/lib/list-responses';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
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
import { resolveSubmitError } from '@/lib/resolve-submit-error';

type IsUseFilter = 'all' | 'active' | 'inactive';

const colorSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/color/')({
  validateSearch: colorSearchSchema,
  component: ColorPage,
});

const SORT_KEYS = ['sort', 'name', 'createdAt'] as const;
type ColorSortKey = (typeof SORT_KEYS)[number];

/**
 * Resolves the API sort key from the table sorting state.
 *
 * @param sorting - Current TanStack Table sorting state.
 * @returns A `colorListQuerySchema` sort key.
 * @throws This function does not throw.
 */
const resolveSortBy = (sorting: SortingState): ColorSortKey => {
  const id = sorting[0]?.id;
  return id === 'name' || id === 'createdAt' ? id : 'sort';
};

/**
 * Renders the company color management page (`/admin/colors`).
 *
 * @returns The color management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={ColorPage} />
 * ```
 */
function ColorPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<ColorListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editColor, setEditColor] = React.useState<ColorResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/color',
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
      const result = await fetchApi<ColorListResponse>(`/admin/colors${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `색상 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '색상 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search, isUseApiParam]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/color',
        search: { search, page: next + 1, limit, isUse },
      });
    },
    [page, search, limit, isUse, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/color',
        search: { search, page: 1, limit: next, isUse },
      });
    },
    [search, limit, isUse, navigate],
  );

  const handleIsUseChange = React.useCallback(
    (value: IsUseFilter): void => {
      void navigate({
        to: '/admin/color',
        search: { search, page: 1, limit, isUse: value },
      });
    },
    [search, limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<ColorResponse> => {
    const result = await fetchApi<ColorResponse>(`/admin/colors/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('색상을 불러올 수 없습니다.');
    return result;
  }, []);

  const handleSubmit = React.useCallback(
    async (formData: ColorFormData, isEdit: boolean, colorUid?: string): Promise<void> => {
      try {
        const payload = toColorPayload(formData);
        if (isEdit && colorUid) {
          await fetchApi<ColorResponse>(`/admin/colors/${encodeURIComponent(colorUid)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
        } else {
          await fetchApi<ColorResponse>('/admin/colors', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        }
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `색상 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (colorUid: string): Promise<void> => {
    await fetchApi(`/admin/colors/${encodeURIComponent(colorUid)}`, { method: 'DELETE' });
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<ColorResponse>({
    subject: '색상',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (color) => {
      setEditColor(color);
      setDialogOpen(true);
    },
    onDelete: async (color) => {
      await fetchApi(`/admin/colors/${encodeURIComponent(color.uid)}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">색상 관리</h1>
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
          onRowDoubleClick={(color) => {
            setEditColor(color);
            setDialogOpen(true);
          }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="색상명으로 검색..."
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
                  setEditColor(undefined);
                  setDialogOpen(true);
                }}
              >
                <Plus />
                색상 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <ColorDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        color={editColor}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
