import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import { normalizeEmbeddedCidType0Fonts } from './normalize-cid-type0-fonts.js';
import { buildMinimalCff } from './__test__/ttf-fixture.js';
import { buildMinimalCidKeyedOtf } from './__test__/otf-fixture.js';

const buildOttoWithTable = (tag: string, data: Uint8Array): Uint8Array => {
  const headerSize = 12 + 16;
  const padding = (4 - (data.byteLength % 4)) % 4;
  const buf = new Uint8Array(headerSize + data.byteLength + padding);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x4f54544f, false); // 'OTTO'
  view.setUint16(4, 1, false);
  const rec = 12;
  for (let i = 0; i < 4; i += 1) buf[rec + i] = tag.charCodeAt(i);
  view.setUint32(rec + 8, headerSize, false);
  view.setUint32(rec + 12, data.byteLength, false);
  buf.set(data, headerSize);
  return buf;
};

type FontDocFixture = {
  doc: PDFDocument;
  fontDict: PDFDict;
  fontFile3Ref?: PDFRef;
};

const makeFontDoc = async (options: {
  subtype: string;
  withCidToGidMap?: boolean;
  fontFile3Bytes?: Uint8Array;
  fontFile3Subtype?: string;
}): Promise<FontDocFixture> => {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const fontDict = PDFDict.withContext(ctx);
  fontDict.set(PDFName.of('Type'), PDFName.of('Font'));
  fontDict.set(PDFName.of('Subtype'), PDFName.of(options.subtype));
  if (options.withCidToGidMap !== false) {
    fontDict.set(PDFName.of('CIDToGIDMap'), PDFName.of('Identity'));
  }
  let fontFile3Ref: PDFRef | undefined;
  if (options.fontFile3Bytes !== undefined) {
    fontFile3Ref = ctx.register(ctx.flateStream(options.fontFile3Bytes, {
      Subtype: options.fontFile3Subtype ?? 'CIDFontType0C',
    }));
    const descriptor = PDFDict.withContext(ctx);
    descriptor.set(PDFName.of('Type'), PDFName.of('FontDescriptor'));
    descriptor.set(PDFName.of('FontFile3'), fontFile3Ref);
    fontDict.set(PDFName.of('FontDescriptor'), descriptor);
  }
  ctx.register(fontDict);
  return {
    doc,
    fontDict,
    ...(fontFile3Ref !== undefined && { fontFile3Ref }),
  };
};

describe('WU-OTF-04: normalizeEmbeddedCidType0Fonts', () => {
  it('removes /CIDToGIDMap from CIDFontType0 dictionaries', async () => {
    const { doc, fontDict } = await makeFontDoc({ subtype: 'CIDFontType0' });
    expect(normalizeEmbeddedCidType0Fonts(doc)).toEqual({
      strippedCidToGidMaps: 1,
      extractedCffStreams: 0,
    });
    expect(fontDict.has(PDFName.of('CIDToGIDMap'))).toBe(false);
  });

  it('leaves CIDFontType2 /CIDToGIDMap untouched', async () => {
    const { doc, fontDict } = await makeFontDoc({ subtype: 'CIDFontType2' });
    expect(normalizeEmbeddedCidType0Fonts(doc)).toEqual({
      strippedCidToGidMaps: 0,
      extractedCffStreams: 0,
    });
    expect(fontDict.lookup(PDFName.of('CIDToGIDMap'))).toBe(PDFName.of('Identity'));
  });

  it('extracts bare CFF bytes from an OTTO-wrapped CIDFontType0C FontFile3 and recompresses it', async () => {
    const minimalCff = buildMinimalCff();
    const ottoBytes = buildOttoWithTable('CFF ', minimalCff);
    const { doc, fontDict, fontFile3Ref } = await makeFontDoc({
      subtype: 'CIDFontType0',
      fontFile3Bytes: ottoBytes,
    });
    if (fontFile3Ref === undefined) throw new Error('expected FontFile3 ref');

    expect(normalizeEmbeddedCidType0Fonts(doc)).toEqual({
      strippedCidToGidMaps: 1,
      extractedCffStreams: 1,
    });
    expect(fontDict.has(PDFName.of('CIDToGIDMap'))).toBe(false);

    const normalized = doc.context.lookup(fontFile3Ref);
    expect(normalized).toBeInstanceOf(PDFRawStream);
    if (!(normalized instanceof PDFRawStream)) throw new Error('expected PDFRawStream');
    expect(normalized.dict.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('CIDFontType0C'));
    expect(normalized.dict.lookup(PDFName.of('Filter'))).toBe(PDFName.of('FlateDecode'));
    expect(normalized.dict.lookup(PDFName.of('Length'))?.toString()).toBe(String(normalized.contents.length));
    expect(Buffer.from(inflateSync(normalized.contents)).equals(minimalCff)).toBe(true);

    const saved = await doc.save({ useObjectStreams: false });
    const reloaded = await PDFDocument.load(saved, { updateMetadata: false });
    let reloadedStream: PDFRawStream | undefined;
    for (const [, obj] of reloaded.context.enumerateIndirectObjects()) {
      if (
        obj instanceof PDFRawStream
        && obj.dict.lookup(PDFName.of('Subtype')) === PDFName.of('CIDFontType0C')
      ) {
        reloadedStream = obj;
        break;
      }
    }
    expect(reloadedStream).toBeDefined();
    if (reloadedStream === undefined) throw new Error('expected reloaded FontFile3 stream');
    expect(Buffer.from(inflateSync(reloadedStream.contents)).equals(minimalCff)).toBe(true);
  });

  it('does not recompress a FontFile3 stream that is already bare CFF', async () => {
    const minimalCff = buildMinimalCff();
    const { doc, fontFile3Ref } = await makeFontDoc({
      subtype: 'CIDFontType0',
      fontFile3Bytes: minimalCff,
    });
    if (fontFile3Ref === undefined) throw new Error('expected FontFile3 ref');
    const before = doc.context.lookup(fontFile3Ref);
    expect(normalizeEmbeddedCidType0Fonts(doc)).toEqual({
      strippedCidToGidMaps: 1,
      extractedCffStreams: 0,
    });
    expect(doc.context.lookup(fontFile3Ref)).toBe(before);
  });

  it('leaves an OTTO container without a CFF table (for example CFF2-only) unchanged', async () => {
    const cff2Bytes = buildOttoWithTable('CFF2', Uint8Array.from([1, 2, 3, 4]));
    const { doc, fontFile3Ref } = await makeFontDoc({
      subtype: 'CIDFontType0',
      fontFile3Bytes: cff2Bytes,
    });
    if (fontFile3Ref === undefined) throw new Error('expected FontFile3 ref');
    const before = doc.context.lookup(fontFile3Ref);
    expect(normalizeEmbeddedCidType0Fonts(doc)).toEqual({
      strippedCidToGidMaps: 1,
      extractedCffStreams: 0,
    });
    expect(doc.context.lookup(fontFile3Ref)).toBe(before);
    if (!(before instanceof PDFRawStream)) throw new Error('expected PDFRawStream');
    expect(Buffer.from(inflateSync(before.contents)).equals(Buffer.from(cff2Bytes))).toBe(true);
  });

  it('fails fast when a non-subset CID-keyed OTF has a non-identity CID-to-GID charset', async () => {
    const nonIdentityOtf = buildMinimalCidKeyedOtf({ cidOffset: 100 });
    const { doc } = await makeFontDoc({
      subtype: 'CIDFontType0',
      fontFile3Bytes: nonIdentityOtf,
    });
    expect(() => normalizeEmbeddedCidType0Fonts(doc)).toThrow(
      /non-identity CID-to-GID mapping.*CID 101 !== GID 1/,
    );
  });

  it('extracts a non-subset CID-keyed OTF when the charset is identity (CID === GID)', async () => {
    const identityOtf = buildMinimalCidKeyedOtf();
    const { doc } = await makeFontDoc({
      subtype: 'CIDFontType0',
      fontFile3Bytes: identityOtf,
    });
    expect(normalizeEmbeddedCidType0Fonts(doc)).toEqual({
      strippedCidToGidMaps: 1,
      extractedCffStreams: 1,
    });
  });
});
