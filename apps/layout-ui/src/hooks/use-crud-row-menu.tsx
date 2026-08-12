import * as React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import {
  ContextMenuItem,
  ContextMenuSeparator,
} from '@/components/ui/context-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/**
 * Options for {@link useCrudRowMenu}.
 *
 * @param TData - Row data type tracked by the context menu.
 */
export type UseRowContextMenuOptions<TData> = {
  /** Human-readable subject used in the confirm dialog (e.g. "부서", "매체"). */
  subject: string;
  /** Open the editor for the right-clicked row. */
  onEdit: (row: TData) => void;
  /** Delete the right-clicked row after the user confirms the AlertDialog. */
  onDelete: (row: TData) => Promise<void> | void;
  /** Label shown for the edit action. Defaults to "편집". */
  editLabel?: string;
  /** Label shown for the delete action. Defaults to "삭제". */
  deleteLabel?: string;
  /** Optional extra items rendered between "편집" and the separator. */
  extraItems?: (row: TData) => React.ReactNode;
};

/**
 * Return type of {@link useCrudRowMenu}.
 *
 * @param TData - Row data type tracked by the context menu.
 */
export type UseRowContextMenuReturn<TData> = {
  /** Callback to pass to DataTable's `onRowContextMenu` prop. */
  onRowContextMenu: (row: TData) => void;
  /** Render function producing `<ContextMenuItem>` elements for the menu. */
  items: (row: TData) => React.ReactNode;
  /** AlertDialog JSX for delete confirmation — render this in your component. */
  deleteConfirmDialog: React.ReactElement;
};

/**
 * Custom hook encapsulating the edit/delete/confirm pattern for row context menus.
 *
 * @example
 * ```tsx
 * const { onRowContextMenu, items, deleteConfirmDialog } = useCrudRowMenu({
 *   subject: '부서',
 *   onEdit: (row) => { setEditDept(row); setDialogOpen(true); },
 *   onDelete: async (row) => { await fetchApi(`/admin/dept/${row.uid}`, { method: 'DELETE' }); await refreshData(); },
 * });
 *
 * // In JSX:
 * <RowContextMenu items={items}>
 *   {(onRowContextMenu) => <DataTable ... onRowContextMenu={onRowContextMenu} />}
 * </RowContextMenu>
 * {deleteConfirmDialog}
 * ```
 *
 * @param options - See {@link UseRowContextMenuOptions}.
 * @returns Hook state and render helpers — see {@link UseRowContextMenuReturn}.
 */
export const useCrudRowMenu = <TData,>(
  options: UseRowContextMenuOptions<TData>,
): UseRowContextMenuReturn<TData> => {
  const {
    subject,
    onEdit,
    onDelete,
    editLabel = '편집',
    deleteLabel = '삭제',
    extraItems,
  } = options;

  const [contextMenuRow, setContextMenuRow] = React.useState<TData | null>(null);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  const handleRowContextMenu = React.useCallback((row: TData): void => {
    setContextMenuRow(row);
  }, []);

  const handleConfirmDelete = React.useCallback(async (): Promise<void> => {
    if (!contextMenuRow) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(contextMenuRow);
      setDeleteAlertOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : (String(err) || '삭제에 실패했습니다.');
      setDeleteError(message);
    } finally {
      setDeleting(false);
    }
  }, [contextMenuRow, onDelete]);

  const items = React.useCallback(
    (row: TData): React.ReactNode => (
      <>
        <ContextMenuItem onClick={() => onEdit(row)}>
          <Pencil className="mr-2 h-4 w-4" />
          {editLabel}
        </ContextMenuItem>
        {extraItems ? extraItems(row) : null}
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={() => { setDeleteError(null); setDeleteAlertOpen(true); }}>
          <Trash2 className="mr-2 h-4 w-4" />
          {deleteLabel}
        </ContextMenuItem>
      </>
    ),
    [onEdit, extraItems, editLabel, deleteLabel],
  );

  const deleteConfirmDialog = (
    <AlertDialog
      key={contextMenuRow ? 'has-row' : 'no-row'}
      open={deleteAlertOpen}
      onOpenChange={(open) => {
        if (!deleting) {
          setDeleteAlertOpen(open);
          if (!open) setDeleteError(null);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{subject} 삭제</AlertDialogTitle>
          <AlertDialogDescription>
            {deleteError
              ? deleteError
              : `이 ${subject}를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>취소</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              void handleConfirmDelete();
            }}
            disabled={deleting}
          >
            {deleting ? '삭제 중...' : '삭제'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    onRowContextMenu: handleRowContextMenu,
    items,
    deleteConfirmDialog,
  };
};