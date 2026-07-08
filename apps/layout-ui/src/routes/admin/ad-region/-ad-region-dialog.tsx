import * as React from 'react';
import { z } from 'zod';
import type { AdRegionResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchAdminApi, ApiError, getErrorMessage } from '@/lib/admin-api';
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

const adRegionFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  code: z.string().min(1, '코드를 입력하세요').max(2, '코드는 2자 이하여야 합니다'),
  name: z.string().min(1, '광고지역명을 입력하세요').max(128, '광고지역명은 128자 이하여야 합니다'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type AdRegionForm = z.infer<typeof adRegionFormSchema>;

interface AdRegionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  adRegion?: AdRegionResponse | undefined;
  mediaUid?: string | undefined;
}

export function AdRegionDialog({
  open,
  onOpenChange,
  onSaved,
  adRegion,
  mediaUid: defaultMediaUid,
}: AdRegionDialogProps): React.ReactElement {
  const isEdit = adRegion !== undefined;

  const [form, setForm] = React.useState<AdRegionForm>({
    mediaUid: '',
    code: '',
    name: '',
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
    if (adRegion) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchAdminApi<AdRegionResponse>(`/ad-region/${adRegion.uid}`);
          if (fresh) {
            setForm({
              mediaUid: fresh.mediaUid,
              code: fresh.code,
              name: fresh.name,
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
        code: '',
        name: '',
        sort: 0,
        isUse: true,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, adRegion, defaultMediaUid]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = adRegionFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        if (isEdit && adRegion) {
          const { mediaUid: _mediaUid, code: _code, ...updateData } = result.data;
          await fetchAdminApi<AdRegionResponse>(`/ad-region/${adRegion.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(updateData),
          });
        } else {
          await fetchAdminApi<AdRegionResponse>('/ad-region', {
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
    [form, isEdit, adRegion, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!adRegion) return;

    setSubmitting(true);
    try {
      await fetchAdminApi(`/ad-region/${adRegion.uid}`, { method: 'DELETE' });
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
  }, [adRegion, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '광고지역 수정' : '광고지역 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '광고지역 정보를 수정합니다.' : '새로운 광고지역을 생성합니다.'}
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
            <form id="ad-region-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {isEdit && adRegion && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={adRegion.uid} disabled />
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
                <Label htmlFor="code">코드 <span className="text-destructive">*</span></Label>
                <Input
                  id="code"
                  value={form.code}
                  onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value }))}
                  placeholder="코드 (최대 2자)"
                  disabled={isEdit}
                  maxLength={2}
                />
                <p className="text-xs text-muted-foreground">최대 2자리 코드</p>
                {fieldErrors.code && (
                  <p className="text-sm text-destructive">{fieldErrors.code.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="name">광고지역명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="광고지역명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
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
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="ad-region-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && adRegion && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>광고지역 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{adRegion.name}&quot; 광고지역을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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