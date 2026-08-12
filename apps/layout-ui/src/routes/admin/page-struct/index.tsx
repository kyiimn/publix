import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/page-struct/columns';
import { PageStructDialog, type PageStructFormData } from '@/components/page-struct/page-struct-dialog';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/editor/text-style';
import type { PageStructResponse, PageStructListResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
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

const pageStructSearchSchema = z.object({
  mediaUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/page-struct/')({
  validateSearch: pageStructSearchSchema,
  component: PageStructPage,
});

function PageStructPage(): React.ReactElement {
  const { mediaUid, search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [data, setData] = React.useState<PageStructListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editPageStruct, setEditPageStruct] = React.useState<PageStructResponse | undefined>(undefined);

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
        to: '/admin/page-struct',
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
      const result = await fetchApi<PageStructListResponse>(`/admin/page-struct${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `지면구조 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '지면구조 목록을 불러올 수 없습니다.';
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
      to: '/admin/page-struct',
      search: { mediaUid, search, page: next + 1, limit, isUse },
    });
  }, [page, mediaUid, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/page-struct',
      search: { mediaUid, search, page: 1, limit: next, isUse },
    });
  }, [mediaUid, search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/admin/page-struct',
      search: { mediaUid, search, page: 1, limit, isUse: value },
    });
  }, [mediaUid, search, limit, navigate]);

  const handleMediaChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/admin/page-struct',
      search: { mediaUid: value ?? '', search, page: 1, limit, isUse },
    });
  }, [search, limit, isUse, navigate]);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<PageStructResponse>({
    subject: '지면구조',
    onEdit: (ps) => { setEditPageStruct(ps); setDialogOpen(true); },
    onDelete: async (ps) => {
      await fetchApi(`/admin/page-struct/${ps.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">지면구조 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<PageStructResponse>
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
            onRowDoubleClick={(ps) => { setEditPageStruct(ps); setDialogOpen(true); }}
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
                  placeholder="지면구조명으로 검색..."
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
                <Button className="ml-auto" onClick={() => { setEditPageStruct(undefined); setDialogOpen(true); }}>
                  <Plus />
                  지면구조 추가
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <PageStructDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        pageStruct={editPageStruct}
        mediaUid={mediaUid || undefined}
        onLoadData={async (uid) => {
          const result = await fetchApi<PageStructResponse>(`/admin/page-struct/${uid}`);
          if (!result) throw new Error('지면구조를 불러올 수 없습니다.');
          return result;
        }}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
          return result?.items ?? [];
        }}
        onSubmit={async (data: PageStructFormData, textStyle: TextStyleSetting, paragraphStyle: ParagraphStyleSetting, isEdit: boolean, pageStructUid?: string) => {
          const { mediaUid, name, paddingTop, paddingBottom, paddingLeft, paddingRight, height, width, columns, gap, ...rest } = data;
          const structData = { paddingTop, paddingBottom, paddingLeft, paddingRight, height, width, columns, gap, textStyle, paragraphStyle };
          if (isEdit && pageStructUid) {
            await fetchApi<PageStructResponse>(`/admin/page-struct/${pageStructUid}`, {
              method: 'PATCH',
              body: JSON.stringify({ data: structData, ...rest }),
            });
          } else {
            await fetchApi<PageStructResponse>('/admin/page-struct', {
              method: 'POST',
              body: JSON.stringify({ mediaUid, name, data: structData, ...rest }),
            });
          }
        }}
        onDelete={async (pageStructUid: string) => {
          await fetchApi(`/admin/page-struct/${pageStructUid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}
