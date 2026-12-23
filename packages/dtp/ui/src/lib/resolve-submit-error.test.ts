import { describe, expect, it } from 'vitest';
import { ApiError } from '@publix/core';
import { resolveSubmitError } from './resolve-submit-error';

describe('resolveSubmitError', () => {
  it('joins 422 field errors into a single message', (): void => {
    const err = new ApiError(422, 'Validation error', {
      name: ['부서명을 입력하세요'],
      sort: ['정렬 순서는 0 이상의 정수를 입력하세요'],
    });
    expect(resolveSubmitError(err, '저장에 실패했습니다.')).toBe(
      '부서명을 입력하세요, 정렬 순서는 0 이상의 정수를 입력하세요',
    );
  });

  it('returns the placeholder when field errors are present but empty', (): void => {
    const err = new ApiError(422, 'Validation error', { name: [] });
    expect(resolveSubmitError(err, '저장에 실패했습니다.')).toBe('입력값을 확인해주세요.');
  });

  it('returns the fallback for a non-ApiError', (): void => {
    expect(resolveSubmitError(new Error('boom'), '저장에 실패했습니다.')).toBe('저장에 실패했습니다.');
  });
});
