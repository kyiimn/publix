/**
 * 로컬 `.pubxbook` 파일용 `BookDataSourceAdapter`.
 *
 * `.pubxbook` 매니페스트는 `{ schemaVersion: 1, book: BookData }` 래퍼이며,
 * 각 문서의 `sourceRef`는 매니페스트 위치 기준 POSIX 상대경로다.
 *
 * @file packages/pdf-renderer/src/adapters/local-file-book-data-source.adapter.ts
 */

import { resolveSafeRelativePath } from '@publix/core';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import {
  normalizeBookData,
  type BookData,
  type BookDocumentEntry,
  type DocumentData,
} from 'layout-element/engine';
import { isValidDocumentData } from '../document-pdf/validate-document-data.js';
import type { BookDataSourceAdapter } from './book-data-source.adapter.js';

/**
 * `.pubxbook` 파일 본문 래퍼 타입.
 *
 * @property schemaVersion - 포맷 스키마 버전 (현재 1)
 * @property book - 엔진 표준 BookData (`sourceRef`는 POSIX 상대경로)
 */
export type LocalBookFilePayload = {
  schemaVersion: 1;
  book: BookData;
};

/**
 * 로컬 `.pubxbook` 파일 기반 `BookDataSourceAdapter`를 생성한다.
 *
 * @param bookFilePath - `.pubxbook` 파일 경로
 * @returns 저장소 중립 `BookDataSourceAdapter`
 * @throws 없음 (파일 오류는 호출 시점에 전파)
 */
export const createLocalFileBookDataSourceAdapter = (
  bookFilePath: string,
): BookDataSourceAdapter => {
  const absoluteBookPath = resolve(bookFilePath);
  const baseDir = dirname(absoluteBookPath);

  return {
    loadBook: async (): Promise<BookData> => {
      const raw = await readFile(absoluteBookPath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid .pubxbook manifest');
      }
      const payload = parsed as Partial<LocalBookFilePayload>;
      if (payload.schemaVersion !== 1 || payload.book === undefined) {
        throw new Error('Unsupported .pubxbook manifest');
      }
      return normalizeBookData(payload.book);
    },
    loadDocument: async (entry: BookDocumentEntry): Promise<DocumentData | null> => {
      const relative = resolveSafeRelativePath(entry.sourceRef, 'book document path');
      const absolute = resolve(baseDir, ...relative.split('/'));
      if (absolute !== baseDir && !absolute.startsWith(baseDir + sep)) {
        throw new Error(`Unsafe book document path: ${entry.sourceRef}`);
      }
      try {
        const [realBase, realTarget] = await Promise.all([
          realpath(baseDir),
          realpath(absolute),
        ]);
        if (realTarget !== realBase && !realTarget.startsWith(realBase + sep)) {
          throw new Error(`Unsafe book document symlink target: ${entry.sourceRef}`);
        }
        const raw = await readFile(realTarget, 'utf-8');
        const parsed = JSON.parse(raw) as unknown;
        if (!isValidDocumentData(parsed)) {
          throw new Error(`Book document content is not valid DocumentData: ${entry.sourceRef}`);
        }
        return parsed;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
  };
};
