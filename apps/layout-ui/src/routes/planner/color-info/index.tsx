import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/color-info/columns';
import { ColorInfoDialog, type ColorInfoFormData } from '@/components/color-info/color-info-dialog';
import type { ColorInfoResponse, ColorInfoListResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { RowContextMenu } from '@/components/data-table/row-context-menu';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

type IsUseFilter = 'all' | 'active' | 'inactive';

const colorInfoSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/planner/color-info/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPlanner } = context.auth.user ?? {};
    if (isPlanner !== true && isAdmin !== true) {
      throw redirect({ to: '/' });
    }
  },
  validateSearch: colorInfoSearchSchema,
  component: ColorInfoPage,
});


function ColorInfoPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<ColorInfoListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editColorInfo, setEditColorInfo] = React.useState<ColorInfoResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/planner/color-info',
        search: { search: debouncedValue, page: 1, limit, isUse },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const sortBy = sorting[0]?.id;
      const sortOrder = sorting[0]?.desc ? 'desc' : sorting[0] ? 'asc' : undefined;
      const qs = buildQueryString({
        page,
        limit,
        sortBy,
        sortOrder,
        search: search || undefined,
        isUse: isUseApiParam,
      });
      const result = await fetchApi<ColorInfoListResponse>(`/planner/color-info${qs}`);
      if (result) {
        setData(result);
      }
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

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/planner/color-info',
      search: { search, page: next + 1, limit, isUse },
    });
  }, [page, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/planner/color-info',
      search: { search, page: 1, limit: next, isUse },
    });
  }, [search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/planner/color-info',
      search: { search, page: 1, limit, isUse: value },
    });
  }, [search, limit, navigate]);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<ColorInfoResponse>({
    subject: '색상',
    onEdit: (ci) => { setEditColorInfo(ci); setDialogOpen(true); },
    onDelete: async (ci) => {
      await fetchApi(`/planner/color-info/${ci.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">색상 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<ColorInfoResponse>
        items={contextMenuItems}
      >
        {(onRowContextMenu) => (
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
            onRowDoubleClick={(ci) => { setEditColorInfo(ci); setDialogOpen(true); }}
            onRowContextMenu={onRowContextMenu}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <Input
                  placeholder="색상명으로 검색..."
                  value={inputValue}
                  onChange={(event) => {
                    setInputValue(event.target.value);
                  }}
                  className="max-w-[160px]"
                />
                <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
                  <TabsList>
                    <TabsTrigger value="all">전체</TabsTrigger>
                    <TabsTrigger value="active">활성</TabsTrigger>
                    <TabsTrigger value="inactive">비활성</TabsTrigger>
                  </TabsList>
                </Tabs>
                <Button className="ml-auto" onClick={() => { setEditColorInfo(undefined); setDialogOpen(true); }}>
                  <Plus />
                  색상 추가
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <ColorInfoDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        colorInfo={editColorInfo}
        onLoadData={async (uid) => {
          const result = await fetchApi<ColorInfoResponse>(`/planner/color-info/${uid}`);
          if (!result) throw new Error('색상을 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (data: ColorInfoFormData, isEdit: boolean, colorInfoUid?: string) => {
          const payload = {
            ...data,
            description: data.description || undefined,
          };
          if (isEdit && colorInfoUid) {
            await fetchApi<ColorInfoResponse>(`/planner/color-info/${colorInfoUid}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
          } else {
            await fetchApi<ColorInfoResponse>('/planner/color-info', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
          }
        }}
        onDelete={async (colorInfoUid: string) => {
          await fetchApi(`/planner/color-info/${colorInfoUid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}
