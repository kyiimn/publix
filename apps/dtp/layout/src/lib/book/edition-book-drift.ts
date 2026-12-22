import { buildQueryString, fetchApi } from '@publix/core';
import type {
  BookDetailResponse,
  BookListResponse,
  DocumentContentResponse,
} from '@publix/dtp-dto';
import { detectBookSyncDrift } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import {
  resolveEffectiveBookSyncOptions,
  summarizeBookSyncDrift,
  type BookSyncDriftLine,
} from '@publix/layout-editor';
import { toBookData } from './api-book-adapter';

export type EditionBookDriftBook = {
  bookUid: string;
  bookName: string;
  lines: readonly BookSyncDriftLine[];
};

export type EditionBookSyncDriftSummary = {
  books: readonly EditionBookDriftBook[];
  driftedCount: number;
};

const loadStoredDocument = async (documentUid: string): Promise<DocumentData | null> => {
  try {
    const response = await fetchApi<DocumentContentResponse>(
      `/documents/${encodeURIComponent(documentUid)}/content`,
    );
    if (response === undefined) return null;
    return response.data as DocumentData;
  } catch {
    return null;
  }
};

/**
 * Collects saved-copy book sync drift for every book of an edition.
 *
 * Lists books (`GET /books?editionUid=`), loads each book detail and each
 * document's stored content (`GET /documents/:uid/content`), then delegates
 * drift detection to the engine's `detectBookSyncDrift`. Documents whose
 * content fails to load are skipped. Books without drift are omitted.
 *
 * @param editionUid - Edition UID to inspect.
 * @returns Drifted books with per-document lines and the total drifted document count.
 * @throws {ApiError} When the book list or a book detail request fails.
 *
 * @example
 * ```ts
 * const summary = await collectEditionBookSyncDrift('edition-1');
 * ```
 */
export const collectEditionBookSyncDrift = async (
  editionUid: string,
): Promise<EditionBookSyncDriftSummary> => {
  const list = await fetchApi<BookListResponse>(
    `/books${buildQueryString({ editionUid })}`,
  );
  const bookSummaries = list?.items ?? [];
  const books: EditionBookDriftBook[] = [];
  for (const summary of bookSummaries) {
    const detail = await fetchApi<BookDetailResponse>(
      `/books/${encodeURIComponent(summary.uid)}`,
    );
    if (detail === undefined) continue;
    const docsById = new Map<string, DocumentData>();
    for (const document of detail.documents) {
      const data = await loadStoredDocument(document.documentUid);
      if (data !== null) docsById.set(document.documentUid, data);
    }
    const bookData = toBookData(detail);
    const drift = detectBookSyncDrift(
      bookData,
      docsById,
      resolveEffectiveBookSyncOptions(bookData.syncOptions),
    );
    const titleById = new Map(
      detail.documents.map((document) => [document.documentUid, document.title]),
    );
    const { lines } = summarizeBookSyncDrift(drift, titleById);
    if (lines.length > 0) {
      books.push({ bookUid: detail.uid, bookName: detail.name, lines });
    }
  }
  const driftedCount = books.reduce((total, book) => total + book.lines.length, 0);
  return { books, driftedCount };
};
