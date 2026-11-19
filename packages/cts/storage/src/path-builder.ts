import { join } from 'node:path';
import { extname } from 'node:path';
import { parsePubDateToDate } from './pub-date.js';
import { FILE_TYPES, type StorageType } from './file-types.js';

/**
 * Dates available for storage path construction.
 *
 * Callers should provide whichever dates they have; the path builder
 * selects the correct one based on the storage type's `dateSource`.
 *
 * @property pubDate    - 게재일 in `YYYYMMDD` format (Publish.pubDate).
 * @property createdAt   - Entity creation timestamp.
 */
export type StorageDates = {
  pubDate?: string;
  createdAt?: Date;
};

const formatDatePath = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
};

/**
 * Resolve which `Date` to use for a given storage type, based on its `dateSource`.
 *
 * @param type  - Storage type key.
 * @param dates - Available dates from the caller.
 * @returns The `Date` to use, or `undefined` when the type is not date-partitioned
 *          or the required date is missing.
 * @throws Error when `dateSource` is `'pubDate'` but `dates.pubDate` is missing,
 *         or when `dateSource` is `'createdAt'` but `dates.createdAt` is missing.
 */
export const resolveDate = (type: StorageType, dates?: StorageDates): Date | undefined => {
  const def = FILE_TYPES[type];

  if (!def.partitionByDate) return undefined;

  switch (def.dateSource) {
    case 'pubDate': {
      if (dates?.pubDate === undefined) {
        throw new Error(`Storage type "${type}" requires dates.pubDate`);
      }
      return parsePubDateToDate(dates.pubDate);
    }
    case 'createdAt': {
      if (dates?.createdAt === undefined) {
        throw new Error(`Storage type "${type}" requires dates.createdAt`);
      }
      return dates.createdAt;
    }
    default:
      return undefined;
  }
};

/**
 * Build the directory portion of a storage path for a given file type.
 *
 * The date is automatically selected based on the type's `dateSource`:
 * - `pubDate` types use `dates.pubDate` (YYYYMMDD → Date)
 * - `createdAt` types use `dates.createdAt` (Date object)
 * - non-partitioned types ignore the date entirely
 *
 * @param type       - Storage type key.
 * @param companyUid - Owning company UID.
 * @param dates      - Available dates (see {@link StorageDates}).
 * @returns Relative directory path, no trailing slash.
 *
 * @example
 * ```ts
 * buildStorageDir('layout', 'c1', { pubDate: '20260731' })
 * // → "layout/c1/2026/07/31"
 *
 * buildStorageDir('font', 'c1')
 * // → "font/c1"
 * ```
 */
export const buildStorageDir = (
  type: StorageType,
  companyUid: string,
  dates?: StorageDates,
): string => {
  const def = FILE_TYPES[type];
  const date = resolveDate(type, dates);
  return date !== undefined
    ? join(def.pathPrefix, companyUid, formatDatePath(date))
    : join(def.pathPrefix, companyUid);
};

/**
 * Build the full relative path for a stored file.
 *
 * @param type       - Storage type key.
 * @param companyUid - Owning company UID.
 * @param uid        - Unique file identifier.
 * @param extension  - File extension *without* leading dot.
 * @param dates      - Available dates (see {@link StorageDates}).
 * @returns Relative path from the storage base directory.
 *
 * @example
 * ```ts
 * buildStoragePath('font', 'c1', 'f1', 'ttf')
 * // → "font/c1/f1.ttf"
 *
 * buildStoragePath('layout', 'c1', 'p1', 'json', { pubDate: '20260731' })
 * // → "layout/c1/2026/07/31/p1.json"
 * ```
 */
export const buildStoragePath = (
  type: StorageType,
  companyUid: string,
  uid: string,
  extension: string,
  dates?: StorageDates,
): string => join(buildStorageDir(type, companyUid, dates), `${uid}.${extension}`);

/**
 * Resolve the file extension from a filename, stripping the leading dot.
 *
 * @example
 * getExtension("NotoSans-Regular.ttf") // → "ttf"
 */
export const getExtension = (filename: string): string => {
  return extname(filename).toLowerCase().replace(/^\./, '');
};