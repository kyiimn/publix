import * as React from 'react';
import { z } from 'zod';
import type { FontInfoResponse } from '@paper-gen/dto';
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
import { Textarea } from '@/components/ui/textarea';

const fontInfoFormSchema = z.object({
  name: z.string().min(1, '글꼴명을 입력하세요').max(128, '글꼴명은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional().default(''),
  fileName: z.string().min(1, '파일명을 입력하세요').max(256, '파일명은 256자 이하여야 합니다'),
  fileSize: z.number().int().nonnegative('0 이상의 정수를 입력하세요'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type FontInfoForm = z.infer<typeof fontInfoFormSchema>;

interface FontInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  fontInfo?: FontInfoResponse | undefined;
}

export function FontInfoDialog({
  open,
  onOpenChange,
  onSaved,
  fontInfo,
}: FontInfoDialogProps): React.ReactElement {
  const isEdit = fontInfo !== undefined;

  const [form, setForm] = React.useState<FontInfoForm>({
    name: '',
    description: '',
    fileName: '',
    fileSize: 0,
    sort: 0,
    isUse: true,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (fontInfo) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchAdminApi<FontInfoResponse>(`/font-info/${fontInfo.uid}`);
          if (fresh) {
            setForm({
              name: fresh.name,
              description: fresh.description ?? '',
              fileName: fresh.fileName,
              fileSize: fresh.fileSize,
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
        name: '',
        description: '',
        fileName: '',
        fileSize: 0,
        sort: 0,
        isUse: true,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, fontInfo]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = fontInfoFormSchema.safeParse(form);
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

        if (isEdit && fontInfo) {
          await fetchAdminApi<FontInfoResponse>(`/font-info/${fontInfo.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
        } else {
          await fetchAdminApi<FontInfoResponse>('/font-info', {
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
    [form, isEdit, fontInfo, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!fontInfo) return;

    setSubmitting(true);
    try {
      await fetchAdminApi(`/font-info/${fontInfo.uid}`, { method: 'DELETE' });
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
  }, [fontInfo, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '글꼴 수정' : '글꼴 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '글꼴 정보를 수정합니다.' : '새로운 글꼴을 생성합니다.'}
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
            <form id="font-info-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {isEdit && fontInfo && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={fontInfo.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="name">글꼴명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="글꼴명을 입력하세요"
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
                  placeholder="글꼴 설명 (선택)"
                />
                {fieldErrors.description && (
                  <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fileName">파일명 <span className="text-destructive">*</span></Label>
                <Input
                  id="fileName"
                  value={form.fileName}
                  onChange={(e) => setForm((prev) => ({ ...prev, fileName: e.target.value }))}
                  placeholder="파일명을 입력하세요"
                />
                {fieldErrors.fileName && (
                  <p className="text-sm text-destructive">{fieldErrors.fileName.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fileSize">파일크기</Label>
                <Input
                  id="fileSize"
                  type="number"
                  value={form.fileSize}
                  onChange={(e) => setForm((prev) => ({ ...prev, fileSize: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.fileSize && (
                  <p className="text-sm text-destructive">{fieldErrors.fileSize.join(', ')}</p>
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
            <Button type="submit" form="font-info-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && fontInfo && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>글꼴 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{fontInfo.name}&quot; 글꼴을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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