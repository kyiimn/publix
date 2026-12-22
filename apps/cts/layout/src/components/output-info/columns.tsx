import { type ColumnDef } from '@tanstack/react-table';
import type { OutputInfoResponse, OutputTarget } from '@publix/cts-dto';
import { DataTableColumnHeader } from '@publix/ui';

const OUTPUT_TARGET_TYPE_LABELS: Record<OutputTarget['type'], string> = {
  LOCAL: '로컬',
  FTP: 'FTP',
};

const renderTargetBadge = (target: OutputTarget | null, enabled: boolean): string => {
  if (!enabled || !target) return '—';
  return OUTPUT_TARGET_TYPE_LABELS[target.type];
};

const renderPrintMarks = (row: OutputInfoResponse): string => {
  const marks: string[] = [];
  if (row.enableCropMarks) marks.push('재단선');
  if (row.enableBleedMarks) marks.push('도련선');
  return marks.length > 0 ? marks.join(', ') : '—';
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
  {
    id: 'printMarks',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="인쇄 마크" />
    ),
    accessorFn: (row) => renderPrintMarks(row),
  },
];