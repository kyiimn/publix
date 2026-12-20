/**
 * @publix/pdf-renderer — domain-agnostic CMYK PDF rendering core.
 *
 * Extracted from `apps/cts/pdf-gen` (D7 / WU-10a). This package must never
 * import a product DB or storage package; hosts inject `PdfResourceProvider` /
 * `BookDataSourceAdapter`.
 *
 * @module @publix/pdf-renderer
 */

export * from './document-pdf/index.js';
export * from './adapters/index.js';
export * from './book-pdf/index.js';
