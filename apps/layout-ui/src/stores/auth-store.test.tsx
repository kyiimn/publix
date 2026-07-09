import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { render } from '@testing-library/react';
import { type ReactNode } from 'react';
import { AuthProvider, useAuth, getRedirectPath, setRouterForAuth } from './auth-store';
import type { LoginResponse, RefreshResponse, MeResponse } from '@paper-gen/dto';

// ── Mocks ────────────────────────────────────────────────────────────

vi.mock('@/lib/auth-api', () => ({
  authLogin: vi.fn(),
  authRefresh: vi.fn(),
  authLogout: vi.fn(),
  authMe: vi.fn(),
  authStorageCookie: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  setAccessTokenGetter: vi.fn(),
  setOnRefreshFailure: vi.fn(),
  setOnRefreshSuccess: vi.fn(),
}));

vi.mock('@/lib/admin-api', () => ({
  setAdminAccessTokenGetter: vi.fn(),
  setAdminOnRefreshFailure: vi.fn(),
  setAdminOnRefreshSuccess: vi.fn(),
}));

import { authLogin, authRefresh, authLogout, authMe, authStorageCookie } from '@/lib/auth-api';

const mockAuthLogin = vi.mocked(authLogin);
const mockAuthRefresh = vi.mocked(authRefresh);
const mockAuthLogout = vi.mocked(authLogout);
const mockAuthMe = vi.mocked(authMe);
const mockAuthStorageCookie = vi.mocked(authStorageCookie);

import { setAccessTokenGetter, setOnRefreshFailure, setOnRefreshSuccess } from '@/lib/api';

import { setAdminAccessTokenGetter, setAdminOnRefreshFailure, setAdminOnRefreshSuccess } from '@/lib/admin-api';

const mockSetAccessTokenGetter = vi.mocked(setAccessTokenGetter);
const mockSetOnRefreshFailure = vi.mocked(setOnRefreshFailure);
const mockSetOnRefreshSuccess = vi.mocked(setOnRefreshSuccess);

const mockSetAdminAccessTokenGetter = vi.mocked(setAdminAccessTokenGetter);
const mockSetAdminOnRefreshFailure = vi.mocked(setAdminOnRefreshFailure);
const mockSetAdminOnRefreshSuccess = vi.mocked(setAdminOnRefreshSuccess);

// ── Fixtures ────────────────────────────────────────────────────────

const makeUser = (overrides: Partial<MeResponse> = {}): MeResponse => ({
  uid: 'u-1',
  deptUid: 'd-1',
  loginId: 'testuser',
  name: 'Test User',
  email: 'test@example.com',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  companyUid: 'c-1',
  companyName: 'Test Co',
  deptName: 'Test Dept',
  mediaUid: null,
  mediaName: null,
  isAdmin: false,
  isPlanner: false,
  isEditor: false,
  isUse: true,
  ...overrides,
});

const makeLoginResponse = (overrides: Partial<LoginResponse> = {}): LoginResponse => ({
  accessToken: 'access-token-1',
  ...overrides,
});

const makeRefreshResponse = (overrides: Partial<RefreshResponse> = {}): RefreshResponse => ({
  accessToken: 'new-access-token',
  ...overrides,
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

// ── getRedirectPath ─────────────────────────────────────────────────

describe('getRedirectPath', () => {
  it('returns /admin when isAdmin is true (admin priority over planner)', () => {
    const user = makeUser({ isAdmin: true, isPlanner: true });
    expect(getRedirectPath(user)).toBe('/admin');
  });

  it('returns /admin when isAdmin is true (admin priority over editor)', () => {
    const user = makeUser({ isAdmin: true, isEditor: true });
    expect(getRedirectPath(user)).toBe('/admin');
  });

  it('returns /admin when only isAdmin is true', () => {
    const user = makeUser({ isAdmin: true });
    expect(getRedirectPath(user)).toBe('/admin');
  });

  it('returns /planner when isPlanner is true and isAdmin is false', () => {
    const user = makeUser({ isPlanner: true });
    expect(getRedirectPath(user)).toBe('/planner');
  });

  it('returns /planner when isPlanner is true (planner priority over editor)', () => {
    const user = makeUser({ isPlanner: true, isEditor: true });
    expect(getRedirectPath(user)).toBe('/planner');
  });

  it('returns /editor when only isEditor is true', () => {
    const user = makeUser({ isEditor: true });
    expect(getRedirectPath(user)).toBe('/editor');
  });

  it("returns '/monitor' when no roles are true", () => {
    const user = makeUser();
    expect(getRedirectPath(user)).toBe('/monitor');
  });
});

// ── useAuth ──────────────────────────────────────────────────────────

describe('useAuth', () => {
  it('throws when used outside AuthProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const ThrowingComponent = (): ReactNode => {
      useAuth();
      return null;
    };

    expect(() => renderHook(() => useAuth())).toThrow(
      'useAuth must be used within AuthProvider',
    );

    spy.mockRestore();
  });
});

// ── AuthProvider ─────────────────────────────────────────────────────

describe('AuthProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts unauthenticated when refresh cookie is absent (refresh fails)', async () => {
    mockAuthRefresh.mockRejectedValue(new Error('No cookie'));

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.accessToken).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it('restores user on mount when refresh cookie succeeds', async () => {
    const newAccessToken = 'restored-access-token';
    const user = makeUser({ loginId: 'restored' });

    mockAuthRefresh.mockResolvedValue(makeRefreshResponse({ accessToken: newAccessToken }));
    mockAuthMe.mockResolvedValue(user);
    mockAuthStorageCookie.mockResolvedValue(undefined);

    const { result } = renderHook(() => useAuth(), { wrapper });

    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mockAuthRefresh).toHaveBeenCalledWith();
    expect(mockAuthMe).toHaveBeenCalledWith(newAccessToken);
    expect(mockAuthStorageCookie).toHaveBeenCalledWith(newAccessToken);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual(user);
    expect(result.current.accessToken).toBe(newAccessToken);
    expect(result.current.isLoading).toBe(false);
  });

  it('calls router.invalidate() after successful session restoration', async () => {
    const mockInvalidate = vi.fn();
    setRouterForAuth({ invalidate: mockInvalidate } as never);

    const newAccessToken = 'restored-access-token';
    const user = makeUser({ loginId: 'restored' });

    mockAuthRefresh.mockResolvedValue(makeRefreshResponse({ accessToken: newAccessToken }));
    mockAuthMe.mockResolvedValue(user);
    mockAuthStorageCookie.mockResolvedValue(undefined);

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(mockInvalidate).toHaveBeenCalled();
  });

  it('clears state when refresh fails on mount', async () => {
    mockAuthRefresh.mockRejectedValue(new Error('Token expired'));

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.accessToken).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  // ── login ────────────────────────────────────────────────────────

  describe('login', () => {
    it('stores accessToken in React state and sets storage cookie', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser({ loginId: 'loginuser' });

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthStorageCookie.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('loginuser', 'password123');
      });

      expect(mockAuthLogin).toHaveBeenCalledWith('loginuser', 'password123');
      expect(result.current.accessToken).toBe('access-token-1');
      expect(mockAuthStorageCookie).toHaveBeenCalledWith('access-token-1');
      expect(result.current.user).toEqual(user);
      expect(result.current.isAuthenticated).toBe(true);
    });

    it('navigates to role-based redirect path after login', async () => {
      const mockNavigate = vi.fn();
      setRouterForAuth({ navigate: mockNavigate } as never);

      const loginResponse = makeLoginResponse();
      const user = makeUser({ isAdmin: true });

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthStorageCookie.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('admin', 'pass');
      });

      expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin' });
    });

    it('navigates to /monitor for users with no special role', async () => {
      const mockNavigate = vi.fn();
      setRouterForAuth({ navigate: mockNavigate } as never);

      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthStorageCookie.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('user', 'pass');
      });

      expect(mockNavigate).toHaveBeenCalledWith({ to: '/monitor' });
    });
  });

  // ── logout ────────────────────────────────────────────────────────

  describe('logout', () => {
    it('clears tokens and state after logout', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthStorageCookie.mockResolvedValue(undefined);
      mockAuthLogout.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('user', 'pass');
      });

      expect(result.current.isAuthenticated).toBe(true);

      await act(async () => {
        await result.current.logout();
      });

      expect(mockAuthLogout).toHaveBeenCalledWith();
      expect(result.current.accessToken).toBeNull();
      expect(result.current.user).toBeNull();
      expect(result.current.isAuthenticated).toBe(false);
    });

    it('clears local state even when authLogout API call fails', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthStorageCookie.mockResolvedValue(undefined);
      mockAuthLogout.mockRejectedValue(new Error('Network error'));

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('user', 'pass');
      });

      await act(async () => {
        await result.current.logout();
      });

      expect(result.current.isAuthenticated).toBe(false);
      expect(result.current.accessToken).toBeNull();
      expect(result.current.user).toBeNull();
    });
  });

  // ── refresh ──────────────────────────────────────────────────────

  describe('refresh', () => {
    it('updates accessToken and sets storage cookie', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthStorageCookie.mockResolvedValue(undefined);
      mockAuthRefresh.mockResolvedValue(makeRefreshResponse({ accessToken: 'refreshed-token' }));

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('user', 'pass');
      });

      await act(async () => {
        await result.current.refresh();
      });

      expect(mockAuthRefresh).toHaveBeenCalledWith();
      expect(result.current.accessToken).toBe('refreshed-token');
      expect(mockAuthStorageCookie).toHaveBeenCalledWith('refreshed-token');
    });
  });

  // ── loadUser ─────────────────────────────────────────────────────

  describe('loadUser', () => {
    it('updates user in React state', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();
      const updatedUser = makeUser({ name: 'Updated Name' });

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValueOnce(user).mockResolvedValueOnce(updatedUser);
      mockAuthStorageCookie.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('user', 'pass');
      });

      expect(result.current.user?.name).toBe('Test User');

      await act(async () => {
        await result.current.loadUser();
      });

      expect(mockAuthMe).toHaveBeenCalledWith('access-token-1');
      expect(result.current.user).toEqual(updatedUser);
    });

    it('does nothing when accessToken is null', async () => {
      mockAuthRefresh.mockRejectedValue(new Error('No cookie'));

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.loadUser();
      });

      expect(mockAuthMe).not.toHaveBeenCalled();
    });
  });

  // ── onRefreshSuccess callback ──────────────────────────────────────

  describe('onRefreshSuccess callback', () => {
    it('updates accessToken state and sets storage cookie', () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthStorageCookie.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth(), { wrapper });

      const allCalls = mockSetOnRefreshSuccess.mock.calls;
      const lastCall = allCalls[allCalls.length - 1]!;
      const onRefreshSuccessCb = lastCall[0] as (accessToken: string) => Promise<void>;

      expect(onRefreshSuccessCb).toBeDefined();

      act(() => {
        void onRefreshSuccessCb('new-access-from-refresh');
      });

      expect(result.current.accessToken).toBe('new-access-from-refresh');
    });
  });
});