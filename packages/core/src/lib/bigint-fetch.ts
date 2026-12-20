import {
  getApiOrigin,
  normalizeHeaders,
  parseErrorResponse,
} from './api-client.js';
import { bigintJson } from './bigint-json.js';

/**
 * BigInt-safe fetch wrapper using the `@publix/core` tagged wire format and
 * shared API client helpers (`getApiOrigin`, `normalizeHeaders`, `parseErrorResponse`).
 *
 * @template T - Expected response data type.
 * @param endpoint - API path (origin is prepended via configured API origin).
 * @param options - Fetch options.
 * @returns Unwrapped `data` (or `undefined` for 204 No Content).
 * @throws {ApiError} On non-OK responses or `ok: false` envelopes.
 *
 * @example
 * ```ts
 * const job = await bigintFetch<OutputJobResponse>('/output-jobs/job-1');
 * ```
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
