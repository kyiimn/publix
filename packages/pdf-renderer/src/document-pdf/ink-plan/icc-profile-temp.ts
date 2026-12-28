/**
 * Temporary ICC profile file helper for ink-plan resolution.
 *
 * `resolveInkPlan` converts Lab-based spot alternates to CMYK through a real
 * ICC transform, which requires the OutputIntent profile bytes on disk. This
 * helper writes those bytes to a uniquely-named temporary `.icc` file, runs the
 * caller's work, and always removes the file (even on failure).
 *
 * @module document-pdf/ink-plan/icc-profile-temp
 */

import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getTempDir, quietUnlinkAsync } from '@publix/core';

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
export const runWithIccProfilePath = async <T>(
  iccProfile: Uint8Array,
  run: (path: string) => Promise<T>,
): Promise<T> => {
  const dir = await getTempDir();
  const filePath = path.join(dir, `publix-icc-${randomUUID()}.icc`);
  await writeFile(filePath, iccProfile);
  try {
    return await run(filePath);
  } finally {
    await quietUnlinkAsync(filePath);
  }
};
