import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { render } from '@testing-library/react';
import { type ReactNode } from 'react';
import { AuthProvider, useAuth, getRedirectPath, setRouterForAuth } from './auth-store';
import type { MeResponse } from '@paper-gen/dto';

vi.mock('@/lib/auth-api', () => ({
  authLogin: vi.fn(),
  authLogout: vi.fn(),
  authMe: vi.fn(),
}));

import { authLogin, authLogout, authMe } from '@/lib/auth-api';

const mockAuthLogin = vi.mocked(authLogin);
const mockAuthLogout = vi.mocked(authLogout);
const mockAuthMe = vi.mocked(authMe);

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
  isAd: false,
  isPrintControl: false,
  isUse: true,
  ...overrides,
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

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

  it("returns '/print-control' when no roles are true", () => {
    const user = makeUser();
    expect(getRedirectPath(user)).toBe('/print-control');
  });
});

describe('useAuth', () => {
  it('throws when used outside AuthProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => { });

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

const createMockRouter = (overrides: Partial<{ navigate: ReturnType<typeof vi.fn>; invalidate: ReturnType<typeof vi.fn> }> = {}) => ({
  navigate: vi.fn(),
  invalidate: vi.fn(),
  ...overrides,
});

describe('AuthProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setRouterForAuth(createMockRouter() as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setRouterForAuth(null as never);
  });

  it('starts unauthenticated when /auth/me fails (no cookies)', async () => {
    mockAuthMe.mockRejectedValue(new Error('No cookie'));

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it('restores user on mount when /auth/me succeeds', async () => {
    const user = makeUser({ loginId: 'restored' });
    mockAuthMe.mockResolvedValue(user);

    const { result } = renderHook(() => useAuth(), { wrapper });

    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mockAuthMe).toHaveBeenCalledWith();
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual(user);
    expect(result.current.isLoading).toBe(false);
  });

  it('calls router.invalidate() after successful session restoration', async () => {
    const router = createMockRouter();
    setRouterForAuth(router as never);

    const user = makeUser({ loginId: 'restored' });
    mockAuthMe.mockResolvedValue(user);

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(router.invalidate).toHaveBeenCalled();
  });

  it('clears state when /auth/me fails on mount', async () => {
    mockAuthMe.mockRejectedValue(new Error('Token expired'));

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  describe('login', () => {
    it('stores user in state after login', async () => {
      const user = makeUser({ loginId: 'loginuser' });
      mockAuthLogin.mockResolvedValue(undefined);
      mockAuthMe.mockResolvedValue(user);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('loginuser', 'password123');
      });

      expect(mockAuthLogin).toHaveBeenCalledWith('loginuser', 'password123');
      expect(mockAuthMe).toHaveBeenCalledWith();
      expect(result.current.user).toEqual(user);
      expect(result.current.isAuthenticated).toBe(true);
    });

    it('navigates to role-based redirect path after login', async () => {
      const router = createMockRouter();
      setRouterForAuth(router as never);

      const user = makeUser({ isAdmin: true });
      mockAuthLogin.mockResolvedValue(undefined);
      mockAuthMe.mockResolvedValue(user);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('admin', 'pass');
      });

      expect(router.navigate).toHaveBeenCalledWith({ to: '/admin' });
    });

    it('navigates to /print-control for users with no special role', async () => {
      const router = createMockRouter();
      setRouterForAuth(router as never);

      const user = makeUser();
      mockAuthLogin.mockResolvedValue(undefined);
      mockAuthMe.mockResolvedValue(user);

      const { result } = renderHook(() => useAuth(), { wrapper });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.login('user', 'pass');
      });

      expect(router.navigate).toHaveBeenCalledWith({ to: '/print-control' });
    });
  });

  describe('logout', () => {
    it('clears user state after logout', async () => {
      const user = makeUser();
      mockAuthMe.mockResolvedValue(user);
      mockAuthLogin.mockResolvedValue(undefined);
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
      expect(result.current.user).toBeNull();
      expect(result.current.isAuthenticated).toBe(false);
    });

    it('clears local state even when authLogout API call fails', async () => {
      const user = makeUser();
      mockAuthMe.mockResolvedValue(user);
      mockAuthLogin.mockResolvedValue(undefined);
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
      expect(result.current.user).toBeNull();
    });
  });

  describe('loadUser', () => {
    it('updates user in React state', async () => {
      const mountUser = makeUser();
      const loginUser = makeUser();
      const updatedUser = makeUser({ name: 'Updated Name' });
      mockAuthMe.mockResolvedValueOnce(mountUser).mockResolvedValueOnce(loginUser).mockResolvedValueOnce(updatedUser);
      mockAuthLogin.mockResolvedValue(undefined);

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

      expect(result.current.user).toEqual(updatedUser);
    });
  });
});