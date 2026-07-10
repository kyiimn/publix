import * as React from 'react';
import { z } from 'zod';
import type { AdResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { adPositionSchema, adPositionValues, adPositionLabels, type AdPosition } from '@paper-gen/dto';
import { fetchAdminApi, ApiError, getErrorMessage } from '@/lib/admin-api';
import { AdPositionVisualizer } from '@/components/ui/ad-position-visualizer';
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
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const adFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  name: z.string().min(1, '광고규격명을 입력하세요').max(128, '광고규격명은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional().default(''),
  height: z.number().int().positive('1 이상의 정수를 입력하세요'),
  width: z.number().int().positive('1 이상의 정수를 입력하세요'),
  position: adPositionSchema,
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type AdForm = z.infer<typeof adFormSchema>;

interface AdDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  ad?: AdResponse | undefined;
  mediaUid?: string | undefined;
}

export function AdDialog({
  open,
  onOpenChange,
  onSaved,
  ad,
  mediaUid: defaultMediaUid,
}: AdDialogProps): React.ReactElement {
  const isEdit = ad !== undefined;

  const [form, setForm] = React.useState<AdForm>({
    mediaUid: '',
    name: '',
    description: '',
    height: 1,
    width: 1,
    position: 'LEFT_BOTTOM',
    sort: 0,
    isUse: true,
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
        const result = await fetchAdminApi<MediaListResponse>('/media?sortBy=mediaId&sortOrder=asc');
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
    if (ad) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchAdminApi<AdResponse>(`/ad/${ad.uid}`);
          if (fresh) {
            setForm({
              mediaUid: fresh.mediaUid,
              name: fresh.name,
              description: fresh.description ?? '',
              height: fresh.height,
              width: fresh.width,
              position: fresh.position,
              sort: fresh.sort,
              isUse: fresh.isUse,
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
        description: '',
        height: 1,
        width: 1,
        position: 'LEFT_BOTTOM',
        sort: 0,
        isUse: true,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, ad, defaultMediaUid]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = adFormSchema.safeParse(form);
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
          description: result.data.description || undefined,
        };

        if (isEdit && ad) {
          const { mediaUid: _mediaUid, ...updateData } = payload;
          await fetchAdminApi<AdResponse>(`/ad/${ad.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(updateData),
          });
        } else {
          await fetchAdminApi<AdResponse>('/ad', {
            method: 'POST',
            body: JSON.stringify(payload),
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
    [form, isEdit, ad, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!ad) return;

    setSubmitting(true);
    try {
      await fetchAdminApi(`/ad/${ad.uid}`, { method: 'DELETE' });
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
  }, [ad, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '광고규격 수정' : '광고규격 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '광고규격 정보를 수정합니다.' : '새로운 광고규격을 생성합니다.'}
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
            <div className="flex gap-6">
              <form id="ad-form" onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 py-2">
                {isEdit && ad && (
                  <div className="grid gap-2">
                    <Label htmlFor="uid">UID</Label>
                    <Input id="uid" value={ad.uid} disabled />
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
                  <Label htmlFor="name">광고규격명 <span className="text-destructive">*</span></Label>
                  <Input
                    id="name"
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="광고규격명을 입력하세요"
                  />
                  {fieldErrors.name && (
                    <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="description">설명</Label>
                  <Textarea
                    id="description"
                    value={form.description ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder="광고규격 설명 (선택)"
                  />
                  {fieldErrors.description && (
                    <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="height">높이 <span className="text-destructive">*</span></Label>
                    <Input
                      id="height"
                      type="number"
                      value={form.height}
                      onChange={(e) => setForm((prev) => ({ ...prev, height: Number(e.target.value) }))}
                      placeholder="1"
                    />
                    {fieldErrors.height && (
                      <p className="text-sm text-destructive">{fieldErrors.height.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="width">너비 <span className="text-destructive">*</span></Label>
                    <Input
                      id="width"
                      type="number"
                      value={form.width}
                      onChange={(e) => setForm((prev) => ({ ...prev, width: Number(e.target.value) }))}
                      placeholder="1"
                    />
                    {fieldErrors.width && (
                      <p className="text-sm text-destructive">{fieldErrors.width.join(', ')}</p>
                    )}
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="position">위치 <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.position}
                    onValueChange={(val) => setForm((prev) => ({ ...prev, position: val as AdPosition }))}
                  >
                    <SelectTrigger id="position" className="w-full">
                      <SelectValue placeholder="위치를 선택하세요">
                        {form.position ? adPositionLabels[form.position] : '위치를 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {adPositionValues.map((pos) => (
                        <SelectItem key={pos} value={pos}>
                          {adPositionLabels[pos]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.position && (
                    <p className="text-sm text-destructive">{fieldErrors.position.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="sort">정렬 순서</Label>
                  <Input
                    id="sort"
                    type="number"
                    value={form.sort}
                    onChange={(e) => setForm((prev) => ({ ...prev, sort: Number(e.target.value) }))}
                    placeholder="0"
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
                    onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
                    className="size-4 rounded border border-input"
                  />
                  <Label htmlFor="isUse">사용 여부</Label>
                </div>
              </form>
              <div className="flex items-start pt-2">
                <AdPositionVisualizer position={form.position} />
              </div>
            </div>
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="ad-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && ad && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>광고규격 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{ad.name}&quot; 광고규격을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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