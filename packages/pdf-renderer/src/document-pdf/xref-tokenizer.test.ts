import { describe, expect, it } from 'vitest';
import {
  findRefArrayAfterName,
  patchObjectDictRefs,
  parseObjectHeader,
  tokenizePdfObjectBody,
} from './xref-tokenizer.js';

describe('tokenizePdfObjectBody — 사전 토큰화', () => {
  it('숫자 배열(`[ 0 0 200 100 ]`)은 참조로 접히지 않는다', () => {
    const body = Buffer.from('<<\n/MediaBox [ 0 0 200 100 ]\n/Count 3\n>>\nendobj\n', 'latin1');
    const { tokens, streamStart } = tokenizePdfObjectBody(body);
    expect(streamStart).toBeUndefined();
    const kinds = tokens.map((token) => token.kind).join(',');
    expect(kinds).not.toContain('ref');
    // 모든 바이트가 보존되는지 — 패치 없이 재조립하면 원본과 동일
    const { dict } = patchObjectDictRefs(body, new Map());
    expect(dict.equals(body)).toBe(true);
  });

  it('`num num R` 3토큰은 하나의 참조로 접힌다', () => {
    const body = Buffer.from('<<\n/Root 2 0 R\n/Kids [ 5 0 R 7 0 R ]\n>>\nendobj\n', 'latin1');
    const { tokens } = tokenizePdfObjectBody(body);
    const refs = tokens.filter((token) => token.kind === 'ref');
    expect(refs).toHaveLength(3);
  });
});

describe('patchObjectDictRefs — 참조 패치', () => {
  it('중첩 사전·배열의 참조를 새 번호로 패치하고 나머지 바이트를 보존한다', () => {
    const body = Buffer.from('<<\n/Parent 4 0 R\n/Resources << /Font << /F1 8 0 R >> >>\n/Kids [ 5 0 R 6 0 R ]\n>>\nendobj\n', 'latin1');
    const { dict } = patchObjectDictRefs(body, new Map([[4, 10], [5, 11], [6, 12], [8, 13]]));
    expect(dict.toString('latin1')).toBe(
      '<<\n/Parent 10 0 R\n/Resources << /Font << /F1 13 0 R >> >>\n/Kids [ 11 0 R 12 0 R ]\n>>\nendobj\n',
    );
  });

  it('문자열 안의 `N 0 R` 텍스트는 패치하지 않는다 (중첩 괄호·이스케이프 포함)', () => {
    const body = Buffer.from('<<\n/Title (ref 4 0 R (nested 5 0 R) \\) 6 0 R)\n/P 9 0 R\n>>\nendobj\n', 'latin1');
    const { dict } = patchObjectDictRefs(body, new Map([[9, 20]]));
    const text = dict.toString('latin1');
    expect(text).toContain('(ref 4 0 R (nested 5 0 R) \\) 6 0 R)');
    expect(text).toContain('/P 20 0 R');
  });

  it('헥스 문자열 안의 `4 0 R` 같은 텍스트는 패치하지 않는다', () => {
    const body = Buffer.from('<<\n/ID <340 0 R52AB>\n/P 9 0 R\n>>\nendobj\n', 'latin1');
    const { dict } = patchObjectDictRefs(body, new Map([[9, 20]]));
    const text = dict.toString('latin1');
    expect(text).toContain('/ID <340 0 R52AB>');
    expect(text).toContain('/P 20 0 R');
  });

  it('`stream` 이후 바이트는 전혀 손대지 않는다 (스트림 내 `N 0 R` 보존)', () => {
    const body = Buffer.from('<<\n/Length 9\n/P 9 0 R\n>>\nstream\n7 0 R endstream bytes 99 0 R\nendstream\nendobj\n', 'latin1');
    const { dict, streamStart } = patchObjectDictRefs(body, new Map([[9, 20]]));
    expect(streamStart).not.toBeUndefined();
    expect(dict.toString('latin1')).toBe('<<\n/Length 9\n/P 20 0 R\n>>\n');
    const rest = body.subarray(streamStart ?? 0).toString('latin1');
    expect(rest).toBe('stream\n7 0 R endstream bytes 99 0 R\nendstream\nendobj\n');
  });

  it('gen 0이 아닌 참조는 throw한다', () => {
    const body = Buffer.from('<< /P 9 1 R >>\nendobj\n', 'latin1');
    expect(() => patchObjectDictRefs(body, new Map([[9, 20]]))).toThrow('non-zero generation');
  });

  it('refMap에 없는 참조는 throw한다', () => {
    const body = Buffer.from('<< /P 9 0 R >>\nendobj\n', 'latin1');
    expect(() => patchObjectDictRefs(body, new Map())).toThrow('unknown object reference 9 0 R');
  });
});

describe('parseObjectHeader — 객체 헤더', () => {
  it('`N 0 obj` 헤더를 파싱한다', () => {
    const header = parseObjectHeader(Buffer.from('12 0 obj\n<< /A 1 >>\nendobj\n', 'latin1'));
    expect(header.objNum).toBe(12);
    expect(header.bodyStart).toBe(8);
  });

  it('gen 0이 아니면 throw한다', () => {
    expect(() => parseObjectHeader(Buffer.from('12 1 obj\n<< >>\nendobj\n', 'latin1'))).toThrow('non-zero object generation');
  });

  it('망가진 헤더면 throw한다', () => {
    expect(() => parseObjectHeader(Buffer.from('garbage\n', 'latin1'))).toThrow('malformed PDF object header');
  });
});

describe('findRefArrayAfterName — `/Kids` 참조 배열', () => {
  it('`/Kids [ 5 0 R 7 0 R ]` 참조 목록을 반환한다', () => {
    const body = Buffer.from('<<\n/Type /Pages\n/Kids [ 5 0 R 7 0 R ]\n/Count 2\n>>\nendobj\n', 'latin1');
    const { tokens } = tokenizePdfObjectBody(body);
    const kids = findRefArrayAfterName(tokens, 'Kids');
    expect(kids).toEqual([{ target: 5, gen: 0 }, { target: 7, gen: 0 }]);
  });

  it('배열에 비참조 항목이 있으면 throw한다', () => {
    const body = Buffer.from('<< /Kids [ 5 0 R 200 ] >>\nendobj\n', 'latin1');
    const { tokens } = tokenizePdfObjectBody(body);
    expect(() => findRefArrayAfterName(tokens, 'Kids')).toThrow('non-reference entry');
  });
});