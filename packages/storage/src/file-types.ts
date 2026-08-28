import { ALLOWED_IMAGE_EXTENSIONS } from '@paper-gen/core';
import type { DateSource, FileTypeDef } from './types.js';

/**
 * Registry of every storage file type.
 *
 * Adding a new type here automatically makes it recognised by
 * `buildStoragePath`, `buildStorageDir`, `LocalStorageProvider`,
 * and `STORAGE_TYPES`.
 *
 * `dateSource` determines which date is used for date-partitioned paths:
 * - `'pubDate'`    — layout, ad-layout, print-control (게재일 기준 분할)
 * - `'createdAt'` — image, ad, pattern, proof-print (생성일 기준 분할)
 * - `null`         — font, template, header (분할 없음)
 */
export const FILE_TYPES = {
  font: { extensions: ['.ttf', '.otf'], partitionByDate: false, pathPrefix: 'font', dateSource: null },
  template: { extensions: ['.json'], partitionByDate: false, pathPrefix: 'template', dateSource: null },
  header: { extensions: ['.json'], partitionByDate: false, pathPrefix: 'header', dateSource: null },
  layout: { extensions: ['.json'], partitionByDate: true, pathPrefix: 'layout', dateSource: 'pubDate' },
  'ad-layout': { extensions: ['.json'], partitionByDate: true, pathPrefix: 'ad-layout', dateSource: 'pubDate' },
  'print-control': { extensions: ['.json'], partitionByDate: true, pathPrefix: 'print-control', dateSource: 'pubDate' },
  'proof-print': { extensions: ['.json'], partitionByDate: true, pathPrefix: 'proof-print', dateSource: 'createdAt' },
  'press-pdf': { extensions: ['.pdf'], partitionByDate: true, pathPrefix: 'press-pdf', dateSource: 'pubDate' },
  output: { extensions: ['.pdf', '.tif', '.tiff'], partitionByDate: false, pathPrefix: 'output', dateSource: null },
  image: { extensions: [...ALLOWED_IMAGE_EXTENSIONS], partitionByDate: true, pathPrefix: 'image', dateSource: 'createdAt' },
  ad: { extensions: [...ALLOWED_IMAGE_EXTENSIONS], partitionByDate: true, pathPrefix: 'image', dateSource: 'createdAt' },
  pattern: { extensions: ['.json'], partitionByDate: true, pathPrefix: 'pattern', dateSource: 'createdAt' },
} satisfies Record<string, FileTypeDef>;

/**
 * Union of every recognised storage type key.
 * Derived from `FILE_TYPES` so the type list and the runtime registry can never drift.
 */
export type StorageType = keyof typeof FILE_TYPES;

/**
 * Runtime set of all storage type keys.
 */
export const STORAGE_TYPES: ReadonlySet<StorageType> = new Set(
  Object.keys(FILE_TYPES) as StorageType[],
);

/**
 * Get the {@link DateSource} for a storage type.
 *
 * @param type - Storage type key.
 * @returns The date source for the given type.
 * @throws Error if the type is not recognised.
 */
export const getDateSource = (type: StorageType): DateSource => {
  return FILE_TYPES[type].dateSource;
};