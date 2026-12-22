import type { BookData, DocumentData } from 'layout-element/react';
import type { BookContextValue } from '../contexts';

export type LoadedBookDocsResult = {
  docsById: Map<string, DocumentData>;
  missingIds: string[];
};

export type SaveBookChangedDocsResult = {
  savedIds: string[];
  failedIds: string[];
};

export type LoadBookDocsMapOptions = {
  /** true(기본)면 활성 문서는 편집기 라이브 데이터(getActiveDocumentData)를 우선 사용. false면 저장본만 로드. */
  preferActiveLive?: boolean;
};

/**
 * Load all documents in a book, preferring the active editor's live document
 * data when available.
 */
export const loadBookDocsMap = async (
  book: BookData,
  ctx: Pick<BookContextValue, 'adapter' | 'activeDocumentId' | 'getActiveDocumentData'>,
  options?: LoadBookDocsMapOptions,
): Promise<LoadedBookDocsResult> => {
  const docsById = new Map<string, DocumentData>();
  const missingIds: string[] = [];
  const preferActiveLive = options?.preferActiveLive !== false;
  for (const entry of book.documents) {
    if (preferActiveLive && entry.id === ctx.activeDocumentId) {
      const live = ctx.getActiveDocumentData?.();
      if (live !== undefined) {
        docsById.set(entry.id, live);
        continue;
      }
    }
    try {
      const doc = await ctx.adapter.loadDocument(entry.id);
      if (doc === null) missingIds.push(entry.id);
      else docsById.set(entry.id, doc);
    } catch {
      missingIds.push(entry.id);
    }
  }
  return { docsById, missingIds };
};

/**
 * Save changed documents returned by a book-wide operation, applying the
 * active document back into the editor and persisting non-active documents via
 * the host adapter without silently discarding failures.
 */
export const saveBookChangedDocs = async (
  changedIds: readonly string[],
  docsById: ReadonlyMap<string, DocumentData>,
  ctx: Pick<BookContextValue, 'adapter' | 'activeDocumentId' | 'applyActiveDocument'>,
): Promise<SaveBookChangedDocsResult> => {
  const savedIds: string[] = [];
  const failedIds: string[] = [];
  for (const id of changedIds) {
    const doc = docsById.get(id);
    if (doc === undefined) continue;
    if (id === ctx.activeDocumentId && ctx.applyActiveDocument !== undefined) {
      ctx.applyActiveDocument(doc);
      savedIds.push(id);
      continue;
    }
    try {
      await ctx.adapter.saveDocument(id, doc);
      savedIds.push(id);
    } catch {
      failedIds.push(id);
    }
  }
  return { savedIds, failedIds };
};

export type BookScopedEditResult = {
  failedIds: string[];
};

/**
 * Load all book documents (preferring live active editor data), execute a
 * scoped edit callback that populates `onOtherDocumentsChanged`, persist the
 * modified non-active documents, and notify the book context.
 */
export const runBookScopedEdit = async (
  book: BookData,
  ctx: Pick<BookContextValue, 'adapter' | 'activeDocumentId' | 'notifyChanged'>,
  activeDocumentData: DocumentData,
  applyEdit: (params: {
    docsById: Map<string, DocumentData>;
    onOtherDocumentsChanged: (changed: ReadonlyMap<string, DocumentData>) => void;
  }) => void,
): Promise<BookScopedEditResult> => {
  const activeDocumentId = ctx.activeDocumentId;
  if (activeDocumentId === null) {
    throw new Error('No active book document');
  }
  const { docsById } = await loadBookDocsMap(book, {
    adapter: ctx.adapter,
    activeDocumentId,
    getActiveDocumentData: () => activeDocumentData,
  });
  const changedOthers = new Map<string, DocumentData>();
  applyEdit({
    docsById,
    onOtherDocumentsChanged: (changed) => {
      for (const [id, doc] of changed) changedOthers.set(id, doc);
    },
  });
  const { failedIds } = await saveBookChangedDocs([...changedOthers.keys()], changedOthers, {
    adapter: ctx.adapter,
    activeDocumentId,
  });
  ctx.notifyChanged();
  return { failedIds };
};
