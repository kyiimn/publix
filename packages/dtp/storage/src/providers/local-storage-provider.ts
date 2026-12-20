import { copyFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { createLogger, resolveSafeRelativePath } from "@publix/core";
import { FILE_TYPES, type StorageType } from "../file-types.js";
import { buildStoragePath } from "../path-builder.js";
import type { IStorageProvider, StorageDates } from "../types.js";

const logger = createLogger("LocalStorageProvider");

const assertSafeSegment = (value: string, label: string): void => {
  if (
    value.length === 0 ||
    value === "." ||
    value === ".." ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes(":") ||
    value.includes("\0")
  ) {
    throw new Error(`Unsafe storage ${label}: ${value}`);
  }
};

/**
 * Stores files on the local filesystem under a configurable base directory.
 *
 * Directory layout is determined by `FILE_TYPES` and `buildStoragePath`.
 *
 * @example
 * ```ts
 * const storage = new LocalStorageProvider('/var/data/publix-dtp');
 * const rel = await storage.save('dtp-doc', 'c1', 'd1', buffer, 'json');
 * // rel → "doc/c1/d1.json"
 * ```
 */
export class LocalStorageProvider implements IStorageProvider {
  private readonly _baseDir: string;

  /**
   * Create a local storage provider rooted at `baseDir`.
   *
   * @param baseDir - Absolute or relative root directory for stored files.
   * @returns A new provider instance.
   * @throws This constructor does not throw; directories are created lazily on save.
   */
  constructor(baseDir: string) {
    this._baseDir = resolve(baseDir);
  }

  private _resolveSafePath = (relativePath: string): string => {
    const normalized = resolveSafeRelativePath(relativePath);
    const absolutePath = resolve(this._baseDir, normalized);
    if (
      absolutePath !== this._baseDir &&
      !absolutePath.startsWith(`${this._baseDir}${sep}`)
    ) {
      throw new Error(`Path traversal detected in storage path: ${relativePath}`);
    }
    if (absolutePath === this._baseDir) {
      throw new Error(`Unsafe storage path (root directory): ${relativePath}`);
    }
    return absolutePath;
  };

  /**
   * Save a file and return its storage-relative path.
   *
   * @param fileType - Storage type key.
   * @param companyUid - Owning company UID.
   * @param uid - Unique file identifier.
   * @param data - File bytes.
   * @param extension - Extension without leading dot.
   * @param dates - Required dates for date-partitioned types.
   * @returns Storage-relative path of the saved file.
   * @throws Error when the extension is invalid or a required date is missing.
   */
  save = async (
    fileType: StorageType,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,
    dates?: StorageDates,
  ): Promise<string> => {
    this.validateExtension(fileType, extension);
    assertSafeSegment(companyUid, "companyUid");
    assertSafeSegment(uid, "uid");

    const relativePath = buildStoragePath(
      fileType,
      companyUid,
      uid,
      extension,
      dates,
    );
    const absolutePath = this._resolveSafePath(relativePath);

    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, data);

    logger.log("File saved", { fileType, companyUid, uid, relativePath });
    return relativePath;
  };

  /**
   * Resolve a storage-relative path to an absolute local path.
   *
   * @param relativePath - Storage-relative path.
   * @returns Absolute path on the local filesystem.
   * @throws Error when the path is unsafe or escapes the storage root.
   */
  getPath = (relativePath: string): string => {
    return this._resolveSafePath(relativePath);
  };

  /**
   * Read a stored file.
   *
   * @param relativePath - Storage-relative path.
   * @returns File bytes.
   * @throws Error when the file does not exist or cannot be read.
   */
  read = async (relativePath: string): Promise<Buffer> => {
    const absolutePath = this.getPath(relativePath);
    try {
      return await readFile(absolutePath);
    } catch (error: unknown) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (code === "ENOENT") {
        throw new Error(`File not found on storage: ${relativePath}`);
      }
      throw error;
    }
  };

  /**
   * Delete a stored file (idempotent for missing files).
   *
   * @param relativePath - Storage-relative path.
   * @returns Resolves when the file is absent.
   * @throws Propagates non-ENOENT filesystem errors.
   */
  delete = async (relativePath: string): Promise<void> => {
    const absolutePath = this.getPath(relativePath);
    try {
      await unlink(absolutePath);
      logger.log("File deleted", { relativePath });
    } catch (error: unknown) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (code === "ENOENT") {
        logger.warn("File already deleted or missing", { relativePath });
        return;
      }
      throw error;
    }
  };

  /**
   * Write bytes at an arbitrary storage-relative path.
   *
   * @param relativePath - Storage-relative destination path.
   * @param data - File bytes.
   * @returns Resolves when writing completes.
   * @throws Propagates filesystem write errors.
   */
  writeRaw = async (relativePath: string, data: Buffer): Promise<void> => {
    const absolutePath = this._resolveSafePath(relativePath);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, data);
    logger.log("File saved (raw)", { relativePath });
  };

  /**
   * Copy a local file into storage without loading it into memory.
   *
   * @param relativePath - Storage-relative destination path.
   * @param sourcePath - Absolute local source file path.
   * @returns Resolves when the copy completes.
   * @throws Propagates filesystem errors when the source is missing or unreadable.
   */
  copyRaw = async (relativePath: string, sourcePath: string): Promise<void> => {
    const absolutePath = this._resolveSafePath(relativePath);
    await mkdir(dirname(absolutePath), { recursive: true });
    await copyFile(sourcePath, absolutePath);
    logger.log("File copied (raw)", { relativePath, sourcePath });
  };

  /**
   * Validate an extension for a storage type.
   *
   * @param fileType - Storage type key.
   * @param extension - Extension without leading dot.
   * @returns Nothing; throws when invalid.
   * @throws Error when the extension is not allowed for the type.
   */
  validateExtension = (fileType: StorageType, extension: string): void => {
    const def = FILE_TYPES[fileType];
    const dotExt = `.${extension.toLowerCase()}`;
    if (!def.extensions.includes(dotExt)) {
      const allowed = def.extensions.join(", ");
      throw new Error(
        `Invalid ${fileType} extension: .${extension}. Allowed: ${allowed}`,
      );
    }
  };
}
