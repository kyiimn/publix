import { ALLOWED_IMAGE_EXTENSIONS } from "@publix/core";
import type { DateSource, FileTypeDef } from "./types.js";

/**
 * Registry of every DTP storage file type.
 *
 * Adding a new type here automatically makes it recognised by
 * `buildStoragePath`, `buildStorageDir`, `LocalStorageProvider`,
 * and `STORAGE_TYPES`.
 */
export const FILE_TYPES = {
  "dtp-doc": {
    extensions: [".json"],
    partitionByDate: false,
    pathPrefix: "doc",
    dateSource: null,
  },
  "dtp-doc-template": {
    extensions: [".json"],
    partitionByDate: false,
    pathPrefix: "doc-template",
    dateSource: null,
  },
  "dtp-book-pdf": {
    extensions: [".pdf"],
    partitionByDate: true,
    pathPrefix: "book-pdf",
    dateSource: "createdAt",
  },
  "dtp-book-package": {
    extensions: [".zip"],
    partitionByDate: true,
    pathPrefix: "dtp-book-package",
    dateSource: "createdAt",
  },
  "dtp-asset-orig": {
    extensions: [...ALLOWED_IMAGE_EXTENSIONS, ".png"],
    partitionByDate: true,
    pathPrefix: "asset-orig",
    dateSource: "createdAt",
  },
  "dtp-asset-proxy": {
    extensions: [".png"],
    partitionByDate: true,
    pathPrefix: "asset-proxy",
    dateSource: "createdAt",
  },
  "dtp-font": {
    extensions: [".ttf", ".otf"],
    partitionByDate: false,
    pathPrefix: "font",
    dateSource: null,
  },
} satisfies Record<string, FileTypeDef>;

/**
 * Union of every recognised storage type key.
 * Derived from `FILE_TYPES` so the type list and the runtime registry can never drift.
 */
export type StorageType = keyof typeof FILE_TYPES;

/** Runtime set of all storage type keys. */
export const STORAGE_TYPES: ReadonlySet<StorageType> = new Set(
  Object.keys(FILE_TYPES) as StorageType[],
);

/**
 * Get the {@link DateSource} for a storage type.
 *
 * @param type - Storage type key.
 * @returns The date source for the given type.
 * @throws This function does not throw for keys typed as {@link StorageType}.
 *
 * @example
 * ```ts
 * getDateSource('dtp-book-pdf'); // → 'createdAt'
 * getDateSource('dtp-doc');      // → null
 * ```
 */
export const getDateSource = (type: StorageType): DateSource => {
  return FILE_TYPES[type].dateSource;
};
