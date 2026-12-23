import * as React from 'react';
import { buildQueryString, fetchApi } from '@publix/core';
import type {
  BookCompositionListResponse,
  BookCompositionResponse,
} from '@publix/dtp-dto';
import {
  Button,
  DataTable,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  useCrudRowMenu,
  useDebouncedSearch,
  type OnChangeFn,
  type SortingState,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import type { TitleListResponse } from '@/lib/list-responses';
import { BookCompositionDialog } from './book-composition-dialog';
import { createBookCompositionColumns } from './columns';

export type BookCompositionListDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Renders the book composition template list inside a modal dialog.
 *
 * Preserves the former list page behavior: server-side paginated table,
 * debounced search, create/edit dialog, and delete confirmation via the row
 * context menu.
 *
 * @param props - Dialog state.
 * @returns The book composition list dialog element.
 * @throws This component does not throw; fetch errors are rendered inline.
 */
export const BookCompositionListDialog = ({
  open,
  onOpenChange,
}: BookCompositionListDialogProps): React.ReactElement => {
  const [search, setSearch] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(20);
  const [data, setData] = React.useState<BookCompositionListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [titleNames, setTitleNames] = React.useState<Map<string, string>>(new Map());
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<BookCompositionResponse | undefined>(undefined);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      setSearch(debouncedValue);
      setPage(1);
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({ page, limit, search: search || undefined });
      const result = await fetchApi<BookCompositionListResponse>(`/book-compositions${qs}`);
      if (result) setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '북 구성 템플릿 목록을 불러올 수 없습니다.');
    }
  }, [page, limit, search]);

  React.useEffect(() => {
    if (!open) return;
    void refreshData();
  }, [open, refreshData]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetchApi<TitleListResponse>('/titles?mine=true')
      .then((result) => {
        if (cancelled || !result) return;
        setTitleNames(new Map(result.items.map((title) => [title.uid, title.name])));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '출판물을 불러올 수 없습니다.');
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const columns = React.useMemo(
    () =>
      createBookCompositionColumns({
        titleLabel: (uid) => titleNames.get(uid),
      }),
    [titleNames],
  );

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      setPage(next + 1);
    },
    [page],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      setLimit(next);
      setPage(1);
    },
    [limit],
  );

  const handleEdit = React.useCallback((composition: BookCompositionResponse): void => {
    setEditing(composition);
    setDialogOpen(true);
  }, []);

  const handleCreate = React.useCallback((): void => {
    setEditing(undefined);
    setDialogOpen(true);
  }, []);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<BookCompositionResponse>({
    subject: '북 구성 템플릿',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: handleEdit,
    onDelete: async (composition) => {
      await fetchApi(`/book-compositions/${encodeURIComponent(composition.uid)}`, {
        method: 'DELETE',
      });
      await refreshData();
    },
  });

  const handleClose = React.useCallback(
    (nextOpen: boolean): void => {
      if (!nextOpen) {
        setDialogOpen(false);
        setEditing(undefined);
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange],
  );

  return (
    <>
      <Dialog open={open} onOpenChange={handleClose} disablePointerDismissal>
        <DialogContent
          className="flex h-[80svh] w-[min(96rem,92vw)] flex-col gap-0 p-0 sm:max-w-5xl"
          showCloseButton={false}
        >
          <DialogHeader className="shrink-0 border-b px-4 py-2">
            <DialogTitle>북 구성 템플릿</DialogTitle>
            <DialogDescription>
              문서 템플릿을 순서대로 묶은 북 구성을 관리합니다.
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4">
            {error !== null && (
              <div
                role="alert"
                className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              >
                {error}
              </div>
            )}
            {contextMenuWrapper((onRowContextMenu) => (
              <DataTable
                columns={columns}
                data={data.items}
                serverSide
                total={data.total}
                pageCount={pageCount}
                sorting={sorting}
                onSortingChange={setSorting}
                pageIndex={page - 1}
                onPageIndexChange={handlePageIndexChange}
                pageSize={limit}
                onPageSizeChange={handlePageSizeChange}
                onRowDoubleClick={handleEdit}
                onRowContextMenu={onRowContextMenu}
                toolbar={() => (
                  <div className="flex items-center gap-2">
                    <Input
                      placeholder="북 구성 템플릿명으로 검색..."
                      value={inputValue}
                      onChange={(event) => setInputValue(event.target.value)}
                      className="max-w-52"
                    />
                    <Button className="ml-auto" onClick={handleCreate}>
                      <Plus />
                      북 구성 템플릿 추가
                    </Button>
                  </div>
                )}
              />
            ))}
          </div>
          <DialogFooter className="shrink-0 border-t px-4 py-2">
            <DialogClose render={<Button variant="outline" />}>닫기</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {deleteConfirmDialog}
      <BookCompositionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        composition={editing}
      />
    </>
  );
};
