import { type ColumnDef } from '@tanstack/react-table';
import type { CompanyResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<CompanyResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="업체명" />
    ),
  },
  {
    accessorKey: 'userLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="사용자 제한" />
    ),
    cell: ({ row }) => {
      const value = row.original.userLimit;
      return value === 0 ? '무제한' : String(value);
    },
  },
  {
    accessorKey: 'mediaLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체 제한" />
    ),
    cell: ({ row }) => {
      const value = row.original.mediaLimit;
      return value === 0 ? '무제한' : String(value);
    },
  },
  {
    accessorKey: 'pageLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="페이지 제한" />
    ),
    cell: ({ row }) => {
      const value = row.original.pageLimit;
      return value === 0 ? '무제한' : String(value);
    },
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="사용 여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="등록일" />
    ),
    cell: ({ row }) => {
      const date = new Date(row.getValue('createdAt'));
      return date.toLocaleDateString('ko-KR');
    },
  },
];