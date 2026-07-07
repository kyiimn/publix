import * as React from 'react';
import { z } from 'zod';
import type { DeptResponse } from '@paper-gen/dto';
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

const deptFormSchema = z.object({
  deptId: z.number().int().positive('1 이상의 정수를 입력하세요'),
  name: z.string().min(1, '부서명을 입력하세요').max(128, '부서명은 128자 이하여야 합니다'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type DeptForm = z.infer<typeof deptFormSchema>;

interface DeptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  companyUid: string;
  companyName: string;
  dept?: DeptResponse | undefined;
}

export function DeptDialog({
  open,
  onOpenChange,
  onSaved,
  companyUid,
  companyName,
  dept,
}: DeptDialogProps): React.ReactElement {
  const isEdit = dept !== undefined;

  const [form, setForm] = React.useState<DeptForm>({
    deptId: 1,
    name: '',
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
    if (dept) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchApi<DeptResponse>(`/company/${companyUid}/dept/${dept.uid}`);
          if (fresh) {
            setForm({
              deptId: fresh.deptId,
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
      setForm({ deptId: 1, name: '', sort: 0, isUse: true });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, dept, companyUid]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = deptFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        if (isEdit && dept) {
          await fetchApi<DeptResponse>(`/company/${companyUid}/dept/${dept.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(result.data),
          });
        } else {
          await fetchApi<DeptResponse>(`/company/${companyUid}/dept`, {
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
    [form, isEdit, dept, companyUid, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!dept) return;

    setSubmitting(true);
    try {
      await fetchApi(`/company/${companyUid}/dept/${dept.uid}`, { method: 'DELETE' });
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
  }, [dept, companyUid, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '부서 수정' : '부서 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '부서 정보를 수정합니다.' : '새로운 부서를 생성합니다.'}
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
            <form id="dept-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="companyName">업체명</Label>
                <Input id="companyName" value={companyName} disabled />
              </div>

              <div className="border-t" />

              {isEdit && dept && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={dept.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="deptId">부서 ID <span className="text-destructive">*</span></Label>
                <Input
                  id="deptId"
                  type="number"
                  value={form.deptId}
                  onChange={(e) => setForm((prev) => ({ ...prev, deptId: Number(e.target.value) }))}
                  placeholder="1"
                  disabled={isEdit}
                />
                <p className="text-xs text-muted-foreground">1 이상의 정수를 입력하세요</p>
                {fieldErrors.deptId && (
                  <p className="text-sm text-destructive">{fieldErrors.deptId.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="name">부서명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="부서명을 입력하세요"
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
            <Button type="submit" form="dept-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && dept && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>부서 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{dept.name}&quot; 부서를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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