/**
 * Which date source a storage type uses for date-partitioned paths.
 *
 * - `'createdAt'` — creation timestamp (`entity.createdAt`, Date object)
 * - `null`        — date partitioning not used
 */
export type DateSource = "createdAt" | null;

/**
 * Definition of a storage file type.
 *
 * @property extensions - Allowed file extensions with leading dot, lowercase.
 * @property partitionByDate - Whether the path includes `yyyy/MM/dd` segments.
 * @property pathPrefix - Top-level directory segment.
 * @property dateSource - Which date to use for partitioning (see {@link DateSource}).
 */
export type FileTypeDef = {
  readonly extensions: readonly string[];
  readonly partitionByDate: boolean;
  readonly pathPrefix: string;
  readonly dateSource: DateSource;
};

/** Dates available for date-partitioned storage paths. */
export type StorageDates = { createdAt?: Date };

/**
 * Storage provider interface — abstracts file persistence behind a provider.
 */
export interface IStorageProvider {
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
  save(
    fileType: string,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,
    dates?: StorageDates,
  ): Promise<string>;
  /**
   * Resolve a storage-relative path to an absolute local path.
   *
   * @param relativePath - Storage-relative path.
   * @returns Absolute path on the local filesystem.
   * @throws This function does not throw.
   */
  getPath(relativePath: string): string;
  /**
   * Read a stored file.
   *
   * @param relativePath - Storage-relative path.
   * @returns File bytes.
   * @throws Error when the file does not exist.
   */
  read(relativePath: string): Promise<Buffer>;
  /**
   * Delete a stored file (idempotent).
   *
   * @param relativePath - Storage-relative path.
   * @returns Resolves when the file is absent.
   * @throws This function does not throw when the file is already missing.
   */
  delete(relativePath: string): Promise<void>;
  /**
   * Write bytes at an arbitrary storage-relative path.
   *
   * @param relativePath - Storage-relative destination path.
   * @param data - File bytes.
   * @returns Resolves when writing completes.
   * @throws Propagates filesystem write errors.
   */
  writeRaw(relativePath: string, data: Buffer): Promise<void>;
  /**
   * Copy a local file into storage without loading it into memory.
   *
   * @param relativePath - Storage-relative destination path.
   * @param sourcePath - Absolute local source file path.
   * @returns Resolves when the copy completes.
   * @throws Propagates filesystem errors when the source is missing or unreadable.
   */
  copyRaw(relativePath: string, sourcePath: string): Promise<void>;
  /**
   * Validate an extension for a storage type.
   *
   * @param fileType - Storage type key.
   * @param extension - Extension without leading dot.
   * @returns Nothing; throws when invalid.
   * @throws Error when the extension is not allowed for the type.
   */
  validateExtension(fileType: string, extension: string): void;
}
