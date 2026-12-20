import * as React from 'react';
import { z } from 'zod';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Input,
  Label,
} from '@publix/ui';
import { fetchApi, getErrorMessage } from '@publix/core';
import { useAuth } from '@/stores/auth-store';

const changePasswordFormSchema = z
  .object({
    currentPassword: z.string().min(1, '현재 비밀번호를 입력하세요'),
    newPassword: z
      .string()
      .min(8, '비밀번호는 8자 이상이어야 합니다')
      .max(128, '비밀번호는 128자 이하여야 합니다'),
    newPasswordConfirm: z
      .string()
      .min(8, '비밀번호 확인을 입력하세요')
      .max(128, '비밀번호 확인은 128자 이하여야 합니다'),
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: '새 비밀번호가 현재 비밀번호와 같습니다',
    path: ['newPassword'],
  })
  .refine((data) => data.newPassword === data.newPasswordConfirm, {
    message: '비밀번호가 일치하지 않습니다',
    path: ['newPasswordConfirm'],
  });

type ChangePasswordForm = z.infer<typeof changePasswordFormSchema>;

type ChangePasswordDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Self-service password change dialog — posts to the DTP `/auth/change-password`
 * endpoint and, on success (the backend clears session cookies), logs the user
 * out so the UI reflects the cleared session.
 *
 * @param props - Dialog open state and its change handler.
 * @param props.open - Whether the dialog is open.
 * @param props.onOpenChange - Called to open or close the dialog.
 * @returns The password change dialog element.
 * @throws This component does not throw.
 *
 * @example
 * ```tsx
 * <ChangePasswordDialog open={open} onOpenChange={setOpen} />
 * ```
 */
export const ChangePasswordDialog = ({
  open,
  onOpenChange,
}: ChangePasswordDialogProps): React.ReactElement => {
  const { logout } = useAuth();
  const [form, setForm] = React.useState<ChangePasswordForm>({
    currentPassword: '',
    newPassword: '',
    newPasswordConfirm: '',
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setForm({ currentPassword: '', newPassword: '', newPasswordConfirm: '' });
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent): Promise<void> => {
      e.preventDefault();
      setFieldErrors({});
      setError(null);

      const result = changePasswordFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }

      setSubmitting(true);
      try {
        await fetchApi<unknown>('/auth/change-password', {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: result.data.currentPassword,
            newPassword: result.data.newPassword,
          }),
        });
        onOpenChange(false);
        await logout();
      } catch (err) {
        setError(getErrorMessage(err, '비밀번호 변경에 실패했습니다. 다시 시도해주세요.'));
      } finally {
        setSubmitting(false);
      }
    },
    [form, onOpenChange, logout],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>비밀번호 변경</DialogTitle>
          <DialogDescription>
            현재 비밀번호와 새 비밀번호를 입력하세요.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        <form id="change-password-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="currentPassword">
              현재 비밀번호 <span className="text-destructive">*</span>
            </Label>
            <Input
              id="currentPassword"
              type="password"
              value={form.currentPassword}
              onChange={(e) => setForm((prev) => ({ ...prev, currentPassword: e.target.value }))}
              placeholder="현재 비밀번호를 입력하세요"
              autoComplete="current-password"
            />
            {fieldErrors.currentPassword && (
              <p className="text-sm text-destructive">{fieldErrors.currentPassword.join(', ')}</p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="newPassword">
              새 비밀번호 <span className="text-destructive">*</span>
            </Label>
            <Input
              id="newPassword"
              type="password"
              value={form.newPassword}
              onChange={(e) => setForm((prev) => ({ ...prev, newPassword: e.target.value }))}
              placeholder="8자 이상 입력하세요"
              autoComplete="new-password"
            />
            {fieldErrors.newPassword && (
              <p className="text-sm text-destructive">{fieldErrors.newPassword.join(', ')}</p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="newPasswordConfirm">
              새 비밀번호 확인 <span className="text-destructive">*</span>
            </Label>
            <Input
              id="newPasswordConfirm"
              type="password"
              value={form.newPasswordConfirm}
              onChange={(e) => setForm((prev) => ({ ...prev, newPasswordConfirm: e.target.value }))}
              placeholder="새 비밀번호를 다시 입력하세요"
              autoComplete="new-password"
            />
            {fieldErrors.newPasswordConfirm && (
              <p className="text-sm text-destructive">
                {fieldErrors.newPasswordConfirm.join(', ')}
              </p>
            )}
          </div>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="change-password-form" disabled={submitting}>
            {submitting ? '변경 중...' : '변경'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
