import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, configureApi } from './api-client.js';
import { bigintFetch } from './bigint-fetch.js';

const mockFetch = vi.fn<typeof fetch>();

describe('bigintFetch', () => {
  beforeEach(() => {
    configureApi({ getOrigin: () => 'http://localhost:3100' });
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    mockFetch.mockReset();
    vi.unstubAllGlobals();
  });

  it('unwraps { ok: true, data } envelopes and revives bigint tags', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        '{"ok":true,"data":{"uid":"c-1","limit":{"storageBytes":{"__bigint__":"9007199254740993"}}}}',
        { status: 200 },
      ),
    );

    const result = await bigintFetch<{ uid: string; limit: { storageBytes: bigint } }>(
      '/system/companies/c-1',
    );

    expect(result?.limit.storageBytes).toBe(9007199254740993n);
    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:3100/system/companies/c-1',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('returns undefined on 204 No Content', async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(bigintFetch('/system/companies/c-1', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('throws ApiError with server code on non-OK responses', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('{"ok":false,"message":"Not found","code":"NOT_FOUND"}', { status: 404 }),
    );

    const error = await bigintFetch('/system/companies/missing').catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(404);
    expect((error as ApiError).code).toBe('NOT_FOUND');
  });

  it('throws ApiError when a 200 envelope carries ok: false', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('{"ok":false,"message":"Denied","code":"FORBIDDEN"}', { status: 200 }),
    );

    const error = await bigintFetch('/system/companies').catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('FORBIDDEN');
  });
});
