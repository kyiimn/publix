import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoleAssignmentDialog } from './role-assignment-dialog';

afterEach(() => {
  cleanup();
});

describe('RoleAssignmentDialog', () => {
  it('renders the PLANNER role option and submits company-wide scope with null titleUid/editionUid', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(
      <RoleAssignmentDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        users={[
          {
            uid: 'u-1',
            name: '김기획',
            loginId: 'planner',
            email: null,
            companyUid: 'c-1',
            companyName: '출판사',
            deptUid: null,
            deptName: null,
            companyRole: 'MEMBER',
            isUse: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]}
        depts={[]}
        titles={[]}
        editions={[]}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.getByText('조회자')).toBeTruthy();
    await user.click(screen.getByLabelText('역할'));
    const plannerOption = await screen.findByText('기획자(PLANNER)');
    await user.click(plannerOption);

    await user.click(screen.getByLabelText('범위 유형'));
    expect(await screen.findByText('회사 전체')).toBeTruthy();
    await user.click(screen.getByText('회사 전체'));
    expect(screen.queryByLabelText('범위')).toBeNull();

    await user.click(screen.getByLabelText('주체'));
    await user.click(await screen.findByText('김기획 (planner)'));

    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        userUid: 'u-1',
        titleUid: null,
        editionUid: null,
        role: 'PLANNER',
        effect: 'ALLOW',
      }),
      false,
      undefined,
    );
  });
});
