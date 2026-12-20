import { describe, expect, it, vi } from 'vitest';
import type { BookData, DocumentData } from 'layout-element/react';
import { ErrorCode } from '@publix/core';
import type { LayoutAgentBinding } from './layout-agent-executor';
import { LayoutAgentExecutor, type BookAgentBridge } from './layout-agent-executor';
import { saveBookChangedDocs } from './book-io';
import type { BookHostAdapter } from '../contexts/book-context';

const BOOK_UID = '11111111-1111-4111-8111-111111111111';
const BINDING: LayoutAgentBinding = {
  agentKey: 'agent-1',
  agentName: 'Agent',
  scope: { kind: 'document' },
};

const makeBook = (): BookData => ({
  id: BOOK_UID,
  name: 'Book',
  documents: [
    { id: 'd1', title: 'D1', sourceRef: 'd1' },
    { id: 'd2', title: 'D2', sourceRef: 'd2' },
  ],
  styleSourceDocumentId: 'd1',
});

const makeDoc = (id: string, fontSize: number): DocumentData => ({
  id,
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles: [{ name: 'Body', textStyle: { fontSize }, paragraphStyle: {} }],
});

const createExecutor = (bridge: BookAgentBridge): LayoutAgentExecutor =>
  new LayoutAgentExecutor({
    getElement: () => null,
    getManager: () => null,
    getRevision: () => 7,
    getSummary: () => ({ pages: [] }),
    applyOps: () => ({
      ok: false,
      code: ErrorCode.OP_INVALID,
      message: 'not used',
      revision: 7,
    }),
    requestProposalApproval: async () => false,
    undo: () => undefined,
    getLastSnapshot: () => null,
    bookBridge: bridge,
  });

const makeBridge = (overrides: Partial<BookAgentBridge> = {}): BookAgentBridge & {
  savedBooks: BookData[];
} => {
  let currentBook = makeBook();
  const savedBooks: BookData[] = [];
  return {
    savedBooks,
    getBook: () => currentBook,
    getBookVersion: () => 3,
    saveBook: vi.fn(async (next: BookData) => {
      savedBooks.push(next);
      currentBook = next;
    }),
    loadDocsMap: vi.fn(async () => ({
      docsById: new Map<string, DocumentData>([
        ['d1', makeDoc('d1', 4)],
        ['d2', makeDoc('d2', 3)],
      ]),
      missingIds: [],
    })),
    saveBookChangedDocs: vi.fn(async (ids: readonly string[]) => ({
      savedIds: [...ids],
      failedIds: [],
    })),
    notifyChanged: vi.fn(),
    notifyNumberingChanged: vi.fn(),
    ...overrides,
  };
};

const baseArgs = (ops: unknown[]) => ({
  sessionKey: 'sk',
  intent: 'apply book operation',
  bookUid: BOOK_UID,
  ops,
  baseRevision: 3,
  idempotencyKey: `idem-${Math.random()}`,
});

describe('LayoutAgentExecutor.executeBookApply', () => {
  it('applies manifest ops in order and saves the book', async () => {
    const bridge = makeBridge();
    const executor = createExecutor(bridge);
    const result = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([
        {
          op: 'book.addDocument',
          document: { id: 'd3', title: 'D3', sourceRef: 'd3' },
          index: 1,
        },
        { op: 'book.reorderDocuments', orderedDocumentIds: ['d2', 'd1', 'd3'] },
        { op: 'book.setStyleSource', documentId: 'd2' },
        { op: 'book.setNumberingOptions', numberingOptions: { insertBlankPage: true } },
      ]),
    );
    expect(result).toMatchObject({
      ok: true,
      data: {
        ok: true,
        bookVersion: 3,
        changedDocumentIds: ['d3'],
      },
    });
    expect(bridge.saveBook).toHaveBeenCalledTimes(1);
    const saved = bridge.savedBooks[0];
    expect(saved?.documents.map((doc) => doc.id)).toEqual(['d2', 'd1', 'd3']);
    expect(saved?.styleSourceDocumentId).toBe('d2');
    expect(saved?.numberingOptions).toEqual({ insertBlankPage: true });

    const removed = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([{ op: 'book.removeDocument', documentId: 'd1' }]),
    );
    expect(removed).toMatchObject({ ok: true, data: { changedDocumentIds: ['d1'] } });
    expect(bridge.savedBooks.at(-1)?.documents.map((doc) => doc.id)).toEqual(['d2', 'd3']);
  });

  it('runs synchronize through the existing pipeline and applies changes to the active document', async () => {
    const applyActiveDocument = vi.fn();
    const adapter: BookHostAdapter = {
      book: makeBook(),
      activeDocumentId: null,
      loadDocument: vi.fn(async () => null),
      saveDocument: vi.fn(async () => undefined),
      saveBook: vi.fn(async () => undefined),
      openDocument: vi.fn(async () => undefined),
    };
    const saveChanged = vi.fn(
      (ids: readonly string[], docs: ReadonlyMap<string, DocumentData>) =>
        saveBookChangedDocs(ids, docs, {
          adapter,
          activeDocumentId: 'd2',
          applyActiveDocument,
        }),
    );
    const bridge = makeBridge({
      saveBookChangedDocs: saveChanged,
    });
    const executor = createExecutor(bridge);
    const result = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([{ op: 'book.synchronize', options: { paragraphStyles: true } }]),
    );
    expect(result).toMatchObject({ ok: true, data: { changedDocumentIds: ['d2'] } });
    expect(bridge.loadDocsMap).toHaveBeenCalledTimes(1);
    expect(saveChanged).toHaveBeenCalledTimes(1);
    expect(applyActiveDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'd2',
        styles: [expect.objectContaining({ name: 'Body', textStyle: { fontSize: 4 } })],
      }),
    );
    expect(adapter.saveDocument).not.toHaveBeenCalled();
    expect(bridge.notifyChanged).toHaveBeenCalledTimes(1);
    expect(bridge.notifyNumberingChanged).toHaveBeenCalledTimes(1);
  });

  it('runs updateAll through processBookDocuments pipeline', async () => {
    const bridge = makeBridge({
      saveBookChangedDocs: vi.fn(async () => ({ savedIds: [], failedIds: [] })),
    });
    const executor = createExecutor(bridge);
    const result = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([{ op: 'book.updateAll' }]),
    );
    expect(result.ok).toBe(true);
    expect(bridge.loadDocsMap).toHaveBeenCalledTimes(1);
    expect(bridge.saveBookChangedDocs).toHaveBeenCalledTimes(1);
    expect(bridge.notifyChanged).toHaveBeenCalledTimes(1);
    expect(bridge.notifyNumberingChanged).toHaveBeenCalledTimes(1);
  });

  it('rejects baseRevision mismatch with VERSION_CONFLICT, wrong bookUid and invalid ops', async () => {
    const bridge = makeBridge();
    const executor = createExecutor(bridge);
    const conflict = await executor.executeBookApply(BINDING, 'sk', {
      ...baseArgs([{ op: 'book.updateAll' }]),
      baseRevision: 2,
    });
    expect(conflict).toMatchObject({ ok: false, code: ErrorCode.VERSION_CONFLICT });

    const wrongBook = await executor.executeBookApply(BINDING, 'sk', {
      ...baseArgs([{ op: 'book.updateAll' }]),
      bookUid: '22222222-2222-4222-8222-222222222222',
    });
    expect(wrongBook).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });

    const invalid = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([{ op: 'book.removeDocument' }]),
    );
    expect(invalid).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it('replays an idempotent book op and rejects a replay with a different intent', async () => {
    const bridge = makeBridge();
    const executor = createExecutor(bridge);
    const args = {
      ...baseArgs([{ op: 'book.setNumberingOptions', numberingOptions: { insertBlankPage: true } }]),
      idempotencyKey: 'idem-intent',
    };
    const first = await executor.executeBookApply(BINDING, 'sk', args);
    expect(first.ok).toBe(true);
    expect(bridge.saveBook).toHaveBeenCalledTimes(1);

    const replay = await executor.executeBookApply(BINDING, 'sk', args);
    expect(replay).toEqual(first);
    expect(bridge.saveBook).toHaveBeenCalledTimes(1);

    const conflict = await executor.executeBookApply(BINDING, 'sk', {
      ...args,
      intent: 'a different intent',
    });
    expect(conflict).toMatchObject({ ok: false, code: ErrorCode.IDEMPOTENCY_CONFLICT });
  });

  it('rejects non-document scope with OP_NOT_ALLOWED', async () => {
    const bridge = makeBridge();
    const executor = createExecutor(bridge);
    const result = await executor.executeBookApply(
      { ...BINDING, scope: { kind: 'pages', pageIds: ['p1'] } },
      'sk',
      baseArgs([{ op: 'book.updateAll' }]),
    );
    expect(result).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
    expect(bridge.saveBook).not.toHaveBeenCalled();
  });

  it('reports failedIds from saveBookChangedDocs instead of succeeding silently', async () => {
    const bridge = makeBridge({
      saveBookChangedDocs: vi.fn(async () => ({ savedIds: ['d1'], failedIds: ['d2'] })),
    });
    const executor = createExecutor(bridge);
    const result = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([{ op: 'book.synchronize', options: { colors: true } }]),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(ErrorCode.INTERNAL_ERROR);
      expect(result.message).toContain('d2');
    }
  });

  it('pre-validates manifest ops before flushing and omits no-op removeDocument from changedDocumentIds', async () => {
    const bridge = makeBridge();
    const executor = createExecutor(bridge);
    const badBatch = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([
        { op: 'book.setNumberingOptions', numberingOptions: { insertBlankPage: true } },
        { op: 'book.setStyleSource', documentId: 'non-existent' },
      ]),
    );
    expect(badBatch.ok).toBe(false);
    expect(bridge.saveBook).not.toHaveBeenCalled();

    const noopRemove = await executor.executeBookApply(
      BINDING,
      'sk',
      baseArgs([{ op: 'book.removeDocument', documentId: 'missing-id' }]),
    );
    expect(noopRemove.ok).toBe(true);
    if (noopRemove.ok) {
      expect((noopRemove.data as { changedDocumentIds: string[] }).changedDocumentIds).toEqual([]);
    }
  });
});
