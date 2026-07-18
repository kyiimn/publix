import * as React from 'react';
import { useRouterState } from '@tanstack/react-router';

type SearchParams = Record<string, unknown>;

interface RouteSearchMemoryContextType {
  /** pathname별로 저장된 마지막 search params */
  getSearch: (pathname: string) => SearchParams | undefined;
  /** 현재 페이지의 search params를 저장 (페이지 언마운트 또는 search 변경 시 호출) */
  saveSearch: (pathname: string, search: SearchParams) => void;
}

const RouteSearchMemoryContext = React.createContext<RouteSearchMemoryContextType | null>(null);

export function RouteSearchMemoryProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [memory, setMemory] = React.useState<Record<string, SearchParams>>({});

  const getSearch = React.useCallback(
    (pathname: string): SearchParams | undefined => memory[pathname],
    [memory],
  );

  const saveSearch = React.useCallback((pathname: string, search: SearchParams): void => {
    setMemory((prev) => {
      const prevSearch = prev[pathname];
      if (prevSearch && JSON.stringify(prevSearch) === JSON.stringify(search)) {
        return prev;
      }
      return { ...prev, [pathname]: search };
    });
  }, []);

  const value = React.useMemo(
    () => ({ getSearch, saveSearch }),
    [getSearch, saveSearch],
  );

  return (
    <RouteSearchMemoryContext.Provider value={value}>
      {children}
    </RouteSearchMemoryContext.Provider>
  );
}

export function useRouteSearchMemory(): RouteSearchMemoryContextType {
  const ctx = React.useContext(RouteSearchMemoryContext);
  if (!ctx) {
    throw new Error('useRouteSearchMemory must be used within a RouteSearchMemoryProvider');
  }
  return ctx;
}

export function useSaveRouteSearch(): void {
  const { saveSearch } = useRouteSearchMemory();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.search as SearchParams });

  React.useEffect(() => {
    saveSearch(pathname, search);
  }, [pathname, search, saveSearch]);
}
