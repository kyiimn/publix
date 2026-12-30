/**
 * Shared external-CLI path guards and execution limits for print imaging
 * subprocesses (`magick`, `gs`, `inkscape`, `potrace`).
 *
 * Kept in a dependency-free module so color transforms and other consumers
 * can reuse the same single-source helpers without loading the full
 * image-to-PDF conversion pipeline.
 *
 * @module lib/magick-cli
 */

import * as path from 'node:path';

/** Maximum runtime for external imaging subprocesses (`gs`, `magick`, `inkscape`, `potrace`). */
export const IMAGING_EXEC_TIMEOUT_MS = 60_000;

/** Maximum buffered stdout/stderr for external imaging subprocesses. */
export const IMAGING_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/** Shared `execFile` options for external imaging subprocesses. */
export const IMAGING_EXEC_OPTIONS = {
  timeout: IMAGING_EXEC_TIMEOUT_MS,
  maxBuffer: IMAGING_MAX_BUFFER_BYTES,
} as const;

/**
 * Validates that a CLI path does not contain control characters (`\0`, `\r`, `\n`),
 * rejects the stdin sentinel (`'-'`), and resolves it to an absolute path so
 * leading `-` or `@` cannot be misinterpreted as option flags or response files.
 *
 * @param filePath - Raw file path passed to an external CLI tool.
 * @param label - Tool label used in error messages (defaults to `'CLI'`).
 * @returns Validated absolute path.
 * @throws {Error} When `filePath === '-'` or contains `\0`, `\r`, or `\n`.
 */
export const assertSafeCliPath = (filePath: string, label = 'CLI'): string => {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new Error(`Unsafe ${label} path: path must be a non-empty string`);
  }
  if (filePath === '-') {
    throw new Error(`Unsafe ${label} path: stdin ("-") is not allowed`);
  }
  if (filePath.includes('\0') || filePath.includes('\r') || filePath.includes('\n')) {
    throw new Error(`Unsafe ${label} path containing control characters: ${filePath}`);
  }
  return path.resolve(filePath);
};

/**
 * Normalises a raster file path for ImageMagick so leading `-`/`@` cannot be
 * misinterpreted as flags or response files, and rejects control characters
 * and bracket characters that conflict with ImageMagick frame-selector syntax (`[0]`).
 *
 * @param filePath - Raw input or output path.
 * @param options - Optional validation flags (`forbidPercent` rejects `%` format specifiers in output paths).
 * @returns Absolute path safe to pass to `magick`.
 * @throws {Error} When the path contains `\0`, `\r`, `\n`, `[`, or `]`, or contains `%` when `options.forbidPercent` is `true`.
 */
export const normalizeMagickPath = (
  filePath: string,
  options: { forbidPercent?: boolean } = {},
): string => {
  const resolved = assertSafeCliPath(filePath, 'ImageMagick');
  if (resolved.includes('[') || resolved.includes(']')) {
    throw new Error(`Unsafe ImageMagick path containing bracket characters: ${filePath}`);
  }
  if (options.forbidPercent === true && resolved.includes('%')) {
    throw new Error(`Unsafe ImageMagick output path containing '%' format specifier: ${filePath}`);
  }
  return resolved;
};
