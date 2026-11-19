import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CompanyResponse } from '@publix/cts-dto';
import { CompanyDialog } from './company-dialog';

afterEach(cleanup);

const companyResponse: CompanyResponse = {
  uid: 'c-1',
  name: 'A',
  isUse: true,
  userLimit: 0,
  mediaLimit: 0,
  pageLimit: 0,
  retentionDays: 0,
  storageLimit: 0,
  mcpLimit: -1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function renderCreate(onSubmit: (data: unknown) => Promise<void>): void {
  render(
    <CompanyDialog
      open
      onOpenChange={() => {}}
      onSaved={() => {}}
      onLoadData={vi.fn()}
      onSubmit={onSubmit as never}
      onDelete={vi.fn()}
    />,
  );
}

describe('CompanyDialog mcpLimit', () => {
  it('keeps a leading minus in the draft and submits -1', async (): Promise<void> => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderCreate(onSubmit);

    const input = screen.getByLabelText('MCP 제한') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '-');
    expect(input.value).toBe('-');
    await user.type(input, '1');
    expect(input.value).toBe('-1');

    await user.type(screen.getByLabelText(/업체명/), 'A');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ mcpLimit: -1 });
  });

  it('rejects -2 with a validation message', async (): Promise<void> => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderCreate(onSubmit);

    const input = screen.getByLabelText('MCP 제한') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '-2');
    await user.type(screen.getByLabelText(/업체명/), 'A');
    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('-1 이상의 정수를 입력하세요')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('rejects a non-integer draft', async (): Promise<void> => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderCreate(onSubmit);

    const input = screen.getByLabelText('MCP 제한') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '1.5');
    await user.type(screen.getByLabelText(/업체명/), 'A');
    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits an empty draft as 0', async (): Promise<void> => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderCreate(onSubmit);

    const input = screen.getByLabelText('MCP 제한') as HTMLInputElement;
    await user.clear(input);
    await user.type(screen.getByLabelText(/업체명/), 'A');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ mcpLimit: 0 });
  });
});

describe('CompanyDialog mcpLimit edit mode', () => {
  it('loads the persisted mcpLimit into the draft in edit mode', async (): Promise<void> => {
    const user = userEvent.setup();
    const onLoadData = vi.fn().mockResolvedValue({ ...companyResponse, mcpLimit: -1 });
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <CompanyDialog
        open
        onOpenChange={() => {}}
        onSaved={() => {}}
        company={companyResponse}
        onLoadData={onLoadData}
        onSubmit={onSubmit as never}
        onDelete={vi.fn()}
      />,
    );

    const input = (await screen.findByDisplayValue('-1')) as HTMLInputElement;
    expect(input.value).toBe('-1');
    expect(onLoadData).toHaveBeenCalledWith('c-1');

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ mcpLimit: -1 });
  });

  it('syncs the draft from a non-default loaded mcpLimit', async (): Promise<void> => {
    const user = userEvent.setup();
    const onLoadData = vi.fn().mockResolvedValue({ ...companyResponse, mcpLimit: 7 });
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <CompanyDialog
        open
        onOpenChange={() => {}}
        onSaved={() => {}}
        company={companyResponse}
        onLoadData={onLoadData}
        onSubmit={onSubmit as never}
        onDelete={vi.fn()}
      />,
    );

    const input = (await screen.findByDisplayValue('7')) as HTMLInputElement;
    expect(input.value).toBe('7');
    expect(onLoadData).toHaveBeenCalledWith('c-1');

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ mcpLimit: 7 });
  });
});
