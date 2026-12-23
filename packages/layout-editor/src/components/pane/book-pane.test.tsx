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

const makeStyledDoc = (id: string, fontSize: number): DocumentData => ({
  ...makeDoc(id, 1),
  styles: [{ name: '본문', textStyle: { fontSize }, paragraphStyle: {} }],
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
    expect(screen.getByText('1장')).toBeTruthy();
    expect(screen.getByText('2장')).toBeTruthy();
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

  it('reorders documents via drag and drop on the drag handle', async () => {
    const adapter = makeAdapter(makeBook());
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    const handle = screen.getByLabelText('드래그하여 순서 변경 D1');
    expect(handle.getAttribute('draggable')).toBe('true');
    const dataTransfer = {
      effectAllowed: '',
      dropEffect: '',
      setData: vi.fn(),
      getData: vi.fn(() => ''),
    };
    fireEvent.dragStart(handle, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith(
      'application/x-publix-book-document-id',
      'd1',
    );
    const rowD2 = document.querySelector('[data-book-document-id="d2"]') as HTMLElement;
    fireEvent.dragOver(rowD2, { dataTransfer });
    expect(rowD2.getAttribute('data-book-drop-target')).toBe('true');
    fireEvent.drop(rowD2, { dataTransfer });
    await waitFor(() => {
      const saved = (adapter.saveBook as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as BookData;
      expect(saved.documents.map((doc) => doc.id)).toEqual(['d2', 'd1']);
    });
    await waitFor(() => {
      expect(screen.getByText('1–3')).toBeTruthy();
      expect(screen.getByText('4–5')).toBeTruthy();
    });
    expect(
      document.querySelector('[data-book-document-id="d2"]')?.getAttribute('data-book-drop-target'),
    ).toBeNull();
  });

  it('accepts drop reordering from the drag payload and ignores dropping on the same row', async () => {
    const adapter = makeAdapter(makeBook());
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    const rowD1 = document.querySelector('[data-book-document-id="d1"]') as HTMLElement;
    const rowD2 = document.querySelector('[data-book-document-id="d2"]') as HTMLElement;
    const payload = {
      effectAllowed: '',
      dropEffect: '',
      setData: vi.fn(),
      getData: vi.fn((type: string) =>
        type === 'application/x-publix-book-document-id' ? 'd2' : '',
      ),
    };
    fireEvent.drop(rowD2, { dataTransfer: payload });
    expect(adapter.saveBook).not.toHaveBeenCalled();

    fireEvent.dragOver(rowD1, { dataTransfer: payload });
    expect(rowD1.getAttribute('data-book-drop-target')).toBe('true');
    fireEvent.drop(rowD1, { dataTransfer: payload });
    await waitFor(() => {
      const saved = (adapter.saveBook as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as BookData;
      expect(saved.documents.map((doc) => doc.id)).toEqual(['d2', 'd1']);
    });
  });

  it('supports multi-select rows and exports selected documents as a subset', async () => {
    const adapter = makeAdapter(makeBook());
    adapter.exportBookPdf = vi.fn(async () => ({ jobUid: 'job-9' }));
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    const subsetButton = screen.getByRole('button', { name: '선택 문서 PDF 내보내기' });
    expect((subsetButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: '문서 선택 D2' }));
    expect((subsetButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(subsetButton);
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1' }), ['d2']);
    });

    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'b1' }));
    });
  });

  it('calls host printBook with the selected subset or whole book', async () => {
    const noPrintAdapter = makeAdapter(makeBook());
    const first = render(
      <BookProvider adapter={noPrintAdapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    expect(
      (screen.getByRole('button', { name: '인쇄' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    first.unmount();

    const adapter = makeAdapter(makeBook());
    adapter.printBook = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '문서 선택 D2' }));
    fireEvent.click(screen.getByRole('button', { name: '인쇄' }));
    await waitFor(() => {
      expect(adapter.printBook).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1' }), ['d2']);
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '문서 선택 D2' }));
    fireEvent.click(screen.getByRole('button', { name: '인쇄' }));
    await waitFor(() => {
      expect(adapter.printBook).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'b1' }));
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

  it('renders open/in-use/modified/missing badges and no badge for closed documents (InDesign 원형)', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Status Book',
      documents: [
        { id: 'd1', title: '열림 문서', sourceRef: 'd1' },
        { id: 'd2', title: '사용 중 문서', sourceRef: 'd2' },
        { id: 'd3', title: '수정 문서', sourceRef: 'd3' },
        { id: 'd4', title: '닫힘 문서', sourceRef: 'd4' },
        { id: 'd5', title: '누락 문서', sourceRef: 'd5' },
      ],
    };
    const loadDocument = vi.fn(async (id: string) =>
      id === 'd5' ? null : makeDoc(id, 1),
    );
    const adapter = makeAdapter(book, loadDocument);
    adapter.documentStatus = new Map([
      [
        'd2',
        {
          isLock: true,
          lockUserName: '편집자',
          lockExpiresAt: '2999-01-01T00:00:00.000Z',
          documentContentUpdatedAt: null,
          numberingRefreshedAt: null,
        },
      ],
      [
        'd3',
        {
          isLock: false,
          lockUserName: null,
          lockExpiresAt: null,
          documentContentUpdatedAt: '2026-12-20T11:00:00.000Z',
          numberingRefreshedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      [
        'd4',
        {
          isLock: false,
          lockUserName: null,
          lockExpiresAt: null,
          documentContentUpdatedAt: '2026-12-20T09:00:00.000Z',
          numberingRefreshedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    ]);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelectorAll('[data-book-doc-status="missing"]').length).toBe(1);
    });
    expect(document.querySelectorAll('[data-book-doc-status="open"]').length).toBe(1);
    expect(document.querySelectorAll('[data-book-doc-status="in-use"]').length).toBe(1);
    expect(document.querySelectorAll('[data-book-doc-status="modified"]').length).toBe(1);
    expect(document.querySelectorAll('[data-book-doc-status="closed"]').length).toBe(0);
    const inUseBadge = document.querySelector('[data-book-doc-status="in-use"]');
    expect(inUseBadge?.getAttribute('title')).toContain('사용 중: 편집자');
    expect(inUseBadge?.textContent).toBe('사용 중');
    const modifiedRow = document.querySelector('li[data-book-document-id="d3"]');
    const modifiedBadge = modifiedRow?.querySelector('[data-book-doc-status="modified"]');
    const modifiedTitle = Array.from(modifiedRow?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent === '수정 문서',
    );
    expect(modifiedBadge).not.toBeNull();
    expect(modifiedTitle).toBeDefined();
    expect(
      modifiedBadge!.compareDocumentPosition(modifiedTitle!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('propagates ? page range from the first missing document to the end of the book', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Missing Book',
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
          cachedPageRange: { startPageLabel: '3', endPageLabel: '4', pageCount: 2, chapterLabel: '2' },
        },
        {
          id: 'd3',
          title: 'D3',
          sourceRef: 'd3',
          cachedPageRange: { startPageLabel: '5', endPageLabel: '6', pageCount: 2, chapterLabel: '3' },
        },
      ],
    };
    const loadDocument = vi.fn(async (id: string) =>
      id === 'd2' ? null : makeDoc(id, 2),
    );
    render(
      <BookProvider adapter={makeAdapter(book, loadDocument)}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelectorAll('[data-book-doc-status="missing"]').length).toBe(1);
    });
    const ranges = Array.from(document.querySelectorAll('[data-book-page-range]')).map(
      (el) => el.textContent,
    );
    expect(ranges).toEqual(['1–2', '?', '?']);
    expect(document.querySelectorAll('[data-book-doc-status="closed"]').length).toBe(0);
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
      expect(adapter.loadDocument).toHaveBeenCalledTimes(4);
    });
    const trigger = screen.getByRole('button', { name: '번호 갱신' });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    const menuItems = await screen.findAllByRole('menuitem');
    expect(menuItems.map((item) => item.textContent)).toEqual([
      '전체 번호 갱신',
      '페이지·섹션 번호 갱신',
      '챕터·문단 번호 갱신',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: '페이지·섹션 번호 갱신' }));
    await waitFor(() => {
      expect(onNumberingChange).toHaveBeenCalledTimes(1);
      expect(onBookChange).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalledTimes(8);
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

  it('triggers packageBook with subset/whole selection, handles polling completion and undefined job error', async () => {
    const getOutputJob = vi
      .fn()
      .mockResolvedValueOnce({ status: 'COMPLETED' as const })
      .mockResolvedValueOnce(undefined);
    const packageBook = vi.fn().mockResolvedValueOnce({ jobUid: 'pkg-1' }).mockResolvedValueOnce({ jobUid: 'pkg-2' });
    const adapter: BookHostAdapter = {
      ...makeAdapter(makeBook()),
      packageBook,
      getOutputJob,
      getOutputDownloadUrl: (uid: string) => `/output-jobs/${uid}/download`,
    };
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalledTimes(4);
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '문서 선택 D2' }));
    fireEvent.click(screen.getByRole('button', { name: '패키지 내보내기' }));
    await waitFor(() => {
      expect(packageBook).toHaveBeenCalledWith(expect.anything(), ['d2']);
    });
    await waitFor(
      () => {
        expect(screen.getByText('패키지 생성 완료')).toBeTruthy();
      },
      { timeout: 5000 },
    );
    expect(screen.getByRole('link', { name: '패키지 다운로드' }).getAttribute('href')).toBe(
      '/output-jobs/pkg-1/download',
    );

    // Second run returns undefined status -> must surface error instead of stalling forever.
    fireEvent.click(screen.getByRole('button', { name: '패키지 내보내기' }));
    await waitFor(
      () => {
        expect(screen.getByText('출력 작업 상태를 조회할 수 없습니다.')).toBeTruthy();
      },
      { timeout: 5000 },
    );
  });

  it('renders sync drift chip and target-only document badge from saved documents', async () => {
    const adapter = makeAdapter(makeBook(), vi.fn(async (id: string) =>
      makeStyledDoc(id, id === 'd1' ? 4 : 3),
    ));
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')?.textContent).toBe(
        '동기화 필요 1문서',
      );
    });
    expect(document.querySelector('[data-book-doc-sync-drift]')?.closest('li')?.getAttribute('data-book-document-id')).toBe('d2');
    const rowD1 = document.querySelector('[data-book-document-id="d1"]');
    expect(rowD1?.querySelector('[data-book-doc-sync-drift]')).toBeNull();
    expect(adapter.loadDocument).toHaveBeenCalledWith('d1');
    expect(adapter.loadDocument).toHaveBeenCalledWith('d2');
  });

  it('shows no drift indicators when documents match the style source', async () => {
    const adapter = makeAdapter(makeBook(), vi.fn(async (id: string) => makeStyledDoc(id, 4)));
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalledTimes(4);
    });
    expect(document.querySelector('[data-book-sync-drift]')).toBeNull();
    expect(document.querySelector('[data-book-doc-sync-drift]')).toBeNull();
  });

  it('refreshes drift after BookSyncDialog closes and clears stale indicators', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd1' ? 4 : 3)),
    );
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    (adapter.loadDocument as ReturnType<typeof vi.fn>).mockImplementation(
      async (id: string) => makeStyledDoc(id, 4),
    );
    fireEvent.click(screen.getByRole('button', { name: '스타일 동기화' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).toBeNull();
    });
  });

  it('hides drift indicators without crashing when document loading fails', async () => {
    const adapter = makeAdapter(makeBook(), vi.fn(async () => {
      throw new Error('load failed');
    }));
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalled();
    });
    expect(screen.getByText('D1')).toBeTruthy();
    expect(document.querySelector('[data-book-sync-drift]')).toBeNull();
    expect(document.querySelector('[data-book-doc-sync-drift]')).toBeNull();
  });

  it('badge follows live active data while the output guard still follows saved copies (C-7-2)', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, 4)),
    );
    adapter.exportBookPdf = vi.fn(async () => undefined);
    // 라이브 d1(fontSize 3)은 d2와 다름 — 배지는 라이브 기준이라 d2 드리프트가 나타난다.
    // 저장본은 전부 동기화(4)되어 있어 가드는 통과해야 한다.
    const liveD1 = makeStyledDoc('d1', 3);
    render(
      <BookProvider adapter={adapter} getActiveDocumentData={() => liveD1}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')?.textContent).toBe(
        '동기화 필요 1문서',
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalled();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(adapter.loadDocument).toHaveBeenCalledWith('d1');
  });

  it('shows drift badge for an active target document from its live data (F1)', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, 4)),
    );
    // 저장본 d2는 동기화(4)되어 있지만 라이브 d2는 드리프트(3) — 배지는 라이브를 따른다.
    const liveD2 = makeStyledDoc('d2', 3);
    render(
      <BookProvider
        adapter={{ ...adapter, activeDocumentId: 'd2' }}
        getActiveDocumentData={() => liveD2}
      >
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')?.textContent).toBe(
        '동기화 필요 1문서',
      );
    });
    const rowD2 = document.querySelector('[data-book-document-id="d2"]');
    expect(rowD2?.querySelector('[data-book-doc-sync-drift]')).not.toBeNull();
  });

  it('recomputes the drift badge reactively when the active document live data changes', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, 4)),
    );
    const liveRef: { current: DocumentData } = { current: makeStyledDoc('d2', 3) };
    const Harness: React.FC = () => {
      const [, bump] = React.useState(0);
      return (
        <div>
          <button type="button" onClick={() => bump((v) => v + 1)}>
            bump
          </button>
          <BookProvider
            adapter={{ ...adapter, activeDocumentId: 'd2' }}
            getActiveDocumentData={() => liveRef.current}
          >
            <BookPane sidebarOpen />
          </BookProvider>
        </div>
      );
    };
    render(<Harness />);
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')?.textContent).toBe(
        '동기화 필요 1문서',
      );
    });
    const d2LoadCallsBefore = (
      adapter.loadDocument as ReturnType<typeof vi.fn>
    ).mock.calls.filter((call) => call[0] === 'd2').length;
    liveRef.current = makeStyledDoc('d2', 4);
    fireEvent.click(screen.getByRole('button', { name: 'bump' }));
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).toBeNull();
    });
    const d2LoadCallsAfter = (
      adapter.loadDocument as ReturnType<typeof vi.fn>
    ).mock.calls.filter((call) => call[0] === 'd2').length;
    expect(d2LoadCallsAfter).toBe(d2LoadCallsBefore);
  });

  it('exports immediately without a dialog when there is no drift', async () => {
    const adapter = makeAdapter(makeBook(), vi.fn(async (id: string) => makeStyledDoc(id, 4)));
    adapter.exportBookPdf = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalledTimes(4);
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalled();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('guards output with a non-blocking confirmation dialog and allows cancel or proceed', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd1' ? 4 : 3)),
    );
    adapter.exportBookPdf = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(adapter.exportBookPdf).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '그대로 출력' }));
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalled();
    });
  });

  it('synchronizes only drifted documents and then exports', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd1' ? 4 : 3)),
    );
    adapter.exportBookPdf = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '동기화 후 출력' }));
    await waitFor(() => {
      expect(adapter.saveDocument).toHaveBeenCalledWith(
        'd2',
        expect.objectContaining({
          styles: [expect.objectContaining({ name: '본문', textStyle: { fontSize: 4 } })],
        }),
      );
    });
    expect(adapter.saveDocument).not.toHaveBeenCalledWith('d1', expect.anything());
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalled();
    });
  });

  it('hides synchronize action and shows guidance when edition is not DRAFT', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd1' ? 4 : 3)),
    );
    adapter.canEditDocuments = false;
    adapter.exportBookPdf = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: '동기화 후 출력' })).toBeNull();
    expect(
      screen.getByText(
        '발행본이 DRAFT 상태일 때만 동기화할 수 있습니다. DRAFT에서 동기화 후 승인하세요.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '그대로 출력' }));
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalled();
    });
  });

  it('filters drift confirmation and synchronization to the selected subset', async () => {
    const subsetBook: BookData = {
      id: 'b1',
      name: 'Subset Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
        { id: 'd3', title: 'D3', sourceRef: 'd3' },
      ],
      styleSourceDocumentId: 'd3',
    };
    const cleanSubsetAdapter = makeAdapter(subsetBook, vi.fn(async (id: string) =>
      makeStyledDoc(id, id === 'd1' ? 3 : 4),
    ));
    cleanSubsetAdapter.exportBookPdf = vi.fn(async () => undefined);
    const first = render(
      <BookProvider adapter={cleanSubsetAdapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '문서 선택 D2' }));
    fireEvent.click(screen.getByRole('button', { name: '선택 문서 PDF 내보내기' }));
    await waitFor(() => {
      expect(cleanSubsetAdapter.exportBookPdf).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'b1' }),
        ['d2'],
      );
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    first.unmount();

    const driftedSubsetAdapter = makeAdapter(subsetBook, vi.fn(async (id: string) =>
      makeStyledDoc(id, id === 'd2' ? 3 : 4),
    ));
    driftedSubsetAdapter.exportBookPdf = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={driftedSubsetAdapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '문서 선택 D2' }));
    fireEvent.click(screen.getByRole('button', { name: '선택 문서 PDF 내보내기' }));
    await screen.findByRole('dialog');
    expect(document.querySelector('[data-book-drift-line="d2"]')).not.toBeNull();
    expect(document.querySelector('[data-book-drift-line="d1"]')).toBeNull();
  });

  it('applies the drift guard to print and package output actions', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd1' ? 4 : 3)),
    );
    adapter.printBook = vi.fn(async () => undefined);
    adapter.packageBook = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: '인쇄' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '그대로 출력' }));
    await waitFor(() => {
      expect(adapter.printBook).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: '패키지 내보내기' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '그대로 출력' }));
    await waitFor(() => {
      expect(adapter.packageBook).toHaveBeenCalled();
    });
  });

  it('shows an error and does not export when synchronization save fails', async () => {
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd1' ? 4 : 3)),
    );
    adapter.exportBookPdf = vi.fn(async () => undefined);
    (adapter.saveDocument as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('save failed'),
    );
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '동기화 후 출력' }));
    await waitFor(() => {
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        '동기화 저장에 실패한 문서가 있습니다: D2',
      );
    });
    expect(adapter.exportBookPdf).not.toHaveBeenCalled();
  });

  it('blocks export when a drifted target document fails to load during sync-and-proceed', async () => {
    let failD2Reload = false;
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => {
        if (failD2Reload && id === 'd2') return null;
        return makeStyledDoc(id, id === 'd1' ? 4 : 3);
      }),
    );
    adapter.exportBookPdf = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    failD2Reload = true;
    fireEvent.click(screen.getByRole('button', { name: '동기화 후 출력' }));
    await waitFor(() => {
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        '동기화 대상 문서를 불러올 수 없습니다: D2',
      );
    });
    expect(adapter.exportBookPdf).not.toHaveBeenCalled();
  });

  it('marks the fallback first document as style source when styleSourceDocumentId is invalid', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
      ],
      styleSourceDocumentId: 'removed-doc',
    };
    render(
      <BookProvider adapter={makeAdapter(book)}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    expect(
      screen.getByRole('button', { name: '스타일 소스 D2' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      screen.getByRole('button', { name: '스타일 소스 D1' }).getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('does not save an in-sync third document during sync-and-proceed', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
        { id: 'd3', title: 'D3', sourceRef: 'd3' },
      ],
      styleSourceDocumentId: 'd1',
    };
    const adapter = makeAdapter(
      book,
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd2' ? 3 : 4)),
    );
    adapter.exportBookPdf = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '동기화 후 출력' }));
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalledTimes(1);
    });
    expect(adapter.saveDocument).toHaveBeenCalledWith('d2', expect.anything());
    expect(adapter.saveDocument).not.toHaveBeenCalledWith('d1', expect.anything());
    expect(adapter.saveDocument).not.toHaveBeenCalledWith('d3', expect.anything());
  });

  it('persists a drifted active document before exporting on sync-and-proceed', async () => {
    const callOrder: string[] = [];
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => makeStyledDoc(id, id === 'd1' ? 4 : 3)),
    );
    adapter.activeDocumentId = 'd2';
    adapter.saveDocument = vi.fn(async (id: string) => {
      callOrder.push(`save:${id}`);
    });
    adapter.exportBookPdf = vi.fn(async () => {
      callOrder.push('export');
    });
    const applyActiveDocument = vi.fn((doc: DocumentData) => {
      callOrder.push(`apply:${doc.id}`);
    });
    render(
      <BookProvider adapter={adapter} applyActiveDocument={applyActiveDocument}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-book-sync-drift]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'PDF 내보내기' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: '동기화 후 출력' }));
    await waitFor(() => {
      expect(adapter.exportBookPdf).toHaveBeenCalledTimes(1);
    });
    expect(callOrder).toEqual(['save:d2', 'apply:d2', 'export']);
  });

  it('renders the save-as-template button only when the host provides a callback', async () => {
    const noCallbackAdapter = makeAdapter(makeBook());
    const first = render(
      <BookProvider adapter={noCallbackAdapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    expect(
      screen.queryByRole('button', { name: '스타일 소스 문서를 문서 템플릿으로 저장' }),
    ).toBeNull();
    first.unmount();

    const adapter = makeAdapter(makeBook());
    adapter.saveDocumentAsTemplate = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: '스타일 소스 문서를 문서 템플릿으로 저장' }),
    );
    await waitFor(() => {
      expect(adapter.saveDocumentAsTemplate).toHaveBeenCalledWith('d1');
    });
  });

  it('falls back to the first document for save-as-template when style source is unset', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
      ],
    };
    const adapter = makeAdapter(book);
    adapter.saveDocumentAsTemplate = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: '스타일 소스 문서를 문서 템플릿으로 저장' }),
    );
    await waitFor(() => {
      expect(adapter.saveDocumentAsTemplate).toHaveBeenCalledWith('d2');
    });
  });

  it('falls back to the first document when styleSourceDocumentId is not in the book (synchronizeBook rule)', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
      ],
      styleSourceDocumentId: 'removed-doc',
    };
    const adapter = makeAdapter(book);
    adapter.saveDocumentAsTemplate = vi.fn(async () => undefined);
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: '스타일 소스 문서를 문서 템플릿으로 저장' }),
    );
    await waitFor(() => {
      expect(adapter.saveDocumentAsTemplate).toHaveBeenCalledWith('d2');
    });
  });

  it('shows an error banner when save-as-template callback rejects', async () => {
    const adapter = makeAdapter(makeBook());
    adapter.saveDocumentAsTemplate = vi.fn(async () => {
      throw new Error('템플릿 저장 실패');
    });
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: '스타일 소스 문서를 문서 템플릿으로 저장' }),
    );
    await waitFor(() => {
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        '템플릿 저장 실패',
      );
    });
  });

  it('clears selected document ID when that document is removed', async () => {
    const adapter: BookHostAdapter = {
      ...makeAdapter(makeBook()),
      exportBookPdf: vi.fn(async () => ({ jobUid: 'exp-1' })),
    };
    render(
      <BookProvider adapter={adapter}>
        <BookPane sidebarOpen />
      </BookProvider>,
    );
    await waitFor(() => {
      expect(adapter.loadDocument).toHaveBeenCalledTimes(4);
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '문서 선택 D2' }));
    const exportBtn = screen.getByRole('button', { name: '선택 문서 PDF 내보내기' }) as HTMLButtonElement;
    expect(exportBtn.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '문서 제거 D2' }));
    await waitFor(() => {
      expect((screen.getByRole('button', { name: '선택 문서 PDF 내보내기' }) as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
