/**
 * Adobe Color Book (`.acb`) v1 binary format types and error definitions.
 *
 * Layout (big-endian):
 * - `0..3` ASCII `8BCB`, `4..5` uint16 version, `6..7` uint16 book ID
 * - Unicode strings (uint32 charCount + UTF-16BE code units): title, prefix,
 *   suffix, description
 * - uint16 colorCount, pageSize, pageSelectorOffset, colorSpace
 * - colorCount records: name (Unicode string), 6-byte code, channel bytes
 * - optional 8-byte `spfl` + `spot`/`proc` trailer
 *
 * @module acb/acb-types
 */

/** ASCII file signature at bytes 0..3. */
export const ACB_SIGNATURE = '8BCB';

/** Only ACB format version supported by this implementation. */
export const ACB_VERSION = 1;

/** Defensive maximum input size (20 MB). */
export const ACB_MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Fixed ASCII color-code field length in bytes. */
export const ACB_CODE_BYTES = 6;

/** Big-endian color-space codes stored in the `.acb` header. */
export const ACB_COLOR_SPACE_CODES: Readonly<Record<AcbColorSpace, number>> = {
  RGB: 0,
  CMYK: 2,
  LAB: 7,
};

/** `.acb` color space names. */
export type AcbColorSpace = 'RGB' | 'CMYK' | 'LAB';

/** `.acb` error codes. */
export type AcbErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_SIGNATURE'
  | 'UNSUPPORTED_VERSION'
  | 'TRUNCATED_FILE'
  | 'UNSUPPORTED_COLOR_SPACE'
  | 'INVALID_COLOR_CODE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_TRAILER'
  | 'INVALID_BOOK_FIELD'
  | 'INVALID_CHANNEL_VALUE';

/**
 * Error thrown for any malformed or unsupported `.acb` payload.
 *
 * @param code - Machine-readable error code.
 * @param detail - Optional human-readable detail appended to the message.
 * @throws This class constructor does not throw.
 *
 * @example
 * ```ts
 * throw new AcbError('TRUNCATED_FILE', 'title length exceeds remaining bytes');
 * ```
 */
export class AcbError extends Error {
  /** Machine-readable failure category. */
  readonly code: AcbErrorCode;

  /**
   * Creates an `.acb` parsing or serialization error.
   *
   * @param code - Machine-readable error code.
   * @param detail - Optional human-readable detail appended to the message.
   * @returns Instance of AcbError.
   * @throws This constructor does not throw.
   */
  constructor(code: AcbErrorCode, detail?: string) {
    super(detail === undefined ? `ACB ${code}` : `ACB ${code}: ${detail}`);
    this.name = 'AcbError';
    this.code = code;
  }
}

/** RGB channel values stored in an RGB book: 0–255 per byte. */
export type AcbRgbChannels = {
  r: number;
  g: number;
  b: number;
};

/** CMYK channel percentages stored in a CMYK book: 0–100 with float precision. */
export type AcbCmykChannels = {
  c: number;
  m: number;
  y: number;
  k: number;
};

/** Lab channel values stored in a Lab book: L 0–100, a/b -128–127. */
export type AcbLabChannels = {
  l: number;
  a: number;
  b: number;
};

/** Channel union for an `.acb` record (shape follows the book's colorSpace). */
export type AcbColorChannels = AcbRgbChannels | AcbCmykChannels | AcbLabChannels;

/** Shared metadata for an `.acb` color record. */
export type AcbColorEntryBase = {
  /** Record name (UTF-16BE decoded); empty string for spacer records. */
  name: string;
  /** Trimmed 6-byte code (Latin-1 decoded). */
  code: string;
  /** Exact original 6 code bytes when produced by the parser. */
  rawCode?: Uint8Array;
  /** `true` when `name` was empty (page spacer record). */
  isSpacer?: boolean;
};

/** RGB color record. */
export type AcbRgbColorEntry = AcbColorEntryBase & {
  channels: AcbRgbChannels;
};

/** CMYK color record. */
export type AcbCmykColorEntry = AcbColorEntryBase & {
  channels: AcbCmykChannels;
};

/** Lab color record. */
export type AcbLabColorEntry = AcbColorEntryBase & {
  channels: AcbLabChannels;
};

/** Union of all `.acb` color record variants. */
export type AcbColorEntry = AcbRgbColorEntry | AcbCmykColorEntry | AcbLabColorEntry;

/** Metadata shared by all `.acb` color books. */
export type AcbColorBookBase = {
  /** Format version (must be `1`). */
  version: number;
  /** Adobe color book ID (uint16). Use {@link formatAcbBookId} / {@link parseAcbBookId} when converting to/from `ColorBookRef.bookId: string`. */
  bookId: number;
  /** Display title with `$$$/...=` localization key stripped. */
  title: string;
  /** Original title string exactly as stored in the file, when parsed from bytes. */
  rawTitle?: string;
  /** Name prefix with `$$$/...=` localization key stripped. */
  prefix: string;
  /** Original prefix string as stored in the file, when parsed from bytes. */
  rawPrefix?: string;
  /** Name suffix with `$$$/...=` localization key stripped. */
  suffix: string;
  /** Original suffix string as stored in the file, when parsed from bytes. */
  rawSuffix?: string;
  /** Book description with `$$$/...=` localization key stripped. */
  description: string;
  /** Original description string as stored in the file, when parsed from bytes. */
  rawDescription?: string;
  /** Number of swatches per page (uint16). */
  pageSize: number;
  /** Page selector offset (uint16). */
  pageSelectorOffset: number;
  /** `true` for spot color books (`spflspot`), `false` for process books (`spflproc`). */
  isSpot: boolean;
};

/** RGB `.acb` color book. */
export type AcbRgbColorBook = AcbColorBookBase & {
  colorSpace: 'RGB';
  entries: AcbRgbColorEntry[];
};

/** CMYK `.acb` color book. */
export type AcbCmykColorBook = AcbColorBookBase & {
  colorSpace: 'CMYK';
  entries: AcbCmykColorEntry[];
};

/** Lab `.acb` color book. */
export type AcbLabColorBook = AcbColorBookBase & {
  colorSpace: 'LAB';
  entries: AcbLabColorEntry[];
};

/** Parsed or serializable Adobe Color Book v1. */
export type AcbColorBook = AcbRgbColorBook | AcbCmykColorBook | AcbLabColorBook;

/** Optional parsing controls for {@link parseAcb}. */
export type ParseAcbOptions = {
  /**
   * When `true`, allows non-standard third-party `.acb` files whose
   * `pageSize` is `0` (with `colorCount > 0`) or whose `pageSelectorOffset >= pageSize`.
   * Defaults to `false` (strict Adobe ACB v1 validation).
   */
  allowNonStandardPageSelector?: boolean;
};

/**
 * Converts a numeric `.acb` uint16 `bookId` to the string representation used
 * by `ColorBookRef.bookId`.
 *
 * @param bookId - Numeric `.acb` book ID (uint16 integer 0–65535).
 * @returns Decimal string form of `bookId`.
 * @throws {AcbError} When `bookId` is not an integer in 0–65535.
 */
export const formatAcbBookId = (bookId: number): string => {
  if (!Number.isInteger(bookId) || bookId < 0 || bookId > 0xffff) {
    throw new AcbError('INVALID_BOOK_FIELD', `Invalid ACB bookId: ${String(bookId)}`);
  }
  return String(bookId);
};

/**
 * Parses a string `ColorBookRef.bookId` into a numeric `.acb` uint16 `bookId`.
 *
 * @param bookId - Decimal string representing an integer in 0–65535.
 * @returns Numeric uint16 `bookId`.
 * @throws {AcbError} When `bookId` is not a valid uint16 decimal string.
 */
export const parseAcbBookId = (bookId: string): number => {
  if (typeof bookId !== 'string' || !/^(?:0|[1-9]\d*)$/.test(bookId)) {
    throw new AcbError('INVALID_BOOK_FIELD', `Invalid ACB bookId string: "${String(bookId)}"`);
  }
  const value = Number.parseInt(bookId, 10);
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new AcbError('INVALID_BOOK_FIELD', `ACB bookId out of uint16 range: "${bookId}"`);
  }
  return value;
};

const ASCII_SPACE_BYTE = 0x20;

/**
 * Validates raw 6-byte code passthrough bytes for round-trip preservation (`P1-M9`).
 * Leading/trailing padding (`0x00`/`0x20`) and Latin-1 printable bytes (`0xA0..0xFF`)
 * are allowed for parsed codes, while C0/DEL/C1 control characters
 * (`0x01..0x1F`, `0x7F`, `0x80..0x9F`) and interior NUL (`0x00`) bytes are rejected.
 *
 * @param rawCode - Fixed 6-byte `.acb` color code field.
 * @returns This function does not return a value.
 * @throws {AcbError} `INVALID_COLOR_CODE` when a control byte or interior NUL is present.
 */
export const assertValidRawCodeBytes = (rawCode: Uint8Array): void => {
  let start = 0;
  let end = rawCode.length;
  while (start < end && (rawCode[start] === 0x00 || rawCode[start] === ASCII_SPACE_BYTE)) start += 1;
  while (end > start && (rawCode[end - 1] === 0x00 || rawCode[end - 1] === ASCII_SPACE_BYTE)) end -= 1;
  for (let i = start; i < end; i += 1) {
    const b = rawCode[i] as number;
    if (b === 0x00 || (b >= 0x01 && b <= 0x1f) || b === 0x7f || (b >= 0x80 && b <= 0x9f)) {
      throw new AcbError(
        'INVALID_COLOR_CODE',
        `Raw color code contains forbidden control or interior NUL byte 0x${b.toString(16)} at index ${i}`,
      );
    }
  }
};

/**
 * Rejects lone UTF-16 surrogates (`U+D800..U+DFFF` not forming a valid pair).
 *
 * @param text - String to validate.
 * @param fieldName - Descriptive label used in error messages.
 * @returns This function does not return a value.
 * @throws {AcbError} `INVALID_BOOK_FIELD` when a lone high or low surrogate is present.
 */
export const assertValidUtf16String = (text: string, fieldName: string): void => {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      throw new AcbError(
        'INVALID_BOOK_FIELD',
        `${fieldName} contains a lone UTF-16 high surrogate at index ${i}`,
      );
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new AcbError(
        'INVALID_BOOK_FIELD',
        `${fieldName} contains a lone UTF-16 low surrogate at index ${i}`,
      );
    }
  }
};

/** Options controlling non-standard `.acb` header validation in `serializeAcb`. */
export interface SerializeAcbOptions {
  /**
   * When `true`, allow non-standard `pageSize === 0` / `pageSelectorOffset`
   * combinations matching `parseAcb(..., { allowNonStandardPageSelector: true })`.
   */
  allowNonStandardPageSelector?: boolean;
}
