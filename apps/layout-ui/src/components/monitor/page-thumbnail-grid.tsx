import * as React from 'react';
import type { PrintControlRow } from '@paper-gen/dto';
import { PAGE_STATUS_LABELS, PAGE_STATUS_STYLES, PRINT_STATUS_LABELS, PRINT_STATUS_STYLES } from '@paper-gen/dto';
import { LayoutPage, LayoutProvider, useLayoutContext } from 'layout-element/react';
import type { LayoutPageElement } from 'layout-element';
import type { PageData } from 'layout-element/react';
import { cn } from '@/lib/utils';
import { fetchApi, buildQueryString, getErrorMessage } from '@/lib/api';

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

const COLOR_TYPE_STYLES: Record<string, string> = {
  CMYK: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-200',
  GRAY: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200',
  RGB: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900 dark:text-fuchsia-200',
};

const THUMBNAIL_MAX_WIDTH = 140;
const THUMBNAIL_MAX_HEIGHT = 200;

type PageThumbnailProps = {
  row: PrintControlRow;
  isSelected: boolean;
  onSelect: (row: PrintControlRow) => void;
};

function PageThumbnail({ row, isSelected, onSelect }: PageThumbnailProps): React.ReactElement {
  const { ready } = useLayoutContext();
  const [pageData, setDocData] = React.useState<PageData | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const layoutPageRef = React.useRef<LayoutPageElement | null>(null);

  const reloadKey = `${row.uid}:${row.pageLayoutAdUid ?? ''}:${row.pageUpdatedAt ?? ''}:${row.adUpdatedAt ?? ''}`;

  React.useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void (async (): Promise<void> => {
      setLoading(true);
      setError(null);
      try {
        const qs = buildQueryString({
          publishUid: row.publishUid,
          planUid: row.pagePlanUid,
          editionUid: row.editionUid,
          ...(row.adRegionUid && { adRegionUid: row.adRegionUid }),
        });
        const result = await fetchApi<PageData>(`/print-control/monitor/preview${qs}`);
        if (cancelled) return;
        if (result) setDocData(result);
      } catch (err) {
        if (cancelled) return;
        setError(getErrorMessage(err, '미리보기 오류'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [reloadKey, ready, row.publishUid, row.pagePlanUid, row.editionUid, row.adRegionUid]);

  const { thumbW, thumbH, scale } = React.useMemo(() => {
    if (!pageData) return { thumbW: THUMBNAIL_MAX_WIDTH, thumbH: THUMBNAIL_MAX_HEIGHT, scale: 0 };
    const docPxW = pageData.width * 3.78;
    const docPxH = pageData.height * 3.78;
    const ratio = docPxW / docPxH;
    let w = THUMBNAIL_MAX_WIDTH;
    let h = w / ratio;
    if (h > THUMBNAIL_MAX_HEIGHT) {
      h = THUMBNAIL_MAX_HEIGHT;
      w = h * ratio;
    }
    return { thumbW: w, thumbH: h, scale: w / docPxW };
  }, [pageData]);

  React.useEffect(() => {
    const el = layoutPageRef.current;
    if (!el || scale <= 0) return;
    el.editManager.setScale(scale);
    return () => { el.editManager.resetScale(); };
  }, [scale, pageData]);

  const pageStatus = row.pageStatus;
  const printStatus = row.printable ? row.printStatus : null;

  return (
    <button
      type="button"
      onClick={() => onSelect(row)}
      className={cn(
        'flex flex-col gap-1.5 rounded-md border px-3 py-2 text-left transition-colors hover:bg-accent',
        isSelected ? 'border-primary ring-1 ring-primary' : 'border-border',
      )}
    >
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs font-semibold">
          {row.sectionName}{row.sectionPage}면
        </span>
        <span className="text-[10px] text-muted-foreground">
          {row.page}면
        </span>
      </div>
      <div
        className="relative overflow-hidden rounded-sm border bg-muted/30"
        style={{ width: thumbW, height: thumbH }}
      >
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-[10px] text-muted-foreground">불러오는 중...</span>
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center p-1">
            <span className="text-[10px] text-destructive text-center">{error}</span>
          </div>
        )}
        {pageData && !loading && (
          <div
            style={{
              width: `${pageData.width}mm`,
              height: `${pageData.height}mm`,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            <LayoutPage
              data={pageData}
              ref={(el: LayoutPageElement | null): void => { layoutPageRef.current = el; }}
            />
          </div>
        )}
      </div>
      <div className="text-[10px] text-muted-foreground truncate">
        {row.regionName}
        {row.adRegionName ? ` · ${row.adRegionName}` : ''}
      </div>
      <div className="flex flex-wrap gap-0.5">
        <span
          className={cn(
            'rounded px-1 py-0.5 text-[9px] font-medium',
            COLOR_TYPE_STYLES[row.colorType] ?? '',
          )}
        >
          {COLOR_TYPE_LABELS[row.colorType] ?? row.colorType}
        </span>
        {pageStatus && (
          <span
            className={cn(
              'rounded px-1 py-0.5 text-[9px] font-medium',
              PAGE_STATUS_STYLES[pageStatus] ?? PAGE_STATUS_STYLES.INIT,
            )}
          >
            {PAGE_STATUS_LABELS[pageStatus] ?? pageStatus}
          </span>
        )}
        {printStatus && (
          <span
            className={cn(
              'rounded px-1 py-0.5 text-[9px] font-medium',
              PRINT_STATUS_STYLES[printStatus] ?? PRINT_STATUS_STYLES.INIT,
            )}
          >
            {PRINT_STATUS_LABELS[printStatus] ?? printStatus}
          </span>
        )}
      </div>
    </button>
  );
}

type PageThumbnailGridProps = {
  items: PrintControlRow[];
  selectedKey: string | null;
  onSelect: (row: PrintControlRow) => void;
};

const rowKey = (row: PrintControlRow): string =>
  `${row.uid}:${row.pageLayoutAdUid ?? ''}`;

function PageThumbnailGrid({
  items,
  selectedKey,
  onSelect,
}: PageThumbnailGridProps): React.ReactElement {
  return (
    <LayoutProvider>
      <div className="flex flex-wrap gap-4 overflow-y-auto p-2">
        {items.map((row) => (
          <PageThumbnail
            key={rowKey(row)}
            row={row}
            isSelected={rowKey(row) === selectedKey}
            onSelect={onSelect}
          />
        ))}
      </div>
    </LayoutProvider>
  );
}

export { PageThumbnailGrid, rowKey };