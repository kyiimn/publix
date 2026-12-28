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
} from 'pdf-lib';
import { createLogger, type LabColor, type SpotAlternateSpec } from '@publix/core';
import { readSpotRasterMetadata, srgbToLabD50 } from '@publix/imaging';
import type { PrintPostData } from 'layout-element/engine';
import type { RealImageInfo } from '../types.js';
import type { PlacedArtworkSpotSummary } from './resolve-ink-plan.js';

const logger = createLogger('CollectPlacedArtworks');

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

/** Placeholder CMYK used for Lab alternates whose ICC weights are resolved later. */
const PLACEHOLDER_CMYK = { c: 0, m: 0, y: 0, k: 0 };

/** Input to {@link collectPlacedArtworks}. */
export type CollectPlacedArtworksInput = {
  pages: PrintPostData[][];
  imageBaseDir?: string;
  enableExternalArtworkSpots?: boolean;
  realImages?: ReadonlyMap<string, RealImageInfo>;
};

/**
 * Decodes a raw PDF name token (including `#XX` escapes) into UTF-8 text.
 *
 * @param raw - Raw PDF name without leading slash.
 * @returns Decoded name text.
 * @throws This function does not throw.
 */
const decodeRawPdfName = (raw: string): string => {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charCodeAt(i);
    if (ch === 0x23 && i + 2 < raw.length) {
      const hex = raw.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(ch & 0xff);
  }
  return Buffer.from(bytes).toString('utf8');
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
 * Converts a PDF alternate-space descriptor and tint transform into a
 * {@link SpotAlternateSpec}.
 *
 * @param doc - Owning document.
 * @param alternateRaw - Alternate colour-space value (name or Lab array).
 * @param fnRaw - Tint transform function value.
 * @returns Decoded alternate spec.
 * @throws {Error} When the alternate colour space is unsupported.
 */
const resolvePdfAlternate = (
  doc: PDFDocument,
  alternateRaw: unknown,
  fnRaw: unknown,
): SpotAlternateSpec => {
  const alternate = alternateRaw instanceof PDFRef ? doc.context.lookup(alternateRaw) : alternateRaw;
  if (alternate instanceof PDFName) {
    const name = alternate.decodeText();
    const c1 = resolveFunctionC1(doc, fnRaw);
    if (name === 'DeviceCMYK') {
      const values = c1 !== undefined && c1.length >= 4 ? c1 : [0, 0, 0, 0];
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
      const gray = c1?.[0] ?? 0;
      return {
        model: 'cmyk',
        cmyk: { c: 0, m: 0, y: 0, k: Math.round((1 - Math.max(0, Math.min(1, gray))) * 255) },
      };
    }
    if (name === 'DeviceRGB') {
      const values = c1 !== undefined && c1.length >= 3 ? c1 : [0, 0, 0];
      return {
        model: 'lab',
        lab: srgbToLabD50({
          r: Math.round(Math.max(0, Math.min(1, values[0] ?? 0)) * 255),
          g: Math.round(Math.max(0, Math.min(1, values[1] ?? 0)) * 255),
          b: Math.round(Math.max(0, Math.min(1, values[2] ?? 0)) * 255),
        }),
        fallbackCmyk: PLACEHOLDER_CMYK,
      };
    }
    throw new Error(`collectPlacedArtworks: unsupported Separation alternate space /${name}`);
  }
  if (alternate instanceof PDFArray) {
    const head = alternate.lookup(0);
    if (head instanceof PDFName && head.decodeText() === 'Lab') {
      const values = resolveFunctionC1(doc, fnRaw);
      if (values === undefined || values.length < 3) {
        throw new Error('collectPlacedArtworks: Lab Separation is missing a Type 2 C1 colour');
      }
      const lab: LabColor = { l: values[0] ?? 0, a: values[1] ?? 0, b: values[2] ?? 0 };
      return { model: 'lab', lab, fallbackCmyk: PLACEHOLDER_CMYK };
    }
  }
  throw new Error('collectPlacedArtworks: unsupported Separation alternate space');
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
          addSummary(
            name.decodeText(),
            resolvePdfAlternate(doc, value.lookup(2), value.lookup(3)),
          );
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
                  addSummary(
                    sepName.decodeText(),
                    resolvePdfAlternate(doc, sep.lookup(2), sep.lookup(3)),
                  );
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
  const regex = /\/Separation\s+\/([^\s\[\]<>()/{}%]+)\s+\/(DeviceCMYK|DeviceRGB|DeviceGray)\s*\{\s*pop\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\}/g;
  for (const match of text.matchAll(regex)) {
    const rawName = match[1] as string;
    const spotName = decodeRawPdfName(rawName);
    if (seen.has(spotName)) continue;
    seen.add(spotName);
    const space = match[2] as string;
    const comps = [Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])];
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
      alternate = {
        model: 'lab',
        lab: srgbToLabD50({
          r: Math.round(Math.max(0, Math.min(1, comps[0] ?? 0)) * 255),
          g: Math.round(Math.max(0, Math.min(1, comps[1] ?? 0)) * 255),
          b: Math.round(Math.max(0, Math.min(1, comps[2] ?? 0)) * 255),
        }),
        fallbackCmyk: PLACEHOLDER_CMYK,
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
        if (error instanceof Error && error.message.startsWith('collectPlacedArtworks:')) throw error;
        throw error;
      }
    }
  }
  return summaries;
};
