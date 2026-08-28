import { type ColumnDef } from '@tanstack/react-table';
import type { PrinterInfoResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<PrinterInfoResponse>[] = [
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
      <DataTableColumnHeader column={column} title="프린터명" />
    ),
  },
  {
    accessorKey: 'driverName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="드라이버" />
    ),
    cell: ({ row }) => row.original.driverName ?? row.original.printerDriverUid,
  },
  {
    accessorKey: 'type',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="구분" />
    ),
  },
  {
    accessorKey: 'ip',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="IP" />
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
      <DataTableColumnHeader column={column} title="사용여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
];