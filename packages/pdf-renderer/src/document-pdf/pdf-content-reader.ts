/**
 * PDF content-stream operator reader shared by artwork RGB detection,
 * snippet linting and final PDF/X-4 validation.
 *
 * Decodes literal/hex strings into raw bytes (keeping them as operands),
 * parses inline image dictionaries and boundaries, and strips comments.
 *
 * @module document-pdf/pdf-content-reader
 */

import { inflateSync, type ZlibOptions } from 'node:zlib';
import { createLogger } from '@publix/core';
import { decodePdfHexString, decodePdfLiteralString, decodePdfName } from './pdf-object-tree.js';
import {
  BYTE_CR,
  BYTE_LF,
  MAX_OBJECT_NESTING_DEPTH,
  isPdfDelimiterCode,
  isPdfWhitespaceCode,
} from './xref-tokenizer.js';

const logger = createLogger('PdfContentReader');

/** Maximum operands allowed for a single content stream operator (guard against malformed/DoS streams). */
const MAX_CONTENT_OPERANDS = 65_536;

/** Minimum operand counts required for core graphics/path operators (ISO 32000-1 Table 57/59). */
const MIN_OPERATOR_OPERANDS: Readonly<Record<string, number>> = {
  cm: 6,
  re: 4,
  m: 2,
  l: 2,
  c: 6,
  v: 4,
  y: 4,
  w: 1,
  J: 1,
  j: 1,
  M: 1,
  d: 2,
};

/** Operand value in a content stream. */
export type ContentOperand =
  | { kind: 'number'; value: number }
  | { kind: 'name'; value: string; raw?: string }
  | { kind: 'string'; bytes: Buffer }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'array'; items: ContentOperand[] }
  | { kind: 'dict'; entries: Map<string, ContentOperand>; rawKeys?: Map<string, string> };

/** Parsed content-stream operation (operator or inline image). */
export type ContentOperation =
  | { kind: 'operator'; name: string; operands: ContentOperand[] }
  | { kind: 'inlineImage'; dict: Map<string, ContentOperand>; data: Buffer; rawKeys?: Map<string, string> };

/** PDF delimiter byte codes (PDF Reference 1.6 §3.1.1). */
const BYTE_PERCENT = 0x25;
const BYTE_OPEN_PAREN = 0x28;
const BYTE_CLOSE_PAREN = 0x29;
const BYTE_SLASH = 0x2f;
const BYTE_LESS_THAN = 0x3c;
const BYTE_GREATER_THAN = 0x3e;
const BYTE_BACKSLASH = 0x5c;
const BYTE_OPEN_BRACKET = 0x5b;
const BYTE_CLOSE_BRACKET = 0x5d;

/** Inline image `EI` marker bytes and JPEG marker constants (ISO/IEC 10918-1). */
const BYTE_UPPER_E = 0x45;
const BYTE_UPPER_I = 0x49;
const JPEG_MARKER_PREFIX = 0xff;
const JPEG_SOI_SECOND = 0xd8;
const JPEG_EOI_SECOND = 0xd9;
const JPEG_TEM_MARKER = 0x01;
const JPEG_RST0_MARKER = 0xd0;
const JPEG_RST7_MARKER = 0xd7;
const JPEG_SOS_MARKER = 0xda;
const JPEG_STUFFING_BYTE = 0x00;

/** RunLengthDecode end-of-data marker byte (PDF Reference 1.6 §3.3.4). */
const RUN_LENGTH_EOD = 128;

/** ASCII85Decode end-of-data marker (PDF Reference 1.6 §3.3.2). */
const A85_EOD = Buffer.from('~>', 'latin1');

/** Fallback upper bound for inflated inline image output when expected size is unknown (64 MiB). */
const MAX_INLINE_INFLATE_BYTES = 64 * 1024 * 1024;
/** Maximum candidate `EI` markers probed for a single FlateDecode inline image. */
const MAX_INLINE_FLATEDECODE_CANDIDATES = 256;
/** Maximum total `inflateSync` trials allowed for a single FlateDecode inline image (DoS guard).
 *  Combined with up to `MAX_INLINE_WS_PROBES + 1` trials per candidate, worst-case runs stop after ~7-8 candidates with whitespace runs. */
const MAX_INLINE_FLATE_TRIALS = 64;
/** Maximum trailing whitespace bytes backtracked per candidate `EI` before trying `minEnd`. */
const MAX_INLINE_WS_PROBES = 8;

/**
 * Inline image layout constants.
 * Defined locally (rather than imported from `pdfx4/rules.ts`) to avoid a
 * circular module dependency because `rules.ts` imports helpers from this file.
 */
const BITS_PER_BYTE = 8;
const DEFAULT_INLINE_BPC = 8;
const INDEXED_DISALLOWED_BPC = 16;
const CHANNELS_ONE = 1;
const CHANNELS_GRAY = 1;
const CHANNELS_RGB_OR_LAB = 3;
const CHANNELS_CMYK = 4;
const ALLOWED_INLINE_BPC: ReadonlySet<number> = new Set([1, 2, 4, 8, 16]);
const PNG_PREDICTOR_MIN = 10;
const PNG_PREDICTOR_MAX = 15;

/** Inline image dictionary keys where duplicates could shadow validation rules. */
const CRITICAL_INLINE_IMAGE_KEYS: ReadonlySet<string> = new Set([
  'CS', 'ColorSpace', 'D', 'Decode', 'F', 'Filter', 'IM', 'ImageMask', 'Intent',
  'W', 'Width', 'H', 'Height', 'BPC', 'BitsPerComponent', 'DP', 'DecodeParms',
]);

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

type ParserState = {
  bytes: Buffer;
  index: number;
};

/**
 * Advances the parser past white-space and `%` comments.
 *
 * @param state - Mutable parser state.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const skipWhitespaceAndComments = (state: ParserState): void => {
  const { bytes } = state;
  while (state.index < bytes.length) {
    const code = bytes[state.index];
    if (code === undefined) return;
    if (isPdfWhitespaceCode(code)) {
      state.index++;
      continue;
    }
    if (code === BYTE_PERCENT) {
      state.index++;
      while (state.index < bytes.length) {
        const ch = bytes[state.index];
        if (ch === undefined || ch === BYTE_LF || ch === BYTE_CR) break;
        state.index++;
      }
      continue;
    }
    return;
  }
};

/**
 * Reads a PDF name token starting at `/`, returning both decoded text and raw token text.
 *
 * @param state - Mutable parser state positioned at `/`.
 * @returns Decoded value and raw escaped name text (without leading slash).
 * @throws This function does not throw.
 */
const readNameToken = (state: ParserState): { value: string; raw: string } => {
  const { bytes } = state;
  let j = state.index + 1;
  while (j < bytes.length) {
    const ch = bytes[j];
    if (ch === undefined || isPdfDelimiterCode(ch)) break;
    j++;
  }
  const raw = bytes.toString('latin1', state.index + 1, j);
  state.index = j;
  return { value: decodePdfName(raw), raw };
};

/**
 * Reads a PDF literal string `(...)` into raw decoded bytes.
 *
 * @param state - Mutable parser state positioned at `(`.
 * @returns Decoded string bytes.
 * @throws {Error} When the string is unterminated or malformed.
 */
const readLiteralString = (state: ParserState): Buffer => {
  const { bytes } = state;
  const start = state.index;
  let depth = 1;
  let j = start + 1;
  while (j < bytes.length) {
    const ch = bytes[j];
    if (ch === undefined) break;
    if (ch === BYTE_BACKSLASH) {
      if (bytes[j + 1] === BYTE_CR && bytes[j + 2] === BYTE_LF) j += 3;
      else j += 2;
      continue;
    }
    if (ch === BYTE_OPEN_PAREN) depth++;
    else if (ch === BYTE_CLOSE_PAREN) {
      depth--;
      if (depth === 0) {
        j++;
        break;
      }
    }
    j++;
  }
  if (depth !== 0) throw new Error(`pdfContentReader: unterminated literal string at byte ${start}`);
  const decoded = decodePdfLiteralString(bytes, start, j);
  if (decoded === null) throw new Error(`pdfContentReader: malformed literal string at byte ${start}`);
  state.index = j;
  return decoded;
};

/**
 * Reads a PDF hexadecimal string `<...>` into raw decoded bytes.
 *
 * @param state - Mutable parser state positioned at `<`.
 * @returns Decoded string bytes.
 * @throws {Error} When the string is unterminated or malformed.
 */
const readHexString = (state: ParserState): Buffer => {
  const { bytes } = state;
  const start = state.index;
  let j = start + 1;
  while (j < bytes.length) {
    const ch = bytes[j];
    if (ch === undefined || ch === BYTE_GREATER_THAN) break;
    j++;
  }
  if (bytes[j] === undefined) throw new Error(`pdfContentReader: unterminated hex string at byte ${start}`);
  const decoded = decodePdfHexString(bytes, start, j + 1);
  if (decoded === null) throw new Error(`pdfContentReader: malformed hex string at byte ${start}`);
  state.index = j + 1;
  return decoded;
};

/**
 * Parses a numeric token and rejects overflowing/non-finite values (`Infinity`, `-Infinity`, `NaN`).
 *
 * @param token - Numeric token text matching {@link NUMBER_PATTERN}.
 * @param byteOffset - Byte offset for diagnostic context.
 * @returns Finite JavaScript number.
 * @throws {Error} When the parsed number is not finite.
 */
const parseFiniteNumberToken = (token: string, byteOffset: number): number => {
  const value = Number(token);
  if (!Number.isFinite(value)) {
    throw new Error(`pdfContentReader: non-finite numeric operand "${token}" at byte ${byteOffset}`);
  }
  return value;
};

/**
 * Reads a single operand value from the content stream.
 *
 * @param state - Mutable parser state.
 * @param depth - Current container nesting depth.
 * @param inInlineImage - When true, enforces inline-image dictionary key rules.
 * @returns Parsed {@link ContentOperand}.
 * @throws {Error} On unexpected EOF, malformed syntax, or excessive nesting depth.
 */
const readValue = (state: ParserState, depth: number, inInlineImage = false): ContentOperand => {
  skipWhitespaceAndComments(state);
  const { bytes } = state;
  const code = bytes[state.index];
  if (code === undefined) throw new Error('pdfContentReader: unexpected end of content stream');
  if (code === BYTE_OPEN_PAREN) return { kind: 'string', bytes: readLiteralString(state) };
  if (code === BYTE_LESS_THAN) {
    if (bytes[state.index + 1] === BYTE_LESS_THAN) return readDict(state, depth + 1, inInlineImage);
    return { kind: 'string', bytes: readHexString(state) };
  }
  if (code === BYTE_OPEN_BRACKET) return readArray(state, depth + 1, inInlineImage);
  if (code === BYTE_SLASH) {
    const name = readNameToken(state);
    return { kind: 'name', value: name.value, raw: name.raw };
  }
  if (code === BYTE_CLOSE_PAREN || code === BYTE_GREATER_THAN || code === BYTE_CLOSE_BRACKET) {
    throw new Error(`pdfContentReader: unexpected delimiter "${String.fromCharCode(code)}" at byte ${state.index}`);
  }
  const token = readTokenText(state);
  if (NUMBER_PATTERN.test(token)) return { kind: 'number', value: parseFiniteNumberToken(token, state.index) };
  if (token === 'true') return { kind: 'boolean', value: true };
  if (token === 'false') return { kind: 'boolean', value: false };
  if (token === 'null') return { kind: 'null' };
  throw new Error(`pdfContentReader: unexpected keyword "${token}" inside operand value at byte ${state.index}`);
};

/**
 * Reads a PDF array `[...]` operand enforcing {@link MAX_OBJECT_NESTING_DEPTH}.
 *
 * @param state - Mutable parser state positioned at `[`.
 * @param depth - Current container nesting depth.
 * @param inInlineImage - When true, nested dictionaries reject duplicate decoded keys.
 * @returns Array operand.
 * @throws {Error} When unterminated or nesting depth exceeds the limit.
 */
const readArray = (state: ParserState, depth: number, inInlineImage = false): ContentOperand => {
  if (depth > MAX_OBJECT_NESTING_DEPTH) {
    throw new Error(`pdfContentReader: array nesting depth exceeds ${MAX_OBJECT_NESTING_DEPTH}`);
  }
  state.index++;
  const items: ContentOperand[] = [];
  for (;;) {
    skipWhitespaceAndComments(state);
    const code = state.bytes[state.index];
    if (code === undefined) throw new Error('pdfContentReader: unterminated array');
    if (code === BYTE_CLOSE_BRACKET) {
      state.index++;
      return { kind: 'array', items };
    }
    items.push(readValue(state, depth, inInlineImage));
  }
};

/**
 * Reads a PDF dictionary `<<...>>` operand enforcing {@link MAX_OBJECT_NESTING_DEPTH}.
 *
 * Duplicate decoded keys inside inline image sub-dictionaries (e.g.
 * `DeviceN /Attributes /Colorants`) are rejected to prevent shadowing attacks.
 *
 * @param state - Mutable parser state positioned at `<<`.
 * @param depth - Current container nesting depth.
 * @param inInlineImage - When true, duplicate decoded keys throw instead of warning.
 * @returns Dictionary operand.
 * @throws {Error} When unterminated, invalid, contains a duplicate inline key, or nesting depth exceeds the limit.
 */
const readDict = (state: ParserState, depth: number, inInlineImage = false): ContentOperand => {
  if (depth > MAX_OBJECT_NESTING_DEPTH) {
    throw new Error(`pdfContentReader: dictionary nesting depth exceeds ${MAX_OBJECT_NESTING_DEPTH}`);
  }
  state.index += 2;
  const entries = new Map<string, ContentOperand>();
  const rawKeys = new Map<string, string>();
  for (;;) {
    skipWhitespaceAndComments(state);
    const code = state.bytes[state.index];
    if (code === undefined) throw new Error('pdfContentReader: unterminated dictionary');
    if (code === BYTE_GREATER_THAN) {
      if (state.bytes[state.index + 1] !== BYTE_GREATER_THAN) {
        throw new Error('pdfContentReader: unexpected ">" in dictionary');
      }
      state.index += 2;
      return { kind: 'dict', entries, ...(rawKeys.size > 0 && { rawKeys }) };
    }
    if (code !== BYTE_SLASH) {
      throw new Error(`pdfContentReader: dictionary key must be a name at byte ${state.index}`);
    }
    const keyToken = readNameToken(state);
    if (entries.has(keyToken.value)) {
      if (inInlineImage) {
        throw new Error(
          `pdfContentReader: duplicate key /${keyToken.value} in inline image sub-dictionary at byte ${state.index}`,
        );
      }
      logger.warn('Duplicate key in content stream dictionary', { key: keyToken.value, offset: state.index });
    }
    const value = readValue(state, depth, inInlineImage);
    rawKeys.set(keyToken.value, keyToken.raw);
    entries.set(keyToken.value, value);
  }
};

/**
 * Reads a regular non-delimited token from the content stream.
 *
 * @param state - Mutable parser state.
 * @returns Token text in latin1.
 * @throws {Error} When positioned at a delimiter or unexpected byte.
 */
const readTokenText = (state: ParserState): string => {
  const { bytes } = state;
  const start = state.index;
  let j = state.index;
  while (j < bytes.length) {
    const ch = bytes[j];
    if (ch === undefined || isPdfDelimiterCode(ch)) break;
    j++;
  }
  if (j === start) {
    throw new Error(`pdfContentReader: unexpected character "${String.fromCharCode(bytes[state.index] ?? 0)}" at byte ${state.index}`);
  }
  state.index = j;
  return bytes.toString('latin1', start, j);
};

/**
 * Extracts a name operand value when the operand is a PDF name.
 *
 * @param value - Operand to inspect.
 * @returns Decoded name string, or undefined.
 * @throws This function does not throw.
 */
export const getOperandName = (value: ContentOperand | undefined): string | undefined =>
  value?.kind === 'name' ? value.value : undefined;

/**
 * Extracts a numeric operand value when the operand is a PDF number.
 *
 * @param value - Operand to inspect.
 * @returns Numeric value, or undefined.
 * @throws This function does not throw.
 */
const getOperandNumber = (value: ContentOperand | undefined): number | undefined =>
  value?.kind === 'number' ? value.value : undefined;

/**
 * Checks whether a value is a strictly positive finite integer.
 *
 * @param value - Candidate number.
 * @returns True when integer and `> 0`.
 * @throws This function does not throw.
 */
const isPositiveInteger = (value: number | undefined): value is number =>
  value !== undefined && Number.isInteger(value) && value > 0;

const INLINE_ALIAS_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['CS', 'ColorSpace'],
  ['D', 'Decode'],
  ['F', 'Filter'],
  ['I', 'Interpolate'],
  ['IM', 'ImageMask'],
  ['DP', 'DecodeParms'],
  ['W', 'Width'],
  ['H', 'Height'],
  ['BPC', 'BitsPerComponent'],
];

/**
 * Rejects inline image dictionaries that supply both an abbreviated key and
 * its full PDF equivalent (e.g. `/F` and `/Filter`) to prevent key-shadowing
 * bypasses.
 *
 * @param dict - Inline image dictionary operands.
 * @throws {Error} When both forms of any alias pair coexist.
 */
const assertNoConflictingInlineAliases = (dict: Map<string, ContentOperand>): void => {
  for (const [shortKey, longKey] of INLINE_ALIAS_PAIRS) {
    if (dict.has(shortKey) && dict.has(longKey)) {
      throw new Error(`pdfContentReader: inline image dictionary specifies conflicting keys /${shortKey} and /${longKey}`);
    }
  }
};

/**
 * Returns filter names from an inline image `/F` or `/Filter` operand.
 *
 * @param dict - Inline image dictionary operands.
 * @returns Ordered list of filter names.
 * @throws {Error} When `/Filter` is not a name or array of names.
 */
const getInlineFilters = (dict: Map<string, ContentOperand>): string[] => {
  const filter = dict.get('F') ?? dict.get('Filter');
  if (filter === undefined) return [];
  if (filter.kind === 'name') return [filter.value];
  if (filter.kind === 'array') {
    const names: string[] = [];
    for (const item of filter.items) {
      if (item.kind !== 'name') {
        throw new Error('pdfContentReader: inline image /Filter array contains a non-name entry');
      }
      names.push(item.value);
    }
    return names;
  }
  throw new Error(`pdfContentReader: inline image /Filter must be a name or array of names (got ${filter.kind})`);
};

/**
 * Normalizes a device or inline-abbreviated colour-space name (`G`/`RGB`/`CMYK`)
 * to its canonical PDF device colour-space name.
 *
 * @param name - PDF colour-space name token.
 * @param allowInlineAliases - When true, accepts `G`, `RGB`, and `CMYK` abbreviations.
 * @returns Canonical device colour-space name, or undefined when not a device colour space.
 * @throws This function does not throw.
 */
export const normalizeDeviceColorSpaceName = (
  name: string,
  allowInlineAliases = true,
): 'DeviceGray' | 'DeviceRGB' | 'DeviceCMYK' | undefined => {
  if (name === 'DeviceGray' || name === 'DefaultGray' || (allowInlineAliases && name === 'G')) {
    return 'DeviceGray';
  }
  if (name === 'DeviceRGB' || name === 'DefaultRGB' || (allowInlineAliases && name === 'RGB')) {
    return 'DeviceRGB';
  }
  if (name === 'DeviceCMYK' || name === 'DefaultCMYK' || (allowInlineAliases && name === 'CMYK')) {
    return 'DeviceCMYK';
  }
  return undefined;
};

/**
 * Returns channel count for inline image colour spaces when deterministically known.
 *
 * @param cs - Inline image `/CS` or `/ColorSpace` operand.
 * @returns Channel count or undefined when unknown.
 * @throws This function does not throw.
 */
const colorSpaceChannels = (cs: ContentOperand | undefined): number | undefined => {
  if (cs === undefined) return undefined;
  if (cs.kind === 'name') {
    const canonical = normalizeDeviceColorSpaceName(cs.value, true);
    if (canonical === 'DeviceGray') return CHANNELS_GRAY;
    if (canonical === 'DeviceRGB') return CHANNELS_RGB_OR_LAB;
    if (canonical === 'DeviceCMYK') return CHANNELS_CMYK;
    return undefined;
  }
  if (cs.kind === 'array') {
    const first = getOperandName(cs.items[0]);
    if (first === 'Indexed' || first === 'I' || first === 'Separation') return CHANNELS_ONE;
    if (first === 'CalGray') return CHANNELS_GRAY;
    if (first === 'DeviceN') {
      const names = cs.items[1];
      return names?.kind === 'array' && names.items.length > 0 ? names.items.length : undefined;
    }
    if (first === 'CalRGB' || first === 'Lab') return CHANNELS_RGB_OR_LAB;
    if (first === 'ICCBased') return undefined;
    return undefined;
  }
  return undefined;
};

type InlineImageMetrics = {
  width: number;
  height: number;
  bpc: number;
  channels: number | undefined;
  expectedLength: number | undefined;
};

/**
 * Validates inline image dimensions/BPC and computes expected decoded byte length.
 *
 * @param dict - Inline image dictionary operands.
 * @returns Validated metrics and expected uncompressed byte count.
 * @throws {Error} When present `W`, `H`, or `BPC` is not a positive integer.
 */
const computeInlineImageMetrics = (dict: Map<string, ContentOperand>): InlineImageMetrics => {
  const width = getOperandNumber(dict.get('W')) ?? getOperandNumber(dict.get('Width'));
  const height = getOperandNumber(dict.get('H')) ?? getOperandNumber(dict.get('Height'));
  if (!isPositiveInteger(width) || !isPositiveInteger(height)) {
    throw new Error('pdfContentReader: inline image Width and Height must be positive integers');
  }
  const imageMaskValue = dict.get('IM') ?? dict.get('ImageMask');
  if (imageMaskValue !== undefined && imageMaskValue.kind !== 'boolean') {
    throw new Error(`pdfContentReader: inline image /ImageMask must be a boolean (got ${imageMaskValue.kind})`);
  }
  const imageMask = imageMaskValue?.kind === 'boolean' ? imageMaskValue.value : false;
  const rawBpc = getOperandNumber(dict.get('BPC')) ?? getOperandNumber(dict.get('BitsPerComponent'));
  if (imageMask) {
    if (rawBpc !== undefined && rawBpc !== 1) {
      throw new Error('pdfContentReader: inline ImageMask BitsPerComponent must be 1');
    }
    const rowBytes = Math.ceil(width / BITS_PER_BYTE);
    const expectedLength = rowBytes * height;
    if (!Number.isSafeInteger(expectedLength)) {
      throw new Error('pdfContentReader: inline image dimensions overflow safe integer range');
    }
    return { width, height, bpc: 1, channels: CHANNELS_GRAY, expectedLength };
  }
  const bpc = rawBpc ?? DEFAULT_INLINE_BPC;
  if (!isPositiveInteger(bpc) || !ALLOWED_INLINE_BPC.has(bpc)) {
    throw new Error('pdfContentReader: inline image BitsPerComponent must be 1, 2, 4, 8, or 16');
  }
  const cs = dict.get('CS') ?? dict.get('ColorSpace');
  const csHead = cs?.kind === 'name'
    ? cs.value
    : cs?.kind === 'array' && cs.items[0]?.kind === 'name'
      ? cs.items[0].value
      : undefined;
  if ((csHead === 'Indexed' || csHead === 'I') && bpc === INDEXED_DISALLOWED_BPC) {
    throw new Error('pdfContentReader: inline Indexed image BitsPerComponent must be 1, 2, 4, or 8');
  }
  const channels = colorSpaceChannels(cs);
  if (channels === undefined) {
    return { width, height, bpc, channels: undefined, expectedLength: undefined };
  }
  const rowBits = width * channels * bpc;
  if (!Number.isSafeInteger(rowBits)) {
    throw new Error('pdfContentReader: inline image dimensions overflow safe integer range');
  }
  const rowBytes = Math.ceil(rowBits / BITS_PER_BYTE);
  const expectedLength = rowBytes * height;
  if (!Number.isSafeInteger(expectedLength)) {
    throw new Error('pdfContentReader: inline image dimensions overflow safe integer range');
  }
  return { width, height, bpc, channels, expectedLength };
};

/**
 * Computes expected inflated byte length accounting for PNG predictors (10–15)
 * using `/DecodeParms` (`/Columns`, `/Colors`, `/BitsPerComponent`) when present.
 * Unwraps a 1-element `/DP` array when only one filter is applied.
 *
 * @param dict - Inline image dictionary operands.
 * @param metrics - Validated inline image metrics.
 * @param filterCount - Number of filters in the inline image pipeline.
 * @returns Expected inflated length or undefined when unknown.
 * @throws This function does not throw.
 */
const computeFlateExpectedLength = (
  dict: Map<string, ContentOperand>,
  metrics: InlineImageMetrics,
  filterCount: number,
): number | undefined => {
  const rawDp = dict.get('DP') ?? dict.get('DecodeParms');
  const dp = filterCount === 1 && rawDp?.kind === 'array' && rawDp.items.length === 1
    ? rawDp.items[0]
    : rawDp;
  const dpDict = dp?.kind === 'dict' ? dp.entries : undefined;
  const predictor = getOperandNumber(dpDict?.get('Predictor'));
  if (
    predictor !== undefined
    && Number.isInteger(predictor)
    && predictor >= PNG_PREDICTOR_MIN
    && predictor <= PNG_PREDICTOR_MAX
  ) {
    const columns = getOperandNumber(dpDict?.get('Columns')) ?? metrics.width;
    const colors = getOperandNumber(dpDict?.get('Colors')) ?? metrics.channels;
    const dpBpc = getOperandNumber(dpDict?.get('BitsPerComponent')) ?? metrics.bpc;
    if (isPositiveInteger(columns) && isPositiveInteger(colors) && isPositiveInteger(dpBpc) && ALLOWED_INLINE_BPC.has(dpBpc)) {
      const rowBits = columns * colors * dpBpc;
      if (!Number.isSafeInteger(rowBits)) return undefined;
      const rowBytes = Math.ceil(rowBits / BITS_PER_BYTE);
      if (columns === metrics.width && colors === metrics.channels && dpBpc === metrics.bpc) {
        const expected = (rowBytes + 1) * metrics.height;
        return Number.isSafeInteger(expected) ? expected : undefined;
      }
      if (metrics.expectedLength !== undefined && rowBytes > 0 && metrics.expectedLength % rowBytes === 0) {
        const expected = (rowBytes + 1) * (metrics.expectedLength / rowBytes);
        return Number.isSafeInteger(expected) ? expected : undefined;
      }
      return undefined;
    }
    return undefined;
  }
  return metrics.expectedLength;
};

/**
 * Checks whether a byte offset terminates a PDF token.
 *
 * @param bytes - Content stream buffer.
 * @param index - Offset immediately after the token.
 * @returns True at EOF or when positioned on a delimiter/whitespace byte.
 * @throws This function does not throw.
 */
const isTokenBoundaryAfter = (bytes: Buffer, index: number): boolean => {
  if (index >= bytes.length) return true;
  const code = bytes[index];
  return code !== undefined && isPdfDelimiterCode(code);
};

/**
 * Advances past consecutive PDF whitespace bytes.
 *
 * @param bytes - Content stream buffer.
 * @param from - Start offset.
 * @returns First non-whitespace offset (or `bytes.length`).
 * @throws This function does not throw.
 */
const skipWhitespaceAt = (bytes: Buffer, from: number): number => {
  let i = from;
  while (i < bytes.length) {
    const ch = bytes[i];
    if (ch === undefined || !isPdfWhitespaceCode(ch)) break;
    i++;
  }
  return i;
};

/**
 * Finds the next standalone `EI` token preceded by white-space and followed by a boundary.
 *
 * @param bytes - Content stream buffer.
 * @param from - Search start offset.
 * @returns Token offsets or null when absent.
 * @throws This function does not throw.
 */
const findNextEi = (bytes: Buffer, from: number): { eiIndex: number; dataDelimiterIndex: number } | null => {
  for (let i = from + 1; i + 1 < bytes.length; i++) {
    if (bytes[i] !== BYTE_UPPER_E || bytes[i + 1] !== BYTE_UPPER_I) continue;
    const prev = bytes[i - 1];
    if (prev === undefined || !isPdfWhitespaceCode(prev)) continue;
    if (!isTokenBoundaryAfter(bytes, i + 2)) continue;
    let delimiterStart = i - 1;
    while (delimiterStart > from && isPdfWhitespaceCode(bytes[delimiterStart - 1] ?? 0)) delimiterStart--;
    return { eiIndex: i, dataDelimiterIndex: delimiterStart };
  }
  return null;
};

type InflateWithInfoResult = {
  buffer: Buffer;
  engine: { bytesWritten: number };
};

/**
 * Invokes Node's `inflateSync(slice, { info: true, maxOutputLength })` with explicit typing
 * because the installed `@types/node` omits the `info: true` overload.
 *
 * @param slice - Compressed zlib candidate bytes.
 * @param maxOutputLength - Upper bound on decompressed output bytes (prevents zip bombs).
 * @returns Inflated buffer and underlying engine byte counter.
 * @throws {Error} When decompression fails or output exceeds `maxOutputLength`.
 */
const inflateSyncWithInfo = (slice: Buffer, maxOutputLength: number): InflateWithInfoResult => {
  const fn = inflateSync as unknown as (
    buf: Buffer,
    options: ZlibOptions & { info: true; maxOutputLength: number },
  ) => InflateWithInfoResult;
  return fn(slice, { info: true, maxOutputLength });
};

/**
 * Finds the end of compressed inline image data deterministically.
 *
 * Unsupported filters (including `CCITTFaxDecode`/`CCF`, `JBIG2Decode`,
 * `LZWDecode`, `JPXDecode`, and unknown names) are rejected deterministically
 * instead of guessing with a heuristic `EI` scan.
 *
 * @param bytes - Content stream buffer.
 * @param dataStart - Byte index where image payload starts.
 * @param filter - Outer filter name.
 * @param expectedLength - Expected inflated payload size for FlateDecode.
 * @returns End byte index (exclusive) of the encoded image payload.
 * @throws {Error} When the filter is unsupported or boundary cannot be determined.
 */
const findCompressedInlineEnd = (
  bytes: Buffer,
  dataStart: number,
  filter: string,
  expectedLength: number | undefined,
): { dataEnd: number } => {
  if (filter === 'ASCIIHexDecode' || filter === 'AHx') {
    const endMarker = bytes.indexOf(BYTE_GREATER_THAN, dataStart);
    if (endMarker < 0) throw new Error('pdfContentReader: unterminated ASCIIHex inline image');
    return { dataEnd: endMarker + 1 };
  }
  if (filter === 'ASCII85Decode' || filter === 'A85') {
    const endMarker = bytes.indexOf(A85_EOD, dataStart);
    if (endMarker < 0) throw new Error('pdfContentReader: unterminated ASCII85 inline image');
    return { dataEnd: endMarker + A85_EOD.length };
  }
  if (filter === 'RunLengthDecode' || filter === 'RL') {
    let pos = dataStart;
    while (pos < bytes.length) {
      const len = bytes[pos];
      if (len === undefined) break;
      pos++;
      if (len === RUN_LENGTH_EOD) return { dataEnd: pos };
      if (len < RUN_LENGTH_EOD) pos += len + 1;
      else pos += 1;
      if (pos > bytes.length) throw new Error('pdfContentReader: truncated RunLength inline image');
    }
    throw new Error('pdfContentReader: unterminated RunLength inline image');
  }
  if (filter === 'DCTDecode' || filter === 'DCT') {
    if (bytes[dataStart] !== JPEG_MARKER_PREFIX || bytes[dataStart + 1] !== JPEG_SOI_SECOND) {
      throw new Error('pdfContentReader: DCTDecode inline image must start with JPEG SOI marker (0xFF 0xD8)');
    }
    const matchesEiAt = (end: number): boolean => {
      const eiIndex = skipWhitespaceAt(bytes, end);
      if (eiIndex === end) return false;
      return bytes[eiIndex] === BYTE_UPPER_E
        && bytes[eiIndex + 1] === BYTE_UPPER_I
        && isTokenBoundaryAfter(bytes, eiIndex + 2);
    };
    let pos = dataStart + 2;
    let inEntropyScan = false;
    while (pos + 1 < bytes.length) {
      if (bytes[pos] !== JPEG_MARKER_PREFIX) {
        pos++;
        continue;
      }
      const markerStart = pos;
      let markerPos = pos + 1;
      while (markerPos < bytes.length && bytes[markerPos] === JPEG_MARKER_PREFIX) {
        markerPos++;
      }
      const marker = bytes[markerPos];
      if (marker === undefined) break;

      if (inEntropyScan) {
        if (marker === JPEG_STUFFING_BYTE || (marker >= JPEG_RST0_MARKER && marker <= JPEG_RST7_MARKER)) {
          pos = markerPos + 1;
          continue;
        }
        if (marker === JPEG_EOI_SECOND) {
          const end = markerPos + 1;
          if (matchesEiAt(end)) return { dataEnd: end };
          pos = end;
          continue;
        }
        // Any other marker terminates the current entropy-coded scan.
        inEntropyScan = false;
        pos = markerStart;
        continue;
      }

      if (marker === JPEG_EOI_SECOND) {
        const end = markerPos + 1;
        if (matchesEiAt(end)) return { dataEnd: end };
        pos = end;
        continue;
      }
      if (marker === JPEG_STUFFING_BYTE) {
        throw new Error('pdfContentReader: unexpected 0xFF 0x00 marker byte outside JPEG entropy scan');
      }
      if (marker === JPEG_TEM_MARKER || (marker >= JPEG_RST0_MARKER && marker <= JPEG_RST7_MARKER)) {
        pos = markerPos + 1;
        continue;
      }
      if (markerPos + 2 >= bytes.length) {
        throw new Error('pdfContentReader: truncated JPEG segment length in DCTDecode inline image');
      }
      const segLen = ((bytes[markerPos + 1] ?? 0) << BITS_PER_BYTE) | (bytes[markerPos + 2] ?? 0);
      if (segLen < 2 || markerPos + 1 + segLen > bytes.length) {
        throw new Error('pdfContentReader: invalid JPEG segment length in DCTDecode inline image');
      }
      pos = markerPos + 1 + segLen;
      if (marker === JPEG_SOS_MARKER) {
        inEntropyScan = true;
      }
    }
    throw new Error('pdfContentReader: cannot determine DCTDecode inline image boundary');
  }

  if (filter !== 'FlateDecode' && filter !== 'Fl') {
    throw new Error(`pdfContentReader: unsupported inline image filter "${filter}"`);
  }

  if (expectedLength !== undefined && expectedLength > MAX_INLINE_INFLATE_BYTES) {
    throw new Error(
      `pdfContentReader: inline FlateDecode image declared size (${expectedLength}) exceeds limit (${MAX_INLINE_INFLATE_BYTES})`,
    );
  }
  const maxOutputLength = expectedLength !== undefined
    ? Math.min(expectedLength + 1, MAX_INLINE_INFLATE_BYTES)
    : MAX_INLINE_INFLATE_BYTES;
  const maxCumulativeOutputBytes = expectedLength !== undefined
    ? Math.min(maxOutputLength * MAX_INLINE_FLATE_TRIALS, MAX_INLINE_INFLATE_BYTES * 2)
    : MAX_INLINE_INFLATE_BYTES;
  let cumulativeOutputBytes = 0;
  let searchFrom = dataStart;
  let candidateCount = 0;
  let inflateTrials = 0;
  for (;;) {
    const candidate = findNextEi(bytes, searchFrom);
    if (candidate === null) {
      throw new Error('pdfContentReader: cannot determine FlateDecode inline image boundary');
    }
    candidateCount += 1;
    if (candidateCount > MAX_INLINE_FLATEDECODE_CANDIDATES) {
      throw new Error(
        `pdfContentReader: FlateDecode inline image exceeded candidate EI limit (${MAX_INLINE_FLATEDECODE_CANDIDATES})`,
      );
    }
    const eiIndex = candidate.eiIndex;
    // Try stripping up to MAX_INLINE_WS_PROBES trailing whitespace bytes, plus the
    // start of the whitespace run (`minEnd`) if longer, preventing DoS on huge whitespace runs.
    const minEnd = candidate.dataDelimiterIndex;
    const probeFloor = Math.max(minEnd, eiIndex - MAX_INLINE_WS_PROBES);
    const probeEnds: number[] = [];
    for (let end = eiIndex - 1; end >= probeFloor; end--) probeEnds.push(end);
    if (minEnd < probeFloor) probeEnds.push(minEnd);

    let accepted: number | null = null;
    for (const end of probeEnds) {
      if (end <= dataStart) continue;
      inflateTrials += 1;
      if (inflateTrials > MAX_INLINE_FLATE_TRIALS) {
        throw new Error(
          `pdfContentReader: FlateDecode inline image exceeded candidate EI limit (${MAX_INLINE_FLATE_TRIALS} inflate trials)`,
        );
      }
      const remainingBudget = maxCumulativeOutputBytes - cumulativeOutputBytes;
      if (remainingBudget <= 0) {
        throw new Error(
          `pdfContentReader: FlateDecode inline image exceeded cumulative inflate byte budget (${maxCumulativeOutputBytes})`,
        );
      }
      const trialCap = Math.min(maxOutputLength, remainingBudget);
      const slice = bytes.subarray(dataStart, end);
      try {
        const inflated = inflateSyncWithInfo(slice, trialCap);
        cumulativeOutputBytes += inflated.buffer.length;
        if (
          inflated.engine.bytesWritten === slice.length
          && (expectedLength === undefined || inflated.buffer.length === expectedLength)
        ) {
          accepted = end;
          break;
        }
      } catch (error) {
        // Only charge the full trial cap when inflation actually hit the output
        // limit; malformed/truncated zlib candidates (e.g. a spurious ` EI ` in
        // a multi-filter pipeline where `expectedLength` is unknown) fail fast
        // without exhausting the cumulative budget on the very first probe.
        const isOutputLimitError = error instanceof Error
          && 'code' in error
          && error.code === 'ERR_BUFFER_TOO_LARGE';
        cumulativeOutputBytes += isOutputLimitError
          ? trialCap
          : Math.min(slice.byteLength, trialCap);
        // Not a valid complete zlib stream ending at this candidate.
      }
    }
    if (accepted !== null) {
      return { dataEnd: accepted };
    }
    searchFrom = eiIndex + 2;
  }
};

/**
 * Verifies that an inline image payload is followed by white-space, `EI`, and a boundary.
 *
 * @param bytes - Content stream buffer.
 * @param dataEnd - End index (exclusive) of image payload.
 * @returns Byte index immediately after `EI`.
 * @throws {Error} When `EI` or its trailing token boundary is missing.
 */
const verifyTrailingEi = (bytes: Buffer, dataEnd: number): number => {
  const wsStart = dataEnd;
  let i = skipWhitespaceAt(bytes, dataEnd);
  if (i === wsStart) {
    throw new Error(`pdfContentReader: inline image EI must be preceded by whitespace at byte ${i}`);
  }
  if (bytes[i] !== BYTE_UPPER_E || bytes[i + 1] !== BYTE_UPPER_I) {
    throw new Error(`pdfContentReader: inline image is not followed by EI at byte ${i}`);
  }
  i += 2;
  if (!isTokenBoundaryAfter(bytes, i)) {
    throw new Error(`pdfContentReader: EI is not followed by a token boundary at byte ${i}`);
  }
  return i;
};

/**
 * Reads an inline image (`BI ... ID ... EI`) operation.
 *
 * Logs a warning via `logger.warn` when duplicate dictionary keys are encountered.
 *
 * @param state - Mutable parser state positioned after `BI`.
 * @returns Parsed inline image operation.
 * @throws {Error} On malformed dictionary, unsupported filter, or bad boundary.
 */
const readInlineImage = (state: ParserState): ContentOperation => {
  const { bytes } = state;
  const dict = new Map<string, ContentOperand>();
  const rawKeys = new Map<string, string>();
  for (;;) {
    skipWhitespaceAndComments(state);
    const code = bytes[state.index];
    if (code === undefined) throw new Error('pdfContentReader: unterminated inline image dictionary');
    if (code === BYTE_SLASH) {
      const keyToken = readNameToken(state);
      if (dict.has(keyToken.value)) {
        if (CRITICAL_INLINE_IMAGE_KEYS.has(keyToken.value)) {
          throw new Error(
            `pdfContentReader: duplicate critical key /${keyToken.value} in inline image dictionary at byte ${state.index}`,
          );
        }
        logger.warn('Duplicate key in inline image dictionary', { key: keyToken.value, offset: state.index });
      }
      const value = readValue(state, 1, true);
      rawKeys.set(keyToken.value, keyToken.raw);
      dict.set(keyToken.value, value);
      continue;
    }
    const token = readTokenText(state);
    if (token === 'ID') break;
    throw new Error(`pdfContentReader: expected ID in inline image dictionary, got "${token}"`);
  }

  // Spec: a single white-space character separates ID from binary image data.
  // If CRLF follows ID for binary/uncompressed data, try advancing 1 byte first
  // (in case 0x0A is the first data byte) and fall back to 2 bytes if EI check fails.
  const sep = bytes[state.index];
  if (sep === undefined || !isPdfWhitespaceCode(sep)) {
    throw new Error(`pdfContentReader: inline image ID must be followed by whitespace at byte ${state.index}`);
  }
  assertNoConflictingInlineAliases(dict);
  const filters = getInlineFilters(dict);
  const metrics = computeInlineImageMetrics(dict);
  const firstFilter = filters[0] ?? '';
  const isAsciiFilter = firstFilter === 'ASCIIHexDecode' || firstFilter === 'AHx'
    || firstFilter === 'ASCII85Decode' || firstFilter === 'A85';
  const isDctFilter = firstFilter === 'DCTDecode' || firstFilter === 'DCT';
  const isCrlf = sep === BYTE_CR && bytes[state.index + 1] === BYTE_LF;
  const singleStart = state.index + 1;
  // For DCTDecode + CRLF, prefer the offset that begins with JPEG SOI (0xFF 0xD8).
  const candidateStarts = isCrlf
    ? isAsciiFilter
      ? [singleStart + 1]
      : isDctFilter && bytes[singleStart + 1] === JPEG_MARKER_PREFIX && bytes[singleStart + 2] === JPEG_SOI_SECOND
        ? [singleStart + 1, singleStart]
        : [singleStart, singleStart + 1]
    : [singleStart];

  const flateExpected = filters.length > 1
    ? undefined
    : firstFilter === 'FlateDecode' || firstFilter === 'Fl'
      ? computeFlateExpectedLength(dict, metrics, filters.length)
      : metrics.expectedLength;

  let firstError: unknown;
  for (const actualDataStart of candidateStarts) {
    try {
      let dataEnd: number;
      if (filters.length === 0) {
        if (metrics.expectedLength === undefined) {
          throw new Error('pdfContentReader: cannot determine uncompressed inline image boundary');
        }
        dataEnd = actualDataStart + metrics.expectedLength;
        if (dataEnd > bytes.length) throw new Error('pdfContentReader: truncated uncompressed inline image');
      } else {
        // For filter pipelines (e.g. [/Fl /RL]), the outer filter's inflated length
        // is the intermediate encoded length rather than final pixel byte count.
        dataEnd = findCompressedInlineEnd(bytes, actualDataStart, firstFilter, flateExpected).dataEnd;
      }
      state.index = verifyTrailingEi(bytes, dataEnd);
      return {
        kind: 'inlineImage',
        dict,
        data: bytes.subarray(actualDataStart, dataEnd),
        ...(rawKeys.size > 0 && { rawKeys }),
      };
    } catch (error) {
      if (firstError === undefined) firstError = error;
    }
  }
  throw firstError;
};

/**
 * Reads a decoded content stream into operations.
 *
 * Strings are decoded into raw operand bytes; comments are stripped; inline
 * image dictionaries and data boundaries are parsed separately.
 *
 * @param bytes - Decoded content stream bytes.
 * @returns Ordered operator / inline-image operations.
 * @throws {Error} When syntax is malformed or an inline image boundary cannot be determined.
 */
export const readContentOperations = (bytes: Buffer): ContentOperation[] => {
  const state: ParserState = { bytes, index: 0 };
  const operations: ContentOperation[] = [];
  let operands: ContentOperand[] = [];

  for (;;) {
    skipWhitespaceAndComments(state);
    if (state.index >= bytes.length) break;
    const code = bytes[state.index];
    if (code === undefined) break;

    if (code === BYTE_OPEN_PAREN) {
      operands.push({ kind: 'string', bytes: readLiteralString(state) });
      continue;
    }
    if (code === BYTE_LESS_THAN) {
      if (bytes[state.index + 1] === BYTE_LESS_THAN) {
        operands.push(readDict(state, 1));
      } else {
        operands.push({ kind: 'string', bytes: readHexString(state) });
      }
      continue;
    }
    if (code === BYTE_OPEN_BRACKET) {
      operands.push(readArray(state, 1));
      continue;
    }
    if (code === BYTE_SLASH) {
      const name = readNameToken(state);
      operands.push({ kind: 'name', value: name.value, raw: name.raw });
      continue;
    }
    if (code === BYTE_CLOSE_BRACKET || code === BYTE_GREATER_THAN || code === BYTE_CLOSE_PAREN) {
      throw new Error(`pdfContentReader: unexpected delimiter "${String.fromCharCode(code)}" at byte ${state.index}`);
    }

    const token = readTokenText(state);
    if (NUMBER_PATTERN.test(token)) {
      operands.push({ kind: 'number', value: parseFiniteNumberToken(token, state.index) });
      continue;
    }
    if (token === 'true' || token === 'false') {
      operands.push({ kind: 'boolean', value: token === 'true' });
      continue;
    }
    if (token === 'null') {
      operands.push({ kind: 'null' });
      continue;
    }
    if (token === 'BI') {
      if (operands.length !== 0) throw new Error('pdfContentReader: BI must not follow operands');
      operations.push(readInlineImage(state));
      continue;
    }
    const minOperands = MIN_OPERATOR_OPERANDS[token];
    if (minOperands !== undefined && operands.length < minOperands) {
      throw new Error(
        `pdfContentReader: operator "${token}" requires at least ${minOperands} operand(s) (got ${operands.length}) at byte ${state.index}`,
      );
    }
    if (operands.length > MAX_CONTENT_OPERANDS) {
      throw new Error(
        `pdfContentReader: operator "${token}" exceeds max operand count (${MAX_CONTENT_OPERANDS}) at byte ${state.index}`,
      );
    }
    operations.push({ kind: 'operator', name: token, operands });
    operands = [];
  }

  if (operands.length > 0) {
    throw new Error('pdfContentReader: trailing operands without an operator');
  }
  return operations;
};

/**
 * Returns a string value from a content operand (name or latin1 string bytes).
 *
 * @param operand - Operand to inspect.
 * @returns Name text or decoded latin1 string bytes, otherwise undefined.
 * @throws This function does not throw.
 */
export const getOperandText = (operand: ContentOperand | undefined): string | undefined => {
  if (operand === undefined) return undefined;
  if (operand.kind === 'name') return operand.value;
  if (operand.kind === 'string') return operand.bytes.toString('latin1');
  return undefined;
};
