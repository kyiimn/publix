/**
 * Compatibility adapter bridging `fontkit@2.x` with `pdf-lib@1.17.1`.
 *
 * `fontkit@2.0.0` replaced `subset.encodeStream()` (Node Readable) with
 * synchronous `subset.encode(): Uint8Array`. `pdf-lib@1.17.1`'s
 * `CustomFontSubsetEmbedder.serializeFont()` still calls `subset.encodeStream()`.
 *
 * @module document-pdf/fontkit-adapter
 */

import { Readable } from 'node:stream';
import * as fontkit from 'fontkit';
import type { PDFDocument } from 'pdf-lib';

type PdfLibFontkit = Parameters<PDFDocument['registerFontkit']>[0];

type FontkitSubsetLike = {
  encode: () => Uint8Array;
  encodeStream?: () => Readable;
  glyphs?: unknown[];
  includeGlyph?: (glyph: number | FontkitGlyphLike) => number;
};

/** Optional metadata passed from the parent font to {@link attachEncodeStream}. */
export type AttachEncodeStreamOptions = {
  /** Whether the parent font is CFF/OpenType-CFF (`CFF ` table present). */
  isCff?: boolean;
  /** Total glyph count of the parent font (`font.numGlyphs`). */
  numGlyphs?: number;
};

type FontkitGlyphLike = {
  id?: number;
  codePoints?: number[];
};

type FontkitFontLike = {
  createSubset?: () => FontkitSubsetLike;
  getVariation?: (...args: unknown[]) => unknown;
  getGlyph?: (glyphId: number, codePoints?: number[]) => FontkitGlyphLike | null | undefined;
  fonts?: unknown[];
  cff?: unknown;
  numGlyphs?: number;
};

type FontkitBacking = {
  create: (buffer: Buffer, postscriptName?: string) => unknown;
};

const WRAPPED_MARKER = Symbol('pdfLibFontkitWrapped');

/**
 * Prevents `foliojs/fontkit#232`: `CFFSubset.encode()` throws
 * `RangeError [ERR_OUT_OF_RANGE]` (`writeUInt8(-1)`) when encoding a CFF subset
 * that contains only GID 0 (`.notdef`) with zero user glyphs (e.g. an unused
 * OTF font embedded in a chunk or all glyphs skipped).
 *
 * Including GID 1 produces a valid 2-glyph CFF stream without affecting
 * non-empty subsets or TrueType fonts.
 */
const ensureNonEmptyCffSubset = (
  subset: FontkitSubsetLike,
  options?: AttachEncodeStreamOptions,
): void => {
  if (options?.isCff !== true) return;
  if ((options.numGlyphs ?? 0) <= 1) return;
  if (!Array.isArray(subset.glyphs) || subset.glyphs.length > 1) return;
  if (typeof subset.includeGlyph === 'function') {
    subset.includeGlyph(1);
  }
};

/**
 * Ensures a `fontkit@2.x` subset object exposes `encodeStream()` for `pdf-lib@1.17.1`.
 *
 * @param subset - Subset instance returned by `font.createSubset()`.
 * @param options - Optional CFF/glyph-count metadata for the empty-subset guard.
 * @returns The same subset instance with an `encodeStream()` method.
 * @throws This function does not throw.
 */
export const attachEncodeStream = <T extends FontkitSubsetLike>(
  subset: T,
  options?: AttachEncodeStreamOptions,
): T & { encodeStream: () => Readable } => {
  if (typeof subset.encodeStream === 'function') {
    return subset as T & { encodeStream: () => Readable };
  }
  Object.defineProperty(subset, 'encodeStream', {
    configurable: true,
    enumerable: false,
    writable: true,
    value(): Readable {
      let emitted = false;
      return new Readable({
        read() {
          if (emitted) return;
          emitted = true;
          try {
            ensureNonEmptyCffSubset(subset, options);
            const bytes = subset.encode();
            this.push(bytes);
            this.push(null);
          } catch (error) {
            this.destroy(error instanceof Error ? error : new Error(String(error)));
          }
        },
      });
    },
  });
  return subset as T & { encodeStream: () => Readable };
};

const codePointsEqual = (
  a: readonly number[] | undefined,
  b: readonly number[],
): boolean => {
  if (a === undefined || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

/**
 * Returns a thin prototype-inheriting view of `glyph` with `codePoints` bound
 * to the caller's requested code points without mutating fontkit's internal cache.
 */
const withCodePoints = <T extends FontkitGlyphLike>(
  glyph: T,
  codePoints: readonly number[],
): T => Object.create(glyph, {
  codePoints: {
    value: [...codePoints],
    enumerable: true,
    configurable: true,
    writable: true,
  },
}) as T;

const wrapFontObject = <T>(font: T): T => {
  if (font === null || typeof font !== 'object') return font;
  const record = font as Record<PropertyKey, unknown> & FontkitFontLike;
  if (record[WRAPPED_MARKER] === true) return font;
  Object.defineProperty(record, WRAPPED_MARKER, { value: true, enumerable: false });

  if (Array.isArray(record.fonts)) {
    for (const child of record.fonts) {
      wrapFontObject(child);
    }
  }

  if (record.cff === undefined) {
    const cffTable = record['CFF '];
    if (cffTable !== undefined) {
      Object.defineProperty(record, 'cff', {
        configurable: true,
        enumerable: false,
        get: () => record['CFF '],
      });
    }
  }

  const origCreateSubset = record.createSubset;
  if (typeof origCreateSubset === 'function') {
    const isCff = record['CFF '] !== undefined || record.cff !== undefined;
    const numGlyphs = typeof record.numGlyphs === 'number' ? record.numGlyphs : 0;
    Object.defineProperty(record, 'createSubset', {
      configurable: true,
      enumerable: false,
      writable: true,
      value(this: FontkitFontLike) {
        const subset = origCreateSubset.call(this);
        return attachEncodeStream(subset, { isCff, numGlyphs });
      },
    });
  }

  const origGetVariation = record.getVariation;
  if (typeof origGetVariation === 'function') {
    Object.defineProperty(record, 'getVariation', {
      configurable: true,
      enumerable: false,
      writable: true,
      value(this: FontkitFontLike, ...args: unknown[]) {
        return wrapFontObject(origGetVariation.apply(this, args));
      },
    });
  }

  const origGetGlyph = record.getGlyph;
  if (typeof origGetGlyph === 'function') {
    Object.defineProperty(record, 'getGlyph', {
      configurable: true,
      enumerable: false,
      writable: true,
      value(this: FontkitFontLike, glyphId: number, codePoints?: number[]) {
        const glyph = origGetGlyph.call(this, glyphId, codePoints);
        if (
          glyph !== null
          && glyph !== undefined
          && typeof glyph === 'object'
          && Array.isArray(codePoints)
          && codePoints.length > 0
          && !codePointsEqual(glyph.codePoints, codePoints)
        ) {
          return withCodePoints(glyph, codePoints);
        }
        return glyph;
      },
    });
  }

  return font;
};

/**
 * Creates a `pdf-lib`-compatible `Fontkit` facade backed by `fontkit@2.x`.
 *
 * @param backing - Underlying fontkit implementation (defaults to the installed `fontkit` package).
 * @returns `Fontkit` instance suitable for `pdfDoc.registerFontkit(...)`.
 * @throws This function does not throw.
 */
export const createPdfLibFontkit = (
  backing: FontkitBacking = fontkit as unknown as FontkitBacking,
): PdfLibFontkit => ({
  create(buffer: Uint8Array, postscriptName?: string) {
    const input = Buffer.isBuffer(buffer)
      ? buffer
      : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const created = backing.create(input, postscriptName);
    return wrapFontObject(created) as ReturnType<PdfLibFontkit['create']>;
  },
}) as unknown as PdfLibFontkit;

/** Shared `pdf-lib`-compatible `fontkit@2.x` adapter instance. */
export const pdfLibFontkit: PdfLibFontkit = createPdfLibFontkit();
