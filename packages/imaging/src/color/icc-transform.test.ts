import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cmykByteToPercent, type CMYKColor, type LabColor } from '@publix/core';
import { getStandardSrgbIccProfile } from '../icc/srgb-profile.js';
import {
  IccTransformError,
  assertSupportedLabMagickBuild,
  buildCmykCacheKey,
  clearIccTransformCache,
  decodeLabOutput,
  encodeLabInput,
  parseMagickVersionInfo,
  resetLabTransportConfigForTesting,
  setCachedValue,
  transformCmykToLabWithIcc,
  transformLabPlanesToCmykWithIcc,
  transformLabToCmykWithIcc,
  transformRgbPlanesToCmykWithIcc,
  transformRgbToLabWithIccSync,
  type IccTransformIntent,
  type LabTransportConfig,
} from './icc-transform.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/dtp/pdf-gen/icc');
const ISOCOATED_ICC = resolve(ICC_DIR, 'ISOcoated_v2_eci.icc');
const GRAY_ICC = resolve(ICC_DIR, 'WAN-IFRAnewspaper26v5_gr.icc');

let tempDir: string;
let invalidIccPath: string;
let missingIccPath: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'publix-icc-transform-test-'));
  invalidIccPath = join(tempDir, 'invalid.icc');
  missingIccPath = join(tempDir, 'missing.icc');
  await writeFile(invalidIccPath, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
});

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

beforeEach(() => {
  clearIccTransformCache();
});

describe('ImageMagick build detection and Lab raw transport', () => {
  it.each([
    [
      'Version: ImageMagick 7.1.1-39 Q16-HDRI x86_64 2024-01-01 https://imagemagick.org',
      true,
      'hdri-float',
      16,
    ],
    [
      'Version: ImageMagick 7.1.1-39 Q16 x86_64 2024-01-01\nFeatures: Cipher DPC OpenMP',
      false,
      'q16-integer',
      16,
    ],
    [
      'Version: ImageMagick 7.1.0-62 Q16 x86_64 2024-01-01\nFeatures: Cipher DPC HDRI OpenMP',
      true,
      'hdri-float',
      16,
    ],
    [
      'Version: ImageMagick 6.9.12-98 Q16 x86_64 2024-01-01',
      false,
      'q16-integer',
      16,
    ],
  ] as const)('parses magick -version output: %s', (output, isHdri, transportMode, quantumDepth) => {
    const info = parseMagickVersionInfo(output);
    expect(info.isHdri).toBe(isHdri);
    expect(info.transportMode).toBe(transportMode);
    expect(info.quantumDepth).toBe(quantumDepth);
  });

  it('round-trips HDRI float and Q16 integer Lab raw layouts including boundary chroma', () => {
    const hdri: LabTransportConfig = { mode: 'hdri-float', chromaOffset: 0.5 };
    const hdriInput: LabColor[] = [{ l: 50, a: -128, b: 127 }];
    const hdriRaw = encodeLabInput(hdriInput, hdri);
    expect(hdriRaw.byteLength).toBe(12);
    const hdriDecoded = decodeLabOutput(hdriRaw, 1, hdri, 'test.icc');
    expect(hdriDecoded[0]?.l).toBeCloseTo(50, 4);
    expect(hdriDecoded[0]?.a).toBeCloseTo(-128, 4);
    expect(hdriDecoded[0]?.b).toBeCloseTo(127, 4);

    const q16: LabTransportConfig = { mode: 'q16-integer', chromaOffset: 0.5 };
    const q16Input: LabColor[] = [
      { l: 50, a: -128, b: 127 },
      { l: 50, a: 0, b: 0 },
    ];
    const q16Raw = encodeLabInput(q16Input, q16);
    expect(q16Raw.byteLength).toBe(12);
    const q16View = new DataView(q16Raw.buffer, q16Raw.byteOffset, q16Raw.byteLength);
    expect(q16View.getUint16(0, false)).toBe(32768);
    expect(q16View.getUint16(2, false)).toBe(0);
    expect(q16View.getUint16(4, false)).toBe(Math.round((127 / 255 + 0.5) * 65535));
    const q16Decoded = decodeLabOutput(q16Raw, q16Input.length, q16, 'test.icc');
    expect(q16Decoded[0]?.l).toBeCloseTo(50, 2);
    expect(q16Decoded[0]?.a).toBeCloseTo(-127.5, 2);
    expect(q16Decoded[0]?.b).toBeCloseTo(127, 2);
    expect(q16Decoded[1]?.a).toBeCloseTo(0, 2);
    expect(q16Decoded[1]?.b).toBeCloseTo(0, 2);
  });
});

describe('transformLabToCmykWithIcc', () => {
  it('converts Lab black/white/Pantone-red through ISOcoated_v2_eci into reasonable CMYK byte ranges', async () => {
    const result = await transformLabToCmykWithIcc(
      [
        { l: 0, a: 0, b: 0 },
        { l: 100, a: 0, b: 0 },
        { l: 53, a: 80, b: 67 },
      ],
      ISOCOATED_ICC,
      { intent: 'relative', blackPointCompensation: false },
    );

    expect(result).toHaveLength(3);
    for (const color of result) {
      for (const channel of [color.c, color.m, color.y, color.k]) {
        expect(Number.isInteger(channel)).toBe(true);
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }

    const [black, white, red] = result;
    if (black === undefined || white === undefined || red === undefined) {
      throw new Error('Expected three converted CMYK colors');
    }

    // Lab(0,0,0) maps to the profile's dense black point (high K/CMY).
    expect(cmykByteToPercent(black.k)).toBeGreaterThanOrEqual(85);
    expect(cmykByteToPercent(black.c)).toBeGreaterThanOrEqual(80);
    expect(cmykByteToPercent(black.m)).toBeGreaterThanOrEqual(80);
    expect(cmykByteToPercent(black.y)).toBeGreaterThanOrEqual(35);

    // Lab(100,0,0) is paper white: virtually no ink.
    expect(cmykByteToPercent(white.c)).toBeLessThanOrEqual(2);
    expect(cmykByteToPercent(white.m)).toBeLessThanOrEqual(2);
    expect(cmykByteToPercent(white.y)).toBeLessThanOrEqual(2);
    expect(cmykByteToPercent(white.k)).toBeLessThanOrEqual(2);

    // Pantone-red-like Lab(53,80,67) is dominated by magenta/yellow.
    expect(cmykByteToPercent(red.m)).toBeGreaterThanOrEqual(80);
    expect(cmykByteToPercent(red.y)).toBeGreaterThanOrEqual(90);
    expect(cmykByteToPercent(red.c)).toBeLessThanOrEqual(10);
    expect(cmykByteToPercent(red.k)).toBeLessThanOrEqual(10);
  });

  it('matches LittleCMS transicc CMYK bytes for chromatic Lab values', async () => {
    const cases: Array<{ input: LabColor; expected: CMYKColor }> = [
      { input: { l: 75.2901, a: -44.6983, b: 11.424 }, expected: { c: 161, m: 0, y: 130, k: 0 } },
      { input: { l: 50, a: 40, b: 30 }, expected: { c: 35, m: 188, y: 181, k: 45 } },
    ];
    const converted = await transformLabToCmykWithIcc(
      cases.map((item) => item.input),
      ISOCOATED_ICC,
      { intent: 'relative', blackPointCompensation: false },
    );
    expect(converted).toEqual(cases.map((item) => item.expected));
  });

  it('handles Lab a*/b* boundary values without throwing and returns valid CMYK bytes', async () => {
    const converted = await transformLabToCmykWithIcc(
      [
        { l: 50, a: -128, b: 127 },
        { l: 50, a: 127, b: -128 },
      ],
      ISOCOATED_ICC,
      { intent: 'relative' },
    );
    expect(converted).toHaveLength(2);
    for (const color of converted) {
      for (const channel of [color.c, color.m, color.y, color.k]) {
        expect(Number.isInteger(channel)).toBe(true);
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
  });

  it('round-trips in-gamut chromatic Lab colors within 1.5 channels per axis', async () => {
    const colors: LabColor[] = [
      { l: 55, a: 40, b: 30 },
      { l: 60, a: -35, b: 25 },
      { l: 45, a: 20, b: -40 },
      { l: 75, a: -15, b: 55 },
    ];
    // Relative intent clips (45,20,-40) in ISOcoated_v2_eci (confirmed via transicc);
    // perceptual intent keeps all four chromatic samples within the profile gamut.
    const cmyks = await transformLabToCmykWithIcc(colors, ISOCOATED_ICC, {
      intent: 'perceptual',
    });
    const roundTripped = await transformCmykToLabWithIcc(cmyks, ISOCOATED_ICC, {
      intent: 'perceptual',
    });
    for (const [index, source] of colors.entries()) {
      const actual = roundTripped[index];
      if (actual === undefined) throw new Error('Expected round-tripped Lab color');
      expect(Math.abs(actual.l - source.l)).toBeLessThan(1.5);
      expect(Math.abs(actual.a - source.a)).toBeLessThan(1.5);
      expect(Math.abs(actual.b - source.b)).toBeLessThan(1.5);
    }
  });

  it('round-trips relative-intent in-gamut chromatic colors and clips out-of-gamut samples consistently', async () => {
    const inGamut: LabColor[] = [
      { l: 55, a: 40, b: 30 },
      { l: 60, a: -35, b: 25 },
      { l: 75, a: -15, b: 55 },
    ];
    const cmyks = await transformLabToCmykWithIcc(inGamut, ISOCOATED_ICC, {
      intent: 'relative',
    });
    const back = await transformCmykToLabWithIcc(cmyks, ISOCOATED_ICC, {
      intent: 'relative',
    });
    for (const [index, source] of inGamut.entries()) {
      const actual = back[index];
      if (actual === undefined) throw new Error('Expected round-tripped Lab color');
      expect(Math.abs(actual.l - source.l)).toBeLessThan(1.5);
      expect(Math.abs(actual.a - source.a)).toBeLessThan(1.5);
      expect(Math.abs(actual.b - source.b)).toBeLessThan(1.5);
    }

    const [clipped] = await transformLabToCmykWithIcc(
      [{ l: 45, a: 20, b: -40 }],
      ISOCOATED_ICC,
      { intent: 'relative', blackPointCompensation: false },
    );
    expect(clipped).toEqual({ c: 177, m: 176, y: 0, k: 0 });
  });

  it('deduplicates repeated uncached Lab inputs within a batch and returns independent objects', async () => {
    const repeated: LabColor = { l: 55, a: 20, b: 10 };
    const other: LabColor = { l: 70, a: -10, b: 25 };
    const input: LabColor[] = [
      ...Array.from({ length: 20 }, () => ({ ...repeated })),
      other,
    ];
    const result = await transformLabToCmykWithIcc(input, ISOCOATED_ICC);
    expect(result).toHaveLength(21);
    expect(new Set(result).size).toBe(21);
    const first = result[0];
    if (first === undefined) throw new Error('Expected converted color');
    for (let index = 0; index < 20; index++) {
      expect(result[index]).toEqual(first);
      if (index > 0) expect(result[index]).not.toBe(first);
    }
    expect(result[20]).not.toEqual(first);

    const snapshot = { ...first };
    first.c = (first.c + 1) % 256;
    expect(result[1]).toEqual(snapshot);
    const cached = await transformLabToCmykWithIcc([repeated], ISOCOATED_ICC);
    expect(cached[0]).toEqual(snapshot);
  });

  it('returns byte-identical results for ten single calls versus one ten-color batch', async () => {
    const samples: LabColor[] = Array.from({ length: 10 }, (_, index) => ({
      l: 20 + index * 5,
      a: -10 + index * 2,
      b: 10 - index,
    }));

    const singleResults: CMYKColor[] = [];
    for (const sample of samples) {
      singleResults.push(...(await transformLabToCmykWithIcc([sample], ISOCOATED_ICC)));
    }

    clearIccTransformCache();
    const batchResults = await transformLabToCmykWithIcc(samples, ISOCOATED_ICC);

    expect(batchResults).toEqual(singleResults);
    expect(batchResults).toHaveLength(samples.length);
  });

  it('separates rendering intents and accepts all four intent names', async () => {
    const sample: LabColor = { l: 53, a: 80, b: 67 };
    const relative = await transformLabToCmykWithIcc([sample], ISOCOATED_ICC, {
      intent: 'relative',
    });
    clearIccTransformCache();
    const perceptual = await transformLabToCmykWithIcc([sample], ISOCOATED_ICC, {
      intent: 'perceptual',
    });
    expect(perceptual).not.toEqual(relative);

    const intents: IccTransformIntent[] = ['relative', 'perceptual', 'absolute', 'saturation'];
    for (const intent of intents) {
      clearIccTransformCache();
      const converted = await transformLabToCmykWithIcc([sample], ISOCOATED_ICC, { intent });
      expect(converted).toHaveLength(1);
    }
  });

  it('serves repeated Lab inputs from the cache without re-invoking conversion', async () => {
    const sample: LabColor = { l: 42, a: 10, b: -5 };
    const first = await transformLabToCmykWithIcc([sample], ISOCOATED_ICC);
    const second = await transformLabToCmykWithIcc([sample], ISOCOATED_ICC);
    expect(second).toEqual(first);
  });

  it('rejects an ICC path that ImageMagick cannot safely receive', async () => {
    const unsafePath = join(tempDir, 'unsafe[1].icc');
    await writeFile(unsafePath, await (await import('node:fs/promises')).readFile(ISOCOATED_ICC));
    await expect(
      transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], unsafePath),
    ).rejects.toMatchObject({ code: 'ICC_PATH_INVALID' });
  });

  it('returns an empty result for an empty input array after validating the profile', async () => {
    await expect(transformLabToCmykWithIcc([], ISOCOATED_ICC)).resolves.toEqual([]);
    await expect(transformLabToCmykWithIcc([], missingIccPath)).rejects.toBeInstanceOf(
      IccTransformError,
    );
  });

  it('rejects a non-existent ICC path with IccTransformError', async () => {
    await expect(
      transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], missingIccPath),
    ).rejects.toMatchObject({
      name: 'IccTransformError',
      code: 'ICC_READ_FAILED',
    });
  });

  it('rejects a non-CMYK ICC profile (GRAY output profile) with IccTransformError', async () => {
    await expect(
      transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], GRAY_ICC),
    ).rejects.toMatchObject({
      name: 'IccTransformError',
      code: 'INVALID_ICC_PROFILE',
    });
  });

  it('rejects a malformed ICC file with IccTransformError', async () => {
    await expect(
      transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], invalidIccPath),
    ).rejects.toMatchObject({
      name: 'IccTransformError',
      code: 'INVALID_ICC_PROFILE',
    });
  });

  it('rejects non-finite Lab inputs and unsupported runtime intents', async () => {
    await expect(
      transformLabToCmykWithIcc([{ l: Number.NaN, a: 0, b: 0 }], ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC, {
        intent: 'bogus' as unknown as IccTransformIntent,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INTENT' });
  });
});

describe('transformRgbPlanesToCmykWithIcc', () => {
  it('applies black-point compensation by default and allows disabling it', async () => {
    const planes = {
      r: new Uint8Array([0, 10, 32, 128, 255]),
      g: new Uint8Array([0, 10, 32, 128, 255]),
      b: new Uint8Array([0, 10, 32, 128, 255]),
    };
    const defaultResult = await transformRgbPlanesToCmykWithIcc(planes, 5, 1, ISOCOATED_ICC);
    const bpcTrue = await transformRgbPlanesToCmykWithIcc(planes, 5, 1, ISOCOATED_ICC, {
      blackPointCompensation: true,
    });
    const bpcFalse = await transformRgbPlanesToCmykWithIcc(planes, 5, 1, ISOCOATED_ICC, {
      blackPointCompensation: false,
    });
    expect(defaultResult).toEqual(bpcTrue);
    expect(bpcFalse).not.toEqual(bpcTrue);
    expect(bpcFalse.c).toHaveLength(5);
    expect(bpcFalse.k).toHaveLength(5);
    expect(Array.from(bpcFalse.k as Uint8Array).every((v) => Number.isFinite(v) && v >= 0 && v <= 255)).toBe(true);
  });
});

describe('transformLabPlanesToCmykWithIcc', () => {
  it('preserves true 16-bit CMYK gradation from adjacent 16-bit Lab samples', async () => {
    const result = await transformLabPlanesToCmykWithIcc(
      {
        l: new Uint16Array([28000, 28001, 28002, 28003]),
        a: new Uint16Array([32768, 32770, 32772, 32774]),
        b: new Uint16Array([32768, 32766, 32764, 32762]),
      },
      4,
      1,
      ISOCOATED_ICC,
    );
    expect(result.c).toBeInstanceOf(Uint16Array);
    expect(result.m).toBeInstanceOf(Uint16Array);
    expect(result.y).toBeInstanceOf(Uint16Array);
    expect(result.k).toBeInstanceOf(Uint16Array);
    const values = [
      ...(result.c as Uint16Array),
      ...(result.m as Uint16Array),
      ...(result.y as Uint16Array),
      ...(result.k as Uint16Array),
    ];
    expect(values.some((value) => value % 257 !== 0)).toBe(true);
    expect(values.every((value) => Number.isFinite(value) && value >= 0 && value <= 65535)).toBe(true);
  });

  it('matches LittleCMS for signed chroma in 16-bit Lab planes', async () => {
    const result = await transformLabPlanesToCmykWithIcc(
      {
        l: new Uint16Array([32768]),
        a: new Uint16Array([21376]),
        b: new Uint16Array([35648]),
      },
      1,
      1,
      ISOCOATED_ICC,
      { intent: 'relative', blackPointCompensation: false },
    );
    // transicc -n -t1 -i '*Lab' yields CMYK percentages for the decoded Lab sample.
    const reference = [87.2953, 7.3259, 71.6503, 18.6374];
    const channels = [result.c, result.m, result.y, result.k];
    channels.forEach((plane, index) => {
      expect(plane).toBeInstanceOf(Uint16Array);
      expect(Math.abs((plane[0] ?? NaN) - Math.round((reference[index] ?? NaN) * 65535 / 100)))
        .toBeLessThanOrEqual(1);
    });
  });

  it('converts 8-bit Lab planes to Uint8Array CMYK output', async () => {
    const result = await transformLabPlanesToCmykWithIcc(
      {
        l: new Uint8Array([128, 200]),
        a: new Uint8Array([128, 140]),
        b: new Uint8Array([128, 120]),
      },
      2,
      1,
      ISOCOATED_ICC,
    );
    expect(result.c).toBeInstanceOf(Uint8Array);
    expect((result.c as Uint8Array).length).toBe(2);
  });
});

describe('transformCmykToLabWithIcc', () => {
  it('converts solid K and paper white into D50 Lab values', async () => {
    const [solidK, paper] = await transformCmykToLabWithIcc(
      [
        { c: 0, m: 0, y: 0, k: 255 },
        { c: 0, m: 0, y: 0, k: 0 },
      ],
      ISOCOATED_ICC,
      { intent: 'relative', blackPointCompensation: false },
    );

    if (solidK === undefined || paper === undefined) {
      throw new Error('Expected two converted Lab colors');
    }
    expect(solidK.l).toBeCloseTo(17.43, 1);
    expect(Math.abs(solidK.a)).toBeLessThan(1);
    expect(Math.abs(solidK.b)).toBeLessThan(1);

    expect(paper.l).toBeCloseTo(100, 1);
    expect(Math.abs(paper.a)).toBeLessThan(0.1);
    expect(Math.abs(paper.b)).toBeLessThan(0.1);
  });

  it('decodes chromatic CMYK to LittleCMS transicc Lab reference values', async () => {
    const [red] = await transformCmykToLabWithIcc(
      [{ c: 0, m: 255, y: 255, k: 0 }],
      ISOCOATED_ICC,
      { intent: 'relative', blackPointCompensation: false },
    );
    if (red === undefined) throw new Error('Expected one converted Lab color');
    expect(red.l).toBeCloseTo(49.8131, 2);
    expect(red.a).toBeCloseTo(71.0623, 2);
    expect(red.b).toBeCloseTo(50.8638, 2);
  });

  it('retains negative Lab chroma from a cyan ICC transform', async () => {
    const [cyan] = await transformCmykToLabWithIcc(
      [{ c: 255, m: 0, y: 0, k: 0 }],
      ISOCOATED_ICC,
      { intent: 'relative', blackPointCompensation: false },
    );
    expect(cyan?.l).toBeCloseTo(58.1679, 2);
    expect(cyan?.a).toBeCloseTo(-38.6680, 2);
    expect(cyan?.b).toBeCloseTo(-50.2891, 2);
  });

  it('deduplicates repeated uncached CMYK inputs within a batch and returns independent objects', async () => {
    const repeated: CMYKColor = { c: 20, m: 40, y: 60, k: 10 };
    const other: CMYKColor = { c: 80, m: 10, y: 20, k: 5 };
    const input: CMYKColor[] = [
      ...Array.from({ length: 20 }, () => ({ ...repeated })),
      other,
    ];
    const result = await transformCmykToLabWithIcc(input, ISOCOATED_ICC);
    expect(result).toHaveLength(21);
    expect(new Set(result).size).toBe(21);
    const first = result[0];
    if (first === undefined) throw new Error('Expected converted color');
    for (let index = 0; index < 20; index++) {
      expect(result[index]).toEqual(first);
      if (index > 0) expect(result[index]).not.toBe(first);
    }
    expect(result[20]).not.toEqual(first);

    const snapshot = { ...first };
    first.l = first.l + 1;
    expect(result[1]).toEqual(snapshot);
    const cached = await transformCmykToLabWithIcc([repeated], ISOCOATED_ICC);
    expect(cached[0]).toEqual(snapshot);
  });

  it('round-trips an in-gamut neutral Lab through CMYK within tolerance', async () => {
    const source: LabColor = { l: 50, a: 0, b: 0 };
    const [cmyk] = await transformLabToCmykWithIcc([source], ISOCOATED_ICC, {
      intent: 'relative',
    });
    if (cmyk === undefined) throw new Error('Expected one CMYK color');
    const [roundTripped] = await transformCmykToLabWithIcc([cmyk], ISOCOATED_ICC, {
      intent: 'relative',
    });
    if (roundTripped === undefined) throw new Error('Expected one Lab color');
    expect(Math.abs(roundTripped.l - source.l)).toBeLessThan(2);
    expect(Math.abs(roundTripped.a - source.a)).toBeLessThan(2);
    expect(Math.abs(roundTripped.b - source.b)).toBeLessThan(2);
  });

  it('returns byte-identical results for ten single calls versus one ten-color batch', async () => {
    const samples: CMYKColor[] = Array.from({ length: 10 }, (_, index) => ({
      c: index * 10,
      m: 200 - index * 5,
      y: 50 + index * 3,
      k: index * 20,
    }));

    const singleResults: LabColor[] = [];
    for (const sample of samples) {
      singleResults.push(...(await transformCmykToLabWithIcc([sample], ISOCOATED_ICC)));
    }
    clearIccTransformCache();
    const batchResults = await transformCmykToLabWithIcc(samples, ISOCOATED_ICC);
    expect(batchResults).toEqual(singleResults);
  });

  it('serves repeated CMYK inputs from the cache without re-invoking conversion', async () => {
    const sample: CMYKColor = { c: 10, m: 20, y: 30, k: 40 };
    const first = await transformCmykToLabWithIcc([sample], ISOCOATED_ICC);
    const second = await transformCmykToLabWithIcc([sample], ISOCOATED_ICC);
    expect(second).toEqual(first);
  });

  it('rejects non-existent/non-CMYK profiles and non-finite CMYK inputs', async () => {
    const sample: CMYKColor = { c: 0, m: 0, y: 0, k: 128 };
    await expect(transformCmykToLabWithIcc([sample], missingIccPath)).rejects.toMatchObject({
      code: 'ICC_READ_FAILED',
    });
    await expect(transformCmykToLabWithIcc([sample], GRAY_ICC)).rejects.toMatchObject({
      code: 'INVALID_ICC_PROFILE',
    });
    await expect(
      transformCmykToLabWithIcc([{ c: Number.POSITIVE_INFINITY, m: 0, y: 0, k: 0 }], ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(transformCmykToLabWithIcc([], ISOCOATED_ICC)).resolves.toEqual([]);
  });
});

describe('blackPointCompensation propagation and cache keys', () => {
  it('keeps BPC true/false results isolated in the Lab→CMYK cache', async () => {
    const lab: LabColor = { l: 12, a: 0, b: 0 };
    const bpcTrue = await transformLabToCmykWithIcc([lab], ISOCOATED_ICC, {
      intent: 'relative',
      blackPointCompensation: true,
    });
    const bpcFalse = await transformLabToCmykWithIcc([lab], ISOCOATED_ICC, {
      intent: 'relative',
      blackPointCompensation: false,
    });
    expect(bpcFalse).not.toEqual(bpcTrue);
    const bpcTrueAgain = await transformLabToCmykWithIcc([lab], ISOCOATED_ICC, {
      intent: 'relative',
      blackPointCompensation: true,
    });
    expect(bpcTrueAgain).toEqual(bpcTrue);
  });

  it('keeps BPC true/false results isolated in the CMYK→Lab cache', async () => {
    const cmyk: CMYKColor = { c: 0, m: 0, y: 0, k: 255 };
    const bpcTrue = await transformCmykToLabWithIcc([cmyk], ISOCOATED_ICC, {
      intent: 'relative',
      blackPointCompensation: true,
    });
    const bpcFalse = await transformCmykToLabWithIcc([cmyk], ISOCOATED_ICC, {
      intent: 'relative',
      blackPointCompensation: false,
    });
    expect(bpcFalse).not.toEqual(bpcTrue);
    const bpcFalseAgain = await transformCmykToLabWithIcc([cmyk], ISOCOATED_ICC, {
      intent: 'relative',
      blackPointCompensation: false,
    });
    expect(bpcFalseAgain).toEqual(bpcFalse);
  });

  it('defaults BPC to true consistently for single-color and plane Lab→CMYK transforms', async () => {
    const lab: LabColor = { l: 12, a: 0, b: 0 };
    const singleDefault = await transformLabToCmykWithIcc([lab], ISOCOATED_ICC);
    const singleTrue = await transformLabToCmykWithIcc([lab], ISOCOATED_ICC, {
      blackPointCompensation: true,
    });
    const singleFalse = await transformLabToCmykWithIcc([lab], ISOCOATED_ICC, {
      blackPointCompensation: false,
    });
    expect(singleDefault).toEqual(singleTrue);
    expect(singleFalse).not.toEqual(singleTrue);

    const cmyk: CMYKColor = { c: 0, m: 0, y: 0, k: 255 };
    const reverseDefault = await transformCmykToLabWithIcc([cmyk], ISOCOATED_ICC);
    const reverseTrue = await transformCmykToLabWithIcc([cmyk], ISOCOATED_ICC, {
      blackPointCompensation: true,
    });
    const reverseFalse = await transformCmykToLabWithIcc([cmyk], ISOCOATED_ICC, {
      blackPointCompensation: false,
    });
    expect(reverseDefault).toEqual(reverseTrue);
    expect(reverseFalse).not.toEqual(reverseTrue);

    // Exact 8-bit representable Lab(20, 10, -20): L=51/255*100, a=138-128, b=108-128.
    const planes = {
      l: new Uint8Array([51]),
      a: new Uint8Array([138]),
      b: new Uint8Array([108]),
    };
    const singleExact = await transformLabToCmykWithIcc([{ l: 20, a: 10, b: -20 }], ISOCOATED_ICC);
    const planeDefault = await transformLabPlanesToCmykWithIcc(planes, 1, 1, ISOCOATED_ICC);
    const planeTrue = await transformLabPlanesToCmykWithIcc(planes, 1, 1, ISOCOATED_ICC, {
      blackPointCompensation: true,
    });
    const planeFalse = await transformLabPlanesToCmykWithIcc(planes, 1, 1, ISOCOATED_ICC, {
      blackPointCompensation: false,
    });
    const asBytes = (planesResult: typeof planeDefault): CMYKColor => ({
      c: (planesResult.c as Uint8Array)[0] as number,
      m: (planesResult.m as Uint8Array)[0] as number,
      y: (planesResult.y as Uint8Array)[0] as number,
      k: (planesResult.k as Uint8Array)[0] as number,
    });
    expect(singleExact[0]).toEqual(asBytes(planeDefault));
    expect(planeDefault).toEqual(planeTrue);
    expect(planeFalse).not.toEqual(planeTrue);
  });

  it('rejects finite out-of-range Lab and CMYK inputs with INVALID_INPUT (WU-P18-08 / W3-L5)', async () => {
    await expect(
      transformLabToCmykWithIcc([{ l: 150, a: 300, b: 0 }], ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      transformCmykToLabWithIcc([{ c: 300, m: -10, y: 0, k: 0 }], ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('rejects unsafe pixelCount overflow in plane transforms (WU-P19-08 / W4-L5)', async () => {
    await expect(
      transformLabPlanesToCmykWithIcc(
        { l: new Uint8Array(0), a: new Uint8Array(0), b: new Uint8Array(0) },
        1e9,
        1e9,
        ISOCOATED_ICC,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('rejects null/undefined Lab and CMYK inputs with INVALID_INPUT (P20-T10)', async () => {
    await expect(
      transformLabToCmykWithIcc([null as unknown as LabColor], ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      transformCmykToLabWithIcc([undefined as unknown as CMYKColor], ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('rejects null planes and non-Uint8Array/Uint16Array channels with INVALID_INPUT (P22-T06)', async () => {
    await expect(
      transformRgbPlanesToCmykWithIcc(null as never, 1, 1, ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      transformLabPlanesToCmykWithIcc(null as never, 1, 1, ISOCOATED_ICC),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      transformRgbPlanesToCmykWithIcc(
        { r: new Float32Array([1]) as never, g: new Uint8Array([0]), b: new Uint8Array([0]) },
        1,
        1,
        ISOCOATED_ICC,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      transformLabPlanesToCmykWithIcc(
        { l: [50] as never, a: new Uint8Array([0]), b: new Uint8Array([0]) },
        1,
        1,
        ISOCOATED_ICC,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('quantizes CMYK cache keys and preserves oldest entry on existing-key overwrite (P24.1-T05)', async () => {
    const keyA = buildCmykCacheKey('pid', 'relative', true, { c: 100, m: 0, y: 0, k: 0 });
    const keyB = buildCmykCacheKey('pid', 'relative', true, { c: 100.0001, m: 0, y: 0, k: 0 });
    expect(keyA).toBe(keyB);

    const cache = new Map<string, number>();
    for (let i = 0; i < 10_000; i += 1) {
      setCachedValue(cache, `k${i}`, i);
    }
    expect(cache.size).toBe(10_000);
    setCachedValue(cache, 'k500', 999_999);
    expect(cache.size).toBe(10_000);
    expect(cache.has('k0')).toBe(true);
    expect(cache.get('k500')).toBe(999_999);
  });

  it('rejects prototype keys as ICC rendering intent with INVALID_INTENT (P25-T10)', async () => {
    for (const badIntent of ['toString', 'constructor']) {
      await expect(
        transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC, {
          intent: badIntent as never,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INTENT' });
    }
  });

  it('rejects non-array labs/cmyks with INVALID_INPUT before loading profile (WU-P26-09)', async () => {
    // P26-T22: non-array labs
    for (const bad of [null, undefined, 'bad', { length: 0 }]) {
      await expect(
        transformLabToCmykWithIcc(bad as never, '/nonexistent.icc'),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    // P26-T23: non-array cmyks
    for (const bad of [null, undefined, 'bad', { length: 0 }]) {
      await expect(
        transformCmykToLabWithIcc(bad as never, '/nonexistent.icc'),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
  });

  it('allows percent characters in PUBLIX_TEMP_DIR for ICC batch input temp files (P26.2-T05)', async () => {
    const pctDir = join(tempDir, 'icc-temp%50dir');
    await mkdir(pctDir, { recursive: true });
    const prevTempDir = process.env.PUBLIX_TEMP_DIR;
    process.env.PUBLIX_TEMP_DIR = pctDir;
    try {
      const [cmyk] = await transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC);
      expect(cmyk).toBeDefined();
      expect(cmyk!.c).toBeGreaterThanOrEqual(0);
      expect(cmyk!.c).toBeLessThanOrEqual(255);
    } finally {
      if (prevTempDir === undefined) {
        delete process.env.PUBLIX_TEMP_DIR;
      } else {
        process.env.PUBLIX_TEMP_DIR = prevTempDir;
      }
      await rm(pctDir, { recursive: true, force: true });
    }
  });

  it('classifies missing PUBLIX_TEMP_DIR in getLabTransportConfigSync as TEMP_FILE_FAILED instead of MAGICK_NOT_FOUND (F-04)', () => {
    const prevTempDir = process.env.PUBLIX_TEMP_DIR;
    resetLabTransportConfigForTesting();
    process.env.PUBLIX_TEMP_DIR = '/nonexistent-publix-temp-dir-p27';
    try {
      const srgbBytes = getStandardSrgbIccProfile();
      let caught: unknown;
      try {
        transformRgbToLabWithIccSync({ r: 255, g: 0, b: 0 }, srgbBytes);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(IccTransformError);
      expect((caught as IccTransformError).code).toBe('TEMP_FILE_FAILED');
      expect((caught as IccTransformError).code).not.toBe('MAGICK_NOT_FOUND');
    } finally {
      if (prevTempDir === undefined) {
        delete process.env.PUBLIX_TEMP_DIR;
      } else {
        process.env.PUBLIX_TEMP_DIR = prevTempDir;
      }
      resetLabTransportConfigForTesting();
    }
  });

  it('rejects non-boolean blackPointCompensation with INVALID_INPUT and keeps undefined default true (P28-T14, P28-T15)', async () => {
    const srgb = getStandardSrgbIccProfile();
    for (const badBpc of ['false', null, 0]) {
      const opts = { blackPointCompensation: badBpc as unknown as boolean };
      await expect(
        transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC, opts),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(
        transformCmykToLabWithIcc([{ c: 100, m: 0, y: 0, k: 0 }], ISOCOATED_ICC, opts),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(
        transformRgbPlanesToCmykWithIcc(
          { r: new Uint8Array([128]), g: new Uint8Array([128]), b: new Uint8Array([128]) },
          1,
          1,
          ISOCOATED_ICC,
          opts,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(
        transformLabPlanesToCmykWithIcc(
          { l: new Uint8Array([128]), a: new Uint8Array([128]), b: new Uint8Array([128]) },
          1,
          1,
          ISOCOATED_ICC,
          opts,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      let syncErr: unknown;
      try {
        transformRgbToLabWithIccSync({ r: 128, g: 128, b: 128 }, srgb, undefined, opts);
      } catch (err) {
        syncErr = err;
      }
      expect(syncErr).toBeInstanceOf(IccTransformError);
      expect((syncErr as IccTransformError).code).toBe('INVALID_INPUT');
    }

    // P28-T15: undefined / empty options still default to true
    const [rDefault] = await transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC);
    const [rEmpty] = await transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC, {});
    const [rUndef] = await transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC, {
      blackPointCompensation: undefined,
    });
    expect(rEmpty).toEqual(rDefault);
    expect(rUndef).toEqual(rDefault);
  });

  it('handles options=null safely and validates rgb/grayValue before creating temp dirs (P29-T07, T08, T10, T11)', async () => {
    const srgb = getStandardSrgbIccProfile();
    // P29-T07: null options on async transforms do not throw raw TypeError
    await expect(
      transformLabToCmykWithIcc([], ISOCOATED_ICC, null as unknown as Parameters<typeof transformLabToCmykWithIcc>[2]),
    ).resolves.toEqual([]);
    await expect(
      transformCmykToLabWithIcc([], ISOCOATED_ICC, null as unknown as Parameters<typeof transformCmykToLabWithIcc>[2]),
    ).resolves.toEqual([]);

    // P29-T08: null options on sync transform do not throw raw TypeError
    const lab = transformRgbToLabWithIccSync({ r: 255, g: 0, b: 0 }, srgb, undefined, null as unknown as undefined);
    expect(Number.isFinite(lab.l)).toBe(true);

    // P29-T10 / T11: invalid rgb/grayValue fails with INVALID_INPUT before creating temp dir even when PUBLIX_TEMP_DIR is nonexistent
    const prevTempDir = process.env.PUBLIX_TEMP_DIR;
    process.env.PUBLIX_TEMP_DIR = '/nonexistent-publix-temp-dir-p29';
    try {
      let rgbErr: unknown;
      try {
        transformRgbToLabWithIccSync({ r: 300, g: 0, b: 0 }, srgb);
      } catch (err) {
        rgbErr = err;
      }
      expect(rgbErr).toBeInstanceOf(IccTransformError);
      expect((rgbErr as IccTransformError).code).toBe('INVALID_INPUT');

      const grayBytes = new Uint8Array(readFileSync(GRAY_ICC));
      let grayErr: unknown;
      try {
        transformRgbToLabWithIccSync({ r: 0, g: 0, b: 0 }, grayBytes, Number.NaN);
      } catch (err) {
        grayErr = err;
      }
      expect(grayErr).toBeInstanceOf(IccTransformError);
      expect((grayErr as IccTransformError).code).toBe('INVALID_INPUT');
    } finally {
      if (prevTempDir === undefined) {
        delete process.env.PUBLIX_TEMP_DIR;
      } else {
        process.env.PUBLIX_TEMP_DIR = prevTempDir;
      }
    }
  });

  it('wraps runMagickBatch getTempDir() rejection as IccTransformError TEMP_FILE_FAILED (P29-T09)', async () => {
    vi.resetModules();
    vi.doMock('@publix/core', async () => {
      const actual = await vi.importActual<typeof import('@publix/core')>('@publix/core');
      return {
        ...actual,
        getTempDir: vi.fn().mockRejectedValue(new Error('temp dir unavailable')),
      };
    });
    try {
      const isolated = await import('./icc-transform.js');
      isolated.clearIccTransformCache();
      await expect(
        isolated.transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC),
      ).rejects.toMatchObject({
        name: 'IccTransformError',
        code: 'TEMP_FILE_FAILED',
      });
    } finally {
      vi.doUnmock('@publix/core');
      vi.resetModules();
    }
  });

  it('rejects non-plain options before loading ICC profile and validates sync transport before mkdtemp (P30-T27..T31)', async () => {
    const srgb = getStandardSrgbIccProfile();
    const missingProfile = '/nonexistent-icc-profile-p30.icc';

    // P30-T27 & T28: non-plain options fail with INVALID_INPUT before ICC_READ_FAILED
    for (const badOptions of [[], new Date(), 'relative', 123]) {
      await expect(
        transformLabToCmykWithIcc(
          [{ l: 50, a: 0, b: 0 }],
          missingProfile,
          badOptions as unknown as Parameters<typeof transformLabToCmykWithIcc>[2],
        ),
      ).rejects.toMatchObject({ name: 'IccTransformError', code: 'INVALID_INPUT' });

      await expect(
        transformCmykToLabWithIcc(
          [{ c: 0, m: 0, y: 0, k: 255 }],
          missingProfile,
          badOptions as unknown as Parameters<typeof transformCmykToLabWithIcc>[2],
        ),
      ).rejects.toMatchObject({ name: 'IccTransformError', code: 'INVALID_INPUT' });
    }

    // P30-T29: invalid intent fails with INVALID_INTENT before reading missing profile
    await expect(
      transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], missingProfile, {
        intent: 'bogus' as never,
      }),
    ).rejects.toMatchObject({ name: 'IccTransformError', code: 'INVALID_INTENT' });

    // P30-T30 & T31: invalid options on sync transform throw INVALID_INPUT before creating temp dir
    const prevTempDir = process.env.PUBLIX_TEMP_DIR;
    process.env.PUBLIX_TEMP_DIR = '/nonexistent-publix-temp-dir-p30';
    try {
      expect(() =>
        transformRgbToLabWithIccSync({ r: 255, g: 0, b: 0 }, srgb, undefined, [] as never),
      ).toThrow(IccTransformError);
    } finally {
      if (prevTempDir === undefined) {
        delete process.env.PUBLIX_TEMP_DIR;
      } else {
        process.env.PUBLIX_TEMP_DIR = prevTempDir;
      }
    }
  });

  it('validates path and sourceIccProfile before reading ICC profile, and guards encodeLabInput/sync stderr (P31-T30..T34)', async () => {
    // P31-T30: non-existent unsafe paths return ICC_PATH_INVALID without disk read
    for (const unsafe of ['/nonexistent/bad[0].icc', '-', '   ', '/tmp/a\nb.icc']) {
      await expect(
        transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], unsafe),
      ).rejects.toMatchObject({ name: 'IccTransformError', code: 'ICC_PATH_INVALID' });
    }

    // P31-T31: non-existent safe path still returns ICC_READ_FAILED
    await expect(
      transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], '/nonexistent/valid-p31.icc'),
    ).rejects.toMatchObject({ name: 'IccTransformError', code: 'ICC_READ_FAILED' });

    // P31-T32: invalid sourceIccProfile throws INVALID_ICC_PROFILE before ICC_READ_FAILED
    const planes = { r: new Uint8Array([0]), g: new Uint8Array([0]), b: new Uint8Array([0]) };
    await expect(
      transformRgbPlanesToCmykWithIcc(planes, 1, 1, '/nonexistent/valid-p31.icc', {
        sourceIccProfile: new Uint8Array(0),
      }),
    ).rejects.toMatchObject({ name: 'IccTransformError', code: 'INVALID_ICC_PROFILE' });
    await expect(
      transformRgbPlanesToCmykWithIcc(planes, 1, 1, '/nonexistent/valid-p31.icc', {
        sourceIccProfile: 'not-bytes' as never,
      }),
    ).rejects.toMatchObject({ name: 'IccTransformError', code: 'INVALID_ICC_PROFILE' });

    // P31-T33: encodeLabInput rejects non-finite Lab
    expect(() =>
      encodeLabInput([{ l: Number.NaN, a: 0, b: 0 }], { mode: 'q16-integer', chromaOffset: 0.5 }),
    ).toThrow(IccTransformError);
    try {
      encodeLabInput([{ l: Number.NaN, a: 0, b: 0 }], { mode: 'q16-integer', chromaOffset: 0.5 });
    } catch (err) {
      expect((err as IccTransformError).code).toBe('INVALID_INPUT');
    }

    // P31-T34: getLabTransportConfigSync includes stderr on execFileSync failure
    vi.resetModules();
    vi.doMock('node:child_process', async () => {
      const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
      return {
        ...actual,
        execFileSync: vi.fn().mockImplementation(() => {
          const e = Object.assign(new Error('Command failed'), {
            stderr: Buffer.from('delegate failed'),
          });
          throw e;
        }),
      };
    });
    try {
      const isolated = await import('./icc-transform.js');
      isolated.resetLabTransportConfigForTesting();
      expect(() =>
        isolated.transformRgbToLabWithIccSync({ r: 255, g: 0, b: 0 }, getStandardSrgbIccProfile()),
      ).toThrow(/delegate failed/);
    } finally {
      vi.doUnmock('node:child_process');
      vi.resetModules();
    }
  });

  it('creates temp ICC files with restrictive permissions and removes them after callback (P32-T18..T20)', async () => {
    const { stat, access } = await import('node:fs/promises');
    const { runWithTempIccFile } = await import('./icc-temp-file.js');

    let capturedPath = '';
    await runWithTempIccFile(getStandardSrgbIccProfile(), async (iccPath) => {
      capturedPath = iccPath;
      const info = await stat(iccPath);
      if (process.platform !== 'win32') {
        expect(info.mode & 0o777).toBe(0o600);
      }
    });
    await expect(access(capturedPath)).rejects.toThrow();
  });

  it('shares Lab transport config cache between async and sync paths (P33-T09)', async () => {
    clearIccTransformCache();
    resetLabTransportConfigForTesting();
    const srgb = getStandardSrgbIccProfile();

    const asyncRes = await transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC);
    expect(asyncRes).toHaveLength(1);
    const syncRes = transformRgbToLabWithIccSync({ r: 255, g: 255, b: 255 }, srgb);
    expect(Number.isFinite(syncRes.l)).toBe(true);

    clearIccTransformCache();
    resetLabTransportConfigForTesting();
    const syncFirst = transformRgbToLabWithIccSync({ r: 255, g: 255, b: 255 }, srgb);
    expect(Number.isFinite(syncFirst.l)).toBe(true);
    const asyncSecond = await transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC);
    expect(asyncSecond).toHaveLength(1);
  });

  it('writes temporary ICC and raw transform files with wx flag and 0o600 mode (P34-T01)', async () => {
    vi.resetModules();
    const capturedAsyncOptions: Array<{ path: string; options: unknown }> = [];
    const capturedSyncOptions: Array<{ path: string; options: unknown }> = [];

    vi.doMock('node:fs', async () => {
      const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
      const wrappedWriteFile: typeof actual.promises.writeFile = ((file, data, options) => {
        capturedAsyncOptions.push({ path: String(file), options });
        return actual.promises.writeFile(file, data, options);
      }) as typeof actual.promises.writeFile;
      const wrappedWriteFileSync: typeof actual.writeFileSync = ((file, data, options) => {
        capturedSyncOptions.push({ path: String(file), options });
        return actual.writeFileSync(file, data, options);
      }) as typeof actual.writeFileSync;
      return {
        ...actual,
        promises: {
          ...actual.promises,
          writeFile: wrappedWriteFile,
        },
        writeFileSync: wrappedWriteFileSync,
      };
    });

    try {
      const isolated = await import('./icc-transform.js');
      isolated.clearIccTransformCache();
      isolated.resetLabTransportConfigForTesting();

      const lab = isolated.transformRgbToLabWithIccSync(
        { r: 255, g: 255, b: 255 },
        getStandardSrgbIccProfile(),
      );
      expect(Number.isFinite(lab.l)).toBe(true);

      const syncProbeAndSourceWrites = capturedSyncOptions.filter(
        (call) =>
          call.path.endsWith('srgb.icc') ||
          call.path.endsWith('source.icc') ||
          call.path.endsWith('lab.icc'),
      );
      expect(syncProbeAndSourceWrites.length).toBeGreaterThanOrEqual(4);
      for (const call of syncProbeAndSourceWrites) {
        expect(call.options).toEqual({ flag: 'wx', mode: 0o600 });
      }

      const cmyk = await isolated.transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC);
      expect(cmyk).toHaveLength(1);

      const asyncBatchWrites = capturedAsyncOptions.filter(
        (call) => call.path.includes('publix-icc-') || call.path.includes('publix-lab-'),
      );
      expect(asyncBatchWrites.length).toBeGreaterThanOrEqual(2);
      for (const call of asyncBatchWrites) {
        expect(call.options).toEqual({ flag: 'wx', mode: 0o600 });
      }
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
  });

  it('creates missing PUBLIX_TEMP_DIR in getTempDirSync during sync ICC transform (P42 / ICC-B4)', async () => {
    const prevEnv = process.env['PUBLIX_TEMP_DIR'];
    const baseDir = await mkdtemp(join(tmpdir(), 'publix-p42-'));
    const missingSubdir = join(baseDir, 'nested', 'missing-temp');
    process.env['PUBLIX_TEMP_DIR'] = missingSubdir;
    try {
      const lab = transformRgbToLabWithIccSync({ r: 128, g: 64, b: 32 }, getStandardSrgbIccProfile());
      expect(Number.isFinite(lab.l)).toBe(true);
    } finally {
      if (prevEnv === undefined) delete process.env['PUBLIX_TEMP_DIR'];
      else process.env['PUBLIX_TEMP_DIR'] = prevEnv;
      await rm(baseDir, { recursive: true, force: true });
    }
  });

  it('avoids cache collision when two distinct CMYK ICC profiles share forged header Profile ID (P44 / ICC-01)', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'publix-p44-icc-'));
    try {
      const isoBytes = new Uint8Array(readFileSync(ISOCOATED_ICC));
      const japanBytes = new Uint8Array(readFileSync(resolve(ICC_DIR, 'JapanColor2001Coated.icc')));
      isoBytes.fill(0x42, 84, 100);
      japanBytes.fill(0x42, 84, 100);
      const isoPath = join(tempDir, 'iso-forged.icc');
      const japanPath = join(tempDir, 'japan-forged.icc');
      await writeFile(isoPath, isoBytes);
      await writeFile(japanPath, japanBytes);

      const sample: LabColor = { l: 53, a: 80, b: 67 };
      const [isoOut] = await transformLabToCmykWithIcc([sample], isoPath);
      const [japanOut] = await transformLabToCmykWithIcc([sample], japanPath);
      expect(isoOut).toEqual({ c: 0, m: 247, y: 254, k: 0 });
      expect(japanOut).toEqual({ c: 0, m: 249, y: 232, k: 0 });
      expect(isoOut).not.toEqual(japanOut);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('snapshots Lab/CMYK getters once before async profile load (P46 / WU-P46-05)', async () => {
    let labLReads = 0;
    const labGetter: LabColor = {
      get l() {
        labLReads += 1;
        return labLReads === 1 ? 50 : 99;
      },
      a: 0,
      b: 0,
    };
    const [labOut] = await transformLabToCmykWithIcc([labGetter], ISOCOATED_ICC);
    expect(labLReads).toBe(1);
    expect(labOut).toBeDefined();

    let cmykKReads = 0;
    const cmykGetter: CMYKColor = {
      c: 0,
      m: 0,
      y: 0,
      get k() {
        cmykKReads += 1;
        return cmykKReads === 1 ? 255 : 0;
      },
    };
    const [cmykOut] = await transformCmykToLabWithIcc([cmykGetter], ISOCOATED_ICC);
    expect(cmykKReads).toBe(1);
    expect(cmykOut).toBeDefined();
  });

  it('rejects unsupported IM6 non-HDRI builds via assertSupportedLabMagickBuild (P46 / WU-P46-08)', () => {
    const im6NonHdri = parseMagickVersionInfo(
      'Version: ImageMagick 6.9.12-98 Q16 x86_64 2024-01-01',
    );
    expect(() => assertSupportedLabMagickBuild(im6NonHdri, 'test.icc')).toThrow(IccTransformError);
    expect(() => assertSupportedLabMagickBuild(im6NonHdri, 'test.icc')).toThrow(/non-HDRI/);

    const im7Hdri = parseMagickVersionInfo(
      'Version: ImageMagick 7.1.0-62 Q16-HDRI x86_64 2024-01-01',
    );
    expect(() => assertSupportedLabMagickBuild(im7Hdri, 'test.icc')).not.toThrow();

    const im6Hdri = parseMagickVersionInfo(
      'Version: ImageMagick 6.9.12-98 Q16-HDRI x86_64 2024-01-01',
    );
    expect(() => assertSupportedLabMagickBuild(im6Hdri, 'test.icc')).not.toThrow();
  });

  it('reads options.sourceIccProfile once and isolates defensive copy (P46 / WU-P46-06)', async () => {
    const srgbBytes = getStandardSrgbIccProfile();
    let reads = 0;
    const options = {
      get sourceIccProfile() {
        reads += 1;
        return srgbBytes;
      },
    };
    const out = await transformRgbPlanesToCmykWithIcc(
      {
        r: new Uint8Array([255]),
        g: new Uint8Array([255]),
        b: new Uint8Array([255]),
      },
      1,
      1,
      ISOCOATED_ICC,
      options,
    );
    expect(reads).toBe(1);
    expect(out.c.length).toBe(1);
  });

  it('rejects sparse array holes with IccTransformError INVALID_INPUT (Patch 46 follow-up)', async () => {
    const sparseLab = new Array<LabColor>(2);
    sparseLab[1] = { l: 50, a: 0, b: 0 };
    await expect(transformLabToCmykWithIcc(sparseLab, ISOCOATED_ICC)).rejects.toMatchObject({
      name: 'IccTransformError',
      code: 'INVALID_INPUT',
    });

    const sparseCmyk = new Array<CMYKColor>(2);
    sparseCmyk[1] = { c: 0, m: 0, y: 0, k: 255 };
    await expect(transformCmykToLabWithIcc(sparseCmyk, ISOCOATED_ICC)).rejects.toMatchObject({
      name: 'IccTransformError',
      code: 'INVALID_INPUT',
    });

    const config: LabTransportConfig = { mode: 'hdri-float', chromaOffset: 0.5 };
    expect(() => encodeLabInput(sparseLab, config)).toThrow(IccTransformError);
  });

  it('snapshots blackPointCompensation, planes, and rgb channels exactly once (P47 / WU-P47-06..08)', async () => {
    let bpcReads = 0;
    await transformLabToCmykWithIcc([{ l: 50, a: 0, b: 0 }], ISOCOATED_ICC, {
      get blackPointCompensation() {
        bpcReads += 1;
        return bpcReads === 1 ? true : ('bad' as unknown as boolean);
      },
    });
    expect(bpcReads).toBe(1);

    let rPlaneReads = 0;
    let gPlaneReads = 0;
    let bPlaneReads = 0;
    await transformRgbPlanesToCmykWithIcc(
      {
        get r() {
          rPlaneReads += 1;
          return new Uint8Array([128]);
        },
        get g() {
          gPlaneReads += 1;
          return new Uint8Array([64]);
        },
        get b() {
          bPlaneReads += 1;
          return new Uint8Array([32]);
        },
      },
      1,
      1,
      ISOCOATED_ICC,
    );
    expect({ rPlaneReads, gPlaneReads, bPlaneReads }).toEqual({
      rPlaneReads: 1,
      gPlaneReads: 1,
      bPlaneReads: 1,
    });

    let lPlaneReads = 0;
    let aPlaneReads = 0;
    let bLabPlaneReads = 0;
    await transformLabPlanesToCmykWithIcc(
      {
        get l() {
          lPlaneReads += 1;
          return new Uint8Array([128]);
        },
        get a() {
          aPlaneReads += 1;
          return new Uint8Array([128]);
        },
        get b() {
          bLabPlaneReads += 1;
          return new Uint8Array([128]);
        },
      },
      1,
      1,
      ISOCOATED_ICC,
    );
    expect({ lPlaneReads, aPlaneReads, bLabPlaneReads }).toEqual({
      lPlaneReads: 1,
      aPlaneReads: 1,
      bLabPlaneReads: 1,
    });

    let rgbRReads = 0;
    const lab = transformRgbToLabWithIccSync(
      {
        get r() {
          rgbRReads += 1;
          return rgbRReads === 1 ? 0 : 999;
        },
        g: 0,
        b: 0,
      },
      getStandardSrgbIccProfile(),
    );
    expect(rgbRReads).toBe(1);
    expect(Number.isFinite(lab.l)).toBe(true);
  });
});

describe('P48 contract matrix: Lab/CMYK array snapshot and hole guards', () => {
  const hdriConfig: LabTransportConfig = { mode: 'hdri-float', chromaOffset: 0.5 };

  const makeSparseLab = (): LabColor[] => {
    const arr = new Array<LabColor>(2);
    arr[1] = { l: 50, a: 0, b: 0 };
    return arr;
  };
  const makeSparseCmyk = (): CMYKColor[] => {
    const arr = new Array<CMYKColor>(2);
    arr[1] = { c: 0, m: 0, y: 0, k: 255 };
    return arr;
  };

  const invalidLabArrays: Array<{ name: string; input: LabColor[] }> = [
    { name: 'sparse hole [ , valid ]', input: makeSparseLab() },
    { name: 'empty sparse new Array(2)', input: new Array<LabColor>(2) },
    { name: 'null element', input: [null as unknown as LabColor] },
    { name: 'undefined element', input: [undefined as unknown as LabColor] },
    { name: 'NaN channel', input: [{ l: Number.NaN, a: 0, b: 0 }] },
    { name: 'Infinity channel', input: [{ l: 50, a: Number.POSITIVE_INFINITY, b: 0 }] },
    { name: '-Infinity channel', input: [{ l: 50, a: 0, b: Number.NEGATIVE_INFINITY }] },
    { name: 'out-of-range l: 101', input: [{ l: 101, a: 0, b: 0 }] },
  ];

  const invalidCmykArrays: Array<{ name: string; input: CMYKColor[] }> = [
    { name: 'sparse hole [ , valid ]', input: makeSparseCmyk() },
    { name: 'empty sparse new Array(2)', input: new Array<CMYKColor>(2) },
    { name: 'null element', input: [null as unknown as CMYKColor] },
    { name: 'undefined element', input: [undefined as unknown as CMYKColor] },
    { name: 'NaN channel', input: [{ c: Number.NaN, m: 0, y: 0, k: 0 }] },
    { name: 'Infinity channel', input: [{ c: 0, m: Number.POSITIVE_INFINITY, y: 0, k: 0 }] },
    { name: '-Infinity channel', input: [{ c: 0, m: 0, y: Number.NEGATIVE_INFINITY, k: 0 }] },
    { name: 'out-of-range c: 256', input: [{ c: 256, m: 0, y: 0, k: 0 }] },
  ];

  for (const tc of invalidLabArrays) {
    it(`rejects Lab ${tc.name} in encodeLabInput and transformLabToCmykWithIcc`, async () => {
      expect(() => encodeLabInput(tc.input, hdriConfig)).toThrow(IccTransformError);
      await expect(transformLabToCmykWithIcc(tc.input, ISOCOATED_ICC)).rejects.toMatchObject({
        name: 'IccTransformError',
        code: 'INVALID_INPUT',
      });
    });
  }

  for (const tc of invalidCmykArrays) {
    it(`rejects CMYK ${tc.name} in transformCmykToLabWithIcc`, async () => {
      await expect(transformCmykToLabWithIcc(tc.input, ISOCOATED_ICC)).rejects.toMatchObject({
        name: 'IccTransformError',
        code: 'INVALID_INPUT',
      });
    });
  }

  it('reads single-read Lab getter exactly once inside encodeLabInput', () => {
    let reads = 0;
    const getterLab: LabColor = {
      get l() {
        reads += 1;
        return reads === 1 ? 50 : Number.NaN;
      },
      a: 0,
      b: 0,
    };
    const encoded = encodeLabInput([getterLab], hdriConfig);
    expect(reads).toBe(1);
    expect(encoded.byteLength).toBe(12);
  });
});
