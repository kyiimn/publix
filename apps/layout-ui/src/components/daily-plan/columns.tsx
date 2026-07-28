import { type ColumnDef } from '@tanstack/react-table';
import type { DailyPlanResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
};

/**
 * Format a YYYYMMDD string into YYYY-MM-DD for display.
 *
 * @param pubDate - 8-digit date string (e.g. "20260727")
 * @returns Formatted date string (e.g. "2026-07-27"), or the original string if the format is unexpected
 *
 * @example
 * formatPubDate("20260727") // "2026-07-27"
 * formatPubDate("abc")      // "abc"
 */
const formatPubDate = (pubDate: string): string => {
  if (pubDate.length !== 8 || !/^\d{8}$/.test(pubDate)) return pubDate;
  return `${pubDate.slice(0, 4)}-${pubDate.slice(4, 6)}-${pubDate.slice(6, 8)}`;
};

export const columns: ColumnDef<DailyPlanResponse>[] = [
  {
    accessorKey: 'pubDate',
    enableSorting: false,
    meta: { className: 'w-32' },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="게재일" />
    ),
    cell: ({ row }) => formatPubDate(row.getValue<string>('pubDate')),
  },
  {
    accessorKey: 'pressNum',
    enableSorting: false,
    meta: { className: 'w-20' },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="제호" />
    ),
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
    meta: { className: 'w-20' },
    enableSorting: false,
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