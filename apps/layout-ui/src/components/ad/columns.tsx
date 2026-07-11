import { type ColumnDef } from '@tanstack/react-table';
import type { AdResponse } from '@paper-gen/dto';
import { adPositionLabels, type AdPosition } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<AdResponse>[] = [
  {
    accessorKey: 'mediaName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체" />
    ),
  },
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="광고규격명" />
    ),
  },
  {
    id: 'dimensions',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="크기" />
    ),
    cell: ({ row }) => `${row.original.width}×${row.original.height}`,
  },
  {
    accessorKey: 'position',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="위치" />
    ),
    cell: ({ row }) => adPositionLabels[row.original.position as AdPosition] ?? row.original.position,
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
      <DataTableColumnHeader column={column} title="사용 여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
];