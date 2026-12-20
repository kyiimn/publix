import type { ColorResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, cmykToHex, type ColumnDef } from '@publix/ui';
import { cmykPercentToByte } from '@publix/core';
import { formatDate } from '@/lib/format-date';

/**
 * Builds a CSS hex preview color from DTP CMYK percentages (0–100).
 *
 * @param c - Cyan percentage (0–100).
 * @param m - Magenta percentage (0–100).
 * @param y - Yellow percentage (0–100).
 * @param k - Black percentage (0–100).
 * @returns Hex color string for swatch previews.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * colorPreviewHex(100, 0, 0, 0); // '#00ffff'
 * ```
 */
export const colorPreviewHex = (c: number, m: number, y: number, k: number): string =>
  cmykToHex(cmykPercentToByte(c), cmykPercentToByte(m), cmykPercentToByte(y), cmykPercentToByte(k));

/** Column definitions for the company color data table. */
export const columns: ColumnDef<ColorResponse>[] = [
  {
    id: 'swatch',
    header: ({ column }) => <DataTableColumnHeader column={column} title="미리보기" />,
    cell: ({ row }) => (
      <span
        aria-label={`${row.original.name} 색상 미리보기`}
        className="inline-block size-5 rounded border"
        style={{
          backgroundColor: colorPreviewHex(
            row.original.c,
            row.original.m,
            row.original.y,
            row.original.k,
          ),
        }}
      />
    ),
    enableSorting: false,
  },
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="색상명" />,
  },
  {
    id: 'cmyk',
    header: ({ column }) => <DataTableColumnHeader column={column} title="CMYK (%)" />,
    cell: ({ row }) =>
      `C${row.original.c} M${row.original.m} Y${row.original.y} K${row.original.k}`,
    enableSorting: false,
  },
  {
    accessorKey: 'description',
    header: ({ column }) => <DataTableColumnHeader column={column} title="설명" />,
    cell: ({ row }) => row.original.description ?? '—',
    enableSorting: false,
  },
  {
    accessorKey: 'sort',
    header: ({ column }) => <DataTableColumnHeader column={column} title="정렬" />,
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => <DataTableColumnHeader column={column} title="사용 여부" />,
    cell: ({ row }) => (row.original.isUse ? '활성' : '비활성'),
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
];
