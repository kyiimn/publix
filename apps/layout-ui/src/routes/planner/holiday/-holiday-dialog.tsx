import * as React from 'react';
import { z } from 'zod';
import type { HolidayResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchPlannerApi, ApiError, getErrorMessage } from '@/lib/planner-api';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const holidayFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  name: z.string().min(1, '휴간일명을 입력하세요').max(128, '휴간일명은 128자 이하여야 합니다'),
  year: z.number().int(),
  month: z.number().int().min(1, '1~12 사이의 값을 입력하세요').max(12, '1~12 사이의 값을 입력하세요'),
  day: z.number().int().min(1, '1~31 사이의 값을 입력하세요').max(31, '1~31 사이의 값을 입력하세요'),
});

type HolidayForm = z.infer<typeof holidayFormSchema>;

interface HolidayDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  holiday?: HolidayResponse | undefined;
  mediaUid?: string | undefined;
}

export function HolidayDialog({
  open,
  onOpenChange,
  onSaved,
  holiday,
  mediaUid: defaultMediaUid,
}: HolidayDialogProps): React.ReactElement {
  const isEdit = holiday !== undefined;

  const [form, setForm] = React.useState<HolidayForm>({
    mediaUid: '',
    name: '',
    year: new Date().getFullYear(),
    month: 1,
    day: 1,
  });
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchPlannerApi<MediaListResponse>('/media?sortBy=mediaId&sortOrder=asc');
        if (!cancelled && result) {
          setMedias(result.items);
        }
      } catch {
        // Silently fail
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    if (holiday) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchPlannerApi<HolidayResponse>(`/holiday/${holiday.uid}`);
          if (fresh) {
            setForm({
              mediaUid: fresh.mediaUid ?? '',
              name: fresh.name,
              year: fresh.year,
              month: fresh.month,
              day: fresh.day,
            });
          }
        } catch (err) {
          setError(getErrorMessage(err));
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
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, holiday, defaultMediaUid]);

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
        if (isEdit && holiday) {
          // Update only allows name, year, month, day
          const { mediaUid: _mediaUid, ...updateData } = result.data;
          await fetchPlannerApi<HolidayResponse>(`/holiday/${holiday.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(updateData),
          });
        } else {
          await fetchPlannerApi<HolidayResponse>('/holiday', {
            method: 'POST',
            body: JSON.stringify(result.data),
          });
        }
        onOpenChange(false);
        onSaved();
      } catch (err) {
        if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
          setFieldErrors(err.fieldErrors);
          if (err.code === 'DUPLICATE') {
            setError(getErrorMessage(err));
          }
        } else {
          setError(getErrorMessage(err));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, holiday, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!holiday) return;

    setSubmitting(true);
    try {
      await fetchPlannerApi(`/holiday/${holiday.uid}`, { method: 'DELETE' });
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      if (err instanceof ApiError) {
        setError(getErrorMessage(err));
      } else {
        setError(getErrorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  }, [holiday, onOpenChange, onSaved]);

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
                  onValueChange={(val) => setForm((prev) => ({ ...prev, mediaUid: val ?? '' }))}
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
              <div className="grid grid-cols-3 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="year">년도</Label>
                  <Input
                    id="year"
                    type="number"
                    value={form.year}
                    onChange={(e) => setForm((prev) => ({ ...prev, year: Number(e.target.value) }))}
                    placeholder="2024"
                  />
                  {fieldErrors.year && (
                    <p className="text-sm text-destructive">{fieldErrors.year.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="month">월</Label>
                  <Input
                    id="month"
                    type="number"
                    min={1}
                    max={12}
                    value={form.month}
                    onChange={(e) => setForm((prev) => ({ ...prev, month: Number(e.target.value) }))}
                    placeholder="1"
                  />
                  {fieldErrors.month && (
                    <p className="text-sm text-destructive">{fieldErrors.month.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="day">일</Label>
                  <Input
                    id="day"
                    type="number"
                    min={1}
                    max={31}
                    value={form.day}
                    onChange={(e) => setForm((prev) => ({ ...prev, day: Number(e.target.value) }))}
                    placeholder="1"
                  />
                  {fieldErrors.day && (
                    <p className="text-sm text-destructive">{fieldErrors.day.join(', ')}</p>
                  )}
                </div>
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