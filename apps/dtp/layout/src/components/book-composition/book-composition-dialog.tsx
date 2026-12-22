import * as React from 'react';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import type {
  BookCompositionResponse,
  BookNumberingOptionsDto,
  CreateBookCompositionRequest,
  DocumentTemplateListResponse,
  DocumentTemplateResponse,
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
  toast,
} from '@publix/ui';
import {
  BookCompositionItemListEditor,
  createEmptyBookCompositionItem,
  type BookCompositionItemForm,
} from './book-composition-item-list-editor';

export type BookCompositionNumberingForm = {
  pageOrder: string;
  insertBlankPage: string;
  autoUpdatePageAndSectionNumbers: string;
  pageCountScope: string;
};

export type BookCompositionForm = {
  name: string;
  description: string;
  scope: 'company' | 'title';
  titleUid: string;
  numbering: BookCompositionNumberingForm;
  items: BookCompositionItemForm[];
};

const UNSET_OPTION_VALUE = '__unset__';

const PAGE_ORDER_OPTIONS = [
  { value: 'continue-from-previous', label: '이전 문서에서 계속' },
  { value: 'continue-on-next-odd', label: '다음 홀수 쪽에서 시작' },
  { value: 'continue-on-next-even', label: '다음 짝수 쪽에서 시작' },
] as const;

const PAGE_COUNT_SCOPE_OPTIONS = [
  { value: 'book', label: '북 전체' },
  { value: 'document', label: '문서' },
] as const;

const INSERT_BLANK_OPTIONS = [
  { value: 'true', label: '삽입' },
  { value: 'false', label: '삽입 안 함' },
] as const;

const AUTO_UPDATE_OPTIONS = [
  { value: 'true', label: '자동 갱신' },
  { value: 'false', label: '자동 갱신 안 함' },
] as const;

/**
 * Creates an unset numbering-defaults form state.
 *
 * @returns Numbering form state with every field left at the unset sentinel.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const numbering = createEmptyBookCompositionNumberingForm();
 * ```
 */
export const createEmptyBookCompositionNumberingForm = (): BookCompositionNumberingForm => ({
  pageOrder: '',
  insertBlankPage: '',
  autoUpdatePageAndSectionNumbers: '',
  pageCountScope: '',
});

/**
 * Builds the `numberingOptions` payload from the numbering form state.
 *
 * Unset fields are omitted; returns `null` when every field is unset so the
 * update payload can explicitly clear stored defaults.
 *
 * @param numbering - Numbering defaults form state.
 * @returns A schema-valid numbering payload, or `null` when nothing is set.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildNumberingOptionsPayload({ ...createEmptyBookCompositionNumberingForm(), insertBlankPage: 'true' });
 * // { insertBlankPage: true }
 * ```
 */
const buildNumberingOptionsPayload = (
  numbering: BookCompositionNumberingForm,
): BookNumberingOptionsDto | null => {
  const payload: BookNumberingOptionsDto = {};
  if (numbering.pageOrder === 'continue-from-previous') {
    payload.pageOrder = 'continue-from-previous';
  } else if (numbering.pageOrder === 'continue-on-next-odd') {
    payload.pageOrder = 'continue-on-next-odd';
  } else if (numbering.pageOrder === 'continue-on-next-even') {
    payload.pageOrder = 'continue-on-next-even';
  }
  if (numbering.insertBlankPage === 'true' || numbering.insertBlankPage === 'false') {
    payload.insertBlankPage = numbering.insertBlankPage === 'true';
  }
  if (
    numbering.autoUpdatePageAndSectionNumbers === 'true' ||
    numbering.autoUpdatePageAndSectionNumbers === 'false'
  ) {
    payload.autoUpdatePageAndSectionNumbers =
      numbering.autoUpdatePageAndSectionNumbers === 'true';
  }
  if (numbering.pageCountScope === 'book' || numbering.pageCountScope === 'document') {
    payload.pageCountScope = numbering.pageCountScope;
  }
  return Object.keys(payload).length > 0 ? payload : null;
};

export const buildBookCompositionItemsPayload = (
  items: readonly BookCompositionItemForm[],
): CreateBookCompositionRequest['items'] => {
  const hasStyleSource = items.some((item) => item.isStyleSource);
  return items.map((item, index) => ({
    documentTemplateUid: item.documentTemplateUid,
    documentName: item.documentName.trim(),
    ...(item.assigneeUserUid !== '' && { assigneeUserUid: item.assigneeUserUid }),
    isStyleSource: hasStyleSource ? item.isStyleSource : index === 0,
    ...(item.expectedPages !== '' && { expectedPages: Number(item.expectedPages) }),
  }));
};

export const buildBookCompositionMetaPayload = (
  form: Pick<BookCompositionForm, 'name' | 'description' | 'numbering'>,
): {
  name: string;
  description: string | null;
  numberingOptions: BookNumberingOptionsDto | null;
} => {
  const description = form.description.trim();
  return {
    name: form.name.trim(),
    description: description === '' ? null : description,
    numberingOptions: buildNumberingOptionsPayload(form.numbering),
  };
};

export const buildBookCompositionCreatePayload = (
  form: BookCompositionForm,
): CreateBookCompositionRequest => {
  const meta = buildBookCompositionMetaPayload(form);
  return {
    name: meta.name,
    ...(meta.description !== null && { description: meta.description }),
    ...(meta.numberingOptions !== null && { numberingOptions: meta.numberingOptions }),
    titleUid: form.scope === 'title' ? form.titleUid : null,
    items: buildBookCompositionItemsPayload(form.items),
  };
};

/**
 * Validates composition item rows (at least one, each with template and name).
 *
 * @param items - Composition item form rows.
 * @returns First validation error message, or `null` when all rows are valid.
 * @throws This function does not throw.
 */
export const validateBookCompositionItems = (
  items: readonly BookCompositionItemForm[],
): string | null => {
  if (items.length === 0) return '문서 항목을 하나 이상 추가하세요.';
  for (const [index, item] of items.entries()) {
    if (item.documentTemplateUid.trim() === '') {
      return `${String(index + 1)}번 항목의 문서 템플릿을 선택하세요.`;
    }
    if (item.documentName.trim() === '') {
      return `${String(index + 1)}번 항목의 문서명을 입력하세요.`;
    }
    const rawExpectedPages = item.expectedPages.trim();
    if (rawExpectedPages !== '') {
      const parsedPages = Number(rawExpectedPages);
      if (!Number.isInteger(parsedPages) || parsedPages < 1) {
        return `${String(index + 1)}번 항목의 예정 쪽수는 1 이상의 정수여야 합니다.`;
      }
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
export const validateBookCompositionForm = (
  form: BookCompositionForm,
): string | null => {
  if (form.name.trim() === '') return '북 구성 템플릿 이름을 입력하세요.';
  if (form.scope === 'title' && form.titleUid.trim() === '') {
    return '출판물을 선택하세요.';
  }
  return validateBookCompositionItems(form.items);
};

const toForm = (
  composition: BookCompositionResponse | undefined,
): BookCompositionForm => {
  if (composition === undefined) {
    return {
      name: '',
      description: '',
      scope: 'company',
      titleUid: '',
      numbering: createEmptyBookCompositionNumberingForm(),
      items: [],
    };
  }
  return {
    name: composition.name,
    description: composition.description ?? '',
    scope: composition.titleUid === null ? 'company' : 'title',
    titleUid: composition.titleUid ?? '',
    numbering: {
      pageOrder: composition.numberingOptions?.pageOrder ?? '',
      insertBlankPage:
        composition.numberingOptions?.insertBlankPage === undefined
          ? ''
          : String(composition.numberingOptions.insertBlankPage),
      autoUpdatePageAndSectionNumbers:
        composition.numberingOptions?.autoUpdatePageAndSectionNumbers === undefined
          ? ''
          : String(composition.numberingOptions.autoUpdatePageAndSectionNumbers),
      pageCountScope: composition.numberingOptions?.pageCountScope ?? '',
    },
    items: (() => {
      const items = composition.items.map((item) => ({
        ...createEmptyBookCompositionItem(),
        documentTemplateUid: item.documentTemplateUid,
        documentName: item.documentName,
        assigneeUserUid: item.assigneeUserUid ?? '',
        isStyleSource: item.isStyleSource,
        expectedPages: item.expectedPages === null ? '' : String(item.expectedPages),
      }));
      if (items.length > 0 && !items.some((item) => item.isStyleSource)) {
        return items.map((item, index) =>
          index === 0 ? { ...item, isStyleSource: true } : item,
        );
      }
      return items;
    })(),
  };
};

type BookCompositionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  composition?: BookCompositionResponse | undefined;
};

export const BookCompositionDialog = ({
  open,
  onOpenChange,
  onSaved,
  composition,
}: BookCompositionDialogProps): React.ReactElement => {
  const isEdit = composition !== undefined;
  const [form, setForm] = React.useState<BookCompositionForm>(() => toForm(composition));
  const [titles, setTitles] = React.useState<TitleResponse[]>([]);
  const [templates, setTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [users, setUsers] = React.useState<UserOptionListResponse['items']>([]);
  const [loading, setLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setForm(toForm(composition));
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
            toast.add({ type: 'error', description: getErrorMessage(userErr, '사용자 목록을 불러올 수 없습니다.') });
          }
        }
      } catch (err) {
        if (!cancelled) {
          toast.add({ type: 'error', description: getErrorMessage(err, '북 구성 템플릿 정보를 불러올 수 없습니다.') });
        }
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
        if (!cancelled) {
          toast.add({ type: 'error', description: getErrorMessage(err, '문서 템플릿 목록을 불러올 수 없습니다.') });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, form.scope, form.titleUid]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const validationError = validateBookCompositionForm(form);
      if (validationError !== null) {
        toast.add({ type: 'error', description: validationError });
        return;
      }
      setSubmitting(true);
      let metaSaved = false;
      try {
        if (isEdit && composition !== undefined) {
          const meta = buildBookCompositionMetaPayload(form);
          await fetchApi(`/book-compositions/${encodeURIComponent(composition.uid)}`, {
            method: 'PATCH',
            body: JSON.stringify(meta),
          });
          metaSaved = true;
          await fetchApi(`/book-compositions/${encodeURIComponent(composition.uid)}/items`, {
            method: 'PUT',
            body: JSON.stringify({ items: buildBookCompositionItemsPayload(form.items) }),
          });
        } else {
          await fetchApi('/book-compositions', {
            method: 'POST',
            body: JSON.stringify(buildBookCompositionCreatePayload(form)),
          });
        }
        onOpenChange(false);
        onSaved();
      } catch (err) {
        if (metaSaved) {
          onSaved();
          toast.add({
            type: 'error',
            description: `기본 정보는 저장되었지만 문서 항목 저장에 실패했습니다: ${getErrorMessage(err, '다시 시도하세요.')}`,
          });
        } else {
          toast.add({ type: 'error', description: getErrorMessage(err, '북 구성 템플릿 저장에 실패했습니다.') });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, composition, onOpenChange, onSaved],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (composition === undefined) return;
    setDeleting(true);
    try {
      await fetchApi(`/book-compositions/${encodeURIComponent(composition.uid)}`, {
        method: 'DELETE',
      });
      setDeleteConfirmOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteConfirmOpen(false);
      toast.add({ type: 'error', description: getErrorMessage(err, '북 구성 템플릿 삭제에 실패했습니다.') });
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
            <DialogTitle>{isEdit ? '북 구성 템플릿 수정' : '북 구성 템플릿 추가'}</DialogTitle>
            <DialogDescription>
              문서 템플릿을 순서대로 나열해 북 구성을 정의합니다.
            </DialogDescription>
          </DialogHeader>
          <form id="composition-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="compositionName">북 구성 템플릿 이름</Label>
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
            <div className="grid gap-3 rounded border p-3">
              <div className="text-sm font-medium">번호매기기 기본값</div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1">
                  <Label htmlFor="compositionPageOrder">페이지 번호 연속 규칙</Label>
                  <Select
                    value={
                      form.numbering.pageOrder === ''
                        ? UNSET_OPTION_VALUE
                        : form.numbering.pageOrder
                    }
                    onValueChange={(value) => {
                      if (value === null) return;
                      const pageOrder = value === UNSET_OPTION_VALUE ? '' : value;
                      setForm((prev) => ({
                        ...prev,
                        numbering: { ...prev.numbering, pageOrder },
                      }));
                    }}
                  >
                    <SelectTrigger id="compositionPageOrder" className="w-full">
                      <SelectValue placeholder="기본값">
                        {PAGE_ORDER_OPTIONS.find(
                          (option) => option.value === form.numbering.pageOrder,
                        )?.label ?? '기본값'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNSET_OPTION_VALUE}>기본값</SelectItem>
                      {PAGE_ORDER_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="compositionPageCountScope">페이지 번호 범위</Label>
                  <Select
                    value={
                      form.numbering.pageCountScope === ''
                        ? UNSET_OPTION_VALUE
                        : form.numbering.pageCountScope
                    }
                    onValueChange={(value) => {
                      if (value === null) return;
                      const pageCountScope = value === UNSET_OPTION_VALUE ? '' : value;
                      setForm((prev) => ({
                        ...prev,
                        numbering: { ...prev.numbering, pageCountScope },
                      }));
                    }}
                  >
                    <SelectTrigger id="compositionPageCountScope" className="w-full">
                      <SelectValue placeholder="기본값">
                        {PAGE_COUNT_SCOPE_OPTIONS.find(
                          (option) => option.value === form.numbering.pageCountScope,
                        )?.label ?? '기본값'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNSET_OPTION_VALUE}>기본값</SelectItem>
                      {PAGE_COUNT_SCOPE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="compositionInsertBlankPage">빈 쪽 삽입</Label>
                  <Select
                    value={
                      form.numbering.insertBlankPage === ''
                        ? UNSET_OPTION_VALUE
                        : form.numbering.insertBlankPage
                    }
                    onValueChange={(value) => {
                      if (value === null) return;
                      const insertBlankPage = value === UNSET_OPTION_VALUE ? '' : value;
                      setForm((prev) => ({
                        ...prev,
                        numbering: { ...prev.numbering, insertBlankPage },
                      }));
                    }}
                  >
                    <SelectTrigger id="compositionInsertBlankPage" className="w-full">
                      <SelectValue placeholder="기본값">
                        {INSERT_BLANK_OPTIONS.find(
                          (option) => option.value === form.numbering.insertBlankPage,
                        )?.label ?? '기본값'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNSET_OPTION_VALUE}>기본값</SelectItem>
                      {INSERT_BLANK_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="compositionAutoUpdateNumbers">번호 자동 갱신</Label>
                  <Select
                    value={
                      form.numbering.autoUpdatePageAndSectionNumbers === ''
                        ? UNSET_OPTION_VALUE
                        : form.numbering.autoUpdatePageAndSectionNumbers
                    }
                    onValueChange={(value) => {
                      if (value === null) return;
                      const autoUpdatePageAndSectionNumbers =
                        value === UNSET_OPTION_VALUE ? '' : value;
                      setForm((prev) => ({
                        ...prev,
                        numbering: { ...prev.numbering, autoUpdatePageAndSectionNumbers },
                      }));
                    }}
                  >
                    <SelectTrigger id="compositionAutoUpdateNumbers" className="w-full">
                      <SelectValue placeholder="기본값">
                        {AUTO_UPDATE_OPTIONS.find(
                          (option) =>
                            option.value === form.numbering.autoUpdatePageAndSectionNumbers,
                        )?.label ?? '기본값'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNSET_OPTION_VALUE}>기본값</SelectItem>
                      {AUTO_UPDATE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            <BookCompositionItemListEditor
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
            <AlertDialogTitle>북 구성 템플릿을 삭제하시겠습니까?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{composition?.name}&rdquo; 북 구성 템플릿이 영구적으로 삭제됩니다. 이미 생성된
              발행본이나 문서에는 영향을 주지 않습니다.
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
