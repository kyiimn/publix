import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@publix/core';
import { toast } from '@publix/ui';
import type {
  BookDetailResponse,
  BookDocumentItemResponse,
  BookSummaryResponse,
  DocumentResponse,
  EditionResponse,
  TitleResponse,
} from '@publix/dtp-dto';
import { EditionsDialog } from './editions-dialog';

if (typeof globalThis.PointerEvent === 'undefined') {
  class MockPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.pointerType = params.pointerType ?? '';
      this.isPrimary = params.isPrimary ?? false;
    }
  }
  Object.defineProperty(globalThis, 'PointerEvent', {
    value: MockPointerEvent,
    configurable: true,
    writable: true,
  });
}

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const EDITION_UID = '11111111-1111-4111-8111-111111111111';
const BOOK_UID = '33333333-3333-4333-8333-333333333333';
const DOC_1_UID = '44444444-4444-4444-8444-444444444444';
const DOC_2_UID = '55555555-5555-4555-8555-555555555555';
const DOC_3_UID = '66666666-6666-4666-8666-666666666666';
const DOC_4_UID = '77777777-7777-4777-8777-777777777777';
const COMPOSITION_UID = '88888888-8888-4888-8888-888888888888';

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
  uid: EDITION_UID,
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

const makeDocument = (uid: string, docTitle: string): DocumentResponse => ({
  uid,
  companyUid: 'company-1',
  editionUid: EDITION_UID,
  title: docTitle,
  storageUid: `storage-${uid}`,
  version: 0,
  isLock: false,
  lockUserUid: null,
  lockExpiresAt: null,
  assignedUserUid: null,
  createdUserUid: null,
  updatedUserUid: null,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
});

const document1 = makeDocument(DOC_1_UID, '1면');
const document2 = makeDocument(DOC_2_UID, '2장');
const document3 = makeDocument(DOC_3_UID, '3장');
const document4 = makeDocument(DOC_4_UID, '4장');

const bookSummary: BookSummaryResponse = {
  uid: BOOK_UID,
  companyUid: 'company-1',
  editionUid: EDITION_UID,
  name: '본문 북',
  description: null,
  version: 3,
  styleSourceDocUid: null,
  sourceCompositionUid: null,
  documentCount: 2,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const makeBookDocument = (
  uid: string,
  documentUid: string,
  docTitle: string,
  sortOrder: number,
  overrides: Partial<BookDocumentItemResponse> = {},
): BookDocumentItemResponse => ({
  uid,
  documentUid,
  title: docTitle,
  sourceRef: documentUid,
  sourceSlotUid: null,
  expectedPages: null,
  assignedUserUid: null,
  sortOrder,
  version: 1,
  isLock: false,
  lockUserUid: null,
  lockUserName: null,
  lockExpiresAt: null,
  documentUpdatedAt: '2026-12-22T00:00:00.000Z',
  bookEntryUpdatedAt: '2026-12-22T00:00:00.000Z',
  ...overrides,
});

const bookDetail: BookDetailResponse = {
  uid: BOOK_UID,
  companyUid: 'company-1',
  editionUid: EDITION_UID,
  name: '본문 북',
  description: '설명',
  version: 4,
  styleSourceDocUid: null,
  sourceCompositionUid: null,
  numberingOptions: null,
  syncOptions: null,
  documents: [
    makeBookDocument('bd-2', DOC_2_UID, '2장', 1, {
      isLock: true,
      lockUserUid: 'user-1',
      lockUserName: '김편집',
    }),
    makeBookDocument('bd-1', DOC_1_UID, '1면', 0),
  ],
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const defaultFetchApi = async (endpoint: string): Promise<unknown> => {
  if (endpoint === '/titles/title-1') return title;
  if (endpoint === '/editions?titleUid=title-1&page=1&limit=100') {
    return { items: [edition], total: 1 };
  }
  if (endpoint === `/documents?editionUid=${EDITION_UID}&page=1&limit=100`) {
    return { items: [document1, document2, document3, document4], total: 4 };
  }
  if (endpoint === `/books?editionUid=${EDITION_UID}`) {
    return { items: [bookSummary], total: 1 };
  }
  if (endpoint === `/books/${BOOK_UID}`) {
    return bookDetail;
  }
  if (endpoint === '/users') {
    return { items: [{ uid: 'user-1', name: '김편집' }] };
  }
  if (endpoint === '/document-templates?titleUid=title-1') {
    return { items: [], total: 0 };
  }
  if (endpoint.startsWith('/resources/output-presets')) {
    return { items: [], total: 0 };
  }
  return undefined;
};

type ExtraResult = { handled: true; value?: unknown } | null;

const installFetchMock = (
  extra?: (endpoint: string, init?: RequestInit) => ExtraResult,
): void => {
  mocks.fetchApi.mockImplementation(async (endpoint: string, init?: RequestInit) => {
    const result = extra?.(endpoint, init) ?? null;
    if (result !== null) return result.value;
    return await defaultFetchApi(endpoint);
  });
};

beforeAll(() => {
  installFetchMock();
});

beforeEach(() => {
  installFetchMock();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mocks.fetchApi.mockClear();
});

const openBookTab = async (): Promise<void> => {
  await screen.findAllByText('1판 1쇄');
  fireEvent.click(screen.getByRole('button', { name: '북' }));
  await screen.findByText('본문 북');
};

const selectBook = async (): Promise<void> => {
  fireEvent.click(screen.getByText('본문 북').closest('button')!);
  await screen.findByText('1면');
};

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

    expect(onOpenEditor).toHaveBeenCalledWith(DOC_1_UID);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('omits the duplicate add-document item from the edition context menu', async () => {
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await screen.findAllByText('1판 1쇄');
    fireEvent.contextMenu(screen.getAllByText('1판 1쇄')[0]!);
    expect(await screen.findByRole('menuitem', { name: '정보 수정' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '문서 추가' })).toBeNull();
  });

  it('opens the editor when double-clicking a document row', async () => {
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
    fireEvent.doubleClick(await screen.findByText('1면'));

    expect(onOpenEditor).toHaveBeenCalledWith(DOC_1_UID);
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

  it('switches to the book tab and renders book rows with document count', async () => {
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    expect(screen.getByText('2개 문서')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '문서 추가' })).toBeNull();
    expect(screen.getByRole('button', { name: '북 추가' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '문서' }));
    await screen.findByRole('button', { name: '문서 추가' });
  });

  it('fixes the edition select when adding a document from the right panel', async () => {
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await screen.findAllByText('1판 1쇄');
    fireEvent.click(screen.getByRole('button', { name: '문서 추가' }));
    await screen.findByText('문서 추가', { selector: 'h2, [data-slot="dialog-title"]' });
    const editionTrigger = screen.getByRole('combobox', {
      name: '발행본',
    }) as HTMLButtonElement;
    expect(editionTrigger.disabled).toBe(true);
    expect(editionTrigger.textContent).toContain('1판 1쇄');
  });

  it('loads book detail in sortOrder and opens the editor on double click', async () => {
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

    await openBookTab();
    await selectBook();

    const bookList = screen.getByText('1면').closest('ul')!;
    const rows = within(bookList).getAllByRole('button');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('1면');
    expect(rows[1]?.textContent).toContain('2장');
    expect(screen.getByText('잠금 · 김편집')).toBeTruthy();

    fireEvent.doubleClick(screen.getByText('1면'));
    expect(onOpenEditor).toHaveBeenCalledWith(DOC_1_UID);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('creates a book with trimmed name and omits a blank description', async () => {
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    fireEvent.click(screen.getByRole('button', { name: '북 추가' }));
    await screen.findByText('북 추가', { selector: 'h2, [data-slot="dialog-title"]' });
    const editionTrigger = screen.getByRole('combobox', {
      name: /발행본/,
    }) as HTMLButtonElement;
    expect(editionTrigger.disabled).toBe(true);
    expect(editionTrigger.textContent).toContain('1판 1쇄');
    fireEvent.change(screen.getByLabelText(/북 이름/), { target: { value: ' 새 북 ' } });
    fireEvent.submit(document.getElementById('book-form')!);

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        '/books',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ editionUid: EDITION_UID, name: '새 북' }),
        }),
      );
    });
  });

  it('updates a book with the loaded version and null description when blank', async () => {
    installFetchMock((endpoint, init) => {
      if (endpoint === `/books/${BOOK_UID}` && init?.method === 'PATCH') {
        return { handled: true, value: bookDetail };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    fireEvent.contextMenu(screen.getByText('본문 북'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '정보 수정' }));
    await screen.findByDisplayValue('본문 북');
    fireEvent.change(screen.getByLabelText('설명'), { target: { value: '' } });
    fireEvent.submit(document.getElementById('book-form')!);

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        `/books/${BOOK_UID}`,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ name: '본문 북', description: null, version: 4 }),
        }),
      );
    });
  });

  it('deletes a book after confirmation', async () => {
    installFetchMock((endpoint, init) => {
      if (endpoint === `/books/${BOOK_UID}` && init?.method === 'DELETE') {
        return { handled: true, value: undefined };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    fireEvent.contextMenu(screen.getByText('본문 북'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '삭제' }));
    const alert = await screen.findByRole('alertdialog');
    expect(alert.textContent).toContain('북의 문서 목록 연결만 해제되며 문서 자체는 유지됩니다.');
    fireEvent.click(within(alert).getByRole('button', { name: '삭제' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(`/books/${BOOK_UID}`, {
        method: 'DELETE',
      });
    });
  });

  it('adds existing documents sequentially and reports partial failures', async () => {
    const toastSpy = vi.spyOn(toast, 'add');
    installFetchMock((endpoint, init) => {
      if (endpoint === `/books/${BOOK_UID}/documents` && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { documentUid: string };
        if (body.documentUid === DOC_4_UID) {
          throw new ApiError(499, '이미 북에 속한 문서입니다');
        }
        return { handled: true, value: { uid: 'bd-2' } };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    await selectBook();
    fireEvent.contextMenu(screen.getByText('본문 북'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '북 문서 추가' }));
    const heading = await screen.findByRole('heading', { name: '북 문서 추가' });
    const addDialog = heading.closest('[role="dialog"]') as HTMLElement;
    expect(within(addDialog).queryByText('1면')).toBeNull();
    fireEvent.click(within(addDialog).getByRole('checkbox', { name: '4장' }));
    fireEvent.click(within(addDialog).getByRole('checkbox', { name: '3장' }));
    fireEvent.click(within(addDialog).getByRole('button', { name: '추가' }));

    await waitFor(() => {
      const posts = mocks.fetchApi.mock.calls.filter(
        ([endpoint, init]) =>
          endpoint === `/books/${BOOK_UID}/documents` &&
          (init as RequestInit | undefined)?.method === 'POST',
      );
      expect(posts).toHaveLength(2);
      expect(posts[0]?.[1]).toEqual(
        expect.objectContaining({ body: JSON.stringify({ documentUid: DOC_3_UID }) }),
      );
      expect(posts[1]?.[1]).toEqual(
        expect.objectContaining({ body: JSON.stringify({ documentUid: DOC_4_UID }) }),
      );
      expect(toastSpy).toHaveBeenCalledWith({
        type: 'error',
        description: '1건 추가 · 1건 실패: 이미 북에 속한 문서입니다',
      });
    });
  });

  it('shows expected vs actual page counts from the book document snapshot and cache', async () => {
    const detailWithPages: BookDetailResponse = {
      ...bookDetail,
      documents: [
        makeBookDocument('bd-1', DOC_1_UID, '1면', 0, {
          sourceSlotUid: 'slot-1',
          expectedPages: 12,
          cachedPageRange: {
            startPageLabel: '1',
            endPageLabel: '8',
            pageCount: 8,
            chapterLabel: '1장',
          },
        }),
        makeBookDocument('bd-2', DOC_2_UID, '2장', 1, {
          sourceSlotUid: 'slot-missing',
          expectedPages: null,
          isLock: true,
          lockUserUid: 'user-1',
          lockUserName: '김편집',
        }),
      ],
    };
    installFetchMock((endpoint) => {
      if (endpoint === `/books/${BOOK_UID}`) {
        return { handled: true, value: detailWithPages };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    await selectBook();
    expect(await screen.findByText('예정 12쪽 · 실제 8쪽')).toBeTruthy();
    const row1 = screen.getByText('1면').closest('button')!;
    expect(row1.textContent).toContain('예정 12');
    expect(row1.textContent).toContain('실제 8');
    const row2 = screen.getByText('2장').closest('button')!;
    expect(row2.textContent).toContain('예정 —');
    expect(row2.textContent).toContain('실제 —');
    expect(
      mocks.fetchApi.mock.calls.some(([endpoint]) =>
        String(endpoint).startsWith(`/book-compositions/`),
      ),
    ).toBe(false);
  });

  it('updates expectedPages from the book document context menu', async () => {
    installFetchMock((endpoint, init) => {
      if (
        endpoint === `/books/${BOOK_UID}/documents/${DOC_1_UID}` &&
        init?.method === 'PATCH'
      ) {
        return {
          handled: true,
          value: makeBookDocument('bd-1', DOC_1_UID, '1면', 0, { expectedPages: 18 }),
        };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    await selectBook();
    fireEvent.contextMenu(screen.getByText('1면'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '예정 쪽수 수정' }));
    await screen.findByRole('heading', { name: '예정 쪽수 수정' });
    const input = screen.getByLabelText('예정 쪽수');
    fireEvent.change(input, { target: { value: '18' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        `/books/${BOOK_UID}/documents/${DOC_1_UID}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ expectedPages: 18 }),
        },
      );
    });
  });

  it('removes a document from the book after confirmation', async () => {
    installFetchMock((endpoint, init) => {
      if (
        endpoint === `/books/${BOOK_UID}/documents/${DOC_1_UID}` &&
        init?.method === 'DELETE'
      ) {
        return { handled: true, value: undefined };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    await selectBook();
    fireEvent.contextMenu(screen.getByText('1면'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '북에서 제거' }));
    const alert = await screen.findByRole('alertdialog');
    expect(alert.textContent).toContain(
      '문서 자체는 발행본에 유지되고 북 연결만 해제됩니다.',
    );
    fireEvent.click(within(alert).getByRole('button', { name: '제거' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        `/books/${BOOK_UID}/documents/${DOC_1_UID}`,
        { method: 'DELETE' },
      );
    });
  });

  it('shows assignment badges and unassigns a document from the context menu', async () => {
    const assignedDoc = { ...document1, assignedUserUid: 'user-1' };
    installFetchMock((endpoint, init) => {
      if (endpoint === `/documents?editionUid=${EDITION_UID}&page=1&limit=100`) {
        return {
          handled: true,
          value: { items: [assignedDoc, document2, document3, document4], total: 4 },
        };
      }
      if (endpoint === `/documents/${DOC_1_UID}` && init?.method === 'PATCH') {
        return { handled: true, value: assignedDoc };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await screen.findAllByText('1판 1쇄');
    expect(await screen.findByText('담당 · 김편집')).toBeTruthy();
    fireEvent.contextMenu(screen.getByText('1면'));
    expect(await screen.findByRole('menuitem', { name: '담당 배정' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: '담당 해제' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(`/documents/${DOC_1_UID}`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedUserUid: null }),
      });
    });
  });

  it('assigns a document to a user via the assignment dialog', async () => {
    installFetchMock((endpoint, init) => {
      if (endpoint === `/documents/${DOC_1_UID}` && init?.method === 'PATCH') {
        return { handled: true, value: { ...document1, assignedUserUid: 'user-1' } };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await screen.findAllByText('1판 1쇄');
    fireEvent.contextMenu(screen.getByText('1면'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '담당 배정' }));
    await screen.findByRole('heading', { name: '담당 배정' });
    fireEvent.click(screen.getByLabelText('담당자'));
    fireEvent.click(await screen.findByRole('option', { name: '김편집' }));
    fireEvent.click(screen.getByRole('button', { name: '배정' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(`/documents/${DOC_1_UID}`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedUserUid: 'user-1' }),
      });
    });
  });

  it('omits assignment badges when the user list returns 403', async () => {
    const assignedDoc = { ...document1, assignedUserUid: 'user-1' };
    const toastSpy = vi.spyOn(toast, 'add');
    installFetchMock((endpoint) => {
      if (endpoint === `/documents?editionUid=${EDITION_UID}&page=1&limit=100`) {
        return {
          handled: true,
          value: { items: [assignedDoc, document2, document3, document4], total: 4 },
        };
      }
      if (endpoint === '/users') {
        throw new ApiError(403, 'forbidden');
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await screen.findAllByText('1판 1쇄');
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith('/users');
    });
    expect(screen.queryByText(/담당 ·/)).toBeNull();
    expect(toastSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' }),
    );
  });

  it('shows assignment badges in book tab document rows', async () => {
    const assignedDetail: BookDetailResponse = {
      ...bookDetail,
      documents: bookDetail.documents.map((doc) =>
        doc.documentUid === DOC_1_UID ? { ...doc, assignedUserUid: 'user-1' } : doc,
      ),
    };
    installFetchMock((endpoint) => {
      if (endpoint === `/books/${BOOK_UID}`) {
        return {
          handled: true,
          value: assignedDetail,
        };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    await selectBook();
    expect(await screen.findByText('담당 · 김편집')).toBeTruthy();
  });

  it('hides the reorder menu for books without a source composition', async () => {
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    fireEvent.contextMenu(screen.getByText('본문 북'));
    expect(await screen.findByRole('menuitem', { name: '정보 수정' })).toBeTruthy();
    expect(
      screen.queryByRole('menuitem', { name: '북 구성 순서로 재정렬' }),
    ).toBeNull();
  });

  it('previews and applies the template order through the existing reorder API', async () => {
    const reorderedDetail: BookDetailResponse = {
      ...bookDetail,
      sourceCompositionUid: COMPOSITION_UID,
      documents: [
        makeBookDocument('bd-2', DOC_2_UID, '2장', 1, { sourceSlotUid: 'slot-2' }),
        makeBookDocument('bd-1', DOC_1_UID, '1면', 0, { sourceSlotUid: 'slot-1' }),
      ],
    };
    const summaryWithSource: BookSummaryResponse = {
      ...bookSummary,
      sourceCompositionUid: COMPOSITION_UID,
    };
    const compositionResponse = {
      uid: COMPOSITION_UID,
      items: [
        { uid: 'slot-2', sortOrder: 0, expectedPages: null },
        { uid: 'slot-1', sortOrder: 1, expectedPages: null },
      ],
    };
    installFetchMock((endpoint, init) => {
      if (endpoint === `/books?editionUid=${EDITION_UID}`) {
        return { handled: true, value: { items: [summaryWithSource], total: 1 } };
      }
      if (endpoint === `/books/${BOOK_UID}` && init?.method === 'PATCH') {
        return { handled: true, value: reorderedDetail };
      }
      if (endpoint === `/books/${BOOK_UID}`) {
        return { handled: true, value: reorderedDetail };
      }
      if (endpoint === `/books/${BOOK_UID}/documents/reorder` && init?.method === 'PATCH') {
        return { handled: true, value: reorderedDetail };
      }
      if (endpoint === `/book-compositions/${COMPOSITION_UID}`) {
        return { handled: true, value: compositionResponse };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    await selectBook();
    fireEvent.contextMenu(screen.getByText('본문 북'));
    fireEvent.click(
      await screen.findByRole('menuitem', { name: '북 구성 순서로 재정렬' }),
    );
    await screen.findByRole('heading', { name: '북 구성 순서 재적용' });
    expect(screen.getAllByText('이동').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(
        `/books/${BOOK_UID}/documents/reorder`,
        {
          method: 'PATCH',
          body: JSON.stringify({ orderedDocUids: [DOC_2_UID, DOC_1_UID] }),
        },
      );
    });
    const detailGets = mocks.fetchApi.mock.calls.filter(
      ([endpoint, init]) =>
        endpoint === `/books/${BOOK_UID}` &&
        (init as RequestInit | undefined)?.method === undefined,
    );
    await waitFor(() => {
      expect(detailGets.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('notifies without opening the preview when the order already matches the template', async () => {
    const toastSpy = vi.spyOn(toast, 'add');
    const matchingDetail: BookDetailResponse = {
      ...bookDetail,
      sourceCompositionUid: COMPOSITION_UID,
      documents: [
        makeBookDocument('bd-1', DOC_1_UID, '1면', 0, { sourceSlotUid: 'slot-1' }),
        makeBookDocument('bd-2', DOC_2_UID, '2장', 1, { sourceSlotUid: 'slot-2' }),
      ],
    };
    const summaryWithSource: BookSummaryResponse = {
      ...bookSummary,
      sourceCompositionUid: COMPOSITION_UID,
    };
    installFetchMock((endpoint) => {
      if (endpoint === `/books?editionUid=${EDITION_UID}`) {
        return { handled: true, value: { items: [summaryWithSource], total: 1 } };
      }
      if (endpoint === `/books/${BOOK_UID}`) {
        return { handled: true, value: matchingDetail };
      }
      if (endpoint === `/book-compositions/${COMPOSITION_UID}`) {
        return {
          handled: true,
          value: {
            uid: COMPOSITION_UID,
            items: [
              { uid: 'slot-1', sortOrder: 0, expectedPages: null },
              { uid: 'slot-2', sortOrder: 1, expectedPages: null },
            ],
          },
        };
      }
      return null;
    });
    render(
      <EditionsDialog
        open
        onOpenChange={vi.fn()}
        titleUid="title-1"
        onOpenEditor={vi.fn()}
      />,
    );

    await openBookTab();
    await selectBook();
    fireEvent.contextMenu(screen.getByText('본문 북'));
    fireEvent.click(
      await screen.findByRole('menuitem', { name: '북 구성 순서로 재정렬' }),
    );

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith({
        type: 'info',
        description: '이미 북 구성 순서와 같습니다.',
      });
    });
    expect(screen.queryByRole('heading', { name: '북 구성 순서 재적용' })).toBeNull();
  });
});
