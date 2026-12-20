export { generateBookPdf } from './generate-book-pdf.js';
export type {
  BookPdfProgress,
  GenerateBookPdfInput,
  GenerateBookPdfResult,
} from './generate-book-pdf.js';
export {
  buildBookPdfOffsetTable,
  remapBookPdfLinkAnnotations,
  remapBookPdfOutlines,
  resolveDocumentRecordMode,
} from './book-pdf-offsets.js';
export type { BookPdfDocumentOffset, BookPdfOffsetTable } from './book-pdf-offsets.js';
