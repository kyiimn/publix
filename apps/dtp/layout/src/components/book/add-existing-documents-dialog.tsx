import * as React from 'react';
import { getErrorMessage } from '@publix/core';
import type { DocumentResponse } from '@publix/dtp-dto';
import {
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  toast,
} from '@publix/ui';

type AddExistingDocumentsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editionDocuments: DocumentResponse[];
  existingDocUids: ReadonlySet<string>;
  loading?: boolean;
  onSubmit: (documentUids: string[]) => Promise<void>;
};

/**
 * Renders a selection dialog for attaching existing edition documents to a book.
 *
 * Documents already linked to the target book are excluded from the candidate
 * list. The submitted UID list follows the candidate list order regardless of
 * the order in which checkboxes were toggled.
 *
 * @param props - Dialog state, edition documents, existing book link UIDs, and submit handler.
 * @returns The dialog element.
 * @throws This component does not throw; submit errors are reported via toast.
 *
 * @example
 * ```tsx
 * <AddExistingDocumentsDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   editionDocuments={documents}
 *   existingDocUids={linkedUids}
 *   onSubmit={addDocuments}
 * />
 * ```
 */
export const AddExistingDocumentsDialog = ({
  open,
  onOpenChange,
  editionDocuments,
  existingDocUids,
  loading = false,
  onSubmit,
}: AddExistingDocumentsDialogProps): React.ReactElement => {
  const [selectedDocUids, setSelectedDocUids] = React.useState<ReadonlySet<string>>(new Set());
  const [submitting, setSubmitting] = React.useState(false);

  const candidates = React.useMemo(
    () => editionDocuments.filter((doc) => !existingDocUids.has(doc.uid)),
    [editionDocuments, existingDocUids],
  );

  React.useEffect(() => {
    if (!open) return;
    setSelectedDocUids(new Set());
    setSubmitting(false);
  }, [open]);

  const orderedSelected = React.useMemo(
    () => candidates.filter((doc) => selectedDocUids.has(doc.uid)).map((doc) => doc.uid),
    [candidates, selectedDocUids],
  );

  const handleToggle = React.useCallback((uid: string, checked: boolean): void => {
    setSelectedDocUids((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(uid);
      } else {
        next.delete(uid);
      }
      return next;
    });
  }, []);

  const handleSubmit = React.useCallback(async (): Promise<void> => {
    if (orderedSelected.length === 0) return;
    setSubmitting(true);
    try {
      await onSubmit(orderedSelected);
      onOpenChange(false);
    } catch (err) {
      toast.add({
        type: 'error',
        description: getErrorMessage(err, '문서를 추가할 수 없습니다.'),
      });
    } finally {
      setSubmitting(false);
    }
  }, [onOpenChange, onSubmit, orderedSelected]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>북 문서 추가</DialogTitle>
          <DialogDescription>
            발행본의 기존 문서 중 북에 추가할 문서를 선택하세요.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-72 overflow-auto py-2">
          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              북 정보를 불러오는 중…
            </p>
          ) : candidates.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              추가할 수 있는 문서가 없습니다.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {candidates.map((doc) => {
                const checked = selectedDocUids.has(doc.uid);
                const checkboxId = `add-existing-document-${doc.uid}`;
                return (
                  <li key={doc.uid} className="flex items-center gap-2">
                    <Checkbox
                      id={checkboxId}
                      checked={checked}
                      onCheckedChange={(value) => handleToggle(doc.uid, value === true)}
                    />
                    <Label htmlFor={checkboxId} className="cursor-pointer">
                      {doc.title}
                    </Label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button
            type="button"
            disabled={loading || orderedSelected.length === 0 || submitting}
            onClick={() => void handleSubmit()}
          >
            {submitting ? '추가 중...' : '추가'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
