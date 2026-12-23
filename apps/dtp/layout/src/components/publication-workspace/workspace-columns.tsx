import type {
  WorkspaceBookEntry,
  WorkspaceDocumentResponse,
  WorkspaceDocumentRow,
} from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatEditionStatus } from '@/components/edition';
import { AssigneeLabel, DueBadge, EditingBadge, EditionStatusBadge } from './workspace-badges';
import {
  EMPTY_VALUE,
  formatActivity,
  formatAssignee,
  formatDueDate,
  formatEditing,
  formatOutputSummary,
  formatPageCounts,
  formatPageRange,
  type DueEdition,
} from './workspace-model';

/** Document of one edition together with the books it belongs to. */
export type EditionDocumentRow = WorkspaceDocumentResponse & {
  bookNames: string;
  entry: WorkspaceBookEntry | null;
};

const buildTitleColumn = <TRow extends WorkspaceDocumentResponse>(): ColumnDef<TRow> => ({
  id: 'title',
  accessorFn: (row) => row.title,
  header: ({ column }) => <DataTableColumnHeader column={column} title="문서명" />,
});

const buildStatusColumns = <TRow extends WorkspaceDocumentResponse>(): ColumnDef<TRow>[] => [
  {
    id: 'editing',
    accessorFn: formatEditing,
    header: ({ column }) => <DataTableColumnHeader column={column} title="작업 상태" />,
    cell: ({ row }) => <EditingBadge document={row.original} />,
  },
  {
    id: 'assignee',
    accessorFn: formatAssignee,
    header: ({ column }) => <DataTableColumnHeader column={column} title="담당" />,
    cell: ({ row }) => <AssigneeLabel document={row.original} />,
  },
  {
    id: 'activity',
    accessorFn: (row) => row.updatedAt,
    header: ({ column }) => <DataTableColumnHeader column={column} title="최근 활동" />,
    cell: ({ row }) => formatActivity(row.original, new Date()),
  },
  {
    id: 'output',
    header: ({ column }) => <DataTableColumnHeader column={column} title="최근 출력" />,
    cell: ({ row }) => formatOutputSummary(row.original.latestOutput, new Date()),
    enableSorting: false,
  },
  {
    id: 'version',
    header: ({ column }) => <DataTableColumnHeader column={column} title="버전" />,
    cell: ({ row }) => `v${row.original.version}`,
    enableSorting: false,
  },
];

/** Columns of the flat document list of one edition. */
export const editionDocumentColumns: ColumnDef<EditionDocumentRow>[] = [
  buildTitleColumn(),
  {
    accessorKey: 'bookNames',
    header: ({ column }) => <DataTableColumnHeader column={column} title="북" />,
    cell: ({ row }) => (row.original.bookNames === '' ? EMPTY_VALUE : row.original.bookNames),
  },
  {
    id: 'pageRange',
    header: ({ column }) => <DataTableColumnHeader column={column} title="페이지" />,
    cell: ({ row }) =>
      row.original.entry === null ? EMPTY_VALUE : formatPageRange(row.original.entry),
    enableSorting: false,
  },
  {
    id: 'pageCounts',
    header: ({ column }) => <DataTableColumnHeader column={column} title="실제 / 예정" />,
    cell: ({ row }) =>
      row.original.entry === null ? EMPTY_VALUE : formatPageCounts(row.original.entry),
    enableSorting: false,
  },
  ...buildStatusColumns<EditionDocumentRow>(),
];

/** Columns of document lists that span several editions. */
export const crossEditionDocumentColumns: ColumnDef<WorkspaceDocumentRow>[] = [
  buildTitleColumn(),
  {
    accessorKey: 'titleName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출판물" />,
  },
  {
    accessorKey: 'editionName',
    header: ({ column }) => <DataTableColumnHeader column={column} title="발행본" />,
  },
  ...buildStatusColumns<WorkspaceDocumentRow>(),
];

/** Columns of the due edition list. */
export const dueEditionColumns: ColumnDef<DueEdition>[] = [
  {
    id: 'edition',
    accessorFn: (row) => row.edition.name,
    header: ({ column }) => <DataTableColumnHeader column={column} title="발행본명" />,
  },
  {
    id: 'title',
    accessorFn: (row) => row.title.name,
    header: ({ column }) => <DataTableColumnHeader column={column} title="출판물" />,
  },
  {
    id: 'status',
    accessorFn: (row) => formatEditionStatus(row.edition.status),
    header: ({ column }) => <DataTableColumnHeader column={column} title="상태" />,
    cell: ({ row }) => <EditionStatusBadge status={row.original.edition.status} />,
  },
  {
    id: 'dueDate',
    accessorFn: (row) => row.edition.dueDate,
    header: ({ column }) => <DataTableColumnHeader column={column} title="마감일" />,
    cell: ({ row: { original } }) => (
      <span className="inline-flex items-center gap-1.5">
        {formatDueDate(original.edition.dueDate)}
        <DueBadge edition={original.edition} now={new Date()} />
      </span>
    ),
  },
  {
    id: 'documentCount',
    accessorFn: (row) => row.edition.documentCount,
    header: ({ column }) => <DataTableColumnHeader column={column} title="문서" />,
  },
  {
    id: 'editingCount',
    accessorFn: (row) => row.edition.editingCount,
    header: ({ column }) => <DataTableColumnHeader column={column} title="편집 중" />,
  },
  {
    id: 'unassignedCount',
    accessorFn: (row) => row.edition.unassignedCount,
    header: ({ column }) => <DataTableColumnHeader column={column} title="미배정" />,
  },
];
