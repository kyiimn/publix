/**
 * Storage provider interface and local filesystem implementation.
 *
 * The storage module abstracts file persistence behind a provider interface
 * so that callers don't need to know whether files end up on a local disk
 * or in a cloud bucket.  For now only `LocalStorageProvider` exists;
 * cloud implementations can be added later by implementing `IStorageProvider`.
 *
 * Path convention (configurable per file type):
 * - Fonts (low volume): `{type}/{companyUid}/{uid}.{ext}`
 * - High-volume types may add date partitioning later:
 *   `{type}/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{ext}`
 *
 * @module storage/storage-provider
 */

import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";

const logger = createLogger("StorageProvider");

// ── File type registry (single source of truth) ─────────────────────────

/**
 * Definition of a storage file type: which extensions are accepted, whether
 * paths are partitioned by date, and which top-level directory segment is
 * used. `pathPrefix` may differ from the type key when several types share
 * a directory (e.g. `ad` files live under `image/`).
 *
 * @example
 * // Fonts: low volume, flat path under company
 * { extensions: [".ttf", ".otf"], partitionByDate: false, pathPrefix: "font" }
 *
 * @example
 * // Ads: same layout as images, share the `image/` directory
 * { extensions: [".jpg", ".jpeg", ...], partitionByDate: true, pathPrefix: "image" }
 */
type FileTypeDef = {
  /** Allowed file extensions, *with* a leading dot, lowercase. */
  readonly extensions: readonly string[];
  /** If true, inserts `yyyy/MM/dd` date segments into the path. */
  readonly partitionByDate: boolean;
  /** Top-level directory segment. Defaults to the type key when omitted. */
  readonly pathPrefix: string;
};

/**
 * Registry of every storage file type. Adding a new type here automatically
 * makes it recognised by `storage.save`, `validateExtension`,
 * `StorageController`, and every `buildStoragePath`/`buildStorageDir` caller.
 */
const FILE_TYPES = {
  font: { extensions: [".ttf", ".otf"], partitionByDate: false, pathPrefix: "font" },
  template: { extensions: [".json"], partitionByDate: false, pathPrefix: "template" },
  header: { extensions: [".json"], partitionByDate: false, pathPrefix: "header" },
  layout: { extensions: [".json"], partitionByDate: true, pathPrefix: "layout" },
  "ad-layout": { extensions: [".json"], partitionByDate: true, pathPrefix: "ad-layout" },
  "print-control": { extensions: [".json"], partitionByDate: true, pathPrefix: "print-control" },
  image: { extensions: [".jpg", ".jpeg", ".svg", ".eps", ".pdf", ".ai"], partitionByDate: true, pathPrefix: "image" },
  ad: { extensions: [".jpg", ".jpeg", ".svg", ".eps", ".pdf", ".ai"], partitionByDate: true, pathPrefix: "image" },
} satisfies Record<string, FileTypeDef>;

/**
 * Union of every recognised storage type key. Derived from `FILE_TYPES` so
 * the type list and the runtime registry can never drift.
 */
export type StorageType = keyof typeof FILE_TYPES;

/**
 * Runtime set of all storage types. Used by controllers to validate path
 * parameters without re-listing the types.
 */
export const STORAGE_TYPES: ReadonlySet<StorageType> = new Set(
  Object.keys(FILE_TYPES) as StorageType[],
);

// ── Interface ──────────────────────────────────────────────────────────

/**
 * Abstraction over file storage.  Callers use `save` / `getPath` / `delete`;
 * the implementation decides where bits end up.
 */
export interface IStorageProvider {
  /**
   * Persist a file and return its relative path.
   *
   * @param fileType   - Storage type key (must be a key of `FILE_TYPES`)
   * @param companyUid - Owning company UID (becomes a path segment)
   * @param uid        - Unique file identifier (becomes the filename stem)
   * @param data       - Raw file buffer
   * @param extension  - File extension *without* leading dot (e.g. "ttf", "otf")
   * @returns Relative path from the storage base directory
   * @throws HttpError 400 if the extension is not allowed for the given file type
   */
  save(
    fileType: StorageType,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,
  ): Promise<string>;

  /**
   * Resolve the absolute filesystem path for a stored file.
   *
   * @param relativePath - Value previously returned by `save`
   * @returns Absolute path suitable for `createReadStream` / `readFile`
   */
  getPath(relativePath: string): string;

  /**
   * Read a stored file into a Buffer.
   *
   * @param relativePath - Value previously returned by `save`
   * @returns File contents as a Buffer
   * @throws HttpError 404 if the file does not exist on disk
   */
  read(relativePath: string): Promise<Buffer>;

  /**
   * Remove a stored file.  No-op if the file is already gone.
   *
   * @param relativePath - Value previously returned by `save`
   */
  delete(relativePath: string): Promise<void>;

  /**
   * Persist a buffer to an arbitrary relative path without extension validation.
   *
   * @param relativePath - Path relative to the storage base directory
   * @param data         - Raw file buffer
   */
  writeRaw(relativePath: string, data: Buffer): Promise<void>;

  /**
   * Validate that an extension is allowed for the given file type.
   *
   * @param fileType  - Storage type key
   * @param extension - File extension *without* leading dot
   * @throws HttpError 400 if the extension is not allowed
   */
  validateExtension(fileType: StorageType, extension: string): void;
}

// ── Local storage implementation ───────────────────────────────────────

/**
 * Stores files on the local filesystem under a configurable base directory.
 *
 * Directory layout:
 * ```
 * {baseDir}/
 *   font/{companyUid}/{uid}.ttf
 *   font/{companyUid}/{uid}.otf
 *   template/{companyUid}/{uid}.json
 *   image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.png
 * ```
 *
 * @example
 * const storage = new LocalStorageProvider("/var/data/paper-gen");
 * const rel = await storage.save("font", "c1", "f1", buffer, "ttf");
 * // rel → "font/c1/f1.ttf"
 */
export class LocalStorageProvider implements IStorageProvider {
  private readonly _baseDir: string;

  /**
   * @param baseDir - Absolute path to the root storage directory.
   *                  Created on first write if it doesn't exist.
   */
  constructor(baseDir: string) {
    this._baseDir = baseDir;
  }

  /** @inheritdoc */
  save = async (
    fileType: StorageType,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,
  ): Promise<string> => {
    this.validateExtension(fileType, extension);

    const relativePath = buildStoragePath(fileType, companyUid, uid, extension);
    const absolutePath = join(this._baseDir, relativePath);

    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, data);

    logger.log("File saved", { fileType, companyUid, uid, relativePath });
    return relativePath;
  };

  /** @inheritdoc */
  getPath = (relativePath: string): string => {
    return join(this._baseDir, relativePath);
  };

  /** @inheritdoc */
  read = async (relativePath: string): Promise<Buffer> => {
    const absolutePath = this.getPath(relativePath);
    try {
      return await readFile(absolutePath);
    } catch {
      throw new HttpError(404, "File not found on storage", "FILE_NOT_FOUND");
    }
  };

  /** @inheritdoc */
  delete = async (relativePath: string): Promise<void> => {
    const absolutePath = this.getPath(relativePath);
    try {
      await unlink(absolutePath);
      logger.log("File deleted", { relativePath });
    } catch {
      // File already gone — treat as success
      logger.warn("File already deleted or missing", { relativePath });
    }
  };

  /** @inheritdoc */
  writeRaw = async (relativePath: string, data: Buffer): Promise<void> => {
    const absolutePath = join(this._baseDir, relativePath);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, data);
    logger.log("File saved (raw)", { relativePath });
  };

  /** @inheritdoc */
  validateExtension = (fileType: StorageType, extension: string): void => {
    const def = FILE_TYPES[fileType];
    const dotExt = `.${extension.toLowerCase()}`;
    if (!def.extensions.includes(dotExt)) {
      const allowed = def.extensions.join(", ");
      throw new HttpError(
        400,
        `Invalid ${fileType} extension: .${extension}. Allowed: ${allowed}`,
        "INVALID_EXTENSION",
      );
    }
  };
}

// ── Path builders (exported) ───────────────────────────────────────────

/**
 * Format a date as `yyyy/MM/dd` for use as storage path segments.
 *
 * @param date - Date to format
 * @returns Path-safe date string, e.g. "2025/07/09"
 *
 * @example
 * formatDatePath(new Date("2025-07-09")) // → "2025/07/09"
 */
const formatDatePath = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
};

/**
 * Build the directory portion of a storage path for a given file type.
 *
 * Use this when you need to enumerate several files under the same directory
 * (e.g. original + work + thumb variants for images).
 *
 * @param type       - Storage type key
 * @param companyUid - Owning company UID
 * @param date       - Date used for date-partitioned types (defaults to now)
 * @returns Relative directory path, no trailing slash
 *
 * @example
 * // Flat type
 * buildStorageDir("font", "c1") // → "font/c1"
 *
 * @example
 * // Date-partitioned type
 * buildStorageDir("image", "c1", new Date("2025-07-09")) // → "image/c1/2025/07/09"
 */
export const buildStorageDir = (
  type: StorageType,
  companyUid: string,
  date: Date = new Date(),
): string => {
  const def = FILE_TYPES[type];
  return def.partitionByDate
    ? join(def.pathPrefix, companyUid, formatDatePath(date))
    : join(def.pathPrefix, companyUid);
};

/**
 * Build the full relative path for a stored file.
 *
 * For date-partitioned types the current date is used. Callers that need to
 * target a specific date (e.g. reconstructing a path from a stored `createdAt`)
 * should compose `buildStorageDir` + the filename themselves.
 *
 * @param type       - Storage type key
 * @param companyUid - Owning company UID
 * @param uid        - Unique file identifier
 * @param extension  - File extension *without* leading dot
 * @returns Relative path from the storage base directory
 *
 * @example
 * buildStoragePath("font", "c1", "f1", "ttf") // → "font/c1/f1.ttf"
 * buildStoragePath("header", "c1", "h1", "json") // → "header/c1/h1.json"
 */
export const buildStoragePath = (
  type: StorageType,
  companyUid: string,
  uid: string,
  extension: string,
): string => join(buildStorageDir(type, companyUid), `${uid}.${extension}`);

/**
 * Resolve the file extension from a filename, stripping the leading dot.
 *
 * @example
 * getExtension("NotoSans-Regular.ttf") // → "ttf"
 * getExtension("font.otf")            // → "otf"
 */
export const getExtension = (filename: string): string => {
  return extname(filename).toLowerCase().replace(/^\./, "");
};