/**
 * Artwork spot-colour rewriter tests (WU-SC03-06).
 *
 * @module document-pdf/ink-plan/artwork-spot-rewriter.test
 */

import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import { createPdfColorSpaceFactory, detectGsVersionSync, getIccProfileId, isGsVersionAtLeast, MIN_PDFX_GS_VERSION, resolveGsBin, transformLabToCmykWithIcc } from '@publix/imaging';
import type { CMYKColor } from '@publix/core';
import {
  formatContentNumber,
  pdfValuesEqual,
  rewriteArtworkSpots,
} from './artwork-spot-rewriter.js';
import type { CanonicalSeparationDef, ResolvedInkPlan } from './resolve-ink-plan.js';
import { lintPdfx4ArtworkFile } from '../pdfx4/lint-pdf-doc.js';
import { decodePdfRawStreamBounded } from '../pdfx4/pdf-stream-decode.js';
import { readContentOperations } from '../pdf-content-reader.js';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';
import { imageToPdfSnippet } from '../image-to-pdf-snippet.js';

vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    transformLabToCmykWithIcc: vi.fn(actual.transformLabToCmykWithIcc),
  };
});

const __dirname = dirname(fileURLToPath(import.meta.url));
const EPS_SPOT = resolve(__dirname, '../../../../../packages/imaging/src/image/__fixtures__/spot-overprint.eps');
const EPS_DEVICEN = resolve(__dirname, '../../../../../packages/imaging/src/image/__fixtures__/devicen-overprint.eps');
const gsSupportsPdfxIcc = (() => {
  const version = detectGsVersionSync(resolveGsBin());
  return version !== null && isGsVersionAtLeast(version, MIN_PDFX_GS_VERSION);
})();
const OUTPUT_ICC_BYTES = new Uint8Array(readFileSync(resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc')));
const OUTPUT_ICC_ID = getIccProfileId(OUTPUT_ICC_BYTES);

/* ------------------------------------------------------------------ */
/* Test helpers                                                         */
/* ------------------------------------------------------------------ */

const ICC_BYTES = new Uint8Array(makeMinimalIcc('prtr', 'CMYK'));
const ICC_ID = getIccProfileId(ICC_BYTES);

const cmykDef = (spotName: string, cmyk: CMYKColor): CanonicalSeparationDef => ({
  spotName,
  alternate: { model: 'cmyk', cmyk },
  cmyk,
});

const makePlan = (opts: {
  canonicalSeparations?: Map<string, CanonicalSeparationDef>;
  aliasMap?: Map<string, string>;
  processConvertedSpots?: Set<string>;
  printingOrder?: string[];
  solidities?: Record<string, number>;
} = {}): ResolvedInkPlan => ({
  canonicalSeparations: opts.canonicalSeparations ?? new Map(),
  aliasMap: opts.aliasMap ?? new Map(),
  processConvertedSpots: opts.processConvertedSpots ?? new Set(),
  printingOrder: opts.printingOrder ?? [],
  solidities: opts.solidities ?? {},
  resolveSpec: () => {
    throw new Error('resolveSpec is not exercised by the rewriter');
  },
});

/** Builds a raw (uncompressed) content stream and registers it. */
const rawContentStream = (doc: PDFDocument, content: string): PDFRef =>
  doc.context.register(PDFRawStream.of(doc.context.obj({}), Buffer.from(content, 'latin1')));

/** Reads a decoded content stream's operations from a registered ref. */
const readStreamOps = (doc: PDFDocument, ref: PDFRef) => {
  const stream = doc.context.lookup(ref);
  if (!(stream instanceof PDFRawStream)) throw new Error('expected PDFRawStream');
  return readContentOperations(Buffer.from(decodePdfRawStreamBounded(stream)));
};

/** Resolves a page `/ColorSpace` resource entry to its (dereferenced) object. */
const resolveColorSpaceEntry = (doc: PDFDocument, key: string): unknown => {
  const page = doc.getPages()[0];
  if (page === undefined) throw new Error('no page');
  const resources = page.node.Resources();
  if (resources === undefined) return undefined;
  const cs = resources.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
  if (cs === undefined) return undefined;
  const raw = cs.get(PDFName.of(key));
  if (raw === undefined) return undefined;
  return raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
};

/** Reads the `/C1` array of a resolved `/Separation` array. */
const readSeparationC1 = (value: unknown): number[] | null => {
  if (!(value instanceof PDFArray)) return null;
  if (value.lookup(0) !== PDFName.of('Separation')) return null;
  const transform = value.lookup(3);
  if (!(transform instanceof PDFDict)) return null;
  const c1 = transform.lookup(PDFName.of('C1'));
  if (!(c1 instanceof PDFArray)) return null;
  const out: number[] = [];
  for (let i = 0; i < c1.size(); i += 1) {
    const item = c1.lookup(i);
    out.push(item instanceof PDFNumber ? item.asNumber() : Number.NaN);
  }
  return out;
};

const lint = async (doc: PDFDocument) => {
  const bytes = await doc.save({ useObjectStreams: false });
  return lintPdfx4ArtworkFile(bytes, {
    outputIntentProfileId: ICC_ID,
    profile: 'pdfx4',
    outputIntentColorSpace: 'DeviceCMYK',
    spotColorPolicy: 'preserve',
  });
};

/** Collects every `/Separation` array in a document as name → `/C1` values. */
const collectSeparations = (doc: PDFDocument): Map<string, number[]> => {
  const out = new Map<string, number[]>();
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFArray)) continue;
    if (obj.lookup(0) !== PDFName.of('Separation')) continue;
    const name = obj.lookup(1);
    const c1 = readSeparationC1(obj);
    if (!(name instanceof PDFName) || c1 === null) continue;
    out.set(name.decodeText(), c1);
  }
  return out;
};

/* ------------------------------------------------------------------ */
/* Tests                                                                */
/* ------------------------------------------------------------------ */

describe('formatContentNumber', () => {
  it('bounds decimal places and normalizes -0 and tiny scientific values', () => {
    for (const [value, expected] of [
      [-0, '0'],
      [0, '0'],
      [-1e-12, '0'],
      [1e-12, '0'],
      [20 / 255, '0.0784313725'],
      [0.123456789012345, '0.123456789'],
    ] as const) {
      const formatted = formatContentNumber(value);
      expect(formatted).toBe(expected);
      expect(formatted).not.toMatch(/[eE]/);
      const dot = formatted.indexOf('.');
      expect(dot === -1 ? 0 : formatted.length - dot - 1).toBeLessThanOrEqual(10);
    }
  });
});

describe('rewriteArtworkSpots', () => {
  it('canonicalizes conflicting /Separation defs to the plan definition (R-CS-SPOT-CONSISTENCY)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepA = ctx.register(ctx.obj([
      'Separation', 'SpotX', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.2, 0.3, 0.4] },
    ]));
    const sepB = ctx.register(ctx.obj([
      'Separation', 'SpotX', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.5, 0.6, 0.7, 0.8] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sepA, CS2: sepB } }));
    page.node.set(
      PDFName.of('Contents'),
      rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 10 10 re f\n/CS2 cs 0.4 scn 0 0 10 10 re f'),
    );

    const canonical = { c: 20, m: 40, y: 60, k: 80 } as const;
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotX', cmykDef('SpotX', canonical)]]),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    const c1a = readSeparationC1(resolveColorSpaceEntry(doc, 'CS1'));
    const c1b = readSeparationC1(resolveColorSpaceEntry(doc, 'CS2'));
    const expected = [20 / 255, 40 / 255, 60 / 255, 80 / 255];
    expect(c1a).toEqual(expected);
    expect(c1b).toEqual(expected);

    const violations = await lint(doc);
    const consistency = violations.filter((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY');
    expect(consistency).toHaveLength(0);
  });

  it('leaves a /Separation with an unknown name untouched', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sep = ctx.register(ctx.obj([
      'Separation', 'UnknownSpot', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sep } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 10 10 re f'));

    const plan = makePlan({
      canonicalSeparations: new Map([['KnownSpot', cmykDef('KnownSpot', { c: 1, m: 2, y: 3, k: 4 })]]),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(false);
    const c1 = readSeparationC1(resolveColorSpaceEntry(doc, 'CS1'));
    expect(c1).toEqual([0.1, 0.1, 0.1, 0.1]);
  });

  it('renames an aliased /Separation and remaps /DeviceN colourants with MixingHints', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepA = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    const deviceN = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA', 'SpotB'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.2, 0.2, 0.2, 0.2] },
      { Subtype: 'DeviceN', Colorants: { SpotA: sepA, SpotB: sepA } },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sepA, CS2: deviceN } }));
    page.node.set(
      PDFName.of('Contents'),
      rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 10 10 re f\n/CS2 cs 0.3 0.4 scn 0 0 10 10 re f'),
    );

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotB', cmykDef('SpotB', { c: 10, m: 20, y: 30, k: 40 })],
      ]),
      aliasMap: new Map([['SpotA', 'SpotB']]),
      printingOrder: ['SpotB'],
      solidities: { SpotB: 0.5 },
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    // The aliased /Separation now carries the canonical name.
    const c1 = readSeparationC1(resolveColorSpaceEntry(doc, 'CS1'));
    expect(c1).toEqual([10 / 255, 20 / 255, 30 / 255, 40 / 255]);

    // The /DeviceN names array contains SpotB (no SpotA), and MixingHints is set.
    const deviceNValue = resolveColorSpaceEntry(doc, 'CS2');
    expect(deviceNValue).toBeInstanceOf(PDFArray);
    const dn = deviceNValue as PDFArray;
    expect(dn.lookup(0)).toEqual(PDFName.of('DeviceN'));
    const names = dn.lookup(1);
    expect(names).toBeInstanceOf(PDFArray);
    const namesText = (names as PDFArray).lookup(0);
    expect(namesText).toEqual(PDFName.of('SpotB'));
    expect((names as PDFArray).size()).toBe(1);

    const attributes = dn.lookup(4);
    expect(attributes).toBeInstanceOf(PDFDict);
    const mixingHints = (attributes as PDFDict).lookup(PDFName.of('MixingHints'));
    expect(mixingHints).toBeInstanceOf(PDFDict);
    expect((mixingHints as PDFDict).lookup(PDFName.of('DotGain'))).toBeUndefined();
    const printingOrder = (mixingHints as PDFDict).lookup(PDFName.of('PrintingOrder'));
    expect(printingOrder).toBeInstanceOf(PDFArray);
    expect((printingOrder as PDFArray).lookup(0)).toEqual(PDFName.of('SpotB'));
    const solidities = (mixingHints as PDFDict).lookup(PDFName.of('Solidities'));
    expect(solidities).toBeInstanceOf(PDFDict);
    expect((solidities as PDFDict).lookup(PDFName.of('SpotB'))).toBeInstanceOf(PDFNumber);
  });

  it('merges duplicate aliased /DeviceN colourants into one channel', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const deviceN = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA', 'SpotB'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 2, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
      { Subtype: 'DeviceN', Colorants: {} },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: deviceN } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, '/CS1 cs 0.3 0.4 scn 0 0 10 10 re f'));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotC', cmykDef('SpotC', { c: 11, m: 22, y: 33, k: 44 })],
      ]),
      aliasMap: new Map([['SpotA', 'SpotC'], ['SpotB', 'SpotC']]),
      printingOrder: ['SpotC'],
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    const deviceNValue = resolveColorSpaceEntry(doc, 'CS1');
    expect(deviceNValue).toBeInstanceOf(PDFArray);
    const dn = deviceNValue as PDFArray;
    const names = dn.lookup(1);
    expect(names).toBeInstanceOf(PDFArray);
    expect((names as PDFArray).size()).toBe(1);
    expect((names as PDFArray).lookup(0)).toEqual(PDFName.of('SpotC'));

    // TintTransform is a Type 4 function (`lookup` dereferences the stored ref).
    const transformStream = dn.lookup(3);
    expect(transformStream).toBeInstanceOf(PDFRawStream);
    expect((transformStream as PDFRawStream).dict.lookup(PDFName.of('FunctionType'))).toEqual(PDFNumber.of(4));

    // Content operands collapsed to a single tint = min(1, 0.3 + 0.4) = 0.7.
    const contentRef = page.node.get(PDFName.of('Contents'));
    if (!(contentRef instanceof PDFRef)) throw new Error('expected ref');
    const ops = readStreamOps(doc, contentRef);
    const scn = ops.find((op) => op.kind === 'operator' && op.name === 'scn');
    expect(scn).toBeDefined();
    if (scn?.kind !== 'operator') throw new Error('expected operator');
    expect(scn.operands).toHaveLength(1);
    const tint = scn.operands[0];
    expect(tint?.kind).toBe('number');
    if (tint?.kind === 'number') expect(tint.value).toBeCloseTo(0.7, 12);
  });

  it('converts a process-converted /Separation to DeviceCMYK with k operators', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepA = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    const sepB = ctx.register(ctx.obj([
      'Separation', 'SpotB', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.2, 0.2, 0.2, 0.2] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sepA, CS2: sepB } }));
    page.node.set(
      PDFName.of('Contents'),
      rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 10 10 re f\n/CS2 cs 0.7 scn 0 0 10 10 re f'),
    );

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 100, m: 50, y: 0, k: 10 })],
        ['SpotB', cmykDef('SpotB', { c: 5, m: 6, y: 7, k: 8 })],
      ]),
      processConvertedSpots: new Set(['SpotA']),
      printingOrder: ['SpotB'],
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    // SpotA resource becomes DeviceCMYK; SpotB stays a Separation.
    expect(resolveColorSpaceEntry(doc, 'CS1')).toEqual(PDFName.of('DeviceCMYK'));
    const c1b = readSeparationC1(resolveColorSpaceEntry(doc, 'CS2'));
    expect(c1b).toEqual([5 / 255, 6 / 255, 7 / 255, 8 / 255]);

    const contentRef = page.node.get(PDFName.of('Contents'));
    if (!(contentRef instanceof PDFRef)) throw new Error('expected ref');
    const ops = readStreamOps(doc, contentRef);
    const k = ops.filter((op) => op.kind === 'operator' && op.name === 'k').at(-1);
    expect(k).toBeDefined();
    if (k?.kind !== 'operator') throw new Error('expected operator');
    expect(k.operands).toHaveLength(4);
    const values = k.operands.map((o) => (o.kind === 'number' ? o.value : Number.NaN));
    expect(values[0]).toBeCloseTo(0.5 * (100 / 255), 10);
    expect(values[1]).toBeCloseTo(0.5 * (50 / 255), 10);
    expect(values[2]).toBeCloseTo(0, 10);
    expect(values[3]).toBeCloseTo(0.5 * (10 / 255), 10);

    // SpotB scn is unchanged.
    const scn = ops.find((op) => op.kind === 'operator' && op.name === 'scn');
    expect(scn).toBeDefined();
    if (scn?.kind !== 'operator') throw new Error('expected operator');
    expect(scn.operands).toHaveLength(1);
  });

  it('emits initial 100% tint k/K for to-process cs/CS without scn/SCN (ISO 32000-1 Table 74)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sep = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.2, 0.3, 0.4] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sep } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, '/CS1 cs 0 0 10 10 re f\n/CS1 CS 0 0 10 10 re S'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 100, m: 50, y: 25, k: 10 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const contentRef = page.node.get(PDFName.of('Contents'));
    if (!(contentRef instanceof PDFRef)) throw new Error('expected content ref');
    const ops = readStreamOps(doc, contentRef);
    const k = ops.find((op) => op.kind === 'operator' && op.name === 'k');
    const K = ops.find((op) => op.kind === 'operator' && op.name === 'K');
    expect(k).toBeDefined();
    expect(K).toBeDefined();
    if (k?.kind === 'operator' && K?.kind === 'operator') {
      const expected = [100 / 255, 50 / 255, 25 / 255, 10 / 255];
      const kValues = k.operands.map((op) => (op.kind === 'number' ? op.value : Number.NaN));
      const KValues = K.operands.map((op) => (op.kind === 'number' ? op.value : Number.NaN));
      for (let i = 0; i < 4; i += 1) {
        expect(kValues[i]).toBeCloseTo(expected[i] as number, 10);
        expect(KValues[i]).toBeCloseTo(expected[i] as number, 10);
      }
    }
    expect(ops.some((op) => op.kind === 'operator' && op.name === 'cs')).toBe(false);
    expect(ops.some((op) => op.kind === 'operator' && op.name === 'CS')).toBe(false);
  });

  it('rejects sc/SC while a rewritten Separation/DeviceN colour space is active', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sep = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sep } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, '/CS1 cs 0.5 sc 0 0 10 10 re f'));
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 0, m: 255, y: 0, k: 0 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    await expect(rewriteArtworkSpots(doc, plan)).rejects.toThrow(/sc\/SC/);
  });

  it('rejects Shading DeviceN channel reordering even when channel count is unchanged (WU-11-10)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const cmyk = { c: 10, m: 20, y: 30, k: 40 };
    const dnRef = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA', 'Cyan', 'Magenta', 'Yellow', 'Black'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
      { Subtype: 'NChannel', Colorants: {} },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({
      Shading: {
        Sh1: ctx.obj({ ShadingType: 2, ColorSpace: dnRef, Coords: [0, 0, 10, 10] }),
      },
    }));
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', cmyk)]]),
      printingOrder: ['Cyan', 'Magenta', 'Yellow', 'Black', 'SpotA'],
    });
    await expect(rewriteArtworkSpots(doc, plan))
      .rejects.toThrow(/Shading DeviceN channel reordering or tint remapping/);
  });

  it('processes annotation appearances when page has no own /Resources (WU-11-11)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sep = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    const apRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10],
        Resources: ctx.obj({ ColorSpace: { CS1: sep } }),
      }),
      Buffer.from('/CS1 cs 0.25 scn 0 0 10 10 re f', 'latin1'),
    ));
    const annotRef = ctx.register(ctx.obj({
      Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 10, 10], AP: { N: apRef },
    }));
    page.node.set(PDFName.of('Annots'), ctx.obj([annotRef]));
    // Deliberately no page /Resources.

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 0, m: 255, y: 0, k: 0 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const ap = ctx.lookup(apRef) as PDFRawStream;
    expect(Buffer.from(decodePdfRawStreamBounded(ap)).toString('latin1')).toMatch(/\bk\b/);
    const apCs = ap.dict.lookupMaybe(PDFName.of('Resources'), PDFDict)
      ?.lookupMaybe(PDFName.of('ColorSpace'), PDFDict)?.get(PDFName.of('CS1'));
    expect(apCs).toEqual(PDFName.of('DeviceCMYK'));
  });

  it('does not mark an already-canonical Separation resource as changed (WU-11-11)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const cmyk = { c: 10, m: 20, y: 30, k: 40 };
    const factory = createPdfColorSpaceFactory(doc, { printingOrder: [], solidities: {} });
    const sepRef = factory.getSeparationRef({
      spotName: 'SpotA',
      alternate: { model: 'cmyk', cmyk },
    });
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sepRef } }));
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', cmyk)]]),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(false);
  });

  it('rewrites ExtGState /SMask /G group and page annotation /AP streams (WU-10-12)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sep = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    const groupRef = ctx.register(PDFRawStream.of(
      ctx.obj({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], Resources: ctx.obj({ ColorSpace: { CS1: sep } }) }),
      Buffer.from('/CS1 cs 0.5 scn 0 0 10 10 re f', 'latin1'),
    ));
    const smaskDict = ctx.obj({ S: 'Alpha', G: groupRef });
    page.node.set(PDFName.of('Resources'), ctx.obj({
      ColorSpace: { CS1: sep },
      ExtGState: { GS1: ctx.obj({ Type: 'ExtGState', SMask: smaskDict }) },
    }));
    const apRef = ctx.register(PDFRawStream.of(
      ctx.obj({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], Resources: ctx.obj({ ColorSpace: { CS1: sep } }) }),
      Buffer.from('/CS1 cs 0.25 scn 0 0 10 10 re f', 'latin1'),
    ));
    const annotRef = ctx.register(ctx.obj({
      Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 10, 10], AP: { N: apRef },
    }));
    page.node.set(PDFName.of('Annots'), ctx.obj([annotRef]));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 0, m: 255, y: 0, k: 0 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const group = ctx.lookup(groupRef) as PDFRawStream;
    const ap = ctx.lookup(apRef) as PDFRawStream;
    expect(Buffer.from(decodePdfRawStreamBounded(group)).toString('latin1')).toMatch(/\bk\b/);
    expect(Buffer.from(decodePdfRawStreamBounded(ap)).toString('latin1')).toMatch(/\bk\b/);
    const groupCs = group.dict.lookupMaybe(PDFName.of('Resources'), PDFDict)?.lookupMaybe(PDFName.of('ColorSpace'), PDFDict)?.get(PDFName.of('CS1'));
    expect(groupCs).toEqual(PDFName.of('DeviceCMYK'));
    const apCs = ap.dict.lookupMaybe(PDFName.of('Resources'), PDFDict)?.lookupMaybe(PDFName.of('ColorSpace'), PDFDict)?.get(PDFName.of('CS1'));
    expect(apCs).toEqual(PDFName.of('DeviceCMYK'));
  });

  it('re-encodes a 1-bit /Decode [1 0] Separation image to CMYK with default decode (WU-10-12)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepRef = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [1, 0, 0, 0] },
    ]));
    const imgRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
        BitsPerComponent: 1, ColorSpace: sepRef, Decode: [1, 0],
      }),
      Buffer.from([0x40]),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q /Im1 Do Q'));
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 255, m: 0, y: 0, k: 0 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const img = ctx.lookup(imgRef) as PDFRawStream;
    expect(img.dict.get(PDFName.of('ColorSpace'))).toEqual(PDFName.of('DeviceCMYK'));
    expect(img.dict.get(PDFName.of('BitsPerComponent'))).toEqual(PDFNumber.of(1));
    expect(img.dict.get(PDFName.of('Decode'))).toBeUndefined();
    // pixel0 sample 0 decoded via [1 0] => 1 (full CMYK), pixel1 sample 1 => 0.
    expect(Array.from(decodePdfRawStreamBounded(img))).toEqual([0x80]);
  });

  it('re-encodes a process-converted Separation image to 4-channel DeviceCMYK and preserves SMask', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const csArr = ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]);
    const csRef = ctx.register(csArr);
    const smaskStream = PDFRawStream.of(
      ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceGray' }),
      deflateSync(Buffer.from([0, 255])),
    );
    const smaskRef = ctx.register(smaskStream);
    const imgStream = PDFRawStream.of(
      ctx.obj({
        Type: 'XObject',
        Subtype: 'Image',
        Width: 2,
        Height: 1,
        BitsPerComponent: 8,
        ColorSpace: csRef,
        SMask: smaskRef,
        Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([128, 255])),
    );
    const imgRef = ctx.register(imgStream);
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 2 0 0 1 0 0 cm /Im1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 100, m: 0, y: 0, k: 0 })],
      ]),
      processConvertedSpots: new Set(['SpotA']),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    const newImg = doc.context.lookup(imgRef);
    expect(newImg).toBeInstanceOf(PDFRawStream);
    const newImgStream = newImg as PDFRawStream;
    expect(newImgStream.dict.get(PDFName.of('ColorSpace'))).toEqual(PDFName.of('DeviceCMYK'));
    expect(newImgStream.dict.get(PDFName.of('SMask'))).toEqual(smaskRef);

    const samples = decodePdfRawStreamBounded(newImgStream);
    // 2 pixels × 4 channels: tint 128 → round(128*100/255)=50; tint 255 → 100.
    expect(Array.from(samples)).toEqual([50, 0, 0, 0, 100, 0, 0, 0]);
  });

  it('preserves image sample bytes when only the Separation name is canonicalized', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const csArr = ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]);
    const csRef = ctx.register(csArr);
    const rawSamples = deflateSync(Buffer.from([7, 8, 9, 10]));
    const imgStream = PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2, BitsPerComponent: 8,
        ColorSpace: csRef, Filter: 'FlateDecode',
      }),
      rawSamples,
    );
    const imgRef = ctx.register(imgStream);
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 2 0 0 2 0 0 cm /Im1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 50, m: 60, y: 70, k: 80 })],
      ]),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    const newImg = doc.context.lookup(imgRef);
    expect(newImg).toBeInstanceOf(PDFRawStream);
    // Samples unchanged (same 1-channel count); only the colour space was swapped.
    expect((newImg as PDFRawStream).contents).toEqual(rawSamples);
    expect(decodePdfRawStreamBounded(newImg as PDFRawStream)).toEqual(new Uint8Array([7, 8, 9, 10]));
  });

  it('rewrites spot colour spaces nested inside Form XObjects', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const innerSep = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    const formStream = PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10],
        Resources: ctx.obj({ ColorSpace: { CS1: innerSep } }),
      }),
      Buffer.from('/CS1 cs 0.5 scn 0 0 10 10 re f', 'latin1'),
    );
    const formRef = ctx.register(formStream);
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { F1: formRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 10 0 0 10 0 0 cm /F1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 30, m: 40, y: 50, k: 60 })],
      ]),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    const newForm = doc.context.lookup(formRef);
    expect(newForm).toBeInstanceOf(PDFRawStream);
    const resources = (newForm as PDFRawStream).dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
    expect(resources).toBeDefined();
    const cs = resources?.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
    const val = cs?.get(PDFName.of('CS1'));
    const resolved = val instanceof PDFRef ? doc.context.lookup(val) : val;
    const c1 = readSeparationC1(resolved);
    expect(c1).toEqual([30 / 255, 40 / 255, 50 / 255, 60 / 255]);
  });

  it('preserves unaffected content streams byte-for-byte and serializes changed streams faithfully', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepA = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sepA } }));

    const changedContent = Buffer.from(
      '/CS1 cs 0.5 scn (Hello) Tj <4869> Tj [1 2 3] TJ',
      'latin1',
    );
    const changedRef = ctx.register(PDFRawStream.of(ctx.obj({}), changedContent));
    const untouchedContent = deflateSync(Buffer.from('0 0 0 1 k 0 0 10 10 re f', 'latin1'));
    const untouchedRef = ctx.register(
      PDFRawStream.of(ctx.obj({ Filter: 'FlateDecode' }), untouchedContent),
    );
    page.node.set(PDFName.of('Contents'), ctx.obj([changedRef, untouchedRef]));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 100, m: 0, y: 0, k: 0 })],
      ]),
      processConvertedSpots: new Set(['SpotA']),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    // Unaffected stream is untouched (same compressed bytes).
    const untouched = doc.context.lookup(untouchedRef);
    expect(untouched).toBeInstanceOf(PDFRawStream);
    expect((untouched as PDFRawStream).contents).toEqual(untouchedContent);

    // Changed stream: literal string, hex string, and array survive re-serialization.
    const ops = readStreamOps(doc, changedRef);
    const strings = ops.filter((op) => op.kind === 'operator' && op.name === 'Tj');
    const textOps = strings.flatMap((op) => (op.kind === 'operator' ? op.operands : []));
    const textBytes = textOps
      .filter((o) => o.kind === 'string')
      .map((o) => (o.kind === 'string' ? o.bytes.toString('latin1') : ''));
    expect(textBytes).toEqual(['Hello', 'Hi']);

    const arrayOp = ops.find((op) => op.kind === 'operator' && op.name === 'TJ');
    expect(arrayOp).toBeDefined();
    if (arrayOp?.kind === 'operator') {
      const arr = arrayOp.operands[0];
      expect(arr?.kind).toBe('array');
      if (arr?.kind === 'array') {
        expect(arr.items.map((i) => (i.kind === 'number' ? i.value : Number.NaN))).toEqual([1, 2, 3]);
      }
    }
  });

  it('re-encodes a 4-channel DeviceN image when all four spots convert to process (same channel count)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const csRef = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA', 'SpotB', 'SpotC', 'SpotD'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
      { Subtype: 'DeviceN', Colorants: {} },
    ]));
    const imgStream = PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: csRef, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([255, 0, 0, 0])),
    );
    const imgRef = ctx.register(imgStream);
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 1 0 0 1 0 0 cm /Im1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 0, m: 255, y: 255, k: 0 })],
        ['SpotB', cmykDef('SpotB', { c: 1, m: 2, y: 3, k: 4 })],
        ['SpotC', cmykDef('SpotC', { c: 5, m: 6, y: 7, k: 8 })],
        ['SpotD', cmykDef('SpotD', { c: 9, m: 10, y: 11, k: 12 })],
      ]),
      processConvertedSpots: new Set(['SpotA', 'SpotB', 'SpotC', 'SpotD']),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const img = doc.context.lookup(imgRef) as PDFRawStream;
    expect(img.dict.get(PDFName.of('ColorSpace'))).toEqual(PDFName.of('DeviceCMYK'));
    expect(Array.from(decodePdfRawStreamBounded(img))).toEqual([0, 255, 255, 0]);
  });

  it('re-encodes a 5-channel DeviceN image to reorder process channels', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const csRef = ctx.register(ctx.obj([
      'DeviceN',
      ['Yellow', 'Cyan', 'Magenta', 'Black', 'SpotA'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
      { Subtype: 'DeviceN', Colorants: {} },
    ]));
    const imgRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: csRef, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([10, 20, 30, 40, 50])),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 1 0 0 1 0 0 cm /Im1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 20, m: 30, y: 40, k: 50 })],
      ]),
      printingOrder: ['Cyan', 'Magenta', 'Yellow', 'Black', 'SpotA'],
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const img = doc.context.lookup(imgRef) as PDFRawStream;
    const cs = doc.context.lookup(img.dict.get(PDFName.of('ColorSpace'))) as PDFArray;
    const names = cs.lookup(1, PDFArray).asArray().map((n) => (n as PDFName).decodeText());
    expect(names).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black', 'SpotA']);
    expect(Array.from(decodePdfRawStreamBounded(img))).toEqual([20, 30, 10, 40, 50]);
  });

  it('does not mark an already-canonical Separation image as changed', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const canonicalCs = ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [50 / 255, 60 / 255, 70 / 255, 80 / 255] },
    ]);
    const imgRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: canonicalCs, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([128])),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 1 0 0 1 0 0 cm /Im1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 50, m: 60, y: 70, k: 80 })],
      ]),
    });

    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(false);
  });

  it('canonicalizes an identity DeviceN image with partial Process/Components without re-encoding pixels', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const cmyk = { c: 10, m: 20, y: 30, k: 40 };
    const dnRef = ctx.register(ctx.obj([
      'DeviceN',
      ['Cyan', 'SpotA'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1, 0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.2, 0.3, 0.4] },
      {
        Subtype: 'NChannel',
        Colorants: {},
        Process: { ColorSpace: 'DeviceCMYK', Components: ['Cyan'] },
      },
    ]));
    const imgRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: dnRef, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([128, 200])),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 1 0 0 1 0 0 cm /Im1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', cmyk)]]),
      printingOrder: ['SpotA'],
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const img = doc.context.lookup(imgRef) as PDFRawStream;
    expect(Array.from(decodePdfRawStreamBounded(img))).toEqual([128, 200]);
    const canonical = doc.context.lookup(img.dict.get(PDFName.of('ColorSpace'))) as PDFArray;
    const names = canonical.lookup(1, PDFArray);
    expect([0, 1].map((i) => (names.lookup(i, PDFName) as PDFName).decodeText())).toEqual(['Cyan', 'SpotA']);
    const attrs = canonical.lookup(4, PDFDict);
    const processComponents = attrs.lookup(PDFName.of('Process'), PDFDict).lookup(PDFName.of('Components'), PDFArray);
    expect([0, 1, 2, 3].map((i) => (processComponents.lookup(i, PDFName) as PDFName).decodeText()))
      .toEqual(['Cyan', 'Magenta', 'Yellow', 'Black']);
  });

  it('does not re-register or mark changed for an already-canonical identity DeviceN image', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const cmyk = { c: 10, m: 20, y: 30, k: 40 };
    const factory = createPdfColorSpaceFactory(doc, { printingOrder: ['SpotA'], solidities: {} });
    const dnRef = ctx.register(factory.getDeviceNArray({
      colorants: [
        { name: 'Cyan', type: 'process' },
        { name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk }, cmyk },
      ],
    }));
    const imgRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: dnRef, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([128, 200])),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: imgRef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 1 0 0 1 0 0 cm /Im1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', cmyk)]]),
      printingOrder: ['SpotA'],
    });
    const beforeObjects = doc.context.enumerateIndirectObjects().length;
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(false);
    expect(doc.context.enumerateIndirectObjects().length).toBe(beforeObjects);
    const img = doc.context.lookup(imgRef) as PDFRawStream;
    expect(img.dict.get(PDFName.of('ColorSpace'))).toBe(dnRef);
  });

  it('keeps the separation cache valid when an identity image comparison is followed by another SpotA image (WU-10.2-01)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const cmyk = { c: 10, m: 20, y: 30, k: 40 };
    const factory = createPdfColorSpaceFactory(doc, { printingOrder: ['SpotA'], solidities: {} });
    const canonicalDnRef = ctx.register(factory.getDeviceNArray({
      colorants: [
        { name: 'Cyan', type: 'process' },
        { name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk }, cmyk },
      ],
    }));
    const img1Ref = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: canonicalDnRef, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([128, 200])),
    ));

    // Second image uses the same spot and needs canonicalization (partial
    // /Process /Components), but is processed only after the first image's
    // identity comparison has run.
    const nonCanonicalDnRef = ctx.register(ctx.obj([
      'DeviceN',
      ['Cyan', 'SpotA'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1, 0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.2, 0.3, 0.4] },
      {
        Subtype: 'NChannel',
        Colorants: {},
        Process: { ColorSpace: 'DeviceCMYK', Components: ['Cyan'] },
      },
    ]));
    const img2Ref = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: nonCanonicalDnRef, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([80, 160])),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: img1Ref, Im2: img2Ref } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 1 0 0 1 0 0 cm /Im1 Do /Im2 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', cmyk)]]),
      printingOrder: ['SpotA'],
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    // First canonical image must have been recognized as equal and left alone.
    const img1 = doc.context.lookup(img1Ref) as PDFRawStream;
    expect(img1.dict.get(PDFName.of('ColorSpace'))).toBe(canonicalDnRef);

    const reloaded = await PDFDocument.load(await doc.save());
    const reloadedPage = reloaded.getPages()[0]!;
    const reloadedXObjects = reloadedPage.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    const reloadedImg2Ref = reloadedXObjects.get(PDFName.of('Im2'));
    expect(reloadedImg2Ref).toBeInstanceOf(PDFRef);
    const reloadedImg2 = reloaded.context.lookup(reloadedImg2Ref) as PDFRawStream;
    const reloadedCs = reloaded.context.lookup(reloadedImg2.dict.get(PDFName.of('ColorSpace')));
    expect(reloadedCs).toBeInstanceOf(PDFArray);
    const colorants = (reloadedCs as PDFArray).lookup(4, PDFDict).lookup(PDFName.of('Colorants'), PDFDict);
    const spotARef = colorants.get(PDFName.of('SpotA'));
    expect(spotARef).toBeInstanceOf(PDFRef);
    const resolvedSpot = reloaded.context.lookup(spotARef);
    expect(resolvedSpot).toBeInstanceOf(PDFArray);
    expect((resolvedSpot as PDFArray).lookup(0)).toEqual(PDFName.of('Separation'));
    expect((resolvedSpot as PDFArray).lookup(1)).toEqual(PDFName.of('SpotA'));
    expect(Array.from(decodePdfRawStreamBounded(reloadedImg2))).toEqual([80, 160]);
  });

  it('leaves an already-canonical identity DeviceN resource and its content unchanged', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const cmyk = { c: 10, m: 20, y: 30, k: 40 };
    const factory = createPdfColorSpaceFactory(doc, { printingOrder: ['SpotA'], solidities: {} });
    const dnRef = ctx.register(factory.getDeviceNArray({
      colorants: [{
        name: 'SpotA',
        type: 'spot',
        alternate: { model: 'cmyk', cmyk },
        cmyk,
      }],
    }));
    const content = '/CS1 cs 0.5 scn 0 0 10 10 re f';
    const contentRef = rawContentStream(doc, content);
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: dnRef } }));
    page.node.set(PDFName.of('Contents'), contentRef);

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', cmyk)]]),
      printingOrder: ['SpotA'],
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(false);
    expect(Buffer.from(decodePdfRawStreamBounded(doc.context.lookup(contentRef) as PDFRawStream)).toString('latin1'))
      .toBe(content);
  });

  it('updates a non-canonical identity DeviceN resource without rewriting its content stream', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const cmyk = { c: 10, m: 20, y: 30, k: 40 };
    const dnRef = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.2, 0.3, 0.4] },
      { Subtype: 'DeviceN', Colorants: {} },
    ]));
    const content = '/CS1 cs 0.5 scn 0 0 10 10 re f';
    const contentRef = rawContentStream(doc, content);
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: dnRef } }));
    page.node.set(PDFName.of('Contents'), contentRef);

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', cmyk)]]),
      printingOrder: ['SpotA'],
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    expect(Buffer.from(decodePdfRawStreamBounded(doc.context.lookup(contentRef) as PDFRawStream)).toString('latin1'))
      .toBe(content);
  });

  it('does not mark an already-canonical Separation shading color space as changed', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const canonicalCs = ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [50 / 255, 60 / 255, 70 / 255, 80 / 255] },
    ]);
    page.node.set(PDFName.of('Resources'), ctx.obj({
      Shading: {
        Sh1: ctx.obj({ ShadingType: 2, ColorSpace: canonicalCs, Coords: [0, 0, 10, 10] }),
      },
    }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, '/Sh1 sh'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 50, m: 60, y: 70, k: 80 })]]),
    });
    const beforeObjects = doc.context.enumerateIndirectObjects().length;
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(false);
    expect(doc.context.enumerateIndirectObjects().length).toBe(beforeObjects);
  });

  it('handles cyclic Form XObject references without stack overflow', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepRef = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    const formARef = ctx.nextRef();
    const formBRef = ctx.nextRef();
    const formA = PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10],
        Resources: ctx.obj({ ColorSpace: { CS1: sepRef }, XObject: { FB: formBRef } }),
      }),
      Buffer.from('/CS1 cs 0.5 scn 0 0 10 10 re f', 'latin1'),
    );
    const formB = PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10],
        Resources: ctx.obj({ ColorSpace: { CS1: sepRef }, XObject: { FA: formARef } }),
      }),
      Buffer.from('/CS1 cs 0.25 scn 0 0 10 10 re f', 'latin1'),
    );
    ctx.assign(formARef, formA);
    ctx.assign(formBRef, formB);
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { FA: formARef } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q 10 0 0 10 0 0 cm /FA Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 255, m: 0, y: 0, k: 0 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const rewrittenA = doc.context.lookup(formARef) as PDFRawStream;
    const rewrittenB = doc.context.lookup(formBRef) as PDFRawStream;
    expect(Buffer.from(decodePdfRawStreamBounded(rewrittenA)).toString('latin1')).toContain(' k');
    expect(Buffer.from(decodePdfRawStreamBounded(rewrittenB)).toString('latin1')).toContain(' k');
  });

  it('rewrites shared Form and Image XObjects once and handles child Resources inheriting parent ColorSpace scope', async () => {
    const doc = await PDFDocument.create();
    const page1 = doc.addPage([100, 100]);
    const page2 = doc.addPage([100, 100]);
    const ctx = doc.context;
    const deviceNRef = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA', 'SpotB'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
      { Subtype: 'DeviceN', Colorants: {} },
    ]));
    const sharedImageRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8,
        ColorSpace: deviceNRef, Filter: 'FlateDecode',
      }),
      deflateSync(Buffer.from([51, 128])),
    ));
    const sharedFormRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10],
        Resources: ctx.obj({ ColorSpace: { CS1: deviceNRef } }),
      }),
      Buffer.from('/CS1 cs 0.2 0.3 scn 0 0 10 10 re f', 'latin1'),
    ));
    const resources = ctx.obj({
      XObject: { Im: sharedImageRef, Fm: sharedFormRef },
      ColorSpace: { CDEV: deviceNRef },
    });
    page1.node.set(PDFName.of('Resources'), resources);
    page2.node.set(PDFName.of('Resources'), resources);
    page1.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q /Fm Do /Im Do Q'));
    page2.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q /Fm Do /Im Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotC', cmykDef('SpotC', { c: 10, m: 20, y: 30, k: 40 })]]),
      aliasMap: new Map([['SpotA', 'SpotC'], ['SpotB', 'SpotC']]),
      printingOrder: ['SpotC'],
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    const img = doc.context.lookup(sharedImageRef) as PDFRawStream;
    const cs = doc.context.lookup(img.dict.get(PDFName.of('ColorSpace'))) as PDFArray;
    expect(cs.lookup(1, PDFArray).size()).toBe(1);
    expect(cs.lookup(1, PDFArray).lookup(0)).toEqual(PDFName.of('SpotC'));
    expect(decodePdfRawStreamBounded(img)).toEqual(new Uint8Array([179]));

    const form = doc.context.lookup(sharedFormRef) as PDFRawStream;
    const ops = readContentOperations(Buffer.from(decodePdfRawStreamBounded(form)));
    const scn = ops.find((op) => op.kind === 'operator' && op.name === 'scn');
    expect(scn?.kind).toBe('operator');
    if (scn?.kind === 'operator') {
      expect(scn.operands).toHaveLength(1);
      const tint = scn.operands[0];
      if (tint?.kind === 'number') expect(tint.value).toBeCloseTo(0.5, 12);
    }
  });

  it('inherits parent ColorSpace rewrite scope when child Form omits its own Resources', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepRef = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
    ]));
    const formRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10],
      }),
      Buffer.from('/CS1 cs 0.5 scn 0 0 10 10 re f', 'latin1'),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({
      ColorSpace: { CS1: sepRef },
      XObject: { F1: formRef },
    }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q /F1 Do Q'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 100, m: 0, y: 0, k: 0 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);
    const form = doc.context.lookup(formRef) as PDFRawStream;
    const ops = readContentOperations(Buffer.from(decodePdfRawStreamBounded(form)));
    const k = ops.find((op) => op.kind === 'operator' && op.name === 'k');
    expect(k).toBeDefined();
  });

  it.each(['XObject', 'Pattern'] as const)('uses independent inherited scopes for shared %s streams', async (kind) => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const shared = ctx.register(PDFRawStream.of(
      kind === 'XObject'
        ? ctx.obj({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10] })
        : ctx.obj({ Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1,
          BBox: [0, 0, 10, 10], XStep: 10, YStep: 10 }),
      Buffer.from('/CS1 cs 0.5 scn 0 0 10 10 re f', 'ascii'),
    ));
    const entries = ctx.obj({ Shared: shared });
    const pages = ['SpotA', 'SpotB', 'SpotB'].map((name) => {
      const page = doc.addPage([100, 100]);
      const cs = ctx.obj(['Separation', name, 'DeviceCMYK',
        { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [1, 0, 0, 0] }]);
      page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: cs }, [kind]: entries }));
      return page;
    });
    const plan = makePlan({
      canonicalSeparations: new Map([
        ['SpotA', cmykDef('SpotA', { c: 255, m: 0, y: 0, k: 0 })],
        ['SpotB', cmykDef('SpotB', { c: 0, m: 255, y: 0, k: 0 })],
      ]),
      processConvertedSpots: new Set(['SpotA', 'SpotB']),
    });
    await rewriteArtworkSpots(doc, plan);
    const refs = pages.map((page) => page.node.Resources()?.lookup(PDFName.of(kind), PDFDict)
      .get(PDFName.of('Shared')));
    expect(refs[0]).toBe(shared);
    expect(refs[1]).not.toBe(shared);
    expect(refs[2]).toBe(refs[1]);
    const contents = refs.map((ref) => {
      const stream = ctx.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error('Expected rewritten resource stream');
      return Buffer.from(decodePdfRawStreamBounded(stream)).toString('ascii');
    });
    expect(contents[0]).toContain('0.5 0 0 0 k');
    expect(contents[1]).toContain('0 0.5 0 0 k');
  });

  it('isolates child Form and Pattern /Resources from parent ColorSpace rewrites (ISO 32000-1 §7.8.3)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepRef = ctx.register(ctx.obj([
      'Separation', 'SpotA', 'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 0, 0, 0] },
    ]));
    const formOriginal = '/CS1 cs 0 1 0 0 scn';
    const formRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10],
        Resources: ctx.obj({ ColorSpace: { CS1: PDFName.of('DeviceCMYK') } }),
      }),
      Buffer.from(formOriginal, 'latin1'),
    ));
    const patternOriginal = '/CS1 cs 0 1 0 0 scn';
    const patternRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1,
        BBox: [0, 0, 10, 10], XStep: 10, YStep: 10,
        Resources: ctx.obj({ ColorSpace: { CS1: PDFName.of('DeviceCMYK') } }),
      }),
      Buffer.from(patternOriginal, 'latin1'),
    ));
    page.node.set(PDFName.of('Resources'), ctx.obj({
      ColorSpace: { CS1: sepRef },
      XObject: { F1: formRef },
      Pattern: { P1: patternRef },
    }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, 'q /F1 Do Q /Pattern cs /P1 scn'));

    const plan = makePlan({
      canonicalSeparations: new Map([['SpotA', cmykDef('SpotA', { c: 100, m: 0, y: 0, k: 0 })]]),
      processConvertedSpots: new Set(['SpotA']),
    });
    const result = await rewriteArtworkSpots(doc, plan);
    expect(result.changed).toBe(true);

    const form = doc.context.lookup(formRef) as PDFRawStream;
    expect(Buffer.from(decodePdfRawStreamBounded(form)).toString('latin1')).toBe(formOriginal);
    const pattern = doc.context.lookup(patternRef) as PDFRawStream;
    expect(Buffer.from(decodePdfRawStreamBounded(pattern)).toString('latin1')).toBe(patternOriginal);
  });

  it('treats undecodable streams as not equal (fail-closed)', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const corruptFlateA = PDFRawStream.of(ctx.obj({ Filter: 'FlateDecode' }), Buffer.from([0xff, 0x00]));
    const corruptFlateB = PDFRawStream.of(ctx.obj({ Filter: 'FlateDecode' }), Buffer.from([0xff, 0x00]));
    expect(pdfValuesEqual(doc, corruptFlateA, corruptFlateB)).toBe(false);

    const unknownFilterA = PDFRawStream.of(ctx.obj({ Filter: 'UnknownFilter' }), Buffer.from('same'));
    const unknownFilterB = PDFRawStream.of(ctx.obj({ Filter: 'UnknownFilter' }), Buffer.from('same'));
    expect(pdfValuesEqual(doc, unknownFilterA, unknownFilterB)).toBe(false);
  });

  it('performs exactly one batched Lab→CMYK ICC call for three uncached Lab spots', async () => {
    const spy = vi.mocked(transformLabToCmykWithIcc);
    spy.mockClear();
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const csEntries: Record<string, PDFRef> = {};
    const defs = new Map<string, CanonicalSeparationDef>();
    const labs = [
      { l: 50, a: 20, b: 30 },
      { l: 40, a: -10, b: 15 },
      { l: 60, a: 5, b: -20 },
    ];
    labs.forEach((lab, index) => {
      const name = `LabSpot${index + 1}`;
      csEntries[`CS${index + 1}`] = ctx.register(ctx.obj([
        'Separation', name, 'DeviceCMYK',
        { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [lab.l / 100, lab.a / 100, lab.b / 100, 0] },
      ]));
      defs.set(name, {
        spotName: name,
        alternate: { model: 'lab', lab, fallbackCmyk: { c: 0, m: 0, y: 0, k: 0 } },
      });
    });
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: csEntries }));
    page.node.set(
      PDFName.of('Contents'),
      rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 10 10 re f\n/CS2 cs 0.5 scn 0 0 10 10 re f\n/CS3 cs 0.5 scn 0 0 10 10 re f'),
    );
    const plan = makePlan({
      canonicalSeparations: defs,
      processConvertedSpots: new Set(['LabSpot1', 'LabSpot2', 'LabSpot3']),
    });

    const result = await rewriteArtworkSpots(doc, plan, { outputIntentIccProfile: OUTPUT_ICC_BYTES });
    expect(result.changed).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toHaveLength(3);
  }, 30_000);

  it('throws when a Lab DeviceN rebuild lacks an OutputIntent ICC profile', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const deviceN = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
      { Subtype: 'DeviceN', Colorants: {} },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: deviceN } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 10 10 re f'));

    const labDef: CanonicalSeparationDef = {
      spotName: 'SpotB',
      alternate: { model: 'lab', lab: { l: 50, a: 20, b: 30 }, fallbackCmyk: { c: 0, m: 0, y: 0, k: 0 } },
    };
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotB', labDef]]),
      aliasMap: new Map([['SpotA', 'SpotB']]),
      printingOrder: ['SpotB'],
    });

    await expect(rewriteArtworkSpots(doc, plan)).rejects.toThrow(/ICC profile/);
  });

  it('resolves a Lab DeviceN rebuild through the OutputIntent ICC profile', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const deviceN = ctx.register(ctx.obj([
      'DeviceN',
      ['SpotA'],
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0.1, 0.1, 0.1, 0.1] },
      { Subtype: 'DeviceN', Colorants: {} },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: deviceN } }));
    page.node.set(PDFName.of('Contents'), rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 10 10 re f'));

    const labDef: CanonicalSeparationDef = {
      spotName: 'SpotB',
      alternate: { model: 'lab', lab: { l: 50, a: 20, b: 30 }, fallbackCmyk: { c: 0, m: 0, y: 0, k: 0 } },
    };
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotB', labDef]]),
      aliasMap: new Map([['SpotA', 'SpotB']]),
      printingOrder: ['SpotB'],
    });

    const result = await rewriteArtworkSpots(doc, plan, { outputIntentIccProfile: OUTPUT_ICC_BYTES });
    expect(result.changed).toBe(true);

    const deviceNValue = resolveColorSpaceEntry(doc, 'CS1');
    expect(deviceNValue).toBeInstanceOf(PDFArray);
    const names = (deviceNValue as PDFArray).lookup(1);
    expect(names).toBeInstanceOf(PDFArray);
    expect((names as PDFArray).lookup(0)).toEqual(PDFName.of('SpotB'));
    expect((names as PDFArray).size()).toBe(1);
  }, 30_000);
});

describe('imageToPdfSnippet inkPlan integration', () => {
  const snippetInput = {
    pageWidthMm: 25.4,
    pageHeightMm: 25.4,
    imageX: 0,
    imageY: 0,
    imageWidth: 25.4,
    imageHeight: 25.4,
  };
  const artwork = {
    pdfx4: {
      outputIntentProfileId: OUTPUT_ICC_ID,
      outputIntentIccProfile: OUTPUT_ICC_BYTES,
      spotColorPolicy: 'preserve',
    },
  } as const;

  it.skipIf(!gsSupportsPdfxIcc)('canonicalizes a conflicting spot through the EPS snippet and lints clean', async () => {
    const plan = makePlan({
      canonicalSeparations: new Map([['PANTONE_123_C', cmykDef('PANTONE_123_C', { c: 10, m: 90, y: 100, k: 5 })]]),
      printingOrder: ['PANTONE_123_C'],
    });

    const outPath = await imageToPdfSnippet(EPS_SPOT, snippetInput, { artwork, inkPlan: plan });
    const snippetDoc = await PDFDocument.load(new Uint8Array(readFileSync(outPath)), { updateMetadata: false });
    const separations = collectSeparations(snippetDoc);
    expect(separations.get('PANTONE_123_C')).toEqual([10 / 255, 90 / 255, 100 / 255, 5 / 255]);
  }, 60_000);

  it.skipIf(!gsSupportsPdfxIcc)('aliases DeviceN colourants through the EPS snippet without throwing', async () => {
    const plan = makePlan({
      canonicalSeparations: new Map([['SpotB', cmykDef('SpotB', { c: 1, m: 2, y: 3, k: 4 })]]),
      aliasMap: new Map([['SpotA', 'SpotB']]),
      printingOrder: ['SpotB'],
    });

    const outPath = await imageToPdfSnippet(EPS_DEVICEN, snippetInput, { artwork, inkPlan: plan });
    const snippetDoc = await PDFDocument.load(new Uint8Array(readFileSync(outPath)), { updateMetadata: false });
    const separations = collectSeparations(snippetDoc);
    expect(separations.has('SpotA')).toBe(false);
    expect(separations.has('SpotB')).toBe(true);
  }, 60_000);

  it('resolves Lab process conversion in a non-PDF/X snippet using the default CMYK ICC profile', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'snippet-default-icc-'));
    try {
      const inputPath = join(dir, 'lab-input.pdf');
      const doc = await PDFDocument.create();
      const page = doc.addPage([100, 100]);
      const ctx = doc.context;
      const sepRef = ctx.register(ctx.obj([
        'Separation', 'LabSpot', 'DeviceCMYK',
        { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 1, 1, 0] },
      ]));
      page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sepRef } }));
      page.node.set(
        PDFName.of('Contents'),
        rawContentStream(doc, '/CS1 cs 0.5 scn 0 0 100 100 re f'),
      );
      await writeFile(inputPath, await doc.save({ useObjectStreams: false }));
      const plan = makePlan({
        canonicalSeparations: new Map([['LabSpot', {
          spotName: 'LabSpot',
          alternate: { model: 'lab', lab: { l: 50, a: 20, b: -30 }, fallbackCmyk: { c: 0, m: 0, y: 0, k: 0 } },
        }]]),
        processConvertedSpots: new Set(['LabSpot']),
      });
      const outPath = await imageToPdfSnippet(inputPath, snippetInput, { inkPlan: plan });
      expect((await readFile(outPath)).length).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
