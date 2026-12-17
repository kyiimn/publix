import { createLogger, getTempDir } from '@publix/core';
import { stat } from 'node:fs/promises';
import type { DocumentData } from 'layout-element/engine';
import type { PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import { resolveColorSet } from './resolve-color-set.js';
import { inlineImages } from './inline-images.js';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import type { PrintMarksOptions } from './print-marks.js';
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
 */
export type DocumentPdfInput = {
  pageData: DocumentData;
  provider: PdfResourceProvider;
  fonts?: FontEntry[];
  colorSet?: ColorSet;
  printMarks?: PrintMarksOptions;
};

/**
 * Result of a successful {@link generateDocumentPdf} run.
 *
 * 최종 PDF는 디스크 파일 경로로 반환된다 — Node.js 힙에 전체 바이트를
 * 올리지 않는 메모리 상한 계약이며, 호출부는 이 경로를 스트리밍 복사
 * (`storage.copyRaw` / `fs.copyFile`)로 소비한다. 임시 디렉터리의 파일은
 * 기존과 동일하게 유지된다.
 *
 * @property pdfPath - Absolute path of the generated press PDF (temp directory).
 */
export type DocumentPdfResult = {
  pdfPath: string;
};

/**
 * `PDF_RENDER_CHUNK_PAGES` 환경변수를 읽어 렌더링 청크 크기를 결정한다.
 * 유효한 양수가 아니면 undefined를 반환해 renderPdf의 기본 청크 크기를 쓰게 한다.
 *
 * @returns 파싱된 청크 크기 (환경변수가 없거나 유효하지 않으면 undefined)
 */
const parseRenderChunkPages = (): number | undefined => {
  const raw = process.env.PDF_RENDER_CHUNK_PAGES;
  if (raw === undefined || raw === '') return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/**
 * Generate a press PDF from a page-layout JSON (PageData).
 *
 * Pipeline: load fonts/colors via the provider → inline images (base64 + real
 * path collection via the provider) → stream printPostData via DocumentEngine
 * + adopted PageEngines (mm units, stories cross-page threading included,
 * page-by-page release) → render CMYK PDF with pdf-lib → return the on-disk
 * PDF path (never buffered whole).
 *
 * This is the shared core of every document→PDF consumer. The PDF core never
 * imports a DB, storage, or product package — all host resources cross the
 * {@link PdfResourceProvider} boundary.
 *
 * @param input - {@link DocumentPdfInput} with pageData and provider;
 *                fonts/colorSet optional (loaded via the provider when omitted).
 * @returns {@link DocumentPdfResult} containing the generated PDF file path.
 * @throws {Error} when resource loading, layout, or rendering fails.
 *
 * @example
 * ```ts
 * const { pdfPath } = await generateDocumentPdf({
 *   pageData,
 *   provider: ctsPdfResourceProvider,
 *   printMarks: { cropMarks: true },
 * });
 * ```
 */
export const generateDocumentPdf = async (input: DocumentPdfInput): Promise<DocumentPdfResult> => {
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

  const outputDir = await getTempDir();

  const { pages, linkAnnotations, outlines } = await extractPostData({
    documentData: pageData,
    fonts,
    colorSet,
  });

  const renderChunkPages = parseRenderChunkPages();

  const result = await renderPdf({
    pages,
    fonts,
    realImages,
    outputDir,
    ...(renderChunkPages !== undefined && { chunkPages: renderChunkPages }),
    ...(input.printMarks !== undefined && { printMarks: input.printMarks }),
    ...(linkAnnotations !== undefined && { linkAnnotations }),
    ...(outlines !== undefined && { outlines }),
  });

  // 최종 PDF를 힙에 올리지 않는다 — 경로로 반환하고 호출부가 스트리밍 복사한다
  const { size } = await stat(result.finalPdfPath);
  logger.log('Document PDF generated', { path: result.finalPdfPath, bytes: size });

  return { pdfPath: result.finalPdfPath };
};
