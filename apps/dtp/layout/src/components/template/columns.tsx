import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { Button, DataTableColumnHeader, type ColumnDef } from '@publix/ui';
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

export type TemplateActionHandlers = {
  onAuthor: (template: DocumentTemplateResponse) => void;
  onEdit: (template: DocumentTemplateResponse) => void;
  onDelete: (template: DocumentTemplateResponse) => void;
};

/**
 * Builds column definitions for the document template catalog table.
 *
 * @param lookups - Lookup helpers for title names.
 * @param handlers - Row action callbacks for open-editor, metadata edit, and delete.
 * @returns Column definitions for document templates.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns(
 *   { titleLabel: (uid) => titleNames.get(uid) },
 *   { onAuthor, onEdit, onDelete },
 * );
 * ```
 */
export const createColumns = (
  lookups: TemplateLookups,
  handlers: TemplateActionHandlers,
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
  {
    id: 'actions',
    header: ({ column }) => <DataTableColumnHeader column={column} title="작업" />,
    cell: ({ row }) => {
      const template = row.original;
      return (
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={(event) => {
              event.stopPropagation();
              handlers.onAuthor(template);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            작성
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={(event) => {
              event.stopPropagation();
              handlers.onEdit(template);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            정보 수정
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={(event) => {
              event.stopPropagation();
              handlers.onDelete(template);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            삭제
          </Button>
        </div>
      );
    },
    enableSorting: false,
  },
];
