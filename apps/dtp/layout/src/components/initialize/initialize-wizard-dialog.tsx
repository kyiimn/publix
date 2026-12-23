import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import {
  BINDING_TYPE,
  PUBLICATION_TYPE,
  type BindingType,
  type CreateEditionRequest,
  type DocumentTemplateListResponse,
  type DocumentTemplateResponse,
  type BookCompositionListResponse,
  type BookCompositionResponse,
  type InitializeEditionFieldsRequest,
  type InitializeEditionRequest,
  type InitializeEditionResponse,
  type OutputPresetResponse,
  type PublicationType,
  type TitleResponse,
  type UserOptionListResponse,
} from '@publix/dtp-dto';
import {
  Button,
  DatePicker,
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
  UnitInput,
} from '@publix/ui';
import {
  BookCompositionItemListEditor,
  createEmptyBookCompositionItem,
  validateBookCompositionItems,
  type BookCompositionItemForm,
} from '@/components/book-composition';
import {
  buildEditionPayload,
  formatBindingType,
  formatEditionStatus,
  type EditionForm,
} from '@/components/edition';
import { formatPublicationType } from '@/components/title';
import { CreateTemplateFromSpecDialogs } from '@/components/template';
import type { OutputPresetListResponse, TitleListResponse } from '@/lib/list-responses';
import { isoDateToPickerValue, pickerValueToIsoDate } from '@/lib/date-picker';

const MANUAL_COMPOSITION_VALUE = '__manual__';
const NEW_TITLE_VALIDATION_UID = '__new_title__';

export type InitializeTitleMode = 'existing' | 'new';

export type InitializeWizardState = {
  titleMode: InitializeTitleMode;
  titleUid: string;
  newTitleName: string;
  newTitleType: PublicationType;
  edition: EditionForm;
  bookName: string;
  baseTemplateUid: string;
  bookCompositionUid: string;
  items: BookCompositionItemForm[];
};

export const createEmptyEditionForm = (): EditionForm => ({
  titleUid: '',
  name: '',
  dueDate: '',
  printRun: '',
  outputPresetUid: '',
  editionNo: '',
  printingNo: '',
  isbn13: '',
  volumeNo: '',
  issueNo: '',
  coverDate: '',
  trimWidthMm: '',
  trimHeightMm: '',
  bindingType: '',
  paperThicknessMm: '',
  boardThicknessMm: '',
});

export const createInitialInitializeState = (): InitializeWizardState => ({
  titleMode: 'existing',
  titleUid: '',
  newTitleName: '',
  newTitleType: 'BOOK',
  edition: createEmptyEditionForm(),
  bookName: '',
  baseTemplateUid: '',
  bookCompositionUid: '',
  items: [],
});

export const toInitializeEditionFields = (
  create: CreateEditionRequest,
): InitializeEditionFieldsRequest => ({
  name: create.name,
  ...(create.dueDate !== undefined && { dueDate: create.dueDate }),
  ...(create.printRun !== undefined && { printRun: create.printRun }),
  ...(create.outputPresetUid !== undefined && { outputPresetUid: create.outputPresetUid }),
  ...(create.editionNo !== undefined && { editionNo: create.editionNo }),
  ...(create.printingNo !== undefined && { printingNo: create.printingNo }),
  ...(create.isbn13 !== undefined && { isbn13: create.isbn13 }),
  ...(create.volumeNo !== undefined && { volumeNo: create.volumeNo }),
  ...(create.issueNo !== undefined && { issueNo: create.issueNo }),
  ...(create.coverDate !== undefined && { coverDate: create.coverDate }),
  ...(create.trimWidthMm !== undefined && { trimWidthMm: create.trimWidthMm }),
  ...(create.trimHeightMm !== undefined && { trimHeightMm: create.trimHeightMm }),
  ...(create.bindingType !== undefined && { bindingType: create.bindingType }),
  ...(create.paperThicknessMm !== undefined && {
    paperThicknessMm: create.paperThicknessMm,
  }),
  ...(create.boardThicknessMm !== undefined && {
    boardThicknessMm: create.boardThicknessMm,
  }),
});

export const expandBookCompositionItems = (
  composition: BookCompositionResponse,
): BookCompositionItemForm[] => {
  const rows = composition.items.map((item) => ({
    ...createEmptyBookCompositionItem(),
    documentTemplateUid: item.documentTemplateUid,
    documentName: item.documentName,
    assigneeUserUid: item.assigneeUserUid ?? '',
    isStyleSource: item.isStyleSource,
    sourceSlotUid: item.uid,
    expectedPages: item.expectedPages === null ? '' : String(item.expectedPages),
  }));
  if (rows.length > 0 && !rows.some((row) => row.isStyleSource)) {
    return rows.map((row, index) =>
      index === 0 ? { ...row, isStyleSource: true } : row,
    );
  }
  return rows;
};

export type InitializeRequestBuildResult =
  | { ok: true; payload: InitializeEditionRequest }
  | { ok: false; errors: Record<string, string> };

export const buildInitializeRequest = (
  state: InitializeWizardState,
  publicationType: PublicationType,
): InitializeRequestBuildResult => {
  const errors: Record<string, string> = {};
  const isExisting = state.titleMode === 'existing';
  if (isExisting && state.titleUid.trim() === '') {
    errors.title = '출판물을 선택하세요.';
  }
  if (!isExisting && state.newTitleName.trim() === '') {
    errors.title = '새 출판물명을 입력하세요.';
  }

  const editionResult = buildEditionPayload(
    {
      ...state.edition,
      titleUid: isExisting ? state.titleUid.trim() : NEW_TITLE_VALIDATION_UID,
    },
    publicationType,
  );
  if (!editionResult.ok) {
    Object.assign(errors, editionResult.errors);
  }

  const itemError = validateBookCompositionItems(state.items);
  if (itemError !== null) errors.items = itemError;

  if (Object.keys(errors).length > 0 || !editionResult.ok) {
    return { ok: false, errors };
  }

  const edition = toInitializeEditionFields(editionResult.create);
  const bookName = state.bookName.trim();
  const hasStyleSource = state.items.some((item) => item.isStyleSource);
  const items = state.items.map((item, index) => ({
    documentTemplateUid: item.documentTemplateUid,
    documentName: item.documentName.trim(),
    ...(item.assigneeUserUid !== '' && { assigneeUserUid: item.assigneeUserUid }),
    ...((hasStyleSource ? item.isStyleSource : index === 0) && { isStyleSource: true }),
    ...(item.sourceSlotUid !== '' && { sourceSlotUid: item.sourceSlotUid }),
  }));
  const bookCompositionField =
    state.bookCompositionUid !== '' ? { bookCompositionUid: state.bookCompositionUid } : {};
  const payload: InitializeEditionRequest = isExisting
    ? {
      titleUid: state.titleUid.trim(),
      edition,
      ...(bookName !== '' && { bookName }),
      ...bookCompositionField,
      items,
    }
    : {
      newTitle: {
        name: state.newTitleName.trim(),
        publicationType,
      },
      edition,
      ...(bookName !== '' && { bookName }),
      ...bookCompositionField,
      items,
    };
  return { ok: true, payload };
};

type InitializeWizardDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const STEP_LABELS = ['출판물', '발행본', '용지 규격', '북 구성·배정', '검토'] as const;

export const InitializeWizardDialog = ({
  open,
  onOpenChange,
}: InitializeWizardDialogProps): React.ReactElement => {
  const navigate = useNavigate();
  const [step, setStep] = React.useState(1);
  const [state, setState] = React.useState<InitializeWizardState>(createInitialInitializeState);
  const [titles, setTitles] = React.useState<TitleResponse[]>([]);
  const [compositions, setCompositions] = React.useState<BookCompositionResponse[]>([]);
  const [templates, setTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [users, setUsers] = React.useState<UserOptionListResponse['items']>([]);
  const [outputPresets, setOutputPresets] = React.useState<OutputPresetResponse[]>([]);
  const [selectedCompositionUid, setSelectedCompositionUid] = React.useState(MANUAL_COMPOSITION_VALUE);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [specOpen, setSpecOpen] = React.useState(false);
  const [inlineSaveOpen, setInlineSaveOpen] = React.useState(false);
  const [inlineSaveName, setInlineSaveName] = React.useState('현재 구성');
  const [inlineSaving, setInlineSaving] = React.useState(false);

  const selectedTitle = titles.find((title) => title.uid === state.titleUid);
  const publicationType: PublicationType =
    state.titleMode === 'existing'
      ? selectedTitle?.publicationType ?? 'BOOK'
      : state.newTitleType;

  React.useEffect(() => {
    if (!open) return;
    setStep(1);
    setState(createInitialInitializeState());
    setSelectedCompositionUid(MANUAL_COMPOSITION_VALUE);
    setErrors({});
    setSubmitting(false);
    setSpecOpen(false);
    setInlineSaveOpen(false);
    setInlineSaveName('현재 구성');
    setInlineSaving(false);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const titlesRes = await fetchApi<TitleListResponse>('/titles?mine=true');
        if (!cancelled) setTitles(titlesRes?.items ?? []);
      } catch (err) {
        if (!cancelled) {
          toast.add({ type: 'error', description: getErrorMessage(err, '출판물을 불러올 수 없습니다.') });
        }
      }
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
      try {
        const presetsRes = await fetchApi<OutputPresetListResponse>(
          '/resources/output-presets?sortBy=name&sortOrder=asc',
        );
        if (!cancelled) setOutputPresets(presetsRes?.items ?? []);
      } catch {
        // Output presets are optional in the wizard.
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
      state.titleMode === 'existing' && state.titleUid !== ''
        ? `?titleUid=${encodeURIComponent(state.titleUid)}`
        : '';
    void fetchApi<BookCompositionListResponse>(`/book-compositions${query}`)
      .then((result) => {
        if (!cancelled) setCompositions(result?.items ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCompositions([]);
          toast.add({ type: 'error', description: getErrorMessage(err, '북 구성 템플릿을 불러올 수 없습니다.') });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, state.titleMode, state.titleUid]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const query =
      state.titleMode === 'existing' && state.titleUid !== ''
        ? `?titleUid=${encodeURIComponent(state.titleUid)}`
        : '';
    void fetchApi<DocumentTemplateListResponse>(`/document-templates${query}`)
      .then((result) => {
        if (!cancelled) setTemplates(result?.items ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          toast.add({ type: 'error', description: getErrorMessage(err, '문서 템플릿을 불러올 수 없습니다.') });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, state.titleMode, state.titleUid]);

  const updateEdition = React.useCallback((patch: Partial<EditionForm>): void => {
    setState((prev) => ({ ...prev, edition: { ...prev.edition, ...patch } }));
  }, []);

  const handleCompositionSelect = React.useCallback(
    (value: string | null): void => {
      if (value === null) return;
      setSelectedCompositionUid(value);
      if (value === MANUAL_COMPOSITION_VALUE) {
        setState((prev) => ({
          ...prev,
          bookCompositionUid: '',
          items: prev.items.map((row) => ({
            ...row,
            sourceSlotUid: '',
            isStyleSource: false,
          })),
        }));
        return;
      }
      const composition = compositions.find((entry) => entry.uid === value);
      if (composition === undefined) return;
      setState((prev) => ({
        ...prev,
        bookCompositionUid: value,
        items: expandBookCompositionItems(composition),
      }));
    },
    [compositions],
  );

  const handleSaveAsBookComposition = React.useCallback(async (): Promise<void> => {
    if (state.titleMode !== 'existing' || state.titleUid === '') return;
    const validationError = validateBookCompositionItems(state.items);
    if (validationError !== null) {
      toast.add({ type: 'error', description: validationError });
      return;
    }
    const name = inlineSaveName.trim();
    if (name === '') {
      toast.add({ type: 'error', description: '북 구성 템플릿 이름을 입력하세요.' });
      return;
    }
    setInlineSaving(true);
    try {
      const hasStyleSource = state.items.some((item) => item.isStyleSource);
      const items = state.items.map((item, index) => ({
        documentTemplateUid: item.documentTemplateUid,
        documentName: item.documentName.trim(),
        ...(item.assigneeUserUid !== '' && { assigneeUserUid: item.assigneeUserUid }),
        ...((hasStyleSource ? item.isStyleSource : index === 0) && { isStyleSource: true }),
        ...(item.expectedPages !== '' && { expectedPages: Number(item.expectedPages) }),
      }));
      const created = await fetchApi<BookCompositionResponse>('/book-compositions', {
        method: 'POST',
        body: JSON.stringify({ name, titleUid: state.titleUid, items }),
      });
      if (created !== undefined) {
        setCompositions((prev) =>
          prev.some((entry) => entry.uid === created.uid) ? prev : [...prev, created],
        );
      }
      setInlineSaveOpen(false);
      toast.add({ type: 'success', description: '북 구성 템플릿으로 저장되었습니다.' });
    } catch (err) {
      toast.add({
        type: 'error',
        description: getErrorMessage(err, '북 구성 템플릿 저장에 실패했습니다.'),
      });
    } finally {
      setInlineSaving(false);
    }
  }, [inlineSaveName, state]);

  const handleSpecTemplateCreated = React.useCallback(
    (template: DocumentTemplateResponse): void => {
      setTemplates((prev) =>
        prev.some((entry) => entry.uid === template.uid) ? prev : [...prev, template],
      );
      setState((prev) => {
        if (step === 4) {
          return {
            ...prev,
            baseTemplateUid: template.uid,
            items: [
              ...prev.items,
              {
                ...createEmptyBookCompositionItem(),
                documentTemplateUid: template.uid,
                documentName: `${String(prev.items.length + 1)}장`,
              },
            ],
          };
        }
        return { ...prev, baseTemplateUid: template.uid };
      });
    },
    [step],
  );

  const handleBaseTemplateSelect = React.useCallback((value: string | null): void => {
    if (value === null) return;
    setState((prev) => ({ ...prev, baseTemplateUid: value }));
  }, []);

  const goNext = (): void => {
    setErrors({});
    if (step === 1) {
      if (state.titleMode === 'existing' && state.titleUid.trim() === '') {
        setErrors({ title: '출판물을 선택하세요.' });
        return;
      }
      if (state.titleMode === 'new' && state.newTitleName.trim() === '') {
        setErrors({ title: '새 출판물명을 입력하세요.' });
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      const editionResult = buildEditionPayload(
        {
          ...state.edition,
          titleUid:
            state.titleMode === 'existing'
              ? state.titleUid.trim()
              : NEW_TITLE_VALIDATION_UID,
        },
        publicationType,
      );
      if (!editionResult.ok) {
        setErrors(editionResult.errors);
        return;
      }
      setStep(3);
      return;
    }
    if (step === 3) {
      if (state.baseTemplateUid.trim() === '') {
        setErrors({ baseTemplateUid: '기본 문서 템플릿을 선택하거나 새 용지 규격으로 만드세요.' });
        return;
      }
      setState((prev) =>
        prev.items.length > 0
          ? prev
          : {
            ...prev,
            items: [
              {
                ...createEmptyBookCompositionItem(),
                documentTemplateUid: prev.baseTemplateUid,
                documentName: '1장',
              },
            ],
          },
      );
      setStep(4);
      return;
    }
    if (step === 4) {
      const itemError = validateBookCompositionItems(state.items);
      if (itemError !== null) {
        setErrors({ items: itemError });
        return;
      }
      setStep(5);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    setErrors({});
    const built = buildInitializeRequest(state, publicationType);
    if (!built.ok) {
      setErrors(built.errors);
      if (built.errors.title !== undefined) {
        setStep(1);
      } else if (
        built.errors.items !== undefined &&
        Object.keys(built.errors).length === 1
      ) {
        setStep(4);
      } else {
        setStep(2);
      }
      return;
    }
    setSubmitting(true);
    try {
      const result = await fetchApi<InitializeEditionResponse>('/editions/initialize', {
        method: 'POST',
        body: JSON.stringify(built.payload),
      });
      onOpenChange(false);
      const firstDocument = result?.documents?.[0];
      if (firstDocument !== undefined) {
        void navigate({
          to: '/editor/$documentUid',
          params: { documentUid: firstDocument.uid },
        });
      }
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '발행본 초기화에 실패했습니다.') });
    } finally {
      setSubmitting(false);
    }
  };

  const selectedTitleName =
    selectedTitle?.name ?? '출판물을 선택하세요';
  const selectedPresetName =
    outputPresets.find((preset) => preset.uid === state.edition.outputPresetUid)?.name ??
    '선택 없음';
  const selectedBindingName =
    state.edition.bindingType === ''
      ? '선택 없음'
      : formatBindingType(state.edition.bindingType as BindingType);
  const selectedCompositionName =
    selectedCompositionUid === MANUAL_COMPOSITION_VALUE
      ? '수동 구성'
      : compositions.find((entry) => entry.uid === selectedCompositionUid)?.name ?? '수동 구성';

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
        <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>새 발행본 만들기</DialogTitle>
            <DialogDescription>
              {STEP_LABELS.map((label, index) => (
                <span key={label} className={index + 1 === step ? 'font-semibold' : undefined}>
                  {index > 0 ? ' → ' : ''}
                  {index + 1}. {label}
                </span>
              ))}
            </DialogDescription>
          </DialogHeader>
          {errors.title !== undefined && (
            <p className="text-sm text-destructive">{errors.title}</p>
          )}
          {errors.items !== undefined && (
            <p className="text-sm text-destructive">{errors.items}</p>
          )}

          <div className="max-h-[65vh] overflow-auto py-2">
            {step === 1 && (
              <div className="flex flex-col gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="init-title-mode">출판물 선택 방식</Label>
                  <Select
                    value={state.titleMode}
                    onValueChange={(value) => {
                      if (value === 'existing' || value === 'new') {
                        setSelectedCompositionUid(MANUAL_COMPOSITION_VALUE);
                        setState((prev) => ({
                          ...prev,
                          titleMode: value,
                          ...(value === 'new' ? { titleUid: '' } : {}),
                          bookCompositionUid: '',
                          items: prev.items.map((row) => ({
                            ...row,
                            documentTemplateUid: '',
                            sourceSlotUid: '',
                            isStyleSource: false,
                          })),
                        }));
                      }
                    }}
                  >
                    <SelectTrigger id="init-title-mode" className="w-full">
                      <SelectValue placeholder="선택 방식">
                        {state.titleMode === 'existing' ? '기존 출판물' : '새 출판물'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="existing">기존 출판물</SelectItem>
                      <SelectItem value="new">새 출판물</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {state.titleMode === 'existing' ? (
                  <div className="grid gap-2">
                    <Label htmlFor="init-title">출판물</Label>
                    <Select
                      value={state.titleUid === '' ? null : state.titleUid}
                      onValueChange={(value) => {
                        if (value !== null && value !== state.titleUid) {
                          setSelectedCompositionUid(MANUAL_COMPOSITION_VALUE);
                          setState((prev) => ({
                            ...prev,
                            titleUid: value,
                            bookCompositionUid: '',
                            items: prev.items.map((row) => ({
                              ...row,
                              documentTemplateUid: '',
                              sourceSlotUid: '',
                              isStyleSource: false,
                            })),
                          }));
                        }
                      }}
                    >
                      <SelectTrigger id="init-title" className="w-full">
                        <SelectValue placeholder="출판물을 선택하세요">{selectedTitleName}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {titles.map((title) => (
                          <SelectItem key={title.uid} value={title.uid}>
                            {title.name} ({formatPublicationType(title.publicationType)})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="init-new-title-name">새 출판물명</Label>
                      <Input
                        id="init-new-title-name"
                        value={state.newTitleName}
                        maxLength={200}
                        onChange={(event) => {
                          const value = event.target.value;
                          setState((prev) => ({ ...prev, newTitleName: value }));
                        }}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="init-new-title-type">발행물 유형</Label>
                      <Select
                        value={state.newTitleType}
                        onValueChange={(value) => {
                          if (value === 'BOOK' || value === 'MAGAZINE') {
                            setState((prev) => ({ ...prev, newTitleType: value }));
                          }
                        }}
                      >
                        <SelectTrigger id="init-new-title-type" className="w-full">
                          <SelectValue placeholder="유형">
                            {formatPublicationType(state.newTitleType)}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {PUBLICATION_TYPE.map((type) => (
                            <SelectItem key={type} value={type}>
                              {formatPublicationType(type)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}
              </div>
            )}

            {step === 2 && (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="init-edition-name">발행본명</Label>
                    <Input
                      id="init-edition-name"
                      value={state.edition.name}
                      maxLength={200}
                      onChange={(event) => updateEdition({ name: event.target.value })}
                    />
                    {errors.name !== undefined && (
                      <p className="text-sm text-destructive">{errors.name}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="init-book-name">책 이름 (선택)</Label>
                    <Input
                      id="init-book-name"
                      value={state.bookName}
                      onChange={(event) => {
                        const value = event.target.value;
                        setState((prev) => ({ ...prev, bookName: value }));
                      }}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="init-due-date">마감일</Label>
                    <DatePicker
                      id="init-due-date"
                      value={isoDateToPickerValue(state.edition.dueDate)}
                      onChange={(value) => updateEdition({ dueDate: pickerValueToIsoDate(value) })}
                      placeholder="마감일을 선택하세요"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="init-print-run">부수</Label>
                    <UnitInput
                      id="init-print-run"
                      min={0}
                      step={1}
                      showStepButtons2
                      value={state.edition.printRun === '' ? null : Number(state.edition.printRun)}
                      onChange={(event) => updateEdition({ printRun: event.target.value })}
                    />
                    {errors.printRun !== undefined && (
                      <p className="text-sm text-destructive">{errors.printRun}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="init-output-preset">출력 프리셋</Label>
                    <Select
                      value={
                        state.edition.outputPresetUid === ''
                          ? null
                          : state.edition.outputPresetUid
                      }
                      onValueChange={(value) => {
                        if (value !== null) updateEdition({ outputPresetUid: value });
                      }}
                    >
                      <SelectTrigger id="init-output-preset" className="w-full">
                        <SelectValue placeholder="선택 없음">{selectedPresetName}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {outputPresets.map((preset) => (
                          <SelectItem key={preset.uid} value={preset.uid}>
                            {preset.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {publicationType === 'BOOK' ? (
                  <div className="grid grid-cols-3 gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="init-edition-no">판수</Label>
                      <UnitInput
                        id="init-edition-no"
                        min={1}
                        step={1}
                        showStepButtons2
                        value={
                          state.edition.editionNo === '' ? null : Number(state.edition.editionNo)
                        }
                        onChange={(event) => updateEdition({ editionNo: event.target.value })}
                      />
                      {errors.editionNo !== undefined && (
                        <p className="text-sm text-destructive">{errors.editionNo}</p>
                      )}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="init-printing-no">쇄수</Label>
                      <UnitInput
                        id="init-printing-no"
                        min={1}
                        step={1}
                        showStepButtons2
                        value={
                          state.edition.printingNo === '' ? null : Number(state.edition.printingNo)
                        }
                        onChange={(event) => updateEdition({ printingNo: event.target.value })}
                      />
                      {errors.printingNo !== undefined && (
                        <p className="text-sm text-destructive">{errors.printingNo}</p>
                      )}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="init-isbn13">ISBN-13</Label>
                      <Input
                        id="init-isbn13"
                        value={state.edition.isbn13}
                        onChange={(event) => updateEdition({ isbn13: event.target.value })}
                      />
                      {errors.isbn13 !== undefined && (
                        <p className="text-sm text-destructive">{errors.isbn13}</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="init-volume-no">권수</Label>
                      <UnitInput
                        id="init-volume-no"
                        min={1}
                        step={1}
                        showStepButtons2
                        value={state.edition.volumeNo === '' ? null : Number(state.edition.volumeNo)}
                        onChange={(event) => updateEdition({ volumeNo: event.target.value })}
                      />
                      {errors.volumeNo !== undefined && (
                        <p className="text-sm text-destructive">{errors.volumeNo}</p>
                      )}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="init-issue-no">호수</Label>
                      <UnitInput
                        id="init-issue-no"
                        min={1}
                        step={1}
                        showStepButtons2
                        value={state.edition.issueNo === '' ? null : Number(state.edition.issueNo)}
                        onChange={(event) => updateEdition({ issueNo: event.target.value })}
                      />
                      {errors.issueNo !== undefined && (
                        <p className="text-sm text-destructive">{errors.issueNo}</p>
                      )}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="init-cover-date">표지 날짜</Label>
                      <DatePicker
                        id="init-cover-date"
                        value={isoDateToPickerValue(state.edition.coverDate)}
                        onChange={(value) => updateEdition({ coverDate: pickerValueToIsoDate(value) })}
                        placeholder="표지 날짜를 선택하세요"
                      />
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-3 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="init-binding-type">제본</Label>
                    <Select
                      value={state.edition.bindingType === '' ? null : state.edition.bindingType}
                      onValueChange={(value) => {
                        if (value !== null) updateEdition({ bindingType: value });
                      }}
                    >
                      <SelectTrigger id="init-binding-type" className="w-full">
                        <SelectValue placeholder="선택 없음">{selectedBindingName}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {BINDING_TYPE.map((binding) => (
                          <SelectItem key={binding} value={binding}>
                            {formatBindingType(binding)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="init-paper-thickness">종이 두께</Label>
                    <UnitInput
                      id="init-paper-thickness"
                      min={0}
                      step={0.1}
                      unit="mm"
                      showStepButtons2
                      value={
                        state.edition.paperThicknessMm === ''
                          ? null
                          : Number(state.edition.paperThicknessMm)
                      }
                      onChange={(event) => updateEdition({ paperThicknessMm: event.target.value })}
                    />
                    {errors.paperThicknessMm !== undefined && (
                      <p className="text-sm text-destructive">{errors.paperThicknessMm}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="init-board-thickness">표지 두께</Label>
                    <UnitInput
                      id="init-board-thickness"
                      min={0}
                      step={0.1}
                      unit="mm"
                      showStepButtons2
                      value={
                        state.edition.boardThicknessMm === ''
                          ? null
                          : Number(state.edition.boardThicknessMm)
                      }
                      onChange={(event) => updateEdition({ boardThicknessMm: event.target.value })}
                    />
                    {errors.boardThicknessMm !== undefined && (
                      <p className="text-sm text-destructive">{errors.boardThicknessMm}</p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="init-trim-width">재단 폭</Label>
                    <UnitInput
                      id="init-trim-width"
                      min={0}
                      step={0.1}
                      unit="mm"
                      showStepButtons2
                      value={
                        state.edition.trimWidthMm === '' ? null : Number(state.edition.trimWidthMm)
                      }
                      onChange={(event) => updateEdition({ trimWidthMm: event.target.value })}
                    />
                    {errors.trimWidthMm !== undefined && (
                      <p className="text-sm text-destructive">{errors.trimWidthMm}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="init-trim-height">재단 높이</Label>
                    <UnitInput
                      id="init-trim-height"
                      min={0}
                      step={0.1}
                      unit="mm"
                      showStepButtons2
                      value={
                        state.edition.trimHeightMm === '' ? null : Number(state.edition.trimHeightMm)
                      }
                      onChange={(event) => updateEdition({ trimHeightMm: event.target.value })}
                    />
                    {errors.trimHeightMm !== undefined && (
                      <p className="text-sm text-destructive">{errors.trimHeightMm}</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  새 문서의 기본 용지 규격(재단 크기·여백·도련·단·서식)을 문서 템플릿에서 선택하거나
                  새로 설정합니다. 이 규격이 이후 문서 생성의 단일 소스가 됩니다.
                </p>
                <div className="grid gap-2">
                  <Label htmlFor="init-base-template">
                    기본 문서 템플릿 <span className="text-destructive">*</span>
                  </Label>
                  <Select
                    value={state.baseTemplateUid === '' ? null : state.baseTemplateUid}
                    onValueChange={handleBaseTemplateSelect}
                  >
                    <SelectTrigger id="init-base-template" className="w-full">
                      <SelectValue placeholder="문서 템플릿을 선택하세요">
                        {templates.find((template) => template.uid === state.baseTemplateUid)?.name ??
                          '문서 템플릿을 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {templates.map((template) => (
                        <SelectItem key={template.uid} value={template.uid}>
                          {template.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.baseTemplateUid !== undefined && (
                    <p className="text-sm text-destructive">{errors.baseTemplateUid}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSpecOpen(true)}
                  >
                    새 용지 규격 설정…
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    프리셋·여백·도련·단·서식을 설정하고 미리보기로 확인한 뒤 템플릿으로 저장합니다.
                  </span>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="flex flex-col gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="init-composition">북 구성 템플릿</Label>
                  <Select value={selectedCompositionUid} onValueChange={handleCompositionSelect}>
                    <SelectTrigger id="init-composition" className="w-full">
                      <SelectValue placeholder="수동 구성">{selectedCompositionName}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={MANUAL_COMPOSITION_VALUE}>수동 구성</SelectItem>
                      {compositions.map((composition) => (
                        <SelectItem key={composition.uid} value={composition.uid}>
                          {composition.name} ({composition.items.length}개 문서)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex justify-end gap-2">
                  <span
                    title={
                      state.titleMode === 'existing' && state.titleUid !== ''
                        ? undefined
                        : '출판물을 먼저 지정하세요'
                    }
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!(state.titleMode === 'existing' && state.titleUid !== '')}
                      onClick={() => {
                        setInlineSaveName('현재 구성');
                        setInlineSaveOpen(true);
                      }}
                    >
                      이 구성을 북 구성 템플릿으로 저장
                    </Button>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSpecOpen(true)}
                  >
                    새 용지 규격으로 템플릿 만들기
                  </Button>
                </div>
                <BookCompositionItemListEditor
                  items={state.items}
                  templates={templates}
                  users={users}
                  getNewItemDefaults={(nextIndex) => ({
                    documentTemplateUid: state.baseTemplateUid,
                    documentName: `${String(nextIndex)}장`,
                  })}
                  onChange={(updater) =>
                    setState((prev) => ({ ...prev, items: updater(prev.items) }))
                  }
                />
              </div>
            )}

            {step === 5 && (
              <div className="flex flex-col gap-2 text-sm">
                <div className="flex gap-2">
                  <span className="w-28 text-muted-foreground">출판물</span>
                  <span>
                    {state.titleMode === 'existing'
                      ? selectedTitleName
                      : `${state.newTitleName} (${formatPublicationType(publicationType)}, 새 출판물)`}
                  </span>
                </div>
                <div className="flex gap-2">
                  <span className="w-28 text-muted-foreground">발행본</span>
                  <span>{state.edition.name}</span>
                </div>
                <div className="flex gap-2">
                  <span className="w-28 text-muted-foreground">기본 용지 규격</span>
                  <span>
                    {templates.find((template) => template.uid === state.baseTemplateUid)?.name ??
                      state.baseTemplateUid}
                  </span>
                </div>
                <div className="flex gap-2">
                  <span className="w-28 text-muted-foreground">초기 상태</span>
                  <span>{formatEditionStatus('DRAFT')}</span>
                </div>
                <div className="flex gap-2">
                  <span className="w-28 text-muted-foreground">책 이름</span>
                  <span>{state.bookName.trim() === '' ? '생성 안 함' : state.bookName}</span>
                </div>
                <div className="flex gap-2">
                  <span className="w-28 text-muted-foreground">출처 북 구성 템플릿</span>
                  <span>
                    {selectedCompositionUid === MANUAL_COMPOSITION_VALUE
                      ? '수동 구성'
                      : selectedCompositionName}
                  </span>
                </div>
                <div className="grid gap-1">
                  <span className="w-28 text-muted-foreground">문서 ({state.items.length})</span>
                  <ul className="list-disc pl-5">
                    {state.items.map((item, index) => {
                      const assigneeName =
                        item.assigneeUserUid !== ''
                          ? users.find((user) => user.uid === item.assigneeUserUid)?.name ?? null
                          : null;
                      return (
                        <li key={item.key}>
                          {item.documentName} —{' '}
                          {templates.find((template) => template.uid === item.documentTemplateUid)
                            ?.name ?? item.documentTemplateUid}
                          {assigneeName !== null ? ` / 편집자: ${assigneeName}` : ''}
                          {(state.items.some((row) => row.isStyleSource)
                            ? item.isStyleSource
                            : index === 0)
                            ? ' ★ 스타일 소스'
                            : ''}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            {step > 1 && (
              <Button variant="outline" onClick={() => setStep((prev) => prev - 1)}>
                이전
              </Button>
            )}
            {step < 5 ? (
              <Button type="button" onClick={goNext}>
                다음
              </Button>
            ) : (
              <Button type="button" disabled={submitting} onClick={() => void handleSubmit()}>
                {submitting ? '생성 중...' : '발행본 만들기'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={inlineSaveOpen} onOpenChange={setInlineSaveOpen} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>북 구성 템플릿으로 저장</DialogTitle>
            <DialogDescription>
              현재 문서 구성을 북 구성 템플릿으로 저장합니다.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="init-save-composition-name">북 구성 템플릿 이름</Label>
            <Input
              id="init-save-composition-name"
              value={inlineSaveName}
              maxLength={200}
              onChange={(event) => setInlineSaveName(event.target.value)}
            />
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button
              type="button"
              disabled={inlineSaving}
              onClick={() => void handleSaveAsBookComposition()}
            >
              {inlineSaving ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CreateTemplateFromSpecDialogs
        specOpen={specOpen}
        onSpecOpenChange={setSpecOpen}
        titleUid={state.titleMode === 'existing' ? state.titleUid : ''}
        defaultScope={state.titleMode === 'existing' ? 'title' : 'company'}
        onCreated={handleSpecTemplateCreated}
      />
    </>
  );
}
