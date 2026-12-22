import * as React from 'react';
import { z } from 'zod';
import type { ColorResponse, CreateColorRequest } from '@publix/dtp-dto';
import { cmykByteToPercent, cmykPercentToByte } from '@publix/core';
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
  CmykColorPicker,
  cmykToHex,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
  UnitInput,
} from '@publix/ui';

const percentText = z
  .string()
  .trim()
  .regex(/^\d+$/, '0~100 정수를 입력하세요')
  .refine((value) => Number(value) <= 100, '0~100 정수를 입력하세요');

const colorFormSchema = z.object({
  name: z.string().trim().min(1, '색상명을 입력하세요').max(128, '색상명은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다'),
  c: percentText,
  m: percentText,
  y: percentText,
  k: percentText,
  sort: z.string().trim().regex(/^\d+$/, '정렬 순서는 0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

export type ColorFormData = z.infer<typeof colorFormSchema>;

const EMPTY_FORM: ColorFormData = {
  name: '',
  description: '',
  c: '0',
  m: '0',
  y: '0',
  k: '0',
  sort: '0',
  isUse: true,
};

/** CMYK channel keys in form order. */
const CMYK_CHANNELS = ['c', 'm', 'y', 'k'] as const;

/** Parses a CMYK percent text field into a number (0 when not a valid integer). */
const toChannelNumber = (value: string): number => (/^\d+$/.test(value) ? Number(value) : 0);

/**
 * Converts a validated color form value into an API create/update request.
 *
 * @param form - Validated color form value.
 * @returns Color request payload with numeric CMYK percentages (0–100).
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * toColorPayload({ name: 'Cyan', description: '', c: '100', m: '0', y: '0', k: '0', sort: '0', isUse: true });
 * // → { name: 'Cyan', description: '', c: 100, m: 0, y: 0, k: 0, sort: 0, isUse: true }
 * ```
 */
export const toColorPayload = (form: ColorFormData): CreateColorRequest => ({
  name: form.name,
  description: form.description,
  c: Number(form.c),
  m: Number(form.m),
  y: Number(form.y),
  k: Number(form.k),
  sort: Number(form.sort),
  isUse: form.isUse,
});

type ColorDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  color?: ColorResponse | undefined;
  onLoadData: (uid: string) => Promise<ColorResponse>;
  onSubmit: (data: ColorFormData, isEdit: boolean, colorUid?: string) => Promise<void>;
  onDelete: (colorUid: string) => Promise<void>;
};

/**
 * Create/edit dialog for a company CMYK color — a port of the CTS color dialog
 * layout (two-column form, color picker + hex swatch + channel inputs), adapted
 * to the DTP 0–100 percentage domain. The 0–255 `CmykColorPicker` is bridged via
 * `cmykPercentToByte`/`cmykByteToPercent`.
 *
 * @param props - Dialog state, target color, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <ColorDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   color={editing} onLoadData={loadColor} onSubmit={saveColor} onDelete={deleteColor} />
 * ```
 */
export const ColorDialog = ({
  open,
  onOpenChange,
  onSaved,
  color,
  onLoadData,
  onSubmit,
  onDelete,
}: ColorDialogProps): React.ReactElement => {
  const isEdit = color !== undefined;

  const [form, setForm] = React.useState<ColorFormData>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (color) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(color.uid);
          setForm({
            name: fresh.name,
            description: fresh.description ?? '',
            c: String(fresh.c),
            m: String(fresh.m),
            y: String(fresh.y),
            k: String(fresh.k),
            sort: String(fresh.sort),
            isUse: fresh.isUse,
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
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
  }, [open, color, onLoadData]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const parsed = colorFormSchema.safeParse(form);
      if (!parsed.success) {
        setFieldErrors(parsed.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(parsed.data, isEdit, color?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, color, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!color) return;
    setSubmitting(true);
    try {
      await onDelete(color.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message =
        err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [color, onDelete, onOpenChange, onSaved]);

  const cNum = toChannelNumber(form.c);
  const mNum = toChannelNumber(form.m);
  const yNum = toChannelNumber(form.y);
  const kNum = toChannelNumber(form.k);
  const hexPreview = cmykToHex(
    cmykPercentToByte(cNum),
    cmykPercentToByte(mNum),
    cmykPercentToByte(yNum),
    cmykPercentToByte(kNum),
  );
  const channelError = [fieldErrors.c, fieldErrors.m, fieldErrors.y, fieldErrors.k]
    .flat()
    .filter(Boolean)
    .join(', ');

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
        <DialogContent className="sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '색상 수정' : '색상 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '색상 정보를 수정합니다.' : '새로운 색상을 생성합니다.'} (CMYK 0~100%)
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
            <form id="color-form" onSubmit={handleSubmit} className="grid grid-cols-[1fr_220px] gap-6 py-2">
              {/* 왼쪽 열: 텍스트 필드 */}
              <div className="flex flex-col gap-4">
                {isEdit && color && (
                  <div className="grid gap-2">
                    <Label htmlFor="uid">UID</Label>
                    <Input id="uid" value={color.uid} disabled />
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="name">
                    색상명 <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="name"
                    value={form.name}
                    onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="색상명을 입력하세요"
                  />
                  {fieldErrors.name && (
                    <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="description">설명</Label>
                  <Textarea
                    id="description"
                    value={form.description}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, description: event.target.value }))
                    }
                    placeholder="색상 설명 (선택)"
                  />
                  {fieldErrors.description && (
                    <p className="text-sm text-destructive">
                      {fieldErrors.description.join(', ')}
                    </p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="sort">정렬 순서</Label>
                  <UnitInput
                    id="sort"
                    min={0}
                    step={1}
                    placeholder="0"
                    value={form.sort === '' ? null : Number(form.sort)}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, sort: event.target.value }))
                    }
                    showStepButtons2
                  />
                  <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                  {fieldErrors.sort && (
                    <p className="text-sm text-destructive">{fieldErrors.sort.join(', ')}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="isUse"
                    type="checkbox"
                    checked={form.isUse}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, isUse: event.target.checked }))
                    }
                    className="size-4 rounded border border-input"
                  />
                  <Label htmlFor="isUse">사용 여부</Label>
                </div>
              </div>

              {/* 오른쪽 열: 컬러피커 + CMYK */}
              <div className="flex flex-col gap-4">
                <CmykColorPicker
                  cyan={cmykPercentToByte(cNum)}
                  magenta={cmykPercentToByte(mNum)}
                  yellow={cmykPercentToByte(yNum)}
                  black={cmykPercentToByte(kNum)}
                  onChange={({ cyan, magenta, yellow, black }) =>
                    setForm((prev) => ({
                      ...prev,
                      c: String(cmykByteToPercent(cyan)),
                      m: String(cmykByteToPercent(magenta)),
                      y: String(cmykByteToPercent(yellow)),
                      k: String(cmykByteToPercent(black)),
                    }))
                  }
                />
                {/* 색상 미리보기 */}
                <div className="h-6 w-full border" style={{ backgroundColor: hexPreview }} />
                <div className="grid grid-cols-2 gap-2">
                  {CMYK_CHANNELS.map((channel) => (
                    <div key={channel} className="grid gap-1">
                      <Label htmlFor={channel} className="text-xs">
                        {channel.toUpperCase()}
                      </Label>
                      <UnitInput
                        id={channel}
                        min={0}
                        max={100}
                        step={1}
                        value={form[channel] === '' ? null : Number(form[channel])}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, [channel]: event.target.value }))
                        }
                        showStepButtons2
                      />
                    </div>
                  ))}
                </div>
                {channelError && <p className="text-sm text-destructive">{channelError}</p>}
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
            <Button type="submit" form="color-form" disabled={submitting || loading}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && color && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>색상 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{color.name}&quot; 색상을 삭제하시겠습니까?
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
};
