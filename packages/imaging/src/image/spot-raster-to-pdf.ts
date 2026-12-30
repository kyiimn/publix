/**
 * Native raster spot-colour → PDF emitter (WU-SC03-07, "raster half").
 *
 * Builds a single-page PDF containing the raster embedded as a native
 * `/DeviceN` (or `/Separation`) Image XObject, so PSD/PSB/TIFF spot channels
 * and duotone inks survive without ImageMagick `-colorspace CMYK` flattening.
 *
 * This module reuses the single-source builders in
 * `src/pdf/spot-color-space.ts` (name encoding, Type 2/4 `TintTransform`,
 * `/Separation`/`/DeviceN` colour spaces) and the ICC transform in
 * `src/color/icc-transform.ts`; it never duplicates those mechanisms.
 *
 * @module image/spot-raster-to-pdf
 */

import { promises as fs } from 'node:fs';
import { PDFDocument, PDFName } from 'pdf-lib';
import type { PDFPage, PDFRef } from 'pdf-lib';
import {
  PDF_PROCESS_COLORANT_NAMES,
  PDF_PROCESS_COLORANT_ORDER,
  createLogger,
  isFileValid,
  quietUnlinkAsync,
} from '@publix/core';
import type { CMYKColor, LabColor, SpotAlternateSpec } from '@publix/core';
import {
  transformLabPlanesToCmykWithIcc,
  transformLabToCmykWithIcc,
  transformRgbPlanesToCmykWithIcc,
} from '../color/icc-transform.js';
import { runWithTempIccFile } from '../color/icc-temp-file.js';
import { createPdfColorSpaceFactory } from '../pdf/spot-color-space.js';
import type { PdfColorSpaceFactory } from '../pdf/spot-color-space.js';
import { getImageMeta } from './image-meta.js';
import {
  evaluateDuotoneCurve,
  parseSpotRaster,
  unpremultiplySample,
} from './psd-tiff-spot-parser.js';
import type {
  ParsedAlphaChannel,
  ParsedDuotoneInk,
  ParsedSpotRaster,
} from './psd-tiff-spot-parser.js';
import type { Pdfx4ArtworkOptions } from './image-to-pdf.js';

const logger = createLogger('SpotRasterToPdf');

/** Fallback DPI when neither options nor container metadata provide one. */
const DEFAULT_DPI = 72;

/** Standard CMYK process colourant count. */
const CMYK_PLANES = 4;

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

/** Options accepted by {@link convertSpotRasterToPdfToFile}. */
export type SpotRasterToPdfOptions = {
  /** PDF/X artwork options (OutputIntent ICC is required when any ink alternate is Lab). */
  pdfx4?: Pdfx4ArtworkOptions;
  /** Target PDF/X profile for emitted colour spaces (defaults to `pdfx4.profile` or `'pdfx4'`). */
  profile?: 'pdfx4' | 'pdfx1a';
  /** Fallback DPI for page-size calculation when the container has no resolution metadata. */
  dpi?: number;
};

/* ------------------------------------------------------------------ */
/* Internal types                                                      */
/* ------------------------------------------------------------------ */

/** A spot/duotone ink whose alternate and CMYK tint weights are fully resolved. */
type ResolvedInk = {
  spotName: string;
  /** Effective alternate space (Lab kept for PDF/X-4, forced to CMYK for PDF/X-1a). */
  alternate: SpotAlternateSpec;
  /** Exact CMYK tint weights (ICC-resolved when the alternate is Lab). */
  cmyk: CMYKColor;
  solidity?: number;
};

/** Input ink record (spot channel or duotone ink) before Lab→CMYK resolution. */
type InkSource = {
  spotName: string;
  alternate: SpotAlternateSpec;
  solidity?: number;
};

/** One `/DeviceN` colourant definition (process or spot). */
type DeviceNColorant = {
  name: string;
  type: 'process' | 'spot';
  alternate?: SpotAlternateSpec;
  cmyk?: CMYKColor;
  solidity?: number;
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** Maximum sample value for a bit depth (1 → 1, 8 → 255, 16 → 65535). */
const maxSample = (bitsPerComponent: 1 | 8 | 16): number =>
  bitsPerComponent === 16 ? 0xffff : bitsPerComponent === 8 ? 0xff : 1;

/** Byte width of one sample for a bit depth (16-bit uses big-endian pairs). */
const bytesPerSample = (bitsPerComponent: 1 | 8 | 16): number =>
  bitsPerComponent === 16 ? 2 : 1;

/**
 * Packs uncompressed 1-bit sample values (one value per byte, 0/1) into PDF
 * MSB-first scanlines. Each row is padded to a byte boundary, and a row holds
 * `widthPx * componentsPerPixel` bits (ISO 32000-1 §8.9.3 / Table 89).
 *
 * @param samples - Row-major sample values; any non-zero value is a 1 bit.
 * @param widthPx - Image width in pixels.
 * @param componentsPerPixel - Interleaved components per pixel.
 * @returns Packed bytes (`ceil(widthPx * componentsPerPixel / 8)` per row).
 * @throws {Error} When dimensions are invalid or the sample count is not row-aligned.
 *
 * @example
 * ```ts
 * pack1BitSamples(new Uint8Array([1, 0, 1, 0, 0, 0, 0, 0, 1]), 3, 3);
 * // [0b10100000, 0b10000000]
 * ```
 */
const pack1BitSamples = (
  samples: ArrayLike<number>,
  widthPx: number,
  componentsPerPixel: number,
): Uint8Array => {
  if (!Number.isInteger(widthPx) || widthPx <= 0) {
    throw new Error(`Invalid 1-bit image width: ${String(widthPx)}`);
  }
  if (!Number.isInteger(componentsPerPixel) || componentsPerPixel <= 0) {
    throw new Error(`Invalid 1-bit component count: ${String(componentsPerPixel)}`);
  }
  const rowSamples = widthPx * componentsPerPixel;
  if (samples.length % rowSamples !== 0) {
    throw new Error(
      `1-bit sample count ${samples.length} is not a multiple of row samples ${rowSamples}`,
    );
  }
  const rows = samples.length / rowSamples;
  const rowBytes = Math.ceil(rowSamples / 8);
  const out = new Uint8Array(rows * rowBytes);
  for (let row = 0; row < rows; row += 1) {
    const inBase = row * rowSamples;
    const outBase = row * rowBytes;
    for (let bit = 0; bit < rowSamples; bit += 1) {
      if (samples[inBase + bit] !== 0) {
        out[outBase + (bit >> 3)] = (out[outBase + (bit >> 3)] as number)
          | (1 << (7 - (bit & 7)));
      }
    }
  }
  return out;
};

/**
 * Selects the alpha channel used as `/SMask`: the transparency channel when
 * present, otherwise the first alpha channel.
 *
 * @param alphaChannels - Parsed alpha channels.
 * @returns The selected alpha channel, or `undefined` when there are none.
 * @throws This function does not throw.
 */
const selectAlpha = (
  alphaChannels: readonly ParsedAlphaChannel[],
): ParsedAlphaChannel | undefined => {
  if (alphaChannels.length === 0) return undefined;
  return alphaChannels.find((alpha) => alpha.isTransparency) ?? alphaChannels[0];
};

/**
 * Serializes a single planar channel into PDF sample bytes.
 *
 * 8-bit planes are already byte-aligned; 1-bit planes are row-major MSB-first
 * bit-packed (padded to byte boundary per row); 16-bit planes are emitted as
 * 2-byte big-endian samples per the PDF image sample encoding.
 *
 * @param plane - Planar channel data.
 * @param bitsPerComponent - Source bit depth.
 * @param widthPx - Image width in pixels (required for 1-bit row packing).
 * @returns Big-endian sample bytes (16-bit), packed MSB-first rows (1-bit), or the byte plane verbatim (8-bit).
 * @throws {RangeError|Error} If `bitsPerComponent === 1` and `widthPx` is invalid or `plane.length` is not a multiple of `widthPx`.
 */
const planeToSampleBytes = (
  plane: Uint8Array | Uint16Array,
  bitsPerComponent: 1 | 8 | 16,
  widthPx: number,
): Uint8Array => {
  if (bitsPerComponent === 16) {
    const out = new Uint8Array(plane.length * 2);
    const view = new DataView(out.buffer);
    for (let i = 0; i < plane.length; i += 1) {
      view.setUint16(i * 2, plane[i] as number, false);
    }
    return out;
  }
  if (bitsPerComponent === 1) {
    return pack1BitSamples(plane, widthPx, 1);
  }
  return plane instanceof Uint8Array ? plane : new Uint8Array(plane);
};

/**
 * Interleaves ordered colour/spot planes into one big-endian sample stream,
 * unpremultiplying against an associated alpha when requested.
 *
 * @param planes - Output planes in pixel channel order (PDF ink polarity).
 * @param bitsPerComponent - Source bit depth.
 * @param widthPx - Image width in pixels (required for 1-bit row packing).
 * @param alpha - Associated alpha channel (when unpremultiplying).
 * @param unpremultiply - True when the source carries associated alpha.
 * @param flattenToPaper - Composite onto paper and quantize to 8 bits.
 * @returns Interleaved sample bytes (`pixelCount × planes × bytesPerSample`).
 * @throws This function does not throw.
 */
const buildInterleavedSamples = (
  planes: Array<Uint8Array | Uint16Array>,
  bitsPerComponent: 1 | 8 | 16,
  widthPx: number,
  alpha: Uint8Array | Uint16Array | undefined,
  unpremultiply: boolean,
  flattenToPaper: boolean,
): Uint8Array => {
  const max = maxSample(bitsPerComponent);
  // PDF/X-1a forbids 16-bit samples (PDF 1.3/1.4); quantize flattened output to 8-bit.
  const outBits: 1 | 8 | 16 = flattenToPaper ? 8 : bitsPerComponent;
  const maxOut = maxSample(outBits);
  const pixelCount = planes[0]?.length ?? 0;
  if (outBits === 1) {
    const bits = new Uint8Array(pixelCount * planes.length);
    let bitOffset = 0;
    for (let px = 0; px < pixelCount; px += 1) {
      const a = alpha?.[px];
      for (const plane of planes) {
        let sample = plane[px] as number;
        if (unpremultiply && a !== undefined) {
          sample = unpremultiplySample(sample, a, max);
        }
        bits[bitOffset] = sample > 0 ? 1 : 0;
        bitOffset += 1;
      }
    }
    return pack1BitSamples(bits, widthPx, planes.length);
  }
  const sampleWidth = bytesPerSample(outBits);
  const out = new Uint8Array(pixelCount * planes.length * sampleWidth);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (let px = 0; px < pixelCount; px += 1) {
    const a = alpha?.[px];
    for (const plane of planes) {
      let sample = plane[px] as number;
      if (flattenToPaper) {
        // Associated ink samples already contain the alpha factor. The upper
        // bound is equivalent to clipping the straight sample before compositing.
        // PDF/X-1a forbids 16-bit samples (PDF 1.3/1.4); quantize flattened output to 8-bit.
        const ink = a === undefined ? sample : unpremultiply ? Math.min(sample, a) : sample * a / max;
        sample = Math.round(ink * maxOut / max);
      } else if (unpremultiply && a !== undefined) {
        sample = unpremultiplySample(sample, a, max);
      }
      if (sampleWidth === 2) view.setUint16(offset, sample, false);
      else out[offset] = sample;
      offset += sampleWidth;
    }
  }
  return out;
};

/**
 * Rebuilds associated-alpha RGB/Lab base planes as straight samples before ICC
 * conversion. Alpha-zero pixels use opaque paper/neutral values so CMYK
 * conversion produces no ink; Lab chroma is unpremultiplied around its mid.
 *
 * @param raster - Parsed RGB/Lab raster carrying associated alpha.
 * @param alpha - Associated alpha plane.
 * @returns Straight base planes matching the source sample depth.
 * @throws {Error} When a base plane is missing.
 */
const straightBasePlanesForAssociatedAlpha = (
  raster: ParsedSpotRaster,
  alpha: Uint8Array | Uint16Array,
): Array<Uint8Array | Uint16Array> => {
  const max = maxSample(raster.bitsPerComponent);
  const mid = Math.ceil(max / 2);
  const result: Array<Uint8Array | Uint16Array> = [];
  for (let planeIndex = 0; planeIndex < 3; planeIndex += 1) {
    const plane = raster.planes[planeIndex];
    if (plane === undefined) {
      throw new Error(`${raster.mode.toUpperCase()} PSD is missing a base colour plane`);
    }
    const straight = plane instanceof Uint16Array
      ? new Uint16Array(plane.length)
      : new Uint8Array(plane.length);
    for (let i = 0; i < plane.length; i += 1) {
      const a = alpha[i] ?? 0;
      const sample = plane[i] as number;
      if (raster.mode === 'rgb') {
        const value = a === 0 ? max : unpremultiplySample(sample, a, max);
        (straight as Uint8Array | Uint16Array)[i] = value;
      } else if (planeIndex === 0) {
        const value = a === 0 ? max : unpremultiplySample(sample, a, max);
        (straight as Uint8Array | Uint16Array)[i] = value;
      } else {
        const value = a === 0
          ? mid
          : Math.min(max, Math.max(0, Math.round(mid + ((sample - mid) * max) / a)));
        (straight as Uint8Array | Uint16Array)[i] = value;
      }
    }
    result.push(straight);
  }
  return result;
};

/**
 * Rebuilds associated-alpha spot tint planes as straight ink samples.
 *
 * @param raster - Parsed raster carrying associated alpha.
 * @param alpha - Associated alpha plane.
 * @returns Straight spot planes matching the source sample depth.
 * @throws {Error} When a spot plane is missing.
 */
const straightSpotPlanesForAssociatedAlpha = (
  raster: ParsedSpotRaster,
  alpha: Uint8Array | Uint16Array,
): Array<Uint8Array | Uint16Array> => {
  const max = maxSample(raster.bitsPerComponent);
  return raster.spots.map((spot) => {
    const plane = raster.planes[spot.planeIndex];
    if (plane === undefined) {
      throw new Error(`Spot channel "${spot.spotName}" is missing a plane`);
    }
    const straight = plane instanceof Uint16Array
      ? new Uint16Array(plane.length)
      : new Uint8Array(plane.length);
    for (let i = 0; i < plane.length; i += 1) {
      const a = alpha[i] ?? 0;
      (straight as Uint8Array | Uint16Array)[i] =
        a === 0 ? 0 : unpremultiplySample(plane[i] as number, a, max);
    }
    return straight;
  });
};

/**
 * Builds interleaved duotone ink samples from the tone/density plane.
 *
 * For each pixel `d = tone / max` (0 = white, 1 = black); each ink channel is
 * `round(evaluateDuotoneCurve(curve, d) * max)`.
 *
 * @param tone - Tone/density plane (0 = white, max = black).
 * @param inks - Duotone inks (with transfer curves) in channel order.
 * @param bitsPerComponent - Source bit depth.
 * @param widthPx - Image width in pixels (required for 1-bit row packing).
 * @param alpha - Associated alpha channel (when unpremultiplying).
 * @param unpremultiply - True when the source carries associated alpha.
 * @param flattenToPaper - Composite onto paper and quantize to 8 bits.
 * @returns Interleaved ink sample bytes.
 * @throws This function does not throw.
 */
const buildDuotoneSamples = (
  tone: Uint8Array | Uint16Array,
  inks: readonly ParsedDuotoneInk[],
  bitsPerComponent: 1 | 8 | 16,
  widthPx: number,
  alpha: Uint8Array | Uint16Array | undefined,
  unpremultiply: boolean,
  flattenToPaper: boolean,
): Uint8Array => {
  const max = maxSample(bitsPerComponent);
  // PDF/X-1a forbids 16-bit samples; flatten output is always 8-bit.
  const outBits: 1 | 8 | 16 = flattenToPaper ? 8 : bitsPerComponent;
  const maxOut = maxSample(outBits);
  if (outBits === 1) {
    const bits = new Uint8Array(tone.length * inks.length);
    let bitOffset = 0;
    for (let px = 0; px < tone.length; px += 1) {
      let toneSample = tone[px] as number;
      const a = alpha?.[px];
      if (unpremultiply && a !== undefined) {
        toneSample = unpremultiplySample(toneSample, a, max);
      }
      const density = toneSample / max;
      for (const ink of inks) {
        bits[bitOffset] = evaluateDuotoneCurve(ink.curve, density) > 0 ? 1 : 0;
        bitOffset += 1;
      }
    }
    return pack1BitSamples(bits, widthPx, inks.length);
  }
  const sampleWidth = bytesPerSample(outBits);
  const out = new Uint8Array(tone.length * inks.length * sampleWidth);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (let px = 0; px < tone.length; px += 1) {
    let toneSample = tone[px] as number;
    const a = alpha?.[px];
    if (unpremultiply && a !== undefined) {
      toneSample = flattenToPaper
        ? (a > 0 ? Math.min(max, toneSample * max / a) : 0)
        : unpremultiplySample(toneSample, a, max);
    }
    const density = toneSample / max;
    for (const ink of inks) {
      const tint = evaluateDuotoneCurve(ink.curve, density);
      const sample = Math.round(flattenToPaper
        ? tint * (a === undefined ? 1 : a / max) * maxOut
        : tint * max);
      if (sampleWidth === 2) view.setUint16(offset, sample, false);
      else out[offset] = sample;
      offset += sampleWidth;
    }
  }
  return out;
};

/**
 * Resolves page DPI: explicit `options.dpi`, parsed container DPI (PSD IRB
 * 1005 / TIFF XResolution+ResolutionUnit), string-path ImageMagick metadata,
 * then 72.
 *
 * @param options - Caller options.
 * @param input - Source file path or bytes.
 * @param parsedDpi - DPI already extracted from the container header.
 * @returns Positive DPI value.
 * @throws This function does not throw.
 */
const resolveDpi = async (
  options: SpotRasterToPdfOptions | undefined,
  input: string | Uint8Array,
  parsedDpi?: number,
): Promise<number> => {
  const explicit = options?.dpi;
  if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) {
    return explicit;
  }
  if (parsedDpi !== undefined && Number.isFinite(parsedDpi) && parsedDpi > 0) {
    return parsedDpi;
  }
  if (typeof input === 'string') {
    const meta = await getImageMeta(input);
    if (Number.isFinite(meta.dpi) && meta.dpi > 0) return meta.dpi;
  }
  return DEFAULT_DPI;
};

/**
 * Converts RGB/Lab PSD base planes to CMYK through a real OutputIntent ICC
 * transform (no ImageMagick CMYK flattening fallback).
 *
 * @param raster - Parsed RGB/Lab raster.
 * @param pdfx4 - PDF/X artwork options carrying the OutputIntent ICC profile.
 * @returns Four CMYK planes in PDF ink polarity.
 * @throws {Error} When no OutputIntent ICC profile is supplied.
 */
const convertBasePlanesToCmyk = async (
  raster: ParsedSpotRaster,
  pdfx4: Pdfx4ArtworkOptions | undefined,
): Promise<Array<Uint8Array | Uint16Array>> => {
  const iccProfile = pdfx4?.outputIntentIccProfile;
  if (iccProfile === undefined) {
    throw new Error(
      `${raster.mode.toUpperCase()} PSD with spot channels requires a PDF/X OutputIntent ICC profile to convert base channels to CMYK`,
    );
  }
  return runWithTempIccFile(iccProfile, async (iccPath) => {
    if (raster.mode === 'rgb') {
      const r = raster.planes[0];
      const g = raster.planes[1];
      const b = raster.planes[2];
      if (r === undefined || g === undefined || b === undefined) {
        throw new Error('RGB PSD/TIFF is missing a base colour plane');
      }
      let sourceIccProfile = raster.iccProfile;
      if (sourceIccProfile === undefined || sourceIccProfile.byteLength === 0) {
        if (pdfx4?.assumeSrgbForUntaggedRgb !== true) {
          throw new Error(
            'Untagged RGB PSD/TIFF with spot channels has no embedded ICC profile; embed an RGB ICC profile or explicitly enable assumeSrgbForUntaggedRgb (ISO 15930-7:2010 / ISO 15930-1:2001)',
          );
        }
        sourceIccProfile = pdfx4.srgbIccProfile;
      }
      const cmyk = await transformRgbPlanesToCmykWithIcc(
        { r, g, b },
        raster.width,
        raster.height,
        iccPath,
        sourceIccProfile !== undefined ? { sourceIccProfile } : undefined,
      );
      return [cmyk.c, cmyk.m, cmyk.y, cmyk.k];
    }
    const lPlane = raster.planes[0];
    const aPlane = raster.planes[1];
    const bPlane = raster.planes[2];
    if (lPlane === undefined || aPlane === undefined || bPlane === undefined) {
      throw new Error('Lab PSD is missing a base colour plane');
    }
    const cmyk = await transformLabPlanesToCmykWithIcc(
      { l: lPlane, a: aPlane, b: bPlane },
      raster.width,
      raster.height,
      iccPath,
    );
    return [cmyk.c, cmyk.m, cmyk.y, cmyk.k];
  });
};

/* ------------------------------------------------------------------ */
/* Lab → CMYK resolution                                               */
/* ------------------------------------------------------------------ */

/**
 * Resolves each ink's effective alternate space and exact CMYK tint weights.
 *
 * Lab alternates are converted through the OutputIntent ICC in one batch call;
 * when `profile === 'pdfx1a'` the effective alternate is forced to CMYK because
 * PDF/X-1a forbids Lab alternates (ISO 15930-1 §6.3.3).
 *
 * @param inks - Input ink records.
 * @param pdfx4 - PDF/X artwork options (OutputIntent ICC).
 * @param forceCmykAlternate - True for PDF/X-1a (Lab → CMYK alternate).
 * @returns Resolved inks in input order.
 * @throws {Error} When a Lab alternate exists but no OutputIntent ICC is supplied.
 */
const resolveInkAlternates = async (
  inks: readonly InkSource[],
  pdfx4: Pdfx4ArtworkOptions | undefined,
  forceCmykAlternate: boolean,
): Promise<ResolvedInk[]> => {
  const labIndices: number[] = [];
  inks.forEach((ink, index) => {
    if (ink.alternate.model === 'lab') labIndices.push(index);
  });

  let labToCmyk: CMYKColor[] = [];
  if (labIndices.length > 0) {
    if (pdfx4?.outputIntentIccProfile === undefined) {
      throw new Error(
        'Lab spot-colour alternate requires a PDF/X OutputIntent ICC profile to resolve exact CMYK weights',
      );
    }
    const labs: LabColor[] = labIndices.map((index) => {
      const alternate = inks[index]?.alternate;
      return (alternate as { model: 'lab'; lab: LabColor }).lab;
    });
    labToCmyk = await runWithTempIccFile(
      pdfx4.outputIntentIccProfile,
      (iccPath) => transformLabToCmykWithIcc(labs, iccPath),
    );
  }

  const resolved: ResolvedInk[] = [];
  let labIndex = 0;
  for (const ink of inks) {
    let alternate = ink.alternate;
    let cmyk: CMYKColor;
    if (alternate.model === 'cmyk') {
      cmyk = alternate.cmyk;
    } else {
      const converted = labToCmyk[labIndex];
      labIndex += 1;
      if (converted === undefined) {
        throw new Error(`Failed to resolve Lab alternate CMYK for spot colour "${ink.spotName}"`);
      }
      cmyk = converted;
      if (forceCmykAlternate) {
        alternate = { model: 'cmyk', cmyk };
      }
    }
    resolved.push({
      spotName: ink.spotName,
      alternate,
      cmyk,
      ...(ink.solidity !== undefined && { solidity: ink.solidity }),
    });
  }
  return resolved;
};

/* ------------------------------------------------------------------ */
/* PDF colour-space / image emission                                   */
/* ------------------------------------------------------------------ */

/**
 * Builds and registers the `/DeviceN` colour-space array for a set of resolved inks.
 *
 * Spot colorants carry their effective alternate (Lab for PDF/X-4, CMYK for
 * PDF/X-1a) plus exact CMYK tint weights; process colorants carry no alternate.
 * `/MixingHints /Solidities` is omitted because this emitter has no explicit
 * printing-order information and ISO 32000-1 Table 73 requires `/PrintingOrder`
 * whenever `/Solidities` is present (no fabricated order).
 *
 * @param doc - Target PDF document.
 * @param factory - Colour-space factory.
 * @param resolved - Resolved inks (spot colorants) in order.
 * @param colorantOrder - Explicit DeviceN channel order (process + spot, or spot-only).
 * @returns Registered `/DeviceN` colour-space array reference.
 * @throws {Error} When a colourant is missing a name or resolved weight.
 */
const buildDeviceNColorSpace = (
  doc: PDFDocument,
  factory: PdfColorSpaceFactory,
  resolved: readonly ResolvedInk[],
  colorantOrder: readonly string[] | undefined,
): PDFRef => {
  const processNames = new Set<string>(PDF_PROCESS_COLORANT_NAMES);
  const colorants: DeviceNColorant[] = [];
  const resolvedByName = new Map(resolved.map((ink) => [ink.spotName, ink]));
  const order = colorantOrder ?? resolved.map((ink) => ink.spotName);

  for (const name of order) {
    if (processNames.has(name)) {
      colorants.push({ name, type: 'process' });
      continue;
    }
    const ink = resolvedByName.get(name);
    if (ink === undefined) {
      throw new Error(`DeviceN colorant "${name}" has no resolved ink definition`);
    }
    colorants.push({
      name: ink.spotName,
      type: 'spot',
      alternate: ink.alternate,
      cmyk: ink.cmyk,
      ...(ink.solidity !== undefined && { solidity: ink.solidity }),
    });
  }

  // ISO 32000-1 Table 73: `/Solidities` shall be accompanied by
  // `/PrintingOrder`. This emitter has no explicit printing order, so emit
  // neither rather than fabricating one.
  const array = factory.getDeviceNArray({ colorants });
  return doc.context.register(array);
};

/** Result of embedding the main image (and optional `/SMask`) in a document. */
type EmbeddedImage = {
  imageRef: PDFRef;
  smaskRef?: PDFRef;
};

/**
 * Embeds the raster as a `/DeviceN` Image XObject (CMYK + spot, spot-only, or
 * duotone) with an optional `/SMask` grayscale alpha companion.
 *
 * @param doc - Target PDF document.
 * @param factory - Colour-space factory scoped to `doc`.
 * @param raster - Parsed spot raster.
 * @param resolved - Resolved ink alternates/weights (duotone: matches `duotone.inks` order; cmyk: matches `spots` order).
 * @returns Registered main image ref and optional `/SMask` ref.
 * @throws {Error} On a missing plane/ink or unsupported colourant combination.
 */
const embedRasterImage = async (
  doc: PDFDocument,
  factory: PdfColorSpaceFactory,
  raster: ParsedSpotRaster,
  resolved: readonly ResolvedInk[],
  pdfx4: Pdfx4ArtworkOptions | undefined,
  profile: 'pdfx1a' | 'pdfx4',
): Promise<EmbeddedImage> => {
  const { bitsPerComponent: bpc, width, height } = raster;
  const alpha = selectAlpha(raster.alphaChannels);
  const unpremultiply = alpha?.associated === true;
  const flattenToPaper = profile === 'pdfx1a';
  // PDF/X-1a forbids 16-bit samples; flatten output is always 8-bit.
  const outBpc: 1 | 8 | 16 = flattenToPaper ? 8 : bpc;

  let sampleBytes: Uint8Array;
  let colorSpace: PDFRef;

  if (raster.mode === 'duotone') {
    const inks = raster.duotone?.inks ?? [];
    const tone = raster.planes[0];
    if (tone === undefined || inks.length === 0) {
      throw new Error('Duotone raster has no tone plane or ink definitions');
    }
    sampleBytes = buildDuotoneSamples(
      tone, inks, bpc, width, alpha?.data, unpremultiply, flattenToPaper,
    );

    if (inks.length === 1) {
      const ink = resolved[0];
      if (ink === undefined) {
        throw new Error('Duotone ink has no resolved alternate');
      }
      colorSpace = factory.getSeparationRef({
        spotName: ink.spotName,
        alternate: ink.alternate,
        ...(ink.solidity !== undefined && { solidity: ink.solidity }),
      });
    } else {
      colorSpace = buildDeviceNColorSpace(doc, factory, resolved, undefined);
    }
  } else {
    // CMYK/RGB/Lab mode (with spots).
    const firstSpotPlane = raster.spots[0]?.planeIndex ?? CMYK_PLANES;
    const basePlaneCount = raster.mode === 'cmyk' ? CMYK_PLANES : 3;
    const hasProcess = raster.mode !== 'cmyk' || firstSpotPlane >= CMYK_PLANES;

    const orderedPlanes: Array<Uint8Array | Uint16Array> = [];
    const spotNames: string[] = [];

    let rasterForCmyk = raster;
    let straightSpotPlanes: Array<Uint8Array | Uint16Array> | undefined;
    let unpremultiplyForSamples = unpremultiply;
    if (
      (raster.mode === 'rgb' || raster.mode === 'lab') &&
      unpremultiply &&
      alpha !== undefined
    ) {
      const straightBase = straightBasePlanesForAssociatedAlpha(raster, alpha.data);
      rasterForCmyk = {
        ...raster,
        planes: [...straightBase, ...raster.planes.slice(3)],
      };
      straightSpotPlanes = straightSpotPlanesForAssociatedAlpha(raster, alpha.data);
      unpremultiplyForSamples = false;
    }

    if (raster.mode === 'rgb' || raster.mode === 'lab') {
      const converted = await convertBasePlanesToCmyk(rasterForCmyk, pdfx4);
      orderedPlanes.push(...converted);
    } else if (hasProcess) {
      for (let i = 0; i < basePlaneCount; i += 1) {
        const plane = raster.planes[i];
        if (plane === undefined) {
          throw new Error('CMYK raster is missing a process colour plane');
        }
        orderedPlanes.push(plane);
      }
    }

    raster.spots.forEach((spot, index) => {
      const plane = straightSpotPlanes?.[index] ?? raster.planes[spot.planeIndex];
      const ink = resolved[index];
      if (plane === undefined || ink === undefined) {
        throw new Error(`Spot channel "${spot.spotName}" is missing a plane or resolved ink`);
      }
      orderedPlanes.push(plane);
      spotNames.push(spot.spotName);
    });

    sampleBytes = buildInterleavedSamples(
      orderedPlanes,
      bpc,
      width,
      alpha?.data,
      unpremultiplyForSamples,
      flattenToPaper,
    );
    const colorantOrder = hasProcess ? [...PDF_PROCESS_COLORANT_ORDER, ...spotNames] : [...spotNames];
    colorSpace = buildDeviceNColorSpace(doc, factory, resolved, colorantOrder);
  }

  const imageStream = doc.context.flateStream(sampleBytes, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: width,
    Height: height,
    ColorSpace: colorSpace,
    BitsPerComponent: outBpc,
  });

  let smaskRef: PDFRef | undefined;
  if (!flattenToPaper && alpha !== undefined) {
    const smaskStream = doc.context.flateStream(
      planeToSampleBytes(alpha.data, bpc, width),
      {
        Type: 'XObject',
        Subtype: 'Image',
        Width: width,
        Height: height,
        ColorSpace: PDFName.of('DeviceGray'),
        BitsPerComponent: bpc,
      },
    );
    smaskRef = doc.context.register(smaskStream);
    imageStream.dict.set(PDFName.of('SMask'), smaskRef);
  }

  const imageRef = doc.context.register(imageStream);
  return smaskRef !== undefined ? { imageRef, smaskRef } : { imageRef };
};

/**
 * Draws the image XObject onto the page at its physical size using raw
 * operators (`q` / `cm` / `Do` / `Q`) so the colour space is never rewritten.
 *
 * @param doc - Target PDF document.
 * @param page - Target page.
 * @param imageRef - Registered image XObject reference.
 * @param widthPt - Image width in points.
 * @param heightPt - Image height in points.
 * @throws This function does not throw.
 */
const drawImageOnPage = (
  doc: PDFDocument,
  page: PDFPage,
  imageRef: PDFRef,
  widthPt: number,
  heightPt: number,
): void => {
  const key = page.node.newXObject('Im', imageRef);
  const content = [
    'q',
    `${widthPt} 0 0 ${heightPt} 0 0 cm`,
    `/${key.decodeText()} Do`,
    'Q',
  ].join('\n');
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(content)));
};

/**
 * Emits a parsed spot raster as a native `/DeviceN`/`/Separation` PDF.
 *
 * @param raster - Parsed spot raster.
 * @param inputPath - Source file path (for DPI fallback).
 * @param outputPath - Destination PDF path.
 * @param options - PDF/X artwork options and DPI fallback.
 * @returns True when a spot/duotone PDF was written.
 * @throws {Error} On unsupported mode, missing ICC for Lab alternates, or missing output.
 */
export const emitSpotRasterPdf = async (
  raster: ParsedSpotRaster,
  inputPath: string | Uint8Array,
  outputPath: string,
  options?: SpotRasterToPdfOptions,
): Promise<boolean> => {
  const mode = raster.mode;
  if (mode === 'grayscale') return false;
  if ((mode === 'cmyk' || mode === 'rgb' || mode === 'lab') && raster.spots.length === 0) return false;

  const profile = options?.profile ?? options?.pdfx4?.profile ?? 'pdfx4';
  const forceCmykAlternate = profile === 'pdfx1a';
  const inkSources: InkSource[] =
    mode === 'duotone'
      ? (raster.duotone?.inks ?? []).map((ink) => ({
          spotName: ink.spotName,
          alternate: ink.alternate,
          ...(ink.solidity !== undefined && { solidity: ink.solidity }),
        }))
      : raster.spots.map((spot) => ({
          spotName: spot.spotName,
          alternate: spot.alternate,
          ...(spot.solidity !== undefined && { solidity: spot.solidity }),
        }));

  const resolved = await resolveInkAlternates(inkSources, options?.pdfx4, forceCmykAlternate);

  const dpi = await resolveDpi(options, inputPath, raster.dpi);
  const widthPt = (raster.width * 72) / dpi;
  const heightPt = (raster.height * 72) / dpi;

  const doc = await PDFDocument.create();
  const factory = createPdfColorSpaceFactory(doc, { profile });
  const { imageRef, smaskRef } = await embedRasterImage(
    doc,
    factory,
    raster,
    resolved,
    options?.pdfx4,
    profile,
  );

  const page = doc.addPage([widthPt, heightPt]);
  if (profile === 'pdfx4' && smaskRef !== undefined) {
    const groupDict = doc.context.obj({
      Type: 'Group',
      S: 'Transparency',
      CS: 'DeviceCMYK',
    });
    page.node.set(PDFName.of('Group'), groupDict);
  }
  drawImageOnPage(doc, page, imageRef, widthPt, heightPt);

  let succeeded = false;
  try {
    const rawPdfBytes = await doc.save({ useObjectStreams: profile !== 'pdfx1a' });
    const targetMinorByte = profile === 'pdfx1a' ? 0x33 : 0x36; // '3' (1.3) or '6' (1.6)
    if (
      rawPdfBytes.length >= 8 &&
      rawPdfBytes[0] === 0x25 && // %
      rawPdfBytes[1] === 0x50 && // P
      rawPdfBytes[2] === 0x44 && // D
      rawPdfBytes[3] === 0x46 && // F
      rawPdfBytes[4] === 0x2d && // -
      rawPdfBytes[5] === 0x31 && // 1
      rawPdfBytes[6] === 0x2e    // .
    ) {
      rawPdfBytes[7] = targetMinorByte;
    }
    await fs.writeFile(outputPath, rawPdfBytes);
    if (!(await isFileValid(outputPath))) {
      throw new Error(`Spot raster conversion produced missing or empty output: ${outputPath}`);
    }
    succeeded = true;
  } finally {
    if (!succeeded) await quietUnlinkAsync(outputPath);
  }
  return true;
};

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Builds a single-page PDF containing the raster embedded as a native `/DeviceN`
 * or `/Separation` Image XObject (no ImageMagick CMYK flattening).
 *
 * Returns `false` when the source has no spot channels and is not duotone (the
 * caller keeps the legacy ImageMagick path), and `true` when it wrote the PDF.
 *
 * @param inputPath - Absolute path to a `.psd`/`.psb`/`.tif`/`.tiff` file.
 * @param outputPath - Destination single-page PDF path.
 * @param options - Optional PDF/X artwork options and DPI fallback.
 * @returns `true` when a spot/duotone PDF was written, `false` otherwise.
 * @throws {Error} On a malformed/unsupported file, a Lab alternate without an
 *   OutputIntent ICC profile, or a missing/empty output file.
 *
 * @example
 * ```ts
 * const wrote = await convertSpotRasterToPdfToFile(
 *   '/data/artwork.psd',
 *   '/tmp/out.pdf',
 *   { pdfx4: { outputIntentProfileId, outputIntentIccProfile, spotColorPolicy: 'preserve' } },
 * );
 * // wrote === true when the PSD carried a spot channel or duotone inks
 * ```
 */
export const convertSpotRasterToPdfToFile = async (
  input: string | Uint8Array,
  outputPath: string,
  options?: SpotRasterToPdfOptions,
): Promise<boolean> => {
  let raster: ParsedSpotRaster;
  try {
    raster = await parseSpotRaster(input, {
      assumeSrgbForUntaggedRgb: options?.pdfx4?.assumeSrgbForUntaggedRgb === true,
    });
  } catch (error) {
    logger.debug('Failed to parse spot raster', { input, error });
    throw error;
  }
  return emitSpotRasterPdf(raster, input, outputPath, options);
};
