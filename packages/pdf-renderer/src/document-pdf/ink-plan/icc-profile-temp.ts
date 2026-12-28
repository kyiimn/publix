/**
 * Temporary ICC profile file helper for ink-plan resolution.
 *
 * Delegates to the imaging-package {@link runWithTempIccFile} single source so
 * temp-file creation and cleanup are not duplicated across packages.
 *
 * @module document-pdf/ink-plan/icc-profile-temp
 */

import { runWithTempIccFile } from '@publix/imaging';

/**
 * Writes ICC profile bytes to a temporary `.icc` file and runs `run` with its
 * absolute path, guaranteeing the file is removed afterwards.
 *
 * @param iccProfile - Raw ICC profile bytes.
 * @param run - Callback receiving the temporary ICC file path.
 * @returns The callback's resolved value.
 * @throws Propagates errors thrown by `run` (the temp file is still removed).
 *
 * @example
 * ```ts
 * const cmyk = await runWithIccProfilePath(iccBytes, async (iccPath) =>
 *   transformLabToCmykWithIcc(labs, iccPath),
 * );
 * ```
 */
export const runWithIccProfilePath = <T>(
  iccProfile: Uint8Array,
  run: (iccPath: string) => Promise<T>,
): Promise<T> => runWithTempIccFile(iccProfile, run);
