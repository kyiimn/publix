import * as React from 'react';
import type { ColumnDef, OnChangeFn, SortingState } from '@tanstack/react-table';
import { createLogger, fetchApi, buildQueryString, ApiError, getErrorMessage } from '@publix/core';
import type {
  PagePatternListResponse,
  PagePatternResponse,
  PagePatternType,
} from '@publix/cts-dto';
import {
  Alert,
  AlertDescription,
  DataTable,
  DataTableColumnHeader,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  ToggleGroup,
  ToggleGroupItem,
  SplitPaneBar,
} from '@publix/ui';
import { BOX_POSITION_LABELS as POSITION_LABELS } from '@publix/layout-editor';
import { PatternPreview } from '@publix/layout-editor';
import { ElementPatternDialog } from '@publix/layout-editor';
import { StylePatternDialog } from '@publix/layout-editor';
import type { FrameData, TextStyle, ParagraphStyle } from 'layout-element/react';
import { EditorContextMenu, type ContextMenuItemDescriptor } from '@publix/layout-editor';
import { useEditManagerContext } from '@publix/layout-editor';
import { addElementPatternToPlaceGun, addStylePatternToPlaceGun } from './place-gun-helpers';
import type { PanelSlotProps } from '@publix/layout-editor';
import { usePageInfo } from './page-info-context';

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

export function PagePatternPane({ pageData }: PanelSlotProps): React.ReactElement {
  const pageInfo = usePageInfo();
  const mediaUid = pageInfo?.mediaUid ?? '';
  const editManager = useEditManagerContext();
  const [typeFilter, setTypeFilter] = React.useState<PagePatternType>('ELEMENT');
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'createdAt', desc: true }]);
  const [data, setData] = React.useState<PagePatternListResponse>({ items: [], total: 0 });
  const [listError, setListError] = React.useState<string | null>(null);
  const [selectedPattern, setSelectedPattern] = React.useState<PagePatternResponse | null>(null);
  const [previewPageData, setPreviewPageData] = React.useState<Record<string, unknown> | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [listRatio, setListRatio] = React.useState<number>(DEFAULT_LIST_RATIO);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [editDialogOpen, setEditDialogOpen] = React.useState(false);
  const [contextMenuOpen, setContextMenuOpen] = React.useState(false);
  const [contextMenuAnchor, setContextMenuAnchor] = React.useState<DOMRect | null>(null);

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
        type: typeFilter,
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
    setPreviewPageData(null);
    setPreviewLoading(true);
    void (async (): Promise<void> => {
      try {
        const detail = await fetchApi<PagePatternResponse>(`/editor/page-pattern/${pattern.uid}`);
        if (detail) {
          setPreviewPageData(detail.pageData ?? null);
        }
      } catch (err) {
        logger.warn('Failed to load pattern detail', { uid: pattern.uid, err });
      } finally {
        setPreviewLoading(false);
      }
    })();
  }, []);

  const handleRowContextMenu = React.useCallback(
    (pattern: PagePatternResponse, event: React.MouseEvent): void => {
      setSelectedPattern(pattern);
      setContextMenuAnchor(new DOMRect(event.clientX, event.clientY, 0, 0));
      setContextMenuOpen(true);
    },
    [],
  );

  const handleRowDoubleClick = React.useCallback(
    (pattern: PagePatternResponse): void => {
      if (!editManager) return;
      void (async (): Promise<void> => {
        try {
          const detail = await fetchApi<PagePatternResponse>(`/editor/page-pattern/${pattern.uid}`);
          if (!detail) return;
          if (detail.type === 'ELEMENT') {
            addElementPatternToPlaceGun(editManager, detail);
          } else {
            addStylePatternToPlaceGun(editManager, detail);
          }
        } catch (err) {
          logger.warn('Failed to load pattern for Place Gun', { uid: pattern.uid, err });
        }
      })();
    },
    [editManager],
  );

  const handleContextMenuDelete = React.useCallback((pattern: PagePatternResponse): void => {
    setSelectedPattern(pattern);
    setDeleteAlertOpen(true);
  }, []);

  const handleContextMenuEdit = React.useCallback((pattern: PagePatternResponse): void => {
    setSelectedPattern(pattern);
    setPreviewPageData(null);
    setEditDialogOpen(true);
    void (async (): Promise<void> => {
      try {
        const detail = await fetchApi<PagePatternResponse>(`/editor/page-pattern/${pattern.uid}`);
        if (detail) {
          setPreviewPageData(detail.pageData ?? null);
        }
      } catch (err) {
        logger.warn('Failed to load pattern detail for edit', { uid: pattern.uid, err });
      }
    })();
  }, []);

  const handleSubmitEdit = React.useCallback(async (title: string, description: string): Promise<void> => {
    if (!selectedPattern) return;
    await fetchApi(`/editor/page-pattern/${selectedPattern.uid}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title,
        ...(description ? { description } : { description: null }),
      }),
    });
    setEditDialogOpen(false);
    void refreshData();
  }, [selectedPattern, refreshData]);

  const handleCloseEditDialog = React.useCallback((): void => {
    setEditDialogOpen(false);
  }, []);

  const handleConfirmDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedPattern) return;
    try {
      await fetchApi(`/editor/page-pattern/${selectedPattern.uid}`, { method: 'DELETE' });
      setDeleteAlertOpen(false);
      setSelectedPattern(null);
      setPreviewPageData(null);
      void refreshData();
    } catch (err) {
      logger.error('Failed to delete pattern', { uid: selectedPattern.uid, err });
    }
  }, [selectedPattern, refreshData]);

  const contextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>((): ContextMenuItemDescriptor[] => {
    if (!selectedPattern) {
      return [{ type: 'item', label: 'Place Gun에 추가', onSelect: (): void => { /* no-op */ }, disabled: true }];
    }
    const handleAddToPlaceGun = (): void => {
      if (!editManager) return;
      void (async (): Promise<void> => {
        try {
          const detail = await fetchApi<PagePatternResponse>(`/editor/page-pattern/${selectedPattern.uid}`);
          if (!detail) return;
          if (detail.type === 'ELEMENT') {
            addElementPatternToPlaceGun(editManager, detail);
          } else {
            addStylePatternToPlaceGun(editManager, detail);
          }
        } catch (err) {
          logger.warn('Failed to load pattern for Place Gun', { uid: selectedPattern.uid, err });
        }
      })();
    };
    return [
      { type: 'item', label: 'Place Gun에 추가', onSelect: handleAddToPlaceGun },
      { type: 'separator' },
      { type: 'item', label: '편집', onSelect: (): void => { handleContextMenuEdit(selectedPattern); } },
      { type: 'separator' },
      { type: 'item', label: '삭제', onSelect: (): void => { handleContextMenuDelete(selectedPattern); }, destructive: true },
    ];
  }, [selectedPattern, editManager, handleContextMenuDelete, handleContextMenuEdit]);

  const handleSortingChange: OnChangeFn<SortingState> = React.useCallback((updater) => {
    setSorting(updater);
  }, []);

  const containerRef = React.useRef<HTMLDivElement>(null);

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

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <ToggleGroup
          variant="outline"
          spacing={0}
          value={[typeFilter]}
          onValueChange={(vals) => {
            if (vals.length === 0) return;
            setTypeFilter(vals[0] as PagePatternType);
          }}
        >
          <ToggleGroupItem value="ELEMENT">요소</ToggleGroupItem>
          <ToggleGroupItem value="TEXTSTYLE">스타일</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {listError && (
        <Alert variant="destructive">
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      )}
      <div ref={containerRef} className="flex flex-1 min-h-0 flex-col">
        <div style={{ height: `${listRatio * 100}%` }} className="min-h-0 flex flex-col">
          <>
            <div
              className="flex flex-col flex-1 overflow-hidden"
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenuAnchor(new DOMRect(e.clientX, e.clientY, 0, 0));
                setContextMenuOpen(true);
              }}
            >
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
                onRowContextMenu={handleRowContextMenu}
                onRowDoubleClick={handleRowDoubleClick}
              />
            </div>
            <EditorContextMenu
              open={contextMenuOpen}
              anchorRect={contextMenuAnchor}
              items={contextMenuItems}
              onClose={() => setContextMenuOpen(false)}
            />
          </>
        </div>
        <SplitPaneBar orientation="vertical" onResize={handleResize} />
        <div style={{ height: `${(1 - listRatio) * 100}%` }} className="min-h-0 overflow-auto border bg-muted/30 p-3 text-sm">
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
              <div className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden bg-muted/20">
                {previewLoading && (
                  <div className="absolute right-2 top-2 z-10 rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">
                    불러오는 중...
                  </div>
                )}
                {selectedPattern.type === 'ELEMENT' && previewPageData ? (
                  <PatternPreview
                    frameData={previewPageData as unknown as FrameData}
                    pageData={(previewPageData as unknown as FrameData).position === 'static' ? pageData : undefined}
                    className="w-full h-full"
                    initialZoomMode="custom"
                  />
                ) : selectedPattern.type === 'TEXTSTYLE' && previewPageData ? (
                  <PatternPreview
                    textStyle={(previewPageData as { textStyle?: Partial<TextStyle> }).textStyle}
                    paragraphStyle={(previewPageData as { paragraphStyle?: Partial<ParagraphStyle> }).paragraphStyle}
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
      <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>패턴 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              '{selectedPattern?.title}' 패턴을 삭제하시겠습니까?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleConfirmDelete}>
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {selectedPattern?.type === 'ELEMENT' && (
        <ElementPatternDialog
          open={editDialogOpen}
          onOpenChange={setEditDialogOpen}
          onSubmit={handleSubmitEdit}
          onCancel={handleCloseEditDialog}
          frameData={previewPageData as unknown as FrameData ?? null}
          position={selectedPattern.position ?? null}
          pageData={pageData ?? null}
          initialTitle={selectedPattern.title}
          initialDescription={selectedPattern.description ?? ''}
          mode="edit"
          uid={selectedPattern.uid}
        />
      )}
      {selectedPattern?.type === 'TEXTSTYLE' && (
        <StylePatternDialog
          open={editDialogOpen}
          onOpenChange={setEditDialogOpen}
          onSubmit={handleSubmitEdit}
          onCancel={handleCloseEditDialog}
          textStyle={(previewPageData as { textStyle?: Partial<TextStyle> })?.textStyle ?? {}}
          paragraphStyle={(previewPageData as { paragraphStyle?: Partial<ParagraphStyle> })?.paragraphStyle ?? {}}
          initialTitle={selectedPattern.title}
          initialDescription={selectedPattern.description ?? ''}
          mode="edit"
          uid={selectedPattern.uid}
        />
      )}
    </div>
  );
}
