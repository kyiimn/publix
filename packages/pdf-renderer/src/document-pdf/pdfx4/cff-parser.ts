/**
 * Lightweight Adobe CFF (Compact Font Format, Type 2) parser for PDF/X-4
 * `CIDFontType0` (`FontFile3 /CIDFontType0C` and OpenType `CFF ` table)
 * glyph/CID validation.
 *
 * Implements header, Name INDEX, Top DICT INDEX (`ROS`, `charset`,
 * `CharStrings`), CharStrings INDEX count, and Charset formats 0, 1, and 2
 * per Adobe Technical Note #5176.
 *
 * @module pdfx4/cff-parser
 */

import {
  CFF_EXPERT_CHARSET_SIDS,
  CFF_EXPERT_SUBSET_CHARSET_SIDS,
  CFF_STANDARD_STRINGS,
} from './font-data.js';

const CFF_ISOADOBE_CHARSET_LENGTH = 229;
const SFNT_OTTO = 0x4f54544f; // 'OTTO'
const SFNT_HEADER_SIZE = 12;
const SFNT_NUM_TABLES_OFFSET = 4;
const SFNT_TABLE_RECORD_SIZE = 16;
const SFNT_TAG_CFF = 0x43464620; // 'CFF '
const SFNT_TABLE_OFFSET_FIELD = 8;
const SFNT_TABLE_LENGTH_FIELD = 12;

const CFF_MAJOR_V1 = 1;
const CFF_HEADER_MIN_SIZE = 4;
const CFF_INDEX_COUNT_SIZE = 2;
const CFF_INDEX_HEADER_SIZE = 3;
const CFF_OFFSIZE_MIN = 1;
const CFF_OFFSIZE_MAX = 4;

/** Parsed summary of a CFF program. */
export type ParsedCffFont = {
  /** True when the Top DICT contains the `ROS` (12 30) operator (CID-keyed font). */
  isCidKeyed: boolean;
  /** Number of glyphs (`CharStrings` INDEX count, including GID 0 `.notdef`). */
  nGlyphs: number;
  /**
   * Defined non-zero CIDs extracted from the Charset table (for CID-keyed fonts)
   * or `undefined` when predefined charset 0/1/2 is used or font is not CID-keyed.
   */
  validCids?: Set<number>;
};

const readOffset = (buf: Uint8Array, pos: number, offSize: number): number => {
  let value = 0;
  for (let i = 0; i < offSize; i += 1) {
    value = value * 256 + (buf[pos + i] ?? 0);
  }
  return value;
};

/** Parsed CFF INDEX header and item accessor. */
export type CffIndexInfo = {
  count: number;
  nextOffset: number;
  getItem: (index: number) => Uint8Array | undefined;
};

/**
 * Parses a CFF INDEX structure at `startOffset`.
 *
 * @param buf - CFF font bytes.
 * @param startOffset - Byte offset of the INDEX count field.
 * @returns Parsed INDEX info, or `undefined` when the INDEX is malformed/truncated.
 * @throws This function does not throw.
 */
export const parseCffIndex = (buf: Uint8Array, startOffset: number): CffIndexInfo | undefined => {
  if (startOffset < 0 || startOffset + CFF_INDEX_COUNT_SIZE > buf.length) return undefined;
  const count = ((buf[startOffset] ?? 0) << 8) | (buf[startOffset + 1] ?? 0);
  if (count === 0) {
    return {
      count: 0,
      nextOffset: startOffset + CFF_INDEX_COUNT_SIZE,
      getItem: () => undefined,
    };
  }
  if (startOffset + CFF_INDEX_HEADER_SIZE > buf.length) return undefined;
  const offSize = buf[startOffset + 2] ?? 0;
  if (offSize < CFF_OFFSIZE_MIN || offSize > CFF_OFFSIZE_MAX) return undefined;
  const offsetTableStart = startOffset + CFF_INDEX_HEADER_SIZE;
  const offsetCount = count + 1;
  const dataBase = offsetTableStart + offsetCount * offSize - 1;
  if (offsetTableStart + offsetCount * offSize > buf.length) return undefined;

  const firstOff = readOffset(buf, offsetTableStart, offSize);
  const lastOff = readOffset(buf, offsetTableStart + count * offSize, offSize);
  if (firstOff !== 1 || lastOff < firstOff || dataBase + lastOff > buf.length) {
    return undefined;
  }

  return {
    count,
    nextOffset: dataBase + lastOff,
    getItem: (index: number): Uint8Array | undefined => {
      if (index < 0 || index >= count) return undefined;
      const itemStart = dataBase + readOffset(buf, offsetTableStart + index * offSize, offSize);
      const itemEnd = dataBase + readOffset(buf, offsetTableStart + (index + 1) * offSize, offSize);
      if (itemEnd < itemStart || itemEnd > buf.length) return undefined;
      return buf.subarray(itemStart, itemEnd);
    },
  };
};

/** A single CFF DICT operator with its preceding numeric operands. */
export type CffDictEntry = {
  operator: number;
  operands: number[];
};

/**
 * Parses a CFF DICT byte sequence into ordered operator/operand entries.
 *
 * @param dict - CFF DICT bytes (Top DICT or Private DICT).
 * @returns Parsed DICT entries in byte order.
 * @throws This function does not throw.
 */
export const parseCffDictEntries = (dict: Uint8Array): CffDictEntry[] => {
  const entries: CffDictEntry[] = [];
  let stack: number[] = [];
  let i = 0;

  while (i < dict.length) {
    const b0 = dict[i] ?? 0;
    if (b0 <= 21) {
      i += 1;
      let op = b0;
      if (b0 === 12) {
        if (i >= dict.length) break;
        op = 1200 + (dict[i] ?? 0);
        i += 1;
      }
      entries.push({ operator: op, operands: stack });
      stack = [];
    } else if (b0 === 28) {
      if (i + 3 > dict.length) break;
      const raw = ((dict[i + 1] ?? 0) << 8) | (dict[i + 2] ?? 0);
      stack.push(raw >= 0x8000 ? raw - 0x10000 : raw);
      i += 3;
    } else if (b0 === 29) {
      if (i + 5 > dict.length) break;
      const raw =
        (((dict[i + 1] ?? 0) << 24)
          | ((dict[i + 2] ?? 0) << 16)
          | ((dict[i + 3] ?? 0) << 8)
          | (dict[i + 4] ?? 0)) >> 0;
      stack.push(raw);
      i += 5;
    } else if (b0 === 30) {
      i += 1;
      let done = false;
      while (i < dict.length && !done) {
        const byte = dict[i] ?? 0;
        i += 1;
        if ((byte >> 4) === 0x0f || (byte & 0x0f) === 0x0f) {
          done = true;
        }
      }
      stack.push(NaN);
    } else if (b0 >= 32 && b0 <= 246) {
      stack.push(b0 - 139);
      i += 1;
    } else if (b0 >= 247 && b0 <= 250) {
      if (i + 2 > dict.length) break;
      const b1 = dict[i + 1] ?? 0;
      stack.push((b0 - 247) * 256 + b1 + 108);
      i += 2;
    } else if (b0 >= 251 && b0 <= 254) {
      if (i + 2 > dict.length) break;
      const b1 = dict[i + 1] ?? 0;
      stack.push(-(b0 - 251) * 256 - b1 - 108);
      i += 2;
    } else {
      i += 1;
    }
  }

  return entries;
};

/** Parsed Top DICT fields needed for CFF glyph/CID and width inspection. */
export type CffTopDictValues = {
  isCidKeyed: boolean;
  charsetOffset: number;
  charStringsOffset?: number;
  privateOffset?: number;
  privateSize?: number;
  fontMatrix?: [number, number, number, number, number, number];
};

/**
 * Parses a CFF Top DICT for ROS, charset, CharStrings, Private DICT, and FontMatrix.
 *
 * @param dict - Top DICT payload bytes.
 * @returns Parsed Top DICT values.
 * @throws This function does not throw.
 */
export const parseCffTopDict = (dict: Uint8Array): CffTopDictValues => {
  const result: CffTopDictValues = {
    isCidKeyed: false,
    charsetOffset: 0,
  };
  for (const { operator, operands } of parseCffDictEntries(dict)) {
    if (operator === 1230) {
      result.isCidKeyed = true;
    } else if (operator === 15 && operands.length > 0) {
      const val = operands[operands.length - 1];
      if (val !== undefined && Number.isInteger(val) && val >= 0) {
        result.charsetOffset = val;
      }
    } else if (operator === 17 && operands.length > 0) {
      const val = operands[operands.length - 1];
      if (val !== undefined && Number.isInteger(val) && val >= 0) {
        result.charStringsOffset = val;
      }
    } else if (operator === 18 && operands.length >= 2) {
      const size = operands[0];
      const offset = operands[1];
      if (
        size !== undefined && Number.isInteger(size) && size >= 0
        && offset !== undefined && Number.isInteger(offset) && offset >= 0
      ) {
        result.privateSize = size;
        result.privateOffset = offset;
      }
    } else if (operator === 1207 && operands.length >= 6) {
      const values = operands.slice(0, 6);
      if (values.every((v) => Number.isFinite(v))) {
        result.fontMatrix = [
          values[0] ?? 0,
          values[1] ?? 0,
          values[2] ?? 0,
          values[3] ?? 0,
          values[4] ?? 0,
          values[5] ?? 0,
        ];
      }
    }
  }
  return result;
};

/**
 * Parses a custom CFF Charset (format 0, 1, or 2) into raw SID/CID values for
 * glyphs `1..nGlyphs-1` (glyph 0 is always `.notdef`).
 *
 * @param buf - CFF font bytes.
 * @param charsetOffset - Byte offset of the Charset table.
 * @param nGlyphs - Total glyph count (including glyph 0).
 * @returns Raw values in glyph order, or `undefined` when malformed.
 * @throws This function does not throw.
 */
export const parseCffCustomCharsetValues = (
  buf: Uint8Array,
  charsetOffset: number,
  nGlyphs: number,
): number[] | undefined => {
  if (nGlyphs < 1) return undefined;
  if (charsetOffset >= buf.length) return undefined;
  const format = buf[charsetOffset];
  const glyphCountMinusOne = nGlyphs - 1;
  const values: number[] = [];
  let pos = charsetOffset + 1;

  if (format === 0) {
    if (pos + glyphCountMinusOne * 2 > buf.length) return undefined;
    for (let i = 0; i < glyphCountMinusOne; i += 1) {
      values.push(((buf[pos] ?? 0) << 8) | (buf[pos + 1] ?? 0));
      pos += 2;
    }
    return values;
  }

  if (format === 1) {
    while (values.length < glyphCountMinusOne) {
      if (pos + 3 > buf.length) return undefined;
      const first = ((buf[pos] ?? 0) << 8) | (buf[pos + 1] ?? 0);
      const nLeft = buf[pos + 2] ?? 0;
      pos += 3;
      const count = nLeft + 1;
      for (let j = 0; j < count && values.length < glyphCountMinusOne; j += 1) {
        values.push(first + j);
      }
    }
    return values;
  }

  if (format === 2) {
    while (values.length < glyphCountMinusOne) {
      if (pos + 4 > buf.length) return undefined;
      const first = ((buf[pos] ?? 0) << 8) | (buf[pos + 1] ?? 0);
      const nLeft = ((buf[pos + 2] ?? 0) << 8) | (buf[pos + 3] ?? 0);
      pos += 4;
      const count = nLeft + 1;
      for (let j = 0; j < count && values.length < glyphCountMinusOne; j += 1) {
        values.push(first + j);
      }
    }
    return values;
  }

  return undefined;
};

const parseCharsetCids = (
  buf: Uint8Array,
  charsetOffset: number,
  nGlyphs: number,
): Set<number> | undefined => {
  if (charsetOffset <= 2) {
    // Predefined charset (ISOAdobe=0, Expert=1, ExpertSubset=2) — not CID-range encoded.
    return undefined;
  }
  const values = parseCffCustomCharsetValues(buf, charsetOffset, nGlyphs);
  if (values === undefined) return undefined;
  const cids = new Set<number>();
  for (const cid of values) {
    if (cid !== 0) cids.add(cid);
  }
  return cids;
};

/**
 * Extracts the raw `CFF ` table slice from an OpenType (`OTTO`) SFNT buffer,
 * or returns the input buffer as-is if it is already a bare CFF stream.
 *
 * @param data - Bare CFF bytes or an OpenType (`OTTO`) font buffer.
 * @returns CFF table bytes, or `undefined` when the OpenType container lacks a valid `CFF ` table.
 * @throws This function does not throw.
 */
export const extractCffBytes = (data: Uint8Array): Uint8Array | undefined => {
  if (data.length < CFF_HEADER_MIN_SIZE) return undefined;
  if (data.length >= SFNT_HEADER_SIZE) {
    const version =
      (((data[0] ?? 0) << 24)
        | ((data[1] ?? 0) << 16)
        | ((data[2] ?? 0) << 8)
        | (data[3] ?? 0)) >>> 0;
    if (version === SFNT_OTTO) {
      const numTables = ((data[SFNT_NUM_TABLES_OFFSET] ?? 0) << 8) | (data[SFNT_NUM_TABLES_OFFSET + 1] ?? 0);
      for (let i = 0; i < numTables; i += 1) {
        const rec = SFNT_HEADER_SIZE + i * SFNT_TABLE_RECORD_SIZE;
        if (rec + SFNT_TABLE_RECORD_SIZE > data.length) return undefined;
        const tag =
          (((data[rec] ?? 0) << 24)
            | ((data[rec + 1] ?? 0) << 16)
            | ((data[rec + 2] ?? 0) << 8)
            | (data[rec + 3] ?? 0)) >>> 0;
        if (tag === SFNT_TAG_CFF) {
          const offset =
            (((data[rec + SFNT_TABLE_OFFSET_FIELD] ?? 0) << 24)
              | ((data[rec + SFNT_TABLE_OFFSET_FIELD + 1] ?? 0) << 16)
              | ((data[rec + SFNT_TABLE_OFFSET_FIELD + 2] ?? 0) << 8)
              | (data[rec + SFNT_TABLE_OFFSET_FIELD + 3] ?? 0)) >>> 0;
          const length =
            (((data[rec + SFNT_TABLE_LENGTH_FIELD] ?? 0) << 24)
              | ((data[rec + SFNT_TABLE_LENGTH_FIELD + 1] ?? 0) << 16)
              | ((data[rec + SFNT_TABLE_LENGTH_FIELD + 2] ?? 0) << 8)
              | (data[rec + SFNT_TABLE_LENGTH_FIELD + 3] ?? 0)) >>> 0;
          if (offset + length > data.length) return undefined;
          return data.subarray(offset, offset + length);
        }
      }
      return undefined;
    }
  }
  return data;
};

/**
 * Parses a CFF (`CIDFontType0C`) or OpenType-CFF (`OTTO`) font program to
 * extract `isCidKeyed`, `nGlyphs`, and (for CID-keyed fonts with explicit
 * charset) the set of defined non-zero CIDs.
 *
 * @param data - Decoded `FontFile3` bytes.
 * @returns Parsed summary, or `undefined` when the stream is corrupt/invalid.
 * @throws This function does not throw.
 */
export const parseCffFont = (data: Uint8Array): ParsedCffFont | undefined => {
  const cff = extractCffBytes(data);
  if (cff === undefined || cff.length < CFF_HEADER_MIN_SIZE) return undefined;
  const major = cff[0] ?? 0;
  const hdrSize = cff[2] ?? 0;
  if (major !== CFF_MAJOR_V1 || hdrSize < CFF_HEADER_MIN_SIZE || hdrSize >= cff.length) {
    return undefined;
  }

  const nameIndex = parseCffIndex(cff, hdrSize);
  if (nameIndex === undefined) return undefined;

  const topDictIndex = parseCffIndex(cff, nameIndex.nextOffset);
  if (topDictIndex === undefined || topDictIndex.count < 1) return undefined;

  const topDictBytes = topDictIndex.getItem(0);
  if (topDictBytes === undefined) return undefined;

  const topDict = parseCffTopDict(topDictBytes);
  if (topDict.charStringsOffset === undefined) return undefined;

  const charStringsIndex = parseCffIndex(cff, topDict.charStringsOffset);
  if (charStringsIndex === undefined || charStringsIndex.count < 1) return undefined;

  const nGlyphs = charStringsIndex.count;
  const validCids = topDict.isCidKeyed && topDict.charsetOffset > 2
    ? parseCharsetCids(cff, topDict.charsetOffset, nGlyphs)
    : undefined;

  return {
    isCidKeyed: topDict.isCidKeyed,
    nGlyphs,
    ...(validCids !== undefined && { validCids }),
  };
};

/**
 * Extracts all embedded glyph names from a non-CID CFF/Type1C or OpenType-CFF
 * (`OTTO`) font program using CFF Standard Strings, String INDEX, predefined
 * charsets 0/1/2 (ISOAdobe/Expert/ExpertSubset), and custom Charset formats
 * 0/1/2.
 *
 * @param data - Decoded `FontFile3` (`Type1C`) or OpenType (`OTTO`) bytes.
 * @returns Readonly set of glyph names (including `.notdef`), or `undefined` when malformed/CID-keyed.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const names = parseCffSimpleGlyphNames(cffBytes);
 * names?.has('A'); // true when the CFF CharStrings contains glyph "A"
 * ```
 */
export const parseCffSimpleGlyphNames = (data: Uint8Array): ReadonlySet<string> | undefined => {
  const cff = extractCffBytes(data);
  if (cff === undefined || cff.length < CFF_HEADER_MIN_SIZE) return undefined;
  const major = cff[0] ?? 0;
  const hdrSize = cff[2] ?? 0;
  if (major !== CFF_MAJOR_V1 || hdrSize < CFF_HEADER_MIN_SIZE || hdrSize >= cff.length) {
    return undefined;
  }
  const nameIndex = parseCffIndex(cff, hdrSize);
  if (nameIndex === undefined) return undefined;
  const topDictIndex = parseCffIndex(cff, nameIndex.nextOffset);
  if (topDictIndex === undefined || topDictIndex.count < 1) return undefined;
  const stringIndex = parseCffIndex(cff, topDictIndex.nextOffset);
  if (stringIndex === undefined) return undefined;
  const topDictBytes = topDictIndex.getItem(0);
  if (topDictBytes === undefined) return undefined;
  const topDict = parseCffTopDict(topDictBytes);
  if (topDict.isCidKeyed || topDict.charStringsOffset === undefined) return undefined;
  const charStringsIndex = parseCffIndex(cff, topDict.charStringsOffset);
  if (charStringsIndex === undefined || charStringsIndex.count < 1) return undefined;
  const names = parseCffSimpleGlyphNameListFromParsed(cff, topDict, stringIndex, charStringsIndex.count);
  return names === undefined ? undefined : new Set(names);
};

/**
 * Extracts a non-CID CFF/Type1C or OpenType-CFF glyph-name list in GID order.
 *
 * @param data - Decoded `FontFile3` (`Type1C`) or OpenType (`OTTO`) bytes.
 * @returns Glyph names indexed by GID (including `.notdef` at GID 0), or `undefined` when malformed/CID-keyed.
 * @throws This function does not throw.
 */
export const parseCffSimpleGlyphNameList = (data: Uint8Array): ReadonlyArray<string> | undefined => {
  const cff = extractCffBytes(data);
  if (cff === undefined || cff.length < CFF_HEADER_MIN_SIZE) return undefined;
  const major = cff[0] ?? 0;
  const hdrSize = cff[2] ?? 0;
  if (major !== CFF_MAJOR_V1 || hdrSize < CFF_HEADER_MIN_SIZE || hdrSize >= cff.length) {
    return undefined;
  }
  const nameIndex = parseCffIndex(cff, hdrSize);
  if (nameIndex === undefined) return undefined;
  const topDictIndex = parseCffIndex(cff, nameIndex.nextOffset);
  if (topDictIndex === undefined || topDictIndex.count < 1) return undefined;
  const stringIndex = parseCffIndex(cff, topDictIndex.nextOffset);
  if (stringIndex === undefined) return undefined;
  const topDictBytes = topDictIndex.getItem(0);
  if (topDictBytes === undefined) return undefined;
  const topDict = parseCffTopDict(topDictBytes);
  if (topDict.isCidKeyed || topDict.charStringsOffset === undefined) return undefined;
  const charStringsIndex = parseCffIndex(cff, topDict.charStringsOffset);
  if (charStringsIndex === undefined || charStringsIndex.count < 1) return undefined;
  return parseCffSimpleGlyphNameListFromParsed(cff, topDict, stringIndex, charStringsIndex.count);
};

const parseCffSimpleGlyphNameListFromParsed = (
  cff: Uint8Array,
  topDict: CffTopDictValues,
  stringIndex: CffIndexInfo,
  nGlyphs: number,
): string[] | undefined => {
  let sids: number[];
  if (topDict.charsetOffset === 0) {
    if (nGlyphs > CFF_ISOADOBE_CHARSET_LENGTH) return undefined;
    sids = Array.from({ length: nGlyphs }, (_, index) => index);
  } else if (topDict.charsetOffset === 1) {
    if (nGlyphs > CFF_EXPERT_CHARSET_SIDS.length) return undefined;
    sids = CFF_EXPERT_CHARSET_SIDS.slice(0, nGlyphs);
  } else if (topDict.charsetOffset === 2) {
    if (nGlyphs > CFF_EXPERT_SUBSET_CHARSET_SIDS.length) return undefined;
    sids = CFF_EXPERT_SUBSET_CHARSET_SIDS.slice(0, nGlyphs);
  } else {
    const customValues = parseCffCustomCharsetValues(cff, topDict.charsetOffset, nGlyphs);
    if (customValues === undefined) return undefined;
    sids = [0, ...customValues];
  }

  const names: string[] = [];
  for (const sid of sids) {
    if (sid < CFF_STANDARD_STRINGS.length) {
      const standardName = CFF_STANDARD_STRINGS[sid];
      if (standardName === undefined) return undefined;
      names.push(standardName);
      continue;
    }
    const stringIndexValue = sid - CFF_STANDARD_STRINGS.length;
    const stringBytes = stringIndex.getItem(stringIndexValue);
    if (stringBytes === undefined || stringBytes.length === 0) return undefined;
    names.push(Buffer.from(stringBytes).toString('latin1'));
  }
  return names;
};

/**
 * Builds a CID → GID map from a CID-keyed CFF charset.
 *
 * @param data - Bare CFF or OpenType (`OTTO`) font bytes.
 * @returns CID → GID map, or `undefined` for malformed/non-CID fonts or predefined charsets.
 * @throws This function does not throw.
 */
export const parseCffCidToGid = (data: Uint8Array): ReadonlyMap<number, number> | undefined => {
  const cff = extractCffBytes(data);
  if (cff === undefined || cff.length < CFF_HEADER_MIN_SIZE) return undefined;
  const major = cff[0] ?? 0;
  const hdrSize = cff[2] ?? 0;
  if (major !== CFF_MAJOR_V1 || hdrSize < CFF_HEADER_MIN_SIZE || hdrSize >= cff.length) {
    return undefined;
  }
  const nameIndex = parseCffIndex(cff, hdrSize);
  if (nameIndex === undefined) return undefined;
  const topDictIndex = parseCffIndex(cff, nameIndex.nextOffset);
  if (topDictIndex === undefined || topDictIndex.count < 1) return undefined;
  const topDictBytes = topDictIndex.getItem(0);
  if (topDictBytes === undefined) return undefined;
  const topDict = parseCffTopDict(topDictBytes);
  if (topDict.charStringsOffset === undefined || topDict.charsetOffset <= 2) return undefined;
  const charStringsIndex = parseCffIndex(cff, topDict.charStringsOffset);
  if (charStringsIndex === undefined || charStringsIndex.count < 1) return undefined;
  const cids = parseCffCustomCharsetValues(cff, topDict.charsetOffset, charStringsIndex.count);
  if (cids === undefined) return undefined;
  const cidToGid = new Map<number, number>();
  for (let i = 0; i < cids.length; i += 1) {
    const cid = cids[i];
    if (cid !== undefined) cidToGid.set(cid, i + 1);
  }
  return cidToGid;
};
