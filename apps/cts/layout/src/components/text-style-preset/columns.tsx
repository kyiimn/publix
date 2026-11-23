import { type ColumnDef } from '@tanstack/react-table';
import type { TextStylePresetResponse } from '@publix/cts-dto';
import { DataTableColumnHeader } from '@publix/ui';

export const columns: ColumnDef<TextStylePresetResponse>[] = [
  {
    accessorKey: 'mediaName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체" />
    ),
  },
  {
    accessorKey: 'styleType',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="구분" />
    ),
    cell: ({ row }) => (row.getValue('styleType') === 'CHARACTER' ? '문자' : '문단'),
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