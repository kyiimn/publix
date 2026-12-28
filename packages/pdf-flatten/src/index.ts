/**
 * Node wrapper for the native `flatten-pdf` CLI.
 *
 * The heavy lifting (PDF parsing, correct transparency compositing, raster
 * replacement, vector preservation, PDF/X-1a DeviceCMYK output, transparency
 * structure removal) is done by the C++ binary in this package. This module
 * only locates the binary and invokes it, mirroring how the pdf-gen pipeline
 * shells out to `gs`/`magick`.
 *
 * @module pdf-flatten
 */

import { execFile } from 'node:child_process';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const DEFAULT_DPI = 150;
const DEFAULT_QUALITY = 100;
const MIN_CLIP_BLEED_PT = 0;
const MAX_CLIP_BLEED_PT = 5;
const TIMEOUT_MS = 120_000;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolves the `flatten-pdf` binary path.
 *
 * Precedence: `PDF_FLATTEN_BIN` environment variable, then the CMake build
 * output shipped beside this package.
 *
 * @param env Optional environment lookup (defaults to `process.env`).
 * @returns The resolved binary path.
 */
export const resolveFlattenPdfBin = (
  env: NodeJS.ProcessEnv = process.env,
): string => {
  const override = env.PDF_FLATTEN_BIN?.trim();
  if (override !== undefined && override !== '') {
    return override;
  }
  return path.resolve(moduleDir, '../build/flatten-pdf');
};

/**
 * Options for {@link flattenPdf}.
 */
export type FlattenPdfOptions = {
  /** Raster resolution in dots per inch for transparent regions. */
  dpi?: number;
  /** Transparency quality percentage (0–100); 100 keeps maximum vector content. */
  quality?: number;
  /** Overrides the binary location (bypasses `resolveFlattenPdfBin`). */
  binaryPath?: string;
  /** Explicit CMYK ICC profile path passed to `--icc`. */
  iccPath?: string;
  /** Spot colour handling passed to `--spot-policy`. */
  spotPolicy?: 'convert-to-process' | 'preserve';
  /** Outward clip-mask bleed in PDF points (0..5) passed to `--clip-bleed-pt`. */
  clipBleedPt?: number;
};

/**
 * Flattens transparency in a PDF into a PDF/X-1a-safe opaque PDF.
 *
 * PDF/X-1a flattening (DeviceCMYK/Spot output, transparency-structure removal,
 * PDF 1.3 finalization) is the single default behaviour of the CLI. Only
 * transparent regions are rasterized; opaque vector content is preserved.
 *
 * @param inputPath Source PDF path.
 * @param outputPath Destination PDF path.
 * @param options Flattening options.
 * @throws Error when the native binary fails or returns a non-zero exit code.
 */
export const flattenPdf = async (
  inputPath: string,
  outputPath: string,
  options: FlattenPdfOptions = {},
): Promise<void> => {
  const bin = options.binaryPath ?? resolveFlattenPdfBin();
  const dpi = options.dpi ?? DEFAULT_DPI;
  const quality = options.quality ?? DEFAULT_QUALITY;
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
      || options.clipBleedPt < MIN_CLIP_BLEED_PT
      || options.clipBleedPt > MAX_CLIP_BLEED_PT
    )
  ) {
    throw new Error(
      `flattenPdf: clipBleedPt must be a finite number in ${MIN_CLIP_BLEED_PT}..${MAX_CLIP_BLEED_PT}: ${options.clipBleedPt}`,
    );
  }

  const args = ['flatten', inputPath, outputPath, String(dpi), String(quality)];
  if (options.iccPath !== undefined) args.push('--icc', options.iccPath);
  if (options.spotPolicy !== undefined) args.push('--spot-policy', options.spotPolicy);
  if (options.clipBleedPt !== undefined) args.push('--clip-bleed-pt', String(options.clipBleedPt));

  await execFileAsync(bin, args, {
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
  });
};
