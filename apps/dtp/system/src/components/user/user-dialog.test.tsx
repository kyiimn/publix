import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserResponse } from '@publix/dtp-dto';
import { UserDialog } from '@publix/dtp-ui';

afterEach(cleanup);

const userResponse: UserResponse = {
  uid: 'u-1',
  companyUid: 'c-1',
  companyName: 'Publisher',
  deptUid: null,
  deptName: null,
  loginId: 'owner',
  name: 'Owner',
  email: null,
  companyRole: 'ADMIN',
  isUse: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

type RenderOptions = {
  user?: UserResponse;
  onSubmit: (data: unknown, isEdit: boolean, uid?: string) => Promise<void>;
  onLoadData?: (uid: string) => Promise<UserResponse>;
};

/**
 * Renders the user dialog with stubbed department loading and submit handler.
 *
 * @param options - Target user (edit mode) and submit/load stubs.
 * @returns The user-event instance used to drive interactions.
 * @throws This function does not throw.
 */
function renderDialog(options: RenderOptions): ReturnType<typeof userEvent.setup> {
  const user = userEvent.setup();
  render(
    <UserDialog
      open
      onOpenChange={() => undefined}
      onSaved={() => undefined}
      companyUid="c-1"
      companyName="Publisher"
      user={options.user}
      defaultRole="ADMIN"
      createDescription="기본 계정을 생성합니다. 로그인 ID는 생성 후 변경할 수 없습니다."
      nameFieldId="user-name"
      emailBeforeDept
      onLoadData={options.onLoadData ?? vi.fn()}
      onLoadDeptList={vi.fn().mockResolvedValue([])}
      onSubmit={options.onSubmit as never}
      onDelete={vi.fn()}
    />,
  );
  return user;
}

describe('UserDialog create', () => {
  it('defaults the role to ADMIN for the bootstrap account', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderDialog({ onSubmit });

    expect(screen.getByText('관리자')).toBeTruthy();
  });

  it('rejects a mismatched password confirmation', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = renderDialog({ onSubmit });

    await user.type(screen.getByLabelText(/로그인 ID/), 'owner');
    await user.type(screen.getByLabelText(/^비밀번호 \*/), 'password-1');
    await user.type(screen.getByLabelText(/비밀번호 확인/), 'password-2');
    await user.type(screen.getByLabelText(/^이름/), 'Owner');
    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('비밀번호가 일치하지 않습니다')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits a valid bootstrap account', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = renderDialog({ onSubmit });

    await user.type(screen.getByLabelText(/로그인 ID/), 'owner');
    await user.type(screen.getByLabelText(/^비밀번호 \*/), 'password-1');
    await user.type(screen.getByLabelText(/비밀번호 확인/), 'password-1');
    await user.type(screen.getByLabelText(/^이름/), 'Owner');
    await user.type(screen.getByLabelText('이메일'), 'owner@example.com');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      loginId: 'owner',
      password: 'password-1',
      passwordConfirm: 'password-1',
      name: 'Owner',
      email: 'owner@example.com',
      companyRole: 'ADMIN',
      deptUid: '',
      isUse: true,
    });
    expect(onSubmit.mock.calls[0]![1]).toBe(false);
  });
});

describe('UserDialog edit', () => {
  it('allows saving without changing the password and submits the loaded profile', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = renderDialog({
      user: userResponse,
      onLoadData: vi.fn().mockResolvedValue(userResponse),
      onSubmit,
    });

    await waitFor(() => {
      expect((screen.getByLabelText(/로그인 ID/) as HTMLInputElement).value).toBe('owner');
    });
    expect((screen.getByLabelText(/로그인 ID/) as HTMLInputElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      loginId: 'owner',
      password: '',
      name: 'Owner',
      email: '',
      companyRole: 'ADMIN',
      deptUid: '',
      isUse: true,
    });
    expect(onSubmit.mock.calls[0]![1]).toBe(true);
    expect(onSubmit.mock.calls[0]![2]).toBe('u-1');
  });

  it('rejects a short replacement password', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = renderDialog({
      user: userResponse,
      onLoadData: vi.fn().mockResolvedValue(userResponse),
      onSubmit,
    });

    await waitFor(() => {
      expect((screen.getByLabelText(/로그인 ID/) as HTMLInputElement).value).toBe('owner');
    });
    const passwordInput = screen.getByLabelText('비밀번호') as HTMLInputElement;
    await user.type(passwordInput, 'short');
    await user.type(screen.getByLabelText(/비밀번호 확인/), 'short');
    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('비밀번호는 8자 이상이어야 합니다')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
