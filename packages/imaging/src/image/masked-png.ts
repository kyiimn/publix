/**
 * Masked PNG rendering for print imaging.
 *
 * Renders AI, PDF, EPS, and SVG files into masked PNG images by
 * extracting clipping paths or mask channels and compositing them
 * as opacity masks via ImageMagick.
 *
 * @module image/masked-png
 */

import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from '@paper-gen/core';
import { extractClipPathAsSvg, extractMaskChannelAsSvg } from '../eps/extract-clip-mask.js';
import { isFileValid, quietUnlink } from '../lib/file-utils.js';

const execAsync = promisify(exec);

const logger = createLogger('masked-png');

/**
 * Renders a source image file (AI, PDF, EPS, SVG, TIFF, etc.) as a masked PNG.
 *
 * Resolution order for mask extraction:
 * 1. **Clip path** — Photoshop 8BIM path or Inkscape vector conversion.
 * 2. **Mask channel** — Extra channel beyond the standard colorspace
 *    channels, traced to SVG via Potrace.
 *
 * If a mask is found, it is composited onto the source image using
 * ImageMagick's `CopyOpacity` compose operator. If no mask is found,
 * the first frame of the source image is converted to PNG directly.
 *
 * Output PNG uses maximum compression settings:
 * - `png:compression-filter=5`
 * - `png:compression-level=9`
 * - `png:compression-strategy=1`
 *
 * @param inputPath - Absolute path to the source image file.
 * @param outputPath - Absolute path for the output PNG file.
 *   Must be provided explicitly — no default path is generated.
 * @returns The same `outputPath` on success.
 * @throws {Error} If PNG generation fails or the output file is invalid.
 *
 * @example
 * ```typescript
 * import { renderMaskedPng } from '@paper-gen/imaging';
 *
 * const result = await renderMaskedPng(
 *   '/data/product-photo.eps',
 *   '/out/product-photo.png',
 * );
 * ```
 */
export const renderMaskedPng = async (
  inputPath: string,
  outputPath: string,
): Promise<string> => {
  let svgPathFile: string | null = null;

  try {
    // Try clip path first, fall back to mask channel
    svgPathFile = await extractClipPathAsSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractMaskChannelAsSvg(inputPath);
    }

    let magickCmd: string;

    if (svgPathFile) {
      // Compose source image with SVG mask as opacity channel
      magickCmd = [
        `magick`,
        `"${inputPath}[0]"`,
        `\\( "${svgPathFile}" -negate \\)`,
        `-alpha off`,
        `-compose CopyOpacity`,
        `-composite`,
        `-define png:compression-filter=5`,
        `-define png:compression-level=9`,
        `-define png:compression-strategy=1`,
        `"${outputPath}"`,
      ].join(' ');
    } else {
      // No mask found — simple conversion of first frame
      magickCmd = `magick "${inputPath}[0]" "${outputPath}"`;
    }

    await execAsync(magickCmd);

    if (!(await isFileValid(outputPath))) {
      throw new Error('PNG generation failed.');
    }

    return outputPath;
  } catch (error) {
    logger.error('renderMaskedPng failed', { inputPath, outputPath, error });
    throw error;
  } finally {
    if (svgPathFile) {
      await quietUnlink(svgPathFile);
    }
  }
};