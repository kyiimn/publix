import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/ad-region/columns';
import { AdRegionDialog, type AdRegionFormData } from '@/components/ad-region/ad-region-dialog';
import type { AdRegionResponse, AdRegionListResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { RowContextMenu } from '@/components/data-table/row-context-menu';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

type IsUseFilter = 'all' | 'active' | 'inactive';

const adRegionSearchSchema = z.object({
  mediaUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/ad-region/')({
  validateSearch: adRegionSearchSchema,
  component: AdRegionPage,
});

function AdRegionPage(): React.ReactElement {
  const { mediaUid, search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [data, setData] = React.useState<AdRegionListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editAdRegion, setEditAdRegion] = React.useState<AdRegionResponse | undefined>(undefined);

  // Fetch media list for selector
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
        if (!cancelled && result) {
          setMedias(result.items);
        }
      } catch {
        setMedias([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/ad-region',
        search: { mediaUid, search: debouncedValue, page: 1, limit, isUse },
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
        ...(mediaUid ? { mediaUid } : {}),
      });
      const result = await fetchApi<AdRegionListResponse>(`/admin/ad-region${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `광고지역 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '광고지역 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search, isUseApiParam, mediaUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/admin/ad-region',
      search: { mediaUid, search, page: next + 1, limit, isUse },
    });
  }, [page, mediaUid, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/ad-region',
      search: { mediaUid, search, page: 1, limit: next, isUse },
    });
  }, [mediaUid, search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/admin/ad-region',
      search: { mediaUid, search, page: 1, limit, isUse: value },
    });
  }, [mediaUid, search, limit, navigate]);

  const handleMediaChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/admin/ad-region',
      search: { mediaUid: value ?? '', search, page: 1, limit, isUse },
    });
  }, [search, limit, isUse, navigate]);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<AdRegionResponse>({
    subject: '광고지역',
    onEdit: (ar) => { setEditAdRegion(ar); setDialogOpen(true); },
    onDelete: async (ar) => {
      await fetchApi(`/admin/ad-region/${ar.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">광고지역 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<AdRegionResponse>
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
            onRowDoubleClick={(ar) => { setEditAdRegion(ar); setDialogOpen(true); }}
            onRowContextMenu={onRowContextMenu}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <Select value={mediaUid} onValueChange={handleMediaChange}>
                  <SelectTrigger className="w-[160px]">
                    <SelectValue placeholder="전체 매체">
                      {mediaUid ? (medias.find((m) => m.uid === mediaUid)?.name ?? '전체 매체') : '전체 매체'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">전체 매체</SelectItem>
                    {medias.map((media) => (
                      <SelectItem key={media.uid} value={media.uid}>
                        {media.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  placeholder="광고지역명 또는 코드로 검색..."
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
                <Button className="ml-auto" onClick={() => { setEditAdRegion(undefined); setDialogOpen(true); }}>
                  <Plus />
                  광고지역 추가
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <AdRegionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        adRegion={editAdRegion}
        mediaUid={mediaUid || undefined}
        onLoadData={async (uid) => {
          const result = await fetchApi<AdRegionResponse>(`/admin/ad-region/${uid}`);
          if (!result) throw new Error('광고지역을 불러올 수 없습니다.');
          return result;
        }}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
          return result?.items ?? [];
        }}
        onSubmit={async (data: AdRegionFormData, isEdit: boolean, adRegionUid?: string) => {
          if (isEdit && adRegionUid) {
            const { mediaUid: _mediaUid, code: _code, ...updateData } = data;
            await fetchApi<AdRegionResponse>(`/admin/ad-region/${adRegionUid}`, {
              method: 'PATCH',
              body: JSON.stringify(updateData),
            });
          } else {
            await fetchApi<AdRegionResponse>('/admin/ad-region', {
              method: 'POST',
              body: JSON.stringify(data),
            });
          }
        }}
        onDelete={async (adRegionUid: string) => {
          await fetchApi(`/admin/ad-region/${adRegionUid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}
