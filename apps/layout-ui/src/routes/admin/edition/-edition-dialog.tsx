import * as React from 'react';
import { z } from 'zod';
import type { EditionResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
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

const editionFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  id: z.number().int().positive('1 이상의 정수를 입력하세요'),
  name: z.string().min(1, '판명을 입력하세요').max(128, '판명은 128자 이하여야 합니다'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type EditionForm = z.infer<typeof editionFormSchema>;

interface EditionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  edition?: EditionResponse | undefined;
  mediaUid?: string | undefined;
}

export function EditionDialog({
  open,
  onOpenChange,
  onSaved,
  edition,
  mediaUid: defaultMediaUid,
}: EditionDialogProps): React.ReactElement {
  const isEdit = edition !== undefined;

  const [form, setForm] = React.useState<EditionForm>({
    mediaUid: '',
    id: 1,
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
    // Fetch media list for the select dropdown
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
    if (edition) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchAdminApi<EditionResponse>(`/edition/${edition.uid}`);
          if (fresh) {
            setForm({
              mediaUid: fresh.mediaUid,
              id: fresh.id,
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
        id: 1,
        name: '',
        sort: 0,
        isUse: true,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, edition, defaultMediaUid]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = editionFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        if (isEdit && edition) {
          const { mediaUid: _mediaUid, id: _id, ...updateData } = result.data;
          await fetchAdminApi<EditionResponse>(`/edition/${edition.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(updateData),
          });
        } else {
          await fetchAdminApi<EditionResponse>('/edition', {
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
    [form, isEdit, edition, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!edition) return;

    setSubmitting(true);
    try {
      await fetchAdminApi(`/edition/${edition.uid}`, { method: 'DELETE' });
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
  }, [edition, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '판 수정' : '판 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '판 정보를 수정합니다.' : '새로운 판을 생성합니다.'}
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
            <form id="edition-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {isEdit && edition && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={edition.uid} disabled />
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
                <Label htmlFor="id">판 ID <span className="text-destructive">*</span></Label>
                <Input
                  id="id"
                  type="number"
                  value={form.id}
                  onChange={(e) => setForm((prev) => ({ ...prev, id: Number(e.target.value) }))}
                  placeholder="1"
                  disabled={isEdit}
                />
                <p className="text-xs text-muted-foreground">1 이상의 정수를 입력하세요</p>
                {fieldErrors.id && (
                  <p className="text-sm text-destructive">{fieldErrors.id.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="name">판명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="판명을 입력하세요"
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
            <Button type="submit" form="edition-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && edition && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>판 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{edition.name}&quot; 판을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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