import type { BookOp } from '@publix/dto';
import {
  resolveBookStyleSourceId as resolveEngineBookStyleSourceId,
  type BookData,
  type BookDocumentEntry,
} from 'layout-element/react';

/**
 * Insert a document entry into the book manifest at the given index (or appended).
 *
 * @param book - Source book manifest.
 * @param entry - Entry to insert.
 * @param index - Optional target index (clamped).
 * @returns New manifest with the entry inserted.
 * @throws This function does not throw.
 */
export const addBookDocument = (
  book: BookData,
  entry: BookDocumentEntry,
  index?: number,
): BookData => {
  const withoutExisting = book.documents.filter((doc) => doc.id !== entry.id);
  const targetIndex =
    index === undefined
      ? withoutExisting.length
      : Math.max(0, Math.min(withoutExisting.length, Math.floor(index)));
  const documents = [
    ...withoutExisting.slice(0, targetIndex),
    entry,
    ...withoutExisting.slice(targetIndex),
  ];
  return { ...book, documents };
};

/**
 * Remove a document entry and heal `styleSourceDocumentId` to the first remaining document.
 *
 * @param book - Source book manifest.
 * @param documentId - Document ID to remove.
 * @returns New manifest without the document.
 * @throws This function does not throw.
 */
export const removeBookDocument = (book: BookData, documentId: string): BookData => {
  const documents = book.documents.filter((doc) => doc.id !== documentId);
  const next: BookData = { ...book, documents };
  if (book.styleSourceDocumentId === documentId) {
    const firstId = documents[0]?.id;
    if (firstId !== undefined) next.styleSourceDocumentId = firstId;
    else delete next.styleSourceDocumentId;
  }
  return next;
};

/**
 * Reorder book documents according to the given ordered ID list.
 *
 * @param book - Source book manifest.
 * @param orderedDocumentIds - Desired full or partial order.
 * @returns New manifest with reordered documents.
 * @throws This function does not throw; unknown IDs are ignored and missing documents are appended.
 */
export const reorderBookDocuments = (
  book: BookData,
  orderedDocumentIds: readonly string[],
): BookData => {
  const byId = new Map(book.documents.map((doc) => [doc.id, doc]));
  const ordered: BookDocumentEntry[] = [];
  const seen = new Set<string>();
  for (const id of orderedDocumentIds) {
    const doc = byId.get(id);
    if (doc === undefined || seen.has(id)) continue;
    seen.add(id);
    ordered.push(doc);
  }
  for (const doc of book.documents) {
    if (!seen.has(doc.id)) ordered.push(doc);
  }
  return { ...book, documents: ordered };
};

/**
 * Move one document entry to a target index (after removing it from its original position).
 *
 * @param book - Source book manifest.
 * @param documentId - Document ID to move.
 * @param targetIndex - Desired index in the resulting list (clamped).
 * @returns New manifest with the document moved, or the same manifest when the ID is absent.
 * @throws This function does not throw.
 */
export const moveBookDocument = (
  book: BookData,
  documentId: string,
  targetIndex: number,
): BookData => {
  const orderedIds = book.documents.map((doc) => doc.id);
  const fromIndex = orderedIds.indexOf(documentId);
  if (fromIndex === -1) return book;
  orderedIds.splice(fromIndex, 1);
  const clampedIndex = Math.max(0, Math.min(orderedIds.length, Math.floor(targetIndex)));
  orderedIds.splice(clampedIndex, 0, documentId);
  return reorderBookDocuments(book, orderedIds);
};

/**
 * Resolve the effective style source document ID.
 *
 * 엔진(`layout-element`의 `resolveBookStyleSourceId`)이 제공하는 단일 소스 규칙에
 * 위임한다 — `synchronizeBook`·`detectBookSyncDrift`와 동일한 판정을 보장한다:
 * `styleSourceDocumentId`가 북 문서 목록의 멤버면 그 값을, 아니면 첫 문서 ID를,
 * 문서가 없으면 `null`을 반환한다.
 *
 * @param book - 북 매니페스트
 * @returns 유효 스타일 소스 문서 ID (북 문서가 없으면 null)
 * @throws 없음
 * @example
 * ```ts
 * resolveBookStyleSourceId({ documents: [{ id: 'd1', title: 'D1', sourceRef: 'd1' }] }); // 'd1'
 * ```
 */
export const resolveBookStyleSourceId = (book: BookData): string | null =>
  resolveEngineBookStyleSourceId(book);

/**
 * Set the style source document after validating membership.
 *
 * @param book - Source book manifest.
 * @param documentId - Target document ID.
 * @returns New manifest with the style source updated.
 * @throws {Error} When the document is not part of the book.
 */
export const setBookStyleSource = (book: BookData, documentId: string): BookData => {
  if (!book.documents.some((doc) => doc.id === documentId)) {
    throw new Error(`Style source document is not part of the book: ${documentId}`);
  }
  return { ...book, styleSourceDocumentId: documentId };
};

/**
 * Apply a manifest-only book operation to a book manifest.
 *
 * Pipeline operations (`synchronize`/`updateAll`) are returned unchanged.
 *
 * @param book - Source book manifest.
 * @param op - Book operation to apply.
 * @returns New manifest with the operation applied.
 * @throws {Error} When a manifest invariant is violated.
 */
export const applyBookManifestOp = (book: BookData, op: BookOp): BookData => {
  switch (op.op) {
    case 'book.addDocument': {
      const document: BookDocumentEntry = {
        id: op.document.id,
        title: op.document.title,
        sourceRef: op.document.sourceRef,
        ...(op.document.numbering !== undefined && { numbering: op.document.numbering }),
      };
      return addBookDocument(book, document, op.index);
    }
    case 'book.removeDocument':
      return removeBookDocument(book, op.documentId);
    case 'book.reorderDocuments':
      return reorderBookDocuments(book, op.orderedDocumentIds);
    case 'book.setStyleSource':
      return setBookStyleSource(book, op.documentId);
    case 'book.setNumberingOptions':
      return { ...book, numberingOptions: op.numberingOptions };
    default:
      return book;
  }
};
