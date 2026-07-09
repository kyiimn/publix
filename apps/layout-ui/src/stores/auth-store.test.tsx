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
}));

vi.mock('@/lib/api', () => ({
  setAccessTokenGetter: vi.fn(),
  setRefreshTokenGetter: vi.fn(),
  setOnRefreshFailure: vi.fn(),
  setOnRefreshSuccess: vi.fn(),
}));

vi.mock('@/lib/admin-api', () => ({
  setAdminAccessTokenGetter: vi.fn(),
  setAdminRefreshTokenGetter: vi.fn(),
  setAdminOnRefreshFailure: vi.fn(),
  setAdminOnRefreshSuccess: vi.fn(),
}));

import { authLogin, authRefresh, authLogout, authMe } from '@/lib/auth-api';

const mockAuthLogin = vi.mocked(authLogin);
const mockAuthRefresh = vi.mocked(authRefresh);
const mockAuthLogout = vi.mocked(authLogout);
const mockAuthMe = vi.mocked(authMe);

import { setAccessTokenGetter, setRefreshTokenGetter, setOnRefreshFailure, setOnRefreshSuccess } from '@/lib/api';

import { setAdminAccessTokenGetter, setAdminRefreshTokenGetter, setAdminOnRefreshFailure, setAdminOnRefreshSuccess } from '@/lib/admin-api';

const mockSetAccessTokenGetter = vi.mocked(setAccessTokenGetter);
const mockSetRefreshTokenGetter = vi.mocked(setRefreshTokenGetter);
const mockSetOnRefreshFailure = vi.mocked(setOnRefreshFailure);
const mockSetOnRefreshSuccess = vi.mocked(setOnRefreshSuccess);

const mockSetAdminAccessTokenGetter = vi.mocked(setAdminAccessTokenGetter);
const mockSetAdminRefreshTokenGetter = vi.mocked(setAdminRefreshTokenGetter);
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
  refreshToken: 'refresh-token-1',
  ...overrides,
});

const makeRefreshResponse = (overrides: Partial<RefreshResponse> = {}): RefreshResponse => ({
  accessToken: 'new-access-token',
  refreshToken: 'new-refresh-token',
  ...overrides,
});

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => { store[key] = value; }),
    removeItem: vi.fn((key: string) => { delete store[key]; }),
    clear: vi.fn(() => { store = {}; }),
    get _store() { return store; },
  };
})();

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
    // Suppress React error boundary noise in test output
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
    localStorageMock.clear();
    // Replace global localStorage with mock
    Object.defineProperty(globalThis, 'localStorage', {
      value: localStorageMock,
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts unauthenticated when no refreshToken in localStorage', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });

    // Wait for the mount effect to complete
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.accessToken).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it('restores user on mount when refreshToken exists in localStorage', async () => {
    const refreshToken = 'stored-refresh-token';
    const newAccessToken = 'restored-access-token';
    const newRefreshToken = 'rotated-refresh-token';
    const user = makeUser({ loginId: 'restored' });

    localStorageMock.setItem('layout_refresh_token', refreshToken);
    mockAuthRefresh.mockResolvedValue(makeRefreshResponse({ accessToken: newAccessToken, refreshToken: newRefreshToken }));
    mockAuthMe.mockResolvedValue(user);

    const { result } = renderHook(() => useAuth(), { wrapper });

    // Initially loading
    expect(result.current.isLoading).toBe(true);

    // Wait for restore to complete
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mockAuthRefresh).toHaveBeenCalledWith(refreshToken);
    expect(mockAuthMe).toHaveBeenCalledWith(newAccessToken);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual(user);
    expect(result.current.accessToken).toBe(newAccessToken);
    expect(result.current.isLoading).toBe(false);
    expect(localStorageMock.setItem).toHaveBeenCalledWith('layout_refresh_token', newRefreshToken);
  });

  it('calls router.invalidate() after successful session restoration', async () => {
    const mockInvalidate = vi.fn();
    setRouterForAuth({ invalidate: mockInvalidate } as never);

    const refreshToken = 'stored-refresh-token';
    const newAccessToken = 'restored-access-token';
    const newRefreshToken = 'rotated-refresh-token';
    const user = makeUser({ loginId: 'restored' });

    localStorageMock.setItem('layout_refresh_token', refreshToken);
    mockAuthRefresh.mockResolvedValue(makeRefreshResponse({ accessToken: newAccessToken, refreshToken: newRefreshToken }));
    mockAuthMe.mockResolvedValue(user);

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(mockInvalidate).toHaveBeenCalled();
  });

  it('calls router.invalidate() after failed session restoration', async () => {
    const mockInvalidate = vi.fn();
    setRouterForAuth({ invalidate: mockInvalidate } as never);

    const refreshToken = 'bad-refresh-token';
    localStorageMock.setItem('layout_refresh_token', refreshToken);
    mockAuthRefresh.mockRejectedValue(new Error('Token expired'));

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(mockInvalidate).toHaveBeenCalled();
  });

  it('clears state when refresh fails on mount', async () => {
    const refreshToken = 'bad-refresh-token';
    localStorageMock.setItem('layout_refresh_token', refreshToken);
    mockAuthRefresh.mockRejectedValue(new Error('Token expired'));

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.accessToken).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(localStorageMock.removeItem).toHaveBeenCalledWith('layout_refresh_token');
  });

  // ── login ────────────────────────────────────────────────────────

  describe('login', () => {
    it('stores accessToken in React state and refreshToken in localStorage', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser({ loginId: 'loginuser' });

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);

      const { result } = renderHook(() => useAuth(), { wrapper });

      // Wait for mount effect
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('loginuser', 'password123');
      });

      expect(mockAuthLogin).toHaveBeenCalledWith('loginuser', 'password123');
      expect(result.current.accessToken).toBe('access-token-1');
      expect(localStorageMock.setItem).toHaveBeenCalledWith(
        'layout_refresh_token',
        'refresh-token-1',
      );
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
    it('clears both tokens and localStorage', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthLogout.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth(), { wrapper });

      // Wait for mount
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      // Login first
      await act(async () => {
        await result.current.login('user', 'pass');
      });

      expect(result.current.isAuthenticated).toBe(true);

      // Logout
      await act(async () => {
        await result.current.logout();
      });

      expect(mockAuthLogout).toHaveBeenCalledWith('refresh-token-1');
      expect(result.current.accessToken).toBeNull();
      expect(result.current.user).toBeNull();
      expect(result.current.isAuthenticated).toBe(false);
      expect(localStorageMock.removeItem).toHaveBeenCalledWith('layout_refresh_token');
    });

    it('clears local state even when authLogout API call fails', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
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
      expect(localStorageMock.removeItem).toHaveBeenCalledWith('layout_refresh_token');
    });
  });

  // ── refresh ──────────────────────────────────────────────────────

  describe('refresh', () => {
    it('updates accessToken and persists rotated refreshToken', async () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);
      mockAuthRefresh.mockResolvedValue(makeRefreshResponse({ accessToken: 'refreshed-token', refreshToken: 'rotated-refresh-token' }));

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('user', 'pass');
      });

      // Clear setItem calls from login to isolate refresh calls
      (localStorageMock.setItem as ReturnType<typeof vi.fn>).mockClear();

      await act(async () => {
        await result.current.refresh();
      });

      expect(mockAuthRefresh).toHaveBeenCalledWith('refresh-token-1');
      expect(result.current.accessToken).toBe('refreshed-token');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('layout_refresh_token', 'rotated-refresh-token');
    });

    it('clears state when no refreshToken in localStorage', async () => {
      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.refresh();
      });

      expect(result.current.accessToken).toBeNull();
      expect(result.current.user).toBeNull();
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
    it('updates accessToken state and persists rotated refreshToken', () => {
      const loginResponse = makeLoginResponse();
      const user = makeUser();

      mockAuthLogin.mockResolvedValue(loginResponse);
      mockAuthMe.mockResolvedValue(user);

      const { result } = renderHook(() => useAuth(), { wrapper });

      const allCalls = mockSetOnRefreshSuccess.mock.calls;
      const lastCall = allCalls[allCalls.length - 1]!;
      const onRefreshSuccessCb = lastCall[0] as (accessToken: string, newRefreshToken: string) => void;

      expect(onRefreshSuccessCb).toBeDefined();

      act(() => {
        onRefreshSuccessCb('new-access-from-refresh', 'new-rotated-refresh');
      });

      expect(result.current.accessToken).toBe('new-access-from-refresh');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('layout_refresh_token', 'new-rotated-refresh');
    });
  });
});