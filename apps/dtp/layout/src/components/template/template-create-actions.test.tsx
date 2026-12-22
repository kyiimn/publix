import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { TemplateCreateActions } from './template-create-actions';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const TITLE_UID = '11111111-1111-4111-8111-111111111111';
const createdTemplate: DocumentTemplateResponse = {
  uid: 'created-template',
  companyUid: 'company-1',
  titleUid: TITLE_UID,
  name: '새 용지 템플릿',
  description: null,
  sort: 0,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

beforeEach(() => {
  mocks.fetchApi.mockReset();
  mocks.fetchApi.mockResolvedValue(createdTemplate);
});

afterEach(() => {
  cleanup();
});

describe('TemplateCreateActions', () => {
  it('passes titleOptions and createdActions through the spec flow and opens the template editor', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const onOpenTemplateEditor = vi.fn();
    render(
      <TemplateCreateActions
        titles={[{ uid: TITLE_UID, name: '출판물 A' }]}
        onCreated={onCreated}
        onOpenTemplateEditor={onOpenTemplateEditor}
      />,
    );

    await user.click(screen.getByRole('button', { name: '새 템플릿 — 용지 규격' }));
    expect(await screen.findByText('문서 규격 설정')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByText('용지 규격으로 템플릿 만들기')).toBeTruthy();

    await user.click(screen.getByRole('combobox', { name: '사용 범위' }));
    await user.click(await screen.findByRole('option', { name: '이 출판물' }));
    expect(screen.getByRole('combobox', { name: '출판물' }).textContent).toContain('출판물 A');

    const nameInput = screen.getByLabelText('템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, '새 용지 템플릿');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      const call = mocks.fetchApi.mock.calls.find(([path]) => path === '/document-templates');
      expect(call).toBeTruthy();
    });
    const call = mocks.fetchApi.mock.calls.find(([path]) => path === '/document-templates');
    const body = JSON.parse((call?.[1] as RequestInit).body as string) as {
      name: string;
      titleUid: string | null;
      data: Record<string, unknown>;
    };
    expect(body).toMatchObject({ name: '새 용지 템플릿', titleUid: TITLE_UID });
    expect(body.data).toBeTruthy();
    expect(onCreated).toHaveBeenCalledWith(createdTemplate);
    await user.click(await screen.findByRole('button', { name: '작성 화면에서 열기' }));
    expect(onOpenTemplateEditor).toHaveBeenCalledWith(createdTemplate);
  });

  it('sends titleUid null when the company scope is kept', async () => {
    const user = userEvent.setup();
    render(
      <TemplateCreateActions
        titles={[{ uid: TITLE_UID, name: '출판물 A' }]}
        onCreated={vi.fn()}
        onOpenTemplateEditor={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '새 템플릿 — 용지 규격' }));
    await screen.findByText('문서 규격 설정');
    await user.click(screen.getByRole('button', { name: '확인' }));
    await screen.findByText('용지 규격으로 템플릿 만들기');

    const nameInput = screen.getByLabelText('템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, '업체 공용 템플릿');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      const call = mocks.fetchApi.mock.calls.find(([path]) => path === '/document-templates');
      expect(call).toBeTruthy();
    });
    const call = mocks.fetchApi.mock.calls.find(([path]) => path === '/document-templates');
    const body = JSON.parse((call?.[1] as RequestInit).body as string) as {
      titleUid: string | null;
    };
    expect(body.titleUid).toBeNull();
  });
});
