import { describe, expect, it } from 'vitest';
import { getStandardSrgbIccProfile } from '../icc/srgb-profile.js';
import { transformRgbToLabWithIccSync } from './icc-transform.js';

const withDeviceClass = (profile: Uint8Array, cls: string): Uint8Array => {
  const copy = Uint8Array.from(profile);
  for (let i = 0; i < 4; i += 1) {
    copy[12 + i] = cls.charCodeAt(i);
  }
  return copy;
};

describe('transformRgbToLabWithIccSync Lab chroma offset (WU-10.1-03)', () => {
  const srgb = getStandardSrgbIccProfile();

  it('converts neutral sRGB gray to near-neutral Lab (no +128 chroma bias)', () => {
    const lab = transformRgbToLabWithIccSync({ r: 128, g: 128, b: 128 }, srgb);
    expect(lab.l).toBeGreaterThan(50);
    expect(lab.l).toBeLessThan(57);
    expect(Math.abs(lab.a)).toBeLessThan(1.5);
    expect(Math.abs(lab.b)).toBeLessThan(1.5);
  });

  it('converts pure sRGB red to chromatic D50 Lab with positive a*/b*', () => {
    const lab = transformRgbToLabWithIccSync({ r: 255, g: 0, b: 0 }, srgb);
    expect(lab.l).toBeGreaterThan(50);
    expect(lab.l).toBeLessThan(57);
    expect(lab.a).toBeGreaterThan(74);
    expect(lab.a).toBeLessThan(86);
    expect(lab.b).toBeGreaterThan(62);
    expect(lab.b).toBeLessThan(74);
  });

  it('converts pure sRGB blue to negative b* (chroma offset applied symmetrically)', () => {
    const lab = transformRgbToLabWithIccSync({ r: 0, g: 0, b: 255 }, srgb);
    expect(lab.l).toBeGreaterThan(20);
    expect(lab.l).toBeLessThan(40);
    expect(lab.a).toBeGreaterThan(55);
    expect(lab.b).toBeLessThan(-80);
  });

  it('rejects link/nmcl/abst deviceClass ICC profiles (P20-T08)', () => {
    for (const cls of ['link', 'nmcl', 'abst']) {
      expect(() =>
        transformRgbToLabWithIccSync({ r: 128, g: 128, b: 128 }, withDeviceClass(srgb, cls)),
      ).toThrow(expect.objectContaining({ code: 'INVALID_ICC_PROFILE' }));
    }
  });

  it('throws IccTransformError INVALID_INPUT for null rgb input (P20-T10)', () => {
    expect(() =>
      transformRgbToLabWithIccSync(null as unknown as { r: number; g: number; b: number }, srgb),
    ).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }));
  });

  it('throws IccTransformError INVALID_ICC_PROFILE for null profile bytes (P25-T10)', () => {
    expect(() =>
      transformRgbToLabWithIccSync({ r: 255, g: 0, b: 0 }, null as never),
    ).toThrow(expect.objectContaining({ code: 'INVALID_ICC_PROFILE' }));
  });
});
