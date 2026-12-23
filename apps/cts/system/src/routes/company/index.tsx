import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns, CompanyDialog, type CompanyFormData } from '@/components/company';
import type { CompanyResponse, CompanyListResponse } from '@publix/cts-dto';
import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@publix/core';
import {
  DataTable,
  Input,
  useDebouncedSearch,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  Alert,
  AlertDescription,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';

type IsUseFilter = 'all' | 'active' | 'inactive';

const companySearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/company/')({
  validateSearch: companySearchSchema,
  component: CompanyPage,
});

function CompanyPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<CompanyListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'name', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editCompany, setEditCompany] = React.useState<CompanyResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/company',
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
      const result = await fetchApi<CompanyListResponse>(`/system/company${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `업체 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '업체 목록을 불러올 수 없습니다.';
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
      to: '/company',
      search: { search, page: next + 1, limit, isUse },
    });
  }, [page, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/company',
      search: { search, page: 1, limit: next, isUse },
    });
  }, [search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/company',
      search: { search, page: 1, limit, isUse: value },
    });
  }, [search, limit, navigate]);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<CompanyResponse>({
    subject: '업체',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (company) => {
      setEditCompany(company);
      setDialogOpen(true);
    },
    onDelete: async (company) => {
      await fetchApi(`/system/company/${company.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">업체 관리</h1>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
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
          onRowDoubleClick={(company) => { setEditCompany(company); setDialogOpen(true); }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="업체명으로 검색..."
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
              <Button className="ml-auto" onClick={() => { setEditCompany(undefined); setDialogOpen(true); }}>
                <Plus />
                업체 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <CompanyDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        company={editCompany}
        onLoadData={async (uid) => {
          const result = await fetchApi<CompanyResponse>(`/system/company/${uid}`);
          if (!result) throw new Error('업체를 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (data: CompanyFormData, isEdit: boolean, companyUid?: string) => {
          try {
            if (isEdit && companyUid) {
              await fetchApi<CompanyResponse>(`/system/company/${companyUid}`, {
                method: 'PATCH',
                body: JSON.stringify(data),
              });
            } else {
              await fetchApi<CompanyResponse>('/system/company', {
                method: 'POST',
                body: JSON.stringify(data),
              });
            }
          } catch (err) {
            if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
              throw new Error(Object.values(err.fieldErrors).flat().join(', ') || '입력값을 확인해주세요.');
            }
            throw new Error(getErrorMessage(err, `업체 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
          }
        }}
        onDelete={async (companyUid: string) => {
          await fetchApi(`/system/company/${companyUid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}
