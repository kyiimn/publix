import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from './image-to-pdf.js';

type ExecFileCall = { command: string; args: readonly string[]; options: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  impl: async (_cmd: string, _args: readonly string[], _opts?: unknown): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  const execFileCustom = async (cmd: string, args: readonly string[], opts?: unknown): Promise<{ stdout: string; stderr: string }> => {
    mocks.calls.push({ command: cmd, args, options: opts });
    return mocks.impl(cmd, args, opts);
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = execFileCustom;
  return { execFile };
});

const { getImageMetaExtended } = await import('./image-meta-extended.js');

beforeEach(() => {
  mocks.calls.length = 0;
  mocks.impl = async () => ({ stdout: '', stderr: '' });
});

describe('getImageMetaExtended', () => {
  it('classifies CMYK, Gray and sRGB colorspaces via execFile with timeout and maxBuffer', async () => {
    mocks.impl = async () => ({ stdout: '847|448|300|300|CMYK', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 847, height: 448, dpi: 300, colorType: 'CMYK',
    });
    expect(mocks.calls[0]).toEqual({
      command: 'magick',
      args: ['identify', '-format', '%w|%h|%x|%y|%[colorspace]', '/in.eps[0]'],
      options: IMAGING_EXEC_OPTIONS,
    });

    mocks.impl = async () => ({ stdout: '100|200|72|72|Gray', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 72, colorType: 'GRAY',
    });

    mocks.impl = async () => ({ stdout: '100|200|72|72|sRGB', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 72, colorType: 'RGB',
    });
  });

  it('classifies GrayScale as GRAY', async () => {
    mocks.impl = async () => ({ stdout: '100|200|72|72|GrayScale', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 72, colorType: 'GRAY',
    });
  });

  it('defaults to RGB when the colorspace part is missing', async () => {
    mocks.impl = async () => ({ stdout: '847|448|300|300', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 847, height: 448, dpi: 300, colorType: 'RGB',
    });
  });

  it('converts centimeter resolution to dpi', async () => {
    mocks.impl = async () => ({ stdout: '100|200|118.11centimeter|118.11centimeter|CMYK', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 300, colorType: 'CMYK',
    });
  });

  it('passes paths with spaces and shell metacharacters literally', async () => {
    mocks.impl = async () => ({ stdout: '10|20|72|72|CMYK', stderr: '' });
    const tricky = '/tmp/dir $(id)/file `uname`.eps';
    await expect(getImageMetaExtended(tricky)).resolves.toEqual({
      width: 10, height: 20, dpi: 72, colorType: 'CMYK',
    });
    expect(mocks.calls[0]?.args[3]).toBe(`${tricky}[0]`);
  });

  it('returns 0 for negative or non-numeric dimensions', async () => {
    mocks.impl = async () => ({ stdout: '-10|-20|72|72|CMYK', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 0, height: 0, dpi: 72, colorType: 'CMYK',
    });
  });

  it('returns safe defaults on failure or unsafe path', async () => {
    mocks.impl = async () => {
      throw new Error('magick failed');
    };
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 0, height: 0, dpi: 72, colorType: 'RGB',
    });
    await expect(getImageMetaExtended('/bad\nin.eps')).resolves.toEqual({
      width: 0, height: 0, dpi: 72, colorType: 'RGB',
    });
  });
});
