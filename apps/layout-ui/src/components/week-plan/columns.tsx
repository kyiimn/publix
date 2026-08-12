import { type ColumnDef } from '@tanstack/react-table';
import type { WeekPlanResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

const DAY_LABELS: readonly string[] = ['일', '월', '화', '수', '목', '금', '토'];

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
};

export const columns: ColumnDef<WeekPlanResponse>[] = [
  {
    accessorKey: 'day',
    enableSorting: false,
    meta: { className: 'w-16' },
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
    meta: { className: 'w-20' },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="면" />
    ),
  },
  {
    accessorKey: 'sectionName',
    enableSorting: false,
    meta: { className: 'w-20' },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="섹션" />
    ),
    cell: ({ getValue, row }) => (
      <span className="font-mono text-xs">
        {`${getValue<string>()}${row.original.sectionPage}`}
      </span>
    ),
  },
  {
    accessorKey: 'regionName',
    enableSorting: false,
    meta: { className: 'w-20' },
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
    meta: { className: 'w-20' },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="색상" />
    ),
    cell: ({ row }) => COLOR_TYPE_LABELS[row.getValue<string>('colorType')] ?? row.getValue<string>('colorType'),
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
    id: 'template',
    enableSorting: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="템플릿" />
    ),
    cell: ({ row }) => {
      const headerName = row.original.pageHeaderName;
      const templateName = row.original.pageTemplateName;
      if (headerName) return `[면머리] ${headerName}`;
      if (templateName) return `[템플릿] ${templateName}`;
      return '-';
    },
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