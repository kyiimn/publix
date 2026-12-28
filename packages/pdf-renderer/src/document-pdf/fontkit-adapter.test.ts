import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
} from 'pdf-lib';
import {
  attachEncodeStream,
  createPdfLibFontkit,
  pdfLibFontkit,
} from './fontkit-adapter.js';
import { buildMinimalCidKeyedOtf } from './__test__/otf-fixture.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TTF_FONT_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);

const collectStream = (stream: Readable): Promise<Buffer> => new Promise((resolve, reject) => {
  const parts: Buffer[] = [];
  stream.on('data', (chunk: Buffer | Uint8Array) => parts.push(Buffer.from(chunk)));
  stream.on('end', () => resolve(Buffer.concat(parts)));
  stream.on('error', reject);
});

describe('WU-OTF-02: fontkit-adapter', () => {
  it('attachEncodeStream emits encode() bytes via Readable and calls encode() once', async () => {
    let encodeCalls = 0;
    const subset = {
      encode: () => {
        encodeCalls += 1;
        return Uint8Array.from([1, 2, 3]);
      },
    };
    const wrapped = attachEncodeStream(subset);
    expect(wrapped).toBe(subset);
    expect(typeof wrapped.encodeStream).toBe('function');
    const stream = wrapped.encodeStream?.();
    expect(stream).toBeInstanceOf(Readable);
    if (stream === undefined) throw new Error('expected encodeStream()');
    const bytes = await collectStream(stream);
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(encodeCalls).toBe(1);
  });

  it('attachEncodeStream keeps an existing encodeStream implementation', () => {
    const existingStream = new Readable({ read() { this.push(null); } });
    const existing = () => existingStream;
    const subset = {
      encode: () => Uint8Array.from([1]),
      encodeStream: existing,
    };
    const wrapped = attachEncodeStream(subset);
    expect(wrapped.encodeStream).toBe(existing);
    expect(wrapped.encodeStream()).toBe(existingStream);
  });

  it('attachEncodeStream propagates encode() errors asynchronously as stream error events', async () => {
    const subset = {
      encode: () => {
        throw new Error('encode boom');
      },
    };
    expect(() => attachEncodeStream(subset)).not.toThrow();
    const wrapped = attachEncodeStream(subset);
    const stream = wrapped.encodeStream?.();
    expect(stream).toBeInstanceOf(Readable);
    if (stream === undefined) throw new Error('expected encodeStream()');
    const error = await new Promise<Error>((resolve, reject) => {
      stream.on('error', (err: Error) => resolve(err));
      stream.on('data', () => reject(new Error('unexpected data event')));
    });
    expect(error.message).toBe('encode boom');
  });

  it('createPdfLibFontkit wraps createSubset() and getVariation() results', async () => {
    const baseSubset = { encode: () => Uint8Array.from([9, 8, 7]) };
    const variationSubset = { encode: () => Uint8Array.from([6, 5]) };
    const variationFont = { createSubset: () => variationSubset };
    const baseFont = {
      createSubset: () => baseSubset,
      getVariation: () => variationFont,
    };
    let receivedBuffer: Buffer | undefined;
    const facade = createPdfLibFontkit({
      create: (buffer) => {
        receivedBuffer = buffer;
        return baseFont;
      },
    });
    const input = Uint8Array.from([1, 2, 3]);
    const font = facade.create(input);
    expect(receivedBuffer).toBeInstanceOf(Buffer);
    expect(Array.from(receivedBuffer ?? [])).toEqual([1, 2, 3]);

    const subset = font.createSubset();
    const subsetStream = (subset as unknown as { encodeStream?: () => Readable }).encodeStream?.();
    expect(subsetStream).toBeInstanceOf(Readable);
    if (subsetStream === undefined) throw new Error('expected base encodeStream()');
    expect(Array.from(await collectStream(subsetStream))).toEqual([9, 8, 7]);

    const fontWithVariation = font as unknown as {
      getVariation: (settings: unknown) => { createSubset: () => { encodeStream?: () => Readable } };
    };
    const variation = fontWithVariation.getVariation('wght');
    const variationStream = variation.createSubset().encodeStream?.();
    expect(variationStream).toBeInstanceOf(Readable);
    if (variationStream === undefined) throw new Error('expected variation encodeStream()');
    expect(Array.from(await collectStream(variationStream))).toEqual([6, 5]);
  });

  it('createPdfLibFontkit wraps child fonts in a FontCollection', async () => {
    const childA = { createSubset: () => ({ encode: () => Uint8Array.from([1]) }) };
    const childB = { createSubset: () => ({ encode: () => Uint8Array.from([2]) }) };
    const collection = { fonts: [childA, childB] };
    const facade = createPdfLibFontkit({ create: () => collection });
    const created = facade.create(Uint8Array.from([0])) as unknown as {
      fonts: Array<{ createSubset: () => { encodeStream?: () => Readable } }>;
    };
    expect(created.fonts).toHaveLength(2);
    for (const [index, child] of created.fonts.entries()) {
      const stream = child.createSubset().encodeStream?.();
      expect(stream).toBeInstanceOf(Readable);
      if (stream === undefined) throw new Error('expected collection child encodeStream()');
      expect(Array.from(await collectStream(stream))).toEqual([index + 1]);
    }
  });

  it('exposes a cff alias for CFF-based fonts so pdf-lib emits CIDFontType0', () => {
    const cffTable = { isCIDFont: true };
    const baseFont = { 'CFF ': cffTable };
    const facade = createPdfLibFontkit({ create: () => baseFont });
    const font = facade.create(Uint8Array.from([0])) as unknown as { cff?: unknown; 'CFF '?: unknown };
    expect(font.cff).toBe(cffTable);
    expect(font['CFF ']).toBe(cffTable);
  });

  it('exports a shared pdfLibFontkit facade compatible with registerFontkit', () => {
    expect(typeof pdfLibFontkit.create).toBe('function');
  });
});

describe('WU-FKH-02: fontkit-adapter getGlyph codePoints cache isolation', () => {
  it('wraps getGlyph() to prevent cached empty codePoints from poisoning later code-point queries', () => {
    const cachedGlyph = { id: 28, advanceWidth: 500, codePoints: [] as number[] };
    let getGlyphCalls = 0;
    const baseFont = {
      getGlyph: () => {
        getGlyphCalls += 1;
        return cachedGlyph;
      },
    };
    const facade = createPdfLibFontkit({ create: () => baseFont });
    const font = facade.create(Uint8Array.from([0])) as unknown as {
      getGlyph: (id: number, codePoints?: number[]) => {
        id: number;
        advanceWidth: number;
        codePoints: number[];
      };
    };
    const first = font.getGlyph(28);
    expect(first.codePoints).toEqual([]);
    const second = font.getGlyph(28, [97]);
    expect(second.id).toBe(28);
    expect(second.advanceWidth).toBe(500);
    expect(second.codePoints).toEqual([97]);
    expect(second).not.toBe(cachedGlyph);
    expect(cachedGlyph.codePoints).toEqual([]);
    expect(getGlyphCalls).toBe(2);
  });

  it('separates codePoints for different code points sharing the same GID without mutating the cache', () => {
    const cachedGlyph = { id: 3, codePoints: [0x20] as number[] };
    const baseFont = { getGlyph: () => cachedGlyph };
    const facade = createPdfLibFontkit({ create: () => baseFont });
    const font = facade.create(Uint8Array.from([0])) as unknown as {
      getGlyph: (id: number, codePoints?: number[]) => { codePoints: number[] };
    };
    const nbsp = font.getGlyph(3, [0xa0]);
    expect(nbsp.codePoints).toEqual([0xa0]);
    expect(cachedGlyph.codePoints).toEqual([0x20]);
    const same = font.getGlyph(3, [0x20]);
    expect(same).toBe(cachedGlyph);
  });

  it('preserves layout codePoints and ToUnicode mapping after getGlyph cache priming (foliojs/fontkit#248)', async () => {
    const otf = buildMinimalCidKeyedOtf();
    const fkFont = pdfLibFontkit.create(otf) as unknown as {
      getGlyph: (glyphId: number, codePoints?: number[]) => { codePoints: number[] };
      layout: (text: string) => { glyphs: Array<{ id: number; codePoints: number[] }> };
    };
    expect(fkFont.getGlyph(1).codePoints).toEqual([]);
    const run = fkFont.layout('A');
    expect(run.glyphs[0]?.codePoints).toEqual([0x41]);

    const doc = await PDFDocument.create();
    doc.registerFontkit(pdfLibFontkit);
    const page = doc.addPage([100, 100]);
    const font = await doc.embedFont(otf, { subset: true, customName: 'AAAAAA+TestCidOtf' });
    const embedderFont = (font as unknown as {
      embedder?: { font?: { getGlyph?: (glyphId: number, codePoints?: number[]) => unknown } };
    }).embedder?.font;
    if (embedderFont?.getGlyph === undefined) throw new Error('pdf-lib embedder font missing');
    embedderFont.getGlyph(1);
    page.drawText('A', { x: 10, y: 50, size: 12, font });
    const saved = await doc.save({ useObjectStreams: false });
    const reloaded = await PDFDocument.load(saved, { updateMetadata: false });
    let toUnicodeText: string | undefined;
    for (const [, obj] of reloaded.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      if (obj.lookup(PDFName.of('Subtype')) !== PDFName.of('Type0')) continue;
      const toUnicode = obj.lookup(PDFName.of('ToUnicode'));
      if (toUnicode instanceof PDFRawStream) {
        toUnicodeText = Buffer.from(decodePDFRawStream(toUnicode).decode()).toString('latin1');
        break;
      }
    }
    expect(toUnicodeText).toBeDefined();
    expect(toUnicodeText).toMatch(/<0001>\s*<0041>/i);
  });
});

describe('WU-FKH-04: fontkit metrics invariants', () => {
  it('preserves synthetic CID-keyed OTF ascent, width, and characterSet metrics in subset and non-subset embedding', async () => {
    const otf = buildMinimalCidKeyedOtf();
    for (const subset of [true, false] as const) {
      const doc = await PDFDocument.create();
      doc.registerFontkit(pdfLibFontkit);
      const font = await doc.embedFont(otf, {
        subset,
        ...(!subset && { customName: 'TestCidOtf' }),
      });
      expect(font.heightAtSize(10, { descender: false })).toBeCloseTo(8.8, 4);
      expect(font.heightAtSize(10, { descender: true })).toBeCloseTo(10.0, 4);
      expect(font.widthOfTextAtSize('A', 10)).toBeCloseTo(6.0, 4);
      expect(font.widthOfTextAtSize('가', 10)).toBeCloseTo(10.0, 4);
      const characterSet = font.getCharacterSet();
      expect(characterSet).toContain(0x0041);
      expect(characterSet).toContain(0xac00);
    }
  });

  const ttfTest = existsSync(TTF_FONT_PATH) ? it : it.skip;
  ttfTest('preserves KMIBMyoungjo.ttf metrics invariants across subset and non-subset embedding', async () => {
    const ttfBytes = readFileSync(TTF_FONT_PATH);
    const metrics: Array<{ height: number; width: number }> = [];
    for (const subset of [true, false] as const) {
      const doc = await PDFDocument.create();
      doc.registerFontkit(pdfLibFontkit);
      const font = await doc.embedFont(ttfBytes, {
        subset,
        ...(!subset && { customName: 'KMIBMyoungjo' }),
      });
      const height = font.heightAtSize(12, { descender: false });
      const heightWithDescender = font.heightAtSize(12, { descender: true });
      const width = font.widthOfTextAtSize('가나다', 12);
      expect(Number.isFinite(height)).toBe(true);
      expect(height).toBeGreaterThan(0);
      expect(height).toBeLessThan(24);
      expect(heightWithDescender).toBeGreaterThanOrEqual(height);
      expect(Number.isFinite(width)).toBe(true);
      expect(width).toBeGreaterThan(0);
      metrics.push({ height, width });
    }
    expect(metrics[0]?.height).toBeCloseTo(metrics[1]?.height ?? Number.NaN, 6);
    expect(metrics[0]?.width).toBeCloseTo(metrics[1]?.width ?? Number.NaN, 6);
  });
});

describe('WU-FKE-01: empty CFF subset guard and writable codePoints view', () => {
  it('prevents RangeError for an empty CFF subset and emits a valid CFF v1 stream', async () => {
    const font = pdfLibFontkit.create(buildMinimalCidKeyedOtf()) as unknown as {
      createSubset: () => {
        encodeStream?: () => Readable;
        glyphs?: unknown[];
        includeGlyph?: (glyph: number) => number;
      };
    };
    const subset = font.createSubset();
    expect(subset.glyphs?.length).toBe(1);
    const stream = subset.encodeStream?.();
    expect(stream).toBeInstanceOf(Readable);
    if (stream === undefined) throw new Error('expected encodeStream()');
    const bytes = await collectStream(stream);
    expect(bytes[0]).toBe(1);
    expect(bytes[2] ?? 0).toBeGreaterThanOrEqual(4);
    const offSize = bytes[3] ?? 0;
    expect(offSize).toBeGreaterThanOrEqual(1);
    expect(offSize).toBeLessThanOrEqual(4);
  });

  it('does not force includeGlyph(1) for a non-empty CFF subset', async () => {
    let includeCalls = 0;
    const subset = {
      glyphs: [0, 2],
      includeGlyph: () => {
        includeCalls += 1;
        return 1;
      },
      encode: () => Uint8Array.from([1, 0, 4, 4]),
    };
    const wrapped = attachEncodeStream(subset, { isCff: true, numGlyphs: 3 });
    const bytes = await collectStream(wrapped.encodeStream());
    expect(Array.from(bytes)).toEqual([1, 0, 4, 4]);
    expect(includeCalls).toBe(0);
  });

  it('does not force includeGlyph(1) for an empty non-CFF (TrueType) subset', async () => {
    let includeCalls = 0;
    const subset = {
      glyphs: [0],
      includeGlyph: () => {
        includeCalls += 1;
        return 1;
      },
      encode: () => Uint8Array.from([0, 1, 0, 0]),
    };
    const wrapped = attachEncodeStream(subset, { isCff: false, numGlyphs: 3 });
    await collectStream(wrapped.encodeStream());
    expect(includeCalls).toBe(0);
  });

  it('keeps codePoints view writable without mutating the underlying cached glyph', () => {
    const cachedGlyph = { id: 28, advanceWidth: 500, codePoints: [] as number[] };
    const facade = createPdfLibFontkit({ create: () => ({ getGlyph: () => cachedGlyph }) });
    const font = facade.create(Uint8Array.from([0])) as unknown as {
      getGlyph: (glyphId: number, codePoints?: number[]) => { codePoints: number[] };
    };
    font.getGlyph(28);
    const view = font.getGlyph(28, [97]);
    expect(view.codePoints).toEqual([97]);
    view.codePoints = [98];
    expect(view.codePoints).toEqual([98]);
    expect(cachedGlyph.codePoints).toEqual([]);
  });
});
