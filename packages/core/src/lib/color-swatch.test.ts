import { describe, expect, it } from 'vitest';
import {
  MAX_DEVICEN_CHANNELS,
  PDF_PROCESS_COLORANT_NAMES,
  PDF_RESERVED_SPOT_NAMES,
  SYSTEM_SWATCH_BLACK,
  SYSTEM_SWATCH_NAMES,
  SYSTEM_SWATCH_NONE,
  SYSTEM_SWATCH_PAPER,
  SYSTEM_SWATCH_REGISTRATION,
  createDefaultSystemSwatches,
  hasOnlyAllowedLegacyKeys,
  isLegacyCmykColor,
  isSystemSwatchName,
  isValidIdentifierString,
  normalizeSwatchEntry,
  sanitizeSwatchForSerialization,
  type BaseColorSwatch,
  type CMYKColor,
  type ColorSwatchEntry,
  type MixedInkColorSwatch,
  type TintColorSwatch,
} from './color-swatch.js';

const baseProcess: BaseColorSwatch = {
  kind: 'base',
  colorType: 'process',
  colorModel: 'cmyk',
  cmyk: { c: 10, m: 20, y: 30, k: 40 },
};

describe('color-swatch constants', () => {
  it('exposes the reserved system swatch names and PDF name sets', () => {
    expect(SYSTEM_SWATCH_NONE).toBe('[None]');
    expect(SYSTEM_SWATCH_PAPER).toBe('[Paper]');
    expect(SYSTEM_SWATCH_BLACK).toBe('[Black]');
    expect(SYSTEM_SWATCH_REGISTRATION).toBe('[Registration]');
    expect([...SYSTEM_SWATCH_NAMES].sort()).toEqual(
      ['[Black]', '[None]', '[Paper]', '[Registration]'],
    );
    expect([...PDF_RESERVED_SPOT_NAMES].sort()).toEqual(['All', 'None']);
    expect([...PDF_PROCESS_COLORANT_NAMES].sort()).toEqual(['Black', 'Cyan', 'Magenta', 'Yellow']);
    expect(MAX_DEVICEN_CHANNELS).toBe(16);
  });

  it('identifies system swatch names', () => {
    expect(isSystemSwatchName(SYSTEM_SWATCH_NONE)).toBe(true);
    expect(isSystemSwatchName(SYSTEM_SWATCH_PAPER)).toBe(true);
    expect(isSystemSwatchName(SYSTEM_SWATCH_BLACK)).toBe(true);
    expect(isSystemSwatchName(SYSTEM_SWATCH_REGISTRATION)).toBe(true);
    expect(isSystemSwatchName('PANTONE 185 C')).toBe(false);
    expect(isSystemSwatchName('[black]')).toBe(false);
  });
});

describe('isLegacyCmykColor', () => {
  it('recognizes plain CMYK objects and rejects discriminated swatches', () => {
    expect(isLegacyCmykColor({ c: 0, m: 255, y: 255, k: 0 })).toBe(true);
    expect(isLegacyCmykColor(baseProcess)).toBe(false);
    expect(isLegacyCmykColor({ kind: 'tint', parentName: 'A', tint: 50 })).toBe(false);
    expect(isLegacyCmykColor({ kind: 'mixed-ink', components: [] })).toBe(false);
  });

  it('rejects malformed runtime entries without throwing', () => {
    expect(isLegacyCmykColor({ c: 0, m: 0, y: 0 } as unknown as ColorSwatchEntry)).toBe(false);
    expect(isLegacyCmykColor(null as unknown as ColorSwatchEntry)).toBe(false);
  });
});

describe('normalizeSwatchEntry / sanitizeSwatchForSerialization', () => {
  it('round-trips a legacy CMYK swatch to byte-identical JSON', () => {
    const legacy: CMYKColor = { c: 0, m: 255, y: 255, k: 0 };
    const normalized = normalizeSwatchEntry(legacy);
    const sanitized = sanitizeSwatchForSerialization(normalized);

    expect(normalized).toEqual({
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
    });
    expect(JSON.stringify(sanitized)).toBe(JSON.stringify(legacy));
  });

  it('keeps legacy entries canonical even if the input key order differs', () => {
    const unusualOrder = { k: 0, y: 255, m: 255, c: 0 } as CMYKColor;
    expect(JSON.stringify(sanitizeSwatchForSerialization(unusualOrder))).toBe(
      JSON.stringify({ c: 0, m: 255, y: 255, k: 0 }),
    );
  });

  it('never collapses a spot swatch to a legacy CMYK object', () => {
    const spot: BaseColorSwatch = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'PANTONE 185 C',
    };
    const sanitized = sanitizeSwatchForSerialization(spot);
    expect(sanitized).toEqual(spot);
    expect(isLegacyCmykColor(sanitized)).toBe(false);
  });

  it('never collapses a Lab swatch to a legacy CMYK object', () => {
    const labBase: BaseColorSwatch = {
      kind: 'base',
      colorType: 'process',
      colorModel: 'lab',
      cmyk: { c: 0, m: 0, y: 0, k: 0 },
      lab: { l: 53, a: 80, b: 67 },
    };
    const sanitized = sanitizeSwatchForSerialization(labBase);
    expect(sanitized).toEqual(labBase);
    expect(isLegacyCmykColor(sanitized)).toBe(false);
  });

  it('omits the default inkType "normal" when collapsing a plain process CMYK swatch', () => {
    const sanitized = sanitizeSwatchForSerialization({ ...baseProcess, inkType: 'normal' });
    expect(sanitized).toEqual({ c: 10, m: 20, y: 30, k: 40 });
    expect('inkType' in sanitized).toBe(false);
  });

  it('omits inkType "normal" from non-collapsible swatches and keeps non-default ink types', () => {
    const spotNormal: BaseColorSwatch = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'Spot Red',
      inkType: 'normal',
    };
    const sanitizedSpot = sanitizeSwatchForSerialization(spotNormal);
    expect(sanitizedSpot).not.toHaveProperty('inkType');
    expect(sanitizedSpot).toEqual({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'Spot Red',
    });

    const spotOpaque: BaseColorSwatch = { ...spotNormal, inkType: 'opaque' };
    expect(sanitizeSwatchForSerialization(spotOpaque)).toEqual(spotOpaque);
  });

  it('keeps every non-default metadata field as a collapse blocker', () => {
    const variants: BaseColorSwatch[] = [
      { ...baseProcess, systemRole: 'black' },
      { ...baseProcess, solidity: 0.8 },
      { ...baseProcess, bookRef: { bookId: '1', bookName: 'Book', code: 'ABC' } },
      { ...baseProcess, description: 'desc' },
      { ...baseProcess, linkedExternal: true },
      { ...baseProcess, lab: { l: 50, a: 0, b: 0 } },
      { ...baseProcess, inkType: 'transparent' },
    ];
    for (const variant of variants) {
      const sanitized = sanitizeSwatchForSerialization(variant);
      expect(sanitized).not.toEqual({ c: 10, m: 20, y: 30, k: 40 });
      expect((sanitized as BaseColorSwatch).kind).toBe('base');
    }
  });

  it('returns tint and mixed-ink swatches unchanged', () => {
    const tint: ColorSwatchEntry = { kind: 'tint', parentName: 'Base', tint: 40 };
    const mixed: ColorSwatchEntry = {
      kind: 'mixed-ink',
      components: [
        { name: 'Cyan', type: 'process', tint: 100 },
        { name: 'Spot A', type: 'spot', tint: 50 },
      ],
    };
    expect(sanitizeSwatchForSerialization(tint)).toEqual(tint);
    expect(sanitizeSwatchForSerialization(mixed)).toEqual(mixed);
    const normTint = normalizeSwatchEntry(tint);
    const normMixed = normalizeSwatchEntry(mixed);
    expect(normTint).toEqual(tint);
    expect(normTint).not.toBe(tint);
    expect(normMixed).toEqual(mixed);
    expect(normMixed).not.toBe(mixed);
  });

  it('does not mutate its input objects', () => {
    const input: BaseColorSwatch = { ...baseProcess, inkType: 'normal' };
    const snapshot = JSON.stringify(input);
    const sanitized = sanitizeSwatchForSerialization(input);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(sanitized).not.toBe(input);
  });
});

describe('createDefaultSystemSwatches', () => {
  it('creates the four reserved system swatches with correct values', () => {
    const defaults = createDefaultSystemSwatches();
    expect(Object.keys(defaults).sort()).toEqual(
      ['[Black]', '[None]', '[Paper]', '[Registration]'],
    );

    expect(defaults[SYSTEM_SWATCH_NONE]).toEqual({
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 0 },
      systemRole: 'none',
    });
    expect(defaults[SYSTEM_SWATCH_PAPER]).toEqual({
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 0 },
      systemRole: 'paper',
    });
    expect(defaults[SYSTEM_SWATCH_BLACK]).toEqual({
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 255 },
      systemRole: 'black',
    });
    expect(defaults[SYSTEM_SWATCH_REGISTRATION]).toEqual({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 255 },
      spotName: 'All',
      systemRole: 'registration',
    });
  });

  it('returns independent objects on each call', () => {
    const first = createDefaultSystemSwatches();
    const second = createDefaultSystemSwatches();
    expect(first).not.toBe(second);
    expect(first[SYSTEM_SWATCH_BLACK]).not.toBe(second[SYSTEM_SWATCH_BLACK]);
    expect(first[SYSTEM_SWATCH_BLACK]?.cmyk).not.toBe(second[SYSTEM_SWATCH_BLACK]?.cmyk);
  });
});

describe('Patch 15 WU-P15-06: sanitizeSwatchForSerialization & isLegacyCmykColor hardening', () => {
  it('rejects non-finite legacy CMYK channels (P1-L2)', () => {
    expect(isLegacyCmykColor({ c: Number.NaN, m: 0, y: 0, k: 0 })).toBe(false);
    expect(isLegacyCmykColor({ c: Number.POSITIVE_INFINITY, m: 0, y: 0, k: 0 })).toBe(false);
    expect(isLegacyCmykColor({ c: 0, m: Number.NEGATIVE_INFINITY, y: 0, k: 0 })).toBe(false);
  });

  it('clones tint and mixed-ink swatches and handles cmyk: null without throwing (P1-L1, P1-L2)', () => {
    const tint: TintColorSwatch = { kind: 'tint', parentName: 'SpotA', tint: 40 };
    const sanitizedTint = sanitizeSwatchForSerialization(tint);
    expect(sanitizedTint).toEqual(tint);
    expect(sanitizedTint).not.toBe(tint);

    const mix: MixedInkColorSwatch = {
      kind: 'mixed-ink',
      components: [{ name: 'SpotA', type: 'spot', tint: 50 }],
    };
    const sanitizedMix = sanitizeSwatchForSerialization(mix);
    expect(sanitizedMix).toEqual(mix);
    expect(sanitizedMix).not.toBe(mix);
    if ('kind' in sanitizedMix && sanitizedMix.kind === 'mixed-ink') {
      expect(sanitizedMix.components[0]).not.toBe(mix.components[0]);
    }

    const nullCmyk = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'lab',
      cmyk: null,
      lab: { l: 50, a: 10, b: 20 },
      spotName: 'PANTONE 185 C',
    } as unknown as BaseColorSwatch;
    expect(() => sanitizeSwatchForSerialization(nullCmyk)).toThrow(RangeError);
    const omittedCmykLab = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'lab',
      lab: { l: 50, a: 20, b: 30 },
      spotName: 'PANTONE 185 C',
    } as unknown as BaseColorSwatch;
    expect('cmyk' in (sanitizeSwatchForSerialization(omittedCmykLab) as Record<string, unknown>)).toBe(false);

    const withExtra = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'PANTONE 185 C',
      unexpectedExtra: true,
    } as unknown as BaseColorSwatch;
    expect('unexpectedExtra' in (sanitizeSwatchForSerialization(withExtra) as Record<string, unknown>)).toBe(false);
  });

  it('whitelists tint/mixed-ink/lab/bookRef keys, drops arrays, and throws on non-finite CMYK (WU-P16-08 / T1-M4)', () => {
    expect(() => sanitizeSwatchForSerialization({ c: Number.NaN, m: 0, y: 0, k: 0 })).toThrow(RangeError);
    const tint = sanitizeSwatchForSerialization({
      kind: 'tint',
      parentName: 'SpotA',
      tint: 50,
      extra: true,
    } as unknown as TintColorSwatch) as Record<string, unknown>;
    expect('extra' in tint).toBe(false);

    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        cmyk: { c: 0, m: 0, y: 0, k: 0 },
        lab: [50, 10, -20],
        spotName: 'LabArr',
      } as unknown as BaseColorSwatch),
    ).toThrow(RangeError);
  });

  it('rejects non-finite/out-of-range lab and solidity in sanitize and invalid entries in normalize (P20-T06, P20-T07)', () => {
    for (const badLab of [
      { l: Number.NaN, a: 0, b: 0 },
      { l: 50, a: Number.POSITIVE_INFINITY, b: 0 },
      { l: 101, a: 0, b: 0 },
      { l: 50, a: -129, b: 0 },
    ]) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'lab',
          lab: badLab,
          spotName: 'BadLab',
        } as unknown as BaseColorSwatch),
      ).toThrow(RangeError);
    }
    for (const badSolidity of [Number.NaN, Number.POSITIVE_INFINITY, -0.1, 1.1]) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 0, k: 0 },
          solidity: badSolidity,
          spotName: 'BadSolidity',
        }),
      ).toThrow(RangeError);
    }
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        spotName: 'MissingLab',
      } as unknown as BaseColorSwatch),
    ).toThrow(RangeError);

    expect(() => normalizeSwatchEntry({ c: Number.NaN, m: 0, y: 0, k: 0 })).toThrow(RangeError);
    expect(() => normalizeSwatchEntry(null as unknown as ColorSwatchEntry)).toThrow(RangeError);
    expect(() => normalizeSwatchEntry({} as unknown as ColorSwatchEntry)).toThrow(RangeError);
  });

  it('throws RangeError on missing/invalid base cmyk while allowing omitted cmyk for Lab (WU-P18-04 / W3-L3)', () => {
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
        cmyk: null as unknown as CMYKColor,
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
      } as unknown as BaseColorSwatch),
    ).toThrow(RangeError);
    const labOnly = sanitizeSwatchForSerialization({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'lab',
      lab: { l: 50, a: 20, b: -10 },
      spotName: 'LabOnly',
    } as unknown as BaseColorSwatch) as Record<string, unknown>;
    expect('cmyk' in labOnly).toBe(false);
  });

  it('rejects null/non-objects, unknown kind, and out-of-range tint values (P21-T04)', () => {
    expect(() => sanitizeSwatchForSerialization(null as unknown as ColorSwatchEntry)).toThrow(RangeError);
    expect(() => sanitizeSwatchForSerialization(undefined as unknown as ColorSwatchEntry)).toThrow(RangeError);
    expect(() => sanitizeSwatchForSerialization([] as unknown as ColorSwatchEntry)).toThrow(RangeError);
    expect(() => sanitizeSwatchForSerialization({ kind: 'bogus' } as unknown as ColorSwatchEntry)).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'SpotA', tint: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'SpotA', tint: 101 }),
    ).toThrow(RangeError);
    expect(
      sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'SpotA', tint: 0 }),
    ).toEqual({ kind: 'tint', parentName: 'SpotA', tint: 0 });
    expect(
      sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'SpotA', tint: 100 }),
    ).toEqual({ kind: 'tint', parentName: 'SpotA', tint: 100 });
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ name: 'Cyan', type: 'process', tint: -1 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ name: 'Cyan', type: 'process', tint: 101 }],
      }),
    ).toThrow(RangeError);
    expect(
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [
          { name: 'Cyan', type: 'process', tint: 0 },
          { name: 'SpotA', type: 'spot', tint: 100 },
        ],
      }),
    ).toEqual({
      kind: 'mixed-ink',
      components: [
        { name: 'Cyan', type: 'process', tint: 0 },
        { name: 'SpotA', type: 'spot', tint: 100 },
      ],
    });
  });

  it('rejects array-shaped legacy CMYK and out-of-range CMYK channels in serialization (P23-T01)', () => {
    const arrayCmyk = Object.assign([], { c: 0, m: 0, y: 0, k: 0 }) as unknown as ColorSwatchEntry;
    expect(isLegacyCmykColor(arrayCmyk)).toBe(false);
    expect(() => sanitizeSwatchForSerialization({ c: -1, m: 0, y: 0, k: 0 })).toThrow(RangeError);
    expect(() => sanitizeSwatchForSerialization({ c: 0, m: 256, y: 0, k: 0 })).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 0, y: 300, k: 0 },
      }),
    ).toThrow(RangeError);
    expect(sanitizeSwatchForSerialization({ c: 0, m: 255, y: 0, k: 255 })).toEqual({
      c: 0,
      m: 255,
      y: 0,
      k: 255,
    });
  });

  it('fails closed for malformed tint, mixed-ink, and base metadata in sanitizeSwatchForSerialization (P24-T03, P24-T05, P24-T08)', () => {
    const malformedInputs: unknown[] = [
      { kind: 'mixed-ink', components: null },
      { kind: 'mixed-ink', components: {} },
      { kind: 'mixed-ink', components: [Object.assign([], { name: 'S', type: 'spot', tint: 50 })] },
      { kind: 'mixed-ink', components: [{ name: 123, type: 'spot', tint: 50 }] },
      { kind: 'mixed-ink', components: [{ name: 'S', type: 'bogus', tint: 50 }] },
      { kind: 'tint', parentName: 123, tint: 50 },
      { kind: 'tint', parentName: undefined, tint: 50 },
      { kind: 'tint', parentName: 'SpotA', tint: 50, description: ['bad'] },
      { kind: 'base', colorType: 'bogus', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 } },
      { kind: 'base', colorType: 'process', colorModel: 'rgb', cmyk: { c: 0, m: 0, y: 0, k: 0 } },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, inkType: 'metallic' },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, systemRole: 'unknown' },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, bookRef: 'bad' },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, bookRef: [] },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, bookRef: { bookId: 123, bookName: 'B', code: 'C' } },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, bookRef: { bookId: '1', bookName: 'B', code: 'C', acbVersion: Number.NaN } },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, linkedExternal: 'true' },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 }, description: 42 },
    ];
    for (const bad of malformedInputs) {
      expect(() => sanitizeSwatchForSerialization(bad as ColorSwatchEntry)).toThrow(RangeError);
    }

    // P24-T05: normalizeSwatchEntry array and range guards
    expect(() => normalizeSwatchEntry(Object.assign([], { kind: 'base' }) as unknown as ColorSwatchEntry)).toThrow(RangeError);
    expect(() => normalizeSwatchEntry({ c: -1, m: 0, y: 0, k: 0 })).toThrow(RangeError);
    expect(() => normalizeSwatchEntry({ c: 256, m: 0, y: 0, k: 0 })).toThrow(RangeError);

    // P24-T08: -0 normalized to +0
    const normalizedNegZero = sanitizeSwatchForSerialization({ c: -0, m: 0, y: 0, k: 0 }) as CMYKColor;
    expect(Object.is(normalizedNegZero.c, 0)).toBe(true);

    // P25-T03: normalizeSwatchEntry normalizes -0 in legacy CMYK & sanitize rejects blank bookRef strings
    const normLegacyNegZero = normalizeSwatchEntry({ c: -0, m: -0, y: 0, k: -0 }) as BaseColorSwatch;
    expect(Object.is(normLegacyNegZero.cmyk?.c, 0)).toBe(true);
    expect(Object.is(normLegacyNegZero.cmyk?.m, 0)).toBe(true);
    expect(Object.is(normLegacyNegZero.cmyk?.k, 0)).toBe(true);
    for (const badBookRef of [
      { bookId: '', bookName: 'Book', code: 'C1' },
      { bookId: '   ', bookName: 'Book', code: 'C1' },
      { bookId: 'id', bookName: '   ', code: 'C1' },
      { bookId: 'id', bookName: 'Book', code: '' },
    ]) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 0, k: 0 },
          bookRef: badBookRef,
        }),
      ).toThrow('Base swatch bookRef is malformed');
    }
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        bookRef: { bookId: 'pantone-c', bookName: 'PANTONE Solid Coated', code: '185 C' },
      }),
    ).not.toThrow();
  });

  it('rejects process swatch spotName and sparse mixed-ink components array (WU-P26-05)', () => {
    // P26-T12: process swatch with spotName throws RangeError
    expect(() =>
      sanitizeSwatchForSerialization({
        ...baseProcess,
        spotName: 'Foo',
      }),
    ).toThrow(RangeError);

    // P26-T13: spot swatch with spotName continues to serialize cleanly
    const spotSwatch: BaseColorSwatch = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
      spotName: 'PANTONE 185 C',
    };
    expect(sanitizeSwatchForSerialization(spotSwatch)).toEqual(spotSwatch);

    // P26-T14: sparse mixed-ink components array throws RangeError
    const sparseComponents = new Array<{ name: string; type: 'process' | 'spot'; tint: number }>(2);
    sparseComponents[1] = { name: 'Spot A', type: 'spot', tint: 50 };
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: sparseComponents,
      }),
    ).toThrow(/sparse array/);
  });

  it('rejects empty, padded, and forbidden identifiers in parentName/groupId/spotName (F-07)', () => {
    const invalidEntries: ColorSwatchEntry[] = [
      { kind: 'tint', parentName: '', tint: 50 },
      { kind: 'tint', parentName: '  SpotA  ', tint: 50 },
      { kind: 'tint', parentName: '__proto__', tint: 50 },
      { kind: 'mixed-ink', groupId: '', components: [{ name: 'SpotA', type: 'spot', tint: 50 }] },
      { kind: 'mixed-ink', groupId: ' grp ', components: [{ name: 'SpotA', type: 'spot', tint: 50 }] },
      { kind: 'mixed-ink', groupId: 'constructor', components: [{ name: 'SpotA', type: 'spot', tint: 50 }] },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, spotName: '' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, spotName: ' Spot ' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, spotName: 'prototype' },
    ];
    for (const bad of invalidEntries) {
      expect(() => sanitizeSwatchForSerialization(bad)).toThrow(RangeError);
    }

    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        groupId: 'grp-1',
        description: '',
        components: [{ name: 'SpotA', type: 'spot', tint: 50 }],
      }),
    ).not.toThrow();
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'tint',
        parentName: 'SpotA',
        tint: 50,
        description: '',
      }),
    ).not.toThrow();
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        spotName: 'PANTONE 185 C',
        description: '',
      }),
    ).not.toThrow();
  });

  it('rejects inherited/non-plain swatch objects, invalid mixed-ink component names, and out-of-range component counts (P28-T01..T04, T06, T07)', () => {
    // P28-T01: prototype-inherited swatches rejected
    expect(() =>
      sanitizeSwatchForSerialization(
        Object.create({ kind: 'tint', parentName: 'SpotA', tint: 50 }) as ColorSwatchEntry,
      ),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization(
        Object.create({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'lab',
          lab: { l: 999, a: 999, b: 999 },
          solidity: 999,
        }) as ColorSwatchEntry,
      ),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization(
        Object.create({
          kind: 'mixed-ink',
          components: [{ name: 'Cyan', type: 'process', tint: 50 }],
        }) as ColorSwatchEntry,
      ),
    ).toThrow(RangeError);

    // P28-T02: non-plain top-level and nested objects rejected
    expect(() =>
      sanitizeSwatchForSerialization(
        Object.assign(new Date(), { kind: 'tint', parentName: 'SpotA', tint: 50 }) as unknown as ColorSwatchEntry,
      ),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization(
        Object.assign(new Map(), { c: 0, m: 0, y: 0, k: 0 }) as unknown as ColorSwatchEntry,
      ),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [Object.assign(new Date(), { name: 'Cyan', type: 'process', tint: 50 }) as never],
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        lab: Object.create({ l: 50, a: 10, b: 20 }) as never,
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: Object.create({ c: 0, m: 255, y: 0, k: 0 }) as never,
      }),
    ).toThrow(RangeError);

    // P28-T03: Object.create(null) remains valid
    const nullLegacy = Object.assign(Object.create(null), { c: 0, m: 255, y: 0, k: 0 }) as ColorSwatchEntry;
    expect(sanitizeSwatchForSerialization(nullLegacy)).toEqual({ c: 0, m: 255, y: 0, k: 0 });
    const nullTint = Object.assign(Object.create(null), { kind: 'tint', parentName: 'SpotA', tint: 40 }) as ColorSwatchEntry;
    expect(sanitizeSwatchForSerialization(nullTint)).toEqual({ kind: 'tint', parentName: 'SpotA', tint: 40 });

    // P28-T04: isLegacyCmykColor prototype checks
    expect(isLegacyCmykColor(Object.assign(new Date(), { c: 0, m: 0, y: 0, k: 0 }) as unknown as ColorSwatchEntry)).toBe(false);
    expect(isLegacyCmykColor(Object.create({ c: 0, m: 0, y: 0, k: 0 }) as unknown as ColorSwatchEntry)).toBe(false);
    expect(isLegacyCmykColor(nullLegacy)).toBe(true);

    // P28-T06: mixed-ink comp.name identifier validation
    for (const badName of ['', '   ', ' Cyan ', '__proto__', 'constructor', 'prototype']) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'mixed-ink',
          components: [{ name: badName, type: 'process', tint: 50 }],
        }),
      ).toThrow(RangeError);
    }

    // P28-T07: mixed-ink components length 1..16
    expect(() => sanitizeSwatchForSerialization({ kind: 'mixed-ink', components: [] })).toThrow(RangeError);
    const seventeen = Array.from({ length: 17 }, (_, i) => ({
      name: `Spot${i}`,
      type: 'spot' as const,
      tint: 10,
    }));
    expect(() => sanitizeSwatchForSerialization({ kind: 'mixed-ink', components: seventeen })).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ name: 'Spot0', type: 'spot', tint: 50 }],
      }),
    ).not.toThrow();
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: seventeen.slice(0, 16),
      }),
    ).not.toThrow();
  });

  it('enforces Patch 30 spotName, legacy extra keys, getter TOCTOU, bookRef control chars, and -0 normalization (P30-T01..T06, T08, T09)', () => {
    // P30-T01: invalid spotName on spot base rejected
    for (const badSpotName of ['Cyan', 'All', 'None', 'A/B', 'A#B', '  Spot  ', '\uD800', '가'.repeat(43)]) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 0, k: 0 },
          spotName: badSpotName,
        }),
      ).toThrow(RangeError);
    }

    // P30-T02: [Registration] with spotName: 'All' remains allowed
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 255, m: 255, y: 255, k: 255 },
        spotName: 'All',
        systemRole: 'registration',
      }),
    ).not.toThrow();

    // P30-T03: valid Korean 42-char spotName (126B <= 127B) allowed
    const korean42 = '가'.repeat(42);
    expect(
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        spotName: korean42,
      }),
    ).toMatchObject({ spotName: korean42 });

    // P30-T04: single-pass snapshot prevents getter TOCTOU on base.spotName
    let reads = 0;
    const toctouBase = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
      get spotName(): string {
        reads += 1;
        return reads === 1 ? 'ValidSpot' : 'Bad/Name';
      },
    } as unknown as ColorSwatchEntry;
    const sanitizedToctou = sanitizeSwatchForSerialization(toctouBase) as BaseColorSwatch;
    expect(reads).toBe(1);
    expect(sanitizedToctou.spotName).toBe('ValidSpot');

    // P30-T05 & P30-T06: legacy CMYK with extra key rejected by isLegacyCmykColor and sanitizeSwatchForSerialization
    const extraLegacy = { c: 0, m: 0, y: 0, k: 0, extra: 1 } as unknown as ColorSwatchEntry;
    expect(isLegacyCmykColor(extraLegacy)).toBe(false);
    expect(() => sanitizeSwatchForSerialization(extraLegacy)).toThrow(RangeError);
    expect(isLegacyCmykColor({ c: 0, m: 255, y: 0, k: 0, kind: undefined } as unknown as ColorSwatchEntry)).toBe(true);

    // P30-T08: bookRef rejects padded or control-char text fields
    for (const badField of ['  id', 'id  ', 'a\nb', 'a\u0000b', 'a\u007fb']) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 0, k: 0 },
          bookRef: { bookId: badField, bookName: 'Book', code: 'C1' },
        }),
      ).toThrow(RangeError);
    }

    // P30-T09: -0 normalized to +0 in legacy, tint, mixed-ink, base cmyk/lab/solidity
    const negZeroLegacy = sanitizeSwatchForSerialization({ c: -0, m: 0, y: 0, k: 0 }) as { c: number };
    expect(Object.is(negZeroLegacy.c, 0)).toBe(true);
    const negZeroTint = sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'SpotA', tint: -0 }) as { tint: number };
    expect(Object.is(negZeroTint.tint, 0)).toBe(true);
    const negZeroMix = sanitizeSwatchForSerialization({
      kind: 'mixed-ink',
      components: [{ name: 'SpotA', type: 'spot', tint: -0 }],
    }) as { components: Array<{ tint: number }> };
    expect(Object.is(negZeroMix.components[0]!.tint, 0)).toBe(true);
    const negZeroBase = sanitizeSwatchForSerialization({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'lab',
      cmyk: { c: -0, m: 0, y: 0, k: 0 },
      lab: { l: -0, a: -0, b: -0 },
      solidity: -0,
    }) as BaseColorSwatch;
    expect(Object.is(negZeroBase.cmyk?.c, 0)).toBe(true);
    expect(Object.is(negZeroBase.lab?.l, 0)).toBe(true);
    expect(Object.is(negZeroBase.lab?.a, 0)).toBe(true);
    expect(Object.is(negZeroBase.lab?.b, 0)).toBe(true);
    expect(Object.is(negZeroBase.solidity, 0)).toBe(true);
  });

  it('keeps isLegacyCmykColor single-pass and rejects lone UTF-16 surrogates in bookRef (P31-T03, P31-T04, P31-T05)', () => {
    // P31-T03: kind getter read exactly once in isLegacyCmykColor
    let kindReads = 0;
    const trickyLegacy = {
      c: 0,
      m: 255,
      y: 0,
      k: 0,
      get kind(): undefined | 'base' {
        kindReads += 1;
        return kindReads === 1 ? undefined : 'base';
      },
    } as unknown as ColorSwatchEntry;
    expect(isLegacyCmykColor(trickyLegacy)).toBe(true);
    expect(kindReads).toBe(1);

    // P31-T04 & P31-T05: lone UTF-16 surrogates rejected in bookRef, valid surrogate pair allowed
    for (const badName of ['PAN\uD800', 'PAN\uDC00']) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 0, k: 0 },
          bookRef: { bookId: '1', bookName: badName, code: '185' },
        }),
      ).toThrow(RangeError);
    }
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        bookRef: { bookId: '1', bookName: 'PAN\uD83D\uDE00', code: '185' },
      }),
    ).not.toThrow();
  });

  it('handles non-enumerable kind and kind snapshots consistently (P32-T01..T03)', () => {
    // P32-T01: non-enumerable kind: 'base' rejected by hasOnlyAllowedLegacyKeys
    const nonEnumKind: Record<string, unknown> = { c: 0, m: 0, y: 0, k: 0 };
    Object.defineProperty(nonEnumKind, 'kind', { value: 'base', enumerable: false });
    expect(hasOnlyAllowedLegacyKeys(nonEnumKind)).toBe(false);

    // P32-T02: explicit snapshot overrides missing enumerable key
    expect(hasOnlyAllowedLegacyKeys({ c: 0, m: 0, y: 0, k: 0 }, 'base', true)).toBe(false);
    expect(hasOnlyAllowedLegacyKeys({ c: 0, m: 0, y: 0, k: 0 }, undefined, true)).toBe(true);

    // P32-T03: sanitizeSwatchForSerialization reads stateful kind getter only once
    let kindReads = 0;
    const tricky = {
      c: 0,
      m: 255,
      y: 0,
      k: 0,
      get kind(): undefined | 'base' {
        kindReads += 1;
        return kindReads === 1 ? undefined : 'base';
      },
    } as unknown as ColorSwatchEntry;
    expect(sanitizeSwatchForSerialization(tricky)).toEqual({ c: 0, m: 255, y: 0, k: 0 });
    expect(kindReads).toBe(1);
  });

  it('snapshots base.kind once, preserves non-enumerable kind, and blocks default/lone-surrogate identifiers (P33-T01, T02, T04, T05)', () => {
    // P33-T01: mutating kind getter on base swatch read only once
    let kindReads = 0;
    const baseWithGetter = {
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
      get kind(): 'base' | 'tint' {
        kindReads += 1;
        return kindReads === 1 ? 'base' : 'tint';
      },
    } as unknown as ColorSwatchEntry;
    const serialized = sanitizeSwatchForSerialization(baseWithGetter) as BaseColorSwatch;
    expect(kindReads).toBe(1);
    expect(serialized.kind).toBe('base');

    // P33-T02: non-enumerable kind: 'base' preserved in serialized output
    const nonEnumBase: Record<string, unknown> = {
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
    };
    Object.defineProperty(nonEnumBase, 'kind', { value: 'base', enumerable: false });
    const serializedNonEnum = sanitizeSwatchForSerialization(
      nonEnumBase as unknown as ColorSwatchEntry,
    ) as BaseColorSwatch;
    expect(serializedNonEnum.kind).toBe('base');
    expect(Object.prototype.propertyIsEnumerable.call(serializedNonEnum, 'kind')).toBe(true);

    // P33-T04: parentName: 'default' rejected
    expect(() =>
      sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'default', tint: 50 }),
    ).toThrow(RangeError);

    // P33-T05: lone UTF-16 surrogates rejected, valid surrogate pair allowed
    expect(() =>
      sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'Spot\uD800', tint: 50 }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ name: 'Ink\uDC00', type: 'spot', tint: 50 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ name: 'Ink\uD83D\uDE00', type: 'spot', tint: 50 }],
      }),
    ).not.toThrow();
  });

  it('reads entry.kind at most once in normalizeSwatchEntry (P34-T02)', () => {
    let mixedKindReads = 0;
    const mixedSwatch: Record<string, unknown> = {
      components: [{ type: 'process', name: 'Cyan', tint: 50 }],
    };
    Object.defineProperty(mixedSwatch, 'kind', {
      enumerable: true,
      get() {
        mixedKindReads += 1;
        return mixedKindReads === 1 ? 'mixed-ink' : 'bogus';
      },
    });
    const normalizedMixed = normalizeSwatchEntry(mixedSwatch as unknown as ColorSwatchEntry);
    expect(mixedKindReads).toBe(1);
    expect(normalizedMixed).not.toBe(mixedSwatch);
    expect((normalizedMixed as { components: Array<{ tint: number }> }).components[0]?.tint).toBe(50);
    (normalizedMixed as { components: Array<{ tint: number }> }).components[0]!.tint = 99;
    expect((mixedSwatch.components as Array<{ tint: number }>)[0]?.tint).toBe(50);

    let legacyKindReads = 0;
    const legacySwatch: Record<string, unknown> = { c: 10, m: 20, y: 30, k: 40 };
    Object.defineProperty(legacySwatch, 'kind', {
      enumerable: true,
      get() {
        legacyKindReads += 1;
        return legacyKindReads === 1 ? undefined : 'base';
      },
    });
    const normalized = normalizeSwatchEntry(legacySwatch as unknown as ColorSwatchEntry);
    expect(normalized).toEqual({
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
      cmyk: { c: 10, m: 20, y: 30, k: 40 },
    });
    expect(legacyKindReads).toBe(1);
  });

  it('reads legacy CMYK channels once in normalizeSwatchEntry and preserves range error message (P34-T03)', () => {
    const reads = { c: 0, m: 0, y: 0, k: 0 };
    const values = { c: -0, m: 128, y: 255, k: 0 };
    const legacy: Record<string, unknown> = {};
    for (const ch of ['c', 'm', 'y', 'k'] as const) {
      Object.defineProperty(legacy, ch, {
        enumerable: true,
        get() {
          reads[ch] += 1;
          return reads[ch] === 1 ? values[ch] : 999;
        },
      });
    }
    const normalized = normalizeSwatchEntry(legacy as unknown as ColorSwatchEntry) as BaseColorSwatch;
    expect(reads).toEqual({ c: 1, m: 1, y: 1, k: 1 });
    expect(Object.is(normalized.cmyk?.c, 0)).toBe(true);
    expect(normalized.cmyk).toEqual({ c: 0, m: 128, y: 255, k: 0 });

    expect(() => normalizeSwatchEntry({ c: 256, m: 0, y: 0, k: 0 })).toThrow(
      'normalizeSwatchEntry requires finite CMYK channels in 0–255, got (256, 0, 0, 0)',
    );
  });

  it('rejects ASCII control characters in isValidIdentifierString and sanitizeSwatchForSerialization (P43 / CORE-01)', () => {
    for (const bad of ['A\x00B', 'A\nB', 'A\tB', 'A\x7fB']) {
      expect(isValidIdentifierString(bad)).toBe(false);
      expect(() =>
        sanitizeSwatchForSerialization({ kind: 'tint', parentName: bad, tint: 50 }),
      ).toThrow(RangeError);
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'mixed-ink',
          components: [{ name: bad, type: 'spot', tint: 50 }],
        }),
      ).toThrow(RangeError);
    }
    expect(isValidIdentifierString('Brand/Red')).toBe(true);
    expect(isValidIdentifierString('Pantone 185 C')).toBe(true);
    expect(isValidIdentifierString('별색 😀')).toBe(true);
  });

  it('rejects out-of-range legacy CMYK values in isLegacyCmykColor (P45-T08)', () => {
    expect(isLegacyCmykColor({ c: -1, m: 0, y: 0, k: 0 })).toBe(false);
    expect(isLegacyCmykColor({ c: 256, m: 0, y: 0, k: 0 })).toBe(false);
    expect(isLegacyCmykColor({ c: 0, m: 0, y: 0, k: -0.001 })).toBe(false);
    expect(isLegacyCmykColor({ c: 0, m: 255, y: 0.5, k: -0 })).toBe(true);
  });

  it('enforces single-entry base systemRole invariants in sanitizeSwatchForSerialization (P46 / WU-P46-01)', () => {
    for (const role of ['none', 'paper', 'black'] as const) {
      expect(() =>
        sanitizeSwatchForSerialization({
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          systemRole: role,
          cmyk: { c: 0, m: 0, y: 0, k: 0 },
        }),
      ).toThrow(RangeError);
    }
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
        systemRole: 'registration',
        cmyk: { c: 255, m: 255, y: 255, k: 255 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        systemRole: 'registration',
        spotName: 'CustomReg',
        cmyk: { c: 255, m: 255, y: 255, k: 255 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        systemRole: 'registration',
        cmyk: { c: 255, m: 255, y: 255, k: 255 },
      }),
    ).toThrow(RangeError);

    expect(
      sanitizeSwatchForSerialization({
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        systemRole: 'registration',
        spotName: 'All',
        cmyk: { c: 255, m: 255, y: 255, k: 255 },
      }),
    ).toMatchObject({
      kind: 'base',
      colorType: 'spot',
      systemRole: 'registration',
      spotName: 'All',
    });
  });

  it('enforces single-entry mixed-ink invariants in sanitizeSwatchForSerialization (P46 / WU-P46-02)', () => {
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ name: 'Cyan', type: 'process', tint: 50 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [
          { name: 'NotProcess', type: 'process', tint: 20 },
          { name: 'SpotA', type: 'spot', tint: 50 },
        ],
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ name: '[Black]', type: 'spot', tint: 50 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [
          { name: 'SpotA', type: 'spot', tint: 30 },
          { name: 'SpotA', type: 'spot', tint: 60 },
        ],
      }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [
          { name: 'Cyan', type: 'process', tint: 30 },
          { name: 'Cyan', type: 'spot', tint: 60 },
        ],
      }),
    ).toThrow(RangeError);

    // Slash swatch key remains valid in mixed-ink spot component
    expect(
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [
          { name: 'Cyan', type: 'process', tint: 25 },
          { name: 'Brand/Red', type: 'spot', tint: 75 },
        ],
      }),
    ).toEqual({
      kind: 'mixed-ink',
      components: [
        { name: 'Cyan', type: 'process', tint: 25 },
        { name: 'Brand/Red', type: 'spot', tint: 75 },
      ],
    });
  });

  it('snapshots mixed-ink components.length once and rejects non-enumerable legacy keys (P47 / WU-P47-02, WU-P47-03)', () => {
    // WU-P47-02: Proxy components.length read once
    let lengthReads = 0;
    const baseComps = [{ name: 'SpotA', type: 'spot' as const, tint: 50 }];
    const proxyComps = new Proxy(baseComps, {
      get(target, prop, receiver) {
        if (prop === 'length') {
          lengthReads += 1;
          return lengthReads === 1 ? 1 : 17;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: proxyComps,
      }),
    ).toEqual({
      kind: 'mixed-ink',
      components: [{ name: 'SpotA', type: 'spot', tint: 50 }],
    });
    expect(lengthReads).toBe(1);

    // WU-P47-03: non-enumerable c,m,y,k or non-enumerable extra rejected
    const nonEnumCmyk: Record<string, unknown> = {};
    for (const ch of ['c', 'm', 'y', 'k']) {
      Object.defineProperty(nonEnumCmyk, ch, { value: 0, enumerable: false });
    }
    expect(isLegacyCmykColor(nonEnumCmyk as unknown as ColorSwatchEntry)).toBe(false);
    expect(() => sanitizeSwatchForSerialization(nonEnumCmyk as unknown as ColorSwatchEntry)).toThrow(
      RangeError,
    );

    const extraNonEnum: Record<string, unknown> = { c: 0, m: 0, y: 0, k: 0 };
    Object.defineProperty(extraNonEnum, 'extra', { value: 1, enumerable: false });
    expect(isLegacyCmykColor(extraNonEnum as unknown as ColorSwatchEntry)).toBe(false);
    expect(() => sanitizeSwatchForSerialization(extraNonEnum as unknown as ColorSwatchEntry)).toThrow(
      RangeError,
    );
  });
});
