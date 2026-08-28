/**
 * Shared type definitions for the document-pdf module.
 *
 * @file src/document-pdf/types.ts
 */

/**
 * Font entry for engine rendering — matches `layout-element`'s `Font` type.
 *
 * @property family     - Font family name (e.g. "Pretendard", "Myoungjo")
 * @property weight     - Font weight (400, 700, etc.)
 * @property style      - Font style ("normal" | "italic")
 * @property base64Data - Base64-encoded font file data for inline loading
 */
export type FontEntry = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  base64Data: string;
};