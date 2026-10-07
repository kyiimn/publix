import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError, configureApi, fetchApi } from './api-client.js';

let testOrigin = '';

beforeEach(() => {
  testOrigin = '';
  configureApi({ getOrigin: () => testOrigin });
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('fetchApi', () => {
  it('unwraps { ok, data } envelope and returns data on success', async () => {
    const responseData = { id: 'abc-123', name: 'Test User' };
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true, data: responseData }));

    const result = await fetchApi<typeof responseData>('/users');
    expect(result).toEqual(responseData);
    expect(fetch).toHaveBeenCalledWith('/users', expect.objectContaining({
      headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      credentials: 'include',
    }));
  });

  it('returns undefined on 204 No Content', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));

    const result = await fetchApi('/users/1', { method: 'DELETE' });
    expect(result).toBeUndefined();
  });

  it('throws ApiError with fieldErrors on 422', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      jsonResponse(
        { ok: false, message: 'Validation error', errors: { email: ['Expected string, received number'] } },
        422,
      ),
    );

    try {
      await fetchApi('/users', { method: 'POST', body: '{}' });
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(422);
      expect(apiError.message).toBe('Validation error');
      expect(apiError.fieldErrors).toEqual({ email: ['Expected string, received number'] });
    }
  });

  it('throws ApiError with status and message on other errors', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Internal Server Error', { status: 500 }));

    try {
      await fetchApi('/users');
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(500);
      expect(apiError.message).toBe('Internal Server Error');
      expect(apiError.fieldErrors).toEqual({});
    }
  });

  it('prepends the configured origin to the URL', async () => {
    testOrigin = 'http://localhost:3000';
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true, data: { result: true } }));

    await fetchApi('/health');
    expect(fetch).toHaveBeenCalledWith('http://localhost:3000/health', expect.objectContaining({
      headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
    }));
  });

  it('returns body as-is when envelope is absent', async () => {
    const directData = { message: 'pong' };
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(directData));

    const result = await fetchApi<{ message: string }>('/health');
    expect(result).toEqual(directData);
  });

  it('throws ApiError on 422 when response is not valid JSON', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('not json', { status: 422 }));

    try {
      await fetchApi('/users');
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
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: false, message: 'Bad request' }, 422));

    try {
      await fetchApi('/users');
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(422);
      expect(apiError.message).toBe('Bad request');
      expect(apiError.fieldErrors).toEqual({});
    }
  });

  it('sends credentials: include on every request', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true, data: { id: '1' } }));

    await fetchApi('/users');

    expect(fetch).toHaveBeenCalledWith('/users', expect.objectContaining({ credentials: 'include' }));
  });

  it('throws ApiError on 401 without retrying', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: false, message: 'Token expired' }, 401));

    try {
      await fetchApi('/users');
      expect.unreachable('Should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(401);
      expect((error as ApiError).message).toBe('Token expired');
    }

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('omits Content-Type for FormData bodies', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true, data: null }));

    await fetchApi('/upload', { method: 'POST', body: new FormData() });

    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(init.headers).not.toHaveProperty('Content-Type');
  });
});

describe('fetchBlob', () => {
  it('returns the raw ArrayBuffer on success', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(bytes, { status: 200 }));

    const { fetchBlob } = await import('./api-client.js');
    const buffer = await fetchBlob('/storage/font/1');
    expect(new Uint8Array(buffer)).toEqual(bytes);
  });
});
