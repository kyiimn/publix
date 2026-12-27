/**
 * PDF/X-4 snippet lint: walks a pdf-lib-loaded artwork PDF using the shared
 * resource walker and returns all rule violations.
 *
 * @module document-pdf/pdfx4/lint-pdf-doc
 */

import { EncryptedPDFError, PDFDocument } from 'pdf-lib';
import { createLogger } from '@publix/core';
import { createPdfLibDocumentReader } from '../pdf-lib-node-reader.js';
import { walkPdfDocument } from '../pdf-resource-walker.js';
import { repairIndirectLengthStreamsForPdfLib } from '../pdfx/validate-helpers.js';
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
 * PDF/X-4 rules without re-parsing bytes.
 *
 * Skips catalog-level interactive actions (`skipCatalogActions: true`) because
 * embedded artwork snippets only copy page contents/resources. Name-length
 * checks (`R-STRUCT-LIMIT`) are evaluated by {@link walkPdfDocument} on visited
 * page-1 objects only so unvisited page-2+ names never leak into results.
 *
 * Caveat: `pdf-lib` normalizes `PDFName` tokens (e.g. `#XX` escapes) during
 * `PDFDocument.load` / `PDFName.asString()`, so raw `#XX` name-encoding checks
 * run through this path reflect `pdf-lib`'s normalized form rather than the
 * original source bytes (unlike the streaming validator backed by
 * `xref-tokenizer.ts`). Additionally, identical raw duplicate dictionary keys
 * (e.g. `/ColorSpace ... /ColorSpace ...`) are overwritten inside `pdf-lib`'s
 * internal `Map` before `onDuplicateKey` can observe them; only distinct raw
 * forms that collide after decoding are surfaced here.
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
  const duplicateViolations: RuleViolation[] = [];
  const { catalog, reader } = createPdfLibDocumentReader(pdfDoc, {
    onDuplicateKey: (key, rawKey, objectRef) => {
      duplicateViolations.push({
        ruleId: 'R-XREF',
        message: `Duplicate decoded dictionary key "/${key}" (raw "/${rawKey}")`,
        objectRef: objectRef ?? 'Document',
      });
    },
  });
  const profile = context.profile ?? 'pdfx4';
  const result = await walkPdfDocument(catalog, reader, {
    mode: 'final',
    profile,
    firstPageOnly: true,
    skipCatalogActions: true,
    outputIntentProfileId: context.outputIntentProfileId,
    ...(context.spotColorPolicy !== undefined && { spotColorPolicy: context.spotColorPolicy }),
  });
  const profileLabel = profile === 'pdfx1a' ? 'PDF/X-1a:2001' : 'PDF/X-4';
  for (const warning of result.spotRegistry.warnings) {
    logger.warn(`${profileLabel} spot colour warning`, warning);
  }
  return [...duplicateViolations, ...result.violations];
};

/**
 * Lints the rendered first page of a converted artwork PDF against PDF/X-4 or
 * PDF/X-1a rules before it is embedded into the snippet document.
 *
 * Encrypted PDFs return an `R-ENCRYPT` violation instead of throwing.
 *
 * Caveat: Because `pdf-lib` normalizes `PDFName` tokens during loading,
 * raw `#XX` name-encoding checks performed here cannot detect all original
 * non-canonical escapes; use the streaming PDF/X validator for byte-exact
 * name validation.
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
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(sourcePdfBytes, { updateMetadata: false });
  } catch (error) {
    if (isEncryptedPdfError(error)) {
      return [{
        ruleId: 'R-ENCRYPT',
        message: `Encrypted PDF is not allowed in ${profileLabel}`,
        objectRef: 'Document',
      }];
    }
    throw error;
  }
  repairIndirectLengthStreamsForPdfLib(pdfDoc, sourcePdfBytes);
  return lintPdfx4ArtworkDocument(pdfDoc, context);
};
