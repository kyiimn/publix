import { createLogger } from '@publix/core';
import type { BookData, DocumentData } from 'layout-element/react';
import type { BookContextValue } from '../contexts';

const logger = createLogger('BookIo');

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
  /** 문서 하나를 확보한 직후 호출된다(누락 문서는 호출하지 않음). 읽은 시점의 버전 기록용. */
  onDocumentLoaded?: (documentId: string) => void;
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
        options?.onDocumentLoaded?.(entry.id);
        continue;
      }
    }
    try {
      const doc = await ctx.adapter.loadDocument(entry.id);
      if (doc === null) missingIds.push(entry.id);
      else {
        docsById.set(entry.id, doc);
        options?.onDocumentLoaded?.(entry.id);
      }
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
  let persisted = false;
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
      persisted = true;
      if (isActive && ctx.applyActiveDocument !== undefined) {
        ctx.applyActiveDocument(doc);
      }
      savedIds.push(id);
    } catch {
      failedIds.push(id);
    }
  }
  if (persisted) {
    // 문서 저장은 이미 끝났으므로 상태 재조회 실패를 저장 실패로 보고하지 않는다.
    await ctx.adapter.refreshDocumentStatus?.().catch((error: unknown) => {
      logger.warn('Failed to refresh book document status after save', { error });
    });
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
    throw new Error('활성 북 문서가 없습니다.');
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
