import { type ColumnDef } from '@tanstack/react-table';
import type { MediaResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<MediaResponse>[] = [
  {
    accessorKey: 'mediaId',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체 ID" />
    ),
  },
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체명" />
    ),
  },
  {
    accessorKey: 'pressNum',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="제호" />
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