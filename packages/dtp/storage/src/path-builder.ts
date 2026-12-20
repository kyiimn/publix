import { extname, join } from "node:path";
import { FILE_TYPES, type StorageType } from "./file-types.js";
import type { StorageDates } from "./types.js";

const formatDatePath = (date: Date): string => {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}/${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}`;
};

/**
 * Resolve which `Date` to use for a given storage type, based on its `dateSource`.
 *
 * @param type - Storage type key.
 * @param dates - Available dates from the caller.
 * @returns The `Date` to use, or `undefined` when the type is not date-partitioned.
 * @throws Error when `dateSource` is `'createdAt'` but `dates.createdAt` is missing.
 *
 * @example
 * ```ts
 * resolveDate('dtp-book-pdf', { createdAt: new Date('2026-12-18T09:30:00.000Z') });
 * // → Date(2026-12-18T09:30:00.000Z)
 * resolveDate('dtp-doc'); // → undefined
 * ```
 */
export const resolveDate = (
  type: StorageType,
  dates?: StorageDates,
): Date | undefined => {
  const def = FILE_TYPES[type];

  if (!def.partitionByDate) return undefined;

  switch (def.dateSource) {
    case "createdAt": {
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
 * @param type - Storage type key.
 * @param companyUid - Owning company UID.
 * @param dates - Available dates (see {@link StorageDates}).
 * @returns Relative directory path, no trailing slash.
 * @throws Error when a date-partitioned type is missing its required date.
 *
 * @example
 * ```ts
 * buildStorageDir('dtp-asset-proxy', 'c1', { createdAt: new Date('2026-12-18T09:30:00.000Z') });
 * // → "asset-proxy/c1/2026/12/18"
 * buildStorageDir('dtp-doc', 'c1'); // → "doc/c1"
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
 * @param type - Storage type key.
 * @param companyUid - Owning company UID.
 * @param uid - Unique file identifier.
 * @param extension - File extension *without* leading dot.
 * @param dates - Available dates (see {@link StorageDates}).
 * @returns Relative path from the storage base directory.
 * @throws Error when a date-partitioned type is missing its required date.
 *
 * @example
 * ```ts
 * buildStoragePath('dtp-font', 'c1', 'f1', 'ttf');
 * // → "font/c1/f1.ttf"
 * buildStoragePath('dtp-book-pdf', 'c1', 'b1', 'pdf', { createdAt: new Date() });
 * // → "book-pdf/c1/2026/12/18/b1.pdf"
 * ```
 */
export const buildStoragePath = (
  type: StorageType,
  companyUid: string,
  uid: string,
  extension: string,
  dates?: StorageDates,
): string =>
  join(buildStorageDir(type, companyUid, dates), `${uid}.${extension}`);

/**
 * Resolve the file extension from a filename, stripping the leading dot.
 *
 * @param filename - Original file name or path.
 * @returns Lowercase extension without the leading dot (empty string when none).
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * getExtension('NotoSans-Regular.ttf'); // → "ttf"
 * ```
 */
export const getExtension = (filename: string): string => {
  return extname(filename).toLowerCase().replace(/^\./, "");
};
