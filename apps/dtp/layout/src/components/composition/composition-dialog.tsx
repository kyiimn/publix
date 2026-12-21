import * as React from 'react';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import type {
  CreateEditionCompositionRequest,
  DocumentTemplateListResponse,
  DocumentTemplateResponse,
  EditionCompositionResponse,
  TitleResponse,
  UserOptionListResponse,
} from '@publix/dtp-dto';
import type { TitleListResponse } from '@/lib/list-responses';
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
} from '@publix/ui';
import {
  CompositionItemListEditor,
  createEmptyCompositionItem,
  type CompositionItemForm,
} from './composition-item-list-editor';

export type CompositionForm = {
  name: string;
  description: string;
  scope: 'company' | 'title';
  titleUid: string;
  items: CompositionItemForm[];
};

export const buildCompositionItemsPayload = (
  items: readonly CompositionItemForm[],
): CreateEditionCompositionRequest['items'] =>
  items.map((item) => ({
    documentTemplateUid: item.documentTemplateUid,
    documentName: item.documentName.trim(),
    ...(item.assigneeUserUid !== '' && { assigneeUserUid: item.assigneeUserUid }),
  }));

export const buildCompositionMetaPayload = (
  form: Pick<CompositionForm, 'name' | 'description'>,
): { name: string; description: string | null } => {
  const description = form.description.trim();
  return {
    name: form.name.trim(),
    description: description === '' ? null : description,
  };
};

export const buildCompositionCreatePayload = (
  form: CompositionForm,
): CreateEditionCompositionRequest => {
  const meta = buildCompositionMetaPayload(form);
  return {
    name: meta.name,
    ...(meta.description !== null && { description: meta.description }),
    titleUid: form.scope === 'title' ? form.titleUid : null,
    items: buildCompositionItemsPayload(form.items),
  };
};

/**
 * Validates composition item rows (at least one, each with template and name).
 *
 * @param items - Composition item form rows.
 * @returns First validation error message, or `null` when all rows are valid.
 * @throws This function does not throw.
 */
export const validateCompositionItems = (
  items: readonly CompositionItemForm[],
): string | null => {
  if (items.length === 0) return '문서 항목을 하나 이상 추가하세요.';
  for (const [index, item] of items.entries()) {
    if (item.documentTemplateUid.trim() === '') {
      return `${String(index + 1)}번 항목의 문서 템플릿을 선택하세요.`;
    }
    if (item.documentName.trim() === '') {
      return `${String(index + 1)}번 항목의 문서명을 입력하세요.`;
    }
  }
  return null;
};

/**
 * Validates the composition dialog form (name, title scope, item rows).
 *
 * @param form - Composition dialog form values.
 * @returns First validation error message, or `null` when the form is valid.
 * @throws This function does not throw.
 */
export const validateCompositionForm = (
  form: CompositionForm,
): string | null => {
  if (form.name.trim() === '') return '구성 템플릿 이름을 입력하세요.';
  if (form.scope === 'title' && form.titleUid.trim() === '') {
    return '출판물을 선택하세요.';
  }
  return validateCompositionItems(form.items);
};

const toForm = (
  composition: EditionCompositionResponse | undefined,
): CompositionForm => {
  if (composition === undefined) {
    return {
      name: '',
      description: '',
      scope: 'company',
      titleUid: '',
      items: [],
    };
  }
  return {
    name: composition.name,
    description: composition.description ?? '',
    scope: composition.titleUid === null ? 'company' : 'title',
    titleUid: composition.titleUid ?? '',
    items: composition.items.map((item) => ({
      ...createEmptyCompositionItem(),
      documentTemplateUid: item.documentTemplateUid,
      documentName: item.documentName,
      assigneeUserUid: item.assigneeUserUid ?? '',
    })),
  };
};

type CompositionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  composition?: EditionCompositionResponse | undefined;
};

export const CompositionDialog = ({
  open,
  onOpenChange,
  onSaved,
  composition,
}: CompositionDialogProps): React.ReactElement => {
  const isEdit = composition !== undefined;
  const [form, setForm] = React.useState<CompositionForm>(() => toForm(composition));
  const [titles, setTitles] = React.useState<TitleResponse[]>([]);
  const [templates, setTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [users, setUsers] = React.useState<UserOptionListResponse['items']>([]);
  const [loading, setLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setForm(toForm(composition));
    setError(null);
    setSubmitting(false);
    setDeleting(false);
    setDeleteConfirmOpen(false);
  }, [open, composition]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const titlesRes = await fetchApi<TitleListResponse>('/titles?mine=true');
        if (!cancelled) setTitles(titlesRes?.items ?? []);
        try {
          const usersRes = await fetchApi<UserOptionListResponse>('/users');
          if (!cancelled) setUsers(usersRes?.items ?? []);
        } catch (userErr) {
          if (userErr instanceof ApiError && userErr.status === 403) {
            if (!cancelled) setUsers([]);
          } else if (!cancelled) {
            setError(getErrorMessage(userErr, '사용자 목록을 불러올 수 없습니다.'));
          }
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '구성 템플릿 정보를 불러올 수 없습니다.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const query =
      form.scope === 'title' && form.titleUid !== ''
        ? `?titleUid=${encodeURIComponent(form.titleUid)}`
        : '';
    void fetchApi<DocumentTemplateListResponse>(`/document-templates${query}`)
      .then((result) => {
        if (!cancelled) setTemplates(result?.items ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, '문서 템플릿 목록을 불러올 수 없습니다.'));
      });
    return () => {
      cancelled = true;
    };
  }, [open, form.scope, form.titleUid]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const validationError = validateCompositionForm(form);
      if (validationError !== null) {
        setError(validationError);
        return;
      }
      setError(null);
      setSubmitting(true);
      let metaSaved = false;
      try {
        if (isEdit && composition !== undefined) {
          const meta = buildCompositionMetaPayload(form);
          await fetchApi(`/edition-compositions/${encodeURIComponent(composition.uid)}`, {
            method: 'PATCH',
            body: JSON.stringify(meta),
          });
          metaSaved = true;
          await fetchApi(`/edition-compositions/${encodeURIComponent(composition.uid)}/items`, {
            method: 'PUT',
            body: JSON.stringify({ items: buildCompositionItemsPayload(form.items) }),
          });
        } else {
          await fetchApi('/edition-compositions', {
            method: 'POST',
            body: JSON.stringify(buildCompositionCreatePayload(form)),
          });
        }
        onOpenChange(false);
        onSaved();
      } catch (err) {
        if (metaSaved) {
          onSaved();
          setError(
            `기본 정보는 저장되었지만 문서 항목 저장에 실패했습니다: ${getErrorMessage(err, '다시 시도하세요.')}`,
          );
        } else {
          setError(getErrorMessage(err, '구성 템플릿 저장에 실패했습니다.'));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, composition, onOpenChange, onSaved],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (composition === undefined) return;
    setError(null);
    setDeleting(true);
    try {
      await fetchApi(`/edition-compositions/${encodeURIComponent(composition.uid)}`, {
        method: 'DELETE',
      });
      setDeleteConfirmOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteConfirmOpen(false);
      setError(getErrorMessage(err, '구성 템플릿 삭제에 실패했습니다.'));
    } finally {
      setDeleting(false);
    }
  }, [composition, onOpenChange, onSaved]);

  const selectedTitleName =
    titles.find((title) => title.uid === form.titleUid)?.name ?? '출판물을 선택하세요';

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
        <DialogContent className="sm:max-w-3xl" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '구성 템플릿 수정' : '구성 템플릿 추가'}</DialogTitle>
            <DialogDescription>
              문서 템플릿을 순서대로 나열해 발행 단위 구성을 정의합니다.
            </DialogDescription>
          </DialogHeader>
          {error !== null && (
            <div
              role="alert"
              className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {error}
            </div>
          )}
          <form id="composition-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="compositionName">구성 템플릿 이름</Label>
                <Input
                  id="compositionName"
                  value={form.name}
                  maxLength={200}
                  onChange={(event) => {
                    const value = event.target.value;
                    setForm((prev) => ({ ...prev, name: value }));
                  }}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="compositionScope">사용 범위</Label>
                <Select
                  value={form.scope}
                  disabled={isEdit}
                  onValueChange={(value) => {
                    if (value === 'company' || value === 'title') {
                      setForm((prev) => ({
                        ...prev,
                        scope: value,
                        ...(value === 'company' ? { titleUid: '' } : {}),
                        items: prev.items.map((row) => ({ ...row, documentTemplateUid: '' })),
                      }));
                    }
                  }}
                >
                  <SelectTrigger id="compositionScope" className="w-full" disabled={isEdit}>
                    <SelectValue placeholder="사용 범위">
                      {form.scope === 'company' ? '업체 공용' : '출판물 전용'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="company">업체 공용</SelectItem>
                    <SelectItem value="title">출판물 전용</SelectItem>
                  </SelectContent>
                </Select>
                {isEdit && (
                  <p className="text-xs text-muted-foreground">
                    사용 범위는 생성 후 변경할 수 없습니다.
                  </p>
                )}
              </div>
            </div>
            {form.scope === 'title' && (
              <div className="grid gap-2">
                <Label htmlFor="compositionTitle">출판물</Label>
                <Select
                  value={form.titleUid === '' ? null : form.titleUid}
                  disabled={isEdit}
                  onValueChange={(value) => {
                    if (value !== null && value !== form.titleUid) {
                      setForm((prev) => ({
                        ...prev,
                        titleUid: value,
                        items: prev.items.map((row) => ({ ...row, documentTemplateUid: '' })),
                      }));
                    }
                  }}
                >
                  <SelectTrigger id="compositionTitle" className="w-full" disabled={isEdit}>
                    <SelectValue placeholder="출판물을 선택하세요">{selectedTitleName}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {titles.map((title) => (
                      <SelectItem key={title.uid} value={title.uid}>
                        {title.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="compositionDescription">설명</Label>
              <Textarea
                id="compositionDescription"
                value={form.description}
                maxLength={4096}
                onChange={(event) => {
                  const value = event.target.value;
                  setForm((prev) => ({ ...prev, description: value }));
                }}
              />
            </div>
            <CompositionItemListEditor
              items={form.items}
              templates={templates}
              users={users}
              listClassName="max-h-72 overflow-auto"
              onChange={(updater) =>
                setForm((prev) => ({ ...prev, items: updater(prev.items) }))
              }
            />
          </form>
          <DialogFooter className="sm:justify-between">
            <div>
              {isEdit && (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={submitting || deleting}
                  onClick={() => setDeleteConfirmOpen(true)}
                >
                  삭제
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
              <Button
                type="submit"
                form="composition-form"
                disabled={submitting || deleting || loading}
              >
                {submitting ? '저장 중...' : '저장'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>구성 템플릿을 삭제하시겠습니까?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{composition?.name}&rdquo; 구성 템플릿이 영구적으로 삭제됩니다. 이미 생성된
              발행 단위나 문서에는 영향을 주지 않습니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={handleDelete}>
              {deleting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
