import { type ColumnDef } from '@tanstack/react-table';
import type { PageTemplateResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<PageTemplateResponse>[] = [
  {
    accessorKey: 'title',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="이름" />
    ),
  },
  {
    accessorKey: 'pageHeaderName',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="면머리" />
    ),
    cell: ({ row }) => row.original.pageHeaderName ?? '-',
  },
  {
    accessorKey: 'pageHeaderPageStructName',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="지면구조" />
    ),
    cell: ({ row }) => row.original.pageHeaderPageStructName ?? '-',
  },
];
