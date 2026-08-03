import * as React from 'react';
import type { PrintControlRow } from '@paper-gen/dto';
import { PAGE_STATUS_LABELS, PAGE_STATUS_STYLES, PRINT_STATUS_LABELS, PRINT_STATUS_STYLES } from '@paper-gen/dto';
import { cn } from '@/lib/utils';

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

type PageThumbnailGridProps = {
  items: PrintControlRow[];
  selectedUid: string | null;
  onSelect: (row: PrintControlRow) => void;
};

/**
 * 지면 모니터링 "지면" 탭의 썸네일 그리드 뷰.
 * 각 지면을 메타 정보 카드로 표시하며 클릭 시 오른쪽 미리보기 패널로 로드된다.
 *
 * @param items - 표시할 PrintControlRow 목록
 * @param selectedUid - 현재 선택된 행의 uid (null이면 선택 없음)
 * @param onSelect - 카드 클릭 시 호출할 콜백
 */
function PageThumbnailGrid({
  items,
  selectedUid,
  onSelect,
}: PageThumbnailGridProps): React.ReactElement {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2 overflow-y-auto p-1">
      {items.map((row) => {
        const isSelected = row.uid === selectedUid;
        const pageStatus = row.pageStatus;
        const printStatus = row.printable ? row.printStatus : null;
        return (
          <button
            key={row.uid}
            type="button"
            onClick={() => onSelect(row)}
            className={cn(
              'flex flex-col gap-1 rounded-md border p-2 text-left transition-colors hover:bg-accent',
              isSelected ? 'border-primary ring-1 ring-primary' : 'border-border',
            )}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-sm font-semibold">
                {row.sectionName}{row.sectionPage}면
              </span>
              <span className="text-xs text-muted-foreground">
                {row.page}면
              </span>
            </div>
            <div className="text-xs text-muted-foreground truncate">
              {COLOR_TYPE_LABELS[row.colorType] ?? row.colorType} · {row.regionName}
            </div>
            {row.pageName && (
              <div className="text-xs truncate">{row.pageName}</div>
            )}
            <div className="flex flex-wrap gap-1 pt-0.5">
              {pageStatus && (
                <span
                  className={cn(
                    'rounded px-1 py-0.5 text-[10px] font-medium',
                    PAGE_STATUS_STYLES[pageStatus] ?? PAGE_STATUS_STYLES.INIT,
                  )}
                >
                  {PAGE_STATUS_LABELS[pageStatus] ?? pageStatus}
                </span>
              )}
              {printStatus && (
                <span
                  className={cn(
                    'rounded px-1 py-0.5 text-[10px] font-medium',
                    PRINT_STATUS_STYLES[printStatus] ?? PRINT_STATUS_STYLES.INIT,
                  )}
                >
                  {PRINT_STATUS_LABELS[printStatus] ?? printStatus}
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

export { PageThumbnailGrid };