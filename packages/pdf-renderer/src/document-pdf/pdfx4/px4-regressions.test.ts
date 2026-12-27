import { describe, expect, it } from 'vitest';
import { readContentOperations } from '../pdf-content-reader.js';
import { parseCffFont } from './cff-parser.js';
import { ALLOWED_STREAM_FILTERS, evaluateOcProperties, evaluateExtGState } from './rules.js';
import { buildPdfx4XmpMetadata } from './xmp-metadata.js';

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
          baseState: 'Unchanged',
          onRefs: ['10:0'],
          offRefs: ['11:0'],
          asEvents: [{ event: 'Print', category: ['Print'] }],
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

    it('rejects missing /Name, /ON+/OFF overlap, /BaseState /Unchanged omission, and non-Print/Export /AS', () => {
      const violations = evaluateOcProperties({
        hasOcgs: true,
        ocgsValidArray: true,
        ocgs: [
          { refKey: '10:0', typeName: 'OCG', name: '' },
          { refKey: '11:0', typeName: 'OCG', name: 'Layer 2' },
        ],
        defaultConfig: {
          location: 'Catalog/OCProperties/D',
          isDefault: true,
          baseState: 'Unchanged',
          onRefs: ['10:0'],
          offRefs: ['10:0'],
          asEvents: [{ event: 'View' }],
        },
      });
      expect(violations.filter((v) => v.ruleId === 'R-OCG-CONFIG').length).toBeGreaterThanOrEqual(4);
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
    it('allows JPXDecode in ALLOWED_STREAM_FILTERS', () => {
      expect(ALLOWED_STREAM_FILTERS.has('JPXDecode')).toBe(true);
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
  });
});
