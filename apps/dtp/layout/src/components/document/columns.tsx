import type { DocumentResponse } from '@publix/dtp-dto';
import { Button, DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

export type DocumentColumnLookups = {
  editionLabel: (editionUid: string) => string | undefined;
};

export type DocumentActionHandlers = {
  onOpenEditor: (document: DocumentResponse) => void;
};

/**
 * Builds column definitions for the document data table.
 *
 * @param lookups - Lookup helper for edition names.
 * @param handlers - Row action callback to open the editor.
 * @returns Column definitions for documents.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns(
 *   { editionLabel: (uid) => editions.find((e) => e.uid === uid)?.name },
 *   { onOpenEditor: (doc) => void navigate({ to: '/editor/$documentUid', params: { documentUid: doc.uid } }) },
 * );
 * ```
 */
export const createColumns = (
  lookups: DocumentColumnLookups,
  handlers: DocumentActionHandlers,
): ColumnDef<DocumentResponse>[] => [
  {
    accessorKey: 'title',
    header: ({ column }) => <DataTableColumnHeader column={column} title="문서명" />,
    enableSorting: false,
  },
  {
    id: 'editionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="발행 단위" />,
    cell: ({ row }) => lookups.editionLabel(row.original.editionUid) ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'version',
    header: ({ column }) => <DataTableColumnHeader column={column} title="버전" />,
    enableSorting: false,
  },
  {
    accessorKey: 'isLock',
    header: ({ column }) => <DataTableColumnHeader column={column} title="편집 잠금" />,
    cell: ({ row }) => (row.original.isLock ? '잠금' : '해제'),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
    enableSorting: false,
  },
  {
    accessorKey: 'updatedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정일" />,
    cell: ({ row }) => formatDate(row.original.updatedAt),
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
          handlers.onOpenEditor(row.original);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        편집기 열기
      </Button>
    ),
    enableSorting: false,
  },
];
