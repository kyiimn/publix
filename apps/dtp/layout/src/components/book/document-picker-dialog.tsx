import * as React from 'react';
import type { DocumentListResponse, DocumentResponse } from '@publix/dtp-dto';
import { fetchApi, buildQueryString } from '@publix/core';
import {
  Button,
  DataTable,
  DataTableColumnHeader,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type ColumnDef,
} from '@publix/ui';
import type { BookDocumentEntry } from 'layout-element/react';

const PICKER_PAGE_SIZE = 100;

const pickerColumns: ColumnDef<DocumentResponse>[] = [
  {
    accessorKey: 'title',
    header: ({ column }) => <DataTableColumnHeader column={column} title="문서명" />,
    enableSorting: false,
  },
];

export type DocumentPickerHandle = {
  pickDocumentsToAdd: () => Promise<BookDocumentEntry[] | null>;
  pickerElement: React.ReactElement;
};

/**
 * Provides the BookPane "문서 추가" flow: an imperative picker over the
 * edition's documents plus the dialog element to mount in the host tree.
 *
 * `pickDocumentsToAdd` opens the dialog and resolves with the selected
 * `BookDocumentEntry[]`, or `null` when the user cancels.
 *
 * @param editionUid - Edition whose documents the picker lists.
 * @returns The picker trigger and the dialog element to render.
 * @throws This hook does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * const { pickDocumentsToAdd, pickerElement } = useDocumentPicker(edition.uid);
 * // ...mount pickerElement, then pass pickDocumentsToAdd to the book adapter.
 * ```
 */
export const useDocumentPicker = (editionUid: string): DocumentPickerHandle => {
  const [open, setOpen] = React.useState(false);
  const [documents, setDocuments] = React.useState<DocumentResponse[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [rowSelection, setRowSelection] = React.useState<Record<string, boolean>>({});
  const resolveRef = React.useRef<((entries: BookDocumentEntry[] | null) => void) | null>(null);

  const resolveOnce = React.useCallback((entries: BookDocumentEntry[] | null): void => {
    resolveRef.current?.(entries);
    resolveRef.current = null;
  }, []);

  const pickDocumentsToAdd = React.useCallback((): Promise<BookDocumentEntry[] | null> => {
    return new Promise<BookDocumentEntry[] | null>((resolve) => {
      resolveRef.current = resolve;
      setRowSelection({});
      setError(null);
      setOpen(true);
    });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const result = await fetchApi<DocumentListResponse>(
          `/documents${buildQueryString({ editionUid, limit: PICKER_PAGE_SIZE })}`,
        );
        if (!cancelled) setDocuments(result?.items ?? []);
      } catch {
        if (!cancelled) setError('문서 목록을 불러올 수 없습니다.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, editionUid]);

  const handleConfirm = React.useCallback((): void => {
    const selected = documents.filter((doc) => rowSelection[doc.uid] === true);
    resolveOnce(
      selected.map((doc) => ({ id: doc.uid, title: doc.title, sourceRef: doc.uid })),
    );
    setOpen(false);
  }, [documents, rowSelection, resolveOnce]);

  const handleCancel = React.useCallback((): void => {
    resolveOnce(null);
    setOpen(false);
  }, [resolveOnce]);

  const selectedCount = React.useMemo(
    () => Object.values(rowSelection).filter(Boolean).length,
    [rowSelection],
  );

  const pickerElement = (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleCancel();
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-lg" disablePointerDismissal>
        <DialogHeader>
          <DialogTitle>문서 추가</DialogTitle>
          <DialogDescription>
            북에 추가할 문서를 선택하세요. {selectedCount > 0 && `(${selectedCount}개 선택됨)`}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div
            role="alert"
            className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        <div className="max-h-80">
          <DataTable
            columns={pickerColumns}
            data={documents}
            enableRowSelection
            rowSelection={rowSelection}
            onRowSelectionChange={setRowSelection}
            hidePagination
            toolbar={() =>
              loading ? (
                <div className="flex items-center justify-center py-4 text-muted-foreground">
                  불러오는 중...
                </div>
              ) : null
            }
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleCancel}>
            취소
          </Button>
          <Button onClick={handleConfirm} disabled={loading || selectedCount === 0}>
            추가
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { pickDocumentsToAdd, pickerElement };
};
