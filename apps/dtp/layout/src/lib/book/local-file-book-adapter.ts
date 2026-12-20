import { resolveSafeRelativePath as resolveSafePath } from '@publix/core';
import type { BookHostAdapter } from '@publix/layout-editor';
import {
  normalizeBookData,
  type BookData,
  type BookDocumentEntry,
  type DocumentData,
} from 'layout-element/react';

/**
 * 로컬 `.pubxbook` 파일 시스템 추상화 (브라우저 File System Access / 인메모리 폴백 공용).
 */
export type LocalBookFs = {
  readText: (relativePath: string) => Promise<string | null>;
  writeText: (relativePath: string, content: string) => Promise<void>;
};

export type LocalBookFilePayload = {
  schemaVersion: 1;
  book: BookData;
};

/**
 * `.pubxbook` 기준 상대경로를 안전하게 정규화한다 (`@publix/core` 단일 소스 위임).
 *
 * `..` 세그먼트, 선행 `/`, 콜론/URI 스킴(`:`), 역슬래시, null 바이트, 빈/`.` 경로를 즉시 거부한다.
 *
 * @param ref - 매니페스트의 `sourceRef`
 * @returns 정규화된 POSIX 상대경로
 * @throws {Error} 경로가 비었거나 탈출/절대경로 패턴이면 throw
 */
export const resolveSafeRelativePath = (ref: string): string =>
  resolveSafePath(ref, 'book document path');

/**
 * 인메모리 `LocalBookFs` (테스트·IndexedDB/ZIP 폴백용).
 *
 * @param initial - 초기 파일 맵 (경로 → UTF-8 내용)
 * @returns 인메모리 파일 시스템
 */
export const createInMemoryLocalBookFs = (
  initial: Record<string, string> = {},
): LocalBookFs & { files: Map<string, string> } => {
  const files = new Map<string, string>(Object.entries(initial));
  return {
    files,
    readText: async (relativePath: string): Promise<string | null> => files.get(relativePath) ?? null,
    writeText: async (relativePath: string, content: string): Promise<void> => {
      files.set(relativePath, content);
    },
  };
};

type FsWritableLike = {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
};

type FsFileHandleLike = {
  getFile: () => Promise<{ text: () => Promise<string> }>;
  createWritable: () => Promise<FsWritableLike>;
};

export type FsDirectoryHandleLike = {
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandleLike>;
  getDirectoryHandle?: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<FsDirectoryHandleLike>;
};

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'name' in error &&
  (error as { name?: unknown }).name === 'NotFoundError';

/**
 * 브라우저 File System Access API 디렉터리 핸들을 `LocalBookFs`로 감싼다.
 *
 * @param root - `showDirectoryPicker()`가 반환한 디렉터리 핸들
 * @returns 중첩 상대경로를 지원하는 `LocalBookFs`
 */
export const createFileSystemAccessBookFs = (root: FsDirectoryHandleLike): LocalBookFs => {
  const resolveParent = async (
    segments: string[],
    create: boolean,
  ): Promise<{ dir: FsDirectoryHandleLike; name: string }> => {
    let dir = root;
    for (const segment of segments.slice(0, -1)) {
      if (dir.getDirectoryHandle === undefined) {
        throw new Error('Directory handle does not support subdirectories');
      }
      dir = await dir.getDirectoryHandle(segment, { create });
    }
    const name = segments[segments.length - 1];
    if (name === undefined) throw new Error('Invalid file path');
    return { dir, name };
  };

  return {
    readText: async (relativePath: string): Promise<string | null> => {
      const segments = resolveSafeRelativePath(relativePath).split('/');
      try {
        const { dir, name } = await resolveParent(segments, false);
        const handle = await dir.getFileHandle(name);
        const file = await handle.getFile();
        return file.text();
      } catch (error) {
        if (isNotFoundError(error)) return null;
        throw error;
      }
    },
    writeText: async (relativePath: string, content: string): Promise<void> => {
      const segments = resolveSafeRelativePath(relativePath).split('/');
      const { dir, name } = await resolveParent(segments, true);
      const handle = await dir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      try {
        await writable.write(content);
        await writable.close();
      } catch (error) {
        await writable.abort?.().catch(() => undefined);
        throw error;
      }
    },
  };
};

export type LocalFileBookAdapterOptions = {
  /** `.pubxbook` 매니페스트 경로 (기본 'my-book.pubxbook') */
  manifestPath?: string;
  activeDocumentId?: string | null;
  onOpenDocument?: (documentId: string) => void | Promise<void>;
};

const joinRelative = (baseDir: string, ref: string): string => {
  const safe = resolveSafeRelativePath(ref);
  return baseDir.length > 0 ? `${baseDir}/${safe}` : safe;
};

const dirnameOf = (path: string): string => {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
};

/**
 * 로컬 `.pubxbook` 파일 기반 `BookHostAdapter`를 생성한다.
 *
 * 매니페스트 래퍼는 `{ schemaVersion: 1, book }`이며 `sourceRef`는 매니페스트
 * 디렉터리 기준 POSIX 상대경로다.
 *
 * @param fs - 로컬 파일 시스템 어댑터 (File System Access / 인메모리)
 * @param options - 매니페스트 경로·초기 활성 문서
 * @returns 북 컨텍스트에 주입할 `BookHostAdapter`
 * @throws {Error} 매니페스트가 없거나 형식이 잘못된 경우
 */
export const createLocalFileBookAdapter = async (
  fs: LocalBookFs,
  options: LocalFileBookAdapterOptions = {},
): Promise<BookHostAdapter> => {
  const manifestPath = resolveSafeRelativePath(options.manifestPath ?? 'my-book.pubxbook');
  const baseDir = dirnameOf(manifestPath);
  const raw = await fs.readText(manifestPath);
  if (raw === null) throw new Error(`Book manifest not found: ${manifestPath}`);
  const parsed = JSON.parse(raw) as Partial<LocalBookFilePayload>;
  if (parsed.schemaVersion !== 1 || parsed.book === undefined) {
    throw new Error('Invalid .pubxbook manifest');
  }
  const initialBook = normalizeBookData(parsed.book);

  const findEntry = (documentId: string): BookDocumentEntry => {
    const entry = adapter.book?.documents.find((doc) => doc.id === documentId);
    if (entry === undefined) throw new Error(`Book document not found: ${documentId}`);
    return entry;
  };

  const adapter: BookHostAdapter = {
    book: initialBook,
    activeDocumentId: options.activeDocumentId ?? initialBook.documents[0]?.id ?? null,
    loadDocument: async (documentId: string): Promise<DocumentData | null> => {
      const entry = findEntry(documentId);
      const docPath = joinRelative(baseDir, entry.sourceRef);
      const content = await fs.readText(docPath);
      if (content === null) return null;
      try {
        return JSON.parse(content) as DocumentData;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid JSON in book document "${docPath}": ${message}`);
      }
    },
    saveDocument: async (documentId: string, data: DocumentData): Promise<void> => {
      const entry = findEntry(documentId);
      await fs.writeText(joinRelative(baseDir, entry.sourceRef), JSON.stringify(data));
    },
    saveBook: async (book: BookData): Promise<void> => {
      for (const doc of book.documents) {
        joinRelative(baseDir, doc.sourceRef);
      }
      const normalized = normalizeBookData(book);
      const payload: LocalBookFilePayload = { schemaVersion: 1, book: normalized };
      await fs.writeText(manifestPath, JSON.stringify(payload));
      adapter.book = normalized;
    },
    openDocument: async (documentId: string): Promise<void> => {
      adapter.activeDocumentId = documentId;
      await options.onOpenDocument?.(documentId);
    },
    getBookVersion: (): number => 1,
  };
  return adapter;
};
