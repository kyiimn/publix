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
import type { CompanyResponse, CompanyListResponse } from '@paper-gen/dto';
import { CompanyCreateDialog } from './CompanyCreateDialog';
import { CompanyEditDialog } from './CompanyEditDialog';
import { CompanyDeleteDialog } from './CompanyDeleteDialog';

type CompanyRow = CompanyResponse & Record<string, unknown>;

const PAGE_SIZE = 10;

export function CompanyTable(): ReactNode {
  const [companies, setCompanies] = useState<CompanyResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<CompanyResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CompanyResponse | null>(null);

  const [sort, setSort] = useState<TableSortState>([]);
  const [page, setPage] = useState(1);

  const loadCompanies = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchApi<CompanyListResponse>('/company');
      setCompanies(result?.items ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '회사 목록을 불러오지 못했습니다.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  const sortPlugin = useTableSortable<CompanyRow>({ sort, onSortChange: setSort });
  const paginationPlugin = useTablePagination<CompanyRow>({
    page,
    onPageChange: setPage,
    totalItems: companies.length,
    pageSize: PAGE_SIZE,
  });

  const sortedData = [...companies].sort((a, b) => {
    for (const entry of sort) {
      const key = entry.sortKey;
      const dir = entry.direction === 'ascending' ? 1 : -1;
      let cmp = 0;
      if (key === 'name') cmp = a.name.localeCompare(b.name);
      else if (key === 'isUse') cmp = Number(a.isUse) - Number(b.isUse);
      else if (key === 'userLimit') cmp = a.role.userLimit - b.role.userLimit;
      else if (key === 'mediaLimit') cmp = a.role.mediaLimit - b.role.mediaLimit;
      else if (key === 'pageLimit') cmp = a.role.pageLimit - b.role.pageLimit;
      else if (key === 'createdAt') cmp = a.createdAt.localeCompare(b.createdAt);
      if (cmp !== 0) return cmp * dir;
    }
    return 0;
  });

  const pageData = paginateData(sortedData, page, PAGE_SIZE);

  // Columns defined inside component so renderCell closures can access dialog state setters
  const columns: TableColumn<CompanyRow>[] = [
    { key: 'name', header: '이름', sortable: true, width: proportional(2) },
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
      key: 'userLimit',
      header: '사용자 제한',
      sortable: true,
      width: proportional(1),
      renderCell: (item) => item.role.userLimit,
    },
    {
      key: 'mediaLimit',
      header: '미디어 제한',
      sortable: true,
      width: proportional(1),
      renderCell: (item) => item.role.mediaLimit,
    },
    {
      key: 'pageLimit',
      header: '페이지 제한',
      sortable: true,
      width: proportional(1),
      renderCell: (item) => item.role.pageLimit,
    },
    { key: 'createdAt', header: '생성일', sortable: true, width: proportional(1) },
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
        <Skeleton height={32} radius={1} index={4} />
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
          <Button label="다시 시도" variant="secondary" size="sm" clickAction={loadCompanies} />
        }
      />
    );
  }

  return (
    <>
      <HStack gap={2} style={{ marginBottom: 16 }}>
        <Button label="회사 추가" variant="primary" clickAction={() => setCreateOpen(true)} />
      </HStack>

      {companies.length === 0 ? (
        <EmptyState title="회사가 없습니다" description="새 회사를 추가하려면 위 버튼을 클릭하세요." />
      ) : (
        <Table<CompanyRow>
          data={pageData}
          columns={columns}
          plugins={{ sort: sortPlugin, pagination: paginationPlugin }}
          density="balanced"
          dividers="rows"
          hasHover
          idKey="uid"
        />
      )}

      <CompanyCreateDialog
        isOpen={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={loadCompanies}
      />

      {editTarget && (
        <CompanyEditDialog
          company={editTarget}
          isOpen={editTarget !== null}
          onOpenChange={(open) => { if (!open) setEditTarget(null); }}
          onUpdated={loadCompanies}
        />
      )}

      {deleteTarget && (
        <CompanyDeleteDialog
          company={deleteTarget}
          isOpen={deleteTarget !== null}
          onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
          onDeleted={loadCompanies}
        />
      )}
    </>
  );
}