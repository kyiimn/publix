/**
 * Pre-conversion RGB artwork detection (AD-7) shared by every output path.
 *
 * Applies to the first page of the original PDF or the Ghostscript EPS probe.
 * Valid Lab ICC profiles are allowed; an undetermined ICC/content state is
 * reported with `R-ARTWORK-COLOR-UNDETERMINED` rather than as RGB.
 *
 * @module document-pdf/find-rgb-in-artwork
 */

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { extname, join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { createLogger, getTempDir } from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import { convertArtworkToProbePdf, isPdfCompatibleFile } from '@publix/imaging';
import { createPdfBufferDocumentReader } from './pdf-buffer-reader.js';
import { createPdfLibDocumentReader } from './pdf-lib-node-reader.js';
import { walkPdfDocument, type WalkPdfResult } from './pdf-resource-walker.js';
import { quietUnlinkAsync } from './utils.js';

const logger = createLogger('ArtworkColorInspection');

/** Target OutputIntent colour-space family for artwork inspection. */
export type ArtworkTargetColorSpace = 'CMYK' | 'Gray' | 'RGB';

/** Single RGB finding location in an artwork PDF. */
export type ArtworkRgbFinding = {
  colorSpace: string;
  location: string;
};

/** Error thrown when RGB colour spaces/operators are found in artwork. */
export class ArtworkRgbError extends Error {
  readonly code = 'R-RGB-SOURCE';
  readonly findings: ArtworkRgbFinding[];
  readonly filePath: string | undefined;

  /**
   * Constructs an {@link ArtworkRgbError}.
   *
   * @param filePath - Optional source artwork path.
   * @param findings - Detected RGB locations.
   */
  constructor(filePath: string | undefined, findings: ArtworkRgbFinding[]) {
    const details = findings.map((finding) => `${finding.colorSpace} at ${finding.location}`).join('; ');
    super(`ArtworkRgb: ${filePath ?? '<artwork>'} — R-RGB-SOURCE: RGB 색상이 포함되어 있습니다 (${details})`);
    this.name = 'ArtworkRgbError';
    this.findings = findings;
    this.filePath = filePath;
  }
}

/** Error thrown when an artwork colour space/content cannot be judged. */
export class ArtworkColorUndeterminedError extends Error {
  readonly code = 'R-ARTWORK-COLOR-UNDETERMINED';
  readonly reason: string;
  readonly location: string | undefined;
  readonly filePath: string | undefined;
  readonly undetermined: ReadonlyArray<{ reason: string; location: string }>;
  readonly rgbFindings: ReadonlyArray<ArtworkRgbFinding> | undefined;

  /**
   * Constructs an {@link ArtworkColorUndeterminedError}.
   *
   * @param reason - Explanation of why colour could not be determined.
   * @param location - Optional PDF object/content location.
   * @param filePath - Optional source artwork path.
   * @param undetermined - All undetermined entries discovered during inspection.
   * @param options - Optional standard error options (e.g. `{ cause }`).
   * @param rgbFindings - Optional confirmed RGB findings discovered alongside undetermined errors.
   */
  constructor(
    reason: string,
    location: string | undefined,
    filePath?: string,
    undetermined?: ReadonlyArray<{ reason: string; location: string }>,
    options?: ErrorOptions,
    rgbFindings?: ReadonlyArray<ArtworkRgbFinding>,
  ) {
    super(
      `ArtworkColor: ${filePath ?? '<artwork>'} — R-ARTWORK-COLOR-UNDETERMINED: ${reason}${location !== undefined ? ` (${location})` : ''}`,
      options,
    );
    this.name = 'ArtworkColorUndeterminedError';
    this.reason = reason;
    this.location = location;
    this.filePath = filePath;
    this.undetermined = undetermined ?? (location !== undefined ? [{ reason, location }] : []);
    this.rgbFindings = rgbFindings;
  }
}

/**
 * Loads raw PDF bytes into a `pdf-lib` document, wrapping load errors in
 * {@link ArtworkColorUndeterminedError}.
 *
 * @param bytes - Raw PDF bytes.
 * @param filePath - Optional source file path for diagnostic error messages.
 * @returns Loaded `PDFDocument`.
 * @throws {ArtworkColorUndeterminedError} When `pdf-lib` cannot parse the bytes.
 */
const loadPdfForInspection = async (
  bytes: Uint8Array,
  filePath?: string,
): Promise<PDFDocument> => {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (error instanceof ArtworkColorUndeterminedError) {
      throw error;
    }
    throw new ArtworkColorUndeterminedError(
      `cannot load PDF for RGB inspection: ${formatErrorMessage(error, String(error))}`,
      undefined,
      filePath,
      undefined,
      { cause: error },
    );
  }
};

/**
 * Finds RGB colour usage in the first page of an already-loaded artwork PDF document.
 *
 * Caveat: Identical raw duplicate dictionary keys (e.g. `/ColorSpace ... /ColorSpace ...`)
 * are overwritten by `pdf-lib`'s internal `Map` during `PDFDocument.load` before
 * `onDuplicateKey` runs; only distinct raw forms colliding after decoding are detected here.
 *
 * @param pdfDoc - Loaded `pdf-lib` document.
 * @param filePath - Optional source file path for diagnostic error messages.
 * @returns RGB findings (empty when the first page has no RGB).
 * @throws {ArtworkColorUndeterminedError} When an ICC/content colour space cannot be judged reliably.
 */
export const findRgbInArtworkDocument = async (
  pdfDoc: PDFDocument,
  filePath?: string,
): Promise<ArtworkRgbFinding[]> => {
  const { catalog, reader } = createPdfLibDocumentReader(pdfDoc, {
    onDuplicateKey: (key, rawKey, objectRef) => {
      throw new ArtworkColorUndeterminedError(
        `duplicate decoded dictionary key "/${key}" (raw "/${rawKey}")`,
        objectRef,
        filePath,
      );
    },
  });
  let result: WalkPdfResult;
  try {
    result = await walkPdfDocument(catalog, reader, { mode: 'artwork', firstPageOnly: true });
  } catch (error) {
    if (error instanceof ArtworkColorUndeterminedError) {
      throw error;
    }
    throw new ArtworkColorUndeterminedError(
      `cannot inspect PDF content: ${formatErrorMessage(error, String(error))}`,
      undefined,
      filePath,
      undefined,
      { cause: error },
    );
  }
  if (result.undetermined.length > 0) {
    const first = result.undetermined[0];
    const baseReason = result.undetermined.length === 1
      ? (first?.reason ?? 'colour space could not be determined')
      : result.undetermined.map((u) => `${u.reason} (${u.location})`).join('; ');
    const confirmedSummary = result.rgbFindings.length > 0
      ? ` (confirmed RGB also detected: ${result.rgbFindings.map((f) => `${f.colorSpace} at ${f.location}`).join('; ')})`
      : '';
    throw new ArtworkColorUndeterminedError(
      `${baseReason}${confirmedSummary}`,
      first?.location,
      filePath,
      result.undetermined,
      undefined,
      result.rgbFindings.length > 0 ? result.rgbFindings : undefined,
    );
  }
  return result.rgbFindings;
};

/**
 * Finds RGB colour usage in the first page of an artwork PDF using the
 * byte-exact {@link createPdfBufferDocumentReader} (same tokenizer and parser
 * as `validatePdfx4`), supporting classic xref tables, incremental `/Prev`
 * chains, hybrid `/XRefStm`, PDF 1.5+ xref streams, and `/ObjStm`.
 *
 * Always returns {@link ArtworkRgbFinding} entries when inspection succeeds;
 * callers that wish to fail on RGB findings should throw {@link ArtworkRgbError}
 * (see {@link inspectArtworkFileRgb}).
 *
 * @param probePdfBytes - Original PDF bytes or Ghostscript EPS probe PDF.
 * @param filePath - Optional source file path for diagnostic error messages.
 * @returns RGB findings (empty when the first page has no RGB).
 * @throws {ArtworkColorUndeterminedError} When the PDF or an ICC/content
 *   colour space cannot be parsed or judged reliably.
 */
const walkArtworkPdfBytes = async (
  probePdfBytes: Uint8Array,
  filePath?: string,
): Promise<WalkPdfResult> => {
  let loaded: Awaited<ReturnType<typeof createPdfBufferDocumentReader>>;
  try {
    loaded = await createPdfBufferDocumentReader(probePdfBytes, {
      onDuplicateKey: (key, rawKey, objectRef) => {
        throw new ArtworkColorUndeterminedError(
          `duplicate dictionary key "/${key}" (raw "/${rawKey}")`,
          objectRef,
          filePath,
        );
      },
    });
  } catch (error) {
    if (error instanceof ArtworkColorUndeterminedError) {
      throw error;
    }
    throw new ArtworkColorUndeterminedError(
      `cannot load PDF for RGB inspection: ${formatErrorMessage(error, String(error))}`,
      undefined,
      filePath,
      undefined,
      { cause: error },
    );
  }
  let result: WalkPdfResult;
  try {
    result = await walkPdfDocument(loaded.catalog, loaded.reader, { mode: 'artwork', firstPageOnly: true });
  } catch (error) {
    if (error instanceof ArtworkColorUndeterminedError) {
      throw error;
    }
    throw new ArtworkColorUndeterminedError(
      `cannot inspect PDF content: ${formatErrorMessage(error, String(error))}`,
      undefined,
      filePath,
      undefined,
      { cause: error },
    );
  }
  if (result.undetermined.length > 0) {
    const first = result.undetermined[0];
    const baseReason = result.undetermined.length === 1
      ? (first?.reason ?? 'colour space could not be determined')
      : result.undetermined.map((u) => `${u.reason} (${u.location})`).join('; ');
    const confirmedSummary = result.rgbFindings.length > 0
      ? ` (confirmed RGB also detected: ${result.rgbFindings.map((f) => `${f.colorSpace} at ${f.location}`).join('; ')})`
      : '';
    throw new ArtworkColorUndeterminedError(
      `${baseReason}${confirmedSummary}`,
      first?.location,
      filePath,
      result.undetermined,
      undefined,
      result.rgbFindings.length > 0 ? result.rgbFindings : undefined,
    );
  }
  return result;
};

const reportForbiddenDeviceColorSpaces = (
  result: WalkPdfResult,
  filePath: string | undefined,
  targetColorSpace: ArtworkTargetColorSpace,
): void => {
  const forbidden = targetColorSpace === 'Gray'
    ? new Set(['DeviceCMYK', 'DeviceRGB'])
    : targetColorSpace === 'RGB'
      ? new Set(['DeviceCMYK'])
      : new Set<string>();
  if (forbidden.size === 0) return;
  const findings = result.artworkDeviceColorSpaces.filter((finding) => forbidden.has(finding.colorSpace));
  if (findings.length === 0) return;
  logger.warn('Artwork uses device colour spaces incompatible with OutputIntent; converting via Ghostscript', {
    filePath,
    targetColorSpace,
    findings,
  });
};

export const findRgbInArtworkFile = async (
  probePdfBytes: Uint8Array,
  filePath?: string,
): Promise<ArtworkRgbFinding[]> => {
  const result = await walkArtworkPdfBytes(probePdfBytes, filePath);
  return result.rgbFindings;
};

/**
 * Reads and inspects a `.pdf` artwork file on disk for RGB colour usage (AD-7)
 * using the byte-exact buffer reader, then loads the `PDFDocument` for downstream
 * embedding/`/Group` restoration when clean.
 *
 * @param filePath - Absolute path to the source `.pdf` artwork file.
 * @returns Parsed `PDFDocument` when no RGB is found.
 * @throws {Error} When reading the file from disk via `fs.readFile` fails.
 * @throws {ArtworkRgbError} When RGB colour usage is detected.
 * @throws {ArtworkColorUndeterminedError} When inspection cannot determine colour spaces.
 */
export const inspectPdfFileRgb = async (
  filePath: string,
  options?: { targetColorSpace?: ArtworkTargetColorSpace },
): Promise<PDFDocument> => {
  const sourceBytes = await fs.readFile(filePath);
  const targetColorSpace = options?.targetColorSpace ?? 'CMYK';
  const result = await walkArtworkPdfBytes(sourceBytes, filePath);
  if (targetColorSpace === 'CMYK') {
    if (result.rgbFindings.length > 0) throw new ArtworkRgbError(filePath, result.rgbFindings);
  } else {
    reportForbiddenDeviceColorSpaces(result, filePath, targetColorSpace);
  }
  return loadPdfForInspection(sourceBytes, filePath);
};

/**
 * Inspects an `.eps` or `.pdf` artwork file on disk for RGB colour usage (AD-7).
 *
 * - `.eps`: generates a colour-preserving Ghostscript probe PDF, inspects its
 *   first page, and unconditionally deletes the temporary probe file.
 * - `.pdf`: reads and inspects the original first page directly.
 * - Other extensions (including raster formats handled by ImageMagick and `.ai`
 *   vector files, which are currently bypassed here): skipped.
 *
 * @param filePath - Absolute path to the source artwork file.
 * @returns Nothing when no RGB is found or the extension is not EPS/PDF.
 * @throws {Error} When temporary directory creation, EPS probe conversion, or reading the probe PDF fails.
 * @throws {ArtworkRgbError} When RGB colour usage is detected.
 * @throws {ArtworkColorUndeterminedError} When inspection cannot determine colour spaces.
 */
export const inspectArtworkFileRgb = async (
  filePath: string,
  options?: { rejectLegacyAi?: boolean; targetColorSpace?: ArtworkTargetColorSpace },
): Promise<void> => {
  const ext = extname(filePath).toLowerCase();
  const targetColorSpace = options?.targetColorSpace ?? 'CMYK';
  if (ext === '.eps') {
    const tempDir = await getTempDir();
    const probePath = join(tempDir, `probe_${randomUUID()}.pdf`);
    try {
      await convertArtworkToProbePdf(filePath, probePath);
      const probeBytes = await fs.readFile(probePath);
      if (targetColorSpace === 'CMYK') {
        const findings = await findRgbInArtworkFile(probeBytes, filePath);
        if (findings.length > 0) throw new ArtworkRgbError(filePath, findings);
      } else {
        const result = await walkArtworkPdfBytes(probeBytes, filePath);
        reportForbiddenDeviceColorSpaces(result, filePath, targetColorSpace);
      }
    } finally {
      await quietUnlinkAsync(probePath);
    }
    return;
  }
  if (ext === '.pdf' || (ext === '.ai' && (await isPdfCompatibleFile(filePath)))) {
    await inspectPdfFileRgb(filePath, { targetColorSpace });
    return;
  }
  if (ext === '.ai' && options?.rejectLegacyAi === true) {
    throw new Error(`R-ARTWORK-LEGACY-AI: non-PDF legacy .ai file rejected in PDF/X-4 mode: ${filePath}`);
  }
};
