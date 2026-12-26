import { describe, expect, it } from 'vitest';
import { encodePdfTextString } from './pdf-strings.js';

describe('encodePdfTextString — PDF 텍스트 문자열', () => {
  it('ASCII 인쇄 가능 문자열은 리터럴로 쓰고 빈 문자열·경계 코드(0x1F/0x20/0x7E/0x7F)를 처리한다', () => {
    expect(encodePdfTextString('').toString('latin1')).toBe('()');
    expect(encodePdfTextString('PDF/X-4').toString('latin1')).toBe('(PDF/X-4)');
    expect(encodePdfTextString(' ~').toString('latin1')).toBe('( ~)');
    expect(encodePdfTextString('\u001f').toString('latin1')).toBe('<FEFF001F>');
    expect(encodePdfTextString('\u007f').toString('latin1')).toBe('<FEFF007F>');
  });

  it('괄호와 백슬래시를 이스케이프한다', () => {
    expect(encodePdfTextString('a(b)c\\d').toString('latin1')).toBe('(a\\(b\\)c\\\\d)');
  });

  it('한글 및 혼합 ASCII/비-ASCII 문자열은 UTF-16BE BOM 헥스 문자열로 쓴다', () => {
    expect(encodePdfTextString('한글').toString('latin1')).toBe('<FEFFD55CAE00>');
    expect(encodePdfTextString('A한B').toString('latin1')).toBe('<FEFF0041D55C0042>');
  });

  it('제어 문자도 UTF-16BE 헥스 문자열로 쓴다', () => {
    expect(encodePdfTextString('A\u0001B').toString('latin1')).toBe('<FEFF004100010042>');
  });

  it('유효한 서로게이트 쌍은 허용하고 짝이 없는 서로게이트는 거부한다', () => {
    expect(encodePdfTextString('😀').toString('latin1')).toBe('<FEFFD83DDE00>');
    expect(() => encodePdfTextString(`a${String.fromCharCode(0xd800)}b`)).toThrow('surrogate');
    expect(() => encodePdfTextString(`a${String.fromCharCode(0xdc00)}b`)).toThrow('surrogate');
    expect(() => encodePdfTextString(String.fromCharCode(0xd83d))).toThrow('surrogate');
    expect(() => encodePdfTextString(String.fromCharCode(0xd800, 0xd800))).toThrow('surrogate');
  });
});

