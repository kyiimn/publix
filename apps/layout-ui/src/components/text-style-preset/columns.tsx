import { type ColumnDef } from '@tanstack/react-table';
import type { TextStylePresetResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<TextStylePresetResponse>[] = [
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
      <DataTableColumnHeader column={column} title="이름" />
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
      <DataTableColumnHeader column={column} title="사용유무" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
];