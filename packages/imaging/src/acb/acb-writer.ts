/**
 * Adobe Color Book (`.acb`) v1 binary serializer.
 *
 * Emits big-endian headers, UTF-16BE strings, ASCII 6-byte codes padded with
 * spaces, rounded channel bytes (inverted CMYK, scaled Lab, raw RGB) and the
 * mandatory `spfl` + `spot`/`proc` trailer.
 *
 * @module acb/acb-writer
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
  type AcbColorBook,
  type AcbColorEntry,
  type AcbCmykColorEntry,
  type AcbLabColorEntry,
  type AcbRgbColorEntry,
  type SerializeAcbOptions,
} from './acb-types.js';

const UINT16_MAX = 0xffff;
const BYTE_MAX = 255;
const LAB_BYTE_OFFSET = 128;
const ASCII_SPACE = 0x20;
const ASCII_PRINTABLE_MIN = 0x20;
const ASCII_PRINTABLE_MAX = 0x7e;
const LAB_CHANNEL_BYTES = 3;
const RGB_CHANNEL_BYTES = 3;
const CMYK_CHANNEL_BYTES = 4;
const SPFL_SIGNATURE = 'spfl';
const SPOT_TRAILER = 'spot';
const PROC_TRAILER = 'proc';
const LOCALIZATION_PREFIX = '$$$/';

/** Mutable write cursor over a pre-allocated output buffer. */
type AcbWriteState = {
  buffer: Uint8Array;
  offset: number;
};

/**
 * Clamps a number to the inclusive [min, max] interval.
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
 * Writes raw bytes at the current cursor position.
 *
 * @param state - Write cursor.
 * @param bytes - Bytes to write.
 * @returns This function does not return a value.
 * @throws This function does not throw for correctly sized buffers.
 */
const writeBytes = (state: AcbWriteState, bytes: Uint8Array): void => {
  state.buffer.set(bytes, state.offset);
  state.offset += bytes.byteLength;
};

/**
 * Writes an ASCII string at the current cursor position.
 *
 * @param state - Write cursor.
 * @param text - ASCII text (signatures/trailer constants only).
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const writeAscii = (state: AcbWriteState, text: string): void => {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) {
    bytes[index] = text.charCodeAt(index);
  }
  writeBytes(state, bytes);
};

/**
 * Writes a big-endian uint16 at the current cursor position.
 *
 * @param state - Write cursor.
 * @param value - Unsigned 16-bit value.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const writeUint16 = (state: AcbWriteState, value: number): void => {
  state.buffer[state.offset] = (value >>> 8) & 0xff;
  state.buffer[state.offset + 1] = value & 0xff;
  state.offset += 2;
};

/**
 * Writes a big-endian uint32 at the current cursor position.
 *
 * @param state - Write cursor.
 * @param value - Unsigned 32-bit value.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const writeUint32 = (state: AcbWriteState, value: number): void => {
  state.buffer[state.offset] = (value >>> 24) & 0xff;
  state.buffer[state.offset + 1] = (value >>> 16) & 0xff;
  state.buffer[state.offset + 2] = (value >>> 8) & 0xff;
  state.buffer[state.offset + 3] = value & 0xff;
  state.offset += 4;
};

/**
 * Writes a `.acb` Unicode string (`uint32` charCount + UTF-16BE code units).
 *
 * @param state - Write cursor.
 * @param text - String to encode.
 * @returns This function does not return a value.
 * @throws {AcbError} `INVALID_BOOK_FIELD` when `text` contains an unpaired UTF-16 surrogate.
 */
const writeUnicodeString = (state: AcbWriteState, text: string): void => {
  assertValidUtf16String(text, 'Unicode string');
  writeUint32(state, text.length);
  for (let index = 0; index < text.length; index++) {
    const codeUnit = text.charCodeAt(index);
    state.buffer[state.offset] = (codeUnit >>> 8) & 0xff;
    state.buffer[state.offset + 1] = codeUnit & 0xff;
    state.offset += 2;
  }
};

/**
 * Returns the byte length of an encoded `.acb` Unicode string.
 *
 * @param text - String to measure.
 * @returns `4 + text.length * 2` bytes.
 * @throws This function does not throw.
 */
const unicodeStringByteLength = (text: string): number => 4 + text.length * 2;

const normalizeAsciiCodeBytes = (rawCode: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < rawCode.length; i++) {
    text += String.fromCharCode(rawCode[i] as number);
  }
  return text.replace(/^[\x00 ]+|[\x00 ]+$/g, '');
};

/**
 * Encodes the fixed 6-byte color code, preserving parsed raw bytes verbatim
 * when present and otherwise validating/padding the ASCII code string.
 *
 * @param entry - Color entry carrying `code` and optional parsed `rawCode`.
 * @returns Six encoded bytes.
 * @throws {AcbError} `INVALID_COLOR_CODE` when `rawCode` is malformed or the ASCII code is longer than 6 characters or contains non-ASCII characters.
 *
 * @example
 * ```ts
 * encodeColorCode({ name: 'Spot', code: 'AB', rawCode: new Uint8Array(6), channels: { r: 0, g: 0, b: 0 } });
 * ```
 */
const encodeColorCode = (entry: AcbColorEntry): Uint8Array => {
  const rawCode: unknown = entry.rawCode;
  const code: unknown = entry.code;
  if (rawCode !== undefined) {
    if (!(rawCode instanceof Uint8Array) || rawCode.length !== ACB_CODE_BYTES) {
      throw new AcbError(
        'INVALID_COLOR_CODE',
        `Raw color code must be a Uint8Array of ${ACB_CODE_BYTES} bytes`,
      );
    }
    const rawCopy = new Uint8Array(rawCode);
    if (typeof code === 'string' && normalizeAsciiCodeBytes(rawCopy) === code) {
      assertValidRawCodeBytes(rawCopy);
      return rawCopy;
    }
  }
  if (typeof code !== 'string') {
    throw new AcbError('INVALID_COLOR_CODE', 'Color code must be a string');
  }
  if (code.length > ACB_CODE_BYTES) {
    throw new AcbError(
      'INVALID_COLOR_CODE',
      `Color code "${code}" exceeds ${ACB_CODE_BYTES} bytes`,
    );
  }
  const encoded = new Uint8Array(ACB_CODE_BYTES);
  encoded.fill(ASCII_SPACE);
  for (let index = 0; index < code.length; index++) {
    const codeUnit = code.charCodeAt(index);
    if (codeUnit < ASCII_PRINTABLE_MIN || codeUnit > ASCII_PRINTABLE_MAX) {
      throw new AcbError(
        'INVALID_COLOR_CODE',
        `Color code "${code}" contains non-printable or non-ASCII character at index ${index}`,
      );
    }
    encoded[index] = codeUnit;
  }
  return encoded;
};

/**
 * Validates a uint16 book metadata field.
 *
 * @param value - Candidate value.
 * @param fieldName - Field name for diagnostics.
 * @returns The validated integer value.
 * @throws {AcbError} `INVALID_BOOK_FIELD` when the value is not an integer in 0–65535.
 */
const assertUint16Field = (value: unknown, fieldName: string): number => {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > UINT16_MAX
  ) {
    throw new AcbError(
      'INVALID_BOOK_FIELD',
      `${fieldName} must be an integer in 0–${UINT16_MAX}`,
    );
  }
  return value;
};

/**
 * Validates a string book metadata field.
 *
 * @param value - Candidate value.
 * @param fieldName - Field name for diagnostics.
 * @returns The validated string.
 * @throws {AcbError} `INVALID_BOOK_FIELD` when the value is not a string.
 */
const assertStringField = (value: unknown, fieldName: string): string => {
  if (typeof value !== 'string') {
    throw new AcbError('INVALID_BOOK_FIELD', `${fieldName} must be a string`);
  }
  return value;
};

/**
 * Preserves a parsed `$$$/...=` localization key only when its extracted
 * display value still matches the caller's display string. If the caller
 * edited the display field, the updated display string is emitted instead of
 * writing a stale raw localization key.
 *
 * Note: `.acb` v1 does not support escaping literal `$$$/...=` strings when
 * `raw` is absent — callers should be aware that Adobe apps interpret such
 * literals as localization keys.
 *
 * @param display - Current display value from the book.
 * @param raw - Optional original raw string from parsing.
 * @returns Raw localization key for unchanged values, otherwise the current display value.
 * @throws This function does not throw.
 */
const resolveLocalizedWriteText = (display: string, raw: string | undefined): string => {
  if (raw === undefined || raw.length === 0 || !raw.startsWith(LOCALIZATION_PREFIX)) {
    return display;
  }
  const separatorIndex = raw.indexOf('=');
  if (separatorIndex === -1) return display;
  const extracted = raw.slice(separatorIndex + 1);
  return extracted === display ? raw : display;
};

/**
 * Validates and normalizes an entry name, enforcing the ACB spacer contract
 * that a spacer (`isSpacer: true`) must have an empty name.
 *
 * @param entry - Color entry whose `name`/`isSpacer` fields are validated.
 * @returns Validated entry name.
 * @throws {AcbError} `INVALID_BOOK_FIELD` when a spacer entry has a non-empty name or the name is not a string.
 */
const resolveEntryName = (entry: { name: unknown; isSpacer?: boolean }): string => {
  const name = assertStringField(entry.name, 'entry.name');
  assertValidUtf16String(name, 'entry.name');
  const isSpacer = entry.isSpacer;
  if (isSpacer !== undefined && typeof isSpacer !== 'boolean') {
    throw new AcbError('INVALID_BOOK_FIELD', 'entry.isSpacer must be a boolean when specified');
  }
  if (isSpacer === true && name.length > 0) {
    throw new AcbError(
      'INVALID_BOOK_FIELD',
      `Spacer entry must have an empty name (got "${name}")`,
    );
  }
  if (isSpacer !== true && name.length === 0) {
    throw new AcbError(
      'INVALID_BOOK_FIELD',
      'Non-spacer entry must have a non-empty name (set isSpacer: true for spacer entries)',
    );
  }
  return name;
};

/**
 * Validates an entry's channel container is an object.
 *
 * @param channels - Candidate channels value.
 * @param entryName - Entry name for diagnostics.
 * @returns Channels as an untyped record for field-by-field validation.
 * @throws {AcbError} `INVALID_CHANNEL_VALUE` when the container is missing or malformed.
 */
const asChannelRecord = (channels: unknown, entryName: string): Record<string, unknown> => {
  if (typeof channels !== 'object' || channels === null) {
    throw new AcbError('INVALID_CHANNEL_VALUE', `Entry "${entryName}" has no channel object`);
  }
  return channels as Record<string, unknown>;
};

/**
 * Validates an RGB byte channel in 0–255 and returns a rounded byte.
 *
 * @param value - Candidate RGB channel value.
 * @param entryName - Entry name for diagnostics.
 * @param channelName - Channel name for diagnostics.
 * @returns Byte in 0–255.
 * @throws {AcbError} `INVALID_CHANNEL_VALUE` when the value is non-finite or outside 0–255.
 */
const encodeRgbChannel = (value: unknown, entryName: string, channelName: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new AcbError(
      'INVALID_CHANNEL_VALUE',
      `Entry "${entryName}" channel ${channelName} must be a finite number`,
    );
  }
  if (value < 0 || value > BYTE_MAX) {
    throw new AcbError(
      'INVALID_CHANNEL_VALUE',
      `Entry "${entryName}" channel ${channelName} must be in 0–255 (got ${value})`,
    );
  }
  return clamp(Math.round(value), 0, BYTE_MAX);
};

/**
 * Encodes a CMYK percentage (0–100) to the inverted `.acb` byte:
 * `clamp(Math.round(255 - (pct / 100) * 255), 0, 255)`.
 *
 * @param value - Percentage channel value.
 * @param entryName - Entry name for diagnostics.
 * @param channelName - Channel name for diagnostics.
 * @returns Inverted byte in 0–255.
 * @throws {AcbError} `INVALID_CHANNEL_VALUE` when the value is non-finite or outside 0–100.
 */
const encodeCmykChannel = (value: unknown, entryName: string, channelName: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new AcbError(
      'INVALID_CHANNEL_VALUE',
      `Entry "${entryName}" channel ${channelName} must be a finite number`,
    );
  }
  if (value < 0 || value > 100) {
    throw new AcbError(
      'INVALID_CHANNEL_VALUE',
      `Entry "${entryName}" channel ${channelName} must be in 0–100 (got ${value})`,
    );
  }
  return clamp(Math.round(BYTE_MAX - (value / 100) * BYTE_MAX), 0, BYTE_MAX);
};

/**
 * Validates a Lab channel against its domain and encodes it to a byte.
 *
 * @param value - Candidate Lab channel.
 * @param entryName - Entry name for diagnostics.
 * @param channelName - Channel name for diagnostics.
 * @param min - Inclusive lower bound.
 * @param max - Inclusive upper bound.
 * @param transform - Channel-specific rounding/clamping function.
 * @returns Byte in 0–255.
 * @throws {AcbError} `INVALID_CHANNEL_VALUE` when the value is non-finite or outside `[min, max]`.
 */
const encodeLabChannel = (
  value: unknown,
  entryName: string,
  channelName: string,
  min: number,
  max: number,
  transform: (finiteValue: number) => number,
): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new AcbError(
      'INVALID_CHANNEL_VALUE',
      `Entry "${entryName}" channel ${channelName} must be a finite number`,
    );
  }
  if (value < min || value > max) {
    throw new AcbError(
      'INVALID_CHANNEL_VALUE',
      `Entry "${entryName}" channel ${channelName} must be in ${min}–${max} (got ${value})`,
    );
  }
  return clamp(transform(value), 0, BYTE_MAX);
};

const encodeEntryChannels = (
  colorSpace: AcbColorBook['colorSpace'],
  entry: AcbColorEntry,
  name: string,
): Uint8Array => {
  const channels = asChannelRecord(entry.channels, name);
  if (colorSpace === 'RGB') {
    return new Uint8Array([
      encodeRgbChannel(channels['r'], name, 'r'),
      encodeRgbChannel(channels['g'], name, 'g'),
      encodeRgbChannel(channels['b'], name, 'b'),
    ]);
  }
  if (colorSpace === 'CMYK') {
    return new Uint8Array([
      encodeCmykChannel(channels['c'], name, 'c'),
      encodeCmykChannel(channels['m'], name, 'm'),
      encodeCmykChannel(channels['y'], name, 'y'),
      encodeCmykChannel(channels['k'], name, 'k'),
    ]);
  }
  return new Uint8Array([
    encodeLabChannel(channels['l'], name, 'l', 0, 100, (value) =>
      Math.round((value / 100) * BYTE_MAX),
    ),
    encodeLabChannel(channels['a'], name, 'a', -128, 127, (value) =>
      Math.round(value + LAB_BYTE_OFFSET),
    ),
    encodeLabChannel(channels['b'], name, 'b', -128, 127, (value) =>
      Math.round(value + LAB_BYTE_OFFSET),
    ),
  ]);
};

/**
 * Serializes an Adobe Color Book v1 object into `.acb` binary bytes.
 *
 * Always emits the 8-byte `spfl` + (`spot` for `book.isSpot`, otherwise `proc`)
 * trailer and validates that every color code is ASCII and at most 6 bytes.
 *
 * @param book - Color book to serialize.
 * @returns Encoded `.acb` v1 bytes.
 * @throws {AcbError} `UNSUPPORTED_VERSION`, `UNSUPPORTED_COLOR_SPACE`,
 *   `INVALID_BOOK_FIELD`, `INVALID_COLOR_CODE`, or `INVALID_CHANNEL_VALUE`.
 *
 * @example
 * ```ts
 * const bytes = serializeAcb({
 *   version: 1,
 *   bookId: 42,
 *   title: 'My Book',
 *   prefix: '',
 *   suffix: '',
 *   description: '',
 *   pageSize: 7,
 *   pageSelectorOffset: 0,
 *   colorSpace: 'RGB',
 *   isSpot: true,
 *   entries: [{ name: 'Red', code: 'R1', channels: { r: 255, g: 0, b: 0 } }],
 * });
 * ```
 */
export const serializeAcb = (book: AcbColorBook, options?: SerializeAcbOptions): Uint8Array => {
  const allowNonStandardPageSelector = options?.allowNonStandardPageSelector === true;
  if (typeof book !== 'object' || book === null) {
    throw new AcbError('INVALID_BOOK_FIELD', 'ACB color book must be a non-null object');
  }
  if (book.version !== ACB_VERSION) {
    throw new AcbError(
      'UNSUPPORTED_VERSION',
      `Unsupported ACB version ${String(book.version)} (only ${ACB_VERSION} is supported)`,
    );
  }
  const colorSpace = book.colorSpace;
  const colorSpaceCode =
    typeof colorSpace === 'string' &&
    Object.prototype.hasOwnProperty.call(ACB_COLOR_SPACE_CODES, colorSpace)
      ? ACB_COLOR_SPACE_CODES[colorSpace]
      : undefined;
  if (colorSpaceCode === undefined) {
    throw new AcbError(
      'UNSUPPORTED_COLOR_SPACE',
      `Unsupported ACB color space "${String(colorSpace)}"`,
    );
  }
  const bookId = assertUint16Field(book.bookId, 'bookId');
  const pageSize = assertUint16Field(book.pageSize, 'pageSize');
  const pageSelectorOffset = assertUint16Field(book.pageSelectorOffset, 'pageSelectorOffset');
  const entries = book.entries;
  if (!Array.isArray(entries)) {
    throw new AcbError('INVALID_BOOK_FIELD', 'entries must be an array');
  }
  const colorCount = assertUint16Field(entries.length, 'colorCount');
  if (!allowNonStandardPageSelector && pageSize === 0 && colorCount > 0) {
    throw new AcbError('INVALID_BOOK_FIELD', 'pageSize must be > 0 when entries is non-empty');
  }
  if (
    !allowNonStandardPageSelector &&
    ((pageSize > 0 && pageSelectorOffset >= pageSize) || (pageSize === 0 && pageSelectorOffset > 0))
  ) {
    throw new AcbError(
      'INVALID_BOOK_FIELD',
      `pageSelectorOffset (${pageSelectorOffset}) is invalid for pageSize (${pageSize})`,
    );
  }
  const isSpot = book.isSpot;
  if (isSpot !== undefined && typeof isSpot !== 'boolean') {
    throw new AcbError('INVALID_BOOK_FIELD', 'isSpot must be a boolean when specified');
  }

  const readOptionalRawString = (value: unknown, field: string): string | undefined =>
    value === undefined ? undefined : assertStringField(value, field);

  const title = assertStringField(book.title, 'title');
  const rawTitle = readOptionalRawString(book.rawTitle, 'rawTitle');
  const titleText = resolveLocalizedWriteText(title, rawTitle);
  const prefix = assertStringField(book.prefix, 'prefix');
  const rawPrefix = readOptionalRawString(book.rawPrefix, 'rawPrefix');
  const prefixText = resolveLocalizedWriteText(prefix, rawPrefix);
  const suffix = assertStringField(book.suffix, 'suffix');
  const rawSuffix = readOptionalRawString(book.rawSuffix, 'rawSuffix');
  const suffixText = resolveLocalizedWriteText(suffix, rawSuffix);
  const description = assertStringField(book.description, 'description');
  const rawDescription = readOptionalRawString(book.rawDescription, 'rawDescription');
  const descriptionText = resolveLocalizedWriteText(description, rawDescription);

  assertValidUtf16String(titleText, 'title');
  assertValidUtf16String(prefixText, 'prefix');
  assertValidUtf16String(suffixText, 'suffix');
  assertValidUtf16String(descriptionText, 'description');

  const channelByteCount =
    colorSpace === 'CMYK'
      ? CMYK_CHANNEL_BYTES
      : colorSpace === 'RGB'
        ? RGB_CHANNEL_BYTES
        : LAB_CHANNEL_BYTES;

  let totalBytes = 8; // signature + version + bookId
  totalBytes += unicodeStringByteLength(titleText);
  totalBytes += unicodeStringByteLength(prefixText);
  totalBytes += unicodeStringByteLength(suffixText);
  totalBytes += unicodeStringByteLength(descriptionText);
  totalBytes += 8; // colorCount + pageSize + pageSelectorOffset + colorSpace
  totalBytes += 8; // spfl + spot/proc
  if (totalBytes > ACB_MAX_FILE_BYTES) {
    throw new AcbError(
      'FILE_TOO_LARGE',
      `Serialized ACB header exceeds maximum size of ${ACB_MAX_FILE_BYTES} bytes`,
    );
  }
  const preparedEntries: Array<{ name: string; codeBytes: Uint8Array; channelBytes: Uint8Array }> = [];
  for (let i = 0; i < colorCount; i++) {
    if (!Object.prototype.hasOwnProperty.call(entries, i)) {
      throw new AcbError('INVALID_BOOK_FIELD', `entries[${i}] must be a defined color entry object`);
    }
    const rawEntry: unknown = entries[i];
    if (typeof rawEntry !== 'object' || rawEntry === null) {
      throw new AcbError('INVALID_BOOK_FIELD', `entries[${i}] must be a defined color entry object`);
    }
    const entry = rawEntry as AcbColorEntry;
    const name = resolveEntryName(entry);
    const codeBytes = encodeColorCode(entry);
    const channelBytes = encodeEntryChannels(colorSpace, entry, name);
    totalBytes += unicodeStringByteLength(name) + ACB_CODE_BYTES + channelByteCount;
    if (totalBytes > ACB_MAX_FILE_BYTES) {
      throw new AcbError(
        'FILE_TOO_LARGE',
        `Serialized ACB file exceeds maximum size of ${ACB_MAX_FILE_BYTES} bytes`,
      );
    }
    preparedEntries.push({ name, codeBytes, channelBytes });
  }

  const state: AcbWriteState = { buffer: new Uint8Array(totalBytes), offset: 0 };
  writeAscii(state, ACB_SIGNATURE);
  writeUint16(state, ACB_VERSION);
  writeUint16(state, bookId);
  writeUnicodeString(state, titleText);
  writeUnicodeString(state, prefixText);
  writeUnicodeString(state, suffixText);
  writeUnicodeString(state, descriptionText);
  writeUint16(state, colorCount);
  writeUint16(state, pageSize);
  writeUint16(state, pageSelectorOffset);
  writeUint16(state, colorSpaceCode);

  for (let i = 0; i < preparedEntries.length; i++) {
    const prep = preparedEntries[i]!;
    writeUnicodeString(state, prep.name);
    writeBytes(state, prep.codeBytes);
    writeBytes(state, prep.channelBytes);
  }

  writeAscii(state, SPFL_SIGNATURE);
  writeAscii(state, (isSpot ?? true) ? SPOT_TRAILER : PROC_TRAILER);
  return state.buffer;
};
