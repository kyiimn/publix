import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { toast } from '@publix/ui';
import { CreateTemplateFromDocumentDialog } from './create-template-from-document-dialog';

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
  name: '1장 원고',
  description: null,
  sort: 0,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const installFetchMock = (): void => {
  mocks.fetchApi.mockImplementation(async (endpoint: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (endpoint.startsWith('/editions?') && method === 'GET') {
      return { items: [{ uid: 'edition-1', name: '1판' }], total: 1 };
    }
    if (endpoint.startsWith('/documents?') && method === 'GET') {
      return { items: [{ uid: 'doc-1', title: '1장 원고' }], total: 1 };
    }
    if (endpoint === '/documents/doc-1' && method === 'GET') {
      return { uid: 'doc-1', title: '1장 원고' };
    }
    if (endpoint === '/documents/doc-1/content' && method === 'GET') {
      return {
        data: { width: 210, pages: [], _editorMetadata: { zoom: 1 } },
        version: 2,
      };
    }
    if (endpoint === '/document-templates' && method === 'POST') {
      return createdTemplate;
    }
    return undefined;
  });
};

const renderDialog = (overrides?: {
  onCreated?: (template: DocumentTemplateResponse) => void;
  onOpenTemplateEditor?: (template: DocumentTemplateResponse) => void;
}): void => {
  render(
    <CreateTemplateFromDocumentDialog
      open
      onOpenChange={vi.fn()}
      titles={[{ uid: TITLE_UID, name: '출판물 A' }]}
      onCreated={overrides?.onCreated ?? vi.fn()}
      onOpenTemplateEditor={overrides?.onOpenTemplateEditor ?? vi.fn()}
    />,
  );
};

const selectTitleAndEdition = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('combobox', { name: '출판물' }));
  await user.click(await screen.findByRole('option', { name: '출판물 A' }));
  await waitFor(() => {
    expect(
      mocks.fetchApi.mock.calls.some(([endpoint]) =>
        String(endpoint).startsWith(`/editions?titleUid=${TITLE_UID}`),
      ),
    ).toBe(true);
  });
  const editionTrigger = screen.getByRole('combobox', { name: '발행 단위' }) as HTMLButtonElement;
  await waitFor(() => {
    expect(editionTrigger.disabled).toBe(false);
  });
  await user.click(editionTrigger);
  await user.click(await screen.findByRole('option', { name: '1판' }));
  expect(screen.getByRole('combobox', { name: '발행 단위' }).textContent).toContain('1판');
  await waitFor(() => {
    expect(
      mocks.fetchApi.mock.calls.some(([endpoint]) =>
        String(endpoint).startsWith('/documents?editionUid=edition-1'),
      ),
    ).toBe(true);
  });
};

const selectDocument = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  const documentTrigger = screen.getByRole('combobox', { name: '문서' }) as HTMLButtonElement;
  await waitFor(() => {
    expect(documentTrigger.disabled).toBe(false);
  });
  await user.click(documentTrigger);
  await user.click(await screen.findByRole('option', { name: '1장 원고' }));
  expect(screen.getByRole('combobox', { name: '문서' }).textContent).toContain('1장 원고');
};

beforeEach(() => {
  mocks.fetchApi.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CreateTemplateFromDocumentDialog', () => {
  it('loads editions and documents for the selected title and edition', async () => {
    installFetchMock();
    const user = userEvent.setup();
    renderDialog();

    await selectTitleAndEdition(user);
    expect(
      mocks.fetchApi.mock.calls.some(([endpoint]) =>
        String(endpoint).startsWith(`/editions?titleUid=${TITLE_UID}`),
      ),
    ).toBe(true);
    expect(
      mocks.fetchApi.mock.calls.some(([endpoint]) =>
        String(endpoint).startsWith('/documents?editionUid=edition-1'),
      ),
    ).toBe(true);
  });

  it('loads stored document data and submits the template payload without editor metadata', async () => {
    installFetchMock();
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const onOpenTemplateEditor = vi.fn();
    renderDialog({ onCreated, onOpenTemplateEditor });

    await selectTitleAndEdition(user);
    await selectDocument(user);
    await user.click(screen.getByRole('button', { name: '이 문서로 템플릿 만들기' }));

    expect(await screen.findByText('템플릿으로 저장')).toBeTruthy();
    expect(mocks.fetchApi).toHaveBeenCalledWith('/documents/doc-1');
    expect(mocks.fetchApi).toHaveBeenCalledWith('/documents/doc-1/content');
    expect((screen.getByLabelText('템플릿 이름') as HTMLInputElement).value).toBe('1장 원고');
    expect(screen.getByRole('combobox', { name: '출판물' }).textContent).toContain('출판물 A');

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith('/document-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: '1장 원고',
          titleUid: TITLE_UID,
          data: { width: 210, pages: [] },
        }),
      });
    });
    expect(onCreated).toHaveBeenCalledWith(createdTemplate);
    await user.click(await screen.findByRole('button', { name: '작성 화면에서 열기' }));
    expect(onOpenTemplateEditor).toHaveBeenCalledWith(createdTemplate);
  });

  it('disables the confirm button until a document is selected', () => {
    installFetchMock();
    renderDialog();
    const button = screen.getByRole('button', { name: '이 문서로 템플릿 만들기' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('shows an error toast when the edition list fails to load', async () => {
    mocks.fetchApi.mockRejectedValueOnce(new Error('network down'));
    const user = userEvent.setup();
    const toastSpy = vi.spyOn(toast, 'add');
    renderDialog();
    await user.click(screen.getByRole('combobox', { name: '출판물' }));
    await user.click(await screen.findByRole('option', { name: '출판물 A' }));
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          description: expect.stringContaining('발행 단위 목록을 불러올 수 없습니다'),
        }),
      );
    });
  });

  it('clears stale editions when switching to a title whose edition fetch fails', async () => {
    const TITLE_UID_2 = '22222222-2222-4222-8222-222222222222';
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint.startsWith(`/editions?titleUid=${TITLE_UID}`)) {
        return { items: [{ uid: 'edition-1', name: '1판' }], total: 1 };
      }
      if (endpoint.startsWith(`/editions?titleUid=${TITLE_UID_2}`)) {
        throw new Error('network down');
      }
      return undefined;
    });
    const user = userEvent.setup();
    const toastSpy = vi.spyOn(toast, 'add');
    render(
      <CreateTemplateFromDocumentDialog
        open
        onOpenChange={vi.fn()}
        titles={[
          { uid: TITLE_UID, name: '출판물 A' },
          { uid: TITLE_UID_2, name: '출판물 B' },
        ]}
        onCreated={vi.fn()}
        onOpenTemplateEditor={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: '출판물' }));
    await user.click(await screen.findByRole('option', { name: '출판물 A' }));
    await waitFor(() => {
      expect(
        (screen.getByRole('combobox', { name: '발행 단위' }) as HTMLButtonElement).disabled,
      ).toBe(false);
    });

    await user.click(screen.getByRole('combobox', { name: '출판물' }));
    await user.click(await screen.findByRole('option', { name: '출판물 B' }));
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', description: expect.any(String) }),
      );
    });
    await user.click(screen.getByRole('combobox', { name: '발행 단위' }));
    expect(screen.queryByRole('option', { name: '1판' })).toBeNull();
  });
});
