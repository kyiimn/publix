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
};

type FontkitFontLike = {
  createSubset?: () => FontkitSubsetLike;
  getVariation?: (...args: unknown[]) => unknown;
  fonts?: unknown[];
  cff?: unknown;
};

type FontkitBacking = {
  create: (buffer: Buffer, postscriptName?: string) => unknown;
};

const WRAPPED_MARKER = Symbol('pdfLibFontkitWrapped');

/**
 * Ensures a `fontkit@2.x` subset object exposes `encodeStream()` for `pdf-lib@1.17.1`.
 *
 * @param subset - Subset instance returned by `font.createSubset()`.
 * @returns The same subset instance with an `encodeStream()` method.
 * @throws This function does not throw.
 */
export const attachEncodeStream = <T extends FontkitSubsetLike>(
  subset: T,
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
    Object.defineProperty(record, 'createSubset', {
      configurable: true,
      enumerable: false,
      writable: true,
      value(this: FontkitFontLike) {
        const subset = origCreateSubset.call(this);
        return attachEncodeStream(subset);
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
