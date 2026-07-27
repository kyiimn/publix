import * as React from 'react';
import { z } from 'zod';
import { DAY_LABELS, type MediaResponse, outputSettingSchema } from '@paper-gen/dto';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TimePicker } from '@/components/ui/time-picker';

const mediaFormSchema = z.object({
  mediaId: z.number().int().positive('1 이상의 정수를 입력하세요'),
  name: z.string().min(1, '매체명을 입력하세요').max(128, '매체명은 128자 이하여야 합니다'),
  pressNum: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  publishDays: z.array(z.number().int().min(0).max(6)),
  serverJobTime: z.string().nullable().optional(),
  outputSetting: outputSettingSchema,
  isUse: z.boolean(),
});

export type MediaFormData = z.infer<typeof mediaFormSchema>;

interface MediaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  companyUid: string;
  companyName: string;
  media?: MediaResponse | undefined;
  onLoadData: (uid: string) => Promise<MediaResponse>;
  onSubmit: (data: MediaFormData, isEdit: boolean, mediaUid?: string) => Promise<void>;
  onDelete: (mediaUid: string) => Promise<void>;
}

export function MediaDialog({
  open,
  onOpenChange,
  onSaved,
  companyUid,
  companyName,
  media,
  onLoadData,
  onSubmit,
  onDelete,
}: MediaDialogProps): React.ReactElement {
  const isEdit = media !== undefined;

  const [form, setForm] = React.useState<MediaFormData>({
    mediaId: 1,
    name: '',
    pressNum: 0,
    publishDays: [0, 1, 2, 3, 4, 5, 6],
    serverJobTime: null,
    outputSetting: { PDF_PC: false, PDF_PRESS: false, TIFF: false },
    isUse: true,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (media) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(media.uid);
          setForm({
            mediaId: fresh.mediaId,
            name: fresh.name,
            pressNum: fresh.pressNum,
            publishDays: fresh.publishDays ?? [0, 1, 2, 3, 4, 5, 6],
            serverJobTime: fresh.serverJobTime ?? null,
            outputSetting: fresh.outputSetting,
            isUse: fresh.isUse,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({ mediaId: 1, name: '', pressNum: 0, publishDays: [0, 1, 2, 3, 4, 5, 6], serverJobTime: null, outputSetting: { PDF_PC: false, PDF_PRESS: false, TIFF: false }, isUse: true });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, media, onLoadData]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = mediaFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        const payload = {
          ...result.data,
          serverJobTime: result.data.serverJobTime ?? null,
        };
        await onSubmit(payload, isEdit, media?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, media, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!media) return;

    setSubmitting(true);
    try {
      await onDelete(media.uid);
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
  }, [media, onOpenChange, onSaved, onDelete]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '매체 수정' : '매체 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '매체 정보를 수정합니다.' : '새로운 매체를 생성합니다.'}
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
          <form id="media-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="companyName">업체명</Label>
              <Input id="companyName" value={companyName} disabled />
            </div>

            <div className="border-t" />

            {isEdit && media && (
              <div className="grid gap-2">
                <Label htmlFor="uid">UID</Label>
                <Input id="uid" value={media.uid} disabled />
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <div className="grid gap-2">
                <Label htmlFor="mediaId">매체 ID <span className="text-destructive">*</span></Label>
                <Input
                  id="mediaId"
                  type="number"
                  value={form.mediaId}
                  onChange={(e) => setForm((prev) => ({ ...prev, mediaId: Number(e.target.value) }))}
                  placeholder="1"
                  disabled={isEdit}
                />
                {fieldErrors.mediaId && (
                  <p className="text-sm text-destructive">{fieldErrors.mediaId.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="name">매체명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="매체명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
            </div>

            <div className="border-t pt-4" />

            <div className="grid gap-2">
              <Label>발행 요일</Label>
              <div className="flex gap-1">
                {DAY_LABELS.map((label, i) => {
                  const selected = (form.publishDays ?? []).includes(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`flex size-8 items-center justify-center rounded-md text-sm font-medium transition-colors ${
                        selected
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-muted-foreground hover:bg-muted/80'
                      }`}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          publishDays: selected
                            ? (prev.publishDays ?? []).filter((d) => d !== i)
                            : [...(prev.publishDays ?? []), i].sort(),
                        }))
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {fieldErrors.publishDays && (
                <p className="text-sm text-destructive">{fieldErrors.publishDays.join(', ')}</p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pressNum">제호 <span className="text-destructive">*</span></Label>
              <Input
                id="pressNum"
                type="number"
                value={form.pressNum}
                onChange={(e) => setForm((prev) => ({ ...prev, pressNum: Number(e.target.value) }))}
                placeholder="0"
              />
              <p className="text-xs text-muted-foreground">특별한 경우가 아니면 절대 수정하지 마세요.</p>
              {fieldErrors.pressNum && (
                <p className="text-sm text-destructive">{fieldErrors.pressNum.join(', ')}</p>
              )}
            </div>

            <div className="border-t pt-4" />

            <div className="grid gap-2">
              <Label>서버 작업 시간</Label>
              <TimePicker
                value={form.serverJobTime ?? null}
                onChange={(val) => setForm((prev) => ({ ...prev, serverJobTime: val }))}
              />
              <p className="text-xs text-muted-foreground">비워두면 null로 설정됩니다</p>
              {fieldErrors.serverJobTime && (
                <p className="text-sm text-destructive">{fieldErrors.serverJobTime.join(', ')}</p>
              )}
            </div>
            <div className="grid gap-2">
              <Label>출력옵션</Label>
              <div className="flex flex-col gap-2 rounded-md border p-3">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="output-pdf-pc"
                    checked={form.outputSetting.PDF_PC}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, outputSetting: { ...prev.outputSetting, PDF_PC: checked === true } }))
                    }
                  />
                  <Label htmlFor="output-pdf-pc">PC용 PDF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="output-pdf-press"
                    checked={form.outputSetting.PDF_PRESS}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, outputSetting: { ...prev.outputSetting, PDF_PRESS: checked === true } }))
                    }
                  />
                  <Label htmlFor="output-pdf-press">인쇄 PDF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="output-tiff"
                    checked={form.outputSetting.TIFF}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, outputSetting: { ...prev.outputSetting, TIFF: checked === true } }))
                    }
                  />
                  <Label htmlFor="output-tiff">인쇄 TIFF</Label>
                </div>
              </div>
            </div>

            <div className="border-t" />

            <div className="flex items-center gap-2">
              <input
                id="isUse"
                type="checkbox"
                checked={form.isUse}
                onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
                className="size-4 rounded border border-input"
              />
              <Label htmlFor="isUse">사용 여부</Label>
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
            <Button type="submit" form="media-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && media && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>매체 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{media.name}&quot; 매체를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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