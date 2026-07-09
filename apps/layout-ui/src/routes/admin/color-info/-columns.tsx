import { type ColumnDef } from '@tanstack/react-table';
import type { ColorInfoResponse } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { cmykToHex } from '@/lib/cmyk-to-rgb';

export const columns: ColumnDef<ColorInfoResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="이름" />
    ),
  },
  {
    id: 'colorPreview',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="색상" />
    ),
    cell: ({ row }) => {
      const { cyan, magenta, yellow, black } = row.original;
      const hex = cmykToHex(cyan, magenta, yellow, black);
      return (
        <div className="flex items-center gap-2">
          <div
            className="h-5 w-5 shrink-0 rounded-sm border"
            style={{ backgroundColor: hex }}
          />
          <span className="font-mono text-xs text-muted-foreground">
            c:{cyan}, m:{magenta}, y:{yellow}, k:{black}
          </span>
        </div>
      );
    },
  },
  {
    accessorKey: 'sort',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="정렬" />
    ),
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="사용여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
];