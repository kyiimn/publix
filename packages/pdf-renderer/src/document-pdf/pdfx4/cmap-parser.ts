/**
 * PDF CMap interpreter per ISO 32000-1 §9.7.5.4 and §9.7.6.2.
 *
 * Parses `codespacerange`, `cidchar`, `cidrange`, `notdefchar`, `notdefrange`,
 * `usecmap`, `CMapName`, `WMode`, and `CIDSystemInfo` entries, then decodes
 * arbitrary-length byte strings to CIDs using multidimensional codespace
 * matching.
 *
 * @module pdfx4/cmap-parser
 */

/** CMap `CIDSystemInfo` registry/ordering metadata. */
export type CmapCidSystemInfo = {
  registry?: string;
  ordering?: string;
  supplement?: number;
};

/** Multidimensional codespace range (one byte range per position). */
export type CmapCodespace = {
  length: number;
  low: Uint8Array;
  high: Uint8Array;
};

/** Numeric CID range for one code length. */
export type CmapCidRange = {
  length: number;
  low: number;
  high: number;
  cidStart: number;
};

/** Parsed CMap with lookup tables and optional `usecmap` base chain. */
export type ParsedCmap = {
  name?: string;
  wMode?: number;
  cidSystemInfo?: CmapCidSystemInfo;
  codespaces: readonly CmapCodespace[];
  cidCharsByLength: ReadonlyMap<number, ReadonlyMap<number, number>>;
  cidRangesByLength: ReadonlyMap<number, readonly CmapCidRange[]>;
  notdefCharsByLength: ReadonlyMap<number, ReadonlyMap<number, number>>;
  notdefRangesByLength: ReadonlyMap<number, readonly CmapCidRange[]>;
  base?: ParsedCmap;
};

/** Result of parsing a CMap stream/text. */
export type CmapParseResult =
  | { ok: true; cmap: ParsedCmap }
  | { ok: false; error: string };

/** Invalid byte sequence encountered while decoding a CMap text string. */
export type CmapInvalidCode = {
  offset: number;
  bytes: Buffer;
};

/** Result of decoding a byte string through a parsed CMap. */
export type CmapDecodeResult = {
  cids: number[];
  invalidCodes: CmapInvalidCode[];
};

/** Options for resolving `usecmap` base CMaps. */
export type ParseCmapOptions = {
  resolveBaseCmap?: (
    name: string,
    activeNames?: ReadonlySet<string>,
  ) => ParsedCmap | undefined;
  /** Internal recursion state used to reject cyclic `usecmap` chains. */
  activeBaseNames?: ReadonlySet<string>;
};

type CmapToken =
  | { kind: 'name'; value: string }
  | { kind: 'hex'; bytes: Uint8Array }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'word'; value: string }
  | { kind: 'punct'; value: '[' | ']' | '<<' | '>>' };

type CmapTokenizeResult =
  | { ok: true; tokens: CmapToken[] }
  | { ok: false; error: string };

const MAX_CMAP_CODE_BYTES = 4;
const MAX_CMAP_CHAIN_DEPTH = 16;
const activeCmapParseNames = new Set<string>();
const WHITESPACE_CODES: ReadonlySet<number> = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIMITER_CODES: ReadonlySet<number> = new Set([
  0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25,
]);
const BYTE_OPEN_PAREN = 0x28;
const BYTE_CLOSE_PAREN = 0x29;
const BYTE_LESS_THAN = 0x3c;
const BYTE_GREATER_THAN = 0x3e;
const BYTE_OPEN_BRACKET = 0x5b;
const BYTE_CLOSE_BRACKET = 0x5d;
const BYTE_SLASH = 0x2f;
const BYTE_PERCENT = 0x25;
const BYTE_BACKSLASH = 0x5c;
const BYTE_ZERO = 0x30;
const BYTE_SEVEN = 0x37;
const BYTE_LF = 0x0a;
const BYTE_CR = 0x0d;

/**
 * Converts one ASCII hex digit code to 0..15.
 *
 * @param code - Byte code.
 * @returns Numeric hex value, or `-1` when not a hex digit.
 * @throws This function does not throw.
 */
const hexDigitValue = (code: number): number => {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  return -1;
};

/**
 * Parses a PostScript literal string starting at `(` into latin1 text.
 *
 * @param bytes - CMap source bytes.
 * @param start - Offset of the opening parenthesis.
 * @returns Parsed value and next index, or an error message.
 * @throws This function does not throw.
 */
const parseCmapLiteralString = (
  bytes: Uint8Array,
  start: number,
): { ok: true; value: string; nextIndex: number } | { ok: false; error: string } => {
  let i = start + 1;
  let depth = 1;
  let out = '';
  while (i < bytes.length) {
    const code = bytes[i] ?? 0;
    if (code === BYTE_BACKSLASH) {
      i += 1;
      if (i >= bytes.length) return { ok: false, error: 'unterminated escape in CMap string' };
      const esc = bytes[i] ?? 0;
      i += 1;
      if (esc === 0x6e) out += '\n';
      else if (esc === 0x72) out += '\r';
      else if (esc === 0x74) out += '\t';
      else if (esc === 0x62) out += '\b';
      else if (esc === 0x66) out += '\f';
      else if (esc === BYTE_CR) {
        if (bytes[i] === BYTE_LF) i += 1;
      } else if (esc === BYTE_LF) {
        // Line continuation: no character emitted.
      } else if (esc >= BYTE_ZERO && esc <= BYTE_SEVEN) {
        let value = esc - BYTE_ZERO;
        for (let k = 0; k < 2 && i < bytes.length; k += 1) {
          const next = bytes[i] ?? 0;
          if (next < BYTE_ZERO || next > BYTE_SEVEN) break;
          value = (value * 8) + (next - BYTE_ZERO);
          i += 1;
        }
        out += String.fromCharCode(value & 0xff);
      } else {
        out += String.fromCharCode(esc);
      }
      continue;
    }
    if (code === BYTE_OPEN_PAREN) {
      depth += 1;
      out += '(';
      i += 1;
      continue;
    }
    if (code === BYTE_CLOSE_PAREN) {
      depth -= 1;
      i += 1;
      if (depth === 0) return { ok: true, value: out, nextIndex: i };
      out += ')';
      continue;
    }
    out += String.fromCharCode(code);
    i += 1;
  }
  return { ok: false, error: 'unterminated CMap literal string' };
};

/**
 * Tokenizes CMap source bytes into names, hex strings, numbers, strings, and words.
 *
 * @param bytes - CMap source bytes.
 * @returns Token list or an error describing malformed input.
 * @throws This function does not throw.
 */
const tokenizeCmap = (bytes: Uint8Array): CmapTokenizeResult => {
  const tokens: CmapToken[] = [];
  let i = 0;
  while (i < bytes.length) {
    const code = bytes[i] ?? 0;
    if (WHITESPACE_CODES.has(code)) {
      i += 1;
      continue;
    }
    if (code === BYTE_PERCENT) {
      i += 1;
      while (i < bytes.length) {
        const ch = bytes[i] ?? 0;
        if (ch === BYTE_LF || ch === BYTE_CR) break;
        i += 1;
      }
      continue;
    }
    if (code === BYTE_LESS_THAN) {
      if (bytes[i + 1] === BYTE_LESS_THAN) {
        tokens.push({ kind: 'punct', value: '<<' });
        i += 2;
        continue;
      }
      i += 1;
      let digits = '';
      let closed = false;
      while (i < bytes.length) {
        const ch = bytes[i] ?? 0;
        i += 1;
        if (ch === BYTE_GREATER_THAN) {
          closed = true;
          break;
        }
        if (WHITESPACE_CODES.has(ch)) continue;
        if (hexDigitValue(ch) < 0) {
          return { ok: false, error: `invalid hex character 0x${ch.toString(16)} in CMap` };
        }
        digits += String.fromCharCode(ch);
      }
      if (!closed) return { ok: false, error: 'unterminated CMap hex string' };
      if (digits.length % 2 !== 0) return { ok: false, error: 'CMap hex string has an odd digit count' };
      tokens.push({ kind: 'hex', bytes: Buffer.from(digits, 'hex') });
      continue;
    }
    if (code === BYTE_GREATER_THAN) {
      if (bytes[i + 1] === BYTE_GREATER_THAN) {
        tokens.push({ kind: 'punct', value: '>>' });
        i += 2;
        continue;
      }
      return { ok: false, error: 'unexpected > in CMap' };
    }
    if (code === BYTE_OPEN_PAREN) {
      const parsed = parseCmapLiteralString(bytes, i);
      if (!parsed.ok) return parsed;
      tokens.push({ kind: 'string', value: parsed.value });
      i = parsed.nextIndex;
      continue;
    }
    if (code === BYTE_OPEN_BRACKET || code === BYTE_CLOSE_BRACKET) {
      tokens.push({ kind: 'punct', value: code === BYTE_OPEN_BRACKET ? '[' : ']' });
      i += 1;
      continue;
    }
    if (code === BYTE_SLASH) {
      i += 1;
      const start = i;
      while (i < bytes.length) {
        const ch = bytes[i] ?? 0;
        if (WHITESPACE_CODES.has(ch) || DELIMITER_CODES.has(ch)) break;
        i += 1;
      }
      tokens.push({ kind: 'name', value: String.fromCharCode(...bytes.subarray(start, i)) });
      continue;
    }
    if (
      (code >= BYTE_ZERO && code <= 0x39)
      || ((code === 0x2b || code === 0x2d || code === 0x2e) && i + 1 < bytes.length)
    ) {
      const start = i;
      while (i < bytes.length) {
        const ch = bytes[i] ?? 0;
        const numeric = (ch >= BYTE_ZERO && ch <= 0x39) || ch === 0x2b || ch === 0x2d || ch === 0x2e;
        if (!numeric) break;
        i += 1;
      }
      const text = String.fromCharCode(...bytes.subarray(start, i));
      const value = Number(text);
      if (Number.isFinite(value)) {
        tokens.push({ kind: 'number', value });
        continue;
      }
      tokens.push({ kind: 'word', value: text });
      continue;
    }
    const start = i;
    while (i < bytes.length) {
      const ch = bytes[i] ?? 0;
      if (WHITESPACE_CODES.has(ch) || DELIMITER_CODES.has(ch)) break;
      i += 1;
    }
    if (i === start) {
      return { ok: false, error: `unexpected CMap byte 0x${code.toString(16)}` };
    }
    tokens.push({ kind: 'word', value: String.fromCharCode(...bytes.subarray(start, i)) });
  }
  return { ok: true, tokens };
};

/**
 * Reads a big-endian numeric value from a 1..4-byte code.
 *
 * @param bytes - Code bytes.
 * @returns Unsigned numeric code value.
 * @throws This function does not throw.
 */
const readCmapCodeValue = (bytes: Uint8Array): number => {
  let value = 0;
  for (const byte of bytes) value = value * 256 + byte;
  return value;
};

/**
 * Compares two equal-length code byte sequences lexicographically.
 *
 * @param low - Lower bound bytes.
 * @param value - Candidate bytes.
 * @param high - Upper bound bytes.
 * @returns True when `low <= value <= high` bytewise.
 * @throws This function does not throw.
 */
const isWithinCodespace = (low: Uint8Array, value: Uint8Array, high: Uint8Array): boolean => {
  for (let k = 0; k < low.length; k += 1) {
    const b = value[k] ?? 0;
    if (b < (low[k] ?? 0) || b > (high[k] ?? 0)) return false;
  }
  return true;
};

/**
 * Normalizes one code-length range list so overlapping entries follow
 * last-definition-wins semantics while preserving earlier CID offsets.
 *
 * Range lookup uses binary search and assumes non-overlapping ranges; when
 * custom CMaps define overlapping ranges, earlier ranges are truncated or
 * split around later definitions (the fast path returns immediately when the
 * ranges are already strictly disjoint).
 *
 * @param list - Raw range entries in original definition order.
 * @param incrementByOffset - True for `cidrange` (CID increments by code offset), false for fixed-CID `notdefrange`.
 * @returns Sorted non-overlapping range list.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * // Later <0010>..<0020> overrides earlier <0000>..<00ff> 1.
 * // Result keeps [0x00..0x0f] cidStart 1, [0x21..0xff] cidStart 34.
 * normalizeRangeList(ranges, true);
 * ```
 */
const normalizeRangeList = (
  list: readonly CmapCidRange[],
  incrementByOffset: boolean,
): CmapCidRange[] => {
  const sorted = [...list].sort((a, b) => a.low - b.low);
  let hasOverlap = false;
  for (let i = 1; i < sorted.length; i += 1) {
    const previous = sorted[i - 1];
    const current = sorted[i];
    if (previous !== undefined && current !== undefined && current.low <= previous.high) {
      hasOverlap = true;
      break;
    }
  }
  if (!hasOverlap) return sorted;
  let normalized: CmapCidRange[] = [];
  for (const entry of list) {
    const next: CmapCidRange[] = [];
    for (const kept of normalized) {
      if (entry.high < kept.low || entry.low > kept.high) {
        next.push(kept);
        continue;
      }
      if (kept.low < entry.low) {
        next.push({ ...kept, high: entry.low - 1 });
      }
      if (kept.high > entry.high) {
        const rightLow = entry.high + 1;
        next.push({
          ...kept,
          low: rightLow,
          cidStart: incrementByOffset ? kept.cidStart + (rightLow - kept.low) : kept.cidStart,
        });
      }
    }
    next.push(entry);
    normalized = next;
  }
  normalized.sort((a, b) => a.low - b.low);
  return normalized;
};

/**
 * Validates and sorts CID ranges grouped by code length.
 *
 * @param entries - Raw range entries.
 * @param incrementByOffset - True for `cidrange` (CID increments by code offset), false for fixed-CID `notdefrange`.
 * @returns Map from byte length to sorted range list.
 * @throws This function does not throw.
 */
const groupRangesByLength = (
  entries: readonly CmapCidRange[],
  incrementByOffset: boolean,
): Map<number, CmapCidRange[]> => {
  const grouped = new Map<number, CmapCidRange[]>();
  for (const entry of entries) {
    const list = grouped.get(entry.length) ?? [];
    list.push(entry);
    grouped.set(entry.length, list);
  }
  for (const list of grouped.values()) {
    const normalized = normalizeRangeList(list, incrementByOffset);
    list.length = 0;
    list.push(...normalized);
  }
  return grouped;
};

type CmapCollection = {
  codespaces: CmapCodespace[];
  cidChars: Map<number, Map<number, number>>;
  cidRanges: CmapCidRange[];
  notdefChars: Map<number, Map<number, number>>;
  notdefRanges: CmapCidRange[];
  baseName?: string;
};

/**
 * Parses a `begin...` table of hex/number pairs (cidchar or notdefchar).
 *
 * @param tokens - CMap token stream.
 * @param startIndex - Index immediately after the `begin...` keyword.
 * @param endWord - Matching `end...` keyword.
 * @param target - Map receiving code → CID entries by byte length.
 * @returns Next token index, or an error message.
 * @throws This function does not throw.
 */
const parseCmapCharTable = (
  tokens: readonly CmapToken[],
  startIndex: number,
  endWord: string,
  target: Map<number, Map<number, number>>,
): { ok: true; nextIndex: number } | { ok: false; error: string } => {
  let i = startIndex;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) return { ok: false, error: `missing ${endWord}` };
    if (token.kind === 'word' && token.value === endWord) return { ok: true, nextIndex: i + 1 };
    const codeToken = token;
    const cidToken = tokens[i + 1];
    if (codeToken.kind !== 'hex' || cidToken?.kind !== 'number') {
      return { ok: false, error: `malformed mapping entry inside ${endWord}` };
    }
    const length = codeToken.bytes.length;
    if (length < 1 || length > MAX_CMAP_CODE_BYTES) {
      return { ok: false, error: `invalid CMap code length ${length}` };
    }
    if (!Number.isInteger(cidToken.value) || cidToken.value < 0) {
      return { ok: false, error: `invalid CID value ${cidToken.value}` };
    }
    const code = readCmapCodeValue(codeToken.bytes);
    const byLength = target.get(length) ?? new Map<number, number>();
    byLength.set(code, cidToken.value);
    target.set(length, byLength);
    i += 2;
  }
  return { ok: false, error: `missing ${endWord}` };
};

/**
 * Parses a `begin...` table of low/high/cid triples (cidrange or notdefrange).
 *
 * @param tokens - CMap token stream.
 * @param startIndex - Index immediately after the `begin...` keyword.
 * @param endWord - Matching `end...` keyword.
 * @param target - Array receiving range entries.
 * @param requireSamePrefix - True for `cidrange` (bounds must share leading bytes per ISO 32000-1 §9.7.5.4).
 * @returns Next token index, or an error message.
 * @throws This function does not throw.
 */
const parseCmapRangeTable = (
  tokens: readonly CmapToken[],
  startIndex: number,
  endWord: string,
  target: CmapCidRange[],
  requireSamePrefix: boolean,
): { ok: true; nextIndex: number } | { ok: false; error: string } => {
  let i = startIndex;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) return { ok: false, error: `missing ${endWord}` };
    if (token.kind === 'word' && token.value === endWord) return { ok: true, nextIndex: i + 1 };
    const lowToken = token;
    const highToken = tokens[i + 1];
    const cidToken = tokens[i + 2];
    if (lowToken.kind !== 'hex' || highToken?.kind !== 'hex' || cidToken?.kind !== 'number') {
      return { ok: false, error: `malformed range entry inside ${endWord}` };
    }
    if (lowToken.bytes.length < 1 || lowToken.bytes.length > MAX_CMAP_CODE_BYTES) {
      return { ok: false, error: `invalid CMap range code length ${lowToken.bytes.length}` };
    }
    if (highToken.bytes.length !== lowToken.bytes.length) {
      return { ok: false, error: 'CMap range bounds have different byte lengths' };
    }
    const length = lowToken.bytes.length;
    const low = readCmapCodeValue(lowToken.bytes);
    const high = readCmapCodeValue(highToken.bytes);
    if (low > high) return { ok: false, error: 'CMap range low bound exceeds high bound' };
    if (requireSamePrefix && length > 1 && ((low >>> 8) !== (high >>> 8))) {
      return { ok: false, error: 'cidrange bounds must share identical leading bytes' };
    }
    if (!Number.isInteger(cidToken.value) || cidToken.value < 0) {
      return { ok: false, error: `invalid CID value ${cidToken.value}` };
    }
    target.push({ length, low, high, cidStart: cidToken.value });
    i += 3;
  }
  return { ok: false, error: `missing ${endWord}` };
};

/**
 * Parses a `begincodespacerange` table with equal-length low/high byte ranges.
 *
 * @param tokens - CMap token stream.
 * @param startIndex - Index immediately after `begincodespacerange`.
 * @param target - Array receiving codespace entries.
 * @returns Next token index, or an error message.
 * @throws This function does not throw.
 */
const parseCmapCodespaceTable = (
  tokens: readonly CmapToken[],
  startIndex: number,
  target: CmapCodespace[],
): { ok: true; nextIndex: number } | { ok: false; error: string } => {
  const endWord = 'endcodespacerange';
  let i = startIndex;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) return { ok: false, error: `missing ${endWord}` };
    if (token.kind === 'word' && token.value === endWord) return { ok: true, nextIndex: i + 1 };
    const highToken = tokens[i + 1];
    if (token.kind !== 'hex' || highToken?.kind !== 'hex') {
      return { ok: false, error: 'malformed codespacerange entry' };
    }
    const length = token.bytes.length;
    if (length < 1 || length > MAX_CMAP_CODE_BYTES) {
      return { ok: false, error: `invalid codespace length ${length}` };
    }
    if (highToken.bytes.length !== length) {
      return { ok: false, error: 'codespace bounds have different byte lengths' };
    }
    for (let k = 0; k < length; k += 1) {
      if ((token.bytes[k] ?? 0) > (highToken.bytes[k] ?? 0)) {
        return { ok: false, error: 'codespace low bound exceeds high bound' };
      }
    }
    target.push({ length, low: Uint8Array.from(token.bytes), high: Uint8Array.from(highToken.bytes) });
    i += 2;
  }
  return { ok: false, error: `missing ${endWord}` };
};

/**
 * Parses CMap source bytes into lookup tables.
 *
 * @param bytes - CMap source bytes.
 * @param options - Optional base-CMap resolver for `usecmap`.
 * @returns Parsed CMap or an error message.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const result = parseCmapBytes(Buffer.from(cmapSource, 'latin1'));
 * if (result.ok) decodeCmapBytes(result.cmap, Buffer.from([0x81, 0x41]));
 * ```
 */
export const parseCmapBytes = (
  bytes: Uint8Array,
  options: ParseCmapOptions = {},
): CmapParseResult => {
  const tokenized = tokenizeCmap(bytes);
  if (!tokenized.ok) return tokenized;
  const { tokens } = tokenized;
  const collection: CmapCollection = {
    codespaces: [],
    cidChars: new Map(),
    cidRanges: [],
    notdefChars: new Map(),
    notdefRanges: [],
  };
  const cidSystemInfo: CmapCidSystemInfo = {};
  let name: string | undefined;
  let wMode: number | undefined;

  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) break;
    if (token.kind === 'word') {
      if (token.value === 'begincodespacerange') {
        const parsed = parseCmapCodespaceTable(tokens, i + 1, collection.codespaces);
        if (!parsed.ok) return parsed;
        i = parsed.nextIndex;
        continue;
      }
      if (token.value === 'begincidchar') {
        const parsed = parseCmapCharTable(tokens, i + 1, 'endcidchar', collection.cidChars);
        if (!parsed.ok) return parsed;
        i = parsed.nextIndex;
        continue;
      }
      if (token.value === 'begincidrange') {
        const parsed = parseCmapRangeTable(tokens, i + 1, 'endcidrange', collection.cidRanges, true);
        if (!parsed.ok) return parsed;
        i = parsed.nextIndex;
        continue;
      }
      if (token.value === 'beginnotdefchar') {
        const parsed = parseCmapCharTable(tokens, i + 1, 'endnotdefchar', collection.notdefChars);
        if (!parsed.ok) return parsed;
        i = parsed.nextIndex;
        continue;
      }
      if (token.value === 'beginnotdefrange') {
        const parsed = parseCmapRangeTable(tokens, i + 1, 'endnotdefrange', collection.notdefRanges, false);
        if (!parsed.ok) return parsed;
        i = parsed.nextIndex;
        continue;
      }
      if (token.value === 'usecmap') {
        if (collection.baseName !== undefined) {
          return { ok: false, error: 'Duplicate usecmap directive' };
        }
        const previous = tokens[i - 1];
        if (previous?.kind !== 'name' || previous.value.length === 0) {
          return { ok: false, error: 'usecmap requires a preceding CMap name' };
        }
        collection.baseName = previous.value;
        i += 1;
        continue;
      }
      if (token.value === 'def') {
        const valueToken = tokens[i - 1];
        const keyToken = tokens[i - 2];
        if (keyToken?.kind === 'name') {
          if (keyToken.value === 'CMapName' && valueToken?.kind === 'name') {
            name = valueToken.value;
          } else if (keyToken.value === 'WMode' && valueToken?.kind === 'number') {
            wMode = valueToken.value;
          } else if (keyToken.value === 'Registry' && valueToken?.kind === 'string') {
            cidSystemInfo.registry = valueToken.value;
          } else if (keyToken.value === 'Ordering' && valueToken?.kind === 'string') {
            cidSystemInfo.ordering = valueToken.value;
          } else if (keyToken.value === 'Supplement' && valueToken?.kind === 'number') {
            cidSystemInfo.supplement = valueToken.value;
          }
        }
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (token.kind === 'name' && token.value === 'CMapName') {
      const next = tokens[i + 1];
      if (next?.kind === 'name') {
        const after = tokens[i + 2];
        if (after?.kind === 'word' && after.value === 'def') name = next.value;
      }
    }
    i += 1;
  }

  let base: ParsedCmap | undefined;
  if (collection.baseName !== undefined) {
    const active = new Set(options.activeBaseNames);
    if (name !== undefined) active.add(name);
    for (const activeName of activeCmapParseNames) active.add(activeName);
    if (active.has(collection.baseName) || active.size >= MAX_CMAP_CHAIN_DEPTH) {
      return { ok: false, error: `Cyclic usecmap reference to /${collection.baseName}` };
    }
    if (options.resolveBaseCmap === undefined) {
      return { ok: false, error: `usecmap base CMap /${collection.baseName} cannot be resolved` };
    }
    const registeredName = name !== undefined && !activeCmapParseNames.has(name) ? name : undefined;
    if (registeredName !== undefined) activeCmapParseNames.add(registeredName);
    try {
      base = options.resolveBaseCmap(collection.baseName, active);
    } finally {
      if (registeredName !== undefined) activeCmapParseNames.delete(registeredName);
    }
    if (base === undefined) {
      return { ok: false, error: `usecmap base CMap /${collection.baseName} is unavailable` };
    }
  }

  const cidCharsByLength = new Map<number, Map<number, number>>(collection.cidChars);
  const notdefCharsByLength = new Map<number, Map<number, number>>(collection.notdefChars);
  const parsed: ParsedCmap = {
    ...(name !== undefined && { name }),
    ...(wMode !== undefined && { wMode }),
    ...((cidSystemInfo.registry !== undefined
      || cidSystemInfo.ordering !== undefined
      || cidSystemInfo.supplement !== undefined) && { cidSystemInfo }),
    codespaces: collection.codespaces,
    cidCharsByLength,
    cidRangesByLength: groupRangesByLength(collection.cidRanges, true),
    notdefCharsByLength,
    notdefRangesByLength: groupRangesByLength(collection.notdefRanges, false),
    ...(base !== undefined && { base }),
  };
  if (collectCodespaces(parsed).length === 0) {
    return { ok: false, error: 'CMap has no codespacerange' };
  }
  return { ok: true, cmap: parsed };
};

/**
 * Parses a CMap text string (latin1 bytes) into lookup tables.
 *
 * @param text - CMap PostScript source text.
 * @param options - Optional base-CMap resolver for `usecmap`.
 * @returns Parsed CMap or an error message.
 * @throws This function does not throw.
 */
export const parseCmapText = (text: string, options: ParseCmapOptions = {}): CmapParseResult =>
  parseCmapBytes(Buffer.from(text, 'latin1'), options);

/**
 * Parses either CMap bytes or CMap source text into lookup tables.
 *
 * @param input - CMap source bytes or latin1/ASCII source text.
 * @param options - Optional base-CMap resolver for `usecmap`.
 * @returns Parsed CMap or an error message.
 * @throws This function does not throw.
 */
export const parseCmap = (
  input: Uint8Array | string,
  options: ParseCmapOptions = {},
): CmapParseResult =>
  typeof input === 'string' ? parseCmapText(input, options) : parseCmapBytes(input, options);

/**
 * Collects effective codespace ranges from a CMap and its `usecmap` base chain.
 *
 * @param cmap - Root parsed CMap.
 * @returns Combined codespace list.
 * @throws This function does not throw.
 */
const collectCodespaces = (cmap: ParsedCmap): CmapCodespace[] => {
  const out: CmapCodespace[] = [];
  const seen = new Set<ParsedCmap>();
  let current: ParsedCmap | undefined = cmap;
  let depth = 0;
  while (current !== undefined && !seen.has(current) && depth < MAX_CMAP_CHAIN_DEPTH) {
    seen.add(current);
    out.push(...current.codespaces);
    current = current.base;
    depth += 1;
  }
  return out;
};

/**
 * Finds the shortest matching codespace length at a byte offset.
 *
 * @param codespaces - Effective codespaces.
 * @param bytes - Input byte string.
 * @param offset - Current byte offset.
 * @returns Matched byte length, or `undefined` when no codespace matches.
 * @throws This function does not throw.
 */
const matchCodespaceLength = (
  codespaces: readonly CmapCodespace[],
  bytes: Uint8Array,
  offset: number,
): number | undefined => {
  const remaining = bytes.length - offset;
  for (let length = 1; length <= MAX_CMAP_CODE_BYTES && length <= remaining; length += 1) {
    const candidate = bytes.subarray(offset, offset + length);
    for (const cs of codespaces) {
      if (cs.length === length && isWithinCodespace(cs.low, candidate, cs.high)) return length;
    }
  }
  return undefined;
};

/**
 * Chooses an invalid-sequence consume length aligned with the nearest
 * multi-byte codespace whose lead byte range covers the offending byte.
 *
 * @param codespaces - Effective codespaces.
 * @param bytes - Input byte string.
 * @param offset - Current byte offset.
 * @returns Number of bytes to consume (1..remaining).
 * @throws This function does not throw.
 */
const fallbackInvalidConsumeLength = (
  codespaces: readonly CmapCodespace[],
  bytes: Uint8Array,
  offset: number,
): number => {
  const remaining = bytes.length - offset;
  const lead = bytes[offset] ?? 0;
  const lengths = [...new Set(codespaces.map((cs) => cs.length))].sort((a, b) => a - b);
  for (const length of lengths) {
    for (const cs of codespaces) {
      if (cs.length !== length) continue;
      if (lead >= (cs.low[0] ?? 0) && lead <= (cs.high[0] ?? 0)) {
        return Math.max(1, Math.min(length, remaining));
      }
    }
  }
  return 1;
};

/**
 * Looks up a code in an exact CMap `cidchar` map.
 *
 * @param map - Exact mapping tables by code length.
 * @param length - Code byte length.
 * @param code - Numeric code value.
 * @returns Mapped CID, or `undefined` when absent.
 * @throws This function does not throw.
 */
const lookupExactCid = (
  map: ReadonlyMap<number, ReadonlyMap<number, number>>,
  length: number,
  code: number,
): number | undefined => map.get(length)?.get(code);

/**
 * Looks up a code in sorted CMap range tables by binary search.
 *
 * @param rangesByLength - Range lists by code length.
 * @param length - Code byte length.
 * @param code - Numeric code value.
 * @param incrementByOffset - True for `cidrange` (CID increments by offset), false for fixed-CID `notdefrange`.
 * @returns Mapped CID, or `undefined` when absent.
 * @throws This function does not throw.
 */
const lookupRangeCid = (
  rangesByLength: ReadonlyMap<number, readonly CmapCidRange[]>,
  length: number,
  code: number,
  incrementByOffset: boolean = true,
): number | undefined => {
  const ranges = rangesByLength.get(length);
  if (ranges === undefined || ranges.length === 0) return undefined;
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const entry = ranges[mid];
    if (entry === undefined) return undefined;
    if (code < entry.low) {
      high = mid - 1;
    } else if (code > entry.high) {
      low = mid + 1;
    } else {
      return incrementByOffset ? entry.cidStart + (code - entry.low) : entry.cidStart;
    }
  }
  return undefined;
};

/**
 * Resolves a code through a CMap and its `usecmap` base chain.
 *
 * @param cmap - Root CMap.
 * @param length - Code byte length.
 * @param code - Numeric code value.
 * @returns Mapped CID, or `undefined` when no mapping exists.
 * @throws This function does not throw.
 */
const lookupCidInChain = (cmap: ParsedCmap, length: number, code: number): number | undefined => {
  const seen = new Set<ParsedCmap>();
  let current: ParsedCmap | undefined = cmap;
  let depth = 0;
  while (current !== undefined && !seen.has(current) && depth < MAX_CMAP_CHAIN_DEPTH) {
    seen.add(current);
    const exact = lookupExactCid(current.cidCharsByLength, length, code);
    if (exact !== undefined) return exact;
    const range = lookupRangeCid(current.cidRangesByLength, length, code, true);
    if (range !== undefined) return range;
    current = current.base;
    depth += 1;
  }
  return undefined;
};

/**
 * Resolves a `notdefchar`/`notdefrange` mapping through a CMap chain.
 *
 * @param cmap - Root CMap.
 * @param length - Code byte length.
 * @param code - Numeric code value.
 * @returns Notdef mapping CID, or `undefined` when absent.
 * @throws This function does not throw.
 */
const lookupNotdefInChain = (cmap: ParsedCmap, length: number, code: number): number | undefined => {
  const seen = new Set<ParsedCmap>();
  let current: ParsedCmap | undefined = cmap;
  let depth = 0;
  while (current !== undefined && !seen.has(current) && depth < MAX_CMAP_CHAIN_DEPTH) {
    seen.add(current);
    const exact = lookupExactCid(current.notdefCharsByLength, length, code);
    if (exact !== undefined) return exact;
    const range = lookupRangeCid(current.notdefRangesByLength, length, code, false);
    if (range !== undefined) return range;
    current = current.base;
    depth += 1;
  }
  return undefined;
};

/**
 * Decodes a PDF text byte string into CIDs using a parsed CMap.
 *
 * @param cmap - Parsed CMap.
 * @param bytes - Raw string bytes.
 * @returns Decoded CIDs and any invalid byte sequences recorded.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const { cids, invalidCodes } = decodeCmapBytes(ksCmap, Buffer.from('A가', 'utf8'));
 * ```
 */
export const decodeCmapBytes = (cmap: ParsedCmap, bytes: Uint8Array): CmapDecodeResult => {
  const codespaces = collectCodespaces(cmap);
  const cids: number[] = [];
  const invalidCodes: CmapInvalidCode[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const length = matchCodespaceLength(codespaces, bytes, offset);
    if (length === undefined) {
      const consume = fallbackInvalidConsumeLength(codespaces, bytes, offset);
      invalidCodes.push({ offset, bytes: Buffer.from(bytes.subarray(offset, offset + consume)) });
      offset += consume;
      continue;
    }
    const codeBytes = bytes.subarray(offset, offset + length);
    const code = readCmapCodeValue(codeBytes);
    const mapped = lookupCidInChain(cmap, length, code);
    if (mapped !== undefined) {
      cids.push(mapped);
    } else {
      cids.push(lookupNotdefInChain(cmap, length, code) ?? 0);
    }
    offset += length;
  }
  return { cids, invalidCodes };
};
