import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/font-info/columns';
import { FontInfoDialog, type FontInfoFormData } from '@/components/font-info/font-info-dialog';
import type { FontInfoResponse, FontInfoListResponse } from '@paper-gen/dto';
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

const fontInfoSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/font-info/')({
  validateSearch: fontInfoSearchSchema,
  component: FontInfoPage,
});


function FontInfoPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<FontInfoListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editFontInfo, setEditFontInfo] = React.useState<FontInfoResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/font-info',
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
      const result = await fetchApi<FontInfoListResponse>(`/admin/font-info${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `글꼴 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '글꼴 목록을 불러올 수 없습니다.';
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
      to: '/admin/font-info',
      search: { search, page: next + 1, limit, isUse },
    });
  }, [page, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/font-info',
      search: { search, page: 1, limit: next, isUse },
    });
  }, [search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/admin/font-info',
      search: { search, page: 1, limit, isUse: value },
    });
  }, [search, limit, navigate]);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<FontInfoResponse>({
    subject: '글꼴',
    onEdit: (fi) => { setEditFontInfo(fi); setDialogOpen(true); },
    onDelete: async (fi) => {
      await fetchApi(`/admin/font-info/${fi.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">글꼴 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<FontInfoResponse>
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
            onRowDoubleClick={(fi) => { setEditFontInfo(fi); setDialogOpen(true); }}
            onRowContextMenu={onRowContextMenu}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <Input
                  placeholder="글꼴명으로 검색..."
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
                <Button className="ml-auto" onClick={() => { setEditFontInfo(undefined); setDialogOpen(true); }}>
                  <Plus />
                  글꼴 추가
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <FontInfoDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        fontInfo={editFontInfo}
        onLoadData={async (uid) => {
          const result = await fetchApi<FontInfoResponse>(`/admin/font-info/${uid}`);
          if (!result) throw new Error('글꼴을 불러올 수 없습니다.');
          return result;
        }}
        onLoadFontPreview={async (uid) => {
          const origin = import.meta.env.VITE_API_ORIGIN || '';
          return `${origin}/storage/font/${uid}`;
        }}
        onSubmit={async (data: FontInfoFormData, isEdit: boolean, fontInfoUid?: string, file?: File) => {
          if (isEdit && fontInfoUid) {
            await fetchApi<FontInfoResponse>(`/admin/font-info/${fontInfoUid}`, {
              method: 'PATCH',
              body: JSON.stringify({
                ...data,
                description: data.description || undefined,
              }),
            });
          } else {
            const formData = new FormData();
            formData.append('name', data.name);
            if (data.description) formData.append('description', data.description);
            formData.append('fileName', data.fileName);
            formData.append('sort', String(data.sort));
            formData.append('isUse', String(data.isUse));
            if (file) formData.append('file', file);

            await fetchApi<FontInfoResponse>('/admin/font-info', {
              method: 'POST',
              body: formData,
            });
          }
        }}
        onDelete={async (fontInfoUid: string) => {
          await fetchApi(`/admin/font-info/${fontInfoUid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}
