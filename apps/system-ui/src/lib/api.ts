/**
 * API client for system-ui.
 * Configurable origin via VITE_API_ORIGIN env var.
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
 */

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

const API_PATH = '/system';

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
 * Generic fetch wrapper with envelope unwrapping and error handling.
 *
 * - 204 No Content → returns `undefined`
 * - 200-299 with `{ ok, data }` envelope → returns `data`
 * - 200-299 without envelope → returns parsed body as-is
 * - 422 Validation Error → throws `ApiError` with `fieldErrors`
 * - Other errors → throws `ApiError` with status and message
 *
 * @template T - Expected response data type
 * @param endpoint - API path relative to `/system` (e.g. `/users`)
 * @param options - Fetch options
 */
/**
 * Maps an ApiError to a user-facing Korean message.
 * Uses the server-provided `code` for known error codes, falling back
 * to a generic message with the HTTP status.
 *
 * @param err - The caught error (may or may not be an ApiError)
 * @param fallback - Default message when the error is not an ApiError
 */
export const getErrorMessage = (err: unknown, fallback = '요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.'): string => {
  if (!(err instanceof ApiError)) return fallback;

  const { status, code } = err;

  if (code === 'DUPLICATE') return '이미 존재하는 값입니다.';
  if (code === 'NOT_FOUND') return '대상을 찾을 수 없습니다.';
  if (code === 'DEPT_SCOPE_MISMATCH') return '소속 업체의 부서가 아닙니다.';
  if (code === 'AUTH_REQUIRED') return '인증이 필요합니다.';
  if (status === 403) return '접근 권한이 없습니다.';

  // 422 with field errors — the dialog handles per-field display
  if (status === 422 && Object.keys(err.fieldErrors).length > 0) {
    return err.fieldErrors['']?.[0] || '입력값을 확인해주세요.';
  }

  return err.message || `요청을 처리할 수 없습니다. (HTTP ${status})`;
};

export const fetchApi = async <T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T | undefined> => {
  const url = `${getApiOrigin()}${API_PATH}${endpoint}`;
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