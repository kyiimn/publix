import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookHostAdapter } from '@publix/layout-editor';
import type { BookData, DocumentData } from 'layout-element/react';
import { printBook } from './print-book';

const makeBook = (): BookData => ({
  id: 'b1',
  name: 'Book',
  documents: [
    { id: 'd1', title: 'D1', sourceRef: 'd1' },
    { id: 'd2', title: 'D2', sourceRef: 'd2' },
  ],
});

const makeAdapter = (overrides: Partial<BookHostAdapter> = {}): BookHostAdapter => ({
  book: makeBook(),
  activeDocumentId: 'd1',
  loadDocument: vi.fn(async (): Promise<DocumentData | null> => null),
  saveDocument: vi.fn(async () => undefined),
  saveBook: vi.fn(async () => undefined),
  openDocument: vi.fn(async () => undefined),
  exportBookPdf: vi.fn(async () => ({ jobUid: 'job-1' })),
  getOutputJob: vi.fn(async () => ({ status: 'COMPLETED' as const })),
  ...overrides,
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('printBook', () => {
  it('exports, downloads the completed PDF, opens a hidden iframe and calls print with cleanup', async () => {
    const adapter = makeAdapter();
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      blob: async () => blob,
    }));
    vi.stubGlobal('fetch', fetchMock);
    const createObjectURL = vi.fn(() => 'blob:mock-pdf');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });

    const promise = printBook(adapter, makeBook(), ['d2']);
    await vi.waitFor(() => {
      expect(document.querySelector('iframe')).not.toBeNull();
    });
    const iframe = document.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe.src).toBe('blob:mock-pdf');
    const printSpy = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', {
      value: { focus: vi.fn(), print: printSpy },
      configurable: true,
    });
    iframe.dispatchEvent(new Event('load'));

    const result = await promise;
    expect(adapter.exportBookPdf).toHaveBeenCalledWith(makeBook(), ['d2']);
    expect(adapter.getOutputJob).toHaveBeenCalledWith('job-1');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/output-jobs/job-1/download'),
      expect.objectContaining({ credentials: 'include' }),
    );
    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-pdf');
    expect(result).toEqual({ jobUid: 'job-1', bytes: blob.size });
    await vi.waitFor(() => {
      expect(document.querySelector('iframe')).toBeNull();
    });
  });

  it('propagates FAILED and CANCELLED jobs and rejects unsupported adapters', async () => {
    await expect(
      printBook(makeAdapter({ exportBookPdf: undefined }), makeBook()),
    ).rejects.toThrow('지원하지 않습니다');

    await expect(
      printBook(
        makeAdapter({
          getOutputJob: vi.fn(async () => ({ status: 'FAILED' as const, errorMessage: '렌더 실패' })),
        }),
        makeBook(),
      ),
    ).rejects.toThrow('렌더 실패');

    await expect(
      printBook(
        makeAdapter({ getOutputJob: vi.fn(async () => ({ status: 'CANCELLED' as const })) }),
        makeBook(),
      ),
    ).rejects.toThrow('취소');
  });

  it('aborts polling/download when AbortSignal fires and rejects on timeout or download error', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      printBook(
        makeAdapter({ getOutputJob: vi.fn(async () => ({ status: 'QUEUED' as const })) }),
        makeBook(),
        undefined,
        { signal: controller.signal },
      ),
    ).rejects.toThrow('취소');

    await expect(
      printBook(
        makeAdapter({ getOutputJob: vi.fn(async () => ({ status: 'QUEUED' as const })) }),
        makeBook(),
        undefined,
        { timeoutMs: 0 },
      ),
    ).rejects.toThrow('시간이 초과');

    const fetchMock = vi.fn(async () => ({ ok: false, status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(printBook(makeAdapter(), makeBook())).rejects.toThrow('내려받지 못했습니다');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/output-jobs/job-1/download'),
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('cleans up iframe and revokes blob URL when iframe fails to load', async () => {
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, blob: async () => blob })),
    );
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      value: vi.fn(() => 'blob:err-pdf'),
      configurable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });

    const promise = printBook(makeAdapter(), makeBook());
    await vi.waitFor(() => {
      expect(document.querySelector('iframe')).not.toBeNull();
    });
    const iframe = document.querySelector('iframe') as HTMLIFrameElement;
    iframe.dispatchEvent(new Event('error'));

    await expect(promise).rejects.toThrow('불러오지 못했습니다');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:err-pdf');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('cleans up iframe and revokes blob URL when iframe load times out', async () => {
    vi.useFakeTimers();
    try {
      const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: true, blob: async () => blob })),
      );
      const revokeObjectURL = vi.fn();
      Object.defineProperty(URL, 'createObjectURL', {
        value: vi.fn(() => 'blob:timeout-pdf'),
        configurable: true,
      });
      Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });

      const promise = printBook(makeAdapter(), makeBook());
      // Let microtasks flush so iframe is appended.
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
      expect(document.querySelector('iframe')).not.toBeNull();
      const expectation = expect(promise).rejects.toThrow('시간이 초과');
      await vi.advanceTimersByTimeAsync(30_000);
      await expectation;
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:timeout-pdf');
      expect(document.querySelector('iframe')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
