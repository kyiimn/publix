/**
 * Post-separation CMYK trapping using ImageMagick morphology.
 *
 * Implements ink-order trapping: lighter inks spread into darker ink
 * boundaries to hide misregistration. Based on expired Heidelberg
 * US 6,795,214 pixel-filter principles, simplified to ink-order rules
 * per newspaper production practice.
 *
 * Algorithm:
 * 1. For each lighter plate (Y, C, M), dilate by trap radius.
 * 2. Create a darker-ink mask from all darker plates.
 * 3. Trap zone = dilated lighter AND NOT original lighter AND darker mask.
 * 4. Trapped plate = original lighter OR trap zone.
 * 5. K plate is never modified (K-preserving for BlackText/Overprint).
 *
 * @module tiff/trap-plates
 */

import { exec } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { createLogger, getTempDir } from '@paper-gen/core';
import { promisify } from 'node:util';
import { isFileValid, quietUnlink } from '../lib/file-utils.js';

const execAsync = promisify(exec);

const logger = createLogger('trap-plates');

/** ImageMagick memory limit to prevent OOM on large plates. */
const IM_MEMORY_LIMIT = '4GiB';
const IM_MAP_LIMIT = '8GiB';

/**
 * Ink-order trap pair definition.
 *
 * @property lighter - Plate name that spreads (lighter ink).
 * @property darker  - Plate names the lighter ink spreads into.
 */
type TrapPair = {
  lighter: string;
  darker: string[];
};

/**
 * Trap configuration.
 *
 * @property cmykPlates - Map of plate name → source TIFF file path.
 * @property trapRadius - ImageMagick morphology radius (Diamond:N). Default 3 ≈ 7px at 1200 DPI.
 * @property workDir    - Directory for intermediate files. Defaults to temp dir.
 * @property parallel   - Run trap pairs in parallel. Default true.
 */
export type TrapConfig = {
  cmykPlates: {
    Cyan: string;
    Magenta: string;
    Yellow: string;
    Black: string;
  };
  trapRadius?: number;
  workDir?: string;
  parallel?: boolean;
};

/** Ink-order trap pairs: lighter → darker. */
const TRAP_PAIRS: TrapPair[] = [
  { lighter: 'Cyan', darker: ['Magenta', 'Black'] },
  { lighter: 'Magenta', darker: ['Black'] },
  { lighter: 'Yellow', darker: ['Cyan', 'Magenta', 'Black'] },
];

/**
 * Build the darker-ink mask for a trap pair.
 *
 * Creates a single TIFF where any pixel with ink in ANY of the darker
 * plates is non-zero. Uses ImageMagick `-evaluate-sequence Max` to
 * merge multiple plates into one mask.
 *
 * @param darkerPaths - File paths of all darker plates.
 * @param outputPath  - Output mask file path.
 * @throws ImageMagick execution failure.
 */
const buildDarkerMask = async (
  darkerPaths: string[],
  outputPath: string,
): Promise<void> => {
  if (darkerPaths.length === 1) {
    await fs.copyFile(darkerPaths[0]!, outputPath);
    return;
  }

  const cmd = `magick -limit memory ${IM_MEMORY_LIMIT} -limit map ${IM_MAP_LIMIT} ${darkerPaths.map((p) => `"${p}"`).join(' ')} -evaluate-sequence Max "${outputPath}"`;
  await execAsync(cmd);
};

/**
 * Apply trapping to a single lighter plate.
 *
 * Produces a trapped version of the lighter plate where it spreads
 * into darker ink boundaries by the configured trap radius.
 *
 * Formula:
 *   trap_zone = dilate(lighter) AND NOT lighter AND darker_mask
 *   result    = lighter OR trap_zone
 *
 * Uses intermediate files to avoid shell escaping issues with
 * ImageMagick's parenthesis grouping.
 *
 * @param lighterPath    - Source TIFF path of the lighter plate.
 * @param darkerMaskPath - Darker-ink mask TIFF path.
 * @param outputPath     - Output trapped TIFF path.
 * @param trapRadius     - Morphology radius (Diamond:N).
 * @param workDir        - Directory for intermediate files.
 * @throws ImageMagick execution failure.
 */
const trapLighterPlate = async (
  lighterPath: string,
  darkerMaskPath: string,
  outputPath: string,
  trapRadius: number,
  workDir: string,
): Promise<void> => {
  const kernel = `Diamond:${trapRadius}`;
  const dilPath = path.join(workDir, `dil_${path.basename(outputPath)}`);
  const notLighterPath = path.join(workDir, `not_${path.basename(outputPath)}`);
  const trapZonePath = path.join(workDir, `zone_${path.basename(outputPath)}`);

  try {
    const imLimit = `-limit memory ${IM_MEMORY_LIMIT} -limit map ${IM_MAP_LIMIT}`;
    await execAsync(`magick ${imLimit} "${lighterPath}" -morphology Dilate ${kernel} "${dilPath}"`);
    await execAsync(`magick ${imLimit} "${lighterPath}" -threshold 1 -negate "${notLighterPath}"`);
    await execAsync(
      `magick ${imLimit} "${dilPath}" "${notLighterPath}" -compose Multiply -composite "${darkerMaskPath}" -compose Multiply -composite "${trapZonePath}"`,
    );
    await execAsync(
      `magick ${imLimit} "${lighterPath}" "${trapZonePath}" -compose Lighten -composite "${outputPath}"`,
    );
  } finally {
    await quietUnlink(dilPath);
    await quietUnlink(notLighterPath);
    await quietUnlink(trapZonePath);
  }
};

/**
 * Apply post-separation CMYK trapping to 4 plates.
 *
 * Ink order: K (darkest) → M → C → Y (lightest).
 * Lighter inks spread into darker ink boundaries.
 * K plate is never modified (K-preserving).
 *
 * @param config - {@link TrapConfig} with plate paths and options.
 * @returns Map of plate name → trapped TIFF path. K plate returns
 *   the original path unchanged. Other plates return new file paths
 *   in the work directory. Caller must clean up work directory.
 * @throws ImageMagick execution failure.
 *
 * @example
 * ```ts
 * const result = await trapPlates({
 *   cmykPlates: {
 *     Cyan: '/tmp/Cyan.tif',
 *     Magenta: '/tmp/Magenta.tif',
 *     Yellow: '/tmp/Yellow.tif',
 *     Black: '/tmp/Black.tif',
 *   },
 *   trapRadius: 3,
 * });
 * // result.Cyan → '/tmp/trap_Cyan.tif' (trapped)
 * // result.Black → '/tmp/Black.tif' (unchanged)
 * ```
 */
export const trapPlates = async (
  config: TrapConfig,
): Promise<{
  Cyan: string;
  Magenta: string;
  Yellow: string;
  Black: string;
}> => {
  const trapRadius = config.trapRadius ?? 3;
  const baseDir = config.workDir ?? (await getTempDir());
  const workDir = path.join(baseDir, `trap_${Date.now()}_${Math.random().toString(36).substring(7)}`);
  const parallel = config.parallel ?? false;

  await fs.mkdir(workDir, { recursive: true });

  const { Cyan, Magenta, Yellow, Black } = config.cmykPlates;

  const result = { Cyan, Magenta, Yellow, Black };

  try {
    const processPair = async (pair: TrapPair): Promise<void> => {
      const lighterPath = config.cmykPlates[pair.lighter as keyof typeof config.cmykPlates];

      const darkerPaths = pair.darker.map((name) => config.cmykPlates[name as keyof typeof config.cmykPlates]);
      const darkerMaskPath = path.join(workDir, `darker_${pair.lighter}.tif`);
      const trappedPath = path.join(workDir, `trap_${pair.lighter}.tif`);

      await buildDarkerMask(darkerPaths, darkerMaskPath);
      await trapLighterPlate(lighterPath, darkerMaskPath, trappedPath, trapRadius, workDir);

      if (await isFileValid(trappedPath)) {
        result[pair.lighter as keyof typeof result] = trappedPath;
        logger.log('Trap applied', { plate: pair.lighter, trapRadius, trappedPath });
      } else {
        logger.warn('Trap output invalid, using original', { plate: pair.lighter });
      }

      await quietUnlink(darkerMaskPath);
    };

    if (parallel) {
      await Promise.all(TRAP_PAIRS.map((p) => processPair(p)));
    } else {
      for (const pair of TRAP_PAIRS) {
        await processPair(pair);
      }
    }

    return result;
  } catch (error) {
    logger.error('trapPlates failed', { error });
    throw error;
  }
};

/**
 * Clean up trapped plate files.
 *
 * Removes intermediate trapped TIFFs from the work directory.
 * Does NOT delete the original K plate (which was never copied).
 *
 * @param plates  - Result from {@link trapPlates}.
 * @param originals - Original plate paths (to identify which files are trapped copies).
 */
export const cleanupTrappedPlates = async (
  plates: { Cyan: string; Magenta: string; Yellow: string; Black: string },
  originals: { Cyan: string; Magenta: string; Yellow: string; Black: string },
): Promise<void> => {
  for (const name of ['Cyan', 'Magenta', 'Yellow'] as const) {
    if (plates[name] !== originals[name]) {
      await quietUnlink(plates[name]);
    }
  }
};