import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AnyRouter } from '@tanstack/react-router';
import { fetchApi } from '@publix/core';
import type { AuthUserResponse, LoginRequest } from '@publix/dtp-dto';

let routerInstance: AnyRouter | null = null;

/**
 * 인증 스토어가 라우터 내비게이션을 호출할 수 있도록 라우터 인스턴스를 등록한다.
 *
 * @param router - TanStack Router 인스턴스
 */
export const setRouterForAuth = (router: AnyRouter): void => {
  routerInstance = router;
};

export type AuthContextType = {
  user: AuthUserResponse | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (loginId: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  loadUser: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | null>(null);

export type AuthProviderProps = { children: ReactNode };

export const AuthProvider = ({ children }: AuthProviderProps): ReactNode => {
  const [user, setUser] = useState<AuthUserResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);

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
        const me = await fetchApi<AuthUserResponse>('/auth/me');
        if (!cancelled) setUser(me ?? null);
      } catch {
        if (!cancelled) setUser(null);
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
    const body: LoginRequest = { loginId, password };
    await fetchApi<unknown>('/auth/login', { method: 'POST', body: JSON.stringify(body) });
    const me = await fetchApi<AuthUserResponse>('/auth/me');
    setUser(me ?? null);
    await routerInstance?.navigate({ to: '/' });
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await fetchApi<unknown>('/auth/logout', { method: 'POST' });
    } catch {
      // best-effort logout
    }
    setUser(null);
    await routerInstance?.navigate({ to: '/login' });
  }, []);

  const loadUser = useCallback(async (): Promise<void> => {
    const me = await fetchApi<AuthUserResponse>('/auth/me');
    setUser(me ?? null);
  }, []);

  const value: AuthContextType = {
    user,
    isAuthenticated: user !== null,
    isLoading,
    login,
    logout,
    loadUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const ctx = useContext(AuthContext);
  if (ctx === null) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
