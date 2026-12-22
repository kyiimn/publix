import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import {
  createColumns,
  formatOutputJobStatus,
  isOutputJobCancelable,
  isOutputJobDownloadable,
} from '@/components/output-job';
import {
  OUTPUT_JOB_STATUS,
  type OutputJobListResponse,
  type OutputJobResponse,
  type OutputJobStatus,
} from '@publix/dtp-dto';
import { bigintFetch, fetchBlob, ApiError, buildQueryString } from '@publix/core';
import {
  DataTable,
  type OnChangeFn,
  type SortingState,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  useSaveRouteSearch,
} from '@publix/ui';
import { RefreshCw } from 'lucide-react';

const outputJobSearchSchema = z.object({
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  status: z.enum(['all', ...OUTPUT_JOB_STATUS]).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/output-job/')({
  validateSearch: outputJobSearchSchema,
  component: OutputJobPage,
});

/**
 * Renders the output job monitor page (`/output-jobs`).
 *
 * Uses `bigintFetch` because `OutputJob.bytes` is a bigint field. Auto-refreshes
 * every 3 seconds while any queued or running job is visible.
 *
 * @returns The output job monitor page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={OutputJobPage} />
 * ```
 */
function OutputJobPage(): React.ReactElement {
  useSaveRouteSearch();
  const { page, limit, status } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<OutputJobListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [contextMenuRow, setContextMenuRow] = React.useState<OutputJobResponse | null>(null);

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({
        page,
        limit,
        status: status === 'all' ? undefined : status,
      });
      const result = await bigintFetch<OutputJobListResponse>(`/output-jobs${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `출력 작업 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '출력 작업 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, status]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const hasActiveJob = data.items.some((job) => job.status === 'QUEUED' || job.status === 'RUNNING');

  React.useEffect(() => {
    if (!hasActiveJob) return;
    const timer = window.setInterval(() => {
      void refreshData();
    }, 3000);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasActiveJob, refreshData]);

  const handleCancel = React.useCallback(
    async (job: OutputJobResponse): Promise<void> => {
      setActionError(null);
      try {
        await bigintFetch<OutputJobResponse>(`/output-jobs/${encodeURIComponent(job.uid)}/cancel`, {
          method: 'POST',
        });
        await refreshData();
      } catch (err) {
        const message =
          err instanceof ApiError
            ? `출력 작업 취소에 실패했습니다. (HTTP ${err.status})`
            : '출력 작업 취소에 실패했습니다.';
        setActionError(message);
      }
    },
    [refreshData],
  );

  const handleDownload = React.useCallback(async (job: OutputJobResponse): Promise<void> => {
    setActionError(null);
    try {
      const buffer = await fetchBlob(`/output-jobs/${encodeURIComponent(job.uid)}/download`);
      const blob = new Blob([buffer]);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `output-${job.uid}.${job.targetType === 'BOOK_PACKAGE' ? 'zip' : 'pdf'}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `출력 파일 다운로드에 실패했습니다. (HTTP ${err.status})`
          : '출력 파일 다운로드에 실패했습니다.';
      setActionError(message);
    }
  }, []);

  const columns = React.useMemo(
    () =>
      createColumns({
        onCancel: (job) => void handleCancel(job),
        onDownload: (job) => void handleDownload(job),
      }),
    [handleCancel, handleDownload],
  );

  const handleRowContextMenu = React.useCallback((row: OutputJobResponse): void => {
    setContextMenuRow(row);
  }, []);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/output-job',
        search: { page: next + 1, limit, status },
      });
    },
    [page, limit, status, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/output-job',
        search: { page: 1, limit: next, status },
      });
    },
    [limit, status, navigate],
  );

  const handleStatusFilter = React.useCallback(
    (value: string | null): void => {
      if (value === null) return;
      void navigate({
        to: '/admin/output-job',
        search: { page: 1, limit, status: value as typeof status },
      });
    },
    [limit, navigate],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">출력 작업</h1>
      {error && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {actionError && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {actionError}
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
                <Select value={status} onValueChange={handleStatusFilter}>
                  <SelectTrigger className="w-40">
                    <SelectValue placeholder="상태">
                      {status === 'all' ? '모든 상태' : formatOutputJobStatus(status as OutputJobStatus)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">모든 상태</SelectItem>
                    {OUTPUT_JOB_STATUS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {formatOutputJobStatus(value)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button className="ml-auto" variant="outline" onClick={() => void refreshData()}>
                  <RefreshCw />
                  새로고침
                </Button>
              </div>
            )}
          />
        </ContextMenuTrigger>
        <ContextMenuContent>
          {contextMenuRow && (
            <>
              {isOutputJobCancelable(contextMenuRow) && (
                <ContextMenuItem
                  variant="destructive"
                  onClick={() => { void handleCancel(contextMenuRow); }}
                >
                  취소
                </ContextMenuItem>
              )}
              {isOutputJobDownloadable(contextMenuRow) && (
                <ContextMenuItem onClick={() => { void handleDownload(contextMenuRow); }}>
                  다운로드
                </ContextMenuItem>
              )}
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}
