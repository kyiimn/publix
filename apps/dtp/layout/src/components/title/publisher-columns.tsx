import type { TitleResponse } from '@publix/dtp-dto';
import { Button, DataTableColumnHeader, type ColumnDef } from '@publix/ui';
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

export type PublisherTitleActionHandlers = {
  onOpenEditions: (title: TitleResponse) => void;
};

/**
 * Builds column definitions for the publisher home title table.
 *
 * @param handlers - Row action callback that opens the title's edition list.
 * @returns Column definitions for the publisher title list.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createPublisherColumns({
 *   onOpenEditions: (title) => void navigate({ to: '/editions/$titleUid', params: { titleUid: title.uid } }),
 * });
 * ```
 */
export const createPublisherColumns = (
  handlers: PublisherTitleActionHandlers,
): ColumnDef<TitleResponse>[] => [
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
  {
    id: 'actions',
    header: ({ column }) => <DataTableColumnHeader column={column} title="작업" />,
    cell: ({ row }) => (
      <Button
        size="sm"
        variant="outline"
        onClick={(event) => {
          event.stopPropagation();
          handlers.onOpenEditions(row.original);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        발행 단위 보기
      </Button>
    ),
    enableSorting: false,
  },
];
