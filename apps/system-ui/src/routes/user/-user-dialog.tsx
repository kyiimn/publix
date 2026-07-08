import * as React from 'react';
import { z } from 'zod';
import type { UserResponse, DeptResponse, DeptListResponse, CheckLoginIdResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type LoginIdCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available' }
  | { status: 'duplicate' }
  | { status: 'error'; message: string };

const userFormSchema = z.object({
  deptUid: z.string().uuid('부서를 선택하세요'),
  loginId: z.string().min(1, '로그인 ID를 입력하세요').max(128, '로그인 ID는 128자 이하여야 합니다'),
  password: z.string().min(8, '비밀번호는 8자 이상이어야 합니다').max(128, '비밀번호는 128자 이하여야 합니다'),
  passwordConfirm: z.string().min(8, '비밀번호 확인을 입력하세요').max(128, '비밀번호 확인은 128자 이하여야 합니다'),
  name: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  email: z.string().email('유효한 이메일을 입력하세요').optional().or(z.literal('')),
  isAdmin: z.boolean().default(false),
  isPlanner: z.boolean().default(false),
  isEditor: z.boolean().default(false),
  isUse: z.boolean().default(true),
  mediaUid: z.string().uuid().nullable().optional(),
}).refine((data) => data.password === data.passwordConfirm, {
  message: '비밀번호가 일치하지 않습니다',
  path: ['passwordConfirm'],
});

const userEditFormSchema = z.object({
  deptUid: z.string().uuid('부서를 선택하세요').optional(),
  password: z.string().min(8, '비밀번호는 8자 이상이어야 합니다').max(128, '비밀번호는 128자 이하여야 합니다').optional().or(z.literal('')),
  passwordConfirm: z.string().optional().or(z.literal('')),
  name: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다').optional(),
  email: z.string().email('유효한 이메일을 입력하세요').nullable().optional().or(z.literal('')),
  isAdmin: z.boolean().optional(),
  isPlanner: z.boolean().optional(),
  isEditor: z.boolean().optional(),
  isUse: z.boolean().optional(),
  mediaUid: z.string().uuid().nullable().optional(),
}).refine(
  (data) => {
    if (data.password && data.password !== '') {
      return data.passwordConfirm === data.password;
    }
    return true;
  },
  { message: '비밀번호가 일치하지 않습니다', path: ['passwordConfirm'] },
);

type UserForm = z.infer<typeof userFormSchema>;
type UserEditForm = z.infer<typeof userEditFormSchema>;

interface UserDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  companyUid: string;
  companyName: string;
  user?: UserResponse | undefined;
}

export function UserDialog({
  open,
  onOpenChange,
  onSaved,
  companyUid,
  companyName,
  user,
}: UserDialogProps): React.ReactElement {
  const isEdit = user !== undefined;

  const [depts, setDepts] = React.useState<DeptResponse[]>([]);
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [form, setForm] = React.useState<UserForm | UserEditForm>({
    deptUid: '',
    loginId: '',
    password: '',
    passwordConfirm: '',
    name: '',
    email: '',
    isAdmin: false,
    isPlanner: false,
    isEditor: false,
    isUse: true,
    mediaUid: null,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loginIdCheck, setLoginIdCheck] = React.useState<LoginIdCheckState>({ status: 'idle' });
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!companyUid) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<DeptListResponse>(`/company/${companyUid}/dept?sortBy=sort&sortOrder=asc`);
        if (!cancelled && result) {
          setDepts(result.items);
        }
      } catch {
        // Dept list fetch failure is non-critical
      }
    })();
    void (async () => {
      try {
        const result = await fetchApi<MediaListResponse>(`/company/${companyUid}/media?sortBy=mediaId&sortOrder=asc`);
        if (!cancelled && result) {
          setMedias(result.items);
        }
      } catch {
        /* media list fetch failure is non-critical */
      }
    })();
    return () => { cancelled = true; };
  }, [companyUid]);

  React.useEffect(() => {
    if (!open) return;
    if (user) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchApi<UserResponse>(`/company/${companyUid}/user/${user.uid}`);
          if (fresh) {
            setForm({
              deptUid: fresh.deptUid,
              loginId: fresh.loginId,
              password: '',
              passwordConfirm: '',
              name: fresh.name,
              email: fresh.email ?? '',
              isAdmin: fresh.isAdmin,
              isPlanner: fresh.isPlanner,
              isEditor: fresh.isEditor,
              isUse: fresh.isUse,
              mediaUid: fresh.mediaUid ?? null,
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
        deptUid: '',
        loginId: '',
        password: '',
        passwordConfirm: '',
        name: '',
        email: '',
        isAdmin: false,
        isPlanner: false,
        isEditor: false,
        isUse: true,
        mediaUid: null,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
    setLoginIdCheck({ status: 'idle' });
  }, [open, user, companyUid]);

  const handleCheckLoginId = React.useCallback(async () => {
    const loginId = (form as UserForm).loginId?.trim() ?? '';
    if (!loginId) {
      setFieldErrors((prev) => ({ ...prev, loginId: ['로그인 ID를 입력하세요'] }));
      return;
    }
    setLoginIdCheck({ status: 'checking' });
    try {
      const result = await fetchApi<CheckLoginIdResponse>(
        `/company/${companyUid}/user/check-loginId?loginId=${encodeURIComponent(loginId)}`,
      );
      if (result) {
        setLoginIdCheck(result.available ? { status: 'available' } : { status: 'duplicate' });
      }
    } catch {
      setLoginIdCheck({ status: 'error', message: '중복검사에 실패했습니다.' });
    }
  }, [form, companyUid]);

  const handleLoginIdChange = React.useCallback((value: string) => {
    setForm((prev) => ({ ...prev, loginId: value }));
    setLoginIdCheck({ status: 'idle' });
  }, []);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setFieldErrors({});
      setError(null);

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
          if (result.data.isAdmin !== undefined) payload.isAdmin = result.data.isAdmin;
          if (result.data.isPlanner !== undefined) payload.isPlanner = result.data.isPlanner;
          if (result.data.isEditor !== undefined) payload.isEditor = result.data.isEditor;
          if (result.data.isUse !== undefined) payload.isUse = result.data.isUse;
          if (result.data.mediaUid !== undefined) payload.mediaUid = result.data.mediaUid ?? null;

          await fetchApi<UserResponse>(`/company/${companyUid}/user/${user!.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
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
              deptUid: result.data.deptUid,
              loginId: result.data.loginId,
              password: result.data.password,
              name: result.data.name,
              email: result.data.email || undefined,
              isAdmin: result.data.isAdmin,
              isPlanner: result.data.isPlanner,
              isEditor: result.data.isEditor,
              isUse: result.data.isUse,
              mediaUid: result.data.mediaUid ?? null,
            }),
          });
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
        setError(getErrorMessage(err));
      } else {
        setError(getErrorMessage(err));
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
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '사용자 수정' : '사용자 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '사용자 정보를 수정합니다.' : '새로운 사용자를 생성합니다.'}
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
            <form id="user-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="companyName">업체명</Label>
                <Input id="companyName" value={companyName} disabled />
              </div>
              <div className="border-t" />
              {/* Two-column layout */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                {/* Column 1: Account info */}
                <div className="flex flex-col gap-4">
                  {isEdit && user && (
                    <div className="grid gap-2">
                      <Label htmlFor="uid">UID</Label>
                      <Input id="uid" value={user.uid} disabled />
                    </div>
                  )}
                  {!isEdit && (
                    <div className="grid gap-2">
                      <Label htmlFor="loginId">로그인 ID <span className="text-destructive">*</span></Label>
                      <div className="flex gap-2">
                        <Input
                          id="loginId"
                          value={(form as UserForm).loginId}
                          onChange={(e) => handleLoginIdChange(e.target.value)}
                          placeholder="로그인 ID를 입력하세요"
                          className="flex-1"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleCheckLoginId}
                          disabled={loginIdCheck.status === 'checking' || !(form as UserForm).loginId.trim()}
                          className="shrink-0 self-end"
                        >
                          {loginIdCheck.status === 'checking' ? '확인 중...' : '중복검사'}
                        </Button>
                      </div>
                      {loginIdCheck.status === 'available' && (
                        <p className="text-sm text-green-600">사용 가능한 로그인 ID입니다.</p>
                      )}
                      {loginIdCheck.status === 'duplicate' && (
                        <p className="text-sm text-destructive">이미 사용 중인 로그인 ID입니다.</p>
                      )}
                      {loginIdCheck.status === 'error' && (
                        <p className="text-sm text-destructive">{loginIdCheck.message}</p>
                      )}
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
                  <div className="grid gap-2">
                    <Label htmlFor="passwordConfirm">
                      비밀번호 확인 <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="passwordConfirm"
                      type="password"
                      value={(form as UserForm).passwordConfirm ?? ''}
                      onChange={(e) => setForm((prev) => ({ ...prev, passwordConfirm: e.target.value }))}
                      placeholder={isEdit ? '변경 시에만 입력' : '비밀번호를 다시 입력하세요'}
                    />
                    {fieldErrors.passwordConfirm && (
                      <p className="text-sm text-destructive">{fieldErrors.passwordConfirm.join(', ')}</p>
                    )}
                  </div>
                  <div className="border-t" />
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="isAdmin"
                      checked={(form as UserForm).isAdmin}
                      onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isAdmin: checked === true }))}
                    />
                    <Label htmlFor="isAdmin">관리자</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="isUse"
                      checked={(form as UserForm).isUse}
                      onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isUse: checked === true }))}
                    />
                    <Label htmlFor="isUse">사용 여부</Label>
                  </div>
                </div>

                {/* Column 2: Personal info & Role checkboxes */}
                <div className="flex flex-col gap-4">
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
                  <div className="grid gap-2">
                    <Label htmlFor="mediaUid">매체</Label>
                    <Select
                      value={(form as UserForm).mediaUid ?? ''}
                      onValueChange={(val) => setForm((prev) => ({ ...prev, mediaUid: val || null }))}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="매체를 선택하세요">
                          {medias.find((m) => m.uid === (form as UserForm).mediaUid)?.name ?? '매체를 선택하세요'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">선택안함</SelectItem>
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

                  <div className="border-t" />

                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="isPlanner"
                      checked={(form as UserForm).isPlanner}
                      onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isPlanner: checked === true }))}
                    />
                    <Label htmlFor="isPlanner">계획 권한</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="isEditor"
                      checked={(form as UserForm).isEditor}
                      onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isEditor: checked === true }))}
                    />
                    <Label htmlFor="isEditor">편집 권한</Label>
                  </div>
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