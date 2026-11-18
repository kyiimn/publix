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
import { extname } from 'node:path';
import { createLogger } from '@publix/core';
import { extractClipPathAsSvg, extractMaskChannelAsSvg } from '../eps/extract-clip-mask.js';
import { isFileValid, quietUnlink } from '../lib/file-utils.js';

const execAsync = promisify(exec);

const logger = createLogger('masked-png');

/**
 * Image dimensions in pixels.
 */
type Dimensions = { width: number; height: number };

/**
 * Reads the pixel dimensions of the first frame of an image or SVG file.
 *
 * Uses ImageMagick `identify` with `%w|%h` format. Returns `{ width: 0, height: 0 }`
 * on failure so callers can skip the resize alignment step.
 *
 * @param filePath - Absolute path to the image/SVG file.
 * @returns Pixel width and height of the first frame.
 *
 * @example
 * ```ts
 * const dims = await readDimensions('/tmp/mask.svg');
 * // { width: 800, height: 600 }
 * ```
 */
const readDimensions = async (filePath: string): Promise<Dimensions> => {
  try {
    const { stdout } = await execAsync(
      `magick identify -format "%w|%h" "${filePath}[0]"`,
    );
    const [wStr, hStr] = stdout.trim().split('|');
    return {
      width: parseInt(wStr ?? '0', 10),
      height: parseInt(hStr ?? '0', 10),
    };
  } catch {
    return { width: 0, height: 0 };
  }
};

/**
 * Options for {@link renderMaskedPng}.
 */
export type RenderMaskedPngOptions = {
  /**
   * When `true`, skip clip-path and mask-channel extraction entirely
   * and perform a plain first-frame conversion to PNG.
   *
   * Use this for images that are known to have no clipping path
   * or when path extraction should be deliberately excluded.
   *
   * @default false
   */
  skipPathExtraction?: boolean;
};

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
 * @param options - Rendering options.
 * @returns The same `outputPath` on success.
 * @throws {Error} If PNG generation fails or the output file is invalid.
 *
 * @example
 * ```typescript
 * import { renderMaskedPng } from '@publix/imaging';
 *
 * // With clip-path extraction (default)
 * const result = await renderMaskedPng(
 *   '/data/product-photo.eps',
 *   '/out/product-photo.png',
 * );
 *
 * // Skip clip-path extraction — plain conversion only
 * const plain = await renderMaskedPng(
 *   '/data/product-photo.eps',
 *   '/out/product-photo.png',
 *   { skipPathExtraction: true },
 * );
 * ```
 */
export const renderMaskedPng = async (
  inputPath: string,
  outputPath: string,
  options: RenderMaskedPngOptions = {},
): Promise<string> => {
  const { skipPathExtraction = false } = options;

  if (skipPathExtraction) {
    try {
      if (extname(inputPath).toLowerCase() === '.eps') {
        // EPS는 클리핑 패스(eoclip)가 PostScript 코드에 박혀 있어 Ghostscript가
        // 렌더링 시 항상 적용한다. `magick` 경유 시에도 클리핑되어 skipPathExtraction이
        // 무시되므로, clip/eoclip을 no-op으로 재정의해 패스 없이 전체 이미지를 렌더한다.
        await execAsync(
          `gs -dSAFER -dBATCH -dNOPAUSE -sDEVICE=png16m -dEPSCrop ` +
            `-sOutputFile="${outputPath}" -c "/clip {} bind def /eoclip {} bind def" -f "${inputPath}"`,
        );
      } else {
        await execAsync(`magick "${inputPath}[0]" "${outputPath}"`);
      }
      if (!(await isFileValid(outputPath))) {
        throw new Error('PNG generation failed.');
      }
      return outputPath;
    } catch (error) {
      logger.error('renderMaskedPng (skipPathExtraction) failed', { inputPath, outputPath, error });
      throw error;
    }
  }

  let svgPathFile: string | null = null;

  try {
    // Try clip path first, fall back to mask channel
    svgPathFile = await extractClipPathAsSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractMaskChannelAsSvg(inputPath);
    }

    let magickCmd: string;

    if (svgPathFile) {
      const rasterDims = await readDimensions(inputPath);
      const svgDims = await readDimensions(svgPathFile);

      const needsAlign =
        rasterDims.width > 0 &&
        rasterDims.height > 0 &&
        svgDims.width > 0 &&
        svgDims.height > 0 &&
        (rasterDims.width !== svgDims.width ||
          rasterDims.height !== svgDims.height);

      const resizeToSvg = needsAlign
        ? `-resize ${svgDims.width}x${svgDims.height}!`
        : '';
      const restoreToRaster = needsAlign
        ? `-resize ${rasterDims.width}x${rasterDims.height}!`
        : '';

      magickCmd = [
        `magick`,
        `"${inputPath}[0]"`,
        resizeToSvg,
        `\\( "${svgPathFile}" -negate \\)`,
        `-alpha off`,
        `-compose CopyOpacity`,
        `-composite`,
        restoreToRaster,
        `-define png:compression-filter=5`,
        `-define png:compression-level=9`,
        `-define png:compression-strategy=1`,
        `"${outputPath}"`,
      ]
        .filter((part) => part.length > 0)
        .join(' ');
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