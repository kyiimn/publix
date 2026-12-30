import { describe, it, expect } from 'vitest';
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFDict,
  PDFBool,
  type PDFPage,
} from 'pdf-lib';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';
import { buildOpacityGraphicsStateOperator } from './opacity-gs.js';
import type { PdfMixingHintOptions, PdfSpotProfile } from './index.js';

const makePage = async (): Promise<PDFPage> => {
  const doc = await PDFDocument.create();
  return doc.addPage([200, 200]);
};

type ExtGStateValues = { ca?: number; CA?: number; op?: boolean; OP?: boolean; OPM?: number };

const readExtGStates = (page: PDFPage): ExtGStateValues[] => {
  const gs = page.node.normalizedEntries().ExtGState;
  return gs.entries().map(([, value]) => {
    const result: ExtGStateValues = {};
    if (value instanceof PDFDict) {
      const ca = value.get(PDFName.of('ca'));
      const CA = value.get(PDFName.of('CA'));
      const op = value.get(PDFName.of('op'));
      const OP = value.get(PDFName.of('OP'));
      const OPM = value.get(PDFName.of('OPM'));
      if (ca instanceof PDFNumber) result.ca = ca.asNumber();
      if (CA instanceof PDFNumber) result.CA = CA.asNumber();
      if (op instanceof PDFBool) result.op = op.asBoolean();
      if (OP instanceof PDFBool) result.OP = OP.asBoolean();
      if (OPM instanceof PDFNumber) result.OPM = OPM.asNumber();
    }
    return result;
  });
};

describe('buildOverprintGraphicsStateOperator', () => {
  it('returns null when no state needs emitting', async () => {
    const page = await makePage();
    expect(buildOverprintGraphicsStateOperator(page)).toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, {})).toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, { fillOverprint: false })).toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, { strokeOverprint: false })).toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, { fillOverprint: false, overprintMode: 1 })).toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, { fillOpacity: 1, strokeOpacity: 1 })).toBeNull();
    expect(readExtGStates(page)).toEqual([]);
  });

  it('emits explicit knockout flags only with explicitKnockout=true', async () => {
    const page = await makePage();
    expect(buildOverprintGraphicsStateOperator(page, {
      fillOverprint: false,
      explicitKnockout: true,
    })).not.toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, {
      strokeOverprint: false,
      explicitKnockout: true,
    })).not.toBeNull();
    expect(readExtGStates(page)).toContainEqual({ op: false });
    expect(readExtGStates(page)).toContainEqual({ OP: false });
  });

  it('emits /op and /OP flags', async () => {
    const page = await makePage();
    expect(buildOverprintGraphicsStateOperator(page, { fillOverprint: true })).not.toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, { strokeOverprint: true })).not.toBeNull();
    const values = readExtGStates(page);
    expect(values).toContainEqual({ op: true });
    expect(values).toContainEqual({ OP: true });
  });

  it('emits /OPM 0 and /OPM 1 only together with overprint enabled', async () => {
    const page = await makePage();
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 });
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 0 });
    const values = readExtGStates(page);
    expect(values).toContainEqual({ op: true, OPM: 1 });
    expect(values).toContainEqual({ op: true, OPM: 0 });
    expect(values.some((state) => state.op === undefined && state.OPM !== undefined)).toBe(false);
  });

  it('emits explicit /OPM 0 reset for explicitKnockout even when op/OP are false (WU-14-16)', async () => {
    const page = await makePage();
    expect(buildOverprintGraphicsStateOperator(page, {
      fillOverprint: false,
      strokeOverprint: false,
      explicitKnockout: true,
      overprintMode: 0,
    })).not.toBeNull();
    expect(readExtGStates(page)).toContainEqual({ op: false, OP: false, OPM: 0 });
  });

  it('combines overprint with fill/stroke opacity in one dictionary', async () => {
    const page = await makePage();
    buildOverprintGraphicsStateOperator(page, {
      fillOpacity: 0.5,
      fillOverprint: true,
      strokeOverprint: true,
      overprintMode: 1,
    });
    expect(readExtGStates(page)).toEqual([
      { ca: 0.5, CA: 0.5, op: true, OP: true, OPM: 1 },
    ]);
  });

  it('omits /ca and /CA when opacity is fully opaque', async () => {
    const page = await makePage();
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 });
    expect(readExtGStates(page)).toEqual([{ op: true, OPM: 1 }]);
  });

  it('dedupes identical states into a single ExtGState resource', async () => {
    const page = await makePage();
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 });
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 });
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 });
    expect(readExtGStates(page)).toEqual([{ op: true, OPM: 1 }]);
  });

  it('distinguishes distinct states', async () => {
    const page = await makePage();
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true });
    buildOverprintGraphicsStateOperator(page, { strokeOverprint: true });
    buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 });
    expect(readExtGStates(page).length).toBe(3);
  });

  it('shares the cache with the opacity path', async () => {
    const page = await makePage();
    const op1 = buildOpacityGraphicsStateOperator(page, 0.5);
    const op2 = buildOverprintGraphicsStateOperator(page, { fillOpacity: 0.5, strokeOpacity: 0.5 });
    expect(op1).not.toBeNull();
    expect(op2).not.toBeNull();
    expect(readExtGStates(page)).toEqual([{ ca: 0.5, CA: 0.5 }]);
  });

  it('clamps non-finite and out-of-range opacity to opaque', async () => {
    const page = await makePage();
    expect(buildOverprintGraphicsStateOperator(page, { fillOpacity: Number.NaN })).toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, { fillOpacity: 1.5 })).toBeNull();
    expect(buildOverprintGraphicsStateOperator(page, { fillOpacity: Number.POSITIVE_INFINITY })).toBeNull();
    const op = buildOverprintGraphicsStateOperator(page, { fillOpacity: -0.5 });
    expect(op).not.toBeNull();
    expect(readExtGStates(page)).toEqual([{ ca: 0, CA: 0 }]);
  });

  it('clones shared indirect /Resources and /ExtGState dicts per page without mutating siblings (P32-T07, P32-T08)', async () => {
    const doc = await PDFDocument.create();
    const sharedResources = doc.context.obj({ ExtGState: doc.context.obj({}) });
    const sharedResRef = doc.context.register(sharedResources);
    const pageA = doc.addPage([200, 200]);
    const pageB = doc.addPage([200, 200]);
    pageA.node.set(PDFName.Resources, sharedResRef);
    pageB.node.set(PDFName.Resources, sharedResRef);

    buildOverprintGraphicsStateOperator(pageA, { fillOverprint: true });
    expect(readExtGStates(pageA)).toEqual([{ op: true }]);
    expect(readExtGStates(pageB)).toEqual([]);

    const sharedGs = doc.context.obj({});
    const sharedGsRef = doc.context.register(sharedGs);
    const pageC = doc.addPage([200, 200]);
    const pageD = doc.addPage([200, 200]);
    pageC.node.set(PDFName.Resources, doc.context.obj({ ExtGState: sharedGsRef }));
    pageD.node.set(PDFName.Resources, doc.context.obj({ ExtGState: sharedGsRef }));
    buildOverprintGraphicsStateOperator(pageC, { strokeOverprint: true });
    expect(readExtGStates(pageC)).toEqual([{ OP: true }]);
    expect(readExtGStates(pageD)).toEqual([]);
  });

  it('auto-emits /op false for strokeOverprint: true with fillOverprint: false (P32-T09..T11)', async () => {
    const p1 = await makePage();
    buildOverprintGraphicsStateOperator(p1, { strokeOverprint: true, fillOverprint: false });
    expect(readExtGStates(p1)).toEqual([{ op: false, OP: true }]);

    const p2 = await makePage();
    buildOverprintGraphicsStateOperator(p2, {
      strokeOverprint: true,
      fillOverprint: false,
      overprintMode: 1,
    });
    expect(readExtGStates(p2)).toEqual([{ op: false, OP: true, OPM: 1 }]);

    const p3 = await makePage();
    buildOverprintGraphicsStateOperator(p3, { strokeOverprint: true });
    expect(readExtGStates(p3)).toEqual([{ OP: true }]);
    expect(buildOverprintGraphicsStateOperator(p3, { fillOverprint: false })).toBeNull();

    // P32-T12: barrel exports PdfSpotProfile and PdfMixingHintOptions types
    const profile: PdfSpotProfile = 'pdfx4';
    const opts: PdfMixingHintOptions = { profile };
    expect(opts.profile).toBe('pdfx4');
  });

  it('rejects transparency under pdfx1a while allowing opaque overprint and pdfx4 transparency (P35-T15)', async () => {
    const page = await makePage();
    expect(() =>
      buildOverprintGraphicsStateOperator(page, { profile: 'pdfx1a', fillOpacity: 0.5 }),
    ).toThrow(RangeError);
    expect(() =>
      buildOverprintGraphicsStateOperator(page, { profile: 'pdfx1a', strokeOpacity: 0.5 }),
    ).toThrow(RangeError);
    expect(() =>
      buildOverprintGraphicsStateOperator(page, {
        profile: 'pdfx1a',
        fillOpacity: 1,
        fillOverprint: true,
      }),
    ).not.toThrow();
    expect(() =>
      buildOverprintGraphicsStateOperator(page, { profile: 'pdfx4', fillOpacity: 0.5 }),
    ).not.toThrow();
  });

  it('rejects non-finite opacity under pdfx1a before normalization (P36-T21)', async () => {
    const page = await makePage();
    expect(() =>
      buildOverprintGraphicsStateOperator(page, { profile: 'pdfx1a', fillOpacity: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      buildOverprintGraphicsStateOperator(page, {
        profile: 'pdfx1a',
        strokeOpacity: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(RangeError);
    expect(() =>
      buildOverprintGraphicsStateOperator(page, {
        profile: 'pdfx1a',
        fillOpacity: Number.NEGATIVE_INFINITY,
      }),
    ).toThrow(RangeError);
    expect(() =>
      buildOverprintGraphicsStateOperator(page, { profile: 'pdfx1a', fillOpacity: 1 }),
    ).not.toThrow();
    expect(
      buildOverprintGraphicsStateOperator(page, { profile: 'pdfx4', fillOpacity: Number.NaN }),
    ).toBeNull();
  });

  it('emits symmetric /OP false when fillOverprint is true and strokeOverprint is false (P37-T17)', async () => {
    const p1 = await makePage();
    buildOverprintGraphicsStateOperator(p1, { fillOverprint: true, strokeOverprint: false });
    expect(readExtGStates(p1)).toEqual([{ op: true, OP: false }]);

    const p2 = await makePage();
    buildOverprintGraphicsStateOperator(p2, { fillOverprint: true });
    expect(readExtGStates(p2)).toEqual([{ op: true }]);
  });

  it('rejects opacity < 1 under pdfx1a in buildOpacityGraphicsStateOperator (P38-T11)', async () => {
    const page = await makePage();
    expect(() => buildOpacityGraphicsStateOperator(page, 0.5, 0.5, 'pdfx1a')).toThrow(RangeError);
    expect(() => buildOpacityGraphicsStateOperator(page, 1, 1, 'pdfx1a')).not.toThrow();
    expect(() => buildOpacityGraphicsStateOperator(page, 0.5, 0.5, 'pdfx4')).not.toThrow();
  });
});
