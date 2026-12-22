import * as React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../components/ui/context-menu';

/**
 * Options for {@link useCrudRowMenu}.
 *
 * @param TData - Row data type tracked by the context menu.
 */
export type UseCrudRowMenuOptions<TData> = {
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
  /** Trigger className forwarded to {@link ContextMenuTrigger}. */
  triggerClassName?: string;
};

/**
 * Return type of {@link useCrudRowMenu}.
 *
 * @param TData - Row data type tracked by the context menu.
 */
export type UseCrudRowMenuReturn<TData> = {
  /**
   * Render-prop that wraps children in a `<ContextMenu>` with
   * `<ContextMenuTrigger>` and `<ContextMenuContent>`. Pass a function
   * receiving `onRowContextMenu` to forward to `<DataTable>`.
   *
   * @example
   * ```tsx
   * {contextMenuWrapper((onRowContextMenu) => (
   *   <DataTable columns={columns} data={data.items} onRowContextMenu={onRowContextMenu} />
   * ))}
   * {deleteConfirmDialog}
   * ```
   */
  contextMenuWrapper: (children: (onRowContextMenu: (row: TData) => void) => React.ReactNode) => React.ReactElement;
  /** AlertDialog JSX for delete confirmation — render this in your component. */
  deleteConfirmDialog: React.ReactElement;
};

/**
 * Custom hook encapsulating the edit/delete/confirm pattern for row context menus.
 *
 * @example
 * ```tsx
 * const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu({
 *   subject: '부서',
 *   onEdit: (row) => { setEditDept(row); setDialogOpen(true); },
 *   onDelete: async (row) => { await fetchApi(`/admin/dept/${row.uid}`, { method: 'DELETE' }); await refreshData(); },
 * });
 *
 * // In JSX:
 * {contextMenuWrapper((onRowContextMenu) => (
 *   <DataTable ... onRowContextMenu={onRowContextMenu} />
 * ))}
 * {deleteConfirmDialog}
 * ```
 *
 * @param options - See {@link UseCrudRowMenuOptions}.
 * @returns Hook state and render helpers — see {@link UseCrudRowMenuReturn}.
 */
export const useCrudRowMenu = <TData,>(
  options: UseCrudRowMenuOptions<TData>,
): UseCrudRowMenuReturn<TData> => {
  const {
    subject,
    onEdit,
    onDelete,
    editLabel = '편집',
    deleteLabel = '삭제',
    extraItems,
    triggerClassName,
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

  const contextMenuWrapper = React.useCallback(
    (children: (onRowContextMenu: (row: TData) => void) => React.ReactNode): React.ReactElement => (
      <ContextMenu>
        <ContextMenuTrigger className={triggerClassName}>
          {children(handleRowContextMenu)}
        </ContextMenuTrigger>
        <ContextMenuContent>
          {contextMenuRow ? (
            <>
              <ContextMenuItem onClick={() => onEdit(contextMenuRow)}>
                <Pencil className="mr-2 h-4 w-4" />
                {editLabel}
              </ContextMenuItem>
              {extraItems ? extraItems(contextMenuRow) : null}
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onClick={() => { setDeleteError(null); setDeleteAlertOpen(true); }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {deleteLabel}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
    ),
    [handleRowContextMenu, contextMenuRow, onEdit, extraItems, editLabel, deleteLabel, triggerClassName],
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
    contextMenuWrapper,
    deleteConfirmDialog,
  };
};
