import { describe, expect, it } from 'vitest';
import type { PageAddFormValues } from './page-add-form';
import {
  buildPageAddSpec,
  createInitialValues,
  getPageAddCountError,
  getPageNumberError,
  type PageAddDefaults,
} from './page-add-spec';

const baseDefaults: PageAddDefaults = {
  width: 210,
  height: 297,
  paddingTop: 10,
  paddingRight: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  bleedTop: 3,
  bleedRight: 3,
  bleedBottom: 3,
  bleedLeft: 3,
  columns: [190],
  gap: 5,
  paragraphStyle: { textAlign: 'justify' },
  textStyle: { fontSize: 10 },
};

const baseForm = (overrides: Partial<PageAddFormValues> = {}): PageAddFormValues => ({
  ...createInitialValues(baseDefaults),
  ...overrides,
});

describe('getPageAddCountError', () => {
  it('1 이상 최대값 이하의 정수는 허용한다', () => {
    expect(getPageAddCountError(1)).toBeNull();
    expect(getPageAddCountError(100)).toBeNull();
    expect(getPageAddCountError('3')).toBeNull();
  });

  it('0·음수·소수·비숫자는 오류를 반환한다', () => {
    expect(getPageAddCountError(0)).toBe('면 수는 1 이상의 정수여야 합니다.');
    expect(getPageAddCountError(-1)).toBe('면 수는 1 이상의 정수여야 합니다.');
    expect(getPageAddCountError(1.5)).toBe('면 수는 1 이상의 정수여야 합니다.');
    expect(getPageAddCountError('abc')).toBe('면 수는 1 이상의 정수여야 합니다.');
    expect(getPageAddCountError('')).toBe('면 수는 1 이상의 정수여야 합니다.');
  });

  it('최대값을 초과하면 오류를 반환한다', () => {
    expect(getPageAddCountError(101)).toBe('면 수는 100 이하여야 합니다.');
  });
});

describe('getPageNumberError', () => {
  it('빈 값은 auto로 허용한다', () => {
    expect(getPageNumberError(baseForm({ pageNumber: '' }))).toBeNull();
  });

  it('양의 정수가 아니면 오류를 반환한다', () => {
    expect(getPageNumberError(baseForm({ pageNumber: '0' }))).toBe('면번호는 양의 정수여야 합니다.');
    expect(getPageNumberError(baseForm({ pageNumber: '1.5' }))).toBe('면번호는 양의 정수여야 합니다.');
    expect(getPageNumberError(baseForm({ pageNumber: '3' }))).toBeNull();
  });
});

describe('buildPageAddSpec', () => {
  it('면번호가 비면 pageNumber 키를 만들지 않는다(auto)', () => {
    const spec = buildPageAddSpec(baseForm({ pageNumber: '' }), {}, {});
    expect('pageNumber' in spec).toBe(false);
  });

  it('면번호·섹션명을 지정하면 반영한다', () => {
    const spec = buildPageAddSpec(baseForm({ pageNumber: '5', sectionName: '제1장' }), {}, {});
    expect(spec.pageNumber).toBe(5);
    expect(spec.sectionName).toBe('제1장');
  });
});
