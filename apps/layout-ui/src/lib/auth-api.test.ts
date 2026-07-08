import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { authLogin, authRefresh, authLogout, authMe } from './auth-api';
import { ApiError } from './api';
import type { LoginResponse, RefreshResponse, MeResponse } from '@paper-gen/dto';

describe('auth-api', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // ── authLogin ──────────────────────────────────────────────────────

  describe('authLogin', () => {
    const mockLoginResponse: LoginResponse = {
      accessToken: 'access-abc',
      refreshToken: 'refresh-xyz',
    };

    it('sends POST to /auth/login and unwraps { ok, data } envelope', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, data: mockLoginResponse }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      vi.stubEnv('VITE_API_ORIGIN', '');
      const result = await authLogin('user1', 'pass1');

      expect(result).toEqual(mockLoginResponse);
      expect(fetch).toHaveBeenCalledWith(
        '/auth/login',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        }),
      );
    });

    it('prepends VITE_API_ORIGIN to URL', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, data: mockLoginResponse }), {
          status: 200,
        }),
      );

      vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000');
      await authLogin('user1', 'pass1');

      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:3000/auth/login',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('throws ApiError on 401 with message from body', async () => {
      const errorBody = { ok: false, message: 'Invalid credentials', code: 'AUTH_FAILED' };
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(errorBody), { status: 401 }),
      );

      try {
        await authLogin('user1', 'wrong');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(401);
        expect(apiError.message).toBe('Invalid credentials');
        expect(apiError.code).toBe('AUTH_FAILED');
      }
    });

    it('throws ApiError on 500 with message from body (auth error pattern)', async () => {
      const errorBody = { ok: false, message: 'AuthService error', code: 'INTERNAL' };
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(errorBody), { status: 500 }),
      );

      try {
        await authLogin('user1', 'pass1');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(500);
        expect(apiError.message).toBe('AuthService error');
      }
    });

    it('throws ApiError with default message when body is not JSON', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response('Bad Gateway', { status: 502 }),
      );

      try {
        await authLogin('user1', 'pass1');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).message).toBe('Bad Gateway');
      }
    });

    it('throws ApiError with 400 when loginId is empty', async () => {
      try {
        await authLogin('', 'pass1');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(400);
      }
    });

    it('throws ApiError with 400 when password is empty', async () => {
      try {
        await authLogin('user1', '');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(400);
      }
    });
  });

  // ── authRefresh ─────────────────────────────────────────────────────

  describe('authRefresh', () => {
    const mockRefreshResponse: RefreshResponse = {
      accessToken: 'new-access-abc',
      refreshToken: 'new-refresh-abc',
    };

    it('sends POST to /auth/refresh and unwraps envelope', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, data: mockRefreshResponse }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      vi.stubEnv('VITE_API_ORIGIN', '');
      const result = await authRefresh('valid-refresh-token');

      expect(result).toEqual(mockRefreshResponse);
      expect(fetch).toHaveBeenCalledWith(
        '/auth/refresh',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ refreshToken: 'valid-refresh-token' }),
        }),
      );
    });

    it('throws ApiError on 401 with message', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, message: 'Token expired' }), { status: 401 }),
      );

      try {
        await authRefresh('expired-token');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(401);
        expect((error as ApiError).message).toBe('Token expired');
      }
    });

    it('throws ApiError with 400 when refreshToken is empty', async () => {
      try {
        await authRefresh('');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(400);
      }
    });
  });

  // ── authLogout ─────────────────────────────────────────────────────

  describe('authLogout', () => {
    it('sends POST to /auth/logout and returns undefined on 204', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(null, { status: 204 }),
      );

      vi.stubEnv('VITE_API_ORIGIN', '');
      const result = await authLogout('valid-refresh-token');

      expect(result).toBeUndefined();
      expect(fetch).toHaveBeenCalledWith(
        '/auth/logout',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ refreshToken: 'valid-refresh-token' }),
        }),
      );
    });

    it('returns null on 200 with envelope { ok, data: null }', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, data: null }), { status: 200 }),
      );

      const result = await authLogout('valid-refresh-token');
      expect(result).toBeNull();
    });

    it('throws ApiError on non-OK response', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, message: 'Already logged out' }), { status: 400 }),
      );

      try {
        await authLogout('some-token');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(400);
        expect((error as ApiError).message).toBe('Already logged out');
      }
    });
  });

  // ── authMe ─────────────────────────────────────────────────────────

  describe('authMe', () => {
    const mockMeResponse: MeResponse = {
      uid: 'user-uid-1',
      deptUid: 'dept-uid-1',
      loginId: 'user1',
      name: 'Test User',
      email: 'test@example.com',
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
      companyUid: 'company-uid-1',
      companyName: 'Test Corp',
      deptName: 'Engineering',
      mediaUid: null,
      mediaName: null,
      isAdmin: false,
      isPlanner: true,
      isEditor: false,
      isUse: true,
    };

    it('sends GET to /auth/me with Authorization header and unwraps envelope', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, data: mockMeResponse }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      vi.stubEnv('VITE_API_ORIGIN', '');
      const result = await authMe('access-abc');

      expect(result).toEqual(mockMeResponse);
      expect(fetch).toHaveBeenCalledWith(
        '/auth/me',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            Authorization: 'Bearer access-abc',
          }),
        }),
      );
    });

    it('prepends VITE_API_ORIGIN to URL', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, data: mockMeResponse }), {
          status: 200,
        }),
      );

      vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000');
      await authMe('access-abc');

      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:3000/auth/me',
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('throws ApiError on 401 with message', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, message: 'Token expired' }), { status: 401 }),
      );

      try {
        await authMe('expired-token');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(401);
        expect((error as ApiError).message).toBe('Token expired');
      }
    });

    it('throws ApiError on 500 with message (auth error pattern)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, message: 'AuthService unavailable' }), { status: 500 }),
      );

      try {
        await authMe('some-token');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(500);
        expect((error as ApiError).message).toBe('AuthService unavailable');
      }
    });
  });
});