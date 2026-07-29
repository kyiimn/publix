/**
 * Auth store — React Context + useState.
 * Both access_token (session cookie) and refresh_token (persistent cookie)
 * are HttpOnly cookies managed entirely by the backend.
 * On mount: call /auth/me — the backend auto-rotates cookies if needed.
 * On login: backend sets token cookies; we fetch /auth/me for the user profile.
 * On logout: call /auth/logout (clears cookies server-side); clear local state.
 */
import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { authLogin, authLogout, authMe } from '@/lib/auth-api';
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
  if (user.isAd) return '/ad-editor';
  if (user.isPrintControl) return '/print-control';
  return '/monitor';
};

type AuthProviderProps = {
  children: ReactNode;
};

export const AuthProvider = ({ children }: AuthProviderProps): ReactNode => {
  const [user, setUser] = useState<MeResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const isAuthenticated = user !== null;

  const prevIsLoading = useRef(isLoading);
  useEffect(() => {
    if (prevIsLoading.current && !isLoading) {
      routerInstance?.invalidate();
    }
    prevIsLoading.current = isLoading;
  }, [isLoading]);

  useEffect(() => {
    let cancelled = false;

    const restore = async (): Promise<void> => {
      try {
        const meResult = await authMe();
        if (cancelled) return;
        setUser(meResult);
      } catch {
        if (cancelled) return;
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

  const login = useCallback(async (loginId: string, password: string): Promise<void> => {
    await authLogin(loginId, password);
    const meResult = await authMe();
    setUser(meResult);
    const targetPath = getRedirectPath(meResult);
    routerInstance?.navigate({ to: targetPath });
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authLogout();
    } catch {
      // Logout API call failed — still clear local state
    }
    setUser(null);
    routerInstance?.navigate({ to: '/' });
  }, []);

  const loadUser = useCallback(async (): Promise<void> => {
    const meResult = await authMe();
    setUser(meResult);
  }, []);

  const contextValue: AuthContextType = {
    user,
    isAuthenticated,
    isLoading,
    login,
    logout,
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