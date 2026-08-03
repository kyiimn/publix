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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PanelResizer } from '@/components/monitor/panel-resizer';
import { PageThumbnailGrid, rowKey } from '@/components/monitor/page-thumbnail-grid';
import type { PrintControlRow, PrintControlListResponse } from '@paper-gen/dto';
import { columns } from '@/components/monitor/columns';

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

const printControlMonitorSearchSchema = z.object({
  pubDate: z.string().length(8).catch(today()),
});

export const Route = createFileRoute('/print-control/monitor/')({
  validateSearch: printControlMonitorSearchSchema,
  component: PrintControlMonitorPage,
});

function PrintControlMonitorPage(): React.ReactElement {
  useSaveRouteSearch();
  const { mediaUid } = useWorkspace();
  const { pubDate } = Route.useSearch();
  const navigate = useNavigate();

  const handlePubDateChange = React.useCallback(
    (value: string): void => {
      void navigate({ to: '/print-control/monitor', search: { pubDate: value } });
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
  const [viewMode, setViewMode] = React.useState<'list' | 'thumbnail'>('list');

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
      const result = await fetchApi<PrintControlListResponse>(`/print-control/monitor/page-layout${qs}`);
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
        const result = await fetchApi<DocumentData>(`/print-control/monitor/preview${qs}`);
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
      <h1 className="text-2xl font-bold shrink-0">지면 모니터링</h1>
      <div ref={containerRef} className="flex flex-row flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-col gap-2 min-w-0 overflow-hidden pr-2" style={{ width: leftWidth }}>
          {listError && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {listError}
            </div>
          )}
          <DataTable
            columns={columns}
            data={data}
            hidePagination
            hideTable={viewMode === 'thumbnail'}
            onRowClick={handleRowClick}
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
                <Tabs
                  value={viewMode}
                  onValueChange={(value) => { if (value === 'list' || value === 'thumbnail') setViewMode(value); }}
                  className="ml-auto"
                >
                  <TabsList>
                    <TabsTrigger value="list">목록</TabsTrigger>
                    <TabsTrigger value="thumbnail">지면</TabsTrigger>
                  </TabsList>
                </Tabs>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => { void refreshData(); }}
                  disabled={loading}
                >
                  <RefreshCw className={loading ? 'animate-spin' : ''} />
                </Button>
              </div>
            )}
          />
          {viewMode === 'thumbnail' && (
            <div className="flex-1 min-h-0">
              <PageThumbnailGrid
                items={data}
                selectedKey={selectedRow ? rowKey(selectedRow) : null}
                onSelect={handleRowClick}
              />
            </div>
          )}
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
    </div>
  );
}