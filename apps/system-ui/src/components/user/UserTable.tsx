import { type ReactNode, useCallback, useEffect, useState, useMemo } from 'react';
import {
  Table,
  useTableSortable,
  useTablePagination,
  paginateData,
  proportional,
  pixel,
  resolveColumnWidths,
} from '@astryxdesign/core/Table';
import type { TableColumn, TableSortState } from '@astryxdesign/core/Table';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { Banner } from '@astryxdesign/core/Banner';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import {
  Layout,
  LayoutContent,
  LayoutHeader,
  VStack,
  HStack,
  StackItem,
} from '@astryxdesign/core/Layout';
import { Heading } from '@astryxdesign/core/Text';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon } from '@astryxdesign/core/Icon';
import { fetchApi, ApiError } from '../../lib/api';
import type { UserResponse, UserListResponse } from '@paper-gen/dto';
import { UserCreateDialog } from './UserCreateDialog';
import { UserEditDialog } from './UserEditDialog';
import { UserDeleteDialog } from './UserDeleteDialog';
import {
  PencilIcon,
  TrashIcon,
  EllipsisHorizontalIcon,
} from '@heroicons/react/24/outline';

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

  const sortedData = useMemo(() => {
    const data = [...users].sort((a, b) => {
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
    return paginateData(data, page, PAGE_SIZE);
  }, [users, sort, page]);

  const columns: TableColumn<UserRow>[] = useMemo(
    () => [
      {
        key: 'loginId',
        header: '로그인 ID',
        sortable: true,
        width: proportional(2),
      },
      {
        key: 'name',
        header: '이름',
        sortable: true,
        width: proportional(2),
      },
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
        width: pixel(80),
        renderCell: (item) => (
          <Switch
            label={`${item.name} 사용 여부`}
            isLabelHidden
            value={item.isUse}
            isDisabled
          />
        ),
      },
      {
        key: 'actions',
        header: '',
        width: pixel(56),
        renderCell: (item) => (
          <DropdownMenu
            button={{
              label: '관리',
              variant: 'ghost',
              size: 'sm',
              icon: <Icon icon={EllipsisHorizontalIcon} size="sm" />,
              isIconOnly: true,
            }}
            hasChevron={false}
            items={[
              {
                label: '수정',
                icon: PencilIcon,
                onClick: () => setEditTarget(item),
              },
              { type: 'divider' as const },
              {
                label: '삭제',
                icon: TrashIcon,
                onClick: () => setDeleteTarget(item),
              },
            ]}
          />
        ),
      },
    ],
    [],
  );

  const resolvedWidths = resolveColumnWidths(columns);

  const header = (
    <LayoutHeader hasDivider padding={4}>
      <VStack gap={4}>
        <HStack gap={3} vAlign="center">
          <StackItem size="fill">
            <Heading level={1}>사용자 관리</Heading>
          </StackItem>
          <Button
            label="사용자 추가"
            variant="primary"
            size="lg"
            onClick={() => setCreateOpen(true)}
          />
        </HStack>
      </VStack>
    </LayoutHeader>
  );

  if (isLoading) {
    return (
      <Layout height="fill" header={header}>
        <LayoutContent role="main" padding={4}>
          <VStack gap={2}>
            <Skeleton height={40} radius={2} />
            <Skeleton height={32} radius={1} index={0} />
            <Skeleton height={32} radius={1} index={1} />
            <Skeleton height={32} radius={1} index={2} />
            <Skeleton height={32} radius={1} index={3} />
            <Skeleton height={32} radius={1} index={4} />
          </VStack>
        </LayoutContent>
      </Layout>
    );
  }

  if (error) {
    return (
      <Layout height="fill" header={header}>
        <LayoutContent role="main" padding={4}>
          <Banner
            status="error"
            title="오류"
            description={error}
            endContent={
              <Button
                label="다시 시도"
                variant="secondary"
                size="sm"
                onClick={loadUsers}
              />
            }
          />
        </LayoutContent>
      </Layout>
    );
  }

  return (
    <>
      <Layout
        height="fill"
        header={header}
        content={
          <LayoutContent role="main" padding={0}>
            {users.length === 0 ? (
              <EmptyState
                title="사용자가 없습니다"
                description="새 사용자를 추가하려면 위 버튼을 클릭하세요."
              />
            ) : (
              <Table<UserRow>
                data={sortedData}
                columns={columns}
                plugins={{ sort: sortPlugin, pagination: paginationPlugin }}
                density="balanced"
                dividers="rows"
                textOverflow="truncate"
                hasHover
                idKey="uid"
              >
                <colgroup>
                  {columns.map((col) => (
                    <col
                      key={col.key}
                      style={resolvedWidths.columns.get(col.key)?.style}
                    />
                  ))}
                </colgroup>
              </Table>
            )}
          </LayoutContent>
        }
      />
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
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          onUpdated={loadUsers}
        />
      )}

      {deleteTarget && (
        <UserDeleteDialog
          user={deleteTarget}
          companyUid={companyUid}
          isOpen={deleteTarget !== null}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          onDeleted={loadUsers}
        />
      )}
    </>
  );
}
