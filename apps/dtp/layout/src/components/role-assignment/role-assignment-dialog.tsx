import * as React from 'react';
import { z } from 'zod';
import {
  DTP_ROLE,
  PERMISSION_EFFECT,
  dtpRoleSchema,
  permissionEffectSchema,
  type CreateRoleAssignmentRequest,
  type DeptResponse,
  type DtpRole,
  type EditionResponse,
  type PermissionEffect,
  type RoleAssignmentResponse,
  type TitleResponse,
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
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import { formatDtpRole, formatPermissionEffect } from './columns';

type ScopeType = 'company' | 'title' | 'edition';

type RoleAssignmentForm = {
  subjectType: 'user' | 'dept';
  userUid: string;
  deptUid: string;
  scopeType: ScopeType;
  titleUid: string;
  editionUid: string;
  role: DtpRole;
  effect: PermissionEffect;
};

const defaultForm = (): RoleAssignmentForm => ({
  subjectType: 'user',
  userUid: '',
  deptUid: '',
  scopeType: 'title',
  titleUid: '',
  editionUid: '',
  role: 'VIEWER',
  effect: 'ALLOW',
});

const roleAssignmentFormSchema = z
  .object({
    subjectType: z.enum(['user', 'dept']),
    userUid: z.string(),
    deptUid: z.string(),
    scopeType: z.enum(['company', 'title', 'edition']),
    titleUid: z.string(),
    editionUid: z.string(),
    role: dtpRoleSchema,
    effect: permissionEffectSchema,
  })
  .superRefine((data, ctx) => {
    const subjectUid = data.subjectType === 'user' ? data.userUid : data.deptUid;
    if (subjectUid.trim() === '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['subjectUid'],
        message: data.subjectType === 'user' ? '사용자를 선택하세요' : '부서를 선택하세요',
      });
    }
    if (data.scopeType === 'company') return;
    const scopeUid = data.scopeType === 'title' ? data.titleUid : data.editionUid;
    if (scopeUid.trim() === '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scopeUid'],
        message: data.scopeType === 'title' ? '출판물을 선택하세요' : '발행 단위를 선택하세요',
      });
    }
  });

/**
 * Builds the API payload for a role assignment form value.
 *
 * Exactly one of `userUid`/`deptUid` is non-null, and at most one of
 * `titleUid`/`editionUid` is non-null (both null means company scope).
 *
 * @param form - Validated role assignment form value.
 * @returns Role assignment create/update request payload.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildRoleAssignmentPayload({ ...form, subjectType: 'user', userUid: 'u1', titleUid: 't1' });
 * // → { userUid: 'u1', deptUid: null, titleUid: 't1', editionUid: null, role: 'VIEWER', effect: 'ALLOW' }
 * ```
 */
export const buildRoleAssignmentPayload = (
  form: RoleAssignmentForm,
): CreateRoleAssignmentRequest => ({
  userUid: form.subjectType === 'user' ? form.userUid : null,
  deptUid: form.subjectType === 'dept' ? form.deptUid : null,
  titleUid: form.scopeType === 'title' ? form.titleUid : null,
  editionUid: form.scopeType === 'edition' ? form.editionUid : null,
  role: form.role,
  effect: form.effect,
});

type RoleAssignmentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  assignment?: RoleAssignmentResponse | undefined;
  users: UserResponse[];
  depts: DeptResponse[];
  titles: TitleResponse[];
  editions: EditionResponse[];
  onSubmit: (
    payload: CreateRoleAssignmentRequest,
    isEdit: boolean,
    uid?: string,
  ) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for a role assignment (subject XOR + optional company/title/edition scope).
 *
 * @param props - Dialog state, lookup lists, target assignment, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <RoleAssignmentDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   users={users} depts={depts} titles={titles} editions={editions}
 *   onSubmit={saveAssignment} onDelete={deleteAssignment} />
 * ```
 */
export function RoleAssignmentDialog({
  open,
  onOpenChange,
  onSaved,
  assignment,
  users,
  depts,
  titles,
  editions,
  onSubmit,
  onDelete,
}: RoleAssignmentDialogProps): React.ReactElement {
  const isEdit = assignment !== undefined;
  const [form, setForm] = React.useState<RoleAssignmentForm>(defaultForm);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (assignment) {
      setForm({
        subjectType: assignment.deptUid !== null ? 'dept' : 'user',
        userUid: assignment.userUid ?? '',
        deptUid: assignment.deptUid ?? '',
        scopeType:
          assignment.editionUid !== null
            ? 'edition'
            : assignment.titleUid !== null
              ? 'title'
              : 'company',
        titleUid: assignment.titleUid ?? '',
        editionUid: assignment.editionUid ?? '',
        role: assignment.role,
        effect: assignment.effect,
      });
    } else {
      setForm(defaultForm());
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, assignment]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const parsed = roleAssignmentFormSchema.safeParse(form);
      if (!parsed.success) {
        setFieldErrors(parsed.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(buildRoleAssignmentPayload(parsed.data), isEdit, assignment?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, assignment, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!assignment) return;
    setSubmitting(true);
    try {
      await onDelete(assignment.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [assignment, onDelete, onOpenChange, onSaved]);

  const selectedSubjectName =
    form.subjectType === 'user'
      ? users.find((user) => user.uid === form.userUid)?.name ?? '사용자를 선택하세요'
      : depts.find((dept) => dept.uid === form.deptUid)?.name ?? '부서를 선택하세요';
  const selectedScopeName =
    form.scopeType === 'company'
      ? '회사 전체'
      : form.scopeType === 'title'
        ? titles.find((title) => title.uid === form.titleUid)?.name ?? '출판물을 선택하세요'
        : editions.find((edition) => edition.uid === form.editionUid)?.name ??
          '발행 단위를 선택하세요';

  const subjectErrors = fieldErrors.subjectUid ?? [];
  const scopeErrors = fieldErrors.scopeUid ?? [];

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
            <DialogTitle>{isEdit ? '역할 부여 수정' : '역할 부여 추가'}</DialogTitle>
            <DialogDescription>
              사용자 또는 부서에 회사 전체·출판물·발행 단위 범위의 콘텐츠 역할을 부여합니다.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          <form id="role-assignment-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="subjectType">주체 유형</Label>
              <Select
                value={form.subjectType}
                onValueChange={(value) => {
                  if (value === 'user' || value === 'dept') {
                    setForm((prev) => ({ ...prev, subjectType: value }));
                  }
                }}
              >
                <SelectTrigger id="subjectType" className="w-full">
                  <SelectValue placeholder="주체 유형">
                    {form.subjectType === 'user' ? '사용자' : '부서'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="user">사용자</SelectItem>
                  <SelectItem value="dept">부서</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="subjectUid">주체</Label>
              {form.subjectType === 'user' ? (
                <Select
                  value={form.userUid === '' ? null : form.userUid}
                  onValueChange={(value) => {
                    if (value !== null) setForm((prev) => ({ ...prev, userUid: value }));
                  }}
                >
                  <SelectTrigger id="subjectUid" className="w-full">
                    <SelectValue placeholder="사용자를 선택하세요">{selectedSubjectName}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {users.map((user) => (
                      <SelectItem key={user.uid} value={user.uid}>
                        {user.name} ({user.loginId})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select
                  value={form.deptUid === '' ? null : form.deptUid}
                  onValueChange={(value) => {
                    if (value !== null) setForm((prev) => ({ ...prev, deptUid: value }));
                  }}
                >
                  <SelectTrigger id="subjectUid" className="w-full">
                    <SelectValue placeholder="부서를 선택하세요">{selectedSubjectName}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {depts.map((dept) => (
                      <SelectItem key={dept.uid} value={dept.uid}>
                        {dept.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {subjectErrors.length > 0 && (
                <p className="text-sm text-destructive">{subjectErrors.join(', ')}</p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="scopeType">범위 유형</Label>
              <Select
                value={form.scopeType}
                onValueChange={(value) => {
                  if (value === 'company' || value === 'title' || value === 'edition') {
                    setForm((prev) => ({ ...prev, scopeType: value }));
                  }
                }}
              >
                <SelectTrigger id="scopeType" className="w-full">
                  <SelectValue placeholder="범위 유형">
                    {form.scopeType === 'company'
                      ? '회사 전체'
                      : form.scopeType === 'title'
                        ? '출판물'
                        : '발행 단위'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="company">회사 전체</SelectItem>
                  <SelectItem value="title">출판물</SelectItem>
                  <SelectItem value="edition">발행 단위</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {form.scopeType !== 'company' && (
              <div className="grid gap-2">
                <Label htmlFor="scopeUid">범위</Label>
                {form.scopeType === 'title' ? (
                  <Select
                    value={form.titleUid === '' ? null : form.titleUid}
                    onValueChange={(value) => {
                      if (value !== null) setForm((prev) => ({ ...prev, titleUid: value }));
                    }}
                  >
                    <SelectTrigger id="scopeUid" className="w-full">
                      <SelectValue placeholder="출판물을 선택하세요">{selectedScopeName}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {titles.map((title) => (
                        <SelectItem key={title.uid} value={title.uid}>
                          {title.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Select
                    value={form.editionUid === '' ? null : form.editionUid}
                    onValueChange={(value) => {
                      if (value !== null) setForm((prev) => ({ ...prev, editionUid: value }));
                    }}
                  >
                    <SelectTrigger id="scopeUid" className="w-full">
                      <SelectValue placeholder="발행 단위를 선택하세요">{selectedScopeName}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {editions.map((edition) => (
                        <SelectItem key={edition.uid} value={edition.uid}>
                          {edition.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {scopeErrors.length > 0 && (
                  <p className="text-sm text-destructive">{scopeErrors.join(', ')}</p>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="role">역할</Label>
                <Select
                  value={form.role}
                  onValueChange={(value) => {
                    const parsed = dtpRoleSchema.safeParse(value);
                    if (parsed.success) setForm((prev) => ({ ...prev, role: parsed.data }));
                  }}
                >
                  <SelectTrigger id="role" className="w-full">
                    <SelectValue placeholder="역할">{formatDtpRole(form.role)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {DTP_ROLE.map((role) => (
                      <SelectItem key={role} value={role}>
                        {formatDtpRole(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="effect">효과</Label>
                <Select
                  value={form.effect}
                  onValueChange={(value) => {
                    const parsed = permissionEffectSchema.safeParse(value);
                    if (parsed.success) setForm((prev) => ({ ...prev, effect: parsed.data }));
                  }}
                >
                  <SelectTrigger id="effect" className="w-full">
                    <SelectValue placeholder="효과">
                      {formatPermissionEffect(form.effect)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {PERMISSION_EFFECT.map((effect) => (
                      <SelectItem key={effect} value={effect}>
                        {formatPermissionEffect(effect)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </form>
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
            <Button type="submit" form="role-assignment-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && assignment && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>역할 부여 삭제</AlertDialogTitle>
              <AlertDialogDescription>이 역할 부여를 삭제하시겠습니까?</AlertDialogDescription>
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
