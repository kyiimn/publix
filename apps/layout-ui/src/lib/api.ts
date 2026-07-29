/**
 * API client for layout-ui.
 * Configurable origin via VITE_API_ORIGIN env var.
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
 * Supports 401 auto-refresh with single-in-flight deduplication.
 * Refresh token is delivered via HttpOnly cookie (path=/auth).
 */

import { authRefresh } from './auth-api';

/** Module-level getter for the current access token (set by AuthProvider). */
let accessTokenGetter: (() => string | null) | null = null;

/** Module-level callback invoked when token refresh fails (set by AuthProvider). */
let onRefreshFailure: (() => void) | null = null;

/** Module-level callback invoked when token refresh succeeds (set by AuthProvider). */
let onRefreshSuccess: ((accessToken: string) => void) | null = null;

/** Single-in-flight refresh promise — concurrent 401s share one refresh call. */
let refreshPromise: Promise<string> | null = null;

/** Set the function that returns the current access token. AuthProvider calls this on mount. */
export const setAccessTokenGetter = (getter: () => string | null): void => {
  accessTokenGetter = getter;
};

/** Set the callback invoked when token refresh fails. AuthProvider calls this on mount. */
export const setOnRefreshFailure = (callback: () => void): void => {
  onRefreshFailure = callback;
};

/** Set the callback invoked when token refresh succeeds. AuthProvider calls this on mount. */
export const setOnRefreshSuccess = (callback: (accessToken: string) => void): void => {
  onRefreshSuccess = callback;
};

/**
 * Perform a single-in-flight token refresh.
 * If a refresh is already in progress, await it instead of starting a new one.
 * Refresh token is sent automatically via HttpOnly cookie.
 * Returns the new access token string on success.
 * On failure: calls onRefreshFailure and throws ApiError.
 */
const refreshAccessToken = async (): Promise<string> => {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = authRefresh()
    .then((res) => {
      onRefreshSuccess?.(res.accessToken);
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
 * Matching strategy (in order):
 * 1. Server-provided `code` for known machine-readable auth codes
 * 2. Server-provided `message` for known English auth strings (fallback for pre-code servers)
 * 3. HTTP status-based fallbacks (401, 403, 422, 5xx)
 * 4. Korean message heuristic (if server message starts with Korean)
 * 5. Generic fallback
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

  const { status, message, code } = err;

  // ── Auth-specific: match by server `code` (machine-readable) ────────
  switch (code) {
    case 'INVALID_CREDENTIALS': return '아이디 또는 비밀번호가 올바르지 않습니다.';
    case 'USER_DISABLED': return '비활성화된 계정입니다. 관리자에게 문의해주세요.';
    case 'COMPANY_DISABLED': return '소속 회사가 비활성화되었습니다. 관리자에게 문의해주세요.';
    case 'NO_ROLE': return '역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.';
    case 'USER_NOT_FOUND': return '사용자를 찾을 수 없습니다. 다시 로그인해주세요.';
    case 'TOKEN_EXPIRED': return '로그인이 만료되었습니다. 다시 로그인해주세요.';
    case 'INVALID_TOKEN': return '인증이 유효하지 않습니다. 다시 로그인해주세요.';
    case 'INVALID_TOKEN_PAYLOAD': return '인증 정보가 올바르지 않습니다. 다시 로그인해주세요.';
    case 'UNAUTHORIZED': return '인증이 필요합니다. 다시 로그인해주세요.';
    case 'REFRESH_TOKEN_REQUIRED': return '로그인이 필요합니다. 다시 로그인해주세요.';
    case 'AUTH_REQUIRED': return '인증이 필요합니다. 다시 로그인해주세요.';
    case 'DUPLICATE': return '이미 존재하는 값입니다.';
    case 'NOT_FOUND': return '대상을 찾을 수 없습니다.';
    case 'DEPT_SCOPE_MISMATCH': return '소속 업체의 부서가 아닙니다.';
    // ── Editor: page layout ──────────────────────────────────────────
    case 'PUBLISH_NOT_FOUND': return '해당 매체·게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.';
    case 'DUPLICATE_PAGE_LAYOUT': return '이미 해당 판의 지면이 존재합니다.';
    case 'PAGE_LAYOUT_LOCKED': return '다른 사용자가 편집 중인 지면입니다. 잠시 후 다시 시도하세요.';
    case 'LAYOUT_FILE_MISSING': return '지면 파일을 읽을 수 없습니다. 관리자에게 문의해주세요.';
    // ── Editor: ad layout ────────────────────────────────────────────
    case 'DUPLICATE_AD_LAYOUT': return '이미 해당 판·광고지역의 광고 지면이 존재합니다.';
    case 'AD_LAYOUT_LOCKED': return '다른 사용자가 편집 중인 광고 지면입니다. 잠시 후 다시 시도하세요.';
    case 'HEADER_FILE_MISSING': return '헤더 파일을 읽을 수 없습니다. 관리자에게 문의해주세요.';
    case 'TEMPLATE_FILE_MISSING': return '템플릿 파일을 읽을 수 없습니다. 관리자에게 문의해주세요.';
    // ── Common ───────────────────────────────────────────────────────
    case 'DB_ERROR': return '데이터베이스 오류가 발생했습니다. 잠시 후 다시 시도해주세요.';
    case 'ARTICLE_LOCKED': return '다른 사용자가 수정 중인 기사입니다. 잠시 후 다시 시도하세요.';
    case 'AD_LOCKED': return '다른 사용자가 수정 중인 광고입니다. 잠시 후 다시 시도하세요.';
    case 'IMAGE_LOCKED': return '다른 사용자가 수정 중인 이미지입니다. 잠시 후 다시 시도하세요.';
  }

  // ── Auth-specific: match by server `message` (English strings from API) ──
  // Fallback for servers that don't send `code` yet
  switch (message) {
    case 'Invalid credentials':
      return '아이디 또는 비밀번호가 올바르지 않습니다.';
    case 'User account is disabled':
      return '비활성화된 계정입니다. 관리자에게 문의해주세요.';
    case 'Company account is disabled':
      return '소속 회사가 비활성화되었습니다. 관리자에게 문의해주세요.';
    case 'User has no role assigned':
      return '역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.';
    case 'User not found':
      return '사용자를 찾을 수 없습니다. 다시 로그인해주세요.';
    case 'Invalid or expired refresh token':
    case 'Invalid refresh token':
    case 'Invalid or expired token':
    case 'Invalid token payload':
      return '로그인이 만료되었습니다. 다시 로그인해주세요.';
    case 'Refresh token required':
      return '로그인이 필요합니다. 다시 로그인해주세요.';
    case 'Unauthorized':
    case 'Authentication required':
      return '인증이 필요합니다. 다시 로그인해주세요.';
  }

  // ── HTTP status-based fallbacks ──────────────────────────────────────
  if (status === 401) return '인증이 필요합니다. 다시 로그인해주세요.';
  if (status === 403) return '접근 권한이 없습니다.';
  if (status === 500) return '서버에 오류가 발생했습니다. 잠시 후 다시 시도해주세요.';
  if (status === 502 || status === 503 || status === 504) {
    return '서버가 현재 사용할 수 없습니다. 잠시 후 다시 시도해주세요.';
  }

  // ── Validation errors (422) ──────────────────────────────────────────
  if (status === 422 && Object.keys(err.fieldErrors).length > 0) {
    return err.fieldErrors['']?.[0] || '입력값을 확인해주세요.';
  }

  // ── Fallback: use server message if Korean, otherwise generic ───────
  const isKorean = /^[가-힣]/.test(message);
  if (isKorean) return message;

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

/**
 * Generic fetch wrapper for API endpoints.
 * Handles envelope unwrapping, 204 No Content, 422 field errors,
 * and 401 auto-refresh with single-in-flight deduplication.
 * Refresh token is delivered via HttpOnly cookie (path=/auth).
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
    credentials: 'include',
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
        credentials: 'include',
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

export const fetchBlob = async (endpoint: string): Promise<ArrayBuffer> => {
  const url = `${getApiOrigin()}${endpoint}`;

  const accessToken = accessTokenGetter?.();
  const headers: Record<string, string> = {
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };

  const mergedOptions: RequestInit = {
    headers,
    credentials: 'include',
  };

  const response = await fetch(url, mergedOptions);

  if (response.status === 401 && !_retriedRequests.has(mergedOptions)) {
    _retriedRequests.add(mergedOptions);

    try {
      const newAccessToken = await refreshAccessToken();
      const retryHeaders: Record<string, string> = {
        Authorization: `Bearer ${newAccessToken}`,
      };

      const retryResponse = await fetch(url, {
        headers: retryHeaders,
        credentials: 'include',
      });

      if (!retryResponse.ok) {
        const retryText = await retryResponse.text().catch(() => '');
        throw parseErrorResponse(retryResponse.status, retryText);
      }

      return retryResponse.arrayBuffer();
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(401, 'Authentication failed');
    }
  }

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