import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createLogger } from '@paper-gen/core';
import { FILE_TYPES, type StorageType } from '../file-types.js';
import { buildStoragePath, type StorageDates } from '../path-builder.js';
import type { IStorageProvider } from '../types.js';

const logger = createLogger('LocalStorageProvider');

/**
 * Stores files on the local filesystem under a configurable base directory.
 *
 * Directory layout is determined by `FILE_TYPES` and `buildStoragePath`.
 *
 * @example
 * ```ts
 * const storage = new LocalStorageProvider('/var/data/paper-gen');
 * const rel = await storage.save('font', 'c1', 'f1', buffer, 'ttf');
 * // rel → "font/c1/f1.ttf"
 * ```
 */
export class LocalStorageProvider implements IStorageProvider {
  private readonly _baseDir: string;

  constructor(baseDir: string) {
    this._baseDir = baseDir;
  }

  save = async (
    fileType: StorageType,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,
    dates?: StorageDates,
  ): Promise<string> => {
    this.validateExtension(fileType, extension);

    const relativePath = buildStoragePath(fileType, companyUid, uid, extension, dates);
    const absolutePath = join(this._baseDir, relativePath);

    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, data);

    logger.log('File saved', { fileType, companyUid, uid, relativePath });
    return relativePath;
  };

  getPath = (relativePath: string): string => {
    return join(this._baseDir, relativePath);
  };

  read = async (relativePath: string): Promise<Buffer> => {
    const absolutePath = this.getPath(relativePath);
    try {
      return await readFile(absolutePath);
    } catch {
      throw new Error(`File not found on storage: ${relativePath}`);
    }
  };

  delete = async (relativePath: string): Promise<void> => {
    const absolutePath = this.getPath(relativePath);
    try {
      await unlink(absolutePath);
      logger.log('File deleted', { relativePath });
    } catch {
      logger.warn('File already deleted or missing', { relativePath });
    }
  };

  writeRaw = async (relativePath: string, data: Buffer): Promise<void> => {
    const absolutePath = join(this._baseDir, relativePath);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, data);
    logger.log('File saved (raw)', { relativePath });
  };

  validateExtension = (fileType: StorageType, extension: string): void => {
    const def = FILE_TYPES[fileType];
    const dotExt = `.${extension.toLowerCase()}`;
    if (!def.extensions.includes(dotExt)) {
      const allowed = def.extensions.join(', ');
      throw new Error(
        `Invalid ${fileType} extension: .${extension}. Allowed: ${allowed}`,
      );
    }
  };
}