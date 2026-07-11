import * as React from 'react';
import type { MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchApi } from '@/lib/api';

interface PlannerMediaContextType {
  mediaUid: string;
  setMediaUid: (uid: string) => void;
  medias: MediaResponse[];
}

const PlannerMediaContext = React.createContext<PlannerMediaContextType | null>(null);

export function PlannerMediaProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [mediaUid, setMediaUid] = React.useState('');
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);

  React.useEffect(() => {
    if (medias.length > 0 && mediaUid === '') {
      setMediaUid(medias[0]!.uid);
    }
  }, [medias, mediaUid]);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<MediaListResponse>('/code/media?sortBy=mediaId&sortOrder=asc');
        if (!cancelled && result) {
          setMedias(result.items);
        }
      } catch {
        setMedias([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const value = React.useMemo(
    () => ({ mediaUid, setMediaUid, medias }),
    [mediaUid, medias],
  );

  return (
    <PlannerMediaContext.Provider value={value}>
      {children}
    </PlannerMediaContext.Provider>
  );
}

export function usePlannerMedia(): PlannerMediaContextType {
  const ctx = React.useContext(PlannerMediaContext);
  if (!ctx) {
    throw new Error('usePlannerMedia must be used within a PlannerMediaProvider');
  }
  return ctx;
}