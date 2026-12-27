import { type ColumnDef } from '@tanstack/react-table';
import type { OutputInfoResponse, OutputTarget } from '@publix/cts-dto';
import {
  OUTPUT_TARGET_TYPE_LABELS,
  formatPdfStandardDisplay,
} from '@publix/dto';
import { DataTableColumnHeader } from '@publix/ui';

/**
 * Formats an output target type for display when its format flag is enabled.
 *
 * @param target - Stored delivery target configuration, or `null`.
 * @param enabled - Whether the corresponding output format is enabled.
 * @returns Localized target type label, or an em dash when disabled/unset.
 * @throws This function does not throw.
 */
const formatTargetType = (target: OutputTarget | null, enabled: boolean): string => {
  if (!enabled || !target) return '—';
  return OUTPUT_TARGET_TYPE_LABELS[target.type] ?? target.type;
};

/**
 * Formats enabled print mark flags as a comma-separated Korean label.
 *
 * @param row - Output info row.
 * @returns Comma-separated print mark labels, or an em dash when none.
 * @throws This function does not throw.
 */
const renderPrintMarks = (row: OutputInfoResponse): string => {
  const marks: string[] = [];
  if (row.enableCropMarks) marks.push('재단선');
  if (row.enableBleedMarks) marks.push('도련선');
  return marks.length > 0 ? marks.join(', ') : '—';
};

/**
 * Formats the PDF standard column, including the selected PDF/X-4 or PDF/X-1a:2001 output intent and spot-colour policy.
 *
 * @param row - Output info row.
 * @returns Display label for PDF standard, intent, and spot-colour policy.
 * @throws This function does not throw.
 */
const formatPdfStandard = (row: OutputInfoResponse): string =>
  formatPdfStandardDisplay({
    pdfStandard: row.pdfStandard,
    pdfx4OutputIntent: row.pdfx4OutputIntent,
    spotColorPolicy: row.spotColorPolicy,
  });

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
    accessorFn: (row) => formatTargetType(row.pdfTarget, row.enablePdf),
    enableSorting: false,
  },
  {
    id: 'pressPdf',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="인쇄용 PDF" />
    ),
    accessorFn: (row) => formatTargetType(row.pressPdfTarget, row.enablePressPdf),
    enableSorting: false,
  },
  {
    id: 'tiff',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="TIFF" />
    ),
    accessorFn: (row) => formatTargetType(row.tiffTarget, row.enableTiff),
    enableSorting: false,
  },
  {
    id: 'pdfStandard',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="PDF 표준" />
    ),
    accessorFn: (row) => formatPdfStandard(row),
    enableSorting: false,
  },
  {
    id: 'printMarks',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="인쇄 마크" />
    ),
    accessorFn: (row) => renderPrintMarks(row),
    enableSorting: false,
  },
];
