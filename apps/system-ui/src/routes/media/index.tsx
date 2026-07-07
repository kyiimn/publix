import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from './-columns';
import { MediaDialog } from './-media-dialog';
import type { MediaResponse, MediaListResponse, CompanyResponse, CompanyListResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { Input } from '@/components/ui/input';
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

type IsUseFilter = 'all' | 'active' | 'inactive';

const mediaSearchSchema = z.object({
  companyUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/media/')({
  validateSearch: mediaSearchSchema,
  component: MediaPage,
});

function MediaPage(): React.ReactElement {
  const { companyUid, search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [companies, setCompanies] = React.useState<CompanyResponse[]>([]);
  const [companiesLoaded, setCompaniesLoaded] = React.useState(false);

  const [data, setData] = React.useState<MediaListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'mediaId', desc: false }]);
  const [inputValue, setInputValue] = React.useState(search);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editMedia, setEditMedia] = React.useState<MediaResponse | undefined>(undefined);

  // Fetch companies for selector
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<CompanyListResponse>('/company?sortBy=name&sortOrder=asc');
        if (!cancelled && result) {
          setCompanies(result.items);
        }
      } catch {
        // Companies list fetch failure is non-critical for page load
      } finally {
        if (!cancelled) {
          setCompaniesLoaded(true);
        }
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
        to: '/media',
        search: { companyUid, search: inputValue, page: 1, limit, isUse },
      });
    }, 1000);

    return () => clearTimeout(timer);
  }, [inputValue]); // eslint-disable-line react-hooks/exhaustive-deps

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!companyUid) return;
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
      const result = await fetchApi<MediaListResponse>(`/company/${companyUid}/media${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `매체 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '매체 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [companyUid, page, limit, sorting, search, isUseApiParam]);

  React.useEffect(() => {
    if (companyUid) {
      void refreshData();
    }
  }, [refreshData, companyUid]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/media',
      search: { companyUid, search, page: next + 1, limit, isUse },
    });
  }, [page, companyUid, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/media',
      search: { companyUid, search, page: 1, limit: next, isUse },
    });
  }, [companyUid, search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/media',
      search: { companyUid, search, page: 1, limit, isUse: value },
    });
  }, [companyUid, search, limit, navigate]);

  const handleCompanyChange = React.useCallback((value: string | null) => {
    if (!value) return;
    void navigate({
      to: '/media',
      search: { companyUid: value, search: '', page: 1, limit, isUse: 'all' },
    });
  }, [limit, navigate]);

  const noCompanySelected = !companyUid;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">매체 관리</h1>
      {noCompanySelected && companiesLoaded && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          업체를 선택하세요.
        </div>
      )}
      {error && !noCompanySelected && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <DataTable
        columns={columns}
        data={noCompanySelected ? [] : data.items}
        serverSide
        total={noCompanySelected ? 0 : data.total}
        pageCount={noCompanySelected ? 0 : pageCount}
        sorting={sorting}
        onSortingChange={setSorting}
        pageIndex={page - 1}
        onPageIndexChange={handlePageIndexChange}
        pageSize={limit}
        onPageSizeChange={handlePageSizeChange}
        onRowDoubleClick={noCompanySelected ? () => {} : (media) => { setEditMedia(media); setDialogOpen(true); }}
        toolbar={() => (
          <div className="flex items-center gap-2">
            <Select value={companyUid} onValueChange={handleCompanyChange}>
              <SelectTrigger className="w-[160px]">
                <SelectValue placeholder="업체를 선택하세요">
                  {companies.find((c) => c.uid === companyUid)?.name ?? '업체를 선택하세요'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {companies.map((company) => (
                  <SelectItem key={company.uid} value={company.uid}>
                    {company.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              placeholder="매체명으로 검색..."
              value={inputValue}
              onChange={(event) => {
                setInputValue(event.target.value);
              }}
              className="max-w-[160px]"
              disabled={noCompanySelected}
            />
            <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
              <TabsList>
                <TabsTrigger value="all">전체</TabsTrigger>
                <TabsTrigger value="active">활성</TabsTrigger>
                <TabsTrigger value="inactive">비활성</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button className="ml-auto" onClick={() => { setEditMedia(undefined); setDialogOpen(true); }} disabled={noCompanySelected}>
              <Plus />
              매체 추가
            </Button>
          </div>
        )}
      />
      <MediaDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        companyUid={companyUid}
        companyName={companies.find((c) => c.uid === companyUid)?.name ?? ''}
        media={editMedia}
      />
    </div>
  );
}