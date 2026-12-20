import { formatDate } from '@/lib';
import { type ColumnDef } from '@tanstack/react-table';
import type { DeptResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader } from '@publix/ui';

export const columns: ColumnDef<DeptResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="부서명" />,
  },
  {
    accessorKey: 'sort',
    header: ({ column }) => <DataTableColumnHeader column={column} title="정렬" />,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
  {
    accessorKey: 'updatedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정일" />,
    cell: ({ row }) => formatDate(row.original.updatedAt),
    enableSorting: false,
  },
];
