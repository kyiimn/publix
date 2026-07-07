import * as React from 'react';
import { z } from 'zod';
import type { UserResponse, DeptResponse, DeptListResponse } from '@paper-gen/dto';
import { fetchApi, ApiError } from '@/lib/api';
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

const userFormSchema = z.object({
  deptUid: z.string().uuid('부서를 선택하세요'),
  loginId: z.string().min(1, '로그인 ID를 입력하세요').max(128, '로그인 ID는 128자 이하여야 합니다'),
  password: z.string().min(8, '비밀번호는 8자 이상이어야 합니다').max(128, '비밀번호는 128자 이하여야 합니다'),
  name: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  email: z.string().email('유효한 이메일을 입력하세요').optional().or(z.literal('')),
  isUse: z.boolean(),
});

const userEditFormSchema = z.object({
  deptUid: z.string().uuid('부서를 선택하세요').optional(),
  password: z.string().min(8, '비밀번호는 8자 이상이어야 합니다').max(128, '비밀번호는 128자 이하여야 합니다').optional().or(z.literal('')),
  name: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다').optional(),
  email: z.string().email('유효한 이메일을 입력하세요').nullable().optional(),
  isUse: z.boolean().optional(),
});

type UserForm = z.infer<typeof userFormSchema>;
type UserEditForm = z.infer<typeof userEditFormSchema>;

interface UserDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  companyUid: string;
  user?: UserResponse | undefined;
}

export function UserDialog({
  open,
  onOpenChange,
  onSaved,
  companyUid,
  user,
}: UserDialogProps): React.ReactElement {
  const isEdit = user !== undefined;

  const [depts, setDepts] = React.useState<DeptResponse[]>([]);
  const [form, setForm] = React.useState<UserForm | UserEditForm>({
    deptUid: '',
    loginId: '',
    password: '',
    name: '',
    email: '',
    isUse: true,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);

  React.useEffect(() => {
    if (!companyUid) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<DeptListResponse>(`/company/${companyUid}/dept?limit=1000`);
        if (!cancelled && result) {
          setDepts(result.items);
        }
      } catch {
        // Dept list fetch failure is non-critical
      }
    })();
    return () => { cancelled = true; };
  }, [companyUid]);

  React.useEffect(() => {
    if (user) {
      setForm({
        deptUid: user.deptUid,
        loginId: user.loginId,
        password: '',
        name: user.name,
        email: user.email ?? '',
        isUse: user.isUse,
      });
    } else {
      setForm({
        deptUid: '',
        loginId: '',
        password: '',
        name: '',
        email: '',
        isUse: true,
      });
    }
    setFieldErrors({});
    setSubmitting(false);
  }, [user, open]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setFieldErrors({});

      if (isEdit) {
        const result = userEditFormSchema.safeParse(form);
        if (!result.success) {
          setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
          return;
        }
        setSubmitting(true);
        try {
          const payload: Record<string, unknown> = {};
          if (result.data.deptUid !== undefined) payload.deptUid = result.data.deptUid;
          if (result.data.password !== undefined && result.data.password !== '') payload.password = result.data.password;
          if (result.data.name !== undefined) payload.name = result.data.name;
          if (result.data.email !== undefined) payload.email = result.data.email || null;
          if (result.data.isUse !== undefined) payload.isUse = result.data.isUse;

          await fetchApi<UserResponse>(`/company/${companyUid}/user/${user!.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
          onOpenChange(false);
          onSaved();
        } catch (err) {
          if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
            setFieldErrors(err.fieldErrors);
          }
        } finally {
          setSubmitting(false);
        }
      } else {
        const result = userFormSchema.safeParse(form);
        if (!result.success) {
          setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
          return;
        }
        setSubmitting(true);
        try {
          await fetchApi<UserResponse>(`/company/${companyUid}/user`, {
            method: 'POST',
            body: JSON.stringify({
              ...result.data,
              email: result.data.email || undefined,
            }),
          });
          onOpenChange(false);
          onSaved();
        } catch (err) {
          if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
            setFieldErrors(err.fieldErrors);
          }
        } finally {
          setSubmitting(false);
        }
      }
    },
    [form, isEdit, user, companyUid, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!user) return;
    setSubmitting(true);
    try {
      await fetchApi(`/company/${companyUid}/user/${user.uid}`, { method: 'DELETE' });
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      if (err instanceof ApiError) {
        setFieldErrors({ name: [`삭제할 수 없습니다. (HTTP ${err.status})`] });
      } else {
        setFieldErrors({ name: ['삭제할 수 없습니다.'] });
      }
    } finally {
      setSubmitting(false);
    }
  }, [user, companyUid, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '사용자 수정' : '사용자 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '사용자 정보를 수정합니다.' : '새로운 사용자를 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          <form id="user-form" onSubmit={handleSubmit} className="grid gap-4 py-2">
            {isEdit && user && (
              <div className="grid gap-2">
                <Label htmlFor="uid">UID</Label>
                <Input id="uid" value={user.uid} disabled />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="deptUid">부서 <span className="text-destructive">*</span></Label>
              <Select
                value={(form as UserForm).deptUid || undefined}
                onValueChange={(val) => setForm((prev) => ({ ...prev, deptUid: val ?? '' }))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="부서를 선택하세요">
                    {depts.find((d) => d.uid === (form as UserForm).deptUid)?.name ?? '부서를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {depts.map((dept) => (
                    <SelectItem key={dept.uid} value={dept.uid}>
                      {dept.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.deptUid && (
                <p className="text-sm text-destructive">{fieldErrors.deptUid.join(', ')}</p>
              )}
            </div>
            {!isEdit && (
              <div className="grid gap-2">
                <Label htmlFor="loginId">로그인 ID <span className="text-destructive">*</span></Label>
                <Input
                  id="loginId"
                  value={(form as UserForm).loginId}
                  onChange={(e) => setForm((prev) => ({ ...prev, loginId: e.target.value }))}
                  placeholder="로그인 ID를 입력하세요"
                />
                {fieldErrors.loginId && (
                  <p className="text-sm text-destructive">{fieldErrors.loginId.join(', ')}</p>
                )}
              </div>
            )}
            {isEdit && (
              <div className="grid gap-2">
                <Label htmlFor="loginId">로그인 ID</Label>
                <Input id="loginId" value={user!.loginId} disabled />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="password">
                비밀번호 <span className="text-destructive">*</span>
                {isEdit && <span className="text-xs text-muted-foreground font-normal"> (변경 시에만 입력)</span>}
              </Label>
              <Input
                id="password"
                type="password"
                value={(form as UserForm).password}
                onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                placeholder={isEdit ? '변경 시에만 입력' : '비밀번호를 입력하세요'}
              />
              {fieldErrors.password && (
                <p className="text-sm text-destructive">{fieldErrors.password.join(', ')}</p>
              )}
            </div>

            <div className="border-t pt-4" />

            <div className="grid gap-2">
              <Label htmlFor="name">이름 <span className="text-destructive">*</span></Label>
              <Input
                id="name"
                value={(form as UserForm).name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="이름을 입력하세요"
              />
              {fieldErrors.name && (
                <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="email">이메일</Label>
              <Input
                id="email"
                type="email"
                value={(form as UserForm).email ?? ''}
                onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                placeholder="이메일을 입력하세요"
              />
              {fieldErrors.email && (
                <p className="text-sm text-destructive">{fieldErrors.email.join(', ')}</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                id="isUse"
                type="checkbox"
                checked={(form as UserForm).isUse}
                onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
                className="size-4 rounded border border-input"
              />
              <Label htmlFor="isUse">사용 여부</Label>
            </div>
          </form>
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="user-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && user && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>사용자 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{user.name}&quot; 사용자를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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