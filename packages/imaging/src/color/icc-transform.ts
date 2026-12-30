/**
 * ICC profile based Lab (D50) ↔ CMYK batch conversion.
 *
 * Converts colors through ImageMagick's LittleCMS-backed `-profile` pipeline
 * using one subprocess call per batch of uncached colors after the initial
 * Lab channel probe. There is no simplified mathematical fallback: an invalid profile, missing `magick`
 * binary, or failed conversion always throws {@link IccTransformError}.
 *
 * @module color/icc-transform
 */

import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { cmykPercentToByte, createLogger, getTempDir, quietUnlinkAsync } from '@publix/core';
import type { CMYKColor, LabColor } from '@publix/core';
import { IMAGING_EXEC_OPTIONS, normalizeMagickPath } from '../lib/index.js';
import { getStandardSrgbIccProfile } from '../icc/srgb-profile.js';
import { getIccProfileId, inspectIccProfile, type IccProfileInfo } from './icc-profile.js';

const logger = createLogger('IccTransform');

/** Rendering intents accepted by the ICC transform helpers. */
export type IccTransformIntent = 'relative' | 'perceptual' | 'absolute' | 'saturation';

/** Options accepted by the ICC transform helpers. */
export type IccTransformOptions = {
  /** Rendering intent forwarded to LittleCMS via ImageMagick `-intent`. Default `'relative'`. */
  intent?: IccTransformIntent;
  /**
   * Apply ICC black point compensation (`-black-point-compensation`).
   * Defaults to `true` across all single-colour and plane ICC transforms
   * (matching LittleCMS2 / Adobe DTP defaults).
   */
  blackPointCompensation?: boolean;
  /**
   * Embedded RGB source ICC profile bytes for
   * {@link transformRgbPlanesToCmykWithIcc}. When omitted, the standard sRGB
   * profile is used.
   */
  sourceIccProfile?: Uint8Array;
};

/** Machine-readable {@link IccTransformError} codes. */
export type IccTransformErrorCode =
  | 'ICC_READ_FAILED'
  | 'ICC_PATH_INVALID'
  | 'INVALID_ICC_PROFILE'
  | 'INVALID_INTENT'
  | 'INVALID_INPUT'
  | 'TEMP_FILE_FAILED'
  | 'MAGICK_NOT_FOUND'
  | 'MAGICK_FAILED'
  | 'INVALID_OUTPUT';

/**
 * Explicit error thrown for every ICC transform failure path.
 *
 * @param message - Human-readable failure description.
 * @param options - Error code, associated profile path, and optional underlying cause.
 * @throws This class constructor does not throw.
 *
 * @example
 * ```ts
 * throw new IccTransformError('Invalid ICC profile', {
 *   code: 'INVALID_ICC_PROFILE',
 *   profilePath,
 * });
 * ```
 */
export class IccTransformError extends Error {
  /** Machine-readable failure category. */
  readonly code: IccTransformErrorCode;
  /** ICC profile path supplied by the caller. */
  readonly profilePath: string;

  /**
   * Creates an ICC transform error.
   *
   * @param message - Human-readable failure description.
   * @param options - Error code, associated profile path, and optional underlying cause.
   * @returns Instance of IccTransformError.
   * @throws This constructor does not throw.
   */
  constructor(
    message: string,
    options: { code: IccTransformErrorCode; profilePath: string; cause?: unknown },
  ) {
    super(message);
    this.name = 'IccTransformError';
    this.code = options.code;
    this.profilePath = options.profilePath;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

/** Maximum number of cached conversion results per direction. */
const MAX_CACHE_ENTRIES = 10_000;

/** Mapping from API intent names to ImageMagick `-intent` argument values. */
const INTENT_TO_MAGICK_INTENT: Readonly<Record<IccTransformIntent, string>> = {
  relative: 'Relative',
  perceptual: 'Perceptual',
  absolute: 'Absolute',
  saturation: 'Saturation',
};

const QUANTUM_MAX = 65535;
/** 0–255 to 16-bit quantum scale (65535 / 255) for CMYK 8-bit byte channels. */
const CMYK_BYTE_TO_QUANTUM_SCALE = 257;
const BYTES_PER_QUANTUM = 2;
const LAB_CHROMA_SCALE = 255;
const LAB_FLOAT_PIXEL_BYTES = 3 * Float32Array.BYTES_PER_ELEMENT;
const LAB_Q16_PIXEL_BYTES = 3 * BYTES_PER_QUANTUM;
const LAB_FLOAT_RAW_ARGS = ['-define', 'quantum:format=floating-point', '-depth', '32', '-endian', 'MSB'] as const;
const LAB_Q16_RAW_ARGS = ['-depth', '16', '-endian', 'MSB'] as const;
const LAB_FLOAT_RAW_OUTPUT_ARGS = ['-set', 'colorspace', 'RGB', ...LAB_FLOAT_RAW_ARGS, 'rgb:-'] as const;
const LAB_Q16_RAW_OUTPUT_ARGS = ['-set', 'colorspace', 'RGB', ...LAB_Q16_RAW_ARGS, 'rgb:-'] as const;
const ICC_HIGH_RES = 'profile:highres-transform=true';

type LabChromaOffset = 0 | 0.5;

/** Lab raw transport mode selected from the actual ImageMagick build. */
export type MagickLabTransportMode = 'hdri-float' | 'q16-integer';

/** Detected ImageMagick build capabilities used by the ICC bridge. */
export interface MagickBuildInfo {
  readonly majorVersion: number | null;
  readonly minorVersion: number | null;
  readonly patchVersion: number | null;
  readonly quantumDepth: number | null;
  readonly isHdri: boolean;
  readonly transportMode: MagickLabTransportMode;
}

/** Parsed `magick -version` facts driving Lab raw transport selection. */
export const parseMagickVersionInfo = (versionOutput: string): MagickBuildInfo => {
  const versionMatch = /Version:\s+ImageMagick\s+(\d+)\.(\d+)\.(\d+)/i.exec(versionOutput);
  const quantumMatch = /\bQ(\d+)(?:-HDRI)?\b/i.exec(versionOutput);
  const isHdri =
    /\bQ\d+-HDRI\b/i.test(versionOutput) ||
    /^Features:[^\r\n]*\bHDRI\b/im.test(versionOutput);
  return {
    majorVersion: versionMatch?.[1] !== undefined ? Number(versionMatch[1]) : null,
    minorVersion: versionMatch?.[2] !== undefined ? Number(versionMatch[2]) : null,
    patchVersion: versionMatch?.[3] !== undefined ? Number(versionMatch[3]) : null,
    quantumDepth: quantumMatch?.[1] !== undefined ? Number(quantumMatch[1]) : null,
    isHdri,
    transportMode: isHdri ? 'hdri-float' : 'q16-integer',
  };
};

/**
 * Rejects unsupported ImageMagick 6 non-HDRI builds before running the Lab
 * raw-transport probe.
 *
 * @param build - Parsed `magick -version` metadata.
 * @param profilePath - ICC profile path for error diagnostics.
 * @throws {IccTransformError} `MAGICK_FAILED` when `majorVersion < 7` and `!isHdri`.
 */
export const assertSupportedLabMagickBuild = (
  build: MagickBuildInfo,
  profilePath: string,
): void => {
  if (build.majorVersion !== null && build.majorVersion < 7 && !build.isHdri) {
    throw new IccTransformError(
      `Unsupported ImageMagick ${build.majorVersion} non-HDRI build for Lab ICC transport (requires ImageMagick 7+ or HDRI)`,
      { code: 'MAGICK_FAILED', profilePath },
    );
  }
};

/** Lab raw transport configuration established once per process. */
export interface LabTransportConfig {
  readonly mode: MagickLabTransportMode;
  readonly chromaOffset: LabChromaOffset;
}

const CMYK_CHANNELS = 4;

/**
 * Standard D50 Lab identity ICC profile (LittleCMS `cmsCreateLab4Profile`,
 * 428 bytes, MIT-licensed LittleCMS output) used as ImageMagick's explicit
 * Lab source/destination profile so `-profile` performs a real LittleCMS
 * transform instead of attaching a profile without conversion.
 */
const LAB_IDENTITY_ICC_PROFILE_BASE64 =
  'AAABrGxjbXMEQAAAYWJzdExhYiBMYWIgB+oADAAcAAkANwAQYWNzcEFQUEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1sY21zAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEZGVzYwAAALQAAABGY3BydAAAAPwAAABMd3RwdAAAAUgAAAAUQTJCMAAAAVwAAABQbWx1YwAAAAAAAAABAAAADGVuVVMAAAAqAAAAHABMAGEAYgAgAGkAZABlAG4AdABpAHQAeQAgAGIAdQBpAGwAdAAtAGkAbgAAbWx1YwAAAAAAAAABAAAADGVuVVMAAAAwAAAAHABOAG8AIABjAG8AcAB5AHIAaQBnAGgAdAAsACAAdQBzAGUAIABmAHIAZQBlAGwAeVhZWiAAAAAAAAD21gABAAAAANMtbUFCIAAAAAADAwAAAAAAIAAAAAAAAAAAAAAAAAAAAABwYXJhAAAAAAAAAAAAAQAAcGFyYQAAAAAAAAAAAAEAAHBhcmEAAAAAAAAAAAABAAA=';

const LAB_IDENTITY_ICC_PROFILE = new Uint8Array(
  Buffer.from(LAB_IDENTITY_ICC_PROFILE_BASE64, 'base64'),
);

/** FIFO caches keyed by profile ID, intent and input channels. */
const labToCmykCache = new Map<string, CMYKColor>();
const cmykToLabCache = new Map<string, LabColor>();

/**
 * Clamps a numeric value to the inclusive [min, max] interval.
 *
 * @param value - Input value.
 * @param min - Inclusive lower bound.
 * @param max - Inclusive upper bound.
 * @returns Clamped value.
 * @throws This function does not throw.
 */
const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/**
 * Writes a 16-bit big-endian unsigned integer into a byte buffer.
 *
 * @param buffer - Destination buffer.
 * @param offset - Byte offset to write at.
 * @param value - Unsigned 16-bit value.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const writeUint16BE = (buffer: Uint8Array, offset: number, value: number): void => {
  buffer[offset] = (value >> 8) & 0xff;
  buffer[offset + 1] = value & 0xff;
};

/**
 * Reads a 16-bit big-endian unsigned integer from a byte buffer.
 *
 * @param buffer - Source buffer.
 * @param offset - Byte offset to read from.
 * @returns Unsigned 16-bit value.
 * @throws This function does not throw.
 */
const readUint16BE = (buffer: Uint8Array, offset: number): number =>
  ((buffer[offset] ?? 0) << 8) | (buffer[offset + 1] ?? 0);

const assertValidOptionsObject = (
  options: unknown,
  profilePath: string,
): options is IccTransformOptions | undefined | null => {
  if (options === undefined || options === null) return true;
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw new IccTransformError(
      `Invalid ICC transform options: expected plain object, got ${Array.isArray(options) ? 'array' : typeof options}`,
      { code: 'INVALID_INPUT', profilePath },
    );
  }
  const proto: unknown = Object.getPrototypeOf(options);
  if (proto !== Object.prototype && proto !== null) {
    throw new IccTransformError(
      'Invalid ICC transform options: expected plain object',
      { code: 'INVALID_INPUT', profilePath },
    );
  }
  return true;
};

/**
 * Resolves and validates the requested rendering intent.
 *
 * @param options - Optional caller options.
 * @param profilePath - ICC profile path used in error diagnostics.
 * @returns Normalized intent name and ImageMagick `-intent` argument.
 * @throws {IccTransformError} When an unsupported intent is supplied at runtime.
 */
const resolveIntent = (
  options: IccTransformOptions | undefined,
  profilePath: string,
): { intent: IccTransformIntent; magickIntent: string } => {
  assertValidOptionsObject(options, profilePath);
  const intent = options?.intent ?? 'relative';
  const magickIntent =
    typeof intent === 'string' &&
    Object.prototype.hasOwnProperty.call(INTENT_TO_MAGICK_INTENT, intent)
      ? INTENT_TO_MAGICK_INTENT[intent as IccTransformIntent]
      : undefined;
  if (magickIntent === undefined) {
    throw new IccTransformError(`Unsupported ICC rendering intent: ${String(intent)}`, {
      code: 'INVALID_INTENT',
      profilePath,
    });
  }
  return { intent: intent as IccTransformIntent, magickIntent };
};

/**
 * Resolves and validates the ICC black-point compensation flag.
 *
 * @param options - Optional caller options.
 * @param profilePath - ICC profile path used in error diagnostics.
 * @returns `true` when BPC should be enabled (default), `false` when disabled.
 * @throws {IccTransformError} `INVALID_INPUT` when `blackPointCompensation` is provided with a non-boolean value.
 */
const resolveBpcFlag = (
  options: IccTransformOptions | undefined,
  profilePath: string,
): boolean => {
  assertValidOptionsObject(options, profilePath);
  if (options == null) {
    return true;
  }
  const bpc: unknown = options.blackPointCompensation;
  if (bpc === undefined) {
    return true;
  }
  if (typeof bpc !== 'boolean') {
    throw new IccTransformError(
      `Invalid blackPointCompensation option: expected boolean, got ${typeof bpc} (${String(bpc)})`,
      { code: 'INVALID_INPUT', profilePath },
    );
  }
  return bpc;
};

/**
 * Formats the explicit ImageMagick BPC CLI argument for both enabled and disabled states.
 *
 * @param useBpc - Whether black-point compensation is enabled
 * @returns `-black-point-compensation` or `+black-point-compensation`
 * @throws This function does not throw
 */
const formatMagickBpcArg = (useBpc: boolean): string =>
  useBpc ? '-black-point-compensation' : '+black-point-compensation';

/**
 * Reads and pre-validates the destination CMYK `prtr` ICC profile.
 *
 * @param iccProfilePath - Path to the ICC profile file.
 * @returns Normalized path safe for ImageMagick and the ICC Profile ID.
 * @throws {IccTransformError} When the file cannot be read, is malformed, or is not a CMYK `prtr` profile.
 */
const loadCmykProfile = async (iccProfilePath: string): Promise<{ safePath: string; profileId: string }> => {
  let safePath: string;
  try {
    safePath = normalizeMagickPath(iccProfilePath);
  } catch (error) {
    throw new IccTransformError(
      `Invalid ICC profile path "${iccProfilePath}": ${errorMessage(error)}`,
      { code: 'ICC_PATH_INVALID', profilePath: iccProfilePath, cause: error },
    );
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await fs.readFile(safePath));
  } catch (error) {
    throw new IccTransformError(
      `Failed to read ICC profile "${iccProfilePath}": ${errorMessage(error)}`,
      { code: 'ICC_READ_FAILED', profilePath: iccProfilePath, cause: error },
    );
  }

  let info: IccProfileInfo;
  try {
    info = inspectIccProfile(bytes);
  } catch (error) {
    throw new IccTransformError(
      `Invalid ICC profile "${iccProfilePath}": ${errorMessage(error)}`,
      { code: 'INVALID_ICC_PROFILE', profilePath: iccProfilePath, cause: error },
    );
  }

  if (!info.isPdfx4CmykOutputProfile) {
    throw new IccTransformError(
      `ICC profile "${iccProfilePath}" must be a CMYK prtr output profile (got ${info.deviceClass}/${info.colorSpace})`,
      { code: 'INVALID_ICC_PROFILE', profilePath: iccProfilePath },
    );
  }

  let profileId: string;
  try {
    profileId = getIccProfileId(bytes);
  } catch (error) {
    throw new IccTransformError(
      `Failed to compute ICC Profile ID for "${iccProfilePath}": ${errorMessage(error)}`,
      { code: 'INVALID_ICC_PROFILE', profilePath: iccProfilePath, cause: error },
    );
  }

  return { safePath, profileId };
};

const formatSyncExecErrorDetail = (error: unknown): string => {
  const rawStderr = (error as { stderr?: Buffer | string } | null)?.stderr;
  const stderr =
    rawStderr instanceof Buffer
      ? rawStderr.toString('utf8').trim()
      : typeof rawStderr === 'string'
        ? rawStderr.trim()
        : '';
  return stderr.length > 0 ? stderr : errorMessage(error);
};

/**
 * Extracts a human-readable message from an unknown error value.
 *
 * @param error - Unknown caught value.
 * @returns Error message or string representation.
 * @throws This function does not throw.
 */
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const normalizeZeroKeyPart = (scaled: number): number => (scaled === 0 ? 0 : scaled);

/**
 * Builds the cache key for Lab→CMYK entries using rounded micro-unit coordinates
 * `(profileId, intent, bpc1|bpc0, round(L*1e6), round(a*1e6), round(b*1e6))`
 * with `-0` normalized to `0`.
 *
 * @param profileId - ICC Profile ID.
 * @param intent - Normalized rendering intent.
 * @param bpc - Whether black-point compensation is enabled.
 * @param lab - Input Lab color.
 * @returns Cache key.
 * @throws This function does not throw.
 */
const buildLabCacheKey = (
  profileId: string,
  intent: IccTransformIntent,
  bpc: boolean,
  lab: LabColor,
): string => {
  const l = normalizeZeroKeyPart(Math.round(lab.l * 1e6));
  const a = normalizeZeroKeyPart(Math.round(lab.a * 1e6));
  const b = normalizeZeroKeyPart(Math.round(lab.b * 1e6));
  return `${profileId}|${intent}|${bpc ? 'bpc1' : 'bpc0'}|${l}|${a}|${b}`;
};

/**
 * Resolves the temporary directory synchronously using `PUBLIX_TEMP_DIR` or `os.tmpdir()`.
 */
const getTempDirSync = (): string => {
  const env = process.env['PUBLIX_TEMP_DIR'];
  if (env !== undefined && env.length > 0) {
    const resolved = path.resolve(env);
    mkdirSync(resolved, { recursive: true, mode: 0o700 });
    return resolved;
  }
  return tmpdir();
};

/**
 * Builds the cache key for CMYK→Lab entries.
 *
 * @param profileId - ICC Profile ID.
 * @param intent - Normalized rendering intent.
 * @param bpc - Whether black-point compensation is enabled.
 * @param cmyk - Input CMYK color.
 * @returns Cache key.
 * @throws This function does not throw.
 */
/** @internal Exported for Patch 24.1 unit testing of quantized cache keys. */
export const buildCmykCacheKey = (
  profileId: string,
  intent: IccTransformIntent,
  bpc: boolean,
  cmyk: CMYKColor,
): string =>
  `${profileId}|${intent}|${bpc ? 'bpc1' : 'bpc0'}|${Math.round(cmyk.c * CMYK_BYTE_TO_QUANTUM_SCALE)}|${Math.round(cmyk.m * CMYK_BYTE_TO_QUANTUM_SCALE)}|${Math.round(cmyk.y * CMYK_BYTE_TO_QUANTUM_SCALE)}|${Math.round(cmyk.k * CMYK_BYTE_TO_QUANTUM_SCALE)}`;

/**
 * Inserts an entry into a bounded FIFO cache, evicting the oldest entry when full.
 *
 * @param cache - Target cache.
 * @param key - Cache key.
 * @param value - Conversion result to store.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
/** @internal Exported for Patch 24.1 unit testing of FIFO overwrite semantics. */
export const setCachedValue = <T>(cache: Map<string, T>, key: string, value: T): void => {
  if (!cache.has(key) && cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) {
      cache.delete(oldest.value);
    }
  }
  cache.set(key, value);
};

/**
 * ICC.1 §7.2.5 profile/device classes that provide a valid Device <-> PCS
 * transform for source RGB/GRAY color conversion. Excludes DeviceLink
 * (`link`), NamedColor (`nmcl`), and Abstract (`abst`) profiles.
 */
const VALID_SOURCE_ICC_DEVICE_CLASSES: ReadonlySet<string> = new Set([
  'mntr', // Display device
  'scnr', // Input device
  'prtr', // Output device
  'spac', // ColorSpace conversion (Device <-> PCS)
]);

/** Prefixes a verified profile path with `icc:` so extensionless files are recognized by ImageMagick. */
const toMagickIccArg = (profilePath: string): string =>
  profilePath.startsWith('icc:') ? profilePath : `icc:${profilePath}`;

/**
 * Validates that every Lab channel is finite.
 *
 * @param value - Lab color to validate.
 * @param index - Input array index for diagnostics.
 * @param profilePath - ICC profile path for diagnostics.
 * @returns Immutable snapshot with `-0` normalized to `+0`.
 * @throws {IccTransformError} When a channel is `NaN` or infinite.
 */
const snapshotAndValidateLab = (value: LabColor, index: number, profilePath: string): LabColor => {
  if (typeof value !== 'object' || value === null) {
    throw new IccTransformError(`Lab input at index ${index} must be a non-null object`, {
      code: 'INVALID_INPUT',
      profilePath,
    });
  }
  const l = value.l;
  const a = value.a;
  const b = value.b;
  if (!Number.isFinite(l) || !Number.isFinite(a) || !Number.isFinite(b)) {
    throw new IccTransformError(`Lab input at index ${index} contains a non-finite channel`, {
      code: 'INVALID_INPUT',
      profilePath,
    });
  }
  if (l < 0 || l > 100 || a < -128 || a > 127 || b < -128 || b > 127) {
    throw new IccTransformError(
      `Lab input at index ${index} is out of range (L* 0–100, a*/b* -128–127)`,
      {
        code: 'INVALID_INPUT',
        profilePath,
      },
    );
  }
  return {
    l: l === 0 ? 0 : l,
    a: a === 0 ? 0 : a,
    b: b === 0 ? 0 : b,
  };
};

/**
 * Validates that every CMYK channel is finite and within 0–255, reading each
 * channel property exactly once to prevent getter TOCTOU across async steps.
 *
 * @param value - CMYK color to validate and snapshot.
 * @param index - Input array index for diagnostics.
 * @param profilePath - ICC profile path for diagnostics.
 * @returns Immutable snapshot with `-0` normalized to `+0`.
 * @throws {IccTransformError} When a channel is `NaN`, infinite, or outside 0–255.
 */
const snapshotAndValidateCmyk = (
  value: CMYKColor,
  index: number,
  profilePath: string,
): CMYKColor => {
  if (typeof value !== 'object' || value === null) {
    throw new IccTransformError(`CMYK input at index ${index} must be a non-null object`, {
      code: 'INVALID_INPUT',
      profilePath,
    });
  }
  const c = value.c;
  const m = value.m;
  const y = value.y;
  const k = value.k;
  if (!Number.isFinite(c) || !Number.isFinite(m) || !Number.isFinite(y) || !Number.isFinite(k)) {
    throw new IccTransformError(`CMYK input at index ${index} contains a non-finite channel`, {
      code: 'INVALID_INPUT',
      profilePath,
    });
  }
  if (c < 0 || c > 255 || m < 0 || m > 255 || y < 0 || y > 255 || k < 0 || k > 255) {
    throw new IccTransformError(`CMYK input at index ${index} is out of range (0–255)`, {
      code: 'INVALID_INPUT',
      profilePath,
    });
  }
  return {
    c: c === 0 ? 0 : c,
    m: m === 0 ? 0 : m,
    y: y === 0 ? 0 : y,
    k: k === 0 ? 0 : k,
  };
};

/**
 * Snapshots a dense array in a single index-ordered pass without skipping
 * sparse holes (unlike `Array.prototype.map`). Sparse holes are passed as
 * `undefined` to `mapItem` so validators deterministically throw `INVALID_INPUT`.
 */
const snapshotDenseArray = <T, R>(
  items: readonly T[],
  mapItem: (item: T, index: number) => R,
): R[] => {
  const len = items.length;
  const out = new Array<R>(len);
  for (let index = 0; index < len; index += 1) {
    const item = Object.prototype.hasOwnProperty.call(items, index)
      ? items[index]
      : undefined;
    out[index] = mapItem(item as T, index);
  }
  return out;
};

/** Encodes one Lab pixel for ImageMagick's ICC bridge in the detected transport mode. */
const writeEncodedLabPixel = (
  view: DataView,
  offset: number,
  lab: LabColor,
  config: LabTransportConfig,
): void => {
  if (config.mode === 'hdri-float') {
    view.setFloat32(offset, clamp(lab.l, 0, 100) / 100);
    view.setFloat32(
      offset + 4,
      clamp(lab.a, -128, 127) / LAB_CHROMA_SCALE + config.chromaOffset,
    );
    view.setFloat32(
      offset + 8,
      clamp(lab.b, -128, 127) / LAB_CHROMA_SCALE + config.chromaOffset,
    );
    return;
  }
  const lNorm = clamp(lab.l, 0, 100) / 100;
  const aNorm = clamp(
    clamp(lab.a, -128, 127) / LAB_CHROMA_SCALE + config.chromaOffset,
    0,
    1,
  );
  const bNorm = clamp(
    clamp(lab.b, -128, 127) / LAB_CHROMA_SCALE + config.chromaOffset,
    0,
    1,
  );
  view.setUint16(
    offset,
    clamp(Math.round(lNorm * QUANTUM_MAX), 0, QUANTUM_MAX),
    false,
  );
  view.setUint16(
    offset + 2,
    clamp(Math.round(aNorm * QUANTUM_MAX), 0, QUANTUM_MAX),
    false,
  );
  view.setUint16(
    offset + 4,
    clamp(Math.round(bNorm * QUANTUM_MAX), 0, QUANTUM_MAX),
    false,
  );
};

/** Encodes Lab pixels into the raw transport layout of the detected ImageMagick build. */
export const encodeLabInput = (
  labs: readonly LabColor[],
  config: LabTransportConfig,
): Uint8Array => {
  const snapshots = snapshotDenseArray(labs, (lab, index) =>
    snapshotAndValidateLab(lab, index, '<encodeLabInput>'),
  );
  const pixelBytes =
    config.mode === 'hdri-float' ? LAB_FLOAT_PIXEL_BYTES : LAB_Q16_PIXEL_BYTES;
  const buffer = new Uint8Array(snapshots.length * pixelBytes);
  const view = new DataView(buffer.buffer);
  for (let index = 0; index < snapshots.length; index += 1) {
    writeEncodedLabPixel(view, index * pixelBytes, snapshots[index]!, config);
  }
  return buffer;
};

/**
 * Encodes CMYK byte colors into 16-bit raw CMYK quantum layout (byte × 257).
 *
 * @param cmyks - CMYK colors in 0–255 byte scale.
 * @returns Raw big-endian 16-bit buffer (`cmyks.length × 8` bytes).
 * @throws This function does not throw.
 */
const encodeCmykInput = (cmyks: readonly CMYKColor[]): Uint8Array => {
  const snapshots = snapshotDenseArray(cmyks, (cmyk, index) =>
    snapshotAndValidateCmyk(cmyk, index, '<encodeCmykInput>'),
  );
  const buffer = new Uint8Array(snapshots.length * CMYK_CHANNELS * BYTES_PER_QUANTUM);
  for (let index = 0; index < snapshots.length; index += 1) {
    const snapshot = snapshots[index]!;
    const offset = index * CMYK_CHANNELS * BYTES_PER_QUANTUM;
    const channels = [snapshot.c, snapshot.m, snapshot.y, snapshot.k];
    for (let channelIndex = 0; channelIndex < CMYK_CHANNELS; channelIndex += 1) {
      const quantum = clamp(
        Math.round(clamp(channels[channelIndex]!, 0, 255) * CMYK_BYTE_TO_QUANTUM_SCALE),
        0,
        QUANTUM_MAX,
      );
      writeUint16BE(buffer, offset + channelIndex * BYTES_PER_QUANTUM, quantum);
    }
  }
  return buffer;
};

/**
 * Decodes 16-bit raw CMYK output from ImageMagick into `CMYKColor` bytes.
 *
 * Uses the shared `@publix/core` `cmykPercentToByte` single source for the
 * percentage → byte conversion (exact for all 16-bit quanta).
 *
 * @param output - Raw big-endian 16-bit CMYK buffer.
 * @param count - Expected number of colors.
 * @param profilePath - ICC profile path for diagnostics.
 * @returns Decoded CMYK colors in 0–255 byte scale.
 * @throws {IccTransformError} When the output byte length does not match `count`.
 */
const decodeCmykOutput = (
  output: Uint8Array,
  count: number,
  profilePath: string,
): CMYKColor[] => {
  const expectedBytes = count * CMYK_CHANNELS * BYTES_PER_QUANTUM;
  if (output.byteLength !== expectedBytes) {
    throw new IccTransformError(
      `ImageMagick CMYK output size mismatch: expected ${expectedBytes} bytes, got ${output.byteLength}`,
      { code: 'INVALID_OUTPUT', profilePath },
    );
  }
  const result: CMYKColor[] = [];
  for (let index = 0; index < count; index++) {
    const offset = index * CMYK_CHANNELS * BYTES_PER_QUANTUM;
    const c = cmykPercentToByte((readUint16BE(output, offset) / QUANTUM_MAX) * 100);
    const m = cmykPercentToByte((readUint16BE(output, offset + 2) / QUANTUM_MAX) * 100);
    const y = cmykPercentToByte((readUint16BE(output, offset + 4) / QUANTUM_MAX) * 100);
    const k = cmykPercentToByte((readUint16BE(output, offset + 6) / QUANTUM_MAX) * 100);
    result.push({ c, m, y, k });
  }
  return result;
};

/** Decodes Lab samples from the ICC bridge before clamping to the public Lab range. */
export const decodeLabOutput = (
  output: Uint8Array,
  count: number,
  config: LabTransportConfig,
  profilePath: string,
): LabColor[] => {
  const pixelBytes =
    config.mode === 'hdri-float' ? LAB_FLOAT_PIXEL_BYTES : LAB_Q16_PIXEL_BYTES;
  const expectedBytes = count * pixelBytes;
  if (output.byteLength !== expectedBytes) {
    throw new IccTransformError(
      `ImageMagick Lab output size mismatch: expected ${expectedBytes} bytes, got ${output.byteLength}`,
      { code: 'INVALID_OUTPUT', profilePath },
    );
  }
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const result: LabColor[] = [];
  for (let index = 0; index < count; index++) {
    const offset = index * pixelBytes;
    let l: number;
    let a: number;
    let b: number;
    if (config.mode === 'hdri-float') {
      l = view.getFloat32(offset, false) * 100;
      a = (view.getFloat32(offset + 4, false) - config.chromaOffset) * LAB_CHROMA_SCALE;
      b = (view.getFloat32(offset + 8, false) - config.chromaOffset) * LAB_CHROMA_SCALE;
    } else {
      l = (view.getUint16(offset, false) / QUANTUM_MAX) * 100;
      a =
        (view.getUint16(offset + 2, false) / QUANTUM_MAX - config.chromaOffset) *
        LAB_CHROMA_SCALE;
      b =
        (view.getUint16(offset + 4, false) / QUANTUM_MAX - config.chromaOffset) *
        LAB_CHROMA_SCALE;
    }
    if (!Number.isFinite(l) || !Number.isFinite(a) || !Number.isFinite(b)) {
      throw new IccTransformError(`ImageMagick returned non-finite Lab channels at index ${index}`, {
        code: 'INVALID_OUTPUT',
        profilePath,
      });
    }
    result.push({ l: clamp(l, 0, 100), a: clamp(a, -128, 127), b: clamp(b, -128, 127) });
  }
  return result;
};

/**
 * Maximum pixels per single ImageMagick stdout batch.
 * 1 MiPx keeps 16-bit CMYK (8 MB), 16-bit Lab (6 MB), and HDRI float Lab (12 MB)
 * comfortably below `IMAGING_MAX_BUFFER_BYTES` (16 MB).
 */
const MAX_PIXELS_PER_MAGICK_CHUNK = 1_048_576;

const safeNormalizeMagickPath = (
  rawPath: string,
  profilePath: string,
  options?: { forbidPercent?: boolean },
): string => {
  try {
    return normalizeMagickPath(rawPath, options);
  } catch (error) {
    throw new IccTransformError(
      `Invalid ImageMagick path "${rawPath}": ${errorMessage(error)}`,
      { code: 'TEMP_FILE_FAILED', profilePath, cause: error },
    );
  }
};

/**
 * Runs `magick` with binary stdout capture and maps failures to {@link IccTransformError}.
 *
 * @param args - ImageMagick argument list.
 * @param profilePath - ICC profile path for diagnostics.
 * @returns Raw binary stdout buffer.
 * @throws {IccTransformError} `MAGICK_NOT_FOUND` when `magick` is missing, `MAGICK_FAILED` on non-zero exit.
 */
const execMagick = (args: readonly string[], profilePath: string): Promise<Buffer> =>
  new Promise<Buffer>((resolve, reject) => {
    execFile(
      'magick',
      args,
      { ...IMAGING_EXEC_OPTIONS, encoding: 'buffer' },
      (error, stdout, stderr) => {
        if (error !== null) {
          const errorCode = (error as NodeJS.ErrnoException).code;
          if (errorCode === 'ENOENT') {
            reject(
              new IccTransformError('ImageMagick "magick" executable was not found on PATH', {
                code: 'MAGICK_NOT_FOUND',
                profilePath,
                cause: error,
              }),
            );
            return;
          }
          const stderrText = stderr.toString('utf8').trim();
          const isMaxBuffer = errorCode === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
          const detail = stderrText.length > 0 ? stderrText : error.message;
          reject(
            new IccTransformError(
              isMaxBuffer
                ? `ImageMagick ICC transform maxBuffer exceeded: ${detail}`
                : `ImageMagick ICC transform failed: ${detail}`,
              { code: 'MAGICK_FAILED', profilePath, cause: error },
            ),
          );
          return;
        }
        resolve(stdout);
      },
    );
  });

let magickBuildInfoPromise: Promise<MagickBuildInfo> | undefined;

/** Detects and caches the actual ImageMagick build's quantum/HDRI capabilities. */
export const detectMagickBuildInfo = (profilePath: string): Promise<MagickBuildInfo> => {
  magickBuildInfoPromise ??= execMagick(['-version'], profilePath)
    .then((stdout) => {
      const info = parseMagickVersionInfo(stdout.toString('utf8'));
      logger.debug('Detected ImageMagick build capabilities', {
        majorVersion: info.majorVersion,
        quantumDepth: info.quantumDepth,
        isHdri: info.isHdri,
        transportMode: info.transportMode,
      });
      return info;
    })
    .catch((error: unknown) => {
      magickBuildInfoPromise = undefined;
      throw error;
    });
  return magickBuildInfoPromise;
};

/**
 * Writes input data and the embedded Lab identity profile to unique temporary
 * files, runs one ImageMagick conversion batch, and always cleans both files.
 *
 * @param rawInput - Binary input payload.
 * @param buildArgs - Callback assembling magick args from the safe temp paths.
 * @param profilePath - ICC profile path for error reporting.
 * @param sideProfileBytes - ICC profile bytes written beside the raw input (Lab identity by default).
 * @returns Raw binary magick stdout.
 * @throws {IccTransformError} On temp-file failures, missing magick, or magick failure.
 */
const runMagickBatch = async (
  rawInput: Uint8Array,
  buildArgs: (rawPath: string, labProfilePath: string) => string[],
  profilePath: string,
  sideProfileBytes: Uint8Array = LAB_IDENTITY_ICC_PROFILE,
  inputExtension = '.raw',
): Promise<Buffer> => {
  let tempDir: string;
  try {
    tempDir = await getTempDir();
  } catch (error) {
    throw new IccTransformError(
      `Failed to resolve temporary directory for ICC transform: ${errorMessage(error)}`,
      { code: 'TEMP_FILE_FAILED', profilePath, cause: error },
    );
  }
  const id = randomUUID();
  const rawPath = path.join(tempDir, `publix-icc-${id}${inputExtension}`);
  const labProfilePath = path.join(tempDir, `publix-lab-${id}.icc`);

  try {
    try {
      await Promise.all([
        fs.writeFile(rawPath, rawInput, { flag: 'wx', mode: 0o600 }),
        fs.writeFile(labProfilePath, sideProfileBytes, { flag: 'wx', mode: 0o600 }),
      ]);
    } catch (error) {
      throw new IccTransformError(
        `Failed to write ICC transform temporary files: ${errorMessage(error)}`,
        { code: 'TEMP_FILE_FAILED', profilePath, cause: error },
      );
    }

    const safeRawPath = safeNormalizeMagickPath(rawPath, profilePath);
    const safeLabProfilePath = safeNormalizeMagickPath(labProfilePath, profilePath);
    const args = buildArgs(safeRawPath, safeLabProfilePath);
    logger.debug('Running ImageMagick ICC transform batch', {
      rawBytes: rawInput.byteLength,
    });
    return await execMagick(args, profilePath);
  } finally {
    await Promise.all([quietUnlinkAsync(rawPath), quietUnlinkAsync(labProfilePath)]);
  }
};

let labTransportConfigSync: LabTransportConfig | undefined;

/**
 * Interprets the 2-pixel white+cyan Lab probe buffer emitted by ImageMagick
 * and resolves the active raw Lab transport layout (Q16 integer or HDRI float).
 */
export const interpretLabProbeOutput = (
  output: Buffer,
  transportMode: MagickBuildInfo['transportMode'],
  profilePath: string,
): LabTransportConfig => {
  const tolerance = transportMode === 'hdri-float' ? 1e-4 : 1 / QUANTUM_MAX;
  if (transportMode === 'q16-integer') {
    if (
      output.length === 2 * LAB_Q16_PIXEL_BYTES &&
      Math.abs(readUint16BE(output, 0) / QUANTUM_MAX - 1) <= tolerance
    ) {
      const whiteA = readUint16BE(output, 2) / QUANTUM_MAX;
      const whiteB = readUint16BE(output, 4) / QUANTUM_MAX;
      const cyanA = readUint16BE(output, LAB_Q16_PIXEL_BYTES + 2) / QUANTUM_MAX;
      if (
        Math.abs(whiteA - 0.5) <= tolerance &&
        Math.abs(whiteB - 0.5) <= tolerance &&
        cyanA < 0.5 - tolerance
      ) {
        return { mode: 'q16-integer', chromaOffset: 0.5 };
      }
    }
    throw new IccTransformError(
      'ImageMagick ICC bridge returned an unsupported Q16 Lab channel layout',
      { code: 'INVALID_OUTPUT', profilePath },
    );
  }
  if (
    output.length === 2 * LAB_FLOAT_PIXEL_BYTES &&
    Math.abs(output.readFloatBE(0) - 1) <= tolerance
  ) {
    const whiteA = output.readFloatBE(4);
    const whiteB = output.readFloatBE(8);
    const cyanA = output.readFloatBE(LAB_FLOAT_PIXEL_BYTES + 4);
    for (const offset of [0, 0.5] as const) {
      if (
        Math.abs(whiteA - offset) <= tolerance &&
        Math.abs(whiteB - offset) <= tolerance &&
        Number.isFinite(cyanA) &&
        cyanA < offset - tolerance
      ) {
        return { mode: 'hdri-float', chromaOffset: offset };
      }
    }
  }
  throw new IccTransformError('ImageMagick ICC bridge returned an unsupported Lab channel layout', {
    code: 'INVALID_OUTPUT',
    profilePath,
  });
};

/**
 * Synchronous mirror of {@link getLabTransportConfig} for the PSD spot parser.
 * Uses the same raw binary Lab pipeline and validates the actual channel layout
 * once via the reference sRGB white/cyan probe.
 */
const getLabTransportConfigSync = (profilePath: string): LabTransportConfig => {
  if (labTransportConfigSync !== undefined) return labTransportConfigSync;

  let version: string;
  try {
    version = String(
      execFileSync('magick', ['-version'], {
        ...IMAGING_EXEC_OPTIONS,
        encoding: 'utf8',
      }),
    );
  } catch (error) {
    const errorCode = (error as NodeJS.ErrnoException | null)?.code;
    if (errorCode === 'ENOENT') {
      throw new IccTransformError('ImageMagick "magick" executable was not found on PATH', {
        code: 'MAGICK_NOT_FOUND',
        profilePath,
        cause: error,
      });
    }
    throw new IccTransformError(
      `ImageMagick Lab transport probe failed: ${formatSyncExecErrorDetail(error)}`,
      { code: 'MAGICK_FAILED', profilePath, cause: error },
    );
  }

  const build = parseMagickVersionInfo(version);
  assertSupportedLabMagickBuild(build, profilePath);
  const rawOutputArgs =
    build.transportMode === 'hdri-float'
      ? LAB_FLOAT_RAW_OUTPUT_ARGS
      : LAB_Q16_RAW_OUTPUT_ARGS;

  let tempDir: string;
  try {
    tempDir = mkdtempSync(path.join(getTempDirSync(), 'publix-lab-probe-'));
  } catch (error) {
    throw new IccTransformError(
      `Failed to create temporary directory for Lab transport probe: ${errorMessage(error)}`,
      { code: 'TEMP_FILE_FAILED', profilePath, cause: error },
    );
  }

  const srgbPath = path.join(tempDir, 'srgb.icc');
  const labPath = path.join(tempDir, 'lab.icc');
  try {
    try {
      writeFileSync(srgbPath, getStandardSrgbIccProfile(), { flag: 'wx', mode: 0o600 });
      writeFileSync(labPath, LAB_IDENTITY_ICC_PROFILE, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      throw new IccTransformError(
        `Failed to write temporary ICC files for Lab transport probe: ${errorMessage(error)}`,
        { code: 'TEMP_FILE_FAILED', profilePath, cause: error },
      );
    }

    let output: Buffer;
    try {
      output = execFileSync(
        'magick',
        [
          'xc:white', 'xc:cyan', '+append',
          '-type', 'TrueColor',
          '-intent', 'Relative',
          '-define', ICC_HIGH_RES,
          '-profile', toMagickIccArg(safeNormalizeMagickPath(srgbPath, profilePath)),
          '-profile', toMagickIccArg(safeNormalizeMagickPath(labPath, profilePath)),
          ...rawOutputArgs,
        ],
        { ...IMAGING_EXEC_OPTIONS, encoding: 'buffer' },
      );
    } catch (error) {
      if (error instanceof IccTransformError) throw error;
      const errorCode = (error as NodeJS.ErrnoException | null)?.code;
      if (errorCode === 'ENOENT') {
        throw new IccTransformError('ImageMagick "magick" executable was not found on PATH', {
          code: 'MAGICK_NOT_FOUND',
          profilePath,
          cause: error,
        });
      }
      throw new IccTransformError(
        `ImageMagick Lab transport probe failed: ${formatSyncExecErrorDetail(error)}`,
        { code: 'MAGICK_FAILED', profilePath, cause: error },
      );
    }

    labTransportConfigSync = interpretLabProbeOutput(output, build.transportMode, profilePath);
    labTransportConfig = Promise.resolve(labTransportConfigSync);
    return labTransportConfigSync;
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup must not mask probe result or primary error.
    }
  }
};
let labTransportConfig: Promise<LabTransportConfig> | undefined;

/**
 * Detects the ImageMagick build's Lab raw transport and validates its channel
 * layout once by converting reference white and cyan from a known sRGB profile
 * into D50 Lab.
 */
const getLabTransportConfig = (profilePath: string): Promise<LabTransportConfig> => {
  if (labTransportConfigSync !== undefined) {
    return Promise.resolve(labTransportConfigSync);
  }
  labTransportConfig ??= (async (): Promise<LabTransportConfig> => {
    const build = await detectMagickBuildInfo(profilePath);
    assertSupportedLabMagickBuild(build, profilePath);
    const rawOutputArgs =
      build.transportMode === 'hdri-float'
        ? LAB_FLOAT_RAW_OUTPUT_ARGS
        : LAB_Q16_RAW_OUTPUT_ARGS;
    const output = await runMagickBatch(
      getStandardSrgbIccProfile(),
      (srgbPath, labPath) => [
        'xc:white', 'xc:cyan', '+append',
        '-type', 'TrueColor',
        '-intent', 'Relative',
        '-define', ICC_HIGH_RES,
        '-profile', toMagickIccArg(srgbPath),
        '-profile', toMagickIccArg(labPath),
        ...rawOutputArgs,
      ],
      profilePath,
      LAB_IDENTITY_ICC_PROFILE,
      '.icc',
    );
    const resolved = interpretLabProbeOutput(output, build.transportMode, profilePath);
    labTransportConfigSync = resolved;
    return resolved;
  })().catch((error: unknown) => {
    labTransportConfig = undefined;
    throw error;
  });
  return labTransportConfig;
};

const runLabToCmykBatch = (
  rawInput: Uint8Array,
  size: string,
  magickIntent: string,
  bpc: boolean,
  targetPath: string,
  profilePath: string,
  config: LabTransportConfig,
): Promise<Buffer> => runMagickBatch(
  rawInput,
  (rawPath, labPath) => [
    '-size', size,
    ...(config.mode === 'hdri-float'
      ? [...LAB_FLOAT_RAW_ARGS, `rgb:${rawPath}`, '+define', 'quantum:format']
      : [...LAB_Q16_RAW_ARGS, `rgb:${rawPath}`]),
    '-set', 'colorspace', 'Lab',
    '-intent', magickIntent,
    formatMagickBpcArg(bpc),
    '-define', ICC_HIGH_RES,
    '-profile', toMagickIccArg(labPath),
    '-profile', toMagickIccArg(targetPath),
    '-depth', '16',
    '-endian', 'MSB',
    'cmyk:-',
  ],
  profilePath,
);

/**
 * Converts CIE Lab (D50) colors to CMYK through a real CMYK `prtr` ICC profile.
 *
 * Inputs are grouped into one ImageMagick batch call for cache misses; results
 * are cached by `(profileId, intent, bpc1|bpc0, round(L*1e6), round(a*1e6), round(b*1e6))`
 * up to 10,000 entries. Never falls back to an approximate formula on failure.
 *
 * Precision note: On `q16-integer` ImageMagick builds (`LAB_CHROMA_SCALE = 255`,
 * `chromaOffset = 0.5`), `a*, b* ∈ [-128, -127.5)` clamps to `-127.5` (max `Δ = +0.5`);
 * `hdri-float` builds transmit the full `[-128, 127]` range losslessly.
 *
 * @param labs - Lab colors to convert.
 * @param iccProfilePath - Path to a CMYK `prtr` ICC profile (e.g., ISOcoated_v2_eci.icc).
 * @param options - Optional rendering intent (`'relative'` default).
 * @returns CMYK colors (0–255 byte channels) in input order.
 * @throws {IccTransformError} On invalid ICC profile, invalid input, missing magick, or conversion failure.
 *
 * @example
 * ```ts
 * const cmyks = await transformLabToCmykWithIcc(
 *   [{ l: 53, a: 80, b: 67 }],
 *   '/path/to/ISOcoated_v2_eci.icc',
 *   { intent: 'relative' },
 * );
 * ```
 */
export const transformLabToCmykWithIcc = async (
  labs: readonly LabColor[],
  iccProfilePath: string,
  options?: IccTransformOptions,
): Promise<CMYKColor[]> => {
  if (!Array.isArray(labs)) {
    throw new IccTransformError('labs must be an array', {
      code: 'INVALID_INPUT',
      profilePath: iccProfilePath,
    });
  }
  const { intent, magickIntent } = resolveIntent(options, iccProfilePath);
  const bpc = resolveBpcFlag(options, iccProfilePath);
  const snapshots = snapshotDenseArray(labs, (lab, index) =>
    snapshotAndValidateLab(lab, index, iccProfilePath),
  );
  const profile = await loadCmykProfile(iccProfilePath);

  const results: CMYKColor[] = new Array<CMYKColor>(snapshots.length);
  const uniqueMisses: Array<{ key: string; lab: LabColor; indices: number[] }> = [];
  const missByKey = new Map<string, { key: string; lab: LabColor; indices: number[] }>();

  for (const [index, lab] of snapshots.entries()) {
    const key = buildLabCacheKey(profile.profileId, intent, bpc, lab);
    const cached = labToCmykCache.get(key);
    if (cached !== undefined) {
      results[index] = { c: cached.c, m: cached.m, y: cached.y, k: cached.k };
      continue;
    }
    const existing = missByKey.get(key);
    if (existing !== undefined) {
      existing.indices.push(index);
    } else {
      const group = { key, lab, indices: [index] };
      missByKey.set(key, group);
      uniqueMisses.push(group);
    }
  }

  if (uniqueMisses.length === 0) {
    return results;
  }

  const transportConfig = await getLabTransportConfig(iccProfilePath);
  for (let start = 0; start < uniqueMisses.length; start += MAX_PIXELS_PER_MAGICK_CHUNK) {
    const chunk = uniqueMisses.slice(start, start + MAX_PIXELS_PER_MAGICK_CHUNK);
    const rawInput = encodeLabInput(chunk.map((miss) => miss.lab), transportConfig);
    const stdout = await runLabToCmykBatch(
      rawInput, `${chunk.length}x1`, magickIntent, bpc, profile.safePath, iccProfilePath,
      transportConfig,
    );

    const converted = decodeCmykOutput(stdout, chunk.length, iccProfilePath);
    chunk.forEach((miss, missIndex) => {
      const value = converted[missIndex];
      if (value === undefined) {
        throw new IccTransformError('ImageMagick returned fewer CMYK colors than requested', {
          code: 'INVALID_OUTPUT',
          profilePath: iccProfilePath,
        });
      }
      setCachedValue(labToCmykCache, miss.key, value);
      for (const index of miss.indices) {
        results[index] = { c: value.c, m: value.m, y: value.y, k: value.k };
      }
    });
  }

  return results;
};

/**
 * Converts CMYK colors to CIE Lab (D50) through a real CMYK `prtr` ICC profile.
 *
 * Inputs are grouped into one ImageMagick batch call for cache misses; results
 * are cached up to 10,000 entries. Never falls back to an approximate formula
 * on failure.
 *
 * @param cmyks - CMYK colors (0–255 byte scale) to convert.
 * @param iccProfilePath - Path to a CMYK `prtr` ICC profile.
 * @param options - Optional rendering intent (`'relative'` default).
 * @returns D50 Lab colors in input order.
 * @throws {IccTransformError} On invalid ICC profile, invalid input, missing magick, or conversion failure.
 *
 * @example
 * ```ts
 * const labs = await transformCmykToLabWithIcc(
 *   [{ c: 0, m: 0, y: 0, k: 255 }],
 *   '/path/to/ISOcoated_v2_eci.icc',
 * );
 * ```
 */
export const transformCmykToLabWithIcc = async (
  cmyks: readonly CMYKColor[],
  iccProfilePath: string,
  options?: IccTransformOptions,
): Promise<LabColor[]> => {
  if (!Array.isArray(cmyks)) {
    throw new IccTransformError('cmyks must be an array', {
      code: 'INVALID_INPUT',
      profilePath: iccProfilePath,
    });
  }
  const { intent, magickIntent } = resolveIntent(options, iccProfilePath);
  const bpc = resolveBpcFlag(options, iccProfilePath);
  const snapshots = snapshotDenseArray(cmyks, (cmyk, index) =>
    snapshotAndValidateCmyk(cmyk, index, iccProfilePath),
  );
  const profile = await loadCmykProfile(iccProfilePath);

  const results: LabColor[] = new Array<LabColor>(snapshots.length);
  const uniqueMisses: Array<{ key: string; cmyk: CMYKColor; indices: number[] }> = [];
  const missByKey = new Map<string, { key: string; cmyk: CMYKColor; indices: number[] }>();

  for (const [index, cmyk] of snapshots.entries()) {
    const key = buildCmykCacheKey(profile.profileId, intent, bpc, cmyk);
    const cached = cmykToLabCache.get(key);
    if (cached !== undefined) {
      results[index] = { l: cached.l, a: cached.a, b: cached.b };
      continue;
    }
    const existing = missByKey.get(key);
    if (existing !== undefined) {
      existing.indices.push(index);
    } else {
      const group = { key, cmyk, indices: [index] };
      missByKey.set(key, group);
      uniqueMisses.push(group);
    }
  }

  if (uniqueMisses.length === 0) {
    return results;
  }

  const transportConfig = await getLabTransportConfig(iccProfilePath);
  const rawOutputArgs =
    transportConfig.mode === 'hdri-float'
      ? LAB_FLOAT_RAW_OUTPUT_ARGS
      : LAB_Q16_RAW_OUTPUT_ARGS;
  for (let start = 0; start < uniqueMisses.length; start += MAX_PIXELS_PER_MAGICK_CHUNK) {
    const chunk = uniqueMisses.slice(start, start + MAX_PIXELS_PER_MAGICK_CHUNK);
    const rawInput = encodeCmykInput(chunk.map((miss) => miss.cmyk));
    const stdout = await runMagickBatch(
      rawInput,
      (rawPath, labProfilePath) => [
        '-size',
        `${chunk.length}x1`,
        '-depth',
        '16',
        '-endian',
        'MSB',
        `cmyk:${rawPath}`,
        '-set',
        'colorspace',
        'CMYK',
        '-intent',
        magickIntent,
        formatMagickBpcArg(bpc),
        '-define', ICC_HIGH_RES,
        '-profile',
        toMagickIccArg(profile.safePath),
        '-profile',
        toMagickIccArg(labProfilePath),
        ...rawOutputArgs,
      ],
      iccProfilePath,
    );

    const converted = decodeLabOutput(stdout, chunk.length, transportConfig, iccProfilePath);
    chunk.forEach((miss, missIndex) => {
      const value = converted[missIndex];
      if (value === undefined) {
        throw new IccTransformError('ImageMagick returned fewer Lab colors than requested', {
          code: 'INVALID_OUTPUT',
          profilePath: iccProfilePath,
        });
      }
      setCachedValue(cmykToLabCache, miss.key, value);
      for (const index of miss.indices) {
        results[index] = { l: value.l, a: value.a, b: value.b };
      }
    });
  }

  return results;
};

export type RgbPlanes = {
  r: Uint8Array | Uint16Array;
  g: Uint8Array | Uint16Array;
  b: Uint8Array | Uint16Array;
};

export type CmykPlanes = {
  c: Uint8Array | Uint16Array;
  m: Uint8Array | Uint16Array;
  y: Uint8Array | Uint16Array;
  k: Uint8Array | Uint16Array;
};

export type LabPlanes = {
  l: Uint8Array | Uint16Array;
  a: Uint8Array | Uint16Array;
  b: Uint8Array | Uint16Array;
};

/**
 * Validates planar image dimensions/lengths/depth and returns whether the
 * planes hold 16-bit samples.
 *
 * @param planes - Three planar channels.
 * @param width - Image width.
 * @param height - Image height.
 * @param label - Channel label for diagnostics.
 * @param profilePath - ICC profile path for error context.
 * @returns True for Uint16Array planes, false for Uint8Array planes.
 * @throws {IccTransformError} On invalid dimensions, lengths, or mixed depths.
 */
const validateImagePlanes = (
  planes: { first: Uint8Array | Uint16Array; second: Uint8Array | Uint16Array; third: Uint8Array | Uint16Array },
  width: number,
  height: number,
  label: string,
  profilePath: string,
): boolean => {
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new IccTransformError(`Invalid ${label} image dimensions ${width}x${height}`, {
      code: 'INVALID_INPUT',
      profilePath,
    });
  }
  const pixelCount = width * height;
  if (!Number.isSafeInteger(pixelCount)) {
    throw new IccTransformError(
      `Invalid ${label} image pixel count for dimensions ${width}x${height} (exceeds MAX_SAFE_INTEGER)`,
      { code: 'INVALID_INPUT', profilePath },
    );
  }
  const isSupportedPlane = (plane: unknown): plane is Uint8Array | Uint16Array =>
    plane instanceof Uint8Array || plane instanceof Uint16Array;
  if (
    !isSupportedPlane(planes.first)
    || !isSupportedPlane(planes.second)
    || !isSupportedPlane(planes.third)
  ) {
    throw new IccTransformError(
      `${label} planes must be Uint8Array or Uint16Array instances`,
      { code: 'INVALID_INPUT', profilePath },
    );
  }
  if (
    planes.first.length !== pixelCount
    || planes.second.length !== pixelCount
    || planes.third.length !== pixelCount
  ) {
    throw new IccTransformError(
      `${label} plane length mismatch: expected ${pixelCount} pixels per channel`,
      { code: 'INVALID_INPUT', profilePath },
    );
  }
  const is16Bit = planes.first instanceof Uint16Array;
  if (
    (planes.second instanceof Uint16Array) !== is16Bit
    || (planes.third instanceof Uint16Array) !== is16Bit
  ) {
    throw new IccTransformError(`${label} planes must share the same sample depth`, {
      code: 'INVALID_INPUT',
      profilePath,
    });
  }
  return is16Bit;
};

/**
 * Decodes an ImageMagick 16-bit big-endian CMYK pixel buffer into planar output
 * matching the source sample depth.
 *
 * @param stdout - Raw ImageMagick CMYK stdout buffer.
 * @param pixelCount - Expected pixel count.
 * @param is16Bit - True for Uint16Array planes, false for Uint8Array planes.
 * @param profilePath - ICC profile path for error context.
 * @returns Four planar CMYK channels.
 * @throws {IccTransformError} When the output byte length is wrong.
 */
const decodeCmykPlanes = (
  stdout: Uint8Array,
  pixelCount: number,
  is16Bit: boolean,
  profilePath: string,
): CmykPlanes => {
  const expectedBytes = pixelCount * CMYK_CHANNELS * BYTES_PER_QUANTUM;
  if (stdout.byteLength !== expectedBytes) {
    throw new IccTransformError(
      `ImageMagick CMYK image output size mismatch: expected ${expectedBytes} bytes, got ${stdout.byteLength}`,
      { code: 'INVALID_OUTPUT', profilePath },
    );
  }
  const out: CmykPlanes = is16Bit
    ? {
        c: new Uint16Array(pixelCount),
        m: new Uint16Array(pixelCount),
        y: new Uint16Array(pixelCount),
        k: new Uint16Array(pixelCount),
      }
    : {
        c: new Uint8Array(pixelCount),
        m: new Uint8Array(pixelCount),
        y: new Uint8Array(pixelCount),
        k: new Uint8Array(pixelCount),
      };
  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * CMYK_CHANNELS * BYTES_PER_QUANTUM;
    const values = [
      readUint16BE(stdout, offset),
      readUint16BE(stdout, offset + 2),
      readUint16BE(stdout, offset + 4),
      readUint16BE(stdout, offset + 6),
    ];
    if (is16Bit) {
      (out.c as Uint16Array)[i] = values[0] as number;
      (out.m as Uint16Array)[i] = values[1] as number;
      (out.y as Uint16Array)[i] = values[2] as number;
      (out.k as Uint16Array)[i] = values[3] as number;
    } else {
      (out.c as Uint8Array)[i] = cmykPercentToByte(((values[0] as number) / QUANTUM_MAX) * 100);
      (out.m as Uint8Array)[i] = cmykPercentToByte(((values[1] as number) / QUANTUM_MAX) * 100);
      (out.y as Uint8Array)[i] = cmykPercentToByte(((values[2] as number) / QUANTUM_MAX) * 100);
      (out.k as Uint8Array)[i] = cmykPercentToByte(((values[3] as number) / QUANTUM_MAX) * 100);
    }
  }
  return out;
};

/**
 * Converts planar RGB raster samples to planar CMYK through an RGB→CMYK ICC
 * profile batch (ImageMagick/LittleCMS, one subprocess call for the image).
 *
 * By default, source RGB samples are interpreted as IEC 61966-2.1 sRGB via the
 * standard deterministic sRGB profile. When `options.sourceIccProfile` is
 * supplied, those embedded RGB profile bytes are used as the source profile
 * instead. There is no approximate CMYK fallback.
 *
 * @param planes - Planar 8-bit or 16-bit RGB samples (all same depth/length).
 * @param width - Image width in pixels.
 * @param height - Image height in pixels.
 * @param iccProfilePath - Path to the destination CMYK `prtr` ICC profile.
 * @param options - Optional rendering intent, black-point compensation, and embedded RGB source ICC profile.
 * @returns Planar CMYK samples in PDF ink polarity at the input bit depth.
 * @throws {IccTransformError} On invalid profile/input, missing magick, or conversion failure.
 *
 * @example
 * ```ts
 * const cmyk = await transformRgbPlanesToCmykWithIcc(
 *   { r: new Uint8Array([255, 0]), g: new Uint8Array([0, 0]), b: new Uint8Array([0, 0]) },
 *   2,
 *   1,
 *   '/path/to/ISOcoated_v2_eci.icc',
 * );
 * ```
 */
export const transformRgbPlanesToCmykWithIcc = async (
  planes: RgbPlanes,
  width: number,
  height: number,
  iccProfilePath: string,
  options?: IccTransformOptions,
): Promise<CmykPlanes> => {
  if (typeof planes !== 'object' || planes === null) {
    throw new IccTransformError('RGB planes must be a non-null object', {
      code: 'INVALID_INPUT',
      profilePath: iccProfilePath,
    });
  }
  const planeR = planes.r;
  const planeG = planes.g;
  const planeB = planes.b;
  const is16Bit = validateImagePlanes(
    { first: planeR, second: planeG, third: planeB },
    width,
    height,
    'RGB',
    iccProfilePath,
  );
  const pixelCount = width * height;
  const { magickIntent } = resolveIntent(options, iccProfilePath);
  const useBpc = resolveBpcFlag(options, iccProfilePath);

  let inputRgbProfile: Uint8Array;
  const rawSourceProfile = options?.sourceIccProfile;
  if (rawSourceProfile !== undefined) {
    if (!(rawSourceProfile instanceof Uint8Array)) {
      throw new IccTransformError('Embedded RGB source ICC profile must be a Uint8Array', {
        code: 'INVALID_ICC_PROFILE',
        profilePath: iccProfilePath,
      });
    }
    if (rawSourceProfile.byteLength === 0) {
      throw new IccTransformError('Embedded RGB source ICC profile is empty', {
        code: 'INVALID_ICC_PROFILE',
        profilePath: iccProfilePath,
      });
    }
    const sourceProfileCopy = new Uint8Array(rawSourceProfile);
    let info: IccProfileInfo;
    try {
      info = inspectIccProfile(sourceProfileCopy, { allowNewerVersion: true });
    } catch (error) {
      throw new IccTransformError(
        `Invalid embedded RGB source ICC profile: ${error instanceof Error ? error.message : String(error)}`,
        {
          code: 'INVALID_ICC_PROFILE',
          profilePath: iccProfilePath,
          cause: error,
        },
      );
    }
    if (info.colorSpace.trim().toUpperCase() !== 'RGB') {
      throw new IccTransformError(
        `Embedded source ICC profile for RGB planes must be a valid RGB profile (got "${info.colorSpace.trim()}")`,
        { code: 'INVALID_ICC_PROFILE', profilePath: iccProfilePath },
      );
    }
    if (!VALID_SOURCE_ICC_DEVICE_CLASSES.has(info.deviceClass)) {
      throw new IccTransformError(
        `Embedded source ICC profile for RGB planes has unsupported device class "${info.deviceClass}" (expected mntr, scnr, prtr, or spac)`,
        { code: 'INVALID_ICC_PROFILE', profilePath: iccProfilePath },
      );
    }
    inputRgbProfile = sourceProfileCopy;
  } else {
    inputRgbProfile = getStandardSrgbIccProfile();
  }

  const profile = await loadCmykProfile(iccProfilePath);

  const out: CmykPlanes = is16Bit
    ? {
        c: new Uint16Array(pixelCount),
        m: new Uint16Array(pixelCount),
        y: new Uint16Array(pixelCount),
        k: new Uint16Array(pixelCount),
      }
    : {
        c: new Uint8Array(pixelCount),
        m: new Uint8Array(pixelCount),
        y: new Uint8Array(pixelCount),
        k: new Uint8Array(pixelCount),
      };

  const chunkPixelLimit =
    width <= MAX_PIXELS_PER_MAGICK_CHUNK
      ? Math.max(1, Math.floor(MAX_PIXELS_PER_MAGICK_CHUNK / width)) * width
      : MAX_PIXELS_PER_MAGICK_CHUNK;

  for (let startPixel = 0; startPixel < pixelCount; startPixel += chunkPixelLimit) {
    const chunkCount = Math.min(chunkPixelLimit, pixelCount - startPixel);
    const chunkWidth = width <= MAX_PIXELS_PER_MAGICK_CHUNK ? width : chunkCount;
    const chunkHeight =
      width <= MAX_PIXELS_PER_MAGICK_CHUNK ? Math.round(chunkCount / width) : 1;
    const rawInput = new Uint8Array(chunkCount * 3 * BYTES_PER_QUANTUM);
    for (let i = 0; i < chunkCount; i += 1) {
      const srcIdx = startPixel + i;
      const offset = i * 3 * BYTES_PER_QUANTUM;
      const r = planeR[srcIdx] as number;
      const g = planeG[srcIdx] as number;
      const b = planeB[srcIdx] as number;
      writeUint16BE(rawInput, offset, is16Bit ? r : clamp(r, 0, 255) * 257);
      writeUint16BE(rawInput, offset + 2, is16Bit ? g : clamp(g, 0, 255) * 257);
      writeUint16BE(rawInput, offset + 4, is16Bit ? b : clamp(b, 0, 255) * 257);
    }
    const stdout = await runMagickBatch(
      rawInput,
      (rawPath, srcProfilePath) => [
        '-size',
        `${chunkWidth}x${chunkHeight}`,
        '-depth',
        '16',
        '-endian',
        'MSB',
        `rgb:${rawPath}`,
        '-intent',
        magickIntent,
        formatMagickBpcArg(useBpc),
        '-define', ICC_HIGH_RES,
        '-profile',
        toMagickIccArg(srcProfilePath),
        '-profile',
        toMagickIccArg(profile.safePath),
        '-depth',
        '16',
        '-endian',
        'MSB',
        'cmyk:-',
      ],
      iccProfilePath,
      inputRgbProfile,
    );
    const chunkOut = decodeCmykPlanes(stdout, chunkCount, is16Bit, iccProfilePath);
    out.c.set(chunkOut.c, startPixel);
    out.m.set(chunkOut.m, startPixel);
    out.y.set(chunkOut.y, startPixel);
    out.k.set(chunkOut.k, startPixel);
  }
  return out;
};

/**
 * Converts planar 8-bit or 16-bit CIE Lab pixels to planar CMYK through one
 * ImageMagick/LittleCMS ICC batch call while preserving full 16-bit precision.
 *
 * 16-bit input planes use the Adobe Photoshop 16-bit Lab storage layout:
 * L = lv/65535·100, a = (av−32768)/256, b = (bv−32768)/256. 8-bit input uses
 * L = lv/255·100, a = av−128, b = bv−128. The Lab samples use the same
 * build-dependent raw Lab transport as {@link transformLabToCmykWithIcc}
 * and are converted to the destination CMYK `prtr` profile.
 *
 * Precision note: 16-bit Lab planes decode to `[-128, +127.99609375]` and are
 * clamped to `[-128, 127]` (max `Δ = -0.996` at upper bound); on `q16-integer`
 * builds `a*, b* ∈ [-128, -127.5)` also clamps to `-127.5`.
 *
 * @param planes - Planar Lab samples (all same depth/length).
 * @param width - Image width in pixels.
 * @param height - Image height in pixels.
 * @param iccProfilePath - Path to the destination CMYK `prtr` ICC profile.
 * @param options - Optional rendering intent and black-point compensation.
 * @returns Planar CMYK samples in PDF ink polarity at the input bit depth.
 * @throws {IccTransformError} On invalid profile/input, missing magick, or conversion failure.
 *
 * @example
 * ```ts
 * const cmyk = await transformLabPlanesToCmykWithIcc(
 *   {
 *     l: new Uint16Array([32768, 49152]),
 *     a: new Uint16Array([32768, 32768]),
 *     b: new Uint16Array([32768, 32768]),
 *   },
 *   2,
 *   1,
 *   '/path/to/ISOcoated_v2_eci.icc',
 * );
 * ```
 */
export const transformLabPlanesToCmykWithIcc = async (
  planes: LabPlanes,
  width: number,
  height: number,
  iccProfilePath: string,
  options?: IccTransformOptions,
): Promise<CmykPlanes> => {
  if (typeof planes !== 'object' || planes === null) {
    throw new IccTransformError('Lab planes must be a non-null object', {
      code: 'INVALID_INPUT',
      profilePath: iccProfilePath,
    });
  }
  const planeL = planes.l;
  const planeA = planes.a;
  const planeB = planes.b;
  const is16Bit = validateImagePlanes(
    { first: planeL, second: planeA, third: planeB },
    width,
    height,
    'Lab',
    iccProfilePath,
  );
  const pixelCount = width * height;
  const { magickIntent } = resolveIntent(options, iccProfilePath);
  const useBpc = resolveBpcFlag(options, iccProfilePath);
  const profile = await loadCmykProfile(iccProfilePath);

  const transportConfig = await getLabTransportConfig(iccProfilePath);
  const pixelBytes =
    transportConfig.mode === 'hdri-float' ? LAB_FLOAT_PIXEL_BYTES : LAB_Q16_PIXEL_BYTES;
  const out: CmykPlanes = is16Bit
    ? {
        c: new Uint16Array(pixelCount),
        m: new Uint16Array(pixelCount),
        y: new Uint16Array(pixelCount),
        k: new Uint16Array(pixelCount),
      }
    : {
        c: new Uint8Array(pixelCount),
        m: new Uint8Array(pixelCount),
        y: new Uint8Array(pixelCount),
        k: new Uint8Array(pixelCount),
      };

  const chunkPixelLimit =
    width <= MAX_PIXELS_PER_MAGICK_CHUNK
      ? Math.max(1, Math.floor(MAX_PIXELS_PER_MAGICK_CHUNK / width)) * width
      : MAX_PIXELS_PER_MAGICK_CHUNK;

  for (let startPixel = 0; startPixel < pixelCount; startPixel += chunkPixelLimit) {
    const chunkCount = Math.min(chunkPixelLimit, pixelCount - startPixel);
    const chunkWidth = width <= MAX_PIXELS_PER_MAGICK_CHUNK ? width : chunkCount;
    const chunkHeight =
      width <= MAX_PIXELS_PER_MAGICK_CHUNK ? Math.round(chunkCount / width) : 1;
    const rawInput = new Uint8Array(chunkCount * pixelBytes);
    const view = new DataView(rawInput.buffer);
    for (let i = 0; i < chunkCount; i += 1) {
      const srcIdx = startPixel + i;
      const lv = planeL[srcIdx] as number;
      const av = planeA[srcIdx] as number;
      const bv = planeB[srcIdx] as number;
      const lab: LabColor = is16Bit
        ? { l: (lv / 65535) * 100, a: (av - 32768) / 256, b: (bv - 32768) / 256 }
        : { l: (lv / 255) * 100, a: av - 128, b: bv - 128 };
      writeEncodedLabPixel(view, i * pixelBytes, lab, transportConfig);
    }
    const stdout = await runLabToCmykBatch(
      rawInput, `${chunkWidth}x${chunkHeight}`, magickIntent, useBpc, profile.safePath, iccProfilePath,
      transportConfig,
    );
    const chunkOut = decodeCmykPlanes(stdout, chunkCount, is16Bit, iccProfilePath);
    out.c.set(chunkOut.c, startPixel);
    out.m.set(chunkOut.m, startPixel);
    out.y.set(chunkOut.y, startPixel);
    out.k.set(chunkOut.k, startPixel);
  }
  return out;
};

/**
 * Converts one RGB (or grayscale) sample through an embedded RGB/GRAY source
 * ICC profile to D50 Lab using ImageMagick/LittleCMS synchronously.
 *
 * Used by the synchronous PSD spot parser for embedded DisplayInfo RGB/gray
 * alternates. Fails closed (throws) when the profile or ImageMagick cannot
 * perform the conversion — never falls back to sRGB approximation.
 *
 * @param rgb - Source sample (r/g/b each 0–255).
 * @param iccProfileBytes - Embedded RGB or GRAY ICC profile bytes.
 * @param grayValue - Optional grayscale byte (0–255) when the profile is GRAY.
 * @returns D50 Lab alternate.
 * @throws {IccTransformError} On invalid profile or conversion failure.
 */
export const transformRgbToLabWithIccSync = (
  rgb: { r: number; g: number; b: number },
  iccProfileBytes: Uint8Array,
  grayValue?: number,
  options?: Pick<IccTransformOptions, 'blackPointCompensation' | 'intent'>,
): LabColor => {
  if (!(iccProfileBytes instanceof Uint8Array)) {
    throw new IccTransformError('Embedded ICC profile must be a Uint8Array', {
      code: 'INVALID_ICC_PROFILE',
      profilePath: '<embedded>',
    });
  }
  if (iccProfileBytes.byteLength === 0) {
    throw new IccTransformError('Embedded ICC profile is empty', {
      code: 'INVALID_ICC_PROFILE',
      profilePath: '<embedded>',
    });
  }
  const profileBytesCopy = new Uint8Array(iccProfileBytes);
  let info: IccProfileInfo;
  try {
    info = inspectIccProfile(profileBytesCopy, { allowNewerVersion: true });
  } catch (error) {
    throw new IccTransformError(`Invalid embedded ICC profile: ${error instanceof Error ? error.message : String(error)}`, {
      code: 'INVALID_ICC_PROFILE',
      profilePath: '<embedded>',
      cause: error,
    });
  }
  const profileSpace = info.colorSpace.trim().toUpperCase();
  const isGrayProfile = profileSpace === 'GRAY';
  const isRgbProfile = profileSpace === 'RGB';
  if (!isGrayProfile && !isRgbProfile) {
    throw new IccTransformError(
      `Embedded RGB/gray alternate ICC profile must be RGB or GRAY (got "${info.colorSpace.trim()}")`,
      { code: 'INVALID_ICC_PROFILE', profilePath: '<embedded>' },
    );
  }
  if (!VALID_SOURCE_ICC_DEVICE_CLASSES.has(info.deviceClass)) {
    throw new IccTransformError(
      `Embedded RGB/gray alternate ICC profile has unsupported device class "${info.deviceClass}" (expected mntr, scnr, prtr, or spac)`,
      { code: 'INVALID_ICC_PROFILE', profilePath: '<embedded>' },
    );
  }
  // Resolve intent and BPC before creating temp dirs or spawning ImageMagick (W4-L4).
  const { magickIntent } = resolveIntent(options, '<embedded>');
  const useBpc = resolveBpcFlag(options, '<embedded>');
  const useGray = isGrayProfile;
  let input: Buffer;
  if (useGray) {
    if (grayValue === undefined || !Number.isFinite(grayValue)) {
      throw new IccTransformError('GRAY ICC profile requires a finite explicit grayValue', {
        code: 'INVALID_INPUT',
        profilePath: '<embedded>',
      });
    }
    if (grayValue < 0 || grayValue > 255) {
      throw new IccTransformError('GRAY ICC input grayValue must be in range 0–255', {
        code: 'INVALID_INPUT',
        profilePath: '<embedded>',
      });
    }
    input = Buffer.from([Math.round(grayValue)]);
  } else {
    if (typeof rgb !== 'object' || rgb === null) {
      throw new IccTransformError('RGB input must be a non-null object', {
        code: 'INVALID_INPUT',
        profilePath: '<embedded>',
      });
    }
    const r = rgb.r;
    const g = rgb.g;
    const b = rgb.b;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      throw new IccTransformError('RGB input channels must be finite', {
        code: 'INVALID_INPUT',
        profilePath: '<embedded>',
      });
    }
    if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) {
      throw new IccTransformError('RGB input channels must be in range 0–255', {
        code: 'INVALID_INPUT',
        profilePath: '<embedded>',
      });
    }
    input = Buffer.from([Math.round(r), Math.round(g), Math.round(b)]);
  }
  const transportConfig = getLabTransportConfigSync('<embedded>');
  let dir: string;
  try {
    dir = mkdtempSync(path.join(getTempDirSync(), 'publix-spot-icc-'));
  } catch (error) {
    throw new IccTransformError(
      `Failed to create temporary directory for embedded ICC conversion: ${errorMessage(error)}`,
      { code: 'TEMP_FILE_FAILED', profilePath: '<embedded>', cause: error },
    );
  }
  const sourceProfilePath = path.join(dir, 'source.icc');
  const labProfilePath = path.join(dir, 'lab.icc');
  try {
    try {
      writeFileSync(sourceProfilePath, profileBytesCopy, { flag: 'wx', mode: 0o600 });
      writeFileSync(labProfilePath, LAB_IDENTITY_ICC_PROFILE, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      throw new IccTransformError(
        `Failed to write temporary ICC files: ${errorMessage(error)}`,
        { code: 'TEMP_FILE_FAILED', profilePath: '<embedded>', cause: error },
      );
    }
    const args = [
      '-size', '1x1',
      '-depth', '8',
      useGray ? 'gray:-' : 'rgb:-',
      '-intent', magickIntent,
      formatMagickBpcArg(useBpc),
      '-define', ICC_HIGH_RES,
      '-profile', toMagickIccArg(safeNormalizeMagickPath(sourceProfilePath, '<embedded>')),
      '-profile', toMagickIccArg(safeNormalizeMagickPath(labProfilePath, '<embedded>')),
      ...(transportConfig.mode === 'hdri-float'
        ? LAB_FLOAT_RAW_OUTPUT_ARGS
        : LAB_Q16_RAW_OUTPUT_ARGS),
    ];
    let stdout: Buffer;
    try {
      stdout = execFileSync('magick', args, {
        ...IMAGING_EXEC_OPTIONS,
        input,
        encoding: 'buffer',
      });
    } catch (error) {
      const errorCode = (error as NodeJS.ErrnoException | null)?.code;
      if (errorCode === 'ENOENT') {
        throw new IccTransformError('ImageMagick "magick" executable was not found on PATH', {
          code: 'MAGICK_NOT_FOUND',
          profilePath: '<embedded>',
          cause: error,
        });
      }
      const message = formatSyncExecErrorDetail(error);
      throw new IccTransformError(`Embedded ICC RGB/gray → Lab conversion failed: ${message}`, {
        code: 'MAGICK_FAILED',
        profilePath: '<embedded>',
        cause: error,
      });
    }
    const decoded = decodeLabOutput(stdout, 1, transportConfig, '<embedded>')[0];
    if (decoded === undefined) {
      throw new IccTransformError('ImageMagick returned no Lab output for embedded ICC conversion', {
        code: 'INVALID_OUTPUT',
        profilePath: '<embedded>',
      });
    }
    return decoded;
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup must not mask conversion result or primary error.
    }
  }
};

/**
 * Clears both ICC transform in-memory caches.
 *
 * Intended for long-lived workers that change profiles on disk and for tests
 * that need to verify fresh batch conversions independently of cached values.
 *
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
export const clearIccTransformCache = (): void => {
  labToCmykCache.clear();
  cmykToLabCache.clear();
};

/** @internal Resets cached Lab transport probe state for unit testing. */
export const resetLabTransportConfigForTesting = (): void => {
  labTransportConfigSync = undefined;
  labTransportConfig = undefined;
  magickBuildInfoPromise = undefined;
};
