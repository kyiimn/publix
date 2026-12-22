import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns, DeptDialog, type DeptFormData } from '@/components/dept';
import type {
  DeptListResponse,
  DeptResponse,
  SystemCompanyResponse,
} from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
import {
  DataTable,
  Input,
  useDebouncedSearch,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { fetchSystemCompanies, resolveSubmitError } from '@/lib';

const deptSearchSchema = z.object({
  companyUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/dept/')({
  validateSearch: deptSearchSchema,
  component: DeptPage,
});

const SORT_KEYS = ['sort', 'name', 'createdAt'] as const;
type DeptSortKey = (typeof SORT_KEYS)[number];

/**
 * Resolves the API sort key from the table sorting state.
 *
 * @param sorting - Current TanStack Table sorting state.
 * @returns A `deptListQuerySchema` sort key.
 * @throws This function does not throw.
 */
const resolveSortBy = (sorting: SortingState): DeptSortKey => {
  const id = sorting[0]?.id;
  return id === 'name' || id === 'createdAt' ? id : 'sort';
};

/**
 * Renders the per-company department management page.
 *
 * @returns The department management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={DeptPage} />
 * ```
 */
function DeptPage(): React.ReactElement {
  useSaveRouteSearch();
  const { companyUid, search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [companies, setCompanies] = React.useState<SystemCompanyResponse[]>([]);
  const [companiesLoaded, setCompaniesLoaded] = React.useState(false);

  const [data, setData] = React.useState<DeptListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editDept, setEditDept] = React.useState<DeptResponse | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    void fetchSystemCompanies().then((items) => {
      if (!cancelled) {
        setCompanies(items);
        setCompaniesLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/dept',
        search: { companyUid, search: debouncedValue, page: 1, limit },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!companyUid) return;
    try {
      setError(null);
      const sortBy = resolveSortBy(sorting);
      const sortOrder = sorting[0]?.desc ? 'desc' : 'asc';
      const qs = buildQueryString({
        page,
        limit,
        sortBy,
        sortOrder,
        search: search || undefined,
      });
      const result = await fetchApi<DeptListResponse>(
        `/system/companies/${encodeURIComponent(companyUid)}/depts${qs}`,
      );
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `부서 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '부서 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [companyUid, page, limit, sorting, search]);

  React.useEffect(() => {
    if (companyUid) {
      void refreshData();
    }
  }, [refreshData, companyUid]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/dept',
        search: { companyUid, search, page: next + 1, limit },
      });
    },
    [page, companyUid, search, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/dept',
        search: { companyUid, search, page: 1, limit: next },
      });
    },
    [companyUid, search, limit, navigate],
  );

  const handleCompanyChange = React.useCallback(
    (value: string | null): void => {
      if (!value) return;
      void navigate({
        to: '/dept',
        search: { companyUid: value, search: '', page: 1, limit },
      });
    },
    [limit, navigate],
  );

  const handleLoadData = React.useCallback(
    async (uid: string): Promise<DeptResponse> => {
      const result = await fetchApi<DeptResponse>(
        `/system/companies/${encodeURIComponent(companyUid)}/depts/${encodeURIComponent(uid)}`,
      );
      if (!result) throw new Error('부서를 불러올 수 없습니다.');
      return result;
    },
    [companyUid],
  );

  const handleSubmit = React.useCallback(
    async (formData: DeptFormData, isEdit: boolean, deptUid?: string): Promise<void> => {
      try {
        const basePath = `/system/companies/${encodeURIComponent(companyUid)}/depts`;
        if (isEdit && deptUid) {
          await fetchApi<DeptResponse>(`${basePath}/${encodeURIComponent(deptUid)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: formData.name, sort: Number(formData.sort) }),
          });
        } else {
          await fetchApi<DeptResponse>(basePath, {
            method: 'POST',
            body: JSON.stringify({ name: formData.name, sort: Number(formData.sort) }),
          });
        }
      } catch (err) {
        throw new Error(resolveSubmitError(err, `부서 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
      }
    },
    [companyUid],
  );

  const handleDelete = React.useCallback(
    async (deptUid: string): Promise<void> => {
      await fetchApi(
        `/system/companies/${encodeURIComponent(companyUid)}/depts/${encodeURIComponent(deptUid)}`,
        { method: 'DELETE' },
      );
    },
    [companyUid],
  );

  const noCompanySelected = !companyUid;

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<DeptResponse>({
    subject: '부서',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (dept) => {
      setEditDept(dept);
      setDialogOpen(true);
    },
    onDelete: async (dept) => {
      if (!companyUid) return;
      await fetchApi(
        `/system/companies/${encodeURIComponent(companyUid)}/depts/${encodeURIComponent(dept.uid)}`,
        { method: 'DELETE' },
      );
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">부서 관리</h1>
      {noCompanySelected && companiesLoaded && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          업체를 선택하세요.
        </div>
      )}
      {error && !noCompanySelected && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {contextMenuWrapper((onRowContextMenu) => (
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
          onRowDoubleClick={
            noCompanySelected
              ? () => undefined
              : (dept) => {
                  setEditDept(dept);
                  setDialogOpen(true);
                }
          }
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Select value={companyUid} onValueChange={handleCompanyChange}>
                <SelectTrigger className="w-40">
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
                placeholder="부서명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-40"
                disabled={noCompanySelected}
              />
              <Button
                className="ml-auto"
                onClick={() => {
                  setEditDept(undefined);
                  setDialogOpen(true);
                }}
                disabled={noCompanySelected}
              >
                <Plus />
                부서 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <DeptDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        companyName={companies.find((c) => c.uid === companyUid)?.name ?? ''}
        dept={editDept}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
