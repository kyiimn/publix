import { generateDocumentPdf as generateCore, type ColorSet, type FontEntry, type PrintMarksOptions } from '@publix/pdf-renderer';
import type { DocumentData } from 'layout-element/engine';
import { createCtsPdfResourceProvider } from './cts-pdf-resource-provider.js';

/**
 * CTS input for rendering a page-layout JSON into a press PDF.
 *
 * Keeps the CTS-facing `companyUid` surface (press / proof branches pass it)
 * and wires `@publix/cts-db` + `@publix/cts-storage` through
 * `CtsPdfResourceProvider` into the domain-agnostic `@publix/pdf-renderer`.
 *
 * @property companyUid - Company UID for CTS DB/storage resource loading.
 * @property pageData   - Page-layout JSON parsed into `PageData`.
 * @property fonts      - Pre-loaded font entries (optional).
 * @property colorSet   - Pre-loaded CMYK color set (optional).
 * @property printMarks - Crop/bleed mark rendering options (optional).
 */
export type DocumentPdfInput = {
  companyUid: string;
  pageData: DocumentData;
  fonts?: FontEntry[];
  colorSet?: ColorSet;
  printMarks?: PrintMarksOptions;
};

/**
 * Result of a successful {@link generateDocumentPdf} run.
 *
 * @property pdfPath - Absolute path of the generated press PDF (temp directory).
 */
export type DocumentPdfResult = {
  pdfPath: string;
};

/**
 * Generates a press PDF from a page-layout JSON using the CTS resource provider.
 *
 * @param input - {@link DocumentPdfInput} with companyUid and pageData.
 * @returns {@link DocumentPdfResult} containing the generated PDF file path.
 * @throws {Error} when CTS resource loading, layout, or rendering fails.
 *
 * @example
 * ```ts
 * const { pdfPath } = await generateDocumentPdf({
 *   companyUid: target.companyUid,
 *   pageData: await readPrintControlFile(target),
 * });
 * ```
 */
export const generateDocumentPdf = async (input: DocumentPdfInput): Promise<DocumentPdfResult> => {
  const provider = createCtsPdfResourceProvider(input.companyUid);
  return generateCore({
    pageData: input.pageData,
    provider,
    ...(input.fonts !== undefined && { fonts: input.fonts }),
    ...(input.colorSet !== undefined && { colorSet: input.colorSet }),
    ...(input.printMarks !== undefined && { printMarks: input.printMarks }),
  });
};
