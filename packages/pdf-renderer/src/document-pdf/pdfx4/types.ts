/**
 * PDF/X-4 option contracts shared by the renderer and host applications.
 *
 * @module pdfx4/types
 */

import { getIccColorSpaceChannelCount } from '@publix/imaging';
import type { SpotColorPolicySetting } from '@publix/dto';

/** ICC registry URL required for registered PDF/X-4 OutputIntent entries. */
export const ICC_REGISTRY_URL = 'http://www.color.org';

/** PDF/X-4 version identifier written to Info and XMP metadata (ISO 15930-7). */
export const GTS_PDFX_VERSION = 'PDF/X-4';

const resolvedCmykChannelCount = getIccColorSpaceChannelCount('CMYK');
if (resolvedCmykChannelCount === undefined) {
  throw new Error('Missing ICC channel count for CMYK');
}

/** Number of channels for a CMYK output profile stream (`/N`). */
export const CMYK_CHANNEL_COUNT = resolvedCmykChannelCount;

/** PDF 1.6 §4.5.5 Separation colour-space array element count. */
export const SEPARATION_CS_ARRAY_LEN = 4;

/** Pattern matching a canonical 36-character UUID without a `uuid:` prefix. */
export const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Pattern matching a PDF indirect reference ID (`"<objNum> <gen> R"`). */
export const INDIRECT_REF_RE = /^(\d+) (\d+) R$/;

/** PDF/X-4 output intent supplied by the host (ICC bytes are injected). */
export type Pdfx4OutputIntent = {
  /** Registry reference name or describing string (non-empty). */
  outputConditionIdentifier: string;
  /** Human-readable printing condition description (recommended). */
  outputCondition?: string;
  /** Present only for registered conditions; the ICC registry URL. */
  registryName?: typeof ICC_REGISTRY_URL;
  /** Required when `registryName` is absent. */
  info?: string;
  /** Original ICC output device profile bytes (`prtr`, `CMYK`). */
  iccProfile: Uint8Array;
  /** Profile name for logging. */
  iccProfileName?: string;
};

/** How a missing glyph in the selected font is handled. */
export type MissingGlyphPolicy = 'error' | 'skip';

/**
 * Policy when a requested font family is missing from the embedded font map.
 * - `'fallback'` (default, plan A9 contract): fall back to the first embedded
 *   font, log a one-time warning, and check glyph coverage against it.
 * - `'error'`: fail immediately naming the missing font family.
 */
export type MissingFontPolicy = 'fallback' | 'error';

/** Spot colour handling policy. */
export type SpotColorPolicy = SpotColorPolicySetting;

/** PDF/X-4 output options accepted by `renderPdf`. */
export type Pdfx4Options = {
  outputIntent: Pdfx4OutputIntent;
  /** XMP `dc:title`. Must not be empty. */
  documentTitle: string;
  /** Deterministic seed for `xmpMM:DocumentID` (e.g. job uid/version). */
  documentKey?: string;
  missingGlyphPolicy?: MissingGlyphPolicy;
  /** Defaults to `'fallback'` (plan A9 contract). */
  missingFontPolicy?: MissingFontPolicy;
  /** Defaults to `convert-to-process` (CTS 4-plate TIFF compatible). */
  spotColorPolicy?: SpotColorPolicy;
  /** Assign standard IEC 61966-2.1 sRGB ICC profile to untagged RGB rasters before CMYK conversion. Defaults to `true`. */
  assumeSrgbForUntaggedRgb?: boolean;
  /** Reject non-PDF legacy Adobe Illustrator (.ai) files instead of bypassing AD-7 RGB probe. Defaults to `false`. */
  rejectLegacyAi?: boolean;
  /** Optional host-injected flag enabling `qpdf --check` during validation (AD-11). */
  qpdfCheck?: boolean;
};
