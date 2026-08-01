import * as React from 'react';
import type { ColumnDef, OnChangeFn, SortingState } from '@tanstack/react-table';
import { createLogger } from '@paper-gen/core';
import type {
  PagePatternListResponse,
  PagePatternResponse,
  PagePatternType,
} from '@paper-gen/dto';
import { DataTable } from '@/components/data-table/data-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { fetchApi, buildQueryString, ApiError, getErrorMessage } from '@/lib/api';
import { BOX_POSITION_LABELS as POSITION_LABELS } from '@/components/editor/box-position';
import { PatternPreview } from '@/components/editor/pattern-preview';
import type { BoxData, DocumentData, TextStyle, ParagraphStyle } from 'layout-element/react';
import { cn } from '@/lib/utils';

const logger = createLogger('PagePatternPane');

const PATTERN_TYPE_LABELS: Record<PagePatternType, string> = {
  ELEMENT: '요소',
  TEXTSTYLE: '스타일',
};

const formatDate = (iso: string): string => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const pagePatternColumns: ColumnDef<PagePatternResponse>[] = [
  {
    accessorKey: 'title',
    header: ({ column }) => <DataTableColumnHeader column={column} title="제목" />,
    meta: { className: 'w-full' },
  },
  {
    accessorKey: 'type',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="구분" />,
    meta: { className: 'w-16' },
    cell: ({ row }) => PATTERN_TYPE_LABELS[row.original.type] ?? row.original.type,
  },
  {
    accessorKey: 'position',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="위치모드" />,
    meta: { className: 'w-20' },
    cell: ({ row }) => {
      if (row.original.type !== 'ELEMENT') return '';
      const pos = row.original.position;
      return pos ? (POSITION_LABELS[pos] ?? pos) : '';
    },
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    meta: { className: 'w-28' },
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
];

const SORTABLE_FIELDS: readonly string[] = ['title', 'createdAt', 'updatedAt'] as const;

const isSortableField = (value: string): boolean => SORTABLE_FIELDS.includes(value);

const LIST_LIMIT = 100;

const DEFAULT_LIST_RATIO = 0.5;

type PagePatternPaneProps = {
  mediaUid: string;
  /** 현재 지면 데이터. ELEMENT 패턴 미리보기에 사용된다. */
  documentData?: DocumentData;
};

export function PagePatternPane({ mediaUid, documentData }: PagePatternPaneProps): React.ReactElement {
  const [typeFilter, setTypeFilter] = React.useState<PagePatternType | ''>('');
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'createdAt', desc: true }]);
  const [data, setData] = React.useState<PagePatternListResponse>({ items: [], total: 0 });
  const [listError, setListError] = React.useState<string | null>(null);
  const [selectedPattern, setSelectedPattern] = React.useState<PagePatternResponse | null>(null);
  const [previewDocumentData, setPreviewDocumentData] = React.useState<Record<string, unknown> | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [listRatio, setListRatio] = React.useState<number>(DEFAULT_LIST_RATIO);

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setData({ items: [], total: 0 });
      return;
    }
    try {
      setListError(null);
      const rawSortBy = sorting[0]?.id;
      const sortBy = rawSortBy && isSortableField(rawSortBy) ? rawSortBy : 'createdAt';
      const sortOrder = sorting[0]?.desc ? 'desc' : 'asc';
      const qs = buildQueryString({
        mediaUid,
        ...(typeFilter ? { type: typeFilter } : {}),
        page: 1,
        limit: LIST_LIMIT,
        sortBy,
        sortOrder,
      });
      const result = await fetchApi<PagePatternListResponse>(`/editor/page-pattern${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `패턴 목록을 불러올 수 없습니다. (${getErrorMessage(err)})`
          : '패턴 목록을 불러올 수 없습니다.';
      setListError(message);
      logger.error('Failed to load page patterns', { err });
    }
  }, [mediaUid, typeFilter, sorting]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const handleRowClick = React.useCallback((pattern: PagePatternResponse): void => {
    setSelectedPattern(pattern);
    setPreviewDocumentData(null);
    setPreviewLoading(true);
    void (async (): Promise<void> => {
      try {
        const detail = await fetchApi<PagePatternResponse>(`/editor/page-pattern/${pattern.uid}`);
        if (detail) {
          setPreviewDocumentData(detail.documentData ?? null);
        }
      } catch (err) {
        logger.warn('Failed to load pattern detail', { uid: pattern.uid, err });
      } finally {
        setPreviewLoading(false);
      }
    })();
  }, []);

  const handleSortingChange: OnChangeFn<SortingState> = React.useCallback((updater) => {
    setSorting(updater);
  }, []);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = React.useState(false);

  const handleResize = React.useCallback(
    (clientY: number): void => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const ratio = (clientY - rect.top) / rect.height;
      setListRatio(Math.max(0.1, Math.min(0.9, ratio)));
    },
    [],
  );

  const handleResizeStart = React.useCallback((): void => {
    setResizing(true);
  }, []);

  const handleResizeEnd = React.useCallback((): void => {
    setResizing(false);
  }, []);

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Select
          value={typeFilter}
          onValueChange={(v) => setTypeFilter((v ?? '') as PagePatternType | '')}
        >
          <SelectTrigger className="w-28">
            <SelectValue placeholder="구분">
              {typeFilter ? PATTERN_TYPE_LABELS[typeFilter] : '전체'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">전체</SelectItem>
            <SelectItem value="ELEMENT">요소</SelectItem>
            <SelectItem value="TEXTSTYLE">스타일</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {listError && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {listError}
        </div>
      )}
      <div ref={containerRef} className="flex flex-1 min-h-0 flex-col">
        <div style={{ height: `${listRatio * 100}%` }} className="min-h-0 flex flex-col">
          <DataTable
            columns={pagePatternColumns}
            data={data.items}
            serverSide
            total={data.total}
            pageCount={1}
            sorting={sorting}
            onSortingChange={handleSortingChange}
            pageIndex={0}
            pageSize={LIST_LIMIT}
            hidePagination
            onRowClick={handleRowClick}
          />
        </div>
        <VerticalResizer
          onResizeStart={handleResizeStart}
          onResize={handleResize}
          onResizeEnd={handleResizeEnd}
          active={resizing}
        />
        <div style={{ height: `${(1 - listRatio) * 100}%` }} className="min-h-0 overflow-auto rounded-md border bg-muted/30 p-3 text-sm">
          {selectedPattern ? (
            <div className="flex h-full flex-col gap-2">
              <div className="text-base font-semibold">{selectedPattern.title}</div>
              <div className="text-xs text-muted-foreground">
                {PATTERN_TYPE_LABELS[selectedPattern.type]}
                {selectedPattern.type === 'ELEMENT' && selectedPattern.position
                  ? ` · ${POSITION_LABELS[selectedPattern.position] ?? selectedPattern.position}`
                  : ''}
              </div>
              <div className="text-xs text-muted-foreground">
                등록일: {formatDate(selectedPattern.createdAt)}
              </div>
              {selectedPattern.description && (
                <div className="text-xs text-muted-foreground">{selectedPattern.description}</div>
              )}
              <div className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden rounded-md bg-muted/20">
                {previewLoading && (
                  <div className="absolute right-2 top-2 z-10 rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">
                    불러오는 중...
                  </div>
                )}
                {selectedPattern.type === 'ELEMENT' && previewDocumentData ? (
                  <PatternPreview
                    boxData={previewDocumentData as unknown as BoxData}
                    documentData={(previewDocumentData as unknown as BoxData).position === 'static' ? documentData : undefined}
                    className="w-full h-full"
                    initialZoomMode="custom"
                  />
                ) : selectedPattern.type === 'TEXTSTYLE' && previewDocumentData ? (
                  <PatternPreview
                    textStyle={(previewDocumentData as { textStyle?: Partial<TextStyle> }).textStyle}
                    paragraphStyle={(previewDocumentData as { paragraphStyle?: Partial<ParagraphStyle> }).paragraphStyle}
                    className="w-full h-full"
                    initialZoomMode="width"
                  />
                ) : (
                  <PatternPreview className="w-full h-full" />
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              패턴을 선택하면 미리보기가 표시됩니다.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type VerticalResizerProps = {
  onResizeStart: () => void;
  onResize: (clientY: number) => void;
  onResizeEnd: () => void;
  active: boolean;
};

function VerticalResizer({
  onResizeStart,
  onResize,
  onResizeEnd,
  active,
}: VerticalResizerProps): React.ReactElement {
  const [dragging, setDragging] = React.useState(false);

  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      setDragging(true);
      onResizeStart();
      (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
    },
    [onResizeStart],
  );

  const handlePointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      if (!dragging) return;
      onResize(e.clientY);
    },
    [dragging, onResize],
  );

  const handlePointerUp = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      setDragging(false);
      onResizeEnd();
      (e.target as HTMLDivElement).releasePointerCapture(e.pointerId);
    },
    [onResizeEnd],
  );

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={cn('shrink-0 cursor-row-resize py-1.5')}
    >
      <div
        className={cn(
          'bg-border transition-colors',
          dragging || active ? 'bg-primary' : 'hover:bg-primary/60',
        )}
        style={{ height: '4px' }}
      />
    </div>
  );
}