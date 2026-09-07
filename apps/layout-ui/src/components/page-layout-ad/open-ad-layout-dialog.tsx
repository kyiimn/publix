import * as React from 'react';
import { type ColumnDef } from '@tanstack/react-table';
import { AdLayoutResponse, PAGE_STATUS_LABELS, PAGE_STATUS_STYLES } from '@paper-gen/dto';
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
import { DataTable } from '@/components/data-table/data-table';
import { DatePicker } from '@/components/ui/date-picker';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import { useSelectDefault } from '@/hooks/use-select-default';
import { useAuth } from '@/stores/auth-store';

type EditionOption = {
  uid: string;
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
  onUnlockPage?: (uid: string) => void;
  editingUid?: string;
  editions: EditionOption[];
  /**
   * 게재일(YYYYMMDD). 다이얼로그 검색조건 맨 앞에 표시되는 DatePicker 값.
   */
  pubDate: string;
  /**
   * 게재일 변경 핸들러. 부모(ad-editor route)에서 URL search param 을 갱신한다.
   */
  onPubDateChange: (value: string) => void;
  /**
   * 광고 지면 목록 조회 중 발생한 오류 메시지. 다이얼로그 내부에 배너로 표시된다.
   */
  error?: string | null;
  defaultEditionUid?: string;
};

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

const NO_REGION_LABEL = '광고지역 미설정';
const NO_REGION_STYLE = 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200';

const getDisplayStatus = (item: AdLayoutResponse): string => {
  if (!item.uid) return 'NO_REGION';
  return item.status;
};

const renderStatus = (displayStatus: string): React.ReactElement => {
  if (displayStatus === 'NO_REGION') {
    return (
      <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', NO_REGION_STYLE)}>
        {NO_REGION_LABEL}
      </span>
    );
  }
  const status = displayStatus as keyof typeof PAGE_STATUS_STYLES;
  return (
    <span
      className={cn(
        'rounded px-1.5 py-0.5 text-xs font-medium',
        PAGE_STATUS_STYLES[status] ?? PAGE_STATUS_STYLES.INIT,
      )}
    >
      {PAGE_STATUS_LABELS[status] ?? status}
    </span>
  );
};

const columns: ColumnDef<AdLayoutResponse>[] = [
  {
    accessorKey: 'page',
    header: '면',
    meta: { className: 'w-12' },
    cell: ({ getValue, row }) => (
      <span className={cn('font-mono text-xs', !row.original.uid && 'text-muted-foreground')}>
        {getValue<number>()}
      </span>
    ),
  },
  {
    accessorKey: 'sectionName',
    header: '섹션',
    meta: { className: 'w-12' },
    cell: ({ getValue, row }) => (
      <span className={cn(!row.original.uid && 'text-muted-foreground')}>
        {getValue<string>()}{row.original.sectionPage}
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
    accessorKey: 'pageName',
    header: '면명',
    cell: ({ getValue, row }) => (
      <span className={cn(!row.original.uid && 'text-muted-foreground')}>
        {getValue<string>()}
      </span>
    ),
  },
  {
    accessorKey: 'colorType',
    header: '색상',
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
    id: 'lockInfo',
    header: '잠금',
    meta: { className: 'w-24' },
    cell: ({ row }) => {
      const { isLock, lockUserName } = row.original;
      if (!isLock || !row.original.uid) return '-';
      return (
        <span className="flex items-center gap-1 text-xs">
          <Lock className="h-3 w-3 text-amber-500" />
          {lockUserName ?? '잠김'}
        </span>
      );
    },
  },
  {
    id: 'status',
    header: '상태',
    meta: { className: 'w-28' },
    cell: ({ row }) => renderStatus(getDisplayStatus(row.original)),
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
 * 표시되며, 더블클릭으로 편집할 수 없고 컨텍스트 메뉴의 '광고지역 설정'으로만
 * 진입할 수 있다.
 * 광고지역이 설정된 항목은 더블클릭으로 편집하거나, 우클릭 컨텍스트 메뉴에서
 * '광고지면 편집', '광고지역 설정', 또는 '잠금 해제'를 선택할 수 있다.
 */
function OpenAdLayoutDialog({
  open,
  onOpenChange,
  items,
  loading,
  onSelectPage,
  onSetAdRegion,
  onUnlockPage,
  editingUid,
  editions,
  pubDate,
  onPubDateChange,
  error,
  defaultEditionUid: defaultEditionUidProp,
}: OpenAdLayoutDialogProps): React.ReactElement {
  const { user } = useAuth();
  const defaultEditionUid = defaultEditionUidProp || (editions.length > 0 ? editions[0]!.uid : '');
  const [editionUid, setEditionUid] = React.useState<string>(defaultEditionUid);
  const [contextItem, setContextItem] = React.useState<AdLayoutResponse | null>(null);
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
    (row: AdLayoutResponse): boolean =>
      row.isLock && (row.lockUserUid === user?.uid || user?.isAdmin === true) && row.uid !== editingUid && !!onUnlockPage,
    [user?.uid, user?.isAdmin, editingUid, onUnlockPage],
  );

  const handleRowDoubleClick = (row: AdLayoutResponse): void => {
    if (!row.uid) {
      onSetAdRegion(row);
      return;
    }
    if (row.uid === editingUid) return;
    onSelectPage(row.uid);
  };

  const handleRowContextMenu = React.useCallback(
    (row: AdLayoutResponse): void => {
      setContextItem(row);
    },
    [],
  );

  const handleContextMenuEditPage = React.useCallback((): void => {
    if (!contextItem?.uid) return;
    if (contextItem.uid === editingUid) return;
    onSelectPage(contextItem.uid);
  }, [contextItem, onSelectPage, editingUid]);

  const handleContextMenuSetAdRegion = React.useCallback((): void => {
    if (!contextItem) return;
    onSetAdRegion(contextItem);
  }, [contextItem, onSetAdRegion]);

  const handleContextMenuUnlock = React.useCallback((): void => {
    if (contextItem && onUnlockPage) {
      onUnlockPage(contextItem.uid);
    }
  }, [contextItem, onUnlockPage]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>광고 지면 열기</DialogTitle>
          <DialogDescription>
            판을 선택한 후 편집할 광고 지면을 선택하세요.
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
              {contextItem?.uid ? (
                <>
                  {contextItem.uid === editingUid ? (
                    <ContextMenuItem disabled>
                      <Edit3 className="mr-2 h-4 w-4" />
                      편집 중인 지면
                    </ContextMenuItem>
                  ) : (
                    <ContextMenuItem onClick={handleContextMenuEditPage}>
                      광고지면 편집
                    </ContextMenuItem>
                  )}
                  <ContextMenuSeparator />
                  <ContextMenuItem onClick={handleContextMenuSetAdRegion}>
                    광고지역 설정
                  </ContextMenuItem>
                  {canUnlock(contextItem) && (
                    <>
                      <ContextMenuSeparator />
                      <ContextMenuItem onClick={handleContextMenuUnlock}>
                        <LockOpen className="mr-2 h-4 w-4" />
                        잠금 해제
                      </ContextMenuItem>
                    </>
                  )}
                </>
              ) : (
                <ContextMenuItem
                  onClick={handleContextMenuSetAdRegion}
                  disabled={!contextItem}
                >
                  광고지역 설정
                </ContextMenuItem>
              )}
            </ContextMenuContent>
          </ContextMenu>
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