/**
 * TIFF-specific operations for print imaging.
 *
 * Provides TIFF-to-grayscale-raw extraction and dimension querying
 * for prepress plate separation workflows.
 *
 * @module tiff/tiff-to-gray-raw
 */

import { exec } from 'node:child_process';
import { createLogger } from '@paper-gen/core';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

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
 * @throws {Error} When the ImageMagick command fails.
 *
 * @example
 * ```typescript
 * await tiffToGrayRaw('/tmp/plate.tif', '/tmp/plate.gray');
 * // → /tmp/plate.gray now contains raw 8-bit grayscale pixels
 * ```
 */
export const tiffToGrayRaw = async (src: string, dst: string): Promise<void> => {
  const command = `magick "${src}" -depth 8 gray:"${dst}"`;
  logger.debug('Extracting gray raw data', { src, dst });
  await execAsync(command);
};