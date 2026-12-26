import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from '@publix/core';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from './image-to-pdf.js';

const execFileAsync = promisify(execFile);
const logger = createLogger('image-meta');

/** Conversion factor from centimeters to inches. */
export const CM_TO_INCH = 2.54;
/** Fallback image resolution (DPI) when metadata is missing or non-positive. */
export const DEFAULT_IMAGE_DPI = 72;

/**
 * Parse a `magick identify` dimension string into a non-negative integer.
 *
 * Returns `0` when the input is missing, non-numeric, or `<= 0`.
 *
 * @param raw - Raw `%w` or `%h` token from `magick identify`.
 * @returns Positive integer dimension, or `0` if invalid/non-positive.
 * @throws This function does not throw.
 */
export const parsePositiveInt = (raw: string | undefined): number => {
  const parsed = Number.parseInt(raw ?? '0', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/**
 * Parse a `magick identify` `%x` resolution string into a positive DPI value.
 *
 * Converts `centimeter` units via {@link CM_TO_INCH} and falls back to
 * {@link DEFAULT_IMAGE_DPI} when the input is missing, non-numeric, or `<= 0`.
 *
 * @param dpiStr - Raw `%x` resolution token from `magick identify`.
 * @returns Positive DPI value.
 * @throws This function does not throw.
 */
export const parseIdentifyDpi = (dpiStr: string | undefined): number => {
  let dpi = Number.parseFloat(dpiStr ?? String(DEFAULT_IMAGE_DPI));
  if (dpiStr?.toLowerCase().includes('centimeter')) {
    dpi = Math.round(dpi * CM_TO_INCH);
  }
  if (!Number.isFinite(dpi) || dpi <= 0) {
    return DEFAULT_IMAGE_DPI;
  }
  return dpi;
};

/**
 * 이미지 메타데이터 (픽셀 크기 + DPI).
 */
export type ImageMeta = {
  width: number;
  height: number;
  dpi: number;
};

/**
 * ImageMagick `identify`로 이미지 메타데이터를 조회한다.
 *
 * 첫 번째 프레임(`[0]`)의 너비, 높이, 가로 해상도(DPI)를 반환한다.
 * 해상도가 centimeter 단위면 DPI로 변환한다(`× 2.54`).
 * 조회 실패 시 `{ width: 0, height: 0, dpi: 72 }`를 반환한다.
 *
 * @param inputPath - 이미지 파일 절대 경로
 * @returns {@link ImageMeta}
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const meta = await getImageMeta('/data/photo.eps');
 * // { width: 847, height: 448, dpi: 300 }
 * ```
 */
export const getImageMeta = async (inputPath: string): Promise<ImageMeta> => {
  try {
    const safeInputPath = normalizeMagickPath(inputPath);
    const { stdout } = await execFileAsync(
      'magick',
      ['identify', '-format', '%w|%h|%x', `${safeInputPath}[0]`],
      IMAGING_EXEC_OPTIONS,
    );

    const [wStr, hStr, dpiStr] = stdout.trim().split('|');

    const width = parsePositiveInt(wStr);
    const height = parsePositiveInt(hStr);
    const dpi = parseIdentifyDpi(dpiStr);

    return { width, height, dpi };
  } catch (error) {
    logger.debug('Failed to read image metadata; returning defaults', { inputPath, error });
    return { width: 0, height: 0, dpi: DEFAULT_IMAGE_DPI };
  }
};
