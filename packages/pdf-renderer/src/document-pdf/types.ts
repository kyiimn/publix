/**
 * Shared type definitions for the document-pdf module.
 *
 * @file packages/pdf-renderer/src/document-pdf/types.ts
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

import type { CMYKColorSet } from 'layout-element/engine';

/**
 * Colour set — maps colour names to the full swatch model (legacy CMYK
 * objects plus Process/Spot/Tint/Mixed-Ink swatch entries).
 * Single source is `layout-element`'s `CMYKColorSet` type.
 */
export type ColorSet = CMYKColorSet;

/**
 * Print-quality original image resolved for post-process overlay.
 *
 * The path is resolved by the injected `PdfResourceProvider` so the renderer
 * core stays storage-agnostic — a DB-backed host resolves its storage path, a
 * local-file host resolves a relative `.pubxbook` path.
 *
 * @property absolutePath       - Absolute path to the original image file.
 * @property skipPathExtraction - Skip vector clip-path/mask extraction (raster ads etc.).
 */
export type RealImageInfo = {
  absolutePath: string;
  skipPathExtraction: boolean;
};
