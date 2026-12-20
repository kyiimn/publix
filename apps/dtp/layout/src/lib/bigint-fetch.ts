import {
  bigintJson,
  getApiOrigin,
  normalizeHeaders,
  parseErrorResponse,
} from '@publix/core';

/**
 * BigInt-safe fetch wrapper using the `@publix/core` tagged wire format and
 * shared API client helpers (`getApiOrigin`, `normalizeHeaders`, `parseErrorResponse`).
 *
 * @param endpoint - API path (origin is prepended via configured API origin)
 * @param options - fetch options
 * @returns unwrapped `data` (or `undefined` for 204)
 * @throws {ApiError} on non-OK responses or `ok: false` envelopes
 */
export const bigintFetch = async <T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T | undefined> => {
  const origin = getApiOrigin();
  const isFormData = options?.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...normalizeHeaders(options?.headers),
  };
  const response = await fetch(`${origin}${endpoint}`, {
    ...options,
    headers,
    credentials: 'include',
  });
  if (response.status === 204) return undefined;
  const text = await response.text();
  if (!response.ok) {
    throw parseErrorResponse(response.status, text);
  }
  const body = bigintJson.parse<unknown>(text);
  if (body !== null && typeof body === 'object' && 'ok' in body) {
    const envelope = body as { ok?: unknown; data?: T };
    if (envelope.ok === false) {
      throw parseErrorResponse(response.status, text);
    }
    if ('data' in envelope) {
      return envelope.data;
    }
  }
  return body as T;
};
