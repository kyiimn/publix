import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/output-info/columns';
import { OutputInfoDialog, type OutputInfoFormData } from '@/components/output-info/output-info-dialog';
import type { OutputInfoResponse, OutputInfoListResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { RowContextMenu } from '@/components/data-table/row-context-menu';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

const outputSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/admin/output/')({
  validateSearch: outputSearchSchema,
  component: OutputPage,
});

function OutputPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<OutputInfoListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'createdAt', desc: true }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editItem, setEditItem] = React.useState<OutputInfoResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/output',
        search: { search: debouncedValue, page: 1, limit },
      });
    },
  });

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
      });
      const result = await fetchApi<OutputInfoListResponse>(`/admin/output${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setData({ items: [], total: 0, page: 1, limit: 20 });
        return;
      }
      const message =
        err instanceof ApiError
          ? `전송 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '전송 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/admin/output',
      search: { search, page: next + 1, limit },
    });
  }, [page, search, limit, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/output',
      search: { search, page: 1, limit: next },
    });
  }, [search, limit, navigate]);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<OutputInfoResponse>({
    subject: '전송',
    onEdit: (item) => { setEditItem(item); setDialogOpen(true); },
    onDelete: async (item) => {
      await fetchApi(`/admin/output/${item.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">전송 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<OutputInfoResponse>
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
            onRowDoubleClick={(item) => { setEditItem(item); setDialogOpen(true); }}
            onRowContextMenu={onRowContextMenu}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <Input
                  placeholder="이름으로 검색..."
                  value={inputValue}
                  onChange={(event) => {
                    setInputValue(event.target.value);
                  }}
                  className="max-w-[160px]"
                />
                <Button className="ml-auto" onClick={() => { setEditItem(undefined); setDialogOpen(true); }}>
                  <Plus />
                  전송 추가
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <OutputInfoDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        outputInfo={editItem}
        onLoadData={async (uid) => {
          const result = await fetchApi<OutputInfoResponse>(`/admin/output/${uid}`);
          if (!result) throw new Error('전송 항목을 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (formData: OutputInfoFormData, isEdit: boolean, uid?: string) => {
          if (isEdit && uid) {
            await fetchApi<OutputInfoResponse>(`/admin/output/${uid}`, {
              method: 'PATCH',
              body: JSON.stringify(formData),
            });
          } else {
            await fetchApi<OutputInfoResponse>('/admin/output', {
              method: 'POST',
              body: JSON.stringify(formData),
            });
          }
        }}
        onDelete={async (uid: string) => {
          await fetchApi(`/admin/output/${uid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}