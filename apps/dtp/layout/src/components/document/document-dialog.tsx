import * as React from 'react';
import { z } from 'zod';
import type {
  DocumentResponse,
  DocumentTemplateResponse,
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
  toast,
} from '@publix/ui';
import { CreateTemplateFromSpecDialogs } from '@/components/template';

const documentFormSchema = z.object({
  editionUid: z.string().uuid('발행본를 선택하세요'),
  title: z.string().trim().min(1, '문서명을 입력하세요').max(200, '문서명은 200자 이하여야 합니다'),
  documentTemplateUid: z.string(),
});

export type DocumentFormData = z.infer<typeof documentFormSchema>;

type DocumentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  document?: DocumentResponse | undefined;
  editions: EditionResponse[];
  defaultEditionUid?: string;
  templates?: DocumentTemplateResponse[];
  onLoadData: (uid: string) => Promise<DocumentResponse>;
  onSubmit: (data: DocumentFormData, isEdit: boolean, documentUid?: string) => Promise<void>;
  onDelete: (documentUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for a document.
 *
 * On create the target edition is fixed when `defaultEditionUid` is supplied and
 * selectable otherwise; on edit the edition is fixed and the document title is
 * editable.
 *
 * @param props - Dialog state, edition list, target document, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <DocumentDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   editions={editions} document={editing} onLoadData={loadDocument}
 *   onSubmit={saveDocument} onDelete={deleteDocument} />
 * ```
 */
export function DocumentDialog({
  open,
  onOpenChange,
  onSaved,
  document,
  editions,
  defaultEditionUid,
  templates = [],
  onLoadData,
  onSubmit,
  onDelete,
}: DocumentDialogProps): React.ReactElement {
  const isEdit = document !== undefined;
  const editionFixed = isEdit || (defaultEditionUid !== undefined && defaultEditionUid !== '');

  const [form, setForm] = React.useState<DocumentFormData>({
    editionUid: '',
    title: '',
    documentTemplateUid: '',
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [createdTemplates, setCreatedTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [specOpen, setSpecOpen] = React.useState(false);

  const displayTemplates = React.useMemo(() => {
    const seen = new Set<string>();
    const merged: DocumentTemplateResponse[] = [];
    for (const template of [...templates, ...createdTemplates]) {
      if (seen.has(template.uid)) continue;
      seen.add(template.uid);
      merged.push(template);
    }
    return merged;
  }, [templates, createdTemplates]);

  React.useEffect(() => {
    if (!open) return;
    setCreatedTemplates([]);
    setSpecOpen(false);
    if (document) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(document.uid);
          setForm({ editionUid: fresh.editionUid, title: fresh.title, documentTemplateUid: '' });
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          toast.add({ type: 'error', description: message });
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({ editionUid: defaultEditionUid ?? '', title: '', documentTemplateUid: '' });
    }
    setFieldErrors({});
    setSubmitting(false);
  }, [open, document, defaultEditionUid, onLoadData]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const parsed = documentFormSchema.safeParse(form);
      if (!parsed.success) {
        setFieldErrors(parsed.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      if (!isEdit && parsed.data.documentTemplateUid.trim() === '') {
        setFieldErrors({
          documentTemplateUid: ['문서 템플릿을 선택하거나 새 용지 규격으로 만드세요.'],
        });
        return;
      }
      setFieldErrors({});
      setSubmitting(true);
      try {
        await onSubmit(parsed.data, isEdit, document?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        toast.add({ type: 'error', description: message });
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, document, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!document) return;
    setSubmitting(true);
    try {
      await onDelete(document.uid);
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
  }, [document, onDelete, onOpenChange, onSaved]);

  const selectedEdition = editions.find((edition) => edition.uid === form.editionUid);
  const selectedEditionName = selectedEdition?.name ?? '발행본를 선택하세요';
  const selectedTemplateName =
    displayTemplates.find((template) => template.uid === form.documentTemplateUid)?.name ??
    '문서 템플릿을 선택하세요';
  const specTitleUid = selectedEdition?.titleUid ?? editions[0]?.titleUid ?? '';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen, eventDetails) => {
          if (nextOpen || eventDetails.reason === 'close-press') {
            onOpenChange(nextOpen);
          }
        }}
        disablePointerDismissal
      >
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '문서 수정' : '문서 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? '문서명을 수정합니다.'
                : '발행본 아래에 새 문서를 생성합니다. 내용은 편집기에서 작성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              불러오는 중...
            </div>
          ) : (
            <form id="document-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="document-edition">발행본</Label>
                <Select
                  value={form.editionUid === '' ? null : form.editionUid}
                  onValueChange={(value) => {
                    if (!editionFixed && value !== null) {
                      setForm((prev) => ({ ...prev, editionUid: value }));
                    }
                  }}
                >
                  <SelectTrigger id="document-edition" className="w-full" disabled={editionFixed}>
                    <SelectValue placeholder="발행본를 선택하세요">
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
              {!isEdit && (
                <div className="grid gap-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="document-template">
                      문서 템플릿 <span className="text-destructive">*</span>
                    </Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setSpecOpen(true)}
                    >
                      새 용지 규격으로 만들기
                    </Button>
                  </div>
                  <Select
                    value={form.documentTemplateUid === '' ? null : form.documentTemplateUid}
                    onValueChange={(value) => {
                      if (value === null) return;
                      setForm((prev) => ({ ...prev, documentTemplateUid: value }));
                    }}
                  >
                    <SelectTrigger id="document-template" className="w-full">
                      <SelectValue placeholder="문서 템플릿을 선택하세요">
                        {selectedTemplateName}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {displayTemplates.map((template) => (
                        <SelectItem key={template.uid} value={template.uid}>
                          {template.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {form.documentTemplateUid !== '' && (
                    <p className="text-xs text-muted-foreground">
                      규격: 이 템플릿 ({selectedTemplateName})
                    </p>
                  )}
                  {fieldErrors.documentTemplateUid && (
                    <p className="text-sm text-destructive">
                      {fieldErrors.documentTemplateUid.join(', ')}
                    </p>
                  )}
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="document-title">
                  문서명 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="document-title"
                  value={form.title}
                  onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                  placeholder="문서명을 입력하세요"
                />
                {fieldErrors.title && (
                  <p className="text-sm text-destructive">{fieldErrors.title.join(', ')}</p>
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
            <Button type="submit" form="document-form" disabled={submitting || loading}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && document && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>문서 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{document.title}&quot; 문서를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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
      <CreateTemplateFromSpecDialogs
        specOpen={specOpen}
        onSpecOpenChange={setSpecOpen}
        titleUid={specTitleUid}
        defaultScope="title"
        onCreated={(template) => {
          setCreatedTemplates((prev) => [...prev, template]);
          setForm((prev) => ({ ...prev, documentTemplateUid: template.uid }));
        }}
      />
    </>
  );
}
