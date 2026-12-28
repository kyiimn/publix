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
import { getStandardSrgbIccProfile } from '../icc/srgb-profile.js';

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
const PRIMARY_IDENTIFY_FORMAT = '%[profiles]\n%[colorspace]\n';
const FRAME_COUNT_IDENTIFY_FORMAT = '%n\n';
const MULTIFRAME_CAPABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.tif',
  '.tiff',
  '.gif',
  '.webp',
  '.heic',
  '.ico',
]);

/** PDF/X-4 artwork conversion options supplied by the renderer. */
export type Pdfx4ArtworkOptions = {
  /** OutputIntent ICC Profile ID (`getIccProfileId`). */
  outputIntentProfileId: string;
  /** OutputIntent ICC profile bytes (also used as Ghostscript conversion target). */
  outputIntentIccProfile: Uint8Array;
  /** Spot colour policy; defaults to `convert-to-process`. */
  spotColorPolicy?: 'convert-to-process' | 'preserve';
  /**
   * Normalisation profile: `'pdfx4'` (default) or `'pdfx1a'`. Both profiles
   * pass `-sOutputICCProfile` alongside `-sDefaultCMYKProfile` so Ghostscript
   * converts colours accurately to the selected OutputIntent ICC while
   * `-sColorConversionStrategy=CMYK` emits plain `DeviceCMYK`/`DeviceGray`
   * (no `ICCBased`, `DeviceRGB`, `CalRGB`, `CalGray`, or `Lab` for non-group
   * artwork). See the measurement note above {@link buildGhostscriptPdfx4Args}.
   */
  profile?: 'pdfx4' | 'pdfx1a';
  /**
   * When true, assumes sRGB for untagged RGB/sRGB raster inputs by assigning a
   * standard sRGB ICC profile and converting to the OutputIntent CMYK profile
   * (while still logging structured warning `R-ARTWORK-UNTAGGED-RGB`). When
   * false (default), falls back to plain `-colorspace CMYK`.
   */
  assumeSrgbForUntaggedRgb?: boolean;
  /**
   * Optional custom sRGB ICC profile bytes used when
   * `assumeSrgbForUntaggedRgb` is true. Defaults to
   * {@link getStandardSrgbIccProfile}.
   */
  srgbIccProfile?: Uint8Array;
  /** Reject non-PDF legacy Adobe Illustrator (.ai) files in PDF/X mode instead of Ghostscript conversion. Defaults to `false`. */
  rejectLegacyAi?: boolean;
  /** JPXDecode artwork handling: `'reencode'` (default) or `'preserve'`. */
  jpxPolicy?: 'reencode' | 'preserve';
  /** Target OutputIntent colour space (default `'CMYK'`). */
  targetColorSpace?: 'CMYK' | 'Gray' | 'RGB';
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
export const buildGhostscriptProbeArgs = (options: {
  outputPath: string;
  inputPath: string;
  isPdfLike?: boolean;
}): string[] => {
  const safeInputPath = assertSafeGsInputPath(options.inputPath);
  const safeOutputPath = assertSafeGsOutputPath(options.outputPath);
  const isPdfInput = options.isPdfLike ?? (path.extname(safeInputPath).toLowerCase() === '.pdf');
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
  const gsKind = await isGhostscriptArtwork(inputPath);
  const args = buildGhostscriptProbeArgs({
    outputPath: safeOutputPath,
    inputPath,
    ...(gsKind.isGs && { isPdfLike: gsKind.isPdfLike }),
  });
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
 * Builds Ghostscript arguments for PDF/X-4 or PDF/X-1a artwork normalisation.
 *
 * Both `'pdfx4'` and `'pdfx1a'` emit identical flags, including BOTH
 * `-sOutputICCProfile` and `-sDefaultCMYKProfile`, with
 * `-sColorConversionStrategy=CMYK`. Because `-sColorConversionStrategy=CMYK`
 * targets `DeviceCMYK`, `-sOutputICCProfile` selects the actual destination
 * ICC profile for colour transforms without tagging output fills/images as
 * `ICCBased`.
 *
 * Measurements with Ghostscript 10.08.1 and `transicc` 5.1 (LittleCMS 2.20,
 * `-t 1 -b` Relative Colorimetric + Black Point Compensation) comparing
 * `ISOcoated_v2_eci.icc` (ISO) and `WAN-IFRAnewspaper26v5.icc` (WAN):
 * - Omitting `-sOutputICCProfile` (previous X-1a behaviour): GS ignored the
 *   selected OutputIntent ICC completely — ICCBased CMYK (`JapanColor2001Coated`
 *   `0.2 0.6 0.4 0.1`), CalRGB (`0.8 0.2 0.1`), Lab (`50 20 -30`), CalGray
 *   (`0.5`), RGB vector, and RGB inline image produced byte-identical wrong
 *   CMYK for ISO and WAN (e.g. JC K=1.6% vs `transicc` 12.0%/19.4%; CalRGB
 *   Y=100% vs 93.6%/98.5%).
 * - Including `-sOutputICCProfile` + `-sDefaultCMYKProfile` (current):
 *   - JC CMYK `0.2 0.6 0.4 0.1` → ISO `[16.9, 58.0, 40.4, 11.8]` (Δ ≤ 0.33% vs
 *     `transicc` `[17.23, 58.30, 40.63, 12.02]`), WAN `[4.3, 45.5, 26.7, 19.2]`
 *     (Δ ≤ 0.24% vs `[4.51, 45.66, 26.91, 19.44]`).
 *   - Lab `50 20 -30` → ISO `[56.1, 61.6, 2.7, 0.0]` (Δ ≤ 0.25%), WAN
 *     `[44.3, 54.1, 0.4, 7.1]` (Δ ≤ 0.37%).
 *   - CalGray `0.5` (γ=2.2) → ISO `[46.3, 37.3, 36.9, 22.4]` (Δ ≤ 0.35%), WAN
 *     `[6.7, 2.4, 1.2, 49.8]` (Δ ≤ 0.37%).
 *   - RGB vector / inline image (`0.8 0.2 0.1`) → ISO `[3.1, 88.2, 93.3, 12.2]`
 *     / `[3.53, 88.24, 93.33, 12.16]` (Δ ≤ 0.39% vs `default_rgb.icc`), WAN
 *     `[0.0, 92.5, 96.9, 15.3]` / `[0.0, 92.94, 96.86, 15.69]` (Δ ≤ 1.57% vs
 *     `*sRGB` / `default_rgb.icc`, vs Y=100% / ΔK=-11.6% when omitted).
 *   - `DeviceCMYK` `0.2 0.6 0.4 0.1` → exact passthrough
 *     `[0.199951, 0.599609, 0.399902, 0.100098]` (Δ ≤ 0.04%).
 *   - `Separation` / `DeviceN` with overprint: preserved when `preserve=true`
 *     (DeviceCMYK alternate + `/op`), converted to alternate DeviceCMYK when
 *     `preserve=false`.
 *   - Zero `/ICCBased`, `/DeviceRGB`, `/CalRGB`, `/CalGray`, `/Lab` emitted on
 *     all non-group inputs above.
 * - Do NOT add `-dOverrideICC=true`: it overrides embedded `ICCBased` CMYK
 *   profiles with `-sDefaultCMYKProfile`, skipping ICC conversion entirely.
 * - Known GS 10.08.1 limitation (outside this helper): for a PDF page with a
 *   transparency `/Group << /S /Transparency /CS [/ICCBased ...] >>`, GS
 *   rewrites `/Group /CS` to `/DeviceCMYK` yet retains the unused
 *   `[/ICCBased ...]` entry in page `/Resources /ColorSpace`; downstream X-1a
 *   flattening/snippet cleanup must remove that unused resource.
 *
 * @param options - Paths, output ICC temp path, spot colour policy and profile.
 * @returns Argument array suitable for `execFile('gs', args)`.
 * @throws {Error} When `options.outputIccPath` contains `,` or `;`, or
 *   `options.inputPath`/`options.outputPath` fails sanitization.
 */
export const buildGhostscriptPdfx4Args = (options: {
  outputPath: string;
  inputPath: string;
  outputIccPath: string;
  spotColorPolicy?: 'convert-to-process' | 'preserve';
  profile?: 'pdfx4' | 'pdfx1a';
  isPdfLike?: boolean;
  jpxPolicy?: 'reencode' | 'preserve';
  targetColorSpace?: 'CMYK' | 'Gray' | 'RGB';
}): string[] => {
  const safeInputPath = assertSafeGsInputPath(options.inputPath);
  const safeOutputPath = assertSafeGsOutputPath(options.outputPath);
  const safeOutputIccPath = assertSafeGsPermitPath(options.outputIccPath);
  const preserve = options.spotColorPolicy === 'preserve';
  const preserveJpx = options.jpxPolicy === 'preserve';
  const targetColorSpace = options.targetColorSpace ?? 'CMYK';
  const isPdfInput = options.isPdfLike ?? (path.extname(safeInputPath).toLowerCase() === '.pdf');
  const conversionFlags = targetColorSpace === 'Gray'
    ? ['-sColorConversionStrategy=Gray', '-sProcessColorModel=DeviceGray']
    : targetColorSpace === 'RGB'
      ? ['-sColorConversionStrategy=RGB', '-sProcessColorModel=DeviceRGB']
      : ['-sColorConversionStrategy=CMYK', '-dProcessColorModel=/DeviceCMYK'];
  const defaultProfileFlag = targetColorSpace === 'Gray'
    ? `-sDefaultGrayProfile=${safeOutputIccPath}`
    : targetColorSpace === 'RGB'
      ? `-sDefaultRGBProfile=${safeOutputIccPath}`
      : `-sDefaultCMYKProfile=${safeOutputIccPath}`;
  return [
    '-q',
    '-dSAFER',
    '-dBATCH',
    '-dNOPAUSE',
    '-sDEVICE=pdfwrite',
    ...(isPdfInput ? ['-dFirstPage=1', '-dLastPage=1'] : ['-dEPSCrop']),
    '-dCompatibilityLevel=1.6',
    ...conversionFlags,
    `--permit-file-read=${safeOutputIccPath}`,
    `-sOutputICCProfile=${safeOutputIccPath}`,
    defaultProfileFlag,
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
    `-dPassThroughJPXImages=${preserveJpx ? 'true' : 'false'}`,
    ...(preserveJpx ? ['-dMaxInlineImageSize=0'] : []),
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
 * @param options - Raster conversion paths, DPI, and optional input/output ICC profile arguments.
 * @returns Array of `magick` argument lists to execute sequentially.
 * @throws This function does not throw.
 */
const assembleRasterPdfx4Steps = (options: {
  safeInputPath: string;
  safeOutputPath: string;
  dpi: number;
  stripIcc: boolean;
  safeInputIccPath?: string;
  safeOutputIccPath?: string;
  flattenAlpha?: boolean;
  preserveGray?: boolean;
  targetColorSpace?: 'CMYK' | 'Gray' | 'RGB';
}): ReadonlyArray<readonly [string, ...string[]]> => {
  const targetColorSpace = options.targetColorSpace ?? 'CMYK';
  const targetColorspaceName = targetColorSpace === 'Gray'
    ? 'Gray'
    : targetColorSpace === 'RGB'
      ? 'sRGB'
      : 'CMYK';
  const base: readonly [string, ...string[]] = [
    'magick',
    '-density',
    String(options.dpi),
    `${options.safeInputPath}[0]`,
    '-auto-orient',
    ...(options.flattenAlpha === true
      ? ['-background', 'white', '-alpha', 'remove', '-alpha', 'off']
      : []),
  ];
  const depthArgs = ['-depth', '8'];
  const tail = ['-compress', 'zip', options.safeOutputPath];
  if (options.safeOutputIccPath !== undefined) {
    return [[
      ...base,
      ...(options.safeInputIccPath !== undefined ? ['-profile', options.safeInputIccPath] : []),
      '-intent',
      'Relative',
      '-black-point-compensation',
      '-profile',
      options.safeOutputIccPath,
      '+profile',
      'icc,icm,xmp',
      ...depthArgs,
      ...tail,
    ]];
  }
  if (options.stripIcc) {
    return [[...base, '-colorspace', targetColorspaceName, '+profile', 'icc,icm,xmp', ...depthArgs, ...tail]];
  }
  const colorSpace = targetColorSpace === 'CMYK'
    ? (options.preserveGray === true ? 'Gray' : 'CMYK')
    : targetColorspaceName;
  return [[...base, '-colorspace', colorSpace, '+profile', 'xmp', ...depthArgs, ...tail]];
};

/**
 * Builds ImageMagick arguments for PDF/X-4 raster conversion.
 *
 * - `stripIcc` (profile equals OutputIntent): convert to CMYK and strip ICC/ICM/XMP.
 * - `colorConvert` (profile differs or untagged sRGB is assumed): optional
 *   `-profile inputIccPath` assignment followed by `-profile outputIccPath`
 *   conversion to the OutputIntent, then strip ICC/ICM/XMP.
 * - neither: unprofiled CMYK conversion (strips XMP only; no ICC profile is touched).
 *
 * XMP profiles are stripped in every branch so compressed object-level
 * `/Metadata` streams cannot leak into press-ready PDF/X output
 * (ISO 15930-7 §6.10.1).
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
  colorConvert?: { inputIccPath?: string; outputIccPath: string };
  profile?: 'pdfx4' | 'pdfx1a';
  flattenAlpha?: boolean;
  preserveGray?: boolean;
  targetColorSpace?: 'CMYK' | 'Gray' | 'RGB';
}): ReadonlyArray<readonly [string, ...string[]]> => {
  const safeInputPath = normalizeMagickPath(options.inputPath);
  const safeOutputPath = normalizeMagickPath(options.outputPath, { forbidPercent: true });
  const safeInputIccPath = options.colorConvert?.inputIccPath !== undefined
    ? normalizeMagickPath(options.colorConvert.inputIccPath)
    : undefined;
  const safeOutputIccPath = options.colorConvert !== undefined
    ? normalizeMagickPath(options.colorConvert.outputIccPath)
    : undefined;
  return assembleRasterPdfx4Steps({
    safeInputPath,
    safeOutputPath,
    dpi: options.dpi,
    stripIcc: options.stripIcc,
    ...(safeInputIccPath !== undefined && { safeInputIccPath }),
    ...(safeOutputIccPath !== undefined && { safeOutputIccPath }),
    flattenAlpha: options.flattenAlpha ?? (options.profile === 'pdfx1a'),
    preserveGray: options.preserveGray === true,
    ...(options.targetColorSpace !== undefined && { targetColorSpace: options.targetColorSpace }),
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
/**
 * Checks whether a file begins with a PDF header (`%PDF-`) within its first
 * 1024 bytes (ISO 32000-1 Implementation Notes §3.4.1).
 *
 * Used to detect PDF-compatible Adobe Illustrator (`.ai`) artwork so it is
 * routed through AD-7 RGB inspection and Ghostscript normalization instead of
 * ImageMagick rasterization.
 *
 * @param filePath - Path to the candidate file.
 * @returns True when a `%PDF-` magic header is found within the first 1024 bytes.
 * @throws This function does not throw.
 */
export const isPdfCompatibleFile = async (filePath: string): Promise<boolean> => {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, 'r');
    const header = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return header.subarray(0, bytesRead).includes('%PDF-');
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
};

/**
 * Checks whether an input artwork path should be handled by Ghostscript as
 * EPS/PDF (including PDF-compatible `.ai` files).
 */
const isGhostscriptArtwork = async (
  inputPath: string,
): Promise<{ isGs: boolean; isPdfLike: boolean; isLegacyAi: boolean }> => {
  const ext = path.extname(inputPath).toLowerCase();
  if (ext === '.eps') return { isGs: true, isPdfLike: false, isLegacyAi: false };
  if (ext === '.pdf') return { isGs: true, isPdfLike: true, isLegacyAi: false };
  if (ext === '.ps') return { isGs: true, isPdfLike: false, isLegacyAi: false };
  if (ext === '.ai') {
    if (await isPdfCompatibleFile(inputPath)) {
      return { isGs: true, isPdfLike: true, isLegacyAi: false };
    }
    return { isGs: true, isPdfLike: false, isLegacyAi: true };
  }
  return { isGs: false, isPdfLike: false, isLegacyAi: false };
};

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
  const targetColorSpace = pdfx4?.targetColorSpace ?? 'CMYK';
  if (pdfx4 !== undefined) {
    const info = inspectIccProfile(pdfx4.outputIntentIccProfile);
    const expectedIccColorSpace = targetColorSpace === 'Gray'
      ? 'GRAY'
      : targetColorSpace === 'RGB'
        ? 'RGB '
        : 'CMYK';
    if (!info.isPdfx4OutputProfile || info.colorSpace !== expectedIccColorSpace) {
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
    if (pdfx4.srgbIccProfile !== undefined) {
      let srgbInfo: ReturnType<typeof inspectIccProfile>;
      try {
        srgbInfo = inspectIccProfile(pdfx4.srgbIccProfile, { allowNewerVersion: true });
      } catch (error) {
        throw new Error(
          `Invalid custom sRGB ICC profile for ${inputPath}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      if (srgbInfo.colorSpace !== 'RGB ') {
        throw new Error(
          `Invalid custom sRGB ICC profile for ${inputPath}: expected colour space RGB, got ${srgbInfo.colorSpace}`,
        );
      }
    }
  }

  const gsKind = await isGhostscriptArtwork(inputPath);
  if (pdfx4 !== undefined && gsKind.isLegacyAi) {
    if (pdfx4.rejectLegacyAi === true) {
      throw new Error('R-ARTWORK-LEGACY-AI: Legacy non-PDF .ai artwork is rejected in PDF/X mode');
    }
    logger.warn('Legacy non-PDF .ai artwork converted with Ghostscript to preserve vector, font, and spot colours', {
      code: 'R-ARTWORK-LEGACY-AI',
      inputPath,
    });
  }
  if (gsKind.isGs) {
    const safeGsInputPath = assertSafeGsInputPath(inputPath);
    const safeGsOutputPath = assertSafeGsOutputPath(outputPath);
    let succeeded = false;
    try {
      if (pdfx4 === undefined) {
        const gsArgs = [
          '-dSAFER',
          ...(gsKind.isPdfLike ? ['-dFirstPage=1', '-dLastPage=1'] : ['-dEPSCrop']),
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
          isPdfLike: gsKind.isPdfLike,
          ...(pdfx4.spotColorPolicy !== undefined && { spotColorPolicy: pdfx4.spotColorPolicy }),
          ...(pdfx4.profile !== undefined && { profile: pdfx4.profile }),
          ...(pdfx4.jpxPolicy !== undefined && { jpxPolicy: pdfx4.jpxPolicy }),
          ...(targetColorSpace !== 'CMYK' && { targetColorSpace }),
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
        '-auto-orient',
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
      let colorspaceOutput = '';
      let frameCount = 1;
      try {
        const { stdout } = await execFileAsync(
          'magick',
          ['identify', '-format', PRIMARY_IDENTIFY_FORMAT, `${safeInputPath}[0]`],
          IMAGING_EXEC_OPTIONS,
        );
        const lines = stdout.split(/\r?\n/);
        profilesOutput = lines[0] ?? '';
        colorspaceOutput = (lines[1] ?? '').trim();
      } catch (error) {
        throw new Error(
          `${inputPath}: ${COLOR_UNDETERMINED_CODE}: failed to inspect embedded ICC profiles (${error instanceof Error ? error.message : String(error)})`,
          { cause: error },
        );
      }
      if (ext !== '.psd' && MULTIFRAME_CAPABLE_EXTENSIONS.has(ext)) {
        try {
          const { stdout: frameStdout } = await execFileAsync(
            'magick',
            ['identify', '-ping', '-format', FRAME_COUNT_IDENTIFY_FORMAT, safeInputPath],
            IMAGING_EXEC_OPTIONS,
          );
          const firstLine = frameStdout.split(/\r?\n/)[0]?.trim() ?? '';
          const parsedFrameCount = Number.parseInt(firstLine, 10);
          if (Number.isFinite(parsedFrameCount) && parsedFrameCount > 0) {
            frameCount = parsedFrameCount;
          }
        } catch (error) {
          logger.warn('Failed to inspect raster frame count; assuming single frame', {
            inputPath,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (frameCount > 1 && ext !== '.psd') {
        logger.warn('Multi-frame raster image detected; only first frame [0] will be embedded', {
          inputPath,
          frameCount,
          extension: ext,
        });
      }

      let stripIcc = false;
      let colorConvert: { inputIccPath?: string; outputIccPath: string } | undefined;
      let preserveGray = false;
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
          // Source raster ICC profiles are color-converted and stripped (`+profile icc,icm,xmp`)
          // so they never enter the output PDF/X-4. Allow ICC v4.x > 4.2 (e.g. colord sRGB v4.4).
          inspectIccProfile(iccBytes, { allowNewerVersion: true });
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
      } else if (/^s?rgb$/i.test(colorspaceOutput)) {
        if (pdfx4.assumeSrgbForUntaggedRgb === true) {
          await fs.writeFile(inputIccPath, pdfx4.srgbIccProfile ?? getStandardSrgbIccProfile());
          await fs.writeFile(outputIccPath, pdfx4.outputIntentIccProfile);
          colorConvert = { inputIccPath, outputIccPath };
          logger.warn(
            `Unprofiled RGB raster image detected; assigning standard sRGB ICC profile and converting to OutputIntent ${targetColorSpace}`,
            {
              code: 'R-ARTWORK-UNTAGGED-RGB',
              inputPath,
              colorspace: colorspaceOutput,
              assumeSrgbForUntaggedRgb: true,
            },
          );
        } else {
          logger.warn(
            `Unprofiled RGB raster image detected; falling back to naive -colorspace ${targetColorSpace === 'RGB' ? 'sRGB' : targetColorSpace} which may cause significant color shifts (embed an ICC profile in the source image for accurate PDF/X-4 conversion)`,
            {
              code: 'R-ARTWORK-UNTAGGED-RGB',
              inputPath,
              colorspace: colorspaceOutput,
              assumeSrgbForUntaggedRgb: pdfx4.assumeSrgbForUntaggedRgb ?? false,
            },
          );
        }
      } else if (/^gray(scale)?$/i.test(colorspaceOutput)) {
        preserveGray = true;
        logger.debug('Unprofiled grayscale raster image detected; preserving DeviceGray K channel', {
          inputPath,
          colorspace: colorspaceOutput,
        });
      } else {
        logger.debug('Raster image has no embedded ICC profile; converting to target OutputIntent colour space', {
          inputPath,
          colorspace: colorspaceOutput,
          targetColorSpace,
        });
      }

      const steps = assembleRasterPdfx4Steps({
        safeInputPath,
        safeOutputPath,
        dpi: originalDpi,
        stripIcc,
        flattenAlpha: pdfx4.profile === 'pdfx1a',
        preserveGray,
        ...(targetColorSpace !== 'CMYK' && { targetColorSpace }),
        ...(colorConvert !== undefined && {
          safeOutputIccPath: colorConvert.outputIccPath,
          ...(colorConvert.inputIccPath !== undefined && {
            safeInputIccPath: colorConvert.inputIccPath,
          }),
        }),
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
