import { type ColumnDef } from '@tanstack/react-table';
import type { OutputInfoResponse, OutputTarget } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

const renderTargetBadge = (target: OutputTarget | null, enabled: boolean): string => {
  if (!enabled || !target) return '—';
  return target.type;
};

export const columns: ColumnDef<OutputInfoResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="이름" />
    ),
  },
  {
    id: 'pdf',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="PDF" />
    ),
    accessorFn: (row) => renderTargetBadge(row.pdfTarget, row.enablePdf),
  },
  {
    id: 'pressPdf',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="인쇄용 PDF" />
    ),
    accessorFn: (row) => renderTargetBadge(row.pressPdfTarget, row.enablePressPdf),
  },
  {
    id: 'tiff',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="TIFF" />
    ),
    accessorFn: (row) => renderTargetBadge(row.tiffTarget, row.enableTiff),
  },
];