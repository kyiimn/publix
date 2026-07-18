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

// ── Path strategy types ────────────────────────────────────────────────

/**
 * Determines how file paths are structured for a given file type.
 *
 * @example
 * // Fonts: low volume → flat path under company
 * { type: "font", partitionByDate: false }
 *
 * @example
 * // Images: high volume → date-partitioned path
 * { type: "image", partitionByDate: true }
 */
type PathStrategy = {
  /** Logical file-type directory segment (e.g. "font", "image"). */
  type: string;
  /** If true, inserts `yyyy/MM/dd` date segments into the path. */
  partitionByDate: boolean;
};

/** Registry of file types and their path strategies. */
const PATH_STRATEGIES: Record<string, PathStrategy> = {
  font: { type: "font", partitionByDate: false },
  image: { type: "image", partitionByDate: true },
  template: { type: "template", partitionByDate: false },
  header: { type: "header", partitionByDate: false },
};

// ── Allowed font extensions ────────────────────────────────────────────

/** File extensions accepted for font uploads. */
const FONT_EXTENSIONS = new Set([".ttf", ".otf"]);

// ── Allowed template extensions ────────────────────────────────────────

/** File extensions accepted for template uploads. */
const TEMPLATE_EXTENSIONS = new Set([".json"]);

// ── Allowed header extensions ──────────────────────────────────────────

/** File extensions accepted for header uploads. */
const HEADER_EXTENSIONS = new Set([".json"]);

// ── Allowed image extensions ──────────────────────────────────────────

/** File extensions accepted for image uploads. */
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".svg", ".eps", ".pdf", ".ai"]);

// ── Interface ──────────────────────────────────────────────────────────

/**
 * Abstraction over file storage.  Callers use `save` / `getPath` / `delete`;
 * the implementation decides where bits end up.
 */
export interface IStorageProvider {
  /**
   * Persist a file and return its relative path.
   *
   * @param fileType   - Logical file type key (must match a `PATH_STRATEGIES` entry)
   * @param companyUid - Owning company UID (becomes a path segment)
   * @param uid        - Unique file identifier (becomes the filename stem)
   * @param data       - Raw file buffer
   * @param extension  - File extension *without* leading dot (e.g. "ttf", "otf")
   * @returns Relative path from the storage base directory
   * @throws HttpError 400 if the extension is not allowed for the given file type
   */
  save(
    fileType: string,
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
   * @param fileType  - Logical file type key
   * @param extension - File extension *without* leading dot
   * @throws HttpError 400 if the extension is not allowed
   */
  validateExtension(fileType: string, extension: string): void;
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
    fileType: string,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,
  ): Promise<string> => {
    this.validateExtension(fileType, extension);

    const strategy = PATH_STRATEGIES[fileType];
    if (!strategy) {
      throw new HttpError(400, `Unknown file type: ${fileType}`, "INVALID_FILE_TYPE");
    }

    const relativePath = buildRelativePath(strategy, companyUid, uid, extension);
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
  validateExtension = (fileType: string, extension: string): void => {
    const dotExt = `.${extension.toLowerCase()}`;

    if (fileType === "font" && !FONT_EXTENSIONS.has(dotExt)) {
      throw new HttpError(
        400,
        `Invalid font extension: .${extension}. Allowed: .ttf, .otf`,
        "INVALID_EXTENSION",
      );
    }

    if (fileType === "template" && !TEMPLATE_EXTENSIONS.has(dotExt)) {
      throw new HttpError(
        400,
        `Invalid template extension: .${extension}. Allowed: .json`,
        "INVALID_EXTENSION",
      );
    }

    if (fileType === "header" && !HEADER_EXTENSIONS.has(dotExt)) {
      throw new HttpError(
        400,
        `Invalid header extension: .${extension}. Allowed: .json`,
        "INVALID_EXTENSION",
      );
    }

    if (fileType === "image" && !IMAGE_EXTENSIONS.has(dotExt)) {
      throw new HttpError(
        400,
        `Invalid image extension: .${extension}. Allowed: .jpg, .jpeg, .svg, .eps, .pdf, .ai`,
        "INVALID_EXTENSION",
      );
    }
  };
}

// ── Helpers ────────────────────────────────────────────────────────────

/**
 * Build the relative path for a stored file according to its path strategy.
 *
 * @example
 * // Flat path (fonts)
 * buildRelativePath({ type: "font", partitionByDate: false }, "c1", "f1", "ttf")
 * // → "font/c1/f1.ttf"
 *
 * @example
 * // Date-partitioned path (images)
 * buildRelativePath({ type: "image", partitionByDate: true }, "c1", "abc", "png")
 * // → "image/c1/2025/07/09/abc.png"
 */
const buildRelativePath = (
  strategy: PathStrategy,
  companyUid: string,
  uid: string,
  extension: string,
): string => {
  const filename = `${uid}.${extension}`;

  if (strategy.partitionByDate) {
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const MM = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    return join(strategy.type, companyUid, yyyy, MM, dd, filename);
  }

  return join(strategy.type, companyUid, filename);
};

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