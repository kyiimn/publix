import { describe, expect, it, vi } from 'vitest';
import type {
  BookData,
  BookDocumentEntry,
  DocumentData,
  ListCounterState,
} from 'layout-element/react';
import type { BookHostAdapter } from '../contexts/book-context';
import {
  refreshBookNumbering,
  type RefreshBookNumberingContext,
} from './refresh-book-numbering';

const makeDoc = (id: string, pageCount: number): DocumentData => ({
  id,
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  pages: Array.from({ length: pageCount }, (_, i) => ({
    id: `${id}-p${i}`,
    width: 100,
    height: 100,
    columns: 1,
    gap: 0,
    paragraphStyle: {},
    textStyle: {},
    children: [],
  })),
});

const makeFootnoteDoc = (id: string, pageCount: number): DocumentData => ({
  ...makeDoc(id, pageCount),
  footnoteOptions: {
    numberingStyle: 'arabic',
    startAt: 1,
    restartEvery: 'none',
    showPrefixSuffixIn: 'none',
    referencePosition: 'superscript',
    hangingIndent: false,
    separator: '\uE000',
    spanFootnotesAcrossColumns: true,
    minGapBeforeFirstFootnoteMm: 2,
    spaceBetweenFootnotesMm: 1,
    placeEndOfStoryAtBottom: false,
    allowSplitFootnotes: true,
    ruleAbove: {
      enabled: true,
      weightMm: 0.25,
      style: 'solid',
      color: 'black',
      widthMm: 30,
      leftIndentMm: 0,
      offsetMm: 1,
    },
    continuationRuleAbove: {
      enabled: true,
      weightMm: 0.25,
      style: 'solid',
      color: 'black',
      widthMm: 60,
      leftIndentMm: 0,
      offsetMm: 1,
    },
    continueAcrossBook: true,
  },
  footnotes: [{ id: `${id}-fn1`, content: 'body' }],
});

const makeContext = (
  book: BookData,
  docs: Map<string, DocumentData>,
  overrides: Partial<RefreshBookNumberingContext> = {},
): {
  ctx: RefreshBookNumberingContext;
  adapter: BookHostAdapter;
  saveBook: ReturnType<typeof vi.fn>;
  notifyChanged: ReturnType<typeof vi.fn>;
  notifyNumberingChanged: ReturnType<typeof vi.fn>;
} => {
  const adapter: BookHostAdapter = {
    book,
    activeDocumentId: null,
    loadDocument: vi.fn(async (id: string) => docs.get(id) ?? null),
    saveDocument: vi.fn(async () => undefined),
    saveBook: vi.fn(async () => undefined),
    openDocument: vi.fn(async () => undefined),
    markDocumentsRefreshed: vi.fn(async () => undefined),
    getDocumentVersion: () => 1,
  };
  const saveBook = vi.fn(async (next: BookData) => {
    adapter.book = next;
  });
  const notifyChanged = vi.fn();
  const notifyNumberingChanged = vi.fn();
  return {
    ctx: {
      adapter,
      activeDocumentId: null,
      saveBook,
      notifyChanged,
      notifyNumberingChanged,
      ...overrides,
    },
    adapter,
    saveBook,
    notifyChanged,
    notifyNumberingChanged,
  };
};

describe('refreshBookNumbering', () => {
  it('page-section updates only cachedPageRange with engine labels, roman format and blank page marker', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        {
          id: 'd1',
          title: 'D1',
          sourceRef: 'd1',
          cachedListSeeds: { ol: { counters: [9], levelTypes: ['decimal'], prevLevel: 0 } },
        },
        {
          id: 'd2',
          title: 'D2',
          sourceRef: 'd2',
          numbering: { pageNumberFormat: 'lower-roman' },
        },
      ],
      numberingOptions: { pageOrder: 'continue-on-next-even', insertBlankPage: true },
    };
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1', 2)],
      ['d2', makeDoc('d2', 2)],
    ]);
    const { ctx, adapter, saveBook, notifyChanged, notifyNumberingChanged } = makeContext(
      book,
      docs,
    );

    const result = await refreshBookNumbering(book, ctx, 'page-section');
    expect(result.updatedDocumentIds).toEqual(['d1', 'd2']);
    expect(saveBook).toHaveBeenCalledTimes(1);
    const saved = saveBook.mock.calls[0]?.[0] as BookData;
    expect(saved.documents[0]?.cachedPageRange).toEqual({
      startPageLabel: '1',
      endPageLabel: '2',
      pageCount: 2,
      chapterLabel: '1',
      blankPageInserted: true,
    });
    expect(saved.documents[1]?.cachedPageRange).toEqual({
      startPageLabel: 'iv',
      endPageLabel: 'v',
      pageCount: 2,
      chapterLabel: '2',
    });
    expect(saved.documents[0]?.cachedListSeeds).toEqual({
      ol: { counters: [9], levelTypes: ['decimal'], prevLevel: 0 },
    });
    expect(saved.documents[1]?.cachedListSeeds).toBeUndefined();
    expect(notifyNumberingChanged).toHaveBeenCalledTimes(1);
    expect(notifyChanged).toHaveBeenCalledTimes(1);
    const mark = adapter.markDocumentsRefreshed as ReturnType<typeof vi.fn>;
    expect(saveBook.mock.invocationCallOrder[0]).toBeLessThan(
      mark.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  it('chapter-paragraph updates only seeds, prefers live active seeds and passes seeds through following docs', async () => {
    const cachedRange: NonNullable<BookDocumentEntry['cachedPageRange']> = {
      startPageLabel: '1',
      endPageLabel: '3',
      pageCount: 3,
      chapterLabel: '1',
    };
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1', cachedPageRange: cachedRange },
        { id: 'd2', title: 'D2', sourceRef: 'd2', cachedPageRange: cachedRange },
        { id: 'd3', title: 'D3', sourceRef: 'd3', cachedPageRange: cachedRange },
      ],
    };
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1', 3)],
      ['d2', makeFootnoteDoc('d2', 3)],
      ['d3', makeDoc('d3', 3)],
    ]);
    const liveListSeeds: ReadonlyMap<string, ListCounterState> = new Map([
      ['ol', { counters: [4], levelTypes: ['decimal'], prevLevel: 0 }],
    ]);
    const { ctx, saveBook } = makeContext(book, docs, {
      activeDocumentId: 'd2',
      getActiveNamedListStates: () => liveListSeeds,
      getActiveNoteSeeds: () => ({ footnote: 6, endnote: 1 }),
    });

    const result = await refreshBookNumbering(book, ctx, 'chapter-paragraph');
    expect(result.updatedDocumentIds).toEqual(['d2', 'd3']);
    const saved = saveBook.mock.calls[0]?.[0] as BookData;
    expect(saved.documents[0]?.cachedPageRange).toEqual(cachedRange);
    expect(saved.documents[0]?.cachedListSeeds).toBeUndefined();
    expect(saved.documents[1]?.cachedPageRange).toEqual(cachedRange);
    expect(saved.documents[1]?.cachedListSeeds).toEqual({
      ol: { counters: [4], levelTypes: ['decimal'], prevLevel: 0 },
    });
    expect(saved.documents[1]?.cachedNoteSeeds).toEqual({ footnote: 6, endnote: 1 });
    expect(saved.documents[2]?.cachedPageRange).toEqual(cachedRange);
    expect(saved.documents[2]?.cachedListSeeds).toEqual({
      ol: { counters: [4], levelTypes: ['decimal'], prevLevel: 0 },
    });
    expect(saved.documents[2]?.cachedNoteSeeds).toEqual({ footnote: 6, endnote: 1 });
  });

  it('all updates both page ranges and seeds', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1', 2)],
      ['d2', makeFootnoteDoc('d2', 1)],
    ]);
    const { ctx, saveBook } = makeContext(book, docs, {
      activeDocumentId: 'd2',
      getActiveNoteSeeds: () => ({ footnote: 3 }),
    });
    const result = await refreshBookNumbering(book, ctx, 'all');
    expect(result.updatedDocumentIds).toEqual(['d1', 'd2']);
    const saved = saveBook.mock.calls[0]?.[0] as BookData;
    expect(saved.documents[0]?.cachedPageRange?.startPageLabel).toBe('1');
    expect(saved.documents[0]?.cachedPageRange?.endPageLabel).toBe('2');
    expect(saved.documents[1]?.cachedPageRange?.startPageLabel).toBe('3');
    expect(saved.documents[1]?.cachedNoteSeeds).toEqual({ footnote: 3, endnote: 1 });
  });

  it('marks loaded documents with their read versions even without value changes', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        {
          id: 'd1',
          title: 'D1',
          sourceRef: 'd1',
          cachedPageRange: {
            startPageLabel: '1',
            endPageLabel: '2',
            pageCount: 2,
            chapterLabel: '1',
          },
        },
        {
          id: 'd2',
          title: 'D2',
          sourceRef: 'd2',
          cachedPageRange: {
            startPageLabel: '3',
            endPageLabel: '4',
            pageCount: 2,
            chapterLabel: '2',
          },
        },
      ],
    };
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1', 2)],
      ['d2', makeDoc('d2', 2)],
    ]);
    const { ctx, adapter, saveBook } = makeContext(book, docs);
    const result = await refreshBookNumbering(book, ctx, 'page-section');
    expect(result.updatedDocumentIds).toEqual([]);
    expect(saveBook).not.toHaveBeenCalled();
    const mark = adapter.markDocumentsRefreshed as ReturnType<typeof vi.fn>;
    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith([
      { documentId: 'd1', version: 1 },
      { documentId: 'd2', version: 1 },
    ]);
  });

  it('excludes missing documents from marking', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
        { id: 'd3', title: 'D3', sourceRef: 'd3' },
      ],
    };
    const docs = new Map<string, DocumentData>([['d1', makeDoc('d1', 1)]]);
    const { ctx, adapter } = makeContext(book, docs);
    (adapter.loadDocument as ReturnType<typeof vi.fn>).mockImplementation(async (id: string) => {
      if (id === 'd2') return null;
      if (id === 'd3') throw new Error('load failed');
      return docs.get(id) ?? null;
    });
    const result = await refreshBookNumbering(book, ctx, 'page-section');
    expect(result.missingDocumentIds).toEqual(['d2', 'd3']);
    const mark = adapter.markDocumentsRefreshed as ReturnType<typeof vi.fn>;
    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith([{ documentId: 'd1', version: 1 }]);
  });

  it('keeps the version observed at load time', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1', 1)],
      ['d2', makeDoc('d2', 1)],
    ]);
    const { ctx, adapter } = makeContext(book, docs);
    const versions = new Map<string, number>([
      ['d1', 1],
      ['d2', 1],
    ]);
    adapter.getDocumentVersion = (documentId: string) => versions.get(documentId);
    (adapter.loadDocument as ReturnType<typeof vi.fn>).mockImplementation(async (id: string) => {
      if (id === 'd2') versions.set('d1', 9);
      return docs.get(id) ?? null;
    });
    await refreshBookNumbering(book, ctx, 'page-section');
    const mark = adapter.markDocumentsRefreshed as ReturnType<typeof vi.fn>;
    expect(mark).toHaveBeenCalledWith([
      { documentId: 'd1', version: 1 },
      { documentId: 'd2', version: 1 },
    ]);
  });

  it('skips marking when the edition is not editable or the adapter does not support it', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [{ id: 'd1', title: 'D1', sourceRef: 'd1' }],
    };
    const docs = new Map<string, DocumentData>([['d1', makeDoc('d1', 1)]]);

    const nonEditable = makeContext(book, docs);
    nonEditable.adapter.canEditDocuments = false;
    await expect(refreshBookNumbering(book, nonEditable.ctx, 'page-section')).resolves.toBeDefined();
    expect(nonEditable.adapter.markDocumentsRefreshed).not.toHaveBeenCalled();

    const unsupported = makeContext(book, docs);
    delete unsupported.adapter.markDocumentsRefreshed;
    await expect(refreshBookNumbering(book, unsupported.ctx, 'page-section')).resolves.toBeDefined();
  });

  it('notifies before propagating a marking failure', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [{ id: 'd1', title: 'D1', sourceRef: 'd1' }],
    };
    const docs = new Map<string, DocumentData>([['d1', makeDoc('d1', 1)]]);
    const { ctx, adapter, notifyChanged, notifyNumberingChanged } = makeContext(book, docs);
    (adapter.markDocumentsRefreshed as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('mark failed'),
    );
    await expect(refreshBookNumbering(book, ctx, 'page-section')).rejects.toThrow('mark failed');
    expect(notifyNumberingChanged).toHaveBeenCalledTimes(1);
    expect(notifyChanged).toHaveBeenCalledTimes(1);
  });

  it('computes named list seeds for inactive documents from real body paragraphs', async () => {
    const makeListDoc = (id: string): DocumentData => ({
      id,
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      lists: [
        {
          name: 'fig',
          continueAcrossStories: true,
          continueAcrossBook: true,
        },
      ],
      pages: [
        {
          id: `${id}-p0`,
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
          children: [
            {
              id: `f-${id}`,
              type: 'frame',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 100,
              height: 100,
              children: {
                type: 'text-frame',
                id: `tf-${id}`,
                content: 'Item 1\nItem 2',
                paragraphs: [
                  { paragraphStyle: { listStyle: { type: 'decimal', listName: 'fig', format: '{n}.' } } },
                  { paragraphStyle: { listStyle: { type: 'decimal', listName: 'fig', format: '{n}.' } } },
                ],
              },
            },
          ],
        },
      ],
    });
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    const docs = new Map<string, DocumentData>([
      ['d1', makeListDoc('d1')],
      ['d2', makeListDoc('d2')],
    ]);
    const { ctx, saveBook } = makeContext(book, docs, { activeDocumentId: null });
    const result = await refreshBookNumbering(book, ctx, 'chapter-paragraph');
    expect(result.updatedDocumentIds).toEqual(['d1', 'd2']);
    const saved = saveBook.mock.calls[0]?.[0] as BookData;
    expect(saved.documents[0]?.cachedListSeeds?.['fig']?.counters).toEqual([2]);
    expect(saved.documents[1]?.cachedListSeeds?.['fig']?.counters).toEqual([4]);
  });
});
