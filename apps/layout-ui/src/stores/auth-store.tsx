/**
 * Auth store — React Context + useState.
 * accessToken in React state (memory); refreshToken in HttpOnly cookie (path=/auth).
 * On mount: call /auth/refresh (cookie sent automatically) to restore session.
 * On login: store accessToken in state; refreshToken is set by server as HttpOnly cookie.
 * On logout: call /auth/logout (clears cookie server-side); clear local state.
 */
import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { authLogin, authRefresh, authLogout, authMe, authStorageCookie } from '@/lib/auth-api';
import { setAccessTokenGetter, setOnRefreshFailure, setOnRefreshSuccess } from '@/lib/api';
import { setAdminAccessTokenGetter, setAdminOnRefreshFailure, setAdminOnRefreshSuccess } from '@/lib/admin-api';
import { setPlannerAccessTokenGetter, setPlannerOnRefreshFailure, setPlannerOnRefreshSuccess } from '@/lib/planner-api';
import type { AuthContextType, RedirectPath } from '@/types';
import type { MeResponse } from '@paper-gen/dto';
import type { AnyRouter } from '@tanstack/react-router';

let routerInstance: AnyRouter | null = null;

export const setRouterForAuth = (router: AnyRouter): void => {
  routerInstance = router;
};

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

  /** Restore session from refresh cookie on mount. */
  useEffect(() => {
    let cancelled = false;

    const restore = async (): Promise<void> => {
      try {
        const refreshResult = await authRefresh();
        if (cancelled) return;
        setAccessToken(refreshResult.accessToken);
        const meResult = await authMe(refreshResult.accessToken);
        if (cancelled) return;
        setUser(meResult);
        // Set storage cookie for @font-face access
        await authStorageCookie(refreshResult.accessToken);
      } catch {
        if (cancelled) return;
        setAccessToken(null);
        setUser(null);
      } finally {
        if (!cancelled) setIsLoading(false);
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
    setOnRefreshFailure((): void => {
      setAccessToken(null);
      setUser(null);
    });
    setOnRefreshSuccess(async (newAccessToken: string): Promise<void> => {
      setAccessToken(newAccessToken);
      await authStorageCookie(newAccessToken);
    });

    // Also register admin API module interceptors (same tokens, same auth)
    setAdminAccessTokenGetter((): string | null => accessToken);
    setAdminOnRefreshFailure((): void => {
      setAccessToken(null);
      setUser(null);
    });
    setAdminOnRefreshSuccess(async (newAccessToken: string): Promise<void> => {
      setAccessToken(newAccessToken);
      await authStorageCookie(newAccessToken);
    });

    setPlannerAccessTokenGetter((): string | null => accessToken);
    setPlannerOnRefreshFailure((): void => {
      setAccessToken(null);
      setUser(null);
    });
    setPlannerOnRefreshSuccess(async (newAccessToken: string): Promise<void> => {
      setAccessToken(newAccessToken);
      await authStorageCookie(newAccessToken);
    });
  }, [accessToken]);

  const login = useCallback(async (loginId: string, password: string): Promise<void> => {
    const loginResult = await authLogin(loginId, password);
    setAccessToken(loginResult.accessToken);
    const meResult = await authMe(loginResult.accessToken);
    setUser(meResult);
    // Set storage cookie for @font-face access
    await authStorageCookie(loginResult.accessToken);
    // Navigate to the role-based redirect path after login.
    // router.invalidate() alone does NOT re-evaluate beforeLoad guards,
    // so the index route's redirect would not fire on first login.
    const targetPath = getRedirectPath(meResult);
    routerInstance?.navigate({ to: targetPath });
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authLogout();
    } catch {
      // Logout API call failed — still clear local state
    }
    setAccessToken(null);
    setUser(null);
    routerInstance?.invalidate();
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const refreshResult = await authRefresh();
    setAccessToken(refreshResult.accessToken);
    await authStorageCookie(refreshResult.accessToken);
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