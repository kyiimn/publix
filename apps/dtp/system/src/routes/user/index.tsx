import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns, UserDialog, type UserFormData } from '@/components/user';
import type {
  DeptListResponse,
  DeptResponse,
  SystemCompanyResponse,
  UserListResponse,
  UserResponse,
} from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
import {
  DataTable,
  Input,
  useDebouncedSearch,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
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

type IsUseFilter = 'all' | 'active' | 'inactive';
type RoleFilter = 'all' | 'ADMIN' | 'OPERATOR' | 'MEMBER';

const userSearchSchema = z.object({
  companyUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
  role: z.enum(['all', 'ADMIN', 'OPERATOR', 'MEMBER']).default('all').catch('all'),
});

export const Route = createFileRoute('/user/')({
  validateSearch: userSearchSchema,
  component: UserPage,
});

const SORT_KEYS = ['name', 'loginId', 'createdAt'] as const;
type UserSortKey = (typeof SORT_KEYS)[number];

/**
 * Resolves the API sort key from the table sorting state.
 *
 * @param sorting - Current TanStack Table sorting state.
 * @returns A `userListQuerySchema` sort key.
 * @throws This function does not throw.
 */
const resolveSortBy = (sorting: SortingState): UserSortKey => {
  const id = sorting[0]?.id;
  return id === 'loginId' || id === 'createdAt' ? id : 'name';
};

/**
 * Renders the per-company account management page.
 *
 * @returns The user management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={UserPage} />
 * ```
 */
function UserPage(): React.ReactElement {
  useSaveRouteSearch();
  const { companyUid, search, page, limit, isUse, role } = Route.useSearch();
  const navigate = useNavigate();

  const [companies, setCompanies] = React.useState<SystemCompanyResponse[]>([]);
  const [companiesLoaded, setCompaniesLoaded] = React.useState(false);

  const [data, setData] = React.useState<UserListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'name', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editUser, setEditUser] = React.useState<UserResponse | undefined>(undefined);

  const noCompanySelected = !companyUid;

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
        to: '/user',
        search: { companyUid, search: debouncedValue, page: 1, limit, isUse, role },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';
  const roleApiParam = role === 'all' ? undefined : role;

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!companyUid) return;
    setLoading(true);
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
        isUse: isUseApiParam,
        companyRole: roleApiParam,
      });
      const result = await fetchApi<UserListResponse>(
        `/system/companies/${encodeURIComponent(companyUid)}/users${qs}`,
      );
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `사용자 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '사용자 목록을 불러올 수 없습니다.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [companyUid, page, limit, sorting, search, isUseApiParam, roleApiParam]);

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
        to: '/user',
        search: { companyUid, search, page: next + 1, limit, isUse, role },
      });
    },
    [page, companyUid, search, limit, isUse, role, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/user',
        search: { companyUid, search, page: 1, limit: next, isUse, role },
      });
    },
    [companyUid, search, limit, isUse, role, navigate],
  );

  const handleIsUseChange = React.useCallback(
    (value: IsUseFilter): void => {
      void navigate({
        to: '/user',
        search: { companyUid, search, page: 1, limit, isUse: value, role },
      });
    },
    [companyUid, search, limit, role, navigate],
  );

  const handleRoleChange = React.useCallback(
    (value: RoleFilter): void => {
      void navigate({
        to: '/user',
        search: { companyUid, search, page: 1, limit, isUse, role: value },
      });
    },
    [companyUid, search, limit, isUse, navigate],
  );

  const handleCompanyChange = React.useCallback(
    (value: string | null): void => {
      if (!value) return;
      void navigate({
        to: '/user',
        search: { companyUid: value, search: '', page: 1, limit, isUse: 'all', role: 'all' },
      });
    },
    [limit, navigate],
  );

  const handleLoadData = React.useCallback(
    async (uid: string): Promise<UserResponse> => {
      const result = await fetchApi<UserResponse>(
        `/system/companies/${encodeURIComponent(companyUid)}/users/${encodeURIComponent(uid)}`,
      );
      if (!result) throw new Error('사용자를 불러올 수 없습니다.');
      return result;
    },
    [companyUid],
  );

  const handleLoadDeptList = React.useCallback(async (): Promise<DeptResponse[]> => {
    const result = await fetchApi<DeptListResponse>(
      `/system/companies/${encodeURIComponent(companyUid)}/depts?sortBy=sort&sortOrder=asc`,
    );
    return result?.items ?? [];
  }, [companyUid]);

  const handleSubmit = React.useCallback(
    async (formData: UserFormData, isEdit: boolean, userUid?: string): Promise<void> => {
      try {
        const basePath = `/system/companies/${encodeURIComponent(companyUid)}/users`;
        if (isEdit && userUid) {
          await fetchApi<UserResponse>(`${basePath}/${encodeURIComponent(userUid)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              deptUid: formData.deptUid || null,
              name: formData.name,
              email: formData.email || null,
              companyRole: formData.companyRole,
              isUse: formData.isUse,
              ...(formData.password !== '' && { password: formData.password }),
            }),
          });
        } else {
          await fetchApi<UserResponse>(basePath, {
            method: 'POST',
            body: JSON.stringify({
              loginId: formData.loginId,
              password: formData.password,
              name: formData.name,
              companyRole: formData.companyRole,
              ...(formData.email !== '' && { email: formData.email }),
              ...(formData.deptUid !== '' && { deptUid: formData.deptUid }),
            }),
          });
        }
      } catch (err) {
        throw new Error(resolveSubmitError(err, `사용자 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
      }
    },
    [companyUid],
  );

  const handleDelete = React.useCallback(
    async (userUid: string): Promise<void> => {
      await fetchApi(
        `/system/companies/${encodeURIComponent(companyUid)}/users/${encodeURIComponent(userUid)}`,
        { method: 'DELETE' },
      );
    },
    [companyUid],
  );

  const showBootstrapHint =
    !noCompanySelected &&
    !loading &&
    error === null &&
    data.total === 0 &&
    search === '' &&
    isUse === 'all' &&
    role === 'all';

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<UserResponse>({
    subject: '사용자',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (user) => {
      setEditUser(user);
      setDialogOpen(true);
    },
    onDelete: async (user) => {
      if (!companyUid) return;
      await fetchApi(
        `/system/companies/${encodeURIComponent(companyUid)}/users/${encodeURIComponent(user.uid)}`,
        { method: 'DELETE' },
      );
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">사용자 관리</h1>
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
      {showBootstrapHint && (
        <div
          role="status"
          className="border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
        >
          이 업체에는 아직 계정이 없습니다. &apos;사용자 추가&apos;에서 기본 계정(ADMIN)을
          생성하세요.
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
              : (user) => {
                  setEditUser(user);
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
                placeholder="이름·로그인 ID·이메일 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
                disabled={noCompanySelected}
              />
              <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
                <TabsList>
                  <TabsTrigger value="all">전체</TabsTrigger>
                  <TabsTrigger value="active">활성</TabsTrigger>
                  <TabsTrigger value="inactive">비활성</TabsTrigger>
                </TabsList>
              </Tabs>
              <Tabs value={role} onValueChange={(value) => handleRoleChange(value as RoleFilter)}>
                <TabsList>
                  <TabsTrigger value="all">모두</TabsTrigger>
                  <TabsTrigger value="ADMIN">관리자</TabsTrigger>
                  <TabsTrigger value="OPERATOR">운영자</TabsTrigger>
                  <TabsTrigger value="MEMBER">멤버</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button
                className="ml-auto"
                onClick={() => {
                  setEditUser(undefined);
                  setDialogOpen(true);
                }}
                disabled={noCompanySelected}
              >
                <Plus />
                사용자 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <UserDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        companyUid={companyUid}
        companyName={companies.find((c) => c.uid === companyUid)?.name ?? ''}
        user={editUser}
        onLoadData={handleLoadData}
        onLoadDeptList={handleLoadDeptList}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
