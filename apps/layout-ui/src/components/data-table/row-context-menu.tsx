import * as React from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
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
 * Props for {@link RowContextMenu}.
 *
 * @param TData - Row data type tracked by the context menu.
 */
export interface RowContextMenuProps<TData> {
  /**
   * Render-prop receiving the `onRowContextMenu` callback to forward to the
   * wrapped {@link DataTable} (or any list body exposing a compatible
   * `onRowContextMenu(row)` prop). The callback records the right-clicked row
   * so the menu items below can act on it.
   *
   * @example
   * ```tsx
   * <RowContextMenu<DeptResponse>
   *   subject="부서"
   *   onEdit={(row) => { setEditDept(row); setDialogOpen(true); }}
   *   onDelete={async (row) => {
   *     await fetchApi(`/admin/dept/${row.uid}`, { method: 'DELETE' });
   *     await refreshData();
   *   }}
   * >
   *   {(onRowContextMenu) => (
   *     <DataTable columns={columns} data={data.items}
   *       onRowContextMenu={onRowContextMenu} ... />
   *   )}
   * </RowContextMenu>
   * ```
   */
  children: (onRowContextMenu: (row: TData) => void) => React.ReactNode;
  /** Open the editor for the right-clicked row. */
  onEdit: (row: TData) => void;
  /** Delete the right-clicked row after the user confirms the AlertDialog. */
  onDelete: (row: TData) => Promise<void> | void;
  /** Human-readable subject used in the confirm dialog (e.g. "부서", "매체"). */
  subject: string;
  /** Label shown for the edit action. Defaults to "편집". */
  editLabel?: string;
  /** Label shown for the delete action. Defaults to "삭제". */
  deleteLabel?: string;
  /** Optional extra items rendered between "편집" and the separator. */
  extraItems?: (row: TData) => React.ReactNode;
  /** Trigger className forwarded to {@link ContextMenuTrigger}. */
  triggerClassName?: string;
}

/**
 * Wrap a list body (typically a {@link DataTable}) with a right-click context
 * menu exposing "편집" and "삭제" actions for the row under the cursor.
 *
 * "편집" fires {@link RowContextMenuProps.onEdit} — the caller opens the
 * existing edit dialog (same flow as double-click). "삭제" opens a built-in
 * confirmation AlertDialog; when the user confirms, {@link RowContextMenuProps.onDelete}
 * is invoked. The caller performs the DELETE request and refreshes the list.
 *
 * @param props - See {@link RowContextMenuProps}.
 * @returns The context menu wrapper plus a delete-confirmation AlertDialog.
 */
export function RowContextMenu<TData>({
  children,
  onEdit,
  onDelete,
  subject,
  editLabel = '편집',
  deleteLabel = '삭제',
  extraItems,
  triggerClassName,
}: RowContextMenuProps<TData>): React.ReactElement {
  const [contextMenuRow, setContextMenuRow] = React.useState<TData | null>(null);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  const handleRowContextMenu = React.useCallback((row: TData): void => {
    setContextMenuRow(row);
  }, []);

  const handleEditClick = React.useCallback((): void => {
    if (contextMenuRow) {
      onEdit(contextMenuRow);
    }
  }, [contextMenuRow, onEdit]);

  const handleDeleteClick = React.useCallback((): void => {
    if (contextMenuRow) {
      setDeleteError(null);
      setDeleteAlertOpen(true);
    }
  }, [contextMenuRow]);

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

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger className={triggerClassName}>
          {children(handleRowContextMenu)}
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onClick={handleEditClick}>{editLabel}</ContextMenuItem>
          {extraItems && contextMenuRow ? extraItems(contextMenuRow) : null}
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onClick={handleDeleteClick}>
            {deleteLabel}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <AlertDialog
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
    </>
  );
}