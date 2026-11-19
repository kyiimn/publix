import * as React from 'react';
import type { MediaResponse, MediaListResponse } from '@publix/cts-dto';
import { fetchApi } from '@publix/core';
import { useAuth } from '@/stores/auth-store';

type WorkspaceContextType = {
  mediaUid: string;
  setMediaUid: (uid: string) => void;
  medias: MediaResponse[];
  /** Re-fetch the media list from the API and update the context. */
  refreshMedias: () => Promise<void>;
};

const WorkspaceContext = React.createContext<WorkspaceContextType | null>(null);

/**
 * App-wide workspace context: the currently selected media that scopes every
 * planner, desk, and editor view.
 *
 * Mounted once at the root (`__root.tsx`) so any route can read the active
 * `mediaUid`/`medias` via `useWorkspace()`. The media list is fetched once
 * after authentication and cleared on logout.
 *
 * @param children - entire route subtree
 * @returns context provider element
 *
 * @example
 * ```tsx
 * function MediaPicker(): React.ReactElement {
 *   const { mediaUid, medias, setMediaUid } = useWorkspace();
 *   return <Select value={mediaUid} onValueChange={setMediaUid}>...</Select>;
 * }
 * ```
 */
export function WorkspaceProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { isAuthenticated } = useAuth();
  const [mediaUid, setMediaUid] = React.useState('');
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);

  const fetchMedias = React.useCallback(async (): Promise<MediaResponse[]> => {
    const result = await fetchApi<MediaListResponse>('/code/media?sortBy=mediaId&sortOrder=asc');
    return result?.items ?? [];
  }, []);

  const refreshMedias = React.useCallback(async (): Promise<void> => {
    try {
      const items = await fetchMedias();
      setMedias(items);
    } catch {
      setMedias([]);
    }
  }, [fetchMedias]);

  React.useEffect(() => {
    if (medias.length > 0 && mediaUid === '') {
      setMediaUid(medias[0]!.uid);
    }
  }, [medias, mediaUid]);

  React.useEffect(() => {
    if (!isAuthenticated) {
      setMedias([]);
      setMediaUid('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const items = await fetchMedias();
        if (!cancelled) {
          setMedias(items);
        }
      } catch {
        if (!cancelled) setMedias([]);
      }
    })();
    return () => { cancelled = true; };
  }, [isAuthenticated, fetchMedias]);

  const value = React.useMemo(
    () => ({ mediaUid, setMediaUid, medias, refreshMedias }),
    [mediaUid, medias, refreshMedias],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

/**
 * Read the app-wide workspace state: selected media.
 *
 * @returns `{ mediaUid, setMediaUid, medias, refreshMedias }`
 * @throws {Error} when called outside of a `<WorkspaceProvider>`
 */
export function useWorkspace(): WorkspaceContextType {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}