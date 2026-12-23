import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { deptColumns, DeptDialog, type DeptFormData } from '@publix/dtp-ui';
import type { DeptListResponse, DeptResponse } from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
import {
  Alert,
  AlertDescription,
  DataTable,
  type OnChangeFn,
  type SortingState,
  Input,
  useDebouncedSearch,
  Button,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { resolveSubmitError } from '@publix/dtp-ui';

const deptSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/admin/dept/')({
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
 * Renders the company-scoped department management page (`/admin/depts`).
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
  const { search, page, limit } = Route.useSearch();
  const navigate = useNavigate();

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

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/dept',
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
      const result = await fetchApi<DeptListResponse>(`/admin/depts${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `부서 목록을 불러올 수 없습니다. HTTP ${err.status}`
          : '부서 목록을 불러올 수 없습니다.';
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
        to: '/admin/dept',
        search: { search, page: next + 1, limit },
      });
    },
    [page, search, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/dept',
        search: { search, page: 1, limit: next },
      });
    },
    [search, limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<DeptResponse> => {
    const result = await fetchApi<DeptResponse>(`/admin/depts/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('부서를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleSubmit = React.useCallback(
    async (formData: DeptFormData, isEdit: boolean, deptUid?: string): Promise<void> => {
      try {
        if (isEdit && deptUid) {
          await fetchApi<DeptResponse>(`/admin/depts/${encodeURIComponent(deptUid)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: formData.name, sort: formData.sort }),
          });
        } else {
          await fetchApi<DeptResponse>('/admin/depts', {
            method: 'POST',
            body: JSON.stringify({ name: formData.name, sort: formData.sort }),
          });
        }
      } catch (err) {
        throw new Error(resolveSubmitError(err, `부서 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (deptUid: string): Promise<void> => {
    await fetchApi(`/admin/depts/${encodeURIComponent(deptUid)}`, { method: 'DELETE' });
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<DeptResponse>({
    subject: '부서',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (dept) => {
      setEditDept(dept);
      setDialogOpen(true);
    },
    onDelete: async (dept) => {
      await fetchApi(`/admin/depts/${encodeURIComponent(dept.uid)}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">부서 관리</h1>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {contextMenuWrapper((onRowContextMenu) => (
        <DataTable
          columns={deptColumns}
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
          onRowDoubleClick={(dept) => {
            setEditDept(dept);
            setDialogOpen(true);
          }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="부서명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
              />
              <Button
                className="ml-auto"
                onClick={() => {
                  setEditDept(undefined);
                  setDialogOpen(true);
                }}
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
        sortMode="number"
        deleteWarning="소속 사용자 또는 역할 부여가 있으면 삭제할 수 없습니다."
        dept={editDept}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
