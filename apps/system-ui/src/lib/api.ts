/**
 * API client for system-ui.
 * Configurable origin via VITE_API_ORIGIN env var.
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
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
 * `resolveErrorMessage` in `@paper-gen/core`, then applies a UI-specific
 * override for 422 field-error extraction (first field-level message).
 *
 * @param err - The caught error (may or may not be an ApiError)
 * @param fallback - Default message when the error is not an ApiError
 * @returns Korean user-facing error message
 */
export const getErrorMessage = (err: unknown, fallback = '요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.'): string => {
  if (!(err instanceof ApiError)) return fallback;

  const { status, message, code, fieldErrors } = err;

  if (status === 422 && Object.keys(fieldErrors).length > 0) {
    return fieldErrors['']?.[0] || resolveErrorMessage(code, message, status, fallback);
  }

  return resolveErrorMessage(code, message, status, fallback);
};

export const fetchApi = async <T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T | undefined> => {
  const url = `${getApiOrigin()}${endpoint}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (response.status === 204) {
    return undefined;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');

    // Try to parse structured error envelope: { ok, message, code?, errors? }
    type ErrorEnvelope = { ok?: boolean; message?: string; code?: string; errors?: Record<string, string[]> };
    let parsed: ErrorEnvelope | null = null;
    try {
      parsed = JSON.parse(text) as ErrorEnvelope | null;
    } catch {
      // Not JSON — fall through to plain-text handling
    }

    if (parsed && typeof parsed === 'object') {
      const message = parsed.message || `HTTP ${response.status}`;
      const code = parsed.code;
      const errors = parsed.errors;

      if (response.status === 422 && typeof errors === 'object' && errors !== null) {
        throw new ApiError(422, message, errors, code);
      }

      throw new ApiError(response.status, message, {}, code);
    }

    // Fallback: plain text or unparseable body
    if (response.status === 422) {
      throw new ApiError(422, 'Validation error');
    }

    throw new ApiError(response.status, text || `HTTP ${response.status}`);
  }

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