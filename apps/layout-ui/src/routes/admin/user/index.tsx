import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { createColumns, UserDialog, type UserForm, type UserEditForm } from '@/components/user';
import type { UserResponse, UserListResponse, DeptResponse, DeptListResponse, CheckLoginIdResponse, MediaResponse, MediaListResponse, AgentGrantResponse, MachineClientResponse, IssuedMachineClientResponse, AgentScope } from '@publix/dto';
import { fetchApi, ApiError, buildQueryString, resolveErrorMessage } from '@publix/core';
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
} from '@publix/ui';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { Plus } from 'lucide-react';

type IsUseFilter = 'all' | 'active' | 'inactive';
type RoleFilter = 'all' | 'planner' | 'editor' | 'admin';

const readError = (error: unknown): string =>
  error instanceof ApiError
    ? resolveErrorMessage(error.code, error.message, error.status)
    : '요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.';

const userSearchSchema = z.object({
  deptUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
  role: z.enum(['all', 'planner', 'editor', 'admin']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/user/')({
  validateSearch: userSearchSchema,
  component: UserPage,
});

function UserPage(): React.ReactElement {
  const { deptUid, search, page, limit, isUse, role } = Route.useSearch();
  const navigate = useNavigate();

  const [depts, setDepts] = React.useState<DeptResponse[]>([]);

  const [data, setData] = React.useState<UserListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'name', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editUser, setEditUser] = React.useState<UserResponse | undefined>(undefined);
  const [grants, setGrants] = React.useState<AgentGrantResponse[]>([]);
  const [machineClients, setMachineClients] = React.useState<MachineClientResponse[]>([]);
  const [connectionsLoading, setConnectionsLoading] = React.useState(false);
  const [connectionsError, setConnectionsError] = React.useState<string | null>(null);
  const [issuedMachineClient, setIssuedMachineClient] = React.useState<IssuedMachineClientResponse | null>(null);

  const columns = React.useMemo(
    () => createColumns((uid: string) => depts.find((d) => d.uid === uid)?.name),
    [depts],
  );

  // Fetch departments for selector
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<DeptListResponse>('/admin/dept?sortBy=sort&sortOrder=asc');
        if (!cancelled && result) {
          setDepts(result.items);
        }
      } catch {
        setDepts([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/user',
        search: { deptUid, search: debouncedValue, page: 1, limit, isUse, role },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';
  const roleApiParam = role === 'all' ? undefined : role;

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
        role: roleApiParam,
        ...(deptUid ? { deptUid } : {}),
      });
      const result = await fetchApi<UserListResponse>(`/admin/user${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `사용자 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '사용자 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [deptUid, page, limit, sorting, search, isUseApiParam, roleApiParam]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/admin/user',
      search: { deptUid, search, page: next + 1, limit, isUse, role },
    });
  }, [page, deptUid, search, limit, isUse, role, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/user',
      search: { deptUid, search, page: 1, limit: next, isUse, role },
    });
  }, [deptUid, search, limit, isUse, role, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/admin/user',
      search: { deptUid, search, page: 1, limit, isUse: value, role },
    });
  }, [deptUid, search, limit, role, navigate]);

  const handleRoleChange = React.useCallback((value: RoleFilter) => {
    void navigate({
      to: '/admin/user',
      search: { deptUid, search, page: 1, limit, isUse, role: value },
    });
  }, [deptUid, search, limit, isUse, navigate]);

  const handleDeptChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/admin/user',
      search: { deptUid: value ?? '', search, page: 1, limit, isUse, role },
    });
  }, [search, limit, isUse, role, navigate]);

  const refreshConnections = React.useCallback(async (userUid: string): Promise<void> => {
    setConnectionsLoading(true);
    setConnectionsError(null);
    try {
      const [grantItems, clientItems] = await Promise.all([
        fetchApi<AgentGrantResponse[]>(`/admin/oauth/grants?userUid=${encodeURIComponent(userUid)}`),
        fetchApi<MachineClientResponse[]>('/admin/oauth/clients'),
      ]);
      setGrants(grantItems ?? []);
      setMachineClients((clientItems ?? []).filter((client) => client.userUid === userUid));
    } catch (error) {
      setConnectionsError(readError(error));
    } finally {
      setConnectionsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (dialogOpen && editUser) {
      void refreshConnections(editUser.uid);
    } else {
      setGrants([]);
      setMachineClients([]);
      setIssuedMachineClient(null);
      setConnectionsError(null);
    }
  }, [dialogOpen, editUser, refreshConnections]);

  const handleIssueMachineClient = React.useCallback(
    async (userUid: string, input: { name: string; scopes: AgentScope[] }): Promise<void> => {
      try {
        const created = await fetchApi<IssuedMachineClientResponse>('/admin/oauth/clients', {
          method: 'POST',
          body: JSON.stringify({ userUid, ...input }),
        });
        if (!created) throw new Error('기계 클라이언트를 발급하지 못했습니다.');
        setIssuedMachineClient(created);
        await refreshConnections(userUid);
      } catch (error) {
        setConnectionsError(readError(error));
      }
    },
    [refreshConnections],
  );

  const handleToggleMachineClient = React.useCallback(
    async (client: MachineClientResponse): Promise<void> => {
      try {
        await fetchApi(`/admin/oauth/clients/${client.uid}`, {
          method: 'PATCH',
          body: JSON.stringify({ isUse: !client.isUse }),
        });
        await refreshConnections(client.userUid);
      } catch (error) {
        setConnectionsError(readError(error));
      }
    },
    [refreshConnections],
  );

  const handleDeleteMachineClient = React.useCallback(
    async (client: MachineClientResponse): Promise<void> => {
      try {
        await fetchApi(`/admin/oauth/clients/${client.uid}`, { method: 'DELETE' });
        await refreshConnections(client.userUid);
      } catch (error) {
        setConnectionsError(readError(error));
      }
    },
    [refreshConnections],
  );

  const handleRevokeGrant = React.useCallback(
    async (grant: AgentGrantResponse): Promise<void> => {
      try {
        await fetchApi(`/admin/oauth/grants/${grant.uid}`, { method: 'DELETE' });
        await refreshConnections(grant.userUid);
      } catch (error) {
        setConnectionsError(readError(error));
      }
    },
    [refreshConnections],
  );

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<UserResponse>({
    subject: '사용자',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (u) => { setEditUser(u); setDialogOpen(true); },
    onDelete: async (u) => {
      await fetchApi(`/admin/user/${u.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">사용자 관리</h1>
      {error && (
        <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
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
          onRowDoubleClick={(u) => { setEditUser(u); setDialogOpen(true); }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Select value={deptUid} onValueChange={handleDeptChange}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="전체 부서">
                    {deptUid ? (depts.find((d) => d.uid === deptUid)?.name ?? '전체 부서') : '전체 부서'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">전체 부서</SelectItem>
                  {depts.map((dept) => (
                    <SelectItem key={dept.uid} value={dept.uid}>
                      {dept.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                placeholder="이름 또는 로그인 ID로 검색..."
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
              <Tabs value={role} onValueChange={(value) => handleRoleChange(value as RoleFilter)}>
                <TabsList>
                  <TabsTrigger value="all">모두</TabsTrigger>
                  <TabsTrigger value="planner">계획자</TabsTrigger>
                  <TabsTrigger value="editor">편집자</TabsTrigger>
                  <TabsTrigger value="admin">관리자</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button className="ml-auto" onClick={() => { setEditUser(undefined); setDialogOpen(true); }}>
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
        user={editUser}
        onLoadData={async (uid) => {
          const result = await fetchApi<UserResponse>(`/admin/user/${uid}`);
          if (!result) throw new Error('사용자를 불러올 수 없습니다.');
          return result;
        }}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
          return result?.items ?? [];
        }}
        onLoadDeptList={async () => {
          const result = await fetchApi<DeptListResponse>('/admin/dept?sortBy=sort&sortOrder=asc');
          return result?.items ?? [];
        }}
        onCheckLoginId={async (loginId: string) => {
          const result = await fetchApi<CheckLoginIdResponse>(
            `/admin/user/check-loginId?loginId=${encodeURIComponent(loginId)}`,
          );
          return result?.available ?? false;
        }}
        onSubmit={async (data: UserForm | UserEditForm, isEdit: boolean, userUid?: string) => {
          if (isEdit && userUid) {
            const payload: Record<string, unknown> = {};
            const editData = data as UserEditForm;
            if (editData.deptUid !== undefined) payload.deptUid = editData.deptUid;
            if (editData.password !== undefined && editData.password !== '') payload.password = editData.password;
            if (editData.name !== undefined) payload.name = editData.name;
            if (editData.email !== undefined) payload.email = editData.email || null;
            if (editData.isAdmin !== undefined) payload.isAdmin = editData.isAdmin;
            if (editData.isPlanner !== undefined) payload.isPlanner = editData.isPlanner;
            if (editData.isEditor !== undefined) payload.isEditor = editData.isEditor;
            if (editData.isAd !== undefined) payload.isAd = editData.isAd;
            if (editData.isPrintControl !== undefined) payload.isPrintControl = editData.isPrintControl;
            if (editData.isUse !== undefined) payload.isUse = editData.isUse;
            if (editData.mediaUid !== undefined) payload.mediaUid = editData.mediaUid ?? null;

            await fetchApi<UserResponse>(`/admin/user/${userUid}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
          } else {
            const createData = data as UserForm;
            await fetchApi<UserResponse>('/admin/user', {
              method: 'POST',
              body: JSON.stringify({
                deptUid: createData.deptUid,
                loginId: createData.loginId,
                password: createData.password,
                name: createData.name,
                email: createData.email || undefined,
                isAdmin: createData.isAdmin,
                isPlanner: createData.isPlanner,
                isEditor: createData.isEditor,
                isAd: createData.isAd,
                isPrintControl: createData.isPrintControl,
                isUse: createData.isUse,
                mediaUid: createData.mediaUid ?? null,
              }),
            });
          }
        }}
        onDelete={async (userUid: string) => {
          await fetchApi(`/admin/user/${userUid}`, { method: 'DELETE' });
        }}
        grants={grants}
        machineClients={machineClients}
        connectionsLoading={connectionsLoading}
        connectionsError={connectionsError}
        issuedMachineClient={issuedMachineClient}
        onIssueMachineClient={handleIssueMachineClient}
        onToggleMachineClient={handleToggleMachineClient}
        onDeleteMachineClient={handleDeleteMachineClient}
        onRevokeGrant={handleRevokeGrant}
        onDismissIssuedMachineClient={(): void => setIssuedMachineClient(null)}
      />
    </div>
  );
}
