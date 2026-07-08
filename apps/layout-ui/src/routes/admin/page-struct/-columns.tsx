import { type ColumnDef } from '@tanstack/react-table';
import type { PageStructResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<PageStructResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="규격명" />
    ),
  },
  {
    accessorKey: 'mediaName',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체" />
    ),
  },
  {
    id: 'dimensions',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="너비×높이" />
    ),
    cell: ({ row }) => `${row.original.width}×${row.original.height}`,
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