import * as React from 'react';
import {
  BINDING_TYPE,
  EDITION_STATUS,
  canTransitionEditionStatus,
  type BindingType,
  type CreateEditionRequest,
  type EditionResponse,
  type EditionStatus,
  type ForkEditionRequest,
  type OutputPresetResponse,
  type PublicationType,
  type TitleResponse,
  type UpdateEditionRequest,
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
  DatePicker,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';
import { formatBookSyncDriftItems } from '@publix/layout-editor';
import type { EditionBookSyncDriftSummary } from '@/lib/book';
import { isoDateToPickerValue, pickerValueToIsoDate } from '@/lib/date-picker';
import { formatBindingType, formatEditionStatus } from './columns';
import { formatPublicationType } from '@/components/title';

const EMPTY_SELECT = '';

export type EditionForm = {
  titleUid: string;
  name: string;
  dueDate: string;
  printRun: string;
  outputPresetUid: string;
  editionNo: string;
  printingNo: string;
  isbn13: string;
  volumeNo: string;
  issueNo: string;
  coverDate: string;
  trimWidthMm: string;
  trimHeightMm: string;
  bindingType: string;
  paperThicknessMm: string;
  boardThicknessMm: string;
};

const emptyForm = (): EditionForm => ({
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

const isIntText = (value: string): boolean => /^\d+$/.test(value.trim());
const isDecimalText = (value: string): boolean => /^\d+(\.\d+)?$/.test(value.trim());

export type EditionPayloadResult =
  | { ok: true; create: CreateEditionRequest; update: UpdateEditionRequest }
  | { ok: false; errors: Record<string, string> };

/**
 * Validates an edition form value and builds create/update request payloads.
 *
 * The create payload includes `titleUid` and `publicationType`; the update payload
 * omits them. BOOK and MAGAZINE-only fields are included only for the matching
 * publication type so the API's type-specific validation is satisfied.
 *
 * @param form - Edition form value.
 * @param publicationType - Title publication type (BOOK or MAGAZINE).
 * @returns Validated payloads or field error messages.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildEditionPayload({ ...emptyForm(), titleUid: 't1', name: '1판', printingNo: '1' }, 'BOOK');
 * // → { ok: true, create: { titleUid: 't1', publicationType: 'BOOK', name: '1판', printingNo: 1 }, update: { name: '1판', printingNo: 1 } }
 * ```
 */
export const buildEditionPayload = (
  form: EditionForm,
  publicationType: PublicationType,
): EditionPayloadResult => {
  const errors: Record<string, string> = {};
  const name = form.name.trim();
  if (name === '') errors.name = '발행 단위명을 입력하세요';
  if (form.titleUid.trim() === '') errors.titleUid = '출판물을 선택하세요';
  if (form.printRun.trim() !== '' && !isIntText(form.printRun)) {
    errors.printRun = '0 이상의 정수를 입력하세요';
  }
  if (form.trimWidthMm.trim() !== '' && !isDecimalText(form.trimWidthMm)) {
    errors.trimWidthMm = '0 이상의 숫자를 입력하세요';
  }
  if (form.trimHeightMm.trim() !== '' && !isDecimalText(form.trimHeightMm)) {
    errors.trimHeightMm = '0 이상의 숫자를 입력하세요';
  }
  if (form.paperThicknessMm.trim() !== '' && !isDecimalText(form.paperThicknessMm)) {
    errors.paperThicknessMm = '0 이상의 숫자를 입력하세요';
  }
  if (form.boardThicknessMm.trim() !== '' && !isDecimalText(form.boardThicknessMm)) {
    errors.boardThicknessMm = '0 이상의 숫자를 입력하세요';
  }

  if (publicationType === 'BOOK') {
    if (!isIntText(form.printingNo) || Number(form.printingNo) < 1) {
      errors.printingNo = '도서는 쇄수(1 이상의 정수)가 필요합니다';
    }
    if (form.editionNo.trim() !== '' && (!isIntText(form.editionNo) || Number(form.editionNo) < 1)) {
      errors.editionNo = '1 이상의 정수를 입력하세요';
    }
    if (form.isbn13.trim() !== '' && !/^\d{13}$/.test(form.isbn13.trim())) {
      errors.isbn13 = 'ISBN-13은 13자리 숫자여야 합니다';
    }
  } else {
    if (!isIntText(form.issueNo) || Number(form.issueNo) < 1) {
      errors.issueNo = '잡지는 호수(1 이상의 정수)가 필요합니다';
    }
    if (form.volumeNo.trim() !== '' && (!isIntText(form.volumeNo) || Number(form.volumeNo) < 1)) {
      errors.volumeNo = '1 이상의 정수를 입력하세요';
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const shared: UpdateEditionRequest = {
    name,
    ...(form.dueDate !== '' && { dueDate: new Date(form.dueDate) }),
    ...(form.printRun.trim() !== '' && { printRun: Number(form.printRun) }),
    ...(form.outputPresetUid !== '' && { outputPresetUid: form.outputPresetUid }),
    ...(form.trimWidthMm.trim() !== '' && { trimWidthMm: Number(form.trimWidthMm) }),
    ...(form.trimHeightMm.trim() !== '' && { trimHeightMm: Number(form.trimHeightMm) }),
    ...(form.bindingType !== '' && { bindingType: form.bindingType as BindingType }),
    ...(form.paperThicknessMm.trim() !== '' && {
      paperThicknessMm: Number(form.paperThicknessMm),
    }),
    ...(form.boardThicknessMm.trim() !== '' && {
      boardThicknessMm: Number(form.boardThicknessMm),
    }),
  };

  const typeSpecific: UpdateEditionRequest =
    publicationType === 'BOOK'
      ? {
          printingNo: Number(form.printingNo),
          ...(form.editionNo.trim() !== '' && { editionNo: Number(form.editionNo) }),
          ...(form.isbn13.trim() !== '' && { isbn13: form.isbn13.trim() }),
        }
      : {
          issueNo: Number(form.issueNo),
          ...(form.volumeNo.trim() !== '' && { volumeNo: Number(form.volumeNo) }),
          ...(form.coverDate !== '' && { coverDate: new Date(form.coverDate) }),
        };

  const update: UpdateEditionRequest = { ...shared, ...typeSpecific };
  const create: CreateEditionRequest = {
    titleUid: form.titleUid,
    publicationType,
    name,
    ...(shared.dueDate !== undefined && { dueDate: shared.dueDate }),
    ...(shared.printRun !== undefined && { printRun: shared.printRun }),
    ...(shared.outputPresetUid !== undefined && { outputPresetUid: shared.outputPresetUid }),
    ...(shared.trimWidthMm !== undefined && { trimWidthMm: shared.trimWidthMm }),
    ...(shared.trimHeightMm !== undefined && { trimHeightMm: shared.trimHeightMm }),
    ...(shared.bindingType !== undefined && { bindingType: shared.bindingType }),
    ...(shared.paperThicknessMm !== undefined && {
      paperThicknessMm: shared.paperThicknessMm,
    }),
    ...(shared.boardThicknessMm !== undefined && {
      boardThicknessMm: shared.boardThicknessMm,
    }),
    ...(typeSpecific.printingNo !== undefined && { printingNo: typeSpecific.printingNo }),
    ...(typeSpecific.editionNo !== undefined && { editionNo: typeSpecific.editionNo }),
    ...(typeSpecific.isbn13 !== undefined && { isbn13: typeSpecific.isbn13 }),
    ...(typeSpecific.issueNo !== undefined && { issueNo: typeSpecific.issueNo }),
    ...(typeSpecific.volumeNo !== undefined && { volumeNo: typeSpecific.volumeNo }),
    ...(typeSpecific.coverDate !== undefined && { coverDate: typeSpecific.coverDate }),
  };

  return { ok: true, create, update };
};

/**
 * Builds a fork request payload from fork form fields.
 *
 * @param form - Fork dialog form fields.
 * @param publicationType - Source edition publication type.
 * @returns Fork request payload or field errors.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildForkPayload({ forkReason: 'REPRINT', name: '2판', editionNo: '', printingNo: '2', isbn13: '', volumeNo: '', issueNo: '', coverDate: '' }, 'BOOK');
 * ```
 */
export const buildForkPayload = (
  form: ForkForm,
  publicationType: PublicationType,
): { ok: true; payload: ForkEditionRequest } | { ok: false; errors: Record<string, string> } => {
  const errors: Record<string, string> = {};
  const name = form.name.trim();
  if (name === '') errors.name = '새 발행 단위명을 입력하세요';
  if (publicationType === 'BOOK') {
    if (form.editionNo.trim() !== '' && (!isIntText(form.editionNo) || Number(form.editionNo) < 1)) {
      errors.editionNo = '1 이상의 정수를 입력하세요';
    }
    if (form.printingNo.trim() !== '' && (!isIntText(form.printingNo) || Number(form.printingNo) < 1)) {
      errors.printingNo = '1 이상의 정수를 입력하세요';
    }
    if (form.isbn13.trim() !== '' && !/^\d{13}$/.test(form.isbn13.trim())) {
      errors.isbn13 = 'ISBN-13은 13자리 숫자여야 합니다';
    }
  } else {
    if (form.volumeNo.trim() !== '' && (!isIntText(form.volumeNo) || Number(form.volumeNo) < 1)) {
      errors.volumeNo = '1 이상의 정수를 입력하세요';
    }
    if (form.issueNo.trim() !== '' && (!isIntText(form.issueNo) || Number(form.issueNo) < 1)) {
      errors.issueNo = '1 이상의 정수를 입력하세요';
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const payload: ForkEditionRequest = {
    forkReason: form.forkReason,
    name,
    ...(publicationType === 'BOOK'
      ? {
          ...(form.editionNo.trim() !== '' && { editionNo: Number(form.editionNo) }),
          ...(form.printingNo.trim() !== '' && { printingNo: Number(form.printingNo) }),
          ...(form.isbn13.trim() !== '' && { isbn13: form.isbn13.trim() }),
        }
      : {
          ...(form.volumeNo.trim() !== '' && { volumeNo: Number(form.volumeNo) }),
          ...(form.issueNo.trim() !== '' && { issueNo: Number(form.issueNo) }),
          ...(form.coverDate !== '' && { coverDate: new Date(form.coverDate) }),
        }),
  };
  return { ok: true, payload };
};

export type ForkForm = {
  forkReason: 'REPRINT' | 'REVISION';
  name: string;
  editionNo: string;
  printingNo: string;
  isbn13: string;
  volumeNo: string;
  issueNo: string;
  coverDate: string;
};

type EditionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  edition?: EditionResponse | undefined;
  titles: TitleResponse[];
  outputPresets: OutputPresetResponse[];
  onLoadData: (uid: string) => Promise<EditionResponse>;
  onSubmit: (
    payload: { create: CreateEditionRequest; update: UpdateEditionRequest },
    isEdit: boolean,
    editionUid?: string,
  ) => Promise<void>;
  onDelete: (editionUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for an edition (issue/impression).
 *
 * Shows BOOK-only fields (`editionNo`, `printingNo`, `isbn13`) or MAGAZINE-only
 * fields (`volumeNo`, `issueNo`, `coverDate`) based on the selected title's
 * publication type.
 *
 * @param props - Dialog state, lookup lists, target edition, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <EditionDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   titles={titles} outputPresets={presets} edition={editing}
 *   onLoadData={loadEdition} onSubmit={saveEdition} onDelete={deleteEdition} />
 * ```
 */
export function EditionDialog({
  open,
  onOpenChange,
  onSaved,
  edition,
  titles,
  outputPresets,
  onLoadData,
  onSubmit,
  onDelete,
}: EditionDialogProps): React.ReactElement {
  const isEdit = edition !== undefined;
  const [form, setForm] = React.useState<EditionForm>(emptyForm);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const selectedTitle = titles.find((title) => title.uid === form.titleUid);
  const publicationType: PublicationType = selectedTitle?.publicationType ?? 'BOOK';

  React.useEffect(() => {
    if (!open) return;
    if (edition) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(edition.uid);
          setForm({
            titleUid: fresh.titleUid,
            name: fresh.name,
            dueDate: fresh.dueDate ? fresh.dueDate.slice(0, 10) : '',
            printRun: fresh.printRun !== null ? String(fresh.printRun) : '',
            outputPresetUid: fresh.outputPresetUid ?? '',
            editionNo: fresh.editionNo !== null ? String(fresh.editionNo) : '',
            printingNo: fresh.printingNo !== null ? String(fresh.printingNo) : '',
            isbn13: fresh.isbn13 ?? '',
            volumeNo: fresh.volumeNo !== null ? String(fresh.volumeNo) : '',
            issueNo: fresh.issueNo !== null ? String(fresh.issueNo) : '',
            coverDate: fresh.coverDate ? fresh.coverDate.slice(0, 10) : '',
            trimWidthMm: fresh.trimWidthMm !== null ? String(fresh.trimWidthMm) : '',
            trimHeightMm: fresh.trimHeightMm !== null ? String(fresh.trimHeightMm) : '',
            bindingType: fresh.bindingType ?? '',
            paperThicknessMm: fresh.paperThicknessMm !== null ? String(fresh.paperThicknessMm) : '',
            boardThicknessMm: fresh.boardThicknessMm !== null ? String(fresh.boardThicknessMm) : '',
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(emptyForm());
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, edition, onLoadData]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const built = buildEditionPayload(form, publicationType);
      if (!built.ok) {
        setFieldErrors(built.errors);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit({ create: built.create, update: built.update }, isEdit, edition?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, publicationType, isEdit, edition, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!edition) return;
    setSubmitting(true);
    try {
      await onDelete(edition.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [edition, onDelete, onOpenChange, onSaved]);

  const err = (key: string): React.ReactNode =>
    fieldErrors[key] ? <p className="text-sm text-destructive">{fieldErrors[key]}</p> : null;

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
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '발행 단위 수정' : '발행 단위 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? '초안 상태의 발행 단위 정보를 수정합니다.'
                : '출판물 아래에 새 발행 단위를 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              불러오는 중...
            </div>
          ) : (
            <form id="edition-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="edition-title">출판물</Label>
                  <Select
                    value={form.titleUid === '' ? null : form.titleUid}
                    onValueChange={(value) => {
                      if (value !== null) setForm((prev) => ({ ...prev, titleUid: value }));
                    }}
                  >
                    <SelectTrigger id="edition-title" className="w-full" disabled={isEdit}>
                      <SelectValue placeholder="출판물을 선택하세요">
                        {selectedTitle?.name ?? '출판물을 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {titles.map((title) => (
                        <SelectItem key={title.uid} value={title.uid}>
                          {title.name} ({formatPublicationType(title.publicationType)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {err('titleUid')}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-name">
                    발행 단위명 <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="edition-name"
                    value={form.name}
                    onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="예: 초판 1쇄"
                  />
                  {err('name')}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-dueDate">마감일</Label>
                  <DatePicker
                    id="edition-dueDate"
                    value={isoDateToPickerValue(form.dueDate)}
                    onChange={(value) =>
                      setForm((prev) => ({ ...prev, dueDate: pickerValueToIsoDate(value) }))
                    }
                    placeholder="마감일을 선택하세요"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-printRun">인쇄 부수</Label>
                  <UnitInput
                    id="edition-printRun"
                    min={0}
                    step={1}
                    showStepButtons2
                    value={form.printRun === '' ? null : Number(form.printRun)}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, printRun: event.target.value }))
                    }
                  />
                  {err('printRun')}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-preset">출력 프리셋</Label>
                  <Select
                    value={form.outputPresetUid}
                    onValueChange={(value) => {
                      if (value !== null) {
                        setForm((prev) => ({ ...prev, outputPresetUid: value }));
                      }
                    }}
                  >
                    <SelectTrigger id="edition-preset" className="w-full">
                      <SelectValue placeholder="출력 프리셋을 선택하세요">
                        {outputPresets.find((preset) => preset.uid === form.outputPresetUid)?.name ??
                          '출력 프리셋 없음'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={EMPTY_SELECT}>출력 프리셋 없음</SelectItem>
                      {outputPresets.map((preset) => (
                        <SelectItem key={preset.uid} value={preset.uid}>
                          {preset.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-bindingType">제본 방식</Label>
                  <Select
                    value={form.bindingType}
                    onValueChange={(value) => {
                      if (value !== null) setForm((prev) => ({ ...prev, bindingType: value }));
                    }}
                  >
                    <SelectTrigger id="edition-bindingType" className="w-full">
                      <SelectValue placeholder="제본 방식을 선택하세요">
                        {form.bindingType === ''
                          ? '제본 방식 없음'
                          : formatBindingType(form.bindingType as BindingType)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={EMPTY_SELECT}>제본 방식 없음</SelectItem>
                      {BINDING_TYPE.map((binding) => (
                        <SelectItem key={binding} value={binding}>
                          {formatBindingType(binding)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {publicationType === 'BOOK' ? (
                <div className="grid grid-cols-3 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="edition-printingNo">
                      쇄수 <span className="text-destructive">*</span>
                    </Label>
                    <UnitInput
                      id="edition-printingNo"
                      min={1}
                      step={1}
                      showStepButtons2
                      value={form.printingNo === '' ? null : Number(form.printingNo)}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, printingNo: event.target.value }))
                      }
                    />
                    {err('printingNo')}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="edition-editionNo">판수</Label>
                    <UnitInput
                      id="edition-editionNo"
                      min={1}
                      step={1}
                      showStepButtons2
                      value={form.editionNo === '' ? null : Number(form.editionNo)}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, editionNo: event.target.value }))
                      }
                    />
                    {err('editionNo')}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="edition-isbn13">ISBN-13</Label>
                    <Input
                      id="edition-isbn13"
                      value={form.isbn13}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, isbn13: event.target.value }))
                      }
                    />
                    {err('isbn13')}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="edition-issueNo">
                      호수 <span className="text-destructive">*</span>
                    </Label>
                    <UnitInput
                      id="edition-issueNo"
                      min={1}
                      step={1}
                      showStepButtons2
                      value={form.issueNo === '' ? null : Number(form.issueNo)}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, issueNo: event.target.value }))
                      }
                    />
                    {err('issueNo')}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="edition-volumeNo">권수</Label>
                    <UnitInput
                      id="edition-volumeNo"
                      min={1}
                      step={1}
                      showStepButtons2
                      value={form.volumeNo === '' ? null : Number(form.volumeNo)}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, volumeNo: event.target.value }))
                      }
                    />
                    {err('volumeNo')}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="edition-coverDate">표지 날짜</Label>
                    <DatePicker
                      id="edition-coverDate"
                      value={isoDateToPickerValue(form.coverDate)}
                      onChange={(value) =>
                        setForm((prev) => ({ ...prev, coverDate: pickerValueToIsoDate(value) }))
                      }
                      placeholder="표지 날짜를 선택하세요"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-4 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="edition-trimWidth">재단 폭</Label>
                  <UnitInput
                    id="edition-trimWidth"
                    min={0}
                    step={0.1}
                    unit="mm"
                    showStepButtons2
                    value={form.trimWidthMm === '' ? null : Number(form.trimWidthMm)}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, trimWidthMm: event.target.value }))
                    }
                  />
                  {err('trimWidthMm')}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-trimHeight">재단 높이</Label>
                  <UnitInput
                    id="edition-trimHeight"
                    min={0}
                    step={0.1}
                    unit="mm"
                    showStepButtons2
                    value={form.trimHeightMm === '' ? null : Number(form.trimHeightMm)}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, trimHeightMm: event.target.value }))
                    }
                  />
                  {err('trimHeightMm')}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-paper">내지 두께</Label>
                  <UnitInput
                    id="edition-paper"
                    min={0}
                    step={0.1}
                    unit="mm"
                    showStepButtons2
                    value={form.paperThicknessMm === '' ? null : Number(form.paperThicknessMm)}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, paperThicknessMm: event.target.value }))
                    }
                  />
                  {err('paperThicknessMm')}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edition-board">표지 두께</Label>
                  <UnitInput
                    id="edition-board"
                    min={0}
                    step={0.1}
                    unit="mm"
                    showStepButtons2
                    value={form.boardThicknessMm === '' ? null : Number(form.boardThicknessMm)}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, boardThicknessMm: event.target.value }))
                    }
                  />
                  {err('boardThicknessMm')}
                </div>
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
            <Button type="submit" form="edition-form" disabled={submitting || loading}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && edition && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>발행 단위 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{edition.name}&quot; 발행 단위를 삭제하시겠습니까? 문서 또는 북이 있으면
                삭제할 수 없습니다.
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

type EditionStatusCheckPhase = 'form' | 'checking' | 'warned' | 'check-error';

type EditionStatusDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  edition: EditionResponse | undefined;
  onSubmit: (edition: EditionResponse, to: EditionStatus) => Promise<void>;
  checkSyncDrift?: (
    edition: EditionResponse,
    to: EditionStatus,
  ) => Promise<EditionBookSyncDriftSummary | null>;
};

/**
 * Renders the edition lifecycle status transition dialog.
 *
 * Shows only targets allowed by `EDITION_STATUS_TRANSITIONS` and submits
 * `PATCH /editions/:uid/status`.
 *
 * @param props - Dialog state, target edition, and submit handler.
 * @returns The status change dialog element.
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <EditionStatusDialog open={open} onOpenChange={setOpen} edition={edition} onSubmit={changeStatus} />
 * ```
 */
export function EditionStatusDialog({
  open,
  onOpenChange,
  edition,
  onSubmit,
  checkSyncDrift,
}: EditionStatusDialogProps): React.ReactElement {
  const [target, setTarget] = React.useState<EditionStatus | ''>('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [phase, setPhase] = React.useState<EditionStatusCheckPhase>('form');
  const [warning, setWarning] = React.useState<EditionBookSyncDriftSummary | null>(null);
  const checkSeqRef = React.useRef(0);

  React.useEffect(() => {
    checkSeqRef.current += 1;
    if (open) {
      setTarget('');
      setError(null);
      setSubmitting(false);
      setPhase('form');
      setWarning(null);
    }
  }, [open]);

  React.useEffect(() => {
    checkSeqRef.current += 1;
    setPhase('form');
    setWarning(null);
  }, [target]);

  const allowedTargets = edition
    ? EDITION_STATUS.filter((status) => canTransitionEditionStatus(edition.status, status))
    : [];

  const submitTo = React.useCallback(
    async (selectedEdition: EditionResponse, selectedTarget: EditionStatus): Promise<void> => {
      await onSubmit(selectedEdition, selectedTarget);
      onOpenChange(false);
    },
    [onSubmit, onOpenChange],
  );

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!edition || target === '') {
        setError('변경할 상태를 선택하세요.');
        return;
      }
      if (submitting) return;
      const needsCheck =
        phase === 'form' &&
        checkSyncDrift !== undefined &&
        (target === 'IN_REVIEW' || target === 'APPROVED');
      setError(null);
      setSubmitting(true);
      try {
        if (needsCheck && checkSyncDrift !== undefined) {
          const seq = ++checkSeqRef.current;
          setPhase('checking');
          try {
            const result = await checkSyncDrift(edition, target);
            if (seq !== checkSeqRef.current) return;
            if (result !== null && result.driftedCount > 0) {
              setWarning(result);
              setPhase('warned');
              return;
            }
            setPhase('form');
          } catch {
            if (seq !== checkSeqRef.current) return;
            setPhase('check-error');
            return;
          }
        }
        await submitTo(edition, target);
      } catch (err) {
        const message = err instanceof Error ? err.message : '상태 변경에 실패했습니다.';
        setError(message);
        setPhase((prev) => (prev === 'checking' ? 'form' : prev));
      } finally {
        setSubmitting(false);
      }
    },
    [edition, target, submitting, phase, checkSyncDrift, submitTo],
  );

  const submitLabel =
    phase === 'checking'
      ? '확인 중...'
      : submitting
        ? '변경 중...'
        : phase === 'warned' || phase === 'check-error'
          ? '계속 상태 변경'
          : '변경';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>발행 단위 상태 변경</DialogTitle>
          <DialogDescription>
            {edition
              ? `"${edition.name}" — 현재 상태: ${formatEditionStatus(edition.status)}`
              : ''}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {phase === 'checking' && (
          <div role="status" className="text-sm text-muted-foreground">
            확인 중...
          </div>
        )}
        {phase === 'warned' && warning !== null && (
          <div
            data-edition-sync-drift-warning
            className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <p>스타일 동기화가 필요한 문서가 있습니다. 비차단 안내이며, 계속 상태 변경하면 진행합니다.</p>
            {warning.books.map((book) => (
              <section key={book.bookUid} className="mt-2">
                <p className="font-medium">{book.bookName}:</p>
                <ul className="list-disc pl-5">
                  {book.lines.map((line) => (
                    <li key={line.documentId}>
                      {line.documentTitle}: {formatBookSyncDriftItems(line.items)}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {phase === 'check-error' && (
          <div role="status" className="border bg-muted px-4 py-3 text-sm">
            동기화 상태를 확인할 수 없습니다. 계속 진행할 수 있습니다.
          </div>
        )}
        <form id="edition-status-form" onSubmit={handleSubmit} className="grid gap-2 py-2">
          <Label htmlFor="edition-status-target">변경할 상태</Label>
          <Select
            value={target}
            disabled={submitting || phase === 'checking'}
            onValueChange={(value) => {
              if (value !== null) setTarget(value as EditionStatus);
            }}
          >
            <SelectTrigger id="edition-status-target" className="w-full">
              <SelectValue placeholder="상태를 선택하세요">
                {target === '' ? '상태를 선택하세요' : formatEditionStatus(target)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowedTargets.map((status) => (
                <SelectItem key={status} value={status}>
                  {formatEditionStatus(status)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="edition-status-form" disabled={submitting}>
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ForkDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  edition: EditionResponse | undefined;
  publicationType: PublicationType;
  onSubmit: (edition: EditionResponse, payload: ForkEditionRequest) => Promise<void>;
};

/**
 * Renders the edition fork dialog (REPRINT or REVISION) for a PUBLISHED/ARCHIVED edition.
 *
 * @param props - Dialog state, source edition, publication type, and submit handler.
 * @returns The fork dialog element.
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <ForkDialog open={open} onOpenChange={setOpen} edition={edition} publicationType="BOOK" onSubmit={forkEdition} />
 * ```
 */
export function ForkDialog({
  open,
  onOpenChange,
  edition,
  publicationType,
  onSubmit,
}: ForkDialogProps): React.ReactElement {
  const [form, setForm] = React.useState<ForkForm>({
    forkReason: 'REPRINT',
    name: '',
    editionNo: '',
    printingNo: '',
    isbn13: '',
    volumeNo: '',
    issueNo: '',
    coverDate: '',
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setForm({
      forkReason: 'REPRINT',
      name: '',
      editionNo: '',
      printingNo: '',
      isbn13: '',
      volumeNo: '',
      issueNo: '',
      coverDate: '',
    });
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!edition) return;
      const built = buildForkPayload(form, publicationType);
      if (!built.ok) {
        setFieldErrors(built.errors);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(edition, built.payload);
        onOpenChange(false);
      } catch (err) {
        const message = err instanceof Error ? err.message : '복제에 실패했습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [edition, form, publicationType, onSubmit, onOpenChange],
  );

  const err = (key: string): React.ReactNode =>
    fieldErrors[key] ? <p className="text-sm text-destructive">{fieldErrors[key]}</p> : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>발행 단위 복제</DialogTitle>
          <DialogDescription>
            {edition
              ? `"${edition.name}" 발행 단위를 복제해 새 초안을 만듭니다.`
              : ''}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        <form id="edition-fork-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="fork-reason">복제 사유</Label>
              <Select
                value={form.forkReason}
                onValueChange={(value) => {
                  if (value === 'REPRINT' || value === 'REVISION') {
                    setForm((prev) => ({ ...prev, forkReason: value }));
                  }
                }}
              >
                <SelectTrigger id="fork-reason" className="w-full">
                  <SelectValue placeholder="사유">
                    {form.forkReason === 'REPRINT' ? '재쇄' : '개정'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="REPRINT">재쇄</SelectItem>
                  <SelectItem value="REVISION">개정</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="fork-name">
                새 발행 단위명 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="fork-name"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              />
              {err('name')}
            </div>
          </div>
          {publicationType === 'BOOK' ? (
            <div className="grid grid-cols-3 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="fork-editionNo">판수</Label>
                <UnitInput
                  id="fork-editionNo"
                  min={1}
                  step={1}
                  showStepButtons2
                  value={form.editionNo === '' ? null : Number(form.editionNo)}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, editionNo: event.target.value }))
                  }
                />
                {err('editionNo')}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fork-printingNo">쇄수</Label>
                <UnitInput
                  id="fork-printingNo"
                  min={1}
                  step={1}
                  showStepButtons2
                  value={form.printingNo === '' ? null : Number(form.printingNo)}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, printingNo: event.target.value }))
                  }
                />
                {err('printingNo')}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fork-isbn13">ISBN-13</Label>
                <Input
                  id="fork-isbn13"
                  value={form.isbn13}
                  onChange={(event) => setForm((prev) => ({ ...prev, isbn13: event.target.value }))}
                />
                {err('isbn13')}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="fork-volumeNo">권수</Label>
                <UnitInput
                  id="fork-volumeNo"
                  min={1}
                  step={1}
                  showStepButtons2
                  value={form.volumeNo === '' ? null : Number(form.volumeNo)}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, volumeNo: event.target.value }))
                  }
                />
                {err('volumeNo')}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fork-issueNo">호수</Label>
                <UnitInput
                  id="fork-issueNo"
                  min={1}
                  step={1}
                  showStepButtons2
                  value={form.issueNo === '' ? null : Number(form.issueNo)}
                  onChange={(event) => setForm((prev) => ({ ...prev, issueNo: event.target.value }))}
                />
                {err('issueNo')}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fork-coverDate">표지 날짜</Label>
                <DatePicker
                  id="fork-coverDate"
                  value={isoDateToPickerValue(form.coverDate)}
                  onChange={(value) =>
                    setForm((prev) => ({ ...prev, coverDate: pickerValueToIsoDate(value) }))
                  }
                  placeholder="표지 날짜를 선택하세요"
                />
              </div>
            </div>
          )}
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="edition-fork-form" disabled={submitting}>
            {submitting ? '복제 중...' : '복제'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
