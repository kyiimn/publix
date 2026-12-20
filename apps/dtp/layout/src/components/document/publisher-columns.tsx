import type { DocumentResponse, EditionStatus } from '@publix/dtp-dto';
import { Button, DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';
import { formatEditionStatus } from '@/components/edition';

/** A document row joined with its owning edition's display fields. */
export type PublisherDocumentRow = {
  document: DocumentResponse;
  editionName: string;
  editionStatus: EditionStatus;
};

export type PublisherDocumentActionHandlers = {
  onOpenEditor: (document: DocumentResponse) => void;
};

/**
 * Builds column definitions for the publisher edition document table.
 *
 * @param handlers - Row action callback that opens the document in the editor.
 * @returns Column definitions for the joined document rows.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createPublisherDocumentColumns({
 *   onOpenEditor: (document) =>
 *     void navigate({ to: '/editor/$documentUid', params: { documentUid: document.uid } }),
 * });
 * ```
 */
export const createPublisherDocumentColumns = (
  handlers: PublisherDocumentActionHandlers,
): ColumnDef<PublisherDocumentRow>[] => [
  {
    id: 'documentTitle',
    header: ({ column }) => <DataTableColumnHeader column={column} title="문서명" />,
    accessorFn: (row) => row.document.title,
    cell: ({ row }) => row.original.document.title,
    enableSorting: false,
  },
  {
    id: 'editionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="발행 단위명" />,
    accessorFn: (row) => row.editionName,
    cell: ({ row }) => row.original.editionName,
    enableSorting: false,
  },
  {
    id: 'editionStatus',
    header: ({ column }) => <DataTableColumnHeader column={column} title="상태" />,
    accessorFn: (row) => formatEditionStatus(row.editionStatus),
    cell: ({ row }) => formatEditionStatus(row.original.editionStatus),
    enableSorting: false,
  },
  {
    id: 'version',
    header: ({ column }) => <DataTableColumnHeader column={column} title="버전" />,
    accessorFn: (row) => row.document.version,
    cell: ({ row }) => row.original.document.version,
    enableSorting: false,
  },
  {
    id: 'isLock',
    header: ({ column }) => <DataTableColumnHeader column={column} title="잠금" />,
    accessorFn: (row) => (row.document.isLock ? '잠금' : '해제'),
    cell: ({ row }) => (row.original.document.isLock ? '잠금' : '해제'),
    enableSorting: false,
  },
  {
    id: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    accessorFn: (row) => row.document.createdAt,
    cell: ({ row }) => formatDate(row.original.document.createdAt),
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
          handlers.onOpenEditor(row.original.document);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        편집기 열기
      </Button>
    ),
    enableSorting: false,
  },
];
