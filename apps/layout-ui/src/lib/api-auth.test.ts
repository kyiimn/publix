import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchApi, ApiError } from './api';

const OK_ENVELOPE = <T>(data: T) =>
  new Response(JSON.stringify({ ok: true, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const ERROR_401 = (message = 'Unauthorized') =>
  new Response(JSON.stringify({ ok: false, message }), { status: 401 });

const ERROR_500 = (message = 'Internal Server Error') =>
  new Response(message, { status: 500 });

describe('fetchApi auth (cookie-based)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('credentials', () => {
    it('sends credentials: include on every request', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(OK_ENVELOPE({ id: '1' }));
      vi.stubEnv('VITE_API_ORIGIN', '');

      await fetchApi('/users');

      expect(fetch).toHaveBeenCalledWith(
        '/users',
        expect.objectContaining({
          credentials: 'include',
        }),
      );
    });
  });

  describe('401 errors', () => {
    it('throws ApiError on 401 without retrying', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(ERROR_401('Token expired'));

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(401);
        expect(apiError.message).toBe('Token expired');
      }

      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('non-401 errors unchanged', () => {
    it('still throws ApiError on 500', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(ERROR_500());

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(500);
      }
    });

    it('still throws ApiError with fieldErrors on 422', async () => {
      const errorBody = {
        ok: false,
        message: 'Validation error',
        errors: { email: ['Invalid email'] },
      };
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(errorBody), { status: 422 }),
      );

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(422);
        expect(apiError.fieldErrors).toEqual({ email: ['Invalid email'] });
      }
    });
  });
});