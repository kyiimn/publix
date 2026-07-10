import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchApi, ApiError } from './api';

describe('fetchApi', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('unwraps { ok, data } envelope and returns data on success', async () => {
    const responseData = { id: 'abc-123', name: 'Test User' };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, data: responseData }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    vi.stubEnv('VITE_API_ORIGIN', '');

    const result = await fetchApi<typeof responseData>('/system/users');
    expect(result).toEqual(responseData);
    expect(fetch).toHaveBeenCalledWith('/system/users', expect.objectContaining({
      headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
    }));
  });

  it('returns undefined on 204 No Content', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));

    const result = await fetchApi('/system/users/1', { method: 'DELETE' });
    expect(result).toBeUndefined();
  });

  it('throws ApiError with fieldErrors on 422', async () => {
    const errorBody = {
      ok: false,
      message: 'Validation error',
      errors: {
        email: ['Expected string, received number'],
        name: ['Name is required'],
      },
    };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(errorBody), { status: 422 }),
    );

    try {
      await fetchApi('/system/users', { method: 'POST', body: '{}' });
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(422);
      expect(apiError.message).toBe('Validation error');
      expect(apiError.fieldErrors).toEqual({
        email: ['Expected string, received number'],
        name: ['Name is required'],
      });
    }
  });

  it('throws ApiError with status and message on other errors', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('Internal Server Error', { status: 500 }),
    );

    try {
      await fetchApi('/system/users');
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(500);
      expect(apiError.message).toBe('Internal Server Error');
      expect(apiError.fieldErrors).toEqual({});
    }
  });

  it('prepends VITE_API_ORIGIN to URL when set', async () => {
    vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000');
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, data: { result: true } }), {
        status: 200,
      }),
    );

    await fetchApi('/system/health');
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/system/health',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    );
  });

  it('returns body as-is when envelope is absent', async () => {
    const directData = { message: 'pong' };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(directData), { status: 200 }),
    );

    const result = await fetchApi<{ message: string }>('/system/health');
    expect(result).toEqual(directData);
  });

  it('throws ApiError on 422 when response is not valid JSON', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('not json', { status: 422 }),
    );

    try {
      await fetchApi('/system/users');
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(422);
      expect(apiError.message).toBe('Validation error');
      expect(apiError.fieldErrors).toEqual({});
    }
  });

  it('throws ApiError on 422 when errors field is missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, message: 'Bad request' }), {
        status: 422,
      }),
    );

    try {
      await fetchApi('/system/users');
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(422);
      expect(apiError.message).toBe('Validation error');
      expect(apiError.fieldErrors).toEqual({});
    }
  });
});