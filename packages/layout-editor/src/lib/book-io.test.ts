import { describe, expect, it, vi } from 'vitest';
import type { BookData, DocumentData } from 'layout-element/react';
import type { BookHostAdapter } from '../contexts';
import { loadBookDocsMap, saveBookChangedDocs } from './book-io';

const makeDoc = (id: string, fontSize: number): DocumentData => ({
  id,
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: { fontSize },
});

const makeBook = (): BookData => ({
  id: 'b1',
  name: 'Book',
  documents: [
    { id: 'd1', title: 'D1', sourceRef: 'd1' },
    { id: 'd2', title: 'D2', sourceRef: 'd2' },
  ],
});

const makeAdapter = (
  book: BookData,
  loadDocument: (id: string) => Promise<DocumentData | null>,
): BookHostAdapter => ({
  book,
  activeDocumentId: 'd1',
  loadDocument,
  saveDocument: vi.fn(async () => undefined),
  saveBook: vi.fn(async () => undefined),
  openDocument: vi.fn(async () => undefined),
});

describe('loadBookDocsMap', () => {
  it('기본 호출은 활성 문서의 라이브 데이터를 우선 사용하고 loadDocument를 호출하지 않는다', async () => {
    const book = makeBook();
    const live = makeDoc('d1', 9);
    const stored = makeDoc('d1', 7);
    const other = makeDoc('d2', 4);
    const loadDocument = vi.fn(async (id: string) => (id === 'd1' ? stored : other));
    const getActiveDocumentData = vi.fn(() => live);
    const result = await loadBookDocsMap(book, {
      adapter: makeAdapter(book, loadDocument),
      activeDocumentId: 'd1',
      getActiveDocumentData,
    });
    expect(result.docsById.get('d1')).toBe(live);
    expect(result.docsById.get('d2')).toBe(other);
    expect(loadDocument).not.toHaveBeenCalledWith('d1');
    expect(loadDocument).toHaveBeenCalledWith('d2');
    expect(getActiveDocumentData).toHaveBeenCalledTimes(1);
    expect(result.missingIds).toEqual([]);
  });

  it('preferActiveLive=false이면 활성 문서도 저장본을 loadDocument로 로드한다', async () => {
    const book = makeBook();
    const live = makeDoc('d1', 9);
    const stored = makeDoc('d1', 7);
    const other = makeDoc('d2', 4);
    const loadDocument = vi.fn(async (id: string) => (id === 'd1' ? stored : other));
    const result = await loadBookDocsMap(
      book,
      {
        adapter: makeAdapter(book, loadDocument),
        activeDocumentId: 'd1',
        getActiveDocumentData: () => live,
      },
      { preferActiveLive: false },
    );
    expect(result.docsById.get('d1')).toBe(stored);
    expect(loadDocument).toHaveBeenCalledWith('d1');
    expect(loadDocument).toHaveBeenCalledWith('d2');
  });

  it('로드 실패/null은 missingIds에 포함하고 getActiveDocumentData 미제공 시 어댑터 로드본을 사용한다', async () => {
    const book = makeBook();
    const stored = makeDoc('d1', 7);
    const loadDocument = vi.fn(async (id: string) => {
      if (id === 'd1') return stored;
      if (id === 'd2') throw new Error('load failed');
      return null;
    });
    const result = await loadBookDocsMap(book, {
      adapter: makeAdapter(book, loadDocument),
      activeDocumentId: 'd1',
    });
    expect(result.docsById.get('d1')).toBe(stored);
    expect(result.missingIds).toEqual(['d2']);

    const nullResult = await loadBookDocsMap(book, {
      adapter: makeAdapter(book, async () => null),
      activeDocumentId: 'd1',
    });
    expect(nullResult.docsById.size).toBe(0);
    expect(nullResult.missingIds).toEqual(['d1', 'd2']);
  });
});

describe('saveBookChangedDocs', () => {
  it('기본 호출은 활성 문서에 applyActiveDocument만 호출하고 saveDocument는 생략한다', async () => {
    const book = makeBook();
    const saveDocument = vi.fn(async () => undefined);
    const applyActiveDocument = vi.fn();
    const doc1 = makeDoc('d1', 9);
    const doc2 = makeDoc('d2', 9);
    const result = await saveBookChangedDocs(
      ['d1', 'd2'],
      new Map([
        ['d1', doc1],
        ['d2', doc2],
      ]),
      {
        adapter: { ...makeAdapter(book, async () => null), saveDocument },
        activeDocumentId: 'd1',
        applyActiveDocument,
      },
    );
    expect(result).toEqual({ savedIds: ['d1', 'd2'], failedIds: [] });
    expect(applyActiveDocument).toHaveBeenCalledWith(doc1);
    expect(saveDocument).not.toHaveBeenCalledWith('d1', expect.anything());
    expect(saveDocument).toHaveBeenCalledWith('d2', doc2);
  });

  it('persistActiveDocument=true이면 활성 문서도 saveDocument로 영속한 뒤 applyActiveDocument를 호출한다', async () => {
    const book = makeBook();
    const callOrder: string[] = [];
    const saveDocument = vi.fn(async (id: string) => {
      callOrder.push(`save:${id}`);
    });
    const applyActiveDocument = vi.fn((doc: DocumentData) => {
      callOrder.push(`apply:${doc.id}`);
    });
    const doc1 = makeDoc('d1', 9);
    const result = await saveBookChangedDocs(
      ['d1'],
      new Map([['d1', doc1]]),
      {
        adapter: { ...makeAdapter(book, async () => null), saveDocument },
        activeDocumentId: 'd1',
        applyActiveDocument,
      },
      { persistActiveDocument: true },
    );
    expect(result).toEqual({ savedIds: ['d1'], failedIds: [] });
    expect(callOrder).toEqual(['save:d1', 'apply:d1']);
  });

  it('persistActiveDocument=true에서 활성 문서 저장 실패 시 failedIds에 포함하고 applyActiveDocument를 호출하지 않는다', async () => {
    const book = makeBook();
    const saveDocument = vi.fn(async () => {
      throw new Error('save failed');
    });
    const applyActiveDocument = vi.fn();
    const doc1 = makeDoc('d1', 9);
    const result = await saveBookChangedDocs(
      ['d1'],
      new Map([['d1', doc1]]),
      {
        adapter: { ...makeAdapter(book, async () => null), saveDocument },
        activeDocumentId: 'd1',
        applyActiveDocument,
      },
      { persistActiveDocument: true },
    );
    expect(result).toEqual({ savedIds: [], failedIds: ['d1'] });
    expect(applyActiveDocument).not.toHaveBeenCalled();
  });
});
