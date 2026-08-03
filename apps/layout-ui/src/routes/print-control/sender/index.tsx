import * as React from 'react';
import { createFileRoute, useNavigate, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { RefreshCw } from 'lucide-react';
import { useWorkspace } from '@/contexts/workspace-context';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';
import { fetchApi, buildQueryString, ApiError, getErrorMessage } from '@/lib/api';
import { useAutoRefresh } from '@/hooks/use-auto-refresh';
import { DataTable } from '@/components/data-table/data-table';
import { LayoutEditor } from '@/components/editor/layout-editor';
import type { DocumentData } from 'layout-element/react';
import type { EditionListResponse } from '@paper-gen/dto';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PanelResizer } from '@/components/sender/panel-resizer';
import { OutputSelectDialog } from '@/components/sender/output-select-dialog';
import type { PrintControlRow, PrintControlListResponse } from '@paper-gen/dto';
import { columns } from '@/components/sender/columns';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

const printControlSenderSearchSchema = z.object({
  pubDate: z.string().length(8).catch(today()),
});

export const Route = createFileRoute('/print-control/sender/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPrintControl } = context.auth.user ?? {};
    if (isAdmin !== true && isPrintControl !== true) {
      throw redirect({ to: '/print-control' });
    }
  },
  validateSearch: printControlSenderSearchSchema,
  component: PrintControlSenderPage,
});

function PrintControlSenderPage(): React.ReactElement {
  useSaveRouteSearch();
  const { mediaUid } = useWorkspace();
  const { pubDate } = Route.useSearch();
  const navigate = useNavigate();

  const handlePubDateChange = React.useCallback(
    (value: string): void => {
      void navigate({ to: '/print-control/sender', search: { pubDate: value } });
    },
    [navigate],
  );

  const [editions, setEditions] = React.useState<EditionListResponse['items']>([]);
  const [editionUid, setEditionUid] = React.useState<string>('');
  const [data, setData] = React.useState<PrintControlRow[]>([]);
  const [listError, setListError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const [selectedRow, setSelectedRow] = React.useState<PrintControlRow | null>(null);
  const [previewDocumentData, setPreviewDocumentData] = React.useState<DocumentData | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [outputDialogRow, setOutputDialogRow] = React.useState<PrintControlRow | null>(null);
  const [outputDialogOpen, setOutputDialogOpen] = React.useState(false);

  const [contextMenuRow, setContextMenuRow] = React.useState<PrintControlRow | null>(null);
  const [actionLoading, setActionLoading] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const previewRequestIdRef = React.useRef(0);

  const loadEditions = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) return;
    try {
      const qs = buildQueryString({ mediaUid });
      const result = await fetchApi<EditionListResponse>(`/code/edition${qs}`);
      if (result) {
        setEditions(result.items);
        if (!editionUid && result.items.length > 0) {
          setEditionUid(result.items[0]!.uid);
        }
      }
    } catch {
      setEditions([]);
    }
  }, [mediaUid, editionUid]);

  React.useEffect(() => {
    void loadEditions();
  }, [loadEditions]);

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!mediaUid || !pubDate || !editionUid) {
      setData([]);
      return;
    }
    setLoading(true);
    try {
      setListError(null);
      const qs = buildQueryString({ mediaUid, pubDate, editionUid });
      const result = await fetchApi<PrintControlListResponse>(`/print-control/sender/page-layout${qs}`);
      if (result) {
        setData(result.items);
      }
    } catch (err) {
      const message = getErrorMessage(err, '목록을 불러올 수 없습니다.');
      setListError(message);
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [mediaUid, pubDate, editionUid]);

  React.useEffect(() => {
    if (mediaUid && pubDate && editionUid) {
      void refreshData();
    }
  }, [refreshData]);

  useAutoRefresh(refreshData);

  const handleRowClick = React.useCallback((row: PrintControlRow): void => {
    setSelectedRow(row);
    if (!row.uid) return;
    const requestId = ++previewRequestIdRef.current;
    setPreviewError(null);
    setPreviewLoading(true);
    void (async () => {
      try {
        const qs = buildQueryString({
          publishUid: row.publishUid,
          planUid: row.pagePlanUid,
          editionUid: row.editionUid,
          ...(row.adRegionUid && { adRegionUid: row.adRegionUid }),
        });
        const result = await fetchApi<DocumentData>(`/print-control/sender/preview${qs}`);
        if (requestId !== previewRequestIdRef.current) return;
        if (!result) return;
        setPreviewDocumentData(result);
      } catch (err) {
        if (requestId !== previewRequestIdRef.current) return;
        if (err instanceof ApiError && err.code === 'NOT_PRINTABLE') {
          setPreviewDocumentData(null);
          setPreviewError('출력 가능한 상태가 아닙니다.');
          return;
        }
        const message = getErrorMessage(err, '미리보기를 불러올 수 없습니다.');
        setPreviewError(message);
      } finally {
        if (requestId === previewRequestIdRef.current) setPreviewLoading(false);
      }
    })();
  }, []);

  const handleRowDoubleClick = React.useCallback((row: PrintControlRow): void => {
    if (!row.printable) return;
    setOutputDialogRow(row);
    setOutputDialogOpen(true);
  }, []);

  const canShowContextMenu = React.useCallback((row: PrintControlRow): boolean => {
    const canSend = row.printable;
    const canUnpressPage = row.pageStatus === 'PRESS' && row.pageLayoutUid !== null;
    const canUnpressAd = row.adStatus === 'PRESS' && row.pageLayoutAdUid !== null;
    return canSend || canUnpressPage || canUnpressAd;
  }, []);

  const handleRowContextMenu = React.useCallback((row: PrintControlRow): void => {
    if (!canShowContextMenu(row)) return;
    setContextMenuRow(row);
  }, [canShowContextMenu]);

  const handleSend = React.useCallback((): void => {
    if (!contextMenuRow || !contextMenuRow.printable) return;
    setOutputDialogRow(contextMenuRow);
    setOutputDialogOpen(true);
  }, [contextMenuRow]);

  const handleUnpressPage = React.useCallback(async (): Promise<void> => {
    if (!contextMenuRow || !contextMenuRow.pageLayoutUid) return;
    setActionLoading(true);
    setActionError(null);
    try {
      await fetchApi('/print-control/sender/unpress-page', {
        method: 'POST',
        body: JSON.stringify({ pageLayoutUid: contextMenuRow.pageLayoutUid }),
      });
      void refreshData();
    } catch (err) {
      setActionError(getErrorMessage(err, '지면 강판해제를 할 수 없습니다.'));
    } finally {
      setActionLoading(false);
    }
  }, [contextMenuRow, refreshData]);

  const handleUnpressAd = React.useCallback(async (): Promise<void> => {
    if (!contextMenuRow || !contextMenuRow.pageLayoutAdUid) return;
    setActionLoading(true);
    setActionError(null);
    try {
      await fetchApi('/print-control/sender/unpress-ad', {
        method: 'POST',
        body: JSON.stringify({ pageLayoutAdUid: contextMenuRow.pageLayoutAdUid }),
      });
      void refreshData();
    } catch (err) {
      setActionError(getErrorMessage(err, '광고 강판해제를 할 수 없습니다.'));
    } finally {
      setActionLoading(false);
    }
  }, [contextMenuRow, refreshData]);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const leftWidthInitialized = React.useRef(false);
  const [leftWidth, setLeftWidth] = React.useState(0);
  const [containerWidth, setContainerWidth] = React.useState(0);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const width = el.clientWidth;
    setContainerWidth(width);
    if (!leftWidthInitialized.current) {
      setLeftWidth(Math.round(width * 2 / 3));
      leftWidthInitialized.current = true;
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, []);

  return (
    <div className="flex flex-col h-full gap-4">
      <h1 className="text-2xl font-bold shrink-0">전송</h1>
      <div ref={containerRef} className="flex flex-row flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-col gap-2 min-w-0 overflow-hidden pr-2" style={{ width: leftWidth }}>
          {listError && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {listError}
            </div>
          )}
          {actionError && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {actionError}
            </div>
          )}
          <ContextMenu>
            <ContextMenuTrigger className="flex flex-col flex-1 overflow-hidden">
              <DataTable
                columns={columns}
                data={data}
                hidePagination
                onRowClick={handleRowClick}
                onRowDoubleClick={handleRowDoubleClick}
                onRowContextMenu={handleRowContextMenu}
                rowClassName={(row) => row.highlight ? 'bg-purple-200 hover:bg-purple-300' : undefined}
                toolbar={() => (
                  <div className="flex items-center gap-2">
                    <DatePicker className="w-40" value={pubDate} onChange={handlePubDateChange} placeholder="게재일" />
                    <Select value={editionUid} onValueChange={(v) => { if (v !== null) setEditionUid(v); }}>
                      <SelectTrigger className="w-40">
                        <SelectValue placeholder="판 선택">
                          {editionUid
                            ? (editions.find((e) => e.uid === editionUid)?.name ?? '판 선택')
                            : '판 선택'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {editions.map((edition) => (
                          <SelectItem key={edition.uid} value={edition.uid}>
                            {edition.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="outline"
                      size="icon"
                      className="ml-auto"
                      onClick={() => { void refreshData(); }}
                      disabled={loading}
                    >
                      <RefreshCw className={loading ? 'animate-spin' : ''} />
                    </Button>
                  </div>
                )}
              />
            </ContextMenuTrigger>
            <ContextMenuContent>
              {contextMenuRow?.printable && (
                <ContextMenuItem disabled={actionLoading} onClick={handleSend}>
                  전송
                </ContextMenuItem>
              )}
              {contextMenuRow && contextMenuRow.printable && (
                (contextMenuRow.pageStatus === 'PRESS' && contextMenuRow.pageLayoutUid !== null) ||
                (contextMenuRow.adStatus === 'PRESS' && contextMenuRow.pageLayoutAdUid !== null)
              ) && (
                  <ContextMenuSeparator />
                )}
              {contextMenuRow?.pageStatus === 'PRESS' && contextMenuRow.pageLayoutUid !== null && (
                <ContextMenuItem disabled={actionLoading} onClick={() => { void handleUnpressPage(); }}>
                  지면강판해제
                </ContextMenuItem>
              )}
              {contextMenuRow?.adStatus === 'PRESS' && contextMenuRow.pageLayoutAdUid !== null && (
                <ContextMenuItem disabled={actionLoading} onClick={() => { void handleUnpressAd(); }}>
                  광고강판해제
                </ContextMenuItem>
              )}
            </ContextMenuContent>
          </ContextMenu>
        </div>

        <PanelResizer
          leftWidth={leftWidth}
          onLeftWidthChange={setLeftWidth}
          containerWidth={containerWidth}
        />

        <div className="flex flex-col flex-1 min-w-0 gap-2 pl-2">
          {selectedRow && (
            <div className="flex items-baseline gap-2 shrink-0">
              <span className="text-sm font-medium truncate">
                {selectedRow.sectionName}{selectedRow.sectionPage}면
              </span>
              <span className="text-xs text-muted-foreground truncate">
                {COLOR_TYPE_LABELS[selectedRow.colorType] ?? selectedRow.colorType} · {selectedRow.regionName}
                {selectedRow.adRegionName ? ` · ${selectedRow.adRegionName}` : ''}
              </span>
            </div>
          )}
          {previewError && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive shrink-0">
              {previewError}
            </div>
          )}
          {previewDocumentData === null && !previewLoading ? (
            <div className="flex flex-1 items-center justify-center min-w-0 rounded-lg border border-dashed bg-muted/50">
              <div className="flex flex-col items-center gap-2 text-muted-foreground">
                <span className="text-lg font-medium">지면을 선택하세요</span>
                <span className="text-sm">목록에서 항목을 클릭해 미리보세요</span>
              </div>
            </div>
          ) : (
            <div className="relative flex-1 min-w-0 rounded-lg border bg-muted/30 overflow-hidden">
              {previewDocumentData !== null && (
                <LayoutEditor
                  initialDocumentData={previewDocumentData}
                  role="viewer"
                  className="h-full"
                />
              )}
              {previewLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-sm">
                  <span className="text-muted-foreground">불러오는 중...</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <OutputSelectDialog
        open={outputDialogOpen}
        onOpenChange={setOutputDialogOpen}
        row={outputDialogRow}
        onAssigned={() => { void refreshData(); }}
      />
    </div>
  );
}