import { describe, expect, it } from 'vitest';
import {
  SYSTEM_SWATCH_REGISTRATION,
  createDefaultSystemSwatches,
  type BaseColorSwatch,
  type CMYKColorSet,
} from './color-swatch.js';
import { isSpotSwatch, validateSwatchGraph } from './color-swatch-graph.js';
import {
  clampTintPercent,
  clampUnitTint,
  combineSubtractiveCoverage,
} from './cmyk-percent.js';
import {
  ColorResolver,
  combineSubtractiveTintPercent,
} from '@layout-engine/color-resolver.js';
import {
  clampTintPercent as layoutClampTintPercent,
  clampUnitTint as layoutClampUnitTint,
} from '@layout-engine/tint.js';

const makeSpot = (spotName?: string, overrides: Partial<BaseColorSwatch> = {}): BaseColorSwatch => ({
  kind: 'base',
  colorType: 'spot',
  colorModel: 'cmyk',
  cmyk: { c: 0, m: 255, y: 255, k: 0 },
  ...(spotName !== undefined ? { spotName } : {}),
  ...overrides,
});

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
});
