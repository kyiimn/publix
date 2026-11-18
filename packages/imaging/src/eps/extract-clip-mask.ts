/**
 * SVG path extraction utilities for print imaging.
 *
 * Extracts clipping paths and mask channels from vector/raster files
 * (AI, EPS, PDF, SVG) and converts them to SVG format for use as
 * ImageMagick composition masks.
 *
 * Extraction strategy:
 * 1. **Clip path** — Photoshop 8BIM paths via ImageMagick, with
 *    Inkscape vector conversion as fallback for EPS/AI/PDF/SVG files.
 * 2. **Mask channel** — Extra channels beyond the standard
 *    colorspace channels (5th for CMYK, 4th for RGB), traced to SVG
 *    via Potrace.
 *
 * @module eps/extract-clip-mask
 */

import { exec } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { constants as fsConstants } from 'node:fs';
import * as path from 'node:path';
import { createLogger, getTempDir } from '@publix/core';
import { promisify } from 'node:util';
import { isFileValid, quietUnlink } from '../lib/file-utils.js';
import { tracePbmToSvg } from './potrace-runner.js';

const execAsync = promisify(exec);

const logger = createLogger('extract-clip-mask');

/** File extensions that contain vector paths suitable for Inkscape conversion. */
const VECTOR_EXTENSIONS = new Set(['.eps', '.ai', '.pdf', '.svg']);

/**
 * 클립 경로 추출 전략.
 *
 * - `'8bim-only'` — Photoshop 8BIM 메타데이터만 사용. 없으면 `null`.
 *   EPS 의 Inkscape SVG 변환이 도면 전체를 추출하는 문제를 회피.
 * - `'inkscape-threshold'` — 8BIM 우선, Inkscape 폴백 시 path 개수로
 *   클립 경로 vs 도면 판별 (기본값).
 */
export type ClipPathStrategy = '8bim-only' | 'inkscape-threshold';

/** path 개수 임계값 — 이 값을 초과하면 도면으로 판정. */
const CLIP_PATH_COUNT_THRESHOLD = 100;

/**
 * Inkscape 로 추출한 SVG 가 클립 경로가 아니라 도면인지 검증한다.
 *
 * path 개수가 {@link CLIP_PATH_COUNT_THRESHOLD} 를 초과하면
 * Illustrator 도면으로 판정하여 `false` 를 반환한다.
 *
 * @param svgContent - 검사할 SVG 파일 내용
 * @returns 클립 경로로 사용 가능하면 `true`
 */
const isClipPathSvg = (svgContent: string): boolean => {
  const pathCount = (svgContent.match(/<path/g) ?? []).length;
  return pathCount > 0 && pathCount <= CLIP_PATH_COUNT_THRESHOLD;
};

/**
 * Extracts a clip path from the source file and saves it as an SVG.
 *
 * Resolution order depends on `strategy`:
 * 1. **ImageMagick 8BIM** (all strategies) — Extracts Photoshop Clipping
 *    Path metadata directly from embedded resource blocks. Works for any
 *    format that carries 8BIM resources.
 * 2. **Inkscape fallback** — Falls back to full SVG export for vector
 *    source files (`.eps`, `.ai`, `.pdf`, `.svg`). Raster formats are
 *    never passed to Inkscape.
 *    - `'8bim-only'` — skips Inkscape fallback entirely.
 *    - `'inkscape-threshold'` (default) — accepts Inkscape SVG only when
 *      path count is within {@link CLIP_PATH_COUNT_THRESHOLD}.
 *
 * The resulting SVG has all `fill`, `stroke`, and `style` attributes
 * stripped so it can be used as a pure opacity mask.
 *
 * @param sourceFilePath - Absolute path to the source image file.
 * @param strategy - Clip path extraction strategy (default: `'inkscape-threshold'`).
 * @returns Absolute path to the generated temporary SVG file, or `null`
 *   if no usable clip path was found. Caller **must** delete the file
 *   after use.
 * @throws Never — all errors are caught and result in `null`.
 */
export const extractClipPathAsSvg = async (
  sourceFilePath: string,
  strategy: ClipPathStrategy = 'inkscape-threshold',
): Promise<string | null> => {
  const tempFileName = `clipping_path_${Date.now()}_${Math.random().toString(36).substring(7)}.svg`;
  const destSvgPath = path.join(await getTempDir(), tempFileName);

  try {
    await fs.access(sourceFilePath, fsConstants.F_OK);

    // --- Stage 1: ImageMagick 8BIM (Photoshop Clipping Path) ---
    try {
      const { stdout } = await execAsync(
        `magick identify -quiet -format "%[8BIM:1999,2998]" "${sourceFilePath}[0]"`,
        { maxBuffer: 64 * 1024 * 1024 },
      );
      // EPS는 EPT(벡터) + TIFF(미리보기) 2개 프레임을 가질 수 있다. `[0]` 없이 추출하면
      // 두 프레임의 동일한 8BIM 클리핑 패스가 각각 출력되어 `<svg>` 문서가 2개 연결되고,
      // 두 번째 `<?xml` 선언이 문서 중간에 와서 libxml2가 "XML declaration allowed only at
      // the start of the document" 오류로 거부한다. 첫 프레임([0])만 추출해 중복을 막는다.
      await fs.writeFile(destSvgPath, stdout.replace(/^\s+/, ''));
    } catch {
      /* Magick error — proceed to Inkscape fallback */
    }

    if (await isFileValid(destSvgPath)) {
      return destSvgPath;
    }

    // --- Stage 2: Inkscape (Vector Conversion Fallback) ---
    const ext = path.extname(sourceFilePath).toLowerCase();

    if (!VECTOR_EXTENSIONS.has(ext)) {
      logger.debug('Skipping Inkscape for non-vector format', { ext });
      await quietUnlink(destSvgPath);
      return null;
    }

    if (strategy === '8bim-only') {
      logger.debug('8BIM-only strategy: skipping Inkscape fallback');
      await quietUnlink(destSvgPath);
      return null;
    }

    // strategy === 'inkscape-threshold'
    const inkscapeCommand = `inkscape "${sourceFilePath}" --export-type=svg --export-plain-svg --export-filename="${destSvgPath}"`;

    try {
      await execAsync(inkscapeCommand);
    } catch (error) {
      logger.warn('Inkscape conversion failed', { error });
      await quietUnlink(destSvgPath);
      return null;
    }

    // --- Validate Inkscape output: must contain vector paths ---
    if (await isFileValid(destSvgPath)) {
      const rawSvg = await fs.readFile(destSvgPath, 'utf-8');

      const hasVectorPath =
        rawSvg.includes('<path') ||
        rawSvg.includes('<polygon') ||
        rawSvg.includes('<polyline');

      if (!hasVectorPath) {
        logger.debug('SVG has no vector paths — likely raster wrapper');
        await quietUnlink(destSvgPath);
        return null;
      }

      if (!isClipPathSvg(rawSvg)) {
        logger.debug('Inkscape SVG has too many paths — treating as illustration, not clip', {
          pathCount: (rawSvg.match(/<path/g) ?? []).length,
        });
        await quietUnlink(destSvgPath);
        return null;
      }

      // Strip decorative attributes for clean mask usage
      const cleanSvg = rawSvg
        .replace(/style="[^"]*"/g, '')
        .replace(/fill="[^"]*"/g, '')
        .replace(/stroke="[^"]*"/g, '');

      await fs.writeFile(destSvgPath, cleanSvg);
      return destSvgPath;
    }

    // All attempts failed
    await quietUnlink(destSvgPath);
    return null;
  } catch (error) {
    logger.error('extractClipPathAsSvg failed', { error });
    await quietUnlink(destSvgPath);
    return null;
  }
};

/**
 * Extracts the extra mask channel from an image and converts it to SVG.
 *
 * Determines the source colorspace, separates all channels, and checks whether
 * an additional channel beyond the standard count exists:
 * - **CMYK**: 4 standard → 5th channel is mask
 * - **RGB**: 3 standard → 4th channel is mask
 * - **Grayscale**: 1 standard → 2nd channel is mask
 *
 * The extra channel is thresholded, negated, and traced to SVG via Potrace.
 *
 * @param sourceFilePath - Absolute path to the source image file.
 * @returns Absolute path to the generated temporary SVG file, or `null`
 *   if no extra channel was found. Caller **must** delete the file after use.
 * @throws Never — all errors are caught and result in `null`.
 */
export const extractMaskChannelAsSvg = async (
  sourceFilePath: string,
): Promise<string | null> => {
  const uniqueId = `${Date.now()}_${Math.random().toString(36).substring(7)}`;
  const baseTempDir = await getTempDir();
  const tempDir = path.join(baseTempDir, `channels_${uniqueId}`);
  const destSvgPath = path.join(baseTempDir, `mask_channel_${uniqueId}.svg`);

  try {
    await fs.access(sourceFilePath, fsConstants.F_OK);
    await fs.mkdir(tempDir, { recursive: true });

    // --- Stage 1: Identify colorspace ---
    let colorspace = 'RGB';
    try {
      const { stdout } = await execAsync(
        `magick identify -format "%[colorspace]" "${sourceFilePath}[0]"`,
      );
      colorspace = stdout.trim().toUpperCase();
    } catch {
      logger.warn('Colorspace identification failed');
      return null;
    }

    // --- Stage 2: Separate all channels ---
    const splitCommand = `magick "${sourceFilePath}[0]" -separate "${path.join(tempDir, 'ch_%d.pbm')}"`;
    try {
      await execAsync(splitCommand);
    } catch (error) {
      logger.error('Channel separation failed', { error });
      return null;
    }

    // --- Stage 3: Count channels and detect extra channel ---
    const files = await fs.readdir(tempDir);
    const channelFiles = files
      .filter((f) => f.startsWith('ch_') && f.endsWith('.pbm'))
      .sort((a, b) => {
        const numA = parseInt(a.match(/(\d+)/)?.[0] ?? '0');
        const numB = parseInt(b.match(/(\d+)/)?.[0] ?? '0');
        return numA - numB;
      });

    const totalChannels = channelFiles.length;

    let standardChannelCount = 3; // RGB default
    if (colorspace.includes('CMYK')) {
      standardChannelCount = 4;
    } else if (colorspace.includes('GRAY')) {
      standardChannelCount = 1;
    }

    logger.debug('Channel analysis', {
      colorspace,
      totalChannels,
      standardChannelCount,
    });

    if (totalChannels <= standardChannelCount) {
      logger.debug('No mask channel found', {
        totalChannels,
        standardChannelCount,
      });
      return null;
    }

    // --- Stage 4: Trace extra channel to SVG ---
    // Guaranteed non-empty: we already returned null when totalChannels <= standardChannelCount
    const lastChannelFile = channelFiles[channelFiles.length - 1]!;
    const lastChannelPath = path.join(tempDir, lastChannelFile);

    logger.debug('Using mask channel', { channel: lastChannelFile });

    // Threshold + negate for Potrace compatibility
    const processedPbmPath = path.join(tempDir, 'processed_mask.pbm');
    const prepCommand = `magick "${lastChannelPath}" -threshold 50% -negate "${processedPbmPath}"`;

    await execAsync(prepCommand);

    // Potrace: PBM → SVG (backend selected by POTRACE_BACKEND env var)
    await tracePbmToSvg(processedPbmPath, destSvgPath);

    if (await isFileValid(destSvgPath)) {
      return destSvgPath;
    }

    return null;
  } catch (error) {
    logger.error('extractMaskChannelAsSvg failed', { error });
    return null;
  } finally {
    // Clean up temp directory
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {
      /* Ignore cleanup errors */
    }

    // Remove SVG on failure (kept on success for caller use)
    if (!(await isFileValid(destSvgPath))) {
      await quietUnlink(destSvgPath);
    }
  }
};