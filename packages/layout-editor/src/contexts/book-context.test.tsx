import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookData, DocumentData } from 'layout-element/react';
import { BookProvider, useBookContext, type BookHostAdapter } from './book-context';
import {
  computeBookRuntimeContext,
  resolveInitialNamedListSeeds,
  resolveInitialNoteSeeds,
  useBookRuntimeContext,
  withActiveDocumentListSeeds,
  withActiveDocumentNoteSeeds,
} from '../hooks/use-book-runtime-context';

afterEach(() => {
  cleanup();
});

const makeBook = (d1Pages: number, d2Pages: number): BookData => ({
  id: 'b1',
  name: 'Book',
  documents: [
    {
      id: 'd1',
      title: 'D1',
      sourceRef: 'd1',
      cachedPageRange: {
        startPageLabel: '1',
        endPageLabel: String(d1Pages),
        pageCount: d1Pages,
        chapterLabel: '1',
      },
    },
    {
      id: 'd2',
      title: 'D2',
      sourceRef: 'd2',
      cachedPageRange: {
        startPageLabel: '?',
        endPageLabel: '?',
        pageCount: d2Pages,
        chapterLabel: '2',
      },
    },
  ],
  styleSourceDocumentId: 'd1',
});

const makeAdapter = (book: BookData | null, activeDocumentId: string | null): BookHostAdapter => ({
  book,
  activeDocumentId,
  loadDocument: vi.fn(async (_id: string) => null as DocumentData | null),
  saveDocument: vi.fn(async (_id: string, _data: DocumentData) => undefined),
  saveBook: vi.fn(async (_book: BookData) => undefined),
  openDocument: vi.fn(async (_id: string) => undefined),
});

const makePageData = (count: number): DocumentData => ({
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  pages: Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    width: 100,
    height: 100,
    columns: 1,
    gap: 0,
    paragraphStyle: {},
    textStyle: {},
  })),
});

const ContextProbe: React.FC = () => {
  const ctx = useBookContext();
  return (
    <div data-testid="ctx">
      {ctx === null ? 'null' : `${ctx.book.id}:${ctx.activeDocumentId ?? ''}`}
    </div>
  );
};

const StatusProbe: React.FC = () => {
  const ctx = useBookContext();
  const info = ctx?.documentStatus?.get('d2');
  return (
    <div data-testid="status">
      {info === undefined ? 'none' : `${info.isLock}:${info.lockUserName ?? ''}`}
    </div>
  );
};

const RuntimeProbe: React.FC<{ pageData: DocumentData }> = ({ pageData }) => {
  const ctx = useBookRuntimeContext(pageData);
  return (
    <div data-testid="rt">
      {ctx === undefined
        ? 'none'
        : JSON.stringify({
            formatted: ctx.formattedPageNumbers,
            pageCount: ctx.pageCountText,
            chapter: ctx.chapterNumberText,
          })}
    </div>
  );
};

describe('BookProvider & useBookContext', () => {
  it('returns null without a provider and exposes book context inside a provider', () => {
    const first = render(<ContextProbe />);
    expect(screen.getByTestId('ctx').textContent).toBe('null');
    first.unmount();

    render(
      <BookProvider adapter={makeAdapter(makeBook(2, 3), 'd1')}>
        <ContextProbe />
      </BookProvider>,
    );
    expect(screen.getByTestId('ctx').textContent).toBe('b1:d1');
  });

  it('propagates documentStatus from the adapter and provider override', () => {
    const adapter = makeAdapter(makeBook(2, 3), 'd1');
    adapter.documentStatus = new Map([
      [
        'd2',
        {
          isLock: true,
          lockUserName: '다른 사용자',
          lockExpiresAt: '2026-12-20T00:00:00.000Z',
          documentContentUpdatedAt: null,
          numberingRefreshedAt: null,
        },
      ],
    ]);
    const first = render(
      <BookProvider adapter={adapter}>
        <StatusProbe />
      </BookProvider>,
    );
    expect(screen.getByTestId('status').textContent).toBe('true:다른 사용자');
    first.unmount();

    render(
      <BookProvider
        adapter={makeAdapter(makeBook(2, 3), 'd1')}
        documentStatus={
          new Map([
            [
              'd2',
              {
                isLock: false,
                lockUserName: null,
                lockExpiresAt: null,
                documentContentUpdatedAt: '2026-12-20T00:00:00.000Z',
                numberingRefreshedAt: '2026-12-19T00:00:00.000Z',
              },
            ],
          ])
        }
      >
        <StatusProbe />
      </BookProvider>,
    );
    expect(screen.getByTestId('status').textContent).toBe('false:');
  });

  it('treats a null book as no open book', () => {
    render(
      <BookProvider adapter={makeAdapter(null, 'd1')}>
        <ContextProbe />
      </BookProvider>,
    );
    expect(screen.getByTestId('ctx').textContent).toBe('null');
  });
});

describe('useBookRuntimeContext', () => {
  it('computes runtime context and returns a new context when book numbering changes', () => {
    const pageData = makePageData(2);
    const { rerender } = render(
      <BookProvider adapter={makeAdapter(makeBook(2, 3), 'd1')}>
        <RuntimeProbe pageData={pageData} />
      </BookProvider>,
    );
    const before = screen.getByTestId('rt').textContent;
    expect(before).not.toBe('none');
    expect(before).toContain('"formatted":["1","2"]');
    expect(before).toContain('"pageCount":"5"');

    const changedPageData = makePageData(4);
    rerender(
      <BookProvider adapter={makeAdapter(makeBook(4, 3), 'd1')}>
        <RuntimeProbe pageData={changedPageData} />
      </BookProvider>,
    );
    const after = screen.getByTestId('rt').textContent;
    expect(after).not.toBe(before);
    expect(after).toContain('"formatted":["1","2","3","4"]');
    expect(after).toContain('"pageCount":"7"');
  });

  it('computes numbering for a non-first active document using cached previous pages', () => {
    render(
      <BookProvider adapter={makeAdapter(makeBook(2, 3), 'd2')}>
        <RuntimeProbe pageData={makePageData(3)} />
      </BookProvider>,
    );
    const value = screen.getByTestId('rt').textContent ?? '';
    expect(value).toContain('"formatted":["3","4","5"]');
    expect(value).toContain('"chapter":"2"');
    expect(value).toContain('"pageCount":"5"');
  });

  it('injects persisted cachedListSeeds for an unvisited preceding document', () => {
    const book: BookData = {
      id: 'b1',
      name: 'Seed Book',
      documents: [
        {
          id: 'd1',
          title: 'D1',
          sourceRef: 'd1',
          cachedListSeeds: {
            ol: { counters: [2], levelTypes: ['decimal'], prevLevel: 0 },
          },
        },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    const seeds = resolveInitialNamedListSeeds(book, 'd2', new Map());
    expect(seeds?.get('ol')).toEqual({ counters: [2], levelTypes: ['decimal'], prevLevel: 0 });
    const ctx = computeBookRuntimeContext(book, 'd2', makePageData(1), {
      initialNamedListSeeds: seeds,
    });
    expect(ctx?.initialNamedListSeeds?.get('ol')?.counters).toEqual([2]);
  });

  it('prefers newer session list seeds over persisted seeds for the same document', () => {
    const book: BookData = {
      id: 'b1',
      name: 'Seed Book',
      documents: [
        {
          id: 'd1',
          title: 'D1',
          sourceRef: 'd1',
          cachedListSeeds: {
            ol: { counters: [2], levelTypes: ['decimal'], prevLevel: 0 },
          },
        },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    const session = new Map([
      ['d1', new Map([['ol', { counters: [5], levelTypes: ['decimal' as const], prevLevel: 0 }]])],
    ]);
    const seeds = resolveInitialNamedListSeeds(book, 'd2', session);
    expect(seeds?.get('ol')?.counters).toEqual([5]);
  });

  it('builds an updated book when active list seeds change and returns null when unchanged', () => {
    const book: BookData = {
      id: 'b1',
      name: 'Seed Book',
      documents: [
        {
          id: 'd1',
          title: 'D1',
          sourceRef: 'd1',
          cachedListSeeds: { ol: { counters: [2], levelTypes: ['decimal'], prevLevel: 0 } },
        },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    const sameStates = new Map([
      ['ol', { counters: [2], levelTypes: ['decimal' as const], prevLevel: 0 }],
    ]);
    expect(withActiveDocumentListSeeds(book, 'd1', sameStates)).toBeNull();
    const changed = withActiveDocumentListSeeds(
      book,
      'd1',
      new Map([['ol', { counters: [3], levelTypes: ['lower-alpha' as const], prevLevel: 0 }]]),
    );
    expect(changed?.documents[0]?.cachedListSeeds?.['ol']?.counters).toEqual([3]);
    const cleared = withActiveDocumentListSeeds(book, 'd1', new Map());
    expect('cachedListSeeds' in (cleared?.documents[0] ?? {})).toBe(false);
    expect(withActiveDocumentListSeeds(book, 'missing', sameStates)).toBeNull();
  });

  it('injects persisted note seeds for unvisited documents and prefers newer session seeds', () => {
    const book: BookData = {
      id: 'b1',
      name: 'Note Seed Book',
      documents: [
        {
          id: 'd1',
          title: 'D1',
          sourceRef: 'd1',
          cachedNoteSeeds: { footnote: 3, endnote: 1 },
        },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    expect(resolveInitialNoteSeeds(book, 'd2', new Map())).toEqual({
      footnote: 3,
      endnote: 1,
    });
    const session = new Map([['d1', { footnote: 5 }]]);
    expect(resolveInitialNoteSeeds(book, 'd2', session)).toEqual({
      footnote: 5,
      endnote: 1,
    });
    const ctx = computeBookRuntimeContext(book, 'd2', makePageData(1), {
      initialNoteSeeds: resolveInitialNoteSeeds(book, 'd2', new Map()),
    });
    expect(ctx?.initialNoteSeeds).toEqual({ footnote: 3, endnote: 1 });
  });

  it('records/clears active note seeds and returns null when unchanged', () => {
    const book: BookData = {
      id: 'b1',
      name: 'Note Seed Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1', cachedNoteSeeds: { footnote: 3 } },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
    };
    expect(withActiveDocumentNoteSeeds(book, 'd1', { footnote: 3 })).toBeNull();
    const changed = withActiveDocumentNoteSeeds(book, 'd1', { footnote: 4, endnote: 2 });
    expect(changed?.documents[0]?.cachedNoteSeeds).toEqual({ footnote: 4, endnote: 2 });
    const cleared = withActiveDocumentNoteSeeds(book, 'd1', undefined);
    expect('cachedNoteSeeds' in (cleared?.documents[0] ?? {})).toBe(false);
    const added = withActiveDocumentNoteSeeds(book, 'd2', { footnote: 7 });
    expect(added?.documents[1]?.cachedNoteSeeds).toEqual({ footnote: 7 });
    expect(withActiveDocumentNoteSeeds(book, 'missing', { footnote: 1 })).toBeNull();
  });

  it('prefers actual pageCounts over cachedPageRange and passes list seeds', () => {
    const book = makeBook(1, 1);
    const ctx = computeBookRuntimeContext(book, 'd2', makePageData(2), {
      pageCounts: new Map([
        ['d1', 3],
        ['d2', 2],
      ]),
      initialNamedListSeeds: new Map([
        ['ol', { counters: [2], levelTypes: ['decimal'], prevLevel: 0 }],
      ]),
    });
    expect(ctx?.formattedPageNumbers).toEqual(['4', '5']);
    expect(ctx?.pageCountText).toBe('5');
    expect(ctx?.initialNamedListSeeds?.get('ol')?.counters).toEqual([2]);
  });
});
