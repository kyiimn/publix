import * as React from 'react';
import type { MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchApi } from '@/lib/api';
import { useAuth } from '@/stores/auth-store';

type WorkspaceContextType = {
  mediaUid: string;
  setMediaUid: (uid: string) => void;
  medias: MediaResponse[];
  /** Re-fetch the media list from the API and update the context. */
  refreshMedias: () => Promise<void>;
  /**
   * Currently selected publication date in `YYYYMMDD` format.
   *
   * Defaults to today's date on mount and is preserved across route
   * navigation so the same date is shared app-wide.
   */
  pubDate: string;
  setPubDate: (value: string) => void;
};

const WorkspaceContext = React.createContext<WorkspaceContextType | null>(null);

/**
 * Format a `Date` as a `YYYYMMDD` string in local time.
 *
 * @param date - date to format (defaults to now)
 * @returns 8-digit date string, e.g. `"20260727"`
 *
 * @example
 * ```ts
 * formatToday(); // "20260727" when run on 2026-07-27
 * formatToday(new Date('2026-01-05')); // "20260105"
 * ```
 */
const formatToday = (date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
};

/**
 * App-wide workspace context: the currently selected media and publication
 * date that scope every planner, desk, and editor view.
 *
 * Mounted once at the root (`__root.tsx`) so any route can read the active
 * `mediaUid`/`medias`/`pubDate` via `useWorkspace()`. The media list is
 * fetched once after authentication and cleared on logout; `pubDate`
 * defaults to today and is left intact across navigation.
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
  const [pubDate, setPubDate] = React.useState<string>(formatToday());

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
    () => ({ mediaUid, setMediaUid, medias, refreshMedias, pubDate, setPubDate }),
    [mediaUid, medias, refreshMedias, pubDate],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

/**
 * Read the app-wide workspace state: selected media and publication date.
 *
 * @returns `{ mediaUid, setMediaUid, medias, pubDate, setPubDate }`
 * @throws {Error} when called outside of a `<WorkspaceProvider>`
 */
export function useWorkspace(): WorkspaceContextType {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}