/**
 * Extended image metadata with colorspace detection.
 *
 * Extends {@link ImageMeta} with `colorType` for callers that need
 * colorspace information alongside dimensions and DPI.
 *
 * @module image/image-meta-extended
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from '@publix/core';
import { DEFAULT_IMAGE_DPI, parseIdentifyDpi, parsePositiveInt, type ImageMeta } from './image-meta.js';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from './image-to-pdf.js';

const execFileAsync = promisify(execFile);
const logger = createLogger('image-meta-extended');

/** Colorspace classification used by print workflows. */
export type ColorType = 'CMYK' | 'GRAY' | 'RGB';

/** Image metadata including colorspace classification. */
export type ImageMetaExtended = ImageMeta & {
  colorType: ColorType;
};

/**
 * Map an ImageMagick colorspace string to a {@link ColorType}.
 *
 * @param raw - Raw colorspace string from `magick identify` (e.g. `"sRGB"`, `"CMYK"`, `"Gray"`).
 * @returns The classified {@link ColorType}.
 * @throws This function does not throw.
 */
const classifyColorspace = (raw: string): ColorType => {
  if (raw === 'CMYK') return 'CMYK';
  if (raw === 'Gray' || raw === 'GrayScale') return 'GRAY';
  return 'RGB';
};

/**
 * Read image metadata including colorspace via ImageMagick `identify`.
 *
 * Uses pipe-delimited format `"%w|%h|%x|%y|%[colorspace]"` for reliable
 * parsing. Returns `{ width: 0, height: 0, dpi: 72, colorType: 'RGB' }`
 * on failure, matching the safe-default convention of {@link getImageMeta}.
 *
 * @param inputPath - Absolute path to the image file.
 * @returns {@link ImageMetaExtended} with width, height, dpi, and colorType.
 * @throws This function does not throw.
 *
 * @example
 * ```typescript
 * const meta = await getImageMetaExtended('/data/photo.eps');
 * // { width: 847, height: 448, dpi: 300, colorType: 'CMYK' }
 * ```
 */
export const getImageMetaExtended = async (
  inputPath: string,
): Promise<ImageMetaExtended> => {
  try {
    const safeInput = normalizeMagickPath(inputPath);
    const { stdout } = await execFileAsync(
      'magick',
      ['identify', '-format', '%w|%h|%x|%y|%[colorspace]', `${safeInput}[0]`],
      IMAGING_EXEC_OPTIONS,
    );

    const parts = stdout.trim().split('|');
    const width = parsePositiveInt(parts[0]);
    const height = parsePositiveInt(parts[1]);
    const dpi = parseIdentifyDpi(parts[2]);
    const colorspaceRaw = (parts[4] ?? 'sRGB').trim();

    return {
      width,
      height,
      dpi,
      colorType: classifyColorspace(colorspaceRaw),
    };
  } catch (error) {
    logger.debug('Failed to read extended image metadata; returning defaults', { inputPath, error });
    return { width: 0, height: 0, dpi: DEFAULT_IMAGE_DPI, colorType: 'RGB' };
  }
};
