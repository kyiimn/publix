/**
 * Ghostscript runtime binary resolution and minimum version guard for PDF/X
 * ICC colour conversion.
 *
 * Ghostscript 10.00.0 (shipped in Debian 12 / Ubuntu 22.04) ignores
 * `-sOutputICCProfile` in `pdfwrite` `-sColorConversionStrategy=CMYK` mode and
 * double-converts `DeviceCMYK` alternates when flattening spots, silently
 * shifting CMYK values by 8–20%. PDF/X Ghostscript conversion therefore
 * requires Ghostscript >= 10.02.0 (measured on 10.08.1).
 *
 * @module lib/gs-runtime
 */

import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { IMAGING_EXEC_OPTIONS } from './magick-cli.js';

const execFileAsync = promisify(execFile);

/** Parsed Ghostscript semantic version tuple (`major.minor.patch`). */
export type GsVersion = {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly raw: string;
};

/**
 * Minimum Ghostscript version required for PDF/X `pdfwrite` OutputIntent ICC
 * colour conversion (`-sOutputICCProfile` + `-sColorConversionStrategy=CMYK`).
 */
export const MIN_PDFX_GS_VERSION: Readonly<{ major: number; minor: number; patch: number }> =
  Object.freeze({
    major: 10,
    minor: 2,
    patch: 0,
  });

/** Machine-readable error code thrown when Ghostscript is too old for PDF/X ICC conversion. */
export const GS_VERSION_UNSUPPORTED_CODE = 'R-ARTWORK-GS-VERSION-UNSUPPORTED';

const gsVersionCache = new Map<string, Promise<GsVersion | null>>();

/**
 * Resolves the Ghostscript executable name/path, honoring `process.env.GS_BIN`
 * when set and non-empty.
 *
 * @returns Executable path or `'gs'`.
 * @throws This function does not throw.
 */
export const resolveGsBin = (): string => {
  const configured = process.env.GS_BIN?.trim();
  return configured !== undefined && configured.length > 0 ? configured : 'gs';
};

/**
 * Parses `gs --version` output (e.g. `'10.00.0'`, `'10.08.1'`, `'9.56.1'`).
 *
 * @param output - Raw stdout from `gs --version`.
 * @returns Parsed {@link GsVersion}, or `null` when unparseable.
 * @throws This function does not throw.
 */
export const parseGsVersion = (output: string): GsVersion | null => {
  const trimmed = output.trim();
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(trimmed);
  if (match === null) return null;
  const major = Number.parseInt(match[1] ?? '', 10);
  const minor = Number.parseInt(match[2] ?? '', 10);
  const patch = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  return { major, minor, patch, raw: trimmed };
};

/**
 * Compares a parsed Ghostscript version against a minimum `{ major, minor, patch }`.
 *
 * @param version - Detected version.
 * @param min - Minimum required version tuple.
 * @returns True when `version >= min`.
 * @throws This function does not throw.
 */
export const isGsVersionAtLeast = (
  version: Readonly<{ major: number; minor: number; patch: number }>,
  min: Readonly<{ major: number; minor: number; patch: number }>,
): boolean => {
  if (version.major !== min.major) return version.major > min.major;
  if (version.minor !== min.minor) return version.minor > min.minor;
  return version.patch >= min.patch;
};

/**
 * Detects and caches the Ghostscript version for a given binary path.
 *
 * @param gsBin - Optional executable path (defaults to {@link resolveGsBin}).
 * @returns Parsed {@link GsVersion}, or `null` if `--version` output cannot be parsed.
 * @throws {Error} When executing Ghostscript fails (e.g. `ENOENT`).
 */
export const detectGsVersion = (gsBin: string = resolveGsBin()): Promise<GsVersion | null> => {
  const cached = gsVersionCache.get(gsBin);
  if (cached !== undefined) return cached;
  const pending = execFileAsync(gsBin, ['--version'], {
    ...IMAGING_EXEC_OPTIONS,
    timeout: Math.min(IMAGING_EXEC_OPTIONS.timeout, 10_000),
  })
    .then(({ stdout }) => parseGsVersion(stdout))
    .catch((error: unknown) => {
      gsVersionCache.delete(gsBin);
      throw error;
    });
  gsVersionCache.set(gsBin, pending);
  return pending;
};

/**
 * Synchronously detects the Ghostscript version for a binary path. Used by
 * Vitest suite gating where top-level test registration is synchronous.
 *
 * @param gsBin - Executable path (defaults to {@link resolveGsBin}).
 * @returns Parsed version, or `null` when missing/unparseable.
 * @throws This function does not throw.
 */
export const detectGsVersionSync = (gsBin: string = resolveGsBin()): GsVersion | null => {
  try {
    const stdout = execFileSync(gsBin, ['--version'], {
      ...IMAGING_EXEC_OPTIONS,
      encoding: 'utf8',
      timeout: Math.min(IMAGING_EXEC_OPTIONS.timeout, 10_000),
    });
    return parseGsVersion(stdout);
  } catch {
    return null;
  }
};

/**
 * Clears the cached Ghostscript version table (for tests).
 *
 * @throws This function does not throw.
 */
export const resetGsVersionCache = (): void => {
  gsVersionCache.clear();
};

/**
 * Verifies that the active Ghostscript binary meets {@link MIN_PDFX_GS_VERSION}
 * for PDF/X ICC conversion (`pdfwrite` `-sOutputICCProfile`).
 *
 * @param gsBin - Optional executable path (defaults to {@link resolveGsBin}).
 * @returns The validated {@link GsVersion}.
 * @throws {Error} With {@link GS_VERSION_UNSUPPORTED_CODE} when Ghostscript is
 *   older than `10.02.0` or reports an unparseable version string.
 */
export const assertSupportedPdfxGsVersion = async (
  gsBin: string = resolveGsBin(),
): Promise<GsVersion> => {
  const version = await detectGsVersion(gsBin);
  const minLabel = `${MIN_PDFX_GS_VERSION.major}.${String(MIN_PDFX_GS_VERSION.minor).padStart(2, '0')}.${MIN_PDFX_GS_VERSION.patch}`;
  if (version === null) {
    throw new Error(
      `${GS_VERSION_UNSUPPORTED_CODE}: Unable to parse Ghostscript version from "${gsBin} --version"; PDF/X ICC conversion requires Ghostscript >= ${minLabel} (override via GS_BIN)`,
    );
  }
  if (!isGsVersionAtLeast(version, MIN_PDFX_GS_VERSION)) {
    throw new Error(
      `${GS_VERSION_UNSUPPORTED_CODE}: Ghostscript ${version.raw} ("${gsBin}") does not honour -sOutputICCProfile in pdfwrite CMYK mode; upgrade to Ghostscript >= ${minLabel} (tested on 10.08.1) or set GS_BIN`,
    );
  }
  return version;
};
