import { type ColumnDef } from '@tanstack/react-table';
import type { DeptResponse } from '@publix/cts-dto';
import { DataTableColumnHeader } from '@publix/ui';

export const columns: ColumnDef<DeptResponse>[] = [
  {
    accessorKey: 'deptId',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="부서 ID" />
    ),
  },
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="부서명" />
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