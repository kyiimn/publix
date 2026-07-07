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
import type { MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { MediaCreateDialog } from './MediaCreateDialog';
import { MediaEditDialog } from './MediaEditDialog';
import { MediaDeleteDialog } from './MediaDeleteDialog';
import {
  PencilIcon,
  TrashIcon,
  EllipsisHorizontalIcon,
} from '@heroicons/react/24/outline';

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

  const sortedData = useMemo(() => {
    const data = [...media].sort((a, b) => {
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
    return paginateData(data, page, PAGE_SIZE);
  }, [media, sort, page]);

  const columns: TableColumn<MediaRow>[] = useMemo(
    () => [
      {
        key: 'mediaId',
        header: '미디어 ID',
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
        key: 'pressNum',
        header: '인쇄 횟수',
        sortable: true,
        width: pixel(100),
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
            <Heading level={1}>미디어 관리</Heading>
          </StackItem>
          <Button
            label="미디어 추가"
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
                onClick={loadMedia}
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
            {media.length === 0 ? (
              <EmptyState
                title="미디어가 없습니다"
                description="새 미디어를 추가하려면 위 버튼을 클릭하세요."
              />
            ) : (
              <Table<MediaRow>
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
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          onUpdated={loadMedia}
        />
      )}

      {deleteTarget && (
        <MediaDeleteDialog
          media={deleteTarget}
          companyUid={companyUid}
          isOpen={deleteTarget !== null}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          onDeleted={loadMedia}
        />
      )}
    </>
  );
}
