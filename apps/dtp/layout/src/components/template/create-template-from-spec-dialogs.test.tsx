import * as React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@publix/core';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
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

function ControlledFlow({
  onCreated,
}: {
  onCreated: (template: DocumentTemplateResponse) => void;
}): React.ReactElement {
  const [open, setOpen] = React.useState(true);
  return (
    <CreateTemplateFromSpecDialogs
      specOpen={open}
      onSpecOpenChange={setOpen}
      titleUid=""
      onCreated={onCreated}
    />
  );
}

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
    expect(screen.getByTestId('save-template-preview').textContent).toContain('210×297');
    const nameInput = screen.getByLabelText('템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, 'A4 본문');
    await user.click(screen.getByRole('button', { name: '만들기' }));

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

  it('passes titleOptions and opens the template editor after creation', async () => {
    const user = userEvent.setup();
    const onOpenEditor = vi.fn();
    render(
      <CreateTemplateFromSpecDialogs
        specOpen
        onSpecOpenChange={vi.fn()}
        titleUid=""
        defaultScope="title"
        titleOptions={[
          { uid: '11111111-1111-4111-8111-111111111111', name: '출판물 A' },
        ]}
        onCreated={vi.fn()}
        onOpenTemplateEditor={onOpenEditor}
      />,
    );
    expect(await screen.findByText('문서 규격 설정')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByText('용지 규격으로 템플릿 만들기')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: '출판물' }).textContent).toContain('출판물 A');
    await user.click(screen.getByRole('button', { name: '만들기' }));
    await waitFor(() => {
      expect(onOpenEditor).toHaveBeenCalledWith(expect.objectContaining({ uid: 'template-1' }));
    });
    expect(screen.queryByRole('button', { name: '작성 화면에서 열기' })).toBeNull();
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
    expect(screen.getByTestId('save-template-preview').textContent).toContain('297×420');
    await user.click(screen.getByRole('button', { name: '만들기' }));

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

  it('returns to the spec dialog with the previous spec preserved', async () => {
    const user = userEvent.setup();
    render(<ControlledFlow onCreated={vi.fn()} />);

    expect(await screen.findByText('문서 규격 설정')).toBeTruthy();
    await user.click(screen.getByLabelText('용지 규격'));
    await user.click(await screen.findByRole('option', { name: 'A3 (297×420)' }));
    await user.click(screen.getByRole('button', { name: '확인' }));

    expect(await screen.findByText('용지 규격으로 템플릿 만들기')).toBeTruthy();
    expect(screen.getByTestId('save-template-preview').textContent).toContain('297×420');

    await user.click(screen.getByRole('button', { name: '이전' }));

    expect(await screen.findByText('문서 규격 설정')).toBeTruthy();
    expect(screen.getByLabelText('폭 (재단)')).toHaveProperty('value', '297');
    expect(screen.getByLabelText('높이 (재단)')).toHaveProperty('value', '420');
    expect(screen.getByTestId('paper-spec-preview').textContent).toContain('297×420');

    await user.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByText('용지 규격으로 템플릿 만들기')).toBeTruthy();
    expect(screen.getByTestId('save-template-preview').textContent).toContain('297×420');
  });
});
