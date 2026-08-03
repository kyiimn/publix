import * as React from 'react';
import {
  type ColumnDef,
  type ColumnFiltersState,
  type OnChangeFn,
  type PaginationState,
  type Row,
  type RowSelectionState,
  type SortingState,
  type Table as TableType,
  type Updater,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import {
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';

import { DataTablePagination } from './data-table-pagination';
import { cn } from '@/lib/utils';

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  toolbar?: (table: TableType<TData>) => React.ReactNode;
  /** Enable server-side pagination/sorting/filtering mode. */
  serverSide?: boolean;
  /** Total row count from server (required when serverSide). */
  total?: number;
  /** Total page count from server (required when serverSide). */
  pageCount?: number;
  /** Controlled sorting state (required when serverSide). */
  sorting?: SortingState;
  /** Callback when sorting changes (required when serverSide). */
  onSortingChange?: OnChangeFn<SortingState>;
  /** Controlled page index (0-based, required when serverSide). */
  pageIndex?: number;
  /** Callback when page index changes (required when serverSide). */
  onPageIndexChange?: OnChangeFn<number>;
  /** Controlled page size (required when serverSide). */
  pageSize?: number;
  /** Callback when page size changes (required when serverSide). */
  onPageSizeChange?: OnChangeFn<number>;
  /** Callback when a row is double-clicked. */
  onRowDoubleClick?: (row: TData) => void;
  /** Callback when a row is single-clicked. */
  onRowClick?: (row: TData) => void;
  /** Callback when a row is right-clicked (context menu). */
  onRowContextMenu?: (row: TData, event: React.MouseEvent) => void;
  rowClassName?: (row: TData) => string | undefined;
  /** Hide the pagination footer (useful for compact/sidebar lists). Defaults to false. */
  hidePagination?: boolean;
  /** Hide the table body (useful when an alternate view shares the toolbar). Defaults to false. */
  hideTable?: boolean;
  className?: string;
  /**
   * Enable row selection (checkbox column). When true, a leading checkbox column
   * is prepended to `columns`: a header checkbox toggles all rows on the current
   * filtered row model, and each row checkbox toggles that row.
   * Defaults to false.
   */
  enableRowSelection?: boolean;
  /**
   * Controlled row-selection state (TanStack RowSelectionState — a map of
   * row id to boolean). When provided together with `onRowSelectionChange`,
   * selection is fully controlled by the parent. When omitted, DataTable
   * manages selection internally.
   */
  rowSelection?: RowSelectionState;
  /**
   * Callback fired when the row-selection state changes, with the next
   * RowSelectionState. Use this to lift selection into the parent.
   */
  onRowSelectionChange?: OnChangeFn<RowSelectionState>;
  /**
   * Callback fired with the selected row data (the original `TData[]`)
   * whenever the selection changes. Convenience wrapper around
   * `onRowSelectionChange` for consumers that only need the selected items.
   */
  onSelectionChange?: (selectedRows: TData[]) => void;
}

/**
 * Resolve a TanStack updater (`Updater<T>`) into the next value.
 *
 * TanStack passes either a plain value or a function `(prev) => next` to its
 * change callbacks. This helper normalises both forms so callers can treat
 * the update uniformly.
 *
 * @param updater - Either the next value or a function producing it.
 * @param current - The current value.
 * @returns The resolved next value.
 *
 * @example
 * // updater is a plain value
 * resolveUpdater(true, false); // => true
 * @example
 * // updater is a function
 * resolveUpdater((prev) => !prev, false); // => true
 */
function resolveUpdater<T>(updater: Updater<T>, current: T): T {
  return typeof updater === 'function' ? (updater as (prev: T) => T)(current) : updater;
}

/**
 * Build a `ColumnDef` that renders a checkbox in the header (toggle all rows
 * in the filtered row model, with indeterminate state when some are selected)
 * and in each row (toggle that row). The column is non-sortable,
 * non-hideable, and pinned to a narrow width.
 *
 * The header/cell render functions read the TanStack table instance from the
 * render context (`header.getContext()` / `cell.getContext()`), so this helper
 * does not need the table passed in — it can be computed before the table is
 * created and prepended to the columns array handed to `useReactTable`.
 *
 * @returns A `ColumnDef` for the selection column.
 *
 * @example
 * const columns = [selectColumn, ...userColumns];
 * const table = useReactTable({ data, columns, enableRowSelection: true });
 */
function buildSelectionColumn<TData>(): ColumnDef<TData, unknown> {
  return {
    id: '__select',
    enableSorting: false,
    enableHiding: false,
    enableColumnFilter: false,
    meta: { className: 'w-10 pl-3 pr-2 text-center' },
    header: ({ table }): React.ReactElement => {
      const rows = table.getRowModel().rows;
      const checkedCount = table.getSelectedRowModel().rows.length;
      const allChecked = rows.length > 0 && checkedCount === rows.length;
      const someChecked = checkedCount > 0 && !allChecked;
      return (
        <Checkbox
          checked={allChecked}
          indeterminate={someChecked}
          aria-label="전체 선택"
          onCheckedChange={(): void => {
            table.toggleAllRowsSelected(!allChecked);
          }}
        />
      );
    },
    cell: ({ row }): React.ReactElement => (
      <Checkbox
        checked={row.getIsSelected()}
        aria-label="행 선택"
        onCheckedChange={(): void => {
          row.toggleSelected(!row.getIsSelected());
        }}
        onClick={(e: React.MouseEvent): void => { e.stopPropagation(); }}
      />
    ),
  };
}

export function DataTable<TData, TValue>({
  columns,
  data,
  toolbar,
  serverSide = false,
  total,
  pageCount,
  sorting: controlledSorting,
  onSortingChange,
  pageIndex: controlledPageIndex,
  onPageIndexChange,
  pageSize: controlledPageSize,
  onPageSizeChange,
  onRowDoubleClick,
  onRowClick,
  onRowContextMenu,
  rowClassName,
  hidePagination = false,
  hideTable = false,
  className,
  enableRowSelection = false,
  rowSelection: controlledRowSelection,
  onRowSelectionChange,
  onSelectionChange,
}: DataTableProps<TData, TValue>): React.ReactElement {
  const [internalSorting, setInternalSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [internalRowSelection, setInternalRowSelection] = React.useState<RowSelectionState>({});

  const sorting = controlledSorting ?? internalSorting;
  const onSortingChangeFn = onSortingChange ?? setInternalSorting;

  // Row selection: controlled when both state + callback are provided,
  // otherwise internal. `onSelectionChange` (selected rows data) is fired
  // regardless of which mode is active.
  const isControlledSelection = controlledRowSelection !== undefined;
  const rowSelection = isControlledSelection ? controlledRowSelection : internalRowSelection;

  const onRowSelectionChangeFn: OnChangeFn<RowSelectionState> = React.useCallback(
    (updater) => {
      const next = resolveUpdater(updater, rowSelection);
      if (!isControlledSelection) {
        setInternalRowSelection(next);
      }
      onRowSelectionChange?.(next);
    },
    [rowSelection, isControlledSelection, onRowSelectionChange],
  );

  const pagination: PaginationState = React.useMemo(
    () => ({
      pageIndex: controlledPageIndex ?? 0,
      pageSize: controlledPageSize ?? 20,
    }),
    [controlledPageIndex, controlledPageSize],
  );

  const lastRequestedPageIndexRef = React.useRef<number>(pagination.pageIndex);

  const onPaginationChange: OnChangeFn<PaginationState> = React.useCallback(
    (updater: Updater<PaginationState>) => {
      const current = {
        pageIndex: lastRequestedPageIndexRef.current,
        pageSize: controlledPageSize ?? 20,
      };
      const next = typeof updater === 'function' ? updater(current) : updater;

      lastRequestedPageIndexRef.current = next.pageIndex;

      if (next.pageIndex !== current.pageIndex) {
        onPageIndexChange?.(next.pageIndex);
      }
      if (next.pageSize !== current.pageSize) {
        onPageSizeChange?.(next.pageSize);
      }
    },
    [controlledPageSize, onPageIndexChange, onPageSizeChange],
  );

  React.useEffect(() => {
    lastRequestedPageIndexRef.current = controlledPageIndex ?? 0;
  }, [controlledPageIndex]);

  const serverState = React.useMemo(
    () => ({
      sorting,
      columnFilters,
      columnVisibility,
      rowSelection,
      pagination,
    }),
    [sorting, columnFilters, columnVisibility, rowSelection, pagination],
  );

  // Prepend the selection column when enabled. Built before the table is
  // created because the header/cell render functions read the table from the
  // TanStack render context, not from a closure over the table instance.
  const effectiveColumns = React.useMemo(
    () => (enableRowSelection ? [buildSelectionColumn<TData>(), ...columns] : columns),
    [enableRowSelection, columns],
  );

  const table = useReactTable<TData>({
    data,
    columns: effectiveColumns,
    enableRowSelection,
    onSortingChange: onSortingChangeFn,
    onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(),
    ...(serverSide
      ? {
        autoResetPageIndex: false,
        manualPagination: true,
        manualSorting: true,
        manualFiltering: true,
        pageCount: pageCount ?? -1,
        state: serverState,
        onPaginationChange,
      }
      : {
        getPaginationRowModel: hidePagination ? undefined : getPaginationRowModel(),
        getSortedRowModel: getSortedRowModel(),
        state: {
          sorting,
          columnFilters,
          columnVisibility,
          rowSelection,
        },
      }),
    getFilteredRowModel: getFilteredRowModel(),
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: onRowSelectionChangeFn,
  });

  // Fire onSelectionChange (selected row data) whenever selection changes.
  React.useEffect(() => {
    if (!enableRowSelection) return;
    const selected = table.getSelectedRowModel().rows.map((r: Row<TData>) => r.original);
    onSelectionChange?.(selected);
  }, [enableRowSelection, table, onSelectionChange, rowSelection]);

  return (
    <div className={cn("flex flex-col space-y-4 overflow-hidden", !hideTable && "flex-1", className)}>
      {toolbar?.(table)}
      {!hideTable && (
        <div className="rounded-md border flex flex-col overflow-hidden flex-1">
          <div
            className='overflow-y-auto overflow-x-auto flex-1'
            onContextMenu={onRowContextMenu ? (e) => { e.preventDefault(); } : undefined}
          >
            <table className="w-full caption-bottom text-sm">
              <thead className="sticky top-0 z-10 bg-gray-100 [&_tr]:border-b">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header, index) => (
                      <TableHead key={header.id} className={cn(index === 0 ? 'pl-4' : undefined, 'h-8', (header.column.columnDef.meta as { className?: string } | undefined)?.className)}>
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </thead>
              <TableBody>
                {table.getRowModel().rows?.length ? (
                  table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-state={row.getIsSelected() && 'selected'}
                      className={cn("border-b!", (onRowDoubleClick || onRowClick || enableRowSelection) ? 'cursor-pointer' : undefined, rowClassName?.(row.original))}
                      onClick={() => {
                        if (enableRowSelection) {
                          row.toggleSelected(!row.getIsSelected());
                        }
                        onRowClick?.(row.original);
                      }}
                      onDoubleClick={onRowDoubleClick ? () => onRowDoubleClick(row.original) : undefined}
                      onContextMenu={onRowContextMenu ? (e) => onRowContextMenu(row.original, e) : undefined}
                    >
                      {row.getVisibleCells().map((cell, index) => (
                        <TableCell key={cell.id} className={cn(index === 0 ? 'pl-4' : undefined, (cell.column.columnDef.meta as { className?: string } | undefined)?.className)}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : (
                  <TableRow className="hover:bg-transparent!">
                    <TableCell colSpan={effectiveColumns.length} className="h-24 text-center">
                      결과가 없습니다.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </table>
          </div>
        </div>
      )}      {!hidePagination && (
        <DataTablePagination
          table={table}
          serverSide={serverSide}
          total={total}
          pageCount={pageCount}
        />
      )}
    </div>
  );
}