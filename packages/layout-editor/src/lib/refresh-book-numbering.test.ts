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
    const { ctx, saveBook, notifyChanged, notifyNumberingChanged } = makeContext(book, docs);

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
