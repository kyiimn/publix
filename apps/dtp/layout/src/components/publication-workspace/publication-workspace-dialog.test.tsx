import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@publix/core';
import type {
  EditionResponse,
  WorkspaceBookResponse,
  WorkspaceDocumentResponse,
  WorkspaceEditionResponse,
  WorkspaceTreeResponse,
} from '@publix/dtp-dto';
import { PublicationWorkspaceDialog } from './publication-workspace-dialog';

if (typeof globalThis.PointerEvent === 'undefined') {
  Object.defineProperty(globalThis, 'PointerEvent', {
    value: class extends MouseEvent {},
    configurable: true,
  });
}

const mocks = vi.hoisted(() => ({ fetchApi: vi.fn() }));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));

const CREATED = '2026-12-01T00:00:00.000Z';

const edition: EditionResponse = {
  uid: 'edition-1',
  companyUid: 'company-1',
  titleUid: 'title-1',
  name: '초판 1쇄',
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
  createdAt: CREATED,
  updatedAt: CREATED,
};

const makeDocument = (
  uid: string,
  title: string,
  extra: Partial<WorkspaceDocumentResponse> = {},
): WorkspaceDocumentResponse => ({
  uid,
  companyUid: 'company-1',
  editionUid: edition.uid,
  title,
  storageUid: uid,
  version: 1,
  isLock: false,
  lockUserUid: null,
  lockExpiresAt: null,
  assignedUserUid: null,
  createdUserUid: null,
  updatedUserUid: null,
  createdAt: CREATED,
  updatedAt: CREATED,
  assignedUserName: null,
  lockUserName: null,
  updatedUserName: null,
  latestOutput: null,
  ...extra,
});

const book: WorkspaceBookResponse = {
  uid: 'book-1',
  companyUid: 'company-1',
  editionUid: edition.uid,
  name: '본문',
  description: null,
  version: 1,
  styleSourceDocUid: 'doc-1',
  sourceCompositionUid: null,
  documentCount: 2,
  createdAt: CREATED,
  updatedAt: CREATED,
  sourceCompositionName: null,
  latestOutput: null,
  entries: [
    {
      uid: 'entry-1',
      documentUid: 'doc-1',
      sourceSlotUid: null,
      sortOrder: 0,
      expectedPages: 12,
      pageRange: { startPageLabel: '1', endPageLabel: '8', pageCount: 8, chapterLabel: '' },
    },
    {
      uid: 'entry-2',
      documentUid: 'doc-2',
      sourceSlotUid: null,
      sortOrder: 1,
      expectedPages: 24,
      pageRange: null,
    },
  ],
};

const editionView: WorkspaceEditionResponse = {
  edition,
  permissions: { edit: true, editBlockedBy: null, forceUnlock: false },
  books: [book],
  documents: [
    makeDocument('doc-1', '1장 가로수', {
      assignedUserUid: 'user-1',
      assignedUserName: '최민지',
      isLock: true,
      lockUserUid: 'user-2',
      lockUserName: '박준호',
    }),
    makeDocument('doc-2', '2장 공원'),
    makeDocument('doc-3', '표지'),
  ],
};

const tree: WorkspaceTreeResponse = {
  titles: [
    {
      uid: 'title-1',
      companyUid: 'company-1',
      publicationType: 'BOOK',
      name: '도시의 나무',
      subtitle: null,
      imprint: null,
      series: null,
      authorsJson: null,
      issn: null,
      onixMetadata: null,
      sort: 0,
      isUse: true,
      createdAt: CREATED,
      updatedAt: CREATED,
      editions: [{ ...edition, documentCount: 3, editingCount: 1, unassignedCount: 2 }],
    },
  ],
  myDocumentCount: 0,
  editingDocumentCount: 1,
};

type Handler = (endpoint: string, init?: RequestInit) => unknown;

/** Installs API responses; `override` wins when it returns something other than `undefined`. */
const installApi = (view: WorkspaceEditionResponse = editionView, override?: Handler): void => {
  mocks.fetchApi.mockImplementation(async (endpoint: string, init?: RequestInit) => {
    const overridden = override?.(endpoint, init);
    if (overridden !== undefined) return overridden;
    if (init?.method !== undefined) return undefined;
    if (endpoint === '/workspace/tree') return tree;
    if (endpoint === '/workspace/editions/edition-1') return view;
    if (endpoint === '/users') return { items: [{ uid: 'user-1', name: '최민지' }] };
    return { items: [], total: 0 };
  });
};

const renderDialog = (): {
  onOpenDocument: ReturnType<typeof vi.fn>;
  onOpenChange: ReturnType<typeof vi.fn>;
} => {
  const onOpenDocument = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <PublicationWorkspaceDialog
      open
      onOpenChange={onOpenChange}
      onOpenDocument={onOpenDocument}
      onOpenTemplate={vi.fn()}
    />,
  );
  return { onOpenDocument, onOpenChange };
};

const findRow = async (title: string): Promise<HTMLElement> => {
  const pane = await screen.findByRole('region', { name: '발행본 문서' });
  return within(pane).getByText(title).closest('tr')!;
};

/** Opens the context menu of the row showing `text` and returns the named item. */
const findCommand = async (text: string, name: string): Promise<HTMLElement> => {
  fireEvent.contextMenu(await findRow(text));
  return screen.findByRole('menuitem', { name });
};

const isDisabled = (item: HTMLElement): boolean => item.getAttribute('aria-disabled') === 'true';

const expectSent = async (endpoint: string, method: string, body?: unknown): Promise<void> => {
  await waitFor(() => {
    expect(mocks.fetchApi).toHaveBeenCalledWith(endpoint, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  });
};

beforeEach(() => {
  mocks.fetchApi.mockReset();
  installApi();
});

afterEach(() => {
  cleanup();
});

describe('PublicationWorkspaceDialog', () => {
  it('groups documents by book and shows who edits and who is assigned', async () => {
    renderDialog();
    const row = await findRow('1장 가로수');
    expect(row.textContent).toContain('편집 중');
    expect(row.textContent).toContain('박준호');
    expect(row.textContent).toContain('최민지');
    expect(row.textContent).toContain('1–8');
    expect(row.textContent).toContain('8 / 12');

    const uncomputed = await findRow('2장 공원');
    expect(uncomputed.textContent).toContain('미계산');
    expect(uncomputed.textContent).toContain('— / 24');
    expect(uncomputed.textContent).toContain('대기');
    expect(uncomputed.textContent).toContain('미배정');

    const bookGroup = row.closest('tbody')!;
    expect(within(bookGroup).getByText(/8 \/ 36쪽 · 미계산 1/)).toBeTruthy();
    expect(within(bookGroup).queryByText('표지')).toBeNull();
    const looseGroup = (await findRow('표지')).closest('tbody')!;
    expect(within(looseGroup).getByText('북에 없는 문서')).toBeTruthy();
  });

  it('shows names even when the user list is forbidden, but disables assigning', async () => {
    installApi(editionView, (endpoint) => {
      if (endpoint === '/users') throw new ApiError(403, 'forbidden');
      return undefined;
    });
    renderDialog();
    expect((await findRow('1장 가로수')).textContent).toContain('최민지');
    expect(isDisabled(await findCommand('1장 가로수', '담당 변경'))).toBe(true);
  });

  it('lists every document once with its book in the flat list', async () => {
    renderDialog();
    await findRow('표지');
    fireEvent.click(screen.getByRole('tab', { name: '전체 문서' }));
    const row = await findRow('2장 공원');
    expect(row.textContent).toContain('본문');
    expect(row.closest('tbody')!.querySelectorAll('tr')).toHaveLength(3);
    expect(screen.queryByText('북에 없는 문서')).toBeNull();
  });

  it('shows edition, book and document details without a side panel', async () => {
    installApi({
      ...editionView,
      edition: { ...edition, trimWidthMm: 152, trimHeightMm: 225, printRun: 3000 },
      books: [{ ...book, description: '본책', sourceCompositionName: '단행본 기본' }],
    });
    renderDialog();
    const pane = await screen.findByRole('region', { name: '발행본 문서' });
    expect(pane.textContent).toContain('판형 152 × 225mm');
    expect(pane.textContent).toContain('발행 부수 3,000');
    const bookRow = await findRow('본문');
    expect(bookRow.textContent).toContain('북 구성 단행본 기본');
    expect(bookRow.textContent).toContain('본책');
    expect((await findRow('1장 가로수')).textContent).toContain('스타일 소스');
    expect((await findRow('1장 가로수')).textContent).toContain('v1');
  });

  it('opens the editor on double click and from the context menu', async () => {
    const { onOpenDocument, onOpenChange } = renderDialog();
    fireEvent.doubleClick(await findRow('2장 공원'));
    expect(onOpenDocument).toHaveBeenLastCalledWith('doc-2');
    fireEvent.click(await findCommand('표지', '편집기 열기'));
    expect(onOpenDocument).toHaveBeenLastCalledWith('doc-3');
    // Closing navigates to `/` on the edition route and would override the editor navigation.
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('closes from the footer button', async () => {
    const { onOpenChange } = renderDialog();
    await findRow('표지');
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it('assigns a document and refreshes the view', async () => {
    renderDialog();
    await waitFor(() => expect(mocks.fetchApi).toHaveBeenCalledWith('/users'));
    fireEvent.click(await findCommand('2장 공원', '담당 배정'));
    fireEvent.click(await screen.findByLabelText('담당자'));
    fireEvent.click(await screen.findByRole('option', { name: '최민지' }));
    mocks.fetchApi.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '배정' }));
    await expectSent('/documents/doc-2', 'PATCH', { assignedUserUid: 'user-1' });
    await waitFor(() =>
      expect(mocks.fetchApi).toHaveBeenCalledWith('/workspace/editions/edition-1'),
    );
  });

  it('reorders by command and by drag, and disables moves at the edges', async () => {
    renderDialog();
    const up = await findCommand('2장 공원', '위로 이동');
    expect(isDisabled(screen.getByRole('menuitem', { name: '아래로 이동' }))).toBe(true);
    fireEvent.click(up);
    await expectSent('/books/book-1/documents/reorder', 'PATCH', {
      orderedDocUids: ['doc-2', 'doc-1'],
    });

    mocks.fetchApi.mockClear();
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(await findRow('1장 가로수'), { dataTransfer });
    fireEvent.dragOver(await findRow('2장 공원'), { dataTransfer });
    fireEvent.drop(await findRow('2장 공원'), { dataTransfer });
    await expectSent('/books/book-1/documents/reorder', 'PATCH', {
      orderedDocUids: ['doc-2', 'doc-1'],
    });
  });

  it('adds an unlinked document to a book by dropping it', async () => {
    renderDialog();
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(await findRow('표지'), { dataTransfer });
    fireEvent.drop(await findRow('본문'), { dataTransfer });
    await expectSent('/books/book-1/documents', 'POST', { documentUid: 'doc-3' });
  });

  it('removes a document from its book after confirmation via the context menu', async () => {
    renderDialog();
    fireEvent.contextMenu(await findRow('1장 가로수'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '북에서 제거' }));
    const alert = await screen.findByRole('alertdialog');
    fireEvent.click(within(alert).getByRole('button', { name: '제거' }));
    await expectSent('/books/book-1/documents/doc-1', 'DELETE');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('keeps the confirmation open with the error when deletion fails', async () => {
    installApi(editionView, (_endpoint, init) => {
      if (init?.method === 'DELETE') throw new ApiError(409, 'in use');
      return undefined;
    });
    renderDialog();
    fireEvent.click(await findCommand('본문', '삭제'));
    const alert = await screen.findByRole('alertdialog');
    fireEvent.click(within(alert).getByRole('button', { name: '삭제' }));
    expect((await within(alert).findByRole('alert')).textContent).not.toBe('');
  });

  it('blocks structural changes outside DRAFT and explains why', async () => {
    installApi({
      ...editionView,
      edition: { ...edition, status: 'IN_REVIEW' },
      permissions: { edit: false, editBlockedBy: 'STATUS', forceUnlock: false },
    });
    renderDialog();
    const row = await findRow('1장 가로수');
    expect(row.draggable).toBe(false);
    const addBook = screen.getByRole('button', { name: '북 추가' }) as HTMLButtonElement;
    expect(addBook.disabled).toBe(true);
    expect(screen.getByText('초안 상태의 발행본만 수정할 수 있습니다.')).toBeTruthy();
    expect(isDisabled(await findCommand('1장 가로수', '북에서 제거'))).toBe(true);
  });

  it('offers force unlock only with permission and sends the reason', async () => {
    renderDialog();
    await findCommand('1장 가로수', '편집기 열기');
    expect(screen.queryByRole('menuitem', { name: '잠금 강제 해제' })).toBeNull();
    cleanup();

    installApi({ ...editionView, permissions: { ...editionView.permissions, forceUnlock: true } });
    renderDialog();
    fireEvent.click(await findCommand('1장 가로수', '잠금 강제 해제'));
    fireEvent.change(await screen.findByLabelText('해제 사유 (선택)'), {
      target: { value: 'left' },
    });
    fireEvent.click(screen.getByRole('button', { name: '강제 해제' }));
    await expectSent('/documents/doc-1/lock?force=true&reason=left', 'DELETE');
  });

  it('searches documents and returns to the edition when a tree item is picked', async () => {
    const hit = {
      ...makeDocument('doc-2', '2장 공원'),
      editionName: edition.name,
      titleUid: 'title-1',
      titleName: '도시의 나무',
    };
    installApi(editionView, (endpoint) =>
      endpoint.startsWith('/workspace/documents?view=search')
        ? { items: [hit], total: 1 }
        : undefined,
    );
    renderDialog();
    await findRow('표지');
    const input = screen.getByPlaceholderText('출판물, 발행본, 문서명으로 검색...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '도시' } });
    const results = await screen.findByRole('region', { name: '"도시" 문서 검색 결과' });
    fireEvent.contextMenu(await within(results).findByText('2장 공원'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '발행본에서 보기' }));
    await findRow('표지');
    expect(input.value).toBe('');
  });

  it('shows the load error inline', async () => {
    installApi(editionView, (endpoint) => {
      if (endpoint === '/workspace/tree') throw new Error('offline');
      return undefined;
    });
    renderDialog();
    expect((await screen.findByRole('alert')).textContent).toBe('출판물을 불러올 수 없습니다.');
  });
});
