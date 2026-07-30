import { type ColumnDef } from '@tanstack/react-table';
import type { MediaResponse } from '@paper-gen/dto';
import { DAY_LABELS, AI_TYPE_LABELS } from '@paper-gen/dto';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';

export const columns: ColumnDef<MediaResponse>[] = [
  {
    accessorKey: 'mediaId',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체 ID" />
    ),
  },
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체명" />
    ),
  },
  {
    accessorKey: 'pressNum',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="제호" />
    ),
  },
  {
    accessorKey: 'publishDays',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="발행 요일" />
    ),
    cell: ({ row }) => {
      const days = (row.getValue('publishDays') as number[] | undefined) ?? [];
      return days.length === 7 ? '매일' : days.map((d) => DAY_LABELS[d]).join(', ');
    },
  },
  {
    accessorKey: 'aiType',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="AI" />
    ),
    cell: ({ row }) => {
      const aiType = row.getValue('aiType') as MediaResponse['aiType'];
      if (!aiType || aiType === 'NONE') return '-';
      return AI_TYPE_LABELS[aiType];
    },
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="사용 여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
];