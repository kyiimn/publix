import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTemplateResponse, TitleResponse } from '@publix/dtp-dto';
import { DocumentTemplateListDialog } from './document-template-list-dialog';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const TITLE_UID = '11111111-1111-4111-8111-111111111111';

const title: TitleResponse = {
  uid: TITLE_UID,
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
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const template: DocumentTemplateResponse = {
  uid: 'template-1',
  companyUid: 'company-1',
  titleUid: null,
  name: 'A4 본문 기본',
  description: null,
  sort: 1,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

beforeEach(() => {
  mocks.fetchApi.mockReset();
  mocks.fetchApi.mockImplementation(async (endpoint: string) => {
    if (endpoint.startsWith('/document-templates')) {
      return { items: [template], total: 1, page: 1, limit: 20 };
    }
    if (endpoint.startsWith('/titles')) return { items: [title], total: 1 };
    return undefined;
  });
});

afterEach(() => {
  cleanup();
});

describe('DocumentTemplateListDialog', () => {
  it('loads templates, shows the title scope badge, and clears the scope', async () => {
    const user = userEvent.setup();
    render(
      <DocumentTemplateListDialog
        open
        onOpenChange={vi.fn()}
        onOpenTemplateEditor={vi.fn()}
        initialTitleUid={TITLE_UID}
      />,
    );

    expect(await screen.findByRole('heading', { name: '문서 템플릿' })).toBeTruthy();
    expect(await screen.findByText('A4 본문 기본')).toBeTruthy();
    expect(await screen.findByText('출판물: 테스트 출판물 범위')).toBeTruthy();
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        expect.stringContaining(`/document-templates?page=1&limit=20&titleUid=${TITLE_UID}`),
      );
    });

    await user.click(screen.getByRole('button', { name: '전체 보기' }));
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        expect.stringContaining('/document-templates?page=1&limit=20&scope=all'),
      );
    });
    expect(screen.queryByText('출판물: 테스트 출판물 범위')).toBeNull();
  });

  it('invokes the editor callback from the row context menu', async () => {
    const onOpenTemplateEditor = vi.fn();
    render(
      <DocumentTemplateListDialog
        open
        onOpenChange={vi.fn()}
        onOpenTemplateEditor={onOpenTemplateEditor}
      />,
    );

    await screen.findByText('A4 본문 기본');
    fireEvent.contextMenu(screen.getByText('A4 본문 기본'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '템플릿 편집' }));
    expect(onOpenTemplateEditor).toHaveBeenCalledWith(template);
  });
});
