/**
 * Extended image metadata with colorspace detection.
 *
 * Extends {@link ImageMeta} with `colorType` for callers that need
 * colorspace information alongside dimensions and DPI. For spot-color
 * raster containers (PSD/PSB/TIFF) it also attaches spot-channel, duotone,
 * and grayscale/bitmap metadata collected by {@link readSpotRasterMetadata}.
 *
 * @module image/image-meta-extended
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger, type PlacedSpotInkInfo } from '@publix/core';
import { DEFAULT_IMAGE_DPI, parseIdentifyDpi, parsePositiveInt, type ImageMeta } from './image-meta.js';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from '../lib/index.js';
import { isSpotRasterExtension, readSpotRasterMetadata } from './psd-tiff-spot-parser.js';

const execFileAsync = promisify(execFile);
const logger = createLogger('image-meta-extended');

/** Colorspace classification used by print workflows. */
export type ColorType = 'CMYK' | 'GRAY' | 'RGB';

/** Image metadata including colorspace classification and optional spot-color info. */
export type ImageMetaExtended = ImageMeta & {
  colorType: ColorType;
  /** Spot inks collected from a PSD/PSB/TIFF (empty/absent for other formats). */
  spotChannels?: PlacedSpotInkInfo[];
  /** True when the source is a Photoshop duotone (PSD/PSB colour mode 8). */
  isDuotone?: boolean;
  /** True when the source is grayscale (8-bit) or 1-bit bitmap. */
  isGrayscaleOrBitmap?: boolean;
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
 * When the input is a spot-color raster (`.psd`/`.psb`/`.tif`/`.tiff`),
 * `spotChannels`, `isDuotone`, and `isGrayscaleOrBitmap` are attached from
 * {@link readSpotRasterMetadata}; these fields are omitted (not set to
 * `undefined`) for other formats to preserve the legacy return shape.
 *
 * @param inputPath - Absolute path to the image file.
 * @returns {@link ImageMetaExtended} with width, height, dpi, colorType, and optional spot fields.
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

    const colorType = classifyColorspace(colorspaceRaw);
    const spotMeta = isSpotRasterExtension(safeInput)
      ? await readSpotRasterMetadata(safeInput)
      : null;

    return {
      width,
      height,
      dpi,
      colorType,
      ...(spotMeta !== null && spotMeta.spotChannels.length > 0 && {
        spotChannels: spotMeta.spotChannels,
      }),
      ...(spotMeta !== null && spotMeta.isDuotone && { isDuotone: true }),
      ...(spotMeta !== null && spotMeta.isGrayscaleOrBitmap && { isGrayscaleOrBitmap: true }),
    };
  } catch (error) {
    logger.debug('Failed to read extended image metadata; returning defaults', { inputPath, error });
    return { width: 0, height: 0, dpi: DEFAULT_IMAGE_DPI, colorType: 'RGB' };
  }
};
