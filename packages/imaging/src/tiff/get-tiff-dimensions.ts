/**
 * TIFF dimension querying for print imaging.
 *
 * @module tiff/get-tiff-dimensions
 */

import { getImageMeta } from '../image/image-meta.js';

/**
 * Read the pixel dimensions of a TIFF file's first frame.
 *
 * Delegates to `getImageMeta` (which uses `magick identify`) and
 * returns only the width/height. Throws if dimensions are zero or
 * unreadable — callers in the TIFF plate workflow need to fail fast
 * rather than silently produce corrupt output.
 *
 * @param inputPath - Absolute path to the TIFF file.
 * @returns `{ width, height }` in pixels.
 * @throws {Error} When width or height is zero (indicates unreadable TIFF).
 *
 * @example
 * ```typescript
 * const { width, height } = await getTiffDimensions('/tmp/plate.tif');
 * // { width: 5100, height: 6600 }
 * ```
 */
export const getTiffDimensions = async (
  inputPath: string,
): Promise<{ width: number; height: number }> => {
  const { width, height } = await getImageMeta(inputPath);
  if (width === 0 || height === 0) {
    throw new Error(`Failed to get TIFF dimensions: ${inputPath}`);
  }
  return { width, height };
};