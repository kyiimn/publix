import * as React from 'react';
import {
  areListCounterSeedMapsEqual,
  cloneListCounterState,
  resolveBookNumbering,
  type BookData,
  type BookDocumentEntry,
  type BookDocumentRuntimeContext,
  type DocumentData,
  type ListCounterState,
  type PageData,
} from 'layout-element/react';
import { useBookContext } from '../contexts';

/** 세션 동안 누적된 문서별 continueAcrossBook 명명 목록 최종 상태 캐시. */
export type BookListSeedSessionCache = ReadonlyMap<
  string,
  ReadonlyMap<string, ListCounterState>
>;

/**
 * 활성 문서의 초기 명명 목록 시드를 조립한다.
 *
 * 활성 문서 이전 엔트리의 영속 `cachedListSeeds`를 먼저 병합하고, 같은 문서의
 * 세션 라이브 캐시가 있으면 최신 상태로 덮어쓴다.
 *
 * @param book - 북 매니페스트 (없으면 undefined)
 * @param activeDocumentId - 활성 문서 ID (없으면 undefined)
 * @param sessionSeeds - 세션 라이브 시드 캐시
 * @returns 활성 문서에 주입할 초기 시드 맵 (시드 없으면 undefined)
 * @throws 없음
 */
export const resolveInitialNamedListSeeds = (
  book: BookData | null,
  activeDocumentId: string | null,
  sessionSeeds: BookListSeedSessionCache,
): ReadonlyMap<string, ListCounterState> | undefined => {
  if (book === null || activeDocumentId === null) return undefined;
  const merged = new Map<string, ListCounterState>();
  for (const entry of book.documents) {
    if (entry.id === activeDocumentId) break;
    if (entry.cachedListSeeds !== undefined) {
      for (const [name, state] of Object.entries(entry.cachedListSeeds)) {
        merged.set(name, cloneListCounterState(state));
      }
    }
    const live = sessionSeeds.get(entry.id);
    if (live !== undefined) {
      for (const [name, state] of live) {
        merged.set(name, cloneListCounterState(state));
      }
    }
  }
  return merged.size > 0 ? merged : undefined;
};

/**
 * 활성 문서 엔트리에 최종 명명 목록 시드를 기록한 새 북 매니페스트를 만든다.
 *
 * 영속 시드와 동일하면 `null`을 반환해 불필요한 저장을 막는다. 시드가 비면
 * `cachedListSeeds`를 제거한다(omit-when-empty).
 *
 * @param book - 현재 북 매니페스트
 * @param activeDocumentId - 활성 문서 ID
 * @param states - 활성 문서의 최종 명명 목록 상태
 * @returns 갱신된 북 매니페스트, 변경 없으면 `null`
 * @throws 없음
 */
export const withActiveDocumentListSeeds = (
  book: BookData,
  activeDocumentId: string,
  states: ReadonlyMap<string, ListCounterState>,
): BookData | null => {
  const index = book.documents.findIndex((entry) => entry.id === activeDocumentId);
  const entry = index === -1 ? undefined : book.documents[index];
  if (entry === undefined) return null;
  const persisted =
    entry.cachedListSeeds === undefined
      ? undefined
      : new Map(Object.entries(entry.cachedListSeeds));
  if (areListCounterSeedMapsEqual(persisted, states)) return null;
  const nextRecord: Record<string, ListCounterState> = {};
  for (const [name, state] of states) {
    nextRecord[name] = cloneListCounterState(state);
  }
  const { cachedListSeeds: _old, ...rest } = entry;
  const nextEntry: BookDocumentEntry = {
    ...rest,
    ...(Object.keys(nextRecord).length > 0 && { cachedListSeeds: nextRecord }),
  };
  return {
    ...book,
    documents: book.documents.map((doc, i) => (i === index ? nextEntry : doc)),
  };
};

/** 각주/미주 북 연속 다음 번호 시드. */
export type BookNoteSeedSession = Readonly<{ footnote?: number; endnote?: number }>;

/**
 * Determine whether a document carries footnote/endnote activity that requires
 * propagating or persisting `cachedNoteSeeds`.
 *
 * @param doc - Document data (or page data slice with optional footnotes/endnotes).
 * @param incomingNoteSeeds - Incoming seeds from earlier book documents.
 * @param existingEntrySeeds - Existing persisted seeds on the book entry.
 * @returns `true` when note seeds should be persisted/propagated.
 * @throws This function does not throw.
 */
export const hasDocumentNoteActivity = (
  doc: Pick<DocumentData, 'footnotes' | 'endnotes'>,
  incomingNoteSeeds: BookNoteSeedSession | undefined,
  existingEntrySeeds: BookNoteSeedSession | undefined,
): boolean =>
  (doc.footnotes?.length ?? 0) > 0 ||
  (doc.endnotes?.length ?? 0) > 0 ||
  incomingNoteSeeds !== undefined ||
  existingEntrySeeds !== undefined;

/** `computeBookRuntimeContext`에 주입하는 선택 컨텍스트 옵션. */
export type BookRuntimeContextOptions = {
  /** 문서 ID → 실제 페이지 수. 있으면 `cachedPageRange`·활성 라이브 페이지보다 우선한다(스냅샷 모드). */
  pageCounts?: ReadonlyMap<string, number>;
  /** 앞선 북 문서들의 `continueAcrossBook` 명명 목록 최종 카운터 상태 */
  initialNamedListSeeds?: ReadonlyMap<string, ListCounterState>;
  /** 앞선 북 문서들의 `continueAcrossBook` 각주/미주 다음 번호 시드 */
  initialNoteSeeds?: BookNoteSeedSession;
};

/**
 * 활성 문서의 초기 각주/미주 시드를 조립한다.
 *
 * 활성 문서 이전 엔트리의 영속 `cachedNoteSeeds`를 먼저 병합하고, 같은 문서의
 * 세션 라이브 시드가 있으면 최신 값으로 덮어쓴다.
 *
 * @param book - 북 매니페스트 (없으면 undefined)
 * @param activeDocumentId - 활성 문서 ID (없으면 undefined)
 * @param sessionSeeds - 세션 라이브 각주/미주 시드 캐시
 * @returns 활성 문서에 주입할 각주/미주 시드 (없으면 undefined)
 * @throws 없음
 */
export const resolveInitialNoteSeeds = (
  book: BookData | null,
  activeDocumentId: string | null,
  sessionSeeds: ReadonlyMap<string, BookNoteSeedSession>,
): BookNoteSeedSession | undefined => {
  if (book === null || activeDocumentId === null) return undefined;
  let footnote: number | undefined;
  let endnote: number | undefined;
  for (const entry of book.documents) {
    if (entry.id === activeDocumentId) break;
    const persisted = entry.cachedNoteSeeds;
    if (persisted?.footnote !== undefined) footnote = persisted.footnote;
    if (persisted?.endnote !== undefined) endnote = persisted.endnote;
    const live = sessionSeeds.get(entry.id);
    if (live?.footnote !== undefined) footnote = live.footnote;
    if (live?.endnote !== undefined) endnote = live.endnote;
  }
  if (footnote === undefined && endnote === undefined) return undefined;
  return {
    ...(footnote !== undefined && { footnote }),
    ...(endnote !== undefined && { endnote }),
  };
};

/**
 * 활성 문서 엔트리에 최종 각주/미주 시드를 기록한 새 북 매니페스트를 만든다.
 *
 * 영속 시드와 동일하면 `null`을 반환한다. 시드가 없으면 `cachedNoteSeeds`를 제거한다.
 *
 * @param book - 현재 북 매니페스트
 * @param activeDocumentId - 활성 문서 ID
 * @param noteSeeds - 활성 문서의 최종 각주/미주 다음 번호 시드 (없으면 필드 제거)
 * @returns 갱신된 북 매니페스트, 변경 없으면 `null`
 * @throws 없음
 */
export const withActiveDocumentNoteSeeds = (
  book: BookData,
  activeDocumentId: string,
  noteSeeds: BookNoteSeedSession | undefined,
): BookData | null => {
  const index = book.documents.findIndex((entry) => entry.id === activeDocumentId);
  const entry = index === -1 ? undefined : book.documents[index];
  if (entry === undefined) return null;
  const persisted = entry.cachedNoteSeeds;
  const sameFootnote = persisted?.footnote === noteSeeds?.footnote;
  const sameEndnote = persisted?.endnote === noteSeeds?.endnote;
  if (sameFootnote && sameEndnote) return null;
  const { cachedNoteSeeds: _old, ...rest } = entry;
  const nextSeeds: BookNoteSeedSession = {
    ...(noteSeeds?.footnote !== undefined && { footnote: noteSeeds.footnote }),
    ...(noteSeeds?.endnote !== undefined && { endnote: noteSeeds.endnote }),
  };
  const nextEntry: BookDocumentEntry = {
    ...rest,
    ...((nextSeeds.footnote !== undefined || nextSeeds.endnote !== undefined) && {
      cachedNoteSeeds: nextSeeds,
    }),
  };
  return {
    ...book,
    documents: book.documents.map((doc, i) => (i === index ? nextEntry : doc)),
  };
};

/**
 * 북 매니페스트와 문서별 페이지 수로 `resolveBookNumbering` 입력 맵을 구성한다.
 *
 * 우선순위: `pageCounts`(스냅샷·실제 로드) → 활성 문서 라이브 `pageData` → `cachedPageRange.pageCount`.
 *
 * @param book - 북 매니페스트
 * @param activeDocumentId - 라이브 페이지 데이터를 가진 문서 ID (선택)
 * @param pageData - 활성 문서의 라이브 데이터 (선택)
 * @param pageCounts - 문서 ID → 실제 페이지 수 (선택)
 * @returns 문서 ID → `{ pages }` 맵
 * @throws 없음
 */
export const buildBookNumberingDocs = (
  book: BookData,
  activeDocumentId?: string | null,
  pageData?: DocumentData,
  pageCounts?: ReadonlyMap<string, number>,
): Map<string, Pick<DocumentData, 'pages'>> => {
  const docsById = new Map<string, Pick<DocumentData, 'pages'>>();
  for (const entry of book.documents) {
    const counted = pageCounts?.get(entry.id);
    if (counted !== undefined) {
      const pages = Array.from({ length: counted }, (_, i) => ({
        id: `${entry.id}-counted-${i}`,
      })) as unknown as PageData[];
      docsById.set(entry.id, { pages });
      continue;
    }
    if (
      activeDocumentId !== undefined &&
      activeDocumentId !== null &&
      entry.id === activeDocumentId &&
      pageData !== undefined
    ) {
      docsById.set(entry.id, { pages: pageData.pages ?? [] });
      continue;
    }
    const count = entry.cachedPageRange?.pageCount ?? 0;
    const pages = Array.from({ length: count }, (_, i) => ({
      id: `${entry.id}-cached-${i}`,
    })) as unknown as PageData[];
    docsById.set(entry.id, { pages });
  }
  return docsById;
};

/**
 * 현재 열린 문서의 `BookDocumentRuntimeContext`를 순수 계산한다.
 *
 * 활성 문서는 `pageCounts`(있으면 우선) 또는 라이브 `pageData`의 페이지 수를, 나머지 문서는
 * `pageCounts` → `cachedPageRange.pageCount` 순으로 사용해 `resolveBookNumbering`을 산출한다.
 *
 * @param book - 북 매니페스트
 * @param activeDocumentId - 현재 열린 문서 ID
 * @param pageData - 현재 열린 문서 데이터
 * @param options - 페이지 수 맵·명명 목록 시드 (선택)
 * @returns 활성 문서의 런타임 컨텍스트 (북/문서 없으면 undefined)
 * @throws 없음
 */
export const computeBookRuntimeContext = (
  book: BookData | null,
  activeDocumentId: string | null,
  pageData: DocumentData | undefined,
  options: BookRuntimeContextOptions = {},
): BookDocumentRuntimeContext | undefined => {
  if (book === null || activeDocumentId === null) return undefined;
  const entry = book.documents.find((doc) => doc.id === activeDocumentId);
  if (entry === undefined) return undefined;
  const docsById = buildBookNumberingDocs(book, activeDocumentId, pageData, options.pageCounts);
  const numbering = resolveBookNumbering(book, docsById);
  const result = numbering.documents.find((doc) => doc.documentId === activeDocumentId);
  if (result === undefined) return undefined;
  const pageCountScope = book.numberingOptions?.pageCountScope ?? 'book';
  const activeCount = options.pageCounts?.get(activeDocumentId) ?? pageData?.pages?.length ?? 0;
  const seeds = options.initialNamedListSeeds;
  const noteSeeds = options.initialNoteSeeds;
  const hasNoteSeeds =
    noteSeeds !== undefined &&
    (noteSeeds.footnote !== undefined || noteSeeds.endnote !== undefined);
  return {
    documentId: activeDocumentId,
    formattedPageNumbers: result.formattedPageNumbers,
    effectivePageNumbers: result.effectivePageNumbers,
    pageCountText: pageCountScope === 'document' ? String(activeCount) : String(numbering.totalContentPages),
    chapterNumberText: result.formattedChapterNumber,
    ...(seeds !== undefined && seeds.size > 0 && { initialNamedListSeeds: seeds }),
    ...(hasNoteSeeds && { initialNoteSeeds: noteSeeds }),
  };
};

/**
 * 북 컨텍스트에서 현재 열린 문서의 `BookDocumentRuntimeContext`를 계산한다.
 *
 * @param pageData - 현재 열린 문서 데이터 (선택)
 * @param options - 페이지 수 맵·명명 목록 시드 (선택)
 * @returns 런타임 컨텍스트 (북 컨텍스트 없으면 undefined)
 * @throws 없음
 */
export const useBookRuntimeContext = (
  pageData?: DocumentData,
  options?: BookRuntimeContextOptions,
): BookDocumentRuntimeContext | undefined => {
  const ctx = useBookContext();
  const book = ctx?.book ?? null;
  const activeDocumentId = ctx?.activeDocumentId ?? null;
  const pageCounts = options?.pageCounts;
  const initialNamedListSeeds = options?.initialNamedListSeeds;
  const initialNoteSeeds = options?.initialNoteSeeds;
  return React.useMemo(
    () =>
      computeBookRuntimeContext(book, activeDocumentId, pageData, {
        ...(pageCounts !== undefined && { pageCounts }),
        ...(initialNamedListSeeds !== undefined && { initialNamedListSeeds }),
        ...(initialNoteSeeds !== undefined && { initialNoteSeeds }),
      }),
    [book, activeDocumentId, pageData, pageCounts, initialNamedListSeeds, initialNoteSeeds],
  );
};
