/**
 * Auth API client for layout-ui.
 * Pure HTTP calls — no token storage.
 * refreshToken is delivered via HttpOnly cookie (path=/auth);
 * the browser sends it automatically on /auth/* requests.
 * All auth requests include `credentials: 'include'` for cookie handling.
 */

import { ApiError } from './api';
import type { LoginResponse, RefreshResponse, MeResponse } from '@paper-gen/dto';
import { loginSchema } from '@paper-gen/dto';

/** Lazily read so vi.stubEnv can override at test time. */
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

/** POST /auth/login — exchange credentials for accessToken (refreshToken set as HttpOnly cookie). */
export const authLogin = async (
  loginId: string,
  password: string,
): Promise<LoginResponse> => {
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

  return (await unwrapEnvelope<LoginResponse>(response))!;
};

/** POST /auth/refresh — rotate refresh token via HttpOnly cookie; returns new accessToken. */
export const authRefresh = async (): Promise<RefreshResponse> => {
  const url = `${getApiOrigin()}${AUTH_PATH}/refresh`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }

  return (await unwrapEnvelope<RefreshResponse>(response))!;
};

/** POST /auth/logout — revoke refresh token (sent via HttpOnly cookie). Returns undefined for 204. */
export const authLogout = async (): Promise<undefined> => {
  const url = `${getApiOrigin()}${AUTH_PATH}/logout`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }

  return await unwrapEnvelope<undefined>(response);
};

/** GET /auth/me — fetch the authenticated user's profile. */
export const authMe = async (
  accessToken: string,
): Promise<MeResponse> => {
  const url = `${getApiOrigin()}${AUTH_PATH}/me`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }

  return (await unwrapEnvelope<MeResponse>(response))!;
};

/** POST /auth/storage-cookie — set HttpOnly cookie for /storage/* file access. */
export const authStorageCookie = async (
  accessToken: string,
): Promise<void> => {
  const url = `${getApiOrigin()}${AUTH_PATH}/storage-cookie`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    ...CREDENTIALS_INCLUDE,
  });

  if (!response.ok) {
    await parseAuthError(response);
  }
};