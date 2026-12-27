import { describe, expect, it } from 'vitest';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  cmyk,
} from 'pdf-lib';
import { isOpaquePageWithoutTransparency } from './image-to-pdf-snippet.js';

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
