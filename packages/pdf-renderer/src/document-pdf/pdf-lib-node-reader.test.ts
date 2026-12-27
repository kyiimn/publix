import { describe, expect, it, vi } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFStream,
  PDFString,
} from 'pdf-lib';

const warnSpy = vi.hoisted(() => vi.fn());
vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: warnSpy,
      error: vi.fn(),
    }),
  };
});

import { MAX_OBJECT_NESTING_DEPTH } from './xref-tokenizer.js';
import { createPdfLibDocumentReader } from './pdf-lib-node-reader.js';
import type { RuleNode } from './pdfx4/rules.js';

/** Minimal custom `PDFStream` subclass returning invalid contents for unsupported-subclass tests. */
class UnsupportedStream extends PDFStream {
  override clone(): PDFStream {
    return this;
  }

  override getContentsString(): string {
    return '';
  }

  override getContents(): Uint8Array {
    return 'not-bytes' as unknown as Uint8Array;
  }

  override getContentsSize(): number {
    return 0;
  }
}

const makeNestedArray = (doc: PDFDocument, depth: number): PDFArray => {
  let current = doc.context.obj([]);
  for (let i = 0; i < depth; i++) {
    const outer = doc.context.obj([]);
    outer.push(current);
    current = outer;
  }
  return current;
};

describe('createPdfLibDocumentReader', () => {
  it('enforces MAX_OBJECT_NESTING_DEPTH = 64 for direct nesting', async () => {
    expect(MAX_OBJECT_NESTING_DEPTH).toBe(64);

    const okDoc = await PDFDocument.create();
    // catalog is depth 0; 63 nested arrays place the leaf array at depth 64.
    okDoc.catalog.set(PDFName.of('Deep'), makeNestedArray(okDoc, 63));
    expect(() => createPdfLibDocumentReader(okDoc)).not.toThrow();

    const deepDoc = await PDFDocument.create();
    deepDoc.catalog.set(PDFName.of('Deep'), makeNestedArray(deepDoc, 64));
    expect(() => createPdfLibDocumentReader(deepDoc)).toThrow(
      `PDF object nesting depth exceeds ${MAX_OBJECT_NESTING_DEPTH}`,
    );
  });

  it('rejects cyclic ancestor structures while allowing shared DAG nodes', async () => {
    const dagDoc = await PDFDocument.create();
    const shared = dagDoc.context.obj([PDFNumber.of(1)]);
    const pair = dagDoc.context.obj([shared, shared]);
    dagDoc.catalog.set(PDFName.of('Pair'), pair);
    expect(() => createPdfLibDocumentReader(dagDoc)).not.toThrow();

    const cycleDoc = await PDFDocument.create();
    const loop = cycleDoc.context.obj([]);
    loop.push(loop);
    cycleDoc.catalog.set(PDFName.of('Loop'), loop);
    expect(() => createPdfLibDocumentReader(cycleDoc)).toThrow('cyclic PDF object structure');
  });

  it('preserves raw bytes from PDFHexString.asBytes()', async () => {
    const doc = await PDFDocument.create();
    doc.catalog.set(PDFName.of('HexData'), PDFHexString.of('000AFF7F'));
    const { catalog } = createPdfLibDocumentReader(doc);
    expect(catalog.kind).toBe('dict');
    if (catalog.kind === 'dict') {
      const hex = catalog.entries.get('HexData');
      expect(hex).toEqual({
        kind: 'string',
        bytes: Buffer.from([0x00, 0x0a, 0xff, 0x7f]),
      });
    }
  });

  it('invokes onNameTooLong for names and dict keys exceeding 127 decoded bytes', async () => {
    const doc = await PDFDocument.create();
    const longKey = 'K'.repeat(128);
    const longVal = '#41'.repeat(128);
    const decodedVal = 'A'.repeat(128);
    const sub = PDFDict.withContext(doc.context);
    sub.set(PDFName.of(longKey), PDFName.of(longVal));
    doc.catalog.set(PDFName.of('Sub'), sub);

    const tooLong: string[] = [];
    createPdfLibDocumentReader(doc, {
      onNameTooLong: (name) => tooLong.push(name),
    });
    expect(tooLong).toHaveLength(2);
    expect(tooLong[0]).toBe(longKey);
    // pdf-lib normalizes PDFName.of('#41'...) eagerly to 'A'... on construction.
    expect(tooLong[1]).toBe(decodedVal);
  });

  it('warns on duplicate decoded dictionary keys (e.g. /A and /#41)', async () => {
    warnSpy.mockClear();
    const doc = await PDFDocument.create();
    const dict = PDFDict.withContext(doc.context);
    // Construct distinct PDFName instances whose raw strings decode to the same key ('A'),
    // mirroring a raw PDF containing both /A and /#41.
    const rawKeyA = PDFName.of('A');
    const rawKeyEscapedA = Object.create(PDFName.prototype) as PDFName;
    Object.assign(rawKeyEscapedA, {
      asString: (): string => '/#41',
      decodeText: (): string => 'A',
    });
    vi.spyOn(dict, 'entries').mockReturnValue([
      [rawKeyA, PDFNumber.of(1)],
      [rawKeyEscapedA, PDFNumber.of(2)],
    ]);
    doc.catalog.set(PDFName.of('Dup'), dict);

    const onDuplicateKey = vi.fn();
    const { catalog } = createPdfLibDocumentReader(doc, { onDuplicateKey });
    expect(warnSpy).toHaveBeenCalledWith(
      'Duplicate decoded dictionary key in pdf-lib object',
      expect.objectContaining({ key: 'A', rawKey: '#41' }),
    );
    expect(onDuplicateKey).toHaveBeenCalledWith('A', '#41', undefined);
    expect(catalog.kind).toBe('dict');
    if (catalog.kind === 'dict') {
      const dup = catalog.entries.get('Dup');
      expect(dup?.kind).toBe('dict');
      if (dup?.kind === 'dict') {
        expect(dup.entries.get('A')).toEqual({ kind: 'number', value: 2 });
        expect(dup.rawKeys?.get('A')).toBe('#41');
      }
    }
  });

  it('caches danglingRef results across repeated resolves', async () => {
    const doc = await PDFDocument.create();
    const lookupSpy = vi.spyOn(doc.context, 'lookup');
    const { reader } = createPdfLibDocumentReader(doc);
    const danglingRef: RuleNode = { kind: 'ref', id: '9999 0 R' };

    const first = await reader.resolve(danglingRef);
    const second = await reader.resolve(danglingRef);
    expect(first).toEqual({ kind: 'null', danglingRef: true });
    expect(second).toBe(first);
    expect(lookupSpy).toHaveBeenCalledTimes(1);
    lookupSpy.mockRestore();

    // Malformed ref strings and object number 0 also return danglingRef without calling context.lookup.
    const lookupSpy2 = vi.spyOn(doc.context, 'lookup');
    const invalidRef = await reader.resolve({ kind: 'ref', id: 'not-a-ref' });
    expect(invalidRef).toEqual({ kind: 'null', danglingRef: true });
    const zeroObjRef = await reader.resolve({ kind: 'ref', id: '0 0 R' });
    expect(zeroObjRef).toEqual({ kind: 'null', danglingRef: true });
    expect(lookupSpy2).not.toHaveBeenCalled();
    lookupSpy2.mockRestore();
  });

  it('rejects cyclic stream dictionaries during conversion', async () => {
    const doc = await PDFDocument.create();
    const streamDict = PDFDict.withContext(doc.context);
    const stream = doc.context.stream(Buffer.from('abc', 'latin1'));
    Object.assign(stream, { dict: streamDict });
    streamDict.set(PDFName.of('Self'), stream);
    doc.catalog.set(PDFName.of('CyclicStream'), stream);

    expect(() => createPdfLibDocumentReader(doc)).toThrow('cyclic PDF object structure');
  });

  it('rejects PDFRawStream decoding when decoded bytes exceed maxDecodedBytes', async () => {
    const doc = await PDFDocument.create();
    const payload = Buffer.alloc(1024, 0x41);
    const ref = doc.context.register(doc.context.flateStream(payload));
    doc.catalog.set(PDFName.of('BigStream'), ref);

    const { catalog, reader } = createPdfLibDocumentReader(doc, { maxDecodedBytes: 128 });
    expect(catalog.kind).toBe('dict');
    if (catalog.kind !== 'dict') return;
    const node = await reader.resolve(catalog.entries.get('BigStream') ?? { kind: 'null' });
    expect(node.kind).toBe('stream');
    if (node.kind === 'stream') {
      await expect(reader.decodeStream(node)).rejects.toThrow('exceeded limit');
    }
  });

  it('decodes unsaved streams via getUnencodedContents() and enforces maxDecodedBytes on all paths', async () => {
    const doc = await PDFDocument.create();
    const payload = Buffer.from('0 0 0 1 k', 'latin1');
    const fakeUnencoded = Object.assign(
      new UnsupportedStream(PDFDict.withContext(doc.context)),
      { getUnencodedContents: (): Uint8Array => payload },
    );
    const ref = doc.context.register(fakeUnencoded);
    doc.catalog.set(PDFName.of('Unenc'), ref);

    const { catalog, reader } = createPdfLibDocumentReader(doc);
    expect(catalog.kind).toBe('dict');
    if (catalog.kind !== 'dict') return;
    const node = await reader.resolve(catalog.entries.get('Unenc') ?? { kind: 'null' });
    expect(node.kind).toBe('stream');
    if (node.kind === 'stream') {
      const decoded = await reader.decodeStream(node);
      expect(decoded.equals(payload)).toBe(true);
    }

    // maxDecodedBytes enforced on getUnencodedContents()
    const { catalog: unencCat, reader: unencReader } = createPdfLibDocumentReader(doc, { maxDecodedBytes: 4 });
    if (unencCat.kind === 'dict') {
      const unencNode = await unencReader.resolve(unencCat.entries.get('Unenc') ?? { kind: 'null' });
      if (unencNode.kind === 'stream') {
        await expect(unencReader.decodeStream(unencNode)).rejects.toThrow('exceeded limit');
      }
    }

    // maxDecodedBytes enforced on getContents()
    const rawFallbackDoc = await PDFDocument.create();
    const rawFallbackStream = Object.assign(
      new UnsupportedStream(PDFDict.withContext(rawFallbackDoc.context)),
      { getContents: (): Uint8Array => Buffer.alloc(16, 0x42) },
    );
    const rawFallbackRef = rawFallbackDoc.context.register(rawFallbackStream);
    rawFallbackDoc.catalog.set(PDFName.of('RawFallback'), rawFallbackRef);
    const { catalog: fbCat, reader: fbReader } = createPdfLibDocumentReader(rawFallbackDoc, { maxDecodedBytes: 4 });
    if (fbCat.kind === 'dict') {
      const fbNode = await fbReader.resolve(fbCat.entries.get('RawFallback') ?? { kind: 'null' });
      if (fbNode.kind === 'stream') {
        await expect(fbReader.decodeStream(fbNode)).rejects.toThrow('exceeded limit');
      }
    }

    // maxDecodedBytes enforced on node.decodedBytes
    const { reader: predecodedReader } = createPdfLibDocumentReader(doc, { maxDecodedBytes: 4 });
    await expect(
      predecodedReader.decodeStream({ kind: 'stream', entries: new Map(), decodedBytes: Buffer.alloc(8, 0x43) }),
    ).rejects.toThrow('exceeded limit');
  });

  it('readRawStream returns raw getContents() bytes instead of getUnencodedContents() (EX-F04)', async () => {
    const doc = await PDFDocument.create();
    const rawBytes = Buffer.from([0x78, 0x9c, 0x01, 0x02]);
    const unencodedBytes = Buffer.from('q Q', 'latin1');
    const stream = Object.assign(
      new UnsupportedStream(PDFDict.withContext(doc.context)),
      {
        getUnencodedContents: (): Uint8Array => unencodedBytes,
        getContents: (): Uint8Array => rawBytes,
      },
    );
    const ref = doc.context.register(stream);
    doc.catalog.set(PDFName.of('RawBytes'), ref);
    const { catalog, reader } = createPdfLibDocumentReader(doc);
    expect(catalog.kind).toBe('dict');
    if (catalog.kind !== 'dict') return;
    const node = await reader.resolve(catalog.entries.get('RawBytes') ?? { kind: 'null' });
    expect(node.kind).toBe('stream');
    expect(reader.readRawStream).toBeDefined();
    if (node.kind === 'stream' && reader.readRawStream !== undefined) {
      const raw = await reader.readRawStream(node);
      expect(raw.equals(rawBytes)).toBe(true);
      expect(raw.equals(unencodedBytes)).toBe(false);
    }
  });

  it('throws on unsupported PDFStream subclasses lacking Uint8Array contents', async () => {
    const doc = await PDFDocument.create();
    const unsupported = new UnsupportedStream(PDFDict.withContext(doc.context));
    const ref = doc.context.register(unsupported);
    doc.catalog.set(PDFName.of('BadStream'), ref);

    const { catalog, reader } = createPdfLibDocumentReader(doc);
    expect(catalog.kind).toBe('dict');
    if (catalog.kind !== 'dict') return;
    const node = await reader.resolve(catalog.entries.get('BadStream') ?? { kind: 'null' });
    expect(node.kind).toBe('stream');
    if (node.kind === 'stream') {
      await expect(reader.decodeStream(node)).rejects.toThrow(
        'unsupported PDFStream subclass UnsupportedStream',
      );
    }
  });

  it('decodes PDFString \\\\ and \\\\\\r\\n accurately (bypasses pdf-lib@1.17.1 asBytes bug)', async () => {
    const doc = await PDFDocument.create();
    // Raw PDF literal contents: a\\b\\\r\nc -> decoded bytes "a\\bc"
    doc.catalog.set(PDFName.of('Escaped'), PDFString.of('a\\\\b\\\r\nc'));
    const { catalog } = createPdfLibDocumentReader(doc);
    expect(catalog.kind).toBe('dict');
    if (catalog.kind === 'dict') {
      const escaped = catalog.entries.get('Escaped');
      expect(escaped).toEqual({
        kind: 'string',
        bytes: Buffer.from('a\\bc', 'latin1'),
      });
    }
  });
});
