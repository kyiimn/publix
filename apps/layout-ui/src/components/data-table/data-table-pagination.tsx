import { type Table } from '@tanstack/react-table';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface DataTablePaginationProps<TData> {
  table: Table<TData>;
  serverSide?: boolean;
  total?: number | undefined;
  pageCount?: number | undefined;
}

interface PageSizeSelectProps<TData> {
  table: Table<TData>;
}

function PageSizeSelect<TData>({ table }: PageSizeSelectProps<TData>): React.ReactElement {
  const pageSizeItems = [10, 20, 25, 30, 40, 50].map((pageSize) => ({
    value: `${pageSize}`,
    label: `${pageSize}`,
  }));

  return (
    <Select
      value={`${table.getState().pagination.pageSize}`}
      onValueChange={(value) => {
        table.setPageSize(Number(value));
      }}
      items={pageSizeItems}
    >
      <SelectTrigger className="h-8 w-[70px]">
        <SelectValue placeholder={`${table.getState().pagination.pageSize}`} />
      </SelectTrigger>
      <SelectContent side="top">
        {pageSizeItems.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function DataTablePagination<TData>({
  table,
  serverSide = false,
  total,
  pageCount,
}: DataTablePaginationProps<TData>): React.ReactElement {
  const displayPageCount = serverSide ? (pageCount ?? 0) : table.getPageCount();

  return (
    <div className="flex items-center justify-between px-2">
      <div className="flex-1 text-sm text-muted-foreground">
        {serverSide
          ? `전체 ${total ?? 0}개`
          : `${table.getFilteredSelectedRowModel().rows.length} / ${table.getFilteredRowModel().rows.length} 행 선택`}
      </div>
      <div className="flex items-center space-x-6 lg:space-x-8">
        <div className="flex items-center space-x-2">
          <p className="text-sm font-medium">행 수</p>
          <PageSizeSelect table={table} />
        </div>
        <div className="flex w-[100px] items-center justify-center text-sm font-medium">
          {table.getState().pagination.pageIndex + 1} / {displayPageCount} 페이지
        </div>
        <div className="flex items-center space-x-2">
          <Button
            variant="outline"
            size="icon"
            className="hidden size-8 lg:flex"
            onClick={() => table.setPageIndex(0)}
            disabled={!table.getCanPreviousPage()}
          >
            <span className="sr-only">첫 페이지</span>
            <ChevronsLeft />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
          >
            <span className="sr-only">이전 페이지</span>
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
          >
            <span className="sr-only">다음 페이지</span>
            <ChevronRight />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="hidden size-8 lg:flex"
            onClick={() => table.setPageIndex(displayPageCount - 1)}
            disabled={!table.getCanNextPage()}
          >
            <span className="sr-only">마지막 페이지</span>
            <ChevronsRight />
          </Button>
        </div>
      </div>
    </div>
  );
}