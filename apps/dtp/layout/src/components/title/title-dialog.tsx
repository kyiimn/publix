import * as React from 'react';
import { z } from 'zod';
import {
  PUBLICATION_TYPE,
  publicationTypeSchema,
  type CreateTitleRequest,
  type PublicationType,
  type TitleResponse,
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
} from '@publix/ui';
import { formatPublicationType } from './columns';

const titleFormSchema = z.object({
  name: z.string().trim().min(1, '출판물명을 입력하세요').max(200, '출판물명은 200자 이하여야 합니다'),
  publicationType: publicationTypeSchema,
  subtitle: z.string().max(255, '부제는 255자 이하여야 합니다'),
  imprint: z.string().max(100, '임프린트는 100자 이하여야 합니다'),
  series: z.string().max(100, '시리즈는 100자 이하여야 합니다'),
  issn: z.string().max(9, 'ISSN은 9자 이하여야 합니다'),
});

export type TitleFormData = z.infer<typeof titleFormSchema>;

const EMPTY_FORM: TitleFormData = {
  name: '',
  publicationType: 'BOOK',
  subtitle: '',
  imprint: '',
  series: '',
  issn: '',
};

/**
 * Converts a title form value into a create/update request payload.
 *
 * @param form - Validated title form value.
 * @returns Title create/update request payload (empty optional strings are sent as '').
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * toTitlePayload({ name: '주간지', publicationType: 'MAGAZINE', subtitle: '', imprint: '', series: '', issn: '' });
 * ```
 */
export const toTitlePayload = (form: TitleFormData): CreateTitleRequest => ({
  name: form.name,
  publicationType: form.publicationType,
  subtitle: form.subtitle,
  imprint: form.imprint,
  series: form.series,
  issn: form.issn,
});

type TitleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  title?: TitleResponse | undefined;
  onLoadData: (uid: string) => Promise<TitleResponse>;
  onSubmit: (data: TitleFormData, isEdit: boolean, titleUid?: string) => Promise<void>;
  onDelete: (titleUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for a publication title.
 *
 * @param props - Dialog state, target title, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <TitleDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   title={editing} onLoadData={loadTitle} onSubmit={saveTitle} onDelete={deleteTitle} />
 * ```
 */
export function TitleDialog({
  open,
  onOpenChange,
  onSaved,
  title,
  onLoadData,
  onSubmit,
  onDelete,
}: TitleDialogProps): React.ReactElement {
  const isEdit = title !== undefined;

  const [form, setForm] = React.useState<TitleFormData>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (title) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(title.uid);
          setForm({
            name: fresh.name,
            publicationType: fresh.publicationType,
            subtitle: fresh.subtitle ?? '',
            imprint: fresh.imprint ?? '',
            series: fresh.series ?? '',
            issn: fresh.issn ?? '',
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(EMPTY_FORM);
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, title, onLoadData]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const parsed = titleFormSchema.safeParse(form);
      if (!parsed.success) {
        setFieldErrors(parsed.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(parsed.data, isEdit, title?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, title, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!title) return;
    setSubmitting(true);
    try {
      await onDelete(title.uid);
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
  }, [title, onDelete, onOpenChange, onSaved]);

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
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '출판물 수정' : '출판물 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? '출판물 정보를 수정합니다. 발행 단위가 있으면 종류는 변경할 수 없습니다.'
                : '새 출판물(Title)을 생성합니다.'}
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
            <form id="title-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="title-name">
                  출판물명 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="title-name"
                  value={form.name}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="출판물명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="title-publicationType">종류</Label>
                <Select
                  value={form.publicationType}
                  onValueChange={(value) => {
                    const parsed = publicationTypeSchema.safeParse(value);
                    if (parsed.success) {
                      setForm((prev) => ({ ...prev, publicationType: parsed.data as PublicationType }));
                    }
                  }}
                >
                  <SelectTrigger id="title-publicationType" className="w-full">
                    <SelectValue placeholder="종류를 선택하세요">
                      {formatPublicationType(form.publicationType)}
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
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="title-subtitle">부제</Label>
                  <Input
                    id="title-subtitle"
                    value={form.subtitle}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, subtitle: event.target.value }))
                    }
                  />
                  {fieldErrors.subtitle && (
                    <p className="text-sm text-destructive">{fieldErrors.subtitle.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="title-imprint">임프린트</Label>
                  <Input
                    id="title-imprint"
                    value={form.imprint}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, imprint: event.target.value }))
                    }
                  />
                  {fieldErrors.imprint && (
                    <p className="text-sm text-destructive">{fieldErrors.imprint.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="title-series">시리즈</Label>
                  <Input
                    id="title-series"
                    value={form.series}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, series: event.target.value }))
                    }
                  />
                  {fieldErrors.series && (
                    <p className="text-sm text-destructive">{fieldErrors.series.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="title-issn">ISSN</Label>
                  <Input
                    id="title-issn"
                    value={form.issn}
                    onChange={(event) => setForm((prev) => ({ ...prev, issn: event.target.value }))}
                  />
                  {fieldErrors.issn && (
                    <p className="text-sm text-destructive">{fieldErrors.issn.join(', ')}</p>
                  )}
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
            <Button type="submit" form="title-form" disabled={submitting || loading}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && title && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>출판물 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{title.name}&quot; 출판물을 삭제하시겠습니까? 발행 단위 또는 기사가 있으면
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
