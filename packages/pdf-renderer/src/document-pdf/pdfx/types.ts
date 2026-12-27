/**
 * Shared PDF/X profile contract used across `pdfx4`, `pdfx1a`, walker, and renderer.
 *
 * @module pdfx/types
 */

/** PDF/X profile selector shared by the renderer, rules, and resource walker. */
export type PdfxProfile = 'pdfx4' | 'pdfx1a';
