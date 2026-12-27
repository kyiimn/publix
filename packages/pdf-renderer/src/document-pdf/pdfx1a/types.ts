/**
 * PDF/X-1a:2001 option contracts and identification constants.
 *
 * @module pdfx1a/types
 */

import type {
  MissingGlyphPolicy,
  Pdfx4OutputIntent,
  SpotColorPolicy,
} from '../pdfx4/types.js';

/** PDF/X-1a:2001 compliant header version (PDF 1.3). */
export const PDFX1A_PDF_HEADER_VERSION = '%PDF-1.3';

/** `GTS_PDFXVersion` Info value for PDF/X-1:2001 (ISO 15930-1). */
export const GTS_PDFX_VERSION_PDFX1 = 'PDF/X-1:2001';

/** `GTS_PDFXConformance` Info value for PDF/X-1a:2001 (ISO 15930-1). */
export const GTS_PDFX_CONFORMANCE_PDFX1A = 'PDF/X-1a:2001';

/** Flatten subprocess timeout (ms), allowing for page-rasterization headroom. */
export const PDFX1A_FLATTEN_TIMEOUT_MS = 600_000;

/** Flatten settings for the PDF/X-1a:2001 pipeline. */
export type Pdfx1aFlattenOptions = {
  /** Flatten raster resolution in DPI (range per `@publix/dto` constants). */
  dpi: number;
  /** Flatten quality (0–100). */
  quality: number;
};

/** PDF/X-1a:2001 output conditions; ICC bytes and flatten values are finalized by the caller. */
export type Pdfx1aOptions = {
  outputIntent: Pdfx4OutputIntent;
  /** Info `/Title`. Must not be empty. */
  documentTitle: string;
  /** Deterministic document identifier (e.g. job uid). */
  documentKey?: string;
  missingGlyphPolicy?: MissingGlyphPolicy;
  spotColorPolicy?: SpotColorPolicy;
  flatten: Pdfx1aFlattenOptions;
  qpdfCheck?: boolean;
};
