/**
 * Masked PNG rendering for print imaging.
 *
 * Renders AI, PDF, EPS, and SVG files into masked PNG images by
 * extracting clipping paths or mask channels and compositing them
 * as opacity masks via ImageMagick.
 *
 * @module image/masked-png
 */

import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { promisify } from 'node:util';
import { createLogger, isFileValid, quietUnlinkAsync } from '@publix/core';
import { extractClipPathAsSvg, extractMaskChannelAsSvg } from '../eps/extract-clip-mask.js';
import { parsePositiveInt } from './image-meta.js';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from '../lib/index.js';
import { assertSafeGsInputPath, assertSafeGsOutputPath } from './image-to-pdf.js';

const execFileAsync = promisify(execFile);

const logger = createLogger('masked-png');

/**
 * Image dimensions in pixels.
 */
type Dimensions = { width: number; height: number };

/**
 * Reads the pixel dimensions of the first frame of an image or SVG file.
 *
 * Uses ImageMagick `identify` with `%w|%h` format. Returns `{ width: 0, height: 0 }`
 * on failure or invalid/non-positive dimensions so callers can skip the resize
 * alignment step.
 *
 * @param filePath - Absolute path to the image/SVG file.
 * @returns Pixel width and height of the first frame, or `{ width: 0, height: 0 }` on failure.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const dims = await readDimensions('/tmp/mask.svg');
 * // { width: 800, height: 600 }
 * ```
 */
const readDimensions = async (filePath: string): Promise<Dimensions> => {
  try {
    const safeFilePath = normalizeMagickPath(filePath);
    const { stdout } = await execFileAsync(
      'magick',
      ['identify', '-format', '%w|%h', `${safeFilePath}[0]`],
      IMAGING_EXEC_OPTIONS,
    );
    const [wStr, hStr] = stdout.trim().split('|');
    const width = parsePositiveInt(wStr);
    const height = parsePositiveInt(hStr);
    return { width, height };
  } catch (error) {
    logger.debug('Failed to read image dimensions; returning zeros', { filePath, error });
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
 * Partial or 0-byte `outputPath` files are removed on failure.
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
 * @throws {Error} When path validation fails, subprocess execution fails, or the output file is invalid.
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
    let succeeded = false;
    let cleanupTarget: string | null = null;
    try {
      if (extname(inputPath).toLowerCase() === '.eps') {
        const safeGsInput = assertSafeGsInputPath(inputPath);
        const safeGsOutput = assertSafeGsOutputPath(outputPath);
        cleanupTarget = safeGsOutput;
        // EPS는 클리핑 패스(eoclip)가 PostScript 코드에 박혀 있어 Ghostscript가
        // 렌더링 시 항상 적용한다. `magick` 경유 시에도 클리핑되어 skipPathExtraction이
        // 무시되므로, clip/eoclip을 no-op으로 재정의해 패스 없이 전체 이미지를 렌더한다.
        await execFileAsync(
          'gs',
          [
            '-q',
            '-dSAFER',
            '-dBATCH',
            '-dNOPAUSE',
            '-sDEVICE=png16m',
            '-dEPSCrop',
            `-sOutputFile=${safeGsOutput}`,
            '-c',
            '/clip {} bind def /eoclip {} bind def',
            '-f',
            safeGsInput,
          ],
          IMAGING_EXEC_OPTIONS,
        );
      } else {
        const safeInput = normalizeMagickPath(inputPath);
        const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
        cleanupTarget = safeOutput;
        await execFileAsync('magick', [`${safeInput}[0]`, safeOutput], IMAGING_EXEC_OPTIONS);
      }
      if (!(await isFileValid(cleanupTarget))) {
        throw new Error('PNG generation failed.');
      }
      succeeded = true;
      return outputPath;
    } catch (error) {
      logger.error('renderMaskedPng (skipPathExtraction) failed', { inputPath, outputPath, error });
      throw error;
    } finally {
      if (!succeeded && cleanupTarget !== null) {
        await quietUnlinkAsync(cleanupTarget);
      }
    }
  }

  let svgPathFile: string | null = null;
  let succeeded = false;
  let cleanupTarget: string | null = null;

  try {
    const safeInput = normalizeMagickPath(inputPath);
    const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
    cleanupTarget = safeOutput;

    // Try clip path first, fall back to mask channel
    svgPathFile = await extractClipPathAsSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractMaskChannelAsSvg(inputPath);
    }

    let magickArgs: string[];

    if (svgPathFile) {
      const safeSvgPath = normalizeMagickPath(svgPathFile);
      const rasterDims = await readDimensions(safeInput);
      const svgDims = await readDimensions(safeSvgPath);

      const needsAlign =
        rasterDims.width > 0 &&
        rasterDims.height > 0 &&
        svgDims.width > 0 &&
        svgDims.height > 0 &&
        (rasterDims.width !== svgDims.width ||
          rasterDims.height !== svgDims.height);

      magickArgs = [
        `${safeInput}[0]`,
        ...(needsAlign ? ['-resize', `${svgDims.width}x${svgDims.height}!`] : []),
        '(',
        safeSvgPath,
        '-negate',
        ')',
        '-alpha',
        'off',
        '-compose',
        'CopyOpacity',
        '-composite',
        ...(needsAlign ? ['-resize', `${rasterDims.width}x${rasterDims.height}!`] : []),
        '-define',
        'png:compression-filter=5',
        '-define',
        'png:compression-level=9',
        '-define',
        'png:compression-strategy=1',
        safeOutput,
      ];
    } else {
      // No mask found — simple conversion of first frame
      magickArgs = [`${safeInput}[0]`, safeOutput];
    }

    await execFileAsync('magick', magickArgs, IMAGING_EXEC_OPTIONS);

    if (!(await isFileValid(cleanupTarget))) {
      throw new Error('PNG generation failed.');
    }

    succeeded = true;
    return outputPath;
  } catch (error) {
    logger.error('renderMaskedPng failed', { inputPath, outputPath, error });
    throw error;
  } finally {
    if (svgPathFile) {
      await quietUnlinkAsync(svgPathFile);
    }
    if (!succeeded && cleanupTarget !== null) {
      await quietUnlinkAsync(cleanupTarget);
    }
  }
};
