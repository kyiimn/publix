import * as React from 'react';
import {
  type ColumnDef,
  type ColumnFiltersState,
  type OnChangeFn,
  type PaginationState,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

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
  /** Fixed tbody height (CSS value). When set, only the body scrolls while the header stays sticky. */
  bodyHeight?: string;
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
  bodyHeight,
}: DataTableProps<TData, TValue>): React.ReactElement {
  const [internalSorting, setInternalSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = React.useState({});

  const sorting = controlledSorting ?? internalSorting;
  const onSortingChangeFn = onSortingChange ?? setInternalSorting;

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

  const table = useReactTable({
    data,
    columns,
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
        getPaginationRowModel: getPaginationRowModel(),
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
    onRowSelectionChange: setRowSelection,
  });

  return (
    <div className={cn('space-y-4', bodyHeight && 'flex h-full flex-col')}>
      {toolbar?.(table)}
      <div
        className={cn('overflow-hidden rounded-md border', bodyHeight && 'flex-1 min-h-0 overflow-y-auto')}
        style={bodyHeight ? { maxHeight: bodyHeight } : undefined}
      >
        <Table>
          <TableHeader className={cn('bg-gray-100', bodyHeight && 'sticky top-0 z-10')}>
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
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={row.getIsSelected() && 'selected'}
                  className={cn((onRowDoubleClick || onRowClick) ? 'cursor-pointer' : undefined, rowClassName?.(row.original))}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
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
              <TableRow>
                <TableCell colSpan={columns.length} className="h-24 text-center">
                  결과가 없습니다.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {!hidePagination && (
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