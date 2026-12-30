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

const hasCliControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

/**
 * Validates that a CLI path does not contain C0/DEL control characters (`0x00`–`0x1F`, `0x7F`),
 * rejects the stdin sentinel (`'-'`), and resolves it to an absolute path so
 * leading `-` or `@` cannot be misinterpreted as option flags or response files.
 *
 * @param filePath - Raw file path passed to an external CLI tool.
 * @param label - Tool label used in error messages (defaults to `'CLI'`).
 * @returns Validated absolute path.
 * @throws {Error} When `filePath === '-'` or contains C0/DEL control characters (`0x00`–`0x1F`, `0x7F`).
 */
export const assertSafeCliPath = (filePath: string, label = 'CLI'): string => {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new Error(`Unsafe ${label} path: path must be a non-empty string`);
  }
  if (filePath === '-') {
    throw new Error(`Unsafe ${label} path: stdin ("-") is not allowed`);
  }
  if (hasCliControlChar(filePath)) {
    throw new Error(`Unsafe ${label} path containing control characters: ${filePath}`);
  }
  return path.resolve(filePath);
};

/**
 * Normalises a raster file path for ImageMagick so leading `-`/`@` cannot be
 * misinterpreted as flags or response files, and rejects C0/DEL control characters
 * (`0x00`–`0x1F`, `0x7F`) and bracket characters that conflict with ImageMagick frame-selector syntax (`[0]`).
 *
 * @param filePath - Raw input or output path.
 * @param options - Optional validation flags (`forbidPercent` rejects `%` format specifiers in output paths).
 * @returns Absolute path safe to pass to `magick`.
 * @throws {Error} When the path contains C0/DEL control characters, `[`, or `]`, or contains `%` when `options.forbidPercent` is `true`.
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
