import { describe, expect, it } from 'vitest';
import type { LabColor } from '@publix/core';
import {
  applyTintToRgb,
  blendSubtractiveInksToRgb,
  deltaE2000,
  labD50ToSrgb,
  srgbToLabD50,
} from './lab-conversion.js';

const lab = (l: number, a: number, b: number): LabColor => ({ l, a, b });

describe('labD50ToSrgb', () => {
  it('maps Lab(100,0,0) to white and Lab(0,0,0) to black without gamut clipping', () => {
    expect(labD50ToSrgb(lab(100, 0, 0))).toEqual({ r: 255, g: 255, b: 255, outOfGamut: false });
    expect(labD50ToSrgb(lab(0, 0, 0))).toEqual({ r: 0, g: 0, b: 0, outOfGamut: false });
  });

  it('maps Lab(50,0,0) to neutral mid-gray ~(119,119,119)', () => {
    const result = labD50ToSrgb(lab(50, 0, 0));
    expect(result.r).toBe(119);
    expect(result.g).toBe(119);
    expect(result.b).toBe(119);
    expect(result.outOfGamut).toBe(false);
  });

  it('flags wide-gamut Lab colors as out of gamut and clamps output channels', () => {
    const result = labD50ToSrgb(lab(50, 120, 100));
    expect(result.outOfGamut).toBe(true);
    expect(result.r).toBe(255);
    expect(result.g).toBe(0);
    expect(result.b).toBe(0);
  });

  it('does not clamp a saturated in-gamut display color and reports gamut state', () => {
    const red = labD50ToSrgb(srgbToLabD50({ r: 255, g: 0, b: 0 }));
    expect(red).toEqual({ r: 255, g: 0, b: 0, outOfGamut: false });
  });
});

describe('srgbToLabD50', () => {
  it('maps white/black to D50 Lab endpoints', () => {
    const white = srgbToLabD50({ r: 255, g: 255, b: 255 });
    expect(white.l).toBeCloseTo(100, 4);
    expect(white.a).toBeCloseTo(0, 4);
    expect(white.b).toBeCloseTo(0, 4);

    expect(srgbToLabD50({ r: 0, g: 0, b: 0 })).toEqual({ l: 0, a: 0, b: 0 });
  });

  it('matches the IEC 61966-2-1 / D50 reference value for sRGB red', () => {
    const red = srgbToLabD50({ r: 255, g: 0, b: 0 });
    expect(red.l).toBeCloseTo(54.2917, 3);
    expect(red.a).toBeCloseTo(80.8125, 3);
    expect(red.b).toBeCloseTo(69.8851, 3);
  });

  it('round-trips sRGB primaries and neutral grays through Bradford Lab', () => {
    for (const color of [
      { r: 255, g: 0, b: 0 },
      { r: 0, g: 255, b: 0 },
      { r: 0, g: 0, b: 255 },
      { r: 128, g: 128, b: 128 },
    ]) {
      const { r, g, b } = labD50ToSrgb(srgbToLabD50(color));
      expect({ r, g, b }).toEqual(color);
    }
  });

  it('clamps out-of-range sRGB byte inputs to the display domain', () => {
    expect(srgbToLabD50({ r: 300, g: -20, b: 255 })).toEqual(srgbToLabD50({ r: 255, g: 0, b: 255 }));
  });
});

describe('deltaE2000 (Sharma, Wu & Dalal 2005 Table 1)', () => {
  const pairs: Array<[LabColor, LabColor, number]> = [
    [lab(50.0, 2.6772, -79.7751), lab(50.0, 0.0, -82.7485), 2.0425],
    [lab(50.0, 3.1571, -77.2803), lab(50.0, 0.0, -82.7485), 2.8615],
    [lab(50.0, 2.8361, -74.02), lab(50.0, 0.0, -82.7485), 3.4412],
    [lab(50.0, -1.3802, -84.2814), lab(50.0, 0.0, -82.7485), 1.0],
    [lab(50.0, 0.0, 0.0), lab(50.0, -1.0, 2.0), 2.3669],
    [lab(50.0, 2.49, -0.001), lab(50.0, -2.49, 0.0011), 7.2195],
    [lab(50.0, -0.001, 2.49), lab(50.0, 0.0009, -2.49), 4.8045],
    [lab(50.0, 2.5, 0.0), lab(50.0, 0.0, -2.5), 4.3065],
    [lab(50.0, 2.5, 0.0), lab(73.0, 25.0, -18.0), 27.1492],
    [lab(50.0, 2.5, 0.0), lab(61.0, -5.0, 29.0), 22.8977],
    [lab(50.0, 2.5, 0.0), lab(56.0, -27.0, -3.0), 31.903],
    [lab(50.0, 2.5, 0.0), lab(58.0, 24.0, 15.0), 19.4535],
    [lab(50.0, 2.5, 0.0), lab(50.0, 3.1736, 0.5854), 1.0],
    [lab(60.2574, -34.0099, 36.2677), lab(60.4626, -34.1751, 39.4387), 1.2644],
    [lab(63.0109, -31.0961, -5.8663), lab(62.8187, -29.7946, -4.0864), 1.263],
    [lab(61.2901, 3.7196, -5.3901), lab(61.4292, 2.248, -4.962), 1.8731],
    [lab(35.0831, -44.1164, 3.7933), lab(35.0232, -40.0716, 1.5901), 1.8645],
    [lab(22.7233, 20.0904, -46.694), lab(23.0331, 14.973, -42.5619), 2.0373],
    [lab(36.4612, 47.858, 18.3852), lab(36.2715, 50.5065, 21.2231), 1.4146],
    [lab(90.8027, -2.0831, 1.441), lab(91.1528, -1.6435, 0.0447), 1.4441],
    [lab(90.9257, -0.5406, -0.9208), lab(88.6381, -0.8985, -0.7239), 1.5381],
    [lab(6.7747, -0.2908, -2.4247), lab(5.8714, -0.0985, -2.2286), 0.6377],
    [lab(2.0776, 0.0795, -1.135), lab(0.9033, -0.0636, -0.5514), 0.9082],
  ];

  it.each(pairs)('matches expected ΔE00 within 1e-4 (%#)', (a, b, expected) => {
    expect(Math.abs(deltaE2000(a, b) - expected)).toBeLessThan(1e-4);
  });

  it('is zero for identical colors and covers achromatic hue branch', () => {
    expect(deltaE2000(lab(50, 0, 0), lab(50, 0, 0))).toBe(0);
    expect(deltaE2000(lab(20, 0, 0), lab(80, 0, 0))).toBeCloseTo(60, 10);
  });

  it('is symmetric in both argument orders', () => {
    const a = lab(50, 2.6772, -79.7751);
    const b = lab(50, 0, -82.7485);
    expect(deltaE2000(a, b)).toBeCloseTo(deltaE2000(b, a), 12);
  });
});

describe('applyTintToRgb', () => {
  it('interpolates linearly against paper white', () => {
    expect(applyTintToRgb({ r: 0, g: 0, b: 0 }, 100)).toEqual({ r: 0, g: 0, b: 0 });
    expect(applyTintToRgb({ r: 0, g: 0, b: 0 }, 50)).toEqual({ r: 128, g: 128, b: 128 });
    expect(applyTintToRgb({ r: 0, g: 0, b: 0 }, 0)).toEqual({ r: 255, g: 255, b: 255 });
    expect(applyTintToRgb({ r: 0, g: 128, b: 255 }, 50)).toEqual({ r: 128, g: 192, b: 255 });
  });

  it('maps non-finite channel and tint inputs safely to zero defaults', () => {
    expect(applyTintToRgb({ r: Number.NaN, g: 255, b: 0 }, 50)).toEqual({
      r: 128,
      g: 255,
      b: 128,
    });
    expect(applyTintToRgb({ r: 10, g: 20, b: 30 }, Number.NaN)).toEqual({
      r: 255,
      g: 255,
      b: 255,
    });
    expect(
      blendSubtractiveInksToRgb([
        { rgb: { r: Number.NaN, g: 255, b: 255 }, tintPct: Number.NaN },
      ]),
    ).toEqual({ r: 255, g: 255, b: 255 });
  });

  it('clamps out-of-domain tint percentages', () => {
    expect(applyTintToRgb({ r: 10, g: 20, b: 30 }, -5)).toEqual({ r: 255, g: 255, b: 255 });
    expect(applyTintToRgb({ r: 10, g: 20, b: 30 }, 150)).toEqual({ r: 10, g: 20, b: 30 });
  });
});

describe('blendSubtractiveInksToRgb', () => {
  const cyan = { r: 0, g: 255, b: 255 };
  const yellow = { r: 255, g: 255, b: 0 };
  const magenta = { r: 255, g: 0, b: 255 };
  const black = { r: 0, g: 0, b: 0 };

  it('composes Cyan 100% + Yellow 100% into Green (0,255,0)', () => {
    expect(
      blendSubtractiveInksToRgb([
        { rgb: cyan, tintPct: 100 },
        { rgb: yellow, tintPct: 100 },
      ]),
    ).toEqual({ r: 0, g: 255, b: 0 });
  });

  it('returns paper white for any 0% tint and for an empty ink list', () => {
    expect(
      blendSubtractiveInksToRgb([
        { rgb: black, tintPct: 0 },
        { rgb: magenta, tintPct: 0 },
      ]),
    ).toEqual({ r: 255, g: 255, b: 255 });
    expect(blendSubtractiveInksToRgb([])).toEqual({ r: 255, g: 255, b: 255 });
  });

  it('multiplies per-ink reflectance for partial tints', () => {
    expect(
      blendSubtractiveInksToRgb([
        { rgb: cyan, tintPct: 50 },
        { rgb: yellow, tintPct: 100 },
      ]),
    ).toEqual({ r: 128, g: 255, b: 0 });

    expect(
      blendSubtractiveInksToRgb([
        { rgb: cyan, tintPct: 100 },
        { rgb: magenta, tintPct: 100 },
        { rgb: yellow, tintPct: 100 },
      ]),
    ).toEqual({ r: 0, g: 0, b: 0 });
  });

  it('clamps tint percentages outside 0–100', () => {
    expect(blendSubtractiveInksToRgb([{ rgb: black, tintPct: 150 }])).toEqual({
      r: 0,
      g: 0,
      b: 0,
    });
    expect(blendSubtractiveInksToRgb([{ rgb: black, tintPct: -20 }])).toEqual({
      r: 255,
      g: 255,
      b: 255,
    });
  });
});

describe('Patch 15 WU-P15-15: labD50ToSrgb non-finite input guard', () => {
  it('throws RangeError for NaN and Infinity Lab inputs', () => {
    expect(() => labD50ToSrgb({ l: Number.NaN, a: 0, b: 0 })).toThrow(RangeError);
    expect(() => labD50ToSrgb({ l: 50, a: Number.POSITIVE_INFINITY, b: 0 })).toThrow(RangeError);
    expect(() => labD50ToSrgb({ l: 50, a: 0, b: Number.NEGATIVE_INFINITY })).toThrow(RangeError);
  });
});

describe('Patch 15.2 WU-P15.2-08: srgbToLabD50 & deltaE2000 finite/overflow guards', () => {
  it('throws RangeError for non-finite srgbToLabD50 and deltaE2000 inputs and avoids overflow', () => {
    expect(() => srgbToLabD50({ r: Number.NaN, g: 0, b: 0 })).toThrow(RangeError);
    expect(() => srgbToLabD50({ r: 0, g: Number.POSITIVE_INFINITY, b: 0 })).toThrow(RangeError);
    expect(() => deltaE2000({ l: Number.NaN, a: 0, b: 0 }, { l: 50, a: 0, b: 0 })).toThrow(RangeError);
    expect(deltaE2000({ l: 50, a: 1e50, b: 0 }, { l: 50, a: 1e50, b: 0 })).toBe(0);
    expect(deltaE2000({ l: 50, a: 1e155, b: 0 }, { l: 50, a: 1e155, b: 0 })).toBe(0);
    expect(deltaE2000({ l: 50, a: Number.MAX_VALUE, b: 0 }, { l: 50, a: Number.MAX_VALUE, b: 0 })).toBe(0);
    expect(deltaE2000({ l: 1e200, a: 0, b: 0 }, { l: 1e200, a: 0, b: 0 })).toBe(0);
  });
});

describe('Patch 22 P22-T04: lab-conversion null/non-object RangeError guards', () => {
  it('throws RangeError instead of raw TypeError for null/non-object inputs', () => {
    expect(() => labD50ToSrgb(null as never)).toThrow(RangeError);
    expect(() => srgbToLabD50(null as never)).toThrow(RangeError);
    expect(() => deltaE2000(null as never, { l: 50, a: 0, b: 0 })).toThrow(RangeError);
    expect(() => deltaE2000({ l: 50, a: 0, b: 0 }, null as never)).toThrow(RangeError);
    expect(() => applyTintToRgb(null as never, 50)).toThrow(RangeError);
    expect(() => blendSubtractiveInksToRgb(null as never)).toThrow(RangeError);
    expect(() => blendSubtractiveInksToRgb([{ rgb: null as never, tintPct: 50 }])).toThrow(RangeError);
  });

  it('throws RangeError when deltaE2000 overflows for extreme finite coordinates (P31-T35)', () => {
    expect(() =>
      deltaE2000({ l: 50, a: Number.MAX_VALUE, b: Number.MAX_VALUE }, { l: 50, a: 0, b: 0 }),
    ).toThrow(RangeError);
  });
});
