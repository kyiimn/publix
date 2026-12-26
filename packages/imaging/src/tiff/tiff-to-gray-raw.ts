/**
 * TIFF-specific operations for print imaging.
 *
 * Provides TIFF-to-grayscale-raw extraction and dimension querying
 * for prepress plate separation workflows.
 *
 * @module tiff/tiff-to-gray-raw
 */

import { execFile } from 'node:child_process';
import { createLogger, isFileValid, quietUnlinkAsync } from '@publix/core';
import { promisify } from 'node:util';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from '../image/image-to-pdf.js';

const execFileAsync = promisify(execFile);

const logger = createLogger('tiff-to-gray-raw');

/**
 * Extract 8-bit grayscale raw pixel data from a TIFF file.
 *
 * Uses ImageMagick to strip TIFF headers and write raw 8-bit gray
 * pixel data. The output has no image format headers — just raw
 * bytes suitable for Ghostscript halftone processing.
 *
 * @param src - Absolute path to the input TIFF file.
 * @param dst - Absolute path for the output `.gray` raw data file.
 * @returns Resolves when the raw grayscale file has been written.
 * @throws {Error} When the ImageMagick command fails or a path is invalid.
 *
 * @example
 * ```typescript
 * await tiffToGrayRaw('/tmp/plate.tif', '/tmp/plate.gray');
 * // → /tmp/plate.gray now contains raw 8-bit grayscale pixels
 * ```
 */
export const tiffToGrayRaw = async (src: string, dst: string): Promise<void> => {
  const safeSrc = normalizeMagickPath(src);
  const safeDst = normalizeMagickPath(dst, { forbidPercent: true });
  logger.debug('Extracting gray raw data', { src, dst });
  let succeeded = false;
  try {
    await execFileAsync('magick', [safeSrc, '-depth', '8', `gray:${safeDst}`], IMAGING_EXEC_OPTIONS);
    if (!(await isFileValid(safeDst))) {
      throw new Error(`TIFF-to-gray-raw produced missing or empty output: ${dst}`);
    }
    succeeded = true;
  } finally {
    if (!succeeded) {
      await quietUnlinkAsync(safeDst);
    }
  }
};
