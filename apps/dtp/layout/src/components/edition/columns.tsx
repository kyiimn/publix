import type {
  BindingType,
  EditionResponse,
  EditionStatus,
} from '@publix/dtp-dto';
import { Button, DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

const STATUS_LABELS: Record<EditionStatus, string> = {
  DRAFT: '초안',
  IN_REVIEW: '검토 중',
  APPROVED: '승인됨',
  PUBLISHED: '발행됨',
  ARCHIVED: '보관됨',
};

const BINDING_LABELS: Record<BindingType, string> = {
  PERFECT: '무선철',
  SADDLE_STITCH: '중철',
  HARDCOVER: '양장',
};

/**
 * Formats an edition lifecycle status as its Korean display label.
 *
 * @param status - Edition status value.
 * @returns Korean label for the status.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatEditionStatus('DRAFT'); // '초안'
 * ```
 */
export const formatEditionStatus = (status: EditionStatus): string => STATUS_LABELS[status];

/**
 * Formats a binding type as its Korean display label.
 *
 * @param binding - Binding type value, or null.
 * @returns Korean label, or an em dash when null.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatBindingType('PERFECT'); // '무선철'
 * ```
 */
export const formatBindingType = (binding: BindingType | null): string =>
  binding === null ? EMPTY_VALUE : BINDING_LABELS[binding];

export type EditionColumnLookups = {
  titleLabel: (titleUid: string) => string | undefined;
  presetLabel: (presetUid: string | null) => string | undefined;
};

export type EditionActionHandlers = {
  onStatusChange: (edition: EditionResponse) => void;
  onFork: (edition: EditionResponse) => void;
};

/**
 * Builds column definitions for the edition data table.
 *
 * @param lookups - Lookup helpers for title and output preset names.
 * @param handlers - Row action callbacks for status change and fork dialogs.
 * @returns Column definitions for editions.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns(
 *   { titleLabel: (uid) => titles.find((t) => t.uid === uid)?.name, presetLabel: () => undefined },
 *   { onStatusChange: setStatusEdition, onFork: setForkEdition },
 * );
 * ```
 */
export const createColumns = (
  lookups: EditionColumnLookups,
  handlers: EditionActionHandlers,
): ColumnDef<EditionResponse>[] => [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="발행 단위명" />,
    enableSorting: false,
  },
  {
    id: 'titleName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출판물" />,
    cell: ({ row }) => lookups.titleLabel(row.original.titleUid) ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'status',
    header: ({ column }) => <DataTableColumnHeader column={column} title="상태" />,
    cell: ({ row }) => formatEditionStatus(row.original.status),
    enableSorting: false,
  },
  {
    id: 'numbers',
    header: ({ column }) => <DataTableColumnHeader column={column} title="판/쇄/호" />,
    cell: ({ row }) => {
      const e = row.original;
      if (e.issueNo !== null) {
        return `제${e.volumeNo ?? '-'}권 ${e.issueNo}호`;
      }
      const printing = e.printingNo !== null ? `${e.printingNo}쇄` : '';
      const editionNo = e.editionNo !== null ? `${e.editionNo}판 ` : '';
      return `${editionNo}${printing}`.trim() || EMPTY_VALUE;
    },
    enableSorting: false,
  },
  {
    accessorKey: 'dueDate',
    header: ({ column }) => <DataTableColumnHeader column={column} title="마감일" />,
    cell: ({ row }) => (row.original.dueDate ? formatDate(row.original.dueDate) : EMPTY_VALUE),
    enableSorting: false,
  },
  {
    id: 'outputPreset',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출력 프리셋" />,
    cell: ({ row }) => lookups.presetLabel(row.original.outputPresetUid) ?? EMPTY_VALUE,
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
    cell: ({ row }) => {
      const edition = row.original;
      const forkable = edition.status === 'PUBLISHED' || edition.status === 'ARCHIVED';
      return (
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={(event) => {
              event.stopPropagation();
              handlers.onStatusChange(edition);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            상태 변경
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!forkable}
            onClick={(event) => {
              event.stopPropagation();
              handlers.onFork(edition);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            복제(Fork)
          </Button>
        </div>
      );
    },
    enableSorting: false,
  },
];
