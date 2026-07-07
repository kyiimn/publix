import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Table, useTableSortable, useTablePagination, paginateData, proportional } from '@astryxdesign/core/Table';
import type { TableColumn, TableSortState } from '@astryxdesign/core/Table';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { Banner } from '@astryxdesign/core/Banner';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/Layout';
import { fetchApi, ApiError } from '../../lib/api';
import type { UserResponse, UserListResponse } from '@paper-gen/dto';
import { UserCreateDialog } from './UserCreateDialog';
import { UserEditDialog } from './UserEditDialog';
import { UserDeleteDialog } from './UserDeleteDialog';

type UserRow = UserResponse & Record<string, unknown>;

const PAGE_SIZE = 10;

interface UserTableProps {
  companyUid: string;
}

export function UserTable({ companyUid }: UserTableProps): ReactNode {
  const [users, setUsers] = useState<UserResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<UserResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserResponse | null>(null);

  const [sort, setSort] = useState<TableSortState>([]);
  const [page, setPage] = useState(1);

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchApi<UserListResponse>(`/company/${companyUid}/user`);
      setUsers(result?.items ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '사용자 목록을 불러오지 못했습니다.');
    } finally {
      setIsLoading(false);
    }
  }, [companyUid]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const sortPlugin = useTableSortable<UserRow>({ sort, onSortChange: setSort });
  const paginationPlugin = useTablePagination<UserRow>({
    page,
    onPageChange: setPage,
    totalItems: users.length,
    pageSize: PAGE_SIZE,
  });

  const sortedData = [...users].sort((a, b) => {
    for (const entry of sort) {
      const key = entry.sortKey;
      const dir = entry.direction === 'ascending' ? 1 : -1;
      let cmp = 0;
      if (key === 'loginId') cmp = a.loginId.localeCompare(b.loginId);
      else if (key === 'name') cmp = a.name.localeCompare(b.name);
      else if (key === 'email') cmp = (a.email ?? '').localeCompare(b.email ?? '');
      else if (key === 'isUse') cmp = Number(a.isUse) - Number(b.isUse);
      if (cmp !== 0) return cmp * dir;
    }
    return 0;
  });

  const pageData = paginateData(sortedData, page, PAGE_SIZE);

  const columns: TableColumn<UserRow>[] = [
    { key: 'loginId', header: '로그인 ID', sortable: true, width: proportional(2) },
    { key: 'name', header: '이름', sortable: true, width: proportional(2) },
    {
      key: 'email',
      header: '이메일',
      sortable: true,
      width: proportional(2),
      renderCell: (item) => item.email ?? '-',
    },
    {
      key: 'isUse',
      header: '사용',
      sortable: true,
      width: proportional(1),
      renderCell: (item) => (
        <Switch label={`${item.name} 사용 여부`} isLabelHidden value={item.isUse} isDisabled />
      ),
    },
    {
      key: 'actions',
      header: '관리',
      width: proportional(1),
      renderCell: (item) => (
        <HStack gap={1}>
          <Button label="수정" variant="secondary" size="sm" clickAction={() => setEditTarget(item)} />
          <Button label="삭제" variant="destructive" size="sm" clickAction={() => setDeleteTarget(item)} />
        </HStack>
      ),
    },
  ];

  if (isLoading) {
    return (
      <div>
        <Skeleton height={40} radius={2} />
        <Skeleton height={32} radius={1} index={0} />
        <Skeleton height={32} radius={1} index={1} />
        <Skeleton height={32} radius={1} index={2} />
        <Skeleton height={32} radius={1} index={3} />
      </div>
    );
  }

  if (error) {
    return (
      <Banner
        status="error"
        title="오류"
        description={error}
        endContent={
          <Button label="다시 시도" variant="secondary" size="sm" clickAction={loadUsers} />
        }
      />
    );
  }

  return (
    <>
      <HStack gap={2} style={{ marginBottom: 16 }}>
        <Button label="사용자 추가" variant="primary" clickAction={() => setCreateOpen(true)} />
      </HStack>

      {users.length === 0 ? (
        <EmptyState title="사용자가 없습니다" description="새 사용자를 추가하려면 위 버튼을 클릭하세요." />
      ) : (
        <Table<UserRow>
          data={pageData}
          columns={columns}
          plugins={{ sort: sortPlugin, pagination: paginationPlugin }}
          density="balanced"
          dividers="rows"
          hasHover
          idKey="uid"
        />
      )}

      <UserCreateDialog
        companyUid={companyUid}
        isOpen={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={loadUsers}
      />

      {editTarget && (
        <UserEditDialog
          user={editTarget}
          companyUid={companyUid}
          isOpen={editTarget !== null}
          onOpenChange={(open) => { if (!open) setEditTarget(null); }}
          onUpdated={loadUsers}
        />
      )}

      {deleteTarget && (
        <UserDeleteDialog
          user={deleteTarget}
          companyUid={companyUid}
          isOpen={deleteTarget !== null}
          onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
          onDeleted={loadUsers}
        />
      )}
    </>
  );
}