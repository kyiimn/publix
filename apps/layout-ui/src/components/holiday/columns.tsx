import { type ColumnDef } from '@tanstack/react-table';
import type { HolidayResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<HolidayResponse>[] = [
  {
    accessorKey: 'mediaName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체" />
    ),
    cell: ({ row }) => row.original.mediaName ?? '전체',
  },
  {
    id: 'date',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="날짜" />
    ),
    cell: ({ row }) => {
      const { year, month, day } = row.original;
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    },
  },
  {
    accessorKey: 'name',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="명칭" />
    ),
  },
];