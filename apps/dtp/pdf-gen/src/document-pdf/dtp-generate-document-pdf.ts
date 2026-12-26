import { generateDocumentPdf, type DocumentPdfResult, type Pdfx4Options, type PrintMarksOptions } from "@publix/pdf-renderer";
import type { DocumentData } from "layout-element/engine";
import { DtpPdfResourceProvider } from "./dtp-pdf-resource.provider.js";

export type DtpDocumentPdfInput = {
  companyUid: string;
  titleUid?: string | null;
  pageData: DocumentData;
  printMarks?: PrintMarksOptions;
  pdfx?: Pdfx4Options;
};

/**
 * Generates a DTP document PDF by resolving company/title resources and
 * delegating rendering (and optional PDF/X-4 stamping/validation) to
 * `@publix/pdf-renderer`.
 *
 * @param input - Document rendering input including optional `printMarks` and `pdfx`.
 * @returns Generated temporary PDF path and rendered page count.
 * @throws {Error} When resource resolution, rendering, or PDF/X-4 validation fails.
 */
export const generateDtpDocumentPdf = async (
  input: DtpDocumentPdfInput,
): Promise<DocumentPdfResult> => {
  const provider = new DtpPdfResourceProvider(input.companyUid, input.titleUid ?? null);
  return generateDocumentPdf({
    pageData: input.pageData,
    provider,
    ...(input.printMarks !== undefined && { printMarks: input.printMarks }),
    ...(input.pdfx !== undefined && { pdfx: input.pdfx }),
  });
};
