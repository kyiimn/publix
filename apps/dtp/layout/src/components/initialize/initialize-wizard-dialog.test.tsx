import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@publix/core';
import { toast } from '@publix/ui';
import type {
  EditionCompositionResponse,
  TitleResponse,
} from '@publix/dtp-dto';
import {
  InitializeWizardDialog,
  buildInitializeRequest,
  createInitialInitializeState,
  expandCompositionItems,
} from './initialize-wizard-dialog';
import { validateCompositionItems } from '@/components/composition';

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigateMock,
}));

const title = {
  uid: 'title-1',
  companyUid: 'company-1',
  publicationType: 'BOOK',
  name: '테스트 출판물',
  subtitle: null,
  imprint: null,
  series: null,
  authorsJson: null,
  issn: null,
  onixMetadata: null,
  sort: 0,
  isUse: true,
  createdAt: '2026-12-21T00:00:00.000Z',
  updatedAt: '2026-12-21T00:00:00.000Z',
} as TitleResponse;

const composition = {
  uid: 'composition-1',
  companyUid: 'company-1',
  titleUid: null,
  name: '기본 구성',
  description: null,
  sort: 0,
  isUse: true,
  items: [
    {
      uid: 'item-1',
      compositionUid: 'composition-1',
      documentTemplateUid: 'tpl-1',
      documentName: '1장',
      assigneeUserUid: null,
      sortOrder: 0,
    },
  ],
  createdAt: '2026-12-21T00:00:00.000Z',
  updatedAt: '2026-12-21T00:00:00.000Z',
} as EditionCompositionResponse;

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: vi.fn(async (path: string) => {
    if (path.startsWith('/titles')) return { items: [title] };
    if (path.startsWith('/edition-compositions')) return { items: [composition] };
    if (path.startsWith('/users')) return { items: [{ uid: 'user-1', name: '편집자' }] };
    if (path.startsWith('/admin/output-presets')) return { items: [] };
    if (path.startsWith('/document-templates')) {
      return { items: [{ uid: 'tpl-1', name: 'A4 본문' }] };
    }
    if (path === '/editions/initialize') {
      return {
        edition: { uid: 'edition-1' },
        documents: [{ uid: 'doc-1' }, { uid: 'doc-2' }],
        book: null,
        createdTitle: null,
        assignments: [],
      };
    }
    return undefined;
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(fetchApi).mockClear();
  navigateMock.mockClear();
});

describe('initialize wizard helpers', () => {
  it('expands composition template items', () => {
    const items = expandCompositionItems(composition);
    expect(items).toEqual([
      expect.objectContaining({
        documentTemplateUid: 'tpl-1',
        documentName: '1장',
        assigneeUserUid: '',
      }),
    ]);
  });

  it('validates items and builds existing-title vs new-title payloads', () => {
    expect(validateCompositionItems([])).toContain('하나 이상');
    const items = expandCompositionItems(composition);

    const existingState = {
      ...createInitialInitializeState(),
      titleMode: 'existing' as const,
      titleUid: 'title-1',
      edition: { ...createInitialInitializeState().edition, name: '초판', printingNo: '1' },
      bookName: '본문',
      items,
    };
    const existing = buildInitializeRequest(existingState, 'BOOK');
    expect(existing.ok).toBe(true);
    if (existing.ok) {
      expect(existing.payload.titleUid).toBe('title-1');
      expect(existing.payload.newTitle).toBeUndefined();
      expect(existing.payload.bookName).toBe('본문');
      expect(existing.payload.items).toEqual([
        { documentTemplateUid: 'tpl-1', documentName: '1장' },
      ]);
    }

    const newState = {
      ...createInitialInitializeState(),
      titleMode: 'new' as const,
      newTitleName: '새 책',
      newTitleType: 'BOOK' as const,
      edition: { ...createInitialInitializeState().edition, name: '초판' },
      items,
    };
    expect(buildInitializeRequest(newState, 'BOOK').ok).toBe(false);

    const validNew = {
      ...newState,
      edition: { ...newState.edition, printingNo: '1' },
    };
    const created = buildInitializeRequest(validNew, 'BOOK');
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.payload.newTitle).toEqual({ name: '새 책', publicationType: 'BOOK' });
      expect(created.payload.titleUid).toBeUndefined();
    }
  });
});

describe('InitializeWizardDialog', () => {
  it('walks steps, expands a composition template, submits and navigates to the first document', async () => {
    const user = userEvent.setup();
    render(<InitializeWizardDialog open onOpenChange={vi.fn()} />);

    await screen.findByText('1. 출판물');
    await user.click(screen.getByLabelText('출판물'));
    await user.click(await screen.findByText('테스트 출판물 (도서)'));
    await user.click(screen.getByRole('button', { name: '다음' }));

    await user.type(await screen.findByLabelText('발행 단위명'), '초판');
    await user.type(screen.getByLabelText('쇄수'), '1');
    await user.click(screen.getByRole('button', { name: '다음' }));

    await user.click(await screen.findByLabelText(/기본 문서 템플릿/));
    await user.click(await screen.findByText('A4 본문'));
    await user.click(screen.getByRole('button', { name: '다음' }));

    await user.click(await screen.findByLabelText('구성 템플릿'));
    await user.click(await screen.findByText('기본 구성 (1개 문서)'));
    expect(await screen.findByLabelText('1번 문서명')).toHaveProperty('value', '1장');
    await user.click(screen.getByRole('button', { name: '다음' }));

    expect(await screen.findByText(/5\. 검토/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '발행 만들기' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/editions/initialize', {
        method: 'POST',
        body: expect.stringContaining('"titleUid":"title-1"'),
      });
    });
    const call = vi
      .mocked(fetchApi)
      .mock.calls.find(([path]) => path === '/editions/initialize');
    const body = JSON.parse(call?.[1]?.body as string) as Record<string, unknown>;
    expect(body.items).toEqual([{ documentTemplateUid: 'tpl-1', documentName: '1장' }]);
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({
        to: '/editor/$documentUid',
        params: { documentUid: 'doc-1' },
      });
    });
  });

  it('shows an inline error when initialization fails', async () => {
    vi.mocked(fetchApi).mockImplementation(async (path: string) => {
      if (path.startsWith('/titles')) return { items: [title] } as never;
      if (path.startsWith('/edition-compositions')) return { items: [composition] } as never;
      if (path.startsWith('/users')) return { items: [] } as never;
      if (path.startsWith('/admin/output-presets')) return { items: [] } as never;
      if (path.startsWith('/resources/output-presets')) return { items: [] } as never;
      if (path.startsWith('/document-templates')) {
        return { items: [{ uid: 'tpl-1', name: 'A4 본문' }] } as never;
      }
      if (path === '/editions/initialize') throw new Error('서버 오류');
      return undefined as never;
    });

    const user = userEvent.setup();
    const toastSpy = vi.spyOn(toast, 'add');
    render(<InitializeWizardDialog open onOpenChange={vi.fn()} />);
    await screen.findByText('1. 출판물');
    await user.click(screen.getByLabelText('출판물'));
    await user.click(await screen.findByText('테스트 출판물 (도서)'));
    await user.click(screen.getByRole('button', { name: '다음' }));
    await user.type(await screen.findByLabelText('발행 단위명'), '초판');
    await user.type(screen.getByLabelText('쇄수'), '1');
    await user.click(screen.getByRole('button', { name: '다음' }));
    await user.click(await screen.findByLabelText(/기본 문서 템플릿/));
    await user.click(await screen.findByText('A4 본문'));
    await user.click(screen.getByRole('button', { name: '다음' }));
    await user.click(await screen.findByLabelText('구성 템플릿'));
    await user.click(await screen.findByText('기본 구성 (1개 문서)'));
    await user.click(screen.getByRole('button', { name: '다음' }));
    await user.click(await screen.findByRole('button', { name: '발행 만들기' }));

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          description: '발행 단위 초기화에 실패했습니다.',
        }),
      );
    });
  });
});
