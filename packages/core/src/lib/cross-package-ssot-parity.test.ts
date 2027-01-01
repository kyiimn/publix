import { describe, expect, it } from 'vitest';
import {
  MAX_PDF_NAME_ENCODED_BYTES,
  PDF_NAME_DELIMITER_BYTES,
  PDF_PROCESS_COLORANT_NAMES,
  PDF_PROCESS_COLORANT_ORDER,
  SYSTEM_SWATCH_REGISTRATION,
  createDefaultSystemSwatches,
  isLegacyCmykColor,
  normalizeSwatchEntry,
  sanitizeSwatchForSerialization,
  type BaseColorSwatch,
  type CMYKColorSet,
  type ColorSwatchEntry,
} from './color-swatch.js';
import { isSpotSwatch, isValidMixedInkSpotComponent, isValidSpotPlateName, validateSwatchGraph } from './color-swatch-graph.js';
import {
  clampTintPercent,
  clampUnitTint,
  combineSubtractiveCoverage,
} from './cmyk-percent.js';
import {
  ColorResolver,
  combineSubtractiveTintPercent,
  isLegacyCmykColor as layoutIsLegacyCmykColor,
  isValidMixedInkSpotComponent as layoutIsValidMixedInkSpotComponent,
  normalizeSpotColorantName,
  normalizeSwatchEntry as layoutNormalizeSwatchEntry,
  sanitizeSwatchForSerialization as layoutSanitizeSwatchForSerialization,
} from '@layout-engine/color-resolver.js';
import {
  clampTintPercent as layoutClampTintPercent,
  clampUnitTint as layoutClampUnitTint,
} from '@layout-engine/tint.js';
import {
  applyTintToRgb as layoutApplyTintToRgb,
  blendSubtractiveInksToRgb as layoutBlendSubtractiveInksToRgb,
  hexToRgb as layoutHexToRgb,
  labD50ToSrgb as layoutLabD50ToSrgb,
  opacityToHex as layoutOpacityToHex,
  rgbToHex as layoutRgbToHex,
} from '@layout-engine/color-conversion.js';
import { normalizeDocumentData as layoutNormalizeDocumentData } from '@layout-engine/document-normalize.js';
import {
  collectSwatchInternalReferences as layoutCollectSwatchInternalReferences,
  countSwatchReferences as layoutCountSwatchReferences,
  findUnusedSwatches as layoutFindUnusedSwatches,
  mergeColorsInDocumentData as layoutMergeColorsInDocumentData,
  normalizeColorSetEntries as layoutNormalizeColorSetEntries,
  renameColorInDocumentData as layoutRenameColorInDocumentData,
  replaceColorInDocumentData as layoutReplaceColorInDocumentData,
} from '@layout-engine/color-references.js';
import {
  breakInkAliasCycles as layoutBreakInkAliasCycles,
  isValidCustomSpotAliasSwatch as layoutIsValidCustomSpotAliasSwatch,
  isValidInkManagerKey as layoutIsValidInkManagerKey,
} from '@layout-engine/ink-alias.js';
import {
  detectBookSyncDrift as layoutDetectBookSyncDrift,
  synchronizeBookDocument as layoutSynchronizeBookDocument,
} from '@layout-engine/book-sync.js';

const makeSpot = (spotName?: string, overrides: Partial<BaseColorSwatch> = {}): BaseColorSwatch =>
  ({
    kind: 'base',
    colorType: 'spot',
    colorModel: 'cmyk',
    cmyk: { c: 0, m: 255, y: 255, k: 0 },
    ...(spotName !== undefined ? { spotName } : {}),
    ...overrides,
  }) as BaseColorSwatch;

describe('cross-package SSOT parity contract (Patch 10)', () => {
  it('rejects all six PDF-reserved and process colorant names as spots', () => {
    for (const name of ['All', 'None', 'Cyan', 'Magenta', 'Yellow', 'Black']) {
      const keySet: CMYKColorSet = {
        [name]: makeSpot(),
        ...createDefaultSystemSwatches(),
      };
      expect(isSpotSwatch(name, keySet)).toBe(false);
      expect(
        validateSwatchGraph(keySet).some(
          (issue) => issue.swatchName === name && issue.code === 'reserved-spot-name',
        ),
      ).toBe(true);
      const layoutKeyResolver = new ColorResolver();
      layoutKeyResolver.init(keySet);
      expect(layoutKeyResolver.isSpot(name)).toBe(false);
      expect(layoutKeyResolver.getPrintColorSpec(name).kind).not.toBe('spot');

      const spotNameSet: CMYKColorSet = {
        Custom: makeSpot(name),
        ...createDefaultSystemSwatches(),
      };
      expect(isSpotSwatch('Custom', spotNameSet)).toBe(false);
      expect(
        validateSwatchGraph(spotNameSet).some(
          (issue) => issue.swatchName === 'Custom' && issue.code === 'reserved-spot-name',
        ),
      ).toBe(true);
      const layoutSpotNameResolver = new ColorResolver();
      layoutSpotNameResolver.init(spotNameSet);
      expect(layoutSpotNameResolver.isSpot('Custom')).toBe(false);
      expect(layoutSpotNameResolver.getPrintColorSpec('Custom').kind).not.toBe('spot');
    }
  });

  it('excludes every systemRole swatch from isSpot classification', () => {
    const set: CMYKColorSet = {
      ...createDefaultSystemSwatches(),
      RegOverridden: makeSpot('RegOverridden', { systemRole: 'registration' }),
      PaperOverridden: makeSpot('PaperOverridden', { systemRole: 'paper' }),
      BlackOverridden: makeSpot('BlackOverridden', { systemRole: 'black' }),
      NoneOverridden: makeSpot('NoneOverridden', { systemRole: 'none' }),
      RealSpot: makeSpot('RealSpot'),
    };
    expect(isSpotSwatch(SYSTEM_SWATCH_REGISTRATION, set)).toBe(false);
    const layoutResolver = new ColorResolver();
    layoutResolver.init(set);
    for (const name of ['RegOverridden', 'PaperOverridden', 'BlackOverridden', 'NoneOverridden']) {
      expect(isSpotSwatch(name, set)).toBe(false);
      expect(layoutResolver.isSpot(name)).toBe(false);
      expect(layoutResolver.getPrintColorSpec(name).kind).not.toBe('spot');
    }
    expect(isSpotSwatch('RealSpot', set)).toBe(true);
    expect(layoutResolver.isSpot('RealSpot')).toBe(true);
    expect(layoutResolver.getPrintColorSpec('RealSpot').kind).toBe('spot');
  });

  it('enforces the shared non-finite tint clamping contract', () => {
    expect(clampTintPercent(undefined)).toBe(100);
    expect(clampTintPercent(Number.NaN)).toBe(0);
    expect(clampTintPercent(Infinity)).toBe(0);
    expect(clampTintPercent(-Infinity)).toBe(0);
    expect(clampTintPercent(-5)).toBe(0);
    expect(clampTintPercent(120)).toBe(100);
    expect(clampTintPercent(42.5)).toBe(42.5);
    expect(clampUnitTint(undefined)).toBe(1);
    expect(clampUnitTint(Number.NaN)).toBe(0);
    expect(clampUnitTint(Infinity)).toBe(0);
    expect(clampUnitTint(-Infinity)).toBe(0);
    expect(clampUnitTint(-5)).toBe(0);
    expect(clampUnitTint(120)).toBe(1);

    const percentInputs: Array<number | null | undefined> = [
      undefined,
      null,
      Number.NaN,
      Infinity,
      -Infinity,
      -10,
      0,
      42.5,
      100,
      150,
    ];
    for (const input of percentInputs) {
      expect(Object.is(layoutClampTintPercent(input), clampTintPercent(input))).toBe(true);
    }
    const unitInputs: Array<number | null | undefined> = [
      undefined,
      null,
      Number.NaN,
      Infinity,
      -Infinity,
      -0.5,
      0,
      0.5,
      1,
      1.5,
    ];
    for (const input of unitInputs) {
      expect(Object.is(layoutClampUnitTint(input), clampUnitTint(input))).toBe(true);
    }
  });

  it('matches combineSubtractiveTintPercent with core combineSubtractiveCoverage (WU-14.1-03)', () => {
    const pairs: Array<[number, number]> = [
      [0, 0],
      [60, 60],
      [100, 30],
      [Number.NaN, 50],
      [150, -10],
    ];
    for (const [a, b] of pairs) {
      const normalizedA = clampTintPercent(a) / 100;
      const normalizedB = clampTintPercent(b) / 100;
      const expected = combineSubtractiveCoverage([normalizedA, normalizedB]) * 100;
      expect(combineSubtractiveTintPercent(a, b)).toBeCloseTo(expected, 10);
    }
  });

  it('maintains 1:1 parity for isValidSpotPlateName/normalizeSpotColorantName and sanitizeSwatchForSerialization (WU-P19-04)', () => {
    const plateNames = [
      'PANTONE 185 C',
      '',
      '   ',
      '  Spot  ',
      '__proto__',
      'constructor',
      'prototype',
      'default',
      '[None]',
      '[Paper]',
      '[Registration]',
      '[Black]',
      'All',
      'all',
      'None',
      'none',
      'Cyan',
      'cyan',
      'Magenta',
      'Yellow',
      'Black',
      'Spot/1',
      'Spot#1',
      'Spot\0Null',
      'Spot\nLine',
    ];
    for (const name of plateNames) {
      expect(normalizeSpotColorantName(name) !== null).toBe(isValidSpotPlateName(name));
    }

    expect(() =>
      sanitizeSwatchForSerialization({ kind: 'tint', parentName: 'SpotA', tint: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      layoutSanitizeSwatchForSerialization({ kind: 'tint', parentName: 'SpotA', tint: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      sanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ type: 'process', name: 'Cyan', tint: Number.POSITIVE_INFINITY }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      layoutSanitizeSwatchForSerialization({
        kind: 'mixed-ink',
        components: [{ type: 'process', name: 'Cyan', tint: Number.POSITIVE_INFINITY }],
      }),
    ).toThrow(RangeError);

    const labOnly = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'lab',
      lab: { l: 50, a: 20, b: -10 },
      spotName: 'LabOnly',
    } as unknown as BaseColorSwatch;
    expect(sanitizeSwatchForSerialization(labOnly)).toEqual(
      layoutSanitizeSwatchForSerialization(labOnly),
    );
    expect(validateSwatchGraph({ LabOnly: labOnly })).toEqual([]);
  });

  it('enforces 127-byte PDF Name limit, non-recursive tint isSpot, and sanitizeSwatchForSerialization parity (P21-T06, F-01, F-02, F-07)', () => {
    // 127-byte PDF Name internal UTF-8 boundary parity
    const boundaryNames = [
      '가'.repeat(15),
      '가'.repeat(42),
      '가'.repeat(43),
      'A'.repeat(127),
      'A'.repeat(128),
      'Spot\uD800Red',
      '🎨Spot',
    ];
    for (const name of boundaryNames) {
      expect(normalizeSpotColorantName(name) !== null).toBe(isValidSpotPlateName(name));
    }
    expect(isValidSpotPlateName('가'.repeat(15))).toBe(true);
    expect(isValidSpotPlateName('가'.repeat(42))).toBe(true);
    expect(isValidSpotPlateName('가'.repeat(43))).toBe(false);
    expect(isValidSpotPlateName('A'.repeat(127))).toBe(true);
    expect(isValidSpotPlateName('A'.repeat(128))).toBe(false);
    expect(isValidSpotPlateName('Spot\uD800Red')).toBe(false);
    expect(isValidSpotPlateName('🎨Spot')).toBe(true);

    // Non-recursive tint isSpot parity
    const tintSet: CMYKColorSet = {
      ...createDefaultSystemSwatches(),
      SpotBase: makeSpot('SpotBase'),
      Tint1: { kind: 'tint', parentName: 'SpotBase', tint: 50 },
      Tint2: { kind: 'tint', parentName: 'Tint1', tint: 50 },
      Mix: { kind: 'mixed-ink', components: [{ name: 'SpotBase', type: 'spot', tint: 50 }] },
      TintOfMix: { kind: 'tint', parentName: 'Mix', tint: 50 },
    };
    const resolver = new ColorResolver();
    resolver.init(tintSet);
    for (const key of Object.keys(tintSet)) {
      expect(resolver.isSpot(key)).toBe(isSpotSwatch(key, tintSet));
    }
    expect(resolver.isSpot('Tint1')).toBe(true);
    expect(resolver.isSpot('Tint2')).toBe(false);
    expect(resolver.isSpot('TintOfMix')).toBe(false);

    // sanitizeSwatchForSerialization full error parity
    const invalidInputs: unknown[] = [
      { kind: 'base', colorType: 'spot', colorModel: 'lab', lab: { l: Number.NaN, a: 0, b: 0 }, spotName: 'S' },
      { kind: 'base', colorType: 'spot', colorModel: 'lab', lab: { l: 101, a: 0, b: 0 }, spotName: 'S' },
      { kind: 'base', colorType: 'spot', colorModel: 'lab', spotName: 'S' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, solidity: Number.NaN, spotName: 'S' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, solidity: Number.POSITIVE_INFINITY, spotName: 'S' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, solidity: -0.1, spotName: 'S' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, solidity: 1.1, spotName: 'S' },
      { kind: 'tint', parentName: 'SpotBase', tint: -1 },
      { kind: 'tint', parentName: 'SpotBase', tint: 101 },
      { kind: 'tint', parentName: '', tint: 50 },
      { kind: 'tint', parentName: ' SpotBase ', tint: 50 },
      { kind: 'tint', parentName: '__proto__', tint: 50 },
      { kind: 'mixed-ink', groupId: '', components: [{ name: 'SpotBase', type: 'spot', tint: 50 }] },
      { kind: 'mixed-ink', groupId: ' grp ', components: [{ name: 'SpotBase', type: 'spot', tint: 50 }] },
      { kind: 'mixed-ink', groupId: 'constructor', components: [{ name: 'SpotBase', type: 'spot', tint: 50 }] },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, spotName: '' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, spotName: ' Spot ' },
      { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 }, spotName: 'prototype' },
      { kind: 'mixed-ink', components: [{ name: 'Cyan', type: 'process', tint: -1 }] },
      { kind: 'mixed-ink', components: [{ name: 'Cyan', type: 'process', tint: 101 }] },
      null,
      undefined,
      { kind: 'bogus' },
    ];
    for (const input of invalidInputs) {
      expect(() => sanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
      expect(() => layoutSanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
    }
  });

  it('maintains parity for array-shaped legacy CMYK and out-of-range CMYK rejection (P23-T03)', () => {
    const arrayCmyk = Object.assign([], { c: 0, m: 0, y: 0, k: 0 }) as unknown as BaseColorSwatch;
    expect(isLegacyCmykColor(arrayCmyk)).toBe(false);
    expect(layoutIsLegacyCmykColor(arrayCmyk)).toBe(false);

    const outOfRangeCmykInputs: unknown[] = [
      { c: -1, m: 0, y: 0, k: 0 },
      { c: 0, m: 256, y: 0, k: 0 },
      { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 300, k: 0 } },
    ];
    for (const input of outOfRangeCmykInputs) {
      expect(() => sanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
      expect(() => layoutSanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
    }

    // P28-T13: inherited/non-plain objects, empty mixed-ink, invalid comp.name parity
    const p28Invalid: unknown[] = [
      Object.create({ kind: 'tint', parentName: 'SpotA', tint: 50 }),
      Object.assign(new Date(), { c: 0, m: 0, y: 0, k: 0 }),
      { kind: 'mixed-ink', components: [] },
      { kind: 'mixed-ink', components: [{ name: ' Cyan ', type: 'process', tint: 50 }] },
      { kind: 'mixed-ink', components: [{ name: '__proto__', type: 'spot', tint: 50 }] },
    ];
    for (const input of p28Invalid) {
      expect(() => sanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
      expect(() => layoutSanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
    }
    const nullProtoLegacy = Object.assign(Object.create(null), { c: 0, m: 255, y: 0, k: 0 }) as BaseColorSwatch;
    expect(isLegacyCmykColor(nullProtoLegacy)).toBe(true);
    expect(layoutIsLegacyCmykColor(nullProtoLegacy)).toBe(true);
    expect(sanitizeSwatchForSerialization(nullProtoLegacy)).toEqual(
      layoutSanitizeSwatchForSerialization(nullProtoLegacy),
    );
  });

  it('exports canonical PDF Name and process colorant SSOT constants (P24-T09 / P24.1-T06)', () => {
    expect(MAX_PDF_NAME_ENCODED_BYTES).toBe(127);
    expect([...PDF_PROCESS_COLORANT_ORDER]).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black']);
    expect(PDF_PROCESS_COLORANT_NAMES.size).toBe(PDF_PROCESS_COLORANT_ORDER.length);
    for (const name of PDF_PROCESS_COLORANT_ORDER) {
      expect(PDF_PROCESS_COLORANT_NAMES.has(name)).toBe(true);
    }
    expect(PDF_NAME_DELIMITER_BYTES.size).toBe(11);
    for (const ch of ['#', '%', '(', ')', '/', '<', '>', '[', ']', '{', '}']) {
      expect(PDF_NAME_DELIMITER_BYTES.has(ch.charCodeAt(0))).toBe(true);
    }
  });

  it('maintains parity for padded/forbidden isSpot keys and blank bookRef rejection (P25-T12)', () => {
    const spotEntry = makeSpot('RealSpot');
    const set = Object.assign(Object.create(null), {
      '  Spot  ': spotEntry,
      TintOfPadded: { kind: 'tint', parentName: '  Spot  ', tint: 50 },
      TintOfDefault: { kind: 'tint', parentName: 'default', tint: 50 },
    }) as CMYKColorSet;
    const resolver = new ColorResolver();
    resolver.init(set);
    for (const key of ['  Spot  ', 'TintOfPadded', 'TintOfDefault']) {
      expect(isSpotSwatch(key, set)).toBe(false);
      expect(resolver.isSpot(key)).toBe(false);
    }

    const blankBookRef = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
      bookRef: { bookId: '   ', bookName: 'Book', code: 'C1' },
    } as unknown as BaseColorSwatch;
    expect(() => sanitizeSwatchForSerialization(blankBookRef)).toThrow(RangeError);
    expect(() => layoutSanitizeSwatchForSerialization(blankBookRef)).toThrow(RangeError);
  });

  it('maintains parity for Patch 30 spotName, legacy extra keys, and bookRef control chars (P30-T14, P30-T15)', () => {
    const invalidInputs: unknown[] = [
      { c: 0, m: 0, y: 0, k: 0, extra: 1 },
      {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        spotName: 'Cyan',
      },
      {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        spotName: '가'.repeat(43),
      },
      {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        bookRef: { bookId: '1\u00072', bookName: 'Book', code: 'C1' },
      },
    ];
    for (const input of invalidInputs) {
      expect(() => sanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
      expect(() => layoutSanitizeSwatchForSerialization(input as BaseColorSwatch)).toThrow(RangeError);
    }

    const extraLegacy = { c: 0, m: 0, y: 0, k: 0, extra: 1 } as unknown as BaseColorSwatch;
    expect(isLegacyCmykColor(extraLegacy)).toBe(false);
    expect(layoutIsLegacyCmykColor(extraLegacy)).toBe(false);

    const regAll = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 255, m: 255, y: 255, k: 255 },
      spotName: 'All',
      systemRole: 'registration',
    } as const;
    expect(sanitizeSwatchForSerialization(regAll)).toEqual(layoutSanitizeSwatchForSerialization(regAll));
  });

  it('keeps bookRef lone-surrogate and normalizeSwatchEntry parity across core and layout-element (P33-T10, P33-T11)', () => {
    // P33-T10: lone UTF-16 surrogate in bookRef rejected in both packages
    const badBookRef = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
      bookRef: { bookId: '1', bookName: 'Pantone\uD800', code: '185' },
    } as unknown as BaseColorSwatch;
    expect(() => sanitizeSwatchForSerialization(badBookRef)).toThrow(RangeError);
    expect(() => layoutSanitizeSwatchForSerialization(badBookRef)).toThrow(RangeError);

    // P33-T11: normalizeSwatchEntry rejects out-of-range CMYK / unknown kind and normalizes -0 identically
    expect(() => normalizeSwatchEntry({ c: -1, m: 0, y: 0, k: 0 })).toThrow(RangeError);
    expect(() => layoutNormalizeSwatchEntry({ c: -1, m: 0, y: 0, k: 0 })).toThrow(RangeError);
    expect(() => normalizeSwatchEntry({ kind: 'bogus' } as unknown as BaseColorSwatch)).toThrow(RangeError);
    expect(() => layoutNormalizeSwatchEntry({ kind: 'bogus' } as unknown as BaseColorSwatch)).toThrow(RangeError);
    const coreNeg = normalizeSwatchEntry({ c: -0, m: 0, y: 0, k: 0 }) as BaseColorSwatch;
    const layoutNeg = layoutNormalizeSwatchEntry({ c: -0, m: 0, y: 0, k: 0 }) as BaseColorSwatch;
    expect(Object.is(coreNeg.cmyk?.c, 0)).toBe(true);
    expect(Object.is(layoutNeg.cmyk?.c, 0)).toBe(true);
    expect(coreNeg).toEqual(layoutNeg);
  });

  it('reads entry.kind and legacy CMYK channels once identically across core and layout-element (P34-T04)', () => {
    const makeMutatingMixed = () => {
      let reads = 0;
      const obj: Record<string, unknown> = {
        components: [{ type: 'process', name: 'Cyan', tint: 40 }],
      };
      Object.defineProperty(obj, 'kind', {
        enumerable: true,
        get() {
          reads += 1;
          return reads === 1 ? 'mixed-ink' : 'invalid';
        },
      });
      return { obj, getReads: () => reads };
    };

    const coreMixed = makeMutatingMixed();
    const layoutMixed = makeMutatingMixed();
    const coreResult = normalizeSwatchEntry(coreMixed.obj as unknown as BaseColorSwatch);
    const layoutResult = layoutNormalizeSwatchEntry(layoutMixed.obj);
    expect(coreMixed.getReads()).toBe(1);
    expect(layoutMixed.getReads()).toBe(1);
    expect(coreResult).not.toBe(coreMixed.obj);
    expect(layoutResult).not.toBe(layoutMixed.obj);
    expect(coreResult.kind).toBe('mixed-ink');
    expect((layoutResult as { kind?: unknown }).kind).toBe('mixed-ink');

    const makeMutatingLegacy = () => {
      const reads = { kind: 0, c: 0, m: 0, y: 0, k: 0 };
      const obj: Record<string, unknown> = {};
      Object.defineProperty(obj, 'kind', {
        enumerable: true,
        get() {
          reads.kind += 1;
          return reads.kind === 1 ? undefined : 'base';
        },
      });
      for (const [ch, val] of [
        ['c', -0],
        ['m', 64],
        ['y', 128],
        ['k', 255],
      ] as const) {
        Object.defineProperty(obj, ch, {
          enumerable: true,
          get() {
            reads[ch] += 1;
            return reads[ch] === 1 ? val : 999;
          },
        });
      }
      return { obj, reads };
    };

    const coreLegacy = makeMutatingLegacy();
    const layoutLegacy = makeMutatingLegacy();
    expect(normalizeSwatchEntry(coreLegacy.obj as unknown as BaseColorSwatch)).toEqual(
      layoutNormalizeSwatchEntry(layoutLegacy.obj),
    );
    expect(coreLegacy.reads).toEqual({ kind: 1, c: 1, m: 1, y: 1, k: 1 });
    expect(layoutLegacy.reads).toEqual({ kind: 1, c: 1, m: 1, y: 1, k: 1 });
  });

  it('enforces layout-element color-conversion RangeError guards on null and non-array inputs (P34-T05)', () => {
    expect(() => layoutLabD50ToSrgb(null)).toThrow(RangeError);
    expect(() => layoutLabD50ToSrgb(undefined)).toThrow(RangeError);
    expect(() => layoutApplyTintToRgb(null, 50)).toThrow(RangeError);
    expect(() => layoutApplyTintToRgb(undefined, 50)).toThrow(RangeError);
    expect(() => layoutBlendSubtractiveInksToRgb(null)).toThrow(RangeError);
    expect(() => layoutBlendSubtractiveInksToRgb('not-an-array')).toThrow(RangeError);
    expect(() => layoutBlendSubtractiveInksToRgb([{ rgb: null, tintPct: 50 }])).toThrow(RangeError);

    expect(layoutLabD50ToSrgb({ l: 100, a: 0, b: 0 })).toEqual({
      r: 255,
      g: 255,
      b: 255,
      outOfGamut: false,
    });
    expect(layoutApplyTintToRgb({ r: 0, g: 0, b: 0 }, 50)).toEqual({
      r: 128,
      g: 128,
      b: 128,
    });
  });

  it('matches Patch 35 null spotName, NFC merge, non-throwing resolver, and opacityToHex parity (P35-T01..T04)', () => {
    // P35-T01: spotName: null rejected consistently across core and layout-element
    const nullSpotSet: CMYKColorSet = {
      NullSpot: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        spotName: null as unknown as string,
      },
      TintOfNull: { kind: 'tint', parentName: 'NullSpot', tint: 50 },
    };
    expect(isSpotSwatch('NullSpot', nullSpotSet)).toBe(false);
    expect(isSpotSwatch('TintOfNull', nullSpotSet)).toBe(false);
    expect(isValidMixedInkSpotComponent(nullSpotSet, 'NullSpot')).toBe(false);
    expect(layoutIsValidMixedInkSpotComponent(nullSpotSet, 'NullSpot')).toBe(false);
    const nullResolver = new ColorResolver();
    nullResolver.init(nullSpotSet);
    expect(nullResolver.isSpot('NullSpot')).toBe(false);
    expect(nullResolver.isSpot('TintOfNull')).toBe(false);
    expect(nullResolver.getPrintColorSpec('NullSpot').kind).toBe('process');

    // P35-T02: NFC vs NFD spot plate names merge into a single colorant in Mixed Ink
    const nfcSet: CMYKColorSet = {
      SpotA: makeSpot('Caf\u00E9'),
      SpotB: makeSpot('Cafe\u0301'),
      Mix: {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotA', type: 'spot', tint: 50 },
          { name: 'SpotB', type: 'spot', tint: 50 },
        ],
      },
    };
    const nfcResolver = new ColorResolver();
    nfcResolver.init(nfcSet);
    const mixSpec = nfcResolver.getPrintColorSpec('Mix') as {
      kind: string;
      colorants: Array<{ tint: number }>;
    };
    expect(mixSpec.kind).toBe('devicen');
    expect(mixSpec.colorants).toHaveLength(1);
    expect(mixSpec.colorants[0]!.tint).toBeCloseTo(combineSubtractiveTintPercent(50, 50), 6);

    // P35-T03: invalid entries do not throw RangeError from resolver helpers
    const corruptSet: CMYKColorSet = {
      Bogus: { kind: 'bogus' } as unknown as BaseColorSwatch,
      OutOfRange: { c: 999, m: 0, y: 0, k: 0 },
    };
    expect(layoutIsValidMixedInkSpotComponent(corruptSet, 'Bogus')).toBe(false);
    expect(layoutIsValidMixedInkSpotComponent(corruptSet, 'OutOfRange')).toBe(false);
    const corruptResolver = new ColorResolver();
    corruptResolver.init(corruptSet);
    expect(corruptResolver.isSpot('Bogus')).toBe(false);
    expect(corruptResolver.isSpot('OutOfRange')).toBe(false);
    expect(corruptResolver.getPrintColorSpec('Bogus').kind).toBe('process');
    expect(corruptResolver.getPrintColorSpec('OutOfRange').kind).toBe('process');

    // P35-T04: opacityToHex handles non-finite inputs safely
    expect(layoutOpacityToHex(Number.NaN)).toBe('00');
    expect(layoutOpacityToHex(Number.POSITIVE_INFINITY)).toBe('00');
    expect(layoutOpacityToHex(Number.NEGATIVE_INFINITY)).toBe('00');
    expect(layoutOpacityToHex(0)).toBe('00');
    expect(layoutOpacityToHex(0.5)).toBe('80');
    expect(layoutOpacityToHex(1)).toBe('FF');
  });

  it('keeps ColorResolver aligned with core on invalid mixed-ink types, Lab bounds, [None] tint chains, and non-plain components (P36-T04..T07)', () => {
    const makeSpot = (spotName: string): BaseColorSwatch => ({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName,
    });

    // P36-T04: invalid component type is ignored consistently across CSS/get/printSpec/isSpot
    const invalidTypeSet: CMYKColorSet = {
      SpotRed: makeSpot('SpotRed'),
      BadMix: {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotRed', type: 'invalid', tint: 50 } as unknown as {
            name: string;
            type: 'spot';
            tint: number;
          },
        ],
      },
    };
    const badMixResolver = new ColorResolver();
    badMixResolver.init(invalidTypeSet);
    expect(badMixResolver.isSpot('BadMix')).toBe(false);
    expect(badMixResolver.getPrintColorSpec('BadMix')).toEqual({ kind: 'none' });
    expect(badMixResolver.getCSSColor('BadMix')).toBe('transparent');

    // P36-T05: null/out-of-range Lab falls back safely and strips extra keys
    const labSet: CMYKColorSet = {
      NullLab: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        lab: null as unknown as { l: number; a: number; b: number },
        spotName: 'NullLab',
      },
      BadLab: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        lab: { l: Number.NaN, a: 999, b: -500, extra: 'x' } as unknown as {
          l: number;
          a: number;
          b: number;
        },
        spotName: 'BadLab',
      },
      ValidLabExtra: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        lab: { l: 50, a: 20, b: -10, extra: 'ignored' } as unknown as {
          l: number;
          a: number;
          b: number;
        },
        spotName: 'ValidLabExtra',
      },
    };
    const labResolver = new ColorResolver();
    labResolver.init(labSet);
    expect(labResolver.getPrintColorSpec('NullLab').kind).toBe('spot');
    expect(
      (labResolver.getPrintColorSpec('NullLab') as unknown as { alternate: { model: string } })
        .alternate.model,
    ).toBe('cmyk');
    expect(() => labResolver.getCSSColor('NullLab')).not.toThrow();
    const badLabSpec = labResolver.getPrintColorSpec('BadLab') as unknown as {
      alternate: { model: string; extra?: unknown };
    };
    expect(badLabSpec.alternate.model).toBe('cmyk');
    expect(Object.prototype.hasOwnProperty.call(badLabSpec.alternate, 'extra')).toBe(false);
    const validLabSpec = labResolver.getPrintColorSpec('ValidLabExtra') as unknown as {
      alternate: { model: string; lab: Record<string, unknown> };
    };
    expect(validLabSpec.alternate.model).toBe('lab');
    expect(validLabSpec.alternate.lab).toEqual({ l: 50, a: 20, b: -10 });

    // P36-T06: tint chains resolving to [None] return 'transparent' and do not loop on cycles
    const noneTintSet: CMYKColorSet = {
      TintOfNone: { kind: 'tint', parentName: '[None]', tint: 50 },
      NestedTintOfNone: { kind: 'tint', parentName: 'TintOfNone', tint: 50 },
      CycleA: { kind: 'tint', parentName: 'CycleB', tint: 50 },
      CycleB: { kind: 'tint', parentName: 'CycleA', tint: 50 },
    };
    const noneResolver = new ColorResolver();
    noneResolver.init(noneTintSet);
    expect(noneResolver.getCSSColor('TintOfNone')).toBe('transparent');
    expect(noneResolver.getCSSColor('NestedTintOfNone')).toBe('transparent');
    expect(noneResolver.getPrintColorSpec('TintOfNone')).toEqual({ kind: 'none' });
    expect(() => noneResolver.getCSSColor('CycleA')).not.toThrow();

    // P36-T07: Array-backed non-plain mixed-ink component rejected identically by core & layout-element
    const arrComp = Object.assign([], { type: 'spot', name: 'SpotRed', tint: 50 });
    const arrCompSet: CMYKColorSet = {
      SpotRed: makeSpot('SpotRed'),
      ArrMix: {
        kind: 'mixed-ink',
        components: [arrComp as unknown as { name: string; type: 'spot'; tint: number }],
      },
    };
    const arrResolver = new ColorResolver();
    arrResolver.init(arrCompSet);
    expect(isSpotSwatch('ArrMix', arrCompSet)).toBe(false);
    expect(arrResolver.isSpot('ArrMix')).toBe(false);
    expect(arrResolver.getPrintColorSpec('ArrMix')).toEqual({ kind: 'none' });
  });

  it('maintains Patch 37 parity for document-normalize NFC/epsilon/forbidden/alias, empty mixed-ink transparency, and conversion guards (P37-T02..T07)', () => {
    const makeSpot = (spotName: string): BaseColorSwatch => ({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName,
    });

    // P37-T02: NFC vs NFD spot plate duplicate rejected in normalizeMixedInkGroups
    const nfcDoc = layoutNormalizeDocumentData({
      colors: {
        SpotA: makeSpot('SpotCaf\u00e9'),
        SpotB: makeSpot('SpotCafe\u0301'),
      },
      mixedInkGroups: [
        {
          id: 'g1',
          name: 'NFC Group',
          inks: [
            { name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 },
            { name: 'SpotB', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 },
          ],
        },
      ],
    });
    expect(nfcDoc.mixedInkGroups?.[0]?.inks).toHaveLength(1);

    // P37-T03: MIXED_INK_RAMP_EPSILON tolerance + padded/forbidden group header rejection
    const epsDoc = layoutNormalizeDocumentData({
      colors: { SpotA: makeSpot('SpotA') },
      mixedInkGroups: [
        {
          id: 'eps',
          name: 'EpsGroup',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 33.3, repeat: 2, incrementPct: 33.3500000001 }],
        },
        {
          id: 'constructor',
          name: 'BadId',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
        {
          id: 'padded',
          name: '  padded  ',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
        {
          id: 'proto',
          name: '__proto__',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
      ],
    });
    expect(epsDoc.mixedInkGroups?.map((g) => g.id)).toEqual(['eps']);

    // P37-T04: inkManager aliasTo rejects padded, delimiters, control chars, and 'default'
    const inkDoc = layoutNormalizeDocumentData({
      inkManager: {
        inks: {
          Spot1: { aliasTo: '  SpotB  ' },
          Spot2: { aliasTo: 'Spot/D' },
          Spot3: { aliasTo: 'Spot#1' },
          Spot4: { aliasTo: 'Spot\nA' },
          Spot5: { aliasTo: 'default' },
          Spot6: { aliasTo: 'PANTONE 185 C' },
          Spot7: { aliasTo: 'Cyan' },
        },
      },
    });
    expect(inkDoc.inkManager?.inks?.Spot1?.aliasTo).toBeUndefined();
    expect(inkDoc.inkManager?.inks?.Spot2?.aliasTo).toBeUndefined();
    expect(inkDoc.inkManager?.inks?.Spot3?.aliasTo).toBeUndefined();
    expect(inkDoc.inkManager?.inks?.Spot4?.aliasTo).toBeUndefined();
    expect(inkDoc.inkManager?.inks?.Spot5?.aliasTo).toBeUndefined();
    expect(inkDoc.inkManager?.inks?.Spot6?.aliasTo).toBe('PANTONE 185 C');
    expect(inkDoc.inkManager?.inks?.Spot7?.aliasTo).toBe('Cyan');

    // P37-T05: empty/dangling mixed-ink and tint thereof return 'transparent'
    const mixNoneSet: CMYKColorSet = {
      EmptyMix: { kind: 'mixed-ink', components: [] },
      DanglingMix: {
        kind: 'mixed-ink',
        components: [{ name: 'Missing', type: 'spot', tint: 50 }],
      },
      TintOfEmptyMix: { kind: 'tint', parentName: 'EmptyMix', tint: 50 },
    };
    const mixNoneResolver = new ColorResolver();
    mixNoneResolver.init(mixNoneSet);
    expect(mixNoneResolver.getCSSColor('EmptyMix')).toBe('transparent');
    expect(mixNoneResolver.getCSSColor('DanglingMix')).toBe('transparent');
    expect(mixNoneResolver.getCSSColor('TintOfEmptyMix')).toBe('transparent');
    expect(mixNoneResolver.getPrintColorSpec('EmptyMix')).toEqual({ kind: 'none' });
    expect(mixNoneResolver.getPrintColorSpec('DanglingMix')).toEqual({ kind: 'none' });
    expect(mixNoneResolver.getPrintColorSpec('TintOfEmptyMix')).toEqual({ kind: 'none' });

    // P37-T06: non-string guards on isSpot and hexToRgb
    expect(mixNoneResolver.isSpot(null as unknown as string)).toBe(false);
    expect(layoutHexToRgb(null)).toBeNull();
    expect(layoutHexToRgb(123)).toBeNull();

    // P37-T07: rgbToHex clamping, rounding, -0/NaN/Infinity normalization
    expect(layoutRgbToHex({ r: 256, g: -1, b: 12.5 })).toBe('#FF000D');
    expect(layoutRgbToHex({ r: Number.NaN, g: Number.POSITIVE_INFINITY, b: -0 })).toBe('#000000');

    // P37-T03b: Cartesian product limit is evaluated ONLY on surviving valid/deduplicated inks
    const filteredProductDoc = layoutNormalizeDocumentData({
      colors: {
        SpotA: makeSpot('SpotCaf\u00e9'),
        SpotB: makeSpot('SpotCafe\u0301'),
      },
      mixedInkGroups: [
        {
          id: 'ok-after-filter',
          name: 'OkAfterFilter',
          inks: [
            // Surviving spot ink: factor = 101
            { name: 'SpotA', type: 'spot', initialPct: 0, repeat: 100, incrementPct: 1 },
            // Filtered duplicate NFC spot (would overflow 101 * 101 = 10201 > 4096 if counted early)
            { name: 'SpotB', type: 'spot', initialPct: 0, repeat: 100, incrementPct: 1 },
            // Filtered dangling spot (would overflow if counted early)
            { name: 'MissingSpot', type: 'spot', initialPct: 0, repeat: 100, incrementPct: 1 },
          ],
        },
        {
          id: 'exceeds-valid',
          name: 'ExceedsValid',
          inks: [
            { name: 'SpotA', type: 'spot', initialPct: 0, repeat: 100, incrementPct: 1 },
            { name: 'Cyan', type: 'process', initialPct: 0, repeat: 100, incrementPct: 1 },
          ],
        },
      ],
    });
    expect(filteredProductDoc.mixedInkGroups?.map((g) => g.id)).toEqual(['ok-after-filter']);
    expect(filteredProductDoc.mixedInkGroups?.[0]?.inks).toHaveLength(1);
  });

  it('maintains Patch 38 safety and integrity for document-normalize and color-references (P38-T01..T07)', () => {
    const makeSpot = (spotName: string): BaseColorSwatch => ({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName,
    });

    // P38-T01: inkManager.inks === null does not throw
    expect(() =>
      layoutNormalizeDocumentData({ pages: [], inkManager: { inks: null } }),
    ).not.toThrow();

    // P38-T02: corrupt swatches do not throw RangeError in color-references helpers
    const corruptDoc = {
      pages: [],
      colors: {
        SpotA: makeSpot('SpotA'),
        SpotB: makeSpot('SpotB'),
        Bogus: { kind: 'bogus' },
        OutOfRange: { c: 999, m: 0, y: 0, k: 0 },
      },
    };
    expect(() => layoutFindUnusedSwatches(corruptDoc)).not.toThrow();
    expect(() => layoutCollectSwatchInternalReferences(corruptDoc.colors)).not.toThrow();
    expect(() => layoutNormalizeColorSetEntries(corruptDoc.colors)).not.toThrow();
    expect(() => layoutRenameColorInDocumentData(corruptDoc, 'SpotA', 'SpotRenamed')).not.toThrow();
    expect(() => layoutReplaceColorInDocumentData(corruptDoc, 'SpotA', 'SpotB')).not.toThrow();
    expect(() => layoutMergeColorsInDocumentData(corruptDoc, ['SpotA'], 'SpotB')).not.toThrow();

    // P38-T03: mixedInkGroups deduped after spot replace/merge, and non-base target removed
    const grpDoc = {
      pages: [],
      colors: {
        SpotA: makeSpot('SpotA'),
        SpotB: makeSpot('SpotB'),
        SpotC: makeSpot('SpotC'),
        TintOfC: { kind: 'tint', parentName: 'SpotC', tint: 50 },
      },
      mixedInkGroups: [
        {
          id: 'g1',
          name: 'G1',
          inks: [
            { name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 },
            { name: 'SpotB', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 },
          ],
        },
      ],
    };
    const replacedGrp = layoutReplaceColorInDocumentData(grpDoc, 'SpotA', 'SpotB') as {
      mixedInkGroups?: Array<{ inks: Array<{ name: string; type: string }> }>;
    };
    expect(replacedGrp.mixedInkGroups?.[0]?.inks).toHaveLength(1);
    expect(replacedGrp.mixedInkGroups?.[0]?.inks[0]?.name).toBe('SpotB');

    const mergedGrp = layoutMergeColorsInDocumentData(grpDoc, ['SpotA'], 'SpotB') as {
      mixedInkGroups?: Array<{ inks: Array<{ name: string; type: string }> }>;
    };
    expect(mergedGrp.mixedInkGroups?.[0]?.inks).toHaveLength(1);

    const tintReplacedGrp = layoutReplaceColorInDocumentData(grpDoc, 'SpotA', 'TintOfC') as {
      mixedInkGroups?: Array<{ inks: Array<{ name: string; type: string }> }>;
    };
    expect(tintReplacedGrp.mixedInkGroups?.[0]?.inks.every((i) => i.name !== 'TintOfC')).toBe(true);

    // P38-T04: swatch key with '/' but valid spotName survives normalizeMixedInkGroups
    const slashDoc = layoutNormalizeDocumentData({
      colors: { 'Brand/Red': makeSpot('BrandRed') },
      mixedInkGroups: [
        {
          id: 'slash',
          name: 'Slash',
          inks: [{ name: 'Brand/Red', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
      ],
    });
    expect(slashDoc.mixedInkGroups).toHaveLength(1);

    // P38-T05: MixedInk removes invalid tint component after replacement and merges NFC duplicates
    const mixDoc = {
      pages: [],
      colors: {
        SpotA: makeSpot('SpotA'),
        SpotC: makeSpot('SpotC'),
        SpotNfc: makeSpot('SpotCaf\u00e9'),
        SpotNfd: makeSpot('SpotCafe\u0301'),
        TintOfC: { kind: 'tint', parentName: 'SpotC', tint: 50 },
        Mix1: {
          kind: 'mixed-ink',
          components: [
            { name: 'SpotA', type: 'spot', tint: 40 },
            { name: 'SpotC', type: 'spot', tint: 60 },
          ],
        },
        MixNfc: {
          kind: 'mixed-ink',
          components: [
            { name: 'SpotNfc', type: 'spot', tint: 50 },
            { name: 'SpotNfd', type: 'spot', tint: 50 },
          ],
        },
      },
    };
    const mixAfterTint = layoutReplaceColorInDocumentData(mixDoc, 'SpotA', 'TintOfC') as {
      colors: Record<string, { components?: Array<{ name: string; type: string }> }>;
    };
    expect(mixAfterTint.colors.Mix1?.components).toEqual([{ name: 'SpotC', type: 'spot', tint: 60 }]);

    const mixAfterNfc = layoutReplaceColorInDocumentData(mixDoc, 'SpotNfd', 'SpotNfc') as {
      colors: Record<string, { components?: Array<{ name: string; type: string; tint: number }> }>;
    };
    expect(mixAfterNfc.colors.MixNfc?.components).toHaveLength(1);
    expect(mixAfterNfc.colors.MixNfc?.components?.[0]?.tint).toBeCloseTo(75, 6);

    // P38-T06: case-insensitive protected names rejected in renameColorInDocumentData
    expect(() => layoutRenameColorInDocumentData(grpDoc, 'SpotA', 'all')).toThrow();
    expect(() => layoutRenameColorInDocumentData(grpDoc, 'SpotA', 'cyan')).toThrow();

    // P38-T07: default and lone surrogate rejected in normalizeMixedInkGroups
    const idNormDoc = layoutNormalizeDocumentData({
      colors: { SpotA: makeSpot('SpotA') },
      mixedInkGroups: [
        {
          id: 'default',
          name: 'Valid',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
        {
          id: 'valid',
          name: 'bad\ud800',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
      ],
    });
    expect(idNormDoc.mixedInkGroups).toBeUndefined();
  });

  it('enforces Patch 39 ink-alias SSOT, book-sync/color-references non-throwing guards, and ColorResolver default isolation (P39-T03..T08)', () => {
    const makeSpot = (spotName: string): BaseColorSwatch => ({
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName,
    });

    // P39-T03: breakInkAliasCycles handles NFC/NFD & case-insensitive self-alias and 2-hop cycles
    const inks: Record<string, { aliasTo?: string }> = {
      'Caf\u00e9': { aliasTo: 'Cafe\u0301' },
      BrandRed: { aliasTo: 'brandred' },
      'Hop\u00e9': { aliasTo: 'SpotB' },
      SpotB: { aliasTo: 'Hope\u0301' },
    };
    layoutBreakInkAliasCycles(inks);
    expect(inks['Caf\u00e9']?.aliasTo).toBeUndefined();
    expect(inks.BrandRed?.aliasTo).toBeUndefined();
    expect(inks.SpotB?.aliasTo).toBeUndefined();

    // P39-T04: isValidInkManagerKey & normalizeInkManager preserve process inks, reject system/reserved/surrogate
    expect(layoutIsValidInkManagerKey('Cyan')).toBe(true);
    expect(layoutIsValidInkManagerKey('[None]')).toBe(false);
    expect(layoutIsValidInkManagerKey('[Registration]')).toBe(false);
    expect(layoutIsValidInkManagerKey('All')).toBe(false);
    expect(layoutIsValidInkManagerKey('None')).toBe(false);
    expect(layoutIsValidInkManagerKey('bad\ud800')).toBe(false);
    const normInkDoc = layoutNormalizeDocumentData({
      inkManager: {
        inks: {
          Cyan: { printingOrder: 1 },
          '[None]': { printingOrder: 2 },
          All: { printingOrder: 3 },
          'bad\ud800': { printingOrder: 4 },
        },
      },
    });
    expect(Object.keys(normInkDoc.inkManager?.inks ?? {})).toEqual(['Cyan']);

    // P39-T05: book-sync tolerates corrupt colors and null inkManager entries, strips invalid aliases
    const synced = layoutSynchronizeBookDocument(
      {
        pages: [],
        colors: { Bogus: { kind: 'bogus' }, SpotA: makeSpot('SpotA'), 'Caf\u00e9': makeSpot('Caf\u00e9') },
        inkManager: {
          inks: {
            SpotA: null,
            'Caf\u00e9': { aliasTo: 'Cafe\u0301' },
          },
        },
      },
      {
        pages: [],
        colors: {},
        inkManager: { inks: { SpotA: null } },
      },
      'doc-1',
      { colors: true },
    );
    expect(synced.document.inkManager?.inks?.['Caf\u00e9']?.aliasTo).toBeUndefined();

    // P39-T06: color-references tolerates null inkManager values & non-array mixed-ink components, rejects default/__proto__ targets
    const corruptRefDoc = {
      pages: [],
      colors: {
        SpotA: makeSpot('SpotA'),
        MixNull: { kind: 'mixed-ink', components: [null] },
        MixBad: { kind: 'mixed-ink', components: 'not-array' },
      },
      inkManager: { inks: { SpotA: null } },
    };
    expect(() => layoutCountSwatchReferences(corruptRefDoc)).not.toThrow();
    expect(() => layoutFindUnusedSwatches(corruptRefDoc)).not.toThrow();
    expect(() => layoutRenameColorInDocumentData({ pages: [] }, 'SpotA', '__proto__')).toThrow();
    expect(() => layoutRenameColorInDocumentData({ pages: [] }, 'SpotA', 'default')).toThrow();
    expect(() => layoutReplaceColorInDocumentData(corruptRefDoc, 'SpotA', 'default')).toThrow();
    expect(() => layoutMergeColorsInDocumentData(corruptRefDoc, ['SpotA'], 'default')).toThrow();

    // P39-T07: ColorResolver isolates 'default' from keys() and has()
    const resolver = new ColorResolver();
    resolver.init({
      default: { c: 0, m: 0, y: 0, k: 255 },
      Brand: { c: 0, m: 255, y: 255, k: 0 },
    });
    expect(resolver.keys()).toEqual(['Brand']);
    expect(resolver.has('default')).toBe(false);
    expect(resolver.has('Brand')).toBe(true);
  });

  it('enforces Patch 40 mixed-ink name dedup, process alias rejection, null guards, and default isolation', () => {
    // P40-T09 (CORE-01): duplicate ink.name across process/spot in mixedInkGroups is deduplicated
    const dupGroupDoc = layoutNormalizeDocumentData({
      colors: {
        Cyan: { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 255, m: 0, y: 0, k: 0 } },
        CyanSpot: { kind: 'base', colorType: 'spot', colorModel: 'cmyk', spotName: 'CyanSpot', cmyk: { c: 255, m: 0, y: 0, k: 0 } },
      },
      mixedInkGroups: [
        {
          id: 'g1',
          name: 'G1',
          inks: [
            { name: 'Cyan', type: 'process', initialPct: 0, incrementPct: 10, repeat: 1 },
            { name: 'Cyan', type: 'spot', initialPct: 0, incrementPct: 10, repeat: 1 },
          ],
        },
      ],
    });
    const normInks = dupGroupDoc.mixedInkGroups?.[0]?.inks ?? [];
    expect(normInks.filter((i: { name: string }) => i.name === 'Cyan').length).toBeLessThanOrEqual(1);

    // P40-T10 (CORE-02): custom process swatch is rejected as aliasTo target while Cyan is allowed
    const aliasSync = layoutSynchronizeBookDocument(
      {
        pages: [],
        colors: {
          SpotA: makeSpot('SpotA'),
          MyProcess: { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 10, m: 20, y: 30, k: 0 } },
        },
        inkManager: {
          inks: {
            SpotA: { aliasTo: 'MyProcess' },
          },
        },
      },
      { pages: [], colors: {} },
      'doc-1',
      { colors: true },
    );
    expect(aliasSync.document.inkManager?.inks?.SpotA?.aliasTo).toBeUndefined();

    // P40-T11 (CORE-03): book-sync tolerates null/non-object entries inside mixedInkGroups
    expect(() =>
      layoutSynchronizeBookDocument(
        {
          pages: [],
          colors: { SpotA: makeSpot('SpotA') },
          mixedInkGroups: [null, { id: 'g1', inks: [null] }],
        },
        {
          pages: [],
          colors: { SpotA: makeSpot('SpotA') },
          mixedInkGroups: [null],
        },
        'doc-1',
        { colors: true },
      ),
    ).not.toThrow();

    // P40-T12 (CORE-04 / CORE-05): normalizeDocumentData and color-references reject 'default' & forbidden keys
    const normDefaultDoc = layoutNormalizeDocumentData({
      colors: {
        default: { c: 0, m: 0, y: 0, k: 255 },
        ['__proto__']: { c: 0, m: 0, y: 0, k: 255 },
        Brand: makeSpot('Brand'),
      },
    });
    expect(Object.prototype.hasOwnProperty.call(normDefaultDoc.colors ?? {}, 'default')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(normDefaultDoc.colors ?? {}, 'Brand')).toBe(true);
    expect(layoutFindUnusedSwatches({ pages: [], colors: { default: { c: 0, m: 0, y: 0, k: 255 }, Brand: makeSpot('Brand') } })).toEqual(['Brand']);
  });

  it('enforces Patch 41 alias target SSOT, external spot fallback, key limits, and plain-object colors', () => {
    // BOOK-A1: colors에 정의된 process/tint 스와치는 inkManager 메타가 있어도 aliasTo에서 제거하고,
    // colors에 없는 실제 외부 배치 별색은 보존한다.
    const synced = layoutSynchronizeBookDocument(
      {
        pages: [],
        colors: {
          SpotA: makeSpot('SpotA'),
          SpotB: makeSpot('SpotB'),
          SpotC: makeSpot('SpotC'),
          MyProcess: { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 10, m: 20, y: 30, k: 0 } },
          TintA: { kind: 'tint', parentName: 'SpotA', tint: 50 },
        },
        inkManager: {
          inks: {
            MyProcess: { printingOrder: 5 },
            TintA: { printingOrder: 6 },
            ExternalSpot: { printingOrder: 7 },
            SpotA: { aliasTo: 'MyProcess' },
            SpotB: { aliasTo: 'TintA' },
            SpotC: { aliasTo: 'ExternalSpot' },
          },
        },
      },
      { pages: [], colors: {} },
      'doc-1',
      { colors: true },
    );
    expect(synced.document.inkManager?.inks?.SpotA?.aliasTo).toBeUndefined();
    expect(synced.document.inkManager?.inks?.SpotB?.aliasTo).toBeUndefined();
    expect(synced.document.inkManager?.inks?.SpotC?.aliasTo).toBe('ExternalSpot');

    // REF-A1: systemRole 또는 비유효 spotName을 가진 스와치는 aliasTo 타깃으로 거부한다.
    expect(layoutIsValidCustomSpotAliasSwatch('ValidSpot', makeSpot('ValidSpot'))).toBe(true);
    expect(
      layoutIsValidCustomSpotAliasSwatch(
        'RegSpot',
        makeSpot('RegSpot', { systemRole: 'registration' }),
      ),
    ).toBe(false);
    expect(
      layoutIsValidCustomSpotAliasSwatch(
        'BadSpot',
        makeSpot('Bad/Slash'),
      ),
    ).toBe(false);

    // INK-A1 / C-14 (Patch 54): 제어문자, /, #, UTF-8 127B 초과 거부 (INVALID_SPOT_NAME_CHAR_RE SSOT)
    expect(layoutIsValidInkManagerKey('Brand/Red')).toBe(false);
    expect(layoutIsValidInkManagerKey('Spot#1')).toBe(false);
    expect(layoutIsValidInkManagerKey('Spot\nA')).toBe(false);
    expect(layoutIsValidInkManagerKey('Spot\x00A')).toBe(false);
    expect(layoutIsValidInkManagerKey('A'.repeat(128))).toBe(false);
    expect(layoutIsValidInkManagerKey('A'.repeat(127))).toBe(true);

    // NORM-A1: 자체 열거 속성이 붙은 Date 인스턴스를 doc.colors로 전달 시 제거
    const fakeColors = Object.assign(new Date(), {
      Brand: makeSpot('Brand'),
    });
    const normDate = layoutNormalizeDocumentData({ colors: fakeColors });
    expect(normDate.colors).toBeUndefined();
  });

  it('enforces Patch 42 drift parity, alias key validation, non-spot target guards, and normalizeInkManager', () => {
    // LAYOUT-B1: detectBookSyncDrift agrees with synchronizeBookDocument on custom process aliasTo
    const sourceDoc = {
      pages: [],
      colors: {
        SpotA: makeSpot('SpotA'),
        MyProcess: { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 10, m: 20, y: 30, k: 0 } },
      },
      inkManager: {
        inks: {
          MyProcess: { printingOrder: 5 },
          SpotA: { aliasTo: 'MyProcess' },
        },
      },
    };
    const synced = layoutSynchronizeBookDocument(sourceDoc, { pages: [], colors: {} }, 'doc-1', { colors: true });
    expect(synced.document.inkManager?.inks?.SpotA?.aliasTo).toBeUndefined();
    const drift = layoutDetectBookSyncDrift(
      { documents: [{ id: 'src' }, { id: 'doc-1' }], styleSourceDocumentId: 'src' },
      new Map<string, unknown>([
        ['src', sourceDoc],
        ['doc-1', synced.document],
      ]),
      { colors: true },
    );
    expect(drift.driftedDocumentIds).toEqual([]);

    // LAYOUT-B2: isValidCustomSpotAliasSwatch validates swatch key name itself
    expect(layoutIsValidCustomSpotAliasSwatch('  Spot  ', makeSpot('BrandRed'))).toBe(false);
    expect(layoutIsValidCustomSpotAliasSwatch('Spot\n1', makeSpot('BrandRed'))).toBe(false);
    expect(layoutIsValidCustomSpotAliasSwatch('Spot#1', makeSpot('BrandRed'))).toBe(false);
    expect(layoutIsValidCustomSpotAliasSwatch('Spot\ud800', makeSpot('BrandRed'))).toBe(false);
    expect(layoutIsValidCustomSpotAliasSwatch('A'.repeat(128), makeSpot('BrandRed'))).toBe(false);
    expect(layoutIsValidCustomSpotAliasSwatch('Brand/Red', makeSpot('BrandRed'))).toBe(false);

    // LAYOUT-B3 & LAYOUT-B5: replaceColorInDocumentData removes inkManager override for systemRole target
    // and tolerates Date-backed doc.colors
    const regReplaced = layoutReplaceColorInDocumentData(
      {
        pages: [],
        colors: {
          SpotA: makeSpot('SpotA'),
          RegTarget: makeSpot('RegTarget', { systemRole: 'registration' }),
        },
        inkManager: {
          inks: {
            SpotA: { printingOrder: 5 },
          },
        },
      },
      'SpotA',
      'RegTarget',
    ) as { inkManager?: { inks?: Record<string, unknown> } };
    expect(regReplaced.inkManager?.inks?.RegTarget).toBeUndefined();
    const dateSwatch = Object.assign(new Date(), { kind: 'tint', parentName: 'Valid', tint: 50 });
    expect(
      layoutFindUnusedSwatches({
        pages: [],
        colors: {
          Valid: makeSpot('Valid'),
          DateSwatch: dateSwatch,
        },
      }),
    ).toContain('Valid');
    layoutReplaceColorInDocumentData(
      {
        pages: [],
        colors: {
          Valid: makeSpot('Valid'),
          Other: makeSpot('Other'),
          DateSwatch: dateSwatch,
        },
      },
      'Valid',
      'Other',
    );
    expect(dateSwatch.parentName).toBe('Valid');

    // LAYOUT-B4: normalizeDocumentData strips aliasTo pointing to process/tint/systemRole defined in colors
    // while keeping external placed spot aliasTo
    const normDoc = layoutNormalizeDocumentData({
      colors: {
        SpotA: makeSpot('SpotA'),
        SpotB: makeSpot('SpotB'),
        SpotC: makeSpot('SpotC'),
        SpotD: makeSpot('SpotD'),
        MyProcess: { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 10, m: 20, y: 30, k: 0 } },
        TintA: { kind: 'tint', parentName: 'SpotA', tint: 50 },
        RegFake: makeSpot('RegFake', { systemRole: 'registration', spotName: 'All' }),
      },
      inkManager: {
        inks: {
          SpotA: { aliasTo: 'MyProcess' },
          SpotB: { aliasTo: 'TintA' },
          SpotC: { aliasTo: 'RegFake' },
          SpotD: { aliasTo: 'ExternalSpot' },
        },
      },
    });
    expect(normDoc.inkManager?.inks?.SpotA?.aliasTo).toBeUndefined();
    expect(normDoc.inkManager?.inks?.SpotB?.aliasTo).toBeUndefined();
    expect(normDoc.inkManager?.inks?.SpotC?.aliasTo).toBeUndefined();
    expect(normDoc.inkManager?.inks?.SpotD?.aliasTo).toBe('ExternalSpot');

    // Patch 43 (CORE-01): control characters must be rejected identically by layout-element
    for (const bad of ['Spot\x001', 'Spot\n1', 'Spot\x7f1']) {
      const badDoc = layoutNormalizeDocumentData({
        colors: {
          SpotA: makeSpot('SpotA'),
          BadTint: { kind: 'tint', parentName: bad, tint: 50 },
        },
      });
      expect(badDoc.colors?.BadTint).toBeUndefined();
    }
  });

  it('enforces CORE-LE-01~04 in ColorResolver (Patch 44)', () => {
    const resolver = new ColorResolver() as unknown as {
      init(cs: unknown): void;
      has(name: string): boolean;
      keys(): string[];
      rawEntry(name: string): unknown;
      get(name: string): { c: number; m: number; y: number; k: number };
      getCSSColor(name: string): string;
      getPrintColorSpec(name: string): { kind: string; colorants?: unknown[]; cmyk?: unknown };
      getSwatch(name: string): { kind: string; cmyk?: { c: number }; components?: unknown[] } | undefined;
    };
    resolver.init(null);
    expect(resolver.has('missing')).toBe(false);
    expect(resolver.keys()).toEqual([]);
    expect(resolver.rawEntry('missing')).toBeUndefined();
    expect(resolver.get('[Black]')).toEqual({ c: 0, m: 0, y: 0, k: 255 });

    const spots: Record<string, unknown> = {};
    const twentyComps: Array<{ name: string; type: 'spot' | 'process'; tint: number }> = [];
    for (let i = 1; i <= 16; i += 1) {
      const name = `S${i}`;
      spots[name] = {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 100, y: 0, k: 0 },
        spotName: name,
      };
      twentyComps.push({ name, type: 'spot', tint: 50 });
    }
    for (const p of ['Cyan', 'Magenta', 'Yellow', 'Black']) {
      twentyComps.push({ name: p, type: 'process', tint: 20 });
    }
    resolver.init({
      ...spots,
      Mix20: { kind: 'mixed-ink', components: twentyComps },
      Mix16: { kind: 'mixed-ink', components: twentyComps.slice(0, 16) },
      InvalidLabSpot: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        lab: { l: 53, a: 80, b: 67 },
        spotName: 'All',
      },
    });
    expect(resolver.getPrintColorSpec('Mix20')).toEqual({ kind: 'none' });
    expect(resolver.getPrintColorSpec('Mix16').colorants).toHaveLength(16);

    const sw = resolver.getSwatch('S1');
    if (sw?.cmyk) sw.cmyk.c = 123;
    expect(resolver.getSwatch('S1')?.cmyk?.c).toBe(0);

    const mixSw = resolver.getSwatch('Mix16');
    mixSw?.components?.push({ name: 'S1', type: 'spot', tint: 10 });
    expect(resolver.getSwatch('Mix16')?.components).toHaveLength(16);

    expect(resolver.getCSSColor('InvalidLabSpot')).toBe('#000000');
    expect(resolver.get('InvalidLabSpot')).toEqual({ c: 0, m: 0, y: 0, k: 255 });
    expect(resolver.getPrintColorSpec('InvalidLabSpot')).toEqual({
      kind: 'process',
      cmyk: { c: 0, m: 0, y: 0, k: 255 },
    });
  });

  it('enforces forbidden/non-string key guards, safe getSwatch clone, 16-ch isSpot parity, single getter snapshot, and O(N) merge (Patch 45 / P45-T01..T08)', () => {
    const resolver = new ColorResolver() as unknown as {
      init(cs: unknown): void;
      has(name: unknown): boolean;
      keys(): string[];
      rawEntry(name: unknown): unknown;
      isSpot(name: unknown): boolean;
      get(name: unknown): { c: number; m: number; y: number; k: number };
      getCSSColor(name: unknown): string;
      getPrintColorSpec(name: unknown): { kind: string; colorants?: unknown[] };
      getSwatch(name: unknown): Record<string, unknown> | undefined;
    };
    const protoSet = JSON.parse(
      '{"__proto__":{"kind":"base","colorType":"spot","colorModel":"cmyk","cmyk":{"c":0,"m":255,"y":0,"k":0},"spotName":"Evil"},"123":{"c":0,"m":255,"y":0,"k":0},"null":{"c":0,"m":255,"y":0,"k":0},"undefined":{"c":0,"m":255,"y":0,"k":0},"TintOfProto":{"kind":"tint","parentName":"__proto__","tint":50}}',
    );
    resolver.init(protoSet);
    // P45-T01: forbidden key
    expect(resolver.has('__proto__')).toBe(false);
    expect(resolver.keys()).not.toContain('__proto__');
    expect(resolver.rawEntry('__proto__')).toBeUndefined();
    expect(resolver.isSpot('__proto__')).toBe(false);
    expect(resolver.getSwatch('__proto__')).toBeUndefined();
    expect(resolver.get('__proto__')).toEqual({ c: 0, m: 0, y: 0, k: 255 });
    expect(resolver.isSpot('TintOfProto')).toBe(false);
    // P45-T02: non-string keys
    expect(resolver.has(123)).toBe(false);
    expect(resolver.rawEntry(null)).toBeUndefined();
    expect(resolver.getSwatch(null)).toBeUndefined();
    expect(resolver.get(123)).toEqual({ c: 0, m: 0, y: 0, k: 255 });
    expect(resolver.getCSSColor(undefined)).toBe('#000000');
    expect(resolver.getPrintColorSpec(123).kind).toBe('process');

    // P45-T03: corrupted nested fields in getSwatch do not throw or coerce to {}
    resolver.init({
      BadNullComps: { kind: 'mixed-ink', components: null },
      BadStrComps: { kind: 'mixed-ink', components: 'bad' },
      BadElemComps: { kind: 'mixed-ink', components: [null] },
      BadBase: { kind: 'base', colorType: 'spot', colorModel: 'lab', cmyk: null, lab: 42, bookRef: null, spotName: 'SBad' },
    });
    expect(resolver.getSwatch('BadNullComps')?.components).toBeNull();
    expect(resolver.getSwatch('BadStrComps')?.components).toBe('bad');
    expect(resolver.getSwatch('BadElemComps')?.components).toEqual([null]);
    const badBase = resolver.getSwatch('BadBase');
    expect(badBase?.cmyk).toBeNull();
    expect(badBase?.lab).toBe(42);
    expect(badBase?.bookRef).toBeNull();

    // P45-T04 & P45-T05: 16-channel isSpot / isSpotSwatch parity
    const spots: Record<string, BaseColorSwatch> = {};
    const makeComps = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ name: `S${i + 1}`, type: 'spot' as const, tint: 50 }));
    for (let i = 1; i <= 17; i += 1) {
      spots[`S${i}`] = makeSpot(`S${i}`);
    }
    const channelSet: CMYKColorSet = {
      ...spots,
      Mix16: { kind: 'mixed-ink', components: makeComps(16) },
      Mix17: { kind: 'mixed-ink', components: makeComps(17) },
      Mix17To16: {
        kind: 'mixed-ink',
        components: [...makeComps(16), { name: 'S1', type: 'spot', tint: 20 }],
      },
      Mix13Plus4: {
        kind: 'mixed-ink',
        components: [
          ...makeComps(13),
          { name: 'Cyan', type: 'process', tint: 10 },
          { name: 'Magenta', type: 'process', tint: 10 },
          { name: 'Yellow', type: 'process', tint: 10 },
          { name: 'Black', type: 'process', tint: 10 },
        ],
      },
    };
    resolver.init(channelSet);
    expect(isSpotSwatch('Mix16', channelSet)).toBe(true);
    expect(resolver.isSpot('Mix16')).toBe(true);
    expect(isSpotSwatch('Mix17', channelSet)).toBe(false);
    expect(resolver.isSpot('Mix17')).toBe(false);
    // Patch 46 (WU-P46-03) + Patch 51 (WU-P51-02): both core isSpotSwatch and
    // layout-element ColorResolver.isSpot are fail-closed 1:1 (reject raw length > 16).
    expect(isSpotSwatch('Mix17To16', channelSet)).toBe(false);
    expect(resolver.isSpot('Mix17To16')).toBe(false);
    expect(isSpotSwatch('Mix13Plus4', channelSet)).toBe(false);
    expect(resolver.isSpot('Mix13Plus4')).toBe(false);

    // P45-T06: getter snapshot evaluated once per cached swatch
    let cmykReads = 0;
    const getterSwatch: Record<string, unknown> = {
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
    };
    Object.defineProperty(getterSwatch, 'cmyk', {
      enumerable: true,
      get() {
        cmykReads += 1;
        return { c: 10, m: 20, y: 30, k: 40 };
      },
    });
    resolver.init({ GetterSwatch: getterSwatch });
    resolver.get('GetterSwatch');
    resolver.getCSSColor('GetterSwatch');
    resolver.getPrintColorSpec('GetterSwatch');
    resolver.getSwatch('GetterSwatch');
    expect(cmykReads).toBe(1);

    // P45-T07 / Patch 51 (P1A-03): raw components.length > MAX_DEVICEN_CHANNELS (16)
    // is rejected fail-closed with `{ kind: 'none' }` rather than merging 500 entries.
    const dup500 = Array.from({ length: 500 }, () => ({ name: 'S1', type: 'spot' as const, tint: 1 }));
    resolver.init({ S1: makeSpot('S1'), Dup500: { kind: 'mixed-ink', components: dup500 } });
    const dupSpec = resolver.getPrintColorSpec('Dup500');
    expect(dupSpec.kind).toBe('none');
  });

  it('P50 matrix A-10: enforces mixed-ink 5 invariants, base systemRole 2 invariants, and non-enumerable legacy parity', () => {
    const cases: unknown[] = [
      { kind: 'mixed-ink', components: [{ name: 'Cyan', type: 'process', tint: 50 }] },
      {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotA', type: 'spot', tint: 30 },
          { name: 'SpotA', type: 'spot', tint: 60 },
        ],
      },
      {
        kind: 'mixed-ink',
        components: [
          { name: 'Red', type: 'process', tint: 30 },
          { name: 'SpotA', type: 'spot', tint: 60 },
        ],
      },
      { kind: 'mixed-ink', components: [{ name: '[Black]', type: 'spot', tint: 50 }] },
      {
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
        systemRole: 'registration',
        cmyk: { c: 255, m: 255, y: 255, k: 255 },
      },
      {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        systemRole: 'black',
        cmyk: { c: 0, m: 0, y: 0, k: 255 },
      },
    ];
    for (const bad of cases) {
      expect(() => sanitizeSwatchForSerialization(bad as ColorSwatchEntry)).toThrow(RangeError);
      expect(() => layoutSanitizeSwatchForSerialization(bad as ColorSwatchEntry)).toThrow(
        RangeError,
      );
    }

    const nonEnumExtra: Record<string, unknown> = { c: 0, m: 255, y: 0, k: 0 };
    Object.defineProperty(nonEnumExtra, 'extra', { value: 1, enumerable: false });
    expect(isLegacyCmykColor(nonEnumExtra as unknown as ColorSwatchEntry)).toBe(false);
    expect(layoutIsLegacyCmykColor(nonEnumExtra as unknown as ColorSwatchEntry)).toBe(false);
    expect(() =>
      sanitizeSwatchForSerialization(nonEnumExtra as unknown as ColorSwatchEntry),
    ).toThrow(RangeError);
    expect(() =>
      layoutSanitizeSwatchForSerialization(nonEnumExtra as unknown as ColorSwatchEntry),
    ).toThrow(RangeError);
  });

  it('P51 (P1A-06): rejects case- and Unicode-normalization-duplicate spot plates identically in sanitizeSwatchForSerialization', () => {
    const dupPlates = [
      {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotA', type: 'spot', tint: 50 },
          { name: 'spota', type: 'spot', tint: 30 },
        ],
      },
      {
        kind: 'mixed-ink',
        components: [
          { name: 'Cafe\u0301', type: 'spot', tint: 50 },
          { name: 'Caf\u00e9', type: 'spot', tint: 30 },
        ],
      },
    ];
    for (const bad of dupPlates) {
      expect(() => sanitizeSwatchForSerialization(bad as ColorSwatchEntry)).toThrow(RangeError);
      expect(() => layoutSanitizeSwatchForSerialization(bad as ColorSwatchEntry)).toThrow(
        RangeError,
      );
    }
  });
});
