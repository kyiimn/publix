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
  toast,
} from '@publix/ui';

export type SaveAsTemplateScope = 'company' | 'title';

export type SaveAsTemplateTitleOption = { uid: string; name: string };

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
 * @param titleUid - Resolved title UID for the selected scope.
 * @returns Request payload for `POST /document-templates`.
 * @throws This function does not throw.
 */
export const buildSaveAsTemplatePayload = (
  form: SaveAsTemplateForm,
  data: Record<string, unknown> | null,
  titleUid: string | null,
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
  titleOptions?: readonly SaveAsTemplateTitleOption[];
  defaultTitleUid?: string;
  initialName?: string;
  defaultScope?: SaveAsTemplateScope;
  closeOnSuccess?: boolean;
  dialogTitle?: string;
  dialogDescription?: string;
  submitLabel?: string;
  submittingLabel?: string;
  preview?: React.ReactNode;
  onBack?: () => void;
  onSaved?: () => void;
  onCreated?: (template: DocumentTemplateResponse) => void;
  createdActions?: (template: DocumentTemplateResponse) => React.ReactNode;
};

export const SaveAsTemplateDialog = ({
  open,
  onOpenChange,
  data,
  titleUid,
  titleOptions,
  defaultTitleUid,
  initialName = '',
  defaultScope = 'company',
  closeOnSuccess = false,
  dialogTitle = '템플릿으로 저장',
  dialogDescription = '현재 문서를 새 문서의 씨앗 템플릿으로 저장합니다. 규격과 스타일이 함께 보존됩니다.',
  submitLabel = '저장',
  submittingLabel = '저장 중...',
  preview,
  onBack,
  onSaved,
  onCreated,
  createdActions,
}: SaveAsTemplateDialogProps): React.ReactElement => {
  const hasTitleUid =
    titleOptions !== undefined ? titleOptions.length > 0 : titleUid.trim() !== '';
  const resolvedDefaultScope: SaveAsTemplateScope =
    hasTitleUid && defaultScope === 'title' ? 'title' : 'company';
  const firstTitleOptionUid = titleOptions?.[0]?.uid ?? '';
  const initialSelectedTitleUid =
    titleOptions !== undefined
      ? defaultTitleUid !== undefined &&
        titleOptions.some((option) => option.uid === defaultTitleUid)
        ? defaultTitleUid
        : firstTitleOptionUid
      : (defaultTitleUid ?? titleUid);
  const [selectedTitleUid, setSelectedTitleUid] = React.useState<string>(
    initialSelectedTitleUid,
  );
  const [form, setForm] = React.useState<SaveAsTemplateForm>({
    name: initialName,
    description: '',
    scope: resolvedDefaultScope,
  });
  const [submitting, setSubmitting] = React.useState(false);
  const [createdTemplate, setCreatedTemplate] =
    React.useState<DocumentTemplateResponse | null>(null);
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setForm({ name: initialName, description: '', scope: resolvedDefaultScope });
    setSelectedTitleUid(initialSelectedTitleUid);
    setSubmitting(false);
    setCreatedTemplate(null);
  }, [open, initialName, resolvedDefaultScope, initialSelectedTitleUid]);

  const selectedTitleName =
    titleOptions?.find((option) => option.uid === selectedTitleUid)?.name ??
    '출판물을 선택하세요';

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (form.name.trim() === '') {
        toast.add({ type: 'error', description: '템플릿 이름을 입력하세요.' });
        return;
      }
      if (form.scope === 'title' && !hasTitleUid) {
        toast.add({
          type: 'error',
          description: '출판물 정보를 불러오지 못해 업체 공용으로만 저장할 수 있습니다.',
        });
        return;
      }
      if (form.scope === 'title' && titleOptions !== undefined && selectedTitleUid.trim() === '') {
        toast.add({ type: 'error', description: '출판물을 선택하세요.' });
        return;
      }
      setSubmitting(true);
      try {
        const resolvedTitleUid =
          form.scope === 'company'
            ? null
            : titleOptions !== undefined
              ? selectedTitleUid
              : titleUid;
        const payload = buildSaveAsTemplatePayload(form, data, resolvedTitleUid);
        const created = await fetchApi<DocumentTemplateResponse>('/document-templates', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.add({ type: 'success', description: '템플릿으로 저장되었습니다.' });
        if (created !== undefined) {
          setCreatedTemplate(created);
          onCreated?.(created);
        }
        onSaved?.();
        if (closeOnSuccess) onOpenChange(false);
      } catch (err) {
        toast.add({ type: 'error', description: getErrorMessage(err, '템플릿 저장에 실패했습니다.') });
      } finally {
        setSubmitting(false);
      }
    },
    [
      form,
      data,
      titleUid,
      titleOptions,
      selectedTitleUid,
      hasTitleUid,
      closeOnSuccess,
      onSaved,
      onCreated,
      onOpenChange,
    ],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent
        className={
          preview !== undefined
            ? 'max-h-[90vh] overflow-y-auto sm:max-w-2xl'
            : 'sm:max-w-lg'
        }
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>{dialogDescription}</DialogDescription>
        </DialogHeader>
        {createdTemplate !== null && createdActions !== undefined && (
          <div className="flex flex-col gap-2">{createdActions(createdTemplate)}</div>
        )}
        <div
          className={
            preview !== undefined ? 'grid grid-cols-[minmax(0,1fr)_auto] gap-4' : undefined
          }
        >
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
          {titleOptions !== undefined && form.scope === 'title' && (
            <div className="grid gap-2">
              <Label htmlFor="templateTitleUid">출판물</Label>
              <Select
                value={selectedTitleUid === '' ? null : selectedTitleUid}
                onValueChange={(value) => {
                  if (typeof value === 'string') setSelectedTitleUid(value);
                }}
              >
                <SelectTrigger id="templateTitleUid" className="w-full">
                  <SelectValue placeholder="출판물을 선택하세요">
                    {selectedTitleName}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {titleOptions.map((option) => (
                    <SelectItem key={option.uid} value={option.uid}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </form>
        {preview !== undefined && (
          <div
            className="flex items-start justify-center rounded border bg-muted/20 p-3"
            data-testid="save-template-preview"
          >
            {preview}
          </div>
        )}
        </div>
        <DialogFooter>
          {onBack !== undefined && (
            <Button
              type="button"
              variant="outline"
              className="mr-auto"
              disabled={submitting}
              onClick={onBack}
            >
              이전
            </Button>
          )}
          <DialogClose render={<Button variant="outline" />}>닫기</DialogClose>
          <Button
            type="submit"
            form="save-as-template-form"
            disabled={submitting || data === null}
          >
            {submitting ? submittingLabel : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
