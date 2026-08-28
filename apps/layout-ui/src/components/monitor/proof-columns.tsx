import type { ColumnDef } from '@tanstack/react-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import type { ProofPrintControlRow } from '@paper-gen/dto';
import { PROOF_PRINT_STATUS_LABELS, PROOF_PRINT_STATUS_STYLES } from '@paper-gen/dto';
import { cn } from '@/lib/utils';

const PAGE_TYPE_LABELS: Record<string, string> = {
  PAGE_LAYOUT: '지면',
  PAGE_LAYOUT_AD: '광고',
};

/**
 * Format an ISO 8601 date string as "MM/DD HH:mm:ss".
 * @param iso - ISO 8601 date string
 * @returns Formatted string
 */
const formatDateTime = (iso: string): string => {
  const d = new Date(iso);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}:${ss}`;
};

/**
 * Format a YYYYMMDD pubDate as "YYYY-MM-DD".
 * @param pubDate - YYYYMMDD string
 * @returns Formatted string
 */
const formatPubDate = (pubDate: string): string => {
  if (pubDate.length !== 8) return pubDate;
  return `${pubDate.slice(0, 4)}-${pubDate.slice(4, 6)}-${pubDate.slice(6, 8)}`;
};

export const proofColumns: ColumnDef<ProofPrintControlRow, unknown>[] = [
  {
    accessorKey: 'pubDate',
    header: ({ column }) => <DataTableColumnHeader column={column} title="게재일" />,
    enableSorting: false,
    cell: ({ row }) => formatPubDate(row.original.pubDate),
    meta: { className: 'w-28' },
  },
  {
    accessorKey: 'page',
    header: ({ column }) => <DataTableColumnHeader column={column} title="면" />,
    enableSorting: false,
    meta: { className: 'w-14 text-center' },
  },
  {
    accessorKey: 'sectionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="섹션" />,
    enableSorting: false,
    cell: ({ row }) => `${row.original.sectionName}${row.original.sectionPage}`,
  },
  {
    accessorKey: 'editionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="판" />,
    enableSorting: false,
  },
  {
    accessorKey: 'pageName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="면명" />,
    enableSorting: false,
    cell: ({ row }) => row.original.pageName ?? '-',
  },
  {
    accessorKey: 'pageType',
    header: ({ column }) => <DataTableColumnHeader column={column} title="구분" />,
    enableSorting: false,
    cell: ({ row }) => PAGE_TYPE_LABELS[row.original.pageType] ?? row.original.pageType,
    meta: { className: 'w-16 text-center' },
  },
  {
    accessorKey: 'printerName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="교정프린터" />,
    enableSorting: false,
  },
  {
    accessorKey: 'printedUserName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출력지시자" />,
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="요청시간" />,
    enableSorting: false,
    cell: ({ row }) => formatDateTime(row.original.createdAt),
    meta: { className: 'w-32' },
  },
  {
    accessorKey: 'status',
    header: ({ column }) => <DataTableColumnHeader column={column} title="상태" />,
    enableSorting: false,
    cell: ({ row }) => {
      const { status } = row.original;
      return (
        <span
          className={cn(
            'rounded px-1.5 py-0.5 text-xs font-medium',
            PROOF_PRINT_STATUS_STYLES[status] ?? PROOF_PRINT_STATUS_STYLES.INIT,
          )}
        >
          {PROOF_PRINT_STATUS_LABELS[status] ?? status}
        </span>
      );
    },
    meta: { className: 'w-20 text-center' },
  },
];