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

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants as fsConstants, promises as fs } from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { createLogger, getTempDir, isFileValid, quietUnlinkAsync } from '@publix/core';
import {
  IMAGING_EXEC_OPTIONS,
  assertSafeCliPath,
  normalizeMagickPath,
} from '../image/image-to-pdf.js';
import { tracePbmToSvg } from './potrace-runner.js';

const execFileAsync = promisify(execFile);

const logger = createLogger('extract-clip-mask');

/** Maximum buffered stdout/stderr for ImageMagick 8BIM SVG extraction. */
const BIM_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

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

/** SVG 벡터 프리미티브(`<path>`, `<polygon>`, `<polyline>`) 탐지 정규식. */
const VECTOR_PRIMITIVE_REGEX = /<(?:path|polygon|polyline)\b/g;

/** 표준 색공간별 기본 채널 수 및 마스크 이진화 임계값. */
const STANDARD_CHANNELS_RGB = 3;
const STANDARD_CHANNELS_CMYK = 4;
const STANDARD_CHANNELS_GRAY = 1;
const MASK_THRESHOLD_PERCENT = '50%';

/**
 * SVG 문자열 내 벡터 프리미티브(`<path>`, `<polygon>`, `<polyline>`) 개수를 반환한다.
 *
 * @param svgContent - 검사할 SVG 파일 내용
 * @returns 벡터 프리미티브 개수
 * @throws This function does not throw.
 */
const countVectorPrimitives = (svgContent: string): number =>
  (svgContent.match(VECTOR_PRIMITIVE_REGEX) ?? []).length;

/**
 * Inkscape 로 추출한 SVG 가 클립 경로가 아니라 도면인지 검증한다.
 *
 * 벡터 프리미티브 개수가 {@link CLIP_PATH_COUNT_THRESHOLD} 를 초과하면
 * Illustrator 도면으로 판정하여 `false` 를 반환한다.
 *
 * @param svgContent - 검사할 SVG 파일 내용
 * @returns 클립 경로로 사용 가능하면 `true`
 * @throws This function does not throw.
 */
const isClipPathSvg = (svgContent: string): boolean => {
  const vectorCount = countVectorPrimitives(svgContent);
  return vectorCount > 0 && vectorCount <= CLIP_PATH_COUNT_THRESHOLD;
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
 * @throws This function does not throw — all errors are caught and result in `null`.
 */
export const extractClipPathAsSvg = async (
  sourceFilePath: string,
  strategy: ClipPathStrategy = 'inkscape-threshold',
): Promise<string | null> => {
  const tempFileName = `clipping_path_${randomUUID()}.svg`;
  const destSvgPath = path.join(await getTempDir(), tempFileName);

  try {
    await fs.access(sourceFilePath, fsConstants.F_OK);

    // --- Stage 1: ImageMagick 8BIM (Photoshop Clipping Path) ---
    let bimStdout = '';
    try {
      const safeMagickSource = normalizeMagickPath(sourceFilePath);
      const result = await execFileAsync(
        'magick',
        ['identify', '-quiet', '-format', '%[8BIM:1999,2998]', `${safeMagickSource}[0]`],
        { timeout: IMAGING_EXEC_OPTIONS.timeout, maxBuffer: BIM_MAX_BUFFER_BYTES },
      );
      bimStdout = result.stdout;
    } catch (error) {
      logger.debug('ImageMagick 8BIM extraction failed; proceeding to Inkscape fallback', { error });
    }

    // EPS는 EPT(벡터) + TIFF(미리보기) 2개 프레임을 가질 수 있다. `[0]` 없이 추출하면
    // 두 프레임의 동일한 8BIM 클리핑 패스가 각각 출력되어 `<svg>` 문서가 2개 연결되고,
    // 두 번째 `<?xml` 선언이 문서 중간에 와서 libxml2가 "XML declaration allowed only at
    // the start of the document" 오류로 거부한다. 첫 프레임([0])만 추출해 중복을 막는다.
    const trimmedBim = bimStdout.replace(/^\s+/, '');
    if (trimmedBim.includes('<svg') || trimmedBim.includes('<path')) {
      try {
        await fs.writeFile(destSvgPath, trimmedBim);
      } catch (writeError) {
        await quietUnlinkAsync(destSvgPath);
        throw writeError;
      }
      if (await isFileValid(destSvgPath)) {
        return destSvgPath;
      }
      await quietUnlinkAsync(destSvgPath);
    }

    // --- Stage 2: Inkscape (Vector Conversion Fallback) ---
    const ext = path.extname(sourceFilePath).toLowerCase();

    if (!VECTOR_EXTENSIONS.has(ext)) {
      logger.debug('Skipping Inkscape for non-vector format', { ext });
      await quietUnlinkAsync(destSvgPath);
      return null;
    }

    if (strategy === '8bim-only') {
      logger.debug('8BIM-only strategy: skipping Inkscape fallback');
      await quietUnlinkAsync(destSvgPath);
      return null;
    }

    // strategy === 'inkscape-threshold'
    try {
      const safeInkscapeInput = assertSafeCliPath(sourceFilePath, 'Inkscape');
      const safeInkscapeOutput = assertSafeCliPath(destSvgPath, 'Inkscape');
      await execFileAsync(
        'inkscape',
        [safeInkscapeInput, '--export-type=svg', '--export-plain-svg', `--export-filename=${safeInkscapeOutput}`],
        IMAGING_EXEC_OPTIONS,
      );
    } catch (error) {
      logger.warn('Inkscape conversion failed', { error });
      await quietUnlinkAsync(destSvgPath);
      return null;
    }

    // --- Validate Inkscape output: must contain vector paths ---
    if (await isFileValid(destSvgPath)) {
      const rawSvg = await fs.readFile(destSvgPath, 'utf-8');

      const vectorCount = countVectorPrimitives(rawSvg);
      if (vectorCount === 0) {
        logger.debug('SVG has no vector paths — likely raster wrapper');
        await quietUnlinkAsync(destSvgPath);
        return null;
      }

      if (!isClipPathSvg(rawSvg)) {
        logger.debug('Inkscape SVG has too many paths — treating as illustration, not clip', {
          pathCount: vectorCount,
        });
        await quietUnlinkAsync(destSvgPath);
        return null;
      }

      // Strip decorative attributes for clean mask usage
      const cleanSvg = rawSvg
        .replace(/\bstyle=(["'])[^"']*\1/g, '')
        .replace(/\bfill=(["'])[^"']*\1/g, '')
        .replace(/\bstroke=(["'])[^"']*\1/g, '');

      await fs.writeFile(destSvgPath, cleanSvg);
      return destSvgPath;
    }

    // All attempts failed
    await quietUnlinkAsync(destSvgPath);
    return null;
  } catch (error) {
    logger.error('extractClipPathAsSvg failed', { error });
    await quietUnlinkAsync(destSvgPath);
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
 * @throws This function does not throw — all errors are caught and result in `null`.
 */
export const extractMaskChannelAsSvg = async (
  sourceFilePath: string,
): Promise<string | null> => {
  const uniqueId = randomUUID();
  const baseTempDir = await getTempDir();
  const tempDir = path.join(baseTempDir, `channels_${uniqueId}`);
  const destSvgPath = path.join(baseTempDir, `mask_channel_${uniqueId}.svg`);
  let keepOutput = false;

  try {
    await fs.access(sourceFilePath, fsConstants.F_OK);
    const safeTempDir = normalizeMagickPath(tempDir, { forbidPercent: true });
    await fs.mkdir(safeTempDir, { recursive: true });
    const safeSourcePath = normalizeMagickPath(sourceFilePath);

    // --- Stage 1: Identify colorspace ---
    let colorspace = 'RGB';
    try {
      const { stdout } = await execFileAsync(
        'magick',
        ['identify', '-format', '%[colorspace]', `${safeSourcePath}[0]`],
        IMAGING_EXEC_OPTIONS,
      );
      colorspace = stdout.trim().toUpperCase();
    } catch (error) {
      logger.warn('Colorspace identification failed', { sourceFilePath, error });
      return null;
    }

    // --- Stage 2: Separate all channels ---
    const channelPattern = path.join(safeTempDir, 'ch_%d.pbm');
    try {
      await execFileAsync(
        'magick',
        [`${safeSourcePath}[0]`, '-separate', channelPattern],
        IMAGING_EXEC_OPTIONS,
      );
    } catch (error) {
      logger.error('Channel separation failed', { error });
      return null;
    }

    // --- Stage 3: Count channels and detect extra channel ---
    const files = await fs.readdir(tempDir);
    const channelFiles = files
      .filter((f) => f.startsWith('ch_') && f.endsWith('.pbm'))
      .sort((a, b) => {
        const numA = Number.parseInt(a.match(/(\d+)/)?.[0] ?? '0', 10);
        const numB = Number.parseInt(b.match(/(\d+)/)?.[0] ?? '0', 10);
        return numA - numB;
      });

    const totalChannels = channelFiles.length;

    let standardChannelCount = STANDARD_CHANNELS_RGB; // RGB default
    if (colorspace.includes('CMYK')) {
      standardChannelCount = STANDARD_CHANNELS_CMYK;
    } else if (colorspace.includes('GRAY')) {
      standardChannelCount = STANDARD_CHANNELS_GRAY;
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
    const lastChannelFile = channelFiles[channelFiles.length - 1];
    if (lastChannelFile === undefined) {
      return null;
    }
    const lastChannelPath = normalizeMagickPath(path.join(tempDir, lastChannelFile));

    logger.debug('Using mask channel', { channel: lastChannelFile });

    // Threshold + negate for Potrace compatibility
    const processedPbmPath = normalizeMagickPath(
      path.join(tempDir, 'processed_mask.pbm'),
      { forbidPercent: true },
    );

    await execFileAsync(
      'magick',
      [lastChannelPath, '-threshold', MASK_THRESHOLD_PERCENT, '-negate', processedPbmPath],
      IMAGING_EXEC_OPTIONS,
    );

    // Potrace: PBM → SVG (backend selected by POTRACE_BACKEND env var)
    await tracePbmToSvg(processedPbmPath, destSvgPath);

    if (await isFileValid(destSvgPath)) {
      keepOutput = true;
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
    } catch (cleanupError) {
      logger.warn('Failed to clean up extractMaskChannelAsSvg temp directory', { tempDir, error: cleanupError });
    }

    // Remove SVG on failure (kept on success for caller use)
    if (!keepOutput) {
      await quietUnlinkAsync(destSvgPath);
    }
  }
};
