import * as React from 'react';
import {
  resolveBookNumbering,
  type BookData,
  type BookDocumentRuntimeContext,
  type DocumentData,
  type ListCounterState,
  type PageData,
} from 'layout-element/react';
import { useBookContext } from '../contexts';

/** `computeBookRuntimeContext`에 주입하는 선택 컨텍스트 옵션. */
export type BookRuntimeContextOptions = {
  /** 문서 ID → 실제 페이지 수. 있으면 `cachedPageRange`·활성 라이브 페이지보다 우선한다(스냅샷 모드). */
  pageCounts?: ReadonlyMap<string, number>;
  /** 앞선 북 문서들의 `continueAcrossBook` 명명 목록 최종 카운터 상태 */
  initialNamedListSeeds?: ReadonlyMap<string, ListCounterState>;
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
  return {
    documentId: activeDocumentId,
    formattedPageNumbers: result.formattedPageNumbers,
    effectivePageNumbers: result.effectivePageNumbers,
    pageCountText: pageCountScope === 'document' ? String(activeCount) : String(numbering.totalContentPages),
    chapterNumberText: result.formattedChapterNumber,
    ...(seeds !== undefined && seeds.size > 0 && { initialNamedListSeeds: seeds }),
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
  return React.useMemo(
    () =>
      computeBookRuntimeContext(book, activeDocumentId, pageData, {
        ...(pageCounts !== undefined && { pageCounts }),
        ...(initialNamedListSeeds !== undefined && { initialNamedListSeeds }),
      }),
    [book, activeDocumentId, pageData, pageCounts, initialNamedListSeeds],
  );
};
