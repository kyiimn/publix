import { createFileRoute, useNavigate, redirect } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/page-header/columns';
import { PageHeaderDialog, type PageHeaderFormData } from '@/components/page-header/page-header-dialog';
import type { PageHeaderResponse, PageHeaderListResponse, PageStructListResponse, MediaListResponse } from '@paper-gen/dto';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus, ImageIcon } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const templateSearchSchema = z.object({
  search: z.string().default('').catch(''),
  pageStructUid: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/planner/template/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPlanner } = context.auth.user ?? {};
    if (isAdmin !== true && isPlanner !== true) {
      throw redirect({ to: '/' });
    }
  },
  validateSearch: templateSearchSchema,
  component: TemplatePage,
});

function TemplatePage(): React.ReactElement {
  const { search, pageStructUid, page, limit } = Route.useSearch();
  const { mediaUid } = usePlannerMedia();
  const navigate = useNavigate();

  const [pageStructs, setPageStructs] = React.useState<PageStructListResponse['items']>([]);
  const [data, setData] = React.useState<PageHeaderListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'name', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editPageHeader, setEditPageHeader] = React.useState<PageHeaderResponse | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const qs = buildQueryString({
          ...(mediaUid ? { mediaUid } : {}),
          limit: 1000,
        });
        const result = await fetchApi<PageStructListResponse>(`/code/page-struct${qs}`);
        if (!cancelled && result) {
          setPageStructs(result.items);
        }
      } catch {
        setPageStructs([]);
      }
    })();
    return () => { cancelled = true; };
  }, [mediaUid]);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/planner/template',
        search: { search: debouncedValue, pageStructUid, page: 1, limit },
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
        ...(mediaUid ? { mediaUid } : {}),
        ...(pageStructUid ? { pageStructUid } : {}),
      });
      const result = await fetchApi<PageHeaderListResponse>(`/planner/page-header${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `템플릿 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '템플릿 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search, mediaUid, pageStructUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/planner/template',
      search: { search, pageStructUid, page: next + 1, limit },
    });
  }, [page, search, pageStructUid, limit, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/planner/template',
      search: { search, pageStructUid, page: 1, limit: next },
    });
  }, [search, pageStructUid, limit, navigate]);

  const handlePageStructChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/planner/template',
      search: { search, pageStructUid: value ?? '', page: 1, limit },
    });
  }, [search, limit, navigate]);

  return (
    <div className="flex flex-row gap-4 h-full">
      <div className="flex flex-col gap-4 flex-1 min-w-0">
        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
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
          onRowDoubleClick={(ph) => { setEditPageHeader(ph); setDialogOpen(true); }}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Select value={pageStructUid} onValueChange={handlePageStructChange}>
                <SelectTrigger className="w-[160px]">
                  <SelectValue placeholder="전체 지면구조">
                    {pageStructUid
                      ? (pageStructs.find((ps) => ps.uid === pageStructUid)?.name ?? '전체 지면구조')
                      : '전체 지면구조'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">전체 지면구조</SelectItem>
                  {pageStructs.map((pageStruct) => (
                    <SelectItem key={pageStruct.uid} value={pageStruct.uid}>
                      {pageStruct.name} ({pageStruct.width}×{pageStruct.height})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                placeholder="이름으로 검색..."
                value={inputValue}
                onChange={(event) => {
                  setInputValue(event.target.value);
                }}
                className="max-w-[160px]"
              />
              <Button className="ml-auto" onClick={() => { setEditPageHeader(undefined); setDialogOpen(true); }}>
                <Plus />
                템플릿 추가
              </Button>
            </div>
          )}
        />
        <PageHeaderDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          onSaved={refreshData}
          pageHeader={editPageHeader}
          mediaUid={mediaUid || undefined}
          onLoadData={async (uid) => {
            const result = await fetchApi<PageHeaderResponse>(`/planner/page-header/${uid}`);
            if (!result) throw new Error('템플릿을 불러올 수 없습니다.');
            return result;
          }}
          onLoadMediaList={async () => {
            const result = await fetchApi<MediaListResponse>('/code/media?sortBy=mediaId&sortOrder=asc');
            return result?.items ?? [];
          }}
          onLoadPageStructList={async (selectedMediaUid) => {
            const qs = buildQueryString({ mediaUid: selectedMediaUid });
const result = await fetchApi<PageStructListResponse>(`/code/page-struct${qs}`);
            return result?.items ?? [];
          }}
          onSubmit={async (data: PageHeaderFormData, isEdit: boolean, pageHeaderUid?: string) => {
            if (isEdit && pageHeaderUid) {
              const { mediaUid: _mediaUid, name: _name, ...updateData } = data;
              await fetchApi<PageHeaderResponse>(`/planner/page-header/${pageHeaderUid}`, {
                method: 'PATCH',
                body: JSON.stringify(updateData),
              });
            } else {
              await fetchApi<PageHeaderResponse>('/planner/page-header', {
                method: 'POST',
                body: JSON.stringify(data),
              });
            }
          }}
          onDelete={async (pageHeaderUid: string) => {
            await fetchApi(`/planner/page-header/${pageHeaderUid}`, { method: 'DELETE' });
          }}
        />
      </div>
      <div className="flex flex-1 items-center justify-center min-w-0 rounded-lg border border-dashed bg-muted/50 p-6">
        <div className="flex flex-col items-center gap-2 text-muted-foreground">
          <ImageIcon className="h-12 w-12" />
          <span className="text-lg font-medium">템플릿 미리보기</span>
        </div>
      </div>
    </div>
  );
}
