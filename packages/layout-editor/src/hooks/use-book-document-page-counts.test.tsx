import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BookData, DocumentData } from 'layout-element/react';
import { useBookDocumentPageCounts } from './use-book-document-page-counts';

const makeBook = (): BookData => ({
  id: 'b1',
  name: 'Book',
  documents: [
    { id: 'd1', title: 'D1', sourceRef: 'd1' },
    { id: 'd2', title: 'D2', sourceRef: 'd2' },
  ],
});

const makeDoc = (count: number): DocumentData => ({
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  pages: Array.from({ length: count }, (_, i) => ({
    id: `p-${i}`,
    width: 100,
    height: 100,
    columns: 1,
    gap: 0,
    paragraphStyle: {},
    textStyle: {},
  })),
});

describe('useBookDocumentPageCounts', () => {
  it('uses live active page data and loads only the other documents', async () => {
    const loadDocument = vi.fn(async (id: string) => (id === 'd2' ? makeDoc(3) : null));
    const active = makeDoc(4);
    const { result } = renderHook(() =>
      useBookDocumentPageCounts(makeBook(), loadDocument, {
        activeDocumentId: 'd1',
        activePageData: active,
        useLiveActive: true,
      }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(loadDocument).toHaveBeenCalledWith('d2');
    expect(loadDocument).not.toHaveBeenCalledWith('d1');
    expect(result.current.pageCounts.get('d1')).toBe(4);
    expect(result.current.pageCounts.get('d2')).toBe(3);
    expect(result.current.missingDocumentIds.size).toBe(0);
  });

  it('loads the active document from the adapter in snapshot mode (useLiveActive=false)', async () => {
    const loadDocument = vi.fn(async (id: string) => makeDoc(id === 'd1' ? 2 : 5));
    const { result } = renderHook(() =>
      useBookDocumentPageCounts(makeBook(), loadDocument, {
        activeDocumentId: 'd1',
        activePageData: makeDoc(9),
        useLiveActive: false,
      }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(loadDocument).toHaveBeenCalledWith('d1');
    expect(result.current.pageCounts.get('d1')).toBe(2);
    expect(result.current.pageCounts.get('d2')).toBe(5);
  });

  it('records missing documents and reloads on revision change', async () => {
    const loadDocument = vi.fn(async (id: string) => (id === 'd2' ? null : makeDoc(2)));
    const { result, rerender } = renderHook(
      ({ revision }: { revision: number }) =>
        useBookDocumentPageCounts(makeBook(), loadDocument, { revision }),
      { initialProps: { revision: 0 } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.missingDocumentIds.has('d2')).toBe(true);
    expect(result.current.pageCounts.get('d1')).toBe(2);

    loadDocument.mockImplementation(async (id: string) => makeDoc(id === 'd2' ? 4 : 2));
    rerender({ revision: 1 });
    await waitFor(() => expect(result.current.pageCounts.get('d2')).toBe(4));
    expect(result.current.missingDocumentIds.has('d2')).toBe(false);
  });
});
