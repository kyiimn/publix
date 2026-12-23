import * as React from 'react';
import { z } from 'zod';
import {
  COMPANY_ROLE,
  companyRoleSchema,
  type CompanyRole,
  type DeptResponse,
  type UserResponse,
} from '@publix/dtp-dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  toast,
} from '@publix/ui';
import { formatCompanyRole } from '../../lib/format-company-role';

const EMPTY_EMAIL = '';
const EMPTY_DEPT = '';

const userFormBase = {
  loginId: z.string().trim().min(1, '로그인 ID를 입력하세요').max(128, '로그인 ID는 128자 이하여야 합니다'),
  name: z.string().trim().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  email: z.union([z.literal(EMPTY_EMAIL), z.string().email('유효한 이메일을 입력하세요')]),
  companyRole: companyRoleSchema,
  deptUid: z.union([z.literal(EMPTY_DEPT), z.string().uuid('부서를 선택하세요')]),
  isUse: z.boolean(),
};

const userCreateSchema = z
  .object({
    ...userFormBase,
    password: z
      .string()
      .min(8, '비밀번호는 8자 이상이어야 합니다')
      .max(128, '비밀번호는 128자 이하여야 합니다'),
    passwordConfirm: z.string().min(1, '비밀번호 확인을 입력하세요'),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: '비밀번호가 일치하지 않습니다',
    path: ['passwordConfirm'],
  });

const userEditSchema = z
  .object({
    ...userFormBase,
    password: z
      .string()
      .refine(
        (value) => value === '' || (value.length >= 8 && value.length <= 128),
        '비밀번호는 8자 이상이어야 합니다',
      ),
    passwordConfirm: z.string(),
  })
  .refine((data) => data.password === '' || data.password === data.passwordConfirm, {
    message: '비밀번호가 일치하지 않습니다',
    path: ['passwordConfirm'],
  });

export type UserFormData = z.infer<typeof userCreateSchema>;

/**
 * Builds an empty user form with the given default role.
 *
 * @param defaultRole - Role assigned to a newly created account.
 * @returns The empty form value.
 */
const createEmptyForm = (defaultRole: CompanyRole): UserFormData => ({
  loginId: '',
  password: '',
  passwordConfirm: '',
  name: '',
  email: EMPTY_EMAIL,
  companyRole: defaultRole,
  deptUid: EMPTY_DEPT,
  isUse: true,
});

type UserDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  user?: UserResponse | undefined;
  /** Whether the current operator may assign the `ADMIN` role. Defaults to `true`. */
  canManageAdmin?: boolean;
  /** Role for a newly created account: `MEMBER` (layout) or `ADMIN` (system). */
  defaultRole: CompanyRole;
  /** User-facing create-mode description (differs between the two apps). */
  createDescription: string;
  /** Company context that gates department loading (system console only). */
  companyUid?: string;
  /** Company name shown as a read-only field (system console only). */
  companyName?: string;
  /** `id`/`htmlFor` of the name input. Layout uses `name`, system uses `user-name`. */
  nameFieldId?: string;
  /** Whether the email field precedes the department field in the right column (system). */
  emailBeforeDept?: boolean;
  /** Whether a separator is rendered before the is-use checkbox (layout). */
  showIsUseSeparator?: boolean;
  onLoadData: (uid: string) => Promise<UserResponse>;
  onLoadDeptList: () => Promise<DeptResponse[]>;
  onSubmit: (data: UserFormData, isEdit: boolean, userUid?: string) => Promise<void>;
  onDelete: (userUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for a company user.
 *
 * `loginId` is immutable after creation; the password field is optional on edit
 * (blank means unchanged). The two consumers differ in default role, create-mode copy,
 * company display fields, role management, name field id, field order, and a separator —
 * all parameterized here so each app keeps its behavior.
 *
 * @param props - Dialog state, company context, target user, and submit/delete handlers.
 * @returns The dialog element (and a delete confirmation dialog in edit mode).
 * @throws This component does not throw; submit errors are rendered inline.
 *
 * @example
 * ```tsx
 * <UserDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   defaultRole="MEMBER" createDescription="업체 사용자를 생성합니다. 로그인 ID는 생성 후 변경할 수 없습니다."
 *   onLoadData={loadUser} onLoadDeptList={loadDepts} onSubmit={saveUser} onDelete={deleteUser} />
 * ```
 */
export function UserDialog({
  open,
  onOpenChange,
  onSaved,
  user,
  canManageAdmin = true,
  defaultRole,
  createDescription,
  companyUid,
  companyName,
  nameFieldId = 'name',
  emailBeforeDept = false,
  showIsUseSeparator = false,
  onLoadData,
  onLoadDeptList,
  onSubmit,
  onDelete,
}: UserDialogProps): React.ReactElement {
  const isEdit = user !== undefined;
  const selectableRoles = canManageAdmin
    ? COMPANY_ROLE
    : COMPANY_ROLE.filter((role) => role !== 'ADMIN');

  const [depts, setDepts] = React.useState<DeptResponse[]>([]);
  const [form, setForm] = React.useState<UserFormData>(() => createEmptyForm(defaultRole));
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (companyUid === '') return;
    let cancelled = false;
    void (async () => {
      try {
        const items = await onLoadDeptList();
        if (!cancelled) {
          setDepts(items);
        }
      } catch {
        // Dept list fetch failure is non-critical for user editing.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, companyUid, onLoadDeptList]);

  React.useEffect(() => {
    if (!open) return;
    if (user) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(user.uid);
          setForm({
            loginId: fresh.loginId,
            password: '',
            passwordConfirm: '',
            name: fresh.name,
            email: fresh.email ?? EMPTY_EMAIL,
            companyRole: fresh.companyRole,
            deptUid: fresh.deptUid ?? EMPTY_DEPT,
            isUse: fresh.isUse,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          toast.add({ type: 'error', description: message });
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(createEmptyForm(defaultRole));
    }
    setFieldErrors({});
    setSubmitting(false);
  }, [open, user, onLoadData, defaultRole]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      setFieldErrors({});
      const result = isEdit ? userEditSchema.safeParse(form) : userCreateSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, user?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        toast.add({ type: 'error', description: message });
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, user, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!user) return;
    setSubmitting(true);
    try {
      await onDelete(user.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
      toast.add({ type: 'error', description: message });
    } finally {
      setSubmitting(false);
    }
  }, [user, onDelete, onOpenChange, onSaved]);

  const selectedDeptName =
    depts.find((dept) => dept.uid === form.deptUid)?.name ?? '부서 없음 (선택안함)';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen, eventDetails) => {
          if (nextOpen || eventDetails.reason === 'close-press') {
            onOpenChange(nextOpen);
          }
        }}
        disablePointerDismissal
      >
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '사용자 수정' : '사용자 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '사용자 정보와 역할을 수정합니다.' : createDescription}
            </DialogDescription>
          </DialogHeader>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              불러오는 중...
            </div>
          ) : (
            <form id="user-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {companyName !== undefined && (
                <>
                  <div className="grid gap-2">
                    <Label htmlFor="companyName">업체명</Label>
                    <Input id="companyName" value={companyName} disabled />
                  </div>
                  <Separator />
                </>
              )}
              <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                <div className="flex flex-col gap-4">
                  {isEdit && user && (
                    <div className="grid gap-2">
                      <Label htmlFor="uid">고유 ID</Label>
                      <Input id="uid" value={user.uid} disabled />
                    </div>
                  )}
                  <div className="grid gap-2">
                    <Label htmlFor="loginId">
                      로그인 ID <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="loginId"
                      value={form.loginId}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, loginId: event.target.value }))
                      }
                      placeholder="로그인 ID를 입력하세요"
                      disabled={isEdit}
                    />
                    {fieldErrors.loginId && (
                      <p className="text-xs text-destructive">{fieldErrors.loginId.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="password">
                      비밀번호 {isEdit ? '' : <span className="text-destructive">*</span>}
                    </Label>
                    <Input
                      id="password"
                      type="password"
                      value={form.password}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, password: event.target.value }))
                      }
                      placeholder={isEdit ? '변경 시에만 입력' : '비밀번호를 입력하세요'}
                    />
                    {fieldErrors.password && (
                      <p className="text-xs text-destructive">{fieldErrors.password.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="passwordConfirm">
                      비밀번호 확인 {isEdit ? '' : <span className="text-destructive">*</span>}
                    </Label>
                    <Input
                      id="passwordConfirm"
                      type="password"
                      value={form.passwordConfirm}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, passwordConfirm: event.target.value }))
                      }
                      placeholder={isEdit ? '변경 시에만 입력' : '비밀번호를 다시 입력하세요'}
                    />
                    {fieldErrors.passwordConfirm && (
                      <p className="text-xs text-destructive">
                        {fieldErrors.passwordConfirm.join(', ')}
                      </p>
                    )}
                  </div>
                  {showIsUseSeparator && <Separator />}
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="isUse"
                      checked={form.isUse}
                      disabled={!isEdit}
                      onCheckedChange={(checked) =>
                        setForm((prev) => ({ ...prev, isUse: checked === true }))
                      }
                    />
                    <Label htmlFor="isUse">사용 여부</Label>
                  </div>
                </div>
                <div className="flex flex-col gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor={nameFieldId}>
                      이름 <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id={nameFieldId}
                      value={form.name}
                      onChange={(event) =>
                        setForm((prev) => ({ ...prev, name: event.target.value }))
                      }
                      placeholder="이름을 입력하세요"
                    />
                    {fieldErrors.name && (
                      <p className="text-xs text-destructive">{fieldErrors.name.join(', ')}</p>
                    )}
                  </div>
                  {emailBeforeDept ? (
                    <div className="grid gap-2">
                      <Label htmlFor="email">이메일</Label>
                      <Input
                        id="email"
                        type="email"
                        value={form.email}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, email: event.target.value }))
                        }
                        placeholder="이메일을 입력하세요"
                      />
                      {fieldErrors.email && (
                        <p className="text-xs text-destructive">{fieldErrors.email.join(', ')}</p>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      <Label htmlFor="deptUid">부서</Label>
                      <Select
                        value={form.deptUid}
                        onValueChange={(value) =>
                          setForm((prev) => ({ ...prev, deptUid: value ?? EMPTY_DEPT }))
                        }
                      >
                        <SelectTrigger id="deptUid" className="w-full">
                          <SelectValue placeholder="부서를 선택하세요">{selectedDeptName}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={EMPTY_DEPT}>부서 없음 (선택안함)</SelectItem>
                          {depts.map((dept) => (
                            <SelectItem key={dept.uid} value={dept.uid}>
                              {dept.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {fieldErrors.deptUid && (
                        <p className="text-xs text-destructive">
                          {fieldErrors.deptUid.join(', ')}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="grid gap-2">
                    <Label htmlFor="companyRole">역할</Label>
                    <Select
                      value={form.companyRole}
                      onValueChange={(value) => {
                        const parsed = companyRoleSchema.safeParse(value);
                        if (parsed.success) {
                          setForm((prev) => ({ ...prev, companyRole: parsed.data }));
                        }
                      }}
                    >
                      <SelectTrigger id="companyRole" className="w-full">
                        <SelectValue placeholder="역할을 선택하세요">
                          {formatCompanyRole(form.companyRole)}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {selectableRoles.map((role) => (
                          <SelectItem key={role} value={role}>
                            {formatCompanyRole(role)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {fieldErrors.companyRole && (
                      <p className="text-xs text-destructive">
                        {fieldErrors.companyRole.join(', ')}
                      </p>
                    )}
                  </div>
                  {emailBeforeDept ? (
                    <div className="grid gap-2">
                      <Label htmlFor="deptUid">부서</Label>
                      <Select
                        value={form.deptUid}
                        onValueChange={(value) =>
                          setForm((prev) => ({ ...prev, deptUid: value ?? EMPTY_DEPT }))
                        }
                      >
                        <SelectTrigger id="deptUid" className="w-full">
                          <SelectValue placeholder="부서를 선택하세요">{selectedDeptName}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={EMPTY_DEPT}>부서 없음 (선택안함)</SelectItem>
                          {depts.map((dept) => (
                            <SelectItem key={dept.uid} value={dept.uid}>
                              {dept.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {fieldErrors.deptUid && (
                        <p className="text-xs text-destructive">
                          {fieldErrors.deptUid.join(', ')}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      <Label htmlFor="email">이메일</Label>
                      <Input
                        id="email"
                        type="email"
                        value={form.email}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, email: event.target.value }))
                        }
                        placeholder="이메일을 입력하세요"
                      />
                      {fieldErrors.email && (
                        <p className="text-xs text-destructive">{fieldErrors.email.join(', ')}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setDeleteAlertOpen(true)}
                disabled={submitting}
                className="mr-auto"
              >
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="user-form" disabled={submitting || loading}>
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
              <AlertDialogAction
                variant="destructive"
                onClick={() => void handleDelete()}
                disabled={submitting}
              >
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
