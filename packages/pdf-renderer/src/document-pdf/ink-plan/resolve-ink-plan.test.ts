import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  CMYKColor,
  PlacedSpotInkInfo,
  PrintColorSpec,
  SpotAlternateSpec,
} from '@publix/core';
import { transformLabToCmykWithIcc } from '@publix/imaging';
import { ColorRegistryEngineImpl, type PrintPostData } from 'layout-element/engine';
import { InkAliasCycleError, resolveInkPlan } from './resolve-ink-plan.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_PATH = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc');

// ── Fixtures ────────────────────────────────────────────────────────────────

const CMYK_A: CMYKColor = { c: 10, m: 20, y: 30, k: 40 };
const CMYK_B: CMYKColor = { c: 100, m: 90, y: 80, k: 70 };
const BLACK: CMYKColor = { c: 0, m: 0, y: 0, k: 255 };
const FALLBACK: CMYKColor = { c: 0, m: 100, y: 100, k: 0 };
const LAB_RED = { l: 53, a: 80, b: 67 };

const cmykAlt = (cmyk: CMYKColor): SpotAlternateSpec => ({ model: 'cmyk', cmyk });
const labAlt = (
  l: number,
  a: number,
  b: number,
  fallbackCmyk: CMYKColor = FALLBACK,
): SpotAlternateSpec => ({ model: 'lab', lab: { l, a, b }, fallbackCmyk });

const spotSpec = (spotName: string, tint = 100, alternate: SpotAlternateSpec = cmykAlt(CMYK_A)): PrintColorSpec => ({
  kind: 'spot',
  spotName,
  tint,
  alternate,
});

const processSpec = (cmyk: CMYKColor = CMYK_A, overprint?: boolean): PrintColorSpec => ({
  kind: 'process',
  cmyk,
  ...(overprint !== undefined && { overprint }),
});

type DeviceNColorant = NonNullable<Extract<PrintColorSpec, { kind: 'devicen' }>['colorants'][number]>;

const devicenSpec = (colorants: DeviceNColorant[], overprint?: boolean): PrintColorSpec => ({
  kind: 'devicen',
  colorants,
  ...(overprint !== undefined && { overprint }),
});

type FixtureColorSpecCarrier = { colorSpec?: PrintColorSpec };
type FixtureChar = { colorSpec?: PrintColorSpec; outlineColorSpec?: PrintColorSpec };
type FixturePost = {
  colorSpec?: PrintColorSpec;
  backgroundColorSpec?: PrintColorSpec;
  colorizeColorSpec?: PrintColorSpec;
  chars?: FixtureChar[];
  decorations?: FixtureColorSpecCarrier[];
  columnRules?: FixtureColorSpecCarrier[];
  footnoteRules?: FixtureColorSpecCarrier[];
  borderEdges?: FixtureColorSpecCarrier[];
  diagonals?: FixtureColorSpecCarrier[];
  placedSpotInks?: PlacedSpotInkInfo[];
};

const makePage = (...posts: FixturePost[]): PrintPostData[] =>
  posts.map((post) => post as unknown as PrintPostData);

const baseInput = (pages: PrintPostData[][]) => ({
  pages,
  spotColorPolicy: 'preserve' as const,
  pdfStandard: 'NONE' as const,
});

// ── Aliasing ────────────────────────────────────────────────────────────────

describe('resolveInkPlan — aliasing', () => {
  it('resolves an alias chain A→B→C to canonical C and records every intermediate', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage(
          { colorSpec: spotSpec('A', 100, cmykAlt(CMYK_A)) },
          { colorSpec: spotSpec('B', 100, cmykAlt(CMYK_B)) },
          { colorSpec: spotSpec('C', 100, cmykAlt(BLACK)) },
        ),
      ]),
      inkManager: {
        inks: { A: { aliasTo: 'B' }, B: { aliasTo: 'C' }, D: { aliasTo: 'C' } },
      },
    });

    expect([...plan.aliasMap.keys()].sort()).toEqual(['A', 'B', 'D']);
    expect(plan.aliasMap.get('A')).toBe('C');
    expect(plan.aliasMap.get('B')).toBe('C');
    expect(plan.aliasMap.get('D')).toBe('C');
    expect([...plan.canonicalSeparations.keys()]).toEqual(['C']);
  });

  it('throws InkAliasCycleError for a cycle A→B→A with the cycle path', async () => {
    await expect(
      resolveInkPlan({
        ...baseInput([
          makePage({ colorSpec: spotSpec('A') }, { colorSpec: spotSpec('B') }),
        ]),
        inkManager: { inks: { A: { aliasTo: 'B' }, B: { aliasTo: 'A' } } },
      }),
    ).rejects.toMatchObject({
      name: 'InkAliasCycleError',
      cycle: ['A', 'B', 'A'],
    });
  });

  it('throws InkAliasCycleError for a self-alias A→A', async () => {
    await expect(
      resolveInkPlan({
        ...baseInput([makePage({ colorSpec: spotSpec('A') })]),
        inkManager: { inks: { A: { aliasTo: 'A' } } },
      }),
    ).rejects.toMatchObject({
      name: 'InkAliasCycleError',
      cycle: ['A', 'A'],
    });
  });

  it('adopts the source definition under a missing alias target name', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('S', 100, cmykAlt(CMYK_A)) })]),
      inkManager: { inks: { S: { aliasTo: 'T' } } },
    });

    expect(plan.aliasMap.get('S')).toBe('T');
    expect([...plan.canonicalSeparations.keys()]).toEqual(['T']);
    expect(plan.canonicalSeparations.get('T')?.alternate).toEqual(cmykAlt(CMYK_A));
  });

  it('rejects system swatch and PDF reserved aliasTo targets', async () => {
    const forbiddenTargets = ['[None]', '[Paper]', '[Registration]', '[Black]', 'All', 'None'];
    for (const target of forbiddenTargets) {
      await expect(
        resolveInkPlan({
          ...baseInput([makePage({ colorSpec: spotSpec('SpotA') })]),
          inkManager: { inks: { SpotA: { aliasTo: target } } },
        }),
      ).rejects.toThrow(/Invalid ink alias target/);
    }
  });
});

// ── Process conversion ───────────────────────────────────────────────────────

describe('resolveInkPlan — process conversion', () => {
  it('converts every spot to process when allSpotsToProcess is true (with tint scaling)', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('Gold', 100, cmykAlt(BLACK)) })]),
      inkManager: { allSpotsToProcess: true },
    });

    expect(plan.processConvertedSpots.has('Gold')).toBe(true);
    expect(plan.resolveSpec(spotSpec('Gold', 50, cmykAlt(BLACK)))).toEqual({
      kind: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 127.5 },
    });
  });

  it('converts every spot to process when spotColorPolicy is convert-to-process', async () => {
    const plan = await resolveInkPlan({
      pages: [makePage({ colorSpec: spotSpec('Gold', 100, cmykAlt(BLACK)) })],
      spotColorPolicy: 'convert-to-process',
      pdfStandard: 'NONE',
    });

    expect(plan.processConvertedSpots.has('Gold')).toBe(true);
    expect(plan.resolveSpec(spotSpec('Gold')).kind).toBe('cmyk');
  });

  it('propagates convertToProcess from an intermediate alias node (A→B→C, only A used)', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('A', 100, cmykAlt(CMYK_A)) })]),
      inkManager: {
        inks: {
          A: { aliasTo: 'B' },
          B: { aliasTo: 'C', convertToProcess: true },
        },
      },
    });
    expect(plan.aliasMap.get('A')).toBe('C');
    expect(plan.processConvertedSpots.has('C')).toBe(true);
    const resolved = plan.resolveSpec(spotSpec('A', 50, cmykAlt(CMYK_A)));
    expect(resolved.kind).toBe('cmyk');
    if (resolved.kind === 'cmyk') {
      expect(resolved.cmyk).toEqual({
        c: CMYK_A.c * 0.5,
        m: CMYK_A.m * 0.5,
        y: CMYK_A.y * 0.5,
        k: CMYK_A.k * 0.5,
      });
    }
  });

  it('converts only the individually flagged spot and leaves the other as separation', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage(
          { colorSpec: spotSpec('SpotA', 100, cmykAlt(CMYK_A)) },
          { colorSpec: spotSpec('SpotB', 100, cmykAlt(CMYK_B)) },
        ),
      ]),
      inkManager: { inks: { SpotA: { convertToProcess: true } } },
    });

    expect(plan.processConvertedSpots.has('SpotA')).toBe(true);
    expect(plan.processConvertedSpots.has('SpotB')).toBe(false);
    expect(plan.resolveSpec(spotSpec('SpotA')).kind).toBe('cmyk');
    expect(plan.resolveSpec(spotSpec('SpotB')).kind).toBe('separation');
  });
});

// ── DeviceN / Mixed Ink ──────────────────────────────────────────────────────

describe('resolveInkPlan — DeviceN', () => {
  it('scans mixed ink with rejected spot references through the engine', async () => {
    const colors = ColorRegistryEngineImpl.create();
    const forged = {
      kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: CMYK_A,
    } as const;
    colors.init({
      '[Black]': forged,
      '[Registration]': forged,
      Gold: { ...forged, spotName: 'Gold' },
      Mixed: { kind: 'mixed-ink', components: [
        { name: '[Black]', type: 'spot', tint: 100 },
        { name: '[Registration]', type: 'spot', tint: 100 },
        { name: 'Missing', type: 'spot', tint: 100 },
        { name: 'Gold', type: 'spot', tint: 25 },
        { name: 'Cyan', type: 'process', tint: 50 },
      ] },
    });
    const colorSpec = colors.getPrintColorSpec('Mixed');
    const plan = await resolveInkPlan(baseInput([makePage({ colorSpec })]));
    expect(plan.resolveSpec(colorSpec)).toEqual({
      kind: 'devicen',
      colorants: [
        { name: 'Cyan', type: 'process', tint: 50 },
        { name: 'Magenta', type: 'process', tint: 0 },
        { name: 'Yellow', type: 'process', tint: 0 },
        { name: 'Black', type: 'process', tint: 0 },
        { name: 'Gold', type: 'spot', tint: 25, alternate: cmykAlt(CMYK_A), cmyk: CMYK_A },
      ],
    });
  });

  it('reduces to DeviceN with process channels when one spot converts and one remains', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage(
          { colorSpec: spotSpec('SpotA', 100, cmykAlt(BLACK)) },
          { colorSpec: spotSpec('SpotB', 100, cmykAlt(CMYK_B)) },
        ),
      ]),
      inkManager: { inks: { SpotA: { convertToProcess: true } } },
    });

    const resolved = plan.resolveSpec(
      devicenSpec([
        { name: 'SpotA', type: 'spot', tint: 50, alternate: cmykAlt(BLACK) },
        { name: 'SpotB', type: 'spot', tint: 100, alternate: cmykAlt(CMYK_B) },
      ]),
    );

    expect(resolved.kind).toBe('devicen');
    if (resolved.kind !== 'devicen') throw new Error('unreachable');
    const process = resolved.colorants.filter((c) => c.type === 'process');
    expect(process.map((c) => c.name)).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black']);
    expect(process.map((c) => c.tint)).toEqual([0, 0, 0, 50]);
    const spots = resolved.colorants.filter((c) => c.type === 'spot');
    expect(spots).toHaveLength(1);
    expect(spots[0]).toMatchObject({ name: 'SpotB', tint: 100 });
  });

  it('reduces to pure CMYK when every spot in a DeviceN converts (subtractive, exact)', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('SpotA', 100, cmykAlt(BLACK)) })]),
      inkManager: { allSpotsToProcess: true },
    });

    const resolved = plan.resolveSpec(
      devicenSpec([{ name: 'SpotA', type: 'spot', tint: 50, alternate: cmykAlt(BLACK) }]),
    );

    expect(resolved).toEqual({ kind: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 127.5 } });
  });

  it('merges aliased spot colourants and reduces to a single separation (subtractive tint)', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('SpotB', 100, cmykAlt(CMYK_A)) })]),
      inkManager: { inks: { SpotA: { aliasTo: 'SpotB' } } },
    });

    const resolved = plan.resolveSpec(
      devicenSpec([
        { name: 'SpotA', type: 'spot', tint: 60, alternate: cmykAlt(CMYK_A) },
        { name: 'SpotB', type: 'spot', tint: 60, alternate: cmykAlt(CMYK_A) },
      ]),
    );

    expect(resolved).toEqual({
      kind: 'separation',
      spotName: 'SpotB',
      tint: 84,
      alternate: cmykAlt(CMYK_A),
    });
  });

  it('rejects a DeviceN spot colourant missing its alternate definition', async () => {
    await expect(
      resolveInkPlan({
        ...baseInput([
          makePage({ colorSpec: devicenSpec([{ name: 'Spot', type: 'spot', tint: 100 }]) }),
        ]),
      }),
    ).rejects.toThrow(/missing its alternate definition/);
  });

  it('rejects an invalid DeviceN process colourant name', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('Gold') })]),
    });
    expect(() => plan.resolveSpec(devicenSpec([{ name: 'Foo', type: 'process', tint: 100 }]))).toThrow(
      /Cyan\|Magenta\|Yellow\|Black/,
    );
  });

  it('rejects a DeviceN where a canonical spot name collides with a process colourant', async () => {
    await expect(
      resolveInkPlan({
        ...baseInput([
          makePage(
            { colorSpec: spotSpec('Cyan', 100, cmykAlt(CMYK_A)) },
            {
              colorSpec: devicenSpec([
                { name: 'Cyan', type: 'spot', tint: 100, alternate: cmykAlt(CMYK_A) },
                { name: 'Magenta', type: 'process', tint: 100 },
              ]),
            },
          ),
        ]),
      }),
    ).rejects.toThrow(/Invalid spot colorant name/);
  });
});

// ── Lab → CMYK ───────────────────────────────────────────────────────────────

describe('resolveInkPlan — Lab → CMYK', () => {
  it('converts a Lab spot to a CMYK alternate under PDF/X-1a via ICC', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('Red', 100, labAlt(LAB_RED.l, LAB_RED.a, LAB_RED.b)) })]),
      pdfStandard: 'PDFX1A',
      outputIntentIccPath: ICC_PATH,
    });

    const def = plan.canonicalSeparations.get('Red');
    expect(def?.alternate.model).toBe('cmyk');
    const expected = (await transformLabToCmykWithIcc([LAB_RED], ICC_PATH))[0];
    expect(def?.cmyk).toEqual(expected);

    const resolved = plan.resolveSpec(spotSpec('Red', 100, labAlt(LAB_RED.l, LAB_RED.a, LAB_RED.b)));
    expect(resolved.kind).toBe('separation');
    if (resolved.kind === 'separation') expect(resolved.alternate.model).toBe('cmyk');
  });

  it('throws when a Lab spot needs conversion but no ICC path is supplied', async () => {
    await expect(
      resolveInkPlan({
        ...baseInput([makePage({ colorSpec: spotSpec('Red', 100, labAlt(LAB_RED.l, LAB_RED.a, LAB_RED.b)) })]),
        pdfStandard: 'PDFX1A',
      }),
    ).rejects.toThrow(/outputIntentIccPath/);
  });

  it('uses the fallback CMYK when useStandardLabValues is false (no ICC call)', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('Red', 100, labAlt(LAB_RED.l, LAB_RED.a, LAB_RED.b, FALLBACK)) })]),
      inkManager: { useStandardLabValues: false },
      pdfStandard: 'PDFX1A',
    });

    const def = plan.canonicalSeparations.get('Red');
    expect(def?.cmyk).toEqual(FALLBACK);
    expect(def?.alternate.model).toBe('cmyk');
  });

  it('throws when useStandardLabValues is false and the Lab alternate has no fallbackCmyk', async () => {
    const noFallback: SpotAlternateSpec = {
      model: 'lab',
      lab: { l: LAB_RED.l, a: LAB_RED.a, b: LAB_RED.b },
    };
    await expect(
      resolveInkPlan({
        ...baseInput([makePage({ colorSpec: spotSpec('Red', 100, noFallback) })]),
        inkManager: { useStandardLabValues: false },
        pdfStandard: 'PDFX1A',
      }),
    ).rejects.toThrow(/fallback CMYK/);
  });

  it('preserves the Lab alternate for a single Lab spot under PDF/X-4 (no cmyk)', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('Red', 100, labAlt(LAB_RED.l, LAB_RED.a, LAB_RED.b)) })]),
      pdfStandard: 'PDFX4',
    });

    const def = plan.canonicalSeparations.get('Red');
    expect(def?.alternate.model).toBe('lab');
    expect(def?.cmyk).toBeUndefined();
  });

  it('assigns CMYK weights (but keeps the Lab alternate) for a Lab spot inside a DeviceN under PDF/X-4', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage(
          { colorSpec: spotSpec('Red', 100, labAlt(LAB_RED.l, LAB_RED.a, LAB_RED.b)) },
          {
            colorSpec: devicenSpec([
              { name: 'Red', type: 'spot', tint: 100, alternate: labAlt(LAB_RED.l, LAB_RED.a, LAB_RED.b) },
              { name: 'Cyan', type: 'process', tint: 100 },
            ]),
          },
        ),
      ]),
      pdfStandard: 'PDFX4',
      outputIntentIccPath: ICC_PATH,
    });

    const def = plan.canonicalSeparations.get('Red');
    expect(def?.alternate.model).toBe('lab');
    expect(def?.cmyk).toBeDefined();
  });
});

// ── Definition priority ──────────────────────────────────────────────────────

describe('resolveInkPlan — definition priority', () => {
  it('prefers the document swatch over an external artwork definition on name conflict', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('X', 100, cmykAlt(CMYK_A)) })]),
      placedArtworks: [{ spotName: 'X', alternate: cmykAlt(CMYK_B) }],
    });

    expect(plan.canonicalSeparations.get('X')?.alternate).toEqual(cmykAlt(CMYK_A));
  });

  it('uses the placed artwork definition for an external-only spot name', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([]),
      placedArtworks: [{ spotName: 'Y', alternate: cmykAlt(CMYK_B) }],
    });

    expect(plan.canonicalSeparations.get('Y')?.alternate).toEqual(cmykAlt(CMYK_B));
  });
});

// ── Mixing hints ─────────────────────────────────────────────────────────────

describe('resolveInkPlan — mixing hints', () => {
  it('orders process colourants then spots by explicit printingOrder', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage(
          { colorSpec: spotSpec('Gold', 100, cmykAlt(CMYK_A)) },
          { colorSpec: spotSpec('Silver', 100, cmykAlt(CMYK_A)) },
          {
            colorSpec: devicenSpec([
              { name: 'Cyan', type: 'process', tint: 100 },
              { name: 'Gold', type: 'spot', tint: 50, alternate: cmykAlt(CMYK_A) },
            ]),
          },
        ),
      ]),
      inkManager: { inks: { Gold: { printingOrder: 2 }, Silver: { printingOrder: 1 } } },
    });

    expect(plan.printingOrder).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black', 'Silver', 'Gold']);
  });

  it('emits an empty printing order when there are no spots or process colourants', async () => {
    const plan = await resolveInkPlan({ ...baseInput([]) });
    expect(plan.printingOrder).toEqual([]);
  });

  it('omits default printingOrder synthesis when no ink defines printingOrder', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage(
          { colorSpec: spotSpec('Gold', 100, cmykAlt(CMYK_A)) },
          {
            colorSpec: devicenSpec([
              { name: 'Cyan', type: 'process', tint: 100 },
              { name: 'Gold', type: 'spot', tint: 50, alternate: cmykAlt(CMYK_A) },
            ]),
          },
        ),
      ]),
    });
    expect(plan.printingOrder).toEqual([]);
  });

  it('collects solidities for canonical definitions with a defined solidity', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage({
          colorSpec: {
            kind: 'spot',
            spotName: 'Gold',
            tint: 100,
            alternate: cmykAlt(CMYK_A),
            solidity: 0.5,
          },
        }),
      ]),
    });

    expect(plan.solidities).toEqual({ Gold: 0.5 });
  });

  it('rejects an out-of-range solidity', async () => {
    await expect(
      resolveInkPlan({
        ...baseInput([
          makePage({
            colorSpec: {
              kind: 'spot',
              spotName: 'Gold',
              tint: 100,
              alternate: cmykAlt(CMYK_A),
              solidity: 2,
            },
          }),
        ]),
      }),
    ).rejects.toThrow(/solidity/);
  });
});

// ── resolveSpec ──────────────────────────────────────────────────────────────

describe('resolveInkPlan — resolveSpec', () => {
  const makePlan = async () =>
    resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('Gold', 100, cmykAlt(CMYK_A)) })]),
      inkManager: { defaultOverprintMode: 1 },
    });

  it('passes through none, paper, and process kinds', async () => {
    const plan = await makePlan();
    expect(plan.resolveSpec({ kind: 'none' })).toEqual({ kind: 'none' });
    expect(plan.resolveSpec({ kind: 'paper' })).toEqual({ kind: 'paper' });
    expect(plan.resolveSpec(processSpec(CMYK_A))).toEqual({ kind: 'cmyk', cmyk: CMYK_A });
  });

  it('defaults overprintMode to 1 when overprint is true and no explicit mode is given', async () => {
    const plan = await makePlan();
    expect(plan.resolveSpec(processSpec(CMYK_A, true))).toEqual({
      kind: 'cmyk',
      cmyk: CMYK_A,
      overprint: true,
      overprintMode: 1,
    });
    expect(plan.resolveSpec({ kind: 'registration', tint: 100, overprint: true })).toEqual({
      kind: 'registration',
      tint: 100,
      overprint: true,
      overprintMode: 1,
    });
    expect(plan.resolveSpec({ kind: 'spot', spotName: 'Gold', tint: 100, alternate: cmykAlt(CMYK_A), overprint: true })).toMatchObject({
      kind: 'separation',
      overprint: true,
      overprintMode: 1,
    });
  });

  it('forwards an explicit spot overprintMode instead of the ink manager default', async () => {
    const plan = await makePlan();
    expect(
      plan.resolveSpec({
        kind: 'spot',
        spotName: 'Gold',
        tint: 100,
        alternate: cmykAlt(CMYK_A),
        overprint: true,
        overprintMode: 0,
      }),
    ).toMatchObject({
      kind: 'separation',
      overprint: true,
      overprintMode: 0,
    });
  });

  it('clamps non-finite registration tints to 0', async () => {
    const plan = await makePlan();
    expect(plan.resolveSpec({ kind: 'registration', tint: Number.NaN })).toEqual({
      kind: 'registration',
      tint: 0,
    });
  });

  it('throws for an unknown spot canonical lookup', async () => {
    const plan = await makePlan();
    expect(() => plan.resolveSpec(spotSpec('Unknown'))).toThrow(/Unknown spot colour/);
  });
});

// ── Scanner coverage ─────────────────────────────────────────────────────────

describe('resolveInkPlan — scanner coverage', () => {
  it('collects every colour-spec field and placed spot ink metadata', async () => {
    const post: FixturePost = {
      backgroundColorSpec: spotSpec('BG', 100, cmykAlt(CMYK_A)),
      colorizeColorSpec: spotSpec('CZ', 100, cmykAlt(CMYK_A)),
      chars: [
        { colorSpec: spotSpec('CH', 100, cmykAlt(CMYK_A)) },
        { outlineColorSpec: spotSpec('OL', 100, cmykAlt(CMYK_A)) },
      ],
      decorations: [{ colorSpec: spotSpec('DEC', 100, cmykAlt(CMYK_A)) }],
      columnRules: [{ colorSpec: spotSpec('COL', 100, cmykAlt(CMYK_A)) }],
      footnoteRules: [{ colorSpec: spotSpec('FN', 100, cmykAlt(CMYK_A)) }],
      borderEdges: [{ colorSpec: spotSpec('BE', 100, cmykAlt(CMYK_A)) }],
      diagonals: [{ colorSpec: spotSpec('DIA', 100, cmykAlt(CMYK_A)) }],
      placedSpotInks: [{ spotName: 'PLACED', alternate: cmykAlt(CMYK_B), sourceFormat: 'pdf' }],
    };

    const plan = await resolveInkPlan({ ...baseInput([makePage(post)]) });

    for (const name of ['BG', 'CZ', 'CH', 'OL', 'DEC', 'COL', 'FN', 'BE', 'DIA', 'PLACED']) {
      expect(plan.canonicalSeparations.has(name)).toBe(true);
    }
  });
});

describe('resolveInkPlan — prototype-key safety (WU-13-13)', () => {
  it('rejects prototype-named process colorants in DeviceN instead of treating Object.prototype as a channel', async () => {
    for (const name of ['constructor', 'toString', '__proto__', 'prototype']) {
      await expect(
        resolveInkPlan({
          ...baseInput([
            makePage({
              colorSpec: devicenSpec([
                { name, type: 'process', tint: 100 },
                { name: 'SpotA', type: 'spot', tint: 100, alternate: cmykAlt(CMYK_A) },
              ]),
            }),
          ]),
        }),
      ).rejects.toThrow(
        `DeviceN process colourant "${name}" must be one of Cyan|Magenta|Yellow|Black`,
      );
    }
  });

  it('ignores forbidden own inkManager ink keys and does not trigger alias or process conversion', async () => {
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: spotSpec('SpotA', 100, cmykAlt(CMYK_A)) })]),
      inkManager: {
        inks: JSON.parse(
          '{"__proto__":{"aliasTo":"EvilProto","convertToProcess":true},"constructor":{"aliasTo":"EvilCtor","convertToProcess":true},"prototype":{"aliasTo":"EvilPrototype","convertToProcess":true},"SpotA":{"solidity":0.7}}',
        ) as Record<string, { aliasTo?: string; convertToProcess?: boolean; solidity?: number }>,
      },
    });
    expect(plan.aliasMap.size).toBe(0);
    expect(plan.processConvertedSpots.has('SpotA')).toBe(false);
    expect(plan.canonicalSeparations.get('SpotA')?.solidity).toBe(0.7);
    expect(plan.solidities.SpotA).toBe(0.7);
  });

  it('rejects forbidden __proto__ spot names fail-closed and keeps solidities null-prototype', async () => {
    const protoSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: '__proto__',
      tint: 100,
      alternate: cmykAlt(CMYK_A),
      solidity: 0.5,
    };
    await expect(
      resolveInkPlan({ ...baseInput([makePage({ colorSpec: protoSpec })]) }),
    ).rejects.toThrow(/Invalid spot colorant name/);

    const okSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotSafe',
      tint: 100,
      alternate: cmykAlt(CMYK_A),
      solidity: 0.5,
    };
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: okSpec })]),
    });
    expect(Object.getPrototypeOf(plan.solidities)).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(plan.solidities, '__proto__')).toBe(false);
    expect(plan.solidities.SpotSafe).toBe(0.5);
  });

  it('exposes null-prototype process channel lookup without Object.prototype keys', async () => {
    const { PROCESS_COLORANT_CHANNELS } = await import('./process-colorants.js');
    expect(Object.getPrototypeOf(PROCESS_COLORANT_CHANNELS)).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(PROCESS_COLORANT_CHANNELS, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(PROCESS_COLORANT_CHANNELS, 'toString')).toBe(false);
    expect(PROCESS_COLORANT_CHANNELS.Cyan).toBe(0);
    expect(PROCESS_COLORANT_CHANNELS.Black).toBe(3);
  });
});

describe('Patch 15 WU-P15-20 & WU-P15-26: spotName & validateSwatchGraph fail-closed', () => {
  it.each(['', '   ', ' PANTONE 185 C ', 'All', 'None', 'Cyan', 'Black'])('rejects invalid spotName %j', async (spotName) => {
    const pageSpec: PrintColorSpec = {
      kind: 'spot',
      spotName,
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
    };
    await expect(resolveInkPlan(baseInput([makePage({ colorSpec: pageSpec })]))).rejects.toThrow();
  });

  it('rejects invalid swatch graphs when colors are supplied (P1-H1)', async () => {
    await expect(
      resolveInkPlan({
        ...baseInput([makePage({})]),
        colors: {
          TintA: { kind: 'tint', parentName: 'TintB', tint: 50 },
          TintB: { kind: 'tint', parentName: 'TintA', tint: 50 },
        },
      }),
    ).rejects.toThrow(/Invalid document swatch graph/);
  });

  it('auto-populates printingOrder for solidity-only spots, includes all 4 CMYK channels for process DeviceN, and excludes processConvertedSpots from solidities (WU-P17-08)', async () => {
    const pageSpec: PrintColorSpec = {
      kind: 'devicen',
      colorants: [
        { name: 'Cyan', type: 'process', tint: 50 },
        {
          name: 'SpotA',
          type: 'spot',
          tint: 80,
          alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
          solidity: 0.5,
        },
        {
          name: 'SpotConv',
          type: 'spot',
          tint: 40,
          alternate: { model: 'cmyk', cmyk: { c: 255, m: 0, y: 0, k: 0 } },
        },
      ],
    };
    const plan = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: pageSpec })]),
      inkManager: {
        inks: {
          SpotConv: { convertToProcess: true, solidity: 0.7 },
        },
      },
    });
    expect(plan.solidities.SpotA).toBe(0.5);
    expect(plan.solidities.SpotConv).toBeUndefined();
    expect(plan.printingOrder).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black', 'SpotA']);
  });

  it('validates aliasTo targets with validateSpotPlateName (WU-P18-09 / W3-H2)', async () => {
    const pageSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotA',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
    };
    for (const badTarget of ['Cyan', 'Black', 'all', 'none', '  SpotB  ']) {
      await expect(
        resolveInkPlan({
          ...baseInput([makePage({ colorSpec: pageSpec })]),
          inkManager: { inks: { SpotA: { aliasTo: badTarget } } },
        }),
      ).rejects.toThrow();
    }
  });

  it('resolves solidity and inkType overrides along alias chains with canonical precedence (WU-P18-11 / W3-L6)', async () => {
    const pageSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotA',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
    };
    const inherited = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: pageSpec })]),
      inkManager: {
        inks: {
          SpotA: { aliasTo: 'SpotB', solidity: 0.8 },
        },
      },
    });
    expect(inherited.solidities.SpotB).toBe(0.8);

    const canonicalWins = await resolveInkPlan({
      ...baseInput([makePage({ colorSpec: pageSpec })]),
      inkManager: {
        inks: {
          SpotA: { aliasTo: 'SpotB', solidity: 0.8 },
          SpotB: { solidity: 0.3 },
        },
      },
    });
    expect(canonicalWins.solidities.SpotB).toBe(0.3);
  });

  it('rejects delimiters, control chars, forbidden keys, default, and system swatches via SSOT isValidSpotPlateName (WU-P19-09 / W4-H1)', async () => {
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    for (const bad of ['Spot/1', 'Spot#1', 'Spot\0Null', '__proto__', 'default', '[Registration]']) {
      await expect(
        resolveInkPlan(baseInput([makePage({ colorSpec: { kind: 'spot', spotName: bad, tint: 100, alternate: alt } })])),
      ).rejects.toThrow(/Invalid spot colorant name/);
      await expect(
        resolveInkPlan({
          ...baseInput([makePage({ colorSpec: { kind: 'spot', spotName: 'SpotA', tint: 100, alternate: alt } })]),
          inkManager: { inks: { SpotA: { aliasTo: bad } } },
        }),
      ).rejects.toThrow(/Invalid/);
    }
  });

  it('inherits solidity/inkType/printingOrder from alias even when canonical appears first (WU-P19-10 / W4-M6)', async () => {
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    const plan = await resolveInkPlan({
      ...baseInput([
        makePage({ colorSpec: { kind: 'spot', spotName: 'Canon', tint: 100, alternate: alt } }),
        makePage({ colorSpec: { kind: 'spot', spotName: 'OtherSpot', tint: 100, alternate: alt } }),
        makePage({ colorSpec: { kind: 'spot', spotName: 'AliasA', tint: 100, alternate: alt } }),
      ]),
      inkManager: {
        inks: {
          AliasA: { aliasTo: 'Canon', solidity: 0.8, printingOrder: 1 },
          OtherSpot: { printingOrder: 2 },
        },
      },
    });
    expect(plan.solidities.Canon).toBe(0.8);
    expect(plan.printingOrder).toEqual(['Canon', 'OtherSpot']);

    const canonicalWins = await resolveInkPlan({
      ...baseInput([
        makePage({ colorSpec: { kind: 'spot', spotName: 'Canon', tint: 100, alternate: alt } }),
        makePage({ colorSpec: { kind: 'spot', spotName: 'OtherSpot', tint: 100, alternate: alt } }),
        makePage({ colorSpec: { kind: 'spot', spotName: 'AliasA', tint: 100, alternate: alt } }),
      ]),
      inkManager: {
        inks: {
          Canon: { solidity: 0.4, printingOrder: 3 },
          AliasA: { aliasTo: 'Canon', solidity: 0.8, printingOrder: 1 },
          OtherSpot: { printingOrder: 2 },
        },
      },
    });
    expect(canonicalWins.solidities.Canon).toBe(0.4);
    expect(canonicalWins.printingOrder).toEqual(['OtherSpot', 'Canon']);
  });
});
