import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  AcbError,
  type AcbCmykColorBook,
  type AcbColorBook,
  type AcbRgbColorEntry,
  type AcbErrorCode,
  type AcbLabColorBook,
  type AcbRgbColorBook,
} from './acb-types.js';
import { parseAcb } from './acb-parser.js';
import { serializeAcb } from './acb-writer.js';

const captureAcbError = (fn: () => unknown): AcbError => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AcbError);
    return error as AcbError;
  }
  throw new Error('Expected serializeAcb to throw AcbError');
};

const expectErrorCode = (fn: () => unknown, code: AcbErrorCode): void => {
  const error = captureAcbError(fn);
  expect(error.code).toBe(code);
};

const expectClose = (actual: number, expected: number): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.5);
};

const baseMeta = {
  version: 1,
  bookId: 42,
  title: 'Roundtrip Book',
  prefix: 'PRE ',
  suffix: ' SUF',
  description: 'Roundtrip description',
  pageSize: 7,
  pageSelectorOffset: 3,
};

describe('serializeAcb — binary layout', () => {
  it('writes the big-endian header and spfl trailer and pads RGB codes with spaces', () => {
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{ name: 'R', code: 'AB', channels: { r: 1, g: 2, b: 3 } }],
    };
    const bytes = serializeAcb(book);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    expect(Buffer.from(bytes.subarray(0, 4)).toString('latin1')).toBe('8BCB');
    expect(view.getUint16(4, false)).toBe(1);
    expect(view.getUint16(6, false)).toBe(42);
    const unicodeLength = (text: string): number => 4 + text.length * 2;
    const metadataStringsEnd =
      8 +
      unicodeLength(book.title) +
      unicodeLength(book.prefix) +
      unicodeLength(book.suffix) +
      unicodeLength(book.description);
    expect(view.getUint16(metadataStringsEnd, false)).toBe(1); // colorCount
    expect(view.getUint16(metadataStringsEnd + 2, false)).toBe(7); // pageSize
    expect(view.getUint16(metadataStringsEnd + 4, false)).toBe(3); // pageSelectorOffset
    expect(view.getUint16(metadataStringsEnd + 6, false)).toBe(0); // RGB colorSpace code
    expect(Buffer.from(bytes.subarray(bytes.length - 8)).toString('latin1')).toBe('spflspot');
    expect(Array.from(bytes.subarray(bytes.length - 8 - 3 - 6, bytes.length - 8 - 3))).toEqual([
      0x41, 0x42, 0x20, 0x20, 0x20, 0x20,
    ]);
    expect(Array.from(bytes.subarray(bytes.length - 8 - 3, bytes.length - 8))).toEqual([1, 2, 3]);
  });

  it('encodes CMYK percentages inverted per the ACB v1 formula', () => {
    const book: AcbCmykColorBook = {
      ...baseMeta,
      colorSpace: 'CMYK',
      isSpot: false,
      entries: [{ name: 'C', code: 'C1', channels: { c: 0, m: 100, y: 50, k: 0 } }],
    };
    const bytes = serializeAcb(book);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // colorSpace code sits after header(8)+title(30)+prefix/suffix/desc(12+12+30)+4 uint16(8)=100
    // Compute from trailer instead: channels are the last 4 bytes before the 8-byte trailer.
    const channels = Array.from(
      bytes.subarray(bytes.length - 8 - 4, bytes.length - 8),
    );
    expect(channels).toEqual([255, 0, 128, 255]);
    expect(Buffer.from(bytes.subarray(bytes.length - 8)).toString('latin1')).toBe('spflproc');
    expect(view.byteLength).toBeGreaterThan(0);
  });

  it('encodes Lab channels with the specified scaling and rounding', () => {
    const book: AcbLabColorBook = {
      ...baseMeta,
      colorSpace: 'LAB',
      isSpot: true,
      entries: [
        { name: 'Min', code: 'L1', channels: { l: 0, a: -128, b: 127 } },
        { name: 'Mid', code: 'L2', channels: { l: 50, a: 0, b: 0 } },
        { name: 'Max', code: 'L3', channels: { l: 100, a: 127, b: -128 } },
      ],
    };
    const bytes = serializeAcb(book);
    const parsed = parseAcb(bytes);
    if (parsed.colorSpace !== 'LAB') throw new Error('Expected LAB book');
    const [min, mid, max] = parsed.entries;
    if (min === undefined || mid === undefined || max === undefined) {
      throw new Error('Expected three entries');
    }
    expectClose(min.channels.l, 0);
    expectClose(min.channels.a, -128);
    expectClose(min.channels.b, 127);
    expectClose(mid.channels.l, 50);
    expectClose(mid.channels.a, 0);
    expectClose(mid.channels.b, 0);
    expectClose(max.channels.l, 100);
    expectClose(max.channels.a, 127);
    expectClose(max.channels.b, -128);
  });
});

describe('serializeAcb → parseAcb roundtrips', () => {
  it('round-trips an RGB book including spacer records and raw codes', () => {
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [
        { name: 'Red', code: 'R1', isSpacer: false, channels: { r: 255, g: 0, b: 0 } },
        { name: '', code: '', isSpacer: true, channels: { r: 0, g: 0, b: 0 } },
        { name: 'Blue', code: 'BLUE12', isSpacer: false, channels: { r: 0.4, g: 127.6, b: 255 } },
      ],
    };
    const parsed = parseAcb(serializeAcb(book));
    expect(parsed).toMatchObject({
      ...baseMeta,
      rawTitle: baseMeta.title,
      colorSpace: 'RGB',
      isSpot: true,
    });
    if (parsed.colorSpace !== 'RGB') throw new Error('Expected RGB book');
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[1]?.isSpacer).toBe(true);
    expect(parsed.entries[0]?.isSpacer).toBe(false);
    expect(parsed.entries.map((entry) => entry.name)).toEqual(['Red', '', 'Blue']);
    expect(parsed.entries.map((entry) => entry.code)).toEqual(['R1', '', 'BLUE12']);
    expect(parsed.entries[0]?.channels).toEqual({ r: 255, g: 0, b: 0 });
    expect(parsed.entries[2]?.channels.r).toBe(0);
    expect(parsed.entries[2]?.channels.g).toBe(128);
    expect(parsed.entries[2]?.channels.b).toBe(255);
  });

  it('round-trips a CMYK book within 0.5 percentage points including spacers', () => {
    const book: AcbCmykColorBook = {
      ...baseMeta,
      colorSpace: 'CMYK',
      isSpot: false,
      entries: [
        { name: 'Red', code: 'M1', channels: { c: 0, m: 100, y: 50, k: 0 } },
        { name: '', code: '      ', isSpacer: true, channels: { c: 0, m: 0, y: 0, k: 0 } },
        { name: 'Dark', code: 'K9', channels: { c: 33.33, m: 66.67, y: 49.8, k: 12.34 } },
        { name: 'White', code: 'W0', channels: { c: 0, m: 0, y: 0, k: 0 } },
      ],
    };
    const parsed = parseAcb(serializeAcb(book));
    expect(parsed.isSpot).toBe(false);
    expect(parsed.colorSpace).toBe('CMYK');
    if (parsed.colorSpace !== 'CMYK') throw new Error('Expected CMYK book');
    expect(parsed.entries).toHaveLength(4);
    expect(parsed.entries[1]?.isSpacer).toBe(true);
    expect(parsed.entries.map((entry) => entry.name)).toEqual(['Red', '', 'Dark', 'White']);
    expect(parsed.entries.map((entry) => entry.code)).toEqual(['M1', '', 'K9', 'W0']);

    const red = parsed.entries[0]?.channels;
    const dark = parsed.entries[2]?.channels;
    if (red === undefined || dark === undefined) throw new Error('Expected channels');
    expectClose(red.c, 0);
    expectClose(red.m, 100);
    expectClose(red.y, 50);
    expectClose(red.k, 0);
    expectClose(dark.c, 33.33);
    expectClose(dark.m, 66.67);
    expectClose(dark.y, 49.8);
    expectClose(dark.k, 12.34);
  });

  it('round-trips a Lab book within 0.5 channel units including spacers', () => {
    const book: AcbLabColorBook = {
      ...baseMeta,
      colorSpace: 'LAB',
      isSpot: true,
      entries: [
        { name: 'A', code: 'L1', channels: { l: 53.3, a: 80.1, b: 67.2 } },
        { name: '', code: '', isSpacer: true, channels: { l: 50, a: 0, b: 0 } },
        { name: 'B', code: 'L2', channels: { l: 10.7, a: -40.2, b: 30.9 } },
      ],
    };
    const parsed = parseAcb(serializeAcb(book));
    if (parsed.colorSpace !== 'LAB') throw new Error('Expected LAB book');
    expect(parsed.isSpot).toBe(true);
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[1]?.isSpacer).toBe(true);
    expect(parsed.entries.map((entry) => entry.code)).toEqual(['L1', '', 'L2']);

    const first = parsed.entries[0]?.channels;
    const third = parsed.entries[2]?.channels;
    if (first === undefined || third === undefined) throw new Error('Expected channels');
    expectClose(first.l, 53.3);
    expectClose(first.a, 80.1);
    expectClose(first.b, 67.2);
    expectClose(third.l, 10.7);
    expectClose(third.a, -40.2);
    expectClose(third.b, 30.9);
  });

  it('re-serializes a parsed standard book to identical bytes', () => {
    const book: AcbLabColorBook = {
      ...baseMeta,
      title: 'Byte Identical',
      rawTitle: '$$$/ColorBook/Name=Byte Identical',
      colorSpace: 'LAB',
      isSpot: false,
      entries: [
        { name: 'A', code: 'AB', channels: { l: 50, a: 0, b: 0 } },
        { name: '', code: '', isSpacer: true, channels: { l: 0, a: -128, b: 127 } },
      ],
    };
    const firstPass = serializeAcb(book);
    const secondPass = serializeAcb(parseAcb(firstPass));
    expect(Array.from(secondPass)).toEqual(Array.from(firstPass));
  });

  it('preserves raw localized strings when unchanged and honors edited display fields', () => {
    const original: AcbRgbColorBook = {
      ...baseMeta,
      title: 'Old Title',
      rawTitle: '$$$/CB/Title=Old Title',
      prefix: 'Old Prefix',
      rawPrefix: '$$$/CB/Prefix=Old Prefix',
      suffix: 'Old Suffix',
      rawSuffix: '$$$/CB/Suffix=Old Suffix',
      description: 'Old Desc',
      rawDescription: '$$$/CB/Desc=Old Desc',
      colorSpace: 'RGB',
      isSpot: true,
      entries: [],
    };

    const firstBytes = serializeAcb(original);
    const parsed = parseAcb(firstBytes);
    expect(parsed.title).toBe('Old Title');
    expect(parsed.rawTitle).toBe('$$$/CB/Title=Old Title');
    expect(parsed.rawPrefix).toBe('$$$/CB/Prefix=Old Prefix');
    expect(parsed.rawSuffix).toBe('$$$/CB/Suffix=Old Suffix');
    expect(parsed.rawDescription).toBe('$$$/CB/Desc=Old Desc');
    expect(Array.from(serializeAcb(parsed))).toEqual(Array.from(firstBytes));

    const edited = {
      ...parsed,
      title: 'New Title',
      prefix: 'New Prefix',
      suffix: 'New Suffix',
      description: 'New Desc',
    };
    const reparsed = parseAcb(serializeAcb(edited));
    expect(reparsed.title).toBe('New Title');
    expect(reparsed.rawTitle).toBe('New Title');
    expect(reparsed.prefix).toBe('New Prefix');
    expect(reparsed.rawPrefix).toBe('New Prefix');
    expect(reparsed.suffix).toBe('New Suffix');
    expect(reparsed.rawSuffix).toBe('New Suffix');
    expect(reparsed.description).toBe('New Desc');
    expect(reparsed.rawDescription).toBe('New Desc');
  });

  it('writes edited display text when parsed plain raw text differs', () => {
    const plainBook: AcbRgbColorBook = {
      ...baseMeta,
      title: 'Plain Old',
      prefix: 'Pre Old',
      colorSpace: 'RGB',
      isSpot: true,
      entries: [],
    };
    const parsed = parseAcb(serializeAcb(plainBook));
    expect(parsed.rawTitle).toBe('Plain Old');
    const edited = { ...parsed, title: 'Plain New', prefix: 'Pre New' };
    const reparsed = parseAcb(serializeAcb(edited));
    expect(reparsed.title).toBe('Plain New');
    expect(reparsed.rawTitle).toBe('Plain New');
    expect(reparsed.prefix).toBe('Pre New');
    expect(reparsed.rawPrefix).toBe('Pre New');
  });

  it('rejects an isSpacer entry with a non-empty name', () => {
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [
        { name: 'NotEmpty', isSpacer: true, code: '', channels: { r: 0, g: 0, b: 0 } },
      ],
    };
    expectErrorCode(() => serializeAcb(book), 'INVALID_BOOK_FIELD');
  });

  it('serializes an isSpacer entry with an empty name as a spacer', () => {
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{ name: '', isSpacer: true, code: '', channels: { r: 0, g: 0, b: 0 } }],
    };
    const parsed = parseAcb(serializeAcb(book));
    expect(parsed.entries[0]?.isSpacer).toBe(true);
    expect(parsed.entries[0]?.name).toBe('');
  });

  it('writes rawTitle when supplied and falls back to title when absent', () => {
    const localized: AcbRgbColorBook = {
      ...baseMeta,
      title: 'Localized Name',
      rawTitle: '$$$/ColorBook/Name=Localized Name',
      colorSpace: 'RGB',
      isSpot: true,
      entries: [],
    };
    const parsedLocalized = parseAcb(serializeAcb(localized));
    expect(parsedLocalized.rawTitle).toBe('$$$/ColorBook/Name=Localized Name');
    expect(parsedLocalized.title).toBe('Localized Name');

    const plain: AcbRgbColorBook = {
      ...baseMeta,
      title: 'Plain Name',
      colorSpace: 'RGB',
      isSpot: false,
      entries: [],
    };
    const parsedPlain = parseAcb(serializeAcb(plain));
    expect(parsedPlain.rawTitle).toBe('Plain Name');
    expect(parsedPlain.title).toBe('Plain Name');
    expect(parsedPlain.isSpot).toBe(false);
  });
});

describe('serializeAcb — validation', () => {
  it('rejects unsupported versions and color spaces', () => {
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [],
    };
    expectErrorCode(() => serializeAcb({ ...book, version: 2 }), 'UNSUPPORTED_VERSION');
    expectErrorCode(
      () => serializeAcb({ ...book, colorSpace: 'XYZ' } as unknown as AcbColorBook),
      'UNSUPPORTED_COLOR_SPACE',
    );
  });

  it('rejects invalid book metadata fields', () => {
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [],
    };
    expectErrorCode(() => serializeAcb({ ...book, bookId: -1 }), 'INVALID_BOOK_FIELD');
    expectErrorCode(() => serializeAcb({ ...book, bookId: 70000 }), 'INVALID_BOOK_FIELD');
    expectErrorCode(() => serializeAcb({ ...book, bookId: 1.5 }), 'INVALID_BOOK_FIELD');
    expectErrorCode(() => serializeAcb({ ...book, pageSize: -1 }), 'INVALID_BOOK_FIELD');
    expectErrorCode(
      () => serializeAcb({ ...book, pageSelectorOffset: 65536 }),
      'INVALID_BOOK_FIELD',
    );
    expectErrorCode(
      () => serializeAcb({ ...book, prefix: 123 as unknown as string }),
      'INVALID_BOOK_FIELD',
    );
    expectErrorCode(
      () =>
        serializeAcb({
          ...book,
          entries: new Array<AcbRgbColorEntry>(65536),
        }),
      'INVALID_BOOK_FIELD',
    );
    expectErrorCode(
      () => serializeAcb({ ...book, entries: null as unknown as AcbRgbColorEntry[] }),
      'INVALID_BOOK_FIELD',
    );
  });

  it('rejects non-ASCII and over-long color codes', () => {
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{ name: 'Red', code: 'ABCDEFG', channels: { r: 1, g: 2, b: 3 } }],
    };
    expectErrorCode(() => serializeAcb(book), 'INVALID_COLOR_CODE');
    expectErrorCode(
      () =>
        serializeAcb({
          ...book,
          entries: [{ name: 'Red', code: 'ÁB', channels: { r: 1, g: 2, b: 3 } }],
        }),
      'INVALID_COLOR_CODE',
    );
    expectErrorCode(
      () =>
        serializeAcb({
          ...book,
          entries: [{ name: 'Red', code: 123 as unknown as string, channels: { r: 1, g: 2, b: 3 } }],
        }),
      'INVALID_COLOR_CODE',
    );
  });

  it('rejects non-finite and malformed channel values in every color space', () => {
    const rgb: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{ name: 'Bad', code: 'R1', channels: { r: Number.NaN, g: 0, b: 0 } }],
    };
    expectErrorCode(() => serializeAcb(rgb), 'INVALID_CHANNEL_VALUE');
    expectErrorCode(
      () =>
        serializeAcb({
          ...rgb,
          entries: [
            { name: 'Bad', code: 'R1', channels: null as unknown as { r: number; g: number; b: number } },
          ],
        }),
      'INVALID_CHANNEL_VALUE',
    );

    const cmyk: AcbCmykColorBook = {
      ...baseMeta,
      colorSpace: 'CMYK',
      isSpot: true,
      entries: [{ name: 'Bad', code: 'C1', channels: { c: 0, m: Number.POSITIVE_INFINITY, y: 0, k: 0 } }],
    };
    expectErrorCode(() => serializeAcb(cmyk), 'INVALID_CHANNEL_VALUE');

    const lab: AcbLabColorBook = {
      ...baseMeta,
      colorSpace: 'LAB',
      isSpot: true,
      entries: [{ name: 'Bad', code: 'L1', channels: { l: 50, a: 0, b: Number.NaN } }],
    };
    expectErrorCode(() => serializeAcb(lab), 'INVALID_CHANNEL_VALUE');
  });

  it('preserves rawCode bytes when code matches and re-encodes when code is edited (P1-M9)', () => {
    const rawCode = new Uint8Array([0xc0, 0xe9, 0x41, 0x20, 0x20, 0x20]);
    const book: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{
        name: 'Legacy Code',
        code: '\u00c0\u00e9A',
        rawCode,
        channels: { r: 1, g: 2, b: 3 },
      }],
    };
    const parsed = parseAcb(serializeAcb(book));
    if (parsed.colorSpace !== 'RGB') throw new Error('Expected RGB book');
    expect(parsed.entries[0]?.rawCode).toEqual(rawCode);
    expect(parsed.entries[0]?.code).toBe('\u00c0\u00e9A');

    const editedBook: AcbRgbColorBook = {
      ...book,
      entries: [{ ...book.entries[0]!, code: 'NEW001' }],
    };
    const editedParsed = parseAcb(serializeAcb(editedBook));
    if (editedParsed.colorSpace !== 'RGB') throw new Error('Expected RGB book');
    expect(editedParsed.entries[0]?.code).toBe('NEW001');

    expectErrorCode(
      () =>
        serializeAcb({
          ...book,
          entries: [{ ...book.entries[0]!, rawCode: new Uint8Array([0x41]) }],
        }),
      'INVALID_COLOR_CODE',
    );
  });

  it('rejects out-of-range channel values instead of silently clamping', () => {
    const rgb: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{ name: 'Bad', code: 'R1', channels: { r: 256, g: 0, b: 0 } }],
    };
    expectErrorCode(() => serializeAcb(rgb), 'INVALID_CHANNEL_VALUE');
    expectErrorCode(
      () =>
        serializeAcb({
          ...rgb,
          entries: [{ name: 'Bad', code: 'R1', channels: { r: -1, g: 0, b: 0 } }],
        }),
      'INVALID_CHANNEL_VALUE',
    );

    const cmyk: AcbCmykColorBook = {
      ...baseMeta,
      colorSpace: 'CMYK',
      isSpot: true,
      entries: [{ name: 'Bad', code: 'C1', channels: { c: 105, m: 0, y: 0, k: 0 } }],
    };
    expectErrorCode(() => serializeAcb(cmyk), 'INVALID_CHANNEL_VALUE');
    expectErrorCode(
      () =>
        serializeAcb({
          ...cmyk,
          entries: [{ name: 'Bad', code: 'C1', channels: { c: 0, m: -1, y: 0, k: 0 } }],
        }),
      'INVALID_CHANNEL_VALUE',
    );

    const lab: AcbLabColorBook = {
      ...baseMeta,
      colorSpace: 'LAB',
      isSpot: true,
      entries: [{ name: 'Bad', code: 'L1', channels: { l: 101, a: 0, b: 0 } }],
    };
    expectErrorCode(() => serializeAcb(lab), 'INVALID_CHANNEL_VALUE');
    expectErrorCode(
      () =>
        serializeAcb({
          ...lab,
          entries: [{ name: 'Bad', code: 'L1', channels: { l: 50, a: 130, b: 0 } }],
        }),
      'INVALID_CHANNEL_VALUE',
    );
    expectErrorCode(
      () =>
        serializeAcb({
          ...lab,
          entries: [{ name: 'Bad', code: 'L1', channels: { l: 50, a: 0, b: -129 } }],
        }),
      'INVALID_CHANNEL_VALUE',
    );
  });
});

describe('serializeAcb — 2,500-color roundtrip performance', () => {
  it('round-trips 2,500 CMYK records in order within 150 ms', () => {
    const entries: AcbCmykColorBook['entries'] = [];
    for (let index = 0; index < 2500; index++) {
      const isSpacer = index % 50 === 0;
      entries.push({
        name: isSpacer ? '' : `Color ${index}`,
        code: isSpacer ? '' : `P${index.toString().padStart(4, '0')}`,
        isSpacer,
        channels: {
          c: (index * 3) % 101,
          m: (index * 7) % 101,
          y: (index * 11) % 101,
          k: (index * 13) % 101,
        },
      });
    }
    const book: AcbCmykColorBook = {
      ...baseMeta,
      title: '2500 Color Book',
      colorSpace: 'CMYK',
      isSpot: true,
      entries,
    };

    const start = performance.now();
    const bytes = serializeAcb(book);
    const parsed = parseAcb(bytes);
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(150);
    expect(parsed.colorSpace).toBe('CMYK');
    if (parsed.colorSpace !== 'CMYK') throw new Error('Expected CMYK book');
    expect(parsed.entries).toHaveLength(2500);
    for (let index = 0; index < 2500; index++) {
      const expected = book.entries[index];
      const actual = parsed.entries[index];
      if (expected === undefined || actual === undefined) throw new Error('Missing entry');
      expect(actual.name).toBe(expected.name);
      expect(actual.code).toBe(expected.code);
      expect(actual.isSpacer).toBe(index % 50 === 0);
      expectClose(actual.channels.c, expected.channels.c);
      expectClose(actual.channels.m, expected.channels.m);
      expectClose(actual.channels.y, expected.channels.y);
      expectClose(actual.channels.k, expected.channels.k);
    }
  });
});

describe('Patch 15 WU-P15-18: sparse entries, non-boolean isSpot, page bounds', () => {
  it('rejects sparse entries array and non-boolean isSpot (P1-L15)', () => {
    const sparse = new Array(2);
    sparse[1] = { name: 'Red', code: 'RED', channels: { r: 255, g: 0, b: 0 } };
    expectErrorCode(
      () =>
        serializeAcb({
          ...baseMeta,
          colorSpace: 'RGB',
          isSpot: true,
          entries: sparse as AcbRgbColorBook['entries'],
        }),
      'INVALID_BOOK_FIELD',
    );
    expectErrorCode(
      () =>
        serializeAcb({
          ...baseMeta,
          colorSpace: 'RGB',
          isSpot: 'yes' as unknown as boolean,
          entries: [{ name: 'Red', code: 'RED', channels: { r: 255, g: 0, b: 0 } }],
        }),
      'INVALID_BOOK_FIELD',
    );
  });

  it('rejects ASCII control characters in color codes (WU-P15.2-09 / R2-L4)', () => {
    expectErrorCode(
      () =>
        serializeAcb({
          ...baseMeta,
          colorSpace: 'RGB',
          isSpot: true,
          entries: [{ name: 'Bad', code: 'A\x00\n\x7f', channels: { r: 255, g: 0, b: 0 } }],
        }),
      'INVALID_COLOR_CODE',
    );
    expectErrorCode(
      () =>
        serializeAcb({
          ...baseMeta,
          colorSpace: 'RGB',
          isSpot: true,
          entries: [{ name: 'Tab', code: 'AB\tC', channels: { r: 255, g: 0, b: 0 } }],
        }),
      'INVALID_COLOR_CODE',
    );
    expect(() =>
      serializeAcb({
        ...baseMeta,
        colorSpace: 'RGB',
        isSpot: true,
        entries: [{ name: 'Ok', code: '185 C ', channels: { r: 255, g: 0, b: 0 } }],
      }),
    ).not.toThrow();
  });

  it('defaults omitted isSpot to true (spflspot) matching parseAcb (WU-P16-14 / T2-L2)', () => {
    const bytes = serializeAcb({
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: undefined as unknown as boolean,
      entries: [{ name: 'DefaultSpot', code: 'DS1', channels: { r: 10, g: 20, b: 30 } }],
    });
    expect(parseAcb(bytes).isSpot).toBe(true);
  });

  it('rejects pageSelectorOffset > 0 when entries is empty and pageSize === 0 (WU-P19-08 / W4-L3)', () => {
    expect(() =>
      serializeAcb({
        ...baseMeta,
        colorSpace: 'RGB',
        isSpot: true,
        pageSize: 0,
        pageSelectorOffset: 1,
        entries: [],
      }),
    ).toThrow(/pageSelectorOffset/);
  });

  it('rejects empty name on non-spacer entries and null/non-object book (P20-T14, P20-T15)', () => {
    expect(() =>
      serializeAcb({
        ...baseMeta,
        colorSpace: 'LAB',
        isSpot: true,
        entries: [{ name: '', code: '      ', isSpacer: false, channels: { l: 0, a: 0, b: 0 } }],
      }),
    ).toThrow(/Non-spacer entry/);
    expect(() =>
      serializeAcb({
        ...baseMeta,
        colorSpace: 'LAB',
        isSpot: true,
        entries: [{ name: '', code: '      ', channels: { l: 0, a: 0, b: 0 } }],
      }),
    ).toThrow(/Non-spacer entry/);
    const spacerBytes = serializeAcb({
      ...baseMeta,
      colorSpace: 'LAB',
      isSpot: true,
      entries: [{ name: '', code: '      ', isSpacer: true, channels: { l: 0, a: 0, b: 0 } }],
    });
    expect(parseAcb(spacerBytes).entries[0]?.isSpacer).toBe(true);

    expect(() => serializeAcb(null as unknown as Parameters<typeof serializeAcb>[0])).toThrow(/non-null object/);
    expect(() => serializeAcb(undefined as unknown as Parameters<typeof serializeAcb>[0])).toThrow(/non-null object/);
  });

  it('rejects control chars and interior NUL in rawCode while preserving Latin-1 round-trip (P24-T16)', () => {
    const baseMeta = {
      version: 1,
      bookId: 9001,
      title: 'RawCodeTest',
      prefix: '',
      suffix: '',
      description: '',
      pageSize: 1,
      pageSelectorOffset: 0,
      colorSpace: 'RGB' as const,
      isSpot: true,
    };
    const badRawCodes = [
      new Uint8Array([0x41, 0x00, 0x42, 0x20, 0x20, 0x20]), // interior NUL
      new Uint8Array([0x41, 0x07, 0x20, 0x20, 0x20, 0x20]), // BEL control char
      new Uint8Array([0x41, 0x7f, 0x20, 0x20, 0x20, 0x20]), // DEL control char
    ];
    for (const rawCode of badRawCodes) {
      const code = Array.from(rawCode, (b) => String.fromCharCode(b))
        .join('')
        .replace(/^[\x00 ]+|[\x00 ]+$/g, '');
      expectErrorCode(
        () =>
          serializeAcb({
            ...baseMeta,
            entries: [{ name: 'Bad', code, rawCode, channels: { r: 0, g: 0, b: 0 } }],
          }),
        'INVALID_COLOR_CODE',
      );
    }
  });

  it('rejects prototype keys in book.colorSpace (P25-T09)', () => {
    for (const badSpace of ['toString', 'constructor', 'valueOf', 'hasOwnProperty']) {
      expectErrorCode(
        () =>
          serializeAcb({
            version: 1,
            bookId: 9002,
            title: 'ProtoTest',
            prefix: '',
            suffix: '',
            description: '',
            pageSize: 1,
            pageSelectorOffset: 0,
            colorSpace: badSpace as never,
            isSpot: true,
            entries: [],
          }),
        'UNSUPPORTED_COLOR_SPACE',
      );
    }
  });

  it('fails fast with FILE_TOO_LARGE when header strings alone exceed ACB_MAX_FILE_BYTES (P30-T34)', () => {
    expectErrorCode(
      () =>
        serializeAcb({
          version: 1,
          bookId: 9003,
          title: 'A'.repeat(11 * 1024 * 1024),
          prefix: '',
          suffix: '',
          description: '',
          pageSize: 1,
          pageSelectorOffset: 0,
          colorSpace: 'RGB',
          isSpot: true,
          entries: [],
        }),
      'FILE_TOO_LARGE',
    );
  });

  it('keeps serializeAcb pageSize/pageSelectorOffset validation strict (P32-T24)', () => {
    expectErrorCode(
      () =>
        serializeAcb({
          version: 1,
          bookId: 9004,
          title: 'Strict',
          prefix: '',
          suffix: '',
          description: '',
          pageSize: 0,
          pageSelectorOffset: 0,
          colorSpace: 'RGB',
          isSpot: true,
          entries: [{ name: 'Red', code: 'R1', channels: { r: 255, g: 0, b: 0 } }],
        }),
      'INVALID_BOOK_FIELD',
    );
    expectErrorCode(
      () =>
        serializeAcb({
          version: 1,
          bookId: 9004,
          title: 'Strict',
          prefix: '',
          suffix: '',
          description: '',
          pageSize: 5,
          pageSelectorOffset: 5,
          colorSpace: 'RGB',
          isSpot: true,
          entries: [{ name: 'Red', code: 'R1', channels: { r: 255, g: 0, b: 0 } }],
        }),
      'INVALID_BOOK_FIELD',
    );
  });

  it('rejects lone UTF-16 surrogates and supports allowNonStandardPageSelector round-trip (P37-T12, P37-T13)', () => {
    const baseBook: AcbRgbColorBook = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{ name: 'Red', code: 'R1', channels: { r: 255, g: 0, b: 0 } }],
    };
    expectErrorCode(() => serializeAcb({ ...baseBook, title: '\ud800' }), 'INVALID_BOOK_FIELD');
    expectErrorCode(() => serializeAcb({ ...baseBook, title: '\udc00' }), 'INVALID_BOOK_FIELD');
    const emojiRoundTrip = parseAcb(serializeAcb({ ...baseBook, title: '😀' }));
    expect(emojiRoundTrip.title).toBe('😀');

    const nonStandard: AcbRgbColorBook = { ...baseBook, pageSize: 0, pageSelectorOffset: 0 };
    expectErrorCode(() => serializeAcb(nonStandard), 'INVALID_BOOK_FIELD');
    const encoded = serializeAcb(nonStandard, { allowNonStandardPageSelector: true });
    const decoded = parseAcb(encoded, { allowNonStandardPageSelector: true });
    expect(decoded.pageSize).toBe(0);
    expect(decoded.pageSelectorOffset).toBe(0);
  });

  it('snapshots book.entries, entry, and rawCode once to prevent TOCTOU TypeErrors (P44 / ACB-01, ACB-02)', () => {
    let entriesReads = 0;
    const stableEntries: AcbRgbColorBook['entries'] = [
      { name: 'Red', code: 'R1', channels: { r: 255, g: 0, b: 0 } },
    ];
    const bookWithMutatingGetter: Record<string, unknown> = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
    };
    Object.defineProperty(bookWithMutatingGetter, 'entries', {
      enumerable: true,
      get() {
        entriesReads += 1;
        return entriesReads === 1 ? stableEntries : null;
      },
    });
    expect(() => serializeAcb(bookWithMutatingGetter as unknown as AcbRgbColorBook)).not.toThrow();

    let rawCodeReads = 0;
    const validRaw = new Uint8Array([0x52, 0x31, 0x20, 0x20, 0x20, 0x20]);
    const entryWithMutatingRawCode: Record<string, unknown> = {
      name: 'Red',
      code: 'R1',
      channels: { r: 255, g: 0, b: 0 },
    };
    Object.defineProperty(entryWithMutatingRawCode, 'rawCode', {
      enumerable: true,
      get() {
        rawCodeReads += 1;
        return rawCodeReads <= 1 ? validRaw : undefined;
      },
    });
    const out = serializeAcb({
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [entryWithMutatingRawCode as unknown as AcbRgbColorBook['entries'][number]],
    });
    expect(rawCodeReads).toBe(1);
    expect(parseAcb(out).entries[0]?.code).toBe('R1');
  });

  it('locks Pass 1 to colorCount and reads raw* and isSpacer once (P45-T09..T11)', () => {
    // P45-T09: entries.push inside getter does not desync header colorCount
    const pushingEntries: AcbRgbColorBook['entries'] = [];
    const pushingEntry: Record<string, unknown> = {
      code: 'P1',
      channels: { r: 10, g: 20, b: 30 },
    };
    let pushed = false;
    Object.defineProperty(pushingEntry, 'name', {
      enumerable: true,
      get() {
        if (!pushed) {
          pushed = true;
          pushingEntries.push({ name: 'Extra', code: 'E1', channels: { r: 1, g: 2, b: 3 } });
        }
        return 'First';
      },
    });
    pushingEntries.push(pushingEntry as unknown as AcbRgbColorBook['entries'][number]);
    const pushedBytes = serializeAcb({
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: pushingEntries,
    });
    expect(parseAcb(pushedBytes).entries).toHaveLength(1);

    // P45-T10: raw* fields read exactly once each
    const rawReads = { rawTitle: 0, rawPrefix: 0, rawSuffix: 0, rawDescription: 0 };
    const bookWithRawGetters: Record<string, unknown> = {
      ...baseMeta,
      colorSpace: 'RGB',
      isSpot: true,
      entries: [{ name: 'Red', code: 'R1', channels: { r: 255, g: 0, b: 0 } }],
    };
    for (const key of Object.keys(rawReads) as Array<keyof typeof rawReads>) {
      Object.defineProperty(bookWithRawGetters, key, {
        enumerable: true,
        get() {
          rawReads[key] += 1;
          return undefined;
        },
      });
    }
    serializeAcb(bookWithRawGetters as unknown as AcbRgbColorBook);
    expect(rawReads).toEqual({ rawTitle: 1, rawPrefix: 1, rawSuffix: 1, rawDescription: 1 });

    // P45-T11: entry.isSpacer read exactly once
    let isSpacerReads = 0;
    const spacerEntry: Record<string, unknown> = {
      name: '',
      code: '',
      channels: { r: 0, g: 0, b: 0 },
    };
    Object.defineProperty(spacerEntry, 'isSpacer', {
      enumerable: true,
      get() {
        isSpacerReads += 1;
        return isSpacerReads === 1 ? true : false;
      },
    });
    expect(() =>
      serializeAcb({
        ...baseMeta,
        colorSpace: 'RGB',
        isSpot: true,
        entries: [spacerEntry as unknown as AcbRgbColorBook['entries'][number]],
      }),
    ).not.toThrow();
    expect(isSpacerReads).toBe(1);
  });

  it('rejects lone UTF-16 surrogates before buffer allocation in Pass 1 (P46 / WU-P46-07)', () => {
    expectErrorCode(
      () =>
        serializeAcb({
          version: 1,
          bookId: 9046,
          title: 'Bad\uD800Title',
          prefix: '',
          suffix: '',
          description: '',
          pageSize: 1,
          pageSelectorOffset: 0,
          colorSpace: 'RGB',
          isSpot: true,
          entries: [],
        }),
      'INVALID_BOOK_FIELD',
    );
    expectErrorCode(
      () =>
        serializeAcb({
          version: 1,
          bookId: 9047,
          title: 'Valid',
          prefix: '',
          suffix: '',
          description: '',
          pageSize: 1,
          pageSelectorOffset: 0,
          colorSpace: 'RGB',
          isSpot: true,
          entries: [{ name: 'Bad\uDC00Entry', code: 'E1', channels: { r: 1, g: 2, b: 3 } }],
        }),
      'INVALID_BOOK_FIELD',
    );
  });

  it('rejects non-boolean isSpacer in resolveEntryName (P47 / WU-P47-14)', () => {
    expect(() =>
      serializeAcb({
        version: 1,
        bookId: 9048,
        title: 'Valid',
        prefix: '',
        suffix: '',
        description: '',
        pageSize: 1,
        pageSelectorOffset: 0,
        colorSpace: 'RGB',
        isSpot: true,
        entries: [
          {
            name: 'Spot',
            code: 'S1',
            isSpacer: 1 as unknown as boolean,
            channels: { r: 1, g: 2, b: 3 },
          },
        ],
      }),
    ).toThrow(/boolean/);
  });
});
