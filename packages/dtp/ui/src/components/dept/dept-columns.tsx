import type { DeptResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '../../lib/format-date';

/** Column definitions for the department data table. */
export const deptColumns: ColumnDef<DeptResponse>[] = [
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
