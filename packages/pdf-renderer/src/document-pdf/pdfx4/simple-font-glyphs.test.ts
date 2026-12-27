import { describe, expect, it } from 'vitest';
import { parseCffSimpleGlyphNames } from './cff-parser.js';
import {
  extractSimpleFontGlyphs,
  mapGlyphNameToUnicodes,
  parseTrueTypeGlyphSummary,
  parseType1BuiltInEncoding,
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
  buildType1HeaderlessBinary,
  buildType1Pfa,
  buildType1Pfb,
  buildType1PrivatePlaintext,
  encryptType1Eexec,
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

  it('parses headerless raw-binary eexec Type 1 streams (CL-02)', () => {
    const names = parseType1GlyphNames(buildType1HeaderlessBinary(['.notdef', 'A', 'B']));
    expect(names).toBeDefined();
    expect([...(names ?? [])].sort()).toEqual(['.notdef', 'A', 'B']);
  });

  it('parses PFA hex eexec without cleartomark and ignores NUL whitespace (CL-05)', () => {
    const cipher = encryptType1Eexec(buildType1PrivatePlaintext(['.notdef', 'A', 'uni0042']));
    const hex = cipher.toString('hex');
    const withNul = `${hex.slice(0, 16)}\x00${hex.slice(16, 40)}\n\x00${hex.slice(40)}`;
    const pfa = Buffer.from(
      `%!PS-AdobeFont-1.0: TestFixture 001.000\ncurrentfile eexec\n${withNul}\n`,
      'latin1',
    );
    const names = parseType1GlyphNames(pfa);
    expect(names).toBeDefined();
    expect(names?.has('A')).toBe(true);
    expect(names?.has('uni0042')).toBe(true);
  });

  it('accepts |- as CharStrings end token and skips exactly one byte after RD (CL-03/CL-04)', () => {
    const pipeEnd = Buffer.from('/CharStrings 1 dict dup begin\n/A 2 RD \x8b\x0e |-\nend\n', 'latin1');
    expect([...(parseType1GlyphNames(pipeEnd) ?? [])]).toEqual(['A']);
    const barePipe = Buffer.from('/CharStrings 1 dict dup begin\n/A 2 RD \x8b\x0e |\nend\n', 'latin1');
    expect(parseType1GlyphNames(barePipe)).toBeUndefined();
    const crLfData = Buffer.from('/CharStrings 1 dict dup begin\n/A 2 RD\r\nAND', 'latin1');
    expect([...(parseType1GlyphNames(crLfData) ?? [])]).toEqual(['A']);
  });

  it('enforces AGL uppercase hex, leading-zero, and surrogate rules (CL-06/CL-13)', () => {
    expect(mapGlyphNameToUnicodes('uni0041')).toEqual([0x41]);
    expect(mapGlyphNameToUnicodes('u0041')).toEqual([0x41]);
    expect(mapGlyphNameToUnicodes('u1F600')).toEqual([0x1f600]);
    expect(mapGlyphNameToUnicodes('uni00e9')).toBeUndefined();
    expect(mapGlyphNameToUnicodes('u1f600')).toBeUndefined();
    expect(mapGlyphNameToUnicodes('u01F600')).toBeUndefined();
    expect(mapGlyphNameToUnicodes('u000041')).toBeUndefined();
    expect(mapGlyphNameToUnicodes('uniD800')).toBeUndefined();
    expect(mapGlyphNameToUnicodes('uD800')).toBeUndefined();
    expect(mapGlyphNameToUnicodes('uni0041D800')).toBeUndefined();
  });

  it('limits 0xF000 symbol fallback to (3,0) cmaps and scores (0,4) as full Unicode (CL-07/CL-13)', () => {
    const symbolFormat4 = buildCmapFormat4([{ cp: 0xf041, gid: 1 }]);
    const unicode31 = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(2) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 3, encodingId: 1, subtable: symbolFormat4 }]) },
    ]);
    expect(parseTrueTypeGlyphSummary(unicode31)?.hasEmbeddedGlyph?.('A')).toBe(false);

    const symbol30 = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(2) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 3, encodingId: 0, subtable: symbolFormat4 }]) },
    ]);
    expect(parseTrueTypeGlyphSummary(symbol30)?.hasEmbeddedGlyph?.('A')).toBe(true);

    const bmp = buildCmapFormat4([{ cp: 0x41, gid: 1 }]);
    const full = buildCmapFormat12([{ cp: 0x1f600, gid: 2 }]);
    const mixed = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(3) },
      { tag: 'post', data: buildPostFormat3() },
      {
        tag: 'cmap',
        data: buildCmapTable([
          { platformId: 3, encodingId: 1, subtable: bmp },
          { platformId: 0, encodingId: 4, subtable: full },
        ]),
      },
    ]);
    const mixedSummary = parseTrueTypeGlyphSummary(mixed);
    expect(mixedSummary?.hasEmbeddedGlyph?.('u1F600')).toBe(true);
    expect(mixedSummary?.hasEmbeddedGlyph?.('A')).toBe(false);
  });

  it('parses custom built-in Type 1 /Encoding and distinguishes StandardEncoding (CL-08)', () => {
    const custom = new Map<number, string>([
      [32, 'space'],
      [65, 'A'],
      [66, 'B'],
    ]);
    const pfb = buildType1Pfb(['.notdef', 'space', 'A', 'B'], { encoding: custom });
    const parsed = parseType1BuiltInEncoding(pfb);
    expect(parsed).toBeDefined();
    expect([...(parsed?.entries() ?? [])]).toEqual([
      [32, 'space'],
      [65, 'A'],
      [66, 'B'],
    ]);
    const summary = extractSimpleFontGlyphs({
      key: 'FontFile',
      fontSubtype: 'Type1',
      bytes: pfb,
    });
    expect(summary?.builtInEncoding?.get(65)).toBe('A');
    expect(summary?.builtInEncodingStandard).toBeUndefined();

    const standard = buildType1Pfb(['.notdef', 'A'], { encoding: 'StandardEncoding' });
    expect(parseType1BuiltInEncoding(standard)).toBeUndefined();
    const standardSummary = extractSimpleFontGlyphs({
      key: 'FontFile',
      fontSubtype: 'Type1',
      bytes: standard,
    });
    expect(standardSummary?.builtInEncoding).toBeUndefined();
    expect(standardSummary?.builtInEncodingStandard).toBe(true);
  });
});
