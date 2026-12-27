/**
 * Embedded simple-font glyph extraction for PDF/X-4 validation.
 *
 * Supports Type 1 `eexec`-encrypted PFB/PFA (`CharStrings` names), CFF/Type1C
 * glyph names, and TrueType `post` 2.0 names or `post` 3.0 `cmap` lookup via
 * the Adobe Glyph List.
 *
 * @module pdfx4/simple-font-glyphs
 */

import {
  AGL_GLYPH_LIST_DATA,
  TRUETYPE_STANDARD_GLYPH_NAMES,
} from './font-data.js';
import { parseCffSimpleGlyphNames } from './cff-parser.js';
import {
  findSfntTable,
  readTtfMaxpNumGlyphs,
  resolveSimpleEncodingGlyphName,
} from './rules.js';

/** Glyph lookup summary extracted from an embedded simple font program. */
export type SimpleFontGlyphSummary = {
  glyphNames?: ReadonlySet<string>;
  hasEmbeddedGlyph?: (glyphName: string) => boolean;
  builtInEncoding?: ReadonlyMap<number, string>;
  builtInEncodingStandard?: boolean;
};

/** Embedded simple font program metadata supplied to {@link extractSimpleFontGlyphs}. */
export type SimpleFontProgramInput = {
  key: 'FontFile' | 'FontFile2' | 'FontFile3';
  fontSubtype: string;
  fontFile3Subtype?: string;
  bytes: Uint8Array;
};

const PFB_MARKER = 0x80;
const PFB_SEGMENT_ASCII = 0x01;
const PFB_SEGMENT_BINARY = 0x02;
const PFB_SEGMENT_EOF = 0x03;
const PFB_HEADER_SIZE = 6;
const PFB_SEGMENT_LENGTH_OFFSET = 2;
const EEXEC_SEED = 55665;
const EEXEC_MULTIPLIER = 52845;
const EEXEC_ADDEND = 22719;
const EEXEC_KEY_SHIFT = 8;
const EEXEC_LEN_IV = 4;
const EEXEC_HEX_SAMPLE_BYTES = 4;
const TYPE1_ENCODING_ARRAY_LENGTH = 256;
const BYTE_NUL = 0x00;
const BYTE_TAB = 0x09;
const BYTE_LF = 0x0a;
const BYTE_FF = 0x0c;
const BYTE_CR = 0x0d;
const BYTE_SPACE = 0x20;
const BYTE_OPEN_PAREN = 0x28;
const BYTE_CLOSE_PAREN = 0x29;
const BYTE_LESS_THAN = 0x3c;
const BYTE_GREATER_THAN = 0x3e;
const BYTE_OPEN_BRACKET = 0x5b;
const BYTE_BACKSLASH = 0x5c;
const BYTE_CLOSE_BRACKET = 0x5d;
const BYTE_OPEN_BRACE = 0x7b;
const BYTE_CLOSE_BRACE = 0x7d;
const BYTE_SLASH = 0x2f;
const BYTE_PERCENT = 0x25;
const BYTE_ZERO = 0x30;
const BYTE_NINE = 0x39;
const HEX_BYTE_CODES: ReadonlySet<number> = new Set([
  0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39,
  0x41, 0x42, 0x43, 0x44, 0x45, 0x46,
  0x61, 0x62, 0x63, 0x64, 0x65, 0x66,
]);
const PS_DELIMITER_CODES: ReadonlySet<number> = new Set([
  BYTE_OPEN_PAREN, BYTE_CLOSE_PAREN, BYTE_LESS_THAN, BYTE_GREATER_THAN,
  BYTE_OPEN_BRACKET, BYTE_CLOSE_BRACKET, BYTE_OPEN_BRACE, BYTE_CLOSE_BRACE,
  BYTE_SLASH, BYTE_PERCENT,
]);
const SFNT_VERSION_OTTO = 0x4f54544f;
const SFNT_VERSION_TRUETYPE = 0x00010000;
const SFNT_VERSION_TRUE = 0x74727565;
const POST_HEADER_SIZE = 32;
const POST_FORMAT_1 = 0x00010000;
const POST_FORMAT_2 = 0x00020000;
const POST_FORMAT_3 = 0x00030000;
const POST_NUM_GLYPHS_OFFSET = 32;
const POST_INDEX_ARRAY_OFFSET = 34;
const TRUE_TYPE_STANDARD_NAME_COUNT = 258;
const CMAP_HEADER_SIZE = 4;
const CMAP_RECORD_SIZE = 8;
const CMAP_RECORD_OFFSET_FIELD = 4;
const CMAP_FORMAT0_LENGTH = 262;
const CMAP_FORMAT0_GLYPH_OFFSET = 6;
const CMAP_FORMAT4_HEADER_SIZE = 14;
const CMAP_FORMAT4_END_CODE_OFFSET = 14;
const CMAP_FORMAT6_HEADER_SIZE = 10;
const CMAP_FORMAT12_HEADER_SIZE = 16;
const CMAP_FORMAT12_GROUP_SIZE = 12;
const CMAP_MAX_UNICODE = 0x10ffff;
const CMAP_MAX_BMP = 0xffff;
const CMAP_PLATFORM_UNICODE = 0;
const CMAP_PLATFORM_MAC = 1;
const CMAP_PLATFORM_WIN = 3;
const CMAP_UNICODE_FULL_ENCODINGS: ReadonlySet<number> = new Set([4, 6]);
const CMAP_MAC_ROMAN_ENCODING = 0;
const CMAP_WIN_UNICODE_BMP = 1;
const CMAP_WIN_UNICODE_FULL = 10;
const CMAP_WIN_SYMBOL = 0;
const CMAP_SCORE_UNICODE_FULL = 100;
const CMAP_SCORE_UNICODE_BMP = 80;
const CMAP_SCORE_MACROMAN = 60;
const CMAP_SCORE_SYMBOL = 20;
const HEAD_TABLE_MIN_SIZE = 54;
const HEAD_INDEX_TO_LOC_FORMAT_OFFSET = 50;
const LOCA_SHORT_ENTRY_BYTES = 2;
const LOCA_LONG_ENTRY_BYTES = 4;
const GLYPH_NAME_SUFFIX_SEPARATOR = '.';
const GLYPH_NAME_COMPONENT_SEPARATOR = '_';
const UNI_PREFIX = 'uni';
const U_PREFIX = 'u';
const UNI_GROUP_HEX_LENGTH = 4;
const U_MIN_HEX_DIGITS = 4;
const U_MAX_HEX_DIGITS = 6;
const HEX_RADIX = 16;
const SURROGATE_MIN = 0xd800;
const SURROGATE_MAX = 0xdfff;
const MACROMAN_CODE_COUNT = 256;
const SYMBOL_CODE_BASE = 0xf000;

type AglGlyphEntry = readonly number[];

let aglCache: Map<string, AglGlyphEntry> | undefined;
let macRomanReverseCache: Map<string, number> | undefined;

/**
 * Returns whether a byte is PostScript whitespace or NUL.
 *
 * @param code - Byte code.
 * @returns True for whitespace/NUL bytes.
 * @throws This function does not throw.
 */
const isPsWhitespace = (code: number): boolean =>
  code === BYTE_NUL
  || code === BYTE_TAB
  || code === BYTE_LF
  || code === BYTE_FF
  || code === BYTE_CR
  || code === BYTE_SPACE;

/**
 * Returns whether a byte terminates a PostScript token.
 *
 * @param code - Byte code.
 * @returns True for whitespace or delimiter bytes.
 * @throws This function does not throw.
 */
const isPsBoundary = (code: number): boolean =>
  isPsWhitespace(code) || PS_DELIMITER_CODES.has(code);

/**
 * Returns whether a Unicode code point is in the UTF-16 surrogate range.
 *
 * @param codePoint - Unicode code point.
 * @returns True for 0xD800..0xDFFF.
 * @throws This function does not throw.
 */
const isUnicodeSurrogate = (codePoint: number): boolean =>
  codePoint >= SURROGATE_MIN && codePoint <= SURROGATE_MAX;

/**
 * Decrypts a Type 1 `eexec` ciphertext using the standard Type 1 cipher and
 * discards the leading 4-byte random seed.
 *
 * @param cipher - Raw `eexec` ciphertext bytes.
 * @returns Decrypted plaintext, or `undefined` when shorter than the seed.
 * @throws This function does not throw.
 */
const decryptType1Eexec = (cipher: Uint8Array): Buffer | undefined => {
  if (cipher.length <= EEXEC_LEN_IV) return undefined;
  const plain = Buffer.alloc(cipher.length - EEXEC_LEN_IV);
  let r = EEXEC_SEED;
  let out = 0;
  for (let i = 0; i < cipher.length; i += 1) {
    const c = cipher[i] ?? 0;
    const p = c ^ (r >>> EEXEC_KEY_SHIFT);
    r = ((c + r) * EEXEC_MULTIPLIER + EEXEC_ADDEND) & 0xffff;
    if (i >= EEXEC_LEN_IV) {
      plain[out] = p;
      out += 1;
    }
  }
  return plain;
};

/**
 * Splits a PFB stream into its ASCII and binary segment payloads.
 *
 * @param bytes - Raw PFB font bytes.
 * @returns Segment payload lists, or `undefined` when PFB structure is invalid.
 * @throws This function does not throw.
 */
const extractPfbSegments = (
  bytes: Uint8Array,
): { ascii: Uint8Array[]; binary: Uint8Array[] } | undefined => {
  const ascii: Uint8Array[] = [];
  const binary: Uint8Array[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  let sawEof = false;
  while (pos < bytes.length) {
    if (bytes[pos] !== PFB_MARKER || pos + 2 > bytes.length) return undefined;
    const segmentType = bytes[pos + 1] ?? 0;
    if (segmentType === PFB_SEGMENT_EOF) {
      pos += 2;
      sawEof = true;
      break;
    }
    if (segmentType !== PFB_SEGMENT_ASCII && segmentType !== PFB_SEGMENT_BINARY) return undefined;
    if (pos + PFB_HEADER_SIZE > bytes.length) return undefined;
    const length = view.getUint32(pos + PFB_SEGMENT_LENGTH_OFFSET, true);
    const start = pos + PFB_HEADER_SIZE;
    if (length === 0 || start + length > bytes.length) return undefined;
    const payload = bytes.subarray(start, start + length);
    if (segmentType === PFB_SEGMENT_ASCII) ascii.push(payload);
    else binary.push(payload);
    pos = start + length;
  }
  if (!sawEof) return undefined;
  return { ascii, binary };
};

/**
 * Advances past a PostScript literal string starting after its opening `(`.
 *
 * @param bytes - Source byte buffer.
 * @param start - Offset immediately after the opening parenthesis.
 * @returns Offset immediately after the matching closing parenthesis.
 * @throws This function does not throw.
 */
const skipPsLiteralString = (bytes: Uint8Array, start: number): number => {
  let pos = start;
  let depth = 1;
  while (pos < bytes.length && depth > 0) {
    const code = bytes[pos] ?? 0;
    pos += 1;
    if (code === BYTE_BACKSLASH) {
      if (pos < bytes.length) {
        const escaped = bytes[pos] ?? 0;
        pos += 1;
        if (escaped === BYTE_CR && bytes[pos] === BYTE_LF) pos += 1;
      }
      continue;
    }
    if (code === BYTE_OPEN_PAREN) depth += 1;
    else if (code === BYTE_CLOSE_PAREN) depth -= 1;
  }
  return pos;
};

/**
 * Finds the first standalone PostScript keyword token outside comments,
 * literal strings, and `/name` tokens.
 *
 * @param bytes - Source byte buffer.
 * @param keyword - Keyword text to locate.
 * @returns Token start/end offsets, or `undefined` when absent.
 * @throws This function does not throw.
 */
const findPsKeywordToken = (
  bytes: Uint8Array,
  keyword: string,
): { tokenStart: number; tokenEnd: number } | undefined => {
  let pos = 0;
  while (pos < bytes.length) {
    const code = bytes[pos] ?? 0;
    if (isPsWhitespace(code)) {
      pos += 1;
      continue;
    }
    if (code === BYTE_PERCENT) {
      pos += 1;
      while (pos < bytes.length) {
        const ch = bytes[pos] ?? 0;
        pos += 1;
        if (ch === BYTE_LF || ch === BYTE_CR) break;
      }
      continue;
    }
    if (code === BYTE_OPEN_PAREN) {
      pos = skipPsLiteralString(bytes, pos + 1);
      continue;
    }
    if (code === BYTE_LESS_THAN) {
      pos += 1;
      if (bytes[pos] === BYTE_LESS_THAN) {
        pos += 1;
        continue;
      }
      while (pos < bytes.length) {
        const ch = bytes[pos] ?? 0;
        pos += 1;
        if (ch === BYTE_GREATER_THAN) break;
      }
      continue;
    }
    if (code === BYTE_SLASH) {
      pos += 1;
      while (pos < bytes.length && !isPsBoundary(bytes[pos] ?? 0)) pos += 1;
      continue;
    }
    if (PS_DELIMITER_CODES.has(code)) {
      pos += 1;
      continue;
    }
    const start = pos;
    while (pos < bytes.length && !isPsBoundary(bytes[pos] ?? 0)) pos += 1;
    if (pos === start) {
      pos += 1;
      continue;
    }
    if (pos - start === keyword.length) {
      const candidate = Buffer.from(
        bytes.buffer,
        bytes.byteOffset + start,
        pos - start,
      ).toString('latin1');
      if (candidate === keyword) return { tokenStart: start, tokenEnd: pos };
    }
  }
  return undefined;
};

/**
 * Extracts the `eexec` ciphertext from a PFA or headerless Type 1 stream,
 * accepting both ASCII hex and raw binary ciphertext after the single
 * whitespace separator. `cleartomark` is optional for hex streams.
 *
 * @param bytes - Raw Type 1 font bytes.
 * @returns Ciphertext bytes (raw binary or decoded hex), or `undefined` when invalid.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * // Handles `currentfile eexec\n<hex or binary>` with or without `cleartomark`.
 * const cipher = extractPfaEexecCipher(fontFileBytes);
 * ```
 */
const extractPfaEexecCipher = (bytes: Uint8Array): Uint8Array | undefined => {
  const eexecToken = findPsKeywordToken(bytes, 'eexec');
  if (eexecToken === undefined) return undefined;
  let cipherStart = eexecToken.tokenEnd;
  if (bytes[cipherStart] === BYTE_CR && bytes[cipherStart + 1] === BYTE_LF) {
    cipherStart += 2;
  } else if (cipherStart < bytes.length && isPsWhitespace(bytes[cipherStart] ?? 0)) {
    cipherStart += 1;
  }
  let samplePos = cipherStart;
  const sample: number[] = [];
  while (samplePos < bytes.length && sample.length < EEXEC_HEX_SAMPLE_BYTES) {
    const code = bytes[samplePos] ?? 0;
    samplePos += 1;
    if (isPsWhitespace(code)) continue;
    sample.push(code);
  }
  const isAsciiHex = sample.length === EEXEC_HEX_SAMPLE_BYTES
    && sample.every((code) => HEX_BYTE_CODES.has(code));
  if (!isAsciiHex) return bytes.subarray(cipherStart);
  const text = Buffer.from(
    bytes.buffer,
    bytes.byteOffset + cipherStart,
    bytes.byteLength - cipherStart,
  ).toString('latin1');
  const clearMatch = /(?:^|[\s\x00])cleartomark(?=[\s\x00]|$)/.exec(text);
  const hexRegion = clearMatch === null ? text : text.slice(0, clearMatch.index);
  let hexSource = hexRegion.replace(/[\s\x00]+/g, '');
  if (hexSource.length === 0) return undefined;
  if (hexSource.length % 2 !== 0) {
    if (!hexSource.endsWith('0')) return undefined;
    hexSource = hexSource.slice(0, -1);
  }
  const bytesOut: number[] = [];
  for (let i = 0; i < hexSource.length; i += 2) {
    const hi = hexByteValue(hexSource.charCodeAt(i));
    const lo = hexByteValue(hexSource.charCodeAt(i + 1));
    if (hi < 0 || lo < 0) return undefined;
    bytesOut.push((hi << 4) | lo);
  }
  return bytesOut.length === 0 ? undefined : Uint8Array.from(bytesOut);
};

/**
 * Converts one ASCII hex character code to 0..15.
 *
 * @param code - Byte code.
 * @returns Numeric nibble, or `-1` for a non-hex character.
 * @throws This function does not throw.
 */
const hexByteValue = (code: number): number => {
  if (!HEX_BYTE_CODES.has(code)) return -1;
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  return code - 0x61 + 10;
};

/**
 * Reads the next PostScript token from a byte buffer.
 *
 * @param buf - Source byte buffer.
 * @param start - Starting offset.
 * @returns Token text and next offset, or `undefined` at end of input.
 * @throws This function does not throw.
 */
const readPsToken = (
  buf: Uint8Array,
  start: number,
): { text: string; nextOffset: number } | undefined => {
  let pos = start;
  while (pos < buf.length && isPsWhitespace(buf[pos] ?? 0)) pos += 1;
  if (pos >= buf.length) return undefined;
  const begin = pos;
  while (pos < buf.length && !isPsBoundary(buf[pos] ?? 0)) pos += 1;
  if (pos === begin) {
    const ch = buf[begin] ?? 0;
    return { text: String.fromCharCode(ch), nextOffset: begin + 1 };
  }
  return {
    text: Buffer.from(buf.buffer, buf.byteOffset + begin, pos - begin).toString('latin1'),
    nextOffset: pos,
  };
};

/**
 * Extracts glyph names from the `/CharStrings` dictionary inside decrypted
 * Type 1 plaintext (`/name <len> RD|-| <data> ND`).
 *
 * @param plain - Decrypted or clear Type 1 plaintext bytes.
 * @returns Set of glyph names, or `undefined` when `/CharStrings` is missing or corrupt.
 * @throws This function does not throw.
 */
const parseType1CharStrings = (plain: Uint8Array): ReadonlySet<string> | undefined => {
  const buf = Buffer.from(plain.buffer, plain.byteOffset, plain.byteLength);
  const marker = '/CharStrings';
  let markerIndex = buf.indexOf(marker, 0, 'latin1');
  while (markerIndex >= 0) {
    const afterMarker = markerIndex + marker.length;
    if (afterMarker >= buf.length || isPsBoundary(buf[afterMarker] ?? 0)) break;
    markerIndex = buf.indexOf(marker, afterMarker, 'latin1');
  }
  if (markerIndex < 0) return undefined;
  let pos = markerIndex + marker.length;
  const names = new Set<string>();
  let sawEntry = false;
  while (pos < buf.length) {
    while (pos < buf.length && isPsWhitespace(buf[pos] ?? 0)) pos += 1;
    if (pos >= buf.length) break;
    const code = buf[pos] ?? 0;
    if (code !== BYTE_SLASH) {
      const token = readPsToken(buf, pos);
      if (token === undefined) break;
      if (token.text === 'end') break;
      pos = token.nextOffset;
      continue;
    }
    const nameStart = pos + 1;
    pos = nameStart;
    while (pos < buf.length && !isPsBoundary(buf[pos] ?? 0)) pos += 1;
    if (pos === nameStart) return undefined;
    const glyphName = buf.toString('latin1', nameStart, pos);
    const lengthToken = readPsToken(buf, pos);
    if (lengthToken === undefined || !/^\d+$/.test(lengthToken.text)) return undefined;
    const dataLength = Number(lengthToken.text);
    if (!Number.isSafeInteger(dataLength) || dataLength < 0) return undefined;
    pos = lengthToken.nextOffset;
    const opToken = readPsToken(buf, pos);
    if (opToken === undefined || (opToken.text !== 'RD' && opToken.text !== '-|')) return undefined;
    pos = opToken.nextOffset;
    if (pos >= buf.length || !isPsWhitespace(buf[pos] ?? 0)) return undefined;
    pos += 1;
    if (pos + dataLength > buf.length) return undefined;
    pos += dataLength;
    const endToken = readPsToken(buf, pos);
    if (endToken === undefined || (endToken.text !== 'ND' && endToken.text !== '|-')) return undefined;
    pos = endToken.nextOffset;
    names.add(glyphName);
    sawEntry = true;
  }
  return sawEntry ? names : undefined;
};

/**
 * Extracts embedded glyph names from a Type 1 PFB or PFA font program,
 * including `eexec` decryption.
 *
 * @param bytes - Decoded `FontFile` bytes (PFB or PFA).
 * @returns Glyph name set, or `undefined` when encryption/CharStrings parsing fails.
 * @throws This function does not throw.
 */
export const parseType1GlyphNames = (bytes: Uint8Array): ReadonlySet<string> | undefined => {
  if (bytes.length === 0) return undefined;
  if (bytes[0] === PFB_MARKER) {
    const segments = extractPfbSegments(bytes);
    if (segments === undefined) return undefined;
    const ascii = Buffer.concat(segments.ascii.map((part) => Buffer.from(part)));
    if (segments.binary.length > 0) {
      const cipher = Buffer.concat(segments.binary.map((part) => Buffer.from(part)));
      const plain = decryptType1Eexec(cipher);
      if (plain !== undefined) {
        const decryptedNames = parseType1CharStrings(plain);
        if (decryptedNames !== undefined) return decryptedNames;
      }
      return parseType1CharStrings(ascii);
    }
    const cipher = extractPfaEexecCipher(ascii);
    if (cipher !== undefined) {
      const plain = decryptType1Eexec(cipher);
      if (plain !== undefined) {
        const decryptedNames = parseType1CharStrings(plain);
        if (decryptedNames !== undefined) return decryptedNames;
      }
    }
    return parseType1CharStrings(ascii);
  }
  const cipher = extractPfaEexecCipher(bytes);
  if (cipher !== undefined) {
    const plain = decryptType1Eexec(cipher);
    if (plain !== undefined) {
      const decryptedNames = parseType1CharStrings(plain);
      if (decryptedNames !== undefined) return decryptedNames;
    }
  }
  return parseType1CharStrings(bytes);
};

type PsHeaderToken =
  | { kind: 'name'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'word'; value: string };

/**
 * Tokenizes the clear-text Type 1 header into names, integers, and words.
 *
 * @param bytes - Type 1 header bytes before `eexec`.
 * @returns Header token list.
 * @throws This function does not throw.
 */
const tokenizePsHeader = (bytes: Uint8Array): PsHeaderToken[] => {
  const tokens: PsHeaderToken[] = [];
  let pos = 0;
  while (pos < bytes.length) {
    const code = bytes[pos] ?? 0;
    if (isPsWhitespace(code)) {
      pos += 1;
      continue;
    }
    if (code === BYTE_PERCENT) {
      pos += 1;
      while (pos < bytes.length) {
        const ch = bytes[pos] ?? 0;
        pos += 1;
        if (ch === BYTE_LF || ch === BYTE_CR) break;
      }
      continue;
    }
    if (code === BYTE_OPEN_PAREN) {
      pos = skipPsLiteralString(bytes, pos + 1);
      continue;
    }
    if (code === BYTE_LESS_THAN) {
      pos += 1;
      if (bytes[pos] === BYTE_LESS_THAN) {
        pos += 1;
        continue;
      }
      while (pos < bytes.length) {
        const ch = bytes[pos] ?? 0;
        pos += 1;
        if (ch === BYTE_GREATER_THAN) break;
      }
      continue;
    }
    if (code === BYTE_SLASH) {
      pos += 1;
      const start = pos;
      while (pos < bytes.length && !isPsBoundary(bytes[pos] ?? 0)) pos += 1;
      tokens.push({
        kind: 'name',
        value: Buffer.from(bytes.buffer, bytes.byteOffset + start, pos - start).toString('latin1'),
      });
      continue;
    }
    if (
      code === BYTE_OPEN_BRACE
      || code === BYTE_CLOSE_BRACE
      || code === BYTE_OPEN_BRACKET
      || code === BYTE_CLOSE_BRACKET
    ) {
      tokens.push({ kind: 'word', value: String.fromCharCode(code) });
      pos += 1;
      continue;
    }
    if (PS_DELIMITER_CODES.has(code)) {
      pos += 1;
      continue;
    }
    const start = pos;
    while (pos < bytes.length && !isPsBoundary(bytes[pos] ?? 0)) pos += 1;
    if (pos === start) {
      pos += 1;
      continue;
    }
    const text = Buffer.from(bytes.buffer, bytes.byteOffset + start, pos - start).toString('latin1');
    if (/^[+-]?\d+$/.test(text)) {
      tokens.push({ kind: 'number', value: Number.parseInt(text, 10) });
    } else {
      tokens.push({ kind: 'word', value: text });
    }
  }
  return tokens;
};

type Type1BuiltInEncodingResult =
  | { kind: 'map'; encoding: ReadonlyMap<number, string> }
  | { kind: 'standard' };

/**
 * Parses the clear-text Type 1 `/Encoding` declaration, distinguishing a
 * custom 256-entry encoding array from `StandardEncoding`.
 *
 * @param bytes - Raw Type 1 PFB/PFA or headerless font program bytes.
 * @returns Custom encoding map, `standard`, or `undefined` when unparseable.
 * @throws This function does not throw.
 */
const parseType1BuiltInEncodingResult = (
  bytes: Uint8Array,
): Type1BuiltInEncodingResult | undefined => {
  if (bytes.length === 0) return undefined;
  let header: Uint8Array;
  if (bytes[0] === PFB_MARKER) {
    const segments = extractPfbSegments(bytes);
    if (segments === undefined) return undefined;
    const ascii = Buffer.concat(segments.ascii.map((part) => Buffer.from(part)));
    const eexec = findPsKeywordToken(ascii, 'eexec');
    header = eexec === undefined ? ascii : ascii.subarray(0, eexec.tokenStart);
  } else {
    const eexec = findPsKeywordToken(bytes, 'eexec');
    header = eexec === undefined ? bytes : bytes.subarray(0, eexec.tokenStart);
  }
  const tokens = tokenizePsHeader(header);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token?.kind !== 'name' || token.value !== 'Encoding') continue;
    const valueToken = tokens[i + 1];
    if (valueToken === undefined) return undefined;
    if (valueToken.kind === 'name' || valueToken.kind === 'word') {
      return valueToken.value === 'StandardEncoding' ? { kind: 'standard' } : undefined;
    }
    if (valueToken.kind !== 'number' || valueToken.value !== TYPE1_ENCODING_ARRAY_LENGTH) {
      return undefined;
    }
    const arrayToken = tokens[i + 2];
    if (arrayToken?.kind !== 'word' || arrayToken.value !== 'array') return undefined;
    const encoding = new Map<number, string>();
    let foundDef = false;
    for (let j = i + 3; j < tokens.length; j += 1) {
      const current = tokens[j];
      if (current === undefined) break;
      if (current.kind === 'word' && current.value === 'def') {
        foundDef = true;
        break;
      }
      if (current.kind !== 'word' || current.value !== 'dup') continue;
      const codeToken = tokens[j + 1];
      const glyphToken = tokens[j + 2];
      const putToken = tokens[j + 3];
      if (
        codeToken?.kind === 'number'
        && Number.isInteger(codeToken.value)
        && codeToken.value >= 0
        && codeToken.value < TYPE1_ENCODING_ARRAY_LENGTH
        && glyphToken?.kind === 'name'
        && glyphToken.value.length > 0
        && putToken?.kind === 'word'
        && putToken.value === 'put'
      ) {
        encoding.set(codeToken.value, glyphToken.value);
        j += 3;
      }
    }
    if (!foundDef) return undefined;
    return { kind: 'map', encoding };
  }
  return undefined;
};

/**
 * Extracts a custom built-in `/Encoding` array from the clear-text header of
 * a Type 1 PFB/PFA/headerless font program. Returns `undefined` for
 * `StandardEncoding` or when no parseable custom encoding exists.
 *
 * @param bytes - Raw Type 1 font program bytes.
 * @returns Code → glyph-name map, or `undefined` for StandardEncoding/unparseable input.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * // `/Encoding 256 array ... dup 65 /A put ... readonly def`
 * const builtIn = parseType1BuiltInEncoding(fontFileBytes);
 * // builtIn?.get(65) === 'A'
 * ```
 */
export const parseType1BuiltInEncoding = (
  bytes: Uint8Array,
): ReadonlyMap<number, string> | undefined => {
  const parsed = parseType1BuiltInEncodingResult(bytes);
  return parsed?.kind === 'map' ? parsed.encoding : undefined;
};

/**
 * Lazily parses the bundled Adobe Glyph List into glyph name → Unicode code
 * point sequences.
 *
 * @returns Mutable AGL lookup map.
 * @throws This function does not throw.
 */
const getAglMap = (): Map<string, AglGlyphEntry> => {
  if (aglCache !== undefined) return aglCache;
  const map = new Map<string, AglGlyphEntry>();
  for (const line of AGL_GLYPH_LIST_DATA.split('\n')) {
    const space = line.indexOf(' ');
    if (space <= 0) continue;
    const name = line.slice(0, space);
    const values: number[] = [];
    for (const hex of line.slice(space + 1).split(' ')) {
      const value = Number.parseInt(hex, HEX_RADIX);
      if (!Number.isFinite(value) || value < 0 || value > CMAP_MAX_UNICODE) continue;
      values.push(value);
    }
    if (values.length > 0) map.set(name, values);
  }
  aglCache = map;
  return map;
};

/**
 * Maps one AGL glyph name (or `uniXXXX` / `uXXXXX` synthetic name) to Unicode
 * code points.
 *
 * @param glyphName - Glyph name without suffix components.
 * @returns Unicode code points, or `undefined` when unmappable.
 * @throws This function does not throw.
 */
const mapSingleGlyphNameToUnicodes = (glyphName: string): readonly number[] | undefined => {
  if (glyphName.length === 0) return undefined;
  if (glyphName.startsWith(UNI_PREFIX)) {
    const hex = glyphName.slice(UNI_PREFIX.length);
    if (hex.length > 0 && hex.length % UNI_GROUP_HEX_LENGTH === 0 && /^[0-9A-F]+$/.test(hex)) {
      const values: number[] = [];
      for (let i = 0; i < hex.length; i += UNI_GROUP_HEX_LENGTH) {
        const value = Number.parseInt(hex.slice(i, i + UNI_GROUP_HEX_LENGTH), HEX_RADIX);
        if (!Number.isFinite(value) || isUnicodeSurrogate(value)) return undefined;
        values.push(value);
      }
      return values;
    }
  }
  if (glyphName.startsWith(U_PREFIX)) {
    const hex = glyphName.slice(U_PREFIX.length);
    if (
      hex.length >= U_MIN_HEX_DIGITS
      && hex.length <= U_MAX_HEX_DIGITS
      && /^[0-9A-F]+$/.test(hex)
    ) {
      if (hex.length > U_MIN_HEX_DIGITS && hex.startsWith('0')) return undefined;
      const value = Number.parseInt(hex, HEX_RADIX);
      if (
        Number.isFinite(value)
        && value >= 0
        && value <= CMAP_MAX_UNICODE
        && !isUnicodeSurrogate(value)
      ) {
        return [value];
      }
      return undefined;
    }
  }
  const mapped = getAglMap().get(glyphName);
  return mapped === undefined ? undefined : [...mapped];
};

/**
 * Maps an Adobe Glyph List glyph name (with optional `.suffix` and `_`
 * ligature components) to Unicode code points.
 *
 * @param glyphName - PostScript glyph name.
 * @returns Unicode code points, or `undefined` when unmappable.
 * @throws This function does not throw.
 */
export const mapGlyphNameToUnicodes = (glyphName: string): readonly number[] | undefined => {
  if (glyphName.length === 0) return undefined;
  const suffixIndex = glyphName.indexOf(GLYPH_NAME_SUFFIX_SEPARATOR);
  const baseName = suffixIndex > 0 ? glyphName.slice(0, suffixIndex) : glyphName;
  if (baseName.length === 0) return undefined;
  if (baseName.includes(GLYPH_NAME_COMPONENT_SEPARATOR)) {
    const out: number[] = [];
    for (const component of baseName.split(GLYPH_NAME_COMPONENT_SEPARATOR)) {
      const mapped = mapSingleGlyphNameToUnicodes(component);
      if (mapped === undefined) return undefined;
      out.push(...mapped);
    }
    return out.length > 0 ? out : undefined;
  }
  return mapSingleGlyphNameToUnicodes(baseName);
};

/**
 * Builds/reuses a MacRomanEncoding glyph-name → byte-code reverse map.
 *
 * @returns Reverse lookup map for codes 0..255.
 * @throws This function does not throw.
 */
const getMacRomanReverseMap = (): Map<string, number> => {
  if (macRomanReverseCache !== undefined) return macRomanReverseCache;
  const map = new Map<string, number>();
  for (let code = 0; code < MACROMAN_CODE_COUNT; code += 1) {
    const name = resolveSimpleEncodingGlyphName('MacRomanEncoding', code);
    if (name !== undefined && !map.has(name)) map.set(name, code);
  }
  macRomanReverseCache = map;
  return map;
};

type CmapLookup = {
  kind: 'unicode' | 'macroman' | 'symbol';
  lookup: (code: number) => number;
};

/**
 * Parses a `cmap` subtable (format 0, 4, 6, or 12) into a lookup function.
 *
 * @param fontProgram - Full SFNT font bytes.
 * @param subtableOffset - Absolute byte offset of the subtable.
 * @param availableLength - Bytes available in the `cmap` table from the subtable offset.
 * @param view - Big-endian DataView over the font.
 * @returns Glyph lookup function, or `undefined` when malformed/unsupported.
 * @throws This function does not throw.
 */
const parseCmapSubtable = (
  fontProgram: Uint8Array,
  subtableOffset: number,
  availableLength: number,
  view: DataView,
): ((code: number) => number) | undefined => {
  if (availableLength < 4 || subtableOffset + 4 > fontProgram.byteLength) return undefined;
  const format = view.getUint16(subtableOffset, false);
  if (format === 0) {
    if (availableLength < CMAP_FORMAT0_LENGTH) return undefined;
    const length = view.getUint16(subtableOffset + 2, false);
    if (length < CMAP_FORMAT0_LENGTH || length > availableLength) return undefined;
    const glyphArray = fontProgram.subarray(
      subtableOffset + CMAP_FORMAT0_GLYPH_OFFSET,
      subtableOffset + CMAP_FORMAT0_GLYPH_OFFSET + MACROMAN_CODE_COUNT,
    );
    return (code: number): number => (code >= 0 && code < MACROMAN_CODE_COUNT ? glyphArray[code] ?? 0 : 0);
  }
  if (format === 4) {
    if (availableLength < CMAP_FORMAT4_HEADER_SIZE) return undefined;
    const length = view.getUint16(subtableOffset + 2, false);
    if (length < CMAP_FORMAT4_HEADER_SIZE || length > availableLength) return undefined;
    const segCountX2 = view.getUint16(subtableOffset + 6, false);
    if (segCountX2 === 0 || segCountX2 % 2 !== 0) return undefined;
    const segCount = segCountX2 / 2;
    const endCodeStart = subtableOffset + CMAP_FORMAT4_END_CODE_OFFSET;
    const endCodeEnd = endCodeStart + segCount * 2;
    if (endCodeEnd + 2 > subtableOffset + length) return undefined;
    const startCodeStart = endCodeEnd + 2;
    const deltaStart = startCodeStart + segCount * 2;
    const rangeOffsetStart = deltaStart + segCount * 2;
    const tableEnd = subtableOffset + length;
    if (rangeOffsetStart + segCount * 2 > tableEnd) return undefined;
    return (code: number): number => {
      if (code < 0 || code > CMAP_MAX_BMP) return 0;
      let low = 0;
      let high = segCount - 1;
      let segment = -1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const endCode = view.getUint16(endCodeStart + mid * 2, false);
        if (code <= endCode) {
          segment = mid;
          high = mid - 1;
        } else {
          low = mid + 1;
        }
      }
      if (segment < 0) return 0;
      const startCode = view.getUint16(startCodeStart + segment * 2, false);
      if (code < startCode) return 0;
      const delta = view.getInt16(deltaStart + segment * 2, false);
      const rangeOffsetPos = rangeOffsetStart + segment * 2;
      const rangeOffset = view.getUint16(rangeOffsetPos, false);
      let glyphId: number;
      if (rangeOffset === 0) {
        glyphId = (code + delta) & 0xffff;
      } else {
        const glyphPos = rangeOffsetPos + rangeOffset + (code - startCode) * 2;
        if (glyphPos + 2 > tableEnd) return 0;
        glyphId = view.getUint16(glyphPos, false);
        if (glyphId !== 0) glyphId = (glyphId + delta) & 0xffff;
      }
      return glyphId;
    };
  }
  if (format === 6) {
    if (availableLength < CMAP_FORMAT6_HEADER_SIZE) return undefined;
    const length = view.getUint16(subtableOffset + 2, false);
    if (length < CMAP_FORMAT6_HEADER_SIZE || length > availableLength) return undefined;
    const firstCode = view.getUint16(subtableOffset + 6, false);
    const entryCount = view.getUint16(subtableOffset + 8, false);
    const arrayStart = subtableOffset + CMAP_FORMAT6_HEADER_SIZE;
    if (arrayStart + entryCount * 2 > subtableOffset + length) return undefined;
    return (code: number): number => {
      const index = code - firstCode;
      if (index < 0 || index >= entryCount) return 0;
      return view.getUint16(arrayStart + index * 2, false);
    };
  }
  if (format === 12) {
    if (availableLength < CMAP_FORMAT12_HEADER_SIZE) return undefined;
    const length = view.getUint32(subtableOffset + 4, false);
    if (length < CMAP_FORMAT12_HEADER_SIZE || length > availableLength) return undefined;
    const numGroups = view.getUint32(subtableOffset + 12, false);
    const groupsStart = subtableOffset + CMAP_FORMAT12_HEADER_SIZE;
    if (groupsStart + numGroups * CMAP_FORMAT12_GROUP_SIZE > subtableOffset + length) return undefined;
    return (code: number): number => {
      if (code < 0 || code > CMAP_MAX_UNICODE) return 0;
      let low = 0;
      let high = numGroups - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const base = groupsStart + mid * CMAP_FORMAT12_GROUP_SIZE;
        const startChar = view.getUint32(base, false);
        const endChar = view.getUint32(base + 4, false);
        if (code < startChar) {
          high = mid - 1;
        } else if (code > endChar) {
          low = mid + 1;
        } else {
          return view.getUint32(base + 8, false) + (code - startChar);
        }
      }
      return 0;
    };
  }
  return undefined;
};

/**
 * Reads the best supported Unicode/MacRoman `cmap` subtable from an SFNT font.
 *
 * @param fontProgram - Full SFNT font bytes.
 * @returns Cmap lookup descriptor, or `undefined` when no supported subtable exists.
 * @throws This function does not throw.
 */
const readCmapLookup = (fontProgram: Uint8Array): CmapLookup | undefined => {
  const table = findSfntTable(fontProgram, 'cmap');
  if (table === undefined || table.length < CMAP_HEADER_SIZE) return undefined;
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const version = view.getUint16(table.offset, false);
  if (version !== 0) return undefined;
  const recordCount = view.getUint16(table.offset + 2, false);
  if (CMAP_HEADER_SIZE + recordCount * CMAP_RECORD_SIZE > table.length) return undefined;
  const candidates: Array<{
    score: number;
    platformId: number;
    encodingId: number;
    offset: number;
  }> = [];
  for (let i = 0; i < recordCount; i += 1) {
    const record = table.offset + CMAP_HEADER_SIZE + i * CMAP_RECORD_SIZE;
    const platformId = view.getUint16(record, false);
    const encodingId = view.getUint16(record + 2, false);
    const offset = view.getUint32(record + CMAP_RECORD_OFFSET_FIELD, false);
    let score = 0;
    if (
      (platformId === CMAP_PLATFORM_WIN && encodingId === CMAP_WIN_UNICODE_FULL)
      || (platformId === CMAP_PLATFORM_UNICODE && CMAP_UNICODE_FULL_ENCODINGS.has(encodingId))
    ) {
      score = CMAP_SCORE_UNICODE_FULL;
    } else if (platformId === CMAP_PLATFORM_UNICODE) {
      score = CMAP_SCORE_UNICODE_BMP;
    } else if (platformId === CMAP_PLATFORM_WIN && encodingId === CMAP_WIN_UNICODE_BMP) {
      score = CMAP_SCORE_UNICODE_BMP;
    } else if (platformId === CMAP_PLATFORM_MAC && encodingId === CMAP_MAC_ROMAN_ENCODING) {
      score = CMAP_SCORE_MACROMAN;
    } else if (platformId === CMAP_PLATFORM_WIN && encodingId === CMAP_WIN_SYMBOL) {
      score = CMAP_SCORE_SYMBOL;
    }
    if (score === 0) continue;
    if (offset < CMAP_HEADER_SIZE || offset >= table.length) continue;
    candidates.push({ score, platformId, encodingId, offset });
  }
  candidates.sort((a, b) => b.score - a.score);
  for (const candidate of candidates) {
    const subtableOffset = table.offset + candidate.offset;
    const availableLength = table.length - candidate.offset;
    const lookup = parseCmapSubtable(fontProgram, subtableOffset, availableLength, view);
    if (lookup === undefined) continue;
    const kind = candidate.platformId === CMAP_PLATFORM_MAC
      ? 'macroman'
      : candidate.platformId === CMAP_PLATFORM_WIN && candidate.encodingId === CMAP_WIN_SYMBOL
        ? 'symbol'
        : 'unicode';
    return { kind, lookup };
  }
  return undefined;
};

/**
 * Creates the `hasEmbeddedGlyph` predicate for a TrueType `post` 3.0 font
 * using AGL name→Unicode conversion and the parsed `cmap` table.
 *
 * @param lookup - Parsed cmap lookup.
 * @param numGlyphs - `maxp.numGlyphs` bound, when available.
 * @returns Predicate testing whether a glyph name maps to an existing glyph.
 * @throws This function does not throw.
 */
const createHasEmbeddedGlyph = (
  lookup: CmapLookup,
  numGlyphs: number | undefined,
): ((glyphName: string) => boolean) => {
  const isValidGid = (gid: number): boolean =>
    gid > 0 && (numGlyphs === undefined || gid < numGlyphs);
  return (glyphName: string): boolean => {
    if (lookup.kind === 'macroman') {
      const suffixIndex = glyphName.indexOf(GLYPH_NAME_SUFFIX_SEPARATOR);
      const baseName = suffixIndex > 0 ? glyphName.slice(0, suffixIndex) : glyphName;
      const code = getMacRomanReverseMap().get(baseName);
      if (code === undefined) return false;
      return isValidGid(lookup.lookup(code));
    }
    const unicodes = mapGlyphNameToUnicodes(glyphName);
    if (unicodes === undefined || unicodes.length === 0) return false;
    for (const unicode of unicodes) {
      let gid = lookup.lookup(unicode);
      if (!isValidGid(gid) && lookup.kind === 'symbol' && unicode <= 0xff) {
        gid = lookup.lookup(SYMBOL_CODE_BASE | unicode);
      }
      if (!isValidGid(gid)) return false;
    }
    return true;
  };
};

/**
 * Parses a `post` table format 2.0 glyph-name list into a name set.
 *
 * @param fontProgram - Full SFNT font bytes.
 * @param postOffset - Absolute offset of the `post` table.
 * @param postLength - Declared `post` table length.
 * @param view - Big-endian DataView over the font.
 * @returns Glyph name set, or `undefined` when malformed.
 * @throws This function does not throw.
 */
const parsePostFormat2GlyphNameList = (
  fontProgram: Uint8Array,
  postOffset: number,
  postLength: number,
  view: DataView,
): string[] | undefined => {
  if (postLength < POST_INDEX_ARRAY_OFFSET) return undefined;
  const postNumGlyphs = view.getUint16(postOffset + POST_NUM_GLYPHS_OFFSET, false);
  if (postNumGlyphs === 0) return undefined;
  const indexArrayStart = postOffset + POST_INDEX_ARRAY_OFFSET;
  const indexArrayEnd = indexArrayStart + postNumGlyphs * 2;
  if (indexArrayEnd > postOffset + postLength) return undefined;
  const indices: number[] = [];
  let maxCustomIndex = -1;
  for (let i = 0; i < postNumGlyphs; i += 1) {
    const index = view.getUint16(indexArrayStart + i * 2, false);
    indices.push(index);
    if (index >= TRUE_TYPE_STANDARD_NAME_COUNT) {
      maxCustomIndex = Math.max(maxCustomIndex, index - TRUE_TYPE_STANDARD_NAME_COUNT);
    }
  }
  const customNames: string[] = [];
  let pos = indexArrayEnd;
  const tableEnd = postOffset + postLength;
  while (customNames.length <= maxCustomIndex) {
    if (pos >= tableEnd) return undefined;
    const nameLength = fontProgram[pos] ?? 0;
    pos += 1;
    if (pos + nameLength > tableEnd) return undefined;
    customNames.push(
      Buffer.from(fontProgram.subarray(pos, pos + nameLength)).toString('latin1'),
    );
    pos += nameLength;
  }
  const numGlyphs = readTtfMaxpNumGlyphs(fontProgram) ?? postNumGlyphs;
  const glyphNames: string[] = [];
  const glyphCount = Math.min(postNumGlyphs, numGlyphs);
  for (let gid = 0; gid < glyphCount; gid += 1) {
    const index = indices[gid];
    if (index === undefined) return undefined;
    if (index < TRUE_TYPE_STANDARD_NAME_COUNT) {
      const standardName = TRUETYPE_STANDARD_GLYPH_NAMES[index];
      if (standardName === undefined) return undefined;
      glyphNames.push(standardName);
    } else {
      const customName = customNames[index - TRUE_TYPE_STANDARD_NAME_COUNT];
      if (customName === undefined) return undefined;
      glyphNames.push(customName);
    }
  }
  return glyphNames;
};

const parsePostFormat2Names = (
  fontProgram: Uint8Array,
  postOffset: number,
  postLength: number,
  view: DataView,
): ReadonlySet<string> | undefined => {
  const glyphNames = parsePostFormat2GlyphNameList(fontProgram, postOffset, postLength, view);
  return glyphNames === undefined ? undefined : new Set(glyphNames);
};

/**
 * Builds a glyph-name → GID map from a TrueType/OpenType `post` table
 * (format 1.0 or 2.0).
 *
 * @param fontProgram - Embedded SFNT font bytes.
 * @returns Glyph name to GID map, or `undefined` when the `post` table is missing/malformed or format 3.0.
 * @throws This function does not throw.
 */
export const parseTrueTypeGlyphNameToGid = (
  fontProgram: Uint8Array,
): ReadonlyMap<string, number> | undefined => {
  const postTable = findSfntTable(fontProgram, 'post');
  if (postTable === undefined || postTable.length < POST_HEADER_SIZE) return undefined;
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const version = view.getUint32(postTable.offset, false);
  let names: string[] | undefined;
  if (version === POST_FORMAT_2) {
    names = parsePostFormat2GlyphNameList(fontProgram, postTable.offset, postTable.length, view);
  } else if (version === POST_FORMAT_1) {
    const numGlyphs = readTtfMaxpNumGlyphs(fontProgram) ?? TRUE_TYPE_STANDARD_NAME_COUNT;
    names = TRUETYPE_STANDARD_GLYPH_NAMES.slice(0, numGlyphs);
  } else {
    return undefined;
  }
  if (names === undefined) return undefined;
  const map = new Map<string, number>();
  for (let gid = 0; gid < names.length; gid += 1) {
    const glyphName = names[gid];
    if (glyphName !== undefined && !map.has(glyphName)) map.set(glyphName, gid);
  }
  return map;
};

/**
 * Builds a glyph-name → GID lookup for a TrueType font using `post` 3.0's
 * glyph-name-free program via AGL/encoding → SFNT `cmap` mapping.
 *
 * @param fontProgram - Embedded TrueType SFNT bytes with a `post` format 3.0 table.
 * @returns Glyph-name lookup callback, or `undefined` when the font is not
 *   `post` 3.0 or lacks a supported `cmap` subtable.
 * @throws This function does not throw.
 */
export const parseTrueTypeCmapGlyphNameLookup = (
  fontProgram: Uint8Array,
): ((glyphName: string) => number | undefined) | undefined => {
  const postTable = findSfntTable(fontProgram, 'post');
  if (postTable === undefined || postTable.length < POST_HEADER_SIZE) return undefined;
  const postView = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  if (postView.getUint32(postTable.offset, false) !== POST_FORMAT_3) return undefined;
  const lookup = readCmapLookup(fontProgram);
  if (lookup === undefined) return undefined;
  const numGlyphs = readTtfMaxpNumGlyphs(fontProgram);
  const isValidGid = (gid: number): boolean =>
    gid > 0 && (numGlyphs === undefined || gid < numGlyphs);
  if (lookup.kind === 'macroman') {
    const reverse = getMacRomanReverseMap();
    return (glyphName: string): number | undefined => {
      const suffixIndex = glyphName.indexOf(GLYPH_NAME_SUFFIX_SEPARATOR);
      const baseName = suffixIndex > 0 ? glyphName.slice(0, suffixIndex) : glyphName;
      const code = reverse.get(baseName);
      if (code === undefined) return undefined;
      const gid = lookup.lookup(code);
      return isValidGid(gid) ? gid : undefined;
    };
  }
  return (glyphName: string): number | undefined => {
    const unicodes = mapGlyphNameToUnicodes(glyphName);
    if (unicodes === undefined || unicodes.length !== 1) return undefined;
    const unicode = unicodes[0];
    if (unicode === undefined) return undefined;
    let gid = lookup.lookup(unicode);
    if (!isValidGid(gid) && lookup.kind === 'symbol' && unicode <= 0xff) {
      gid = lookup.lookup(SYMBOL_CODE_BASE | unicode);
    }
    return isValidGid(gid) ? gid : undefined;
  };
};

/**
 * Extracts glyph names or AGL→`cmap` lookup from an embedded TrueType/OpenType
 * font program (`post` 2.0 names or `post` 3.0 `cmap` lookup).
 *
 * @param fontProgram - Embedded SFNT font bytes.
 * @returns Glyph summary, or `undefined` when `post`/`cmap` parsing fails.
 * @throws This function does not throw.
 */
export const parseTrueTypeGlyphSummary = (
  fontProgram: Uint8Array,
): SimpleFontGlyphSummary | undefined => {
  const postTable = findSfntTable(fontProgram, 'post');
  if (postTable === undefined || postTable.length < POST_HEADER_SIZE) return undefined;
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const version = view.getUint32(postTable.offset, false);
  if (version === POST_FORMAT_2) {
    const glyphNames = parsePostFormat2Names(fontProgram, postTable.offset, postTable.length, view);
    if (glyphNames === undefined) return undefined;
    return { glyphNames };
  }
  if (version === POST_FORMAT_1) {
    const numGlyphs = readTtfMaxpNumGlyphs(fontProgram) ?? TRUE_TYPE_STANDARD_NAME_COUNT;
    const glyphNames = new Set<string>();
    for (let gid = 0; gid < Math.min(numGlyphs, TRUE_TYPE_STANDARD_NAME_COUNT); gid += 1) {
      const name = TRUETYPE_STANDARD_GLYPH_NAMES[gid];
      if (name !== undefined) glyphNames.add(name);
    }
    return { glyphNames };
  }
  if (version === POST_FORMAT_3) {
    const lookup = readCmapLookup(fontProgram);
    if (lookup === undefined) return undefined;
    return {
      hasEmbeddedGlyph: createHasEmbeddedGlyph(lookup, readTtfMaxpNumGlyphs(fontProgram)),
    };
  }
  return undefined;
};

/**
 * Reads the set of non-empty glyph IDs from a TrueType `head`/`loca` pair.
 *
 * @param fontProgram - Embedded TrueType SFNT font bytes.
 * @returns Non-empty glyph IDs (excluding glyph 0), or `undefined` when `head`/`loca` is unreadable.
 * @throws This function does not throw.
 */
export const readTtfNonEmptyGlyphIds = (fontProgram: Uint8Array): ReadonlySet<number> | undefined => {
  const numGlyphs = readTtfMaxpNumGlyphs(fontProgram);
  if (numGlyphs === undefined) return undefined;
  const head = findSfntTable(fontProgram, 'head');
  const loca = findSfntTable(fontProgram, 'loca');
  if (head === undefined || loca === undefined || head.length < HEAD_TABLE_MIN_SIZE) return undefined;
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const indexToLocFormat = view.getInt16(head.offset + HEAD_INDEX_TO_LOC_FORMAT_OFFSET, false);
  if (indexToLocFormat !== 0 && indexToLocFormat !== 1) return undefined;
  const entrySize = indexToLocFormat === 0 ? LOCA_SHORT_ENTRY_BYTES : LOCA_LONG_ENTRY_BYTES;
  const needed = (numGlyphs + 1) * entrySize;
  if (loca.length < needed) return undefined;
  const offsets: number[] = [];
  for (let i = 0; i <= numGlyphs; i += 1) {
    const pos = loca.offset + i * entrySize;
    const value = indexToLocFormat === 0
      ? view.getUint16(pos, false) * 2
      : view.getUint32(pos, false);
    offsets.push(value);
  }
  const nonEmpty = new Set<number>();
  for (let gid = 1; gid < numGlyphs; gid += 1) {
    const start = offsets[gid];
    const end = offsets[gid + 1];
    if (start === undefined || end === undefined || end < start) return undefined;
    if (start < end) nonEmpty.add(gid);
  }
  return nonEmpty;
};

/**
 * Dispatches embedded simple font program parsing by descriptor key/subtype.
 *
 * @param input - Embedded font program bytes and descriptor metadata.
 * @returns Glyph summary, or `undefined` when the program is corrupt/unsupported.
 * @throws This function does not throw.
 */
export const extractSimpleFontGlyphs = (
  input: SimpleFontProgramInput,
): SimpleFontGlyphSummary | undefined => {
  const { key, fontSubtype, fontFile3Subtype, bytes } = input;
  if (fontSubtype === 'Type1' || fontSubtype === 'MMType1') {
    if (key === 'FontFile') {
      const glyphNames = parseType1GlyphNames(bytes);
      if (glyphNames === undefined) return undefined;
      const builtIn = parseType1BuiltInEncodingResult(bytes);
      return {
        glyphNames,
        ...(builtIn?.kind === 'map' && { builtInEncoding: builtIn.encoding }),
        ...(builtIn?.kind === 'standard' && { builtInEncodingStandard: true }),
      };
    }
    if (key === 'FontFile3') {
      const sfntVersion = bytes.length >= 4
        ? (((bytes[0] ?? 0) << 24) | ((bytes[1] ?? 0) << 16) | ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0)) >>> 0
        : 0;
      if (fontFile3Subtype === 'Type1C' || sfntVersion === SFNT_VERSION_OTTO) {
        const glyphNames = parseCffSimpleGlyphNames(bytes);
        return glyphNames === undefined ? undefined : { glyphNames };
      }
      if (sfntVersion === SFNT_VERSION_TRUETYPE || sfntVersion === SFNT_VERSION_TRUE) {
        return parseTrueTypeGlyphSummary(bytes);
      }
      return undefined;
    }
    return undefined;
  }
  if (fontSubtype === 'TrueType') {
    if (key === 'FontFile2' || key === 'FontFile3') {
      return parseTrueTypeGlyphSummary(bytes);
    }
    return undefined;
  }
  return undefined;
};
