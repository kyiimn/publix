import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { createColumns, RoleAssignmentDialog } from '@/components/role-assignment';
import {
  DTP_ROLE,
  PERMISSION_EFFECT,
  type CreateRoleAssignmentRequest,
  type DeptListResponse,
  type DeptResponse,
  type EditionListResponse,
  type EditionResponse,
  type RoleAssignmentListResponse,
  type RoleAssignmentResponse,
  type TitleResponse,
  type UserListResponse,
  type UserResponse,
} from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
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
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import { formatDtpRole, formatPermissionEffect } from '@/components/role-assignment';
import type { TitleListResponse } from '@/lib/list-responses';

const roleAssignmentSearchSchema = z.object({
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  role: z.enum(['all', ...DTP_ROLE]).default('all').catch('all'),
  effect: z.enum(['all', ...PERMISSION_EFFECT]).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/role-assignment/')({
  validateSearch: roleAssignmentSearchSchema,
  component: RoleAssignmentPage,
});

/**
 * Renders the role assignment management page (`/admin/role-assignments`).
 *
 * @returns The role assignment page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={RoleAssignmentPage} />
 * ```
 */
function RoleAssignmentPage(): React.ReactElement {
  useSaveRouteSearch();
  const { page, limit, role, effect } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<RoleAssignmentListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [users, setUsers] = React.useState<UserResponse[]>([]);
  const [depts, setDepts] = React.useState<DeptResponse[]>([]);
  const [titles, setTitles] = React.useState<TitleResponse[]>([]);
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editAssignment, setEditAssignment] = React.useState<RoleAssignmentResponse | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [usersRes, deptsRes, titlesRes, editionsRes] = await Promise.all([
          fetchApi<UserListResponse>('/admin/users?sortBy=name&sortOrder=asc'),
          fetchApi<DeptListResponse>('/admin/depts?sortBy=sort&sortOrder=asc'),
          fetchApi<TitleListResponse>('/titles'),
          fetchApi<EditionListResponse>('/editions'),
        ]);
        if (cancelled) return;
        setUsers(usersRes?.items ?? []);
        setDepts(deptsRes?.items ?? []);
        setTitles(titlesRes?.items ?? []);
        setEditions(editionsRes?.items ?? []);
      } catch {
        // Lookup list failure is non-critical for the list itself.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({
        page,
        limit,
        role: role === 'all' ? undefined : role,
        effect: effect === 'all' ? undefined : effect,
      });
      const result = await fetchApi<RoleAssignmentListResponse>(`/admin/role-assignments${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `역할 부여 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '역할 부여 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, role, effect]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const columns = React.useMemo(
    () =>
      createColumns({
        userLabel: (uid) => users.find((user) => user.uid === uid)?.name,
        deptLabel: (uid) => depts.find((dept) => dept.uid === uid)?.name,
        titleLabel: (uid) => titles.find((title) => title.uid === uid)?.name,
        editionLabel: (uid) => editions.find((edition) => edition.uid === uid)?.name,
      }),
    [users, depts, titles, editions],
  );

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/role-assignment',
        search: { page: next + 1, limit, role, effect },
      });
    },
    [page, limit, role, effect, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/role-assignment',
        search: { page: 1, limit: next, role, effect },
      });
    },
    [limit, role, effect, navigate],
  );

  const handleRoleFilter = React.useCallback(
    (value: string | null): void => {
      if (value === null) return;
      void navigate({
        to: '/admin/role-assignment',
        search: {
          page: 1,
          limit,
          role: value as typeof role,
          effect,
        },
      });
    },
    [limit, effect, navigate],
  );

  const handleEffectFilter = React.useCallback(
    (value: string | null): void => {
      if (value === null) return;
      void navigate({
        to: '/admin/role-assignment',
        search: {
          page: 1,
          limit,
          role,
          effect: value as typeof effect,
        },
      });
    },
    [limit, role, navigate],
  );

  const handleSubmit = React.useCallback(
    async (payload: CreateRoleAssignmentRequest, isEdit: boolean, uid?: string): Promise<void> => {
      try {
        if (isEdit && uid) {
          await fetchApi<RoleAssignmentResponse>(
            `/admin/role-assignments/${encodeURIComponent(uid)}`,
            { method: 'PATCH', body: JSON.stringify(payload) },
          );
        } else {
          await fetchApi<RoleAssignmentResponse>('/admin/role-assignments', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        }
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `역할 부여 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleDelete = React.useCallback(async (uid: string): Promise<void> => {
    await fetchApi(`/admin/role-assignments/${encodeURIComponent(uid)}`, { method: 'DELETE' });
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<RoleAssignmentResponse>({
    subject: '역할 부여',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (assignment) => {
      setEditAssignment(assignment);
      setDialogOpen(true);
    },
    onDelete: async (assignment) => {
      await fetchApi(`/admin/role-assignments/${encodeURIComponent(assignment.uid)}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">역할 부여</h1>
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
          onRowDoubleClick={(assignment) => {
            setEditAssignment(assignment);
            setDialogOpen(true);
          }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Select value={role} onValueChange={handleRoleFilter}>
                <SelectTrigger className="w-36">
                  <SelectValue placeholder="역할">
                    {role === 'all' ? '모든 역할' : formatDtpRole(role)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">모든 역할</SelectItem>
                  {DTP_ROLE.map((value) => (
                    <SelectItem key={value} value={value}>
                      {formatDtpRole(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={effect} onValueChange={handleEffectFilter}>
                <SelectTrigger className="w-32">
                  <SelectValue placeholder="효과">
                    {effect === 'all' ? '모든 효과' : formatPermissionEffect(effect)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">모든 효과</SelectItem>
                  {PERMISSION_EFFECT.map((value) => (
                    <SelectItem key={value} value={value}>
                      {formatPermissionEffect(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                className="ml-auto"
                onClick={() => {
                  setEditAssignment(undefined);
                  setDialogOpen(true);
                }}
              >
                <Plus />
                역할 부여 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <RoleAssignmentDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        assignment={editAssignment}
        users={users}
        depts={depts}
        titles={titles}
        editions={editions}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
    </div>
  );
}
