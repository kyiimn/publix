import * as React from 'react';
import { z } from 'zod';
import type { HolidayResponse, MediaResponse } from '@paper-gen/dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useSelectDefault } from '@/hooks/use-select-default';

/**
 * Convert a `yyyyMMdd` string to year/month/day numbers.
 *
 * @param value - Date string in `yyyyMMdd` format (e.g. "20240115")
 * @returns Object with year, month, day as numbers, or null if invalid
 *
 * @example
 * parseDateParts("20240115") // { year: 2024, month: 1, day: 15 }
 * parseDateParts("") // null
 */
function parseDateParts(value: string): { year: number; month: number; day: number } | null {
  if (!value || value.length !== 8) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) return null;
  return { year, month, day };
}

/**
 * Convert year/month/day numbers to a `yyyyMMdd` string.
 *
 * @param year - Year as number (e.g. 2024)
 * @param month - Month as number 1-12
 * @param day - Day as number 1-31
 * @returns Date string in `yyyyMMdd` format with zero-padding
 *
 * @example
 * formatDateParts(2024, 1, 15) // "20240115"
 */
function formatDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

const holidayFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  name: z.string().min(1, '휴간일명을 입력하세요').max(128, '휴간일명은 128자 이하여야 합니다'),
  year: z.number().int(),
  month: z.number().int().min(1, '1~12 사이의 값을 입력하세요').max(12, '1~12 사이의 값을 입력하세요'),
  day: z.number().int().min(1, '1~31 사이의 값을 입력하세요').max(31, '1~31 사이의 값을 입력하세요'),
});

export type HolidayFormData = z.infer<typeof holidayFormSchema>;

interface HolidayDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  holiday?: HolidayResponse | undefined;
  mediaUid?: string | undefined;
  onLoadData: (uid: string) => Promise<HolidayResponse>;
  onLoadMediaList: () => Promise<MediaResponse[]>;
  onSubmit: (data: HolidayFormData, isEdit: boolean, holidayUid?: string) => Promise<void>;
  onDelete: (holidayUid: string) => Promise<void>;
}

export function HolidayDialog({
  open,
  onOpenChange,
  onSaved,
  holiday,
  mediaUid: defaultMediaUid,
  onLoadData,
  onLoadMediaList,
  onSubmit,
  onDelete,
}: HolidayDialogProps): React.ReactElement {
  const isEdit = holiday !== undefined;

  const [form, setForm] = React.useState<HolidayFormData>({
    mediaUid: '',
    name: '',
    year: new Date().getFullYear(),
    month: 1,
    day: 1,
  });
  const [dateValue, setDateValue] = React.useState<string>('');
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const setMediaUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, mediaUid: typeof value === 'function' ? value(prev.mediaUid) : value }));
  }, []);
  useSelectDefault(form.mediaUid, setMediaUid, medias.map((m) => ({ value: m.uid })));

  const handleDateChange = React.useCallback((value: string) => {
    setDateValue(value);
    const parts = parseDateParts(value);
    if (parts) {
      setForm((prev) => ({ ...prev, year: parts.year, month: parts.month, day: parts.day }));
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const items = await onLoadMediaList();
        if (!cancelled) {
          setMedias(items);
        }
      } catch {
        // Silently fail
      }
    })();
    return () => { cancelled = true; };
  }, [open, onLoadMediaList]);

  React.useEffect(() => {
    if (!open) return;
    if (holiday) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(holiday.uid);
          setForm({
            mediaUid: fresh.mediaUid ?? '',
            name: fresh.name,
            year: fresh.year,
            month: fresh.month,
            day: fresh.day,
          });
          setDateValue(formatDateParts(fresh.year, fresh.month, fresh.day));
        } catch (err) {
          setError(String(err) || '요청을 처리할 수 없습니다.');
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({
        mediaUid: defaultMediaUid ?? '',
        name: '',
        year: new Date().getFullYear(),
        month: 1,
        day: 1,
      });
      setDateValue('');
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, holiday, defaultMediaUid, onLoadData]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = holidayFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, holiday?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, holiday, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!holiday) return;

    setSubmitting(true);
    try {
      await onDelete(holiday.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [holiday, onOpenChange, onSaved, onDelete]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '휴간일 수정' : '휴간일 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '휴간일 정보를 수정합니다.' : '새로운 휴간일을 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
          ) : (
            <form id="holiday-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {isEdit && holiday && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={holiday.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="mediaUid">매체 <span className="text-destructive">*</span></Label>
                <Select
                  value={form.mediaUid}
                  onValueChange={(val) => setMediaUid(val ?? '')}
                  disabled={isEdit}
                >
                  <SelectTrigger id="mediaUid" className="w-full">
                    <SelectValue placeholder="매체를 선택하세요">
                      {form.mediaUid ? (medias.find((m) => m.uid === form.mediaUid)?.name ?? '매체를 선택하세요') : '매체를 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {medias.map((media) => (
                      <SelectItem key={media.uid} value={media.uid}>
                        {media.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.mediaUid && (
                  <p className="text-sm text-destructive">{fieldErrors.mediaUid.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="name">명칭 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="휴간일명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="date">날짜 <span className="text-destructive">*</span></Label>
                <DatePicker
                  id="date"
                  value={dateValue}
                  onChange={handleDateChange}
                  placeholder="날짜를 선택하세요"
                />
                {fieldErrors.year && (
                  <p className="text-sm text-destructive">{fieldErrors.year.join(', ')}</p>
                )}
                {fieldErrors.month && (
                  <p className="text-sm text-destructive">{fieldErrors.month.join(', ')}</p>
                )}
                {fieldErrors.day && (
                  <p className="text-sm text-destructive">{fieldErrors.day.join(', ')}</p>
                )}
              </div>
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="holiday-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && holiday && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>휴간일 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{holiday.name}&quot; 휴간일을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleDelete} disabled={submitting}>
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}