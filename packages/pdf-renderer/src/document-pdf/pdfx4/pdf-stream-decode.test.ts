import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'node:zlib';

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const decodeFault = vi.hoisted(() => ({ stall: false }));

vi.mock('pdf-lib', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pdf-lib')>();
  return {
    ...actual,
    decodePDFRawStream: (stream: Parameters<typeof actual.decodePDFRawStream>[0]) => {
      if (decodeFault.stall) {
        return {
          eof: false,
          bufferLength: 0,
          buffer: new Uint8Array(0),
          readBlock: () => {
            // Simulate a decoder making zero forward progress without reaching EOF.
          },
        };
      }
      return actual.decodePDFRawStream(stream);
    },
  };
});

import {
  PDFArray,
  PDFBool,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
} from 'pdf-lib';
import { parseTokensToObject, type PdfValue } from '../pdf-object-tree.js';
import { tokenizePdfObjectBody } from '../xref-tokenizer.js';
import {
  convertPdfValueToRuleNode,
  convertRuleNodeToPdfObject,
  decodePdfRawStreamBounded,
  decodePdfStreamBytes,
  MAX_INDIRECT_REF_DEPTH,
  MAX_PDF_NAME_BYTES,
  readAndDecodeStreamPayload,
  resolveNodeDeep,
} from './pdf-stream-decode.js';
import type { RuleNode } from './rules.js';

const parseBody = (body: string): PdfValue => {
  const buf = Buffer.from(body, 'latin1');
  const { tokens } = tokenizePdfObjectBody(buf);
  const parsed = parseTokensToObject(tokens, buf, 0);
  if (parsed === null) throw new Error('parse failed');
  return parsed.value;
};

describe('pdf-stream-decode — convertPdfValueToRuleNode', () => {
  it('모든 원시 PdfValue 종류를 RuleNode로 변환한다', () => {
    const dict = parseBody('<< /N 4 /B true /Z null /S (ab) /R 5 0 R /A [1 2] >>');
    expect(dict.kind).toBe('dict');
    if (dict.kind !== 'dict') return;
    const node = convertPdfValueToRuleNode(dict);
    expect(node.kind).toBe('dict');
    if (node.kind !== 'dict') return;
    expect(node.entries.get('N')).toEqual({ kind: 'number', value: 4 });
    expect(node.entries.get('B')).toEqual({ kind: 'boolean', value: true });
    expect(node.entries.get('Z')).toEqual({ kind: 'null' });
    expect(node.entries.get('S')).toEqual({ kind: 'string', bytes: Buffer.from('ab', 'latin1') });
    expect(node.entries.get('R')).toEqual({ kind: 'ref', id: '5 0 R' });
    expect(node.entries.get('A')).toEqual({ kind: 'array', items: [{ kind: 'number', value: 1 }, { kind: 'number', value: 2 }] });
  });

  it('#XX 이스케이프가 있는 name은 raw를 보존하고 비-UTF-8 바이트 길이를 정확히 센다', () => {
    const parsed = parseBody('<< /K /A#20B >>');
    expect(parsed.kind).toBe('dict');
    if (parsed.kind !== 'dict') return;
    const raw = parsed.entries.get('K');
    expect(raw?.kind).toBe('name');
    if (raw === undefined) return;
    const node = convertPdfValueToRuleNode(raw);
    expect(node).toEqual({ kind: 'name', value: 'A B', raw: 'A#20B' });

    // 127 raw /#FF bytes must NOT exceed MAX_PDF_NAME_BYTES even though UTF-8 encoding is 254 bytes
    const onNameTooLong = vi.fn();
    const raw127 = parseBody(`/${'#FF'.repeat(MAX_PDF_NAME_BYTES)}`);
    convertPdfValueToRuleNode(raw127, onNameTooLong);
    expect(onNameTooLong).not.toHaveBeenCalled();

    const raw128 = parseBody(`/${'#FF'.repeat(MAX_PDF_NAME_BYTES + 1)}`);
    convertPdfValueToRuleNode(raw128, onNameTooLong);
    expect(onNameTooLong).toHaveBeenCalledTimes(1);

    // 127 raw #FF bytes as a dictionary KEY must NOT exceed MAX_PDF_NAME_BYTES
    const onDictKeyTooLong = vi.fn();
    const dict127 = parseBody(`<< /${'#FF'.repeat(MAX_PDF_NAME_BYTES)} 1 >>`);
    convertPdfValueToRuleNode(dict127, onDictKeyTooLong);
    expect(onDictKeyTooLong).not.toHaveBeenCalled();

    const dict128 = parseBody(`<< /${'#FF'.repeat(MAX_PDF_NAME_BYTES + 1)} 1 >>`);
    convertPdfValueToRuleNode(dict128, onDictKeyTooLong);
    expect(onDictKeyTooLong).toHaveBeenCalledTimes(1);
  });

  it('127바이트를 초과하는 name은 onNameTooLong을 호출한다', () => {
    const long = 'A'.repeat(130);
    const onNameTooLong = vi.fn();
    const node = convertPdfValueToRuleNode({ kind: 'name', value: long }, onNameTooLong);
    expect(node.kind).toBe('name');
    expect(onNameTooLong).toHaveBeenCalledWith(long, 130);
    const short = convertPdfValueToRuleNode({ kind: 'name', value: 'ok' }, onNameTooLong);
    expect(short.kind).toBe('name');
    expect(onNameTooLong).toHaveBeenCalledTimes(1);
  });

  it('dict 키가 127바이트를 초과하면 onNameTooLong을 호출한다', () => {
    const onNameTooLong = vi.fn();
    const entries = new Map<string, PdfValue>([[`${'K'.repeat(128)}`, { kind: 'num', value: 1 }]]);
    const node = convertPdfValueToRuleNode({ kind: 'dict', entries }, onNameTooLong);
    expect(node.kind).toBe('dict');
    expect(onNameTooLong).toHaveBeenCalledTimes(1);
  });
});

describe('pdf-stream-decode — convertRuleNodeToPdfObject', () => {
  const ctx = PDFContext.create();

  it('RuleNode 원시 종류를 pdf-lib 객체로 변환한다', () => {
    expect(convertRuleNodeToPdfObject({ kind: 'name', value: 'X' }, ctx)).toBeInstanceOf(PDFName);
    expect(convertRuleNodeToPdfObject({ kind: 'number', value: 3 }, ctx)).toBeInstanceOf(PDFNumber);
    expect(convertRuleNodeToPdfObject({ kind: 'boolean', value: true }, ctx)).toBe(PDFBool.True);
    expect(convertRuleNodeToPdfObject({ kind: 'boolean', value: false }, ctx)).toBe(PDFBool.False);
    expect(convertRuleNodeToPdfObject({ kind: 'null' }, ctx)).toBe(PDFNull);
    const hexObj = convertRuleNodeToPdfObject({ kind: 'string', bytes: Buffer.from([0x01, 0xab, 0xff]) }, ctx);
    expect(hexObj).toBeInstanceOf(PDFHexString);
    if (hexObj instanceof PDFHexString) {
      expect(hexObj.asBytes()).toEqual(new Uint8Array([0x01, 0xab, 0xff]));
    }
  });

  it('array/dict는 재귀 변환하고 미해석 ref는 거부하며 resolver가 있으면 재귀 해석한다', () => {
    const arr = convertRuleNodeToPdfObject(
      { kind: 'array', items: [{ kind: 'number', value: 1 }, { kind: 'name', value: 'A' }] },
      ctx,
    );
    expect(arr).toBeInstanceOf(PDFArray);
    const dict = convertRuleNodeToPdfObject(
      { kind: 'dict', entries: new Map<string, RuleNode>([['K', { kind: 'number', value: 2 }]]) },
      ctx,
    );
    expect(dict).toBeInstanceOf(PDFDict);
    expect(() => convertRuleNodeToPdfObject({ kind: 'ref', id: '1 0 R' }, ctx)).toThrow('unresolved indirect reference');

    const resolved = convertRuleNodeToPdfObject(
      { kind: 'dict', entries: new Map<string, RuleNode>([['Predictor', { kind: 'ref', id: '9 0 R' }]]) },
      ctx,
      (ref) => (ref.id === '9 0 R' ? { kind: 'number', value: 1 } : { kind: 'null' }),
    );
    expect(resolved).toBeInstanceOf(PDFDict);

    expect(() => convertRuleNodeToPdfObject(
      { kind: 'ref', id: '1 0 R' },
      ctx,
      () => ({ kind: 'ref', id: '1 0 R' }),
    )).toThrow('Cyclic indirect reference');

    expect(() => convertRuleNodeToPdfObject(
      { kind: 'stream', entries: new Map(), id: '2 0 R' },
      ctx,
    )).toThrow('stream node 2 0 R into');

    expect(() => convertRuleNodeToPdfObject(
      { kind: 'stream', entries: new Map() },
      ctx,
    )).toThrow('stream node <anonymous> into');
  });
});

describe('pdf-stream-decode — decodePdfStreamBytes', () => {
  it('Filter가 없으면 복사 없이 원본 Uint8Array를 그대로 반환한다', () => {
    const raw = new Uint8Array([1, 2, 3]);
    const out = decodePdfStreamBytes(undefined, undefined, raw);
    expect(out).toBe(raw);
    expect(Array.from(out)).toEqual([1, 2, 3]);
  });

  it('FlateDecode·다중 필터 배열·중첩 indirect DecodeParms를 디코딩하고 미지원 필터는 거부한다', () => {
    const payload = Buffer.from('hello pdfx4 content stream');
    const compressed = deflateSync(payload);
    const filter: RuleNode = { kind: 'name', value: 'FlateDecode' };
    const decodeParms: RuleNode = {
      kind: 'dict',
      entries: new Map<string, RuleNode>([['Predictor', { kind: 'ref', id: '10 0 R' }]]),
    };
    const out = decodePdfStreamBytes(
      filter,
      decodeParms,
      new Uint8Array(compressed),
      (ref) => (ref.id === '10 0 R' ? { kind: 'number', value: 1 } : { kind: 'null' }),
    );
    expect(Buffer.from(out).toString('utf8')).toBe('hello pdfx4 content stream');

    const doubleCompressed = deflateSync(compressed);
    const multiFilter: RuleNode = {
      kind: 'array',
      items: [{ kind: 'name', value: 'FlateDecode' }, { kind: 'name', value: 'FlateDecode' }],
    };
    const multiOut = decodePdfStreamBytes(multiFilter, undefined, new Uint8Array(doubleCompressed));
    expect(Buffer.from(multiOut).toString('utf8')).toBe('hello pdfx4 content stream');

    expect(() => decodePdfStreamBytes({ kind: 'name', value: 'UnknownFilter' }, undefined, new Uint8Array([1]))).toThrow();
  });

  it('pdf-lib decodePDFRawStream과 동일한 결과를 낸다', () => {
    const payload = Buffer.from('roundtrip');
    const compressed = deflateSync(payload);
    const ctx = PDFContext.create();
    const dict = PDFDict.withContext(ctx);
    dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    const stream = PDFRawStream.of(dict, new Uint8Array(compressed));
    const expected = decodePDFRawStream(stream).decode();
    const out = decodePdfStreamBytes({ kind: 'name', value: 'FlateDecode' }, undefined, new Uint8Array(compressed));
    expect(Buffer.from(out).equals(Buffer.from(expected))).toBe(true);
  });

  it('resolveNodeDeep: 체인·DAG 다이아몬드를 허용하고 순환·dangling·깊이 초과를 거부한다', async () => {
    const map = new Map<string, RuleNode>([
      ['1 0 R', { kind: 'ref', id: '2 0 R' }],
      ['2 0 R', { kind: 'number', value: 42 }],
      ['3 0 R', { kind: 'array', items: [{ kind: 'ref', id: '2 0 R' }, { kind: 'ref', id: '2 0 R' }] }],
      ['4 0 R', { kind: 'ref', id: '5 0 R' }],
      ['5 0 R', { kind: 'ref', id: '4 0 R' }],
    ]);
    const resolver = async (ref: Extract<RuleNode, { kind: 'ref' }>): Promise<RuleNode> =>
      map.get(ref.id) ?? { kind: 'null', danglingRef: true };

    await expect(resolveNodeDeep(resolver, { kind: 'ref', id: '1 0 R' })).resolves.toEqual({ kind: 'number', value: 42 });
    await expect(resolveNodeDeep(resolver, { kind: 'ref', id: '3 0 R' })).resolves.toEqual({
      kind: 'array',
      items: [{ kind: 'number', value: 42 }, { kind: 'number', value: 42 }],
    });
    await expect(resolveNodeDeep(resolver, { kind: 'ref', id: '4 0 R' })).rejects.toThrow('cyclic');
    await expect(resolveNodeDeep(resolver, { kind: 'ref', id: '99 0 R' })).rejects.toThrow('dangling');

    const longChain = async (ref: Extract<RuleNode, { kind: 'ref' }>): Promise<RuleNode> => {
      const num = Number(ref.id.split(' ')[0]);
      return num > MAX_INDIRECT_REF_DEPTH + 5
        ? { kind: 'number', value: 1 }
        : { kind: 'ref', id: `${num + 1} 0 R` };
    };
    await expect(resolveNodeDeep(longChain, { kind: 'ref', id: '1 0 R' })).rejects.toThrow('exceeded limit');

    // Exact boundary: MAX_INDIRECT_REF_DEPTH hops resolves; +1 hop rejects
    const exactOkChain = async (ref: Extract<RuleNode, { kind: 'ref' }>): Promise<RuleNode> => {
      const num = Number(ref.id.split(' ')[0]);
      return num >= MAX_INDIRECT_REF_DEPTH
        ? { kind: 'number', value: 7 }
        : { kind: 'ref', id: `${num + 1} 0 R` };
    };
    await expect(resolveNodeDeep(exactOkChain, { kind: 'ref', id: '1 0 R' })).resolves.toEqual({ kind: 'number', value: 7 });
    const exactFailChain = async (ref: Extract<RuleNode, { kind: 'ref' }>): Promise<RuleNode> => {
      const num = Number(ref.id.split(' ')[0]);
      return num >= MAX_INDIRECT_REF_DEPTH + 1
        ? { kind: 'number', value: 7 }
        : { kind: 'ref', id: `${num + 1} 0 R` };
    };
    await expect(resolveNodeDeep(exactFailChain, { kind: 'ref', id: '1 0 R' })).rejects.toThrow('exceeded limit');

    // Chained refs + nested container must count cumulative hops (20 + 1 + 15 > MAX_INDIRECT_REF_DEPTH)
    const nestedChain = async (ref: Extract<RuleNode, { kind: 'ref' }>): Promise<RuleNode> => {
      const num = Number(ref.id.split(' ')[0]);
      if (num < 20) return { kind: 'ref', id: `${num + 1} 0 R` };
      if (num === 20) return { kind: 'array', items: [{ kind: 'ref', id: '100 0 R' }] };
      if (num >= 100 && num < 115) return { kind: 'ref', id: `${num + 1} 0 R` };
      return { kind: 'number', value: 7 };
    };
    await expect(resolveNodeDeep(nestedChain, { kind: 'ref', id: '1 0 R' })).rejects.toThrow('exceeded limit');
  });

  it('convertPdfValueToRuleNode는 #XX 이스케이프 이름의 디코딩 바이트 길이를 보고하고 convertRuleNodeToPdfObject는 rawKeys로 멀티바이트 UTF-8 # 키를 보존한다', () => {
    const escaped = '#FF'.repeat(128);
    let reportedBytes = -1;
    convertPdfValueToRuleNode(parseBody(`/${escaped}`), (_name, bytes) => {
      reportedBytes = bytes;
    });
    expect(reportedBytes).toBe(128);
    expect(reportedBytes).toBeGreaterThan(MAX_PDF_NAME_BYTES);

    const ctx = PDFContext.create();
    const obj = convertRuleNodeToPdfObject(
      { kind: 'dict', entries: new Map([['A#20B', { kind: 'number', value: 1 }]]) },
      ctx,
    );
    expect(obj).toBeInstanceOf(PDFDict);
    if (obj instanceof PDFDict) {
      expect(obj.get(PDFName.of('A#2320B'))).toBeInstanceOf(PDFNumber);
    }

    // rawKeys preserved on converted dict RuleNode and round-tripped verbatim through convertRuleNodeToPdfObject
    const rawDict = parseBody('<< /K#201 /V#202 /#EA#B0#80 9 >>');
    if (rawDict.kind === 'dict') {
      const convertedDict = convertPdfValueToRuleNode(rawDict);
      expect(convertedDict.kind).toBe('dict');
      if (convertedDict.kind === 'dict') {
        expect(convertedDict.rawKeys?.get('K 1')).toBe('K#201');
        expect(convertedDict.rawKeys?.get('가')).toBe('#EA#B0#80');
        const pdfDict = convertRuleNodeToPdfObject(convertedDict, ctx);
        expect(pdfDict).toBeInstanceOf(PDFDict);
        if (pdfDict instanceof PDFDict) {
          expect(pdfDict.get(PDFName.of('#EA#B0#80'))).toBeInstanceOf(PDFNumber);
          expect(pdfDict.get(PDFName.of('K#201'))).toBeInstanceOf(PDFName);
        }
      }
    }

    // Name node containing '#' with raw: undefined escapes '#' to '#23'
    const hashName = convertRuleNodeToPdfObject({ kind: 'name', value: 'A#20B' }, ctx);
    expect(hashName).toBeInstanceOf(PDFName);
    if (hashName instanceof PDFName) {
      expect(hashName.decodeText()).toBe('A#20B');
    }

    // Name node without raw escapes whitespace, delimiters, control bytes, and non-ASCII bytes as #XX
    const escapedName = convertRuleNodeToPdfObject({ kind: 'name', value: 'A B/C(D)%E\x01' }, ctx);
    expect(escapedName).toBeInstanceOf(PDFName);
    if (escapedName instanceof PDFName) {
      expect(escapedName.asString()).toBe('/A#20B#2FC#28D#29#25E#01');
      expect(escapedName.decodeText()).toBe('A B/C(D)%E\x01');
    }

    // Empty filter array and null filter are treated as no-op filters (ISO 32000-1 §7.3.9)
    const rawSample = new Uint8Array([1, 2, 3, 4]);
    expect(Buffer.from(decodePdfStreamBytes({ kind: 'array', items: [] }, undefined, rawSample)).equals(Buffer.from(rawSample))).toBe(true);
    expect(Buffer.from(decodePdfStreamBytes({ kind: 'null' }, undefined, rawSample)).equals(Buffer.from(rawSample))).toBe(true);
    // Indirect ref resolving to null or empty filter array also uses the no-op fast path
    expect(Buffer.from(decodePdfStreamBytes(
      { kind: 'ref', id: '1 0 R' },
      undefined,
      rawSample,
      () => ({ kind: 'null' }),
    )).equals(Buffer.from(rawSample))).toBe(true);
    expect(Buffer.from(decodePdfStreamBytes(
      { kind: 'ref', id: '2 0 R' },
      undefined,
      rawSample,
      () => ({ kind: 'array', items: [] }),
    )).equals(Buffer.from(rawSample))).toBe(true);

    // Exact MAX_INDIRECT_REF_DEPTH boundary: 31 hops (depth 0..31 = 32 steps) succeeds, 32 hops fails
    const makeExactChainResolver = (chainLen: number) => (ref: Extract<RuleNode, { kind: 'ref' }>): RuleNode => {
      const n = Number(ref.id.split(' ')[0]);
      return n >= chainLen
        ? { kind: 'number', value: 99 }
        : { kind: 'ref', id: `${n + 1} 0 R` };
    };
    expect(convertRuleNodeToPdfObject(
      { kind: 'ref', id: '1 0 R' },
      ctx,
      makeExactChainResolver(MAX_INDIRECT_REF_DEPTH),
    )).toBeInstanceOf(PDFNumber);
    expect(() => convertRuleNodeToPdfObject(
      { kind: 'ref', id: '1 0 R' },
      ctx,
      makeExactChainResolver(MAX_INDIRECT_REF_DEPTH + 1),
    )).toThrow('exceeded limit');

    // MAX_INDIRECT_REF_DEPTH exceeded in convertRuleNodeToPdfObject
    const deepRefResolver = (ref: Extract<RuleNode, { kind: 'ref' }>): RuleNode => {
      const n = Number(ref.id.split(' ')[0]);
      return n > MAX_INDIRECT_REF_DEPTH + 5
        ? { kind: 'number', value: 1 }
        : { kind: 'ref', id: `${n + 1} 0 R` };
    };
    expect(() => convertRuleNodeToPdfObject({ kind: 'ref', id: '1 0 R' }, ctx, deepRefResolver)).toThrow('exceeded limit');

    // Indirect /Filter and array /DecodeParms in decodePdfStreamBytes
    const payload = Buffer.from('indirect filter payload');
    const compressed = deflateSync(payload);
    const indirectOut = decodePdfStreamBytes(
      { kind: 'ref', id: '1 0 R' },
      { kind: 'array', items: [{ kind: 'dict', entries: new Map([['Predictor', { kind: 'number', value: 1 }]]) }] },
      new Uint8Array(compressed),
      (ref) => (ref.id === '1 0 R' ? { kind: 'array', items: [{ kind: 'name', value: 'FlateDecode' }] } : { kind: 'null' }),
    );
    expect(Buffer.from(indirectOut).toString('utf8')).toBe('indirect filter payload');

    // Bounded maxDecodedBytes enforced for both unfiltered and FlateDecode streams
    expect(() => decodePdfStreamBytes(undefined, undefined, new Uint8Array(100), undefined, 50)).toThrow('exceeded limit');
    const bigCompressed = deflateSync(Buffer.alloc(10_000, 0x41));
    expect(() => decodePdfStreamBytes(
      { kind: 'name', value: 'FlateDecode' },
      undefined,
      new Uint8Array(bigCompressed),
      undefined,
      512,
    )).toThrow('exceeded limit');

    // Direct decodePdfRawStreamBounded export works and enforces limit (native zlib.inflateSync fast path)
    const directDict = PDFDict.withContext(ctx);
    directDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    const directStream = PDFRawStream.of(directDict, new Uint8Array(deflateSync(Buffer.from('bounded'))));
    expect(Buffer.from(decodePdfRawStreamBounded(directStream, 64)).toString('utf8')).toBe('bounded');
    expect(() => decodePdfRawStreamBounded(directStream, 3)).toThrow('exceeded limit');
    expect(() => decodePdfRawStreamBounded(directStream, -1)).toThrow('Invalid maxDecodedBytes');

    // Pure FlateDecode bomb is rejected by zlib.inflateSync maxOutputLength (ERR_BUFFER_TOO_LARGE)
    const bombPayload = deflateSync(Buffer.alloc(256 * 1024, 0x42));
    const bombStream = PDFRawStream.of(directDict, new Uint8Array(bombPayload));
    expect(() => decodePdfRawStreamBounded(bombStream, 1024)).toThrow('exceeded limit');
    expect(() => decodePdfRawStreamBounded(directStream, 0)).toThrow('exceeded limit');

    // FlateDecode with /Predictor 12 (PNG Up) decodes boundedly and rejects bombs before buffering
    const predictorDict = PDFDict.withContext(ctx);
    predictorDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    const parmsDict = PDFDict.withContext(ctx);
    parmsDict.set(PDFName.of('Predictor'), PDFNumber.of(12));
    parmsDict.set(PDFName.of('Columns'), PDFNumber.of(4));
    predictorDict.set(PDFName.of('DecodeParms'), parmsDict);
    // Two 4-byte rows encoded with PNG Up filter byte (2): row1=[1,2,3,4], row2=row1+[1,1,1,1]=[2,3,4,5]
    const pngUpEncoded = Buffer.from([2, 1, 2, 3, 4, 2, 1, 1, 1, 1]);
    const predictorStream = PDFRawStream.of(predictorDict, new Uint8Array(deflateSync(pngUpEncoded)));
    expect(Buffer.from(decodePdfRawStreamBounded(predictorStream, 64))).toEqual(Buffer.from([1, 2, 3, 4, 2, 3, 4, 5]));
    const predictorBomb = PDFRawStream.of(predictorDict, new Uint8Array(deflateSync(Buffer.alloc(256 * 1024, 0x00))));
    expect(() => decodePdfRawStreamBounded(predictorBomb, 1024)).toThrow('exceeded limit');

    // Multi-filter FlateDecode bomb is also stopped at maxOutputLength per stage
    const multiBombDict = PDFDict.withContext(ctx);
    const multiFilterArr = PDFArray.withContext(ctx);
    multiFilterArr.push(PDFName.of('FlateDecode'));
    multiFilterArr.push(PDFName.of('FlateDecode'));
    multiBombDict.set(PDFName.of('Filter'), multiFilterArr);
    const multiBombStream = PDFRawStream.of(multiBombDict, new Uint8Array(deflateSync(bombPayload)));
    expect(() => decodePdfRawStreamBounded(multiBombStream, 1024)).toThrow('exceeded limit');

    // Forward-progress stall guard aborts fallback non-Flate decoders that never advance bufferLength or EOF
    const fallbackDict = PDFDict.withContext(ctx);
    fallbackDict.set(PDFName.of('Filter'), PDFName.of('ASCIIHexDecode'));
    const fallbackStream = PDFRawStream.of(fallbackDict, new Uint8Array(Buffer.from('4142>')));
    decodeFault.stall = true;
    try {
      expect(() => decodePdfRawStreamBounded(fallbackStream, 64)).toThrow('made no forward progress');
    } finally {
      decodeFault.stall = false;
    }
  });

  it('지수적 DAG 확장("billion laughs")은 방문 예산으로 resolveNodeDeep 및 convertRuleNodeToPdfObject에서 거부된다', async () => {
    // 12-level 4-ary DAG => 4^12 (> 16M) expanded leaves if unguarded, while ref+array depth 24 < MAX_INDIRECT_REF_DEPTH (32)
    const nodes = new Map<string, RuleNode>();
    nodes.set('1 0 R', { kind: 'number', value: 1 });
    for (let i = 2; i <= 12; i++) {
      const child: RuleNode = { kind: 'ref', id: `${i - 1} 0 R` };
      nodes.set(`${i} 0 R`, {
        kind: 'array',
        items: [child, child, child, child],
      });
    }
    const asyncResolver = async (ref: Extract<RuleNode, { kind: 'ref' }>): Promise<RuleNode> =>
      nodes.get(ref.id) ?? { kind: 'null', danglingRef: true };
    await expect(resolveNodeDeep(asyncResolver, { kind: 'ref', id: '12 0 R' })).rejects.toThrow('node visit budget');

    const syncResolver = (ref: Extract<RuleNode, { kind: 'ref' }>): RuleNode =>
      nodes.get(ref.id) ?? { kind: 'null' };
    const ctx = PDFContext.create();
    expect(() => convertRuleNodeToPdfObject({ kind: 'ref', id: '12 0 R' }, ctx, syncResolver)).toThrow('node visit budget');
  });

  it('readAndDecodeStreamPayload는 ASCIIHexDecode 인코딩 길이가 maxDecodedBytes를 초과해도 디코딩 크기가 맞으면 허용한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stream-decode-'));
    tempDirs.push(dir);
    const decodedPayload = Buffer.from('0123456789abcdef', 'latin1'); // 16 bytes
    const hexEncoded = Buffer.from(decodedPayload.toString('hex'), 'latin1'); // 32 bytes (= 2 * 16)
    const fileBytes = Buffer.concat([hexEncoded, Buffer.from('\nendstream\n', 'latin1')]);
    const filePath = join(dir, 'asciihex.bin');
    await writeFile(filePath, fileBytes);
    const handle = await open(filePath, 'r');
    try {
      const result = await readAndDecodeStreamPayload({
        handle,
        streamDataStart: 0,
        extentEnd: fileBytes.length,
        lengthNode: { kind: 'number', value: hexEncoded.length },
        filterNode: { kind: 'name', value: 'ASCIIHexDecode' },
        decodeParmsNode: undefined,
        resolveRef: async (node) => node,
        label: 'asciihex-test',
        maxDecodedBytes: decodedPayload.length,
      });
      expect(result.equals(decodedPayload)).toBe(true);
    } finally {
      await handle.close();
    }
  });

  it('FlateDecode with empty /DecodeParms << >> or << /Predictor 1 >> enforces bounded maxDecodedBytes', () => {
    const raw = Buffer.alloc(4096, 0x41);
    const compressed = deflateSync(raw);
    expect(() =>
      decodePdfStreamBytes(
        { kind: 'name', value: 'FlateDecode' },
        { kind: 'dict', entries: new Map() },
        compressed,
        undefined,
        128,
      ),
    ).toThrow(/exceeded limit/);
    expect(() =>
      decodePdfStreamBytes(
        { kind: 'name', value: 'FlateDecode' },
        { kind: 'dict', entries: new Map([['Predictor', { kind: 'number', value: 1 }]]) },
        compressed,
        undefined,
        128,
      ),
    ).toThrow(/exceeded limit/);
  });
});

