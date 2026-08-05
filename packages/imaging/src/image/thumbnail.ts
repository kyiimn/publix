/**
 * Thumbnail generation for print imaging.
 *
 * @module image/thumbnail
 */

import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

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
  const command = `magick "${inputPath}" -resize '${maxDimension}x${maxDimension}>' "${outputPath}"`;
  await execAsync(command);
  return outputPath;
};