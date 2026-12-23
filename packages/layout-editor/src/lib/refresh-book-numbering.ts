import { isPlainEqual } from '@publix/core';
import {
  cloneListCounterState,
  ColorRegistryEngineImpl,
  DocumentEngine,
  FontLoaderEngineImpl,
  PageEngine,
  resolveBookNumbering,
  type BookData,
  type BookDocumentEntry,
  type BookDocumentRuntimeContext,
  type DocumentData,
  type ListCounterState,
} from 'layout-element/react';
import type { BookContextValue, BookDocumentVersionRef } from '../contexts';
import { loadBookDocsMap } from './book-io';
import {
  hasDocumentNoteActivity,
  type BookNoteSeedSession,
} from '../hooks/use-book-runtime-context';

/** 수동 번호 갱신 스코프 (InDesign Book Update Numbering 3종 대응). */
export type RefreshBookNumberingScope = 'all' | 'page-section' | 'chapter-paragraph';

/** 오케스트레이터가 소비하는 북 컨텍스트 부분집합. */
export type RefreshBookNumberingContext = {
  adapter: BookContextValue['adapter'];
  activeDocumentId: string | null;
  getActiveDocumentData?: BookContextValue['getActiveDocumentData'];
  saveBook: BookContextValue['saveBook'];
  notifyChanged: () => void;
  notifyNumberingChanged: () => void;
  getActiveNamedListStates?: () => ReadonlyMap<string, ListCounterState> | undefined;
  getActiveNoteSeeds?: () => BookNoteSeedSession | undefined;
};

/** 수동 번호 갱신 결과 보고. */
export type RefreshBookNumberingResult = {
  scope: RefreshBookNumberingScope;
  updatedDocumentIds: string[];
  missingDocumentIds: string[];
};

type NumberingDocumentResult = ReturnType<typeof resolveBookNumbering>['documents'][number];

/**
 * Map engine numbering output to the cached page-range summary stored on a book entry.
 *
 * @param result - Engine numbering result for one document.
 * @returns Cached page range with labels, page count, chapter label and blank-page flag.
 * @throws This function does not throw.
 */
const toCachedPageRange = (
  result: NumberingDocumentResult,
): NonNullable<BookDocumentEntry['cachedPageRange']> => {
  const labels = result.formattedPageNumbers;
  const start = labels[0] ?? '';
  const end = labels[labels.length - 1] ?? start;
  return {
    startPageLabel: start,
    endPageLabel: end,
    pageCount: result.effectivePageNumbers.length,
    chapterLabel: result.formattedChapterNumber,
    ...(result.trailingBlankPages === 1 && { blankPageInserted: true }),
  };
};

/**
 * Clone named-list counter states into a plain JSON record.
 *
 * @param states - Named-list final counter states.
 * @returns Plain record of cloned counter states.
 * @throws This function does not throw.
 */
const toSeedRecord = (
  states: ReadonlyMap<string, ListCounterState>,
): Record<string, ListCounterState> => {
  const record: Record<string, ListCounterState> = {};
  for (const [name, state] of states) {
    record[name] = cloneListCounterState(state);
  }
  return record;
};

/**
 * Compute final named-list and note seeds for one document via the layout engine.
 *
 * @param doc - Document data to evaluate.
 * @param numberingResult - Engine numbering output for this document (when available).
 * @param pageCountText - Formatted page count text matching book numbering options.
 * @param incomingListSeeds - Incoming named-list counter seeds from earlier documents.
 * @param incomingNoteSeeds - Incoming footnote/endnote next-number seeds.
 * @returns Final named-list seeds map and note seeds after this document.
 * @throws This function does not throw.
 */
const computeDocumentSeeds = (
  doc: DocumentData,
  numberingResult: NumberingDocumentResult | undefined,
  pageCountText: string,
  incomingListSeeds: ReadonlyMap<string, ListCounterState> | undefined,
  incomingNoteSeeds: BookNoteSeedSession | undefined,
): { listSeeds: ReadonlyMap<string, ListCounterState>; noteSeeds: { footnote: number; endnote: number } } => {
  const fontLoader = FontLoaderEngineImpl.create();
  const colorRegistry = ColorRegistryEngineImpl.create();
  const engine = DocumentEngine.create(doc, fontLoader, colorRegistry);
  const pageEngines = (doc.pages ?? []).map((page) => {
    const pageEngine = PageEngine.create(page, fontLoader, colorRegistry);
    pageEngine.layout(page.children ?? []);
    return pageEngine;
  });
  engine.adoptPageEngines(pageEngines);
  const runtimeContext: BookDocumentRuntimeContext = {
    documentId: doc.id ?? '',
    formattedPageNumbers: numberingResult?.formattedPageNumbers ?? [],
    effectivePageNumbers: numberingResult?.effectivePageNumbers ?? [],
    pageCountText,
    chapterNumberText: numberingResult?.formattedChapterNumber ?? '1',
    ...(incomingListSeeds !== undefined &&
      incomingListSeeds.size > 0 && { initialNamedListSeeds: incomingListSeeds }),
    ...(incomingNoteSeeds !== undefined &&
      (incomingNoteSeeds.footnote !== undefined || incomingNoteSeeds.endnote !== undefined) && {
        initialNoteSeeds: incomingNoteSeeds,
      }),
  };
  engine.setBookContext(runtimeContext);
  return { listSeeds: engine.getFinalNamedListStates(), noteSeeds: engine.getFinalNoteSeeds() };
};

/**
 * 북의 파생 번호 캐시를 스코프별로 재계산해 영속화한다.
 *
 * 번호 계산은 `resolveBookNumbering`(엔진 단일 소스), 명명 목록/각주 시드 계산은
 * 엔진 `DocumentEngine`을 재사용한다. `page-section`/`all`은 `cachedPageRange`를,
 * `chapter-paragraph`/`all`은 `cachedListSeeds`·`cachedNoteSeeds`를 갱신한다.
 *
 * 마킹: 실제로 읽은 문서만 읽은 버전과 함께 `markDocumentsRefreshed`로 전달한다
 * (값 diff와 무관). 누락 문서와 편집 불가 발행본은 제외한다.
 *
 * @param book - 현재 북 매니페스트
 * @param ctx - 어댑터·활성 문서 라이브 상태·통지 콜백
 * @param scope - 갱신 스코프
 * @returns 갱신된 문서 ID·누락 문서 ID 보고
 * @throws {Error} 문서 저장 실패 시 전파
 *
 * @example
 * ```ts
 * await refreshBookNumbering(book, ctx, 'page-section');
 * ```
 */
export const refreshBookNumbering = async (
  book: BookData,
  ctx: RefreshBookNumberingContext,
  scope: RefreshBookNumberingScope,
): Promise<RefreshBookNumberingResult> => {
  const loadedVersions: BookDocumentVersionRef[] = [];
  const { docsById, missingIds } = await loadBookDocsMap(
    book,
    {
      adapter: ctx.adapter,
      activeDocumentId: ctx.activeDocumentId,
      ...(ctx.getActiveDocumentData !== undefined && {
        getActiveDocumentData: ctx.getActiveDocumentData,
      }),
    },
    {
      onDocumentLoaded: (documentId) => {
        const version = ctx.adapter.getDocumentVersion?.(documentId);
        if (version !== undefined) loadedVersions.push({ documentId, version });
      },
    },
  );
  const numbering = resolveBookNumbering(book, docsById);
  const updatePageSection = scope === 'page-section' || scope === 'all';
  const updateChapterParagraph = scope === 'chapter-paragraph' || scope === 'all';
  const updatedDocumentIds: string[] = [];

  let incomingListSeeds: ReadonlyMap<string, ListCounterState> | undefined;
  let incomingNoteSeeds: BookNoteSeedSession | undefined;

  const documents: BookDocumentEntry[] = book.documents.map((entry) => {
    const result = numbering.documents.find((doc) => doc.documentId === entry.id);
    let nextEntry: BookDocumentEntry = entry;

    if (updatePageSection && result !== undefined) {
      const cachedPageRange = toCachedPageRange(result);
      nextEntry = { ...nextEntry, cachedPageRange };
    }

    if (updateChapterParagraph) {
      const doc = docsById.get(entry.id);
      if (doc !== undefined) {
        const isActive = entry.id === ctx.activeDocumentId;
        const liveListSeeds = isActive ? ctx.getActiveNamedListStates?.() : undefined;
        const liveNoteSeeds = isActive ? ctx.getActiveNoteSeeds?.() : undefined;
        const pageCountText =
          (book.numberingOptions?.pageCountScope ?? 'book') === 'document'
            ? String(doc.pages?.length ?? 0)
            : String(numbering.totalContentPages);
        const hasCompleteLiveSeeds =
          isActive &&
          liveListSeeds !== undefined &&
          liveNoteSeeds?.footnote !== undefined &&
          liveNoteSeeds?.endnote !== undefined;
        const computed = hasCompleteLiveSeeds
          ? undefined
          : computeDocumentSeeds(
              doc,
              result,
              pageCountText,
              incomingListSeeds,
              incomingNoteSeeds,
            );
        const listSeeds = liveListSeeds ?? computed?.listSeeds ?? new Map();
        const noteSeeds =
          liveNoteSeeds !== undefined
            ? {
                footnote: liveNoteSeeds.footnote ?? computed?.noteSeeds.footnote ?? 1,
                endnote: liveNoteSeeds.endnote ?? computed?.noteSeeds.endnote ?? 1,
              }
            : (computed?.noteSeeds ?? { footnote: 1, endnote: 1 });
        const hasNoteActivity = hasDocumentNoteActivity(
          doc,
          incomingNoteSeeds,
          entry.cachedNoteSeeds,
        );
        const listRecord = toSeedRecord(listSeeds);
        const { cachedListSeeds: _oldList, cachedNoteSeeds: _oldNote, ...rest } = nextEntry;
        nextEntry = {
          ...rest,
          ...(Object.keys(listRecord).length > 0 && { cachedListSeeds: listRecord }),
          ...(hasNoteActivity && {
            cachedNoteSeeds: { footnote: noteSeeds.footnote, endnote: noteSeeds.endnote },
          }),
        };
        incomingListSeeds = listSeeds;
        incomingNoteSeeds = hasNoteActivity
          ? { footnote: noteSeeds.footnote, endnote: noteSeeds.endnote }
          : undefined;
      }
    }

    if (!isPlainEqual(nextEntry, entry)) updatedDocumentIds.push(entry.id);
    return nextEntry;
  });

  if (updatedDocumentIds.length > 0) {
    await ctx.saveBook({ ...book, documents });
  }
  // 무재배번 편집(캐시값 동일 → saveBook 생략) 시에도 배지가 풀리도록 읽은 문서를 마킹한다.
  // 편집할 수 없는 발행본에서는 서버가 거부하므로 건너뛴다.
  try {
    if (loadedVersions.length > 0 && ctx.adapter.canEditDocuments !== false) {
      await ctx.adapter.markDocumentsRefreshed?.(loadedVersions);
    }
  } finally {
    // 마킹이 실패해도 캐시는 이미 저장됐으므로 화면 번호는 갱신한다.
    ctx.notifyNumberingChanged();
    ctx.notifyChanged();
  }

  return { scope, updatedDocumentIds, missingDocumentIds: missingIds };
};
