import * as React from 'react';
import { useRouterState } from '@tanstack/react-router';

/** URL search params shape (TanStack Router search object). */
type SearchParams = Record<string, unknown>;

/** Public surface of the route search memory context. */
interface RouteSearchMemoryContextType {
  /** Returns the last saved search params for a pathname, or `undefined` if none saved. */
  getSearch: (pathname: string) => SearchParams | undefined;
  /** Persists the current search params for a pathname (no-op when unchanged). */
  saveSearch: (pathname: string, search: SearchParams) => void;
}

const RouteSearchMemoryContext = React.createContext<RouteSearchMemoryContextType | null>(null);

/**
 * Remembers each route's last URL search params so navigating away and back
 * restores the previous search/pagination state.
 *
 * Mount once near the router root. Both `apps/cts/layout` and `apps/cts/system`
 * consume the shared `AppShell`, whose default link props read saved search
 * params through `useRouteSearchMemory`.
 *
 * @param props - React children rendered under the provider.
 * @param props.children - Subtree that may call `useRouteSearchMemory` / `useSaveRouteSearch`.
 * @returns The provider element wrapping `children`.
 *
 * @example
 * // routes/__root.tsx
 * <RouteSearchMemoryProvider>
 *   <Outlet />
 * </RouteSearchMemoryProvider>
 */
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

/**
 * Reads route search memory within a `RouteSearchMemoryProvider`.
 *
 * @returns The current `{ getSearch, saveSearch }` context value.
 * @throws {Error} When called outside a `RouteSearchMemoryProvider`.
 *
 * @example
 * const { getSearch } = useRouteSearchMemory();
 */
export function useRouteSearchMemory(): RouteSearchMemoryContextType {
  const ctx = React.useContext(RouteSearchMemoryContext);
  if (!ctx) {
    throw new Error('useRouteSearchMemory must be used within a RouteSearchMemoryProvider');
  }
  return ctx;
}

/**
 * Auto-saves the current route's search params into route search memory.
 * Call once at the top of every route page component.
 *
 * @returns Nothing.
 * @throws {Error} When called outside a `RouteSearchMemoryProvider`.
 *
 * @example
 * function MyPage(): React.ReactElement {
 *   useSaveRouteSearch();
 *   // ...
 * }
 */
export function useSaveRouteSearch(): void {
  const { saveSearch } = useRouteSearchMemory();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.search as SearchParams });

  React.useEffect(() => {
    saveSearch(pathname, search);
  }, [pathname, search, saveSearch]);
}
