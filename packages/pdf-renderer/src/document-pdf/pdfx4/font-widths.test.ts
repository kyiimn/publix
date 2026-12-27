import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, cmyk } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {
  evaluateFontGlyphWidths,
  extractCffGlyphWidths,
  extractSfntGlyphWidths,
  parseCidWidthEntries,
  type PdfFontWidthDeclaration,
} from './font-widths.js';
import { lintPdfx4ArtworkDocument } from './lint-pdf-doc.js';
import {
  buildCmapFormat4,
  buildCmapTable,
  buildMaxpTable,
  buildPostFormat2,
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
  doc.registerFontkit(fontkit);
  const page = doc.addPage([100, 100]);
  const font = await doc.embedFont(FONT_BYTES, { subset: true, customName: 'ABCDEF+KMIBMyoungjo' });
  page.drawText('가', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
  if (onDoc === undefined) return doc;
  const saved = await doc.save({ useObjectStreams: false });
  const reloaded = await PDFDocument.load(saved);
  onDoc(reloaded);
  return reloaded;
};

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
    const buildDoc = async (widths: [number, number, number]): Promise<PDFDocument> => {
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

    expect(await fontSizeViolations(await buildDoc([600, 700, 700]))).toEqual([]);
    const violations = await fontSizeViolations(await buildDoc([650, 700, 700]));
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain('character code 65');
  });
});
