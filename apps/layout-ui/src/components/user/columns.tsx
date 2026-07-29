import { type ColumnDef } from '@tanstack/react-table';
import type { UserResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

/**
 * Column definitions for the user data table.
 * @param deptNameLookup - Function that maps deptUid to department name.
 */
export function createColumns(
  deptNameLookup: (deptUid: string) => string | undefined,
): ColumnDef<UserResponse>[] {
  return [
    {
      accessorKey: 'loginId',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="로그인 ID" />
      ),
    },
    {
      accessorKey: 'name',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="이름" />
      ),
    },
    {
      accessorKey: 'deptUid',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="부서" />
      ),
      cell: ({ row }) => deptNameLookup(row.getValue('deptUid')) ?? '—',
      enableSorting: false,
    },
    {
      accessorKey: 'mediaName',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="매체" />
      ),
      cell: ({ row }) => row.original.mediaName ?? '—',
      enableSorting: false,
    },
    {
      accessorKey: 'email',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="이메일" />
      ),
      cell: ({ row }) => row.getValue<string | null>('email') ?? '—',
    },
    {
      accessorKey: 'isPlanner',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="계획자" />
      ),
      cell: ({ row }) => row.original.isPlanner ? '○' : '—',
      enableSorting: false,
    },
    {
      accessorKey: 'isEditor',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="편집자" />
      ),
      cell: ({ row }) => row.original.isEditor ? '○' : '—',
      enableSorting: false,
    },
    {
      accessorKey: 'isAdmin',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="관리자" />
      ),
      cell: ({ row }) => row.original.isAdmin ? '○' : '—',
      enableSorting: false,
    },
    {
      accessorKey: 'isAd',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="광고편집" />
      ),
      cell: ({ row }) => row.original.isAd ? '○' : '—',
      enableSorting: false,
    },
    {
      accessorKey: 'isPrintControl',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="공정관리" />
      ),
      cell: ({ row }) => row.original.isPrintControl ? '○' : '—',
      enableSorting: false,
    },
    {
      accessorKey: 'isUse',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="사용 여부" />
      ),
      cell: ({ row }) => (row.original.isUse ? '활성' : '비활성'),
    },
  ];
}