/**
 * Collects spot-ink metadata from placed external artworks (PDF, EPS, AI,
 * PSD/PSB, TIFF) referenced by page image items, without decoding raster pixels
 * or modifying the documents (WU-SC03-P10).
 *
 * @module document-pdf/ink-plan/collect-placed-artworks
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFNumber,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';
import { createLogger, type LabColor, type SpotAlternateSpec } from '@publix/core';
import {
  getStandardSrgbIccProfile,
  inspectIccProfile,
  readSpotRasterMetadata,
  srgbToLabD50,
} from '@publix/imaging';
import type { PrintPostData } from 'layout-element/engine';
import type { RealImageInfo } from '../types.js';
import { decodePdfName } from '../pdf-object-tree.js';
import type { PlacedArtworkSpotSummary } from './resolve-ink-plan.js';

const logger = createLogger('CollectPlacedArtworks');

const SRGB_D50_PRIMARIES: Readonly<Record<'rXYZ' | 'gXYZ' | 'bXYZ', readonly [number, number, number]>> = {
  rXYZ: [0.436, 0.222, 0.014],
  gXYZ: [0.385, 0.717, 0.097],
  bXYZ: [0.143, 0.061, 0.714],
};
const SRGB_PRIMARY_TOLERANCE = 0.01;
const ICC_TAG_TABLE_OFFSET = 128;
const ICC_TAG_RECORD_SIZE = 12;

const readIccSig = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );

const readIccTagMap = (
  bytes: Uint8Array,
): Map<string, { offset: number; length: number }> => {
  const map = new Map<string, { offset: number; length: number }>();
  if (bytes.byteLength < ICC_TAG_TABLE_OFFSET + 4) return map;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tagCount = view.getUint32(ICC_TAG_TABLE_OFFSET, false);
  const tableEnd = ICC_TAG_TABLE_OFFSET + 4 + tagCount * ICC_TAG_RECORD_SIZE;
  if (tableEnd > bytes.byteLength) return map;
  for (let i = 0; i < tagCount; i += 1) {
    const rec = ICC_TAG_TABLE_OFFSET + 4 + i * ICC_TAG_RECORD_SIZE;
    const sig = readIccSig(bytes, rec);
    const offset = view.getUint32(rec + 4, false);
    const length = view.getUint32(rec + 8, false);
    if (offset + length <= bytes.byteLength) {
      map.set(sig, { offset, length });
    }
  }
  return map;
};

const readIccDescStrings = (
  bytes: Uint8Array,
  tag: { offset: number; length: number },
): string[] => {
  if (tag.length < 12) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const typeSig = readIccSig(bytes, tag.offset);
  if (typeSig === 'desc') {
    const asciiLen = view.getUint32(tag.offset + 8, false);
    if (asciiLen === 0 || 12 + asciiLen > tag.length) return [];
    const end = tag.offset + 12 + asciiLen;
    let text = '';
    for (let i = tag.offset + 12; i < end; i += 1) {
      const code = bytes[i] ?? 0;
      if (code === 0) break;
      text += String.fromCharCode(code);
    }
    return [text];
  }
  if (typeSig === 'mluc' && tag.length >= 16) {
    const recordCount = view.getUint32(tag.offset + 8, false);
    const recordSize = view.getUint32(tag.offset + 12, false);
    if (recordSize < 12) return [];
    const out: string[] = [];
    for (let i = 0; i < recordCount; i += 1) {
      const rec = tag.offset + 16 + i * recordSize;
      if (rec + 12 > tag.offset + tag.length) break;
      const strLen = view.getUint32(rec + 4, false);
      const strOff = view.getUint32(rec + 8, false);
      if (strOff + strLen > tag.length || strLen % 2 !== 0) continue;
      let text = '';
      for (let j = 0; j < strLen; j += 2) {
        const unit = view.getUint16(tag.offset + strOff + j, false);
        if (unit === 0) break;
        text += String.fromCharCode(unit);
      }
      out.push(text);
    }
    return out;
  }
  return [];
};

const readIccXyz = (
  bytes: Uint8Array,
  tag: { offset: number; length: number },
): [number, number, number] | undefined => {
  if (tag.length < 20 || readIccSig(bytes, tag.offset) !== 'XYZ ') return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [
    view.getInt32(tag.offset + 8, false) / 65536,
    view.getInt32(tag.offset + 12, false) / 65536,
    view.getInt32(tag.offset + 16, false) / 65536,
  ];
};

const isVerifiedSrgbIccProfile = (profileBytes: Uint8Array): boolean => {
  const standardSrgb = getStandardSrgbIccProfile();
  if (
    profileBytes.length === standardSrgb.length
    && profileBytes.every((byte, index) => byte === standardSrgb[index])
  ) {
    return true;
  }
  const tags = readIccTagMap(profileBytes);
  const descTag = tags.get('desc');
  if (descTag === undefined) return false;
  const descStrings = readIccDescStrings(profileBytes, descTag);
  const hasSrgbDesc = descStrings.some((raw) => {
    const normalized = raw.toLowerCase().trim().replace(/\s+/g, ' ');
    return normalized === 'srgb'
      || normalized.includes('srgb iec61966-2.1')
      || /\bsrgb\b/.test(normalized);
  });
  if (!hasSrgbDesc) return false;
  for (const tagName of ['rXYZ', 'gXYZ', 'bXYZ'] as const) {
    const tag = tags.get(tagName);
    if (tag === undefined) return false;
    const xyz = readIccXyz(profileBytes, tag);
    if (xyz === undefined) return false;
    const expected = SRGB_D50_PRIMARIES[tagName];
    for (let i = 0; i < 3; i += 1) {
      if (Math.abs((xyz[i] ?? 0) - (expected[i] ?? 0)) > SRGB_PRIMARY_TOLERANCE) {
        return false;
      }
    }
  }
  return true;
};

/** Extensions whose spot metadata can be collected from placed artworks. */
const SUPPORTED_EXTENSIONS: ReadonlySet<string> = new Set([
  '.pdf',
  '.eps',
  '.ai',
  '.psd',
  '.psb',
  '.tif',
  '.tiff',
]);

/** Input to {@link collectPlacedArtworks}. */
export type CollectPlacedArtworksInput = {
  pages: PrintPostData[][];
  imageBaseDir?: string;
  enableExternalArtworkSpots?: boolean;
  realImages?: ReadonlyMap<string, RealImageInfo>;
};

/**
 * Reads a numeric PDF array into numbers.
 *
 * @param doc - Owning document for reference resolution.
 * @param raw - Candidate array/value.
 * @returns Numeric values, or `undefined` when not a numeric array.
 * @throws This function does not throw.
 */
const readNumberArray = (doc: PDFDocument, raw: unknown): number[] | undefined => {
  const value = raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
  if (!(value instanceof PDFArray)) return undefined;
  const out: number[] = [];
  for (let i = 0; i < value.size(); i += 1) {
    const item = value.lookup(i);
    if (!(item instanceof PDFNumber)) return undefined;
    out.push(item.asNumber());
  }
  return out;
};

/**
 * Resolves a Separation/DeviceN tint transform's C0/C1 arrays from a dict or
 * function stream dictionary.
 *
 * @param doc - Owning document.
 * @param raw - Function value.
 * @returns C1 components when available.
 * @throws This function does not throw.
 */
const resolveFunctionC1 = (doc: PDFDocument, raw: unknown): number[] | undefined => {
  const fn = raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
  if (fn instanceof PDFDict) {
    return readNumberArray(doc, fn.get(PDFName.of('C1')));
  }
  if (fn instanceof PDFStream) {
    return readNumberArray(doc, fn.dict.get(PDFName.of('C1')));
  }
  return undefined;
};

/**
 * Decodes a PDF stream's profile bytes, handling FlateDecode and other
 * pdf-lib-supported filters.
 *
 * @param stream - Raw or logical PDF stream.
 * @returns Decoded bytes, or `undefined` when the stream cannot be decoded.
 * @throws This function does not catch caller errors; it returns `undefined` on failure.
 */
const readPdfStreamBytes = (stream: PDFRawStream | PDFStream): Uint8Array | undefined => {
  try {
    if (stream instanceof PDFRawStream) {
      return decodePDFRawStream(stream).decode();
    }
    return stream.getContents();
  } catch {
    return undefined;
  }
};

/**
 * Converts a PDF alternate-space descriptor and tint transform into a
 * {@link SpotAlternateSpec}.
 *
 * @param doc - Owning document.
 * @param alternateRaw - Alternate colour-space value (name or array).
 * @param fnRaw - Tint transform function value.
 * @param spotName - Spot name for warning diagnostics.
 * @returns Decoded alternate spec, or `null` when safely skipped.
 * @throws This function does not throw (unsupported/non-Type-2 cases warn and return `null`).
 */
const resolvePdfAlternate = (
  doc: PDFDocument,
  alternateRaw: unknown,
  fnRaw: unknown,
  spotName: string,
): SpotAlternateSpec | null => {
  const skip = (): null => {
    logger.warn('collectPlacedArtworks: skipping Separation with non-Type-2 or unsupported alternate space', {
      spotName,
    });
    return null;
  };
  const alternate = alternateRaw instanceof PDFRef ? doc.context.lookup(alternateRaw) : alternateRaw;
  if (alternate instanceof PDFName) {
    const name = alternate.decodeText();
    const c1 = resolveFunctionC1(doc, fnRaw);
    if (c1 === undefined) return skip();
    if (name === 'DeviceCMYK') {
      const values = c1.length >= 4 ? c1 : [0, 0, 0, 0];
      return {
        model: 'cmyk',
        cmyk: {
          c: Math.round(Math.max(0, Math.min(1, values[0] ?? 0)) * 255),
          m: Math.round(Math.max(0, Math.min(1, values[1] ?? 0)) * 255),
          y: Math.round(Math.max(0, Math.min(1, values[2] ?? 0)) * 255),
          k: Math.round(Math.max(0, Math.min(1, values[3] ?? 0)) * 255),
        },
      };
    }
    if (name === 'DeviceGray') {
      const gray = c1[0] ?? 0;
      return {
        model: 'cmyk',
        cmyk: { c: 0, m: 0, y: 0, k: Math.round((1 - Math.max(0, Math.min(1, gray))) * 255) },
      };
    }
    if (name === 'DeviceRGB') {
      // PDF DeviceRGB is device-dependent; warn that the sRGB D50 conversion
      // is an explicit assumption rather than an embedded-profile transform.
      logger.warn('collectPlacedArtworks: DeviceRGB Separation alternate assumed sRGB for Lab conversion', {
        spotName,
      });
      const values = c1.length >= 3 ? c1 : [0, 0, 0];
      return {
        model: 'lab',
        lab: srgbToLabD50({
          r: Math.round(Math.max(0, Math.min(1, values[0] ?? 0)) * 255),
          g: Math.round(Math.max(0, Math.min(1, values[1] ?? 0)) * 255),
          b: Math.round(Math.max(0, Math.min(1, values[2] ?? 0)) * 255),
        }),
      };
    }
    return skip();
  }
  if (alternate instanceof PDFArray) {
    const head = alternate.lookup(0);
    if (head instanceof PDFName) {
      const headName = head.decodeText();
      if (headName === 'Lab') {
        const values = resolveFunctionC1(doc, fnRaw);
        if (values === undefined || values.length < 3) return skip();
        const lab: LabColor = { l: values[0] ?? 0, a: values[1] ?? 0, b: values[2] ?? 0 };
        return { model: 'lab', lab };
      }
      if (headName === 'ICCBased') {
        const stream = alternate.lookup(1);
        if (!(stream instanceof PDFRawStream) && !(stream instanceof PDFStream)) return skip();
        const nRaw = stream.dict.lookup(PDFName.of('N'));
        let channels: number | undefined = nRaw instanceof PDFNumber ? nRaw.asNumber() : undefined;
        if (channels === undefined) {
          const alternateSpace = stream.dict.lookup(PDFName.of('Alternate'));
          if (alternateSpace instanceof PDFName) {
            const altName = alternateSpace.decodeText();
            if (altName === 'DeviceGray') channels = 1;
            else if (altName === 'DeviceRGB') channels = 3;
            else if (altName === 'DeviceCMYK') channels = 4;
          }
        }
        const values = resolveFunctionC1(doc, fnRaw);
        if (channels === undefined || values === undefined) return skip();
        if (channels === 4 && values.length >= 4) {
          return {
            model: 'cmyk',
            cmyk: {
              c: Math.round(Math.max(0, Math.min(1, values[0] ?? 0)) * 255),
              m: Math.round(Math.max(0, Math.min(1, values[1] ?? 0)) * 255),
              y: Math.round(Math.max(0, Math.min(1, values[2] ?? 0)) * 255),
              k: Math.round(Math.max(0, Math.min(1, values[3] ?? 0)) * 255),
            },
          };
        }
        if (channels === 3 && values.length >= 3) {
          const profileBytes = readPdfStreamBytes(stream);
          if (profileBytes === undefined) {
            logger.warn('collectPlacedArtworks: skipping 3-channel ICCBased alternate with unreadable embedded ICC profile', {
              spotName,
            });
            return skip();
          }
          let profileInfo: ReturnType<typeof inspectIccProfile>;
          try {
            profileInfo = inspectIccProfile(profileBytes, { allowNewerVersion: true });
          } catch (error) {
            logger.warn('collectPlacedArtworks: skipping 3-channel ICCBased alternate with invalid/unverified ICC profile', {
              spotName,
              error: error instanceof Error ? error.message : String(error),
            });
            return skip();
          }
          if (profileInfo.colorSpace === 'Lab ') {
            const lab: LabColor = {
              l: values[0] ?? 0,
              a: values[1] ?? 0,
              b: values[2] ?? 0,
            };
            return { model: 'lab', lab };
          }
          if (profileInfo.colorSpace !== 'RGB ') {
            logger.warn('collectPlacedArtworks: skipping 3-channel ICCBased alternate with non-RGB/non-Lab ICC profile', {
              spotName,
              colorSpace: profileInfo.colorSpace,
            });
            return skip();
          }
          if (!isVerifiedSrgbIccProfile(profileBytes)) {
            logger.warn('collectPlacedArtworks: skipping 3-channel ICCBased alternate with non-sRGB/unverified RGB ICC profile', {
              spotName,
            });
            return skip();
          }
          return {
            model: 'lab',
            lab: srgbToLabD50({
              r: Math.round(Math.max(0, Math.min(1, values[0] ?? 0)) * 255),
              g: Math.round(Math.max(0, Math.min(1, values[1] ?? 0)) * 255),
              b: Math.round(Math.max(0, Math.min(1, values[2] ?? 0)) * 255),
            }),
          };
        }
        if (channels === 1 && values.length >= 1) {
          const gray = values[0] ?? 0;
          return {
            model: 'cmyk',
            cmyk: {
              c: 0,
              m: 0,
              y: 0,
              k: Math.round((1 - Math.max(0, Math.min(1, gray))) * 255),
            },
          };
        }
        return skip();
      }
    }
  }
  return skip();
};

/**
 * Scans a PDF document's indirect object graph for `/Separation` and
 * `/DeviceN` spot definitions.
 *
 * @param bytes - PDF bytes.
 * @returns Collected spot summaries.
 * @throws {Error} On malformed PDFs or unsupported spot colour spaces.
 */
const scanPdfSpots = async (bytes: Uint8Array): Promise<PlacedArtworkSpotSummary[]> => {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const summaries: PlacedArtworkSpotSummary[] = [];
  const seenNames = new Set<string>();
  const seenRefs = new Set<string>();

  const addSummary = (name: string, alternate: SpotAlternateSpec, solidity?: number): void => {
    if (seenNames.has(name)) return;
    seenNames.add(name);
    summaries.push({
      spotName: name,
      alternate,
      ...(solidity !== undefined && { solidity }),
      sourceFormat: 'pdf',
    });
  };

  const visit = (value: unknown): void => {
    if (value instanceof PDFRef) {
      const key = value.toString();
      if (seenRefs.has(key)) return;
      seenRefs.add(key);
      visit(doc.context.lookup(value));
      return;
    }
    if (value instanceof PDFRawStream) {
      visit(value.dict);
      return;
    }
    if (value instanceof PDFStream) {
      visit(value.dict);
      return;
    }
    if (value instanceof PDFDict) {
      for (const key of value.keys()) visit(value.get(key));
      return;
    }
    if (!(value instanceof PDFArray)) return;
    if (value.size() >= 2) {
      const head = value.lookup(0);
      if (head instanceof PDFName && head.decodeText() === 'Separation') {
        const name = value.lookup(1);
        if (name instanceof PDFName) {
          const spotName = name.decodeText();
          const alt = resolvePdfAlternate(doc, value.lookup(2), value.lookup(3), spotName);
          if (alt !== null) addSummary(spotName, alt);
        }
      } else if (head instanceof PDFName && head.decodeText() === 'DeviceN') {
        const attributes = value.lookup(4);
        if (attributes instanceof PDFDict) {
          const colorants = attributes.lookup(PDFName.of('Colorants'));
          if (colorants instanceof PDFDict) {
            for (const [, colorantRef] of colorants.entries()) {
              const sep = colorantRef instanceof PDFRef ? doc.context.lookup(colorantRef) : colorantRef;
              if (sep instanceof PDFArray && sep.size() >= 4) {
                const sepName = sep.lookup(1);
                if (sepName instanceof PDFName) {
                  const spotName = sepName.decodeText();
                  const alt = resolvePdfAlternate(doc, sep.lookup(2), sep.lookup(3), spotName);
                  if (alt !== null) addSummary(spotName, alt);
                }
              }
            }
          }
        }
      }
    }
    for (let i = 0; i < value.size(); i += 1) visit(value.lookup(i));
  };

  for (const [, obj] of doc.context.enumerateIndirectObjects()) visit(obj);
  return summaries;
};

/**
 * Scans EPS/PostScript bytes for inline `/Separation` color space definitions.
 *
 * @param bytes - EPS/PS bytes.
 * @returns Collected spot summaries.
 * @throws This function does not throw.
 */
const scanPostScriptSpots = (bytes: Uint8Array): PlacedArtworkSpotSummary[] => {
  const text = Buffer.from(bytes).toString('latin1');
  const summaries: PlacedArtworkSpotSummary[] = [];
  const seen = new Set<string>();
  const regex = /\/Separation\s+\/([^\s\[\]<>()/{}%]+)\s+\/(DeviceCMYK|DeviceRGB|DeviceGray)\s*\{\s*pop\s+([-\d.\s]+?)\s*\}/g;
  for (const match of text.matchAll(regex)) {
    const rawName = match[1] as string;
    const spotName = decodePdfName(rawName);
    if (seen.has(spotName)) continue;
    const space = match[2] as string;
    const rawNumbers = (match[3] as string).trim();
    if (rawNumbers.length === 0) continue;
    const numTokens = rawNumbers.split(/\s+/).map(Number);
    if (numTokens.some((value) => !Number.isFinite(value))) continue;
    const expectedArity = space === 'DeviceCMYK' ? 4 : space === 'DeviceRGB' ? 3 : 1;
    if (numTokens.length !== expectedArity) continue;
    seen.add(spotName);
    const comps = numTokens;
    let alternate: SpotAlternateSpec;
    if (space === 'DeviceCMYK') {
      alternate = {
        model: 'cmyk',
        cmyk: {
          c: Math.round(Math.max(0, Math.min(1, comps[0] ?? 0)) * 255),
          m: Math.round(Math.max(0, Math.min(1, comps[1] ?? 0)) * 255),
          y: Math.round(Math.max(0, Math.min(1, comps[2] ?? 0)) * 255),
          k: Math.round(Math.max(0, Math.min(1, comps[3] ?? 0)) * 255),
        },
      };
    } else if (space === 'DeviceRGB') {
      logger.warn('collectPlacedArtworks: assuming sRGB for EPS /Separation DeviceRGB alternate', {
        spotName,
      });
      alternate = {
        model: 'lab',
        lab: srgbToLabD50({
          r: Math.round(Math.max(0, Math.min(1, comps[0] ?? 0)) * 255),
          g: Math.round(Math.max(0, Math.min(1, comps[1] ?? 0)) * 255),
          b: Math.round(Math.max(0, Math.min(1, comps[2] ?? 0)) * 255),
        }),
      };
    } else {
      const gray = comps[0] ?? 0;
      alternate = {
        model: 'cmyk',
        cmyk: { c: 0, m: 0, y: 0, k: Math.round((1 - Math.max(0, Math.min(1, gray))) * 255) },
      };
    }
    summaries.push({
      spotName,
      alternate,
      sourceFormat: 'eps',
    });
  }
  // Detect unsupported PostScript DeviceN and non-simple tint transforms so
  // spots are never silently omitted from the placed-artwork summary.
  const deviceNMatches = [...text.matchAll(/\/DeviceN\s*\[([^\]]*)\]/g)];
  if (deviceNMatches.length > 0) {
    const colorants: string[] = [];
    for (const match of deviceNMatches) {
      const body = match[1] ?? '';
      for (const nameMatch of body.matchAll(/\/([^\s/[\]()<>%{}]+)/g)) {
        const decoded = decodePdfName(nameMatch[1] ?? '');
        if (decoded.length > 0) colorants.push(decoded);
      }
    }
    const uniqueColorants = [...new Set(colorants)];
    const covered = new Set(summaries.map((summary) => summary.spotName));
    const unresolved = uniqueColorants.filter((name) => !covered.has(name));
    logger.warn(
      'collectPlacedArtworks: PostScript DeviceN color space uses an unsupported/aggregate tint transform; verify per-colorant spot definitions',
      { colorants: unresolved.length > 0 ? unresolved : uniqueColorants },
    );
  } else if (/\/DeviceN\b/.test(text)) {
    logger.warn(
      'collectPlacedArtworks: PostScript DeviceN color space uses an unsupported/aggregate tint transform; verify per-colorant spot definitions',
      { colorants: [] },
    );
  }
  const separationMatches = [...text.matchAll(/\/Separation\b/g)];
  const simpleSeparationCount = [...text.matchAll(regex)].length;
  if (separationMatches.length > simpleSeparationCount) {
    logger.warn(
      'collectPlacedArtworks: skipping PostScript /Separation with a non-simple or unsupported tintTransform; per-spot metadata may be incomplete',
      {
        totalSeparations: separationMatches.length,
        parsedSimpleSeparations: simpleSeparationCount,
      },
    );
  }
  return summaries;
};

/**
 * Scans one artwork file for spot definitions.
 *
 * @param filePath - Absolute path to the artwork.
 * @returns Spot summaries.
 * @throws {Error} On malformed recognised files or unsupported spot colour spaces.
 */
const scanArtworkFile = async (filePath: string): Promise<PlacedArtworkSpotSummary[]> => {
  const ext = path.extname(filePath).toLowerCase();
  const bytes = new Uint8Array(await fs.readFile(filePath));
  if (ext === '.psd' || ext === '.psb' || ext === '.tif' || ext === '.tiff') {
    const meta = await readSpotRasterMetadata(bytes, { strict: true });
    if (meta === null) return [];
    const sourceFormat = ext === '.psd' || ext === '.psb' ? 'psd' : 'tiff';
    return meta.spotChannels.map((ink) => ({
      spotName: ink.spotName,
      alternate: ink.alternate,
      ...(ink.solidity !== undefined && { solidity: ink.solidity }),
      sourceFormat,
    }));
  }
  if (bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-') {
    return scanPdfSpots(bytes);
  }
  const sourceFormat = ext === '.ai' ? 'ai' : 'eps';
  return scanPostScriptSpots(bytes).map((s) => ({ ...s, sourceFormat }));
};

/**
 * Collects spot-ink summaries from all placed image items when external
 * artwork spot preservation is enabled.
 *
 * @param input - Page data, optional base directory, existing real-image map, and flag.
 * @returns De-duplicated placed artwork spot summaries.
 * @throws {Error} On malformed or unsupported external artwork metadata when enabled.
 *
 * @example
 * ```ts
 * const placed = await collectPlacedArtworks({
 *   pages,
 *   enableExternalArtworkSpots: true,
 *   realImages,
 * });
 * ```
 */
export const collectPlacedArtworks = async (
  input: CollectPlacedArtworksInput,
): Promise<PlacedArtworkSpotSummary[]> => {
  if (input.enableExternalArtworkSpots !== true) return [];
  const summaries: PlacedArtworkSpotSummary[] = [];
  const scannedPaths = new Set<string>();

  const toSummary = (
    ink: NonNullable<PrintPostData['placedSpotInks']>[number],
  ): PlacedArtworkSpotSummary => ({
    spotName: ink.spotName,
    alternate: ink.alternate,
    ...(ink.solidity !== undefined && { solidity: ink.solidity }),
    ...(ink.sourceFormat !== undefined && { sourceFormat: ink.sourceFormat }),
  });

  for (const page of input.pages) {
    for (const post of page) {
      if (post.placedSpotInks !== undefined) {
        summaries.push(...post.placedSpotInks.map(toSummary));
        continue;
      }
      if (post.data.type !== 'image') continue;
      const data = post.data as { id?: string; url?: string };
      const id = data.id ?? (data.url !== undefined && !data.url.startsWith('data:') ? data.url : undefined);
      if (id === undefined || id.length === 0) continue;
      if (/^(?:data:|https?:|blob:)/i.test(id)) continue;
      const resolvedFromMap = input.realImages?.get(id)?.absolutePath;
      const candidate = resolvedFromMap
        ?? (input.imageBaseDir !== undefined && !path.isAbsolute(id)
          ? path.resolve(input.imageBaseDir, id)
          : path.resolve(id));
      const ext = path.extname(candidate).toLowerCase();
      if (!SUPPORTED_EXTENSIONS.has(ext)) continue;
      if (scannedPaths.has(candidate)) continue;
      scannedPaths.add(candidate);
      try {
        summaries.push(...(await scanArtworkFile(candidate)));
      } catch (error) {
        logger.debug('Failed to read placed artwork spot metadata', { path: candidate, error });
        throw error;
      }
    }
  }
  return summaries;
};
