import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { userColumns, UserDialog, type UserFormData } from '@publix/dtp-ui';
import type {
  DeptListResponse,
  DeptResponse,
  UserListResponse,
  UserResponse,
} from '@publix/dtp-dto';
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
  Tabs,
  TabsList,
  TabsTrigger,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { resolveSubmitError } from '@publix/dtp-ui';
import { useAuth } from '@/stores/auth-store';

type IsUseFilter = 'all' | 'active' | 'inactive';
type RoleFilter = 'all' | 'ADMIN' | 'OPERATOR' | 'MEMBER';

const userSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
  role: z.enum(['all', 'ADMIN', 'OPERATOR', 'MEMBER']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/user/')({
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
 * Renders the company-scoped user management page (`/admin/users`).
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
  const { search, page, limit, isUse, role } = Route.useSearch();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const canManageAdmin = currentUser?.companyRole === 'ADMIN';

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

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/user',
        search: { search: debouncedValue, page: 1, limit, isUse, role },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';
  const roleApiParam = role === 'all' ? undefined : role;

  const refreshData = React.useCallback(async (): Promise<void> => {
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
      const result = await fetchApi<UserListResponse>(`/admin/users${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `사용자 목록을 불러올 수 없습니다. HTTP ${err.status}`
          : '사용자 목록을 불러올 수 없습니다.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [page, limit, sorting, search, isUseApiParam, roleApiParam]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/user',
        search: { search, page: next + 1, limit, isUse, role },
      });
    },
    [page, search, limit, isUse, role, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/user',
        search: { search, page: 1, limit: next, isUse, role },
      });
    },
    [search, limit, isUse, role, navigate],
  );

  const handleIsUseChange = React.useCallback(
    (value: IsUseFilter): void => {
      void navigate({
        to: '/admin/user',
        search: { search, page: 1, limit, isUse: value, role },
      });
    },
    [search, limit, role, navigate],
  );

  const handleRoleChange = React.useCallback(
    (value: RoleFilter): void => {
      void navigate({
        to: '/admin/user',
        search: { search, page: 1, limit, isUse, role: value },
      });
    },
    [search, limit, isUse, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<UserResponse> => {
    const result = await fetchApi<UserResponse>(`/admin/users/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('사용자를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleLoadDeptList = React.useCallback(async (): Promise<DeptResponse[]> => {
    const result = await fetchApi<DeptListResponse>('/admin/depts?sortBy=sort&sortOrder=asc');
    return result?.items ?? [];
  }, []);

  const handleSubmit = React.useCallback(
    async (formData: UserFormData, isEdit: boolean, userUid?: string): Promise<void> => {
      try {
        if (isEdit && userUid) {
          await fetchApi<UserResponse>(`/admin/users/${encodeURIComponent(userUid)}`, {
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
          await fetchApi<UserResponse>('/admin/users', {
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
    [],
  );

  const handleDelete = React.useCallback(async (userUid: string): Promise<void> => {
    await fetchApi(`/admin/users/${encodeURIComponent(userUid)}`, { method: 'DELETE' });
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<UserResponse>({
    subject: '사용자',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (user) => {
      setEditUser(user);
      setDialogOpen(true);
    },
    onDelete: async (user) => {
      await fetchApi(`/admin/users/${encodeURIComponent(user.uid)}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">사용자 관리</h1>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {contextMenuWrapper((onRowContextMenu) => (
        <DataTable
          columns={userColumns}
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
          onRowDoubleClick={(user) => {
            setEditUser(user);
            setDialogOpen(true);
          }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="이름·로그인 ID·이메일 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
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
              >
                <Plus />
                사용자 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      {loading && <div className="text-sm text-muted-foreground">불러오는 중...</div>}
      <UserDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        user={editUser}
        canManageAdmin={canManageAdmin}
        defaultRole="MEMBER"
        createDescription="업체 사용자를 생성합니다. 로그인 ID는 생성 후 변경할 수 없습니다."
        showIsUseSeparator
        onLoadData={handleLoadData}
        onLoadDeptList={handleLoadDeptList}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
