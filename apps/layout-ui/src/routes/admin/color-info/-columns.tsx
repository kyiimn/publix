import { type ColumnDef } from '@tanstack/react-table';
import type { ColorInfoResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<ColorInfoResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="이름" />
    ),
  },
  {
    accessorKey: 'cyan',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="C" />
    ),
  },
  {
    accessorKey: 'magenta',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="M" />
    ),
  },
  {
    accessorKey: 'yellow',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Y" />
    ),
  },
  {
    accessorKey: 'black',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="K" />
    ),
  },
  {
    accessorKey: 'sort',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="정렬" />
    ),
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="사용여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
];