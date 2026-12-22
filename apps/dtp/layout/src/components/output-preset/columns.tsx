import type { OutputPresetResponse, OutputTarget } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

const OUTPUT_TARGET_TYPE_LABELS: Record<OutputTarget['type'], string> = {
  LOCAL: '로컬',
  FTP: 'FTP',
};

/**
 * Formats an output target as a compact display string.
 *
 * @param target - Output target, or null.
 * @returns `TYPE: filename` string, or an em dash when null.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatOutputTarget({ type: 'LOCAL', filename: 'out.pdf', ftp_port: 21 }); // '로컬: out.pdf'
 * ```
 */
export const formatOutputTarget = (target: OutputTarget | null): string =>
  target === null
    ? EMPTY_VALUE
    : `${OUTPUT_TARGET_TYPE_LABELS[target.type]}: ${target.filename}`;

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

/** Column definitions for the output preset data table. */
export const columns: ColumnDef<OutputPresetResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="프리셋명" />,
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
    cell: ({ row }) => formatOutputTarget(row.original.pdfTarget),
    enableSorting: false,
  },
  {
    id: 'pressPdfTarget',
    header: ({ column }) => <DataTableColumnHeader column={column} title="인쇄 PDF 대상" />,
    cell: ({ row }) => formatOutputTarget(row.original.pressPdfTarget),
    enableSorting: false,
  },
  {
    id: 'tiffTarget',
    header: ({ column }) => <DataTableColumnHeader column={column} title="TIFF 대상" />,
    cell: ({ row }) => formatOutputTarget(row.original.tiffTarget),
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
