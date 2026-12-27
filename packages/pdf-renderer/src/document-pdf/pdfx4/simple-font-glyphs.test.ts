import { describe, expect, it } from 'vitest';
import { parseCffSimpleGlyphNames } from './cff-parser.js';
import {
  extractSimpleFontGlyphs,
  mapGlyphNameToUnicodes,
  parseTrueTypeGlyphSummary,
  parseType1GlyphNames,
  readTtfNonEmptyGlyphIds,
} from './simple-font-glyphs.js';
import {
  buildCffSimpleFont,
  buildCmapFormat0,
  buildCmapFormat12,
  buildCmapFormat4,
  buildCmapTable,
  buildLocaTables,
  buildMaxpTable,
  buildPostFormat2,
  buildPostFormat3,
  buildSfnt,
  buildType1Pfa,
  buildType1Pfb,
} from '../__test__/simple-font-fixtures.js';

describe('PX4-F4: embedded simple-font glyph extraction', () => {
  it('decrypts Type 1 eexec PFB/PFA CharStrings glyph names', () => {
    const pfbNames = parseType1GlyphNames(buildType1Pfb(['.notdef', 'A', 'B']));
    expect(pfbNames).toBeDefined();
    expect([...(pfbNames ?? [])].sort()).toEqual(['.notdef', 'A', 'B']);
    expect(pfbNames?.has('C')).toBe(false);

    const pfaNames = parseType1GlyphNames(buildType1Pfa(['.notdef', 'A', 'uni0042']));
    expect(pfaNames).toBeDefined();
    expect(pfaNames?.has('uni0042')).toBe(true);
    expect(pfaNames?.has('B')).toBe(false);
  });

  it('rejects corrupt Type 1 eexec/CharStrings without silent pass', () => {
    expect(parseType1GlyphNames(Buffer.from('%!PS-AdobeFont-1.0: Broken\ncurrentfile eexec\nzzzz\ncleartomark\n', 'latin1'))).toBeUndefined();
    const pfb = buildType1Pfb(['.notdef', 'A']);
    // Corrupt the PFB segment length header.
    const broken = Buffer.from(pfb);
    broken.writeUInt32LE(0xfffffff0, 2);
    expect(parseType1GlyphNames(broken)).toBeUndefined();
  });

  it('parses CFF simple glyph names for custom charset formats 0/1/2 and String INDEX', () => {
    for (const charset of ['format0', 'format1', 'format2'] as const) {
      const names = parseCffSimpleGlyphNames(buildCffSimpleFont({
        glyphNames: ['.notdef', 'A', 'MyCustom'],
        charset,
      }));
      expect(names).toBeDefined();
      expect([...(names ?? [])].sort()).toEqual(['.notdef', 'A', 'MyCustom']);
    }
  });

  it('parses CFF predefined charsets 0/1/2 (ISOAdobe, Expert, ExpertSubset)', () => {
    const iso = parseCffSimpleGlyphNames(buildCffSimpleFont({
      glyphNames: ['x', 'y', 'z'],
      charset: 'predefined0',
    }));
    expect([...(iso ?? [])]).toEqual(['.notdef', 'space', 'exclam']);
    const expert = parseCffSimpleGlyphNames(buildCffSimpleFont({
      glyphNames: ['x', 'y', 'z'],
      charset: 'predefined1',
    }));
    expect([...(expert ?? [])]).toEqual(['.notdef', 'space', 'exclamsmall']);
    const expertSubset = parseCffSimpleGlyphNames(buildCffSimpleFont({
      glyphNames: ['x', 'y', 'z'],
      charset: 'predefined2',
    }));
    expect([...(expertSubset ?? [])]).toEqual(['.notdef', 'space', 'dollaroldstyle']);
    expect(parseCffSimpleGlyphNames(new Uint8Array([1, 0, 4, 1, 0, 0]))).toBeUndefined();
  });

  it('parses TrueType post 2.0 standard and custom glyph names', () => {
    const tables = [
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'post', data: buildPostFormat2(['.notdef', 'A', 'space', 'MyGlyph']) },
    ];
    const summary = parseTrueTypeGlyphSummary(buildSfnt(tables));
    expect(summary?.glyphNames).toBeDefined();
    expect([...(summary?.glyphNames ?? [])].sort()).toEqual(['.notdef', 'A', 'MyGlyph', 'space']);
    expect(summary?.hasEmbeddedGlyph).toBeUndefined();
  });

  it('parses TrueType post 3.0 cmap (3,1)/(3,10)/(1,0) via AGL mapping', () => {
    const format4 = buildCmapFormat4([
      { cp: 0x41, gid: 1 },
      { cp: 0xe9, gid: 2 },
      { cp: 0x2603, gid: 3 },
    ]);
    const font31 = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 3, encodingId: 1, subtable: format4 }]) },
    ]);
    const summary31 = parseTrueTypeGlyphSummary(font31);
    expect(summary31?.glyphNames).toBeUndefined();
    expect(summary31?.hasEmbeddedGlyph?.('A')).toBe(true);
    expect(summary31?.hasEmbeddedGlyph?.('eacute')).toBe(true);
    expect(summary31?.hasEmbeddedGlyph?.('uni2603')).toBe(true);
    expect(summary31?.hasEmbeddedGlyph?.('u2603')).toBe(true);
    expect(summary31?.hasEmbeddedGlyph?.('B')).toBe(false);
    expect(summary31?.hasEmbeddedGlyph?.('Eacute')).toBe(false);

    const format12 = buildCmapFormat12([
      { cp: 0x41, gid: 1 },
      { cp: 0x1f600, gid: 2 },
    ]);
    const font310 = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(3) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 3, encodingId: 10, subtable: format12 }]) },
    ]);
    const summary310 = parseTrueTypeGlyphSummary(font310);
    expect(summary310?.hasEmbeddedGlyph?.('A')).toBe(true);
    expect(summary310?.hasEmbeddedGlyph?.('u1F600')).toBe(true);
    expect(summary310?.hasEmbeddedGlyph?.('B')).toBe(false);

    const format0 = buildCmapFormat0([{ cp: 0x41, gid: 1 }, { cp: 0x80, gid: 2 }]);
    const font10 = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(3) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 1, encodingId: 0, subtable: format0 }]) },
    ]);
    const summary10 = parseTrueTypeGlyphSummary(font10);
    expect(summary10?.hasEmbeddedGlyph?.('A')).toBe(true);
    expect(summary10?.hasEmbeddedGlyph?.('Adieresis')).toBe(true);
    expect(summary10?.hasEmbeddedGlyph?.('B')).toBe(false);
  });

  it('reads non-empty TrueType glyph IDs from head/loca and dispatches Type1 CFF', () => {
    const font = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 3, encodingId: 1, subtable: buildCmapFormat4([{ cp: 0x41, gid: 1 }]) }]) },
      ...buildLocaTables(4, new Set([1, 3])),
    ]);
    const nonEmpty = readTtfNonEmptyGlyphIds(font);
    expect([...(nonEmpty ?? [])].sort((a, b) => a - b)).toEqual([1, 3]);

    const cffNames = extractSimpleFontGlyphs({
      key: 'FontFile3',
      fontSubtype: 'Type1',
      fontFile3Subtype: 'Type1C',
      bytes: buildCffSimpleFont({ glyphNames: ['.notdef', 'A'], charset: 'format0' }),
    });
    expect(cffNames?.glyphNames?.has('A')).toBe(true);
  });

  it('maps AGL names with uniXXXX/uXXXXX rules and suffix stripping', () => {
    expect(mapGlyphNameToUnicodes('A')).toEqual([0x41]);
    expect(mapGlyphNameToUnicodes('A.alt')).toEqual([0x41]);
    expect(mapGlyphNameToUnicodes('uni0041')).toEqual([0x41]);
    expect(mapGlyphNameToUnicodes('u1F600')).toEqual([0x1f600]);
    expect(mapGlyphNameToUnicodes('f_i')).toEqual([0x66, 0x69]);
    expect(mapGlyphNameToUnicodes('unknownGlyphName')).toBeUndefined();
  });
});
