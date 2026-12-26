/**
 * Shared filesystem helpers for Node.js packages.
 *
 * `hasErrnoCode` is pure and browser-safe. `isFileValid` and `quietUnlinkAsync`
 * dynamically import `node:fs/promises` (matching `temp-dir.ts`) so Vite browser
 * bundles never pull Node built-ins into client chunks.
 *
 * @module lib/file-utils
 */

import { createLogger } from './logger.js';

const logger = createLogger('FileUtils');

/**
 * Type guard checking whether an unknown error exposes an `errno`-style string `code`.
 *
 * @param error - Unknown caught error value.
 * @returns `true` when `error` is an object with a string `code` property.
 * @throws This function does not throw.
 */
export const hasErrnoCode = (error: unknown): error is { code: string } =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string';

/**
 * Checks whether a file exists and has non-zero size.
 *
 * CLI tools (e.g. ImageMagick, Ghostscript) can leave 0-byte files on failure,
 * so checking `size > 0` before treating output as valid is essential.
 *
 * @param filePath - Absolute path to the file to check.
 * @returns `true` if the file exists and has `size > 0`; `false` otherwise.
 * @throws This function does not throw (except in non-Node runtimes).
 */
export const isFileValid = async (filePath: string): Promise<boolean> => {
  const { stat } = await import('node:fs/promises');
  try {
    const stats = await stat(filePath);
    return stats.size > 0;
  } catch (err) {
    if (hasErrnoCode(err) && err.code === 'ENOENT') return false;
    logger.warn('Failed to stat file', {
      filePath,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
};

/**
 * Deletes a file without throwing if it does not exist (`ENOENT`), logging a
 * warning on other filesystem errors.
 *
 * Intended for temporary-file cleanup in `finally` blocks where cleanup errors
 * must not mask the original error.
 *
 * @param filePath - Absolute path to the file to delete.
 * @returns Resolves once removal finishes or fails safely.
 * @throws This function does not throw (except in non-Node runtimes).
 */
export const quietUnlinkAsync = async (filePath: string): Promise<void> => {
  const { unlink } = await import('node:fs/promises');
  try {
    await unlink(filePath);
  } catch (err) {
    if (hasErrnoCode(err) && err.code === 'ENOENT') return;
    logger.warn('Failed to remove temporary file', {
      filePath,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
