import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  DocumentResponse,
  EditionResponse,
  TitleResponse,
} from '@publix/dtp-dto';
import { EditionsDialog } from './editions-dialog';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const title: TitleResponse = {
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
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const edition: EditionResponse = {
  uid: 'edition-1',
  companyUid: 'company-1',
  titleUid: 'title-1',
  name: '1판 1쇄',
  status: 'DRAFT',
  dueDate: null,
  printRun: null,
  outputPresetUid: null,
  editionNo: 1,
  printingNo: 1,
  isbn13: null,
  volumeNo: null,
  issueNo: null,
  coverDate: null,
  parentEditionUid: null,
  forkReason: null,
  trimWidthMm: null,
  trimHeightMm: null,
  bindingType: null,
  paperThicknessMm: null,
  boardThicknessMm: null,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const document: DocumentResponse = {
  uid: 'doc-1',
  companyUid: 'company-1',
  editionUid: 'edition-1',
  title: '1면',
  storageUid: 'storage-1',
  version: 0,
  isLock: false,
  lockUserUid: null,
  lockExpiresAt: null,
  createdUserUid: null,
  updatedUserUid: null,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

beforeAll(() => {
  mocks.fetchApi.mockImplementation(async (endpoint: string) => {
    if (endpoint === '/titles/title-1') return title;
    if (endpoint === '/editions?titleUid=title-1&page=1&limit=100') {
      return { items: [edition], total: 1 };
    }
    if (endpoint === '/documents?editionUid=edition-1&page=1&limit=100') {
      return { items: [document], total: 1 };
    }
    if (endpoint === '/document-templates?titleUid=title-1') {
      return { items: [], total: 0 };
    }
    if (endpoint.startsWith('/resources/output-presets')) {
      return { items: [], total: 0 };
    }
    return undefined;
  });
});

afterEach(() => {
  cleanup();
  mocks.fetchApi.mockClear();
});

describe('EditionsDialog', () => {
  it('opens the editor from the document context menu without navigating away', async () => {
    const onOpenEditor = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <EditionsDialog
        open
        onOpenChange={onOpenChange}
        titleUid="title-1"
        onOpenEditor={onOpenEditor}
      />,
    );

    await screen.findAllByText('1판 1쇄');
    fireEvent.contextMenu(screen.getByText('1면'));
    const openEditorItem = (await screen.findAllByRole('menuitem', { name: '편집기 열기' }))[0]!;
    fireEvent.click(openEditorItem);

    expect(onOpenEditor).toHaveBeenCalledWith('doc-1');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('does not render visible action buttons on document rows', async () => {
    const onOpenEditor = vi.fn();
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={onOpenEditor}
      />,
    );

    await screen.findAllByText('1판 1쇄');
    const documentRow = screen.getByText('1면').closest('li')!;
    expect(within(documentRow).queryByRole('button', { name: '편집기 열기' })).toBeNull();
    expect(within(documentRow).queryByRole('button', { name: '템플릿으로 저장' })).toBeNull();
  });
});
