import { ApiError } from '@publix/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const { collectEditionBookSyncDrift } = await import('./edition-book-drift');

type DocFixture = {
  title: string;
  sourceRef?: string;
};

const makeDetail = (
  uid: string,
  name: string,
  docs: readonly DocFixture[],
  overrides: Record<string, unknown> = {},
) => ({
  uid,
  companyUid: 'c1',
  editionUid: 'edition-1',
  name,
  description: null,
  version: 1,
  styleSourceDocUid: docs[0]?.sourceRef ?? docs[0]?.title ?? null,
  numberingOptions: null,
  syncOptions: null,
  documents: docs.map((doc, index) => ({
    uid: `${uid}-bd-${index}`,
    documentUid: doc.title,
    title: doc.title,
    sourceRef: doc.sourceRef ?? doc.title,
    sortOrder: index,
    version: 1,
    isLock: false,
    lockUserUid: null,
    lockUserName: null,
    lockExpiresAt: null,
    documentContentUpdatedAt: null,
    numberingRefreshedAt: null,
  })),
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  ...overrides,
});

const summaryOf = (uid: string, name: string) => ({
  uid,
  companyUid: 'c1',
  editionUid: 'edition-1',
  name,
  description: null,
  version: 1,
  styleSourceDocUid: null,
  documentCount: 2,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
});

const docData = (id: string, styles: readonly Record<string, unknown>[]): Record<string, unknown> => ({
  id,
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles,
});

const style = (name: string, fontSize: number) => ({
  name,
  textStyle: { fontSize },
  paragraphStyle: {},
});

type MockOptions = {
  books: readonly { summary: ReturnType<typeof summaryOf>; detail: ReturnType<typeof makeDetail> }[];
  contents: ReadonlyMap<string, Record<string, unknown> | Error>;
};

const installMock = (options: MockOptions): void => {
  mocks.fetchApi.mockImplementation(async (endpoint: string) => {
    if (endpoint.startsWith('/books?')) {
      const items = options.books.map((book) => book.summary);
      return { items, total: items.length };
    }
    if (endpoint.startsWith('/books/')) {
      const bookUid = endpoint.slice('/books/'.length);
      return options.books.find((book) => book.detail.uid === bookUid)?.detail;
    }
    if (endpoint.startsWith('/documents/') && endpoint.endsWith('/content')) {
      const docUid = decodeURIComponent(
        endpoint.slice('/documents/'.length, -'/content'.length),
      );
      const content = options.contents.get(docUid);
      if (content === undefined) return undefined;
      if (content instanceof Error) throw content;
      return { data: content, version: 1 };
    }
    return undefined;
  });
};

const sourceDoc = docData('d1', [style('본문', 4)]);
const cleanTargetDoc = docData('d2', [style('본문', 4)]);
const driftedTargetDoc = docData('d2', []);

beforeEach(() => {
  mocks.fetchApi.mockReset();
});

describe('collectEditionBookSyncDrift', () => {
  it('collects a drifted target document line and count', async () => {
    const detail = makeDetail('book-1', '본문 북', [
      { title: '1장' },
      { title: '2장' },
    ]);
    installMock({
      books: [{ summary: summaryOf('book-1', '본문 북'), detail }],
      contents: new Map<string, Record<string, unknown> | Error>([
        ['1장', sourceDoc],
        ['2장', driftedTargetDoc],
      ]),
    });

    const summary = await collectEditionBookSyncDrift('edition-1');
    expect(mocks.fetchApi).toHaveBeenCalledWith('/books?editionUid=edition-1');
    expect(summary.driftedCount).toBe(1);
    expect(summary.books).toHaveLength(1);
    expect(summary.books[0]?.bookName).toBe('본문 북');
    const line = summary.books[0]?.lines[0];
    expect(line?.documentTitle).toBe('2장');
    expect(line?.items).toEqual([
      { category: 'paragraphStyles', kind: 'added', key: '본문' },
    ]);
  });

  it('aggregates drift across multiple books in list order', async () => {
    const detailA = makeDetail('book-a', '북 A', [{ title: 'a1' }, { title: 'a2' }]);
    const detailB = makeDetail('book-b', '북 B', [{ title: 'b1' }, { title: 'b2' }]);
    installMock({
      books: [
        { summary: summaryOf('book-a', '북 A'), detail: detailA },
        { summary: summaryOf('book-b', '북 B'), detail: detailB },
      ],
      contents: new Map<string, Record<string, unknown> | Error>([
        ['a1', sourceDoc],
        ['a2', driftedTargetDoc],
        ['b1', sourceDoc],
        ['b2', driftedTargetDoc],
      ]),
    });

    const summary = await collectEditionBookSyncDrift('edition-1');
    expect(summary.books.map((book) => book.bookName)).toEqual(['북 A', '북 B']);
    expect(summary.driftedCount).toBe(2);
  });

  it('returns an empty summary when there is no drift or the source content is missing', async () => {
    const detail = makeDetail('book-1', '본문 북', [{ title: '1장' }, { title: '2장' }]);
    installMock({
      books: [{ summary: summaryOf('book-1', '본문 북'), detail }],
      contents: new Map<string, Record<string, unknown> | Error>([
        ['1장', sourceDoc],
        ['2장', cleanTargetDoc],
      ]),
    });
    await expect(collectEditionBookSyncDrift('edition-1')).resolves.toEqual({
      books: [],
      driftedCount: 0,
    });

    installMock({
      books: [{ summary: summaryOf('book-1', '본문 북'), detail }],
      contents: new Map<string, Record<string, unknown> | Error>([
        ['1장', new ApiError(404, 'not found', {}, 'NOT_FOUND')],
        ['2장', driftedTargetDoc],
      ]),
    });
    await expect(collectEditionBookSyncDrift('edition-1')).resolves.toEqual({
      books: [],
      driftedCount: 0,
    });
  });

  it('returns an empty summary when the edition has no books', async () => {
    installMock({ books: [], contents: new Map() });
    await expect(collectEditionBookSyncDrift('edition-1')).resolves.toEqual({
      books: [],
      driftedCount: 0,
    });
  });

  it('excludes categories disabled by book syncOptions', async () => {
    const detail = makeDetail(
      'book-1',
      '본문 북',
      [{ title: '1장' }, { title: '2장' }],
      { syncOptions: { paragraphStyles: false } },
    );
    const targetWithColorDrift = {
      ...docData('2장', []),
      colors: { Red: { c: 0, m: 255, y: 255, k: 0 } },
    };
    const sourceWithColor = {
      ...sourceDoc,
      colors: { Red: { c: 0, m: 0, y: 0, k: 100 } },
    };
    installMock({
      books: [{ summary: summaryOf('book-1', '본문 북'), detail }],
      contents: new Map<string, Record<string, unknown> | Error>([
        ['1장', sourceWithColor],
        ['2장', targetWithColorDrift],
      ]),
    });

    const summary = await collectEditionBookSyncDrift('edition-1');
    expect(summary.driftedCount).toBe(1);
    const categories = summary.books[0]?.lines[0]?.items.map((item) => item.category);
    expect(categories).not.toContain('paragraphStyles');
    expect(categories).toContain('colors');
  });

  it('skips target documents whose content fails to load', async () => {
    const detail = makeDetail('book-1', '본문 북', [
      { title: '1장' },
      { title: '2장' },
      { title: '3장' },
    ]);
    installMock({
      books: [{ summary: summaryOf('book-1', '본문 북'), detail }],
      contents: new Map<string, Record<string, unknown> | Error>([
        ['1장', sourceDoc],
        ['2장', driftedTargetDoc],
        ['3장', new Error('boom')],
      ]),
    });

    const summary = await collectEditionBookSyncDrift('edition-1');
    expect(summary.driftedCount).toBe(1);
    expect(summary.books[0]?.lines[0]?.documentTitle).toBe('2장');
  });
});
