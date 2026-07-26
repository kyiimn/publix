import { type ColumnDef } from '@tanstack/react-table';
import type { WeekPlanResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

const DAY_LABELS: readonly string[] = ['일', '월', '화', '수', '목', '금', '토'];

export const columns: ColumnDef<WeekPlanResponse>[] = [
  {
    accessorKey: 'day',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="요일" />
    ),
    cell: ({ row }) => {
      const day = row.getValue<number>('day');
      return DAY_LABELS[day] ?? String(day);
    },
  },
  {
    accessorKey: 'page',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="면" />
    ),
  },
  {
    accessorKey: 'sectionName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="섹션" />
    ),
  },
  {
    accessorKey: 'sectionPage',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="지면 페이지" />
    ),
  },
  {
    accessorKey: 'regionName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="지역" />
    ),
  },
  {
    accessorKey: 'pageName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="면명" />
    ),
  },
  {
    accessorKey: 'colorType',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="색상" />
    ),
  },
  {
    accessorKey: 'adInfoName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="광고규격" />
    ),
    cell: ({ row }) => row.getValue<string | null>('adInfoName') ?? '-',
  },
  {
    accessorKey: 'pageHeaderName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="헤더" />
    ),
    cell: ({ row }) => row.getValue<string | null>('pageHeaderName') ?? '-',
  },
  {
    accessorKey: 'pageTemplateName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="템플릿" />
    ),
    cell: ({ row }) => row.getValue<string | null>('pageTemplateName') ?? '-',
  },
  {
    accessorKey: 'workerUserName',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="작업자" />
    ),
    cell: ({ row }) => row.getValue<string | null>('workerUserName') ?? '-',
  },
];