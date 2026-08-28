import * as React from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { RefreshCw } from 'lucide-react';
import { useWorkspace } from '@/contexts/workspace-context';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';
import { fetchApi, buildQueryString, getErrorMessage } from '@/lib/api';
import { useAutoRefresh } from '@/hooks/use-auto-refresh';
import { DataTable } from '@/components/data-table/data-table';
import { LayoutEditor } from '@/components/editor/layout-editor';
import type { DocumentData } from 'layout-element/react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { PanelResizer } from '@/components/monitor/panel-resizer';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import type { ProofPrintControlRow, ProofPrintControlRowListResponse } from '@paper-gen/dto';
import { proofColumns } from '@/components/monitor/proof-columns';

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

const printControlProofSearchSchema = z.object({
  pubDate: z.string().length(8).catch(today()),
});

export const Route = createFileRoute('/print-control/proof/')({
  validateSearch: printControlProofSearchSchema,
  component: PrintControlProofPage,
});

function PrintControlProofPage(): React.ReactElement {
  useSaveRouteSearch();
  const { mediaUid } = useWorkspace();
  const { pubDate } = Route.useSearch();
  const navigate = useNavigate();

  const handlePubDateChange = React.useCallback(
    (value: string): void => {
      void navigate({ to: '/print-control/proof', search: { pubDate: value } });
    },
    [navigate],
  );

  const [data, setData] = React.useState<ProofPrintControlRow[]>([]);
  const [listError, setListError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const [selectedRow, setSelectedRow] = React.useState<ProofPrintControlRow | null>(null);
  const [previewDocumentData, setPreviewDocumentData] = React.useState<DocumentData | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);

  const previewRequestIdRef = React.useRef(0);

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!mediaUid || !pubDate) {
      setData([]);
      return;
    }
    setLoading(true);
    try {
      setListError(null);
      const qs = buildQueryString({ mediaUid, pubDate });
      const result = await fetchApi<ProofPrintControlRowListResponse>(`/print-control/monitor/proof-print${qs}`);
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
  }, [mediaUid, pubDate]);

  React.useEffect(() => {
    if (mediaUid && pubDate) {
      void refreshData();
    }
  }, [refreshData]);

  useAutoRefresh(refreshData);

  const handleRowClick = React.useCallback((row: ProofPrintControlRow): void => {
    setSelectedRow(row);
    const requestId = ++previewRequestIdRef.current;
    setPreviewError(null);
    setPreviewLoading(true);
    void (async () => {
      try {
        const result = await fetchApi<DocumentData>(`/storage/proof-print/${row.uid}`);
        if (requestId !== previewRequestIdRef.current) return;
        if (!result) return;
        setPreviewDocumentData(result);
      } catch (err) {
        if (requestId !== previewRequestIdRef.current) return;
        const message = getErrorMessage(err, '미리보기를 불러올 수 없습니다.');
        setPreviewError(message);
      } finally {
        if (requestId === previewRequestIdRef.current) setPreviewLoading(false);
      }
    })();
  }, []);

  const [retryRow, setRetryRow] = React.useState<ProofPrintControlRow | null>(null);
  const [retryLoading, setRetryLoading] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [contextMenuRow, setContextMenuRow] = React.useState<ProofPrintControlRow | null>(null);

  /**
   * 재시도 confirm을 연다. 오류 또는 완료 상태의 행만 재시도할 수 있다.
   *
   * @param row - 재시도할 행
   *
   * @example
   * // 더블클릭:
   * requestRetry(row);
   */
  const requestRetry = React.useCallback((row: ProofPrintControlRow): void => {
    if (row.status !== 'ERROR' && row.status !== 'SUCCESS') return;
    setRetryRow(row);
  }, []);

  const handleRetryConfirm = React.useCallback(async (): Promise<void> => {
    if (!retryRow) return;
    setRetryLoading(true);
    setActionError(null);
    try {
      await fetchApi(`/print-control/monitor/proof-print/${retryRow.uid}/retry`, { method: 'POST' });
      setRetryRow(null);
      void refreshData();
    } catch (err) {
      setActionError(getErrorMessage(err, '재시도를 요청할 수 없습니다.'));
    } finally {
      setRetryLoading(false);
    }
  }, [retryRow, refreshData]);

  const handleRowDoubleClick = React.useCallback((row: ProofPrintControlRow): void => {
    requestRetry(row);
  }, [requestRetry]);

  const handleRowContextMenu = React.useCallback((row: ProofPrintControlRow): void => {
    if (row.status !== 'ERROR' && row.status !== 'SUCCESS') return;
    setContextMenuRow(row);
  }, []);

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
      <h1 className="text-2xl font-bold shrink-0">교정출력</h1>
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
                columns={proofColumns}
                data={data}
                hidePagination
                onRowClick={handleRowClick}
                onRowDoubleClick={handleRowDoubleClick}
                onRowContextMenu={handleRowContextMenu}
                toolbar={() => (
                  <div className="flex items-center gap-2">
                    <DatePicker className="w-40" value={pubDate} onChange={handlePubDateChange} placeholder="게재일" />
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
              {contextMenuRow && (
                <ContextMenuItem disabled={retryLoading} onClick={() => requestRetry(contextMenuRow)}>
                  재시도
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
                {selectedRow.editionName} · {selectedRow.printerName} · {selectedRow.printedUserName}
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

      {retryRow && (
        <AlertDialog open onOpenChange={(open) => { if (!open) setRetryRow(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>교정출력 재시도</AlertDialogTitle>
              <AlertDialogDescription>
                {retryRow.sectionName}{retryRow.sectionPage}면 · {retryRow.printerName} 항목을 재시도하시겠습니까?
                상태가 초기화되고 다시 출력이 시도됩니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={retryLoading}>취소</AlertDialogCancel>
              <AlertDialogAction disabled={retryLoading} onClick={() => { void handleRetryConfirm(); }}>
                재시도
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}