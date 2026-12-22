import * as React from 'react';
import { fetchApi, getErrorMessage } from '@publix/core';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@publix/ui';

type PreviewDocument = {
  documentUid: string;
  title: string;
};

type ReorderPreviewDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookUid: string;
  documents: readonly PreviewDocument[];
  orderedDocUids: readonly string[];
  onReordered: () => Promise<void> | void;
};

/**
 * Shows the current vs proposed document order and applies the reorder on confirmation.
 *
 * Confirmation calls `PATCH /books/:uid/documents/reorder` with the full ordered
 * document UID list, then invokes `onReordered` so the caller can refetch the book detail.
 * Cancellation sends no request and leaves the book unchanged.
 *
 * @param props - Dialog state, target book, current documents, proposed order, and callback.
 * @returns The preview dialog element.
 * @throws This component does not throw; submit errors are reported via toast.
 *
 * @example
 * ```tsx
 * <ReorderPreviewDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   bookUid={book.uid}
 *   documents={documents}
 *   orderedDocUids={orderedDocUids}
 *   onReordered={refreshBook}
 * />
 * ```
 */
export const ReorderPreviewDialog = ({
  open,
  onOpenChange,
  bookUid,
  documents,
  orderedDocUids,
  onReordered,
}: ReorderPreviewDialogProps): React.ReactElement => {
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) setSubmitting(false);
  }, [open]);

  const documentByUid = React.useMemo(
    () => new Map(documents.map((doc) => [doc.documentUid, doc])),
    [documents],
  );
  const oldIndexByUid = React.useMemo(
    () => new Map(documents.map((doc, index) => [doc.documentUid, index])),
    [documents],
  );
  const newOrderDocuments = orderedDocUids
    .map((uid) => documentByUid.get(uid))
    .filter((doc): doc is PreviewDocument => doc !== undefined);

  const handleConfirm = React.useCallback(async (): Promise<void> => {
    setSubmitting(true);
    try {
      await fetchApi(`/books/${encodeURIComponent(bookUid)}/documents/reorder`, {
        method: 'PATCH',
        body: JSON.stringify({ orderedDocUids }),
      });
      await onReordered();
      onOpenChange(false);
    } catch (err) {
      toast.add({
        type: 'error',
        description: getErrorMessage(err, '북 구성 순서를 적용하지 못했습니다.'),
      });
    } finally {
      setSubmitting(false);
    }
  }, [bookUid, onOpenChange, onReordered, orderedDocUids]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>북 구성 순서 재적용</DialogTitle>
          <DialogDescription>
            북 구성 템플릿의 슬롯 순서로 북 문서를 재정렬합니다.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4 py-2 text-sm">
          <div>
            <h4 className="mb-1 font-medium">현재 순서</h4>
            <ol className="list-decimal space-y-1 pl-5">
              {documents.map((doc) => (
                <li key={doc.documentUid}>{doc.title}</li>
              ))}
            </ol>
          </div>
          <div>
            <h4 className="mb-1 font-medium">새 순서</h4>
            <ol className="list-decimal space-y-1 pl-5">
              {newOrderDocuments.map((doc, index) => {
                const moved = oldIndexByUid.get(doc.documentUid) !== index;
                return (
                  <li key={doc.documentUid}>
                    {doc.title}
                    {moved && (
                      <span className="ml-1.5 rounded border px-1 text-xs text-muted-foreground">
                        이동
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? '적용 중...' : '확인'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
