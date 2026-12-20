import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookData, DocumentData } from 'layout-element/react';
import { BookProvider, type BookHostAdapter } from '../../contexts/book-context';
import { BookPane } from './book-pane';

afterEach(() => {
  cleanup();
});

const makeBook = (): BookData => ({
  id: 'b1',
  name: 'Book',
  documents: [
    {
      id: 'd1',
      title: 'D1',
      sourceRef: 'd1',
      cachedPageRange: { startPageLabel: '1', endPageLabel: '2', pageCount: 2, chapterLabel: '1' },
    },
    {
      id: 'd2',
      title: 'D2',
      sourceRef: 'd2',
      cachedPageRange: { startPageLabel: '3', endPageLabel: '5', pageCount: 3, chapterLabel: '2' },
    },
  ],
  styleSourceDocumentId: 'd1',
});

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
  })),
});

const defaultPageCounts: Record<string, number> = { d1: 2, d2: 3 };

const makeAdapter = (
  book: BookData,
  loadDocument?: (id: string) => Promise<DocumentData | null>,
): BookHostAdapter => ({
  book,
  activeDocumentId: 'd1',
  loadDocument:
    loadDocument ??
    vi.fn(async (id: string) => {
      const count = defaultPageCounts[id];
      return count === undefined ? null : makeDoc(id, count);
    }),
  saveDocument: vi.fn(async (_id: string, _data: DocumentData) => undefined),
  saveBook: vi.fn(async (_book: BookData) => undefined),
  openDocument: vi.fn(async (_id: string) => undefined),
});

describe('BookPane', () => {
  it('renders the document list with style source, page range and chapter badges', () => {
    render(
      <BookProvider adapter={makeAdapter(makeBook())}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    expect(screen.getByText('D1')).toBeTruthy();
    expect(screen.getByText('D2')).toBeTruthy();
    expect(screen.getByText('1–2')).toBeTruthy();
    expect(screen.getByText('3–5')).toBeTruthy();
    expect(screen.getByText('Ch.1')).toBeTruthy();
    expect(screen.getByText('Ch.2')).toBeTruthy();
    const sourceButton = screen.getByRole('button', { name: '스타일 소스 D1' });
    expect(sourceButton.getAttribute('aria-pressed')).toBe('true');
  });

  it('calls saveBook with the new style source when toggled', async () => {
    const adapter = makeAdapter(makeBook());
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '스타일 소스 D2' }));
    await waitFor(() => {
      expect(adapter.saveBook).toHaveBeenCalledWith(
        expect.objectContaining({ styleSourceDocumentId: 'd2' }),
      );
    });
  });

  it('changes document order and recalculates numbering when moving a document', async () => {
    const adapter = makeAdapter(makeBook());
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '아래로 이동 D1' }));
    await waitFor(() => {
      const saved = (adapter.saveBook as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as BookData;
      expect(saved.documents.map((d) => d.id)).toEqual(['d2', 'd1']);
    });
    await waitFor(() => {
      expect(screen.getByText('1–3')).toBeTruthy();
      expect(screen.getByText('4–5')).toBeTruthy();
    });
  });

  it('calls openDocument on document title double-click', async () => {
    const adapter = makeAdapter(makeBook());
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.doubleClick(screen.getByText('D2'));
    await waitFor(() => {
      expect(adapter.openDocument).toHaveBeenCalledWith('d2');
    });
  });

  it('marks missing documents with ? page range and status badge', async () => {
    const adapter = makeAdapter(makeBook(), vi.fn(async () => null));
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(screen.getAllByText('?').length).toBe(2);
    });
    expect(document.querySelectorAll('[data-book-doc-status="missing"]').length).toBe(2);
  });

  it('manual numbering refresh reloads document counts and notifies the host', async () => {
    const adapter = makeAdapter(makeBook());
    const onBookChange = vi.fn();
    const onNumberingChange = vi.fn();
    render(
      <BookProvider adapter={adapter} onBookChange={onBookChange} onNumberingChange={onNumberingChange}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(screen.getByRole('button', { name: '번호 갱신' }));
    expect(onNumberingChange).toHaveBeenCalledTimes(1);
    expect(onBookChange).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalledTimes(4);
    });
  });

  it('refreshes book-scope index stories during 북 전체 갱신', async () => {
    const markerFrame = {
      id: 'f-m1',
      type: 'frame' as const,
      position: 'absolute' as const,
      left: 10,
      top: 10,
      width: 80,
      height: 30,
      children: {
        type: 'text-frame' as const,
        id: 'tf-m1',
        content: ['본문', { content: '\uFFFC', indexMarkerIds: ['m1'] }],
      },
    };
    const markerDoc: DocumentData = {
      ...makeDoc('d1', 1),
      indexTopics: [{ id: 'tp1', levels: ['가나다'] }],
      indexMarkers: [{ id: 'm1', topicId: 'tp1', pageRangeType: 'currentPage' }],
      pages: [
        {
          id: 'd1-p0',
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [markerFrame],
        },
      ],
    };
    const indexDoc: DocumentData = {
      ...makeDoc('d2', 1),
      indexOptions: {
        title: '색인',
        format: 'nested',
        includeSectionHeadings: false,
        includeBookDocuments: true,
      },
      stories: [
        { id: 'idx-story', role: 'index', textFrameIds: ['tf-idx'], content: 'STALE', paragraphs: [{}] },
      ],
    };
    const loadDocument = vi.fn(async (id: string) => {
      if (id === 'd1') return markerDoc;
      if (id === 'd2') return indexDoc;
      return null;
    });
    const adapter = makeAdapter(makeBook(), loadDocument);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '북 전체 갱신' }));
    await waitFor(() => {
      expect(adapter.saveDocument).toHaveBeenCalledWith(
        'd2',
        expect.objectContaining({ id: 'd2' }),
      );
    });
    const saved = (adapter.saveDocument as ReturnType<typeof vi.fn>).mock.calls.find(
      (call) => call[0] === 'd2',
    )?.[1] as DocumentData | undefined;
    const story = saved?.stories?.find((s) => s.role === 'index');
    const content = story?.content ?? [];
    const text = (typeof content === 'string' ? [content] : content)
      .map((item) => (typeof item === 'string' ? item : item.content))
      .join('');
    expect(text).toContain('가나다');
    expect(text).not.toContain('STALE');
  });
});
