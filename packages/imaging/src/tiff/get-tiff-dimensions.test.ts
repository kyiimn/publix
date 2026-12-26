import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  impl: async (_cmd: string): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  const execFileCustom = async (cmd: string): Promise<{ stdout: string; stderr: string }> => {
    return mocks.impl(cmd);
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = execFileCustom;
  return { execFile };
});

const { getTiffDimensions } = await import('./get-tiff-dimensions.js');

beforeEach(() => {
  mocks.impl = async () => ({ stdout: '', stderr: '' });
});

describe('getTiffDimensions', () => {
  it('returns pixel dimensions from identify output', async () => {
    mocks.impl = async () => ({ stdout: '5100|6600|300', stderr: '' });
    await expect(getTiffDimensions('/plate.tif')).resolves.toEqual({ width: 5100, height: 6600 });
  });

  it('throws when width is zero', async () => {
    mocks.impl = async () => ({ stdout: '0|6600|300', stderr: '' });
    await expect(getTiffDimensions('/plate.tif')).rejects.toThrow(/plate\.tif/);
  });

  it('throws when height is zero', async () => {
    mocks.impl = async () => ({ stdout: '5100|0|300', stderr: '' });
    await expect(getTiffDimensions('/plate.tif')).rejects.toThrow(/plate\.tif/);
  });
});
