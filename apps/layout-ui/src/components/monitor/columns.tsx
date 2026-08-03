import type { ColumnDef } from '@tanstack/react-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { PrintControlRow, PRINT_STATUS_LABELS, PRINT_STATUS_STYLES, PAGE_STATUS_LABELS, PAGE_STATUS_STYLES } from '@paper-gen/dto';
import { cn } from '@/lib/utils';

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

/**
 * Format an ISO 8601 date string as "MM/DD HH:mm:ss".
 * @param iso - ISO 8601 date string or null
 * @returns Formatted string, or '-' if null
 */
const formatDateTime = (iso: string | null): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}:${ss}`;
};

export const columns: ColumnDef<PrintControlRow, unknown>[] = [
  {
    accessorKey: 'page',
    header: ({ column }) => <DataTableColumnHeader column={column} title="면" />,
    enableSorting: false,
    meta: { className: 'w-12 text-center' },
  },
  {
    accessorKey: 'colorType',
    header: ({ column }) => <DataTableColumnHeader column={column} title="색상" />,
    enableSorting: false,
    meta: { className: 'w-16 text-center' },
    cell: ({ row }) => COLOR_TYPE_LABELS[row.original.colorType] ?? row.original.colorType,
  },
  {
    accessorKey: 'sectionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="섹션" />,
    enableSorting: false,
    cell: ({ row }) => `${row.original.sectionName}${row.original.sectionPage}`,
  },
  {
    accessorKey: 'regionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="지역" />,
    enableSorting: false,
  },
  {
    accessorKey: 'adInfoName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="광고규격" />,
    enableSorting: false,
    cell: ({ row }) => row.original.adInfoName ?? '-',
  },
  {
    accessorKey: 'adRegionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="광고지역" />,
    enableSorting: false,
    cell: ({ row }) => row.original.adRegionName ?? '-',
  },
  {
    accessorKey: 'pageName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="면명" />,
    enableSorting: false,
    cell: ({ row }) => row.original.pageName ?? '-',
  },
  {
    accessorKey: 'workerUserName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="담당자" />,
    enableSorting: false,
    cell: ({ row }) => row.original.workerUserName ?? '-',
  },
  {
    accessorKey: 'pageStatus',
    header: ({ column }) => <DataTableColumnHeader column={column} title="지면상태" />,
    enableSorting: false,
    cell: ({ row }) => {
      const status = row.original.pageStatus;
      if (!status) return '-';
      return (
        <span
          className={cn(
            'rounded px-1.5 py-0.5 text-xs font-medium',
            PAGE_STATUS_STYLES[status] ?? PAGE_STATUS_STYLES.INIT,
          )}
        >
          {PAGE_STATUS_LABELS[status] ?? status}
        </span>
      );
    },
    meta: { className: 'w-20 text-center' },
  },
  {
    accessorKey: 'pagePressedCount',
    header: ({ column }) => <DataTableColumnHeader column={column} title="지면" />,
    enableSorting: false,
    cell: ({ row }) => {
      const count = row.original.pagePressedCount;
      return count === null || count === 0 ? '-' : String(count);
    },
    meta: { className: 'w-12 text-center' },
  },
  {
    accessorKey: 'pagePressedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="강판시간" />,
    enableSorting: false,
    cell: ({ row }) => formatDateTime(row.original.pagePressedAt),
    meta: { className: 'w-32' },
  },
  {
    accessorKey: 'adPressedCount',
    header: ({ column }) => <DataTableColumnHeader column={column} title="광고" />,
    enableSorting: false,
    cell: ({ row }) => {
      const count = row.original.adPressedCount;
      return count === null || count === 0 ? '-' : String(count);
    },
    meta: { className: 'w-12 text-center' },
  },
  {
    accessorKey: 'adPressedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="광고시간" />,
    enableSorting: false,
    cell: ({ row }) => formatDateTime(row.original.adPressedAt),
    meta: { className: 'w-32' },
  },
  {
    accessorKey: 'pdfAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="PDF시간" />,
    enableSorting: false,
    cell: ({ row }) => formatDateTime(row.original.pdfAt),
    meta: { className: 'w-32' },
  },
  {
    accessorKey: 'psAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="PS시간" />,
    enableSorting: false,
    cell: ({ row }) => formatDateTime(row.original.psAt),
    meta: { className: 'w-32' },
  },
  {
    accessorKey: 'printStatus',
    header: ({ column }) => <DataTableColumnHeader column={column} title="전송상태" />,
    enableSorting: false,
    cell: ({ row }) => {
      const { printStatus, printable } = row.original;
      if (!printable || !printStatus) return '-';
      return (
        <span
          className={cn(
            'rounded px-1.5 py-0.5 text-xs font-medium',
            PRINT_STATUS_STYLES[printStatus] ?? PRINT_STATUS_STYLES.INIT,
          )}
        >
          {PRINT_STATUS_LABELS[printStatus] ?? printStatus}
        </span>
      );
    },
    meta: { className: 'w-20 text-center' },
  },
];