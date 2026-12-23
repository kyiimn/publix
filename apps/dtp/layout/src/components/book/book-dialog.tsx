import * as React from 'react';
import { z } from 'zod';
import type {
  BookDetailResponse,
  BookSummaryResponse,
  EditionResponse,
} from '@publix/dtp-dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  toast,
} from '@publix/ui';

const bookFormSchema = z.object({
  editionUid: z.string().uuid('발행본을 선택하세요'),
  name: z.string().trim().min(1, '북 이름을 입력하세요').max(200, '북 이름은 200자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다'),
});

export type BookFormData = z.infer<typeof bookFormSchema>;

type BookDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  book?: BookSummaryResponse | undefined;
  editions: EditionResponse[];
  defaultEditionUid?: string | undefined;
  onLoadData: (uid: string) => Promise<BookDetailResponse>;
  onSubmit: (
    data: BookFormData,
    isEdit: boolean,
    bookUid: string | undefined,
    version: number | null,
  ) => Promise<void>;
  onDelete: (bookUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for a book.
 *
 * On create the target edition is fixed when `defaultEditionUid` is supplied and
 * selectable otherwise; on edit the edition is fixed and the name/description are
 * editable.
 *
 * @param props - Dialog state, edition list, target book, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <BookDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   editions={editions} book={editing} onLoadData={loadBook}
 *   onSubmit={saveBook} onDelete={deleteBook} />
 * ```
 */
export const BookDialog = ({
  open,
  onOpenChange,
  onSaved,
  book,
  editions,
  defaultEditionUid,
  onLoadData,
  onSubmit,
  onDelete,
}: BookDialogProps): React.ReactElement => {
  const isEdit = book !== undefined;
  const editionFixed = isEdit || (defaultEditionUid !== undefined && defaultEditionUid !== '');

  const [form, setForm] = React.useState<BookFormData>({
    editionUid: '',
    name: '',
    description: '',
  });
  const [version, setVersion] = React.useState<number | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (book) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(book.uid);
          setVersion(fresh.version);
          setForm({
            editionUid: fresh.editionUid,
            name: fresh.name,
            description: fresh.description ?? '',
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          toast.add({ type: 'error', description: message });
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setVersion(null);
      setForm({ editionUid: defaultEditionUid ?? '', name: '', description: '' });
    }
    setFieldErrors({});
    setSubmitting(false);
  }, [open, book, defaultEditionUid, onLoadData]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const parsed = bookFormSchema.safeParse(form);
      if (!parsed.success) {
        setFieldErrors(parsed.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setSubmitting(true);
      try {
        await onSubmit(parsed.data, isEdit, book?.uid, isEdit ? version : null);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        toast.add({ type: 'error', description: message });
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, book, version, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!book) return;
    setSubmitting(true);
    try {
      await onDelete(book.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
      toast.add({ type: 'error', description: message });
    } finally {
      setSubmitting(false);
    }
  }, [book, onDelete, onOpenChange, onSaved]);

  const selectedEditionName =
    editions.find((edition) => edition.uid === form.editionUid)?.name ?? '발행본을 선택하세요';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen, eventDetails) => {
          if (
            nextOpen ||
            (!submitting &&
              (eventDetails.reason === 'close-press' || eventDetails.reason === 'escape-key'))
          ) {
            onOpenChange(nextOpen);
          }
        }}
        disablePointerDismissal
      >
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '북 수정' : '북 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? '북 이름과 설명을 수정합니다.'
                : '발행본 아래에 새 북을 생성합니다. 문서는 북에서 추가합니다.'}
            </DialogDescription>
          </DialogHeader>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              불러오는 중...
            </div>
          ) : (
            <form id="book-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="book-edition">
                  발행본 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={form.editionUid === '' ? null : form.editionUid}
                  onValueChange={(value) => {
                    if (!editionFixed && value !== null) {
                      setForm((prev) => ({ ...prev, editionUid: value }));
                    }
                  }}
                >
                  <SelectTrigger id="book-edition" className="w-full" disabled={editionFixed}>
                    <SelectValue placeholder="발행본을 선택하세요">
                      {selectedEditionName}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {editions.map((edition) => (
                      <SelectItem key={edition.uid} value={edition.uid}>
                        {edition.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.editionUid && (
                  <p className="text-sm text-destructive">{fieldErrors.editionUid.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="book-name">
                  북 이름 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="book-name"
                  value={form.name}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="북 이름을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="book-description">설명</Label>
                <Textarea
                  id="book-description"
                  value={form.description}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, description: event.target.value }))
                  }
                  placeholder="북에 대한 설명을 입력하세요"
                />
                {fieldErrors.description && (
                  <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
                )}
              </div>
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setDeleteAlertOpen(true)}
                disabled={submitting}
                className="mr-auto"
              >
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button
              type="submit"
              form="book-form"
              disabled={submitting || loading || (isEdit && version === null)}
            >
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && book && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>북 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{book.name}&quot; 북을 삭제하시겠습니까? 북의 문서 목록 연결만 해제되며
                문서 자체는 유지됩니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => void handleDelete()}
                disabled={submitting}
              >
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
