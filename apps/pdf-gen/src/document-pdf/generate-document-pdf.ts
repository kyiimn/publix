import { createLogger, getTempDir } from '@paper-gen/core';
import { readFile } from 'node:fs/promises';
import type { DocumentData } from 'layout-element/engine';
import { loadFonts } from './load-fonts.js';
import { loadColors } from './load-colors.js';
import { inlineImages } from './inline-images.js';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import type { FontEntry } from './types.js';
import type { ColorSet } from './load-colors.js';
import type { RealImageInfo } from './inline-images.js';

const logger = createLogger('DocumentPdf');

/**
 * Resource bundle for rendering a page-layout JSON into a press PDF.
 *
 * Provide pre-loaded resources when callers already hold them
 * (e.g. a batch worker reusing fonts across pages). Omit them to have
 * {@link generateDocumentPdf} load fonts/colors from the database
 * using `companyUid`.
 *
 * @property companyUid   - Company UID for DB resource loading (required when resources are omitted).
 * @property documentData - Page-layout JSON parsed into `DocumentData`.
 * @property fonts        - Pre-loaded font entries (optional).
 * @property colorSet     - Pre-loaded CMYK color set (optional).
 */
export type DocumentPdfInput = {
  companyUid: string;
  documentData: DocumentData;
  fonts?: FontEntry[];
  colorSet?: ColorSet;
};

/**
 * Result of a successful {@link generateDocumentPdf} run.
 *
 * @property pdfBuffer   - Generated press PDF bytes.
 * @property realImages  - Real (original) image file paths keyed by original URL.
 * @property documentData - Image-inlined DocumentData (base64 data URIs applied).
 */
export type DocumentPdfResult = {
  pdfBuffer: Buffer;
  realImages: Map<string, RealImageInfo>;
  documentData: DocumentData;
};

/**
 * Generate a press PDF from a page-layout JSON (DocumentData).
 *
 * Pipeline: load fonts/colors → inline images (base64 + real path collection)
 * → extract printPostData via DocumentEngine (mm units) → render CMYK PDF via pdf-lib.
 *
 * This is the shared core of every document→PDF consumer (press branch,
 * proof print, etc.). Callers decide where to store the resulting buffer.
 *
 * @param input - {@link DocumentPdfInput} with companyUid and documentData;
 *                fonts/colorSet optional (loaded from DB when omitted).
 * @returns {@link DocumentPdfResult} containing the PDF buffer and image metadata.
 * @throws {Error} when resource loading, layout, or rendering fails.
 *
 * @example
 * ```ts
 * const { pdfBuffer } = await generateDocumentPdf({
 *   companyUid: target.companyUid,
 *   documentData: await readPrintControlFile(target),
 * });
 * await storage.writeRaw(pressPdfPath, pdfBuffer);
 * ```
 */
export const generateDocumentPdf = async (input: DocumentPdfInput): Promise<DocumentPdfResult> => {
  const { companyUid, documentData } = input;

  const fonts: FontEntry[] = input.fonts ?? await loadFonts(companyUid);
  const colorSet: ColorSet = input.colorSet ?? await loadColors(companyUid);

  const { documentData: inlinedDoc, realImages } = await inlineImages(documentData, companyUid);

  const outputDir = await getTempDir();

  const { postData } = await extractPostData({
    documentData: inlinedDoc,
    fonts,
    colorSet,
  });

  const result = await renderPdf({
    widthMm: inlinedDoc.width,
    heightMm: inlinedDoc.height,
    postData,
    fonts,
    realImages,
    outputDir,
  });

  const pdfBuffer = await readFile(result.finalPdfPath);
  logger.log('Document PDF generated', { widthMm: inlinedDoc.width, heightMm: inlinedDoc.height, bytes: pdfBuffer.length });

  return { pdfBuffer, realImages, documentData: inlinedDoc };
};