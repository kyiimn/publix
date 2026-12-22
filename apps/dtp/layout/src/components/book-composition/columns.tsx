import type { BookCompositionResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

export type BookCompositionLookups = {
  titleLabel: (uid: string) => string | undefined;
};

export const formatBookCompositionScope = (
  titleUid: string | null,
  lookups: BookCompositionLookups,
): string => {
  if (titleUid === null) return '업체 공용';
  return `출판물: ${lookups.titleLabel(titleUid) ?? '알 수 없는 출판물'}`;
};

export const createBookCompositionColumns = (
  lookups: BookCompositionLookups,
): ColumnDef<BookCompositionResponse>[] => [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="북 구성 템플릿명" />,
    cell: ({ row }) => row.original.name,
    enableSorting: false,
  },
  {
    id: 'scope',
    header: ({ column }) => <DataTableColumnHeader column={column} title="범위" />,
    cell: ({ row }) => formatBookCompositionScope(row.original.titleUid, lookups),
    enableSorting: false,
  },
  {
    id: 'itemCount',
    header: ({ column }) => <DataTableColumnHeader column={column} title="문서 수" />,
    cell: ({ row }) => String(row.original.items.length),
    enableSorting: false,
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => <DataTableColumnHeader column={column} title="사용" />,
    cell: ({ row }) => (row.original.isUse ? '사용' : '미사용'),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
    enableSorting: false,
  },
];
