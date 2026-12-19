import { generateDocumentPdf, type PrintMarksOptions } from "@publix/pdf-renderer";
import type { DocumentData } from "layout-element/engine";
import { DtpPdfResourceProvider } from "./dtp-pdf-resource.provider.js";

export type DtpDocumentPdfInput = {
  companyUid: string;
  titleUid?: string | null;
  pageData: DocumentData;
  printMarks?: PrintMarksOptions;
};

export const generateDtpDocumentPdf = async (
  input: DtpDocumentPdfInput,
): Promise<{ pdfPath: string }> => {
  const provider = new DtpPdfResourceProvider(input.companyUid, input.titleUid ?? null);
  return generateDocumentPdf({
    pageData: input.pageData,
    provider,
    ...(input.printMarks !== undefined && { printMarks: input.printMarks }),
  });
};
