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

export type SaveBookChangedDocsOptions = {
  /**
   * true이면 활성 문서도 `adapter.saveDocument`로 저장본에 영속한 뒤 성공 시
   * `applyActiveDocument`로 편집기에 반영한다. 출력 직전 동기화처럼 서버 저장본
   * 일치가 필수인 경로에서만 사용한다(기본 false — 기존 동작 보존).
   */
  persistActiveDocument?: boolean;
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
  options?: SaveBookChangedDocsOptions,
): Promise<SaveBookChangedDocsResult> => {
  const savedIds: string[] = [];
  const failedIds: string[] = [];
  const persistActiveDocument = options?.persistActiveDocument === true;
  for (const id of changedIds) {
    const doc = docsById.get(id);
    if (doc === undefined) continue;
    const isActive = id === ctx.activeDocumentId;
    if (isActive && !persistActiveDocument && ctx.applyActiveDocument !== undefined) {
      ctx.applyActiveDocument(doc);
      savedIds.push(id);
      continue;
    }
    try {
      await ctx.adapter.saveDocument(id, doc);
      if (isActive && ctx.applyActiveDocument !== undefined) {
        ctx.applyActiveDocument(doc);
      }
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
