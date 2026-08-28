/**
 * Shared type definitions for the document-pdf module.
 *
 * @file src/document-pdf/types.ts
 */

/**
 * Font entry for engine rendering — matches `layout-element`'s `Font` type.
 *
 * One TTF file per family — no weight/style file variants.
 *
 * @property family     - Font family name (e.g. "Pretendard", "Myoungjo")
 * @property base64Data - Base64-encoded font file data for inline loading
 */
export type FontEntry = {
  family: string;
  base64Data: string;
};