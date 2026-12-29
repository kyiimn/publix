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

/** PDF/X-4p conformance identifier (ISO 15930-7 Annex A). */
export const GTS_PDFX_VERSION_PDFX4P = 'PDF/X-4p';

/** PDF/X-4 conformance mode identifier. */
export type Pdfx4ConformanceMode = 'PDF/X-4' | 'PDF/X-4p';

/** External OutputIntent ICC profile reference used by PDF/X-4p (Annex A). */
export type ExternalOutputProfileRef = {
  profileName: string;
  profileCs: 'GRAY' | 'RGB ' | 'CMYK';
  /** 32-character hex MD5 digest of the complete ICC profile (16 bytes). */
  checkSumHex: string;
  /** 8-character hex ICC header bytes 8..11 (e.g. `02100000`). */
  iccVersionHex: string;
  /** One or more http(s):// profile URLs. */
  urls: string[];
};

const resolvedCmykChannelCount = getIccColorSpaceChannelCount('CMYK');
if (resolvedCmykChannelCount === undefined) {
  throw new Error('Missing ICC channel count for CMYK');
}
const resolvedGrayChannelCount = getIccColorSpaceChannelCount('GRAY');
if (resolvedGrayChannelCount === undefined) {
  throw new Error('Missing ICC channel count for GRAY');
}
const resolvedRgbChannelCount = getIccColorSpaceChannelCount('RGB ');
if (resolvedRgbChannelCount === undefined) {
  throw new Error('Missing ICC channel count for RGB ');
}

/** Number of channels for a CMYK output profile stream (`/N`). */
export const CMYK_CHANNEL_COUNT = resolvedCmykChannelCount;

/** OutputIntent colour space families supported by PDF/X-4 (§6.4.1). */
export type OutputIntentColorSpace = 'CMYK' | 'Gray' | 'RGB';

/** Channel counts (`/DestOutputProfile /N`) for each OutputIntent colour space. */
export const OUTPUT_INTENT_CHANNEL_COUNTS: Readonly<Record<OutputIntentColorSpace, number>> = {
  CMYK: resolvedCmykChannelCount,
  Gray: resolvedGrayChannelCount,
  RGB: resolvedRgbChannelCount,
};

/**
 * Returns the ICC stream `/N` channel count for an OutputIntent colour space.
 *
 * @param colorSpace - OutputIntent colour space family.
 * @returns Channel count (CMYK=4, Gray=1, RGB=3).
 * @throws This function does not throw.
 */
export const getOutputIntentChannelCount = (colorSpace: OutputIntentColorSpace): number =>
  OUTPUT_INTENT_CHANNEL_COUNTS[colorSpace];

/**
 * Maps an ICC header colour-space signature to an OutputIntent family.
 *
 * @param iccColorSpace - ICC header signature (`'CMYK'`, `'GRAY'`, `'RGB '`).
 * @returns OutputIntent colour space, or `undefined` for other signatures.
 * @throws This function does not throw.
 */
export const outputIntentColorSpaceFromIcc = (iccColorSpace: string): OutputIntentColorSpace | undefined => {
  if (iccColorSpace === 'CMYK') return 'CMYK';
  if (iccColorSpace === 'GRAY') return 'Gray';
  if (iccColorSpace === 'RGB ') return 'RGB';
  return undefined;
};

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
  /** Embedded ICC output profile bytes (CMYK, Gray, or RGB). */
  iccProfile: Uint8Array;
  /** OutputIntent colour space; inferred from the ICC header when omitted. */
  colorSpace?: OutputIntentColorSpace;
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

/** JPEG 2000 (`JPXDecode`) artwork normalization policy. */
export type JpxPolicy = 'reencode' | 'preserve';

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
  /**
   * JPXDecode artwork handling: `'reencode'` (default, RIP-safe Flate) or
   * `'preserve'`. Preserve requires `allowJpxDecode: true` to explicitly
   * acknowledge PDF/X-4 validation of pass-through JPX streams
   * (ISO 15930-7 §6.27).
   */
  jpxPolicy?: JpxPolicy;
  /** Explicit PDF/X-4 validation opt-in for JPXDecode streams (§6.27). Required when `jpxPolicy: 'preserve'`. */
  allowJpxDecode?: boolean;
  /** PDF/X-4 conformance mode (`'PDF/X-4'` default or `'PDF/X-4p'`). */
  conformance?: Pdfx4ConformanceMode;
  /** Required when `conformance === 'PDF/X-4p'`. */
  externalProfileRef?: ExternalOutputProfileRef;
  /** Optional host-injected flag enabling `qpdf --check` during validation (AD-11). */
  qpdfCheck?: boolean;
};
