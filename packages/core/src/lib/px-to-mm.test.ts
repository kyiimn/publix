import { describe, it, expect } from 'vitest';
import { pxToMm } from './px-to-mm.js';

describe('pxToMm', () => {
  it('converts 96px at 96dpi to 25.4mm (1 inch)', () => {
    expect(pxToMm(96, 96)).toBe(25.4);
  });

  it('returns 0 when dpi is not positive (dpi <= 0 fallback)', () => {
    expect(pxToMm(10, 0)).toBe(0);
    expect(pxToMm(10, -1)).toBe(0);
  });

  it('rounds to one decimal place', () => {
    // 100px at 300dpi = 100/300 * 25.4 = 8.4666... → 8.5
    expect(pxToMm(100, 300)).toBe(8.5);
  });
});
