import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  attachEncodeStream,
  createPdfLibFontkit,
  pdfLibFontkit,
} from './fontkit-adapter.js';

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
