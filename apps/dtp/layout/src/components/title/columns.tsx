import type { PublicationType, TitleResponse } from '@publix/dtp-dto';
import { Button, DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

const PUBLICATION_TYPE_LABELS: Record<PublicationType, string> = {
  BOOK: '도서',
  MAGAZINE: '잡지',
};

/**
 * Formats a publication type as its Korean display label.
 *
 * @param type - Publication type value.
 * @returns Korean label for the type.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatPublicationType('BOOK'); // '도서'
 * ```
 */
export const formatPublicationType = (type: PublicationType): string =>
  PUBLICATION_TYPE_LABELS[type];

export type TitleActionHandlers = {
  onFontPolicy: (title: TitleResponse) => void;
  onColorOverride: (title: TitleResponse) => void;
};

/**
 * Builds column definitions for the title data table.
 *
 * @param handlers - Row action callbacks for font policy and color override dialogs.
 * @returns Column definitions for titles.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns({
 *   onFontPolicy: (title) => setPolicyTitle(title),
 *   onColorOverride: (title) => setColorTitle(title),
 * });
 * ```
 */
export const createColumns = (handlers: TitleActionHandlers): ColumnDef<TitleResponse>[] => [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출판물명" />,
    enableSorting: false,
  },
  {
    accessorKey: 'publicationType',
    header: ({ column }) => <DataTableColumnHeader column={column} title="종류" />,
    cell: ({ row }) => formatPublicationType(row.original.publicationType),
    enableSorting: false,
  },
  {
    accessorKey: 'subtitle',
    header: ({ column }) => <DataTableColumnHeader column={column} title="부제" />,
    cell: ({ row }) => row.original.subtitle || EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'imprint',
    header: ({ column }) => <DataTableColumnHeader column={column} title="임프린트" />,
    cell: ({ row }) => row.original.imprint || EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'series',
    header: ({ column }) => <DataTableColumnHeader column={column} title="시리즈" />,
    cell: ({ row }) => row.original.series || EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'issn',
    header: ({ column }) => <DataTableColumnHeader column={column} title="ISSN" />,
    cell: ({ row }) => row.original.issn || EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => <DataTableColumnHeader column={column} title="사용 여부" />,
    cell: ({ row }) => (row.original.isUse ? '활성' : '비활성'),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
    enableSorting: false,
  },
  {
    id: 'actions',
    header: ({ column }) => <DataTableColumnHeader column={column} title="리소스 정책" />,
    cell: ({ row }) => (
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          onClick={(event) => {
            event.stopPropagation();
            handlers.onFontPolicy(row.original);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          폰트 정책
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={(event) => {
            event.stopPropagation();
            handlers.onColorOverride(row.original);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          색상 오버라이드
        </Button>
      </div>
    ),
    enableSorting: false,
  },
];
