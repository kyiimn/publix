import { describe, expect, it } from 'vitest';
import { HttpError } from './http-error.js';

describe('HttpError', () => {
  it('keeps status, message, and optional code', () => {
    const error = new HttpError(409, 'Conflict', 'STALE_REVISION');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('HttpError');
    expect(error.status).toBe(409);
    expect(error.message).toBe('Conflict');
    expect(error.code).toBe('STALE_REVISION');
  });

  it('leaves code undefined when omitted', () => {
    const error = new HttpError(404, 'Not found');

    expect(error.code).toBeUndefined();
  });
});
