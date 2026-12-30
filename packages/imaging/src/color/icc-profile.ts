/**
 * ICC profile structural inspection and Profile ID helpers.
 *
 * Shared by the raster artwork path (`@publix/imaging`) and the PDF/X-4
 * renderer (`@publix/pdf-renderer`). Only the header, tag table and required
 * output-profile tags are verified here — colour transforms are performed by
 * Ghostscript / ImageMagick.
 *
 * @module color/icc-profile
 */

import { createHash } from 'node:crypto';

/** Parsed ICC profile header facts. */
export type IccProfileInfo = {
  /** Declared profile size in bytes (ICC header bytes 0–3). */
  size: number;
  /** Device class signature (header bytes 12–15), e.g. `prtr`. */
  deviceClass: string;
  /** Alias of {@link deviceClass} (ICC profile class signature). */
  profileClass: string;
  /** Data colour space signature (header bytes 16–19), trailing space preserved. */
  colorSpace: string;
  /** Number of channels implied by {@link colorSpace}. */
  channels: number;
  /** ICC version string, e.g. `2.4.0`. */
  version: string;
  /** Raw ICC header version bytes 8–11. */
  iccVersionBytes: Uint8Array;
  /** Lowercase MD5 hex digest of the complete ICC profile bytes. */
  md5Hex: string;
  /** True when this profile is a valid PDF/X-4 CMYK output profile. */
  isPdfx4CmykOutputProfile: boolean;
  /** True when class is prtr and colour space is CMYK/GRAY/RGB (ISO 15930-7 §6.4.2.1). */
  isPdfx4OutputProfile: boolean;
};

/** ICC device class signatures accepted for PDF/X-4 OutputIntent profiles (ISO 15930-7 §6.4.2.1). */
const PDFX4_OUTPUT_PROFILE_CLASSES: ReadonlySet<string> = new Set([
  'prtr',
]);
const PDFX4_OUTPUT_PROFILE_COLOR_SPACES: ReadonlySet<string> = new Set([
  'CMYK',
  'GRAY',
  'RGB ',
]);

/**
 * Checks whether an ICC device class signature is permitted for a PDF/X-4
 * DestOutputProfile (ISO 15930-7:2010 §6.4.2.1: `prtr` only).
 *
 * @param deviceClass - Four-character ICC profile class signature.
 * @returns True only for `prtr`; false for `mntr`, `spac`, `scnr`, `link`, etc.
 * @throws This function does not throw.
 */
export const isPdfx4OutputIntentProfileClass = (deviceClass: string): boolean =>
  PDFX4_OUTPUT_PROFILE_CLASSES.has(deviceClass);

const ICC_TAG_TABLE_OFFSET = 128;
const ICC_MAX_RENDERING_INTENT = 3;
const ICC_PCS_ILLUMINANT_OFFSET = 68;
const ICC_D50_ILLUMINANT_X = 0x0000f6d6;
const ICC_D50_ILLUMINANT_Y = 0x00010000;
const ICC_D50_ILLUMINANT_Z = 0x0000d32d;
const ICC_RESERVED_OFFSET = 100;
const ICC_TAG_COUNT_BYTES = 4;
const ICC_MIN_SIZE = 132;
const ICC_SIGNATURE_OFFSET = 36;
const ICC_SIGNATURE_BYTES = 4;
const ICC_MAX_ASCII_BYTE = 0x7f;
const ICC_VERSION_OFFSET = 8;
const ICC_CLASS_OFFSET = 12;
export const ICC_COLOR_SPACE_OFFSET = 16;
const ICC_PCS_OFFSET = 20;
const ICC_DATETIME_OFFSET = 24;
const ICC_FLAGS_OFFSET = 44;
const ICC_RESERVED_FLAGS_MASK = 0x0000fffc;
const ICC_RENDERING_INTENT_OFFSET = 64;
const ICC_UINT32_BYTES = 4;
const ICC_PROFILE_ID_OFFSET = 84;
const ICC_PROFILE_ID_LENGTH = 16;
const ICC_TAG_RECORD_SIZE = 12;
const ICC_TAG_OFFSET_FIELD_OFFSET = 4;
const ICC_TAG_LENGTH_FIELD_OFFSET = 8;
const ICC_DESC_MIN_BYTES = 12;
const ICC_CPRT_TEXT_MIN_BYTES = 9;
const ICC_MLUC_MIN_BYTES = 16;
const ICC_XYZ_MIN_BYTES = 20;
const ICC_TRC_MIN_BYTES = 12;
const ICC_PARA_MIN_BYTES = 16;
const ICC_MFT1_MIN_BYTES = 48;
const ICC_MFT2_MIN_BYTES = 52;
const ICC_LUT_MIN_BYTES = 32;
const ICC_NCL2_MIN_BYTES = 84;
const ALLOWED_SF32_TYPES: ReadonlySet<string> = new Set(['sf32']);
const ICC_CHAD_EXACT_BYTES = 44; // 8-byte header + 9 * 4-byte s15Fixed16Number (ISO 15076-1 §10.18)
const ICC_TAG_ALIGNMENT_BYTES = 4;
// Deliberately allows ICC v2 minor versions 0–4 (ICC.1:1998-09 through 2001-12,
// e.g. v2.4.0 press profiles like JapanColor2001Coated and ISOcoated_v2_eci).
const ICC_MAJOR_V2 = 2;
const ICC_MAJOR_V4 = 4;
const MAX_V2_MINOR_VERSION = 4;
const MAX_V4_MINOR_VERSION = 2;
const ICC_MINOR_NIBBLE_SHIFT = 4;
const ICC_BUGFIX_NIBBLE_MASK = 0x0f;

const PARA_PARAM_COUNTS: readonly number[] = [1, 3, 4, 5, 7];
const ICC_MAB_CURVE_SECTIONS: ReadonlySet<string> = new Set(['bCurve', 'mCurve', 'aCurve']);

/**
 * Validates a single `curv` or `para` element starting at `absOffset` within a tag
 * whose data ends at `tagEnd`, and returns its unpadded byte length.
 */
const validateCurveElementBytes = (
  bytes: Uint8Array,
  view: DataView,
  absOffset: number,
  tagEnd: number,
  contextLabel: string,
): number => {
  const remaining = tagEnd - absOffset;
  if (remaining < ICC_TRC_MIN_BYTES) {
    throw new Error(`${contextLabel} curve element is truncated (${remaining} < ${ICC_TRC_MIN_BYTES} bytes)`);
  }
  const curveSig = readSignature(bytes, absOffset);
  if (view.getUint32(absOffset + 4, false) !== 0) {
    throw new Error(
      `${contextLabel} (${curveSig}) reserved bytes 4..7 must be 0 (ISO 15076-1 §10.1)`,
    );
  }
  if (curveSig === 'curv') {
    const count = view.getUint32(absOffset + 8, false);
    const minPayload = 12 + count * 2;
    if (!Number.isSafeInteger(minPayload) || minPayload > remaining) {
      throw new Error(`${contextLabel} (curv) payload (${minPayload}) exceeds remaining tag length ${remaining}`);
    }
    return minPayload;
  }
  if (curveSig === 'para') {
    if (remaining < ICC_PARA_MIN_BYTES) {
      throw new Error(`${contextLabel} (para) is truncated (${remaining} < ${ICC_PARA_MIN_BYTES} bytes)`);
    }
    if (view.getUint16(absOffset + 10, false) !== 0) {
      throw new Error(
        `${contextLabel} (para) reserved bytes 10..11 must be 0 (ISO 15076-1 §10.15)`,
      );
    }
    const functionType = view.getUint16(absOffset + 8, false);
    const paramCount = PARA_PARAM_COUNTS[functionType];
    if (paramCount === undefined) {
      throw new Error(`${contextLabel} (para) unsupported functionType ${functionType} (expected 0–4)`);
    }
    const minPayload = 12 + paramCount * 4;
    if (minPayload > remaining) {
      throw new Error(`${contextLabel} (para) payload (${minPayload}) exceeds remaining tag length ${remaining}`);
    }
    return minPayload;
  }
  throw new Error(`${contextLabel} has invalid curve element type "${curveSig}" (expected "curv" or "para")`);
};

/**
 * Returns the minimum byte length required for a given ICC tag type signature.
 *
 * @param typeSig - 4-character ICC tag type signature.
 * @param fallbackMinBytes - Default minimum byte length when no stricter rule applies.
 * @returns Minimum required byte length.
 * @throws This function does not throw.
 */
const getTagTypeMinBytes = (typeSig: string, fallbackMinBytes: number): number => {
  switch (typeSig) {
    case 'para':
      return ICC_PARA_MIN_BYTES;
    case 'mluc':
      return ICC_MLUC_MIN_BYTES;
    case 'mft1':
      return ICC_MFT1_MIN_BYTES;
    case 'mft2':
      return ICC_MFT2_MIN_BYTES;
    default:
      return fallbackMinBytes;
  }
};

const ALLOWED_PCS = new Set(['XYZ ', 'Lab ']);
/**
 * ISO 15076-1 Table 19 colour space signatures mapped to channel counts.
 */
const ICC_COLOR_SPACE_CHANNELS: Readonly<Record<string, number>> = {
  'XYZ ': 3,
  'Lab ': 3,
  'Luv ': 3,
  YCbr: 3,
  'Yxy ': 3,
  'RGB ': 3,
  GRAY: 1,
  'HSV ': 3,
  'HLS ': 3,
  CMYK: 4,
  'CMY ': 3,
  '2CLR': 2,
  '3CLR': 3,
  '4CLR': 4,
  '5CLR': 5,
  '6CLR': 6,
  '7CLR': 7,
  '8CLR': 8,
  '9CLR': 9,
  ACLR: 10,
  BCLR: 11,
  CCLR: 12,
  DCLR: 13,
  ECLR: 14,
  FCLR: 15,
};
const REQUIRED_COMMON_TAGS = ['desc', 'cprt', 'wtpt'] as const;
const REQUIRED_DEVICELINK_TAGS = ['desc', 'cprt', 'pseq'] as const;
const A2B_TAGS = ['A2B0', 'A2B1', 'A2B2'] as const;
const B2A_TAGS = ['B2A0', 'B2A1', 'B2A2'] as const;
const RGB_MATRIX_TAGS = ['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC'] as const;
const STANDARD_SINGLE_XYZ_TAGS = ['wtpt', 'bkpt', 'lumi', 'rXYZ', 'gXYZ', 'bXYZ'] as const;
const STANDARD_TRC_TAGS = ['rTRC', 'gTRC', 'bTRC', 'kTRC'] as const;
// In ICC specs (ISO 15076-1), lut8Type is encoded as 'mft1' and lut16Type as 'mft2'.
// `mAB `, `mBA `, and `para` were introduced in ICC v4 and are invalid in ICC v2.
const ALLOWED_LUT_TYPES_V2 = new Set(['mft1', 'mft2']);
const ALLOWED_A2B_LUT_TYPES_V4 = new Set(['mft1', 'mft2', 'mAB ']);
const ALLOWED_B2A_LUT_TYPES_V4 = new Set(['mft1', 'mft2', 'mBA ']);
const ALLOWED_TEXT_DESC_TYPES_V2 = new Set(['desc']);
const ALLOWED_TEXT_TYPES_V2 = new Set(['text']);
const ALLOWED_MLUC_ONLY_TYPES = new Set(['mluc']);
const ALLOWED_TRC_TYPES_V2 = new Set(['curv']);
const ALLOWED_TRC_TYPES_V4 = new Set(['curv', 'para']);
const ALLOWED_XYZ_TYPES = new Set(['XYZ ']);
const ALLOWED_NCL2_TYPES = new Set(['ncl2']);
const ALLOWED_PSEQ_TYPES = new Set(['pseq']);
const ICC_PSEQ_MIN_BYTES = 12;

/**
 * Returns the number of colour channels defined by an ICC colour space
 * signature (ISO 15076-1 Table 19), preserving trailing spaces.
 *
 * @param colorSpace - 4-character ICC colour space signature (e.g. `'CMYK'`, `'RGB '`, `'4CLR'`).
 * @returns Channel count, or `undefined` when the signature is unrecognized.
 * @throws This function does not throw.
 */
export const getIccColorSpaceChannelCount = (colorSpace: string): number | undefined =>
  Object.prototype.hasOwnProperty.call(ICC_COLOR_SPACE_CHANNELS, colorSpace)
    ? ICC_COLOR_SPACE_CHANNELS[colorSpace]
    : undefined;

/**
 * Reads the 4-byte signature at an offset as a latin1 string.
 *
 * @param bytes - Profile bytes.
 * @param offset - Byte offset.
 * @returns 4-character signature.
 * @throws This function does not throw.
 */
const readSignature = (bytes: Uint8Array, offset: number): string => {
  let out = '';
  for (let i = 0; i < ICC_SIGNATURE_BYTES; i++) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
};

export type InspectIccProfileOptions = {
  /**
   * Allows ICC v4.x minor versions newer than 4.2 (e.g. v4.4 `colord/sRGB.icc`).
   * Use ONLY for source raster profiles that will be color-converted and stripped
   * (`+profile icc,icm`) before entering the output PDF/X-4. Never set this for
   * OutputIntent or embedded `/ICCBased` profiles.
   */
  allowNewerVersion?: boolean;
  /**
   * When true, enforces full ISO 15076-1 §8.5 required tag compliance on
   * non-GRAY Output (`prtr`) profiles (`A2B0/1/2`, `B2A0/1/2`, and `gamt`).
   * Defaults to `false` to remain compatible with minimal intent-specific profiles.
   */
  strictOutputTags?: boolean;
};

/**
 * Checks whether an ICC version tuple belongs to one of the ICC versions
 * allowed by ISO 15930-7 (ICC.1:1998-09 through ISO 15076-1:2005).
 *
 * @param major - Major version byte.
 * @param minor - Minor version nibble.
 * @param bugfix - Bugfix version nibble (ISO 15076-1 §7.2.4 requires 0).
 * @param allowNewerVersion - When true, permits ICC v4 minor versions > 2 for transient source profiles.
 * @returns True when the version is allowed.
 * @throws This function does not throw.
 */
const isAllowedVersion = (
  major: number,
  minor: number,
  bugfix: number,
  allowNewerVersion = false,
): boolean => {
  if (bugfix !== 0) return false;
  if (major === ICC_MAJOR_V2) return minor <= MAX_V2_MINOR_VERSION;
  if (major === ICC_MAJOR_V4) return allowNewerVersion || minor <= MAX_V4_MINOR_VERSION;
  return false;
};

/**
 * Validates an ICC `multiLocalizedUnicodeType` (`mluc`) element per ISO 15076-1 §10.13
 * and returns its maximum referenced byte offset (relative to `baseOffset`).
 */
const assertValidUtf16BeRange = (
  view: DataView,
  startOffset: number,
  byteLength: number,
  label: string,
): void => {
  const unitCount = byteLength / 2;
  for (let i = 0; i < unitCount; i += 1) {
    const code = view.getUint16(startOffset + i * 2, false);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < unitCount ? view.getUint16(startOffset + (i + 1) * 2, false) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      } else {
        throw new Error(
          `${label} contains an unpaired high UTF-16BE surrogate (0x${code.toString(16)})`,
        );
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error(
        `${label} contains an unpaired low UTF-16BE surrogate (0x${code.toString(16)})`,
      );
    }
  }
};

const assertValidAsciiRange = (
  bytes: Uint8Array,
  startOffset: number,
  endOffset: number,
  label: string,
): void => {
  for (let i = startOffset; i < endOffset; i += 1) {
    const value = bytes[i] ?? 0;
    if (value > 0x7f) {
      throw new Error(`${label} must contain only 7-bit ASCII bytes (got 0x${value.toString(16)})`);
    }
  }
};

const validateMlucElement = (
  view: DataView,
  baseOffset: number,
  maxLength: number,
  label: string,
): number => {
  if (maxLength < ICC_MLUC_MIN_BYTES) {
    throw new Error(`${label} (mluc) is truncated (${maxLength} < ${ICC_MLUC_MIN_BYTES} bytes)`);
  }
  const reserved = view.getUint32(baseOffset + 4, false);
  if (reserved !== 0) {
    throw new Error(
      `${label} (mluc) reserved bytes 4..7 must be 0 (got 0x${reserved.toString(16)}, ISO 15076-1 §10.13)`,
    );
  }
  const recordCount = view.getUint32(baseOffset + 8, false);
  const recordSize = view.getUint32(baseOffset + 12, false);
  if (recordCount === 0) {
    throw new Error(`${label} (mluc) must contain at least one record (ISO 15076-1 §10.13)`);
  }
  if (recordSize !== 12) {
    throw new Error(`${label} (mluc) recordSize ${recordSize} must be 12`);
  }
  const recordsEnd = 16 + recordCount * recordSize;
  if (!Number.isSafeInteger(recordsEnd) || recordsEnd > maxLength) {
    throw new Error(`${label} (mluc) record table (${recordsEnd}) exceeds tag length ${maxLength}`);
  }
  const seenLocales = new Set<number>();
  const stringRangesByKey = new Map<string, { start: number; end: number; record: number }>();
  let maxEnd = recordsEnd;
  for (let r = 0; r < recordCount; r += 1) {
    const recOff = baseOffset + 16 + r * recordSize;
    const localeKey = view.getUint32(recOff, false);
    if (seenLocales.has(localeKey)) {
      throw new Error(
        `${label} (mluc) contains duplicate locale 0x${localeKey.toString(16).padStart(8, '0')} (ISO 15076-1 §10.13)`,
      );
    }
    seenLocales.add(localeKey);
    const strLen = view.getUint32(recOff + 4, false);
    const strOffset = view.getUint32(recOff + 8, false);
    if (strLen % 2 !== 0) {
      throw new Error(
        `${label} (mluc) record ${r} string length ${strLen} must be even (UTF-16BE, ISO 15076-1 §10.13)`,
      );
    }
    if (strLen > 0 && strOffset % 2 !== 0) {
      throw new Error(
        `${label} (mluc) record ${r} string offset ${strOffset} must be 2-byte aligned (UTF-16BE, ISO 15076-1 §10.13)`,
      );
    }
    if (strLen > 0 && strOffset < recordsEnd) {
      throw new Error(
        `${label} (mluc) record ${r} string offset ${strOffset} overlaps record table (${recordsEnd})`,
      );
    }
    if (!Number.isSafeInteger(strOffset + strLen) || strOffset + strLen > maxLength) {
      throw new Error(
        `${label} (mluc) record ${r} string [${strOffset}, ${strOffset + strLen}) exceeds tag length ${maxLength}`,
      );
    }
    if (strLen > 0) {
      assertValidUtf16BeRange(view, baseOffset + strOffset, strLen, `${label} (mluc) record ${r}`);
      const end = strOffset + strLen;
      if (end > maxEnd) maxEnd = end;
      const key = `${strOffset}:${end}`;
      if (!stringRangesByKey.has(key)) {
        stringRangesByKey.set(key, { start: strOffset, end, record: r });
      }
    }
  }
  const sortedStrRanges = Array.from(stringRangesByKey.values()).sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
  for (let i = 1; i < sortedStrRanges.length; i += 1) {
    const prev = sortedStrRanges[i - 1]!;
    const curr = sortedStrRanges[i]!;
    if (curr.start < prev.end) {
      throw new Error(
        `${label} (mluc) string ranges [${prev.start}, ${prev.end}) and [${curr.start}, ${curr.end}) partially overlap (ISO 15076-1 §10.13)`,
      );
    }
  }
  return maxEnd;
};

/**
 * Parses the ICC header and tag table, verifying structure, allowed version,
 * PCS, duplicate tags, tag type signatures, and required output-profile tags
 * for CMYK `prtr` profiles.
 *
 * Intentionally relaxes the strict `A2B0`/`B2A0` requirement for `prtr`,
 * `mntr`/`scnr` (non-matrix/non-GRAY), and `spac` classes to accept any
 * present `A2B0`/`A2B1`/`A2B2` (and `B2A0`/`B2A1`/`B2A2` where applicable) so
 * real press profiles that provide intent-specific transform tags pass.
 *
 * @param bytes - Complete ICC profile bytes.
 * @param options - Optional inspection options (e.g. `allowNewerVersion` for transient source profiles).
 * @returns Parsed profile facts and `isPdfx4CmykOutputProfile`.
 * @throws {Error} When the profile is truncated, malformed, uses an unsupported
 *   version/PCS, contains duplicate tag signatures or invalid tag types, has
 *   out-of-range tag data, or lacks required class/transform tags.
 */
export const inspectIccProfile = (
  bytes: Uint8Array,
  options?: InspectIccProfileOptions,
): IccProfileInfo => {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error('ICC profile input must be a Uint8Array');
  }
  if (bytes.byteLength < ICC_MIN_SIZE) {
    throw new Error(`ICC profile is truncated (${bytes.byteLength} bytes, need at least ${ICC_MIN_SIZE})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredSize = view.getUint32(0, false);
  if (declaredSize !== bytes.byteLength) {
    throw new Error(
      `ICC profile declared size ${declaredSize} does not match stream size ${bytes.byteLength}`,
    );
  }
  if (readSignature(bytes, ICC_SIGNATURE_OFFSET) !== 'acsp') {
    throw new Error('ICC profile is missing the acsp signature');
  }

  const major = bytes[ICC_VERSION_OFFSET] ?? 0;
  const minorByte = bytes[ICC_VERSION_OFFSET + 1] ?? 0;
  const minor = minorByte >> ICC_MINOR_NIBBLE_SHIFT;
  const bugfix = minorByte & ICC_BUGFIX_NIBBLE_MASK;
  const reserved10 = bytes[ICC_VERSION_OFFSET + 2] ?? 0;
  const reserved11 = bytes[ICC_VERSION_OFFSET + 3] ?? 0;
  const version = `${major}.${minor}.${bugfix}`;
  if (reserved10 !== 0 || reserved11 !== 0) {
    throw new Error(`ICC profile header reserved version bytes must be 0 (got ${reserved10}, ${reserved11})`);
  }
  if (!isAllowedVersion(major, minor, bugfix, options?.allowNewerVersion)) {
    throw new Error(`ICC profile version ${version} is not allowed by PDF/X-4`);
  }

  const deviceClass = readSignature(bytes, ICC_CLASS_OFFSET);
  const colorSpace = readSignature(bytes, ICC_COLOR_SPACE_OFFSET);
  const channels = getIccColorSpaceChannelCount(colorSpace);
  if (channels === undefined) {
    throw new Error(`ICC profile colour space "${colorSpace}" is unrecognized`);
  }
  if (deviceClass === 'abst' && !ALLOWED_PCS.has(colorSpace)) {
    // Abstract profiles transform PCS to PCS (ISO 15076-1 §8.6).
    throw new Error(
      `ICC Abstract profile colour space "${colorSpace}" is invalid (expected XYZ or Lab)`,
    );
  }
  const pcs = readSignature(bytes, ICC_PCS_OFFSET);
  if (deviceClass === 'link') {
    // DeviceLink profiles map device space to device space (ISO 15076-1 §8.7).
    if (getIccColorSpaceChannelCount(pcs) === undefined) {
      throw new Error(`ICC DeviceLink destination colour space "${pcs}" is invalid`);
    }
  } else if (!ALLOWED_PCS.has(pcs)) {
    throw new Error(`ICC profile PCS "${pcs}" is invalid (expected XYZ or Lab)`);
  }

  const dtYear = view.getUint16(ICC_DATETIME_OFFSET, false);
  const dtMonth = view.getUint16(ICC_DATETIME_OFFSET + 2, false);
  const dtDay = view.getUint16(ICC_DATETIME_OFFSET + 4, false);
  const dtHour = view.getUint16(ICC_DATETIME_OFFSET + 6, false);
  const dtMinute = view.getUint16(ICC_DATETIME_OFFSET + 8, false);
  const dtSecond = view.getUint16(ICC_DATETIME_OFFSET + 10, false);
  const isAllZeroDateTime =
    dtYear === 0 &&
    dtMonth === 0 &&
    dtDay === 0 &&
    dtHour === 0 &&
    dtMinute === 0 &&
    dtSecond === 0;
  if (!isAllZeroDateTime) {
    const isLeapYear =
      (dtYear % 4 === 0 && dtYear % 100 !== 0) || dtYear % 400 === 0;
    const daysInMonth =
      dtMonth === 2
        ? isLeapYear
          ? 29
          : 28
        : dtMonth === 4 || dtMonth === 6 || dtMonth === 9 || dtMonth === 11
          ? 30
          : 31;
    if (
      dtYear < 1 ||
      dtMonth < 1 ||
      dtMonth > 12 ||
      dtDay < 1 ||
      dtDay > daysInMonth ||
      dtHour > 23 ||
      dtMinute > 59 ||
      dtSecond > 59
    ) {
      throw new Error(
        `ICC profile header date/time is invalid (${dtYear}-${dtMonth}-${dtDay} ${dtHour}:${dtMinute}:${dtSecond}, ISO 15076-1 §7.2.7)`,
      );
    }
  }
  const flags = view.getUint32(ICC_FLAGS_OFFSET, false);
  if ((flags & ICC_RESERVED_FLAGS_MASK) !== 0) {
    throw new Error(
      `ICC profile header flags 0x${flags.toString(16)} has non-zero reserved bits 2..15 (ISO 15076-1 §7.2.11)`,
    );
  }

  const renderingIntent = view.getUint32(ICC_RENDERING_INTENT_OFFSET, false);
  if (renderingIntent > ICC_MAX_RENDERING_INTENT) {
    throw new Error(
      `ICC profile header rendering intent ${renderingIntent} is invalid (expected 0..3 per ISO 15076-1 §7.2.15)`,
    );
  }
  const illumX = view.getInt32(ICC_PCS_ILLUMINANT_OFFSET, false);
  const illumY = view.getInt32(ICC_PCS_ILLUMINANT_OFFSET + 4, false);
  const illumZ = view.getInt32(ICC_PCS_ILLUMINANT_OFFSET + 8, false);
  if (
    illumX !== ICC_D50_ILLUMINANT_X ||
    illumY !== ICC_D50_ILLUMINANT_Y ||
    illumZ !== ICC_D50_ILLUMINANT_Z
  ) {
    throw new Error(
      `ICC profile header PCS illuminant (${illumX}, ${illumY}, ${illumZ}) does not match D50 (ISO 15076-1 §7.2.16)`,
    );
  }
  for (let offset = ICC_RESERVED_OFFSET; offset < ICC_TAG_TABLE_OFFSET; offset += 1) {
    if ((bytes[offset] ?? 0) !== 0) {
      throw new Error(
        `ICC profile header reserved byte at offset ${offset} must be 0 (ISO 15076-1 §7.2.19)`,
      );
    }
  }

  const tagCount = view.getUint32(ICC_TAG_TABLE_OFFSET, false);
  const tagTableEnd = ICC_TAG_TABLE_OFFSET + ICC_TAG_COUNT_BYTES + tagCount * ICC_TAG_RECORD_SIZE;
  if (tagCount === 0 || tagTableEnd > declaredSize) {
    throw new Error(`ICC profile tag table (${tagCount} tags) exceeds declared size ${declaredSize}`);
  }

  const tags = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < tagCount; i++) {
    const recordOffset = ICC_TAG_TABLE_OFFSET + ICC_TAG_COUNT_BYTES + i * ICC_TAG_RECORD_SIZE;
    const signature = readSignature(bytes, recordOffset);
    if (tags.has(signature)) {
      throw new Error(`ICC profile contains duplicate tag signature "${signature}"`);
    }
    const offset = view.getUint32(recordOffset + ICC_TAG_OFFSET_FIELD_OFFSET, false);
    const length = view.getUint32(recordOffset + ICC_TAG_LENGTH_FIELD_OFFSET, false);
    if (offset % ICC_TAG_ALIGNMENT_BYTES !== 0) {
      throw new Error(`ICC profile tag ${signature} offset ${offset} is not 4-byte aligned`);
    }
    if (offset < tagTableEnd || offset + length > declaredSize || length === 0) {
      throw new Error(
        `ICC profile tag ${signature} range [${offset}, ${offset + length}) is outside valid tag data area [${tagTableEnd}, ${declaredSize})`,
      );
    }
    tags.set(signature, { offset, length });
  }

  // Deduplicate identical [offset, end) ranges (ISO 15076-1 §7.3.1 allows shared identical tags),
  // then sort-and-sweep in O(N log N) to detect any partial/contained overlap without O(N^2) DoS.
  const dedupedByRange = new Map<string, { signature: string; offset: number; end: number }>();
  for (const [signature, range] of tags.entries()) {
    const end = range.offset + range.length;
    const key = `${range.offset}:${end}`;
    if (!dedupedByRange.has(key)) {
      dedupedByRange.set(key, { signature, offset: range.offset, end });
    }
  }
  const sortedRanges = Array.from(dedupedByRange.values()).sort(
    (a, b) => a.offset - b.offset || a.end - b.end,
  );
  for (let i = 1; i < sortedRanges.length; i += 1) {
    const prev = sortedRanges[i - 1]!;
    const curr = sortedRanges[i]!;
    if (curr.offset < prev.end) {
      throw new Error(
        `ICC profile tags "${prev.signature}" [${prev.offset}, ${prev.end}) and "${curr.signature}" [${curr.offset}, ${curr.end}) partially overlap (ISO 15076-1 §7.3.1)`,
      );
    }
  }

  const hasAnyTag = (names: readonly string[]): boolean =>
    names.some((name) => {
      const tag = tags.get(name);
      return tag !== undefined && tag.length > 0;
    });

  const assertTagType = (
    tagName: string,
    allowedTypes: ReadonlySet<string>,
    minBytes: number,
  ): string | undefined => {
    const tag = tags.get(tagName);
    if (tag === undefined) return undefined;
    if (tag.length < minBytes) {
      throw new Error(`ICC profile tag ${tagName} is truncated (${tag.length} < ${minBytes} bytes)`);
    }
    const typeSig = readSignature(bytes, tag.offset);
    if (!allowedTypes.has(typeSig)) {
      throw new Error(`ICC profile tag ${tagName} has invalid type signature "${typeSig}"`);
    }
    const typeMinBytes = getTagTypeMinBytes(typeSig, minBytes);
    if (tag.length < typeMinBytes) {
      throw new Error(`ICC profile tag ${tagName} (${typeSig}) is truncated (${tag.length} < ${typeMinBytes} bytes)`);
    }
    if (view.getUint32(tag.offset + 4, false) !== 0) {
      throw new Error(
        `ICC profile tag ${tagName} (${typeSig}) reserved bytes 4..7 must be 0 (ISO 15076-1 §10.1)`,
      );
    }
    if (typeSig === 'mAB ' || typeSig === 'mBA ') {
      const isA2B = typeSig === 'mAB ';
      const inCh = bytes[tag.offset + 8] ?? 0;
      const outCh = bytes[tag.offset + 9] ?? 0;
      if (view.getUint16(tag.offset + 10, false) !== 0) {
        throw new Error(
          `ICC profile tag ${tagName} (${typeSig}) reserved bytes 10..11 must be 0 (ISO 15076-1 §10.10/§10.11)`,
        );
      }
      if (inCh < 1 || inCh > 16 || outCh < 1 || outCh > 16) {
        throw new Error(
          `ICC profile tag ${tagName} (${typeSig}) invalid channel count (${inCh} -> ${outCh})`,
        );
      }
      const bCurveOffset = view.getUint32(tag.offset + 12, false);
      const matrixOffset = view.getUint32(tag.offset + 16, false);
      const mCurveOffset = view.getUint32(tag.offset + 20, false);
      const clutOffset = view.getUint32(tag.offset + 24, false);
      const aCurveOffset = view.getUint32(tag.offset + 28, false);
      if (bCurveOffset === 0) {
        throw new Error(
          `ICC profile tag ${tagName} (${typeSig}) is missing required bCurveOffset`,
        );
      }
      const matrixCh = isA2B ? outCh : inCh;
      if (matrixOffset !== 0) {
        if (mCurveOffset === 0) {
          throw new Error(
            `ICC profile tag ${tagName} (${typeSig}) matrix requires non-zero mCurveOffset`,
          );
        }
        if (matrixCh !== 3) {
          throw new Error(
            `ICC profile tag ${tagName} (${typeSig}) matrix requires 3 channels on matrix side (got ${matrixCh})`,
          );
        }
      } else if (mCurveOffset !== 0) {
        throw new Error(
          `ICC profile tag ${tagName} (${typeSig}) mCurve requires non-zero matrixOffset`,
        );
      }
      if ((clutOffset !== 0) !== (aCurveOffset !== 0)) {
        throw new Error(
          `ICC profile tag ${tagName} (${typeSig}) clutOffset and aCurveOffset must both be set or both be 0`,
        );
      }
      const tagEnd = tag.offset + tag.length;
      const validateCurveSequence = (name: string, relOffset: number, channelCount: number): number => {
        let cur = tag.offset + relOffset;
        let unpaddedEnd = cur;
        for (let ch = 0; ch < channelCount; ch += 1) {
          const rawLen = validateCurveElementBytes(
            bytes,
            view,
            cur,
            tagEnd,
            `ICC profile tag ${tagName} (${typeSig}) ${name}[${ch}]`,
          );
          unpaddedEnd = cur + rawLen;
          if (ch < channelCount - 1) {
            cur += (rawLen + 3) & ~3;
          }
        }
        return unpaddedEnd - tag.offset;
      };
      const subRanges: Array<{ name: string; start: number; end: number }> = [];
      const subOffsets = [
        { name: 'bCurve', offset: bCurveOffset },
        { name: 'matrix', offset: matrixOffset },
        { name: 'mCurve', offset: mCurveOffset },
        { name: 'clut', offset: clutOffset },
        { name: 'aCurve', offset: aCurveOffset },
      ];
      for (const sub of subOffsets) {
        if (sub.offset === 0) continue;
        if (sub.offset < 32 || sub.offset >= tag.length || sub.offset % 4 !== 0) {
          throw new Error(
            `ICC profile tag ${tagName} (${typeSig}) ${sub.name}Offset ${sub.offset} is out of bounds or unaligned (tag length ${tag.length})`,
          );
        }
        if (sub.name === 'bCurve') {
          const end = validateCurveSequence('bCurve', sub.offset, isA2B ? outCh : inCh);
          subRanges.push({ name: sub.name, start: sub.offset, end });
        } else if (sub.name === 'mCurve') {
          const end = validateCurveSequence('mCurve', sub.offset, isA2B ? outCh : inCh);
          subRanges.push({ name: sub.name, start: sub.offset, end });
        } else if (sub.name === 'aCurve') {
          const end = validateCurveSequence('aCurve', sub.offset, isA2B ? inCh : outCh);
          subRanges.push({ name: sub.name, start: sub.offset, end });
        } else if (sub.name === 'matrix') {
          if (sub.offset + 48 > tag.length) {
            throw new Error(
              `ICC profile tag ${tagName} (${typeSig}) matrix exceeds tag length (${sub.offset + 48} > ${tag.length})`,
            );
          }
          subRanges.push({ name: sub.name, start: sub.offset, end: sub.offset + 48 });
        } else if (sub.name === 'clut') {
          if (sub.offset + 20 > tag.length) {
            throw new Error(
              `ICC profile tag ${tagName} (${typeSig}) clut header exceeds tag length (${sub.offset + 20} > ${tag.length})`,
            );
          }
          const precision = bytes[tag.offset + sub.offset + 16] ?? 0;
          if (precision !== 1 && precision !== 2) {
            throw new Error(
              `ICC profile tag ${tagName} (${typeSig}) clut precision ${precision} is invalid (expected 1 or 2)`,
            );
          }
          if (
            (bytes[tag.offset + sub.offset + 17] ?? 0) !== 0 ||
            (bytes[tag.offset + sub.offset + 18] ?? 0) !== 0 ||
            (bytes[tag.offset + sub.offset + 19] ?? 0) !== 0
          ) {
            throw new Error(
              `ICC profile tag ${tagName} (${typeSig}) clut reserved bytes 17..19 must be 0 (ISO 15076-1 §10.10/§10.11)`,
            );
          }
          let clutEntries = 1;
          for (let d = 0; d < inCh; d += 1) {
            const gp = bytes[tag.offset + sub.offset + d] ?? 0;
            if (gp < 2) {
              throw new Error(
                `ICC profile tag ${tagName} (${typeSig}) clut grid point[${d}] must be >= 2`,
              );
            }
            clutEntries *= gp;
            if (!Number.isSafeInteger(clutEntries)) break;
          }
          const clutBytes = 20 + clutEntries * outCh * precision;
          if (!Number.isSafeInteger(clutEntries) || !Number.isSafeInteger(clutBytes) || sub.offset + clutBytes > tag.length) {
            throw new Error(
              `ICC profile tag ${tagName} (${typeSig}) clut data (${sub.offset + clutBytes}) exceeds tag length ${tag.length}`,
            );
          }
          subRanges.push({ name: sub.name, start: sub.offset, end: sub.offset + clutBytes });
        }
      }
      for (let i = 0; i < subRanges.length; i += 1) {
        const a = subRanges[i]!;
        for (let j = i + 1; j < subRanges.length; j += 1) {
          const b = subRanges[j]!;
          const isIdenticalSharedCurve =
            ICC_MAB_CURVE_SECTIONS.has(a.name) &&
            ICC_MAB_CURVE_SECTIONS.has(b.name) &&
            a.start === b.start &&
            a.end === b.end;
          if (!isIdenticalSharedCurve && a.start < b.end && b.start < a.end) {
            throw new Error(
              `ICC profile tag ${tagName} (${typeSig}) overlapping sub-sections ${a.name} [${a.start}, ${a.end}) and ${b.name} [${b.start}, ${b.end})`,
            );
          }
        }
      }
      if (clutOffset === 0 && inCh !== outCh) {
        throw new Error(
          `ICC profile tag ${tagName} (${typeSig}) requires equal input/output channels when CLUT is absent (got ${inCh} -> ${outCh}, ISO 15076-1 §10.10/§10.11)`,
        );
      }
    } else if (typeSig === 'desc') {
      const asciiCount = view.getUint32(tag.offset + 8, false);
      if (asciiCount < 1) {
        throw new Error(
          `ICC profile tag ${tagName} (desc) asciiCount (${asciiCount}) must be >= 1 including NUL terminator (ICC.1:2001-12 §6.5.17)`,
        );
      }
      const unicodeOffset = ICC_DESC_MIN_BYTES + asciiCount;
      if (!Number.isSafeInteger(unicodeOffset) || unicodeOffset > tag.length) {
        throw new Error(
          `ICC profile tag ${tagName} (desc) asciiCount (${asciiCount}) exceeds tag length ${tag.length}`,
        );
      }
      if (bytes[tag.offset + unicodeOffset - 1] !== 0) {
        throw new Error(
          `ICC profile tag ${tagName} (desc) ASCII string must be NUL-terminated (ICC.1:2001-12 §6.5.17)`,
        );
      }
      assertValidAsciiRange(
        bytes,
        tag.offset + ICC_DESC_MIN_BYTES,
        tag.offset + unicodeOffset - 1,
        `ICC profile tag ${tagName} (desc) ASCII string`,
      );
      const isZeroAlignmentPad = (startOffset: number): boolean => {
        const trailing = tag.length - startOffset;
        return (
          trailing > 0 &&
          trailing < 4 &&
          tag.length % 4 === 0 &&
          bytes
            .subarray(tag.offset + startOffset, tag.offset + tag.length)
            .every((b) => b === 0)
        );
      };
      if (tag.length > unicodeOffset && !isZeroAlignmentPad(unicodeOffset)) {
        if (tag.length < unicodeOffset + 8) {
          throw new Error(
            `ICC profile tag ${tagName} (desc) has truncated Unicode header (${tag.length - unicodeOffset} trailing bytes)`,
          );
        }
        const unicodeCount = view.getUint32(tag.offset + unicodeOffset + 4, false);
        const scriptOffset = unicodeOffset + 8 + unicodeCount * 2;
        if (!Number.isSafeInteger(scriptOffset) || scriptOffset > tag.length) {
          throw new Error(
            `ICC profile tag ${tagName} (desc) unicodeCount (${unicodeCount}) exceeds tag length ${tag.length}`,
          );
        }
        if (unicodeCount > 0) {
          assertValidUtf16BeRange(
            view,
            tag.offset + unicodeOffset + 8,
            unicodeCount * 2,
            `ICC profile tag ${tagName} (desc) Unicode`,
          );
        }
        if (tag.length > scriptOffset && !isZeroAlignmentPad(scriptOffset)) {
          if (tag.length < scriptOffset + 3) {
            throw new Error(
              `ICC profile tag ${tagName} (desc) has truncated ScriptCode header (${tag.length - scriptOffset} trailing bytes)`,
            );
          }
          const scriptCount = bytes[tag.offset + scriptOffset + 2] ?? 0;
          if (scriptCount > 67) {
            throw new Error(
              `ICC profile tag ${tagName} (desc) scriptCount ${scriptCount} exceeds maximum 67`,
            );
          }
          if (scriptOffset + 3 + scriptCount > tag.length) {
            throw new Error(
              `ICC profile tag ${tagName} (desc) scriptCount (${scriptCount}) exceeds tag length ${tag.length}`,
            );
          }
          const scriptEnd = Math.min(tag.length, scriptOffset + 3 + 67);
          const scriptTrailing = tag.length - scriptEnd;
          if (scriptTrailing > 0) {
            // Real-world v2 encoders (e.g. WAN-IFRAnewspaper26v5.icc) occasionally include
            // 1–3 trailing NUL padding bytes even when tag.length is not a multiple of 4.
            const isSmallZeroPad =
              scriptTrailing < 4 &&
              bytes
                .subarray(tag.offset + scriptEnd, tag.offset + tag.length)
                .every((b) => b === 0);
            if (!isSmallZeroPad) {
              throw new Error(
                `ICC profile tag ${tagName} (desc) contains ${scriptTrailing} unexpected trailing bytes`,
              );
            }
          }
        }
      }
    } else if (typeSig === 'text') {
      if (tag.length < ICC_CPRT_TEXT_MIN_BYTES) {
        throw new Error(
          `ICC profile tag ${tagName} (text) is truncated (${tag.length} < ${ICC_CPRT_TEXT_MIN_BYTES} bytes, ISO 15076-1 §10.20)`,
        );
      }
      if (bytes[tag.offset + tag.length - 1] !== 0) {
        throw new Error(
          `ICC profile tag ${tagName} (text) ASCII string must be NUL-terminated (ISO 15076-1 §10.20)`,
        );
      }
      assertValidAsciiRange(
        bytes,
        tag.offset + 8,
        tag.offset + tag.length - 1,
        `ICC profile tag ${tagName} (text) ASCII string`,
      );
    } else if (typeSig === 'ncl2') {
      const count = view.getUint32(tag.offset + 12, false);
      const numDeviceCoords = view.getUint32(tag.offset + 16, false);
      if (numDeviceCoords > 15) {
        throw new Error(
          `ICC profile tag ${tagName} (ncl2) numDeviceCoords ${numDeviceCoords} exceeds maximum 15`,
        );
      }
      const recordBytes = 38 + numDeviceCoords * 2;
      const minPayload = ICC_NCL2_MIN_BYTES + count * recordBytes;
      if (!Number.isSafeInteger(minPayload) || minPayload > tag.length) {
        throw new Error(
          `ICC profile tag ${tagName} (ncl2) payload (${minPayload}) exceeds tag length ${tag.length}`,
        );
      }
    } else if (typeSig === 'mluc') {
      const maxEnd = validateMlucElement(view, tag.offset, tag.length, `ICC profile tag ${tagName}`);
      const trailing = tag.length - maxEnd;
      if (trailing > 0) {
        const isPad =
          trailing < 4 &&
          tag.length % 4 === 0 &&
          bytes.subarray(tag.offset + maxEnd, tag.offset + tag.length).every((b) => b === 0);
        if (!isPad) {
          throw new Error(
            `ICC profile tag ${tagName} (mluc) contains ${trailing} unexpected trailing bytes`,
          );
        }
      }
    } else if (typeSig === 'mft1') {
      const inCh = bytes[tag.offset + 8] ?? 0;
      const outCh = bytes[tag.offset + 9] ?? 0;
      const gridPoints = bytes[tag.offset + 10] ?? 0;
      if ((bytes[tag.offset + 11] ?? 0) !== 0) {
        throw new Error(
          `ICC profile tag ${tagName} (mft1) reserved byte 11 must be 0 (ISO 15076-1 §10.9)`,
        );
      }
      if (inCh < 1 || outCh < 1 || gridPoints < 2) {
        throw new Error(
          `ICC profile tag ${tagName} (mft1) invalid channels/gridPoints (${inCh}, ${outCh}, ${gridPoints})`,
        );
      }
      const clutEntries = Math.pow(gridPoints, inCh);
      const minPayload = 48 + 256 * inCh + clutEntries * outCh + 256 * outCh;
      if (!Number.isSafeInteger(clutEntries) || !Number.isSafeInteger(minPayload) || minPayload > tag.length) {
        throw new Error(
          `ICC profile tag ${tagName} (mft1) payload (${minPayload}) exceeds tag length ${tag.length}`,
        );
      }
    } else if (typeSig === 'mft2') {
      const inCh = bytes[tag.offset + 8] ?? 0;
      const outCh = bytes[tag.offset + 9] ?? 0;
      const gridPoints = bytes[tag.offset + 10] ?? 0;
      if ((bytes[tag.offset + 11] ?? 0) !== 0) {
        throw new Error(
          `ICC profile tag ${tagName} (mft2) reserved byte 11 must be 0 (ISO 15076-1 §10.8)`,
        );
      }
      if (inCh < 1 || outCh < 1 || gridPoints < 2) {
        throw new Error(
          `ICC profile tag ${tagName} (mft2) invalid channels/gridPoints (${inCh}, ${outCh}, ${gridPoints})`,
        );
      }
      const inEnt = view.getUint16(tag.offset + 48, false);
      const outEnt = view.getUint16(tag.offset + 50, false);
      if (inEnt < 2 || inEnt > 4096 || outEnt < 2 || outEnt > 4096) {
        throw new Error(
          `ICC profile tag ${tagName} (mft2) table entry counts (${inEnt}, ${outEnt}) must be in 2–4096`,
        );
      }
      const clutEntries = Math.pow(gridPoints, inCh);
      const minPayload = 52 + 2 * inEnt * inCh + 2 * clutEntries * outCh + 2 * outEnt * outCh;
      if (!Number.isSafeInteger(clutEntries) || !Number.isSafeInteger(minPayload) || minPayload > tag.length) {
        throw new Error(
          `ICC profile tag ${tagName} (mft2) payload (${minPayload}) exceeds tag length ${tag.length}`,
        );
      }
    } else if (typeSig === 'curv' || typeSig === 'para') {
      const rawLen = validateCurveElementBytes(
        bytes,
        view,
        tag.offset,
        tag.offset + tag.length,
        `ICC profile tag ${tagName}`,
      );
      if (tag.length > rawLen) {
        const trailing = tag.length - rawLen;
        const isZeroAlignPad =
          trailing < 4 &&
          tag.length % 4 === 0 &&
          bytes
            .subarray(tag.offset + rawLen, tag.offset + tag.length)
            .every((b) => b === 0);
        if (!isZeroAlignPad) {
          throw new Error(
            `ICC profile tag ${tagName} (${typeSig}) has ${trailing} unexpected trailing bytes (expected ${rawLen}, ISO 15076-1 §10.5/§10.15)`,
          );
        }
      }
    } else if (typeSig === 'XYZ ') {
      if ((tag.length - 8) % 12 !== 0) {
        throw new Error(
          `ICC profile tag ${tagName} (XYZ ) length ${tag.length} must be 8 + 12*n bytes (ISO 15076-1 §10.27)`,
        );
      }
    }
    return typeSig;
  };

  // Validate required common tags (DeviceLink profiles have no PCS white point).
  const requiredTags = deviceClass === 'link' ? REQUIRED_DEVICELINK_TAGS : REQUIRED_COMMON_TAGS;
  for (const required of requiredTags) {
    if (!tags.has(required)) {
      throw new Error(`ICC profile is missing required tag ${required}`);
    }
  }
const validatePseqTag = (
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  length: number,
  major: number,
  deviceClass: string,
): void => {
  if (length < ICC_PSEQ_MIN_BYTES || offset + ICC_PSEQ_MIN_BYTES > bytes.byteLength) {
    throw new Error(`ICC profile tag pseq is truncated (${length} < ${ICC_PSEQ_MIN_BYTES} bytes)`);
  }
  const count = view.getUint32(offset + 8, false);
  if (count === 0) {
    if (deviceClass === 'link') {
      throw new Error(
        'ICC DeviceLink profile tag pseq must contain at least one profile description (ISO 15076-1 §8.7)',
      );
    }
    if (length !== ICC_PSEQ_MIN_BYTES) {
      throw new Error(
        `ICC profile tag pseq with count 0 has trailing bytes (${length} != ${ICC_PSEQ_MIN_BYTES})`,
      );
    }
    return;
  }
  if (count > Math.floor((length - ICC_PSEQ_MIN_BYTES) / 20)) {
    throw new Error(
      `ICC profile tag pseq count ${count} exceeds tag length ${length} (ISO 15076-1 §10.17)`,
    );
  }
  const end = offset + length;
  let cursor = offset + ICC_PSEQ_MIN_BYTES;
  const readEmbeddedTextDesc = (label: string, nextKind: 'mluc' | 'entry' | 'end'): void => {
    if (cursor + 8 > end) {
      throw new Error(`ICC profile tag pseq ${label} is truncated at offset ${cursor - offset}`);
    }
    const subSig = readSignature(bytes, cursor);
    if (major === ICC_MAJOR_V4) {
      if (subSig !== 'mluc') {
        throw new Error(
          `ICC profile tag pseq ${label} has invalid type signature "${subSig}" (expected "mluc" for v4)`,
        );
      }
      const maxEnd = validateMlucElement(view, cursor, end - cursor, `ICC profile tag pseq ${label}`);
      const unpadded = cursor + maxEnd;
      const padded = cursor + ((maxEnd + 3) & ~3);
      if (padded === unpadded) {
        cursor = unpadded;
      } else if (nextKind === 'end') {
        if (padded <= end) {
          for (let p = unpadded; p < padded; p += 1) {
            if (bytes[p] !== 0) {
              throw new Error(`ICC profile tag pseq ${label} (mluc) has non-zero trailing padding byte`);
            }
          }
          cursor = padded;
        } else {
          cursor = unpadded;
        }
      } else if (nextKind === 'mluc') {
        if (unpadded + 4 <= end && readSignature(bytes, unpadded) === 'mluc') {
          cursor = unpadded;
        } else if (
          padded + 4 <= end &&
          bytes[unpadded] === 0 &&
          bytes[unpadded + 1] === 0 &&
          readSignature(bytes, padded) === 'mluc'
        ) {
          cursor = padded;
        } else {
          cursor = unpadded;
        }
      } else {
        if (unpadded + 24 <= end && readSignature(bytes, unpadded + 20) === 'mluc') {
          cursor = unpadded;
        } else if (
          padded + 24 <= end &&
          bytes[unpadded] === 0 &&
          bytes[unpadded + 1] === 0 &&
          readSignature(bytes, padded + 20) === 'mluc'
        ) {
          cursor = padded;
        } else {
          cursor = unpadded;
        }
      }
      return;
    }
    if (subSig !== 'desc') {
      throw new Error(
        `ICC profile tag pseq ${label} has invalid type signature "${subSig}" (expected "desc" for v2)`,
      );
    }
    if (cursor + ICC_DESC_MIN_BYTES > end) {
      throw new Error(`ICC profile tag pseq ${label} (desc) is truncated`);
    }
    if (view.getUint32(cursor + 4, false) !== 0) {
      throw new Error(
        `ICC profile tag pseq ${label} (desc) reserved bytes 4..7 must be 0 (ISO 15076-1 §10.1)`,
      );
    }
    const asciiCount = view.getUint32(cursor + 8, false);
    if (asciiCount < 1) {
      throw new Error(
        `ICC profile tag pseq ${label} (desc) asciiCount (${asciiCount}) must be >= 1 including NUL terminator (ICC.1:2001-12 §6.5.17)`,
      );
    }
    const unicodeOffset = ICC_DESC_MIN_BYTES + asciiCount;
    if (!Number.isSafeInteger(unicodeOffset) || cursor + unicodeOffset + 8 > end) {
      throw new Error(`ICC profile tag pseq ${label} (desc) exceeds tag length`);
    }
    if (bytes[cursor + unicodeOffset - 1] !== 0) {
      throw new Error(
        `ICC profile tag pseq ${label} (desc) ASCII string must be NUL-terminated (ICC.1:2001-12 §6.5.17)`,
      );
    }
    const unicodeCount = view.getUint32(cursor + unicodeOffset + 4, false);
    const scriptOffset = unicodeOffset + 8 + unicodeCount * 2;
    const totalDesc = scriptOffset + 3 + 67; // fixed 67-byte ScriptCode slot per ICC.1 §10.6
    if (!Number.isSafeInteger(totalDesc) || cursor + totalDesc > end) {
      throw new Error(`ICC profile tag pseq ${label} (desc) ScriptCode payload exceeds tag length`);
    }
    const scriptCount = bytes[cursor + scriptOffset + 2] ?? 0;
    if (scriptCount > 67) {
      throw new Error(
        `ICC profile tag pseq ${label} (desc) scriptCount ${scriptCount} exceeds maximum 67`,
      );
    }
    cursor += totalDesc;
  };
  for (let i = 0; i < count; i += 1) {
    if (cursor + 20 > end) {
      throw new Error(`ICC profile tag pseq entry ${i} header exceeds tag length`);
    }
    cursor += 20;
    readEmbeddedTextDesc(`entry ${i} deviceMfgDesc`, 'mluc');
    readEmbeddedTextDesc(`entry ${i} deviceModelDesc`, i + 1 < count ? 'entry' : 'end');
  }
  if (cursor !== end) {
    throw new Error(
      `ICC profile tag pseq has ${end - cursor} unexpected trailing bytes (ISO 15076-1 §10.17)`,
    );
  }
};

  const descTypes = major === ICC_MAJOR_V4 ? ALLOWED_MLUC_ONLY_TYPES : ALLOWED_TEXT_DESC_TYPES_V2;
  const cprtTypes = major === ICC_MAJOR_V4 ? ALLOWED_MLUC_ONLY_TYPES : ALLOWED_TEXT_TYPES_V2;
  const allowedA2bLutTypes = major === ICC_MAJOR_V4 ? ALLOWED_A2B_LUT_TYPES_V4 : ALLOWED_LUT_TYPES_V2;
  const allowedB2aLutTypes = major === ICC_MAJOR_V4 ? ALLOWED_B2A_LUT_TYPES_V4 : ALLOWED_LUT_TYPES_V2;
  const allowedTrcTypes = major === ICC_MAJOR_V4 ? ALLOWED_TRC_TYPES_V4 : ALLOWED_TRC_TYPES_V2;
  assertTagType('desc', descTypes, major === ICC_MAJOR_V4 ? ICC_MLUC_MIN_BYTES : ICC_DESC_MIN_BYTES);
  assertTagType('cprt', cprtTypes, major === ICC_MAJOR_V4 ? ICC_MLUC_MIN_BYTES : ICC_CPRT_TEXT_MIN_BYTES);

  // Validate type signatures and exact/minimum lengths for standard XYZ, TRC, pseq, ncl2, and chad tags.
  for (const xyzTagName of STANDARD_SINGLE_XYZ_TAGS) {
    if (assertTagType(xyzTagName, ALLOWED_XYZ_TYPES, ICC_XYZ_MIN_BYTES) !== undefined) {
      const xyzTag = tags.get(xyzTagName)!;
      if (xyzTag.length !== ICC_XYZ_MIN_BYTES) {
        throw new Error(
          `ICC profile tag ${xyzTagName} (XYZ ) length ${xyzTag.length} must be exactly ${ICC_XYZ_MIN_BYTES} bytes (1 XYZ triple, ISO 15076-1 §9.2)`,
        );
      }
    }
  }
  for (const trcTagName of STANDARD_TRC_TAGS) {
    assertTagType(trcTagName, allowedTrcTypes, ICC_TRC_MIN_BYTES);
  }
  if (tags.has('pseq')) {
    assertTagType('pseq', ALLOWED_PSEQ_TYPES, ICC_PSEQ_MIN_BYTES);
    const pseqTag = tags.get('pseq')!;
    validatePseqTag(bytes, view, pseqTag.offset, pseqTag.length, major, deviceClass);
  }
  if (tags.has('ncl2')) {
    assertTagType('ncl2', ALLOWED_NCL2_TYPES, ICC_NCL2_MIN_BYTES);
  }
  if (tags.has('chad')) {
    assertTagType('chad', ALLOWED_SF32_TYPES, ICC_CHAD_EXACT_BYTES);
    const chadTag = tags.get('chad')!;
    if (chadTag.length !== ICC_CHAD_EXACT_BYTES) {
      throw new Error(
        `ICC profile tag chad (sf32) length ${chadTag.length} must be exactly ${ICC_CHAD_EXACT_BYTES} bytes (ISO 15076-1 §10.18)`,
      );
    }
  }
  const assertLutChannels = (
    lutName: string,
    expectedIn: number | undefined,
    expectedOut: number | undefined,
  ): void => {
    const tag = tags.get(lutName);
    if (tag === undefined) return;
    const inCh = bytes[tag.offset + 8];
    const outCh = bytes[tag.offset + 9];
    if (expectedIn !== undefined && inCh !== expectedIn) {
      throw new Error(
        `ICC profile tag ${lutName} input channel count ${inCh} does not match expected ${expectedIn}`,
      );
    }
    if (expectedOut !== undefined && outCh !== expectedOut) {
      throw new Error(
        `ICC profile tag ${lutName} output channel count ${outCh} does not match expected ${expectedOut}`,
      );
    }
  };
  const dataChannels = getIccColorSpaceChannelCount(colorSpace);
  const pcsChannels = getIccColorSpaceChannelCount(pcs);
  for (const lutName of A2B_TAGS) {
    if (assertTagType(lutName, allowedA2bLutTypes, ICC_LUT_MIN_BYTES) !== undefined) {
      assertLutChannels(lutName, dataChannels, pcsChannels);
    }
  }
  for (const lutName of B2A_TAGS) {
    if (assertTagType(lutName, allowedB2aLutTypes, ICC_LUT_MIN_BYTES) !== undefined) {
      assertLutChannels(lutName, pcsChannels, dataChannels);
    }
  }
  if (assertTagType('gamt', allowedB2aLutTypes, ICC_LUT_MIN_BYTES) !== undefined) {
    assertLutChannels('gamt', pcsChannels, 1);
  }

  const isPrtrCmyk = deviceClass === 'prtr' && colorSpace === 'CMYK';
  if (deviceClass === 'link') {
    if (!tags.has('A2B0')) {
      throw new Error('ICC DeviceLink profile is missing required tag A2B0');
    }
  } else if (deviceClass === 'prtr') {
    if (colorSpace === 'GRAY') {
      if (!tags.has('kTRC')) {
        throw new Error('ICC gray output profile is missing required tag kTRC');
      }
    } else if (options?.strictOutputTags === true) {
      for (const requiredTag of [...A2B_TAGS, ...B2A_TAGS, 'gamt'] as const) {
        if (!tags.has(requiredTag)) {
          throw new Error(
            `ICC output profile is missing required ISO 15076-1 §8.5 tag ${requiredTag}`,
          );
        }
      }
    } else {
      if (!hasAnyTag(A2B_TAGS)) {
        throw new Error('ICC output profile has no A2B transform tag (A2B0/A2B1/A2B2)');
      }
      if (!hasAnyTag(B2A_TAGS)) {
        throw new Error('ICC output profile has no B2A transform tag (B2A0/B2A1/B2A2)');
      }
    }
  } else if (deviceClass === 'mntr' || deviceClass === 'scnr') {
    if (colorSpace === 'GRAY') {
      if (!tags.has('kTRC')) {
        throw new Error(`ICC ${deviceClass} gray profile is missing required tag kTRC`);
      }
    } else if (colorSpace === 'RGB ') {
      // ISO 15076-1 §8.3.2 / §8.4.2: Matrix/TRC RGB profiles are valid only when PCS is 'XYZ '.
      const hasMatrix = pcs === 'XYZ ' && RGB_MATRIX_TAGS.every((tag) => tags.has(tag));
      if (!hasMatrix && !hasAnyTag(A2B_TAGS)) {
        throw new Error(
          `ICC ${deviceClass} RGB profile must provide matrix/TRC tags (with XYZ PCS) or an A2B transform tag`,
        );
      }
    } else if (!hasAnyTag(A2B_TAGS)) {
      throw new Error(`ICC ${deviceClass} profile must provide an A2B transform tag`);
    }
  } else if (deviceClass === 'spac') {
    if (!hasAnyTag(A2B_TAGS)) {
      throw new Error('ICC colour space profile is missing an A2B transform tag');
    }
    if (!hasAnyTag(B2A_TAGS)) {
      throw new Error('ICC colour space profile is missing a B2A transform tag');
    }
  } else if (deviceClass === 'abst') {
    // ISO 15076-1 §8.6 Abstract Profile requires A2B0 in addition to common tags.
    if (!tags.has('A2B0')) {
      throw new Error('ICC abstract profile is missing required tag A2B0');
    }
  } else if (deviceClass === 'nmcl') {
    // ISO 15076-1 §8.9 NamedColor Profile requires ncl2 in addition to common tags.
    if (!tags.has('ncl2')) {
      throw new Error('ICC named color profile is missing required tag ncl2');
    }
  } else {
    throw new Error(`ICC profile device class "${deviceClass}" is unrecognized`);
  }

  const isPdfx4OutputProfile = PDFX4_OUTPUT_PROFILE_CLASSES.has(deviceClass)
    && PDFX4_OUTPUT_PROFILE_COLOR_SPACES.has(colorSpace);
  return {
    size: declaredSize,
    deviceClass,
    profileClass: deviceClass,
    colorSpace,
    channels,
    version,
    iccVersionBytes: new Uint8Array(bytes.subarray(ICC_VERSION_OFFSET, ICC_VERSION_OFFSET + ICC_UINT32_BYTES)),
    md5Hex: createHash('md5').update(bytes).digest('hex'),
    isPdfx4CmykOutputProfile: isPrtrCmyk,
    isPdfx4OutputProfile,
  };
};

/**
 * Reports whether an ICC profile's tag table contains a given tag signature.
 *
 * Reads only the ICC header (declared size), tag table, and the matching tag
 * record's offset/length bounds — no tag payload is decoded. Malformed,
 * truncated, non-ASCII tag names, or out-of-range records yield `false` instead
 * of throwing, so the PDF/X-1a validator can safely require `A2B1` on an
 * OutputIntent profile.
 *
 * @param profile - ICC profile bytes.
 * @param tag - Exactly 4-character ASCII tag signature (e.g. `'A2B1'`).
 * @returns `true` when the tag table contains a bounds-valid record for `tag`;
 *   `false` when the input is malformed, truncated, non-ASCII, out-of-range, or
 *   the tag is absent.
 * @throws This function does not throw.
 */
export const hasIccTag = (profile: Uint8Array, tag: string): boolean => {
  if (!(profile instanceof Uint8Array) || typeof tag !== 'string') return false;
  if (tag.length !== ICC_SIGNATURE_BYTES) return false;
  for (let i = 0; i < tag.length; i++) {
    if (tag.charCodeAt(i) > ICC_MAX_ASCII_BYTE) return false;
  }
  if (profile.byteLength < ICC_MIN_SIZE) return false;
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  const declaredSize = view.getUint32(0, false);
  if (declaredSize !== profile.byteLength) return false;
  if (readSignature(profile, ICC_SIGNATURE_OFFSET) !== 'acsp') return false;
  const tagCount = view.getUint32(ICC_TAG_TABLE_OFFSET, false);
  const tagTableEnd = ICC_TAG_TABLE_OFFSET + ICC_TAG_COUNT_BYTES + tagCount * ICC_TAG_RECORD_SIZE;
  if (tagCount === 0 || tagTableEnd > declaredSize) return false;
  const seen = new Set<string>();
  const allBounds: Array<{ signature: string; offset: number; length: number; valid: boolean }> = [];
  let targetRecord: { offset: number; length: number } | undefined;
  for (let i = 0; i < tagCount; i++) {
    const recordOffset = ICC_TAG_TABLE_OFFSET + ICC_TAG_COUNT_BYTES + i * ICC_TAG_RECORD_SIZE;
    const signature = readSignature(profile, recordOffset);
    if (seen.has(signature)) return false;
    seen.add(signature);
    const offset = view.getUint32(recordOffset + ICC_TAG_OFFSET_FIELD_OFFSET, false);
    const length = view.getUint32(recordOffset + ICC_TAG_LENGTH_FIELD_OFFSET, false);
    const valid =
      offset % ICC_TAG_ALIGNMENT_BYTES === 0 &&
      offset >= tagTableEnd &&
      length > 0 &&
      offset + length <= declaredSize;
    allBounds.push({ signature, offset, length, valid });
    if (signature === tag) {
      if (!valid) return false;
      targetRecord = { offset, length };
    }
  }
  if (targetRecord === undefined) return false;
  const targetEnd = targetRecord.offset + targetRecord.length;
  for (const other of allBounds) {
    if (other.signature === tag || !other.valid) continue;
    const otherEnd = other.offset + other.length;
    const overlaps = other.offset < targetEnd && targetRecord.offset < otherEnd;
    const identicalShare = other.offset === targetRecord.offset && other.length === targetRecord.length;
    if (overlaps && !identicalShare) {
      return false;
    }
  }
  return true;
};

/**
 * Computes the ICC Profile ID used for PDF/X-4 profile identity comparison.
 *
 * Always computes the canonical MD5 hash specified by ISO 15076-1 §7.2.18 with
 * the flags, rendering intent, and Profile ID bytes zeroed. Never trusts a
 * non-zero stored header Profile ID (`84..99`) so stale or forged IDs on
 * duplicated/edited profiles cannot cause cache or stream collisions.
 * The input bytes are not mutated.
 *
 * @param bytes - Complete ICC profile bytes.
 * @returns Lowercase 32-character hex Profile ID.
 * @throws {Error} When the profile is too short to contain the header fields.
 */
export const getIccProfileId = (bytes: Uint8Array): string => {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error('ICC profile input must be a Uint8Array');
  }
  if (bytes.byteLength < 128) {
    throw new Error(`ICC profile is too short for a valid 128-byte header (${bytes.byteLength} bytes)`);
  }
  const signature = String.fromCharCode(bytes[36]!, bytes[37]!, bytes[38]!, bytes[39]!);
  if (signature !== 'acsp') {
    throw new Error(`Invalid ICC profile signature "${signature}" (expected "acsp")`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredSize = view.getUint32(0, false);
  if (declaredSize !== bytes.byteLength) {
    throw new Error(
      `ICC profile size mismatch: header declares ${declaredSize} bytes but buffer has ${bytes.byteLength} bytes`,
    );
  }
  const copy = Buffer.from(bytes);
  copy.fill(0, ICC_FLAGS_OFFSET, ICC_FLAGS_OFFSET + ICC_UINT32_BYTES);
  copy.fill(0, ICC_RENDERING_INTENT_OFFSET, ICC_RENDERING_INTENT_OFFSET + ICC_UINT32_BYTES);
  copy.fill(0, ICC_PROFILE_ID_OFFSET, ICC_PROFILE_ID_OFFSET + ICC_PROFILE_ID_LENGTH);
  return createHash('md5').update(copy).digest('hex');
};
