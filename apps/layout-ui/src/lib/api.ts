/**
 * API client for layout-ui.
 * Configurable origin via VITE_API_ORIGIN env var.
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
 * Authentication is fully cookie-based — both access_token and refresh_token
 * are HttpOnly cookies managed by the backend. No client-side token storage.
 */

import { resolveErrorMessage } from '@paper-gen/core';

/**
 * Build a URL query string from an object, skipping undefined/null values.
 *
 * @example
 * buildQueryString({ page: 1, limit: 20, search: undefined })
 * // => '?page=1&limit=20'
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

/** Lazily read so vi.stubEnv can override at test time. */
const getApiOrigin = (): string => import.meta.env.VITE_API_ORIGIN || '';

/**
 * Error thrown for non-OK API responses.
 *
 * - On 422, `fieldErrors` contains per-field validation messages.
 * - `code` carries the server error code (e.g. `'DUPLICATE'`, `'NOT_FOUND'`) when available.
 *
 * @param status  - HTTP status code
 * @param message - Human-readable error message extracted from the server response
 * @param fieldErrors - Per-field validation messages (422 only)
 * @param code   - Machine-readable error code from the server, or `undefined`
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
 * Maps an ApiError to a user-facing Korean message.
 *
 * Delegates code/message/status resolution to the centralized
 * `resolveErrorMessage` in `@paper-gen/core`, then applies two UI-specific
 * overrides that the shared helper does not cover:
 * - 422 field-error extraction (first field-level message)
 * - `TypeError: Failed to fetch` → network connection message
 *
 * @param err - The caught error (may or may not be an ApiError)
 * @param fallback - Default message when the error is not an ApiError
 * @returns Korean user-facing error message
 */
export const getErrorMessage = (err: unknown, fallback = '요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.'): string => {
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

/** Normalize various HeadersInit forms into a plain Record<string, string>. */
const normalizeHeaders = (headers: HeadersInit | undefined): Record<string, string> => {
  if (!headers) return {};
  if (headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers as [string, string][]);
  return headers as Record<string, string>;
};

/**
 * Generic fetch wrapper for API endpoints.
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
 * Authentication is handled entirely by HttpOnly cookies — no Authorization
 * header is needed; the browser sends cookies automatically with credentials:
 * 'include'.
 *
 * When `body` is a `FormData` instance, `Content-Type` is omitted so the
 * browser can set the correct `multipart/form-data` boundary automatically.
 *
 * @template T - Expected response data type
 * @param endpoint - Full API path (e.g. `/admin/users`, `/planner/holiday`, `/layout/health`)
 * @param options - Fetch options
 * @returns Parsed response data, or undefined for 204 No Content
 */
export const fetchApi = async <T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T | undefined> => {
  const url = `${getApiOrigin()}${endpoint}`;

  const normalizedHeaders = normalizeHeaders(options?.headers);
  const isFormData = options?.body instanceof FormData;

  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...normalizedHeaders,
  };

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 204) {
    return undefined;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw parseErrorResponse(response.status, text);
  }

  return unwrapResponseBody<T>(response);
};

export const fetchBlob = async (endpoint: string): Promise<ArrayBuffer> => {
  const url = `${getApiOrigin()}${endpoint}`;

  const response = await fetch(url, {
    credentials: 'include',
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw parseErrorResponse(response.status, text);
  }

  return response.arrayBuffer();
};

export const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
  const uint8Array = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i]!);
  }
  return btoa(binary);
};

type ErrorEnvelope = { ok?: boolean; message?: string; code?: string; errors?: Record<string, string[]> };

const parseErrorResponse = (status: number, text: string): ApiError => {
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

const unwrapResponseBody = async <T>(response: Response): Promise<T | undefined> => {
  const body: unknown = await response.json();

  if (
    typeof body === 'object' &&
    body !== null &&
    'ok' in body &&
    'data' in body
  ) {
    const envelope = body as { ok: boolean; data: unknown };
    return envelope.data as T;
  }

  return body as T;
};