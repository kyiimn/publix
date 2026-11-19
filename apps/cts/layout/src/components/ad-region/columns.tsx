import { type ColumnDef } from '@tanstack/react-table';
import type { AdRegionResponse } from '@publix/cts-dto';
import { DataTableColumnHeader } from '@publix/ui';

export const columns: ColumnDef<AdRegionResponse>[] = [
  {
    accessorKey: 'mediaName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체" />
    ),
  },
  {
    accessorKey: 'code',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="코드" />
    ),
  },
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="광고지역명" />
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
      <DataTableColumnHeader column={column} title="사용 여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
];