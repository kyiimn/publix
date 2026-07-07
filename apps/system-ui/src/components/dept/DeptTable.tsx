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
import type { DeptResponse, DeptListResponse } from '@paper-gen/dto';
import { DeptCreateDialog } from './DeptCreateDialog';
import { DeptEditDialog } from './DeptEditDialog';
import { DeptDeleteDialog } from './DeptDeleteDialog';
import {
  PencilIcon,
  TrashIcon,
  EllipsisHorizontalIcon,
} from '@heroicons/react/24/outline';

type DeptRow = DeptResponse & Record<string, unknown>;

const PAGE_SIZE = 10;

interface DeptTableProps {
  companyUid: string;
}

export function DeptTable({ companyUid }: DeptTableProps): ReactNode {
  const [depts, setDepts] = useState<DeptResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<DeptResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeptResponse | null>(null);

  const [sort, setSort] = useState<TableSortState>([]);
  const [page, setPage] = useState(1);

  const loadDepts = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchApi<DeptListResponse>(`/company/${companyUid}/dept`);
      setDepts(result?.items ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '부서 목록을 불러오지 못했습니다.');
    } finally {
      setIsLoading(false);
    }
  }, [companyUid]);

  useEffect(() => {
    void loadDepts();
  }, [loadDepts]);

  const sortPlugin = useTableSortable<DeptRow>({ sort, onSortChange: setSort });
  const paginationPlugin = useTablePagination<DeptRow>({
    page,
    onPageChange: setPage,
    totalItems: depts.length,
    pageSize: PAGE_SIZE,
  });

  const sortedData = useMemo(() => {
    const data = [...depts].sort((a, b) => {
      for (const entry of sort) {
        const key = entry.sortKey;
        const dir = entry.direction === 'ascending' ? 1 : -1;
        let cmp = 0;
        if (key === 'deptId') cmp = a.deptId - b.deptId;
        else if (key === 'name') cmp = a.name.localeCompare(b.name);
        else if (key === 'sort') cmp = a.sort - b.sort;
        else if (key === 'isUse') cmp = Number(a.isUse) - Number(b.isUse);
        if (cmp !== 0) return cmp * dir;
      }
      return 0;
    });
    return paginateData(data, page, PAGE_SIZE);
  }, [depts, sort, page]);

  const columns: TableColumn<DeptRow>[] = useMemo(
    () => [
      {
        key: 'deptId',
        header: '부서 ID',
        sortable: true,
        width: pixel(100),
      },
      {
        key: 'name',
        header: '이름',
        sortable: true,
        width: proportional(2),
      },
      {
        key: 'sort',
        header: '정렬',
        sortable: true,
        width: pixel(80),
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
            <Heading level={1}>부서 관리</Heading>
          </StackItem>
          <Button
            label="부서 추가"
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
                onClick={loadDepts}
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
            {depts.length === 0 ? (
              <EmptyState
                title="부서가 없습니다"
                description="새 부서를 추가하려면 위 버튼을 클릭하세요."
              />
            ) : (
              <Table<DeptRow>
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
      <DeptCreateDialog
        companyUid={companyUid}
        isOpen={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={loadDepts}
      />

      {editTarget && (
        <DeptEditDialog
          dept={editTarget}
          companyUid={companyUid}
          isOpen={editTarget !== null}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          onUpdated={loadDepts}
        />
      )}

      {deleteTarget && (
        <DeptDeleteDialog
          dept={deleteTarget}
          companyUid={companyUid}
          isOpen={deleteTarget !== null}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          onDeleted={loadDepts}
        />
      )}
    </>
  );
}
