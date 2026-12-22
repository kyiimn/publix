import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SystemCompanyResponse } from '@publix/dtp-dto';
import { CompanyDialog } from './company-dialog';

afterEach(cleanup);

const companyResponse: SystemCompanyResponse = {
  uid: 'c-1',
  name: 'Publisher',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  limit: {
    uid: 'l-1',
    companyUid: 'c-1',
    maxTitles: 10,
    maxUsers: 0,
    storageBytes: 9007199254740993n,
    maxConcurrentOutputs: 1,
    mcpLimit: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
};

/**
 * Renders the create dialog with a stubbed submit handler.
 *
 * @param onSubmit - Stub invoked by the dialog submit flow.
 * @returns The user-event instance used to drive interactions.
 * @throws This function does not throw.
 */
async function renderCreate(
  onSubmit: (data: unknown) => Promise<void>,
): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(
    <CompanyDialog
      open
      onOpenChange={() => undefined}
      onSaved={() => undefined}
      onLoadData={vi.fn()}
      onSubmit={onSubmit as never}
      onDelete={vi.fn()}
    />,
  );
  await screen.findByRole('dialog');
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByLabelText(/업체명/));
  });
  return user;
}

describe('CompanyDialog create', () => {
  it('requires a company name', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = await renderCreate(onSubmit);

    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('업체명을 입력하세요')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits a negative MCP limit and the default form values', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = await renderCreate(onSubmit);

    const mcpInput = screen.getByLabelText('MCP 제한') as HTMLInputElement;
    fireEvent.change(mcpInput, { target: { value: '-1' } });
    fireEvent.blur(mcpInput);
    expect(mcpInput.value).toBe('-1');

    await user.type(screen.getByLabelText(/업체명/), 'Publisher');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      name: 'Publisher',
      maxTitles: '10',
      maxUsers: '0',
      storageGb: '10',
      maxConcurrentOutputs: '1',
      mcpLimit: '-1',
    });
    expect(onSubmit.mock.calls[0]![1]).toBe(false);
  });

  it('accepts 0 for the title limit as unlimited', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = await renderCreate(onSubmit);

    const titleLimitInput = screen.getByLabelText('출판물 한도') as HTMLInputElement;
    await user.clear(titleLimitInput);
    await user.type(titleLimitInput, '0');
    await user.type(screen.getByLabelText(/업체명/), 'Publisher');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ maxTitles: '0' });
  });

  it('accepts 0 for the storage limit as unlimited', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = await renderCreate(onSubmit);

    const storageInput = screen.getByLabelText('저장 용량 한도') as HTMLInputElement;
    await user.clear(storageInput);
    await user.type(storageInput, '0');
    await user.type(screen.getByLabelText(/업체명/), 'Publisher');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ storageGb: '0' });
  });

  it('clamps an MCP limit below -1 to -1', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = await renderCreate(onSubmit);

    const mcpInput = screen.getByLabelText('MCP 제한') as HTMLInputElement;
    fireEvent.change(mcpInput, { target: { value: '-2' } });
    fireEvent.blur(mcpInput);
    expect(mcpInput.value).toBe('-1');
    await user.type(screen.getByLabelText(/업체명/), 'Publisher');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ mcpLimit: '-1' });
  });

  it('accepts a fractional storage limit in GB', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = await renderCreate(onSubmit);

    const storageInput = screen.getByLabelText('저장 용량 한도') as HTMLInputElement;
    await user.clear(storageInput);
    await user.type(storageInput, '1.5');
    await user.type(screen.getByLabelText(/업체명/), 'Publisher');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ storageGb: '1.5' });
  });
});

describe('CompanyDialog edit', () => {
  it('loads the bigint storage limit as exact GB and keeps limits read-only', async (): Promise<void> => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(
      <CompanyDialog
        open
        onOpenChange={() => undefined}
        onSaved={() => undefined}
        company={companyResponse}
        onLoadData={vi.fn().mockResolvedValue(companyResponse)}
        onSubmit={onSubmit as never}
        onDelete={vi.fn()}
      />,
    );

    await waitFor(() => {
      const storageInput = screen.getByLabelText('저장 용량 한도') as HTMLInputElement;
      expect(storageInput.value).toBe('9007199.254740993');
      expect(storageInput.disabled).toBe(true);
    });
    expect((screen.getByLabelText('MCP 제한') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(/업체명/) as HTMLInputElement).disabled).toBe(false);

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![1]).toBe(true);
    expect(onSubmit.mock.calls[0]![2]).toBe('c-1');
  });
});
