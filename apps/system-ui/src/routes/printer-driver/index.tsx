import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { RefreshCw } from 'lucide-react';
import { columns } from '@/components/printer-driver/columns';
import type { PrinterDriverListResponse, PrinterDriverResponse, SyncPrinterDriverResponse } from '@publix/dto';
import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@/lib/api';
import { DataTable } from '@publix/ui';
import { Button } from '@publix/ui';
import { Input } from '@publix/ui';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@publix/ui';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@publix/ui';
import { useDebouncedSearch } from '@publix/ui';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

const printerDriverSearchSchema = z.object({
  manufacturer: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/printer-driver/')({
  validateSearch: printerDriverSearchSchema,
  component: PrinterDriverPage,
});

function PrinterDriverPage(): React.ReactElement {
  useSaveRouteSearch();
  const { manufacturer, search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [manufacturers, setManufacturers] = React.useState<string[]>([]);

  const [data, setData] = React.useState<PrinterDriverListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [syncing, setSyncing] = React.useState(false);
  const [syncConfirmOpen, setSyncConfirmOpen] = React.useState(false);
  const [syncResult, setSyncResult] = React.useState<SyncPrinterDriverResponse | null>(null);
  const [contextMenuRow, setContextMenuRow] = React.useState<PrinterDriverResponse | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'updatedAt', desc: true }]);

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
        manufacturer: manufacturer || undefined,
        search: search || undefined,
      });
      const result = await fetchApi<PrinterDriverListResponse>(`/system/printer-driver${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `프린터드라이버 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '프린터드라이버 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, manufacturer, search]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Fetch distinct manufacturers for the selector (non-critical for page load)
  const refreshManufacturers = React.useCallback(async (): Promise<void> => {
    try {
      const result = await fetchApi<{ items: string[] }>('/system/printer-driver/manufacturers');
      if (result) {
        setManufacturers(result.items);
      }
    } catch {
      // Manufacturer list fetch failure is non-critical for page load
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    void (async (): Promise<void> => {
      await refreshManufacturers();
      if (cancelled) return;
    })();
    return () => { cancelled = true; };
  }, [refreshManufacturers]);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/printer-driver',
        search: { manufacturer, search: debouncedValue, page: 1, limit },
      });
    },
  });

  const handleManufacturerChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/printer-driver',
      search: { manufacturer: value ?? '', search, page: 1, limit },
    });
  }, [search, limit, navigate]);

  const handleRowContextMenu = React.useCallback((row: PrinterDriverResponse): void => {
    setContextMenuRow(row);
  }, []);

  const handleToggleIsUse = React.useCallback(async (row: PrinterDriverResponse): Promise<void> => {
    try {
      setError(null);
      await fetchApi<PrinterDriverResponse>(`/system/printer-driver/${encodeURIComponent(row.driver)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isUse: !row.isUse }),
      });
      await refreshData();
    } catch (err) {
      setError(getErrorMessage(err, '사용 여부 변경에 실패했습니다.'));
    }
  }, [refreshData]);

  const handleSyncConfirm = React.useCallback(async (): Promise<void> => {
    setSyncing(true);
    try {
      const result = await fetchApi<SyncPrinterDriverResponse>('/system/printer-driver/sync', {
        method: 'POST',
      });
      setSyncResult(result ?? null);
      await Promise.all([refreshData(), refreshManufacturers()]);
    } catch (err) {
      setError(getErrorMessage(err, 'CUPS 드라이버 동기화에 실패했습니다.'));
      if (err instanceof ApiError && err.status === 409) {
        setSyncResult({ synced: 0, disabled: 0, blocked: [], total: 0 });
      }
    } finally {
      setSyncing(false);
    }
  }, [refreshData, refreshManufacturers]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/printer-driver',
      search: { manufacturer, search, page: next + 1, limit },
    });
  }, [page, manufacturer, search, limit, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/printer-driver',
      search: { manufacturer, search, page: 1, limit: next },
    });
  }, [manufacturer, search, limit, navigate]);

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">프린터드라이버 관리</h1>
      {error && (
        <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger className="flex flex-col flex-1 overflow-hidden">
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
            onRowContextMenu={handleRowContextMenu}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <Select
                  value={manufacturer}
                  onValueChange={handleManufacturerChange}
                >
                  <SelectTrigger className="w-40">
                    <SelectValue placeholder="제조사 전체">
                      {manufacturer
                        ? (manufacturers.find((m) => m === manufacturer) ?? manufacturer)
                        : '제조사 전체'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">제조사 전체</SelectItem>
                    {manufacturers.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  placeholder="드라이버명으로 검색..."
                  value={inputValue}
                  onChange={(event) => {
                    setInputValue(event.target.value);
                  }}
                  className="max-w-40"
                />
                <Button variant="outline" className="ml-auto" onClick={() => { setSyncConfirmOpen(true); }} disabled={syncing}>
                  <RefreshCw className={syncing ? 'animate-spin' : undefined} />
                  {syncing ? '동기화 중...' : '동기화'}
                </Button>
              </div>
            )}
          />
        </ContextMenuTrigger>
        <ContextMenuContent>
          {contextMenuRow && (
            <ContextMenuItem onClick={() => { void handleToggleIsUse(contextMenuRow); }}>
              {contextMenuRow.isUse ? '비활성' : '활성'}
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
      <AlertDialog open={syncConfirmOpen} onOpenChange={setSyncConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>CUPS 드라이버 동기화</AlertDialogTitle>
            <AlertDialogDescription>
              CUPS가 지원하는 프린터 드라이버 목록을 다시 조회하여 동기화합니다.
              목록에서 제외된 드라이버는 삭제되며, 사용 중인 드라이버가 있으면 작업이 중단됩니다.
              계속하시겠습니까?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={syncing}>취소</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                void handleSyncConfirm().then(() => setSyncConfirmOpen(false));
              }}
              disabled={syncing}
            >
              {syncing ? '동기화 중...' : '동기화'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={syncResult !== null} onOpenChange={(open) => { if (!open) setSyncResult(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>동기화 {syncResult !== null && syncResult.blocked.length > 0 ? '중단' : '완료'}</AlertDialogTitle>
            <AlertDialogDescription>
              <div className="space-y-2">
                {syncResult !== null && syncResult.blocked.length > 0 ? (
                  <>
                    <p>다음 드라이버는 다른 곳에서 사용 중이어서 삭제하지 못했습니다:</p>
                    <ul className="max-h-40 list-disc overflow-y-auto pl-5">
                      {syncResult.blocked.map((driver) => (
                        <li key={driver} className="font-mono text-xs">{driver}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <p>동기화가 완료되었습니다.</p>
                    {syncResult !== null && (
                      <p>
                        동기화: {syncResult.synced}건 · 삭제: {syncResult.disabled}건 · 전체: {syncResult.total}건
                      </p>
                    )}
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => { setSyncResult(null); }}>확인</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}