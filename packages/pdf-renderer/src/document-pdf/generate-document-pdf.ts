import { createLogger, getTempDir } from '@publix/core';
import type { InkManagerConfig } from '@publix/core';
import { stat } from 'node:fs/promises';
import type { DocumentData } from 'layout-element/engine';
import type { PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import { resolveColorSet } from './resolve-color-set.js';
import { inlineImages } from './inline-images.js';
import { extractPostData, type ExtractedSpreadRecord, type PagePostData } from './extract-post-data.js';
import { collectPagePostDataArrays, renderPdf } from './render-pdf.js';
import { collectPlacedArtworks, mergeInkManagers, resolveInkPlan, runWithIccProfilePath } from './ink-plan/index.js';
import { parseRenderChunkPages } from './utils.js';
import type { PrintMarksOptions } from './print-marks.js';
import type { Pdfx4Options } from './pdfx4/types.js';
import type { Pdfx1aOptions } from './pdfx1a/types.js';
import type { ColorSet, FontEntry } from './types.js';

const logger = createLogger('DocumentPdf');

/**
 * Resource bundle for rendering a page-layout JSON into a press PDF.
 *
 * The host supplies a {@link PdfResourceProvider} (DB/storage or local file).
 * Pre-loaded `fonts`/`colorSet` may be passed when callers already hold them
 * (e.g. a batch worker reusing fonts across pages).
 *
 * @property pageData  - Page-layout JSON parsed into `DocumentData`.
 * @property provider  - Font, color, and image resource provider (IoC boundary).
 * @property fonts     - Pre-loaded font entries (optional).
 * @property colorSet  - Pre-loaded CMYK color set (optional).
 * @property printMarks - Crop/bleed mark rendering options (optional).
 * @property pdfx      - PDF/X-4 output options; omitted keeps existing CMYK press PDF behaviour (optional).
 * @property pdfx1a    - PDF/X-1a:2001 output options; mutually exclusive with `pdfx` (optional).
 * @property inkManager - Document-level Ink Manager override, merged over `pageData.inkManager` (optional).
 * @property enableExternalArtworkSpots - Enable placed-artwork spot preservation (DTP only; optional).
 */
export type DocumentPdfInput = {
  pageData: DocumentData;
  provider: PdfResourceProvider;
  fonts?: FontEntry[];
  colorSet?: ColorSet;
  printMarks?: PrintMarksOptions;
  pdfx?: Pdfx4Options;
  pdfx1a?: Pdfx1aOptions;
  inkManager?: InkManagerConfig;
  enableExternalArtworkSpots?: boolean;
};

/**
 * Result of a successful {@link generateDocumentPdf} run.
 *
 * 최종 PDF는 디스크 파일 경로로 반환된다 — 기본 경로는 Node.js 힙에 전체
 * 바이트를 올리지 않고 호출부가 스트리밍 복사(`storage.copyRaw` / `fs.copyFile`)
 * 로 소비한다. 단, 다중 청크 렌더링에서 `outlines` 또는 비-PDF/X-4
 * `linkAnnotations`가 있으면 `renderPdf`가 병합 결과를 `PDFDocument.load`로
 * 1회 재적재해 카탈로그/어노테이션을 기록한다(메모리 상한 예외). 임시 디렉터리의
 * 파일은 기존과 동일하게 유지된다.
 *
 * @property pdfPath   - Absolute path of the generated press PDF (temp directory).
 * @property pageCount - Number of rendered PDF pages (reported without reloading the PDF).
 */
export type DocumentPdfResult = {
  pdfPath: string;
  pageCount: number;
};

/**
 * Generate a press PDF from a page-layout JSON (PageData).
 *
 * Pipeline: load fonts/colors via the provider → inline images (base64 + real
 * path collection via the provider) → stream printPostData via DocumentEngine
 * + adopted PageEngines (mm units, stories cross-page threading included,
 * page-by-page release) → render CMYK PDF with pdf-lib → return the on-disk
 * PDF path (exception: multi-chunk renders with `outlines` or non-X4
 * `linkAnnotations` reload the merged PDF via `PDFDocument.load` inside `renderPdf`).
 *
 * This is the shared core of every document→PDF consumer. The PDF core never
 * imports a DB, storage, or product package — all host resources cross the
 * {@link PdfResourceProvider} boundary.
 *
 * @param input - {@link DocumentPdfInput} with pageData and provider;
 *                fonts/colorSet optional (loaded via the provider when omitted).
 * @returns {@link DocumentPdfResult} containing the generated PDF file path and rendered `pageCount`.
 * @throws {Error} when resource loading, layout, or rendering fails.
 *
 * @example
 * ```ts
 * const { pdfPath, pageCount } = await generateDocumentPdf({
 *   pageData,
 *   provider: ctsPdfResourceProvider,
 *   printMarks: { cropMarks: true },
 * });
 * ```
 */
export const generateDocumentPdf = async (input: DocumentPdfInput): Promise<DocumentPdfResult> => {
  if (input.pdfx !== undefined && input.pdfx1a !== undefined) {
    throw new Error('Cannot specify both pdfx and pdfx1a options');
  }
  const { pageData, provider } = input;

  const fonts: FontEntry[] = input.fonts ?? await provider.loadFonts();
  const colorSet = await resolveColorSet(
    pageData.colors,
    input.colorSet,
    () => provider.loadColors(),
  );

  // inlineImages는 pageData를 그 자리에서 변이해 base64 data URI를 주입하고
  // 같은 객체를 반환한다 — 문서 참조를 별도로 쥐지 않고(메모리 앵커 방지)
  // realImages만 바인딩하며, 문서는 pageData로 곧바로 흘려보낸다
  // (extractPostData가 소비 계약에 따라 참조를 해제한다).
  const { realImages } = await inlineImages(pageData, provider);

  const mergedInkManager = mergeInkManagers(pageData.inkManager, input.inkManager);
  const extractionDoc: DocumentData = mergedInkManager !== undefined
    ? { ...pageData, inkManager: mergedInkManager }
    : pageData;

  const outputDir = await getTempDir();

  const { pages, linkAnnotations, outlines } = await extractPostData({
    documentData: extractionDoc,
    fonts,
    colorSet,
  });

  // Buffer extracted pages once so the ink plan can be resolved up front, then
  // re-yield them streaming to `renderPdf` (which receives the resolved plan).
  const bufferedPages: (PagePostData | ExtractedSpreadRecord)[] = [];
  for await (const page of pages) bufferedPages.push(page);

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
  const colorsToValidate =
    pageData.colors !== undefined
      ? pageData.colors
      : Object.keys(colorSet).length > 0
        ? colorSet
        : undefined;
  const resolvePlan = (iccPath?: string) => resolveInkPlan({
    pages: pagePostDataArrays,
    ...(placedArtworks.length > 0 && { placedArtworks }),
    ...(mergedInkManager !== undefined && { inkManager: mergedInkManager }),
    ...(colorsToValidate !== undefined && { colors: colorsToValidate }),
    spotColorPolicy,
    pdfStandard,
    ...(iccPath !== undefined && { outputIntentIccPath: iccPath }),
  });
  const inkPlan = iccProfile !== undefined
    ? await runWithIccProfilePath(iccProfile, resolvePlan)
    : await resolvePlan();

  const renderChunkPages = parseRenderChunkPages();

  const result = await renderPdf({
    pages: (async function* () {
      for (const page of bufferedPages) yield page;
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
    ...(linkAnnotations !== undefined && { linkAnnotations }),
    ...(outlines !== undefined && { outlines }),
  });

  // 최종 PDF를 힙에 올리지 않는다 — 경로로 반환하고 호출부가 스트리밍 복사한다
  const { size } = await stat(result.finalPdfPath);
  logger.log('Document PDF generated', {
    path: result.finalPdfPath,
    pageCount: result.pageCount,
    bytes: size,
  });

  return { pdfPath: result.finalPdfPath, pageCount: result.pageCount };
};
