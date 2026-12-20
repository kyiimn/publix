import { describe, expect, it } from 'vitest';
import { cmykByteToPercent, cmykPercentToByte } from './cmyk-percent.js';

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
