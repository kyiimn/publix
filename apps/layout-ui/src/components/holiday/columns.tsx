import { type ColumnDef } from '@tanstack/react-table';
import type { HolidayResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<HolidayResponse>[] = [
  {
    accessorKey: 'year',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="년도" />
    ),
    cell: ({ row }) => {
      const { year, month, day } = row.original;
      return `${year}.${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`;
    },
  },
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="명칭" />
    ),
  },
  {
    accessorKey: 'mediaName',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체" />
    ),
    cell: ({ row }) => row.original.mediaName ?? '전체',
  },
];