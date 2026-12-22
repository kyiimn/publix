import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { OutputPresetDialog, columns } from '@/components/output-preset';
import type {
  CreateOutputPresetRequest,
  OutputPresetResponse,
  UpdateOutputPresetRequest,
} from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
import {
  DataTable,
  type OnChangeFn,
  type SortingState,
  Input,
  useDebouncedSearch,
  Button,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import type { OutputPresetListResponse } from '@/lib/list-responses';

const outputPresetSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/admin/output-preset/')({
  validateSearch: outputPresetSearchSchema,
  component: OutputPresetPage,
});

const SORT_KEYS = ['name', 'createdAt'] as const;
type OutputPresetSortKey = (typeof SORT_KEYS)[number];

/**
 * Resolves the API sort key from the table sorting state.
 *
 * @param sorting - Current TanStack Table sorting state.
 * @returns An `outputPresetListQuerySchema` sort key.
 * @throws This function does not throw.
 */
const resolveSortBy = (sorting: SortingState): OutputPresetSortKey => {
  const id = sorting[0]?.id;
  return id === 'name' ? 'name' : 'createdAt';
};

/**
 * Renders the company output preset management page (`/admin/output-presets`).
 *
 * @returns The output preset management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={OutputPresetPage} />
 * ```
 */
function OutputPresetPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<OutputPresetListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'createdAt', desc: true }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editPreset, setEditPreset] = React.useState<OutputPresetResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/output-preset',
        search: { search: debouncedValue, page: 1, limit },
      });
    },
  });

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
      });
      const result = await fetchApi<OutputPresetListResponse>(`/admin/output-presets${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `출력 프리셋 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '출력 프리셋 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/output-preset',
        search: { search, page: next + 1, limit },
      });
    },
    [page, search, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/output-preset',
        search: { search, page: 1, limit: next },
      });
    },
    [search, limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<OutputPresetResponse> => {
    const result = await fetchApi<OutputPresetResponse>(
      `/admin/output-presets/${encodeURIComponent(uid)}`,
    );
    if (!result) throw new Error('출력 프리셋을 불러올 수 없습니다.');
    return result;
  }, []);

  const handleSubmit = React.useCallback(
    async (
      payload: CreateOutputPresetRequest & UpdateOutputPresetRequest,
      isEdit: boolean,
      presetUid?: string,
    ): Promise<void> => {
      try {
        if (isEdit && presetUid) {
          await fetchApi<OutputPresetResponse>(
            `/admin/output-presets/${encodeURIComponent(presetUid)}`,
            { method: 'PATCH', body: JSON.stringify(payload) },
          );
        } else {
          await fetchApi<OutputPresetResponse>('/admin/output-presets', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        }
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `출력 프리셋 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (presetUid: string): Promise<void> => {
    await fetchApi(`/admin/output-presets/${encodeURIComponent(presetUid)}`, { method: 'DELETE' });
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<OutputPresetResponse>({
    subject: '출력 프리셋',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (preset) => {
      setEditPreset(preset);
      setDialogOpen(true);
    },
    onDelete: async (preset) => {
      await fetchApi(`/admin/output-presets/${encodeURIComponent(preset.uid)}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">출력 프리셋 관리</h1>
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
          onRowDoubleClick={(preset) => {
            setEditPreset(preset);
            setDialogOpen(true);
          }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="프리셋명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
              />
              <Button
                className="ml-auto"
                onClick={() => {
                  setEditPreset(undefined);
                  setDialogOpen(true);
                }}
              >
                <Plus />
                프리셋 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <OutputPresetDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        preset={editPreset}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
