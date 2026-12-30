/**
 * Temporary ICC profile file helper shared by imaging and PDF renderer
 * pipelines that invoke LittleCMS/ImageMagick with a profile path.
 *
 * @module color/icc-temp-file
 */

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { getTempDir, quietUnlinkAsync } from '@publix/core';

/**
 * Writes ICC profile bytes to a uniquely named temporary `.icc` file, invokes
 * `run` with its absolute path, and always removes the file afterwards (even
 * when `run` rejects).
 *
 * @param iccProfile - Raw ICC profile bytes.
 * @param run - Callback receiving the temporary ICC file path.
 * @returns The callback's resolved value.
 * @throws Propagates errors thrown by `run` (the temp file is still removed).
 *
 * @example
 * ```ts
 * const cmyks = await runWithTempIccFile(iccBytes, async (iccPath) =>
 *   transformLabToCmykWithIcc(labs, iccPath),
 * );
 * ```
 */
export const runWithTempIccFile = async <T>(
  iccProfile: Uint8Array,
  run: (iccPath: string) => Promise<T>,
): Promise<T> => {
  const dir = await getTempDir();
  const filePath = path.join(dir, `publix-icc-${randomUUID()}.icc`);
  try {
    await fs.writeFile(filePath, iccProfile, { flag: 'wx', mode: 0o600 });
    return await run(filePath);
  } finally {
    await quietUnlinkAsync(filePath);
  }
};
