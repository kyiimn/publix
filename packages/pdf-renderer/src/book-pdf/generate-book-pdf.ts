/**
 * 북 통합 PDF 생성기.
 *
 * `BookDataSourceAdapter`(DB 또는 로컬 `.pubxbook`)와 `PdfResourceProvider`를
 * 주입받아 북 전체 문서를 문서 순서대로 스트리밍 추출한 뒤, 단일 `renderPdf`
 * 호출로 하나의 CMYK PDF(**단일 /Catalog — 통합 /Outlines + 문서 간 /Link /GoTo**)
 * 를 생성한다.
 *
 * @file packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts
 */

import { createLogger, getTempDir, validateSwatchGraph } from '@publix/core';
import type { InkManagerConfig } from '@publix/core';
import { stat } from 'node:fs/promises';
import {
  normalizeBookData,
  pageSpreadRowOf,
  resolveBookNumbering,
  type BookCrossRefContext,
  type BookCrossRefDocEntry,
  type BookDocumentRuntimeContext,
  type DocumentData,
} from 'layout-element/engine';
import type { BookDataSourceAdapter, PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import type { ExtractPostDataOptions } from '../document-pdf/extract-post-data.js';
import { extractPostData, type ExtractedSpreadRecord, type PagePostData } from '../document-pdf/extract-post-data.js';
import { inlineImages } from '../document-pdf/inline-images.js';
import type { PrintMarksOptions } from '../document-pdf/print-marks.js';
import type { PdfLinkAnnotationSpec, PdfOutlineNodeSpec } from '../document-pdf/render-pdf.js';
import { collectPagePostDataArrays, renderPdf } from '../document-pdf/render-pdf.js';
import { resolveColorSet } from '../document-pdf/resolve-color-set.js';
import { parseRenderChunkPages } from '../document-pdf/utils.js';
import { collectPlacedArtworks, mergeInkManagers, resolveInkPlan, runWithIccProfilePath } from '../document-pdf/ink-plan/index.js';
import type { ColorSet, FontEntry, RealImageInfo } from '../document-pdf/types.js';
import type { Pdfx4Options } from '../document-pdf/pdfx4/types.js';
import type { Pdfx1aOptions } from '../document-pdf/pdfx1a/types.js';
import {
  buildBookPdfOffsetTable,
  remapBookPdfLinkAnnotations,
  remapBookPdfOutlines,
  resolveDocumentRecordMode,
} from './book-pdf-offsets.js';
import type { BookPdfOffsetTable } from './book-pdf-offsets.js';
import {
  advanceExpectedNextNumber,
  appendBlankPageToSpreadRecord,
  applyGlobalPageNumbers,
  canMergeIntoOpenRow,
  cloneDocumentForExtraction,
  createBlankSpreadRecord,
  createSpreadRowCursor,
  docHasUniformWidth,
  mergeSpreadRecords,
  resetOpenSpreadRow,
  resolveBookBlankBleed,
  shouldFlushCarryBeforeDocument,
} from './spread-row-plan.js';

const logger = createLogger('BookPdf');
const PERCENT_SCALE = 100;

/**
 * Progress snapshot reported by {@link generateBookPdf}.
 *
 * @property completedDocs - Number of documents processed so far.
 * @property totalDocs - Total number of documents scheduled to render.
 * @property percent - Integer completion percentage (`0`..`100`).
 */
export type BookPdfProgress = {
  completedDocs: number;
  totalDocs: number;
  percent: number;
};

/**
 * Input bundle for {@link generateBookPdf}.
 *
 * @property dataSource - Book manifest and document loader adapter.
 * @property resourceProvider - Shared font, color, and image resource provider.
 * @property printMarks - Optional crop/bleed mark rendering options.
 * @property pdfx - Optional PDF/X-4 output options (omitted keeps CMYK press PDF behaviour).
 * @property pdfx1a - Optional PDF/X-1a:2001 output options (mutually exclusive with `pdfx`).
 * @property outputMode - Optional override for page vs. spread output mode.
 * @property documentUids - Optional subset of book document UIDs to render (book folio numbering preserved).
 * @property onProgress - Optional callback invoked as each document completes.
 * @property inkManager - Book-level Ink Manager override, applied over per-document configs (optional).
 * @property enableExternalArtworkSpots - Enable placed-artwork spot preservation (DTP only; optional).
 */
export type GenerateBookPdfInput = {
  dataSource: BookDataSourceAdapter;
  resourceProvider: PdfResourceProvider;
  printMarks?: PrintMarksOptions;
  pdfx?: Pdfx4Options;
  pdfx1a?: Pdfx1aOptions;
  outputMode?: 'pages' | 'spreads';
  /** Optional subset of book document UIDs to render (book folio numbering preserved). */
  documentUids?: readonly string[];
  onProgress?: (progress: BookPdfProgress) => void;
  inkManager?: InkManagerConfig;
  enableExternalArtworkSpots?: boolean;
};

/**
 * Recursively drop outline nodes whose target document is outside the render subset.
 *
 * @param nodes - Outline nodes in document-local indexing.
 * @param sourceDocumentId - Owning document ID for nodes without an explicit `documentId`.
 * @param isRendered - Predicate telling whether a document ID is part of the subset.
 * @returns Filtered outline nodes.
 * @throws This function does not throw.
 */
const filterOutlinesForSubset = (
  nodes: readonly PdfOutlineNodeSpec[],
  sourceDocumentId: string,
  isRendered: (documentId: string) => boolean,
): PdfOutlineNodeSpec[] => {
  const out: PdfOutlineNodeSpec[] = [];
  for (const node of nodes) {
    const targetDocumentId = node.documentId ?? sourceDocumentId;
    const children =
      node.children !== undefined
        ? filterOutlinesForSubset(node.children, sourceDocumentId, isRendered)
        : undefined;
    if (!isRendered(targetDocumentId)) {
      if (children !== undefined) out.push(...children);
      continue;
    }
    out.push({
      ...node,
      ...(children !== undefined && { children }),
    });
  }
  return out;
};

/**
 * Result of a successful {@link generateBookPdf} run.
 *
 * @property pdfPath - Absolute path of the generated book PDF on disk.
 * @property totalPdfPages - Total number of physical PDF pages (including trailing blanks).
 * @property bytes - File size of the generated PDF in bytes.
 */
export type GenerateBookPdfResult = {
  pdfPath: string;
  totalPdfPages: number;
  bytes: number;
};

/**
 * Builds the cross-reference lookup map across all loaded book documents.
 *
 * @param docsById - Loaded `DocumentData` keyed by document ID.
 * @param numbering - Global book numbering resolved by `resolveBookNumbering`.
 * @returns Map of document ID to cross-reference runtime entry.
 * @throws This function does not throw.
 */
const buildCrossRefEntries = (
  docsById: ReadonlyMap<string, DocumentData>,
  numbering: ReturnType<typeof resolveBookNumbering>,
): Map<string, BookCrossRefDocEntry> => {
  const entries = new Map<string, BookCrossRefDocEntry>();
  for (let i = 0; i < numbering.documents.length; i++) {
    const result = numbering.documents[i];
    if (result === undefined) continue;
    const doc = docsById.get(result.documentId);
    if (doc === undefined) continue;
    entries.set(result.documentId, {
      documentId: result.documentId,
      documentIndex: result.documentIndex,
      doc,
      formattedPageNumbers: result.formattedPageNumbers,
      effectivePageNumbers: result.effectivePageNumbers,
      effectiveSections: result.effectiveSections,
      formattedChapterNumber: result.formattedChapterNumber,
    });
  }
  return entries;
};

/**
 * 북 전체 문서를 하나의 CMYK PDF로 스트리밍 렌더링한다.
 *
 * 1. 경량 메타 패스: 북 매니페스트 로드 → 문서 메타 로드 → `resolveBookNumbering`
 * 2. 순차 문서 추출 패스: 문서 1건씩 `extractPostData` → 페이지 yield →
 *    `trailingBlankPages === 1`이면 빈 페이지 1장 배치(spreads 모드는 전역 홀짝
 *    슬롯으로 인접 행에 병합) → `finalNamedListStates`를 다음 문서
 *    `initialNamedListSeeds`로 승계 → 진행률 콜백
 * 3. 링크·아웃라인 글로벌 리매핑 후 단일 `renderPdf` 호출
 *
 * @param input - 데이터 소스·리소스 공급자·출력 옵션
 * @returns 최종 PDF 경로·물리 페이지 수·바이트 크기
 * @throws {Error} 문서 로드·추출·렌더 중 실패 시 전파
 * @example
 * ```ts
 * const result = await generateBookPdf({
 *   dataSource: dbBookDataSourceAdapter,
 *   resourceProvider: dtpProvider,
 * });
 * result.totalPdfPages; // 자동 빈 페이지 포함 물리 페이지 수
 * ```
 */
export const generateBookPdf = async (
  input: GenerateBookPdfInput,
): Promise<GenerateBookPdfResult> => {
  if (input.pdfx !== undefined && input.pdfx1a !== undefined) {
    throw new Error('Cannot specify both pdfx and pdfx1a options');
  }
  const { dataSource, resourceProvider } = input;

  const rawBook = await dataSource.loadBook();
  const book = normalizeBookData(rawBook);

  // 전 문서 본문을 상주 보유하는 것은 북 간 상호참조 해석(설계 §3.5)의 전제다 —
  // `evaluateCrossReference`가 타 문서의 문단/앵커 텍스트를 읽어야 하므로 대상
  // `DocumentData`를 종료까지 유지한다. 무거운 `DocumentEngine`은 `extractPostData`
  // 내부에서 문서 1건씩 생성·해제되어 "동시 생존 DocumentEngine = 1개" 불변식은 유지된다.
  const docsById = new Map<string, DocumentData>();
  for (const entry of book.documents) {
    const doc = await dataSource.loadDocument(entry);
    if (doc !== null) docsById.set(entry.id, doc);
  }

  const numbering = resolveBookNumbering(book, docsById);
  const subsetIds =
    input.documentUids === undefined ? null : new Set<string>(input.documentUids);
  const isRendered = (documentId: string): boolean =>
    subsetIds === null || subsetIds.has(documentId);
  const offsetDocsById = new Map<string, DocumentData>();
  for (const [documentId, doc] of docsById) {
    if (isRendered(documentId)) offsetDocsById.set(documentId, doc);
  }
  const offsets: BookPdfOffsetTable = buildBookPdfOffsetTable(
    numbering,
    offsetDocsById,
    input.outputMode,
  );
  const crossRefEntries = buildCrossRefEntries(docsById, numbering);

  const fonts: FontEntry[] = await resourceProvider.loadFonts();
  let cachedColors: ColorSet | null = null;
  /**
   * Lazily loads and caches the shared color set from the resource provider.
   *
   * @returns Cached or newly loaded `ColorSet`.
   * @throws Propagates errors thrown by `resourceProvider.loadColors`.
   */
  const loadColors = async (): Promise<ColorSet> => {
    if (cachedColors === null) cachedColors = await resourceProvider.loadColors();
    return cachedColors;
  };

  const realImages = new Map<string, RealImageInfo>();
  const linkAnnotations: PdfLinkAnnotationSpec[] = [];
  const outlines: PdfOutlineNodeSpec[] = [];
  const totalDocs = book.documents.filter((entry) => isRendered(entry.id)).length;
  let completedDocs = 0;

  /**
   * Emits the current completion snapshot to `input.onProgress`, if provided.
   *
   * @returns Nothing.
   * @throws Propagates errors thrown by `input.onProgress`.
   */
  const reportProgress = (): void => {
    input.onProgress?.({
      completedDocs,
      totalDocs,
      percent: totalDocs > 0 ? Math.floor((completedDocs / totalDocs) * PERCENT_SCALE) : PERCENT_SCALE,
    });
  };

  let bookInkManager: InkManagerConfig | undefined;
  let styleSourceInkManager: InkManagerConfig | undefined;
  for (const entry of book.documents) {
    const sourceDoc = docsById.get(entry.id);
    if (sourceDoc === undefined) continue;
    if (entry.id === book.styleSourceDocumentId) {
      styleSourceInkManager = mergeInkManagers(styleSourceInkManager, sourceDoc.inkManager);
      continue;
    }
    if (!isRendered(entry.id)) continue;
    bookInkManager = mergeInkManagers(bookInkManager, sourceDoc.inkManager);
  }
  const mergedInkManager = mergeInkManagers(
    mergeInkManagers(bookInkManager, styleSourceInkManager),
    input.inkManager,
  );

  const pages = (async function* (): AsyncGenerator<PagePostData | ExtractedSpreadRecord> {
    if (totalDocs === 0) {
      reportProgress();
      return;
    }
    let namedListSeeds: BookDocumentRuntimeContext['initialNamedListSeeds'];
    let noteSeeds: BookDocumentRuntimeContext['initialNoteSeeds'];
    // spreads 모드 전역 행 carry — 문서 경계·자동 빈 페이지를 넘어 같은 전역 행의
    // 레코드를 병합한다(인디자인 대조). 커서 판정은 `spread-row-plan.ts`가 단일 소스다.
    let carry: ExtractedSpreadRecord | null = null;
    const cursor = createSpreadRowCursor();
    for (let i = 0; i < book.documents.length; i++) {
      const entry = book.documents[i];
      if (entry === undefined) continue;
      const result = numbering.documents[i];
      const sourceDoc = docsById.get(entry.id);
      if (result === undefined || sourceDoc === undefined) {
        if (carry !== null) {
          yield carry;
          carry = null;
        }
        resetOpenSpreadRow(cursor);
        cursor.expectedNextNumber = null;
        if (isRendered(entry.id)) {
          completedDocs++;
          reportProgress();
        }
        continue;
      }

      /**
       * Prepares a cloned document with global page numbers, resolved colors,
       * and book runtime context for extraction.
       *
       * @returns Cloned document, resolved color set, and book runtime context.
       * @throws Propagates errors thrown by `resolveColorSet` / `loadColors`.
       */
      const buildDocExtractionBase = async (): Promise<{
        doc: DocumentData;
        colorSet: Awaited<ReturnType<typeof resolveColorSet>>;
        bookContext: BookDocumentRuntimeContext;
      }> => {
        const preparedDoc: DocumentData = {
          ...applyGlobalPageNumbers(
            cloneDocumentForExtraction(sourceDoc),
            result.effectivePageNumbers,
          ),
          ...(input.outputMode !== undefined && { outputMode: input.outputMode }),
          ...(mergedInkManager !== undefined && { inkManager: mergedInkManager }),
        };
        if (preparedDoc.colors !== undefined) {
          const issues = validateSwatchGraph(preparedDoc.colors);
          if (issues.length > 0) {
            const first = issues[0]!;
            throw new Error(
              `Invalid document swatch graph in document "${entry.id}" (${first.code} at "${first.swatchName}"): ${first.message}`,
            );
          }
        }
        const preparedColorSet = await resolveColorSet(preparedDoc.colors, undefined, loadColors);
        if (
          preparedDoc.colors === undefined &&
          preparedColorSet !== undefined &&
          Object.keys(preparedColorSet).length > 0
        ) {
          const fallbackIssues = validateSwatchGraph(preparedColorSet);
          if (fallbackIssues.length > 0) {
            const first = fallbackIssues[0]!;
            throw new Error(
              `Invalid fallback swatch graph in document "${entry.id}" (${first.code} at "${first.swatchName}"): ${first.message}`,
            );
          }
        }
        const pageCountText =
          (book.numberingOptions?.pageCountScope ?? 'book') === 'document'
            ? String((preparedDoc.pages ?? []).length)
            : String(numbering.totalContentPages);
        const preparedContext: BookDocumentRuntimeContext = {
          documentId: entry.id,
          formattedPageNumbers: result.formattedPageNumbers,
          effectivePageNumbers: result.effectivePageNumbers,
          pageCountText,
          chapterNumberText: result.formattedChapterNumber,
          ...(namedListSeeds !== undefined && { initialNamedListSeeds: namedListSeeds }),
          ...(noteSeeds !== undefined && { initialNoteSeeds: noteSeeds }),
        };
        return { doc: preparedDoc, colorSet: preparedColorSet, bookContext: preparedContext };
      };

      if (!isRendered(entry.id)) {
        const { doc: seedDoc, colorSet: seedColorSet, bookContext: seedContext } =
          await buildDocExtractionBase();
        const seedExtracted = await extractPostData({
          documentData: seedDoc,
          fonts,
          colorSet: seedColorSet,
          bookContext: seedContext,
        });
        namedListSeeds = seedExtracted.finalNamedListStates;
        noteSeeds = seedExtracted.finalNoteSeeds;
        if (carry !== null) {
          yield carry;
          carry = null;
        }
        resetOpenSpreadRow(cursor);
        cursor.expectedNextNumber = null;
        continue;
      }

      // 북 전역 유효 번호를 각 페이지에 주입하고 깊은 사본을 만들어
      // `extractPostData`/`inlineImages`의 제자리 변이(`image.url = ''`)로부터
      // `docsById`/`crossRefEntries` 원본을 보호한다.
      const { doc, colorSet, bookContext } = await buildDocExtractionBase();
      const mode = resolveDocumentRecordMode(sourceDoc, input.outputMode);
      const uniformWidth = docHasUniformWidth(doc);
      const { realImages: docRealImages } = await inlineImages(doc, resourceProvider);
      for (const [key, value] of docRealImages) realImages.set(key, value);
      const bookCrossRefContext: BookCrossRefContext = {
        sourceDocumentId: entry.id,
        documentsById: crossRefEntries,
      };

      const extractOptions: ExtractPostDataOptions = {
        documentData: doc,
        fonts,
        colorSet,
        bookContext,
        bookCrossRefContext,
      };
      const extracted = await extractPostData(extractOptions);
      namedListSeeds = extracted.finalNamedListStates;
      noteSeeds = extracted.finalNoteSeeds;

      if (extracted.linkAnnotations !== undefined) {
        const subsetLinks = extracted.linkAnnotations.filter(
          (link) =>
            link.targetDocumentId === undefined ||
            link.targetDocumentId === entry.id ||
            isRendered(link.targetDocumentId),
        );
        linkAnnotations.push(
          ...remapBookPdfLinkAnnotations(subsetLinks, offsets, entry.id),
        );
      }
      if (extracted.outlines !== undefined) {
        const subsetOutlines = filterOutlinesForSubset(
          extracted.outlines,
          entry.id,
          isRendered,
        );
        outlines.push(...remapBookPdfOutlines(subsetOutlines, offsets, entry.id));
      }

      const lastEffective = result.effectivePageNumbers[result.effectivePageNumbers.length - 1];
      const firstEffective = result.effectivePageNumbers[0];
      const hasTrailingBlank = result.trailingBlankPages === 1;

      if (mode === 'spreads') {
        const spread = Math.max(1, Math.floor(doc.spreadPages ?? 1));
        const flushEffective =
          firstEffective !== undefined
            ? firstEffective
            : hasTrailingBlank && cursor.expectedNextNumber !== null
              ? cursor.expectedNextNumber
              : undefined;
        if (shouldFlushCarryBeforeDocument(cursor, flushEffective) && carry !== null) {
          yield carry;
          carry = null;
          resetOpenSpreadRow(cursor);
        }
        for await (const record of extracted.pages) {
          if (!('kind' in record) || record.kind !== 'spread') {
            if (carry !== null) {
              yield carry;
              carry = null;
              resetOpenSpreadRow(cursor);
            }
            yield record;
            continue;
          }
          const firstNumber = record.pageNumbers[0];
          const globalRow =
            firstNumber !== undefined ? pageSpreadRowOf(firstNumber, spread).row : 0;
          if (
            carry !== null &&
            canMergeIntoOpenRow(cursor, globalRow, spread, doc.width, uniformWidth)
          ) {
            mergeSpreadRecords(carry, record, uniformWidth ? doc.width : undefined);
          } else {
            if (carry !== null) {
              yield carry;
            }
            carry = record;
            cursor.openRow = globalRow;
            cursor.openSpread = spread;
            cursor.openPageWidthMm = doc.width;
            cursor.openUniformWidth = uniformWidth;
          }
        }
        // 자동 빈 페이지는 전역 번호(lastEffective + 1 또는 0페이지 문서의 기대 번호)의 슬롯으로 배치한다.
        // `spreadPages >= 2`에서는 직전 행 또는 다음 문서 첫 행의 빈 슬롯에 병합되고,
        // `spreadPages === 1`에서는 독립 행이 된다.
        const blankNumber =
          hasTrailingBlank
            ? lastEffective !== undefined
              ? lastEffective + 1
              : cursor.expectedNextNumber
            : null;
        if (hasTrailingBlank && blankNumber !== null) {
          const slot = pageSpreadRowOf(blankNumber, spread);
          const blankParams = {
            originXMm: slot.pos * doc.width,
            docWidth: doc.width,
            docHeight: doc.height,
            bleedMm: resolveBookBlankBleed(doc),
            pageNumber: blankNumber,
            spread,
          };
          if (
            carry !== null &&
            canMergeIntoOpenRow(cursor, slot.row, spread, doc.width, uniformWidth)
          ) {
            appendBlankPageToSpreadRecord(carry, blankParams);
          } else {
            if (carry !== null) {
              yield carry;
            }
            carry = createBlankSpreadRecord(blankParams);
            cursor.openRow = slot.row;
            cursor.openSpread = spread;
            cursor.openPageWidthMm = doc.width;
            cursor.openUniformWidth = uniformWidth;
          }
        }
      } else {
        if (carry !== null) {
          yield carry;
          carry = null;
        }
        resetOpenSpreadRow(cursor);
        for await (const record of extracted.pages) {
          yield record;
        }
        if (hasTrailingBlank) {
          yield {
            widthMm: doc.width,
            heightMm: doc.height,
            bleedMm: resolveBookBlankBleed(doc),
            postData: [],
          };
        }
      }
      advanceExpectedNextNumber(cursor, lastEffective, result.trailingBlankPages);

      completedDocs++;
      reportProgress();
    }
    if (carry !== null) {
      yield carry;
    }
  })();

  // Materialize all page records (this also populates `linkAnnotations`,
  // `outlines`, and `realImages` via the generator closure), resolve a single
  // book-wide ink plan, then re-yield the buffered records to `renderPdf`.
  const bufferedPages: (PagePostData | ExtractedSpreadRecord)[] = [];
  for await (const record of pages) bufferedPages.push(record);

  const spotColorPolicy: 'preserve' | 'convert-to-process' = input.pdfx !== undefined || input.pdfx1a !== undefined
    ? (input.pdfx?.spotColorPolicy ?? input.pdfx1a?.spotColorPolicy ?? 'convert-to-process')
    : 'preserve';
  const pdfStandard = input.pdfx1a !== undefined ? 'PDFX1A' : input.pdfx !== undefined ? 'PDFX4' : 'NONE';
  const pagePostDataArrays = collectPagePostDataArrays(bufferedPages);
  const placedArtworks = await collectPlacedArtworks({
    pages: pagePostDataArrays,
    enableExternalArtworkSpots: input.enableExternalArtworkSpots === true,
    realImages,
  });
  const iccProfile = input.pdfx?.outputIntent.iccProfile ?? input.pdfx1a?.outputIntent.iccProfile;
  const resolvePlan = (iccPath?: string) => resolveInkPlan({
    pages: pagePostDataArrays,
    ...(placedArtworks.length > 0 && { placedArtworks }),
    ...(mergedInkManager !== undefined && { inkManager: mergedInkManager }),
    spotColorPolicy,
    pdfStandard,
    ...(iccPath !== undefined && { outputIntentIccPath: iccPath }),
  });
  const inkPlan = iccProfile !== undefined
    ? await runWithIccProfilePath(iccProfile, resolvePlan)
    : await resolvePlan();

  const outputDir = await getTempDir();
  const renderChunkPages = parseRenderChunkPages();
  const rendered = await renderPdf({
    pages: (async function* () {
      for (const record of bufferedPages) yield record;
    })(),
    fonts,
    realImages,
    outputDir,
    inkPlan,
    ...(input.enableExternalArtworkSpots !== undefined && { enableExternalArtworkSpots: input.enableExternalArtworkSpots }),
    ...(renderChunkPages !== undefined && { chunkPages: renderChunkPages }),
    ...(input.printMarks !== undefined && { printMarks: input.printMarks }),
    ...(input.pdfx !== undefined && { pdfx: input.pdfx }),
    ...(input.pdfx1a !== undefined && { pdfx1a: input.pdfx1a }),
    // 링크·아웃라인은 스트림 소비 중(문서별 extractPostData) 채워지므로 라이브 배열을
    // 그대로 전달한다 — renderPdf는 페이지 소비가 끝난 뒤 이 배열을 읽는다.
    linkAnnotations,
    outlines,
  });

  const { size } = await stat(rendered.finalPdfPath);
  logger.log('Book PDF generated', {
    path: rendered.finalPdfPath,
    totalPdfPages: rendered.pageCount,
    bytes: size,
  });
  return {
    pdfPath: rendered.finalPdfPath,
    totalPdfPages: rendered.pageCount,
    bytes: size,
  };
};
