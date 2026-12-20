import type { BookData, BookDocumentEntry, DocumentData } from 'layout-element/engine';
import type { ColorSet, FontEntry, RealImageInfo } from '../document-pdf/types.js';

/**
 * Book manifest entry consumed by the PDF core (full `layout-element` book type).
 *
 * @property id        - Book-local document identifier.
 * @property title     - Display title (e.g. "01_서문.pubx").
 * @property sourceRef - Opaque host storage reference (DB UID, file path).
 */
export type PdfBookDocumentEntry = BookDocumentEntry;

/**
 * Book manifest consumed by the PDF core (full `layout-element` `BookData`).
 *
 * @property id        - Book identifier.
 * @property name      - Book title.
 * @property documents - Ordered document entries.
 */
export type PdfBookManifest = BookData;

/**
 * Book data-source adapter — DB implementation and local `.pubxbook` file
 * implementation satisfy the same contract.
 *
 * @typeParam TBook - Host book manifest shape (defaults to {@link BookData}).
 *
 * @example
 * ```ts
 * const adapter: BookDataSourceAdapter = {
 *   loadBook: () => loadManifest(),
 *   loadDocument: (entry) => loadDocumentData(entry.sourceRef),
 * };
 * ```
 */
export type BookDataSourceAdapter<TBook extends BookData = BookData> = {
  /**
   * Loads the book manifest.
   *
   * @returns The ordered book manifest.
   * @throws {Error} When the manifest cannot be loaded.
   */
  loadBook: () => Promise<TBook>;

  /**
   * Loads one book document by its manifest entry.
   *
   * @param entry - Manifest entry identifying the document.
   * @returns The document data, or `null` when absent.
   * @throws {Error} When the document cannot be loaded.
   */
  loadDocument: (entry: BookDocumentEntry) => Promise<DocumentData | null>;
};

/**
 * Font, color, and original-image resource provider injected into the PDF core.
 *
 * CTS supplies its DB/storage-backed implementation (`CtsPdfResourceProvider`);
 * DTP supplies `resolveEffectiveResources(...)` + print-quality originals. The PDF core never imports a DB, storage, or
 * product package directly.
 *
 * @example
 * ```ts
 * const { pdfPath } = await generateDocumentPdf({
 *   pageData,
 *   provider: ctsPdfResourceProvider,
 * });
 * ```
 */
export type PdfResourceProvider = {
  /**
   * Loads the active font catalog.
   *
   * @returns Font entries with base64-encoded font files.
   * @throws {Error} When the catalog cannot be loaded.
   */
  loadFonts: () => Promise<FontEntry[]>;

  /**
   * Loads the active CMYK color set.
   *
   * @returns Color set keyed by registered color name.
   * @throws {Error} When the color set cannot be loaded.
   */
  loadColors: () => Promise<ColorSet>;

  /**
   * Resolves a work-proxy image as base64 for inline engine layout.
   *
   * @param imageUrl - Image URL as stored in `DocumentData`.
   * @returns Base64 PNG data, or `null` when unavailable.
   */
  resolveWorkImage: (imageUrl: string) => Promise<string | null>;

  /**
   * Resolves the print-quality original image for post-process overlay.
   *
   * @param imageUrl - Image URL as stored in `DocumentData`.
   * @returns The resolved image info, or `null` when unavailable.
   */
  resolveOriginalImage: (imageUrl: string) => Promise<RealImageInfo | null>;
};
