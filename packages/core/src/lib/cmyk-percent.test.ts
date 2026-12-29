import { describe, expect, it } from 'vitest';
import { clampTintPercent, clampUnitTint, cmykByteToPercent, cmykPercentToByte } from './cmyk-percent.js';

describe('cmyk percent ↔ byte conversion', () => {
  it('maps the 0-100 percent endpoints to the 0-255 byte endpoints', () => {
    expect(cmykPercentToByte(0)).toBe(0);
    expect(cmykPercentToByte(100)).toBe(255);
    expect(cmykByteToPercent(0)).toBe(0);
    expect(cmykByteToPercent(255)).toBe(100);
  });

  it('rounds intermediate values consistently', () => {
    expect(cmykPercentToByte(50)).toBe(128);
    expect(cmykPercentToByte(92)).toBe(235);
    expect(cmykPercentToByte(85)).toBe(217);
    expect(cmykByteToPercent(128)).toBe(50);
  });

  it('clamps out-of-range and non-finite inputs', () => {
    expect(cmykPercentToByte(-5)).toBe(0);
    expect(cmykPercentToByte(150)).toBe(255);
    expect(cmykPercentToByte(Number.NaN)).toBe(0);
    expect(cmykByteToPercent(-1)).toBe(0);
    expect(cmykByteToPercent(300)).toBe(100);
    expect(cmykByteToPercent(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('tint clamping SSOT (WU-10-04)', () => {
  it('uses omitted→100, non-finite→0, finite clamp to [0,100]', () => {
    expect(clampTintPercent(undefined)).toBe(100);
    expect(clampTintPercent(null)).toBe(100);
    expect(clampTintPercent(Number.NaN)).toBe(0);
    expect(clampTintPercent(Infinity)).toBe(0);
    expect(clampTintPercent(-Infinity)).toBe(0);
    expect(clampTintPercent(-10)).toBe(0);
    expect(clampTintPercent(150)).toBe(100);
    expect(clampTintPercent(42.5)).toBe(42.5);
  });

  it('uses the same contract on the 0..1 unit scale', () => {
    expect(clampUnitTint(undefined)).toBe(1);
    expect(clampUnitTint(null)).toBe(1);
    expect(clampUnitTint(Number.NaN)).toBe(0);
    expect(clampUnitTint(Infinity)).toBe(0);
    expect(clampUnitTint(-Infinity)).toBe(0);
    expect(clampUnitTint(-0.1)).toBe(0);
    expect(clampUnitTint(1.5)).toBe(1);
    expect(clampUnitTint(0.425)).toBe(0.425);
  });

  it('normalizes -0 to +0 across all helpers (P24-T08)', () => {
    expect(Object.is(cmykPercentToByte(-0), 0)).toBe(true);
    expect(Object.is(cmykByteToPercent(-0), 0)).toBe(true);
    expect(Object.is(clampTintPercent(-0), 0)).toBe(true);
    expect(Object.is(clampUnitTint(-0), 0)).toBe(true);
  });
});
