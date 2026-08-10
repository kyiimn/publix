/**
 * Composite CMYK trapping engine using ImageMagick morphology.
 *
 * Operates on a CMYK composite TIFF (from tiffscaled32) before channel
 * separation. Implements three features that Ghostscript CapTrap lacks:
 *
 * 1. **Step limit** — Skip trapping where the neutral density (ND)
 *    difference between adjacent pixels is below a threshold.
 *    Prevents unnecessary traps between similar colors.
 *
 * 2. **Centerline trap** — When two adjacent colors have similar ND,
 *    both spread half the trap width toward the boundary (bilateral)
 *    instead of one side spreading the full width.
 *
 * 3. **K keepaway** — In near-black regions (K ≥ 90%), CMY support
 *    colors are choked (eroded) inward from the K edge to prevent
 *    visible color fringing on rich black boundaries.
 *
 * Algorithm (per lighter-darker pair):
 *   a. Compute ND map: 0.61*C + 0.76*M + 0.16*Y + 1.70*K (normalized 0-255)
 *   b. ND_dilate = morphology Dilate (local max ND in neighborhood)
 *   c. ND_erode  = morphology Erode  (local min ND in neighborhood)
 *   d. edge_strength = ND_dilate - ND_erode
 *   e. step_mask  = edge_strength > STEP_LIMIT_THRESHOLD
 *   f. centerline_mask = edge_strength < CENTERLINE_THRESHOLD
 *   g. For normal trap (step_mask AND NOT centerline_mask):
 *        lighter spreads full width into darker boundary
 *   h. For centerline trap (centerline_mask):
 *        lighter spreads half width, darker chokes half width
 *   i. K keepaway: if K ≥ NEAR_BLACK_THRESHOLD, erode CMY at K boundary
 *
 * All intermediate masks are 1-bit TIFFs for minimal I/O.
 *
 * @module tiff/composite-trap
 */

import { exec } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { createLogger, getTempDir } from '@paper-gen/core';
import { promisify } from 'node:util';
import { isFileValid, quietUnlink } from '../lib/file-utils.js';

const execAsync = promisify(exec);

const logger = createLogger('composite-trap');

const IM_LIMIT = '-limit memory 4GiB -limit map 8GiB -define registry:temporary-path=/var/tmp';

/** Trap width in pixels (full). 7px ≈ 0.15mm at 1200 DPI. */
const TRAP_WIDTH = 7;

/** Half trap width for centerline traps. */
const TRAP_HALF_WIDTH = 4;

/** Step limit: ND difference (0-255 scale) below this is not trapped. */
const STEP_LIMIT_THRESHOLD = 10;

/** Centerline: ND difference below this triggers bilateral trap. */
const CENTERLINE_THRESHOLD = 30;

/** K near-black threshold (0-255). K ≥ this → keepaway CMY. */
const NEAR_BLACK_THRESHOLD = 230;

/** Neutral density weights (normalized to 0-255 scale). */
const ND_WEIGHT_C = 0.61;
const ND_WEIGHT_M = 0.76;
const ND_WEIGHT_Y = 0.16;
const ND_WEIGHT_K = 1.70;

/** Ink order: darkest → lightest. Index: 0=C, 1=M, 2=Y, 3=K. */
const CMYK_CHANNEL_MAP: Record<string, string> = {
  Cyan: 'C',
  Magenta: 'M',
  Yellow: 'Y',
  Black: 'K',
};

/**
 * Trap pair: lighter ink spreads into darker ink(s).
 */
type TrapPair = {
  lighter: string;
  darker: string;
};

/** All lighter→darker pairs in ink order. */
const TRAP_PAIRS: TrapPair[] = [
  { lighter: 'Cyan', darker: 'Magenta' },
  { lighter: 'Cyan', darker: 'Black' },
  { lighter: 'Magenta', darker: 'Black' },
  { lighter: 'Yellow', darker: 'Cyan' },
  { lighter: 'Yellow', darker: 'Magenta' },
  { lighter: 'Yellow', darker: 'Black' },
];

/**
 * Composite trap configuration.
 *
 * @property compositePath - Path to CMYK composite TIFF (from tiffscaled32).
 * @property workDir       - Directory for intermediate files.
 * @property trapWidth     - Full trap width in pixels. Default 7.
 */
export type CompositeTrapConfig = {
  compositePath: string;
  workDir: string;
  trapWidth?: number;
};

/**
 * Separate a single channel from CMYK composite TIFF.
 *
 * @param compositePath - CMYK composite TIFF path.
 * @param channel       - Channel letter: C, M, Y, or K.
 * @param outputPath    - Output 8-bit grayscale TIFF path.
 * @throws ImageMagick failure.
 */
const separateChannel = async (
  compositePath: string,
  channel: string,
  outputPath: string,
): Promise<void> => {
  await execAsync(`magick ${IM_LIMIT} "${compositePath}" -channel ${channel} -separate +channel "${outputPath}"`);
};

/**
 * Build a 1-bit mask where the specified channel has ink above threshold.
 *
 * @param platePath  - 8-bit grayscale plate TIFF.
 * @param outputPath - Output 1-bit mask TIFF.
 * @param threshold  - Ink threshold (0-255). Default 1 (any ink).
 * @throws ImageMagick failure.
 */
const buildInkMask = async (
  platePath: string,
  outputPath: string,
  threshold = 1,
): Promise<void> => {
  await execAsync(`magick ${IM_LIMIT} "${platePath}" -threshold ${threshold}% "${outputPath}"`);
};

/**
 * Dilate a 1-bit mask by the given radius.
 *
 * @param maskPath   - Input 1-bit TIFF.
 * @param outputPath - Output dilated 1-bit TIFF.
 * @param radius     - Diamond:N radius.
 * @throws ImageMagick failure.
 */
const dilateMask = async (
  maskPath: string,
  outputPath: string,
  radius: number,
): Promise<void> => {
  await execAsync(`magick ${IM_LIMIT} "${maskPath}" -morphology Dilate Diamond:${radius} "${outputPath}"`);
};

/**
 * Erode a 1-bit mask by the given radius.
 *
 * @param maskPath   - Input 1-bit TIFF.
 * @param outputPath - Output eroded 1-bit TIFF.
 * @param radius     - Diamond:N radius.
 * @throws ImageMagick failure.
 */
const erodeMask = async (
  maskPath: string,
  outputPath: string,
  radius: number,
): Promise<void> => {
  await execAsync(`magick ${IM_LIMIT} "${maskPath}" -morphology Erode Diamond:${radius} "${outputPath}"`);
};

/**
 * AND two 1-bit masks (Multiply composite).
 *
 * @param mask1Path  - First 1-bit TIFF.
 * @param mask2Path  - Second 1-bit TIFF.
 * @param outputPath - Output 1-bit TIFF.
 * @throws ImageMagick failure.
 */
const andMasks = async (
  mask1Path: string,
  mask2Path: string,
  outputPath: string,
): Promise<void> => {
  await execAsync(`magick ${IM_LIMIT} "${mask1Path}" "${mask2Path}" -compose Multiply -composite "${outputPath}"`);
};

/**
 * NOT a 1-bit mask (negate).
 *
 * @param maskPath   - Input 1-bit TIFF.
 * @param outputPath - Output negated 1-bit TIFF.
 * @throws ImageMagick failure.
 */
const notMask = async (
  maskPath: string,
  outputPath: string,
): Promise<void> => {
  await execAsync(`magick ${IM_LIMIT} "${maskPath}" -negate "${outputPath}"`);
};

/**
 * Compute the neutral density (ND) map from 4 CMYK plates.
 *
 * ND = (C/255 × 0.61 + M/255 × 0.76 + Y/255 × 0.16 + K/255 × 1.70) × 255
 *
 * Uses sequential ImageMagick -evaluate-multiply on each plate then
 * -evaluate-sequence Add to combine. Output is 8-bit grayscale.
 *
 * @param plates   - Object with C, M, Y, K plate paths.
 * @param outputPath - Output ND map TIFF.
 * @throws ImageMagick failure.
 */
const computeNdMap = async (
  plates: { C: string; M: string; Y: string; K: string },
  outputPath: string,
): Promise<void> => {
  const tmpDir = path.dirname(outputPath);
  const weightedC = path.join(tmpDir, 'nd_w_C.tif');
  const weightedM = path.join(tmpDir, 'nd_w_M.tif');
  const weightedY = path.join(tmpDir, 'nd_w_Y.tif');
  const weightedK = path.join(tmpDir, 'nd_w_K.tif');

  try {
    await execAsync(`magick ${IM_LIMIT} "${plates.C}" -evaluate Multiply ${ND_WEIGHT_C} "${weightedC}"`);
    await execAsync(`magick ${IM_LIMIT} "${plates.M}" -evaluate Multiply ${ND_WEIGHT_M} "${weightedM}"`);
    await execAsync(`magick ${IM_LIMIT} "${plates.Y}" -evaluate Multiply ${ND_WEIGHT_Y} "${weightedY}"`);
    await execAsync(`magick ${IM_LIMIT} "${plates.K}" -evaluate Multiply ${ND_WEIGHT_K} "${weightedK}"`);

    await execAsync(
      `magick ${IM_LIMIT} "${weightedC}" "${weightedM}" "${weightedY}" "${weightedK}" -evaluate-sequence Add -clamp "${outputPath}"`,
    );
  } finally {
    await quietUnlink(weightedC);
    await quietUnlink(weightedM);
    await quietUnlink(weightedY);
    await quietUnlink(weightedK);
  }
};

/**
 * Apply trap zone to an 8-bit plate: result = plate OR trap_zone.
 *
 * @param platePath    - 8-bit grayscale plate.
 * @param trapZonePath - 1-bit trap zone mask.
 * @param outputPath   - Output 8-bit trapped plate.
 * @throws ImageMagick failure.
 */
const applyTrapZone = async (
  platePath: string,
  trapZonePath: string,
  outputPath: string,
): Promise<void> => {
  await execAsync(`magick ${IM_LIMIT} "${platePath}" "${trapZonePath}" -compose Lighten -composite "${outputPath}"`);
};

/**
 * Apply choke to an 8-bit plate: where mask is set, replace plate with eroded version.
 *
 * Uses ImageMagick 3-image composite: original + eroded + mask → masked composite.
 * Mask is 1-bit (white=keep eroded, black=keep original).
 *
 * @param platePath    - 8-bit grayscale plate.
 * @param erodedPath   - 8-bit eroded plate.
 * @param maskPath     - 1-bit mask where choke applies (white=choke zone).
 * @param outputPath   - Output 8-bit choked plate.
 * @throws ImageMagick failure.
 */
const applyChoke = async (
  platePath: string,
  erodedPath: string,
  maskPath: string,
  outputPath: string,
): Promise<void> => {
  await execAsync(
    `magick ${IM_LIMIT} "${erodedPath}" "${platePath}" "${maskPath}" -composite "${outputPath}"`,
  );
};

/**
 * Trap a single lighter-darker pair with step limit and centerline support.
 *
 * @param lighterPlate - 8-bit lighter plate path.
 * @param darkerPlate  - 8-bit darker plate path.
 * @param ndMapPath    - ND map TIFF path.
 * @param workDir      - Temp directory for intermediates.
 * @param trapWidth    - Full trap width in pixels.
 * @param baseName     - Base name for intermediate files.
 * @returns Path to trapped lighter plate, or null if no trap applied.
 * @throws ImageMagick failure.
 */
const trapPair = async (
  lighterPlate: string,
  darkerPlate: string,
  ndMapPath: string,
  workDir: string,
  trapWidth: number,
  baseName: string,
): Promise<string | null> => {
  const halfWidth = Math.max(1, Math.round(trapWidth / 2));
  const p = (suffix: string): string => path.join(workDir, `${baseName}_${suffix}.tif`);

  try {
    // --- Step limit: edge_strength = ND_dilate - ND_erode ---
    const ndDil = p('nd_dil');
    const ndEro = p('nd_ero');
    const edgeStrength = p('edge');
    const stepMask = p('step');
    await dilateMask(ndMapPath, ndDil, trapWidth);
    await erodeMask(ndMapPath, ndEro, trapWidth);
    await execAsync(`magick ${IM_LIMIT} "${ndDil}" "${ndEro}" -compose Subtract -composite -threshold ${STEP_LIMIT_THRESHOLD}% "${stepMask}"`);

    // --- Centerline mask: edge_strength < CENTERLINE_THRESHOLD ---
    const centerlineMask = p('centerline');
    await execAsync(`magick ${IM_LIMIT} "${ndDil}" "${ndEro}" -compose Subtract -composite -threshold ${CENTERLINE_THRESHOLD}% -negate "${centerlineMask}"`);

    // --- Normal trap (step_mask AND NOT centerline) ---
    const notCenterline = p('not_cl');
    await notMask(centerlineMask, notCenterline);
    const normalTrapMask = p('normal_trap');
    await andMasks(stepMask, notCenterline, normalTrapMask);

    // --- Darker ink mask ---
    const darkerMask = p('darker');
    await buildInkMask(darkerPlate, darkerMask);

    // --- Lighter ink mask ---
    const lighterMask = p('lighter');
    await buildInkMask(lighterPlate, lighterMask);
    const notLighter = p('not_lighter');
    await notMask(lighterMask, notLighter);

    // --- Normal trap zone: dilate(lighter, full) AND NOT lighter AND darker AND normal_trap_mask ---
    const lighterDilFull = p('dil_full');
    await dilateMask(lighterMask, lighterDilFull, trapWidth);
    const normalZone = p('normal_zone');
    await andMasks(lighterDilFull, notLighter, normalZone);
    await andMasks(normalZone, darkerMask, normalZone);
    await andMasks(normalZone, normalTrapMask, normalZone);

    // --- Centerline trap zone: dilate(lighter, half) AND NOT lighter AND darker AND centerline ---
    const lighterDilHalf = p('dil_half');
    await dilateMask(lighterMask, lighterDilHalf, halfWidth);
    const centerlineZone = p('cl_zone');
    await andMasks(lighterDilHalf, notLighter, centerlineZone);
    await andMasks(centerlineZone, darkerMask, centerlineZone);
    await andMasks(centerlineZone, centerlineMask, centerlineZone);

    // --- Combined trap zone = normal_zone OR centerline_zone ---
    const combinedZone = p('combined');
    await execAsync(`magick ${IM_LIMIT} "${normalZone}" "${centerlineZone}" -compose Lighten -composite "${combinedZone}"`);

    // --- Apply to lighter plate ---
    const trappedLighter = p('trapped');
    await applyTrapZone(lighterPlate, combinedZone, trappedLighter);

    if (await isFileValid(trappedLighter)) {
      return trappedLighter;
    }
    return null;
  } finally {
    // Cleanup all intermediates except 'trapped' (returned to caller)
    for (const suffix of [
      'nd_dil', 'nd_ero', 'edge', 'step', 'centerline', 'not_cl',
      'normal_trap', 'darker', 'lighter', 'not_lighter',
      'dil_full', 'normal_zone', 'dil_half', 'cl_zone', 'combined',
    ]) {
      await quietUnlink(p(suffix));
    }
  }
};

/**
 * Apply K keepaway: erode CMY plates at near-black K boundaries.
 *
 * In regions where K ≥ NEAR_BLACK_THRESHOLD, CMY support colors are
 * choked inward by the trap width to prevent visible color fringing
 * on rich black edges.
 *
 * @param plates    - Object with C, M, Y, K plate paths (will be modified in place).
 * @param workDir   - Temp directory.
 * @param trapWidth - Choke width in pixels.
 * @throws ImageMagick failure.
 */
const applyKKeepaway = async (
  plates: { C: string; M: string; Y: string; K: string },
  workDir: string,
  trapWidth: number,
): Promise<void> => {
  const kMask = path.join(workDir, 'keepaway_k_mask.tif');
  const kNearBlack = path.join(workDir, 'keepaway_k_nearblack.tif');
  const kBoundary = path.join(workDir, 'keepaway_k_boundary.tif');

  try {
    // K near-black mask: K ≥ 90%
    await execAsync(`magick ${IM_LIMIT} "${plates.K}" -threshold ${Math.round((NEAR_BLACK_THRESHOLD / 255) * 100)}% "${kNearBlack}"`);

    // K boundary = dilate(K_nearblack) AND NOT K_nearblack (edge of near-black zone)
    const kDilated = path.join(workDir, 'keepaway_k_dil.tif');
    await dilateMask(kNearBlack, kDilated, trapWidth);
    await notMask(kNearBlack, kMask);
    await andMasks(kDilated, kMask, kBoundary);

    // Erode CMY at K boundary
    for (const ch of ['C', 'M', 'Y'] as const) {
      const eroded = path.join(workDir, `keepaway_${ch}_eroded.tif`);
      await erodeMask(plates[ch], eroded, trapWidth);
      const choked = path.join(workDir, `keepaway_${ch}_choked.tif`);
      await applyChoke(plates[ch], eroded, kBoundary, choked);
      if (await isFileValid(choked)) {
        plates[ch] = choked;
      }
      await quietUnlink(eroded);
    }
  } finally {
    await quietUnlink(kMask);
    await quietUnlink(kNearBlack);
    await quietUnlink(kBoundary);
    await quietUnlink(path.join(workDir, 'keepaway_k_dil.tif'));
  }
};

/**
 * Apply composite CMYK trapping to a CMYK composite TIFF.
 *
 * Separates channels, computes ND map, applies per-pair trapping with
 * step limit and centerline, then applies K keepaway. Returns paths to
 * 4 trapped 8-bit grayscale plate TIFFs.
 *
 * @param config - {@link CompositeTrapConfig}.
 * @returns Object with C, M, Y, K trapped plate paths.
 * @throws ImageMagick failure.
 *
 * @example
 * ```ts
 * const result = await trapCompositeCmyk({
 *   compositePath: '/tmp/composite.tif',
 *   workDir: '/tmp/trap_work',
 *   trapWidth: 7,
 * });
 * // result.C → '/tmp/trap_work/plate_Cyan.tif' (trapped)
 * // result.K → '/tmp/trap_work/plate_Black.tif' (K keepaway applied to CMY only)
 * ```
 */
export const trapCompositeCmyk = async (
  config: CompositeTrapConfig,
): Promise<{ C: string; M: string; Y: string; K: string }> => {
  const trapWidth = config.trapWidth ?? TRAP_WIDTH;
  const workDir = config.workDir;
  const compositePath = config.compositePath;

  logger.log('Composite trapping started', { compositePath, trapWidth });

  // --- Separate channels ---
  const plates: { C: string; M: string; Y: string; K: string } = {
    C: path.join(workDir, 'plate_Cyan.tif'),
    M: path.join(workDir, 'plate_Magenta.tif'),
    Y: path.join(workDir, 'plate_Yellow.tif'),
    K: path.join(workDir, 'plate_Black.tif'),
  };

  await separateChannel(compositePath, 'C', plates.C);
  await separateChannel(compositePath, 'M', plates.M);
  await separateChannel(compositePath, 'Y', plates.Y);
  await separateChannel(compositePath, 'K', plates.K);

  // --- Compute ND map ---
  const ndMapPath = path.join(workDir, 'nd_map.tif');
  await computeNdMap(plates, ndMapPath);
  logger.debug('ND map computed', { ndMapPath });

  // --- K keepaway (before pair trapping, modifies CMY plates) ---
  await applyKKeepaway(plates, workDir, trapWidth);
  logger.debug('K keepaway applied');

  // --- Per-pair trapping ---
  const plateNameMap: Record<string, keyof typeof plates> = {
    Cyan: 'C',
    Magenta: 'M',
    Yellow: 'Y',
    Black: 'K',
  };

  for (const pair of TRAP_PAIRS) {
    const lighterKey = plateNameMap[pair.lighter];
    const darkerKey = plateNameMap[pair.darker];
    if (lighterKey === undefined || darkerKey === undefined) {
      continue;
    }
    const baseName = `${pair.lighter}_${pair.darker}`;

    logger.debug('Trapping pair', { lighter: pair.lighter, darker: pair.darker });

    const trapped = await trapPair(
      plates[lighterKey],
      plates[darkerKey],
      ndMapPath,
      workDir,
      trapWidth,
      baseName,
    );

    if (trapped) {
      plates[lighterKey] = trapped;
      logger.debug('Trap applied', { pair: baseName, trappedPath: trapped });
    } else {
      logger.warn('Trap output invalid, keeping original', { pair: baseName });
    }
  }

  // Cleanup ND map
  await quietUnlink(ndMapPath);

  logger.log('Composite trapping complete', {
    C: plates.C, M: plates.M, Y: plates.Y, K: plates.K,
  });

  return plates;
};