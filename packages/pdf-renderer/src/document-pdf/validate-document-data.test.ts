import { describe, expect, it } from 'vitest';
import { isValidDocumentData } from './validate-document-data.js';

const validPage = { id: 'p1', width: 100, height: 200, children: [] };
const validData = { width: 100, height: 200, pages: [validPage] };

describe('validate-document-data — isValidDocumentData', () => {
  it('최소 필수(width/height/pages)만 있는 올바른 데이터를 허용한다', () => {
    expect(isValidDocumentData({ width: 100, height: 200, pages: [] })).toBe(true);
    expect(isValidDocumentData(validData)).toBe(true);
  });

  it('비객체(null/배열/원시값)는 거부한다', () => {
    expect(isValidDocumentData(null)).toBe(false);
    expect(isValidDocumentData([1, 2, 3])).toBe(false);
    expect(isValidDocumentData('nope')).toBe(false);
    expect(isValidDocumentData(42)).toBe(false);
  });

  it('width/height가 양의 유한수여야 한다', () => {
    expect(isValidDocumentData({ height: 200, pages: [] })).toBe(false);
    expect(isValidDocumentData({ width: 100, pages: [] })).toBe(false);
    expect(isValidDocumentData({ width: '100', height: 200, pages: [] })).toBe(false);
    expect(isValidDocumentData({ width: 0, height: 200, pages: [] })).toBe(false);
    expect(isValidDocumentData({ width: -1, height: 200, pages: [] })).toBe(false);
    expect(isValidDocumentData({ width: Number.NaN, height: 200, pages: [] })).toBe(false);
    expect(isValidDocumentData({ width: Number.POSITIVE_INFINITY, height: 200, pages: [] })).toBe(false);
  });

  it('columns/gap는 숫자 또는 숫자 배열이어야 한다', () => {
    expect(isValidDocumentData({ ...validData, columns: 2 })).toBe(true);
    expect(isValidDocumentData({ ...validData, columns: [1, 2, 3] })).toBe(true);
    expect(isValidDocumentData({ ...validData, columns: '2' })).toBe(false);
    expect(isValidDocumentData({ ...validData, columns: [1, '2'] })).toBe(false);
    expect(isValidDocumentData({ ...validData, columns: [1, Number.NaN] })).toBe(false);
    expect(isValidDocumentData({ ...validData, gap: 4 })).toBe(true);
    expect(isValidDocumentData({ ...validData, gap: [2, 2] })).toBe(true);
    expect(isValidDocumentData({ ...validData, gap: {} })).toBe(false);
  });

  it('paragraphStyle/textStyle는 객체여야 한다', () => {
    expect(isValidDocumentData({ ...validData, paragraphStyle: { lineHeight: 1.4 } })).toBe(true);
    expect(isValidDocumentData({ ...validData, paragraphStyle: 'x' })).toBe(false);
    expect(isValidDocumentData({ ...validData, paragraphStyle: [1] })).toBe(false);
    expect(isValidDocumentData({ ...validData, textStyle: { fontSize: 12 } })).toBe(true);
    expect(isValidDocumentData({ ...validData, textStyle: null })).toBe(false);
  });

  it('pages는 배열이어야 하고 requireNonEmptyPages가 켜지면 비어 있으면 안 된다', () => {
    expect(isValidDocumentData({ width: 100, height: 200, pages: 'x' })).toBe(false);
    expect(isValidDocumentData({ width: 100, height: 200, pages: {} })).toBe(false);
    expect(isValidDocumentData({ width: 100, height: 200, pages: [] }, { requireNonEmptyPages: true })).toBe(false);
    expect(isValidDocumentData(validData, { requireNonEmptyPages: true })).toBe(true);
  });

  it('페이지 항목은 객체이며 id/width/height/children 타입을 검증한다', () => {
    expect(isValidDocumentData({ width: 100, height: 200, pages: ['x'] })).toBe(false);
    expect(isValidDocumentData({ width: 100, height: 200, pages: [{ id: 7 }] })).toBe(false);
    expect(isValidDocumentData({ width: 100, height: 200, pages: [{ id: 'ok', width: 0 }] })).toBe(false);
    expect(isValidDocumentData({ width: 100, height: 200, pages: [{ id: 'ok', height: -1 }] })).toBe(false);
    expect(isValidDocumentData({ width: 100, height: 200, pages: [{ id: 'ok', children: 'x' }] })).toBe(false);
    expect(isValidDocumentData({ width: 100, height: 200, pages: [{ id: 'ok' }] })).toBe(true);
  });
});
