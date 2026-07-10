import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/holiday/columns';
import { HolidayDialog, type HolidayFormData } from '@/components/holiday/holiday-dialog';
import type { HolidayResponse, HolidayListResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const holidaySearchSchema = z.object({
  mediaUid: z.string().default('').catch(''),
  year: z.coerce.number().int().default(new Date().getFullYear()).catch(new Date().getFullYear()),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/planner/holiday/')({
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
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'year', desc: false }]);
  const [inputValue, setInputValue] = React.useState(search);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editHoliday, setEditHoliday] = React.useState<HolidayResponse | undefined>(undefined);

  // Fetch media list for selector
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<MediaListResponse>('/planner/media?sortBy=mediaId&sortOrder=asc');
        if (!cancelled && result) {
          setMedias(result.items);
        }
      } catch {
        setMedias([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Sync local input when URL search param changes
  React.useEffect(() => {
    setInputValue(search);
  }, [search]);

  // Debounce: update URL search param 1 second after input stops
  React.useEffect(() => {
    const timer = setTimeout(() => {
      void navigate({
        to: '/planner/holiday',
        search: { mediaUid, year, search: inputValue, page: 1, limit },
      });
    }, 1000);

    return () => clearTimeout(timer);
  }, [inputValue]); // eslint-disable-line react-hooks/exhaustive-deps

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
        year,
      });
      const result = await fetchApi<HolidayListResponse>(`/planner/holiday${qs}`);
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
  }, [page, limit, sorting, search, mediaUid, year]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/planner/holiday',
      search: { mediaUid, year, search, page: next + 1, limit },
    });
  }, [page, mediaUid, year, search, limit, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/planner/holiday',
      search: { mediaUid, year, search, page: 1, limit: next },
    });
  }, [mediaUid, year, search, limit, navigate]);

  const handleMediaChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/planner/holiday',
      search: { mediaUid: value ?? '', year, search, page: 1, limit },
    });
  }, [year, search, limit, navigate]);

  const handleYearChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/planner/holiday',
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

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">휴간일 관리</h1>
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
        onRowDoubleClick={(h) => { setEditHoliday(h); setDialogOpen(true); }}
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
            <Select value={String(year)} onValueChange={handleYearChange}>
              <SelectTrigger className="w-[100px]">
                <SelectValue placeholder="연도" />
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
              className="max-w-[160px]"
            />
            <Button className="ml-auto" onClick={() => { setEditHoliday(undefined); setDialogOpen(true); }}>
              <Plus />
              휴간일 추가
            </Button>
          </div>
        )}
      />
      <HolidayDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        holiday={editHoliday}
        mediaUid={mediaUid || undefined}
        onLoadData={async (uid) => {
          const result = await fetchApi<HolidayResponse>(`/planner/holiday/${uid}`);
          if (!result) throw new Error('휴간일을 불러올 수 없습니다.');
          return result;
        }}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>('/planner/media?sortBy=mediaId&sortOrder=asc');
          return result?.items ?? [];
        }}
        onSubmit={async (data: HolidayFormData, isEdit: boolean, holidayUid?: string) => {
          if (isEdit && holidayUid) {
            const { mediaUid: _mediaUid, ...updateData } = data;
            await fetchApi<HolidayResponse>(`/planner/holiday/${holidayUid}`, {
              method: 'PATCH',
              body: JSON.stringify(updateData),
            });
          } else {
            await fetchApi<HolidayResponse>('/planner/holiday', {
              method: 'POST',
              body: JSON.stringify(data),
            });
          }
        }}
        onDelete={async (holidayUid: string) => {
          await fetchApi(`/planner/holiday/${holidayUid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}