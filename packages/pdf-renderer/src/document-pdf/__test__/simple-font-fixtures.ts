/**
 * Shared font/CIDSet/TrueType fixtures for PDF/X-4 regression tests.
 *
 * @module document-pdf/__test__/simple-font-fixtures
 */

import { CFF_STANDARD_STRINGS, TRUETYPE_STANDARD_GLYPH_NAMES } from '../pdfx4/font-data.js';

const EEXEC_SEED = 55665;
const EEXEC_MULTIPLIER = 52845;
const EEXEC_ADDEND = 22719;
const EEXEC_KEY_SHIFT = 8;
const EEXEC_SEED_BYTES = Buffer.from([0x11, 0x22, 0x33, 0x44]);
const PFB_MARKER = 0x80;
const PFB_ASCII = 0x01;
const PFB_BINARY = 0x02;
const PFB_EOF = 0x03;
const SFNT_NUM_TABLES_OFFSET = 4;
const SFNT_HEADER_SIZE = 12;
const SFNT_TABLE_RECORD_SIZE = 16;
const SFNT_TABLE_RECORD_OFFSET_FIELD = 8;
const SFNT_TABLE_LENGTH_FIELD = 12;
const POST_HEADER_SIZE = 32;
const POST_FORMAT2 = 0x00020000;
const POST_FORMAT3 = 0x00030000;
const TRUE_TYPE_STANDARD_NAME_COUNT = 258;
const MAXP_VERSION_10 = 0x00010000;
const HEAD_LENGTH = 54;
const HEAD_INDEX_TO_LOC_FORMAT_OFFSET = 50;
const HEAD_MAGIC_OFFSET = 12;
const HEAD_MAGIC = 0x5f0f3cf5;
const CMAP_FORMAT4_HEADER_SIZE = 14;
const CMAP_FORMAT12_HEADER_SIZE = 16;
const CMAP_FORMAT0_LENGTH = 262;
const CMAP_RECORD_SIZE = 8;
const CFF_STANDARD_STRING_COUNT = CFF_STANDARD_STRINGS.length;

/** Type 1 encryption helper: encrypts plaintext with the standard eexec seed prefix. */
export const encryptType1Eexec = (plain: Buffer): Buffer => {
  const data = Buffer.concat([EEXEC_SEED_BYTES, plain]);
  const out = Buffer.alloc(data.length);
  let r = EEXEC_SEED;
  for (let i = 0; i < data.length; i += 1) {
    const p = data[i] ?? 0;
    const c = p ^ (r >>> EEXEC_KEY_SHIFT);
    out[i] = c;
    r = ((c + r) * EEXEC_MULTIPLIER + EEXEC_ADDEND) & 0xffff;
  }
  return out;
};

/** Options for Type 1 fixture builders. */
export type Type1FixtureOptions = {
  encoding?: ReadonlyMap<number, string> | 'StandardEncoding';
  charStringEndToken?: 'ND' | '|-';
};

/**
 * Builds a Type 1 decrypted private block with a `/CharStrings` dictionary.
 *
 * @param glyphNames - Glyph names to include.
 * @param charStringEndToken - Entry terminator token (`ND` or `|-`).
 * @returns Plaintext CharStrings block.
 * @throws This function does not throw.
 */
export const buildType1PrivatePlaintext = (
  glyphNames: readonly string[],
  charStringEndToken: 'ND' | '|-' = 'ND',
): Buffer => {
  let body = '';
  for (const glyphName of glyphNames) {
    body += `/${glyphName} 2 RD \x8b\x0e ${charStringEndToken}\n`;
  }
  return Buffer.from(
    `dup /Private 8 dict dup begin\n/RD {string currentfile exch readstring pop} executeonly def\n/ND {noaccess def} executeonly def\n/CharStrings ${glyphNames.length} dict dup begin \n${body}end\nend\n`,
    'latin1',
  );
};

/**
 * Renders an optional clear-text Type 1 `/Encoding` declaration.
 *
 * @param encoding - Custom code→name map or `'StandardEncoding'`.
 * @returns PostScript encoding declaration text, or empty string.
 * @throws This function does not throw.
 */
const renderType1EncodingHeader = (
  encoding: Type1FixtureOptions['encoding'],
): string => {
  if (encoding === undefined) return '';
  if (encoding === 'StandardEncoding') return '/Encoding StandardEncoding def\n';
  const entries = [...encoding.entries()].sort((a, b) => a[0] - b[0]);
  let body = '/Encoding 256 array\n0 1 255 {1 index exch /.notdef put} for\n';
  for (const [code, glyphName] of entries) {
    body += `dup ${code} /${glyphName} put\n`;
  }
  return `${body}readonly def\n`;
};

/**
 * Builds a Type 1 PFB with an ASCII header, binary `eexec` segment, and EOF.
 *
 * @param glyphNames - Glyph names to include in CharStrings.
 * @param options - Optional built-in Encoding and CharStrings terminator settings.
 * @returns PFB bytes.
 * @throws This function does not throw.
 */
export const buildType1Pfb = (
  glyphNames: readonly string[],
  options: Type1FixtureOptions = {},
): Buffer => {
  const header = Buffer.from(
    `%!PS-AdobeFont-1.0: TestFixture 001.000\n/FontType 1 def\n${renderType1EncodingHeader(options.encoding)}currentfile eexec\n`,
    'latin1',
  );
  const cipher = encryptType1Eexec(
    buildType1PrivatePlaintext(glyphNames, options.charStringEndToken),
  );
  const trailer = Buffer.from('00000000\ncleartomark\n', 'latin1');
  const segment = (type: number, payload: Buffer): Buffer => {
    const segHeader = Buffer.alloc(6);
    segHeader[0] = PFB_MARKER;
    segHeader[1] = type;
    segHeader.writeUInt32LE(payload.byteLength, 2);
    return Buffer.concat([segHeader, payload]);
  };
  return Buffer.concat([
    segment(PFB_ASCII, header),
    segment(PFB_BINARY, cipher),
    segment(PFB_ASCII, trailer),
    Buffer.from([PFB_MARKER, PFB_EOF]),
  ]);
};

/**
 * Builds a Type 1 PFA (ASCII hex `eexec` block).
 *
 * @param glyphNames - Glyph names to include in CharStrings.
 * @param options - Optional built-in Encoding and CharStrings terminator settings.
 * @returns PFA bytes.
 * @throws This function does not throw.
 */
export const buildType1Pfa = (
  glyphNames: readonly string[],
  options: Type1FixtureOptions = {},
): Buffer => {
  const cipher = encryptType1Eexec(
    buildType1PrivatePlaintext(glyphNames, options.charStringEndToken),
  );
  return Buffer.from(
    `%!PS-AdobeFont-1.0: TestFixture 001.000\n${renderType1EncodingHeader(options.encoding)}currentfile eexec\n${cipher.toString('hex')}\n00000000\ncleartomark\n`,
    'latin1',
  );
};

/**
 * Builds a headerless-binary Type 1 font stream (`eexec` followed directly by
 * raw binary ciphertext without PFB segment headers).
 *
 * @param glyphNames - Glyph names to include in CharStrings.
 * @returns Headerless binary Type 1 bytes.
 * @throws This function does not throw.
 */
export const buildType1HeaderlessBinary = (glyphNames: readonly string[]): Buffer => {
  const cipher = encryptType1Eexec(buildType1PrivatePlaintext(glyphNames));
  return Buffer.concat([
    Buffer.from(
      '%!PS-AdobeFont-1.0: TestFixture 001.000\n/FontType 1 def\ncurrentfile eexec\n',
      'latin1',
    ),
    cipher,
    Buffer.from('00000000\ncleartomark\n', 'latin1'),
  ]);
};

/**
 * Builds a CFF 1.0 INDEX structure with 4-byte offsets for simplicity.
 *
 * @param items - INDEX payload entries.
 * @returns CFF INDEX bytes.
 * @throws This function does not throw.
 */
const buildCffIndex = (items: readonly Uint8Array[]): Buffer => {
  if (items.length === 0) return Buffer.from([0, 0]);
  const count = items.length;
  const offsetArrayLength = (count + 1) * 4;
  const dataLength = items.reduce((sum, item) => sum + item.byteLength, 0);
  const out = Buffer.alloc(2 + 1 + offsetArrayLength + dataLength);
  out.writeUInt16BE(count, 0);
  out[2] = 4;
  let offset = 1;
  let pos = 3;
  for (let i = 0; i <= count; i += 1) {
    out.writeUInt32BE(offset, pos);
    pos += 4;
    const item = items[i];
    if (item !== undefined) offset += item.byteLength;
  }
  let dataPos = 3 + offsetArrayLength;
  for (const item of items) {
    out.set(item, dataPos);
    dataPos += item.byteLength;
  }
  return out;
};

/**
 * Encodes one CFF integer using 5-byte fixed form.
 *
 * @param value - Non-negative integer.
 * @returns Encoded 5-byte integer.
 * @throws This function does not throw.
 */
const encodeCffInt5 = (value: number): Buffer => {
  const out = Buffer.alloc(5);
  out[0] = 29;
  out.writeUInt32BE(value, 1);
  return out;
};

/** Options for {@link buildCffSimpleFont}. */
export type CffSimpleFontFixtureOptions = {
  glyphNames: readonly string[];
  charset?: 'predefined0' | 'predefined1' | 'predefined2' | 'format0' | 'format1' | 'format2';
};

/**
 * Builds a structurally valid simple (non-CID) CFF/Type1C font program.
 *
 * @param options - Glyph names and Charset format/predefined selection.
 * @returns CFF bytes.
 * @throws This function does not throw.
 */
export const buildCffSimpleFont = (options: CffSimpleFontFixtureOptions): Buffer => {
  const glyphNames = options.glyphNames;
  const customStrings: string[] = [];
  const sidByName = new Map<string, number>();
  CFF_STANDARD_STRINGS.forEach((name, index) => {
    if (!sidByName.has(name)) sidByName.set(name, index);
  });
  const sids: number[] = [];
  for (const glyphName of glyphNames) {
    const standardSid = sidByName.get(glyphName);
    if (standardSid !== undefined) {
      sids.push(standardSid);
      continue;
    }
    let customIndex = customStrings.indexOf(glyphName);
    if (customIndex < 0) {
      customIndex = customStrings.length;
      customStrings.push(glyphName);
    }
    sids.push(CFF_STANDARD_STRING_COUNT + customIndex);
  }
  const charStringsIndex = buildCffIndex(
    glyphNames.map(() => Buffer.from([0x0e])),
  );
  const nameIndex = buildCffIndex([Buffer.from('T', 'latin1')]);
  const stringIndex = buildCffIndex(customStrings.map((name) => Buffer.from(name, 'latin1')));
  const globalSubrIndex = Buffer.from([0, 0]);
  const emptyTopDictDataLength = 12;
  const topDictIndexLength = 2 + 1 + 2 * 4 + emptyTopDictDataLength;
  const charStringsOffset = 4 + nameIndex.length + topDictIndexLength + stringIndex.length + globalSubrIndex.length;
  const charsetOffset = charStringsOffset + charStringsIndex.length;
  const topDictData = Buffer.concat([
    encodeCffInt5(charsetOffset),
    Buffer.from([15]),
    encodeCffInt5(charStringsOffset),
    Buffer.from([17]),
  ]);
  const topDictIndex = buildCffIndex([topDictData]);
  const charsetSelection = options.charset ?? 'format0';
  if (charsetSelection === 'predefined0' || charsetSelection === 'predefined1' || charsetSelection === 'predefined2') {
    const predefined = charsetSelection === 'predefined0' ? 0 : charsetSelection === 'predefined1' ? 1 : 2;
    const topDictPredef = Buffer.concat([
      encodeCffInt5(predefined),
      Buffer.from([15]),
      encodeCffInt5(charStringsOffset),
      Buffer.from([17]),
    ]);
    const topDictIndexPredef = buildCffIndex([topDictPredef]);
    return Buffer.concat([Buffer.from([1, 0, 4, 4]), nameIndex, topDictIndexPredef, stringIndex, globalSubrIndex, charStringsIndex]);
  }
  const nonZeroSids = sids.slice(1);
  let charsetBytes: Buffer;
  if (charsetSelection === 'format0') {
    charsetBytes = Buffer.alloc(1 + nonZeroSids.length * 2);
    charsetBytes[0] = 0;
    nonZeroSids.forEach((sid, index) => charsetBytes.writeUInt16BE(sid, 1 + index * 2));
  } else if (charsetSelection === 'format1') {
    charsetBytes = Buffer.alloc(1 + nonZeroSids.length * 3);
    charsetBytes[0] = 1;
    nonZeroSids.forEach((sid, index) => {
      const pos = 1 + index * 3;
      charsetBytes.writeUInt16BE(sid, pos);
      charsetBytes[pos + 2] = 0;
    });
  } else {
    charsetBytes = Buffer.alloc(1 + nonZeroSids.length * 4);
    charsetBytes[0] = 2;
    nonZeroSids.forEach((sid, index) => {
      const pos = 1 + index * 4;
      charsetBytes.writeUInt16BE(sid, pos);
      charsetBytes.writeUInt16BE(0, pos + 2);
    });
  }
  return Buffer.concat([
    Buffer.from([1, 0, 4, 4]),
    nameIndex,
    topDictIndex,
    stringIndex,
    globalSubrIndex,
    charStringsIndex,
    charsetBytes,
  ]);
};

/** SFNT table fixture entry. */
export type SfntTableFixture = {
  tag: string;
  data: Uint8Array;
};

/**
 * Builds an SFNT binary from table entries (SFNT version 0x00010000).
 *
 * @param tables - Table tag/data pairs.
 * @returns SFNT font bytes.
 * @throws This function does not throw.
 */
export const buildSfnt = (tables: readonly SfntTableFixture[]): Buffer => {
  const headerSize = SFNT_HEADER_SIZE + tables.length * SFNT_TABLE_RECORD_SIZE;
  const totalSize = headerSize + tables.reduce((sum, table) => sum + table.data.byteLength, 0);
  const out = Buffer.alloc(totalSize);
  out.writeUInt32BE(0x00010000, 0);
  out.writeUInt16BE(tables.length, SFNT_NUM_TABLES_OFFSET);
  let dataOffset = headerSize;
  tables.forEach((table, index) => {
    const rec = SFNT_HEADER_SIZE + index * SFNT_TABLE_RECORD_SIZE;
    for (let i = 0; i < 4; i += 1) out[rec + i] = table.tag.charCodeAt(i);
    out.writeUInt32BE(dataOffset, rec + SFNT_TABLE_RECORD_OFFSET_FIELD);
    out.writeUInt32BE(table.data.byteLength, rec + SFNT_TABLE_LENGTH_FIELD);
    out.set(table.data, dataOffset);
    dataOffset += table.data.byteLength;
  });
  return out;
};

/**
 * Builds a `maxp` table with version 1.0 and `numGlyphs`.
 *
 * @param numGlyphs - Glyph count.
 * @returns maxp table bytes.
 * @throws This function does not throw.
 */
export const buildMaxpTable = (numGlyphs: number): Buffer => {
  const out = Buffer.alloc(6);
  out.writeUInt32BE(MAXP_VERSION_10, 0);
  out.writeUInt16BE(numGlyphs, 4);
  return out;
};

/**
 * Builds a `post` table format 2.0 mapping glyph IDs to given names.
 *
 * @param glyphNames - Glyph names in GID order.
 * @returns post format 2.0 table bytes.
 * @throws This function does not throw.
 */
export const buildPostFormat2 = (glyphNames: readonly string[]): Buffer => {
  const customStrings: string[] = [];
  const indices: number[] = [];
  for (const glyphName of glyphNames) {
    const standardIndex = TRUETYPE_STANDARD_GLYPH_NAMES.indexOf(glyphName);
    if (standardIndex >= 0) {
      indices.push(standardIndex);
    } else {
      let customIndex = customStrings.indexOf(glyphName);
      if (customIndex < 0) {
        customIndex = customStrings.length;
        customStrings.push(glyphName);
      }
      indices.push(TRUE_TYPE_STANDARD_NAME_COUNT + customIndex);
    }
  }
  const header = Buffer.alloc(POST_HEADER_SIZE);
  header.writeUInt32BE(POST_FORMAT2, 0);
  const numGlyphs = Buffer.alloc(2);
  numGlyphs.writeUInt16BE(glyphNames.length, 0);
  const indexBytes = Buffer.alloc(indices.length * 2);
  indices.forEach((value, index) => indexBytes.writeUInt16BE(value, index * 2));
  const namesBytes: number[] = [];
  for (const custom of customStrings) {
    const bytes = Buffer.from(custom, 'latin1');
    namesBytes.push(bytes.length, ...bytes);
  }
  return Buffer.concat([header, numGlyphs, indexBytes, Buffer.from(namesBytes)]);
};

/**
 * Builds a `post` table format 3.0 (no glyph names).
 *
 * @returns post format 3.0 table bytes.
 * @throws This function does not throw.
 */
export const buildPostFormat3 = (): Buffer => {
  const header = Buffer.alloc(POST_HEADER_SIZE);
  header.writeUInt32BE(POST_FORMAT3, 0);
  return header;
};

/**
 * Builds a cmap format 4 subtable from BMP code point → GID pairs.
 *
 * @param entries - Code point/GID pairs.
 * @returns cmap format 4 subtable bytes.
 * @throws This function does not throw.
 */
export const buildCmapFormat4 = (entries: ReadonlyArray<{ cp: number; gid: number }>): Buffer => {
  const sorted = [...entries].sort((a, b) => a.cp - b.cp);
  const segCount = sorted.length + 1;
  const length = CMAP_FORMAT4_HEADER_SIZE + 2 + segCount * 8;
  const out = Buffer.alloc(length);
  out.writeUInt16BE(4, 0);
  out.writeUInt16BE(length, 2);
  out.writeUInt16BE(0, 4);
  out.writeUInt16BE(segCount * 2, 6);
  const endCodeStart = CMAP_FORMAT4_HEADER_SIZE;
  const startCodeStart = endCodeStart + segCount * 2 + 2;
  const deltaStart = startCodeStart + segCount * 2;
  const rangeOffsetStart = deltaStart + segCount * 2;
  sorted.forEach((entry, index) => {
    out.writeUInt16BE(entry.cp, endCodeStart + index * 2);
    out.writeUInt16BE(entry.cp, startCodeStart + index * 2);
    out.writeUInt16BE((entry.gid - entry.cp) & 0xffff, deltaStart + index * 2);
    out.writeUInt16BE(0, rangeOffsetStart + index * 2);
  });
  const finalIndex = sorted.length;
  out.writeUInt16BE(0xffff, endCodeStart + finalIndex * 2);
  out.writeUInt16BE(0xffff, startCodeStart + finalIndex * 2);
  out.writeUInt16BE(1, deltaStart + finalIndex * 2);
  out.writeUInt16BE(0, rangeOffsetStart + finalIndex * 2);
  return out;
};

/**
 * Builds a cmap format 12 subtable from Unicode code point → GID pairs.
 *
 * @param entries - Code point/GID pairs.
 * @returns cmap format 12 subtable bytes.
 * @throws This function does not throw.
 */
export const buildCmapFormat12 = (entries: ReadonlyArray<{ cp: number; gid: number }>): Buffer => {
  const sorted = [...entries].sort((a, b) => a.cp - b.cp);
  const length = CMAP_FORMAT12_HEADER_SIZE + sorted.length * 12;
  const out = Buffer.alloc(length);
  out.writeUInt16BE(12, 0);
  out.writeUInt16BE(0, 2);
  out.writeUInt32BE(length, 4);
  out.writeUInt32BE(0, 8);
  out.writeUInt32BE(sorted.length, 12);
  sorted.forEach((entry, index) => {
    const base = CMAP_FORMAT12_HEADER_SIZE + index * 12;
    out.writeUInt32BE(entry.cp, base);
    out.writeUInt32BE(entry.cp, base + 4);
    out.writeUInt32BE(entry.gid, base + 8);
  });
  return out;
};

/**
 * Builds a cmap format 0 subtable from byte → GID entries.
 *
 * @param entries - Byte code/GID pairs.
 * @returns cmap format 0 subtable bytes.
 * @throws This function does not throw.
 */
export const buildCmapFormat0 = (entries: ReadonlyArray<{ cp: number; gid: number }>): Buffer => {
  const out = Buffer.alloc(CMAP_FORMAT0_LENGTH);
  out.writeUInt16BE(0, 0);
  out.writeUInt16BE(CMAP_FORMAT0_LENGTH, 2);
  out.writeUInt16BE(0, 4);
  for (const entry of entries) {
    if (entry.cp >= 0 && entry.cp <= 255) out[6 + entry.cp] = entry.gid & 0xff;
  }
  return out;
};

/**
 * Builds a cmap table from encoding records and subtable bytes.
 *
 * @param records - Encoding records with subtable payloads.
 * @returns cmap table bytes.
 * @throws This function does not throw.
 */
export const buildCmapTable = (
  records: ReadonlyArray<{ platformId: number; encodingId: number; subtable: Uint8Array }>,
): Buffer => {
  const headerSize = 4 + records.length * CMAP_RECORD_SIZE;
  const totalSize = headerSize + records.reduce((sum, record) => sum + record.subtable.byteLength, 0);
  const out = Buffer.alloc(totalSize);
  out.writeUInt16BE(0, 0);
  out.writeUInt16BE(records.length, 2);
  let subtableOffset = headerSize;
  records.forEach((record, index) => {
    const rec = 4 + index * CMAP_RECORD_SIZE;
    out.writeUInt16BE(record.platformId, rec);
    out.writeUInt16BE(record.encodingId, rec + 2);
    out.writeUInt32BE(subtableOffset, rec + 4);
    out.set(record.subtable, subtableOffset);
    subtableOffset += record.subtable.byteLength;
  });
  return out;
};

/**
 * Builds `head`/`loca`/`glyf` tables where only listed GIDs have non-empty outlines.
 *
 * @param numGlyphs - Total glyph count.
 * @param nonEmptyGids - Glyph IDs with non-empty `glyf` entries.
 * @returns Three table fixtures (head, loca, glyf).
 * @throws This function does not throw.
 */
export const buildLocaTables = (
  numGlyphs: number,
  nonEmptyGids: ReadonlySet<number>,
): SfntTableFixture[] => {
  const head = Buffer.alloc(HEAD_LENGTH);
  head.writeUInt32BE(0x00010000, 0);
  head.writeUInt32BE(HEAD_MAGIC, HEAD_MAGIC_OFFSET);
  head.writeInt16BE(1, HEAD_INDEX_TO_LOC_FORMAT_OFFSET);
  const loca = Buffer.alloc((numGlyphs + 1) * 4);
  const glyphLengths: number[] = [];
  let offset = 0;
  for (let gid = 0; gid < numGlyphs; gid += 1) {
    loca.writeUInt32BE(offset, gid * 4);
    const length = nonEmptyGids.has(gid) ? 4 : 0;
    glyphLengths.push(length);
    offset += length;
  }
  loca.writeUInt32BE(offset, numGlyphs * 4);
  const glyf = Buffer.alloc(offset);
  return [
    { tag: 'head', data: head },
    { tag: 'loca', data: loca },
    { tag: 'glyf', data: glyf },
  ];
};

/**
 * Builds a CIDSet bitmap with the specified CIDs set (MSB-first).
 *
 * @param cids - CIDs to mark as present.
 * @param lengthBytes - Optional explicit byte length.
 * @returns CIDSet bytes.
 * @throws This function does not throw.
 */
export const buildCidSet = (cids: readonly number[], lengthBytes?: number): Buffer => {
  const maxCid = cids.reduce((max, cid) => Math.max(max, cid), 0);
  const size = lengthBytes ?? Math.floor(maxCid / 8) + 1;
  const out = Buffer.alloc(size);
  for (const cid of cids) {
    const byteIndex = cid >> 3;
    if (byteIndex >= out.length) continue;
    out[byteIndex] = (out[byteIndex] ?? 0) | (0x80 >> (cid & 7));
  }
  return out;
};
