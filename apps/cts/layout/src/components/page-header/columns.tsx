import { type ColumnDef } from '@tanstack/react-table';
import type { PageHeaderResponse } from '@publix/cts-dto';
import { DataTableColumnHeader } from '@publix/ui';

export const columns: ColumnDef<PageHeaderResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="이름" />
    ),
  },
  {
    accessorKey: 'pageStructName',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="지면구조" />
    ),
    cell: ({ row }) => row.original.pageStructName ?? '-',
  },
  {
    accessorKey: 'height',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="높이" />
    ),
  },
];