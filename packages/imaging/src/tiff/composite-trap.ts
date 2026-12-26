/**
 * Composite CMYK trapping engine using ImageMagick morphology.
 *
 * Operates on a CMYK composite TIFF (from tiffscaled32) before channel
 * separation. Implements three features that Ghostscript CapTrap lacks:
 *
 * 1. **Step limit** — Skip trapping where the neutral density (ND)
 *    difference between adjacent pixels is below a threshold percentage.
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
 *   e. step_mask  = edge_strength > STEP_LIMIT_THRESHOLD_PERCENT%
 *   f. centerline_mask = edge_strength < CENTERLINE_THRESHOLD_PERCENT%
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

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { createLogger, getTempDir, isFileValid, quietUnlinkAsync } from '@publix/core';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from '../image/image-to-pdf.js';

const execFileAsync = promisify(execFile);

const logger = createLogger('composite-trap');

const IM_BASE_LIMIT_ARGS = [
  '-limit', 'memory', '4GiB',
  '-limit', 'map', '8GiB',
] as const;

const BYTE_MAX_CHANNEL = 255;
const PERCENT_SCALE = 100;

const PLATE_NAME_MAP: Readonly<Record<string, 'C' | 'M' | 'Y' | 'K'>> = {
  Cyan: 'C',
  Magenta: 'M',
  Yellow: 'Y',
  Black: 'K',
};

/** Trap width in pixels (full). 7px ≈ 0.15mm at 1200 DPI. */
const TRAP_WIDTH = 7;

/** Step limit: ND difference percentage (0–100%, passed to ImageMagick `-threshold`) below this is not trapped. */
const STEP_LIMIT_THRESHOLD_PERCENT = 10;

/** Centerline: ND difference percentage (0–100%, passed to ImageMagick `-threshold`) below this triggers bilateral trap. */
const CENTERLINE_THRESHOLD_PERCENT = 30;

/** K near-black threshold (0–255 scale). K ≥ this (~90%) → keepaway CMY. */
const NEAR_BLACK_THRESHOLD = 230;

/** Neutral density weights (normalized to 0–255 scale). */
const ND_WEIGHT_C = 0.61;
const ND_WEIGHT_M = 0.76;
const ND_WEIGHT_Y = 0.16;
const ND_WEIGHT_K = 1.70;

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
 * Runs ImageMagick with shared memory/map limits and subprocess timeout/buffer caps.
 *
 * @param args - ImageMagick arguments after the shared limit flags.
 * @returns Resolves once `magick` exits with code 0.
 * @throws {Error} When `magick` fails or exceeds timeout/buffer limits.
 */
const runMagick = async (args: readonly string[]): Promise<void> => {
  const tmpDir = normalizeMagickPath(await getTempDir(), { forbidPercent: true });
  await execFileAsync(
    'magick',
    [...IM_BASE_LIMIT_ARGS, '-define', `registry:temporary-path=${tmpDir}`, ...args],
    IMAGING_EXEC_OPTIONS,
  );
};

/**
 * Separate a single channel from CMYK composite TIFF.
 *
 * @param compositePath - CMYK composite TIFF path.
 * @param channel       - Channel letter: C, M, Y, or K.
 * @param outputPath    - Output 8-bit grayscale TIFF path.
 * @returns Resolves when the channel plate has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const separateChannel = async (
  compositePath: string,
  channel: string,
  outputPath: string,
): Promise<void> => {
  const safeComposite = normalizeMagickPath(compositePath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safeComposite, '-channel', channel, '-separate', '+channel', safeOutput]);
};

/**
 * Build a 1-bit mask where the specified channel has ink above threshold percentage.
 *
 * @param platePath        - 8-bit grayscale plate TIFF.
 * @param outputPath       - Output 1-bit mask TIFF.
 * @param thresholdPercent - Ink threshold percentage (0–100%, passed to ImageMagick `-threshold`). Default 1 (1%).
 * @returns Resolves when the mask TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const buildInkMask = async (
  platePath: string,
  outputPath: string,
  thresholdPercent = 1,
): Promise<void> => {
  const safePlate = normalizeMagickPath(platePath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safePlate, '-threshold', `${thresholdPercent}%`, safeOutput]);
};

/**
 * Dilate a 1-bit mask by the given radius.
 *
 * @param maskPath   - Input 1-bit TIFF.
 * @param outputPath - Output dilated 1-bit TIFF.
 * @param radius     - Diamond:N radius.
 * @returns Resolves when the dilated TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const dilateMask = async (
  maskPath: string,
  outputPath: string,
  radius: number,
): Promise<void> => {
  const safeMask = normalizeMagickPath(maskPath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safeMask, '-morphology', 'Dilate', `Diamond:${radius}`, safeOutput]);
};

/**
 * Erode a 1-bit mask by the given radius.
 *
 * @param maskPath   - Input 1-bit TIFF.
 * @param outputPath - Output eroded 1-bit TIFF.
 * @param radius     - Diamond:N radius.
 * @returns Resolves when the eroded TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const erodeMask = async (
  maskPath: string,
  outputPath: string,
  radius: number,
): Promise<void> => {
  const safeMask = normalizeMagickPath(maskPath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safeMask, '-morphology', 'Erode', `Diamond:${radius}`, safeOutput]);
};

/**
 * AND two 1-bit masks (Multiply composite).
 *
 * @param mask1Path  - First 1-bit TIFF.
 * @param mask2Path  - Second 1-bit TIFF.
 * @param outputPath - Output 1-bit TIFF.
 * @returns Resolves when the combined mask TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const andMasks = async (
  mask1Path: string,
  mask2Path: string,
  outputPath: string,
): Promise<void> => {
  const safeMask1 = normalizeMagickPath(mask1Path);
  const safeMask2 = normalizeMagickPath(mask2Path);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safeMask1, safeMask2, '-compose', 'Multiply', '-composite', safeOutput]);
};

/**
 * NOT a 1-bit mask (negate).
 *
 * @param maskPath   - Input 1-bit TIFF.
 * @param outputPath - Output negated 1-bit TIFF.
 * @returns Resolves when the negated mask TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const notMask = async (
  maskPath: string,
  outputPath: string,
): Promise<void> => {
  const safeMask = normalizeMagickPath(maskPath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safeMask, '-negate', safeOutput]);
};

/**
 * Compute the neutral density (ND) map from 4 CMYK plates.
 *
 * ND = (C/255 × 0.61 + M/255 × 0.76 + Y/255 × 0.16 + K/255 × 1.70) × 255
 *
 * Uses sequential ImageMagick `-evaluate Multiply` on each plate then
 * `-evaluate-sequence Add` to combine. Output is 8-bit grayscale.
 *
 * @param plates     - Object with C, M, Y, K plate paths.
 * @param outputPath - Output ND map TIFF.
 * @returns Resolves when the ND map TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const computeNdMap = async (
  plates: { C: string; M: string; Y: string; K: string },
  outputPath: string,
  runId: string,
): Promise<void> => {
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  const tmpDir = path.dirname(safeOutput);
  const weightedC = path.join(tmpDir, `${runId}_nd_w_C.tif`);
  const weightedM = path.join(tmpDir, `${runId}_nd_w_M.tif`);
  const weightedY = path.join(tmpDir, `${runId}_nd_w_Y.tif`);
  const weightedK = path.join(tmpDir, `${runId}_nd_w_K.tif`);

  try {
    await runMagick([normalizeMagickPath(plates.C), '-evaluate', 'Multiply', String(ND_WEIGHT_C), weightedC]);
    await runMagick([normalizeMagickPath(plates.M), '-evaluate', 'Multiply', String(ND_WEIGHT_M), weightedM]);
    await runMagick([normalizeMagickPath(plates.Y), '-evaluate', 'Multiply', String(ND_WEIGHT_Y), weightedY]);
    await runMagick([normalizeMagickPath(plates.K), '-evaluate', 'Multiply', String(ND_WEIGHT_K), weightedK]);

    await runMagick([weightedC, weightedM, weightedY, weightedK, '-evaluate-sequence', 'Add', '-clamp', safeOutput]);
  } finally {
    await quietUnlinkAsync(weightedC);
    await quietUnlinkAsync(weightedM);
    await quietUnlinkAsync(weightedY);
    await quietUnlinkAsync(weightedK);
  }
};

/**
 * Apply trap zone to an 8-bit plate: result = plate OR trap_zone.
 *
 * @param platePath    - 8-bit grayscale plate.
 * @param trapZonePath - 1-bit trap zone mask.
 * @param outputPath   - Output 8-bit trapped plate.
 * @returns Resolves when the trapped plate TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const applyTrapZone = async (
  platePath: string,
  trapZonePath: string,
  outputPath: string,
): Promise<void> => {
  const safePlate = normalizeMagickPath(platePath);
  const safeTrapZone = normalizeMagickPath(trapZonePath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safePlate, safeTrapZone, '-compose', 'Lighten', '-composite', safeOutput]);
};

/**
 * Apply choke to an 8-bit plate: where mask is set, replace plate with eroded version.
 *
 * Uses ImageMagick 3-image composite: original + eroded + mask → masked composite.
 * Mask is 1-bit (white=keep eroded, black=keep original).
 *
 * @param platePath  - 8-bit grayscale plate.
 * @param erodedPath - 8-bit eroded plate.
 * @param maskPath   - 1-bit mask where choke applies (white=choke zone).
 * @param outputPath - Output 8-bit choked plate.
 * @returns Resolves when the choked plate TIFF has been written.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const applyChoke = async (
  platePath: string,
  erodedPath: string,
  maskPath: string,
  outputPath: string,
): Promise<void> => {
  const safePlate = normalizeMagickPath(platePath);
  const safeEroded = normalizeMagickPath(erodedPath);
  const safeMask = normalizeMagickPath(maskPath);
  const safeOutput = normalizeMagickPath(outputPath, { forbidPercent: true });
  await runMagick([safeEroded, safePlate, safeMask, '-composite', safeOutput]);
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
 * @returns Path to trapped lighter plate, or `null` if no valid trap output was produced.
 * @throws {Error} When path validation or ImageMagick execution fails.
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
    const stepMask = p('step');
    await dilateMask(ndMapPath, ndDil, trapWidth);
    await erodeMask(ndMapPath, ndEro, trapWidth);
    await runMagick([ndDil, ndEro, '-compose', 'Subtract', '-composite', '-threshold', `${STEP_LIMIT_THRESHOLD_PERCENT}%`, stepMask]);

    // --- Centerline mask: edge_strength < CENTERLINE_THRESHOLD_PERCENT% ---
    const centerlineMask = p('centerline');
    await runMagick([ndDil, ndEro, '-compose', 'Subtract', '-composite', '-threshold', `${CENTERLINE_THRESHOLD_PERCENT}%`, '-negate', centerlineMask]);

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
    const normalZoneDarker = p('normal_zone_darker');
    const normalZoneFinal = p('normal_zone_final');
    await andMasks(lighterDilFull, notLighter, normalZone);
    await andMasks(normalZone, darkerMask, normalZoneDarker);
    await andMasks(normalZoneDarker, normalTrapMask, normalZoneFinal);

    // --- Centerline trap zone: dilate(lighter, half) AND NOT lighter AND darker AND centerline ---
    const lighterDilHalf = p('dil_half');
    await dilateMask(lighterMask, lighterDilHalf, halfWidth);
    const centerlineZone = p('cl_zone');
    const centerlineZoneDarker = p('cl_zone_darker');
    const centerlineZoneFinal = p('cl_zone_final');
    await andMasks(lighterDilHalf, notLighter, centerlineZone);
    await andMasks(centerlineZone, darkerMask, centerlineZoneDarker);
    await andMasks(centerlineZoneDarker, centerlineMask, centerlineZoneFinal);

    // --- Combined trap zone = normal_zone OR centerline_zone ---
    const combinedZone = p('combined');
    await runMagick([normalZoneFinal, centerlineZoneFinal, '-compose', 'Lighten', '-composite', combinedZone]);

    // --- Apply to lighter plate ---
    const trappedLighter = p('trapped');
    await applyTrapZone(lighterPlate, combinedZone, trappedLighter);

    if (await isFileValid(trappedLighter)) {
      return trappedLighter;
    }
    await quietUnlinkAsync(trappedLighter);
    return null;
  } finally {
    // Cleanup all intermediates except 'trapped' (returned to caller)
    for (const suffix of [
      'nd_dil', 'nd_ero', 'step', 'centerline', 'not_cl',
      'normal_trap', 'darker', 'lighter', 'not_lighter',
      'dil_full', 'normal_zone', 'normal_zone_darker', 'normal_zone_final',
      'dil_half', 'cl_zone', 'cl_zone_darker', 'cl_zone_final', 'combined',
    ]) {
      await quietUnlinkAsync(p(suffix));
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
 * @returns Resolves once CMY keepaway has been applied.
 * @throws {Error} When path validation or ImageMagick execution fails.
 */
const applyKKeepaway = async (
  plates: { C: string; M: string; Y: string; K: string },
  workDir: string,
  trapWidth: number,
  runId: string,
  createdPaths: string[],
): Promise<void> => {
  const kMask = path.join(workDir, `${runId}_keepaway_k_mask.tif`);
  const kNearBlack = path.join(workDir, `${runId}_keepaway_k_nearblack.tif`);
  const kBoundary = path.join(workDir, `${runId}_keepaway_k_boundary.tif`);
  const kDilated = path.join(workDir, `${runId}_keepaway_k_dil.tif`);

  try {
    // K near-black mask: K ≥ 90%
    const nearBlackPercent = Math.round((NEAR_BLACK_THRESHOLD / BYTE_MAX_CHANNEL) * PERCENT_SCALE);
    await runMagick([normalizeMagickPath(plates.K), '-threshold', `${nearBlackPercent}%`, kNearBlack]);

    // K boundary = dilate(K_nearblack) AND NOT K_nearblack (edge of near-black zone)
    await dilateMask(kNearBlack, kDilated, trapWidth);
    await notMask(kNearBlack, kMask);
    await andMasks(kDilated, kMask, kBoundary);

    // Erode CMY at K boundary
    for (const ch of ['C', 'M', 'Y'] as const) {
      const eroded = path.join(workDir, `${runId}_keepaway_${ch}_eroded.tif`);
      const choked = path.join(workDir, `${runId}_keepaway_${ch}_choked.tif`);
      try {
        await erodeMask(plates[ch], eroded, trapWidth);
        await applyChoke(plates[ch], eroded, kBoundary, choked);
        if (await isFileValid(choked)) {
          plates[ch] = choked;
          createdPaths.push(choked);
        } else {
          await quietUnlinkAsync(choked);
        }
      } finally {
        await quietUnlinkAsync(eroded);
      }
    }
  } finally {
    await quietUnlinkAsync(kMask);
    await quietUnlinkAsync(kNearBlack);
    await quietUnlinkAsync(kBoundary);
    await quietUnlinkAsync(kDilated);
  }
};

/**
 * Apply composite CMYK trapping to a CMYK composite TIFF.
 *
 * Separates channels, computes ND map, applies per-pair trapping with
 * step limit and centerline, then applies K keepaway. Returns paths to
 * 4 trapped 8-bit grayscale plate TIFFs.
 *
 * Superseded intermediate plates (initial separated channels and earlier
 * keepaway/pair outputs replaced by subsequent steps) remain in `workDir`
 * and are owned by the caller's `workDir` lifecycle; on failure, all paths
 * registered in `createdPaths` are unlinked before rethrowing.
 *
 * @param config - {@link CompositeTrapConfig}.
 * @returns Object with C, M, Y, K trapped plate paths.
 * @throws {Error} When `trapWidth` is not a positive safe integer, path validation fails, or ImageMagick execution fails.
 *
 * @example
 * ```ts
 * const result = await trapCompositeCmyk({
 *   compositePath: '/tmp/composite.tif',
 *   workDir: '/tmp/trap_work',
 *   trapWidth: 7,
 * });
 * // result.C → '/tmp/trap_work/Cyan_Black_trapped.tif' (trapped)
 * // result.K → '/tmp/trap_work/plate_Black.tif' (K keepaway applied to CMY only)
 * ```
 */
export const trapCompositeCmyk = async (
  config: CompositeTrapConfig,
): Promise<{ C: string; M: string; Y: string; K: string }> => {
  const trapWidth = config.trapWidth ?? TRAP_WIDTH;
  if (!Number.isSafeInteger(trapWidth) || trapWidth <= 0) {
    throw new Error(`Invalid trapWidth: expected a positive safe integer, got ${trapWidth}`);
  }
  const workDir = normalizeMagickPath(config.workDir, { forbidPercent: true });
  const compositePath = normalizeMagickPath(config.compositePath);
  const runId = randomUUID();
  const createdPaths: string[] = [];

  logger.log('Composite trapping started', { compositePath, trapWidth, runId });

  // --- Separate channels ---
  const plates: { C: string; M: string; Y: string; K: string } = {
    C: path.join(workDir, `${runId}_plate_Cyan.tif`),
    M: path.join(workDir, `${runId}_plate_Magenta.tif`),
    Y: path.join(workDir, `${runId}_plate_Yellow.tif`),
    K: path.join(workDir, `${runId}_plate_Black.tif`),
  };

  // --- Compute ND map ---
  const ndMapPath = path.join(workDir, `nd_map_${runId}.tif`);
  try {
    createdPaths.push(plates.C);
    await separateChannel(compositePath, 'C', plates.C);
    createdPaths.push(plates.M);
    await separateChannel(compositePath, 'M', plates.M);
    createdPaths.push(plates.Y);
    await separateChannel(compositePath, 'Y', plates.Y);
    createdPaths.push(plates.K);
    await separateChannel(compositePath, 'K', plates.K);

    await computeNdMap(plates, ndMapPath, runId);
    logger.debug('ND map computed', { ndMapPath });

    // --- K keepaway (before pair trapping, modifies CMY plates) ---
    await applyKKeepaway(plates, workDir, trapWidth, runId, createdPaths);
    logger.debug('K keepaway applied');

    // --- Per-pair trapping ---
    for (const pair of TRAP_PAIRS) {
      const lighterKey = PLATE_NAME_MAP[pair.lighter];
      const darkerKey = PLATE_NAME_MAP[pair.darker];
      if (lighterKey === undefined || darkerKey === undefined) {
        continue;
      }
      const baseName = `${runId}_${pair.lighter}_${pair.darker}`;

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
        createdPaths.push(trapped);
        logger.debug('Trap applied', { pair: baseName, trappedPath: trapped });
      } else {
        logger.warn('Trap output invalid, keeping original', { pair: baseName });
      }
    }
  } catch (error) {
    for (const createdPath of createdPaths) {
      await quietUnlinkAsync(createdPath);
    }
    throw error;
  } finally {
    // Cleanup ND map even if trapping fails midway.
    await quietUnlinkAsync(ndMapPath);
  }

  logger.log('Composite trapping complete', {
    C: plates.C, M: plates.M, Y: plates.Y, K: plates.K,
  });

  return plates;
};
