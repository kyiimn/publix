import type { UserResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '../../lib/format-date';
import { formatCompanyRole } from '../../lib/format-company-role';

const EMPTY_VALUE = '—';

/** Column definitions for the company user data table. */
export const userColumns: ColumnDef<UserResponse>[] = [
  {
    accessorKey: 'loginId',
    header: ({ column }) => <DataTableColumnHeader column={column} title="로그인 ID" />,
  },
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="이름" />,
  },
  {
    id: 'deptName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="부서" />,
    cell: ({ row }) => row.original.deptName ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'email',
    header: ({ column }) => <DataTableColumnHeader column={column} title="이메일" />,
    cell: ({ row }) => row.original.email ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'companyRole',
    header: ({ column }) => <DataTableColumnHeader column={column} title="역할" />,
    cell: ({ row }) => formatCompanyRole(row.original.companyRole),
    enableSorting: false,
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => <DataTableColumnHeader column={column} title="사용 여부" />,
    cell: ({ row }) => (row.original.isUse ? '활성' : '비활성'),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
];
