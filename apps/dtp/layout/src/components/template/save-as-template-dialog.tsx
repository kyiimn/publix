import * as React from 'react';
import { fetchApi, getErrorMessage } from '@publix/core';
import type {
  CreateDocumentTemplateRequest,
  DocumentTemplateResponse,
} from '@publix/dtp-dto';
import {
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
} from '@publix/ui';

export type SaveAsTemplateScope = 'company' | 'title';

export type SaveAsTemplateForm = {
  name: string;
  description: string;
  scope: SaveAsTemplateScope;
};

/**
 * Removes editor-local UI state (`_editorMetadata`) from document data while
 * preserving every other key unchanged.
 *
 * @param data - Raw document data from the editor.
 * @returns A shallow copy without `_editorMetadata`.
 * @throws This function does not throw.
 */
export const stripEditorMetadata = (
  data: Record<string, unknown>,
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === '_editorMetadata') continue;
    result[key] = value;
  }
  return result;
};

/**
 * Builds the create-document-template payload from the dialog form.
 *
 * @param form - Dialog form values.
 * @param data - Document data captured from the editor.
 * @param titleUid - Current edition's title UID.
 * @returns Request payload for `POST /document-templates`.
 * @throws This function does not throw.
 */
export const buildSaveAsTemplatePayload = (
  form: SaveAsTemplateForm,
  data: Record<string, unknown> | null,
  titleUid: string,
): CreateDocumentTemplateRequest => {
  const description = form.description.trim();
  return {
    name: form.name.trim(),
    titleUid: form.scope === 'title' ? titleUid : null,
    ...(description !== '' && { description }),
    data: stripEditorMetadata(data ?? {}),
  };
};

type SaveAsTemplateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: Record<string, unknown> | null;
  titleUid: string;
  initialName?: string;
  defaultScope?: SaveAsTemplateScope;
  closeOnSuccess?: boolean;
  dialogTitle?: string;
  dialogDescription?: string;
  onSaved?: () => void;
  onCreated?: (template: DocumentTemplateResponse) => void;
};

export const SaveAsTemplateDialog = ({
  open,
  onOpenChange,
  data,
  titleUid,
  initialName = '',
  defaultScope = 'company',
  closeOnSuccess = false,
  dialogTitle = '템플릿으로 저장',
  dialogDescription = '현재 문서를 새 문서의 씨앗 템플릿으로 저장합니다. 규격과 스타일이 함께 보존됩니다.',
  onSaved,
  onCreated,
}: SaveAsTemplateDialogProps): React.ReactElement => {
  const hasTitleUid = titleUid.trim() !== '';
  const resolvedDefaultScope: SaveAsTemplateScope =
    hasTitleUid && defaultScope === 'title' ? 'title' : 'company';
  const [form, setForm] = React.useState<SaveAsTemplateForm>({
    name: initialName,
    description: '',
    scope: resolvedDefaultScope,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setForm({ name: initialName, description: '', scope: resolvedDefaultScope });
    setError(null);
    setSuccess(null);
    setSubmitting(false);
  }, [open, initialName, resolvedDefaultScope]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (form.name.trim() === '') {
        setError('템플릿 이름을 입력하세요.');
        return;
      }
      if (form.scope === 'title' && !hasTitleUid) {
        setError('출판물 정보를 불러오지 못해 업체 공용으로만 저장할 수 있습니다.');
        return;
      }
      setError(null);
      setSuccess(null);
      setSubmitting(true);
      try {
        const payload = buildSaveAsTemplatePayload(form, data, titleUid);
        const created = await fetchApi<DocumentTemplateResponse>('/document-templates', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSuccess('템플릿으로 저장되었습니다.');
        if (created !== undefined) onCreated?.(created);
        onSaved?.();
        if (closeOnSuccess) onOpenChange(false);
      } catch (err) {
        setError(getErrorMessage(err, '템플릿 저장에 실패했습니다.'));
      } finally {
        setSubmitting(false);
      }
    },
    [form, data, titleUid, hasTitleUid, closeOnSuccess, onSaved, onCreated, onOpenChange],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>{dialogDescription}</DialogDescription>
        </DialogHeader>
        {error !== null && (
          <div
            role="alert"
            className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        {success !== null && (
          <div role="status" className="border bg-muted px-4 py-3 text-sm">
            {success}
          </div>
        )}
        <form id="save-as-template-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="templateName">템플릿 이름</Label>
            <Input
              id="templateName"
              value={form.name}
              maxLength={200}
              onChange={(event) => {
                const value = event.target.value;
                setForm((prev) => ({ ...prev, name: value }));
              }}
              placeholder="예: A4 본문 기본"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="templateDescription">설명</Label>
            <Textarea
              id="templateDescription"
              value={form.description}
              maxLength={4096}
              onChange={(event) => {
                const value = event.target.value;
                setForm((prev) => ({ ...prev, description: value }));
              }}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="templateScope">사용 범위</Label>
            <Select
              value={form.scope}
              onValueChange={(value) => {
                if (value === 'company' || value === 'title') {
                  setForm((prev) => ({ ...prev, scope: value }));
                }
              }}
            >
              <SelectTrigger id="templateScope" className="w-full">
                <SelectValue placeholder="사용 범위">
                  {form.scope === 'company' ? '업체 공용' : '이 출판물'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="company">업체 공용</SelectItem>
                <SelectItem value="title" disabled={!hasTitleUid}>
                  이 출판물
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>닫기</DialogClose>
          <Button
            type="submit"
            form="save-as-template-form"
            disabled={submitting || data === null}
          >
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
