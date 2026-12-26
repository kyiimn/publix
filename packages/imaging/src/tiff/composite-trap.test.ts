import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTempDir } from '@publix/core';
import { IMAGING_EXEC_OPTIONS } from '../image/image-to-pdf.js';

type ExecFileCall = { command: string; args: string[]; options?: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  skipTrapped: false,
  execThrow: false,
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const fsp = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = async (
    command: string,
    args: string[],
    options?: unknown,
  ): Promise<{ stdout: string; stderr: string }> => {
    mocks.calls.push({ command, args, options });
    if (mocks.execThrow) throw new Error('magick trap failed');
    const out = args[args.length - 1];
    if (out === undefined) return { stdout: '', stderr: '' };
    if (mocks.skipTrapped && out.endsWith('_trapped.tif')) return { stdout: '', stderr: '' };
    await fsp.mkdir(dirname(out), { recursive: true });
    await fsp.writeFile(out, 'x');
    return { stdout: '', stderr: '' };
  };
  return { execFile };
});

const { trapCompositeCmyk } = await import('./composite-trap.js');

const hasSubsequence = (haystack: readonly string[], needle: readonly string[]): boolean => {
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    if (needle.every((token, j) => haystack[i + j] === token)) return true;
  }
  return false;
};

let workDir: string;
let compositePath: string;

beforeAll(async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'composite-trap-'));
  workDir = join(root, 'work');
  compositePath = join(root, 'composite.tif');
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(compositePath, 'tiff');
});

afterAll(async () => {
  await fs.rm(join(workDir, '..'), { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(workDir, { recursive: true, force: true });
  await fs.mkdir(workDir, { recursive: true });
  mocks.calls.length = 0;
  mocks.skipTrapped = false;
  mocks.execThrow = false;
});

describe('trapCompositeCmyk', () => {
  it('separates all four CMYK channels via execFile with limits, timeout, and maxBuffer', async () => {
    await trapCompositeCmyk({ compositePath, workDir });
    const separations = mocks.calls.filter((c) => c.command === 'magick' && c.args.includes('-separate'));
    expect(separations).toHaveLength(4);
    for (const channel of ['C', 'M', 'Y', 'K']) {
      const call = separations.find((c) => hasSubsequence(c.args, ['-channel', channel, '-separate']));
      expect(call).toBeDefined();
      expect(call?.args.slice(0, 8)).toEqual([
        '-limit', 'memory', '4GiB',
        '-limit', 'map', '8GiB',
        '-define', `registry:temporary-path=${await getTempDir()}`,
      ]);
      expect(call?.args[7]).not.toContain('[object Promise]');
      expect(call?.options).toEqual(IMAGING_EXEC_OPTIONS);
    }
  });

  it('passes paths with spaces and shell metacharacters literally without shell interpretation', async () => {
    const trickyRoot = await fs.mkdtemp(join(tmpdir(), 'trap dir $(touch pwn);'));
    try {
      const trickyComposite = join(trickyRoot, 'comp `id`.tif');
      const trickyWork = join(trickyRoot, 'work & out');
      await fs.writeFile(trickyComposite, 'tiff');
      await trapCompositeCmyk({ compositePath: trickyComposite, workDir: trickyWork });
      const firstCall = mocks.calls[0];
      expect(firstCall?.command).toBe('magick');
      expect(firstCall?.args).toContain(trickyComposite);
      expect(firstCall?.args[firstCall.args.length - 1]).toMatch(/\/[0-9a-f-]+_plate_Cyan\.tif$/);
      expect(firstCall?.options).toEqual(IMAGING_EXEC_OPTIONS);
    } finally {
      await fs.rm(trickyRoot, { recursive: true, force: true });
    }
  });

  it('computes the ND map with the four ink weights paired to each channel in order', async () => {
    await trapCompositeCmyk({ compositePath, workDir });
    const expectedWeights: ReadonlyArray<{ plate: string; weight: string; weighted: string }> = [
      { plate: 'plate_Cyan.tif', weight: '0.61', weighted: 'nd_w_C.tif' },
      { plate: 'plate_Magenta.tif', weight: '0.76', weighted: 'nd_w_M.tif' },
      { plate: 'plate_Yellow.tif', weight: '0.16', weighted: 'nd_w_Y.tif' },
      { plate: 'plate_Black.tif', weight: '1.7', weighted: 'nd_w_K.tif' },
    ];
    const indices: number[] = [];
    for (const { plate, weight, weighted } of expectedWeights) {
      const idx = mocks.calls.findIndex(
        (c) =>
          c.args.some((a) => a.endsWith(plate))
          && hasSubsequence(c.args, ['-evaluate', 'Multiply', weight])
          && (c.args[c.args.length - 1]?.endsWith(weighted) ?? false),
      );
      expect(idx).toBeGreaterThan(-1);
      indices.push(idx);
    }
    const addIdx = mocks.calls.findIndex(
      (c) =>
        hasSubsequence(c.args, ['-evaluate-sequence', 'Add', '-clamp'])
        && (/\/nd_map_[0-9a-f-]+\.tif$/.test(c.args[c.args.length - 1] ?? '')),
    );
    expect(addIdx).toBeGreaterThan(Math.max(...indices));
    const sepIdx = mocks.calls.findIndex((c) => hasSubsequence(c.args, ['-channel', 'K', '-separate']));
    expect(indices[0]).toBeGreaterThan(sepIdx);
  });

  it('applies step(10%), centerline(30%) and keepaway(90%) thresholds on expected masks', async () => {
    await trapCompositeCmyk({ compositePath, workDir });
    const keepawayIdx = mocks.calls.findIndex(
      (c) =>
        c.args.some((a) => a.endsWith('plate_Black.tif'))
        && hasSubsequence(c.args, ['-threshold', '90%'])
        && (c.args[c.args.length - 1]?.endsWith('keepaway_k_nearblack.tif') ?? false),
    );
    const stepIdx = mocks.calls.findIndex(
      (c) =>
        c.args.some((a) => a.endsWith('_nd_dil.tif'))
        && c.args.some((a) => a.endsWith('_nd_ero.tif'))
        && hasSubsequence(c.args, ['-compose', 'Subtract', '-composite', '-threshold', '10%'])
        && (c.args[c.args.length - 1]?.endsWith('_step.tif') ?? false),
    );
    const centerlineIdx = mocks.calls.findIndex(
      (c) =>
        c.args.some((a) => a.endsWith('_nd_dil.tif'))
        && c.args.some((a) => a.endsWith('_nd_ero.tif'))
        && hasSubsequence(c.args, ['-compose', 'Subtract', '-composite', '-threshold', '30%', '-negate'])
        && (c.args[c.args.length - 1]?.endsWith('_centerline.tif') ?? false),
    );
    expect(keepawayIdx).toBeGreaterThan(-1);
    expect(stepIdx).toBeGreaterThan(keepawayIdx);
    expect(centerlineIdx).toBeGreaterThan(stepIdx);
  });

  it('uses full trap width 7 for dilate/erode and half width 4 for centerline', async () => {
    await trapCompositeCmyk({ compositePath, workDir });
    const fullDilate = mocks.calls.find(
      (c) => c.args.includes('Diamond:7') && (c.args[c.args.length - 1]?.endsWith('_dil_full.tif') ?? false),
    );
    const halfDilate = mocks.calls.find(
      (c) => c.args.includes('Diamond:4') && (c.args[c.args.length - 1]?.endsWith('_dil_half.tif') ?? false),
    );
    const ndErode = mocks.calls.find(
      (c) =>
        hasSubsequence(c.args, ['Erode', 'Diamond:7'])
        && (c.args[c.args.length - 1]?.endsWith('_nd_ero.tif') ?? false),
    );
    expect(fullDilate).toBeDefined();
    expect(halfDilate).toBeDefined();
    expect(ndErode).toBeDefined();
  });

  it('returns trapped C/M/Y plates and the untrapped K plate', async () => {
    const result = await trapCompositeCmyk({ compositePath, workDir });
    expect(result.C).toMatch(/\/[0-9a-f-]+_Cyan_Black_trapped\.tif$/);
    expect(result.M).toMatch(/\/[0-9a-f-]+_Magenta_Black_trapped\.tif$/);
    expect(result.Y).toMatch(/\/[0-9a-f-]+_Yellow_Black_trapped\.tif$/);
    expect(result.K).toMatch(/\/[0-9a-f-]+_plate_Black\.tif$/);
  });

  it('honours a custom trap width for full and half dilations', async () => {
    await trapCompositeCmyk({ compositePath, workDir, trapWidth: 5 });
    expect(mocks.calls.some((c) => c.args.includes('Diamond:5') && (c.args[c.args.length - 1]?.endsWith('_dil_full.tif') ?? false))).toBe(true);
    expect(mocks.calls.some((c) => c.args.includes('Diamond:3') && (c.args[c.args.length - 1]?.endsWith('_dil_half.tif') ?? false))).toBe(true);
  });

  it('keeps the choked original when the trapped output is invalid', async () => {
    mocks.skipTrapped = true;
    const result = await trapCompositeCmyk({ compositePath, workDir });
    expect(result.C).toMatch(/\/[0-9a-f-]+_keepaway_C_choked\.tif$/);
    expect(result.M).toMatch(/\/[0-9a-f-]+_keepaway_M_choked\.tif$/);
    expect(result.Y).toMatch(/\/[0-9a-f-]+_keepaway_Y_choked\.tif$/);
    expect(result.K).toMatch(/\/[0-9a-f-]+_plate_Black\.tif$/);
  });

  it('rejects invalid trapWidth before invoking magick', async () => {
    await expect(trapCompositeCmyk({ compositePath, workDir, trapWidth: 0 })).rejects.toThrow(/Invalid trapWidth/);
    await expect(trapCompositeCmyk({ compositePath, workDir, trapWidth: -3 })).rejects.toThrow(/Invalid trapWidth/);
    await expect(trapCompositeCmyk({ compositePath, workDir, trapWidth: 1.5 })).rejects.toThrow(/Invalid trapWidth/);
    expect(mocks.calls).toHaveLength(0);
  });

  it('propagates exec errors to callers', async () => {
    mocks.execThrow = true;
    await expect(trapCompositeCmyk({ compositePath, workDir })).rejects.toThrow('magick trap failed');
  });
});
