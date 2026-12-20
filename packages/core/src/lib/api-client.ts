/**
 * Shared API client primitives for publix frontends.
 *
 * Both `apps/cts/layout` and `apps/cts/system` talk to the same Express API and
 * share identical error semantics: envelope unwrapping, 204 No Content, and
 * 422 field errors. This module is the single source of truth for that logic.
 *
 * Environment origin is NOT read here — `import.meta.env` is unavailable to
 * the Node-typed core package. Apps inject their origin via
 * {@link createApiClient}'s `getOrigin` callback.
 *
 * @module @publix/core/api-client
 */

import { resolveErrorMessage } from './error-codes.js';

/** Structured error envelope returned by the API on failure. */
type ErrorEnvelope = {
  ok?: boolean;
  message?: string;
  code?: string;
  errors?: Record<string, string[]>;
};

/**
 * Error thrown for non-OK API responses.
 *
 * - On 422, `fieldErrors` contains per-field validation messages.
 * - `code` carries the server error code (e.g. `'DUPLICATE'`, `'NOT_FOUND'`) when available.
 *
 * @param status - HTTP status code
 * @param message - Human-readable error message extracted from the server response
 * @param fieldErrors - Per-field validation messages (422 only)
 * @param code - Machine-readable error code from the server, or `undefined`
 * @example
 * ```ts
 * throw new ApiError(404, 'Not found', {}, 'NOT_FOUND');
 * ```
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string[]>;
  readonly code: string | undefined;

  constructor(
    status: number,
    message: string,
    fieldErrors: Record<string, string[]> = {},
    code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.code = code;
  }
}

/**
 * Build a URL query string from an object, skipping undefined/null values.
 *
 * @param params - Key/value pairs to serialize; `undefined`/`null` entries are omitted.
 * @returns A leading-`?` query string, or `''` when no values are present.
 * @example
 * ```ts
 * buildQueryString({ page: 1, limit: 20, search: undefined });
 * // => '?page=1&limit=20'
 * ```
 */
export const buildQueryString = (
  params: Record<string, string | number | boolean | undefined | null>,
): string => {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      searchParams.set(key, String(value));
    }
  }
  const qs = searchParams.toString();
  return qs ? `?${qs}` : '';
};

/**
 * Maps an error to a user-facing Korean message.
 *
 * Delegates code/message/status resolution to {@link resolveErrorMessage},
 * then applies UI-specific overrides:
 * - 422 field-error extraction (first field-level message)
 * - `TypeError: Failed to fetch` → network connection message
 *
 * @param err - The caught error (may or may not be an {@link ApiError})
 * @param fallback - Default message when the error is not an {@link ApiError}
 * @returns Korean user-facing error message
 * @example
 * ```ts
 * getErrorMessage(new ApiError(404, 'Not found')); // → '...'
 * getErrorMessage(new TypeError('Failed to fetch')); // → 네트워크 연결에 실패했습니다...
 * ```
 */
export const getErrorMessage = (
  err: unknown,
  fallback = '요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.',
): string => {
  if (!(err instanceof ApiError)) {
    if (err instanceof TypeError && err.message === 'Failed to fetch') {
      return '네트워크 연결에 실패했습니다. 인터넷 연결을 확인해주세요.';
    }
    return fallback;
  }

  const { status, message, code, fieldErrors } = err;

  if (status === 422 && Object.keys(fieldErrors).length > 0) {
    return fieldErrors['']?.[0] || resolveErrorMessage(code, message, status, fallback);
  }

  return resolveErrorMessage(code, message, status, fallback);
};

/**
 * Normalize various `HeadersInit` forms into a plain `Record<string, string>`.
 *
 * @param headers - Any `HeadersInit` value (`Headers`, tuple array, or record).
 * @returns A plain header record.
 * @example
 * ```ts
 * normalizeHeaders(new Headers({ Accept: 'application/json' })); // { accept: 'application/json' }
 * ```
 */
export const normalizeHeaders = (headers: HeadersInit | undefined): Record<string, string> => {
  if (!headers) return {};
  if (headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers as [string, string][]);
  return headers as Record<string, string>;
};

/**
 * Parse a non-OK response body into an {@link ApiError}.
 *
 * @param status - HTTP status code.
 * @param text - Raw response body text.
 * @returns The typed error to throw.
 * @example
 * ```ts
 * throw parseErrorResponse(422, '{"message":"Invalid","errors":{"email":["bad"]}}');
 * ```
 */
export const parseErrorResponse = (status: number, text: string): ApiError => {
  let parsed: ErrorEnvelope | null = null;
  try {
    parsed = JSON.parse(text) as ErrorEnvelope | null;
  } catch {
    // Not JSON — fall through to plain-text handling
  }

  if (parsed && typeof parsed === 'object') {
    const message = parsed.message || `HTTP ${status}`;
    const code = parsed.code;
    const errors = parsed.errors;

    if (status === 422 && typeof errors === 'object' && errors !== null) {
      return new ApiError(422, message, errors, code);
    }

    return new ApiError(status, message, {}, code);
  }

  if (status === 422) {
    return new ApiError(422, 'Validation error');
  }

  return new ApiError(status, text || `HTTP ${status}`);
};

/**
 * Unwrap a `{ ok, data }` envelope, or return the raw body when unwrapped.
 *
 * @template T - Expected response data type.
 * @param response - A successful fetch response.
 * @returns The unwrapped data.
 * @example
 * ```ts
 * const data = await unwrapResponseBody<User>(response);
 * ```
 */
const unwrapResponseBody = async <T>(response: Response): Promise<T | undefined> => {
  const body: unknown = await response.json();

  if (typeof body === 'object' && body !== null && 'ok' in body && 'data' in body) {
    const envelope = body as { ok: boolean; data: unknown };
    return envelope.data as T;
  }

  return body as T;
};

/** Options for {@link configureApi}. */
export type ApiConfigOptions = {
  /**
   * Resolve the API origin for each request. Read lazily so tests can stub the
   * environment between calls.
   *
   * @returns The origin prefix (e.g. `'http://localhost:3000'`), or `''` for same-origin.
   */
  getOrigin: () => string;
};

/** Resolved origin provider; apps override it once at bootstrap. */
let resolveOrigin: () => string = () => '';

/**
 * Return the configured API origin prefix (empty string for same-origin).
 *
 * @returns Current origin string resolved from {@link configureApi}.
 */
export const getApiOrigin = (): string => resolveOrigin();

/**
 * Configure the shared API client origin.
 *
 * Call once at app bootstrap (e.g. `main.tsx`) before any request is made.
 * The callback is invoked lazily per request, so environment stubbing in tests
 * still takes effect.
 *
 * @param options - API configuration.
 * @returns {void}
 * @example
 * ```ts
 * configureApi({ getOrigin: () => import.meta.env.VITE_API_ORIGIN || '' });
 * ```
 */
export const configureApi = ({ getOrigin }: ApiConfigOptions): void => {
  resolveOrigin = getOrigin;
};

/**
 * Generic fetch wrapper for API endpoints.
 *
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
 * Authentication is handled entirely by HttpOnly cookies — no Authorization
 * header is needed; the browser sends cookies automatically with
 * `credentials: 'include'`. When `body` is `FormData`, `Content-Type` is
 * omitted so the browser sets the multipart boundary.
 *
 * @template T - Expected response data type.
 * @param endpoint - Full API path (e.g. `/admin/users`).
 * @param options - Fetch options.
 * @returns Parsed data, or `undefined` for 204 No Content.
 * @throws {ApiError} On non-OK responses.
 * @example
 * ```ts
 * const user = await fetchApi<UserResponse>('/admin/users/1');
 * ```
 */
export const fetchApi = async <T>(endpoint: string, options?: RequestInit): Promise<T | undefined> => {
  const url = `${resolveOrigin()}${endpoint}`;

  const normalizedHeaders = normalizeHeaders(options?.headers);
  const isFormData = options?.body instanceof FormData;

  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...normalizedHeaders,
  };

  const response = await fetch(url, { ...options, headers, credentials: 'include' });

  if (response.status === 204) {
    return undefined;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw parseErrorResponse(response.status, text);
  }

  return unwrapResponseBody<T>(response);
};

/**
 * Fetch a binary endpoint as an `ArrayBuffer`.
 *
 * @param endpoint - API path.
 * @returns The raw response bytes.
 * @throws {ApiError} On non-OK responses.
 * @example
 * ```ts
 * const bytes = await fetchBlob('/storage/font/123');
 * ```
 */
export const fetchBlob = async (endpoint: string): Promise<ArrayBuffer> => {
  const response = await fetch(`${resolveOrigin()}${endpoint}`, { credentials: 'include' });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw parseErrorResponse(response.status, text);
  }

  return response.arrayBuffer();
};

/**
 * Encode an `ArrayBuffer` as a base64 string.
 *
 * @param buffer - Bytes to encode.
 * @returns Base64 representation.
 * @example
 * ```ts
 * arrayBufferToBase64(bytes);
 * ```
 */
export const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
  const uint8Array = new Uint8Array(buffer);
  let binary = '';
  for (const byte of uint8Array) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};
