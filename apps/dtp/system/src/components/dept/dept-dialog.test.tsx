import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeptDialog } from '@publix/dtp-ui';

afterEach(cleanup);

/**
 * Renders the create dialog with a stubbed submit handler.
 *
 * @param onSubmit - Stub invoked by the dialog submit flow.
 * @returns The user-event instance used to drive interactions.
 * @throws This function does not throw.
 */
function renderCreate(onSubmit: (data: unknown) => Promise<void>): ReturnType<typeof userEvent.setup> {
  const user = userEvent.setup();
  render(
    <DeptDialog
      open
      onOpenChange={() => undefined}
      onSaved={() => undefined}
      companyName="Publisher"
      sortMode="string"
      nameFieldId="dept-name"
      deleteWarning="소속 사용자의 부서는 해제됩니다."
      onLoadData={vi.fn()}
      onSubmit={onSubmit as never}
      onDelete={vi.fn()}
    />,
  );
  return user;
}

describe('DeptDialog create', () => {
  it('requires a department name', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = renderCreate(onSubmit);

    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('부서명을 입력하세요')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits the name and numeric sort text', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = renderCreate(onSubmit);

    await user.type(screen.getByLabelText(/부서명/), 'Editorial');
    const sortInput = screen.getByLabelText('정렬 순서') as HTMLInputElement;
    await user.clear(sortInput);
    await user.type(sortInput, '3');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toEqual({ name: 'Editorial', sort: '3' });
    expect(onSubmit.mock.calls[0]![1]).toBe(false);
  });

  it('clamps a negative sort value to 0', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = renderCreate(onSubmit);

    await user.type(screen.getByLabelText(/부서명/), 'Editorial');
    const sortInput = screen.getByLabelText('정렬 순서') as HTMLInputElement;
    await user.clear(sortInput);
    await user.type(sortInput, '-1');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toEqual({ name: 'Editorial', sort: '0' });
  });
});
