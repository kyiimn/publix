import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, cmyk } from 'pdf-lib';
import { pdfLibFontkit } from '../fontkit-adapter.js';
import {
  evaluateFontGlyphWidths,
  extractCffGlyphWidths,
  extractSfntGlyphWidths,
  parseCidWidthEntries,
  type PdfFontWidthDeclaration,
} from './font-widths.js';
import {
  decodeCffBcdReal,
  parseCffDictEntries,
  parseCffFdSelect,
} from './cff-parser.js';
import { lintPdfx4ArtworkDocument } from './lint-pdf-doc.js';
import {
  buildCmapFormat4,
  buildCmapTable,
  buildMaxpTable,
  buildPostFormat2,
  buildPostFormat3,
  buildSfnt,
} from '../__test__/simple-font-fixtures.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_PATH = resolve(__dirname, '../../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const FONT_BYTES = readFileSync(FONT_PATH);
const OUTPUT_INTENT_ID = '0123456789abcdef0123456789abcdef';

const buildHeadTable = (unitsPerEm: number): Buffer => {
  const table = Buffer.alloc(54);
  table.writeUInt16BE(unitsPerEm, 18);
  return table;
};

const buildHheaTable = (numberOfHMetrics: number): Buffer => {
  const table = Buffer.alloc(36);
  table.writeUInt16BE(numberOfHMetrics, 34);
  return table;
};

const buildHmtxTable = (advances: readonly number[], numGlyphs: number): Buffer => {
  const tailCount = Math.max(0, numGlyphs - advances.length);
  const table = Buffer.alloc(advances.length * 4 + tailCount * 2);
  advances.forEach((advance, gid) => {
    table.writeUInt16BE(advance, gid * 4);
  });
  return table;
};

const encodeInt5 = (value: number): number[] => [
  29,
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];

const buildCffForWidths = (): Uint8Array => {
  const header = [1, 0, 4, 1];
  const nameIndex = [0, 1, 1, 1, 2, 0x46];
  const charStringsData = [
    0x0e,
    239, 14,
    28, 0x01, 0xf4, 14,
  ];
  const charStringsIndex = [0, 3, 1, 1, 2, 4, 8, ...charStringsData];
  const privateDict = [247, 192, 20, 139, 21];
  const topDictLen = 6 + 11;
  const charStringsOffset = 4 + nameIndex.length + (3 + 2 + topDictLen) + 2 + 2;
  const privateOffset = charStringsOffset + charStringsIndex.length;
  const topDictData = [
    ...encodeInt5(charStringsOffset), 17,
    ...encodeInt5(privateDict.length), ...encodeInt5(privateOffset), 18,
  ];
  const topDictIndex = [0, 1, 1, 1, 1 + topDictLen, ...topDictData];
  return new Uint8Array([
    ...header,
    ...nameIndex,
    ...topDictIndex,
    0, 0,
    0, 0,
    ...charStringsIndex,
    ...privateDict,
  ]);
};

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

const buildCffIndex = (items: ReadonlyArray<Uint8Array>): Uint8Array => {
  if (items.length === 0) return new Uint8Array([0, 0]);
  const offsets: number[] = [1];
  let endOffset = 1;
  for (const item of items) {
    endOffset += item.length;
    offsets.push(endOffset);
  }
  const bytes: number[] = [
    (items.length >> 8) & 0xff,
    items.length & 0xff,
    2,
  ];
  for (const offset of offsets) {
    bytes.push((offset >> 8) & 0xff, offset & 0xff);
  }
  const out = concatBytes(bytes, ...items);
  return out;
};

const encodeBcdReal = (text: string): number[] => {
  const nibbles: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === 'E' && text[i + 1] === '-') {
      nibbles.push(0x0c);
      i += 1;
    } else if (ch === 'E' || ch === 'e') {
      nibbles.push(0x0b);
    } else if (ch === '.') {
      nibbles.push(0x0a);
    } else if (ch === '-') {
      nibbles.push(0x0e);
    } else if (ch !== undefined && ch >= '0' && ch <= '9') {
      nibbles.push(ch.charCodeAt(0) - 0x30);
    } else {
      throw new Error(`Unsupported BCD character: ${String(ch)}`);
    }
  }
  nibbles.push(0x0f);
  if (nibbles.length % 2 === 1) nibbles.push(0x0f);
  const bytes: number[] = [];
  for (let i = 0; i < nibbles.length; i += 2) {
    bytes.push(((nibbles[i] ?? 0) << 4) | (nibbles[i + 1] ?? 0x0f));
  }
  return bytes;
};

const bcdOperand = (text: string): number[] => [0x1e, ...encodeBcdReal(text)];

const buildCffTopDictData = (fields: {
  isCid?: boolean;
  charStringsOffset?: number;
  privateSize?: number;
  privateOffset?: number;
  fontMatrixBytes?: readonly number[];
  fdArrayOffset?: number;
  fdSelectOffset?: number;
}): Uint8Array => {
  const bytes: number[] = [];
  if (fields.isCid === true) {
    bytes.push(...encodeInt5(0), ...encodeInt5(0), ...encodeInt5(0), 12, 30);
  }
  if (fields.charStringsOffset !== undefined) {
    bytes.push(...encodeInt5(fields.charStringsOffset), 17);
  }
  if (fields.privateSize !== undefined && fields.privateOffset !== undefined) {
    bytes.push(
      ...encodeInt5(fields.privateSize),
      ...encodeInt5(fields.privateOffset),
      18,
    );
  }
  if (fields.fontMatrixBytes !== undefined) {
    bytes.push(...fields.fontMatrixBytes, 12, 7);
  }
  if (fields.fdArrayOffset !== undefined) {
    bytes.push(...encodeInt5(fields.fdArrayOffset), 12, 36);
  }
  if (fields.fdSelectOffset !== undefined) {
    bytes.push(...encodeInt5(fields.fdSelectOffset), 12, 37);
  }
  return Uint8Array.from(bytes);
};

const buildCffFdDictData = (fields: {
  privateSize: number;
  privateOffset: number;
  fontMatrixBytes?: readonly number[];
}): Uint8Array => {
  const bytes = [
    ...encodeInt5(fields.privateSize),
    ...encodeInt5(fields.privateOffset),
    18,
  ];
  if (fields.fontMatrixBytes !== undefined) {
    bytes.push(...fields.fontMatrixBytes, 12, 7);
  }
  return Uint8Array.from(bytes);
};

const buildCffPrivateSection = (
  defaultWidthX: number,
  nominalWidthX: number,
  localSubrs?: ReadonlyArray<Uint8Array>,
): { privateDict: Uint8Array; localSubrsIndex?: Uint8Array } => {
  const localSubrsSlot = localSubrs !== undefined ? encodeInt5(0).length + 1 : 0;
  const privateDictLength = encodeInt5(defaultWidthX).length + 1
    + encodeInt5(nominalWidthX).length + 1
    + localSubrsSlot;
  const bytes: number[] = [
    ...encodeInt5(defaultWidthX), 20,
    ...encodeInt5(nominalWidthX), 21,
  ];
  if (localSubrs !== undefined) {
    bytes.push(...encodeInt5(privateDictLength), 19);
  }
  return {
    privateDict: Uint8Array.from(bytes),
    ...(localSubrs !== undefined && { localSubrsIndex: buildCffIndex(localSubrs) }),
  };
};

const buildNonCidCffFixture = (options: {
  charStrings: ReadonlyArray<Uint8Array>;
  globalSubrs?: ReadonlyArray<Uint8Array>;
  defaultWidthX?: number;
  nominalWidthX?: number;
  localSubrs?: ReadonlyArray<Uint8Array>;
  fontMatrixBytes?: readonly number[];
}): Uint8Array => {
  const header = [1, 0, 4, 1];
  const nameIndex = buildCffIndex([Uint8Array.from([0x46])]);
  const stringIndex = buildCffIndex([]);
  const globalSubrsIndex = buildCffIndex(options.globalSubrs ?? []);
  const charStringsIndex = buildCffIndex(options.charStrings);
  const topPlaceholder = buildCffTopDictData({
    charStringsOffset: 0,
    privateSize: 0,
    privateOffset: 0,
    ...(options.fontMatrixBytes !== undefined && { fontMatrixBytes: options.fontMatrixBytes }),
  });
  const topIndexPlaceholder = buildCffIndex([topPlaceholder]);
  const prefixLength =
    header.length
    + nameIndex.length
    + topIndexPlaceholder.length
    + stringIndex.length
    + globalSubrsIndex.length;
  const charStringsOffset = prefixLength;
  const privateSection = buildCffPrivateSection(
    options.defaultWidthX ?? 0,
    options.nominalWidthX ?? 0,
    options.localSubrs,
  );
  const privateOffset = prefixLength + charStringsIndex.length;
  const topIndex = buildCffIndex([buildCffTopDictData({
    charStringsOffset,
    privateSize: privateSection.privateDict.length,
    privateOffset,
    ...(options.fontMatrixBytes !== undefined && { fontMatrixBytes: options.fontMatrixBytes }),
  })]);
  return concatBytes(
    header,
    nameIndex,
    topIndex,
    stringIndex,
    globalSubrsIndex,
    charStringsIndex,
    privateSection.privateDict,
    ...(privateSection.localSubrsIndex !== undefined ? [privateSection.localSubrsIndex] : []),
  );
};

const buildFdSelectTable = (
  fdIndices: ReadonlyArray<number>,
  format: 0 | 3,
): Uint8Array => {
  if (format === 0) {
    return Uint8Array.from([0, ...fdIndices]);
  }
  const ranges: Array<{ first: number; fd: number }> = [];
  fdIndices.forEach((fd, gid) => {
    if (gid === 0 || fdIndices[gid - 1] !== fd) ranges.push({ first: gid, fd });
  });
  const bytes: number[] = [3, (ranges.length >> 8) & 0xff, ranges.length & 0xff];
  for (const range of ranges) {
    bytes.push(
      (range.first >> 8) & 0xff,
      range.first & 0xff,
      range.fd,
    );
  }
  const numGlyphs = fdIndices.length;
  bytes.push((numGlyphs >> 8) & 0xff, numGlyphs & 0xff);
  return Uint8Array.from(bytes);
};

const buildCidCffFixture = (options: {
  charStrings: ReadonlyArray<Uint8Array>;
  fdIndices: ReadonlyArray<number>;
  fdSelectFormat: 0 | 3;
  fds: ReadonlyArray<{
    defaultWidthX: number;
    nominalWidthX: number;
    localSubrs?: ReadonlyArray<Uint8Array>;
    fontMatrixBytes?: readonly number[];
  }>;
  globalSubrs?: ReadonlyArray<Uint8Array>;
}): Uint8Array => {
  const header = [1, 0, 4, 1];
  const nameIndex = buildCffIndex([Uint8Array.from([0x46])]);
  const stringIndex = buildCffIndex([]);
  const globalSubrsIndex = buildCffIndex(options.globalSubrs ?? []);
  const charStringsIndex = buildCffIndex(options.charStrings);
  const topPlaceholder = buildCffTopDictData({
    isCid: true,
    charStringsOffset: 0,
    fdArrayOffset: 0,
    fdSelectOffset: 0,
  });
  const topIndexPlaceholder = buildCffIndex([topPlaceholder]);
  const prefixLength =
    header.length
    + nameIndex.length
    + topIndexPlaceholder.length
    + stringIndex.length
    + globalSubrsIndex.length;
  const charStringsOffset = prefixLength;
  let cursor = prefixLength + charStringsIndex.length;
  const privateChunks: Uint8Array[] = [];
  const fdDicts: Uint8Array[] = [];
  for (const fd of options.fds) {
    const privateSection = buildCffPrivateSection(
      fd.defaultWidthX,
      fd.nominalWidthX,
      fd.localSubrs,
    );
    const privateOffset = cursor;
    cursor += privateSection.privateDict.length;
    privateChunks.push(privateSection.privateDict);
    if (privateSection.localSubrsIndex !== undefined) {
      cursor += privateSection.localSubrsIndex.length;
      privateChunks.push(privateSection.localSubrsIndex);
    }
    fdDicts.push(buildCffFdDictData({
      privateSize: privateSection.privateDict.length,
      privateOffset,
      ...(fd.fontMatrixBytes !== undefined && { fontMatrixBytes: fd.fontMatrixBytes }),
    }));
  }
  const fdArrayIndex = buildCffIndex(fdDicts);
  const fdArrayOffset = cursor;
  cursor += fdArrayIndex.length;
  const fdSelectTable = buildFdSelectTable(options.fdIndices, options.fdSelectFormat);
  const fdSelectOffset = cursor;
  const topIndex = buildCffIndex([buildCffTopDictData({
    isCid: true,
    charStringsOffset,
    fdArrayOffset,
    fdSelectOffset,
  })]);
  return concatBytes(
    header,
    nameIndex,
    topIndex,
    stringIndex,
    globalSubrsIndex,
    charStringsIndex,
    ...privateChunks,
    fdArrayIndex,
    fdSelectTable,
  );
};

const buildMinimalSimpleTrueTypeFont = (): Buffer => buildSfnt([
  { tag: 'head', data: buildHeadTable(1000) },
  { tag: 'hhea', data: buildHheaTable(3) },
  { tag: 'maxp', data: buildMaxpTable(4) },
  { tag: 'hmtx', data: buildHmtxTable([100, 600, 700], 4) },
  { tag: 'post', data: buildPostFormat2(['.notdef', 'A', 'B', 'C']) },
  {
    tag: 'cmap',
    data: buildCmapTable([{
      platformId: 3,
      encodingId: 1,
      subtable: buildCmapFormat4([
        { cp: 0x41, gid: 1 },
        { cp: 0x42, gid: 2 },
        { cp: 0x43, gid: 3 },
      ]),
    }]),
  },
]);

const getFirstType0Descendant = (doc: PDFDocument): PDFDict => {
  const page = doc.getPage(0);
  const fonts = page.node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
  if (fonts === undefined) throw new Error('Font resources missing');
  for (const value of fonts.values()) {
    const font = doc.context.lookup(value);
    if (!(font instanceof PDFDict)) continue;
    const subtype = font.lookup(PDFName.of('Subtype'));
    if (!(subtype instanceof PDFName) || subtype.decodeText() !== 'Type0') continue;
    const descendants = font.lookup(PDFName.of('DescendantFonts'), PDFArray);
    const first = doc.context.lookup(descendants.get(0));
    if (first instanceof PDFDict) return first;
  }
  throw new Error('Type0 descendant font not found');
};

const makeEmbeddedFontDoc = async (
  onDoc?: (doc: PDFDocument) => void,
): Promise<PDFDocument> => {
  const doc = await PDFDocument.create();
  doc.registerFontkit(pdfLibFontkit);
  const page = doc.addPage([100, 100]);
  const font = await doc.embedFont(FONT_BYTES, { subset: true, customName: 'ABCDEF+KMIBMyoungjo' });
  page.drawText('가', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
  if (onDoc === undefined) return doc;
  const saved = await doc.save({ useObjectStreams: false });
  const reloaded = await PDFDocument.load(saved);
  onDoc(reloaded);
  return reloaded;
};

const buildSimpleTrueTypeDoc = async (
  ttBytes: Uint8Array,
  widths: [number, number, number],
): Promise<PDFDocument> => {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const page = doc.addPage([100, 100]);
  const fontFile = ctx.register(ctx.stream(ttBytes));
  const descriptor = ctx.obj({
    Type: 'FontDescriptor',
    FontName: PDFName.of('AAAAAA+SimpleTT'),
    Flags: 32,
    FontBBox: [0, 0, 1000, 1000],
    ItalicAngle: 0,
    Ascent: 800,
    Descent: -200,
    CapHeight: 700,
    StemV: 80,
    FontFile2: fontFile,
  });
  const fontDict = ctx.obj({
    Type: 'Font',
    Subtype: 'TrueType',
    BaseFont: PDFName.of('AAAAAA+SimpleTT'),
    Encoding: PDFName.of('WinAnsiEncoding'),
    FirstChar: 65,
    LastChar: 67,
    Widths: widths,
    FontDescriptor: ctx.register(descriptor),
  });
  const fontRef = ctx.register(fontDict);
  page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: fontRef } }));
  const content = ctx.register(ctx.stream(Buffer.from('BT /F1 12 Tf 10 50 Td (AB) Tj ET', 'latin1')));
  page.node.set(PDFName.of('Contents'), content);
  return doc;
};

const buildPost3SimpleTrueTypeFont = (): Buffer => buildSfnt([
  { tag: 'head', data: buildHeadTable(1000) },
  { tag: 'hhea', data: buildHheaTable(3) },
  { tag: 'maxp', data: buildMaxpTable(4) },
  { tag: 'hmtx', data: buildHmtxTable([100, 600, 700], 4) },
  { tag: 'post', data: buildPostFormat3() },
  {
    tag: 'cmap',
    data: buildCmapTable([{
      platformId: 3,
      encodingId: 1,
      subtable: buildCmapFormat4([
        { cp: 0x41, gid: 1 },
        { cp: 0x42, gid: 2 },
        { cp: 0x43, gid: 3 },
      ]),
    }]),
  },
]);

const fontSizeViolations = async (doc: PDFDocument) =>
  (await lintPdfx4ArtworkDocument(doc, { outputIntentProfileId: OUTPUT_INTENT_ID }))
    .filter((v) => v.ruleId === 'R-FONT-WIDTH');

describe('font-widths — embedded width extraction', () => {
  it('extracts SFNT hmtx widths in 1000-unit space and handles numberOfHMetrics < numGlyphs', () => {
    const font = buildSfnt([
      { tag: 'head', data: buildHeadTable(2048) },
      { tag: 'hhea', data: buildHheaTable(2) },
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'hmtx', data: buildHmtxTable([1024, 2048], 4) },
    ]);
    expect(extractSfntGlyphWidths(font)).toEqual([500, 1000, 1000, 1000]);

    const unitsZero = buildSfnt([
      { tag: 'head', data: buildHeadTable(0) },
      { tag: 'hhea', data: buildHheaTable(2) },
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'hmtx', data: buildHmtxTable([1024, 2048], 4) },
    ]);
    expect(extractSfntGlyphWidths(unitsZero)).toBeUndefined();
  });

  it('extracts CFF Type 2 charstring widths using defaultWidthX/nominalWidthX and FontMatrix', () => {
    expect(extractCffGlyphWidths(buildCffForWidths())).toEqual([300, 100, 500]);
  });

  it('decodes CFF DICT BCD real numbers including negative exponent and sign', () => {
    const positive = decodeCffBcdReal(
      new Uint8Array([0x1e, 0x0a, 0x00, 0x04, 0x88, 0x28, 0x12, 0x5f]),
      1,
    );
    expect(positive.value).toBe(0.00048828125);
    expect(positive.nextOffset).toBe(8);
    const negativeExponent = decodeCffBcdReal(
      new Uint8Array([0x1e, 0x1c, 0x3f, 20]),
      1,
    );
    expect(negativeExponent.value).toBe(0.001);
    expect(negativeExponent.nextOffset).toBe(3);
    const negativeSign = decodeCffBcdReal(
      new Uint8Array([0x1e, 0xe1, 0xff, 20]),
      1,
    );
    expect(negativeSign.value).toBe(-1);
    const truncated = decodeCffBcdReal(
      new Uint8Array([0x1e, 0x12, 0x34]),
      1,
    );
    expect(Number.isNaN(truncated.value)).toBe(true);
    expect(truncated.nextOffset).toBe(3);

    const entries = parseCffDictEntries(
      new Uint8Array([0x1e, 0x1c, 0x3f, 20, 0x1e, 0xe1, 0xff, 21]),
    );
    expect(entries).toEqual([
      { operator: 20, operands: [0.001] },
      { operator: 21, operands: [-1] },
    ]);
  });

  it('uses BCD FontMatrix for 2048-UPM CFF width scaling', () => {
    const cff = buildNonCidCffFixture({
      charStrings: [
        Uint8Array.from([0x0e]),
        Uint8Array.from([239, 14]),
        Uint8Array.from([28, 0x01, 0xf4, 14]),
      ],
      defaultWidthX: 300,
      nominalWidthX: 0,
      fontMatrixBytes: [
        ...bcdOperand('0.00048828125'),
        139,
        139,
        ...bcdOperand('0.00048828125'),
        139,
        139,
      ],
    });
    const scale = 0.00048828125;
    expect(extractCffGlyphWidths(cff)).toEqual([
      300 * scale * 1000,
      100 * scale * 1000,
      500 * scale * 1000,
    ]);
  });

  it('applies per-GID FDArray/FDSelect widths for CID-keyed CFF format 0 and format 3', () => {
    const charStrings = [
      Uint8Array.from([0x0e]),
      Uint8Array.from([32, 10]),
      Uint8Array.from([32, 10]),
      Uint8Array.from([0x0e]),
    ];
    const fds = [
      { defaultWidthX: 1000, nominalWidthX: 500, localSubrs: [Uint8Array.from([189, 1])] },
      { defaultWidthX: 600, nominalWidthX: 300, localSubrs: [Uint8Array.from([239, 1])] },
    ];
    for (const format of [0, 3] as const) {
      const cff = buildCidCffFixture({
        charStrings,
        fdIndices: [0, 0, 1, 1],
        fdSelectFormat: format,
        fds,
      });
      expect(extractCffGlyphWidths(cff)).toEqual([1000, 550, 400, 600]);
    }
  });

  it('applies FD-level FontMatrix scaling for CID-keyed CFF', () => {
    const cff = buildCidCffFixture({
      charStrings: [
        Uint8Array.from([0x0e]),
        Uint8Array.from([0x0e]),
      ],
      fdIndices: [0, 1],
      fdSelectFormat: 3,
      fds: [
        { defaultWidthX: 1000, nominalWidthX: 0 },
        {
          defaultWidthX: 600,
          nominalWidthX: 0,
          fontMatrixBytes: [
            ...bcdOperand('0.00048828125'),
            139,
            139,
            ...bcdOperand('0.00048828125'),
            139,
            139,
          ],
        },
      ],
    });
    expect(extractCffGlyphWidths(cff)).toEqual([
      1000,
      600 * 0.00048828125 * 1000,
    ]);
  });

  it('executes local callsubr and global callgsubr with TN #5177 bias and return', () => {
    const localCff = buildNonCidCffFixture({
      charStrings: [
        Uint8Array.from([0x0e]),
        Uint8Array.from([32, 10]),
      ],
      defaultWidthX: 0,
      nominalWidthX: 0,
      localSubrs: [Uint8Array.from([189, 1])],
    });
    expect(extractCffGlyphWidths(localCff)).toEqual([0, 50]);

    const globalCff = buildNonCidCffFixture({
      charStrings: [
        Uint8Array.from([32, 29, 239, 149, 159, 21]),
      ],
      defaultWidthX: 0,
      nominalWidthX: 0,
      globalSubrs: [Uint8Array.from([11])],
    });
    expect(extractCffGlyphWidths(globalCff)).toEqual([100]);
  });

  it('blocks cyclic subroutine depth 11 without looping and treats dotsection/drawing escapes conservatively', () => {
    const cyclicCff = buildNonCidCffFixture({
      charStrings: [Uint8Array.from([32, 10])],
      defaultWidthX: 0,
      nominalWidthX: 0,
      localSubrs: [Uint8Array.from([32, 10])],
    });
    const cyclicWidths = extractCffGlyphWidths(cyclicCff);
    expect(cyclicWidths).toHaveLength(1);
    expect(Number.isNaN(cyclicWidths?.[0])).toBe(true);

    const escapeCff = buildNonCidCffFixture({
      charStrings: [
        Uint8Array.from([12, 0, 189, 1]),
        Uint8Array.from([140, 6, 14]),
        Uint8Array.from([12, 34, 14]),
      ],
      defaultWidthX: 0,
      nominalWidthX: 500,
    });
    const escapeWidths = extractCffGlyphWidths(escapeCff);
    expect(escapeWidths?.[0]).toBe(550);
    expect(Number.isNaN(escapeWidths?.[1])).toBe(true);
    expect(Number.isNaN(escapeWidths?.[2])).toBe(true);
  });

  it('rejects truncated hmtx tail LSB entries', () => {
    const complete = buildHmtxTable([1024, 2048], 4);
    const truncated = complete.subarray(0, complete.length - 2);
    const font = buildSfnt([
      { tag: 'head', data: buildHeadTable(2048) },
      { tag: 'hhea', data: buildHheaTable(2) },
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'hmtx', data: truncated },
    ]);
    expect(extractSfntGlyphWidths(font)).toBeUndefined();
  });

  it('parses FDSelect malformed ranges as undefined', () => {
    const cff = Uint8Array.from([3, 0, 1, 0, 0, 0, 0, 2, 0, 4]);
    expect(parseCffFdSelect(cff, 0, 4)).toBeUndefined();
    const valid = buildFdSelectTable([0, 0, 1, 1], 3);
    const parsed = parseCffFdSelect(valid, 0, 4);
    expect(parsed).toEqual(Uint8Array.from([0, 0, 1, 1]));
  });
});

describe('font-widths — PDF declaration comparison', () => {
  it('parses both CID /W forms and resolves declared widths with DW fallback', () => {
    const entries = parseCidWidthEntries([1, [600, 700], 10, 12, 500]);
    expect(entries).toEqual([
      { kind: 'list', firstCid: 1, widths: [600, 700] },
      { kind: 'range', firstCid: 10, lastCid: 12, width: 500 },
    ]);
    const declaration: PdfFontWidthDeclaration = {
      kind: 'cid',
      dw: 1000,
      entries: entries ?? [],
    };
    const embeddedWidths = [0, 600, 700, 500, 500];
    const resolveGlyphId = (code: number): number => code;
    expect(evaluateFontGlyphWidths({
      fontLabel: 'CIDTest',
      location: 'font',
      declared: declaration,
      embeddedWidths,
      usedCodes: [1, 2, 10, 11, 12],
      resolveGlyphId,
    })).toEqual([]);
    const mismatch = evaluateFontGlyphWidths({
      fontLabel: 'CIDTest',
      location: 'font',
      declared: { kind: 'cid', dw: 1000, entries: [{ kind: 'list', firstCid: 1, widths: [650] }] },
      embeddedWidths,
      usedCodes: [1],
      resolveGlyphId,
    });
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]?.ruleId).toBe('R-FONT-WIDTH');
    expect(mismatch[0]?.message).toContain('declared width 650');
    expect(mismatch[0]?.message).toContain('embedded glyph width 600');
  });

  it('detects DW default mismatch and simple Widths/MissingWidth mismatch within tolerance 2', () => {
    const cidDwMismatch = evaluateFontGlyphWidths({
      fontLabel: 'DWTest',
      location: 'font',
      declared: { kind: 'cid', dw: 1000, entries: [] },
      embeddedWidths: [0, 600],
      usedCodes: [1],
      resolveGlyphId: (code) => code,
    });
    expect(cidDwMismatch.some((v) => v.message.includes('embedded glyph width 600'))).toBe(true);

    const simple: PdfFontWidthDeclaration = {
      kind: 'simple',
      firstChar: 65,
      lastChar: 66,
      widths: [600, 700],
      missingWidth: 500,
    };
    expect(evaluateFontGlyphWidths({
      fontLabel: 'SimpleTest',
      location: 'font',
      declared: simple,
      embeddedWidths: [0, 600, 700, 500],
      usedCodes: [65, 66, 67],
      resolveGlyphId: (code) => code - 64,
    })).toEqual([]);
    expect(evaluateFontGlyphWidths({
      fontLabel: 'SimpleTest',
      location: 'font',
      declared: { ...simple, widths: [602, 700] },
      embeddedWidths: [0, 600, 700, 500],
      usedCodes: [65],
      resolveGlyphId: (code) => code - 64,
    })).toEqual([]);
    expect(evaluateFontGlyphWidths({
      fontLabel: 'SimpleTest',
      location: 'font',
      declared: { ...simple, widths: [603, 700] },
      embeddedWidths: [0, 600, 700, 500],
      usedCodes: [65],
      resolveGlyphId: (code) => code - 64,
    })).toHaveLength(1);
    expect(evaluateFontGlyphWidths({
      fontLabel: 'SimpleTest',
      location: 'font',
      declared: { ...simple, widths: [600, 700], missingWidth: 450 },
      embeddedWidths: [0, 600, 700, 500],
      usedCodes: [67],
      resolveGlyphId: (code) => code - 64,
    })).toHaveLength(1);
  });
});

describe('font-widths — walker integration (ISO 15930-7 §6.5.3)', () => {
  it('accepts pdf-lib/fontkit CIDFontType2 widths and detects mutated /W widths', async () => {
    const baseline = await makeEmbeddedFontDoc();
    expect(await fontSizeViolations(baseline)).toEqual([]);

    const mutated = await makeEmbeddedFontDoc((doc) => {
      const descendant = getFirstType0Descendant(doc);
      const w = descendant.lookup(PDFName.of('W'), PDFArray);
      let mutatedOne = false;
      for (let i = 0; i < w.size(); i += 1) {
        const item = w.lookup(i);
        if (item instanceof PDFArray && item.size() > 0) {
          const current = item.lookup(0);
          if (current instanceof PDFNumber) {
            item.set(0, PDFNumber.of(current.asNumber() + 50));
            mutatedOne = true;
            break;
          }
        }
      }
      expect(mutatedOne).toBe(true);
    });
    const violations = await fontSizeViolations(mutated);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]?.message).toContain('ISO 15930-7 §6.5.3');
  });

  it('detects removed /W falling back to default DW 1000', async () => {
    const doc = await makeEmbeddedFontDoc((loaded) => {
      getFirstType0Descendant(loaded).delete(PDFName.of('W'));
    });
    const violations = await fontSizeViolations(doc);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]?.message).toContain('declared width 1000');
  });

  it('validates simple TrueType /Widths against hmtx via encoding→GID mapping', async () => {
    const ttBytes = buildMinimalSimpleTrueTypeFont();
    expect(await fontSizeViolations(await buildSimpleTrueTypeDoc(ttBytes, [600, 700, 700]))).toEqual([]);
    const violations = await fontSizeViolations(await buildSimpleTrueTypeDoc(ttBytes, [650, 700, 700]));
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain('character code 65');
  });

  it('falls back to SFNT cmap glyph mapping for simple TrueType post format 3.0 fonts', async () => {
    const ttBytes = buildPost3SimpleTrueTypeFont();
    expect(await fontSizeViolations(await buildSimpleTrueTypeDoc(ttBytes, [600, 700, 700]))).toEqual([]);
    const violations = await fontSizeViolations(await buildSimpleTrueTypeDoc(ttBytes, [650, 700, 700]));
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain('character code 65');
  });
});
