import * as React from 'react';
import { type ColumnDef } from '@tanstack/react-table';
import type { AdLayoutResponse } from '@paper-gen/dto';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/data-table/data-table';
import { cn } from '@/lib/utils';

type EditionOption = {
  id: number;
  name: string;
  sort: number;
};

type OpenAdLayoutDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: AdLayoutResponse[];
  loading: boolean;
  onSelectPage: (uid: string) => void;
  onSetAdRegion: (item: AdLayoutResponse) => void;
  editions: EditionOption[];
};

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

const STATUS_LABELS: Record<string, string> = {
  INIT: '대기',
  EDIT: '편집',
  PRESS: '강판',
  NO_REGION: '광고지역 미설정',
};

const STATUS_STYLES: Record<string, string> = {
  INIT: 'bg-muted text-muted-foreground',
  EDIT: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
  PRESS: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  NO_REGION: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200',
};

/**
 * Derive display status from item data.
 *
 * Items without a PageLayoutAd row (uid is empty) represent (DailyPlan, Edition)
 * pairs that have no ad regions set yet — labeled "광고지역 미설정".
 *
 * @param item - ad-layout list item
 * @returns status string for display
 */
const getDisplayStatus = (item: AdLayoutResponse): string => {
  if (!item.uid) return 'NO_REGION';
  return item.status;
};

const columns: ColumnDef<AdLayoutResponse>[] = [
  {
    accessorKey: 'editionName',
    header: '판',
    meta: { className: 'w-16' },
  },
  {
    accessorKey: 'page',
    header: '면',
    meta: { className: 'w-10' },
    cell: ({ getValue, row }) => (
      <span className={cn('font-mono text-xs', !row.original.uid && 'text-muted-foreground')}>
        {getValue<number>()}
      </span>
    ),
  },
  {
    accessorKey: 'sectionName',
    header: '섹션',
    meta: { className: 'w-20' },
    cell: ({ getValue, row }) => (
      <span className={cn(!row.original.uid && 'text-muted-foreground')}>
        {getValue<string>()}
      </span>
    ),
  },
  {
    accessorKey: 'sectionPage',
    header: '섹션면',
    meta: { className: 'w-16' },
    cell: ({ getValue, row }) => (
      <span className={cn('font-mono text-xs', !row.original.uid && 'text-muted-foreground')}>
        {getValue<number>()}
      </span>
    ),
  },
  {
    accessorKey: 'regionName',
    header: '지역',
    meta: { className: 'w-16' },
    cell: ({ getValue, row }) => (
      <span className={cn(!row.original.uid && 'text-muted-foreground')}>
        {getValue<string>()}
      </span>
    ),
  },
  {
    accessorKey: 'adInfoName',
    header: '광고규격',
    meta: { className: 'w-24' },
    cell: ({ getValue, row }) => {
      const value = getValue<string | null>();
      return (
        <span className={cn(!row.original.uid && 'text-muted-foreground')}>
          {value ?? '-'}
        </span>
      );
    },
  },
  {
    accessorKey: 'pageName',
    header: '면제목',
    cell: ({ getValue, row }) => (
      <span className={cn(!row.original.uid && 'text-muted-foreground')}>
        {getValue<string>()}
      </span>
    ),
  },
  {
    accessorKey: 'colorType',
    header: '컬러',
    meta: { className: 'w-14' },
    cell: ({ getValue, row }) => {
      const colorType = getValue<string>();
      return (
        <span className={cn(!row.original.uid && 'text-muted-foreground')}>
          {COLOR_TYPE_LABELS[colorType] ?? colorType}
        </span>
      );
    },
  },
  {
    accessorKey: 'adRegionName',
    header: '광고지역',
    meta: { className: 'w-20' },
    cell: ({ getValue, row }) => {
      const value = getValue<string | null>();
      return (
        <span className={cn(!row.original.uid && 'text-muted-foreground')}>
          {value ?? '-'}
        </span>
      );
    },
  },
  {
    id: 'status',
    header: '상태',
    meta: { className: 'w-28' },
    cell: ({ row }) => {
      const displayStatus = getDisplayStatus(row.original);
      return (
        <span
          className={cn(
            'rounded px-1.5 py-0.5 text-xs font-medium',
            STATUS_STYLES[displayStatus] ?? STATUS_STYLES.INIT,
          )}
        >
          {STATUS_LABELS[displayStatus] ?? displayStatus}
        </span>
      );
    },
  },
  {
    accessorKey: 'updatedAt',
    header: '최종수정',
    meta: { className: 'w-32' },
    cell: ({ getValue, row }) => {
      if (!row.original.uid) return '-';
      const raw = getValue<string>();
      if (!raw) return '-';
      const d = new Date(raw);
      const pad = (n: number): string => String(n).padStart(2, '0');
      return (
        <span className="font-mono text-xs">
          {d.getFullYear()}-{pad(d.getMonth() + 1)}-{pad(d.getDate())} {pad(d.getHours())}:{pad(d.getMinutes())}
        </span>
      );
    },
  },
];

/**
 * 광고 지면 열기 다이얼로그.
 *
 * 판을 선택한 후 광고 지면(AdLayout)을 선택할 수 있다.
 * 광고지역이 설정되지 않은(uid가 빈 문자열) 항목은 '광고지역 미설정' 상태로
 * 표시되며, 더블클릭으로 선택할 수 없다.
 * 광고지역이 설정된 항목만 더블클릭으로 편집할 수 있다.
 */
function OpenAdLayoutDialog({
  open,
  onOpenChange,
  items,
  loading,
  onSelectPage,
  onSetAdRegion,
  editions,
}: OpenAdLayoutDialogProps): React.ReactElement {
  const defaultEditionId = editions.length > 0 ? String(editions[0]!.id) : '';
  const [editionId, setEditionId] = React.useState<string>(defaultEditionId);

  React.useEffect(() => {
    setEditionId(defaultEditionId);
  }, [defaultEditionId]);

  const filtered = React.useMemo(() => {
    if (!editionId) return [];
    return items.filter((item) => String(item.editionId) === editionId);
  }, [items, editionId]);

  const canSelect = editionId !== '';

  /**
   * Handle row double-click.
   *
   * Rows with a valid uid (PageLayoutAd exists) navigate to the editor.
   * Rows with uid="" (광고지역 미설정) open the SetAdRegion dialog.
   *
   * @param row - the data table row
   */
  const handleRowDoubleClick = (row: AdLayoutResponse): void => {
    if (!row.uid) {
      onSetAdRegion(row);
      return;
    }
    onSelectPage(row.uid);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>광고 지면 열기</DialogTitle>
          <DialogDescription>
            판을 선택한 후 편집할 광고 지면을 선택하세요.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">판 <span className="text-destructive">*</span></span>
          <Select value={editionId} onValueChange={(value): void => setEditionId(value ?? '')}>
            <SelectTrigger className="w-48">
              <SelectValue placeholder="판을 선택하세요" />
            </SelectTrigger>
            <SelectContent>
              {editions.map((ed) => (
                <SelectItem key={ed.id} value={String(ed.id)}>
                  {ed.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
            불러오는 중...
          </div>
        ) : !canSelect ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
            판을 먼저 선택해주세요.
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={filtered}
            hidePagination
            onRowDoubleClick={handleRowDoubleClick}
          />
        )}

        <div className="flex justify-end pt-2">
          <Button variant="outline" onClick={(): void => onOpenChange(false)}>
            닫기
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { OpenAdLayoutDialog };
export type { EditionOption };