import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/holiday/columns';
import { HolidayDialog, type HolidayFormData } from '@/components/holiday/holiday-dialog';
import { HolidayPublicDialog } from '@/components/holiday/holiday-public-dialog';
import type { HolidayResponse, HolidayListResponse, MediaResponse, MediaListResponse, HolidayBatchCreateResponse, PublicHolidayItemResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { RowContextMenu } from '@/components/data-table/row-context-menu';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus, Trash2, Landmark } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

const holidaySearchSchema = z.object({
  mediaUid: z.string().default('').catch(''),
  year: z.coerce.number().int().default(new Date().getFullYear()).catch(new Date().getFullYear()),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/admin/holiday/')({
  validateSearch: holidaySearchSchema,
  component: HolidayPage,
});

function HolidayPage(): React.ReactElement {
  const { mediaUid, year, search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [data, setData] = React.useState<HolidayListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editHoliday, setEditHoliday] = React.useState<HolidayResponse | undefined>(undefined);
  const [publicDialogOpen, setPublicDialogOpen] = React.useState(false);
  const [deleteAllAlertOpen, setDeleteAllAlertOpen] = React.useState(false);
  const [deleteAllSubmitting, setDeleteAllSubmitting] = React.useState(false);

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
        to: '/admin/holiday',
        search: { mediaUid, year, search: debouncedValue, page: 1, limit },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({
        page,
        limit,
        sortBy: 'year',
        sortOrder: 'asc',
        search: search || undefined,
        ...(mediaUid ? { mediaUid } : {}),
        year,
      });
      const result = await fetchApi<HolidayListResponse>(`/admin/holiday${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `휴간일 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '휴간일 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, search, mediaUid, year]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/admin/holiday',
      search: { mediaUid, year, search, page: next + 1, limit },
    });
  }, [page, mediaUid, year, search, limit, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/holiday',
      search: { mediaUid, year, search, page: 1, limit: next },
    });
  }, [mediaUid, year, search, limit, navigate]);

  const handleMediaChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/admin/holiday',
      search: { mediaUid: value ?? '', year, search, page: 1, limit },
    });
  }, [year, search, limit, navigate]);

  const handleYearChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/admin/holiday',
      search: { mediaUid, year: value ? Number(value) : undefined, search, page: 1, limit },
    });
  }, [mediaUid, search, limit, navigate]);

  const currentYear = new Date().getFullYear();
  const yearOptions = React.useMemo(() => {
    const years: number[] = [];
    for (let y = currentYear + 1; y >= currentYear - 10; y--) {
      years.push(y);
    }
    return years;
  }, [currentYear]);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<HolidayResponse>({
    subject: '휴간일',
    onEdit: (h) => { setEditHoliday(h); setDialogOpen(true); },
    onDelete: async (h) => {
      await fetchApi(`/admin/holiday/${h.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">휴간일 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<HolidayResponse>
        items={contextMenuItems}
      >
        {(onRowContextMenu) => (
          <DataTable
            columns={columns}
            data={data.items}
            serverSide
            total={data.total}
            pageCount={pageCount}
            pageIndex={page - 1}
            onPageIndexChange={handlePageIndexChange}
            pageSize={limit}
            onPageSizeChange={handlePageSizeChange}
            onRowDoubleClick={(h) => { setEditHoliday(h); setDialogOpen(true); }}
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
                <Select value={String(year)} onValueChange={handleYearChange}>
                  <SelectTrigger className="w-25">
                    <SelectValue placeholder="연도">{String(year)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {yearOptions.map((y) => (
                      <SelectItem key={y} value={String(y)}>
                        {y}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  placeholder="휴간일명으로 검색..."
                  value={inputValue}
                  onChange={(event) => {
                    setInputValue(event.target.value);
                  }}
                  className="max-w-40"
                />
                <Button variant="outline" className="ml-auto" onClick={() => setPublicDialogOpen(true)}>
                  <Landmark className="mr-1 h-4 w-4" />
                  자동(공휴일)
                </Button>
                <Button onClick={() => { setEditHoliday(undefined); setDialogOpen(true); }}>
                  <Plus />
                  휴간일 추가
                </Button>
                <Button
                  variant="outline"
                  className="border-destructive/50 text-destructive hover:border-destructive hover:bg-destructive hover:text-white"
                  onClick={() => setDeleteAllAlertOpen(true)}
                >
                  <Trash2 className="mr-1 h-4 w-4" />
                  모두 삭제
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <HolidayDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        holiday={editHoliday}
        mediaUid={mediaUid || undefined}
        onLoadData={async (uid) => {
          const result = await fetchApi<HolidayResponse>(`/admin/holiday/${uid}`);
          if (!result) throw new Error('휴간일을 불러올 수 없습니다.');
          return result;
        }}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
          return result?.items ?? [];
        }}
        onSubmit={async (data: HolidayFormData, isEdit: boolean, holidayUid?: string) => {
          if (isEdit && holidayUid) {
            const { mediaUid: _mediaUid, ...updateData } = data;
            await fetchApi<HolidayResponse>(`/admin/holiday/${holidayUid}`, {
              method: 'PATCH',
              body: JSON.stringify(updateData),
            });
          } else {
            await fetchApi<HolidayResponse>('/admin/holiday', {
              method: 'POST',
              body: JSON.stringify(data),
            });
          }
        }}
        onDelete={async (holidayUid: string) => {
          await fetchApi(`/admin/holiday/${holidayUid}`, { method: 'DELETE' });
        }}
      />
      <HolidayPublicDialog
        open={publicDialogOpen}
        onOpenChange={setPublicDialogOpen}
        onSaved={refreshData}
        mediaUid={mediaUid || undefined}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
          return result?.items ?? [];
        }}
        onLoadPublicHolidays={async (year: number) => {
          const qs = buildQueryString({ year });
          const result = await fetchApi<PublicHolidayItemResponse[]>(`/admin/holiday/public-holiday-list${qs}`);
          return result ?? [];
        }}
        onBatchCreate={async (data) => {
          const result = await fetchApi<HolidayBatchCreateResponse>('/admin/holiday/batch/public-holiday', {
            method: 'POST',
            body: JSON.stringify(data),
          });
          if (!result) throw new Error('공휴일 자동 생성에 실패했습니다.');
          return { created: result.created, skipped: result.skipped };
        }}
      />
      <AlertDialog open={deleteAllAlertOpen} onOpenChange={setDeleteAllAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>휴간일 모두 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              {data.total > 0
                ? `현재 필터 조건의 휴간일 ${data.total}개를 모두 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`
                : '삭제할 휴간일이 없습니다.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                setDeleteAllSubmitting(true);
                try {
                  const qs = buildQueryString({
                    ...(mediaUid ? { mediaUid } : {}),
                    year,
                  });
                  await fetchApi(`/admin/holiday/all${qs}`, { method: 'DELETE' });
                  setDeleteAllAlertOpen(false);
                  await refreshData();
                } catch (err) {
                  setError(err instanceof ApiError ? `삭제에 실패했습니다. (HTTP ${err.status})` : '삭제에 실패했습니다.');
                  setDeleteAllAlertOpen(false);
                } finally {
                  setDeleteAllSubmitting(false);
                }
              }}
              disabled={deleteAllSubmitting || data.total === 0}
            >
              {deleteAllSubmitting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
