/**
 * Deterministic minimal CID-keyed OpenType-CFF (`OTTO`) fixture builder for
 * PDF/X-4 and PDF/X-1a font embedding tests.
 *
 * Glyph layout:
 * - GID 0 `.notdef` (FD 0, width 1000)
 * - GID 1 `'A'` (FD 0, width 600, cmap U+0041)
 * - GID 2 `'가'` (FD 1, width 1000, cmap U+AC00)
 *
 * FDSelect uses format 3 with two ranges (GID 0→FD 0, GID 1→FD 0, GID 2→FD 1)
 * so per-FD Private DICT widths are exercised across the FD boundary.
 *
 * @module document-pdf/__test__/otf-fixture
 */

import { buildCmapFormat4, buildCmapTable } from './simple-font-fixtures.js';

/** Options for {@link buildMinimalCidKeyedOtf}. */
export type MinimalCidKeyedOtfOptions = {
  /** Include a dummy `fvar` table so variable-font non-subset paths can be tested. */
  withFvar?: boolean;
  /** Offset added to charset CID values (`GID 1 → CID 1+offset`, `GID 2 → CID 2+offset`; default 0). */
  cidOffset?: number;
};

const CFF_STANDARD_STRING_COUNT = 391;
const CFF_ROS_ADOBE_SID = CFF_STANDARD_STRING_COUNT;
const CFF_ROS_IDENTITY_SID = CFF_STANDARD_STRING_COUNT + 1;
const CFF_CID_COUNT = 3;
const SFNT_VERSION_OTTO = 0x4f54544f;
const SFNT_HEADER_SIZE = 12;
const SFNT_TABLE_RECORD_SIZE = 16;

const concatBytes = (...parts: ReadonlyArray<Uint8Array | readonly number[]>): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part instanceof Uint8Array ? part : Uint8Array.from(part), offset);
    offset += part.length;
  }
  return out;
};

const encodeInt5 = (value: number): number[] => [
  29,
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];

const buildCffIndex = (items: ReadonlyArray<Uint8Array>): Uint8Array => {
  if (items.length === 0) return Uint8Array.from([0, 0]);
  const offsets: number[] = [1];
  let end = 1;
  for (const item of items) {
    end += item.byteLength;
    offsets.push(end);
  }
  const maxOffset = offsets[offsets.length - 1] ?? 1;
  const offSize = maxOffset <= 0xff ? 1 : maxOffset <= 0xffff ? 2 : maxOffset <= 0xffffff ? 3 : 4;
  const bytes: number[] = [(items.length >> 8) & 0xff, items.length & 0xff, offSize];
  for (const offset of offsets) {
    for (let shift = (offSize - 1) * 8; shift >= 0; shift -= 8) {
      bytes.push((offset >>> shift) & 0xff);
    }
  }
  return concatBytes(bytes, ...items);
};

const buildPrivateDict = (defaultWidthX: number, nominalWidthX: number): Uint8Array =>
  Uint8Array.from([
    ...encodeInt5(defaultWidthX), 20,
    ...encodeInt5(nominalWidthX), 21,
  ]);

const buildFdDict = (privateSize: number, privateOffset: number): Uint8Array =>
  Uint8Array.from([
    ...encodeInt5(privateSize),
    ...encodeInt5(privateOffset),
    18,
  ]);

const buildTopDict = (offsets: {
  charsetOffset: number;
  charStringsOffset: number;
  fdArrayOffset: number;
  fdSelectOffset: number;
}, cidCount = CFF_CID_COUNT): Uint8Array => Uint8Array.from([
  ...encodeInt5(CFF_ROS_ADOBE_SID),
  ...encodeInt5(CFF_ROS_IDENTITY_SID),
  ...encodeInt5(0),
  12, 30,
  ...encodeInt5(offsets.charsetOffset), 15,
  ...encodeInt5(offsets.charStringsOffset), 17,
  ...encodeInt5(cidCount), 12, 34,
  ...encodeInt5(offsets.fdArrayOffset), 12, 36,
  ...encodeInt5(offsets.fdSelectOffset), 12, 37,
]);

const buildCidKeyedCff = (cidOffset = 0): Uint8Array => {
  const cid1 = 1 + cidOffset;
  const cid2 = 2 + cidOffset;
  const cidCount = Math.max(3, 3 + cidOffset);
  const header = [1, 0, 4, 1];
  const nameIndex = buildCffIndex([Buffer.from('TestCidOtf', 'latin1')]);
  const stringIndex = buildCffIndex([
    Buffer.from('Adobe', 'latin1'),
    Buffer.from('Identity', 'latin1'),
  ]);
  const globalSubrsIndex = buildCffIndex([]);
  const charStringsIndex = buildCffIndex([
    Uint8Array.from([14]),
    Uint8Array.from([28, 0x02, 0x58, 14]),
    Uint8Array.from([14]),
  ]);
  const topIndexPlaceholder = buildCffIndex([buildTopDict({
    charsetOffset: 0,
    charStringsOffset: 0,
    fdArrayOffset: 0,
    fdSelectOffset: 0,
  }, cidCount)]);
  const prefixLength = header.length
    + nameIndex.length
    + topIndexPlaceholder.length
    + stringIndex.length
    + globalSubrsIndex.length;
  const charStringsOffset = prefixLength;
  let cursor = prefixLength + charStringsIndex.length;

  const fd0Private = buildPrivateDict(1000, 0);
  const fd0PrivateOffset = cursor;
  cursor += fd0Private.length;
  const fd1Private = buildPrivateDict(1000, 0);
  const fd1PrivateOffset = cursor;
  cursor += fd1Private.length;

  const fdArrayIndex = buildCffIndex([
    buildFdDict(fd0Private.length, fd0PrivateOffset),
    buildFdDict(fd1Private.length, fd1PrivateOffset),
  ]);
  const fdArrayOffset = cursor;
  cursor += fdArrayIndex.length;

  const fdSelectTable = Uint8Array.from([
    3,
    0, 2,
    0, 0, 0,
    0, 2, 1,
    0, 3,
  ]);
  const fdSelectOffset = cursor;
  cursor += fdSelectTable.length;

  const charsetTable = Uint8Array.from([
    0,
    (cid1 >> 8) & 0xff, cid1 & 0xff,
    (cid2 >> 8) & 0xff, cid2 & 0xff,
  ]);
  const charsetOffset = cursor;

  const topIndex = buildCffIndex([buildTopDict({
    charsetOffset,
    charStringsOffset,
    fdArrayOffset,
    fdSelectOffset,
  }, cidCount)]);
  return concatBytes(
    header,
    nameIndex,
    topIndex,
    stringIndex,
    globalSubrsIndex,
    charStringsIndex,
    fd0Private,
    fd1Private,
    fdArrayIndex,
    fdSelectTable,
    charsetTable,
  );
};

const buildOs2Table = (): Buffer => {
  const table = Buffer.alloc(96);
  table.writeUInt16BE(3, 0);
  table.writeInt16BE(600, 2);
  table.writeUInt16BE(400, 4);
  table.writeUInt16BE(5, 6);
  table.writeUInt16BE(0, 8);
  table.writeUInt16BE(0x40, 62);
  table.writeUInt16BE(0x20, 64);
  table.writeUInt16BE(0xac00, 66);
  table.writeInt16BE(880, 68);
  table.writeInt16BE(-120, 70);
  table.writeUInt16BE(880, 74);
  table.writeUInt16BE(120, 76);
  table.writeInt16BE(500, 86);
  table.writeInt16BE(700, 88);
  table.writeUInt16BE(0, 90);
  table.writeUInt16BE(32, 92);
  table.writeUInt16BE(0, 94);
  return table;
};

const buildHeadTable = (): Buffer => {
  const table = Buffer.alloc(54);
  table.writeUInt32BE(0x00010000, 0);
  table.writeUInt32BE(0x00010000, 4);
  table.writeUInt32BE(0x5f0f3cf5, 12);
  table.writeUInt16BE(0x0003, 16);
  table.writeUInt16BE(1000, 18);
  table.writeInt16BE(0, 36);
  table.writeInt16BE(-120, 38);
  table.writeInt16BE(1000, 40);
  table.writeInt16BE(880, 42);
  table.writeUInt16BE(8, 46);
  table.writeInt16BE(2, 48);
  table.writeInt16BE(0, 50);
  table.writeInt16BE(0, 52);
  return table;
};

const buildHheaTable = (): Buffer => {
  const table = Buffer.alloc(36);
  table.writeUInt32BE(0x00010000, 0);
  table.writeInt16BE(880, 4);
  table.writeInt16BE(-120, 6);
  table.writeInt16BE(0, 8);
  table.writeUInt16BE(1000, 10);
  table.writeInt16BE(0, 12);
  table.writeInt16BE(0, 14);
  table.writeInt16BE(1000, 16);
  table.writeInt16BE(1, 18);
  table.writeInt16BE(0, 20);
  table.writeInt16BE(0, 22);
  table.writeInt16BE(0, 32);
  table.writeUInt16BE(3, 34);
  return table;
};

const buildHmtxTable = (): Buffer => {
  const table = Buffer.alloc(12);
  const metrics: ReadonlyArray<readonly [number, number]> = [
    [1000, 0],
    [600, 0],
    [1000, 0],
  ];
  metrics.forEach(([advance, lsb], gid) => {
    table.writeUInt16BE(advance, gid * 4);
    table.writeInt16BE(lsb, gid * 4 + 2);
  });
  return table;
};

const buildMaxpTable = (): Buffer => {
  const table = Buffer.alloc(6);
  table.writeUInt32BE(0x00005000, 0);
  table.writeUInt16BE(3, 4);
  return table;
};

const buildNameTable = (): Buffer => {
  const entries: ReadonlyArray<readonly [number, string]> = [
    [1, 'TestCidOtf'],
    [2, 'Regular'],
    [4, 'TestCidOtf Regular'],
    [6, 'TestCidOtf-Regular'],
  ];
  const headerSize = 6 + entries.length * 12;
  const strings: Buffer[] = [];
  let stringOffset = 0;
  const records: Buffer[] = [];
  for (const [nameId, value] of entries) {
    const encoded = Buffer.from(value, 'utf16le');
    const utf16be = Buffer.alloc(encoded.length);
    for (let i = 0; i < encoded.length; i += 2) {
      utf16be[i] = encoded[i + 1] ?? 0;
      utf16be[i + 1] = encoded[i] ?? 0;
    }
    const record = Buffer.alloc(12);
    record.writeUInt16BE(3, 0);
    record.writeUInt16BE(1, 2);
    record.writeUInt16BE(0x0409, 4);
    record.writeUInt16BE(nameId, 6);
    record.writeUInt16BE(utf16be.length, 8);
    record.writeUInt16BE(stringOffset, 10);
    records.push(record);
    strings.push(utf16be);
    stringOffset += utf16be.length;
  }
  const header = Buffer.alloc(6);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(entries.length, 2);
  header.writeUInt16BE(headerSize, 4);
  return Buffer.concat([header, ...records, ...strings]);
};

const buildPostTable = (): Buffer => {
  const table = Buffer.alloc(32);
  table.writeUInt32BE(0x00030000, 0);
  table.writeInt16BE(-100, 8);
  table.writeInt16BE(50, 10);
  return table;
};

const buildFvarTable = (): Buffer => {
  const table = Buffer.alloc(16);
  table.writeUInt32BE(0x00010000, 0);
  table.writeUInt16BE(16, 4);
  table.writeUInt16BE(2, 6);
  table.writeUInt16BE(0, 8);
  table.writeUInt16BE(20, 10);
  table.writeUInt16BE(0, 12);
  table.writeUInt16BE(4, 14);
  return table;
};

const buildOttoSfnt = (tables: ReadonlyArray<{ tag: string; data: Uint8Array }>): Buffer => {
  const sorted = [...tables].sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const headerSize = SFNT_HEADER_SIZE + sorted.length * SFNT_TABLE_RECORD_SIZE;
  const dataStartOffsets: number[] = [];
  let cursor = headerSize;
  for (const table of sorted) {
    const aligned = Math.ceil(cursor / 4) * 4;
    dataStartOffsets.push(aligned);
    cursor = aligned + Math.ceil(table.data.byteLength / 4) * 4;
  }
  const out = Buffer.alloc(cursor);
  out.writeUInt32BE(SFNT_VERSION_OTTO, 0);
  out.writeUInt16BE(sorted.length, 4);
  const maxPowerOf2 = 2 ** Math.floor(Math.log2(Math.max(1, sorted.length)));
  out.writeUInt16BE(maxPowerOf2 * 16, 6);
  out.writeUInt16BE(Math.log2(maxPowerOf2), 8);
  out.writeUInt16BE(sorted.length * 16 - maxPowerOf2 * 16, 10);
  sorted.forEach((table, index) => {
    const rec = SFNT_HEADER_SIZE + index * SFNT_TABLE_RECORD_SIZE;
    for (let c = 0; c < 4; c += 1) out[rec + c] = table.tag.charCodeAt(c);
    const dataOffset = dataStartOffsets[index] ?? headerSize;
    out.writeUInt32BE(0, rec + 4);
    out.writeUInt32BE(dataOffset, rec + 8);
    out.writeUInt32BE(table.data.byteLength, rec + 12);
    out.set(table.data, dataOffset);
  });
  return out;
};

/**
 * Builds a minimal valid CID-keyed OpenType-CFF (`OTTO`) font fixture.
 *
 * @param options - Optional `fvar` table inclusion and charset CID offset.
 * @returns Complete OpenType-CFF font bytes.
 * @throws This function does not throw.
 */
export const buildMinimalCidKeyedOtf = (options: MinimalCidKeyedOtfOptions = {}): Buffer => {
  const tables: Array<{ tag: string; data: Uint8Array }> = [
    { tag: 'CFF ', data: buildCidKeyedCff(options.cidOffset ?? 0) },
    { tag: 'OS/2', data: buildOs2Table() },
    {
      tag: 'cmap',
      data: buildCmapTable([{
        platformId: 3,
        encodingId: 1,
        subtable: buildCmapFormat4([
          { cp: 0x41, gid: 1 },
          { cp: 0xac00, gid: 2 },
        ]),
      }]),
    },
    { tag: 'head', data: buildHeadTable() },
    { tag: 'hhea', data: buildHheaTable() },
    { tag: 'hmtx', data: buildHmtxTable() },
    { tag: 'maxp', data: buildMaxpTable() },
    { tag: 'name', data: buildNameTable() },
    { tag: 'post', data: buildPostTable() },
  ];
  if (options.withFvar === true) {
    tables.push({ tag: 'fvar', data: buildFvarTable() });
  }
  return buildOttoSfnt(tables);
};
