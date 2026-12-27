import type { BookDocumentItemResponse } from '@publix/dtp-dto';
import type { BookDocumentEntry } from 'layout-element/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  bigintFetch: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
  bigintFetch: (...args: unknown[]) => mocks.bigintFetch(...args),
}));

const { createApiBookAdapter, getOutputJob } = await import('./api-book-adapter');
const { ApiError } = await import('@publix/core');

const detail = {
  uid: 'b1',
  companyUid: 'c1',
  editionUid: 'e1',
  name: 'Book',
  description: null,
  version: 1,
  styleSourceDocUid: 'd1',
  numberingOptions: null,
  syncOptions: null,
  documents: [
    {
      uid: 'bd1',
      documentUid: 'd1',
      title: 'D1',
      sourceRef: 'd1',
      sourceSlotUid: null,
      expectedPages: null,
      assignedUserUid: null,
      sortOrder: 0,
      version: 1,
      isLock: false,
      lockUserUid: null,
      lockUserName: null,
      lockExpiresAt: null,
      documentContentUpdatedAt: '2026-12-19T01:00:00.000Z',
      numberingRefreshedAt: '2026-12-19T02:00:00.000Z',
    },
    {
      uid: 'bd2',
      documentUid: 'd2',
      title: 'D2',
      sourceRef: 'd2',
      sourceSlotUid: null,
      expectedPages: null,
      assignedUserUid: null,
      sortOrder: 1,
      version: 1,
      isLock: true,
      lockUserUid: 'u9',
      lockUserName: '다른 편집자',
      lockExpiresAt: '2026-12-19T03:00:00.000Z',
      documentContentUpdatedAt: '2026-12-19T01:30:00.000Z',
      numberingRefreshedAt: '2026-12-19T01:00:00.000Z',
    },
  ],
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
};

describe('createApiBookAdapter', () => {
  beforeEach(() => {
    mocks.fetchApi.mockReset();
    mocks.bigintFetch.mockReset();
  });

  it('maps loadDocument/saveDocument/saveBook/heartbeat/export endpoints', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return detail;
      if (endpoint === '/documents/d1/content' && method === 'GET') {
        return { data: { id: 'd1', pages: [] }, version: 3 };
      }
      if (endpoint === '/documents/d1/content' && method === 'PUT') return { version: 4 };
      if (endpoint === '/documents/d1/lock/heartbeat') return { lockExpiresAt: '2026-12-19T01:05:00.000Z' };
      if (endpoint === '/books/b1/export-pdf' && method === 'POST') {
        return { jobUid: 'job-1', status: 'QUEUED' };
      }
      if (endpoint === '/books/b1' && method === 'PATCH') {
        const body = JSON.parse((options?.body as string | undefined) ?? '{}') as Record<string, unknown>;
        return {
          ...detail,
          ...(body.styleSourceDocUid !== undefined && { styleSourceDocUid: body.styleSourceDocUid }),
          version: 2,
        };
      }
      return undefined;
    });

    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    expect(adapter.book?.id).toBe('b1');
    expect(adapter.book?.documents.map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(adapter.activeDocumentId).toBe('d1');
    expect(adapter.documentStatus?.get('d2')).toEqual({
      isLock: true,
      lockUserName: '다른 편집자',
      lockExpiresAt: '2026-12-19T03:00:00.000Z',
      documentContentUpdatedAt: '2026-12-19T01:30:00.000Z',
      numberingRefreshedAt: '2026-12-19T01:00:00.000Z',
    });

    const doc = await adapter.loadDocument('d1');
    expect(doc?.id).toBe('d1');
    expect(mocks.fetchApi).toHaveBeenCalledWith('/documents/d1/content');

    await adapter.saveDocument('d1', { id: 'd1', pages: [] } as unknown as Parameters<typeof adapter.saveDocument>[1]);
    const putCall = mocks.fetchApi.mock.calls.find(
      ([endpoint, options]) => endpoint === '/documents/d1/content' && (options as RequestInit | undefined)?.method === 'PUT',
    );
    expect(putCall).toBeTruthy();
    expect(JSON.parse((putCall?.[1] as RequestInit).body as string)).toMatchObject({
      baseVersion: 3,
      data: { id: 'd1', pages: [] },
    });

    await adapter.heartbeatDocumentLock?.('d1');
    expect(mocks.fetchApi).toHaveBeenCalledWith('/documents/d1/lock/heartbeat', expect.objectContaining({ method: 'POST' }));

    const book1 = adapter.book;
    if (!book1) throw new Error('expected adapter.book');
    const exported = await adapter.exportBookPdf?.(book1);
    expect(exported).toEqual({ jobUid: 'job-1' });
    const exportBody = JSON.parse(
      (mocks.fetchApi.mock.calls.find(
        ([endpoint, options]) =>
          endpoint === '/books/b1/export-pdf' && (options as RequestInit | undefined)?.method === 'POST',
      )?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(exportBody).toEqual({});

    await adapter.exportBookPdf?.(book1, ['d2']);
    const subsetBody = JSON.parse(
      (mocks.fetchApi.mock.calls.filter(
        ([endpoint, options]) =>
          endpoint === '/books/b1/export-pdf' && (options as RequestInit | undefined)?.method === 'POST',
      ).at(-1)?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(subsetBody).toEqual({ documentUids: ['d2'] });

    await adapter.exportBookPdf?.(book1, ['d2'], {
      pdfx4: { outputIntent: 'fogra39', spotColorPolicy: 'preserve' },
      printMarks: { cropMarks: true, bleedMarks: false },
      outputMode: 'spreads',
    });
    const pdfx4Body = JSON.parse(
      (mocks.fetchApi.mock.calls.filter(
        ([endpoint, options]) =>
          endpoint === '/books/b1/export-pdf' && (options as RequestInit | undefined)?.method === 'POST',
      ).at(-1)?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(pdfx4Body).toEqual({
      documentUids: ['d2'],
      options: {
        pdfx4: { outputIntent: 'fogra39', spotColorPolicy: 'preserve' },
        printMarks: { cropMarks: true, bleedMarks: false },
        outputMode: 'spreads',
      },
    });

    await adapter.exportBookPdf?.(book1, undefined, {
      pdfx4: { outputIntent: 'wan-ifra-newspaper26v5' },
    });
    const pdfx4OnlyBody = JSON.parse(
      (mocks.fetchApi.mock.calls.filter(
        ([endpoint, options]) =>
          endpoint === '/books/b1/export-pdf' && (options as RequestInit | undefined)?.method === 'POST',
      ).at(-1)?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(pdfx4OnlyBody).toEqual({
      options: {
        pdfx4: { outputIntent: 'wan-ifra-newspaper26v5' },
      },
    });

    await adapter.exportBookPdf?.(book1, undefined, {
      pdfx1a: { outputIntent: 'fogra39', flattenDpi: 600, flattenQuality: 90 },
    });
    const pdfx1aBody = JSON.parse(
      (mocks.fetchApi.mock.calls.filter(
        ([endpoint, options]) =>
          endpoint === '/books/b1/export-pdf' && (options as RequestInit | undefined)?.method === 'POST',
      ).at(-1)?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(pdfx1aBody).toEqual({
      options: {
        pdfx1a: { outputIntent: 'fogra39', flattenDpi: 600, flattenQuality: 90 },
      },
    });

    await adapter.saveBook({ ...book1, styleSourceDocumentId: 'd2' });
    const patchCall = mocks.fetchApi.mock.calls.find(
      ([endpoint, options]) => endpoint === '/books/b1' && (options as RequestInit | undefined)?.method === 'PATCH',
    );
    expect(patchCall).toBeTruthy();
    expect(JSON.parse((patchCall?.[1] as RequestInit).body as string)).toMatchObject({
      styleSourceDocUid: 'd2',
      version: 1,
    });
    expect(adapter.book?.styleSourceDocumentId).toBe('d2');

    mocks.bigintFetch.mockResolvedValueOnce({ uid: 'job-1', status: 'COMPLETED', bytes: 10n });
    const job = await getOutputJob('job-1');
    expect(mocks.bigintFetch).toHaveBeenCalledWith('/output-jobs/job-1');
    expect(job?.status).toBe('COMPLETED');
  });

  it('propagates 409 DOCUMENT_LOCKED and EDITION_IMMUTABLE errors', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return detail;
      if (endpoint === '/documents/d1/content' && method === 'GET') {
        return { data: { id: 'd1', pages: [] }, version: 1 };
      }
      if (endpoint === '/documents/d1/content' && method === 'PUT') {
        throw new ApiError(409, 'locked', {}, 'DOCUMENT_LOCKED');
      }
      if (endpoint === '/books/b1' && method === 'PATCH') {
        throw new ApiError(409, 'immutable', {}, 'EDITION_IMMUTABLE');
      }
      return undefined;
    });

    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    await adapter.loadDocument('d1');
    await expect(
      adapter.saveDocument('d1', { id: 'd1', pages: [] } as unknown as Parameters<typeof adapter.saveDocument>[1]),
    ).rejects.toMatchObject({ status: 409, code: 'DOCUMENT_LOCKED' });
    const book2 = adapter.book;
    if (!book2) throw new Error('expected adapter.book');
    await expect(
      adapter.saveBook({ ...book2, name: '새 북' }),
    ).rejects.toMatchObject({ status: 409, code: 'EDITION_IMMUTABLE' });
  });

  it('refreshes snapshot after partial saveBook failure and maps adapter.getOutputJob', async () => {
    let getCount = 0;
    const secondDoc = detail.documents[1];
    if (!secondDoc) throw new Error('expected second document fixture');
    const updatedDetail = { ...detail, version: 2, documents: [secondDoc] };
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') {
        getCount += 1;
        return getCount === 1 ? detail : updatedDetail;
      }
      if (endpoint === '/books/b1/documents/d1' && method === 'DELETE') {
        return undefined;
      }
      if (endpoint === '/books/b1' && method === 'PATCH') {
        throw new ApiError(409, 'version conflict', {}, 'VERSION_CONFLICT');
      }
      return undefined;
    });

    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    const book3 = adapter.book;
    if (!book3) throw new Error('expected adapter.book');
    await expect(
      adapter.saveBook({
        ...book3,
        documents: book3.documents.filter((d) => d.id !== 'd1'),
        name: 'Updated',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect(getCount).toBe(3);
    expect(adapter.book?.documents.map((d) => d.id)).toEqual(['d2']);

    mocks.bigintFetch.mockResolvedValueOnce({
      uid: 'job-2',
      status: 'RUNNING',
      progress: 50,
      errorMessage: null,
      bytes: 0n,
    });
    const job = await adapter.getOutputJob?.('job-2');
    expect(job).toEqual({ status: 'RUNNING', progress: 50, errorMessage: null });
  });

  it('maps cached seeds and PATCHes changed or cleared seeds', async () => {
    const seeds: Pick<BookDocumentEntry, 'cachedListSeeds' | 'cachedNoteSeeds'> = {
      cachedListSeeds: {
        ol: { counters: [2], levelTypes: ['decimal'], prevLevel: 0 },
      },
      cachedNoteSeeds: { footnote: 3 },
    };
    const detailWithSeeds = {
      ...detail,
      documents: detail.documents.map(
        (doc, index): BookDocumentItemResponse =>
          index === 0 ? { ...doc, ...seeds } : doc,
      ),
    };
    let serverDetail: typeof detailWithSeeds = detailWithSeeds;
    const patchBodies: Array<Record<string, unknown>> = [];
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return serverDetail;
      if (endpoint === '/books/b1/documents/d1' && method === 'PATCH') {
        const body = JSON.parse((options?.body as string | undefined) ?? '{}') as Record<string, unknown>;
        patchBodies.push(body);
        serverDetail = {
          ...serverDetail,
          documents: serverDetail.documents.map((doc, index): BookDocumentItemResponse => {
            if (index !== 0) return doc;
            const { cachedListSeeds: _oldList, cachedNoteSeeds: _oldNote, ...rest } = doc;
            const listBody = body['cachedListSeeds'] as typeof seeds.cachedListSeeds | null | undefined;
            const noteBody = body['cachedNoteSeeds'] as typeof seeds.cachedNoteSeeds | null | undefined;
            return {
              ...rest,
              ...(listBody !== undefined && listBody !== null && { cachedListSeeds: listBody }),
              ...(noteBody !== undefined && noteBody !== null && { cachedNoteSeeds: noteBody }),
            };
          }),
        };
        const updatedDoc = serverDetail.documents[0];
        if (!updatedDoc) throw new Error('expected updated document');
        return { ...updatedDoc };
      }
      return undefined;
    });

    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    expect(adapter.book?.documents[0]?.cachedListSeeds).toEqual(seeds.cachedListSeeds);
    expect(adapter.book?.documents[0]?.cachedNoteSeeds).toEqual(seeds.cachedNoteSeeds);

    const nextSeeds: Pick<BookDocumentEntry, 'cachedListSeeds'> = {
      cachedListSeeds: {
        ol: { counters: [3, 1], levelTypes: ['decimal', 'lower-alpha'], prevLevel: 1 },
      },
    };
    const book4 = adapter.book;
    if (!book4) throw new Error('expected adapter.book');
    await adapter.saveBook({
      ...book4,
      documents: book4.documents.map((doc, index) => {
        if (index !== 0) return doc;
        const { cachedNoteSeeds: _removedNote, ...rest } = doc;
        return { ...rest, ...nextSeeds };
      }),
    });
    expect(patchBodies).toHaveLength(1);
    expect(patchBodies[0]).toMatchObject({
      cachedListSeeds: nextSeeds.cachedListSeeds,
      cachedNoteSeeds: null,
    });

    const book5 = adapter.book;
    if (!book5) throw new Error('expected adapter.book');
    await adapter.saveBook(book5);
    expect(patchBodies).toHaveLength(1);
  });

  it('derives canEditDocuments from edition status and omits it when edition is absent', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/books/b1') return detail;
      return undefined;
    });
    const makeEdition = (status: string): Parameters<typeof createApiBookAdapter>[0]['edition'] =>
      ({
        uid: 'e1',
        companyUid: 'c1',
        titleUid: 't1',
        name: 'Ed',
        status,
      }) as unknown as Parameters<typeof createApiBookAdapter>[0]['edition'];

    const draft = await createApiBookAdapter({
      bookUid: 'b1',
      edition: makeEdition('DRAFT'),
    });
    expect(draft.canEditDocuments).toBe(true);
    for (const status of ['IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED']) {
      const adapter = await createApiBookAdapter({
        bookUid: 'b1',
        edition: makeEdition(status),
      });
      expect(adapter.canEditDocuments).toBe(false);
    }
    const withoutEdition = await createApiBookAdapter({ bookUid: 'b1' });
    expect(withoutEdition.canEditDocuments).toBeUndefined();
  });

  it('passes through saveDocumentAsTemplate only when provided', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/books/b1') return detail;
      return undefined;
    });
    const callback = vi.fn(async () => undefined);
    const adapter = await createApiBookAdapter({
      bookUid: 'b1',
      saveDocumentAsTemplate: callback,
    });
    expect(adapter.saveDocumentAsTemplate).toBe(callback);
    await adapter.saveDocumentAsTemplate?.('d1');
    expect(callback).toHaveBeenCalledWith('d1');

    const withoutCallback = await createApiBookAdapter({ bookUid: 'b1' });
    expect('saveDocumentAsTemplate' in withoutCallback).toBe(false);
  });

  it('sends documentTemplateUid for non-UUID new entries and remaps idMap from the response', async () => {
    let serverDetail = detail;
    const postBodies: Array<Record<string, unknown>> = [];
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return serverDetail;
      if (endpoint === '/books/b1/documents' && method === 'POST') {
        const body = JSON.parse((options?.body as string | undefined) ?? '{}') as Record<string, unknown>;
        postBodies.push(body);
        const baseDoc = detail.documents[0];
        if (!baseDoc) throw new Error('expected base document fixture');
        serverDetail = {
          ...serverDetail,
          version: serverDetail.version + 1,
          documents: [
            ...serverDetail.documents,
            {
              ...baseDoc,
              uid: 'bd3',
              documentUid: 'server-new-uid',
              title: String(body.title),
              sourceRef: 'server-new-uid',
              sortOrder: 2,
            },
          ],
        };
        return { documentUid: 'server-new-uid' };
      }
      return undefined;
    });

    const adapter = await createApiBookAdapter({
      bookUid: 'b1',
      activeDocumentId: 'd1',
      resolveNewDocumentTemplateUid: (entry) =>
        entry.title === 'New Doc' ? 'template-uid-1' : undefined,
    });
    const book6 = adapter.book;
    if (!book6) throw new Error('expected adapter.book');
    await adapter.saveBook({
      ...book6,
      documents: [
        ...book6.documents,
        { id: 'new-entry', title: 'New Doc', sourceRef: 'new-document:new-entry' },
      ],
    });

    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]).toMatchObject({
      title: 'New Doc',
      documentTemplateUid: 'template-uid-1',
    });
    expect(adapter.book?.documents.map((doc) => doc.id)).toContain('server-new-uid');
    expect(
      adapter.book?.documents.find((doc) => doc.id === 'server-new-uid')?.sourceRef,
    ).toBe('server-new-uid');
    expect(adapter.book?.documents.some((doc) => doc.id === 'new-entry')).toBe(false);
  });

  it('throws before network calls when a non-UUID new entry has no template uid', async () => {
    const postBodies: Array<Record<string, unknown>> = [];
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return detail;
      if (endpoint === '/books/b1/documents' && method === 'POST') {
        postBodies.push(JSON.parse((options?.body as string | undefined) ?? '{}') as Record<string, unknown>);
        return { documentUid: 'unexpected' };
      }
      return undefined;
    });
    const adapter = await createApiBookAdapter({ bookUid: 'b1' });
    const book7 = adapter.book;
    if (!book7) throw new Error('expected adapter.book');
    await expect(
      adapter.saveBook({
        ...book7,
        documents: [
          ...book7.documents,
          { id: 'new-entry', title: 'New Doc', sourceRef: 'new-document:new-entry' },
        ],
      }),
    ).rejects.toThrow('새 문서 추가에는 문서 템플릿 선택이 필요합니다.');
    expect(postBodies).toHaveLength(0);
  });

  it('markDocumentsRefreshed PATCHes the endpoint and refreshes book/status snapshots', async () => {
    const updatedDetail = {
      ...detail,
      version: 2,
      documents: detail.documents.map((doc, index) =>
        index === 0 ? { ...doc, numberingRefreshedAt: '2026-12-20T00:00:00.000Z' } : doc,
      ),
    };
    let patchedBody: Record<string, unknown> | undefined;
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return detail;
      if (endpoint === '/books/b1/documents/numbering-refreshed' && method === 'PATCH') {
        patchedBody = JSON.parse((options?.body as string | undefined) ?? '{}') as Record<
          string,
          unknown
        >;
        return updatedDetail;
      }
      return undefined;
    });
    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    await adapter.markDocumentsRefreshed?.([
      { documentId: 'd1', version: 1 },
      { documentId: 'd2', version: 1 },
    ]);
    expect(patchedBody).toEqual({
      documents: [
        { documentUid: 'd1', version: 1 },
        { documentUid: 'd2', version: 1 },
      ],
    });
    expect(adapter.documentStatus?.get('d1')?.numberingRefreshedAt).toBe(
      '2026-12-20T00:00:00.000Z',
    );
    expect(adapter.getBookVersion?.()).toBe(2);
  });

  it('getDocumentVersion returns the last loaded or saved version', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return detail;
      if (endpoint === '/documents/d1/content' && method === 'GET') {
        return { data: { id: 'd1', pages: [] }, version: 3 };
      }
      if (endpoint === '/documents/d1/content' && method === 'PUT') return { version: 4 };
      return undefined;
    });
    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    expect(adapter.getDocumentVersion?.('d1')).toBeUndefined();
    await adapter.loadDocument('d1');
    expect(adapter.getDocumentVersion?.('d1')).toBe(3);
    await adapter.saveDocument(
      'd1',
      { id: 'd1', pages: [] } as unknown as Parameters<typeof adapter.saveDocument>[1],
    );
    expect(adapter.getDocumentVersion?.('d1')).toBe(4);
  });

  it('refreshDocumentStatus updates only the status map', async () => {
    const refreshedDetail = {
      ...detail,
      version: 5,
      documents: detail.documents.map((doc, index) =>
        index === 0 ? { ...doc, numberingRefreshedAt: '2026-12-21T00:00:00.000Z' } : doc,
      ),
    };
    let getCount = 0;
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') {
        getCount += 1;
        return getCount === 1 ? detail : refreshedDetail;
      }
      return undefined;
    });
    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    const bookRef = adapter.book;
    await adapter.refreshDocumentStatus?.();
    expect(adapter.documentStatus?.get('d1')?.numberingRefreshedAt).toBe(
      '2026-12-21T00:00:00.000Z',
    );
    expect(adapter.book).toBe(bookRef);
    expect(adapter.getBookVersion?.()).toBe(1);
  });

  it('loads printSpec from edition response when provided', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/books/b1') return detail;
      return undefined;
    });
    const adapter = await createApiBookAdapter({
      bookUid: 'b1',
      edition: {
        uid: 'e1',
        companyUid: 'c1',
        titleUid: 't1',
        name: 'Ed 1',
        status: 'DRAFT',
        publicationType: 'BOOK',
        bindingType: 'SADDLE_STITCH',
        paperThicknessMm: 0.12,
        boardThicknessMm: null,
      } as unknown as Parameters<typeof createApiBookAdapter>[0]['edition'],
    });
    expect(adapter.printSpec).toEqual({
      bindingType: 'SADDLE_STITCH',
      paperThicknessMm: 0.12,
      boardThicknessMm: null,
    });
  });

  it('omits options when empty object is passed to exportBookPdf and propagates errors', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (endpoint === '/books/b1' && method === 'GET') return detail;
      if (endpoint === '/books/b1/export-pdf' && method === 'POST') {
        return { jobUid: 'job-empty', status: 'QUEUED' };
      }
      return undefined;
    });

    const adapter = await createApiBookAdapter({ bookUid: 'b1', activeDocumentId: 'd1' });
    const book = adapter.book;
    if (!book) throw new Error('expected adapter.book');

    await adapter.exportBookPdf?.(book, undefined, {});
    const exportCall = mocks.fetchApi.mock.calls.find(
      ([endpoint, options]) =>
        endpoint === '/books/b1/export-pdf' && (options as RequestInit | undefined)?.method === 'POST',
    );
    expect(JSON.parse((exportCall?.[1] as RequestInit).body as string)).toEqual({});

    mocks.fetchApi.mockRejectedValueOnce(new ApiError(500, 'export failed', {}, 'INTERNAL_ERROR'));
    await expect(adapter.exportBookPdf?.(book, undefined, {})).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
    });

    mocks.bigintFetch.mockRejectedValueOnce(new ApiError(404, 'not found', {}, 'NOT_FOUND'));
    await expect(getOutputJob('missing-job')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});
