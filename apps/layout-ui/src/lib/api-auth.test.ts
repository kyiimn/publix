import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  fetchApi,
  ApiError,
  setAccessTokenGetter,
  setRefreshTokenGetter,
  setOnRefreshFailure,
  setOnRefreshSuccess,
} from './api';
import * as authApi from './auth-api';

const OK_ENVELOPE = <T>(data: T) =>
  new Response(JSON.stringify({ ok: true, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const ERROR_401 = (message = 'Unauthorized') =>
  new Response(JSON.stringify({ ok: false, message }), { status: 401 });

const ERROR_500 = (message = 'Internal Server Error') =>
  new Response(message, { status: 500 });

describe('fetchApi auth interceptor', () => {
  let onRefreshFailureMock: ReturnType<typeof vi.fn>;
  let onRefreshSuccessMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    setAccessTokenGetter(() => null);
    setRefreshTokenGetter(() => null);
    onRefreshFailureMock = vi.fn();
    onRefreshSuccessMock = vi.fn();
    setOnRefreshFailure(onRefreshFailureMock);
    setOnRefreshSuccess(onRefreshSuccessMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('Authorization header', () => {
    it('attaches Bearer header when accessTokenGetter returns a token', async () => {
      setAccessTokenGetter(() => 'test-access-token');
      globalThis.fetch = vi.fn().mockResolvedValue(OK_ENVELOPE({ id: '1' }));
      vi.stubEnv('VITE_API_ORIGIN', '');

      await fetchApi('/users');

      expect(fetch).toHaveBeenCalledWith(
        '/layout/users',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer test-access-token',
          }),
        }),
      );
    });

    it('does NOT attach Bearer header when accessTokenGetter returns null', async () => {
      setAccessTokenGetter(() => null);
      globalThis.fetch = vi.fn().mockResolvedValue(OK_ENVELOPE({ id: '1' }));

      await fetchApi('/users');

      const callArgs = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
      const headers = (callArgs![1] as RequestInit).headers as Record<string, string>;
      expect(headers).not.toHaveProperty('Authorization');
    });

    it('does NOT override an explicitly provided Authorization header', async () => {
      setAccessTokenGetter(() => 'auto-token');
      globalThis.fetch = vi.fn().mockResolvedValue(OK_ENVELOPE({ id: '1' }));

      await fetchApi('/users', {
        headers: { Authorization: 'Bearer manual-token' },
      });

      const callArgs = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
      const headers = (callArgs![1] as RequestInit).headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer manual-token');
    });
  });

  describe('401 auto-refresh', () => {
    it('refreshes token and retries once on 401', async () => {
      const newAccessToken = 'new-access-token';
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      vi.spyOn(authApi, 'authRefresh').mockResolvedValue({ accessToken: newAccessToken });

      globalThis.fetch = vi.fn()
        .mockResolvedValueOnce(ERROR_401())
        .mockResolvedValueOnce(OK_ENVELOPE({ id: '1' }));

      const result = await fetchApi<{ id: string }>('/users');

      expect(result).toEqual({ id: '1' });
      expect(authApi.authRefresh).toHaveBeenCalledWith('valid-refresh-token');
      expect(fetch).toHaveBeenCalledTimes(2);

      const retryCallArgs = (fetch as ReturnType<typeof vi.fn>).mock.calls[1];
      const headers = (retryCallArgs![1] as RequestInit).headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${newAccessToken}`);
    });

    it('calls onRefreshSuccess with accessToken after successful refresh', async () => {
      const newAccessToken = 'refreshed-access-token';
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      vi.spyOn(authApi, 'authRefresh').mockResolvedValue({ accessToken: newAccessToken });

      globalThis.fetch = vi.fn()
        .mockResolvedValueOnce(ERROR_401())
        .mockResolvedValueOnce(OK_ENVELOPE({ id: '1' }));

      await fetchApi('/users');

      expect(onRefreshSuccessMock).toHaveBeenCalledWith(newAccessToken, undefined);
    });

    it('calls onRefreshSuccess with accessToken and rotated refreshToken when provided by server', async () => {
      const newAccessToken = 'refreshed-access-token';
      const newRefreshToken = 'rotated-refresh-token';
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      vi.spyOn(authApi, 'authRefresh').mockResolvedValue({
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      } as Awaited<ReturnType<typeof authApi.authRefresh>>);

      globalThis.fetch = vi.fn()
        .mockResolvedValueOnce(ERROR_401())
        .mockResolvedValueOnce(OK_ENVELOPE({ id: '1' }));

      await fetchApi('/users');

      expect(onRefreshSuccessMock).toHaveBeenCalledWith(newAccessToken, newRefreshToken);
    });

    it('returns undefined on 204 after successful retry', async () => {
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      vi.spyOn(authApi, 'authRefresh').mockResolvedValue({ accessToken: 'new-token' });

      globalThis.fetch = vi.fn()
        .mockResolvedValueOnce(ERROR_401())
        .mockResolvedValueOnce(new Response(null, { status: 204 }));

      const result = await fetchApi('/users/1', { method: 'DELETE' });
      expect(result).toBeUndefined();
    });

    it('throws ApiError on 401 when no refresh token is available', async () => {
      setAccessTokenGetter(() => 'some-token');
      setRefreshTokenGetter(() => null);

      globalThis.fetch = vi.fn().mockResolvedValue(ERROR_401());

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(401);
        expect(apiError.message).toBe('No refresh token available');
        expect(onRefreshFailureMock).toHaveBeenCalledOnce();
      }
    });

    it('does NOT retry again if retry also returns 401', async () => {
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      vi.spyOn(authApi, 'authRefresh').mockResolvedValue({ accessToken: 'new-token' });

      globalThis.fetch = vi.fn()
        .mockResolvedValueOnce(ERROR_401('First 401'))
        .mockResolvedValueOnce(ERROR_401('Second 401'));

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(401);
        expect(apiError.message).toBe('Second 401');
        expect(fetch).toHaveBeenCalledTimes(2);
      }
    });

    it('calls onRefreshFailure and throws ApiError when authRefresh fails', async () => {
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      vi.spyOn(authApi, 'authRefresh').mockRejectedValue(
        new ApiError(401, 'Invalid refresh token'),
      );

      globalThis.fetch = vi.fn().mockResolvedValue(ERROR_401());

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(401);
        expect(apiError.message).toBe('Invalid refresh token');
        expect(onRefreshFailureMock).toHaveBeenCalledOnce();
      }
    });

    it('calls onRefreshFailure and throws ApiError when authRefresh throws non-ApiError', async () => {
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      vi.spyOn(authApi, 'authRefresh').mockRejectedValue(new Error('Network error'));

      globalThis.fetch = vi.fn().mockResolvedValue(ERROR_401());

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(401);
        expect(apiError.message).toBe('Token refresh failed');
        expect(onRefreshFailureMock).toHaveBeenCalledOnce();
      }
    });
  });

  describe('single-in-flight refresh', () => {
    it('concurrent 401s trigger only ONE refresh request', async () => {
      setAccessTokenGetter(() => 'expired-token');
      setRefreshTokenGetter(() => 'valid-refresh-token');

      let refreshResolve: (value: { accessToken: string }) => void;
      const refreshPromise = new Promise<{ accessToken: string }>((resolve) => {
        refreshResolve = resolve;
      });
      vi.spyOn(authApi, 'authRefresh').mockReturnValue(refreshPromise);

      const firstCallData = { id: '1' };
      const secondCallData = { id: '2' };

      let callCount = 0;
      globalThis.fetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount <= 2) return Promise.resolve(ERROR_401());
        return Promise.resolve(OK_ENVELOPE(callCount === 3 ? firstCallData : secondCallData));
      });

      const promise1 = fetchApi<{ id: string }>('/users');
      const promise2 = fetchApi<{ id: string }>('/orders');

      await vi.waitFor(() => {
        expect(authApi.authRefresh).toHaveBeenCalledOnce();
      });

      refreshResolve!({ accessToken: 'new-shared-token' });

      const [result1, result2] = await Promise.all([promise1, promise2]);

      expect(result1).toEqual(firstCallData);
      expect(result2).toEqual(secondCallData);
      expect(authApi.authRefresh).toHaveBeenCalledOnce();
    });
  });

  describe('non-401 errors unchanged', () => {
    it('still throws ApiError on 500 without attempting refresh', async () => {
      setAccessTokenGetter(() => 'valid-token');
      const refreshSpy = vi.spyOn(authApi, 'authRefresh');
      globalThis.fetch = vi.fn().mockResolvedValue(ERROR_500());

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(500);
        expect(refreshSpy).not.toHaveBeenCalled();
      }
    });

    it('still throws ApiError with fieldErrors on 422 without attempting refresh', async () => {
      setAccessTokenGetter(() => 'valid-token');
      const refreshSpy = vi.spyOn(authApi, 'authRefresh');
      const errorBody = {
        ok: false,
        message: 'Validation error',
        errors: { email: ['Invalid email'] },
      };
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(errorBody), { status: 422 }),
      );

      try {
        await fetchApi('/users');
        expect.unreachable('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(422);
        expect(apiError.fieldErrors).toEqual({ email: ['Invalid email'] });
        expect(refreshSpy).not.toHaveBeenCalled();
      }
    });
  });
});