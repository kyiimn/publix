/**
 * Admin API client for layout-ui.
 * Uses `/admin` prefix instead of `/layout` for admin endpoints.
 * Shares auth token infrastructure with the main api.ts module.
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
 * Supports 401 auto-refresh with single-in-flight deduplication.
 */

import { authRefresh } from './auth-api';
import { ApiError } from './api';

export { ApiError } from './api';

/** Module-level getter for the current access token (shared with api.ts). */
let accessTokenGetter: (() => string | null) | null = null;

/** Module-level getter for the current refresh token (shared with api.ts). */
let refreshTokenGetter: (() => string | null) | null = null;

/** Module-level callback invoked when token refresh fails (shared with api.ts). */
let onRefreshFailure: (() => void) | null = null;

/** Module-level callback invoked when token refresh succeeds (shared with api.ts). */
let onRefreshSuccess: ((accessToken: string, newRefreshToken: string) => void) | null = null;

/** Single-in-flight refresh promise — concurrent 401s share one refresh call. */
let refreshPromise: Promise<string> | null = null;

/**
 * Set the function that returns the current access token.
 * Shares the same getter as api.ts (set once by AuthProvider).
 * @param getter - Function returning the current access token or null
 */
export const setAdminAccessTokenGetter = (getter: () => string | null): void => {
  accessTokenGetter = getter;
};

/**
 * Set the function that returns the current refresh token.
 * Shares the same getter as api.ts (set once by AuthProvider).
 * @param getter - Function returning the current refresh token or null
 */
export const setAdminRefreshTokenGetter = (getter: () => string | null): void => {
  refreshTokenGetter = getter;
};

/**
 * Set the callback invoked when token refresh fails.
 * Shares the same callback as api.ts (set once by AuthProvider).
 * @param callback - Function invoked on refresh failure
 */
export const setAdminOnRefreshFailure = (callback: () => void): void => {
  onRefreshFailure = callback;
};

/**
 * Set the callback invoked when token refresh succeeds.
 * Shares the same callback as api.ts (set once by AuthProvider).
 * @param callback - Function invoked with new access token and refresh token
 */
export const setAdminOnRefreshSuccess = (callback: (accessToken: string, newRefreshToken: string) => void): void => {
  onRefreshSuccess = callback;
};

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

const ADMIN_API_PATH = '/admin';

/** Lazily read so vi.stubEnv can override at test time. */
const getApiOrigin = (): string => import.meta.env.VITE_API_ORIGIN || '';

/**
 * Perform a single-in-flight token refresh.
 * If a refresh is already in progress, await it instead of starting a new one.
 * @returns The new access token string on success.
 * @throws ApiError on failure, calling onRefreshFailure callback.
 */
const refreshAccessToken = async (): Promise<string> => {
  if (refreshPromise) {
    return refreshPromise;
  }

  const refreshToken = refreshTokenGetter?.();
  if (!refreshToken) {
    onRefreshFailure?.();
    throw new ApiError(401, 'No refresh token available');
  }

  refreshPromise = authRefresh(refreshToken)
    .then((res) => {
      onRefreshSuccess?.(res.accessToken, res.refreshToken);
      refreshPromise = null;
      return res.accessToken;
    })
    .catch((err: unknown) => {
      refreshPromise = null;
      onRefreshFailure?.();
      throw err instanceof ApiError
        ? err
        : new ApiError(401, 'Token refresh failed');
    });

  return refreshPromise;
};

/**
 * Maps an ApiError to a user-facing Korean message.
 * Uses the server-provided `code` for known error codes, falling back
 * to a generic message with the HTTP status.
 *
 * @param err - The caught error (may or may not be an ApiError)
 * @param fallback - Default message when the error is not an ApiError
 */
export const getErrorMessage = (err: unknown, fallback = '요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.'): string => {
  if (!(err instanceof ApiError)) {
    if (err instanceof TypeError && err.message === 'Failed to fetch') {
      return '네트워크 연결에 실패했습니다. 인터넷 연결을 확인해주세요.';
    }
    return fallback;
  }

  const { status, code } = err;

  // ── Auth-specific messages ────────────────────────────────────
  if (status === 401) return '인증이 필요합니다. 다시 로그인해주세요.';
  if (status === 403) return '접근 권한이 없습니다.';
  if (code === 'AUTH_REQUIRED') return '인증이 필요합니다. 다시 로그인해주세요.';
  if (code === 'INVALID_CREDENTIALS') return '아이디 또는 비밀번호가 올바르지 않습니다.';
  if (code === 'TOKEN_EXPIRED') return '로그인이 만료되었습니다. 다시 로그인해주세요.';
  if (code === 'ACCOUNT_DISABLED') return '비활성화된 계정입니다. 관리자에게 문의해주세요.';

  // ── General error codes ──────────────────────────────────────
  if (code === 'DUPLICATE') return '이미 존재하는 값입니다.';
  if (code === 'NOT_FOUND') return '대상을 찾을 수 없습니다.';
  if (code === 'DEPT_SCOPE_MISMATCH') return '소속 업체의 부서가 아닙니다.';

  // ── Server errors ───────────────────────────────────────────
  if (status === 500) return '서버에 오류가 발생했습니다. 잠시 후 다시 시도해주세요.';
  if (status === 502 || status === 503 || status === 504) {
    return '서버가 현재 사용할 수 없습니다. 잠시 후 다시 시도해주세요.';
  }

  // ── Validation errors ────────────────────────────────────────
  if (status === 422 && Object.keys(err.fieldErrors).length > 0) {
    return err.fieldErrors['']?.[0] || '입력값을 확인해주세요.';
  }

  // ── Fallback ────────────────────────────────────────────────
  const isKorean = /^[가-힣]/.test(err.message);
  if (isKorean) return err.message;

  return '요청을 처리할 수 없습니다. 잠시 후 다시 시도해주세요.';
};

/** Normalize various HeadersInit forms into a plain Record<string, string>. */
const normalizeHeaders = (headers: HeadersInit | undefined): Record<string, string> => {
  if (!headers) return {};
  if (headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers as [string, string][]);
  return headers as Record<string, string>;
};

/** Internal flag to prevent infinite 401 → refresh → retry loops. */
const _retriedRequests = new WeakSet<RequestInit>();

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

/**
 * Generic fetch wrapper for admin API endpoints.
 * Uses `/admin` prefix with auth token from AuthProvider.
 * Handles envelope unwrapping, 204 No Content, 422 field errors,
 * and 401 auto-refresh with single-in-flight deduplication.
 *
 * When `body` is a `FormData` instance, `Content-Type` is omitted so the
 * browser can set the correct `multipart/form-data` boundary automatically.
 *
 * @template T - Expected response data type
 * @param endpoint - API path relative to `/admin` (e.g. `/dept`, `/user`)
 * @param options - Fetch options
 * @returns Parsed response data, or undefined for 204 No Content
 */
export const fetchAdminApi = async <T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T | undefined> => {
  const url = `${getApiOrigin()}${ADMIN_API_PATH}${endpoint}`;

  const accessToken = accessTokenGetter?.();
  const normalizedHeaders = normalizeHeaders(options?.headers);
  const hasAuthHeader = Object.keys(normalizedHeaders).some(
    (key) => key.toLowerCase() === 'authorization',
  );

  const isFormData = options?.body instanceof FormData;

  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...normalizedHeaders,
    ...(accessToken && !hasAuthHeader ? { Authorization: `Bearer ${accessToken}` } : {}),
  };

  const mergedOptions: RequestInit = {
    ...options,
    headers,
  };

  const response = await fetch(url, mergedOptions);

  if (response.status === 401 && !_retriedRequests.has(mergedOptions)) {
    _retriedRequests.add(mergedOptions);

    try {
      const newAccessToken = await refreshAccessToken();
      const retryHeaders: Record<string, string> = {
        ...headers,
        Authorization: `Bearer ${newAccessToken}`,
      };

      const retryResponse = await fetch(url, {
        ...options,
        headers: retryHeaders,
      });

      if (retryResponse.status === 204) {
        return undefined;
      }

      if (!retryResponse.ok) {
        const retryText = await retryResponse.text().catch(() => '');
        throw parseErrorResponse(retryResponse.status, retryText);
      }

      return unwrapResponseBody<T>(retryResponse);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(401, 'Authentication failed');
    }
  }

  if (response.status === 204) {
    return undefined;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw parseErrorResponse(response.status, text);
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