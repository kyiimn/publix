/**
 * Adobe Color Book (`.acb`) v1 binary parser.
 *
 * Reads the big-endian header, UTF-16BE strings, color records (RGB, inverted
 * CMYK, Lab), preserves spacer records and the optional `spfl` trailer.
 *
 * @module acb/acb-parser
 */

import {
  ACB_CODE_BYTES,
  ACB_COLOR_SPACE_CODES,
  ACB_MAX_FILE_BYTES,
  ACB_SIGNATURE,
  ACB_VERSION,
  AcbError,
  assertValidRawCodeBytes,
  assertValidUtf16String,
  type AcbCmykChannels,
  type AcbCmykColorBook,
  type AcbCmykColorEntry,
  type AcbColorBook,
  type AcbColorSpace,
  type AcbLabChannels,
  type AcbLabColorBook,
  type AcbLabColorEntry,
  type AcbRgbChannels,
  type AcbRgbColorBook,
  type AcbRgbColorEntry,
  type ParseAcbOptions,
} from './acb-types.js';

const SIGNATURE_BYTES = 4;
const MIN_HEADER_BYTES = 8;
const UINT16_BYTES = 2;
const UINT32_BYTES = 4;
const TRAILER_BYTES = 8;
const BYTE_MAX = 255;
const LAB_BYTE_OFFSET = 128;
const STRING_CHUNK_SIZE = 4096;
const LOCALIZATION_PREFIX = '$$$/';
const SPFL_SIGNATURE = 'spfl';
const SPOT_TRAILER = 'spot';
const PROC_TRAILER = 'proc';

/** Big-endian header code to color space name mapping. */
const COLOR_SPACE_BY_CODE: ReadonlyMap<number, AcbColorSpace> = new Map([
  [ACB_COLOR_SPACE_CODES.RGB, 'RGB'],
  [ACB_COLOR_SPACE_CODES.CMYK, 'CMYK'],
  [ACB_COLOR_SPACE_CODES.LAB, 'LAB'],
]);

/** Mutable byte cursor used while parsing one `.acb` buffer. */
type AcbReadState = {
  bytes: Uint8Array;
  offset: number;
};

/** Shared metadata parsed for one color record. */
type AcbEntryBase = {
  name: string;
  code: string;
  rawCode: Uint8Array;
  isSpacer: boolean;
};

/** Discriminated holder for entries parsed for a specific color space. */
type ParsedEntries =
  | { colorSpace: 'RGB'; entries: AcbRgbColorEntry[] }
  | { colorSpace: 'CMYK'; entries: AcbCmykColorEntry[] }
  | { colorSpace: 'LAB'; entries: AcbLabColorEntry[] };

/**
 * Verifies that `byteCount` bytes are available from the current offset.
 *
 * @param state - Byte cursor.
 * @param byteCount - Number of bytes required.
 * @returns This function does not return a value.
 * @throws {AcbError} `TRUNCATED_FILE` when fewer bytes remain.
 */
const ensureRemaining = (state: AcbReadState, byteCount: number): void => {
  if (byteCount < 0 || state.offset + byteCount > state.bytes.byteLength) {
    throw new AcbError(
      'TRUNCATED_FILE',
      `Needed ${byteCount} bytes at offset ${state.offset}, file size ${state.bytes.byteLength}`,
    );
  }
};

/**
 * Decodes raw bytes as a Latin-1 string (1 byte per code unit).
 *
 * @param bytes - Bytes to decode.
 * @returns Latin-1 string.
 * @throws This function does not throw.
 */
const decodeLatin1 = (bytes: Uint8Array): string => {
  let out = '';
  for (const byte of bytes) {
    out += String.fromCharCode(byte);
  }
  return out;
};

/**
 * Reads one unsigned byte from the cursor.
 *
 * @param state - Byte cursor.
 * @returns Byte value 0–255.
 * @throws {AcbError} `TRUNCATED_FILE` when the cursor is at end of buffer.
 */
const readUint8 = (state: AcbReadState): number => {
  ensureRemaining(state, 1);
  const value = state.bytes[state.offset] ?? 0;
  state.offset += 1;
  return value;
};

/**
 * Reads a big-endian uint16 from the cursor.
 *
 * @param state - Byte cursor.
 * @returns Unsigned 16-bit value.
 * @throws {AcbError} `TRUNCATED_FILE` when fewer than 2 bytes remain.
 */
const readUint16 = (state: AcbReadState): number => {
  ensureRemaining(state, UINT16_BYTES);
  const high = state.bytes[state.offset] ?? 0;
  const low = state.bytes[state.offset + 1] ?? 0;
  state.offset += UINT16_BYTES;
  return (high << 8) | low;
};

/**
 * Reads a big-endian uint32 from the cursor.
 *
 * @param state - Byte cursor.
 * @returns Unsigned 32-bit value.
 * @throws {AcbError} `TRUNCATED_FILE` when fewer than 4 bytes remain.
 */
const readUint32 = (state: AcbReadState): number => {
  ensureRemaining(state, UINT32_BYTES);
  const b0 = state.bytes[state.offset] ?? 0;
  const b1 = state.bytes[state.offset + 1] ?? 0;
  const b2 = state.bytes[state.offset + 2] ?? 0;
  const b3 = state.bytes[state.offset + 3] ?? 0;
  state.offset += UINT32_BYTES;
  return b0 * 0x1000000 + (b1 << 16) + (b2 << 8) + b3;
};

/**
 * Reads a fixed-length byte slice (copy) from the cursor.
 *
 * @param state - Byte cursor.
 * @param length - Number of bytes to copy.
 * @returns Copied bytes.
 * @throws {AcbError} `TRUNCATED_FILE` when fewer than `length` bytes remain.
 */
const readBytes = (state: AcbReadState, length: number): Uint8Array => {
  ensureRemaining(state, length);
  // Use `new Uint8Array(subarray)` instead of `.slice()` because Node.js
  // `Buffer.prototype.slice()` returns a zero-copy view aliasing caller memory.
  const slice = new Uint8Array(state.bytes.subarray(state.offset, state.offset + length));
  state.offset += length;
  return slice;
};

/**
 * Reads a `.acb` Unicode string: big-endian uint32 charCount followed by
 * `charCount` UTF-16BE code units.
 *
 * Note: Only empty strings (`name.length === 0`) are classified as spacers;
 * UTF-16 code units are decoded verbatim to preserve original data.
 *
 * @param state - Byte cursor.
 * @returns Decoded JavaScript string (UTF-16 code units preserved).
 * @throws {AcbError} `TRUNCATED_FILE` when the declared character count exceeds the remaining buffer.
 */
const readUnicodeString = (state: AcbReadState): string => {
  const charCount = readUint32(state);
  const byteLength = charCount * 2;
  ensureRemaining(state, byteLength);
  let out = '';
  const chunk: number[] = [];
  for (let index = 0; index < charCount; index++) {
    const high = state.bytes[state.offset] ?? 0;
    const low = state.bytes[state.offset + 1] ?? 0;
    state.offset += 2;
    chunk.push((high << 8) | low);
    if (chunk.length === STRING_CHUNK_SIZE) {
      out += String.fromCharCode(...chunk);
      chunk.length = 0;
    }
  }
  if (chunk.length > 0) {
    out += String.fromCharCode(...chunk);
  }
  assertValidUtf16String(out, 'Unicode string');
  return out;
};

/**
 * Reads the 6-byte color code field, preserving the original bytes and
 * returning the Latin-1 trimmed code.
 *
 * @param state - Byte cursor.
 * @returns Trimmed code string and original 6-byte array.
 * @throws {AcbError} `TRUNCATED_FILE` when fewer than 6 bytes remain, or `INVALID_COLOR_CODE` when control or interior NUL bytes are present.
 */
const readAcbCode = (state: AcbReadState): { code: string; rawCode: Uint8Array } => {
  const rawCode = readBytes(state, ACB_CODE_BYTES);
  assertValidRawCodeBytes(rawCode);
  const code = decodeLatin1(rawCode).replace(/^[\x00 ]+|[\x00 ]+$/g, '');
  return { code, rawCode };
};

/**
 * Reads the shared entry fields (name, code, spacer flag).
 *
 * @param state - Byte cursor.
 * @returns Entry metadata.
 * @throws {AcbError} `TRUNCATED_FILE` when the record is truncated.
 */
const readEntryBase = (state: AcbReadState): AcbEntryBase => {
  const name = readUnicodeString(state);
  const { code, rawCode } = readAcbCode(state);
  return { name, code, rawCode, isSpacer: name.length === 0 };
};

/**
 * Reads an RGB record's three raw channel bytes (0–255).
 *
 * @param state - Byte cursor.
 * @returns RGB channels.
 * @throws {AcbError} `TRUNCATED_FILE` when channel bytes are missing.
 */
const readRgbChannels = (state: AcbReadState): AcbRgbChannels => {
  const r = readUint8(state);
  const g = readUint8(state);
  const b = readUint8(state);
  return { r, g, b };
};

/**
 * Reads a CMYK record's four inverted bytes as 0–100% floats
 * (`((255 - byte) / 255) * 100`).
 *
 * @param state - Byte cursor.
 * @returns CMYK percentages preserving full floating-point precision.
 * @throws {AcbError} `TRUNCATED_FILE` when channel bytes are missing.
 */
const readCmykChannels = (state: AcbReadState): AcbCmykChannels => {
  const cByte = readUint8(state);
  const mByte = readUint8(state);
  const yByte = readUint8(state);
  const kByte = readUint8(state);
  return {
    c: ((BYTE_MAX - cByte) / BYTE_MAX) * 100,
    m: ((BYTE_MAX - mByte) / BYTE_MAX) * 100,
    y: ((BYTE_MAX - yByte) / BYTE_MAX) * 100,
    k: ((BYTE_MAX - kByte) / BYTE_MAX) * 100,
  };
};

/**
 * Reads a Lab record's 3 bytes: `l = (b0/255)*100`, `a = b1 - 128`, `b = b2 - 128`.
 *
 * @param state - Byte cursor.
 * @returns Lab channels.
 * @throws {AcbError} `TRUNCATED_FILE` when channel bytes are missing.
 */
const readLabChannels = (state: AcbReadState): AcbLabChannels => {
  const lByte = readUint8(state);
  const aByte = readUint8(state);
  const bByte = readUint8(state);
  return {
    l: (lByte / BYTE_MAX) * 100,
    a: aByte - LAB_BYTE_OFFSET,
    b: bByte - LAB_BYTE_OFFSET,
  };
};

/**
 * Extracts the display string from an Adobe localization key
 * (`$$$/ColorBook/Name=Display`) by removing the `$$$/...=` prefix.
 *
 * @param raw - String exactly as stored in the file.
 * @returns Localized display value, or `raw` unchanged when it is not a localization key.
 * @throws This function does not throw.
 */
const extractLocalizedAcbString = (raw: string): string => {
  if (!raw.startsWith(LOCALIZATION_PREFIX)) {
    return raw;
  }
  const separatorIndex = raw.indexOf('=');
  return separatorIndex === -1 ? raw : raw.slice(separatorIndex + 1);
};

/**
 * Reads the optional trailing `spfl` + `spot`/`proc` block.
 *
 * @param state - Byte cursor positioned after the last color record.
 * @returns `true` for spot books (including when no trailer is present), `false` for `spflproc`.
 * @throws {AcbError} `TRUNCATED_FILE` for incomplete trailers, `INVALID_TRAILER` for unknown trailers.
 */
const readAcbTrailer = (state: AcbReadState): boolean => {
  const remaining = state.bytes.byteLength - state.offset;
  if (remaining === 0) {
    return true;
  }
  if (remaining < TRAILER_BYTES) {
    throw new AcbError('TRUNCATED_FILE', `Truncated ACB trailer (${remaining} trailing bytes)`);
  }
  const signature = decodeLatin1(readBytes(state, 4));
  if (signature !== SPFL_SIGNATURE) {
    throw new AcbError('INVALID_TRAILER', `Expected trailer signature "${SPFL_SIGNATURE}", got "${signature}"`);
  }
  const kind = decodeLatin1(readBytes(state, 4));
  if (state.offset !== state.bytes.byteLength) {
    throw new AcbError(
      'INVALID_TRAILER',
      `Unexpected ${state.bytes.byteLength - state.offset} trailing byte(s) after ACB trailer`,
    );
  }
  if (kind === SPOT_TRAILER) return true;
  if (kind === PROC_TRAILER) return false;
  throw new AcbError('INVALID_TRAILER', `Unknown ACB trailer kind "${kind}"`);
};

/**
 * Parses an Adobe Color Book v1 binary buffer.
 *
 * @param bytes - Complete `.acb` file bytes (max 20 MB).
 * @returns Parsed color book with preserved `rawTitle`, spacer entries, `rawCode` bytes and `isSpot`.
 * @throws {AcbError} `INVALID_INPUT`, `FILE_TOO_LARGE`, `INVALID_SIGNATURE`, `UNSUPPORTED_VERSION`,
 *   `TRUNCATED_FILE`, `INVALID_BOOK_FIELD`, `UNSUPPORTED_COLOR_SPACE`, `INVALID_COLOR_CODE`, or `INVALID_TRAILER`.
 *
 * @example
 * ```ts
 * const book = parseAcb(new Uint8Array(readFileSync('Pantone.acb')));
 * book.title; // localized title
 * book.entries.filter((entry) => entry.isSpacer).length; // preserved spacers
 * ```
 */
export const parseAcb = (bytes: Uint8Array, options?: ParseAcbOptions): AcbColorBook => {
  const allowNonStandardPageSelector = options?.allowNonStandardPageSelector === true;
  if (!(bytes instanceof Uint8Array)) {
    throw new AcbError('INVALID_INPUT', 'ACB input must be a Uint8Array');
  }
  if (bytes.byteLength > ACB_MAX_FILE_BYTES) {
    throw new AcbError(
      'FILE_TOO_LARGE',
      `ACB file is ${bytes.byteLength} bytes, maximum is ${ACB_MAX_FILE_BYTES}`,
    );
  }
  if (bytes.byteLength < SIGNATURE_BYTES) {
    throw new AcbError('TRUNCATED_FILE', `ACB file is too short (${bytes.byteLength} bytes)`);
  }
  const signature = decodeLatin1(bytes.subarray(0, SIGNATURE_BYTES));
  if (signature !== ACB_SIGNATURE) {
    throw new AcbError(
      'INVALID_SIGNATURE',
      `Expected signature "${ACB_SIGNATURE}", got "${signature}"`,
    );
  }
  if (bytes.byteLength < MIN_HEADER_BYTES) {
    throw new AcbError('TRUNCATED_FILE', `ACB header is truncated (${bytes.byteLength} bytes)`);
  }

  const state: AcbReadState = { bytes, offset: SIGNATURE_BYTES };
  const version = readUint16(state);
  if (version !== ACB_VERSION) {
    throw new AcbError(
      'UNSUPPORTED_VERSION',
      `Unsupported ACB version ${version} (only ${ACB_VERSION} is supported)`,
    );
  }
  const bookId = readUint16(state);

  const rawTitle = readUnicodeString(state);
  const title = extractLocalizedAcbString(rawTitle);
  const rawPrefix = readUnicodeString(state);
  const prefix = extractLocalizedAcbString(rawPrefix);
  const rawSuffix = readUnicodeString(state);
  const suffix = extractLocalizedAcbString(rawSuffix);
  const rawDescription = readUnicodeString(state);
  const description = extractLocalizedAcbString(rawDescription);

  const colorCount = readUint16(state);
  const pageSize = readUint16(state);
  const pageSelectorOffset = readUint16(state);
  if (!allowNonStandardPageSelector) {
    if (pageSize === 0 && colorCount > 0) {
      throw new AcbError('INVALID_BOOK_FIELD', 'ACB pageSize must be > 0 when colorCount > 0');
    }
    if ((pageSize > 0 && pageSelectorOffset >= pageSize) || (pageSize === 0 && pageSelectorOffset > 0)) {
      throw new AcbError(
        'INVALID_BOOK_FIELD',
        `ACB pageSelectorOffset (${pageSelectorOffset}) is invalid for pageSize (${pageSize})`,
      );
    }
  }
  const colorSpaceCode = readUint16(state);
  const colorSpace = COLOR_SPACE_BY_CODE.get(colorSpaceCode);
  if (colorSpace === undefined) {
    throw new AcbError(
      'UNSUPPORTED_COLOR_SPACE',
      `Unsupported ACB color space code ${colorSpaceCode}`,
    );
  }

  let parsed: ParsedEntries;
  if (colorSpace === 'RGB') {
    const entries: AcbRgbColorEntry[] = [];
    for (let index = 0; index < colorCount; index++) {
      const base = readEntryBase(state);
      entries.push({ ...base, channels: readRgbChannels(state) });
    }
    parsed = { colorSpace: 'RGB', entries };
  } else if (colorSpace === 'CMYK') {
    const entries: AcbCmykColorEntry[] = [];
    for (let index = 0; index < colorCount; index++) {
      const base = readEntryBase(state);
      entries.push({ ...base, channels: readCmykChannels(state) });
    }
    parsed = { colorSpace: 'CMYK', entries };
  } else {
    const entries: AcbLabColorEntry[] = [];
    for (let index = 0; index < colorCount; index++) {
      const base = readEntryBase(state);
      entries.push({ ...base, channels: readLabChannels(state) });
    }
    parsed = { colorSpace: 'LAB', entries };
  }

  const isSpot = readAcbTrailer(state);
  const shared = {
    version,
    bookId,
    rawTitle,
    title,
    rawPrefix,
    prefix,
    rawSuffix,
    suffix,
    rawDescription,
    description,
    pageSize,
    pageSelectorOffset,
    isSpot,
  };

  if (parsed.colorSpace === 'RGB') {
    const book: AcbRgbColorBook = { ...shared, colorSpace: 'RGB', entries: parsed.entries };
    return book;
  }
  if (parsed.colorSpace === 'CMYK') {
    const book: AcbCmykColorBook = { ...shared, colorSpace: 'CMYK', entries: parsed.entries };
    return book;
  }
  const book: AcbLabColorBook = { ...shared, colorSpace: 'LAB', entries: parsed.entries };
  return book;
};
