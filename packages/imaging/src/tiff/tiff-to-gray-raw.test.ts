import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from '../image/image-to-pdf.js';

type ExecFileCall = { command: string; args: readonly string[]; options: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  impl: async (_cmd: string, _args: readonly string[], _opts?: unknown): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
  isFileValid: vi.fn(async (_p: string): Promise<boolean> => true),
  quietUnlinkAsync: vi.fn(async (_p: string): Promise<void> => undefined),
}));

vi.mock('@publix/core', async () => {
  const actual = await vi.importActual<typeof import('@publix/core')>('@publix/core');
  return {
    ...actual,
    isFileValid: mocks.isFileValid,
    quietUnlinkAsync: mocks.quietUnlinkAsync,
  };
});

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

const { tiffToGrayRaw } = await import('./tiff-to-gray-raw.js');

beforeEach(() => {
  mocks.calls.length = 0;
  mocks.impl = async () => ({ stdout: '', stderr: '' });
  mocks.isFileValid.mockReset();
  mocks.isFileValid.mockResolvedValue(true);
  mocks.quietUnlinkAsync.mockReset();
  mocks.quietUnlinkAsync.mockResolvedValue(undefined);
});

describe('tiffToGrayRaw', () => {
  it('runs magick via execFile with 8-bit gray raw output and options', async () => {
    await expect(tiffToGrayRaw('/plate.tif', '/plate.gray')).resolves.toBeUndefined();
    expect(mocks.calls[0]).toEqual({
      command: 'magick',
      args: ['/plate.tif', '-depth', '8', 'gray:/plate.gray'],
      options: IMAGING_EXEC_OPTIONS,
    });
  });

  it('propagates ImageMagick failures', async () => {
    mocks.impl = async () => {
      throw new Error('magick failed');
    };
    await expect(tiffToGrayRaw('/plate.tif', '/plate.gray')).rejects.toThrow('magick failed');
  });

  it('passes paths containing spaces and shell metacharacters literally', async () => {
    const trickyIn = '/my plates $(id)/in `file`.tif';
    const trickyOut = '/my plates/out & file.gray';
    await tiffToGrayRaw(trickyIn, trickyOut);
    expect(mocks.calls[0]?.args).toEqual([trickyIn, '-depth', '8', `gray:${trickyOut}`]);
  });

  it('rejects output paths containing percent format specifiers', async () => {
    await expect(tiffToGrayRaw('/plate.tif', '/plate_%d.gray')).rejects.toThrow('%');
    expect(mocks.calls).toHaveLength(0);
  });

  it('rejects paths containing control characters', async () => {
    await expect(tiffToGrayRaw('/bad\nplate.tif', '/plate.gray')).rejects.toThrow();
    expect(mocks.calls).toHaveLength(0);
  });

  it('throws and cleans up when magick leaves a missing or empty output file', async () => {
    mocks.isFileValid.mockResolvedValue(false);
    await expect(tiffToGrayRaw('/plate.tif', '/plate.gray')).rejects.toThrow('missing or empty output');
    expect(mocks.quietUnlinkAsync).toHaveBeenCalledWith('/plate.gray');
  });
});
