import { describe, expect, it } from 'vitest';
import {
  SYSTEM_SWATCH_REGISTRATION,
  createDefaultSystemSwatches,
  type BaseColorSwatch,
  type CMYKColorSet,
} from './color-swatch.js';
import { isSpotSwatch, validateSwatchGraph } from './color-swatch-graph.js';
import { clampTintPercent, clampUnitTint } from './cmyk-percent.js';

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
    for (const name of ['RegOverridden', 'PaperOverridden', 'BlackOverridden', 'NoneOverridden']) {
      expect(isSpotSwatch(name, set)).toBe(false);
    }
    expect(isSpotSwatch('RealSpot', set)).toBe(true);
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
  });
});
