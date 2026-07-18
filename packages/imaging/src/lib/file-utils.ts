/**
 * Filesystem utilities for the @paper-gen/imaging package.
 *
 * Internal helpers — not exported from the public surface.
 * All operations are asynchronous to avoid blocking the Node.js event loop.
 *
 * @module lib/file-utils
 */

import { promises as fs } from 'node:fs';

/**
 * Checks whether a file exists and has non-zero size.
 *
 * ImageMagick and other CLI tools can produce 0-byte files on failure,
 * so a size check is essential before treating a file as valid output.
 *
 * @param filePath - Absolute path to the file to check.
 * @returns `true` if the file exists and has size > 0; `false` otherwise.
 */
export const isFileValid = async (filePath: string): Promise<boolean> => {
  try {
    const stats = await fs.stat(filePath);
    return stats.size > 0;
  } catch {
    return false;
  }
};

/**
 * Deletes a file without throwing if it does not exist.
 *
 * Intended for temporary-file cleanup in `finally` blocks where
 * failure to delete should not mask the original error.
 *
 * @param filePath - Absolute path to the file to delete.
 */
export const quietUnlink = async (filePath: string): Promise<void> => {
  try {
    await fs.unlink(filePath);
  } catch {
    /* File may not exist — ignore */
  }
};