import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NamedStyleDialog } from './named-style-dialog';
import { UnitProvider } from '../../contexts/unit-context';
import type { NamedStyleDefinition } from 'layout-element/react';

afterEach(() => {
  cleanup();
});

describe('NamedStyleDialog — nextStyle', () => {
  it('allows setting cyclic nextStyle, updates references on rename, and cleans up on delete', () => {
    const onStylesChange = vi.fn();
    const initialStyles: NamedStyleDefinition[] = [
      { name: '질문', nextStyle: '답변' },
      { name: '답변', nextStyle: '질문' },
      { name: '본문' },
    ];

    render(
      <UnitProvider companyUid="test-company">
        <NamedStyleDialog
          open
          onOpenChange={() => {}}
          styles={initialStyles}
          onStylesChange={onStylesChange}
          initialStyleName="질문"
        />
      </UnitProvider>,
    );

    const trigger = screen.getByTestId('named-style-next-style-trigger');
    expect(trigger.textContent).toContain('답변');

    // '질문' 이름 변경 → '질문 2'로 바꾸면 '답변'의 nextStyle도 '질문 2'로 연쇄 갱신되어야 한다
    const nameInput = screen.getByDisplayValue('질문');
    fireEvent.change(nameInput, { target: { value: '질문 2' } });
    fireEvent.click(screen.getByTestId('named-style-apply-btn'));
    fireEvent.click(screen.getByTestId('named-style-save-btn'));

    expect(onStylesChange).toHaveBeenCalledTimes(1);
    const saved: NamedStyleDefinition[] = onStylesChange.mock.calls[0]![0];
    expect(saved.find((s) => s.name === '질문 2')?.nextStyle).toBe('답변');
    expect(saved.find((s) => s.name === '답변')?.nextStyle).toBe('질문 2');
  });

  it('clears nextStyle references when the target style is deleted', () => {
    const onStylesChange = vi.fn();
    const initialStyles: NamedStyleDefinition[] = [
      { name: '제목', nextStyle: '본문' },
      { name: '본문' },
    ];

    render(
      <UnitProvider companyUid="test-company">
        <NamedStyleDialog
          open
          onOpenChange={() => {}}
          styles={initialStyles}
          onStylesChange={onStylesChange}
          initialStyleName="본문"
        />
      </UnitProvider>,
    );

    fireEvent.click(screen.getByTestId('named-style-delete-btn'));
    fireEvent.click(screen.getByTestId('named-style-save-btn'));

    const saved: NamedStyleDefinition[] = onStylesChange.mock.calls[0]![0];
    expect(saved).toEqual([{ name: '제목' }]);
  });

  it('changes nextStyle via Select UI and saves updated style definition', async () => {
    const user = userEvent.setup();
    const onStylesChange = vi.fn();
    const initialStyles: NamedStyleDefinition[] = [
      { name: '제목' },
      { name: '본문' },
    ];

    render(
      <UnitProvider companyUid="test-company">
        <NamedStyleDialog
          open
          onOpenChange={() => {}}
          styles={initialStyles}
          onStylesChange={onStylesChange}
          initialStyleName="제목"
        />
      </UnitProvider>,
    );

    const trigger = screen.getByTestId('named-style-next-style-trigger');
    expect(trigger.textContent).toContain('[동일 스타일 유지]');

    await user.click(trigger);
    await user.click(await screen.findByRole('option', { name: '본문' }));
    await waitFor(() => {
      expect(trigger.textContent).toContain('본문');
    });

    await user.click(screen.getByTestId('named-style-apply-btn'));
    await user.click(screen.getByTestId('named-style-save-btn'));

    expect(onStylesChange).toHaveBeenCalledTimes(1);
    const saved: NamedStyleDefinition[] = onStylesChange.mock.calls[0]![0];
    expect(saved.find((s) => s.name === '제목')?.nextStyle).toBe('본문');
  });
});
