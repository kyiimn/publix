import { type ColumnDef } from '@tanstack/react-table';
import type { ArticleResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

const formatDateTime = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const SORTABLE_COLUMNS = ['title', 'page', 'createdAt', 'updatedAt'] as const;
export type SortableColumn = (typeof SORTABLE_COLUMNS)[number];

export function isSortableColumn(value: string): value is SortableColumn {
  return SORTABLE_COLUMNS.includes(value as SortableColumn);
}

export const articleColumns: ColumnDef<ArticleResponse>[] = [
  {
    accessorKey: 'title',
    header: ({ column }) => <DataTableColumnHeader column={column} title="제목" />,
    meta: { className: 'w-full' },
  },
  {
    accessorKey: 'page',
    header: ({ column }) => <DataTableColumnHeader column={column} title="면" />,
    meta: { className: 'w-16' },
  },
  {
    accessorKey: 'editionName',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="판" />,
    meta: { className: 'w-20' },
  },
  {
    accessorKey: 'charCount',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="자수" />,
    meta: { className: 'w-20' },
  },
  {
    accessorKey: 'manuscriptPages',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="매수" />,
    meta: { className: 'w-20' },
  },
  {
    accessorKey: 'createdUserName',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록자" />,
    cell: ({ row }) => row.getValue('createdUserName') ?? '-',
    meta: { className: 'w-24' },
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDateTime(row.getValue('createdAt')),
    meta: { className: 'w-28' },
  },
  {
    accessorKey: 'updatedUserName',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정자" />,
    cell: ({ row }) => row.getValue('updatedUserName') ?? '-',
    meta: { className: 'w-24' },
  },
  {
    accessorKey: 'updatedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정일" />,
    cell: ({ row }) => formatDateTime(row.getValue('updatedAt')),
    meta: { className: 'w-28' },
  },
];
