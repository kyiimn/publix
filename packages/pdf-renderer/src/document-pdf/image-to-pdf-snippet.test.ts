import { promises as fsPromises, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  cmyk,
} from 'pdf-lib';
import {
  isOpaquePageWithoutTransparency,
  loadDefaultCmykIccProfile,
} from './image-to-pdf-snippet.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_PATH = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc');

const addPageGroup = (doc: PDFDocument): void => {
  const page = doc.getPages()[0];
  if (page === undefined) return;
  page.node.set(
    PDFName.of('Group'),
    doc.context.obj({ Type: 'Group', S: 'Transparency', CS: 'DeviceCMYK' }),
  );
};

describe('isOpaquePageWithoutTransparency (WP-07)', () => {
  it('detects opacity inside a nested Form XObject', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    addPageGroup(doc);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const ctx = doc.context;
    const inner = ctx.register(ctx.stream(Buffer.from('q /GS1 gs 0 0 1 1 re f Q', 'latin1'), {
      Type: 'XObject',
      Subtype: 'Form',
      Resources: ctx.obj({ ExtGState: { GS1: { Type: 'ExtGState', ca: 0.5 } } }),
    }));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { F1: inner } }));
    expect(isOpaquePageWithoutTransparency(doc)).toBe(false);
  });

  it('detects a non-Normal blend mode in a Tiling Pattern', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    addPageGroup(doc);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const ctx = doc.context;
    const pattern = ctx.register(ctx.stream(Buffer.from('0 g 0 0 1 1 re f', 'latin1'), {
      Type: 'Pattern',
      PatternType: 1,
      PaintType: 1,
      TilingType: 1,
      BBox: [0, 0, 5, 5],
      XStep: 5,
      YStep: 5,
      Resources: ctx.obj({ ExtGState: { GS1: { Type: 'ExtGState', BM: PDFName.of('Multiply') } } }),
    }));
    page.node.set(PDFName.of('Resources'), ctx.obj({ Pattern: { P1: pattern } }));
    expect(isOpaquePageWithoutTransparency(doc)).toBe(false);
  });

  it('uses inherited /Resources from the /Pages parent chain', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    addPageGroup(doc);
    page.node.delete(PDFName.of('Resources'));
    const pagesRef = doc.catalog.get(PDFName.of('Pages'));
    if (!(pagesRef instanceof PDFRef)) throw new Error('Pages ref missing');
    const pages = doc.context.lookup(pagesRef);
    if (!(pages instanceof PDFDict)) throw new Error('Pages dict missing');
    pages.set(
      PDFName.of('Resources'),
      doc.context.obj({ ExtGState: { GS1: { Type: 'ExtGState', ca: 0.25 } } }),
    );
    expect(isOpaquePageWithoutTransparency(doc)).toBe(false);
  });

  it('treats non-stream Pattern dictionaries as opaque and rejects invalid Pattern values', async () => {
    const shadingDoc = await PDFDocument.create();
    const shadingPage = shadingDoc.addPage([100, 100]);
    const shadingCtx = shadingDoc.context;
    shadingPage.node.set(
      PDFName.of('Resources'),
      shadingCtx.obj({
        Pattern: {
          P1: shadingCtx.obj({ Type: 'Pattern', PatternType: 2 }),
        },
      }),
    );
    expect(isOpaquePageWithoutTransparency(shadingDoc)).toBe(true);

    const invalidDoc = await PDFDocument.create();
    const invalidPage = invalidDoc.addPage([100, 100]);
    const invalidCtx = invalidDoc.context;
    invalidPage.node.set(
      PDFName.of('Resources'),
      invalidCtx.obj({ Pattern: { P1: PDFNumber.of(1) } }),
    );
    expect(isOpaquePageWithoutTransparency(invalidDoc)).toBe(false);
  });

  it('terminates on cyclic Form XObject references and accepts an opaque nested Form', async () => {
    const cyclicDoc = await PDFDocument.create();
    const cyclicPage = cyclicDoc.addPage([100, 100]);
    addPageGroup(cyclicDoc);
    cyclicPage.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const cyclicCtx = cyclicDoc.context;
    const form = cyclicCtx.stream(Buffer.from('q Q', 'latin1'), {
      Type: 'XObject',
      Subtype: 'Form',
      Resources: cyclicCtx.obj({}),
    });
    const formRef = cyclicCtx.register(form);
    const resources = cyclicCtx.obj({ XObject: { Self: formRef } });
    form.dict.set(PDFName.of('Resources'), resources);
    cyclicPage.node.set(PDFName.of('Resources'), cyclicCtx.obj({ XObject: { F1: formRef } }));
    expect(isOpaquePageWithoutTransparency(cyclicDoc)).toBe(true);

    const opaqueDoc = await PDFDocument.create();
    const opaquePage = opaqueDoc.addPage([100, 100]);
    addPageGroup(opaqueDoc);
    opaquePage.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const opaqueCtx = opaqueDoc.context;
    const inner = opaqueCtx.register(opaqueCtx.stream(Buffer.from('q 0 0 1 1 re f Q', 'latin1'), {
      Type: 'XObject',
      Subtype: 'Form',
      Resources: opaqueCtx.obj({
        ExtGState: {
          GS1: { Type: 'ExtGState', ca: PDFNumber.of(1), CA: PDFNumber.of(1), BM: PDFName.of('Normal') },
        },
      }),
    }));
    opaquePage.node.set(PDFName.of('Resources'), opaqueCtx.obj({ XObject: { F1: inner } }));
    expect(isOpaquePageWithoutTransparency(opaqueDoc)).toBe(true);
  });
});

describe('loadDefaultCmykIccProfile (WU-XP-15)', () => {
  const originalReadFile = fsPromises.readFile;
  const originalEnv = process.env.PDF_OUTPUT_INTENT_ICC_PATH;

  afterEach(() => {
    fsPromises.readFile = originalReadFile;
    if (originalEnv === undefined) delete process.env.PDF_OUTPUT_INTENT_ICC_PATH;
    else process.env.PDF_OUTPUT_INTENT_ICC_PATH = originalEnv;
  });

  it('does not cache a failed load and retries successfully once a candidate becomes readable', async () => {
    let failAllReads = true;
    let readCalls = 0;
    const readFileSpy = vi.spyOn(fsPromises, 'readFile').mockImplementation(((...args: Parameters<typeof fsPromises.readFile>) => {
      readCalls += 1;
      if (failAllReads) {
        const error = new Error('permission denied') as NodeJS.ErrnoException;
        error.code = 'EACCES';
        return Promise.reject(error);
      }
      return originalReadFile.apply(fsPromises, args);
    }) as typeof fsPromises.readFile);

    try {
      await expect(loadDefaultCmykIccProfile()).resolves.toBeUndefined();
      const failedCalls = readCalls;
      expect(failedCalls).toBeGreaterThan(0);

      process.env.PDF_OUTPUT_INTENT_ICC_PATH = ICC_PATH;
      failAllReads = false;
      const loaded = await loadDefaultCmykIccProfile();
      expect(loaded).toBeInstanceOf(Uint8Array);
      expect(loaded?.byteLength).toBe(readFileSync(ICC_PATH).byteLength);
      expect(readCalls).toBeGreaterThan(failedCalls);
    } finally {
      readFileSpy.mockRestore();
    }
  });
});
