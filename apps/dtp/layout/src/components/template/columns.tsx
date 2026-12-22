import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

export type TemplateLookups = {
  titleLabel: (uid: string) => string | undefined;
};

/**
 * Formats a document template scope as its Korean display label.
 *
 * @param titleUid - Title UID for a title-scoped template, or `null` for company scope.
 * @param lookups - Lookup helper for title names.
 * @returns `업체 공용` or `출판물: <name>` (falls back to the UID when the name is unknown).
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatTemplateScope(null, { titleLabel: () => '출판물 A' }); // '업체 공용'
 * ```
 */
export const formatTemplateScope = (
  titleUid: string | null,
  lookups: TemplateLookups,
): string => (titleUid === null ? '업체 공용' : `출판물: ${lookups.titleLabel(titleUid) ?? titleUid}`);

/**
 * Builds column definitions for the document template catalog table.
 *
 * @param lookups - Lookup helpers for title names.
 * @returns Column definitions for document templates.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns({ titleLabel: (uid) => titleNames.get(uid) });
 * ```
 */
export const createColumns = (
  lookups: TemplateLookups,
): ColumnDef<DocumentTemplateResponse>[] => [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="템플릿명" />,
    enableSorting: false,
  },
  {
    id: 'scope',
    header: ({ column }) => <DataTableColumnHeader column={column} title="범위" />,
    cell: ({ row }) => formatTemplateScope(row.original.titleUid, lookups),
    enableSorting: false,
  },
  {
    accessorKey: 'description',
    header: ({ column }) => <DataTableColumnHeader column={column} title="설명" />,
    cell: ({ row }) => row.original.description ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'sort',
    header: ({ column }) => <DataTableColumnHeader column={column} title="정렬" />,
    cell: ({ row }) => String(row.original.sort),
    enableSorting: false,
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => <DataTableColumnHeader column={column} title="사용" />,
    cell: ({ row }) => (row.original.isUse ? '사용' : '미사용'),
    enableSorting: false,
  },
  {
    accessorKey: 'updatedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정일" />,
    cell: ({ row }) => formatDate(row.original.updatedAt),
    enableSorting: false,
  },
];
