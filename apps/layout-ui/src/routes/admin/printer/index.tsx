import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/printer-info/columns';
import { PrinterInfoDialog, type PrinterInfoFormData } from '@/components/printer-info/printer-info-dialog';
import type { PrinterInfoResponse, PrinterInfoListResponse, MediaListResponse, PrinterDriverListResponse, CheckPrinterConnectionResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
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
import { toast } from '@/components/ui/toast';
import { ContextMenuItem } from '@/components/ui/context-menu';
import { PlugZap } from 'lucide-react';

type IsUseFilter = 'all' | 'active' | 'inactive';

const printerSearchSchema = z.object({
  mediaUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/printer/')({
  validateSearch: printerSearchSchema,
  component: PrinterPage,
});

function PrinterPage(): React.ReactElement {
  useSaveRouteSearch();
  const { mediaUid, search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [medias, setMedias] = React.useState<{ uid: string; name: string }[]>([]);
  const [data, setData] = React.useState<PrinterInfoListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editPrinter, setEditPrinter] = React.useState<PrinterInfoResponse | undefined>(undefined);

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
        to: '/admin/printer',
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
      const result = await fetchApi<PrinterInfoListResponse>(`/admin/printer-info${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `교정프린터 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '교정프린터 목록을 불러올 수 없습니다.';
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
      to: '/admin/printer',
      search: { mediaUid, search, page: next + 1, limit, isUse },
    });
  }, [page, mediaUid, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/printer',
      search: { mediaUid, search, page: 1, limit: next, isUse },
    });
  }, [mediaUid, search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/admin/printer',
      search: { mediaUid, search, page: 1, limit, isUse: value },
    });
  }, [mediaUid, search, limit, navigate]);

  const handleMediaChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/admin/printer',
      search: { mediaUid: value ?? '', search, page: 1, limit, isUse },
    });
  }, [search, limit, isUse, navigate]);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<PrinterInfoResponse>({
    subject: '교정프린터',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (item) => { setEditPrinter(item); setDialogOpen(true); },
    extraItems: (item) => (
      <ContextMenuItem
        onClick={() => {
          void toast.promise(
            (async (): Promise<CheckPrinterConnectionResponse> => {
              const result = await fetchApi<CheckPrinterConnectionResponse>('/admin/printer-info/check-connection', {
                method: 'POST',
                body: JSON.stringify({ type: item.type, ip: item.ip, port: item.port }),
              });
              if (!result) throw new Error('접속확인 요청을 처리할 수 없습니다.');
              if (!result.reachable) {
                throw new Error(result.message ?? '연결에 실패했습니다');
              }
              return result;
            })(),
            {
              loading: `${item.name} 접속을 확인하는 중...`,
              success: (result) => `${item.name} 연결 성공${result.latencyMs !== undefined ? ` (${result.latencyMs}ms)` : ''}`,
              error: (err: unknown) => (err instanceof Error ? `${item.name} ${err.message}` : `${item.name} 접속확인에 실패했습니다.`),
            },
          );
        }}
      >
        <PlugZap className="mr-2 h-4 w-4" />
        접속 확인
      </ContextMenuItem>
    ),
    onDelete: async (item) => {
      await fetchApi(`/admin/printer-info/${item.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">교정프린터 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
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
          onRowDoubleClick={(item) => { setEditPrinter(item); setDialogOpen(true); }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Select value={mediaUid} onValueChange={handleMediaChange}>
                <SelectTrigger className="w-40">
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
                placeholder="프린터명으로 검색..."
                value={inputValue}
                onChange={(event) => {
                  setInputValue(event.target.value);
                }}
                className="max-w-40"
              />
              <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
                <TabsList>
                  <TabsTrigger value="all">전체</TabsTrigger>
                  <TabsTrigger value="active">활성</TabsTrigger>
                  <TabsTrigger value="inactive">비활성</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button className="ml-auto" onClick={() => { setEditPrinter(undefined); setDialogOpen(true); }}>
                <Plus />
                교정프린터 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <PrinterInfoDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        printerInfo={editPrinter}
        defaultMediaUid={mediaUid || undefined}
        onLoadData={async (uid) => {
          const result = await fetchApi<PrinterInfoResponse>(`/admin/printer-info/${uid}`);
          if (!result) throw new Error('교정프린터를 불러올 수 없습니다.');
          return result;
        }}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
          return result?.items ?? [];
        }}
        onLoadDriverList={async () => {
          const result = await fetchApi<PrinterDriverListResponse>('/code/printer-driver?sortBy=name&sortOrder=asc');
          return result?.items ?? [];
        }}
        onCheckConnection={async (data) => {
          const result = await fetchApi<CheckPrinterConnectionResponse>('/admin/printer-info/check-connection', {
            method: 'POST',
            body: JSON.stringify(data),
          });
          if (!result) throw new Error('접속확인 요청을 처리할 수 없습니다.');
          return result;
        }}
        onSubmit={async (data: PrinterInfoFormData, isEdit: boolean, uid?: string) => {
          if (isEdit && uid) {
            await fetchApi<PrinterInfoResponse>(`/admin/printer-info/${uid}`, {
              method: 'PATCH',
              body: JSON.stringify({ name: data.name, ip: data.ip, port: data.port, type: data.type, sort: data.sort, isUse: data.isUse }),
            });
          } else {
            await fetchApi<PrinterInfoResponse>('/admin/printer-info', {
              method: 'POST',
              body: JSON.stringify(data),
            });
          }
        }}
        onDelete={async (uid: string) => {
          await fetchApi(`/admin/printer-info/${uid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}