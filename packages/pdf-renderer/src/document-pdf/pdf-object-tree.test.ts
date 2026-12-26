import { describe, expect, it } from 'vitest';
import { tokenizePdfObjectBody } from './xref-tokenizer.js';
import {
  decodePdfName,
  decodePdfNameBytes,
  decodePdfTextBytes,
  getDictEntry,
  getPdfDictKeyCollisions,
  getPdfDictRawKey,
  getPdfNameRaw,
  getPdfText,
  parseTokensToObject,
  type PdfValue,
} from './pdf-object-tree.js';

const parseBody = (bodyText: string): PdfValue | null => {
  const body = Buffer.from(bodyText, 'latin1');
  const { tokens } = tokenizePdfObjectBody(body);
  const parsed = parseTokensToObject(tokens, body, 0);
  return parsed?.value ?? null;
};

describe('parseTokensToObject — 중첩 PDF 객체 트리', () => {
  it('빈 사전과 빈 배열을 파싱한다', () => {
    expect(parseBody('<< >>')).toEqual({ kind: 'dict', entries: new Map() });
    expect(parseBody('[ ]')).toEqual({ kind: 'array', items: [] });
  });

  it('2단계 중첩 사전에서 같은 이름의 키를 서로 다른 값으로 유지한다', () => {
    const parsed = parseBody('<< /A << /X 1 >> /B << /X 2 >> /C /X >>');
    expect(parsed?.kind).toBe('dict');
    if (parsed === null) return;
    const a = getDictEntry(parsed, 'A');
    const b = getDictEntry(parsed, 'B');
    expect(a && getDictEntry(a, 'X')).toEqual({ kind: 'num', value: 1 });
    expect(b && getDictEntry(b, 'X')).toEqual({ kind: 'num', value: 2 });
    expect(getDictEntry(parsed, 'C')).toEqual({ kind: 'name', value: 'X' });
  });

  it('간접 참조와 bool/null을 파싱한다', () => {
    const parsed = parseBody('[ 4 0 R true false null 7 ]');
    expect(parsed).toEqual({
      kind: 'array',
      items: [
        { kind: 'ref', target: 4, gen: 0 },
        { kind: 'bool', value: true },
        { kind: 'bool', value: false },
        { kind: 'null' },
        { kind: 'num', value: 7 },
      ],
    });
  });

  it('리터럴 문자열의 이스케이프·팔진수·줄바꿈 연속을 바이트로 복원한다', () => {
    const parsed = parseBody('(a\\nb\\(c\\)\\101\\1\\\r\nxy)');
    expect(parsed?.kind).toBe('string');
    if (parsed?.kind === 'string') {
      expect([...parsed.value]).toEqual([0x61, 0x0a, 0x62, 0x28, 0x63, 0x29, 0x41, 0x01, 0x78, 0x79]);
    }
  });

  it('리터럴 문자열의 탭·백스페이스·폼피드·CR·백슬래시·알 수 없는 이스케이프를 복원한다', () => {
    expect(parseBody('(a\\tb)')).toEqual({ kind: 'string', value: Buffer.from([0x61, 0x09, 0x62]) });
    expect(parseBody('(a\\bb)')).toEqual({ kind: 'string', value: Buffer.from([0x61, 0x08, 0x62]) });
    expect(parseBody('(a\\fb)')).toEqual({ kind: 'string', value: Buffer.from([0x61, 0x0c, 0x62]) });
    expect(parseBody('(a\\rb)')).toEqual({ kind: 'string', value: Buffer.from([0x61, 0x0d, 0x62]) });
    expect(parseBody('(a\\\\b)')).toEqual({ kind: 'string', value: Buffer.from([0x61, 0x5c, 0x62]) });
    expect(parseBody('(a\\qb)')).toEqual({ kind: 'string', value: Buffer.from([0x61, 0x71, 0x62]) });
  });

  it('헥스 문자열의 공백·홀수 자릿수를 처리하고 잘못된 헥스 문자열은 null이다', () => {
    expect(parseBody('<48 65 6c 6C 6f>')).toEqual({ kind: 'string', value: Buffer.from('Hello', 'latin1') });
    expect(parseBody('<4>')).toEqual({ kind: 'string', value: Buffer.from([0x40]) });
    expect(parseBody('<ZZ>')).toBeNull();
  });

  it('리터럴 문자열의 중첩 괄호 안 이스케이프와 비이스케이프 CR/CRLF 정규화를 처리한다', () => {
    const nested = parseBody('(a(b\\)c\\101\\\\)d)');
    expect(nested).toEqual({
      kind: 'string',
      value: Buffer.from([0x61, 0x28, 0x62, 0x29, 0x63, 0x41, 0x5c, 0x29, 0x64]),
    });
    const crlf = parseBody('(x\r\ny\rz)');
    expect(crlf).toEqual({
      kind: 'string',
      value: Buffer.from([0x78, 0x0a, 0x79, 0x0a, 0x7a]),
    });
  });

  it('문자열 안의 `<<`는 사전 구분자로 취급하지 않는다', () => {
    const parsed = parseBody('<< /S (a << b >> c) /N 1 >>');
    expect(parsed?.kind).toBe('dict');
    if (parsed === null) return;
    expect(getPdfText(getDictEntry(parsed, 'S'))).toBe('a << b >> c');
    expect(getDictEntry(parsed, 'N')).toEqual({ kind: 'num', value: 1 });
  });

  it('Name의 #XX 이스케이프·getPdfNameRaw·getPdfDictRawKey·decodePdfNameBytes·잘못된 UTF-8 폴백을 해석한다', () => {
    const parsed = parseBody('/A#20B');
    expect(parsed).toEqual({ kind: 'name', value: 'A B' });
    if (parsed !== null) {
      expect(getPdfNameRaw(parsed)).toBe('A#20B');
      expect(getPdfNameRaw({ kind: 'num', value: 1 })).toBeUndefined();
    }
    expect([...decodePdfNameBytes('A#20#FF')]).toEqual([0x41, 0x20, 0xff]);
    // Invalid UTF-8 byte sequence falls back to latin1 losslessly
    expect(decodePdfName('#FF#FE')).toBe('\u00ff\u00fe');
    const dict = parseBody('<< /K#201 /V >>');
    expect(dict?.kind).toBe('dict');
    if (dict?.kind === 'dict') {
      expect(getPdfDictRawKey(dict.entries, 'K 1')).toBe('K#201');
      expect(getPdfDictRawKey(dict.entries, 'Missing')).toBeUndefined();
    }
  });

  it('decodePdfTextBytes는 PDFDocEncoding 0x18-0x1F·0x80-0xA0 전체 테이블과 UTF-16BE(서로게이트 쌍 포함)를 디코딩하고 오류 입력을 거부한다', () => {
    expect(decodePdfTextBytes(Buffer.from([0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f]))).toBe(
      '\u02d8\u02c7\u02c6\u02d9\u02dd\u02db\u02da\u02dc',
    );
    const expected0x80To0xA0 = [
      0x2022, 0x2020, 0x2021, 0x2026, 0x2014, 0x2013, 0x0192, 0x2044,
      0x2039, 0x203a, 0x2212, 0x2030, 0x201e, 0x201c, 0x201d, 0x2018,
      0x2019, 0x201a, 0x2122, 0xfb01, 0xfb02, 0x0141, 0x0152, 0x0160,
      0x0178, 0x017d, 0x0131, 0x0142, 0x0153, 0x0161, 0x017e, 0xfffd,
      0x20ac,
    ].map((cp) => String.fromCharCode(cp)).join('');
    const bytes0x80To0xA0 = Buffer.from(Array.from({ length: 0xa0 - 0x80 + 1 }, (_, i) => 0x80 + i));
    expect(decodePdfTextBytes(bytes0x80To0xA0)).toBe(expected0x80To0xA0);
    expect(decodePdfTextBytes(Buffer.from([0x9f]))).toBe('\ufffd');
    expect(decodePdfTextBytes(Buffer.from([0xfe, 0xff, 0xd5, 0x5c, 0xae, 0x00]))).toBe('한글');
    // Valid UTF-16BE surrogate pair (U+1F600)
    expect(decodePdfTextBytes(Buffer.from([0xfe, 0xff, 0xd8, 0x3d, 0xde, 0x00]))).toBe('😀');
    expect(() => decodePdfTextBytes(Buffer.from([0xfe, 0xff, 0x00]))).toThrow('odd byte length');
    expect(() => decodePdfTextBytes(Buffer.from([0xfe, 0xff, 0xd8, 0x00]))).toThrow('surrogate');
    expect(() => decodePdfTextBytes(Buffer.from([0xfe, 0xff, 0xdc, 0x00]))).toThrow('surrogate');
  });

  it('빈 리터럴/헥스 문자열과 NaN/Infinity 숫자, 중첩 깊이 > 64, 잘못된 입력, 중복 키를 처리한다', () => {
    expect(parseBody('()')).toEqual({ kind: 'string', value: Buffer.alloc(0) });
    expect(parseBody('<>')).toEqual({ kind: 'string', value: Buffer.alloc(0) });
    expect(parseBody('1..2')).toBeNull();
    expect(parseTokensToObject([{ kind: 'num', start: 0, end: 1, value: Number.POSITIVE_INFINITY }], Buffer.from('x'), 0)).toBeNull();
    expect(parseTokensToObject([{ kind: 'num', start: 0, end: 1, value: Number.NEGATIVE_INFINITY }], Buffer.from('x'), 0)).toBeNull();
    const deep = `${'['.repeat(66)}1${']'.repeat(66)}`;
    expect(parseBody(deep)).toBeNull();
    const dup = parseBody('<< /A 1 /A 2 >>');
    expect(dup && getDictEntry(dup, 'A')).toEqual({ kind: 'num', value: 2 });
    // Distinct raw byte sequences colliding after UTF-8/latin1 decoding keep latest value
    // while preserving the overwritten raw key/value entry in getPdfDictKeyCollisions.
    const collision = parseBody('<< /#C3#A9 1 /#E9 2 >>');
    expect(collision && getDictEntry(collision, '\u00e9')).toEqual({ kind: 'num', value: 2 });
    expect(collision?.kind === 'dict' && getPdfDictRawKey(collision.entries, '\u00e9')).toBe('#E9');
    expect(collision?.kind === 'dict' ? getPdfDictKeyCollisions(collision.entries) : []).toEqual([
      {
        decodedKey: '\u00e9',
        previousRaw: '#C3#A9',
        previousValue: { kind: 'num', value: 1 },
        currentRaw: '#E9',
        currentValue: { kind: 'num', value: 2 },
      },
    ]);
    expect(dup?.kind === 'dict' ? getPdfDictKeyCollisions(dup.entries) : null).toEqual([]);
    expect(parseBody('<< /A >>')).toBeNull();
    expect(parseBody('[ 1 2')).toBeNull();
    expect(parseBody('<< /A 1')).toBeNull();
    expect(parseBody('garbage')).toBeNull();
  });

  it('getPdfText는 name/string이 아니거나 값이 없으면 undefined다', () => {
    expect(getPdfText(undefined)).toBeUndefined();
    expect(getPdfText({ kind: 'num', value: 1 })).toBeUndefined();
    expect(getPdfText({ kind: 'ref', target: 1, gen: 0 })).toBeUndefined();
    expect(getPdfText({ kind: 'array', items: [] })).toBeUndefined();
  });
});

