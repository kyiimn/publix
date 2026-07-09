/**
 * Auth store — React Context + useState.
 * accessToken in React state (memory), refreshToken in localStorage.
 */
import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { authLogin, authRefresh, authLogout, authMe } from '@/lib/auth-api';
import { setAccessTokenGetter, setRefreshTokenGetter, setOnRefreshFailure, setOnRefreshSuccess } from '@/lib/api';
import { setAdminAccessTokenGetter, setAdminRefreshTokenGetter, setAdminOnRefreshFailure, setAdminOnRefreshSuccess } from '@/lib/admin-api';
import type { AuthContextType, RedirectPath } from '@/types';
import type { MeResponse } from '@paper-gen/dto';
import type { AnyRouter } from '@tanstack/react-router';

let routerInstance: AnyRouter | null = null;

export const setRouterForAuth = (router: AnyRouter): void => {
  routerInstance = router;
};

const REFRESH_TOKEN_KEY = 'layout_refresh_token';

/** @internal */
const AuthContext = createContext<AuthContextType | null>(null);

/**
 * Resolve the post-login redirect path based on role priority:
 * admin > planner > editor > monitor. Always returns a path since
 * every authenticated user can access /monitor.
 */
export const getRedirectPath = (user: MeResponse): RedirectPath => {
  if (user.isAdmin) return '/admin';
  if (user.isPlanner) return '/planner';
  if (user.isEditor) return '/editor';
  return '/monitor';
};

type AuthProviderProps = {
  children: ReactNode;
};

export const AuthProvider = ({ children }: AuthProviderProps): ReactNode => {
  const [user, setUser] = useState<MeResponse | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const isAuthenticated = user !== null && accessToken !== null;

  /** Invalidate router when auth state transitions from loading to ready,
   *  so route guards re-evaluate with the final auth state. */
  const prevIsLoading = useRef(isLoading);
  useEffect(() => {
    if (prevIsLoading.current && !isLoading) {
      routerInstance?.invalidate();
    }
    prevIsLoading.current = isLoading;
  }, [isLoading]);

  /** Restore session from localStorage refreshToken on mount. */
  useEffect(() => {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (!refreshToken) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const restore = async (): Promise<void> => {
      try {
        const refreshResult = await authRefresh(refreshToken);
        if (cancelled) return;
        setAccessToken(refreshResult.accessToken);
        localStorage.setItem(REFRESH_TOKEN_KEY, refreshResult.refreshToken);
        const meResult = await authMe(refreshResult.accessToken);
        if (cancelled) return;
        setUser(meResult);
      } catch {
        if (cancelled) return;
        localStorage.removeItem(REFRESH_TOKEN_KEY);
        setAccessToken(null);
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };

    void restore();

    return () => {
      cancelled = true;
    };
  }, []);

  /** Register fetchApi interceptors so 401 auto-refresh can access current tokens. */
  useEffect(() => {
    setAccessTokenGetter((): string | null => accessToken);
    setRefreshTokenGetter((): string | null => localStorage.getItem(REFRESH_TOKEN_KEY));
    setOnRefreshFailure((): void => {
      setAccessToken(null);
      setUser(null);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    });
    setOnRefreshSuccess((newAccessToken: string, newRefreshToken: string): void => {
      setAccessToken(newAccessToken);
      localStorage.setItem(REFRESH_TOKEN_KEY, newRefreshToken);
    });

    // Also register admin API module interceptors (same tokens, same auth)
    setAdminAccessTokenGetter((): string | null => accessToken);
    setAdminRefreshTokenGetter((): string | null => localStorage.getItem(REFRESH_TOKEN_KEY));
    setAdminOnRefreshFailure((): void => {
      setAccessToken(null);
      setUser(null);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    });
    setAdminOnRefreshSuccess((newAccessToken: string, newRefreshToken: string): void => {
      setAccessToken(newAccessToken);
      localStorage.setItem(REFRESH_TOKEN_KEY, newRefreshToken);
    });
  }, [accessToken]);

  const login = useCallback(async (loginId: string, password: string): Promise<void> => {
    const loginResult = await authLogin(loginId, password);
    setAccessToken(loginResult.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, loginResult.refreshToken);
    const meResult = await authMe(loginResult.accessToken);
    setUser(meResult);
    // Navigate to the role-based redirect path after login.
    // router.invalidate() alone does NOT re-evaluate beforeLoad guards,
    // so the index route's redirect would not fire on first login.
    const targetPath = getRedirectPath(meResult);
    routerInstance?.navigate({ to: targetPath });
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (refreshToken) {
      try {
        await authLogout(refreshToken);
      } catch {
        // Logout API call failed — still clear local state
      }
    }
    setAccessToken(null);
    setUser(null);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    routerInstance?.invalidate();
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (!refreshToken) {
      setAccessToken(null);
      setUser(null);
      return;
    }
    const refreshResult = await authRefresh(refreshToken);
    setAccessToken(refreshResult.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshResult.refreshToken);
  }, []);

  const loadUser = useCallback(async (): Promise<void> => {
    if (!accessToken) return;
    const meResult = await authMe(accessToken);
    setUser(meResult);
  }, [accessToken]);

  const contextValue: AuthContextType = {
    user,
    accessToken,
    isAuthenticated,
    isLoading,
    login,
    logout,
    refresh,
    loadUser,
  };

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
};