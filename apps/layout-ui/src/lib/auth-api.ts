/**
 * Auth API client for layout-ui.
 * Pure HTTP calls — no token storage.
 * Both access_token and refresh_token are HttpOnly cookies (path=/) managed
 * by the backend. The browser sends them automatically on all same-origin
 * requests. The authenticate middleware auto-rotates tokens when expired.
 * All auth requests include `credentials: 'include'` for cookie handling.
 */

import { ApiError } from './api';
import type { MeResponse } from '@paper-gen/dto';
import { loginSchema, changePasswordSchema } from '@paper-gen/dto';

const getApiOrigin = (): string => import.meta.env.VITE_API_ORIGIN || '';

const AUTH_PATH = '/auth';

const CREDENTIALS_INCLUDE: RequestInit = { credentials: 'include' };

/**
 * Parse an error response body into an ApiError.
 * Auth errors may arrive as HTTP 500 with a message field —
 * we always attempt to parse the JSON body regardless of status.
 */
const parseAuthError = async (response: Response): Promise<never> => {
  const text = await response.text().catch(() => '');

  type ErrorEnvelope = { ok?: boolean; message?: string; code?: string };
  let parsed: ErrorEnvelope | null = null;
  try {
    parsed = JSON.parse(text) as ErrorEnvelope | null;
  } catch {
    // Not JSON
  }

  if (parsed && typeof parsed === 'object') {
    const message = parsed.message || `HTTP ${response.status}`;
    const code = parsed.code;
    throw new ApiError(response.status, message, {}, code);
  }

  throw new ApiError(response.status, text || `HTTP ${response.status}`);
};

/**
 * Unwrap the { ok, data } envelope from a successful response.
 * Returns `undefined` for 204 No Content.
 */
const unwrapEnvelope = async <T>(response: Response): Promise<T | undefined> => {
  if (response.status === 204) {
    return undefined;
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

/**
 * POST /auth/login — exchange credentials for token cookies.
 * Sets access_token (session) and refresh_token (persistent) as HttpOnly cookies.
 * @param loginId - User login ID
 * @param password - User password
 * @throws ApiError on non-OK responses
 */
export const authLogin = async (
  loginId: string,
  password: string,
): Promise<void> => {
  const parsed = loginSchema.safeParse({ loginId, password });
  if (!parsed.success) {
    throw new ApiError(400, parsed.error.issues.map((i) => i.message).join(', '));
  }

  const url = `${getApiOrigin()}${AUTH_PATH}/login`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(parsed.data),
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }
};

/**
 * POST /auth/logout — revoke tokens (sent via HttpOnly cookies).
 * Clears both access_token and refresh_token cookies server-side.
 * @throws ApiError on non-OK responses
 */
export const authLogout = async (): Promise<void> => {
  const url = `${getApiOrigin()}${AUTH_PATH}/logout`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }
};

/**
 * GET /auth/me — fetch the authenticated user's profile.
 * Relies on the access_token cookie; the backend auto-rotates tokens
 * if the access token is expired (using the refresh_token cookie).
 * @returns The authenticated user's profile
 * @throws ApiError on non-OK responses
 */
export const authMe = async (): Promise<MeResponse> => {
  const url = `${getApiOrigin()}${AUTH_PATH}/me`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }

  return (await unwrapEnvelope<MeResponse>(response))!;
};

/**
 * POST /auth/change-password — change the authenticated user's own password.
 * Requires the current password for verification and a new password meeting
 * the server-side constraints (min 8, max 128, must differ from current).
 * Authentication is handled by the HttpOnly access_token cookie.
 * @param currentPassword - The user's current password
 * @param newPassword - The new password (min 8, max 128)
 * @throws ApiError on non-OK responses (e.g. 401 for wrong current password)
 */
export const authChangePassword = async (
  currentPassword: string,
  newPassword: string,
): Promise<void> => {
  const parsed = changePasswordSchema.safeParse({ currentPassword, newPassword });
  if (!parsed.success) {
    throw new ApiError(400, parsed.error.issues.map((i) => i.message).join(', '));
  }

  const url = `${getApiOrigin()}${AUTH_PATH}/change-password`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(parsed.data),
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }
};