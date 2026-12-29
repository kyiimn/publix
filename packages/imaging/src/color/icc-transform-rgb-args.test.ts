import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const capturedArgs: string[][] = [];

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
      // transformRgbPlanesToCmykWithIcc expects 16-bit big-endian CMYK per pixel.
      callback(null, Buffer.alloc(8), Buffer.alloc(0));
    }),
  };
});

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const ICC = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc');

describe('transformRgbPlanesToCmykWithIcc ICC high-res option (WU-10-09)', () => {
  beforeEach(() => {
    capturedArgs.length = 0;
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
});
