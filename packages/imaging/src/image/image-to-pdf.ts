/**
 * Image artwork → PDF conversion for print workflows.
 *
 * EPS/PDF inputs use Ghostscript; raster inputs use ImageMagick. PDF/X-4 mode
 * adds colour conversion to the selected OutputIntent ICC, ICC removal and
 * font/filter normalisation options.
 *
 * @module image/image-to-pdf
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { createLogger, getTempDir, isFileValid, quietUnlinkAsync } from '@publix/core';
import { getIccProfileId, inspectIccProfile } from '../color/icc-profile.js';

const execFileAsync = promisify(execFile);
const logger = createLogger('ImageToPdf');

/** Maximum runtime for external imaging subprocesses (`gs`, `magick`, `inkscape`, `potrace`). */
export const IMAGING_EXEC_TIMEOUT_MS = 60_000;
/** Maximum buffered stdout/stderr for external imaging subprocesses. */
export const IMAGING_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
/** Shared `execFile` options for external imaging subprocesses. */
export const IMAGING_EXEC_OPTIONS = {
  timeout: IMAGING_EXEC_TIMEOUT_MS,
  maxBuffer: IMAGING_MAX_BUFFER_BYTES,
} as const;
const COLOR_UNDETERMINED_CODE = 'R-ARTWORK-COLOR-UNDETERMINED';

/** PDF/X-4 artwork conversion options supplied by the renderer. */
export type Pdfx4ArtworkOptions = {
  /** OutputIntent ICC Profile ID (`getIccProfileId`). */
  outputIntentProfileId: string;
  /** OutputIntent ICC profile bytes (also used as Ghostscript conversion target). */
  outputIntentIccProfile: Uint8Array;
  /** Spot colour policy; defaults to `convert-to-process`. */
  spotColorPolicy?: 'convert-to-process' | 'preserve';
};

/** Options accepted by {@link convertImageToPdf}. */
export type ConvertImageToPdfOptions = {
  pdfx4?: Pdfx4ArtworkOptions;
};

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
export const normalizeMagickPath = (filePath: string, options: { forbidPercent?: boolean } = {}): string => {
  const resolved = assertSafeCliPath(filePath, 'ImageMagick');
  if (resolved.includes('[') || resolved.includes(']')) {
    throw new Error(`Unsafe ImageMagick path containing bracket characters: ${filePath}`);
  }
  if (options.forbidPercent === true && resolved.includes('%')) {
    throw new Error(`Unsafe ImageMagick output path containing '%' format specifier: ${filePath}`);
  }
  return resolved;
};

/**
 * Guards Ghostscript `--permit-file-read` paths against control-character and
 * delimiter injection (`,` and `;` split permission lists in Ghostscript),
 * and resolves relative paths to absolute paths.
 *
 * @param filePath - Path to pass to `--permit-file-read`.
 * @returns The validated absolute path.
 * @throws {Error} When the path contains `\0`, `\r`, `\n`, `,`, or `;`.
 */
export const assertSafeGsPermitPath = (filePath: string): string => {
  const resolved = assertSafeCliPath(filePath, 'Ghostscript --permit-file-read');
  if (resolved.includes(',') || resolved.includes(';')) {
    throw new Error(`Unsafe Ghostscript --permit-file-read path containing delimiter characters: ${filePath}`);
  }
  return resolved;
};

/**
 * Rejects Ghostscript's stdin sentinel (`'-'`), resolves `inputPath` to an
 * absolute path so leading `-` or `@` cannot be parsed as flags or response
 * files, and rejects NUL/newline control characters.
 *
 * @param inputPath - Input artwork path passed after `-f`.
 * @returns Resolved absolute input path safe to pass to Ghostscript.
 * @throws {Error} When `inputPath === '-'` or contains `\0`, `\r`, or `\n`.
 */
export const assertSafeGsInputPath = (inputPath: string): string =>
  assertSafeCliPath(inputPath, 'Ghostscript input');

/**
 * Resolves and validates a Ghostscript `-sOutputFile=` path so leading `-`/`@`
 * cannot be parsed as flags/response files and `%` cannot trigger Ghostscript
 * printf-style page substitution (e.g. `%d`).
 *
 * @param outputPath - Output PDF path passed to `-sOutputFile=`.
 * @returns Resolved absolute output path safe to pass to Ghostscript.
 * @throws {Error} When `outputPath` is `'-'` or contains `%`, `\r`, `\n`, or `\0`.
 */
export const assertSafeGsOutputPath = (outputPath: string): string => {
  const resolved = assertSafeCliPath(outputPath, 'Ghostscript output');
  if (resolved.includes('%')) {
    throw new Error(`Unsafe Ghostscript output path containing '%' format specifier: ${outputPath}`);
  }
  return resolved;
};

/**
 * Builds Ghostscript arguments for the non-modifying artwork probe PDF.
 *
 * @param options - Input/output paths.
 * @returns Argument array suitable for `execFile('gs', args)`.
 * @throws {Error} When `options.inputPath` or `options.outputPath` fails sanitization.
 */
export const buildGhostscriptProbeArgs = (options: { outputPath: string; inputPath: string }): string[] => {
  const safeInputPath = assertSafeGsInputPath(options.inputPath);
  const safeOutputPath = assertSafeGsOutputPath(options.outputPath);
  const isPdfInput = path.extname(safeInputPath).toLowerCase() === '.pdf';
  return [
    '-q',
    '-dSAFER',
    '-dBATCH',
    '-dNOPAUSE',
    '-sDEVICE=pdfwrite',
    ...(isPdfInput ? ['-dFirstPage=1', '-dLastPage=1'] : ['-dEPSCrop']),
    '-dCompatibilityLevel=1.6',
    '-sColorConversionStrategy=LeaveColorUnchanged',
    '-dWriteObjStms=false',
    '-dWriteXRefStm=false',
    `-sOutputFile=${safeOutputPath}`,
    '-f',
    safeInputPath,
  ];
};

/**
 * Converts an EPS artwork file to a probe PDF preserving original colours and
 * separations (used by AD-7 RGB detection).
 *
 * @param inputPath - Source EPS path.
 * @param outputPath - Probe PDF output path.
 * @returns Resolves when Ghostscript succeeds.
 * @throws {Error} When Ghostscript exits non-zero or exceeds limits.
 */
export const convertArtworkToProbePdf = async (inputPath: string, outputPath: string): Promise<void> => {
  const safeOutputPath = assertSafeGsOutputPath(outputPath);
  const args = buildGhostscriptProbeArgs({ outputPath: safeOutputPath, inputPath });
  let succeeded = false;
  try {
    await execFileAsync('gs', args, IMAGING_EXEC_OPTIONS);
    if (!(await isFileValid(safeOutputPath))) {
      throw new Error(`Ghostscript probe produced missing or empty output: ${safeOutputPath}`);
    }
    succeeded = true;
  } finally {
    if (!succeeded) await quietUnlinkAsync(safeOutputPath);
  }
};

/**
 * Builds Ghostscript arguments for PDF/X-4 artwork normalisation.
 *
 * @param options - Paths, output ICC temp path and spot colour policy.
 * @returns Argument array suitable for `execFile('gs', args)`.
 * @throws {Error} When `options.outputIccPath` contains `,` or `;`, or
 *   `options.inputPath`/`options.outputPath` fails sanitization.
 */
export const buildGhostscriptPdfx4Args = (options: {
  outputPath: string;
  inputPath: string;
  outputIccPath: string;
  spotColorPolicy?: 'convert-to-process' | 'preserve';
}): string[] => {
  const safeInputPath = assertSafeGsInputPath(options.inputPath);
  const safeOutputPath = assertSafeGsOutputPath(options.outputPath);
  const safeOutputIccPath = assertSafeGsPermitPath(options.outputIccPath);
  const preserve = options.spotColorPolicy === 'preserve';
  const isPdfInput = path.extname(safeInputPath).toLowerCase() === '.pdf';
  return [
    '-q',
    '-dSAFER',
    '-dBATCH',
    '-dNOPAUSE',
    '-sDEVICE=pdfwrite',
    ...(isPdfInput ? ['-dFirstPage=1', '-dLastPage=1'] : ['-dEPSCrop']),
    '-dCompatibilityLevel=1.6',
    '-sColorConversionStrategy=CMYK',
    '-dProcessColorModel=/DeviceCMYK',
    `--permit-file-read=${safeOutputIccPath}`,
    `-sOutputICCProfile=${safeOutputIccPath}`,
    `-sDefaultCMYKProfile=${safeOutputIccPath}`,
    '-dEmbedAllFonts=true',
    '-dSubsetFonts=true',
    '-dEmbedSubstituteFonts=true',
    '-dDownsampleColorImages=false',
    '-dDownsampleGrayImages=false',
    '-dDownsampleMonoImages=false',
    '-dAutoFilterColorImages=false',
    '-dAutoFilterGrayImages=false',
    '-dColorImageFilter=/FlateEncode',
    '-dGrayImageFilter=/FlateEncode',
    '-dMonoImageFilter=/CCITTFaxEncode',
    '-dPassThroughJPEGImages=false',
    '-dPassThroughJPXImages=false',
    '-dCompressPages=true',
    '-dPreserveOverprintSettings=true',
    '-dPreserveHalftoneInfo=false',
    '-dTransferFunctionInfo=/Remove',
    '-dPreserveOPIComments=false',
    '-dWriteObjStms=false',
    '-dWriteXRefStm=false',
    `-dPreserveSeparation=${preserve ? 'true' : 'false'}`,
    `-dPreserveDeviceN=${preserve ? 'true' : 'false'}`,
    `-sOutputFile=${safeOutputPath}`,
    '-c',
    '<</NeverEmbed [ ]>> setdistillerparams',
    '-f',
    safeInputPath,
  ];
};

/**
 * Assembles the ordered ImageMagick command argument arrays for PDF/X-4 raster
 * conversion based on whether an embedded ICC profile is present and whether
 * it matches the target OutputIntent profile ID.
 *
 * @param options - Raster conversion paths, DPI, and optional ICC profile arguments.
 * @returns Array of `magick` argument lists to execute sequentially.
 * @throws This function does not throw.
 */
const assembleRasterPdfx4Steps = (options: {
  safeInputPath: string;
  safeOutputPath: string;
  dpi: number;
  stripIcc: boolean;
  safeOutputIccPath?: string;
}): ReadonlyArray<readonly [string, ...string[]]> => {
  const base: readonly [string, ...string[]] = ['magick', '-density', String(options.dpi), `${options.safeInputPath}[0]`];
  const tail = ['-compress', 'zip', options.safeOutputPath];
  if (options.safeOutputIccPath !== undefined) {
    return [[
      ...base,
      '-intent',
      'Relative',
      '-black-point-compensation',
      '-profile',
      options.safeOutputIccPath,
      '+profile',
      'icc,icm',
      ...tail,
    ]];
  }
  if (options.stripIcc) {
    return [[...base, '-colorspace', 'CMYK', '+profile', 'icc,icm', ...tail]];
  }
  return [[...base, '-colorspace', 'CMYK', ...tail]];
};

/**
 * Builds ImageMagick arguments for PDF/X-4 raster conversion.
 *
 * - `stripIcc` (profile equals OutputIntent): convert to CMYK and strip ICC/ICM.
 * - `colorConvert` (profile differs): single-step `-profile` transform from
 *   the image's embedded ICC profile to the OutputIntent, then strip ICC/ICM.
 * - neither: unprofiled CMYK conversion.
 *
 * @param options - Conversion options.
 * @returns A list of argument arrays (one command step).
 * @throws {Error} When any path contains `[` or `]`, or `outputPath` contains `%`
 *   (via `normalizeMagickPath`).
 */
export const buildRasterPdfx4Steps = (options: {
  inputPath: string;
  outputPath: string;
  dpi: number;
  stripIcc: boolean;
  colorConvert?: { outputIccPath: string };
}): ReadonlyArray<readonly [string, ...string[]]> => {
  const safeInputPath = normalizeMagickPath(options.inputPath);
  const safeOutputPath = normalizeMagickPath(options.outputPath, { forbidPercent: true });
  const safeOutputIccPath = options.colorConvert !== undefined
    ? normalizeMagickPath(options.colorConvert.outputIccPath)
    : undefined;
  return assembleRasterPdfx4Steps({
    safeInputPath,
    safeOutputPath,
    dpi: options.dpi,
    stripIcc: options.stripIcc,
    ...(safeOutputIccPath !== undefined && { safeOutputIccPath }),
  });
};

/**
 * Checks whether `magick identify -format "%[profiles]"` reports an embedded ICC/ICM profile.
 *
 * @param profilesOutput - Stdout from `magick identify`.
 * @returns True when an `icc` or `icm` profile token is present.
 * @throws This function does not throw.
 */
const hasEmbeddedIccProfile = (profilesOutput: string): boolean =>
  profilesOutput
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((token) => token === 'icc' || token === 'icm');

/**
 * Converts an image file (EPS/PDF/TIFF/JPG/PNG) to a single-page PDF.
 *
 * - EPS/PDF: Ghostscript (`gs`)
 * - other formats: ImageMagick (`magick`)
 *
 * In PDF/X-4 mode EPS/PDF artwork is normalised with the selected output ICC,
 * embedded fonts and Flate images; raster images with embedded ICC profiles
 * are either stripped (same Profile ID) or colour-managed to the OutputIntent.
 * Partial `outputPath` files are removed on conversion failure.
 *
 * @param inputPath - Source image file absolute path.
 * @param outputPath - Output PDF path.
 * @param originalDpi - DPI used by ImageMagick for raster inputs.
 * @param options - Optional PDF/X-4 artwork conversion options.
 * @returns Resolves when conversion succeeds.
 * @throws {Error} When conversion fails, `originalDpi` is invalid, OutputIntent
 *   ICC/Profile ID is invalid or mismatched, or an embedded ICC profile is invalid.
 *
 * @example
 * ```ts
 * await convertImageToPdf('/data/photo.eps', '/tmp/output.pdf', 300);
 * await convertImageToPdf('/data/photo.eps', '/tmp/output.pdf', 300, {
 *   pdfx4: { outputIntentProfileId, outputIntentIccProfile },
 * });
 * ```
 */
export const convertImageToPdf = async (
  inputPath: string,
  outputPath: string,
  originalDpi: number,
  options?: ConvertImageToPdfOptions,
): Promise<void> => {
  if (!Number.isFinite(originalDpi) || originalDpi <= 0) {
    throw new Error(`Invalid originalDpi (${originalDpi}) for ${inputPath}`);
  }
  const ext = path.extname(inputPath).toLowerCase();
  const pdfx4 = options?.pdfx4;
  if (pdfx4 !== undefined) {
    const info = inspectIccProfile(pdfx4.outputIntentIccProfile);
    if (!info.isPdfx4CmykOutputProfile) {
      throw new Error(
        `Invalid PDF/X-4 OutputIntent ICC profile (${info.deviceClass}/${info.colorSpace}) for ${inputPath}`,
      );
    }
    const actualProfileId = getIccProfileId(pdfx4.outputIntentIccProfile);
    if (actualProfileId.toLowerCase() !== pdfx4.outputIntentProfileId.toLowerCase()) {
      throw new Error(
        `PDF/X-4 OutputIntent Profile ID mismatch for ${inputPath}: expected ${pdfx4.outputIntentProfileId}, got ${actualProfileId}`,
      );
    }
  }

  if (ext === '.eps' || ext === '.pdf') {
    const safeGsInputPath = assertSafeGsInputPath(inputPath);
    const safeGsOutputPath = assertSafeGsOutputPath(outputPath);
    let succeeded = false;
    try {
      if (pdfx4 === undefined) {
        const gsArgs = [
          '-dSAFER',
          ...(ext === '.pdf' ? ['-dFirstPage=1', '-dLastPage=1'] : ['-dEPSCrop']),
          '-sDEVICE=pdfwrite',
          '-dNOPAUSE',
          '-dBATCH',
          '-dPDFSETTINGS=/prepress',
          '-dDownsampleColorImages=false',
          '-dDownsampleGrayImages=false',
          '-dDownsampleMonoImages=false',
          '-dAutoFilterColorImages=false',
          '-dAutoFilterGrayImages=false',
          '-dColorImageFilter=/FlateEncode',
          '-dGrayImageFilter=/FlateEncode',
          `-sOutputFile=${safeGsOutputPath}`,
          '-f',
          safeGsInputPath,
        ];

        await execFileAsync('gs', gsArgs, IMAGING_EXEC_OPTIONS);
        if (!(await isFileValid(safeGsOutputPath))) {
          throw new Error(`Ghostscript conversion produced missing or empty output: ${safeGsOutputPath}`);
        }
        succeeded = true;
        return;
      }

      const tempDir = await getTempDir();
      const outputIccPath = assertSafeGsPermitPath(path.join(tempDir, `pdfx4-output-${randomUUID()}.icc`));
      try {
        await fs.writeFile(outputIccPath, pdfx4.outputIntentIccProfile);
        const args = buildGhostscriptPdfx4Args({
          outputPath: safeGsOutputPath,
          inputPath: safeGsInputPath,
          outputIccPath,
          ...(pdfx4.spotColorPolicy !== undefined && { spotColorPolicy: pdfx4.spotColorPolicy }),
        });
        await execFileAsync('gs', args, IMAGING_EXEC_OPTIONS);
        if (!(await isFileValid(safeGsOutputPath))) {
          throw new Error(`Ghostscript PDF/X-4 conversion produced missing or empty output: ${safeGsOutputPath}`);
        }
        succeeded = true;
      } finally {
        await quietUnlinkAsync(outputIccPath);
      }
      return;
    } finally {
      if (!succeeded) await quietUnlinkAsync(safeGsOutputPath);
    }
  }

  const safeInputPath = normalizeMagickPath(inputPath);
  const safeOutputPath = normalizeMagickPath(outputPath, { forbidPercent: true });
  let succeeded = false;
  try {
    if (pdfx4 === undefined) {
      const magickArgs = [
        '-density',
        String(originalDpi),
        `${safeInputPath}[0]`,
        '-colorspace',
        'CMYK',
        '-compress',
        'zip',
        safeOutputPath,
      ];

      await execFileAsync('magick', magickArgs, IMAGING_EXEC_OPTIONS);
      if (!(await isFileValid(safeOutputPath))) {
        throw new Error(`ImageMagick conversion produced missing or empty output: ${safeOutputPath}`);
      }
      succeeded = true;
      return;
    }

    const tempDir = await getTempDir();
    const tempId = randomUUID();
    const inputIccPath = normalizeMagickPath(
      path.join(tempDir, `pdfx4-input-${tempId}.icc`),
      { forbidPercent: true },
    );
    const outputIccPath = normalizeMagickPath(path.join(tempDir, `pdfx4-output-${tempId}.icc`));
    try {
      let profilesOutput = '';
      try {
        const { stdout } = await execFileAsync(
          'magick',
          ['identify', '-format', '%[profiles]', `${safeInputPath}[0]`],
          IMAGING_EXEC_OPTIONS,
        );
        profilesOutput = stdout;
      } catch (error) {
        throw new Error(
          `${inputPath}: ${COLOR_UNDETERMINED_CODE}: failed to inspect embedded ICC profiles (${error instanceof Error ? error.message : String(error)})`,
          { cause: error },
        );
      }

      let stripIcc = false;
      let colorConvert: { outputIccPath: string } | undefined;
      if (hasEmbeddedIccProfile(profilesOutput)) {
        // Unlink unconditionally in finally so partial/0-byte extracted files never leak.
        let iccBytes: Buffer;
        try {
          await execFileAsync('magick', [`${safeInputPath}[0]`, inputIccPath], IMAGING_EXEC_OPTIONS);
          iccBytes = await fs.readFile(inputIccPath);
        } catch (error) {
          throw new Error(
            `${inputPath}: ${COLOR_UNDETERMINED_CODE}: failed to extract embedded ICC profile (${error instanceof Error ? error.message : String(error)})`,
            { cause: error },
          );
        }
        let inputProfileId: string;
        try {
          inspectIccProfile(iccBytes);
          inputProfileId = getIccProfileId(iccBytes);
        } catch (error) {
          throw new Error(
            `${inputPath}: ${COLOR_UNDETERMINED_CODE}: invalid embedded ICC profile (${error instanceof Error ? error.message : String(error)})`,
            { cause: error },
          );
        }
        if (inputProfileId.toLowerCase() === pdfx4.outputIntentProfileId.toLowerCase()) {
          stripIcc = true;
        } else {
          await fs.writeFile(outputIccPath, pdfx4.outputIntentIccProfile);
          colorConvert = { outputIccPath };
        }
      } else {
        logger.debug('Raster image has no embedded ICC profile; using -colorspace CMYK', { inputPath });
      }

      const steps = assembleRasterPdfx4Steps({
        safeInputPath,
        safeOutputPath,
        dpi: originalDpi,
        stripIcc,
        ...(colorConvert !== undefined && { safeOutputIccPath: colorConvert.outputIccPath }),
      });
      for (const [command, ...args] of steps) {
        await execFileAsync(command, args, IMAGING_EXEC_OPTIONS);
      }
      if (!(await isFileValid(safeOutputPath))) {
        throw new Error(`ImageMagick PDF/X-4 conversion produced missing or empty output: ${safeOutputPath}`);
      }
      succeeded = true;
    } finally {
      await quietUnlinkAsync(inputIccPath);
      await quietUnlinkAsync(outputIccPath);
    }
  } finally {
    if (!succeeded) await quietUnlinkAsync(safeOutputPath);
  }
};
