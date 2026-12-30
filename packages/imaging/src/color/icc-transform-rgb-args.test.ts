import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getStandardSrgbIccProfile } from '../icc/index.js';

const capturedArgs: string[][] = [];
const capturedSourceProfiles: Buffer[] = [];

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFile: vi.fn((command: string, args: readonly string[], _options: unknown, callback: (error: Error | null, stdout: Buffer, stderr: Buffer) => void) => {
      capturedArgs.push([command, ...args]);
      if (args.includes('-version')) {
        callback(null, Buffer.from('Version: ImageMagick 7.1.2-38 Q16-HDRI x86_64\n'), Buffer.alloc(0));
        return;
      }
      if (args.includes('cmyk:-')) {
        const firstProfileIndex = args.indexOf('-profile');
        const sourceProfilePath = firstProfileIndex >= 0 ? args[firstProfileIndex + 1] : undefined;
        if (sourceProfilePath !== undefined) {
          const fsPath = sourceProfilePath.startsWith('icc:')
            ? sourceProfilePath.slice(4)
            : sourceProfilePath;
          capturedSourceProfiles.push(readFileSync(fsPath));
        }
      }
      // transformRgbPlanesToCmykWithIcc expects 16-bit big-endian CMYK per pixel.
      callback(null, Buffer.alloc(8), Buffer.alloc(0));
    }),
  };
});

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const ICC = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc');

const withDeviceClass = (profile: Uint8Array, cls: string): Uint8Array => {
  const copy = Uint8Array.from(profile);
  for (let i = 0; i < 4; i += 1) {
    copy[12 + i] = cls.charCodeAt(i);
  }
  return copy;
};

describe('transformRgbPlanesToCmykWithIcc ICC high-res option (WU-10-09)', () => {
  beforeEach(() => {
    capturedArgs.length = 0;
    capturedSourceProfiles.length = 0;
  });

  it('passes -define profile:highres-transform=true exactly like Lab/CMYK transforms', async () => {
    const { transformRgbPlanesToCmykWithIcc, clearIccTransformCache } = await import('./icc-transform.js');
    clearIccTransformCache();
    const result = await transformRgbPlanesToCmykWithIcc(
      { r: new Uint8Array([255]), g: new Uint8Array([0]), b: new Uint8Array([0]) },
      1,
      1,
      ICC,
    );
    expect(result.c).toHaveLength(1);
    const transformCall = capturedArgs.find((args) => args.includes('cmyk:-'));
    expect(transformCall).toBeDefined();
    const defineIndex = transformCall?.indexOf('-define') ?? -1;
    expect(defineIndex).toBeGreaterThanOrEqual(0);
    expect(transformCall?.[defineIndex + 1]).toBe('profile:highres-transform=true');
  });

  it('uses the standard sRGB profile by default and embedded sourceIccProfile bytes when provided', async () => {
    const { transformRgbPlanesToCmykWithIcc, clearIccTransformCache } = await import('./icc-transform.js');
    clearIccTransformCache();
    const planes = {
      r: new Uint8Array([255]),
      g: new Uint8Array([0]),
      b: new Uint8Array([0]),
    };
    await transformRgbPlanesToCmykWithIcc(planes, 1, 1, ICC);
    expect(capturedSourceProfiles).toHaveLength(1);
    expect(capturedSourceProfiles[0]?.equals(getStandardSrgbIccProfile())).toBe(true);

    capturedSourceProfiles.length = 0;
    const embedded = getStandardSrgbIccProfile();
    await transformRgbPlanesToCmykWithIcc(planes, 1, 1, ICC, { sourceIccProfile: embedded });
    expect(capturedSourceProfiles).toHaveLength(1);
    expect(capturedSourceProfiles[0]?.equals(embedded)).toBe(true);
  });

  it('fails closed for empty, corrupt, and non-RGB sourceIccProfile inputs', async () => {
    const { transformRgbPlanesToCmykWithIcc, clearIccTransformCache } = await import('./icc-transform.js');
    clearIccTransformCache();
    const planes = {
      r: new Uint8Array([255]),
      g: new Uint8Array([0]),
      b: new Uint8Array([0]),
    };
    await expect(
      transformRgbPlanesToCmykWithIcc(planes, 1, 1, ICC, { sourceIccProfile: new Uint8Array(0) }),
    ).rejects.toMatchObject({ code: 'INVALID_ICC_PROFILE' });
    await expect(
      transformRgbPlanesToCmykWithIcc(planes, 1, 1, ICC, {
        sourceIccProfile: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ICC_PROFILE' });
    await expect(
      transformRgbPlanesToCmykWithIcc(planes, 1, 1, ICC, {
        sourceIccProfile: new Uint8Array(readFileSync(ICC)),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ICC_PROFILE' });
    expect(capturedSourceProfiles).toHaveLength(0);
  });

  it('rejects link/nmcl/abst deviceClass sourceIccProfile inputs (P20-T08)', async () => {
    const { transformRgbPlanesToCmykWithIcc, clearIccTransformCache } = await import('./icc-transform.js');
    clearIccTransformCache();
    const srgb = getStandardSrgbIccProfile();
    const planes = {
      r: new Uint8Array([255]),
      g: new Uint8Array([0]),
      b: new Uint8Array([0]),
    };
    for (const cls of ['link', 'nmcl', 'abst']) {
      await expect(
        transformRgbPlanesToCmykWithIcc(planes, 1, 1, ICC, {
          sourceIccProfile: withDeviceClass(srgb, cls),
        }),
      ).rejects.toMatchObject({ code: 'INVALID_ICC_PROFILE' });
    }
    expect(capturedSourceProfiles).toHaveLength(0);
  });

  it('prefixes both -profile arguments with icc: (P20-T09)', async () => {
    const { transformRgbPlanesToCmykWithIcc, clearIccTransformCache } = await import('./icc-transform.js');
    clearIccTransformCache();
    await transformRgbPlanesToCmykWithIcc(
      { r: new Uint8Array([255]), g: new Uint8Array([0]), b: new Uint8Array([0]) },
      1,
      1,
      ICC,
    );
    const transformCall = capturedArgs.find((args) => args.includes('cmyk:-'));
    expect(transformCall).toBeDefined();
    const profileArgs: string[] = [];
    for (let i = 0; i < (transformCall?.length ?? 0); i += 1) {
      if (transformCall?.[i] === '-profile' && transformCall[i + 1] !== undefined) {
        profileArgs.push(transformCall[i + 1]!);
      }
    }
    expect(profileArgs).toHaveLength(2);
    for (const arg of profileArgs) {
      expect(arg.startsWith('icc:')).toBe(true);
    }
  });

  it('rejects null sourceIccProfile with INVALID_ICC_PROFILE (P25-T10)', async () => {
    const { transformRgbPlanesToCmykWithIcc, clearIccTransformCache } = await import('./icc-transform.js');
    clearIccTransformCache();
    await expect(
      transformRgbPlanesToCmykWithIcc(
        { r: new Uint8Array([255]), g: new Uint8Array([0]), b: new Uint8Array([0]) },
        1,
        1,
        ICC,
        { sourceIccProfile: null as never },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ICC_PROFILE' });
  });
});
