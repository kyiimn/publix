/**
 * Transparency flattening for PDF/X-1 output (`flatten-pdf` CLI integration).
 *
 * PDF/X-1a forbids transparency (ISO 15930-1:2001). The `flatten-pdf` native CLI
 * always operates in PDF/X-1a mode: it rasterises only transparent regions
 * while preserving opaque vector content, emits DeviceCMYK (or DeviceN when
 * preserving spots), strips PDF 1.4 transparency structures, and finalizes a
 * PDF 1.3 document safe for PDF/X-1 output.
 *
 * This wrapper performs only the flattening step — PDF/X-1 catalog / XMP /
 * OutputIntent stamping is a separate concern handled elsewhere.
 *
 * Mirrors the external-binary pattern in `@publix/imaging` (`execFile` +
 * `promisify`), with the binary location resolved from the `PDF_FLATTEN_BIN`
 * environment variable or the repo's `@publix/pdf-flatten` CMake build output.
 *
 * @module document-pdf/flatten-pdf
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, type Stats } from 'node:fs';
import { rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import { assertSafeCliPath } from '@publix/imaging';
import { isEnoentError } from './classic-xref-reader.js';
import type { SpotColorPolicy } from './pdfx4/types.js';
import { quietUnlinkAsync } from './utils.js';

const execFileAsync = promisify(execFile);

const logger = createLogger('FlattenPdf');

/** Environment variable overriding the `flatten-pdf` binary location. */
export const FLATTEN_PDF_BIN_ENV = 'PDF_FLATTEN_BIN';

/** Default raster resolution (DPI) for transparent regions. */
export const DEFAULT_FLATTEN_DPI = 150;

/** Default transparency quality percentage (0–100). */
export const DEFAULT_FLATTEN_QUALITY = 100;

/** Minimum allowed clip-bleed margin (points) for partial raster masks. */
export const MIN_FLATTEN_CLIP_BLEED_PT = 0;

/** Maximum allowed clip-bleed margin (points) for partial raster masks. */
export const MAX_FLATTEN_CLIP_BLEED_PT = 5;

/** Maximum signed 32-bit integer timer delay supported by Node's subprocess timer (ms). */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Maximum runtime for the `flatten-pdf` subprocess. */
export const FLATTEN_EXEC_TIMEOUT_MS = 120_000;

/** Maximum buffered stdout/stderr for the `flatten-pdf` subprocess. */
export const FLATTEN_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/** Shared `execFile` options for the `flatten-pdf` subprocess. */
export const FLATTEN_EXEC_OPTIONS = {
  timeout: FLATTEN_EXEC_TIMEOUT_MS,
  maxBuffer: FLATTEN_MAX_BUFFER_BYTES,
} as const;

/** Maximum ancestor directory hops when searching for the monorepo `packages/pdf-flatten` tree. */
const MAX_FLATTEN_BIN_SEARCH_DEPTH = 12;

/** Relative path from monorepo root to the built `flatten-pdf` binary. */
const REPO_FLATTEN_BIN_SEGMENTS = ['packages', 'pdf-flatten', 'build', 'flatten-pdf'] as const;

/** Relative path from monorepo root to the `pdf-flatten` CMake marker file. */
const REPO_FLATTEN_CMAKE_SEGMENTS = ['packages', 'pdf-flatten', 'CMakeLists.txt'] as const;

/**
 * Walks up from `startDir` looking for either an existing built
 * `packages/pdf-flatten/build/flatten-pdf` binary or the
 * `packages/pdf-flatten/CMakeLists.txt` package marker.
 *
 * @param startDir - Starting directory for upward search.
 * @returns Resolved binary path when a matching ancestor is found, else `undefined`.
 */
const findFlattenBinInAncestors = (startDir: string): string | undefined => {
  let dir = resolve(startDir);
  for (let depth = 0; depth < MAX_FLATTEN_BIN_SEARCH_DEPTH; depth++) {
    const binPath = join(dir, ...REPO_FLATTEN_BIN_SEGMENTS);
    if (existsSync(binPath)) return binPath;
    const cmakePath = join(dir, ...REPO_FLATTEN_CMAKE_SEGMENTS);
    if (existsSync(cmakePath)) return binPath;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
};

/** Options accepted by {@link resolveFlattenPdfBin}. */
export type ResolveFlattenPdfBinOptions = {
  /** Caller module `file:` URL (defaults to `import.meta.url`). */
  fromUrl?: string;
  /** Working directory fallback root (defaults to `process.cwd()`). */
  cwd?: string;
};

/**
 * Resolves the default `flatten-pdf` binary path across source execution
 * (`packages/pdf-renderer/src/...`) and Vite-bundled app execution
 * (`apps/cts/pdf-gen/dist/...`, `apps/dtp/pdf-gen/dist/...`).
 *
 * @param options - Optional `fromUrl` and `cwd` overrides (primarily for testing).
 * @returns Absolute path to the `flatten-pdf` binary.
 */
const resolveDefaultFlattenPdfBin = (options?: ResolveFlattenPdfBinOptions): string => {
  const moduleDir = dirname(fileURLToPath(options?.fromUrl ?? import.meta.url));
  const fromModule = findFlattenBinInAncestors(moduleDir);
  if (fromModule !== undefined) return fromModule;

  const cwd = options?.cwd ?? process.cwd();
  const fromCwd = findFlattenBinInAncestors(cwd);
  if (fromCwd !== undefined) return fromCwd;

  return resolve(moduleDir, '../../../pdf-flatten/build/flatten-pdf');
};

/** Options accepted by {@link flattenPdf}. */
export type FlattenPdfOptions = {
  /** Raster resolution (DPI) for transparent regions; defaults to {@link DEFAULT_FLATTEN_DPI}. */
  dpi?: number;
  /** Transparency quality percentage (0–100); defaults to {@link DEFAULT_FLATTEN_QUALITY}. */
  quality?: number;
  /** Absolute path to the `flatten-pdf` binary; overrides `PDF_FLATTEN_BIN` and the default. */
  binaryPath?: string;
  /**
   * ICC profile bytes for the output intent. Written to a temporary `.icc` file
   * beside the output, passed via `--icc`, and deleted on every exit path.
   * Must be non-empty.
   */
  iccProfile?: Uint8Array;
  /**
   * Subprocess timeout in milliseconds; overrides {@link FLATTEN_EXEC_TIMEOUT_MS}
   * when provided. Must be a positive integer.
   */
  timeoutMs?: number;
  /** Optional spot colour policy passed to `--spot-policy`. */
  spotColorPolicy?: SpotColorPolicy;
  /**
   * Outward clip-mask bleed in PDF points (0..5) for RIP anti-aliasing
   * stitching control. Omitted = CLI default (0.5pt).
   */
  clipBleedPt?: number;
};

/**
 * Resolves the `flatten-pdf` binary path: `PDF_FLATTEN_BIN`, else the repo's
 * CMake build output (`@publix/pdf-flatten/build/flatten-pdf`).
 *
 * @param env - Environment lookup (defaults to `process.env`).
 * @param options - Optional caller URL and cwd overrides for default resolution.
 * @returns Absolute path to the `flatten-pdf` binary.
 * @throws This function does not throw.
 */
export const resolveFlattenPdfBin = (
  env: NodeJS.ProcessEnv = process.env,
  options?: ResolveFlattenPdfBinOptions,
): string => {
  const override = env[FLATTEN_PDF_BIN_ENV];
  if (override !== undefined && override.trim() !== '') return resolve(override.trim());
  return resolveDefaultFlattenPdfBin(options);
};

/**
 * Reads captured stderr text from a rejected `execFile` error, if present.
 *
 * @param error - Caught `execFile` error value.
 * @returns The stderr text, or an empty string when unavailable.
 * @throws This function does not throw.
 */
const readStderrText = (error: unknown): string => {
  if (typeof error !== 'object' || error === null || !('stderr' in error)) return '';
  const value = (error as { stderr: unknown }).stderr;
  if (Buffer.isBuffer(value)) return value.toString('utf-8');
  if (typeof value === 'string') return value;
  return '';
};

/**
 * Flattens transparency in a PDF by shelling out to the `flatten-pdf` CLI
 * (`flatten <input.pdf> <output.pdf> <dpi> <quality>`). PDF/X-1a flattening and
 * transparency-structure removal are the single default behaviour of the CLI.
 *
 * Validates that `inputPath` exists and is a non-empty file, that `outputPath`
 * differs from `inputPath` (including symlink/hardlink aliasing), that the CLI
 * exits with status 0, and that a non-empty output file is produced. On a
 * non-zero exit, the captured stderr is surfaced in the thrown error.
 *
 * @param inputPath - Source PDF path.
 * @param outputPath - Destination PDF path (must differ from `inputPath`).
 * @param options - {@link FlattenPdfOptions}; defaults to {@link DEFAULT_FLATTEN_DPI} and
 *   the resolved `flatten-pdf` binary.
 * @returns Resolves once the flattened PDF has been written to `outputPath`.
 * @throws {Error} When the input is missing/empty/not a file, the paths collide,
 *   `dpi` is not a positive finite number, `quality` is outside 0..100,
 *   `timeoutMs` is not a positive integer, `iccProfile` is empty, the CLI
 *   exits non-zero, or the output file is missing/empty.
 *
 * @example
 * ```ts
 * await flattenPdf('press.pdf', 'press-flat.pdf', { dpi: 150 });
 * // → press-flat.pdf is an opaque PDF safe for PDF/X-1 output
 * ```
 */
export const flattenPdf = async (
  inputPath: string,
  outputPath: string,
  options: FlattenPdfOptions = {},
): Promise<void> => {
  const binaryPath = options.binaryPath ?? resolveFlattenPdfBin();
  const dpi = options.dpi ?? DEFAULT_FLATTEN_DPI;
  const quality = options.quality ?? DEFAULT_FLATTEN_QUALITY;
  if (!Number.isFinite(dpi) || dpi <= 0) {
    throw new Error(`flattenPdf: dpi must be a positive finite number: ${dpi}`);
  }
  if (!Number.isFinite(quality) || quality < 0 || quality > 100) {
    throw new Error(`flattenPdf: quality must be a finite number in 0..100: ${quality}`);
  }
  if (
    options.clipBleedPt !== undefined
    && (
      !Number.isFinite(options.clipBleedPt)
      || options.clipBleedPt < MIN_FLATTEN_CLIP_BLEED_PT
      || options.clipBleedPt > MAX_FLATTEN_CLIP_BLEED_PT
    )
  ) {
    throw new Error(
      `flattenPdf: clipBleedPt must be a finite number in ${MIN_FLATTEN_CLIP_BLEED_PT}..${MAX_FLATTEN_CLIP_BLEED_PT}: ${options.clipBleedPt}`,
    );
  }
  if (
    options.timeoutMs !== undefined
    && (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0 || options.timeoutMs > MAX_TIMEOUT_MS)
  ) {
    throw new Error(`flattenPdf: timeoutMs must be a positive integer <= ${MAX_TIMEOUT_MS}: ${options.timeoutMs}`);
  }
  if (options.iccProfile !== undefined && options.iccProfile.byteLength === 0) {
    throw new Error('flattenPdf: iccProfile must not be empty');
  }

  let inputStat: Stats;
  try {
    inputStat = await stat(inputPath);
  } catch (error) {
    if (isEnoentError(error)) {
      throw new Error(`flattenPdf: input PDF does not exist: ${inputPath}`, { cause: error });
    }
    throw new Error(`flattenPdf: failed to stat input PDF: ${inputPath} (${formatErrorMessage(error)})`, {
      cause: error,
    });
  }
  if (!inputStat.isFile()) {
    throw new Error(`flattenPdf: input path is not a file: ${inputPath}`);
  }
  if (inputStat.size === 0) {
    throw new Error(`flattenPdf: input PDF is empty: ${inputPath}`);
  }

  const safeInputPath = assertSafeCliPath(inputPath, 'flatten-pdf');
  const safeOutputPath = assertSafeCliPath(outputPath, 'flatten-pdf');
  if (safeInputPath === safeOutputPath) {
    throw new Error('flattenPdf: inputPath and outputPath must differ');
  }
  try {
    const outStat = await stat(safeOutputPath);
    if (outStat.dev === inputStat.dev && outStat.ino === inputStat.ino) {
      throw new Error('flattenPdf: inputPath and outputPath must differ');
    }
  } catch (error) {
    if (!isEnoentError(error)) throw error;
  }

  const tempOutputPath = assertSafeCliPath(
    join(dirname(safeOutputPath), `.${basename(safeOutputPath)}.${randomUUID()}.tmp`),
    'flatten-pdf',
  );
  const iccPath =
    options.iccProfile !== undefined
      ? assertSafeCliPath(join(dirname(safeOutputPath), `.pdfx1a-${randomUUID()}.icc`), 'flatten-pdf')
      : undefined;
  const args = ['flatten', safeInputPath, tempOutputPath, String(dpi), String(quality)];
  if (iccPath !== undefined) args.push('--icc', iccPath);
  if (options.spotColorPolicy !== undefined) args.push('--spot-policy', options.spotColorPolicy);
  if (options.clipBleedPt !== undefined) args.push('--clip-bleed-pt', String(options.clipBleedPt));

  const execOptions =
    options.timeoutMs !== undefined
      ? { timeout: options.timeoutMs, maxBuffer: FLATTEN_MAX_BUFFER_BYTES }
      : FLATTEN_EXEC_OPTIONS;

  logger.debug('Running flatten-pdf', {
    binaryPath,
    inputPath: safeInputPath,
    outputPath: safeOutputPath,
    dpi,
    quality,
    spotColorPolicy: options.spotColorPolicy,
    clipBleedPt: options.clipBleedPt,
    hasIcc: iccPath !== undefined,
    timeoutMs: execOptions.timeout,
  });
  let succeeded = false;
  try {
    if (iccPath !== undefined && options.iccProfile !== undefined) {
      await writeFile(iccPath, options.iccProfile);
    }
    try {
      await execFileAsync(binaryPath, args, execOptions);
    } catch (error) {
      const stderr = readStderrText(error).trim();
      const detail = stderr !== '' ? stderr : formatErrorMessage(error);
      throw new Error(`flatten-pdf exited non-zero: ${detail}`, { cause: error });
    }

    let outStat: Stats;
    try {
      outStat = await stat(tempOutputPath);
    } catch (error) {
      if (isEnoentError(error)) {
        throw new Error(`flatten-pdf produced missing or empty output: ${safeOutputPath}`, { cause: error });
      }
      throw error;
    }
    if (!outStat.isFile() || outStat.size === 0) {
      throw new Error(`flatten-pdf produced missing or empty output: ${safeOutputPath}`);
    }
    await rename(tempOutputPath, safeOutputPath);
    succeeded = true;
  } finally {
    if (!succeeded) {
      await quietUnlinkAsync(tempOutputPath);
    }
    if (iccPath !== undefined) {
      await quietUnlinkAsync(iccPath);
    }
  }
};
