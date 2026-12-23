import * as React from 'react';
import { FilePenLine } from 'lucide-react';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import type {
  DocumentTemplateListResponse,
  DocumentTemplateResponse,
} from '@publix/dtp-dto';
import {
  Button,
  ContextMenuItem,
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
import type { TitleListResponse } from '@/lib/list-responses';
import { buildDocumentTemplateListQuery } from '@/lib/template-list-query';
import { createColumns } from './columns';
import { DocumentTemplateMetadataDialog } from './document-template-dialog';
import { TemplateCreateActions } from './template-create-actions';

export type DocumentTemplateListDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenTemplateEditor: (template: DocumentTemplateResponse) => void;
  initialTitleUid?: string;
};

/**
 * Renders the document template catalog inside a modal dialog.
 *
 * Preserves the former catalog page behavior: server-side paginated table,
 * debounced search, title scope filter, create actions, metadata edit dialog,
 * and delete confirmation via the row context menu.
 *
 * @param props - Dialog state, editor navigation callback, and optional title scope.
 * @returns The document template list dialog element.
 * @throws This component does not throw; fetch errors are rendered inline.
 */
export const DocumentTemplateListDialog = ({
  open,
  onOpenChange,
  onOpenTemplateEditor,
  initialTitleUid,
}: DocumentTemplateListDialogProps): React.ReactElement => {
  const [search, setSearch] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(20);
  const [titleUid, setTitleUid] = React.useState<string | undefined>(initialTitleUid);
  const [data, setData] = React.useState<DocumentTemplateListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [titleNames, setTitleNames] = React.useState<Map<string, string>>(new Map());
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [editing, setEditing] = React.useState<DocumentTemplateResponse | undefined>(undefined);
  const listSeqRef = React.useRef(0);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      setSearch(debouncedValue);
      setPage(1);
    },
  });

  React.useEffect(() => {
    setTitleUid(initialTitleUid);
    setPage(1);
  }, [initialTitleUid]);

  const refreshData = React.useCallback(async (): Promise<void> => {
    const seq = ++listSeqRef.current;
    try {
      setError(null);
      const qs = buildDocumentTemplateListQuery({
        search,
        page,
        limit,
        ...(titleUid !== undefined && { titleUid }),
      });
      const result = await fetchApi<DocumentTemplateListResponse>(`/document-templates${qs}`);
      if (seq === listSeqRef.current && result) setData(result);
    } catch (err) {
      if (seq === listSeqRef.current) {
        setError(getErrorMessage(err, '문서 템플릿 목록을 불러올 수 없습니다.'));
      }
    }
  }, [page, limit, search, titleUid]);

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
        setError((prev) => prev ?? getErrorMessage(err, '출판물을 불러올 수 없습니다.'));
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleEdit = React.useCallback((template: DocumentTemplateResponse): void => {
    setEditing(template);
  }, []);

  const columns = React.useMemo(
    () => createColumns({ titleLabel: (uid) => titleNames.get(uid) }),
    [titleNames],
  );

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<DocumentTemplateResponse>({
    subject: '문서 템플릿',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    editLabel: '정보 수정',
    onEdit: handleEdit,
    onDelete: async (template) => {
      try {
        await fetchApi(`/document-templates/${encodeURIComponent(template.uid)}`, {
          method: 'DELETE',
        });
        await refreshData();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'TEMPLATE_IN_USE') {
          throw new Error('북 구성 템플릿에서 사용 중이므로 삭제할 수 없습니다.');
        }
        throw new Error(getErrorMessage(err, '문서 템플릿 삭제에 실패했습니다.'));
      }
    },
    extraItems: (template) => (
      <ContextMenuItem onClick={() => onOpenTemplateEditor(template)}>
        <FilePenLine className="mr-2 h-4 w-4" />
        템플릿 편집
      </ContextMenuItem>
    ),
  });

  const titleOptions = React.useMemo(
    () => Array.from(titleNames.entries()).map(([uid, name]) => ({ uid, name })),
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

  const handleClearTitleScope = React.useCallback((): void => {
    setTitleUid(undefined);
    setSearch('');
    setPage(1);
    setLimit(20);
  }, []);

  const scopedTitleName = titleUid !== undefined ? (titleNames.get(titleUid) ?? titleUid) : '';

  const handleClose = React.useCallback(
    (nextOpen: boolean): void => {
      if (!nextOpen) setEditing(undefined);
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
            <div className="flex items-center gap-3">
              <DialogTitle>문서 템플릿</DialogTitle>
              {titleUid !== undefined && (
                <>
                  <span
                    data-template-title-scope
                    className="rounded border px-2 py-0.5 text-xs text-muted-foreground"
                  >
                    출판물: {scopedTitleName} 범위
                  </span>
                  <Button size="sm" variant="outline" onClick={handleClearTitleScope}>
                    전체 보기
                  </Button>
                </>
              )}
            </div>
            <DialogDescription>
              문서 템플릿을 관리하고 새 템플릿을 만듭니다.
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
                      placeholder="문서 템플릿명으로 검색..."
                      value={inputValue}
                      onChange={(event) => setInputValue(event.target.value)}
                      className="max-w-52"
                    />
                    <div className="ml-auto">
                      <TemplateCreateActions
                        titles={titleOptions}
                        onCreated={() => void refreshData()}
                        onOpenTemplateEditor={onOpenTemplateEditor}
                      />
                    </div>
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
      <DocumentTemplateMetadataDialog
        open={editing !== undefined}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEditing(undefined);
        }}
        template={editing}
        titleLabel={(uid) => titleNames.get(uid)}
        onSaved={() => void refreshData()}
        onDeleted={() => void refreshData()}
      />
    </>
  );
};
