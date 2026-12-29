/**
 * PDF/X-1a (2001 / 2003) option contracts and identification constants.
 *
 * @module pdfx1a/types
 */

import type {
  MissingFontPolicy,
  MissingGlyphPolicy,
  Pdfx4OutputIntent,
  SpotColorPolicy,
} from '../pdfx4/types.js';

/** Supported PDF/X-1a edition years. */
export const PDFX1A_VERSIONS = ['2001', '2003'] as const;

/** PDF/X-1a edition selector (`'2001'` = ISO 15930-1, `'2003'` = ISO 15930-4). */
export type Pdfx1aVersion = (typeof PDFX1A_VERSIONS)[number];

/** Default PDF/X-1a edition preserving existing behavior. */
export const DEFAULT_PDFX1A_VERSION: Pdfx1aVersion = '2001';

/** PDF/X-1a:2001 compliant header version (PDF 1.3). */
export const PDFX1A_PDF_HEADER_VERSION = '%PDF-1.3';

/** PDF/X-1a:2003 compliant header version (PDF 1.4). */
export const PDFX1A_2003_PDF_HEADER_VERSION = '%PDF-1.4';

/** `GTS_PDFXVersion` Info value for PDF/X-1:2001 (ISO 15930-1). */
export const GTS_PDFX_VERSION_PDFX1 = 'PDF/X-1:2001';

/** `GTS_PDFXConformance` Info value for PDF/X-1a:2001 (ISO 15930-1). */
export const GTS_PDFX_CONFORMANCE_PDFX1A = 'PDF/X-1a:2001';

/** `GTS_PDFXVersion` Info value for PDF/X-1a:2003 (ISO 15930-4 §6.7). */
export const GTS_PDFX_VERSION_PDFX1A_2003 = 'PDF/X-1a:2003';

/** Per-edition normative constants for PDF/X-1a stamping and validation. */
export type Pdfx1aVersionSpec = {
  readonly version: Pdfx1aVersion;
  readonly label: string;
  readonly pdfHeaderVersion: string;
  readonly maxCatalogPdfVersion: number;
  /** True when header must exactly match `pdfHeaderVersion` (2001); false per ISO 15930-4 §5 (2003). */
  readonly enforceExactHeaderVersion: boolean;
  /** True when Catalog `/Version` must not exceed `maxCatalogPdfVersion` (2001); false per ISO 15930-4 §5 (2003). */
  readonly enforceMaxCatalogPdfVersion: boolean;
  readonly gtsPdfxVersion: string;
  readonly gtsPdfxConformance?: string;
  readonly allowOutputIntentInfo: boolean;
  readonly allowCatalogMetadata: boolean;
  /** True when `DestOutputProfile` must contain `AtoB1Tag` (ISO 15930-1 §6.3.2); false in ISO 15930-4 §6.2.2. */
  readonly requireA2B1Tag: boolean;
};

/** Normative spec lookup table keyed by PDF/X-1a edition. */
export const PDFX1A_VERSION_SPECS: Readonly<Record<Pdfx1aVersion, Pdfx1aVersionSpec>> = {
  '2001': {
    version: '2001',
    label: 'PDF/X-1a:2001',
    pdfHeaderVersion: PDFX1A_PDF_HEADER_VERSION,
    maxCatalogPdfVersion: 1.3,
    enforceExactHeaderVersion: true,
    enforceMaxCatalogPdfVersion: true,
    gtsPdfxVersion: GTS_PDFX_VERSION_PDFX1,
    gtsPdfxConformance: GTS_PDFX_CONFORMANCE_PDFX1A,
    allowOutputIntentInfo: false,
    allowCatalogMetadata: false,
    requireA2B1Tag: true,
  },
  '2003': {
    version: '2003',
    label: 'PDF/X-1a:2003',
    pdfHeaderVersion: PDFX1A_2003_PDF_HEADER_VERSION,
    maxCatalogPdfVersion: 1.4,
    enforceExactHeaderVersion: false,
    enforceMaxCatalogPdfVersion: false,
    gtsPdfxVersion: GTS_PDFX_VERSION_PDFX1A_2003,
    allowOutputIntentInfo: true,
    allowCatalogMetadata: true,
    requireA2B1Tag: false,
  },
};

/**
 * Resolves normative PDF/X-1a constants for the requested edition.
 *
 * @param version - `'2001'` (default) or `'2003'`.
 * @returns Edition spec table entry.
 * @throws {Error} When `version` is not `'2001'` or `'2003'`.
 */
export const resolvePdfx1aVersionSpec = (
  version: Pdfx1aVersion = DEFAULT_PDFX1A_VERSION,
): Pdfx1aVersionSpec => {
  if (version !== '2001' && version !== '2003') {
    throw new Error(`Pdfx1a: unsupported version "${String(version)}" (expected "2001" or "2003")`);
  }
  return PDFX1A_VERSION_SPECS[version];
};

/** Flatten subprocess timeout (ms), allowing for page-rasterization headroom. */
export const PDFX1A_FLATTEN_TIMEOUT_MS = 600_000;

/** Flatten settings for the PDF/X-1a pipeline. */
export type Pdfx1aFlattenOptions = {
  /** Flatten raster resolution in DPI (range per `@publix/dto` constants). */
  dpi: number;
  /** Flatten quality (0–100). */
  quality: number;
  /** Optional RIP stitching clip bleed in points (0..5; default 0.5). */
  clipBleedPt?: number;
};

/** PDF/X-1a output conditions; ICC bytes and flatten values are finalized by the caller. */
export type Pdfx1aOptions = {
  outputIntent: Pdfx4OutputIntent;
  /** Info `/Title`. Must not be empty. */
  documentTitle: string;
  /** Deterministic document identifier (e.g. job uid). */
  documentKey?: string;
  missingGlyphPolicy?: MissingGlyphPolicy;
  /** Missing font-family handling (`'fallback'` default; `'error'` fails fast). */
  missingFontPolicy?: MissingFontPolicy;
  spotColorPolicy?: SpotColorPolicy;
  /**
   * Assign standard IEC 61966-2.1 sRGB ICC profile to untagged RGB rasters before
   * CMYK conversion, logging structured warning `R-ARTWORK-UNTAGGED-RGB`.
   * `renderPdf` defaults this to `true` as the DTP publication pipeline default
   * for ordinary unprofiled web/photo RGB images. Low-level APIs
   * (`image-to-pdf.ts`, `psd-tiff-spot-parser.ts`) default to `false`
   * (fail-closed) and require explicit opt-in.
   */
  assumeSrgbForUntaggedRgb?: boolean;
  /** Reject non-PDF legacy Adobe Illustrator (.ai) files instead of bypassing AD-7 RGB probe. Defaults to `false`. */
  rejectLegacyAi?: boolean;
  /** PDF/X-1a edition (`'2001'` default = ISO 15930-1, `'2003'` = ISO 15930-4). */
  version?: Pdfx1aVersion;
  flatten: Pdfx1aFlattenOptions;
  qpdfCheck?: boolean;
};
