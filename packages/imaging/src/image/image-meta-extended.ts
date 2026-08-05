/**
 * Extended image metadata with colorspace detection.
 *
 * Extends {@link ImageMeta} with `colorType` for callers that need
 * colorspace information alongside dimensions and DPI.
 *
 * @module image/image-meta-extended
 */

import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type { ImageMeta } from './image-meta.js';

const execAsync = promisify(exec);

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
    const { stdout } = await execAsync(
      `magick identify -format "%w|%h|%x|%y|%[colorspace]" "${inputPath}[0]"`,
    );

    const parts = stdout.trim().split('|');
    const width = parseInt(parts[0] ?? '0', 10) || 0;
    const height = parseInt(parts[1] ?? '0', 10) || 0;
    let dpi = parseFloat(parts[2] ?? '72') || 72;
    const colorspaceRaw = (parts[4] ?? 'sRGB').trim();

    if (parts[2]?.toLowerCase().includes('centimeter')) {
      dpi = Math.round(dpi * 2.54);
    }

    if (!dpi || dpi <= 0) dpi = 72;

    return {
      width,
      height,
      dpi,
      colorType: classifyColorspace(colorspaceRaw),
    };
  } catch {
    return { width: 0, height: 0, dpi: 72, colorType: 'RGB' };
  }
};