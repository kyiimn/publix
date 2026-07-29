import * as React from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { useWorkspace } from '@/contexts/workspace-context';
import { fetchApi, buildQueryString, ApiError, getErrorMessage } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { LayoutEditor } from '@/components/editor/layout-editor';
import type { DocumentData } from 'layout-element/react';
import type { EditionListResponse } from '@paper-gen/dto';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PanelResizer } from '@/components/print-control/panel-resizer';
import { OutputSelectDialog } from '@/components/print-control/output-select-dialog';
import type { PrintControlRow, PrintControlListResponse } from '@paper-gen/dto';
import { columns } from '@/components/print-control/columns';

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

export const Route = createFileRoute('/print-control/')({
  component: PrintControlIndexPage,
});

function PrintControlIndexPage(): React.ReactElement {
  const { mediaUid, pubDate } = useWorkspace();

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
      const result = await fetchApi<PrintControlListResponse>(`/print-control/page-layout${qs}`);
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
        const result = await fetchApi<DocumentData>(`/print-control/preview${qs}`);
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
    <div ref={containerRef} className="flex flex-row h-full">
      <div className="flex flex-col gap-2 min-w-0 overflow-hidden pr-1" style={{ width: leftWidth }}>
        {listError && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {listError}
          </div>
        )}
        <DataTable
          columns={columns}
          data={data}
          hidePagination
          bodyHeight="h-[calc(100vh-11rem)]"
          onRowClick={handleRowClick}
          onRowDoubleClick={handleRowDoubleClick}
          rowClassName={(row) => row.highlight ? 'bg-purple-200 hover:bg-purple-300' : undefined}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Select value={editionUid} onValueChange={(v) => { if (v !== null) setEditionUid(v); }}>
                <SelectTrigger className="w-[160px]">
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
      </div>

      <PanelResizer
        leftWidth={leftWidth}
        onLeftWidthChange={setLeftWidth}
        containerWidth={containerWidth}
      />

      <div className="flex flex-col flex-1 min-w-0 gap-2 pl-1">
        {selectedRow && (
          <div className="flex items-baseline gap-2 shrink-0">
            <span className="text-sm font-medium truncate">
              {selectedRow.sectionName} {selectedRow.sectionPage}면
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

      <OutputSelectDialog
        open={outputDialogOpen}
        onOpenChange={setOutputDialogOpen}
        row={outputDialogRow}
        onAssigned={() => { void refreshData(); }}
      />
    </div>
  );
}