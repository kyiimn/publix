import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

const warnSpy = vi.hoisted(() => vi.fn());
vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: warnSpy,
      error: vi.fn(),
    }),
  };
});

import { readContentOperations, getOperandText, type ContentOperand, type ContentOperation } from './pdf-content-reader.js';

const parse = (content: string | Buffer): ContentOperation[] =>
  readContentOperations(typeof content === 'string' ? Buffer.from(content, 'latin1') : content);

describe('readContentOperations — 콘텐츠 연산자 리더', () => {
  it('리터럴·hex·이스케이프·escaped CRLF·배열의 문자 코드 바이트를 피연산자로 유지한다', () => {
    const ops = parse('BT /F1 12 Tf (A\\101\\1\\\r\nB) Tj <4263> Tj [(x) -20 <79>] TJ ET');
    const strings: Buffer[] = [];
    const collect = (operand: ContentOperand): void => {
      if (operand.kind === 'string') strings.push(operand.bytes);
      else if (operand.kind === 'array') operand.items.forEach(collect);
    };
    for (const op of ops) {
      if (op.kind === 'operator') op.operands.forEach(collect);
    }
    expect(strings.map((s) => [...s])).toEqual([
      [0x41, 0x41, 0x01, 0x42],
      [0x42, 0x63],
      [0x78],
      [0x79],
    ]);
  });

  it('주석을 버리고 중첩 배열·이름을 파싱한다', () => {
    const ops = parse('% comment\nq 1 0 0 1 0 0 cm /CS1 cs 0.5 scn Q');
    const names = ops
      .filter((op): op is Extract<ContentOperation, { kind: 'operator' }> => op.kind === 'operator')
      .map((op) => op.name);
    expect(names).toEqual(['q', 'cm', 'cs', 'scn', 'Q']);
    const cs = ops.find((op) => op.kind === 'operator' && op.name === 'cs');
    expect(cs?.kind === 'operator' ? getOperandText(cs.operands[0]) : undefined).toBe('CS1');
  });

  it('Flate 인라인 이미지 데이터 안의 가짜 ` EI `와 후행 바이트를 검증한다 (H5)', () => {
    const payload = Buffer.from('A EI B', 'latin1');
    const compressed = deflateSync(payload, { level: 0 });
    expect(compressed.includes(Buffer.from(' EI '))).toBe(true);
    const content = Buffer.concat([
      Buffer.from('BI /W 6 /H 1 /BPC 8 /CS /G /F /FlateDecode ID ', 'latin1'),
      compressed,
      Buffer.from(' EI Q', 'latin1'),
    ]);
    const ops = parse(content);
    expect(ops[0]?.kind).toBe('inlineImage');
    expect(ops[1]?.kind === 'operator' ? ops[1].name : undefined).toBe('Q');
    if (ops[0]?.kind === 'inlineImage') {
      expect(ops[0].data.equals(compressed)).toBe(true);
    }

    // Trailing unconsumed bytes after a valid zlib stream must NOT be accepted (H5)
    const twoInline = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F /FlateDecode ID ', 'latin1'),
      deflateSync(Buffer.from([0x10])),
      Buffer.from(' EI ', 'latin1'),
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F /FlateDecode ID ', 'latin1'),
      deflateSync(Buffer.from([0x20])),
      Buffer.from(' EI', 'latin1'),
    ]);
    const twoOps = parse(twoInline);
    expect(twoOps).toHaveLength(2);
    expect(twoOps[0]?.kind).toBe('inlineImage');
    expect(twoOps[1]?.kind).toBe('inlineImage');

    // Single inline image with trailing junk inside candidate slice must throw
    const trailingJunk = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F /FlateDecode ID ', 'latin1'),
      deflateSync(Buffer.from([0x10])),
      Buffer.from('JUNK EI', 'latin1'),
    ]);
    expect(() => parse(trailingJunk)).toThrow('cannot determine FlateDecode');
  });

  it('비압축 인라인 이미지의 행 크기로 데이터를 소비하고 CalGray/CalRGB/Lab을 지원한다 (M11)', () => {
    const rgb = parse('BI /W 2 /H 2 /BPC 8 /CS /RGB ID \x01\x02\x03\x04\x05\x06\x01\x02\x03\x04\x05\x07 EI');
    expect(rgb).toHaveLength(1);
    if (rgb[0]?.kind === 'inlineImage') {
      expect(rgb[0].data.length).toBe(12);
      expect(rgb[0].data[11]).toBe(0x07);
    }

    expect(parse('BI /W 2 /H 1 /BPC 8 /CS [/CalGray << >>] ID \x01\x02 EI')).toHaveLength(1);
    expect(parse('BI /W 1 /H 1 /BPC 8 /CS [/CalRGB << >>] ID \x01\x02\x03 EI')).toHaveLength(1);
    expect(parse('BI /W 1 /H 1 /BPC 8 /CS [/Lab << >>] ID \x01\x02\x03 EI')).toHaveLength(1);
    expect(() => parse('BI /W 2 /H 1 /BPC 8 /CS /CalGray ID \x01\x02 EI')).toThrow('cannot determine');
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /CalRGB ID \x01\x02\x03 EI')).toThrow('cannot determine');
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /Lab ID \x01\x02\x03 EI')).toThrow('cannot determine');
  });

  it('지원되지 않거나 알 수 없는 인라인 필터(LZW/CCF 등)를 결정적으로 거부한다 (H4)', () => {
    expect(() => parse('BI /W 2 /H 1 /BPC 8 /CS /G /F /LZWDecode ID abc EI')).toThrow('unsupported inline image filter');
    expect(() => parse('BI /W 2 /H 1 /BPC 8 /CS /G /F /CCF ID abc EI BI /W 2 /H 1 /BPC 8 /CS /G /F /CCF ID def EI')).toThrow('unsupported inline image filter "CCF"');
    expect(() => parse('BI /W 2 /H 1 /CS /UnknownCS ID abcdef EI')).toThrow('cannot determine');
  });

  it('잘못된 W/H/BPC와 중첩 깊이 한도를 거부한다 (M10/M11)', () => {
    expect(() => parse('BI /W 0 /H 1 /BPC 8 /CS /G ID x EI')).toThrow('positive integers');
    expect(() => parse('BI /W 1.5 /H 1 /BPC 8 /CS /G ID x EI')).toThrow('positive integers');
    expect(() => parse('BI /W 1 /H -2 /BPC 8 /CS /G ID x EI')).toThrow('positive integers');
    expect(() => parse('BI /W 1 /H 1 /BPC 0 /CS /G ID x EI')).toThrow('BitsPerComponent');

    const tooDeep = `${'['.repeat(65)}${']'.repeat(65)} Q`;
    expect(() => parse(tooDeep)).toThrow('nesting depth exceeds 64');
  });

  it('EI 앞에 공백이 없는 인라인 이미지를 거부한다', () => {
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G ID \x01EI')).toThrow('whitespace');
  });

  it('ASCIIHexDecode / ASCII85Decode / RunLengthDecode / DCTDecode 인라인 이미지를 처리한다', () => {
    const ahx = parse('BI /W 2 /H 1 /BPC 8 /CS /G /F /ASCIIHexDecode ID 4142> EI');
    expect(ahx[0]?.kind).toBe('inlineImage');
    if (ahx[0]?.kind === 'inlineImage') expect(ahx[0].data.toString('latin1')).toBe('4142>');

    const a85 = parse('BI /W 2 /H 1 /BPC 8 /CS /G /F /ASCII85Decode ID abc~> EI');
    expect(a85[0]?.kind).toBe('inlineImage');
    if (a85[0]?.kind === 'inlineImage') expect(a85[0].data.toString('latin1')).toBe('abc~>');

    // Literal run (len=2 => 3 literal bytes), repeat run (len=253 => 1 repeated byte), then EOD (128).
    const rlPayload = Buffer.from([2, 0x11, 0x22, 0x33, 253, 0xaa, 0x80]);
    const rl = parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /RunLengthDecode ID ', 'latin1'),
      rlPayload,
      Buffer.from(' EI', 'latin1'),
    ]));
    expect(rl[0]?.kind).toBe('inlineImage');
    if (rl[0]?.kind === 'inlineImage') {
      expect(rl[0].data.equals(rlPayload)).toBe(true);
    }

    // Valid JPEG with APP0/COM segment containing false 0xFF 0xD9 bytes and SOS entropy data.
    const dctPayload = Buffer.from([
      0xff, 0xd8, // SOI
      0xff, 0xfe, 0x00, 0x06, 0xff, 0xd9, 0x20, 0x45, // COM segment containing false EOI
      0xff, 0xda, 0x00, 0x02, // SOS header
      0xff, 0x00, 0x12, // byte-stuffed 0xFF and entropy byte
      0xff, 0xd9, // real EOI
    ]);
    const dct = parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /DCTDecode ID ', 'latin1'),
      dctPayload,
      Buffer.from(' EI', 'latin1'),
    ]));
    expect(dct[0]?.kind).toBe('inlineImage');
    if (dct[0]?.kind === 'inlineImage') {
      expect(dct[0].data.equals(dctPayload)).toBe(true);
    }

    // Missing JPEG SOI must be rejected for DCTDecode.
    expect(() => parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /DCTDecode ID ', 'latin1'),
      Buffer.from([0x00, 0x01, 0xff, 0xd9]),
      Buffer.from(' EI', 'latin1'),
    ]))).toThrow('JPEG SOI');

    // ID + CRLF fallback for uncompressed binary payload whose first byte is 0x0A.
    const crlfPayload = Buffer.from([0x0a, 0x55]);
    const crlfImg = parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G ID\r\n', 'latin1'),
      Buffer.from([0x55]),
      Buffer.from(' EI', 'latin1'),
    ]));
    expect(crlfImg[0]?.kind).toBe('inlineImage');
    if (crlfImg[0]?.kind === 'inlineImage') {
      expect(crlfImg[0].data.equals(crlfPayload)).toBe(true);
    }

    // DCTDecode with ID\r\n followed directly by JPEG SOI (0xFF 0xD8).
    const dctCrlf = parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /DCTDecode ID\r\n', 'latin1'),
      dctPayload,
      Buffer.from(' EI', 'latin1'),
    ]));
    expect(dctCrlf[0]?.kind).toBe('inlineImage');
    if (dctCrlf[0]?.kind === 'inlineImage') {
      expect(dctCrlf[0].data.equals(dctPayload)).toBe(true);
    }

    // Progressive multi-scan JPEG (SOS -> DHT -> SOS), RST0-RST7, and fill bytes (0xFF 0xFF 0xD9).
    const progressiveJpeg = Buffer.from([
      0xff, 0xd8, // SOI
      0xff, 0xda, 0x00, 0x02, // SOS #1
      0xff, 0xd0, 0x11, 0xff, 0xd7, 0x22, // RST0 & RST7 inside entropy scan
      0xff, 0xc4, 0x00, 0x04, 0x00, 0x01, // DHT terminating scan #1
      0xff, 0xda, 0x00, 0x02, // SOS #2
      0xff, 0x00, 0x33, // stuffed 0xFF byte
      0xff, 0xff, 0xd9, // fill byte + real EOI
    ]);
    const progOps = parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /DCTDecode ID ', 'latin1'),
      progressiveJpeg,
      Buffer.from(' EI', 'latin1'),
    ]));
    expect(progOps[0]?.kind).toBe('inlineImage');
    if (progOps[0]?.kind === 'inlineImage') {
      expect(progOps[0].data.equals(progressiveJpeg)).toBe(true);
    }

    // 0xFF 0x00 outside entropy scan must be rejected.
    expect(() => parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /DCTDecode ID ', 'latin1'),
      Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xff, 0xd9]),
      Buffer.from(' EI', 'latin1'),
    ]))).toThrow('unexpected 0xFF 0x00');
  });

  it('이미지 마스크·종결 누락·후행 피연산자·문법 오류를 처리한다', () => {
    const mask = parse(Buffer.concat([
      Buffer.from('BI /W 8 /H 1 /IM true ID ', 'latin1'),
      Buffer.from([0b10101010]),
      Buffer.from(' EI', 'latin1'),
    ]));
    expect(mask[0]?.kind).toBe('inlineImage');
    if (mask[0]?.kind === 'inlineImage') {
      expect(mask[0].data.equals(Buffer.from([0b10101010]))).toBe(true);
    }

    expect(() => parse('BI /W 2 /H 1 /BPC 8 /CS /G /F /ASCIIHexDecode ID 4142 EI')).toThrow('unterminated ASCIIHex');
    expect(() => parse('BI /W 2 /H 1 /BPC 8 /CS /G /F /ASCII85Decode ID abc EI')).toThrow('unterminated ASCII85');
    expect(() => parse('BI /W 2 /H 1 /BPC 8 /CS /G /F /RunLengthDecode ID \x05abc EI')).toThrow('unterminated RunLength');
    expect(() => parse(Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /RunLengthDecode ID ', 'latin1'),
      Buffer.from([0x0a, 0x01, 0x02]),
    ]))).toThrow('truncated RunLength');
    expect(() => parse('1 2')).toThrow('trailing operands');
    expect(() => parse('(unterminated')).toThrow('unterminated literal string');
    expect(() => parse('<ff')).toThrow('unterminated hex string');
    expect(() => parse('1 BI /W 1 /H 1 /CS /G ID x EI')).toThrow('BI must not follow operands');
    expect(() => parse(')')).toThrow('unexpected delimiter');
    expect(() => parse('[fooBar]')).toThrow('unexpected keyword');
  });

  it('boolean·null·음수 피연산자와 getOperandText를 처리한다', () => {
    const ops = parse('true false null -1.5 2 Q');
    const op = ops[0];
    expect(op?.kind).toBe('operator');
    if (op?.kind === 'operator') {
      expect(op.operands.length).toBe(5);
      expect(op.operands[0]).toEqual({ kind: 'boolean', value: true });
      expect(op.operands[3]).toEqual({ kind: 'number', value: -1.5 });
    }
    expect(getOperandText({ kind: 'boolean', value: true })).toBeUndefined();
    expect(getOperandText({ kind: 'null' })).toBeUndefined();
    expect(getOperandText({ kind: 'number', value: 1 })).toBeUndefined();
    expect(getOperandText({ kind: 'string', bytes: Buffer.from('x') })).toBe('x');
    expect(getOperandText({ kind: 'name', value: 'N' })).toBe('N');
  });

  it('중복 키 처리: 인라인 이미지 중요 키는 거부하고 비핵심 키 및 일반 dict는 warning을 남긴다 (M6/L7)', () => {
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G /CS /RGB ID \x01 EI')).toThrow('duplicate critical key /CS');
    expect(() => parse('BI /W 1 /W 1 /H 1 /BPC 8 /CS /G ID \x01 EI')).toThrow('duplicate critical key /W');
    warnSpy.mockClear();
    const ops = parse('BI /W 1 /H 1 /BPC 8 /CS /G /I false /I true ID \x01 EI');
    expect(ops).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Duplicate key in inline image dictionary',
      expect.objectContaining({ key: 'I' }),
    );
    warnSpy.mockClear();
    const dictOps = parse('<< /A 1 /A 2 >> BDC');
    expect(dictOps).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Duplicate key in content stream dictionary',
      expect.objectContaining({ key: 'A' }),
    );
  });

  it('오버플로 숫자 토큰과 FlateDecode 과다 EI 후보를 결정적으로 거부한다 (M5/L5)', () => {
    const hugeNum = '9'.repeat(400);
    expect(() => parse(`${hugeNum} w`)).toThrow('non-finite numeric operand');
    expect(() => parse(`[${hugeNum}] d`)).toThrow('non-finite numeric operand');

    const fakeEis = Buffer.from('x EI '.repeat(260), 'latin1');
    const flood = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F /Fl ID ', 'latin1'),
      fakeEis,
    ]);
    expect(() => parse(flood)).toThrow('exceeded candidate EI limit');
  });

  it('인라인 이미지 PNG predictor (Columns !== W 포함)·다중 필터·ID 뒤 비공백을 처리한다 (M11)', () => {
    // W=2, H=1, BPC=8, Gray(1), but DP Columns=4 Colors=1 -> 1 filter byte + 4 bytes = 5 bytes
    const compressed = deflateSync(Buffer.from([0x02, 0x10, 0x20, 0x30, 0x40]));
    const pngPredBuf = Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /Fl /DP << /Predictor 12 /Columns 4 /Colors 1 >> ID ', 'latin1'),
      compressed,
      Buffer.from(' EI', 'latin1'),
    ]);
    const ops1 = readContentOperations(pngPredBuf);
    expect(ops1[0]?.kind).toBe('inlineImage');

    // Multi-filter [/Fl /RL]
    const rl = Buffer.from([0x00, 0x42, 0x80]);
    const multiFilterBuf = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F [/Fl /RL] ID ', 'latin1'),
      deflateSync(rl),
      Buffer.from(' EI', 'latin1'),
    ]);
    expect(readContentOperations(multiFilterBuf)[0]?.kind).toBe('inlineImage');

    // Regression: multi-filter [/Fl /RL] (expectedLength === undefined) with spurious ` EI `
    // inside payload or trailing whitespace must NOT exhaust the cumulative 64 MiB inflate budget
    // on the first failed zlib probe.
    const multiFilterWithSpuriousEi = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F [/Fl /RL] ID ', 'latin1'),
      Buffer.from([0x78, 0x9c]), // valid zlib header start followed by spurious EI sequence
      Buffer.from(' EI ', 'latin1'),
      deflateSync(rl),
      Buffer.from('   EI', 'latin1'),
    ]);
    expect(() => readContentOperations(multiFilterWithSpuriousEi)).toThrow('cannot determine FlateDecode inline image boundary');
    const multiFilterWithTrailingWs = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F [/Fl /RL] ID ', 'latin1'),
      deflateSync(rl),
      Buffer.from('   EI', 'latin1'),
    ]);
    expect(readContentOperations(multiFilterWithTrailingWs)[0]?.kind).toBe('inlineImage');

    // Non-whitespace byte immediately after ID must throw
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G IDx EI')).toThrow();
  });

  it('H1/H8/M7: Separation/DeviceN/Default* 채널 수·잘못된 BPC·1-원소 /DP 배열·Flate maxOutputLength 방어', () => {
    // H8: uncompressed inline Separation (1), DeviceN (2), DefaultGray (1), DefaultCMYK (4)
    expect(parse('BI /W 2 /H 1 /BPC 8 /CS [/Separation /Spot /DeviceCMYK << /FunctionType 2 >>] ID \x01\x02 EI')).toHaveLength(1);
    expect(parse('BI /W 1 /H 1 /BPC 8 /CS [/DeviceN [/Cyan /Spot] /DeviceCMYK << /FunctionType 2 >>] ID \x01\x02 EI')).toHaveLength(1);
    expect(parse('BI /W 2 /H 1 /BPC 8 /CS /DefaultGray ID \x01\x02 EI')).toHaveLength(1);
    expect(parse('BI /W 1 /H 1 /BPC 8 /CS /DefaultCMYK ID \x01\x02\x03\x04 EI')).toHaveLength(1);

    // M7: invalid BPC (3) and ImageMask BPC != 1
    expect(() => parse('BI /W 1 /H 1 /BPC 3 /CS /G ID \x01 EI')).toThrow('1, 2, 4, 8, or 16');
    expect(() => parse('BI /W 8 /H 1 /IM true /BPC 8 ID \x01 EI')).toThrow('ImageMask BitsPerComponent');

    // M7: 1-element /DP array unwrapped for single Flate filter with PNG predictor
    const predCompressed = deflateSync(Buffer.from([0x02, 0x10, 0x20, 0x30, 0x40]));
    const dpArrayBuf = Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /Fl /DP [<< /Predictor 12 /Columns 4 /Colors 1 >>] ID ', 'latin1'),
      predCompressed,
      Buffer.from(' EI', 'latin1'),
    ]);
    expect(readContentOperations(dpArrayBuf)[0]?.kind).toBe('inlineImage');

    // H1: Flate zip-bomb payload exceeding expectedLength + 1 is rejected by maxOutputLength
    const huge = deflateSync(Buffer.alloc(10_000, 0));
    const bombBuf = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F /Fl ID ', 'latin1'),
      huge,
      Buffer.from(' EI', 'latin1'),
    ]);
    expect(() => readContentOperations(bombBuf)).toThrow('cannot determine FlateDecode');

    // Huge declared W/H on FlateDecode must be rejected BEFORE allocating > MAX_INLINE_INFLATE_BYTES
    const declaredBomb = Buffer.concat([
      Buffer.from('BI /W 100000 /H 100000 /BPC 8 /CS /CMYK /F /Fl ID ', 'latin1'),
      deflateSync(Buffer.from([0])),
      Buffer.from(' EI', 'latin1'),
    ]);
    expect(() => readContentOperations(declaredBomb)).toThrow('exceeds limit');

    // Conflicting abbreviated and full alias keys must be rejected
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G /ColorSpace /DeviceRGB ID \x01 EI')).toThrow('conflicting keys /CS and /ColorSpace');
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G /F /Fl /Filter /LZWDecode ID \x01 EI')).toThrow('conflicting keys /F and /Filter');
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G /D [0 1] /Decode [0 1] ID \x01 EI')).toThrow('conflicting keys /D and /Decode');
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G /I true /Interpolate false ID \x01 EI')).toThrow('conflicting keys /I and /Interpolate');

    // TIFF Predictor 2 (not PNG 10..15) keeps exact expected length (no filter byte per row)
    const tiffCompressed = deflateSync(Buffer.from([0x10, 0x20]));
    const tiffBuf = Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /Fl /DP << /Predictor 2 /Columns 2 /Colors 1 >> ID ', 'latin1'),
      tiffCompressed,
      Buffer.from(' EI', 'latin1'),
    ]);
    expect(readContentOperations(tiffBuf)[0]?.kind).toBe('inlineImage');

    // Empty DeviceN names array has unknown channel count and cannot determine uncompressed boundary.
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS [/DeviceN [] /DeviceCMYK << /FunctionType 2 >>] ID \x01 EI'))
      .toThrow('cannot determine uncompressed inline image boundary');

    // Invalid PNG predictor /Columns falls back to undefined (not metrics.expectedLength + height).
    const invalidPredCompressed = deflateSync(Buffer.from([0x00, 0x10, 0x20, 0x30]));
    const invalidPredBuf = Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /Fl /DP << /Predictor 12 /Columns 0 /Colors 1 >> ID ', 'latin1'),
      invalidPredCompressed,
      Buffer.from(' EI', 'latin1'),
    ]);
    const invalidPredOps = readContentOperations(invalidPredBuf);
    expect(invalidPredOps[0]?.kind).toBe('inlineImage');
    if (invalidPredOps[0]?.kind === 'inlineImage') {
      expect(invalidPredOps[0].data.equals(invalidPredCompressed)).toBe(true);
    }
  });

  it('M1/M2/L6: PNG Columns!==Width, 중복 /Intent, 비불리언 /IM을 검증한다', () => {
    // W=2, H=2, Colors=1, BPC=8 -> 4 raw pixel bytes; Columns=4 -> 1 row of 4 bytes + 1 PNG filter byte = 5 bytes
    const mismatchedPayload = Buffer.from([0x00, 0x11, 0x22, 0x33, 0x44]);
    const mismatchedCompressed = deflateSync(mismatchedPayload);
    const mismatchedBuf = Buffer.concat([
      Buffer.from('BI /W 2 /H 2 /BPC 8 /CS /G /F /Fl /DP << /Predictor 12 /Columns 4 /Colors 1 >> ID ', 'latin1'),
      mismatchedCompressed,
      Buffer.from(' EI', 'latin1'),
    ]);
    const mismatchedOps = readContentOperations(mismatchedBuf);
    expect(mismatchedOps[0]?.kind).toBe('inlineImage');
    if (mismatchedOps[0]?.kind === 'inlineImage') {
      expect(mismatchedOps[0].data.equals(mismatchedCompressed)).toBe(true);
    }

    // M2: Duplicate /Intent key must throw (cannot shadow /Bogus with /Perceptual)
    expect(() => readContentOperations(Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /Intent /Bogus /Intent /Perceptual ID \x01 EI', 'latin1')))
      .toThrow('duplicate critical key /Intent');

    // L6: Non-boolean /IM or /ImageMask must throw
    expect(() => readContentOperations(Buffer.from('BI /W 1 /H 1 /BPC 1 /IM 1 ID \x01 EI', 'latin1')))
      .toThrow('/ImageMask must be a boolean');
    expect(() => readContentOperations(Buffer.from('BI /W 1 /H 1 /BPC 1 /ImageMask /true ID \x01 EI', 'latin1')))
      .toThrow('/ImageMask must be a boolean');
  });

  it('Track 1 회귀: 인라인 하위 dict 중복 키 거부, /D 중복 거부, Flate 공백/시도 상한, DCTDecode O(1) EOI 체크, 정수 오버플로/비정수 Predictor', () => {
    // Duplicate decoded key inside inline image sub-dictionary (e.g. DeviceN /Attributes /Colorants)
    expect(() => parse(
      'BI /W 1 /H 1 /BPC 8 /CS [/DeviceN [/Cyan /Spot] /DeviceCMYK << /FunctionType 2 >> << /Colorants << /Spot [/Separation /Spot /DeviceRGB << /FunctionType 2 >>] /#53pot [/Separation /Spot /DeviceCMYK << /FunctionType 2 >>] >> >>] ID \x00\x00 EI',
    )).toThrow('duplicate key /Spot in inline image sub-dictionary');

    // Duplicate /D or /Decode key is rejected as critical
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G /D [0 1] /D [1 0] ID \x01 EI')).toThrow('duplicate critical key /D');
    expect(() => parse('BI /W 1 /H 1 /BPC 8 /CS /G /Decode [0 1] /Decode [1 0] ID \x01 EI')).toThrow('duplicate critical key /Decode');

    // FlateDecode with long whitespace run before EI caps total inflateSync trials at 64
    const wsFlood = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F /Fl ID ', 'latin1'),
      Buffer.from('x' + (' '.repeat(120) + 'EI ').repeat(10), 'latin1'),
    ]);
    expect(() => parse(wsFlood)).toThrow('64 inflate trials');

    // DCTDecode repeated false 0xFF 0xD9 markers remain fast and resolve the real trailing EI
    const manyFalseEois = Buffer.alloc(2000 * 2);
    for (let i = 0; i < 2000; i++) {
      manyFalseEois[i * 2] = 0xff;
      manyFalseEois[i * 2 + 1] = 0xd9;
    }
    const dctMany = Buffer.concat([
      Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G /F /DCTDecode ID ', 'latin1'),
      Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]),
      manyFalseEois,
      Buffer.from([0xff, 0xd9]),
      Buffer.from(' EI', 'latin1'),
    ]);
    expect(parse(dctMany)[0]?.kind).toBe('inlineImage');

    // Safe integer overflow guard in computeInlineImageMetrics
    expect(() => parse('BI /W 1000000000 /H 1000000000 /BPC 8 /CS /CMYK ID \x01 EI')).toThrow('overflow');

    // Non-integer Predictor is ignored cleanly (not treated as PNG predictor 10..15)
    const nonIntPred = Buffer.concat([
      Buffer.from('BI /W 2 /H 1 /BPC 8 /CS /G /F /Fl /DP << /Predictor 12.5 /Columns 2 /Colors 1 >> ID ', 'latin1'),
      deflateSync(Buffer.from([0x10, 0x20])),
      Buffer.from(' EI', 'latin1'),
    ]);
    expect(parse(nonIntPred)[0]?.kind).toBe('inlineImage');
  });
});
