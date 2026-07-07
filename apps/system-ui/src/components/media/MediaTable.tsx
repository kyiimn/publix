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
import type { MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { MediaCreateDialog } from './MediaCreateDialog';
import { MediaEditDialog } from './MediaEditDialog';
import { MediaDeleteDialog } from './MediaDeleteDialog';

type MediaRow = MediaResponse & Record<string, unknown>;

const PAGE_SIZE = 10;

function formatServerJobTime(iso: string | null): string {
  if (iso === null) return '—';
  const d = new Date(iso);
  return d.toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface MediaTableProps {
  companyUid: string;
}

export function MediaTable({ companyUid }: MediaTableProps): ReactNode {
  const [media, setMedia] = useState<MediaResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<MediaResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MediaResponse | null>(null);

  const [sort, setSort] = useState<TableSortState>([]);
  const [page, setPage] = useState(1);

  const loadMedia = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchApi<MediaListResponse>(`/company/${companyUid}/media`);
      setMedia(result?.items ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '미디어 목록을 불러오지 못했습니다.');
    } finally {
      setIsLoading(false);
    }
  }, [companyUid]);

  useEffect(() => {
    void loadMedia();
  }, [loadMedia]);

  const sortPlugin = useTableSortable<MediaRow>({ sort, onSortChange: setSort });
  const paginationPlugin = useTablePagination<MediaRow>({
    page,
    onPageChange: setPage,
    totalItems: media.length,
    pageSize: PAGE_SIZE,
  });

  const sortedData = [...media].sort((a, b) => {
    for (const entry of sort) {
      const key = entry.sortKey;
      const dir = entry.direction === 'ascending' ? 1 : -1;
      let cmp = 0;
      if (key === 'mediaId') cmp = a.mediaId - b.mediaId;
      else if (key === 'name') cmp = a.name.localeCompare(b.name);
      else if (key === 'pressNum') cmp = a.pressNum - b.pressNum;
      else if (key === 'serverJobTime') {
        const aT = a.serverJobTime ?? '';
        const bT = b.serverJobTime ?? '';
        cmp = aT.localeCompare(bT);
      } else if (key === 'isUse') cmp = Number(a.isUse) - Number(b.isUse);
      if (cmp !== 0) return cmp * dir;
    }
    return 0;
  });

  const pageData = paginateData(sortedData, page, PAGE_SIZE);

  const columns: TableColumn<MediaRow>[] = [
    {
      key: 'mediaId',
      header: '미디어 ID',
      sortable: true,
      width: proportional(1),
    },
    {
      key: 'name',
      header: '이름',
      sortable: true,
      width: proportional(2),
    },
    {
      key: 'pressNum',
      header: '인쇄 횟수',
      sortable: true,
      width: proportional(1),
    },
    {
      key: 'serverJobTime',
      header: '작업 시간',
      sortable: true,
      width: proportional(2),
      renderCell: (item) => formatServerJobTime(item.serverJobTime),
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
          <Button label="다시 시도" variant="secondary" size="sm" clickAction={loadMedia} />
        }
      />
    );
  }

  return (
    <>
      <HStack gap={2} style={{ marginBottom: 16 }}>
        <Button label="미디어 추가" variant="primary" clickAction={() => setCreateOpen(true)} />
      </HStack>

      {media.length === 0 ? (
        <EmptyState title="미디어가 없습니다" description="새 미디어를 추가하려면 위 버튼을 클릭하세요." />
      ) : (
        <Table<MediaRow>
          data={pageData}
          columns={columns}
          plugins={{ sort: sortPlugin, pagination: paginationPlugin }}
          density="balanced"
          dividers="rows"
          hasHover
          idKey="uid"
        />
      )}

      <MediaCreateDialog
        companyUid={companyUid}
        isOpen={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={loadMedia}
      />

      {editTarget && (
        <MediaEditDialog
          media={editTarget}
          companyUid={companyUid}
          isOpen={editTarget !== null}
          onOpenChange={(open) => { if (!open) setEditTarget(null); }}
          onUpdated={loadMedia}
        />
      )}

      {deleteTarget && (
        <MediaDeleteDialog
          media={deleteTarget}
          companyUid={companyUid}
          isOpen={deleteTarget !== null}
          onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
          onDeleted={loadMedia}
        />
      )}
    </>
  );
}