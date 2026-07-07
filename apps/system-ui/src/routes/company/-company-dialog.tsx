import * as React from 'react';
import { z } from 'zod';
import type { CompanyResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, getErrorMessage } from '@/lib/api';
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

const companyFormSchema = z.object({
  name: z.string().min(1, '업체명을 입력하세요').max(128, '업체명은 128자 이하여야 합니다'),
  mediaLimit: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  userLimit: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  pageLimit: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type CompanyForm = z.infer<typeof companyFormSchema>;

interface CompanyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  company?: CompanyResponse | undefined;
}

export function CompanyDialog({
  open,
  onOpenChange,
  onSaved,
  company,
}: CompanyDialogProps): React.ReactElement {
  const isEdit = company !== undefined;

  const [form, setForm] = React.useState<CompanyForm>({
    name: '',
    mediaLimit: 0,
    userLimit: 0,
    pageLimit: 0,
    isUse: true,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (company) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchApi<CompanyResponse>(`/company/${company.uid}`);
          if (fresh) {
            setForm({
              name: fresh.name,
              userLimit: fresh.userLimit,
              mediaLimit: fresh.mediaLimit,
              pageLimit: fresh.pageLimit,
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
      setForm({ name: '', mediaLimit: 0, userLimit: 0, pageLimit: 0, isUse: true });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, company]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = companyFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        if (isEdit && company) {
          await fetchApi<CompanyResponse>(`/company/${company.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(result.data),
          });
        } else {
          await fetchApi<CompanyResponse>('/company', {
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
    [form, isEdit, company, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!company) return;

    setSubmitting(true);
    try {
      await fetchApi(`/company/${company.uid}`, { method: 'DELETE' });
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
  }, [company, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        // Allow close only from explicit close button (close-press), not from backdrop/escape
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '업체 수정' : '업체 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '업체 정보를 수정합니다.' : '새로운 업체를 생성합니다.'}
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
            <form id="company-form" onSubmit={handleSubmit} className="grid gap-4 py-2">
              {isEdit && company && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={company.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="name">업체명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="업체명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>

              <div className="border-t pt-4" />

              <div className="grid gap-2">
                <Label htmlFor="mediaLimit">매체 제한</Label>
                <Input
                  id="mediaLimit"
                  type="number"
                  value={form.mediaLimit}
                  onChange={(e) => setForm((prev) => ({ ...prev, mediaLimit: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.mediaLimit && (
                  <p className="text-sm text-destructive">{fieldErrors.mediaLimit.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="userLimit">사용자 제한</Label>
                <Input
                  id="userLimit"
                  type="number"
                  value={form.userLimit}
                  onChange={(e) => setForm((prev) => ({ ...prev, userLimit: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.userLimit && (
                  <p className="text-sm text-destructive">{fieldErrors.userLimit.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="pageLimit">부서 제한</Label>
                <Input
                  id="pageLimit"
                  type="number"
                  value={form.pageLimit}
                  onChange={(e) => setForm((prev) => ({ ...prev, pageLimit: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.pageLimit && (
                  <p className="text-sm text-destructive">{fieldErrors.pageLimit.join(', ')}</p>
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
            <Button type="submit" form="company-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && company && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>업체 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                "{company.name}" 업체를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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