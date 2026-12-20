import type { FontResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

/**
 * Formats a byte count as a compact human-readable size.
 *
 * @param bytes - File size in bytes.
 * @returns Formatted byte size string.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatFileSize(1536); // '1.5 KB'
 * ```
 */
export const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export type FontColumnLookups = {
  titleLabel: (titleUid: string | null) => string;
};

/**
 * Builds column definitions for the font data table.
 *
 * @param lookups - Lookup helper for the owning title name.
 * @returns Column definitions for fonts.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns({ titleLabel: (uid) => uid === null ? '공용' : '주간지' });
 * ```
 */
export const createColumns = (lookups: FontColumnLookups): ColumnDef<FontResponse>[] => [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="글꼴명" />,
  },
  {
    id: 'titleName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="소속 출판물" />,
    cell: ({ row }) => lookups.titleLabel(row.original.titleUid),
    enableSorting: false,
  },
  {
    accessorKey: 'fileName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="파일명" />,
    cell: ({ row }) => row.original.fileName || EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'extension',
    header: ({ column }) => <DataTableColumnHeader column={column} title="확장자" />,
    cell: ({ row }) => row.original.extension.toUpperCase(),
    enableSorting: false,
  },
  {
    accessorKey: 'fileSize',
    header: ({ column }) => <DataTableColumnHeader column={column} title="크기" />,
    cell: ({ row }) => formatFileSize(row.original.fileSize),
    enableSorting: false,
  },
  {
    accessorKey: 'sort',
    header: ({ column }) => <DataTableColumnHeader column={column} title="정렬" />,
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => <DataTableColumnHeader column={column} title="사용 여부" />,
    cell: ({ row }) => (row.original.isUse ? '활성' : '비활성'),
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
];
