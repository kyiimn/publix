import { describe, expect, it } from 'vitest';
import { ACB_MAX_FILE_BYTES, AcbError, parseAcbBookId, type AcbErrorCode } from './acb-types.js';
import { parseAcb } from './acb-parser.js';

type RecordSpec = {
  name: string;
  codeBytes: number[];
  channels: number[];
};

type BuildOptions = {
  signature?: string;
  version?: number;
  bookId?: number;
  rawTitle?: string;
  prefix?: string;
  suffix?: string;
  description?: string;
  colorSpaceCode?: number;
  pageSize?: number;
  pageSelectorOffset?: number;
  records?: RecordSpec[];
  colorCount?: number;
  trailer?: string;
};

const codeBytes = (text: string): number[] => {
  const padded = new Array<number>(6).fill(0x20);
  for (let index = 0; index < text.length; index++) {
    padded[index] = text.charCodeAt(index);
  }
  return padded;
};

const buildAcbBytes = (options: BuildOptions = {}): Uint8Array => {
  const bytes: number[] = [];
  const pushAscii = (text: string): void => {
    for (let index = 0; index < text.length; index++) {
      bytes.push(text.charCodeAt(index));
    }
  };
  const pushUint16 = (value: number): void => {
    bytes.push((value >>> 8) & 0xff, value & 0xff);
  };
  const pushUint32 = (value: number): void => {
    bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
  };
  const pushUnicode = (text: string): void => {
    pushUint32(text.length);
    for (let index = 0; index < text.length; index++) {
      const unit = text.charCodeAt(index);
      bytes.push((unit >>> 8) & 0xff, unit & 0xff);
    }
  };

  pushAscii(options.signature ?? '8BCB');
  pushUint16(options.version ?? 1);
  pushUint16(options.bookId ?? 7);
  pushUnicode(options.rawTitle ?? 'Test Book');
  pushUnicode(options.prefix ?? '');
  pushUnicode(options.suffix ?? '');
  pushUnicode(options.description ?? '');
  const records = options.records ?? [];
  pushUint16(options.colorCount ?? records.length);
  pushUint16(options.pageSize ?? 7);
  pushUint16(options.pageSelectorOffset ?? 0);
  pushUint16(options.colorSpaceCode ?? 0);
  for (const record of records) {
    pushUnicode(record.name);
    bytes.push(...record.codeBytes);
    bytes.push(...record.channels);
  }
  if (options.trailer !== undefined) {
    pushAscii(options.trailer);
  }
  return new Uint8Array(bytes);
};

const captureAcbError = (fn: () => unknown): AcbError => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AcbError);
    return error as AcbError;
  }
  throw new Error('Expected parseAcb to throw AcbError');
};

const expectErrorCode = (fn: () => unknown, code: AcbErrorCode): void => {
  const error = captureAcbError(fn);
  expect(error.code).toBe(code);
  expect(error.message).toContain(code);
};

describe('AcbError', () => {
  it('constructs with a code-only message when no detail is supplied', () => {
    const error = new AcbError('INVALID_SIGNATURE');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AcbError');
    expect(error.code).toBe('INVALID_SIGNATURE');
    expect(error.message).toBe('ACB INVALID_SIGNATURE');
  });
});

describe('parseAcb — metadata and strings', () => {
  it('parses a valid RGB book with UTF-16BE Korean/symbol strings and localization-title cleanup', () => {
    const rawTitle = '$$$/ColorBook/Name=한글 스팟 · 기호';
    const bytes = buildAcbBytes({
      bookId: 42,
      rawTitle,
      prefix: 'PRE·',
      suffix: '·SUF',
      description: '설명 — test',
      pageSize: 9,
      pageSelectorOffset: 2,
      colorSpaceCode: 0,
      records: [
        { name: '빨강 ①', codeBytes: codeBytes('R1'), channels: [10, 20, 30] },
        { name: '', codeBytes: codeBytes(''), channels: [0, 0, 0] },
        { name: 'Blue', codeBytes: codeBytes('BLUE12'), channels: [0, 128, 255] },
      ],
      trailer: 'spflspot',
    });

    const book = parseAcb(bytes);
    expect(book.version).toBe(1);
    expect(book.bookId).toBe(42);
    expect(book.rawTitle).toBe(rawTitle);
    expect(book.title).toBe('한글 스팟 · 기호');
    expect(book.prefix).toBe('PRE·');
    expect(book.suffix).toBe('·SUF');
    expect(book.description).toBe('설명 — test');
    expect(book.pageSize).toBe(9);
    expect(book.pageSelectorOffset).toBe(2);
    expect(book.colorSpace).toBe('RGB');
    expect(book.isSpot).toBe(true);
    expect(book.entries).toHaveLength(3);

    if (book.colorSpace !== 'RGB') throw new Error('Expected RGB book');
    expect(book.entries[0]).toMatchObject({
      name: '빨강 ①',
      code: 'R1',
      isSpacer: false,
      channels: { r: 10, g: 20, b: 30 },
    });
    expect(book.entries[1]).toMatchObject({ name: '', code: '', isSpacer: true });
    expect(book.entries[2]).toMatchObject({
      name: 'Blue',
      code: 'BLUE12',
      isSpacer: false,
      channels: { r: 0, g: 128, b: 255 },
    });
  });

  it('strips localization keys from prefix/suffix/description and preserves raw originals', () => {
    const rawTitle = '$$$/CB/Title=PANTONE Solid Coated';
    const rawPrefix = '$$$/CB/Prefix=PANTONE ';
    const rawSuffix = '$$$/CB/Suffix= C';
    const rawDescription = '$$$/CB/Desc=Copyright Pantone, Inc.';
    const book = parseAcb(
      buildAcbBytes({
        rawTitle,
        prefix: rawPrefix,
        suffix: rawSuffix,
        description: rawDescription,
      }),
    );

    expect(book.title).toBe('PANTONE Solid Coated');
    expect(book.prefix).toBe('PANTONE ');
    expect(book.suffix).toBe(' C');
    expect(book.description).toBe('Copyright Pantone, Inc.');
    expect(book.rawTitle).toBe(rawTitle);
    expect(book.rawPrefix).toBe(rawPrefix);
    expect(book.rawSuffix).toBe(rawSuffix);
    expect(book.rawDescription).toBe(rawDescription);
  });

  it('keeps plain prefix/suffix/description unchanged and mirrors them in raw fields', () => {
    const book = parseAcb(buildAcbBytes({ prefix: 'Pre', suffix: 'Suf', description: 'Desc' }));
    expect(book.prefix).toBe('Pre');
    expect(book.suffix).toBe('Suf');
    expect(book.description).toBe('Desc');
    expect(book.rawPrefix).toBe('Pre');
    expect(book.rawSuffix).toBe('Suf');
    expect(book.rawDescription).toBe('Desc');
  });

  it('handles Unicode strings spanning multiple 4096-unit read chunks', () => {
    const longTitle = '가'.repeat(5000);
    const book = parseAcb(buildAcbBytes({ rawTitle: longTitle }));
    expect(book.title).toBe(longTitle);
    expect(book.title).toHaveLength(5000);
  });

  it('keeps a non-localized raw title and a key without "=" unchanged', () => {
    expect(parseAcb(buildAcbBytes({ rawTitle: 'Plain Title' })).title).toBe('Plain Title');
    expect(parseAcb(buildAcbBytes({ rawTitle: '$$$/KeyWithoutEquals' })).title).toBe(
      '$$$/KeyWithoutEquals',
    );
  });
});

describe('parseAcb — channel decoding', () => {
  it('decodes CMYK inverted bytes with exact floating-point percentages', () => {
    const book = parseAcb(
      buildAcbBytes({
        colorSpaceCode: 2,
        records: [
          { name: 'Full', codeBytes: codeBytes('C1'), channels: [0, 0, 0, 0] },
          { name: 'None', codeBytes: codeBytes('C2'), channels: [255, 255, 255, 255] },
          { name: 'Mid', codeBytes: codeBytes('C3'), channels: [128, 128, 128, 128] },
          { name: 'Mixed', codeBytes: codeBytes('C4'), channels: [0, 64, 128, 255] },
        ],
      }),
    );
    if (book.colorSpace !== 'CMYK') throw new Error('Expected CMYK book');

    const [full, none, mid, mixed] = book.entries;
    if (full === undefined || none === undefined || mid === undefined || mixed === undefined) {
      throw new Error('Expected four entries');
    }
    expect(full.channels).toEqual({ c: 100, m: 100, y: 100, k: 100 });
    expect(none.channels).toEqual({ c: 0, m: 0, y: 0, k: 0 });
    expect(mid.channels.c).toBeCloseTo(((255 - 128) / 255) * 100, 10);
    expect(mid.channels.c).toBeCloseTo(49.8039, 3);
    expect(mixed.channels).toEqual({
      c: 100,
      m: ((255 - 64) / 255) * 100,
      y: ((255 - 128) / 255) * 100,
      k: 0,
    });
  });

  it('decodes Lab byte boundaries and midpoint', () => {
    const book = parseAcb(
      buildAcbBytes({
        colorSpaceCode: 7,
        records: [
          { name: 'MinLab', codeBytes: codeBytes('L1'), channels: [0, 0, 255] },
          { name: 'MidLab', codeBytes: codeBytes('L2'), channels: [128, 128, 128] },
          { name: 'MaxLab', codeBytes: codeBytes('L3'), channels: [255, 255, 0] },
        ],
      }),
    );
    if (book.colorSpace !== 'LAB') throw new Error('Expected LAB book');

    const [minLab, midLab, maxLab] = book.entries;
    if (minLab === undefined || midLab === undefined || maxLab === undefined) {
      throw new Error('Expected three entries');
    }
    expect(minLab.channels).toEqual({ l: 0, a: -128, b: 127 });
    expect(midLab.channels.l).toBeCloseTo((128 / 255) * 100, 10);
    expect(midLab.channels.a).toBe(0);
    expect(midLab.channels.b).toBe(0);
    expect(maxLab.channels).toEqual({ l: 100, a: 127, b: -128 });
  });
});

describe('parseAcb — code preservation and spacers', () => {
  it('trims Latin-1 codes while preserving the original six bytes and spacer records', () => {
    const latinCode = [0x41, 0x42, 0xc9, 0x20, 0x20, 0x20]; // "ABÉ   "
    const spacerCode = [0x20, 0x20, 0x20, 0x20, 0x20, 0x20];
    const book = parseAcb(
      buildAcbBytes({
        colorSpaceCode: 0,
        records: [
          { name: 'Latin', codeBytes: latinCode, channels: [1, 2, 3] },
          { name: '', codeBytes: spacerCode, channels: [4, 5, 6] },
        ],
      }),
    );
    const [latin, spacer] = book.entries;
    if (latin === undefined || spacer === undefined) throw new Error('Expected two entries');

    expect(latin.code).toBe('ABÉ');
    expect(Array.from(latin.rawCode ?? [])).toEqual(latinCode);
    expect(latin.isSpacer).toBe(false);
    expect(spacer.name).toBe('');
    expect(spacer.code).toBe('');
    expect(Array.from(spacer.rawCode ?? [])).toEqual(spacerCode);
    expect(spacer.isSpacer).toBe(true);
    expect(spacer.channels).toEqual({ r: 4, g: 5, b: 6 });
  });
});

describe('parseAcb — trailer handling', () => {
  const base = {
    colorSpaceCode: 0,
    records: [{ name: 'Red', codeBytes: codeBytes('R1'), channels: [255, 0, 0] }],
  };

  it('sets isSpot true for spflspot and when no trailer is present', () => {
    expect(parseAcb(buildAcbBytes({ ...base, trailer: 'spflspot' })).isSpot).toBe(true);
    expect(parseAcb(buildAcbBytes(base)).isSpot).toBe(true);
  });

  it('sets isSpot false for spflproc', () => {
    expect(parseAcb(buildAcbBytes({ ...base, trailer: 'spflproc' })).isSpot).toBe(false);
  });

  it('rejects an invalid trailer signature or kind', () => {
    expectErrorCode(() => parseAcb(buildAcbBytes({ ...base, trailer: 'xxxxspot' })), 'INVALID_TRAILER');
    expectErrorCode(() => parseAcb(buildAcbBytes({ ...base, trailer: 'spflxxxx' })), 'INVALID_TRAILER');
  });

  it('rejects a truncated trailer (1–7 trailing bytes)', () => {
    expectErrorCode(() => parseAcb(buildAcbBytes({ ...base, trailer: 'spfl' })), 'TRUNCATED_FILE');
  });
});

describe('parseAcb — error codes', () => {
  it('rejects invalid signature', () => {
    expectErrorCode(() => parseAcb(buildAcbBytes({ signature: 'XXXX' })), 'INVALID_SIGNATURE');
  });

  it('rejects unsupported versions', () => {
    expectErrorCode(() => parseAcb(buildAcbBytes({ version: 2 })), 'UNSUPPORTED_VERSION');
  });

  it('rejects unsupported color spaces', () => {
    expectErrorCode(() => parseAcb(buildAcbBytes({ colorSpaceCode: 5 })), 'UNSUPPORTED_COLOR_SPACE');
  });

  it('rejects files shorter than 4 bytes or 8 bytes', () => {
    expectErrorCode(() => parseAcb(new Uint8Array(0)), 'TRUNCATED_FILE');
    expectErrorCode(() => parseAcb(new Uint8Array([0x38, 0x42])), 'TRUNCATED_FILE');
    expectErrorCode(() => parseAcb(new Uint8Array([0x38, 0x42, 0x43, 0x42, 0, 1])), 'TRUNCATED_FILE');
  });

  it('rejects files over the 20 MB defensive limit', () => {
    expectErrorCode(
      () => parseAcb(new Uint8Array(ACB_MAX_FILE_BYTES + 1)),
      'FILE_TOO_LARGE',
    );
  });

  it('rejects truncated Unicode strings and records', () => {
    const valid = buildAcbBytes({
      rawTitle: 'A very long title that will be cut in half',
      colorSpaceCode: 2,
      records: [{ name: 'Color', codeBytes: codeBytes('C1'), channels: [1, 2, 3, 4] }],
    });
    // Cut inside the title string's declared UTF-16BE payload.
    expectErrorCode(() => parseAcb(valid.slice(0, 20)), 'TRUNCATED_FILE');
    // Cut inside the record's channel bytes (no trailer present).
    expectErrorCode(() => parseAcb(valid.slice(0, valid.length - 1)), 'TRUNCATED_FILE');
  });

  it('rejects trailing bytes after spfl trailer (P1-M8)', () => {
    const valid = buildAcbBytes({
      colorSpaceCode: 2,
      records: [{ name: 'Color', codeBytes: codeBytes('C1'), channels: [1, 2, 3, 4] }],
      trailer: 'spflspot',
    });
    const withGarbage = new Uint8Array(valid.length + 1);
    withGarbage.set(valid, 0);
    withGarbage[valid.length] = 0x58;
    expectErrorCode(() => parseAcb(withGarbage), 'INVALID_TRAILER');
  });

  it('rejects pageSize=0 with colorCount>0 and pageSelectorOffset>=pageSize (P1-L15)', () => {
    const zeroPage = buildAcbBytes({
      colorSpaceCode: 2,
      pageSize: 0,
      pageSelectorOffset: 0,
      records: [{ name: 'Color', codeBytes: codeBytes('C1'), channels: [1, 2, 3, 4] }],
    });
    expectErrorCode(() => parseAcb(zeroPage), 'INVALID_BOOK_FIELD');

    const badOffset = buildAcbBytes({
      colorSpaceCode: 2,
      pageSize: 5,
      pageSelectorOffset: 5,
      records: [{ name: 'Color', codeBytes: codeBytes('C1'), channels: [1, 2, 3, 4] }],
    });
    expectErrorCode(() => parseAcb(badOffset), 'INVALID_BOOK_FIELD');
  });

  it('rejects leading-zero non-canonical bookId strings in parseAcbBookId (WU-P15.1-03 / P15-L4)', () => {
    expect(parseAcbBookId('0')).toBe(0);
    expect(parseAcbBookId('3002')).toBe(3002);
    expectErrorCode(() => parseAcbBookId('0007'), 'INVALID_BOOK_FIELD');
    expectErrorCode(() => parseAcbBookId('00'), 'INVALID_BOOK_FIELD');
  });

  it('rejects pageSelectorOffset > 0 when colorCount === 0 and pageSize === 0 (WU-P19-08 / W4-L3)', () => {
    const bad = buildAcbBytes({
      colorSpaceCode: 2,
      pageSize: 0,
      pageSelectorOffset: 1,
      records: [],
    });
    expectErrorCode(() => parseAcb(bad), 'INVALID_BOOK_FIELD');
  });

  it('throws AcbError(INVALID_INPUT) for null or non-Uint8Array inputs (P22-T05)', () => {
    for (const bad of [null, undefined, '8BCB', 123, {}]) {
      expect(() => parseAcb(bad as unknown as Uint8Array)).toThrow(AcbError);
      try {
        parseAcb(bad as unknown as Uint8Array);
      } catch (error) {
        expect(error).toBeInstanceOf(AcbError);
        expect((error as AcbError).code).toBe('INVALID_INPUT');
      }
    }
  });

  it('rejects control bytes and interior NUL in parsed 6-byte color codes while keeping padding/Latin-1 (P30-T32, T33, P36-T13)', () => {
    const validLatin1 = buildAcbBytes({
      colorSpaceCode: 2,
      pageSize: 1,
      pageSelectorOffset: 0,
      records: [{ name: 'Latin', codeBytes: [0x00, 0xc0, 0xe9, 0x41, 0x20, 0x20], channels: [1, 2, 3, 4] }],
    });
    expect(() => parseAcb(validLatin1)).not.toThrow();

    for (const badCode of [
      [0x41, 0x00, 0x42, 0x20, 0x20, 0x20],
      [0x41, 0x07, 0x20, 0x20, 0x20, 0x20],
      [0x41, 0x7f, 0x20, 0x20, 0x20, 0x20],
      [0x41, 0x80, 0x20, 0x20, 0x20, 0x20],
      [0x41, 0x85, 0x20, 0x20, 0x20, 0x20],
    ]) {
      const bad = buildAcbBytes({
        colorSpaceCode: 2,
        pageSize: 1,
        pageSelectorOffset: 0,
        records: [{ name: 'Bad', codeBytes: badCode, channels: [1, 2, 3, 4] }],
      });
      expectErrorCode(() => parseAcb(bad), 'INVALID_COLOR_CODE');
    }
  });

  it('supports opt-in allowNonStandardPageSelector while keeping strict default (P32-T21..T23)', () => {
    const zeroPageSize = buildAcbBytes({
      colorSpaceCode: 2,
      pageSize: 0,
      pageSelectorOffset: 0,
      records: [{ name: 'Color', codeBytes: codeBytes('C1'), channels: [1, 2, 3, 4] }],
    });
    expectErrorCode(() => parseAcb(zeroPageSize), 'INVALID_BOOK_FIELD');
    const relaxedZero = parseAcb(zeroPageSize, { allowNonStandardPageSelector: true });
    expect(relaxedZero.pageSize).toBe(0);

    const offsetGePageSize = buildAcbBytes({
      colorSpaceCode: 2,
      pageSize: 5,
      pageSelectorOffset: 5,
      records: [{ name: 'Color', codeBytes: codeBytes('C1'), channels: [1, 2, 3, 4] }],
    });
    expectErrorCode(() => parseAcb(offsetGePageSize), 'INVALID_BOOK_FIELD');
    const relaxedOffset = parseAcb(offsetGePageSize, { allowNonStandardPageSelector: true });
    expect(relaxedOffset.pageSelectorOffset).toBe(5);
  });

  it('rejects lone UTF-16 surrogates while preserving valid surrogate pairs (P37-T12)', () => {
    expectErrorCode(() => parseAcb(buildAcbBytes({ rawTitle: '\ud800' })), 'INVALID_BOOK_FIELD');
    expectErrorCode(() => parseAcb(buildAcbBytes({ rawTitle: '\udc00' })), 'INVALID_BOOK_FIELD');
    const validEmoji = parseAcb(buildAcbBytes({ rawTitle: '😀' }));
    expect(validEmoji.title).toBe('😀');
  });

  it('copies rawCode when parsing a Node.js Buffer so caller mutation cannot alias entry.rawCode (P43 / ACB-01)', () => {
    const valid = buildAcbBytes({
      colorSpaceCode: 2,
      pageSize: 1,
      pageSelectorOffset: 0,
      records: [{ name: 'Spot 1', codeBytes: codeBytes('S1'), channels: [1, 2, 3, 4] }],
    });
    const callerBuffer = Buffer.from(valid);
    const parsed = parseAcb(callerBuffer);
    const rawCode = parsed.entries[0]?.rawCode;
    expect(rawCode).toBeDefined();
    const before = Array.from(rawCode!);
    callerBuffer.fill(0x5a);
    expect(Array.from(rawCode!)).toEqual(before);
    expect(rawCode!.buffer).not.toBe(callerBuffer.buffer);
  });
});
