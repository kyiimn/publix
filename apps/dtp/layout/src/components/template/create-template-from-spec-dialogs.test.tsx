import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@publix/core';
import { CreateTemplateFromSpecDialogs } from './create-template-from-spec-dialogs';

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: vi.fn(async () => ({
    uid: 'template-1',
    companyUid: 'company-1',
    titleUid: null,
    name: '새 용지 규격',
    description: null,
    sort: 0,
    isUse: true,
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
  })),
}));

afterEach(() => {
  cleanup();
  vi.mocked(fetchApi).mockClear();
});

describe('CreateTemplateFromSpecDialogs', () => {
  it('opens the spec dialog, then saves the derived DocumentData as a template', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    render(
      <CreateTemplateFromSpecDialogs
        specOpen
        onSpecOpenChange={vi.fn()}
        titleUid="title-1"
        defaultScope="title"
        onCreated={onCreated}
      />,
    );

    expect(await screen.findByText('문서 규격 설정')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '확인' }));

    expect(await screen.findByText('용지 규격으로 템플릿 만들기')).toBeTruthy();
    const nameInput = screen.getByLabelText('템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, 'A4 본문');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/document-templates', {
        method: 'POST',
        body: expect.any(String),
      });
    });
    const call = vi
      .mocked(fetchApi)
      .mock.calls.find(([path]) => path === '/document-templates');
    const body = JSON.parse(call?.[1]?.body as string) as {
      name: string;
      titleUid: string | null;
      data: Record<string, unknown>;
    };
    expect(body.name).toBe('A4 본문');
    expect(body.titleUid).toBe('title-1');
    expect(body.data).toMatchObject({
      width: 210,
      height: 297,
      paddingTop: 10,
      paddingRight: 10,
      paddingBottom: 10,
      paddingLeft: 10,
      bleedTop: 3,
      bleedRight: 3,
      bleedBottom: 3,
      bleedLeft: 3,
      columns: [190],
      gap: 5,
    });
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'template-1' }),
    );
  });

  it('applies a paper preset and reflects it in the preview and payload', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    render(
      <CreateTemplateFromSpecDialogs
        specOpen
        onSpecOpenChange={vi.fn()}
        titleUid=""
        onCreated={onCreated}
      />,
    );

    expect(await screen.findByTestId('paper-spec-preview')).toBeTruthy();
    await user.click(screen.getByLabelText('용지 규격'));
    await user.click(await screen.findByRole('option', { name: 'A3 (297×420)' }));
    expect(screen.getByTestId('paper-spec-preview').textContent).toContain('297×420');
    expect(screen.getByLabelText('폭 (재단)')).toHaveProperty('value', '297');
    expect(screen.getByLabelText('높이 (재단)')).toHaveProperty('value', '420');

    await user.click(screen.getByRole('button', { name: '확인' }));
    const templateDialog = await screen.findByText('용지 규격으로 템플릿 만들기');
    expect(templateDialog).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/document-templates', {
        method: 'POST',
        body: expect.any(String),
      });
    });
    const call = vi
      .mocked(fetchApi)
      .mock.calls.find(([path]) => path === '/document-templates');
    const body = JSON.parse(call?.[1]?.body as string) as {
      data: Record<string, unknown>;
    };
    expect(body.data).toMatchObject({
      width: 297,
      height: 420,
      columns: [277],
      pages: [expect.objectContaining({ width: 297, height: 420 })],
    });
    expect(onCreated).toHaveBeenCalled();
  });
});
