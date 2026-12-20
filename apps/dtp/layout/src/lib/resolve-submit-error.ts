import { ApiError, getErrorMessage } from '@publix/core';

/**
 * Converts a 422 field-error response to a single user-facing message.
 *
 * @param err - Caught error.
 * @param fallback - Message used when the error is not a 422 field error.
 * @returns A user-facing message.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * resolveSubmitError(err, '저장에 실패했습니다.');
 * ```
 */
export const resolveSubmitError = (err: unknown, fallback: string): string => {
  if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
    return Object.values(err.fieldErrors).flat().join(', ') || '입력값을 확인해주세요.';
  }
  return getErrorMessage(err, fallback);
};
