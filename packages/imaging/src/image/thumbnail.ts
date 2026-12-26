/**
 * Thumbnail generation for print imaging.
 *
 * @module image/thumbnail
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isFileValid, quietUnlinkAsync } from '@publix/core';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from './image-to-pdf.js';

const execFileAsync = promisify(execFile);

/** Default maximum dimension (width or height) for thumbnails. */
const DEFAULT_MAX_DIMENSION = 512;

/**
 * Generate a downscaled thumbnail from a source image.
 *
 * Uses ImageMagick with `-resize '{max}x{max}>'` — the `>` suffix
 * ensures the image is only shrunk, never enlarged. The output
 * preserves the input's aspect ratio.
 *
 * @param inputPath - Absolute path to the source image file.
 * @param outputPath - Absolute path for the output thumbnail file.
 * @param maxDimension - Maximum width or height in pixels (default: `512`).
 * @returns The same `outputPath` on success.
 * @throws {Error} When the ImageMagick command fails.
 *
 * @example
 * ```typescript
 * await generateThumbnail('/tmp/work.png', '/tmp/thumb.png');
 * // → /tmp/thumb.png is at most 512×512
 *
 * await generateThumbnail('/tmp/work.png', '/tmp/thumb.png', 256);
 * // → /tmp/thumb.png is at most 256×256
 * ```
 */
export const generateThumbnail = async (
  inputPath: string,
  outputPath: string,
  maxDimension: number = DEFAULT_MAX_DIMENSION,
): Promise<string> => {
  if (!Number.isSafeInteger(maxDimension) || maxDimension <= 0) {
    throw new Error(`maxDimension must be a positive safe integer (got ${String(maxDimension)})`);
  }
  const safeInput = normalizeMagickPath(inputPath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  let succeeded = false;
  try {
    await execFileAsync(
      'magick',
      [safeInput, '-resize', `${maxDimension}x${maxDimension}>`, safeOutput],
      IMAGING_EXEC_OPTIONS,
    );
    if (!(await isFileValid(safeOutput))) {
      throw new Error(`Thumbnail generation produced missing or empty output: ${outputPath}`);
    }
    succeeded = true;
  } finally {
    if (!succeeded) {
      await quietUnlinkAsync(safeOutput);
    }
  }
  return outputPath;
};
