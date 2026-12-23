import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { createColumns, UserDialog, type UserFormData, type UserEditFormData } from '@/components/user';
import type { UserResponse, UserListResponse, CompanyResponse, CompanyListResponse, DeptResponse, DeptListResponse, CheckLoginIdResponse, MediaListResponse } from '@publix/cts-dto';
import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@publix/core';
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
  Alert,
  AlertDescription,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus } from 'lucide-react';

type IsUseFilter = 'all' | 'active' | 'inactive';
type RoleFilter = 'all' | 'planner' | 'editor' | 'admin';

const userSearchSchema = z.object({
  companyUid: z.string().default('').catch(''),
  deptUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
  role: z.enum(['all', 'planner', 'editor', 'admin']).default('all').catch('all'),
});

export const Route = createFileRoute('/user/')({
  validateSearch: userSearchSchema,
  component: UserPage,
});

function UserPage(): React.ReactElement {
  useSaveRouteSearch();
  const { companyUid, deptUid, search, page, limit, isUse, role } = Route.useSearch();
  const navigate = useNavigate();

  const [companies, setCompanies] = React.useState<CompanyResponse[]>([]);
  const [companiesLoaded, setCompaniesLoaded] = React.useState(false);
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

  const columns = React.useMemo(
    () => createColumns((deptUid: string) => depts.find((d) => d.uid === deptUid)?.name),
    [depts],
  );

  const noCompanySelected = !companyUid;

  // Fetch companies for selector
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<CompanyListResponse>('/system/company?sortBy=name&sortOrder=asc');
        if (!cancelled && result) {
          setCompanies(result.items);
        }
      } catch {
        // Companies list fetch failure is non-critical
      } finally {
        if (!cancelled) {
          setCompaniesLoaded(true);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Fetch departments when company changes
  React.useEffect(() => {
    if (!companyUid) {
      setDepts([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<DeptListResponse>(`/system/company/${companyUid}/dept?sortBy=sort&sortOrder=asc`);
        if (!cancelled && result) {
          setDepts(result.items);
        }
      } catch {
        setDepts([]);
      }
    })();
    return () => { cancelled = true; };
  }, [companyUid]);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/user',
        search: { companyUid, deptUid, search: debouncedValue, page: 1, limit, isUse, role },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';
  const roleApiParam = role === 'all' ? undefined : role;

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
        role: roleApiParam,
      });
      const endpoint = deptUid
        ? `/system/company/${companyUid}/user${qs}${qs ? '&' : '?'}deptUid=${deptUid}`
        : `/system/company/${companyUid}/user${qs}`;
      const result = await fetchApi<UserListResponse>(endpoint);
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
  }, [companyUid, deptUid, page, limit, sorting, search, isUseApiParam, roleApiParam]);

  React.useEffect(() => {
    if (companyUid) {
      void refreshData();
    }
  }, [refreshData, companyUid]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/user',
      search: { companyUid, deptUid, search, page: next + 1, limit, isUse, role },
    });
  }, [page, companyUid, deptUid, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/user',
      search: { companyUid, deptUid, search, page: 1, limit: next, isUse, role },
    });
  }, [companyUid, deptUid, search, limit, isUse, role, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/user',
      search: { companyUid, deptUid, search, page: 1, limit, isUse: value, role },
    });
  }, [companyUid, deptUid, search, limit, role, navigate]);

  const handleRoleChange = React.useCallback((value: RoleFilter) => {
    void navigate({
      to: '/user',
      search: { companyUid, deptUid, search, page: 1, limit, isUse, role: value },
    });
  }, [companyUid, deptUid, search, limit, isUse, navigate]);

  const handleCompanyChange = React.useCallback((value: string | null) => {
    if (!value) return;
    void navigate({
      to: '/user',
      search: { companyUid: value, deptUid: '', search: '', page: 1, limit, isUse: 'all', role: 'all' },
    });
  }, [limit, navigate]);

  const handleDeptChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/user',
      search: { companyUid, deptUid: value ?? '', search, page: 1, limit, isUse, role },
    });
  }, [companyUid, search, limit, isUse, role, navigate]);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<UserResponse>({
    subject: '사용자',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: (user) => {
      setEditUser(user);
      setDialogOpen(true);
    },
    onDelete: async (user) => {
      if (!companyUid) return;
      await fetchApi(`/system/company/${companyUid}/user/${user.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">사용자 관리</h1>
      {noCompanySelected && companiesLoaded && (
        <Alert variant="destructive">
          <AlertDescription>업체를 선택하세요.</AlertDescription>
        </Alert>
      )}
      {error && !noCompanySelected && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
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
          onRowDoubleClick={noCompanySelected ? () => { } : (u) => { setEditUser(u); setDialogOpen(true); }}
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
              <Select value={deptUid} onValueChange={handleDeptChange}>
                <SelectTrigger className="w-40" disabled={noCompanySelected}>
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
                  <TabsTrigger value="planner">계획자</TabsTrigger>
                  <TabsTrigger value="editor">편집자</TabsTrigger>
                  <TabsTrigger value="admin">관리자</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button className="ml-auto" onClick={() => { setEditUser(undefined); setDialogOpen(true); }} disabled={noCompanySelected}>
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
        onLoadData={async (uid) => {
          const result = await fetchApi<UserResponse>(`/system/company/${companyUid}/user/${uid}`);
          if (!result) throw new Error('사용자를 불러올 수 없습니다.');
          return result;
        }}
        onLoadDeptList={async () => {
          const result = await fetchApi<DeptListResponse>(`/system/company/${companyUid}/dept?sortBy=sort&sortOrder=asc`);
          return result?.items ?? [];
        }}
        onLoadMediaList={async () => {
          const result = await fetchApi<MediaListResponse>(`/system/company/${companyUid}/media?sortBy=mediaId&sortOrder=asc`);
          return result?.items ?? [];
        }}
        onCheckLoginId={async (loginId: string) => {
          const result = await fetchApi<CheckLoginIdResponse>(
            `/system/company/${companyUid}/user/check-loginId?loginId=${encodeURIComponent(loginId)}`,
          );
          return result?.available ?? false;
        }}
        onSubmit={async (data: UserFormData | UserEditFormData, isEdit: boolean, userUid?: string) => {
          try {
            if (isEdit && userUid) {
              const editData = data as UserEditFormData;
              const payload: Record<string, unknown> = {};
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

              await fetchApi<UserResponse>(`/system/company/${companyUid}/user/${userUid}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
            } else {
              const createData = data as UserFormData;
              await fetchApi<UserResponse>(`/system/company/${companyUid}/user`, {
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
          } catch (err) {
            if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
              throw new Error(Object.values(err.fieldErrors).flat().join(', ') || '입력값을 확인해주세요.');
            }
            throw new Error(getErrorMessage(err, `사용자 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
          }
        }}
        onDelete={async (userUid: string) => {
          await fetchApi(`/system/company/${companyUid}/user/${userUid}`, { method: 'DELETE' });
        }}
      />
    </div>
  );
}
