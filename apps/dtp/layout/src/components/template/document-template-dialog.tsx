import * as React from 'react';
import { z } from 'zod';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import type {
  DocumentTemplateResponse,
  UpdateDocumentTemplateRequest,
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
  UnitInput,
} from '@publix/ui';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import { formatTemplateScope } from './columns';

const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 4096;
const TEMPLATE_IN_USE_MESSAGE = '구성 템플릿에서 사용 중이므로 삭제할 수 없습니다.';

const metadataFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '템플릿 이름을 입력하세요.')
    .max(MAX_NAME_LENGTH, `템플릿 이름은 ${String(MAX_NAME_LENGTH)}자 이하여야 합니다.`),
  description: z
    .string()
    .max(MAX_DESCRIPTION_LENGTH, `설명은 ${String(MAX_DESCRIPTION_LENGTH)}자 이하여야 합니다.`),
  sort: z.coerce.number().int('정렬은 정수여야 합니다.'),
  isUse: z.boolean(),
});

type MetadataForm = {
  name: string;
  description: string;
  sort: string;
  isUse: boolean;
};

type MetadataFieldErrors = {
  name?: string;
  description?: string;
  sort?: string;
};

export type DocumentTemplateMetadataDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  template: DocumentTemplateResponse | undefined;
  onSaved: (updated: DocumentTemplateResponse) => void;
  onDeleted?: () => void;
  titleLabel?: (uid: string) => string | undefined;
};

/**
 * Renders the document template metadata edit dialog (`PATCH /document-templates/:uid`).
 *
 * The scope (`업체 공용` / `출판물: <name>`) is read-only; only name, description,
 * sort, and use flag are editable.
 *
 * @param props - Dialog state, target template, saved callback, and title label lookup.
 * @returns The metadata dialog element.
 * @throws This component does not throw; request errors are rendered inline.
 *
 * @example
 * ```tsx
 * <DocumentTemplateMetadataDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   template={editing}
 *   onSaved={refreshData}
 * />
 * ```
 */
export const DocumentTemplateMetadataDialog = ({
  open,
  onOpenChange,
  template,
  onSaved,
  onDeleted,
  titleLabel,
}: DocumentTemplateMetadataDialogProps): React.ReactElement => {
  const [form, setForm] = React.useState<MetadataForm>({
    name: '',
    description: '',
    sort: '0',
    isUse: true,
  });
  const [fieldErrors, setFieldErrors] = React.useState<MetadataFieldErrors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const wasOpenRef = React.useRef(false);
  const lastTemplateUidRef = React.useRef<string | undefined>(undefined);

  React.useEffect(() => {
    const templateUid = template?.uid;
    const justOpened = open && !wasOpenRef.current;
    const templateChanged = open && templateUid !== lastTemplateUidRef.current;
    wasOpenRef.current = open;
    lastTemplateUidRef.current = templateUid;
    if (!justOpened && !templateChanged) return;
    setForm({
      name: template?.name ?? '',
      description: template?.description ?? '',
      sort: template !== undefined ? String(template.sort) : '0',
      isUse: template?.isUse ?? true,
    });
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
    setDeleteOpen(false);
  }, [open, template]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (template === undefined) return;
      const parsed = metadataFormSchema.safeParse({
        name: form.name,
        description: form.description,
        sort: form.sort,
        isUse: form.isUse,
      });
      if (!parsed.success) {
        const flat = parsed.error.flatten().fieldErrors;
        setFieldErrors({
          ...(flat.name !== undefined && { name: flat.name[0] }),
          ...(flat.description !== undefined && { description: flat.description[0] }),
          ...(flat.sort !== undefined && { sort: flat.sort[0] }),
        });
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        const trimmedDescription = parsed.data.description.trim();
        const payload: UpdateDocumentTemplateRequest = {
          name: parsed.data.name,
          description: trimmedDescription === '' ? null : trimmedDescription,
          sort: parsed.data.sort,
          isUse: parsed.data.isUse,
        };
        const updated = await fetchApi<DocumentTemplateResponse>(
          `/document-templates/${encodeURIComponent(template.uid)}`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          },
        );
        if (updated !== undefined) onSaved(updated);
        onOpenChange(false);
      } catch (err) {
        setError(resolveSubmitError(err, '문서 템플릿 저장에 실패했습니다.'));
      } finally {
        setSubmitting(false);
      }
    },
    [form, template, onSaved, onOpenChange],
  );

  const scopeLabel =
    template !== undefined
      ? formatTemplateScope(template.titleUid, { titleLabel: titleLabel ?? (() => undefined) })
      : '';

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>문서 템플릿 정보 수정</DialogTitle>
          <DialogDescription>문서 템플릿의 이름·설명·정렬·사용 여부를 수정합니다.</DialogDescription>
        </DialogHeader>
        {error !== null && (
          <div
            role="alert"
            className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        {template !== undefined && (
          <form
            id="document-template-metadata-form"
            onSubmit={handleSubmit}
            className="flex flex-col gap-4 py-2"
          >
            <div className="grid gap-2">
              <Label htmlFor="template-metadata-scope">범위</Label>
              <div id="template-metadata-scope" className="text-sm">
                {scopeLabel}
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="template-metadata-name">템플릿 이름</Label>
              <Input
                id="template-metadata-name"
                value={form.name}
                maxLength={MAX_NAME_LENGTH}
                onChange={(event) => {
                  const value = event.target.value;
                  setForm((prev) => ({ ...prev, name: value }));
                }}
              />
              {fieldErrors.name !== undefined && (
                <p className="text-sm text-destructive">{fieldErrors.name}</p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="template-metadata-description">설명</Label>
              <Textarea
                id="template-metadata-description"
                value={form.description}
                maxLength={MAX_DESCRIPTION_LENGTH}
                onChange={(event) => {
                  const value = event.target.value;
                  setForm((prev) => ({ ...prev, description: value }));
                }}
              />
              {fieldErrors.description !== undefined && (
                <p className="text-sm text-destructive">{fieldErrors.description}</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="template-metadata-sort">정렬</Label>
                <UnitInput
                  id="template-metadata-sort"
                  step={1}
                  showStepButtons2
                  value={form.sort === '' ? null : Number(form.sort)}
                  onChange={(event) => {
                    const value = event.target.value;
                    setForm((prev) => ({ ...prev, sort: value }));
                  }}
                />
                {fieldErrors.sort !== undefined && (
                  <p className="text-sm text-destructive">{fieldErrors.sort}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="template-metadata-isUse">사용 여부</Label>
                <Select
                  value={form.isUse ? 'true' : 'false'}
                  onValueChange={(value) => {
                    if (value === null) return;
                    setForm((prev) => ({ ...prev, isUse: value === 'true' }));
                  }}
                >
                  <SelectTrigger id="template-metadata-isUse" className="w-full">
                    <SelectValue placeholder="사용 여부">
                      {form.isUse ? '사용' : '미사용'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="true">사용</SelectItem>
                    <SelectItem value="false">미사용</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </form>
        )}
        <DialogFooter>
          {template !== undefined && (
            <Button
              type="button"
              variant="destructive"
              onClick={() => setDeleteOpen(true)}
              disabled={submitting}
              className="mr-auto"
            >
              삭제
            </Button>
          )}
          <DialogClose render={<Button variant="outline" disabled={submitting} />}>취소</DialogClose>
          <Button
            type="submit"
            form="document-template-metadata-form"
            disabled={submitting || template === undefined}
          >
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <DocumentTemplateDeleteDialog
      open={deleteOpen}
      onOpenChange={setDeleteOpen}
      template={template}
      onDeleted={() => {
        onOpenChange(false);
        onDeleted?.();
      }}
    />
    </>
  );
};

export type DocumentTemplateDeleteDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  template: DocumentTemplateResponse | undefined;
  onDeleted: () => void;
};

/**
 * Renders the document template delete confirmation dialog (`DELETE /document-templates/:uid`).
 *
 * A `TEMPLATE_IN_USE` conflict keeps the dialog open and shows an inline explanation.
 *
 * @param props - Dialog state, target template, and deleted callback.
 * @returns The delete confirmation alert dialog element.
 * @throws This component does not throw; request errors are rendered inline.
 *
 * @example
 * ```tsx
 * <DocumentTemplateDeleteDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   template={deleting}
 *   onDeleted={refreshData}
 * />
 * ```
 */
export const DocumentTemplateDeleteDialog = ({
  open,
  onOpenChange,
  template,
  onDeleted,
}: DocumentTemplateDeleteDialogProps): React.ReactElement => {
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setDeleting(false);
    setError(null);
  }, [open, template]);

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (template === undefined) return;
    setError(null);
    setDeleting(true);
    try {
      await fetchApi<void>(`/document-templates/${encodeURIComponent(template.uid)}`, {
        method: 'DELETE',
      });
      onOpenChange(false);
      onDeleted();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TEMPLATE_IN_USE') {
        setError(TEMPLATE_IN_USE_MESSAGE);
      } else {
        setError(getErrorMessage(err, '문서 템플릿 삭제에 실패했습니다.'));
      }
    } finally {
      setDeleting(false);
    }
  }, [template, onOpenChange, onDeleted]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>문서 템플릿 삭제</AlertDialogTitle>
          <AlertDialogDescription>
            &quot;{template?.name}&quot; 문서 템플릿을 삭제하시겠습니까? 이 작업은 되돌릴 수
            없습니다. 구성 템플릿에서 사용 중이면 삭제할 수 없습니다.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error !== null && (
          <div
            role="alert"
            className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>취소</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={() => void handleDelete()}
          >
            {deleting ? '삭제 중...' : '삭제'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
