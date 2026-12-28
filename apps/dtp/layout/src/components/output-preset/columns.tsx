import type { OutputPresetResponse, OutputTarget } from '@publix/dtp-dto';
import {
  OUTPUT_TARGET_TYPE_LABELS,
  formatPdfStandardDisplay,
} from '@publix/dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@publix/dtp-ui';

const EMPTY_VALUE = '—';

/**
 * Formats an output target as a compact display string when its format flag is enabled.
 *
 * @param target - Output target, or null.
 * @param enabled - Whether the corresponding output format is enabled.
 * @returns `TYPE: filename` string, or an em dash when disabled or null.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatOutputTarget({ type: 'LOCAL', filename: 'out.pdf', ftp_port: 21 }, true); // '로컬: out.pdf'
 * ```
 */
export const formatOutputTarget = (target: OutputTarget | null, enabled: boolean): string => {
  if (!enabled || target === null) return EMPTY_VALUE;
  const typeLabel = OUTPUT_TARGET_TYPE_LABELS[target.type] ?? target.type;
  const filename = typeof target.filename === 'string' ? target.filename : '';
  return `${typeLabel}: ${filename}`;
};

/**
 * Lists the enabled output flags of a preset.
 *
 * @param preset - Output preset.
 * @returns Comma-separated enabled flag labels, or an em dash when none.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatEnabledFlags({ ...preset, enablePressPdf: true, enableCropMarks: true }); // '인쇄 PDF, 재단선'
 * ```
 */
export const formatEnabledFlags = (
  preset: Pick<
    OutputPresetResponse,
    'enablePdf' | 'enablePressPdf' | 'enableTiff' | 'enableCropMarks' | 'enableBleedMarks'
  >,
): string => {
  const flags: string[] = [];
  if (preset.enablePdf) flags.push('PDF');
  if (preset.enablePressPdf) flags.push('인쇄 PDF');
  if (preset.enableTiff) flags.push('TIFF');
  if (preset.enableCropMarks) flags.push('재단선');
  if (preset.enableBleedMarks) flags.push('도련선');
  return flags.length > 0 ? flags.join(', ') : EMPTY_VALUE;
};

/**
 * Formats the PDF standard column including output intent and spot-colour policy.
 *
 * @param preset - Output preset.
 * @returns Formatted PDF standard display text.
 * @throws This function does not throw.
 */
const formatPdfStandard = (
  preset: Pick<
    OutputPresetResponse,
    'pdfStandard' | 'pdfx4OutputIntent' | 'spotColorPolicy' | 'pdfx1aVersion'
  >,
): string => {
  const base = formatPdfStandardDisplay({
    pdfStandard: preset.pdfStandard,
    pdfx4OutputIntent: preset.pdfx4OutputIntent,
    spotColorPolicy: preset.spotColorPolicy,
  });
  if (preset.pdfStandard === 'PDFX1A' && preset.pdfx1aVersion === '2003') {
    return base.replace(/^PDF\/X-1a:2001/, 'PDF/X-1a:2003');
  }
  return base;
};

/** Column definitions for the output preset data table. */
export const columns: ColumnDef<OutputPresetResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="프리셋명" />,
  },
  {
    id: 'pdfStandard',
    header: ({ column }) => <DataTableColumnHeader column={column} title="PDF 표준" />,
    cell: ({ row }) => formatPdfStandard(row.original),
    enableSorting: false,
  },
  {
    id: 'flags',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출력 옵션" />,
    cell: ({ row }) => formatEnabledFlags(row.original),
    enableSorting: false,
  },
  {
    id: 'pdfTarget',
    header: ({ column }) => <DataTableColumnHeader column={column} title="PDF 대상" />,
    cell: ({ row }) => formatOutputTarget(row.original.pdfTarget, row.original.enablePdf),
    enableSorting: false,
  },
  {
    id: 'pressPdfTarget',
    header: ({ column }) => <DataTableColumnHeader column={column} title="인쇄 PDF 대상" />,
    cell: ({ row }) => formatOutputTarget(row.original.pressPdfTarget, row.original.enablePressPdf),
    enableSorting: false,
  },
  {
    id: 'tiffTarget',
    header: ({ column }) => <DataTableColumnHeader column={column} title="TIFF 대상" />,
    cell: ({ row }) => formatOutputTarget(row.original.tiffTarget, row.original.enableTiff),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
  {
    accessorKey: 'updatedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정일" />,
    cell: ({ row }) => formatDate(row.original.updatedAt),
    enableSorting: false,
  },
];
