import type { BookSummaryResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

export type BookColumnLookups = {
  editionLabel: (editionUid: string) => string | undefined;
};

/**
 * Builds column definitions for the book data table.
 *
 * @param lookups - Lookup helper for edition names.
 * @returns Column definitions for books.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns({
 *   editionLabel: (uid) => editions.find((e) => e.uid === uid)?.name,
 * });
 * ```
 */
export const createColumns = (lookups: BookColumnLookups): ColumnDef<BookSummaryResponse>[] => [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="북 이름" />,
    enableSorting: false,
  },
  {
    id: 'editionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="발행 단위" />,
    cell: ({ row }) => lookups.editionLabel(row.original.editionUid) ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'documentCount',
    header: ({ column }) => <DataTableColumnHeader column={column} title="문서 수" />,
    enableSorting: false,
  },
  {
    accessorKey: 'description',
    header: ({ column }) => <DataTableColumnHeader column={column} title="설명" />,
    cell: ({ row }) => row.original.description || EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'updatedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정일" />,
    cell: ({ row }) => formatDate(row.original.updatedAt),
    enableSorting: false,
  },
];
