/**
 * Storage module entry point — re-exports the public surface and
 * initialises a singleton `storage` instance from `STORAGE_BASE_DIR`.
 *
 * Usage:
 * ```ts
 * import { storage } from "@/modules/storage";
 * const rel = await storage.save("font", companyUid, uid, buffer, "ttf");
 * ```
 *
 * @module storage
 */

export {
  LocalStorageProvider,
  getExtension,
  buildStoragePath,
  buildStorageDir,
  STORAGE_TYPES,
} from "./storage-provider.js";
export type { IStorageProvider, StorageType } from "./storage-provider.js";

import { LocalStorageProvider } from "./storage-provider.js";

/**
 * Default storage directory when `STORAGE_BASE_DIR` is not set.
 * Resolves to `<project_root>/storage` so local development works out-of-the-box.
 */
const DEFAULT_BASE_DIR = new URL("../../../../storage", import.meta.url).pathname;

/**
 * Singleton storage provider.
 *
 * Configured via the `STORAGE_BASE_DIR` environment variable.
 * Falls back to `./storage` relative to the project root.
 */
export const storage = new LocalStorageProvider(
  process.env.STORAGE_BASE_DIR || DEFAULT_BASE_DIR,
);