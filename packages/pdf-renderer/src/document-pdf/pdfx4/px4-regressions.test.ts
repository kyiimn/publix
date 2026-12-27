import { describe, expect, it } from 'vitest';
import { readContentOperations } from '../pdf-content-reader.js';
import { walkPdfDocument, type PdfNodeReader, type WalkPdfResult } from '../pdf-resource-walker.js';
import { parseCffFont } from './cff-parser.js';
import {
  ALLOWED_STREAM_FILTERS,
  ISO_PDFX4_STREAM_FILTERS,
  checkTextGlyphBytes,
  evaluateExtGState,
  evaluateOcProperties,
  type ResolvedFont,
  type RuleNode,
} from './rules.js';
import { buildPdfx4XmpMetadata } from './xmp-metadata.js';
import {
  buildCidSet,
  buildCffSimpleFont,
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

/** Builds a minimal valid CID-keyed CFF buffer for unit testing {@link parseCffFont}. */
const buildMinimalCidCff = (charsetFormat: 0 | 1 | 2): Uint8Array => {
  const header = [1, 0, 4, 1]; // major=1, minor=0, hdrSize=4, offSize=1
  // Name INDEX: 1 item "F"
  const nameIndex = [0, 1, 1, 1, 2, 0x46]; // len=6, ends at 10

  // Top DICT payload:
  //   ROS (12 30): 0 0 0
  //   charset (15): placeholder
  //   CharStrings (17): placeholder
  // Use 5-byte integer encoding (29 + uint32 BE) for fixed-size offsets.
  const encodeInt4 = (n: number): number[] => [
    29,
    (n >>> 24) & 0xff,
    (n >>> 16) & 0xff,
    (n >>> 8) & 0xff,
    n & 0xff,
  ];
  // Fixed top dict length: 3 (ROS args) + 2 (ROS op) + 6 (charset) + 6 (CharStrings) = 17 bytes
  const topDictLen = 17;
  // Top DICT INDEX: count(2) + offSize(1) + 2*off(1) + data(17) = 22 bytes
  const charStringsOffset = 4 + nameIndex.length + 22;
  // CharStrings INDEX: 4 glyphs (GID 0..3), each 1 byte (0x0e = endchar)
  const charStringsIndex = [0, 4, 1, 1, 2, 3, 4, 5, 0x0e, 0x0e, 0x0e, 0x0e];
  const charsetOffset = charStringsOffset + charStringsIndex.length;

  const topDictData = [
    139, 139, 139, 12, 30, // ROS 0 0 0
    ...encodeInt4(charsetOffset), 15, // charset
    ...encodeInt4(charStringsOffset), 17, // CharStrings
  ];
  const topDictIndex = [0, 1, 1, 1, 1 + topDictLen, ...topDictData];

  // Charset for 3 non-zero glyphs (nGlyphs = 4 => 3 entries)
  let charset: number[];
  if (charsetFormat === 0) {
    charset = [0, 0, 1, 0, 2, 0, 5]; // CIDs 1, 2, 5
  } else if (charsetFormat === 1) {
    charset = [1, 0, 1, 1, 0, 5, 0]; // range 1..2, range 5..5
  } else {
    charset = [2, 0, 1, 0, 1, 0, 5, 0, 0]; // range 1..2, range 5..5
  }

  return new Uint8Array([...header, ...nameIndex, ...topDictIndex, ...charStringsIndex, ...charset]);
};

describe('PX4 regressions (PX4-04 ~ PX4-12)', () => {
  describe('PX4-04: evaluateOcProperties', () => {
    it('accepts valid OCGs and /D configuration', () => {
      const violations = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs: [
          { refKey: '10:0', typeName: 'OCG', name: 'Artwork' },
          { refKey: '11:0', typeName: 'OCG', name: 'Guides' },
        ],
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          name: 'Default',
          baseState: 'Unchanged',
          onRefs: ['10:0'],
          offRefs: ['11:0'],
        },
        configs: [
          {
            location: 'Catalog/OCProperties/Configs[0]',
            isDefault: false,
            name: 'Print View',
            onRefs: ['10:0'],
            offRefs: [],
          },
        ],
      });
      expect(violations).toEqual([]);
    });

    it('rejects missing /Name, duplicate /Name, /AS (including /Print), /Order omissions, /ON+/OFF overlap, and /BaseState /Unchanged omission', () => {
      const baseOcgs = [
        { refKey: '10:0', typeName: 'OCG', name: '' },
        { refKey: '11:0', typeName: 'OCG', name: 'Layer 2' },
      ];
      const violations = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs: baseOcgs,
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          name: 'Shared',
          baseState: 'Unchanged',
          onRefs: ['10:0'],
          offRefs: ['10:0'],
          orderEntryCount: 1,
          orderRefs: ['10:0'],
          hasAsKey: true,
          asEvents: [{ event: 'Print' }],
        },
        configs: [
          {
            location: 'Catalog/OCProperties/Configs[0]',
            isDefault: false,
            name: 'Shared',
            onRefs: ['10:0'],
            offRefs: [],
          },
        ],
      });
      const messages = violations.filter((v) => v.ruleId === 'R-OCG-CONFIG').map((v) => v.message);
      expect(messages.some((m) => m.includes('non-empty /Name'))).toBe(true);
      expect(messages.some((m) => m.includes('Duplicate OCProperties configuration /Name'))).toBe(true);
      expect(messages.some((m) => m.includes('must not contain /AS'))).toBe(true);
      expect(messages.some((m) => m.includes('/Order must reference all OCGs'))).toBe(true);
      expect(messages.some((m) => m.includes('/ON and /OFF'))).toBe(true);
      expect(messages.some((m) => m.includes('/BaseState is /Unchanged'))).toBe(true);
    });

    it('requires /Name on /D, forbids empty /AS, and validates /Order completeness/omission rules', () => {
      const ocgs = [
        { refKey: '10:0', typeName: 'OCG', name: 'Layer 1' },
        { refKey: '11:0', typeName: 'OCG', name: 'Layer 2' },
      ];
      const missingName = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs,
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          onRefs: [],
          offRefs: [],
        },
      });
      expect(missingName.some((v) => v.message.includes('non-empty /Name'))).toBe(true);

      const emptyAs = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs,
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          name: 'Default',
          onRefs: [],
          offRefs: [],
          hasAsKey: true,
        },
      });
      expect(emptyAs.some((v) => v.message.includes('must not contain /AS'))).toBe(true);

      const partialOrder = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs,
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          name: 'Default',
          onRefs: [],
          offRefs: [],
          orderEntryCount: 1,
          orderRefs: ['10:0'],
        },
      });
      expect(partialOrder.some((v) => v.message.includes('/Order must reference all OCGs'))).toBe(true);

      const omittedOrder = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs,
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          name: 'Default',
          onRefs: [],
          offRefs: [],
        },
      });
      expect(omittedOrder).toEqual([]);

      const emptyOrder = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs,
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          name: 'Default',
          onRefs: [],
          offRefs: [],
          orderEntryCount: 0,
        },
      });
      expect(emptyOrder).toEqual([]);

      const nestedOrder = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs,
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          name: 'Default',
          onRefs: [],
          offRefs: [],
          orderEntryCount: 2,
          orderRefs: ['10:0', '11:0'],
        },
      });
      expect(nestedOrder).toEqual([]);
    });
  });

  describe('PX4-05: parseCffFont', () => {
    it.each([0, 1, 2] as const)('parses CID-keyed CFF charset format %d', (fmt) => {
      const parsed = parseCffFont(buildMinimalCidCff(fmt));
      expect(parsed).toBeDefined();
      expect(parsed?.isCidKeyed).toBe(true);
      expect(parsed?.nGlyphs).toBe(4);
      expect([...(parsed?.validCids ?? [])].sort((a, b) => a - b)).toEqual([1, 2, 5]);
    });

    it('returns undefined for truncated/corrupt CFF bytes', () => {
      expect(parseCffFont(new Uint8Array([1, 0]))).toBeUndefined();
      expect(parseCffFont(new Uint8Array([2, 0, 4, 1, 0, 0]))).toBeUndefined();
    });
  });

  describe('PX4-06 & PX4-07: ExtGState /SMask, /ca, /CA, /AIS, /TK', () => {
    it('accepts valid /SMask /Alpha and /ca /CA /AIS /TK', () => {
      const violations = evaluateExtGState(
        {
          kind: 'dict',
          entries: new Map([
            ['ca', { kind: 'number', value: 0.5 }],
            ['CA', { kind: 'number', value: 1 }],
            ['AIS', { kind: 'boolean', value: false }],
            ['TK', { kind: 'boolean', value: true }],
            ['SMask', {
              kind: 'dict',
              entries: new Map([
                ['Type', { kind: 'name', value: 'Mask' }],
                ['S', { kind: 'name', value: 'Alpha' }],
                ['G', { kind: 'dict', entries: new Map() }],
              ]),
            }],
          ]),
        },
        'GS1',
      );
      expect(violations).toEqual([]);
    });
  });

  describe('PX4-09: JPXDecode and content stream operand underflow guard', () => {
    it('separates ISO-permitted JPXDecode from v1 ALLOWED_STREAM_FILTERS', () => {
      expect(ALLOWED_STREAM_FILTERS.has('JPXDecode')).toBe(false);
      expect(ISO_PDFX4_STREAM_FILTERS.has('JPXDecode')).toBe(true);
    });

    it('rejects stack underflow on core graphics operators', () => {
      expect(() => readContentOperations(Buffer.from('1 0 0 cm'))).toThrow(/requires at least 6/);
      expect(() => readContentOperations(Buffer.from('10 m'))).toThrow(/requires at least 2/);
    });
  });

  describe('PX4-11: xmpMM:InstanceID', () => {
    it('emits xmpMM:InstanceID matching documentId or explicit instanceId', () => {
      const docId = '11111111-1111-4111-8111-111111111111';
      const instId = '22222222-2222-4222-8222-222222222222';
      const xml = buildPdfx4XmpMetadata({
        title: 'Test',
        producer: 'publix',
        creatorTool: 'publix',
        documentId: docId,
        instanceId: instId,
        createdAt: new Date('2026-12-27T00:00:00Z'),
      }).toString('utf8');
      expect(xml).toContain(`<xmpMM:DocumentID>uuid:${docId}</xmpMM:DocumentID>`);
      expect(xml).toContain(`<xmpMM:InstanceID>uuid:${instId}</xmpMM:InstanceID>`);
    });

    it('rejects an invalid instanceId UUID including XML injection attempts', () => {
      expect(() => buildPdfx4XmpMetadata({
        title: 'Test',
        producer: 'publix',
        creatorTool: 'publix',
        documentId: '11111111-1111-4111-8111-111111111111',
        instanceId: 'bad</xmpMM:InstanceID>',
        createdAt: new Date('2026-12-27T00:00:00Z'),
      })).toThrow(/instanceId must be a 36-character UUID/);
    });
  });
});

const rName = (value: string): RuleNode => ({ kind: 'name', value });
const rNum = (value: number): RuleNode => ({ kind: 'number', value });
const rDict = (entries: Record<string, RuleNode>): RuleNode => ({
  kind: 'dict',
  entries: new Map(Object.entries(entries)),
});
const rArr = (items: RuleNode[]): RuleNode => ({ kind: 'array', items });
const rRef = (id: string): RuleNode => ({ kind: 'ref', id });
const rStr = (value: string): RuleNode => ({ kind: 'string', bytes: Buffer.from(value, 'latin1') });
const rStream = (
  entries: Record<string, RuleNode>,
  decodedBytes?: Buffer,
): Extract<RuleNode, { kind: 'stream' }> => ({
  kind: 'stream',
  entries: new Map(Object.entries(entries)),
  ...(decodedBytes !== undefined && { decodedBytes }),
});

type NodeStore = Map<string, RuleNode>;

const makeNodeReader = (objects: NodeStore): PdfNodeReader => ({
  resolve: async (node) => {
    if (node.kind !== 'ref') return node;
    return objects.get(node.id) ?? { kind: 'null', danglingRef: true };
  },
  decodeStream: async (node) => {
    if (node.kind !== 'stream') throw new Error('not a stream');
    return node.decodedBytes ?? Buffer.alloc(0);
  },
});

const buildWalkerCatalog = (
  objects: NodeStore,
  pages: Array<{ entries: Record<string, RuleNode>; resources?: RuleNode }>,
  options: { pagesEntries?: Record<string, RuleNode>; catalogEntries?: Record<string, RuleNode> } = {},
): RuleNode => {
  const pageRefs = pages.map((page, index) => {
    const pageNum = 100 + index;
    objects.set(`${pageNum} 0 R`, rDict({
      ...page.entries,
      ...(page.resources !== undefined && { Resources: page.resources }),
    }));
    return rRef(`${pageNum} 0 R`);
  });
  objects.set('2 0 R', rDict({
    Type: rName('Pages'),
    Kids: rArr(pageRefs),
    Count: rNum(pageRefs.length),
    ...(options.pagesEntries ?? {}),
  }));
  return rDict({
    Type: rName('Catalog'),
    Pages: rRef('2 0 R'),
    ...(options.catalogEntries ?? {}),
  });
};

const ocgDict = (name: string): RuleNode => rDict({
  Type: rName('OCG'),
  Name: rStr(name),
});

const MINIMAL_CID_CFF = Buffer.from(buildMinimalCidCff(0));

type Type0WalkerCase = {
  baseFont: string;
  encoding: RuleNode;
  encodingStream?: Buffer;
  descendantSubtype: 'CIDFontType0' | 'CIDFontType2';
  fontFileKey: 'FontFile2' | 'FontFile3';
  fontFileSubtype?: string;
  fontFile: Buffer;
  content: string;
  cidSystemInfo?: RuleNode;
  cidToGid?: RuleNode;
  cidSet?: Buffer;
};

const walkType0Font = async (params: Type0WalkerCase): Promise<WalkPdfResult> => {
  const objects: NodeStore = new Map();
  objects.set('30 0 R', rStream({
    ...(params.fontFileSubtype !== undefined && { Subtype: rName(params.fontFileSubtype) }),
  }, params.fontFile));
  if (params.encodingStream !== undefined) {
    objects.set('36 0 R', rStream({}, params.encodingStream));
  }
  if (params.cidSet !== undefined) {
    objects.set('37 0 R', rStream({}, params.cidSet));
  }
  objects.set('31 0 R', rDict({
    Type: rName('FontDescriptor'),
    FontName: rName(params.baseFont),
    Flags: rNum(4),
    [params.fontFileKey]: rRef('30 0 R'),
    ...(params.cidSet !== undefined && { CIDSet: rRef('37 0 R') }),
  }));
  objects.set('32 0 R', rDict({
    Type: rName('Font'),
    Subtype: rName(params.descendantSubtype),
    BaseFont: rName(params.baseFont),
    ...(params.cidSystemInfo !== undefined && { CIDSystemInfo: params.cidSystemInfo }),
    ...(params.cidToGid !== undefined && { CIDToGIDMap: params.cidToGid }),
    FontDescriptor: rRef('31 0 R'),
  }));
  objects.set('33 0 R', rDict({
    Type: rName('Font'),
    Subtype: rName('Type0'),
    BaseFont: rName(params.baseFont),
    Encoding: params.encoding,
    DescendantFonts: rArr([rRef('32 0 R')]),
  }));
  objects.set('38 0 R', rStream({}, Buffer.from(`BT /F1 12 Tf ${params.content} ET`, 'latin1')));
  const catalog = buildWalkerCatalog(objects, [{
    entries: { Type: rName('Page'), Contents: rRef('38 0 R') },
    resources: rDict({ Font: rDict({ F1: rRef('33 0 R') }) }),
  }]);
  return walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
};

type SimpleFontWalkerCase = {
  baseFont: string;
  fontSubtype: 'Type1' | 'TrueType';
  fontFileKey: 'FontFile' | 'FontFile2' | 'FontFile3';
  fontFile3Subtype?: string;
  fontFile: Buffer;
  flags: number;
  encoding?: RuleNode;
  content: string;
};

const walkSimpleFont = async (params: SimpleFontWalkerCase): Promise<WalkPdfResult> => {
  const objects: NodeStore = new Map();
  objects.set('42 0 R', rStream({
    ...(params.fontFile3Subtype !== undefined && { Subtype: rName(params.fontFile3Subtype) }),
  }, params.fontFile));
  objects.set('41 0 R', rDict({
    Type: rName('FontDescriptor'),
    FontName: rName(params.baseFont),
    Flags: rNum(params.flags),
    [params.fontFileKey]: rRef('42 0 R'),
  }));
  objects.set('43 0 R', rDict({
    Type: rName('Font'),
    Subtype: rName(params.fontSubtype),
    BaseFont: rName(params.baseFont),
    ...(params.encoding !== undefined && { Encoding: params.encoding }),
    FontDescriptor: rRef('41 0 R'),
  }));
  objects.set('44 0 R', rStream({}, Buffer.from(`BT /F1 12 Tf ${params.content} ET`, 'latin1')));
  const catalog = buildWalkerCatalog(objects, [{
    entries: { Type: rName('Page'), Contents: rRef('44 0 R') },
    resources: rDict({ Font: rDict({ F1: rRef('43 0 R') }) }),
  }]);
  return walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
};

const ocViolations = (result: WalkPdfResult) =>
  result.violations.filter((v) => v.ruleId === 'R-OCG-CONFIG');

describe('PX4-F2: Optional content global reference validation', () => {
  it('validates /D /Name, /AS prohibition, duplicate /Name, and /Order completeness from PDF dictionaries (WP-01)', async () => {
    const buildWithConfig = async (
      configEntries: Record<string, RuleNode>,
      configs?: RuleNode,
    ): Promise<WalkPdfResult> => {
      const objects: NodeStore = new Map();
      objects.set('10 0 R', ocgDict('Layer 1'));
      objects.set('11 0 R', ocgDict('Layer 2'));
      const catalog = buildWalkerCatalog(objects, [{
        entries: { Type: rName('Page') },
        resources: rDict({}),
      }], {
        catalogEntries: {
          OCProperties: rDict({
            OCGs: rArr([rRef('10 0 R'), rRef('11 0 R')]),
            D: rDict(configEntries),
            ...(configs !== undefined && { Configs: configs }),
          }),
        },
      });
      return walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    };

    const missingName = await buildWithConfig({ ON: rArr([rRef('10 0 R')]) });
    expect(ocViolations(missingName).some((v) => v.objectRef === 'Catalog/OCProperties/D' && v.message.includes('/Name'))).toBe(true);

    const emptyAs = await buildWithConfig({ Name: rStr('Default'), AS: rArr([]) });
    expect(ocViolations(emptyAs).some((v) => v.objectRef === 'Catalog/OCProperties/D' && v.message.includes('/AS'))).toBe(true);

    const duplicateName = await buildWithConfig(
      { Name: rStr('Same') },
      rArr([rDict({ Name: rStr('Same') })]),
    );
    expect(ocViolations(duplicateName).some((v) => v.message.includes('Duplicate OCProperties configuration /Name "Same"'))).toBe(true);

    const partialOrder = await buildWithConfig({
      Name: rStr('Default'),
      Order: rArr([rRef('10 0 R')]),
    });
    expect(ocViolations(partialOrder).some((v) => v.message.includes('missing OCG 11 0 R'))).toBe(true);

    const nestedOrder = await buildWithConfig({
      Name: rStr('Default'),
      Order: rArr([rRef('10 0 R'), rArr([rStr('Sub'), rRef('11 0 R')])]),
    });
    expect(ocViolations(nestedOrder)).toEqual([]);

    const emptyOrder = await buildWithConfig({ Name: rStr('Default'), Order: rArr([]) });
    expect(ocViolations(emptyOrder)).toEqual([]);
  });

  it('rejects unregistered OCG refs across /OCProperties configs, XObjects, patterns, SMask groups, annotations, and BDC /OC', async () => {
    const objects: NodeStore = new Map();
    objects.set('10 0 R', ocgDict('Registered'));
    for (const id of ['90', '92', '93', '94', '95', '96', '97', '98', '99']) {
      objects.set(`${id} 0 R`, ocgDict(`Unregistered ${id}`));
    }
    objects.set('25 0 R', rDict({
      Type: rName('OCMD'),
      OCGs: rArr([rRef('90 0 R')]),
      VE: rArr([rName('And'), rRef('10 0 R'), rArr([rName('Not'), rRef('92 0 R')])]),
    }));
    objects.set('20 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Image'),
      Width: rNum(1),
      Height: rNum(1),
      BitsPerComponent: rNum(8),
      ColorSpace: rName('DeviceCMYK'),
      OC: rRef('93 0 R'),
    }, Buffer.from([0, 0, 0, 0])));
    objects.set('21 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      OC: rRef('93 0 R'),
    }, Buffer.from('q Q', 'latin1')));
    objects.set('22 0 R', rStream({
      Type: rName('Pattern'),
      PatternType: rNum(1),
      PaintType: rNum(1),
      TilingType: rNum(1),
      BBox: rArr([rNum(0), rNum(0), rNum(10), rNum(10)]),
      XStep: rNum(10),
      YStep: rNum(10),
      OC: rRef('93 0 R'),
    }, Buffer.from('q Q', 'latin1')));
    objects.set('24 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Resources: rDict({}),
    }, Buffer.from('q Q', 'latin1')));
    objects.set('23 0 R', rDict({
      Type: rName('Annot'),
      Subtype: rName('PrinterMark'),
      AP: rDict({ N: rRef('24 0 R') }),
      OC: rRef('93 0 R'),
    }));
    objects.set('26 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Group: rDict({ S: rName('Transparency'), CS: rName('DeviceGray') }),
      OC: rRef('93 0 R'),
    }, Buffer.from('q Q', 'latin1')));
    objects.set('27 0 R', rDict({
      SMask: rDict({ Type: rName('Mask'), S: rName('Alpha'), G: rRef('26 0 R') }),
    }));
    objects.set('30 0 R', rStream({}, Buffer.from('/OC /MC0 BDC /OC /Missing BDC EMC EMC', 'latin1')));

    const ocProperties = rDict({
      OCGs: rArr([rRef('10 0 R')]),
      D: rDict({
        ON: rArr([rRef('10 0 R')]),
        OFF: rArr([rRef('94 0 R')]),
        Locked: rArr([rRef('95 0 R')]),
        RBGroups: rArr([rArr([rRef('96 0 R')])]),
        Order: rArr([rStr('Label'), rArr([rRef('97 0 R')])]),
        AS: rArr([rDict({
          Event: rName('Print'),
          Category: rArr([rName('Print')]),
          OCGs: rArr([rRef('98 0 R')]),
        })]),
      }),
      Configs: rArr([rDict({
        Name: rStr('Alt'),
        BaseState: rName('ON'),
        OFF: rArr([rRef('99 0 R')]),
      })]),
    });
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('23 0 R')]), Contents: rRef('30 0 R') },
      resources: rDict({
        XObject: rDict({ Img: rRef('20 0 R'), Form1: rRef('21 0 R') }),
        Pattern: rDict({ P1: rRef('22 0 R') }),
        ExtGState: rDict({ GS1: rRef('27 0 R') }),
        Properties: rDict({ MC0: rRef('25 0 R') }),
      }),
    }], { catalogEntries: { OCProperties: ocProperties } });

    const result = await walkPdfDocument(catalog, makeNodeReader(objects), {
      mode: 'final',
      allowNonPrintingAnnots: true,
    });
    const configViolations = ocViolations(result);
    for (const refKey of ['94 0 R', '95 0 R', '96 0 R', '97 0 R', '98 0 R', '99 0 R']) {
      expect(configViolations.some((v) => v.objectRef === 'Catalog/OCProperties/D' || v.objectRef === 'Catalog/OCProperties/Configs[0]')
        && configViolations.some((v) => v.message.includes(refKey))).toBe(true);
    }
    expect(configViolations.some((v) => v.objectRef?.includes('/OCMD/OCGs') && v.message.includes('90 0 R'))).toBe(true);
    expect(configViolations.some((v) => v.objectRef?.includes('/OCMD/VE') && v.message.includes('92 0 R'))).toBe(true);
    expect(configViolations.some((v) => v.objectRef?.includes('/Properties/Missing'))).toBe(true);
    const oc93Locations = configViolations
      .filter((v) => v.message.includes('93 0 R'))
      .map((v) => v.objectRef ?? '');
    expect(oc93Locations.some((loc) => loc.includes('/XObject/Img/OC'))).toBe(true);
    expect(oc93Locations.some((loc) => loc.includes('/XObject/Form1/OC'))).toBe(true);
    expect(oc93Locations.some((loc) => loc.includes('/Pattern/P1/OC'))).toBe(true);
    expect(oc93Locations.some((loc) => loc.includes('/Annots[0]/OC'))).toBe(true);
    expect(oc93Locations.some((loc) => loc.includes('SMask/G/OC') || loc.includes('/ExtGState/GS1/SMask/G/OC'))).toBe(true);
  });

  it('accepts registered OCGs/OCMDs/VE, BDC /Properties, XObject and Form /OC references', async () => {
    const objects: NodeStore = new Map();
    objects.set('10 0 R', ocgDict('Art'));
    objects.set('11 0 R', ocgDict('Guides'));
    objects.set('20 0 R', rDict({
      Type: rName('OCMD'),
      OCGs: rArr([rRef('10 0 R'), rRef('11 0 R')]),
      VE: rArr([rName('And'), rRef('10 0 R'), rArr([rName('Or'), rRef('11 0 R'), rArr([rName('Not'), rRef('10 0 R')])])]),
    }));
    objects.set('21 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Image'),
      Width: rNum(1),
      Height: rNum(1),
      BitsPerComponent: rNum(8),
      ColorSpace: rName('DeviceCMYK'),
      OC: rRef('10 0 R'),
    }, Buffer.from([0, 0, 0, 0])));
    objects.set('22 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      OC: rRef('11 0 R'),
      Resources: rDict({}),
    }, Buffer.from('q Q', 'latin1')));
    objects.set('23 0 R', rStream({}, Buffer.from('/OC /MC0 BDC EMC', 'latin1')));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page'), Contents: rRef('23 0 R') },
      resources: rDict({
        XObject: rDict({ Img: rRef('21 0 R'), Form1: rRef('22 0 R') }),
        Properties: rDict({ MC0: rRef('20 0 R') }),
      }),
    }], {
      catalogEntries: {
        OCProperties: rDict({
          OCGs: rArr([rRef('10 0 R'), rRef('11 0 R')]),
          D: rDict({ Name: rStr('Default'), ON: rArr([rRef('10 0 R'), rRef('11 0 R')]) }),
        }),
      },
    });
    const result = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    expect(ocViolations(result)).toEqual([]);
  });

  it('reports R-OCG-CONFIG when /OC is used without Catalog /OCProperties', async () => {
    const objects: NodeStore = new Map();
    objects.set('20 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Image'),
      Width: rNum(1),
      Height: rNum(1),
      ColorSpace: rName('DeviceCMYK'),
      OC: rRef('10 0 R'),
    }, Buffer.from([0, 0, 0, 0])));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page') },
      resources: rDict({ XObject: rDict({ Img: rRef('20 0 R') }) }),
    }]);
    const result = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    expect(ocViolations(result).some((v) => v.message.includes('without Catalog /OCProperties') || v.message.includes('Catalog /OCProperties is missing'))).toBe(true);
  });

  it('ignores null OCMD /OCGs entries and rejects inline Catalog OCG dictionaries (CL-09)', async () => {
    const objects: NodeStore = new Map();
    objects.set('10 0 R', ocgDict('Art'));
    objects.set('20 0 R', rDict({
      Type: rName('OCMD'),
      OCGs: rArr([rRef('10 0 R'), { kind: 'null' }]),
    }));
    objects.set('30 0 R', rStream({}, Buffer.from('/OC /MC0 BDC EMC', 'latin1')));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page'), Contents: rRef('30 0 R') },
      resources: rDict({ Properties: rDict({ MC0: rRef('20 0 R') }) }),
    }], {
      catalogEntries: {
        OCProperties: rDict({
          OCGs: rArr([rRef('10 0 R')]),
          D: rDict({ Name: rStr('Default'), ON: rArr([rRef('10 0 R')]) }),
        }),
      },
    });
    const result = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    expect(ocViolations(result)).toEqual([]);

    const inlineObjects: NodeStore = new Map();
    const inlineCatalog = buildWalkerCatalog(inlineObjects, [{
      entries: { Type: rName('Page') },
      resources: rDict({}),
    }], {
      catalogEntries: {
        OCProperties: rDict({
          OCGs: rArr([rDict({ Type: rName('OCG'), Name: rStr('Inline') })]),
          D: rDict({ Name: rStr('Default'), ON: rArr([]) }),
        }),
      },
    });
    const inlineResult = await walkPdfDocument(inlineCatalog, makeNodeReader(inlineObjects), { mode: 'final' });
    expect(inlineResult.violations.some((v) =>
      v.ruleId === 'R-OCG-CONFIG'
      && v.objectRef === 'Catalog/OCProperties/OCGs[0]'
      && v.message.includes('indirect OCG reference')
    )).toBe(true);
  });
});

describe('PX4-F3: /CIDSet bidirectional and text-use consistency', () => {
  const identity = rName('Identity');
  const koreaSystemInfo = rDict({
    Registry: rStr('Adobe'),
    Ordering: rStr('Identity'),
    Supplement: rNum(0),
  });

  it('CIDFontType0 accepts exact/omitted CIDSet and rejects missing bits, extra CIDs, and omitted font CIDs', async () => {
    const exact = await walkType0Font({
      baseFont: 'AAAAAA+CidCff',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaSystemInfo,
      cidSet: buildCidSet([1, 2, 5]),
      content: '<0001> Tj',
    });
    expect(exact.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);

    const omitted = await walkType0Font({
      baseFont: 'AAAAAA+CidCff',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaSystemInfo,
      content: '<0001> Tj',
    });
    expect(omitted.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);

    const missingUsedBit = await walkType0Font({
      baseFont: 'AAAAAA+CidCff',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaSystemInfo,
      cidSet: buildCidSet([1, 5]),
      content: '<0002> Tj',
    });
    expect(missingUsedBit.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('CID 2') && v.message.includes('not marked in FontDescriptor /CIDSet'))).toBe(true);

    const tooShort = await walkType0Font({
      baseFont: 'AAAAAA+CidCff',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaSystemInfo,
      cidSet: Buffer.alloc(0),
      content: '<0001> Tj',
    });
    expect(tooShort.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('/CIDSet'))).toBe(true);

    const extraCid = await walkType0Font({
      baseFont: 'AAAAAA+CidCff',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaSystemInfo,
      cidSet: buildCidSet([1, 2, 5, 9]),
      content: '<0001> Tj',
    });
    expect(extraCid.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('CID 9') && v.message.includes('not present in embedded CFF'))).toBe(true);

    const omittedFontCid = await walkType0Font({
      baseFont: 'AAAAAA+CidCff',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaSystemInfo,
      cidSet: buildCidSet([1, 2]),
      content: '<0001> Tj',
    });
    expect(omittedFontCid.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('omits embedded CFF CID 5'))).toBe(true);
  });

  it('CIDFontType2 checks CIDSet against numGlyphs/CIDToGIDMap and loca non-empty glyphs', async () => {
    const ttBase = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 3, encodingId: 1, subtable: buildCmapFormat4([{ cp: 0x41, gid: 1 }, { cp: 0x42, gid: 3 }]) }]) },
      ...buildLocaTables(4, new Set([1, 3])),
    ]);
    const exact = await walkType0Font({
      baseFont: 'BBBBBB+CidTT',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile: ttBase,
      cidSystemInfo: koreaSystemInfo,
      cidToGid: identity,
      cidSet: buildCidSet([1, 3]),
      content: '<0001> Tj',
    });
    expect(exact.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);

    const omittedFontCid = await walkType0Font({
      baseFont: 'BBBBBB+CidTT',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile: ttBase,
      cidSystemInfo: koreaSystemInfo,
      cidToGid: identity,
      cidSet: buildCidSet([1]),
      content: '<0001> Tj',
    });
    expect(omittedFontCid.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('omits embedded CIDFontType2 CID 3'))).toBe(true);

    const outOfRangeBit = await walkType0Font({
      baseFont: 'BBBBBB+CidTT',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile: ttBase,
      cidSystemInfo: koreaSystemInfo,
      cidToGid: identity,
      cidSet: buildCidSet([1, 3, 5]),
      content: '<0001> Tj',
    });
    expect(outOfRangeBit.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('CID 5') && v.message.includes('GID 5'))).toBe(true);

    const mapBytes = Buffer.from([0, 0, 0, 1, 0, 3, 0, 0, 0, 9]);
    const explicitBad = await walkType0Font({
      baseFont: 'BBBBBB+CidTT',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile: ttBase,
      cidSystemInfo: koreaSystemInfo,
      cidToGid: rStream({}, mapBytes),
      cidSet: buildCidSet([1, 2, 3, 4]),
      content: '<0001> Tj',
    });
    expect(explicitBad.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('CID 3') && v.message.includes('GID 0'))).toBe(true);

    const explicitMissing = await walkType0Font({
      baseFont: 'BBBBBB+CidTT',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile: ttBase,
      cidSystemInfo: koreaSystemInfo,
      cidToGid: rStream({}, mapBytes),
      cidSet: buildCidSet([1]),
      content: '<0001> Tj',
    });
    expect(explicitMissing.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('omits embedded CIDFontType2 CID 2'))).toBe(true);
  });

  it('filters empty loca glyphs for explicit CIDToGIDMap and reports CID 0 R-NOTDEF only once (CL-11)', async () => {
    const ttBase = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(4) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{ platformId: 3, encodingId: 1, subtable: buildCmapFormat4([{ cp: 0x41, gid: 1 }, { cp: 0x42, gid: 3 }]) }]) },
      ...buildLocaTables(4, new Set([1, 3])),
    ]);
    // CID1→GID1, CID2→GID2 (empty loca entry), CID3→GID3; CIDSet omits CID2.
    const mapBytes = Buffer.from([0, 0, 0, 1, 0, 2, 0, 3]);
    const explicit = await walkType0Font({
      baseFont: 'BBBBBB+CidTT',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile: ttBase,
      cidSystemInfo: koreaSystemInfo,
      cidToGid: rStream({}, mapBytes),
      cidSet: buildCidSet([1, 3]),
      content: '<0001> Tj',
    });
    expect(explicit.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);

    const cidZero = await walkType0Font({
      baseFont: 'BBBBBB+CidTT',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile: ttBase,
      cidSystemInfo: koreaSystemInfo,
      cidToGid: identity,
      cidSet: buildCidSet([1, 3]),
      content: '<0000> Tj',
    });
    const cidZeroNotdef = cidZero.violations.filter((v) => v.ruleId === 'R-NOTDEF');
    expect(cidZeroNotdef).toHaveLength(1);
    expect(cidZeroNotdef[0]?.message).toContain('CID 0');
    expect(cidZero.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);

    const cffZero = await walkType0Font({
      baseFont: 'AAAAAA+CidCff',
      encoding: rName('Identity-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaSystemInfo,
      cidSet: buildCidSet([1, 2, 5]),
      content: '<0000> Tj',
    });
    expect(cffZero.violations.filter((v) => v.ruleId === 'R-NOTDEF')).toHaveLength(1);
    expect(cffZero.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);
  });
});

describe('PX4-F4: Simple font embedded glyph validation', () => {
  it('detects missing glyphs in eexec Type1 PFB/PFA, Type1C CFF, TrueType post 2.0 and post 3.0 AGL→cmap, plus default encodings', async () => {
    const pfbResult = await walkSimpleFont({
      baseFont: 'AAAAAA+T1PFB',
      fontSubtype: 'Type1',
      fontFileKey: 'FontFile',
      fontFile: buildType1Pfb(['.notdef', 'A']),
      flags: 32,
      encoding: rName('WinAnsiEncoding'),
      content: '<4142> Tj',
    });
    expect(pfbResult.violations.some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('code 66'))).toBe(true);
    expect(pfbResult.violations.some((v) => v.ruleId === 'R-FONT-PROGRAM')).toBe(false);

    const pfaResult = await walkSimpleFont({
      baseFont: 'BBBBBB+T1PFA',
      fontSubtype: 'Type1',
      fontFileKey: 'FontFile',
      fontFile: buildType1Pfa(['.notdef', 'A']),
      flags: 32,
      encoding: rDict({
        BaseEncoding: rName('WinAnsiEncoding'),
        Differences: rArr([rNum(65), rName('A'), rNum(66), rName('Z')]),
      }),
      content: '<4142> Tj',
    });
    expect(pfaResult.violations.some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('"/Z"'))).toBe(true);

    const cffResult = await walkSimpleFont({
      baseFont: 'CCCCCC+CFFT1',
      fontSubtype: 'Type1',
      fontFileKey: 'FontFile3',
      fontFile3Subtype: 'Type1C',
      fontFile: buildCffSimpleFont({ glyphNames: ['.notdef', 'A'], charset: 'format0' }),
      flags: 32,
      encoding: rName('WinAnsiEncoding'),
      content: '<4142> Tj',
    });
    expect(cffResult.violations.some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('code 66'))).toBe(true);

    const post2Font = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(3) },
      { tag: 'post', data: buildPostFormat2(['.notdef', 'A', 'space']) },
      { tag: 'cmap', data: buildCmapTable([{
        platformId: 3,
        encodingId: 1,
        subtable: buildCmapFormat4([{ cp: 0x41, gid: 1 }, { cp: 0x20, gid: 2 }]),
      }]) },
    ]);
    const post2Result = await walkSimpleFont({
      baseFont: 'DDDDDD+TT20',
      fontSubtype: 'TrueType',
      fontFileKey: 'FontFile2',
      fontFile: post2Font,
      flags: 32,
      encoding: rName('WinAnsiEncoding'),
      content: '<4142> Tj',
    });
    expect(post2Result.violations.some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('code 66'))).toBe(true);

    const post3Font = buildSfnt([
      { tag: 'maxp', data: buildMaxpTable(3) },
      { tag: 'post', data: buildPostFormat3() },
      { tag: 'cmap', data: buildCmapTable([{
        platformId: 3,
        encodingId: 1,
        subtable: buildCmapFormat4([{ cp: 0x41, gid: 1 }, { cp: 0x42, gid: 2 }]),
      }]) },
    ]);
    const post3Result = await walkSimpleFont({
      baseFont: 'EEEEEE+TT30',
      fontSubtype: 'TrueType',
      fontFileKey: 'FontFile2',
      fontFile: post3Font,
      flags: 32,
      encoding: rDict({
        BaseEncoding: rName('WinAnsiEncoding'),
        Differences: rArr([rNum(65), rName('u0041'), rNum(66), rName('uni0042'), rNum(67), rName('uni0043')]),
      }),
      content: '<414243> Tj',
    });
    const post3Notdef = post3Result.violations.filter((v) => v.ruleId === 'R-NOTDEF');
    expect(post3Notdef.some((v) => v.message.includes('code 67') && v.message.includes('uni0043'))).toBe(true);
    expect(post3Notdef.some((v) => v.message.includes('code 65') || v.message.includes('code 66'))).toBe(false);
  });

  it('reports R-FONT-PROGRAM when an embedded simple font program fails to parse on text use', async () => {
    const result = await walkSimpleFont({
      baseFont: 'FFFFFF+Broken',
      fontSubtype: 'Type1',
      fontFileKey: 'FontFile',
      fontFile: Buffer.from('%!PS-AdobeFont-1.0: Broken\ncurrentfile eexec\n0000\ncleartomark\n', 'latin1'),
      flags: 32,
      encoding: rName('WinAnsiEncoding'),
      content: '<41> Tj',
    });
    expect(result.violations.some((v) => v.ruleId === 'R-FONT-PROGRAM')).toBe(true);
  });

  it('validates symbolic Type1 with omitted /Encoding via built-in /Encoding and /CharStrings (CL-08)', async () => {
    const fontFile = buildType1Pfb(['.notdef', 'A'], {
      encoding: new Map<number, string>([[65, 'A']]),
    });
    const result = await walkSimpleFont({
      baseFont: 'AAAAAA+BuiltIn',
      fontSubtype: 'Type1',
      fontFileKey: 'FontFile',
      fontFile,
      flags: 4,
      content: '<4142> Tj',
    });
    expect(result.violations.some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('code 66'))).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('code 65'))).toBe(false);
    expect(result.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);

    const standard = await walkSimpleFont({
      baseFont: 'BBBBBB+BuiltInStd',
      fontSubtype: 'Type1',
      fontFileKey: 'FontFile',
      fontFile: buildType1Pfb(['.notdef', 'A'], { encoding: 'StandardEncoding' }),
      flags: 4,
      content: '<41> Tj',
    });
    expect(standard.violations.filter((v) => v.ruleId === 'R-NOTDEF' || v.ruleId === 'R-FONT-MAPPING')).toEqual([]);
  });

  it('checkTextGlyphBytes flags missing embedded glyph via hasEmbeddedGlyph lookup', () => {
    const font: ResolvedFont = {
      key: 'F1',
      subtype: 'TrueType',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'WinAnsiEncoding',
      hasEmbeddedGlyph: (name) => name === 'A',
    };
    expect(checkTextGlyphBytes(font, Buffer.from([65]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(font, Buffer.from([66]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
  });
});

describe('PX4-F5: Type0 CMap decoding integration', () => {
  const koreaInfo = rDict({
    Registry: rStr('Adobe'),
    Ordering: rStr('Korea1'),
    Supplement: rNum(1),
  });

  it('decodes KSCms-UHC-H mixed ASCII/UHC text without odd-length errors and flags unmapped CID 0', async () => {
    const fontFile = buildSfnt([{ tag: 'maxp', data: buildMaxpTable(2000) }]);
    const result = await walkType0Font({
      baseFont: 'AAAAAA+KSCFont',
      encoding: rName('KSCms-UHC-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile,
      cidSystemInfo: koreaInfo,
      content: '<41B0A1> Tj <8160> Tj',
    });
    expect(result.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);
    expect(result.violations.filter((v) => v.ruleId === 'R-NOTDEF')).toHaveLength(1);
    expect(result.violations.some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('CID 0'))).toBe(true);
  });

  it('decodes Unicode UTF16 CMap and rejects CIDSystemInfo mismatch', async () => {
    const fontFile = buildSfnt([{ tag: 'maxp', data: buildMaxpTable(2000) }]);
    const ok = await walkType0Font({
      baseFont: 'BBBBBB+UniKS',
      encoding: rName('UniKS-UTF16-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile,
      cidSystemInfo: koreaInfo,
      content: '<AC00> Tj',
    });
    expect(ok.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING' || v.ruleId === 'R-NOTDEF')).toEqual([]);

    const mismatch = await walkType0Font({
      baseFont: 'CCCCCC+UniKS',
      encoding: rName('UniKS-UTF16-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile,
      cidSystemInfo: rDict({ Registry: rStr('Adobe'), Ordering: rStr('Japan1'), Supplement: rNum(1) }),
      content: '<AC00> Tj',
    });
    expect(mismatch.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('CIDSystemInfo'))).toBe(true);
  });

  it('supports embedded CMap streams and reports corrupt/unsupported predefined CMaps as R-FONT-MAPPING', async () => {
    const fontFile = buildSfnt([{ tag: 'maxp', data: buildMaxpTable(3) }]);
    const embedded = await walkType0Font({
      baseFont: 'DDDDDD+Embedded',
      encoding: rRef('36 0 R'),
      encodingStream: Buffer.from(
        '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n2 begincidchar\n<41> 1\n<42> 2\nendcidchar\n',
        'latin1',
      ),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile,
      content: '<4143> Tj',
    });
    expect(embedded.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);
    expect(embedded.violations.filter((v) => v.ruleId === 'R-NOTDEF')).toHaveLength(1);

    const corrupt = await walkType0Font({
      baseFont: 'EEEEEE+Corrupt',
      encoding: rRef('36 0 R'),
      encodingStream: Buffer.from('this is not a cmap', 'latin1'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile,
      content: '<41> Tj',
    });
    expect(corrupt.violations.some((v) => v.ruleId === 'R-FONT-MAPPING')).toBe(true);

    const legacyPredefined = await walkType0Font({
      baseFont: 'FFFFFF+Legacy',
      encoding: rName('KSC-H'),
      descendantSubtype: 'CIDFontType2',
      fontFileKey: 'FontFile2',
      fontFile,
      content: '<41> Tj',
    });
    expect(legacyPredefined.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('KSC-H'))).toBe(true);
  });

  it('feeds decoded CIDs into CIDFontType0 CFF validation', async () => {
    const result = await walkType0Font({
      baseFont: 'GGGGGG+CidCmap',
      encoding: rName('KSCms-UHC-H'),
      descendantSubtype: 'CIDFontType0',
      fontFileKey: 'FontFile3',
      fontFileSubtype: 'CIDFontType0C',
      fontFile: MINIMAL_CID_CFF,
      cidSystemInfo: koreaInfo,
      content: '<20> Tj <41> Tj',
    });
    const notdefs = result.violations.filter((v) => v.ruleId === 'R-NOTDEF');
    // 0x20 maps to CID 1 (valid in minimal CFF); 0x41 maps to CID 34 (undefined CID).
    expect(notdefs).toHaveLength(1);
    expect(notdefs[0]?.message).toContain('CID 34');
  });
});

describe('PX4-F8: ISO 15930-7 §6.17 annotation handling', () => {
  const pageResources = rDict({});
  const annotBase = (entries: Record<string, RuleNode>): RuleNode => rDict({
    Type: rName('Annot'),
    Subtype: rName('Text'),
    Rect: rArr([rNum(-50), rNum(0), rNum(-10), rNum(20)]),
    ...entries,
  });

  it('allows off-box non-action annotations using inherited MediaBox/BleedBox and rejects inside-box overlap', async () => {
    const objects: NodeStore = new Map();
    objects.set('50 0 R', annotBase({}));
    objects.set('51 0 R', annotBase({ Rect: rArr([rNum(50), rNum(50), rNum(60), rNum(60)]) }));
    objects.set('52 0 R', annotBase({ Rect: rArr([rNum(5), rNum(5), rNum(15), rNum(15)]) }));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page'), BleedBox: rArr([rNum(10), rNum(10), rNum(190), rNum(90)]), Annots: rArr([rRef('50 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const allowed = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final', allowNonPrintingAnnots: true });
    expect(allowed.violations.filter((v) => v.ruleId === 'R-ANNOT')).toEqual([]);

    const insideObjects: NodeStore = new Map();
    insideObjects.set('50 0 R', annotBase({ Rect: rArr([rNum(50), rNum(50), rNum(60), rNum(60)]) }));
    const insideCatalog = buildWalkerCatalog(insideObjects, [{
      entries: { Type: rName('Page'), BleedBox: rArr([rNum(10), rNum(10), rNum(190), rNum(90)]), Annots: rArr([rRef('50 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const inside = await walkPdfDocument(insideCatalog, makeNodeReader(insideObjects), { mode: 'final', allowNonPrintingAnnots: true });
    expect(inside.violations.some((v) => v.ruleId === 'R-ANNOT' && v.objectRef?.includes('Annots[0]'))).toBe(true);

    const overlapObjects: NodeStore = new Map();
    overlapObjects.set('50 0 R', annotBase({ Rect: rArr([rNum(5), rNum(5), rNum(15), rNum(15)]) }));
    const overlapCatalog = buildWalkerCatalog(overlapObjects, [{
      entries: { Type: rName('Page'), BleedBox: rArr([rNum(10), rNum(10), rNum(190), rNum(90)]), Annots: rArr([rRef('50 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const overlap = await walkPdfDocument(overlapCatalog, makeNodeReader(overlapObjects), { mode: 'final', allowNonPrintingAnnots: true });
    expect(overlap.violations.some((v) => v.ruleId === 'R-ANNOT' && v.objectRef?.includes('Annots[0]'))).toBe(true);
  });

  it('rejects prohibited subtypes outside the page box and any annotation with /A or /AA', async () => {
    const objects: NodeStore = new Map();
    objects.set('50 0 R', annotBase({ Subtype: rName('Widget') }));
    objects.set('51 0 R', annotBase({ Subtype: rName('Text'), A: rDict({ S: rName('GoTo') }) }));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('50 0 R'), rRef('51 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const result = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final', allowNonPrintingAnnots: true });
    expect(result.violations.some((v) => v.ruleId === 'R-ANNOT' && v.objectRef?.includes('Annots[0]'))).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-ACTION' && v.objectRef?.includes('Annots[1]'))).toBe(true);
  });

  it('validates PrinterMark /AP /N resources and Print-flagged off-box annotation appearances', async () => {
    const objects: NodeStore = new Map();
    objects.set('10 0 R', ocgDict('Registered'));
    objects.set('90 0 R', ocgDict('Unregistered'));
    objects.set('20 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Resources: rDict({
        Font: rDict({ BadFont: rDict({ Type: rName('Font'), Subtype: rName('Type1'), BaseFont: rName('Unembedded') }) }),
      }),
      OC: rRef('90 0 R'),
    }, Buffer.from('1 0 0 rg 0 0 1 1 re f q Q', 'latin1')));
    objects.set('21 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Resources: rDict({}),
    }, Buffer.from('1 0 0 rg 0 0 1 1 re f q Q', 'latin1')));
    objects.set('30 0 R', rDict({
      Type: rName('Annot'),
      Subtype: rName('PrinterMark'),
      Rect: rArr([rNum(0), rNum(0), rNum(1), rNum(1)]),
      AP: rDict({ N: rRef('20 0 R') }),
    }));
    objects.set('31 0 R', rDict({
      Type: rName('Annot'),
      Subtype: rName('Text'),
      Rect: rArr([rNum(-50), rNum(0), rNum(-10), rNum(20)]),
      F: rNum(4),
      AP: rDict({ N: rRef('21 0 R') }),
    }));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('30 0 R'), rRef('31 0 R')]) },
      resources: pageResources,
    }], {
      pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) },
      catalogEntries: { OCProperties: rDict({ OCGs: rArr([rRef('10 0 R')]), D: rDict({ ON: rArr([rRef('10 0 R')]) }) }) },
    });
    const result = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final', allowNonPrintingAnnots: true });
    const printerMarkViolations = result.violations.filter((v) => v.objectRef?.includes('Annots[0]/AP/N'));
    expect(printerMarkViolations.some((v) => v.ruleId === 'R-OP-RGB' || v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(printerMarkViolations.some((v) => v.ruleId === 'R-FONT-EMBED')).toBe(true);
    expect(printerMarkViolations.some((v) => v.ruleId === 'R-OCG-CONFIG')).toBe(true);
    expect(result.violations.some((v) => v.objectRef?.includes('Annots[1]/AP/N') && (v.ruleId === 'R-OP-RGB' || v.ruleId === 'R-CS-DEVICE'))).toBe(true);
  });

  it('requires PrinterMark /AP /N and allows a valid PrinterMark appearance', async () => {
    const missingObjects: NodeStore = new Map();
    missingObjects.set('30 0 R', rDict({
      Type: rName('Annot'),
      Subtype: rName('PrinterMark'),
      Rect: rArr([rNum(0), rNum(0), rNum(1), rNum(1)]),
    }));
    const missingCatalog = buildWalkerCatalog(missingObjects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('30 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const missing = await walkPdfDocument(missingCatalog, makeNodeReader(missingObjects), { mode: 'final', allowNonPrintingAnnots: true });
    expect(missing.violations.some((v) => v.ruleId === 'R-ANNOT' && v.message.includes('/AP'))).toBe(true);

    const validObjects: NodeStore = new Map();
    validObjects.set('20 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Resources: rDict({}),
    }, Buffer.from('0 g 0 0 1 1 re f q Q', 'latin1')));
    validObjects.set('30 0 R', rDict({
      Type: rName('Annot'),
      Subtype: rName('PrinterMark'),
      Rect: rArr([rNum(0), rNum(0), rNum(1), rNum(1)]),
      AP: rDict({ N: rRef('20 0 R') }),
    }));
    const validCatalog = buildWalkerCatalog(validObjects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('30 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const valid = await walkPdfDocument(validCatalog, makeNodeReader(validObjects), { mode: 'final', allowNonPrintingAnnots: true });
    expect(valid.violations.filter((v) => v.ruleId === 'R-ANNOT' || v.ruleId === 'R-OP-RGB' || v.ruleId === 'R-CS-DEVICE')).toEqual([]);
  });

  it('uses the union of BleedBox/TrimBox/ArtBox and falls back to CropBox for annotation bounds (CL-12)', async () => {
    const objects: NodeStore = new Map();
    objects.set('50 0 R', annotBase({ Rect: rArr([rNum(2), rNum(2), rNum(8), rNum(8)]) }));
    const catalog = buildWalkerCatalog(objects, [{
      entries: {
        Type: rName('Page'),
        BleedBox: rArr([rNum(10), rNum(10), rNum(190), rNum(90)]),
        ArtBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]),
        Annots: rArr([rRef('50 0 R')]),
      },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const artUnion = await walkPdfDocument(catalog, makeNodeReader(objects), {
      mode: 'final',
      allowNonPrintingAnnots: true,
    });
    expect(artUnion.violations.some((v) => v.ruleId === 'R-ANNOT' && v.objectRef?.includes('Annots[0]'))).toBe(true);

    const cropObjects: NodeStore = new Map();
    cropObjects.set('50 0 R', annotBase({ Rect: rArr([rNum(10), rNum(10), rNum(20), rNum(20)]) }));
    const cropCatalog = buildWalkerCatalog(cropObjects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('50 0 R')]) },
      resources: pageResources,
    }], {
      pagesEntries: {
        MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]),
        CropBox: rArr([rNum(50), rNum(50), rNum(150), rNum(80)]),
      },
    });
    const cropFallback = await walkPdfDocument(cropCatalog, makeNodeReader(cropObjects), {
      mode: 'final',
      allowNonPrintingAnnots: true,
    });
    expect(cropFallback.violations.filter((v) => v.ruleId === 'R-ANNOT')).toEqual([]);
  });

  it('walks multi-state /AP /N streams and reports non-stream appearance-state entries (CL-12)', async () => {
    const validObjects: NodeStore = new Map();
    validObjects.set('20 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Resources: rDict({}),
    }, Buffer.from('0 g 0 0 1 1 re f q Q', 'latin1')));
    validObjects.set('21 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Resources: rDict({}),
    }, Buffer.from('0 g 0 0 1 1 re f q Q', 'latin1')));
    validObjects.set('30 0 R', rDict({
      Type: rName('Annot'),
      Subtype: rName('PrinterMark'),
      Rect: rArr([rNum(0), rNum(0), rNum(1), rNum(1)]),
      AP: rDict({ N: rDict({ Yes: rRef('20 0 R'), Off: rRef('21 0 R') }) }),
    }));
    const validCatalog = buildWalkerCatalog(validObjects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('30 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const valid = await walkPdfDocument(validCatalog, makeNodeReader(validObjects), {
      mode: 'final',
      allowNonPrintingAnnots: true,
    });
    expect(valid.violations.filter((v) => v.ruleId === 'R-ANNOT')).toEqual([]);

    const badObjects: NodeStore = new Map();
    badObjects.set('20 0 R', rStream({
      Type: rName('XObject'),
      Subtype: rName('Form'),
      Resources: rDict({}),
    }, Buffer.from('0 g 0 0 1 1 re f q Q', 'latin1')));
    badObjects.set('30 0 R', rDict({
      Type: rName('Annot'),
      Subtype: rName('PrinterMark'),
      Rect: rArr([rNum(0), rNum(0), rNum(1), rNum(1)]),
      AP: rDict({ N: rDict({ Yes: rRef('20 0 R'), Bad: rNum(123) }) }),
    }));
    const badCatalog = buildWalkerCatalog(badObjects, [{
      entries: { Type: rName('Page'), Annots: rArr([rRef('30 0 R')]) },
      resources: pageResources,
    }], { pagesEntries: { MediaBox: rArr([rNum(0), rNum(0), rNum(200), rNum(100)]) } });
    const bad = await walkPdfDocument(badCatalog, makeNodeReader(badObjects), {
      mode: 'final',
      allowNonPrintingAnnots: true,
    });
    expect(bad.violations.some((v) =>
      v.ruleId === 'R-ANNOT' && v.objectRef?.includes('/AP/N/Bad')
    )).toBe(true);
  });
});

describe('WP-05: ISO 15930-7 detail compliance', () => {
  it('requires /EF on Filespec dictionaries in EmbeddedFiles name trees and annotation /FS', async () => {
    const objects: NodeStore = new Map();
    objects.set('40 0 R', rDict({ Type: rName('Filespec'), F: rStr('missing.pdf') }));
    objects.set('41 0 R', rDict({ Type: rName('Filespec'), F: rStr('ok.pdf'), EF: rDict({ F: rRef('42 0 R') }) }));
    objects.set('42 0 R', rStream({ Type: rName('EmbeddedFile') }, Buffer.from('data')));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page') },
      resources: rDict({}),
    }], {
      catalogEntries: {
        Names: rDict({
          EmbeddedFiles: rDict({
            Kids: rArr([
              rDict({ Names: rArr([rStr('missing'), rRef('40 0 R')]) }),
              rDict({ Names: rArr([rStr('ok'), rRef('41 0 R')]) }),
            ]),
          }),
        }),
      },
    });
    const result = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    const efViolations = result.violations.filter((v) => v.ruleId === 'R-FILESPEC-EF');
    expect(efViolations).toHaveLength(1);
    expect(efViolations[0]?.message).toContain('/EF');
  });

  it('validates TrapNet FontFauxing emptiness and PCM colour space', async () => {
    const makeTrapNet = async (annot: RuleNode): Promise<WalkPdfResult> => {
      const objects: NodeStore = new Map();
      objects.set('30 0 R', annot);
      const catalog = buildWalkerCatalog(objects, [{
        entries: { Type: rName('Page'), Annots: rArr([rRef('30 0 R')]) },
        resources: rDict({}),
      }]);
      return walkPdfDocument(catalog, makeNodeReader(objects), {
        mode: 'final',
        allowNonPrintingAnnots: true,
      });
    };

    const bad = await makeTrapNet(rDict({
      Type: rName('Annot'),
      Subtype: rName('TrapNet'),
      FontFauxing: rArr([rDict({})]),
      AP: rDict({
        N: rStream({
          Type: rName('XObject'),
          Subtype: rName('Form'),
          PCM: rName('DeviceRGB'),
          Resources: rDict({}),
        }, Buffer.from('q Q', 'latin1')),
      }),
    }));
    const badViolations = bad.violations.filter((v) => v.ruleId === 'R-TRAPNET');
    expect(badViolations.some((v) => v.message.includes('/FontFauxing'))).toBe(true);
    expect(badViolations.some((v) => v.message.includes('/PCM'))).toBe(true);

    const good = await makeTrapNet(rDict({
      Type: rName('Annot'),
      Subtype: rName('TrapNet'),
      FontFauxing: rArr([]),
      AP: rDict({
        N: rStream({
          Type: rName('XObject'),
          Subtype: rName('Form'),
          PCM: rName('DeviceCMYK'),
          Resources: rDict({}),
        }, Buffer.from('q Q', 'latin1')),
      }),
    }));
    expect(good.violations.filter((v) => v.ruleId === 'R-TRAPNET')).toEqual([]);
    expect(good.hasTrapNetAnnotation).toBe(true);
  });

  it('detects pre-separated multi-page PDFs and ignores mixed process painting', async () => {
    const sepCs = (plate: string): RuleNode => rArr([
      rName('Separation'),
      rName(plate),
      rName('DeviceCMYK'),
      rDict({ FunctionType: rNum(2), Domain: rArr([rNum(0), rNum(1)]), C0: rArr([rNum(0), rNum(0), rNum(0), rNum(0)]), C1: rArr([rNum(1), rNum(0), rNum(0), rNum(0)]), N: rNum(1) }),
    ]);
    const makeDoc = async (plates: Array<{ plate: string; content: string }>): Promise<WalkPdfResult> => {
      const objects: NodeStore = new Map();
      const pages = plates.map((entry, index) => {
        objects.set(`${200 + index} 0 R`, { kind: 'dict', entries: new Map<string, RuleNode>([
          ['Type', rName('Page')],
          ['Contents', rRef(`${300 + index} 0 R`)],
          ['Resources', rDict({ ColorSpace: rDict({ CS1: sepCs(entry.plate) }) })],
        ]) });
        objects.set(`${300 + index} 0 R`, rStream({}, Buffer.from(entry.content, 'latin1')));
        return rRef(`${200 + index} 0 R`);
      });
      objects.set('2 0 R', rDict({ Type: rName('Pages'), Kids: rArr(pages), Count: rNum(pages.length) }));
      const catalog = rDict({ Type: rName('Catalog'), Pages: rRef('2 0 R') });
      return walkPdfDocument(catalog, makeNodeReader(objects), {
        mode: 'final',
        spotColorPolicy: 'preserve',
      });
    };

    const preseparated = await makeDoc([
      { plate: 'Cyan', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
      { plate: 'Magenta', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
    ]);
    expect(preseparated.violations.some((v) => v.ruleId === 'R-PRESEPARATED')).toBe(true);

    const mixed = await makeDoc([
      { plate: 'Cyan', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
      { plate: 'Magenta', content: '0 0 0 1 k 0 0 10 10 re f' },
    ]);
    expect(mixed.violations.some((v) => v.ruleId === 'R-PRESEPARATED')).toBe(false);

    const singlePlate = await makeDoc([
      { plate: 'Cyan', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
      { plate: 'Cyan', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
    ]);
    expect(singlePlate.violations.some((v) => v.ruleId === 'R-PRESEPARATED')).toBe(false);

    const specialAll = await makeDoc([
      { plate: 'All', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
      { plate: 'Cyan', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
    ]);
    expect(specialAll.violations.some((v) => v.ruleId === 'R-PRESEPARATED')).toBe(false);

    const specialNone = await makeDoc([
      { plate: 'None', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
      { plate: 'Cyan', content: '/CS1 cs 1 scn 0 0 10 10 re f' },
    ]);
    expect(specialNone.violations.some((v) => v.ruleId === 'R-PRESEPARATED')).toBe(false);
  });
});

describe('FC-08 / FC-10 / FC-11: finalization edge cases', () => {
  it('treats /AS null as absent, trims duplicate /Name, and resolves indirect Array refs in /Order', async () => {
    const buildWithConfig = async (
      configEntries: Record<string, RuleNode>,
      configs?: RuleNode,
    ): Promise<WalkPdfResult> => {
      const objects: NodeStore = new Map();
      objects.set('10 0 R', ocgDict('Layer 1'));
      objects.set('11 0 R', ocgDict('Layer 2'));
      objects.set('12 0 R', rArr([rRef('10 0 R')]));
      const catalog = buildWalkerCatalog(objects, [{
        entries: { Type: rName('Page') },
        resources: rDict({}),
      }], {
        catalogEntries: {
          OCProperties: rDict({
            OCGs: rArr([rRef('10 0 R'), rRef('11 0 R')]),
            D: rDict(configEntries),
            ...(configs !== undefined && { Configs: configs }),
          }),
        },
      });
      return walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    };

    const asNull = await buildWithConfig({
      Name: rStr('Default'),
      AS: { kind: 'null' },
      Order: rArr([rRef('10 0 R'), rRef('11 0 R')]),
    });
    expect(ocViolations(asNull).filter((v) => v.message.includes('/AS'))).toEqual([]);

    const duplicateTrimmed = await buildWithConfig(
      { Name: rStr(' Same ') },
      rArr([rDict({ Name: rStr('Same') })]),
    );
    expect(ocViolations(duplicateTrimmed).some((v) => v.message.includes('Duplicate OCProperties configuration /Name'))).toBe(true);

    const indirectOrder = await buildWithConfig({
      Name: rStr('Default'),
      Order: rArr([rRef('12 0 R'), rArr([rRef('11 0 R')])]),
    });
    expect(ocViolations(indirectOrder).filter((v) => v.message.includes('/Order'))).toEqual([]);
  });

  it('rejects /Group null and /Group /CS null when a page uses transparency', async () => {
    const buildDoc = async (group: RuleNode | undefined): Promise<WalkPdfResult> => {
      const objects: NodeStore = new Map();
      objects.set('13 0 R', { kind: 'null' });
      objects.set('20 0 R', rDict({ Type: rName('ExtGState'), ca: rNum(0.5) }));
      objects.set('30 0 R', rStream({}, Buffer.from('/GS1 gs 0 0 1 1 re f', 'latin1')));
      const catalog = buildWalkerCatalog(objects, [{
        entries: {
          Type: rName('Page'),
          Contents: rRef('30 0 R'),
          ...(group !== undefined && { Group: group }),
        },
        resources: rDict({ ExtGState: rDict({ GS1: rRef('20 0 R') }) }),
      }]);
      return walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    };

    const groupNull = await buildDoc({ kind: 'null' });
    expect(groupNull.violations.some((v) => v.ruleId === 'R-GROUP' && v.message.includes('without a page-level /Group'))).toBe(true);

    const csNull = await buildDoc(rDict({
      Type: rName('Group'),
      S: rName('Transparency'),
      CS: { kind: 'null' },
    }));
    expect(csNull.violations.some((v) => v.ruleId === 'R-GROUP' && v.message.includes('must specify a /CS'))).toBe(true);

    const csIndirectNull = await buildDoc(rDict({
      Type: rName('Group'),
      S: rName('Transparency'),
      CS: rRef('13 0 R'),
    }));
    expect(csIndirectNull.violations.some((v) => v.ruleId === 'R-GROUP' && v.message.includes('must specify a /CS'))).toBe(true);
  });

  it('accepts Filespec without /Type in file contexts and requires non-empty /EF dictionaries', async () => {
    const objects: NodeStore = new Map();
    objects.set('40 0 R', rDict({ F: rStr('no-type-missing.pdf') }));
    objects.set('41 0 R', rDict({
      Type: rName('Filespec'),
      F: rStr('empty-ef.pdf'),
      EF: rDict({}),
    }));
    objects.set('42 0 R', rDict({
      Type: rName('Filespec'),
      F: rStr('ok.pdf'),
      EF: rDict({ F: rRef('43 0 R') }),
    }));
    objects.set('43 0 R', rStream({ Type: rName('EmbeddedFile') }, Buffer.from('data')));
    const catalog = buildWalkerCatalog(objects, [{
      entries: { Type: rName('Page') },
      resources: rDict({}),
    }], {
      catalogEntries: {
        Names: rDict({
          EmbeddedFiles: rDict({
            Kids: rArr([rDict({
              Names: rArr([
                rStr('missing'), rRef('40 0 R'),
                rStr('empty'), rRef('41 0 R'),
                rStr('ok'), rRef('42 0 R'),
              ]),
            })]),
          }),
        }),
      },
    });
    const result = await walkPdfDocument(catalog, makeNodeReader(objects), { mode: 'final' });
    const efViolations = result.violations.filter((v) => v.ruleId === 'R-FILESPEC-EF');
    expect(efViolations).toHaveLength(2);
    expect(efViolations.some((v) => v.objectRef?.includes('/Names[0]'))).toBe(true);
    expect(efViolations.some((v) => v.objectRef?.endsWith('/EF'))).toBe(true);
  });

  it('uses outputIntentColorSpace when validating TrapNet /PCM', async () => {
    const makeTrapNet = async (options: { outputIntentColorSpace?: string }) => {
      const objects: NodeStore = new Map();
      objects.set('30 0 R', rDict({
        Type: rName('Annot'),
        Subtype: rName('TrapNet'),
        AP: rDict({
          N: rStream({
            Type: rName('XObject'),
            Subtype: rName('Form'),
            PCM: rName('DeviceGray'),
            Resources: rDict({}),
          }, Buffer.from('q Q', 'latin1')),
        }),
      }));
      const catalog = buildWalkerCatalog(objects, [{
        entries: { Type: rName('Page'), Annots: rArr([rRef('30 0 R')]) },
        resources: rDict({}),
      }]);
      return walkPdfDocument(catalog, makeNodeReader(objects), {
        mode: 'final',
        allowNonPrintingAnnots: true,
        ...(options.outputIntentColorSpace !== undefined && {
          outputIntentColorSpace: options.outputIntentColorSpace,
        }),
      });
    };

    expect((await makeTrapNet({ outputIntentColorSpace: 'DeviceGray' }))
      .violations.filter((v) => v.ruleId === 'R-TRAPNET')).toEqual([]);
    expect((await makeTrapNet({}))
      .violations.some((v) => v.ruleId === 'R-TRAPNET' && v.message.includes('/DeviceCMYK'))).toBe(true);
  });
});
