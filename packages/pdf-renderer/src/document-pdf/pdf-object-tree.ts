/**
 * Nested PDF object tree built from {@link PdfToken} streams.
 *
 * The flat xref tokenizer is sufficient for reference patching, but reading
 * catalog dictionaries, OutputIntent objects, resources and rule inputs needs
 * nested dictionaries/arrays with decoded string and name values.
 *
 * @module document-pdf/pdf-object-tree
 */

import { createLogger } from '@publix/core';
import {
  assertValidUtf16,
  BYTE_BOM_UTF16BE_HI,
  BYTE_BOM_UTF16BE_LO,
  BYTE_CR,
  BYTE_LF,
  MAX_OBJECT_NESTING_DEPTH,
  isPdfWhitespaceCode,
} from './xref-tokenizer.js';
import type { PdfToken } from './xref-tokenizer.js';

const logger = createLogger('PdfObjectTree');

/** Named byte constants for PDF syntax and text-string encoding. */
const BYTE_HASH = 0x23;
const BYTE_OPEN_PAREN = 0x28;
const BYTE_CLOSE_PAREN = 0x29;
const BYTE_LESS_THAN = 0x3c;
const BYTE_GREATER_THAN = 0x3e;
const BYTE_BACKSLASH = 0x5c;
const BYTE_DIGIT_ZERO = 0x30;
const BYTE_DIGIT_NINE = 0x39;
const BYTE_OCTAL_SEVEN = 0x37;
const BYTE_UPPER_A = 0x41;
const BYTE_UPPER_F = 0x46;
const BYTE_LOWER_A = 0x61;
const BYTE_LOWER_F = 0x66;
const BYTE_LOWER_B = 0x62;
const BYTE_LOWER_N = 0x6e;
const BYTE_LOWER_R = 0x72;
const BYTE_LOWER_T = 0x74;
const BYTE_BACKSPACE = 0x08;
const BYTE_TAB = 0x09;
const BYTE_FF = 0x0c;
const BYTE_PDF_DOC_LOW_MIN = 0x18;
const BYTE_PDF_DOC_LOW_MAX = 0x1f;
const BYTE_PDF_DOC_HIGH_MIN = 0x80;
const BYTE_PDF_DOC_HIGH_MAX = 0xa0;
const UNICODE_REPLACEMENT_CHAR = 0xfffd;

/** Shared fatal UTF-8 decoder that preserves a leading BOM for callers to detect. */
export const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** ISO 32000-1 Annex D Table D.2 PDFDocEncoding mapping for bytes 0x18–0x1F. */
const PDF_DOC_ENCODING_0X18_TO_0X1F: ReadonlyArray<number> = [
  0x02d8, // 0x18 breve
  0x02c7, // 0x19 caron
  0x02c6, // 0x1A circumflex
  0x02d9, // 0x1B dotaccent
  0x02dd, // 0x1C hungarumlaut
  0x02db, // 0x1D ogonek
  0x02da, // 0x1E ring
  0x02dc, // 0x1F tilde
];

/** ISO 32000-1 Annex D Table D.2 PDFDocEncoding mapping for bytes 0x80–0xA0. */
const PDF_DOC_ENCODING_0X80_TO_0XA0: ReadonlyArray<number> = [
  0x2022, // 0x80 bullet
  0x2020, // 0x81 dagger
  0x2021, // 0x82 daggerdbl
  0x2026, // 0x83 ellipsis
  0x2014, // 0x84 emdash
  0x2013, // 0x85 endash
  0x0192, // 0x86 florin
  0x2044, // 0x87 fraction
  0x2039, // 0x88 guilsinglleft
  0x203a, // 0x89 guilsinglright
  0x2212, // 0x8A minus
  0x2030, // 0x8B perthousand
  0x201e, // 0x8C quotedblbase
  0x201c, // 0x8D quotedblleft
  0x201d, // 0x8E quotedblright
  0x2018, // 0x8F quoteleft
  0x2019, // 0x90 quoteright
  0x201a, // 0x91 quotesinglbase
  0x2122, // 0x92 trademark
  0xfb01, // 0x93 fi
  0xfb02, // 0x94 fl
  0x0141, // 0x95 Lslash
  0x0152, // 0x96 OE
  0x0160, // 0x97 Scaron
  0x0178, // 0x98 Ydieresis
  0x017d, // 0x99 Zcaron
  0x0131, // 0x9A dotlessi
  0x0142, // 0x9B lslash
  0x0153, // 0x9C oe
  0x0161, // 0x9D scaron
  0x017e, // 0x9E zcaron
  0xfffd, // 0x9F undefined in PDFDocEncoding
  0x20ac, // 0xA0 Euro
];

/** Record of two distinct raw byte-encoded dictionary keys colliding after string decoding. */
export type PdfDictKeyCollision = {
  decodedKey: string;
  previousRaw: string;
  previousValue: PdfValue;
  currentRaw: string;
  currentValue: PdfValue;
};

/** Record of a duplicate dictionary key (identical raw bytes or distinct decoded collision). */
export type PdfDictDuplicateKey = {
  decodedKey: string;
  previousRaw: string;
  currentRaw: string;
  distinctBytes: boolean;
};

/** Raw name token text (without leading slash) keyed by parsed name node. */
const parsedNameRaw = new WeakMap<Extract<PdfValue, { kind: 'name' }>, string>();
/** Raw dictionary key token text (without leading slash) keyed by entries map and decoded key. */
const parsedDictRawKeys = new WeakMap<Map<string, PdfValue>, Map<string, string>>();
/** Raw-byte-keyed dictionary collisions preserved so overwritten entries never silently vanish. */
const parsedDictKeyCollisions = new WeakMap<Map<string, PdfValue>, PdfDictKeyCollision[]>();
/** All duplicate dictionary keys (including identical raw keys such as `/ColorSpace ... /ColorSpace ...`). */
const parsedDictDuplicates = new WeakMap<Map<string, PdfValue>, PdfDictDuplicateKey[]>();

/**
 * Returns raw-byte-keyed decoding collisions recorded while parsing a dictionary.
 *
 * @param entries - Parsed dictionary entries map.
 * @returns Recorded collisions (empty array when none occurred).
 * @throws This function does not throw.
 */
export const getPdfDictKeyCollisions = (
  entries: Map<string, PdfValue>,
): ReadonlyArray<PdfDictKeyCollision> =>
  parsedDictKeyCollisions.get(entries) ?? [];

/**
 * Returns all duplicate dictionary keys recorded while parsing a dictionary,
 * including identical raw keys (e.g. `/ColorSpace ... /ColorSpace ...`).
 *
 * @param entries - Parsed dictionary entries map.
 * @returns Recorded duplicate keys (empty array when none occurred).
 * @throws This function does not throw.
 */
export const getPdfDictDuplicates = (
  entries: Map<string, PdfValue>,
): ReadonlyArray<PdfDictDuplicateKey> =>
  parsedDictDuplicates.get(entries) ?? [];

/**
 * Returns the raw (still #XX-escaped) name token for a parsed name node.
 *
 * @param node - Parsed PDF value.
 * @returns Raw name text or undefined when the node is not a name.
 * @throws This function does not throw.
 */
export const getPdfNameRaw = (node: PdfValue): string | undefined =>
  node.kind === 'name' ? parsedNameRaw.get(node) : undefined;

/**
 * Returns the raw (still #XX-escaped) dictionary key token text for a parsed
 * dictionary entries map and decoded key name.
 *
 * @param entries - Parsed dictionary entries map.
 * @param decodedKey - Decoded dictionary key.
 * @returns Raw key token text (without leading slash), or undefined when unavailable.
 * @throws This function does not throw.
 */
export const getPdfDictRawKey = (
  entries: Map<string, PdfValue>,
  decodedKey: string,
): string | undefined =>
  parsedDictRawKeys.get(entries)?.get(decodedKey);

/** Nested PDF value representation used by PDF/X-4 stamping and validation. */
export type PdfValue =
  | { kind: 'name'; value: string }
  | { kind: 'num'; value: number }
  | { kind: 'bool'; value: boolean }
  | { kind: 'null' }
  | { kind: 'string'; value: Buffer }
  | { kind: 'ref'; target: number; gen: number }
  | { kind: 'array'; items: PdfValue[] }
  | { kind: 'dict'; entries: Map<string, PdfValue> };

/**
 * Converts a single ASCII hex digit byte code to its numeric value (0–15).
 *
 * @param code - ASCII byte code.
 * @returns Numeric value 0–15, or `-1` when not a hex digit.
 * @throws This function does not throw.
 */
const hexValue = (code: number): number => {
  if (code >= BYTE_DIGIT_ZERO && code <= BYTE_DIGIT_NINE) return code - BYTE_DIGIT_ZERO;
  if (code >= BYTE_UPPER_A && code <= BYTE_UPPER_F) return code - BYTE_UPPER_A + 10;
  if (code >= BYTE_LOWER_A && code <= BYTE_LOWER_F) return code - BYTE_LOWER_A + 10;
  return -1;
};

/**
 * Decodes PDF `#XX` name escapes into raw bytes.
 *
 * @param raw - Name token text without the leading slash.
 * @returns Decoded raw name bytes.
 * @throws This function does not throw.
 */
export const decodePdfNameBytes = (raw: string): Buffer => {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === BYTE_HASH && i + 2 < raw.length) {
      const hi = hexValue(raw.charCodeAt(i + 1));
      const lo = hexValue(raw.charCodeAt(i + 2));
      if (hi >= 0 && lo >= 0) {
        bytes.push((hi << 4) | lo);
        i += 2;
        continue;
      }
    }
    bytes.push(ch & 0xff);
  }
  return Buffer.from(bytes);
};

/**
 * Decodes PDF `#XX` name escapes into a UTF-8 string (falling back to latin1
 * for non-UTF-8 byte sequences so binary names stay lossless).
 *
 * Note: Because valid UTF-8 and invalid UTF-8 byte sequences can decode to the
 * same JavaScript string (e.g. `/#C3#A9` and `/#E9` both decode to `'é'`),
 * callers that need byte-exact identity (such as dictionary key collision
 * detection or PDF/X-4 name length checks) should use {@link decodePdfNameBytes}
 * or {@link getPdfDictRawKey}.
 *
 * @param raw - Name token text without the leading slash.
 * @returns Decoded name string.
 * @throws This function does not throw.
 */
export const decodePdfName = (raw: string): string => {
  const buf = decodePdfNameBytes(raw);
  try {
    return UTF8_FATAL_DECODER.decode(buf);
  } catch {
    return buf.toString('latin1');
  }
};

/**
 * Decodes a PDF literal string (`(...)`) token into raw bytes.
 *
 * Handles balanced inner parentheses, backslash escapes at every nesting
 * depth, octal escapes, line continuations (`\` + CR/LF/CRLF), and EOL
 * normalization (unescaped CR / CRLF → LF per ISO 32000-1 §7.3.4.2).
 *
 * @param sourceBytes - Full object body buffer.
 * @param start - Index of the opening `(`.
 * @param end - Index just after the closing `)`.
 * @returns Decoded bytes, or `null` when the token is malformed.
 * @throws This function does not throw.
 */
export const decodePdfLiteralString = (sourceBytes: Buffer, start: number, end: number): Buffer | null => {
  if (end - start < 2 || sourceBytes[start] !== BYTE_OPEN_PAREN || sourceBytes[end - 1] !== BYTE_CLOSE_PAREN) return null;
  const out: number[] = [];
  let i = start + 1;
  const last = end - 1;
  let depth = 0;
  while (i < last) {
    const code = sourceBytes[i];
    if (code === undefined) return null;
    if (code === BYTE_BACKSLASH /* backslash — applies at every paren depth */) {
      i++;
      if (i >= last) return null;
      const esc = sourceBytes[i];
      if (esc === undefined) return null;
      if (esc === BYTE_LOWER_N) { out.push(BYTE_LF); i++; continue; }
      if (esc === BYTE_LOWER_R) { out.push(BYTE_CR); i++; continue; }
      if (esc === BYTE_LOWER_T) { out.push(BYTE_TAB); i++; continue; }
      if (esc === BYTE_LOWER_B) { out.push(BYTE_BACKSPACE); i++; continue; }
      if (esc === BYTE_LOWER_F) { out.push(BYTE_FF); i++; continue; }
      if (esc === BYTE_OPEN_PAREN || esc === BYTE_CLOSE_PAREN || esc === BYTE_BACKSLASH) { out.push(esc); i++; continue; }
      if (esc === BYTE_CR) {
        i++;
        if (i < last && sourceBytes[i] === BYTE_LF) i++;
        continue;
      }
      if (esc === BYTE_LF) { i++; continue; }
      if (esc >= BYTE_DIGIT_ZERO && esc <= BYTE_OCTAL_SEVEN) {
        let value = esc - BYTE_DIGIT_ZERO;
        i++;
        for (let k = 0; k < 2 && i < last; k++) {
          const next = sourceBytes[i];
          if (next === undefined || next < BYTE_DIGIT_ZERO || next > BYTE_OCTAL_SEVEN) break;
          value = (value << 3) | (next - BYTE_DIGIT_ZERO);
          i++;
        }
        out.push(value & 0xff);
        continue;
      }
      // Unknown escape: backslash is ignored, character kept.
      out.push(esc);
      i++;
      continue;
    }
    if (code === BYTE_OPEN_PAREN) {
      depth++;
      out.push(code);
      i++;
      continue;
    }
    if (code === BYTE_CLOSE_PAREN) {
      if (depth === 0) return null;
      depth--;
      out.push(code);
      i++;
      continue;
    }
    if (code === BYTE_CR) {
      // Unescaped CR or CRLF normalizes to LF (ISO 32000-1 §7.3.4.2).
      out.push(BYTE_LF);
      i++;
      if (i < last && sourceBytes[i] === BYTE_LF) i++;
      continue;
    }
    out.push(code);
    i++;
  }
  if (depth !== 0) return null;
  return Buffer.from(out);
};

/**
 * Decodes a PDF hexadecimal string (`<...>`) token into raw bytes.
 *
 * Whitespace is ignored and an odd final digit is padded with a trailing zero.
 *
 * @param sourceBytes - Full object body buffer.
 * @param start - Index of the opening `<`.
 * @param end - Index just after the closing `>`.
 * @returns Decoded bytes, or `null` when the token is malformed or contains a non-hex character.
 * @throws This function does not throw.
 */
export const decodePdfHexString = (sourceBytes: Buffer, start: number, end: number): Buffer | null => {
  if (end - start < 2 || sourceBytes[start] !== BYTE_LESS_THAN || sourceBytes[end - 1] !== BYTE_GREATER_THAN) return null;
  const digits: number[] = [];
  for (let i = start + 1; i < end - 1; i++) {
    const code = sourceBytes[i];
    if (code === undefined) return null;
    if (isPdfWhitespaceCode(code)) continue;
    const value = hexValue(code);
    if (value < 0) return null;
    digits.push(value);
  }
  if (digits.length % 2 === 1) digits.push(0);
  const out = Buffer.alloc(digits.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = ((digits[i * 2] ?? 0) << 4) | (digits[i * 2 + 1] ?? 0);
  }
  return out;
};

type ParseContext = {
  tokens: PdfToken[];
  sourceBytes: Buffer;
  index: number;
};

/**
 * Parses one PDF value from the token stream.
 *
 * @param ctx - Mutable parse context.
 * @param depth - Current container nesting depth.
 * @returns Parsed value, or `null` when malformed, non-finite, or nesting exceeds {@link MAX_OBJECT_NESTING_DEPTH}.
 * @throws This function does not throw.
 */
const parseValue = (ctx: ParseContext, depth: number): PdfValue | null => {
  // Matches pdf-lib-node-reader and pdf-content-reader: root is depth 0, up to MAX_OBJECT_NESTING_DEPTH levels allowed.
  if (depth > MAX_OBJECT_NESTING_DEPTH) return null;
  const token = ctx.tokens[ctx.index];
  if (token === undefined) return null;
  if (token.kind === 'num') {
    if (!Number.isFinite(token.value)) return null;
    ctx.index++;
    return { kind: 'num', value: token.value };
  }
  if (token.kind === 'name') {
    ctx.index++;
    const node: Extract<PdfValue, { kind: 'name' }> = { kind: 'name', value: decodePdfName(token.text) };
    parsedNameRaw.set(node, token.text);
    return node;
  }
  if (token.kind === 'ref') {
    ctx.index++;
    return { kind: 'ref', target: token.target, gen: token.gen };
  }
  if (token.kind === 'string') {
    const decoded = decodePdfLiteralString(ctx.sourceBytes, token.start, token.end);
    if (decoded === null) return null;
    ctx.index++;
    return { kind: 'string', value: decoded };
  }
  if (token.kind === 'hexstring') {
    const decoded = decodePdfHexString(ctx.sourceBytes, token.start, token.end);
    if (decoded === null) return null;
    ctx.index++;
    return { kind: 'string', value: decoded };
  }
  if (token.kind === 'keyword') {
    if (token.text === 'true' || token.text === 'false') {
      ctx.index++;
      return { kind: 'bool', value: token.text === 'true' };
    }
    if (token.text === 'null') {
      ctx.index++;
      return { kind: 'null' };
    }
    return null;
  }
  if (token.kind === 'punct' && token.text === '<<') {
    ctx.index++;
    const entries = new Map<string, PdfValue>();
    const rawKeys = new Map<string, string>();
    const collisions: PdfDictKeyCollision[] = [];
    const duplicates: PdfDictDuplicateKey[] = [];
    for (;;) {
      const key = ctx.tokens[ctx.index];
      if (key === undefined) return null;
      if (key.kind === 'punct' && key.text === '>>') {
        ctx.index++;
        parsedDictRawKeys.set(entries, rawKeys);
        if (collisions.length > 0) parsedDictKeyCollisions.set(entries, collisions);
        if (duplicates.length > 0) parsedDictDuplicates.set(entries, duplicates);
        return { kind: 'dict', entries };
      }
      if (key.kind !== 'name') return null;
      ctx.index++;
      const value = parseValue(ctx, depth + 1);
      if (value === null) return null;
      const decodedKey = decodePdfName(key.text);
      const prevRawKey = rawKeys.get(decodedKey);
      const prevValue = entries.get(decodedKey);
      if (prevValue !== undefined) {
        const distinctBytes = prevRawKey !== undefined
          && !decodePdfNameBytes(prevRawKey).equals(decodePdfNameBytes(key.text));
        duplicates.push({
          decodedKey,
          previousRaw: prevRawKey ?? key.text,
          currentRaw: key.text,
          distinctBytes,
        });
        if (distinctBytes) {
          collisions.push({
            decodedKey,
            previousRaw: prevRawKey,
            previousValue: prevValue,
            currentRaw: key.text,
            currentValue: value,
          });
          logger.warn(
            'PDF dictionary key collision after UTF-8/latin1 decoding from distinct raw byte sequences; keeping latest value',
            { key: decodedKey, previousRaw: prevRawKey, currentRaw: key.text },
          );
        } else {
          logger.warn('Duplicate key in PDF dictionary; keeping latest value', { key: decodedKey });
        }
      }
      entries.set(decodedKey, value);
      rawKeys.set(decodedKey, key.text);
    }
  }
  if (token.kind === 'punct' && token.text === '[') {
    ctx.index++;
    const items: PdfValue[] = [];
    for (;;) {
      const next = ctx.tokens[ctx.index];
      if (next === undefined) return null;
      if (next.kind === 'punct' && next.text === ']') {
        ctx.index++;
        return { kind: 'array', items };
      }
      const value = parseValue(ctx, depth + 1);
      if (value === null) return null;
      items.push(value);
    }
  }
  return null;
};

/**
 * Parses a nested PDF object value starting at a flat token index.
 *
 * @param tokens - Token list from `tokenizePdfObjectBody`.
 * @param sourceBytes - Object body buffer the tokens refer to.
 * @param startIndex - Index of the first token of the value.
 * @returns Parsed value and the next token index, or `null` on malformed input.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const body = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1');
 * const { tokens } = tokenizePdfObjectBody(body);
 * const parsed = parseTokensToObject(tokens, body, 0);
 * // parsed?.value.kind === 'dict'
 * ```
 */
export const parseTokensToObject = (
  tokens: PdfToken[],
  sourceBytes: Buffer,
  startIndex: number,
): { value: PdfValue; nextIndex: number } | null => {
  const ctx: ParseContext = { tokens, sourceBytes, index: startIndex };
  const value = parseValue(ctx, 0);
  if (value === null) return null;
  return { value, nextIndex: ctx.index };
};

/**
 * Finds a dictionary entry by decoded name.
 *
 * @param value - PDF value to inspect.
 * @param name - Decoded entry name.
 * @returns Entry value, or `undefined`.
 * @throws This function does not throw.
 */
export const getDictEntry = (value: PdfValue, name: string): PdfValue | undefined =>
  value.kind === 'dict' ? value.entries.get(name) : undefined;

/**
 * Decodes raw PDF text string bytes (UTF-16BE with BOM or PDFDocEncoding).
 *
 * Uses ISO 32000-1 Annex D Table D.2 mapping for bytes `0x18`–`0x1F` and
 * `0x80`–`0xA0`, and rejects UTF-16BE payloads with odd lengths or unpaired
 * surrogates.
 *
 * @param bytes - Decoded byte string payload.
 * @returns Decoded Unicode string.
 * @throws {Error} When a UTF-16BE payload has an odd byte length or unpaired surrogates.
 */
export const decodePdfTextBytes = (bytes: Buffer): string => {
  if (bytes.length >= 2 && bytes[0] === BYTE_BOM_UTF16BE_HI && bytes[1] === BYTE_BOM_UTF16BE_LO) {
    const payload = bytes.subarray(2);
    if (payload.length % 2 !== 0) {
      throw new Error(`Invalid UTF-16BE PDF text string: odd byte length ${payload.length}`);
    }
    const swapped = Buffer.from(payload);
    swapped.swap16();
    const decoded = swapped.toString('utf16le');
    assertValidUtf16(decoded);
    return decoded;
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const code = bytes[i];
    if (code === undefined) break;
    if (code >= BYTE_PDF_DOC_LOW_MIN && code <= BYTE_PDF_DOC_LOW_MAX) {
      const mapped = PDF_DOC_ENCODING_0X18_TO_0X1F[code - BYTE_PDF_DOC_LOW_MIN] ?? UNICODE_REPLACEMENT_CHAR;
      out += String.fromCharCode(mapped);
    } else if (code >= BYTE_PDF_DOC_HIGH_MIN && code <= BYTE_PDF_DOC_HIGH_MAX) {
      const mapped = PDF_DOC_ENCODING_0X80_TO_0XA0[code - BYTE_PDF_DOC_HIGH_MIN] ?? UNICODE_REPLACEMENT_CHAR;
      out += String.fromCharCode(mapped);
    } else {
      out += String.fromCharCode(code);
    }
  }
  return out;
};

/**
 * Returns the string content of a name or byte-string value.
 *
 * @param value - PDF value to inspect.
 * @returns Decoded string (UTF-16BE when BOM is present), or `undefined`.
 * @throws {Error} When a UTF-16BE text string has an odd byte length or unpaired surrogates.
 */
export const getPdfText = (value: PdfValue | undefined): string | undefined => {
  if (value === undefined) return undefined;
  if (value.kind === 'name') return value.value;
  if (value.kind === 'string') return decodePdfTextBytes(value.value);
  return undefined;
};

