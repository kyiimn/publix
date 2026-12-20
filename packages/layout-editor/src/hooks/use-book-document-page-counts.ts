import * as React from 'react';
import type { BookData, DocumentData } from 'layout-element/react';

/** 북 문서별 페이지 수 로딩 상태. */
export type BookDocumentCountsState = {
  /** 문서 ID → 실제 페이지 수 (로드 성공 문서만; 누락 문서는 생략) */
  pageCounts: ReadonlyMap<string, number>;
  /** 로드 실패·누락(missing) 문서 ID 집합 */
  missingDocumentIds: ReadonlySet<string>;
  /** 어댑터 로딩 진행 중 여부 */
  loading: boolean;
};

/** `useBookDocumentPageCounts` 옵션. */
export type UseBookDocumentPageCountsOptions = {
  /** 라이브 페이지 데이터를 가진 활성 문서 ID (선택) */
  activeDocumentId?: string | null;
  /** 활성 문서 라이브 데이터 — `useLiveActive`가 true일 때 어댑터 로드 대신 사용 */
  activePageData?: DocumentData;
  /**
   * true면 활성 문서를 `activePageData`로 계산하고 어댑터 로드를 생략한다(자동 갱신 ON).
   * false면 활성 문서 포함 전체 문서를 어댑터에서 로드해 스냅샷으로 사용한다(수동 번호 갱신).
   */
  useLiveActive?: boolean;
  /** 재로드 트리거 (북 변경·수동 번호 갱신 revision) */
  revision?: number;
};

const EMPTY_COUNTS: ReadonlyMap<string, number> = new Map();
const EMPTY_MISSING: ReadonlySet<string> = new Set();

/**
 * 북 소속 문서들의 실제 페이지 수를 `BookHostAdapter.loadDocument`로 비동기 로딩한다.
 *
 * 활성 문서는 `useLiveActive`가 true이면 라이브 `activePageData.pages.length`를 즉시 반영하고
 * 어댑터 로드를 생략한다. 로드 실패·null 문서는 `missingDocumentIds`에 기록한다.
 *
 * @param book - 북 매니페스트 (없으면 빈 상태)
 * @param loadDocument - 문서 로더 (`BookHostAdapter.loadDocument`)
 * @param options - 활성 문서·라이브 사용 여부·재로드 revision
 * @returns 문서별 페이지 수·누락 ID 집합·로딩 여부
 * @throws 없음 — 로드 실패는 missing으로 흡수한다
 */
export const useBookDocumentPageCounts = (
  book: BookData | null,
  loadDocument: ((documentId: string) => Promise<DocumentData | null>) | undefined,
  options: UseBookDocumentPageCountsOptions = {},
): BookDocumentCountsState => {
  const {
    activeDocumentId = null,
    activePageData,
    useLiveActive = false,
    revision = 0,
  } = options;
  const documentKey = book?.documents.map((entry) => `${entry.id}:${entry.sourceRef}`).join('|') ?? '';
  const hasBook = book !== null;
  const hasLoader = loadDocument !== undefined;
  const bookRef = React.useRef(book);
  const loadDocumentRef = React.useRef(loadDocument);
  React.useEffect(() => {
    bookRef.current = book;
    loadDocumentRef.current = loadDocument;
  }, [book, loadDocument]);
  const [loaded, setLoaded] = React.useState<{
    counts: ReadonlyMap<string, number>;
    missing: ReadonlySet<string>;
  }>({ counts: EMPTY_COUNTS, missing: EMPTY_MISSING });
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    const currentBook = book ?? bookRef.current;
    const loader = loadDocument ?? loadDocumentRef.current;
    if (!hasBook || !hasLoader || loader === undefined || currentBook === null) {
      setLoaded({ counts: EMPTY_COUNTS, missing: EMPTY_MISSING });
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const targetEntries = currentBook.documents.filter(
      (entry) => !(useLiveActive && activeDocumentId !== null && entry.id === activeDocumentId),
    );
    void (async (): Promise<void> => {
      const counts = new Map<string, number>();
      const missing = new Set<string>();
      await Promise.all(
        targetEntries.map(async (entry): Promise<void> => {
          try {
            const doc = await loader(entry.id);
            if (doc === null) {
              missing.add(entry.id);
              return;
            }
            counts.set(entry.id, doc.pages?.length ?? 0);
          } catch {
            missing.add(entry.id);
          }
        }),
      );
      if (cancelled) return;
      setLoaded({ counts, missing });
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [hasBook, hasLoader, documentKey, activeDocumentId, useLiveActive, revision]);

  const pageCounts = React.useMemo((): ReadonlyMap<string, number> => {
    if (!useLiveActive || activeDocumentId === null || activePageData === undefined) {
      return loaded.counts;
    }
    const merged = new Map(loaded.counts);
    merged.set(activeDocumentId, activePageData.pages?.length ?? 0);
    return merged;
  }, [loaded.counts, useLiveActive, activeDocumentId, activePageData]);

  return { pageCounts, missingDocumentIds: loaded.missing, loading };
};
