import type { TitleResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';
import { formatPublicationType } from './columns';

const EMPTY_VALUE = '—';

/**
 * Joins a title's subtitle and imprint into a single display label.
 *
 * @param title - Title whose subtitle and imprint are rendered.
 * @returns The joined label, or an em dash when both are empty.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatSubtitleImprint({ subtitle: '봄호', imprint: '퍼블릭스', ...rest }); // '봄호 · 퍼블릭스'
 * ```
 */
const formatSubtitleImprint = (title: TitleResponse): string => {
  const parts = [title.subtitle, title.imprint].filter(
    (value): value is string => value !== null && value !== '',
  );
  return parts.length > 0 ? parts.join(' · ') : EMPTY_VALUE;
};

/**
 * Builds column definitions for the publisher home title table.
 *
 * @returns Column definitions for the publisher title list.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createPublisherColumns();
 * ```
 */
export const createPublisherColumns = (): ColumnDef<TitleResponse>[] => [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출판물명" />,
    enableSorting: false,
  },
  {
    accessorKey: 'publicationType',
    header: ({ column }) => <DataTableColumnHeader column={column} title="종류" />,
    cell: ({ row }) => formatPublicationType(row.original.publicationType),
    enableSorting: false,
  },
  {
    id: 'subtitleImprint',
    header: ({ column }) => <DataTableColumnHeader column={column} title="부제 / 임프린트" />,
    accessorFn: (title) => formatSubtitleImprint(title),
    cell: ({ row }) => formatSubtitleImprint(row.original),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
    enableSorting: false,
  },
];
