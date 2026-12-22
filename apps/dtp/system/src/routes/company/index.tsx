import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns, CompanyDialog, type CompanyFormData } from '@/components/company';
import type { CompanyListResponse, SystemCompanyResponse } from '@publix/dtp-dto';
import {
  bigintFetch,
  bigintJson,
  ApiError,
  buildQueryString,
} from '@publix/core';
import {
  DataTable,
  Input,
  useDebouncedSearch,
  Button,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { gbToBytes, resolveSubmitError } from '@/lib';

const companySearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/company/')({
  validateSearch: companySearchSchema,
  component: CompanyPage,
});

/**
 * Resolves the API sort key from the table sorting state.
 *
 * @param sorting - Current TanStack Table sorting state.
 * @returns A `companyListQuerySchema` sort key (`name` or `createdAt`).
 * @throws This function does not throw.
 */
const resolveSortBy = (sorting: SortingState): 'name' | 'createdAt' =>
  sorting[0]?.id === 'createdAt' ? 'createdAt' : 'name';

/**
 * Renders the system company list page with create/edit/delete actions.
 *
 * @returns The company management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={CompanyPage} />
 * ```
 */
function CompanyPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit } = Route.useSearch();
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
  const [editCompany, setEditCompany] = React.useState<SystemCompanyResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/company',
        search: { search: debouncedValue, page: 1, limit },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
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
      const result = await bigintFetch<CompanyListResponse>(`/system/companies${qs}`);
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
  }, [page, limit, sorting, search]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/company',
        search: { search, page: next + 1, limit },
      });
    },
    [page, search, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/company',
        search: { search, page: 1, limit: next },
      });
    },
    [search, limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<SystemCompanyResponse> => {
    const result = await bigintFetch<SystemCompanyResponse>(
      `/system/companies/${encodeURIComponent(uid)}`,
    );
    if (!result) throw new Error('업체를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleSubmit = React.useCallback(
    async (
      formData: CompanyFormData,
      isEdit: boolean,
      companyUid?: string,
    ): Promise<SystemCompanyResponse | void> => {
      try {
        if (isEdit && companyUid) {
          await bigintFetch<SystemCompanyResponse>(
            `/system/companies/${encodeURIComponent(companyUid)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({ name: formData.name }),
            },
          );
          return;
        }
        const body = {
          name: formData.name,
          maxTitles: Number(formData.maxTitles),
          maxUsers: Number(formData.maxUsers),
          storageBytes: gbToBytes(formData.storageGb),
          maxConcurrentOutputs: Number(formData.maxConcurrentOutputs),
          mcpLimit: Number(formData.mcpLimit),
        };
        const created = await bigintFetch<SystemCompanyResponse>('/system/companies', {
          method: 'POST',
          body: bigintJson.stringify(body),
        });
        if (!created) throw new Error('업체를 생성할 수 없습니다.');
        return created;
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `업체 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (companyUid: string): Promise<void> => {
    await bigintFetch(`/system/companies/${encodeURIComponent(companyUid)}`, { method: 'DELETE' });
  }, []);

  const handleCreated = React.useCallback(
    (created: SystemCompanyResponse): void => {
      void navigate({ to: '/user', search: { companyUid: created.uid } });
    },
    [navigate],
  );

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<SystemCompanyResponse>({
    subject: '업체',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (company) => {
      setEditCompany(company);
      setDialogOpen(true);
    },
    onDelete: async (company) => {
      await bigintFetch(`/system/companies/${encodeURIComponent(company.uid)}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">업체 관리</h1>
      </div>
      {error && (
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
          onRowDoubleClick={(company) => {
            setEditCompany(company);
            setDialogOpen(true);
          }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="업체명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-40"
              />
              <Button
                className="ml-auto"
                onClick={() => {
                  setEditCompany(undefined);
                  setDialogOpen(true);
                }}
              >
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
        onCreated={handleCreated}
        company={editCompany}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
