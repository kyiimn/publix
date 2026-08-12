import * as React from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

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
   * const { onRowContextMenu, items, deleteConfirmDialog } = useCrudRowMenu({
   *   subject: '부서',
   *   onEdit: (row) => { setEditDept(row); setDialogOpen(true); },
   *   onDelete: async (row) => { await fetchApi(...); await refreshData(); },
   * });
   *
   * <RowContextMenu items={items}>
   *   {(onRowContextMenu) => <DataTable ... onRowContextMenu={onRowContextMenu} />}
   * </RowContextMenu>
   * {deleteConfirmDialog}
   * ```
   */
  children: (onRowContextMenu: (row: TData) => void) => React.ReactNode;
  /**
   * Render function producing menu items for the context menu.
   * Typically returned by {@link useCrudRowMenu}.
   */
  items: (row: TData) => React.ReactNode;
  /** Trigger className forwarded to {@link ContextMenuTrigger}. */
  triggerClassName?: string;
}

/**
 * Pure presentational context menu wrapper for data tables.
 *
 * Renders `<ContextMenu>` with `<ContextMenuTrigger>` wrapping the
 * children render-prop, and `<ContextMenuContent>` rendering menu items
 * via the `items` render function. No domain logic, no AlertDialog.
 *
 * @param props - See {@link RowContextMenuProps}.
 * @returns The context menu wrapper.
 */
export function RowContextMenu<TData>({
  children,
  items,
  triggerClassName,
}: RowContextMenuProps<TData>): React.ReactElement {
  const [contextMenuRow, setContextMenuRow] = React.useState<TData | null>(null);

  const handleRowContextMenu = React.useCallback((row: TData): void => {
    setContextMenuRow(row);
  }, []);

  return (
    <ContextMenu>
      <ContextMenuTrigger className={triggerClassName}>
        {children(handleRowContextMenu)}
      </ContextMenuTrigger>
      <ContextMenuContent>
        {contextMenuRow ? items(contextMenuRow) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}