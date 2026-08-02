import * as React from 'react';
import { type ColumnDef } from '@tanstack/react-table';
import type { PageLayoutResponse } from '@paper-gen/dto';
import { Lock, LockOpen, Edit3 } from 'lucide-react';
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
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { DataTable } from '@/components/data-table/data-table';
import { DatePicker } from '@/components/ui/date-picker';
import { cn } from '@/lib/utils';
import { useSelectDefault } from '@/hooks/use-select-default';
import { useAuth } from '@/stores/auth-store';

type EditionOption = {
  uid: string;
  name: string;
  sort: number;
};

type OpenPageLayoutDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: PageLayoutResponse[];
  loading: boolean;
  onSelectPage: (uid: string, planUid: string, editionUid: string) => void;
  editions: EditionOption[];
  onCreateNewPage?: (editionUid: string) => void;
  onUnlockPage?: (uid: string) => void;
  editingUid?: string;
  /**
   * 게재일(YYYYMMDD). 다이얼로그 검색조건 맨 앞에 표시되는 DatePicker 값.
   */
  pubDate: string;
  /**
   * 게재일 변경 핸들러. 부모(editor route)에서 URL search param 을 갱신한다.
   */
  onPubDateChange: (value: string) => void;
  /**
   * 지면 목록 조회 중 발생한 오류 메시지. 다이얼로그 내부에 배너로 표시된다.
   */
  error?: string | null;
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
};

const STATUS_STYLES: Record<string, string> = {
  INIT: 'bg-muted text-muted-foreground',
  EDIT: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
  PRESS: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
};

const columns: ColumnDef<PageLayoutResponse>[] = [
  {
    accessorKey: 'page',
    header: '면',
    meta: { className: 'w-12' },
    cell: ({ getValue }) => (
      <span className="font-mono text-xs">
        {getValue<number>()}
      </span>
    ),
  },
  {
    accessorKey: 'sectionName',
    header: '섹션',
    meta: { className: 'w-12' },
    cell: ({ getValue, row }) => (
      <span className="font-mono text-xs">
        {`${getValue<string>()}${row.original.sectionPage}`}
      </span>
    ),
  },
  {
    accessorKey: 'regionName',
    header: '지역',
    meta: { className: 'w-16' },
  },
  {
    accessorKey: 'pageName',
    header: '면명',
  },
  {
    accessorKey: 'adInfoName',
    header: '광고규격',
    meta: { className: 'w-24' },
    cell: ({ getValue }) => getValue<string | null>() ?? '-',
  },
  {
    accessorKey: 'colorType',
    header: '색상',
    meta: { className: 'w-14' },
    cell: ({ getValue }) => {
      const colorType = getValue<string>();
      return COLOR_TYPE_LABELS[colorType] ?? colorType;
    },
  },
  {
    accessorKey: 'workerUserName',
    header: '작업자',
    meta: { className: 'w-20' },
    cell: ({ getValue }) => getValue<string | null>() ?? '-',
  },
  {
    id: 'lockInfo',
    header: '잠금',
    meta: { className: 'w-24' },
    cell: ({ row }) => {
      const { isLock, lockUserName } = row.original;
      if (!isLock) return '-';
      return (
        <span className="flex items-center gap-1 text-xs">
          <Lock className="h-3 w-3 text-amber-500" />
          {lockUserName ?? '잠김'}
        </span>
      );
    },
  },
  {
    accessorKey: 'status',
    header: '상태',
    meta: { className: 'w-16' },
    cell: ({ getValue }) => {
      const status = getValue<string>();
      return (
        <span
          className={cn(
            'rounded px-1.5 py-0.5 text-xs font-medium',
            STATUS_STYLES[status] ?? STATUS_STYLES.INIT,
          )}
        >
          {STATUS_LABELS[status] ?? status}
        </span>
      );
    },
  },
  {
    accessorKey: 'updatedAt',
    header: '최종수정',
    meta: { className: 'w-32' },
    cell: ({ getValue }) => {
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

function OpenPageLayoutDialog({
  open,
  onOpenChange,
  items,
  loading,
  onSelectPage,
  editions,
  onCreateNewPage,
  onUnlockPage,
  editingUid,
  pubDate,
  onPubDateChange,
  error,
}: OpenPageLayoutDialogProps): React.ReactElement {
  const { user } = useAuth();
  const defaultEditionUid = editions.length > 0 ? editions[0]!.uid : '';
  const [editionUid, setEditionUid] = React.useState<string>(defaultEditionUid);
  const [contextItem, setContextItem] = React.useState<PageLayoutResponse | null>(null);
  useSelectDefault(editionUid, setEditionUid, editions.map((ed) => ({ value: ed.uid })));

  React.useEffect(() => {
    setEditionUid(defaultEditionUid);
  }, [defaultEditionUid]);

  const filtered = React.useMemo(() => {
    if (!editionUid) return [];
    return items.filter((item) => item.editionUid === editionUid);
  }, [items, editionUid]);

  const canSelect = editionUid !== '';

  const canUnlock = React.useCallback(
    (row: PageLayoutResponse): boolean =>
      row.isLock && row.lockUserUid === user?.uid && row.uid !== editingUid && !!onUnlockPage,
    [user?.uid, editingUid, onUnlockPage],
  );

  const handleRowDoubleClick = React.useCallback(
    (row: PageLayoutResponse): void => {
      if (row.uid === editingUid) return;
      onSelectPage(row.uid, row.planUid, row.editionUid);
    },
    [onSelectPage, editingUid],
  );

  const handleRowContextMenu = React.useCallback(
    (row: PageLayoutResponse): void => {
      setContextItem(row);
    },
    [],
  );

  const handleContextMenuUnlock = React.useCallback((): void => {
    if (contextItem && onUnlockPage) {
      onUnlockPage(contextItem.uid);
    }
  }, [contextItem, onUnlockPage]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>지면 열기</DialogTitle>
          <DialogDescription>
            판을 선택한 후 편집할 지면을 선택하세요.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">게재일 <span className="text-destructive">*</span></span>
          <DatePicker className="w-40" value={pubDate} onChange={onPubDateChange} placeholder="게재일" />
          <span className="text-sm font-medium">판 <span className="text-destructive">*</span></span>
          <Select value={editionUid} onValueChange={(value): void => setEditionUid(value ?? '')}>
            <SelectTrigger className="w-48">
              <SelectValue placeholder="판을 선택하세요">
                {editionUid
                  ? (editions.find((ed) => ed.uid === editionUid)?.name ?? '판을 선택하세요')
                  : '판을 선택하세요'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {editions.map((ed) => (
                <SelectItem key={ed.uid} value={ed.uid}>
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
          <ContextMenu>
            <ContextMenuTrigger className="flex flex-col flex-1 overflow-hidden">
              <DataTable
                columns={columns}
                data={filtered}
                hidePagination
                onRowDoubleClick={handleRowDoubleClick}
                onRowContextMenu={handleRowContextMenu}
              />
            </ContextMenuTrigger>
            <ContextMenuContent>
              {contextItem && contextItem.uid === editingUid ? (
                <ContextMenuItem disabled>
                  <Edit3 className="mr-2 h-4 w-4" />
                  편집 중인 지면
                </ContextMenuItem>
              ) : contextItem && canUnlock(contextItem) ? (
                <ContextMenuItem onClick={handleContextMenuUnlock}>
                  <LockOpen className="mr-2 h-4 w-4" />
                  잠금 해제
                </ContextMenuItem>
              ) : (
                <ContextMenuItem disabled>
                  <Lock className="mr-2 h-4 w-4" />
                  {contextItem?.isLock ? '다른 사용자가 잠금 중' : '잠금 해제'}
                </ContextMenuItem>
              )}
            </ContextMenuContent>
          </ContextMenu>
        )}

        <div className="flex justify-between pt-2">
          {onCreateNewPage ? (
            <Button
              variant="outline"
              disabled={!canSelect}
              onClick={(): void => {
                const selected = editions.find((ed) => ed.uid === editionUid);
                if (selected) onCreateNewPage(selected.uid);
              }}
            >
              새 지면
            </Button>
          ) : <span />}
          <Button variant="outline" onClick={(): void => onOpenChange(false)}>
            닫기
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { OpenPageLayoutDialog };
export type { EditionOption };