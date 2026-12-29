/**
 * PDF/X-4 snippet lint: walks a pdf-lib-loaded artwork PDF using the shared
 * resource walker and returns all rule violations.
 *
 * @module document-pdf/pdfx4/lint-pdf-doc
 */

import { EncryptedPDFError, PDFDocument } from 'pdf-lib';
import { createLogger } from '@publix/core';
import { isPdfEncryptError } from '../classic-xref-reader.js';
import { createPdfBufferDocumentReader } from '../pdf-buffer-reader.js';
import { walkPdfDocument } from '../pdf-resource-walker.js';
import type { PdfxProfile } from '../pdfx/types.js';
import type { SpotColorPolicy } from './types.js';
import type { RuleViolation } from './rules.js';

const logger = createLogger('LintPdfx4Artwork');

/** Context for linting an embedded artwork PDF against PDF/X-4 or PDF/X-1a rules. */
export type LintPdfx4ArtworkContext = {
  outputIntentProfileId: string;
  spotColorPolicy?: SpotColorPolicy;
  /** Target PDF/X profile (default: `'pdfx4'`). */
  profile?: PdfxProfile;
  /** Target OutputIntent colour space (`'CMYK'`/`'Gray'`/`'RGB'` or Device* alias). */
  outputIntentColorSpace?: string;
  /** Explicit opt-in for JPXDecode image streams in PDF/X-4 validation. */
  allowJpxDecode?: boolean;
};

let cachedEncryptedPdfMessage: string | undefined;

/**
 * Lazily captures `pdf-lib`'s canonical `EncryptedPDFError` message so importing
 * this module does not instantiate an `Error` stack trace.
 *
 * @returns Canonical `EncryptedPDFError` message text.
 * @throws This function does not throw.
 */
const getEncryptedPdfMessage = (): string => {
  cachedEncryptedPdfMessage ??= new EncryptedPDFError().message;
  return cachedEncryptedPdfMessage;
};

/**
 * Reports whether an error thrown by `PDFDocument.load` indicates encryption.
 *
 * `pdf-lib@1.17.1` compiles `EncryptedPDFError` via ES5 `tslib.__extends`
 * without `Object.setPrototypeOf`, so `instanceof EncryptedPDFError` evaluates
 * to `false` at runtime; compare against the exact canonical message as well
 * (no broad `/encrypt/i` regex).
 *
 * @param error - Unknown thrown error.
 * @returns True when the PDF is encrypted.
 * @throws This function does not throw.
 */
export const isEncryptedPdfError = (error: unknown): boolean =>
  error instanceof EncryptedPDFError
  || (error instanceof Error && error.message === getEncryptedPdfMessage());

/**
 * Lints the first page of an already-loaded pdf-lib artwork document against
 * PDF/X-4 or PDF/X-1a rules using the byte-exact {@link createPdfBufferDocumentReader}
 * for full AD-10 parity with {@link lintPdfx4ArtworkFile} and `validatePdfx4`.
 *
 * Serializes `pdfDoc` with `{ useObjectStreams: false }` and delegates directly
 * to {@link lintPdfx4ArtworkFile}.
 *
 * @param pdfDoc - Loaded pdf-lib artwork document.
 * @param context - OutputIntent profile ID and optional spot policy.
 * @returns Violations (empty array when clean).
 * @throws {Error} When the page tree cannot be read.
 */
export const lintPdfx4ArtworkDocument = async (
  pdfDoc: PDFDocument,
  context: LintPdfx4ArtworkContext,
): Promise<RuleViolation[]> => {
  const bytes = await pdfDoc.save({ useObjectStreams: false });
  return lintPdfx4ArtworkFile(bytes, context);
};

/**
 * Lints the rendered first page of a converted artwork PDF against PDF/X-4 or
 * PDF/X-1a rules before it is embedded into the snippet document.
 *
 * Uses the byte-exact {@link createPdfBufferDocumentReader} (same tokenizer and
 * parser as `validatePdfx4`) so identical raw duplicate dictionary keys, raw
 * `#XX` name escapes, and PDF 1.5+ `/XRefStm`/`/ObjStm` streams are all
 * validated without `pdf-lib` normalization loss.
 *
 * Encrypted PDFs return an `R-ENCRYPT` violation instead of throwing.
 *
 * @param sourcePdfBytes - Converted (normalised) artwork PDF bytes.
 * @param context - OutputIntent profile ID, optional spot policy, and optional profile.
 * @returns Violations (empty array when clean).
 * @throws {Error} When a non-encrypted PDF cannot be loaded.
 */
export const lintPdfx4ArtworkFile = async (
  sourcePdfBytes: Uint8Array,
  context: LintPdfx4ArtworkContext,
): Promise<RuleViolation[]> => {
  const profileLabel = context.profile === 'pdfx1a' ? 'PDF/X-1a:2001' : 'PDF/X-4';
  const preViolations: RuleViolation[] = [];
  let loaded: Awaited<ReturnType<typeof createPdfBufferDocumentReader>>;
  try {
    loaded = await createPdfBufferDocumentReader(sourcePdfBytes, {
      onDuplicateKey: (key, rawKey, objectRef) => {
        preViolations.push({
          ruleId: 'R-XREF',
          message: `Duplicate dictionary key "/${key}" (raw "/${rawKey}")`,
          objectRef,
        });
      },
    });
  } catch (error) {
    if (isPdfEncryptError(error) || isEncryptedPdfError(error)) {
      return [{
        ruleId: 'R-ENCRYPT',
        message: `Encrypted PDF is not allowed in ${profileLabel}`,
        objectRef: 'Document',
      }];
    }
    throw error;
  }
  const profile = context.profile ?? 'pdfx4';
  const result = await walkPdfDocument(loaded.catalog, loaded.reader, {
    mode: 'final',
    profile,
    firstPageOnly: true,
    skipCatalogActions: true,
    outputIntentProfileId: context.outputIntentProfileId,
    ...(context.outputIntentColorSpace !== undefined && { outputIntentColorSpace: context.outputIntentColorSpace }),
    ...(context.spotColorPolicy !== undefined && { spotColorPolicy: context.spotColorPolicy }),
    ...(context.allowJpxDecode === true && { allowJpxDecode: true }),
  });
  for (const warning of result.spotRegistry.warnings) {
    logger.warn(`${profileLabel} spot colour warning`, warning);
  }
  return [...preViolations, ...result.violations];
};
